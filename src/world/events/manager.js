// ---------------------------------------------------------------------------
// LivingWorld: the central event manager.
//
// Type contract (see types/*.js):
//   id, name, category, scale('small'|'medium'|'large'), weight, cooldown, par,
//   radius (engage distance), difficulty, regions{}, time(h), weather{}, spawnable,
//   pickLocation(ctx, playerPos) -> Vector3|null
//   create(ev, ctx, params)   fill ev.desc / ev.objectives / ev.data (JSON-safe!)
//   spawn(ev, ctx) / despawn(ev, ctx)   build / release entities (kept in ev.ent)
//   activate?(ev, ctx)        player engaged
//   logic?(ev, dt, ctx)       4 Hz, also while not spawned (virtual progress)
//   frame?(ev, dt, ctx)       every frame, only spawned events near the player
//   transitions?: [{ to, when(ev, ctx), params?(ev, ctx) }]   evolution
//   rewards: {credits, components, blueprint, cosmetic, database, achievement}
// Runtime state lives in ev.ent (entities, not saved); ev.data is persisted.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { t } from '../../i18n/index.js';
import { STATE, isLive, getType, CATEGORIES, markerClass } from './registry.js';
import { CONFIG, Spawner, regionOf } from './spawner.js';
import { livingSave } from './save.js';
import { scoreOf, rankOf, grant } from './rewards.js';
import { LivingUI, dirName } from './ui.js';
import { Actors } from './actors.js';
import { LargeDirector } from './large.js';
import { Calls } from './calls.js';
import { CityMap } from './map.js';
import { perk, autoEquip, applyCosmetics, addRep } from './perks.js';
import { Aftermath } from './crime/aftermath.js';
import { tick as gangTick, summary as gangSummary } from './crime/gangs.js';
import { tick as villainTick, blocksLarge } from './types/villain.js';

const DYING_LINGER = 7;
const rank0 = (s) => (s >= 90 ? 1.3 : s >= 75 ? 1.1 : s >= 55 ? 1 : 0.7);

export class LivingWorld {
  constructor({ scene, world, enemies, player, fx, hud, env, traffic, crowd, havoc, sink, large }) {
    this.save = livingSave;
    this.time = this.save.data.clock || 0;
    this.events = [];          // non-terminal
    this.dying = [];           // terminal, entities linger briefly then are released
    this.near = [];            // spawned events inside frameR (rebuilt at 4 Hz)
    this.ui = new LivingUI(scene);
    this.actors = new Actors(scene, enemies, world, fx);
    this.ctx = { mgr: this, scene, world, enemies, player, fx, hud, env, traffic, crowd, havoc, actors: this.actors, large: large || {}, THREE };
    this.spawner = new Spawner(this);
    this.largeDir = new LargeDirector(this);
    this.calls = new Calls(this);
    this.map = new CityMap(this);
    this.aftermath = new Aftermath(this);
    this.config = CONFIG;
    this.sink = sink;
    this._acc = 0; this._flushAcc = 0; this._markers = []; this._mpool = []; this._rows = [];
    this.enabled = true;
    this._restore();
    this.stats = { logic: 0, frame: 0 };
  }

  get tracked() { return this.events.find((e) => e.id === this.save.data.tracked) || null; }

  // ---------------------------------------------------------------- creation
  create(typeId, pos, params = {}, opts = {}) { return this.adopt(this.draft(typeId, pos, params, opts)); }
  // put a drafted event into the world (mission catalog: drafted when listed, adopted on accept)
  adopt(ev) {
    ev.t0 = this.time; ev.expireAt = this.time + this._expiry(ev.def);
    this.events.push(ev);
    this.save.data.live = this.save.data.live || [];
    this.flush();
    return ev;
  }
  // build an event (name, description, objectives) without placing it in the world
  draft(typeId, pos, params = {}, opts = {}) {
    const def = getType(typeId);
    if (!def) throw new Error(`unknown event type ${typeId}`);
    const d = this.save.data;
    const done = Object.values(d.completed).reduce((a, b) => a + b, 0);
    const ev = {
      id: `ev${++d.seq}`, type: typeId, def, name: def.name, category: def.category, scale: def.scale || 'small',
      desc: '', pos: pos.clone(), radius: def.radius || 120, difficulty: (def.difficulty || 1) + Math.min(2, Math.floor(done / 5)),
      state: STATE.AVAILABLE, t0: this.time, tAct: null, expireAt: this.time + this._expiry(def),
      objectives: [], data: {}, stats: { civSaved: 0, civLost: 0, collateral: 0, damage: 0 }, rewards: def.rewards || {},
      chain: opts.chain || null, root: opts.root || typeId, ent: {}, spawned: false, discovered: false,
      mpos: new THREE.Vector3(), mk: null, lastHp: null, region: regionOf(pos.x, pos.z),
    };
    ev.mpos.set(pos.x, pos.y + 12, pos.z);
    def.create(ev, this.ctx, params);
    return ev;
  }
  _expiry(def) { return CONFIG.expire[0] + Math.random() * (CONFIG.expire[1] - CONFIG.expire[0]) * (def.scale === 'medium' ? 1.4 : 1); }

  // dev/test: force a type at a position (default: ahead of the player)
  force(typeId, pos = null, params = {}) {
    const def = getType(typeId);
    let p = pos;
    if (!p) {
      p = def.pickLocation?.(this.ctx, this.ctx.player.position) || this.ctx.player.position.clone();
    }
    const ev = this.create(typeId, p, params);
    ev.discovered = true;
    return ev;
  }

  setObj(ev, id, patch) {
    const o = ev.objectives.find((x) => x.id === id);
    if (!o) return;
    if (patch.done && !o.done) this._objDone(ev, o);
    Object.assign(o, patch);
    this.save.touch();
  }
  _objDone(ev, o) {
    if (ev.state === STATE.ACTIVE || ev.state === STATE.AWAITING) { audio.checkpoint?.(); this.ui.toast(o.optional ? 'OPTIONAL COMPLETE' : 'OBJECTIVE COMPLETE', o.text, ev.category); }
  }

  // ------------------------------------------------------------- state moves
  activate(ev) {
    if (ev.state === STATE.ACTIVE || !isLive(ev.state)) return;
    if (!ev.spawned) this._spawn(ev);
    ev.state = STATE.ACTIVE; ev.tAct = this.time; ev.lastHp = this.ctx.player.health;
    ev.def.activate?.(ev, this.ctx);
    if (!this.save.data.tracked) this.save.data.tracked = ev.id;
    this.ui.toast(ev.name, 'Engaged.', ev.category);
    audio.ui?.(880);
    this.save.touch();
  }

  _finish(ev, state, linger = DYING_LINGER) {
    ev.state = state;
    const i = this.events.indexOf(ev);
    if (i >= 0) this.events.splice(i, 1);
    this.dying.push({ ev, until: this.time + linger });
    if (this.save.data.tracked === ev.id) this.save.data.tracked = null;
    const cd = ev.def.cooldown ?? 120;
    this.save.data.cooldowns[ev.type] = this.time + cd;
    this.flush();
  }

  _stats(ev) {
    const opt = ev.objectives.filter((o) => o.optional);
    return {
      ...ev.stats, time: this.time - (ev.tAct ?? ev.t0), par: ev.par ?? ev.def.par, optTotal: opt.length, optDone: opt.filter((o) => o.done).length,
    };
  }

  complete(ev, form = 'default', extra = {}) {
    if (!isLive(ev.state)) return;
    Object.assign(ev.stats, extra);
    for (const o of ev.objectives) if (!o.optional) o.done = true;
    const st = this._stats(ev);
    const score = scoreOf(st), rank = rankOf(score);
    const rw = ev.def.rewardsFor ? ev.def.rewardsFor(ev, form) : ev.rewards;
    const got = grant(rw.credits ? { ...rw, credits: rw.credits * perk('credits') } : rw, score, this.sink);
    addRep(ev.region, ({ small: 4, medium: 8, large: 15 }[ev.scale] || 4) * perk('repGain') * (rank0(score)));
    for (const id of autoEquip()) got.items.push('EQUIPPED: ' + id.replace(/_/g, ' ').toUpperCase());
    const d = this.save.data;
    d.completed[ev.type] = (d.completed[ev.type] || 0) + 1;
    if (!d.discovered.includes(ev.type)) d.discovered.push(ev.type);
    ev.def.onComplete?.(ev, form, st, this.ctx);
    if (ev.chain && ev.chain.stage >= 3 && !d.rewards.achievements.includes('chain_breaker')) {
      d.rewards.achievements.push('chain_breaker');
      got.items.push('ACHIEVEMENT: CHAIN BREAKER');
    }
    ev.outcome = form; ev.score = score; ev.rank = rank; ev.result = got;
    this.save.pushHistory({ id: ev.id, type: ev.type, root: ev.root, name: ev.name, outcome: 'completed:' + form, rank, score, at: Math.round(this.time) });
    const sub = [`${form.toUpperCase()} · RANK ${rank} (${score})`, got.credits ? `+${got.credits} R&D` : '', got.components ? `+${got.components} COMP` : '', ...got.items].filter(Boolean).join(' · ');
    this.ui.toast('ACTIVITY COMPLETE · ' + ev.name, sub, ev.category);
    audio.missionComplete?.();
    this._finish(ev, STATE.COMPLETED);
  }

  fail(ev, reason = 'failed') {
    if (!isLive(ev.state)) return;
    const d = this.save.data;
    d.failed[ev.type] = (d.failed[ev.type] || 0) + 1;
    addRep(ev.region, -3);
    ev.outcome = reason;
    ev.def.onFail?.(ev, reason, this.ctx);
    this.save.pushHistory({ id: ev.id, type: ev.type, root: ev.root, name: ev.name, outcome: 'failed:' + reason, at: Math.round(this.time) });
    this.ui.toast('ACTIVITY FAILED · ' + ev.name, reason.toUpperCase(), ev.category);
    audio.warning?.();
    this._finish(ev, STATE.FAILED);
  }

  cancel(ev, reason = 'cancelled') {
    if (!isLive(ev.state)) return;
    ev.outcome = reason;
    this.save.pushHistory({ id: ev.id, type: ev.type, root: ev.root, name: ev.name, outcome: 'cancelled:' + reason, at: Math.round(this.time) });
    if (reason === 'abandoned') this.ui.toast('ACTIVITY ABANDONED', ev.name, ev.category);
    this._finish(ev, STATE.CANCELLED, reason === 'abandoned' ? 0.1 : 2);
  }
  abandon(ev) { if (ev) this.cancel(ev, 'abandoned'); }

  // evolution: the old event hands the situation over to a new type at the same place
  evolve(ev, toId, params = {}) {
    if (!isLive(ev.state)) return null;
    const chain = ev.chain || { id: ev.id, stage: 1 };
    const wasActive = ev.state === STATE.ACTIVE;
    const at = ev.def.handoverPos ? ev.def.handoverPos(ev, this.ctx) : ev.pos;
    this.save.pushHistory({ id: ev.id, type: ev.type, root: ev.root, name: ev.name, outcome: 'evolved:' + toId, at: Math.round(this.time) });
    ev.outcome = 'evolved';
    this._finish(ev, STATE.COMPLETED, 0.5);
    const nxt = this.create(toId, at, params, { chain: { id: chain.id, stage: chain.stage + 1 }, root: ev.root });
    nxt.discovered = true;
    nxt.expireAt = this.time + 400;
    this.ui.toast('SITUATION ESCALATES', `${ev.name} > ${nxt.name}`, nxt.category);
    audio.warning?.();
    if (this.save.data.tracked == null || wasActive) this.save.data.tracked = nxt.id;
    if (wasActive) this._pendingActivate = nxt;
    return nxt;
  }

  // ------------------------------------------------------------------ spawn
  _spawn(ev) { ev.def.spawn(ev, this.ctx); this.actors.sanitize(); ev.spawned = true; if (ev.state === STATE.AVAILABLE) ev.state = STATE.AWAITING; }
  _despawn(ev) { ev.def.despawn?.(ev, this.ctx); ev.spawned = false; if (ev.state === STATE.AWAITING) ev.state = STATE.AVAILABLE; }

  // ------------------------------------------------------------------ update
  update(dt) {
    if (!this.enabled) return;
    dt = Math.min(dt, 0.25);
    this.time += dt;
    this._acc += dt;
    this.map.update(dt);
    this.aftermath.update(dt);
    if (this._acc >= 1 / CONFIG.logicHz) { const s = this._acc; this._acc = 0; this._logic(s); }
    const ctx = this.ctx, near = this.near;
    for (let i = 0; i < near.length; i++) near[i].def.frame?.(near[i], dt, ctx);
    if (this.actors.fresh.length) this.actors.sanitize();
    this.actors.animate(dt, ctx);
    // beacons follow moving events (cheap: <= 6)
    const p = ctx.player.position;
    let b = 0;
    for (const ev of this.events) {      // pillars only for the 3 nearest discovered events (ev.dist is refreshed at 4 Hz)
      if (!ev.discovered || ev.rankNear >= 2) continue;
      const d = Math.hypot(ev.pos.x - p.x, ev.pos.z - p.z);
      this.ui.beacon(b++, ev, d > 220 && d < 1200);
    }
    this.ui.hideBeaconsFrom(b);
  }

  _logic(dt) {
    const ctx = this.ctx, p = ctx.player.position, C = CONFIG;
    this.save.data.clock = this.time;
    const hp = ctx.player.health;
    const sd = this.save.data;
    if (sd.tracked && !this.events.some((e) => e.id === sd.tracked)) sd.tracked = null;
    this.near.length = 0;
    this.calls.update(dt); if (!blocksLarge(this)) this.largeDir.update();   // a confirmed villain is never stacked with a major threat
    if ((this._cos = (this._cos || 0) + dt) > 1) { this._cos = 0; applyCosmetics(ctx.player); }
    [...this.events].sort((a, c) => (a.dist ?? 1e9) - (c.dist ?? 1e9)).forEach((e, i) => { e.rankNear = i; });
    for (const ev of this.events.slice()) {
      const dx = ev.pos.x - p.x, dz = ev.pos.z - p.z, dh = Math.hypot(dx, dz);
      ev.dist = dh;
      if (!ev.discovered && ev.data?.stage !== 'warn' && dh < C.discoverR * perk('discover')) {   // a villain in its warning phase only leaves clues, no marker
        ev.discovered = true;
        const d = this.save.data;
        if (!d.discovered.includes(ev.type)) d.discovered.push(ev.type);
        this.ui.toast('ACTIVITY DETECTED', `${ev.name} · ${Math.round(dh)} m ${dirName(dx, dz)}`, ev.category);
        audio.ui?.(620);
        if (!d.tracked) d.tracked = ev.id;
        this.save.touch();
      }
      if (ev.state === STATE.ACTIVE) {
        if (ev.lastHp != null) ev.stats.damage += Math.max(0, ev.lastHp - hp);
        ev.lastHp = hp;
      }
      if (!ev.spawned && dh < C.spawnR && !ctx.player.dead) this._spawn(ev);
      else if (ev.spawned && ev.state !== STATE.ACTIVE && dh > C.despawnR) this._despawn(ev);
      if (ev.state === STATE.AWAITING && ev.spawned && ev.data?.stage !== 'warn') {
        const d3 = Math.hypot(dh, p.y - ev.pos.y);
        if (d3 < ev.radius) this.activate(ev);
      }
      if (ev.state === STATE.ACTIVE && dh > (ev.def.abandonR || C.abandonR)) { this.fail(ev, 'abandoned'); continue; }
      ev.def.logic?.(ev, dt, ctx);
      if (!isLive(ev.state)) continue;
      for (const tr of ev.def.transitions || []) {
        if (tr.when(ev, ctx)) { this.evolve(ev, tr.to, tr.params?.(ev, ctx) || {}); break; }
      }
      if (!isLive(ev.state)) continue;
      if (ev.state !== STATE.ACTIVE && this.time > ev.expireAt && !ev.chain) { ev.def.onExpire?.(ev, ctx); this.cancel(ev, 'expired'); }
      else if (ev.spawned && (dh < C.frameR || ev.state === STATE.ACTIVE)) this.near.push(ev);
    }
    if (this._pendingActivate) { const n = this._pendingActivate; this._pendingActivate = null; if (isLive(n.state)) { if (!n.spawned) this._spawn(n); this.activate(n); } }
    // terminal events release their entities after the aftermath was visible
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const x = this.dying[i];
      if (this.time >= x.until) { x.ev.def.despawn?.(x.ev, ctx); x.ev.spawned = false; this.dying.splice(i, 1); }
    }
    this.spawner.tick(dt);
    gangTick(this, dt);
    villainTick(this, dt);
    this.actors.sanitize(); this.actors.sweep();
    // HUD: tracker + list
    const tr = this.tracked;
    if (tr) this.ui.setTracker(tr, tr.dist ?? 0, tr.pos.x - p.x, tr.pos.z - p.z); else this.ui.setTracker(null);
    this._flushAcc += dt;
    if (this._flushAcc > 5) { this._flushAcc = 0; this.save.data.live = this.events.map((e) => this._serialize(e)); this.save.touch(); this.save.flush(); }
    if (this.ui.listOpen) this.ui.renderList(dt, this._listRows(), this._footer());
  }

  // ---------------------------------------------------------- HUD interfaces
  // appends event markers to `base` (the mission markers) in a pooled array
  markers(base) {
    const out = this._markers; out.length = 0;
    for (let i = 0; i < base.length; i++) out.push(base[i]);
    const wpm = this.map.waypointMarker(); if (wpm) out.push(wpm);
    const p = this.ctx.player.position;
    const cand = this.events.filter((e) => e.discovered && e.dist < 1000).sort((a, b) => a.dist - b.dist);
    let n = 0;
    const tr = this.save.data.tracked;
    for (const ev of cand) {
      if (n >= 4 && ev.id !== tr) continue;
      const m = ev.mk || (ev.mk = { position: ev.mpos, label: '', type: '' });
      m.type = markerClass(ev.category);
      m.label = (ev.id === tr ? '> ' : '') + t(ev.name);
      out.push(m); n++;
    }
    void p;
    return out;
  }
  _listRows() {
    const p = this.ctx.player.position;
    return this.events.filter((e) => e.discovered).sort((a, b) => a.dist - b.dist).map((e) => ({
      cat: e.category, glyph: CATEGORIES[e.category].glyph, name: e.name, state: e.state.toUpperCase(),
      dist: Math.round(e.dist ?? 0), dir: dirName(e.pos.x - p.x, e.pos.z - p.z), tracked: e.id === this.save.data.tracked,
    }));
  }
  _footer() {
    const d = this.save.data, c = Object.values(d.completed).reduce((a, b) => a + b, 0);
    const gs = gangSummary().map((g) => `${g.name.split(' ')[0]} ${g.disbanded ? 'X' : g.strength + '%'}`).join(' ');
    return `DONE ${c} · R&D ${d.rewards.credits} · COMP ${d.rewards.components} · ${gs}`;
  }
  // keyboard (returns true when consumed): M map, U/I answer a call, map-modal keys
  key(code) {
    if (this.map.open) return this.map.key(code);
    if (code === 'KeyM') { this.ui.toggleList(false); this.map.toggle(true); return true; }
    if (code === 'KeyU' && this.calls.pending) { this.calls.accept(); return true; }
    if (code === 'KeyI' && this.calls.pending) { this.calls.decline(); return true; }
    return false;
  }
  forceLarge(kind) { return this.largeDir.start(kind); }
  toggleList() { this.ui.toggleList(); }
  trackNext() {
    const list = this.events.filter((e) => e.discovered).sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0));
    if (!list.length) return;
    const i = list.findIndex((e) => e.id === this.save.data.tracked);
    const nx = list[(i + 1) % list.length];
    this.save.data.tracked = nx.id; this.save.touch();
    this.ui.toast('TRACKING', nx.name, nx.category);
  }
  abandonTracked() {
    const t = this.tracked;
    if (t) this.abandon(t); else this.ui.toast('NO TRACKED ACTIVITY', '', 'special');
  }

  // ------------------------------------------------------------- persistence
  _serialize(ev) {
    return {
      id: ev.id, type: ev.type, pos: [ev.pos.x, ev.pos.y, ev.pos.z], state: ev.state === STATE.ACTIVE ? 'active' : 'available',
      t0: ev.t0, tAct: ev.tAct, expireAt: ev.expireAt, difficulty: ev.difficulty, name: ev.name, desc: ev.desc, radius: ev.radius,
      objectives: ev.objectives, data: ev.data, stats: ev.stats, chain: ev.chain, root: ev.root, discovered: ev.discovered,
    };
  }
  _restore() {
    const d = this.save.data;
    for (const s of d.live || []) {
      const def = getType(s.type);
      if (!def) continue;
      const pos = new THREE.Vector3(...s.pos);
      const ev = {
        ...s, def, category: def.category, scale: def.scale || 'small', pos, rewards: def.rewards || {}, ent: {}, spawned: false,
        state: STATE.AVAILABLE, mpos: new THREE.Vector3(pos.x, pos.y + 12, pos.z), mk: null, lastHp: null, restored: true, region: regionOf(pos.x, pos.z),
      };
      def.restore?.(ev, this.ctx);
      this.events.push(ev);
    }
  }
  flush() { this.save.data.clock = this.time; this.save.data.live = this.events.map((e) => this._serialize(e)); this.save.touch(); this.save.flush(); }

  // clear everything transient (leaving Free Roam); persistent progress stays
  suspend() { this.aftermath.clear(); for (const e of this.events) if (e.spawned) this._despawn(e); for (const x of this.dying) { x.ev.def.despawn?.(x.ev, this.ctx); } this.dying.length = 0; this.flush(); }
  snapshot() { return { time: this.time, live: this.events.map((e) => ({ id: e.id, type: e.type, state: e.state, spawned: e.spawned, dist: Math.round(e.dist ?? -1) })), dying: this.dying.length }; }
}

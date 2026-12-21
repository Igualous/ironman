// ---------------------------------------------------------------------------
// Spontaneous hero encounters (Free Roam). RARE (persisted cooldown in
// livingSave.data.heroEnc), at most ONE at a time, always under the preset's
// hero cap. A hero appears with a shared objective, the player joins by
// approaching (marker + toast + a short original line), finishing pays through
// the existing reward flow (events/rewards.grant + rep) and the bus
// (`hero:met` kind 'ally', or 'rooftop' for the rooftop chat; reputation/
// vprogress consumes it). Types:
//   fight    a hero is already fighting a crew (a real holdup event)
//   chase    the hero runs down a fugitive car (a real chase event) and asks for air support
//   joint    joint battle: clear a street of drones together
//   help     a wounded hero pinned down by drones
//   rooftop  a hero perched on a roof: short chat when the player lands near, leaves an intel lead
//   train    disarmed practice drones around the hero, scoreboard
//   race     friendly race through 5 air gates against Thor
//   defend   defend a district with the hero: three waves of drones
// Only the public APIs of the events layer are used (living.force / events /
// markers / ui.toast, rewards.grant). Dev: window.__GAME__.heroes.enc.force(type, { id })
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { bus } from '../bus.js';
import { t } from '../../i18n/index.js';
import { livingSave } from '../events/save.js';
import { grant, scoreOf, rankOf } from '../events/rewards.js';
import { addRep } from '../events/perks.js';
import { regionOf, pickRoadSpot } from '../events/spawner.js';
import { isLive } from '../events/registry.js';
import { pickCorner, cruiseY, flat, groundOk } from './spots.js';
import { NAMES, ENC_TITLE, ENC_OBJ, ENC_LINES } from './lines.js';
import { largeHulkBusy } from './hulkroam.js';

const ARRIVE = 60;            // m: the player has "joined"
const TIMEOUT = 260;          // s: an encounter nobody answers fades
const FAR = 520;              // m: the player left
const COOL_OK = [480, 780], COOL_FAIL = [200, 320];
const FIRST = [240, 420];
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];
const store = () => (livingSave.data.heroEnc ??= { next: 0, last: null, done: 0, fail: 0, by: {} });

const REWARD = {
  fight: { credits: 120, components: 1, database: 'ally_street_report' },
  chase: { credits: 160, components: 1, database: 'ally_pursuit_notes' },
  joint: { credits: 200, components: 2, database: 'ally_joint_ops' },
  help: { credits: 180, components: 1, database: 'ally_rescue_debrief' },
  rooftop: { credits: 60, database: 'ally_rooftop_intel' },
  train: { credits: 120, components: 1, database: 'ally_training_scores' },
  race: { credits: 150, components: 1, database: 'ally_race_times' },
  defend: { credits: 280, components: 3, database: 'ally_district_defence' },
};
const HEROES = {
  fight: ['cap', 'widow', 'hawk', 'spider', 'thor'], chase: ['spider', 'widow', 'thor', 'cap'], joint: ['cap', 'thor', 'widow', 'hawk', 'spider'],
  help: ['cap', 'widow', 'hawk', 'spider', 'thor'], rooftop: ['hawk', 'spider', 'thor'], train: ['cap', 'widow', 'hawk'], race: ['thor'], defend: ['cap', 'thor', 'widow', 'hawk'],
};
const WEIGHT = { fight: 3, chase: 2, joint: 2.5, help: 2, rooftop: 2.5, train: 1.5, race: 1.2, defend: 1.2 };
const ARENA = { joint: { waves: [6] }, help: { waves: [5] }, defend: { waves: [4, 5, 6] } };

export class Encounters {
  constructor(dir) {
    this.dir = dir; this.D = dir.D;
    this.cur = null; this.t = 0; this.acc = 0;
    this.enabled = true;
    this.stats = { started: 0, ok: 0, fail: 0, byType: {} };
    this.mk = { position: new THREE.Vector3(), label: '', type: 'ev-special' };
    this.group = new THREE.Group(); this.group.name = 'hero-encounter'; dir.scene.add(this.group);
    // the tracker markers list: ours rides on the living world's (public function, restored on dispose)
    const L = this.D.living;
    if (L) { this._om = L.markers; const self = this; L.markers = function (base) { const out = self._om.call(this, base); if (self.cur?.marker) out.push(self.mk); return out; }; }
    const S = store();
    if (!S.next || S.next > (L?.time || 0) + COOL_OK[1] + 60) S.next = (L?.time || 0) + rnd(...FIRST);
  }

  dispose() {
    this.end(false, 'abort');
    const L = this.D.living;
    if (L && this._om && L.markers !== this._om) L.markers = this._om;
    this.group.removeFromParent();
  }

  get now() { return this.D.living?.time ?? this.dir.time; }

  // ------------------------------------------------------------------ director
  update(dt) {
    this.t += dt;
    const c = this.cur;
    if (c) { this._tick(c, dt); return; }
    if ((this.acc += dt) < 1) return;
    this.acc = 0;
    if (!this.enabled || !this.dir.auto || this.now < store().next || !this._free()) return;
    const types = Object.keys(WEIGHT);
    let tot = 0; for (const k of types) tot += WEIGHT[k];
    let r = Math.random() * tot, type = types[0];
    for (const k of types) if ((r -= WEIGHT[k]) <= 0) { type = k; break; }
    if (!this.start(type)) store().next = this.now + 40;
  }

  // nothing else is going on that the encounter would fight with
  _free() {
    const L = this.D.living, P = this.D.player;
    if (P.dead || largeHulkBusy(this.D)) return false;
    if (L) {
      if (L.calls?.pending || L.largeDir?.live || L.events.some((e) => e.state === 'active' && e.spawned && (e.scale === 'large' || e.category === 'villain'))) return false;
    }
    return true;
  }

  // hero for an encounter: an active one of the right kind is re-used, otherwise the roster is trimmed to the preset cap and one is spawned
  _hero(ids, pos, state = null) {
    const D = this.dir;
    let E = D.active.find((x) => !x.roam && ids.includes(x.id) && flat(x.ally.position, pos) < 160);
    if (E) { E.ally.position.set(pos.x, pos.y, pos.z); E.ally.air = false; return E; }
    for (const x of D.active.slice()) if (ids.includes(x.id)) D.despawn(x);
    const cap = Math.max(1, D.max);
    while (D.active.length >= cap) {
      const far = D.active.slice().sort((p, q) => flat(q.ally.position, this.D.player.position) - flat(p.ally.position, this.D.player.position))[0];
      D.despawn(far);
    }
    const order = ids.slice().sort(() => Math.random() - 0.5);
    for (const id of order) { E = D.spawn(id, { pos, state }); if (E) return E; }
    return null;
  }
  _spot(c0, min, max) {
    const W = this.D.world;
    for (let i = 0; i < 30; i++) { const s = pickCorner(W, c0, min, max, 6); if (s) return s; }
    return null;
  }

  // ------------------------------------------------------------------ lifecycle
  // force / start one encounter. opts.id picks the hero, opts.pos the arena. Returns the encounter or null.
  start(type, opts = {}) {
    this.why = '';
    if (this.cur || !HEROES[type]) { this.why = this.cur ? 'busy' : 'unknown type'; return null; }
    const P = this.D.player.position, W = this.D.world;
    const pos = opts.pos || this._spot(P, 80, 135) || this._spot(P, 45, 190) || this._spot(P, 20, 260);
    if (!pos) { this.why = 'no spot'; return null; }
    const ids = opts.id ? [opts.id] : HEROES[type];
    const c = { type, id: null, E: null, pos: pos.clone(), phase: 'call', age: 0, tj: 0, marker: true, joined: false, drones: [], gates: null, ev: null, wave: 0, dead: 0, score: {}, saved: null, hp0: 1, lastAssist: null };
    this.cur = c;
    const ok = this._setup(c, ids, W);
    if (!ok) { this.why = 'setup failed'; this._clean(c); this.cur = null; return null; }
    const S = store(); S.last = type;
    this.stats.started++; this.stats.byType[type] = (this.stats.byType[type] || 0) + 1;
    c.id = c.E.id; c.E.keep = true;
    c.E.metT = this.dir.time + 1e6;       // the plain "hero met" ping is replaced by the encounter's own (hero:met kind 'ally')
    this._say(c, 'call');
    this.D.living?.ui.toast(t(ENC_TITLE[type]), NAMES[c.id] + ': ' + t(ENC_OBJ[type]), 'special');
    this.mk.label = `${NAMES[c.id].toUpperCase()}`;
    return c;
  }
  _say(c, k) { const L = ENC_LINES[c.type][k]; if (L) this.dir.host.bark(c.id, L, NAMES[c.id].toUpperCase()); }

  _setup(c, ids, W) {
    const P = this.D.player.position, L = this.D.living, T = c.type;
    if (T === 'fight') {
      if (!L) return false;
      c.ev = L.force('holdup', c.pos);
      const hp = this._spot(c.pos, 10, 28) || c.pos;
      c.E = this._hero(ids, hp); if (!c.E) return false;
      c.E.routine.visited.delete(c.ev.id); c.E.routine.ev = c.ev; c.E.routine.set('investigate'); c.E.routine.sprint = true;
    } else if (T === 'chase') {
      if (!L) return false;
      const rp = pickRoadSpot(W, P, 90, 190) || c.pos;   // the event's own picker sends chases 400+ m away; this one starts in view range
      c.ev = L.force('chase', rp, { kind: 'stolen' });
      c.pos.copy(c.ev.pos);
      const hp = this._spot(c.pos, 12, 40) || c.pos;
      c.E = this._hero(ids, hp); if (!c.E) return false;
    } else if (ARENA[T]) {
      c.waves = ARENA[T].waves;
      const hp = this._spot(c.pos, 6, 16) || c.pos;
      c.E = this._hero(ids, hp); if (!c.E) return false;
      c.E.routine.assist(c.pos, 400);
      if (T === 'help') { c.E.ally.hp = c.E.ally.maxHp * 0.4; c.hp0 = 0.4; }
    } else if (T === 'rooftop') {
      c.E = this._hero(ids, c.pos, 'rooftop'); if (!c.E) return false;
      c.E.routine.choose('rooftop');
    } else if (T === 'train') {
      const hp = this._spot(c.pos, 4, 12) || c.pos;
      c.E = this._hero(ids, hp); if (!c.E) return false;
      c.E.routine.assist(c.pos, 400);
    } else if (T === 'race') {
      c.E = this._hero(['thor'], new THREE.Vector3(P.x + 14, Math.max(P.y, W.groundHeight(P.x, P.z) + 40), P.z)); if (!c.E) return false;
      this._raceSetup(c);
    }
    return !!c.E;
  }

  end(ok, why = '') {
    const c = this.cur; if (!c) return;
    this.cur = null;
    const S = store(), now = this.now;
    this._clean(c);
    if (why === 'abort') return;
    S.next = now + (ok ? rnd(...COOL_OK) : rnd(...COOL_FAIL));
    if (ok) { S.done++; this.stats.ok++; S.by[c.type] = (S.by[c.type] || 0) + 1; this._reward(c); } else { S.fail++; this.stats.fail++; this._say(c, 'fail'); }
    livingSave.touch();
    c.result = ok ? 'ok' : why || 'fail';
    this.last = c;
  }

  _clean(c) {
    for (const d of c.drones) if (d.alive) { d.alive = false; d.group?.removeFromParent?.(); const i = this.D.enemies.list.indexOf(d); if (i >= 0) this.D.enemies.list.splice(i, 1); }
    c.drones.length = 0;
    if (c.gates) { for (const g of c.gates) { g.mesh.removeFromParent(); g.mesh.geometry.dispose(); g.mesh.material.dispose(); } c.gates = null; }
    const E = c.E;
    if (E?.active && !E.roam) {
      const r = E.routine, a = E.ally;
      r.script = null; if (c.oldOk) a.targetOk = c.oldOk;
      if (r.as) { r.as = null; }
      E.metT = this.dir.time; E.keep = false;
      r.cancel?.(); r.set('patrol'); r.choose();
    }
    if (c.ev && c.ev.state && isLive(c.ev.state)) { /* the event keeps running as ordinary content */ }
  }

  // ------------------------------------------------------------------ per frame
  _tick(c, dt) {
    const P = this.D.player, pp = P.position, E = c.E;
    c.age += dt;
    if (P.dead) { this.end(false, 'player down'); return; }
    if (c.age > TIMEOUT && !c.joined) { this.end(false, 'unanswered'); return; }
    if (!E.active) { c.lost = (c.lost || 0) + 1; c.lostD = Math.round(flat(this.D.player.position, E.ally.position));   // despawned away from the player: bring the hero back next to the action (twice at most)
      if ((c.respawns = (c.respawns || 0) + 1) > 2 || c.type === 'race') { this.end(false, 'hero lost'); return; }
      const s = this._spot(c.type === 'chase' ? (c.ev?.ent?.car?.position || c.pos) : c.pos, 15, 60);
      const n = s && this._hero([c.id], s);
      if (!n) { this.end(false, 'hero lost'); return; }
      c.E = n; n.metT = this.dir.time + 1e6; n.keep = true;
      if (ARENA[c.type] || c.type === 'train') n.routine.assist(c.pos, 400);
      return;
    }
    const ap = E.ally.position;
    if (flat(pp, ap) > FAR && flat(pp, c.pos) > FAR) { this.end(false, 'left'); return; }
    // the marker follows the hero, or sits on the arena / the next gate
    const gt = c.type === 'race' && c.gates ? c.gates[Math.min(c.gi, c.gates.length - 1)].p : null;
    const fixed = ARENA[c.type] || c.type === 'train';
    this.mk.position.set(gt ? gt.x : fixed ? c.pos.x : ap.x, (gt ? gt.y : ap.y) + 6, gt ? gt.z : fixed ? c.pos.z : ap.z);
    // joining
    if (!c.joined && flat(pp, c.type === 'chase' ? ap : c.pos) < (c.type === 'race' ? 1e9 : ARRIVE) && c.type !== 'rooftop') this._join(c);
    switch (c.type) {
      case 'fight': this._fight(c, dt); break;
      case 'chase': this._chase(c, dt); break;
      case 'rooftop': this._rooftop(c, dt); break;
      case 'train': this._train(c, dt); break;
      case 'race': this._race(c, dt); break;
      default: this._arena(c, dt);
    }
  }
  _join(c) {
    c.joined = true; c.phase = 'joined';
    this._say(c, 'join');
    bus.emit('hero:met', { id: c.id, name: NAMES[c.id], kind: 'ally', region: regionOf(this.D.player.position.x, this.D.player.position.z), pos: { x: c.E.ally.position.x, z: c.E.ally.position.z } });
  }

  // ---- fight: a real holdup event with the hero already on it
  _fight(c, dt) {
    const ev = c.ev, R = c.E.routine;
    if (!ev || !isLive(ev.state)) { this.end(ev?.state === 'completed', ev ? 'event ' + ev.state : 'no event'); return; }
    if (R.ev !== ev && !c.E.ally.target) { R.ev = ev; if (R.st !== 'investigate') R.set('investigate'); }
    R.visited.delete(ev.id);
    void dt;
  }

  // ---- chase: the hero follows the car; the player stops it
  _chase(c, dt) {
    const ev = c.ev;
    if (!ev || !isLive(ev.state)) { this.end(ev?.state === 'completed', ev ? 'event ' + ev.state : 'no event'); return; }
    const car = ev.ent?.car, tp = car?.position || ev.pos;
    c.pos.set(tp.x, tp.y, tp.z);
    const R = c.E.routine;
    // the hero keeps up with the car: if it fell far behind, it blinks to a street spot near it (rate-limited)
    if ((c.blink = (c.blink || 0) - dt) <= 0 && flat(c.E.ally.position, tp) > 110 && flat(this.D.player.position, tp) < 260) {
      const s = this._spot(tp, 14, 45);
      if (s) { c.blink = 10; this.dir.fx.ring?.(c.E.ally.position.clone().setY(c.E.ally.position.y + 1), new THREE.Color(0x9fd8ff), 5, 0.4); c.E.ally.position.copy(s); c.E.ally.air = false; this.dir.fx.ring?.(s.clone().setY(s.y + 1), new THREE.Color(0x9fd8ff), 8, 0.6); c.lastAssist = null; }
    }
    if (!c.lastAssist || flat(c.lastAssist, tp) > 30 || (R.st !== 'assist' && !c.E.ally.target)) { R.assist(tp, 60); c.lastAssist = { x: tp.x, z: tp.z }; R.sprint = true; }
    void dt;
  }

  // ---- rooftop: wait for the player to land near the perched hero
  _rooftop(c, dt) {
    const E = c.E, R = E.routine, a = E.ally, pp = this.D.player.position;
    if (R.phase === 2 || a.perched) R.hold = Math.max(R.hold, 6);   // stays up there while the player is on the way
    if (c.chat) {
      c.chat -= dt;
      if (!c.said2 && c.chat < 1.6) { c.said2 = true; this.dir.host.bark(c.id, ENC_LINES.rooftop.chat, NAMES[c.id].toUpperCase()); }
      if (c.chat <= 0) this.end(true);
      return;
    }
    const near = flat(pp, a.position) < 30 && Math.abs(pp.y - a.position.y) < 45;
    if ((a.perched || c.age > 60) && near) {
      c.joined = true; c.phase = 'chat'; c.chat = 3.2;
      this._say(c, 'join');
      // a short intel lead: the nearest live event the player has not found yet becomes visible on the map
      const L = this.D.living; let best = null, bd = 1e9;
      for (const ev of L?.events || []) if (isLive(ev.state) && !ev.discovered) { const d = flat(ev.pos, pp); if (d < bd) { bd = d; best = ev; } }
      if (best) { best.discovered = true; c.lead = best.id; L.ui.toast(t('INTEL LEAD'), t(best.name), best.category); }
      bus.emit('hero:met', { id: c.id, name: NAMES[c.id], kind: 'rooftop', region: regionOf(pp.x, pp.z), pos: { x: a.position.x, z: a.position.z } });
    }
  }

  // ---- arena encounters (joint / help / defend): waves of anchored drones around the arena centre
  _anchor(c, t) {
    const W = this.D.world;
    for (const d of c.drones) {
      if (!d.alive || !d.anch) continue;
      const k = d.anch, x = c.pos.x + Math.cos(t * k.w + k.ph) * k.r, z = c.pos.z + Math.sin(t * k.w + k.ph) * k.r;
      d.position.set(x, W.groundHeight(x, z) + k.h, z); d.knockV?.set(0, 0, 0);
    }
  }
  _drones(c, n, rMin, rMax, hMin = 2.4, hMax = 3.6) {
    const W = this.D.world, E = this.D.enemies;
    for (let i = 0; i < n; i++) {
      const ph = Math.random() * 6.283, r = rnd(rMin, rMax), x = c.pos.x + Math.cos(ph) * r, z = c.pos.z + Math.sin(ph) * r;
      const d = E.spawnDrone(new THREE.Vector3(x, W.groundHeight(x, z) + 3, z));
      d.anch = { ph, r, w: rnd(0.06, 0.16), h: rnd(hMin, hMax) };
      c.drones.push(d);
    }
  }
  _arena(c, dt) {
    if (!c.joined) return;
    c.tj += dt;
    this._anchor(c, c.tj);
    const alive = c.drones.filter((d) => d.alive).length;
    if (!c.spawnedAny || (alive === 0 && (c.gap = (c.gap ?? 2.2) - dt) <= 0)) {
      if (c.wave >= c.waves.length) { this.end(true); return; }
      const n = c.waves[c.wave++];
      this._drones(c, n, 14, 30);
      c.spawnedAny = true; c.gap = null; c.total = (c.total || 0) + n;
      if (c.wave > 1) { this.dir.host.bark(c.id, ENC_LINES.defend.wave, NAMES[c.id].toUpperCase()); this.D.living?.ui.toast(t('WAVE') + ` ${c.wave}/${c.waves.length}`, '', 'special'); }
    }
    // the hero keeps to the arena (after a wound it rests, coop retreat)
    const R = c.E.routine; if (R.st !== 'assist' && !c.E.ally.target) R.assist(c.pos, 400);
    if (R.hold < 3) R.hold = 3;
  }

  // ---- training: disarmed practice drones at head height, scoreboard in toasts
  _train(c, dt) {
    if (!c.joined) return;
    c.tj += dt;
    if (!c.spawnedAny) {
      c.spawnedAny = true; c.total = 7; c.t0 = c.tj;
      this._drones(c, 7, 12, 30, 3, 11);
      for (const d of c.drones) { d.noAlly = true; d.practice = true; }
    }
    this._anchor(c, c.tj);
    for (const d of c.drones) if (d.alive) { d.shotTimer = 1e9; }
    const left = c.drones.filter((d) => d.alive).length, down = c.total - left;
    if (down !== c.down) { c.down = down; if (down > 0) this.D.living?.ui.toast(t('TRAINING'), `${down}/${c.total} · ${(c.tj - c.t0).toFixed(1)} s`, 'special'); }
    c.E.routine.hold = Math.max(c.E.routine.hold, 3);
    if (!left) { c.score.time = c.tj - c.t0; this.end(true); }
    else if (c.tj - c.t0 > 75) this.end(false, 'time');
  }

  // ---- race: 5 air gates; Thor flies the same course (scripted flight, rubber-banded)
  _raceSetup(c) {
    const W = this.D.world, P = this.D.player.position, yaw = this.D.player.yaw || 0;
    const fwd = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
    c.gates = []; let cur = { x: P.x, z: P.z }, ang = Math.atan2(fwd.z, fwd.x);
    for (let i = 0; i < 5; i++) {
      ang += (i === 0 ? 0 : (i % 2 ? 0.9 : -0.55));
      const d = i === 0 ? 120 : rnd(120, 160), x = cur.x + Math.cos(ang) * d, z = cur.z + Math.sin(ang) * d;
      const y = Math.max(cruiseY(W, { x: cur.x, z: cur.z }, { x, z }), cruiseY(W, { x, z }, { x, z }), 55) + 4;
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(9, 0.7, 8, 36), new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      mesh.position.set(x, y, z); mesh.rotation.y = Math.atan2(cur.x - x, cur.z - z) + Math.PI / 2;
      this.group.add(mesh);
      c.gates.push({ p: mesh.position, mesh });
      cur = { x, z };
    }
    c.gi = 0; c.hgi = 0; c.cd = 3.4; c.rt = 0; c.pDone = -1; c.hDone = -1;
    c.oldOk = c.E.ally.targetOk; c.E.ally.targetOk = () => false;
    const R = c.E.routine; R.cancel(); R.set('patrol');
    R.flying = true; R.fp = { goal: c.gates[0].p, cy: c.gates[0].p.y, pitch: 0 }; R.sp && 0;
    const h = c.E.ally.hero; h.pose = 'fly'; h.airborne = true; h.root.rotation.order = 'YXZ';
    R.script = (dt) => this._thorFly(c, dt);
    c.E.ally.position.y = Math.max(c.E.ally.position.y, P.y);
  }
  _thorFly(c, dt) {
    const a = c.E.ally, h = a.hero, p = a.position, pp = this.D.player.position;
    if (c.cd > 0 || c.hgi >= c.gates.length) { h.speed = 0; h.state = 'idle'; return; }
    const g = c.gates[c.hgi].p, dx = g.x - p.x, dy = g.y - p.y, dz = g.z - p.z, d = Math.hypot(dx, dy, dz) || 1;
    // rubber band: faster when the player is ahead, easier when Thor leads by a lot
    const dPl = Math.hypot(g.x - pp.x, g.y - pp.y, g.z - pp.z);
    const sp = THREE.MathUtils.clamp(46 + (d - dPl) * 0.35, 30, 64);
    const k = Math.min(1, sp * dt / d);
    p.x += dx * k; p.y += dy * k; p.z += dz * k;
    const want = Math.atan2(-dx, -dz); let dh = want - h.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    h.heading += THREE.MathUtils.clamp(dh, -dt * 4, dt * 4);
    h.root.rotation.x += (-1.1 - h.root.rotation.x) * Math.min(1, dt * 4);
    h.speed = 0; h.state = 'idle';
    if (d < 8) { c.hgi++; if (c.hgi >= c.gates.length) c.hDone = c.rt; }
  }
  _race(c, dt) {
    const pp = this.D.player.position, R = c.E.routine;
    if (!c.joined) this._join(c);
    if (c.cd > 0) {
      const n0 = Math.ceil(c.cd); c.cd -= dt;
      if (Math.ceil(c.cd) !== n0 && c.cd > 0) this.D.living?.ui.toast(String(Math.ceil(c.cd)), t('RACE'), 'special');
      if (c.cd <= 0) this.D.living?.ui.toast(t('GO!'), t('Fly the gates'), 'special');
    } else c.rt += dt;
    if (!R.flying) { R.flying = true; }
    // gate visuals + passing
    c.gates.forEach((g, i) => { g.mesh.material.opacity = i === c.gi ? 0.9 : i < c.gi ? 0.08 : 0.3; g.mesh.material.color.setHex(i === c.gi ? 0xffe066 : 0x66ccff); g.mesh.rotation.z += dt * 0.6; });
    if (c.cd <= 0 && c.gi < c.gates.length) {
      const g = c.gates[c.gi].p;
      if (Math.hypot(pp.x - g.x, pp.y - g.y, pp.z - g.z) < 12) {
        c.gi++;
        this.D.living?.ui.toast(t('GATE'), `${c.gi}/${c.gates.length}`, 'special');
        if (c.gi >= c.gates.length) c.pDone = c.rt;
      }
    }
    if (c.pDone >= 0) {
      // the player finished: wait (briefly) for Thor, then settle the result
      c.settle = (c.settle || 0) + dt;
      if (c.hDone >= 0 || c.settle > 6) {
        const win = c.hDone < 0 || c.pDone <= c.hDone;
        c.win = win; c.score.time = c.pDone;
        this.dir.host.bark(c.id, win ? ENC_LINES.race.win : ENC_LINES.race.lose, NAMES[c.id].toUpperCase());
        this.end(true);
      }
    } else if (c.rt > 130) this.end(false, 'time');
    else if (c.hDone >= 0 && c.rt - c.hDone > 40) this.end(false, 'time');
  }

  // ------------------------------------------------------------------ rewards
  _reward(c) {
    const L = this.D.living, rw = { ...REWARD[c.type] };
    const st = { time: c.age, par: c.type === 'train' ? 40 : 150, civSaved: 0, civLost: 0, collateral: 0, damage: 0, optTotal: 1, optDone: c.type === 'race' && c.win ? 1 : c.type === 'train' && c.score.time < 30 ? 1 : c.type === 'defend' ? 1 : 0 };
    if (c.type === 'train') { st.time = c.score.time; st.par = 30; }
    if (c.type === 'race') { st.time = c.score.time || 100; st.par = 90; }
    const score = scoreOf(st), rank = rankOf(score);
    const got = grant(rw, score, L?.sink);
    const region = regionOf(this.D.player.position.x, this.D.player.position.z);
    addRep(region, c.type === 'defend' ? 6 : 3);
    c.rank = rank; c.score.value = score; c.got = got;
    const sub = [`RANK ${rank} (${score})`, got.credits ? `+${got.credits} R&D` : '', got.components ? `+${got.components} COMP` : '', ...got.items].filter(Boolean).join(' · ');
    L?.ui.toast(t(ENC_TITLE[c.type]) + ' · ' + t('COMPLETE'), sub, 'special');
    if (c.type !== 'race') this._say(c, 'done'); else if (!c.win && c.win !== false) this._say(c, 'done');
    L?.save.pushHistory?.({ id: 'enc' + store().done, type: 'hero_' + c.type, root: 'hero_' + c.type, name: NAMES[c.id] + ' · ' + ENC_TITLE[c.type], outcome: 'completed:ally', rank, score, at: Math.round(this.now) });
    bus.emit('hero:encounter', { type: c.type, id: c.id, rank, score });
  }

  snapshot() { const c = this.cur; return c ? { type: c.type, id: c.id, phase: c.phase, joined: c.joined, age: +c.age.toFixed(1), wave: c.wave, drones: c.drones.filter((d) => d.alive).length, gi: c.gi, hgi: c.hgi } : null; }
}
void groundOk; void _a; void _b; void pick;

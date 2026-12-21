// ---------------------------------------------------------------------------
// Large events (rare, never simultaneous, always announced first):
//   chitauri_strike  localized Chitauri incursion (reuses invasion.swarm)
//   hulk_battle      same incursion, but the Hulk ally joins (src/hulk, solo mode)
//   giant / paramilitary  see types/giant.js, types/paramilitary.js
//   leviathan        the full portal + creature battle (src/invasion via large.leviathan)
// A LargeDirector decides when one may start; each event announces itself
// (JARVIS + toast + tracker countdown) before anything appears.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from './registry.js';
import { livingSave } from './save.js';
import { dirName } from './ui.js';
import { bus } from '../bus.js';
import './types/storm.js';
import './types/blackout.js';
import './types/giant.js';
import './types/paramilitary.js';

const WARN = 26;
const c0 = (m) => m.ctx;
const rnd = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

const dying = (u) => { u.alive = false; u.state = 'dying'; u.t = -Math.random() * 1.5; u.dieT = rnd(1.5, 3); u.spinX = rnd(-2, 2); u.spinZ = rnd(-4, 4); };

function launchWave(ev, ctx, n) {
  const sw = ctx.enemies.invasion.swarm;
  for (let i = 0; i < n && ev.data.spawned < ev.data.total; i++) {
    const a = Math.random() * 6.28, r = rnd(190, 300);
    _v.set(ev.pos.x + Math.cos(a) * r, ev.pos.y + rnd(120, 190), ev.pos.z + Math.sin(a) * r);
    _w.set(ev.pos.x, ev.pos.y + 30, ev.pos.z).sub(_v).normalize().multiplyScalar(40);
    const role = ['street', 'street', 'roof', 'hunter'][(Math.random() * 4) | 0];
    const u = sw.spawn(_v, _w, role);
    if (!u) break;
    u.evId = ev.id; ev.ent.units.push(u); ev.data.spawned++;
  }
}

function incursion({ id, name, hulk, rewards }) {
  return registerType({
    id, name, category: 'villain', scale: 'large', spawnable: false, cooldown: 900, par: 170, radius: 320, abandonR: 1900, difficulty: 2, rewards,
    create(ev, ctx, params) {
      ev.data = { stage: 'warn', goAt: ctx.mgr.time + WARN, total: (hulk ? 22 : 18) + ev.difficulty * 3, spawned: 0, waveT: 0, civLost: 0, civ: 4 };
      ev.desc = hulk ? 'A gamma signature and a Chitauri strike team are converging. The Hulk will not be picky about collateral.' : 'A Chitauri strike team is dropping into the district. Bring them down and protect the civilians.';
      ev.objectives = [{ id: 'prep', text: 'Brace: arrival in ' + WARN + ' s', progress: '' }];
      ev.expireAt = 1e12; ev.stats.collateral = 0;
    },
    restore(ev) { ev.data.dead = true; },
    spawn(ev, ctx) {
      ev.ent.units = ev.ent.units || []; ev.ent.civs = [];
      for (let i = 0; i < ev.data.civ; i++) {
        const c = ctx.actors.civilian(), a = (i / ev.data.civ) * 6.28 + 0.4, r = rnd(14, 34);
        ctx.actors.place(c, ev.pos.x + Math.cos(a) * r, ev.pos.z + Math.sin(a) * r); c.dead = false; c.threat = 0; ev.ent.civs.push(c);
      }
    },
    despawn(ev, ctx) {
      for (const c of ev.ent.civs || []) ctx.actors.release(c);
      ev.ent.civs = [];
      for (const u of ev.ent.units || []) if (u.evId === ev.id && u.alive) dying(u);
      ev.ent.units = [];
      this.stopHulk(ctx);
    },
    stopHulk(ctx) {
      if (!hulk) return;
      const f = ctx.enemies.invasion.hulk; f.solo = false; f.soloAt = null;
      if (f.state === 'waiting' || f.state === 'loading') f.stop();
    },
    activate(ev, ctx) {
      const D = ev.data; if (D.stage === 'live') return;
      D.stage = 'live'; ev.ent.units ||= [];
      ev.objectives = [
        { id: 'kill', text: 'Bring down the Chitauri strike team', progress: `0/${D.total}` },
        { id: 'protect', text: 'Keep every civilian alive', optional: true },
        { id: 'fast', text: 'Finish within 150 s of the drop', optional: true },
      ];
      ctx.hud.banner?.(hulk ? 'GAMMA SIGNATURE' : 'CHITAURI DROP');
      ctx.hud.jarvis(hulk ? 'Strike team is on the ground, and the Hulk is coming in hot. Try to keep him pointed at them.' : 'They are dropping in now, sir. Protect the civilians.');
      if (hulk) { const f = ctx.enemies.invasion.hulk; if (f.state === 'off') { f.solo = true; f.soloAt = ev.pos.clone(); f.summon(); D.hulkOn = true; } }
      launchWave(ev, ctx, 8);
    },
    logic(ev, dt, ctx) {
      const m = ctx.mgr, D = ev.data;
      if (D.dead) { m.cancel(ev, 'lost on reload'); return; }
      if (D.stage === 'warn') {
        const left = Math.ceil(D.goAt - m.time);
        m.setObj(ev, 'prep', { text: `Brace: arrival in ${Math.max(0, left)} s` });
        if (left <= 0 && !ctx.player.dead) { if (!ev.spawned) m._spawn(ev); m.activate(ev); }
        return;
      }
      if (!ev.spawned) return;
      if (ev.state === 'active') {
        D.waveT -= dt;
        const alive = ev.ent.units.filter((u) => u.evId === ev.id && u.alive).length;
        if (D.waveT <= 0 && D.spawned < D.total && alive < 12) { D.waveT = rnd(9, 14); launchWave(ev, ctx, 5 + (Math.random() * 3 | 0)); }
        // a civilian is lost when a soldier camps on it while Iron Man is away
        for (const c of ev.ent.civs) {
          if (c.dead) continue;
          const away = c.position.distanceTo(ctx.player.position) > 55;
          let near = false;
          for (const u of ev.ent.units) if (u.alive && u.position.distanceToSquared(c.position) < 900) { near = true; break; }
          c.threat = near && away ? c.threat + dt : Math.max(0, c.threat - dt);
          if (c.threat > 9) { c.dead = true; D.civLost++; ev.stats.civLost++; ctx.fx.explosion(c.position.clone(), 0.8, false); ctx.actors.release(c); m.setObj(ev, 'protect', { text: 'Keep every civilian alive (lost ' + D.civLost + ')' }); }
        }
        const killed = D.spawned - alive;
        m.setObj(ev, 'kill', { progress: `${killed}/${D.total}` });
        if (D.spawned >= D.total && alive === 0) {
          if (!D.civLost) m.setObj(ev, 'protect', { done: true });
          if (m.time - ev.tAct <= 150) m.setObj(ev, 'fast', { done: true });
          this.stopHulk(ctx);
          m.complete(ev, hulk ? 'battle won' : 'repelled');
        } else if (ctx.player.dead) { this.stopHulk(ctx); m.fail(ev, 'iron man down'); }
      }
    },
    onComplete(ev, f, st, ctx) { ctx.hud.jarvis('Skies are clear. Good work, sir.'); },
  });
}

incursion({ id: 'chitauri_strike', name: 'CHITAURI INCURSION', hulk: false, rewards: { credits: 420, components: 6, cosmetic: 'patrol_decal', blueprint: 'field_sensors', database: 'chitauri_strike_data' } });
incursion({ id: 'hulk_battle', name: 'GAMMA BATTLE', hulk: true, rewards: { credits: 520, components: 7, cosmetic: 'gamma_green', database: 'gamma_battle_footage', achievement: 'green_giant_ally' } });

registerType({
  id: 'leviathan', name: 'LEVIATHAN BREACH', category: 'villain', scale: 'large', spawnable: false, cooldown: 1200, par: 260, radius: 400, abandonR: 3200, difficulty: 3,
  rewards: { credits: 800, components: 10, database: 'leviathan_breach_scans', achievement: 'leviathan_slayer' },
  create(ev, ctx) {
    ev.data = { stage: 'warn', goAt: ctx.mgr.time + WARN + 8, kills0: 0 };
    ev.desc = 'A spatial tear is opening over the city. Something enormous is coming through.';
    ev.objectives = [{ id: 'prep', text: `Brace: breach in ${WARN + 8} s`, progress: '' }];
    ev.expireAt = 1e12;
  },
  restore(ev) { ev.data.dead = true; },
  spawn() {},
  despawn() {},
  activate(ev, ctx) {
    const D = ev.data; if (D.stage === 'live') return;
    D.stage = 'live'; D.kills0 = ctx.enemies.invasion.swarm.kills;
    ctx.large.leviathan?.();
    ev.ent.entry = ctx.enemies.boss;
    ev.objectives = [
      { id: 'boss', text: 'Bring down the Leviathan', progress: '' },
      { id: 'swarm', text: 'Shoot down 15 Chitauri', optional: true, progress: '0/15' },
      { id: 'fast', text: 'Finish within 300 s', optional: true },
    ];
    ctx.hud.banner?.('LEVIATHAN');
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, inv = ctx.enemies.invasion;
    if (D.dead) { m.cancel(ev, 'lost on reload'); return; }
    if (D.stage === 'warn') {
      const left = Math.ceil(D.goAt - m.time);
      m.setObj(ev, 'prep', { text: `Brace: breach in ${Math.max(0, left)} s` });
      if (left <= 0 && !ctx.player.dead) { if (inv.active) { m.cancel(ev, 'busy'); return; } m.activate(ev); }
      return;
    }
    if (ev.state !== 'active') return;
    const e = ev.ent.entry;
    const k = Math.max(0, inv.swarm.kills - D.kills0);
    m.setObj(ev, 'swarm', { progress: `${Math.min(15, k)}/15`, done: k >= 15 });
    if (e && !e.alive) { if (m.time - ev.tAct <= 300) m.setObj(ev, 'fast', { done: true }); m.complete(ev, 'creature down'); }
    else if (!e || (!inv.active && !ctx.enemies.boss)) m.cancel(ev, 'ended');
    else if (ctx.player.dead) m.fail(ev, 'iron man down');
  },
});

// -------------------------------------------------------------------------
export class LargeDirector {
  constructor(mgr) {
    this.mgr = mgr; this.last = livingSave.data.large.last;
    const L = livingSave.data.large;
    if (!L.next || L.next < mgr.time) L.next = mgr.time + rnd(240, 420);   // the first one is a while away
    this.enabled = true;
    // every large event announces its end on the bus (bigevent:end); wraps the manager's single exit point
    const fin = mgr._finish.bind(mgr);
    mgr._finish = (ev, state, linger) => { fin(ev, state, linger); if (ev.scale === 'large') this.ended(ev, state); };
  }
  ended(ev, state) {
    const c = this.mgr.ctx, D = ev.data || {};
    try { ev.def.onEnd?.(ev, c); } catch (e) { console.warn('[large] onEnd', e); }
    const result = D.result || (state === 'completed' ? 'won' : state === 'failed' ? 'lost' : 'partial');
    bus.emit('bigevent:end', { id: ev.type, name: ev.name, result, region: ev.region, pos: { x: ev.pos.x, z: ev.pos.z }, civSaved: ev.stats.civSaved || 0, civLost: ev.stats.civLost || 0, collateral: ev.stats.collateral || 0 });
  }
  get live() { return this.mgr.events.find((e) => e.scale === 'large') || null; }
  busy() {
    const m = this.mgr, c = m.ctx, inv = c.enemies.invasion;
    return !!(this.live || inv.active || inv.hulk.state !== 'off' || c.enemies.boss || c.player.indoors || c.player.dead || m.events.some((e) => e.state === 'active' || (e.type === 'villain' && e.data?.stage === 'live' && e.state !== 'completed' && e.state !== 'failed' && e.state !== 'cancelled')));
  }
  update() {
    if (!this.enabled) return;
    const m = this.mgr, L = livingSave.data.large;
    if (m.time < L.next || this.busy()) return;
    const done = Object.values(livingSave.data.completed).reduce((a, b) => a + b, 0);
    if (done < 3) { L.next = m.time + 60; return; }
    const hr = c0(this.mgr).env?.hours ?? 12, night = hr >= 18 || hr < 5;
    const pool = [['chitauri_strike', 0.5], ['hulk_battle', 0.3], ['leviathan', 0.2], ['storm_extreme', 0.3], ['blackout', night ? 0.35 : 0], ['giant', 0.15], ['paramilitary', 0.12]].filter(([k]) => k !== L.last && !((livingSave.data.cooldowns[k] || 0) > m.time));
    if (!pool.length) { L.next = m.time + 120; return; }
    let r = Math.random() * pool.reduce((a, b) => a + b[1], 0), k = pool[0][0];
    for (const [id, w] of pool) { if ((r -= w) <= 0) { k = id; break; } }
    this.start(k);
  }
  start(kind, params = {}) {
    const m = this.mgr, c = m.ctx, p = c.player.position, yaw = c.player.yaw || 0, L = livingSave.data.large;
    // site: ~330 m ahead of the player, snapped to open ground
    const x = p.x - Math.sin(yaw) * 330, z = p.z - Math.cos(yaw) * 330;
    const pos = new THREE.Vector3(x, c.world.groundHeight(x, z), z);
    if (kind === 'giant' && params.industrial == null) params = { ...params, industrial: Math.random() < 0.4 };
    const ev = m.create(kind, pos, params);
    ev.discovered = true; livingSave.data.tracked = ev.id;
    pos.copy(ev.pos);   // a type may relocate itself (the giant surfaces in the river)
    bus.emit('bigevent:start', { id: kind, name: ev.name, region: ev.region, pos: { x: pos.x, z: pos.z } });
    L.last = kind; L.next = m.time + rnd(660, 960); L.done++;
    const d = dirName(pos.x - p.x, pos.z - p.z), sec = Math.ceil(ev.data.goAt - m.time);
    const line = { chitauri_strike: `Sir, a Chitauri strike team is inbound to the ${d}. Drop in ${sec} seconds.`, hulk_battle: `Sir, I am reading a gamma signature converging with a strike team to the ${d}. ${sec} seconds.`, leviathan: `Sir, a spatial tear is forming. Prepare for a breach in ${sec} seconds.`,
      storm_extreme: `Sir, a supercell is closing on the ${d}. Expect lightning, crosswinds and several emergencies at once in ${sec} seconds.`,
      giant: ev.data.ind ? `Sir, the ground of the Ironworks is cracking open to the ${d}. Something colossal is breaking out, in ${sec} seconds.` : `Sir, the river is swelling to the ${d}. Something colossal is rising, in ${sec} seconds.`,
      paramilitary: `Sir, a private army, the Meridian Contract Group, is moving on the district to the ${d}. Convoys inbound in ${sec} seconds.`,
      blackout: `Sir, someone is breaking into the power grid to the ${d}. Intrusion in ${sec} seconds.` }[kind];
    c.hud.jarvis(line);
    c.hud.alert?.('MAJOR THREAT INBOUND', 'crit', 3);
    m.ui.toast('MAJOR THREAT', `${ev.name} · ${sec}s`, 'villain');
    return ev;
  }
}

// ---------------------------------------------------------------------------
// GROUP COMBAT family: armed groups holed up in a parking lot, a warehouse, an industrial yard or
// ambushing on an avenue. The objective varies:
//   clear    defeat everyone
//   escape   they break for a getaway vehicle one by one: stop them before they reach it
//   disable  shut down 2-3 pieces of equipment (hover next to them) while the guards fight
// Reuses actors.thug + crime/crew.js behaviours; at most 7 hostiles at once.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { crewTick, setBhv } from '../crime/crew.js';
import { findOpenGround } from '../crime/ground.js';
import { addAftermath, comment } from '../crime/aftermath.js';
import { ri, rf, lvl, pickW, hold, setMk, d2, foes, alive, disc, dropMesh } from './mm.js';

const SITES = {
  parking: { name: 'PARKING LOT AMBUSH', desc: 'An armed group is waiting among the cars of a parking lot.', cover: 2, look: 'gang' },
  warehouse: { name: 'WAREHOUSE STRONGHOLD', desc: 'Mercenaries have taken over a warehouse yard.', cover: 1, look: 'merc' },
  industrial: { name: 'INDUSTRIAL YARD SHOWDOWN', desc: 'A hardened crew is guarding an industrial yard.', cover: 1, look: 'armored' },
  avenue: { name: 'AVENUE ROADBLOCK', desc: 'Gunmen have blocked an avenue and are shooting at anything that moves.', cover: 2, look: 'robber' },
};
const GOALS = {
  clear: { add: 'Defeat everyone', credits: 125 },
  escape: { add: 'Do not let them reach the getaway vehicle', credits: 140 },
  disable: { add: 'Shut down the equipment', credits: 150 },
};
const BOX = new THREE.BoxGeometry(2.6, 2.2, 2.2), BOX_M = new THREE.MeshStandardMaterial({ color: 0x3a4250, metalness: 0.5, roughness: 0.5 });
const LED_OK = new THREE.MeshBasicMaterial({ color: 0x5dffa8 }), LED_ON = new THREE.MeshBasicMaterial({ color: 0xff5a3c }), LED = new THREE.BoxGeometry(0.5, 0.3, 0.3);
const HOLD_T = 3;

export default registerType({
  id: 'ambush', name: 'ARMED AMBUSH', category: 'combat', scale: 'small',
  weight: 1.0, cooldown: 110, par: 90, radius: 100, abandonR: 900, difficulty: 1,
  regions: { industrial: 1.8, commercial: 1.1, financial: 0.8, residential: 0.8, tech: 0.9, suburb: 0.6, leisure: 0.5, tower: 0.4 },
  time: (h) => (h >= 19 || h < 6 ? 1.35 : 0.9),
  rewards: { credits: 130, components: 2, blueprint: 'tracer_rounds', database: 'crew_tactics' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(GOALS[ev.data.g].credits * (0.9 + 0.12 * lvl(ev)) * (form === 'partial' ? 0.6 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 340, 1050),

  create(ev, ctx, params = {}) {
    const region = regionOf(ev.pos.x, ev.pos.z), L = lvl(ev);
    const ind = region === 'industrial';
    const site = params.site || pickW({ parking: ind ? 1 : 2, warehouse: ind ? 3 : 0.5, industrial: ind ? 3 : 0.4, avenue: ind ? 1 : 2 });
    const g = params.g || pickW({ clear: 3, escape: 2, disable: 2 });
    const S = SITES[site], n = Math.min(7, 3 + L + (g === 'disable' ? 0 : 1));
    ev.name = S.name; ev.desc = S.desc + ' ' + (g === 'escape' ? 'They will try to run for a vehicle.' : g === 'disable' ? 'Shut down their equipment before it is used.' : 'Take them all down.');
    const gear = [];
    if (g === 'disable') for (let i = 0; i < 2 + (L > 1 ? 1 : 0); i++) { const a = i * 2.2 + rf(0, 1), r = rf(8, 17); gear.push({ x: ev.pos.x + Math.cos(a) * r, z: ev.pos.z + Math.sin(a) * r, done: false, hold: 0 }); }
    const va = rf(0, 6.28);
    ev.data = { site, g, n, killed: 0, escaped: 0, maxEsc: L === 1 ? 3 : 2, gear, t: 0, flee: 0, car: g === 'escape' ? { x: ev.pos.x + Math.cos(va) * 52, z: ev.pos.z + Math.sin(va) * 52 } : null };
    if (D_car(ev.data)) { const o = findOpenGround(ctx.world, ev.data.car.x, ev.data.car.z, 3, 30); ev.data.car = { x: o.x, z: o.z }; }
    ev.par = 70 + n * 8;
    ev.objectives = [
      g === 'disable' ? { id: 'gear', text: GOALS.disable.add, progress: `0/${gear.length}` } : g === 'escape' ? { id: 'stop', text: GOALS.escape.add, progress: `0/${n} down` } : { id: 'clear', text: GOALS.clear.add, progress: `0/${n}` },
      ...(g !== 'clear' ? [{ id: 'clear', text: 'Defeat everyone', optional: true, progress: `0/${n}` }] : []),
      { id: 'fast', text: `Finish within ${ev.par} s of engaging`, optional: true },
    ];
  },
  restore(ev) { ev.data.flee = 0; },

  spawn(ev, ctx) {
    const D = ev.data, S = SITES[D.site], E = ev.ent, A = ctx.actors;
    const left = D.n - D.killed - D.escaped;
    E.foes = foes(ctx, ev.pos.x, ev.pos.z, Math.max(0, left), 7, 22, S.look, { leader: lvl(ev) === 3 && D.g !== 'disable' });
    for (const f of E.foes) setBhv(f, ev.state === 'active' ? 'fight' : 'idle');
    E.cover = []; E.gear = []; E.props = [];
    for (let i = 0; i < S.cover; i++) { const a = rf(0, 6.28), w = A.wreck(); A.place(w, ev.pos.x + Math.cos(a) * rf(5, 12), ev.pos.z + Math.sin(a) * rf(5, 12), null, 1.0); w.group.rotation.y = rf(0, 6.28); E.cover.push(w); }
    D.gear.forEach((g) => {
      const m = new THREE.Mesh(BOX, BOX_M), led = new THREE.Mesh(LED, g.done ? LED_OK : LED_ON); led.position.set(0, 1.4, 1.15); m.add(led); m.userData.led = led;
      m.position.set(g.x, ctx.world.groundHeight(g.x, g.z) + 1.1, g.z); ctx.scene.add(m); E.gear.push(m);
    });
    if (D.car) { const c = A.wreck(); A.place(c, D.car.x, D.car.z, null, 1.0); E.vehicle = c; E.ring = disc(ctx, D.car.x, D.car.z, 7, 0xff5a3c); }
    E.t = 0; E.runT = 0;
  },
  despawn(ev, ctx) {
    const E = ev.ent, A = ctx.actors, D = ev.data;
    if (E.foes?.length) D.killed = D.n - D.escaped - alive(E.foes);
    for (const t of E.foes || []) A.release(t);
    for (const w of E.cover || []) A.release(w);
    if (E.vehicle) A.release(E.vehicle);
    for (const m of E.gear || []) ctx.scene.remove(m);
    dropMesh(ctx, E.ring);
    E.foes = []; E.cover = []; E.gear = []; E.vehicle = null; E.ring = null;
  },
  activate(ev) { for (const f of ev.ent.foes || []) if (f.alive) setBhv(f, 'fight'); ev.ent.runT = 5; },

  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, p = ctx.player.position;
    if (!E.foes) return;
    const act = ev.state === 'active';
    // runners head for the vehicle (staggered: one every few seconds)
    if (act && D.g === 'escape' && D.car) {
      E.runT -= dt;
      if (E.runT <= 0) {
        const cand = E.foes.filter((f) => f.alive && f.bhv !== 'flee' && !f.escaped);
        if (cand.length) { const f = cand[(Math.random() * cand.length) | 0]; setBhv(f, 'flee', { dest: { x: D.car.x, z: D.car.z } }); ctx.mgr.ui.toast('THEY ARE RUNNING', 'Cut them off before the vehicle!', 'combat'); }
        E.runT = 6.5 - lvl(ev) * 1.3;
      }
    }
    for (const f of E.foes) {
      if (f.alive && !f.escaped) crewTick(ctx, f, dt, { range: 105 });
      if (f.escaped && !f.counted) { f.counted = true; D.escaped++; ctx.mgr.ui.toast('ONE GOT AWAY', `${D.escaped}/${D.maxEsc} allowed`, 'combat'); }
    }
    D.gear.forEach((g, i) => {
      const m = E.gear[i]; if (!m || g.done || !act) return;
      if (hold(g, dt, m.position.distanceTo(p) < 9, HOLD_T)) {
        g.done = true; m.userData.led.material = LED_OK; ctx.fx.sparks?.(m.position.clone()); ctx.fx.ring?.(m.position.clone(), new THREE.Color(0.4, 1, 0.7), 8, 0.5);
        ctx.mgr.ui.toast('EQUIPMENT DISABLED', `${D.gear.filter((q) => q.done).length}/${D.gear.length}`, 'combat');
      } else if (g.hold > 0.5 && Math.random() < dt * 3) ctx.fx.sparks?.(m.position.clone());
    });
    if (E.ring) E.ring.rotation.y += dt * 0.7;
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (ev.state === 'active') D.t += dt;
    if (!ev.spawned || !E.foes) return;
    const left = alive(E.foes);
    D.killed = D.n - D.escaped - left;
    const tgt = E.foes.find((f) => f.alive && !f.escaped);
    const nextGear = E.gear?.find((q, i) => !D.gear[i].done);
    setMk(ev, D.g === 'disable' && nextGear ? nextGear.position : tgt ? tgt.position : ev.pos, 10);
    if (ev.state !== 'active') return;
    m.setObj(ev, 'clear', { progress: `${D.killed}/${D.n}` });
    if (D.g === 'escape') m.setObj(ev, 'stop', { progress: `${D.killed}/${D.n} down · ${D.escaped} away` });
    if (D.g === 'disable') m.setObj(ev, 'gear', { progress: `${D.gear.filter((q) => q.done).length}/${D.gear.length}` });
    const fin = (form) => { if (D.t <= ev.par) m.setObj(ev, 'fast', { done: true }); addAftermath(m, { kind: 'scorch', x: ev.pos.x, z: ev.pos.z, ttl: 500, r: 9 }); comment(m, 'crime', ev); m.complete(ev, form); };
    if (D.g === 'escape' && D.escaped >= D.maxEsc) { m.fail(ev, 'they got away'); return; }
    if (D.g === 'disable' && D.gear.every((q) => q.done)) { m.setObj(ev, 'gear', { done: true }); if (left === 0) m.setObj(ev, 'clear', { done: true }); fin('disabled'); return; }
    if (D.g !== 'disable' && left === 0) {
      m.setObj(ev, 'clear', { done: true });
      if (D.g === 'escape') { m.setObj(ev, 'stop', { done: D.escaped === 0 }); fin(D.escaped ? 'partial' : 'cleared'); } else fin('cleared');
    }
  },
});
function D_car(d) { return !!d.car; }
void ri;

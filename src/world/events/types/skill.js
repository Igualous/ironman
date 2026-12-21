// ---------------------------------------------------------------------------
// SKILL family (challenges that reward control, not firepower)
//   landing  land on a marked rooftop pad: score by distance from the centre and touch-down speed
//   summit   reach a secret high perch above the skyline and touch down on it
//   lowfly   fly a course of (<= 12) checkpoints over the streets, never higher than 25 m above the ground
//   cargo    carry a fragile crate to the drop-off: hard accelerations and hits crack it
//   dash     reach a far point against the clock
// Checkpoint counts go through ringpath.clampRings (the global 40-ring ceiling).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { clampRings } from '../ringpath.js';
import { propTick, makeRing, dropZone } from '../crime/carry.js';
import { comment } from '../crime/aftermath.js';
import { lvl, pickW, setMk, d2, disc, dropMesh, newDriver, roofSpot, rf } from './mm.js';

const VARIANTS = {
  landing: { name: 'PRECISION LANDING', desc: 'Touch down in the middle of the rooftop pad. Slow and centred earns the best score.', credits: 110, time: 110 },
  summit: { name: 'SECRET PERCH', desc: 'A hidden ledge above the skyline was reported. Reach the highest point marked and land on it.', credits: 150, time: 150 },
  lowfly: { name: 'LOW-ALTITUDE COURSE', desc: 'Thread a course of checkpoints over the avenues, staying below 25 m, before time runs out.', credits: 130, time: 80 },
  cargo: { name: 'FRAGILE CARGO', desc: 'Carry a fragile crate to the drop-off. Sudden accelerations and hits crack it.', credits: 140, time: 150 },
  dash: { name: 'TIME TRIAL', desc: 'Get to the marked point across the city before the clock runs out.', credits: 100, time: 60 },
};
const VRING = new THREE.TorusGeometry(1, 0.1, 6, 28);
const M_NEXT = new THREE.MeshBasicMaterial({ color: 0x7dffe0, transparent: true, opacity: 0.95, depthWrite: false });
const M_WAIT = new THREE.MeshBasicMaterial({ color: 0x4a6a78, transparent: true, opacity: 0.55, depthWrite: false });
const M_DONE = new THREE.MeshBasicMaterial({ color: 0x5dffa8, transparent: true, opacity: 0.18, depthWrite: false });
const CRATE = new THREE.BoxGeometry(2, 2, 2), CRATE_M = new THREE.MeshStandardMaterial({ color: 0xd9b24a, roughness: 0.6 });
const CK_R = 12, PAD_R = 7;
const clamp01 = (x) => Math.max(0, Math.min(1, x));

export default registerType({
  id: 'skill', name: 'SKILL CHALLENGE', category: 'skill', scale: 'small',
  weight: 0.9, cooldown: 120, par: 60, radius: 80, abandonR: 1800, difficulty: 1,
  regions: { leisure: 1.4, tower: 1.3, financial: 1.2, tech: 1, commercial: 1, residential: 0.9, suburb: 0.8, industrial: 0.6 },
  time: (h) => (h >= 7 && h < 20 ? 1.2 : 0.7),
  rewards: { credits: 120, components: 1, cosmetic: 'ace_trim', database: 'flight_drills' },
  rewardsFor(ev, form) { const V = VARIANTS[ev.data.v]; return { ...ev.rewards, credits: Math.round(V.credits * (0.9 + 0.12 * lvl(ev))) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 330, 950),

  create(ev, ctx, params = {}) {
    const L = lvl(ev);
    let v = params.v || pickW({ landing: 2.2, summit: 1, lowfly: 2, cargo: 1.5, dash: 1.5 });
    const D = ev.data = { v, t: 0, limit: 0, mode: 'idle', k: 0, hp: 100, cks: [], pad: null, dest: null, best: null, tries: 0 };
    const V0 = () => VARIANTS[v];
    if (v === 'landing' || v === 'summit') {
      const r = v === 'landing' ? roofSpot(ctx.world, ev.pos, 60, 380, 40, 115, 10) : roofSpot(ctx.world, ev.pos, 120, 560, 130, 320, 8);
      if (r) { D.pad = { x: r.x, y: r.y, z: r.z, r: v === 'landing' ? PAD_R - (L - 1) * 1.2 : 9 }; ev.pos.set(r.x, r.y, r.z); } else v = D.v = 'dash';
    }
    if (v === 'lowfly') {
      const d = newDriver(ctx, ev.pos.x, ev.pos.z, { skill: 2 }), o = { x: 0, z: 0 };
      const n = clampRings(Math.min(5 + L * 2, Math.floor((d.len || 380) / 44)));
      for (let k = 1; k <= n; k++) { d.at(k * 44, o); const g = ctx.world.groundHeight(o.x, o.z); D.cks.push({ x: o.x, y: g + rf(7, 20), z: o.z }); }
      if (D.cks.length < 3) v = D.v = 'dash'; else { const c = D.cks[0]; ev.pos.set(c.x, ctx.world.groundHeight(c.x, c.z), c.z); }
    }
    if (v === 'cargo' || v === 'dash') {
      const q = pickRoadSpot(ctx.world, ev.pos, v === 'cargo' ? 450 : 800, v === 'cargo' ? 800 : 1250, null, 60);
      D.dest = q ? { x: q.x, z: q.z } : { x: ev.pos.x + 600, z: ev.pos.z + 200 };
    }
    const V = VARIANTS[v]; void V0;
    ev.name = V.name; ev.desc = V.desc;
    const dist = D.dest ? d2(D.dest, ev.pos) : 0;
    D.limit = v === 'dash' ? Math.round(dist / (34 - L * 1.5) + 8) : v === 'cargo' ? Math.round(dist / 12 + 50 - L * 5) : Math.round(V.time - (L - 1) * 8 + (v === 'lowfly' ? D.cks.length * 3 : 0));
    ev.par = Math.round(D.limit * 0.65);
    ev.objectives = v === 'landing' ? [
      { id: 'main', text: 'Land on the marked rooftop pad', progress: '' },
      { id: 'precise', text: 'Score 80+ on the landing', optional: true },
    ] : v === 'summit' ? [
      { id: 'main', text: 'Land on the high perch', progress: '' },
    ] : v === 'lowfly' ? [
      { id: 'main', text: 'Pass every checkpoint', progress: `0/${D.cks.length}` },
      { id: 'low', text: 'Never rise above 25 m from the ground', optional: true },
    ] : v === 'cargo' ? [
      { id: 'main', text: 'Pick up the crate and deliver it to the ring', progress: '100%' },
      { id: 'mint', text: 'Deliver it above 70% condition', optional: true },
    ] : [
      { id: 'main', text: 'Reach the marked point in time', progress: '' },
    ];
    ev.objectives.push({ id: 'fast', text: `Finish within ${ev.par} s of engaging`, optional: true });
  },
  restore(ev) { ev.data.mode = 'idle'; ev.data.k = 0; },

  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent;
    E.rings = []; E.t = 0; E.air = 0; E.wasAir = false; E.acc = 0; E.pv = new THREE.Vector3(); E.tooHigh = false;
    if (D.pad) { E.pad = disc(ctx, D.pad.x, D.pad.z, D.pad.r, 0x7dffe0, D.pad.y, 0.95); E.pad.position.y = D.pad.y + 0.15; E.pad2 = disc(ctx, D.pad.x, D.pad.z, D.pad.r * 0.35, 0xffffff, D.pad.y, 0.9); E.pad2.position.y = D.pad.y + 0.17; }
    D.cks.forEach((c, i) => {
      const m = new THREE.Mesh(VRING, i === D.k ? M_NEXT : i < D.k ? M_DONE : M_WAIT); m.scale.setScalar(CK_R * 0.85); m.position.set(c.x, c.y, c.z);
      const n = D.cks[i + 1] || D.cks[i - 1] || c; m.rotation.y = Math.atan2(n.x - c.x, n.z - c.z) * (D.cks[i + 1] ? 1 : -1) + Math.PI / 2 * 0;
      ctx.scene.add(m); E.rings.push(m);
    });
    if (D.dest) E.dest = disc(ctx, D.dest.x, D.dest.z, D.v === 'dash' ? 22 : 9, 0x7dffe0, null, 0.9);
    if (D.v === 'cargo') {
      const g = new THREE.Mesh(CRATE, CRATE_M); g.position.set(ev.pos.x, ctx.world.groundHeight(ev.pos.x, ev.pos.z) + 1.1, ev.pos.z); ctx.scene.add(g);
      E.crate = { group: g, position: g.position, delivered: D.mode === 'done', lift: 1.1, reach: 9, hold: 0, gone: false };
      E.czone = makeRing(ctx, D.dest.x, D.dest.z, 9, false);
    }
  },
  despawn(ev, ctx) {
    const E = ev.ent;
    for (const m of E.rings || []) ctx.scene.remove(m);
    dropMesh(ctx, E.pad); dropMesh(ctx, E.pad2); dropMesh(ctx, E.dest);
    if (E.crate) ctx.scene.remove(E.crate.group);
    dropZone(ctx, E.czone);
    E.carryP = null; E.rings = []; E.pad = E.pad2 = E.dest = E.crate = E.czone = null;
  },
  activate(ev, ctx) {
    const D = ev.data; D.mode = 'run'; D.t = 0;
    if (D.dest && ctx.mgr.map && !ctx.mgr.map.waypoint) ctx.mgr.map.setWaypoint?.(D.dest.x, D.dest.z);
  },

  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, p = ctx.player.position, m = ctx.mgr;
    if (!E.rings || ev.state !== 'active' || D.mode !== 'run') return;
    E.t += dt;
    if (D.v === 'lowfly') {
      const c = D.cks[D.k];
      if (c && Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) < CK_R) {
        E.rings[D.k].material = M_DONE; D.k++;
        if (E.rings[D.k]) E.rings[D.k].material = M_NEXT;
        ctx.fx.ring?.(new THREE.Vector3(c.x, c.y, c.z), new THREE.Color(0.4, 1, 0.7), 10, 0.5);
        m.setObj(ev, 'main', { progress: `${D.k}/${D.cks.length}` });
      }
      if (p.y - ctx.world.groundHeight(p.x, p.z) > 25 && !E.tooHigh && D.k > 0) { E.tooHigh = true; m.setObj(ev, 'low', { text: 'Never rise above 25 m from the ground (broken)' }); }
    }
    if (D.v === 'landing' || D.v === 'summit') {
      const P = ctx.player, onRoof = D.pad && Math.hypot(p.x - D.pad.x, p.z - D.pad.z) < D.pad.r + 8 && Math.abs(p.y - D.pad.y) < 5;
      if (!P.grounded) { E.air = P.speed; E.wasAir = true; }
      else if (E.wasAir) {
        E.wasAir = false;
        if (onRoof) {
          const dist = Math.hypot(p.x - D.pad.x, p.z - D.pad.z), impact = E.air;
          if (D.v === 'summit') { D.best = { dist, impact }; return; }
          const prec = clamp01(1 - dist / D.pad.r) * 0.6 + clamp01(1 - impact / 28) * 0.4;
          if (dist <= D.pad.r) { D.best = { dist, impact, prec }; }
          else { D.tries++; m.ui.toast('OFF THE PAD', `${Math.round(dist)} m from the centre. Lift off and try again.`, 'skill'); }
        }
      }
    }
    if (D.v === 'cargo' && E.crate) {
      const was = !!E.carryP, done = propTick(ctx, ev, [E.crate], E.czone, dt, { cat: 'skill' });
      if (E.carryP) {
        // condition: hard accelerations and damage taken crack it
        E.acc += dt;
        if (E.acc >= 0.2) {
          const a = E.pv.set(ctx.player.velocity.x, ctx.player.velocity.y, ctx.player.velocity.z).sub(E.prev || E.pv).length() / E.acc;
          E.prev = (E.prev || new THREE.Vector3()).copy(ctx.player.velocity); E.acc = 0;
          if (a > 42) D.hp -= Math.min(14, (a - 42) * 0.18);
          if (ctx.player.health < (E.hp0 ?? ctx.player.health) - 1) D.hp -= Math.min(20, (E.hp0 - ctx.player.health) * 0.5);
        }
        E.hp0 = ctx.player.health;
        D.hp = Math.max(0, D.hp);
        m.setObj(ev, 'main', { progress: `${Math.round(D.hp)}%` });
      } else if (was) { E.prev = null; }
      if (done.length) { D.mode = 'done'; }
    }
    if (D.v === 'dash' && d2(p, D.dest) < 24) D.mode = 'done';
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, p = ctx.player.position;
    if (!ev.spawned) return;
    const act = ev.state === 'active';
    if (act && D.mode === 'run') D.t += dt;
    // marker follows the current step
    const c = D.cks[D.k];
    const tgt = D.v === 'lowfly' ? (c || ev.pos) : D.v === 'cargo' ? (E.carryP ? D.dest : (E.crate?.position || ev.pos)) : D.dest || D.pad || ev.pos;
    setMk(ev, { x: tgt.x, y: tgt.y ?? ctx.world.groundHeight(tgt.x, tgt.z), z: tgt.z }, D.v === 'landing' || D.v === 'summit' ? 18 : 10);
    if (!act) return;
    const left = Math.max(0, Math.round(D.limit - D.t));
    if (D.v === 'dash') m.setObj(ev, 'main', { progress: `${Math.round(d2(p, D.dest))} m · ${left} s` });
    if (D.v === 'landing' || D.v === 'summit') m.setObj(ev, 'main', { progress: `${left} s` });
    if (D.v === 'lowfly') m.setObj(ev, 'main', { progress: `${D.k}/${D.cks.length} · ${left} s` });
    const win = () => {
      if (D.t <= ev.par) m.setObj(ev, 'fast', { done: true });
      comment(m, 'rescue', ev);
    };
    if (D.v === 'cargo' && D.hp <= 0) { m.fail(ev, 'the cargo was destroyed'); return; }
    if (D.t > D.limit && D.mode === 'run') { m.fail(ev, 'time ran out'); return; }
    if ((D.v === 'landing' || D.v === 'summit') && D.best) {
      const sc = D.v === 'landing' ? Math.round((D.best.prec ?? 0) * 100) : 100;
      if (D.v === 'landing') m.setObj(ev, 'precise', { done: sc >= 80 });
      m.ui.toast(D.v === 'landing' ? `LANDING SCORE ${sc}` : 'PERCH REACHED', D.v === 'landing' ? `${D.best.dist.toFixed(1)} m off centre at ${Math.round(D.best.impact)} m/s` : 'Nobody expected anyone up here.', 'skill');
      win(); m.complete(ev, D.v === 'landing' ? (sc >= 80 ? 'perfect' : 'landed') : 'reached', { precision: sc / 100 }); return;
    }
    if (D.v === 'lowfly' && D.k >= D.cks.length) { if (!E.tooHigh) m.setObj(ev, 'low', { done: true }); win(); m.complete(ev, E.tooHigh ? 'flown' : 'clean'); return; }
    if (D.v === 'cargo' && D.mode === 'done') { m.setObj(ev, 'mint', { done: D.hp >= 70 }); win(); m.complete(ev, D.hp >= 70 ? 'intact' : 'cracked'); return; }
    if (D.v === 'dash' && D.mode === 'done') { win(); m.complete(ev, 'on time'); }
  },
});

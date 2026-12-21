// Race a rival drone through a ring course. Beat it to the last ring, or shoot it down.
import * as THREE from 'three';
import { audio } from '../../../audio.js';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { genRingPath, clampRings } from '../ringpath.js';

const RGEO = new THREE.TorusGeometry(11, 0.8, 8, 28);
const mk = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
const MAT = { next: mk(0x8fffb0, 0.95), future: mk(0x9d7bff, 0.3) };
const DGEO = new THREE.OctahedronGeometry(1.6);
const DMAT = new THREE.MeshBasicMaterial({ color: 0xff4fd0, fog: false });
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

export default registerType({
  id: 'droneRace', name: 'RIVAL DRONE RACE', category: 'challenge', scale: 'small',
  weight: 0.8, cooldown: 130, par: 40, radius: 70, difficulty: 1, minCompleted: 1,
  regions: { leisure: 1.5, financial: 1.1, tower: 1.2, commercial: 1, tech: 1.3, residential: 0.7, industrial: 0.6, suburb: 0.8 },
  time: (h) => (h >= 7 && h < 21 ? 1.3 : 0.6),
  weather: { storm: 0.1, fog: 0.2, rain: 0.5 },
  rewards: { credits: 120, components: 1, cosmetic: 'rival_wake', database: 'rival_flight_logs' },
  pickLocation(ctx, p) { const v = pickRoadSpot(ctx.world, p, 350, 950); if (v) v.y += 58; return v; },

  create(ev, ctx) {
    ev.desc = 'A rival drone is daring you to a race. Clear every ring before it does, or shoot it out of the sky.';
    const rings = genRingPath([ev.pos.x, ev.pos.y, ev.pos.z], { n: clampRings(8 + Math.floor(Math.random() * 8)), world: ctx?.world, dist: [100, 135] });
    ev.data = { rings, idx: 0, rv: 0, started: false, speed: 46 + ev.difficulty * 5 };
    ev.objectives = [{ id: 'race', text: 'Beat the rival to the last ring', progress: '' }, { id: 'shoot', text: 'Or shoot the rival down', optional: true }];
  },
  restore(ev) { ev.data.idx = 0; ev.data.rv = 0; ev.data.started = false; },
  spawn(ev, ctx) {
    ev.ent.ms = ev.data.rings.map((r, i) => {
      const m = new THREE.Mesh(RGEO, i === ev.data.idx ? MAT.next : MAT.future); m.position.set(r[0], r[1], r[2]);
      const n = ev.data.rings[i + 1] || [r[0], r[1], r[2] + 10]; m.lookAt(n[0], n[1], n[2]); m.visible = i >= ev.data.idx; ctx.scene.add(m); return m;
    });
    const g = new THREE.Mesh(DGEO, DMAT); g.position.set(...ev.data.rings[0]); ctx.scene.add(g);
    const r = {
      kind: 'rival', label: 'RIVAL DRONE', group: g, alive: true, health: 90, maxHealth: 90, radius: 3, position: g.position,
      takeDamage: (a, h) => ctx.enemies._damage(r, a, h), onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(g.position.clone(), 1.6, false); },
    };
    ctx.enemies.list.push(r); ev.ent.r = r;
  },
  despawn(ev, ctx) {
    for (const m of ev.ent.ms || []) ctx.scene.remove(m);
    const r = ev.ent.r; if (r) { r.alive = false; ctx.scene.remove(r.group); const i = ctx.enemies.list.indexOf(r); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    ev.ent.ms = []; ev.ent.r = null;
  },
  frame(ev, dt, ctx) {
    const D = ev.data, ms = ev.ent.ms, r = ev.ent.r;
    if (ev.state !== 'active') { if (ms[D.idx]) ms[D.idx].rotation.z += dt; return; }
    if (!D.started) { D.started = true; D.t0 = ctx.mgr.time; ctx.hud.banner?.('GO'); }
    // rival follows the polyline; a short head start delay keeps it fair
    if (r.alive && ctx.mgr.time - D.t0 > 2.5) {
      D.rv += D.speed * dt;
      let d = D.rv, i = 0;
      const R = D.rings;
      while (i < R.length - 1) { _a.set(...R[i]); _b.set(...R[i + 1]); const L = _a.distanceTo(_b); if (d <= L) { r.position.lerpVectors(_a, _b, d / L); break; } d -= L; i++; }
      if (i >= R.length - 1) { r.position.set(...R[R.length - 1]); ctx.mgr.fail(ev, 'outflown'); return; }
      r.group.rotation.y += dt * 3;
    }
    if (!r.alive) { ctx.mgr.setObj(ev, 'shoot', { done: true }); ctx.mgr.complete(ev, 'sabotage'); return; }
    if (D.idx < ms.length) {
      const cur = ms[D.idx]; cur.rotation.z += dt * 1.6;
      if (ctx.player.position.distanceTo(cur.position) < 14) {
        cur.visible = false; D.idx++; audio.checkpoint?.(); ctx.fx.ring(cur.position.clone(), new THREE.Color(0.55, 1, 0.7), 20, 0.5);
        if (D.idx < ms.length) ms[D.idx].material = MAT.next;
        else { ev.stats.time = ctx.mgr.time - ev.tAct; ctx.mgr.complete(ev, 'won'); return; }
      }
    }
  },
  logic(ev, dt, ctx) { if (ev.state === 'active') ctx.mgr.setObj(ev, 'race', { progress: `${ev.data.idx}/${N}` }); },
});

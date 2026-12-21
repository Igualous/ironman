// Flight challenge: timed ring run. Best time is a persistent record.
import * as THREE from 'three';
import { audio } from '../../../audio.js';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { genRingPath, sampleRingCount, isExtended, timeLimit, ringCredits, MAX_RINGS, clampRings } from '../ringpath.js';

const GEO = new THREE.TorusGeometry(11, 0.8, 8, 32);
const mk = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
const MAT = { next: mk(0xffc857, 0.95), future: mk(0x6fe3ff, 0.28) };

export default registerType({
  id: 'rings', name: 'SKY RUN', category: 'challenge', scale: 'small',
  weight: 0.9, cooldown: 90, par: 38, radius: 70, difficulty: 1,
  regions: { leisure: 1.5, financial: 1.1, tower: 1.2, commercial: 1, tech: 1.2, residential: 0.8, industrial: 0.6, suburb: 0.8 },
  time: (h) => (h >= 7 && h < 18 ? 1.4 : h >= 18 && h < 21 ? 1 : 0.5),
  weather: { storm: 0.15, fog: 0.3, rain: 0.6 },
  rewards: { credits: 100, components: 1, cosmetic: 'sky_runner_trail', database: 'flight_telemetry' },
  pickLocation(ctx, p) { const v = pickRoadSpot(ctx.world, p, 350, 1000); if (v) v.y += 62; return v; },

  // N = 10-25 rings (85%) or 30-40 'EXTENDED' (15%), never above MAX_RINGS; limit and pay scale with the course
  create(ev, ctx) {
    const n = clampRings(sampleRingCount()), ext = isExtended(n);
    const rings = genRingPath([ev.pos.x, ev.pos.y, ev.pos.z], { n, world: ctx?.world, dist: ext ? [80, 120] : [85, 135] });
    const limit = timeLimit(rings);
    if (ext) ev.name = 'SKY RUN · EXTENDED';
    ev.par = limit * 0.6;
    ev.desc = `Fly through ${n} rings in under ${limit} s${ext ? ' (extended course, bigger payout)' : ''}. The clock starts when you reach the first.`;
    ev.data = { rings, idx: 0, limit, n };
    ev.rewards = { ...ev.rewards, credits: ringCredits(n), components: ext ? 2 : 1 };
    ev.objectives = [
      { id: 'rings', text: 'Fly through every ring', progress: `0/${n}` },
      { id: 'record', text: 'Set a new best time', optional: true },
    ];
  },
  rewardsFor(ev, form) { const n = ev.data.n || ev.data.rings.length; return { ...ev.rewards, credits: ringCredits(n), components: isExtended(n) ? 2 : 1 }; },
  restore(ev) { ev.data.idx = 0; if (ev.data.rings.length > MAX_RINGS) ev.data.rings.length = MAX_RINGS; ev.data.n = ev.data.rings.length; ev.data.limit ||= timeLimit(ev.data.rings); },

  spawn(ev, ctx) {
    ev.ent.meshes = ev.data.rings.map((r, i) => {
      const m = new THREE.Mesh(GEO, i === ev.data.idx ? MAT.next : MAT.future);
      m.position.set(r[0], r[1], r[2]);
      const nx = ev.data.rings[i + 1] || [r[0] + Math.sin(0) * 10, r[1], r[2] + 10];
      m.lookAt(nx[0], nx[1], nx[2]);
      m.visible = i >= ev.data.idx;
      return m;
    });
    for (const m of ev.ent.meshes) ctx.scene.add(m);
  },
  despawn(ev, ctx) { for (const m of ev.ent.meshes || []) ctx.scene.remove(m); ev.ent.meshes = []; },

  frame(ev, dt, ctx) {
    const D = ev.data, ms = ev.ent.meshes;
    if (!ms.length || D.idx >= ms.length) return;
    const cur = ms[D.idx];
    cur.rotation.z += dt * 1.6;
    if (ev.state !== 'active') return;
    if (ctx.player.position.distanceTo(cur.position) < 14) {
      cur.visible = false; D.idx++;
      ctx.fx.ring(cur.position, new THREE.Color(1, 0.85, 0.4), 22, 0.5);
      audio.checkpoint?.();
      ctx.mgr.setObj(ev, 'rings', { progress: `${D.idx}/${D.n}` });
      if (D.idx < ms.length) ms[D.idx].material = MAT.next;
      else {
        const t = ctx.mgr.time - ev.tAct;
        if (ctx.mgr.save.record('rings_best', t)) ctx.mgr.setObj(ev, 'record', { done: true });
        ev.stats.time = t;
        ctx.mgr.complete(ev, 'finished');
      }
    }
  },
  logic(ev, dt, ctx) {
    if (ev.state !== 'active') return;
    const D = ev.data, left = D.limit - (ctx.mgr.time - ev.tAct);
    ctx.mgr.setObj(ev, 'rings', { progress: `${D.idx}/${D.n} · ${Math.max(0, Math.ceil(left))}s` });
    if (left <= 0) ctx.mgr.fail(ev, 'time out');
  },
  // the first ring is the activation point (rings hang in the sky, not on the street)
  onFail() {},
});

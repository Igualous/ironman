// Investigation: scan three clues, and the trail leads to a hideout (spawns a
// linked GANG HIDEOUT lead, tracked automatically).
import * as THREE from 'three';
import { audio } from '../../../audio.js';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { scatter } from './common.js';
import { leadToBase } from './villainbase.js';

const GEO = new THREE.OctahedronGeometry(1.6);
const MAT = { open: new THREE.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
  done: new THREE.MeshBasicMaterial({ color: 0x5dffa8, transparent: true, opacity: 0.35, depthWrite: false, fog: false }) };
const SCAN = 2.2;

export default registerType({
  id: 'investigate', name: 'TRACE THE SIGNAL', category: 'special', scale: 'small',
  weight: 0.75, cooldown: 160, par: 60, radius: 90, difficulty: 1, minCompleted: 1,
  regions: { tech: 1.6, industrial: 1.3, commercial: 1, financial: 0.8, residential: 0.6, tower: 0.5, leisure: 0.5, suburb: 0.4 },
  time: (h) => (h >= 18 || h < 6 ? 1.3 : 1),
  rewards: { credits: 110, components: 2, blueprint: 'field_sensors', database: 'signal_trace_log' },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 380, 950),

  create(ev, ctx, params = {}) {
    ev.desc = params.vil ? 'A known threat left a signal trail in this block. Scan three clues to find where it operates from.' : 'Someone is relaying an encrypted signal from this block. Scan three clues to trace it to its source.';
    const pts = scatter(ev.pos, 3, 30, 85).map(([x, z]) => [x, ctx.world.groundHeight(x, z) + 3 + Math.random() * 8, z]);
    ev.data = { clues: pts, got: [false, false, false], hold: [0, 0, 0], vil: params.vil || null };
    ev.objectives = [
      { id: 'scan', text: 'Scan the clues (hover close)', progress: '0/3' },
      { id: 'fast', text: 'Finish within 70 s of engaging', optional: true },
    ];
  },
  restore(ev) { ev.data.hold = [0, 0, 0]; },
  spawn(ev, ctx) {
    ev.ent.m = ev.data.clues.map((c, i) => { const m = new THREE.Mesh(GEO, ev.data.got[i] ? MAT.done : MAT.open); m.position.set(c[0], c[1], c[2]); ctx.scene.add(m); return m; });
  },
  despawn(ev, ctx) { for (const m of ev.ent.m || []) ctx.scene.remove(m); ev.ent.m = []; },
  frame(ev, dt, ctx) {
    const D = ev.data, p = ctx.player.position;
    ev.ent.m.forEach((m, i) => {
      m.rotation.y += dt * 1.5; m.scale.setScalar(1 + Math.sin(ctx.mgr.time * 4 + i) * 0.08);
      if (D.got[i] || ev.state !== 'active') return;
      const near = m.position.distanceTo(p) < 13;
      D.hold[i] = near ? D.hold[i] + dt : Math.max(0, D.hold[i] - dt);
      if (D.hold[i] > SCAN) {
        D.got[i] = true; m.material = MAT.done; audio.checkpoint?.();
        ctx.fx.ring(m.position.clone(), new THREE.Color(0.4, 1, 0.7), 12, 0.6);
        const n = D.got.filter(Boolean).length;
        ctx.mgr.setObj(ev, 'scan', { progress: `${n}/3` });
        if (n === 3) this.trace(ev, ctx);
      }
    });
  },
  trace(ev, ctx) {
    const m = ctx.mgr;
    if (ev.tAct != null && m.time - ev.tAct <= 70) m.setObj(ev, 'fast', { done: true });
    if (ev.data.vil) { const id = ev.data.vil; m.complete(ev, 'traced'); leadToBase(m, ev, id); return; }
    ctx.hud.jarvis('Signal source triangulated. Marking the hideout, sir.');
    let base = pickRoadSpot(ctx.world, ev.pos, 420, 800, (n) => regionOf(n.x, n.z) === 'industrial', 50) || pickRoadSpot(ctx.world, ev.pos, 420, 850, null, 50);
    const type = base ? 'gang' : 'drones';
    const chain = { id: ev.chain?.id || ev.id, stage: (ev.chain?.stage || 1) + 1 };
    m.complete(ev, 'traced');
    const nxt = m.create(type, base || ev.pos.clone(), {}, { chain, root: ev.root });
    nxt.discovered = true; nxt.expireAt = m.time + 600; m.save.data.tracked = nxt.id;
    m.ui.toast('HIDEOUT LOCATED', `${nxt.name} added to the tracker`, nxt.category);
  },
});

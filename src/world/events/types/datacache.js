// Secret research caches on rooftops. Fly through each one to download it.
import * as THREE from 'three';
import { audio } from '../../../audio.js';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { towers } from './common.js';
import { leadToBase } from './villainbase.js';

const GEO = new THREE.OctahedronGeometry(1.1);
const MAT = new THREE.MeshBasicMaterial({ color: 0xc79bff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });

export default registerType({
  id: 'datacache', name: 'HIDDEN DATA CACHES', category: 'special', scale: 'small',
  weight: 0.9, cooldown: 120, par: 75, radius: 300, difficulty: 1,
  regions: { tech: 1.6, financial: 1.3, tower: 1.3, commercial: 1, leisure: 1, industrial: 0.7, residential: 0.6, suburb: 0.5 },
  weather: { storm: 0.5, fog: 0.6 },
  rewards: { credits: 90, components: 3, blueprint: 'salvage_protocol', database: 'rooftop_research_set' },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 380, 1000),

  create(ev, ctx, params = {}) {
    const roofs = towers(ctx.world, ev.pos, 40, 420, 30, 150, 120).filter((c) => ctx.world.supportHeight((c.min.x + c.max.x) / 2, (c.min.z + c.max.z) / 2) <= c.max.y + 0.5);
    roofs.sort(() => Math.random() - 0.5);
    const pts = roofs.slice(0, 4).map((c) => [(c.min.x + c.max.x) / 2, c.max.y + 2.2, (c.min.z + c.max.z) / 2]);
    while (pts.length < 3) { const a = Math.random() * 6.28; pts.push([ev.pos.x + Math.cos(a) * 120, ev.pos.y + 40 + pts.length * 12, ev.pos.z + Math.sin(a) * 120]); }
    ev.desc = params.vil ? 'Encrypted drives left by a known threat are hidden on nearby rooftops. They name its base.' : 'Encrypted research drives are hidden on nearby rooftops. Fly through the beacons.';
    ev.data = { pts, got: pts.map(() => false), vil: params.vil || null };
    ev.objectives = [{ id: 'get', text: 'Download every cache', progress: `0/${pts.length}` }, { id: 'fast', text: 'Within 100 s of the first', optional: true }];
  },
  spawn(ev, ctx) {
    ev.ent.m = ev.data.pts.map((c, i) => { const m = new THREE.Mesh(GEO, MAT); m.position.set(c[0], c[1], c[2]); m.visible = !ev.data.got[i]; ctx.scene.add(m); return m; });
  },
  despawn(ev, ctx) { for (const m of ev.ent.m || []) ctx.scene.remove(m); ev.ent.m = []; },
  frame(ev, dt, ctx) {
    const D = ev.data, P = ctx.player.position;
    ev.ent.m.forEach((m, i) => {
      if (D.got[i]) return;
      m.rotation.y += dt * 2; m.rotation.x += dt;
      if (ev.state === 'active' && m.position.distanceTo(P) < 10) {
        D.got[i] = true; m.visible = false; audio.checkpoint?.();
        if (D.first == null) D.first = ctx.mgr.time;
        ctx.fx.ring(m.position.clone(), new THREE.Color(0.78, 0.6, 1), 14, 0.6);
        const n = D.got.filter(Boolean).length;
        ctx.mgr.setObj(ev, 'get', { progress: `${n}/${D.got.length}` });
        if (n === D.got.length) { if (ctx.mgr.time - D.first <= 100) ctx.mgr.setObj(ev, 'fast', { done: true }); ctx.mgr.complete(ev, 'collected'); }
      }
    });
  },
  onComplete(ev, form, st, ctx) { if (ev.data.vil) leadToBase(ctx.mgr, ev, ev.data.vil); },
  logic(ev, dt, ctx) {
    if (ev.state === 'active' && ev.data.first != null && ctx.mgr.time - ev.data.first > 400) ctx.mgr.fail(ev, 'signal lost');
  },
});

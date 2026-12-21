// Rescue: a civilian is losing his grip on a rooftop ledge. Reach him and hold
// position to pull him in, or catch him if he falls.
import * as THREE from 'three';
import { registerType } from '../registry.js';

export default registerType({
  id: 'ledge', name: 'ROOFTOP RESCUE', category: 'rescue', scale: 'small',
  weight: 0.9, cooldown: 110, par: 25, radius: 150, difficulty: 1,
  regions: { financial: 1.6, tower: 1.2, commercial: 1.3, residential: 0.9, tech: 0.8, leisure: 0.4, industrial: 0.3, suburb: 0.1 },
  weather: { rain: 1.2, storm: 1.1 },
  rewards: { credits: 80, components: 1, cosmetic: 'rescue_patch', database: 'rooftop_rescue' },

  pickLocation(ctx, p) {
    const w = ctx.world, cands = [];
    for (const c of w.colliders) {
      if (c.tag !== 'building' || c.max.y < 55 || c.max.y > 140) continue;
      const x = (c.min.x + c.max.x) / 2, z = (c.min.z + c.max.z) / 2, d = Math.hypot(x - p.x, z - p.z);
      if (d < 330 || d > 1000 || Math.abs(x) > 1500 || z < -1100) continue;
      cands.push(c);
      if (cands.length > 400) break;
    }
    for (let k = 0; k < 14 && cands.length; k++) {
      const c = cands[(Math.random() * cands.length) | 0];
      const cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2;
      if (w.supportHeight(cx, cz) > c.max.y + 0.5) continue;                      // roof is covered by a taller tier
      const sides = [[c.min.x - 0.9, cz], [c.max.x + 0.9, cz], [cx, c.min.z - 0.9], [cx, c.max.z + 0.9]];
      for (const [x, z] of sides.sort(() => Math.random() - 0.5)) {
        if (w.supportHeight(x, z) < c.max.y - 12) return new THREE.Vector3(x, c.max.y, z);   // open air below
      }
    }
    return null;
  },

  create(ev) {
    ev.desc = 'A civilian is hanging off a ledge. Get close and hold position to pull him in, or catch him.';
    ev.data = { phase: 'hang', hold: 0, fallIn: 48 - Math.min(10, ev.difficulty * 3), warned: false };
    ev.objectives = [
      { id: 'save', text: 'Save the civilian', progress: '' },
      { id: 'fast', text: 'Pull him up within 25 s of engaging', optional: true },
    ];
  },
  restore(ev) { ev.data.phase = 'hang'; ev.data.hold = 0; },

  spawn(ev, ctx) {
    const c = ctx.actors.civilian();
    ev.ent.civ = c;
    if (ev.data.phase === 'hang') c.position.set(ev.pos.x, ev.pos.y - 1.2, ev.pos.z);
    c.vy = 0;
  },
  despawn(ev, ctx) { if (ev.ent.civ) { ctx.actors.release(ev.ent.civ); ev.ent.civ = null; } },

  frame(ev, dt, ctx) {
    const c = ev.ent.civ, D = ev.data;
    if (!c) return;
    const p = ctx.player.position, dist = c.position.distanceTo(p);
    if (D.phase === 'hang') {
      D.hold = dist < 7 ? D.hold + dt : Math.max(0, D.hold - dt * 0.5);
      if (D.hold > 1.4) {
        ev.stats.civSaved++;
        if (ev.tAct != null && ctx.mgr.time - ev.tAct <= 25) ctx.mgr.setObj(ev, 'fast', { done: true });
        ctx.fx.ring(c.position.clone(), new THREE.Color(0.4, 1, 0.65), 9, 0.6);
        ctx.mgr.complete(ev, 'pulled up');
      }
    } else if (D.phase === 'fall') {
      c.vy -= 22 * dt; c.position.y += c.vy * dt;
      c.group.rotation.x += dt * 2;
      if (dist < 5.5) {                                      // caught mid-air
        ev.stats.civSaved++;
        ctx.fx.ring(c.position.clone(), new THREE.Color(0.4, 1, 0.65), 11, 0.6);
        ctx.mgr.complete(ev, 'caught');
      } else if (c.position.y <= ctx.world.groundHeight(c.position.x, c.position.z) + 0.8) {
        ev.stats.civLost = 1;
        ctx.mgr.fail(ev, 'lost');
      }
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data;
    const fallAt = (ev.state === 'active' ? ev.tAct + D.fallIn : ev.t0 + 260);
    const left = fallAt - m.time;
    if (ev.state === 'active' && D.phase === 'hang') m.setObj(ev, 'save', { progress: `${Math.max(0, Math.ceil(left))}s` });
    if (left < 12 && !D.warned && ev.state === 'active') { D.warned = true; m.ui.toast('GRIP FAILING', 'He is slipping.', 'rescue'); }
    if (left <= 0 && D.phase === 'hang') {
      if (!ev.spawned) { ev.stats.civLost = 1; m.fail(ev, 'unattended'); return; }
      D.phase = 'fall';
    }
  },
});

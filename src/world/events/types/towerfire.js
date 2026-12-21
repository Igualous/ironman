// Fire on a skyscraper face: civilians at the windows. Hold position near each
// one to get them out before the heat gets to them.
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { towers, openFace, faceNormal } from './common.js';

const FIRE = new THREE.Color(1, 0.48, 0.12);
const _v = new THREE.Vector3();

export default registerType({
  id: 'towerfire', name: 'TOWER FIRE', category: 'accident', scale: 'small',
  weight: 0.8, cooldown: 140, par: 55, radius: 130, difficulty: 1,
  regions: { financial: 1.7, commercial: 1.4, tower: 1.2, tech: 1, residential: 0.8, leisure: 0.5, industrial: 0.3, suburb: 0.1 },
  weather: { rain: 0.6, storm: 0.4 },
  rewards: { credits: 130, components: 2, cosmetic: 'rescue_patch', database: 'highrise_fire_report' },
  pickLocation(ctx, p) {
    const cands = towers(ctx.world, p, 380, 1000, 45, 130);
    for (let k = 0; k < 14 && cands.length; k++) {
      const c = cands[(Math.random() * cands.length) | 0], f = openFace(ctx.world, c, 10);
      if (!f) continue;
      const y = Math.max(24, Math.min(c.min.y + Math.min(c.max.y - c.min.y, 80) * 0.55, c.max.y - 8));
      return new THREE.Vector3(f.x, y, f.z);
    }
    return null;
  },

  create(ev, ctx, params) {
    const n = 3 + Math.min(2, ev.difficulty - 1);
    const [nx, nz] = faceNormal(ctx.world, ev.pos);
    const wins = [];
    const t = nx ? [0, 1] : [1, 0];                          // tangent axis (x or z)
    for (let i = 0; i < n; i++) {
      const s = (i - (n - 1) / 2) * 9 + (Math.random() - 0.5) * 3, dy = (Math.random() - 0.3) * 24;
      wins.push([ev.pos.x + t[0] * s, Math.max(16, ev.pos.y + dy), ev.pos.z + t[1] * s]);
    }
    ev.desc = 'Flames are climbing a high-rise. People are trapped at the windows. Get them out.';
    ev.data = { total: n, saved: 0, wins, hold: new Array(n).fill(0), done: new Array(n).fill(false), nx, nz };
    ev.objectives = [
      { id: 'civ', text: 'Evacuate the trapped civilians', progress: `0/${n}` },
      { id: 'fast', text: 'Clear the floor within 55 s of engaging', optional: true },
    ];
  },
  restore(ev) { ev.data.hold = new Array(ev.data.total).fill(0); },

  spawn(ev, ctx) {
    ev.ent.civs = ev.data.wins.map((w, i) => {
      if (ev.data.done[i]) return null;
      const c = ctx.actors.civilian({ style: 'office' }); c.idx = i;
      // stand on the ledge OUTSIDE the facade (never inside the wall / a neighbouring tower), reachable by a flyer
      const D = ev.data; let ok = false;
      for (let k = 1.1; k < 13 && !ok; k += 0.8) for (const sg of [1, -1]) { c.position.set(w[0] + D.nx * k * sg, w[1], w[2] + D.nz * k * sg); if (!ctx.world.pointInSolid(c.position)) { ok = true; break; } }
      if (!ok) { c.position.set(w[0] + D.nx * 1.1, w[1], w[2] + D.nz * 1.1); for (let h = 0; h < 40 && ctx.world.pointInSolid(c.position); h++) c.position.y += 2; }      // boxed in by neighbours: perch above the roofline
      return c;
    });
    ev.ent.t = 0;
  },
  despawn(ev, ctx) { for (const c of ev.ent.civs || []) if (c) ctx.actors.release(c); ev.ent.civs = []; },

  frame(ev, dt, ctx) {
    ev.ent.t += dt;
    const D = ev.data, p = ctx.player.position;
    if (ev.ent.t > 0.2) {
      ev.ent.t = 0;
      const i = (Math.random() * D.total) | 0, w = D.wins[i];
      _v.set(w[0] + D.nx * 1.5, w[1] - 1.5, w[2] + D.nz * 1.5);
      ctx.fx.smoke(_v.clone(), new THREE.Vector3(D.nx * 2, 6, D.nz * 2), 3, 0.4, 0.04);
      ctx.fx.burst(_v.clone(), 2, { speed: 5, color: FIRE, size: 2.4, lifetime: 0.6, gravity: -3 });
    }
    for (const c of ev.ent.civs) {
      if (!c || D.done[c.idx]) continue;
      const near = c.position.distanceTo(p) < 10;
      D.hold[c.idx] = near ? D.hold[c.idx] + dt : Math.max(0, D.hold[c.idx] - dt * 0.5);
      if (D.hold[c.idx] > 1.6) {
        D.done[c.idx] = true; D.saved++; ev.stats.civSaved++;
        ctx.fx.ring(c.position.clone(), new THREE.Color(0.4, 1, 0.65), 9, 0.6);
        ctx.actors.release(c);
        ctx.mgr.setObj(ev, 'civ', { progress: `${D.saved}/${D.total}` });
      }
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data;
    if (D.saved >= D.total) {
      if (ev.tAct != null && m.time - ev.tAct <= 55) m.setObj(ev, 'fast', { done: true });
      m.complete(ev, 'evacuated'); return;
    }
    if (ev.state === 'active' ? m.time - ev.tAct > 110 : m.time - ev.t0 > 240) { ev.stats.civLost = D.total - D.saved; m.fail(ev, 'flashover'); }
  },
  onFail(ev, r, ctx) { ctx.fx.explosion(ev.pos.clone(), 3, true); ctx.hud.jarvis('The upper floors have flashed over, sir.'); },
});

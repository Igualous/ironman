// Accident + fire (end of the robbery chain). Free the trapped civilians
// before the flames reach the buildings.
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { scatter } from './common.js';

const _v = new THREE.Vector3();
const FIRE = new THREE.Color(1, 0.5, 0.15);

export default registerType({
  id: 'blaze', name: 'CRASH & FIRE', category: 'accident', scale: 'small', spawnable: false,
  cooldown: 60, par: 45, radius: 110, difficulty: 1,
  rewards: { credits: 95, components: 2, database: 'fire_response_notes' },

  create(ev, ctx, params) {
    const n = Math.max(1, params.civ ?? params.n ?? 2);
    ev.desc = 'A crash set the wreck ablaze. Free the trapped civilians before it spreads.';
    ev.data = { total: n, saved: 0, hold: new Array(n).fill(0), done: new Array(n).fill(false) };
    ev.objectives = [
      { id: 'civ', text: 'Free the trapped civilians', progress: `0/${n}` },
      { id: 'fast', text: 'Contain it within 40 s of engaging', optional: true },
    ];
  },

  spawn(ev, ctx) {
    ev.ent.wreck = ctx.actors.wreck();
    ctx.actors.place(ev.ent.wreck, ev.pos.x, ev.pos.z, null, 1.0);
    ev.ent.wreck.group.rotation.y = Math.random() * 6.28;
    ev.ent.civs = scatter(ev.pos, ev.data.total, 5, 8).map(([x, z], i) => {
      if (ev.data.done[i]) return null;
      const c = ctx.actors.civilian();
      ctx.actors.place(c, x, z);
      c.idx = i;
      return c;
    });
    ev.ent.t = 0;
  },
  despawn(ev, ctx) {
    if (ev.ent.wreck) ctx.actors.release(ev.ent.wreck);
    for (const c of ev.ent.civs || []) if (c) ctx.actors.release(c);
    ev.ent.wreck = null; ev.ent.civs = [];
  },

  frame(ev, dt, ctx) {
    const w = ev.ent.wreck;
    if (!w) return;
    ev.ent.t += dt;
    if (ev.ent.t > 0.12) {                                          // fire: a couple of puffs, ~8 Hz
      ev.ent.t = 0;
      _v.copy(w.position); _v.x += (Math.random() - 0.5) * 3; _v.z += (Math.random() - 0.5) * 3;
      ctx.fx.smoke(_v.clone(), new THREE.Vector3(0, 7, 0), 2.2, 0.38, 0.03);
      ctx.fx.burst(_v.clone().setY(_v.y + 0.5), 2, { speed: 6, color: FIRE, size: 2.2, lifetime: 0.55, gravity: -4 });
    }
    const p = ctx.player.position;
    for (const c of ev.ent.civs) {
      if (!c || ev.data.done[c.idx]) continue;
      const near = c.position.distanceTo(p) < 11;
      ev.data.hold[c.idx] = near ? ev.data.hold[c.idx] + dt : Math.max(0, ev.data.hold[c.idx] - dt * 0.5);
      if (ev.data.hold[c.idx] > 1.8) {
        ev.data.done[c.idx] = true; ev.data.saved++; ev.stats.civSaved++;
        ctx.actors.release(c); ctx.fx.ring(c.position.clone(), new THREE.Color(0.4, 1, 0.65), 9, 0.6);
        ctx.mgr.setObj(ev, 'civ', { progress: `${ev.data.saved}/${ev.data.total}` });
      }
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr;
    if (ev.data.saved >= ev.data.total) {
      if (ev.tAct != null && m.time - ev.tAct <= 40) m.setObj(ev, 'fast', { done: true });
      m.complete(ev, 'rescued');
      return;
    }
    if (ev.state === 'active' ? m.time - ev.tAct > 95 : m.time - ev.t0 > 150) m.fail(ev, 'spread');
  },
  onFail(ev, reason, ctx) {
    ev.stats.civLost = ev.data.total - ev.data.saved;
    if (reason === 'spread') {                               // the fire climbs the neighbouring buildings
      ctx.fx.explosion(ev.pos.clone().setY(ev.pos.y + 6), 3.5, true);
      ctx.crowd?.addDanger?.(ev.pos, 160, 14); ctx.traffic?.addDanger?.(ev.pos, 160, 14);
      ctx.hud.jarvis('The fire has reached the adjacent buildings, sir.');
    }
  },
});

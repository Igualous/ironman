// Intermediate event: a gang hideout. Guards + leader + weapons cache; calls
// reinforcements (drones) once engaged; digs in deeper if left alone.
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { scatter } from './common.js';
import { hit as gangHit } from '../crime/gangs.js';

const CRATE = new THREE.BoxGeometry(5, 3.2, 4);
const CRATE_M = new THREE.MeshStandardMaterial({ color: 0x4b3b24, roughness: 0.8 });
const GLOW = new THREE.MeshBasicMaterial({ color: 0xff7a3c });

export default registerType({
  id: 'gang', name: 'GANG HIDEOUT', category: 'villain', scale: 'medium',
  weight: 0.6, cooldown: 240, par: 120, radius: 150, difficulty: 2, minCompleted: 2,
  regions: { industrial: 2.6, residential: 0.8, commercial: 0.6, suburb: 0.5, tech: 0.4, financial: 0.2, tower: 0.1, leisure: 0.3 },
  time: (h) => (h >= 19 || h < 5 ? 1.5 : 1),
  rewards: { credits: 220, components: 4, blueprint: 'tracer_rounds', cosmetic: 'ironworks_graffiti', database: 'ironworks_crew_intel', achievement: 'hideout_buster' },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 520, 1250, (n) => regionOf(n.x, n.z) === 'industrial', 60) || pickRoadSpot(ctx.world, p, 520, 1250),

  create(ev) {
    const g = 3 + ev.difficulty;
    ev.desc = 'A gang has dug in with a weapons cache. Expect reinforcements once you engage.';
    ev.data = { guards: g, guardsAlive: g, leader: true, cache: true, wave: 0, escal: 0 };
    ev.objectives = [
      { id: 'leader', text: 'Take down the gang leader' },
      { id: 'guards', text: 'Clear the guards', progress: `0/${g}` },
      { id: 'cache', text: 'Destroy the weapons cache', optional: true },
      { id: 'reinf', text: 'Shoot down the reinforcements', optional: true },
    ];
  },

  spawn(ev, ctx) {
    const A = ctx.actors, D = ev.data;
    ev.ent.guards = scatter(ev.pos, D.guardsAlive, 9, 17).map(([x, z]) => { const t = A.thug({ look: 'merc' }); A.place(t, x, z); return t; });
    ev.ent.leader = null; ev.ent.cache = null; ev.ent.reinf = [];
    if (D.leader) { const l = A.thug({ leader: true }); A.place(l, ev.pos.x, ev.pos.z); ev.ent.leader = l; }
    if (D.cache) {
      const g = new THREE.Group(), box = new THREE.Mesh(CRATE, CRATE_M), lamp = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.3, 0.3), GLOW);
      lamp.position.set(0, 1.8, 0); g.add(box, lamp);
      g.position.set(ev.pos.x + 7, ctx.world.groundHeight(ev.pos.x + 7, ev.pos.z + 5) + 1.6, ev.pos.z + 5);
      ctx.scene.add(g);
      const c = {
        kind: 'cache', label: 'WEAPONS CACHE', group: g, alive: true, health: 140, maxHealth: 140, radius: 3.6, position: g.position,
        takeDamage: (a, h) => ctx.enemies._damage(c, a, h),
        onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(g.position.clone(), 2.6, true); },
      };
      ctx.enemies.list.push(c); ev.ent.cache = c;
    }
  },
  despawn(ev, ctx) {
    const A = ctx.actors;
    for (const t of ev.ent.guards || []) A.release(t);
    if (ev.ent.leader) A.release(ev.ent.leader);
    for (const d of ev.ent.reinf || []) if (d.alive) { d.alive = false; ctx.scene.remove(d.group); const i = ctx.enemies.list.indexOf(d); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    const c = ev.ent.cache;
    if (c) { if (c.alive) { c.alive = false; ctx.scene.remove(c.group); } const i = ctx.enemies.list.indexOf(c); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    ev.ent.guards = []; ev.ent.leader = null; ev.ent.cache = null; ev.ent.reinf = [];
  },

  frame(ev, dt, ctx) {
    const act = ev.state === 'active';
    for (const t of ev.ent.guards) if (t.alive) ctx.actors.thugAI(t, dt, ctx.player, act, 110);
    const l = ev.ent.leader; if (l?.alive) ctx.actors.thugAI(l, dt, ctx.player, act, 130);
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data;
    // unattended: the gang entrenches (more guards, bigger footprint)
    if (ev.state !== 'active' && D.escal < 2 && m.time - ev.t0 > 140 * (D.escal + 1)) {
      D.escal++; D.guards += 2; D.guardsAlive += 2; ev.difficulty++; ev.radius += 20;
      if (ev.discovered) m.ui.toast('GANG DIGS IN', `${ev.name} is getting stronger.`, 'villain');
      if (ev.spawned) { const A = ctx.actors; for (const [x, z] of scatter(ev.pos, 2, 12, 20)) { const t = A.thug(); A.place(t, x, z); ev.ent.guards.push(t); } }
      m.setObj(ev, 'guards', { progress: `0/${D.guards}` });
    }
    if (!ev.spawned) return;
    const guardsAlive = ev.ent.guards.filter((t) => t.alive).length, leaderAlive = !!ev.ent.leader?.alive;
    if (guardsAlive !== D.guardsAlive) { D.guardsAlive = guardsAlive; m.setObj(ev, 'guards', { progress: `${D.guards - guardsAlive}/${D.guards}`, done: guardsAlive === 0 }); }
    if (D.leader && !leaderAlive) { D.leader = false; m.setObj(ev, 'leader', { done: true }); }
    if (D.cache && ev.ent.cache && !ev.ent.cache.alive) { D.cache = false; m.setObj(ev, 'cache', { done: true }); }
    // reinforcements: drones arrive from the edge of the district
    if (ev.state === 'active' && D.wave === 0 && m.time - ev.tAct > 20) {
      D.wave = 1;
      m.ui.toast('REINFORCEMENTS INBOUND', 'The gang called in drones.', 'villain');
      for (const [x, z] of scatter(ev.pos, 3, 190, 260)) {
        const d = ctx.enemies.spawnDrone(new THREE.Vector3(x, ev.pos.y + 70, z)); d.label = 'GANG DRONE'; ev.ent.reinf.push(d);
      }
    }
    if (D.wave === 1 && ev.ent.reinf.length && ev.ent.reinf.every((d) => !d.alive)) { D.wave = 2; m.setObj(ev, 'reinf', { done: true }); }
    // end: leader down and the guards broken
    if (!D.leader && guardsAlive <= 1) {
      if (!ctx.mgr.save.data.villains.includes('ironworks_crew')) ctx.mgr.save.data.villains.push('ironworks_crew');
      gangHit(m, 'rust', 20, 'operation');
      m.complete(ev, guardsAlive === 0 ? 'cleared' : 'decapitated');
    }
  },
});

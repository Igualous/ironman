// Hostile HK drone patrol over the city (reuses enemies.spawnDrone).
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { scatter } from './common.js';

export default registerType({
  id: 'drones', name: 'HOSTILE DRONES', category: 'villain', scale: 'small',
  weight: 1, cooldown: 100, par: 50, radius: 210, difficulty: 1,
  regions: { tech: 1.5, financial: 1.3, tower: 1.4, commercial: 1, leisure: 0.8, residential: 0.6, industrial: 0.8, suburb: 0.5 },
  weather: { storm: 0.4, fog: 0.8 },
  rewards: { credits: 70, components: 2, blueprint: 'drone_scanner_mod', database: 'hk_drone_teardown' },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 420, 1050),

  create(ev) {
    const n = Math.min(8, 4 + ev.difficulty);
    ev.desc = 'A hostile drone patrol is sweeping the district. Clear the sky.';
    ev.data = { alive: n, total: n };
    ev.objectives = [
      { id: 'kill', text: 'Destroy the drones', progress: `0/${n}` },
      { id: 'hull', text: 'Lose less than 25% armor', optional: true },
      { id: 'fast', text: 'Clear them within 60 s of engaging', optional: true },
    ];
  },

  spawn(ev, ctx) {
    ev.ent.drones = scatter(ev.pos, ev.data.alive, 25, 90).map(([x, z]) => {
      const d = ctx.enemies.spawnDrone(new THREE.Vector3(x, ev.pos.y + 55 + Math.random() * 50, z));
      d.label = 'PATROL DRONE';
      return d;
    });
  },
  despawn(ev, ctx) {
    for (const d of ev.ent.drones || []) {
      if (!d.alive) continue;
      d.alive = false; ctx.scene.remove(d.group);
      const i = ctx.enemies.list.indexOf(d); if (i >= 0) ctx.enemies.list.splice(i, 1);
    }
    ev.ent.drones = [];
  },
  logic(ev, dt, ctx) {
    if (!ev.spawned) return;
    const m = ctx.mgr, alive = ev.ent.drones.filter((d) => d.alive).length;
    if (alive !== ev.data.alive) { ev.data.alive = alive; m.setObj(ev, 'kill', { progress: `${ev.data.total - alive}/${ev.data.total}` }); }
    if (alive === 0) {
      const maxHp = ctx.player.def.stats.maxHealth;
      if (ev.stats.damage < maxHp * 0.25) m.setObj(ev, 'hull', { done: true });
      if (ev.tAct != null && m.time - ev.tAct <= 60) m.setObj(ev, 'fast', { done: true });
      m.complete(ev, 'cleared');
    }
  },
});

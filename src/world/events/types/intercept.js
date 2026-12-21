// ---------------------------------------------------------------------------
// INTERCEPT family: unlike the open-ended getaway pursuit these cars have a DESTINATION and a deadline.
//   stolen   a stolen car races for a marked drop-off: cripple it (hull < 40%) or block the road in front of it
//   fleeing  a crew car with a gunner runs for the district line; same rules, harder driver
//   civil    protect a civilian car being chased by two pursuit cars: cripple the chasers before they ruin it
// The destination is a red ring in the world and is set as the map waypoint on engage.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { addAftermath, comment } from '../crime/aftermath.js';
import { lvl, pickW, setMk, d2, disc, dropMesh, newDriver, syncCar, driveStep, tintCar, CIV_M, GREY_M, rf, arrived } from './mm.js';

const VARIANTS = {
  stolen: { name: 'STOP THE STOLEN CAR', desc: 'A stolen car is heading for a chop shop. Stop it before it reaches the marked drop-off.', car: 'sedan', skill: 2, vk: 0.62, credits: 130, hp: 380 },
  fleeing: { name: 'CUT OFF THE GETAWAY', desc: 'A crew car with a gunner is making for the district line. Stop it before it gets there.', car: 'crew', skill: 3, vk: 0.62, credits: 160, hp: 460, gun: true },
  civil: { name: 'PROTECT THE CHASED CIVILIAN', desc: 'A civilian is being run down by two pursuit cars. Disable the chasers before they wreck the car.', car: 'sedan', skill: 3, vk: 0.5, credits: 150, hp: 0, civil: true },
};
const BIG = (a) => a * 1;
const ARRIVE = 36;
const _v = new THREE.Vector3(), _d = new THREE.Vector3();

export default registerType({
  id: 'intercept', name: 'INTERCEPT', category: 'intercept', scale: 'small',
  weight: 0.9, cooldown: 130, par: 70, radius: 140, abandonR: 1100, difficulty: 1,
  regions: { financial: 1.3, commercial: 1.2, industrial: 1.1, tech: 1, residential: 0.9, suburb: 0.8, leisure: 0.6, tower: 0.6 },
  time: (h) => (h >= 19 || h < 5 ? 1.3 : 1),
  rewards: { credits: 140, components: 2, cosmetic: 'interceptor_stripe', database: 'intercept_routes' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(VARIANTS[ev.data.v].credits * (0.9 + 0.12 * lvl(ev)) * (form === 'late' ? 0.7 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 360, 1000),

  create(ev, ctx, params = {}) {
    const v = params.v || pickW({ stolen: 3, fleeing: 2, civil: 2 }), V = VARIANTS[v], L = lvl(ev);
    let dest = pickRoadSpot(ctx.world, ev.pos, 650, 1000, null, 60) || pickRoadSpot(ctx.world, ev.pos, 450, 1100, null, 60);
    dest = dest ? { x: dest.x, z: dest.z } : { x: ev.pos.x + 700, z: ev.pos.z };
    const dist = d2(dest, ev.pos), speed = 29 * V.vk * 0.62 + 2;
    ev.name = V.name; ev.desc = V.desc;
    ev.data = { v, dest, hp: V.civil ? 240 : 0, t: 0, limit: Math.round(dist * 1.35 / speed + 30 - L * 2), mode: 'idle', block: 0, drv: null, chasers: 0, cd: 0 };
    ev.par = Math.round(ev.data.limit * 0.6);
    ev.objectives = V.civil ? [
      { id: 'chasers', text: 'Disable both pursuit cars', progress: '0/2' },
      { id: 'safe', text: 'Keep the civilian car alive', progress: '100%' },
      { id: 'fast', text: `Finish within ${ev.par} s of engaging`, optional: true },
    ] : [
      { id: 'stop', text: 'Stop the car before the drop-off (cripple it or block the road)', progress: '' },
      { id: 'intact', text: 'Bring it down without destroying it', optional: true },
      { id: 'fast', text: `Finish within ${ev.par} s of engaging`, optional: true },
    ];
  },
  restore(ev) { ev.data.mode = 'idle'; },

  spawn(ev, ctx) {
    const D = ev.data, V = VARIANTS[D.v], E = ev.ent, A = ctx.actors;
    const s = D.drv, x = s?.x ?? ev.pos.x, z = s?.z ?? ev.pos.z;
    E.drv = newDriver(ctx, x, z, { skill: V.skill, vk: V.vk, goal: { x: D.dest.x, z: D.dest.z }, heading: s?.h ?? null });
    const car = E.car = A.car(V.car);
    if (V.civil) { const i = ctx.enemies.list.indexOf(car); if (i >= 0) ctx.enemies.list.splice(i, 1); tintCar(car, CIV_M); car.label = 'CIVILIAN'; }
    else { car.label = V.gun ? 'GETAWAY CAR' : 'STOLEN CAR'; car.maxHealth = car.health = V.hp * (0.8 + lvl(ev) * 0.1); if (!V.gun) tintCar(car, GREY_M); }
    syncCar(ctx, car, E.drv, 0.016);
    E.chasers = []; E.cdrv = [];
    if (V.civil) for (let i = 0; i < 2; i++) {
      const c = A.car('crew'); c.label = 'PURSUIT CAR'; c.maxHealth = c.health = 300 + 40 * lvl(ev);
      const back = 70 + i * 22, hh = E.drv.h, dd = newDriver(ctx, x + Math.sin(hh) * back, z + Math.cos(hh) * back, { skill: 2 + (lvl(ev) > 2 ? 1 : 0), vk: 0.55, heading: hh });
      E.chasers.push(c); E.cdrv.push(dd); syncCar(ctx, c, dd, 0.016);
    }
    E.ring = disc(ctx, D.dest.x, D.dest.z, ARRIVE, 0xff5a3c, null, 0.9);
    E.gun = 2; E.hit = 0;
  },
  despawn(ev, ctx) {
    const E = ev.ent, D = ev.data, A = ctx.actors;
    if (E.drv) D.drv = { x: E.drv.x, z: E.drv.z, h: E.drv.h };
    if (E.car) A.release(E.car);
    for (const c of E.chasers || []) A.release(c);
    dropMesh(ctx, E.ring);
    E.car = null; E.drv = null; E.chasers = []; E.cdrv = []; E.ring = null;
  },

  frame(ev, dt, ctx) {
    const D = ev.data, V = VARIANTS[D.v], E = ev.ent, car = E.car, drv = E.drv, p = ctx.player.position;
    if (!car || !drv) return;
    const run = D.mode === 'run';
    if (V.civil) {
      // civilian: keeps driving to the safe point; each chaser close behind hurts it
      if (run && D.hp > 0) {
        const far = d2(p, drv) > 200;
        driveStep(ctx, drv, dt, { stop: far, cap: 15 });
        syncCar(ctx, car, drv, dt);
      }
      E.chasers.forEach((c, i) => {
        const dd = E.cdrv[i];
        if (!c.alive || c.health < c.maxHealth * 0.4 || c.disabled) {                                   // crippled: slows down and stops
          if (!c.disabled) { c.disabled = true; ctx.fx.smoke(c.position.clone(), new THREE.Vector3(0, 4, 0), 2, 0.5, 0.05); }
          dd.cap = 0; dd.stopping = true; dd.step(dt, null); syncCar(ctx, c, dd, dt); return;
        }
        if (!run) return;
        dd.goal = { x: drv.x, z: drv.z };
        driveStep(ctx, dd, dt, { cap: 24 });
        syncCar(ctx, c, dd, dt);
        const dist = Math.hypot(c.position.x - car.position.x, c.position.z - car.position.z);
        if (dist < 11 && ev.state === 'active') { E.hit -= dt; if (E.hit <= 0) { E.hit = 1.3; D.hp -= 12 + lvl(ev) * 3; ctx.fx.sparks?.(car.position.clone()); } }
      });
      return;
    }
    // stolen / fleeing
    if (run && car.alive && D.mode === 'run') {
      const dx = p.x - drv.x, dz = p.z - drv.z, dist = Math.hypot(dx, dz), fx = -Math.sin(drv.h), fz = -Math.cos(drv.h);
      const ahead = dist > 0.1 ? (dx * fx + dz * fz) / dist : 0;
      const blocking = dist < 13 && ahead > 0.45 && p.y < car.position.y + 9;
      D.block = blocking ? D.block + dt : Math.max(0, D.block - dt * 0.7);
      const crippled = car.health < car.maxHealth * 0.4;
      driveStep(ctx, drv, dt, { stop: blocking || crippled, threat: dist < 90 ? { x: p.x, z: p.z, dist, los: true } : null, cap: crippled ? 4 : Infinity });
      syncCar(ctx, car, drv, dt);
      if (V.gun) {
        E.gun -= dt;
        if (E.gun <= 0 && dist < 95 && ev.state === 'active') { E.gun = 2.4 + Math.random(); _d.copy(p).sub(car.position).normalize(); _d.x += rf(-0.08, 0.08); _d.y += rf(-0.05, 0.05); _v.copy(car.position).y += 1.4; ctx.enemies.fireShot(_v, _d.normalize(), 85, 5); }
      }
    }
    void BIG;
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, V = VARIANTS[D.v], E = ev.ent, act = ev.state === 'active';
    if (act) D.t += dt;
    if (!ev.spawned || !E.car) return;
    const car = E.car, drv = E.drv;
    if (act && D.mode === 'idle') {
      D.mode = 'run';
      if (m.map && !m.map.waypoint) m.map.setWaypoint?.(D.dest.x, D.dest.z);
      m.ui.toast(V.civil ? 'THEY ARE CHASING HER' : 'THE CAR IS MOVING', V.civil ? 'Take the pursuit cars out.' : 'Red ring: the drop-off. Get there first.', 'intercept');
    }
    ev.pos.set(car.position.x, car.position.y - 1.1, car.position.z);
    setMk(ev, car.position, 7);
    if (!act) return;
    const left = Math.max(0, Math.round(D.limit - D.t));
    if (V.civil) {
      const down = E.chasers.filter((c) => !c.alive || c.disabled || c.health < c.maxHealth * 0.4).length;
      m.setObj(ev, 'chasers', { progress: `${down}/2`, done: down >= 2 });
      m.setObj(ev, 'safe', { progress: `${Math.max(0, Math.round(D.hp / 2.4))}%` });
      if (D.hp <= 0) { ctx.fx.explosion?.(car.position.clone(), 1.4, false); ev.stats.civLost = 1; m.fail(ev, 'the civilian car was wrecked'); return; }
      if (down >= 2 || arrived(E.arr || (E.arr = {}), d2(drv, D.dest), dt, ARRIVE, 130)) {
        ev.stats.civSaved = 1; if (D.t <= ev.par) m.setObj(ev, 'fast', { done: true });
        comment(m, 'pursuit', ev); m.complete(ev, down >= 2 ? 'chasers down' : 'safe'); return;
      }
      if (D.t > D.limit + 40) m.fail(ev, 'too slow');
      return;
    }
    m.setObj(ev, 'stop', { progress: `${Math.round(d2(drv, D.dest))} m · ${left} s` });
    const stopped = car.health < car.maxHealth * 0.4 || D.block > 2.5;
    if (!car.alive) { ev.stats.collateral += 1; addAftermath(m, { kind: 'scorch', x: car.position.x, z: car.position.z, ttl: 400, r: 6 }); m.complete(ev, 'wrecked'); return; }
    if (stopped) {
      m.setObj(ev, 'intact', { done: car.health > car.maxHealth * 0.15 });
      if (D.t <= ev.par) m.setObj(ev, 'fast', { done: true });
      ctx.fx.smoke(car.position.clone(), new THREE.Vector3(0, 4, 0), 2.4, 0.5, 0.05);
      comment(m, 'pursuit', ev); m.complete(ev, D.block > 2.5 ? 'blocked' : 'disabled'); return;
    }
    if (arrived(E.arr || (E.arr = {}), d2(drv, D.dest), dt, ARRIVE, 130) || D.t > D.limit) { ev.stats.collateral += 0; m.fail(ev, 'it reached the drop-off'); }
  },
});
void regionOf;

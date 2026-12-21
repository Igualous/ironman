// ---------------------------------------------------------------------------
// Wanted AirForce — combat drones: small quadcopters swarming the player in a staggered formation.
// (enemies.spawnDrone has its own orbit AI + no sys.register hook, so a dedicated unit is cleaner and pooled.)
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { rnd, clamp, wrap, V } from './air_util.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3();

export function droneSpawnInit(af, u) {
  u.st = 'swarm'; u.fireT = rnd(1.2, 3) + (u.slot || 0) * 0.7; u.tele = 0; u.agil = 3; u.margin = 6; u.phase = Math.random() * 6.28;
  u.vel.set(0, 0, 0); u.wob = rnd(0, 6.28);
}
export function droneThink(af, u, dt) {
  const sys = af.sys, P = af.P, p = u.pos, world = af.world, st = sys.state, pv = af.player.velocity;
  u.dist3 = Math.hypot(p.x - P.x, p.y - P.y, p.z - P.z);
  const sp = Math.hypot(pv.x, pv.z);
  u.senseT -= dt;
  if (u.senseT <= 0 && !u.leaving) { u.senseT = 0.5; const sees = !af.player.dead && sys.canSee(p, { range: 220, air: false }); u.seesT = sees ? 0 : u.seesT + 0.5; sys.report?.(u.e, sees); }
  af.sep(u, u.sepV, 14, 18);
  u.floorY = world.supportHeight(p.x + u.vel.x, p.z + u.vel.z) + 7;
  if (u.leaving) { _a.set(p.x - P.x, 0, p.z - P.z).normalize(); u.goal.set(p.x + _a.x * 300, p.y + 25, p.z + _a.z * 300); u.gspd = 40; return; }
  const searching = st === 'lost' || st === 'search' || st === 'wide';
  if (searching) {
    const pt = st === 'lost' ? sys.lastKnown : (sys.searchPoint?.(u.id + 3) || sys.lastKnown);
    u.goal.set(pt.x + Math.cos(af.t * 0.5 + u.phase) * 20, world.groundHeight(pt.x, pt.z) + 14 + (u.slot || 0) * 3, pt.z + Math.sin(af.t * 0.5 + u.phase) * 20); u.gspd = 22; return;
  }
  // staggered formation around the player: each drone owns an angular slot and a height layer
  const slot = u.slot || 0, a = af.t * 0.45 * u.dir + slot * 1.9 + u.phase * 0.1, r = 24 + (slot % 3) * 9 + Math.sin(af.t * 0.7 + slot) * 5;
  u.goal.set(P.x + pv.x * 0.7 + Math.cos(a) * r, Math.max(P.y + 4 + (slot % 3) * 5 + Math.sin(af.t * 1.1 + slot * 2) * 3, world.groundHeight(P.x, P.z) + 6), P.z + pv.z * 0.7 + Math.sin(a) * r);
  u.gspd = clamp(24 + sp * 1.1, 24, 95);
  // aimed fire: telegraphed (eye grows), one shot, staggered
  u.fireT -= dt;
  if (u.tele > 0) {
    u.tele -= dt;
    if (u.tele <= 0 && !af.player.dead) {
      const tl = u.dist3 / 90; _a.set(P.x + pv.x * tl * 0.8, P.y + 0.4 + pv.y * tl * 0.8, P.z + pv.z * tl * 0.8).sub(p).normalize();
      _a.x += rnd(-0.03, 0.03); _a.y += rnd(-0.03, 0.03); _a.z += rnd(-0.03, 0.03); _a.normalize(); _b.copy(p).addScaledVector(_a, 1.6);
      if (sys.shoot) sys.shoot(_b.clone(), _a.clone(), 90, 4, { sound: 'pistol' }); else af.enemies.fireShot(_b, _a, 90, 4);
    }
  } else if (u.fireT <= 0 && st === 'active' && u.seesT < 1.5 && u.dist3 < 130 && !af.player.dead) { u.tele = 0.5; u.fireT = rnd(1.6, 3) / (1 + u.aggr * 0.3); }
}
export function droneMove(af, u, dt) {
  const p = u.pos, v = u.vel, g = u.goal, m = u.m;
  _a.subVectors(g, p); const d = _a.length(); if (d > 0.01) _a.multiplyScalar(Math.min(u.gspd, d * 1.2) / d);
  if (u.jink > 0) u.jink -= dt;
  _a.add(u.sepV); v.lerp(_a, Math.min(1, dt * u.agil)); p.addScaledVector(v, dt);
  if (p.y < u.floorY) p.y += (u.floorY - p.y) * Math.min(1, dt * 6);
  const grp = u.group;
  grp.rotation.y += clamp(wrap(Math.atan2(-(af.P.x - p.x), -(af.P.z - p.z)) - grp.rotation.y), -dt * 4, dt * 4);
  grp.rotation.x += (-clamp(v.length() * 0.012, 0, 0.35) - grp.rotation.x) * Math.min(1, dt * 4);
  if (u.dist < 500) for (const r of m.rotors) r.rotation.y += dt * 60;
  m.eye.scale.setScalar(u.tele > 0 ? 0.22 * (1.6 + Math.sin(af.t * 50)) : 0.22);
  if (u.e.health < u.e.maxHealth * 0.5) { u.smokeT -= dt; if (u.smokeT <= 0) { u.smokeT = 0.25; af.fx.smoke?.(p.clone(), _b.set(0, 1, 0), 0.7, 0.3, 0.05); } }
}

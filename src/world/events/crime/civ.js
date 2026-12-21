// ---------------------------------------------------------------------------
// Civilian reactions for event actors. Each civilian has a mode with its own
// pose and motion so a scene is never "everyone runs the same way":
//   flee (sprint away), hide (run to cover, crouch), plead (hands up),
//   wave (waving for help), photo (films the hero), watch, hostage, carried,
//   cheer (relieved), return (walks back to the routine), idle.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { isBlocked } from './ground.js';

const _d = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);

export function civSet(c, mode, o = {}) {
  c.mode = mode; c.t = 0;
  c.from = o.from || c.from || null;
  c.dest = o.dest || null;
  c.spd = o.spd ?? rnd(4.5, 8.2);
  c.delay = o.delay ?? rnd(0, 0.7);
  return c;
}

// pick a flight heading along the street grid, away from `from`
function fleeDir(c, from, out) {
  const dx = c.position.x - from.x, dz = c.position.z - from.z;
  if (Math.abs(dx) > Math.abs(dz)) out.set(Math.sign(dx) || 1, 0, 0); else out.set(0, 0, Math.sign(dz) || 1);
  return out;
}
function move(ctx, c, dx, dz, spd, dt) {
  const l = Math.hypot(dx, dz) || 1;
  const nx = c.position.x + (dx / l) * spd * dt, nz = c.position.z + (dz / l) * spd * dt;
  const gy = ctx.world.groundHeight(nx, nz);
  if (ctx.world.supportHeight(nx, nz) > gy + 2.4 || isBlocked(ctx.world, nx, nz, 0.45)) return false;   // a wall / water: do not walk through buildings
  c.position.set(nx, gy + 1.0, nz);
  c.group.rotation.y = Math.atan2(-dx, -dz);
  return true;
}

// returns true while the civilian is still "in the scene"
export function civTick(ctx, c, dt, threat = null) {
  watchVehicles(ctx);
  if (c.mode === 'carried') return true;
  c.t += dt;
  if (c.t < c.delay) return true;
  const p = ctx.player.position;
  const th = c.from || threat || p;
  switch (c.mode) {
    case 'flee': {
      fleeDir(c, th, _d);
      if (!move(ctx, c, _d.x, _d.z, c.spd, dt)) { _d.set(_d.z, 0, -_d.x); move(ctx, c, _d.x, _d.z, c.spd, dt); }
      if (Math.hypot(c.position.x - th.x, c.position.z - th.z) > 95) civSet(c, 'watch');
      break;
    }
    case 'hide': {
      if (c.dest && Math.hypot(c.dest.x - c.position.x, c.dest.z - c.position.z) > 1.5) {
        move(ctx, c, c.dest.x - c.position.x, c.dest.z - c.position.z, c.spd, dt);
      }
      break;
    }
    case 'wave': c.group.rotation.y = Math.atan2(-(p.x - c.position.x), -(p.z - c.position.z)); break;
    case 'plead': case 'photo': case 'watch': case 'cheer': {
      c.group.rotation.y = Math.atan2(-(p.x - c.position.x), -(p.z - c.position.z));
      break;
    }
    case 'return': {
      if (!c.dest) break;
      const dx = c.dest.x - c.position.x, dz = c.dest.z - c.position.z;
      if (Math.hypot(dx, dz) < 1.5) civSet(c, 'idle'); else move(ctx, c, dx, dz, 1.6, dt);
      break;
    }
    default: break;
  }
  return true;
}

// scare the ambient crowd (src/life/peds.js) around an incident: a one-shot
export function scareCrowd(ctx, pos, r = 70) {
  watchVehicles(ctx);
  const peds = ctx.crowd?.peds;
  if (!peds) return 0;
  let n = 0;
  for (const q of peds) {
    const dx = q.pos.x - pos.x, dz = q.pos.z - pos.z;
    if (dx * dx + dz * dz > r * r) continue;
    q.flee = Math.max(q.flee || 0, 5 + Math.random() * 5); q.fleeFrom = pos.clone(); n++;
  }
  return n;
}

// let the ambient crowd dodge fast / runaway vehicles (event cars, hurled traffic); idempotent, cheap
export function watchVehicles(ctx) {
  const c = ctx.crowd;
  if (!c || c.hazardSrc) return;
  c.hazardSrc = ctx.actors || null; c.hazardTraffic = ctx.traffic || null;
}

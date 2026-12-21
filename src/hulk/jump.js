import * as THREE from 'three';
import { HULK_SCALE as HS } from './model.js';

// ---------------------------------------------------------------------------
// Jump planning against the live city colliders (the map is generated, and
// changes between builds, so nothing here assumes building positions):
//   * landing spots: exposed tops of 'building' / 'deck' boxes big enough for
//     an ~8 m giant, or open street points (not water, not inside anything),
//     always inside the city bounds measured at runtime;
//   * ballistic solve: apex height from distance / height difference, then
//     the arc is sampled against the colliders (feet, waist, head) and
//     raised until it clears, or the spot is rejected.
// ---------------------------------------------------------------------------
export const GRAV = 26;
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
const near = [];
const CLEAR_H = [0.4, 1.9 * HS, 3.5 * HS];

export class JumpPlanner {
  constructor(world) {
    this.world = world;
    this.bounds = null;
  }

  // playable rectangle from the building colliders (computed once)
  getBounds() {
    if (this.bounds) return this.bounds;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const c of this.world.solid.list) {
      if (c.tag !== 'building') continue;
      x0 = Math.min(x0, c.min.x); x1 = Math.max(x1, c.max.x);
      z0 = Math.min(z0, c.min.z); z1 = Math.max(z1, c.max.z);
    }
    if (!isFinite(x0)) { x0 = z0 = -1000; x1 = z1 = 1000; }
    this.bounds = { x0: x0 + 30, x1: x1 - 30, z0: z0 + 30, z1: z1 - 30 };
    return this.bounds;
  }

  inBounds(x, z) {
    const b = this.getBounds();
    return x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1;
  }

  // surface the Hulk would stand on at (x, z) when dropping from above `fromY`
  surfaceAt(x, z, fromY = 1e4) {
    return this.world.supportHeight(x, z, fromY, 0.5);
  }

  // candidate spots around `center` within [rMin, rMax] of `from`
  spots(center, radius, from, { rMin = 8, rMax = 220, roofs = true, street = true, max = 24 } = {}) {
    const W = this.world, out = [];
    if (roofs) {
      W.solid.near(center.x - radius, center.z - radius, center.x + radius, center.z + radius, near);
      for (const c of near) {
        if (c.tag !== 'building' && c.tag !== 'deck') continue;
        const w = c.max.x - c.min.x, d = c.max.z - c.min.z;
        if (w < 10 || d < 10 || c.max.y < 4) continue;
        // a point on the top, toward the centre, inset from the edges
        const x = THREE.MathUtils.clamp(center.x, c.min.x + 4.5, c.max.x - 4.5);
        const z = THREE.MathUtils.clamp(center.z, c.min.z + 4.5, c.max.z - 4.5);
        const y = c.max.y;
        if (W.supportHeight(x, z) > y + 0.5) continue;           // something taller on top
        if (!this.inBounds(x, z)) continue;
        // head room
        if (W.pointInSolid(_a.set(x, y + 2, z)) || W.pointInSolid(_a.set(x, y + 3.8 * HS, z))) continue;
        const r = Math.hypot(x - from.x, z - from.z);
        if (r < rMin || r > rMax) continue;
        out.push({ pos: new THREE.Vector3(x, y, z), roof: c, kind: c.tag === 'deck' ? 'deck' : 'roof' });
        if (out.length >= max) break;
      }
    }
    if (street) {
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * radius;
        const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r;
        if (!this.inBounds(x, z) || W.isWater(x, z)) continue;
        const y = this.surfaceAt(x, z, 1.0);
        if (W.pointInSolid(_a.set(x, y + 1.5, z)) || W.pointInSolid(_a.set(x, y + 3.6 * HS, z))) continue;
        // keep away from walls (needs room to crouch / swing)
        const cl = 2.6 * HS;
        if (W.pointInSolid(_a.set(x + cl, y + 2, z)) || W.pointInSolid(_a.set(x - cl, y + 2, z)) || W.pointInSolid(_a.set(x, y + 2, z + cl)) || W.pointInSolid(_a.set(x, y + 2, z - cl))) continue;
        const rr = Math.hypot(x - from.x, z - from.z);
        if (rr < rMin || rr > rMax) continue;
        out.push({ pos: new THREE.Vector3(x, y, z), roof: null, kind: 'street' });
      }
    }
    return out;
  }

  // ballistic arc S -> T; returns { v0, T, apex } or null when blocked
  solve(S, T, { apexExtra = null, check = true } = {}) {
    const dx = T.x - S.x, dz = T.z - S.z;
    const dist = Math.hypot(dx, dz);
    let extra = apexExtra ?? THREE.MathUtils.clamp(dist * 0.2, 3 * HS, 60);
    for (let tries = 0; tries < 4; tries++) {
      const apex = Math.max(S.y, T.y) + extra;
      const vy = Math.sqrt(2 * GRAV * (apex - S.y));
      const tUp = vy / GRAV;
      const tDown = Math.sqrt(2 * (apex - T.y) / GRAV);
      const time = tUp + tDown;
      const v0 = new THREE.Vector3(dx / time, vy, dz / time);
      if (!check || this.clear(S, v0, time)) return { v0, T: time, apex, dist };
      extra += 14 + dist * 0.08;
    }
    return null;
  }

  at(S, v0, t, out) {
    return out.set(S.x + v0.x * t, S.y + v0.y * t - 0.5 * GRAV * t * t, S.z + v0.z * t);
  }

  clear(S, v0, time) {
    const W = this.world;
    const n = Math.max(10, Math.ceil(time * 9));
    for (let i = 1; i < n; i++) {
      const t = (i / n) * time;
      if (t < 0.12 || t > time - 0.12) continue;
      this.at(S, v0, t, _b);
      if (!this.inBounds(_b.x, _b.z) && i > n * 0.2) return false;
      for (const h of CLEAR_H) {
        if (W.pointInSolid(_a.set(_b.x, _b.y + h, _b.z))) return false;
      }
    }
    return true;
  }
}

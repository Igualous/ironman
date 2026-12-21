import * as THREE from 'three';
import { terrainHeight, isWaterGeo } from './geo.js';

// ---------------------------------------------------------------------------
// Axis-aligned colliders bucketed in a 2D grid. Every gameplay query (player
// support/landing, wall push-out, camera probes, projectile hits, enemy
// avoidance) goes through here instead of scanning every collider.
// ---------------------------------------------------------------------------
const CELL = 40;

export class Colliders {
  constructor() {
    this.list = [];
    this.grid = new Map();
    this._stamp = 0;
  }

  key(ix, iz) { return ix * 100003 + iz; }

  add(min, max, tag = 'building') {
    const c = { min: min.clone(), max: max.clone(), tag, _q: 0 };
    this.list.push(c);
    const ix0 = Math.floor(c.min.x / CELL), ix1 = Math.floor(c.max.x / CELL);
    const iz0 = Math.floor(c.min.z / CELL), iz1 = Math.floor(c.max.z / CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = this.key(ix, iz);
        if (!this.grid.has(k)) this.grid.set(k, []);
        this.grid.get(k).push(c);
      }
    }
    return c;
  }

  addBox(cx, y0, cz, w, h, d, tag) {
    return this.add(new THREE.Vector3(cx - w / 2, y0, cz - d / 2), new THREE.Vector3(cx + w / 2, y0 + h, cz + d / 2), tag);
  }

  at(x, z) {
    return this.grid.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL))) || EMPTY;
  }

  // colliders overlapping an xz rectangle (deduplicated)
  near(x0, z0, x1, z1, out = []) {
    out.length = 0;
    const stamp = ++this._stamp;
    for (let ix = Math.floor(x0 / CELL); ix <= Math.floor(x1 / CELL); ix++) {
      for (let iz = Math.floor(z0 / CELL); iz <= Math.floor(z1 / CELL); iz++) {
        const cell = this.grid.get(this.key(ix, iz));
        if (!cell) continue;
        for (const c of cell) {
          if (c._q === stamp) continue;
          c._q = stamp;
          out.push(c);
        }
      }
    }
    return out;
  }

  // ground under xz: river water sits below street level
  groundHeight(x, z) {
    return terrainHeight(x, z);
  }

  isWater(x, z) {
    return isWaterGeo(x, z);
  }

  // Highest walkable surface under (x,z) that is not above `fromY + step`.
  // Without fromY it returns the absolute highest top (roof scan).
  supportHeight(x, z, fromY = Infinity, step = 0.8) {
    let h = this.groundHeight(x, z);
    for (const c of this.at(x, z)) {
      if (x >= c.min.x && x <= c.max.x && z >= c.min.z && z <= c.max.z) {
        if (c.max.y > h && c.max.y <= fromY + step) h = c.max.y;
      }
    }
    return h;
  }

  pointInSolid(p) {
    for (const c of this.at(p.x, p.z)) {
      if (p.x > c.min.x && p.x < c.max.x && p.y > c.min.y && p.y < c.max.y && p.z > c.min.z && p.z < c.max.z) return true;
    }
    return false;
  }

  // March a ray; returns distance to first solid/ground hit or null.
  raycast(origin, dir, maxT, step = 3) {
    const p = _p;
    for (let t = step; t < maxT; t += step) {
      p.copy(origin).addScaledVector(dir, t);
      if (p.y < this.groundHeight(p.x, p.z)) return t;
      if (this.pointInSolid(p)) {
        // refine
        let lo = t - step, hi = t;
        for (let i = 0; i < 5; i++) {
          const mid = (lo + hi) / 2;
          p.copy(origin).addScaledVector(dir, mid);
          if (this.pointInSolid(p)) hi = mid; else lo = mid;
        }
        return hi;
      }
    }
    return null;
  }
}

const EMPTY = [];
const _p = new THREE.Vector3();

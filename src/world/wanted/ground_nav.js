// Navigation helpers for the wanted-system ground force: road-graph routing (A*) over the same
// node graph crime/driver.js drives on, a spatial index for nearest-road-node queries, foot
// movement with obstacle sliding, and cover sampling against the player's line of sight.
import * as THREE from 'three';
import { neighbours, nodeOk } from '../events/crime/driver.js';
import { isBlocked } from '../events/crime/ground.js';

// ---- nearest road node (grid index, built once per world) ------------------
const CELL = 120;
let GRID = null, GW = null;
function grid(world) {
  if (GRID && GW === world) return GRID;
  GRID = new Map(); GW = world;
  for (const n of world.layout.nodes) {
    if (!nodeOk(world, n, false)) continue;
    const k = Math.floor(n.x / CELL) + ',' + Math.floor(n.z / CELL);
    let c = GRID.get(k); if (!c) GRID.set(k, (c = []));
    c.push(n);
  }
  return GRID;
}
export function nodeNear(world, x, z, maxR = 600, filter = null) {
  const G = grid(world), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let best = null, bd = Infinity;
  const R = Math.ceil(maxR / CELL);
  for (let r = 0; r <= R; r++) {
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
      const c = G.get((cx + i) + ',' + (cz + j));
      if (!c) continue;
      for (const n of c) { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd && (!filter || filter(n))) { bd = d; best = n; } }
    }
    if (best && Math.sqrt(bd) < r * CELL) break;
  }
  return best;
}

// ---- A* over the intersection graph ----------------------------------------
class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) { const a = this.a; a.push([k, v]); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { a[0] = last; let i = 0; for (;;) { let l = i * 2 + 1, r = l + 1, m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top[1];
  }
}
/** node path from a to b (inclusive); `avoid`: optional Set of nodes to penalise (used to make flankers take other streets). */
export function route(world, a, b, { maxExp = 700, avoid = null } = {}) {
  if (!a || !b) return null;
  if (a === b) return [a];
  const g = new Map([[a, 0]]), from = new Map(), H = new Heap();
  H.push(0, a);
  let exp = 0, bestN = a, bestH = Infinity;
  while (H.size && exp++ < maxExp) {
    const n = H.pop();
    if (n === b) { bestN = b; break; }
    const h0 = Math.hypot(n.x - b.x, n.z - b.z);
    if (h0 < bestH) { bestH = h0; bestN = n; }
    for (const o of neighbours(world, n, false)) {
      const c = g.get(n) + Math.hypot(o.x - n.x, o.z - n.z) * (avoid && avoid.has(o) ? 2.2 : 1);
      if (c < (g.get(o) ?? Infinity)) { g.set(o, c); from.set(o, n); H.push(c + Math.hypot(o.x - b.x, o.z - b.z), o); }
    }
  }
  const path = [bestN];
  while (from.has(path[0])) path.unshift(from.get(path[0]));
  return path;
}

// ---- foot movement ----------------------------------------------------------
const ANG = [0, 0.6, -0.6, 1.2, -1.2, 2.0, -2.0];
/** moves actor `a` up to spd*dt toward (tx,tz), sliding around blocked ground. Returns metres actually moved. */
export function walk(world, a, tx, tz, spd, dt, face = true) {
  const p = a.position;
  const dx = tx - p.x, dz = tz - p.z, l = Math.hypot(dx, dz);
  if (l < 0.25) return 0;
  const s = Math.min(l, spd * dt), bx = dx / l, bz = dz / l;
  for (const an of ANG) {
    const c = Math.cos(an), sn = Math.sin(an), mx = bx * c - bz * sn, mz = bx * sn + bz * c;
    const nx = p.x + mx * s, nz = p.z + mz * s, gy = world.groundHeight(nx, nz);
    if (world.supportHeight(nx, nz) > gy + 2.4 || isBlocked(world, nx, nz, 0.45)) continue;
    p.set(nx, gy + 1.1, nz);
    if (face) a.group.rotation.y = Math.atan2(-mx, -mz);
    return s;
  }
  return 0;
}
export const faceTo = (a, x, z) => { a.group.rotation.y = Math.atan2(-(x - a.position.x), -(z - a.position.z)); };

// ---- cover -------------------------------------------------------------------
const _nb = [];
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
/**
 * Candidate cover positions for a unit at `p` against a threat at `T`: behind nearby buildings (opposite the threat)
 * and beside `car`. Returns an array of {x,z,kind}; the caller validates LOS a couple of candidates per tick.
 */
export function coverCandidates(world, p, T, car, out = []) {
  out.length = 0;
  const R = 22;
  for (const c of world.solid.near(p.x - R, p.z - R, p.x + R, p.z + R, _nb)) {
    if (c.tag !== 'building' && c.tag != null) continue;
    const h = c.max.y - world.groundHeight((c.min.x + c.max.x) / 2, (c.min.z + c.max.z) / 2);
    if (h < 3.5) continue;
    const cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2, hx = (c.max.x - c.min.x) / 2, hz = (c.max.z - c.min.z) / 2;
    let dx = cx - T.x, dz = cz - T.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    // exit point of the ray (centre + d*t) from the box, +1.6 m
    const t = Math.min(hx / (Math.abs(dx) || 1e-4), hz / (Math.abs(dz) || 1e-4)) + 1.6;
    out.push({ x: cx + dx * t, z: cz + dz * t, kind: 'wall' });
    if (out.length > 5) break;
  }
  if (car) {
    let dx = car.position.x - T.x, dz = car.position.z - T.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const r = (car.radius || 3.4) * 0.75 + 0.9;
    out.push({ x: car.position.x + dx * r, z: car.position.z + dz * r, kind: 'car' });
    out.push({ x: car.position.x + dx * r - dz * 1.8, z: car.position.z + dz * r + dx * 1.8, kind: 'car' });
  }
  return out;
}
export function coverOk(sys, world, c, T, eye = 1.4) {
  if (isBlocked(world, c.x, c.z, 0.5)) return false;
  const g = world.groundHeight(c.x, c.z);
  _a.set(T.x, T.y, T.z); _b.set(c.x, g + eye, c.z);
  return !sys.los(_a, _b, true);                    // no line of sight from the player = real cover
}

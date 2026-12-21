// ---------------------------------------------------------------------------
// Spatial helpers for the Free Roam heroes (read-only on the city): street
// waypoints (sidewalk corners of real intersections), straight-line clearance,
// flat rooftops, ground spots next to a roof, and greedy hop routing so a
// walker crosses blocks instead of grinding into a facade.
// Module-level scratch only; results are fresh Vector3s (rare calls).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { isBlocked } from '../events/crime/ground.js';
import { POIS } from '../../city/districts.js';

const _p = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);
export const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// walkable ground at (x,z): not in a solid / water, and not under a bridge or roof
export function groundOk(world, x, z) {
  if (isBlocked(world, x, z, 1.0)) return false;
  const gy = world.groundHeight(x, z);
  return world.supportHeight(x, z, gy + 1.5) - gy < 0.6;
}

// straight walk from a to b is free of solids (sampled every 3 m at knee and head height)
export function clearLine(world, a, b, y0 = null) {
  const d = flat(a, b), n = Math.max(1, Math.ceil(d / 3));
  for (let i = 1; i <= n; i++) {
    const x = a.x + (b.x - a.x) * (i / n), z = a.z + (b.z - a.z) * (i / n);
    const gy = y0 ?? world.groundHeight(x, z);
    if (world.pointInSolid(_p.set(x, gy + 0.7, z)) || world.pointInSolid(_p.set(x, gy + 1.8, z)) || world.isWater?.(x, z)) return false;
  }
  return true;
}

// sidewalk corner of a random real intersection between minD and maxD of `c`
export function pickCorner(world, c, minD, maxD, tries = 8) {
  const nodes = world.layout?.nodes;
  if (!nodes?.length) return null;
  const ring = [];
  for (const n of nodes) {
    if (n.z < -1100 || n.z > 1900 || Math.abs(n.x) > 1600) continue;
    const d = Math.hypot(n.x - c.x, n.z - c.z);
    if (d >= minD && d <= maxD) ring.push(n);
  }
  for (let i = 0; i < tries && ring.length; i++) {
    const n = ring[(Math.random() * ring.length) | 0];
    const x = n.x + (Math.random() < 0.5 ? 1 : -1) * ((n.ns?.width || 20) * 0.5 + 2.5);
    const z = n.z + (Math.random() < 0.5 ? 1 : -1) * ((n.ew?.width || 20) * 0.5 + 2.5);
    if (!groundOk(world, x, z)) continue;
    return new THREE.Vector3(x, world.groundHeight(x, z), z);
  }
  return null;
}

// greedy routing: the next corner within 170 m of `from` that is walkable in a straight line and gets closer to `goal`
export function nextHop(world, from, goal, trail = null) {
  const nodes = world.layout?.nodes;
  const dg = flat(from, goal);
  if (dg < 24 || (dg < 150 && clearLine(world, from, goal))) return goal;
  let best = null;
  const q = new THREE.Vector3();
  // pass 0: the greedy hop (>= 18 m closer). pass 1 (a local minimum: a block between the walker and the goal): the reachable corner
  // nearest the goal even if it is farther, never one of the last hops (`trail`), so the walker goes around instead of grinding the wall
  for (let pass = 0; pass < 2 && !best; pass++) {
    let bd = pass ? dg + 70 : dg - 18;
    for (const n of nodes || []) {
      if (Math.abs(n.x - from.x) > 170 || Math.abs(n.z - from.z) > 170) continue;
      for (let k = 0; k < 2; k++) {
        const sx = k ? 1 : -1, sz = sx * (n.x + n.z > 0 ? 1 : -1);
        q.set(n.x + sx * ((n.ns?.width || 20) * 0.5 + 2.5), 0, n.z + sz * ((n.ew?.width || 20) * 0.5 + 2.5));
        const d = flat(q, goal);
        if (d >= bd || flat(q, from) < 14) continue;
        if (pass && trail && trail.some((v) => flat(v, q) < 22)) continue;
        q.y = world.groundHeight(q.x, q.z);
        if (!groundOk(world, q.x, q.z) || !clearLine(world, from, q)) continue;
        bd = d; best = q.clone();
      }
    }
  }
  return best;
}

// a flat rooftop 10-80 m above the street, between minD and maxD of `c`
export function pickRoof(world, c, minD, maxD, tries = 50, avoid = null) {
  for (let i = 0; i < tries; i++) {
    const a = rnd(0, 6.283), d = rnd(minD, maxD), x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
    const top = world.supportHeight(x, z), gy = world.groundHeight(x, z);
    if (top - gy < 10 || top - gy > 80 || top < 8) continue;
    let ok = true;
    for (const [ox, oz] of [[2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]]) if (Math.abs(world.supportHeight(x + ox, z + oz) - top) > 0.35) { ok = false; break; }
    if (!ok || world.pointInSolid(_p.set(x, top + 1.0, z)) || world.pointInSolid(_p.set(x, top + 2.2, z))) continue;
    if (avoid && avoid.some((v) => flat(v, { x, z }) < 20)) continue;
    return new THREE.Vector3(x, top, z);
  }
  return null;
}

// a climb for the archer's grapple: a street spot 1.8 m off a facade whose roof is 8-26 m up, and a flat roof point 2.2 m behind the edge
export function pickClimb(world, c, minD, maxD, tries = 30, maxH = 26) {
  for (let i = 0; i < tries; i++) {
    const b = pickCorner(world, c, minD, maxD, 2);
    if (!b) continue;
    const a0 = rnd(0, 6.283);
    for (let k = 0; k < 8; k++) {
      const an = a0 + k * 0.785, dx = Math.cos(an), dz = Math.sin(an), gy = world.groundHeight(b.x, b.z);
      for (let w = 2; w <= 18; w += 1) {
        const x = b.x + dx * w, z = b.z + dz * w, top = world.supportHeight(x, z);
        if (top - gy < 7) continue;
        if (top - gy > maxH || top - gy < 8) break;
        const L = new THREE.Vector3(x + dx * 2.2, top, z + dz * 2.2);
        let ok = Math.abs(world.supportHeight(L.x, L.z) - top) < 0.35 && !world.pointInSolid(_p.set(L.x, top + 1.0, L.z)) && !world.pointInSolid(_p.set(L.x, top + 2.2, L.z));
        for (const [ox, oz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) if (ok && Math.abs(world.supportHeight(L.x + ox, L.z + oz) - top) > 0.35) ok = false;
        const B = new THREE.Vector3(x - dx * 1.8, 0, z - dz * 1.8); B.y = world.groundHeight(B.x, B.z);
        if (ok && groundOk(world, B.x, B.z) && clearLine(world, b, B)) return { base: B, roof: L, dir: new THREE.Vector3(dx, 0, dz), b0: b };
        break;
      }
    }
  }
  return null;
}

// nearest roof edge from `p` (8 directions, <= 40 m): where the surface drops by 3 m+. {pos (just past the edge), dir} or null
export function edgeOf(world, p) {
  let best = null, bd = 1e9;
  for (let k = 0; k < 8; k++) {
    const an = k * 0.785, dx = Math.cos(an), dz = Math.sin(an);
    for (let w = 1; w <= 40; w += 1) {
      const x = p.x + dx * w, z = p.z + dz * w;
      if (world.supportHeight(x, z, p.y + 0.8) < p.y - 3) { if (w < bd) { bd = w; best = { pos: new THREE.Vector3(x + dx * 0.8, p.y, z + dz * 0.8), dir: new THREE.Vector3(dx, 0, dz) }; } break; }
    }
  }
  return best;
}

// free standing point next to a landmark (POI), or null
export function poiSpot(world, from, minD, maxD, skip = null) {
  const list = POIS.filter((p) => {
    const d = Math.hypot(p.at[0] - from.x, p.at[1] - from.z);
    return d >= minD && d <= maxD && (!skip || !skip.has(p.name + p.at[0]));
  });
  if (!list.length) return null;
  const p = list[(Math.random() * list.length) | 0];
  for (let i = 0; i < 40; i++) {
    const a = rnd(0, 6.283), d = rnd(p.w * 0.5 + 4, p.w * 0.5 + 40), x = p.at[0] + Math.cos(a) * d, z = p.at[1] + Math.sin(a) * d;
    if (groundOk(world, x, z)) return { pos: new THREE.Vector3(x, world.groundHeight(x, z), z), name: p.name, key: p.name + p.at[0] };
  }
  return null;
}

// cruise altitude for a straight flight a -> b (above the tallest roof under the line)
export function cruiseY(world, a, b) {
  let top = 0;
  const n = Math.max(2, Math.ceil(flat(a, b) / 9));
  for (let i = 0; i <= n; i++) top = Math.max(top, world.supportHeight(a.x + (b.x - a.x) * (i / n), a.z + (b.z - a.z) * (i / n)));
  return Math.min(top + 9, 280);
}

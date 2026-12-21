import * as THREE from 'three';
export const rnd = (a, b) => a + Math.random() * (b - a);
// scatter n points on a ring/disc around c (x,z pairs)
export function scatter(c, n, r0, r1) {
  const out = [];
  const a0 = Math.random() * Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * Math.PI * 2 + rnd(-0.3, 0.3), r = rnd(r0, r1);
    out.push([c.x + Math.cos(a) * r, c.z + Math.sin(a) * r]);
  }
  return out;
}
export const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
// candidate tall buildings (collider boxes) ring-sampled around p
export function towers(world, p, minD, maxD, hMin, hMax, cap = 300) {
  const out = [];
  for (const c of world.colliders) {
    if (c.tag !== 'building' || c.max.y < hMin || c.max.y > hMax) continue;
    const x = (c.min.x + c.max.x) / 2, z = (c.min.z + c.max.z) / 2, d = Math.hypot(x - p.x, z - p.z);
    if (d < minD || d > maxD || Math.abs(x) > 1500 || z < -1100 || z > 1850) continue;
    out.push(c);
    if (out.length >= cap) break;
  }
  return out;
}
// an open face of the box: { x, z, nx, nz } (point just outside + outward normal) or null
export function openFace(world, c, below = 12) {
  const cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2;
  if (world.supportHeight(cx, cz) > c.max.y + 0.5) return null;
  const sides = [[c.min.x - 0.9, cz, -1, 0], [c.max.x + 0.9, cz, 1, 0], [cx, c.min.z - 0.9, 0, -1], [cx, c.max.z + 0.9, 0, 1]].sort(() => Math.random() - 0.5);
  for (const [x, z, nx, nz] of sides) if (world.supportHeight(x, z) < c.max.y - below) return { x, z, nx, nz };
  return null;
}
// outward normal (x or z axis) of the nearest building box to p
export function faceNormal(world, p) {
  let best = 1e9, nx = 1, nz = 0;
  for (const c of world.colliders) {
    if (c.tag !== 'building' || p.y > c.max.y + 1) continue;
    const ox = p.x < c.min.x ? p.x - c.min.x : p.x > c.max.x ? p.x - c.max.x : 0;
    const oz = p.z < c.min.z ? p.z - c.min.z : p.z > c.max.z ? p.z - c.max.z : 0;
    const d = Math.hypot(ox, oz);
    if (d < best) { best = d; if (Math.abs(ox) >= Math.abs(oz)) { nx = Math.sign(ox) || 1; nz = 0; } else { nx = 0; nz = Math.sign(oz); } }
  }
  return [nx, nz];
}

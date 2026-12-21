// Shared helpers for the AirForce modules (W3).
import * as THREE from 'three';
export const rnd = (a, b) => a + Math.random() * (b - a);
export const clamp = THREE.MathUtils.clamp;
export const wrap = (a) => { while (a > Math.PI) a -= 6.2832; while (a < -Math.PI) a += 6.2832; return a; };
export const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = new THREE.Vector3(0, 1, 0);

// highest roof/terrain along the way the aircraft is flying (+ margin): altitude floor
export function floorAhead(world, p, v, margin, look = 2.2) {
  let h = world.supportHeight(p.x, p.z);
  const sp = Math.hypot(v.x, v.z);
  if (sp > 1) {
    const k = look / 3;
    for (let i = 1; i <= 3; i++) { const s = world.supportHeight(p.x + v.x * k * i, p.z + v.z * k * i); if (s > h) h = s; }
  }
  return h + margin;
}
// simple boids repulsion from the other aircraft (horizontal + vertical), written to out
export function separation(list, u, out, R = 70, k = 40) {
  out.set(0, 0, 0);
  for (const o of list) {
    if (o === u || o.st === 'crash') continue;
    const dx = u.pos.x - o.pos.x, dy = u.pos.y - o.pos.y, dz = u.pos.z - o.pos.z, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > R * R || d2 < 1e-3) continue;
    const d = Math.sqrt(d2), f = k * (1 - d / R) / d; out.x += dx * f; out.y += dy * f * 0.6; out.z += dz * f;
  }
  return out;
}

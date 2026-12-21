import * as THREE from 'three';
import { quality } from '../quality.js';

// low presets are draw-call bound: fewer, bigger chunks there (frustum culling matters less than the call count)
const SCALE = { min: 2.6, low: 2.2 }[quality.key] || 1;

// Splits a non-indexed geometry into spatial chunks (by triangle centroid) so
// one huge merged mesh stops being drawn (and shadow-cast) when it is only
// partly, or not at all, in view.
export function splitGeometry(g, cell = 220) {
  cell *= SCALE;
  const P = g.attributes.position, n = P.count / 3;
  if (g.index || n < 3000) return [g];
  const cells = new Map();
  for (let t = 0; t < n; t++) {
    const i = t * 3;
    const cx = Math.floor((P.getX(i) + P.getX(i + 1) + P.getX(i + 2)) / 3 / cell);
    const cz = Math.floor((P.getZ(i) + P.getZ(i + 1) + P.getZ(i + 2)) / 3 / cell);
    const k = cx * 100003 + cz;
    let a = cells.get(k); if (!a) cells.set(k, (a = []));
    a.push(t);
  }
  if (cells.size < 2) return [g];
  const out = [];
  for (const tris of cells.values()) {
    const cg = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) {
      const s = attr.itemSize, src = attr.array, dst = new src.constructor(tris.length * 3 * s);
      let o = 0;
      for (const t of tris) { const b = t * 3 * s; for (let j = 0; j < 3 * s; j++) dst[o++] = src[b + j]; }
      cg.setAttribute(name, new THREE.BufferAttribute(dst, s, attr.normalized));
    }
    cg.computeBoundingSphere();
    out.push(cg);
  }
  g.dispose();
  return out;
}

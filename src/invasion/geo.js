import * as THREE from 'three';

// ---- geometry helpers -------------------------------------------------------
export const M = (x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

export class Bag {
  constructor() { this.parts = []; }
  add(geo, m, color) { this.parts.push({ geo, m, color }); return this; }
  build() {
    if (!this.parts.length) return null;
    const geos = this.parts.map(({ geo, m, color }) => {
      const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
      const n = g.attributes.position.count;
      const c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        // tiny per-vertex variation so plates don't read as flat paint
        const j = 0.92 + ((i * 2654435761) % 1000) / 6250;
        c[i * 3] = color[0] * j; c[i * 3 + 1] = color[1] * j; c[i * 3 + 2] = color[2] * j;
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      return g;
    });
    let total = 0;
    for (const g of geos) total += g.attributes.position.count;
    const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), col = new Float32Array(total * 3);
    let o = 0;
    for (const g of geos) {
      pos.set(g.attributes.position.array, o * 3);
      nrm.set(g.attributes.normal.array, o * 3);
      col.set(g.attributes.color.array, o * 3);
      o += g.attributes.position.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
  }
}


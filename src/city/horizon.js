import * as THREE from 'three';
import { GEO } from './geo.js';

// ---------------------------------------------------------------------------
// Distant horizon: a square annulus of low-poly rolling hills around the playable
// area (inner edge at 2700 m, 0 m high there so it blends into the flat ground),
// rising toward the haze so the map border never reads as a cut-off. The river
// enters the hills through a valley and disappears behind the last ridge.
// One mesh, one draw call, no shadows.
// ---------------------------------------------------------------------------
const IN = 2700, OUT = 9500;
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function height(x, z) {
  const d = Math.max(Math.abs(x), Math.abs(z));
  const ramp = sstep(IN, 5200, d);
  let n = Math.sin(x * 0.0021 + 1.3) * Math.sin(z * 0.0017 + 0.4) * 0.5 + Math.sin(x * 0.0049 - z * 0.0037 + 2.1) * 0.3 + Math.sin(z * 0.0091 + x * 0.0063) * 0.2;
  n = 0.55 + 0.45 * n;
  let h = ramp * (60 + 330 * n * n) * (0.5 + 0.5 * sstep(IN, 7000, d));
  // river valley: low ground around the corridor until the hills close in at the far ends
  const cz = GEO.corridor[0] * 0.5 + GEO.corridor[1] * 0.5 - 40;
  const valley = 1 - sstep(260, 700, Math.abs(z - cz)) ;
  const open = 1 - sstep(3500, 4100, Math.abs(x));
  h *= 1 - valley * open * 0.92 * (Math.abs(x) > IN ? 1 : 0);
  return h;
}

export function buildHorizon(scene) {
  const C = [];
  for (const c of [OUT, 7600, 6100, 5000, 4200, 3600, 3150, 2900, IN]) C.push(c);
  const A = [...C.map((c) => -c), ...C].sort((a, b) => a - b);
  // A: -OUT .. -IN .. IN .. OUT; subdivide the long middle (inside the hole) is not needed, those cells are skipped
  const pos = [], col = [], idx = [];
  const N = A.length;
  for (let i = 0; i < N - 1; i++) for (let j = 0; j < N - 1; j++) {
    if (A[i] >= -IN && A[i + 1] <= IN && A[j] >= -IN && A[j + 1] <= IN) continue;
    // split long cells so ridges have shape
    const sx = Math.max(1, Math.round((A[i + 1] - A[i]) / 900)), sz = Math.max(1, Math.round((A[j + 1] - A[j]) / 900));
    const xs = [], zs = [];
    for (let a = 0; a <= sx; a++) xs.push(A[i] + (A[i + 1] - A[i]) * a / sx);
    for (let b = 0; b <= sz; b++) zs.push(A[j] + (A[j + 1] - A[j]) * b / sz);
    const sub = (x, z) => {
      const h = height(x, z) + 0.3;
      const t = 0.5 + 0.5 * Math.sin(x * 0.0043 + z * 0.0031) * Math.sin(z * 0.0057 - x * 0.002);
      const hh = Math.min(1, h / 300);
      const nf = 1 - sstep(IN, 4800, Math.max(Math.abs(x), Math.abs(z)));       // near the playable area: match the ground colour
      pos.push(x, h, z); col.push(0.035 + 0.02 * t + hh * 0.03 + nf * 0.03, 0.07 - 0.012 * t + hh * 0.025 + nf * 0.05, 0.028 + 0.01 * t + hh * 0.03 + nf * 0.005, sstep(IN, 3700, Math.max(Math.abs(x), Math.abs(z))));
      return pos.length / 3 - 1;
    };
    const g = xs.map((x) => zs.map((z) => sub(x, z)));
    for (let a = 0; a < sx; a++) for (let b = 0; b < sz; b++) {
      const p = g[a][b], q = g[a + 1][b], r = g[a + 1][b + 1], s = g[a][b + 1];
      idx.push(p, s, q, q, s, r);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  return mesh;
}

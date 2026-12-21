// Pure-JS geometry kernels shared by the main thread, the geometry worker and the WASM
// equivalence test. cpp/geo.cpp is a line-by-line port of emitPrim()/expand(); both do the
// arithmetic in IEEE doubles in the same order, so their outputs are bit-identical to each other.
// Against the original (pre-optimisation) DetailBuilder._emit the only difference is the normal
// length: Math.hypot() was replaced by sqrt(x*x+y*y+z*z) (<= 1 ulp of float32 on the normals).

// Command record (Float64Array, CMD_STRIDE doubles): prim index, linear rgb, det(4), 4x4 matrix
// (column-major, three.js Matrix4.elements).
export const CMD_STRIDE = 24;

// prims: { n, off: Int32Array(n+1) vertex offsets, pos, nrm: Float32Array (concatenated) }
export function emitPrim(T, pi, cmds, co, P, N, C, D, vo) {
  const v0 = T.off[pi], cnt = T.off[pi + 1] - v0;
  const TP = T.pos, TN = T.nrm;
  const c0 = cmds[co + 1], c1 = cmds[co + 2], c2 = cmds[co + 3];
  const d0 = cmds[co + 4], d1 = cmds[co + 5], d2 = cmds[co + 6], d3 = cmds[co + 7];
  const mo = co + 8;
  const e0 = cmds[mo], e1 = cmds[mo + 1], e2 = cmds[mo + 2], e4 = cmds[mo + 4], e5 = cmds[mo + 5], e6 = cmds[mo + 6];
  const e8 = cmds[mo + 8], e9 = cmds[mo + 9], e10 = cmds[mo + 10], e12 = cmds[mo + 12], e13 = cmds[mo + 13], e14 = cmds[mo + 14];
  // normal matrix = inverse-transpose of the upper 3x3 (same op order as THREE.Matrix3.invert)
  const n11 = e0, n21 = e1, n31 = e2, n12 = e4, n22 = e5, n32 = e6, n13 = e8, n23 = e9, n33 = e10;
  const t11 = n33 * n22 - n32 * n23, t12 = n32 * n13 - n33 * n12, t13 = n23 * n12 - n22 * n13;
  const det = n11 * t11 + n21 * t12 + n31 * t13;
  let q0 = 0, q1 = 0, q2 = 0, q3 = 0, q4 = 0, q5 = 0, q6 = 0, q7 = 0, q8 = 0;
  if (det !== 0) {
    const di = 1 / det;
    const a0 = t11 * di, a1 = (n31 * n23 - n33 * n21) * di, a2 = (n32 * n21 - n31 * n22) * di;
    const a3 = t12 * di, a4 = (n33 * n11 - n31 * n13) * di, a5 = (n31 * n12 - n32 * n11) * di;
    const a6 = t13 * di, a7 = (n21 * n13 - n23 * n11) * di, a8 = (n22 * n11 - n21 * n12) * di;
    q0 = a0; q1 = a3; q2 = a6; q3 = a1; q4 = a4; q5 = a7; q6 = a2; q7 = a5; q8 = a8;
  }
  let pj = vo * 3, dj = vo * 4;
  for (let i = 0, j = v0 * 3; i < cnt; i++, j += 3, pj += 3, dj += 4) {
    const x = TP[j], y = TP[j + 1], z = TP[j + 2];
    P[pj] = e0 * x + e4 * y + e8 * z + e12;
    P[pj + 1] = e1 * x + e5 * y + e9 * z + e13;
    P[pj + 2] = e2 * x + e6 * y + e10 * z + e14;
    const nx = TN[j], ny = TN[j + 1], nz = TN[j + 2];
    const ox = q0 * nx + q3 * ny + q6 * nz, oy = q1 * nx + q4 * ny + q7 * nz, oz = q2 * nx + q5 * ny + q8 * nz;
    let l = Math.sqrt(ox * ox + oy * oy + oz * oz);
    if (l === 0) l = 1;
    N[pj] = ox / l; N[pj + 1] = oy / l; N[pj + 2] = oz / l;
    C[pj] = c0; C[pj + 1] = c1; C[pj + 2] = c2;
    D[dj] = d0; D[dj + 1] = d1; D[dj + 2] = d2; D[dj + 3] = d3;
  }
}

// Exact three.js computeBoundingSphere / Box3 over a float32 position array.
export function bounds(P, count) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0, n = count * 3; i < n; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5;
  let r2 = 0;
  for (let i = 0, n = count * 3; i < n; i += 3) {
    const dx = cx - P[i], dy = cy - P[i + 1], dz = cz - P[i + 2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d > r2) r2 = d;
  }
  return [x0, y0, z0, x1, y1, z1, cx, cy, cz, Math.sqrt(r2)];
}

// Expand n commands into freshly allocated, exactly sized attribute arrays.
export function expand(T, cmds, n) {
  let total = 0;
  for (let k = 0; k < n; k++) { const p = cmds[k * CMD_STRIDE] | 0; total += T.off[p + 1] - T.off[p]; }
  const P = new Float32Array(total * 3), N = new Float32Array(total * 3), C = new Float32Array(total * 3), D = new Float32Array(total * 4);
  let vo = 0;
  for (let k = 0; k < n; k++) {
    const co = k * CMD_STRIDE, p = cmds[co] | 0;
    emitPrim(T, p, cmds, co, P, N, C, D, vo);
    vo += T.off[p + 1] - T.off[p];
  }
  return { count: total, pos: P, nrm: N, col: C, det: D, bounds: total ? bounds(P, total) : null };
}

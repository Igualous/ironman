// bench_geobuf.mjs — microbenchmark + equivalence test for the chunk-geometry kernels (node, no browser).
//   node scripts/dev/bench_geobuf.mjs            (run scripts/build-wasm.sh first to include the WASM kernel)
// Compares, on the same random command stream (real primitive mix, random TRS matrices):
//   legacy JS   DetailBuilder._emitLegacy   (original implementation, per-prim)
//   opt JS      kernels.expand               (typed-array kernel, no THREE objects per vertex)
//   WASM        cpp/geo.cpp via public/wasm/geo.wasm (includes the copy-out to fresh JS Float32Arrays)
// Equivalence: opt JS == WASM bit-for-bit; legacy vs opt within the documented tolerance
// (normals use sqrt instead of Math.hypot: |dn| <= 1.2e-7). Exit code 1 on failure.
import { readFileSync, existsSync } from 'node:fs';
import * as THREE from 'three';
import { DetailBuilder, DetailRecorder, PRIM_NAMES, primTable, detailGeometry } from '../../src/city/geobuf.js';
import { expand, CMD_STRIDE } from '../../src/wasm/kernels.js';
import { createWasmExpand } from '../../src/wasm/index.js';

let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
// primitive mix roughly like the shop/street detail cells (boxes dominate, then cylinders/spheres)
const MIX = { box: 55, cyl6: 4, cyl12: 8, cyl20: 1, cone12: 2, dome: 2, sphere: 5, ico0: 6, ico1: 3, wedge: 1, torus: 1, cyl8: 3, cone4: 2, cone6: 1, gable: 2, vault: 1, disc: 2, ring: 1 };
const pickList = []; for (const [k, w] of Object.entries(MIX)) for (let i = 0; i < w; i++) pickList.push(PRIM_NAMES.indexOf(k));

function genCmds(n) {
  const rec = new DetailRecorder();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < n; i++) {
    const name = PRIM_NAMES[pickList[(rnd() * pickList.length) | 0]];
    const sx = 0.1 + rnd() * 6, sy = 0.1 + rnd() * 6, sz = 0.1 + rnd() * 6;
    rec.add(name, rnd() * 120, rnd() * 40, rnd() * 120, sx, sy, sz, [rnd(), rnd(), rnd()], [rnd() * 5, rnd(), rnd(), rnd() < 0.5 ? 0 : 1], rnd() * 6.28, rnd() * 0.3, rnd() * 0.3);
  }
  void m; void q; void e;
  return rec.finish();
}
// legacy reference: replay the same commands through the original per-vertex emit
function legacyExpand(T, cmds, n) {
  const B = new DetailBuilder(), m = new THREE.Matrix4();
  const gs = PRIM_NAMES.map((_, i) => ({ attributes: { position: { array: T.pos.subarray(T.off[i] * 3, T.off[i + 1] * 3), count: T.off[i + 1] - T.off[i] }, normal: { array: T.nrm.subarray(T.off[i] * 3, T.off[i + 1] * 3) } } }));
  for (let k = 0; k < n; k++) {
    const o = k * CMD_STRIDE;
    m.elements = Array.from(cmds.subarray(o + 8, o + 24));
    // _emitLegacy reads the module-level _m; set it through compose of identical elements
    B._emitLegacyWith = null;
    legacyEmitWithMatrix(B, gs[cmds[o]], cmds.subarray(o + 1, o + 4), cmds.subarray(o + 4, o + 8), m);
  }
  return B;
}
import { Matrix4 } from 'three';
function legacyEmitWithMatrix(B, g, color, det, m) {
  // the builder's private matrix is a module singleton; reproduce _emitLegacy against m
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const P = g.attributes.position.array, N = g.attributes.normal.array, cnt = g.attributes.position.count;
  const e = m.elements, q = nm.elements;
  const po = B.pos.reserve(cnt), no = B.nrm.reserve(cnt), co = B.col.reserve(cnt), dO = B.det.reserve(cnt);
  const pa = B.pos.a, na = B.nrm.a, ca = B.col.a, da = B.det.a;
  for (let i = 0, j = 0; i < cnt; i++, j += 3) {
    const x = P[j], y = P[j + 1], z = P[j + 2];
    pa[po + j] = e[0] * x + e[4] * y + e[8] * z + e[12]; pa[po + j + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; pa[po + j + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
    const nx = N[j], ny = N[j + 1], nz = N[j + 2];
    const ox = q[0] * nx + q[3] * ny + q[6] * nz, oy = q[1] * nx + q[4] * ny + q[7] * nz, oz = q[2] * nx + q[5] * ny + q[8] * nz;
    const l = Math.hypot(ox, oy, oz) || 1;
    na[no + j] = ox / l; na[no + j + 1] = oy / l; na[no + j + 2] = oz / l;
    ca[co + j] = color[0]; ca[co + j + 1] = color[1]; ca[co + j + 2] = color[2];
    const k = dO + i * 4; da[k] = det[0]; da[k + 1] = det[1]; da[k + 2] = det[2]; da[k + 3] = det[3];
  }
}
void Matrix4;

const T = primTable();
const wasmPath = new URL('../../public/wasm/geo.wasm', import.meta.url);
let wexp = null;
if (existsSync(wasmPath)) {
  const bytes = readFileSync(wasmPath);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  wexp = await createWasmExpand(T, 'x');
  globalThis.fetch = realFetch;
}
console.log('wasm kernel:', wexp ? 'loaded' : 'NOT available (build it with scripts/build-wasm.sh)');

// ---- equivalence ----
let fail = 0;
{
  const { cmds, n } = genCmds(3000);
  // degenerate matrices: zero scale (det 0), negative scale (mirror), tiny scale
  for (let k = 0; k < 3; k++) {
    const rec = new DetailRecorder();
    rec.add('box', 1, 2, 3, k === 0 ? 0 : k === 1 ? -2 : 1e-9, 1, 3, [0.1, 0.2, 0.3], [0, 0.2, 0.75, 0], 0.4, 0.2, 0.1);
    const r = rec.finish(); const a = expand(T, r.cmds, r.n);
    const L = legacyExpand(T, r.cmds, r.n);
    for (let i = 0; i < a.count * 3; i++) if (Math.abs(a.nrm[i] - L.nrm.a[i]) > 1.3e-7 || a.pos[i] !== L.pos.a[i]) { console.log('FAIL degenerate', k, i); fail++; break; }
  }
  const J = expand(T, cmds, n), L = legacyExpand(T, cmds, n);
  let maxN = 0, posDiff = 0, other = 0;
  for (let i = 0; i < J.count * 3; i++) {
    maxN = Math.max(maxN, Math.abs(J.nrm[i] - L.nrm.a[i]));
    if (J.pos[i] !== L.pos.a[i]) posDiff++;
    if (J.col[i] !== L.col.a[i]) other++;
  }
  for (let i = 0; i < J.count * 4; i++) if (J.det[i] !== L.det.a[i]) other++;
  console.log(`legacy vs optJS: ${J.count} verts, pos mismatches ${posDiff}, col/det mismatches ${other}, max |dnormal| ${maxN.toExponential(2)}`);
  if (posDiff || other || maxN > 1.3e-7) fail++;
  // bounds vs three.js
  const g = detailGeometry(J); const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.BufferAttribute(J.pos, 3)); g2.computeBoundingSphere(); g2.computeBoundingBox();
  const bs = g.boundingSphere, bs2 = g2.boundingSphere;
  const bOK = bs.radius === bs2.radius && bs.center.equals(bs2.center) && g.boundingBox.min.equals(g2.boundingBox.min) && g.boundingBox.max.equals(g2.boundingBox.max);
  console.log('bounds vs three.js computeBoundingSphere/Box:', bOK ? 'identical' : `DIFF r ${bs.radius} vs ${bs2.radius}`);
  if (!bOK) fail++;
  if (wexp) {
    const W = wexp(cmds, n);
    let d = 0;
    for (let i = 0; i < J.count * 3; i++) if (W.pos[i] !== J.pos[i] || W.nrm[i] !== J.nrm[i] || W.col[i] !== J.col[i]) d++;
    for (let i = 0; i < J.count * 4; i++) if (W.det[i] !== J.det[i]) d++;
    for (let i = 0; i < 10; i++) if (W.bounds[i] !== J.bounds[i]) d++;
    console.log(`optJS vs WASM: ${W.count === J.count ? 'same count' : 'COUNT DIFF'}, mismatching values ${d} (bit-exact required)`);
    if (d || W.count !== J.count) fail++;
  }
}
console.log(fail ? 'EQUIVALENCE: FAIL' : 'EQUIVALENCE: PASS');

// ---- timing ----
const time = (f, reps) => { f(); const t = []; for (let i = 0; i < reps; i++) { const a = performance.now(); f(); t.push(performance.now() - a); } t.sort((a, b) => a - b); return t[t.length >> 1]; };
console.log('\nprims   verts  | legacy ms  optJS ms  WASM ms | optJS x   WASM x(vs legacy)  WASM vs optJS');
for (const N of [200, 2000, 20000]) {
  const { cmds, n } = genCmds(N);
  const verts = expand(T, cmds, n).count, reps = N >= 20000 ? 5 : 30;
  const tl = time(() => { const B = legacyExpand(T, cmds, n); B.pos.attr(); B.nrm.attr(); B.col.attr(); B.det.attr(); }, reps);
  const tj = time(() => expand(T, cmds, n), reps);
  const tw = wexp ? time(() => wexp(cmds, n), reps) : NaN;
  console.log(`${String(N).padStart(6)} ${String(verts).padStart(8)} | ${tl.toFixed(2).padStart(8)} ${tj.toFixed(2).padStart(9)} ${tw.toFixed(2).padStart(8)} | ${(tl / tj).toFixed(2).padStart(6)}x ${(tl / tw).toFixed(2).padStart(9)}x ${(tj / tw).toFixed(2).padStart(12)}x`);
}
// main-thread cost of recording vs direct emit (what the worker path saves)
{
  const N = 20000; seed = 99;
  const args = []; for (let i = 0; i < N; i++) args.push([PRIM_NAMES[pickList[(rnd() * pickList.length) | 0]], rnd() * 120, rnd() * 40, rnd() * 120, 0.1 + rnd() * 6, 0.1 + rnd() * 6, 0.1 + rnd() * 6, [rnd(), rnd(), rnd()], [rnd() * 5, rnd(), rnd(), 0], rnd() * 6.28]);
  const tb = time(() => { const B = new DetailBuilder(); for (const a of args) B.add(...a); B.build(); }, 5);
  const tr = time(() => { const B = new DetailRecorder(); for (const a of args) B.add(...a); B.finish(); }, 5);
  console.log(`\nmain-thread cost for ${N} add() calls: DetailBuilder.add+build ${tb.toFixed(1)} ms, DetailRecorder.add+finish ${tr.toFixed(1)} ms (${(tb / tr).toFixed(1)}x less)`);
}
process.exit(fail ? 1 : 0);

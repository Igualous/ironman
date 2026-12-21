// ---------------------------------------------------------------------------
// Polygonises the Hulk anatomy SDF (anatomy.js) into skinned mesh data.
//
//   1. per domain, every primitive is splatted into a dense grid only inside
//      its own bounding box (polynomial smooth-union / smooth-subtract with a
//      per-primitive blend radius), then the trousers offset is applied;
//   2. surface nets turn the grid into quads; vertices are Newton-projected
//      onto the analytic field and get analytic-gradient normals;
//   3. skin weights come from the primitives' bone tags (falloff by distance)
//      smoothed over the mesh, regions / vein masks from the closest
//      primitive, and a multi-scale SDF ambient occlusion is baked per vertex.
//
// Pure JS: runs in the build worker (build.worker.js) or on the main thread.
// ---------------------------------------------------------------------------
import { PRIMITIVES, SKELETON, BONE_INDEX, REGION, LODS, MOUTH_CAVITY, LANDMARKS, pantsAt, noise3 } from './anatomy.js';

const BIG = 1;
const OVER = 0.02;               // patch overlap past its clip surface
const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a, b, k) => -smin(-a, -b, k);
const smooth01 = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };

function primDist(P, x, y, z) {
  if (P.t === 'cap') {
    const px = x - P.a[0], py = y - P.a[1], pz = z - P.a[2];
    let t = (px * P.ba[0] + py * P.ba[1] + pz * P.ba[2]) / P.bb2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - P.ba[0] * t, dy = py - P.ba[1] * t, dz = pz - P.ba[2] * t;
    return Math.sqrt(dx * dx + dy * dy + dz * dz) - (P.ra + (P.rb - P.ra) * t);
  }
  if (P.t === 'ell') {
    const px = x - P.c[0], py = y - P.c[1], pz = z - P.c[2];
    const qu = (px * P.u[0] + py * P.u[1] + pz * P.u[2]) / P.r[0];
    const qv = (px * P.v[0] + py * P.v[1] + pz * P.v[2]) / P.r[1];
    const qw = (px * P.w[0] + py * P.w[1] + pz * P.w[2]) / P.r[2];
    const k0 = Math.sqrt(qu * qu + qv * qv + qw * qw);
    const k1 = Math.sqrt((qu / P.r[0]) ** 2 + (qv / P.r[1]) ** 2 + (qw / P.r[2]) ** 2);
    return k1 > 1e-9 ? k0 * (k0 - 1) / k1 : -Math.min(P.r[0], P.r[1], P.r[2]);
  }
  return P.f(x, y, z);
}

// ---- coarse bins of primitives for point queries ----
const BIN = 0.12, BX0 = -1.8, BY0 = -0.1, BZ0 = -0.7, NBX = 31, NBY = 34, NBZ = 13;
let BINS = null;
function bins() {
  if (BINS) return BINS;
  BINS = Array.from({ length: NBX * NBY * NBZ }, () => []);
  PRIMITIVES.forEach((P, pi) => {
    const m = P.k + 0.08;
    const i0 = Math.max(0, Math.floor((P.bb[0] - m - BX0) / BIN)), i1 = Math.min(NBX - 1, Math.floor((P.bb[3] + m - BX0) / BIN));
    const j0 = Math.max(0, Math.floor((P.bb[1] - m - BY0) / BIN)), j1 = Math.min(NBY - 1, Math.floor((P.bb[4] + m - BY0) / BIN));
    const k0 = Math.max(0, Math.floor((P.bb[2] - m - BZ0) / BIN)), k1 = Math.min(NBZ - 1, Math.floor((P.bb[5] + m - BZ0) / BIN));
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) BINS[i + NBX * (j + NBY * k)].push(pi);
  });
  return BINS;
}
function cands(x, y, z) {
  const i = Math.min(NBX - 1, Math.max(0, Math.floor((x - BX0) / BIN)));
  const j = Math.min(NBY - 1, Math.max(0, Math.floor((y - BY0) / BIN)));
  const k = Math.min(NBZ - 1, Math.max(0, Math.floor((z - BZ0) / BIN)));
  return bins()[i + NBX * (j + NBY * k)];
}

// analytic field at a point (same composition order as the grid splat)
export function sdf(x, y, z) {
  const C = cands(x, y, z);
  let f = BIG;
  for (const pi of C) {
    const P = PRIMITIVES[pi];
    if (P.op === 'add' && !P.late) f = smin(f, primDist(P, x, y, z), P.k);
  }
  for (const pi of C) {
    const P = PRIMITIVES[pi];
    if (P.op === 'sub') f = smax(f, -primDist(P, x, y, z), P.k);
  }
  for (const pi of C) {
    const P = PRIMITIVES[pi];
    if (P.late) f = smin(f, primDist(P, x, y, z), P.k);
  }
  if (f > -0.08 && f < 0.08) {
    const o = pantsAt(x, y, z);
    if (o > 0) f -= o;
  }
  return f;
}

// ------------------------------------------------------------------ grid
function splat(dom) {
  const [x0, y0, z0, x1, y1, z1] = dom.bb, h = dom.h;
  const nx = Math.ceil((x1 - x0) / h) + 1, ny = Math.ceil((y1 - y0) / h) + 1, nz = Math.ceil((z1 - z0) / h) + 1;
  const F = new Float32Array(nx * ny * nz).fill(BIG);
  const run = (P, fnc) => {
    const m = P.k + h * 2.5;
    const i0 = Math.max(0, Math.floor((P.bb[0] - m - x0) / h)), i1 = Math.min(nx - 1, Math.ceil((P.bb[3] + m - x0) / h));
    const j0 = Math.max(0, Math.floor((P.bb[1] - m - y0) / h)), j1 = Math.min(ny - 1, Math.ceil((P.bb[4] + m - y0) / h));
    const k0 = Math.max(0, Math.floor((P.bb[2] - m - z0) / h)), k1 = Math.min(nz - 1, Math.ceil((P.bb[5] + m - z0) / h));
    if (i0 > i1 || j0 > j1 || k0 > k1) return;
    for (let k = k0; k <= k1; k++) {
      const z = z0 + k * h;
      for (let j = j0; j <= j1; j++) {
        const y = y0 + j * h;
        let o = i0 + nx * (j + ny * k);
        for (let i = i0; i <= i1; i++, o++) fnc(o, x0 + i * h, y, z);
      }
    }
  };
  for (const P of PRIMITIVES) {
    if (P.op !== 'add' || P.late || (P.minH && h > P.minH)) continue;
    const k = P.k, deep = -(k + 3 * h);
    run(P, (o, x, y, z) => {
      const f = F[o];
      if (f < deep) return;
      F[o] = smin(f, primDist(P, x, y, z), k);
    });
  }
  for (const P of PRIMITIVES) {
    if (P.op !== 'sub') continue;
    const k = P.k;
    run(P, (o, x, y, z) => {
      const f = F[o];
      if (f > 0.5) return;
      F[o] = smax(f, -primDist(P, x, y, z), k);
    });
  }
  for (const P of PRIMITIVES) {
    if (!P.late) continue;
    const k = P.k;
    run(P, (o, x, y, z) => { F[o] = smin(F[o], primDist(P, x, y, z), k); });
  }
  // trousers + domain clipping
  for (let k = 0; k < nz; k++) {
    const z = z0 + k * h;
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * h;
      let o = nx * (j + ny * k);
      for (let i = 0; i < nx; i++, o++) {
        let f = F[o];
        if (f > 0.1) continue;
        const x = x0 + i * h;
        if (f > -0.08) {
          const off = pantsAt(x, y, z);
          if (off > 0) f -= off;
        }
        if (dom.clips) f = clipField(dom, f, x, y, z).f;
        if (dom.patch) {
          const c = dom.patch(x, y, z);
          f = Math.max(f + SEAM * smooth01(0.008, OVER, c), c - OVER);
        }
        F[o] = f;
      }
    }
  }
  return { F, nx, ny, nz, x0, y0, z0, h };
}

// Patch seams cross-fade: in the overlap band the body shell sinks under the
// patch as it nears its cut edge, and the patch sinks under the body as it
// nears its own edge, so neither shell shows a raw boundary.
const SEAM = 0.006;
function clipField(dom, f, x, y, z) {
  let clipped = false, sink = 0;
  for (const c of dom.clips) {
    const cv = c(x, y, z);
    if (cv < 0.012) sink = Math.max(sink, smooth01(0.012, 0, cv));
    if (-cv > f) { f = -cv; clipped = true; }
  }
  if (!clipped) f += SEAM * sink;
  return { f, clipped };
}

// domain field at a point: analytic field + the domain's clip / shrink
function domField(dom, x, y, z) {
  let f = sdf(x, y, z);
  let clipped = false;
  if (dom.clips) ({ f, clipped } = clipField(dom, f, x, y, z));
  if (dom.patch) {
    const c = dom.patch(x, y, z);
    f += SEAM * smooth01(0.008, OVER, c);
    if (c - OVER > f) { f = c - OVER; clipped = true; }
  }
  return { f, clipped };
}

// vertices of triangles whose winding disagrees with the field normals
function foldedVerts(P, N, idx) {
  const bad = new Set();
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const wx = P[c * 3] - P[a * 3], wy = P[c * 3 + 1] - P[a * 3 + 1], wz = P[c * 3 + 2] - P[a * 3 + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const mx = N[a * 3] + N[b * 3] + N[c * 3], my = N[a * 3 + 1] + N[b * 3 + 1] + N[c * 3 + 1], mz = N[a * 3 + 2] + N[b * 3 + 2] + N[c * 3 + 2];
    if (nx * mx + ny * my + nz * mz < 0) { bad.add(a); bad.add(b); bad.add(c); }
  }
  return bad;
}

// --------------------------------------------------------- surface nets
const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const EDGES = [];
for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) { const d = a ^ b; if (d === 1 || d === 2 || d === 4) EDGES.push([a, b]); }

function surfaceNets(G) {
  const { F, nx, ny, nz, x0, y0, z0, h } = G;
  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const pos = [];
  const off = CORNERS.map(([a, b, c]) => a + nx * (b + ny * c));
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) {
    let o = nx * (j + ny * k);
    for (let i = 0; i < nx - 1; i++, o++) {
      let mask = 0;
      for (let c = 0; c < 8; c++) { v[c] = F[o + off[c]]; if (v[c] < 0) mask |= 1 << c; }
      if (mask === 0 || mask === 255) continue;
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (const [a, b] of EDGES) {
        if ((v[a] < 0) === (v[b] < 0)) continue;
        const t = v[a] / (v[a] - v[b]);
        const A = CORNERS[a], B = CORNERS[b];
        sx += A[0] + (B[0] - A[0]) * t; sy += A[1] + (B[1] - A[1]) * t; sz += A[2] + (B[2] - A[2]) * t;
        n++;
      }
      cellVert[o] = pos.length / 3;
      pos.push(x0 + (i + sx / n) * h, y0 + (j + sy / n) * h, z0 + (k + sz / n) * h);
    }
  }
  const idx = [];
  const P = pos;
  const quad = (a, b, c, d, ax, inward) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    // orient from the topology alone: (a, b, c, d) winds around +axis, which
    // is "out" when the solid is on the low side. (Testing the geometric
    // normal instead flipped twisted quads on tight curves -> culled specks.)
    void ax;
    if (!inward) { const t = b; b = d; d = t; }
    // split along the shorter diagonal
    const d1 = (P[a * 3] - P[c * 3]) ** 2 + (P[a * 3 + 1] - P[c * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[c * 3 + 2]) ** 2;
    const d2 = (P[b * 3] - P[d * 3]) ** 2 + (P[b * 3 + 1] - P[d * 3 + 1]) ** 2 + (P[b * 3 + 2] - P[d * 3 + 2]) ** 2;
    if (d1 <= d2) idx.push(a, b, c, a, c, d);
    else idx.push(a, b, d, b, c, d);
  };
  const C = (i, j, k) => cellVert[i + nx * (j + ny * k)];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const o = i + nx * (j + ny * k);
    const f0 = F[o], in0 = f0 < 0;
    if ((F[o + 1] < 0) !== in0) quad(C(i, j - 1, k - 1), C(i, j, k - 1), C(i, j, k), C(i, j - 1, k), 0, in0);
    if ((F[o + nx] < 0) !== in0) quad(C(i - 1, j, k - 1), C(i - 1, j, k), C(i, j, k), C(i, j, k - 1), 1, in0);
    if ((F[o + nx * ny] < 0) !== in0) quad(C(i - 1, j - 1, k), C(i, j - 1, k), C(i, j, k), C(i - 1, j, k), 2, in0);
  }
  return { pos: new Float32Array(pos), idx };
}

// ---------------------------------------------------------- teeth
function teethGeometry(out) {
  const add = (cx, cy, cz, rx, ry, rz, bone, ang) => {
    const base = out.pos.length / 3;
    const S = 6, R = 5;
    for (let a = 0; a <= R; a++) {
      const th = (a / R) * Math.PI;
      for (let b = 0; b < S; b++) {
        const ph = (b / S) * Math.PI * 2;
        let nx = Math.sin(th) * Math.cos(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.sin(ph);
        // squarish crown
        const sq = (v) => Math.sign(v) * Math.abs(v) ** 0.7;
        const lx = sq(nx) * rx, ly = sq(ny) * ry, lz = sq(nz) * rz;
        const c = Math.cos(ang), s = Math.sin(ang);
        out.pos.push(cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c);
        out.nrm.push(nx * c + nz * s, ny, -nx * s + nz * c);
        out.bone.push(bone);
      }
    }
    for (let a = 0; a < R; a++) for (let b = 0; b < S; b++) {
      const i0 = base + a * S + b, i1 = base + a * S + (b + 1) % S, i2 = i0 + S, i3 = i1 + S;
      out.idx.push(i0, i2, i1, i1, i2, i3);
    }
  };
  for (const [row, y, bone] of [[0, 3.5, 'head'], [1, 3.476, 'jaw']]) {
    for (let t = 0; t < 10; t++) {
      const th = -0.95 + (t / 9) * 1.9;
      const x = 0.047 * Math.sin(th), z = 0.152 + 0.044 * Math.cos(th);
      const canine = t === 2 || t === 7;
      const front = Math.abs(th) < 0.4;
      const h = (canine ? 0.014 : front ? 0.011 : 0.009) * (row ? 0.85 : 1);
      add(x, y + (row ? 1 : -1) * (canine ? 0.002 : 0), z, front ? 0.0062 : 0.0075, h, 0.0055, BONE_INDEX[bone], th);
    }
  }
}

// ------------------------------------------------------------- build LOD
export function buildLod(level = 0) {
  const lod = LODS[level];
  const NB = SKELETON.length;
  const out = { pos: [], nrm: [], idx: [], skinI: [], skinW: [], attr: [] };
  const t0 = Date.now();
  const stats = [];
  for (const dom of lod.domains) {
    const G = splat(dom);
    const { pos, idx } = surfaceNets(G);
    const nv = pos.length / 3;
    const nrm = new Float32Array(nv * 3);
    const e = Math.max(0.002, dom.h * 0.3);
    const orig = pos.slice();
    // project onto the analytic surface + gradient normals
    for (let v = 0; v < nv; v++) {
      let x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      for (let it = 0; it < 2; it++) {
        const c = domField(dom, x, y, z);
        const gx = sdf(x + e, y, z) - sdf(x - e, y, z), gy = sdf(x, y + e, z) - sdf(x, y - e, z), gz = sdf(x, y, z + e) - sdf(x, y, z - e);
        const gl = Math.hypot(gx, gy, gz) || 1;
        const nx = gx / gl, ny = gy / gl, nz = gz / gl;
        if (it === 0 && !c.clipped && Math.abs(c.f) < dom.h * 1.5) {
          x -= nx * c.f; y -= ny * c.f; z -= nz * c.f;
        }
        if (it === 1) { nrm[v * 3] = nx; nrm[v * 3 + 1] = ny; nrm[v * 3 + 2] = nz; }
      }
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
    }
    // the projection can pull neighbours across each other where the surface
    // curves tightly (lids, lips, toes): those triangles flip, get culled and
    // read as see-through specks. Put their vertices back (partly, then fully)
    // where surface nets left them.
    for (const back of [0.5, 1, 1]) {
      const bad = foldedVerts(pos, nrm, idx);
      if (!bad.size) break;
      for (const v of bad) for (let q = 0; q < 3; q++) pos[v * 3 + q] += (orig[v * 3 + q] - pos[v * 3 + q]) * back;
    }
    // a clipped domain closes itself with a cap face inside the body; drop it,
    // its vertices poked through the overlapping patch as dark specks
    if (dom.clips || dom.patch) {
      const cap = new Uint8Array(nv);
      for (let v = 0; v < nv; v++) cap[v] = sdf(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]) < -(SEAM + 0.6 * dom.h) ? 1 : 0;
      let w = 0;
      for (let i = 0; i < idx.length; i += 3) {
        if (cap[idx[i]] + cap[idx[i + 1]] + cap[idx[i + 2]] >= 2) continue;
        idx[w++] = idx[i]; idx[w++] = idx[i + 1]; idx[w++] = idx[i + 2];
      }
      idx.length = w;
    }
    // ---- per-vertex attributes: weights, region, veins, AO ----
    const W = new Float32Array(nv * NB);
    const attr = new Float32Array(nv * 4);
    for (let v = 0; v < nv; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      const nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2];
      let bestR = REGION.skin, bestAbs = Infinity, vein = 0, claim = -1;
      for (const pi of cands(x, y, z)) {
        const P = PRIMITIVES[pi];
        if (P.op !== 'add') continue;
        const d = primDist(P, x, y, z);
        const c = d <= 0 ? 1 : Math.exp(-d / P.s);
        if (c > 0.002) {
          const b = BONE_INDEX[P.bone];
          if (c > W[v * NB + b]) W[v * NB + b] = c;
          if (P.bone2) { const b2 = BONE_INDEX[P.bone2]; if (c > W[v * NB + b2]) W[v * NB + b2] = c; }
        }
        if (P.region === REGION.lip && d > 0.004) continue;
        // shells (hair, eyes, nails) claim the surface only where they ARE the
        // surface; competing by distance left islands across blend zones
        if (P.region === REGION.hair || P.region === REGION.eye || P.region === REGION.nail) {
          const tol = P.region === REGION.hair ? 0.0045 : P.region === REGION.eye ? 0.0004 : 0.0025;
          if (d < tol && claim < 0) claim = P.region;
          if (P.vein) vein = Math.max(vein, P.vein * Math.exp(-Math.max(0, d) / 0.02));
          continue;
        }
        const a = Math.abs(d);
        if (a < bestAbs) { bestAbs = a; bestR = P.region; }
        if (P.vein) vein = Math.max(vein, P.vein * Math.exp(-Math.max(0, d) / 0.02));
      }
      let region = claim >= 0 ? claim : bestR;
      if (region === REGION.skin || region === REGION.lip) {
        // sampled inside the cloth and a little up / down, so the cut rims of
        // the waistband / hems / rips belong to the cloth (no skin specks)
        const ix = x - nx * 0.02, iy = y - ny * 0.02, iz = z - nz * 0.02;
        if (pantsAt(ix, iy, iz) > 0 || pantsAt(ix, iy - 0.012, iz) > 0 || pantsAt(ix, iy + 0.012, iz) > 0) region = REGION.pants;
      }
      // oral cavity
      {
        const M = MOUTH_CAVITY;
        const dx = (x - M.c[0]) / (M.r[0] - 0.004), dy = (y - M.c[1]) / (M.r[1] + 0.004), dz = (z - M.c[2]) / (M.r[2] + 0.004);
        if (dx * dx + dy * dy + dz * dz < 1 && region !== REGION.lip) region = REGION.mouth;
      }
      // eyebrows: thick dark hair on the brow ridge
      const by = 3.693 + (Math.abs(x) - 0.06) * 0.25;
      // (eyebrows are painted in the skin shader from the rest position: smooth, strand-like edges)
      void by;
      // ambient occlusion (wide) and cavity (tight) from the field
      let occ = 0, cav = 0;
      const S = [[0.012, 1, 1], [0.03, 0.8, 0.6], [0.07, 0.6, 0], [0.15, 0.45, 0]];
      // measured from the vertex's own level: shells sunk under a patch in
      // the overlap band must not read as a crease (dark seam on the neck)
      const f0 = Math.min(0, sdf(x, y, z));
      for (const [hs, wa, wc] of S) {
        const fv = Math.min(hs, sdf(x + nx * hs, y + ny * hs, z + nz * hs) - f0);
        const o = Math.max(0, (hs - fv) / hs);
        occ += o * wa; cav += o * wc;
      }
      attr[v * 4] = region;
      attr[v * 4 + 1] = Math.min(1, vein);
      attr[v * 4 + 2] = Math.max(0, 1 - occ * 0.42);
      attr[v * 4 + 3] = Math.max(0, 1 - cav * 0.6);
    }
    // ---- smooth weights over the mesh ----
    const nb = Array.from({ length: nv }, () => []);
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      nb[a].push(b, c); nb[b].push(a, c); nb[c].push(a, b);
    }
    for (let v = 0; v < nv; v++) {
      let s = 0;
      for (let b = 0; b < NB; b++) s += W[v * NB + b];
      if (s <= 0) { W[v * NB + BONE_INDEX.chest] = 1; s = 1; }
      for (let b = 0; b < NB; b++) W[v * NB + b] /= s;
    }
    const W2 = new Float32Array(W.length);
    const iters = dom.h < 0.01 ? 4 : 3;
    let A = W, B = W2;
    for (let it = 0; it < iters; it++) {
      for (let v = 0; v < nv; v++) {
        const L = nb[v];
        const o = v * NB;
        if (!L.length) { for (let b = 0; b < NB; b++) B[o + b] = A[o + b]; continue; }
        const inv = 0.5 / L.length;
        for (let b = 0; b < NB; b++) B[o + b] = A[o + b] * 0.5;
        for (const u of L) { const p = u * NB; for (let b = 0; b < NB; b++) { const w = A[p + b]; if (w) B[o + b] += w * inv; } }
      }
      const t = A; A = B; B = t;
    }
    // ---- emit ----
    const base = out.pos.length / 3;
    for (let v = 0; v < nv; v++) {
      out.pos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
      out.nrm.push(nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]);
      out.attr.push(attr[v * 4], attr[v * 4 + 1], attr[v * 4 + 2], attr[v * 4 + 3]);
      const o = v * NB;
      const top = [];
      for (let b = 0; b < NB; b++) if (A[o + b] > 0.01) top.push([A[o + b], b]);
      if (!top.length) {
        // no primitive reached this vertex (thin lids, cap rims): a zero weight
        // set collapses it to the origin when skinned -> hole. Use the
        // strongest leftover weight, else the nearest primitive's bone.
        let bb = -1, bv = 0;
        for (let b = 0; b < NB; b++) if (A[o + b] > bv) { bv = A[o + b]; bb = b; }
        if (bb < 0) {
          let bd = Infinity;
          const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
          for (const pi of cands(x, y, z)) {
            const P = PRIMITIVES[pi];
            if (P.op !== 'add') continue;
            const d = primDist(P, x, y, z);
            if (d < bd) { bd = d; bb = BONE_INDEX[P.bone]; }
          }
          if (bb < 0) bb = BONE_INDEX.chest;
        }
        top.push([1, bb]);
      }
      top.sort((p, q) => q[0] - p[0]);
      top.length = Math.min(4, top.length);
      const s = top.reduce((a, t) => a + t[0], 0) || 1;
      for (let q = 0; q < 4; q++) {
        out.skinI.push(top[q] ? top[q][1] : 0);
        out.skinW.push(top[q] ? top[q][0] / s : 0);
      }
    }
    for (const i of idx) out.idx.push(base + i);
    stats.push({ h: dom.h, verts: nv, tris: idx.length / 3 });
  }
  // eyeballs: smooth spheres sitting in the carved sockets, under the lids
  {
    const base = out.pos.length / 3, S = 18, Rr = 12, E = LANDMARKS.eye, r = LANDMARKS.eyeR;
    const head = BONE_INDEX.head;
    for (const sx of [1, -1]) {
      const b0 = out.pos.length / 3;
      for (let a = 0; a <= Rr; a++) {
        const th = (a / Rr) * Math.PI;
        for (let q = 0; q <= S; q++) {
          const ph = (q / S) * Math.PI * 2;
          const nx = Math.sin(th) * Math.sin(ph), ny = Math.cos(th), nz = Math.sin(th) * Math.cos(ph);
          out.pos.push(E[0] * sx + nx * r, E[1] + ny * r, E[2] + nz * r);
          out.nrm.push(nx, ny, nz);
          out.attr.push(REGION.eye, 0, 1, 1);
          out.skinI.push(head, 0, 0, 0);
          out.skinW.push(1, 0, 0, 0);
        }
      }
      for (let a = 0; a < Rr; a++) for (let q = 0; q < S; q++) {
        const i0 = b0 + a * (S + 1) + q, i1 = i0 + 1, i2 = i0 + S + 1, i3 = i2 + 1;
        out.idx.push(i0, i2, i1, i1, i2, i3);
      }
    }
    void base;
  }
  if (lod.teeth) {
    const T = { pos: [], nrm: [], idx: [], bone: [] };
    teethGeometry(T);
    const base = out.pos.length / 3;
    for (let v = 0; v < T.bone.length; v++) {
      out.pos.push(T.pos[v * 3], T.pos[v * 3 + 1], T.pos[v * 3 + 2]);
      out.nrm.push(T.nrm[v * 3], T.nrm[v * 3 + 1], T.nrm[v * 3 + 2]);
      out.attr.push(REGION.teeth, 0, 0.8, 1);
      out.skinI.push(T.bone[v], 0, 0, 0);
      out.skinW.push(1, 0, 0, 0);
    }
    for (const i of T.idx) out.idx.push(base + i);
  }
  return {
    name: lod.name,
    position: new Float32Array(out.pos),
    normal: new Float32Array(out.nrm),
    index: new Uint32Array(out.idx),
    skinIndex: new Uint16Array(out.skinI),
    skinWeight: new Float32Array(out.skinW),
    skin: new Float32Array(out.attr),
    stats, ms: Date.now() - t0,
  };
}

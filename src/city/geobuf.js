import * as THREE from 'three';
import { emitPrim, bounds, CMD_STRIDE } from '../wasm/kernels.js';

// ?legacygeo -> original per-vertex emit + three.js bounds (A/B baseline for scripts/dev/perf_stream.mjs)
const LEGACY = typeof location !== 'undefined' && /[?&]legacygeo\b/.test(location.search);

// Growable typed-array geometry builders (merged chunk meshes would blow
// memory up as plain JS arrays).
class Grow {
  constructor(size, cap = 4096) { this.size = size; this.a = new Float32Array(cap * size); this.n = 0; }
  push(...v) {
    if ((this.n + 1) * this.size > this.a.length) {
      const b = new Float32Array(this.a.length * 2);
      b.set(this.a);
      this.a = b;
    }
    this.a.set(v, this.n * this.size);
    this.n++;
  }
  // make room for k more items and return the float offset to write at
  reserve(k) {
    const need = (this.n + k) * this.size;
    if (need > this.a.length) {
      let len = this.a.length * 2;
      while (len < need) len *= 2;
      const b = new Float32Array(len);
      b.set(this.a);
      this.a = b;
    }
    const o = this.n * this.size;
    this.n += k;
    return o;
  }
  attr() { return new THREE.BufferAttribute(this.a.slice(0, this.n * this.size), this.size); }
}

// Building shells: walls + roofs from extruded footprints, facade attributes.
export class ShellBuilder {
  constructor() {
    this.pos = new Grow(3); this.nrm = new Grow(3);
    this.fac = new Grow(4); this.fac2 = new Grow(4); this.tint = new Grow(3);
    this.min = new THREE.Vector3(Infinity, Infinity, Infinity);
    this.max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  }
  _v(p, n, A) {
    this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]);
    this.fac.push(...A.fac); this.fac2.push(...A.fac2); this.tint.push(...A.tint);
    this.min.min(_t.set(p[0], p[1], p[2])); this.max.max(_t);
  }
  // pts: [[x,z],...] footprint (any winding)
  // skip: indices of wall edges to leave open (edge i runs pts[i] -> pts[i+1])
  prism(pts, y0, y1, A, { roof = true, skip = null } = {}) {
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    const ccw = area > 0; // in x/z plane
    for (let i = 0; i < pts.length; i++) {
      if (skip && skip.includes(i)) continue;
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      // outward normal
      let nx = dz / len, nz = -dx / len;
      if (!ccw) { nx = -nx; nz = -nz; }
      const n = [nx, 0, nz];
      const A0 = [a[0], y0, a[1]], B0 = [b[0], y0, b[1]], B1 = [b[0], y1, b[1]], A1 = [a[0], y1, a[1]];
      // triangle winding must agree with n: (B0-A0) x (A1-A0) ~ n ?
      const cx = (0) * 0 - 0; void cx;
      const crossY = [dz * (y1 - y0) * -1, 0, dx * (y1 - y0)]; // (B0-A0) x (A1-A0)
      const agree = crossY[0] * nx + crossY[2] * nz > 0;
      if (agree) { this._v(A0, n, A); this._v(B0, n, A); this._v(A1, n, A); this._v(B0, n, A); this._v(B1, n, A); this._v(A1, n, A); }
      else { this._v(A0, n, A); this._v(A1, n, A); this._v(B0, n, A); this._v(B0, n, A); this._v(A1, n, A); this._v(B1, n, A); }
    }
    if (roof) {
      const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const t of tris) {
        const p0 = pts[t[0]], p1 = pts[t[1]], p2 = pts[t[2]];
        // upward facing: (p1-p0) x (p2-p0) must have +y
        const cy = (p1[1] - p0[1]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[1] - p0[1]);
        const order = cy > 0 ? [p0, p1, p2] : [p0, p2, p1];
        for (const p of order) this._v([p[0], y1, p[1]], [0, 1, 0], A);
      }
    }
  }
  box(cx, cz, w, d, y0, y1, A, rot = 0, opts) {
    this.prism(rectPts(cx, cz, w, d, rot), y0, y1, A, opts);
  }
  build() {
    if (!this.pos.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos.attr());
    g.setAttribute('normal', this.nrm.attr());
    g.setAttribute('aFac', this.fac.attr());
    g.setAttribute('aFac2', this.fac2.attr());
    g.setAttribute('aTint', this.tint.attr());
    g.computeBoundingSphere();
    return g;
  }
}
const _t = new THREE.Vector3();

export function rectPts(cx, cz, w, d, rot = 0) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => [cx + x * c - z * s, cz + x * s + z * c]);
}

export function polyPts(cx, cz, r, n, rot = 0, sx = 1, sz = 1) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r * sx, cz + Math.sin(a) * r * sz]);
  }
  return pts;
}

// rounded rectangle footprint (corner radius r, `seg` segments per corner)
export function roundRectPts(cx, cz, w, d, r, seg = 4, rot = 0) {
  const hw = w / 2, hd = d / 2;
  r = Math.min(r, hw - 0.01, hd - 0.01);
  const raw = [];
  const corners = [[hw - r, hd - r, 0], [-hw + r, hd - r, Math.PI / 2], [-hw + r, -hd + r, Math.PI], [hw - r, -hd + r, Math.PI * 1.5]];
  for (const [ox, oz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (i / seg) * (Math.PI / 2);
      raw.push([ox + Math.cos(a) * r, oz + Math.sin(a) * r]);
    }
  }
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return raw.map(([x, z]) => [cx + x * cs - z * sn, cz + x * sn + z * cs]);
}

// lens / "eye" footprint: two circular arcs meeting at sharp ends along x
export function lensPts(cx, cz, w, d, n = 10, rot = 0) {
  const raw = [];
  for (let i = 0; i <= n; i++) { const t = -1 + (2 * i) / n; raw.push([t * w / 2, (d / 2) * (1 - t * t)]); }
  for (let i = n - 1; i > 0; i--) { const t = -1 + (2 * i) / n; raw.push([t * w / 2, -(d / 2) * (1 - t * t) * 0.85]); }
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return raw.map(([x, z]) => [cx + x * cs - z * sn, cz + x * sn + z * cs]);
}

// D-shaped footprint: flat back, curved front facing +z (rotated by rot)
export function dPts(cx, cz, w, d, n = 10, rot = 0) {
  const raw = [[-w / 2, -d / 2], [w / 2, -d / 2]];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI;
    raw.push([Math.cos(a) * w / 2, -d / 2 + d * 0.35 + Math.sin(a) * d * 0.65]);
  }
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return raw.map(([x, z]) => [cx + x * cs - z * sn, cz + x * sn + z * cs]);
}

export function chamferPts(cx, cz, w, d, c, rot = 0) {
  const hw = w / 2, hd = d / 2;
  const raw = [[-hw + c, -hd], [hw - c, -hd], [hw, -hd + c], [hw, hd - c], [hw - c, hd], [-hw + c, hd], [-hw, hd - c], [-hw, -hd + c]];
  const cs = Math.cos(rot), sn = Math.sin(rot);
  return raw.map(([x, z]) => [cx + x * cs - z * sn, cz + x * sn + z * cs]);
}

// Detail geometry: arbitrary primitives merged with vertex colours + aDet.
const primCache = new Map();
export const PRIM_NAMES = ['box', 'cyl6', 'cyl12', 'cyl20', 'cone12', 'dome', 'sphere', 'ico0', 'ico1', 'wedge', 'torus', 'cyl8', 'cone4', 'cone6', 'gable', 'vault', 'disc', 'ring'];
const PRIM_INDEX = new Map(PRIM_NAMES.map((n, i) => [n, i]));
function prim(name) {
  if (primCache.has(name)) return primCache.get(name);
  let g;
  switch (name) {
    case 'box': g = new THREE.BoxGeometry(1, 1, 1); break;
    case 'cyl6': g = new THREE.CylinderGeometry(0.5, 0.5, 1, 6); break;
    case 'cyl12': g = new THREE.CylinderGeometry(0.5, 0.5, 1, 12); break;
    case 'cyl20': g = new THREE.CylinderGeometry(0.5, 0.5, 1, 20); break;
    case 'cone12': g = new THREE.ConeGeometry(0.5, 1, 12); break;
    case 'dome': g = new THREE.SphereGeometry(0.5, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2); break;
    case 'sphere': g = new THREE.SphereGeometry(0.5, 12, 8); break;
    case 'ico0': g = new THREE.IcosahedronGeometry(0.5, 0); break;   // tiny bulbs / fruit
    case 'ico1': g = new THREE.IcosahedronGeometry(0.5, 1); break;   // shrubs / lamps
    case 'wedge': {
      // triangular prism (sawtooth roofs): ramp along +z
      const s = new THREE.Shape();
      s.moveTo(-0.5, 0); s.lineTo(0.5, 0); s.lineTo(0.5, 1); s.closePath();
      g = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false });
      g.translate(0, 0, -0.5);
      g.rotateY(Math.PI / 2);
      break;
    }
    case 'torus': g = new THREE.TorusGeometry(0.5, 0.06, 6, 24); break;
    case 'cyl8': g = new THREE.CylinderGeometry(0.5, 0.5, 1, 8); break;
    case 'cone4': g = new THREE.ConeGeometry(0.7071, 1, 4, 1).rotateY(Math.PI / 4); break;   // hip roof / pyramid (1x1 base)
    case 'cone6': g = new THREE.ConeGeometry(0.5, 1, 6); break;
    case 'gable': {
      // pitched roof: triangle in local yz (ridge along x), base 1x1, height 1
      const sh = new THREE.Shape();
      sh.moveTo(-0.5, 0); sh.lineTo(0.5, 0); sh.lineTo(0, 1); sh.closePath();
      g = new THREE.ExtrudeGeometry(sh, { depth: 1, bevelEnabled: false });
      g.translate(0, 0, -0.5);
      g.rotateY(Math.PI / 2);
      break;
    }
    case 'vault': {
      // half cylinder lying along x (barrel vault / quonset roof), radius 0.5
      g = new THREE.CylinderGeometry(0.5, 0.5, 1, 14, 1, false, 0, Math.PI);
      g.rotateZ(Math.PI / 2);
      break;
    }
    case 'disc': g = new THREE.CylinderGeometry(0.5, 0.5, 1, 28); break;
    case 'ring': g = new THREE.TorusGeometry(0.5, 0.035, 4, 32); break;
    default: throw new Error(name);
  }
  g = g.index ? g.toNonIndexed() : g;
  g.deleteAttribute('uv');
  primCache.set(name, g);
  return g;
}

// Concatenated primitive vertex table consumed by the emit kernels (JS and WASM).
let _tab = null;
export function primTable() {
  if (_tab) return _tab;
  const gs = PRIM_NAMES.map(prim), off = new Int32Array(gs.length + 1);
  let tot = 0;
  gs.forEach((g, i) => { off[i] = tot; tot += g.attributes.position.count; });
  off[gs.length] = tot;
  const pos = new Float32Array(tot * 3), nrm = new Float32Array(tot * 3);
  gs.forEach((g, i) => { pos.set(g.attributes.position.array, off[i] * 3); nrm.set(g.attributes.normal.array, off[i] * 3); });
  return (_tab = { n: gs.length, off, pos, nrm });
}

// Build a BufferGeometry from an expand() result (main thread, worker transfer or sync).
export function detailGeometry(r) {
  if (!r || !r.count) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(r.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(r.nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(r.col, 3));
  g.setAttribute('aDet', new THREE.BufferAttribute(r.det, 4));
  const b = r.bounds;
  g.boundingBox = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(b[6], b[7], b[8]), b[9]);
  return g;
}

export class DetailBuilder {
  constructor() {
    this.pos = new Grow(3); this.nrm = new Grow(3); this.col = new Grow(3); this.det = new Grow(4);
  }
  // color: [r,g,b] linear; det: [emissive, metal, rough, nightOnly]
  add(name, x, y, z, sx, sy, sz, color, det = [0, 0.2, 0.75, 0], rotY = 0, rotX = 0, rotZ = 0) {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rotX, rotY, rotZ)), _s.set(sx, sy, sz));
    this._emit(name, color, det);
  }
  // oriented beam between two points (exoskeleton braces, pipes, cables)
  beam(a, b, thick, color, det, name = 'box') {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    _q.setFromUnitVectors(_up.set(0, 1, 0), _d.set(dx / len, dy / len, dz / len));
    _m.compose(_p.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), _q, _s.set(thick, len, thick));
    this._emit(name, color, det);
  }
  // transform a cached primitive by _m straight into the output arrays
  _emit(name, color, det) {
    if (LEGACY) return this._emitLegacy(prim(name), color, det);
    const pi = PRIM_INDEX.get(name);
    if (pi === undefined) throw new Error(name);
    const T = primTable(), cnt = T.off[pi + 1] - T.off[pi];
    const po = this.pos.reserve(cnt); this.nrm.reserve(cnt); this.col.reserve(cnt); const dO = this.det.reserve(cnt);
    _cmd[0] = pi; _cmd[1] = color[0]; _cmd[2] = color[1]; _cmd[3] = color[2];
    _cmd[4] = det[0]; _cmd[5] = det[1]; _cmd[6] = det[2]; _cmd[7] = det[3];
    const e = _m.elements;
    for (let i = 0; i < 16; i++) _cmd[8 + i] = e[i];
    emitPrim(T, pi, _cmd, 0, this.pos.a, this.nrm.a, this.col.a, this.det.a, po / 3);
    void dO;
  }
  // original implementation (kept for the ?legacygeo A/B and the equivalence test)
  _emitLegacy(g, color, det) {
    _nm.getNormalMatrix(_m);
    const P = g.attributes.position.array, N = g.attributes.normal.array, cnt = g.attributes.position.count;
    const e = _m.elements, q = _nm.elements;
    const po = this.pos.reserve(cnt), no = this.nrm.reserve(cnt), co = this.col.reserve(cnt), dO = this.det.reserve(cnt);
    const pa = this.pos.a, na = this.nrm.a, ca = this.col.a, da = this.det.a;
    const c0 = color[0], c1 = color[1], c2 = color[2], d0 = det[0], d1 = det[1], d2 = det[2], d3 = det[3];
    for (let i = 0, j = 0; i < cnt; i++, j += 3) {
      const x = P[j], y = P[j + 1], z = P[j + 2];
      pa[po + j] = e[0] * x + e[4] * y + e[8] * z + e[12];
      pa[po + j + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      pa[po + j + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const nx = N[j], ny = N[j + 1], nz = N[j + 2];
      let ox = q[0] * nx + q[3] * ny + q[6] * nz, oy = q[1] * nx + q[4] * ny + q[7] * nz, oz = q[2] * nx + q[5] * ny + q[8] * nz;
      const l = Math.hypot(ox, oy, oz) || 1;
      na[no + j] = ox / l; na[no + j + 1] = oy / l; na[no + j + 2] = oz / l;
      ca[co + j] = c0; ca[co + j + 1] = c1; ca[co + j + 2] = c2;
      const k = dO + i * 4;
      da[k] = d0; da[k + 1] = d1; da[k + 2] = d2; da[k + 3] = d3;
    }
  }
  build() {
    if (!this.pos.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.pos.attr());
    g.setAttribute('normal', this.nrm.attr());
    g.setAttribute('color', this.col.attr());
    g.setAttribute('aDet', this.det.attr());
    if (LEGACY) g.computeBoundingSphere();
    else {
      const b = bounds(this.pos.a, this.pos.n);
      g.boundingBox = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[3], b[4], b[5]));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(b[6], b[7], b[8]), b[9]);
    }
    return g;
  }
}

// Same add()/beam() API as DetailBuilder, but only records one command per primitive
// (CMD_STRIDE doubles). The expansion into vertices happens later in expand() — on a worker,
// in WASM, or synchronously — so the main thread pays ~0.2 us per primitive instead of ~9 us.
export class DetailRecorder {
  constructor() { this.cmd = new Float64Array(CMD_STRIDE * 256); this.n = 0; }
  _emit(name, color, det) {
    const pi = PRIM_INDEX.get(name);
    if (pi === undefined) throw new Error(name);
    let o = this.n * CMD_STRIDE;
    if (o + CMD_STRIDE > this.cmd.length) { const b = new Float64Array(this.cmd.length * 2); b.set(this.cmd); this.cmd = b; }
    const c = this.cmd;
    c[o] = pi; c[o + 1] = color[0]; c[o + 2] = color[1]; c[o + 3] = color[2];
    c[o + 4] = det[0]; c[o + 5] = det[1]; c[o + 6] = det[2]; c[o + 7] = det[3];
    const e = _m.elements;
    o += 8;
    for (let i = 0; i < 16; i++) c[o + i] = e[i];
    this.n++;
  }
  // trimmed command buffer (transferable)
  finish() { const out = this.cmd.slice(0, this.n * CMD_STRIDE); return { cmds: out, n: this.n }; }
}
DetailRecorder.prototype.add = DetailBuilder.prototype.add;
DetailRecorder.prototype.beam = DetailBuilder.prototype.beam;

const _m = new THREE.Matrix4(), _nm = new THREE.Matrix3(), _p = new THREE.Vector3(), _n = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _up = new THREE.Vector3(), _d = new THREE.Vector3();
const _cmd = new Float64Array(CMD_STRIDE);

// sRGB-ish hex to linear rgb array
export function lin(hex) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}
export function linRGB(r, g, b) {
  return [Math.pow(r, 2.2), Math.pow(g, 2.2), Math.pow(b, 2.2)];
}

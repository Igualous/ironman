// ---------------------------------------------------------------------------
// Procedural NPC models for the urban occurrences (civilians + criminals).
//
// One articulated rig per pooled actor (head / torso / 2 arms x 2 segments /
// 2 legs x 2 segments, 11 meshes) whose GEOMETRY comes from shared per-variant
// caches: body, head, arm and leg parts are baked once per look (vertex colours,
// one shared material + one shared procedural fabric normal map) and reused by
// every actor wearing it, so memory is bounded by the number of distinct looks
// (capped), not by the crowd size. Beyond ~40 m a simplified (fewer segments, no
// facial/finger detail) variant of each part is swapped in (lodRig).
// Faces -Z, feet at y = 0 (the actor's rig is lifted by the caller).
//
// Modelling: bodies, limbs, skulls, clothing layers and hair are LOFTS (elliptical
// ring profiles with per-ring colour), not cylinders: torso with rib cage / waist /
// pelvis / glutes / neck, tapered biceps-forearm-thigh-calf with joint balls, skull
// with jaw, brow, nose, lips, ears and eyes in relief, hands with a finger block and
// thumb, shaped shoes/boots, clothing that stands off the body (collars, wide
// sleeves, hems, pockets, belts) and fictional logos (Orbito ring, Zap bolt, Vanta
// triangle, Kestrel bars ...).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { releaseAfterUpload } from '../../../gpuFree.js';

// ---- joint layout (metres, feet at 0) -----------------------------------------
export const J = { hip: 0.94, thigh: 0.45, shin: 0.47, waist: 0.98, shoulder: 1.40, neck: 1.50, upper: 0.29, fore: 0.27 };

// ---- shared primitives --------------------------------------------------------
const SPH = new THREE.SphereGeometry(1, 10, 7);
const SPH_LO = new THREE.SphereGeometry(1, 6, 4);
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 12);
const CYL_OPEN = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
const TRI = new THREE.CylinderGeometry(1, 1, 1, 3);
const _cone = new Map();
const cone = (rt, rb) => { const k = rt + ':' + rb; if (!_cone.has(k)) _cone.set(k, new THREE.CylinderGeometry(rt, rb, 1, 10)); return _cone.get(k); };

const STAT = { bytes: 0, verts: 0, geos: 0 };
globalThis.__NPC_STAT = STAT;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _t = new THREE.Vector3(), _c = new THREE.Color(), _c2 = new THREE.Color();
const mixHex = (a, b, k) => _c.set(a).lerp(_c2.set(b), k).getHex();
const mulHex = (a, k) => _c.set(a).multiplyScalar(k).getHex();
const smooth01 = (t) => t * t * (3 - 2 * t);

// ring: [y, rx, rz, cx, cz, colour?]  -> function sampling a profile (linear in y, smoothed)
export function profileOf(pts) {
  return (y) => {
    if (y <= pts[0][0]) return pts[0];
    for (let i = 1; i < pts.length; i++) if (y <= pts[i][0]) { const a = pts[i - 1], b = pts[i], t = smooth01((y - a[0]) / (b[0] - a[0])); return [y, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, a[4] + (b[4] - a[4]) * t]; }
    return pts[pts.length - 1];
  };
}

class Acc {
  constructor(lo = false) { this.g = []; this.lo = lo; }
  // geo, colour, position, scale (radii / extents), euler
  add(geo, color, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
    const g = geo.clone();
    g.deleteAttribute('uv');
    _e.set(rx, ry, rz); _q.setFromEuler(_e);
    _m.compose(_t.set(x, y, z), _q, _s.set(sx, sy, sz));
    g.applyMatrix4(_m);
    this.col(g, color);
    this.g.push(g);
    return this;
  }
  col(g, color) {
    _c.set(color);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  }
  ell(color, x, y, z, rx, ry, rz, ax = 0, ay = 0, az = 0) { return this.add(this.lo ? SPH_LO : SPH, color, x, y, z, rx, ry, rz, ax, ay, az); }
  box(color, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) { return this.add(BOX, color, x, y, z, w, h, d, rx, ry, rz); }
  // tapered limb segment from (x,y,z) hanging down `len`
  seg(color, x, y, z, r0, r1, len) { return this.add(cone(1, r1 / r0), color, x, y - len / 2, z, r0, len, r0); }
  /** elliptical loft along y. rings [[y,rx,rz,cx,cz,colour?]...]; opt: cap (close both ends), seg, ox/oy/oz offset */
  loft(color, rings, o = {}) {
    const seg = o.seg ?? (this.lo ? 7 : 13), nr = rings.length, pos = [], col = [], idx = [];
    const ox = o.ox || 0, oy = o.oy || 0, oz = o.oz || 0;
    for (let i = 0; i < nr; i++) {
      const [y, rx, rz, cx = 0, cz = 0, c] = rings[i];
      _c.set(c ?? color);
      for (let j = 0; j < seg; j++) { const a = (j / seg) * Math.PI * 2; pos.push(ox + cx + Math.cos(a) * rx, oy + y, oz + cz + Math.sin(a) * rz); col.push(_c.r, _c.g, _c.b); }
    }
    const tri = [];
    for (let i = 0; i < nr - 1; i++) for (let j = 0; j < seg; j++) {
      const a = i * seg + j, b = i * seg + (j + 1) % seg, c = (i + 1) * seg + j, d = (i + 1) * seg + (j + 1) % seg;
      tri.push(a, c, b, b, c, d);
    }
    const capv = [];
    if (o.cap) for (const end of [0, 1]) {
      const r = rings[end ? nr - 1 : 0], k = end ? nr - 1 : 0; _c.set(r[5] ?? color);
      const ci = pos.length / 3; pos.push(ox + (r[3] || 0), oy + r[0] + (end ? 1 : -1) * (o.capBulge ?? 0.004), oz + (r[4] || 0)); col.push(_c.r, _c.g, _c.b);
      for (let j = 0; j < seg; j++) tri.push(ci, k * seg + j, k * seg + (j + 1) % seg);
      capv.push(ci);
    }
    // outward winding: test the first wall triangle against its radial direction
    const P = (i) => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    const p0 = P(tri[0]), p1 = P(tri[1]), p2 = P(tri[2]);
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
    const r0 = rings[0], rx0 = p0[0] - (ox + (r0[3] || 0)), rz0 = p0[2] - (oz + (r0[4] || 0));
    if (nx * rx0 + nz * rz0 < 0) for (let i = 0; i < tri.length; i += 3) { const t = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = t; }
    const ascending = rings[nr - 1][0] >= rings[0][0];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(tri);
    g.computeVertexNormals();
    if (o.cap) {   // cap fans took the wall-aligned winding; make sure they face along the axis
      const nrm = g.attributes.normal;
      for (let e = 0; e < capv.length; e++) { const want = (e === 1) === ascending ? 1 : -1; if (nrm.getY(capv[e]) * want < 0) { for (let i = 0; i < tri.length; i += 3) if (tri[i] === capv[e]) { const t = tri[i + 1]; tri[i + 1] = tri[i + 2]; tri[i + 2] = t; } g.setIndex(tri); g.computeVertexNormals(); break; } }
    }
    this.g.push(g);
    return this;
  }
  /** clothing layer standing off a body profile: y0..y1 with `grow(y, t)` metres; hem flare handled by grow */
  layer(color, prof, y0, y1, grow, steps = 7, o = {}) {
    const rings = [], sc = o.sc ?? 1;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, y = y0 + (y1 - y0) * t, p = prof(y), g = typeof grow === 'function' ? grow(y, t) : grow;
      rings.push([y, (p[1] + g) * sc, (p[2] + g) * sc, p[3], p[4] - (o.fwd || 0), o.colorAt ? o.colorAt(y, t) : undefined]);
    }
    return this.loft(color, rings, o);
  }
  done(dy = 0) {
    const m = mergeGeometries(this.g);
    for (const g of this.g) g.dispose();
    if (dy) m.translate(0, dy, 0);
    // planar (dominant normal axis) UVs: only drives the shared fabric normal map, ~25 cm tiles
    const P = m.attributes.position, N = m.attributes.normal, uv = new Float32Array(P.count * 2);
    for (let i = 0; i < P.count; i++) {
      const ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i));
      let u, v;
      if (ax >= ay && ax >= az) { u = P.getZ(i); v = P.getY(i); } else if (az >= ay) { u = P.getX(i); v = P.getY(i); } else { u = P.getX(i); v = P.getZ(i); }
      uv[i * 2] = u * 4; uv[i * 2 + 1] = v * 4;
    }
    m.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    m.computeBoundingSphere(); m.computeBoundingBox();
    m.userData.shared = true;
    for (const k in m.attributes) STAT.bytes += m.attributes[k].array.byteLength;
    if (m.index) STAT.bytes += m.index.array.byteLength;
    STAT.verts += m.attributes.position.count; STAT.geos++;
    return releaseAfterUpload(m);
  }
}

// ---- fictional marks (original, no real brands): flat emblems on a surface facing -z (dir=-1) or +z -----
// kinds: orbito (ring + dot), zap (bolt), vanta (triangle), kestrel (three bars), nova (diamond star), wolf-eye (slit)
export const LOGOS = ['orbito', 'zap', 'vanta', 'kestrel', 'nova'];
function logo(a, kind, x, y, z, s, c1, c2, dir = -1, rz = 0) {
  const d = 0.006 * dir;
  switch (kind) {
    case 'orbito': a.add(CYL, c1, x, y, z, s, 0.006, s, Math.PI / 2, 0, 0); a.add(CYL, c2, x, y, z + d * 0.6, s * 0.62, 0.006, s * 0.62, Math.PI / 2, 0, 0); a.add(CYL, c1, x + s * 0.1, y + s * 0.1, z + d * 1.2, s * 0.26, 0.006, s * 0.26, Math.PI / 2, 0, 0); break;
    case 'zap': a.box(c1, x + s * 0.12, y + s * 0.45, z, s * 0.34, s * 0.9, 0.006, 0, 0, 0.35 + rz); a.box(c1, x - s * 0.12, y - s * 0.45, z, s * 0.34, s * 0.9, 0.006, 0, 0, 0.35 + rz); a.box(c1, x, y, z, s * 0.8, s * 0.26, 0.006, 0, 0, 0.35 + rz); break;
    case 'vanta': a.add(TRI, c1, x, y, z, s, 0.006, s, Math.PI / 2, 0, Math.PI); a.add(TRI, c2, x, y - s * 0.12, z + d * 0.6, s * 0.5, 0.006, s * 0.5, Math.PI / 2, 0, Math.PI); break;
    case 'kestrel': for (let i = -1; i <= 1; i++) a.box(i === 0 ? c1 : c2, x + i * s * 0.5, y, z, s * 0.28, s * (1.5 - Math.abs(i) * 0.5), 0.006); break;
    case 'nova': a.box(c1, x, y, z, s * 1.4, s * 0.32, 0.006, 0, 0, rz); a.box(c1, x, y, z, s * 0.32, s * 1.4, 0.006, 0, 0, rz); a.box(c2, x, y, z + d * 0.6, s * 0.7, s * 0.7, 0.006, 0, 0, Math.PI / 4 + rz); break;
    default: break;
  }
}

// ---- palettes -----------------------------------------------------------------
export const SKIN = [0xf1cfae, 0xe0ac86, 0xc98e63, 0xa8704a, 0x8a5a3a, 0x6b4128, 0x4b2e1e];
const HAIR = [0x1a1512, 0x2b1d14, 0x4a3020, 0x6e4a2a, 0x8f6a3a, 0xb89458, 0x9a2f1e, 0x6f6f72, 0xd8d6d0, 0x0e0e12];
const SHIRT = [0xe8e4da, 0x3b6fa8, 0xc9a23e, 0x8a4a5e, 0x4a8a62, 0x6a5aa8, 0xd0d6dc, 0xb5483a, 0x2f8f9c, 0xd88f3a, 0x7d8a96, 0xf0c7d0, 0x2b2f3a];
const JEANS = [0x2d4a78, 0x3a5a8c, 0x1f2f4c, 0x4a4a52, 0x2a2a2e, 0x6a5a48, 0x8a8478];
const SHOES = [0x1a1512, 0x3a2a20, 0xe6e4de, 0x24304a, 0x6a2a2a];
const JACKET = [0x3a2f26, 0x1f3a30, 0x4a3328, 0x2c3340, 0x6a2a2a, 0x7a6a50, 0x26262a, 0x5a4a6a];
const hexOf = (n) => n;
// face / build variation + marks, rolled last so earlier rolls (colours, styles) keep their values
function faceRoll(S, r) {
  const civ = S.k.startsWith('civ'), old = S.role === 'elder';
  S.skin = mixHex(S.skin, r() < 0.5 ? 0xffffff : 0x000000, r() * 0.07);                 // tone jitter
  S.fw = 0.93 + r() * 0.16; S.jaw = (S.female ? 0.82 : 0.95) + r() * 0.24; S.fl = 0.95 + r() * 0.1;  // face width / jaw / length
  S.nose = 0.85 + r() * 0.38; S.brow = 0.8 + r() * 0.6; S.eyeC = [0x2a1d14, 0x3a2a18, 0x2a4a6a, 0x3a5a3a, 0x1a1a1a][Math.floor(r() * 5)];
  S.lip = mixHex(S.skin, S.female ? 0xb03a4a : 0x9a4a44, S.female ? 0.55 : 0.4);
  S.ft = (old ? 1.1 : 0.9) + r() * 0.2 + (S.role === 'armored' ? 0.05 : 0); S.stub = !S.female && r() < 0.3;
  S.arm = 0.92 + r() * 0.2;                                                             // limb muscle / fat
  S.logo = null;
  const lk = LOGOS[Math.floor(r() * LOGOS.length)], c1 = [0xf2f2ee, 0x1c1c20, 0xe8c040, 0xd84a3a, 0x3a8ad8][Math.floor(r() * 5)], c2 = mixHex(c1, 0x808080, 0.55);
  if (civ && ['casual', 'teen', 'hoodie', 'tourist', 'jacket'].includes(S.role) && !S.hawaii && r() < 0.65) S.logo = { k: lk, c1, c2 };
  if (civ && S.role === 'apron') S.logo = { k: 'orbito', c1: 0xf2f2ee, c2: 0x3a5a4a };
  if (S.hat != null && r() < 0.6) S.hatLogo = { k: lk, c1: 0xf2f2ee, c2: 0x303030 };
  if (S.role === 'gang') S.logo = { k: 'vanta', c1: 0xf2f2ee, c2: mulHex(S.gang, 0.6) };
  if (S.role === 'security') S.logo = { k: 'kestrel', c1: 0xc8c8cc, c2: 0x808088 };
  if (S.role === 'merc') S.logo = { k: 'nova', c1: 0xc9c9b8, c2: 0x3a3f36 };
  if (S.role === 'tech') S.logo = { k: 'zap', c1: S.visor ?? 0x52d8ff, c2: 0x1f2329 };
  if (S.role === 'armored') S.logo = { k: 'vanta', c1: S.visor ?? 0xff5a3c, c2: 0x15161a };
  if (S.role === 'robber') S.logo = null;
  return S;
}
const pick = (a, r) => a[Math.floor(r() * a.length) % a.length];

// ---- seeded rng ---------------------------------------------------------------
export function rngOf(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

// =============================================================================
// spec rolling
// =============================================================================
const CIV_STYLES = {
  // weights per styled role (default roll: 'any')
  any: [['casual', 3], ['jacket', 2], ['hoodie', 1.4], ['dress', 1.6], ['skirt', 1.2], ['suit', 1.4], ['elder', 1], ['teen', 0.8], ['tourist', 1], ['labcoat', 0.5], ['hivis', 0.6], ['apron', 0.4]],
  worker: [['hivis', 5], ['labcoat', 1], ['casual', 1]],
  office: [['suit', 4], ['skirt', 2], ['dress', 1.5], ['jacket', 1]],
  shop: [['apron', 5], ['casual', 1]],
  tech: [['labcoat', 4], ['casual', 1.5], ['suit', 1]],
  victim: [['casual', 2], ['jacket', 1.5], ['hoodie', 1], ['dress', 1.5], ['elder', 1], ['tourist', 1], ['teen', 0.7], ['skirt', 1]],
};
function wpick(list, r) { let t = 0; for (const [, w] of list) t += w; let x = r() * t; for (const [k, w] of list) { x -= w; if (x <= 0) return k; } return list[0][0]; }

export function rollCivilian(r, style = 'any') {
  const kind = wpick(CIV_STYLES[style] || CIV_STYLES.any, r);
  const female = ['dress', 'skirt'].includes(kind) || (kind !== 'hivis' && kind !== 'suit' && r() < 0.42);
  const elder = kind === 'elder', teen = kind === 'teen';
  const S = {
    k: 'civ:' + kind, role: kind, female,
    hs: (teen ? 0.86 : elder ? 0.95 : 1) * (female ? 0.94 : 1) * (0.93 + r() * 0.14), bw: 0.86 + r() * 0.34, // height / build
    skin: pick(SKIN, r), hair: elder ? pick([0xd8d6d0, 0x6f6f72, 0xb8b8b8], r) : pick(HAIR, r),
    hairStyle: female ? pick(['long', 'bun', 'pony', 'bob', 'curly', 'long', 'short'], r) : elder ? pick(['bald', 'short', 'short'], r) : pick(['short', 'short', 'buzz', 'curly', 'bald', 'afro', 'mohawk', 'side'], r),
    top: pick(SHIRT, r), top2: pick(SHIRT, r), bot: pick(JEANS, r), shoe: pick(SHOES, r), jacket: pick(JACKET, r),
    acc: [], stoop: elder ? 0.16 : 0, cane: elder && r() < 0.6,
  };
  if (kind === 'hivis') { S.top = pick([0xe7e7e0, 0x9aa4ad, 0x4a5a6a], r); S.vest = pick([0xff8a1c, 0xd8e82a], r); S.hat = pick([0xf2c230, 0xf2f2f0, 0xe5632a], r); S.hairStyle = 'short'; S.bot = pick([0x3a4252, 0x4a4a42], r); S.acc.push('gloves'); }
  if (kind === 'apron') { S.apron = pick([0xd8d2c4, 0x3a5a4a, 0x6a2a3a, 0x2a2e3a], r); }
  if (kind === 'labcoat') { S.coat = 0xeceef0; S.acc.push(r() < 0.6 ? 'glasses' : 'badge'); }
  if (kind === 'suit') { S.jacket = pick([0x23262d, 0x3a3f4a, 0x2a3a52, 0x4a3a30], r); S.tie = pick([0xa8302c, 0x2b4a8a, 0x2f2f33, 0x2d7a5a], r); S.bot = S.jacket; S.shoe = 0x15110e; if (!female && r() < 0.35) S.acc.push('briefcase'); }
  if (kind === 'tourist') { S.acc.push('backpack'); if (r() < 0.7) S.hat = pick([0xe8dcb0, 0x3a6a9a, 0xc0463a], r); S.bot = pick([0xb5a888, 0x8a8478, 0x4a5a6a], r); S.hawaii = r() < 0.45; if (S.hawaii) S.top = pick([0x2fa0a8, 0xe0603a, 0x3aa86a], r); S.acc.push('shades'); }
  if (kind === 'hoodie' || kind === 'teen') { S.hood = pick([0x4a4a52, 0x7a2a2a, 0x2a4a6a, 0x2a2a2e, 0x6a5a2a], r); if (r() < 0.5) S.acc.push('backpack'); if (r() < 0.4) S.acc.push('phones'); }
  if (kind === 'casual' || kind === 'jacket') { if (r() < 0.25) S.acc.push('glasses'); else if (r() < 0.2) S.acc.push('bag'); else if (r() < 0.14) S.hat = pick([0x2a3a5a, 0x7a2a2a, 0x2a2a2e], r); }
  if (female && kind !== 'hivis') { if (r() < 0.35) S.acc.push('bag'); if (r() < 0.2) S.acc.push('scarf'); S.dress = pick([0x8a2a4a, 0x2a4a8a, 0x2a7a5a, 0x7a4a9a, 0xd0a030, 0xe0e0e0, 0x1c1f28], r); S.skirt = pick([0x2b2f3a, 0x8a4a5e, 0x6a5a48, 0x3a5a8c, 0xb5483a], r); }
  if (!female && kind !== 'hivis' && r() < 0.22 && S.hairStyle !== 'bald') S.acc.push('beard');
  if (elder && r() < 0.5) S.acc.push('glasses');
  return faceRoll(S, r);
}

// criminals. gang: colours of the gang; leader: bigger, coat + chain
const THUG_W = [['common', 3], ['robber', 2.5], ['merc', 2.5], ['specialist', 1], ['tech', 1], ['security', 1]];
export function rollThug(r, kind = null, { tint = null, leader = false } = {}) {
  kind = kind || (tint != null ? 'gang' : leader ? 'armored' : wpick(THUG_W, r));
  const ROLE = { police: 'security', police2: 'security', swat: 'tech', soldier: 'merc', shield: 'merc' };   // wanted-system looks reuse a body template
  const S = {
    k: 'thug:' + kind, role: ROLE[kind] || kind, female: kind !== 'armored' && kind !== 'tech' && r() < 0.14,
    hs: (0.95 + r() * 0.12) * (kind === 'armored' ? 1.08 : kind === 'specialist' ? 1.0 : 1), bw: (kind === 'armored' ? 1.28 : kind === 'specialist' ? 0.9 : kind === 'merc' ? 1.1 : 0.95) + r() * 0.12,
    skin: pick(SKIN, r), hair: pick(HAIR, r), hairStyle: pick(['short', 'buzz', 'bald', 'side', 'mohawk', 'curly'], r),
    top: pick([0x2a2a2e, 0x3a3a40, 0x4a4036, 0x5a2a2a, 0x2a3a4a], r), bot: pick([0x2a2a2e, 0x35353c, 0x3a4252, 0x4a4036], r), shoe: 0x15110e, jacket: pick(JACKET, r), acc: [], gun: 'pistol', leader, stoop: 0,
  };
  if (S.female) S.hairStyle = pick(['pony', 'bun', 'short', 'long'], r);
  switch (kind) {
    case 'common': S.acc.push(pick(['scar', 'beard', 'none', 'glasses'], r)); if (r() < 0.4) S.hat = pick([0x2a2a2e, 0x7a2a2a, 0x2a3a5a], r); S.gun = r() < 0.3 ? 'smg' : 'pistol'; break;
    case 'robber': S.mask = pick(['balaclava', 'bandana', 'skull'], r); S.beanie = pick([0x1a1a1c, 0x2a2a30, 0x4a1a1a], r); S.acc.push('duffel'); S.top = pick([0x1c1c20, 0x2a2e36], r); S.gun = r() < 0.4 ? 'shotgun' : 'pistol'; break;
    case 'merc': S.helmet = pick([0x4a5240, 0x3a3f4a, 0x5a5a4a], r); S.vest = pick([0x3a3f36, 0x2a2a2e, 0x4a4a3a], r); S.top = pick([0x55583e, 0x3a3f36], r); S.bot = pick([0x4a4a3a, 0x3a3f36], r); S.shoe = 0x24201a; S.acc.push('pouches'); S.gun = 'rifle'; S.shoe = 0x201c18; S.acc.push('gloves'); break;
    case 'gang': S.gang = tint ?? 0xcc3333; S.top = S.gang; S.jacket = S.gang; S.acc.push(r() < 0.5 ? 'bandana' : 'chain'); if (r() < 0.5) S.hat = new THREE.Color(S.gang).multiplyScalar(0.6).getHex(); S.bot = pick([0x1c1c20, 0x2d4a78, 0x2a2a2e], r); S.gun = r() < 0.5 ? 'smg' : 'pistol'; break;
    case 'security': S.jacket = 0x15161a; S.top = 0xdcdcd6; S.bot = 0x15161a; S.tie = 0x1a1a1e; S.acc.push('shades', 'earpiece'); S.hairStyle = pick(['buzz', 'short', 'bald'], r); S.bw = 1.12 + r() * 0.1; S.gun = 'pistol'; break;
    case 'tech': S.helmet = 0x2b3038; S.visor = pick([0x52d8ff, 0xff5a3c, 0x7dff9a], r); S.top = 0x1f2329; S.vest = 0x2f3640; S.bot = 0x1f2329; S.shoe = 0x15161a; S.plates = 0x3a424c; S.acc.push('pack'); S.gun = 'rifle'; S.bw = 1.12; break;
    case 'armored': S.helmet = pick([0x3a2a2e, 0x2a3036, 0x4a4036], r); S.visor = pick([0xff5a3c, 0xffb02a], r); S.vest = pick([0x4a2a30, 0x2e343c, 0x3a3a2e], r); S.plates = pick([0x5a3a40, 0x4a5058, 0x6a5a3a], r); S.top = 0x24262b; S.bot = 0x24262b; S.shoe = 0x15161a; S.gun = 'heavy'; S.acc.push('pauldrons'); break;
    case 'police': case 'police2': S.jacket = pick([0x1d2a44, 0x22304e], r); S.top = 0xdfe6ee; S.bot = 0x18233a; S.tie = 0x10151f; S.hat = 0x16203a; S.hairStyle = 'short'; S.female = r() < 0.2; S.acc.push('badge', 'gloves'); S.gun = kind === 'police2' ? 'rifle' : 'pistol'; S.bw = 1.02 + r() * 0.1; S.logo = null; break;
    case 'swat': S.helmet = 0x1c1f24; S.visor = 0x6ab8ff; S.vest = 0x20242b; S.plates = 0x2a2f37; S.top = 0x17191d; S.bot = 0x1a1c20; S.shoe = 0x0f1012; S.acc.push('pack', 'gloves'); S.gun = 'rifle'; S.bw = 1.18 + r() * 0.08; S.female = false; break;
    case 'soldier': S.helmet = pick([0x4a5538, 0x555a3c], r); S.vest = pick([0x4a5236, 0x5a5a40], r); S.top = pick([0x5a6340, 0x4f5a3a], r); S.bot = S.top; S.shoe = 0x2a2418; S.acc.push('pouches', 'gloves'); S.gun = 'rifle'; S.bw = 1.12 + r() * 0.08; S.female = r() < 0.12; S.logo = null; break;
    case 'shield': S.vest = 0x16181c; S.plates = 0x22262c; S.top = 0x0f1013; S.bot = 0x0f1013; S.jacket = 0x0f1013; S.shoe = 0x0a0a0c; S.hairStyle = pick(['short', 'buzz', 'side'], r); S.acc.push('shades', 'earpiece', 'gloves'); S.gun = r() < 0.5 ? 'rifle' : 'pistol'; S.bw = 1.08 + r() * 0.1; S.logo = null; break;
    case 'specialist': S.top = pick([0x1c1c22, 0x3a1a1a], r); S.bot = pick([0x1c1c22, 0x2a2a30], r); S.sash = pick([0xc03a2a, 0x2a6aa0, 0xd8b040], r); S.acc.push('wraps', 'headband'); S.gun = 'baton'; S.mask = r() < 0.35 ? 'lowerface' : null; break;
    default: break;
  }
  if (leader && kind !== 'armored') { S.coat = new THREE.Color(S.gang ?? S.jacket).multiplyScalar(0.7).getHex(); S.acc.push('chain'); S.bw += 0.1; }
  const F = faceRoll(S, r);
  if (kind === 'police' || kind === 'police2' || kind === 'swat' || kind === 'soldier' || kind === 'shield') F.logo = null;   // wanted looks borrow a body template, not its company logo
  return F;
}

// finite look pools: a handful of seeded looks per style, so geometry caches stay small and limbs always match bodies
const POOL = new Map();
const hash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; };
export function lookOf(kind, style, { tint = null, leader = false, n = null } = {}) {
  const pool = kind === 'civ' ? (style === 'any' ? 26 : 12) : 6;
  const i = n ?? Math.floor(Math.random() * pool);
  const key = `${kind}:${style}:${tint}:${leader}:${i}`;
  let S = POOL.get(key);
  if (!S) { const r = rngOf(hash(key)); S = kind === 'civ' ? rollCivilian(r, style) : rollThug(r, style, { tint, leader }); POOL.set(key, S); }
  return S;
}


// =============================================================================
// geometry bakers  (all in metres, feet at 0; arms/legs hang from their joint)
// =============================================================================
const armSc = (S) => Math.pow(S.bw, 0.7) * (S.arm || 1);

/** torso profile: pelvis/glutes -> waist -> rib cage -> shoulders -> neck. [y, rx, rz, cx, cz]; -z is the front */
function torsoProf(S) {
  const f = S.female, bw = S.bw, ft = S.ft || 1, k = 0.88 + 0.12 * bw;
  const W = (v) => v * bw, D = (v) => v * k;
  const el = S.stoop ? -0.012 : 0;
  const pts = f ? [
    [0.80, W(0.150), D(0.100), 0, 0.018], [0.89, W(0.178), D(0.118), 0, 0.022], [0.96, W(0.170), D(0.112), 0, 0.012], [1.04, W(0.126), D(0.092 * ft), 0, -0.004 - (ft - 1) * 0.03],
    [1.13, W(0.137), D(0.100), 0, -0.006], [1.22, W(0.152), D(0.114), 0, -0.020 + el], [1.29, W(0.160), D(0.114), 0, -0.012], [1.36, W(0.160), D(0.094), 0, 0.0],
    [1.42, W(0.100), D(0.07), 0, 0.0], [1.47, 0.050, 0.050, 0, 0.004], [1.55, 0.046, 0.048, 0, -0.006],
  ] : [
    [0.80, W(0.152), D(0.100), 0, 0.016], [0.89, W(0.172), D(0.114), 0, 0.020], [0.96, W(0.172), D(0.116), 0, 0.010], [1.04, W(0.152), D(0.098 * ft), 0, -0.004 - (ft - 1) * 0.07],
    [1.13, W(0.156), D(0.104 * (0.96 + ft * 0.04)), 0, -0.006 - (ft - 1) * 0.04], [1.22, W(0.180), D(0.120), 0, -0.012 + el], [1.31, W(0.194), D(0.117), 0, -0.006], [1.38, W(0.180), D(0.098), 0, 0.004],
    [1.43, W(0.108), D(0.076), 0, 0.004], [1.47, 0.060, 0.060, 0, 0.006], [1.55, 0.054, 0.056, 0, -0.006],
  ];
  return profileOf(pts);
}
const shoulderX = (S) => (S.female ? 0.168 : 0.2) * S.bw + (S.role === 'armored' ? 0.03 : S.role === 'merc' || S.role === 'tech' ? 0.012 : 0);

function bodyGeo(S, lo) {
  const a = new Acc(lo), f = S.female, bw = S.bw, sk = S.skin, ft = S.ft || 1;
  const prof = torsoProf(S), shirt = S.top;
  const trousers = S.role === 'suit' ? S.jacket : S.bot, belt = ['merc', 'tech', 'armored'].includes(S.role) ? 0x24262a : 0x2a2018;
  const skirty = S.role === 'skirt' || S.role === 'dress';
  // base body: trousers (pelvis, glutes) -> shirt -> neck skin
  const ys = [0.80, 0.86, 0.92, 0.98, 1.0, 1.0, 1.06, 1.14, 1.22, 1.30, 1.37, 1.42, 1.44, 1.44, 1.50, 1.55], rings = [];
  for (const y of ys) { const p = prof(y); rings.push([y, p[1], p[2], p[3], p[4], y < 1.0 ? (skirty ? shirt : trousers) : y <= 1.44 && !(y === 1.44 && rings.length && rings[rings.length - 1][0] === 1.44) ? shirt : sk]); }
  rings[rings.length - 4][5] = shirt; rings[rings.length - 3][5] = shirt; rings[rings.length - 2][5] = sk; rings[rings.length - 1][5] = sk;
  a.loft(shirt, rings, { cap: true, capBulge: 0 });
  // belt + buckle (every pants look)
  if (!skirty && !['dress', 'apron'].includes(S.role)) {
    a.layer(belt, prof, 0.965, 1.005, 0.007, 1);
    a.box(0x9a9a9a, 0, 0.985, prof(0.985)[4] - prof(0.985)[2] - 0.009, 0.03, 0.026, 0.01);
  }
  // collar baseline: crew neck band for tee/shirts
  const needCollar = !['suit', 'security', 'jacket', 'hoodie', 'labcoat', 'merc', 'tech', 'armored', 'specialist', 'gang', 'hivis'].includes(S.role);
  if (needCollar) {
    a.loft(shirt, [[1.425, prof(1.425)[1] * 0.62, prof(1.425)[2] * 0.62, 0, 0.002], [1.448, 0.063, 0.065, 0, 0.002], [1.472, 0.060, 0.062, 0, 0.004]]);
    if (S.hawaii || S.role === 'elder') { a.box(shirt, -0.045, 1.405, -0.086 * (0.9 + 0.1 * bw), 0.06, 0.07, 0.012, 0.1, 0, 0.5); a.box(shirt, 0.045, 1.405, -0.086 * (0.9 + 0.1 * bw), 0.06, 0.07, 0.012, 0.1, 0, -0.5); }
  }
  const fz = (y) => prof(y)[4] - prof(y)[2];       // z of the front surface (negative)
  const bz = (y) => prof(y)[4] + prof(y)[2];       // back surface
  const over = (col, hem, g0 = 0.014, flare = 0.014, top = 1.41) => {   // jacket / vest layer standing off the body
    a.layer(col, prof, hem, top, (y, t) => g0 + (1 - t) * flare, lo ? 4 : 8);
    a.layer(mulHex(col, 0.82), prof, hem - 0.002, hem + 0.032, (y, t) => g0 + flare + 0.006 - t * 0.004, 1);   // hem band
  };
  const pocket = (col, x, y, w, h, tilt = 0, side = -1, fwd = 0.012) => a.box(col, x, y, (side < 0 ? fz(y) : bz(y)) + side * fwd, w, h, 0.016, 0, 0, tilt);
  switch (S.role) {
    case 'jacket':
      over(S.jacket, 0.84, 0.016, 0.018);
      a.loft(S.jacket, [[1.40, 0.085, 0.085, 0, 0.004], [1.445, 0.082, 0.082, 0, 0.004], [1.485, 0.068, 0.070, 0, 0.006]]);                   // standing collar
      a.box(0x1a1a1e, 0, 1.1, fz(1.1) - 0.02, 0.012, 0.52, 0.01);                                                                       // zip
      pocket(mulHex(S.jacket, 0.78), -0.11 * bw, 0.97, 0.09, 0.012, 0.0); pocket(mulHex(S.jacket, 0.78), 0.11 * bw, 0.97, 0.09, 0.012, 0.0);
      if (S.logo) logo(a, S.logo.k, 0.07 * bw, 1.25, fz(1.25) - 0.016, 0.024, S.logo.c1, S.logo.c2);
      break;
    case 'hoodie':
      over(S.hood, 0.84, 0.02, 0.022);
      a.ell(S.hood, 0, 1.455, 0.05, 0.115, 0.075, 0.1); a.ell(mulHex(S.hood, 0.7), 0, 1.45, 0.045, 0.09, 0.05, 0.08);               // hood bunched at the nape
      a.box(mulHex(S.hood, 0.86), 0, 0.99, fz(0.99) - 0.03, 0.22 * bw, 0.1, 0.02);                                                      // kangaroo pocket
      a.box(0xe8e8e0, -0.03, 1.32, fz(1.32) - 0.03, 0.008, 0.12, 0.008); a.box(0xe8e8e0, 0.03, 1.32, fz(1.32) - 0.03, 0.008, 0.12, 0.008);  // drawstrings
      if (S.logo) logo(a, S.logo.k, 0, 1.2, fz(1.2) - 0.03, 0.04, S.logo.c1, S.logo.c2);
      break;
    case 'suit': case 'security': {
      over(S.jacket, 0.80, 0.014, 0.012);
      a.loft(0xf0f0ea, [[1.405, 0.07, 0.072, 0, 0.002], [1.45, 0.062, 0.064, 0, 0.003], [1.48, 0.058, 0.06, 0, 0.004]]);                    // shirt collar
      a.box(S.jacket, -0.062, 1.36, fz(1.36) - 0.012, 0.075, 0.13, 0.014, 0, 0, 0.42); a.box(S.jacket, 0.062, 1.36, fz(1.36) - 0.012, 0.075, 0.13, 0.014, 0, 0, -0.42);   // lapels
      a.box(0xf0f0ea, 0, 1.28, fz(1.28) - 0.013, 0.045, 0.2, 0.01);                                                                    // shirt V
      a.box(S.tie, 0, 1.2, fz(1.2) - 0.018, 0.034, 0.3, 0.012); a.box(S.tie, 0, 1.38, fz(1.38) - 0.016, 0.044, 0.04, 0.02);              // tie + knot
      pocket(mulHex(S.jacket, 0.8), -0.11 * bw, 0.93, 0.09, 0.02, 0.05); pocket(mulHex(S.jacket, 0.8), 0.11 * bw, 0.93, 0.09, 0.02, -0.05);
      a.box(0xf4f4f0, -0.11 * bw, 1.21, fz(1.21) - 0.016, 0.04, 0.03, 0.008);                                                          // breast hanky
      if (S.role === 'security' && S.logo) { logo(a, S.logo.k, 0.0, 1.22, bz(1.22) + 0.02, 0.05, S.logo.c1, S.logo.c2, 1); logo(a, S.logo.k, 0.1 * bw, 1.26, fz(1.26) - 0.018, 0.016, S.logo.c1, S.logo.c2); }
      break;
    }
    case 'hivis':
      a.layer(S.vest, prof, 0.90, 1.40, (y, t) => 0.012 + (1 - t) * 0.008, lo ? 4 : 7);
      for (const y of [1.14, 1.3]) a.layer(0xf4f4ee, prof, y - 0.016, y + 0.016, 0.0185, 1);                                           // reflective bands
      a.layer(0xf4f4ee, prof, 0.93, 0.96, 0.021, 1);
      a.box(0x3a3a3e, 0, 1.0, bz(1.0) + 0.04, 0.24, 0.1, 0.04);                                                                          // tool pouch on the belt
      if (!lo) { a.box(0x2a2a2e, -0.07, 1.34, fz(1.34) - 0.02, 0.06, 0.05, 0.014); }                                                       // radio clip / chest pocket
      break;
    case 'apron':
      a.box(S.apron, 0, 1.12, fz(1.12) - 0.014, 0.3 * bw, 0.5, 0.014); a.box(S.apron, 0, 0.9, fz(0.9) - 0.013, 0.32 * bw, 0.3, 0.014);   // bib + skirt
      a.loft(S.apron, [[1.4, 0.07, 0.07, 0, 0.004], [1.45, 0.064, 0.064, 0, 0.004]]); a.box(S.apron, 0, 1.02, fz(1.02) - 0.018, 0.34 * bw, 0.03, 0.016);   // neck loop + waist band
      a.box(mulHex(S.apron, 0.8), 0, 0.88, fz(0.88) - 0.026, 0.2, 0.1, 0.012);
      if (S.logo) logo(a, S.logo.k, 0, 1.22, fz(1.22) - 0.022, 0.034, S.logo.c1, S.logo.c2);
      break;
    case 'labcoat':
      a.layer(S.coat, prof, 0.52, 1.41, (y, t) => 0.018 + (1 - t) * 0.075, lo ? 5 : 9);
      a.loft(S.coat, [[1.40, 0.092, 0.09, 0, 0.004], [1.45, 0.092, 0.092, 0, 0.006], [1.49, 0.07, 0.074, 0, 0.008]]);
      a.box(0xdfe2e4, -0.055, 1.36, fz(1.36) - 0.02, 0.07, 0.11, 0.014, 0, 0, 0.45); a.box(0xdfe2e4, 0.055, 1.36, fz(1.36) - 0.02, 0.07, 0.11, 0.014, 0, 0, -0.45);
      pocket(0xdadde0, 0.12 * bw, 0.82, 0.11, 0.1, 0.0, -1, 0.034); pocket(0xdadde0, -0.12 * bw, 0.82, 0.11, 0.1, 0.0, -1, 0.034); pocket(0xdadde0, -0.1 * bw, 1.2, 0.07, 0.08, 0, -1, 0.03);
      for (let i = 0; i < 4; i++) a.ell(0xb8bcc0, 0, 1.1 - i * 0.12, fz(1.1 - i * 0.12) - 0.04, 0.008, 0.008, 0.005);
      break;
    case 'dress': {
      a.layer(S.dress, prof, 0.96, 1.41, (y, t) => 0.008 + (1 - t) * 0.006, 5);
      const hem = [[1.03, 0.140 * bw + 0.01, 0.105], [0.9, 0.225, 0.15], [0.78, 0.255, 0.182], [0.66, 0.275, 0.2]];
      a.loft(S.dress, hem.map(([y, rx, rz]) => [y, rx, rz, 0, 0.012]), { seg: lo ? 8 : 16 }); a.loft(mulHex(S.dress, 0.85), [[0.668, 0.276, 0.201, 0, 0.012], [0.645, 0.281, 0.206, 0, 0.012]], { seg: lo ? 8 : 16 });
      a.loft(mulHex(S.dress, 0.8), [[1.01, 0.136 * bw + 0.012, 0.108, 0, 0.0], [1.04, 0.136 * bw + 0.012, 0.108, 0, 0.0]]);          // waist sash
      break;
    }
    case 'skirt':
      a.loft(S.skirt, [[1.03, 0.140 * bw + 0.01, 0.105, 0, 0.012], [0.92, 0.215, 0.14, 0, 0.012], [0.8, 0.235, 0.16, 0, 0.012], [0.7, 0.25, 0.178, 0, 0.012]], { seg: lo ? 8 : 16 });
      a.loft(mulHex(S.skirt, 0.8), [[0.708, 0.251, 0.179, 0, 0.012], [0.69, 0.253, 0.181, 0, 0.012]], { seg: lo ? 8 : 16 });
      a.loft(mulHex(S.skirt, 0.75), [[1.0, 0.136 * bw + 0.012, 0.106, 0, 0.0], [1.04, 0.136 * bw + 0.012, 0.106, 0, 0.0]]);
      break;
    case 'gang':
      over(S.jacket, 0.84, 0.018, 0.016);
      a.loft(S.jacket, [[1.4, 0.086, 0.086, 0, 0.004], [1.44, 0.082, 0.082, 0, 0.004], [1.48, 0.07, 0.072, 0, 0.006]]);
      a.box(0x111111, 0, 1.0, fz(1.0) - 0.02, 0.3 * bw, 0.07, 0.016);
      pocket(mulHex(S.jacket, 0.7), -0.11 * bw, 0.95, 0.08, 0.012); pocket(mulHex(S.jacket, 0.7), 0.11 * bw, 0.95, 0.08, 0.012);
      if (S.logo) { logo(a, S.logo.k, 0, 1.2, bz(1.2) + 0.03, 0.08, S.logo.c1, S.logo.c2, 1); logo(a, S.logo.k, -0.1 * bw, 1.27, fz(1.27) - 0.02, 0.02, S.logo.c1, S.logo.c2); }
      if (S.leader) a.loft(0xd8b040, [[1.395, 0.12, 0.1, 0, 0.0], [1.41, 0.122, 0.102, 0, 0.0]]);
      break;
    case 'merc': case 'tech': case 'armored': {
      const heavy = S.role === 'armored', pl = S.plates ?? 0x2a2c26, vest = S.vest;
      a.layer(vest, prof, 0.97, 1.40, (y, t) => (heavy ? 0.04 : 0.026) + (1 - t) * 0.004, lo ? 4 : 7);                                   // plate carrier / vest
      a.layer(mulHex(vest, 0.7), prof, 0.99, 1.06, heavy ? 0.052 : 0.036, 1);                                                             // cummerbund
      const ps = heavy ? 1.1 : 1;
      a.box(pl, 0, 1.24, fz(1.24) - (heavy ? 0.05 : 0.036), 0.27 * bw * ps, 0.3, 0.032); a.box(mulHex(pl, 1.2), 0, 1.24, fz(1.24) - (heavy ? 0.068 : 0.054), 0.2 * bw * ps, 0.22, 0.012);   // front plate + bevel
      a.box(pl, 0, 1.24, bz(1.24) + (heavy ? 0.05 : 0.036), 0.26 * bw * ps, 0.3, 0.032);                                                  // back plate
      for (const sx of [-1, 1]) a.box(vest, sx * 0.1 * bw, 1.38, prof(1.38)[4], 0.045, 0.02, 0.2);                                       // shoulder straps
      if (!lo) { for (let i = -1; i <= 1; i++) { a.box(mulHex(vest, 0.6), i * 0.085 * bw, 1.07, fz(1.07) - 0.05, 0.07, 0.1, 0.034); a.box(mulHex(vest, 0.5), i * 0.085 * bw, 1.115, fz(1.07) - 0.05, 0.072, 0.02, 0.036); }   // mag pouches + flaps
        a.box(0x2a2c26, -0.12 * bw, 1.34, fz(1.34) - 0.03, 0.03, 0.07, 0.03);                                                            // radio
        for (let i = 0; i < 3; i++) a.box(mulHex(pl, 0.75), 0, 1.38 - i * 0.07, fz(1.24) - 0.06, 0.2 * bw, 0.012, 0.01);                 // MOLLE rows
      }
      if (S.logo) logo(a, S.logo.k, 0.0, 1.31, fz(1.31) - 0.058, 0.02, S.logo.c1, S.logo.c2);
      if (heavy) { for (let i = 0; i < 3; i++) a.box(S.plates, 0, 1.12 - i * 0.07, fz(1.1) - 0.06, 0.24 * bw, 0.055, 0.03); a.loft(S.plates, [[1.4, 0.115, 0.1, 0, 0.0], [1.46, 0.1, 0.09, 0, 0.0]]); }
      if (S.role === 'tech') { a.box(S.visor ?? 0x52d8ff, 0, 1.24, fz(1.24) - 0.062, 0.1, 0.012, 0.006); }
      break;
    }
    case 'specialist':
      a.layer(S.top, prof, 0.88, 1.41, 0.013, lo ? 4 : 7);
      a.box(mulHex(S.top, 1.4), -0.05, 1.3, fz(1.3) - 0.02, 0.05, 0.22, 0.012, 0, 0, 0.5); a.box(mulHex(S.top, 1.4), 0.05, 1.3, fz(1.3) - 0.02, 0.05, 0.22, 0.012, 0, 0, -0.5);   // crossed gi front
      a.layer(S.sash, prof, 0.97, 1.03, 0.026, 1); a.box(S.sash, 0.07, 0.84, fz(1.0) - 0.04, 0.035, 0.2, 0.012, 0, 0, 0.1); a.box(S.sash, 0.1, 0.84, fz(1.0) - 0.04, 0.035, 0.18, 0.012, 0, 0, -0.12);
      break;
    default: break;
  }
  // tee / casual chest print
  if (['casual', 'teen', 'tourist', 'common', 'elder'].includes(S.role) && S.logo && !lo) logo(a, S.logo.k, 0, 1.22, fz(1.22) - 0.006, 0.046, S.logo.c1, S.logo.c2);
  if (S.hawaii && !lo) for (let i = 0; i < 7; i++) a.ell(mixHex(S.top, 0xffffff, 0.55), (((i * 37) % 11) - 5) * 0.026, 1.28 - ((i * 13) % 7) * 0.04, fz(1.2) - 0.003, 0.012, 0.012, 0.004);
  if (S.coat && S.role !== 'labcoat') {                              // leader's long coat + fur collar
    a.layer(S.coat, prof, 0.5, 1.42, (y, t) => 0.026 + (1 - t) * 0.08, 8);
    a.loft(mulHex(S.coat, 1.5), [[1.39, 0.14, 0.115, 0, 0.0], [1.43, 0.15, 0.125, 0, 0.0], [1.475, 0.12, 0.105, 0, 0.006]]);
  }
  for (const x of S.acc) {
    if (x === 'backpack') { const c = S.hood ?? 0x2a4a6a; a.box(c, 0, 1.2, bz(1.2) + 0.1, 0.28 * bw, 0.38, 0.16); a.box(mulHex(c, 0.8), 0, 1.12, bz(1.2) + 0.185, 0.2, 0.16, 0.03); a.ell(c, 0, 1.4, bz(1.2) + 0.1, 0.12 * bw, 0.025, 0.08); for (const sx of [-1, 1]) a.box(0x1a1a1e, sx * 0.1 * bw, 1.26, prof(1.26)[4] - 0.01, 0.04, 0.3, prof(1.26)[2] * 2 + 0.05); }
    if (x === 'duffel') { a.add(CYL, 0x1c1c20, 0, 1.15, bz(1.15) + 0.11, 0.13, 0.5, 0.13, 0, 0, Math.PI / 2); a.box(0x2a2a2e, 0, 1.15, bz(1.15) + 0.11, 0.5, 0.2, 0.02); a.box(0x3a3a3e, 0, 1.28, bz(1.15) + 0.06, 0.3, 0.03, 0.03); }
    if (x === 'bag') { a.box(S.jacket, sx0(S, 1.13), 0.95, 0.0, 0.09, 0.22, 0.24); a.box(mulHex(S.jacket, 0.7), sx0(S, 1.13), 1.07, 0.0, 0.093, 0.04, 0.245); a.box(0x1a1a1e, 0.06 * bw, 1.2, fz(1.2) - 0.02, 0.025, 0.52, 0.016, 0, 0, 0.8); }
    if (x === 'briefcase') { a.box(0x3a2a20, sx0(S, 1.2), 0.72, -0.02, 0.05, 0.28, 0.4); a.box(0x9a8a60, sx0(S, 1.2) + 0.026, 0.72, -0.02, 0.008, 0.04, 0.06); }
    if (x === 'scarf') { a.loft(S.dress ?? 0xc03a2a, [[1.4, 0.1, 0.1, 0, 0], [1.46, 0.105, 0.105, 0, 0], [1.5, 0.088, 0.088, 0, 0]]); a.box(S.dress ?? 0xc03a2a, 0.04, 1.34, fz(1.35) - 0.02, 0.05, 0.16, 0.016); }
    if (x === 'chain') a.loft(0xd8b040, [[1.355, 0.1, 0.08, 0, -0.02], [1.37, 0.102, 0.082, 0, -0.02]]);
    if (x === 'pouches') { a.box(0x2a2c26, sx0(S, 1.08), 0.88, 0.0, 0.06, 0.16, 0.14); a.box(0x2a2c26, -sx0(S, 1.0), 0.95, 0.04, 0.05, 0.12, 0.1); a.box(0x34362e, 0, 1.0, bz(1.0) + 0.05, 0.22, 0.09, 0.06); }
    if (x === 'pack') { a.box(0x2f3640, 0, 1.2, bz(1.2) + 0.08, 0.26, 0.34, 0.12); a.box(0x7a8794, 0, 1.26, bz(1.2) + 0.145, 0.1, 0.01, 0.01); a.box(S.visor ?? 0x52d8ff, 0, 1.12, bz(1.2) + 0.145, 0.16, 0.008, 0.008); }
    if (x === 'badge') a.box(0x2a6ac0, -0.1 * bw, 1.26, fz(1.26) - 0.04, 0.05, 0.035, 0.008);
    if (x === 'pauldrons') { for (const sx of [-1, 1]) { a.ell(S.plates, sx * shoulderX(S) * 1.04, 1.4, 0, 0.1, 0.055, 0.125, 0, 0, sx * 0.3); a.ell(mulHex(S.plates, 1.25), sx * shoulderX(S) * 1.07, 1.43, 0, 0.07, 0.025, 0.09, 0, 0, sx * 0.3); } }
  }
  if (S.role === 'merc' && !lo) for (const sx of [-1, 1]) { a.ell(S.vest, sx * shoulderX(S) * 1.0, 1.4, 0, 0.07, 0.04, 0.09, 0, 0, sx * 0.25); }
  return a.done(-J.waist);
}
const sx0 = (S, k = 1) => shoulderX(S) * k;

function glowGeo(S) {
  const a = new Acc();
  if (S.visor != null) { if (S.role === 'armored') a.box(S.visor, 0, 0.12, -0.131, 0.18, 0.03, 0.01); else a.box(S.visor, 0, 0.125, -0.108, 0.17, 0.034, 0.01); }
  return a.done();
}

// ---- head ---------------------------------------------------------------------
function headProf(S) {
  const f = S.female, fw = S.fw || 1, jw = S.jaw || 1, fl = S.fl || 1, kx = (f ? 0.94 : 1) * fw;
  const jr = (v) => v * (0.8 + 0.2 * jw);
  return profileOf([
    [-0.022, 0.018 * kx, 0.032, 0, -0.062 * (0.9 + 0.1 * jw)], [0.0, jr(0.046) * kx, 0.058, 0, -0.048], [0.03, jr(0.074) * kx, 0.080, 0, -0.027], [0.068, 0.084 * kx, 0.092, 0, -0.010],
    [0.11 * fl, 0.088 * kx, 0.097, 0, -0.004], [0.16 * fl, 0.090 * kx, 0.101, 0, 0.000], [0.21 * fl, 0.082 * kx, 0.096, 0, 0.004], [0.245 * fl, 0.056 * kx, 0.072, 0, 0.006], [0.262 * fl, 0.02 * kx, 0.03, 0, 0.006],
  ]);
}
function headGeo(S, lo) {
  const a = new Acc(lo), f = S.female, sk = S.skin, fw = S.fw || 1, fl = S.fl || 1, prof = headProf(S);
  const ys = [-0.022, -0.008, 0.012, 0.03, 0.05, 0.068, 0.09, 0.11 * fl, 0.135 * fl, 0.16 * fl, 0.185 * fl, 0.21 * fl, 0.235 * fl, 0.254 * fl, 0.262 * fl];
  const rings = ys.map((y) => { const p = prof(y); return [y, p[1], p[2], p[3], p[4], S.stub && y < 0.07 ? mixHex(sk, S.hair, 0.13) : sk]; });
  a.loft(sk, rings, { cap: true, capBulge: 0 });
  a.loft(sk, [[1.4 - 1.5 - 0.0, 0.05, 0.05, 0, 0.0], [0.0, 0.052, 0.052, 0, 0.01]]);          // neck stub into the jaw
  const face = (y) => { const p = prof(y); return p[4] - p[2]; };   // front surface z
  const mask = S.mask, bal = mask === 'balaclava', lower = mask === 'lowerface' || mask === 'skull' || mask === 'bandana';
  const covered = S.helmet || S.hat != null || S.beanie != null || bal;
  const hr = 0.1;
  if (!lo) {
    // ears (outer + inner)
    for (const sd of [-1, 1]) { const ex = sd * (prof(0.1)[1] + 0.004); a.ell(sk, ex, 0.103, 0.014, 0.009, 0.03, 0.02, 0, 0, sd * 0.15); a.ell(mulHex(sk, 0.82), ex + sd * 0.003, 0.103, 0.014, 0.005, 0.02, 0.012); }
    if (!bal) {
      const ey = 0.125 * fl, ez = face(ey);
      for (const sd of [-1, 1]) {
        a.ell(mulHex(sk, 0.86), sd * 0.038 * fw, ey + 0.001, ez + 0.006, 0.02, 0.016, 0.012);                       // socket shading
        a.ell(0xf2f0ea, sd * 0.036 * fw, ey, ez + 0.003, 0.0145, 0.0105, 0.01);                                       // eyeball (relief)
        a.ell(S.eyeC ?? 0x2a1d14, sd * 0.036 * fw, ey, ez - 0.0035, 0.0068, 0.0068, 0.005);                           // iris
        a.ell(0x050505, sd * 0.036 * fw, ey, ez - 0.0062, 0.0032, 0.0032, 0.003);                                     // pupil
        a.ell(mulHex(sk, 0.9), sd * 0.036 * fw, ey + 0.0105, ez + 0.002, 0.0165, 0.0052, 0.011, 0.25, 0, 0);          // upper lid
        a.ell(S.hairBrow ?? S.hair, sd * 0.037 * fw, ey + 0.026 * (S.brow || 1) * 0.8 + 0.006, ez + 0.002, 0.022, 0.0052 * (S.brow || 1), 0.01, 0, 0, sd * -0.12); // eyebrow
      }
      a.ell(mulHex(sk, 0.93), 0, ey + 0.012, ez + 0.006, 0.05 * fw, 0.012, 0.014);                                     // brow ridge
      // nose: bridge, tip, wings
      const nz = (S.nose || 1), ny = 0.078;
      a.ell(sk, 0, 0.105 * fl, ez + 0.004, 0.0105, 0.03, 0.012, -0.25, 0, 0);
      a.ell(sk, 0, ny, ez - 0.008 * nz, 0.013 * nz, 0.012 * nz, 0.016 * nz);
      for (const sd of [-1, 1]) a.ell(sk, sd * 0.0125 * nz, ny - 0.003, ez + 0.0, 0.009 * nz, 0.009 * nz, 0.009 * nz);
      if (!lower) {
        const my = 0.045, mz = face(my);
        a.ell(S.lip, 0, my + 0.008, mz + 0.001, 0.021, 0.0055, 0.008);                                                 // upper lip
        a.ell(S.lip, 0, my - 0.0042, mz + 0.0, 0.019, 0.0062, 0.008);                                                  // lower lip
        a.box(mulHex(S.lip, 0.45), 0, my + 0.0016, mz - 0.003, 0.036, 0.0026, 0.004);                                   // mouth line
        a.ell(mulHex(sk, 0.96), 0, 0.008, face(0.008) + 0.002, 0.02, 0.014, 0.012);                                    // chin
      }
      a.ell(mulHex(sk, 1.05), -0.056 * fw, 0.07, face(0.07) + 0.014, 0.022, 0.02, 0.012); a.ell(mulHex(sk, 1.05), 0.056 * fw, 0.07, face(0.07) + 0.014, 0.022, 0.02, 0.012);   // cheekbones
    }
  } else if (!bal) {   // far head: just eye dots
    const ey = 0.125 * fl, ez = face(ey);
    a.box(0x1a1512, 0, ey, ez, 0.085, 0.012, 0.006);
  }
  // ---- hair
  const hc = S.hair, hs = S.hairStyle;
  const cap = (y, ry, up = 0, sz = 1) => { a.ell(hc, 0, y, 0.012, 0.099 * fw * sz, ry, 0.108 * sz); a.ell(hc, 0, 0.12, 0.034, 0.096 * fw * sz, 0.085, 0.082 * sz); };   // crown + nape
  if (!covered) {
    switch (hs) {
      case 'short': cap(0.195, 0.078); a.ell(hc, 0, 0.215, -0.07, 0.085 * fw, 0.032, 0.04); a.ell(hc, -0.088 * fw, 0.16, -0.02, 0.014, 0.04, 0.04); a.ell(hc, 0.088 * fw, 0.16, -0.02, 0.014, 0.04, 0.04); break;   // fringe + sideburns
      case 'buzz': a.ell(mixHex(hc, sk, 0.5), 0, 0.2, 0.012, 0.094 * fw, 0.07, 0.1); a.ell(mixHex(hc, sk, 0.5), 0, 0.125, 0.034, 0.091 * fw, 0.075, 0.08); break;
      case 'side': cap(0.196, 0.08); a.ell(hc, -0.03, 0.245, -0.045, 0.09, 0.04, 0.075, 0, 0, 0.3); a.ell(hc, -0.07, 0.205, -0.075, 0.05, 0.035, 0.03, 0, 0, 0.5); break;   // swept quiff
      case 'long': cap(0.196, 0.08, 0, 1.02); a.loft(hc, [[0.19, 0.102 * fw, 0.1, 0, 0.034], [0.05, 0.108 * fw, 0.09, 0, 0.06], [-0.1, 0.1 * fw, 0.07, 0, 0.075], [-0.2, 0.085 * fw, 0.05, 0, 0.082], [-0.24, 0.06, 0.03, 0, 0.083]]); a.ell(hc, 0, 0.215, -0.07, 0.085 * fw, 0.03, 0.04); break;
      case 'bob': cap(0.196, 0.08, 0, 1.02); a.loft(hc, [[0.19, 0.104 * fw, 0.1, 0, 0.03], [0.07, 0.112 * fw, 0.098, 0, 0.034], [-0.01, 0.1 * fw, 0.085, 0, 0.04]]); a.ell(hc, 0, 0.215, -0.07, 0.085 * fw, 0.03, 0.04); break;
      case 'bun': cap(0.196, 0.08); a.ell(hc, 0, 0.27, 0.05, 0.05, 0.05, 0.05); a.ell(mulHex(hc, 0.85), 0, 0.27, 0.05, 0.036, 0.036, 0.04); a.ell(hc, 0, 0.215, -0.07, 0.085 * fw, 0.03, 0.04); break;
      case 'pony': cap(0.196, 0.08); a.loft(hc, [[0.0, 0.016, 0.016, 0, 0.1], [-0.07, 0.028, 0.026, 0, 0.125], [-0.17, 0.022, 0.02, 0, 0.135], [-0.26, 0.008, 0.008, 0, 0.14]], { ox: 0, oy: 0.2 }); a.ell(0x2a2a30, 0, 0.19, 0.103, 0.02, 0.014, 0.014); a.ell(hc, 0, 0.215, -0.07, 0.085 * fw, 0.03, 0.04); break;
      case 'curly': cap(0.185, 0.07, 0, 1.0); for (let i = 0; i < (lo ? 7 : 16); i++) { const an = (i / (lo ? 7 : 16)) * 6.28, rr = 0.08, yy = 0.2 + (i % 3) * 0.022; a.ell(hc, Math.cos(an) * rr * fw, yy, 0.012 + Math.sin(an) * rr * 1.05, 0.04, 0.04, 0.04); } a.ell(hc, 0, 0.27, 0, 0.065, 0.04, 0.065); break;
      case 'afro': a.ell(hc, 0, 0.19, 0.016, 0.145 * fw, 0.135, 0.145); if (!lo) for (let i = 0; i < 10; i++) { const an = (i / 10) * 6.28; a.ell(hc, Math.cos(an) * 0.11, 0.2 + (i % 2) * 0.05, 0.016 + Math.sin(an) * 0.11, 0.05, 0.05, 0.05); } break;
      case 'mohawk': cap(0.19, 0.06, 0, 0.97); a.ell(mixHex(hc, sk, 0.6), 0, 0.2, 0.01, 0.09 * fw, 0.06, 0.1); a.loft(hc, [[0.19, 0.016, 0.1, 0, 0.012], [0.235, 0.02, 0.095, 0, 0.012], [0.275, 0.014, 0.07, 0, 0.012]]); break;
      case 'topete': cap(0.2, 0.08); a.loft(hc, [[0.2, 0.05, 0.08, 0, -0.03], [0.26, 0.052, 0.07, 0, -0.045], [0.3, 0.036, 0.05, 0, -0.06]]); break;
      default: break;                                                                                                       // bald
    }
  }
  if (S.helmet) {
    a.ell(S.helmet, 0, 0.17, 0.006, 0.112, 0.105, 0.118); a.ell(S.helmet, 0, 0.12, 0.046, 0.106, 0.085, 0.09);          // shell + rear skirt
    a.box(mulHex(S.helmet, 0.8), 0, 0.235, 0.0, 0.026, 0.014, 0.17);                                                     // top rail
    if (S.role === 'armored' || S.role === 'tech') { a.box(S.helmet, 0, 0.1, -0.104, 0.2, 0.12, 0.05); a.box(mulHex(S.helmet, 0.8), 0, 0.03, -0.075, 0.16, 0.09, 0.09); a.box(mulHex(S.helmet, 1.3), 0, 0.12, -0.13, 0.17, 0.02, 0.02); }
    else { a.box(0x15161a, 0, 0.2, -0.105, 0.19, 0.022, 0.05); a.box(0x15161a, 0, 0.215, -0.115, 0.06, 0.04, 0.03); for (const sd of [-1, 1]) a.box(0x15161a, sd * 0.108, 0.115, 0.0, 0.026, 0.07, 0.07); a.box(mulHex(S.helmet, 0.7), 0, 0.12, 0.1, 0.18, 0.06, 0.03); }  // brim + NVG mount + ear cups + rear
  }
  if (S.hat != null) {
    if (S.role === 'hivis') { a.ell(S.hat, 0, 0.195, 0.004, 0.112, 0.085, 0.118); a.box(S.hat, 0, 0.165, -0.1, 0.2, 0.014, 0.1, 0.12); a.box(mulHex(S.hat, 0.8), 0, 0.255, 0, 0.026, 0.016, 0.15); a.loft(S.hat, [[0.16, 0.122, 0.125, 0, 0.004], [0.17, 0.124, 0.127, 0, 0.004]]); }
    else { a.ell(S.hat, 0, 0.205, 0.008, 0.106, 0.072, 0.112); a.box(S.hat, 0, 0.176, -0.12, 0.16, 0.012, 0.09, 0.08); a.box(mulHex(S.hat, 0.8), 0, 0.172, -0.1, 0.12, 0.006, 0.06); a.ell(mulHex(S.hat, 0.85), 0, 0.27, 0.008, 0.012, 0.01, 0.012); if (S.hatLogo) logo(a, S.hatLogo.k, 0, 0.215, -0.1, 0.02, S.hatLogo.c1, S.hatLogo.c2); }
  }
  if (S.beanie != null) { a.ell(S.beanie, 0, 0.195, 0.008, 0.108, 0.085, 0.114); a.loft(mulHex(S.beanie, 1.2), [[0.14, 0.106, 0.112, 0, 0.008], [0.165, 0.108, 0.114, 0, 0.008]]); }
  if (bal) { a.loft(0x16161a, rings.map(([y, rx, rz, cx, cz]) => [y, rx + 0.006, rz + 0.006, cx, cz]), { cap: true, capBulge: 0 }); a.ell(sk, 0, 0.128, face(0.128) - 0.002, 0.056 * fw, 0.016, 0.01); a.ell(0xf2f0ea, -0.036 * fw, 0.128, face(0.128) - 0.004, 0.012, 0.007, 0.006); a.ell(0xf2f0ea, 0.036 * fw, 0.128, face(0.128) - 0.004, 0.012, 0.007, 0.006); a.ell(0x20180f, -0.036 * fw, 0.128, face(0.128) - 0.008, 0.006, 0.006, 0.004); a.ell(0x20180f, 0.036 * fw, 0.128, face(0.128) - 0.008, 0.006, 0.006, 0.004); }
  if (mask === 'bandana') { a.loft(0x8a2a2a, rings.filter((r) => r[0] < 0.095).map(([y, rx, rz, cx, cz]) => [y, rx + 0.006, rz + 0.006, cx, cz]), {}); a.box(0x8a2a2a, 0, 0.035, 0.0, 0.03, 0.05, 0.14, 0, 0, 0); a.ell(0xe8d8b8, 0, 0.06, face(0.06) - 0.008, 0.006, 0.006, 0.003); }
  if (mask === 'skull') { a.loft(0x161618, rings.filter((r) => r[0] < 0.1).map(([y, rx, rz, cx, cz]) => [y, rx + 0.005, rz + 0.005, cx, cz]), {}); a.ell(0xe8e8e0, 0, 0.075, face(0.075) - 0.008, 0.032, 0.024, 0.006); a.ell(0x16161a, -0.012, 0.078, face(0.075) - 0.012, 0.007, 0.007, 0.003); a.ell(0x16161a, 0.012, 0.078, face(0.075) - 0.012, 0.007, 0.007, 0.003); a.box(0xe8e8e0, 0, 0.045, face(0.045) - 0.008, 0.045, 0.006, 0.006); }
  if (mask === 'lowerface') a.loft(0x1a1a1e, rings.filter((r) => r[0] < 0.095).map(([y, rx, rz, cx, cz]) => [y, rx + 0.005, rz + 0.005, cx, cz]), {});
  for (const x of S.acc) {
    if (x === 'glasses') { for (const sd of [-1, 1]) { a.box(0x1a1a1e, sd * 0.038, 0.127, face(0.127) - 0.004, 0.05, 0.034, 0.008); a.box(0xbcd8e8, sd * 0.038, 0.127, face(0.127) - 0.008, 0.042, 0.026, 0.004); } a.box(0x1a1a1e, 0, 0.133, face(0.133) - 0.004, 0.02, 0.006, 0.008); a.box(0x1a1a1e, 0, 0.13, 0.0, 0.205, 0.006, 0.006); }
    if (x === 'shades') { a.box(0x0c0c10, 0, 0.128, face(0.128) - 0.006, 0.17, 0.04, 0.014); a.box(0x1a1a22, 0, 0.128, face(0.128) - 0.013, 0.16, 0.03, 0.004); a.box(0x0c0c10, 0, 0.128, 0.0, 0.205, 0.006, 0.006); }
    if (x === 'beard') { const b = rings.filter((r) => r[0] < 0.078).map(([y, rx, rz, cx, cz]) => [y, rx + 0.006, rz + 0.007, cx, cz - 0.002]); b.unshift([-0.03, 0.026, 0.04, 0, -0.065]); a.loft(S.hair, b, {}); a.ell(S.hair, 0, 0.058, face(0.058) - 0.002, 0.026, 0.008, 0.008); }
    if (x === 'scar') a.box(0xb0605a, 0.04 * fw, 0.115, face(0.115) - 0.002, 0.006, 0.07, 0.006, 0, 0, 0.4);
    if (x === 'earpiece') { a.box(0x2a2a30, 0.1, 0.115, 0.01, 0.01, 0.03, 0.02); a.box(0x20e8d0, 0.106, 0.125, 0.01, 0.004, 0.008, 0.008); a.box(0x2a2a30, 0.095, 0.085, -0.01, 0.004, 0.05, 0.004, 0, 0, 0); }
    if (x === 'headband') a.loft(S.sash || 0xc03a2a, [[0.165, 0.106, 0.112, 0, 0.002], [0.195, 0.104, 0.11, 0, 0.002]]);
    if (x === 'bandana') { a.loft(S.gang, [[0.17, 0.107, 0.113, 0, 0.002], [0.2, 0.105, 0.111, 0, 0.002]]); a.box(S.gang, 0.02, 0.19, 0.12, 0.05, 0.05, 0.02, 0, 0, 0.6); }
    if (x === 'phones') { for (const sd of [-1, 1]) a.ell(0xe0e0e8, sd * 0.105, 0.115, 0.0, 0.016, 0.034, 0.034); a.loft(0xe0e0e8, [[0.18, 0.104, 0.108, 0, 0.0], [0.19, 0.104, 0.108, 0, 0.0]]); }
  }
  return a.done();
}

// ---- limbs --------------------------------------------------------------------
function armSleeve(S) {
  switch (S.role) {
    case 'jacket': return S.jacket; case 'hoodie': return S.hood; case 'suit': case 'security': return S.jacket; case 'gang': return S.jacket;
    case 'labcoat': return S.coat; case 'merc': return S.top; case 'tech': case 'armored': return S.top; case 'specialist': return S.top;
    case 'dress': return S.female ? S.dress : S.top; default: return S.top;
  }
}
const shortSleeve = (S) => ['casual', 'tourist', 'dress', 'skirt', 'teen', 'common', 'hivis', 'apron'].includes(S.role) && !S.hawaii ? true : S.hawaii || S.role === 'elder' ? S.role === 'elder' ? false : true : false;
const bulky = (S) => ['jacket', 'hoodie', 'suit', 'security', 'gang', 'labcoat'].includes(S.role);
function armGeo(S, side, lo) {                         // upper arm hanging from the shoulder pivot: deltoid, biceps, elbow
  const a = new Acc(lo), s = armSc(S), sl = armSleeve(S), g = bulky(S) ? 0.014 : 0.004, short = shortSleeve(S);
  const sd = side;
  const pts = [[0.012, 0.050], [-0.012, 0.062], [-0.05, 0.062], [-0.1, 0.057], [-0.17, 0.051], [-0.24, 0.047], [-0.29, 0.044]];
  const rings = pts.map(([y, r]) => [y, r * s + g * (y < -0.02 ? 1 : 0.3), (r * 0.96) * s + g, 0, y < -0.12 ? -0.002 : 0, short && y < -0.12 ? S.skin : sl]);
  if (short) { const i = rings.findIndex((r) => r[0] === -0.17); rings.splice(i + 1, 0, [-0.172, rings[i][1], rings[i][2], 0, 0, S.skin]); rings[i][5] = sl; rings.splice(i, 0, [-0.168, rings[i][1] + 0.006, rings[i][2] + 0.006, 0, 0, sl]); rings[i + 1][5] = sl; }   // hard sleeve edge with a flared hem
  else if (bulky(S)) { rings[rings.length - 1][1] += 0.004; }
  a.loft(sl, rings, { cap: false });
  a.ell(short ? S.skin : sl, 0, -0.29, 0, 0.044 * s + g, 0.04, 0.044 * s + g);                                       // elbow ball
  a.ell(sl, 0, 0.0, 0, 0.058 * s + g, 0.05, 0.058 * s + g);                                                         // shoulder cap
  if (S.role === 'armored') { a.ell(S.plates, 0, -0.02, 0, 0.08, 0.09, 0.09); a.box(S.plates, 0, -0.17, 0, 0.1, 0.12, 0.1); }
  if (S.role === 'merc' && !lo && S.logo) { logo(a, 'nova', sd * 0.062, -0.08, 0, 0.018, S.logo.c1, S.logo.c2); }
  if (S.role === 'merc' && !lo) a.box(mulHex(S.top, 0.7), sd * 0.062, -0.08, 0, 0.012, 0.06, 0.06);
  return a.done();
}
function foreGeo(S, side, lo) {                    // forearm + hand (finger block + thumb)
  const a = new Acc(lo), s = armSc(S), sd = side, sl = armSleeve(S), short = shortSleeve(S), g = bulky(S) ? 0.012 : 0.004;
  const glove = S.acc.includes('gloves') ? 0x1c1c20 : S.acc.includes('wraps') ? 0xd8d0c0 : S.skin;
  const fc = short ? S.skin : S.role === 'specialist' ? 0xd8d0c0 : sl;
  const pts = [[0.0, 0.043], [-0.035, 0.047], [-0.09, 0.045], [-0.16, 0.038], [-0.23, 0.032], [-0.265, 0.03]];
  const rings = pts.map(([y, r]) => [y, r * s + (short ? 0.0 : g), (r * 0.95) * s + (short ? 0.0 : g), 0, y < -0.09 ? 0.004 : 0, fc]);
  if (!short && fc === sl && !['specialist'].includes(S.role)) { rings[rings.length - 1][1] += 0.006; rings[rings.length - 1][2] += 0.006; rings[rings.length - 2][1] += 0.003; }  // sleeve opening wider than the wrist
  a.loft(fc, rings);
  a.ell(fc, 0, 0, 0, 0.043 * s + (short ? 0 : g), 0.036, 0.041 * s + (short ? 0 : g));                                      // elbow ball
  if (!short && !['specialist', 'dress'].includes(S.role) && ['jacket', 'hoodie', 'suit', 'security', 'gang', 'labcoat', 'merc', 'tech', 'armored'].includes(S.role)) a.loft(mulHex(fc, 0.8), [[-0.235, 0.036 * s + g + 0.003, 0.034 * s + g + 0.003, 0, 0.004], [-0.27, 0.036 * s + g + 0.004, 0.034 * s + g + 0.004, 0, 0.004]]);   // cuff
  if (S.acc.includes('wraps')) a.loft(0xd8d0c0, [[-0.1, 0.044, 0.043, 0, 0.004], [-0.27, 0.036, 0.034, 0, 0.004]]);
  const hy = -J.fore - 0.04, big = S.acc.includes('gloves') ? 1.06 : 1, hs = 1 + (S.bw - 1) * 0.4;
  a.ell(glove, 0, -J.fore - 0.01, 0.002, 0.027 * hs, 0.026, 0.032 * hs);                                                     // wrist / heel of hand
  a.ell(glove, 0, hy - 0.005, 0, 0.019 * hs * big, 0.036, 0.042 * hs * big);                                                  // palm
  if (lo) { a.ell(glove, 0, hy - 0.05, -0.003, 0.017, 0.04, 0.04); return a.done(); }
  // finger block (curled slightly toward the palm side) + thumb
  const curl = -sd * 0.22;
  a.ell(glove, -sd * 0.001, hy - 0.056, -0.002, 0.0165 * hs * big, 0.036, 0.04 * hs * big, 0, 0, curl);
  for (let i = 0; i < 3; i++) a.box(mulHex(glove, 0.72), -sd * 0.014, hy - 0.058, -0.0235 + i * 0.0155, 0.002, 0.052, 0.0016, 0, 0, curl);   // finger separations on the inner face
  a.ell(glove, -sd * 0.0155, hy - 0.092, -0.002, 0.012, 0.016, 0.035, 0, 0, curl * 2);                                         // fingertips (curl)
  a.ell(glove, -sd * 0.024, hy + 0.0, -0.034, 0.0115, 0.03, 0.0115, -0.25, 0, -sd * 0.35);                                    // thumb base
  a.ell(glove, -sd * 0.03, hy - 0.03, -0.047, 0.0095, 0.0215, 0.0095, -0.45, 0, -sd * 0.35);                                  // thumb tip
  return a.done();
}
const GUNS = new Map();
function gunGeo(g, visor) {                         // weapon held in the right hand (own mesh so it can be holstered / dropped)
  const k = g + ':' + (g === 'heavy' ? visor : 0);
  if (GUNS.has(k)) return GUNS.get(k);
  const a = new Acc(), y = -J.fore - 0.04, M = 0x1c1c20, M2 = 0x2a2a2e, W = 0x3a2a20;
  switch (g) {
    case 'pistol': a.box(M, 0, y - 0.1, 0, 0.032, 0.09, 0.05); a.box(M2, 0, y - 0.075, -0.012, 0.03, 0.075, 0.06, 0.25); a.box(M2, 0, y - 0.1, -0.052, 0.03, 0.04, 0.12); a.box(M, 0, y - 0.07, -0.0, 0.026, 0.018, 0.14); a.box(0x9a9aa0, 0, y - 0.1, -0.115, 0.014, 0.014, 0.012); break;
    case 'smg': a.box(M, 0, y - 0.1, 0, 0.045, 0.2, 0.06); a.box(M2, 0, y - 0.04, -0.02, 0.04, 0.1, 0.11, 0.5); a.box(M, 0, y - 0.12, -0.14, 0.04, 0.05, 0.28); a.box(M2, 0, y - 0.19, -0.02, 0.03, 0.14, 0.04); a.box(0x14141a, 0, y - 0.12, -0.31, 0.034, 0.034, 0.08); a.box(M, 0, y - 0.15, 0.1, 0.03, 0.04, 0.12); break;
    case 'shotgun': a.box(W, 0, y - 0.02, 0.1, 0.045, 0.07, 0.3, 0.1); a.box(M, 0, y - 0.07, -0.2, 0.04, 0.045, 0.55); a.box(W, 0, y - 0.1, -0.22, 0.05, 0.045, 0.22); a.box(M2, 0, y - 0.1, -0.52, 0.018, 0.018, 0.04); break;
    case 'rifle': a.box(M, 0, y - 0.09, -0.12, 0.05, 0.07, 0.42); a.box(M2, 0, y - 0.06, 0.08, 0.04, 0.09, 0.26, 0.15); a.box(M, 0, y - 0.1, -0.4, 0.028, 0.028, 0.18); a.box(0x14141a, 0, y - 0.1, -0.5, 0.036, 0.036, 0.09); a.box(M2, 0, y - 0.16, -0.04, 0.03, 0.12, 0.05, 0.2); a.box(M, 0, y - 0.135, -0.16, 0.03, 0.025, 0.16); a.box(0x2a2c26, 0, y - 0.055, -0.14, 0.03, 0.03, 0.2); a.box(M2, 0, y - 0.14, -0.28, 0.034, 0.07, 0.08); break;
    case 'heavy': a.box(0x24262a, 0, y - 0.12, -0.14, 0.09, 0.1, 0.5); a.box(0x24262a, 0, y - 0.12, -0.46, 0.12, 0.12, 0.2); a.box(0x3a3a3e, 0, y - 0.05, -0.1, 0.06, 0.07, 0.2); a.box(visor ?? 0xff5a3c, 0, y - 0.12, -0.57, 0.05, 0.05, 0.02); a.box(0x2a2c30, 0, y - 0.2, 0.0, 0.05, 0.13, 0.06); a.box(0x24262a, 0, y - 0.07, 0.14, 0.07, 0.1, 0.18); break;
    case 'baton': a.box(M2, 0, y - 0.08, 0.0, 0.032, 0.2, 0.032); a.box(0xc0c0c8, 0, y - 0.3, 0, 0.026, 0.26, 0.026); a.box(0xc0c0c8, 0, y - 0.44, 0, 0.034, 0.04, 0.034); break;
    default: return null;
  }
  const geo = a.done(); GUNS.set(k, geo); return geo;
}
const legCol = (S) => (S.role === 'skirt' || S.role === 'dress') ? S.skin : S.role === 'suit' ? S.jacket : S.bot;
function thighGeo(S, lo) {
  const a = new Acc(lo), s = Math.pow(S.bw, 0.8) * (S.arm || 1), f = S.female, col = legCol(S), skirty = col === S.skin;
  const g = skirty ? 0 : ['merc', 'tech', 'armored'].includes(S.role) ? 0.012 : S.role === 'hivis' ? 0.012 : 0.007;
  const wide = f ? 1.04 : 1;
  const pts = [[0.03, 0.072], [-0.02, 0.082], [-0.09, 0.090], [-0.2, 0.086], [-0.32, 0.072], [-0.4, 0.064], [-0.45, 0.062]];
  a.loft(col, pts.map(([y, r]) => [y, r * s * wide + g, r * s * 0.98 + g, y > -0.15 ? 0.0 : 0.0, y > -0.1 ? 0.006 : 0]));
  a.ell(col, 0, -0.45, 0, 0.062 * s + g, 0.05, 0.06 * s + g);                                                          // knee ball
  if (!skirty) a.ell(col, 0.012 * (S.female ? 1 : 0), 0.0, 0.004, 0.074 * s * wide + g, 0.07, 0.086 * s + g);            // hip ball (blends into the pelvis; kept inside coats / skirts)
  if (['merc', 'tech', 'armored'].includes(S.role)) { a.box(S.vest ?? 0x2a2c26, 0.0, -0.22, -0.01, 0.2 * s, 0.15, 0.19 * s); if (!lo) { a.box(0x2a2c26, 0.098 * s, -0.19, 0, 0.03, 0.14, 0.09); } }
  if (['merc', 'tourist', 'hivis'].includes(S.role) && !lo) a.box(mulHex(S.bot, 0.82), 0.09 * s + g + 0.006, -0.2, 0.0, 0.03, 0.12, 0.11);        // cargo pocket
  if (S.role === 'armored') a.box(S.plates, 0, -0.14, -0.082 * s, 0.16 * s, 0.2, 0.03);
  if (!skirty && !lo && !['merc', 'tech', 'armored'].includes(S.role)) a.box(mulHex(col, 0.8), 0.0, -0.01, -0.092 * s, 0.1, 0.014, 0.014);              // pocket edge
  return a.done();
}
function shinGeo(S, lo) {
  const a = new Acc(lo), s = Math.pow(S.bw, 0.8) * (S.arm || 1), col = legCol(S), skirty = col === S.skin;
  const g = skirty ? 0 : 0.006, boot = ['merc', 'tech', 'armored', 'robber', 'security', 'specialist', 'gang'].includes(S.role);
  const flare = ['hivis', 'merc', 'tech', 'armored'].includes(S.role) ? 0.006 : 0;
  const pts = [[0.02, 0.062], [-0.04, 0.062], [-0.12, 0.06], [-0.2, 0.052], [-0.3, 0.043], [-0.37, 0.037], [-0.42, 0.036 + flare]];
  a.loft(col, pts.map(([y, r]) => [y, r * s + g, r * s + g, 0, y > -0.2 ? 0.012 * (1 + y / 0.2) : 0.0]));
  if (!skirty && !boot && S.role !== 'hivis') a.loft(mulHex(col, 0.85), [[-0.4, 0.04 * s + g + 0.003, 0.04 * s + g + 0.003, 0, 0], [-0.43, 0.04 * s + g + 0.004, 0.04 * s + g + 0.004, 0, 0]]);   // trouser cuff
  // shoe: upper, toe box, heel, sole
  const sole = ['merc', 'tech', 'armored', 'robber', 'security', 'specialist', 'gang'].includes(S.role) ? 0x0e0e10 : S.shoe === 0xe6e4de ? 0xf4f4f0 : 0x2a2622;
  const h = boot ? 0.05 : 0.044, w = 0.047 * s;
  a.ell(S.shoe, 0, -0.425, -0.034, w, h, 0.115);                                                                        // upper
  a.ell(S.shoe, 0, -0.438, -0.115, w * 0.94, h * 0.7, 0.07);                                                            // toe box
  a.ell(mulHex(S.shoe, 1.15), 0, -0.4, -0.01, w * 0.85, 0.03, 0.05);                                                      // tongue / instep
  a.ell(S.shoe, 0, -0.43, 0.052, w * 0.92, h * 0.95, 0.04);                                                              // heel counter
  a.box(sole, 0, -0.465, -0.045, w * 2 * 1.04, 0.014, 0.25, 0, 0, 0);                                                    // sole
  a.box(sole, 0, -0.462, 0.048, w * 2 * 0.9, 0.024, 0.05);                                                               // heel
  if (boot) { a.loft(S.shoe, [[-0.36, 0.05 * s, 0.05 * s, 0, 0.004], [-0.4, 0.056 * s, 0.058 * s, 0, 0.004], [-0.44, 0.052 * s, 0.056 * s, 0, 0.0]]); if (!lo) for (let i = 0; i < 3; i++) a.box(0x9a9a9a, 0, -0.375 - i * 0.02, -0.056 * s, 0.014, 0.008, 0.008); }
  else if (!lo) { a.box(0xf2f2ee, 0, -0.41, -0.04 + 0.0, w * 2 * 0.92, 0.004, 0.14); for (let i = 0; i < 3; i++) a.box(0xe8e8e8, 0, -0.41, -0.07 - i * 0.018, w * 0.8, 0.004, 0.006); }   // laces
  if (['merc', 'tech', 'armored'].includes(S.role)) a.box(S.plates ?? 0x3a3f36, 0, -0.03, -0.062 * s, 0.1 * s, 0.1, 0.04);                       // knee pad
  return a.done();
}

// =============================================================================
// variant cache (bounded) + materials
// =============================================================================
function fabricNormal() {      // shared procedural cloth normal map: weave + soft diagonal wrinkles
  const N = 128, h = new Float32Array(N * N), rnd = rngOf(7);
  const wr = []; for (let i = 0; i < 9; i++) wr.push([rnd() * N, rnd() * N, 0.6 + rnd() * 1.4, 6 + rnd() * 10]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = (Math.sin(x * 1.57) * Math.sin(y * 1.57)) * 0.22 + (rnd() - 0.5) * 0.18;
    for (const [cx, cy, a, w] of wr) { const dx = ((x - cx + N * 1.5) % N) - N / 2, dy = ((y - cy + N * 1.5) % N) - N / 2, d = (dx * 0.8 + dy * 0.6); v += Math.exp(-(d * d) / (w * w * 0.5)) * 0.35 * Math.sin((dx * 0.6 - dy * 0.8) * 0.1 + a); }
    h[y * N + x] = v;
  }
  const px = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const L = h[y * N + (x + N - 1) % N], R = h[y * N + (x + 1) % N], U = h[((y + N - 1) % N) * N + x], D = h[((y + 1) % N) * N + x];
    let nx = (L - R) * 1.3, ny = (U - D) * 1.3, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const o = (y * N + x) * 4; px[o] = (nx * 0.5 + 0.5) * 255; px[o + 1] = (ny * 0.5 + 0.5) * 255; px[o + 2] = (nz * 0.5 + 0.5) * 255; px[o + 3] = 255;
  }
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}
export const MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84, metalness: 0.04, normalMap: fabricNormal(), normalScale: new THREE.Vector2(0.55, 0.55) });
export const GLOW = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
const PHONE_G = new THREE.BoxGeometry(0.07, 0.13, 0.012), PHONE_M = new THREE.MeshBasicMaterial({ color: 0x9fe8ff });
const CANE_G = new THREE.CylinderGeometry(0.012, 0.012, 0.85, 5).translate(0, -0.42, 0), CANE_M = new THREE.MeshStandardMaterial({ color: 0x4a3322, roughness: 0.8 });

const CACHE = { body: new Map(), head: new Map(), glow: new Map(), arm: new Map(), fore: new Map(), thigh: new Map(), shin: new Map() };
const LIMIT = { body: 220, head: 220, glow: 24, arm: 130, fore: 190, thigh: 130, shin: 130 };
const BODY_ACC = ['backpack', 'duffel', 'bag', 'briefcase', 'scarf', 'chain', 'pouches', 'pack', 'badge', 'pauldrons'];
const HEAD_ACC = ['glasses', 'shades', 'beard', 'scar', 'earpiece', 'headband', 'bandana', 'phones'];
const specKey = (S, part) => {
  const sl = armSleeve(S), skirty = S.role === 'skirt' || S.role === 'dress';
  switch (part) {
    case 'body': return JSON.stringify([S.role, S.female, S.bw, S.ft, S.top, S.bot, S.jacket, S.hood, S.vest, S.coat, S.apron, S.dress, S.skirt, S.tie, S.plates, S.sash, S.gang, S.leader, S.skin, S.hawaii, S.logo, S.stoop, S.acc.filter((x) => BODY_ACC.includes(x))]);
    case 'head': return JSON.stringify([S.female, S.skin, S.hair, S.hairStyle, S.hat, S.beanie, S.mask, S.helmet, S.visor == null, S.role, S.fw, S.fl, S.jaw, S.nose, S.brow, S.eyeC, S.lip, S.stub, S.hatLogo, S.acc.filter((x) => HEAD_ACC.includes(x)), S.gang, S.sash]);
    case 'glow': return `${S.visor}:${S.role}`;
    case 'arm': return JSON.stringify([S.role, sl, S.bw, S.arm, S.skin, S.plates, S.hawaii, shortSleeve(S), S.logo?.c1]);
    case 'fore': return JSON.stringify([S.role, sl, S.skin, S.bw, S.arm, S.acc.includes('gloves'), S.acc.includes('wraps'), S.hawaii]);
    case 'thigh': return JSON.stringify([S.role, S.female, S.bw, S.arm, skirty ? S.skin : S.role === 'suit' ? S.jacket : S.bot, S.vest, S.plates]);
    default: return JSON.stringify([S.role, S.bw, S.arm, skirty ? S.skin : S.role === 'suit' ? S.jacket : S.bot, S.shoe, S.plates]);
  }
};
function variantPart(part, S, build, extra = '') {
  const m = CACHE[part], key = specKey(S, part) + extra;
  let g = m.get(key);
  if (!g) {
    if (m.size >= LIMIT[part] * (extra.includes('L') ? 1 : 1)) { const ks = [...m.keys()].filter((k) => k.endsWith(':L') === extra.endsWith(':L')); g = m.get(ks[(Math.random() * ks.length) | 0]); return g; }   // capped: reuse a random existing look
    g = build(); m.set(key, g);
  }
  return g;
}
export const cacheStats = () => Object.fromEntries(Object.entries(CACHE).map(([k, v]) => [k, v.size]));
export const cacheBytes = () => ({ MB: +(STAT.bytes / 1048576).toFixed(2), verts: STAT.verts, geos: STAT.geos });
export function disposeNpcCache() { for (const m of Object.values(CACHE)) { for (const g of m.values()) g.dispose(); m.clear(); } }

// =============================================================================
// rig
// =============================================================================
const EMPTY = new THREE.BufferGeometry();
export function makeRig() {
  const mk = (geo = null, mat = MAT) => { const o = new THREE.Mesh(geo || EMPTY, mat); o.frustumCulled = true; return o; };
  const root = new THREE.Group(), torso = new THREE.Group(), neck = new THREE.Group();
  torso.position.y = J.waist; neck.position.y = J.neck - J.waist;
  const body = mk(), head = mk(), glow = mk(null, GLOW);
  neck.add(head, glow); torso.add(body, neck);
  const arms = [-1, 1].map((sd) => {
    const sh = new THREE.Group(), el = new THREE.Group(), up = mk(), fo = mk();
    sh.position.set(sd * 0.2, J.shoulder - J.waist, 0); el.position.y = -J.upper;
    sh.add(up, el); el.add(fo); torso.add(sh); return { sh, el, up, fo, side: sd };
  });
  const legs = [-1, 1].map((sd) => {
    const hip = new THREE.Group(), kn = new THREE.Group(), th = mk(), sn = mk();
    hip.position.set(sd * 0.09, J.hip, 0); kn.position.y = -J.thigh;
    hip.add(th, kn); kn.add(sn); root.add(hip); return { hip, kn, th, sn, side: sd };
  });
  root.add(torso);
  const gun = new THREE.Mesh(EMPTY, MAT); gun.visible = false; arms[1].el.add(gun);
  const phone = new THREE.Mesh(PHONE_G, PHONE_M); phone.position.set(0, -J.fore - 0.02, -0.05); phone.visible = false; arms[1].el.add(phone);
  const cane = new THREE.Mesh(CANE_G, CANE_M); cane.position.set(0, -J.fore - 0.03, 0); cane.visible = false; arms[0].el.add(cane);
  return { root, torso, neck, body, head, glow, arms, legs, phone, cane, gun, S: null, cur: null, lo: false };
}

function fitGeo(rig, S, lo) {
  const L = lo ? ':L' : '';
  rig.body.geometry = variantPart('body', S, () => bodyGeo(S, lo), L);
  rig.head.geometry = variantPart('head', S, () => headGeo(S, lo), L);
  for (const a of rig.arms) {
    const sd = a.side;
    a.up.geometry = variantPart('arm', S, () => armGeo(S, sd, lo), ':' + sd + L);
    a.fo.geometry = variantPart('fore', S, () => foreGeo(S, sd, lo), ':' + sd + L);
  }
  for (const l of rig.legs) {
    l.th.geometry = variantPart('thigh', S, () => thighGeo(S, lo), L);
    l.sn.geometry = variantPart('shin', S, () => shinGeo(S, lo), L);
  }
  rig.lo = lo;
}
/** distance LOD: simplified geometry (fewer segments, no facial / finger detail) beyond ~40 m */
export function lodRig(rig, lo) { if (rig.S && rig.lo !== lo) fitGeo(rig, rig.S, lo); }

/** swap a rig's geometry to the look `S` (shared geometry; no allocation once warm) */
export function dressRig(rig, S) {
  rig.S = S;
  fitGeo(rig, S, false);
  rig.glow.geometry = S.visor != null ? variantPart('glow', S, () => glowGeo(S)) : EMPTY;
  rig.glow.visible = S.visor != null;
  for (const a of rig.arms) a.sh.position.x = a.side * shoulderX(S);
  for (const l of rig.legs) l.hip.position.x = l.side * (0.07 + 0.022 * S.bw);
  const gg = S.gun ? gunGeo(S.gun, S.visor) : null;
  rig.gun.geometry = gg || EMPTY; rig.gun.visible = !!gg;
  rig.cane.visible = !!S.cane;
  rig.phone.visible = false;
  rig.root.scale.set(1, S.hs, 1);
  rig.torso.scale.set(1, 1, 1);
  return rig;
}

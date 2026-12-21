import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvas2d, tex, makeRng, normalFromHeight } from '../../gfx.js';
import { fbm, ridged, texSet } from '../stage.js';

// ---------------------------------------------------------------------------
// Set-dressing kit shared by the Chapter 1 locations (desert, camp, cave,
// mansion, Stark Industries). Everything here is about drawing a lot of
// detail with few draw calls and a light budget that follows the preset:
//   Batch       collects [geometry, material, matrix] (or whole prop groups)
//               and merges them per material and per spatial cell, so a camp
//               of 300 props is ~10 draw calls and off-screen cells cull
//   scatter     chunked InstancedMesh for repeated vegetation/rocks with a
//               per-chunk draw distance
//   LightPool   N real point lights shared by many "virtual" practicals: each
//               frame the lights move to the virtual lights nearest the camera
//               (constant light count = no shader recompiles, and the cost
//               stays at the preset's budget instead of one light per bulb)
//   detail()    density / budget scalars for the current preset
//   mountains   layered far ridgelines with aerial perspective (1 draw each)
// ---------------------------------------------------------------------------

// ---------- preset scalars ----------
const DENSITY = { min: 0.35, low: 0.6, medium: 0.8, high: 1 };
const LIGHTS = { min: 3, low: 5, medium: 7, high: 9 };
export function detail(mission) {
  const q = mission.story.quality;
  const key = q.key;
  return {
    key,
    p: q.p,
    density: DENSITY[key] ?? 0.8,
    lights: LIGHTS[key] ?? 6,
    shadows: !!q.p.shadows,
    hi: key === 'high',
    lo: key === 'min' || key === 'low',
    min: key === 'min',
    // scales draw distances of small clutter
    dist: (q.p.detailDist || 400) / 700,
  };
}

export const T = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));

// strip a geometry to position/normal/uv(/color), non-indexed, ready to merge
function prep(geo, keepColor) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', ...(keepColor ? ['color'] : [])].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.attributes.normal) g.computeVertexNormals();
  if (keepColor && !g.attributes.color) {
    const c = new Float32Array(g.attributes.position.count * 3).fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  return g;
}

// ---------------------------------------------------------------------------
export class Batch {
  // cell: spatial grid size (m) for culling, 0 = one chunk; maxDist: hide a
  // chunk when the camera is farther than this from its bounds (0 = never)
  constructor({ cell = 0, maxDist = 0 } = {}) {
    this.cell = cell;
    this.maxDist = maxDist;
    this.groups = new Map();   // key -> { mat, cast, list }
  }
  add(geo, mat, matrix, { cast = true, receive = true } = {}) {
    let cx = 0, cz = 0;
    if (this.cell) {
      const e = matrix.elements;
      cx = Math.floor(e[12] / this.cell); cz = Math.floor(e[14] / this.cell);
    }
    const key = `${mat.uuid}|${cast ? 1 : 0}|${receive ? 1 : 0}|${cx},${cz}`;
    let g = this.groups.get(key);
    if (!g) { g = { mat, cast, receive, list: [] }; this.groups.set(key, g); }
    g.list.push([geo, matrix]);
    return this;
  }
  // add every mesh of a prop group (as built at the origin) under `matrix`
  addObject(obj, matrix, opts = {}) {
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh) return;
      const m = new THREE.Matrix4().multiplyMatrices(matrix, o.matrixWorld);
      const mats = Array.isArray(o.material) ? null : o.material;
      if (!mats) return;
      this.add(o.geometry, mats, m, { cast: opts.cast ?? o.castShadow, receive: opts.receive ?? true });
    });
    return this;
  }
  build(parent, { name = 'batch' } = {}) {
    const out = [];
    for (const g of this.groups.values()) {
      const keepColor = !!g.mat.vertexColors;
      const geos = g.list.map(([geo, m]) => { const x = prep(geo, keepColor); x.applyMatrix4(m); return x; });
      const merged = mergeGeometries(geos);
      for (const x of geos) x.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, g.mat);
      mesh.name = name;
      mesh.castShadow = g.cast;
      mesh.receiveShadow = g.receive;
      mesh.matrixAutoUpdate = false;
      if (this.maxDist) mesh.userData.maxDist = this.maxDist;
      parent.add(mesh);
      out.push(mesh);
    }
    this.groups.clear();
    return out;
  }
}

// hide meshes whose bounding sphere is farther than userData.maxDist
export function distanceCuller(mission, meshes) {
  const live = meshes.filter((m) => m.userData.maxDist);
  if (!live.length) return;
  let k = 0;
  mission.onUpdate(() => {
    if ((k++ & 7) !== 0) return;   // every 8th frame is plenty
    const c = mission.camera.position;
    for (const m of live) {
      const s = m.geometry.boundingSphere;
      const d = Math.hypot(s.center.x - c.x, s.center.y - c.y, s.center.z - c.z) - s.radius;
      m.visible = d < m.userData.maxDist;
    }
  });
}

// ---------------------------------------------------------------------------
// Chunked instancing: matrices bucketed by cell, one InstancedMesh per cell.
// ---------------------------------------------------------------------------
export function scatter(parent, geo, mat, matrices, { cell = 160, cast = false, receive = true, maxDist = 0, name = 'scatter' } = {}) {
  const cells = new Map();
  const v = new THREE.Vector3();
  for (const m of matrices) {
    v.setFromMatrixPosition(m);
    const key = `${Math.floor(v.x / cell)},${Math.floor(v.z / cell)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(m);
  }
  const out = [];
  for (const list of cells.values()) {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = cast;
    im.receiveShadow = receive;
    im.name = name;
    if (maxDist) {
      im.userData.maxDist = maxDist;
      // InstancedMesh culling uses its own sphere; expose it like a geometry's
      im.geometry = geo;
      im.userData.sphere = im.boundingSphere;
    }
    parent.add(im);
    out.push(im);
  }
  return out;
}
export function instanceCuller(mission, meshes) {
  const live = meshes.filter((m) => m.userData.maxDist);
  if (!live.length) return;
  let k = 0;
  mission.onUpdate(() => {
    if ((k++ & 7) !== 0) return;
    const c = mission.camera.position;
    for (const m of live) {
      const s = m.boundingSphere;
      const d = Math.hypot(s.center.x - c.x, s.center.y - c.y, s.center.z - c.z) - s.radius;
      m.visible = d < m.userData.maxDist;
    }
  });
}

// ---------------------------------------------------------------------------
// LightPool — a fixed number of PointLights serving many virtual lights.
// ---------------------------------------------------------------------------
export class LightPool {
  constructor(mission, size) {
    this.mission = mission;
    this.virt = [];
    this.real = [];
    for (let i = 0; i < size; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 10, 1.6);
      l.userData.pooled = true;
      mission.scene.add(l);
      this.real.push(l);
    }
    this._order = [];
    mission.onUpdate(() => this.update());
  }
  // { pos, color, intensity, distance, decay, flicker } — returns the record
  // (its intensity/color can be changed later; `on` toggles it)
  add(pos, { color = 0xffb070, intensity = 20, distance = 14, decay = 1.6, flicker = 0 } = {}) {
    const v = { pos: pos.clone(), color: new THREE.Color(color), intensity, distance, decay, flicker, on: true, seed: Math.random() * 100 };
    this.virt.push(v);
    return v;
  }
  update() {
    const c = this.mission.camera.position, t = this.mission.time;
    const o = this._order;
    o.length = 0;
    for (const v of this.virt) {
      if (!v.on || v.intensity <= 0) continue;
      v._d = v.pos.distanceToSquared(c) / (v.distance * v.distance);
      o.push(v);
    }
    o.sort((a, b) => a._d - b._d);
    const n = this.real.length;
    // the last slots fade out with distance so swaps are not visible pops
    const edge = o.length > n ? Math.sqrt(o[n]._d) : 1e9;
    for (let i = 0; i < n; i++) {
      const l = this.real[i], v = o[i];
      if (!v) { l.intensity = 0; continue; }
      l.position.copy(v.pos);
      l.color.copy(v.color);
      l.distance = v.distance;
      l.decay = v.decay;
      let k = 1;
      if (edge < 1e8) k = THREE.MathUtils.clamp((edge - Math.sqrt(v._d)) / Math.max(0.35, edge * 0.25), 0, 1);
      let f = 1;
      if (v.flicker) {
        const s = v.seed;
        const nn = Math.sin(t * 13.1 + s) * 0.5 + Math.sin(t * 7.3 + s * 3) * 0.3 + Math.sin(t * 31 + s) * 0.2;
        f = 1 - v.flicker * 0.5 + nn * v.flicker * 0.5;
      }
      l.intensity = v.intensity * f * k;
    }
  }
}

// ---------------------------------------------------------------------------
// Vertex-coloured vegetation (one material for every plant: instancing-ready)
// ---------------------------------------------------------------------------
function paint(g, col) {
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
function mergeColored(list) {
  const geos = list.map((g) => {
    const x = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(x.attributes)) if (!['position', 'normal', 'color'].includes(k)) x.deleteAttribute(k);
    return x;
  });
  const m = mergeGeometries(geos);
  m.computeBoundingSphere();
  return m;
}
// a tapered branch from a to b (radial sides, flat-ish shading)
function limb(a, b, r0, r1, col, sides = 4) {
  const d = new THREE.Vector3().subVectors(b, a);
  const L = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, L, sides, 1, true);
  g.translate(0, L / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  g.applyQuaternion(q);
  g.translate(a.x, a.y, a.z);
  return paint(g, col);
}
function blob(p, r, sy, col, seed, det = 0) {
  const g = new THREE.IcosahedronGeometry(r, det);
  const pa = g.attributes.position;
  for (let i = 0; i < pa.count; i++) {
    const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
    const k = 0.75 + vn3(x * 3 + seed, y * 3, z * 3) * 0.5;
    pa.setXYZ(i, x * k, y * k * sy, z * k);
  }
  g.computeVertexNormals();
  g.translate(p.x, p.y, p.z);
  return paint(g, col);
}
const vn3 = (x, y, z) => fbm(x + z * 0.7, y - z * 0.3, 2);

export function vegetationMaterial({ rough = 0.95 } = {}) {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: rough, metalness: 0, side: THREE.DoubleSide });
}

// dry desert shrub: forked twigs with sparse grey-olive leaf clumps
export function shrubGeometry(seed = 1, { size = 1, leaf = 0x6f6a48, wood = 0x4a3a2a, leafy = 0.6 } = {}) {
  const rng = makeRng(seed * 131 + 7);
  const parts = [];
  const cw = new THREE.Color(wood), cl = new THREE.Color(leaf);
  const n = 7 + Math.floor(rng() * 5);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, up = 0.35 + rng() * 0.6;
    const L = (0.35 + rng() * 0.5) * size;
    const dir = new THREE.Vector3(Math.cos(a) * (1 - up), up, Math.sin(a) * (1 - up)).normalize();
    const a0 = new THREE.Vector3(0, 0, 0);
    const b0 = dir.clone().multiplyScalar(L);
    parts.push(limb(a0, b0, 0.022 * size, 0.01 * size, cw, 3));
    // fork
    const d2 = dir.clone().add(new THREE.Vector3((rng() - 0.5), rng() * 0.4, (rng() - 0.5))).normalize();
    const c0 = b0.clone().add(d2.multiplyScalar(L * 0.55));
    parts.push(limb(b0, c0, 0.01 * size, 0.004 * size, cw, 3));
    if (rng() < leafy) {
      const t = cl.clone().offsetHSL((rng() - 0.5) * 0.03, 0, (rng() - 0.5) * 0.08);
      parts.push(blob(c0, (0.12 + rng() * 0.12) * size, 0.7, t, seed + i, 0));
    }
  }
  return mergeColored(parts);
}

// clump of dry grass blades
export function grassGeometry(seed = 1, { size = 1, base = 0x8a7a48, tip = 0xc8b47a } = {}) {
  const rng = makeRng(seed * 71 + 3);
  const pos = [], col = [];
  const cb = new THREE.Color(base), ct = new THREE.Color(tip);
  const n = 9;
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = rng() * 0.12 * size;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = (0.25 + rng() * 0.35) * size;
    const lean = 0.08 + rng() * 0.25;
    const tx = x + Math.cos(a) * lean * h, tz = z + Math.sin(a) * lean * h;
    const w = 0.02 * size, px = -Math.sin(a) * w, pz = Math.cos(a) * w;
    pos.push(x - px, 0, z - pz, x + px, 0, z + pz, tx, h, tz);
    col.push(cb.r, cb.g, cb.b, cb.r, cb.g, cb.b, ct.r, ct.g, ct.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  // blades read better lit from above
  const nn = g.attributes.normal;
  for (let i = 0; i < nn.count; i++) { const y = nn.getY(i); nn.setXYZ(i, nn.getX(i) * 0.4, Math.abs(y) * 0.4 + 0.6, nn.getZ(i) * 0.4); }
  g.computeBoundingSphere();
  return g;
}

// gnarled desert tree (acacia-like umbrella crown, or bare/dead)
export function treeGeometry(seed = 1, { height = 4.5, dead = false, leaf = 0x5e6a3a, bark = 0x5a4632 } = {}) {
  const rng = makeRng(seed * 977 + 11);
  const parts = [];
  const cb = new THREE.Color(bark), cl = new THREE.Color(leaf);
  // trunk in 3 bent segments
  let p = new THREE.Vector3(0, 0, 0);
  let r = 0.16 * height / 4.5;
  const trunkTop = height * 0.45;
  const segs = 3;
  for (let i = 0; i < segs; i++) {
    const q = p.clone().add(new THREE.Vector3((rng() - 0.5) * 0.5, trunkTop / segs, (rng() - 0.5) * 0.5));
    parts.push(limb(p, q, r, r * 0.82, cb, 6));
    p = q; r *= 0.82;
  }
  const nb = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * Math.PI * 2 + rng() * 0.6;
    const spread = height * (0.3 + rng() * 0.25);
    const q = p.clone().add(new THREE.Vector3(Math.cos(a) * spread, height * (0.35 + rng() * 0.2), Math.sin(a) * spread));
    parts.push(limb(p, q, r * 0.8, r * 0.3, cb, 5));
    // twigs
    for (let k = 0; k < 2; k++) {
      const s = q.clone().add(new THREE.Vector3((rng() - 0.5) * spread * 0.7, rng() * height * 0.15, (rng() - 0.5) * spread * 0.7));
      parts.push(limb(q, s, r * 0.25, r * 0.08, cb, 3));
      if (!dead) parts.push(blob(s.clone().setY(s.y + 0.1), height * (0.09 + rng() * 0.05), 0.5, cl.clone().offsetHSL(0, 0, (rng() - 0.5) * 0.08), seed + i * 3 + k, 1));
    }
    if (!dead) for (let k = 0; k < 3; k++) parts.push(blob(q.clone().add(new THREE.Vector3((rng() - 0.5) * height * 0.22, 0.12 + rng() * 0.2, (rng() - 0.5) * height * 0.22)), height * (0.1 + rng() * 0.06), 0.5, cl.clone().offsetHSL(0, -0.05, (rng() - 0.5) * 0.06), seed + i * 7 + k, 1));
  }
  return mergeColored(parts);
}

// palm: curved ringed trunk + drooping frond blades
export function palmGeometry(seed = 1, { height = 9, lean = 0.6 } = {}) {
  const rng = makeRng(seed * 313 + 5);
  const parts = [];
  const bark = new THREE.Color(0x8a7458), bark2 = new THREE.Color(0x6a5640), leaf = new THREE.Color(0x3e5a2a), leaf2 = new THREE.Color(0x5a7038);
  const dir = rng() * Math.PI * 2;
  const segs = 10;
  let prev = new THREE.Vector3();
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const off = lean * height * 0.25 * t * t;
    const q = new THREE.Vector3(Math.cos(dir) * off, t * height, Math.sin(dir) * off);
    parts.push(limb(prev, q, 0.2 - 0.06 * (t - 1 / segs), 0.2 - 0.06 * t, i % 2 ? bark : bark2, 7));
    prev = q;
  }
  const top = prev;
  parts.push(blob(top, 0.32, 1, bark2, seed, 0));
  const nf = 11;
  for (let i = 0; i < nf; i++) {
    const a = (i / nf) * Math.PI * 2 + rng() * 0.3;
    const L = 3.2 + rng() * 1.2;
    const pts = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      pts.push(new THREE.Vector3(Math.cos(a) * L * t, 0.6 * t - 2.0 * t * t * (0.6 + rng() * 0.15), Math.sin(a) * L * t).add(top));
    }
    // frond as a strip of triangles with leaflets fanning sideways
    const pos = [], col = [];
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a));
    for (let k = 0; k < 6; k++) {
      const p0 = pts[k], p1 = pts[k + 1];
      const w0 = 0.55 * Math.sin(Math.PI * (k / 6)) + 0.05, w1 = 0.55 * Math.sin(Math.PI * ((k + 1) / 6)) + 0.05;
      const l0 = p0.clone().addScaledVector(side, w0).setY(p0.y - 0.2 * w0), r0 = p0.clone().addScaledVector(side, -w0).setY(p0.y - 0.2 * w0);
      const l1 = p1.clone().addScaledVector(side, w1).setY(p1.y - 0.2 * w1), r1 = p1.clone().addScaledVector(side, -w1).setY(p1.y - 0.2 * w1);
      for (const tri of [[p0, l0, l1], [p0, l1, p1], [p0, p1, r1], [p0, r1, r0]]) for (const v of tri) { pos.push(v.x, v.y, v.z); const c = k % 2 ? leaf : leaf2; col.push(c.r, c.g, c.b); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    parts.push(g);
  }
  return mergeColored(parts);
}

// rounded hedge / ornamental shrub
export function bushGeometry(seed = 1, { size = 1, color = 0x3f5a2c } = {}) {
  const rng = makeRng(seed * 37 + 1);
  const parts = [];
  const c = new THREE.Color(color);
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Vector3((rng() - 0.5) * size, size * (0.35 + rng() * 0.3), (rng() - 0.5) * size);
    parts.push(blob(p, size * (0.45 + rng() * 0.2), 0.8, c.clone().offsetHSL(0, 0, (rng() - 0.5) * 0.06), seed + i, 1));
  }
  return mergeColored(parts);
}

// ---------------------------------------------------------------------------
// Far mountain ridgelines: a ring strip shaded by the sun and faded into the
// horizon haze per layer (fog-free, so each layer keeps its own value).
// ---------------------------------------------------------------------------
export function mountainRing({ center = new THREE.Vector3(), radius = 1800, height = 300, seed = 1, segs = 360, rows = 7,
  color = 0x8a6a4c, haze = 0xd8c4a0, hazeK = 0.5, sunDir = new THREE.Vector3(0.5, 0.6, 0.3), sunColor = 0xfff0d8, base = -40, arc = null, snow = 0 } = {}) {
  const pos = [], idx = [], tv = [];
  const prof = (a) => {
    const x = Math.cos(a), z = Math.sin(a);
    const r1 = ridged(x * 2.2 + seed, z * 2.2 - seed, 5);
    const r2 = ridged(x * 6 + seed * 2, z * 6, 3);
    const big = fbm(x * 1.2 + seed * 3, z * 1.2, 3);
    return height * (0.25 + 0.75 * Math.pow(r1 * 0.75 + r2 * 0.25, 1.6) * (0.55 + big * 0.9));
  };
  const a0 = arc ? arc[0] : 0, a1 = arc ? arc[1] : Math.PI * 2;
  for (let i = 0; i <= segs; i++) {
    const a = a0 + (a1 - a0) * (i / segs);
    const top = prof(a);
    const ca = Math.cos(a), sa = Math.sin(a);
    for (let j = 0; j <= rows; j++) {
      const t = j / rows;
      // slope comes toward the viewer at the base; gullies wobble the rows
      const gully = (fbm(a * 30 + seed, t * 3, 3) - 0.5) * top * 0.35 * Math.sin(Math.PI * t);
      const r = radius - (1 - t) * top * 2.2 + gully;
      const y = base + (top - base) * Math.pow(t, 0.9) + (fbm(a * 55, t * 6 + seed, 2) - 0.5) * top * 0.12 * t * (1 - t) * 4;
      pos.push(center.x + ca * r, y, center.z + sa * r);
      tv.push(t);
    }
  }
  const R = rows + 1;
  for (let i = 0; i < segs; i++) for (let j = 0; j < rows; j++) {
    const a = i * R + j, b = (i + 1) * R + j;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(tv, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, fog: false,
    uniforms: {
      uCol: { value: new THREE.Color(color) }, uHaze: { value: new THREE.Color(haze) }, uK: { value: hazeK },
      uSun: { value: sunDir.clone().normalize() }, uSunCol: { value: new THREE.Color(sunColor) }, uSnow: { value: snow },
    },
    vertexShader: `attribute float aT; varying float vT; varying vec3 vN; varying vec3 vW;
      void main(){ vT = aT; vN = normalize(normal); vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uCol, uHaze, uSun, uSunCol; uniform float uK, uSnow; varying float vT; varying vec3 vN; varying vec3 vW;
      float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main(){
        vec3 n = normalize(vN);
        // face the camera side (double sided strip)
        if (dot(n, normalize(cameraPosition - vW)) < 0.0) n = -n;
        float l = max(dot(n, uSun), 0.0);
        float strata = 0.92 + 0.08 * sin(vW.y * 0.35 + h2(floor(vW.xz * 0.02)) * 3.0);
        vec3 c = uCol * strata * (0.38 + 0.85 * l * uSunCol);
        c = mix(c, vec3(0.92, 0.9, 0.88), uSnow * smoothstep(0.82, 0.95, vT) * step(0.4, n.y));
        float hz = clamp(uK + (1.0 - vT) * 0.28, 0.0, 1.0);
        c = mix(c, uHaze, hz);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = -5;
  m.name = 'mountains';
  return m;
}

// ---------------------------------------------------------------------------
// Small procedural texture sets not in stage.js (canvas drawn: fast to build)
// ---------------------------------------------------------------------------
const kitTex = new Map();
function texPack(key, S, draw) {
  if (kitTex.has(key)) return kitTex.get(key);
  const [ca, ga] = canvas2d(S, S), [ch, gh] = canvas2d(S, S), [cr, gr] = canvas2d(S, S);
  const info = draw(ga, gh, gr, S) || {};
  const set = {
    map: tex(ca), normalMap: tex(normalFromHeight(ch, info.normal ?? 2), { srgb: false }), roughnessMap: tex(cr, { srgb: false }),
    roughness: info.roughness ?? 0.9, metalness: info.metalness ?? 0,
  };
  kitTex.set(key, set);
  return set;
}
function noiseLayer(g, S, base, alpha, n, rng, scaleMin = 1, scaleMax = 4) {
  g.globalAlpha = alpha;
  for (let i = 0; i < n; i++) {
    g.fillStyle = base[Math.floor(rng() * base.length)];
    const r = scaleMin + rng() * (scaleMax - scaleMin);
    g.fillRect(rng() * S, rng() * S, r, r);
  }
  g.globalAlpha = 1;
}
// corrugated metal sheet (vertical ribs), with paint/rust variants
export function corrugatedSet(variant = 'rust') {
  return texPack('corr' + variant, 256, (ga, gh, gr, S) => {
    const rng = makeRng(variant.length * 99 + 3);
    const base = { rust: '#7a5236', paint: '#6e7a62', blue: '#3e5a78', white: '#c8c8c0', tan: '#a08a68', red: '#8a3a2a' }[variant] || '#888';
    ga.fillStyle = base; ga.fillRect(0, 0, S, S);
    noiseLayer(ga, S, ['#2a1c14', '#9a6a40', '#5a3a24', '#b08860'], 0.18, 3000, rng, 1, 6);
    // rust streaks running down from seams
    for (let i = 0; i < 40; i++) {
      const x = rng() * S, w = 2 + rng() * 6, h = 30 + rng() * 140, y = rng() * S * 0.3;
      const g = ga.createLinearGradient(0, y, 0, y + h);
      g.addColorStop(0, `rgba(${90 + rng() * 40},${40 + rng() * 20},20,${0.3 + rng() * 0.35})`); g.addColorStop(1, 'rgba(90,50,20,0)');
      ga.fillStyle = g; ga.fillRect(x, y, w, h);
    }
    // ribs: sinusoidal height
    for (let x = 0; x < S; x++) { const v = 128 + Math.sin((x / S) * Math.PI * 2 * 16) * 110; gh.fillStyle = `rgb(${v},${v},${v})`; gh.fillRect(x, 0, 1, S); }
    // rib shading in albedo
    ga.globalAlpha = 0.25;
    for (let x = 0; x < S; x++) { const v = Math.sin((x / S) * Math.PI * 2 * 16); ga.fillStyle = v > 0 ? '#fff' : '#000'; ga.globalAlpha = Math.abs(v) * 0.12; ga.fillRect(x, 0, 1, S); }
    ga.globalAlpha = 1;
    gr.fillStyle = variant === 'rust' ? '#d8d8d8' : '#a0a0a0'; gr.fillRect(0, 0, S, S);
    noiseLayer(gr, S, ['#fff', '#888'], 0.3, 800, rng, 2, 10);
    return { normal: 3, roughness: 1, metalness: variant === 'rust' ? 0.35 : 0.55 };
  });
}
// gravel / stony ground
export function gravelSet() {
  return texPack('gravel', 256, (ga, gh, gr, S) => {
    const rng = makeRng(77);
    ga.fillStyle = '#8a7458'; ga.fillRect(0, 0, S, S);
    gh.fillStyle = '#404040'; gh.fillRect(0, 0, S, S);
    for (let i = 0; i < 1400; i++) {
      const x = rng() * S, y = rng() * S, r = 1 + Math.pow(rng(), 2) * 6;
      const v = 80 + rng() * 120;
      ga.fillStyle = `rgb(${v + 20},${v},${v - 20})`;
      ga.beginPath(); ga.ellipse(x, y, r, r * (0.6 + rng() * 0.4), rng() * 3, 0, 7); ga.fill();
      const gg = gh.createRadialGradient(x, y, 0, x, y, r);
      gg.addColorStop(0, '#fff'); gg.addColorStop(1, '#404040');
      gh.fillStyle = gg; gh.beginPath(); gh.arc(x, y, r, 0, 7); gh.fill();
    }
    gr.fillStyle = '#e0e0e0'; gr.fillRect(0, 0, S, S);
    return { normal: 2.5, roughness: 1 };
  });
}
// tarmac with cracks/patches (industrial yards, driveways)
export function tarmacSet() {
  return texPack('tarmac', 512, (ga, gh, gr, S) => {
    const rng = makeRng(5);
    ga.fillStyle = '#3a3a3a'; ga.fillRect(0, 0, S, S);
    noiseLayer(ga, S, ['#2a2a2a', '#4a4a48', '#555350', '#222'], 0.5, 9000, rng, 1, 3);
    // patches + oil stains
    for (let i = 0; i < 10; i++) { ga.fillStyle = `rgba(${30 + rng() * 20},${30 + rng() * 20},${30 + rng() * 20},0.5)`; ga.fillRect(rng() * S, rng() * S, 30 + rng() * 120, 20 + rng() * 80); }
    for (let i = 0; i < 14; i++) {
      const x = rng() * S, y = rng() * S, r = 8 + rng() * 30;
      const gg = ga.createRadialGradient(x, y, 0, x, y, r); gg.addColorStop(0, 'rgba(10,10,12,0.45)'); gg.addColorStop(1, 'rgba(10,10,12,0)');
      ga.fillStyle = gg; ga.fillRect(x - r, y - r, r * 2, r * 2);
    }
    gh.fillStyle = '#808080'; gh.fillRect(0, 0, S, S);
    noiseLayer(gh, S, ['#a0a0a0', '#606060'], 0.6, 12000, rng, 1, 2);
    // cracks
    gh.strokeStyle = '#202020'; ga.strokeStyle = 'rgba(15,15,15,0.7)';
    for (let i = 0; i < 18; i++) {
      let x = rng() * S, y = rng() * S;
      gh.lineWidth = ga.lineWidth = 1 + rng();
      gh.beginPath(); ga.beginPath(); gh.moveTo(x, y); ga.moveTo(x, y);
      for (let k = 0; k < 8; k++) { x += (rng() - 0.5) * 40; y += (rng() - 0.5) * 40; gh.lineTo(x, y); ga.lineTo(x, y); }
      gh.stroke(); ga.stroke();
    }
    gr.fillStyle = '#d8d8d8'; gr.fillRect(0, 0, S, S);
    noiseLayer(gr, S, ['#909090', '#fff'], 0.4, 3000, rng, 2, 8);
    return { normal: 1.6, roughness: 1 };
  });
}
// stone cladding / travertine tiles
export function stoneSet(variant = 'travertine') {
  return texPack('stone' + variant, 512, (ga, gh, gr, S) => {
    const rng = makeRng(variant === 'slate' ? 91 : 19);
    const pal = variant === 'slate' ? ['#4a4c50', '#3c3e42', '#55575a', '#46484c'] : ['#d8ccb4', '#cfc2a8', '#e0d6c0', '#c8bba0'];
    gh.fillStyle = '#fff'; gh.fillRect(0, 0, S, S);
    const rows = variant === 'slate' ? 8 : 4;
    const rh = S / rows;
    for (let r = 0; r < rows; r++) {
      let x = r % 2 ? -rh : 0;
      while (x < S) {
        const w = rh * (variant === 'slate' ? 1.2 + rng() * 1.8 : 2);
        ga.fillStyle = pal[Math.floor(rng() * pal.length)];
        ga.fillRect(x, r * rh, w, rh);
        // vein / pores
        ga.globalAlpha = 0.25;
        for (let k = 0; k < 40; k++) { ga.fillStyle = rng() < 0.5 ? '#000' : '#fff'; ga.fillRect(x + rng() * w, r * rh + rng() * rh, 1 + rng() * 3, 1); }
        ga.globalAlpha = 1;
        gh.fillStyle = '#303030'; gh.fillRect(x, r * rh, 2, rh); gh.fillRect(x, r * rh, w, 2);
        ga.fillStyle = 'rgba(40,36,30,0.5)'; ga.fillRect(x, r * rh, 2, rh); ga.fillRect(x, r * rh, w, 2);
        x += w;
      }
    }
    gr.fillStyle = variant === 'slate' ? '#c0c0c0' : '#909090'; gr.fillRect(0, 0, S, S);
    return { normal: 1.2, roughness: 1 };
  });
}
// lawn grass
export function lawnSet() {
  return texPack('lawn', 256, (ga, gh, gr, S) => {
    const rng = makeRng(23);
    ga.fillStyle = '#4a6a2e'; ga.fillRect(0, 0, S, S);
    noiseLayer(ga, S, ['#3a5a24', '#5a7a36', '#6a8a40', '#2e4a1e'], 0.6, 16000, rng, 1, 2);
    gh.fillStyle = '#808080'; gh.fillRect(0, 0, S, S);
    noiseLayer(gh, S, ['#fff', '#000'], 0.5, 16000, rng, 1, 2);
    gr.fillStyle = '#f0f0f0'; gr.fillRect(0, 0, S, S);
    return { normal: 1.5, roughness: 1 };
  });
}
// building facade panels (corporate cladding with seams)
export function panelSet(variant = 'metal') {
  return texPack('panel' + variant, 256, (ga, gh, gr, S) => {
    const rng = makeRng(variant.length * 13);
    const base = { metal: '#8a9096', dark: '#3a3e44', white: '#d8dadc', concrete: '#9a9890' }[variant] || '#888';
    ga.fillStyle = base; ga.fillRect(0, 0, S, S);
    noiseLayer(ga, S, ['#000', '#fff'], 0.05, 4000, rng, 1, 4);
    gh.fillStyle = '#c0c0c0'; gh.fillRect(0, 0, S, S);
    const n = 4;
    for (let i = 0; i <= n; i++) {
      gh.fillStyle = '#202020'; gh.fillRect(i * S / n - 1, 0, 2, S); gh.fillRect(0, i * S / (n / 2) - 1, S, 2);
      ga.fillStyle = 'rgba(0,0,0,0.35)'; ga.fillRect(i * S / n - 1, 0, 2, S); ga.fillRect(0, i * S / (n / 2) - 1, S, 2);
    }
    // weathering streaks below seams
    for (let i = 0; i < 30; i++) { ga.fillStyle = 'rgba(30,30,30,0.08)'; ga.fillRect(rng() * S, rng() * S, 2 + rng() * 3, 20 + rng() * 60); }
    gr.fillStyle = variant === 'metal' ? '#707070' : '#b0b0b0'; gr.fillRect(0, 0, S, S);
    return { normal: 1.2, roughness: 1, metalness: variant === 'metal' || variant === 'dark' ? 0.6 : 0 };
  });
}
// material from a kit texture set; scale = metres per tile
export function kitMat(set, { color = 0xffffff, scale = 2, roughness, metalness, ...rest } = {}) {
  const clone = (t) => { const c = t.clone(); c.needsUpdate = true; c.repeat.set(1 / scale, 1 / scale); return c; };
  return new THREE.MeshStandardMaterial({
    color, map: clone(set.map), normalMap: clone(set.normalMap), roughnessMap: clone(set.roughnessMap),
    roughness: roughness ?? set.roughness, metalness: metalness ?? set.metalness, ...rest,
  });
}
export { texSet };

// emissive sign / label texture
export function signTexture(lines, { w = 512, h = 128, bg = '#101418', fg = '#f0f2f4', font = 'bold 72px Arial', align = 'center', stripe = null } = {}) {
  const [c, g] = canvas2d(w, h);
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (stripe) {
    // hazard stripes along the bottom
    for (let x = -h; x < w + h; x += 28) { g.fillStyle = stripe[0]; g.beginPath(); g.moveTo(x, h); g.lineTo(x + 14, h); g.lineTo(x + 26, h - 12); g.lineTo(x + 12, h - 12); g.fill(); }
  }
  g.fillStyle = fg; g.textAlign = align; g.textBaseline = 'middle';
  const L = Array.isArray(lines) ? lines : [lines];
  const fonts = Array.isArray(font) ? font : L.map(() => font);
  L.forEach((t, i) => { g.font = fonts[i] || fonts[0]; g.fillText(t, align === 'center' ? w / 2 : 16, h * (i + 0.5) / L.length + (stripe ? -6 : 0)); });
  return tex(c, { repeat: false });
}

// sagging cable between two points (thin tube), pushed into a batch
export function cable(batch, mat, a, b, { sag = 0.4, r = 0.012, seg = 10 } = {}) {
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    pts.push(new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -Math.sin(Math.PI * t) * sag, 0)));
  }
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, 3, false);
  batch.add(g, mat, new THREE.Matrix4(), { cast: false });
}

// additive light shaft (fake volumetric beam) from `top` to `bottom`
export function lightShaft({ top, bottom, r0 = 0.6, r1 = 2.0, color = 0xffe0b0, opacity = 0.12 }) {
  const d = new THREE.Vector3().subVectors(bottom, top);
  const L = d.length();
  const g = new THREE.CylinderGeometry(r0, r1, L, 20, 6, true);
  g.translate(0, -L / 2, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    uniforms: { uCol: { value: new THREE.Color(color) }, uOp: { value: opacity }, uTime: { value: 0 }, uL: { value: L } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying float vY; varying vec3 vP;
      void main(){ vY = -position.y; vP = position; vec4 w = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uCol; uniform float uOp, uTime, uL; varying vec3 vN; varying vec3 vV; varying float vY; varying vec3 vP;
      void main(){
        float edge = pow(abs(dot(normalize(vN), vV)), 1.5);
        float t = vY / uL;
        float fall = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.7, 1.0, t));
        float motes = 0.85 + 0.15 * sin(vP.x * 9.0 + uTime * 0.7) * sin(vP.z * 7.0 - uTime * 0.5 + vP.y * 3.0);
        gl_FragColor = vec4(uCol * edge * fall * motes * uOp, 1.0);
      }`,
  });
  const m = new THREE.Mesh(g, mat);
  m.position.copy(top);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), d.normalize());
  m.renderOrder = 5;
  m.frustumCulled = true;
  return m;
}

// soft blob texture for particles / glows
let _soft = null;
export function softTexture() {
  if (_soft) return _soft;
  const [c, g] = canvas2d(64, 64);
  const gg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gg.addColorStop(0, 'rgba(255,255,255,1)'); gg.addColorStop(0.4, 'rgba(255,255,255,0.45)'); gg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gg; g.fillRect(0, 0, 64, 64);
  _soft = tex(c, { repeat: false });
  return _soft;
}

// glow sprite (lamp heads seen from afar, cheap bloom source)
export function glowSprite(color = 0xffe0b0, size = 2, opacity = 0.8) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTexture(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, fog: true }));
  s.scale.setScalar(size);
  return s;
}

// drifting particle field around the camera (dust, sand, embers, sparks).
// count already scaled by the caller; wraps inside a box that follows the camera
export function driftField(mission, { count = 400, box = [60, 16, 60], color = 0xf0dcb0, size = 0.08, opacity = 0.4, wind = [2, 0, 0.6], ground = null, additive = false, sizeAtten = true } = {}) {
  const g = new THREE.BufferGeometry();
  const p = new Float32Array(count * 3);
  const rng = makeRng(count * 7 + 1);
  for (let i = 0; i < count; i++) { p[i * 3] = (rng() - 0.5) * box[0]; p[i * 3 + 1] = rng() * box[1]; p[i * 3 + 2] = (rng() - 0.5) * box[2]; }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const m = new THREE.PointsMaterial({ color, size, map: softTexture(), transparent: true, opacity, depthWrite: false, sizeAttenuation: sizeAtten, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 6;
  let init = false;
  mission.onUpdate((dt) => {
    const c = mission.camera.position;
    const gy = ground ? ground(c.x, c.z) : c.y - box[1] / 2;
    const a = g.attributes.position.array;
    const hx = box[0] / 2, hz = box[2] / 2;
    if (!init) { init = true; for (let i = 0; i < count; i++) { a[i * 3] += c.x; a[i * 3 + 1] += gy; a[i * 3 + 2] += c.z; } }
    const t = mission.time;
    for (let i = 0; i < count; i++) {
      let x = a[i * 3] + (wind[0] + Math.sin(i * 1.7 + t * 0.8) * 0.4) * dt, y = a[i * 3 + 1] + (wind[1] + Math.sin(i + t) * 0.15) * dt, z = a[i * 3 + 2] + wind[2] * dt;
      if (x - c.x > hx) x -= box[0]; else if (x - c.x < -hx) x += box[0];
      if (z - c.z > hz) z -= box[2]; else if (z - c.z < -hz) z += box[2];
      if (y - gy > box[1]) y -= box[1]; else if (y - gy < 0) y += box[1];
      a[i * 3] = x; a[i * 3 + 1] = y; a[i * 3 + 2] = z;
    }
    g.attributes.position.needsUpdate = true;
  });
  return pts;
}

// one shared light pool per mission, sized by the preset
export function lightPool(mission) {
  if (!mission._envPool) mission._envPool = new LightPool(mission, detail(mission).lights);
  return mission._envPool;
}

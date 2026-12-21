import * as THREE from 'three';
import { ENV } from '../shared.js';
import { audio } from '../audio.js';
import { MAX } from '../quality.js';
import { popOf, ZONE_PED, pedTimeFactor } from './population.js';

const _fe = new THREE.Euler();
const _rm = new THREE.Matrix4(), _rq = new THREE.Quaternion(), _rs = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _frustum = new THREE.Frustum(), _pv = new THREE.Matrix4(), _sph = new THREE.Sphere();
const NONE = [], _so = [];
const HASH = 4096, CELL = 2.5;
const hashCell = (ix, iz) => ((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0) & (HASH - 1);

// ---------------------------------------------------------------------------
// Pedestrian crowd: instanced humanoids skinned in the vertex shader.
//
// Bones: 0 torso · 1 head · 2/3 left upper/fore arm · 4/5 right upper/fore
// arm · 6/7 left thigh/shin · 8/9 right thigh/shin. Each vertex carries its
// bone id and a clothing part id (0 skin, 1 shirt, 2 pants/skirt, 3 shoes,
// 4 hair, 5 backpack). Animation is computed per instance from (phase, state, look).
//
// States: 0 walk · 1 idle/wait · 2 look up · 3 point · 4 run · 5 cheer · 6 phone
//         7 cower (crouched, arms over the head) · 8 knocked down (limp)
// ---------------------------------------------------------------------------
const PIV = {
  neck: [0, 1.5, 0], shL: [-0.19, 1.42, 0], shR: [0.19, 1.42, 0], elL: [-0.2, 1.15, 0], elR: [0.2, 1.15, 0],
  hipL: [-0.09, 0.92, 0], hipR: [0.09, 0.92, 0], knL: [-0.09, 0.5, 0], knR: [0.09, 0.5, 0],
};

function tagged(geo, bone, part) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  g.setAttribute('aBone', new THREE.BufferAttribute(new Float32Array(n).fill(bone), 1));
  g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
function limb(r0, r1, len) {
  // tapered capsule hanging down from the origin
  const pts = [];
  for (let i = 0; i <= 2; i++) { const a = -Math.PI / 2 + (i / 2) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r1, -len + Math.sin(a) * r1)); }
  for (let i = 0; i <= 2; i++) { const a = (i / 2) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r0, Math.sin(a) * r0)); }
  return new THREE.LatheGeometry(pts.map((p, i) => (i === 0 ? new THREE.Vector2(0.0001, p.y) : p)), 7);
}
function at(g, [x, y, z]) { return g.translate(x, y, z); }

function bodyGeometry(skirt) {
  const parts = [];
  // torso: elliptical lathe, shirt above the belt, pants below
  const prof = [[0.0001, 0.86], [0.16, 0.88], [0.17, 0.96], [0.15, 1.04], [0.17, 1.2], [0.19, 1.34], [0.2, 1.42], [0.12, 1.48], [0.06, 1.5]];
  const torso = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 10);
  torso.scale(1, 1, 0.62);
  const tg = tagged(torso, 0, 1);
  const pos = tg.attributes.position, part = tg.attributes.aPart;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 1.0) part.setX(i, 2);
  parts.push(tg);
  if (skirt) {
    const sk = new THREE.LatheGeometry([[0.0001, 0.98], [0.17, 0.98], [0.21, 0.8], [0.25, 0.6], [0.0001, 0.6]].map(([r, y]) => new THREE.Vector2(r, y)), 10);
    sk.scale(1, 1, 0.75);
    parts.push(tagged(sk, 0, 2));
  }
  // neck + head + hair
  parts.push(tagged(new THREE.CylinderGeometry(0.05, 0.055, 0.12, 8).translate(0, 1.53, 0), 1, 0));
  const head = new THREE.SphereGeometry(0.105, 10, 7);
  head.scale(0.88, 1.1, 1);
  parts.push(tagged(head.translate(0, 1.66, 0), 1, 0));
  const nose = new THREE.SphereGeometry(0.02, 4, 3).translate(0, 1.65, -0.1);
  parts.push(tagged(nose, 1, 0));
  const hair = new THREE.SphereGeometry(0.112, 10, 4, 0, Math.PI * 2, 0, Math.PI * 0.55);
  hair.scale(0.9, 1.05, 1.02);
  parts.push(tagged(hair.translate(0, 1.685, 0.008), 1, 4));
  // backpack / shoulder bag: shown only for pedestrians that carry one (collapsed otherwise)
  parts.push(tagged(new THREE.BoxGeometry(0.27, 0.34, 0.13).translate(0, 1.22, 0.17), 0, 5));
  // arms
  for (const [s, bu, bf] of [[-1, 2, 3], [1, 4, 5]]) {
    const sh = s < 0 ? PIV.shL : PIV.shR, el = s < 0 ? PIV.elL : PIV.elR;
    parts.push(tagged(at(limb(0.05, 0.042, 0.25), sh), bu, 1));
    parts.push(tagged(at(limb(0.04, 0.033, 0.22), el), bf, 0));
    parts.push(tagged(at(new THREE.SphereGeometry(0.045, 5, 4).scale(0.6, 1.2, 0.9), [el[0], el[1] - 0.27, 0]), bf, 0));
  }
  // legs
  for (const [s, bt, bs] of [[-1, 6, 7], [1, 8, 9]]) {
    const hp = s < 0 ? PIV.hipL : PIV.hipR, kn = s < 0 ? PIV.knL : PIV.knR;
    parts.push(tagged(at(limb(0.075, 0.058, 0.4), hp), bt, skirt ? 0 : 2));
    parts.push(tagged(at(limb(0.056, 0.042, 0.42), kn), bs, skirt ? 0 : 2));
    const foot = new THREE.SphereGeometry(0.06, 6, 4).scale(0.85, 0.55, 1.8);
    parts.push(tagged(at(foot, [kn[0], 0.04, -0.04]), bs, 3));
  }
  // merge
  let n = 0;
  for (const g of parts) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['aBone', 1], ['aPart', 1]]) {
    const a = new Float32Array(n * size);
    let o = 0;
    for (const g of parts) { a.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(a, size));
  }
  return out;
}

function crowdMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = ENV.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        #define COWER_LEAN -0.6
        #define COWER_HIP 1.6
        #define COWER_KNEE -2.1
        attribute float aBone; attribute float aPart;
        attribute vec4 aA;    // phase, state, speed, unused
        attribute vec4 aB;    // lookYaw, lookPitch, seed, unused
        attribute vec3 aShirt; attribute vec3 aPants; attribute vec4 aSkin;
        varying vec3 vCol;
        uniform float uTime;
        mat3 rx(float a){ float c=cos(a), s=sin(a); return mat3(1,0,0, 0,c,s, 0,-s,c); }
        mat3 ry(float a){ float c=cos(a), s=sin(a); return mat3(c,0,-s, 0,1,0, s,0,c); }
        mat3 rz(float a){ float c=cos(a), s=sin(a); return mat3(c,s,0, -s,c,0, 0,0,1); }
        vec3 rotAbout(vec3 p, vec3 piv, mat3 R) { return R * (p - piv) + piv; }`)
      .replace('#include <beginnormal_vertex>', `
        vec3 transformed = position;
        vec3 objectNormal2 = normal;
        float ph = aA.x, st = floor(aA.y + 0.5), sp = aA.z;
        float bone = floor(aBone + 0.5);
        float sw = 0.0, kneeL = 0.05, kneeR = 0.05, armSw = 0.0, elb = -0.2, lean = 0.0, bob = 0.0;
        float shLx = 0.0, shRx = 0.0, shLz = 0.06, shRz = -0.06, elL = -0.2, elR = -0.2, hipF = 0.0;
        float headP = aB.y, headY = aB.x;
        if (st < 0.5 || st > 3.5 && st < 4.5) {
          float amp = st > 3.5 ? 0.85 : 0.45;
          sw = sin(ph) * amp;
          kneeL = max(0.0, sin(ph + 1.3)) * (st > 3.5 ? 1.4 : 0.75) + 0.05;
          kneeR = max(0.0, sin(ph + 1.3 + 3.14159)) * (st > 3.5 ? 1.4 : 0.75) + 0.05;
          shLx = sin(ph) * amp * 0.75; shRx = -sin(ph) * amp * 0.75;
          elL = st > 3.5 ? -1.4 : -0.25 - max(0.0, sin(ph)) * 0.3;
          elR = st > 3.5 ? -1.4 : -0.25 - max(0.0, -sin(ph)) * 0.3;
          bob = abs(cos(ph)) * (st > 3.5 ? 0.06 : 0.03);
          lean = st > 3.5 ? 0.25 : 0.04;
        } else {
          float breathe = sin(uTime * 1.3 + aB.z * 9.0);
          lean = breathe * 0.01;
          shLz = 0.08 + breathe * 0.01; shRz = -0.08 - breathe * 0.01;
          if (st > 1.5 && st < 2.5) { lean = -0.08; }
          if (st > 2.5 && st < 3.5) { shRx = -2.5 + sin(uTime * 3.0 + aB.z * 5.0) * 0.08; elR = -0.05; shRz = -0.2; lean = -0.06; }
          if (st > 4.5 && st < 5.5) { float w = sin(uTime * 9.0 + aB.z * 4.0); shLx = -2.9; shRx = -2.9; shLz = 0.35 + w * 0.25; shRz = -0.35 - w * 0.25; elL = -0.3; elR = -0.3; bob = max(0.0, sin(uTime * 7.0 + aB.z * 3.0)) * 0.05; }
          if (st > 5.5 && st < 6.5) { shRx = -0.9; elR = -2.2; shRz = -0.25; shLx = -0.5; elL = -2.0; shLz = 0.25; }
          if (st > 6.5 && st < 7.5) {
            // duck and cover: crouched low, hands clasped over the head
            float tr = sin(uTime * 23.0 + aB.z * 40.0) * 0.03;
            lean = COWER_LEAN; kneeL = kneeR = COWER_KNEE; hipF = COWER_HIP;
            shLx = shRx = -2.5 + tr; elL = elR = -1.9; shLz = 0.5; shRz = -0.5;
            bob = -0.42; headP = 0.5;
          }
          if (st > 7.5) { shLz = 0.9; shRz = -0.9; elL = -0.6; elR = -0.4; kneeL = 0.25; kneeR = 0.1; headP = 0.0; headY = 0.0; }
        }
        mat3 Rt = rx(lean);
        vec3 pelvis = vec3(0.0, 0.92, 0.0);
        if (bone == 1.0) { transformed = rotAbout(transformed, vec3(PIV_NECK), ry(headY) * rx(headP)); objectNormal2 = ry(headY) * rx(headP) * objectNormal2; }
        if (bone == 3.0) { transformed = rotAbout(transformed, vec3(PIV_ELL), rx(elL)); objectNormal2 = rx(elL) * objectNormal2; }
        if (bone == 5.0) { transformed = rotAbout(transformed, vec3(PIV_ELR), rx(elR)); objectNormal2 = rx(elR) * objectNormal2; }
        if (bone == 2.0 || bone == 3.0) { mat3 R = rz(shLz) * rx(shLx); transformed = rotAbout(transformed, vec3(PIV_SHL), R); objectNormal2 = R * objectNormal2; }
        if (bone == 4.0 || bone == 5.0) { mat3 R = rz(shRz) * rx(shRx); transformed = rotAbout(transformed, vec3(PIV_SHR), R); objectNormal2 = R * objectNormal2; }
        if (bone <= 5.0) { transformed = rotAbout(transformed, pelvis, Rt); objectNormal2 = Rt * objectNormal2; }
        if (bone == 7.0) { transformed = rotAbout(transformed, vec3(PIV_KNL), rx(kneeL)); objectNormal2 = rx(kneeL) * objectNormal2; }
        if (bone == 9.0) { transformed = rotAbout(transformed, vec3(PIV_KNR), rx(kneeR)); objectNormal2 = rx(kneeR) * objectNormal2; }
        if (bone == 6.0 || bone == 7.0) { transformed = rotAbout(transformed, vec3(PIV_HIPL), rx(-sw + hipF)); objectNormal2 = rx(-sw + hipF) * objectNormal2; }
        if (bone == 8.0 || bone == 9.0) { transformed = rotAbout(transformed, vec3(PIV_HIPR), rx(sw + hipF)); objectNormal2 = rx(sw + hipF) * objectNormal2; }
        transformed.y += bob;
        // clothing colours
        float pt = floor(aPart + 0.5);
        vec3 skin = mix(vec3(0.95, 0.72, 0.56), vec3(0.28, 0.16, 0.1), aSkin.x);
        skin *= skin;
        vec3 hair = mix(vec3(0.03, 0.025, 0.02), vec3(0.55, 0.38, 0.2), aSkin.y);
        if (aSkin.w > 0.5 && aSkin.w < 1.5) hair = vec3(0.62, 0.62, 0.64);        // grey
        else if (aSkin.w > 1.5 && aSkin.w < 2.5) hair = vec3(0.5, 0.17, 0.08);    // red
        hair *= hair;
        if (aSkin.w > 2.5) hair = skin;                                           // bald
        if (pt > 4.5 && aB.w < 0.5) transformed = vec3(0.0);                      // no backpack
        vCol = pt < 0.5 ? skin : pt < 1.5 ? aShirt : pt < 2.5 ? aPants : pt < 3.5 ? vec3(aSkin.z * 0.15 + 0.015) : pt < 4.5 ? hair : aShirt * 0.55 + aPants * 0.3;
        vec3 objectNormal = objectNormal2;`)
      // normals are computed before begin_vertex in three's chunk order, so the
      // skinning above already declared 'transformed'
      .replace('#include <begin_vertex>', '');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCol;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb = vCol;');
    for (const [k, v] of Object.entries(PIV)) {
      const name = 'PIV_' + k.toUpperCase().replace('SHL', 'SHL');
      void name;
      sh.vertexShader = sh.vertexShader.replaceAll(`PIV_${k.toUpperCase()}`, v.map((x) => x.toFixed(3)).join(','));
    }
  };
  m.customProgramCacheKey = () => 'crowd-v3';
  return m;
}

const SHIRTS = [0x1c2a44, 0xb8b8b4, 0x7a1e22, 0x2e4a2e, 0xd8cfc0, 0x1a1a1c, 0x4a6a8a, 0xc87a28, 0x5a3a6a, 0x8a8a3a, 0x2a6a6a, 0xe0e0e0, 0xb03a5a, 0xd8b040, 0x3a7ab0, 0x6a8a4a, 0xc86a58, 0x8a4a2a, 0x9a9aa8, 0x2a2a58];
const KID_SHIRTS = [0xe05a2a, 0x2a8ad8, 0xe0c030, 0x48b058, 0xd84a8a, 0x8a5ac8];
const PANTS = [0x1a2236, 0x2a2a2c, 0x4a4234, 0x18181a, 0x5a6878, 0x6a5a48, 0x2a3a5a, 0x7a2a3a, 0x8a7a5a, 0x3a4a3a, 0xa8a8b0];

// pseudo-block for a polyline walkway: out along one side, back along the other
function polyBlock(w) {
  const pts = [];
  const off = (a, o) => a.map((p, i) => {
    const q = a[Math.max(0, i - 1)], r = a[Math.min(a.length - 1, i + 1)];
    const dx = r[0] - q[0], dz = r[1] - q[1], L = Math.hypot(dx, dz) || 1;
    return [p[0] + (-dz / L) * o, p[1] + (dx / L) * o];
  });
  pts.push(...off(w.pts, w.closed ? w.w * 0.25 : w.w * 0.28));
  if (!w.closed) pts.push(...off(w.pts, -w.w * 0.28).reverse());
  pts.push(pts[0]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  let cx = 0, cz = 0;
  for (const p of pts) { cx += p[0]; cz += p[1]; }
  return {
    id: `walk${Math.random()}`, i: -5000, j: -5000, w: 100, d: 100, sidewalk: 0, cx: cx / pts.length, cz: cz / pts.length,
    poly: { pts, cum, len: cum[cum.length - 1] }, yFn: w.yFn, pedDensity: w.density ?? 0.7, zone: 'walkway',
  };
}

export class Crowd {
  constructor(scene, world, signals, quality) {
    this.world = world;
    this.layout = world.layout;
    this.signals = signals;
    // the pool is allocated for the largest preset; setDensity() trims the
    // active list, so quality presets switch live
    this.max = Math.max(MAX.peds, quality.p.peds);
    this.quality = quality;
    this.pop = popOf(quality);
    this.env = null;            // set by main (clock for time-of-day density)
    this.peds = [];
    this._n = 0;
    this._cap = 0;
    this._tune = 0;
    this._fr = null;
    this.danger = [];
    this.player = null;
    // walkable street blocks (river corridor, canal and the park interiors have their own paths)
    const walkable = (b) => !b.big && b.zone !== 'river' && b.zone !== 'canal';
    this.blocks = this.layout.blocks.filter((b) => b.w > 20 && b.d > 20 && walkable(b));
    this.blockAt = new Map(this.layout.blocks.filter(walkable).map((b) => [`${b.i},${b.j}`, b]));
    // polyline walkways: bridge sidewalks, footbridges, park trails, river promenades
    for (const w of this.layout.walkways || []) this.blocks.push(polyBlock(w));

    const mat = crowdMaterial();
    this.meshes = [false, true].map((skirt) => {
      const geo = bodyGeometry(skirt);
      const cap = this.max;
      const attrs = { aA: 4, aB: 4, aShirt: 3, aPants: 3, aSkin: 4 };
      const buf = {};
      for (const [n, s] of Object.entries(attrs)) {
        buf[n] = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s);
        buf[n].setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(n, buf[n]);
      }
      const mesh = new THREE.InstancedMesh(geo, mat, cap);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.count = 0;
      scene.add(mesh);
      return { mesh, buf };
    });
    this.center = new THREE.Vector3(0, 0, 40);
    // spatial hash of the walkers (cell 2.5 m): spawn overlap + sidestepping
    this._head = new Int32Array(HASH).fill(-1);
    this._nx = new Int32Array(this.max);
    this._all = [];
    for (let i = 0; i < this.max; i++) { const p = this._make(i); this._all.push(this._spawn(p, this.center, 260, false)); }
    this.crossers = [];         // pedestrians on a crosswalk right now (cars yield to them)
    this.setDensity(quality.p.peds, quality.p.crowdShadow !== false);
  }

  setDensity(n, shadows = true) {
    this._cap = Math.min(this._all.length, n);
    this._applyN(Math.min(this._n || this._cap, this._cap), true);
    this.pop = popOf(this.quality);
    for (const m of this.meshes) m.mesh.castShadow = shadows;
  }

  // the first n pooled pedestrians are active (simulated + drawn); the rest sleep far below the map
  _applyN(n, force = false) {
    n = Math.max(0, Math.min(n, this._cap));
    if (n === this._n && !force) return;
    for (let i = n; i < this._all.length; i++) { const q = this._all[i]; if (q.active) { q.active = false; q.buddy = null; q.pos.set(0, -9999, 0); } }
    const fresh = [];
    this._n = Math.max(this._n, n);
    for (let i = 0; i < n; i++) {
      const q = this._all[i];
      if (!q.active) { q.active = true; this._spawn(q, this.cam || this.center, this.pop.spawnMax, !!this.cam, false); fresh.push(q); }
    }
    this._n = n;
    this.peds = this._all.slice(0, n);
    for (const q of fresh) this._groupUp(q);
  }

  _make(i = 0) {
    const c = new THREE.Color(), R = Math.random;
    const child = R() < 0.1, female = !child && R() < 0.5, elder = !child && R() < 0.12;
    // proportion: height x build (width), children small and slight, elders a little stooped/shorter
    const h = child ? 0.58 + R() * 0.17 : (female ? 0.9 : 0.97) + R() * 0.16 - (elder ? 0.04 : 0);
    const wd = child ? 0.85 + R() * 0.12 : 0.88 + R() * 0.3;
    const pal = child ? KID_SHIRTS : SHIRTS;
    return {
      i, active: false, child, elder,
      skirt: !child && R() < (female ? 0.5 : 0.02),
      shirt: c.set(pal[Math.floor(R() * pal.length)]).clone().multiplyScalar(0.75 + R() * 0.5),
      pants: new THREE.Color(PANTS[Math.floor(R() * PANTS.length)]),
      // skin tone, hair tone, shoe shade, hair style (0 normal 1 grey 2 red 3 bald)
      skin: [R(), female && R() < 0.5 ? 0.35 + R() * 0.65 : R(), R(), elder ? (R() < 0.7 ? 1 : 0) : child ? 0 : R() < 0.07 ? 2 : R() < 0.06 && !female ? 3 : 0],
      bag: !child && R() < 0.3 ? 1 : 0,
      phoneLover: R() < 0.22,
      hs: h, ws: wd,
      scale: h,
      seed: R(),
      phase: R() * 6.28,
      // walking pace: kids trot, elders amble, the rest 1.0..1.7 m/s
      pace: child ? 1.15 + R() * 0.3 : elder ? 0.85 + R() * 0.2 : 1.1 + R() * 0.6,
      lat: 0, latV: 0, buddy: null, leads: 0, gen: 0, bgen: 0, fade: 1, acc: 0,
    };
  }

  _rect(b) {
    if (b._rc) return b._rc;
    const inset = b.sidewalk * 0.55;
    return (b._rc = { x0: b.x0 + inset, z0: b.z0 + inset, x1: b.x1 - inset, z1: b.z1 - inset });
  }
  _perim(b) { if (b.poly) return b.poly.len; if (b._pm) return b._pm; const r = this._rect(b); return (b._pm = 2 * ((r.x1 - r.x0) + (r.z1 - r.z0))); }
  _posOn(b, t, out, lat = 0) {
    if (b.poly) {
      const P = b.poly;
      t = ((t % P.len) + P.len) % P.len;
      let lo = 0, hi = P.cum.length - 1;
      while (lo < hi - 1) { const m = (lo + hi) >> 1; if (P.cum[m] <= t) lo = m; else hi = m; }
      const k = (t - P.cum[lo]) / Math.max(1e-6, P.cum[hi] - P.cum[lo]);
      const x = P.pts[lo][0] + (P.pts[hi][0] - P.pts[lo][0]) * k, z = P.pts[lo][1] + (P.pts[hi][1] - P.pts[lo][1]) * k;
      if (lat) { const dx = P.pts[hi][0] - P.pts[lo][0], dz = P.pts[hi][1] - P.pts[lo][1], L = Math.hypot(dx, dz) || 1; return out.set(x - (dz / L) * lat, b.yFn(x, z), z + (dx / L) * lat); }
      return out.set(x, b.yFn(x, z), z);
    }
    const r = this._rect(b);
    const w = r.x1 - r.x0, d = r.z1 - r.z0, P = 2 * (w + d);
    t = ((t % P) + P) % P;
    if (t < w) out.set(r.x0 + t, 0.15, r.z0 + lat);
    else if (t < w + d) out.set(r.x1 - lat, 0.15, r.z0 + (t - w));
    else if (t < 2 * w + d) out.set(r.x1 - (t - w - d), 0.15, r.z1 - lat);
    else out.set(r.x0 + lat, 0.15, r.z1 - (t - 2 * w - d));
    return out;
  }
  _corners(b) { if (b.poly) return NONE; if (b._cn) return b._cn; const r = this._rect(b); const w = r.x1 - r.x0, d = r.z1 - r.z0; return (b._cn = [0, w, w + d, 2 * w + d]); }

  // candidate blocks around the centre, weighted by district foot traffic and the hour
  // (downtown / shopping streets busy, industrial / suburbs quiet, nightlife stays awake);
  // cached until the centre moves or the hour changes so recycling stays O(1)
  _cands(center, radius) {
    const h = this.env ? this.env.hours : 12, hb = Math.round(h * 2);
    const C = this._cand;
    if (C && C.r === radius && C.hb === hb && (C.x - center.x) ** 2 + (C.z - center.z) ** 2 < 25 * 25) return C;
    const list = [], cum = [], tf = {};
    let acc = 0, sum = 0;
    for (const b of this.blocks) {
      if (Math.abs(b.cx - center.x) >= radius || Math.abs(b.cz - center.z) >= radius) continue;
      const dist = b.district || 'leisure';
      const t = tf[dist] ?? (tf[dist] = pedTimeFactor(hb / 2, dist));
      const w = Math.max(0.04, (b.pedDensity ?? 1) * (ZONE_PED[b.zone] ?? 1) * t);
      acc += w; sum += (b.pedDensity ?? 1) * (ZONE_PED[b.zone] ?? 1) * t;
      list.push(b); cum.push(acc);
    }
    return (this._cand = { x: center.x, z: center.z, r: radius, hb, list, cum, acc, avg: list.length ? sum / list.length : 0.3 });
  }

  // inside a building / tall solid (same test the event spawner uses)? lamp posts and low awnings do not count
  _inSolid(x, z) {
    const w = this.world, g = w.groundHeight(x, z), r = 0.3;
    for (const c of w.solid.near(x - r, z - r, x + r, z + r, _so)) {
      if (c.max.y - g < 2.4 || c.min.y > g + 2.5) continue;
      if (c.max.x - c.min.x < 1.3 && c.max.z - c.min.z < 1.3) continue;
      if (x > c.min.x - r && x < c.max.x + r && z > c.min.z - r && z < c.max.z + r) return true;
    }
    return false;
  }

  _visible(x, y, z, cam) {
    const fr = this._fr;
    if (!fr || !cam) return false;
    const dx = x - cam.x, dz = z - cam.z;
    if (dx * dx + dz * dz > 24000) return false;      // far enough that a pop-in is not noticed
    _sph.center.set(x, y + 0.9, z); _sph.radius = 3;
    return fr.intersectsSphere(_sph);
  }

  // is another walker within r of (x,z)? (hash built at the start of the frame)
  _crowded(x, z, r, self) {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (let j = this._head[hashCell(cx + a, cz + b)]; j >= 0; j = this._nx[j]) {
        const q = this._all[j];
        if (q === self) continue;
        const dx = q.pos.x - x, dz = q.pos.z - z;
        if (dx * dx + dz * dz < r * r) return true;
      }
    }
    return false;
  }

  _spawn(p, center, radius, hidden = false, group = true) {
    p.bad = 0; p.gen++; p.buddy = null; p.fade = 1; p.acc = 0; p.family = false; p.idleState = 1; p.blk = 0;
    if (p.leads > 0) p.leads = 0;
    const K = this._cands(center, radius);
    const P = this.pop, cam = this.cam;
    let b = null, tries = hidden ? 7 : 1, ok = false;
    while (tries-- > 0 && !ok) {
      if (K.list.length) {
        const r = Math.random() * K.acc;
        let lo = 0, hi = K.cum.length - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (K.cum[m] < r) lo = m + 1; else hi = m; }
        b = K.list[lo];
      } else b = this.blocks[Math.floor(Math.random() * this.blocks.length)];
      p.block = b;
      p.t = Math.random() * this._perim(b);
      p.dir = Math.random() < 0.5 ? 1 : -1;
      this._setLane(p);
      p.pos = this._posOn(b, p.t, p.pos || new THREE.Vector3(), p.lat);
      if (!hidden) { ok = true; break; }
      const dx = p.pos.x - cam.x, dz = p.pos.z - cam.z, d2 = dx * dx + dz * dz;
      ok = d2 >= P.spawnMin * P.spawnMin && d2 <= P.spawnMax * P.spawnMax * 1.3 && !this._visible(p.pos.x, p.pos.y, p.pos.z, cam) && !this._crowded(p.pos.x, p.pos.z, 0.8, p) && !this._inSolid(p.pos.x, p.pos.z);
    }
    if (hidden && !ok) p.fade = 0;       // had to appear in view: scale up from nothing
    p.speed = p.pace;
    p.state = Math.random() < 0.12 ? 1 : 0;
    p.idleTimer = p.state ? 3 + Math.random() * 8 : 0;
    p.cross = null;
    p.react = 0;
    p.flee = 0;
    p.heading = 0;
    p.lookYaw = 0; p.lookPitch = 0;
    p.reactType = Math.random();
    p.down = 0; p.fall = 0; p.kv = p.kv || new THREE.Vector3(); p.cower = 0; p.shelter = null; p.hzCd = 0;
    if (hidden && group && this.cam) this._groupUp(p);
    return p;
  }

  // keep-right lanes on the sidewalk: opposite flows pass without overlapping
  _setLane(p) {
    const w = p.block.poly ? 0.7 : Math.max(0.6, Math.min(2.2, p.block.sidewalk * 0.4));
    p.lat = (p.dir > 0 ? 1 : -1) * w * (0.15 + Math.random() * 0.85);
  }

  // children never walk alone and a share of the adults go in pairs / friends
  _groupUp(p) {
    const all = this._all, n = this._n;
    const pick = (child) => {
      for (let k = 0; k < 8; k++) {
        const q = all[(Math.random() * n) | 0];
        if (!q || q === p || !q.active || q.child !== child || q.buddy || q.leads) continue;
        if (q.cross || q.flee > 0 || q.down > 0 || q.cower > 0) continue;
        return q;
      }
      return null;
    };
    const join = (q, L, i, kind) => {
      q.gen++; q.buddy = L; q.bgen = L.gen; q.fade = 1; q.cross = null; q.shelter = null;
      q.block = L.block; q.dir = L.dir; q.state = 0; q.flee = q.cower = q.down = q.fall = 0;
      q.gap = (kind === 'family' ? 0.9 : 0.5) + i * 0.7; q.side = (i % 2 ? -1 : 1) * (0.6 + 0.2 * i);
      q.pos.set(L.pos.x + q.side, L.pos.y, L.pos.z);
      q.speed = L.speed; L.leads++;
    };
    if (p.child) {
      // a child needs a parent: an adult is pulled to the same spot and the child tags along
      const par = pick(false);
      if (!par) { p.fade = 0; return; }
      par.gen++; par.block = p.block; par.t = p.t; par.dir = p.dir; par.lat = p.lat; par.pos.copy(p.pos); par.buddy = null; par.leads = 0; par.cross = null;
      par.speed = par.pace * 0.8; par.state = 0; par.flee = par.cower = par.down = par.fall = 0; par.fade = p.fade; par.shelter = null;
      par.family = true;
      p.speed = par.speed; join(p, par, 0, 'family');
      if (Math.random() < 0.35) { const sib = pick(true); if (sib) join(sib, par, 1, 'family'); }
      return;
    }
    if (p.family || Math.random() > this.pop.groupFrac) return;
    const size = Math.random() < 0.6 ? 1 : Math.random() < 0.7 ? 2 : 3;
    for (let i = 0; i < size; i++) { const q = pick(false); if (!q) break; join(q, p, i, 'friends'); q.speed = p.speed; }
  }

  addDanger(pos, r = 90, t = 8) { this.danger.push({ pos: pos.clone(), r, t }); }

  // ---- runaway / fast vehicles: sampled at 5 Hz, at most 8 hazards, peds checked in 1/3 slices ----
  // hazardSrc (event actors, has .all) and hazardTraffic (traffic, has .hurt) are wired by events/crime/civ.js
  _hazardScan(dt, cam) {
    this._hzAcc = (this._hzAcc || 0) + dt;
    if (this._hzAcc < 0.2) return;
    const h = this.hz || (this.hz = []), S = this._hzAcc; this._hzAcc = 0; h.length = 0;
    const add = (x, z, vx, vz, spd) => {
      const dx = x - cam.x, dz = z - cam.z;
      if (h.length >= 8 || spd > 70 || dx * dx + dz * dz > 170 * 170) return;
      h.push({ x, z, dx: vx / spd, dz: vz / spd, spd, reach: Math.min(70, spd * 1.8 + 6) });
    };
    const src = this.hazardSrc;
    if (src) for (const a of src.all) {
      if (a.pool !== 'car' || !a.group.visible) continue;
      const x = a.position.x, z = a.position.z;
      if (a._hx !== undefined) { const vx = (x - a._hx) / S, vz = (z - a._hz) / S, spd = Math.hypot(vx, vz); if (spd > 11) add(x, z, vx, vz, spd); }
      a._hx = x; a._hz = z;
    }
    const tr = this.hazardTraffic;
    if (tr?.hurt) for (const v of tr.hurt) { const spd = Math.hypot(v.vx || 0, v.vz || 0); if (v.mode === 'phys' && spd > 8) add(v.x, v.z, v.vx, v.vz, spd); }
  }
  // returns true if p reacted: variation by reactType (sidestep / run / duck / leap)
  _hazardReact(p) {
    for (const q of this.hz) {
      const rx = p.pos.x - q.x, rz = p.pos.z - q.z;
      if (rx > q.reach || rx < -q.reach || rz > q.reach || rz < -q.reach) continue;
      const s = rx * q.dx + rz * q.dz, lat = rx * q.dz - rz * q.dx;
      if (s < -2 || s > q.reach || Math.abs(lat) > 6.5) continue;
      const r = p.reactType;
      // attentive pedestrians notice early; the distracted ones only when it is almost on them
      if (s > (r > 0.9 ? 11 : r > 0.75 ? 14 : q.reach)) continue;
      const side = lat >= 0 ? 1 : -1;
      // closest point of the car's path, nudged to the far side so the ped runs sideways out of it
      const fx = q.x + q.dx * s - q.dz * side * 1.2, fz = q.z + q.dz * s + q.dx * side * 1.2;
      p.fleeFrom = new THREE.Vector3(fx, 0, fz); p.shelter = null; p.hzCd = 2.2;
      if (r > 0.9 && Math.abs(lat) < 3.5) { this.knock(p, p.fleeFrom, 5.5); p.hzCd = 4; }                 // dives away
      else if (r > 0.75 && r <= 0.9 && Math.abs(lat) < 3) { p.cower = 1.4 + Math.random(); this._scream(p, 0.3); }   // freezes and ducks
      else if (r < 0.4) p.flee = 0.9 + Math.random() * 0.6;                                              // quick sidestep
      else { p.flee = 2.4 + Math.random() * 1.6; this._scream(p, 0.15); }                                   // runs clear
      return true;
    }
    return false;
  }

  // -------------------------------------------------- combat interaction
  // ray (or segment) against each nearby pedestrian's body cylinder
  raycast(origin, dir, maxT) {
    let best = null, bt = maxT;
    const r = 0.38;
    for (const p of this.peds) {
      if (p.down > 0) continue;
      const ox = origin.x - p.pos.x, oz = origin.z - p.pos.z;
      if (Math.abs(ox) > maxT + 2 || Math.abs(oz) > maxT + 2) continue;
      // circle in xz, then check height along the hit
      const a = dir.x * dir.x + dir.z * dir.z;
      if (a < 1e-8) continue;
      const b = ox * dir.x + oz * dir.z, c = ox * ox + oz * oz - r * r;
      const disc = b * b - a * c;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / a;
      if (t < 0 || t > bt) continue;
      const y = origin.y + dir.y * t - p.pos.y;
      if (y < 0 || y > 1.8 * p.scale) continue;
      bt = t; best = p;
    }
    return best ? { p: best, t: bt } : null;
  }

  // knocked off their feet: thrown, lie stunned for a moment, get up and run
  knock(p, from, force = 6) {
    const dx = p.pos.x - from.x, dz = p.pos.z - from.z, l = Math.hypot(dx, dz) || 1;
    p.kv.set((dx / l) * force, Math.min(5, force * 0.45), (dz / l) * force);
    p.down = 2.6 + Math.random() * 2.2;
    p.fall = Math.max(p.fall, 0.01);
    p.fallYaw = Math.atan2(dx / l, dz / l);   // lies along the push
    p.fleeFrom = from.clone ? from.clone() : new THREE.Vector3(from.x, from.y, from.z);
    p.cross = null;
    this._scream(p, 1);
    return true;
  }

  // explosion / heavy impact: knock down close by, panic further out
  blast(pos, r, force = 8) {
    let n = 0;
    for (const p of this.peds) {
      const dx = p.pos.x - pos.x, dz = p.pos.z - pos.z, dy = (p.pos.y + 0.9) - pos.y;
      const d = Math.hypot(dx, dz, dy * 0.7);
      if (d < r) { this.knock(p, pos, force * (1.2 - d / r)); n++; }
      else if (d < r * 4) { p.flee = Math.max(p.flee, 5 + Math.random() * 4); p.fleeFrom = pos.clone(); this._scream(p, 0.35); }
    }
    return n;
  }

  _scream(p, chance) {
    const now = performance.now();
    if (Math.random() > chance || now - (this._lastScream || 0) < 260) return;
    if (this.cam && (p.pos.x - this.cam.x) ** 2 + (p.pos.z - this.cam.z) ** 2 > 70 * 70) return;
    this._lastScream = now;
    audio.scream?.(new THREE.Vector3(p.pos.x, 1.6, p.pos.z), 0.7 + Math.random() * 0.3);
  }

  // nearest point at the foot of the buildings (inner edge of the sidewalk)
  _shelterPoint(p, out) {
    const b = p.block, s = b.sidewalk;
    const x0 = b.x0 + s - 0.5, x1 = b.x1 - s + 0.5, z0 = b.z0 + s - 0.5, z1 = b.z1 - s + 0.5;
    const x = Math.min(x1, Math.max(x0, p.pos.x)), z = Math.min(z1, Math.max(z0, p.pos.z));
    const dW = Math.abs(x - x0), dE = Math.abs(x1 - x), dN = Math.abs(z - z0), dS = Math.abs(z1 - z);
    const m = Math.min(dW, dE, dN, dS);
    if (m === dW) out.set(x0, 0.15, z); else if (m === dE) out.set(x1, 0.15, z);
    else if (m === dN) out.set(x, 0.15, z0); else out.set(x, 0.15, z1);
    return out;
  }

  update(dt, camera) {
    const cam = camera.position;
    this.cam = cam;
    const player = this.player;
    const pp = player?.position;
    this._fr = camera?.isCamera ? _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)) : null;
    this._retune(dt, cam);
    // hash the walkers (spawn overlap + sidestepping)
    this._head.fill(-1);
    for (let i = 0; i < this._n; i++) {
      const q = this._all[i];
      const h = hashCell(Math.floor(q.pos.x / CELL), Math.floor(q.pos.z / CELL));
      this._nx[i] = this._head[h]; this._head[h] = i;
    }
    for (let i = this.danger.length - 1; i >= 0; i--) { this.danger[i].t -= dt; if (this.danger[i].t <= 0) this.danger.splice(i, 1); }
    const near = pp && !player.dead && pp.y < 110;
    this.localCount = 0;
    this._hazardScan(dt, cam);
    const hzOn = this.hz && this.hz.length > 0;
    this._hzFr = ((this._hzFr || 0) + 1) % 3;
    let hzK = 0;

    const P = this.pop, sf2 = P.simFull * P.simFull, rec2 = P.recycle * P.recycle, dtF = dt;
    const fr = (this._frame = ((this._frame || 0) + 1) | 0);
    this.crossers.length = 0;
    for (let pi = 0; pi < this._n; pi++) {
      const p = this._all[pi];
      // recycle pedestrians far from the camera into blocks near it (out of view)
      const dxc = p.pos.x - cam.x, dzc = p.pos.z - cam.z, d2c = dxc * dxc + dzc * dzc;
      if (d2c > rec2 || (p.buddy && p.buddy.gen !== p.bgen)) { this._spawn(p, cam, P.spawnMax, true); continue; }
      if (d2c < 40 * 40) this.localCount++;
      // never walk through a wall: snap back to the pavement, or start over somewhere else
      if (((fr + pi) & (p.flee > 0 ? 7 : 15)) === 0 && d2c < P.renderDist * P.renderDist && !p.down && !p.fall && !p.cross && this._inSolid(p.pos.x, p.pos.z)) {
        if (p.buddy || ++p.bad > 2) { this._spawn(p, cam, P.spawnMax, true); continue; }
        p.lat = 0; p.t = this._nearestT(p); this._posOn(p.block, p.t, p.pos, 0); p.flee = Math.min(p.flee, 0.5); p.shelter = null;
      }
      // distant pedestrians tick at a lower rate (dt accumulates)
      let dt = dtF;
      if (d2c > sf2 && !p.down && !p.fall) {
        p.acc += dtF;
        if (((fr + pi) % P.aiEvery) !== 0) continue;
        dt = p.acc; p.acc = 0;
      }
      if (p.fade < 1) p.fade = Math.min(1, p.fade + dt * 1.3);

      // ---- knocked down: slide, lie still, get back up and run ----
      if (p.down > 0 || p.fall > 0) {
        if (p.down > 0) {
          p.down -= dt;
          p.kv.y -= 18 * dt;
          p.pos.addScaledVector(p.kv, dt);
          const floor = 0.15;
          if (p.pos.y <= floor) { p.pos.y = floor; p.kv.y = 0; p.kv.x *= Math.exp(-dt * 6); p.kv.z *= Math.exp(-dt * 6); }
          p.pos.x = Math.min(p.block.x1 + 6, Math.max(p.block.x0 - 6, p.pos.x));
          p.pos.z = Math.min(p.block.z1 + 6, Math.max(p.block.z0 - 6, p.pos.z));
          p.fall = Math.min(1, p.fall + dt * 4.5);
          if (p.down <= 0) { p.flee = 5 + Math.random() * 4; }
        } else {
          p.fall = Math.max(0, p.fall - dt * 2.2);   // standing back up
          if (p.fall <= 0) { p.pos.y = 0.15; p.t = this._nearestT(p); }
        }
        p.state = 8;
        continue;
      }

      // ---- reactions ----
      let target = 0; // 0 walk, else override state
      if (p.cower > 0) {
        p.cower -= dt;
        target = 7;
        if (p.cower <= 0) p.flee = Math.max(p.flee, 3 + Math.random() * 3);
      } else if (p.flee > 0) {
        p.flee -= dt;
        target = 4;
      } else {
        for (const d of this.danger) {
          const dx = p.pos.x - d.pos.x, dz = p.pos.z - d.pos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < d.r * d.r) {
            p.fleeFrom = d.pos;
            // some freeze and duck, most run, a few head for the walls
            if (d2 < (d.r * 0.4) ** 2 && p.reactType > 0.72) { p.cower = 2.5 + Math.random() * 3; target = 7; }
            else { p.flee = 6 + Math.random() * 4; target = 4; p.shelter = Math.random() < 0.4 ? this._shelterPoint(p, new THREE.Vector3()) : null; }
            this._scream(p, 0.2);
            break;
          }
        }
      }
      if (p.hzCd > 0) p.hzCd -= dt;
      if (!target && hzOn && !(p.hzCd > 0) && (hzK++ % 3) === this._hzFr && this._hazardReact(p)) target = p.cower > 0 ? 7 : p.down > 0 ? 8 : 4;
      // a suit screaming past at street level, or blasting off next to you
      if (!target && near) {
        const dx = pp.x - p.pos.x, dz = pp.z - p.pos.z, hd = Math.hypot(dx, dz), alt = pp.y - p.pos.y;
        if ((player.speed > 35 && hd < 26 && alt < 14) || (player.takeoffTimer > 0.25 && hd < 13)) {
          p.flee = 2.5 + Math.random() * 2.5; p.fleeFrom = pp.clone(); target = 4; p.shelter = null;
          this._scream(p, player.speed > 60 ? 0.35 : 0.12);
        }
      }
      let lookAtPlayer = false;
      if (!target && near) {
        const dx = pp.x - p.pos.x, dz = pp.z - p.pos.z;
        const hd = Math.hypot(dx, dz);
        const alt = pp.y - p.pos.y;
        if (hd < 22 && player.grounded && player.landTimer > 0.2) {
          // a suit just slammed down nearby: back off, then stare
          p.flee = 1.2; p.fleeFrom = pp.clone(); target = 4;
        } else if (hd < 65 && alt < 95 && (hd < 30 || alt > 3)) {
          lookAtPlayer = true;
          p.react = Math.min(1, p.react + dt * 2);
          target = p.reactType < 0.45 ? 2 : p.reactType < 0.65 ? 3 : p.reactType < 0.85 ? 6 : 5;
          if (player.grounded && hd < 30) target = p.reactType < 0.5 ? 6 : 1;
        }
      }
      if (!lookAtPlayer) p.react = Math.max(0, p.react - dt);

      // ---- movement ----
      if (target === 7) {
        p.state = 7;
        const from = p.fleeFrom || cam;
        p.heading = Math.atan2(from.x - p.pos.x, from.z - p.pos.z);   // back to the danger (nose is -z)
      } else if (target === 4) {
        p.buddy = null;
        const from = p.fleeFrom || cam;
        let dx = p.pos.x - from.x, dz = p.pos.z - from.z;
        let l = Math.hypot(dx, dz) || 1;
        if (p.shelter) {
          // run for cover at the foot of the nearest building, then duck there
          const sx = p.shelter.x - p.pos.x, sz = p.shelter.z - p.pos.z, sl = Math.hypot(sx, sz);
          if (sl < 0.5) { p.cower = Math.max(1.5, p.flee); p.flee = 0; p.shelter = null; }
          else { dx = sx; dz = sz; l = sl; }
        }
        const nx = p.pos.x + (dx / l) * 4.5 * dt, nz = p.pos.z + (dz / l) * 4.5 * dt;
        // keep runners on the sidewalk band of their block
        const r = this._rect(p.block);
        p.pos.x = Math.min(p.block.x1 - 0.6, Math.max(p.block.x0 + 0.6, nx));
        p.pos.z = Math.min(p.block.z1 - 0.6, Math.max(p.block.z0 + 0.6, nz));
        void r;
        p.heading = Math.atan2(-(dx / l), -(dz / l));
        p.phase += dt * 11;
        p.state = 4;
        if (p.flee <= 0) p.t = this._nearestT(p);
      } else if (target) {
        p.state = target;
        if (lookAtPlayer) {
          const dx = pp.x - p.pos.x, dz = pp.z - p.pos.z;
          const want = Math.atan2(-dx, -dz);
          let dh = want - p.heading;
          dh = Math.atan2(Math.sin(dh), Math.cos(dh));
          p.heading += dh * Math.min(1, dt * 2.5);
          p.lookPitch = -Math.min(1.0, Math.atan2(pp.y + 1 - (p.pos.y + 1.6), Math.hypot(dx, dz)));
          p.lookYaw = 0;
        }
      } else if (p.buddy) {
        // walking with a friend / the family: hold a slot beside and behind the leader
        const L = p.buddy;
        const fx = -Math.sin(L.heading), fz = -Math.cos(L.heading);
        const tx = L.pos.x - fx * p.gap - fz * p.side, tz = L.pos.z - fz * p.gap + fx * p.side;
        const dx = tx - p.pos.x, dz = tz - p.pos.z, l = Math.hypot(dx, dz);
        p.block = L.block;
        if (l > 9) { p.buddy = null; p.t = this._nearestT(p); }
        else {
          const v = Math.min(3.4, (L.state === 0 || L.state === 4 ? L.speed : 0) + l * 3);
          const step = Math.min(l, v * dt);
          if (step > 0.0005) { p.pos.x += (dx / l) * step; p.pos.z += (dz / l) * step; }
          p.pos.y = L.pos.y;
          const mv = step / Math.max(dt, 1e-4);
          if (mv > 0.2) {
            p.state = 0; p.phase += step * 5.2 / (p.child ? 0.8 : 1);
            let dh = Math.atan2(-dx, -dz) - p.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
            p.heading += dh * Math.min(1, dt * 6);
          } else {
            // talking: turn to the others, lean in, glance at a phone now and then
            p.state = p.phoneLover ? 3 : (L.idleState === 3 ? 2 : 2);
            let dh = Math.atan2(-(L.pos.x - p.pos.x), -(L.pos.z - p.pos.z)) - p.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
            p.heading += dh * Math.min(1, dt * 3);
          }
          p.lookPitch *= 0.9;
        }
      } else if (p.cross) {
        // crossing the street on a crosswalk
        const c = p.cross;
        if (!c.waiting) this.crossers.push(p);
        if (c.waiting) {
          p.state = 1;
          const st = this.signals.state(c.node, c.axis);
          if (c.node.type !== 'signal' || st === 'r') c.waiting = false;
          c.wait += dt;
          if (c.wait > 40) c.waiting = false;
        } else {
          p.state = 0;
          const dx = c.to.x - p.pos.x, dz = c.to.z - p.pos.z;
          const l = Math.hypot(dx, dz);
          if (l < 0.3) {
            p.block = c.block; p.t = c.t; p.cross = null;
          } else {
            const step = Math.min(l, p.speed * 1.15 * dt);
            p.pos.x += (dx / l) * step; p.pos.z += (dz / l) * step;
            p.pos.y = 0.02;
            p.heading = Math.atan2(-dx, -dz);
            p.phase += dt * p.speed * 5.2;
          }
        }
        p.lookPitch *= 0.9;
      } else if (p.idleTimer > 0) {
        p.idleTimer -= dt;
        p.state = p.idleState || 1;
        if (p.idleTimer <= 0) p.state = 0;
        p.lookPitch *= 0.9;
      } else {
        p.state = 0;
        const before = p.t;
        // someone slower right ahead: ease off and drift to the free side of the pavement
        if (p.blk > 0) p.blk -= dt;
        else if (((fr + pi) & 3) === 0 && d2c < sf2 && this._ahead(p)) p.blk = 0.8;
        p.t += p.dir * p.speed * (p.blk > 0 ? 0.6 : 1) * dt;
        if (p.leads === 0 && Math.random() < dt * 0.02) p.speed = p.pace * (0.8 + Math.random() * 0.4);
        if (p.leads === 0 && Math.random() < dt * 0.0035) { p.dir = -p.dir; this._setLane(p); }
        const Pm = this._perim(p.block);
        // corner reached?
        for (const ct of this._corners(p.block)) {
          const crossed = p.dir > 0 ? (before < ct && p.t >= ct) : (before > ct && p.t <= ct);
          if (crossed && Math.random() < 0.35) { this._startCrossing(p, ct); break; }
        }
        p.t = ((p.t % Pm) + Pm) % Pm;
        const px = p.pos.x, pz = p.pos.z;
        this._posOn(p.block, p.t, p.pos, p.lat);
        const dx = p.pos.x - px, dz = p.pos.z - pz;
        if (dx * dx + dz * dz > 1e-6) p.heading = Math.atan2(-dx, -dz);
        p.phase += dt * p.speed * 5.2;
        p.lookPitch *= 0.9;
        if (Math.random() < dt * 0.012) {
          // stop: shop window / phone call / look around
          const r = Math.random();
          p.idleState = p.phoneLover && r < 0.75 ? 3 : r < 0.3 ? 2 : 1;
          p.state = p.idleState; p.idleTimer = 2 + Math.random() * 8;
        }
      }
    }
    this._render(cam, camera);
  }

  // a slower walker within 1.4 m ahead in my lane? nudge sideways and report
  _ahead(p) {
    const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
    const cx = Math.floor(p.pos.x / CELL), cz = Math.floor(p.pos.z / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (let j = this._head[hashCell(cx + a, cz + b)]; j >= 0; j = this._nx[j]) {
        const q = this._all[j];
        if (q === p || q === p.buddy || q.buddy === p) continue;
        const dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z, ah = dx * fx + dz * fz;
        if (ah < 0.1 || ah > 1.5) continue;
        const lat = dx * fz - dz * fx;
        if (Math.abs(lat) > 0.6) continue;
        const lim = p.block.poly ? 0.8 : Math.max(0.6, Math.min(2.2, p.block.sidewalk * 0.4));
        p.lat = Math.max(-lim, Math.min(lim, p.lat + (lat > 0 ? -0.45 : 0.45)));
        return true;
      }
    }
    return false;
  }

  // active head count follows the region (candidate blocks around the camera) and the hour;
  // sleepers are only parked while out of view
  _retune(dt, cam) {
    this._tune -= dt;
    if (this._tune > 0 || !this._cap) return;
    this._tune = 0.5;
    const K = this._cands(cam, this.pop.spawnMax);
    const want = Math.round(this._cap * Math.min(1, Math.max(0.15, K.avg / 1.1)));
    let n = this._n;
    if (want > n) n = Math.min(want, n + 80);
    else {
      for (let k = 0; k < 60 && n > want; k++) {
        let q = this._all[n - 1];
        if (this._visible(q.pos.x, q.pos.y, q.pos.z, cam)) {
          // swap a hidden pedestrian into the tail slot instead
          let j = -1;
          for (let t = 0; t < 10 && j < 0; t++) { const c = (Math.random() * (n - 1)) | 0, o = this._all[c]; if (!this._visible(o.pos.x, o.pos.y, o.pos.z, cam)) j = c; }
          if (j < 0) break;
          this._all[n - 1] = this._all[j]; this._all[j] = q; q = this._all[n - 1];
        }
        n--;
      }
    }
    this._applyN(n);
  }

  // a driver bails out of a stricken car: a pooled pedestrian appears at the door and runs
  emerge(pos, from) {
    let best = null, bd = -1;
    for (let k = 0; k < 24; k++) {
      const q = this._all[(Math.random() * this._n) | 0];
      if (!q || q.buddy || q.leads || q.down > 0 || q.child) continue;
      const d = (q.pos.x - pos.x) ** 2 + (q.pos.z - pos.z) ** 2;
      if (d > bd && !this._visible(q.pos.x, q.pos.y, q.pos.z, this.cam)) { bd = d; best = q; }
    }
    if (!best) return null;
    best.gen++; best.buddy = null; best.cross = null; best.fade = 1; best.down = best.fall = best.cower = 0;
    // nearest sidewalk block
    let nb = null, nd = 1e12;
    for (const b of this.blocks) { const d = (b.cx - pos.x) ** 2 + (b.cz - pos.z) ** 2; if (d < nd) { nd = d; nb = b; } }
    if (!nb) return null;
    best.block = nb; best.t = this._nearestT({ block: nb, pos }); this._posOn(nb, best.t, best.pos, best.lat);
    best.fleeFrom = new THREE.Vector3(from.x, 0, from.z); best.flee = 7 + Math.random() * 4; best.shelter = null;
    return best;
  }

  // perimeter parameter closest to where a pedestrian ended up
  _nearestT(p) {
    if (p.block.poly) {
      const P = p.block.poly;
      let best = 0, bd = 1e12;
      for (let i = 0; i < P.pts.length; i++) { const d = (P.pts[i][0] - p.pos.x) ** 2 + (P.pts[i][1] - p.pos.z) ** 2; if (d < bd) { bd = d; best = P.cum[i]; } }
      return best;
    }
    const r = this._rect(p.block);
    const x = Math.min(r.x1, Math.max(r.x0, p.pos.x)), z = Math.min(r.z1, Math.max(r.z0, p.pos.z));
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    const dN = Math.abs(z - r.z0), dE = Math.abs(r.x1 - x), dS = Math.abs(r.z1 - z), dW = Math.abs(x - r.x0);
    const m = Math.min(dN, dE, dS, dW);
    if (m === dN) return x - r.x0;
    if (m === dE) return w + (z - r.z0);
    if (m === dS) return w + d + (r.x1 - x);
    return 2 * w + d + (r.z1 - z);
  }

  _startCrossing(p, cornerT) {
    const b = p.block;
    const corners = this._corners(b);
    const ci = corners.indexOf(cornerT);  // 0 NW, 1 NE, 2 SE, 3 SW
    // cross either the NS road (east/west) or the EW road (north/south)
    const horizontal = Math.random() < 0.5;
    let ni = b.i, nj = b.j, axis, nodeKey;
    if (horizontal) { ni += (ci === 1 || ci === 2) ? 1 : -1; axis = 'ns'; }
    else { nj += (ci === 2 || ci === 3) ? 1 : -1; axis = 'ew'; }
    const nb = this.blockAt.get(`${ni},${nj}`);
    if (!nb || nb.w < 20 || nb.d < 20) return;
    // matching corner on the neighbour
    const map = horizontal ? [1, 0, 3, 2] : [3, 2, 1, 0];
    const tc = this._corners(nb)[map[ci]];
    const to = this._posOn(nb, tc, new THREE.Vector3());
    // the junction this crossing belongs to
    const nsIdx = (ci === 1 || ci === 2) ? b.i + 1 : b.i;
    const ewIdx = (ci === 2 || ci === 3) ? b.j + 1 : b.j;
    nodeKey = `${nsIdx},${ewIdx}`;
    const node = this.layout.nodeAt.get(nodeKey);
    if (!node) return;
    // walkers crossing an NS road must wait for NS traffic to get red
    p.cross = { to, block: nb, t: tc, node, axis, waiting: true, wait: 0 };
  }

  _render(cam, camera) {
    const M = this.meshes;
    for (const m of M) m.n = 0;
    const mat = _rm, q = _rq, s = _rs, up = _up;
    // view-frustum culling per pedestrian (the instanced mesh itself cannot
    // be culled: it spans the whole neighbourhood). The sphere is generous so
    // shadows cast from just off-screen stay.
    const fr = this._fr, rd = this.pop.renderDist, rd2 = rd * rd;
    _sph.radius = 6;
    for (let pi = 0; pi < this._n; pi++) {
      const p = this._all[pi];
      const dx = p.pos.x - cam.x, dz = p.pos.z - cam.z;
      if (dx * dx + dz * dz > rd2) continue;
      if (fr) { _sph.center.set(p.pos.x, p.pos.y + 0.9, p.pos.z); if (!fr.intersectsSphere(_sph)) continue; }
      const m = M[p.skirt ? 1 : 0];
      const i = m.n++;
      if (p.fall > 0) {
        // fall backward along the push, pivoting at the feet
        const k = p.fall * p.fall * (3 - 2 * p.fall);
        q.setFromEuler(_fe.set(k * 1.5, p.fallYaw ?? p.heading, 0, 'YXZ'));
      } else q.setFromAxisAngle(up, p.heading);
      const fd = p.fade < 1 ? Math.max(0.02, p.fade * p.fade * (3 - 2 * p.fade)) : 1;
      s.set(p.ws * fd * p.hs, p.hs * fd, p.ws * fd * p.hs);
      m.mesh.setMatrixAt(i, mat.compose(p.pos, q, s));
      m.buf.aA.setXYZW(i, p.phase, p.state, p.speed, 0);
      m.buf.aB.setXYZW(i, p.lookYaw, p.lookPitch, p.seed, p.bag);
      m.buf.aShirt.setXYZ(i, p.shirt.r, p.shirt.g, p.shirt.b);
      m.buf.aPants.setXYZ(i, p.pants.r, p.pants.g, p.pants.b);
      m.buf.aSkin.setXYZW(i, p.skin[0], p.skin[1], p.skin[2], p.skin[3]);
    }
    for (const m of M) {
      m.mesh.count = m.n;
      m.mesh.instanceMatrix.needsUpdate = true;
      for (const b of Object.values(m.buf)) b.needsUpdate = true;
    }
  }
}

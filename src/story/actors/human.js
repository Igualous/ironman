import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { profileSurface, profileMesh, superEllipsoid, lathe } from '../../armor/geom.js';
import { texSet } from '../stage.js';

// ---------------------------------------------------------------------------
// Procedural human characters.
//
// Sculpted from lofted elliptic profiles (torso, limbs, skull) instead of
// primitives, with a full joint hierarchy (hips/spine/chest/neck/head, arms
// to hands, legs to feet), a face rig (hinged jaw for lip-sync, blinking
// eyelids, brows, irises), hair/beard/glasses variations and outfit sets.
// All animation is procedural: locomotion cycles, idle breathing, talk
// gestures, aiming, crouching, injuries, deaths and scripted poses.
//
// Faces -Z, feet at y = 0. Height ~1.78 m * build.height.
// ---------------------------------------------------------------------------

const geoCache = new Map();
function cached(key, fn) {
  if (!geoCache.has(key)) geoCache.set(key, fn());
  return geoCache.get(key);
}

// ---------------- materials ----------------
const matCache = new Map();
function fabric(color, { rough = 0.92, sheen = true, kind = 'fabric', scale = 0.35 } = {}) {
  const key = `${kind}:${color}:${rough}`;
  if (matCache.has(key)) return matCache.get(key);
  const T = texSet(kind, 11);
  const n = T.normalMap.clone(); n.needsUpdate = true; n.repeat.set(1 / scale, 1 / scale);
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, normalMap: n, normalScale: new THREE.Vector2(0.6, 0.6) });
  if (sheen) m.envMapIntensity = 0.6;
  matCache.set(key, m);
  return m;
}
function skinMat(color) {
  const key = `skin:${color}`;
  if (matCache.has(key)) return matCache.get(key);
  const T = texSet('skin', 5);
  const n = T.normalMap.clone(); n.needsUpdate = true; n.repeat.set(6, 6);
  const m = new THREE.MeshPhysicalMaterial({
    color, roughness: 0.55, metalness: 0, normalMap: n, normalScale: new THREE.Vector2(0.25, 0.25),
    sheen: 0.4, sheenColor: new THREE.Color(0xff9a80), sheenRoughness: 0.5, envMapIntensity: 0.5,
  });
  matCache.set(key, m);
  return m;
}
function plain(color, rough = 0.6, metal = 0, emissive = 0x000000, ei = 0) {
  const key = `p:${color}:${rough}:${metal}:${emissive}:${ei}`;
  if (matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive, emissiveIntensity: ei });
  matCache.set(key, m);
  return m;
}

// ---------------- outfits ----------------
// top: shirt/tank/suit/tunic/uniform; colours for each layer
export const OUTFITS = {
  tonySuit: { top: 'suit', shirt: 0xe8e6e0, jacket: 0x2a2c31, pants: 0x25272c, shoes: 0x14100e, belt: 0x111111 },
  tonyCaptive: { top: 'tank', shirt: 0x7d7a72, pants: 0x4a4a42, shoes: 0x3a3028, dirt: true, reactor: 'magnet' },
  tonyCasual: { top: 'tee', shirt: 0x1c1d20, pants: 0x2d3a52, shoes: 0x202020, reactor: 'arc' },
  tonyTux: { top: 'suit', shirt: 0xf2f2ee, jacket: 0x101114, pants: 0x101114, shoes: 0x0a0a0a, reactor: 'arc' },
  yinsen: { top: 'vest', shirt: 0x8c7a5e, jacket: 0x4c4232, pants: 0x5a5040, shoes: 0x3a2e22 },
  pepper: { top: 'dress', shirt: 0x1c2740, pants: 0x1c2740, shoes: 0x2a1a1a, female: true },
  rhodey: { top: 'uniform', shirt: 0x34486e, jacket: 0x2a3a5c, pants: 0x2a3a5c, shoes: 0x0c0c0c, belt: 0x0c0c0c },
  stane: { top: 'suit', shirt: 0xd8d4cc, jacket: 0x2e2a28, pants: 0x2e2a28, shoes: 0x120e0c },
  soldier: { top: 'combat', shirt: 0xa89a76, jacket: 0x6e6a52, pants: 0xa89a76, shoes: 0x5a4a36, helmet: 0x8a805e, camo: true },
  insurgent: { top: 'tunic', shirt: 0x6e6450, jacket: 0x3e3a30, pants: 0x6e6450, shoes: 0x2e2620, wrap: 0x8a7a60 },
  insurgent2: { top: 'tunic', shirt: 0x4a4e48, jacket: 0x2a2c28, pants: 0x4a4e48, shoes: 0x2a221c, wrap: 0x2a2a2a },
  insurgent3: { top: 'tunic', shirt: 0x8a7458, jacket: 0x55462e, pants: 0x8a7458, shoes: 0x33281c, cap: 0x7a6a50 },
  villager: { top: 'tunic', shirt: 0xc8bea6, jacket: null, pants: 0xc8bea6, shoes: 0x4a3a2a, cap: 0xe0dccc },
  villagerF: { top: 'robe', shirt: 0x5a3c4a, pants: 0x5a3c4a, shoes: 0x3a2a2a, wrap: 0x6a3c50, female: true },
  reporter: { top: 'suit', shirt: 0xd0d8e0, jacket: 0x4a5058, pants: 0x3a3e44, shoes: 0x1a1a1a },
  reporterF: { top: 'dress', shirt: 0x7a2a30, pants: 0x7a2a30, shoes: 0x1a1a1a, female: true },
  agent: { top: 'suit', shirt: 0xeeeeee, jacket: 0x1a1c20, pants: 0x1a1c20, shoes: 0x0a0a0a },
  worker: { top: 'tee', shirt: 0x4a5a6a, pants: 0x2a3040, shoes: 0x2a2420 },
};

// head variations
export const LOOKS = {
  tony: { skin: 0xd9a786, hair: 0x2a1c14, hairStyle: 'short', beard: 'goatee', brow: 0x241810 },
  yinsen: { skin: 0xb88866, hair: 0x9a958c, hairStyle: 'balding', beard: 'full', beardColor: 0x8e8a82, glasses: true, brow: 0x6a6660 },
  pepper: { skin: 0xf0c8aa, hair: 0xc8865a, hairStyle: 'long', beard: null, brow: 0x9a6040, female: true },
  rhodey: { skin: 0x6a4630, hair: 0x14100c, hairStyle: 'buzz', beard: 'mustache', brow: 0x100c08 },
  stane: { skin: 0xdcae92, hair: 0xd8d2ca, hairStyle: 'bald', beard: 'full', beardColor: 0xd8d2ca, brow: 0xb0a8a0, heavy: true },
  soldier: { skin: 0xd0a080, hair: 0x3a2a1a, hairStyle: 'buzz', beard: null, brow: 0x2a1a10 },
  insurgent: { skin: 0xb07c58, hair: 0x18120e, hairStyle: 'short', beard: 'full', beardColor: 0x18120e, brow: 0x120c08 },
  elder: { skin: 0xa87656, hair: 0xb8b2a8, hairStyle: 'short', beard: 'full', beardColor: 0xc8c2b8, brow: 0x8a8680 },
  woman: { skin: 0xc89070, hair: 0x1a120c, hairStyle: 'long', beard: null, brow: 0x1a120c, female: true },
  generic: { skin: 0xd4a080, hair: 0x3a2818, hairStyle: 'short', beard: null, brow: 0x2a1a10 },
  genericF: { skin: 0xe8b898, hair: 0x5a3820, hairStyle: 'long', beard: null, brow: 0x3a2818, female: true },
  bald: { skin: 0xc49070, hair: 0x2a2018, hairStyle: 'bald', beard: 'stubble', beardColor: 0x2a2018, brow: 0x2a2018 },
};

// ---------------- geometry helpers ----------------
function tube(keys, segs = 18, rings = 10, opts = {}) {
  return profileMesh(profileSurface(keys), { segments: segs, rings, capTop: opts.capTop, capBottom: opts.capBottom });
}

function mesh(geo, mat, parent, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function joint(parent, x, y, z, name) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.name = name;
  parent.add(g);
  return g;
}

// rifle (AK-pattern) built from lathes / superellipsoids, held in right hand
export function rifleModel() {
  return cached('rifle', () => {
    const g = new THREE.Group();
    const metal = plain(0x22211f, 0.45, 0.85);
    const wood = new THREE.MeshStandardMaterial({ color: 0x6a3c1c, roughness: 0.6, metalness: 0 });
    const parts = [
      [superEllipsoid(0.022, 0.035, 0.2, 0.3, 0.3, 10, 8), metal, 0, 0, -0.05],     // receiver
      [superEllipsoid(0.02, 0.03, 0.12, 0.3, 0.4, 10, 8), wood, 0, -0.005, -0.33],  // handguard
      [superEllipsoid(0.022, 0.05, 0.16, 0.25, 0.5, 10, 8), wood, 0, -0.03, 0.24],   // stock
      [superEllipsoid(0.014, 0.05, 0.022, 0.4, 0.5, 8, 6), wood, 0, -0.07, 0.05],   // grip
      [superEllipsoid(0.016, 0.075, 0.03, 0.4, 0.6, 8, 6), metal, 0, -0.08, -0.12], // magazine
    ];
    for (const [geo, m, x, y, z] of parts) mesh(geo, m, g, x, y, z);
    const barrel = mesh(lathe([[0.008, 0], [0.008, 0.42], [0.011, 0.42], [0.011, 0.46], [0, 0.46]], 10), metal, g, 0, 0.012, -0.24);
    barrel.rotation.x = -Math.PI / 2;
    g.userData.muzzle = new THREE.Vector3(0, 0.012, -0.71);
    return g;
  }).clone();
}

// ---------------------------------------------------------------------------
export class Human {
  constructor({ outfit = 'soldier', look = 'generic', height = 1, build = 1, name = '', weapon = null } = {}) {
    this.def = { outfit: OUTFITS[outfit] || OUTFITS.soldier, look: LOOKS[look] || LOOKS.generic, height, build };
    this.name = name;
    this.root = new THREE.Group();
    this.root.name = name || 'human';
    this.position = this.root.position;
    this.heading = 0;        // yaw, 0 = facing -Z
    this.state = 'idle';
    this.speed = 0;          // current locomotion speed (m/s)
    this.phase = Math.random() * 10;
    this.t = Math.random() * 10;
    this.talking = false;
    this.jaw = 0; this.jawTarget = 0;
    this.blink = 0; this.nextBlink = 2 + Math.random() * 3;
    this.lookTarget = null;
    this.gesture = 0;
    this.deadT = 0;
    this.hurtT = 0;
    this.pose = null;        // optional custom pose override (name)
    this.alive = true;
    this.poseBlend = 8;
    this.carry = null;
    this._build();
    if (weapon === 'rifle') this.giveRifle();
  }

  _build() {
    const O = this.def.outfit, L = this.def.look, B = this.def.build;
    const female = !!(O.female || L.female);
    const sw = female ? 0.86 : 1;      // shoulder width
    const hw = female ? 1.04 : 1;      // hip width
    const bulk = (L.heavy ? 1.12 : 1) * B;
    const skin = skinMat(L.skin);
    const top = fabric(O.top === 'suit' || O.top === 'vest' || O.top === 'uniform' || O.top === 'combat' ? O.jacket : O.shirt, { rough: O.top === 'suit' ? 0.75 : 0.92 });
    const shirt = fabric(O.shirt);
    const pants = fabric(O.pants);
    const shoes = plain(O.shoes, O.top === 'suit' ? 0.35 : 0.8, 0);
    const hair = fabric(L.hair, { rough: 0.7, scale: 0.05 });
    const dark = plain(0x0a0908, 0.4);
    this.mats = { skin, top, shirt, pants };

    const R = this.root;
    const body = joint(R, 0, 0, 0, 'body');
    body.scale.setScalar(this.def.height);
    this.body = body;
    const hips = joint(body, 0, 0.98, 0, 'hips');
    const spine = joint(hips, 0, 0.1, 0, 'spine');
    const chest = joint(spine, 0, 0.2, 0, 'chest');
    const neck = joint(chest, 0, 0.225, 0.01, 'neck');
    const head = joint(neck, 0, 0.06, -0.005, 'head');
    this.j = { body, hips, spine, chest, neck, head };

    // ---- pelvis / trousers top ----
    mesh(cached(`pelvis${hw}${bulk}`, () => tube([
      { y: -0.14, rx: 0.15 * hw * bulk, rz: 0.105 * bulk }, { y: -0.04, rx: 0.155 * hw * bulk, rz: 0.11 * bulk },
      { y: 0.06, rx: 0.14 * hw * bulk, rz: 0.1 * bulk }, { y: 0.1, rx: 0.135 * bulk, rz: 0.095 * bulk },
    ], 22, 6, { capBottom: true })), pants, hips);
    if (O.belt || O.top === 'combat' || O.top === 'uniform') {
      mesh(cached(`belt${bulk}`, () => tube([{ y: 0.035, rx: 0.147 * bulk, rz: 0.104 * bulk }, { y: 0.075, rx: 0.143 * bulk, rz: 0.1 * bulk }], 22, 1)), plain(O.belt || 0x2a241a, 0.5, 0.2), hips);
      mesh(cached('buckle', () => superEllipsoid(0.03, 0.02, 0.008, 0.3, 0.3, 8, 6)), plain(0x8a8a80, 0.3, 1), hips, 0, 0.055, -0.106 * bulk);
    }

    // ---- torso ----
    const torsoKeys = (s = 1) => [
      { y: -0.1, rx: 0.135 * bulk * s, rz: 0.094 * bulk * s }, { y: 0.06, rx: 0.138 * bulk * s, rz: 0.098 * bulk * s },
      { y: 0.24, rx: (female ? 0.145 : 0.158) * bulk * s, rz: (female ? 0.122 : 0.112) * bulk * s, cz: female ? -0.012 : 0 },
      { y: 0.36, rx: 0.175 * sw * bulk * s, rz: 0.108 * bulk * s }, { y: 0.42, rx: 0.16 * sw * bulk * s, rz: 0.09 * bulk * s },
      { y: 0.46, rx: 0.07 * s, rz: 0.06 * s },
    ];
    if (O.top === 'tank') {
      mesh(cached(`torsoSkin${sw}${bulk}${female}`, () => tube(torsoKeys(0.985), 24, 14, { capTop: true })), skin, spine, 0, 0, 0);
      // singlet: lower torso + straps
      mesh(cached(`tank${sw}${bulk}`, () => tube(torsoKeys(1.01).slice(0, 4).map((k, i) => (i === 3 ? { ...k, y: 0.33, rx: k.rx * 0.92 } : k)), 24, 10)), shirt, spine);
      for (const s of [-1, 1]) {
        const st = mesh(cached('strap', () => superEllipsoid(0.022, 0.07, 0.1, 0.3, 0.6, 8, 8)), shirt, spine, s * 0.09 * sw * bulk, 0.39, 0);
        st.rotation.z = s * 0.15;
      }
    } else {
      mesh(cached(`torso${O.top}${sw}${bulk}${female}`, () => tube(torsoKeys(1), 24, 14, { capTop: true })), top, spine);
    }
    if (O.top === 'suit' || O.top === 'uniform') {
      // shirt V + lapels
      const v = mesh(cached('shirtV', () => superEllipsoid(0.05, 0.11, 0.02, 0.6, 0.4, 10, 8)), shirt, spine, 0, 0.35, -0.108 * bulk);
      v.rotation.x = 0.12;
      for (const s of [-1, 1]) {
        const lap = mesh(cached('lapel', () => superEllipsoid(0.035, 0.12, 0.012, 0.4, 0.4, 8, 8)), top, spine, s * 0.055, 0.33, -0.114 * bulk);
        lap.rotation.set(0.14, s * 0.25, s * 0.3);
      }
      if (O.top === 'uniform') {
        mesh(cached('tie', () => superEllipsoid(0.018, 0.1, 0.01, 0.5, 0.6, 8, 8)), plain(0x101828, 0.6), spine, 0, 0.3, -0.114 * bulk);
        for (const s of [-1, 1]) mesh(cached('ribbons', () => superEllipsoid(0.035, 0.012, 0.006, 0.2, 0.2, 6, 4)), plain(s < 0 ? 0x8a3030 : 0xc0a040, 0.5), spine, s * 0.07, 0.34, -0.11 * bulk);
      }
    }
    if (O.top === 'vest' || O.top === 'combat') {
      const vk = torsoKeys(1.07).slice(0, 5);
      mesh(cached(`vest${O.top}${sw}${bulk}`, () => tube(vk, 22, 10)), O.top === 'combat' ? fabric(O.jacket, { rough: 0.85 }) : fabric(O.jacket), spine);
      if (O.top === 'combat') {
        for (let i = 0; i < 3; i++) mesh(cached('pouch', () => superEllipsoid(0.04, 0.05, 0.025, 0.3, 0.3, 8, 6)), fabric(O.jacket), spine, -0.08 + i * 0.08, 0.12, -0.125 * bulk);
      }
    }
    if (O.top === 'tunic' || O.top === 'robe' || O.top === 'dress') {
      // long shirt / dress skirt hanging from the waist (swings with hips)
      const len = O.top === 'dress' ? 0.42 : O.top === 'robe' ? 0.78 : 0.55;
      const flare = O.top === 'dress' ? 1.0 : 1.22;
      mesh(cached(`skirt${O.top}${bulk}${hw}`, () => tube([
        { y: -len, rx: 0.19 * flare * hw * bulk, rz: 0.15 * flare * bulk }, { y: -0.2, rx: 0.165 * hw * bulk, rz: 0.125 * bulk },
        { y: 0.0, rx: 0.152 * hw * bulk, rz: 0.11 * bulk }, { y: 0.1, rx: 0.14 * bulk, rz: 0.1 * bulk },
      ], 24, 8)), O.top === 'dress' ? shirt : top === shirt ? shirt : shirt, hips);
      if (O.jacket && O.top === 'tunic') mesh(cached(`waistcoat${bulk}`, () => tube(torsoKeys(1.05).slice(0, 5), 22, 10)), fabric(O.jacket), spine);
    }
    if (O.reactor) {
      // ARC reactor / electromagnet glow under the shirt
      const glow = new THREE.MeshStandardMaterial({ color: 0xbfefff, emissive: 0x8fdcff, emissiveIntensity: O.reactor === 'arc' ? 1.8 : 1.2 });
      const ring = mesh(cached('reactorRing', () => lathe([[0.0, 0], [0.034, 0], [0.04, 0.008], [0.034, 0.014]], 20)), plain(0x9aa0a8, 0.3, 1), spine, 0, 0.28, -0.12 * bulk);
      ring.rotation.x = -Math.PI / 2;
      const core = mesh(cached('reactorCore', () => new THREE.CircleGeometry(0.03, 20)), glow, spine, 0, 0.28, -0.132 * bulk);
      core.rotation.y = Math.PI;
      this.reactorLight = new THREE.PointLight(0x8fdcff, O.reactor === 'arc' ? 0.6 : 0.3, 2.5, 2);
      this.reactorLight.position.set(0, 0.28, -0.25);
      spine.add(this.reactorLight);
      if (O.reactor === 'magnet') {
        // wires to the car battery
        const wire = mesh(cached('wire', () => new THREE.TorusGeometry(0.16, 0.006, 6, 20, Math.PI * 0.8)), plain(0x8a2a1a, 0.5), spine, 0.06, 0.12, -0.12);
        wire.rotation.set(0, 0, -1.2);
      }
    }

    // ---- neck & head ----
    mesh(cached(`neck${bulk}`, () => tube([{ y: -0.04, rx: 0.06 * bulk, rz: 0.058 * bulk }, { y: 0.1, rx: 0.052 * bulk, rz: 0.052 * bulk }], 14, 3)), skin, neck);
    if (O.top === 'suit' || O.top === 'uniform' || O.top === 'tee') {
      mesh(cached('collar', () => tube([{ y: -0.04, rx: 0.068, rz: 0.066 }, { y: 0.02, rx: 0.064, rz: 0.062 }], 16, 1)), O.top === 'tee' ? shirt : shirt, neck);
    }
    this._buildHead(head, L, skin, hair, dark, O);

    // ---- arms ----
    this.arms = {};
    for (const s of [-1, 1]) {
      const key = s < 0 ? 'left' : 'right';
      const sh = joint(chest, s * 0.18 * sw * bulk, 0.2, 0, key + 'Shoulder');
      const sleeveMat = (O.top === 'tank') ? skin : top;
      mesh(cached(`delt${sw}${bulk}${O.top}`, () => superEllipsoid(0.058 * bulk, 0.06, 0.06 * bulk, 0.8, 0.8, 12, 10)), sleeveMat, sh, 0, -0.01, 0);
      mesh(cached(`uarm${bulk}`, () => tube([{ y: -0.29, rx: 0.042 * bulk, rz: 0.045 * bulk }, { y: -0.15, rx: 0.05 * bulk, rz: 0.054 * bulk }, { y: 0, rx: 0.054 * bulk, rz: 0.058 * bulk }], 14, 6)), sleeveMat, sh);
      const el = joint(sh, 0, -0.29, 0, key + 'Elbow');
      const shortSleeve = O.top === 'tank' || O.top === 'tee' || O.top === 'combat' && false;
      mesh(cached(`elb${bulk}`, () => superEllipsoid(0.043 * bulk, 0.04, 0.045 * bulk, 1, 1, 10, 8)), shortSleeve ? skin : sleeveMat, el);
      mesh(cached(`farm${bulk}`, () => tube([{ y: -0.25, rx: 0.03, rz: 0.026 }, { y: -0.12, rx: 0.04 * bulk, rz: 0.038 * bulk }, { y: 0, rx: 0.043 * bulk, rz: 0.044 * bulk }], 14, 6)), shortSleeve ? skin : sleeveMat, el);
      if (O.top === 'tee') mesh(cached('teeSleeve', () => tube([{ y: -0.16, rx: 0.056, rz: 0.06 }, { y: 0.02, rx: 0.062, rz: 0.066 }], 14, 2)), shirt, sh);
      if (!shortSleeve && O.top !== 'tank') mesh(cached('cuff', () => tube([{ y: -0.25, rx: 0.034, rz: 0.031 }, { y: -0.2, rx: 0.036, rz: 0.034 }], 12, 1)), O.top === 'suit' ? shirt : sleeveMat, el);
      const wr = joint(el, 0, -0.25, 0, key + 'Wrist');
      const hand = this._hand(wr, s, skin);
      this.arms[key] = { shoulder: sh, elbow: el, wrist: wr, hand, side: s };
    }

    // ---- legs ----
    this.legs = {};
    for (const s of [-1, 1]) {
      const key = s < 0 ? 'left' : 'right';
      const th = joint(hips, s * 0.09 * hw * bulk, -0.06, 0, key + 'Hip');
      mesh(cached(`thigh${bulk}${hw}`, () => tube([{ y: -0.44, rx: 0.052 * bulk, rz: 0.056 * bulk }, { y: -0.22, rx: 0.068 * bulk, rz: 0.072 * bulk }, { y: 0.02, rx: 0.08 * bulk * hw, rz: 0.084 * bulk }], 16, 8)), pants, th);
      const kn = joint(th, 0, -0.44, 0, key + 'Knee');
      mesh(cached(`knee${bulk}`, () => superEllipsoid(0.052 * bulk, 0.05, 0.056 * bulk, 1, 1, 10, 8)), pants, kn);
      mesh(cached(`shin${bulk}`, () => tube([{ y: -0.42, rx: 0.036, rz: 0.038 }, { y: -0.2, rx: 0.048 * bulk, rz: 0.054 * bulk, cz: 0.008 }, { y: 0, rx: 0.05 * bulk, rz: 0.054 * bulk }], 14, 8)), O.top === 'dress' ? skin : pants, kn);
      const an = joint(kn, 0, -0.42, 0, key + 'Ankle');
      const heel = O.top === 'dress' ? 0.7 : 1;
      mesh(cached(`shoe${heel}`, () => superEllipsoid(0.045, 0.04 * heel, 0.125, 0.45, 0.6, 14, 10)), shoes, an, 0, -0.03, -0.045);
      mesh(cached('sole', () => superEllipsoid(0.048, 0.01, 0.13, 0.2, 0.6, 12, 4)), plain(0x151210, 0.9), an, 0, -0.068, -0.045);
      if (O.top === 'combat') mesh(cached('bootTop', () => tube([{ y: -0.04, rx: 0.046, rz: 0.05 }, { y: 0.12, rx: 0.044, rz: 0.048 }], 12, 2)), shoes, an);
      this.legs[key] = { hip: th, knee: kn, ankle: an, side: s };
    }

    // bake: merge static meshes per joint by material (draw-call budget)
    bake(this.root);
    this.root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }

  _hand(wr, s, skin) {
    const hand = joint(wr, 0, -0.01, 0, 'hand');
    mesh(cached('palm', () => superEllipsoid(0.022, 0.05, 0.042, 0.55, 0.55, 10, 8)), skin, hand, 0, -0.045, 0);
    // fingers as one curled group so grips read
    const fingers = joint(hand, 0, -0.09, 0, 'fingers');
    for (let i = 0; i < 4; i++) {
      mesh(cached('finger', () => superEllipsoid(0.0095, 0.038, 0.0095, 0.8, 0.8, 8, 6)), skin, fingers, 0, -0.03, -0.028 + i * 0.019);
    }
    const thumb = mesh(cached('thumb', () => superEllipsoid(0.011, 0.034, 0.011, 0.8, 0.8, 8, 6)), skin, hand, -s * 0.012, -0.05, -0.038);
    thumb.rotation.set(0.6, 0, s * 0.4);
    hand.userData.fingers = fingers;
    return hand;
  }

  _buildHead(head, L, skin, hair, dark, O) {
    const female = !!L.female;
    const hs = female ? 0.95 : 1;
    // skull + cranium
    mesh(cached(`skull${hs}`, () => {
      const g = superEllipsoid(0.083 * hs, 0.105 * hs, 0.098 * hs, 0.85, 0.9, 26, 20);
      return g;
    }), skin, head, 0, 0.1, 0.005);
    // cheekbones / face front (slightly flattened mask)
    mesh(cached(`face${hs}`, () => superEllipsoid(0.07 * hs, 0.07 * hs, 0.05, 0.8, 0.8, 18, 14)), skin, head, 0, 0.075, -0.05);
    // nose
    const nose = mesh(cached('nose', () => superEllipsoid(0.012, 0.03, 0.02, 0.7, 0.6, 10, 8)), skin, head, 0, 0.085, -0.1);
    nose.rotation.x = -0.25;
    mesh(cached('noseTip', () => superEllipsoid(0.015, 0.012, 0.014, 0.9, 0.9, 10, 8)), skin, head, 0, 0.062, -0.106);
    // ears
    for (const s of [-1, 1]) {
      const ear = mesh(cached('ear', () => superEllipsoid(0.01, 0.028, 0.02, 0.8, 0.8, 8, 8)), skin, head, s * 0.083 * hs, 0.095, 0.005);
      ear.rotation.y = s * 0.3;
    }
    // eyes: sockets, whites, irises, lids, brows
    const eyeWhite = plain(0xe8e4dc, 0.25);
    const iris = plain(L.eye || 0x3a2818, 0.2);
    this.lids = [];
    this.brows = [];
    for (const s of [-1, 1]) {
      mesh(cached('socket', () => superEllipsoid(0.02, 0.012, 0.01, 0.9, 0.9, 10, 6)), plain(0x000000, 1).clone(), head, s * 0.032, 0.105, -0.085).material.color.set(new THREE.Color(L.skin).multiplyScalar(0.55));
      mesh(cached('eyeball', () => new THREE.SphereGeometry(0.0125, 12, 10)), eyeWhite, head, s * 0.032, 0.105, -0.083);
      mesh(cached('iris', () => new THREE.SphereGeometry(0.0068, 10, 8)), iris, head, s * 0.032, 0.105, -0.0925);
      const lid = mesh(cached('lid', () => superEllipsoid(0.0145, 0.0135, 0.0135, 0.9, 0.9, 12, 8)), skin, head, s * 0.032, 0.106, -0.084);
      lid.scale.y = 0.05;
      lid.userData.anim = true;
      this.lids.push(lid);
      const brow = mesh(cached('brow', () => superEllipsoid(0.02, 0.0045, 0.007, 0.5, 0.6, 8, 4)), fabric(L.brow, { rough: 0.8 }), head, s * 0.033, 0.126, -0.093);
      brow.rotation.z = -s * 0.1;
      brow.userData.anim = true;
      this.brows.push(brow);
    }
    if (L.glasses) {
      const rim = plain(0x2a2420, 0.3, 0.6);
      for (const s of [-1, 1]) {
        const r = mesh(cached('rim', () => new THREE.TorusGeometry(0.019, 0.0018, 6, 18)), rim, head, s * 0.033, 0.105, -0.104);
        r.scale.y = 0.78;
      }
      const lens = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transmission: 0.9, roughness: 0.05, transparent: true, opacity: 0.25 });
      for (const s of [-1, 1]) mesh(cached('lens', () => new THREE.CircleGeometry(0.018, 14)), lens, head, s * 0.033, 0.105, -0.105).rotation.y = Math.PI;
      mesh(cached('bridge', () => superEllipsoid(0.008, 0.002, 0.002, 1, 1, 6, 4)), rim, head, 0, 0.108, -0.106);
    }

    // jaw: hinged group so the chin/mouth move when talking
    const jaw = joint(head, 0, 0.065, -0.02, 'jaw');
    this.j.jaw = jaw;
    mesh(cached(`jaw${hs}`, () => superEllipsoid(0.062 * hs, 0.038, 0.055, 0.75, 0.8, 16, 10)), skin, jaw, 0, -0.025, -0.03);
    mesh(cached('lipLow', () => superEllipsoid(0.02, 0.006, 0.008, 0.6, 0.6, 10, 6)), plain(new THREE.Color(L.skin).multiplyScalar(0.72).getHex(), 0.4), jaw, 0, -0.008, -0.083);
    mesh(cached('lipUp', () => superEllipsoid(0.021, 0.006, 0.008, 0.6, 0.6, 10, 6)), plain(new THREE.Color(L.skin).multiplyScalar(0.72).getHex(), 0.4), head, 0, 0.055, -0.098);
    mesh(cached('mouth', () => superEllipsoid(0.018, 0.006, 0.01, 0.8, 0.8, 8, 6)), dark, head, 0, 0.05, -0.088);

    // hair
    const st = L.hairStyle;
    if (st !== 'bald') {
      if (st === 'balding') {
        mesh(cached('hairRing', () => superEllipsoid(0.088, 0.06, 0.1, 0.8, 0.9, 20, 12)), hair, head, 0, 0.1, 0.012);
      } else {
        const cap = st === 'buzz' ? [0.086, 0.1, 0.1] : [0.09, 0.105, 0.104];
        const g = cached(`hair${st}${hs}`, () => {
          const geo = superEllipsoid(cap[0] * hs, cap[1] * hs, cap[2] * hs, 0.8, 0.85, 24, 16);
          // cut the face opening: push front-lower verts back into the skull
          const p = geo.attributes.position;
          for (let i = 0; i < p.count; i++) {
            const y = p.getY(i), z = p.getZ(i);
            if (z < -0.03 && y < 0.035) p.setZ(i, z * 0.4);
            if (y < -0.02 && z < 0.04) p.setY(i, Math.max(y, -0.02));
          }
          geo.computeVertexNormals();
          return geo;
        });
        mesh(g, hair, head, 0, 0.112, 0.008);
        if (st === 'short') {
          // tousled top volume (Tony)
          const tuft = mesh(cached('tuft', () => superEllipsoid(0.07, 0.03, 0.08, 0.7, 0.7, 14, 8)), hair, head, 0, 0.205, -0.015);
          tuft.rotation.x = -0.15;
        }
        if (st === 'long') {
          mesh(cached('longHair', () => tube([{ y: -0.24, rx: 0.09, rz: 0.04, cz: 0.07 }, { y: -0.1, rx: 0.1, rz: 0.055, cz: 0.06 }, { y: 0.02, rx: 0.098, rz: 0.07, cz: 0.045 }, { y: 0.09, rx: 0.09, rz: 0.08, cz: 0.025 }], 18, 8, { capBottom: true })), hair, head, 0, 0.1, 0.01);
        }
      }
    }
    // headwear
    const O2 = O;
    if (O2.helmet) {
      mesh(cached('helmet', () => superEllipsoid(0.115, 0.08, 0.13, 0.7, 0.85, 20, 12)), plain(O2.helmet, 0.8), head, 0, 0.175, 0.012);
      mesh(cached('helmetRim', () => tube([{ y: -0.01, rx: 0.12, rz: 0.135 }, { y: 0.01, rx: 0.118, rz: 0.133 }], 20, 1)), plain(O2.helmet, 0.8), head, 0, 0.13, 0.012);
    } else if (O2.wrap) {
      // turban / head wrap: layered torus bands
      for (let i = 0; i < 3; i++) {
        const t = mesh(cached('wrapBand', () => new THREE.TorusGeometry(0.09, 0.025, 8, 22)), fabric(O2.wrap), head, 0, 0.15 + i * 0.025, 0.01);
        t.rotation.x = Math.PI / 2 + (i - 1) * 0.12;
        t.scale.set(1 - i * 0.12, 1.1 - i * 0.12, 1);
      }
      mesh(cached('wrapTop', () => superEllipsoid(0.07, 0.04, 0.08, 0.8, 0.8, 14, 8)), fabric(O2.wrap), head, 0, 0.205, 0.01);
    } else if (O2.cap) {
      // pakol / taqiyah
      mesh(cached('pakol', () => tube([{ y: 0, rx: 0.098, rz: 0.108 }, { y: 0.05, rx: 0.1, rz: 0.11 }, { y: 0.07, rx: 0.08, rz: 0.09 }], 20, 3, { capTop: true })), fabric(O2.cap), head, 0, 0.165, 0.01);
      mesh(cached('pakolRoll', () => new THREE.TorusGeometry(0.1, 0.018, 8, 22)), fabric(O2.cap), head, 0, 0.17, 0.01).rotation.x = Math.PI / 2;
    }

    // facial hair
    const beardMat = fabric(L.beardColor || L.hair, { rough: 0.85, scale: 0.05 });
    if (L.beard === 'goatee') {
      // Tony's sculpted goatee + mustache + thin jaw strap
      mesh(cached('goatee', () => superEllipsoid(0.022, 0.024, 0.012, 0.7, 0.7, 10, 8)), beardMat, this.j.jaw, 0, -0.038, -0.078);
      mesh(cached('stache', () => superEllipsoid(0.026, 0.0055, 0.008, 0.5, 0.6, 10, 6)), beardMat, head, 0, 0.064, -0.103);
      for (const s of [-1, 1]) {
        const m = mesh(cached('stacheSide', () => superEllipsoid(0.004, 0.018, 0.006, 0.8, 0.8, 6, 6)), beardMat, head, s * 0.022, 0.05, -0.098);
        m.rotation.z = s * 0.2;
        const strap = mesh(cached('strap2', () => superEllipsoid(0.003, 0.03, 0.02, 0.8, 0.8, 6, 6)), beardMat, this.j.jaw, s * 0.052, -0.02, -0.05);
        strap.rotation.set(0.2, s * 0.6, 0);
      }
    } else if (L.beard === 'full') {
      mesh(cached('beard', () => superEllipsoid(0.066, 0.05, 0.06, 0.75, 0.75, 16, 10)), beardMat, this.j.jaw, 0, -0.035, -0.035);
      mesh(cached('stacheF', () => superEllipsoid(0.03, 0.008, 0.012, 0.6, 0.6, 10, 6)), beardMat, head, 0, 0.062, -0.1);
    } else if (L.beard === 'mustache') {
      mesh(cached('stacheM', () => superEllipsoid(0.026, 0.006, 0.01, 0.6, 0.6, 10, 6)), beardMat, head, 0, 0.063, -0.102);
    } else if (L.beard === 'stubble') {
      const sm = beardMat.clone(); sm.transparent = true; sm.opacity = 0.35;
      mesh(cached('stubble', () => superEllipsoid(0.064, 0.04, 0.057, 0.75, 0.8, 16, 10)), sm, this.j.jaw, 0, -0.024, -0.031);
    }
    if (O.dirt) {
      // grime + cuts on face (captivity)
      const g = plain(0x3a2a20, 1).clone(); g.transparent = true; g.opacity = 0.35;
      mesh(cached('grime', () => superEllipsoid(0.03, 0.02, 0.01, 1, 1, 8, 6)), g, head, 0.03, 0.135, -0.09);
    }
  }

  giveRifle() {
    // carried in chest space (shouldered when aiming, low-ready otherwise):
    // reads correctly in every pose without hand IK
    this.rifle = rifleModel();
    this.j.chest.add(this.rifle);
    this.rifle.position.set(0.07, 0.02, -0.3);
    this.rifle.rotation.set(0.7, 0.2, 0);
    this.state = 'aim';
    return this.rifle;
  }

  dropRifle() {
    if (!this.rifle) return;
    this.rifle.parent?.remove(this.rifle);
    this.rifle = null;
  }

  muzzleWorld(out) {
    if (!this.rifle) return this.j.chest.getWorldPosition(out);
    return this.rifle.localToWorld(out.copy(this.rifle.userData.muzzle));
  }

  headWorld(out) { return this.j.head.getWorldPosition(out).setY(out.y + 0.08); }
  chestWorld(out) { return this.j.chest.getWorldPosition(out).setY(out.y + 0.1); }

  // dialogue hooks
  talk(on, gesture) { this.talking = on; if (on) this.gesture = gesture ?? (Math.random() < 0.6 ? 1 : 2); }
  mouthPulse() { this.jawTarget = 0.18 + Math.random() * 0.14; }

  lookAt(p) { this.lookTarget = p; }
  face(p) { this.heading = Math.atan2(-(p.x - this.position.x), -(p.z - this.position.z)); this.root.rotation.y = this.heading; }

  kill(dir = null) {
    if (!this.alive) return;
    this.alive = false;
    this.state = 'dead';
    this.deadT = 0;
    this.deathDir = dir ? Math.sign(dir) || 1 : (Math.random() < 0.5 ? -1 : 1);
    this.deathVariant = Math.floor(Math.random() * 2);
  }

  hurt() { this.hurtT = 0.35; }

  // -----------------------------------------------------------------------
  // Animation
  // -----------------------------------------------------------------------
  update(dt) {
    this.t += dt;
    const J = this.j, A = this.arms, Lg = this.legs;
    const k = 1 - Math.exp(-this.poseBlend * dt);
    this.root.rotation.y = this.heading;

    // ---- face: blink, jaw, brows ----
    this.nextBlink -= dt;
    if (this.nextBlink < 0) { this.blink = 1; this.nextBlink = 2 + Math.random() * 4; }
    this.blink = Math.max(0, this.blink - dt * 7);
    const closed = this.state === 'dead' || this.pose === 'unconscious' ? 1 : this.blink;
    for (const l of this.lids) l.scale.y = 0.05 + closed * 0.95;
    if (this.talking) {
      if (Math.random() < dt * 9) this.jawTarget = Math.max(this.jawTarget, 0.1 + Math.random() * 0.2);
      this.jawTarget *= Math.exp(-dt * 10);
    } else this.jawTarget *= Math.exp(-dt * 14);
    this.jaw += (this.jawTarget - this.jaw) * Math.min(1, dt * 25);
    J.jaw.rotation.x = this.jaw;
    const browUp = this.talking ? Math.max(0, Math.sin(this.t * 2.3)) * 0.006 : 0;
    for (const b of this.brows) b.position.y = 0.126 + browUp;

    if (this.state === 'dead') { this._dead(dt); return; }

    // ---- target pose ----
    const P = this._targetPose(dt);
    // poses are authored with +x = flex forward for every joint; three.js
    // swings a hanging limb forward with -x... so flip once here
    const set = (obj, r) => {
      obj.rotation.x += (-r[0] - obj.rotation.x) * k;
      obj.rotation.y += ((r[1] || 0) - obj.rotation.y) * k;
      obj.rotation.z += ((r[2] || 0) - obj.rotation.z) * k;
    };
    set(J.hips, P.hips); set(J.spine, P.spine); set(J.chest, P.chest); set(J.neck, P.neck); set(J.head, P.head);
    J.hips.position.y += ((0.98 + (P.hipY || 0)) - J.hips.position.y) * Math.min(1, k * 1.5);
    J.hips.position.z += ((P.hipZ || 0) - J.hips.position.z) * k;
    for (const key of ['left', 'right']) {
      const a = P.arms[key], l = P.legs[key];
      set(A[key].shoulder, a.sh); set(A[key].elbow, a.el); set(A[key].wrist, a.wr || [0, 0, 0]);
      A[key].hand.userData.fingers.rotation.z += ((a.grip ?? 0.4) * -A[key].side - A[key].hand.userData.fingers.rotation.z) * k;
      set(Lg[key].hip, l.hip); set(Lg[key].knee, l.knee); set(Lg[key].ankle, l.ankle);
    }

    if (this.rifle) {
      const aiming = (this.pose || this.state) === 'aim' && this.speed < 0.2;
      const rp = this.rifle.position, rr = this.rifle.rotation;
      const kk = Math.min(1, dt * 10);
      rp.x += ((aiming ? 0.1 : 0.06) - rp.x) * kk;
      rp.y += ((aiming ? 0.2 : 0.03) - rp.y) * kk;
      rp.z += ((aiming ? -0.48 : -0.3) - rp.z) * kk;
      rr.x += ((aiming ? 0 : 0.75) - rr.x) * kk;
      rr.y += ((aiming ? 0.03 : 0.5) - rr.y) * kk;
      rr.z += ((aiming ? 0 : 0.2) - rr.z) * kk;
    }

    // look-at: turn head toward target (clamped), on top of pose
    if (this.lookTarget && this.state !== 'dead') {
      J.head.getWorldPosition(_v);
      const dx = this.lookTarget.x - _v.x, dz = this.lookTarget.z - _v.z, dy = this.lookTarget.y - _v.y;
      let yaw = Math.atan2(-dx, -dz) - this.heading;
      yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      yaw = THREE.MathUtils.clamp(yaw, -1.1, 1.1);
      const pitch = THREE.MathUtils.clamp(Math.atan2(dy, Math.hypot(dx, dz)), -0.6, 0.5);
      this._ly = (this._ly || 0) + (yaw - (this._ly || 0)) * Math.min(1, dt * 5);
      this._lp = (this._lp || 0) + (pitch - (this._lp || 0)) * Math.min(1, dt * 5);
      J.neck.rotation.y += this._ly * 0.35;
      J.head.rotation.y += this._ly * 0.6 - J.head.rotation.y * 0;
      J.head.rotation.x += this._lp * 0.7;
      J.chest.rotation.y += this._ly * 0.15;
    }
  }

  _targetPose(dt) {
    const t = this.t;
    const s = this.speed;
    const st = this.pose || this.state;
    const breath = Math.sin(t * 1.6) * 0.02;
    const P = {
      hips: [0, 0, 0], spine: [breath * 0.5, 0, 0], chest: [breath, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], hipY: 0,
      arms: {
        left: { sh: [0.05, 0, 0.12], el: [-0.25, 0, 0], grip: 0.5 },
        right: { sh: [0.05, 0, -0.12], el: [-0.25, 0, 0], grip: 0.5 },
      },
      legs: {
        left: { hip: [0, 0, 0.02], knee: [0.03, 0, 0], ankle: [0, 0, 0] },
        right: { hip: [0, 0, -0.02], knee: [0.03, 0, 0], ankle: [0, 0, 0] },
      },
    };
    // ---- locomotion (blended by speed) ----
    if (s > 0.2 && !['sit', 'lie', 'unconscious', 'bound', 'kneel', 'podium'].includes(st)) {
      const run = Math.min(1, Math.max(0, (s - 2.5) / 2.5));
      const crouch = st === 'crouch' ? 1 : 0;
      this.phase += dt * s * (run > 0.5 ? 1.45 : 1.9) / (this.def.height);
      const ph = this.phase;
      const sw = Math.sin(ph), cw = Math.cos(ph);
      const stride = 0.42 + run * 0.35;
      P.legs.left.hip = [sw * stride - crouch * 0.6, 0, 0.02];
      P.legs.right.hip = [-sw * stride - crouch * 0.6, 0, -0.02];
      P.legs.left.knee = [Math.max(0, -cw) * (0.7 + run * 0.7) + 0.08 + crouch * 1.0, 0, 0];
      P.legs.right.knee = [Math.max(0, cw) * (0.7 + run * 0.7) + 0.08 + crouch * 1.0, 0, 0];
      P.legs.left.ankle = [-sw * 0.2 - crouch * 0.4, 0, 0];
      P.legs.right.ankle = [sw * 0.2 - crouch * 0.4, 0, 0];
      P.hipY = -Math.abs(Math.cos(ph)) * (0.03 + run * 0.03) - crouch * 0.28 + 0.015;
      P.hips = [run * 0.12 + crouch * 0.35, sw * 0.12, 0];
      P.spine = [run * 0.1 + crouch * 0.1, -sw * 0.08, 0];
      P.chest = [0, -sw * 0.1, 0];
      const armSw = 0.45 + run * 0.5;
      P.arms.left.sh = [-sw * armSw, 0, 0.1];
      P.arms.right.sh = [sw * armSw, 0, -0.1];
      P.arms.left.el = [-0.3 - run * 0.9, 0, 0];
      P.arms.right.el = [-0.3 - run * 0.9, 0, 0];
      if (st === 'panic') { P.arms.left.sh = [-2.6, 0, 0.3]; P.arms.right.sh = [-2.6, 0, -0.3]; P.arms.left.el = [-1.2, 0, 0]; P.arms.right.el = [-1.2, 0, 0]; P.spine[0] += 0.25; }
    } else {
      // ---- static states ----
      switch (st) {
        case 'crouch':
          P.hipY = -0.42; P.hips = [0.5, 0, 0]; P.spine = [0.2, 0, 0];
          P.legs.left.hip = [-1.4, 0, 0.1]; P.legs.left.knee = [2.2, 0, 0]; P.legs.left.ankle = [-0.7, 0, 0];
          P.legs.right.hip = [-0.6, 0, -0.1]; P.legs.right.knee = [2.0, 0, 0]; P.legs.right.ankle = [0.3, 0, 0];
          break;
        case 'cower':
          P.hipY = -0.45; P.hips = [0.7, 0, 0]; P.spine = [0.5, 0, 0]; P.neck = [0.4, 0, 0];
          P.legs.left.hip = [-1.6, 0, 0.15]; P.legs.left.knee = [2.4, 0, 0]; P.legs.left.ankle = [-0.8, 0, 0];
          P.legs.right.hip = [-1.6, 0, -0.15]; P.legs.right.knee = [2.4, 0, 0]; P.legs.right.ankle = [-0.8, 0, 0];
          P.arms.left.sh = [-2.4, 0, 0.6]; P.arms.left.el = [-2.0, 0, 0];
          P.arms.right.sh = [-2.4, 0, -0.6]; P.arms.right.el = [-2.0, 0, 0];
          break;
        case 'kneel':
          P.hipY = -0.48; P.spine = [-0.05, 0, 0];
          P.legs.left.hip = [-1.5, 0, 0.05]; P.legs.left.knee = [1.6, 0, 0]; P.legs.left.ankle = [-0.1, 0, 0];
          P.legs.right.hip = [0.1, 0, -0.05]; P.legs.right.knee = [1.65, 0, 0]; P.legs.right.ankle = [0.6, 0, 0];
          break;
        case 'bound':
          // kneeling, hands tied behind, head down
          P.hipY = -0.5; P.neck = [0.35, 0, 0];
          P.legs.left.hip = [0.05, 0, 0.08]; P.legs.left.knee = [1.6, 0, 0]; P.legs.left.ankle = [0.7, 0, 0];
          P.legs.right.hip = [0.05, 0, -0.08]; P.legs.right.knee = [1.6, 0, 0]; P.legs.right.ankle = [0.7, 0, 0];
          P.arms.left.sh = [0.5, 0, 0.25]; P.arms.left.el = [-0.9, 0.3, 0];
          P.arms.right.sh = [0.5, 0, -0.25]; P.arms.right.el = [-0.9, -0.3, 0];
          break;
        case 'sit':
          P.hipY = -0.5; P.hipZ = 0.05;
          P.legs.left.hip = [-1.5, 0, 0.08]; P.legs.left.knee = [1.5, 0, 0];
          P.legs.right.hip = [-1.5, 0, -0.08]; P.legs.right.knee = [1.5, 0, 0];
          P.arms.left.sh = [-0.5, 0, 0.15]; P.arms.left.el = [-0.9, 0, 0];
          P.arms.right.sh = [-0.5, 0, -0.15]; P.arms.right.el = [-0.9, 0, 0];
          break;
        case 'lie': case 'unconscious':
          // flat on back (the root is rotated by the caller); limp limbs
          P.arms.left.sh = [0.1, 0, 0.35]; P.arms.right.sh = [0.1, 0, -0.35];
          P.arms.left.el = [-0.2, 0, 0]; P.arms.right.el = [-0.2, 0, 0];
          P.neck = [0, 0, 0]; P.head = [0, 0.4, 0];
          break;
        case 'aim': {
          // rifle shouldered, aiming forward
          P.spine = [0.04, 0, 0]; P.chest = [0, 0, 0]; P.neck = [0.05, 0, 0]; P.head = [0.08, 0, 0.12];
          P.arms.right.sh = [-0.75, 0.0, 0.25]; P.arms.right.el = [-1.6, 0, 0]; P.arms.right.wr = [0, 0, 0];
          P.arms.left.sh = [-1.25, -0.2, 0.35]; P.arms.left.el = [-0.7, 0, 0];
          P.legs.left.hip = [-0.2, 0, 0.1]; P.legs.right.hip = [0.15, 0, -0.08]; P.legs.left.knee = [0.2, 0, 0];
          if (this.aimPitch) { P.chest[0] -= this.aimPitch * 0.6; P.neck[0] -= this.aimPitch * 0.4; }
          break;
        }
        case 'hold':
          // rifle held low, relaxed
          P.arms.right.sh = [-0.4, -0.1, -0.2]; P.arms.right.el = [-1.1, 0, 0];
          P.arms.left.sh = [-0.7, 0.4, 0.15]; P.arms.left.el = [-1.0, 0, 0];
          break;
        case 'work':
          // hunched over a bench, hands busy
          P.spine = [0.3, 0, 0]; P.neck = [0.35, 0, 0];
          P.arms.left.sh = [-0.9 + Math.sin(t * 3) * 0.08, 0, 0.2]; P.arms.left.el = [-1.3, 0, 0];
          P.arms.right.sh = [-0.9 + Math.sin(t * 7) * 0.25, 0, -0.2]; P.arms.right.el = [-1.1 + Math.sin(t * 7) * 0.3, 0, 0];
          break;
        case 'hammer': {
          const hm = Math.max(0, Math.sin(t * 5));
          P.spine = [0.25, 0, 0]; P.neck = [0.3, 0, 0];
          P.arms.right.sh = [-1.2 - hm * 1.2, 0, -0.25]; P.arms.right.el = [-0.8 + hm * 0.6, 0, 0];
          P.arms.left.sh = [-0.8, 0, 0.25]; P.arms.left.el = [-1.2, 0, 0];
          break;
        }
        case 'handsUp':
          P.arms.left.sh = [-2.9, 0, 0.35]; P.arms.left.el = [-0.5, 0, 0];
          P.arms.right.sh = [-2.9, 0, -0.35]; P.arms.right.el = [-0.5, 0, 0];
          break;
        case 'podium':
          P.spine = [0.08, 0, 0];
          P.arms.left.sh = [-0.75, 0, 0.12]; P.arms.left.el = [-0.7, 0, 0];
          P.arms.right.sh = [-0.75, 0, -0.12]; P.arms.right.el = [-0.7, 0, 0];
          break;
        case 'injured':
          // clutching the chest, stooped
          P.spine = [0.35, 0, 0.05]; P.neck = [0.1, 0, 0];
          P.arms.left.sh = [-0.9, 0.5, 0.1]; P.arms.left.el = [-1.9, 0, 0];
          P.arms.right.sh = [-0.4, 0, -0.2]; P.arms.right.el = [-0.6, 0, 0];
          P.legs.left.knee = [0.35, 0, 0]; P.hipY = -0.04;
          break;
        case 'point':
          P.arms.right.sh = [-1.5, 0, -0.1]; P.arms.right.el = [-0.1, 0, 0]; P.arms.right.grip = 1.2;
          break;
        case 'crossed':
          P.arms.left.sh = [-0.45, 0, 0.5]; P.arms.left.el = [-1.9, 0, 0];
          P.arms.right.sh = [-0.4, 0, -0.5]; P.arms.right.el = [-1.9, 0, 0];
          break;
        case 'wave':
          P.arms.right.sh = [-2.6, 0, -0.4 + Math.sin(t * 8) * 0.25]; P.arms.right.el = [-0.5, 0, 0]; P.arms.right.grip = 0;
          break;
        case 'suitup': {
          // suit-up bay stance: arms held out, feet apart, still. Angles come
          // from the bay so the body lines up with the armor's assembly pose.
          const S = this.suitStance || { arm: 0.32, leg: 0.07, elbow: 0.12 };
          P.spine = [breath * 0.3, 0, 0]; P.chest = [breath * 0.5, 0, 0];
          P.arms.left.sh = [0, 0, -S.arm]; P.arms.right.sh = [0, 0, S.arm];   // -z opens the left arm here
          P.arms.left.el = [-S.elbow, 0, 0]; P.arms.right.el = [-S.elbow, 0, 0];
          P.arms.left.grip = 0.15; P.arms.right.grip = 0.15;
          P.legs.left.hip = [0, 0, -S.leg]; P.legs.right.hip = [0, 0, S.leg];
          P.legs.left.ankle = [0, 0, S.leg]; P.legs.right.ankle = [0, 0, -S.leg];
          P.legs.left.knee = [0.02, 0, 0]; P.legs.right.knee = [0.02, 0, 0];
          break;
        }
        default:
          // idle: weight shift
          P.hips[2] = Math.sin(t * 0.4) * 0.025;
          P.legs.left.hip[2] += Math.sin(t * 0.4) * 0.02;
          break;
      }
    }
    // rifle carry while moving
    if (this.rifle && (s > 0.2 || st === 'hold' || st === 'crouch') && st !== 'panic') {
      P.arms.right.sh = [-0.55, 0, 0.1]; P.arms.right.el = [-1.25, 0, 0];
      P.arms.left.sh = [-0.85, -0.2, -0.3]; P.arms.left.el = [-1.1, 0, 0];
    }
    // talk gestures layered on idle-ish poses
    if (this.talking && s < 0.2 && ['idle', 'injured', 'crossed', 'podium', 'sit', 'work'].includes(st)) {
      const g = Math.sin(t * 2.6) * 0.5 + 0.5;
      P.head = [Math.sin(t * 3.1) * 0.06, Math.sin(t * 1.3) * 0.12, Math.sin(t * 1.7) * 0.04];
      if (st === 'idle') {
        if (this.gesture === 1) { P.arms.right.sh = [-0.55 - g * 0.3, 0.3, -0.1]; P.arms.right.el = [-1.2 + g * 0.3, 0, 0]; P.arms.right.grip = 0.1; }
        else { P.arms.left.sh = [-0.5 - g * 0.25, -0.3, 0.1]; P.arms.left.el = [-1.25, 0, 0]; P.arms.right.sh = [-0.4 - (1 - g) * 0.3, 0.3, -0.1]; P.arms.right.el = [-1.1, 0, 0]; }
      }
    }
    // hit reaction
    if (this.hurtT > 0) {
      this.hurtT -= dt;
      P.spine[0] -= 0.3; P.chest[1] += 0.3; P.neck[0] -= 0.3;
    }
    return P;
  }

  _dead(dt) {
    // crumple: knees give, torso falls backward / sideways, root tips over
    this.deadT += dt;
    const t = Math.min(1, this.deadT / 0.9);
    const e = t * t;
    const J = this.j, A = this.arms, Lg = this.legs;
    const dirn = this.deathDir;
    if (this.deathVariant === 0) {
      this.body.rotation.x = -e * Math.PI / 2 * 0.98;
      this.body.position.y = Math.sin(t * Math.PI) * 0.05;
      this.body.position.z = e * 0.4;
    } else {
      this.body.rotation.z = dirn * e * Math.PI / 2 * 0.97;
      this.body.rotation.x = -e * 0.2;
    }
    const lim = (o, x, y, z) => { o.rotation.x += (x - o.rotation.x) * 0.15; o.rotation.y += (y - o.rotation.y) * 0.15; o.rotation.z += (z - o.rotation.z) * 0.15; };
    lim(J.hips, 0, 0, 0); lim(J.spine, -0.1, 0, 0); lim(J.neck, -0.3, 0, 0); lim(J.head, 0, dirn * 0.6, 0);
    lim(Lg.left.hip, -0.4, 0, 0.15); lim(Lg.left.knee, 0.9, 0, 0); lim(Lg.right.hip, -0.1, 0, -0.1); lim(Lg.right.knee, 0.3, 0, 0);
    lim(A.left.shoulder, -0.4, 0, 1.2); lim(A.right.shoulder, 0.2, 0, -1.0); lim(A.left.elbow, -0.3, 0, 0); lim(A.right.elbow, -0.6, 0, 0);
    if (this.rifle && t >= 1 && !this._dropped) {
      this._dropped = true;
    }
  }

  dispose() { this.root.parent?.remove(this.root); }
}
const _v = new THREE.Vector3();

// Merge static meshes per joint by material (keeps joints animatable).
function bake(node) {
  for (const child of [...node.children]) if (!child.isMesh) bake(child);
  const meshes = node.children.filter((c) => c.isMesh && c.children.length === 0 && !c.userData.keep);
  if (meshes.length < 2) return;
  const byMat = new Map();
  for (const m of meshes) {
    // lids/brows animate individually: skip
    if (m.scale.y < 0.2 || m.userData.anim) continue;
    if (!byMat.has(m.material)) byMat.set(m.material, []);
    byMat.get(m.material).push(m);
  }
  for (const [mat, list] of byMat) {
    if (list.length < 2) continue;
    const geos = list.map((m) => {
      m.updateMatrix();
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrix);
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g;
    });
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    for (const m of list) node.remove(m);
    node.add(new THREE.Mesh(merged, mat));
  }
}

// Characters reused in several missions.
export function makeCharacter(id, opts = {}) {
  const presets = {
    tonySuit: { outfit: 'tonySuit', look: 'tony', name: 'tony' },
    tonyCaptive: { outfit: 'tonyCaptive', look: 'tony', name: 'tony' },
    tonyCasual: { outfit: 'tonyCasual', look: 'tony', name: 'tony' },
    tonyTux: { outfit: 'tonyTux', look: 'tony', name: 'tony' },
    yinsen: { outfit: 'yinsen', look: 'yinsen', name: 'yinsen', height: 0.97 },
    pepper: { outfit: 'pepper', look: 'pepper', name: 'pepper', height: 0.96 },
    rhodey: { outfit: 'rhodey', look: 'rhodey', name: 'rhodey', height: 1.01 },
    stane: { outfit: 'stane', look: 'stane', name: 'stane', height: 1.04, build: 1.1 },
    soldier: { outfit: 'soldier', look: 'soldier', name: 'soldier' },
    insurgent: { outfit: ['insurgent', 'insurgent2', 'insurgent3'][Math.floor(Math.random() * 3)], look: Math.random() < 0.2 ? 'elder' : 'insurgent', name: 'insurgent', weapon: 'rifle', height: 0.96 + Math.random() * 0.08 },
    raza: { outfit: 'insurgent2', look: 'insurgent', name: 'raza', height: 1.0 },
    villager: { outfit: 'villager', look: Math.random() < 0.4 ? 'elder' : 'insurgent', name: 'villager', height: 0.95 + Math.random() * 0.08 },
    villagerF: { outfit: 'villagerF', look: 'woman', name: 'villager', height: 0.92 },
    reporter: { outfit: Math.random() < 0.5 ? 'reporter' : 'reporterF', look: Math.random() < 0.5 ? 'generic' : 'genericF', name: 'reporter' },
    agent: { outfit: 'agent', look: 'bald', name: 'agent' },
  };
  const p = { ...presets[id], ...opts };
  if (p.outfit === 'reporterF' || p.outfit === 'pepper') p.look = p.look === 'generic' ? 'genericF' : p.look;
  return new Human(p);
}

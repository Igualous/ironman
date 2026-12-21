import * as THREE from 'three';
import { Human, OUTFITS, LOOKS } from '../actors/human.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import { texSet } from '../stage.js';
import { Whip } from './kit.js';

// ---------------------------------------------------------------------------
// IVAN VANKO — the chapter's antagonist, in two forms.
//
//  Vanko (human)   a heavy-set man in worn, dark work clothes wearing a
//                  home-built harness: a chest power core with exposed copper
//                  windings, a capacitor back-pack, cables to steel
//                  gauntlets whose wrist emitters spit two energy whips.
//  WhiplashArmor   2.7 m industrial war-frame for the Expo finale: soot-black
//                  segmented plates over exposed hydraulics, a caged reactor
//                  stack in the chest, a forward-swept riveted helm with a
//                  slit visor, three capacitor cells on the back (the weak
//                  point), heavy whip gauntlets, short-burst back thrusters.
//
// Both bodies expose the same act/pose interface so one fighter AI
// (WhipFighter) drives the whips and attacks for either.
// ---------------------------------------------------------------------------

// wardrobe registered as data on the shared character kit
OUTFITS.vanko = { top: 'vest', shirt: 0x302e2a, jacket: 0x24201c, pants: 0x2c2a26, shoes: 0x16120e, belt: 0x16120e, dirt: true };
OUTFITS.tonyRace = { top: 'tee', shirt: 0xb4161a, pants: 0xb4161a, shoes: 0x141414, belt: 0x141414 };
OUTFITS.hammer = { top: 'suit', shirt: 0xe4e0d8, jacket: 0x3a3c44, pants: 0x3a3c44, shoes: 0x2a1a12 };
OUTFITS.tech = { top: 'tee', shirt: 0xe8eaee, pants: 0x30343c, shoes: 0x202020 };
LOOKS.vanko = { skin: 0xd6ae94, hair: 0x2a2018, hairStyle: 'short', beard: 'stubble', beardColor: 0x30261c, brow: 0x241a12, heavy: true };
LOOKS.hammer = { skin: 0xe0b69a, hair: 0x5a4028, hairStyle: 'short', beard: null, brow: 0x4a3420, glasses: true };

let GM = null;
function gearMats() {
  if (GM) return GM;
  const ir = texSet('iron', 41);
  const tile = (t, s) => { const c = t.clone(); c.needsUpdate = true; c.repeat.set(s, s); return c; };
  GM = {
    iron: new THREE.MeshStandardMaterial({ color: 0x6a6660, map: tile(ir.map, 1), normalMap: tile(ir.normalMap, 1), roughness: 0.62, metalness: 0.9 }),
    soot: new THREE.MeshStandardMaterial({ color: 0x2a2a2c, map: tile(ir.map, 2), normalMap: tile(ir.normalMap, 2), normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.5, metalness: 0.95 }),
    copper: new THREE.MeshStandardMaterial({ color: 0xc07a44, roughness: 0.32, metalness: 1 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x1e1a16, roughness: 0.75, metalness: 0 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x121212, roughness: 0.85 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xc8ccd0, roughness: 0.18, metalness: 1 }),
    hazard: new THREE.MeshStandardMaterial({ color: 0xa88420, roughness: 0.55, metalness: 0.5 }),
    glow: new THREE.MeshStandardMaterial({ color: 0xdff4ff, emissive: 0x8fd0ff, emissiveIntensity: 4.5, roughness: 0.3 }),
    eye: new THREE.MeshStandardMaterial({ color: 0xfff0e0, emissive: 0xff7a30, emissiveIntensity: 6 }),
    cell: new THREE.MeshStandardMaterial({ color: 0xc8f0ff, emissive: 0x6fc8ff, emissiveIntensity: 3, roughness: 0.15, transparent: true, opacity: 0.9 }),
  };
  return GM;
}

function m(geo, mat, parent, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const o = new THREE.Mesh(geo, mat);
  o.position.set(x, y, z); o.rotation.set(rx, ry, rz);
  o.castShadow = true; o.receiveShadow = true;
  parent.add(o);
  return o;
}
const cyl = (r0, r1, h, s = 12) => new THREE.CylinderGeometry(r0, r1, h, s, 1);
const box = (w, h, d, r = 0.25) => superEllipsoid(w / 2, h / 2, d / 2, r, r, 10, 8);

// ---------------------------------------------------------------------------
// Cable: a hanging tube between two moving world points (fixed topology,
// vertices rewritten each frame — cheap: ~70 vertices).
// ---------------------------------------------------------------------------
export class Cable {
  constructor(parentScene, { radius = 0.016, segs = 12, radial = 5, sag = 0.12, mat } = {}) {
    this.segs = segs; this.radial = radial; this.radius = radius; this.sag = sag;
    const n = (segs + 1) * radial;
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const idx = [];
    for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
      const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial;
      idx.push(a, c, b, b, c, d);
    }
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, mat || gearMats().rubber);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    parentScene.add(this.mesh);
    this.a = new THREE.Vector3(); this.b = new THREE.Vector3();
  }
  set(a, b) {
    this.a.copy(a); this.b.copy(b);
    const P = this.pos, S = this.segs, R = this.radial;
    const L = a.distanceTo(b);
    const pts = [];
    for (let i = 0; i <= S; i++) {
      const t = i / S;
      const p = new THREE.Vector3().lerpVectors(a, b, t);
      p.y -= Math.sin(t * Math.PI) * this.sag * L;
      pts.push(p);
    }
    const tan = new THREE.Vector3(), n1 = new THREE.Vector3(), n2 = new THREE.Vector3();
    for (let i = 0; i <= S; i++) {
      tan.subVectors(pts[Math.min(S, i + 1)], pts[Math.max(0, i - 1)]).normalize();
      n1.crossVectors(tan, Math.abs(tan.y) > 0.9 ? X : Y).normalize();
      n2.crossVectors(tan, n1);
      for (let j = 0; j < R; j++) {
        const ang = (j / R) * Math.PI * 2;
        const o = (i * R + j) * 3;
        const cx = Math.cos(ang) * this.radius, sy = Math.sin(ang) * this.radius;
        P[o] = pts[i].x + n1.x * cx + n2.x * sy;
        P[o + 1] = pts[i].y + n1.y * cx + n2.y * sy;
        P[o + 2] = pts[i].z + n1.z * cx + n2.z * sy;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
  dispose() { this.mesh.parent?.remove(this.mesh); this.geo.dispose(); }
}
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------
// Act poses (authored like Human poses: negative shoulder x = arm forward/up)
// ---------------------------------------------------------------------------
export function applyAct(P, act, k, t) {
  if (!act) return;
  const L = P.arms.left, R = P.arms.right;
  const lerp3 = (a, b) => { for (let i = 0; i < 3; i++) a[i] += ((b[i] || 0) - a[i]) * k; };
  switch (act) {
    case 'ready':
      lerp3(R.sh, [-0.35, 0, -0.45]); lerp3(R.el, [-0.6, 0, 0]); lerp3(L.sh, [-0.35, 0, 0.45]); lerp3(L.el, [-0.6, 0, 0]);
      lerp3(P.spine, [0.16, 0, 0]); lerp3(P.neck, [-0.1, 0, 0]);
      break;
    case 'windR':
      lerp3(R.sh, [-2.9, 0, -0.35]); lerp3(R.el, [-1.5, 0, 0]); lerp3(P.chest, [-0.1, -0.45, 0]); lerp3(P.spine, [-0.12, -0.15, 0]);
      lerp3(L.sh, [-0.6, 0, 0.5]); lerp3(L.el, [-0.8, 0, 0]);
      break;
    case 'strikeR':
      lerp3(R.sh, [-0.55, 0, -0.15]); lerp3(R.el, [-0.1, 0, 0]); lerp3(P.chest, [0.2, 0.45, 0]); lerp3(P.spine, [0.3, 0.15, 0]);
      lerp3(L.sh, [0.3, 0, 0.4]); lerp3(L.el, [-0.5, 0, 0]);
      break;
    case 'windL':
      lerp3(L.sh, [-2.9, 0, 0.35]); lerp3(L.el, [-1.5, 0, 0]); lerp3(P.chest, [-0.1, 0.45, 0]); lerp3(P.spine, [-0.12, 0.15, 0]);
      lerp3(R.sh, [-0.6, 0, -0.5]); lerp3(R.el, [-0.8, 0, 0]);
      break;
    case 'strikeL':
      lerp3(L.sh, [-0.55, 0, 0.15]); lerp3(L.el, [-0.1, 0, 0]); lerp3(P.chest, [0.2, -0.45, 0]); lerp3(P.spine, [0.3, -0.15, 0]);
      lerp3(R.sh, [0.3, 0, -0.4]); lerp3(R.el, [-0.5, 0, 0]);
      break;
    case 'windBoth':
      lerp3(R.sh, [-3.0, 0, -0.25]); lerp3(L.sh, [-3.0, 0, 0.25]); lerp3(R.el, [-1.3, 0, 0]); lerp3(L.el, [-1.3, 0, 0]);
      lerp3(P.spine, [-0.25, 0, 0]); lerp3(P.chest, [-0.1, 0, 0]); lerp3(P.neck, [-0.2, 0, 0]);
      break;
    case 'slam':
      lerp3(R.sh, [-0.45, 0, -0.1]); lerp3(L.sh, [-0.45, 0, 0.1]); lerp3(R.el, [-0.05, 0, 0]); lerp3(L.el, [-0.05, 0, 0]);
      lerp3(P.spine, [0.45, 0, 0]); lerp3(P.chest, [0.15, 0, 0]); P.hipY = (P.hipY || 0) - 0.14 * k;
      lerp3(P.legs.left.knee, [0.6, 0, 0]); lerp3(P.legs.right.knee, [0.6, 0, 0]); lerp3(P.legs.left.hip, [-0.45, 0, 0.1]); lerp3(P.legs.right.hip, [-0.45, 0, -0.1]);
      break;
    case 'sweepWind':
      lerp3(R.sh, [-1.3, 0.6, -1.2]); lerp3(R.el, [-0.4, 0, 0]); lerp3(P.chest, [0, -0.85, 0]); lerp3(P.spine, [0.1, -0.35, 0]);
      lerp3(L.sh, [-0.4, 0, 0.6]);
      break;
    case 'sweep':
      lerp3(R.sh, [-1.4, -0.6, 0.6]); lerp3(R.el, [-0.2, 0, 0]); lerp3(P.chest, [0, 0.95, 0]); lerp3(P.spine, [0.15, 0.4, 0]);
      lerp3(L.sh, [-0.2, 0, 0.9]);
      break;
    case 'brace':
      lerp3(R.sh, [-0.9, 0, -1.3]); lerp3(L.sh, [-0.9, 0, 1.3]); lerp3(R.el, [-0.9, 0, 0]); lerp3(L.el, [-0.9, 0, 0]);
      lerp3(P.spine, [-0.15 + Math.sin(t * 40) * 0.03, 0, 0]); lerp3(P.neck, [-0.35, 0, 0]);
      break;
    case 'pull':
      lerp3(R.sh, [-1.0, 0, -0.2]); lerp3(L.sh, [-1.0, 0, 0.2]); lerp3(R.el, [-1.6, 0, 0]); lerp3(L.el, [-1.6, 0, 0]);
      lerp3(P.spine, [-0.3, 0, 0]); P.hipY = (P.hipY || 0) - 0.08 * k;
      lerp3(P.legs.left.hip, [0.4, 0, 0.1]); lerp3(P.legs.right.hip, [-0.5, 0, -0.1]); lerp3(P.legs.right.knee, [0.7, 0, 0]);
      break;
    case 'punchR':
      lerp3(R.sh, [-1.55, 0, -0.1]); lerp3(R.el, [-0.05, 0, 0]); lerp3(P.chest, [0.1, 0.55, 0]); lerp3(P.spine, [0.25, 0.2, 0]);
      lerp3(L.sh, [-0.9, 0, 0.3]); lerp3(L.el, [-1.6, 0, 0]);
      break;
    case 'punchL':
      lerp3(L.sh, [-1.55, 0, 0.1]); lerp3(L.el, [-0.05, 0, 0]); lerp3(P.chest, [0.1, -0.55, 0]); lerp3(P.spine, [0.25, -0.2, 0]);
      lerp3(R.sh, [-0.9, 0, -0.3]); lerp3(R.el, [-1.6, 0, 0]);
      break;
    case 'guard':
      lerp3(R.sh, [-1.2, 0, -0.3]); lerp3(L.sh, [-1.2, 0, 0.3]); lerp3(R.el, [-1.9, 0, 0]); lerp3(L.el, [-1.9, 0, 0]); lerp3(P.spine, [0.2, 0, 0]);
      break;
    case 'aimCore':
      lerp3(R.sh, [-0.7, 0, -0.9]); lerp3(L.sh, [-0.7, 0, 0.9]); lerp3(R.el, [-1.2, 0, 0]); lerp3(L.el, [-1.2, 0, 0]); lerp3(P.spine, [-0.2, 0, 0]); lerp3(P.chest, [-0.15, 0, 0]);
      break;
    case 'hurt':
      lerp3(P.spine, [0.45, 0, 0.1]); lerp3(P.chest, [0.1, 0.2, 0]); lerp3(R.sh, [0.2, 0, -0.5]); lerp3(L.sh, [-0.6, 0, 0.4]); lerp3(L.el, [-1.6, 0, 0]);
      P.hipY = (P.hipY || 0) - 0.06 * k; lerp3(P.legs.left.knee, [0.5, 0, 0]);
      break;
    case 'kneel':
      P.hipY = (P.hipY || 0) - 0.42 * k; lerp3(P.hips, [0.15, 0, 0]); lerp3(P.spine, [0.45, 0, 0]); lerp3(P.neck, [0.3, 0, 0]);
      lerp3(P.legs.left.hip, [-1.5, 0, 0.1]); lerp3(P.legs.left.knee, [1.6, 0, 0]); lerp3(P.legs.left.ankle, [-0.1, 0, 0]);
      lerp3(P.legs.right.hip, [0.15, 0, -0.1]); lerp3(P.legs.right.knee, [1.9, 0, 0]); lerp3(P.legs.right.ankle, [0.8, 0, 0]);
      lerp3(R.sh, [0.1, 0, -0.3]); lerp3(L.sh, [-0.5, 0, 0.3]); lerp3(L.el, [-1.0, 0, 0]);
      break;
    default:
  }
}

// ===========================================================================
// Vanko: the human form (Human rig + harness gear + two whips)
// ===========================================================================
export class Vanko extends Human {
  constructor(opts = {}) {
    super({ outfit: 'vanko', look: 'vanko', height: 1.05, build: 1.1, name: 'vanko', ...opts });
    this.act = null; this.actK = 0; this.actTarget = 0;
    this.gearOn = true;
    this._gear();
  }

  _gear() {
    const M = gearMats();
    const J = this.j, bulk = 1.12 * 1.1;
    const sp = J.spine;
    // chest core: copper-wound ring around a white-hot disc
    const core = new THREE.Group(); core.position.set(0, 0.27, -0.142 * bulk); sp.add(core);
    m(lathe([[0, 0], [0.072, 0], [0.08, 0.016], [0.07, 0.034], [0.05, 0.036]], 20), M.iron, core, 0, 0, 0, -Math.PI / 2);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; m(new THREE.TorusGeometry(0.012, 0.006, 5, 8), M.copper, core, Math.cos(a) * 0.058, Math.sin(a) * 0.058, -0.03, 0, Math.PI / 2, a); }
    this.coreDisc = m(new THREE.CircleGeometry(0.042, 18), M.glow.clone(), core, 0, 0, -0.04, 0, Math.PI, 0);
    this.coreMat = this.coreDisc.material;
    this.coreLight = new THREE.PointLight(0x8fd0ff, 1.2, 4, 2); this.coreLight.position.set(0, 0, -0.25); core.add(this.coreLight);
    this.core = core;
    // harness straps (front X + belt)
    for (const s of [-1, 1]) { const st = m(box(0.045, 0.34, 0.02, 0.6), M.leather, sp, s * 0.075, 0.33, -0.128 * bulk, -0.1, 0, s * 0.42); st.userData.keep = true; }
    m(new THREE.TorusGeometry(1, 0.035, 5, 24), M.leather, sp, 0, 0.12, 0, Math.PI / 2, 0, 0).scale.set(0.15 * bulk, 0.115 * bulk, 1);
    // back pack: steel box, three capacitor cans with copper caps, vent fins
    const pack = new THREE.Group(); pack.position.set(0, 0.26, 0.15 * bulk); sp.add(pack);
    m(box(0.3, 0.34, 0.12, 0.2), M.iron, pack);
    for (let i = 0; i < 3; i++) { m(cyl(0.035, 0.035, 0.26, 10), M.soot, pack, -0.09 + i * 0.09, 0.0, 0.08); m(cyl(0.038, 0.038, 0.02, 10), M.copper, pack, -0.09 + i * 0.09, 0.14, 0.08); }
    for (let i = 0; i < 5; i++) m(new THREE.BoxGeometry(0.26, 0.008, 0.03), M.chrome, pack, 0, -0.15 + i * 0.012, 0.065);
    this.gauge = m(new THREE.CircleGeometry(0.02, 10), M.glow, pack, 0.11, 0.12, 0.062);
    this.pack = pack;
    // gauntlets + wrist emitters
    this.emit = {};
    for (const key of ['left', 'right']) {
      const A = this.arms[key], s = A.side;
      const g = new THREE.Group(); A.elbow.add(g);
      m(lathe([[0.056, -0.24], [0.06, -0.2], [0.062, -0.06], [0.058, -0.02], [0.05, 0.0]], 12), M.iron, g);
      for (const o of [-1, 1]) { m(cyl(0.008, 0.008, 0.2, 6), M.chrome, g, o * 0.045, -0.12, -0.04); m(cyl(0.014, 0.014, 0.05, 6), M.soot, g, o * 0.045, -0.04, -0.04); }
      m(new THREE.TorusGeometry(0.06, 0.012, 6, 16), M.copper, g, 0, -0.235, 0, Math.PI / 2, 0, 0);
      const em = new THREE.Group(); em.position.set(0, -0.27, 0); A.elbow.add(em);
      m(cyl(0.022, 0.03, 0.04, 10), M.soot, em);
      m(new THREE.TorusGeometry(0.025, 0.007, 6, 12), M.glow, em, 0, -0.022, 0, Math.PI / 2, 0, 0);
      this.emit[key] = em;
      void s;
    }
    this.cables = null;
  }

  // world position of the whip emitter
  hand(side, out) { return this.emit[side].getWorldPosition(out); }

  // cables from the back pack to each gauntlet (built lazily once in a scene)
  attachCables(scene) {
    if (this.cables) return;
    this.cables = ['left', 'right'].map(() => new Cable(scene, { radius: 0.014, sag: 0.08 }));
    this._ca = new THREE.Vector3(); this._cb = new THREE.Vector3();
  }

  setAct(act, k = 1) { this.act = act; this.actTarget = k; }

  _targetPose(dt) {
    const P = super._targetPose(dt);
    this.actK += ((this.act ? this.actTarget : 0) - this.actK) * Math.min(1, dt * 14);
    if (this.act) applyAct(P, this.act, Math.min(1, this.actK), this.t);
    return P;
  }

  update(dt) {
    super.update(dt);
    if (this.cables && this.root.parent) {
      this.root.updateMatrixWorld(true);
      for (const [i, key] of [[0, 'left'], [1, 'right']].map((x) => x)) {
        this.pack.localToWorld(this._ca.set(key === 'left' ? -0.12 : 0.12, 0.1, 0.02));
        this.arms[key].elbow.localToWorld(this._cb.set(0, -0.05, 0.05));
        this.cables[i].set(this._ca, this._cb);
      }
    }
  }
}

// ===========================================================================
// Whiplash war-frame (Mission 7). Authored in metres, faces -Z.
// ===========================================================================
export function buildWhiplashArmor() {
  const M = gearMats();
  const root = new THREE.Group(); root.name = 'whiplashArmor';
  const body = new THREE.Group(); root.add(body);
  const grp = (p, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); p.add(g); return g; };
  const plates = [];
  const plate = (geo, mat, p, x, y, z, rx, ry, rz) => { const o = m(geo, mat, p, x, y, z, rx, ry, rz); plates.push(o); return o; };

  const hips = grp(body, 0, 1.32, 0);
  const spine = grp(hips, 0, 0.16, 0);
  const chest = grp(spine, 0, 0.34, 0);
  const neck = grp(chest, 0, 0.52, -0.06);
  const head = grp(neck, 0, 0.1, 0);

  // pelvis: armored belt + hip skirts
  m(box(0.56, 0.24, 0.36, 0.35), M.soot, hips);
  for (const s of [-1, 1]) plate(box(0.2, 0.32, 0.06, 0.3), M.iron, hips, s * 0.24, -0.14, -0.12, 0.15, s * 0.3, 0);
  m(box(0.24, 0.2, 0.08, 0.3), M.iron, hips, 0, -0.08, -0.2);
  // spine: exposed piston column + abdominal rings
  for (let i = 0; i < 4; i++) m(cyl(0.2 - i * 0.004, 0.21, 0.07, 14), i % 2 ? M.soot : M.iron, spine, 0, 0.02 + i * 0.08, 0);
  for (const s of [-1, 1]) m(cyl(0.022, 0.022, 0.34, 8), M.chrome, spine, s * 0.17, 0.14, -0.12);
  // chest: barrel with segmented plates around a caged reactor stack
  m(superEllipsoid(0.42, 0.36, 0.3, 0.45, 0.6, 20, 14), M.soot, chest, 0, 0.18, 0);
  for (const s of [-1, 1]) {
    plate(box(0.3, 0.34, 0.1, 0.25), M.iron, chest, s * 0.2, 0.22, -0.24, 0.05, s * 0.32, 0);
    plate(box(0.22, 0.2, 0.08, 0.25), M.iron, chest, s * 0.27, -0.02, -0.2, -0.1, s * 0.4, 0);
    for (let i = 0; i < 4; i++) m(box(0.06, 0.02, 0.2, 0.5), M.chrome, chest, s * 0.36, -0.02 + i * 0.06, 0.02, 0, 0, s * 0.2);
    m(box(0.03, 0.14, 0.03), M.hazard, chest, s * 0.32, 0.34, -0.22, 0, s * 0.4, 0);
  }
  const reactor = grp(chest, 0, 0.18, -0.3);
  m(cyl(0.07, 0.07, 0.26, 14), M.glow.clone(), reactor);
  const coreMat = reactor.children[0].material;
  for (let i = 0; i < 6; i++) m(new THREE.TorusGeometry(0.085, 0.012, 6, 16), M.copper, reactor, 0, -0.1 + i * 0.04, 0, Math.PI / 2, 0, 0);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; m(cyl(0.008, 0.008, 0.32, 5), M.soot, reactor, Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1); }
  m(cyl(0.12, 0.12, 0.03, 14), M.iron, reactor, 0, 0.16, 0); m(cyl(0.12, 0.12, 0.03, 14), M.iron, reactor, 0, -0.16, 0);
  const coreLight = new THREE.PointLight(0x8fd0ff, 6, 9, 2); coreLight.position.set(0, 0, -0.4); reactor.add(coreLight);
  // back: three capacitor cells in a cage + twin thrusters
  const back = grp(chest, 0, 0.18, 0.3);
  m(box(0.56, 0.5, 0.16, 0.25), M.iron, back);
  const cells = [];
  for (let i = 0; i < 3; i++) {
    const c = grp(back, -0.17 + i * 0.17, 0.04, 0.12);
    const glass = m(cyl(0.06, 0.06, 0.34, 12), M.cell.clone(), c);
    m(cyl(0.07, 0.07, 0.04, 12), M.copper, c, 0, 0.19, 0); m(cyl(0.07, 0.07, 0.04, 12), M.copper, c, 0, -0.19, 0);
    for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + 0.4; m(cyl(0.006, 0.006, 0.38, 4), M.soot, c, Math.cos(a) * 0.075, 0, Math.sin(a) * 0.075); }
    cells.push({ g: c, mat: glass.material, alive: true });
  }
  const thrusters = [];
  for (const s of [-1, 1]) {
    const t = grp(back, s * 0.2, -0.32, 0.06);
    m(lathe([[0.07, 0.06], [0.08, 0], [0.11, -0.12], [0.1, -0.14]], 12), M.soot, t);
    thrusters.push(t);
  }
  // shoulders: layered pauldrons + cable bundles
  const arms = {};
  for (const s of [-1, 1]) {
    const key = s < 0 ? 'left' : 'right';
    const sh = grp(chest, s * 0.5, 0.36, 0);
    plate(superEllipsoid(0.2, 0.15, 0.22, 0.5, 0.6, 14, 10), M.iron, sh, s * 0.04, 0.08, 0);
    plate(superEllipsoid(0.17, 0.1, 0.2, 0.5, 0.6, 12, 8), M.soot, sh, s * 0.1, -0.04, 0, 0, 0, s * 0.5);
    for (let i = 0; i < 3; i++) m(new THREE.TorusGeometry(0.16, 0.014, 6, 12, Math.PI), M.rubber, chest, s * 0.3, 0.42 - i * 0.04, 0.12, 0, Math.PI / 2, s * 0.4);
    m(superEllipsoid(0.11, 0.2, 0.11, 0.7, 0.7, 12, 8), M.soot, sh, 0, -0.2, 0);
    const el = grp(sh, 0, -0.44, 0);
    m(superEllipsoid(0.09, 0.08, 0.09, 1, 1, 10, 8), M.chrome, el);
    // massive gauntlet with fins + emitter
    m(lathe([[0.1, -0.44], [0.13, -0.38], [0.14, -0.16], [0.12, -0.02], [0.09, 0.02]], 14), M.iron, el);
    for (let i = 0; i < 3; i++) plate(box(0.03, 0.22, 0.1, 0.4), M.soot, el, s * 0.13, -0.24, -0.04 + i * 0.05, 0, 0, s * 0.1);
    m(cyl(0.012, 0.012, 0.3, 6), M.chrome, el, 0, -0.2, -0.13);
    const em = grp(el, 0, -0.5, 0);
    m(cyl(0.06, 0.08, 0.1, 12), M.soot, em);
    m(new THREE.TorusGeometry(0.065, 0.016, 6, 14), M.glow, em, 0, -0.055, 0, Math.PI / 2, 0, 0);
    // three-finger claw
    for (let f = 0; f < 3; f++) { const fg = grp(em, (f - 1) * 0.05, -0.06, -0.02); m(box(0.035, 0.12, 0.05, 0.5), M.soot, fg, 0, -0.06, 0); }
    arms[key] = { shoulder: sh, elbow: el, emit: em, side: s };
  }
  // helmet: forward-swept riveted helm, slit visor, mandible guard, rear fins
  m(superEllipsoid(0.17, 0.18, 0.21, 0.55, 0.7, 16, 12), M.soot, head, 0, 0.1, 0.01);
  plate(superEllipsoid(0.15, 0.1, 0.07, 0.4, 0.5, 12, 8), M.iron, head, 0, 0.02, -0.17, 0.3, 0, 0);
  for (const s of [-1, 1]) { plate(box(0.05, 0.12, 0.16, 0.4), M.iron, head, s * 0.15, 0.02, -0.08, 0.2, s * 0.25, 0); m(box(0.02, 0.1, 0.24, 0.5), M.iron, head, s * 0.08, 0.27, 0.05, -0.35, 0, s * 0.1); }
  m(box(0.03, 0.08, 0.3, 0.5), M.iron, head, 0, 0.29, 0.0, -0.25, 0, 0);
  const visor = m(new THREE.BoxGeometry(0.22, 0.022, 0.02), M.eye.clone(), head, 0, 0.12, -0.2);
  for (let i = 0; i < 8; i++) { const a = -1.2 + i * 0.34; m(new THREE.SphereGeometry(0.008, 5, 4), M.chrome, head, Math.sin(a) * 0.17, 0.2, -Math.cos(a) * 0.17); }
  // legs: armored thighs, piston knees, heavy shins, splayed feet
  const legs = {};
  for (const s of [-1, 1]) {
    const key = s < 0 ? 'left' : 'right';
    const hp = grp(hips, s * 0.18, -0.08, 0);
    plate(superEllipsoid(0.13, 0.28, 0.15, 0.6, 0.7, 12, 10), M.iron, hp, 0, -0.26, 0);
    m(cyl(0.02, 0.02, 0.4, 6), M.chrome, hp, s * 0.1, -0.3, 0.06);
    const kn = grp(hp, 0, -0.58, 0);
    m(superEllipsoid(0.1, 0.09, 0.11, 0.8, 0.8, 10, 8), M.soot, kn);
    plate(box(0.14, 0.14, 0.08, 0.4), M.iron, kn, 0, 0.02, -0.1, 0.2, 0, 0);
    m(lathe([[0.08, -0.56], [0.11, -0.46], [0.13, -0.2], [0.11, -0.02]], 12), M.soot, kn);
    plate(box(0.16, 0.34, 0.06, 0.35), M.iron, kn, 0, -0.26, -0.11, 0.06, 0, 0);
    m(cyl(0.018, 0.018, 0.4, 6), M.chrome, kn, 0, -0.26, 0.12);
    const an = grp(kn, 0, -0.6, 0);
    m(box(0.22, 0.12, 0.38, 0.3), M.iron, an, 0, -0.04, -0.06);
    for (const f of [-1, 1]) m(box(0.06, 0.06, 0.12, 0.4), M.soot, an, f * 0.07, -0.06, -0.28, 0, f * 0.25, 0);
    legs[key] = { hip: hp, knee: kn, ankle: an };
  }
  root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, body, j: { hips, spine, chest, neck, head }, arms, legs, cells, thrusters, coreMat, coreLight, visor, plates, reactor };
}

// Pose driver for the war-frame (same act table as the human form)
export class WhiplashBody {
  constructor(parts) {
    this.p = parts;
    this.root = parts.root;
    this.position = parts.root.position;
    this.heading = 0;
    this.speed = 0;
    this.phase = 0;
    this.t = 0;
    this.act = null; this.actK = 0; this.actTarget = 0;
    this.lean = 0;
    this.lookTarget = null;
  }
  setAct(act, k = 1) { this.act = act; this.actTarget = k; }
  hand(side, out) { return this.p.arms[side].emit.getWorldPosition(out); }
  headWorld(out) { return this.p.j.head.getWorldPosition(out); }
  update(dt) {
    this.t += dt;
    const P = {
      hips: [0, 0, 0], spine: [0.08 + Math.sin(this.t * 1.4) * 0.015, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], hipY: 0,
      arms: { left: { sh: [0.05, 0, 0.25], el: [-0.4, 0, 0] }, right: { sh: [0.05, 0, -0.25], el: [-0.4, 0, 0] } },
      legs: { left: { hip: [0, 0, 0.06], knee: [0.15, 0, 0], ankle: [0, 0, 0] }, right: { hip: [0, 0, -0.06], knee: [0.15, 0, 0], ankle: [0, 0, 0] } },
    };
    const s = this.speed;
    if (s > 0.2) {
      this.phase += dt * s * 1.5;
      const sw = Math.sin(this.phase), cw = Math.cos(this.phase);
      const st = 0.5;
      P.legs.left.hip = [sw * st, 0, 0.06]; P.legs.right.hip = [-sw * st, 0, -0.06];
      P.legs.left.knee = [Math.max(0, -cw) * 0.9 + 0.15, 0, 0]; P.legs.right.knee = [Math.max(0, cw) * 0.9 + 0.15, 0, 0];
      P.legs.left.ankle = [-sw * 0.2, 0, 0]; P.legs.right.ankle = [sw * 0.2, 0, 0];
      P.hipY = -Math.abs(cw) * 0.05;
      P.hips = [0.1, sw * 0.1, 0]; P.chest = [0, -sw * 0.08, 0];
      P.arms.left.sh = [-sw * 0.3, 0, 0.25]; P.arms.right.sh = [sw * 0.3, 0, -0.25];
    }
    this.actK += ((this.act ? this.actTarget : 0) - this.actK) * Math.min(1, dt * 12);
    if (this.act) applyAct(P, this.act, Math.min(1, this.actK), this.t);
    const J = this.p.j, k = 1 - Math.exp(-10 * dt);
    const set = (o, r) => { o.rotation.x += (-r[0] - o.rotation.x) * k; o.rotation.y += ((r[1] || 0) - o.rotation.y) * k; o.rotation.z += ((r[2] || 0) - o.rotation.z) * k; };
    set(J.hips, P.hips); set(J.spine, P.spine); set(J.chest, P.chest); set(J.neck, P.neck); set(J.head, P.head);
    J.hips.position.y += (1.32 + P.hipY - J.hips.position.y) * k;
    for (const key of ['left', 'right']) {
      const A = this.p.arms[key], a = P.arms[key];
      set(A.shoulder, a.sh); set(A.elbow, a.el);
      const L = this.p.legs[key], l = P.legs[key];
      set(L.hip, l.hip); set(L.knee, [-l.knee[0], 0, 0]); set(L.ankle, l.ankle);
    }
    this.root.rotation.y = this.heading;
  }
}

// ===========================================================================
// WhipFighter: attack choreography + AI shared by both forms.
// ===========================================================================
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _pc = new THREE.Vector3();
const ELEC = new THREE.Color(0.45, 0.7, 1);
const OVER = new THREE.Color(0.85, 0.55, 1);

export class WhipFighter {
  // body: Vanko | WhiplashBody ; cfg: tuning
  constructor(mission, body, cfg = {}) {
    this.m = mission;
    this.body = body;
    this.arcs = mission.arcs;
    this.cfg = {
      hp: 1600, reach: 8, tempo: 1, walk: 2.2, prefer: [5.5, 8.5], dmg: 1, armored: false, height: 1.8,
      chestY: 1.35, radius: 0.7, ground: (x, z) => mission.world.groundHeight(x, z), ...cfg,
    };
    this.pos = body.position;
    this.hp = this.cfg.hp; this.max = this.cfg.hp;
    this.floor = 0;
    this.mode = 'idle';
    this.atk = null;
    this.gap = 2;
    this.stun = 0;
    this.recharge = 0;
    this.strafe = 1; this.strafeT = 0;
    this.closeT = 0;
    this.zones = [];
    this.anchors = [];       // { point, rail?, onPull?, uses }
    this.enabled = false;
    this.dead = false;
    this.energy = 1;
    this.hitFlash = 0;
    this.weights = { lash: 3, slam: 2, sweep: 2, anchor: 1.5, blast: 0, hop: 0, smash: 0 };
    this.allow = new Set(['lash', 'slam', 'sweep', 'anchor', 'nova']);
    const g = this.cfg.ground;
    this.whips = {
      left: new Whip(this.arcs, { length: this.cfg.reach, nodes: 22, color: ELEC, ground: g }),
      right: new Whip(this.arcs, { length: this.cfg.reach, nodes: 22, color: ELEC, ground: g }),
    };
    this.whipsOn = false;
    this.grab = null;
    this.vel = new THREE.Vector3();
    this.air = false;
  }

  get vulnerable() { return this.recharge > 0 || this.stun > 0; }

  ignite(on = true) {
    this.whipsOn = on;
    for (const k of ['left', 'right']) {
      const w = this.whips[k];
      w.on = on;
      if (on) { this.body.hand(k, _a); w.place(_a); w.extend = 0.1; }
    }
  }

  // damage intake (from targets / melee)
  damage(amt, hitPos, zone = 'body') {
    if (this.dead || !this.enabled) return 0;
    let mul = this.cfg.dmgTaken ?? 0.6;
    if (this.recharge > 0) mul *= 2.0;
    if (this.stun > 0) mul *= 1.6;
    if (this.cellsOnly) mul = zone === 'cell' ? 1 : 0.04;
    if (this.mode === 'atk' && this.atk?.kind === 'smash' && this.atk.t < 0.3) mul *= 0.5;
    const d = amt * mul;
    this.hp = Math.max(this.floor, this.hp - d);
    this.hitFlash = 0.15;
    if (hitPos && Math.random() < 0.6) this.m.fx.sparks(hitPos.clone(), new THREE.Color(1, 0.75, 0.35));
    if (this.cfg.armored ? Math.random() < 0.05 : Math.random() < 0.12) this.body.setAct('hurt', 0.7), this._hurtT = 0.25;
    this.onDamage?.(d, hitPos, zone);
    return d;
  }

  // ---------------- per-frame ----------------
  update(dt, ctl) {
    const B = this.body;
    const P = ctl.position;
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this._hurtT > 0) { this._hurtT -= dt; if (this._hurtT <= 0 && this.mode !== 'atk') B.setAct('ready', 1); }
    // whips: emitters, extension, render
    for (const k of ['left', 'right']) {
      const w = this.whips[k];
      B.hand(k, w.hand);
      _a.set(-Math.sin(B.heading), -0.6, -Math.cos(B.heading)).normalize();
      w.handDir.copy(_a);
      w.extend = Math.min(1, w.extend + dt * 1.5);
      const e = this.energy * (this.recharge > 0 ? 0.3 : 1);
      w.energy = e;
      w.color.copy(this.energy > 1.3 ? OVER : ELEC);
      if (this.whipsOn) {
        w.update(dt);
        w.render();
        // idle crackle where the cord drags on the ground
        if (Math.random() < dt * 6 * e) {
          const tp = w.tipPos();
          if (tp.y - this.cfg.ground(tp.x, tp.z) < 0.2) this.arcs.crawl(tp, 0.8 + e * 0.4, { n: 2, life: 0.18, color: w.color, width: 0.04 });
        }
      }
    }
    // hazard zones (electrified ground / rails)
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.t -= dt;
      if (z.t <= 0) { this.zones.splice(i, 1); continue; }
      if (Math.random() < dt * 10) this.arcs.crawl(z.pos, z.r * 0.9, { n: 1, life: 0.2, color: this.whips.right.color, width: 0.05 });
      if (this._inZone(z, P, ctl)) { ctl.takeDamage(z.dps * dt * this.cfg.dmg, z.pos); if (Math.random() < dt * 8) this.arcs.bolt(z.pos.clone().setY(z.pos.y + 0.05), P.clone().setY(P.y + 0.8), { life: 0.1, color: this.whips.right.color, width: 0.05 }); }
    }
    if (!this.enabled || this.dead) { B.speed = 0; B.update(dt); return; }

    this.recharge = Math.max(0, this.recharge - dt);
    if (this.grab) { this._grabUpdate(dt, ctl); B.update(dt); return; }
    if (this.stun > 0) {
      this.stun -= dt;
      B.speed = 0; B.setAct('hurt', 1);
      if (Math.random() < dt * 8) this.m.fx.sparks(_a.copy(this.pos).setY(this.pos.y + this.cfg.chestY), new THREE.Color(0.6, 0.8, 1));
      for (const k of ['left', 'right']) { this.whips[k].tip = null; }
      B.update(dt);
      return;
    }
    const toP = _b.subVectors(P, this.pos);
    const flat = Math.hypot(toP.x, toP.z);
    // face the player
    const want = Math.atan2(-toP.x, -toP.z);
    let dh = want - B.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    B.heading += THREE.MathUtils.clamp(dh, -dt * 4 * this.cfg.tempo, dt * 4 * this.cfg.tempo);
    if (flat < 3.2) this.closeT += dt; else this.closeT = Math.max(0, this.closeT - dt * 2);

    if (this.mode === 'atk') this._attack(dt, ctl, flat);
    else {
      this._move(dt, ctl, flat, toP);
      this.gap -= dt * this.cfg.tempo;
      if (this.gap <= 0) this._choose(ctl, flat);
    }
    if (this.air) this._airUpdate(dt);
    B.update(dt);
  }

  _inZone(z, P, ctl) {
    const low = P.y - this.cfg.ground(P.x, P.z) < (z.h ?? 1.3) || ctl.player?.grounded;
    if (!low) return false;
    if (z.seg) {
      _c.subVectors(z.seg[1], z.seg[0]);
      const t = THREE.MathUtils.clamp(_d.subVectors(P, z.seg[0]).dot(_c) / (_c.lengthSq() || 1), 0, 1);
      _c.multiplyScalar(t).add(z.seg[0]);
      return Math.hypot(P.x - _c.x, P.z - _c.z) < z.r;
    }
    return Math.hypot(P.x - z.pos.x, P.z - z.pos.z) < z.r;
  }

  _move(dt, ctl, flat, toP) {
    const B = this.body, c = this.cfg;
    this.strafeT -= dt;
    if (this.strafeT <= 0) { this.strafe = Math.random() < 0.5 ? -1 : 1; this.strafeT = 2 + Math.random() * 2; }
    _c.set(toP.x, 0, toP.z).normalize();
    _d.set(-_c.z, 0, _c.x).multiplyScalar(this.strafe * 0.6);
    let fwd = 0;
    if (flat > c.prefer[1]) fwd = 1; else if (flat < c.prefer[0]) fwd = -0.8;
    _c.multiplyScalar(fwd).add(_d);
    const sp = c.walk * (fwd > 0 && flat > c.prefer[1] + 6 ? 1.6 : 1);
    if (_c.lengthSq() > 0.01) _c.normalize().multiplyScalar(sp * dt);
    if (!this.air) {
      this.pos.add(_c);
      this.m.world.pushOut(this.pos, c.radius, c.height);
      this.pos.y = this.cfg.support ? this.m.world.supportHeight(this.pos.x, this.pos.z, this.pos.y + 0.5) : this.cfg.ground(this.pos.x, this.pos.z);
    }
    B.speed = _c.length() / Math.max(dt, 1e-4);
    if (!this._hurtT) B.setAct('ready', 1);
    // whips trail behind, tips loose
    for (const k of ['left', 'right']) { this.whips[k].tip = null; this.whips[k].anchor = null; }
  }

  _choose(ctl, flat) {
    const W = this.weights, c = this.cfg;
    const P = ctl.position;
    const alt = P.y - c.ground(P.x, P.z);
    const opts = [];
    const add = (k, w) => { if (w > 0 && this.allow.has(k)) opts.push([k, w]); };
    if (this.closeT > 1.1 && flat < 3.4) {
      add(c.armored && this.allow.has('smash') ? 'smash' : 'nova', 10);
    } else {
      const inReach = flat < c.reach + 1.2 && alt < c.reach + 1;
      if (inReach) {
        add('lash', W.lash);
        if (alt < 2.5) add('sweep', W.sweep);
        add('slam', W.slam * (alt < 3 ? 1 : 0.3));
        if (flat < 3.5) add('smash', W.smash * 2);
      } else {
        add('blast', W.blast * 2 + 1);
        add('hop', W.hop);
      }
      const anchor = this._pickAnchor(P);
      if (anchor) add('anchor', W.anchor * (inReach ? 1 : 2.5));
      const car = this._coverCar(ctl);
      if (car) { opts.length = 0; this._start('slice', ctl, { car }); return; }
      if (!inReach && !opts.length) { this.gap = 0.3; return; }
    }
    if (!opts.length) { this.gap = 0.4; return; }
    let r = Math.random() * opts.reduce((s, o) => s + o[1], 0);
    for (const [k, w] of opts) { r -= w; if (r <= 0) { this._start(k, ctl); return; } }
    this._start(opts[0][0], ctl);
  }

  _pickAnchor(P) {
    let best = null, bd = Infinity;
    for (const a of this.anchors) {
      if (a.dead || (a.cool || 0) > this.m.time) continue;
      const db = a.point.distanceTo(this.pos), dp = Math.hypot(a.point.x - P.x, a.point.z - P.z);
      if (db < this.cfg.reach * 1.05 && dp < 10 && dp + db * 0.3 < bd) { bd = dp + db * 0.3; best = a; }
    }
    return best;
  }

  // a destructible car sitting between us and a player hiding behind it
  _coverCar(ctl) {
    const props = this.m.props;
    if (!props || !this.allow.has('slice')) return null;
    const P = ctl.position;
    _a.copy(this.pos).setY(this.pos.y + this.cfg.chestY);
    _b.copy(P).setY(P.y + 1);
    const dir = _c.subVectors(_b, _a);
    const L = dir.length(); dir.divideScalar(L);
    const h = props.raycast(_a, dir, L);
    if (h && h.b.car && h.t < this.cfg.reach + 1.5) return h.b;
    return null;
  }

  _start(kind, ctl, extra = {}) {
    const P = ctl.position;
    this.mode = 'atk';
    this.atk = { kind, t: 0, hit: false, side: Math.random() < 0.5 ? 'left' : 'right', target: P.clone(), fired: 0, ...extra };
    if (kind === 'anchor') this.atk.anchor = this._pickAnchor(P);
    this.body.speed = 0;
    this.onAttack?.(kind);
  }

  _end(gapMul = 1) {
    this.mode = 'idle';
    this.atk = null;
    this.gap = (1.3 + Math.random() * 0.9) * gapMul;
    for (const k of ['left', 'right']) { this.whips[k].tip = null; this.whips[k].tipK = 0; this.whips[k].anchor = null; }
    this.body.setAct('ready', 1);
  }

  // clamp an aim point to whip reach from the emitter; stop at cover
  _aim(hand, target, reach) {
    _d.subVectors(target, hand);
    const L = _d.length();
    _d.divideScalar(L || 1);
    let t = Math.min(L + 0.8, reach);
    const hit = this.m.world.raycast(hand, _d, t, 0.5);
    let blocked = false;
    if (hit !== null && hit < t) { t = hit; blocked = true; }
    return { point: hand.clone().addScaledVector(_d, t), blocked };
  }

  _whipHitPlayer(w, ctl, dmg, knock, from = 2) {
    const P = ctl.position;
    _pc.copy(P).setY(P.y + 1);
    const hit = w.hitSphere(_pc, 0.95, from);
    if (!hit) return false;
    ctl.takeDamage(dmg * this.cfg.dmg, this.pos.clone().setY(this.pos.y + 1));
    _a.subVectors(P, this.pos).setY(0).normalize().multiplyScalar(knock).setY(knock * 0.35);
    ctl.knock?.(_a);
    this.arcs.crawl(_pc, 1.2, { n: 4, life: 0.3, color: w.color, width: 0.05 });
    this.m.fx.sparks(_pc.clone(), new THREE.Color(0.6, 0.85, 1));
    this.m.sfx.zap();
    this.m.audio.hit?.();
    this.onPlayerHit?.(this.atk?.kind);
    return true;
  }

  // the whip strikes the world at p: sparks, ground crawl, rail spread, props
  _impact(p, w, { radius = 2.2, zone = 0 } = {}) {
    this.arcs.crawl(p, radius, { n: 5, life: 0.45, color: w.color, width: 0.06 });
    this.m.fx.burst(p, 14, { speed: 14, color: new THREE.Color(0.7, 0.85, 1), size: 1.6, lifetime: 0.4, gravity: 20 });
    this.m.fx.flash?.(p, 0x9fd0ff, 0.7, 0.12);
    this.m.audio.hit?.();
    this.m.sfx.zap();
    this.m.props?.blast?.(p, 1.6, 30);
    if (zone) this.zones.push({ pos: p.clone(), r: zone, t: 1.4, dps: 14 });
    this.electrifyRail(p);
    this.onImpact?.(p);
  }

  // electricity runs along the nearest metal rail / barrier / girder
  electrifyRail(p) {
    const rails = this.m.rails;
    if (!rails) return;
    let best = null, bi = 0, bd = 2.6;
    for (const r of rails) for (let i = 0; i < r.length - 1; i++) {
      _c.subVectors(r[i + 1], r[i]);
      const t = THREE.MathUtils.clamp(_d.subVectors(p, r[i]).dot(_c) / (_c.lengthSq() || 1), 0, 1);
      _c.multiplyScalar(t).add(r[i]);
      const d = _c.distanceTo(p);
      if (d < bd) { bd = d; best = r; bi = i; }
    }
    if (!best) return;
    const pts = best.slice(Math.max(0, bi - 2), Math.min(best.length, bi + 4));
    this.arcs.along(pts, { life: 1.1, color: this.whips.right.color });
    for (let i = 0; i < pts.length - 1; i++) this.zones.push({ pos: pts[i].clone().lerp(pts[i + 1], 0.5), seg: [pts[i], pts[i + 1]], r: 1.4, t: 1.2, dps: 16, h: 2.2 });
  }

  _attack(dt, ctl, flat) {
    const A = this.atk, B = this.body, c = this.cfg, T = c.tempo;
    A.t += dt * T;
    const t = A.t;
    const P = ctl.position;
    const fwd = _a.set(-Math.sin(B.heading), 0, -Math.cos(B.heading));
    const side = A.side, w = this.whips[side];
    const other = this.whips[side === 'left' ? 'right' : 'left'];
    switch (A.kind) {
      case 'lash': {
        const wind = 0.55, strike = 0.24;
        if (t < wind) {
          B.setAct(side === 'right' ? 'windR' : 'windL', 1);
          w.tip = w.hand.clone().addScaledVector(fwd, -2.4).add(new THREE.Vector3(0, 2.6, 0)); w.tipK = 0.12;
          A.target.lerp(P, Math.min(1, dt * 6));
          if (t > wind - 0.15 && !A.warned) { A.warned = true; this.m.sfx.zap(); }
        } else if (t < wind + strike) {
          B.setAct(side === 'right' ? 'strikeR' : 'strikeL', 1);
          if (!A.aim) {
            const tgt = A.target.clone().setY(A.target.y + 0.9);
            A.aim = this._aim(w.hand, tgt, c.reach * 0.98);
            A.aim.point.addScaledVector(fwd, 0.6);
            this.m.audio.whoosh?.();
          }
          w.tip = A.aim.point; w.tipK = 0.4;
          if (!A.hit) A.hit = this._whipHitPlayer(w, ctl, 13, 9);
        } else if (t < wind + strike + 0.5) {
          if (!A.impact) {
            A.impact = true;
            const tp = w.tipPos().clone();
            if (!A.hit) this._impact(tp, w, { radius: 1.6, zone: A.aim?.blocked ? 0 : 1.6 });
          }
          w.tipK = 0.05;
          if (!A.hit && t < wind + strike + 0.12) A.hit = this._whipHitPlayer(w, ctl, 13, 9);
        } else this._end();
        break;
      }
      case 'slam': {
        const wind = 0.8, strike = 0.28;
        if (t < wind) {
          B.setAct('windBoth', 1);
          for (const [k, s] of [['left', -1], ['right', 1]]) { const ww = this.whips[k]; ww.tip = ww.hand.clone().addScaledVector(fwd, -1.5).add(new THREE.Vector3(s * 0.8, 3.4, 0)); ww.tipK = 0.12; }
          A.target.lerp(P, Math.min(1, dt * 5));
          if (!A.ring && t > 0.2) { A.ring = true; this.m.ui.toast?.('', 0.01); }
        } else if (t < wind + strike) {
          B.setAct('slam', 1);
          if (!A.aim) {
            const g = c.ground(A.target.x, A.target.z);
            const hd = _c.subVectors(A.target, this.pos).setY(0);
            const L = Math.min(hd.length(), c.reach * 0.92);
            hd.normalize();
            A.aim = this.pos.clone().addScaledVector(hd, L).setY(g);
            this.m.audio.whoosh?.();
          }
          for (const [k, s] of [['left', -1], ['right', 1]]) { const ww = this.whips[k]; ww.tip = A.aim.clone().add(new THREE.Vector3(-fwd.z * s * 0.7, 0, fwd.x * s * 0.7)); ww.tipK = 0.45; if (!A.hit) A.hit = this._whipHitPlayer(ww, ctl, 10, 8); }
        } else if (t < wind + strike + 0.4) {
          if (!A.impact) {
            A.impact = true;
            this._impact(A.aim, this.whips.right, { radius: 4.5, zone: 4.2 });
            this.m.cine?.shake?.(0.4);
            const d = Math.hypot(P.x - A.aim.x, P.z - A.aim.z);
            if (!A.hit && d < 2.4 && P.y - c.ground(P.x, P.z) < 2) { ctl.takeDamage(14 * c.dmg, A.aim); A.hit = true; }
            this.recharge = c.armored ? 1.6 : 2.4;
            this.onRecharge?.();
          }
          for (const k of ['left', 'right']) this.whips[k].tipK = 0.03;
        } else this._end(0.6);
        break;
      }
      case 'sweep': {
        const wind = 0.5, dur = 0.55;
        const a0 = -2.3, a1 = 2.3;
        if (t < wind) {
          B.setAct('sweepWind', 1);
          const a = B.heading + a0;
          w.tip = this.pos.clone().add(new THREE.Vector3(-Math.sin(a) * c.reach * 0.6, 1.4, -Math.cos(a) * c.reach * 0.6)); w.tipK = 0.1;
          if (!A.warn) { A.warn = true; this.onTelegraph?.('sweep'); }
        } else if (t < wind + dur) {
          B.setAct('sweep', 1);
          const u = (t - wind) / dur;
          const a = B.heading + a0 + (a1 - a0) * u;
          w.tip = this.pos.clone().add(new THREE.Vector3(-Math.sin(a) * c.reach * 0.97, 1.0, -Math.cos(a) * c.reach * 0.97)); w.tipK = 0.35;
          if (!A.hit) A.hit = this._whipHitPlayer(w, ctl, 15, 11, 4);
          if (Math.random() < dt * 20) { const tp = w.tipPos(); this.m.props?.blast?.(tp, 1.2, 12); }
          if (!A.snd) { A.snd = true; this.m.audio.whoosh?.(); }
        } else if (t < wind + dur + 0.4) { w.tipK = 0.02; } else this._end();
        break;
      }
      case 'anchor': {
        const an = A.anchor;
        if (!an) { this._end(0.3); break; }
        const throwT = 0.45, wrap = 0.25, relay = 1.4;
        if (t < throwT) {
          B.setAct(side === 'right' ? 'windR' : 'windL', 1);
          w.tip = w.hand.clone().addScaledVector(fwd, -2).setY(w.hand.y + 2.4); w.tipK = 0.12;
        } else if (t < throwT + wrap) {
          B.setAct(side === 'right' ? 'strikeR' : 'strikeL', 1);
          w.tip = an.point; w.tipK = 0.5;
        } else if (t < throwT + wrap + relay) {
          B.setAct('pull', 1);
          w.anchor = { point: an.point, node: w.n - 1 };
          w.tip = null;
          if (!A.wrapped) { A.wrapped = true; this._impact(an.point, w, { radius: 1.2 }); an.cool = this.m.time + 6; an.uses = (an.uses || 0) + 1; this.onAnchor?.(an); }
          // the structure relays the current to the player in pulses
          A.pulse = (A.pulse ?? 0.15) - dt;
          if (A.pulse <= 0) {
            A.pulse = 0.35;
            _pc.copy(P).setY(P.y + 1);
            if (_pc.distanceTo(an.point) < 9.5 && this.m.world.los(an.point, _pc)) {
              this.arcs.bolt(an.point.clone(), _pc.clone(), { life: 0.16, width: 0.1, color: w.color, amp: 0.25, branches: 2 });
              ctl.takeDamage(7 * c.dmg, an.point);
              this.m.sfx.zap();
            } else this.arcs.crawl(an.point, 2, { n: 3, life: 0.2, color: w.color });
            if (an.rail) this.arcs.along(an.rail, { life: 0.4, color: w.color });
          }
        } else {
          if (an.onPull && !an.pulled && an.uses >= (an.pullAfter ?? 1)) { an.pulled = true; an.onPull(an); }
          w.anchor = null;
          this._end();
        }
        break;
      }
      case 'slice': {
        const car = A.car;
        const wind = 0.5, strike = 0.22;
        const cp = car.center;
        if (t < wind) {
          B.setAct('windR', 1);
          const ww = this.whips.right;
          ww.tip = ww.hand.clone().addScaledVector(fwd, -2.2).setY(ww.hand.y + 2.6); ww.tipK = 0.12;
        } else if (t < wind + strike) {
          B.setAct('strikeR', 1);
          const ww = this.whips.right;
          ww.tip = cp.clone().addScaledVector(fwd, 1.5).setY(cp.y - 0.3); ww.tipK = 0.45;
          if (!A.cut && t > wind + strike * 0.6) {
            A.cut = true;
            this._impact(cp.clone(), ww, { radius: 2.5 });
            if (car.alive) this.m.props.damage(car, 9999, cp.clone(), fwd.clone());
            this.onSlice?.(car);
          }
        } else if (t < wind + strike + 0.4) { this.whips.right.tipK = 0.02; } else this._end(0.7);
        break;
      }
      case 'nova': {
        const brace = 0.55;
        if (t < brace) {
          B.setAct('brace', 1);
          if (Math.random() < dt * 30) { this.body.hand(Math.random() < 0.5 ? 'left' : 'right', _c); this.arcs.bolt(_c.clone(), this.pos.clone().setY(this.pos.y + c.chestY), { life: 0.08, width: 0.05, color: ELEC }); }
          if (!A.warn) { A.warn = true; this.onTelegraph?.('nova'); }
        } else if (!A.fired) {
          A.fired = 1;
          const ctr = this.pos.clone().setY(this.pos.y + 0.1);
          this.arcs.crawl(ctr, 5.5, { n: 10, life: 0.5, color: ELEC, width: 0.08 });
          for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; this.arcs.bolt(ctr.clone().setY(ctr.y + c.chestY), ctr.clone().add(new THREE.Vector3(Math.cos(a) * 4, 0.1, Math.sin(a) * 4)), { life: 0.3, width: 0.09, color: ELEC, branches: 2 }); }
          this.m.fx.ring(ctr, new THREE.Color(0.6, 0.8, 1), 6, 0.4);
          this.m.fx.flash?.(ctr, 0x9fd0ff, 1.5, 0.2);
          this.m.audio.explosion?.(false, ctr);
          const d = Math.hypot(P.x - ctr.x, P.z - ctr.z);
          if (d < 4.8 && P.y - c.ground(P.x, P.z) < 3) {
            ctl.takeDamage(15 * c.dmg, ctr);
            ctl.knock?.(_c.subVectors(P, ctr).setY(0).normalize().multiplyScalar(16).setY(6));
          }
          this.closeT = 0;
        } else if (t > brace + 0.5) this._end(0.8);
        break;
      }
      case 'smash': {
        // two-hit gauntlet combo (armored form)
        const hits = [0.38, 0.95];
        const k = t < hits[0] + 0.15 ? 0 : 1;
        B.setAct(k === 0 ? (t < hits[0] ? 'guard' : 'punchR') : (t < hits[1] ? 'guard' : 'punchL'), 1);
        if (t < hits[1]) { _c.subVectors(P, this.pos).setY(0); if (_c.lengthSq() > 0.01) this.pos.addScaledVector(_c.normalize(), dt * 2.2); }
        for (let i = 0; i < 2; i++) {
          if (t >= hits[i] && A.fired <= i) {
            A.fired = i + 1;
            const fp = this.pos.clone().addScaledVector(fwd, 1.6).setY(this.pos.y + 1.4);
            this.m.audio.whoosh?.();
            if (fp.distanceTo(_pc.copy(P).setY(P.y + 1)) < 2.4) {
              ctl.takeDamage(13 * c.dmg, this.pos.clone().setY(this.pos.y + 1.4));
              ctl.knock?.(fwd.clone().multiplyScalar(12).setY(4));
              this.m.fx.sparks(fp, new THREE.Color(1, 0.8, 0.4));
              this.m.sfx.thud(fp, 1.2);
              this.m.cine?.shake?.(0.3);
            }
          }
        }
        if (t > 1.5) { this.closeT = 0; this._end(0.7); }
        break;
      }
      case 'blast': {
        // chest-core energy volley
        B.setAct('aimCore', 1);
        const n = this.energy > 1.3 ? 5 : 3;
        if (t > 0.45 && A.fired < n && t > 0.45 + A.fired * 0.16) {
          A.fired++;
          const from = this.body.p ? this.body.p.reactor.getWorldPosition(new THREE.Vector3()) : this.pos.clone().setY(this.pos.y + c.chestY);
          const lead = P.clone().addScaledVector(ctl.velocity || _d.set(0, 0, 0), 0.25).setY(P.y + 1);
          const dir = lead.sub(from).normalize();
          dir.x += (Math.random() - 0.5) * 0.06; dir.y += (Math.random() - 0.5) * 0.06;
          this.m.shots.fire(from, dir, { dmg: 7 * c.dmg, speed: 55, color: this.energy > 1.3 ? 0xd090ff : 0x8fd0ff, size: 0.28, splash: 2.5 });
          this.m.audio.repulsor?.();
        }
        if (t > 0.5 + n * 0.16 + 0.3) this._end(0.7);
        break;
      }
      case 'hop': {
        // a short thruster leap that lands beside the player
        if (!A.jumped) {
          A.jumped = true;
          const side2 = Math.random() < 0.5 ? -1 : 1;
          const tgt = P.clone().add(new THREE.Vector3(-fwd.z * side2 * 5, 0, fwd.x * side2 * 5)).addScaledVector(fwd, -2.5);
          const d = _c.subVectors(tgt, this.pos).setY(0);
          const T2 = 1.1;
          this.vel.set(d.x / T2, 13, d.z / T2);
          this.air = true;
          this.onHop?.();
        }
        B.setAct('windBoth', 0.6);
        if (!this.air && t > 0.2) { this._end(0.5); }
        break;
      }
      default: this._end();
    }
  }

  _airUpdate(dt) {
    this.vel.y -= 24 * dt;
    this.pos.addScaledVector(this.vel, dt);
    const g = this.cfg.support ? this.m.world.supportHeight(this.pos.x, this.pos.z, this.pos.y + 0.5) : this.cfg.ground(this.pos.x, this.pos.z);
    this.thrust = this.vel.y > 0 ? 1 : 0.4;
    if (this.pos.y <= g && this.vel.y < 0) {
      this.pos.y = g; this.air = false; this.vel.set(0, 0, 0); this.thrust = 0;
      this._impact(this.pos.clone(), this.whips.right, { radius: 4, zone: 3 });
      this.m.fx.dust?.(this.pos.clone(), 2);
      this.m.sfx.thud(this.pos, 2);
      this.m.cine?.shake?.(0.4);
      this.onLand?.();
    }
  }

  // ---------------- immobilization (scripted special) ----------------
  startGrab(ctl) {
    this.grab = { t: 0, ctl, hold: ctl.position.clone(), coils: [] };
    this.mode = 'grab';
    ctl.held = this.grab.hold;
    this.body.setAct('pull', 1);
  }
  _grabUpdate(dt, ctl) {
    const G = this.grab;
    G.t += dt;
    const P = ctl.position;
    const chest = _pc.copy(P).setY(P.y + 1.05);
    for (const [k, off] of [['left', 0.25], ['right', -0.15]]) {
      const w = this.whips[k];
      w.tip = null;
      w.anchor = { point: chest.clone().setY(chest.y + off), node: w.n - 1 };
    }
    // coils around the suit
    const col = this.whips.right.color;
    for (let r = 0; r < 3; r++) {
      const pts = G.coils[r] || (G.coils[r] = Array.from({ length: 14 }, () => new THREE.Vector3()));
      for (let i = 0; i < 14; i++) {
        const a = (i / 13) * Math.PI * 2 + G.t * (r % 2 ? 3 : -3);
        pts[i].set(chest.x + Math.cos(a) * 0.5, chest.y - 0.35 + r * 0.32 + Math.sin(a * 2 + G.t * 9) * 0.03, chest.z + Math.sin(a) * 0.45);
      }
      this.arcs.strip(pts, 0.04, col, 0.7);
      this.arcs.strip(pts, 0.16, col, 0.16);
    }
    if (Math.random() < dt * 10) this.arcs.bolt(chest.clone(), chest.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.6, (Math.random() - 0.5) * 1.4)), { life: 0.1, width: 0.05, color: col });
    // facing and leaning into the pull
    const toP = _b.subVectors(P, this.pos);
    this.body.heading = Math.atan2(-toP.x, -toP.z);
    this.body.speed = 0;
    this.body.setAct('pull', 1);
    // he reels the suit in slowly
    const d = Math.hypot(toP.x, toP.z);
    if (d > 3.2) G.hold.addScaledVector(toP.setY(0).normalize(), -dt * 0.6);
    G.hold.y = Math.max(this.cfg.ground(G.hold.x, G.hold.z), G.hold.y - dt * 3);
  }
  endGrab(ctl) {
    for (const k of ['left', 'right']) { this.whips[k].anchor = null; this.whips[k].tip = null; }
    ctl.held = null;
    this.grab = null;
    this.mode = 'idle';
    this.gap = 1.5;
  }
}

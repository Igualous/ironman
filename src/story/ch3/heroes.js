import * as THREE from 'three';
import { Human, OUTFITS, LOOKS } from '../actors/human.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import { softTexture } from '../env/kit.js';

// ---------------------------------------------------------------------------
// Chapter 3 characters. Every hero is the shared procedural Human rig (joint
// hierarchy, face rig, locomotion cycles) with its own outfit, silhouette,
// props and a private set of combat poses layered on top (`state` strings the
// ally AI sets, with `act` = 0..1 progress of the current move):
//
//   cap    shield throw / block / bash, tactical crouch-run
//   thor   hammer swing / overhead slam / lightning call, wide stance
//   widow  dual-pistol aim, low acrobatic roll-dodge, wrist-shock strike
//   hawk   bow draw & loose, kneeling snipe, quick-nock
//   loki   staff cast, taunt sweep, dodge-step, phase flicker
//   spider web swing / zip, wall climb, rooftop crouch, web shot, spin kick, tuck flip (driven by src/world/heroes/spider.js)
//
// Axes (see Human): faces -Z, shoulder / elbow pose angle negative = swing
// forward, knee positive = flex.
// ---------------------------------------------------------------------------
const mat = (color, rough = 0.5, metal = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
const glowMat = (c, i = 3) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: 0.3 });

const HAMMER_REST = 0.45;
function put(parent, geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z); o.rotation.set(rx, ry, rz);
  o.castShadow = true; o.receiveShadow = true;
  parent.add(o);
  return o;
}

// tube along a curve whose radius tapers r0 -> r1
function taperedTube(points, segs, r0, r1, radial = 8) {
  const curve = new THREE.CatmullRomCurve3(points);
  const g = new THREE.TubeGeometry(curve, segs, 1, radial, false);
  const p = g.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    curve.getPointAt(i / segs, c);
    const r = r0 + (r1 - r0) * (i / segs);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      v.fromBufferAttribute(p, k).sub(c);   // radius-1 tube: v = unit offset
      v.multiplyScalar(r).add(c);
      p.setXYZ(k, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}

function starShape(R, r) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R;
    const x = Math.cos(a) * rr, y = -Math.sin(a) * rr;
    if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}
const starGeo = (R, r, d = 0.006) => new THREE.ExtrudeGeometry(starShape(R, r), { depth: d, bevelEnabled: false });

function letterTexture(ch, fg = '#ffffff') {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = fg; g.font = 'bold 56px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ch, 32, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---- cloth: a hanging ribbon that trails with velocity -------------------
class Cape {
  constructor(parent, { w = 0.5, h = 1.1, color = 0xaa1818, y = 0.3, z = 0.1, rows = 10, cols = 6, wTop = 0.7 } = {}) {
    this.w = w; this.h = h; this.rows = rows; this.cols = cols; this.wTop = wTop;
    this.geo = new THREE.PlaneGeometry(1, 1, cols, rows);
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0.02, side: THREE.DoubleSide }));
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.group = new THREE.Group();
    this.group.position.set(0, y, z);
    this.group.add(this.mesh);
    parent.add(this.group);
    this.sway = 0;
    this.trail = 0;
    this.t = 0;
  }
  // trail = backward streaming 0..1 (speed), lift = up-draft from jumps/flight
  update(dt, speed, lift = 0) {
    this.t += dt;
    this.trail += (Math.min(1.4, speed / 7) - this.trail) * Math.min(1, dt * 4);
    const p = this.geo.attributes.position;
    for (let r = 0; r <= this.rows; r++) {
      const k = r / this.rows;
      for (let c = 0; c <= this.cols; c++) {
        const u = c / this.cols - 0.5;
        const wid = this.w * (this.wTop + (1 - this.wTop) * 0 + k * (1 - this.wTop) * 1.0 + 0);
        const x = u * wid * (0.7 + 0.3 * k + 0.3);
        const wave = Math.sin(this.t * (3 + this.trail * 5) + k * 5 + u * 3) * (0.02 + this.trail * 0.07) * k;
        const flap = Math.sin(this.t * 6.5 + k * 3.5 - u * 2) * this.trail * 0.06 * k;
        const hang = -k * this.h * (1 - this.trail * 0.25 * k);
        const back = k * k * (0.07 + this.trail * 0.9 * this.h) + wave + flap;
        p.setXYZ(r * (this.cols + 1) + c, x, hang + lift * k * 0.4 * this.h, back + Math.abs(u) * k * 0.04);
      }
    }
    p.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}

// ---- electric arcs (Thor / Loki / Widow): jittering line bundles -----------

// spider-suit print: a white canvas with dark web lines (multiplied into the red / blue suit colours through `map`)
let _webTex = null;
function webTexture() {
  if (_webTex) return _webTex;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(30,18,24,0.62)'; g.lineWidth = 2.6; g.lineCap = 'round';
  const cols = 8, cw = 256 / cols;
  for (let i = 0; i <= cols; i++) { g.beginPath(); g.moveTo(i * cw, 0); g.lineTo(i * cw, 256); g.stroke(); }
  g.lineWidth = 2;
  for (let i = 0; i < cols; i++) for (let r = 0; r < 7; r++) {
    const y = 12 + r * 36;
    g.beginPath(); g.moveTo(i * cw, y); g.quadraticCurveTo(i * cw + cw / 2, y + 15, (i + 1) * cw, y); g.stroke();
  }
  _webTex = new THREE.CanvasTexture(c);
  _webTex.wrapS = _webTex.wrapT = THREE.RepeatWrapping;
  _webTex.colorSpace = THREE.SRGBColorSpace; _webTex.anisotropy = 4;
  return _webTex;
}

export class Arcs {
  constructor(parent, count = 5, color = 0x9fd8ff, len = 0.6) {
    this.lines = [];
    this.len = len;
    this.mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    for (let i = 0; i < count; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9 * 3), 3));
      const l = new THREE.Line(g, this.mat);
      l.frustumCulled = false;
      parent.add(l);
      this.lines.push(l);
    }
    this.k = 0;
    this.acc = 0;
  }
  update(dt, intensity) {
    this.k = intensity;
    this.acc += dt;
    for (const l of this.lines) l.visible = intensity > 0.02;
    if (intensity <= 0.02 || this.acc < 0.045) return;
    this.acc = 0;
    this.mat.opacity = 0.35 + 0.65 * Math.min(1, intensity);
    for (const l of this.lines) {
      const p = l.geometry.attributes.position;
      const a = Math.random() * 6.28, b = (Math.random() - 0.5) * 2;
      const dx = Math.cos(a), dz = Math.sin(a);
      const L = this.len * (0.5 + Math.random() * 0.8);
      for (let i = 0; i < 9; i++) {
        const t = i / 8, j = i === 0 ? 0 : 0.09 * L;
        p.setXYZ(i, dx * t * L + (Math.random() - 0.5) * j, b * t * L * 0.6 + (Math.random() - 0.5) * j, dz * t * L + (Math.random() - 0.5) * j);
      }
      p.needsUpdate = true;
    }
  }
}

// ---------------------------------------------------------------------------
// outfits / looks (registered into the shared tables)
// ---------------------------------------------------------------------------
Object.assign(OUTFITS, {
  cap: { top: 'vest', shirt: 0x23355e, jacket: 0x1d3a74, pants: 0x1f2f55, shoes: 0x4a2a18, belt: 0x4a3a22 },
  thor: { top: 'tank', shirt: 0x2a2d34, pants: 0x2a2825, shoes: 0x2a2018, belt: 0x3a3028 },
  widow: { top: 'combat', shirt: 0x15161a, jacket: 0x17181c, pants: 0x131418, shoes: 0x0e0e10, belt: 0x25262a, female: true },
  hawk: { top: 'combat', shirt: 0x24242c, jacket: 0x26252e, pants: 0x1e1f26, shoes: 0x16161a, belt: 0x2a2630 },
  loki: { top: 'tunic', shirt: 0x1b6b4a, jacket: 0x0f3a2a, pants: 0x14231c, shoes: 0x0b0e0c },
  banner: { top: 'tee', shirt: 0x7a6f9c, pants: 0x6a6258, shoes: 0x2a2420 },
  spider: { top: 'vest', shirt: 0xc41d25, jacket: 0xc41d25, pants: 0x1c3f9e, shoes: 0xb01a22, belt: 0x1c3f9e },
});
Object.assign(LOOKS, {
  cap: { skin: 0xe2b496, hair: 0x9a7a44, hairStyle: 'short', beard: null, brow: 0x7a5a30, eye: 0x4a78a8 },
  thor: { skin: 0xe0ac8c, hair: 0xd8b860, hairStyle: 'long', beard: 'stubble', beardColor: 0xc8a850, brow: 0xa88c44, eye: 0x5a86b4 },
  widow: { skin: 0xf0cdb4, hair: 0xa8381c, hairStyle: 'long', beard: null, brow: 0x7a2a14, female: true, eye: 0x5a9a78 },
  hawk: { skin: 0xdba98a, hair: 0x4a3622, hairStyle: 'short', beard: 'stubble', beardColor: 0x4a3a2a, brow: 0x3a2a1a, eye: 0x7a8a5a },
  loki: { skin: 0xeccdb6, hair: 0x0e0c0a, hairStyle: 'long', beard: null, brow: 0x0c0a08, eye: 0x4aa88a },
  banner: { skin: 0xd8ac90, hair: 0x2a2018, hairStyle: 'short', beard: null, brow: 0x241a10, glasses: true },
  spider: { skin: 0xdba98a, hair: 0x2a1c14, hairStyle: 'bald', beard: null, brow: 0x2a1c14, eye: 0x4a3a2a },
});

const SPEC = {
  cap: { outfit: 'cap', look: 'cap', height: 1.04, build: 1.1, name: 'cap' },
  thor: { outfit: 'thor', look: 'thor', height: 1.16, build: 1.32, name: 'thor' },
  widow: { outfit: 'widow', look: 'widow', height: 0.97, build: 0.96, name: 'widow' },
  hawk: { outfit: 'hawk', look: 'hawk', height: 1.01, build: 1.04, name: 'hawk' },
  loki: { outfit: 'loki', look: 'loki', height: 1.1, build: 0.9, name: 'loki' },
  banner: { outfit: 'banner', look: 'banner', height: 0.98, build: 0.98, name: 'banner' },
  spider: { outfit: 'spider', look: 'spider', height: 1.03, build: 0.86, name: 'spider' },
};

// ---------------------------------------------------------------------------
export class Hero extends Human {
  constructor(id, opts = {}) {
    super({ ...SPEC[id], ...opts });
    this.id = id;
    this.act = 0;           // 0..1 progress of the active move (set by the AI)
    this.phaseBlend = 1;    // 0..1 flicker used by Loki's illusions
    this.vel = new THREE.Vector3();
    this.cape = null;
    this.arcs = null;
    this.glowT = 0;
    this.props = {};
    this._dress(id);
  }

  _dress(id) {
    const J = this.j, A = this.arms, bulk = this.def.build;
    const front = -0.128 * bulk;
    const metal = (c = 0xa8adb4) => mat(c, 0.32, 0.9);
    const handR = A.right.hand, handL = A.left.hand;
    if (id === 'cap') {
      const navy = mat(0x1b2f62, 0.6, 0.05), red = mat(0xb02a22, 0.6), white = mat(0xe8e8ea, 0.5), leather = mat(0x5a3a22, 0.7), gold = mat(0xc8a040, 0.4, 0.8);
      // cowl + helmet with the wing marks and the letter
      put(J.head, superEllipsoid(0.098, 0.085, 0.112, 0.8, 0.85, 22, 14), navy, 0, 0.17, 0.012);
      for (const s of [-1, 1]) {
        put(J.head, superEllipsoid(0.016, 0.06, 0.07, 0.7, 0.7, 10, 8), navy, s * 0.088, 0.11, 0.015);
        const wing = put(J.head, new THREE.PlaneGeometry(0.1, 0.05), white, s * 0.108, 0.17, 0.0, 0, s * Math.PI / 2, s * 0.35);
        wing.material = mat(0xeeeeee, 0.5); wing.material.side = THREE.DoubleSide;
      }
      const a = put(J.head, new THREE.PlaneGeometry(0.05, 0.05), new THREE.MeshBasicMaterial({ map: letterTexture('A'), transparent: true }), 0, 0.172, -0.1, -0.35, Math.PI, 0);
      a.rotation.y = Math.PI;
      // chest star, stripes, belt, gloves, boots
      const star = put(J.spine, starGeo(0.07, 0.03), white, 0, 0.27, front - 0.004); star.rotation.y = Math.PI; star.position.x = 0; star.scale.z = 1; star.rotation.set(0, Math.PI, 0);
      for (let i = 0; i < 4; i++) put(J.spine, new THREE.BoxGeometry(0.32 * bulk, 0.016, 0.012), i % 2 ? white : red, 0, 0.055 - i * 0.028 + 0.06, front * 0.9 + 0.01);
      put(J.hips, new THREE.CylinderGeometry(0.15 * bulk, 0.152 * bulk, 0.05, 22), leather, 0, 0.055, 0).scale.z = 0.72;
      put(J.hips, new THREE.BoxGeometry(0.04, 0.035, 0.012), gold, 0, 0.055, -0.108 * bulk);
      for (const k of ['left', 'right']) {
        put(A[k].wrist, new THREE.CylinderGeometry(0.036, 0.046, 0.1, 12), leather, 0, -0.06, 0);
        put(A[k].hand, superEllipsoid(0.026, 0.055, 0.046, 0.55, 0.55, 10, 8), leather, 0, -0.045, 0);
        const L = this.legs[k];
        put(L.knee, new THREE.CylinderGeometry(0.052 * bulk, 0.05 * bulk, 0.2, 14), leather, 0, -0.32, 0);
      }
      // the shield: strapped to the left forearm; detaches for throws
      const shield = new THREE.Group();
      const disc = (r, h, m, y) => { const d = put(shield, new THREE.CylinderGeometry(r, r, h, 40), m, 0, y, 0); return d; };
      disc(0.36, 0.022, mat(0xb8bcc4, 0.25, 0.95), 0);
      disc(0.35, 0.026, mat(0xb02a22, 0.4, 0.6), 0.002);
      disc(0.27, 0.03, mat(0xe8e8ea, 0.35, 0.7), 0.004);
      disc(0.19, 0.034, mat(0xb02a22, 0.4, 0.6), 0.006);
      disc(0.13, 0.038, mat(0x24428a, 0.4, 0.6), 0.008);
      const sg = put(shield, starGeo(0.112, 0.045, 0.004), mat(0xeeeeee, 0.3, 0.8), 0, 0.028, 0.0); sg.rotation.set(Math.PI / 2, 0, 0);
      put(shield, new THREE.TorusGeometry(0.357, 0.009, 8, 40), mat(0xd0d4da, 0.2, 1), 0, 0, 0).rotation.x = Math.PI / 2;
      shield.userData.radius = 0.36;
      this.props.shield = shield;
      this.mountShield();
    } else if (id === 'thor') {
      const steel = metal(0x9aa0aa), dark = mat(0x34383f, 0.45, 0.8), leather = mat(0x3a2a1c, 0.7), redM = mat(0x9a1a18, 0.8);
      put(J.spine, superEllipsoid(0.185 * bulk, 0.215, 0.13 * bulk, 0.55, 0.7, 20, 14), dark, 0, 0.24, front * 0.12 - 0.002);
      for (let r = 0; r < 3; r++) for (let c = -2; c <= 2; c++) {
        const st = put(J.spine, new THREE.CylinderGeometry(0.026, 0.026, 0.014, 14), steel, c * 0.062 * bulk, 0.38 - r * 0.09 + (Math.abs(c) === 2 ? -0.03 : 0), front - 0.02);
        st.rotation.x = Math.PI / 2;
      }
      for (const s of [-1, 1]) {
        put(J.spine, superEllipsoid(0.075, 0.05, 0.085, 0.55, 0.7, 14, 10), steel, s * 0.185 * bulk, 0.4, 0);
        put(A[s < 0 ? 'left' : 'right'].elbow, new THREE.CylinderGeometry(0.052 * bulk, 0.046 * bulk, 0.2, 14), steel, 0, -0.1, 0);
        put(this.legs[s < 0 ? 'left' : 'right'].knee, new THREE.CylinderGeometry(0.058 * bulk, 0.05 * bulk, 0.28, 14), dark, 0, -0.26, 0);
        put(this.legs[s < 0 ? 'left' : 'right'].knee, superEllipsoid(0.056 * bulk, 0.045, 0.06, 0.6, 0.6, 10, 8), steel, 0, 0.02, -0.03);
      }
      put(J.hips, new THREE.CylinderGeometry(0.155 * bulk, 0.16 * bulk, 0.07, 22), leather, 0, 0.06, 0).scale.z = 0.72;
      put(J.hips, new THREE.CylinderGeometry(0.036, 0.036, 0.012, 16), steel, 0, 0.06, -0.118 * bulk).rotation.x = Math.PI / 2;
      // cape on circular clasps
      this.cape = new Cape(J.spine, { w: 0.62 * bulk, h: 1.25, color: 0xa81818, y: 0.42, z: 0.1 * bulk, wTop: 0.75 });
      put(J.spine, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 14), steel, 0.16 * bulk, 0.42, 0.075).rotation.x = Math.PI / 2;
      put(J.spine, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 14), steel, -0.16 * bulk, 0.42, 0.075).rotation.x = Math.PI / 2;
      void redM;
      // Mjolnir
      const hammer = new THREE.Group();
      put(hammer, new THREE.CylinderGeometry(0.018, 0.02, 0.36, 10), leather, 0, -0.06, 0);
      put(hammer, new THREE.BoxGeometry(0.13, 0.11, 0.2), mat(0x8c929c, 0.3, 0.95), 0, -0.27, 0).geometry.translate(0, 0, 0);
      put(hammer, new THREE.BoxGeometry(0.15, 0.03, 0.22), mat(0x6e747e, 0.35, 0.9), 0, -0.2, 0);
      put(hammer, new THREE.BoxGeometry(0.15, 0.03, 0.22), mat(0x6e747e, 0.35, 0.9), 0, -0.34, 0);
      put(hammer, new THREE.TorusGeometry(0.014, 0.004, 6, 12), leather, 0, 0.12, 0);
      hammer.userData.head = new THREE.Vector3(0, -0.27, 0);
      this.props.hammer = hammer;
      handR.add(hammer); hammer.position.set(0, -0.07, 0);
      hammer.scale.setScalar(0.72);       // Mjolnir is a compact head on a short haft
      hammer.rotation.x = HAMMER_REST;    // head swung forward, not dangling at the knee
      this.arcs = new Arcs(hammer, 6, 0x9fd8ff, 0.32);
      this.arcs.lines.forEach((l) => l.position.set(0, -0.27, 0));
    } else if (id === 'widow') {
      const blk = mat(0x1a1b20, 0.5, 0.2), strap = mat(0x2c2d32, 0.6);
      put(J.hips, new THREE.CylinderGeometry(0.15 * bulk, 0.152 * bulk, 0.06, 22), strap, 0, 0.05, 0).scale.z = 0.72;
      for (const s of [-1, 1]) {
        const k = s < 0 ? 'left' : 'right';
        put(A[k].wrist, new THREE.CylinderGeometry(0.036, 0.042, 0.1, 12), blk, 0, -0.07, 0);
        const g = put(A[k].wrist, new THREE.BoxGeometry(0.014, 0.012, 0.05), glowMat(0x58b8ff, 2.5), 0, -0.07, -0.04); g.rotation.x = 0.1;
        put(this.legs[k].hip, new THREE.BoxGeometry(0.05, 0.12, 0.07), strap, s * 0.08, -0.22, 0.0);
        put(this.legs[k].hip, new THREE.BoxGeometry(0.035, 0.1, 0.05), blk, s * 0.1, -0.22, 0.0);
      }
      put(J.spine, new THREE.BoxGeometry(0.34 * bulk, 0.02, 0.26 * bulk), strap, 0, 0.2, 0).scale.set(1, 1, 0.85);
      // two pistols (one per hand, stowed on the hip until drawn)
      this.props.pistols = [];
      for (const s of [-1, 1]) {
        const p = new THREE.Group();
        put(p, new THREE.BoxGeometry(0.03, 0.05, 0.16), mat(0x24262a, 0.4, 0.8), 0, 0, -0.06);
        put(p, new THREE.BoxGeometry(0.028, 0.09, 0.03), mat(0x1a1b1e, 0.6, 0.3), 0, -0.05, 0.0).rotation.x = 0.2;
        p.position.set(0, -0.06, -0.01); p.rotation.x = -Math.PI / 2 + 0.2;
        (s < 0 ? handL : handR).add(p);
        this.props.pistols.push(p);
      }
      this.arcs = new Arcs(A.right.wrist, 3, 0x7fc8ff, 0.3);
    } else if (id === 'hawk') {
      const blk = mat(0x1a1a20, 0.55, 0.2), purple = mat(0x6a3aa0, 0.5, 0.2), strap = mat(0x2c2c34, 0.65);
      put(J.spine, superEllipsoid(0.17 * bulk, 0.2, 0.12 * bulk, 0.6, 0.7, 18, 12), mat(0x2c2b34, 0.7), 0, 0.22, front * 0.1);
      put(J.spine, new THREE.BoxGeometry(0.03, 0.34, 0.008), purple, -0.06, 0.24, front - 0.012);
      put(J.hips, new THREE.CylinderGeometry(0.15 * bulk, 0.152 * bulk, 0.05, 22), strap, 0, 0.05, 0).scale.z = 0.72;
      for (const k of ['left', 'right']) {
        put(A[k].elbow, new THREE.CylinderGeometry(0.044, 0.04, 0.16, 12), blk, 0, -0.12, 0);
        put(A[k].wrist, new THREE.CylinderGeometry(0.036, 0.04, 0.09, 12), purple, 0, -0.06, 0);
      }
      // quiver with fletched arrows (back)
      const q = new THREE.Group();
      put(q, new THREE.CylinderGeometry(0.05, 0.045, 0.5, 12), mat(0x3a2a1c, 0.8), 0, 0, 0);
      for (let i = 0; i < 5; i++) {
        const a = i * 1.26, r = 0.02;
        put(q, new THREE.CylinderGeometry(0.004, 0.004, 0.14, 5), mat(0xb0b0b8, 0.4, 0.8), Math.cos(a) * r, 0.31 + (i % 2) * 0.02, Math.sin(a) * r);
        put(q, new THREE.CylinderGeometry(0.012, 0.012, 0.05, 5), i % 2 ? purple : mat(0xd8d8d8, 0.8), Math.cos(a) * r, 0.27 + (i % 2) * 0.02, Math.sin(a) * r);
      }
      q.position.set(0.08, 0.22, 0.12 * bulk); q.rotation.z = -0.25; q.rotation.x = 0.1;
      J.spine.add(q);
      // the bow (left hand): recurve limbs + string + a nocked arrow
      const bow = new THREE.Group();
      const limb = taperedTube([new THREE.Vector3(0, 0.46, 0.12), new THREE.Vector3(0, 0.26, -0.02), new THREE.Vector3(0, 0, -0.06), new THREE.Vector3(0, -0.26, -0.02), new THREE.Vector3(0, -0.46, 0.12)], 24, 0.018, 0.009, 6);
      put(bow, limb, mat(0x2a2a30, 0.35, 0.8));
      put(bow, new THREE.BoxGeometry(0.03, 0.14, 0.04), purple, 0, 0, -0.06);
      const sg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.46, 0.12), new THREE.Vector3(0, 0, 0.12), new THREE.Vector3(0, -0.46, 0.12)]);
      const string = new THREE.Line(sg, new THREE.LineBasicMaterial({ color: 0xcfcfcf }));
      bow.add(string);
      bow.userData.string = string;
      const arrow = new THREE.Group();
      put(arrow, new THREE.CylinderGeometry(0.006, 0.006, 0.7, 6), mat(0xb0b0b8, 0.3, 0.8), 0, 0, 0).rotation.x = Math.PI / 2;
      put(arrow, new THREE.ConeGeometry(0.014, 0.05, 6), mat(0xd04a30, 0.4, 0.5), 0, 0, -0.37).rotation.x = -Math.PI / 2;
      put(arrow, new THREE.BoxGeometry(0.03, 0.002, 0.07), purple, 0, 0, 0.3);
      arrow.position.set(0, 0, 0.0);
      bow.add(arrow);
      this.props.bow = bow; this.props.arrow = arrow;
      handL.add(bow); bow.position.set(0, -0.06, -0.02); bow.rotation.set(0, 0, 0);
      arrow.visible = false;
    } else if (id === 'loki') {
      const gold = mat(0xc7a247, 0.28, 0.95), green = mat(0x14764d, 0.55, 0.15), dg = mat(0x0c3f2c, 0.6), blk = mat(0x14120f, 0.5, 0.3);
      // cuirass, collar, bracers, boots, belt
      put(J.spine, superEllipsoid(0.15 * bulk, 0.2, 0.108 * bulk, 0.55, 0.7, 18, 12), gold, 0, 0.23, front * 0.1);
      put(J.spine, new THREE.BoxGeometry(0.05, 0.3, 0.008), dg, 0, 0.24, front - 0.012);
      for (let i = 0; i < 3; i++) put(J.spine, new THREE.TorusGeometry(0.06 - i * 0.012, 0.005, 6, 20, Math.PI), gold, 0, 0.36 - i * 0.07, front - 0.008).rotation.z = Math.PI;
      put(J.spine, new THREE.TorusGeometry(0.1, 0.02, 8, 24), gold, 0, 0.44, 0).rotation.x = Math.PI / 2;
      for (const k of ['left', 'right']) {
        put(A[k].elbow, new THREE.CylinderGeometry(0.044, 0.04, 0.2, 12), gold, 0, -0.13, 0);
        const l = this.legs[k];
        put(l.knee, new THREE.CylinderGeometry(0.05, 0.044, 0.34, 12), blk, 0, -0.2, 0);
        put(l.knee, new THREE.CylinderGeometry(0.052, 0.052, 0.06, 12), gold, 0, -0.38, 0);
      }
      put(J.hips, new THREE.CylinderGeometry(0.135, 0.14, 0.05, 20), gold, 0, 0.06, 0).scale.z = 0.72;
      // long cape (green, heavy) + fur-like collar block
      this.cape = new Cape(J.spine, { w: 0.62, h: 1.45, color: 0x0f4a33, y: 0.44, z: 0.09, wTop: 0.7 });
      // the helm: gold crown with two long swept-back horns
      put(J.head, superEllipsoid(0.099, 0.075, 0.113, 0.8, 0.85, 22, 14), gold, 0, 0.175, 0.01);
      put(J.head, new THREE.TorusGeometry(0.1, 0.012, 8, 28), gold, 0, 0.145, 0.012).rotation.x = Math.PI / 2;
      for (const s of [-1, 1]) {
        const horn = taperedTube([new THREE.Vector3(s * 0.085, 0.19, 0.01), new THREE.Vector3(s * 0.14, 0.27, 0.0), new THREE.Vector3(s * 0.17, 0.4, -0.02), new THREE.Vector3(s * 0.12, 0.54, -0.07), new THREE.Vector3(s * 0.05, 0.6, -0.13)], 28, 0.016, 0.0035, 8);
        put(J.head, horn, gold);
        put(J.head, superEllipsoid(0.012, 0.05, 0.016, 0.7, 0.7, 8, 6), gold, s * 0.092, 0.12, -0.03);
      }
      put(J.head, new THREE.BoxGeometry(0.014, 0.1, 0.01), gold, 0, 0.2, -0.108);
      // the scepter (right hand)
      const sc = new THREE.Group();
      put(sc, new THREE.CylinderGeometry(0.012, 0.012, 1.55, 10), gold, 0, 0.35, 0);
      put(sc, new THREE.CylinderGeometry(0.02, 0.012, 0.08, 10), gold, 0, 1.12, 0);
      for (let i = 0; i < 4; i++) { const b = put(sc, taperedTube([new THREE.Vector3(0, 1.1, 0), new THREE.Vector3(Math.cos(i * 1.57) * 0.05, 1.18, Math.sin(i * 1.57) * 0.05), new THREE.Vector3(Math.cos(i * 1.57) * 0.03, 1.27, Math.sin(i * 1.57) * 0.03)], 8, 0.008, 0.003, 5), gold); b.castShadow = false; }
      const gem = put(sc, new THREE.IcosahedronGeometry(0.036, 2), glowMat(0x4aa8ff, 4), 0, 1.2, 0);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: softTexture(), color: 0x58b4ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.setScalar(0.5); halo.position.set(0, 1.2, 0); sc.add(halo);
      sc.userData.gem = gem; sc.userData.halo = halo; sc.userData.tip = new THREE.Vector3(0, 1.2, 0);
      this.props.scepter = sc;
      handR.add(sc); sc.position.set(0, -0.06, 0); sc.rotation.set(0, 0, 0);
      this.arcs = new Arcs(sc, 4, 0x58b4ff, 0.35);
      this.arcs.lines.forEach((l) => l.position.set(0, 1.2, 0));
    } else if (id === 'spider') {
      // red / blue suit printed with a web, full mask with big white lenses, spider on the chest, web shooters
      const web = webTexture();
      this.mats.top.map = web; this.mats.pants.map = web; this.mats.top.needsUpdate = true; this.mats.pants.needsUpdate = true;
      const red = this.mats.top, blk = mat(0x0c0c10, 0.5, 0.1), grey = mat(0x8a909a, 0.35, 0.8);
      const hood = new THREE.MeshStandardMaterial({ color: 0xc41d25, roughness: 0.7, map: web });
      const lens = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, emissive: 0xdfe6ee, emissiveIntensity: 0.55, roughness: 0.25 });
      put(J.head, superEllipsoid(0.1, 0.128, 0.118, 0.9, 0.9, 26, 18), hood, 0, 0.1, 0.005);
      put(J.neck, new THREE.CylinderGeometry(0.052, 0.058, 0.11, 14), red, 0, 0.03, 0);
      const rim = superEllipsoid(0.046, 0.03, 0.01, 0.7, 0.7, 14, 8), eye = superEllipsoid(0.04, 0.025, 0.012, 0.7, 0.7, 14, 8);
      for (const s of [-1, 1]) {
        put(J.head, rim, blk, s * 0.047, 0.114, -0.1, 0, s * 0.3, s * 0.34);
        put(J.head, eye, lens, s * 0.047, 0.114, -0.105, 0, s * 0.3, s * 0.34);
      }
      // gloves, wrist cuffs and shooters
      const palm = superEllipsoid(0.027, 0.058, 0.047, 0.55, 0.55, 10, 8), fing = superEllipsoid(0.016, 0.044, 0.042, 0.6, 0.6, 8, 6);
      const cuff = new THREE.CylinderGeometry(0.036, 0.042, 0.09, 12), shooter = new THREE.BoxGeometry(0.03, 0.05, 0.02);
      for (const k of ['left', 'right']) {
        put(A[k].hand, palm, red, 0, -0.045, 0);
        put(A[k].hand.userData.fingers, fing, red, 0, -0.03, 0);
        put(A[k].wrist, cuff, red, 0, -0.04, 0);
        put(A[k].wrist, shooter, grey, 0, -0.05, -0.04);
      }
      // chest + back spider
      const abd = superEllipsoid(0.013, 0.03, 0.006, 0.6, 0.6, 10, 8), hd = superEllipsoid(0.009, 0.012, 0.006, 0.7, 0.7, 8, 6), leg = new THREE.BoxGeometry(0.07, 0.0055, 0.004);
      const emblem = (z, sc) => {
        const g = new THREE.Group();
        put(g, abd, blk, 0, -0.012, 0); put(g, hd, blk, 0, 0.026, 0);
        for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
          const l = put(g, leg, blk, s * 0.04, 0.02 - i * 0.017, 0); l.rotation.z = s * (0.55 - i * 0.3);
        }
        g.position.set(0, 0.27, z); g.scale.setScalar(sc);
        J.spine.add(g); return g;
      };
      emblem(front - 0.004, 1);
      emblem(0.122 * bulk + 0.006, 1.6).rotation.y = Math.PI;
    } else if (id === 'banner') {
      // no extras: the scientist before the change
    }
  }

  mountShield() {
    const s = this.props.shield;
    if (!s) return;
    s.removeFromParent();
    this.arms.left.elbow.add(s);
    s.position.set(0.0, -0.14, -0.09);
    s.rotation.set(-Math.PI / 2, 0, 0);
    s.scale.setScalar(1);
    this.shieldMounted = true;
  }
  // shield leaves the arm (thrown): the caller puts it in the scene
  releaseShield(scene) {
    const s = this.props.shield;
    s.getWorldPosition(this._sp = this._sp || new THREE.Vector3());
    s.removeFromParent();
    scene.add(s);
    s.position.copy(this._sp);
    this.shieldMounted = false;
    return s;
  }
  shieldBack() { if (this.props.shield && !this.shieldMounted) this.mountShield(); }

  // world position of the active weapon's business end (muzzle / head / tip)
  weaponPoint(out = new THREE.Vector3(), which = 0) {
    const p = this.props;
    if (this.id === 'loki') return p.scepter.localToWorld(out.copy(p.scepter.userData.tip));
    if (this.id === 'thor') return p.hammer.localToWorld(out.copy(p.hammer.userData.head));
    if (this.id === 'widow') return p.pistols[which % 2].localToWorld(out.set(0, 0, -0.2));
    if (this.id === 'hawk') return this.arms.left.hand.getWorldPosition(out);
    return this.arms.right.hand.getWorldPosition(out);
  }

  // ---------------------------------------------------------------- poses
  _targetPose(dt) {
    const P = super._targetPose(dt);
    const st = this.pose || this.state, a = this.act, t = this.t, id = this.id;
    const moving = this.speed > 0.4;
    const L = P.arms.left, R = P.arms.right, LL = P.legs.left, RL = P.legs.right;
    const base = (s, lead) => { // squared-up fighting stance
      P.hipY = -0.08; P.hips = [0.12, lead * 0.35, 0]; P.spine = [0.12, -lead * 0.2, 0];
      LL.hip = [-0.5, 0, 0.12]; LL.knee = [0.8, 0, 0]; LL.ankle = [-0.25, 0, 0];
      RL.hip = [0.25, 0, -0.14]; RL.knee = [0.45, 0, 0]; RL.ankle = [0.1, 0, 0];
      void s;
    };
    const ease = (x) => x * x * (3 - 2 * x);
    switch (st) {
      case 'ready':
        if (!moving) { base(0, 1); L.sh = [-0.9, 0.2, 0.3]; L.el = [-1.4, 0, 0]; R.sh = [-1.0, -0.1, -0.2]; R.el = [-1.5, 0, 0]; }
        break;
      case 'block': // cap: shield forward at chest height, crouched
        base(0, 1); P.hipY = -0.14; L.sh = [-1.35, 0.1, 0.1]; L.el = [-1.6, 0, 0]; R.sh = [-0.6, 0, -0.3]; R.el = [-1.8, 0, 0];
        P.spine[0] += 0.12; break;
      case 'throw': { // cap: wind back then whip the shield off the arm
        const w = a < 0.4 ? ease(a / 0.4) : 1 - ease((a - 0.4) / 0.6) * 1.6;
        base(0, 1); L.sh = [-0.5 + w * 1.7, 0, 0.3]; L.el = [-0.9, 0, 0];
        P.spine = [0.1, -0.6 * w + 0.7 * (1 - w), 0]; P.chest = [0, -0.5 * w + 0.6 * (1 - w), 0];
        R.sh = [-1.0, 0, -0.4]; R.el = [-1.2, 0, 0];
        break;
      }
      case 'bash': // cap: shield punch
        base(0, 1); L.sh = [-0.8 - ease(Math.min(1, a * 2)) * 0.9, 0, 0.1]; L.el = [-0.5 - (1 - Math.min(1, a * 2)) * 1.0, 0, 0];
        P.spine[0] += ease(Math.min(1, a * 2)) * 0.25; break;
      case 'swing': { // thor: big diagonal hammer swing
        const w = a < 0.35 ? ease(a / 0.35) : 1 - ease(Math.min(1, (a - 0.35) / 0.4));
        base(0, 1); R.sh = [-2.3 * w - 0.35 * (1 - w), -0.5 * w, -0.2]; R.el = [-0.5 - 0.7 * (1 - w), 0, 0];
        P.spine = [0.05 + 0.3 * (1 - w), 0.6 * w - 0.4 * (1 - w), 0]; P.chest = [0, 0.5 * w - 0.5 * (1 - w), 0];
        L.sh = [-0.8, 0.5, 0.35]; L.el = [-1.2, 0, 0];
        break;
      }
      case 'slam': { // thor: overhead raise then crush down
        const up = ease(Math.min(1, a / 0.5)), down = a > 0.5 ? ease((a - 0.5) / 0.3) : 0;
        base(0, 0); R.sh = [-3.0 * up * (1 - down) - 0.2 * down, 0, -0.15]; R.el = [-0.3, 0, 0];
        L.sh = [-2.8 * up * (1 - down), 0, 0.15]; L.el = [-0.3, 0, 0];
        P.spine = [-0.3 * up + 0.55 * down, 0, 0]; P.hipY = -0.1 - 0.22 * down;
        LL.hip = [-0.9 * down - 0.2, 0, 0.2]; RL.hip = [-0.9 * down - 0.2, 0, -0.2]; LL.knee = [1.0 * down + 0.3, 0, 0]; RL.knee = [1.0 * down + 0.3, 0, 0];
        break;
      }
      case 'call': // thor: arm to the sky, hammer up
        base(0, 0); R.sh = [-3.05, 0, -0.1]; R.el = [-0.2, 0, 0]; L.sh = [-0.3, 0, 0.5]; L.el = [-0.4, 0, 0]; P.spine = [-0.15, 0, 0]; P.head = [-0.35, 0, 0]; break;
      case 'aim2': // widow: two pistols, forward arms, low stance
        base(0, 1); R.sh = [-1.5, -0.12, -0.12]; R.el = [-0.15, 0, 0]; L.sh = [-1.5, 0.12, 0.12]; L.el = [-0.15, 0, 0]; P.hipY = -0.16;
        LL.hip = [-0.7, 0, 0.1]; LL.knee = [1.1, 0, 0]; if (this.aimPitch) { P.chest[0] -= this.aimPitch * 0.5; P.neck[0] -= this.aimPitch * 0.4; }
        break;
      case 'shock': // widow: wrist strike lunge
        base(0, 1); R.sh = [-1.2 - a * 0.6, 0, -0.1]; R.el = [-0.5, 0, 0]; L.sh = [-0.4, 0.3, 0.4]; L.el = [-1.6, 0, 0]; P.spine[0] += a * 0.4; break;
      case 'dodge': // roll-ish duck
        P.hipY = -0.45; P.hips = [0.9, 0, 0]; P.spine = [0.7, 0, 0]; LL.hip = [-1.5, 0, 0.1]; LL.knee = [2.2, 0, 0]; RL.hip = [-1.5, 0, -0.1]; RL.knee = [2.2, 0, 0];
        L.sh = [-1.8, 0.4, 0.4]; R.sh = [-1.8, -0.4, -0.4]; L.el = [-1.4, 0, 0]; R.el = [-1.4, 0, 0]; break;
      case 'draw': { // hawk: bow drawn
        const d = ease(Math.min(1, a / 0.7));
        base(0, 1); P.hipY = -0.05; L.sh = [-1.55, 0.05, 0.1]; L.el = [-0.05, 0, 0]; R.sh = [-1.25 + 0.3 * d, -0.75 * d, -0.2 - 0.3 * d]; R.el = [-0.4 - 1.5 * (1 - d) * 0 - 1.7 * d, 0, 0];
        P.chest[1] = -0.2; P.head = [0, 0.15, 0]; if (this.aimPitch) { P.chest[0] -= this.aimPitch * 0.5; P.neck[0] -= this.aimPitch * 0.4; }
        break;
      }
      case 'snipe': // hawk: kneeling draw
        P.hipY = -0.42; LL.hip = [-1.4, 0, 0.05]; LL.knee = [1.5, 0, 0]; RL.hip = [-0.1, 0, -0.05]; RL.knee = [1.6, 0, 0]; RL.ankle = [0.6, 0, 0];
        L.sh = [-1.5, 0, 0.1]; L.el = [-0.05, 0, 0]; R.sh = [-1.0, -0.7, -0.5]; R.el = [-1.9, 0, 0]; P.spine = [0.1, 0, 0]; break;
      case 'cast': { // loki: staff thrust forward, off hand wide
        const k = ease(Math.min(1, a * 2));
        base(0, 1); R.sh = [-1.0 - k * 0.7, -0.1, -0.2]; R.el = [-0.9 + k * 0.7, 0, 0]; L.sh = [-0.6, 0.5, 0.9]; L.el = [-0.7, 0, 0]; P.spine[0] += k * 0.12;
        break;
      }
      case 'taunt': // loki: open arms
        L.sh = [-0.5, 0, 1.0]; R.sh = [-0.9, 0, -0.6]; L.el = [-0.4, 0, 0]; R.el = [-0.6, 0, 0]; P.head = [-0.08, 0.2, 0.1]; P.chest[2] = 0.05; break;
      case 'hit': P.spine[0] -= 0.35; P.neck[0] -= 0.3; P.hips[0] -= 0.1; break;
      case 'stagger': P.spine = [0.4, 0.15, 0.1]; P.neck = [0.3, 0, 0]; R.sh = [-0.6, 0.4, -0.5]; L.sh = [-0.3, 0, 0.8]; P.hipY = -0.12; LL.knee = [0.6, 0, 0]; break;
      case 'down': // loki / anyone on the ground, propped
        P.hipY = -0.46; LL.hip = [-1.5, 0, 0.1]; LL.knee = [1.6, 0, 0]; RL.hip = [-0.3, 0, -0.2]; RL.knee = [1.2, 0, 0]; P.spine = [0.3, 0, 0]; L.sh = [0.3, 0, 0.5]; R.sh = [0.2, 0, -0.5]; break;
      case 'brace': P.hipY = -0.12; P.spine = [0.25, 0, 0]; L.sh = [-1.9, 0.3, 0.4]; R.sh = [-1.9, -0.3, -0.4]; L.el = [-1.2, 0, 0]; R.el = [-1.2, 0, 0]; LL.knee = [0.5, 0, 0]; RL.knee = [0.5, 0, 0]; break;
      case 'fly': // free roam flight (the root pitches forward): fist and hammer ahead, legs trailing
        P.hipY = 0; P.hips = [0, 0, 0]; P.spine = [0.05, 0, 0]; R.sh = [-3.0, 0, -0.08]; R.el = [-0.1, 0, 0]; L.sh = [-0.5, 0.2, 0.3]; L.el = [-0.5, 0, 0];
        LL.hip = [0.5, 0, 0.05]; RL.hip = [0.35, 0, -0.05]; LL.knee = [0.35, 0, 0]; RL.knee = [0.15, 0, 0]; P.head = [0.5, 0, 0]; break;
      case 'webswing': { // spider: hanging from the web hand, knees tucked, off arm trailing
        const sw = Math.sin(this.t * 3) * 0.08;
        P.hipY = 0; P.hips = [0.15, 0, 0]; P.spine = [0.18, 0, 0]; P.head = [-0.2, 0, 0];
        R.sh = [-3.0, 0, -0.18]; R.el = [-0.08, 0, 0]; L.sh = [-0.9, 0.35, 0.55 + sw]; L.el = [-0.9, 0, 0];
        LL.hip = [-1.05, 0, 0.18]; LL.knee = [1.5, 0, 0]; LL.ankle = [0.4, 0, 0]; RL.hip = [0.35, 0, -0.12]; RL.knee = [0.9, 0, 0]; RL.ankle = [0.2, 0, 0];
        break;
      }
      case 'leap': // spider: spread-eagle in the air
        P.hipY = 0; P.hips = [0.1, 0, 0]; P.spine = [0.12, 0, 0]; P.head = [-0.15, 0, 0];
        R.sh = [-2.3, 0, -0.95]; R.el = [-0.2, 0, 0]; L.sh = [-2.0, 0, 0.95]; L.el = [-0.25, 0, 0];
        LL.hip = [-0.95, 0, 0.42]; LL.knee = [0.9, 0, 0]; RL.hip = [-0.35, 0, -0.45]; RL.knee = [0.5, 0, 0]; break;
      case 'climb': { // spider: cling to the wall (the body is upright, facing it), hands and feet alternating
        const c = Math.sin(this.t * 7.5), d = Math.cos(this.t * 7.5);
        P.hipY = -0.1; P.hips = [0.1, 0, 0]; P.spine = [-0.1, 0, 0]; P.head = [-0.5, 0, 0];
        R.sh = [-2.75 + c * 0.35, 0, -0.5]; R.el = [-0.6 - d * 0.2, 0, 0]; L.sh = [-2.75 - c * 0.35, 0, 0.5]; L.el = [-0.6 + d * 0.2, 0, 0];
        LL.hip = [-1.15 - d * 0.3, 0, 0.5]; LL.knee = [1.6 + d * 0.3, 0, 0]; RL.hip = [-1.15 + d * 0.3, 0, -0.5]; RL.knee = [1.6 - d * 0.3, 0, 0];
        break;
      }
      case 'perch': { // spider: hunched crouch, fingertips on the ledge, head up
        const br = Math.sin(this.t * 1.7) * 0.03;
        P.hipY = -0.5; P.hips = [0.75 + br, 0, 0]; P.spine = [0.5, 0, 0]; P.chest = [0.1, 0, 0]; P.head = [-0.95, 0, 0];
        LL.hip = [-1.65, 0, 0.34]; LL.knee = [2.4, 0, 0]; LL.ankle = [-0.7, 0, 0]; RL.hip = [-1.65, 0, -0.34]; RL.knee = [2.4, 0, 0]; RL.ankle = [-0.7, 0, 0];
        L.sh = [-0.95, 0, 0.5]; L.el = [-0.25, 0, 0]; R.sh = [-0.95, 0, -0.5]; R.el = [-0.25, 0, 0];
        break;
      }
      case 'webshot': { // spider: arm snaps out, palm up, other hand braced
        const k = ease(Math.min(1, a * 3));
        base(0, 1); P.hipY = -0.14; R.sh = [-1.5 - 0.15 * k, -0.1, -0.12]; R.el = [-0.1, 0, 0]; R.wr = [0.5, 0, 0]; L.sh = [-0.7, 0.4, 0.7]; L.el = [-0.8, 0, 0];
        P.spine[0] += 0.2 * k; P.head = [-0.2, 0, 0];
        break;
      }
      case 'kick': { // spider: windup, spinning kick (the body spins in update), land crouched
        const w = a < 0.3 ? ease(a / 0.3) : a < 0.75 ? 1 : 1 - ease((a - 0.75) / 0.25);
        P.hipY = -0.12 - 0.1 * (1 - w); P.hips = [0.1, 0, 0]; P.spine = [0.05, 0, 0];
        R.sh = [-0.4, 0, -1.25]; R.el = [-0.3, 0, 0]; L.sh = [-0.7, 0, 1.2]; L.el = [-0.4, 0, 0];
        LL.hip = [-0.4, 0, 0.15]; LL.knee = [0.6, 0, 0]; RL.hip = [-1.5 * w - 0.3 * (1 - w), 0, -0.35 * w]; RL.knee = [0.15 + 0.5 * (1 - w), 0, 0]; RL.ankle = [0.4, 0, 0];
        break;
      }
      case 'flip': // spider: tucked ball for the acrobatic dodge (the body somersaults in update)
        P.hipY = -0.2; P.hips = [0.3, 0, 0]; P.spine = [0.5, 0, 0]; P.head = [0.2, 0, 0];
        LL.hip = [-1.9, 0, 0.1]; LL.knee = [2.4, 0, 0]; RL.hip = [-1.9, 0, -0.1]; RL.knee = [2.4, 0, 0];
        L.sh = [-1.6, 0, 0.2]; R.sh = [-1.6, 0, -0.2]; L.el = [-1.5, 0, 0]; R.el = [-1.5, 0, 0]; break;
      case 'land': // spider: absorb a landing
        P.hipY = -0.4; P.hips = [0.6, 0, 0]; P.spine = [0.45, 0, 0]; LL.hip = [-1.4, 0, 0.3]; LL.knee = [2.0, 0, 0]; RL.hip = [-1.4, 0, -0.3]; RL.knee = [2.0, 0, 0];
        L.sh = [-0.7, 0, 0.6]; R.sh = [-0.7, 0, -0.6]; L.el = [-0.3, 0, 0]; R.el = [-0.3, 0, 0]; break;
      case 'stand': // formation: hero pose held
        break;
      default: break;
    }
    // heavy hands: hero locomotion keeps weapon arm steady
    if (moving && id === 'hawk' && !['draw', 'snipe'].includes(st)) { R.sh = [-0.6, 0, -0.1]; R.el = [-1.1, 0, 0]; }
    return P;
  }

  update(dt) {
    super.update(dt);
    if (this.cape) {
      const air = this.airborne ? 1 : 0;
      this.cape.update(dt, this.speed * (this.airborne ? 1.2 : 1), air);
    }
    const p = this.props;
    if (this.id === 'thor') {
      const call = this.state === 'call' || this.state === 'slam' || this.charge;
      this.glowT += (Math.max(call ? 1 : 0.12, (this.state === 'swing' && this.act > 0.3) ? 0.7 : 0.12) - this.glowT) * Math.min(1, dt * 8);
      this.arcs?.update(dt, this.glowT * (this.sparkMul ?? 1));
      // the hammer head follows the swing: handle along the forearm when raised
      const raised = this.state === 'swing' || this.state === 'slam' || this.state === 'call';
      p.hammer.rotation.x += ((raised ? -1.4 : HAMMER_REST) - p.hammer.rotation.x) * Math.min(1, dt * 10);
    } else if (this.id === 'loki') {
      const casting = this.state === 'cast';
      this.glowT += ((casting ? 1 : 0.25) - this.glowT) * Math.min(1, dt * 8);
      p.scepter.userData.gem.material.emissiveIntensity = 3 + this.glowT * 3 + Math.sin(this.t * 6) * 0.6;
      p.scepter.userData.halo.material.opacity = 0.35 + this.glowT * 0.4;
      this.arcs?.update(dt, casting ? 0.8 : 0);
      p.scepter.rotation.x += ((this.state === 'cast' ? -1.2 : -0.3) - p.scepter.rotation.x) * Math.min(1, dt * 8);
    } else if (this.id === 'widow') {
      const aim = this.state === 'aim2';
      for (const g of p.pistols) { g.rotation.x += ((aim || this.state === 'shock' ? -Math.PI / 2 + 0.35 : -Math.PI / 2 + 0.2) - g.rotation.x) * Math.min(1, dt * 8); g.visible = aim || this.holdGuns; }
      this.arcs?.update(dt, this.state === 'shock' ? 1 : 0);
    } else if (this.id === 'hawk') {
      const draw = this.state === 'draw' || this.state === 'snipe';
      p.arrow.visible = draw;
      const k = draw ? Math.min(1, this.act / 0.7) : 0;
      const g = p.bow.userData.string.geometry.attributes.position;
      g.setZ(1, 0.12 + k * 0.45); g.needsUpdate = true;
      p.arrow.position.z = 0.0 + k * 0.45;
    } else if (this.id === 'spider') {
      // somersault (flip) around the waist and the spin of the kick, both set by the AI as radians
      const J = this.j, f = this.flipA || 0, sp = this.spinA || 0;
      J.body.rotation.y = sp; J.body.rotation.x = -f;
      J.body.position.set(0, f ? 0.9 * (1 - Math.cos(f)) : 0, f ? -0.9 * Math.sin(f) : 0);
    } else if (this.id === 'cap') {
      // shield swings flat to the front when blocking
      const s = p.shield;
      if (this.shieldMounted) {
        const blk = this.state === 'block';
        s.rotation.x += ((blk ? -Math.PI / 2 - 0.15 : -Math.PI / 2 + 0.4) - s.rotation.x) * Math.min(1, dt * 10);
      }
    }
  }
}

export function makeHero(id, opts) { return new Hero(id, opts); }
void lathe;

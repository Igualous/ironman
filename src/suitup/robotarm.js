import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Industrial robot arm for the suit-up bay.
//
//   root (mount: floor pedestal, or hanging from a ceiling trolley)
//    └ turret  (yaw)
//       └ shoulder (pitch)  ── link 1 ──┐
//                                       elbow (pitch) ── link 2 ──┐
//                                                                 wrist (pitch)
//                                                                  └ roll ─ gripper / tool
//
// Analytic IK: the turret yaws toward the target, then a planar two-bone
// solve places the wrist and the wrist pitch lines the gripper up with the
// approach direction. The approach direction is always taken along the line
// from the shoulder to the tip, so it lies in the arm plane and the solve is
// exact (the carried part never drifts out of the fingers).
// Hydraulic pistons and cable runs are re-fitted between the links each frame.
// ---------------------------------------------------------------------------

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const Y = new THREE.Vector3(0, 1, 0);

let MATS = null;
export function armMaterials() {
  if (MATS) return MATS;
  MATS = {
    paint: new THREE.MeshPhysicalMaterial({ color: 0x6c7177, metalness: 0.6, roughness: 0.38, clearcoat: 0.4, clearcoatRoughness: 0.3 }),
    accent: new THREE.MeshPhysicalMaterial({ color: 0x9a6512, metalness: 0.45, roughness: 0.42, clearcoat: 0.3 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1b1e22, metalness: 0.7, roughness: 0.45 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x8a9098, metalness: 1, roughness: 0.3 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x0c0d0f, metalness: 0, roughness: 0.85 }),
    lens: new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a1a, emissiveIntensity: 3, roughness: 0.2 }),
  };
  return MATS;
}

function cyl(r0, r1, h, seg = 20, axis = 'y') {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
// rounded link: a capsule-ish box built from a box with chamfered caps
function link(len, w, d) {
  const g = mergeGeometries([
    box(w, len, d).translate(0, len / 2, 0),
    cyl(d * 0.55, d * 0.55, w * 1.02, 18, 'x'),
    cyl(d * 0.55, d * 0.55, w * 1.02, 18, 'x').translate(0, len, 0),
  ].map((x) => x.toNonIndexed()));
  return g;
}
const M = (geo, mat, parent, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
};

// A hydraulic ram between two points: barrel + polished rod.
class Piston {
  constructor(parent, r, mats) {
    this.parent = parent;
    this.barrel = M(cyl(r, r, 1, 14), mats.dark, parent);
    this.rod = M(cyl(r * 0.5, r * 0.5, 1, 10), mats.steel, parent);
    this.barrel.castShadow = this.rod.castShadow = false;
  }
  fit(aW, bW) {
    const A = this.parent.worldToLocal(_a.copy(aW)), B = this.parent.worldToLocal(_b.copy(bW));
    const len = A.distanceTo(B);
    const dir = _v.copy(B).sub(A).normalize();
    _q.setFromUnitVectors(Y, dir);
    const bl = len * 0.58;
    this.barrel.quaternion.copy(_q); this.barrel.scale.set(1, bl, 1);
    this.barrel.position.copy(A).addScaledVector(dir, bl / 2);
    const rl = len * 0.5;
    this.rod.quaternion.copy(_q); this.rod.scale.set(1, rl, 1);
    this.rod.position.copy(B).addScaledVector(dir, -rl / 2);
  }
}

// A sagging cable through three points (quadratic Bézier), tube rewritten in place.
class Cable {
  constructor(parent, r, mat, segs = 14, radial = 6) {
    this.parent = parent; this.segs = segs; this.radial = radial; this.r = r;
    const n = (segs + 1) * radial;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const idx = [];
    for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
      const a = i * radial + j, b = i * radial + ((j + 1) % radial), c = a + radial, d = b + radial;
      idx.push(a, c, b, b, c, d);
    }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    parent.add(this.mesh);
    this.p0 = new THREE.Vector3(); this.p1 = new THREE.Vector3(); this.p2 = new THREE.Vector3();
  }
  fit(aW, cW, bW, sag = 0.08) {
    const P = this.parent;
    const A = P.worldToLocal(this.p0.copy(aW)), B = P.worldToLocal(this.p2.copy(bW));
    const C = P.worldToLocal(this.p1.copy(cW));
    C.y -= sag;
    const pos = this.mesh.geometry.attributes.position, nor = this.mesh.geometry.attributes.normal;
    const pt = new THREE.Vector3(), tg = new THREE.Vector3(), nx = new THREE.Vector3(), ny = new THREE.Vector3(), o = new THREE.Vector3();
    for (let i = 0; i <= this.segs; i++) {
      const t = i / this.segs, u = 1 - t;
      pt.set(0, 0, 0).addScaledVector(A, u * u).addScaledVector(C, 2 * u * t).addScaledVector(B, t * t);
      tg.copy(C).sub(A).multiplyScalar(2 * u).addScaledVector(_w.copy(B).sub(C), 2 * t).normalize();
      nx.set(0, 1, 0).cross(tg); if (nx.lengthSq() < 1e-6) nx.set(1, 0, 0); nx.normalize();
      ny.copy(tg).cross(nx).normalize();
      for (let j = 0; j < this.radial; j++) {
        const a = (j / this.radial) * Math.PI * 2;
        o.copy(nx).multiplyScalar(Math.cos(a)).addScaledVector(ny, Math.sin(a));
        const k = i * this.radial + j;
        pos.setXYZ(k, pt.x + o.x * this.r, pt.y + o.y * this.r, pt.z + o.z * this.r);
        nor.setXYZ(k, o.x, o.y, o.z);
      }
    }
    pos.needsUpdate = true; nor.needsUpdate = true;
  }
}

export class RobotArm {
  // kind: 'gripper' carries parts; 'tool' (welder/scanner head) does lock checks
  constructor({ name, mount = 'floor', pedestal = 0.6, L1 = 1.0, L2 = 0.9, Lg = 0.26, w = 0.15, kind = 'gripper', accent = true } = {}) {
    const mats = armMaterials();
    this.name = name; this.mount = mount; this.kind = kind;
    this.L1 = L1; this.L2 = L2; this.Lg = Lg;
    this.root = new THREE.Group();
    this.root.name = `arm:${name}`;
    const body = accent ? mats.accent : mats.paint;

    // ---- base / mount ----
    if (mount === 'floor') {
      M(cyl(0.3, 0.34, 0.06, 28), mats.dark, this.root, 0, 0.03, 0);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        M(cyl(0.018, 0.018, 0.03, 8), mats.steel, this.root, Math.cos(a) * 0.28, 0.07, Math.sin(a) * 0.28);
      }
      M(cyl(0.19, 0.23, pedestal, 24), mats.paint, this.root, 0, pedestal / 2 + 0.06, 0);
      M(cyl(0.2, 0.2, 0.04, 24), mats.dark, this.root, 0, pedestal * 0.55, 0);
    } else {
      // ceiling trolley: carriage on the rail + drop column (root is flipped)
      M(box(0.5, 0.12, 0.34), mats.dark, this.root, 0, 0.0, 0);
      for (const s of [-1, 1]) M(cyl(0.06, 0.06, 0.05, 16, 'z'), mats.steel, this.root, s * 0.18, -0.07, 0);
      M(cyl(0.15, 0.17, pedestal, 20), mats.paint, this.root, 0, pedestal / 2 + 0.06, 0);
    }
    const baseY = (mount === 'floor' ? pedestal + 0.06 : pedestal + 0.06);

    // ---- turret (yaw) ----
    this.turret = new THREE.Group();
    this.turret.position.y = baseY;
    this.root.add(this.turret);
    M(cyl(0.21, 0.21, 0.08, 28), mats.dark, this.turret, 0, 0.04, 0);
    M(box(0.3, 0.2, 0.26), body, this.turret, 0, 0.18, 0);
    this.status = M(new THREE.SphereGeometry(0.028, 12, 8), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x39c6ff, emissiveIntensity: 3 }), this.turret, 0, 0.22, 0.14);
    this.status.castShadow = false;

    // ---- shoulder (pitch) + link 1 ----
    this.shoulder = new THREE.Group();
    this.shoulder.position.y = 0.24;
    this.turret.add(this.shoulder);
    M(cyl(0.13, 0.13, 0.3, 24, 'x'), mats.dark, this.shoulder);
    M(cyl(0.1, 0.1, 0.34, 20, 'x'), mats.steel, this.shoulder);
    M(link(L1, w, w * 0.9), body, this.shoulder);
    M(box(w * 0.5, L1 * 0.6, 0.02), mats.dark, this.shoulder, 0, L1 * 0.5, -w * 0.47);   // service panel

    // ---- elbow + link 2 ----
    this.elbow = new THREE.Group();
    this.elbow.position.y = L1;
    this.shoulder.add(this.elbow);
    M(cyl(0.095, 0.095, w * 1.5, 20, 'x'), mats.dark, this.elbow);
    M(link(L2, w * 0.78, w * 0.7), mats.paint, this.elbow);
    M(cyl(w * 0.42, w * 0.42, 0.04, 16), mats.dark, this.elbow, 0, L2 * 0.92, 0);

    // ---- wrist (pitch) + roll + end effector ----
    this.wrist = new THREE.Group();
    this.wrist.position.y = L2;
    this.elbow.add(this.wrist);
    M(cyl(0.065, 0.065, w * 1.0, 18, 'x'), mats.dark, this.wrist);
    this.roll = new THREE.Group();
    this.wrist.add(this.roll);
    M(cyl(0.07, 0.06, Lg * 0.34, 18), mats.steel, this.roll, 0, Lg * 0.17, 0);
    // sensor pod: camera + red status lens
    M(box(0.05, 0.045, 0.06), mats.dark, this.roll, 0.075, Lg * 0.2, 0);
    M(cyl(0.012, 0.012, 0.01, 10, 'z'), mats.lens, this.roll, 0.075, Lg * 0.2, -0.032);

    this.fingers = [];
    if (kind === 'gripper') {
      M(cyl(0.085, 0.085, 0.04, 20), body, this.roll, 0, Lg * 0.38, 0);
      for (let i = 0; i < 3; i++) {
        const yaw = (i / 3) * Math.PI * 2;
        const hub = new THREE.Group();
        hub.rotation.y = yaw;
        hub.position.y = Lg * 0.4;
        this.roll.add(hub);
        const f = new THREE.Group();
        f.position.z = 0.065;
        hub.add(f);
        M(box(0.034, Lg * 0.36, 0.022), mats.dark, f, 0, Lg * 0.18, 0);
        const tip = new THREE.Group();
        tip.position.y = Lg * 0.36;
        f.add(tip);
        M(box(0.03, Lg * 0.26, 0.02), mats.steel, tip, 0, Lg * 0.13, -0.006);
        M(box(0.032, 0.04, 0.008), mats.rubber, tip, 0, Lg * 0.2, -0.018);
        this.fingers.push({ f, tip });
      }
    } else {
      // tool head: welding torch + scanner emitter
      M(cyl(0.045, 0.02, Lg * 0.5, 14), mats.dark, this.roll, 0, Lg * 0.6, 0);
      M(cyl(0.008, 0.004, Lg * 0.18, 8), mats.steel, this.roll, 0, Lg * 0.92, 0);
      this.toolTip = new THREE.Object3D();
      this.toolTip.position.y = Lg;
      this.roll.add(this.toolTip);
    }
    // grip point (where a held part's surface sits)
    this.tip = new THREE.Object3D();
    this.tip.position.y = Lg;
    this.roll.add(this.tip);

    // ---- hydraulics and cable runs (fitted in turret space) ----
    this.pistons = [new Piston(this.turret, 0.032, mats), new Piston(this.turret, 0.026, mats)];
    this.anchors = {
      p0a: new THREE.Object3D(), p0b: new THREE.Object3D(), p1a: new THREE.Object3D(), p1b: new THREE.Object3D(),
      c0: new THREE.Object3D(), c1: new THREE.Object3D(), c2: new THREE.Object3D(),
    };
    this.anchors.p0a.position.set(0, 0.16, -0.2); this.turret.add(this.anchors.p0a);
    this.anchors.p0b.position.set(0, L1 * 0.55, -w * 0.5); this.shoulder.add(this.anchors.p0b);
    this.anchors.p1a.position.set(0, L1 * 0.72, w * 0.55); this.shoulder.add(this.anchors.p1a);
    this.anchors.p1b.position.set(0, L2 * 0.3, w * 0.45); this.elbow.add(this.anchors.p1b);
    this.anchors.c0.position.set(0.12, 0.1, 0.1); this.turret.add(this.anchors.c0);
    this.anchors.c1.position.set(w * 0.62, L1, 0); this.shoulder.add(this.anchors.c1);
    this.anchors.c2.position.set(w * 0.5, L2 * 0.9, 0); this.elbow.add(this.anchors.c2);
    this.cables = [new Cable(this.turret, 0.014, mats.rubber), new Cable(this.turret, 0.011, mats.rubber)];

    if (mount === 'ceiling') this.root.rotation.x = Math.PI;
    this.grip = 0;            // 0 open .. 1 closed
    this.light = 'idle';
    this.flash = 0;
    this.shoulderY = baseY + 0.24;
    this.angles = { yaw: 0, a1: 0, a2: 0, a3: 0, roll: 0 };
  }

  // world position of the shoulder pivot (IK origin)
  shoulderWorld(out = new THREE.Vector3()) {
    this.root.updateMatrixWorld();
    return out.set(0, this.shoulderY, 0).applyMatrix4(this.root.matrixWorld);
  }

  // Place the grip point at tipW, pointing along the shoulder->tip line.
  reach(tipW) {
    this.root.updateMatrixWorld();
    const inv = _m.copy(this.root.matrixWorld).invert();
    const T = _v.copy(tipW).applyMatrix4(inv);
    T.y -= this.shoulderY;
    const len = T.length() || 1e-4;
    const d = _w.copy(T).divideScalar(len);
    const W = _a.copy(T).addScaledVector(d, -this.Lg);   // wrist centre
    const yaw = Math.atan2(W.x, W.z);
    const h = Math.hypot(W.x, W.z), v = W.y;
    const { L1, L2 } = this;
    const dist = THREE.MathUtils.clamp(Math.hypot(h, v), Math.abs(L1 - L2) + 0.04, L1 + L2 - 0.002);
    const phi = Math.atan2(h, v);
    const A = Math.acos(THREE.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1));
    const B = Math.acos(THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1));
    const a1 = phi - A, a2 = Math.PI - B;
    // gripper direction in the arm plane
    const dz = d.x * Math.sin(yaw) + d.z * Math.cos(yaw);
    const thG = Math.atan2(dz, d.y);
    const a3 = thG - (a1 + a2);
    this.setAngles(yaw, a1, a2, a3);
  }

  setAngles(yaw, a1, a2, a3, roll = this.angles.roll) {
    // keep yaw continuous (no 2π flips mid-move)
    let y = yaw;
    const prev = this.angles.yaw;
    while (y - prev > Math.PI) y -= Math.PI * 2;
    while (y - prev < -Math.PI) y += Math.PI * 2;
    Object.assign(this.angles, { yaw: y, a1, a2, a3, roll });
    this.turret.rotation.y = y;
    this.shoulder.rotation.x = a1;
    this.elbow.rotation.x = a2;
    this.wrist.rotation.x = a3;
    this.roll.rotation.y = roll;
  }

  // folded transport pose
  park(k = 1) {
    const p = this.mount === 'floor' ? [0.25, 2.3, 0.9] : [0.35, 2.2, 0.8];
    this.setAngles(this.angles.yaw * (1 - k), p[0] * k + this.angles.a1 * (1 - k), p[1] * k + this.angles.a2 * (1 - k), p[2] * k + this.angles.a3 * (1 - k));
  }

  tipWorld(out = new THREE.Vector3()) { return this.tip.getWorldPosition(out); }

  update(dt, t) {
    // fingers: open spreads them, closed clamps in
    for (const F of this.fingers) {
      F.f.rotation.x = 0.55 - this.grip * 0.5;
      F.tip.rotation.x = -0.35 + this.grip * 0.55;
    }
    // status light
    const col = { idle: 0x39c6ff, move: 0xffa020, carry: 0x3dff7a, lock: 0xffffff, off: 0x0a0a0a }[this.light] || 0x39c6ff;
    this.flash = Math.max(0, this.flash - dt * 3);
    const mat = this.status.material;
    mat.emissive.setHex(this.flash > 0 ? 0xffffff : col);
    mat.emissiveIntensity = this.light === 'off' ? 0 : 2.5 + this.flash * 6 + (this.light === 'move' ? Math.sin(t * 12) * 1.2 : 0);
    // hydraulics + cables
    this.root.updateMatrixWorld(true);
    const A = this.anchors, wp = (o, v) => o.getWorldPosition(v);
    const a = wp(A.p0a, new THREE.Vector3()), b = wp(A.p0b, new THREE.Vector3());
    this.pistons[0].fit(a, b);
    wp(A.p1a, a); wp(A.p1b, b);
    this.pistons[1].fit(a, b);
    const c0 = wp(A.c0, new THREE.Vector3()), c1 = wp(A.c1, new THREE.Vector3()), c2 = wp(A.c2, new THREE.Vector3());
    const mid = c0.clone().lerp(c1, 0.5);
    this.cables[0].fit(c0, mid, c1, 0.12);
    this.cables[1].fit(c1, c1.clone().lerp(c2, 0.5), c2, 0.08);
  }
}

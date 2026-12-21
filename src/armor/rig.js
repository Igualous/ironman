import * as THREE from 'three';
import { poseHelmet } from './helmet.js';

// ---------------------------------------------------------------------------
// Mechanical rig helpers for the procedural armor.
//
//  articulate(parts)  coupled plates that move with — but less than — the
//                     joints they straddle, so bends compress instead of
//                     intersecting: neck segments share the head turn,
//                     clavicle/pauldron units lift with the arm, elbow and
//                     knee caps sit at half the joint angle, hip tassets ride
//                     the thigh, toe caps counter the ankle.
//  handPose(arm, name, k)  named finger/thumb poses for every hand.
//  Assembly            per-piece fly-in: each component leaves an offset,
//                     spins, travels to its socket and locks (with a callback).
// Pose authoring convention: joint rotations are set by the animation code;
// this module only derives the dependent pieces from them.
// ---------------------------------------------------------------------------
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const ID = new THREE.Quaternion();

export function articulate(parts) {
  const M = parts.mech;
  if (!M) return;
  // neck: each ring takes a share of the head's rotation
  M.neck.forEach((seg, i) => seg.quaternion.slerpQuaternions(ID, parts.head.quaternion, (i + 1) / (M.neck.length + 1)));
  for (const key of ['left', 'right']) {
    const A = parts.arms[key], L = parts.legs[key];
    // clavicle unit: 40% of the shoulder rotation, plus a shrug when the arm rises
    const c = M.clavicle[key];
    if (c) {
      c.pivot.quaternion.slerpQuaternions(ID, A.shoulder.quaternion, 0.4);
      _e.setFromQuaternion(A.shoulder.quaternion, 'XYZ');
      const raise = Math.max(0, Math.abs(_e.z) - 0.4) + Math.max(0, -_e.x - 1.0) * 0.6;
      c.pivot.position.y = c.restY + Math.min(0.03, raise * 0.025);
    }
    // elbow / knee caps at half angle (they ride on the parent segment)
    const ec = M.elbowCap[key];
    if (ec) ec.quaternion.slerpQuaternions(ID, A.elbow.quaternion, 0.5);
    const kc = M.kneeCap[key];
    if (kc) kc.quaternion.slerpQuaternions(ID, L.knee.quaternion, 0.5);
    // inner-elbow pleats compress as the forearm closes
    const pl = M.pleats[key];
    if (pl) {
      _e.setFromQuaternion(A.elbow.quaternion, 'XYZ');
      const bend = Math.min(1, Math.abs(_e.x) / 1.6);
      pl.forEach((p, i) => { p.position.y = p.userData.y0 + bend * 0.012 * (i + 1); p.rotation.x = -bend * 0.25 * (i + 1); });
    }
    // tassets follow forward thigh flexion only
    const ts = M.tasset[key];
    if (ts) {
      _e.setFromQuaternion(L.hip.quaternion, 'XYZ');
      ts.rotation.x = _e.x * 0.55;
      ts.rotation.z = _e.z * 0.5;
    }
    // toe cap counters the ankle so the sole stays flat on push-off
    const tc = M.toe[key];
    if (tc) {
      _e.setFromQuaternion(L.ankle.quaternion, 'XYZ');
      tc.rotation.x = THREE.MathUtils.clamp(-_e.x * 0.6, -0.5, 0.5);
    }
  }
}

// ---------------------------------------------------------------------------
// Hand poses. curl per finger [index, middle, ring, pinky], spread, thumb.
// ---------------------------------------------------------------------------
const POSES = {
  relaxed: { curl: [0.45, 0.5, 0.55, 0.6], spread: 0.04, thumb: 0.3 },
  fist: { curl: [1.5, 1.55, 1.55, 1.5], spread: 0, thumb: 1.0 },
  open: { curl: [0.05, 0.05, 0.05, 0.08], spread: 0.12, thumb: -0.1 },
  repulsor: { curl: [-0.15, -0.12, -0.1, -0.08], spread: 0.16, thumb: -0.25 },
  point: { curl: [0.0, 1.5, 1.55, 1.5], spread: 0, thumb: 0.9 },
  blade: { curl: [0.02, 0.02, 0.02, 0.02], spread: 0, thumb: 0.1 },
  grip: { curl: [0.9, 0.95, 1.0, 1.05], spread: 0.02, thumb: 0.7 },
};

export function handPose(A, name, k = 1) {
  const P = POSES[name] || POSES.relaxed;
  const sd = A.side;
  A.fingers.forEach((chain, f) => {
    const c = P.curl[f];
    chain.forEach((j, n) => {
      _q.setFromEuler(_e.set(0, n === 0 ? (f - 1.5) * P.spread * -sd : 0, -sd * c * (n === 0 ? 0.85 : 1.1)));
      j.quaternion.slerp(_q, k);
    });
  });
  if (A.thumb?.length) {
    _q.setFromEuler(_e.set(0, 0, -sd * P.thumb * 0.6));
    A.thumb[1].quaternion.slerp(_q, k);
    A.thumb[2].quaternion.slerp(_q, k);
  }
}

// ---------------------------------------------------------------------------
// Per-piece assembly. Pieces are the leaf meshes of the rig (after the
// per-joint merge: helmet shell, faceplate, each pec, each phalanx...).
// Order: outward from the reactor, so the suit closes around the wearer.
// ---------------------------------------------------------------------------
export class Assembly {
  constructor(parts) {
    this.parts = parts;
    this.pieces = [];
    const center = new THREE.Vector3();
    parts.root.updateMatrixWorld(true);
    (parts.reactor || parts.torso).getWorldPosition(center);
    const tmp = new THREE.Vector3();
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    parts.root.traverse((m) => {
      if (!m.isMesh || m.userData.noAssemble) return;
      m.geometry.computeBoundingSphere();
      const c = m.geometry.boundingSphere.center;
      m.localToWorld(tmp.copy(c));
      const dist = tmp.distanceTo(center);
      // trajectory: radially out from the body's vertical axis (plus a little
      // lift), expressed in the piece parent's local space
      const rootPos = parts.root.getWorldPosition(new THREE.Vector3());
      const wdir = new THREE.Vector3(tmp.x - rootPos.x, 0, tmp.z - rootPos.z);
      if (wdir.lengthSq() < 1e-6) wdir.set(rnd() - 0.5, 0, -1);
      wdir.normalize();
      wdir.y = 0.35 + rnd() * 0.3;
      wdir.normalize();
      const pq = m.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      const ps = m.parent.getWorldScale(new THREE.Vector3()).x || 1;
      const dir = wdir.applyQuaternion(pq).divideScalar(ps);
      const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler((rnd() - 0.5) * 2.4, (rnd() - 0.5) * 2.4, (rnd() - 0.5) * 2.4));
      this.pieces.push({ m, dist, dir, spin, p: m.position.clone(), q: m.quaternion.clone(), s: m.scale.clone(), locked: false });
    });
    const maxD = Math.max(...this.pieces.map((p) => p.dist), 0.01);
    for (const p of this.pieces) p.delay = (p.dist / maxD) * 0.62 + rnd() * 0.06;
    this.t = 1;
    this.onLock = null;
  }

  // t in 0..1
  set(t) {
    this.t = t;
    for (const P of this.pieces) {
      const e = THREE.MathUtils.clamp((t - P.delay) / 0.3, 0, 1);
      const ee = 1 - Math.pow(1 - e, 3);
      const m = P.m;
      // skinned suits: a piece is a bone, so hide it by collapsing it too
      if (e <= 0) { m.visible = false; m.scale.setScalar(1e-4); P.locked = false; continue; }
      m.visible = true;
      const off = (1 - ee) * 0.55;
      m.position.copy(P.p).addScaledVector(P.dir, off);
      if (e < 1) m.quaternion.slerpQuaternions(P.spin, P.q, ee);
      else m.quaternion.copy(P.q);
      m.scale.copy(P.s).multiplyScalar(0.7 + 0.3 * ee);
      if (e >= 1 && !P.locked) { P.locked = true; this.onLock?.(P); }
    }
  }

  finish() { this.set(2); for (const P of this.pieces) { P.m.position.copy(P.p); P.m.quaternion.copy(P.q); P.m.scale.copy(P.s); P.m.visible = true; } }
}

// Relaxed display stance: weight on one leg, arms clear of the torso, hands
// loosely curled (+z opens the right arm/leg, -z the left). Used by the menu
// hero shot and the Stark Tower armory pods.
export function heroStance(S) {
  S.arms.left.shoulder.rotation.set(0.05, 0, -0.27);
  S.arms.right.shoulder.rotation.set(-0.05, 0, 0.25);
  S.arms.left.elbow.rotation.x = 0.25;
  S.arms.right.elbow.rotation.x = 0.3;
  for (const A of [S.arms.left, S.arms.right]) A.fingers.forEach((ch) => ch.forEach((j) => { j.rotation.z = -A.side * 0.45; }));
  S.legs.left.hip.rotation.set(-0.06, 0, -0.09);
  S.legs.right.hip.rotation.set(0.08, 0, 0.07);
  S.legs.left.ankle.rotation.z = 0.09;
  S.legs.right.ankle.rotation.z = -0.07;
  S.legs.right.knee.rotation.x = 0.12;
  S.head.rotation.y = 0.15;
}

// Helmet faceplate mechanism: k 0 = sealed .. 1 = open (see armor/helmet.js).
export { poseHelmet };
export function setHelmet(parts, k) { poseHelmet(parts.helmet, k); }

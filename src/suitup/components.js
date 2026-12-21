import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Breaks a built suit (the same plates the game uses) into pre-built modules
// for the suit-up bay: two legs, two arms, the torso and the helmet.
//
// A module moves as a rigid body: its pose is a world frame (centroid +
// anchor orientation); each mesh is placed by D = pose * restPose⁻¹ applied
// to its seated world transform, written back into the mesh's local
// position/rotation/scale under its own parent joint. Seated = D identity.
// ---------------------------------------------------------------------------

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _v = new THREE.Vector3(), _q = new THREE.Quaternion();
const box = new THREE.Box3();

// assembly stance applied to the suit (and mirrored by the wearer)
export const STANCE = { arm: 0.34, elbow: 0.12, leg: 0.075 };
export function poseForAssembly(S) {
  for (const key of ['left', 'right']) {
    const A = S.arms[key], L = S.legs[key], sd = A.side;
    A.shoulder.rotation.set(0, 0, sd * STANCE.arm);   // +z opens the right arm, -z the left
    A.elbow.rotation.set(STANCE.elbow, 0, 0);
    A.wristRoll.rotation.set(0, 0, 0);
    A.wrist.rotation.set(0, 0, 0);
    L.hip.rotation.set(0, 0, sd * STANCE.leg);
    L.knee.rotation.set(0, 0, 0);
    L.ankle.rotation.set(0, 0, -sd * STANCE.leg);
  }
  S.head.rotation.set(0, 0, 0);
  S.torso.rotation.set(0, 0, 0);
  for (const f of S.flaps?.back || []) f.pivot.rotation.set(0, 0, 0);
  for (const f of S.flaps?.calf || []) f.pivot.rotation.set(0, 0, 0);
}

// ---------------------------------------------------------------------------
// Pre-built modules: every plate of a limb travels as one rigid unit.
//   leg:left / leg:right   everything under the hip joint
//   arm:left / arm:right   everything under the shoulder / clavicle
//   helmet (+ faceplate)   everything under the head
//   torso                  the rest: chest, back, pelvis, reactor, flaps, pods
export function decomposeModules(S) {
  S.root.updateMatrixWorld(true);
  const under = (o, j) => { for (let p = o; p; p = p.parent) if (p === j) return true; return false; };
  const buckets = new Map();
  const put = (k, m) => { if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(m); };
  const dark = S.mats.dark;
  S.root.traverse((m) => {
    if (!m.isMesh) return;
    for (const side of ['left', 'right']) {
      if (under(m, S.legs[side].hip)) return put(`leg:${side}`, m);
      if (under(m, S.arms[side].shoulder) || under(m, S.mech?.clavicle?.[side]?.pivot)) return put(`arm:${side}`, m);
    }
    if (under(m, S.head)) {
      m.geometry.computeBoundingBox();
      const lc = S.head.worldToLocal(m.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(m.matrixWorld));
      return put(lc.z < -0.035 && lc.y < 0.17 && m.material !== dark ? 'faceplate' : 'helmet', m);
    }
    put('torso', m);
  });
  const anchorOf = { 'leg:left': S.legs.left.hip, 'leg:right': S.legs.right.hip, 'arm:left': S.arms.left.shoulder, 'arm:right': S.arms.right.shoulder, torso: S.torso, helmet: S.head, faceplate: S.head };
  const info = {
    'leg:left': { label: 'LEFT LEG MODULE', stage: 'legs', owner: 'lowL', side: 'left', tony: ['leg:left'] },
    'leg:right': { label: 'RIGHT LEG MODULE', stage: 'legs', owner: 'lowR', side: 'right', tony: ['leg:right'] },
    torso: { label: 'CHEST & BACK MODULE', stage: 'torso', owner: 'overR', side: 'center', tony: ['torso', 'pelvis'] },
    'arm:left': { label: 'LEFT ARM MODULE', stage: 'arms', owner: 'latL', side: 'left', tony: ['arm:left', 'hand:left'] },
    'arm:right': { label: 'RIGHT ARM MODULE', stage: 'arms', owner: 'latR', side: 'right', tony: ['arm:right', 'hand:right'] },
    helmet: { label: 'HELMET', stage: 'helmet', owner: 'overL', side: 'center', tony: [], kind: 'helmet' },
    faceplate: { label: 'FACEPLATE', stage: 'helmet', owner: null, side: 'center', tony: ['head'], kind: 'faceplate' },
  };
  const comps = [];
  for (const [k, meshes] of buckets) {
    const I = info[k];
    const c = makeComponent(anchorOf[k], meshes, { kind: I.kind || 'module' });
    Object.assign(c, { key: k, label: I.label, stage: I.stage, owner: I.owner, side: I.side, tony: I.tony });
    comps.push(c);
  }
  const helm = comps.find((c) => c.kind === 'helmet'), face = comps.find((c) => c.kind === 'faceplate');
  if (helm && face) { face.parentComp = helm; helm.face = face; }
  return comps;
}

// ---------------------------------------------------------------------------
// One rigid component: meshes + rest frame (centroid, anchor orientation).
function makeComponent(anchor, meshes, { kind = 'module' } = {}) {
  box.makeEmpty();
  for (const m of meshes) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld)); }
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const aq = anchor.getWorldQuaternion(new THREE.Quaternion());
  const ap = anchor.getWorldPosition(new THREE.Vector3());
  // bone axis (down the limb) and the direction the part faces outward
  const axis = new THREE.Vector3(0, -1, 0).applyQuaternion(aq).normalize();
  const rel = centre.clone().sub(ap);
  const outward = rel.clone().addScaledVector(axis, -rel.dot(axis));
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(aq).normalize();
  if (outward.length() < 0.02) outward.copy(fwd);
  outward.normalize();
  const rest = new THREE.Matrix4().compose(centre, aq, new THREE.Vector3(1, 1, 1));
  const c = {
    anchor, kind,
    meshes: meshes.map((m) => ({
      m, parent: m.parent,
      local: m.matrix.clone(),
      world: m.matrixWorld.clone(),
      parentInv: m.parent.matrixWorld.clone().invert(),
    })),
    restPos: centre.clone(), restQuat: aq.clone(), rest, restInv: rest.clone().invert(),
    radius: Math.max(0.05, size.length() * 0.5), size, axis, outward, fwd,
    pose: { p: centre.clone(), q: aq.clone() },
    state: 'rack', dirty: true, slot: null, tony: [],
  };
  return c;
}

// Write the component's current pose into its meshes. dynamic: re-read the
// seated transforms first (joints may have moved since the decomposition).
const _D = new THREE.Matrix4(), _P = new THREE.Matrix4();
export function applyPose(c, dynamic = false) {
  _P.compose(c.pose.p, c.pose.q, _v.set(1, 1, 1));
  _D.multiplyMatrices(_P, c.restInv);
  for (const r of c.meshes) {
    if (dynamic) { r.world.multiplyMatrices(r.parent.matrixWorld, r.local); r.parentInv.copy(r.parent.matrixWorld).invert(); }
    _m.multiplyMatrices(_D, r.world);
    _m2.multiplyMatrices(r.parentInv, _m);
    _m2.decompose(r.m.position, r.m.quaternion, r.m.scale);
  }
}

// Exact seat: the original local transforms.
export function seat(c) {
  c.pose.p.copy(c.restPos); c.pose.q.copy(c.restQuat);
  for (const r of c.meshes) r.m.matrix.copy(r.local), r.m.matrix.decompose(r.m.position, r.m.quaternion, r.m.scale);
}

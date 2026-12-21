import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import { signTexture } from './kit.js';

// ---------------------------------------------------------------------------
// Chapter 2 vehicles. Each one is built as two halves (front / rear) merged
// per material, so a whip strike can cut it in two (Monaco) and an
// explosion can throw the halves apart (Expo). Faces -Z.
// ---------------------------------------------------------------------------
const MC = new Map();
const mat = (k, f) => { if (!MC.has(k)) MC.set(k, f()); return MC.get(k); };
const paint = (c) => mat('p' + c, () => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.28, metalness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.08 }));
const carbon = () => mat('carbon', () => new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.35, metalness: 0.5 }));
const tyre = () => mat('tyre', () => new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 }));
const rim = () => mat('rim', () => new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.25, metalness: 1 }));
// glass has no clearcoat/sheen/transmission, so Standard looks the same and is a cheaper program
const glass = () => mat('glass', () => new THREE.MeshStandardMaterial({ color: 0x10161c, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.7 }));
const chrome = () => mat('chrome', () => new THREE.MeshStandardMaterial({ color: 0xd0d4d8, roughness: 0.15, metalness: 1 }));
const lamp = (c) => mat('l' + c, () => new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: c, emissiveIntensity: 2 }));

function merge(list, material, parent) {
  if (!list.length) return null;
  const geos = list.map(([g, mx]) => {
    let q = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(k)) q.deleteAttribute(k);
    if (!q.attributes.uv) q.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2));
    q.applyMatrix4(mx);
    return q;
  });
  const m = new THREE.Mesh(mergeGeometries(geos), material);
  m.castShadow = false; m.receiveShadow = true;
  parent.add(m);
  return m;
}
const T = (x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

let wheelG = null, rimG = null;
function wheelGeos() {
  if (!wheelG) {
    wheelG = new THREE.TorusGeometry(0.25, 0.11, 8, 18).rotateY(Math.PI / 2);
    wheelG = mergeGeometries([wheelG.toNonIndexed(), new THREE.CylinderGeometry(0.2, 0.2, 0.3, 16).rotateZ(Math.PI / 2).toNonIndexed()].map((g) => { g.deleteAttribute('uv'); return g; }));
    rimG = new THREE.CylinderGeometry(0.17, 0.17, 0.32, 10).rotateZ(Math.PI / 2);
  }
  return { wheelG, rimG };
}

// open-wheel race car (~5 m), livery colours + number
export function raceCar({ color = 0xb01818, accent = 0xf0f0f0, number = 1 } = {}) {
  const root = new THREE.Group();
  const front = new THREE.Group(), rear = new THREE.Group();
  root.add(front, rear);
  const { wheelG, rimG } = wheelGeos();
  const P = [], C = [], A = [], W = [], R = [];
  // front half: nose, front wing, front wheels, cockpit front
  P.push([superEllipsoid(0.16, 0.12, 1.2, 0.5, 0.5, 12, 8), T(0, 0.32, -1.5, 0.04)]);
  P.push([superEllipsoid(0.36, 0.26, 0.7, 0.4, 0.5, 14, 10), T(0, 0.4, -0.35)]);
  C.push([new THREE.BoxGeometry(1.75, 0.03, 0.42), T(0, 0.14, -2.55)]);
  A.push([new THREE.BoxGeometry(1.6, 0.03, 0.18), T(0, 0.2, -2.45, -0.25)]);
  for (const s of [-1, 1]) { C.push([new THREE.BoxGeometry(0.03, 0.22, 0.5), T(s * 0.88, 0.22, -2.55)]); C.push([new THREE.BoxGeometry(0.85, 0.04, 0.06), T(s * 0.45, 0.32, -1.25, 0, s * 0.15, 0)]); }
  for (const s of [-1, 1]) { W.push([wheelG, T(s * 0.82, 0.36, -1.25)]); R.push([rimG, T(s * 0.82, 0.36, -1.25)]); }
  // halo + mirrors
  C.push([new THREE.TorusGeometry(0.32, 0.03, 6, 16, Math.PI), T(0, 0.62, -0.05, 0, 0, 0, 1, 0.6, 1).multiply(T(0, 0, 0, -Math.PI / 2))]);
  const shadowMeshes = [merge(P, paint(color), front)];
  merge(C, carbon(), front); merge(A, paint(accent), front); merge(W, tyre(), front); merge(R, rim(), front);
  // rear half: sidepods, engine cover + fin, rear wing, rear wheels, diffuser
  const P2 = [], C2 = [], A2 = [], W2 = [], R2 = [];
  for (const s of [-1, 1]) P2.push([superEllipsoid(0.26, 0.2, 0.85, 0.35, 0.5, 12, 8), T(s * 0.42, 0.34, 0.55)]);
  P2.push([superEllipsoid(0.24, 0.32, 1.1, 0.5, 0.6, 12, 10), T(0, 0.5, 0.75)]);
  A2.push([new THREE.BoxGeometry(0.02, 0.36, 0.9), T(0, 0.86, 1.05)]);
  C2.push([new THREE.BoxGeometry(1.0, 0.04, 0.32), T(0, 0.96, 1.95, -0.15)]);
  A2.push([new THREE.BoxGeometry(1.0, 0.035, 0.2), T(0, 1.06, 2.05, -0.3)]);
  for (const s of [-1, 1]) C2.push([new THREE.BoxGeometry(0.03, 0.55, 0.5), T(s * 0.5, 0.78, 1.95)]);
  C2.push([new THREE.BoxGeometry(0.9, 0.18, 0.4), T(0, 0.18, 2.0, 0.3)]);
  for (const s of [-1, 1]) { W2.push([wheelG, T(s * 0.8, 0.38, 1.55, 0, 0, 0, 1.15, 1.08, 1.08)]); R2.push([rimG, T(s * 0.8, 0.38, 1.55, 0, 0, 0, 1.15, 1.08, 1.08)]); }
  shadowMeshes.push(merge(P2, paint(color), rear));
  merge(C2, carbon(), rear); merge(A2, paint(accent), rear); merge(W2, tyre(), rear); merge(R2, rim(), rear);
  // number plate on the nose
  const num = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.2), new THREE.MeshBasicMaterial({ map: signTexture(String(number), { w: 128, h: 80, bg: '#f4f4f4', fg: '#111' }) }));
  num.rotation.x = -Math.PI / 2 + 0.05; num.position.set(0, 0.45, -1.15); front.add(num);
  // helmet (driver) in the cockpit
  const helm = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), paint(accent)); helm.position.set(0, 0.68, 0.0); front.add(helm);
  root.userData = { kind: 'race', len: 5 };
  return { root, front, rear, helmet: helm, shadowMeshes };
}

// road sedan / safety car (~4.7 m)
export function sedan({ color = 0x1a1c20, lights = false, roof = null } = {}) {
  const root = new THREE.Group();
  const front = new THREE.Group(), rear = new THREE.Group();
  root.add(front, rear);
  const { wheelG, rimG } = wheelGeos();
  const shadowMeshes = [];
  const add = (grp, z0) => {
    const B = [], G = [], W = [], R = [], K = [];
    B.push([superEllipsoid(0.92, 0.36, 1.2, 0.25, 0.35, 16, 10), T(0, 0.62, z0)]);
    if (z0 > 0) { B.push([superEllipsoid(0.82, 0.32, 0.9, 0.35, 0.4, 14, 10), T(0, 1.05, z0 - 0.45)]); G.push([superEllipsoid(0.84, 0.25, 0.86, 0.4, 0.4, 14, 10), T(0, 1.08, z0 - 0.48)]); }
    else { G.push([new THREE.BoxGeometry(1.5, 0.4, 0.05), T(0, 1.05, -0.35, -0.6)]); }
    for (const s of [-1, 1]) { W.push([wheelG, T(s * 0.85, 0.36, z0 + (z0 > 0 ? 0.2 : -0.2), 0, 0, 0, 1.1, 1.25, 1.25)]); R.push([rimG, T(s * 0.85, 0.36, z0 + (z0 > 0 ? 0.2 : -0.2), 0, 0, 0, 1.1, 1.25, 1.25)]); }
    K.push([new THREE.BoxGeometry(1.86, 0.12, 0.08), T(0, 0.38, z0 > 0 ? 2.38 : -2.38)]);
    shadowMeshes.push(merge(B, paint(color), grp));
    merge(G, glass(), grp); merge(W, tyre(), grp); merge(R, rim(), grp); merge(K, chrome(), grp);
    const lp = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.04), lamp(z0 > 0 ? 0xff2010 : 0xfff4e0)); lp.position.set(0, 0.72, z0 > 0 ? 2.38 : -2.38); grp.add(lp);
  };
  add(front, -1.15); add(rear, 1.15);
  if (lights) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 0.25), lamp(0xffa020)); bar.position.set(0, 1.42, 0.5); rear.add(bar);
  }
  if (roof) { const s = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.32), new THREE.MeshBasicMaterial({ map: signTexture(roof, { w: 256, h: 64, bg: '#f0c020', fg: '#111' }) })); s.rotation.x = -Math.PI / 2; s.position.set(0, 1.4, 0.7); rear.add(s); }
  root.userData = { kind: 'sedan', len: 4.7 };
  return { root, front, rear, shadowMeshes };
}

// Throw the halves of a vehicle apart (cut / explosion). Returns a ticker
// the mission runs until it returns true.
export function splitVehicle(v, dir, fx, { power = 6, ground = () => 0, scene } = {}) {
  const parts = [v.front, v.rear].map((g, i) => {
    (scene || v.root.parent)?.attach(g);
    const wp = g.position.clone();
    const s = i === 0 ? -1 : 1;
    const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(s * power * 0.6);
    return { g, vel: dir.clone().multiplyScalar(power * (0.6 + Math.random() * 0.4)).add(side).setY(power * 0.9), spin: new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6), wp, rest: false };
  });
  let t = 0;
  return (dt) => {
    t += dt;
    for (const p of parts) {
      if (p.rest) continue;
      p.vel.y -= 22 * dt;
      p.g.position.addScaledVector(p.vel, dt);
      p.g.rotation.x += p.spin.x * dt; p.g.rotation.z += p.spin.z * dt; p.g.rotation.y += p.spin.y * dt * 0.5;
      const gy = ground(p.g.position.x, p.g.position.z);
      if (p.g.position.y < gy && p.vel.y < 0) {
        p.g.position.y = gy;
        p.vel.multiplyScalar(0.35); p.vel.y = -p.vel.y * 0.3; p.spin.multiplyScalar(0.4);
        if (p.vel.length() < 1) p.rest = true;
        fx?.dust?.(p.g.position.clone(), 0.8);
      }
    }
    return t > 5 || parts.every((p) => p.rest);
  };
}

// Fuse the meshes of a vehicle that is never split (parked cars): every
// group of meshes sharing one material becomes one mesh, baked in root space.
// Call it before the root is moved; the front/rear groups are dropped.
export function consolidate(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const byMat = new Map();
  root.traverse((o) => { if (o !== root && o.isMesh) { const l = byMat.get(o.material) || []; l.push(o); byMat.set(o.material, l); } });
  for (const [material, list] of byMat) {
    if (list.length < 2) continue;
    const geos = list.map((o) => {
      const q = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(k)) q.deleteAttribute(k);
      if (!q.attributes.uv) q.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2));
      q.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
      return q;
    });
    const m = new THREE.Mesh(mergeGeometries(geos), material);
    m.castShadow = list[0].castShadow; m.receiveShadow = list[0].receiveShadow;
    root.add(m);
    for (const o of list) o.parent?.remove(o);
  }
  return root;
}

export { lathe };

import * as THREE from 'three';

// Bounding sphere of an InstancedMesh, recomputed from its live instances.
// three.js caches InstancedMesh.boundingSphere, so call this after the instance
// matrices (or mesh.count) change, before the frame renders. Unused pool slots
// (zero-scale matrices) are skipped: left in, they sit at the origin and stretch
// the sphere over the whole map. Conservative: each instance is treated as a
// sphere of the geometry's radius times its largest scale, so culling never
// hides a visible instance.
const _m = new THREE.Matrix4();
const _box = new THREE.Box3();
const _c = new THREE.Vector3();
let _t = new Float32Array(0);
let _r = new Float32Array(0);

export function refreshInstanceBounds(mesh) {
  const geo = mesh.geometry;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  const gs = geo.boundingSphere;
  const gr = gs.radius + gs.center.length();
  const n = mesh.count;
  if (_t.length < n * 3) { _t = new Float32Array(n * 3); _r = new Float32Array(n); }
  _box.makeEmpty();
  let live = 0;
  for (let i = 0; i < n; i++) {
    mesh.getMatrixAt(i, _m);
    const e = _m.elements;
    const s = Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
    if (s < 1e-6) continue;
    const t = live * 3;
    _t[t] = e[12]; _t[t + 1] = e[13]; _t[t + 2] = e[14];
    _r[live] = gr * s;
    _box.expandByPoint(_c.set(e[12], e[13], e[14]));
    live++;
  }
  if (!mesh.boundingSphere) mesh.boundingSphere = new THREE.Sphere();
  const sph = mesh.boundingSphere;
  if (!live) { sph.center.set(0, 0, 0); sph.radius = 0; return sph; }
  _box.getCenter(sph.center);
  let R = 0;
  for (let i = 0; i < live; i++) {
    const t = i * 3;
    const d = Math.hypot(_t[t] - sph.center.x, _t[t + 1] - sph.center.y, _t[t + 2] - sph.center.z);
    R = Math.max(R, d + _r[i]);
  }
  sph.radius = R;
  return sph;
}

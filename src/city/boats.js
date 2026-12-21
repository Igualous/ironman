import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ENV } from '../shared.js';
import { linRGB } from './geobuf.js';
import { riverBanks, GEO } from './geo.js';
import { makeRng } from '../gfx.js';

// ---------------------------------------------------------------------------
// River traffic: tour boats, sailboats, launches and kayaks drift up and
// down the river in lanes (simple back-and-forth along the centre line with
// bobbing and roll), plus the boats moored in the marina. Everything is
// four instanced meshes; lamps glow at night and every boat drags a wake.
// ---------------------------------------------------------------------------
const paint = (g, c) => {
  g = g.index ? g.toNonIndexed() : g;
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set(c, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};
const T = (g, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz))) && g;
function merge(list) {
  let total = 0;
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of list) { pos.set(g.attributes.position.array, o * 3); nrm.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}
const box = (c, x, y, z, w, h, d, ry = 0) => paint(T(new THREE.BoxGeometry(1, 1, 1), x, y, z, w, h, d, 0, ry), c);
// pointed hull: tapered box with a pointed bow (+z forward is -z in model space: bow at -z)
function hull(L, W, H, col, bow = 0.35) {
  const g = new THREE.BufferGeometry();
  const w = W / 2, l = L / 2;
  const v = [
    -w, 0, l, w, 0, l, w, H, l, -w, H, l,                 // stern face
    -w, 0, -l * (1 - bow) , w, 0, -l * (1 - bow), 0, H * 0.9, -l, 0, 0, -l,   // bow bits (unused)
  ];
  void v;
  const pts = [
    [-w, H, l], [w, H, l], [w, H, -l * 0.45], [0, H * 1.05, -l], [-w, H, -l * 0.45],      // deck outline
    [-w * 0.7, 0, l], [w * 0.7, 0, l], [w * 0.7, 0, -l * 0.45], [0, 0, -l * 0.9], [-w * 0.7, 0, -l * 0.45],   // keel outline
  ];
  const tri = [];
  const q = (a, b, c, d) => tri.push(a, b, c, a, c, d);
  for (let i = 0; i < 5; i++) { const j = (i + 1) % 5; q(i, j, 5 + j, 5 + i); }      // sides
  tri.push(0, 1, 2, 0, 2, 4, 2, 3, 4);                                                // deck
  tri.push(5, 9, 6, 6, 9, 7, 7, 9, 8);                                                // keel
  const pos = [];
  for (const t of tri) pos.push(...pts[t]);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return paint(g, col);
}

function makeGeos() {
  const white = linRGB(0.88, 0.9, 0.9), navy = linRGB(0.1, 0.16, 0.3), red = linRGB(0.7, 0.14, 0.1), wood = linRGB(0.45, 0.3, 0.18), glassC = linRGB(0.2, 0.32, 0.4);
  const tour = merge([
    hull(24, 6, 1.6, navy), box(white, 0, 2.4, 1.5, 4.8, 1.6, 15), box(glassC, 0, 2.6, 1.5, 4.9, 0.8, 15.2),
    box(white, 0, 3.8, 2.5, 4.4, 1.4, 10), box(glassC, 0, 4.0, 2.5, 4.5, 0.7, 10.2), box(white, 0, 4.7, 2.5, 4.8, 0.2, 10.4),
    box(red, 0, 1.0, 0.0, 6.05, 0.3, 24), box(navy, 3.0, 5.8, 3.0, 0.4, 2.2, 0.4),
  ]);
  const sail = merge([
    hull(9, 2.6, 1.0, white, 0.45), box(wood, 0, 1.15, 0.5, 1.4, 0.35, 2.4),
    paint(T(new THREE.CylinderGeometry(0.07, 0.09, 11, 5), 0, 6.5, -0.6), linRGB(0.7, 0.7, 0.7)),
    paint(T(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 11.4, -0.6), new THREE.Vector3(0, 1.4, -0.6), new THREE.Vector3(0, 1.6, 4)]).setIndex([0, 1, 2, 0, 2, 1]), 0, 0, 0), linRGB(0.95, 0.93, 0.88)),
  ]);
  const launch = merge([hull(7, 2.4, 0.9, white, 0.4), box(glassC, 0, 1.5, 0.6, 1.6, 0.9, 2.2), box(red, 0, 0.95, 0, 2.5, 0.12, 7), box(white, 0, 2.0, 0.6, 1.8, 0.14, 2.5)]);
  const kayak = merge([paint(T(new THREE.CapsuleGeometry(0.28, 3.0, 3, 6), 0, 0.2, 0, 1, 0.6, 1, Math.PI / 2), linRGB(0.9, 0.5, 0.1)), box(linRGB(0.1, 0.1, 0.1), 0, 0.55, 0.2, 0.5, 0.3, 0.3)]);
  const lamps = merge([
    paint(T(new THREE.SphereGeometry(0.22, 5, 4), 0, 6.1, 3.0), [1, 0.9, 0.5]),
    paint(T(new THREE.BoxGeometry(4.6, 0.35, 0.05), 0, 3.95, -2.55), [1, 0.85, 0.5]),
    paint(T(new THREE.BoxGeometry(4.6, 0.35, 0.05), 0, 2.7, -6.3), [1, 0.85, 0.5]),
    paint(T(new THREE.SphereGeometry(0.18, 5, 4), 0, 2.3, -11.9), [1, 0.2, 0.2]),
  ]);
  return { tour, sail, launch, kayak, lamps };
}

export function createBoats(scene, moored = []) {
  const rng = makeRng(2468);
  const G = makeGeos();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2, side: THREE.DoubleSide });
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  lampMat.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = ENV.uNight; sh.uniforms.uCityLights = ENV.uCityLights;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; uniform float uCityLights;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= 0.1 + 3.2 * uCityLights;');
  };
  lampMat.customProgramCacheKey = () => 'boat-lamp';
  const wakeMat = new THREE.MeshBasicMaterial({ color: 0xcfe8ee, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
  const wakeGeo = new THREE.BufferGeometry();
  wakeGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, -1, 0, 5, -0.2, 0, 5, 0, 0, 0, 0.2, 0, 5, 1, 0, 5], 3));
  const spec = { tour: { n: 3, speed: 4.5, len: 24 }, sail: { n: 4, speed: 2.4, len: 9 }, launch: { n: 4, speed: 7.5, len: 7 }, kayak: { n: 5, speed: 1.6, len: 3.5 } };
  const kinds = Object.keys(spec);
  const meshes = {};
  const items = [];
  for (const k of kinds) {
    const total = spec[k].n + moored.filter((m) => ['sail', 'launch', 'kayak'][m.kind % 3] === k).length;
    const m = new THREE.InstancedMesh(G[k], mat, total + 1);
    m.frustumCulled = false; m.castShadow = true; m.receiveShadow = true; m.count = 0;
    scene.add(m);
    meshes[k] = m;
    for (let i = 0; i < spec[k].n; i++) {
      items.push({ k, x: -1500 + rng() * 3000, u: (rng() * 2 - 1) * 0.55, dir: rng() < 0.5 ? 1 : -1, speed: spec[k].speed * (0.8 + rng() * 0.4), ph: rng() * 6.28, moored: false });
    }
  }
  for (const m of moored) items.push({ k: ['sail', 'launch', 'kayak'][m.kind % 3], moored: true, x: m.x, z: m.z, yaw: m.yaw + (rng() - 0.5) * 0.2, ph: rng() * 6.28 });
  const lampMesh = new THREE.InstancedMesh(G.lamps, lampMat, spec.tour.n + 1);
  lampMesh.frustumCulled = false; lampMesh.count = 0; scene.add(lampMesh);
  const wakes = new THREE.InstancedMesh(wakeGeo, wakeMat, items.length + 1);
  wakes.frustumCulled = false; wakes.count = 0; wakes.renderOrder = 2; scene.add(wakes);

  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _e = new THREE.Euler(0, 0, 0, 'YXZ');
  const b = {};
  const api = {
    meshes, items,
    update(dt, elapsed, cam) {
      const cnt = { tour: 0, sail: 0, launch: 0, kayak: 0 };
      let nl = 0, nw = 0;
      for (const it of items) {
        let x, z, yaw;
        if (it.moored) { x = it.x; z = it.z; yaw = it.yaw; } else {
          it.x += it.dir * it.speed * dt;
          if (it.x > 1750) { it.dir = -1; it.x = 1750; } else if (it.x < -1750) { it.dir = 1; it.x = -1750; }
          riverBanks(it.x, b);
          const half = (b.zs - b.zn) / 2;
          z = b.zc + it.u * half * 0.7 + Math.sin(it.x * 0.01 + it.ph) * 3;
          riverBanks(it.x + 8, _b2);
          const zc2 = _b2.zc + it.u * (_b2.zs - _b2.zn) / 2 * 0.7;
          const dzdx = (zc2 - (b.zc + it.u * half * 0.7)) / 8;
          x = it.x;
          yaw = Math.atan2(-it.dir, -dzdx * it.dir);
        }
        const dx = x - cam.x, dz = z - cam.z;
        if (dx * dx + dz * dz > 1400 * 1400) continue;
        const bob = Math.sin(elapsed * 1.3 + it.ph) * 0.08, roll = Math.sin(elapsed * 0.9 + it.ph * 1.7) * 0.04, pitch = Math.sin(elapsed * 1.1 + it.ph) * 0.02;
        _e.set(pitch, yaw, roll);
        _q.setFromEuler(_e);
        const mesh = meshes[it.k];
        _m.compose(_p.set(x, GEO.waterY - 0.25 + bob, z), _q, _s);
        mesh.setMatrixAt(cnt[it.k]++, _m);
        if (it.k === 'tour' && nl < lampMesh.instanceMatrix.count) lampMesh.setMatrixAt(nl++, _m);
        if (!it.moored && nw < wakes.instanceMatrix.count) {
          const L = spec[it.k].len;
          _e.set(0, yaw, 0); _q.setFromEuler(_e);
          _m.compose(_p.set(x, GEO.waterY + 0.04, z), _q, _s.set(L * 0.2, 1, L * 0.25));
          wakes.setMatrixAt(nw++, _m);
          _s.set(1, 1, 1);
        }
      }
      for (const k of kinds) { meshes[k].count = cnt[k]; meshes[k].instanceMatrix.needsUpdate = true; }
      lampMesh.count = nl; lampMesh.instanceMatrix.needsUpdate = true;
      wakes.count = nw; wakes.instanceMatrix.needsUpdate = true;
    },
  };
  return api;
}
const _b2 = {};
void mergeVertices;

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ENV } from '../shared.js';
import { linRGB } from './geobuf.js';

// ---------------------------------------------------------------------------
// Vegetation library: 14 species (broadleaf, oak, round, poplar, conifer,
// flowering ornamental, palm, weeping willow, shrub, hedge, flowers, grass
// tufts, reeds, rocks) as shared geometries with 3D canopies (displaced
// lobes, branches, fronds). Everything is instanced:
//
//   * instances live in 100 m cells; each frame-refill picks the cells in
//     range / view and packs them into the near (detailed) or far (simple
//     proxy) InstancedMesh, thinned by the quality preset
//   * per-instance non-uniform scale, yaw and tint give every tree its own
//     height, width and colour
//   * wind sways crowns and blades in the vertex shader (weather driven,
//     with slow gusts travelling across the city)
// ---------------------------------------------------------------------------
const CELL = 100;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

function paint(geo, rgb, { top = 0.45, jitter = 0.1, seed = 0 } = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute('uv');
  const n = g.attributes.position.count, c = new Float32Array(n * 3), P = g.attributes.position;
  g.computeBoundingBox();
  const y0 = g.boundingBox.min.y, y1 = g.boundingBox.max.y, span = Math.max(1e-3, y1 - y0);
  for (let i = 0; i < n; i++) {
    const t = (P.getY(i) - y0) / span;
    const k = 1 - top * 0.5 + top * t + (Math.sin(P.getX(i) * 7.1 + P.getZ(i) * 5.3 + seed) * jitter);
    c[i * 3] = rgb[0] * k; c[i * 3 + 1] = rgb[1] * k; c[i * 3 + 2] = rgb[2] * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
function xf(geo, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  const g = geo.clone();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
  return g;
}
function merge(list) {
  let total = 0;
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3); nrm.set(g.attributes.normal.array, o * 3); col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}
// displaced icosahedron lobe with smooth normals
function lobe(r, detail, seed, squash = 0.85, rough = 0.3) {
  let g = new THREE.IcosahedronGeometry(r, detail);
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 1 - rough * 0.5 + rough * Math.sin(x * 2.9 + seed) * Math.cos(z * 2.6 + seed * 1.3) * Math.sin(y * 2.2 + seed * 0.7);
    p.setXYZ(i, x * n, y * n * squash, z * n);
  }
  g.computeVertexNormals();
  return g.toNonIndexed();
}
const cyl = (r0, r1, h, seg = 6, y = 0) => new THREE.CylinderGeometry(r1, r0, h, seg, 1, true).translate(0, y + h / 2, 0);
function branch(x0, y0, z0, x1, y1, z1, r0, r1, col) {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, L = Math.hypot(dx, dy, dz);
  const g = new THREE.CylinderGeometry(r1, r0, L, 5, 1, true);
  const q = new THREE.Quaternion().setFromUnitVectors(_up, new THREE.Vector3(dx / L, dy / L, dz / L));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), q, new THREE.Vector3(1, 1, 1)));
  return paint(g, col, { top: 0.1, jitter: 0.05 });
}

const BARK = linRGB(0.26, 0.19, 0.13), BARK_L = linRGB(0.5, 0.45, 0.38);
const LEAF = {
  a: linRGB(0.2, 0.34, 0.1), b: linRGB(0.27, 0.38, 0.12), c: linRGB(0.14, 0.27, 0.11), d: linRGB(0.12, 0.25, 0.14),
  light: linRGB(0.36, 0.46, 0.16), pine: linRGB(0.07, 0.19, 0.1), pink: linRGB(0.85, 0.5, 0.6),
};

function makeSpecies() {
  const S = {};
  // --- broadleaf: spreading crown of 5 lobes + visible branches
  const broad = (v, big = 1) => {
    const parts = [paint(cyl(0.3, 0.17, 4.4, 6), BARK, { top: 0.2 })];
    const n = 5 + (v % 2);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + v, r = 1.9 + ((k * 7 + v * 3) % 5) * 0.22;
      const hx = Math.cos(a) * 1.9 * big, hz = Math.sin(a) * 1.9 * big, hy = 5.4 + (k % 2) * 0.9;
      parts.push(paint(xf(lobe(r, 1, k * 1.7 + v * 5), hx, hy, hz), [LEAF.a, LEAF.b, LEAF.c][(k + v) % 3], { top: 0.5, seed: k }));
      parts.push(branch(0, 3.8, 0, hx * 0.6, hy - 0.6, hz * 0.6, 0.13, 0.05, BARK));
    }
    parts.push(paint(xf(lobe(2.3, 1, v * 9), 0, 7.0, 0), LEAF.light, { top: 0.55 }));
    return merge(parts);
  };
  S.broad = { near: broad(0), far: farTree(4.4, 3.4, 5.9, LEAF.a), h: 9, kind: 'tree' };
  // --- oak: huge, low, very wide crown (reserve canopy)
  const oak = () => {
    const parts = [paint(cyl(0.55, 0.28, 5, 7), BARK, { top: 0.1 })];
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2, rr = 3.6;
      const hx = Math.cos(a) * rr, hz = Math.sin(a) * rr, hy = 7 + (k % 3) * 0.7;
      parts.push(paint(xf(lobe(3.1, 1, k * 2.3), hx, hy, hz), [LEAF.c, LEAF.a, LEAF.d][k % 3], { top: 0.5, seed: k }));
      parts.push(branch(0, 4.4, 0, hx * 0.7, hy - 0.8, hz * 0.7, 0.2, 0.07, BARK));
    }
    parts.push(paint(xf(lobe(3.4, 1, 4), 0, 9.2, 0), LEAF.b, { top: 0.55 }));
    return merge(parts);
  };
  S.oak = { near: oak(), far: farTree(5, 6, 8.2, LEAF.c, 1.35), h: 12, kind: 'tree' };
  // --- round street/ornamental tree
  S.round = {
    near: merge([paint(cyl(0.2, 0.12, 2.8, 6), BARK), paint(xf(lobe(2.4, 1, 3), 0, 4.4, 0, 1, 1, 1), LEAF.light, { top: 0.55 }),
      paint(xf(lobe(1.6, 1, 8), 0.9, 4.0, 0.5), LEAF.a, { top: 0.5 })]),
    far: farTree(2.8, 2.4, 4.4, LEAF.light), h: 7, kind: 'tree',
  };
  // --- poplar: tall and narrow
  S.poplar = {
    near: merge([paint(cyl(0.22, 0.12, 2.2, 6), BARK),
      ...[0, 1, 2, 3].map((k) => paint(xf(lobe(1.3 - k * 0.12, 1, k * 3), 0, 3.6 + k * 2.3, 0, 1, 1.9, 1), [LEAF.d, LEAF.a, LEAF.c, LEAF.d][k], { top: 0.6, seed: k }))]),
    far: farTree(2.2, 1.5, 7.5, LEAF.d, 1, 1.9), h: 13, kind: 'tree',
  };
  // --- conifer: stacked cones
  {
    const parts = [paint(cyl(0.3, 0.16, 2.2, 6), BARK)];
    for (let k = 0; k < 6; k++) {
      const r = 2.6 - k * 0.38, h = 3.2;
      const cone = new THREE.ConeGeometry(r, h, 8, 1, true).translate(0, 2.3 + k * 1.9 + h / 2, 0);
      parts.push(paint(cone, k % 2 ? LEAF.pine : linRGB(0.09, 0.22, 0.12), { top: 0.5, jitter: 0.12, seed: k }));
    }
    S.conifer = { near: merge(parts), far: merge([paint(cyl(0.3, 0.2, 2, 4), BARK), paint(new THREE.ConeGeometry(2.2, 11, 5, 1, true).translate(0, 7.5, 0), LEAF.pine)]), h: 14, kind: 'tree' };
  }
  // --- flowering ornamental: small, pale
  S.orn = {
    near: merge([paint(cyl(0.16, 0.1, 2, 5), BARK_L), paint(xf(lobe(1.5, 1, 2), 0, 3.4, 0), LEAF.pink, { top: 0.4 }),
      paint(xf(lobe(1.1, 1, 5), 0.9, 3.0, 0.3), LEAF.pink, { top: 0.5 }), paint(xf(lobe(1.0, 1, 7), -0.7, 3.1, -0.5), LEAF.pink, { top: 0.5 })]),
    far: farTree(2, 1.9, 3.3, LEAF.pink), h: 5, kind: 'tree',
  };
  // --- willow: drooping curtain of strands
  {
    const parts = [paint(cyl(0.4, 0.2, 3.6, 6), BARK)];
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      parts.push(paint(xf(lobe(1.6, 1, k * 2.1, 1.7, 0.2), Math.cos(a) * 2.3, 3.2, Math.sin(a) * 2.3, 1, 1, 1), [LEAF.light, LEAF.b][k % 2], { top: 0.8, seed: k }));
    }
    parts.push(paint(xf(lobe(2.4, 1, 3, 0.7), 0, 5.8, 0), LEAF.light, { top: 0.5 }));
    S.willow = { near: merge(parts), far: farTree(3.6, 4.2, 4.4, LEAF.light, 1.3), h: 8, kind: 'tree' };
  }
  // --- palm: leaning trunk + fronds
  {
    const parts = [];
    let x = 0;
    for (let k = 0; k < 6; k++) {
      const x1 = x + 0.18;
      parts.push(branch(x, k * 1.5, 0, x1, (k + 1) * 1.5, 0, 0.3 - k * 0.025, 0.28 - k * 0.025, linRGB(0.4, 0.33, 0.25)));
      x = x1;
    }
    for (let f = 0; f < 10; f++) {
      const a = (f / 10) * Math.PI * 2, tilt = 0.5 + (f % 3) * 0.18;
      const L = 3.4;
      const fr = new THREE.BufferGeometry();
      const v = [];
      const segs = 4;
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs, t1 = (i + 1) / segs;
        const p = (t) => [Math.cos(a) * L * t, 9 + Math.sin(tilt) * L * t * 0.6 - t * t * L * 0.55, Math.sin(a) * L * t];
        const w0 = 0.55 * Math.sin(Math.PI * (0.15 + t0 * 0.85)), w1 = 0.55 * Math.sin(Math.PI * (0.15 + t1 * 0.85));
        const nx = -Math.sin(a), nz = Math.cos(a);
        const A = p(t0), B = p(t1);
        v.push(A[0] - nx * w0, A[1], A[2] - nz * w0, A[0] + nx * w0, A[1], A[2] + nz * w0, B[0] + nx * w1, B[1], B[2] + nz * w1,
          A[0] - nx * w0, A[1], A[2] - nz * w0, B[0] + nx * w1, B[1], B[2] + nz * w1, B[0] - nx * w1, B[1], B[2] - nz * w1);
      }
      fr.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      fr.computeVertexNormals();
      parts.push(paint(fr, f % 2 ? LEAF.b : LEAF.a, { top: 0.4 }));
    }
    parts.push(paint(xf(new THREE.IcosahedronGeometry(0.5, 0), 1.1, 8.8, 0), linRGB(0.35, 0.25, 0.1)));
    S.palm = { near: merge(parts), far: merge([branch(0, 0, 0, 1.1, 9, 0, 0.3, 0.2, linRGB(0.4, 0.33, 0.25)), paint(xf(lobe(2.2, 0, 1, 0.45), 1.1, 9.2, 0), LEAF.a)]), h: 10, kind: 'tree' };
  }
  // --- shrub, hedge, flowers, grass, reed, rock (low species, no far LOD)
  S.shrub = { near: merge([paint(xf(lobe(0.8, 1, 1, 0.8), 0, 0.6, 0), LEAF.c, { top: 0.5 }), paint(xf(lobe(0.6, 1, 4, 0.8), 0.6, 0.45, 0.2), LEAF.a), paint(xf(lobe(0.55, 1, 7, 0.8), -0.5, 0.4, -0.3), LEAF.b)]), h: 1.3, kind: 'low' };
  {
    const g = new THREE.BoxGeometry(1, 1, 1, 3, 2, 1).translate(0, 0.5, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setY(i, y + Math.sin(x * 9.0) * 0.05 * y); p.setZ(i, p.getZ(i) * (1 - 0.18 * y)); }
    g.computeVertexNormals();
    S.hedge = { near: paint(g, LEAF.d, { top: 0.4, jitter: 0.18 }), h: 1, kind: 'low' };
  }
  {
    const parts = [];
    for (let k = 0; k < 9; k++) {
      const a = k * 2.4, r = 0.15 + (k % 4) * 0.15;
      parts.push(paint(xf(new THREE.IcosahedronGeometry(0.16, 0), Math.cos(a) * r, 0.32 + (k % 3) * 0.1, Math.sin(a) * r), [1, 1, 1], { top: 0 }));
      parts.push(branch(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(a) * r, 0.3 + (k % 3) * 0.1, Math.sin(a) * r, 0.02, 0.015, LEAF.c));
    }
    S.flower = { near: merge(parts), h: 0.5, kind: 'low', tinted: true };
  }
  {
    const parts = [];
    for (let k = 0; k < 7; k++) {
      const a = k * 2.2, r = 0.12 + (k % 3) * 0.1, lean = 0.25 + (k % 4) * 0.08;
      const blade = new THREE.ConeGeometry(0.08, 0.9 + (k % 3) * 0.3, 3, 1, true).translate(0, 0.5, 0).rotateZ(lean).rotateY(a);
      parts.push(paint(xf(blade, Math.cos(a) * r, 0, Math.sin(a) * r), [LEAF.light, LEAF.b, LEAF.a][k % 3], { top: 0.5 }));
    }
    S.grass = { near: merge(parts), h: 1, kind: 'low' };
    const rp = [];
    for (let k = 0; k < 6; k++) {
      const a = k * 2.5, r = 0.1 + (k % 3) * 0.12;
      const blade = new THREE.ConeGeometry(0.06, 2.2 + (k % 3) * 0.4, 3, 1, true).translate(0, 1.2, 0).rotateZ(0.1 + (k % 3) * 0.06).rotateY(a);
      rp.push(paint(xf(blade, Math.cos(a) * r, 0, Math.sin(a) * r), [LEAF.b, linRGB(0.3, 0.34, 0.14)][k % 2], { top: 0.4 }));
    }
    S.reed = { near: merge(rp), h: 2.4, kind: 'low' };
  }
  {
    let g = new THREE.IcosahedronGeometry(1, 1);
    g.deleteAttribute('uv'); g = mergeVertices(g);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 0.75 + 0.35 * Math.sin(x * 3.3) * Math.cos(z * 2.7 + y);
      p.setXYZ(i, x * n * 1.1, Math.max(y * n * 0.7, -0.2), z * n);
    }
    g.computeVertexNormals();
    S.rock = { near: paint(g.toNonIndexed(), linRGB(0.38, 0.37, 0.34), { top: 0.3, jitter: 0.2 }), h: 1, kind: 'rock', still: true };
  }
  return S;
}
function farTree(trunkH, r, cy, col, wide = 1, tall = 1) {
  return merge([paint(cyl(0.3, 0.2, trunkH, 4), BARK), paint(xf(lobe(r, 0, 1, 0.85 * tall), 0, cy, 0, wide, 1, wide), col, { top: 0.5 })]);
}

function vegMaterial(sway0, freq, sway) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = ENV.uTime;
    sh.uniforms.uWind = ENV.uWind;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float h = max(position.y - ${sway0.toFixed(2)}, 0.0);
          vec4 ip = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float ph = ip.x * 0.13 + ip.z * 0.07;
          float gust = 0.55 + 0.45 * sin(uTime * 0.21 + ip.x * 0.006 - ip.z * 0.004) + 0.3 * sin(uTime * 0.53 + ip.z * 0.011);
          float amp = (0.035 + 0.075 * uWind) * gust * ${sway.toFixed(2)};
          transformed.x += (sin(uTime * ${freq.toFixed(2)} + ph) + 0.4 * sin(uTime * ${(freq * 2.3).toFixed(2)} + ph * 2.0 + position.z)) * amp * h;
          transformed.z += cos(uTime * ${(freq * 0.85).toFixed(2)} + ph * 1.3) * amp * 0.8 * h;
        }`);
  };
  m.customProgramCacheKey = () => `veg-${sway0}-${freq}-${sway}`;
  return m;
}

export function createVegetation(scene) {
  const SP = makeSpecies();
  const mats = { tree: vegMaterial(2.6, 1.3, 1), low: vegMaterial(0.15, 2.4, 1.5), rock: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }) };
  const raw = {};
  for (const k of Object.keys(SP)) raw[k] = [];
  const palette = {
    // per-species tints (multiplied into vertex colours)
    green: [[1, 1, 1], [0.9, 1.05, 0.9], [1.1, 1.05, 0.85], [0.85, 0.95, 1], [1.15, 1.0, 0.8], [0.8, 0.95, 0.85]],
    autumn: [[1.5, 1.0, 0.45], [1.4, 0.75, 0.4], [1.25, 1.1, 0.5]],
    orn: [[1, 1, 1], [1.1, 0.8, 0.9], [0.95, 0.95, 1.1], [1.1, 0.95, 0.7]],
    flower: [[1.6, 0.2, 0.25], [1.5, 1.4, 0.2], [0.9, 0.4, 1.5], [1.6, 0.6, 0.15], [1.5, 1.5, 1.5], [0.5, 0.6, 1.6]],
  };
  const api = {
    SP, count: 0,
    // add an instance. s = overall scale, sy = vertical stretch
    add(sp, x, y, z, s = 1, sy = 1, rot = Math.random() * 6.28, tintId = -1, rnd = Math.random) {
      const t = SP[sp].tinted ? palette.flower[Math.floor(rnd() * palette.flower.length)]
        : sp === 'orn' ? palette.orn[Math.floor(rnd() * palette.orn.length)]
        : (SP[sp].kind === 'tree' && rnd() < 0.05 ? palette.autumn[Math.floor(rnd() * palette.autumn.length)] : palette.green[Math.floor(rnd() * palette.green.length)]);
      const j = 0.88 + rnd() * 0.24;
      raw[sp].push(x, y, z, s, sy, rot, t[0] * j, t[1] * j, t[2] * j);
      api.count++;
    },
    // bulk helpers: sync-able with a seeded rng
    finish(rng = Math.random) {
      api.groups = {};
      for (const [sp, a] of Object.entries(raw)) {
        const n = a.length / 9;
        if (!n) continue;
        const cells = new Map();
        for (let i = 0; i < n; i++) {
          const k = `${Math.floor(a[i * 9] / CELL)},${Math.floor(a[i * 9 + 2] / CELL)}`;
          if (!cells.has(k)) cells.set(k, []);
          cells.get(k).push(i);
        }
        const list = [];
        for (const [k, idx] of cells) {
          for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
          const m = new Float32Array(idx.length * 16), c = new Float32Array(idx.length * 3), pos = new Float32Array(idx.length * 3);
          idx.forEach((src, o) => {
            const b = src * 9;
            _q.setFromAxisAngle(_up, a[b + 5]);
            const sxz = a[b + 3], sh = a[b + 3] * a[b + 4];
            _m.compose(_p.set(a[b], a[b + 1], a[b + 2]), _q, _s.set(sxz, sh, sxz));
            m.set(_m.elements, o * 16);
            c[o * 3] = a[b + 6]; c[o * 3 + 1] = a[b + 7]; c[o * 3 + 2] = a[b + 8];
            pos[o * 3] = a[b]; pos[o * 3 + 1] = a[b + 1]; pos[o * 3 + 2] = a[b + 2];
          });
          const [ix, iz] = k.split(',').map(Number);
          list.push({ cx: (ix + 0.5) * CELL, cz: (iz + 0.5) * CELL, n: idx.length, m, c, pos });
        }
        const info = SP[sp];
        const matBase = info.kind === 'tree' ? mats.tree : info.kind === 'rock' ? mats.rock : mats.low;
        const capNear = Math.min(n, info.kind === 'tree' ? 3600 : 5000), capFar = info.far ? Math.min(n, 6500) : 0;
        const mk = (geo, cap, shadow) => {
          const mesh = new THREE.InstancedMesh(geo, matBase, Math.max(1, cap));
          mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3), 3);
          mesh.frustumCulled = false; mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.count = 0;
          scene.add(mesh);
          return mesh;
        };
        api.groups[sp] = { sp, list, info, near: mk(info.near, capNear, info.kind === 'tree'), far: capFar ? mk(info.far, capFar, false) : null, capNear, capFar };
      }
    },
    update(cam, camera, detailDist, shadowsOn = true) {
      if (!api.groups) return;
      // the packed selection only changes when the camera moves / turns: skip the refill (and the GPU re-upload) otherwise
      if (camera?.isCamera) {
        camera.getWorldDirection(_fw);
        if (_lastCam.distanceToSquared(cam) < 36 && _fw.dot(_lastFw) > 0.998 && _lastKey === detailDist + (shadowsOn ? 1 : 0)) return;
        _lastCam.copy(cam); _lastFw.copy(_fw); _lastKey = detailDist + (shadowsOn ? 1 : 0);
      }
      const f = Math.max(0.3, Math.min(1, detailDist / 700));
      // frustum (padded) for cell culling
      let fr = null;
      if (camera?.isCamera) {
        camera.updateMatrixWorld();
        fr = _fr.setFromProjectionMatrix(_pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      }
      for (const g of Object.values(api.groups)) {
        const info = g.info;
        const nearR = detailDist * (info.kind === 'tree' ? 0.34 : info.kind === 'rock' ? 0.45 : info.h < 0.7 ? 0.09 : 0.14);
        const farR = g.far ? detailDist * (info.kind === 'tree' ? 1.25 : 1.55) + Math.max(0, cam.y) * (info.kind === 'tree' ? 0.5 : 0.7) : 0;
        const reach = Math.max(nearR, farR);
        let nn = 0, nf = 0;
        const thinNear = info.kind === 'tree' ? Math.min(1, f * 1.25) : 1;
        const thinFar0 = f;
        for (const c of g.list) {
          const dx = c.cx - cam.x, dz = c.cz - cam.z;
          const dist = Math.hypot(dx, dz);
          if (dist - CELL * 0.75 > reach) continue;
          // far proxies thin out with distance (the haze hides the loss)
          const thinFar = dist > farR * 0.55 ? thinFar0 * (dist > farR * 0.8 ? 0.4 : 0.65) : thinFar0;
          if (fr) {
            _sph.center.set(c.cx, (info.h || 10) * 0.5, c.cz); _sph.radius = CELL * 0.75 + (info.h || 10) * 1.2;
            if (dist > CELL * 1.5 && !fr.intersectsSphere(_sph)) continue;
          }
          const inner = dist + CELL * 0.75 < nearR, outer = dist - CELL * 0.75 > nearR;
          if (inner) {
            const k = Math.min(c.n, Math.ceil(c.n * thinNear), g.capNear - nn);
            if (k > 0) { g.near.instanceMatrix.array.set(c.m.subarray(0, k * 16), nn * 16); g.near.instanceColor.array.set(c.c.subarray(0, k * 3), nn * 3); nn += k; }
          } else if (outer) {
            if (!g.far) continue;
            const k = Math.min(c.n, Math.ceil(c.n * thinFar), g.capFar - nf);
            if (k > 0) { g.far.instanceMatrix.array.set(c.m.subarray(0, k * 16), nf * 16); g.far.instanceColor.array.set(c.c.subarray(0, k * 3), nf * 3); nf += k; }
          } else {
            const lim = Math.ceil(c.n * thinNear);
            for (let i = 0; i < Math.min(c.n, Math.max(lim, g.far ? Math.ceil(c.n * thinFar) : 0)); i++) {
              const ddx = c.pos[i * 3] - cam.x, ddz = c.pos[i * 3 + 2] - cam.z;
              if (ddx * ddx + ddz * ddz < nearR * nearR) {
                if (i < lim && nn < g.capNear) { g.near.instanceMatrix.array.set(c.m.subarray(i * 16, i * 16 + 16), nn * 16); g.near.instanceColor.array.set(c.c.subarray(i * 3, i * 3 + 3), nn * 3); nn++; }
              } else if (g.far && nf < g.capFar && i < Math.ceil(c.n * thinFar)) {
                g.far.instanceMatrix.array.set(c.m.subarray(i * 16, i * 16 + 16), nf * 16); g.far.instanceColor.array.set(c.c.subarray(i * 3, i * 3 + 3), nf * 3); nf++;
              }
            }
          }
        }
        g.near.count = nn; upload(g.near, nn);
        g.near.castShadow = shadowsOn && info.kind === 'tree';
        if (g.far) { g.far.count = nf; upload(g.far, nf); }
      }
    },
  };
  return api;
}
const _fw = new THREE.Vector3(), _lastFw = new THREE.Vector3(1, 0, 0), _lastCam = new THREE.Vector3(1e9, 0, 0); let _lastKey = -1;
// upload only the packed part of the instance buffers
function upload(mesh, n) {
  for (const a of [mesh.instanceMatrix, mesh.instanceColor]) {
    a.clearUpdateRanges();
    a.addUpdateRange(0, Math.max(1, n) * a.itemSize);
    a.needsUpdate = true;
  }
}
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _sph = new THREE.Sphere();

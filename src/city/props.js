import { buildAmbient } from './ambient.js';
import * as THREE from 'three';
import { ENV } from '../shared.js';
import { canvas2d, tex } from '../gfx.js';
import { linRGB } from './geobuf.js';
import { LANE_W } from './layout.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Street furniture, traffic signals and vegetation — all instanced.
// ---------------------------------------------------------------------------
const up = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();

function colorGeo(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set(color, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
function merge(list) {
  let total = 0;
  for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    nrm.set(g.attributes.normal.array, o * 3);
    col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}
const T = (geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
  const g = geo.clone();
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
  return g;
};

// Coarse view culling for the instanced LOD pools: a cone around the view
// direction (the frustum's diagonal half-angle + ~26 deg of padding, so sun
// shadows from just off-screen and quick turns stay covered) plus a near
// radius drawn all around. Pools refill when the camera moves or turns.
const _fwd = new THREE.Vector3(), _refillFwd = new THREE.Vector3(0, 0, 0), _refillPos = new THREE.Vector3(1e9, 0, 0);
const view = { fx: 0, fy: 0, fz: -1, cos: -2, near2: 60 * 60 };
// returns true when the pools must refill (camera moved 20 m or turned ~10 deg)
function setView(camera, camPos) {
  if (camera?.isCamera) {
    camera.getWorldDirection(_fwd);
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.hypot(1, camera.aspect));
    view.cos = Math.cos(Math.min(Math.PI, half + 0.45));
  } else { _fwd.set(0, 0, -1); view.cos = -2; }
  view.fx = _fwd.x; view.fy = _fwd.y; view.fz = _fwd.z;
  const refill = _fwd.dot(_refillFwd) < 0.985 || camPos.distanceToSquared(_refillPos) > 20 * 20;
  if (refill) { _refillFwd.copy(_fwd); _refillPos.copy(camPos); }
  return refill;
}
function inView(dx, dy, dz) {
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 < view.near2 || view.cos <= -1) return true;
  return (dx * view.fx + dy * view.fy + dz * view.fz) > view.cos * Math.sqrt(d2);
}

// Instanced street props with distance LOD: only instances within `radius`
// of the camera (and inside the view cone) are packed into the draw.
const lodPools = [];
function instanced(geo, mat, list, { shadow = true, radius = 260 } = {}) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  const mats = list.map((e) => {
    _q.setFromAxisAngle(up, e.rot || 0);
    _s.setScalar(e.scale || 1);
    return new THREE.Matrix4().compose(_p.set(e.x, e.y || 0, e.z), _q, _s);
  });
  mats.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.count = list.length;
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  if (radius !== Infinity) lodPools.push({ mesh, list, mats, radius });
  return mesh;
}
let lodLast = new THREE.Vector3(1e9, 0, 0), lodScale = -1;
function updatePropLod(cam, scale, force) {
  if (!force && cam.distanceToSquared(lodLast) < 20 * 20) return;
  lodLast.copy(cam);
  lodScale = scale;
  for (const P of lodPools) {
    const r = P.radius * scale + Math.max(0, cam.y) * 0.5;
    const r2 = r * r;
    let n = 0;
    for (let i = 0; i < P.list.length; i++) {
      const e = P.list[i];
      const dx = e.x - cam.x, dz = e.z - cam.z;
      if (dx * dx + dz * dz < r2 && inView(dx, (e.y || 0) - cam.y, dz)) P.mesh.setMatrixAt(n++, P.mats[i]);
    }
    P.mesh.count = n;
    P.mesh.instanceMatrix.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// Sign atlas (4x2 tiles)
// ---------------------------------------------------------------------------
function signAtlas() {
  const S = 128;
  const [c, g] = canvas2d(S * 4, S * 2);
  g.fillStyle = '#444'; g.fillRect(0, 0, S * 4, S * 2);
  const tile = (i, fn) => { g.save(); g.translate((i % 4) * S, Math.floor(i / 4) * S); fn(); g.restore(); };
  tile(0, () => { // STOP
    g.fillStyle = '#b5121b'; g.beginPath();
    for (let k = 0; k < 8; k++) { const a = Math.PI / 8 + k * Math.PI / 4; g.lineTo(64 + Math.cos(a) * 60, 64 + Math.sin(a) * 60); }
    g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 5; g.stroke();
    g.fillStyle = '#fff'; g.font = 'bold 38px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('STOP', 64, 66);
  });
  tile(1, () => { // speed limit
    g.fillStyle = '#f2f2f2'; g.fillRect(14, 4, 100, 120); g.strokeStyle = '#111'; g.lineWidth = 4; g.strokeRect(18, 8, 92, 112);
    g.fillStyle = '#111'; g.font = 'bold 15px Arial'; g.textAlign = 'center'; g.fillText('SPEED', 64, 32); g.fillText('LIMIT', 64, 50);
    g.font = 'bold 48px Arial'; g.fillText('40', 64, 100);
  });
  tile(2, () => { // pedestrian crossing diamond
    g.fillStyle = '#e8c21a'; g.beginPath(); g.moveTo(64, 4); g.lineTo(124, 64); g.lineTo(64, 124); g.lineTo(4, 64); g.fill();
    g.strokeStyle = '#111'; g.lineWidth = 4; g.stroke();
    g.fillStyle = '#111'; g.beginPath(); g.arc(64, 36, 8, 0, 7); g.fill(); g.fillRect(58, 46, 12, 30);
    g.fillRect(52, 74, 8, 26); g.fillRect(68, 74, 8, 26);
  });
  tile(3, () => { // no parking
    g.fillStyle = '#f2f2f2'; g.fillRect(14, 4, 100, 120);
    g.strokeStyle = '#c4121b'; g.lineWidth = 9; g.beginPath(); g.arc(64, 64, 40, 0, 7); g.stroke();
    g.fillStyle = '#111'; g.font = 'bold 56px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('P', 64, 66);
    g.strokeStyle = '#c4121b'; g.beginPath(); g.moveTo(36, 36); g.lineTo(92, 92); g.stroke();
  });
  tile(4, () => { // one way
    g.fillStyle = '#111'; g.fillRect(0, 34, 128, 60);
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(10, 56); g.lineTo(84, 56); g.lineTo(84, 44); g.lineTo(118, 64); g.lineTo(84, 84); g.lineTo(84, 72); g.lineTo(10, 72); g.fill();
    g.fillStyle = '#111'; g.font = 'bold 16px Arial'; g.fillText('ONE WAY', 24, 69);
  });
  tile(5, () => { // street name
    g.fillStyle = '#0d5a2c'; g.fillRect(0, 40, 128, 48); g.strokeStyle = '#fff'; g.lineWidth = 3; g.strokeRect(4, 44, 120, 40);
    g.fillStyle = '#fff'; g.font = 'bold 22px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('STARK AV', 64, 65);
  });
  tile(6, () => { // bus stop
    g.fillStyle = '#1a4c9c'; g.fillRect(14, 4, 100, 120);
    g.fillStyle = '#fff'; g.font = 'bold 26px Arial'; g.textAlign = 'center'; g.fillText('BUS', 64, 46);
    g.fillRect(34, 60, 60, 36); g.fillStyle = '#1a4c9c'; g.fillRect(40, 66, 48, 14);
  });
  tile(7, () => { // keep right
    g.fillStyle = '#f2f2f2'; g.fillRect(14, 4, 100, 120);
    g.strokeStyle = '#111'; g.lineWidth = 10; g.beginPath(); g.moveTo(50, 100); g.lineTo(50, 50); g.lineTo(80, 30); g.stroke();
  });
  const t = tex(c, { repeat: false });
  return t;
}

// ---------------------------------------------------------------------------
// Ad atlas for rooftop billboards (4x2)
// ---------------------------------------------------------------------------
function adAtlas() {
  const W = 512, H = 224;
  const [c, g] = canvas2d(W * 4, H * 2);
  const ads = [
    ['STARK', 'INDUSTRIES', '#0c1622', '#6fe3ff', '#ffc857'],
    ['OSCORP', 'BIOTECH', '#101a10', '#7dffa8', '#eaffea'],
    ['ROXXON', 'ENERGY', '#1a0d08', '#ff9a3c', '#ffd9a0'],
    ['NEXUS', 'NIGHTCLUB', '#140820', '#c46fff', '#ff6fd8'],
    ['HAMMER', 'TECH', '#181018', '#ff4d6d', '#ffd0d8'],
    ['BURGER', '24H DRIVE-IN', '#1c0810', '#ff5370', '#ffd9a0'],
    ['AIR TAXI', '↑ SKYPORT', '#0a141c', '#ffe066', '#ffffff'],
    ['GAMMA', 'FITNESS', '#0c1a14', '#9dff6f', '#eaffd6'],
  ];
  ads.forEach(([t1, t2, bg, c1, c2], i) => {
    g.save();
    g.translate((i % 4) * W, Math.floor(i / 4) * H);
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, bg); grad.addColorStop(1, '#020305');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    g.strokeStyle = c1; g.lineWidth = 8; g.strokeRect(10, 10, W - 20, H - 20);
    g.shadowColor = c1; g.shadowBlur = 24; g.fillStyle = c1;
    g.font = `900 ${t1.length > 6 ? 76 : 92}px Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(t1, W / 2, H / 2 - 20);
    g.shadowBlur = 10; g.fillStyle = c2; g.font = '600 32px Arial';
    g.fillText(t2, W / 2, H / 2 + 56);
    g.restore();
  });
  return tex(c, { repeat: false });
}

// ---------------------------------------------------------------------------
export function buildProps(layout, roads, buildings, landmarks, scene, rng, quality) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.55 });
  const dark = linRGB(0.12, 0.13, 0.14), steel = linRGB(0.35, 0.37, 0.4), conc = linRGB(0.5, 0.5, 0.48);
  const yellow = linRGB(0.85, 0.65, 0.1), red = linRGB(0.6, 0.06, 0.04), wood = linRGB(0.42, 0.28, 0.16);
  const SW = 0.15; // sidewalk height
  // keep the Stark Tower entrance walk clear of street furniture
  const st = buildings.stark;
  const clear = (p) => !(st && Math.abs(p.x - st.cx) < 7.5 && p.z > st.cz + 22 && p.z < st.cz + 42);

  // ---------------- street lamps ----------------
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.14, 8, 6, 1, true);
  const armCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 7.6, 0), new THREE.Vector3(0, 8.6, -0.6), new THREE.Vector3(0, 8.4, -2.3));
  const armGeo = new THREE.TubeGeometry(armCurve, 5, 0.06, 4);
  const headGeo = new THREE.BoxGeometry(0.42, 0.16, 0.9);
  const lampSingle = merge([
    colorGeo(T(poleGeo, 0, 4, 0), dark), colorGeo(T(armGeo, 0, 0, 0), dark),
    colorGeo(T(headGeo, 0, 8.35, -2.5), dark),
    colorGeo(T(new THREE.CylinderGeometry(0.22, 0.28, 0.7, 8), 0, 0.35, 0), dark),
  ]);
  const lampDouble = merge([
    colorGeo(T(poleGeo, 0, 4, 0), dark), colorGeo(T(armGeo, 0, 0, 0), dark), colorGeo(T(armGeo, 0, 0, 0, 0, Math.PI), dark),
    colorGeo(T(headGeo, 0, 8.35, -2.5), dark), colorGeo(T(headGeo, 0, 8.35, 2.5), dark),
  ]);
  const lensGeo = new THREE.BoxGeometry(0.34, 0.04, 0.78);
  lensGeo.translate(0, 8.25, -2.5);
  const lensGeo2 = lensGeo.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI));
  const lensMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.78, 0.48) });
  lensMat.onBeforeCompile = (sh) => {
    sh.uniforms.uCityLights = ENV.uCityLights;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uCityLights;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * mix(0.25, 7.0, uCityLights), opacity );');
  };
  const singles = roads.lamps.filter((l) => l.kind === 'side' && clear(l)).map((l) => ({ x: l.x, y: SW, z: l.z, rot: l.yaw }));
  const doubles = roads.lamps.filter((l) => l.kind === 'median').map((l) => ({ x: l.x, y: 0.3, z: l.z, rot: l.yaw }));
  scene.add(instanced(lampSingle, mat, singles));
  scene.add(instanced(lampDouble, mat, doubles));
  scene.add(instanced(lensGeo, lensMat, singles, { shadow: false, radius: 900 }));
  scene.add(instanced(lensGeo, lensMat, doubles, { shadow: false, radius: 900 }));
  scene.add(instanced(lensGeo2, lensMat, doubles, { shadow: false, radius: 900 }));

  // medians: raised concrete islands with grass on avenues
  const medians = [];
  for (const seg of layout.segments) {
    if (seg.bridge) continue;
    if (!seg.road.median) continue;
    const len = seg.length - 12;
    if (len < 4) continue;
    const mid = (seg.s0 + seg.s1) / 2;
    medians.push(seg.axis === 'ns' ? { x: seg.x, z: mid, rot: 0, len, w: seg.road.median } : { x: mid, z: seg.z, rot: Math.PI / 2, len, w: seg.road.median });
  }
  {
    const geo = merge([
      colorGeo(new THREE.BoxGeometry(1, 0.3, 1).translate(0, 0.15, 0), conc),
      colorGeo(new THREE.BoxGeometry(0.75, 0.02, 0.98).translate(0, 0.31, 0), linRGB(0.12, 0.22, 0.06)),
    ]);
    const mesh = new THREE.InstancedMesh(geo, mat, medians.length);
    medians.forEach((m, i) => {
      _q.setFromAxisAngle(up, m.rot);
      mesh.setMatrixAt(i, _m.compose(_p.set(m.x, 0, m.z), _q, _s.set(m.w, 1, m.len)));
    });
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // ---------------- traffic signals ----------------
  const heads = [];   // {x,y,z,rot,node,axis}
  const signalPoles = [];
  const pedHeads = [];
  for (const n of layout.nodes) {
    if (n.type !== 'signal') continue;
    // approaches: direction of travel d, signal on the far side
    const appr = [
      { axis: 'ns', dir: 1, road: n.ns }, { axis: 'ns', dir: -1, road: n.ns },
      { axis: 'ew', dir: 1, road: n.ew }, { axis: 'ew', dir: -1, road: n.ew },
    ];
    for (const a of appr) {
      const r = a.road;
      const laneC = r.median / 2 + (r.lanes * LANE_W) / 2;
      let px, pz, hx, hz, rot;
      if (a.axis === 'ns') {
        // travelling +z: right side is -x; signal sits past the junction (z + hz)
        const side = -a.dir;
        pz = n.z + a.dir * (n.hz + 1.6);
        px = n.x + side * (n.hx + 1.4);
        hx = n.x + side * laneC; hz = pz;
        rot = a.dir > 0 ? 0 : Math.PI;   // face the approaching driver
      } else {
        const side = a.dir;
        px = n.x + a.dir * (n.hx + 1.6);
        pz = n.z + side * (n.hz + 1.4);
        hz = n.z + side * laneC; hx = px;
        rot = a.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
      }
      signalPoles.push({ px, pz, hx, hz });
      heads.push({ x: hx, z: hz, rot, node: n, axis: a.axis });
      pedHeads.push({ x: px, z: pz, rot: rot + Math.PI / 2, node: n, axis: a.axis === 'ns' ? 'ew' : 'ns' });
    }
  }
  {
    // poles + mast arms as merged per-instance beams
    const poleG = colorGeo(new THREE.CylinderGeometry(0.12, 0.16, 7, 8).translate(0, 3.5, 0), steel);
    const poleMesh = new THREE.InstancedMesh(poleG, mat, signalPoles.length);
    const armG = colorGeo(new THREE.CylinderGeometry(0.08, 0.1, 1, 6).rotateZ(Math.PI / 2).translate(0.5, 0, 0), steel);
    const armMesh = new THREE.InstancedMesh(armG, mat, signalPoles.length);
    signalPoles.forEach((s, i) => {
      poleMesh.setMatrixAt(i, _m.makeTranslation(s.px, SW, s.pz));
      const dx = s.hx - s.px, dz = s.hz - s.pz;
      const len = Math.hypot(dx, dz);
      _q.setFromAxisAngle(up, -Math.atan2(dz, dx));
      armMesh.setMatrixAt(i, _m.compose(_p.set(s.px, 6.8, s.pz), _q, _s.set(Math.max(0.5, len), 1, 1)));
    });
    poleMesh.castShadow = armMesh.castShadow = true;
    scene.add(poleMesh, armMesh);
    // signal head housings with visors
    const housing = merge([
      colorGeo(new THREE.BoxGeometry(0.42, 1.2, 0.3), linRGB(0.06, 0.07, 0.06)),
      ...[0.36, 0, -0.36].map((y) => colorGeo(new THREE.BoxGeometry(0.36, 0.05, 0.25).translate(0, y + 0.16, -0.26), linRGB(0.05, 0.05, 0.05))),
      colorGeo(new THREE.BoxGeometry(0.7, 1.45, 0.04).translate(0, 0, 0.17), linRGB(0.1, 0.1, 0.1)),
    ]);
    housing.translate(0, 6.1, 0);
    scene.add(instanced(housing, mat, heads.map((h) => ({ ...h, y: 0 })), { radius: 300 }));
  }
  // lenses: 3 per head, colour driven by the controller
  const lensMeshGeo = new THREE.CircleGeometry(0.13, 8).rotateY(Math.PI);
  const lens = new THREE.InstancedMesh(lensMeshGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), heads.length * 3);
  const lensIdx = [];
  heads.forEach((h, i) => {
    _q.setFromAxisAngle(up, h.rot);
    for (let k = 0; k < 3; k++) {
      const off = new THREE.Vector3(0, 6.1 + 0.36 - k * 0.36, -0.16).applyQuaternion(_q);
      lens.setMatrixAt(i * 3 + k, _m.compose(_p.set(h.x + off.x, off.y, h.z + off.z), _q, _s.set(1, 1, 1)));
    }
    lensIdx.push(i * 3);
  });
  lens.instanceMatrix.needsUpdate = true;
  lens.setColorAt(0, new THREE.Color());
  scene.add(lens);
  // pedestrian signals
  const pedGeo = new THREE.BoxGeometry(0.34, 0.34, 0.06);
  const ped = new THREE.InstancedMesh(pedGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), Math.max(1, pedHeads.length));
  pedHeads.forEach((h, i) => {
    _q.setFromAxisAngle(up, h.rot);
    ped.setMatrixAt(i, _m.compose(_p.set(h.x, 2.9, h.z), _q, _s.set(1, 1, 1)));
  });
  ped.setColorAt(0, new THREE.Color());
  scene.add(ped);

  // ---------------- signs ----------------
  const atlas = signAtlas();
  const signMat = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide });
  const signTypes = [[], [], [], [], [], [], [], []];
  for (const n of layout.nodes) {
    if (n.type === 'stop') {
      for (const [dx, dz, rot] of [[-1, -1, Math.PI], [1, 1, 0], [-1, 1, Math.PI / 2], [1, -1, -Math.PI / 2]]) {
        signTypes[0].push({ x: n.x + dx * (n.hx + 1.2), z: n.z + dz * (n.hz + 1.2), rot });
      }
    }
    if (n.type === 'signal' && rng() < 0.7) signTypes[5].push({ x: n.x - n.hx - 1.4, z: n.z + n.hz + 1.6, rot: 0, h: 5.4 });
  }
  for (const seg of layout.segments) {
    if (seg.bridge) continue;
    if (seg.length < 60) continue;
    const t = rng();
    const type = seg.road.type === 'street' ? (t < 0.4 ? 3 : t < 0.6 ? 4 : t < 0.8 ? 1 : 2) : (t < 0.5 ? 1 : t < 0.7 ? 2 : 7);
    const s = seg.s0 + 12;
    const off = seg.road.width / 2 + 0.6;
    if (seg.axis === 'ns') signTypes[type].push({ x: seg.x - off, z: s, rot: 0 });
    else signTypes[type].push({ x: s, z: seg.z + off, rot: -Math.PI / 2 });
  }
  const signPoleG = colorGeo(new THREE.CylinderGeometry(0.04, 0.04, 2.8, 6).translate(0, 1.4, 0), linRGB(0.5, 0.52, 0.55));
  const allSigns = signTypes.flat();
  scene.add(instanced(signPoleG, mat, allSigns.map((s) => ({ ...s, y: SW }))));
  signTypes.forEach((list, i) => {
    if (!list.length) return;
    const g = new THREE.PlaneGeometry(0.75, 0.75);
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, ((i % 4) + uv.getX(k)) / 4, 1 - (Math.floor(i / 4) + (1 - uv.getY(k))) / 2);
    g.translate(0, 2.55, -0.06);
    scene.add(instanced(g, signMat, list.map((s) => ({ ...s, y: SW + (s.h ? s.h - 2.55 : 0) }))));
  });

  // ---------------- bus stops, benches, bins, hydrants, bollards ----------------
  const busStops = [], benches = [], bins = [], hydrants = [], bollards = [];
  for (const seg of layout.segments) {
    if (seg.bridge) continue;
    const r = seg.road;
    const off = r.width / 2 + 2.6;
    if ((r.type === 'avenue' || r.type === 'boulevard') && seg.length > 70 && rng() < 0.45) {
      const s = seg.s0 + seg.length * (0.3 + rng() * 0.4);
      const side = rng() < 0.5 ? -1 : 1;
      if (seg.axis === 'ns') busStops.push({ x: seg.x + side * off, z: s, rot: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
      else busStops.push({ x: s, z: seg.z + side * off, rot: side > 0 ? Math.PI : 0 });
    }
    for (let s = seg.s0 + 8; s < seg.s1 - 8; s += 9 + rng() * 14) {
      const side = rng() < 0.5 ? -1 : 1;
      const t = rng();
      const o = r.width / 2 + 1.3;
      const pt = seg.axis === 'ns' ? { x: seg.x + side * o, z: s, rot: side > 0 ? -Math.PI / 2 : Math.PI / 2 } : { x: s, z: seg.z + side * o, rot: side > 0 ? Math.PI : 0 };
      if (t < 0.25) benches.push(pt);
      else if (t < 0.5) bins.push(pt);
      else if (t < 0.62) hydrants.push(pt);
      else if (t < 0.75 && r.type !== 'street') bollards.push(pt);
    }
  }
  for (const list of [busStops, benches, bins, hydrants, bollards]) {
    for (let i = list.length - 1; i >= 0; i--) if (!clear(list[i])) list.splice(i, 1);
  }
  const shelter = merge([
    colorGeo(new THREE.BoxGeometry(4.2, 0.12, 1.8).translate(0, 2.6, 0), steel),
    ...[-2, 2].map((x) => colorGeo(new THREE.BoxGeometry(0.08, 2.6, 0.08).translate(x, 1.3, 0.8), steel)),
    ...[-2, 2].map((x) => colorGeo(new THREE.BoxGeometry(0.08, 2.6, 0.08).translate(x, 1.3, -0.8), steel)),
    colorGeo(new THREE.BoxGeometry(4, 2.3, 0.03).translate(0, 1.35, 0.82), linRGB(0.35, 0.45, 0.5)),
    colorGeo(new THREE.BoxGeometry(0.03, 2.3, 1.5).translate(-2, 1.35, 0), linRGB(0.35, 0.45, 0.5)),
    colorGeo(new THREE.BoxGeometry(2.4, 0.08, 0.45).translate(0.4, 0.5, 0.45), wood),
    colorGeo(new THREE.BoxGeometry(0.05, 1.8, 1.4).translate(2.02, 1.3, 0), linRGB(0.95, 0.9, 0.8)),
  ]);
  scene.add(instanced(shelter, mat, busStops.map((b) => ({ ...b, y: SW }))));
  // backlit ad panel glows at night
  const adPanel = new THREE.BoxGeometry(0.02, 1.6, 1.25).translate(2.05, 1.3, 0);
  scene.add(instanced(adPanel, lensMat, busStops.map((b) => ({ ...b, y: SW })), { shadow: false }));
  const bench = merge([
    colorGeo(new THREE.BoxGeometry(1.8, 0.06, 0.45).translate(0, 0.45, 0), wood),
    colorGeo(new THREE.BoxGeometry(1.8, 0.4, 0.05).translate(0, 0.75, 0.22).rotateX(-0.12), wood),
    ...[-0.8, 0.8].map((x) => colorGeo(new THREE.BoxGeometry(0.06, 0.45, 0.45).translate(x, 0.22, 0), dark)),
  ]);
  scene.add(instanced(bench, mat, benches.map((b) => ({ ...b, y: SW }))));
  const bin = merge([
    colorGeo(new THREE.CylinderGeometry(0.28, 0.24, 0.9, 10).translate(0, 0.45, 0), linRGB(0.1, 0.22, 0.14)),
    colorGeo(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 10).translate(0, 0.92, 0), dark),
  ]);
  scene.add(instanced(bin, mat, bins.map((b) => ({ ...b, y: SW }))));
  const hydrant = merge([
    colorGeo(new THREE.CylinderGeometry(0.13, 0.16, 0.65, 10).translate(0, 0.33, 0), red),
    colorGeo(new THREE.SphereGeometry(0.14, 10, 6).translate(0, 0.66, 0), red),
    colorGeo(new THREE.CylinderGeometry(0.05, 0.05, 0.42, 6).rotateZ(Math.PI / 2).translate(0, 0.45, 0), yellow),
  ]);
  scene.add(instanced(hydrant, mat, hydrants.map((b) => ({ ...b, y: SW }))));
  const bollard = merge([colorGeo(new THREE.CylinderGeometry(0.11, 0.12, 0.9, 8).translate(0, 0.45, 0), dark)]);
  scene.add(instanced(bollard, mat, bollards.map((b) => ({ ...b, y: SW }))));

  // ---------------- trees ----------------
  const trees = [];
  for (const b of layout.blocks) {
    if (b.rural) continue;
    const street = b.zone === 'residential' || b.zone === 'midtown' || b.zone === 'plazaSmall' || b.zone === 'suburb' || b.zone === 'tech' || b.zone === 'riverside' || b.zone === 'cultural' || b.zone === 'northbank' || (b.zone === 'commercial' && rng() < 0.5);
    if (street) {
      // street trees along the sidewalk, 1.8 m from the curb
      const inset = 1.9;
      const edges = [
        [b.x0 + inset, b.z0 + inset, b.x1 - inset, b.z0 + inset], [b.x0 + inset, b.z1 - inset, b.x1 - inset, b.z1 - inset],
        [b.x0 + inset, b.z0 + inset, b.x0 + inset, b.z1 - inset], [b.x1 - inset, b.z0 + inset, b.x1 - inset, b.z1 - inset],
      ];
      for (const [x0, z0, x1, z1] of edges) {
        const len = Math.hypot(x1 - x0, z1 - z0);
        for (let t = 9; t < len - 9; t += 11 + rng() * 4) {
          const k = t / len;
          trees.push({ x: x0 + (x1 - x0) * k, z: z0 + (z1 - z0) * k, y: SW, scale: 0.8 + rng() * 0.45, rot: rng() * 6.28 });
        }
      }
    }
    if (b.zone === 'park' || b.zone === 'plazaSmall' || b.zone === 'plaza') {
      const ix0 = b.x0 + b.sidewalk + 3, ix1 = b.x1 - b.sidewalk - 3, iz0 = b.z0 + b.sidewalk + 3, iz1 = b.z1 - b.sidewalk - 3;
      const dens = b.zone === 'park' ? 1 / 90 : 1 / 260;
      const cnt = Math.floor((ix1 - ix0) * (iz1 - iz0) * dens);
      for (let i = 0; i < cnt; i++) {
        const x = ix0 + rng() * (ix1 - ix0), z = iz0 + rng() * (iz1 - iz0);
        if (b.zone === 'plaza' && Math.hypot(x, z) < 45) continue;
        trees.push({ x, z, y: SW, scale: 0.9 + rng() * 0.7, rot: rng() * 6.28 });
        if (b.zone === 'park' && rng() < 0.15) benches.push({ x: x + 3, z, rot: rng() * 6.28 });
      }
    }
  }
  if (layout.tunnel?.trees) for (const t of layout.tunnel.trees) trees.push({ ...t, scale: 0.9, rot: 0 });
  // courtyard, garden, roof-terrace and campus trees placed by the building archetypes
  const inner = (buildings.roofTrees || []).map((t) => ({ ...t }));
  const treeSys = buildTrees([...trees.filter(clear), ...inner], scene, rng);
  const ambient = buildAmbient(buildings, scene);

  // ---------------- billboards (rooftop) ----------------
  if (buildings.billboards.length) {
    const atlasAd = adAtlas();
    const geos = [];
    for (const b of buildings.billboards) {
      const i = Math.floor(rng() * 8);
      const g = new THREE.PlaneGeometry(b.w, b.h);
      const uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, ((i % 4) + uv.getX(k)) / 4, 1 - (Math.floor(i / 4) + (1 - uv.getY(k))) / 2);
      g.rotateY(b.rot);
      g.translate(b.x, b.y, b.z);
      const back = new THREE.PlaneGeometry(b.w, b.h).rotateY(b.rot + Math.PI).translate(b.x, b.y, b.z);
      back.attributes.uv.array.fill(0.001);
      geos.push(g, back);
    }
    let total = 0;
    for (const g of geos) total += g.index.count;
    const merged = new THREE.BufferGeometry();
    const pos = [], nrm = [], uvs = [];
    for (const g of geos) {
      const ng = g.toNonIndexed();
      pos.push(...ng.attributes.position.array); nrm.push(...ng.attributes.normal.array); uvs.push(...ng.attributes.uv.array);
    }
    void total;
    merged.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    const bm = new THREE.MeshStandardMaterial({ map: atlasAd, emissiveMap: atlasAd, emissive: 0xffffff, emissiveIntensity: 1.5, roughness: 0.6 });
    bm.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = ENV.uNight;
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= mix(0.15, 1.0, uNight);');
    };
    const mesh = new THREE.Mesh(merged, bm);
    scene.add(mesh);
  }

  // ---------------- searchlights (night only) ----------------
  const searchlights = [];
  {
    const coneGeo = new THREE.ConeGeometry(22, 420, 20, 1, true);
    coneGeo.translate(0, -210, 0);
    coneGeo.rotateX(Math.PI);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xbfd8ff, transparent: true, opacity: 0.0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    for (const roof of buildings.searchlightRoofs.slice(0, 4)) {
      const pivot = new THREE.Group();
      pivot.position.copy(roof);
      const beam = new THREE.Mesh(coneGeo, coneMat);
      beam.rotation.x = 0.35;
      pivot.add(beam);
      scene.add(pivot);
      searchlights.push({ pivot, speed: 0.1 + rng() * 0.1, phase: rng() * 9 });
    }
    searchlights.mat = coneMat;
  }

  return {
    signals: { heads, lens, lensIdx, ped, pedHeads },
    trees: treeSys, searchlights, busStops, benches,
    update(dt, elapsed, camPos, camera) {
      const refill = setView(camera, camPos);
      const sc = quality.p.detailDist / 760;
      treeSys.update(camPos, quality.p.detailDist, refill || sc !== lodScale);
      updatePropLod(camPos, sc, refill || sc !== lodScale);
      const night = ENV.uNight.value;
      searchlights.mat.opacity = 0.05 * night;
      for (const s of searchlights) s.pivot.rotation.y = elapsed * s.speed + s.phase;
      ambient.update(dt, elapsed, camPos);
    },
  };
}

// ---------------------------------------------------------------------------
// Trees: trunk + clustered displaced-icosahedron canopy, wind sway in the
// vertex shader, near/far LOD swap.
// ---------------------------------------------------------------------------
function canopyBlob(r, detail, seed) {
  let g = new THREE.IcosahedronGeometry(r, detail);
  g.deleteAttribute('uv');
  g = mergeVertices(g);   // shared vertices -> smooth canopy normals
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 0.78 + 0.32 * Math.sin(x * 3.1 + seed) * Math.cos(z * 2.7 + seed * 1.3) * Math.sin(y * 2.3 + seed * 0.7);
    p.setXYZ(i, x * n, y * n * 0.85, z * n);
  }
  g.computeVertexNormals();
  return g;
}

function buildTrees(list, scene, rng) {
  const bark = linRGB(0.25, 0.18, 0.12);
  const leafA = linRGB(0.18, 0.32, 0.1), leafB = linRGB(0.26, 0.36, 0.12), leafC = linRGB(0.14, 0.26, 0.12);
  const variants = [0, 1, 2].map((v) => {
    const parts = [colorGeo(new THREE.CylinderGeometry(0.14, 0.26, 4.2, 6, 1, true).translate(0, 2.1, 0), bark)];
    const cols = [leafA, leafB, leafC];
    for (let k = 0; k < 4 + v; k++) {
      const a = (k / (4 + v)) * Math.PI * 2 + v;
      const r = 1.6 + ((k * 7 + v * 3) % 5) * 0.25;
      const blob = canopyBlob(r, 1, k * 1.7 + v * 5);
      blob.translate(Math.cos(a) * 1.3, 5.2 + (k % 2) * 0.8, Math.sin(a) * 1.3);
      parts.push(colorGeo(blob, cols[(k + v) % 3]));
    }
    const top = canopyBlob(2.0, 1, v * 9);
    top.translate(0, 6.6, 0);
    parts.push(colorGeo(top, cols[v % 3]));
    // branches
    for (let k = 0; k < 3; k++) {
      const a = k * 2.1 + v;
      const br = new THREE.CylinderGeometry(0.05, 0.09, 2.2, 5).rotateZ(0.8).rotateY(a).translate(Math.cos(a) * 0.6, 4.4, -Math.sin(a) * 0.6);
      parts.push(colorGeo(br, bark));
    }
    return merge(parts);
  });
  const far = merge([
    colorGeo(new THREE.CylinderGeometry(0.15, 0.25, 4.2, 4).translate(0, 2.1, 0), bark),
    colorGeo(canopyBlob(3.1, 0, 1).translate(0, 5.8, 0), leafA),
  ]);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = ENV.uTime;
    sh.uniforms.uWind = { value: 1 };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float h = max(position.y - 3.0, 0.0);
          vec4 ip = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float ph = ip.x * 0.13 + ip.z * 0.07;
          transformed.x += sin(uTime * 1.3 + ph) * 0.05 * h;
          transformed.z += cos(uTime * 1.1 + ph * 1.3) * 0.04 * h;
        }`);
  };
  mat.customProgramCacheKey = () => 'tree-v1';
  const groups = [0, 1, 2].map(() => []);
  list.forEach((t, i) => groups[i % 3].push(t));
  const near = groups.map((g, v) => {
    const m = new THREE.InstancedMesh(variants[v], mat, Math.max(1, g.length));
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    scene.add(m);
    return { mesh: m, list: g };
  });
  const farMesh = new THREE.InstancedMesh(far, mat, Math.max(1, list.length));
  farMesh.frustumCulled = false;
  farMesh.castShadow = false;
  scene.add(farMesh);
  const mats = list.map((t) => new THREE.Matrix4().compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion().setFromAxisAngle(up, t.rot), new THREE.Vector3(t.scale, t.scale, t.scale)));
  const idx = new Map(list.map((t, i) => [t, i]));
  let last = new THREE.Vector3(1e9, 0, 0);
  void rng;
  return {
    count: list.length,
    update(cam, radius, force) {
      if (!force && cam.distanceToSquared(last) < 25 * 25) return false;
      last.copy(cam);
      const r2 = (radius * 0.32) ** 2;
      // far billboards stop at ~2.4x the detail radius (fog/size hide them)
      const f2 = (radius * 2.4 + Math.max(0, cam.y)) ** 2;
      let nf = 0;
      for (const g of near) {
        let n = 0;
        for (const t of g.list) {
          const dx = t.x - cam.x, dz = t.z - cam.z, dy = (cam.y - t.y) * 0.6;
          const d2 = dx * dx + dz * dz + dy * dy;
          if (d2 > f2 || !inView(dx, t.y - cam.y, dz)) continue;
          if (d2 < r2) g.mesh.setMatrixAt(n++, mats[idx.get(t)]);
          else farMesh.setMatrixAt(nf++, mats[idx.get(t)]);
        }
        g.mesh.count = n;
        g.mesh.instanceMatrix.needsUpdate = true;
      }
      farMesh.count = nf;
      farMesh.instanceMatrix.needsUpdate = true;
      return true;
    },
  };
}

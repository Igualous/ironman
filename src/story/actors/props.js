import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import { pbr, worldBox } from '../stage.js';

// ---------------------------------------------------------------------------
// Story props: military vehicles, cave workshop furniture, crates, barrels,
// the Stark missile. Rounded/lathed shapes over PBR texture sets; each prop
// merges per material to stay cheap.
// ---------------------------------------------------------------------------
const M = {};
function mat(key, fn) { if (!M[key]) M[key] = fn(); return M[key]; }
export const mats = {
  tan: () => mat('tan', () => pbr('steel', { color: 0xc9b48a, metalness: 0.35, roughness: 0.75, scale: 2 })),
  olive: () => mat('olive', () => pbr('steel', { color: 0x6c6a4a, metalness: 0.4, roughness: 0.7, scale: 2 })),
  rustCar: () => mat('rustCar', () => pbr('rust', { color: 0xb0a08a, scale: 2 })),
  white: () => mat('white', () => pbr('steel', { color: 0xd8d6cc, metalness: 0.3, roughness: 0.55, scale: 2 })),
  rubber: () => mat('rubber', () => new THREE.MeshStandardMaterial({ color: 0x161514, roughness: 0.92 })),
  rim: () => mat('rim', () => new THREE.MeshStandardMaterial({ color: 0x5a5648, roughness: 0.5, metalness: 0.8 })),
  glass: () => mat('glass', () => new THREE.MeshPhysicalMaterial({ color: 0x1a2228, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.55, side: THREE.DoubleSide })),
  dark: () => mat('dark', () => new THREE.MeshStandardMaterial({ color: 0x222120, roughness: 0.55, metalness: 0.7 })),
  gun: () => mat('gun', () => new THREE.MeshStandardMaterial({ color: 0x1c1c1b, roughness: 0.4, metalness: 0.9 })),
  wood: () => mat('wood', () => pbr('wood', { scale: 1.2 })),
  crate: () => mat('crate', () => pbr('wood', { color: 0x9a8a68, scale: 1.0 })),
  crateGreen: () => mat('crateGreen', () => pbr('steel', { color: 0x4e5a3c, metalness: 0.3, roughness: 0.7, scale: 1 })),
  steel: () => mat('steel', () => pbr('steel', { scale: 1.5 })),
  rust: () => mat('rust', () => pbr('rust', { scale: 1.5 })),
  iron: () => mat('iron', () => pbr('iron', { scale: 1.2, color: 0x9a9690 })),
  canvas: () => mat('canvas', () => pbr('fabric', { color: 0x8a7e60, scale: 0.8, side: THREE.DoubleSide })),
  sand: () => mat('sandbag', () => pbr('fabric', { color: 0xb09a72, scale: 0.6 })),
  seat: () => mat('seat', () => pbr('fabric', { color: 0x3a3428, scale: 0.4 })),
  stark: () => mat('stark', () => new THREE.MeshStandardMaterial({ color: 0xe8e6e0, roughness: 0.35, metalness: 0.4 })),
  bulb: () => mat('bulb', () => new THREE.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0xffc070, emissiveIntensity: 4 })),
  red: () => mat('red', () => new THREE.MeshStandardMaterial({ color: 0x8a1a12, roughness: 0.5, metalness: 0.3 })),
};

// merge a list of [geometry, material, matrix] into one group (per material)
export function assemble(parts, { cast = true } = {}) {
  const by = new Map();
  for (const [g, m, mx] of parts) {
    if (!by.has(m)) by.set(m, []);
    let gg = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(gg.attributes)) if (!['position', 'normal', 'uv'].includes(k)) gg.deleteAttribute(k);
    if (!gg.attributes.uv) gg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(gg.attributes.position.count * 2), 2));
    if (mx) gg.applyMatrix4(mx);
    by.get(m).push(gg);
  }
  const grp = new THREE.Group();
  for (const [m, list] of by) {
    const mesh = new THREE.Mesh(mergeGeometries(list), m);
    mesh.castShadow = cast; mesh.receiveShadow = true;
    grp.add(mesh);
  }
  return grp;
}
const T = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const rbox = (w, h, d, e = 0.25) => superEllipsoid(w / 2, h / 2, d / 2, e, e, 16, 10);

function wheel(r = 0.45, w = 0.32) {
  const tire = lathe([[r * 0.6, -w / 2], [r * 0.92, -w / 2], [r, -w * 0.35], [r, w * 0.35], [r * 0.92, w / 2], [r * 0.6, w / 2]], 24);
  tire.rotateZ(Math.PI / 2);
  const rim = lathe([[0, -w * 0.42], [r * 0.6, -w * 0.42], [r * 0.6, w * 0.3], [r * 0.2, w * 0.38], [0, w * 0.38]], 16);
  rim.rotateZ(Math.PI / 2);
  return [tire, rim];
}

// ---------------- HMMWV-style humvee (doors open-able for M1) ----------------
export function humvee({ color = 'tan', turret = true } = {}) {
  const P = [];
  const body = mats[color]();
  // lower hull, hood, cabin, rear bed
  P.push([rbox(2.2, 0.75, 4.6, 0.18), body, T(0, 0.95, 0)]);
  P.push([rbox(2.1, 0.32, 1.6, 0.25), body, T(0, 1.42, -1.45, -0.08)]);
  P.push([rbox(2.08, 0.9, 2.2, 0.22), body, T(0, 1.68, 0.35)]);
  // windscreen + side windows (dark glass)
  P.push([new THREE.PlaneGeometry(1.8, 0.55), mats.glass(), T(0, 1.83, -0.74, -0.18, Math.PI)]);
  for (const s of [-1, 1]) {
    P.push([new THREE.PlaneGeometry(1.7, 0.45), mats.glass(), T(s * 1.045, 1.85, 0.35, 0, s * Math.PI / 2)]);
    // door seams / handles
    P.push([rbox(0.04, 0.6, 0.04), mats.dark(), T(s * 1.1, 1.3, -0.2)]);
    P.push([rbox(0.06, 0.05, 0.18), mats.dark(), T(s * 1.12, 1.5, 0.2)]);
    // fenders
    P.push([rbox(0.45, 0.25, 1.3, 0.3), body, T(s * 0.95, 1.25, -1.45)]);
    P.push([rbox(0.45, 0.25, 1.3, 0.3), body, T(s * 0.95, 1.25, 1.55)]);
  }
  // grille + lights
  P.push([rbox(1.8, 0.45, 0.08, 0.2), mats.dark(), T(0, 1.05, -2.3)]);
  for (const s of [-1, 1]) P.push([new THREE.CircleGeometry(0.09, 12), mats.bulb(), T(s * 0.7, 1.15, -2.35, 0, Math.PI)]);
  // wheels
  for (const sx of [-1, 1]) for (const sz of [-1.45, 1.55]) {
    const [tire, rim] = wheel(0.5, 0.36);
    P.push([tire, mats.rubber(), T(sx * 0.95, 0.5, sz)]);
    P.push([rim, mats.rim(), T(sx * 0.95, 0.5, sz)]);
  }
  // interior: seats + dash (visible through the glass / with camera inside)
  for (const [x, z] of [[-0.45, -0.1], [0.45, -0.1], [-0.45, 0.9], [0.45, 0.9]]) {
    P.push([rbox(0.55, 0.15, 0.55, 0.4), mats.seat(), T(x, 1.33, z)]);
    P.push([rbox(0.55, 0.65, 0.14, 0.4), mats.seat(), T(x, 1.65, z + 0.3, 0.12)]);
  }
  P.push([rbox(1.9, 0.3, 0.4, 0.3), mats.dark(), T(0, 1.55, -0.6)]);
  // turret ring + gun
  let gun = null;
  if (turret) {
    P.push([lathe([[0.5, 0], [0.55, 0], [0.55, 0.2], [0.5, 0.2]], 20), body, T(0, 2.12, 0.4)]);
    for (const s of [-1, 1]) P.push([rbox(0.5, 0.45, 0.06), body, T(s * 0.3, 2.45, 0.0, 0, s * 0.4)]);
    gun = new THREE.Group();
    gun.position.set(0, 2.55, 0.3);
    const g = assemble([
      [rbox(0.16, 0.18, 0.5), mats.gun(), T(0, 0, 0)],
      [lathe([[0.03, 0], [0.03, 0.9], [0.045, 0.9], [0.045, 1.0], [0, 1.0]], 10), mats.gun(), T(0, 0.02, -0.2, -Math.PI / 2)],
    ]);
    gun.add(g);
  }
  const g = assemble(P);
  if (gun) g.add(gun);
  g.userData.gun = gun;
  return g;
}

// ---------------- pickup "technical" with mounted gun ----------------
export function technical({ gun = true, color = 'white' } = {}) {
  const P = [];
  const body = mats[color]();
  P.push([rbox(1.9, 0.6, 5.0, 0.2), body, T(0, 0.85, 0)]);
  P.push([rbox(1.85, 0.75, 1.6, 0.28), body, T(0, 1.45, -0.4)]);
  P.push([rbox(1.9, 0.3, 1.5, 0.3), body, T(0, 1.18, -1.85, -0.06)]);
  P.push([new THREE.PlaneGeometry(1.6, 0.5), mats.glass(), T(0, 1.55, -1.21, -0.35, Math.PI)]);
  for (const s of [-1, 1]) {
    P.push([new THREE.PlaneGeometry(1.0, 0.4), mats.glass(), T(s * 0.93, 1.55, -0.4, 0, s * Math.PI / 2)]);
    P.push([rbox(0.08, 0.5, 2.2, 0.3), body, T(s * 0.92, 1.3, 1.35)]);
  }
  P.push([rbox(1.85, 0.5, 0.08, 0.3), body, T(0, 1.3, 2.45)]);
  for (const sx of [-1, 1]) for (const sz of [-1.6, 1.6]) {
    const [tire, rim] = wheel(0.42, 0.3);
    P.push([tire, mats.rubber(), T(sx * 0.88, 0.42, sz)]);
    P.push([rim, mats.rim(), T(sx * 0.88, 0.42, sz)]);
  }
  let g2 = null;
  if (gun) {
    P.push([lathe([[0.04, 0], [0.04, 0.9]], 8), mats.gun(), T(0, 1.15, 1.2)]);
    g2 = new THREE.Group();
    g2.position.set(0, 2.1, 1.2);
    g2.add(assemble([
      [rbox(0.2, 0.22, 0.6), mats.gun(), T(0, 0, 0)],
      [lathe([[0.035, 0], [0.035, 1.1], [0.05, 1.1], [0.05, 1.2], [0, 1.2]], 10), mats.gun(), T(0, 0.02, -0.25, -Math.PI / 2)],
      [rbox(0.5, 0.4, 0.05), mats.gun(), T(0, 0.1, -0.35)],
    ]));
  }
  const g = assemble(P);
  if (g2) g.add(g2);
  g.userData.gun = g2;
  return g;
}

// ---------------- old tank ----------------
export function tank() {
  const P = [];
  const b = mats.olive();
  P.push([rbox(3.2, 1.0, 6.2, 0.15), b, T(0, 1.15, 0)]);
  P.push([rbox(3.4, 0.25, 6.0, 0.2), b, T(0, 1.65, 0)]);
  for (const s of [-1, 1]) {
    P.push([rbox(0.7, 0.95, 6.4, 0.35), mats.dark(), T(s * 1.55, 0.55, 0)]);
    for (let i = 0; i < 6; i++) {
      const [tire] = wheel(0.38, 0.4);
      P.push([tire, mats.rim(), T(s * 1.55, 0.45, -2.4 + i * 0.96)]);
    }
  }
  const turret = new THREE.Group();
  turret.position.set(0, 1.85, 0.3);
  turret.add(assemble([
    [superEllipsoid(1.3, 0.5, 1.6, 0.5, 0.8, 18, 10), b, T(0, 0.35, 0)],
    [lathe([[0.11, 0], [0.11, 3.6], [0.15, 3.6], [0.15, 3.9], [0, 3.9]], 12), mats.dark(), T(0, 0.35, -1.3, -Math.PI / 2)],
    [lathe([[0.3, 0], [0.32, 0], [0.32, 0.2], [0, 0.25]], 14), b, T(0.4, 0.8, 0.3)],
  ]));
  const g = assemble(P);
  g.add(turret);
  g.userData.turret = turret;
  return g;
}

// ---------------- crates / barrels / small props ----------------
export function crate(w = 1, h = 0.8, d = 0.8, kind = 'crate') {
  const m = kind === 'green' ? mats.crateGreen() : mats.crate();
  const P = [[worldBox(w, h, d), m, T(0, h / 2, 0)]];
  // slats / bands
  for (const y of [0.08, h - 0.08]) P.push([worldBox(w + 0.03, 0.08, d + 0.03), kind === 'green' ? mats.dark() : mats.wood(), T(0, y, 0)]);
  if (kind === 'stark') {
    P.push([new THREE.PlaneGeometry(w * 0.6, h * 0.25), mats.stark(), T(0, h * 0.55, -d / 2 - 0.016, 0, Math.PI)]);
  }
  return assemble(P);
}
export function barrel(color = 0x4a5a3a) {
  const m = mat('barrel' + color, () => pbr('rust', { color, scale: 1 }));
  return assemble([
    [lathe([[0, 0], [0.29, 0], [0.3, 0.05], [0.3, 0.44], [0.31, 0.46], [0.3, 0.48], [0.3, 0.86], [0.29, 0.9], [0, 0.9]], 18), m, T()],
  ]);
}
export function sandbags(n = 5) {
  const P = [];
  for (let row = 0; row < 3; row++) for (let i = 0; i < n - (row % 2); i++) {
    P.push([superEllipsoid(0.32, 0.1, 0.18, 0.5, 0.6, 10, 6), mats.sand(), T(-n * 0.3 + i * 0.6 + (row % 2) * 0.3, 0.1 + row * 0.19, 0, 0, (Math.random() - 0.5) * 0.15)]);
  }
  return assemble(P);
}
export function jerrycan() {
  return assemble([[superEllipsoid(0.16, 0.24, 0.08, 0.2, 0.2, 10, 8), mats.red(), T(0, 0.24, 0)], [rbox(0.1, 0.05, 0.03), mats.dark(), T(0, 0.5, 0)]]);
}

// workbench: thick plank top, iron legs, vise
export function workbench(w = 2.2, d = 0.9) {
  const P = [
    [worldBox(w, 0.08, d), mats.wood(), T(0, 0.92, 0)],
    [worldBox(w - 0.1, 0.05, d - 0.1), mats.wood(), T(0, 0.3, 0)],
  ];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.push([worldBox(0.07, 0.9, 0.07), mats.iron(), T(sx * (w / 2 - 0.08), 0.45, sz * (d / 2 - 0.08))]);
  P.push([rbox(0.2, 0.14, 0.18), mats.iron(), T(w / 2 - 0.25, 1.03, -d / 2 + 0.15)]);
  return assemble(P);
}
export function generator() {
  const P = [
    [rbox(1.2, 0.7, 0.7, 0.2), mats.olive(), T(0, 0.55, 0)],
    [lathe([[0.18, 0], [0.18, 0.5]], 14), mats.dark(), T(0.35, 0.95, 0, 0, 0, Math.PI / 2)],
    [worldBox(1.3, 0.12, 0.8), mats.iron(), T(0, 0.12, 0)],
    [lathe([[0.03, 0], [0.03, 0.6]], 8), mats.dark(), T(-0.4, 1.1, 0.15)],
  ];
  return assemble(P);
}
// bare bulb on a cable
export function bulb(cable = 1.2) {
  return assemble([
    [lathe([[0.004, 0], [0.004, cable]], 6), mats.dark(), T(0, 0, 0)],
    [superEllipsoid(0.05, 0.07, 0.05, 1, 1, 10, 8), mats.bulb(), T(0, -0.05, 0)],
    [lathe([[0.03, 0], [0.03, 0.05]], 8), mats.dark(), T(0, 0, 0)],
  ], { cast: false });
}
// Stark Industries missile (the demo weapon)
export function starkMissile(L = 3.2) {
  const r = 0.22;
  return assemble([
    [lathe([[0, -L / 2], [r * 0.6, -L / 2 + 0.05], [r, -L / 2 + 0.2], [r, L / 2 - 0.6], [r * 0.7, L / 2 - 0.25], [0, L / 2]], 20), mats.stark(), T(0, 0, 0, Math.PI / 2)],
    ...[0, 1, 2, 3].map((i) => [rbox(0.02, 0.45, 0.35, 0.2), mats.dark(), T(Math.cos(i * Math.PI / 2) * r, Math.sin(i * Math.PI / 2) * r, L / 2 - 0.6 - 0.95, 0, 0, i * Math.PI / 2)]),
    [lathe([[r * 1.002, 0], [r * 1.002, 0.25]], 20), mats.red(), T(0, 0, -0.2, Math.PI / 2)],
  ]);
}
export function carBattery() {
  return assemble([
    [rbox(0.34, 0.24, 0.18, 0.15), mats.dark(), T(0, 0.12, 0)],
    [lathe([[0.02, 0], [0.02, 0.04]], 8), mats.red(), T(-0.1, 0.24, 0)],
    [lathe([[0.02, 0], [0.02, 0.04]], 8), mats.steel(), T(0.1, 0.24, 0)],
  ]);
}
export function toolbox() {
  return assemble([[rbox(0.55, 0.25, 0.25, 0.2), mats.red(), T(0, 0.13, 0)], [rbox(0.3, 0.04, 0.04), mats.dark(), T(0, 0.3, 0)]]);
}
export function anvil() {
  return assemble([
    [rbox(0.5, 0.14, 0.2, 0.3), mats.iron(), T(0, 0.62, 0)],
    [lathe([[0, 0], [0.08, 0], [0.02, 0.28]], 10), mats.iron(), T(-0.3, 0.62, 0, 0, 0, Math.PI / 2)],
    [rbox(0.24, 0.3, 0.16, 0.3), mats.iron(), T(0, 0.4, 0)],
    [worldBox(0.6, 0.25, 0.5), mats.wood(), T(0, 0.12, 0)],
  ]);
}
// rough metal sheets leaning / stacked
export function sheets(n = 4) {
  const P = [];
  for (let i = 0; i < n; i++) P.push([worldBox(1.1, 0.02, 0.8), i % 2 ? mats.rust() : mats.iron(), T(0, 0.02 + i * 0.03, 0, 0, (Math.random() - 0.5) * 0.3)]);
  return assemble(P);
}
export function weaponRack() {
  const P = [[worldBox(1.6, 0.06, 0.3), mats.wood(), T(0, 0.3, 0)], [worldBox(1.6, 0.06, 0.3), mats.wood(), T(0, 1.2, 0)]];
  for (let i = 0; i < 6; i++) {
    P.push([lathe([[0.012, 0], [0.012, 1.05]], 6), mats.gun(), T(-0.65 + i * 0.26, 0.25, 0.05, -0.08)]);
    P.push([rbox(0.05, 0.25, 0.08), mats.wood(), T(-0.65 + i * 0.26, 0.4, 0.05)]);
  }
  return assemble(P);
}
export function camoNet(w = 6, d = 5) {
  const g = new THREE.PlaneGeometry(w, d, 12, 10);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 1.7) * 0.15 + Math.cos(p.getY(i) * 2.3) * 0.12 - Math.abs(p.getX(i) / w) * 0.4);
  g.computeVertexNormals();
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mats.canvas());
  m.castShadow = true;
  return m;
}

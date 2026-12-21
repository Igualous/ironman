import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { profileSurface, profileMesh, wrapper, plate, roundedPoly, superEllipsoid, lathe } from '../../armor/geom.js';
import { texSet } from '../stage.js';
import { makeRng } from '../../gfx.js';

// ---------------------------------------------------------------------------
// MARK I — the cave-built armor.
//
// Hammered, rust-streaked iron plates over a pipe-and-strap exoskeleton:
// a barrel chest with the palladium reactor glowing through a ring housing,
// a riveted bucket helmet with a narrow eye slit and breathing grille,
// cylinder arms with flamethrower nozzles (and a rocket tube on the left),
// exposed hydraulic knees, hoses at the waist, heavy boots with crude jets.
// No paint: raw grey iron only.
//
// Every mesh belongs to a fabrication STAGE so the forge mission can reveal
// the suit progressively:
//   frame · legs · arms · chest · power · helmet · thrusters
// ---------------------------------------------------------------------------
export const MK1_STAGES = ['frame', 'legs', 'arms', 'chest', 'power', 'helmet', 'thrusters'];

let MATS = null;
function mats() {
  if (MATS) return MATS;
  const iron = texSet('iron', 21), rust = texSet('rust', 22);
  const tile = (t, s) => { const c = t.clone(); c.needsUpdate = true; c.repeat.set(s, s); return c; };
  MATS = {
    iron: new THREE.MeshStandardMaterial({ color: 0x8a8580, map: tile(iron.map, 3), normalMap: tile(iron.normalMap, 3), normalScale: new THREE.Vector2(1.2, 1.2), roughnessMap: tile(iron.roughnessMap, 3), roughness: 0.75, metalness: 0.85 }),
    plate: new THREE.MeshStandardMaterial({ color: 0x9a948c, map: tile(iron.map, 2), normalMap: tile(iron.normalMap, 2), normalScale: new THREE.Vector2(1.5, 1.5), roughnessMap: tile(iron.roughnessMap, 2), roughness: 0.7, metalness: 0.9 }),
    rust: new THREE.MeshStandardMaterial({ color: 0xa08068, map: tile(rust.map, 2), normalMap: tile(rust.normalMap, 2), roughnessMap: tile(rust.roughnessMap, 2), roughness: 0.85, metalness: 0.55 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 0.6, metalness: 0.7 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x141312, roughness: 0.85, metalness: 0 }),
    rivet: new THREE.MeshStandardMaterial({ color: 0xb8b2a8, roughness: 0.4, metalness: 1 }),
    glow: new THREE.MeshStandardMaterial({ color: 0xd8f4ff, emissive: 0x8fdcff, emissiveIntensity: 5, roughness: 0.3 }),
    flame: new THREE.MeshStandardMaterial({ color: 0x302820, roughness: 0.4, metalness: 0.9, emissive: 0xff5a10, emissiveIntensity: 0 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.8, metalness: 0 }),
  };
  return MATS;
}

const tube = (keys, segs = 20, rings = 8, o = {}) => profileMesh(profileSurface(keys), { segments: segs, rings, ...o });

export function buildMark1({ scale = 1.12 } = {}) {
  const M = mats();
  const rng = makeRng(1984);
  const stages = Object.fromEntries(MK1_STAGES.map((s) => [s, []]));
  const root = new THREE.Group();
  root.name = 'mark1';
  const body = new THREE.Group();
  body.scale.setScalar(scale);
  root.add(body);

  const add = (stage, geo, mat, parent, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    m.userData.stage = stage;
    parent.add(m);
    return m;
  };
  const group = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
  // irregular hammered plate (jittered outline) wrapped on a surface
  const P = (stage, parent, surf, yaw, y0, pts, { r = 0.012, depth = 0.014, lift = 0.012, mat = M.plate, jitter = 0.006 } = {}) => {
    const jp = pts.map(([x, y, rr]) => [x + (rng() - 0.5) * jitter, y + (rng() - 0.5) * jitter, rr ?? r]);
    const g = plate(roundedPoly(jp, r), wrapper(surf, { yaw, y0 }), { depth, bevel: 0.004, lift, maxEdge: 0.03, curveSegments: 3, bevelSegments: 1 });
    return add(stage, g, mat, parent);
  };
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const rivetGeo = superEllipsoid(0.007, 0.007, 0.007, 1, 1, 6, 4);
  // ring of rivets around a surface at height y
  const rivets = (stage, parent, surf, y, n, off, a0 = -Math.PI, a1 = Math.PI) => {
    const p = new THREE.Vector3(), nrm = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const th = a0 + (a1 - a0) * ((i + 0.5) / n);
      surf.point(th, y, p);
      surf.normal(th, y, nrm);
      add(stage, rivetGeo, M.rivet, parent, p.x + nrm.x * off, p.y + nrm.y * off, p.z + nrm.z * off);
    }
  };
  // hose between two local points (sagging)
  const hose = (stage, parent, a, b, r = 0.014, sag = 0.04) => {
    const mid = a.clone().lerp(b, 0.5); mid.y -= sag;
    const curve = new THREE.CatmullRomCurve3([a, mid, b]);
    return add(stage, new THREE.TubeGeometry(curve, 12, r, 6), M.rubber, parent);
  };

  // ===================== skeleton =====================
  const hips = group(body, 0, 1.0, 0);
  const torso = group(hips, 0, 0.08, 0);
  const head = group(torso, 0, 0.74, 0.01);

  // ===================== FRAME (stage 1): exoskeleton =====================
  const pipe = (L, r = 0.018) => lathe([[r, -L / 2], [r, L / 2]], 8);
  const spineBar = add('frame', pipe(0.7, 0.025), M.iron, torso, 0, 0.32, 0.17);
  void spineBar;
  for (const s of [-1, 1]) {
    const rib = add('frame', new THREE.TorusGeometry(0.2, 0.012, 6, 18, Math.PI), M.iron, torso, 0, 0.18 + (s + 1) * 0.15, 0);
    rib.rotation.set(Math.PI / 2, 0, 0); rib.scale.set(1.15, 1, 1);
  }
  add('frame', new THREE.TorusGeometry(0.2, 0.016, 6, 24), M.iron, hips, 0, 0.0, 0).rotation.x = Math.PI / 2;
  // shoulder yoke
  const yoke = add('frame', pipe(0.62, 0.022), M.iron, torso, 0, 0.6, 0.05);
  yoke.rotation.z = Math.PI / 2;

  // ===================== CHEST (stage 4): barrel torso =====================
  const torsoS = profileSurface([
    { y: -0.06, rx: 0.2, rz: 0.15 }, { y: 0.1, rx: 0.215, rz: 0.17 }, { y: 0.3, rx: 0.27, rz: 0.2, cz: -0.01 },
    { y: 0.48, rx: 0.3, rz: 0.21, cz: -0.015 }, { y: 0.6, rx: 0.27, rz: 0.18 }, { y: 0.68, rx: 0.14, rz: 0.11 },
  ]);
  add('frame', profileMesh(torsoS, { segments: 28, rings: 14, capTop: true }), M.dark, torso);
  // front chest: two big hammered slabs with the reactor gap between
  P('chest', torso, torsoS, 0, 0.47, [[-0.21, -0.11], [-0.055, -0.13], [-0.05, 0.1], [-0.19, 0.12]], { depth: 0.02, r: 0.02 });
  P('chest', torso, torsoS, 0, 0.47, [[0.055, -0.13], [0.21, -0.11], [0.19, 0.12], [0.05, 0.1]], { depth: 0.02, r: 0.02 });
  P('chest', torso, torsoS, 0, 0.33, [[-0.2, -0.06], [0.2, -0.06], [0.2, 0.0], [0.06, 0.02], [-0.06, 0.02], [-0.2, 0.0]], { depth: 0.018 });
  // horizontal belly bands (overlapping strips)
  for (let i = 0; i < 3; i++) {
    const y = 0.2 - i * 0.085;
    P('chest', torso, torsoS, 0, y, rect(-0.19 + i * 0.01, -0.038, 0.19 - i * 0.01, 0.038), { depth: 0.016, lift: 0.012 + i * 0.002, mat: i % 2 ? M.rust : M.plate });
    rivets('chest', torso, torsoS, y + 0.03, 9, 0.034, -0.75, 0.75);
  }
  // side + back plates
  for (const s of [-1, 1]) {
    P('chest', torso, torsoS, s * Math.PI / 2, 0.38, rect(-0.12, -0.18, 0.12, 0.17), { depth: 0.016, mat: s < 0 ? M.plate : M.rust });
  }
  P('chest', torso, torsoS, Math.PI, 0.4, rect(-0.2, -0.26, 0.2, 0.2), { depth: 0.018 });
  rivets('chest', torso, torsoS, 0.58, 14, 0.036, -1.1, 1.1);
  rivets('chest', torso, torsoS, 0.36, 12, 0.036, -1.0, -0.15);
  rivets('chest', torso, torsoS, 0.36, 12, 0.036, 0.15, 1.0);
  // heavy collar ring (helmet seats into it)
  add('chest', tube([{ y: 0.6, rx: 0.17, rz: 0.15 }, { y: 0.68, rx: 0.18, rz: 0.16 }, { y: 0.72, rx: 0.16, rz: 0.145 }], 20, 4), M.iron, torso);
  rivets('chest', torso, profileSurface([{ y: 0.6, rx: 0.17, rz: 0.15 }, { y: 0.72, rx: 0.17, rz: 0.15 }]), 0.66, 12, 0.012);
  // backpack: twin fuel tanks + rocket housing
  for (const s of [-1, 1]) {
    add('thrusters', tube([{ y: -0.2, rx: 0.065, rz: 0.065 }, { y: -0.18, rx: 0.075, rz: 0.075 }, { y: 0.16, rx: 0.075, rz: 0.075 }, { y: 0.2, rx: 0.05, rz: 0.05 }], 14, 6, { capTop: true, capBottom: true }), M.rust, torso, s * 0.11, 0.4, 0.27);
    add('thrusters', lathe([[0.04, 0], [0.055, -0.08], [0.06, -0.09]], 12), M.dark, torso, s * 0.11, 0.18, 0.27);
  }

  // ===================== POWER (stage 5): reactor =====================
  const reactor = group(torso, 0, 0.47, -0.2);
  const rh = add('power', lathe([[0.0, 0.0], [0.075, 0.0], [0.085, 0.02], [0.07, 0.035], [0.05, 0.03]], 24), M.iron, reactor);
  rh.rotation.x = -Math.PI / 2;
  const core = add('power', new THREE.CircleGeometry(0.052, 24), M.glow, reactor, 0, 0, -0.026);
  core.rotation.y = Math.PI;
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const coil = add('power', new THREE.TorusGeometry(0.012, 0.004, 4, 8), M.leather, reactor, Math.cos(a) * 0.058, Math.sin(a) * 0.058, -0.03);
    coil.rotation.z = a;
  }
  const reactorLight = new THREE.PointLight(0x8fdcff, 3, 4, 2);
  reactorLight.position.set(0, 0, -0.25);
  reactor.add(reactorLight);
  hose('power', torso, new THREE.Vector3(0.07, 0.42, -0.21), new THREE.Vector3(0.15, 0.2, -0.18), 0.012, 0.03);
  hose('power', torso, new THREE.Vector3(-0.07, 0.42, -0.21), new THREE.Vector3(-0.15, 0.2, -0.18), 0.012, 0.03);

  // ===================== waist: hoses + pelvis =====================
  const pelS = profileSurface([{ y: -0.16, rx: 0.19, rz: 0.14 }, { y: -0.04, rx: 0.2, rz: 0.15 }, { y: 0.06, rx: 0.19, rz: 0.14 }]);
  add('frame', profileMesh(pelS, { segments: 24, rings: 6, capBottom: true }), M.dark, hips);
  P('legs', hips, pelS, 0, -0.06, [[-0.15, 0.05], [0.15, 0.05], [0.1, -0.08], [0.0, -0.12], [-0.1, -0.08]], { depth: 0.016 });
  P('legs', hips, pelS, Math.PI, -0.06, rect(-0.14, -0.08, 0.14, 0.05), { depth: 0.016, mat: M.rust });
  for (let i = 0; i < 4; i++) {
    const t = add('chest', new THREE.TorusGeometry(0.205 - i * 0.003, 0.017, 6, 26), M.rubber, hips, 0, 0.07 + i * 0.03, 0);
    t.rotation.x = Math.PI / 2; t.scale.set(1, 0.75, 1);
  }

  // ===================== ARMS (stage 3) =====================
  const arms = {};
  const uaS = profileSurface([{ y: -0.32, rx: 0.075, rz: 0.075 }, { y: -0.15, rx: 0.085, rz: 0.085 }, { y: 0.0, rx: 0.09, rz: 0.09 }]);
  const faS = profileSurface([{ y: -0.3, rx: 0.075, rz: 0.075 }, { y: -0.12, rx: 0.085, rz: 0.085 }, { y: 0.0, rx: 0.08, rz: 0.08 }]);
  for (const s of [-1, 1]) {
    const key = s < 0 ? 'left' : 'right';
    const shoulder = group(torso, s * 0.36, 0.56, 0.0);
    // frame: arm bars
    add('frame', pipe(0.3, 0.016), M.iron, shoulder, 0, -0.16, 0);
    // pauldron dome
    const domeS = profileSurface([{ y: -0.12, rx: 0.14, rz: 0.15 }, { y: 0.0, rx: 0.135, rz: 0.145 }, { y: 0.08, rx: 0.09, rz: 0.1 }, { y: 0.11, rx: 0.02, rz: 0.02 }]);
    add('arms', profileMesh(domeS, { segments: 22, rings: 8, capTop: true }), M.plate, shoulder, s * 0.02, 0.02, 0);
    rivets('arms', shoulder, domeS, -0.08, 12, 0.008);
    add('arms', profileMesh(uaS, { segments: 18, rings: 8 }), M.dark, shoulder);
    for (const [y0, mat] of [[-0.1, M.plate], [-0.24, M.rust]]) {
      add('arms', tube([{ y: y0 - 0.07, rx: 0.092, rz: 0.092 }, { y: y0 + 0.06, rx: 0.098, rz: 0.098 }], 18, 2), mat, shoulder);
      rivets('arms', shoulder, profileSurface([{ y: -1, rx: 0.1, rz: 0.1 }, { y: 1, rx: 0.1, rz: 0.1 }]), y0 + 0.04, 8, 0.002);
    }
    const elbow = group(shoulder, 0, -0.33, 0);
    add('arms', superEllipsoid(0.08, 0.075, 0.08, 1, 1, 14, 10), M.dark, elbow);
    add('arms', lathe([[0.0, -0.02], [0.05, -0.02], [0.05, 0.02], [0, 0.02]], 14), M.iron, elbow, s * 0.075, 0, 0).rotation.z = Math.PI / 2;
    add('frame', pipe(0.28, 0.016), M.iron, elbow, 0, -0.15, 0);
    add('arms', profileMesh(faS, { segments: 18, rings: 8 }), M.dark, elbow);
    P('arms', elbow, faS, 0, -0.14, rect(-0.1, -0.13, 0.1, 0.12), { depth: 0.018 });
    P('arms', elbow, faS, Math.PI, -0.14, rect(-0.1, -0.13, 0.1, 0.12), { depth: 0.018, mat: M.rust });
    rivets('arms', elbow, faS, -0.03, 10, 0.03);
    // flamethrower nozzle under each forearm, rocket tube on the left
    const nozzle = group(elbow, 0, -0.24, -0.1);
    add('thrusters', lathe([[0.022, 0.12], [0.022, 0.0], [0.03, -0.01], [0.03, -0.05], [0.02, -0.06]], 10), M.iron, nozzle);
    add('thrusters', lathe([[0.0, -0.059], [0.017, -0.059]], 10), M.flame, nozzle);
    hose('thrusters', elbow, new THREE.Vector3(0, -0.02, -0.08), new THREE.Vector3(0, 0.08, 0.06), 0.011, 0.02);
    if (s < 0) {
      const rocket = group(elbow, -0.09, -0.12, -0.02);
      add('thrusters', tube([{ y: -0.14, rx: 0.032, rz: 0.032 }, { y: 0.12, rx: 0.032, rz: 0.032 }], 12, 2, { capTop: true }), M.rust, rocket);
      add('thrusters', superEllipsoid(0.03, 0.05, 0.03, 0.7, 1, 10, 8), M.iron, rocket, 0, -0.16, 0);
      arms[key + 'Rocket'] = rocket;
    }
    const wrist = group(elbow, 0, -0.3, 0);
    const hand = group(wrist, 0, -0.02, 0);
    add('arms', superEllipsoid(0.06, 0.085, 0.075, 0.5, 0.6, 14, 10), M.plate, hand, 0, -0.07, 0);
    const fingers = group(hand, 0, -0.15, 0);
    for (let i = 0; i < 4; i++) add('arms', superEllipsoid(0.017, 0.05, 0.017, 0.5, 0.7, 8, 6), M.iron, fingers, 0, -0.03, -0.045 + i * 0.03);
    add('arms', superEllipsoid(0.02, 0.045, 0.02, 0.5, 0.7, 8, 6), M.iron, hand, -s * 0.03, -0.09, -0.06).rotation.z = s * 0.5;
    arms[key] = { shoulder, elbow, wrist, hand, fingers, nozzle, side: s };
  }

  // ===================== LEGS (stage 2) =====================
  const legs = {};
  const thS = profileSurface([{ y: -0.44, rx: 0.085, rz: 0.09 }, { y: -0.2, rx: 0.11, rz: 0.115 }, { y: 0.02, rx: 0.12, rz: 0.125 }]);
  const shS = profileSurface([{ y: -0.42, rx: 0.08, rz: 0.085 }, { y: -0.2, rx: 0.095, rz: 0.105, cz: 0.01 }, { y: 0.0, rx: 0.09, rz: 0.095 }]);
  for (const s of [-1, 1]) {
    const key = s < 0 ? 'left' : 'right';
    const hip = group(hips, s * 0.12, -0.12, 0);
    add('frame', pipe(0.42, 0.02), M.iron, hip, s * 0.06, -0.22, 0);
    add('legs', superEllipsoid(0.1, 0.09, 0.1, 1, 1, 14, 10), M.dark, hip);
    add('legs', profileMesh(thS, { segments: 18, rings: 8 }), M.dark, hip);
    P('legs', hip, thS, 0, -0.2, rect(-0.13, -0.18, 0.13, 0.18), { depth: 0.02 });
    P('legs', hip, thS, Math.PI, -0.2, rect(-0.12, -0.16, 0.12, 0.17), { depth: 0.018, mat: M.rust });
    P('legs', hip, thS, s * Math.PI / 2, -0.2, rect(-0.08, -0.16, 0.08, 0.16), { depth: 0.016 });
    rivets('legs', hip, thS, -0.04, 12, 0.036);
    rivets('legs', hip, thS, -0.36, 10, 0.036);
    const knee = group(hip, 0, -0.45, 0);
    // exposed hydraulic knee: joint drum + pistons
    add('legs', lathe([[0.0, -0.06], [0.07, -0.06], [0.08, -0.04], [0.08, 0.04], [0.07, 0.06], [0, 0.06]], 16), M.iron, knee).rotation.z = Math.PI / 2;
    for (const sx of [-1, 1]) {
      const pist = add('legs', lathe([[0.012, -0.12], [0.012, 0.12]], 8), M.rivet, knee, sx * 0.07, 0.05, 0.08);
      pist.rotation.x = 0.3;
      add('legs', lathe([[0.02, -0.07], [0.02, 0.07]], 8), M.dark, knee, sx * 0.07, 0.15, 0.06).rotation.x = 0.3;
    }
    add('frame', pipe(0.4, 0.02), M.iron, knee, s * 0.06, -0.21, 0);
    add('legs', profileMesh(shS, { segments: 18, rings: 8 }), M.dark, knee);
    P('legs', knee, shS, 0, -0.2, rect(-0.12, -0.18, 0.12, 0.17), { depth: 0.022 });
    P('legs', knee, shS, Math.PI, -0.22, rect(-0.11, -0.14, 0.11, 0.14), { depth: 0.018, mat: M.rust });
    rivets('legs', knee, shS, -0.06, 10, 0.038);
    const ankle = group(knee, 0, -0.43, 0);
    add('legs', superEllipsoid(0.085, 0.06, 0.09, 1, 1, 12, 8), M.dark, ankle);
    add('legs', superEllipsoid(0.11, 0.075, 0.19, 0.35, 0.55, 18, 12), M.plate, ankle, 0, -0.06, -0.06);
    add('legs', superEllipsoid(0.115, 0.018, 0.2, 0.2, 0.55, 16, 4), M.dark, ankle, 0, -0.125, -0.06);
    rivets('legs', ankle, profileSurface([{ y: -0.1, rx: 0.115, rz: 0.2, cz: -0.06 }, { y: 0.0, rx: 0.115, rz: 0.2, cz: -0.06 }]), -0.05, 14, 0.0);
    // boot jets (THRUSTERS)
    const jet = group(ankle, 0, -0.04, 0.1);
    add('thrusters', lathe([[0.05, 0.03], [0.055, -0.03], [0.065, -0.09], [0.06, -0.1]], 14), M.iron, jet);
    add('thrusters', lathe([[0.0, -0.095], [0.05, -0.095]], 14), M.flame, jet);
    legs[key] = { hip, knee, ankle, jet, side: s };
  }

  // ===================== HELMET (stage 6) =====================
  const helmS = profileSurface([
    { y: -0.12, rx: 0.15, rz: 0.15 }, { y: 0.0, rx: 0.155, rz: 0.16 }, { y: 0.12, rx: 0.15, rz: 0.155 },
    { y: 0.2, rx: 0.12, rz: 0.125 }, { y: 0.245, rx: 0.06, rz: 0.06 }, { y: 0.26, rx: 0.01, rz: 0.01 },
  ]);
  add('frame', superEllipsoid(0.1, 0.12, 0.11, 0.9, 0.9, 12, 10), M.dark, head, 0, 0.06, 0);
  add('helmet', profileMesh(helmS, { segments: 26, rings: 12, capTop: true }), M.plate, head);
  // faceplate: flat slab with an eye slit (two plates leave the slit open)
  P('helmet', head, helmS, 0, 0.0, [[-0.12, -0.11], [0.12, -0.11], [0.12, 0.035], [-0.12, 0.035]], { depth: 0.02, lift: 0.006, r: 0.015 });
  P('helmet', head, helmS, 0, 0.0, [[-0.12, 0.07], [0.12, 0.07], [0.11, 0.15], [-0.11, 0.15]], { depth: 0.02, lift: 0.006, r: 0.015, mat: M.rust });
  add('helmet', superEllipsoid(0.11, 0.016, 0.02, 0.3, 0.5, 12, 4), M.dark, head, 0, 0.052, -0.14);
  // vertical breathing slots + mouth grille rivets
  for (let i = -2; i <= 2; i++) add('helmet', superEllipsoid(0.006, 0.035, 0.008, 0.4, 0.4, 6, 4), M.dark, head, i * 0.022, -0.04, -0.178);
  rivets('helmet', head, helmS, 0.1, 16, 0.012, -1.4, 1.4);
  rivets('helmet', head, helmS, -0.08, 16, 0.024, -2.6, 2.6);
  // brow ridge strap over the crown
  const crown = add('helmet', new THREE.TorusGeometry(0.16, 0.012, 6, 20, Math.PI), M.iron, head, 0, 0.08, 0);
  crown.rotation.y = Math.PI / 2;
  // eye glow behind the slit (faint)
  const eyeGlow = new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.0 });
  add('helmet', superEllipsoid(0.09, 0.008, 0.002, 0.3, 0.5, 8, 4), eyeGlow, head, 0, 0.052, -0.13);

  // ===================== finalize =====================
  // merge per joint + stage + material so stages stay toggleable
  bakeByStage(root);
  const parts = {
    root, body, hips, torso, head, arms, legs, reactor, reactorLight, stages,
    rocket: arms.leftRocket,
    height: 2.15 * scale / 1.12,
    mats: M,
  };
  root.traverse((o) => { if (o.isMesh) stages[o.userData.stage]?.push(o); });
  return parts;
}

// Show only the stages fabricated so far (forge mission).
export function setMark1Stages(parts, upTo) {
  const idx = typeof upTo === 'number' ? upTo : MK1_STAGES.indexOf(upTo);
  MK1_STAGES.forEach((s, i) => { for (const m of parts.stages[s]) m.visible = i <= idx; });
  parts.reactorLight.visible = idx >= MK1_STAGES.indexOf('power');
}

function bakeByStage(node) {
  for (const child of [...node.children]) if (!child.isMesh) bakeByStage(child);
  const meshes = node.children.filter((c) => c.isMesh);
  if (meshes.length < 2) return;
  const by = new Map();
  for (const m of meshes) {
    const k = m.userData.stage + '|' + m.material.uuid;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(m);
  }
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const geos = list.map((m) => {
      m.updateMatrix();
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrix);
      for (const n of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(n)) g.deleteAttribute(n);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g;
    });
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    for (const m of list) node.remove(m);
    const mm = new THREE.Mesh(merged, list[0].material);
    mm.userData.stage = list[0].userData.stage;
    mm.castShadow = mm.receiveShadow = true;
    node.add(mm);
  }
}

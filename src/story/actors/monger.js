import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { profileSurface, profileMesh, wrapper, plate, roundedPoly, superEllipsoid, lathe } from '../../armor/geom.js';
import { texSet } from '../stage.js';

// ---------------------------------------------------------------------------
// IRON MONGER — Obadiah Stane's giant armor (~4.6 m).
//
// Hunched, top-heavy silhouette: a massive armored chest around a big arc
// reactor, a small helmet sunk between huge shoulder housings, piston-driven
// arms ending in oversized fists, a rotary cannon on the right forearm and a
// missile rack on the left shoulder, thick hydraulic legs and back thrusters.
//
// Damage model: `plates` stay separate meshes so they can be blown off; the
// mission enables sparks/smoke at `damagePoints` and throttles the thrusters.
// Rig matches the Mark suits (torso/head/arms/legs) at a larger scale.
// ---------------------------------------------------------------------------
let MATS = null;
function mats() {
  if (MATS) return MATS;
  const st = texSet('steel', 31), ir = texSet('iron', 32);
  const tile = (t, s) => { const c = t.clone(); c.needsUpdate = true; c.repeat.set(s, s); return c; };
  MATS = {
    armor: new THREE.MeshPhysicalMaterial({ color: 0x8c9096, map: tile(st.map, 2), normalMap: tile(st.normalMap, 2), normalScale: new THREE.Vector2(0.5, 0.5), roughnessMap: tile(st.roughnessMap, 2), roughness: 0.42, metalness: 1, clearcoat: 0.25, clearcoatRoughness: 0.4 }),
    armorDark: new THREE.MeshStandardMaterial({ color: 0x4a4e54, map: tile(ir.map, 2), normalMap: tile(ir.normalMap, 2), roughness: 0.55, metalness: 1 }),
    frame: new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.6, metalness: 0.8 }),
    piston: new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.18, metalness: 1 }),
    hazard: new THREE.MeshStandardMaterial({ color: 0x8a6a20, roughness: 0.5, metalness: 0.6 }),
    glow: new THREE.MeshStandardMaterial({ color: 0xe8f8ff, emissive: 0x9fe4ff, emissiveIntensity: 6, roughness: 0.3 }),
    eye: new THREE.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0xffd08a, emissiveIntensity: 5 }),
    nozzle: new THREE.MeshStandardMaterial({ color: 0x2a2a2a, emissive: 0x9fe4ff, emissiveIntensity: 0.6, roughness: 0.4, metalness: 0.9 }),
  };
  return MATS;
}

const tube = (keys, segs = 22, rings = 8, o = {}) => profileMesh(profileSurface(keys), { segments: segs, rings, ...o });

export function buildMonger({ scale = 2.35 } = {}) {
  const M = mats();
  const root = new THREE.Group();
  root.name = 'ironMonger';
  const body = new THREE.Group();
  body.scale.setScalar(scale);
  root.add(body);
  const plates = [];
  const add = (geo, mat, parent, x = 0, y = 0, z = 0, detachable = false) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    if (detachable) { m.userData.keep = true; plates.push(m); }
    parent.add(m);
    return m;
  };
  const group = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
  const P = (parent, surf, yaw, y0, pts, { r = 0.01, depth = 0.016, lift = 0.008, mat = M.armor, detachable = false } = {}) =>
    add(plate(roundedPoly(pts, r), wrapper(surf, { yaw, y0 }), { depth, bevel: 0.004, lift, maxEdge: 0.03, curveSegments: 3, bevelSegments: 1 }), mat, parent, 0, 0, 0, detachable);
  const rect = (x0, y0, x1, y1, r) => [[x0, y0, r], [x1, y0, r], [x1, y1, r], [x0, y1, r]];
  const cyl = (r, L, seg = 12) => lathe([[r, -L / 2], [r, L / 2]], seg);

  // ---------------- skeleton (pre-scale metres) ----------------
  const hips = group(body, 0, 0.92, 0);
  const torso = group(hips, 0, 0.1, 0.02);
  const head = group(torso, 0, 0.66, -0.06);

  // ---------------- pelvis / waist ----------------
  const pelS = profileSurface([{ y: -0.14, rx: 0.2, rz: 0.15 }, { y: 0.0, rx: 0.21, rz: 0.16 }, { y: 0.1, rx: 0.17, rz: 0.13 }]);
  add(profileMesh(pelS, { segments: 24, rings: 6, capBottom: true }), M.frame, hips);
  P(hips, pelS, 0, -0.04, [[-0.16, 0.06], [0.16, 0.06], [0.11, -0.1], [-0.11, -0.1]], { depth: 0.02, detachable: true });
  P(hips, pelS, Math.PI, -0.04, rect(-0.15, -0.09, 0.15, 0.06, 0.01), { depth: 0.02 });
  for (let i = 0; i < 3; i++) {
    const r = add(new THREE.TorusGeometry(0.18 - i * 0.005, 0.02, 8, 26), M.frame, hips, 0, 0.09 + i * 0.035, 0);
    r.rotation.x = Math.PI / 2; r.scale.set(1, 0.78, 1);
  }

  // ---------------- torso: huge barrel chest, forward-hunched ----------------
  const tS = profileSurface([
    { y: 0.0, rx: 0.2, rz: 0.15 }, { y: 0.14, rx: 0.26, rz: 0.2, cz: -0.02 }, { y: 0.32, rx: 0.36, rz: 0.27, cz: -0.05 },
    { y: 0.5, rx: 0.42, rz: 0.3, cz: -0.06 }, { y: 0.64, rx: 0.4, rz: 0.27, cz: -0.04 }, { y: 0.74, rx: 0.26, rz: 0.2, cz: -0.02 }, { y: 0.78, rx: 0.12, rz: 0.1 },
  ]);
  add(profileMesh(tS, { segments: 30, rings: 16, capTop: true }), M.frame, torso);
  // pectoral slabs (detachable) around the reactor
  for (const s of [-1, 1]) {
    P(torso, tS, 0, 0.5, [[s * 0.07, -0.14, 0.02], [s * 0.36, -0.1, 0.03], [s * 0.34, 0.14, 0.03], [s * 0.08, 0.15, 0.02]][s > 0 ? 'slice' : 'reverse'](), { depth: 0.03, detachable: true });
  }
  P(torso, tS, 0, 0.27, [[-0.25, -0.1], [0.25, -0.1], [0.3, 0.07], [0.07, 0.11], [-0.07, 0.11], [-0.3, 0.07]], { depth: 0.026, detachable: true });
  for (let i = 0; i < 2; i++) P(torso, tS, 0, 0.1 - i * 0.07, rect(-0.17, -0.03, 0.17, 0.03, 0.01), { depth: 0.02, mat: M.armorDark });
  for (const s of [-1, 1]) P(torso, tS, s * Math.PI / 2, 0.42, rect(-0.2, -0.24, 0.2, 0.22, 0.02), { depth: 0.024, detachable: s > 0 });
  P(torso, tS, Math.PI, 0.44, rect(-0.34, -0.28, 0.34, 0.26, 0.02), { depth: 0.026 });
  // hazard stripes on the flanks (industrial markings)
  for (const s of [-1, 1]) P(torso, tS, s * 1.1, 0.24, rect(-0.03, -0.1, 0.03, 0.1, 0.004), { depth: 0.006, lift: 0.035, mat: M.hazard });

  // reactor: big ring housing + glowing core
  const reactor = group(torso, 0, 0.5, -0.36);
  add(lathe([[0, 0], [0.12, 0], [0.135, 0.03], [0.12, 0.06], [0.09, 0.055]], 28), M.piston, reactor).rotation.x = -Math.PI / 2;
  add(new THREE.CircleGeometry(0.095, 28), M.glow, reactor, 0, 0, -0.05).rotation.y = Math.PI;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    add(superEllipsoid(0.008, 0.022, 0.01, 0.5, 0.5, 6, 4), M.frame, reactor, Math.cos(a) * 0.1, Math.sin(a) * 0.1, -0.055).rotation.z = a;
  }
  const reactorLight = new THREE.PointLight(0x9fe4ff, 8, 9, 2);
  reactorLight.position.set(0, 0, -0.5);
  reactor.add(reactorLight);

  // shoulder housings: massive domes rising above the head line
  const domeS = profileSurface([{ y: -0.2, rx: 0.24, rz: 0.26 }, { y: 0.0, rx: 0.25, rz: 0.27 }, { y: 0.14, rx: 0.2, rz: 0.22 }, { y: 0.22, rx: 0.1, rz: 0.12 }, { y: 0.25, rx: 0.01, rz: 0.01 }]);

  // missile rack on the left housing
  const rack = group(torso, -0.4, 0.86, 0.05);
  add(superEllipsoid(0.14, 0.09, 0.18, 0.3, 0.3, 12, 8), M.armorDark, rack);
  const tubes = [];
  for (let i = 0; i < 6; i++) {
    const t = add(cyl(0.025, 0.06, 10), M.frame, rack, -0.07 + (i % 3) * 0.07, -0.02 + Math.floor(i / 3) * 0.06, -0.18);
    t.rotation.x = Math.PI / 2;
    tubes.push(new THREE.Vector3(-0.07 + (i % 3) * 0.07, -0.02 + Math.floor(i / 3) * 0.06, -0.22));
  }

  // ---------------- head: small helmet low between the shoulders ----------------
  const hS = profileSurface([{ y: -0.08, rx: 0.12, rz: 0.13 }, { y: 0.04, rx: 0.13, rz: 0.14 }, { y: 0.12, rx: 0.1, rz: 0.11 }, { y: 0.16, rx: 0.03, rz: 0.03 }]);
  add(profileMesh(hS, { segments: 22, rings: 8, capTop: true }), M.armor, head);
  P(head, hS, 0, 0.02, [[-0.1, -0.09], [0.1, -0.09], [0.11, 0.0], [0.06, 0.07], [-0.06, 0.07], [-0.11, 0.0]], { depth: 0.02, lift: 0.004 });
  const eyes = [];
  for (const s of [-1, 1]) {
    const e = add(superEllipsoid(0.034, 0.008, 0.008, 0.4, 0.4, 8, 4), M.eye, head, s * 0.045, 0.035, -0.155);
    e.rotation.z = s * 0.25;
    eyes.push(e);
  }
  for (let i = -2; i <= 2; i++) add(superEllipsoid(0.005, 0.025, 0.006, 0.5, 0.5, 6, 4), M.frame, head, i * 0.018, -0.04, -0.158);
  // neck guard collar
  add(tube([{ y: -0.1, rx: 0.2, rz: 0.18 }, { y: 0.02, rx: 0.18, rz: 0.16 }], 22, 2), M.armorDark, head, 0, -0.02, 0.02);

  // ---------------- arms ----------------
  const arms = {};
  const uaS = profileSurface([{ y: -0.4, rx: 0.1, rz: 0.11 }, { y: -0.18, rx: 0.13, rz: 0.13 }, { y: 0.0, rx: 0.13, rz: 0.14 }]);
  const faS = profileSurface([{ y: -0.42, rx: 0.13, rz: 0.14 }, { y: -0.2, rx: 0.15, rz: 0.16 }, { y: 0.0, rx: 0.12, rz: 0.13 }]);
  for (const s of [-1, 1]) {
    const key = s < 0 ? 'left' : 'right';
    const shoulder = group(torso, s * 0.52, 0.6, -0.02);
    add(profileMesh(domeS, { segments: 24, rings: 9, capTop: true }), M.armor, shoulder, s * 0.04, 0.06, 0);
    add(tube([{ y: -0.22, rx: 0.255, rz: 0.275 }, { y: -0.18, rx: 0.26, rz: 0.28 }], 24, 1), M.armorDark, shoulder, s * 0.04, 0.06, 0);
    add(profileMesh(uaS, { segments: 18, rings: 8 }), M.frame, shoulder);
    P(shoulder, uaS, s * Math.PI / 2, -0.2, rect(-0.12, -0.16, 0.12, 0.16, 0.015), { depth: 0.024, detachable: true });
    P(shoulder, uaS, 0, -0.2, rect(-0.09, -0.15, 0.09, 0.15, 0.015), { depth: 0.02 });
    // biceps piston
    add(cyl(0.022, 0.32), M.piston, shoulder, -s * 0.11, -0.2, -0.04);
    const elbow = group(shoulder, 0, -0.42, 0);
    add(superEllipsoid(0.12, 0.11, 0.12, 1, 1, 14, 10), M.frame, elbow);
    add(lathe([[0, -0.03], [0.07, -0.03], [0.07, 0.03], [0, 0.03]], 16), M.piston, elbow, s * 0.11, 0, 0).rotation.z = Math.PI / 2;
    add(profileMesh(faS, { segments: 18, rings: 8 }), M.armorDark, elbow);
    P(elbow, faS, 0, -0.2, rect(-0.15, -0.18, 0.15, 0.16, 0.02), { depth: 0.028, detachable: true });
    P(elbow, faS, Math.PI, -0.2, rect(-0.14, -0.16, 0.14, 0.16, 0.02), { depth: 0.024 });
    P(elbow, faS, s * Math.PI / 2, -0.2, rect(-0.1, -0.16, 0.1, 0.16, 0.02), { depth: 0.024 });
    const wrist = group(elbow, 0, -0.44, 0);
    const hand = group(wrist, 0, 0, 0);
    // oversized fist
    add(superEllipsoid(0.1, 0.11, 0.12, 0.45, 0.55, 14, 10), M.armor, hand, 0, -0.1, 0);
    for (let i = 0; i < 4; i++) add(superEllipsoid(0.028, 0.05, 0.028, 0.5, 0.7, 8, 6), M.armorDark, hand, 0, -0.2, -0.075 + i * 0.05);
    add(superEllipsoid(0.03, 0.05, 0.03, 0.5, 0.7, 8, 6), M.armorDark, hand, -s * 0.07, -0.12, -0.1);
    const palm = group(hand, 0, -0.12, 0);
    let gun = null;
    if (s > 0) {
      // rotary cannon along the outside of the right forearm
      gun = group(elbow, 0.16, -0.22, -0.02);
      add(tube([{ y: -0.2, rx: 0.06, rz: 0.06 }, { y: 0.16, rx: 0.065, rz: 0.065 }], 14, 2, { capTop: true }), M.frame, gun);
      const barrels = group(gun, 0, -0.22, 0);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        add(cyl(0.011, 0.34, 8), M.piston, barrels, Math.cos(a) * 0.032, -0.15, Math.sin(a) * 0.032);
      }
      add(cyl(0.05, 0.03, 14), M.armorDark, barrels, 0, -0.27, 0);
      gun.userData.barrels = barrels;
      gun.userData.muzzle = new THREE.Vector3(0, -0.55, 0);
    }
    arms[key] = { shoulder, elbow, wrist, hand, palm, gun, side: s };
  }

  // ---------------- legs ----------------
  const legs = {};
  const thS = profileSurface([{ y: -0.42, rx: 0.12, rz: 0.13 }, { y: -0.2, rx: 0.15, rz: 0.16 }, { y: 0.02, rx: 0.16, rz: 0.17 }]);
  const shS = profileSurface([{ y: -0.42, rx: 0.12, rz: 0.13 }, { y: -0.2, rx: 0.14, rz: 0.16, cz: 0.02 }, { y: 0.0, rx: 0.13, rz: 0.14 }]);
  for (const s of [-1, 1]) {
    const key = s < 0 ? 'left' : 'right';
    const hip = group(hips, s * 0.16, -0.1, 0);
    add(superEllipsoid(0.14, 0.13, 0.14, 1, 1, 14, 10), M.frame, hip);
    add(profileMesh(thS, { segments: 18, rings: 8 }), M.frame, hip);
    P(hip, thS, 0, -0.2, rect(-0.16, -0.17, 0.16, 0.18, 0.02), { depth: 0.028, detachable: true });
    P(hip, thS, s * Math.PI / 2, -0.2, rect(-0.12, -0.16, 0.12, 0.16, 0.02), { depth: 0.024 });
    P(hip, thS, Math.PI, -0.2, rect(-0.14, -0.16, 0.14, 0.16, 0.02), { depth: 0.024, mat: M.armorDark });
    const knee = group(hip, 0, -0.43, 0);
    add(lathe([[0, -0.09], [0.11, -0.09], [0.12, -0.05], [0.12, 0.05], [0.11, 0.09], [0, 0.09]], 18), M.armorDark, knee).rotation.z = Math.PI / 2;
    add(superEllipsoid(0.09, 0.1, 0.06, 0.6, 0.6, 12, 8), M.armor, knee, 0, 0.0, -0.12);
    add(profileMesh(shS, { segments: 18, rings: 8 }), M.frame, knee);
    P(knee, shS, 0, -0.2, rect(-0.15, -0.18, 0.15, 0.16, 0.02), { depth: 0.03, detachable: true });
    P(knee, shS, Math.PI, -0.22, rect(-0.13, -0.15, 0.13, 0.15, 0.02), { depth: 0.024 });
    for (const sx of [-1, 1]) add(cyl(0.02, 0.36), M.piston, knee, sx * 0.13, -0.18, 0.08);
    const ankle = group(knee, 0, -0.43, 0);
    add(superEllipsoid(0.11, 0.08, 0.11, 1, 1, 12, 8), M.frame, ankle);
    add(superEllipsoid(0.16, 0.09, 0.27, 0.35, 0.55, 18, 12), M.armor, ankle, 0, -0.07, -0.07);
    add(superEllipsoid(0.17, 0.02, 0.28, 0.2, 0.55, 16, 4), M.frame, ankle, 0, -0.15, -0.07);
    legs[key] = { hip, knee, ankle, side: s };
  }

  // ---------------- back thrusters ----------------
  const thrusters = [];
  for (const s of [-1, 1]) {
    const t = group(torso, s * 0.2, 0.36, 0.32);
    add(tube([{ y: -0.18, rx: 0.075, rz: 0.075 }, { y: 0.16, rx: 0.085, rz: 0.085 }], 14, 2, { capTop: true }), M.armorDark, t);
    add(lathe([[0.06, 0.0], [0.08, -0.06], [0.085, -0.08]], 14), M.frame, t, 0, -0.18, 0);
    add(lathe([[0, -0.075], [0.07, -0.075]], 14), M.nozzle, t, 0, -0.18, 0);
    const nozzle = group(t, 0, -0.26, 0);
    thrusters.push(nozzle);
  }

  // spark / smoke emitter anchors used as damage accumulates
  const damagePoints = [
    group(torso, 0.3, 0.5, -0.25), group(torso, -0.32, 0.4, -0.2), group(torso, 0.2, 0.2, 0.3),
    group(arms.right.elbow, 0, -0.1, 0), group(arms.left.shoulder, 0, -0.2, 0), group(legs.left.knee, 0, 0, -0.1),
    group(head, 0.1, 0.05, 0), group(torso, -0.15, 0.62, 0.25),
  ];

  bake(root);
  root.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return {
    root, body, hips, torso, head, arms, legs, reactor, reactorLight, eyes, plates, thrusters, damagePoints, rack, rackTubes: tubes,
    gun: arms.right.gun, scale, height: 1.95 * scale, mats: M,
  };
}

function bake(node) {
  for (const child of [...node.children]) if (!child.isMesh) bake(child);
  const meshes = node.children.filter((c) => c.isMesh && !c.userData.keep);
  if (meshes.length < 2) return;
  const by = new Map();
  for (const m of meshes) {
    if (!by.has(m.material)) by.set(m.material, []);
    by.get(m.material).push(m);
  }
  for (const [mat, list] of by) {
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
    node.add(new THREE.Mesh(merged, mat));
  }
}

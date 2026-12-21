// ---------------------------------------------------------------------------
// Wanted system — aircraft models (W3). One shared kit (geometries + materials) per AirForce.
//   helis  : paramil makeHeli() re-skinned through a variant kit (police white/blue, military grey, troop olive, SHIELD black)
//   jet    : NEW low-poly fighter (fuselage, swept wings, twin canted tails, intakes, afterburner, nav lights). Nose = -z.
//   recon  : long-wing high-altitude plane (no weapons)
//   quad   : small combat drone (4 rotor discs, red eye)
// All meshes are tagged userData.bigev like the paramil kit so the leak tests can count them.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { acquireKit, releaseKit, makeHeli, makeMissile } from '../../paramil/models.js';

const STD = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.5, ...o });
const BAS = (c, o = {}) => new THREE.MeshBasicMaterial({ color: c, toneMapped: false, ...o });
const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide };

function wingGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, -1.4); s.lineTo(6.6, 2.4); s.lineTo(6.6, 3.5); s.lineTo(0, 3.8); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: false });
  g.rotateX(Math.PI / 2); g.translate(0, 0.07, 0); return g;
}
function tailplaneGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.lineTo(3, 1.5); s.lineTo(3, 2.3); s.lineTo(0, 2.3); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false });
  g.rotateX(Math.PI / 2); g.translate(0, 0.05, 0); return g;
}
function longWingGeo() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.2); s.lineTo(12, 0.7); s.lineTo(12, 1.5); s.lineTo(0, 1.9); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: false });
  g.rotateX(Math.PI / 2); g.translate(0, 0.08, 0); return g;
}

export const LIVERY = {
  police: { body: 0xeceff2, accent: 0x1f56c4 },
  attack: { body: 0x5b626b, accent: 0x2a2f33 },
  troop: { body: 0x4b5348, accent: 0x2c312b },
  shield: { body: 0x0d1013, accent: 0x20b8ee },
};

export function buildAirKit() {
  const pk = acquireKit();
  const G = {
    jetFuse: new THREE.CylinderGeometry(0.36, 0.86, 9, 10).rotateX(-Math.PI / 2),
    jetNose: new THREE.ConeGeometry(0.4, 3.4, 10).rotateX(-Math.PI / 2),
    wing: wingGeo(), tailplane: tailplaneGeo(), longWing: longWingGeo(),
    nozzle: new THREE.CylinderGeometry(0.62, 0.78, 1.2, 10).rotateX(-Math.PI / 2),
    jetFlame: new THREE.ConeGeometry(0.55, 1, 10).rotateX(Math.PI / 2).translate(0, 0, 0.5),   // apex toward +z (backwards)
    ball: new THREE.SphereGeometry(1, 10, 8), nav: new THREE.SphereGeometry(0.22, 6, 5),
    box: new THREE.BoxGeometry(1, 1, 1), rdisc: new THREE.CylinderGeometry(1, 1, 0.04, 14),
    cone: new THREE.ConeGeometry(1, 1, 16, 1, true).translate(0, -0.5, 0),
    pool: new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2),
  };
  const M = {
    jetBody: STD(0x68727e, { roughness: 0.4, metalness: 0.65 }), jetDark: STD(0x1f2327, { roughness: 0.5 }), jetAcc: STD(0x8d2a2a, { roughness: 0.5 }),
    glass: STD(0x1c3a52, { metalness: 0.9, roughness: 0.12 }),
    burner: BAS(0xff8a30, { ...ADD, opacity: 0.85 }), burnCore: BAS(0xfff0b0, { ...ADD, opacity: 0.9 }),
    navR: BAS(0xff2a2a), navG: BAS(0x30ff60), navW: BAS(0xffffff),
    recon: STD(0xcfd4da, { roughness: 0.45, metalness: 0.3 }), reconDark: STD(0x4c5258, { roughness: 0.6 }),
    quad: STD(0x2d333b, { roughness: 0.4, metalness: 0.8 }), eye: BAS(0xff3020), rdisc: BAS(0x9aa4ad, { ...ADD, opacity: 0.22 }),
    cone: BAS(0xfff2c0, { ...ADD, opacity: 0.1, fog: false }), pool: BAS(0xfff2c0, { ...ADD, opacity: 0.12, fog: false }),
    strobeR: BAS(0xff2020), strobeB: BAS(0x2060ff), shieldAcc: BAS(0x20b8ee),
  };
  const liv = {};
  for (const [k, v] of Object.entries(LIVERY)) liv[k] = { body: STD(v.body, { roughness: 0.5, metalness: 0.4 }), accent: STD(v.accent, { roughness: 0.5 }) };
  // variant kits for paramil makeHeli (it only reads K.G[...] / K.M[...])
  const hk = {};
  for (const k of Object.keys(LIVERY)) hk[k] = { G: { ...pk.G, ...G }, M: { ...pk.M, ...M, body: liv[k].body, accent: liv[k].accent } };
  return { pk, G, M, liv, hk };
}
export function disposeAirKit(K) {
  for (const g of Object.values(K.G)) g.dispose();
  for (const m of Object.values(K.M)) m.dispose();
  for (const l of Object.values(K.liv)) { l.body.dispose(); l.accent.dispose(); }
  releaseKit();
}

const mk = (K, geo, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => {
  const m = new THREE.Mesh(K.G[geo] || geo, K.M[mat] || mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.userData.bigev = 1; return m;
};

// ---- helicopters ------------------------------------------------------------------------------
// type: 'police' | 'attack' | 'troop' | 'shield'. Returns { group, rotor, tail, lamp, cone, pool, strobes? }
export function makeAirHeli(K, type) {
  const Kh = K.hk[type], H = makeHeli(Kh), g = H.group;
  H.cone.material = K.M.cone; H.cone.frustumCulled = false; H.cone.visible = false;
  H.pool = new THREE.Mesh(K.G.pool, K.M.pool); H.pool.visible = false; H.pool.frustumCulled = false; H.pool.userData.bigev = 1;
  if (type === 'police') {
    H.sR = mk(Kh, 'nav', 'strobeR', -0.9, -1.0, 0.4, 1.6, 1.6, 1.6); H.sB = mk(Kh, 'nav', 'strobeB', 0.9, -1.0, 0.4, 1.6, 1.6, 1.6);
    g.add(H.sR, H.sB);
    g.add(mk(Kh, 'box', 'accent', 0, 0.0, 1.4, 2.62, 0.18, 1.6));              // blue belt stripe
  } else if (type === 'attack' || type === 'shield') {
    for (const s of [-1, 1]) { g.add(mk(Kh, 'box', 'accent', s * 1.9, -0.2, 0.2, 1.6, 0.12, 0.9)); g.add(mk(Kh, 'pod', 'dark', s * 2.5, -0.45, -0.1)); g.add(mk(Kh, 'pod', 'dark', s * 2.5, -0.1, -0.1)); }
    g.add(mk(Kh, 'tube', 'dark', 0, -1.0, -2.1, 0.3, 0.3, 0.3));                   // chin gun
    if (type === 'shield') g.add(mk(Kh, 'ball', 'shieldAcc', 0, 0.9, -0.2, 0.28, 0.12, 0.8).clone());
  } else if (type === 'troop') {
    for (const s of [-1, 1]) g.add(mk(Kh, 'box', 'accent', s * 1.45, 0.05, 0.7, 0.18, 1.1, 2.3));   // sliding doors
    g.add(mk(Kh, 'box', 'dark', 0, 1.15, 0.4, 1.4, 0.35, 1.8));
  }
    // searchlight: cone hangs from the lamp; cone/pool are placed by the AI each frame
  return H;
}

// ---- fighter jet -------------------------------------------------------------------------------
export function makeJet(K) {
  const g = new THREE.Group(); g.userData.bigev = 1;
  g.add(mk(K, 'jetFuse', 'jetBody'), mk(K, 'jetNose', 'jetDark', 0, 0, -6.1));
  g.add(mk(K, 'ball', 'glass', 0, 0.62, -2.3, 0.55, 0.5, 1.9));
  const w = mk(K, 'wing', 'jetBody', 0, -0.05, 0.4), w2 = mk(K, 'wing', 'jetBody', 0, -0.05, 0.4); w2.scale.x = -1; g.add(w, w2);
  const t = mk(K, 'tailplane', 'jetBody', 0, 0, 3.2), t2 = mk(K, 'tailplane', 'jetBody', 0, 0, 3.2); t2.scale.x = -1; g.add(t, t2);
  for (const s of [-1, 1]) {
    const fin = mk(K, 'box', 'jetBody', s * 1.1, 1.15, 3.3, 0.12, 2.1, 1.9); fin.rotation.z = -s * 0.26; fin.rotation.x = 0.22; g.add(fin);
    g.add(mk(K, 'box', 'jetDark', s * 0.98, -0.1, -1.0, 0.55, 0.75, 2.6));            // intakes
    g.add(mk(K, 'box', 'jetAcc', s * 3.4, 0.12, 2.3, 0.05, 0.05, 0.9).clone());       // wing stripe
    g.add(mk(K, 'nozzle', 'jetDark', s * 0.32, 0, 4.9, 0.55, 0.55, 0.9));
  }
  g.add(mk(K, 'nav', 'navR', -6.5, 0.1, 3.0), mk(K, 'nav', 'navG', 6.5, 0.1, 3.0));
  const strobe = mk(K, 'nav', 'navW', 0, 2.2, 4.1); g.add(strobe);
  const burn = new THREE.Group(); burn.userData.bigev = 1; burn.position.set(0, 0, 5.5);
  const f1 = mk(K, 'jetFlame', 'burner', 0, 0, 0, 1.4, 1.4, 6), f2 = mk(K, 'jetFlame', 'burnCore', 0, 0, 0, 0.8, 0.8, 3.4);
  burn.add(f1, f2); g.add(burn);
  return { group: g, burn, f1, f2, strobe };
}

// ---- recon plane ---------------------------------------------------------------------------------
export function makeRecon(K) {
  const g = new THREE.Group(); g.userData.bigev = 1;
  g.add(mk(K, 'ball', 'recon', 0, 0, 0, 0.8, 0.8, 5.2), mk(K, 'ball', 'reconDark', 0, 0.75, -2.2, 0.55, 0.5, 1.5));
  const w = mk(K, 'longWing', 'recon', 0, 0.2, -0.4), w2 = mk(K, 'longWing', 'recon', 0, 0.2, -0.4); w2.scale.x = -1; g.add(w, w2);
  for (const s of [-1, 1]) { const v = mk(K, 'box', 'recon', s * 0.9, 0.9, 4.6, 0.1, 1.9, 1.3); v.rotation.z = -s * 0.5; g.add(v); }
  g.add(mk(K, 'nozzle', 'reconDark', 0, 0.85, 4.2, 0.5, 0.5, 0.8));
  g.add(mk(K, 'nav', 'navR', -12, 0.3, 1.0), mk(K, 'nav', 'navG', 12, 0.3, 1.0));
  const strobe = mk(K, 'nav', 'navW', 0, 1.6, 5.2); g.add(strobe);
  return { group: g, strobe };
}

// ---- combat quad drone ------------------------------------------------------------------------------
export function makeQuad(K) {
  const g = new THREE.Group(); g.userData.bigev = 1;
  g.add(mk(K, 'box', 'quad', 0, 0, 0, 1.3, 0.45, 1.5), mk(K, 'ball', 'eye', 0, -0.05, -0.82, 0.22, 0.22, 0.22));
  const rotors = [];
  for (const [x, z] of [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]]) {
    const arm = mk(K, 'box', 'quad', x / 2, 0.05, z / 2, 0.18, 0.12, 0.18); arm.rotation.y = Math.atan2(x, z) + Math.PI / 2; arm.scale.x = 1.6; g.add(arm);
    const r = mk(K, 'rdisc', 'rdisc', x, 0.22, z, 0.75, 1, 0.75); g.add(r); rotors.push(r);
  }
  return { group: g, rotors, eye: g.children[1] };
}

export { makeMissile };

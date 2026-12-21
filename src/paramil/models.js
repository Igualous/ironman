// ---------------------------------------------------------------------------
// Models of the MERIDIAN CONTRACT GROUP (original, fictional paramilitary): helicopter, AA launcher, riot shield,
// sandbag/barrier ring, watch tower, banner with the faction emblem, missile, sniper laser and the commander's exo-armor.
// ONE shared kit (geometries + materials + emblem texture) per event: acquireKit() / releaseKit() are reference
// counted and the last release disposes everything (the actors' own meshes only ever reference the kit).
// All meshes are tagged userData.bigev so the leak tests can count them.
// ---------------------------------------------------------------------------
import * as THREE from 'three';

export const FACTION = { name: 'MERIDIAN CONTRACT GROUP', short: 'MCG', color: 0x3c4a3e, accent: 0xd8a23a, commander: 'COMMANDER RANE' };

let kit = null, refs = 0;
const MAT = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65, metalness: 0.45, ...o });

function emblem() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#1b2420'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#d8a23a'; g.lineWidth = 7; g.beginPath();
  for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.2832 + 0.5236; const x = 64 + Math.cos(a) * 46, y = 64 + Math.sin(a) * 46; i ? g.lineTo(x, y) : g.moveTo(x, y); }
  g.closePath(); g.stroke();
  g.lineWidth = 6; g.beginPath(); g.moveTo(26, 98); g.lineTo(102, 30); g.stroke();      // the "meridian" line
  g.fillStyle = '#d8a23a'; g.beginPath(); g.arc(64, 64, 11, 0, 6.2832); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function acquireKit() {
  refs++;
  if (kit) return kit;
  const G = {
    fuse: new THREE.SphereGeometry(1, 14, 10).scale(1.5, 1.35, 3.1), boom: new THREE.CylinderGeometry(0.28, 0.55, 5.6, 8).rotateX(Math.PI / 2), fin: new THREE.BoxGeometry(0.12, 1.6, 0.9),
    blade: new THREE.BoxGeometry(11, 0.06, 0.38), mast: new THREE.CylinderGeometry(0.16, 0.2, 0.7, 6), skid: new THREE.BoxGeometry(0.14, 0.14, 4.2), strut: new THREE.BoxGeometry(0.1, 0.9, 0.1),
    pod: new THREE.CylinderGeometry(0.22, 0.22, 1.5, 8).rotateX(Math.PI / 2), tblade: new THREE.BoxGeometry(0.06, 1.7, 0.2), lamp: new THREE.SphereGeometry(0.28, 8, 6), cone: new THREE.ConeGeometry(1, 1, 14, 1, true).translate(0, -0.5, 0),
    box: new THREE.BoxGeometry(1, 1, 1), cyl: new THREE.CylinderGeometry(1, 1, 1, 10), tube: new THREE.CylinderGeometry(0.28, 0.28, 3.2, 8).rotateX(Math.PI / 2), shield: new THREE.BoxGeometry(1.5, 1.9, 0.14), flag: new THREE.PlaneGeometry(2.4, 1.6),
    missile: new THREE.CylinderGeometry(0.2, 0.2, 2.2, 6).rotateX(Math.PI / 2), flame: new THREE.ConeGeometry(0.32, 1.4, 6).rotateX(-Math.PI / 2).translate(0, 0, 1.6), beam: new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5),
    disc: new THREE.CircleGeometry(1, 36).rotateX(-Math.PI / 2), pauldron: new THREE.SphereGeometry(0.55, 10, 8, 0, 6.2832, 0, 1.7), ring: new THREE.TorusGeometry(1.5, 0.07, 6, 28),
  };
  const tex = emblem();
  const M = {
    body: MAT(0x3c4a3e), dark: MAT(0x1d2124, { roughness: 0.5 }), glass: MAT(0x203038, { metalness: 0.9, roughness: 0.15 }), rotor: MAT(0x15181a, { roughness: 0.8 }), accent: MAT(0xd8a23a, { roughness: 0.5 }),
    sand: MAT(0x8a7d62, { roughness: 0.95, metalness: 0.05 }), concrete: MAT(0x777b7d, { roughness: 0.9, metalness: 0.1 }), light: new THREE.MeshBasicMaterial({ color: 0xfff2c0, toneMapped: false }),
    cone: new THREE.MeshBasicMaterial({ color: 0xfff2c0, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
    flag: new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }), shield: new THREE.MeshStandardMaterial({ color: 0x28323a, roughness: 0.4, metalness: 0.8, emissive: 0x0b3a52, emissiveIntensity: 0.6 }),
    missile: MAT(0xb8b8b0), flame: new THREE.MeshBasicMaterial({ color: 0xffa040, toneMapped: false }),
    laser: new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }),
    tele: new THREE.MeshBasicMaterial({ color: 0xff3a22, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }),
    field: new THREE.MeshBasicMaterial({ color: 0x4ad8ff, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, toneMapped: false }),
  };
  kit = { G, M, tex };
  return kit;
}
export function releaseKit() {
  if (--refs > 0 || !kit) return;
  refs = 0;
  for (const g of Object.values(kit.G)) g.dispose();
  for (const m of Object.values(kit.M)) m.dispose();
  kit.tex.dispose(); kit = null;
}
export const kitRefs = () => refs;

const mk = (K, geo, mat, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => { const m = new THREE.Mesh(K.G[geo] || geo, K.M[mat] || mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.userData.bigev = 1; return m; };

// ---- helicopter: nose toward -z (like every actor in the game). Returns { group, rotor, tail, lamp, cone }
export function makeHeli(K) {
  const g = new THREE.Group(); g.userData.bigev = 1;
  g.add(mk(K, 'fuse', 'body'), mk(K, 'boom', 'body', 0, 0.25, 4.4), mk(K, 'fin', 'body', 0, 0.95, 7), mk(K, 'mast', 'dark', 0, 1.7, 0));
  const canopy = mk(K, 'fuse', 'glass', 0, 0.28, -0.95, 0.82, 0.7, 0.45); g.add(canopy);
  const rotor = new THREE.Group(); rotor.position.y = 2.05; rotor.userData.bigev = 1;
  rotor.add(mk(K, 'blade', 'rotor'), mk(K, 'blade', 'rotor')); rotor.children[1].rotation.y = Math.PI / 2; g.add(rotor);
  const tail = new THREE.Group(); tail.position.set(0.3, 0.95, 7); tail.userData.bigev = 1; tail.add(mk(K, 'tblade', 'rotor'), mk(K, 'tblade', 'rotor')); tail.children[1].rotation.x = Math.PI / 2; g.add(tail);
  for (const s of [-1, 1]) { g.add(mk(K, 'skid', 'dark', s * 1.25, -1.55, 0), mk(K, 'strut', 'dark', s * 1.1, -1.1, -0.9), mk(K, 'strut', 'dark', s * 1.1, -1.1, 0.9), mk(K, 'pod', 'dark', s * 1.7, -0.5, -0.6)); }
  g.add(mk(K, 'box', 'accent', 0, 0.2, 1.4, 0.08, 0.5, 1.2));
  const lamp = mk(K, 'lamp', 'light', 0, -1.15, -2.4);
  const cone = mk(K, 'cone', 'cone', 0, -1.15, -2.4, 6, 40, 6); cone.rotation.x = 0.15; cone.visible = false;
  g.add(lamp, cone);
  return { group: g, rotor, tail, lamp, cone };
}
// ---- AA launcher: base + swivel head with 4 tubes
export function makeAA(K) {
  const g = new THREE.Group(); g.userData.bigev = 1;
  g.add(mk(K, 'cyl', 'dark', 0, 0.5, 0, 2, 1, 2));
  const head = new THREE.Group(); head.position.y = 1.4; head.userData.bigev = 1; g.add(head);
  head.add(mk(K, 'box', 'body', 0, 0.3, 0, 2.2, 1.1, 1.8));
  for (const [x, y] of [[-0.55, 0.8], [0.55, 0.8], [-0.55, 0.1], [0.55, 0.1]]) head.add(mk(K, 'tube', 'dark', x, y, -1.5));
  head.add(mk(K, 'lamp', 'flame', 0, 1.15, 0.2, 0.7, 0.7, 0.7));
  return { group: g, head, lamp: head.children[head.children.length - 1] };
}
export const makeShield = (K) => { const m = mk(K, 'shield', 'shield', 0, 1.15, -0.85); return m; };
export const makeFlag = (K) => { const g = new THREE.Group(); g.userData.bigev = 1; g.add(mk(K, 'cyl', 'dark', 0, 4, 0, 0.07, 8, 0.07)); const f = mk(K, 'flag', 'flag', 1.25, 6.4, 0); g.add(f); return g; };
export const makeMissile = (K) => { const g = new THREE.Group(); g.userData.bigev = 1; g.add(mk(K, 'missile', 'missile'), mk(K, 'flame', 'flame')); g.visible = false; return g; };
export const makeBeam = (K) => { const m = mk(K, 'beam', 'laser'); m.visible = false; m.frustumCulled = false; return m; };
export const makeDisc = (K) => { const m = mk(K, 'disc', 'tele'); m.visible = false; m.frustumCulled = false; return m; };
// sandbag / barrier ring + tower + command tent built from shared boxes
export function makeBaseProps(K, scene, ground, cx, cz, ang0 = 0, R = 15, gaps = [2]) {
  const out = [];
  const add = (geo, mat, x, z, y, sx, sy, sz, ry = 0) => { const m = mk(K, geo, mat, x, ground(x, z) + y, z, sx, sy, sz); m.rotation.y = ry; scene.add(m); out.push(m); return m; };
  for (let i = 0; i < 10; i++) {
    if (gaps.includes(i)) continue;
    const a = ang0 + (i / 10) * 6.2832; add('box', i % 2 ? 'sand' : 'concrete', cx + Math.cos(a) * R, cz + Math.sin(a) * R, 0.75, 4.6, 1.5, 1.3, -a + 1.5708);
  }
  add('box', 'concrete', cx + 7, cz - 6, 2.4, 2.4, 4.8, 2.4); add('box', 'dark', cx + 7, cz - 6, 5.3, 3.2, 0.6, 3.2);
  const f = makeFlag(K); f.position.set(cx - 2, ground(cx - 2, cz + 2), cz + 2); scene.add(f); out.push(f);
  return out;
}
// the commander's exo-armor, attached to the (scaled) soldier body: pauldrons, back frame, generator ring
export function makeExo(K) {
  const g = new THREE.Group(); g.userData.bigev = 1;
  g.add(mk(K, 'pauldron', 'accent', -0.75, 1.55, 0, 1.2, 1.2, 1.2), mk(K, 'pauldron', 'accent', 0.75, 1.55, 0, 1.2, 1.2, 1.2), mk(K, 'box', 'dark', 0, 1.2, 0.5, 0.9, 1.2, 0.5));
  g.add(mk(K, 'tube', 'dark', -0.5, 1.7, 0.55, 0.7, 0.7, 0.7), mk(K, 'tube', 'dark', 0.5, 1.7, 0.55, 0.7, 0.7, 0.7));
  const field = mk(K, 'ring', 'field', 0, 1.1, 0, 0.9, 0.9, 0.9); field.rotation.x = Math.PI / 2; g.add(field);
  return g;
}

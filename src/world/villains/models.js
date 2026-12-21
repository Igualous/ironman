// ---------------------------------------------------------------------------
// Procedural villain models. Every build() returns
//   { group, anchors, update(dt, boss), muzzle(off,out), setPhase(i), breakPart(id), setCloak(k) ... }
// Forward is +Z (Object3D.lookAt). Origin = body centre. Six distinct silhouettes:
//   GUNMETAL  bulky armored flyer: pauldron missile pods, back thruster pack, arm cannon
//   ARCLIGHT  slender conductor: tilted halo rings, spiked coil crown, orbiting orbs, live arcs
//   NIGHTJAR  hooded assassin: long split cloak, forearm blades, cloaking (alpha) + rim glow
//   BASTION   11 m combat robot: piston legs, chest plate over a core, shoulder cannons, hydraulic arms
//   TETRAD    scientist on a hover ring with four articulated mechanical arms and a dome seat
//   VANTAGE   light hunter: forward-swept wing thrusters, T visor, wrist missile racks, crest
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { Arcs } from '../../story/ch3/heroes.js';

const MC = new Map();
const mat = (c, o = {}) => { const k = c + JSON.stringify(o); let m = MC.get(k); if (!m) { m = new THREE.MeshStandardMaterial({ color: c, metalness: 0.65, roughness: 0.42, ...o }); MC.set(k, m); } return m; };
const glow = (c, i = 2.6) => mat(c, { emissive: c, emissiveIntensity: i, metalness: 0.1, roughness: 0.3 });
const bx = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cy = (a, b, h, s = 10) => new THREE.CylinderGeometry(a, b, h, s);
const sp = (r, w = 12, h = 8) => new THREE.SphereGeometry(r, w, h);
const cn = (r, h, s = 8) => new THREE.ConeGeometry(r, h, s);
const tr = (r, t, s = 6, l = 24) => new THREE.TorusGeometry(r, t, s, l);
function add(p, geo, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.castShadow = false; p.add(o); return o; }
const grp = (p, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); p?.add(g); return g; };
const _w = new THREE.Vector3();
const lerpA = (a, b, k) => a + (b - a) * k;

function flame(p, x, y, z, r, len, col = 0xffa040) {   // thruster flame cone pointing -Y
  const f = add(p, cn(r, len, 8), glow(col, 3), x, y - len * 0.5, z, Math.PI, 0, 0);
  f.userData.len = len; return f;
}
function muzzleFrom(model, node) { return (off, out) => node.getWorldPosition(out).add(off || _w.set(0, 0, 0)); }
function bank(model, boss, dt, k = 0.04) {   // lean into velocity (pitch) and bank (roll)
  const v = boss.vel, yaw = boss.group.rotation.y;
  const fwd = v.x * Math.sin(yaw) + v.z * Math.cos(yaw), side = v.x * Math.cos(yaw) - v.z * Math.sin(yaw);
  const px = THREE.MathUtils.clamp(fwd * k * 0.02, -0.5, 0.5), rz = THREE.MathUtils.clamp(-side * k * 0.02, -0.6, 0.6);
  model.rig.rotation.x += (px - model.rig.rotation.x) * Math.min(1, dt * 4);
  model.rig.rotation.z += (rz - model.rig.rotation.z) * Math.min(1, dt * 4);
}
function flicker(list, t, base, amp) { for (const f of list) f.scale.set(1, base + Math.sin(t * 40 + f.id) * amp + Math.random() * amp * 0.5, 1); }

// =========================================================== GUNMETAL
function gunmetal() {
  const g = grp(), rig = grp(g);
  const steel = mat(0x4b5159), dark = mat(0x23272d), plate = mat(0x6c747d, { metalness: 0.8, roughness: 0.32 }), orange = glow(0xff7a22, 2.4), inner = mat(0x3a1c14);
  const plates = [];
  const torso = add(rig, bx(1.9, 1.6, 1.15), steel, 0, 0.25, 0);
  const chest = add(rig, bx(1.7, 1.1, 0.35), plate, 0, 0.4, 0.62); plates.push(chest);
  add(rig, bx(0.5, 0.18, 0.1), orange, 0, 0.5, 0.82); add(rig, bx(0.5, 0.18, 0.1), orange, 0, 0.2, 0.82);
  add(rig, bx(1.2, 0.7, 0.9), dark, 0, -0.85, 0); add(rig, bx(1.5, 0.3, 1.0), steel, 0, -0.55, 0);
  const head = grp(rig, 0, 1.38, 0.1);
  add(head, sp(0.5, 14, 10), plate); add(head, bx(0.78, 0.17, 0.2), glow(0xff3a18, 3.2), 0, 0.02, 0.4); add(head, cy(0.12, 0.3, 0.55, 8), steel, 0, 0.5, -0.1, -0.3, 0, 0);
  const sh = [], pods = [];
  for (const s of [-1, 1]) {
    const arm = grp(rig, s * 1.25, 0.8, 0); sh.push(arm);
    const pd = add(arm, sp(0.78, 14, 10), plate, 0, 0.1, 0); pd.scale.set(1.1, 0.8, 1); plates.push(pd);
    const pod = add(arm, bx(0.8, 0.55, 0.9), dark, s * 0.15, 0.55, -0.1); pods.push(pod);
    for (let i = 0; i < 6; i++) add(pod, cy(0.1, 0.1, 0.4, 8), glow(0xffc070, 1.2), ((i % 3) - 1) * 0.24, (i < 3 ? 0.14 : -0.14), 0.5, Math.PI / 2, 0, 0);
    const ua = add(arm, cy(0.3, 0.26, 0.95, 10), steel, 0, -0.55, 0);
    const fa = grp(arm, 0, -1.05, 0); add(fa, cy(0.27, 0.34, 0.9, 10), dark, 0, -0.4, 0);
    if (s > 0) { // arm cannon
      add(fa, bx(0.55, 0.55, 1.8), plate, 0, -0.45, 0.8); const bar = add(fa, cy(0.17, 0.2, 1.3, 10), dark, 0, -0.45, 1.8, Math.PI / 2, 0, 0);
      add(fa, cy(0.2, 0.2, 0.12, 10), glow(0xffa040, 3), 0, -0.45, 2.5, Math.PI / 2, 0, 0); fa.userData.muz = grp(fa, 0, -0.45, 2.6); void bar;
      fa.rotation.x = -0.9;
    } else { add(fa, bx(0.15, 1.1, 0.8), plate, -0.35, -0.4, 0.15); plates.push(fa.children[fa.children.length - 1]); fa.rotation.x = -0.4; }
    const leg = grp(rig, s * 0.45, -1.2, 0); add(leg, cy(0.38, 0.3, 1.2, 10), steel, 0, -0.5, 0); add(leg, sp(0.3), plate, 0, -0.1, 0.18); add(leg, cy(0.3, 0.38, 1.0, 10), dark, 0, -1.4, 0.0); add(leg, bx(0.6, 0.3, 1.0), plate, 0, -2.05, 0.25);
    const fl = flame(leg, 0, -2.2, 0.1, 0.22, 1.4); fl.userData.leg = true; g.userData.fl = (g.userData.fl || []).concat(fl);
  }
  const pack = grp(rig, 0, 0.5, -0.8); add(pack, bx(1.5, 1.4, 0.55), dark); g.scale.setScalar(1.4); plates.push(add(pack, bx(1.1, 0.4, 0.2), plate, 0, 0.3, -0.35));
  for (const s of [-1, 1]) { add(pack, cy(0.36, 0.45, 0.8, 12), steel, s * 0.5, -0.9, -0.1); const f = flame(pack, s * 0.5, -1.3, -0.1, 0.34, 2.2, 0xffb050); g.userData.fl.push(f); add(pack, bx(0.1, 1.2, 0.9), plate, s * 1.1, 0.0, -0.1, 0, 0, s * 0.25); }
  const wire = add(rig, bx(1.4, 0.8, 0.3), glow(0xff3a2a, 1.4), 0, 0.3, 0.45); wire.visible = false;
  const hotMat = glow(0xffffff, 0.8), anchors = { podL: pods[0], podR: pods[1], pack, core: torso };
  const m = { group: g, rig, anchors, plates, arms: sh, head, broken: false };
  m.muzzle = (off, out) => sh[1].children.find((c) => c.userData?.muz)?.userData.muz.getWorldPosition(out) && out;
  m.muzzle = (off, out) => { const fa = sh[1].children[sh[1].children.length - 1]; (fa.userData.muz || fa).getWorldPosition(out); return out; };
  m.breakPart = (id) => {
    if (id === 'podL' || id === 'podR') { const p = id === 'podL' ? pods[0] : pods[1]; p.visible = false; }
    else if (id === 'pack') { for (const f of g.userData.fl.filter((x) => !x.userData.leg)) f.visible = false; g.userData.fl = g.userData.fl.filter((x) => x.userData.leg); }
  };
  m.breakArmor = (partial = true) => { m.broken = true; plates.forEach((p, i) => { if (!partial || i % 2 === 0) { p.visible = false; } }); wire.visible = true; chest.visible = false; };
  m.update = (dt, b) => {
    bank(m, b, dt, 0.5); const spd = b.vel.length();
    flicker(g.userData.fl, b.tt, 0.55 + Math.min(1, spd / 70) * 0.8, 0.18);
    sh[1].rotation.x = lerpA(sh[1].rotation.x, b.aiming ? -1.45 : -0.3, Math.min(1, dt * 6));
    rig.position.y = Math.sin(b.tt * 2) * 0.12;
    const hot = b.hitFlash > 0 ? 1 : 0; torso.material = hot ? hotMat : steel;
    if (b.exposedWire !== undefined) wire.visible = b.exposedWire;
  };
  m.setPhase = (i, b) => { if (i >= 3 && !m.broken) m.breakArmor(i === 3); if (i === 4) { orange.emissiveIntensity = 5; } };
  return m;
}

// =========================================================== ARCLIGHT
function arclight() {
  const g = grp(), rig = grp(g);
  const suit = mat(0x1a1d2a, { metalness: 0.4 }), cyan = glow(0x6fe3ff, 3), gold = mat(0xc9a240, { metalness: 0.9 }), ceram = mat(0xd8dde8, { metalness: 0.3 });
  add(rig, cy(0.34, 0.26, 1.3, 12), suit, 0, 0.1, 0); add(rig, cy(0.3, 0.38, 0.5, 12), suit, 0, 0.9, 0);
  add(rig, bx(0.08, 1.1, 0.04), cyan, 0, 0.1, 0.27); add(rig, bx(0.3, 0.06, 0.04), cyan, 0, 0.55, 0.3);
  const core = add(rig, sp(0.19, 12, 8), cyan, 0, 0.62, 0.3);
  const head = grp(rig, 0, 1.45, 0); add(head, sp(0.3, 12, 10), ceram); add(head, bx(0.4, 0.09, 0.2), cyan, 0, 0.0, 0.2);
  for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.28; add(head, cn(0.05, 0.75 + (i % 2) * 0.35, 5), gold, Math.cos(a) * 0.3, 0.38, Math.sin(a) * 0.3, Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4); }
  add(rig, cy(0.05, 0.05, 1.6, 6), gold, 0, 0.1, -0.35);
  const halo = [];
  for (let i = 0; i < 2; i++) { const r = add(rig, tr(1.5 + i * 0.5, 0.045, 6, 48), glow(i ? 0xb9f3ff : 0x6fe3ff, 2.2), 0, 0.8, 0); r.rotation.x = 1.2 + i * 0.5; r.rotation.z = i * 1.0; halo.push(r); }
  const arm = [];
  for (const s of [-1, 1]) {
    const a = grp(rig, s * 0.5, 0.95, 0); arm.push(a);
    add(a, cy(0.12, 0.09, 1.0, 8), suit, 0, -0.5, 0); add(a, bx(0.04, 0.9, 0.04), cyan, 0, -0.5, 0.1);
    const h = grp(a, 0, -1.05, 0); add(h, cy(0.2, 0.15, 0.4, 10), gold, 0, -0.1, 0); add(h, tr(0.17, 0.03, 6, 16), cyan, 0, -0.18, 0, Math.PI / 2, 0, 0);
    a.userData.hand = h;
    add(rig, cy(0.14, 0.12, 1.1, 8), suit, s * 0.2, -0.95, 0); add(rig, cy(0.12, 0.1, 1.0, 8), suit, s * 0.2, -1.95, 0.05); add(rig, bx(0.2, 0.1, 0.5), gold, s * 0.2, -2.5, 0.12);
  }
  const orbs = [];
  for (let i = 0; i < 3; i++) { const o = add(g, sp(0.55, 14, 10), mat(0x1c2a44, { emissive: 0x38b8ff, emissiveIntensity: 1.4, metalness: 0.2 })); add(o, tr(0.7, 0.03, 5, 20), cyan); orbs.push(o); }
  const arcs = new Arcs(rig, 6, 0x9fe8ff, 1.8); arcs.lines.forEach((l) => l.position.set(0, 0.7, 0));
  g.scale.setScalar(1.4);
  const m = { group: g, rig, anchors: { core, orb0: orbs[0], orb1: orbs[1], orb2: orbs[2] }, orbs, arcs, charge: 0 };
  m.dispose = () => arcs.mat.dispose();
  m.breakPart = (id) => { if (id.startsWith('orb')) orbs[+id[3]].visible = false; };
  m.muzzle = (off, out) => { arm[0].userData.hand.getWorldPosition(out); return out; };
  m.handPos = (i, out) => arm[i].userData.hand.getWorldPosition(out);
  m.update = (dt, b) => {
    m.charge += ((b.charge || 0) - m.charge) * Math.min(1, dt * 6);
    halo.forEach((r, i) => { r.rotation.y += dt * (1.4 + i * 0.9) * (1 + m.charge * 2); });
    core.scale.setScalar(1 + Math.sin(b.tt * 6) * 0.15 + m.charge * 0.7);
    arcs.update(dt, 0.35 + m.charge);
    const raise = b.cast ? 1 : 0; arm.forEach((a, i) => { a.rotation.x = lerpA(a.rotation.x, raise ? -2.4 : -0.2, Math.min(1, dt * 6)); a.rotation.z = (i ? -1 : 1) * (raise ? 0.5 : 0.25); });
    orbs.forEach((o, i) => { o.visible = !!b.orbOn && !b.part('orb' + i)?.dead; const a = b.tt * 1.3 + i * 2.09; o.position.set(Math.cos(a) * 3.2, 1 + Math.sin(a * 1.7) * 0.6, Math.sin(a) * 3.2); });
    bank(m, b, dt, 0.4); rig.position.y = Math.sin(b.tt * 2.4) * 0.15;
  };
  return m;
}

// =========================================================== NIGHTJAR
function nightjar() {
  const g = grp(), rig = grp(g);
  // violet rim/emissive so the silhouette reads against dark city blocks (a plain black shape looks like a water tank); fades with the cloak
  const cloak = new THREE.MeshStandardMaterial({ color: 0x1d1a30, metalness: 0.2, roughness: 0.75, transparent: true, side: THREE.DoubleSide, emissive: 0x2a1566, emissiveIntensity: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x25243a, metalness: 0.5, roughness: 0.45, transparent: true, emissive: 0x2a1a60, emissiveIntensity: 0.45 });
  const rim = new THREE.MeshStandardMaterial({ color: 0x20242e, emissive: 0x8f6bff, emissiveIntensity: 0.9, transparent: true });
  const eye = new THREE.MeshStandardMaterial({ color: 0xffb040, emissive: 0xffb040, emissiveIntensity: 3, transparent: true });
  const blade = new THREE.MeshStandardMaterial({ color: 0xb8c0cc, metalness: 1, roughness: 0.15, emissive: 0x4a3a8a, emissiveIntensity: 0.5, transparent: true });
  const mats = [cloak, dark, rim, eye, blade];
  add(rig, cy(0.28, 0.2, 1.1, 10), dark, 0, 0.25, 0); add(rig, bx(0.7, 0.18, 0.4), rim, 0, 0.7, 0);
  const head = grp(rig, 0, 1.15, 0.05); add(head, sp(0.26, 10, 8), dark); const hood = add(head, sp(0.34, 12, 10, 0, 6.3, 0, 2.2), cloak, 0, 0.03, -0.05, -0.3, 0, 0); hood.scale.set(1, 1.1, 1.15);
  add(head, bx(0.28, 0.05, 0.1), eye, 0, 0.0, 0.26);
  // split cloak: long tapered strips that trail
  const strips = [];
  for (let i = 0; i < 5; i++) { const s = add(rig, new THREE.PlaneGeometry(0.42, 1.9 + (i % 2) * 0.5), cloak, (i - 2) * 0.28, -0.35 - (i % 2) * 0.2, -0.38, 0, 0, 0); s.geometry.translate(0, -0.95, 0); s.position.set((i - 2) * 0.27, 1.0, -0.34); strips.push(s); }
  const arms = [];
  for (const s of [-1, 1]) {
    const a = grp(rig, s * 0.42, 0.75, 0); arms.push(a);
    add(a, cy(0.1, 0.08, 0.9, 8), dark, 0, -0.45, 0); const f = grp(a, 0, -0.95, 0); add(f, cy(0.1, 0.09, 0.7, 8), dark, 0, -0.3, 0);
    add(f, bx(0.04, 0.05, 1.5), blade, 0, -0.62, 0.7).rotation.z = 0; add(f, bx(0.09, 0.12, 0.3), dark, 0, -0.62, 0.1);
    a.userData.f = f; a.rotation.x = -0.3;
    add(rig, cy(0.13, 0.09, 1.05, 8), dark, s * 0.17, -0.85, 0); add(rig, cy(0.09, 0.1, 1.0, 8), dark, s * 0.17, -1.8, 0.0); add(rig, bx(0.16, 0.1, 0.4), dark, s * 0.17, -2.3, 0.1);
  }
  for (let i = 0; i < 3; i++) add(rig, cy(0.06, 0.06, 0.2, 8), glow(0x6a6a7a, 0.4), -0.3 + i * 0.3, 0.1, 0.34, Math.PI / 2, 0, 0);   // smoke canisters
  add(rig, bx(0.5, 0.3, 0.3), dark, 0.0, 0.55, -0.35);   // recon drone bay
  g.scale.setScalar(1.25);
  const m = { group: g, rig, anchors: {}, mats, cloak: 0, rim };
  m.dispose = () => { for (const x of mats) x.dispose(); };
  m.setCloak = (k) => { m.cloak = k; const o = lerpA(1, 0.035, k); for (const x of mats) x.opacity = x === rim ? Math.max(o, 0.05) : o; cloak.emissiveIntensity = 0.5 * (1 - k); dark.emissiveIntensity = 0.45 * (1 - k); rim.emissiveIntensity = 0.9 + (k > 0.5 ? 1.8 * (1 - Math.abs(k - 0.7)) : 0); };
  m.muzzle = (off, out) => { arms[1].userData.f.getWorldPosition(out); return out; };
  m.update = (dt, b) => {
    const k = b.cloak ?? 0; if (Math.abs(k - m.cloak) > 0.005) m.setCloak(k);
    bank(m, b, dt, 0.35); const sp2 = b.vel.length();
    strips.forEach((s, i) => { s.rotation.x = 0.1 + Math.min(1.1, sp2 * 0.03) + Math.sin(b.tt * 3 + i) * 0.08; });
    arms.forEach((a, i) => { a.rotation.x = lerpA(a.rotation.x, b.slash ? -1.7 + Math.sin(b.tt * 30) * 0.2 : -0.3, Math.min(1, dt * 10)); a.rotation.z = (i ? -1 : 1) * (b.slash ? 0.4 : 0.1); });
    rig.position.y = Math.sin(b.tt * 3) * 0.06;
  };
  return m;
}

// =========================================================== BASTION (11 m robot, destructible parts)
function bastion() {
  const g = grp(), rig = grp(g);
  const hull = mat(0x555c64), dark = mat(0x23272c), plate = mat(0x7b838c, { metalness: 0.85, roughness: 0.3 }), hazard = mat(0xd8a020, { metalness: 0.5 }), red = glow(0xff3030, 3), steel = mat(0x8c939b, { metalness: 0.95, roughness: 0.2 });
  const A = {};
  // legs (centre y = 0 is mid-body at ~5.6 m above the ground)
  const legs = [];
  for (const s of [-1, 1]) {
    const l = grp(rig, s * 2.2, -2.0, 0); legs.push(l);
    add(l, bx(1.8, 2.8, 2.0), hull, 0, -1.2, 0); add(l, cy(0.25, 0.25, 2.8, 8), steel, s * 0.9, -1.2, 0.9); add(l, bx(1.4, 3.0, 1.6), dark, 0, -3.5, 0.2); add(l, cy(0.2, 0.2, 2.6, 8), steel, 0, -3.3, 1.2);
    add(l, bx(2.6, 0.8, 3.6), plate, 0, -5.0, 0.4); add(l, bx(2.7, 0.2, 3.7), hazard, 0, -4.75, 0.4);
  }
  const torso = add(rig, bx(6.4, 4.2, 3.6), hull, 0, 1.4, 0); add(rig, bx(4.4, 1.6, 2.6), dark, 0, -0.8, 0);
  A.hull = torso;
  const chestPlate = add(rig, bx(4.4, 2.8, 0.7), plate, 0, 1.5, 1.9); A.plate = chestPlate;
  add(rig, bx(4.4, 0.25, 0.8), hazard, 0, 2.7, 1.95); add(rig, bx(4.4, 0.25, 0.8), hazard, 0, 0.3, 1.95);
  const core = add(rig, sp(1.0, 14, 10), glow(0xff5030, 3.4), 0, 1.5, 1.2); A.core = core; core.scale.set(1, 1, 0.8);
  add(core, tr(1.2, 0.12, 8, 24), dark);
  const coreBack = add(rig, sp(0.7, 10, 8), glow(0xff5030, 1.4), 0, 2.2, -1.9);
  const head = grp(rig, 0, 4.1, 0.6); add(head, bx(1.9, 1.2, 1.7), dark); add(head, sp(0.45), red, 0, 0, 0.9); add(head, cy(0.05, 0.05, 1.8, 5), steel, 0.7, 1.2, -0.3);
  const sh = [];
  for (const s of [-1, 1]) {
    const mount = grp(rig, s * 4.0, 3.3, 0); sh.push(mount);
    const ca = add(mount, sp(1.6, 12, 8), plate, 0, 0.2, 0); ca.scale.set(1.1, 0.8, 1.1); A['pauldron' + s] = ca;
    const can = grp(mount, 0, 1.0, 0.4); add(can, cy(0.55, 0.65, 4.2, 12), dark, 0, 0, 2.2, Math.PI / 2, 0, 0); add(can, cy(0.7, 0.7, 0.6, 12), steel, 0, 0, 4.2, Math.PI / 2, 0, 0); can.userData.tip = grp(can, 0, 0, 4.6);
    A[s < 0 ? 'cannonL' : 'cannonR'] = can; mount.userData.can = can;
    const arm = grp(rig, s * 4.6, 0.6, 0.2); sh.push(arm);
    add(arm, bx(1.7, 3.0, 1.8), hull, 0, -1.3, 0); add(arm, cy(0.35, 0.35, 2.4, 8), steel, s * 0.9, -1.3, 0.9);
    const fo = grp(arm, 0, -2.9, 0); add(fo, bx(2.0, 3.2, 2.2), plate, 0, -1.4, 0.2); add(fo, bx(2.6, 1.8, 2.8), dark, 0, -3.4, 0.3); add(fo, bx(2.7, 0.3, 2.9), hazard, 0, -2.4, 0.3);
    A[s < 0 ? 'armL' : 'armR'] = fo; arm.userData.fo = fo; arm.userData.s = s;
  }
  for (const x of [-1.8, 1.8]) { add(rig, cy(0.35, 0.45, 3.2, 8), dark, x, 3.8, -1.8); const sm = grp(rig, x, 5.5, -1.8); sm.userData.smoke = true; }
  g.userData.stacks = [];
  const wire = [];
  const m = { group: g, rig, anchors: A, legs, sh, head, core, coreBack, parts: {}, broke: {} };
  m.muzzle = (off, out) => { const c = sh.find((x) => x.userData.can && x.userData.s === undefined && x.position.x > 0)?.userData.can || sh[2].userData.can; c.userData.tip.getWorldPosition(out); return out; };
  m.tip = (side, out) => { (side < 0 ? sh[0] : sh[2]).userData.can.userData.tip.getWorldPosition(out); return out; };
  m.breakPart = (id) => {
    m.broke[id] = true;
    const kill = (o, sm = true) => { if (o) { o.visible = false; } };
    if (id === 'cannonL') kill(sh[0].userData.can); else if (id === 'cannonR') kill(sh[2].userData.can);
    else if (id === 'armL') { sh[1].userData.fo.rotation.set(0.6, 0, -0.5); sh[1].userData.fo.children.forEach((c) => { c.material = dark; }); }
    else if (id === 'armR') { sh[3].userData.fo.rotation.set(0.6, 0, 0.5); sh[3].userData.fo.children.forEach((c) => { c.material = dark; }); }
    else if (id === 'plate') { chestPlate.visible = false; core.scale.setScalar(1.15); }
    else if (id === 'core') { core.visible = false; }
  };
  m.update = (dt, b) => {
    const st = b.walk ?? 0, w = b.tt * 2.1;
    legs[0].rotation.x = Math.sin(w) * 0.5 * st; legs[1].rotation.x = -Math.sin(w) * 0.5 * st;
    rig.position.y = Math.abs(Math.sin(w)) * 0.35 * st; rig.rotation.z = Math.sin(w) * 0.04 * st;
    // arms swing / slam
    const slam = b.slam ?? 0;   // 0..1 raise then smash
    sh[1].rotation.x = lerpA(sh[1].rotation.x, b.armSlamL ? (b.slamPhase === 'up' ? -2.4 : 0.35) : Math.sin(w) * 0.25 * st, Math.min(1, dt * 9));
    sh[3].rotation.x = lerpA(sh[3].rotation.x, b.armSlamR ? (b.slamPhase === 'up' ? -2.4 : 0.35) : -Math.sin(w) * 0.25 * st, Math.min(1, dt * 9));
    void slam;
    const pulse = 2.4 + Math.sin(b.tt * 5) * 1.2 + (b.hitFlash > 0 ? 3 : 0) + ((b.exposed ? 1 : 0) * 2);
    core.material.emissiveIntensity = pulse; coreBack.material.emissiveIntensity = 1 + Math.sin(b.tt * 4) * 0.6;
    for (const k of [-1, 1]) { const c = (k < 0 ? sh[0] : sh[2]).userData.can; if (c) c.rotation.x = lerpA(c.rotation.x, -(b.aimPitch ?? 0), Math.min(1, dt * 5)); }
    m.head.rotation.y = lerpA(m.head.rotation.y, b.headYaw ?? 0, Math.min(1, dt * 4));
  };
  m.yOffset = 5.6;
  return m;
}

// =========================================================== TETRAD
function tetrad() {
  const g = grp(), rig = grp(g);
  const white = mat(0xdde2ea, { metalness: 0.3, roughness: 0.5 }), dark = mat(0x2a2f38), teal = glow(0x40ffc8, 2.6), brass = mat(0xb08a3a, { metalness: 0.9 }), coat = mat(0xe7e3d6, { metalness: 0.05, roughness: 0.9 });
  const ring = add(rig, tr(2.2, 0.35, 8, 36), dark, 0, -1.3, 0, Math.PI / 2, 0, 0); add(rig, tr(2.2, 0.08, 6, 36), teal, 0, -1.1, 0, Math.PI / 2, 0, 0);
  for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.78; add(rig, cy(0.3, 0.4, 0.5, 8), dark, Math.cos(a) * 2.2, -1.5, Math.sin(a) * 2.2); g.userData.th = (g.userData.th || []).concat(flame(rig, Math.cos(a) * 2.2, -1.7, Math.sin(a) * 2.2, 0.25, 1.2, 0x40ffc8)); }
  add(rig, cy(0.9, 1.3, 1.3, 12), dark, 0, -0.65, 0);
  add(rig, sp(1.35, 16, 10), mat(0x9ad8e8, { transparent: true, opacity: 0.28, metalness: 0.1, roughness: 0.1 }), 0, 0.6, 0);
  // the scientist: torso in a lab coat, head with goggles
  add(rig, cy(0.38, 0.5, 1.1, 10), coat, 0, 0.1, 0); add(rig, bx(0.9, 0.2, 0.5), brass, 0, 0.55, 0);
  const head = grp(rig, 0, 0.95, 0); add(head, sp(0.28, 12, 10), mat(0xd8aa8a, { metalness: 0.0, roughness: 0.8 })); add(head, tr(0.2, 0.05, 6, 14), brass, 0, 0.04, 0.2, 0, 0, 0); add(head, bx(0.6, 0.18, 0.24), glow(0xffc040, 1.6), 0, 0.04, 0.2);
  add(head, cy(0.02, 0.02, 0.9, 5), brass, 0.18, 0.7, -0.1, 0.1, 0, 0.1);
  const arms = [];
  for (let k = 0; k < 4; k++) {
    const side = k % 2 ? 1 : -1, up = k < 2 ? 1 : -1;
    const a = grp(rig, side * 0.5, 0.35 + up * 0.15, -0.35);
    add(a, sp(0.25), brass); const s1 = grp(a); add(s1, cy(0.14, 0.11, 1.8, 8), dark, 0, 0, 0.9, Math.PI / 2, 0, 0); const s2 = grp(s1, 0, 0, 1.8); add(s2, sp(0.16), brass);
    add(s2, cy(0.11, 0.09, 1.6, 8), white, 0, 0, 0.8, Math.PI / 2, 0, 0); const s3 = grp(s2, 0, 0, 1.6);
    for (let c = -1; c <= 1; c += 2) add(s3, cn(0.06, 0.55, 5), steel2(), c * 0.1, 0, 0.25, Math.PI / 2, 0, 0);
    a.userData = { s1, s2, s3, side, up, rest: [side * 0.6 + 0.4 * side, up * 0.5 - 0.1] };
    arms.push(a);
  }
  function steel2() { return mat(0xaab2bd, { metalness: 1, roughness: 0.2 }); }
  g.scale.setScalar(2);
  const m = { group: g, rig, anchors: {}, arms, shield: null, ring, extras: [] };
  // scene-space props the brain drives: 4 deployable auto-turrets and 6 floor traps (mine / field), all pooled
  const tGeo = { base: cy(1.3, 1.8, 1.0, 10), dome: sp(1.0, 10, 8), barrel: cy(0.16, 0.2, 2.4, 6), eye: sp(0.22, 6, 6) };
  m.turrets = [];
  for (let i = 0; i < 4; i++) {
    const t = grp(); t.visible = false; add(t, tGeo.base, dark, 0, 0.5, 0);
    const head = grp(t, 0, 1.5, 0); add(head, tGeo.dome, mat(0x59616d), 0, 0, 0); add(head, tGeo.barrel, dark, 0, 0, 1.3, Math.PI / 2, 0, 0); add(head, tGeo.eye, teal, 0, 0.35, 0.9);
    t.userData.head = head; m.turrets.push(t); m.extras.push(t);
  }
  const trGeo = { disc: cy(1, 1, 0.15, 20), ring: tr(1, 0.05, 5, 28) };
  const trMats = [];
  m.traps = [];
  for (let i = 0; i < 6; i++) {
    const t = grp(); t.visible = false;
    const dm = new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending });
    const rm = new THREE.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    trMats.push(dm, rm);
    const d = add(t, trGeo.disc, dm, 0, 0.08, 0), r = add(t, trGeo.ring, rm, 0, 0.12, 0, Math.PI / 2, 0, 0);
    t.userData = { d, r, dm, rm, on: false, kind: 'mine', R: 3, arm: 0, life: 0, hit: false };
    m.traps.push(t); m.extras.push(t);
  }
  m.dispose = () => { for (const x of trMats) x.dispose(); };
  const bubble = add(g, sp(3.4, 20, 14), mat(0x40ffc8, { transparent: true, opacity: 0.16, emissive: 0x40ffc8, emissiveIntensity: 0.8, depthWrite: false, side: THREE.DoubleSide }), 0, 0, 0); bubble.visible = false; m.bubble = bubble;
  const tmp = new THREE.Vector3();
  m.tipPos = (k, out) => { const s3 = arms[k].userData.s3; s3.getWorldPosition(out); return out; };
  m.muzzle = (off, out) => m.tipPos(0, out);
  m.update = (dt, b) => {
    arms.forEach((a, k) => {
      const U = a.userData; let yaw = U.rest[0] + Math.sin(b.tt * 1.6 + k * 1.7) * 0.25, pit = U.rest[1] + Math.sin(b.tt * 1.3 + k) * 0.18, curl = 0.5 + Math.sin(b.tt * 2 + k) * 0.2;
      const ext = b.armExt ?? 0;   // 0..1: reaches toward the armTarget
      if (ext > 0 && b.armTarget) {
        a.getWorldPosition(tmp); const lx = a.worldToLocal(tmp.copy(b.armTarget)); const ty = Math.atan2(lx.x, lx.z), tp = -Math.atan2(lx.y, Math.hypot(lx.x, lx.z));
        yaw = lerpA(yaw, ty, ext * (k === b.armSel || b.armSel === -1 ? 1 : 0.2)); pit = lerpA(pit, tp, ext * (k === b.armSel || b.armSel === -1 ? 1 : 0.2)); curl = lerpA(curl, 0.05, ext);
      }
      a.rotation.set(0, 0, 0); a.rotation.y = yaw; a.rotation.x = pit; U.s2.rotation.y = curl * (U.side); U.s3.rotation.x = -curl * 0.6;
    });
    flicker(g.userData.th, b.tt, 0.7, 0.2);
    bank(m, b, dt, 0.3); rig.position.y = Math.sin(b.tt * 1.8) * 0.2; ring.rotation.z += dt * 0.8;
    for (const t of m.traps) {
      const U = t.userData; t.visible = U.on; if (!U.on) continue;
      const armed = U.arm >= 1, pulse = armed ? 0.55 + 0.45 * Math.sin(b.tt * 14) : 0.5 + 0.3 * Math.sin(b.tt * 5);
      const c = armed ? 0xff3a30 : U.kind === 'field' ? 0x40ffc8 : 0xffa030;
      U.dm.color.setHex(c); U.rm.color.setHex(c); U.dm.opacity = (U.kind === 'field' ? 0.22 : 0.3) * pulse; U.rm.opacity = 0.35 + 0.6 * pulse;
      t.scale.set(U.R, 1, U.R); if (!armed) U.r.scale.setScalar(0.4 + 0.6 * U.arm);
      else U.r.scale.setScalar(1);
    }
    bubble.visible = !!b.bubbleOn; if (bubble.visible) bubble.material.opacity = 0.14 + Math.sin(b.tt * 6) * 0.05;
  };
  return m;
}

// =========================================================== VANTAGE
function vantage() {
  const g = grp(), rig = grp(g);
  const armor = mat(0x2d3036, { metalness: 0.8, roughness: 0.3 }), gold = mat(0xd8a838, { metalness: 0.95, roughness: 0.25 }), red = glow(0xff2a3a, 3.2), dark = mat(0x16181c);
  add(rig, cy(0.3, 0.22, 1.2, 10), armor, 0, 0.1, 0).scale.z = 0.8; add(rig, bx(0.5, 0.5, 0.1), gold, 0, 0.4, 0.28); add(rig, cy(0.22, 0.28, 0.4, 10), dark, 0, -0.55, 0);
  const head = grp(rig, 0, 0.95, 0.04); add(head, sp(0.3, 12, 10), armor); add(head, bx(0.5, 0.09, 0.2), red, 0, 0.06, 0.22); add(head, bx(0.09, 0.3, 0.2), red, 0, -0.06, 0.22); add(head, cn(0.1, 1.1, 5), gold, 0, 0.1, -0.6, -1.35, 0, 0);
  const wings = [], fl = [];
  for (const s of [-1, 1]) {
    const w = grp(rig, s * 0.35, 0.4, -0.4); wings.push(w);
    const bl = add(w, bx(0.14, 0.05, 2.4), armor, s * 0.9, 0, 0.0, 0, s * 0.5, 0); bl.scale.set(1, 1, 1); add(w, bx(0.1, 0.06, 1.4), gold, s * 1.5, 0, -0.5, 0, s * 0.3, 0);
    add(w, cy(0.2, 0.26, 0.7, 10), dark, s * 0.5, 0, -0.5, Math.PI / 2, 0, 0); fl.push(add(w, cn(0.17, 1.7, 8), glow(0xff5a2a, 3), s * 0.5, 0, -1.55, -Math.PI / 2, 0, 0));
  }
  const arms = [];
  for (const s of [-1, 1]) {
    const a = grp(rig, s * 0.42, 0.65, 0); arms.push(a);
    add(a, cy(0.1, 0.08, 0.85, 8), armor, 0, -0.42, 0); const f = grp(a, 0, -0.88, 0); add(f, cy(0.11, 0.1, 0.65, 8), armor, 0, -0.3, 0);
    const rack = add(f, bx(0.26, 0.2, 0.7), gold, s * 0.12, -0.3, 0.3); for (let i = 0; i < 3; i++) add(rack, cn(0.05, 0.3, 6), red, (i - 1) * 0.07, 0, 0.45, Math.PI / 2, 0, 0);
    a.rotation.x = -0.25; a.userData.f = f; add(rig, cy(0.13, 0.1, 1.0, 8), armor, s * 0.16, -0.95, 0); add(rig, cy(0.1, 0.1, 1.0, 8), armor, s * 0.16, -1.9, 0); add(rig, bx(0.18, 0.1, 0.45), dark, s * 0.16, -2.4, 0.1); fl.push(add(rig, cn(0.1, 0.8, 6), glow(0xff8a3a, 3), s * 0.16, -2.9, 0, Math.PI, 0, 0));
  }
  g.scale.setScalar(1.25);
  const m = { group: g, rig, anchors: {} };
  m.muzzle = (off, out) => { arms[1].userData.f.getWorldPosition(out); return out; };
  m.update = (dt, b) => {
    bank(m, b, dt, 0.5); const k = Math.min(1, b.vel.length() / 90);
    wings.forEach((w, i) => { const s = i ? 1 : -1; w.rotation.y = s * (0.15 + (b.wingSweep ?? k) * 0.5); w.rotation.z = s * (b.roll ?? 0) * 0.3; });
    flicker(fl, b.tt, 0.6 + k * 0.9, 0.2);
    if (b.rolling > 0) rig.rotation.z = b.rollAng; else rig.rotation.z += ((b.roll ?? 0) - rig.rotation.z) * Math.min(1, dt * 8);
    arms[1].rotation.x = lerpA(arms[1].rotation.x, b.aiming ? -1.5 : -0.25, Math.min(1, dt * 6));
  };
  return m;
}

export const MODELS = { gunmetal, arclight, nightjar, bastion, tetrad, vantage };
export const buildModel = (id) => MODELS[id]();

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { armMaterials } from './robotarm.js';

// ---------------------------------------------------------------------------
// The suit-up bay: a workshop built around a circular assembly platform.
//
//  - platform (origin, wearer faces -Z) with three floor hatches and ring
//    lifts that raise the inner sleeves of the legs and pelvis
//  - an overhead ring rail that carries the two ceiling-mounted arms
//  - three storage bays (left, right, back), four shelves each, behind
//    shutters that roll up when the bay goes into assembly mode
//  - holo panels showing the selected Mark and the assembly progress
//  - workshop dressing: pillars, cable trays, tool carts, wall light strips
// The front arc (-Z) is kept clear for the cameras.
// ---------------------------------------------------------------------------

export const RAIL = { y: 3.7, r: 1.55 };
export const PLATFORM_R = 1.35, PLATFORM_H = 0.12;

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const merged = (parts) => mergeGeometries(parts.map(([g, m]) => { const x = (g.index ? g.toNonIndexed() : g.clone()); if (m) x.applyMatrix4(m); for (const n of Object.keys(x.attributes)) if (!['position', 'normal', 'uv'].includes(n)) x.deleteAttribute(n); return x; }));
const TR = (x, y, z, ry = 0, rx = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));

export function buildBay(renderer) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05080b);
  scene.fog = new THREE.Fog(0x05080b, 14, 30);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;
  pm.dispose();

  const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.05, 80);
  const am = armMaterials();
  const B = { scene, camera, slots: [], lifts: {}, panels: [], beacons: [], shutters: [], mode: 'idle', modeK: 0 };

  // ---------------- room ----------------
  const floorTex = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#15191d'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.025})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = 3;
    for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(i * w / 8, 0); g.lineTo(i * w / 8, h); g.stroke(); g.beginPath(); g.moveTo(0, i * h / 8); g.lineTo(w, i * h / 8); g.stroke(); }
    g.strokeStyle = 'rgba(230,170,40,0.35)'; g.lineWidth = 6; g.setLineDash([24, 18]);
    g.beginPath(); g.arc(w / 2, h / 2, w * 0.19, 0, Math.PI * 2); g.stroke();
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(22, 22).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: floorTex, metalness: 0.35, roughness: 0.42, envMapIntensity: 0.6 }));
  floor.receiveShadow = true;
  scene.add(floor);

  const wallTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#0d1115'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#05070a'; g.lineWidth = 6;
    for (let i = 0; i <= 4; i++) { g.strokeRect(0, i * h / 4, w, 2); g.strokeRect(i * w / 4, 0, 2, h); }
    for (let i = 0; i < 40; i++) { g.fillStyle = 'rgba(120,140,160,0.06)'; g.fillRect(Math.random() * w, Math.random() * h, 30, 2); }
  });
  wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
  wallTex.repeat.set(6, 2);
  const walls = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 10.5, 7, 48, 1, true), new THREE.MeshStandardMaterial({ map: wallTex, side: THREE.BackSide, metalness: 0.5, roughness: 0.6 }));
  walls.position.y = 3.5;
  scene.add(walls);
  const ceil = new THREE.Mesh(new THREE.CircleGeometry(10.5, 48).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x07090c, metalness: 0.3, roughness: 0.8 }));
  ceil.position.y = 6.2;
  scene.add(ceil);

  // wall light strips + pillars
  const stripMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x7fd4ff, emissiveIntensity: 1.2 });
  B.stripMat = stripMat;
  const pillarParts = [], stripParts = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const x = Math.sin(a) * 10.2, z = Math.cos(a) * 10.2;
    pillarParts.push([new THREE.BoxGeometry(0.5, 6.2, 0.4), TR(x, 3.1, z, a)]);
    stripParts.push([new THREE.BoxGeometry(1.6, 0.05, 0.05), TR(Math.sin(a + 0.2) * 10.1, 2.6, Math.cos(a + 0.2) * 10.1, a + 0.2)]);
    stripParts.push([new THREE.BoxGeometry(1.6, 0.05, 0.05), TR(Math.sin(a + 0.2) * 10.1, 4.6, Math.cos(a + 0.2) * 10.1, a + 0.2)]);
  }
  scene.add(new THREE.Mesh(merged(pillarParts), am.dark));
  scene.add(new THREE.Mesh(merged(stripParts), stripMat));
  // ceiling light panels
  const ceilLight = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xdfefff, emissiveIntensity: 1.4 });
  B.ceilLight = ceilLight;
  const cl = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    cl.push([new THREE.BoxGeometry(2.4, 0.06, 0.3), TR(Math.sin(a) * 6.4, 6.1, Math.cos(a) * 6.4, a + Math.PI / 2)]);
  }
  scene.add(new THREE.Mesh(merged(cl), ceilLight));

  // ---------------- platform ----------------
  const platTex = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#1c2126'; g.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    g.strokeStyle = '#0a0c0e'; g.lineWidth = 5;
    for (const r of [0.2, 0.32, 0.44]) { g.beginPath(); g.arc(cx, cy, r * w, 0, Math.PI * 2); g.stroke(); }
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * 0.32 * w, cy + Math.sin(a) * 0.32 * w); g.lineTo(cx + Math.cos(a) * 0.44 * w, cy + Math.sin(a) * 0.44 * w); g.stroke();
    }
    g.fillStyle = '#e1a325';
    g.font = 'bold 26px monospace'; g.textAlign = 'center';
    g.fillText('ASSEMBLY BAY 01', cx, cy + 0.39 * h);
  });
  const platMat = new THREE.MeshStandardMaterial({ map: platTex, metalness: 0.7, roughness: 0.35 });
  const plat = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM_R, PLATFORM_R + 0.06, PLATFORM_H, 64), [am.dark, platMat, am.dark]);
  plat.position.y = PLATFORM_H / 2;
  plat.receiveShadow = true;
  scene.add(plat);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x58d6ff, emissiveIntensity: 1.5 });
  B.ringMat = ringMat;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(PLATFORM_R + 0.03, 0.012, 8, 96).rotateX(Math.PI / 2), ringMat);
  ring.position.y = PLATFORM_H + 0.002;
  scene.add(ring);
  // rotating holo ring around the platform base
  const holoRingTex = canvasTex(1024, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    for (let i = 0; i < 64; i++) { g.fillStyle = i % 3 ? 'rgba(111,227,255,0.65)' : 'rgba(255,200,87,0.8)'; g.fillRect(i * w / 64, 18, w / 64 - 6, 28); }
  });
  holoRingTex.wrapS = THREE.RepeatWrapping;
  const holoRing = new THREE.Mesh(new THREE.CylinderGeometry(PLATFORM_R + 0.25, PLATFORM_R + 0.25, 0.08, 96, 1, true),
    new THREE.MeshBasicMaterial({ map: holoRingTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, opacity: 0.0 }));
  holoRing.position.y = 0.06;
  scene.add(holoRing);
  B.holoRing = holoRing;

  // ---------------- hatches + ring lifts ----------------
  const liftMat = am.accent;
  const mkLift = (name, x, z, r) => {
    const g = new THREE.Group();
    g.position.set(x, PLATFORM_H, z);
    scene.add(g);
    // hatch: two half discs sliding apart
    const halves = [];
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.04, r + 0.04, 0.012, 32, 1, false, s > 0 ? 0 : Math.PI, Math.PI), am.dark);
      h.position.y = 0.007;
      g.add(h);
      halves.push({ m: h, s });
    }
    // clamp ring on a hydraulic column (rises out of the hatch)
    const clamp = new THREE.Group();
    g.add(clamp);
    const tor = new THREE.Mesh(new THREE.TorusGeometry(r, 0.03, 10, 40).rotateX(Math.PI / 2), liftMat);
    clamp.add(tor);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.06, 0.05), am.dark);
      pad.position.set(Math.cos(a) * (r - 0.03), 0, Math.sin(a) * (r - 0.03));
      pad.rotation.y = -a;
      clamp.add(pad);
    }
    const rods = [];
    for (const s of [-1, 1]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 1, 10), am.steel);
      rod.position.x = s * r;
      clamp.add(rod);
      rods.push(rod);
    }
    clamp.visible = false;
    const L = { name, group: g, halves, clamp, rods, r, open: 0, y: -0.4 };
    B.lifts[name] = L;
    return L;
  };
  B.mkLift = mkLift;

  // ---------------- overhead ring rail ----------------
  const railParts = [[new THREE.TorusGeometry(RAIL.r, 0.05, 10, 96).rotateX(Math.PI / 2), TR(0, RAIL.y + 0.1, 0)],
    [new THREE.TorusGeometry(RAIL.r, 0.022, 8, 96).rotateX(Math.PI / 2), TR(0, RAIL.y + 0.18, 0)]];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    railParts.push([new THREE.BoxGeometry(0.08, 6.2 - RAIL.y, 0.08), TR(Math.sin(a) * RAIL.r, (6.2 + RAIL.y) / 2 + 0.1, Math.cos(a) * RAIL.r)]);
  }
  scene.add(new THREE.Mesh(merged(railParts), am.dark));

  // ---------------- storage bays ----------------
  // each bay faces the platform; slots are cradles on 4 shelves behind a shutter
  const bayDefs = [
    { id: 'L', x: -3.1, z: 0.6 },
    { id: 'R', x: 3.1, z: 0.6 },
    { id: 'B', x: 0, z: 3.4 },
  ];
  const SHELVES = [0.34, 0.86, 1.38, 1.9, 2.42], SLOT_DX = 0.54, NS = 5;
  const bayPanelMat = new THREE.MeshStandardMaterial({ color: 0x2a3036, metalness: 0.8, roughness: 0.4 });
  const shutterMat = new THREE.MeshStandardMaterial({ color: 0x31373e, metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide });
  const cradleGlow = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x2b9fd0, emissiveIntensity: 1.1 });
  B.cradleGlow = cradleGlow;
  B.bays = {};
  for (const d of bayDefs) {
    const g = new THREE.Group();
    g.position.set(d.x, 0, d.z);
    g.lookAt(0, 0, 0);         // +Z toward the platform
    scene.add(g);
    const W = SLOT_DX * NS + 0.3;
    const parts = [];
    parts.push([new THREE.BoxGeometry(W, 3.0, 0.06), TR(0, 1.5, -0.42)]);          // back plate (pegboard)
    for (const s of [-1, 1]) parts.push([new THREE.BoxGeometry(0.1, 3.1, 0.9), TR(s * W / 2, 1.55, 0)]);   // posts
    parts.push([new THREE.BoxGeometry(W + 0.2, 0.16, 1.0), TR(0, 3.1, 0)]);        // header
    parts.push([new THREE.BoxGeometry(W, 0.06, 0.9), TR(0, 0.03, 0)]);             // plinth
    g.add(new THREE.Mesh(merged(parts), bayPanelMat));
    // cradles + a glow strip per shelf
    const cr = [], gl = [];
    for (let si = 0; si < SHELVES.length; si++) {
      for (let k = 0; k < NS; k++) {
        const x = (k - (NS - 1) / 2) * SLOT_DX;
        // wall bracket: a short arm off the pegboard ending in a cradle pin
        cr.push([new THREE.BoxGeometry(0.05, 0.05, 0.36), TR(x, SHELVES[si] - 0.04, -0.22)]);
        cr.push([new THREE.CylinderGeometry(0.035, 0.035, 0.07, 12), TR(x, SHELVES[si] - 0.02, -0.04)]);
        const slot = { bay: d.id, shelf: si, k, x, local: new THREE.Vector3(x, SHELVES[si] + 0.06, -0.04), pos: new THREE.Vector3(), used: false };
        B.slots.push(slot);
        slot.group = g;
      }
      gl.push([new THREE.BoxGeometry(W - 0.1, 0.015, 0.015), TR(0, SHELVES[si] - 0.2, -0.38)]);
    }
    g.add(new THREE.Mesh(merged(cr), am.dark));
    g.add(new THREE.Mesh(merged(gl), cradleGlow));
    // bay label
    const lbl = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.12), new THREE.MeshBasicMaterial({
      map: canvasTex(512, 48, (c, w, h) => { c.fillStyle = '#e1a325'; c.font = 'bold 30px monospace'; c.textAlign = 'center'; c.fillText(`STORAGE ${d.id === 'B' ? 'AFT' : d.id === 'L' ? 'PORT' : 'STARBOARD'} · COMPONENTS`, w / 2, 34); }),
      transparent: true,
    }));
    lbl.position.set(0, 3.1, 0.51);
    g.add(lbl);
    // shutters (one per shelf), rolled down at rest
    for (let si = 0; si < SHELVES.length; si++) {
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.12, 0.52), shutterMat);
      sh.position.set(0, SHELVES[si] + 0.08, 0.45);
      g.add(sh);
      B.shutters.push({ m: sh, y0: sh.position.y, open: 0, delay: si * 0.12 + (d.id === 'B' ? 0.2 : 0) });
    }
    B.bays[d.id] = g;
  }
  scene.updateMatrixWorld(true);
  for (const s of B.slots) s.pos.copy(s.local).applyMatrix4(s.group.matrixWorld);
  // the direction each slot faces (toward the platform), for display orientation
  for (const s of B.slots) s.yaw = Math.atan2(s.pos.x, s.pos.z);   // heading that faces the platform

  // ---------------- holo panels ----------------
  const mkPanel = (x, y, z, w, h, ry) => {
    const c = document.createElement('canvas');
    c.width = 640; c.height = Math.round(640 * h / w);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, opacity: 0.9 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    scene.add(m);
    // projector base
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.08, 20), am.dark);
    base.position.set(x, y - h / 2 - 0.18, z);
    scene.add(base);
    const P = { m, c, g: c.getContext('2d'), tex, w: c.width, h: c.height };
    B.panels.push(P);
    return P;
  };
  B.panelInfo = mkPanel(-2.55, 1.55, -1.9, 1.3, 0.95, 0.75);
  B.panelSteps = mkPanel(2.6, 1.6, -1.75, 1.2, 1.05, -0.8);

  // ---------------- dressing ----------------
  const dress = [];
  // tool carts
  for (const [x, z, r] of [[-4.6, -2.6, 0.5], [4.4, 3.4, -0.4], [-1.9, 4.4, 0.2]]) {
    dress.push([new THREE.BoxGeometry(0.9, 0.9, 0.5), TR(x, 0.5, z, r)]);
    dress.push([new THREE.BoxGeometry(0.95, 0.04, 0.55), TR(x, 0.97, z, r)]);
  }
  // cable trays on the floor from the bays to the platform
  for (const a of [Math.PI / 2, -Math.PI / 2, 0]) {
    dress.push([new THREE.BoxGeometry(0.22, 0.05, 2.2), TR(Math.sin(a) * 2.4, 0.025, Math.cos(a) * 2.4, a)]);
  }
  // diagnostic console (back-left)
  dress.push([new THREE.BoxGeometry(1.4, 1.0, 0.6), TR(-4.8, 0.5, 2.8, 1.1)]);
  scene.add(new THREE.Mesh(merged(dress), am.dark));
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.5), new THREE.MeshBasicMaterial({ color: 0x1e6f96 }));
  scr.position.set(-4.62, 1.25, 2.72); scr.rotation.set(-0.35, 1.1 + Math.PI, 0, 'YXZ');
  scene.add(scr);

  // ---------------- lighting ----------------
  scene.add(new THREE.HemisphereLight(0x9fb8d0, 0x0a0c10, 0.35));
  const key = new THREE.SpotLight(0xffe2c4, 260, 18, 0.42, 0.55, 1.6);
  key.position.set(2.6, 6.0, -3.6);
  key.target.position.set(0, 1.0, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);
  const rimL = new THREE.SpotLight(0x5fb6ff, 160, 16, 0.5, 0.6, 1.6);
  rimL.position.set(-3.2, 4.8, 3.4); rimL.target.position.set(0, 1.2, 0);
  const rimR = new THREE.SpotLight(0x5fb6ff, 120, 16, 0.5, 0.6, 1.6);
  rimR.position.set(3.4, 4.2, 3.0); rimR.target.position.set(0, 1.2, 0);
  scene.add(rimL, rimL.target, rimR, rimR.target);
  const fill = new THREE.SpotLight(0xcfe6ff, 14, 14, 0.7, 0.7, 1.6);
  fill.position.set(-2.4, 2.2, -4.2); fill.target.position.set(0, 1.1, 0);
  scene.add(fill, fill.target);
  // platform up-light (comes alive in assembly mode)
  const up = new THREE.PointLight(0xcfeaff, 0, 4, 1.8);
  up.position.set(0, 0.35, -0.6);
  scene.add(up);
  // bay work lights
  const bayLights = [];
  for (const id of ['L', 'R', 'B']) {
    const g = B.bays[id];
    const l = new THREE.PointLight(0xffd7a0, 0, 4.5, 1.8);
    l.position.copy(g.position).lerp(new THREE.Vector3(0, 2.2, 0), 0.25).setY(2.3);
    scene.add(l);
    bayLights.push(l);
  }
  // rotating amber beacons on the rail (assembly running)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const bm = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffa21a, emissiveIntensity: 0 }));
    bm.position.set(Math.sin(a) * RAIL.r, RAIL.y + 0.25, Math.cos(a) * RAIL.r);
    scene.add(bm);
    B.beacons.push(bm);
  }
  B.lights = { key, rimL, rimR, fill, up, bayLights };

  // ---------------- per-frame ----------------
  B.setMode = (m) => { B.mode = m; };
  B.update = (dt, t) => {
    // assembly mode: room dims, platform + bays light up, shutters roll
    const target = B.mode === 'idle' ? 0 : 1;
    B.modeK += (target - B.modeK) * Math.min(1, dt * 1.6);
    const k = B.modeK;
    key.intensity = 50 + k * 22;
    key.color.setHSL(0.08, 0.35 - k * 0.2, 0.75);
    rimL.intensity = 40 + k * 14; rimR.intensity = 30 + k * 14;
    up.intensity = k * 2 * (0.85 + Math.sin(t * 2) * 0.15);
    for (const l of bayLights) l.intensity = k * 3.5;
    ceilLight.emissiveIntensity = 1.4 - k * 0.9;
    stripMat.emissiveIntensity = 1.2 - k * 0.5;
    stripMat.emissive.setHSL(0.55 - k * 0.47, 0.9, 0.5);
    ringMat.emissiveIntensity = 0.8 + k * 1.0 + Math.sin(t * 4) * k * 0.3;
    holoRing.material.opacity = k * 0.8;
    holoRing.rotation.y += dt * 0.5;
    holoRingTex.offset.x += dt * 0.05;
    cradleGlow.emissiveIntensity = 0.6 + k * 1.6;
    B.beacons.forEach((b, i) => { b.material.emissiveIntensity = B.mode === 'run' ? 2 + Math.max(0, Math.sin(t * 6 + i * 1.6)) * 6 : 0; });
    for (const s of B.shutters) {
      const want = B.mode === 'idle' ? 0 : 1;
      s.open += (want - s.open) * Math.min(1, dt * (want ? 1.4 : 2.2));
      const o = THREE.MathUtils.clamp((s.open - s.delay * (want ? 1 : 0)) / (1 - s.delay), 0, 1);
      s.m.position.y = s.y0 + o * 0.3;
      s.m.scale.y = 1 - o * 0.92;
    }
    for (const L of Object.values(B.lifts)) {
      for (const h of L.halves) h.m.position.x = h.s * L.open * (L.r + 0.1) * 1.05;
      L.clamp.visible = L.y > -0.35;
      L.clamp.position.y = L.y;
      for (const r of L.rods) { const len = Math.max(0.01, L.y + 0.5); r.scale.y = len; r.position.y = -len / 2; }
    }
  };
  return B;
}

// Draws a holo panel: title + lines + optional progress bar
export function drawPanel(P, { title = '', sub = '', lines = [], progress = null, accent = '#ffc857', active = -1 } = {}) {
  const g = P.g, w = P.w, h = P.h;
  g.clearRect(0, 0, w, h);
  g.fillStyle = 'rgba(20,70,100,0.35)'; g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(111,227,255,0.8)'; g.lineWidth = 3; g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = '#bff2ff'; g.font = 'bold 40px monospace'; g.fillText(title, 26, 58);
  g.fillStyle = accent; g.font = '24px monospace'; g.fillText(sub, 26, 94);
  g.font = '22px monospace';
  lines.forEach((l, i) => {
    const y = 140 + i * 32;
    g.fillStyle = i === active ? accent : i < active ? 'rgba(160,240,255,0.95)' : 'rgba(160,240,255,0.45)';
    g.fillText((i < active ? '✔ ' : i === active ? '▶ ' : '  ') + l, 26, y);
  });
  if (progress !== null) {
    g.fillStyle = 'rgba(111,227,255,0.2)'; g.fillRect(26, h - 54, w - 52, 18);
    g.fillStyle = accent; g.fillRect(26, h - 54, (w - 52) * progress, 18);
  }
  P.tex.needsUpdate = true;
}

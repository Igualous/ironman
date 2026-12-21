import * as THREE from 'three';
import { canvas2d, tex, makeRng } from '../../gfx.js';
import {
  Batch, T, detail, lightPool, scatter, instanceCuller, corrugatedSet, panelSet, tarmacSet, kitMat, signTexture, softTexture, mountainRing,
} from './kit.js';

// ---------------------------------------------------------------------------
// Stark Industries complex at night (Mission 8). The mission keeps every
// gameplay volume (building colliders, the reactor building + skylight, the
// cranes, the tank colliders); this file gives them architecture and fills
// the grounds:
//   · HQ tower (-110,-100): curtain wall, floor bands, corner piers, crown,
//     penthouse + mast, lobby canopy
//   · Hangar A assembly hall (-90,40): corrugated shell, barrel roof,
//     clerestory, giant sliding doors half open onto a lit interior
//   · Logistics warehouse (95,30): loading docks with shutters, dock lights,
//     trucks + trailers, container stacks in the yard
//   · R&D (60,-140): glass box with vertical fins, solar roof
//   · Administration (-40,-150): ribbon windows, rooftop plant
//   · Power plant (140,-60): louvred block, two stacks, transformer yard
//   · reactor building: ribs, light strip, entrance, signage
//   · roads + markings, parking, tank-farm bund + pipe rack, perimeter
//     fence, sodium street lights (virtual lights via the pool)
// Everything is merged per material into spatial batches; small clutter
// has a draw distance; light glows are one Points draw.
// ---------------------------------------------------------------------------
const ROLE = { '-110,-100': 'tower', '-90,40': 'hangar', '95,30': 'warehouse', '60,-140': 'rnd', '-40,-150': 'office', '140,-60': 'power' };

export function buildIndustries(mission, { S, world, specs, rb, metal }) {
  const Q = detail(mission);
  const pool = lightPool(mission);
  const rng = makeRng(808);
  const B = new Batch({ cell: 90 });                                    // architecture (always drawn)
  const C = new Batch({ cell: 70, maxDist: 320 * Math.max(0.6, Q.dist) }); // clutter
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const wbox = (w, h, d) => { const g = new THREE.BoxGeometry(w, h, d); const uv = g.attributes.uv, n = g.attributes.normal; for (let i = 0; i < uv.count; i++) { const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)); const [a, b] = nx > 0.5 ? [d, h] : ny > 0.5 ? [w, d] : [w, h]; uv.setXY(i, uv.getX(i) * a, uv.getY(i) * b); } return g; };
  const A = (g, m, t, o = {}) => B.add(g, m, t, o);
  const K = (g, m, t, o = {}) => C.add(g, m, t, { cast: false, ...o });

  // ---- materials ----
  const M = {
    glass: windowMat(1, 0.45, '#0e1620', 12, 16),
    glassCool: windowMat(2, 0.4, '#0c141c', 12, 16, true),
    ribbon: windowMat(3, 0.45, '#10161c', 12, 4),
    concrete: kitMat(panelSet('concrete'), { scale: 3, color: 0xb8b6b0 }),
    white: kitMat(panelSet('white'), { scale: 3, color: 0xc8cacc }),
    dark: kitMat(panelSet('dark'), { scale: 3 }),
    corrBlue: kitMat(corrugatedSet('blue'), { scale: 4.2, normalScale: new THREE.Vector2(0.6, 0.6), metalness: 0.5, roughness: 0.55 }),
    corrWhite: kitMat(corrugatedSet('white'), { scale: 4.2, normalScale: new THREE.Vector2(0.6, 0.6), metalness: 0.45, roughness: 0.5 }),
    corrTan: kitMat(corrugatedSet('tan'), { scale: 4.2, normalScale: new THREE.Vector2(0.6, 0.6), metalness: 0.4, roughness: 0.6 }),
    tarmac: kitMat(tarmacSet(), { scale: 8, color: 0x6a6a6a }),
    paint: new THREE.MeshBasicMaterial({ color: 0xb8b8a8, fog: true }),
    yellow: new THREE.MeshBasicMaterial({ color: 0xc8a030, fog: true }),
    steel: new THREE.MeshStandardMaterial({ color: 0x3a3e44, metalness: 0.8, roughness: 0.4 }),
    galv: new THREE.MeshStandardMaterial({ color: 0x8a9098, metalness: 0.85, roughness: 0.45 }),
    led: new THREE.MeshBasicMaterial({ color: 0xfff0d8 }),
    sodium: new THREE.MeshBasicMaterial({ color: 0xffc070 }),
    blue: new THREE.MeshBasicMaterial({ color: 0x5fc8ff }),
    red: new THREE.MeshBasicMaterial({ color: 0xff3020 }),
    warm: new THREE.MeshBasicMaterial({ color: 0xffcf90, fog: true }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 }),
    trailer: new THREE.MeshStandardMaterial({ color: 0xd8d8d4, roughness: 0.6, metalness: 0.3 }),
    cab: new THREE.MeshStandardMaterial({ color: 0x8a1a14, roughness: 0.35, metalness: 0.6 }),
    panelPV: new THREE.MeshStandardMaterial({ color: 0x141c2c, roughness: 0.2, metalness: 0.6 }),
    fence: fenceMat(),
  };
  const glows = [];   // [x,y,z,r,g,b,size]
  const glow = (x, y, z, hex, s = 3) => { const c = new THREE.Color(hex); glows.push(x, y, z, c.r, c.g, c.b, s); };
  const blinkers = [];

  // ---- buildings ----
  for (const s of specs) {
    const role = ROLE[`${s.x},${s.z}`] || 'office';
    ({ tower, hangar, warehouse, rnd, office, power })[role](s);
  }

  function bands(s, y0, step, mat, { out = 0.25, h = 0.3 } = {}) {
    for (let y = y0; y < s.h - 0.5; y += step) A(box(s.w + out * 2, h, s.d + out * 2), mat, T(s.x, y, s.z), { cast: false });
  }
  function roofKit(s, { parapet = 1.1, units = 3, mat = M.concrete } = {}) {
    // parapet ring (visual only: sits inside the collider's top metre)
    for (const [x, z, w, d] of [[s.x, s.z - s.d / 2 + 0.2, s.w, 0.4], [s.x, s.z + s.d / 2 - 0.2, s.w, 0.4], [s.x - s.w / 2 + 0.2, s.z, 0.4, s.d], [s.x + s.w / 2 - 0.2, s.z, 0.4, s.d]]) A(wbox(w, parapet, d), mat, T(x, s.h + parapet / 2 - 0.01, z), { cast: false });
    for (let i = 0; i < units; i++) {
      const ux = s.x + (rng() - 0.5) * s.w * 0.6, uz = s.z + (rng() - 0.5) * s.d * 0.6, uw = 3 + rng() * 3, ud = 2 + rng() * 2;
      A(wbox(uw, 2, ud), M.white, T(ux, s.h + 1, uz));
      for (let k = 0; k < 2; k++) A(new THREE.CylinderGeometry(0.7, 0.7, 0.3, 14), M.steel, T(ux - uw / 4 + k * uw / 2, s.h + 2.1, uz), { cast: false });
      world.addBox(ux, s.h, uz, uw, 2.3, ud, 'building');
    }
  }
  function sign(text, x, y, z, ry, w, h, { bg = '#0a0e14', fg = '#e8f0ff', font = 'bold 84px Arial', light = 0xd8e8ff } = {}) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: signTexture(text, { w: 1024, h: Math.round(1024 * h / w), bg, fg, font }), toneMapped: false, fog: true }));
    m.position.set(x, y, z); m.rotation.y = ry; S.add(m);
    if (light) pool.add(new THREE.Vector3(x + Math.sin(ry) * 3, y - 1, z + Math.cos(ry) * 3), { color: light, intensity: 18, distance: 16, decay: 1.6 });
    return m;
  }
  function wallPacks(s, faces, y, every = 18) {
    for (const f of faces) {
      const along = f === 'n' || f === 's' ? s.w : s.d, n = Math.max(1, Math.floor(along / every));
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n - 0.5;
        const [x, z, ry] = f === 's' ? [s.x + t * s.w, s.z + s.d / 2 + 0.25, 0] : f === 'n' ? [s.x + t * s.w, s.z - s.d / 2 - 0.25, Math.PI] : f === 'e' ? [s.x + s.w / 2 + 0.25, s.z + t * s.d, Math.PI / 2] : [s.x - s.w / 2 - 0.25, s.z + t * s.d, -Math.PI / 2];
        K(box(0.6, 0.35, 0.35), M.steel, T(x, y, z, ry));
        K(box(0.5, 0.06, 0.3), M.sodium, T(x, y - 0.2, z, ry));
        glow(x + Math.sin(ry) * 0.4, y - 0.3, z + Math.cos(ry) * 0.4, 0xffc070, 2.2);
        if (i % 2 === 0) pool.add(new THREE.Vector3(x + Math.sin(ry) * 2, y - 1, z + Math.cos(ry) * 2), { color: 0xffb060, intensity: 22, distance: 18, decay: 1.6 });
      }
    }
  }

  function tower(s) {
    // curtain wall inset between corner piers, floor bands every 4 m
    A(wbox(s.w - 0.4, s.h - 4, s.d - 0.4), M.glass, T(s.x, (s.h - 4) / 2, s.z));
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) A(wbox(2.2, s.h, 2.2), M.concrete, T(s.x + sx * (s.w / 2 - 0.9), s.h / 2, s.z + sz * (s.d / 2 - 0.9)));
    bands(s, 4, 4, M.dark, { out: 0.2, h: 0.35 });
    // vertical mullion fins on all faces every 3 m (one merged batch)
    for (let i = 1; i < s.w / 3; i++) for (const sz of [-1, 1]) A(box(0.14, s.h - 6, 0.5), M.galv, T(s.x - s.w / 2 + i * 3, (s.h - 6) / 2 + 2, s.z + sz * (s.d / 2 + 0.05)), { cast: false });
    for (let i = 1; i < s.d / 3; i++) for (const sx of [-1, 1]) A(box(0.5, s.h - 6, 0.14), M.galv, T(s.x + sx * (s.w / 2 + 0.05), (s.h - 6) / 2 + 2, s.z - s.d / 2 + i * 3), { cast: false });
    // crown + penthouse + mast
    A(wbox(s.w + 0.6, 4, s.d + 0.6), M.dark, T(s.x, s.h - 2, s.z));
    A(box(s.w + 0.7, 0.12, s.d + 0.7), M.blue, T(s.x, s.h - 4.1, s.z), { cast: false });
    A(wbox(s.w * 0.55, 5, s.d * 0.55), M.concrete, T(s.x, s.h + 2.5, s.z));
    world.addBox(s.x, s.h, s.z, s.w * 0.55, 5, s.d * 0.55, 'building');
    A(new THREE.CylinderGeometry(0.25, 0.5, 18, 8), M.galv, T(s.x + 4, s.h + 14, s.z + 3), { cast: false });
    blinkers.push([s.x + 4, s.h + 23.3, s.z + 3]);
    // lobby: double-height glass + canopy on the south (front) face
    A(wbox(s.w * 0.7, 8, 0.3), M.glassCool, T(s.x, 4, s.z + s.d / 2 + 0.1), { cast: false });
    A(wbox(s.w * 0.85, 0.5, 7), M.white, T(s.x, 6.5, s.z + s.d / 2 + 3.5));
    A(box(s.w * 0.85, 0.06, 0.1), M.led, T(s.x, 6.22, s.z + s.d / 2 + 6.9), { cast: false });
    for (const k of [-1, 1]) { A(new THREE.CylinderGeometry(0.25, 0.25, 6.3, 10), M.galv, T(s.x + k * s.w * 0.38, 3.15, s.z + s.d / 2 + 6.4)); world.addBox(s.x + k * s.w * 0.38, 0, s.z + s.d / 2 + 6.4, 0.5, 6.3, 0.5, 'building'); }
    world.addBox(s.x, 6.25, s.z + s.d / 2 + 3.5, s.w * 0.85, 0.5, 7, 'building');
    pool.add(new THREE.Vector3(s.x, 5, s.z + s.d / 2 + 4), { color: 0xfff0d8, intensity: 30, distance: 18, decay: 1.5 });
    glow(s.x, 6, s.z + s.d / 2 + 6.9, 0xfff0d8, 8);
    // planters + bollards on the forecourt
    for (let i = -3; i <= 3; i++) K(new THREE.CylinderGeometry(0.15, 0.15, 0.9, 8), M.steel, T(s.x + i * 3, 0.45, s.z + s.d / 2 + 9));
    wallPacks(s, ['e', 'w', 'n'], 5, 15);
  }

  function hangar(s) {
    const wallH = s.h - 6;
    // walls (corrugated), plinth, clerestory band
    A(wbox(s.w, wallH, s.d), M.corrBlue, T(s.x, wallH / 2, s.z));
    A(wbox(s.w + 0.3, 1.2, s.d + 0.3), M.concrete, T(s.x, 0.6, s.z));
    A(wbox(s.w + 0.1, 2.0, s.d + 0.1), M.ribbon, T(s.x, wallH - 2.2, s.z), { cast: false });
    A(box(s.w + 0.4, 0.4, s.d + 0.4), M.white, T(s.x, wallH, s.z), { cast: false });
    // barrel roof across the short span, extruded along the length
    const sh = new THREE.Shape();
    const half = s.d / 2 + 0.6, rise = 6;
    sh.moveTo(-half, 0);
    for (let i = 0; i <= 24; i++) { const t = i / 24, x = -half + 2 * half * t; sh.lineTo(x, rise * (1 - Math.pow(2 * t - 1, 2))); }
    sh.lineTo(half, 0);
    const roof = new THREE.ExtrudeGeometry(sh, { depth: s.w + 1.2, bevelEnabled: false, curveSegments: 1 });
    roof.translate(0, 0, -(s.w + 1.2) / 2); roof.rotateY(Math.PI / 2);
    A(roof, M.corrWhite, T(s.x, wallH + 0.2, s.z));
    for (let i = 0; i < 6; i++) A(box(1.2, 0.5, 2), M.galv, T(s.x - s.w / 2 + 6 + i * (s.w - 12) / 5, wallH + 6.3, s.z), { cast: false });
    // huge sliding doors on the east face (toward the yard), half open
    const fx = s.x + s.w / 2 + 0.25, dw = s.d * 0.7, dh = wallH - 3.5;
    A(box(0.5, dh, dw / 2), M.white, T(fx + 0.15, dh / 2, s.z - dw / 4 - dw * 0.18));
    A(box(0.5, dh, dw / 2), M.white, T(fx + 0.4, dh / 2, s.z + dw / 4));
    for (let k = 1; k < 6; k++) A(box(0.08, 0.12, dw / 2), M.steel, T(fx + 0.68, k * dh / 6, s.z + dw / 4), { cast: false });
    A(box(0.6, 0.5, dw + 4), M.steel, T(fx + 0.3, dh + 0.3, s.z), { cast: false });
    // the open gap: lit interior (assembly line silhouettes)
    const gap = new THREE.Mesh(new THREE.PlaneGeometry(dw * 0.35, dh), new THREE.MeshBasicMaterial({ map: interiorTexture(4), color: 0xfff0d8, fog: true }));
    gap.position.set(fx - 0.4, dh / 2, s.z - dw * 0.1); gap.rotation.y = Math.PI / 2; S.add(gap);
    pool.add(new THREE.Vector3(fx + 5, dh * 0.6, s.z - dw * 0.1), { color: 0xfff0d8, intensity: 45, distance: 26, decay: 1.4 });
    // yellow guide lines spilling out of the door
    for (const k of [-1, 1]) K(new THREE.PlaneGeometry(14, 0.3).rotateX(-Math.PI / 2), M.yellow, T(fx + 7, 0.03, s.z - dw * 0.1 + k * dw * 0.15));
    sign(['HANGAR A', 'ASSEMBLY'], s.x + s.w / 2 + 0.3, wallH - 5.5, s.z + s.d * 0.3, Math.PI / 2, 9, 3.4, { font: ['bold 150px Arial', '90px Arial'] });
    wallPacks(s, ['e', 's', 'n'], 7, 14);
  }

  function warehouse(s) {
    A(wbox(s.w, s.h, s.d), M.corrWhite, T(s.x, s.h / 2, s.z));
    A(wbox(s.w + 0.3, 1.5, s.d + 0.3), M.concrete, T(s.x, 0.75, s.z));
    A(box(s.w + 0.4, 0.6, s.d + 0.4), M.dark, T(s.x, s.h - 0.3, s.z), { cast: false });
    roofKit(s, { parapet: 0.8, units: 4, mat: M.dark });
    // loading docks on the west face: dock platform, roll-up shutters, bumpers, canopy
    const fx = s.x - s.w / 2;
    A(wbox(3, 1.3, s.d * 0.8), M.concrete, T(fx - 1.5, 0.65, s.z));
    world.addBox(fx - 1.5, 0, s.z, 3, 1.3, s.d * 0.8, 'building');
    A(wbox(6, 0.35, s.d * 0.84), M.dark, T(fx - 3, 6.2, s.z));
    const n = 7;
    for (let i = 0; i < n; i++) {
      const z = s.z - s.d * 0.36 + (i * s.d * 0.72) / (n - 1);
      const open = i === 2 || i === 5;
      A(box(0.2, open ? 1.0 : 3.6, 3.4), open ? M.dark : M.galv, T(fx - 0.1, open ? 4.6 : 3.1, z), { cast: false });
      if (open) { const card = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.8), new THREE.MeshBasicMaterial({ map: interiorTexture(9 + i), color: 0xfff4e0 })); card.position.set(fx + 0.3, 2.7, z); card.rotation.y = -Math.PI / 2; S.add(card); }
      for (const k of [-1, 1]) K(box(0.35, 0.5, 0.25), M.rubber, T(fx - 3.1, 1.0, z + k * 1.4));
      K(box(0.25, 0.25, 0.6), M.steel, T(fx - 0.2, 5.4, z + 2.1));
      glow(fx - 0.5, 5.3, z + 2.1, 0xffc070, 1.6);
      if (i % 2 === 1) pool.add(new THREE.Vector3(fx - 4, 5, z), { color: 0xffc070, intensity: 22, distance: 16, decay: 1.6 });
      K(new THREE.PlaneGeometry(0.25, 16).rotateX(-Math.PI / 2), M.yellow, T(fx - 11, 0.03, z + 2.2));
    }
    // trucks at the docks and trailers parked in the yard
    for (const [i, docked] of [[1, true], [3, true], [6, true]]) {
      const z = s.z - s.d * 0.36 + (i * s.d * 0.72) / (n - 1);
      truck(C, M, fx - 3 - 7.5, z, -Math.PI / 2, docked);
      world.addBox(fx - 3 - 9.5, 0, z, 19, 4, 2.6, 'building');
    }
    // container stacks north-west of the warehouse
    const cmats = ['blue', 'red', 'rust', 'paint', 'tan'].map((v) => kitMat(corrugatedSet(v), { scale: 4.2, normalScale: new THREE.Vector2(0.6, 0.6), metalness: 0.4, roughness: 0.6 }));
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
      const x = s.x - 6 + c * 3.0, z = s.z + s.d / 2 + 12 + r * 7, tiers = 1 + Math.floor(rng() * 3);
      for (let t = 0; t < tiers; t++) A(wbox(2.44, 2.6, 6.06), cmats[Math.floor(rng() * cmats.length)], T(x, 1.3 + t * 2.62, z, (rng() - 0.5) * 0.04));
      world.addBox(x, 0, z, 2.5, tiers * 2.62, 6.1, 'building');
    }
    sign(['LOGISTICS', 'RECEIVING · DOCKS 1–7'], fx - 0.25, s.h - 4, s.z + s.d * 0.3, -Math.PI / 2, 12, 3.6, { font: ['bold 140px Arial', '70px Arial'] });
    wallPacks(s, ['s', 'n', 'e'], 8, 16);
  }

  function rnd(s) {
    A(wbox(s.w - 0.6, s.h - 1.2, s.d - 0.6), M.glassCool, T(s.x, (s.h - 1.2) / 2, s.z));
    A(wbox(s.w + 1.2, 1.2, s.d + 1.2), M.white, T(s.x, s.h - 0.6, s.z));
    A(box(s.w + 1.25, 0.08, s.d + 1.25), M.blue, T(s.x, s.h - 1.24, s.z), { cast: false });
    // vertical aluminium fins (sun louvres) on all four faces
    for (let i = 0; i <= s.w / 1.6; i++) for (const sz of [-1, 1]) A(box(0.12, s.h - 1.4, 0.9), M.white, T(s.x - s.w / 2 + i * 1.6, (s.h - 1.4) / 2, s.z + sz * (s.d / 2 + 0.2)), { cast: false });
    for (let i = 0; i <= s.d / 1.6; i++) for (const sx of [-1, 1]) A(box(0.9, s.h - 1.4, 0.12), M.white, T(s.x + sx * (s.w / 2 + 0.2), (s.h - 1.4) / 2, s.z - s.d / 2 + i * 1.6), { cast: false });
    // solar roof
    for (let r = 0; r < 5; r++) for (let c = 0; c < 6; c++) A(box(5, 0.1, 2.6), M.panelPV, T(s.x - 15 + c * 6, s.h + 0.6, s.z - 13 + r * 6.5, 0, -0.35), { cast: false });
    sign(['R&D', 'ADVANCED TECHNOLOGY'], s.x, s.h - 4, s.z + s.d / 2 + 0.75, 0, 10, 3, { bg: '#0a1018', fg: '#bfe6ff', font: ['bold 170px Arial', '70px Arial'], light: 0x9fd8ff });
    wallPacks(s, ['w', 'e', 'n'], 4, 14);
  }

  function office(s) {
    // ribbon windows between concrete spandrels
    A(wbox(s.w - 0.3, s.h, s.d - 0.3), M.ribbon, T(s.x, s.h / 2, s.z));
    for (let y = 0; y < s.h; y += 4) A(wbox(s.w + 0.2, 1.5, s.d + 0.2), M.concrete, T(s.x, y + 0.75, s.z));
    roofKit(s, { units: 4 });
    A(wbox(10, 3.5, 4), M.dark, T(s.x - 14, s.h + 1.75, s.z + 6));
    sign(['ADMINISTRATION'], s.x, s.h - 1.3, s.z + s.d / 2 + 0.15, 0, 14, 1.6, { font: 'bold 110px Arial' });
    wallPacks(s, ['s', 'e', 'w'], 4.5, 14);
  }

  function power(s) {
    A(wbox(s.w, s.h, s.d), M.concrete, T(s.x, s.h / 2, s.z));
    // louvre bands
    for (let y = 4; y < s.h - 2; y += 6) A(wbox(s.w + 0.2, 2.2, s.d + 0.2), M.dark, T(s.x, y, s.z), { cast: false });
    // two stacks with aviation lights
    for (const [dx, dz] of [[-6, -6], [6, 6]]) {
      A(new THREE.CylinderGeometry(1.6, 2.2, 46, 18), M.concrete, T(s.x + dx, 23, s.z + dz));
      for (let k = 0; k < 2; k++) A(new THREE.CylinderGeometry(2.0 - k * 0.2, 2.0 - k * 0.2, 1.2, 18), k ? M.white : M.red, T(s.x + dx, 40 + k * 2.4, s.z + dz), { cast: false });
      world.addBox(s.x + dx, s.h, s.z + dz, 4, 46 - s.h, 4, 'building');
      blinkers.push([s.x + dx, 46.6, s.z + dz]);
    }
    // transformer yard to the west, behind a fence
    for (let i = 0; i < 3; i++) {
      const x = s.x - s.w / 2 - 9, z = s.z - 9 + i * 9;
      A(wbox(3.2, 3.2, 4.2), M.galv, T(x, 1.6, z));
      for (let k = 0; k < 6; k++) A(box(0.15, 2.6, 4.0), M.steel, T(x - 1.7, 1.6, z - 1.7 + k * 0.68), { cast: false });
      for (let k = 0; k < 3; k++) A(new THREE.CylinderGeometry(0.15, 0.25, 1.6, 8), M.white, T(x - 0.8 + k * 0.8, 4.0, z), { cast: false });
      world.addBox(x, 0, z, 3.4, 4.6, 4.4, 'building');
    }
    fence(s.x - s.w / 2 - 15, s.z - 15, s.x - s.w / 2 - 3, s.z - 15);
    fence(s.x - s.w / 2 - 15, s.z + 15, s.x - s.w / 2 - 3, s.z + 15);
    fence(s.x - s.w / 2 - 15, s.z - 15, s.x - s.w / 2 - 15, s.z + 15);
    sign(['POWER PLANT 2'], s.x, s.h - 3, s.z + s.d / 2 + 0.15, 0, 12, 2, { font: 'bold 120px Arial' });
    wallPacks(s, ['s', 'w', 'n'], 6, 14);
  }

  // ---- reactor building dressing (the volumes themselves stay in the mission) ----
  {
    const s = { x: rb.x, z: rb.z, w: rb.w, d: rb.d, h: rb.h };
    // pilaster ribs every 5 m, plinth, roof edge + blue light strip
    for (let i = 0; i <= s.w / 5; i++) for (const sz of [-1, 1]) A(box(0.6, s.h, 0.6), M.dark, T(s.x - s.w / 2 + i * 5, s.h / 2, s.z + sz * (s.d / 2 + 0.3)), { cast: false });
    for (let i = 0; i <= s.d / 5; i++) for (const sx of [-1, 1]) A(box(0.6, s.h, 0.6), M.dark, T(s.x + sx * (s.w / 2 + 0.3), s.h / 2, s.z - s.d / 2 + i * 5), { cast: false });
    A(wbox(s.w + 1.4, 1.6, s.d + 1.4), M.concrete, T(s.x, 0.8, s.z), { cast: false });
    A(box(s.w + 1.0, 0.5, s.d + 1.0), M.dark, T(s.x, s.h - 0.25, s.z), { cast: false });
    A(box(s.w + 1.1, 0.12, s.d + 1.1), M.blue, T(s.x, s.h - 0.9, s.z), { cast: false });
    // ribbon glazing band at mid height
    A(wbox(s.w + 0.15, 2.4, s.d + 0.15), M.ribbon, T(s.x, 9.5, s.z), { cast: false });
    // main entrance on the south face, toward the yard
    const fz = s.z + s.d / 2;
    A(wbox(14, 0.6, 6), M.white, T(s.x, 5.5, fz + 3), { cast: false });
    A(box(14, 0.06, 0.1), M.led, T(s.x, 5.18, fz + 5.95), { cast: false });
    A(wbox(10, 4.8, 0.2), M.glassCool, T(s.x, 2.4, fz + 0.4), { cast: false });
    pool.add(new THREE.Vector3(s.x, 4, fz + 4), { color: 0xd8f0ff, intensity: 26, distance: 16, decay: 1.5 });
    glow(s.x, 5.1, fz + 6, 0xd8f0ff, 7);
    sign(['ARC REACTOR', 'BUILDING 1'], s.x, 13.6, fz + 0.65, 0, 16, 3.2, { bg: '#060a10', fg: '#9fe4ff', font: ['bold 150px Arial', '64px Arial'], light: 0x8fdcff });
    // (the reactor roof stays clear: it is the final arena)
    wallPacks(s, ['s', 'e', 'w', 'n'], 7, 16);
  }

  // ---- roads, markings, parking ----
  const roads = [[0, 20, 420, 14], [-60, -40, 14, 300], [70, -40, 14, 300], [0, -110, 420, 14], [-150, -40, 14, 300]];
  for (const [x, z, w, d] of roads) {
    const g = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * d);
    A(g, M.tarmac, T(x, 0.015, z), { cast: false });
    // dashed centre line + edge lines
    const along = w > d, L = Math.max(w, d);
    for (let t = -L / 2 + 3; t < L / 2; t += 9) K(new THREE.PlaneGeometry(along ? 4 : 0.2, along ? 0.2 : 4).rotateX(-Math.PI / 2), M.paint, T(x + (along ? t : 0), 0.03, z + (along ? 0 : t)));
    for (const k of [-1, 1]) A(new THREE.PlaneGeometry(along ? L : 0.15, along ? 0.15 : L).rotateX(-Math.PI / 2), M.paint, T(x + (along ? 0 : k * (w / 2 - 0.5)), 0.025, z + (along ? k * (d / 2 - 0.5) : 0)), { cast: false });
  }
  // crosswalk stripes at the junctions
  for (const [x, z] of [[-60, 20], [70, 20], [-60, -110], [70, -110], [-150, 20], [-150, -110]]) {
    for (let i = -3; i <= 3; i++) K(new THREE.PlaneGeometry(0.6, 4).rotateX(-Math.PI / 2), M.paint, T(x + i * 1.4, 0.03, z + 10));
  }
  // parking lot south of administration + cars (instanced, 3 paint variants)
  const cars = [[], [], []];
  for (const [lx, lz, rows, cols] of [[-40, -127, 2, 16], [-150, -60, 2, 10]]) {
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = lx + (c - cols / 2) * 2.8, z = lz + r * 7;
      K(new THREE.PlaneGeometry(0.12, 5).rotateX(-Math.PI / 2), M.paint, T(x - 1.4, 0.03, z));
      if (rng() < 0.7) cars[Math.floor(rng() * 3)].push(T(x, 0, z, (r ? 0 : Math.PI) + (rng() - 0.5) * 0.08));
    }
  }
  const carMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.35 });
  const culls = [];
  [0x1a1c20, 0x9a9ea4, 0x6a1a18].forEach((hex, i) => culls.push(...scatter(S, carGeometry(hex), carMat, cars[i], { cell: 80, maxDist: 260 * Math.max(0.6, Q.dist), name: 'cars' })));
  instanceCuller(mission, culls);

  // ---- tank farm: bund wall, ladders, rings, pipe rack ----
  {
    const x0 = -68, x1 = -12, z0 = 62, z1 = 79;
    for (const [x, z, w, d] of [[(x0 + x1) / 2, z0, x1 - x0, 0.5], [(x0 + x1) / 2, z1, x1 - x0, 0.5], [x0, (z0 + z1) / 2, 0.5, z1 - z0], [x1, (z0 + z1) / 2, 0.5, z1 - z0]]) A(wbox(w, 1.1, d), M.concrete, T(x, 0.55, z), { cast: false });
    for (let i = 0; i < 5; i++) {
      const x = -60 + i * 10;
      A(new THREE.TorusGeometry(4.05, 0.06, 4, 36).rotateX(Math.PI / 2), M.galv, T(x, 12.9, 70), { cast: false });
      for (let k = 0; k < 10; k++) A(box(0.05, 0.9, 0.05), M.galv, T(x + Math.cos(k * 0.63) * 4.05, 12.45, 70 + Math.sin(k * 0.63) * 4.05), { cast: false });
      A(box(0.5, 12, 0.08), M.galv, T(x + 4.1, 6, 70.6, 0, 0, 0), { cast: false });
      A(new THREE.CylinderGeometry(0.35, 0.35, 5, 10).rotateX(Math.PI / 2), M.galv, T(x, 1.2, 76), { cast: false });
      const lbl = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 1.4), new THREE.MeshBasicMaterial({ map: signTexture([`T-0${i + 1}`], { w: 256, h: 128, bg: '#c8c8c0', fg: '#202020', font: 'bold 90px Arial' }), fog: true }));
      lbl.position.set(x, 8, 74.02); S.add(lbl);
    }
    // pipe rack along the back
    for (let x = x0; x <= x1; x += 8) { A(box(0.4, 7, 0.4), M.steel, T(x, 3.5, z1 + 4)); A(box(0.3, 0.3, 4), M.steel, T(x, 6.8, z1 + 4)); }
    for (let k = 0; k < 4; k++) A(new THREE.CylinderGeometry(0.28, 0.28, x1 - x0, 10).rotateZ(Math.PI / 2), k % 2 ? M.galv : M.white, T((x0 + x1) / 2, 7.2, z1 + 2.6 + k * 0.9), { cast: false });
    world.addBox((x0 + x1) / 2, 0, z1 + 4, x1 - x0, 7.5, 4, 'building');
    sign(['TANK FARM', 'NO NAKED FLAMES'], -40, 4, z0 - 0.3, Math.PI, 7, 2.2, { bg: '#c8a020', fg: '#101010', font: ['bold 110px Arial', '70px Arial'], light: 0 });
  }

  // ---- perimeter fence + gate house ----
  function fence(xa, za, xb, zb) {
    const L = Math.hypot(xb - xa, zb - za), ry = Math.atan2(-(zb - za), xb - xa), cx = (xa + xb) / 2, cz = (za + zb) / 2;
    const g = new THREE.PlaneGeometry(L, 3); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * L / 3, uv.getY(i));
    A(g, M.fence, T(cx, 1.5, cz, ry), { cast: false });
    for (let t = 0; t <= L; t += 6) K(new THREE.CylinderGeometry(0.06, 0.06, 3.3, 6), M.galv, T(xa + (xb - xa) * t / L, 1.65, za + (zb - za) * t / L));
  }
  for (const [a, b, c, d] of [[-210, -230, 210, -230], [210, -230, 210, 150], [210, 150, 8, 150], [-8, 150, -210, 150], [-210, 150, -210, -230]]) { fence(a, b, c, d); }
  A(wbox(4, 3.2, 3), M.white, T(-12, 1.6, 150)); A(wbox(5, 0.3, 4), M.dark, T(-12, 3.35, 150));
  A(box(3.6, 1.2, 0.1), M.warm, T(-12, 2.0, 148.48), { cast: false });
  world.addBox(-12, 0, 150, 4, 3.5, 3, 'building');
  A(box(14, 0.18, 0.18), M.red, T(0, 1.1, 150.5, 0, 0, 0.05), { cast: false });
  sign(['STARK INDUSTRIES', 'AUTHORIZED PERSONNEL ONLY'], 14, 3, 149.6, Math.PI, 10, 2.6, { font: ['bold 110px Arial', '56px Arial'] });

  // ---- sodium street lights along the roads ----
  for (const [x, z, w, d] of roads) {
    const along = w > d, L = Math.max(w, d);
    for (let t = -L / 2 + 15; t < L / 2; t += 32) {
      const px = x + (along ? t : w / 2 + 1), pz = z + (along ? d / 2 + 1 : t);
      if (Math.hypot(px - rb.x, pz - rb.z) < 45) continue;
      const ax = along ? 0 : -1, az = along ? -1 : 0;
      K(new THREE.CylinderGeometry(0.12, 0.18, 10, 8), M.steel, T(px, 5, pz), { cast: false });
      K(box(Math.abs(ax) * 2.5 + 0.15, 0.15, Math.abs(az) * 2.5 + 0.15), M.steel, T(px + ax * 1.2, 9.9, pz + az * 1.2));
      K(box(0.8, 0.12, 0.4), M.sodium, T(px + ax * 2.3, 9.8, pz + az * 2.3));
      glow(px + ax * 2.3, 9.6, pz + az * 2.3, 0xffb050, 5);
      pool.add(new THREE.Vector3(px + ax * 2.3, 9.3, pz + az * 2.3), { color: 0xffa850, intensity: 40, distance: 26, decay: 1.5 });
    }
  }

  // ---- distant city: thousands of lights on the basin floor (one draw) ----
  {
    const n = Math.round(1900 * Q.density), P = new Float32Array(n * 3), Cc = new Float32Array(n * 3), Z = new Float32Array(n);
    const cw = new THREE.Color(0xffc070), cc = new THREE.Color(0xdde8ff);
    for (let i = 0; i < n; i++) {
      const a = -Math.PI * 0.95 + rng() * Math.PI * 0.9, r = 650 + Math.pow(rng(), 0.7) * 1300;
      P.set([Math.cos(a) * r, 2 + rng() * (rng() < 0.05 ? 90 : 14), -100 + Math.sin(a) * r], i * 3);
      const c = rng() < 0.75 ? cw : cc; Cc.set([c.r, c.g, c.b], i * 3);
      Z[i] = 8 + rng() * 10;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('color', new THREE.BufferAttribute(Cc, 3)); g.setAttribute('size', new THREE.BufferAttribute(Z, 1));
    const pts = glowPoints(g); pts.name = 'cityLights';
    S.add(pts);
  }
  // ---- distant hills (LA basin rim) ----
  const ring = mountainRing({ center: new THREE.Vector3(0, 0, -100), radius: 2400, height: 380, seed: 21, segs: Math.round(180 + 180 * Q.density), rows: 5, color: 0x141a28, haze: 0x263047, hazeK: 0.4, sunDir: new THREE.Vector3(0.4, 0.5, 0.6).normalize(), sunColor: 0x3f5b86, base: -20 });
  S.add(ring);

  B.build(S, { name: 'industries' });
  C.build(S, { name: 'industriesClutter' });

  // ---- light glows (one Points draw) + aviation blinkers ----
  {
    const n = glows.length / 7, P = new Float32Array(n * 3), Cc = new Float32Array(n * 3), Z = new Float32Array(n);
    for (let i = 0; i < n; i++) { P.set(glows.slice(i * 7, i * 7 + 3), i * 3); Cc.set(glows.slice(i * 7 + 3, i * 7 + 6), i * 3); Z[i] = glows[i * 7 + 6]; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('color', new THREE.BufferAttribute(Cc, 3)); g.setAttribute('size', new THREE.BufferAttribute(Z, 1));
    S.add(glowPoints(g));
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(blinkers.flat()), 3));
    bg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(blinkers.flatMap(() => [1, 0.15, 0.1])), 3));
    bg.setAttribute('size', new THREE.BufferAttribute(new Float32Array(blinkers.map(() => 6)), 1));
    const bp = glowPoints(bg);
    S.add(bp);
    mission.onUpdate(() => { bp.visible = (mission.time % 1.6) < 0.5; });
  }
}

// ---------------------------------------------------------------------------
function glowPoints(g) {
  const m = new THREE.ShaderMaterial({
    uniforms: { map: { value: softTexture() }, uScale: { value: 360 } },
    vertexShader: `attribute float size; attribute vec3 color; varying vec3 vC; uniform float uScale;
      void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * uScale / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D map; varying vec3 vC; void main(){ float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(vC * a * 0.9, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const p = new THREE.Points(g, m); p.frustumCulled = false; p.name = 'glows';
  return p;
}

function truck(C, M, x, z, ry, docked) {
  const m = T(x, 0, z, ry);
  const add = (g, mat, t, o) => C.add(g, mat, m.clone().multiply(t), o);
  add(new THREE.BoxGeometry(2.5, 2.9, 13.6), M.trailer, T(0, 2.75, 0), { cast: true });
  add(new THREE.BoxGeometry(2.4, 0.3, 13), M.steel, T(0, 1.15, 0));
  add(new THREE.BoxGeometry(2.4, 2.6, 2.4), M.cab, T(0, 1.95, docked ? -8.5 : 8.5), { cast: true });
  add(new THREE.BoxGeometry(2.2, 1.0, 0.05), M.dark, T(0, 2.6, docked ? -9.72 : 9.72));
  for (const wz of [-5.5, -4.3, 4.8, 6.0]) for (const s of [-1, 1]) add(new THREE.CylinderGeometry(0.5, 0.5, 0.4, 12).rotateZ(Math.PI / 2), M.rubber, T(s * 1.05, 0.5, wz * (docked ? 1 : -1)));
}

function carGeometry(hex) {
  const parts = [];
  const paint = (g, h) => { const c = new THREE.Color(h), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
  parts.push(paint(new THREE.BoxGeometry(1.8, 0.7, 4.4).translate(0, 0.62, 0), hex));
  parts.push(paint(new THREE.BoxGeometry(1.6, 0.55, 2.3).translate(0, 1.22, 0.2), 0x101418));
  for (const z of [-1.4, 1.4]) for (const s of [-1, 1]) parts.push(paint(new THREE.CylinderGeometry(0.34, 0.34, 0.25, 10).rotateZ(Math.PI / 2).translate(s * 0.82, 0.34, z), 0x0a0a0a));
  let n = 0; for (const g of parts) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), Cc = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); Cc.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setAttribute('color', new THREE.BufferAttribute(Cc, 3));
  out.computeBoundingSphere();
  return out;
}

// office windows: 4 bays (3 m) × 4 floors (4 m) per tile, random lit panes
const _wc = {};
function windowMat(seed, lit, frame, uw, vh, cool = false) {
  const key = `${seed}`;
  if (_wc[key]) return _wc[key];
  const rng = makeRng(seed * 71);
  const [c, g] = canvas2d(256, 256), [e, ge] = canvas2d(256, 256);
  g.fillStyle = frame; g.fillRect(0, 0, 256, 256);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, 256, 256);
  const bays = Math.round(uw / 3), floors = Math.round(vh / 4);
  const bw = 256 / bays, fh = 256 / floors;
  for (let f = 0; f < floors; f++) for (let b = 0; b < bays; b++) {
    const x = b * bw + 3, y = f * fh + fh * 0.18, w = bw - 6, h = fh * 0.72;
    const on = rng() < lit;
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#3a4c60'); gr.addColorStop(1, '#1c2632');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    // unlit panes still read: faint sky reflection + emergency lighting
    ge.globalAlpha = 1; ge.fillStyle = cool ? '#0c1a2a' : '#141820'; ge.fillRect(x, y, w, h);
    if (on) {
      const col = cool ? (rng() < 0.7 ? '#cfe6ff' : '#fff0d0') : (rng() < 0.75 ? '#ffd890' : '#e8f0ff');
      ge.fillStyle = col; ge.globalAlpha = 0.55 + rng() * 0.45; ge.fillRect(x, y, w, h);
      // blinds / partial occupancy
      ge.globalAlpha = 1; ge.fillStyle = '#000';
      if (rng() < 0.4) ge.fillRect(x, y, w, h * (0.2 + rng() * 0.5));
    }
  }
  const map = tex(c), em = tex(e);
  map.repeat.set(1 / uw, 1 / vh); em.repeat.set(1 / uw, 1 / vh);
  return (_wc[key] = new THREE.MeshStandardMaterial({ map, emissiveMap: em, emissive: 0xffffff, emissiveIntensity: 0.85, roughness: 0.15, metalness: 0.6, envMapIntensity: 1.2 }));
}
function interiorTexture(seed) {
  const rng = makeRng(seed * 17);
  const [c, g] = canvas2d(256, 256);
  const gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#fff2d8'); gr.addColorStop(0.6, '#b8a888'); gr.addColorStop(1, '#5a5048');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  g.fillStyle = 'rgba(30,30,34,0.85)';
  for (let i = 0; i < 6; i++) { const x = rng() * 220, w = 20 + rng() * 50, h = 30 + rng() * 80; g.fillRect(x, 256 - h, w, h); }
  g.fillRect(0, 30, 256, 8);
  for (let x = 10; x < 256; x += 40) g.fillRect(x, 38, 4, 40);
  return tex(c, { repeat: false });
}
function fenceMat() {
  const [c, g] = canvas2d(64, 64);
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(170,175,180,1)'; g.lineWidth = 2;
  for (let i = -64; i < 128; i += 10) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke(); g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke(); }
  g.fillStyle = 'rgba(120,124,128,1)'; g.fillRect(0, 0, 64, 4);
  const t = tex(c);
  return new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.5, side: THREE.DoubleSide, metalness: 0.6, roughness: 0.5 });
}

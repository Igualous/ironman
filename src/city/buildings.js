import * as THREE from 'three';
import { ShellBuilder, DetailBuilder, rectPts, polyPts, chamferPts, lin, linRGB } from './geobuf.js';
import { STYLE, facadeMaterial, detailMaterial } from './facade.js';
import { SignAtlas, SignBuilder, signMaterial, ScreenBuilder, screenMaterial } from './signs.js';
import { CityStreamer, ChunkLod } from './stream.js';
import { makeArchetypes2 } from './archetypes2.js';
import { makeArchetypes, NAMED_TOWERS } from './archetypes.js';
import { buildPOI } from './poi.js';
import { TOWER, ROOMS } from '../tower/plan.js';
import { towerColliders, towerRooms } from '../tower/shell.js';

// ---------------------------------------------------------------------------
// Building generator. Each lot gets an archetype from its zone; shells go to
// per-chunk merged meshes (frustum culled per chunk), structural details to
// per-chunk detail meshes, and small repeated props (balconies, AC units,
// water towers, rooftop HVAC) to instanced pools with distance LOD.
// ---------------------------------------------------------------------------

const CHUNK = 600;
const SIGN_CHUNK = 1200;

const PAL = {
  glass: [0x2c3540, 0x34404a, 0x3a3a36, 0x2a3036, 0x43474c],
  office: [0x8c867c, 0x9d978c, 0x75767a, 0xa89f90, 0x6d6a66],
  brick: [0x7a3a2a, 0x6b4030, 0x8a5a3c, 0x5e2e24, 0x9a7a58],
  modern: [0xd6d4cc, 0xc8b8a0, 0x8f949a, 0xa86a50, 0xe0dcd0, 0x6e7c82],
  ribbon: [0x4a5058, 0x7a8088, 0x30353c, 0x5a5048],
  industrial: [0x6e747a, 0x7a4a34, 0x4a6670, 0x8e8e88, 0x5a6a50],
  deco: [0xb8a888, 0xa09078, 0xc4b8a0, 0x8c8070],
  tech: [0xe8eaec, 0xd4d8dc, 0xf2f2f0, 0xc0c8d0, 0xdcd6cc],
  classic: [0xc8b49a, 0xb89c7e, 0xd8ccb8, 0xa88a6c, 0xcfc2a8],
};

function tintOf(rng, list) {
  const c = new THREE.Color(list[Math.floor(rng() * list.length)]);
  const j = 0.9 + rng() * 0.2;
  return [c.r * j, c.g * j, c.b * j];
}

export function buildBuildings(layout, scene, colliders, rng) {
  const chunks = new Map();
  const chunkOf = (x, z) => {
    // the sparse outskirts (outside the grid) share a few big chunks: tiny meshes cost as many draw calls as big ones
    const E = layout.outskirts?.edge;
    const far = E && (x < E.Xw - 8 || x > E.Xe + 8 || z < E.Zn - 8 || z > E.Zs + 8);
    const k = far ? `r${Math.floor(x / 1300)},${Math.floor(z / 1300)}` : z < -1150 ? `n${Math.floor(x / 700)},${Math.floor(z / 700)}` : `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    if (!chunks.has(k)) chunks.set(k, { shell: new ShellBuilder(), detail: new DetailBuilder(), glass: new DetailBuilder() });
    const c = chunks.get(k);
    c.S = c.shell; c.D = c.detail;
    return c;
  };
  // instanced prop placements
  const inst = { balcony: [], ac: [], waterTower: [], hvac: [], fireEscape: [], dish: [] };
  const storefronts = [];   // light-map strips {x0,z0,x1,z1}
  const roofs = [];         // exposed roof rects for helipads etc.
  const billboards = [];    // {x,y,z,w,h,rotY}
  const beacons = [];       // aviation light positions
  const searchlightRoofs = [];

  const fac = (style, floorH, bayW, tint, { baseY = 0, shopH = 0, litBias = 0, glassMix = rng(), seed = rng() * 100 } = {}) => ({
    fac: [style, floorH, bayW, seed], fac2: [baseY, shopH, litBias, glassMix], tint,
  });

  // ---- helpers ----
  const C = {
    concrete: linRGB(0.5, 0.5, 0.49), dark: linRGB(0.16, 0.17, 0.19), metal: linRGB(0.55, 0.57, 0.6),
    rust: linRGB(0.45, 0.26, 0.16), white: linRGB(0.85, 0.85, 0.83), red: linRGB(0.9, 0.08, 0.05),
    wood: linRGB(0.38, 0.27, 0.18), glassDark: linRGB(0.1, 0.12, 0.14), gold: linRGB(0.75, 0.6, 0.3),
  };
  const DET = { matte: [0, 0.05, 0.85, 0], metal: [0, 0.8, 0.4, 0], rough: [0, 0.2, 0.9, 0], glass: [0, 0.6, 0.1, 0] };

  function parapet(D, pts, y, h = 1.1, color = C.concrete) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      D.beam([a[0], y + 0.4, a[1]], [b[0], y + 0.4, b[1]], Math.min(h, 0.8), color, DET.matte);
    }
  }
  function ledge(D, pts, y, out = 0.45, t = 0.5, color = C.concrete) {
    // cornice band: offset footprint outward slightly
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const off = (p) => {
        const dx = p[0] - cx, dz = p[1] - cz, l = Math.hypot(dx, dz) || 1;
        return [p[0] + (dx / l) * out, p[1] + (dz / l) * out];
      };
      const A = off(a), B = off(b);
      D.beam([A[0], y, A[1]], [B[0], y, B[1]], t, color, DET.matte);
    }
  }
  function roofGear(D, cx, cz, w, d, y, count, big = false) {
    for (let i = 0; i < count; i++) {
      const bw = 2 + rng() * (big ? 6 : 3.5), bd = 2 + rng() * (big ? 6 : 3.5), bh = 1.2 + rng() * (big ? 3.5 : 2);
      const x = cx + (rng() - 0.5) * Math.max(0, w - bw - 3), z = cz + (rng() - 0.5) * Math.max(0, d - bd - 3);
      if (rng() < 0.65) inst.hvac.push({ x, y, z, sx: bw, sy: bh, sz: bd, rot: rng() < 0.5 ? 0 : Math.PI / 2 });
      else {
        // cooling tower / round vent
        const r = 1 + rng() * 1.6;
        D.add('cyl12', x, y + bh / 2, z, r * 2, bh, r * 2, C.metal, DET.metal);
        D.add('cyl12', x, y + bh + 0.2, z, r * 1.6, 0.4, r * 1.6, C.dark, DET.metal);
      }
    }
    // elevator machine room
    if (w > 14 && d > 14) {
      const mw = 5 + rng() * 4, md = 4 + rng() * 4, mh = 3.5 + rng() * 2;
      D.add('box', cx + (rng() - 0.5) * (w - mw - 4) * 0.5, y + mh / 2, cz + (rng() - 0.5) * (d - md - 4) * 0.5, mw, mh, md, C.concrete, DET.matte);
    }
    if (rng() < 0.3) inst.dish.push({ x: cx + (rng() - 0.5) * (w - 4), y, z: cz + (rng() - 0.5) * (d - 4), rot: rng() * 6.28 });
  }
  function antenna(D, x, y, z, h) {
    D.add('cyl6', x, y + h / 2, z, 0.5, h, 0.5, C.metal, DET.metal);
    D.add('cyl6', x, y + h * 0.35, z, 1.2, 0.3, 1.2, C.metal, DET.metal);
    D.add('cyl6', x, y + h * 0.65, z, 0.9, 0.3, 0.9, C.metal, DET.metal);
    D.add('sphere', x, y + h + 0.3, z, 0.8, 0.8, 0.8, C.red, [-8, 0, 0.5, 1]);
    beacons.push(new THREE.Vector3(x, y + h + 0.3, z));
  }
  function helipad(D, cx, cz, y, size) {
    D.add('cyl20', cx, y + 0.35, cz, size, 0.7, size, linRGB(0.18, 0.2, 0.22), DET.matte);
    D.add('torus', cx, y + 0.72, cz, size * 0.82, size * 0.82, 0.25 * 0 + 1, linRGB(0.9, 0.7, 0.2), [0.6, 0, 0.5, 0], 0, Math.PI / 2);
    // H marking
    D.add('box', cx - size * 0.13, y + 0.72, cz, size * 0.06, 0.04, size * 0.38, C.white, [0.2, 0, 0.6, 0]);
    D.add('box', cx + size * 0.13, y + 0.72, cz, size * 0.06, 0.04, size * 0.38, C.white, [0.2, 0, 0.6, 0]);
    D.add('box', cx, y + 0.72, cz, size * 0.26, 0.04, size * 0.06, C.white, [0.2, 0, 0.6, 0]);
    // perimeter lights
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      D.add('sphere', cx + Math.cos(a) * size * 0.48, y + 0.8, cz + Math.sin(a) * size * 0.48, 0.35, 0.35, 0.35, linRGB(0.4, 1, 0.5), [6, 0, 0.5, 1]);
    }
  }
  function collide(pts, y0, y1, inset = 1) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const w = (x1 - x0) * inset, d = (z1 - z0) * inset;
    colliders.addBox(cx, y0, cz, w, y1 - y0, d, 'building');
    return { cx, cz, w, d };
  }
  function balconies(lot, y0, y1, floorH, faces, color) {
    for (const face of faces) {
      const along = face === 'n' || face === 's' ? lot.w : lot.d;
      const n = Math.floor((along - 4) / 4.2);
      for (let f = 1; f < Math.floor((y1 - y0) / floorH); f++) {
        for (let k = 0; k < n; k++) {
          if ((k + f) % 2 && rng() < 0.4) continue;
          const t = -along / 2 + 2 + (k + 0.5) * ((along - 4) / n);
          const y = y0 + f * floorH;
          let x, z, rot;
          if (face === 'n') { x = lot.cx + t; z = lot.z0 - 0.8; rot = 0; }
          else if (face === 's') { x = lot.cx + t; z = lot.z1 + 0.8; rot = Math.PI; }
          else if (face === 'w') { x = lot.x0 - 0.8; z = lot.cz + t; rot = Math.PI / 2; }
          else { x = lot.x1 + 0.8; z = lot.cz + t; rot = -Math.PI / 2; }
          inst.balcony.push({ x, y, z, rot, color });
        }
      }
    }
  }
  function acUnits(lot, y0, y1, floorH, faces) {
    for (const face of faces) {
      const along = face === 'n' || face === 's' ? lot.w : lot.d;
      for (let i = 0; i < along * (y1 - y0) / 160; i++) {
        const t = (rng() - 0.5) * (along - 3);
        const y = y0 + floorH * (1 + Math.floor(rng() * ((y1 - y0) / floorH - 1))) + 0.6;
        let x, z, rot;
        if (face === 'n') { x = lot.cx + t; z = lot.z0 - 0.35; rot = 0; }
        else if (face === 's') { x = lot.cx + t; z = lot.z1 + 0.35; rot = Math.PI; }
        else if (face === 'w') { x = lot.x0 - 0.35; z = lot.cz + t; rot = Math.PI / 2; }
        else { x = lot.x1 + 0.35; z = lot.cz + t; rot = -Math.PI / 2; }
        inst.ac.push({ x, y, z, rot });
      }
    }
  }
  const frontFaces = (lot) => Object.entries(lot.front).filter(([, v]) => v).map(([k]) => k);
  function shopStrips(lot) {
    for (const f of frontFaces(lot)) {
      if (f === 'n') storefronts.push([lot.x0, lot.z0 - 3, lot.x1, lot.z0 - 3]);
      if (f === 's') storefronts.push([lot.x0, lot.z1 + 3, lot.x1, lot.z1 + 3]);
      if (f === 'w') storefronts.push([lot.x0 - 3, lot.z0, lot.x0 - 3, lot.z1]);
      if (f === 'e') storefronts.push([lot.x1 + 3, lot.z0, lot.x1 + 3, lot.z1]);
    }
  }
  function blade(D, lot) {
    // vertical neon blade sign on a street-facing wall
    const faces = frontFaces(lot);
    if (!faces.length) return;
    const f = faces[0];
    const y = 6 + rng() * 6;
    const h = 4 + rng() * 5;
    const col = linRGB(...[[1, 0.2, 0.4], [0.2, 0.8, 1], [1, 0.7, 0.2], [0.6, 0.3, 1], [0.3, 1, 0.5]][Math.floor(rng() * 5)]);
    let x = lot.cx + (rng() - 0.5) * lot.w * 0.6, z = lot.cz + (rng() - 0.5) * lot.d * 0.6;
    if (f === 'n') z = lot.z0 - 0.9; if (f === 's') z = lot.z1 + 0.9;
    if (f === 'w') x = lot.x0 - 0.9; if (f === 'e') x = lot.x1 + 0.9;
    const rot = f === 'n' || f === 's' ? Math.PI / 2 : 0;
    D.add('box', x, y + h / 2, z, 0.35, h, 1.6, col, [3.2, 0, 0.4, 1], rot);
    D.add('box', x, y + h / 2, z, 0.4, h + 0.3, 1.75, C.dark, DET.metal, rot);
  }

  // ---------------------------------------------------------------------
  // Archetypes
  // ---------------------------------------------------------------------
  function skyscraper(lot, zoneR) {
    const ch = chunkOf(lot.cx, lot.cz);
    const S = ch.shell, D = ch.detail;
    const near = Math.max(0, 1 - zoneR / 430);
    const H = 120 + rng() * 120 + near * near * 130 * rng();
    const fr = rng();
    const style = fr < 0.68 ? STYLE.glass : fr < 0.84 ? STYLE.deco : STYLE.office;
    const pal = style === STYLE.glass ? PAL.glass : style === STYLE.deco ? PAL.deco : PAL.office;
    const tint = tintOf(rng, pal);
    const floorH = style === STYLE.glass ? 3.9 : 3.8;
    const bay = style === STYLE.glass ? 1.55 : style === STYLE.deco ? 2.6 : 3.0;
    const A = fac(style, floorH, bay, tint, { shopH: 5.6, litBias: 0.08 });
    const w = Math.min(lot.w - 3, 64), d = Math.min(lot.d - 3, 64);
    const shape = ['setback', 'chamfer', 'twist', 'taper', 'cyl', 'exo', 'L', 'setback'][Math.floor(rng() * 8)];
    let topW = w, topD = d, topY = H, topPts;
    const cx = lot.cx, cz = lot.cz;
    if (shape === 'setback' || (shape === 'L' && (w < 40 || d < 40))) {
      const tiers = 2 + Math.floor(rng() * 3);
      let y = 0, tw = w, td = d;
      for (let t = 0; t < tiers; t++) {
        const h = t === tiers - 1 ? H - y : H * (0.35 + rng() * 0.2) / (t + 1) + 20;
        const pts = rectPts(cx, cz, tw, td);
        S.prism(pts, y, Math.min(H, y + h), A);
        collide(pts, y, Math.min(H, y + h));
        if (t < tiers - 1) {
          ledge(D, pts, y + h, 0.35, 0.6, style === STYLE.deco ? C.concrete : C.metal);
          roofGear(D, cx + tw * 0.3, cz, tw * 0.3, td * 0.8, y + h, 2);
        }
        y = Math.min(H, y + h);
        topPts = pts; topW = tw; topD = td;
        tw *= 0.72 + rng() * 0.12; td *= 0.72 + rng() * 0.12;
        if (y >= H) break;
      }
      topY = y;
    } else if (shape === 'chamfer') {
      const c = Math.min(w, d) * (0.15 + rng() * 0.12);
      const pts = chamferPts(cx, cz, w, d, c);
      const h1 = H * (0.75 + rng() * 0.1);
      S.prism(pts, 0, h1, A);
      collide(pts, 0, h1, 0.92);
      const pts2 = chamferPts(cx, cz, w * 0.7, d * 0.7, c * 0.7);
      S.prism(pts2, h1, H, A);
      collide(pts2, h1, H, 0.92);
      ledge(D, pts, h1, 0.3, 0.5, C.metal);
      topPts = pts2; topW = w * 0.7; topD = d * 0.7;
    } else if (shape === 'twist') {
      const slices = Math.floor(H / (floorH * 3));
      const total = (0.5 + rng() * 0.6) * (rng() < 0.5 ? -1 : 1);
      const sz = Math.min(w, d) * 0.92;
      for (let i = 0; i < slices; i++) {
        const y0 = i * floorH * 3, y1 = i === slices - 1 ? H : (i + 1) * floorH * 3;
        const pts = rectPts(cx, cz, sz, sz * 0.82, (i / slices) * total);
        S.prism(pts, y0, y1, A, { roof: i === slices - 1 });
        // slab edge band between slices
        if (i % 2 === 0) ledge(D, pts, y1, 0.15, 0.35, C.metal);
      }
      colliders.addBox(cx, 0, cz, sz * 0.8, H, sz * 0.8, 'building');
      topPts = rectPts(cx, cz, sz, sz * 0.82, total); topW = sz * 0.8; topD = sz * 0.65;
    } else if (shape === 'taper') {
      const slices = 10;
      for (let i = 0; i < slices; i++) {
        const k = 1 - (i / slices) * 0.42;
        const y0 = (i / slices) * H, y1 = ((i + 1) / slices) * H;
        const pts = chamferPts(cx, cz, w * k, d * k, Math.min(w, d) * k * 0.12);
        S.prism(pts, y0, y1, A);
        colliders.addBox(cx, y0, cz, w * k * 0.95, y1 - y0, d * k * 0.95, 'building');
        topPts = pts; topW = w * k; topD = d * k;
      }
    } else if (shape === 'cyl') {
      const r = Math.min(w, d) / 2;
      const pts = polyPts(cx, cz, r, 20, 0);
      S.prism(pts, 0, H * 0.9, A);
      const pts2 = polyPts(cx, cz, r * 0.82, 20, 0);
      S.prism(pts2, H * 0.9, H, A);
      colliders.addBox(cx, 0, cz, r * 1.6, H * 0.9, r * 1.6, 'building');
      colliders.addBox(cx, H * 0.9, cz, r * 1.3, H * 0.1, r * 1.3, 'building');
      // crown ring with light band
      D.add('cyl20', cx, H * 0.9 + 0.6, cz, r * 2.04, 1.2, r * 2.04, C.metal, DET.metal);
      D.add('cyl20', cx, H + 0.4, cz, r * 1.7, 0.5, r * 1.7, linRGB(0.6, 0.85, 1), [2.5, 0, 0.3, 1]);
      topPts = pts2; topW = r * 1.4; topD = r * 1.4;
    } else if (shape === 'exo') {
      const pts = rectPts(cx, cz, w * 0.9, d * 0.9);
      S.prism(pts, 0, H, A);
      collide(pts, 0, H);
      // diagonal X-bracing exoskeleton on all four faces
      const step = floorH * 6;
      const col = C.dark;
      const corners = rectPts(cx, cz, w * 0.9 + 1.4, d * 0.9 + 1.4);
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4];
        for (let y = 7; y + step <= H; y += step) {
          D.beam([a[0], y, a[1]], [b[0], y + step, b[1]], 0.9, col, DET.metal);
          D.beam([b[0], y, b[1]], [a[0], y + step, a[1]], 0.9, col, DET.metal);
          D.beam([a[0], y + step, a[1]], [b[0], y + step, b[1]], 0.7, col, DET.metal);
        }
        D.add('box', a[0], H / 2, a[1], 1.4, H, 1.4, col, DET.metal);
      }
      topPts = pts; topW = w * 0.9; topD = d * 0.9;
    } else {
      // L-shape: two boxes at different heights
      const h2 = H * (0.55 + rng() * 0.2);
      const p1 = rectPts(cx - w * 0.22, cz, w * 0.56, d);
      const p2 = rectPts(cx + w * 0.28, cz + d * 0.22, w * 0.44, d * 0.56);
      S.prism(p1, 0, H, A); collide(p1, 0, H);
      S.prism(p2, 0, h2, A); collide(p2, 0, h2);
      roofGear(D, cx + w * 0.28, cz + d * 0.22, w * 0.44, d * 0.56, h2, 3);
      topPts = p1; topW = w * 0.56; topD = d;
    }
    // vertical fins on deco towers
    if (style === STYLE.deco && topPts) {
      for (let i = 0; i < 4; i++) {
        const p = topPts[i % topPts.length];
        D.add('box', p[0], topY + 3, p[1], 1.2, 6, 1.2, C.concrete, DET.matte);
      }
    }
    // crown: helipad / spire / antennas / gear
    const tx = topPts ? topPts.reduce((s, p) => s + p[0], 0) / topPts.length : cx;
    const tz = topPts ? topPts.reduce((s, p) => s + p[1], 0) / topPts.length : cz;
    if (topPts) parapet(D, topPts, topY, 1.2, style === STYLE.glass ? C.metal : C.concrete);
    const cr = rng();
    if (cr < 0.3 && topW > 24 && topD > 24) {
      helipad(D, tx, tz, topY, Math.min(topW, topD) * 0.7);
      roofs.push({ x: tx, y: topY, z: tz, helipad: true });
    } else if (cr < 0.55) {
      const sh = 20 + rng() * 40;
      D.add('cone12', tx, topY + sh / 2, tz, Math.min(topW, topD) * 0.25, sh, Math.min(topW, topD) * 0.25, C.metal, DET.metal);
      antenna(D, tx, topY + sh, tz, 12 + rng() * 10);
    } else {
      roofGear(D, tx, tz, topW, topD, topY, 3 + Math.floor(rng() * 3), true);
      antenna(D, tx + topW * 0.3, topY, tz + topD * 0.2, 10 + rng() * 25);
    }
    if (H > 230) searchlightRoofs.push(new THREE.Vector3(tx, topY + 2, tz));
    shopStrips(lot);
  }

  function commercial(lot) {
    const ch = chunkOf(lot.cx, lot.cz);
    const S = ch.shell, D = ch.detail;
    const H = 32 + rng() * 75;
    const fr = rng();
    const style = fr < 0.3 ? STYLE.office : fr < 0.55 ? STYLE.ribbon : fr < 0.75 ? STYLE.deco : STYLE.glass;
    const pal = { [STYLE.office]: PAL.office, [STYLE.ribbon]: PAL.ribbon, [STYLE.deco]: PAL.deco, [STYLE.glass]: PAL.glass }[style];
    const floorH = style === STYLE.ribbon ? 4.0 : 3.7;
    const bay = style === STYLE.ribbon ? 4.0 : style === STYLE.glass ? 1.6 : 3.0;
    const A = fac(style, floorH, bay, tintOf(rng, pal), { shopH: 5.2, litBias: 0.05 });
    const w = lot.w - 1, d = lot.d - 1;
    const pts = rectPts(lot.cx, lot.cz, w, d);
    const setback = H > 60 && rng() < 0.5;
    const h1 = setback ? H * 0.7 : H;
    S.prism(pts, 0, h1, A);
    collide(pts, 0, h1);
    let top = pts, tw = w, td = d;
    if (setback) {
      top = rectPts(lot.cx, lot.cz, w * 0.75, d * 0.75);
      S.prism(top, h1, H, A);
      collide(top, h1, H);
      tw = w * 0.75; td = d * 0.75;
      ledge(D, pts, h1, 0.4, 0.6);
    }
    if (style === STYLE.deco || style === STYLE.office) {
      ledge(D, pts, 5.4, 0.35, 0.5);             // storefront cornice
      ledge(D, top, H - 0.3, 0.8, 0.9);          // crown cornice
    }
    parapet(D, top, H, 1.0);
    roofGear(D, lot.cx, lot.cz, tw, td, H, 2 + Math.floor(rng() * 4));
    if (rng() < 0.3) {
      // rooftop billboard on a steel frame
      const bw = Math.min(tw * 0.8, 22), bh = bw * 0.45;
      const rot = Math.floor(rng() * 4) * (Math.PI / 2);
      for (const s of [-1, 1]) D.add('box', lot.cx + Math.cos(rot) * s * bw * 0.35, H + 2, lot.cz + Math.sin(rot) * s * bw * 0.35, 0.4, 4, 0.4, C.dark, DET.metal);
      billboards.push({ x: lot.cx, y: H + 4 + bh / 2, z: lot.cz, w: bw, h: bh, rot });
    }
    if (rng() < 0.45) blade(D, lot);
    shopStrips(lot);
  }

  function residentialTower(lot) {
    const ch = chunkOf(lot.cx, lot.cz);
    const S = ch.shell, D = ch.detail;
    const H = 38 + rng() * 60;
    const style = rng() < 0.65 ? STYLE.modern : STYLE.brick;
    const floorH = 3.05;
    const A = fac(style, floorH, style === STYLE.modern ? 3.6 : 3.2, tintOf(rng, style === STYLE.modern ? PAL.modern : PAL.brick), { shopH: rng() < 0.5 ? 4.6 : 0, litBias: 0.12 });
    const w = Math.min(lot.w - 2, 44), d = Math.min(lot.d - 2, 44);
    const sub = { ...lot, x0: lot.cx - w / 2, x1: lot.cx + w / 2, z0: lot.cz - d / 2, z1: lot.cz + d / 2, w, d };
    const pts = rectPts(lot.cx, lot.cz, w, d);
    S.prism(pts, 0, H, A);
    collide(pts, 0, H);
    const faces = frontFaces(lot).length ? frontFaces(lot) : ['s'];
    balconies(sub, 4.6, H, floorH, faces.slice(0, 2), style === STYLE.modern ? 0 : 1);
    acUnits(sub, 4.6, H, floorH, ['n', 's', 'e', 'w'].filter((f) => !faces.includes(f)).slice(0, 2));
    parapet(D, pts, H, 1.1);
    roofGear(D, lot.cx, lot.cz, w, d, H, 2);
    if (rng() < 0.4) inst.waterTower.push({ x: lot.cx + (rng() - 0.5) * w * 0.5, y: H, z: lot.cz + (rng() - 0.5) * d * 0.5 });
    if (A.fac2[1] > 0) shopStrips(lot);
  }

  function lowRise(lot) {
    // a row of narrow buildings with different heights/colours
    const alongX = lot.w >= lot.d;
    const len = alongX ? lot.w : lot.d;
    const n = Math.max(1, Math.round(len / (12 + rng() * 10)));
    const seg = len / n;
    for (let i = 0; i < n; i++) {
      const c0 = (alongX ? lot.x0 : lot.z0) + i * seg;
      const x0 = alongX ? c0 : lot.x0, x1 = alongX ? c0 + seg - 0.3 : lot.x1;
      const z0 = alongX ? lot.z0 : c0, z1 = alongX ? lot.z1 : c0 + seg - 0.3;
      const sub = { ...lot, x0, x1, z0, z1, w: x1 - x0, d: z1 - z0, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
      const ch = chunkOf(sub.cx, sub.cz);
      const S = ch.shell, D = ch.detail;
      const H = 11 + rng() * 22;
      const style = rng() < 0.62 ? STYLE.brick : STYLE.modern;
      const shop = rng() < 0.45;
      // street faces this narrow building actually touches
      const subFaces = frontFaces(lot).filter((f) => (f === 'n' && Math.abs(sub.z0 - lot.z0) < 0.1) || (f === 's' && Math.abs(sub.z1 - lot.z1) < 0.1) || (f === 'w' && Math.abs(sub.x0 - lot.x0) < 0.1) || (f === 'e' && Math.abs(sub.x1 - lot.x1) < 0.1));
      const real = shop && subFaces.length && sub.w > 8 && sub.d > 8 ? K.A.shopPodium({ x0: sub.x0, x1: sub.x1, z0: sub.z0, z1: sub.z1, cx: sub.cx, cz: sub.cz, w: sub.w, d: sub.d }, subFaces, lot.block?.district || 'residential', { SH: 4.4, outdoor: (lot.block?.sidewalk || 4) > 4.5 }) : 0;
      const A = fac(style, 3.2, style === STYLE.brick ? 3.0 : 3.5, tintOf(rng, style === STYLE.brick ? PAL.brick : PAL.modern), { baseY: real, shopH: shop && !real ? 4.2 : 0, litBias: 0.18 });
      const pts = rectPts(sub.cx, sub.cz, sub.w, sub.d);
      S.prism(pts, real, H, A);
      collide(pts, real, H);
      if (style === STYLE.brick) {
        ledge(D, pts, H - 0.4, 0.55, 0.8, tintOf(rng, PAL.deco));
        if (shop) ledge(D, pts, 4.4, 0.3, 0.4, C.dark);
        // fire escape on a street face
        const f = frontFaces(lot)[0];
        if (f && rng() < 0.6) inst.fireEscape.push({ sub, face: f, y0: 4.5, y1: H - 2 });
        if (rng() < 0.35) inst.waterTower.push({ x: sub.cx, y: H, z: sub.cz });
      } else {
        balconies(sub, 4.2, H, 3.2, frontFaces(lot).slice(0, 1), 0);
      }
      acUnits(sub, 3.5, H, 3.2, frontFaces(lot).slice(0, 1));
      parapet(D, pts, H, 0.9);
      if (rng() < 0.5) roofGear(D, sub.cx, sub.cz, sub.w, sub.d, H, 1);
      if (shop && !real) { shopStrips(sub); if (rng() < 0.4) blade(D, sub); }
      else if (real && rng() < 0.3) blade(D, sub);
    }
  }

  function industrial(lot) {
    const ch = chunkOf(lot.cx, lot.cz);
    const S = ch.shell, D = ch.detail;
    const H = 8 + rng() * 9;
    const w = lot.w - 6, d = lot.d - 6;
    const A = fac(STYLE.industrial, 4, 4, tintOf(rng, PAL.industrial), { glassMix: H, litBias: 0.2 });
    const pts = rectPts(lot.cx, lot.cz, w, d);
    const saw = rng() < 0.55;
    S.prism(pts, 0, H, A, { roof: !saw });
    collide(pts, 0, H + (saw ? 3 : 0));
    const roofCol = tintOf(rng, PAL.industrial);
    if (saw) {
      // sawtooth roof with north-light glazing
      const teeth = Math.max(2, Math.floor(d / 9));
      const td = d / teeth;
      for (let i = 0; i < teeth; i++) {
        const z = lot.cz - d / 2 + (i + 0.5) * td;
        D.add('wedge', lot.cx, H, z, td, 3, w, roofCol, [0, 0.5, 0.6, 0], 0);
        D.add('box', lot.cx, H + 1.5, z + td / 2 - 0.1, w, 3, 0.2, C.glassDark, [0.4, 0.6, 0.15, 1]);
      }
      D.add('box', lot.cx, H - 0.1, lot.cz, w, 0.2, d, roofCol, DET.metal);
    }
    // roll-up doors + loading dock
    const doorFace = frontFaces(lot)[0] || 's';
    for (let k = 0; k < 3; k++) {
      const t = (k - 1) * Math.min(w, d) * 0.25;
      const dw = 4.5, dh = 5;
      if (doorFace === 's') D.add('box', lot.cx + t, dh / 2, lot.cz + d / 2 + 0.1, dw, dh, 0.3, linRGB(0.35, 0.36, 0.34), DET.metal);
      if (doorFace === 'n') D.add('box', lot.cx + t, dh / 2, lot.cz - d / 2 - 0.1, dw, dh, 0.3, linRGB(0.35, 0.36, 0.34), DET.metal);
      if (doorFace === 'e') D.add('box', lot.cx + w / 2 + 0.1, dh / 2, lot.cz + t, 0.3, dh, dw, linRGB(0.35, 0.36, 0.34), DET.metal);
      if (doorFace === 'w') D.add('box', lot.cx - w / 2 - 0.1, dh / 2, lot.cz + t, 0.3, dh, dw, linRGB(0.35, 0.36, 0.34), DET.metal);
    }
    // chimney stack
    if (rng() < 0.45) {
      const sx = lot.cx + (rng() - 0.5) * w * 0.6, sz = lot.cz + (rng() - 0.5) * d * 0.6;
      const sh = 28 + rng() * 32, r = 1.6 + rng() * 1.2;
      D.add('cyl12', sx, sh / 2, sz, r * 2, sh, r * 2, linRGB(0.5, 0.3, 0.22), DET.rough);
      for (let b = 0; b < 2; b++) D.add('cyl12', sx, sh - 2 - b * 4, sz, r * 2.1, 1.2, r * 2.1, b ? C.white : C.red, DET.matte);
      colliders.addBox(sx, 0, sz, r * 2, sh, r * 2, 'building');
      beacons.push(new THREE.Vector3(sx, sh + 0.5, sz));
      D.add('sphere', sx, sh + 0.5, sz, 0.8, 0.8, 0.8, C.red, [-8, 0, 0.5, 1]);
    }
    // storage tanks + pipe runs
    if (rng() < 0.5) {
      const tx = lot.x0 + 6, tz = lot.z0 + 6;
      const r = 4 + rng() * 3, th = 8 + rng() * 8;
      D.add('cyl20', tx, th / 2, tz, r * 2, th, r * 2, linRGB(0.75, 0.75, 0.72), [0, 0.6, 0.45, 0]);
      D.add('dome', tx, th, tz, r * 2, r * 0.6, r * 2, linRGB(0.75, 0.75, 0.72), [0, 0.6, 0.45, 0]);
      D.beam([tx, 3, tz], [lot.cx, 3, lot.cz], 0.7, C.rust, DET.metal, 'cyl12');
      D.beam([tx, 3, tz], [tx, H + 1, tz + r], 0.5, C.rust, DET.metal, 'cyl12');
      colliders.addBox(tx, 0, tz, r * 1.8, th + r * 0.3, r * 1.8, 'building');
    }
    roofGear(D, lot.cx, lot.cz, w, d, H + (saw ? 3 : 0), 2, true);
  }

  function starkTower(b) {
    // the landmark: tapering glass tower, cantilevered landing deck, crown.
    // The lobby (street level) and the armory (hangar level) are real rooms:
    // their facades open onto glass curtains and the colliders are hollow.
    const ch = chunkOf(b.cx, b.cz);
    const S = ch.shell, D = ch.detail;
    const cx = b.cx, cz = b.cz + TOWER.zOff;
    const A = fac(STYLE.stark, 4.2, 1.5, linRGB(0.25, 0.3, 0.35), { shopH: 7, litBias: 0.3, seed: 7 });
    const H = TOWER.H;
    TOWER.tiers.forEach(([y0, y1, w, d], ti) => {
      const pts = chamferPts(cx, cz, w, d, w * TOWER.chamfer);
      // edge 0 is the flat north face, edge 4 the flat south face
      const room = Object.values(ROOMS).find((r) => r.tier === ti && r.front);
      if (room) {
        const edge = room.front.side === 'north' ? 0 : 4;
        if (room.y0 > y0 + 0.2) S.prism(pts, y0, room.y0, A, { roof: false });
        S.prism(pts, Math.max(y0, room.y0 > y0 + 0.2 ? room.y0 : y0), room.y1, A, { roof: false, skip: [edge] });
        S.prism(pts, room.y1, y1, A);
      } else {
        S.prism(pts, y0, y1, A);
      }
      ledge(D, pts, y1, 0.5, 0.8, C.metal);
    });
    const inside = towerColliders(colliders, cx, cz);
    towerRooms(D, cx, cz);
    // sweeping fin up the south face (starts above the lobby entrance)
    for (let i = 2; i < 26; i++) {
      const y = i * 11;
      D.add('box', cx, y + 5, cz + 23 - i * 0.25, 2.5, 11, 3, C.metal, DET.metal);
    }
    // entrance canopy over the lobby doors
    D.add('box', cx, 12.6, cz + 25.5, 18, 0.5, 5.5, C.metal, DET.metal);
    D.add('box', cx, 12.3, cz + 28.1, 18, 0.12, 0.3, linRGB(0.6, 0.9, 1), [4, 0, 0.3, 0]);
    // cantilevered landing deck at the armory level (where the suit lands in the films)
    D.add('cyl20', cx, 232, cz - 22, 15, 1.6, 15, linRGB(0.2, 0.22, 0.25), DET.metal);
    D.add('cyl20', cx, 230.6, cz - 14, 6, 1.2, 12, linRGB(0.2, 0.22, 0.25), DET.metal);  // support arm
    D.add('box', cx, 232.6, cz - 16.3, 5.6, 0.4, 2.2, linRGB(0.2, 0.22, 0.25), DET.metal);  // walkway to the armory glass
    D.add('torus', cx, 232.85, cz - 22, 13.6, 13.6, 1.2, linRGB(0.4, 0.8, 1), [4, 0, 0.3, 1], 0, Math.PI / 2);
    // landing guide: inner ring, cross lights, approach chevrons
    D.add('torus', cx, 232.83, cz - 22, 7, 7, 0.8, linRGB(1, 0.75, 0.3), [2.5, 0, 0.3, 0], 0, Math.PI / 2);
    for (const [dx, dz, sx, sz] of [[0, 0, 0.3, 4.4], [0, 0, 4.4, 0.3]]) D.add('box', cx + dx, 232.82, cz - 22 + dz, sx, 0.04, sz, linRGB(0.85, 0.9, 0.95), [0.4, 0, 0.5, 0]);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      D.add('cyl6', cx + Math.cos(a) * 6.9, 232.9, cz - 22 + Math.sin(a) * 6.9, 0.35, 0.12, 0.35, linRGB(0.5, 0.9, 1), [6, 0, 0.5, 0]);
    }
    colliders.addBox(cx, 230.4, cz - 22, 11, 2.4, 11, 'building');
    // crown: reactor ring + spire
    D.add('torus', cx, H + 8, cz, 30, 30, 12, linRGB(0.5, 0.85, 1), [3.5, 0.2, 0.3, 1], 0, Math.PI / 2);
    D.add('cyl12', cx, H + 4, cz, 6, 8, 6, C.metal, DET.metal);
    antenna(D, cx, H + 8, cz, 30);
    roofs.push({ x: cx, y: H, z: cz });
    searchlightRoofs.push(new THREE.Vector3(cx, H + 2, cz));
    // vertical STARK sign lights (5 glowing letter blocks)
    for (let i = 0; i < 5; i++) D.add('box', cx, 120 - i * 9, cz - 23.4, 7, 7.5, 0.6, linRGB(0.85, 0.95, 1), [5, 0, 0.3, 1]);
    shopStrips({ x0: cx - 27, x1: cx + 27, z0: cz - 23, z1: cz + 23, front: { n: false, s: true, e: true, w: true } });
    return { x: cx, z: cz - 22, y: 233, cx, cz, podBodies: inside.podBodies };
  }

  // ---------------------------------------------------------------------
  // Shared context for the extended library (archetypes, shops, POIs)
  // ---------------------------------------------------------------------
  const facadeMat = facadeMaterial();
  const detMat = detailMaterial();
  const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.32, roughness: 0.32, metalness: 0.9, depthWrite: false, side: THREE.DoubleSide });
  glassMat.customProgramCacheKey = () => 'cityglass-v1';
  const stream = new CityStreamer(scene, { detailMat: detMat, glassMat });
  const signs = new SignAtlas();
  const signChunks = new Map();
  const screens = new ScreenBuilder();
  const K = {
    rng, C, DET, PAL, STYLE, colliders, inst, fac, tintOf,
    chunkOf, glassOf: (x, z) => chunkOf(x, z).glass,
    parapet, ledge, roofGear, antenna, helipad, collide, balconies, acUnits, shopStrips, blade, frontFaces,
    roofs, billboards, beacons, searchlightRoofs, storefronts,
    industrial: (lot) => industrial(lot),
    signs, signQueue: [], screens, stream,
    lights: [], roofTrees: [], flags: [], holos: [], flares: [], smokeStacks: [], parkedSpots: [], parkingLots: [],
    poiInfo: [], named: [], landmarks: [], shopCount: 0, shopTypes: new Set(), shopUnits: [],
  };
  const A = K.A = makeArchetypes(K);
  const A2 = K.A2 = makeArchetypes2(K, A);
  let culturalIdx = 0;
  const CULT = ['museum', 'theatre', 'library', 'cultureCenter', 'convention', 'university', 'cityHall', 'researchCenter', 'hospital'];

  // the signature towers claim the biggest downtown lots (away from Stark)
  const namedLots = new Map();
  {
    const cand = [];
    for (const b of layout.blocks) {
      if (b.zone !== 'downtown' || b.r < 120) continue;
      const lot = b.lots.slice().sort((p, q) => q.w * q.d - p.w * p.d)[0];
      if (lot && lot.w > 42 && lot.d > 42) cand.push({ b, lot });
    }
    cand.sort((p, q) => (q.lot.w * q.lot.d - q.b.r * 6) - (p.lot.w * p.lot.d - p.b.r * 6));
    const used = [];
    for (const c of cand) {
      if (namedLots.size >= NAMED_TOWERS.length) break;
      if (used.some((u) => Math.hypot(u.cx - c.b.cx, u.cz - c.b.cz) < 200)) continue;
      used.push(c.b);
      namedLots.set(c.lot, NAMED_TOWERS[namedLots.size]);
    }
  }
  let novaDone = false;
  const SHAPES = ['curved', 'lens', 'needle', 'diagrid', 'ziggurat', 'slab', 'twin', 'plain'];
  const CROWNS = ['gear', 'spire', 'ring', 'beacon', 'helipad', 'gear'];
  const randomTower = (lot, district, Hmin, Hmax) => {
    const shape = SHAPES[Math.floor(rng() * SHAPES.length)];
    const styleKey = shape === 'ziggurat' ? (rng() < 0.5 ? 'classic' : 'office') : rng() < 0.6 ? 'glass' : ['office', 'ribbon', 'deco'][Math.floor(rng() * 3)];
    A.podiumTower(lot, { H: Hmin + rng() * (Hmax - Hmin), shape: shape === 'twin' && (lot.w < 50 && lot.d < 50) ? 'curved' : shape, styleKey, crownKind: CROWNS[Math.floor(rng() * CROWNS.length)], district });
  };

  // ---------------------------------------------------------------------
  let stark = null;
  for (const b of layout.blocks) {
    if (b.zone === 'stark') { stark = starkTower(b); continue; }
    if (b.zone === 'poi') { buildPOI(K, A, b); continue; }
    if (b.zone === 'landmark') {
      const m = b.sidewalk, w = b.w - 2 * m, d = b.d - 2 * m;
      const lot = { x0: b.x0 + m, x1: b.x1 - m, z0: b.z0 + m, z1: b.z1 - m, cx: b.cx, cz: b.cz, w, d, front: { n: true, s: true, e: true, w: true }, block: b };
      A2[b.landmark]?.(lot);
      continue;
    }
    for (const lot of b.lots) {
      if (lot.w < 10 || lot.d < 10) continue;
      const big = lot.w > 26 && lot.d > 26;
      const f = rng();
      switch (b.zone) {
        case 'downtown': {
          const nt = namedLots.get(lot);
          if (nt) { A.podiumTower(lot, { H: nt.h, shape: nt.shape, styleKey: nt.style, crownKind: nt.crown, district: 'financial', name: nt.name, signStyle: nt.sign }); break; }
          if (f < 0.4 && big) skyscraper(lot, b.r);
          else if (f < 0.68 && big) randomTower(lot, 'financial', 110, 230);
          else if (f < 0.85) A.shopBlock(lot, 'financial');
          else commercial(lot);
          break;
        }
        case 'midtown':
          if (f < 0.12 && lot.w > 30 && lot.d > 30) skyscraper(lot, b.r + 200);
          else if (f < 0.22 && big) randomTower(lot, 'commercial', 70, 140);
          else if (f < 0.45) commercial(lot);
          else if (f < 0.68) A.shopBlock(lot, 'commercial');
          else residentialTower(lot);
          break;
        case 'commercial':
          if (f < 0.12 && lot.w > 40 && lot.d > 30) A.departmentStore(lot, b.district);
          else if (f < 0.6) A.shopBlock(lot, b.district);
          else if (f < 0.7 && big) randomTower(lot, b.district, 60, 120);
          else if (f < 0.82 && big) A.terraced(lot, b.district);
          else commercial(lot);
          break;
        case 'residential':
          if (f < 0.16 && lot.w > 22 && lot.d > 22) residentialTower(lot);
          else if (f < 0.28 && lot.w > 24 && lot.d > 24) A.terraced(lot, 'residential');
          else if (f < 0.36 && lot.w > 40 && lot.d > 40) A.courtyardCondo(lot);
          else if (f < 0.46) A.townhouses(lot);
          else lowRise(lot);
          break;
        case 'suburb': {
          const ff = K.frontFaces(lot);
          const onAvenue = ff.some((fc) => ['avenue', 'grand', 'mega'].includes(b.roads[fc]?.type));
          if (onAvenue && f < 0.25) A.shopBlock(lot, 'suburb');
          else if (f < 0.72) A.house(lot);
          else A.townhouses(lot);
          break;
        }
        case 'industrial':
          if (f < 0.4) industrial(lot);
          else if (f < 0.72 && big) A.distribution(lot);
          else if (big) A.factory(lot);
          else industrial(lot);
          break;
        case 'tech':
          if (!novaDone && lot.w > 50 && lot.d > 50) {
            novaDone = true;
            A.podiumTower(lot, { H: 190, shape: 'lens', styleKey: 'tech', crownKind: 'ring', district: 'tech', name: 'NOVATECH HEADQUARTERS', signStyle: { fg: '#e8fbff', glow: '#39d2ff', weight: 800 } });
          } else if (f < 0.72) A.techBuilding(lot);
          else if (f < 0.85 && big) randomTower(lot, 'tech', 70, 150);
          else A.shopBlock(lot, 'tech');
          break;
        case 'northbank': {
          if (f < 0.18 && big) A2.glassSpire(lot);
          else if (f < 0.3 && big) A2.curvedWave(lot);
          else if (f < 0.42 && big) A2.steppedTower(lot);
          else if (f < 0.52 && big) A2.gardenTower(lot);
          else if (f < 0.6 && lot.w > 56 && lot.d > 56) A2.officeCampus(lot);
          else if (f < 0.7 && big) A2.terraceTower(lot);
          else if (f < 0.86 && big) randomTower(lot, 'financial', 110, 240);
          else if (f < 0.94) A.shopBlock(lot, 'financial');
          else commercial(lot);
          break;
        }
        case 'riverside':
          if (f < 0.3 && lot.w > 34 && lot.d > 34) A2.balconyTower(lot);
          else if (f < 0.5 && lot.w > 34 && lot.d > 30) A2.condoSlab(lot);
          else if (f < 0.68 && lot.w > 44 && lot.d > 44) A2.gardenResidences(lot);
          else if (f < 0.8 && lot.w > 24 && lot.d > 24) A.terraced(lot, 'residential');
          else if (f < 0.9) A.townhouses(lot);
          else lowRise(lot);
          break;
        case 'cultural': {
          const kind = CULT[culturalIdx++ % CULT.length];
          const ok = lot.w > 46 && lot.d > 46;
          if (ok) A2[kind](lot);
          else if (f < 0.5) A.shopBlock(lot, 'leisure'); else A.terraced(lot, 'residential');
          break;
        }
        case 'logistics':
          if (f < 0.45 && big) A.distribution(lot);
          else if (f < 0.7 && big) A.factory(lot);
          else industrial(lot);
          break;
        default: break;
      }
    }
  }

  // ---- build chunk meshes ----
  const lod = new ChunkLod();
  const meshes = [];
  for (const [, ch] of chunks) {
    const sg = ch.shell.build();
    if (sg) {
      const m = new THREE.Mesh(sg, facadeMat);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
      meshes.push(m);
      lod.add(m, 'shell');
    }
    const dg = ch.detail.build();
    if (dg) {
      const m = new THREE.Mesh(dg, detMat);
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
      meshes.push(m);
      lod.add(m, 'detail');
    }
    const gg = ch.glass.build();
    if (gg) {
      const m = new THREE.Mesh(gg, glassMat);
      m.renderOrder = 2;
      scene.add(m);
      meshes.push(m);
      lod.add(m, 'detail');
    }
  }

  // ---- lettering (one atlas, a few chunked meshes) ----
  signs.measure();
  for (const q of K.signQueue) {
    const k = `${Math.floor(q.x / SIGN_CHUNK)},${Math.floor(q.z / SIGN_CHUNK)}`;
    if (!signChunks.has(k)) signChunks.set(k, new SignBuilder());
    const w = Math.min(q.maxW, q.h * signs.aspect(q.i));
    const h = Math.min(q.h, w / Math.max(1, signs.aspect(q.i)) * 1.0);
    signChunks.get(k).quad(q.x, q.y, q.z, w, h, q.yaw, signs.uv(q.i), q.glow, q.night);
  }
  const signMat = signMaterial(signs.texture());
  for (const sb of signChunks.values()) {
    const g = sb.build();
    if (!g) continue;
    const m = new THREE.Mesh(g, signMat);
    m.receiveShadow = true;
    scene.add(m);
    lod.add(m, 'sign');
  }
  const screenMat = screenMaterial();
  {
    const g = screens.build();
    if (g) { const m = new THREE.Mesh(g, screenMat); scene.add(m); }
  }

  const props = buildPropInstances(inst, scene, rng);
  // the invasion shaders patch every pool material: route the new ones too
  for (const mat of [glassMat, signMat, screenMat]) props.pools.push({ mesh: { material: mat }, list: null });
  return {
    meshes, storefronts, roofs, billboards, beacons, searchlightRoofs, stark, props, facadeMat, detMat, glassMat, signMat, screenMat,
    stream, lod, flags: K.flags, holos: K.holos, flares: K.flares, smokeStacks: K.smokeStacks, roofTrees: K.roofTrees,
    parkedSpots: K.parkedSpots, parkingLots: K.parkingLots, shopUnits: K.shopUnits, pois: K.poiInfo, named: K.named, lights: K.lights, landmarks: K.landmarks,
    stats: { shops: K.shopCount, walkIn: K.shopUnits.length, shopTypes: K.shopTypes.size, signs: K.signQueue.length, tiles: signs.tiles.length, streamItems: stream.items },
  };
}

// ---------------------------------------------------------------------------
// Instanced rooftop/facade props with distance LOD.
// ---------------------------------------------------------------------------
function mergedGeo(parts) {
  // parts: [{geo, matrix, color}] -> one geometry with vertex colours
  const geos = parts.map(({ geo, m, color }) => {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    g.deleteAttribute('uv');
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set(color, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  });
  let total = 0;
  for (const g of geos) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, o * 3);
    nrm.set(g.attributes.normal.array, o * 3);
    col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
const M4 = (x, y, z, sx = 1, sy = 1, sz = 1, ry = 0, rx = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0)), new THREE.Vector3(sx, sy, sz));

function buildPropInstances(inst, scene) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
  const cone = new THREE.ConeGeometry(0.5, 1, 14);
  const conc = linRGB(0.55, 0.55, 0.53), glass = linRGB(0.25, 0.32, 0.36), rail = linRGB(0.12, 0.12, 0.13);
  const wood = linRGB(0.36, 0.25, 0.16), metal = linRGB(0.5, 0.52, 0.55), dark = linRGB(0.14, 0.15, 0.16);

  const geos = {
    // balcony: slab + glass/railing front + side rails
    balcony: mergedGeo([
      { geo: box, m: M4(0, 0.1, 0, 3.4, 0.2, 1.5), color: conc },
      { geo: box, m: M4(0, 0.65, -0.72, 3.4, 0.9, 0.05), color: glass },
      { geo: box, m: M4(0, 1.12, -0.74, 3.45, 0.06, 0.08), color: rail },
      { geo: box, m: M4(-1.7, 0.65, 0, 0.05, 0.9, 1.5), color: glass },
      { geo: box, m: M4(1.7, 0.65, 0, 0.05, 0.9, 1.5), color: glass },
    ]),
    ac: mergedGeo([
      { geo: box, m: M4(0, 0, 0, 0.9, 0.6, 0.6), color: linRGB(0.78, 0.78, 0.75) },
      { geo: cyl, m: M4(0, 0, -0.31, 0.45, 0.02, 0.45, 0, Math.PI / 2), color: dark },
      { geo: box, m: M4(0, -0.35, 0.1, 1.0, 0.05, 0.8), color: rail },
    ]),
    waterTower: mergedGeo([
      { geo: cyl, m: M4(0, 5.6, 0, 5.2, 4.4, 5.2), color: wood },
      { geo: cone, m: M4(0, 8.6, 0, 5.6, 1.6, 5.6), color: dark },
      ...[0, 1, 2, 3].map((i) => ({ geo: box, m: M4(Math.cos(i * 1.57 + 0.78) * 2, 1.7, Math.sin(i * 1.57 + 0.78) * 2, 0.25, 3.4, 0.25), color: metal })),
      { geo: box, m: M4(0, 3.4, 0, 4.6, 0.25, 4.6), color: metal },
      ...[0, 1, 2].map((i) => ({ geo: cyl, m: M4(0, 4.6 + i * 1.4, 0, 5.28, 0.12, 5.28), color: metal })),
    ]),
    hvac: mergedGeo([
      { geo: box, m: M4(0, 0.5, 0, 1, 1, 1), color: linRGB(0.62, 0.63, 0.62) },
      { geo: cyl, m: M4(-0.22, 1.01, 0, 0.36, 0.03, 0.36), color: dark },
      { geo: cyl, m: M4(0.22, 1.01, 0, 0.36, 0.03, 0.36), color: dark },
      { geo: box, m: M4(0, 0.5, 0.505, 0.9, 0.7, 0.01), color: linRGB(0.4, 0.41, 0.42) },
    ]),
    dish: mergedGeo([
      { geo: box, m: M4(0, 0.6, 0, 0.15, 1.2, 0.15), color: metal },
      { geo: new THREE.SphereGeometry(0.9, 12, 6, 0, Math.PI * 2, 0, 0.9), m: M4(0, 1.5, 0, 1, 0.35, 1, 0, -1.1), color: linRGB(0.85, 0.85, 0.83) },
    ]),
    fireEscape: mergedGeo([
      { geo: box, m: M4(0, 0, 0, 5, 0.08, 1.3), color: rail },
      { geo: box, m: M4(0, 0.5, -0.64, 5, 0.05, 0.05), color: rail },
      { geo: box, m: M4(0, 1.0, -0.64, 5, 0.05, 0.05), color: rail },
      { geo: box, m: M4(-2.5, 0.5, -0.64, 0.05, 1.0, 0.05), color: rail },
      { geo: box, m: M4(2.5, 0.5, -0.64, 0.05, 1.0, 0.05), color: rail },
      { geo: box, m: M4(0, -1.55, 0, 3.6, 0.06, 0.6, 0, 0), color: rail },
    ]),
  };
  // fire escapes: one platform per floor on the facade
  const fire = [];
  for (const fe of inst.fireEscape) {
    const { sub, face } = fe;
    for (let y = fe.y0; y < fe.y1; y += 3.2) {
      let x = sub.cx, z = sub.cz, rot = 0;
      if (face === 'n') { z = sub.z0 - 0.7; rot = 0; }
      if (face === 's') { z = sub.z1 + 0.7; rot = Math.PI; }
      if (face === 'w') { x = sub.x0 - 0.7; rot = Math.PI / 2; }
      if (face === 'e') { x = sub.x1 + 0.7; rot = -Math.PI / 2; }
      fire.push({ x, y, z, rot });
    }
  }
  const lists = {
    balcony: inst.balcony, ac: inst.ac, waterTower: inst.waterTower,
    hvac: inst.hvac, dish: inst.dish, fireEscape: fire,
  };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.25 });
  const pools = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  for (const [name, list] of Object.entries(lists)) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geos[name], mat, list.length);
    // only bulky rooftop props cast shadows; small facade clutter just receives
    mesh.castShadow = name === 'waterTower' || name === 'hvac';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const mats = list.map((e) => {
      q.setFromAxisAngle(up, e.rot || 0);
      s.set(e.sx || 1, e.sy || 1, e.sz || 1);
      return m.compose(p.set(e.x, e.y, e.z), q, s).clone();
    });
    pools.push({ mesh, list, mats });
    scene.add(mesh);
  }
  // LOD: only instances within radius are drawn; refreshed as the camera moves
  let lastPos = new THREE.Vector3(1e9, 0, 0);
  function update(camPos, radius) {
    if (camPos.distanceToSquared(lastPos) < 30 * 30) return;
    lastPos.copy(camPos);
    const r2 = radius * radius;
    for (const pool of pools) {
      if (!pool.list) continue;
      let n = 0;
      for (let i = 0; i < pool.list.length; i++) {
        const e = pool.list[i];
        const dx = e.x - camPos.x, dz = e.z - camPos.z, dy = (e.y - camPos.y) * 0.5;
        // tall rooftop props stay visible further
        const k = name2scale(pool);
        if (dx * dx + dz * dz + dy * dy < r2 * k) pool.mesh.setMatrixAt(n++, pool.mats[i]);
      }
      pool.mesh.count = n;
      pool.mesh.instanceMatrix.needsUpdate = true;
    }
  }
  function name2scale(pool) {
    return pool.mesh.geometry === geos.waterTower || pool.mesh.geometry === geos.hvac ? 1.2 : 0.2;
  }
  return { update, pools, counts: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v.length])) };
}

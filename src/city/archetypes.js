import * as THREE from 'three';
import { rectPts, polyPts, chamferPts, roundRectPts, lensPts, dPts, lin, linRGB } from './geobuf.js';
import { STYLE } from './facade.js';
import { pickShop, buildShopUnit, signStyle, shopVariant, enterableType } from './shops.js';

// ---------------------------------------------------------------------------
// Extended building library. Each archetype has its own massing, roofline
// and facade treatment rather than a recoloured box:
//
//   towers     curved / lens / needle / twin+skybridge / diagrid / ziggurat
//              with roof gardens / slab with fins / deco crown — on retail
//              podiums with real recessed shops
//   named      the skyline's signature towers with lettering and crowns
//   retail     mid-rise shop blocks, department stores, mixed-use
//   housing    terraced apartments, courtyard condos, houses, townhouses
//   industry   distribution centres, factories with stacks
//   tech       campus buildings with LED bands, cantilevers, solar roofs
//
// Everything goes through the shared shell/detail builders so the facade
// shader, the night lights and the Leviathan's crater carving all apply.
// ---------------------------------------------------------------------------
export const NAMED_TOWERS = [
  { name: 'APEX FINANCIAL CENTER', shape: 'needle', h: 285, style: 'glass', crown: 'spire', sign: { fg: '#ffffff', glow: '#9fd8ff', weight: 900 } },
  { name: 'HORIZON PLAZA', shape: 'curved', h: 250, style: 'glass', crown: 'ring', sign: { fg: '#ffe7b0', glow: '#ffb84d', weight: 700 } },
  { name: 'MERIDIAN TOWER', shape: 'diagrid', h: 240, style: 'glass', crown: 'beacon', sign: { fg: '#d6f1ff', glow: '#6fd0ff', weight: 800 } },
  { name: 'ATLAS CORPORATE CENTER', shape: 'slab', h: 205, style: 'ribbon', crown: 'screen', sign: { fg: '#ffffff', glow: '#ff6f6f', weight: 900 } },
  { name: 'STERLING BUSINESS PLAZA', shape: 'twin', h: 215, style: 'deco', crown: 'deco', sign: { fg: '#e9d49a', glow: '#d8a640', weight: 700, font: 'Georgia, serif' } },
];

export function makeArchetypes(K) {
  const { rng, C, DET, fac, PAL, tintOf, colliders } = K;
  const ch = (x, z) => K.chunkOf(x, z);

  // ------------------------------------------------------------ helpers
  const yawOfFace = { n: Math.PI, s: 0, e: Math.PI / 2, w: -Math.PI / 2 };
  function bbox(pts) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
    return { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
  }
  function sign(text, style, x, y, z, h, yaw, { maxW = Infinity, glow = 1.6, night = 0.85 } = {}) {
    const i = K.signs.tile(text, style);
    K.signQueue.push({ i, x, y, z, h, yaw, maxW, glow, night });
  }
  // a face-mounted sign centred on a footprint face
  function faceSign(rect, face, text, style, y, h, opts = {}) {
    const off = 0.45;
    let x = rect.cx, z = rect.cz, maxW = rect.w * 0.82;
    if (face === 'n') z = rect.z0 - off; else if (face === 's') z = rect.z1 + off;
    else if (face === 'e') { x = rect.x1 + off; maxW = rect.d * 0.82; } else { x = rect.x0 - off; maxW = rect.d * 0.82; }
    sign(text, style, x, y, z, h, yawOfFace[face], { maxW, ...opts });
  }
  // the street the lot fronts most prominently
  function mainFace(lot) {
    const f = K.frontFaces(lot);
    if (!f.length) return 's';
    const rank = { mega: 5, grand: 4, avenue: 3, boulevard: 2, street: 1 };
    const R = lot.block?.roads;
    if (!R) return f[0];
    return f.slice().sort((a, b) => (rank[R[b]?.type] || 0) - (rank[R[a]?.type] || 0))[0];
  }

  // ---------------------------------------------------------------------
  // Retail podium: the ground floor is recessed on every street face and
  // filled with real shop units (streamed geometry); the floors above
  // overhang them. Returns the ground-floor height.
  // ---------------------------------------------------------------------
  function shopPodium(rect, faces, district, { SH = 5.2, A = null, outdoor = true, minUnit = 7.5 } = {}) {
    const { S, D } = ch(rect.cx, rect.cz);
    const DEP = 4.6;
    const f = new Set(faces);
    const cx0 = rect.x0 + (f.has('w') ? DEP : 0), cx1 = rect.x1 - (f.has('e') ? DEP : 0);
    const cz0 = rect.z0 + (f.has('n') ? DEP : 0), cz1 = rect.z1 - (f.has('s') ? DEP : 0);
    if (cx1 - cx0 < 4 || cz1 - cz0 < 4) return 0;
    // (material first: fac() draws from the city rng, the order must not change)
    const coreMat = A || fac(STYLE.office, SH, 3, linRGB(0.3, 0.3, 0.3), { litBias: 0 });
    // corner columns + soffits where two shop faces meet
    for (const [fx, fz, x, z] of [['w', 'n', rect.x0, rect.z0], ['e', 'n', rect.x1, rect.z0], ['e', 's', rect.x1, rect.z1], ['w', 's', rect.x0, rect.z1]]) {
      if (!f.has(fx) || !f.has(fz)) continue;
      const sx = x < rect.cx ? 1 : -1, sz = z < rect.cz ? 1 : -1;
      D.add('box', x + sx * 0.5, SH / 2, z + sz * 0.5, 1, SH, 1, C.concrete, DET.matte);
      D.add('box', x + sx * DEP / 2, SH - 0.05, z + sz * DEP / 2, DEP, 0.1, DEP, C.concrete, DET.matte);
    }
    const units = [];
    let prev = null;
    for (const face of faces) {
      const alongX = face === 'n' || face === 's';
      const a0 = alongX ? cx0 : cz0, a1 = alongX ? cx1 : cz1;
      const len = a1 - a0;
      if (len < 6) continue;
      const n = Math.max(1, Math.round(len / (minUnit + rng() * 5)));
      const w = len / n;
      for (let i = 0; i < n; i++) {
        const mid = a0 + (i + 0.5) * w;
        let type = pickShop(district, rng, prev);
        prev = type.key;
        if (type.wide && w < 10 && n > 1) continue;
        const yaw = yawOfFace[face];
        const x = alongX ? mid : face === 'e' ? rect.x1 : rect.x0;
        const z = alongX ? (face === 'n' ? rect.z0 : rect.z1) : mid;
        // local +a runs along the face's tangent (cos yaw, -sin yaw)
        const u = { x, z, yaw, w, h: SH, dep: DEP, type, doorA: (rng() - 0.5) * Math.max(0, w - 4), outdoor, seed: rng(), face, district };
        // banks / repair garages replace a few picks (seeded, no extra rng draws: the city layout stays the same)
        type = u.type = shopVariant(type, u.seed, district, w);
        units.push(u);
      }
    }
    // Walk-in shops: at most one unit per podium gets a real room carved back
    // into the core (glass front, a door that opens, full interior).
    const coreD = (face) => (face === 'n' || face === 's' ? cz1 - cz0 : cx1 - cx0);
    let nEnter = 0;
    for (const u of units) {
      if (nEnter >= 1 || !enterableType(u.type) || u.w < 7 || u.h < 4.3) continue;
      if (((u.seed * 7919) % 1) > ENTER_CHANCE) continue;
      const extra = Math.min(7, coreD(u.face) - 4.5);
      if (extra < 3) continue;
      u.dep = DEP + extra;
      u.enter = true;
      u.doorW = 2.4;
      u.doorA = Math.max(-u.w / 2 + 2, Math.min(u.w / 2 - 2, u.doorA));
      nEnter++;
    }
    // core massing minus the carved rooms
    const coreRect = { x0: cx0, x1: cx1, z0: cz0, z1: cz1 };
    const holes = units.filter((u) => u.enter).map((u) => unitRect(u, 0.5, -u.dep, -DEP + 0.01));
    for (const r of subtractRects(coreRect, holes)) S.prism(rectPts((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, r.x1 - r.x0, r.z1 - r.z0), 0, SH, coreMat, { roof: false });
    // solids: the whole podium footprint (shop fronts are glass, never walk-through) minus each
    // walk-in room and its doorway; the door itself is a separate collider the runtime toggles
    const solidHoles = [];
    for (const u of units) {
      if (!u.enter) continue;
      solidHoles.push(unitRect(u, 0.5, -u.dep, -0.22));
      solidHoles.push(unitRect(u, 0, -0.23, 0.02, u.doorA - u.doorW / 2, u.doorA + u.doorW / 2));
    }
    for (const r of subtractRects({ x0: rect.x0, x1: rect.x1, z0: rect.z0, z1: rect.z1 }, solidHoles)) {
      colliders.addBox((r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2, r.x1 - r.x0, SH, r.z1 - r.z0, 'building');
    }
    for (const u of units) {
      const { type, x, z, yaw, w } = u;
      u.rng = mulberry(Math.floor(u.seed * 1e9));
      if (u.enter) {
        const ceil = SH - 1.15 - 0.1, top = Math.min(ceil, 2.86);
        u.ceilY = ceil; u.doorTop = top;
        const room = unitRect(u, 0.5, -u.dep, -0.22);
        colliders.addBox((room.x0 + room.x1) / 2, ceil, (room.z0 + room.z1) / 2, room.x1 - room.x0, SH - ceil, room.z1 - room.z0, 'building');
        const dr = unitRect(u, 0, -0.23, 0.02, u.doorA - u.doorW / 2, u.doorA + u.doorW / 2);
        colliders.addBox((dr.x0 + dr.x1) / 2, top, (dr.z0 + dr.z1) / 2, dr.x1 - dr.x0, SH - top, dr.z1 - dr.z0, 'building');
        u.door = colliders.addBox((dr.x0 + dr.x1) / 2, 0, (dr.z0 + dr.z1) / 2, dr.x1 - dr.x0, top, dr.z1 - dr.z0, 'door');
        u.id = K.shopUnits.length;
        K.shopUnits.push(u);
      }
      K.stream.add(x, z, (B) => { u.rng = mulberry(Math.floor(u.seed * 1e9)); buildShopUnit(B, u); });
      // lettering on the fascia
      const nx = Math.sin(yaw), nz = Math.cos(yaw);
      const txt = type.name;
      sign(txt, signStyle(type), x + nx * 0.31, SH - 1.15 / 2, z + nz * 0.31, 0.82, yaw, { maxW: w * 0.86, glow: type.signGlow, night: 0.8 });
      if (type.blade) {
        const tx = Math.cos(yaw), tz = -Math.sin(yaw);
        const bxp = x + tx * (w / 2 - 0.6) + nx * 1.2, bzp = z + tz * (w / 2 - 0.6) + nz * 1.2;
        sign(txt, { ...signStyle(type), bg: '#1a1a1a' }, bxp, SH + 2.6, bzp, 1.0, yaw + Math.PI / 2, { maxW: 4.5, glow: 2.4 });
        D.add('box', bxp, SH + 2.6, bzp, 0.15, 1.3, 4.6, linRGB(0.1, 0.1, 0.1), DET.metal, yaw + Math.PI / 2);
      }
      const alongX = u.face === 'n' || u.face === 's';
      const mid = alongX ? x : z;
      K.storefronts.push(alongX ? [mid - w / 2, z + nz * 3, mid + w / 2, z + nz * 3] : [x + nx * 3, mid - w / 2, x + nx * 3, mid + w / 2]);
      K.shopCount++;
      K.shopTypes.add(type.key);
    }
    return SH;
  }

  // retail podium for a lot rectangle (convenience)
  function podiumFor(lot, district, rect, opts) {
    const faces = K.frontFaces(lot);
    if (!faces.length) return 0;
    return shopPodium(rect, faces, district, opts);
  }

  // ---------------------------------------------------------------------
  // Towers
  // ---------------------------------------------------------------------
  function crown(D, kind, tx, tz, topY, tw, td, col) {
    if (kind === 'spire') {
      D.add('cone12', tx, topY + 22, tz, Math.min(tw, td) * 0.35, 44, Math.min(tw, td) * 0.35, C.metal, DET.metal);
      K.antenna(D, tx, topY + 44, tz, 26);
      for (let i = 0; i < 3; i++) D.add('cyl20', tx, topY + 4 + i * 6, tz, Math.min(tw, td) * (0.7 - i * 0.12), 0.6, Math.min(tw, td) * (0.7 - i * 0.12), linRGB(0.7, 0.85, 1), [2.8, 0, 0.3, 1]);
    } else if (kind === 'ring') {
      D.add('torus', tx, topY + 6, tz, Math.min(tw, td) * 0.9, Math.min(tw, td) * 0.9, 18, linRGB(1, 0.75, 0.4), [3, 0.2, 0.3, 1], 0, Math.PI / 2);
      D.add('cyl20', tx, topY + 2, tz, Math.min(tw, td) * 0.6, 4, Math.min(tw, td) * 0.6, C.metal, DET.metal);
      K.antenna(D, tx, topY + 4, tz, 18);
    } else if (kind === 'beacon') {
      D.add('cyl12', tx, topY + 5, tz, 6, 10, 6, C.glassDark, [0.4, 0.8, 0.1, 0]);
      D.add('sphere', tx, topY + 11, tz, 4, 4, 4, linRGB(0.5, 0.85, 1), [4, 0, 0.3, 1]);
      K.antenna(D, tx, topY + 12, tz, 20);
    } else if (kind === 'deco') {
      let w = tw, d = td, y = topY;
      for (let i = 0; i < 4; i++) {
        w *= 0.72; d *= 0.72;
        const h = 6 - i;
        D.add('box', tx, y + h / 2, tz, w, h, d, col || C.concrete, DET.matte);
        for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) D.add('box', tx + sx * w / 2, y + h, tz + sz * d / 2, 0.8, 0.8, 0.8, linRGB(1, 0.85, 0.55), [3, 0, 0.4, 1]);
        y += h;
      }
      D.add('cone4', tx, y + 9, tz, w * 0.6, 18, d * 0.6, linRGB(0.75, 0.62, 0.35), DET.metal);
      K.antenna(D, tx, y + 18, tz, 10);
    } else if (kind === 'screen') {
      // LED crown: four big screens
      K.screens.quad(tx, topY + 9, tz + td / 2 + 0.3, tw * 0.9, 14, 0);
      K.screens.quad(tx, topY + 9, tz - td / 2 - 0.3, tw * 0.9, 14, Math.PI);
      D.add('box', tx, topY + 9, tz, tw * 0.9, 16, td * 0.95, linRGB(0.08, 0.08, 0.09), DET.metal);
      K.antenna(D, tx + tw * 0.3, topY + 17, tz, 14);
    } else {
      K.roofGear(D, tx, tz, tw, td, topY, 3, true);
    }
  }

  // a tower of a given shape on a footprint (cx,cz,w,d) from y0 to H
  function towerShape(shape, cx, cz, w, d, y0, H, A, styleKey) {
    const { S, D } = ch(cx, cz);
    let topPts, topY = H, tw = w, td = d;
    if (shape === 'curved') {
      // rounded slab that steps in twice
      const r = Math.min(w, d) * 0.45;
      const h1 = y0 + (H - y0) * 0.62, h2 = y0 + (H - y0) * 0.86;
      const p0 = roundRectPts(cx, cz, w, d, r, 5), p1 = roundRectPts(cx, cz, w * 0.86, d * 0.86, r * 0.86, 5), p2 = roundRectPts(cx, cz, w * 0.7, d * 0.7, r * 0.7, 5);
      S.prism(p0, y0, h1, A); S.prism(p1, h1, h2, A); S.prism(p2, h2, H, A);
      colliders.addBox(cx, y0, cz, w * 0.92, h1 - y0, d * 0.92, 'building');
      colliders.addBox(cx, h1, cz, w * 0.8, h2 - h1, d * 0.8, 'building');
      colliders.addBox(cx, h2, cz, w * 0.65, H - h2, d * 0.65, 'building');
      K.ledge(D, p0, h1, 0.3, 0.5, C.metal); K.ledge(D, p1, h2, 0.3, 0.5, C.metal);
      topPts = p2; tw = w * 0.7; td = d * 0.7;
    } else if (shape === 'lens') {
      const p = lensPts(cx, cz, w, d * 0.95, 12, rng() < 0.5 ? 0 : Math.PI / 2);
      S.prism(p, y0, H, A);
      const bb = bbox(p);
      colliders.addBox(cx, y0, cz, bb.w * 0.7, H - y0, bb.d * 0.7, 'building');
      topPts = p; tw = bb.w * 0.6; td = bb.d * 0.6;
    } else if (shape === 'needle') {
      const slices = 8;
      for (let i = 0; i < slices; i++) {
        const k = 1 - (i / slices) * 0.5;
        const a = y0 + ((H - y0) * i) / slices, b = y0 + ((H - y0) * (i + 1)) / slices;
        const p = chamferPts(cx, cz, w * 0.8 * k, d * 0.8 * k, Math.min(w, d) * 0.8 * k * 0.2, Math.PI / 4 * (i % 2 ? 0.08 : 0));
        S.prism(p, a, b, A);
        colliders.addBox(cx, a, cz, w * 0.72 * k, b - a, d * 0.72 * k, 'building');
        if (i % 2 === 1) K.ledge(D, p, b, 0.2, 0.4, C.metal);
        topPts = p; tw = w * 0.8 * k; td = d * 0.8 * k;
      }
    } else if (shape === 'twin') {
      const along = w >= d;
      const tw2 = along ? w * 0.4 : w * 0.85, td2 = along ? d * 0.85 : d * 0.4;
      const off = along ? [w * 0.28, 0] : [0, d * 0.28];
      const Hb = H * (0.88 + rng() * 0.06);
      for (const s of [-1, 1]) {
        const tcx = cx + s * off[0], tcz = cz + s * off[1];
        const hh = s > 0 ? H : Hb;
        const p = chamferPts(tcx, tcz, tw2, td2, Math.min(tw2, td2) * 0.15);
        S.prism(p, y0, hh, A);
        colliders.addBox(tcx, y0, tcz, tw2 * 0.92, hh - y0, td2 * 0.92, 'building');
        K.parapet(D, p, hh, 1.1, C.concrete);
        crown(D, styleKey === 'deco' ? 'deco' : 'gear', tcx, tcz, hh, tw2, td2, C.concrete);
      }
      // skybridges
      for (const yb of [y0 + (H - y0) * 0.45, y0 + (H - y0) * 0.72]) {
        const L = along ? w * 0.16 + 2 : d * 0.16 + 2;
        D.add('box', cx, yb, cz, along ? L : 8, 6, along ? 8 : L, C.glassDark, [0.6, 0.85, 0.1, 0]);
        D.add('box', cx, yb - 3.3, cz, along ? L : 8.6, 0.6, along ? 8.6 : L, C.metal, DET.metal);
        colliders.addBox(cx, yb - 3.6, cz, along ? L : 8.6, 7, along ? 8.6 : L, 'building');
      }
      return { topPts: null, topY: H, tw: tw2, td: td2, tx: cx + off[0], tz: cz + off[1], done: true };
    } else if (shape === 'diagrid') {
      const r = Math.min(w, d) * 0.48;
      const n = 16;
      const p = polyPts(cx, cz, r, n, 0);
      S.prism(p, y0, H, A);
      colliders.addBox(cx, y0, cz, r * 1.5, H - y0, r * 1.5, 'building');
      // diagonal steel lattice wrapping the drum
      const ring = (y, a) => [cx + Math.cos(a) * (r + 0.7), y, cz + Math.sin(a) * (r + 0.7)];
      const step = 16;
      for (let y = y0 + 6; y + step <= H; y += step) {
        for (let i = 0; i < 8; i++) {
          const a0 = (i / 8) * Math.PI * 2, a1 = ((i + 1) / 8) * Math.PI * 2, am = (a0 + a1) / 2;
          const odd = Math.floor((y - y0) / step) % 2;
          D.beam(ring(y, odd ? am : a0), ring(y + step, odd ? a1 : am), 0.7, C.dark, DET.metal);
          D.beam(ring(y, odd ? am : a1), ring(y + step, odd ? a0 : am), 0.7, C.dark, DET.metal);
        }
        D.add('ring', cx, y, cz, (r + 0.7) * 2, (r + 0.7) * 2, 6, C.dark, DET.metal, 0, Math.PI / 2);
      }
      topPts = p; tw = td = r * 1.4;
    } else if (shape === 'ziggurat') {
      // stepped terraces with planted roof gardens
      const tiers = 4 + Math.floor(rng() * 3);
      let tw2 = w, td2 = d, y = y0;
      const th = (H - y0) / tiers;
      for (let t = 0; t < tiers; t++) {
        const p = rectPts(cx, cz, tw2, td2);
        S.prism(p, y, y + th, A);
        colliders.addBox(cx, y, cz, tw2, th, td2, 'building');
        const nw = tw2 * 0.82, nd = td2 * 0.82;
        if (t < tiers - 1) {
          // garden ring: grass beds + planters + glass balustrade
          D.add('box', cx, y + th + 0.25, cz - (td2 + nd) / 4, tw2 - 1, 0.5, (td2 - nd) / 2 - 1, linRGB(0.1, 0.2, 0.06), [0, 0, 0.95, 0]);
          D.add('box', cx, y + th + 0.25, cz + (td2 + nd) / 4, tw2 - 1, 0.5, (td2 - nd) / 2 - 1, linRGB(0.1, 0.2, 0.06), [0, 0, 0.95, 0]);
          for (let k = 0; k < Math.floor(tw2 / 8); k++) {
            const x = cx - tw2 / 2 + 4 + k * 8;
            K.roofTrees.push({ x, y: y + th + 0.5, z: cz - (td2 + nd) / 4, scale: 0.55 + rng() * 0.25, rot: rng() * 6 });
            K.roofTrees.push({ x, y: y + th + 0.5, z: cz + (td2 + nd) / 4, scale: 0.55 + rng() * 0.25, rot: rng() * 6 });
          }
          K.parapet(D, p, y + th, 1.0, C.glassDark);
        }
        y += th;
        topPts = p; tw = tw2; td = td2;
        tw2 = nw; td2 = nd;
      }
      topY = y;
    } else if (shape === 'slab') {
      const along = w >= d;
      const sw = along ? w * 0.95 : w * 0.5, sd = along ? d * 0.5 : d * 0.95;
      const p = rectPts(cx, cz, sw, sd);
      S.prism(p, y0, H, A);
      colliders.addBox(cx, y0, cz, sw, H - y0, sd, 'building');
      // vertical fins on the long faces
      const n = Math.floor((along ? sw : sd) / 3);
      for (let i = 0; i <= n; i++) {
        const t = -0.5 + i / n;
        for (const s of [-1, 1]) {
          const x = along ? cx + t * sw : cx + s * (sw / 2 + 0.6), z = along ? cz + s * (sd / 2 + 0.6) : cz + t * sd;
          D.add('box', x, (y0 + H) / 2, z, along ? 0.35 : 1.2, H - y0, along ? 1.2 : 0.35, C.metal, DET.metal);
        }
      }
      topPts = p; tw = sw; td = sd;
    } else {
      // plain chamfered prism with a setback
      const c = Math.min(w, d) * 0.18;
      const h1 = y0 + (H - y0) * 0.78;
      const p0 = chamferPts(cx, cz, w, d, c), p1 = chamferPts(cx, cz, w * 0.78, d * 0.78, c * 0.78);
      S.prism(p0, y0, h1, A); S.prism(p1, h1, H, A);
      colliders.addBox(cx, y0, cz, w * 0.92, h1 - y0, d * 0.92, 'building');
      colliders.addBox(cx, h1, cz, w * 0.72, H - h1, d * 0.72, 'building');
      K.ledge(D, p0, h1, 0.3, 0.5, C.metal);
      topPts = p1; tw = w * 0.78; td = d * 0.78;
    }
    const tb = topPts ? bbox(topPts) : { cx, cz };
    return { topPts, topY, tw, td, tx: tb.cx, tz: tb.cz };
  }

  const STY = {
    glass: () => ({ style: STYLE.glass, pal: PAL.glass, floorH: 3.9, bay: 1.55 }),
    deco: () => ({ style: STYLE.deco, pal: PAL.deco, floorH: 3.8, bay: 2.6 }),
    office: () => ({ style: STYLE.office, pal: PAL.office, floorH: 3.8, bay: 3.0 }),
    ribbon: () => ({ style: STYLE.ribbon, pal: PAL.ribbon, floorH: 4.0, bay: 4.0 }),
    tech: () => ({ style: STYLE.tech, pal: PAL.tech, floorH: 4.2, bay: 3.2 }),
    classic: () => ({ style: STYLE.classic, pal: PAL.classic, floorH: 3.9, bay: 3.2 }),
  };

  // podium (shops) + tower of a varied shape
  function podiumTower(lot, { H, shape, styleKey, crownKind, district = 'financial', name = null, signStyle: ss = null }) {
    const { S, D } = ch(lot.cx, lot.cz);
    const st = STY[styleKey]();
    const tint = tintOf(rng, st.pal);
    const rect = { x0: lot.x0 + 0.5, x1: lot.x1 - 0.5, z0: lot.z0 + 0.5, z1: lot.z1 - 0.5 };
    rect.cx = (rect.x0 + rect.x1) / 2; rect.cz = (rect.z0 + rect.z1) / 2; rect.w = rect.x1 - rect.x0; rect.d = rect.z1 - rect.z0;
    const SH = 5.4;
    const podH = SH + st.floorH * (1 + Math.floor(rng() * 3));
    const Ap = fac(st.style === STYLE.glass ? STYLE.ribbon : st.style, st.floorH, st.bay, tintOf(rng, st.pal), { baseY: SH, shopH: 0, litBias: 0.1 });
    const sh = podiumFor(lot, district, rect, { SH });
    const base = sh || 0;
    const pp = rectPts(rect.cx, rect.cz, rect.w, rect.d);
    S.prism(pp, base, podH, sh ? Ap : fac(STYLE.office, 3.8, 3, tint, { shopH: 5.4, litBias: 0.1 }));
    colliders.addBox(rect.cx, base, rect.cz, rect.w, podH - base, rect.d, 'building');
    K.ledge(D, pp, podH, 0.4, 0.6, C.concrete);
    if (!sh) K.shopStrips(lot);
    // podium roof terrace: planters + a few trees
    const w = Math.min(rect.w - 8, 62), d = Math.min(rect.d - 8, 62);
    const A = fac(st.style, st.floorH, st.bay, tint, { baseY: podH, litBias: 0.08 });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.6;
      const x = rect.cx + Math.cos(a) * (rect.w / 2 - 2.5), z = rect.cz + Math.sin(a) * (rect.d / 2 - 2.5);
      D.add('box', x, podH + 0.45, z, 2.2, 0.9, 2.2, C.concrete, DET.matte);
      K.roofTrees.push({ x, y: podH + 0.9, z, scale: 0.5 + rng() * 0.2, rot: rng() * 6 });
    }
    const T = towerShape(shape, rect.cx, rect.cz, w, d, podH, H, A, styleKey);
    if (!T.done && T.topPts) K.parapet(D, T.topPts, T.topY, 1.2, st.style === STYLE.glass ? C.metal : C.concrete);
    if (!T.done) crown(D, crownKind, T.tx, T.tz, T.topY, T.tw, T.td, tint);
    if (crownKind === 'helipad' || (!T.done && crownKind === 'gear' && T.tw > 26 && rng() < 0.4)) {
      K.helipad(D, T.tx, T.tz, T.topY, Math.min(T.tw, T.td) * 0.7);
      K.roofs.push({ x: T.tx, y: T.topY, z: T.tz, helipad: true });
    } else K.roofs.push({ x: T.tx, y: T.topY, z: T.tz });
    if (H > 220) K.searchlightRoofs.push(new THREE.Vector3(T.tx, T.topY + 2, T.tz));
    if (name) {
      // lettering high on the two main faces + entrance canopy sign
      const face = mainFace(lot);
      const tr = { cx: rect.cx, cz: rect.cz, x0: rect.cx - w / 2, x1: rect.cx + w / 2, z0: rect.cz - d / 2, z1: rect.cz + d / 2, w, d };
      const opp = { n: 's', s: 'n', e: 'w', w: 'e' }[face];
      const yS = T.topY - 10;
      faceSign(tr, face, name, ss, yS, Math.min(9, w * 0.11), { glow: 2.2, night: 0.9 });
      faceSign(tr, opp, name, ss, yS, Math.min(9, w * 0.11), { glow: 2.2, night: 0.9 });
      faceSign(rect, face, name, { ...ss, bg: null }, podH - 2.2, 2.2, { glow: 1.6, night: 0.8 });
      // giant screen on the podium face
      const sw = Math.min(rect.w, rect.d) * 0.55;
      if (face === 'n' || face === 's') K.screens.quad(rect.cx + rect.w * 0.2, SH + (podH - SH) / 2, face === 'n' ? rect.z0 - 0.35 : rect.z1 + 0.35, sw, Math.min(podH - SH - 1, sw * 0.56), face === 'n' ? Math.PI : 0);
      else K.screens.quad(face === 'w' ? rect.x0 - 0.35 : rect.x1 + 0.35, SH + (podH - SH) / 2, rect.cz + rect.d * 0.2, sw, Math.min(podH - SH - 1, sw * 0.56), face === 'w' ? -Math.PI / 2 : Math.PI / 2);
      K.named.push({ name, x: rect.cx, z: rect.cz, h: T.topY });
    }
    return T;
  }

  // ---------------------------------------------------------------------
  // Retail and mixed use
  // ---------------------------------------------------------------------
  function shopBlock(lot, district) {
    const { S, D } = ch(lot.cx, lot.cz);
    const floors = 2 + Math.floor(rng() * (district === 'commercial' ? 6 : 4));
    const fr = rng();
    const styleKey = fr < 0.25 ? 'office' : fr < 0.45 ? 'classic' : fr < 0.62 ? 'ribbon' : fr < 0.8 ? 'brick' : 'modern';
    const st = styleKey === 'brick' ? { style: STYLE.brick, pal: PAL.brick, floorH: 3.4, bay: 3.0 }
      : styleKey === 'modern' ? { style: STYLE.modern, pal: PAL.modern, floorH: 3.3, bay: 3.5 } : STY[styleKey]();
    const SH = 5.0;
    const H = SH + floors * st.floorH;
    const rect = { x0: lot.x0 + 0.5, x1: lot.x1 - 0.5, z0: lot.z0 + 0.5, z1: lot.z1 - 0.5 };
    rect.cx = (rect.x0 + rect.x1) / 2; rect.cz = (rect.z0 + rect.z1) / 2; rect.w = rect.x1 - rect.x0; rect.d = rect.z1 - rect.z0;
    const sh = podiumFor(lot, district, rect, { SH });
    const A = fac(st.style, st.floorH, st.bay, tintOf(rng, st.pal), { baseY: sh, shopH: sh ? 0 : 4.8, litBias: 0.12 });
    const p = rectPts(rect.cx, rect.cz, rect.w, rect.d);
    S.prism(p, sh, H, A);
    colliders.addBox(rect.cx, sh, rect.cz, rect.w, H - sh, rect.d, 'building');
    if (!sh) K.shopStrips(lot);
    K.ledge(D, p, sh + 0.2, 0.25, 0.35, C.dark);
    K.ledge(D, p, H - 0.3, styleKey === 'classic' || styleKey === 'brick' ? 0.8 : 0.3, 0.7, styleKey === 'brick' ? tintOf(rng, PAL.deco) : C.concrete);
    K.parapet(D, p, H, 1.0);
    K.roofGear(D, rect.cx, rect.cz, rect.w, rect.d, H, 1 + Math.floor(rng() * 3));
    if (styleKey === 'brick' && rng() < 0.4) K.inst.waterTower.push({ x: rect.cx, y: H, z: rect.cz });
    // rooftop sign / billboard / facade screen for flavour
    const r2 = rng();
    if (r2 < 0.22) {
      const bw = Math.min(rect.w * 0.8, 20), bh = bw * 0.45, rot = Math.floor(rng() * 4) * (Math.PI / 2);
      for (const s of [-1, 1]) D.add('box', rect.cx + Math.cos(rot) * s * bw * 0.35, H + 2, rect.cz + Math.sin(rot) * s * bw * 0.35, 0.4, 4, 0.4, C.dark, DET.metal);
      K.billboards.push({ x: rect.cx, y: H + 4 + bh / 2, z: rect.cz, w: bw, h: bh, rot });
    } else if (r2 < 0.36 && H > 16) {
      const f = mainFace(lot);
      const sw = Math.min(14, (f === 'n' || f === 's' ? rect.w : rect.d) * 0.5);
      const y = sh + (H - sh) * 0.55;
      const pos = f === 'n' ? [rect.cx, rect.z0 - 0.3, Math.PI] : f === 's' ? [rect.cx, rect.z1 + 0.3, 0] : f === 'e' ? [rect.x1 + 0.3, rect.cz, Math.PI / 2] : [rect.x0 - 0.3, rect.cz, -Math.PI / 2];
      K.screens.quad(pos[0], y, pos[1], sw, Math.min(sw * 0.56, (H - sh) * 0.6), pos[2]);
      D.add('box', pos[0] - Math.sin(pos[2]) * 0.2, y, pos[1] - Math.cos(pos[2]) * 0.2, sw + 0.6, Math.min(sw * 0.56, (H - sh) * 0.6) + 0.6, 0.3, C.dark, DET.metal, pos[2]);
    } else if (r2 < 0.5) K.blade(D, lot);
  }

  function departmentStore(lot, district) {
    const { S, D } = ch(lot.cx, lot.cz);
    const H = 22 + rng() * 10;
    const rect = { x0: lot.x0 + 0.5, x1: lot.x1 - 0.5, z0: lot.z0 + 0.5, z1: lot.z1 - 0.5 };
    rect.cx = (rect.x0 + rect.x1) / 2; rect.cz = (rect.z0 + rect.z1) / 2; rect.w = rect.x1 - rect.x0; rect.d = rect.z1 - rect.z0;
    const SH = 6.0;
    const sh = podiumFor(lot, district, rect, { SH, minUnit: 13 });
    const tint = tintOf(rng, PAL.classic);
    const A = fac(STYLE.classic, 4.5, 4.5, tint, { baseY: sh, litBias: 0.4 });
    const p = rectPts(rect.cx, rect.cz, rect.w, rect.d);
    S.prism(p, sh, H, A);
    colliders.addBox(rect.cx, sh, rect.cz, rect.w, H - sh, rect.d, 'building');
    K.ledge(D, p, H - 0.4, 1.1, 1.2, C.concrete);
    K.ledge(D, p, sh + 0.3, 0.5, 0.6, C.concrete);
    K.parapet(D, p, H, 1.4, C.concrete);
    // flags over the entrance
    const f = mainFace(lot);
    const names = ['HALVORSEN & CO.', 'MARLOWE & FINCH', 'THE EMPORIUM'];
    const nm = names[Math.floor(rng() * names.length)];
    faceSign(rect, f, nm, { fg: '#e8cf8a', glow: '#c8a040', weight: 700, font: 'Georgia, serif' }, H - 4, 3.2, { glow: 2.0 });
    K.flags.push(...flagRow(rect, f, sh + 3, 4));
    K.roofGear(D, rect.cx, rect.cz, rect.w, rect.d, H, 4, true);
  }

  function flagRow(rect, f, y, n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n - 0.5;
      if (f === 'n') out.push({ x: rect.cx + t * rect.w * 0.6, y, z: rect.z0 - 0.4, rot: Math.PI });
      else if (f === 's') out.push({ x: rect.cx + t * rect.w * 0.6, y, z: rect.z1 + 0.4, rot: 0 });
      else if (f === 'e') out.push({ x: rect.x1 + 0.4, y, z: rect.cz + t * rect.d * 0.6, rot: Math.PI / 2 });
      else out.push({ x: rect.x0 - 0.4, y, z: rect.cz + t * rect.d * 0.6, rot: -Math.PI / 2 });
    }
    return out;
  }

  // ---------------------------------------------------------------------
  // Housing
  // ---------------------------------------------------------------------
  function terraced(lot, district) {
    // stepped-back apartment block: each upper floor recedes on the street side
    const { S, D } = ch(lot.cx, lot.cz);
    const f = mainFace(lot);
    const floors = 5 + Math.floor(rng() * 5);
    const fh = 3.1;
    const st = rng() < 0.5 ? STYLE.modern : STYLE.classic;
    const tint = tintOf(rng, st === STYLE.modern ? PAL.modern : PAL.classic);
    let rect = { x0: lot.x0 + 0.5, x1: lot.x1 - 0.5, z0: lot.z0 + 0.5, z1: lot.z1 - 0.5 };
    const sh = district === 'residential' && rng() < 0.6 ? podiumFor(lot, district, { ...rect, cx: (rect.x0 + rect.x1) / 2, cz: (rect.z0 + rect.z1) / 2, w: rect.x1 - rect.x0, d: rect.z1 - rect.z0 }, { SH: 4.8 }) : 0;
    let y = sh;
    const groups = 3;
    const per = Math.ceil(floors / groups);
    for (let g = 0; g < groups; g++) {
      const cx = (rect.x0 + rect.x1) / 2, cz = (rect.z0 + rect.z1) / 2, w = rect.x1 - rect.x0, d = rect.z1 - rect.z0;
      if (w < 8 || d < 8) break;
      const h = per * fh;
      const A = fac(st, fh, 3.4, tint, { baseY: sh, shopH: sh || g ? 0 : 4.5, litBias: 0.15 });
      const p = rectPts(cx, cz, w, d);
      S.prism(p, y, y + h, A);
      colliders.addBox(cx, y, cz, w, h, d, 'building');
      y += h;
      // terrace: planter edge + glass rail on the receding side
      const step = 3.2;
      const nr = { ...rect };
      if (f === 'n') nr.z0 += step; else if (f === 's') nr.z1 -= step; else if (f === 'e') nr.x1 -= step; else nr.x0 += step;
      if (g < groups - 1) {
        const tx = f === 'e' ? rect.x1 - step / 2 : f === 'w' ? rect.x0 + step / 2 : cx;
        const tz = f === 'n' ? rect.z0 + step / 2 : f === 's' ? rect.z1 - step / 2 : cz;
        const alongX = f === 'n' || f === 's';
        D.add('box', tx, y + 0.35, tz, alongX ? w - 1 : 0.9, 0.7, alongX ? 0.9 : d - 1, linRGB(0.12, 0.22, 0.07), [0, 0, 0.95, 0]);
        for (let k = 0; k < Math.floor((alongX ? w : d) / 6); k++) {
          const t = -0.5 + (k + 0.5) / Math.floor((alongX ? w : d) / 6);
          K.roofTrees.push({ x: alongX ? cx + t * w : tx, y: y + 0.7, z: alongX ? tz : cz + t * d, scale: 0.35, rot: rng() * 6 });
        }
      }
      rect = nr;
    }
    const cx = (rect.x0 + rect.x1) / 2, cz = (rect.z0 + rect.z1) / 2;
    K.parapet(D, rectPts(cx, cz, rect.x1 - rect.x0 + 3.2, rect.z1 - rect.z0 + 3.2), y, 1.0);
    K.roofGear(D, cx, cz, rect.x1 - rect.x0, rect.z1 - rect.z0, y, 2);
    if (!sh) K.shopStrips(lot);
  }

  function courtyardCondo(lot) {
    // U-shaped block around a garden courtyard
    const { S, D } = ch(lot.cx, lot.cz);
    const H = 15 + Math.floor(rng() * 5) * 3.1;
    const st = rng() < 0.5 ? STYLE.brick : STYLE.modern;
    const A = fac(st, 3.1, 3.2, tintOf(rng, st === STYLE.brick ? PAL.brick : PAL.modern), { litBias: 0.15 });
    const x0 = lot.x0 + 0.5, x1 = lot.x1 - 0.5, z0 = lot.z0 + 0.5, z1 = lot.z1 - 0.5;
    const t = Math.min(14, (x1 - x0) * 0.3, (z1 - z0) * 0.3);
    const wings = [
      [x0, z0, x1, z0 + t], [x0, z0 + t, x0 + t, z1], [x1 - t, z0 + t, x1, z1],
    ];
    if (rng() < 0.5) wings.push([x0 + t, z1 - t * 0.8, x1 - t, z1]);
    for (const [a, b, c, d] of wings) {
      const p = rectPts((a + c) / 2, (b + d) / 2, c - a, d - b);
      S.prism(p, 0, H, A);
      colliders.addBox((a + c) / 2, 0, (b + d) / 2, c - a, H, d - b, 'building');
      K.parapet(D, p, H, 1.0);
    }
    // courtyard garden
    const gx = (x0 + x1) / 2, gz = (z0 + t + z1) / 2;
    D.add('box', gx, 0.3, gz, x1 - x0 - 2 * t - 2, 0.3, z1 - z0 - t - 2, linRGB(0.1, 0.2, 0.06), [0, 0, 0.95, 0]);
    for (let k = 0; k < 4; k++) K.roofTrees.push({ x: gx + (rng() - 0.5) * (x1 - x0 - 2 * t - 6), y: 0.45, z: gz + (rng() - 0.5) * (z1 - z0 - t - 6), scale: 0.8 + rng() * 0.3, rot: rng() * 6 });
    const bal = { ...lot, x0: x0, x1: x1, z0: z0, z1: z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
    K.balconies(bal, 3.2, H, 3.1, K.frontFaces(lot).slice(0, 1), st === STYLE.modern ? 0 : 1);
  }

  // detached houses and townhouses (suburbs)
  function house(lot) {
    const { S, D } = ch(lot.cx, lot.cz);
    const f = mainFace(lot);
    const alongX = f === 'n' || f === 's';
    const lw = alongX ? lot.w : lot.d, ld = alongX ? lot.d : lot.w;
    // house footprint: set back from the street, garden in front
    const hw = Math.min(lw - 5, 9 + rng() * 5), hd = Math.min(ld - 8, 8 + rng() * 4);
    if (hw < 6 || hd < 6) return;
    const back = 4 + rng() * 2;
    const sx = alongX ? 1 : 0, sz = alongX ? 0 : 1;
    // centre: offset from the street face by back + hd/2
    let cx = lot.cx, cz = lot.cz;
    const off = ld / 2 - back - hd / 2;
    if (f === 'n') cz = lot.cz - off; else if (f === 's') cz = lot.cz + off; else if (f === 'e') cx = lot.cx + off; else cx = lot.cx - off;
    const floors = rng() < 0.55 ? 2 : 1;
    const H = floors * 3.0;
    const palette = [0xe8e0d0, 0xc9d6dc, 0xd8c8a8, 0xb8c4b0, 0xe0d0c8, 0xa8b8c8, 0xf0ece4, 0xc4a888];
    const tint = lin(palette[Math.floor(rng() * palette.length)]);
    const A = fac(rng() < 0.6 ? STYLE.siding : STYLE.brick, 3.0, 3.6, rng() < 0.6 ? tint : tintOf(rng, PAL.brick), { litBias: 0.2 });
    const W = alongX ? hw : hd, Dd = alongX ? hd : hw;
    const p = rectPts(cx, cz, W, Dd);
    S.prism(p, 0.15, H, A);
    colliders.addBox(cx, 0, cz, W, H, Dd, 'building');
    // pitched roof (gable along the long axis) or hip roof
    const roofCol = [linRGB(0.35, 0.18, 0.14), linRGB(0.22, 0.23, 0.25), linRGB(0.4, 0.3, 0.22), linRGB(0.18, 0.2, 0.22)][Math.floor(rng() * 4)];
    const rh = 2.2 + rng() * 1.2;
    if (rng() < 0.7) D.add('gable', cx, H, cz, (W >= Dd ? W : Dd) + 0.8, rh, (W >= Dd ? Dd : W) + 0.8, roofCol, DET.rough, W >= Dd ? 0 : Math.PI / 2);
    else D.add('cone4', cx, H + rh / 2, cz, W + 0.8, rh, Dd + 0.8, roofCol, DET.rough);
    colliders.addBox(cx, H, cz, W * 0.6, rh * 0.6, Dd * 0.6, 'building');
    // chimney, porch, door, garage, fence, driveway, mailbox
    D.add('box', cx + W * 0.3, H + rh * 0.7, cz - Dd * 0.2, 0.8, rh * 1.3, 0.8, linRGB(0.4, 0.22, 0.16), DET.rough);
    const nx = f === 'e' ? 1 : f === 'w' ? -1 : 0, nz = f === 's' ? 1 : f === 'n' ? -1 : 0;
    const fx = cx + nx * (W / 2), fz = cz + nz * (Dd / 2);
    const ty = alongX ? 0 : Math.PI / 2;
    D.add('box', fx + nx * 1.2 - sz * 0, 0.25, fz + nz * 1.2, alongX ? 3.2 : 2.4, 0.2, alongX ? 2.4 : 3.2, linRGB(0.6, 0.58, 0.54), DET.matte);
    D.add('box', fx + nx * 1.2, 2.7, fz + nz * 1.2, alongX ? 3.4 : 2.6, 0.15, alongX ? 2.6 : 3.4, roofCol, DET.rough);
    for (const s of [-1, 1]) D.add('box', fx + nx * 2.2 + sz * s * 1.5, 1.4, fz + nz * 2.2 + sx * s * 1.5, 0.15, 2.6, 0.15, linRGB(0.9, 0.9, 0.88), DET.matte);
    D.add('box', fx + nx * 0.05, 1.2, fz + nz * 0.05, alongX ? 1.0 : 0.1, 2.1, alongX ? 0.1 : 1.0, [linRGB(0.5, 0.1, 0.08), linRGB(0.1, 0.2, 0.35), linRGB(0.15, 0.3, 0.2)][Math.floor(rng() * 3)], DET.matte, 0);
    void ty;
    // garage box to one side
    const gs = rng() < 0.5 ? -1 : 1;
    const gw = 4.2, gd = 6;
    const gcx = cx + sx * gs * (W / 2 + gw / 2 + 0.2) + nx * (Dd / 2 - gd / 2 + 0.5) * 0, gcz = cz + sz * gs * (Dd / 2 + gw / 2 + 0.2);
    const fitsGarage = lw / 2 > hw / 2 + gw + 1.5;
    if (fitsGarage) {
      const gp = rectPts(gcx, gcz, alongX ? gw : gd, alongX ? gd : gw);
      S.prism(gp, 0.15, 2.8, A);
      colliders.addBox(gcx, 0, gcz, alongX ? gw : gd, 2.8, alongX ? gd : gw, 'building');
      D.add('box', gcx, 2.9, gcz, (alongX ? gw : gd) + 0.4, 0.25, (alongX ? gd : gw) + 0.4, roofCol, DET.rough);
      D.add('box', gcx + nx * (gd / 2 + 0.02), 1.2, gcz + nz * (gd / 2 + 0.02), alongX ? 3 : 0.08, 2.2, alongX ? 0.08 : 3, linRGB(0.85, 0.85, 0.82), DET.metal);
      // driveway to the street
      const dl = back + 1;
      D.add('box', gcx + nx * (gd / 2 + dl / 2), 0.18, gcz + nz * (gd / 2 + dl / 2), alongX ? 3.2 : dl, 0.04, alongX ? dl : 3.2, linRGB(0.4, 0.4, 0.38), DET.matte);
      K.parkedSpots.push({ x: gcx + nx * (gd / 2 + 2.8), z: gcz + nz * (gd / 2 + 2.8), yaw: alongX ? 0 : Math.PI / 2 });
    }
    // picket fence along the front lot line
    const fl = alongX ? lot.w - 1 : lot.d - 1;
    const fcx = lot.cx + nx * (lot.w / 2 - 0.4) * (alongX ? 0 : 1), fcz = lot.cz + nz * (lot.d / 2 - 0.4) * (alongX ? 1 : 0);
    if (rng() < 0.6) {
      const fc = rng() < 0.6 ? linRGB(0.92, 0.92, 0.9) : linRGB(0.35, 0.25, 0.18);
      for (const s of [-1, 1]) {
        const seg = fl / 2 - 1.2;
        const ox = alongX ? s * (1.2 + seg / 2) : 0, oz = alongX ? 0 : s * (1.2 + seg / 2);
        D.add('box', fcx + ox, 0.65, fcz + oz, alongX ? seg : 0.08, 0.9, alongX ? 0.08 : seg, fc, DET.matte);
      }
    } else {
      // hedge
      D.add('box', fcx, 0.6, fcz, alongX ? fl * 0.4 : 0.9, 1.0, alongX ? 0.9 : fl * 0.4, linRGB(0.08, 0.18, 0.05), DET.rough);
    }
    // yard tree
    if (rng() < 0.75) {
      const ga = (rng() - 0.5) * lw * 0.5;
      const tx = f === 'e' ? lot.x1 - back / 2 : f === 'w' ? lot.x0 + back / 2 : lot.cx + ga;
      const tz = f === 's' ? lot.z1 - back / 2 : f === 'n' ? lot.z0 + back / 2 : lot.cz + ga;
      K.roofTrees.push({ x: tx, y: 0.15, z: tz, scale: 0.75 + rng() * 0.4, rot: rng() * 6 });
    }
    K.roofs.push({ x: cx, y: H, z: cz });
  }

  function townhouses(lot) {
    // a terrace of narrow 3-storey homes with stoops and bay windows
    const { S, D } = ch(lot.cx, lot.cz);
    const f = mainFace(lot);
    const alongX = f === 'n' || f === 's';
    const len = alongX ? lot.w : lot.d;
    const n = Math.max(2, Math.floor(len / 6.5));
    const seg = len / n;
    const depth = Math.min(alongX ? lot.d - 3 : lot.w - 3, 13);
    const roofCol = linRGB(0.2, 0.2, 0.22);
    for (let i = 0; i < n; i++) {
      const a = (alongX ? lot.x0 : lot.z0) + (i + 0.5) * seg;
      const H = 9 + Math.floor(rng() * 2) * 3;
      const st = rng() < 0.6 ? STYLE.brick : STYLE.siding;
      const A = fac(st, 3.0, seg / 2, st === STYLE.brick ? tintOf(rng, PAL.brick) : lin([0xd8d0c0, 0xb8c8d0, 0xd0b8a8, 0xc8d0b0][i % 4]), { litBias: 0.2 });
      const fz = f === 'n' ? lot.z0 + 1.5 + depth / 2 : f === 's' ? lot.z1 - 1.5 - depth / 2 : 0;
      const fx = f === 'w' ? lot.x0 + 1.5 + depth / 2 : f === 'e' ? lot.x1 - 1.5 - depth / 2 : 0;
      const cx = alongX ? a : fx, cz = alongX ? fz : a;
      const W = alongX ? seg - 0.2 : depth, Dd = alongX ? depth : seg - 0.2;
      S.prism(rectPts(cx, cz, W, Dd), 0.15, H, A);
      colliders.addBox(cx, 0, cz, W, H, Dd, 'building');
      D.add('gable', cx, H, cz, alongX ? Dd + 0.4 : W + 0.4, 2.4, alongX ? W : Dd, roofCol, DET.rough, alongX ? Math.PI / 2 : 0);
      // stoop + bay window
      const nx = f === 'e' ? 1 : f === 'w' ? -1 : 0, nz = f === 's' ? 1 : f === 'n' ? -1 : 0;
      const ex = cx + nx * (alongX ? 0 : W / 2), ez = cz + nz * (alongX ? Dd / 2 : 0);
      D.add('box', ex + nx * 0.8, 0.5, ez + nz * 0.8, alongX ? 1.6 : 1.6, 0.7, 1.6, linRGB(0.5, 0.48, 0.45), DET.matte);
      D.add('box', ex + nx * 0.45 + (alongX ? seg * 0.22 : 0), 4.6, ez + nz * 0.45 + (alongX ? 0 : seg * 0.22), alongX ? 2.2 : 0.9, 2.6, alongX ? 0.9 : 2.2, linRGB(0.85, 0.85, 0.82), DET.matte);
    }
  }

  // ---------------------------------------------------------------------
  // Industry
  // ---------------------------------------------------------------------
  function distribution(lot) {
    const { S, D } = ch(lot.cx, lot.cz);
    const H = 11 + rng() * 4;
    const w = lot.w - 4, d = lot.d - 14;
    if (w < 20 || d < 16) return K.industrial(lot);
    const f = mainFace(lot);
    const cz = lot.cz + (f === 's' ? -5 : f === 'n' ? 5 : 0), cx = lot.cx + (f === 'e' ? -5 : f === 'w' ? 5 : 0);
    const A = fac(STYLE.industrial, 4, 4, tintOf(rng, PAL.industrial), { glassMix: H, litBias: 0.3 });
    S.prism(rectPts(cx, cz, w, d), 0, H, A);
    colliders.addBox(cx, 0, cz, w, H, d, 'building');
    // loading docks with roll-up doors, dock levellers and parked trailers
    const alongX = f === 'n' || f === 's';
    const n = Math.floor((alongX ? w : d) / 6);
    const nx = f === 'e' ? 1 : f === 'w' ? -1 : 0, nz = f === 's' ? 1 : f === 'n' ? -1 : 0;
    for (let i = 0; i < n; i++) {
      const t = -0.5 + (i + 0.5) / n;
      const x = alongX ? cx + t * w : cx + nx * w / 2, z = alongX ? cz + nz * d / 2 : cz + t * d;
      D.add('box', x + nx * 0.1, 2.6, z + nz * 0.1, alongX ? 3.4 : 0.2, 3.4, alongX ? 0.2 : 3.4, linRGB(0.55, 0.56, 0.52), DET.metal);
      D.add('box', x + nx * 0.9, 1.0, z + nz * 0.9, alongX ? 3.6 : 1.6, 0.3, alongX ? 1.6 : 3.6, linRGB(0.85, 0.7, 0.1), DET.metal);
      D.add('box', x + nx * 0.4, 4.8, z + nz * 0.4, alongX ? 4 : 0.8, 0.3, alongX ? 0.8 : 4, C.dark, DET.metal);
      if (rng() < 0.45) {
        // trailer backed into the dock
        const L = 12;
        D.add('box', x + nx * (1.6 + L / 2), 2.4, z + nz * (1.6 + L / 2), alongX ? 2.5 : L, 2.9, alongX ? L : 2.5, [linRGB(0.85, 0.85, 0.83), linRGB(0.6, 0.12, 0.1), linRGB(0.2, 0.35, 0.6)][i % 3], DET.metal);
        colliders.addBox(x + nx * (1.6 + L / 2), 0, z + nz * (1.6 + L / 2), alongX ? 2.5 : L, 3.9, alongX ? L : 2.5, 'building');
      }
    }
    K.roofGear(D, cx, cz, w, d, H, 4, true);
    // solar panels on the roof
    for (let i = 0; i < 6; i++) D.add('box', cx + (i - 2.5) * w / 7, H + 0.6, cz, w / 8, 0.12, d * 0.6, linRGB(0.06, 0.08, 0.14), [0, 0.7, 0.2, 0], 0, 0.25);
  }

  function factory(lot) {
    const { S, D } = ch(lot.cx, lot.cz);
    const w = lot.w - 6, d = lot.d - 6;
    const H = 16 + rng() * 8;
    const A = fac(STYLE.brick, 5, 4, tintOf(rng, PAL.brick), { litBias: 0.25 });
    // main hall with a vaulted roof
    S.prism(rectPts(lot.cx, lot.cz, w, d * 0.6), 0, H, A, { roof: false });
    D.add('vault', lot.cx, H, lot.cz, w, d * 0.32, d * 0.6, linRGB(0.35, 0.36, 0.37), DET.metal);
    colliders.addBox(lot.cx, 0, lot.cz, w, H + d * 0.12, d * 0.6, 'building');
    // lower annexe
    const az = lot.cz + d * 0.38;
    S.prism(rectPts(lot.cx - w * 0.2, az, w * 0.55, d * 0.22), 0, H * 0.5, fac(STYLE.industrial, 4, 4, tintOf(rng, PAL.industrial), { glassMix: H * 0.5 }));
    colliders.addBox(lot.cx - w * 0.2, 0, az, w * 0.55, H * 0.5, d * 0.22, 'building');
    // twin brick stacks with banded tops
    for (const s of [-1, 1]) {
      const sx = lot.cx + s * w * 0.3, sz = lot.cz - d * 0.38;
      const sh = 40 + rng() * 20, r = 1.8;
      D.add('cyl12', sx, sh / 2, sz, r * 2.4, sh, r * 2.4, linRGB(0.45, 0.25, 0.18), DET.rough);
      D.add('cyl12', sx, sh - 2, sz, r * 2.6, 1.2, r * 2.6, C.white, DET.matte);
      D.add('sphere', sx, sh + 0.5, sz, 0.8, 0.8, 0.8, C.red, [-8, 0, 0.5, 1]);
      K.beacons.push(new THREE.Vector3(sx, sh + 0.5, sz));
      K.smokeStacks.push(new THREE.Vector3(sx, sh + 1, sz));
      colliders.addBox(sx, 0, sz, r * 2.4, sh, r * 2.4, 'building');
    }
    // pipe rack along one side
    for (let x = lot.cx - w / 2 + 3; x < lot.cx + w / 2 - 3; x += 6) D.add('box', x, 3, lot.cz + d * 0.47, 0.4, 6, 0.4, C.rust, DET.metal);
    for (const y of [5.2, 6]) D.beam([lot.cx - w / 2 + 3, y, lot.cz + d * 0.47], [lot.cx + w / 2 - 3, y, lot.cz + d * 0.47], 0.6, y > 5.5 ? C.rust : linRGB(0.5, 0.5, 0.48), DET.metal, 'cyl12');
  }

  // ---------------------------------------------------------------------
  // Tech district
  // ---------------------------------------------------------------------
  function techBuilding(lot) {
    const { S, D } = ch(lot.cx, lot.cz);
    const kind = rng();
    const tint = tintOf(rng, PAL.tech);
    const w = lot.w - 4, d = lot.d - 4;
    if (kind < 0.3 && w > 30 && d > 30) {
      // ring / doughnut HQ around a garden
      const R = Math.min(w, d) / 2, r = R * 0.55;
      const H = 18 + rng() * 14;
      const A = fac(STYLE.tech, 4.2, 3.2, tint, { litBias: 0.35 });
      const n = 20;
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
        const pts = [[lot.cx + Math.cos(a0) * R, lot.cz + Math.sin(a0) * R], [lot.cx + Math.cos(a1) * R, lot.cz + Math.sin(a1) * R], [lot.cx + Math.cos(a1) * r, lot.cz + Math.sin(a1) * r], [lot.cx + Math.cos(a0) * r, lot.cz + Math.sin(a0) * r]];
        S.prism(pts, 0, H, A);
        const am = (a0 + a1) / 2, rm = (R + r) / 2;
        colliders.addBox(lot.cx + Math.cos(am) * rm, 0, lot.cz + Math.sin(am) * rm, (R - r) * 0.8, H, (R - r) * 0.8, 'building');
      }
      D.add('disc', lot.cx, 0.3, lot.cz, r * 2 - 2, 0.3, r * 2 - 2, linRGB(0.1, 0.2, 0.06), [0, 0, 0.95, 0]);
      for (let k = 0; k < 6; k++) { const a = rng() * 6.28, rr = rng() * (r - 4); K.roofTrees.push({ x: lot.cx + Math.cos(a) * rr, y: 0.45, z: lot.cz + Math.sin(a) * rr, scale: 0.9 + rng() * 0.3, rot: rng() * 6 }); }
      D.add('ring', lot.cx, H + 0.6, lot.cz, R * 2 + 1, R * 2 + 1, 18, linRGB(0.4, 0.9, 1), [3, 0, 0.3, 1], 0, Math.PI / 2);
      // solar canopy on the roof
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; D.add('box', lot.cx + Math.cos(a) * (R + r) / 2, H + 1, lot.cz + Math.sin(a) * (R + r) / 2, (R - r) * 0.7, 0.12, 3.5, linRGB(0.05, 0.07, 0.14), [0, 0.7, 0.2, 0], -a); }
      K.roofs.push({ x: lot.cx + R * 0.8, y: H, z: lot.cz });
    } else if (kind < 0.6) {
      // stacked cantilevered boxes
      const n = 3 + Math.floor(rng() * 3);
      let y = 0;
      for (let i = 0; i < n; i++) {
        const bw = w * (0.55 + rng() * 0.3), bd = d * (0.55 + rng() * 0.3);
        const ox = (rng() - 0.5) * (w - bw), oz = (rng() - 0.5) * (d - bd);
        const h = 8 + rng() * 6;
        const A = fac(i % 2 ? STYLE.tech : STYLE.glass, 4.2, i % 2 ? 3.2 : 1.6, i % 2 ? tint : tintOf(rng, PAL.glass), { baseY: y, litBias: 0.35 });
        const p = rectPts(lot.cx + ox, lot.cz + oz, bw, bd);
        S.prism(p, y, y + h, A);
        colliders.addBox(lot.cx + ox, y, lot.cz + oz, bw, h, bd, 'building');
        K.ledge(D, p, y + h, 0.2, 0.35, linRGB(0.4, 0.9, 1));
        if (i === 0) for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) D.add('cyl8', lot.cx + ox + sx * bw * 0.35, h / 2, lot.cz + oz + sz * bd * 0.35, 1.0, h, 1.0, C.white, DET.matte);
        y += h;
      }
      K.roofGear(D, lot.cx, lot.cz, w * 0.5, d * 0.5, y, 2);
      K.roofs.push({ x: lot.cx, y, z: lot.cz });
    } else {
      // curved glass lab with a hologram mast and a D-shaped plan
      const H = 22 + rng() * 30;
      const p = dPts(lot.cx, lot.cz, w * 0.9, d * 0.9, 12, [0, Math.PI / 2, Math.PI, -Math.PI / 2][Math.floor(rng() * 4)]);
      const A = fac(rng() < 0.5 ? STYLE.tech : STYLE.glass, 4.2, 2.4, tint, { litBias: 0.35 });
      S.prism(p, 0, H, A);
      const bb = bbox(p);
      colliders.addBox(bb.cx, 0, bb.cz, bb.w * 0.85, H, bb.d * 0.85, 'building');
      K.parapet(D, p, H, 0.8, C.metal);
      // hologram: rotating rings + glowing core (animated in props via holo list)
      K.holos.push({ x: bb.cx, y: H + 2, z: bb.cz, s: Math.min(bb.w, bb.d) * 0.18 });
      D.add('cyl12', bb.cx, H + 1, bb.cz, 3, 2, 3, C.metal, DET.metal);
      K.roofs.push({ x: bb.cx, y: H, z: bb.cz });
      // LED strip around the base
      K.ledge(D, p, 4.5, 0.25, 0.25, linRGB(0.4, 0.9, 1));
    }
  }

  return {
    podiumTower, shopBlock, departmentStore, terraced, courtyardCondo, house, townhouses,
    distribution, factory, techBuilding, towerShape, crown, shopPodium, podiumFor, sign, faceSign, mainFace, flagRow, bbox, STY,
  };
}

// small deterministic PRNG for per-unit streamed geometry
// ---------------------------------------------------------------------------
// shop-unit geometry helpers (axis-aligned faces only)
// ---------------------------------------------------------------------------
const ENTER_CHANCE = 0.45;
// world AABB of a unit-local box: a along the facade, o outward (negative = inside)
export function unitRect(u, inset, o0, o1, a0 = -u.w / 2 + inset, a1 = u.w / 2 - inset) {
  const nx = Math.sin(u.yaw), nz = Math.cos(u.yaw), tx = Math.cos(u.yaw), tz = -Math.sin(u.yaw);
  const xs = [], zs = [];
  for (const a of [a0, a1]) for (const o of [o0, o1]) { xs.push(u.x + tx * a + nx * o); zs.push(u.z + tz * a + nz * o); }
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}
// rectangle minus a list of holes -> disjoint rectangles covering the rest
export function subtractRects(r, holes) {
  let out = [r];
  for (const h of holes) {
    const next = [];
    for (const p of out) {
      if (h.x1 <= p.x0 || h.x0 >= p.x1 || h.z1 <= p.z0 || h.z0 >= p.z1) { next.push(p); continue; }
      const ix0 = Math.max(p.x0, h.x0), ix1 = Math.min(p.x1, h.x1);
      if (h.x0 > p.x0) next.push({ x0: p.x0, x1: ix0, z0: p.z0, z1: p.z1 });
      if (h.x1 < p.x1) next.push({ x0: ix1, x1: p.x1, z0: p.z0, z1: p.z1 });
      if (h.z0 > p.z0) next.push({ x0: ix0, x1: ix1, z0: p.z0, z1: Math.max(p.z0, h.z0) });
      if (h.z1 < p.z1) next.push({ x0: ix0, x1: ix1, z0: Math.min(p.z1, h.z1), z1: p.z1 });
    }
    out = next.filter((q) => q.x1 - q.x0 > 0.01 && q.z1 - q.z0 > 0.01);
  }
  return out;
}

export function mulberry(a) {
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

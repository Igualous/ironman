import { rectPts, polyPts, chamferPts, roundRectPts, lensPts, dPts, linRGB } from './geobuf.js';
import { STYLE } from './facade.js';
import { hospitalBay } from './health.js';

// ---------------------------------------------------------------------------
// Second architectural library (north bank): corporate glass spires, curved
// and stepped towers, sky-garden and terrace towers, office campuses with
// skybridges, balcony towers, garden residences, and the cultural /
// institutional set (museum, library, cultural centre, theatre, convention
// hall, university, hospital, city hall, research centre). Landmarks (the
// supertall, helix tower, grand museum, arena, twin-crown complex, crown
// tower) live at the end of the file.
// ---------------------------------------------------------------------------
export function makeArchetypes2(K, A) {
  const { rng, C, DET, fac, PAL, tintOf, colliders } = K;
  const ch = (x, z) => K.chunkOf(x, z);
  const GREEN = linRGB(0.1, 0.22, 0.06), LEAF = [0, 0, 0.95, 0];
  const WARM = linRGB(1, 0.78, 0.45), COOL = linRGB(0.5, 0.9, 1), GLASSC = linRGB(0.35, 0.5, 0.6);
  const pick = (a) => a[Math.floor(rng() * a.length)];
  const rectOf = (lot, i = 1) => ({ x0: lot.x0 + i, x1: lot.x1 - i, z0: lot.z0 + i, z1: lot.z1 - i, cx: lot.cx, cz: lot.cz, w: lot.w - 2 * i, d: lot.d - 2 * i });
  const tree = (x, y, z, s = 0.9) => K.roofTrees.push({ x, y, z, scale: s * (0.85 + rng() * 0.3), rot: rng() * 6.28 });

  // prism + collider helper; returns the footprint points
  function mass(pts, y0, y1, Aa, { inset = 0.9, roof = true } = {}) {
    const bb = A.bbox(pts);
    const { S } = ch(bb.cx, bb.cz);
    S.prism(pts, y0, y1, Aa, { roof });
    colliders.addBox(bb.cx, y0, bb.cz, bb.w * inset, y1 - y0, bb.d * inset, 'building');
    return pts;
  }
  const planter = (D, x, y, z, w, d, n = 3, ts = 0.5) => {
    D.add('box', x, y + 0.3, z, w, 0.6, d, GREEN, LEAF);
    for (let k = 0; k < n; k++) tree(x + (rng() - 0.5) * (w - 2), y + 0.6, z + (rng() - 0.5) * (d - 2), ts);
  };
  const crownLights = (D, cx, cz, y, w, d) => {
    D.add('box', cx, y + 0.3, cz, w, 0.5, d, WARM, [2.4, 0, 0.5, 1]);
  };
  const tint = (list) => tintOf(rng, list);

  // ------------------------------------------------------------- commercial
  function glassSpire(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = Math.min(lot.w, lot.d) - 8, H = 150 + rng() * 90;
    const t = tint(PAL.glass);
    let y = 0, ww = w;
    const sh = A.podiumFor(lot, 'financial', rectOf(lot, 2), { SH: 6 }) || 0;
    y = sh;
    const tiers = [[0.62, 1], [0.24, 0.84], [0.14, 0.66]];
    tiers.forEach(([f, s], k) => {
      const h = H * f;
      ww = w * s;
      mass(chamferPts(lot.cx, lot.cz, ww, ww * (lot.d / lot.w > 1.2 ? 1.1 : 0.95), 5 + k * 2), y, y + h, fac(STYLE.glass, 4.0, 1.7, t, { baseY: y, litBias: 0.2, glassMix: 0.92 }));
      K.ledge(D, chamferPts(lot.cx, lot.cz, ww, ww, 5 + k * 2), y + h, 0.5, 0.4, linRGB(0.7, 0.85, 1));
      y += h;
    });
    // glowing blade fins on the crown + spire
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) D.add('box', lot.cx + sx * ww * 0.5, y + 5, lot.cz + sz * ww * 0.5, 0.8, 10, 0.8, COOL, [3, 0, 0.4, 1]);
    D.add('cone12', lot.cx, y + 14, lot.cz, ww * 0.3, 28, ww * 0.3, C.metal, DET.metal);
    K.antenna(D, lot.cx, y + 28, lot.cz, 22);
    K.roofs.push({ x: lot.cx, y, z: lot.cz });
  }

  function curvedWave(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = lot.w - 6, d = lot.d - 6, H = 70 + rng() * 60, t = tint(PAL.glass);
    mass(roundRectPts(lot.cx, lot.cz, w, d * 0.8, Math.min(w, d) * 0.3, 5), 0, 12, fac(STYLE.glass, 4.2, 2.0, t, { litBias: 0.15, glassMix: 0.8 }));
    const up = lensPts(lot.cx + w * 0.06, lot.cz, w * 0.78, d * 0.7, 12, rng() < 0.5 ? 0 : Math.PI / 2);
    mass(up, 12, H, fac(STYLE.glass, 4.0, 1.8, t, { baseY: 12, litBias: 0.25, glassMix: 0.95 }));
    for (let y = 24; y < H; y += 12) K.ledge(D, up, y, 0.6, 0.35, linRGB(0.55, 0.8, 1));
    // sweeping canopy over the entrance
    D.add('vault', lot.cx, 13.5, lot.cz + d * 0.38, w * 0.7, 3, 10, C.white, DET.matte, 0);
    A.faceSign(rectOf(lot, 2), 's', pick(['AURORA TOWER', 'MERIDIAN WAVE', 'CRESCENT HOUSE', 'ARC PLAZA']), { fg: '#e6f6ff', glow: '#58c7ff', weight: 800 }, 9, 1.8);
    K.roofGear(D, lot.cx, lot.cz, w * 0.6, d * 0.5, H, 3);
    K.roofs.push({ x: lot.cx, y: H, z: lot.cz });
  }

  function steppedTower(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = lot.w - 6, d = lot.d - 6, n = 5, t = tint(pick([PAL.modern, PAL.office]));
    let y = 0, x0 = lot.x0 + 3, x1 = lot.x1 - 3, z0 = lot.z0 + 3, z1 = lot.z1 - 3;
    const side = pick(['e', 'w', 'n', 's']);
    for (let k = 0; k < n; k++) {
      const h = 14 + (n - k) * 3 + rng() * 4;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      mass(rectPts(cx, cz, x1 - x0, z1 - z0), y, y + h, fac(k % 2 ? STYLE.office : STYLE.modern, 3.6, 2.8, t, { baseY: y, litBias: 0.2 }));
      y += h;
      // roof garden terrace on the stepped-back strip
      const stepw = Math.min(w, d) * 0.15;
      if (side === 'e') { planter(D, x1 - stepw / 2, y, cz, stepw - 1, z1 - z0 - 3, 2); x1 -= stepw; }
      else if (side === 'w') { planter(D, x0 + stepw / 2, y, cz, stepw - 1, z1 - z0 - 3, 2); x0 += stepw; }
      else if (side === 'n') { planter(D, cx, y, z0 + stepw / 2, x1 - x0 - 3, stepw - 1, 2); z0 += stepw; }
      else { planter(D, cx, y, z1 - stepw / 2, x1 - x0 - 3, stepw - 1, 2); z1 -= stepw; }
      if (x1 - x0 < 12 || z1 - z0 < 12) break;
    }
    K.roofGear(D, (x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y, 2);
    K.roofs.push({ x: (x0 + x1) / 2, y, z: (z0 + z1) / 2 });
  }

  function terraceTower(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = lot.w - 12, d = lot.d - 10, t = tint(PAL.modern);
    const groups = 5 + Math.floor(rng() * 4);
    let y = A.podiumFor(lot, 'financial', rectOf(lot, 2), { SH: 5.2 }) || 0;
    for (let g = 0; g < groups; g++) {
      const off = (g % 2 ? 1 : -1) * Math.min(5, lot.w * 0.09);
      const h = 3.6 * 3;
      const pts = rectPts(lot.cx + off, lot.cz, w, d);
      mass(pts, y, y + h, fac(g % 3 === 0 ? STYLE.glass : STYLE.modern, 3.6, 2.4, t, { baseY: y, litBias: 0.25, glassMix: 0.6 }));
      // the roof of the previous block sticking out is a terrace: planters along the exposed edge
      if (g > 0) {
        const px = lot.cx + (off > 0 ? -1 : 1) * (w / 2 + Math.abs(off) / 2 - Math.abs(off));
        planter(D, lot.cx + (g % 2 ? -1 : 1) * (w / 2 - 2), y + 0.0, lot.cz, 5, d - 4, 2);
        void px;
      }
      D.add('box', lot.cx + off, y + h, lot.cz, w + 0.6, 0.5, d + 0.6, C.white, DET.matte);
      y += h + 0.5;
    }
    K.roofGear(D, lot.cx, lot.cz, w * 0.5, d * 0.5, y, 2);
  }

  function gardenTower(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = lot.w - 10, d = lot.d - 10, H = 70 + rng() * 55, t = tint(PAL.glass);
    mass(rectPts(lot.cx, lot.cz, w, d), 0, H, fac(STYLE.glass, 4.0, 1.9, t, { litBias: 0.25, glassMix: 0.85 }));
    // sky gardens: green slabs + hedges + trees every 6th floor, alternating faces
    for (let y = 16, k = 0; y < H - 6; y += 22, k++) {
      const face = k % 2 ? 1 : -1;
      D.add('box', lot.cx, y, lot.cz + face * (d / 2 + 2.6), w * 0.9, 0.5, 5.6, C.white, DET.matte);
      D.add('box', lot.cx, y + 0.5, lot.cz + face * (d / 2 + 2.6), w * 0.86, 0.6, 5, GREEN, LEAF);
      D.add('box', lot.cx, y + 1.3, lot.cz + face * (d / 2 + 5.2), w * 0.9, 0.7, 0.5, GREEN, LEAF);
      for (let i = 0; i < 4; i++) tree(lot.cx + (i - 1.5) * w * 0.22, y + 0.9, lot.cz + face * (d / 2 + 2.6), 0.55);
      D.add('box', lot.cx - face * 0, y - 0.4, lot.cz + face * (d / 2 + 1), 1.2, 0.8, 0.6, C.metal, DET.metal);
    }
    // vertical garden column on one corner
    D.add('box', lot.cx + w / 2 - 1.5, H / 2, lot.cz - d / 2 - 0.4, 2.6, H, 0.9, GREEN, LEAF);
    planter(D, lot.cx, H, lot.cz, w - 2, d - 2, 5, 0.7);
    K.roofs.push({ x: lot.cx, y: H, z: lot.cz });
  }

  function officeCampus(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const W = lot.w - 8, Dd = lot.d - 8, t = tint(PAL.glass);
    const bw = W * 0.34, bd = Dd * 0.42;
    const blocks = [
      { x: lot.cx - W * 0.28, z: lot.cz - Dd * 0.22, h: 62 + rng() * 20 },
      { x: lot.cx + W * 0.28, z: lot.cz - Dd * 0.22, h: 44 + rng() * 16 },
      { x: lot.cx, z: lot.cz + Dd * 0.26, h: 78 + rng() * 25 },
    ];
    for (const b of blocks) mass(rectPts(b.x, b.z, bw, bd), 0, b.h, fac(pick([STYLE.glass, STYLE.ribbon]), 4.0, 2.2, t, { litBias: 0.25, glassMix: 0.8 }));
    // glazed skybridges at two levels
    for (const [a, b, y] of [[0, 1, 26], [0, 2, 34], [1, 2, 22]]) {
      const A1 = blocks[a], B1 = blocks[b];
      D.beam([A1.x, y, A1.z], [B1.x, y, B1.z], 3.4, GLASSC, DET.glass);
      D.beam([A1.x, y - 1.9, A1.z], [B1.x, y - 1.9, B1.z], 3.6, C.white, DET.matte);
      D.beam([A1.x, y + 1.7, A1.z], [B1.x, y + 1.7, B1.z], 3.6, C.white, DET.matte);
    }
    D.add('box', lot.cx, 0.3, lot.cz - Dd * 0.02, W * 0.4, 0.4, Dd * 0.2, GREEN, LEAF);
    for (let i = 0; i < 6; i++) tree(lot.cx + (rng() - 0.5) * W * 0.4, 0.5, lot.cz + (rng() - 0.5) * Dd * 0.2, 0.9);
    for (const b of blocks) K.roofs.push({ x: b.x, y: b.h, z: b.z });
  }

  // ------------------------------------------------------------ residential
  function balconyTower(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = lot.w - 8, d = lot.d - 8, t = tint(PAL.modern), H = 62 + rng() * 40, fh = 3.1;
    const a = rectOf(lot, 4);
    mass(rectPts(lot.cx, lot.cz, w, d), 0, H * 0.7, fac(STYLE.modern, fh, 3.4, t, { litBias: 0.2 }));
    mass(rectPts(lot.cx, lot.cz, w * 0.72, d * 0.72), H * 0.7, H, fac(STYLE.modern, fh, 3.4, t, { baseY: H * 0.7, litBias: 0.2 }));
    K.balconies({ ...lot, x0: a.x0, x1: a.x1, z0: a.z0, z1: a.z1, cx: lot.cx, cz: lot.cz, w, d }, 3, H * 0.7, fh, ['n', 's', 'e', 'w'], 0);
    K.ledge(D, rectPts(lot.cx, lot.cz, w, d), H * 0.7, 0.8, 0.5, C.white);
    // rooftop pool + pergola
    D.add('box', lot.cx, H + 0.2, lot.cz, w * 0.4, 0.3, d * 0.3, linRGB(0.1, 0.4, 0.55), [0.3, 0.6, 0.1, 0]);
    K.roofGear(D, lot.cx, lot.cz, w * 0.5, d * 0.5, H, 2);
    K.parapet(D, rectPts(lot.cx, lot.cz, w * 0.72, d * 0.72), H, 1.0);
  }

  function condoSlab(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const t = tint(pick([PAL.modern, PAL.classic])), fh = 3.1, floors = 9 + Math.floor(rng() * 7), H = floors * fh;
    const a = rectOf(lot, 3), wing = Math.min(a.w, a.d) * 0.46;
    const wingsPts = [
      [a.x0, a.z0, a.x1, a.z0 + wing], [a.x0, a.z0 + wing, a.x0 + wing, a.z1],
    ];
    wingsPts.forEach(([x0, z0, x1, z1], k) => {
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, hh = H * (k ? 0.75 : 1);
      mass(rectPts(cx, cz, x1 - x0, z1 - z0), 0, hh, fac(STYLE.modern, fh, 3.2, t, { litBias: 0.2 }));
      K.parapet(D, rectPts(cx, cz, x1 - x0, z1 - z0), hh, 1.0);
      K.balconies({ ...lot, x0, x1, z0, z1, cx, cz, w: x1 - x0, d: z1 - z0 }, 3, hh, fh, k ? ['e', 's'] : ['n', 's'], 1);
    });
    // recessed corner with garden podium
    planter(D, a.x1 - (a.x1 - a.x0 - wing) / 2, 0, a.z1 - (a.z1 - a.z0 - wing) / 2, a.x1 - a.x0 - wing - 2, a.z1 - a.z0 - wing - 2, 4, 0.9);
  }

  function gardenResidences(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const t = tint(PAL.modern), a = rectOf(lot, 3), fh = 3.1;
    const bw = a.w * 0.3, bd = a.d * 0.3;
    const spots = [[a.x0 + bw / 2, a.z0 + bd / 2], [a.x1 - bw / 2, a.z0 + bd / 2], [a.x0 + bw / 2, a.z1 - bd / 2], [a.x1 - bw / 2, a.z1 - bd / 2]];
    spots.forEach(([x, z], k) => {
      const H = (6 + Math.floor(rng() * 6)) * fh;
      mass(rectPts(x, z, bw, bd), 0, H, fac(k % 2 ? STYLE.modern : STYLE.glass, fh, 3.0, t, { litBias: 0.2, glassMix: 0.5 }));
      K.parapet(D, rectPts(x, z, bw, bd), H, 1.0);
      K.roofGear(D, x, z, bw, bd, H, 1);
    });
    // courtyard: lawn, pond, pergola, trees
    D.add('box', lot.cx, 0.25, lot.cz, a.w * 0.9, 0.3, a.d * 0.9, GREEN, LEAF);
    D.add('disc', lot.cx, 0.45, lot.cz, Math.min(a.w, a.d) * 0.25, 0.2, Math.min(a.w, a.d) * 0.18, linRGB(0.1, 0.3, 0.4), [0.1, 0.7, 0.05, 0]);
    for (let i = 0; i < 9; i++) tree(lot.cx + (rng() - 0.5) * a.w * 0.8, 0.5, lot.cz + (rng() - 0.5) * a.d * 0.8, 1.0);
    for (const s of [-1, 1]) D.add('box', lot.cx + s * a.w * 0.12, 3.4, lot.cz + a.d * 0.1, 0.3, 3, 0.3, C.wood, DET.matte);
  }

  // ---------------------------------------------------- culture / institutions
  function museum(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 5), t = tint(PAL.tech);
    mass(rectPts(lot.cx, lot.cz + a.d * 0.1, a.w * 0.8, a.d * 0.6), 0, 11, fac(STYLE.modern, 5.5, 5.5, t, { litBias: 0.15 }));
    // cantilevered upper gallery, rotated for a dynamic profile
    mass(rectPts(lot.cx + a.w * 0.08, lot.cz - a.d * 0.12, a.w * 0.72, a.d * 0.34, 0.22), 11, 24, fac(STYLE.glass, 6.5, 3.5, t, { baseY: 11, litBias: 0.35, glassMix: 0.35 }));
    // sloped skylight roof + atrium
    D.add('wedge', lot.cx - a.w * 0.2, 12.5, lot.cz + a.d * 0.12, a.w * 0.34, 3, a.d * 0.4, GLASSC, DET.glass, 0);
    D.add('box', lot.cx + a.w * 0.2, 11.4, lot.cz + a.d * 0.38, a.w * 0.2, 0.5, 6, C.white, DET.matte);
    // sculpture plaza: ring + stepped forecourt
    D.add('torus', lot.cx, 6.5, lot.cz + a.d * 0.46, 10, 10, 12, linRGB(0.9, 0.7, 0.3), [0.5, 0.8, 0.3, 0], 0.4, 0.2);
    for (let i = 0; i < 4; i++) D.add('box', lot.cx, 0.2 + i * 0.2, lot.cz + a.d * 0.42 + i * 1.2, a.w * 0.5, 0.2, 1.2, C.concrete, DET.matte);
    A.faceSign(rectOf(lot, 4), 's', pick(['MUSEUM OF DESIGN', 'GALLERY OF MODERN ART', 'MERIDIAN CITY MUSEUM']), { fg: '#fff3d6', glow: '#ffbb55', weight: 700, font: 'Georgia, serif' }, 9, 1.6);
    K.roofs.push({ x: lot.cx + a.w * 0.1, y: 24, z: lot.cz - a.d * 0.12 });
  }

  function library(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 4), t = tint(PAL.classic);
    mass(rectPts(lot.cx, lot.cz, a.w * 0.9, a.d * 0.74), 0, 26, fac(STYLE.classic, 6.2, 4.6, t, { litBias: 0.15 }));
    // monumental colonnade
    const n = Math.max(6, Math.floor(a.w * 0.9 / 6));
    for (let i = 0; i < n; i++) {
      const x = lot.cx - a.w * 0.42 + (i + 0.5) * (a.w * 0.84 / n);
      D.add('cyl12', x, 11, lot.cz + a.d * 0.4, 1.5, 22, 1.5, C.white, DET.matte);
    }
    D.add('box', lot.cx, 22.6, lot.cz + a.d * 0.4, a.w * 0.9, 1.6, 4, C.white, DET.matte);
    // glass reading dome
    D.add('dome', lot.cx, 26, lot.cz - a.d * 0.04, a.w * 0.34, 14, a.w * 0.34, GLASSC, [0.8, 0.6, 0.1, 1]);
    D.add('ring', lot.cx, 26.2, lot.cz - a.d * 0.04, a.w * 0.34, a.w * 0.34, 8, C.white, DET.matte, 0, Math.PI / 2);
    for (let i = 0; i < 5; i++) D.add('box', lot.cx, 0.15 + i * 0.18, lot.cz + a.d * 0.42 + 1 + i * 1.1, a.w * 0.6, 0.18, 1.1, C.white, DET.matte);
    A.faceSign(rectOf(lot, 4), 's', pick(['CITY LIBRARY', 'MERIDIAN PUBLIC LIBRARY']), { fg: '#fff', glow: '#9fd8ff', weight: 800, font: 'Georgia, serif' }, 20, 1.5);
  }

  function cultureCenter(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 5);
    const cols = [linRGB(0.82, 0.35, 0.22), linRGB(0.25, 0.5, 0.62), linRGB(0.85, 0.7, 0.3)];
    [[0, 0, 0.7, 0.5, 16, 0], [0.12, -0.05, 0.5, 0.4, 14, 0.3], [-0.08, 0.1, 0.42, 0.36, 12, -0.25]].forEach(([ox, oz, fw, fd, h, rot], k) => {
      const y0 = [0, 16, 30][k];
      const pts = rectPts(lot.cx + ox * a.w, lot.cz + oz * a.d, a.w * fw, a.d * fd, rot);
      mass(pts, y0, y0 + h, fac(k === 1 ? STYLE.glass : STYLE.modern, 4.5, 4, tint(PAL.modern), { baseY: y0, litBias: 0.25, glassMix: k === 1 ? 0.8 : 0.3 }), { inset: 0.8 });
      K.ledge(D, pts, y0 + h, 0.5, 0.5, cols[k]);
      D.add('box', lot.cx + ox * a.w, y0 + h * 0.5, lot.cz + oz * a.d + a.d * fd / 2 + 0.1, a.w * fw * 0.5, 1, 0.3, cols[k], [1.4, 0, 0.5, 1], rot);
    });
    planter(D, lot.cx, 46, lot.cz, a.w * 0.2, a.d * 0.2, 3, 0.7);
  }

  function theatre(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 5), t = tint(PAL.deco);
    mass(polyPts(lot.cx, lot.cz - a.d * 0.08, Math.min(a.w, a.d) * 0.38, 20), 0, 26, fac(STYLE.deco, 5.2, 3.6, t, { litBias: 0.25 }));
    mass(rectPts(lot.cx, lot.cz - a.d * 0.3, a.w * 0.5, a.d * 0.28), 0, 42, fac(STYLE.office, 5, 4, t, { litBias: 0.1 }));
    // marquee canopy with chasing bulbs + vertical neon sign
    D.add('box', lot.cx, 7.5, lot.cz + a.d * 0.38, a.w * 0.5, 0.8, 5, C.dark, DET.metal);
    for (let i = 0; i < 14; i++) D.add('sphere', lot.cx - a.w * 0.24 + i * (a.w * 0.48 / 13), 7.0, lot.cz + a.d * 0.38 + 2.6, 0.4, 0.4, 0.4, WARM, [5, 0, 0.5, 1]);
    D.add('box', lot.cx + a.w * 0.36, 16, lot.cz + a.d * 0.38, 0.5, 14, 2.2, linRGB(1, 0.2, 0.4), [4, 0, 0.4, 1]);
    A.faceSign(rectOf(lot, 4), 's', pick(['GRAND THEATRE', 'ROYAL OPERA', 'METRO PLAYHOUSE']), { fg: '#ffe8a8', glow: '#ff9a33', weight: 800, font: 'Georgia, serif' }, 10.5, 1.5);
    K.parapet(D, polyPts(lot.cx, lot.cz - a.d * 0.08, Math.min(a.w, a.d) * 0.38, 20), 26, 1.0);
  }

  function convention(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 5), t = tint(PAL.tech);
    mass(rectPts(lot.cx, lot.cz - a.d * 0.06, a.w * 0.92, a.d * 0.62), 0, 16, fac(STYLE.tech, 5.4, 6, t, { litBias: 0.2 }));
    for (const s of [-1, 1]) D.add('vault', lot.cx + s * a.w * 0.23, 16, lot.cz - a.d * 0.06, a.w * 0.42, 9, a.d * 0.6, C.metal, DET.metal);
    // glass lobby
    mass(rectPts(lot.cx, lot.cz + a.d * 0.32, a.w * 0.8, a.d * 0.22), 0, 10, fac(STYLE.glass, 5, 2.2, tint(PAL.glass), { litBias: 0.4, glassMix: 1 }));
    D.add('box', lot.cx, 10.4, lot.cz + a.d * 0.32, a.w * 0.84, 0.8, a.d * 0.26, C.white, DET.matte);
    A.flagRow(rectOf(lot, 3), 's', 8, 7);
    A.faceSign(rectOf(lot, 4), 's', pick(['CONVENTION CENTER', 'EXPO HALL', 'MERIDIAN EXPO']), { fg: '#e8fbff', glow: '#39d2ff', weight: 800 }, 12.5, 1.6);
    K.roofs.push({ x: lot.cx, y: 16, z: lot.cz });
  }

  function university(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 4), t = tint(PAL.brick);
    const bt = 12, w = a.w, d = a.d;
    const wings = [[0, -d / 2 + bt / 2, w, bt], [0, d / 2 - bt / 2, w, bt], [-w / 2 + bt / 2, 0, bt, d - 2 * bt], [w / 2 - bt / 2, 0, bt, d - 2 * bt]];
    wings.forEach(([ox, oz, ww, dd], k) => {
      const h = 15 + (k === 0 ? 4 : 0);
      mass(rectPts(lot.cx + ox, lot.cz + oz, ww - 1, dd - 1), 0, h, fac(STYLE.brick, 3.6, 3.4, t, { litBias: 0.2 }));
      K.parapet(D, rectPts(lot.cx + ox, lot.cz + oz, ww - 1, dd - 1), h, 1.0);
    });
    // clock tower
    mass(rectPts(lot.cx, lot.cz - d / 2 + bt / 2, 8, 8), 15, 38, fac(STYLE.brick, 3.6, 3, t, { baseY: 15 }), { roof: false });
    D.add('cone4', lot.cx, 42, lot.cz - d / 2 + bt / 2, 9, 8, 9, linRGB(0.2, 0.35, 0.3), DET.metal);
    D.add('disc', lot.cx, 33, lot.cz - d / 2 + bt / 2 + 4.2, 4, 0.3, 4, linRGB(1, 0.95, 0.8), [2.4, 0, 0.5, 0], 0, Math.PI / 2);
    // quad: lawn, cross paths, trees
    D.add('box', lot.cx, 0.2, lot.cz, w - 2 * bt - 2, 0.2, d - 2 * bt, GREEN, LEAF);
    D.add('box', lot.cx, 0.32, lot.cz, 3, 0.05, d - 2 * bt, linRGB(0.5, 0.45, 0.38), DET.matte);
    D.add('box', lot.cx, 0.32, lot.cz, w - 2 * bt - 2, 0.05, 3, linRGB(0.5, 0.45, 0.38), DET.matte);
    for (let i = 0; i < 8; i++) tree(lot.cx + (rng() - 0.5) * (w - 2 * bt - 8), 0.3, lot.cz + (rng() - 0.5) * (d - 2 * bt - 4), 0.9);
  }

  function hospital(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 4), t = tint(PAL.tech), fh = 3.8;
    const H = fh * (7 + Math.floor(rng() * 3));
    mass(rectPts(lot.cx - a.w * 0.3, lot.cz, a.w * 0.28, a.d * 0.9), 0, H, fac(STYLE.modern, fh, 3.2, t, { litBias: 0.3 }));
    mass(rectPts(lot.cx + a.w * 0.3, lot.cz, a.w * 0.28, a.d * 0.9), 0, H, fac(STYLE.modern, fh, 3.2, t, { litBias: 0.3 }));
    mass(rectPts(lot.cx, lot.cz, a.w * 0.34, a.d * 0.36), 0, H * 0.62, fac(STYLE.glass, fh, 2.0, tint(PAL.glass), { litBias: 0.3, glassMix: 0.8 }));
    D.add('box', lot.cx, H * 0.5, lot.cz - a.d * 0.46, 6, 6, 0.4, linRGB(1, 0.15, 0.15), [3, 0, 0.5, 1]);
    D.add('box', lot.cx, H * 0.5, lot.cz - a.d * 0.46, 2, 6.2, 0.45, linRGB(1, 1, 1), [3, 0, 0.5, 1]);
    D.add('box', lot.cx, H * 0.5, lot.cz - a.d * 0.46, 6.2, 2, 0.45, linRGB(1, 1, 1), [3, 0, 0.5, 1]);
    K.helipad(D, lot.cx - a.w * 0.3, lot.cz, H + 0.1, Math.min(14, a.w * 0.24));
    D.add('box', lot.cx, 4.2, lot.cz + a.d * 0.46, a.w * 0.36, 0.5, 7, C.white, DET.matte);      // ambulance bay canopy
    const hname = pick(['GENERAL HOSPITAL', 'MERIDIAN MEDICAL', 'NORTHBANK CLINIC']);
    A.faceSign(rectOf(lot, 4), 's', hname, { fg: '#ffffff', glow: '#ff5a5a', weight: 800 }, 8, 1.6);
    hospitalBay(K, A, { cx: lot.cx, cz: lot.cz, w: lot.w, d: lot.d }, 's', hname + ' (' + Math.round(lot.cx) + ',' + Math.round(lot.cz) + ')', a.d * 0.44, true);
    K.roofs.push({ x: lot.cx + a.w * 0.3, y: H, z: lot.cz });
  }

  function cityHall(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 5), t = tint(PAL.classic);
    mass(rectPts(lot.cx, lot.cz, a.w * 0.9, a.d * 0.5), 0, 22, fac(STYLE.classic, 4.4, 4, t, { litBias: 0.2 }));
    const n = 8;
    for (let i = 0; i < n; i++) D.add('cyl12', lot.cx - a.w * 0.3 + i * (a.w * 0.6 / (n - 1)), 9, lot.cz + a.d * 0.3, 1.3, 18, 1.3, C.white, DET.matte);
    D.add('box', lot.cx, 18.6, lot.cz + a.d * 0.3, a.w * 0.66, 1.4, 4, C.white, DET.matte);
    D.add('gable', lot.cx, 19.3, lot.cz + a.d * 0.3, a.w * 0.66, 5, 4.4, C.white, DET.matte, Math.PI / 2);
    D.add('cyl12', lot.cx, 26, lot.cz, 14, 8, 14, C.white, DET.matte);
    D.add('dome', lot.cx, 30, lot.cz, 14, 8, 14, linRGB(0.3, 0.55, 0.5), DET.metal);
    for (const s of [-1, 1]) { D.add('cyl6', lot.cx + s * a.w * 0.42, 11, lot.cz + a.d * 0.36, 0.3, 22, 0.3, C.metal, DET.metal); }
    for (let i = 0; i < 6; i++) D.add('box', lot.cx, 0.15 + i * 0.18, lot.cz + a.d * 0.35 + 2.2 + i * 1.1, a.w * 0.5, 0.18, 1.1, C.concrete, DET.matte);
    A.faceSign(rectOf(lot, 4), 's', 'CITY HALL', { fg: '#fff3d6', glow: '#ffbb55', weight: 700, font: 'Georgia, serif' }, 21.5, 1.4);
  }

  function researchCenter(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 5);
    const t = tint(PAL.tech);
    const domes = [[-0.25, -0.1, 0.26], [0.25, 0.05, 0.22], [0, 0.28, 0.2]];
    domes.forEach(([ox, oz, f]) => {
      const r = Math.min(a.w, a.d) * f;
      mass(polyPts(lot.cx + ox * a.w, lot.cz + oz * a.d, r, 18), 0, 14, fac(STYLE.tech, 4.2, 2.6, t, { litBias: 0.4 }), { inset: 0.8 });
      D.add('dome', lot.cx + ox * a.w, 14, lot.cz + oz * a.d, r * 2, r * 0.9, r * 2, GLASSC, [0.9, 0.7, 0.1, 1]);
      D.add('ring', lot.cx + ox * a.w, 14.4, lot.cz + oz * a.d, r * 2, r * 2, 8, COOL, [3, 0, 0.3, 1], 0, Math.PI / 2);
    });
    // connecting glowing tubes
    for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
      const p = domes[i], q = domes[j];
      D.beam([lot.cx + p[0] * a.w, 7, lot.cz + p[1] * a.d], [lot.cx + q[0] * a.w, 7, lot.cz + q[1] * a.d], 2.4, GLASSC, [0.6, 0.6, 0.1, 1]);
    }
    D.add('cyl12', lot.cx, 22, lot.cz, 3, 44, 3, C.white, DET.matte);
    D.add('ring', lot.cx, 40, lot.cz, 12, 12, 8, COOL, [3.4, 0, 0.3, 1], 0, Math.PI / 2);
    colliders.addBox(lot.cx, 0, lot.cz, 3, 44, 3, 'building');
    K.holos.push({ x: lot.cx, y: 46, z: lot.cz, s: 3 });
  }

  return {
    glassSpire, curvedWave, steppedTower, terraceTower, gardenTower, officeCampus,
    balconyTower, condoSlab, gardenResidences,
    museum, library, cultureCenter, theatre, convention, university, hospital, cityHall, researchCenter,
    ...makeLandmarks(K, A, { mass, tree, planter, rectOf, pick, tint }),
  };
}

// ---------------------------------------------------------------------------
// Landmarks. Each takes a whole block (inner rectangle) and returns a record
// used by the HUD / missions: { key, name, x, z, h }.
// ---------------------------------------------------------------------------
function makeLandmarks(K, A, H) {
  const { rng, C, DET, fac, PAL, colliders } = K;
  const { mass, tree, planter, rectOf, tint } = H;
  const ch = (x, z) => K.chunkOf(x, z);
  const WARM = linRGB(1, 0.78, 0.45), COOL = linRGB(0.5, 0.9, 1), GLASSC = linRGB(0.35, 0.5, 0.6);
  const GREEN = linRGB(0.1, 0.22, 0.06), LEAF = [0, 0, 0.95, 0];
  const rec = (key, name, lot, h) => { const r = { key, name, x: lot.cx, z: lot.cz, h }; K.landmarks.push(r); return r; };

  // 360 m tapering supertall with setbacks, sky lobby ring and a lit spire
  function supertall(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = Math.min(lot.w, lot.d) - 14, Ht = 365, t = tint(PAL.glass);
    const sh = A.podiumFor(lot, 'financial', rectOf(lot, 3), { SH: 6.5 }) || 0;
    const tiers = [[0.2, 1], [0.2, 0.86], [0.2, 0.72], [0.18, 0.58], [0.14, 0.44]];
    let y = sh;
    tiers.forEach(([f, s], k) => {
      const h = Ht * f;
      mass(A.bbox && chamferPts(lot.cx, lot.cz, w * s, w * s, 4 + k * 1.5), y, y + h, fac(STYLE.glass, 4.0, 1.7, t, { baseY: y, litBias: 0.22, glassMix: 0.95 }), { inset: 0.8 });
      K.ledge(D, chamferPts(lot.cx, lot.cz, w * s, w * s, 4 + k * 1.5), y + h, 0.7, 0.9, linRGB(0.8, 0.9, 1));
      D.add('box', lot.cx, y + h + 0.6, lot.cz, w * s + 1.2, 0.35, w * s + 1.2, COOL, [2.6, 0, 0.4, 1]);
      y += h;
    });
    D.add('cone12', lot.cx, y + 30, lot.cz, w * 0.2, 60, w * 0.2, C.metal, DET.metal);
    for (let i = 0; i < 6; i++) D.add('cyl20', lot.cx, y + 6 + i * 8, lot.cz, w * (0.26 - i * 0.03), 0.5, w * (0.26 - i * 0.03), COOL, [3, 0, 0.3, 1]);
    K.antenna(D, lot.cx, y + 60, lot.cz, 30);
    for (const s of [-1, 1]) D.add('box', lot.cx + s * w * 0.51, Ht * 0.5, lot.cz, 0.6, Ht * 0.92, 0.6, COOL, [2.2, 0, 0.4, 1]);
    A.faceSign(rectOf(lot, 3), 's', 'NORTHBANK TOWER', { fg: '#ffffff', glow: '#8fd0ff', weight: 900 }, 60, 3.4);
    K.roofs.push({ x: lot.cx, y: y + 0, z: lot.cz });
    return rec('supertall', 'NORTHBANK TOWER', lot, y + 90);
  }

  // helix tower: stacked plates rotating, double-helix light ribbons
  function helixTower(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const R = Math.min(lot.w, lot.d) * 0.34, N = 34, floor = 4.4;
    const t = tint(PAL.tech);
    for (let i = 0; i < N; i++) {
      const a = i * 0.16, y = i * floor;
      const pts = lensPts(lot.cx, lot.cz, R * 2 * (1 - 0.35 * i / N), R * 1.1 * (1 - 0.25 * i / N), 14, a);
      const bb = A.bbox(pts);
      ch(lot.cx, lot.cz).S.prism(pts, y, y + floor, fac(i % 2 ? STYLE.tech : STYLE.glass, floor, 2.4, t, { baseY: y, litBias: 0.45, glassMix: 0.7 }), { roof: true });
      void bb;
    }
    colliders.addBox(lot.cx, 0, lot.cz, R * 1.1, N * floor, R * 1.1, 'building');
    for (let k = 0; k < 2; k++) {
      let prev = null;
      for (let i = 0; i <= N; i++) {
        const a = i * 0.16 + k * Math.PI, rr = R * (1 - 0.35 * i / N) * 0.98;
        const p = [lot.cx + Math.cos(a) * rr, i * floor, lot.cz + Math.sin(a) * rr * 0.55];
        if (prev) D.beam(prev, p, 0.6, k ? linRGB(1, 0.5, 0.9) : COOL, [3.4, 0, 0.3, 1]);
        prev = p;
      }
    }
    D.add('cyl12', lot.cx, N * floor + 15, lot.cz, 1.6, 30, 1.6, C.white, DET.metal);
    D.add('ring', lot.cx, N * floor + 8, lot.cz, R * 0.9, R * 0.9, 8, COOL, [3, 0, 0.3, 1], 0, Math.PI / 2);
    K.antenna(D, lot.cx, N * floor + 30, lot.cz, 16);
    K.holos.push({ x: lot.cx, y: N * floor + 4, z: lot.cz, s: R * 0.2 });
    // landscaped plaza with light pylons
    for (let i = 0; i < 8; i++) { const a = i / 8 * 6.28; D.add('box', lot.cx + Math.cos(a) * R * 1.3, 4, lot.cz + Math.sin(a) * R * 1.3, 0.6, 8, 0.6, COOL, [3, 0, 0.3, 1]); }
    A.faceSign(rectOf(lot, 3), 's', 'HELIX TOWER', { fg: '#f4ecff', glow: '#c06bff', weight: 900 }, 16, 2.4);
    return rec('helix', 'HELIX TOWER', lot, N * floor + 46);
  }

  // grand museum: huge folded roof, glass atrium, sculpture garden
  function grandMuseum(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 4), t = tint(PAL.tech);
    mass(rectPts(lot.cx, lot.cz, a.w * 0.9, a.d * 0.55, 0), 0, 20, fac(STYLE.modern, 6.2, 6, t, { litBias: 0.2 }));
    mass(rectPts(lot.cx - a.w * 0.2, lot.cz + a.d * 0.1, a.w * 0.5, a.d * 0.3, 0), 20, 36, fac(STYLE.glass, 6, 3.4, tint(PAL.glass), { baseY: 20, litBias: 0.4, glassMix: 0.5 }));
    // folded roof: three wedges
    for (let i = 0; i < 3; i++) D.add('wedge', lot.cx + (i - 1) * a.w * 0.28, 22, lot.cz - a.d * 0.12, a.w * 0.28, 7 + i, a.d * 0.5, i === 1 ? C.white : GLASSC, i === 1 ? DET.matte : DET.glass, i === 1 ? Math.PI : 0);
    // glass atrium wall facing the plaza
    D.add('box', lot.cx + a.w * 0.12, 11, lot.cz + a.d * 0.29, a.w * 0.44, 20, 0.5, GLASSC, [0.7, 0.6, 0.1, 1]);
    for (let i = 0; i < 9; i++) D.add('box', lot.cx + a.w * 0.12 - a.w * 0.22 + i * (a.w * 0.44 / 8), 11, lot.cz + a.d * 0.29, 0.5, 20, 0.7, C.white, DET.matte);
    // sculpture garden and reflecting pool
    D.add('box', lot.cx, 0.35, lot.cz + a.d * 0.42, a.w * 0.5, 0.2, a.d * 0.1, linRGB(0.1, 0.3, 0.4), [0.1, 0.7, 0.05, 0]);
    for (let i = 0; i < 6; i++) D.add(i % 2 ? 'torus' : 'sphere', lot.cx - a.w * 0.4 + i * a.w * 0.16, 3.5, lot.cz + a.d * 0.46, 5, 5, 5, linRGB(0.9, 0.55 + (i % 3) * 0.1, 0.3), [0.5, 0.9, 0.3, 0], i, i * 0.3);
    for (let i = 0; i < 9; i++) tree(lot.cx + (rng() - 0.5) * a.w * 0.9, 0.3, lot.cz + a.d * (0.4 + rng() * 0.08), 0.9);
    A.faceSign(rectOf(lot, 3), 's', 'MERIDIAN GRAND MUSEUM', { fg: '#fff3d6', glow: '#ffbb55', weight: 800, font: 'Georgia, serif' }, 15, 2.6);
    K.roofs.push({ x: lot.cx - a.w * 0.2, y: 36, z: lot.cz + a.d * 0.1 });
    return rec('grandMuseum', 'MERIDIAN GRAND MUSEUM', lot, 40);
  }

  // multi-use arena: elliptical bowl, ring roof truss, floodlight masts
  function arena(lot) {
    const { D, S } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 3), R = Math.min(a.w, a.d) / 2;
    const rx = a.w / 2, rz = a.d / 2, n = 28;
    const A1 = fac(STYLE.tech, 5, 4, tint(PAL.tech), { litBias: 0.3 });
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const pts = [[lot.cx + Math.cos(a0) * rx, lot.cz + Math.sin(a0) * rz], [lot.cx + Math.cos(a1) * rx, lot.cz + Math.sin(a1) * rz],
        [lot.cx + Math.cos(a1) * rx * 0.78, lot.cz + Math.sin(a1) * rz * 0.78], [lot.cx + Math.cos(a0) * rx * 0.78, lot.cz + Math.sin(a0) * rz * 0.78]];
      S.prism(pts, 0, 26, A1, { roof: true });
      const am = (a0 + a1) / 2;
      colliders.addBox(lot.cx + Math.cos(am) * rx * 0.89, 0, lot.cz + Math.sin(am) * rz * 0.89, rx * 0.26, 26, rz * 0.26, 'building');
    }
    // pitch + roof ring truss + lit canopy
    D.add('disc', lot.cx, 0.3, lot.cz, rx * 1.5, 0.3, rz * 1.5, linRGB(0.08, 0.3, 0.1), LEAF);
    D.add('ring', lot.cx, 27, lot.cz, rx * 2.0, rz * 2.0, 8, C.white, DET.metal, 0, Math.PI / 2);
    D.add('ring', lot.cx, 27.2, lot.cz, rx * 1.55, rz * 1.55, 8, COOL, [3, 0, 0.3, 1], 0, Math.PI / 2);
    for (let i = 0; i < 12; i++) {
      const aa = (i / 12) * Math.PI * 2;
      const x = lot.cx + Math.cos(aa) * rx * 1.04, z = lot.cz + Math.sin(aa) * rz * 1.04;
      D.beam([x, 0, z], [x, 38, z], 1.2, C.metal, DET.metal);
      D.add('box', x, 39, z, 5, 2.4, 1.2, linRGB(1, 0.95, 0.85), [5, 0, 0.3, 1], -aa);
      K.lights.push({ x, z, r: 40, c: [1, 0.95, 0.85], y: 39 });
    }
    A.faceSign(rectOf(lot, 3), 's', 'NORTHBANK ARENA', { fg: '#ffffff', glow: '#ff7a4a', weight: 900 }, 22, 3);
    void R;
    return rec('arena', 'NORTHBANK ARENA', lot, 40);
  }

  // three towers joined by skybridges at several levels
  function twinCrown(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const a = rectOf(lot, 5), t = tint(PAL.glass), tw = Math.min(a.w, a.d) * 0.3;
    const T = [[-0.27, -0.2, 250], [0.27, -0.2, 215], [0, 0.26, 185]];
    T.forEach(([ox, oz, h], k) => {
      const x = lot.cx + ox * a.w, z = lot.cz + oz * a.d;
      mass(chamferPts(x, z, tw, tw, 4), 0, h, fac(k === 1 ? STYLE.ribbon : STYLE.glass, 4, 1.8, t, { litBias: 0.25, glassMix: 0.9 }));
      D.add('cone4', x, h + 7, z, tw * 0.9, 14, tw * 0.9, k === 2 ? WARM : COOL, [1.8, 0.4, 0.3, 1]);
      K.ledge(D, chamferPts(x, z, tw, tw, 4), h, 0.6, 0.8, linRGB(0.8, 0.9, 1));
      K.antenna(D, x, h + 14, z, 18);
    });
    for (const [i, j, y] of [[0, 1, 70], [0, 1, 140], [0, 2, 100], [1, 2, 60], [1, 2, 120]]) {
      const p = T[i], q = T[j];
      D.beam([lot.cx + p[0] * a.w, y, lot.cz + p[1] * a.d], [lot.cx + q[0] * a.w, y, lot.cz + q[1] * a.d], 4, GLASSC, [0.6, 0.6, 0.1, 1]);
      D.beam([lot.cx + p[0] * a.w, y + 2.4, lot.cz + p[1] * a.d], [lot.cx + q[0] * a.w, y + 2.4, lot.cz + q[1] * a.d], 1.0, C.white, DET.matte);
    }
    A.faceSign(rectOf(lot, 3), 's', 'TWIN CROWN CENTER', { fg: '#ffe7b0', glow: '#ffb84d', weight: 800 }, 30, 2.6);
    return rec('twinCrown', 'TWIN CROWN CENTER', lot, 270);
  }

  // tower with an architectural lattice crown dome
  function crownTower(lot) {
    const { D } = ch(lot.cx, lot.cz);
    const w = Math.min(lot.w, lot.d) - 10, h = 230, t = tint(PAL.glass);
    const sh = A.podiumFor(lot, 'financial', rectOf(lot, 3), { SH: 6 }) || 0;
    mass(roundRectPts(lot.cx, lot.cz, w, w, w * 0.22, 5), sh, h, fac(STYLE.glass, 4, 1.7, t, { baseY: sh, litBias: 0.25, glassMix: 0.95 }));
    // lattice dome: meridian ribs + latitude rings, lit gold
    const R = w * 0.62;
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI;
      let prev = null;
      for (let i = 0; i <= 10; i++) {
        const u = (i / 10) * Math.PI;
        const p = [lot.cx + Math.cos(a) * Math.cos(u) * R, h + Math.sin(u) * R * 0.9, lot.cz + Math.sin(a) * Math.cos(u) * R];
        if (prev && p[1] >= h) D.beam(prev, p, 0.7, WARM, [2.8, 0.4, 0.3, 1]);
        prev = p;
      }
    }
    for (let i = 1; i <= 4; i++) D.add('ring', lot.cx, h + i * R * 0.18, lot.cz, R * 2 * Math.cos(Math.asin(i * 0.2)), R * 2 * Math.cos(Math.asin(i * 0.2)), 8, WARM, [2.8, 0.4, 0.3, 1], 0, Math.PI / 2);
    D.add('cone12', lot.cx, h + R * 0.9 + 9, lot.cz, 1.4, 18, 1.4, C.metal, DET.metal);
    K.antenna(D, lot.cx, h + R * 0.9 + 18, lot.cz, 14);
    A.faceSign(rectOf(lot, 3), 's', 'THE CROWN', { fg: '#ffe7b0', glow: '#ffb84d', weight: 900 }, 40, 3.2);
    return rec('crown', 'THE CROWN', lot, h + R * 0.9 + 32);
  }
  return { supertall, helixTower, grandMuseum, arena, twinCrown, crownTower };
}

import * as THREE from 'three';
import { rectPts, linRGB } from './geobuf.js';
import { STYLE } from './facade.js';
import { districtOf, DISTRICTS } from './districts.js';
import { lookOf, dressRig } from '../world/events/crime/npcModel.js';

// ---------------------------------------------------------------------------
// Health units: four fictional variations (neighbourhood health post, urgent
// care, medical centre, hospital) built from the city's merged detail builders
// (no extra draw calls) plus a queryable registry of ambulance bays.
//
//   healthUnits()        every unit {id,name,type,district,x,z,yaw,bay:{x,y,z,r,normal},door}
//   nearestBay(pos,max)  -> { unit, bay, d } | null   (xz distance)
//   crewDeliver(ctx,u,v) paramedics fetch the victim from the bay on a stretcher
//
// Local frame while building: +z is the street side (front), +x lateral.
// ---------------------------------------------------------------------------
const UNITS = [];
export const healthUnits = () => UNITS;
export function nearestBay(pos, max = Infinity) {
  let best = null, bd = max;
  for (const u of UNITS) { const d = Math.hypot(u.bay.x - pos.x, u.bay.z - pos.z); if (d < bd) { bd = d; best = u; } }
  return best ? { unit: best, bay: best.bay, d: bd } : null;
}
function register(u) {
  const i = UNITS.findIndex((q) => q.name === u.name && Math.hypot(q.x - u.x, q.z - u.z) < 1);
  u.id = i >= 0 ? UNITS[i].id : UNITS.length;
  u.district = DISTRICTS[districtOf(u.x, u.z)]?.label || '';
  if (i >= 0) UNITS[i] = u; else UNITS.push(u);
  return u;
}

const MATTE = [0, 0.05, 0.85, 0], METAL = [0, 0.8, 0.35, 0], GLASS = [0.3, 0.85, 0.08, 0];
const glow = (e, night = 1) => [e, 0, 0.5, night];
const WHITE = linRGB(0.93, 0.94, 0.93), DARK = linRGB(0.13, 0.14, 0.16), ASPH = linRGB(0.16, 0.17, 0.19), PAVE = linRGB(0.66, 0.67, 0.65);
const YEL = linRGB(0.96, 0.76, 0.1), RED = linRGB(0.86, 0.1, 0.1), LAWN = linRGB(0.24, 0.42, 0.2), BLUE = linRGB(0.1, 0.35, 0.8), MET = linRGB(0.55, 0.57, 0.6);
const WARM = linRGB(1, 0.9, 0.7);

const VARIANTS = {
  healthPost: { type: 'Health Post', label: 'HEALTH POST', floors: 1, fh: 4.6, bw: 26, bd: 13, vw: 7, bayW: 8.5, tint: [0.82, 0.92, 0.9], band: linRGB(0.1, 0.62, 0.55), bandHex: '#14a08c', cross: linRGB(0.1, 0.95, 0.55), trees: 7 },
  urgentCare: { type: 'Urgent Care', label: 'URGENT CARE', floors: 2, fh: 4.2, bw: 36, bd: 17, vw: 9, bayW: 10, tint: [0.9, 0.92, 0.95], band: linRGB(0.12, 0.45, 0.78), bandHex: '#1f72c8', cross: linRGB(0.3, 0.7, 1), trees: 8 },
  medCenter: { type: 'Medical Center', label: 'MEDICAL CENTER', floors: 4, fh: 4.0, bw: 48, bd: 22, vw: 11, bayW: 12, tint: [0.88, 0.93, 0.92], band: linRGB(0.08, 0.5, 0.52), bandHex: '#168a8c', cross: linRGB(1, 0.2, 0.2), trees: 10 },
};

// local -> world frame (yaw: 0 = street on +z, PI/2 = street on +x ...)
function frame(R, face) {
  const yaw = { s: 0, n: Math.PI, e: Math.PI / 2, w: -Math.PI / 2 }[face] ?? 0;
  const c = Math.cos(yaw), s = Math.sin(yaw), swap = Math.abs(s) > 0.5;
  return {
    yaw, swap, cx: R.cx, cz: R.cz, lw: swap ? R.d : R.w, ld: swap ? R.w : R.d,
    X: (lx, lz) => R.cx + lx * c + lz * s, Z: (lx, lz) => R.cz - lx * s + lz * c,
    nx: s, nz: c,
  };
}

// ---------------------------------------------------------------------------
// shared pieces
// ---------------------------------------------------------------------------
function kit(K, A, T) {
  const { D, S } = K.chunkOf(T.cx, T.cz), G = K.glassOf(T.cx, T.cz), col = K.colliders;
  const o = {
    D, S, G, T,
    b: (lx, y, lz, w, h, d, c, det = MATTE) => D.add('box', T.X(lx, lz), y, T.Z(lx, lz), w, h, d, c, det, T.yaw),
    g: (lx, y, lz, w, h, d, c = linRGB(0.45, 0.62, 0.7)) => G.add('box', T.X(lx, lz), y, T.Z(lx, lz), w, h, d, c, GLASS, T.yaw),
    cyl: (lx, y, lz, w, h, c, det = MATTE) => D.add('cyl12', T.X(lx, lz), y, T.Z(lx, lz), w, h, w, c, det, 0),
    solid: (lx, y0, lz, w, h, d) => col.addBox(T.X(lx, lz), y0, T.Z(lx, lz), T.swap ? d : w, h, T.swap ? w : d, 'building'),
    lit: (lx, lz, r = 16, c = [1, 0.92, 0.75]) => K.lights.push({ x: T.X(lx, lz), z: T.Z(lx, lz), r, c }),
    sign: (text, st, lx, y, lz, h, opts = {}, back = false) => A.sign(text, st, T.X(lx, lz), y, T.Z(lx, lz), h, T.yaw + (back ? Math.PI : 0), opts),
    tree: (lx, lz, s = 1) => K.roofTrees.push({ x: T.X(lx, lz), y: 0.3, z: T.Z(lx, lz), scale: s * (0.85 + K.rng() * 0.3), rot: K.rng() * 6.28 }),
  };
  return o;
}
const st = (fg, extra = {}) => ({ fg, weight: 900, ...extra });

// medical symbol (lit): a plus made of two boxes, facing the street
function cross(k, lx, y, lz, s, c, night = 0) {
  k.b(lx, y, lz, s, s * 0.32, 0.35, c, glow(4, night));
  k.b(lx, y, lz, s * 0.32, s, 0.35, c, glow(4, night));
}

// street lamp: pole, arm and a lamp head that glows at night
function lamp(k, lx, lz, armDir = 1) {
  k.b(lx, 3.6, lz, 0.22, 7.2, 0.22, MET, METAL);
  k.b(lx + armDir * 0.9, 7.1, lz, 1.9, 0.14, 0.14, MET, METAL);
  k.b(lx + armDir * 1.7, 7.0, lz, 0.9, 0.16, 0.4, linRGB(1, 0.95, 0.8), glow(5, 1));
  k.lit(lx + armDir * 1.7, lz, 20, [1, 0.92, 0.78]);
}

// Ambulance bay floor: asphalt drive from the street edge, hatched safety zone,
// teal landing disc with a white cross, bollards and the AMBULANCE ONLY post.
// (xa, zb): local bay centre, w: lane width, zEdge: local z where the drive meets the street.
function bayFloor(k, xa, zb, w, zEdge, r = 4.6) {
  const len = zEdge - (zb - 6);
  k.b(xa, 0.19, zb - 6 + len / 2, w, 0.06, len, ASPH, MATTE);                      // asphalt drive + pad
  for (const sx of [-1, 1]) k.b(xa + sx * (w / 2 - 0.25), 0.23, zb - 6 + len / 2, 0.18, 0.02, len - 0.6, YEL, MATTE);      // yellow edge lines
  k.b(xa, 0.23, zb - 6.3, w - 0.3, 0.02, 0.18, YEL, MATTE);
  // hatched no-parking area either side of the landing disc
  for (let i = -2; i <= 2; i++) k.D.add('box', k.T.X(xa + i * 1.6, zb + r + 2.6), 0.23, k.T.Z(xa + i * 1.6, zb + r + 2.6), 0.28, 0.02, 3.4, YEL, MATTE, k.T.yaw + 0.7);
  // landing disc + cross
  k.D.add('disc', k.T.X(xa, zb), 0.235, k.T.Z(xa, zb), r * 2, 0.02, r * 2, linRGB(0.1, 0.62, 0.55), [0.4, 0, 0.5, 0], 0);
  k.D.add('disc', k.T.X(xa, zb), 0.25, k.T.Z(xa, zb), r * 1.55, 0.02, r * 1.55, linRGB(0.16, 0.2, 0.22), MATTE, 0);
  k.b(xa, 0.27, zb, r * 1.2, 0.02, r * 0.38, WHITE, glow(1.2, 0));
  k.b(xa, 0.27, zb, r * 0.38, 0.02, r * 1.2, WHITE, glow(1.2, 0));
  // red-white bollards at the entrance + AMBULANCE ONLY post
  for (const sx of [-1, 1]) {
    k.cyl(xa + sx * (w / 2 + 0.4), 0.55, zEdge - 1.2, 0.34, 1.1, RED);
    k.cyl(xa + sx * (w / 2 + 0.4), 0.8, zEdge - 1.2, 0.36, 0.25, WHITE);
  }
  k.b(xa + w / 2 + 1.6, 1.3, zEdge - 3, 0.12, 2.6, 0.12, MET, METAL);
  k.sign('AMBULANCE ONLY', st('#ffffff', { bg: '#c81e1e' }), xa + w / 2 + 1.6, 2.5, zEdge - 3 + 0.12, 0.7, { maxW: 2.8, glow: 1.2 });
  lamp(k, xa - w / 2 - 1.2, zb + 2, 1);
}

// marks the registry entry of a bay
function bayData(T, xa, zb, y = 0.16) {
  return { x: T.X(xa, zb), y, z: T.Z(xa, zb), r: 6, normal: { x: T.nx, z: T.nz } };
}

// ---------------------------------------------------------------------------
// Health post / urgent care / medical centre (claims a whole block)
// ---------------------------------------------------------------------------
export function buildHealthUnit(K, A, R, face, key, name, lotRef) {
  const V = VARIANTS[key];
  const T = frame(R, face), k = kit(K, A, T), rng = K.rng;
  const v0 = k.D.pos.n + k.S.pos.n + k.G.pos.n;
  const { lw, ld } = T;
  const H = V.fh * V.floors, tint = linRGB(...V.tint);
  const zb0 = -ld / 2 + 8, zb1 = zb0 + V.bd, zc = (zb0 + zb1) / 2;
  const bx0 = -lw / 2 + 5, bx1 = bx0 + V.bw, xc = (bx0 + bx1) / 2;
  const xe = bx0 + V.bw * 0.36, vd = 5.2, vh = V.fh + 0.4, vw = V.vw;
  const bayLen = 11, xa = bx1 - V.bayW / 2 - 1.2, zbay = zb1 + 6.2;
  const Af = K.fac(STYLE.modern, V.fh, 3.1, tint, { litBias: 0.55, glassMix: 0.5 });
  const rp = (lx, lz, w, d) => rectPts(T.X(lx, lz), T.Z(lx, lz), T.swap ? d : w, T.swap ? w : d);

  // main block + coloured band + parapet
  k.S.prism(rp(xc, zc, V.bw, V.bd), 0, H, Af);
  k.solid(xc, 0, zc, V.bw, H, V.bd);
  K.parapet(k.D, rp(xc, zc, V.bw, V.bd), H, 1.0);
  for (let f = 1; f <= V.floors; f++) k.b(xc, f * V.fh - 0.25, zb1 + 0.12, V.bw + 0.3, 0.5, 0.3, f === V.floors ? V.band : WHITE, MATTE);
  k.b(xc, H + 0.55, zb1 - 0.2, V.bw * 0.5, 0.9, 0.5, V.band, MATTE);
  K.roofGear(k.D, T.X(xc, zc - 2), T.Z(xc, zc - 2), V.bw * 0.7, V.bd * 0.5, H, 3 + V.floors);
  // rooftop cross + wall name band
  cross(k, xc + V.bw * 0.28, H + 3.4, zb1 - 0.5, 3.4, V.cross, 0);
  k.b(xc + V.bw * 0.28, H + 1.6, zb1 - 0.5, 0.3, 3.2, 0.3, MET, METAL);
  {   // wall name band beside the entrance (whichever side has more room)
    const L0 = bx0 + 0.8, L1 = xe - vw / 2 - 0.8, R0 = xe + vw / 2 + 0.8, R1 = xa - V.bayW / 2 - 0.8;
    const [s0, s1] = L1 - L0 >= R1 - R0 ? [L0, L1] : [R0, R1];
    if (s1 - s0 >= 3.5) k.sign(name, st('#ffffff', { bg: V.bandHex }), (s0 + s1) / 2, H - 1.5, zb1 + 0.5, 1.1, { maxW: s1 - s0, glow: 1.6 });
  }

  // ----- entrance vestibule: glass front, visible reception, marquise
  k.b(xe, 0.19, zb1 + vd / 2, vw, 0.08, vd, linRGB(0.82, 0.83, 0.82), MATTE);                    // lobby floor
  for (const sx of [-1, 1]) k.g(xe + sx * vw / 2, vh / 2, zb1 + vd / 2, 0.12, vh, vd);          // glass sides
  k.g(xe, vh / 2, zb1 + vd, vw, vh, 0.12);                                                      // glass front
  k.b(xe, 3.0, zb1 + vd, vw, 0.14, 0.2, MET, METAL);                                            // transom
  for (const dx of [-vw / 2, -1.2, 0, 1.2, vw / 2]) k.b(xe + dx, 1.5, zb1 + vd + 0.04, 0.12, 3.0, 0.2, linRGB(0.12, 0.13, 0.15), METAL);   // mullions / door frames
  k.b(xe, 0.1 + 3.0, zb1 + vd + 0.1, 2.4, 0.14, 0.22, linRGB(0.12, 0.13, 0.15), METAL);
  k.b(xe, vh / 2 + 0.4, zb1 + 0.1, vw - 0.5, vh - 0.8, 0.12, linRGB(1, 0.93, 0.78), glow(1.4, 0.2));   // lit lobby back wall (reads through the glass)
  k.b(xe, vh - 0.15, zb1 + vd / 2, vw - 0.8, 0.1, vd - 0.8, WARM, glow(2.6, 0.3));              // ceiling light
  k.b(xe - 1.2, 0.8, zb1 + 2.2, 3.4, 1.1, 0.9, WHITE, MATTE);                                   // reception desk
  k.b(xe - 1.2, 0.5, zb1 + 2.2 + 0.46, 3.4, 0.9, 0.06, V.band, MATTE);
  k.b(xe - 1.6, 1.5, zb1 + 2.0, 0.7, 0.45, 0.06, linRGB(0.5, 0.8, 1), glow(2.4, 0));            // monitor
  for (const sx of [1, 2, 3]) k.b(xe + vw / 2 - 0.9, 0.45, zb1 + 1.2 + sx * 1.0, 0.8, 0.5, 0.7, V.band, MATTE);   // waiting chairs
  k.cyl(xe - vw / 2 + 0.9, 0.7, zb1 + 3.9, 0.7, 1.0, linRGB(0.12, 0.45, 0.16));
  // marquise
  const mz0 = zb1, mz1 = zb1 + vd + 2.6;
  k.b(xe, vh + 0.15, (mz0 + mz1) / 2, vw + 2.4, 0.3, mz1 - mz0, WHITE, MATTE);
  k.b(xe, vh + 0.55, mz1 - 0.1, vw + 2.4, 1.0, 0.3, V.band, MATTE);
  k.b(xe, vh + 0.5, mz1 + 0.05, vw + 2.6, 0.12, 0.12, linRGB(1, 1, 1), glow(3, 1));              // lit edge
  for (const sx of [-1, 1]) { k.cyl(xe + sx * (vw / 2 + 0.8), vh / 2, mz1 - 0.5, 0.42, vh, WHITE); k.solid(xe + sx * (vw / 2 + 0.8), 0, mz1 - 0.5, 0.5, vh, 0.5); }
  k.solid(xe, 0, zb1 + vd / 2, vw, vh + 0.3, vd);
  k.sign(name, st('#ffffff', { bg: '#0b3b3a', glow: '#7dffe0' }), xe, vh + 0.55, mz1 + 0.18, 0.78, { maxW: vw + 1.6, glow: 2.2 });
  cross(k, xe, vh + 2.5, mz0 + 2, 2.6, V.cross, 0);
  for (const sx of [-1, 1]) k.b(xe + sx * 0.9, vh + 2.5, mz0 + 2, 0.1, 2.2, 0.1, MET, METAL);
  k.lit(xe, zb1 + vd + 3, 22, [1, 0.95, 0.85]);
  // pedestrian walk from the street to the entrance + accessibility ramp (steps of a ramp, rails, yellow edge)
  k.b(xe, 0.185, (mz1 + ld / 2) / 2, vw + 1.0, 0.05, ld / 2 - mz1, PAVE, MATTE);
  const rx = xe - vw / 2 - 1.8;
  for (let i = 0; i < 4; i++) k.b(rx, 0.2 + i * 0.06, mz1 + 2.5 - i * 1.7, 2.2, 0.1 + i * 0.12, 1.7, linRGB(0.72, 0.72, 0.7), MATTE);
  k.b(rx - 1.2, 0.7, mz1 - 1, 0.07, 0.9, 7.2, MET, METAL); k.b(rx + 1.2, 0.7, mz1 - 1, 0.07, 0.9, 7.2, MET, METAL);
  k.b(rx, 0.38, mz1 + 3.5, 2.2, 0.03, 0.15, YEL, MATTE);

  // ----- ambulance bay: covered canopy + treatment door + drive from the street
  const ch = 4.8;
  k.b(xa, ch + 0.25, zb1 + bayLen / 2, V.bayW + 1, 0.5, bayLen, WHITE, MATTE);
  k.b(xa, ch + 0.7, zb1 + bayLen - 0.1, V.bayW + 1, 1.0, 0.3, RED, glow(1.2, 1));
  k.sign('EMERGENCY', st('#ffffff', { bg: '#c81e1e', glow: '#ff6a6a' }), xa, ch + 0.7, zb1 + bayLen + 0.1, 0.8, { maxW: V.bayW, glow: 2.4 });
  for (const sx of [-1, 1]) {
    k.b(xa + sx * (V.bayW / 2), ch / 2, zb1 + bayLen - 0.6, 0.45, ch, 0.45, WHITE, MATTE);
    for (let i = 0; i < 4; i++) k.b(xa + sx * (V.bayW / 2), 0.7 + i * 1.2, zb1 + bayLen - 0.6, 0.5, 0.45, 0.5, RED, MATTE);
    k.solid(xa + sx * (V.bayW / 2), 0, zb1 + bayLen - 0.6, 0.5, ch, 0.5);
  }
  k.b(xa, 1.7, zb1 + 0.12, 3.8, 3.4, 0.2, WHITE, MATTE);                                          // double door
  k.b(xa, 1.6, zb1 + 0.24, 3.4, 3.0, 0.08, V.band, MATTE);
  k.b(xa, 1.6, zb1 + 0.29, 0.1, 3.0, 0.08, WHITE, MATTE);
  k.b(xa, 3.9, zb1 + 0.3, 1.4, 0.3, 0.2, RED, glow(3.5, 0));                                       // red lamp
  cross(k, xa, 2.2, zb1 + 0.32, 1.1, RED, 0);
  k.b(xa, ch - 0.15, zb1 + bayLen / 2, V.bayW - 0.8, 0.1, bayLen - 1, WARM, glow(2.8, 0.2));      // under-canopy light
  k.lit(xa, zb1 + 5, 20, [1, 0.9, 0.78]);
  bayFloor(k, xa, zbay, V.bayW, ld / 2 - 0.4);

  // ----- parking forecourt with painted stalls (+ accessible stall)
  const px0 = -lw / 2 + 3, px1 = xa - V.bayW / 2 - 2.2, pz0 = zb1 + 9, pz1 = ld / 2 - 2.5;
  if (px1 - px0 > 8 && pz1 - pz0 > 8) {
    k.b((px0 + px1) / 2, 0.19, (pz0 + pz1) / 2, px1 - px0, 0.06, pz1 - pz0, ASPH, MATTE);
    const walk0 = xe - vw / 2 - 3.4, walk1 = xe + vw / 2 + 1.5;                                    // keep the path to the door clear
    const rows = [pz0 + 0.4, pz1 - 5.6];
    let n = 0, acc = false;
    for (const zr of rows) for (let x = px0 + 0.6; x + 2.7 < px1; x += 2.7) {
      if (x + 2.7 > walk0 && x < walk1) continue;
      k.b(x, 0.235, zr + 2.5, 0.12, 0.02, 5.0, WHITE, MATTE); n++;
      if (!acc && zr === rows[0] && x > walk1) { acc = true; k.b(x + 1.35, 0.24, zr + 2.5, 2.2, 0.02, 2.2, BLUE, MATTE); k.b(x + 1.35, 0.26, zr + 2.5, 0.7, 0.02, 1.2, WHITE, MATTE); }
    }
    k.b((px0 + px1) / 2, 0.24, (pz0 + pz1) / 2, px1 - px0, 0.02, 0.2, YEL, MATTE);
    for (const x of [px0 + 3, px1 - 3]) lamp(k, x, (pz0 + pz1) / 2, x < 0 ? 1 : -1);
    void n;
  }
  lamp(k, xe + vw / 2 + 4, mz1 + 1.5, -1);

  // ----- street pylon, lawn, trees
  k.b(-lw / 2 + 3.2, 2.0, ld / 2 - 3, 0.9, 4.0, 4.2, WHITE, MATTE);
  k.sign(name, st('#ffffff', { bg: '#0b3b3a', glow: '#7dffe0' }), -lw / 2 + 3.2, 2.7, ld / 2 - 3 + 2.15, 1.0, { maxW: 3.8, glow: 1.6 });
  k.sign('24 H EMERGENCY', st('#ffffff', { bg: '#c81e1e' }), -lw / 2 + 3.2, 1.4, ld / 2 - 3 + 2.15, 0.6, { maxW: 3.4, glow: 1.4 });
  cross(k, -lw / 2 + 3.2, 4.8, ld / 2 - 3 + 2.15, 1.5, V.cross, 0);
  k.b(0, 0.185, -ld / 2 + 3.5, lw - 2, 0.05, 7, LAWN, [0, 0, 0.9, 0]);                         // lawn behind
  k.b(bx1 + (lw / 2 - bx1) / 2 + 0.5, 0.185, zc, Math.max(1, lw / 2 - bx1 - 1.5), 0.05, V.bd + 2, LAWN, [0, 0, 0.9, 0]);
  for (let i = 0; i < V.trees; i++) k.tree(-lw / 2 + 4 + rng() * (lw - 8), -ld / 2 + 2.5 + rng() * 4, 0.9 + rng() * 0.4);
  k.tree(lw / 2 - 2.5, zc, 1.0); k.tree(-lw / 2 + 2.5, zb0, 1.0);

  // registry
  const bay = bayData(T, xa, zbay);
  const door = { x: T.X(xa, zb1 + 0.7), y: 0.16, z: T.Z(xa, zb1 + 0.7) };
  register({ name, type: V.type, key, x: R.cx, z: R.cz, yaw: T.yaw, bay, door, verts: (k.D.pos.n + k.S.pos.n + k.G.pos.n) - v0, front: { x: T.X(xe, zb1 + vd + 4), z: T.Z(xe, zb1 + vd + 4) } });
  void lotRef;
}

// ---------------------------------------------------------------------------
// Bay for an existing hospital building: the caller built a canopy centred
// at local (0, zbay); we add the drive, markings, signs and register it.
// T: frame of the hospital block. ground: the hospital sits on grass, so the
// drive is raised asphalt.
// ---------------------------------------------------------------------------
export function hospitalBay(K, A, R, face, name, zbay, lotMode = false) {
  const T = frame(R, face), k = kit(K, A, T);
  const v0 = k.D.pos.n;
  if (lotMode) bayFloor(k, 0, zbay, 9, Math.min(zbay + 7.2, T.ld / 2 - 0.3), 3.8);
  else bayFloor(k, 0, zbay, 10, T.ld / 2 - 0.4, 4.6);
  const bay = bayData(T, 0, zbay);
  register({ name, type: 'Hospital', key: 'hospital', x: R.cx, z: R.cz, yaw: T.yaw, bay, door: { x: T.X(0, zbay - 6.5), y: 0.16, z: T.Z(0, zbay - 6.5) }, verts: k.D.pos.n - v0, front: { x: T.X(0, zbay + 3), z: T.Z(0, zbay + 3) } });
}

// ---------------------------------------------------------------------------
// Paramedic crew: pooled medics + stretcher fetch the victim from the bay
// and take them through the ambulance door. Self-driven (rAF) so it also
// finishes after the mission that triggered it ended.
// ---------------------------------------------------------------------------
const SM = new THREE.MeshStandardMaterial({ color: 0xe8eef0, roughness: 0.7 }), SF = new THREE.MeshStandardMaterial({ color: 0x9aa4ad, roughness: 0.4, metalness: 0.6 });
const SB = new THREE.MeshStandardMaterial({ color: 0x1f6fb5, roughness: 0.8 });
const G_MAT = new THREE.BoxGeometry(0.72, 0.14, 1.95), G_FR = new THREE.BoxGeometry(0.1, 0.55, 1.7), G_BL = new THREE.BoxGeometry(0.76, 0.17, 1.0);
const SLOTS = [];
const LAB = [];
function labcoats() {
  if (LAB.length) return LAB;
  for (let n = 0; n < 12 && LAB.length < 3; n++) { const S = lookOf('civ', 'tech', { n }); if (S.role === 'labcoat') LAB.push(S); }
  if (!LAB.length) LAB.push(lookOf('civ', 'tech', { n: 0 }));
  return LAB;
}
function makeSlot(ctx) {
  const A = ctx.actors, L = labcoats();
  const med = [0, 1].map((i) => { const c = A.civilian({ style: 'tech' }); dressRig(c.rig, L[i % L.length]); c.inside = true; c.group.visible = false; c.mode = 'idle'; return c; });
  const pat = A.civilian({ style: 'victim' }); pat.inside = true; pat.group.visible = false; pat.mode = 'carried'; pat.group.rotation.order = 'YXZ';
  const str = new THREE.Group();
  const m = new THREE.Mesh(G_MAT, SM); m.position.y = 0.92; const fr = new THREE.Mesh(G_FR, SF); fr.position.y = 0.5; const bl = new THREE.Mesh(G_BL, SB); bl.position.set(0, 1.03, 0.4);
  str.add(m, fr, bl); str.visible = false; ctx.scene.add(str);
  return { actors: A, med, pat, str, job: null };
}
const _tmp = new THREE.Vector3();
let raf = 0, last = 0;

function setPos(ctx, a, x, z, y) { a.position.set(x, y + 1.1, z); }
function faceTo(a, dx, dz) { if (dx * dx + dz * dz > 1e-4) a.group.rotation.y = Math.atan2(-dx, -dz); }

function stepJob(s, dt) {
  const j = s.job, ctx = j.ctx, U = j.unit, y = U.bay.y;
  j.t += dt;
  const B = U.bay, Dr = U.door, WALK = 3.0;
  const dist = Math.hypot(B.x - Dr.x, B.z - Dr.z), tw = dist / WALK;
  const place = (u, hold) => {            // stretcher at fraction u of the door->bay line, medics fore and aft
    const px = Dr.x + (B.x - Dr.x) * u, pz = Dr.z + (B.z - Dr.z) * u;
    let dx = (B.x - Dr.x) / dist, dz = (B.z - Dr.z) / dist; if (hold < 0) { dx = -dx; dz = -dz; }
    s.str.position.set(px, y, pz); s.str.rotation.y = Math.atan2(dx, dz);
    setPos(ctx, s.med[0], px + dx * 1.45, pz + dz * 1.45, y); setPos(ctx, s.med[1], px - dx * 1.45, pz - dz * 1.45, y);
    faceTo(s.med[0], dx, dz); faceTo(s.med[1], dx, dz);
    return [dx, dz];
  };
  if (j.t < tw) { place(j.t / tw, 1); }
  else if (j.t < tw + 1.8) {
    place(1, 1);
    if (j.t > tw + 0.8 && !j.loaded) {
      j.loaded = true; const v = j.victim; v.group.visible = false;
      s.pat.group.visible = true; s.pat.inside = true; s.pat.mode = 'carried';
    }
  } else if (j.t < tw * 2 + 1.8) {
    const [dx, dz] = place(1 - (j.t - tw - 1.8) / tw, -1);
    void dx; void dz;
  } else {
    s.med.forEach((a) => { a.group.visible = false; }); s.pat.group.visible = false; s.str.visible = false;
    ctx.mgr?.ui?.toast('PATIENT ADMITTED', `${U.name} has the patient.`, 'rescue');
    s.job = null; return;
  }
  if (j.loaded) {                                        // patient lies on the stretcher
    const f = s.str.rotation.y;
    s.pat.position.set(s.str.position.x, y + 1.22, s.str.position.z);
    s.pat.group.rotation.set(Math.PI / 2, f, 0);
  }
}
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  let busy = false;
  for (const s of SLOTS) if (s.job) { stepJob(s, dt); busy = busy || !!s.job; }
  raf = busy ? requestAnimationFrame(loop) : 0;
}
// test hook: advance the crews manually
export const crewStep = (dt) => { for (const s of SLOTS) if (s.job) stepJob(s, dt); };
export const crewBusy = () => SLOTS.some((s) => s.job);

export function crewDeliver(ctx, unit, victim) {
  if (!ctx.actors || !unit) return false;
  let s = SLOTS.find((q) => q.actors === ctx.actors && !q.job);
  if (!s) { if (SLOTS.filter((q) => q.actors === ctx.actors).length >= 2) return false; s = makeSlot(ctx); SLOTS.push(s); }
  const U = unit;
  s.str.visible = true; s.med.forEach((a) => { a.group.visible = true; a.inside = true; a.mode = 'idle'; });
  s.pat.group.visible = false;
  s.job = { ctx, unit: U, victim, t: 0, loaded: false };
  // the victim waits on the bay beside the landing spot
  victim.group.rotation.set(0, 0, 0);
  victim.position.set(U.bay.x + U.bay.normal.z * 1.6 - U.bay.normal.x * 0.4, U.bay.y + 1.0, U.bay.z - U.bay.normal.x * 1.6 - U.bay.normal.z * 0.4);
  stepJob(s, 0);
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); }
  return true;
}
void _tmp;

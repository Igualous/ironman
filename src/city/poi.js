import * as THREE from 'three';
import { rectPts, polyPts, linRGB, lin } from './geobuf.js';
import { STYLE } from './facade.js';
import { buildHealthUnit, hospitalBay } from './health.js';

// ---------------------------------------------------------------------------
// Points of interest: one bespoke builder per landmark type. They claim a
// whole block (see districts.js) and give the skyline recognisable shapes:
// arena bowl, rail terminal vault, observation needle, broadcast mast,
// refinery columns, hospital helipad, campus clock tower...
// ---------------------------------------------------------------------------
const MATTE = [0, 0.05, 0.85, 0], METAL = [0, 0.8, 0.35, 0], GLASS = [0.3, 0.85, 0.08, 0];
const glow = (e, night = 1) => [e, 0, 0.5, night];

export function buildPOI(K, A, b) {
  const s = b.sidewalk;
  const R = { x0: b.x0 + s, x1: b.x1 - s, z0: b.z0 + s, z1: b.z1 - s };
  R.cx = (R.x0 + R.x1) / 2; R.cz = (R.z0 + R.z1) / 2; R.w = R.x1 - R.x0; R.d = R.z1 - R.z0;
  const lot = { ...R, front: { n: true, s: true, e: true, w: true }, block: b };
  const { S, D } = K.chunkOf(R.cx, R.cz);
  const G = K.glassOf(R.cx, R.cz);
  const C = K.C, rng = K.rng, col = K.colliders;
  const box = (x, y, z, w, h, d, c, det = MATTE, ry = 0) => D.add('box', x, y, z, w, h, d, c, det, ry);
  const solid = (x, y0, z, w, h, d, tag = 'building') => col.addBox(x, y0, z, w, h, d, tag);
  const shell = (pts, y0, y1, Af, opts) => S.prism(pts, y0, y1, Af, opts);
  const face = A.mainFace(lot);
  const name = b.poi.name;
  const key = b.poi.key;
  const lit = (x, z, r = 14, c = [1, 0.85, 0.6]) => K.lights.push({ x, z, r, c });
  const st = (fg, extra = {}) => ({ fg, weight: 900, ...extra });
  K.poiInfo.push({ key, name, x: R.cx, z: R.cz });

  switch (key) {
    case 'mall': {
      const H = 21;
      const sh = A.shopPodium(R, ['n', 's', 'e', 'w'], 'commercial', { SH: 5.6, minUnit: 10 });
      const Af = K.fac(STYLE.ribbon, 5, 5, linRGB(0.78, 0.76, 0.72), { baseY: sh, litBias: 0.5 });
      shell(rectPts(R.cx, R.cz, R.w, R.d), sh, H, Af);
      solid(R.cx, sh, R.cz, R.w, H - sh, R.d);
      // glass atrium vault along the long axis + two drum entrances
      const along = R.w >= R.d;
      G.add('vault', R.cx, H, R.cz, along ? R.w * 0.7 : R.d * 0.7, 16, 18, linRGB(0.5, 0.62, 0.7), GLASS, along ? 0 : Math.PI / 2);
      for (let i = -3; i <= 3; i++) box(R.cx + (along ? i * R.w * 0.1 : 0), H + 4, R.cz + (along ? 0 : i * R.d * 0.1), along ? 0.4 : 18.4, 8.2, along ? 18.4 : 0.4, C.metal, METAL);
      for (const sgn of [-1, 1]) {
        const x = R.cx + (along ? sgn * R.w * 0.42 : 0), z = R.cz + (along ? 0 : sgn * R.d * 0.42);
        D.add('cyl20', x, H + 5, z, 14, 10, 14, linRGB(0.3, 0.38, 0.44), GLASS);
        D.add('cyl20', x, H + 10.3, z, 15, 0.6, 15, C.metal, METAL);
        solid(x, H, z, 11, 10, 11);
      }
      // corner jumbotrons + lettering
      for (const [fx, fz, yaw] of [[R.x0, R.z0, -Math.PI * 0.75], [R.x1, R.z0, Math.PI * 0.75], [R.x1, R.z1, Math.PI / 4], [R.x0, R.z1, -Math.PI / 4]]) {
        K.screens.quad(fx + Math.sin(yaw) * 1.5, 14, fz + Math.cos(yaw) * 1.5, 12, 7, yaw);
        box(fx, 14, fz, 13, 8, 2.2, C.dark, METAL, yaw);
      }
      for (const f of ['n', 's', 'e', 'w']) A.faceSign(R, f, name, st('#ffffff', { glow: '#ffb84d' }), H - 4.5, 3.6, { glow: 2.2 });
      K.roofGear(D, R.cx, R.cz, R.w * 0.8, R.d * 0.8, H, 6, true);
      K.roofs.push({ x: R.cx, y: H, z: R.cz });
      break;
    }
    case 'stadium': {
      const rx = R.w / 2 - 2, rz = R.d / 2 - 2, n = 36;
      const Hs = 30;
      const Af = K.fac(STYLE.garage, 5, 6, linRGB(0.82, 0.82, 0.84), { litBias: 0.6 });
      // outer concourse wall as sector prisms; stepped seating rings inside
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
        const P = (a, k) => [R.cx + Math.cos(a) * rx * k, R.cz + Math.sin(a) * rz * k];
        shell([P(a0, 1), P(a1, 1), P(a1, 0.9), P(a0, 0.9)], 0, Hs, Af);
        const am = (a0 + a1) / 2;
        const [mx, mz] = P(am, 0.95);
        solid(mx, 0, mz, rx * 0.15, Hs, rz * 0.15);
        for (let t = 0; t < 7; t++) {
          const k = 0.9 - t * 0.06;
          const [sx, sz] = P(am, k);
          const ang = -am + Math.PI / 2;
          D.add('box', sx, (Hs - 3 - t * 3.6) / 2, sz, 2 * Math.PI * Math.min(rx, rz) * k / n + 0.6, Hs - 3 - t * 3.6, rx * 0.06, t % 2 ? linRGB(0.75, 0.12, 0.12) : linRGB(0.5, 0.5, 0.52), MATTE, ang);
        }
        // roof canopy segment
        const [cx2, cz2] = P(am, 0.86);
        D.add('box', cx2, Hs + 3, cz2, 2 * Math.PI * Math.min(rx, rz) * 0.92 / n + 0.8, 0.5, rx * 0.26, linRGB(0.9, 0.9, 0.92), METAL, -am + Math.PI / 2);
      }
      // the pitch
      D.add('box', R.cx, 0.3, R.cz, rx * 1.05, 0.1, rz * 1.0, linRGB(0.08, 0.3, 0.06), [0, 0, 0.9, 0]);
      for (const [w, d, x, z] of [[rx * 1.0, 0.2, 0, -rz * 0.48], [rx * 1.0, 0.2, 0, rz * 0.48], [0.2, rz * 0.96, -rx * 0.5, 0], [0.2, rz * 0.96, rx * 0.5, 0], [0.2, rz * 0.96, 0, 0]]) box(R.cx + x, 0.36, R.cz + z, w, 0.02, d, linRGB(0.9, 0.9, 0.9), [0.2, 0, 0.6, 0]);
      D.add('ring', R.cx, 0.37, R.cz, rz * 0.3, rz * 0.3, 1, linRGB(0.9, 0.9, 0.9), [0.2, 0, 0.6, 0], 0, Math.PI / 2);
      solid(R.cx, 0, R.cz, rx * 1.05, 0.35, rz, 'ground');
      // floodlight masts
      for (const a of [0.6, 2.55, 3.75, 5.7]) {
        const x = R.cx + Math.cos(a) * rx * 1.02, z = R.cz + Math.sin(a) * rz * 1.02;
        box(x, 26, z, 1.2, 52, 1.2, C.metal, METAL);
        box(x, 52, z, 7, 4, 1, linRGB(1, 1, 0.95), glow(6), -a + Math.PI / 2);
        solid(x, 0, z, 1.2, 52, 1.2);
        K.beacons.push(new THREE.Vector3(x, 54.5, z));
      }
      // LED ribbon around the outside + name
      K.screens.band(R.cx, R.cz, Math.min(rx, rz) * 1.005, Hs - 8, Hs - 3, 0, Math.PI * 2, 0.3, 64);
      for (const f of ['n', 's']) A.faceSign(R, f, name, st('#ffd23f', { glow: '#ffae00' }), Hs + 6, 6, { glow: 2.6 });
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; lit(R.cx + Math.cos(a) * (rx + 8), R.cz + Math.sin(a) * (rz + 8), 18); }
      lit(R.cx, R.cz, 60, [0.9, 0.95, 1]);
      break;
    }
    case 'hospital': {
      // wings sit behind an 18 m forecourt on the main face so the ambulance bay is open ground (health.js)
      const Rh = { ...R }; { const I = 18; if (face === 'n') Rh.z0 += I; else if (face === 's') Rh.z1 -= I; else if (face === 'w') Rh.x0 += I; else Rh.x1 -= I; Rh.cx = (Rh.x0 + Rh.x1) / 2; Rh.cz = (Rh.z0 + Rh.z1) / 2; Rh.w = Rh.x1 - Rh.x0; Rh.d = Rh.z1 - Rh.z0; }
      const Af = K.fac(STYLE.office, 3.8, 3, linRGB(0.88, 0.88, 0.86), { litBias: 0.55 });
      const H = 48;
      const along = Rh.w >= Rh.d;
      const wing = (cx, cz, w, d, h) => { shell(rectPts(cx, cz, w, d), 0, h, Af); solid(cx, 0, cz, w, h, d); K.parapet(D, rectPts(cx, cz, w, d), h, 1.1); };
      const ww = along ? Rh.w * 0.22 : Rh.w * 0.9, wd = along ? Rh.d * 0.9 : Rh.d * 0.22;
      wing(Rh.cx - (along ? Rh.w * 0.34 : 0), Rh.cz - (along ? 0 : Rh.d * 0.34), ww, wd, H);
      wing(Rh.cx + (along ? Rh.w * 0.34 : 0), Rh.cz + (along ? 0 : Rh.d * 0.34), ww, wd, H * 0.8);
      wing(Rh.cx, Rh.cz, along ? Rh.w * 0.5 : Rh.w * 0.4, along ? Rh.d * 0.4 : Rh.d * 0.5, H * 0.6);
      // red crosses on all four faces of the main wing + name
      {
        const x = Rh.cx - (along ? Rh.w * 0.34 : 0), z = Rh.cz - (along ? 0 : Rh.d * 0.34);
        for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const px = x + nx * (ww / 2 + 0.25), pz = z + nz * (wd / 2 + 0.25);
          const ry = nx ? Math.PI / 2 : 0;
          box(px, H - 7, pz, 6, 2, 0.4, linRGB(1, 0.1, 0.1), glow(4, 0), ry);
          box(px, H - 7, pz, 2, 6, 0.4, linRGB(1, 0.1, 0.1), glow(4, 0), ry);
        }
      }
      A.faceSign(Rh, face, name, st('#ffffff', { bg: '#1f5fa8' }), 12, 2.6, { glow: 1.8 });
      // emergency canopy + ambulance bay
      const fx = face === 'e' ? R.x1 - 8 : face === 'w' ? R.x0 + 8 : R.cx, fz = face === 's' ? R.z1 - 8 : face === 'n' ? R.z0 + 8 : R.cz;
      box(fx, 5, fz, 16, 0.6, 12, linRGB(0.9, 0.9, 0.9), METAL);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(fx + sx * 7, 2.5, fz + sz * 5, 0.5, 5, 0.5, C.metal, METAL);
      A.sign('EMERGENCY', st('#ffffff', { bg: '#c81e1e' }), fx, 5.9, fz + (face === 's' ? 6.1 : -6.1), 1.0, face === 's' ? 0 : Math.PI, { maxW: 10, glow: 3 });
      hospitalBay(K, A, R, face, name, (face === 'e' || face === 'w' ? R.w : R.d) / 2 - 8);   // drive, markings, signs + registry entry (health.js)
      K.helipad(D, Rh.cx - (along ? Rh.w * 0.34 : 0), Rh.cz - (along ? 0 : Rh.d * 0.34), H, Math.min(ww, wd) * 0.8);
      K.roofs.push({ x: Rh.cx - (along ? Rh.w * 0.34 : 0), y: H, z: Rh.cz - (along ? 0 : Rh.d * 0.34), helipad: true });
      break;
    }
    case 'healthPost': case 'urgentCare': case 'medCenter':
      buildHealthUnit(K, A, R, face, key, name);
      break;
    case 'university': {
      // classic halls around a quad + clock tower + domed library
      const Af = K.fac(STYLE.classic, 4, 3.4, linRGB(0.72, 0.58, 0.44), { litBias: 0.3 });
      const t = Math.min(16, R.w * 0.2, R.d * 0.2);
      const halls = [[R.cx, R.z0 + t / 2, R.w - 4, t], [R.x0 + t / 2, R.cz + t / 2, t, R.d - t - 4], [R.x1 - t / 2, R.cz + t / 2, t, R.d - t - 4]];
      for (const [x, z, w, d] of halls) {
        const h = 16 + rng() * 6;
        shell(rectPts(x, z, w, d), 0, h, Af); solid(x, 0, z, w, h, d);
        D.add('gable', x, h, z, w >= d ? w : d, 4.5, w >= d ? d + 1 : w + 1, linRGB(0.22, 0.25, 0.28), MATTE, w >= d ? 0 : Math.PI / 2);
      }
      // lawn + paths
      box(R.cx, 0.2, R.cz + t / 2, R.w - 2 * t - 4, 0.1, R.d - t - 6, linRGB(0.09, 0.22, 0.05), [0, 0, 0.95, 0]);
      box(R.cx, 0.27, R.cz + t / 2, 3, 0.02, R.d - t - 6, linRGB(0.55, 0.5, 0.42), MATTE);
      box(R.cx, 0.27, R.cz + t / 2, R.w - 2 * t - 4, 0.02, 3, linRGB(0.55, 0.5, 0.42), MATTE);
      // clock tower
      const tx = R.cx, tz = R.z0 + t / 2;
      shell(rectPts(tx, tz, 8, 8), 0, 52, Af); solid(tx, 0, tz, 8, 52, 8);
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        D.add('cyl20', tx + Math.sin(yaw) * 4.05, 44, tz + Math.cos(yaw) * 4.05, 5, 0.2, 5, linRGB(0.95, 0.92, 0.8), glow(1.4), yaw + Math.PI / 2, 0, Math.PI / 2);
      }
      D.add('cone4', tx, 58, tz, 9, 12, 9, linRGB(0.2, 0.35, 0.3), METAL);
      // domed library on the quad
      D.add('cyl20', R.cx, 6, R.cz + R.d * 0.25, 22, 12, 22, linRGB(0.75, 0.7, 0.62), MATTE);
      D.add('dome', R.cx, 12, R.cz + R.d * 0.25, 22, 12, 22, linRGB(0.3, 0.45, 0.4), METAL);
      solid(R.cx, 0, R.cz + R.d * 0.25, 18, 16, 18);
      for (let i = 0; i < 6; i++) K.roofTrees.push({ x: R.cx + (rng() - 0.5) * (R.w - 2 * t - 10), y: 0.25, z: R.cz + t / 2 + (rng() - 0.5) * (R.d - t - 14), scale: 1 + rng() * 0.3, rot: rng() * 6 });
      A.faceSign(R, face, name, st('#f4e8c8', { font: 'Georgia, serif', weight: 700 }), 6, 1.8, { glow: 0.8 });
      break;
    }
    case 'museum': {
      // neoclassical temple front + a modern glass wing
      const Af = K.fac(STYLE.classic, 6, 4, linRGB(0.85, 0.82, 0.75), { litBias: 0.15 });
      const w = R.w * 0.62, d = R.d * 0.6, H = 20;
      const cx = R.cx - R.w * 0.14, cz = R.cz;
      // stairs (stepped plinth)
      for (let i = 0; i < 5; i++) box(cx, 0.3 + i * 0.4, cz, w + 10 - i * 1.5, 0.6, d + 10 - i * 1.5, linRGB(0.8, 0.78, 0.72), MATTE);
      solid(cx, 0, cz, w + 6, 2, d + 6, 'ground');
      shell(rectPts(cx, cz, w, d), 2, H, Af); solid(cx, 2, cz, w, H - 2, d);
      // colonnade + pediment facing the main street
      const alongX = face === 'n' || face === 's';
      const nn = face === 's' || face === 'e' ? 1 : -1;
      const cols = 8;
      for (let i = 0; i < cols; i++) {
        const t = -0.5 + (i + 0.5) / cols;
        const x = alongX ? cx + t * w : cx + nn * (w / 2 + 3), z = alongX ? cz + nn * (d / 2 + 3) : cz + t * d;
        D.add('cyl12', x, 2 + 7.5, z, 1.6, 15, 1.6, linRGB(0.88, 0.86, 0.8), MATTE);
      }
      const px = alongX ? cx : cx + nn * (w / 2 + 3), pz = alongX ? cz + nn * (d / 2 + 3) : cz;
      box(px, 17.6, pz, alongX ? w + 2 : 6, 1.4, alongX ? 6 : d + 2, linRGB(0.85, 0.83, 0.77), MATTE);
      D.add('gable', px, 18.3, pz, alongX ? w + 2 : d + 2, 5, 6.2, linRGB(0.85, 0.83, 0.77), MATTE, alongX ? 0 : Math.PI / 2);
      D.add('gable', cx, H, cz, alongX ? w : d, 5, alongX ? d : w, linRGB(0.5, 0.55, 0.58), METAL, alongX ? 0 : Math.PI / 2);
      // modern wing: tilted glass box
      const gx = R.cx + R.w * 0.33, gz = R.cz;
      G.add('box', gx, 9, gz, R.w * 0.26, 18, R.d * 0.5, linRGB(0.5, 0.62, 0.7), GLASS, 0.15);
      box(gx, 18.3, gz, R.w * 0.27, 0.6, R.d * 0.51, C.metal, METAL, 0.15);
      solid(gx, 0, gz, R.w * 0.22, 18, R.d * 0.45);
      // sculpture in the forecourt + banners
      D.add('torus', R.cx + R.w * 0.3, 6, R.cz + nn * R.d * 0.38, 7, 7, 8, linRGB(0.8, 0.4, 0.15), METAL, 0.7, 0.3);
      A.faceSign({ ...R, cx, x0: cx - w / 2, x1: cx + w / 2 }, face, name, st('#2a2a2a', { font: 'Georgia, serif', weight: 600 }), 16.4, 1.1, { glow: 0.3, night: 0.6 });
      K.flags.push(...A.flagRow({ cx, cz, x0: cx - w / 2 - 4, x1: cx + w / 2 + 4, z0: cz - d / 2 - 4, z1: cz + d / 2 + 4, w: w + 8, d: d + 8 }, face, 9, 4));
      break;
    }
    case 'station': {
      const along = R.w >= R.d;
      const L = along ? R.w - 4 : R.d - 4, Wd = along ? R.d * 0.42 : R.w * 0.42;
      const hx = R.cx, hz = R.cz - (along ? R.d * 0.25 : 0), hx2 = along ? hx : R.cx - R.w * 0.25;
      const cx = along ? hx : hx2, cz = along ? hz : R.cz;
      // headhouse
      const Af = K.fac(STYLE.classic, 5, 4, linRGB(0.7, 0.55, 0.42), { litBias: 0.4 });
      const hw = along ? L : Wd, hd = along ? Wd : L;
      shell(rectPts(cx, cz, hw, hd), 0, 18, Af); solid(cx, 0, cz, hw, 18, hd);
      // the great train shed vault over the platforms
      const vx = along ? R.cx : R.cx + R.w * 0.2, vz = along ? R.cz + R.d * 0.2 : R.cz;
      const vw = along ? L : R.w * 0.55, vd = along ? R.d * 0.55 : L;
      G.add('vault', vx, 10, vz, along ? vw : vd, along ? vd : vw, along ? vd : vw, linRGB(0.45, 0.55, 0.6), GLASS, along ? 0 : Math.PI / 2);
      for (let i = 0; i <= 10; i++) {
        const t = -0.5 + i / 10;
        D.add('ring', vx + (along ? t * vw : 0), 10, vz + (along ? 0 : t * vd), along ? vd : vw, along ? vd : vw, 1.2, C.dark, METAL, along ? Math.PI / 2 : 0, 0, along ? 0 : 0);
      }
      for (const sgn of [-1, 1]) box(vx + (along ? 0 : sgn * vw / 2), 5, vz + (along ? sgn * vd / 2 : 0), along ? vw : 1, 10, along ? 1 : vd, linRGB(0.6, 0.5, 0.4), MATTE);
      solid(vx, 9, vz, along ? vw : vw, 1, along ? vd : vd, 'deck');
      // platforms, tracks and a parked train
      for (let p = 0; p < 3; p++) {
        const o = (-1 + p) * (along ? vd : vw) * 0.3;
        const px = vx + (along ? 0 : o), pz = vz + (along ? o : 0);
        box(px, 0.6, pz, along ? vw - 4 : 4, 1.0, along ? 4 : vd - 4, linRGB(0.55, 0.55, 0.52), MATTE);
        for (const r of [-1, 1]) box(px + (along ? 0 : r * 4.2), 0.25, pz + (along ? r * 4.2 : 0), along ? vw : 0.15, 0.2, along ? 0.15 : vd, linRGB(0.5, 0.45, 0.4), METAL);
        if (p !== 1) {
          for (let c = 0; c < 4; c++) {
            const t = -0.38 + c * 0.25;
            const tx = px + (along ? t * vw : 4.2 * (p ? 1 : -1)), tz = pz + (along ? 4.2 * (p ? 1 : -1) : t * vd);
            box(tx, 2.4, tz, along ? vw * 0.23 : 3.2, 3.6, along ? 3.2 : vd * 0.23, p ? linRGB(0.85, 0.85, 0.82) : linRGB(0.15, 0.35, 0.6), METAL);
            box(tx, 2.8, tz, along ? vw * 0.22 : 3.25, 0.9, along ? 3.25 : vd * 0.22, linRGB(0.1, 0.12, 0.14), [0.4, 0.8, 0.1, 1]);
          }
        }
      }
      // clock + name
      {
        const fy = { n: Math.PI, s: 0, e: Math.PI / 2, w: -Math.PI / 2 }[face];
        const ox = face === 'e' ? hw / 2 + 0.2 : face === 'w' ? -hw / 2 - 0.2 : 0, oz = face === 's' ? hd / 2 + 0.2 : face === 'n' ? -hd / 2 - 0.2 : 0;
        D.add('cyl20', cx + ox, 14, cz + oz, 4.4, 0.3, 4.4, linRGB(0.95, 0.92, 0.8), glow(1.5), fy + Math.PI / 2, 0, Math.PI / 2);
      }
      A.faceSign({ cx, cz, x0: cx - hw / 2, x1: cx + hw / 2, z0: cz - hd / 2, z1: cz + hd / 2, w: hw, d: hd }, face, name, st('#ffe9b8', { font: 'Georgia, serif', weight: 700 }), 10, 2.2, { glow: 1.8 });
      for (let i = 0; i < 6; i++) lit(vx + (along ? (-0.5 + i / 5) * vw : 0), vz + (along ? 0 : (-0.5 + i / 5) * vd), 16, [1, 0.9, 0.7]);
      break;
    }
    case 'busTerminal': {
      const Af = K.fac(STYLE.ribbon, 4.5, 4, linRGB(0.6, 0.65, 0.7), { litBias: 0.5 });
      const along = R.w >= R.d;
      const tx = along ? R.cx - R.w * 0.36 : R.cx, tz = along ? R.cz : R.cz - R.d * 0.36;
      const tw = along ? R.w * 0.24 : R.w - 6, td = along ? R.d - 6 : R.d * 0.24;
      shell(rectPts(tx, tz, tw, td), 0, 10, Af); solid(tx, 0, tz, tw, 10, td);
      // wave canopy over bus bays
      const cx = along ? R.cx + R.w * 0.12 : R.cx, cz = along ? R.cz : R.cz + R.d * 0.12;
      const cw = along ? R.w * 0.7 : R.w - 6, cd = along ? R.d - 6 : R.d * 0.7;
      const nb = 6;
      for (let i = 0; i < nb; i++) {
        const t = -0.5 + (i + 0.5) / nb;
        const x = cx + (along ? t * cw : 0), z = cz + (along ? 0 : t * cd);
        D.add('vault', x, 6.5, z, along ? cd : cw, 2.4, along ? cw / nb : cd / nb, linRGB(0.92, 0.92, 0.94), METAL, along ? Math.PI / 2 : 0);
        for (const sgn of [-1, 1]) box(x + (along ? 0 : sgn * cw * 0.35), 3.25, z + (along ? sgn * cd * 0.35 : 0), 0.5, 6.5, 0.5, C.metal, METAL);
        // parked bus
        const bx = x + (along ? 0 : (i % 2 ? 1 : -1) * cw * 0.2), bz = z + (along ? (i % 2 ? 1 : -1) * cd * 0.2 : 0);
        box(bx, 1.8, bz, along ? 2.6 : 12, 2.8, along ? 12 : 2.6, [linRGB(0.1, 0.35, 0.66), linRGB(0.78, 0.16, 0.12), linRGB(0.88, 0.88, 0.86)][i % 3], [0, 0.6, 0.3, 0]);
        box(bx, 2.4, bz, along ? 2.65 : 11, 1.0, along ? 11 : 2.65, linRGB(0.08, 0.1, 0.12), [0.4, 0.8, 0.1, 1]);
        solid(bx, 0, bz, along ? 2.6 : 12, 3.2, along ? 12 : 2.6);
        lit(x, z, 12);
      }
      solid(cx, 6.2, cz, cw, 1.2, cd, 'deck');
      A.faceSign(R, face, name, st('#ffffff', { bg: '#1a4c9c' }), 8.8, 1.8, { glow: 2.0 });
      break;
    }
    case 'heliport': {
      const H = 14;
      const Af = K.fac(STYLE.ribbon, 4.5, 4, linRGB(0.55, 0.58, 0.62), { litBias: 0.4 });
      shell(rectPts(R.cx, R.cz, R.w * 0.8, R.d * 0.8), 0, H, Af); solid(R.cx, 0, R.cz, R.w * 0.8, H, R.d * 0.8);
      const pads = [[-0.2, -0.2], [0.2, 0.2], [0.2, -0.2]];
      for (const [px, pz] of pads) {
        K.helipad(D, R.cx + px * R.w, R.cz + pz * R.d, H, Math.min(R.w, R.d) * 0.3);
        K.roofs.push({ x: R.cx + px * R.w, y: H, z: R.cz + pz * R.d, helipad: true });
      }
      // a parked helicopter on one pad
      const hx = R.cx + 0.2 * R.w, hz = R.cz - 0.2 * R.d;
      D.add('sphere', hx, H + 2.2, hz, 3, 2.6, 5.4, linRGB(0.15, 0.25, 0.45), METAL);
      box(hx, H + 2.4, hz + 4.5, 0.6, 0.6, 5, linRGB(0.15, 0.25, 0.45), METAL);
      box(hx, H + 3.9, hz, 0.25, 0.08, 10, C.dark, METAL); box(hx, H + 3.9, hz, 10, 0.08, 0.25, C.dark, METAL);
      // control tower with a glass cab
      const cx = R.cx - 0.32 * R.w, cz = R.cz + 0.32 * R.d;
      D.add('cyl12', cx, (H + 30) / 2, cz, 6, 30 - H, 6, C.concrete, MATTE);
      D.add('cyl12', cx, H + 6, cz, 5, 30, 5, C.concrete, MATTE);
      G.add('cyl12', cx, H + 22.5, cz, 10, 3, 10, linRGB(0.35, 0.55, 0.6), GLASS);
      D.add('cyl12', cx, H + 24.3, cz, 11, 0.6, 11, C.dark, METAL);
      solid(cx, H, cz, 6, 25, 6);
      K.antenna(D, cx, H + 24.6, cz, 10);
      A.faceSign(R, face, name, st('#ffffff', { glow: '#7fb8ff' }), H - 2.5, 2.6, { glow: 2.2 });
      break;
    }
    case 'convention': {
      // long low hall with a rippling roof of vaults + glass lobby
      const H = 18;
      const Af = K.fac(STYLE.glass, 6, 2.2, linRGB(0.3, 0.38, 0.45), { litBias: 0.4 });
      shell(rectPts(R.cx, R.cz, R.w - 4, R.d - 4), 0, H, Af, { roof: true });
      solid(R.cx, 0, R.cz, R.w - 4, H, R.d - 4);
      const along = R.w >= R.d;
      const n = 6;
      for (let i = 0; i < n; i++) {
        const t = -0.5 + (i + 0.5) / n;
        D.add('vault', R.cx + (along ? t * (R.w - 4) : 0), H, R.cz + (along ? 0 : t * (R.d - 4)), along ? (R.d - 4) : (R.w - 4), 8 + (i % 2) * 3, along ? (R.w - 4) / n : (R.d - 4) / n, linRGB(0.85, 0.86, 0.88), METAL, along ? Math.PI / 2 : 0);
      }
      for (const f of [face, { n: 's', s: 'n', e: 'w', w: 'e' }[face]]) A.faceSign(R, f, name, st('#ffffff', { glow: '#9fd8ff' }), H - 3, 2.8, { glow: 2.0 });
      K.flags.push(...A.flagRow({ ...R, x0: R.x0 - 2, x1: R.x1 + 2, z0: R.z0 - 2, z1: R.z1 + 2 }, face, 0, 8).map((f) => ({ ...f, pole: true })));
      K.roofs.push({ x: R.cx, y: H, z: R.cz });
      break;
    }
    case 'luxHotel': {
      A.podiumTower(lot, { H: 175, shape: 'curved', styleKey: 'classic', crownKind: 'deco', district: 'financial', name, signStyle: st('#e6c27a', { glow: '#ffcc66', font: 'Georgia, serif', weight: 700 }) });
      // red-carpet porte-cochère
      const fx = face === 'e' ? R.x1 + 2 : face === 'w' ? R.x0 - 2 : R.cx, fz = face === 's' ? R.z1 + 2 : face === 'n' ? R.z0 - 2 : R.cz;
      box(fx, 6.2, fz, 14, 0.5, 6, linRGB(0.75, 0.62, 0.35), METAL);
      box(fx, 0.17, fz, 3, 0.02, 6, linRGB(0.55, 0.05, 0.05), MATTE);
      for (let i = 0; i < 10; i++) D.add('sphere', fx - 6.5 + i * 1.45, 5.9, fz + 2.9, 0.18, 0.18, 0.18, linRGB(1, 0.85, 0.5), glow(6, 0));
      break;
    }
    case 'bizHotel': {
      A.podiumTower(lot, { H: 120, shape: 'slab', styleKey: 'ribbon', crownKind: 'gear', district: 'commercial', name, signStyle: st('#ffffff', { glow: '#55c0ff' }) });
      break;
    }
    case 'research': {
      // two curved glass labs bridged, observatory dome, dish array
      const H = 34;
      for (const sgn of [-1, 1]) {
        const cx = R.cx + sgn * R.w * 0.22, cz = R.cz;
        const T = A.towerShape('lens', cx, cz, R.w * 0.36, R.d * 0.7, 0, H + (sgn > 0 ? 12 : 0), K.fac(STYLE.tech, 4.2, 3.2, linRGB(0.85, 0.88, 0.9), { litBias: 0.45 }), 'tech');
        K.parapet(D, T.topPts, T.topY, 0.8, C.metal);
      }
      box(R.cx, 18, R.cz, R.w * 0.2, 5, 7, linRGB(0.2, 0.28, 0.32), [0.4, 0.85, 0.1, 0]);
      solid(R.cx, 15.5, R.cz, R.w * 0.2, 5, 7);
      D.add('dome', R.cx + R.w * 0.22, H + 12, R.cz, 14, 10, 14, linRGB(0.9, 0.9, 0.92), METAL);
      box(R.cx + R.w * 0.22, H + 16, R.cz, 2.4, 6, 14.2, C.dark, METAL);
      for (let i = 0; i < 3; i++) K.inst.dish.push({ x: R.cx - R.w * 0.22 + (i - 1) * 6, y: H, z: R.cz + 4, rot: i });
      A.faceSign(R, face, name, st('#e0fffb', { glow: '#4ff0d8' }), 8, 2.2, { glow: 2.2 });
      K.holos.push({ x: R.cx, y: 2, z: R.cz + (face === 's' ? R.d * 0.42 : -R.d * 0.42), s: 3.5 });
      break;
    }
    case 'refinery': {
      // tank farm + distillation columns + flare stack + pipe racks
      const tanks = [[-0.3, -0.3], [-0.3, 0.05], [0.0, -0.3], [-0.3, 0.38]];
      for (const [tx, tz] of tanks) {
        const x = R.cx + tx * R.w, z = R.cz + tz * R.d, r = Math.min(R.w, R.d) * 0.11, h = 12 + rng() * 6;
        D.add('cyl20', x, h / 2, z, r * 2, h, r * 2, linRGB(0.82, 0.82, 0.8), [0, 0.6, 0.45, 0]);
        D.add('dome', x, h, z, r * 2, r * 0.4, r * 2, linRGB(0.8, 0.8, 0.78), [0, 0.6, 0.45, 0]);
        D.add('ring', x, h * 0.5, z, r * 2.05, r * 2.05, 2, linRGB(0.85, 0.3, 0.1), MATTE, 0, Math.PI / 2);
        solid(x, 0, z, r * 1.6, h + r * 0.2, r * 1.6);
      }
      for (let i = 0; i < 4; i++) {
        const x = R.cx + R.w * (0.15 + (i % 2) * 0.12), z = R.cz + R.d * (-0.25 + Math.floor(i / 2) * 0.2), h = 30 + i * 8;
        D.add('cyl12', x, h / 2, z, 3.2, h, 3.2, linRGB(0.7, 0.7, 0.68), METAL);
        for (let y = 6; y < h; y += 7) D.add('cyl12', x, y, z, 4.4, 0.4, 4.4, C.rust, METAL);
        D.add('sphere', x, h + 0.6, z, 0.8, 0.8, 0.8, C.red, [-8, 0, 0.5, 1]);
        solid(x, 0, z, 3.2, h, 3.2);
        K.beacons.push(new THREE.Vector3(x, h + 0.6, z));
      }
      // flare stack (its flame is animated by props)
      const fx = R.cx + R.w * 0.38, fz = R.cz + R.d * 0.38;
      D.add('cyl6', fx, 30, fz, 1.6, 60, 1.6, linRGB(0.6, 0.6, 0.6), METAL);
      for (let y = 8; y < 58; y += 10) for (const a of [0, 2.1, 4.2]) D.beam([fx + Math.cos(a) * 4, 0, fz + Math.sin(a) * 4], [fx, y + 6, fz], 0.3, C.metal, METAL);
      solid(fx, 0, fz, 1.6, 60, 1.6);
      K.flares.push(new THREE.Vector3(fx, 61, fz));
      K.smokeStacks.push(new THREE.Vector3(R.cx + R.w * 0.27, 62, R.cz + R.d * 0.15));
      for (const yy of [4, 5.4]) D.beam([R.x0 + 4, yy, R.cz + R.d * 0.2], [R.x1 - 4, yy, R.cz + R.d * 0.2], 0.8, yy > 5 ? C.rust : linRGB(0.5, 0.5, 0.48), METAL, 'cyl12');
      for (let x = R.x0 + 6; x < R.x1 - 4; x += 8) box(x, 2.7, R.cz + R.d * 0.2, 0.4, 5.4, 2.4, C.metal, METAL);
      A.faceSign(R, face, name, st('#ffffff', { bg: '#3a3f44' }), 4, 1.6, { glow: 1.0 });
      for (let i = 0; i < 6; i++) lit(R.cx + (rng() - 0.5) * R.w, R.cz + (rng() - 0.5) * R.d, 16, [1, 0.75, 0.45]);
      break;
    }
    case 'tvTower': {
      const H = 34;
      const Af = K.fac(STYLE.ribbon, 4.2, 4, linRGB(0.25, 0.27, 0.3), { litBias: 0.55 });
      shell(rectPts(R.cx, R.cz, R.w * 0.8, R.d * 0.7), 0, H, Af); solid(R.cx, 0, R.cz, R.w * 0.8, H, R.d * 0.7);
      // lattice broadcast mast
      const mh = 120, mx = R.cx + R.w * 0.2, mz = R.cz;
      const corners = [[-2.5, -2.5], [2.5, -2.5], [2.5, 2.5], [-2.5, 2.5]];
      for (const [ox, oz] of corners) D.beam([mx + ox, H, mz + oz], [mx + ox * 0.2, H + mh, mz + oz * 0.2], 0.4, linRGB(0.85, 0.2, 0.15), METAL);
      for (let y = H + 6; y < H + mh; y += 10) {
        const k = 1 - (y - H) / mh * 0.8;
        D.add('ring', mx, y, mz, 7 * k, 7 * k, 1, linRGB(0.9, 0.9, 0.9), METAL, 0, Math.PI / 2);
        D.add('sphere', mx + 2.5 * k, y, mz, 0.6, 0.6, 0.6, C.red, [-8, 0, 0.5, 1]);
      }
      K.beacons.push(new THREE.Vector3(mx, H + mh, mz));
      solid(mx, H, mz, 4, mh, 4);
      for (let i = 0; i < 4; i++) K.inst.dish.push({ x: R.cx - R.w * 0.25 + i * 4, y: H, z: R.cz + R.d * 0.2, rot: i * 0.8 });
      const sw = R.w * 0.5;
      const f = face;
      const sy = H * 0.6;
      if (f === 'n' || f === 's') K.screens.quad(R.cx - R.w * 0.1, sy, f === 'n' ? R.cz - R.d * 0.35 - 0.4 : R.cz + R.d * 0.35 + 0.4, sw, sw * 0.56, f === 'n' ? Math.PI : 0);
      else K.screens.quad(f === 'w' ? R.cx - R.w * 0.4 - 0.4 : R.cx + R.w * 0.4 + 0.4, sy, R.cz, R.d * 0.5, R.d * 0.28, f === 'w' ? -Math.PI / 2 : Math.PI / 2);
      A.faceSign({ cx: R.cx, cz: R.cz, x0: R.cx - R.w * 0.4, x1: R.cx + R.w * 0.4, z0: R.cz - R.d * 0.35, z1: R.cz + R.d * 0.35, w: R.w * 0.8, d: R.d * 0.7 }, f, name, st('#ffffff', { bg: '#c81e1e' }), H - 3, 3, { glow: 2.2 });
      break;
    }
    case 'obsTower': {
      // the Skyneedle: concrete shaft, flying-saucer deck, spire
      const H = 230;
      const x = R.cx, z = R.cz;
      for (let i = 0; i < 3; i++) D.beam([x + Math.cos(i * 2.09) * 12, 0, z + Math.sin(i * 2.09) * 12], [x, 60, z], 2.4, linRGB(0.85, 0.85, 0.83), MATTE);
      D.add('cyl20', x, H / 2, z, 9, H, 9, linRGB(0.85, 0.85, 0.83), MATTE);
      solid(x, 0, z, 8, H, 8);
      D.add('cyl20', x, H + 2, z, 46, 4, 46, linRGB(0.85, 0.86, 0.88), METAL);
      G.add('cyl20', x, H + 7, z, 42, 6, 42, linRGB(0.4, 0.55, 0.62), GLASS);
      D.add('cyl20', x, H + 10.5, z, 48, 1.2, 48, linRGB(0.85, 0.86, 0.88), METAL);
      D.add('cone12', x, H + 14, z, 30, 6, 30, linRGB(0.8, 0.8, 0.82), METAL);
      D.add('ring', x, H + 10.6, z, 48, 48, 6, linRGB(1, 0.6, 0.2), [3, 0, 0.4, 1], 0, Math.PI / 2);
      solid(x, H, z, 40, 4, 40, 'deck');
      solid(x, H + 10, z, 40, 1.2, 40, 'deck');
      K.antenna(D, x, H + 17, z, 40);
      // the ring of lights climbing the shaft at night
      for (let y = 20; y < H; y += 20) D.add('ring', x, y, z, 9.4, 9.4, 3, linRGB(0.7, 0.4, 1), [3, 0, 0.4, 1], 0, Math.PI / 2);
      K.screens.band(x, z, 21.2, H + 4.2, H + 9.8, 0, Math.PI * 2, 0.77, 48);
      K.searchlightRoofs.push(new THREE.Vector3(x, H + 16, z));
      // base pavilion
      shell(polyPts(x, z, 20, 12, 0), 0, 8, K.fac(STYLE.glass, 4, 2, linRGB(0.3, 0.38, 0.42), { litBias: 0.6 }));
      A.faceSign(R, face, name, st('#f6eaff', { glow: '#b46bff' }), 10, 2.2, { glow: 2.4 });
      K.roofs.push({ x, y: H + 14, z });
      K.landmarks.push({ name, x, z, h: H });
      break;
    }
    case 'garage': {
      // open multi-storey car park: real slabs, columns, ramp, roof deck
      const levels = 5, fh = 3.2;
      const w = R.w - 2, d = R.d - 2;
      for (let l = 1; l <= levels; l++) {
        const y = l * fh;
        box(R.cx, y - 0.2, R.cz, w, 0.4, d, linRGB(0.42, 0.42, 0.4), MATTE);
        solid(R.cx, y - 0.4, R.cz, w, 0.4, d, 'deck');
        // parapet walls with a painted level band
        for (const [px, pz, pw, pd] of [[R.cx, R.cz - d / 2, w, 0.3], [R.cx, R.cz + d / 2, w, 0.3], [R.cx - w / 2, R.cz, 0.3, d], [R.cx + w / 2, R.cz, 0.3, d]]) {
          box(px, y + 0.55, pz, pw, 1.1, pd, linRGB(0.6, 0.6, 0.58), MATTE);
          box(px, y + 0.95, pz, pw + 0.02, 0.18, pd + 0.02, [linRGB(0.9, 0.7, 0.1), linRGB(0.2, 0.5, 0.8), linRGB(0.8, 0.2, 0.2), linRGB(0.3, 0.7, 0.3), linRGB(0.6, 0.3, 0.7)][l - 1], glow(0.4, 0));
        }
        // parked cars on each deck
        for (let i = 0; i < Math.floor(w / 3); i++) {
          if (rng() < 0.35) continue;
          for (const sgn of [-1, 1]) {
            const cx = R.cx - w / 2 + 2 + i * 3, cz = R.cz + sgn * (d / 2 - 3.5);
            const cc = [linRGB(0.7, 0.1, 0.1), linRGB(0.85, 0.85, 0.85), linRGB(0.1, 0.1, 0.12), linRGB(0.2, 0.3, 0.6), linRGB(0.5, 0.5, 0.52)][Math.floor(rng() * 5)];
            box(cx, y + 0.55, cz, 1.8, 0.8, 4.3, cc, [0, 0.6, 0.3, 0]);
            box(cx, y + 1.15, cz + 0.2, 1.6, 0.5, 2.2, linRGB(0.08, 0.1, 0.12), [0, 0.8, 0.1, 0]);
          }
        }
        // sodium lights under each slab
        for (let i = 0; i < 4; i++) box(R.cx - w * 0.375 + i * w * 0.25, y - 0.45, R.cz, 1.2, 0.08, 0.3, linRGB(1, 0.65, 0.3), glow(4, 0));
      }
      for (let i = 0; i <= 4; i++) for (const sgn of [-1, 0, 1]) box(R.cx - w / 2 + 1 + i * (w - 2) / 4, levels * fh / 2, R.cz + sgn * (d / 2 - 1), 0.7, levels * fh, 0.7, linRGB(0.55, 0.55, 0.53), MATTE);
      // ramp from the street to the first deck
      {
        const rl = 20, ang = Math.atan2(fh, rl);
        D.add('box', R.cx - w * 0.2, fh / 2, R.cz, rl / Math.cos(ang), 0.35, 6, linRGB(0.45, 0.45, 0.43), MATTE, 0, 0, ang);
      }
      // stair/lift core with the sign
      const coreX = R.cx + w / 2 - 4, coreZ = R.cz;
      shell(rectPts(coreX, coreZ, 6, 6), 0, levels * fh + 3, K.fac(STYLE.office, fh, 3, linRGB(0.3, 0.34, 0.4), {}));
      solid(coreX, 0, coreZ, 6, levels * fh + 3, 6);
      A.faceSign(R, face, name, st('#ffffff', { bg: '#1a4c9c' }), levels * fh + 1.4, 1.6, { glow: 2.0 });
      A.sign('P', st('#ffffff', { bg: '#1a4c9c' }), coreX + 3.1, levels * fh - 2, coreZ, 3, Math.PI / 2, { maxW: 3, glow: 2.4 });
      K.roofs.push({ x: R.cx, y: levels * fh, z: R.cz });
      break;
    }
    case 'fuel': {
      // canopy over pumps + convenience store + price pylon
      const along = R.w >= R.d;
      const cx = R.cx + (along ? -R.w * 0.12 : 0), cz = R.cz + (along ? 0 : -R.d * 0.12);
      box(cx, 5.6, cz, 22, 1.0, 14, linRGB(0.92, 0.92, 0.92), METAL);
      box(cx, 5.15, cz, 22.1, 0.2, 14.1, linRGB(0.95, 0.35, 0.1), glow(1.2, 0));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(cx + sx * 7, 2.6, cz + sz * 3.5, 0.6, 5.2, 0.6, linRGB(0.85, 0.85, 0.85), METAL);
      for (let i = 0; i < 4; i++) {
        const px = cx - 7 + (i % 2) * 14, pz = cz + (i < 2 ? -3.5 : 3.5);
        box(px, 0.95, pz + 1.6, 0.8, 1.6, 0.5, linRGB(0.95, 0.35, 0.1), METAL);
        box(px, 1.2, pz + 1.6, 0.6, 0.4, 0.52, linRGB(0.2, 0.6, 0.9), glow(1.4, 0));
      }
      for (let i = 0; i < 6; i++) box(cx - 8 + i * 3.2, 5.05, cz, 1.4, 0.05, 1.4, linRGB(1, 1, 0.95), glow(4, 0));
      solid(cx, 5.1, cz, 22, 1, 14, 'deck');
      lit(cx, cz, 20, [1, 1, 0.95]);
      // shop
      const sx = R.cx + (along ? R.w * 0.3 : 0), sz = R.cz + (along ? 0 : R.d * 0.3);
      const sw = along ? R.w * 0.32 : R.w - 8, sd = along ? R.d - 8 : R.d * 0.32;
      shell(rectPts(sx, sz, sw, sd), 0, 5, K.fac(STYLE.office, 5, 4.5, linRGB(0.9, 0.9, 0.9), { shopH: 4.5, litBias: 1 }));
      solid(sx, 0, sz, sw, 5, sd);
      A.faceSign({ cx: sx, cz: sz, x0: sx - sw / 2, x1: sx + sw / 2, z0: sz - sd / 2, z1: sz + sd / 2, w: sw, d: sd }, face, 'QUICKSTOP 24', st('#ffffff', { bg: '#d02020' }), 4.4, 1.0, { glow: 2.4 });
      // price pylon at the corner
      const pyx = R.x0 + 2, pyz = R.z1 - 2;
      box(pyx, 5, pyz, 0.6, 10, 2.4, linRGB(0.2, 0.2, 0.22), METAL);
      A.sign(name, st('#ffffff', { bg: '#f05a14' }), pyx + 0.35, 9, pyz, 1.2, Math.PI / 2, { maxW: 3.2, glow: 2.6 });
      A.sign('1.89  1.99  2.15', st('#7dff7d', { bg: '#101010' }), pyx + 0.35, 6.5, pyz, 1.0, Math.PI / 2, { maxW: 3.2, glow: 2.6 });
      A.sign(name, st('#ffffff', { bg: '#f05a14' }), pyx - 0.35, 9, pyz, 1.2, -Math.PI / 2, { maxW: 3.2, glow: 2.6 });
      break;
    }
    case 'dealer': {
      // glass showroom with cars inside + outdoor display lot
      const along = R.w >= R.d;
      const sx = R.cx + (along ? -R.w * 0.2 : 0), sz = R.cz + (along ? 0 : -R.d * 0.2);
      const sw = along ? R.w * 0.55 : R.w - 6, sd = along ? R.d - 6 : R.d * 0.55;
      const H = 8;
      G.add('box', sx, H / 2, sz, sw, H, sd, linRGB(0.5, 0.6, 0.66), GLASS);
      box(sx, H + 0.3, sz, sw + 1, 0.6, sd + 1, linRGB(0.85, 0.86, 0.88), METAL);
      box(sx, 0.2, sz, sw, 0.08, sd, linRGB(0.92, 0.92, 0.9), [0, 0.1, 0.2, 0]);
      solid(sx, H, sz, sw, 0.6, sd, 'deck');
      for (const [ox, oz] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) { box(sx + ox * sw, H / 2, sz + oz * sd, 0.4, H, 0.4, C.metal, METAL); solid(sx + ox * sw, 0, sz + oz * sd, 0.4, H, 0.4); }
      const car = (x, z, yaw, c) => {
        box(x, 0.75, z, 1.9, 0.75, 4.4, c, [0, 0.7, 0.2, 0], yaw);
        box(x, 1.35, z, 1.7, 0.55, 2.3, linRGB(0.07, 0.08, 0.1), [0, 0.9, 0.1, 0], yaw);
      };
      const cc = [linRGB(0.75, 0.05, 0.05), linRGB(0.9, 0.9, 0.9), linRGB(0.05, 0.05, 0.06), linRGB(0.1, 0.25, 0.6), linRGB(0.85, 0.6, 0.1), linRGB(0.5, 0.52, 0.55)];
      for (let i = 0; i < 4; i++) { car(sx - sw * 0.3 + (i % 2) * sw * 0.6, sz - sd * 0.25 + Math.floor(i / 2) * sd * 0.5, i * 0.7, cc[i]); D.add('disc', sx - sw * 0.3 + (i % 2) * sw * 0.6, 0.26, sz - sd * 0.25 + Math.floor(i / 2) * sd * 0.5, 6, 0.1, 6, linRGB(0.85, 0.85, 0.88), [0.2, 0.3, 0.2, 0]); }
      const lx = R.cx + (along ? R.w * 0.28 : 0), lz = R.cz + (along ? 0 : R.d * 0.28);
      for (let i = 0; i < 10; i++) car(lx + (along ? (i % 2 - 0.5) * 6 : (i % 5 - 2) * 3.2), lz + (along ? (Math.floor(i / 2) - 2) * 3.2 : (Math.floor(i / 5) - 0.5) * 6), along ? Math.PI / 2 : 0, cc[(i + 2) % 6]);
      K.flags.push(...A.flagRow(R, face, 0, 6).map((f) => ({ ...f, pole: true })));
      A.faceSign({ cx: sx, cz: sz, x0: sx - sw / 2, x1: sx + sw / 2, z0: sz - sd / 2, z1: sz + sd / 2, w: sw, d: sd }, face, name, st('#d9dde3', { italic: true }), H + 1.6, 1.8, { glow: 2.0 });
      lit(lx, lz, 22, [1, 1, 0.95]);
      break;
    }
    case 'supermarket': {
      const along = R.w >= R.d;
      const nn = face === 's' || face === 'e' ? 1 : -1;
      const bx = R.cx - (along ? 0 : 0), bz = R.cz - (along ? nn * R.d * 0.18 : 0), bxx = along ? bx : R.cx - nn * R.w * 0.18;
      const sw = along ? R.w - 6 : R.w * 0.6, sd = along ? R.d * 0.6 : R.d - 6;
      const sxx = along ? R.cx : bxx, szz = along ? bz : R.cz;
      shell(rectPts(sxx, szz, sw, sd), 0, 9, K.fac(STYLE.industrial, 4, 4, linRGB(0.85, 0.85, 0.82), { glassMix: 9, shopH: 5, litBias: 1 }));
      solid(sxx, 0, szz, sw, 9, sd);
      const R2 = { cx: sxx, cz: szz, x0: sxx - sw / 2, x1: sxx + sw / 2, z0: szz - sd / 2, z1: szz + sd / 2, w: sw, d: sd };
      A.faceSign(R2, face, name, st('#ffffff', { bg: '#2f7a3a' }), 7.4, 2.0, { glow: 2.0 });
      // entrance canopy + cart corrals in the lot
      const ex = face === 'e' ? R2.x1 + 2 : face === 'w' ? R2.x0 - 2 : sxx, ez = face === 's' ? R2.z1 + 2 : face === 'n' ? R2.z0 - 2 : szz;
      box(ex, 4.2, ez, (face === 'n' || face === 's') ? 14 : 4, 0.4, (face === 'n' || face === 's') ? 4 : 14, linRGB(0.18, 0.48, 0.23), METAL);
      for (let i = 0; i < 3; i++) box(ex + (face === 'n' || face === 's' ? (i - 1) * 12 : (nn) * 14), 0.6, ez + (face === 'n' || face === 's' ? nn * 14 : (i - 1) * 12), 1.2, 1.0, 4, linRGB(0.6, 0.6, 0.62), METAL);
      K.parkingLots.push({ x0: along ? R.x0 : (nn > 0 ? sxx + sw / 2 + 2 : R.x0), x1: along ? R.x1 : (nn > 0 ? R.x1 : sxx - sw / 2 - 2), z0: along ? (nn > 0 ? szz + sd / 2 + 2 : R.z0) : R.z0, z1: along ? (nn > 0 ? R.z1 : szz - sd / 2 - 2) : R.z1 });
      K.roofGear(D, sxx, szz, sw, sd, 9, 5, true);
      break;
    }
    case 'construction': {
      // hoarding, partial frame with scaffolding, tower crane, skip bins
      const w = R.w - 2, d = R.d - 2;
      const panel = linRGB(0.1, 0.32, 0.55);
      for (const [x, z, pw, pd] of [[R.cx, R.z0 + 0.5, w, 0.15], [R.cx, R.z1 - 0.5, w, 0.15], [R.x0 + 0.5, R.cz, 0.15, d], [R.x1 - 0.5, R.cz, 0.15, d]]) {
        box(x, 1.25, z, pw, 2.5, pd, panel, MATTE);
        box(x, 2.45, z, pw + 0.02, 0.18, pd + 0.02, linRGB(0.95, 0.75, 0.1), MATTE);
        solid(x, 0, z, pw + 0.2, 2.5, pd + 0.2);
      }
      const floors = 6 + Math.floor(rng() * 6);
      const fw = w * 0.7, fd = d * 0.7;
      for (let l = 0; l <= floors; l++) {
        const y = l * 3.6;
        if (l > 0) { box(R.cx, y, R.cz, fw, 0.35, fd, linRGB(0.55, 0.55, 0.52), MATTE); solid(R.cx, y - 0.2, R.cz, fw, 0.4, fd, 'deck'); }
        if (l < floors) for (let i = 0; i <= 4; i++) for (let j = 0; j <= 3; j++) box(R.cx - fw / 2 + (i * fw) / 4, y + 1.8, R.cz - fd / 2 + (j * fd) / 3, 0.5, 3.6, 0.5, linRGB(0.6, 0.6, 0.58), MATTE);
      }
      // scaffolding on one face
      const sz = R.cz + fd / 2 + 1.2;
      for (let i = 0; i <= 8; i++) box(R.cx - fw / 2 + (i * fw) / 8, floors * 1.8, sz, 0.08, floors * 3.6, 0.08, linRGB(0.7, 0.7, 0.72), METAL);
      for (let l = 1; l < floors; l++) { box(R.cx, l * 3.6, sz, fw, 0.06, 1.2, linRGB(0.55, 0.4, 0.2), MATTE); box(R.cx, l * 3.6 + 1, sz + 0.55, fw, 0.06, 0.06, linRGB(0.9, 0.6, 0.1), METAL); }
      // tower crane: lattice mast, jib, counter-jib, cab, hook
      const cx = R.cx - fw / 2 - 4, cz = R.cz - fd / 2 - 3, ch = floors * 3.6 + 26;
      for (const [ox, oz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) D.beam([cx + ox, 0, cz + oz], [cx + ox, ch, cz + oz], 0.25, linRGB(0.95, 0.75, 0.1), METAL);
      for (let y = 3; y < ch; y += 3) { D.beam([cx - 1, y, cz - 1], [cx + 1, y + 3, cz - 1], 0.15, linRGB(0.95, 0.75, 0.1), METAL); D.beam([cx - 1, y, cz + 1], [cx + 1, y + 3, cz + 1], 0.15, linRGB(0.95, 0.75, 0.1), METAL); }
      const jaw = rng() * 6.28;
      const jx = Math.cos(jaw), jz = Math.sin(jaw);
      D.beam([cx - jx * 12, ch + 1, cz - jz * 12], [cx + jx * 45, ch + 1, cz + jz * 45], 1.2, linRGB(0.95, 0.75, 0.1), METAL);
      D.add('box', cx - jx * 10, ch - 0.5, cz - jz * 10, 3, 2.5, 3, linRGB(0.5, 0.5, 0.5), MATTE);
      D.add('box', cx, ch + 1.2, cz, 2.2, 2.4, 2.2, linRGB(0.95, 0.95, 0.9), MATTE);
      D.beam([cx + jx * 30, ch + 0.5, cz + jz * 30], [cx + jx * 30, ch - 18, cz + jz * 30], 0.06, C.dark, METAL);
      D.add('box', cx + jx * 30, ch - 18.5, cz + jz * 30, 0.6, 0.8, 0.6, linRGB(0.95, 0.75, 0.1), METAL);
      D.add('sphere', cx + jx * 45, ch + 1.8, cz + jz * 45, 0.6, 0.6, 0.6, C.red, [-8, 0, 0.5, 1]);
      K.beacons.push(new THREE.Vector3(cx + jx * 45, ch + 1.8, cz + jz * 45));
      solid(cx, 0, cz, 2.4, ch, 2.4);
      // skips + site office + materials
      box(R.x1 - 6, 0.9, R.z1 - 4, 2.2, 1.6, 4.5, linRGB(0.85, 0.45, 0.1), METAL);
      box(R.x1 - 10, 0.9, R.z1 - 4, 2.2, 1.6, 4.5, linRGB(0.2, 0.45, 0.2), METAL);
      box(R.x0 + 6, 1.4, R.z1 - 4, 6, 2.6, 2.6, linRGB(0.9, 0.9, 0.88), MATTE);
      for (let i = 0; i < 6; i++) box(R.x0 + 4 + i * 1.2, 0.3 + (i % 2) * 0.4, R.z0 + 4, 1, 0.4, 3, linRGB(0.6, 0.45, 0.25), MATTE);
      A.sign('SITE SAFETY FIRST', st('#111111', { bg: '#f2c40c' }), R.cx, 1.3, R.z1 - 0.3, 0.9, 0, { maxW: 8, glow: 0.4, night: 0 });
      break;
    }
    case 'courts': {
      // basketball + tennis courts with fences, hoops and nets
      const along = R.w >= R.d;
      const courts = 2;
      for (let i = 0; i < courts; i++) {
        const t = -0.25 + i * 0.5;
        const x = R.cx + (along ? t * R.w : 0), z = R.cz + (along ? 0 : t * R.d);
        const cw = along ? R.w * 0.44 : R.w - 6, cd = along ? R.d - 6 : R.d * 0.44;
        const tennis = i === 1;
        box(x, 0.2, z, cw, 0.06, cd, tennis ? linRGB(0.15, 0.35, 0.55) : linRGB(0.6, 0.25, 0.12), [0, 0, 0.6, 0]);
        box(x, 0.24, z, cw * 0.8, 0.02, 0.1, linRGB(0.95, 0.95, 0.95), MATTE);
        box(x, 0.24, z, 0.1, 0.02, cd * 0.86, linRGB(0.95, 0.95, 0.95), MATTE);
        for (const sgn of [-1, 1]) {
          box(x + sgn * cw * 0.4, 0.24, z, 0.1, 0.02, cd * 0.86, linRGB(0.95, 0.95, 0.95), MATTE);
          box(x, 0.24, z + sgn * cd * 0.43, cw * 0.8, 0.02, 0.1, linRGB(0.95, 0.95, 0.95), MATTE);
          if (!tennis) {
            const hx = along ? x + sgn * cw * 0.45 : x, hz = along ? z : z + sgn * cd * 0.45;
            box(hx, 1.6, hz, 0.15, 3.2, 0.15, C.metal, METAL);
            box(hx - (along ? sgn * 0.6 : 0), 3.3, hz - (along ? 0 : sgn * 0.6), along ? 0.1 : 1.8, 1.1, along ? 1.8 : 0.1, linRGB(0.95, 0.95, 0.95), MATTE);
            D.add('ring', hx - (along ? sgn * 0.9 : 0), 3.05, hz - (along ? 0 : sgn * 0.9), 0.5, 0.5, 2, linRGB(1, 0.4, 0.1), METAL, 0, Math.PI / 2);
          }
        }
        if (tennis) box(x, 0.55, z, along ? 0.05 : cw * 0.9, 0.9, along ? cd * 0.9 : 0.05, linRGB(0.9, 0.9, 0.9), MATTE);
        // chain-link fence
        for (const [fx, fz, fw, fd] of [[x, z - cd / 2, cw, 0.05], [x, z + cd / 2, cw, 0.05], [x - cw / 2, z, 0.05, cd], [x + cw / 2, z, 0.05, cd]]) {
          const len = Math.max(fw, fd), n = Math.ceil(len / 3);
          for (let k = 0; k <= n; k++) { const t = -0.5 + k / n; box(fx + (fw > fd ? t * fw : 0), 1.8, fz + (fw > fd ? 0 : t * fd), 0.08, 3.6, 0.08, linRGB(0.3, 0.32, 0.3), METAL); }
          for (const yy of [0.1, 3.55]) box(fx, yy, fz, fw > fd ? fw : 0.06, 0.06, fw > fd ? 0.06 : fd, linRGB(0.3, 0.32, 0.3), METAL);
          for (const yy of [1.2, 2.4]) box(fx, yy, fz, fw > fd ? fw : 0.03, 0.03, fw > fd ? 0.03 : fd, linRGB(0.3, 0.32, 0.3), METAL);
        }
        lit(x, z, 20, [1, 1, 0.95]);
      }
      A.faceSign(R, face, name, st('#ffffff', { bg: '#2a6a3a' }), 4.6, 1.0, { glow: 1.0 });
      break;
    }
    default: break;
  }
}

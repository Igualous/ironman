import * as THREE from 'three';
import { ENV } from '../shared.js';

// ---------------------------------------------------------------------------
// Procedural vehicle models (v3). Cars are assembled from a hollow shell: two
// thick side walls (wheel arches cut in) + a centre slab that dips to the
// floor under the greenhouse, so the see-through glass shows a real interior
// (seats, dash, wheel). Roof, pillars, windscreen, door seams, handles,
// mirrors, lamps, grille and plates are separate small parts.
// Per-vertex attributes:
//   aTint  1 = body paint (takes the instance colour), 0 = fixed colour
//   aLight 0 none · 1 headlight · 2 taillight · 3 siren red · 4 siren blue · 5 sign
//          6 reverse lamp · 7 amber beacon · 8 turn signal L · 9 turn signal R
//          10 licence plate · 11 chrome · 12 glass
// ---------------------------------------------------------------------------
function profile(pts, width, bevel = 0.06) {
  const s = new THREE.Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 2 });
  g.translate(0, 0, -(width - bevel * 2) / 2);
  g.rotateY(-Math.PI / 2);  // shape -x (front) -> -Z
  return g;
}
// side outline with wheel arch notches (arch centred on the wheel axle)
function bodyOutline(len, top, wheelX, r, bottom = 0.3) {
  const pts = [];
  const half = len / 2;
  pts.push([-half, bottom]);
  for (const wx of wheelX) {
    const R = r + 0.06;
    pts.push([wx - R, bottom]);
    for (let a = Math.PI; a >= -0.01; a -= Math.PI / 6) pts.push([wx + Math.cos(a) * R, Math.max(bottom, r + Math.sin(a) * R)]);
    pts.push([wx + R, bottom]);
  }
  pts.push([half, bottom]);
  for (const p of top) pts.push(p);
  // drop duplicated neighbours (degenerate edges break triangulation)
  return pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-3; });
}

function tag(geo, tint, light, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const t = new Float32Array(n), l = new Float32Array(n), c = new Float32Array(n * 3);
  t.fill(tint); l.fill(light);
  for (let i = 0; i < n; i++) c.set(color, i * 3);
  g.setAttribute('aTint', new THREE.BufferAttribute(t, 1));
  g.setAttribute('aLight', new THREE.BufferAttribute(l, 1));
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
function merge(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['aTint', 1], ['aLight', 1]]) {
    const a = new Float32Array(n * size);
    let o = 0;
    for (const g of list) { a.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(a, size));
  }
  out.computeBoundingSphere();
  return out;
}
const B = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const lin = (r, g, b) => [r * r, g * g, b * b];
const GLASS = lin(0.12, 0.15, 0.18), DARK = lin(0.1, 0.1, 0.11), CHROME = lin(0.7, 0.72, 0.75), HEAD = [1, 0.95, 0.85], TAIL = [0.8, 0.05, 0.03];
const AMBER = [1, 0.5, 0.04], WHITE = [0.85, 0.85, 0.9], PLATE = lin(0.82, 0.8, 0.66), INT = lin(0.2, 0.2, 0.22), SEAT = lin(0.34, 0.31, 0.28), BLK = lin(0.04, 0.04, 0.045);
const bx = (w, h, d, x, y, z, tint = 0, light = 0, col = DARK) => tag(B(w, h, d, x, y, z), tint, light, col);

// flat convex polygon facing `out` (flat normals, single sided)
function poly(pts, out) {
  const pos = [];
  for (let i = 1; i < pts.length - 1; i++) pos.push(...pts[0], ...pts[i], ...pts[i + 1]);
  const a = new THREE.Vector3(...pts[0]), b = new THREE.Vector3(...pts[1]), c = new THREE.Vector3(...pts[2]);
  const nrm = b.sub(a).cross(c.sub(a));
  if (nrm.dot(new THREE.Vector3(...out)) < 0) for (let i = 0; i < pos.length; i += 9) for (let k = 0; k < 3; k++) { const t = pos[i + 3 + k]; pos[i + 3 + k] = pos[i + 6 + k]; pos[i + 6 + k] = t; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
// bar between two side-view points (z, y) at lateral offset x
function bar(p, q, x, thick, wide = 0.07) {
  const dz = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dz, dy);
  const g = new THREE.BoxGeometry(wide, thick, L);
  g.rotateX(-Math.atan2(dy, dz));
  return g.translate(x, (p[1] + q[1]) / 2, (p[0] + q[0]) / 2);
}

// ---------------------------------------------------------------------------
// car / van / cab builder. z: front negative. See the per-type specs below.
// ---------------------------------------------------------------------------
function carModel(S) {
  const { len, w } = S, h = len / 2, tint = S.tint ?? 1, pc = S.paint ?? [1, 1, 1];
  const belt = S.belt, cowl = S.cowl ?? belt - 0.03, deck = S.deck ?? belt, roofY = S.roofY, floor = S.floor ?? 0.62;
  const A = S.A, Bz = S.B, C = S.C, D = S.D, rear = S.rear ?? 'trunk';
  const hoodF = S.hoodF, nose1 = S.nose1 ?? hoodF - 0.04, nose0 = S.nose0 ?? nose1 - 0.1;
  const tY0 = S.tY0 ?? 0.66, tY1 = S.tY1 ?? deck - 0.05;
  let hz = Math.min(-h + 0.55, A - 0.2);
  if (hz < -h + 0.05) hz = (A - h) / 2;
  const front = (d) => [[hz, hoodF - d], [-h + 0.02, nose1 - d], [-h, nose0 - d]];
  let wall, ctr;
  if (rear === 'box') {
    wall = [[h, S.boxY], [D, S.boxY], [D, belt], [A, cowl], ...front(0)];
    ctr = [[h, S.boxY - 0.015], [D, S.boxY - 0.015], [D, floor], [A, floor], [A, cowl - 0.015], ...front(0.015)];
  } else if (rear === 'bed') {
    wall = [[h, S.rim], [D, S.rim], [D, belt], [A, cowl], ...front(0)];
    ctr = [[h, S.bedFloor], [D + 0.05, S.bedFloor], [D + 0.05, belt - 0.015], [D, belt - 0.015], [D, floor], [A, floor], [A, cowl - 0.015], ...front(0.015)];
  } else {
    wall = [[h, tY0], [h - 0.04, tY1], [D, deck], [A, cowl], ...front(0)];
    ctr = [[h, tY0], [h - 0.04, tY1 - 0.015], [D, deck - 0.015], [D, floor], [A, floor], [A, cowl - 0.015], ...front(0.015)];
  }
  const bottom = 0.3;
  const wx = S.wz;
  const parts = [];
  const paint = (g) => tag(g, tint, 0, pc);
  parts.push(paint(profile(bodyOutline(len, wall, wx, S.r, Math.min(bottom, S.r - 0.03)), 0.2, 0.03).translate(-(w / 2 - 0.1), 0, 0)));
  parts.push(paint(profile(bodyOutline(len, wall, wx, S.r, Math.min(bottom, S.r - 0.03)), 0.2, 0.03).translate(w / 2 - 0.1, 0, 0)));
  parts.push(paint(profile([[-h, bottom], [h, bottom], ...ctr], w - 0.36, 0.03)));
  // ---- greenhouse ----
  const gx = w / 2 - 0.1, gt = roofY - 0.06, gb = belt + 0.02;
  const hasRearGlass = rear !== 'box' && (S.rearGlass ?? true);
  const ytop = (z) => (z <= Bz ? gb + (gt - gb) * Math.max(0, (z - A) / (Bz - A)) : z <= C ? gt : gt - (gt - gb) * Math.min(1, (z - C) / Math.max(0.01, D - C)));
  const cuts = [A + 0.06, ...(S.bps ?? []), (rear === 'box' ? D : D - 0.1) - 0.04];
  for (const s of [-1, 1]) {
    for (let k = 0; k < cuts.length - 1; k++) {
      const z0 = cuts[k] + (k ? 0.04 : 0), z1 = cuts[k + 1] - (k < cuts.length - 2 ? 0.04 : 0);
      const top = [z0, ...[Bz, C].filter((z) => z > z0 && z < z1), z1];
      const pts = [[s * gx, gb, z0], [s * gx, gb, z1], ...top.slice().reverse().map((z) => [s * gx, ytop(z), z])];
      parts.push(tag(poly(pts, [s, 0, 0]), 0, 12, GLASS));
    }
    parts.push(paint(bar([A, cowl], [Bz, roofY - 0.03], s * gx, 0.07)));                    // A pillar
    if (rear !== 'box' && rear !== 'bed' || S.cPillar) parts.push(paint(bar([D, deck], [C, roofY - 0.03], s * gx, 0.1, 0.09)));    // C pillar
    for (const z of S.bps ?? []) parts.push(bx(0.07, roofY - belt, 0.07, s * (gx + 0.01), (roofY + belt) / 2, z, 0, 0, DARK));     // B pillar
    parts.push(paint(bar([Bz, roofY], [(rear === 'box' ? D : C), roofY], s * (gx - 0.02), 0.07, 0.1)));  // roof rail
  }
  const xw = w / 2 - 0.1;
  parts.push(tag(poly([[-xw, cowl, A], [xw, cowl, A], [xw - 0.04, roofY - 0.04, Bz], [-xw + 0.04, roofY - 0.04, Bz]], [0, 0.6, -1]), 0, 12, GLASS));
  if (hasRearGlass) parts.push(tag(poly([[-xw, deck + 0.02, D], [xw, deck + 0.02, D], [xw - 0.04, roofY - 0.04, C], [-xw + 0.04, roofY - 0.04, C]], [0, 0.6, 1]), 0, 12, GLASS));
  const rEnd = rear === 'box' ? D : C;
  parts.push(tag(B(w - 0.2, 0.06, rEnd - Bz + 0.06, 0, roofY + 0.0, (Bz + rEnd) / 2), S.roofDark ? 0 : tint, 0, S.roofDark ? DARK : pc));
  if (S.rack) {
    const z0 = Bz + 0.25, z1 = rEnd - 0.2;
    for (const s of [-1, 1]) parts.push(bx(0.04, 0.04, z1 - z0, s * (w / 2 - 0.3), roofY + 0.1, (z0 + z1) / 2, 0, 11, CHROME), bx(0.04, 0.06, 0.04, s * (w / 2 - 0.3), roofY + 0.06, z0, 0, 0, DARK), bx(0.04, 0.06, 0.04, s * (w / 2 - 0.3), roofY + 0.06, z1, 0, 0, DARK));
    for (const z of [z0 + 0.1, (z0 + z1) / 2, z1 - 0.1]) parts.push(bx(w - 0.55, 0.03, 0.05, 0, roofY + 0.11, z, 0, 11, CHROME));
  }
  // ---- interior ----
  const seats = S.seats ?? [];
  for (const z of seats) for (const s of [-1, 1]) {
    const x = s * w * 0.21;
    parts.push(bx(0.46, 0.14, 0.5, x, floor + 0.12, z - 0.3, 0, 0, SEAT), bx(0.46, 0.52, 0.1, x, floor + 0.42, z, 0, 0, SEAT), bx(0.22, 0.16, 0.08, x, floor + 0.78, z, 0, 0, INT));
  }
  parts.push(bx(w - 0.4, 0.24, 0.5, 0, cowl - 0.12, A + 0.45, 0, 0, INT), bx(0.5, 0.1, 0.18, 0, cowl + 0.0, A + 0.4, 0, 0, BLK));
  parts.push(tag(B(0.36, 0.035, 0.36, 0, 0, 0).rotateX(0.95).translate(-w * 0.21, cowl + 0.16, A + 0.85), 0, 0, BLK));
  if (seats.length) parts.push(bx(0.3, 0.2, 0.9, 0, floor + 0.14, (seats[0] - 0.65 + A + 0.9) / 2, 0, 0, INT));
  // ---- details: seams, handles, sills, mirrors ----
  const dz = S.doorZ ?? [];
  for (const s of [-1, 1]) {
    for (const z of dz) parts.push(bx(0.014, belt - 0.46, 0.026, s * (w / 2 + 0.004), (belt + 0.46) / 2, z));
    for (let i = 0; i < dz.length - 1; i++) parts.push(bx(0.025, 0.035, 0.15, s * (w / 2 + 0.008), belt - 0.1, dz[i + 1] - 0.2, 0, 11, CHROME));
    if (dz.length) parts.push(bx(0.04, 0.09, dz[dz.length - 1] - dz[0] - 0.1, s * (w / 2 + 0.005), 0.4, (dz[0] + dz[dz.length - 1]) / 2, 0, 0, DARK));
    parts.push(bx(0.05, 0.05, 0.1, s * (w / 2 + 0.03), belt + 0.06, A + 0.2, 0, 0, DARK));
    parts.push(bx(0.07, 0.11, 0.2, s * (w / 2 + 0.08), belt + 0.1, A + 0.22, tint, 0, pc));
    parts.push(bx(0.02, 0.07, 0.15, s * (w / 2 + 0.121), belt + 0.1, A + 0.22, 0, 12, GLASS));
  }
  // ---- lamps, grille, plates, bumpers ----
  parts.push(...lampKit({ len, w, hy: S.hy, ty: S.ty, gy: S.gy, py: S.py, rear: !S.cabOnly, grille: S.grille ?? 1, bumper: S.bumper ?? 1 }));
  return parts;
}

// headlights, grille, plate, bumpers (front) + tail kit (rear)
function lampKit({ len, w, hy, ty, gy, py, rear = true, grille = 1, bumper = 1 }) {
  const h = len / 2, p = [];
  const gw = Math.min(1.0, w * 0.5);
  for (const s of [-1, 1]) {
    const L = s < 0 ? 8 : 9, x = s * (w / 2 - 0.3);
    p.push(bx(0.4, 0.13, 0.07, x, hy, -h - 0.005, 0, 1, HEAD), bx(0.06, 0.12, 0.2, s * (w / 2 - 0.03), hy, -h + 0.1, 0, 1, HEAD));
    p.push(bx(0.2, 0.05, 0.06, s * (w / 2 - 0.35), hy - 0.13, -h, 0, L, AMBER));
    if (rear) {
      p.push(bx(0.38, 0.13, 0.07, s * (w / 2 - 0.28), ty, h + 0.005, 0, 2, TAIL), bx(0.06, 0.12, 0.2, s * (w / 2 - 0.03), ty, h - 0.1, 0, 2, TAIL));
      p.push(bx(0.13, 0.05, 0.065, s * (w / 2 - 0.56), ty - 0.085, h + 0.008, 0, 6, WHITE), bx(0.13, 0.05, 0.065, s * (w / 2 - 0.56), ty + 0.085, h + 0.008, 0, L, AMBER));
    }
  }
  if (grille) {
    p.push(bx(gw, 0.18, 0.05, 0, gy, -h - 0.004, 0, 0, BLK));
    for (const k of [-1, 0, 1]) p.push(bx(gw - 0.04, 0.018, 0.06, 0, gy + k * 0.055, -h - 0.004, 0, 11, CHROME));
  }
  p.push(bx(0.5, 0.12, 0.02, 0, py, -h - 0.005, 0, 10, PLATE));
  if (bumper) {
    p.push(bx(w - 0.08, 0.14, 0.12, 0, 0.4, -h + 0.03, 0, 0, DARK), bx(w - 0.5, 0.03, 0.06, 0, 0.5, -h + 0.0, 0, 11, CHROME));
    if (rear) p.push(bx(w - 0.08, 0.14, 0.12, 0, 0.4, h - 0.03, 0, 0, DARK), bx(w - 0.5, 0.03, 0.06, 0, 0.5, h, 0, 11, CHROME));
  }
  if (rear) p.push(bx(0.5, 0.12, 0.02, 0, py + 0.05, h + 0.012, 0, 10, PLATE));
  return p;
}

// fixed rear lamps for cab-over models whose tail is the box, not the cab
function tailKit(w, h, y, py) {
  const p = [];
  for (const s of [-1, 1]) {
    const L = s < 0 ? 8 : 9;
    p.push(bx(0.3, 0.14, 0.07, s * (w / 2 - 0.2), y, h + 0.01, 0, 2, TAIL), bx(0.14, 0.06, 0.07, s * (w / 2 - 0.2), y - 0.14, h + 0.01, 0, 6, WHITE), bx(0.14, 0.06, 0.07, s * (w / 2 - 0.2), y + 0.14, h + 0.01, 0, L, AMBER));
  }
  p.push(bx(0.5, 0.12, 0.02, 0, py, h + 0.02, 0, 10, PLATE), bx(w - 0.2, 0.2, 0.2, 0, 0.5, h - 0.05, 0, 0, DARK));
  return p;
}

// ---------------------------------------------------------------------------
// city bus / minibus
// ---------------------------------------------------------------------------
function busModel(S) {
  const { len, w, r, sill, roofY, floorY } = S, h = len / 2, parts = [];
  const tint = 1, pc = [1, 1, 1];
  const wall = [[h, sill], [-h, sill]];
  for (const s of [-1, 1]) parts.push(tag(profile(bodyOutline(len, wall, S.wz, r, r - 0.03), 0.2, 0.03).translate(s * (w / 2 - 0.1), 0, 0), tint, 0, pc));
  parts.push(tag(B(w - 0.36, floorY - 0.3, len - 0.1, 0, (floorY + 0.3) / 2, 0), tint, 0, pc));
  parts.push(tag(B(w - 0.02, sill - 0.3, 0.12, 0, (sill + 0.3) / 2, -h + 0.06), tint, 0, pc), tag(B(w - 0.02, sill - 0.3, 0.12, 0, (sill + 0.3) / 2, h - 0.06), tint, 0, pc));
  const gt = roofY - 0.18, gb = sill + 0.05, gx = w / 2 - 0.05;
  const pil = [];
  for (let z = -h + 1.0; z < h - 0.5; z += S.pitch) pil.push(z);
  const doorA = -h + 0.45, doorB = -h + 1.95;
  for (const s of [-1, 1]) {
    const segs = s > 0 ? [[doorB + 0.05, h - 0.35]] : [[-h + 0.35, h - 0.35]];
    for (const [z0, z1] of segs) parts.push(tag(poly([[s * gx, gb, z0], [s * gx, gb, z1], [s * gx, gt, z1], [s * gx, gt, z0]], [s, 0, 0]), 0, 12, GLASS));
    for (const z of pil) if (s < 0 || z > doorB + 0.1) parts.push(bx(0.08, gt - gb + 0.05, 0.1, s * (gx + 0.01), (gt + gb) / 2, z, 1, 0, pc));
    parts.push(bx(0.09, 0.14, len - 0.5, s * (gx + 0.005), gt + 0.07, 0, tint, 0, pc));
  }
  // folding doors on the kerb (right) side
  parts.push(tag(poly([[gx + 0.01, sill - 0.55, doorA], [gx + 0.01, sill - 0.55, doorB], [gx + 0.01, gt, doorB], [gx + 0.01, gt, doorA]], [1, 0, 0]), 0, 12, lin(0.06, 0.09, 0.12)));
  for (const z of [doorA, (doorA + doorB) / 2, doorB]) parts.push(bx(0.07, gt - sill + 0.6, 0.06, gx + 0.015, (gt + sill - 0.55) / 2, z, 0, 0, DARK));
  // lower door panels (open the sill wall)
  parts.push(bx(0.2, sill - 0.5, doorB - doorA, gx - 0.1, (sill + 0.5) / 2, (doorA + doorB) / 2, 0, 0, lin(0.2, 0.2, 0.22)));
  // windscreen + rear glass
  parts.push(tag(poly([[-gx + 0.1, gb - 0.02, -h + 0.02], [gx - 0.1, gb - 0.02, -h + 0.02], [gx - 0.1, gt, -h + 0.02], [-gx + 0.1, gt, -h + 0.02]], [0, 0, -1]), 0, 12, GLASS));
  parts.push(tag(poly([[-gx + 0.3, gb + 0.3, h - 0.02], [gx - 0.3, gb + 0.3, h - 0.02], [gx - 0.3, gt, h - 0.02], [-gx + 0.3, gt, h - 0.02]], [0, 0, 1]), 0, 12, GLASS));
  parts.push(bx(0.08, gt - gb, 0.08, 0, (gt + gb) / 2, -h + 0.02, 0, 0, DARK));
  // roof
  parts.push(tag(B(w - 0.1, 0.2, len - 0.15, 0, roofY, 0), 0, 0, lin(0.78, 0.78, 0.8)), tag(B(w - 0.5, 0.24, len * 0.28, 0, roofY + 0.2, len * 0.1), 0, 0, lin(0.6, 0.6, 0.62)));
  parts.push(bx(w - 0.1, 0.22, 0.14, 0, gt + 0.12, -h + 0.07, tint, 0, pc), bx(S.sign, 0.22, 0.06, 0, gt + 0.09, -h - 0.01, 0, 5, [1, 0.6, 0.1]));
  // interior: floor, seat rows, hand rails
  const seatC = lin(0.14, 0.2, 0.42);
  for (let z = -h + 2.5; z < h - 1.0; z += S.rowStep) for (const s of [-1, 1]) {
    const x = s * (w / 2 - 0.5);
    parts.push(bx(0.5, 0.12, 0.5, x, floorY + 0.28, z, 0, 0, seatC), bx(0.5, 0.5, 0.1, x, floorY + 0.58, z + 0.24, 0, 0, seatC));
  }
  for (const s of [-1, 1]) parts.push(bx(0.04, 0.04, len - 1.8, s * 0.35, roofY - 0.4, 0.4, 0, 11, CHROME));
  for (const z of [-h + 2.4, 0, h - 1.6]) parts.push(bx(0.04, roofY - floorY - 0.6, 0.04, 0.35, (roofY + floorY) / 2 - 0.2, z, 0, 11, CHROME));
  parts.push(bx(0.5, 0.4, 0.5, -(w / 2 - 0.5), floorY + 0.3, -h + 0.9, 0, 0, INT), bx(0.4, 0.2, 0.3, 0, floorY + 1.0, -h + 0.5, 0, 0, BLK));
  // mirrors, lamps
  for (const s of [-1, 1]) parts.push(bx(0.05, 0.05, 0.3, s * (w / 2 + 0.12), gt - 0.05, -h + 0.25), bx(0.1, 0.45, 0.2, s * (w / 2 + 0.3), gt - 0.28, -h + 0.18, 0, 0, DARK), bx(0.02, 0.4, 0.15, s * (w / 2 + 0.355), gt - 0.28, -h + 0.18, 0, 12, GLASS));
  parts.push(...lampKit({ len, w, hy: 0.85, ty: 0.9, gy: 0.62, py: 0.5, grille: 1 }));
  parts.push(bx(w - 0.2, 0.28, 0.06, 0, 0.62, -h - 0.003, 0, 0, BLK));
  return parts;
}

// ---------------------------------------------------------------------------
// wheels: unit-radius, half-width 0.3, outer face on +X. Three rim styles.
// ---------------------------------------------------------------------------
function buildWheel(style) {
  const SEG = 14, p = [];
  const tire = new THREE.CylinderGeometry(1, 1, 0.6, SEG).rotateZ(Math.PI / 2);
  p.push(tag(tire, 0, 0, lin(0.06, 0.06, 0.06)));
  const face = (g) => g.rotateY(Math.PI / 2);          // plane/circle normal +Z -> +X
  const X = 0.302;
  const disc = (r, x, col, seg = SEG, light = 0) => tag(face(new THREE.CircleGeometry(r, seg)).translate(x, 0, 0), 0, light, col);
  if (style === 0) {        // 5-spoke alloy
    p.push(disc(0.66, X, lin(0.08, 0.08, 0.09)));
    p.push(tag(face(new THREE.RingGeometry(0.56, 0.68, SEG)).translate(X + 0.004, 0, 0), 0, 11, CHROME));
    for (let i = 0; i < 5; i++) p.push(tag(face(new THREE.PlaneGeometry(0.15, 0.56)).translate(0, 0.3, 0).rotateX(i * Math.PI * 2 / 5).translate(X + 0.006, 0, 0), 0, 11, CHROME));
    p.push(disc(0.17, X + 0.01, lin(0.28, 0.28, 0.3), 8));
  } else if (style === 1) { // multi-spoke sport
    p.push(disc(0.7, X, lin(0.05, 0.05, 0.06)));
    p.push(tag(face(new THREE.RingGeometry(0.6, 0.72, SEG)).translate(X + 0.004, 0, 0), 0, 11, lin(0.55, 0.57, 0.6)));
    for (let i = 0; i < 8; i++) p.push(tag(face(new THREE.PlaneGeometry(0.07, 0.6)).translate(0, 0.33, 0).rotateX(i * Math.PI / 4).translate(X + 0.006, 0, 0), 0, 11, lin(0.75, 0.77, 0.8)));
    p.push(disc(0.2, X + 0.012, lin(0.16, 0.16, 0.18), 8));
  } else {                  // steel wheel with hubcap
    p.push(disc(0.68, X, lin(0.52, 0.53, 0.55), SEG, 11));
    p.push(tag(face(new THREE.RingGeometry(0.46, 0.5, SEG)).translate(X + 0.004, 0, 0), 0, 0, lin(0.12, 0.12, 0.13)));
    for (let i = 0; i < 6; i++) p.push(tag(face(new THREE.CircleGeometry(0.06, 4)).translate(0, 0.38, 0).rotateX(i * Math.PI / 3).translate(X + 0.006, 0, 0), 0, 0, lin(0.1, 0.1, 0.11)));
    p.push(tag(new THREE.CylinderGeometry(0.28, 0.32, 0.07, 10).rotateZ(-Math.PI / 2).translate(X + 0.03, 0, 0), 0, 11, lin(0.66, 0.67, 0.7)));
  }
  return merge(p);
}

export function buildVehicleGeometries() {
  const T = {};
  const wheelsOf = (w, front, rear, inset = 0.0) => [...front, ...rear].flatMap((z) => [[-(w / 2 - 0.14 - inset), z], [(w / 2 - 0.14 - inset), z]]);
  const def = (geo, S, extra) => ({ geo: merge(geo), len: S.len, w: S.w, wheels: wheelsOf(S.w, S.wf, S.wr, S.winset ?? 0), r: S.r, speed: S.speed ?? 1, wstyle: S.wstyle ?? 0, ww: S.ww ?? 0.38, ...extra });

  // ---- sedan family ----
  {
    const S = { len: 4.6, w: 1.82, r: 0.34, wz: [-1.42, 1.38], wf: [-1.42], wr: [1.38], belt: 0.97, cowl: 0.94, deck: 0.98, roofY: 1.44, A: -1.0, B: -0.25, C: 0.95, D: 1.5, hoodF: 0.86, nose1: 0.8, nose0: 0.7, tY0: 0.68, tY1: 0.93,
      seats: [0.1, 1.0], bps: [0.3], doorZ: [-1.02, 0.3, 1.0], hy: 0.7, ty: 0.8, gy: 0.6, py: 0.47, wstyle: 0 };
    const base = carModel(S);
    T.sedan = def(base, S);
    T.taxi = def([...base, bx(0.7, 0.22, 0.3, 0, 1.56, 0.1, 0, 5, [1, 0.85, 0.3]), bx(0.74, 0.06, 0.34, 0, 1.46, 0.1, 0, 0, DARK),
      ...[-1, 1].map((s) => bx(0.02, 0.06, 2.6, s * (S.w / 2 + 0.01), 0.74, 0, 0, 0, lin(0.05, 0.05, 0.05)))], S, { wstyle: 2 });
    T.police = def([...base, bx(1.2, 0.14, 0.32, 0, 1.53, 0.05, 0, 0, DARK),
      bx(0.5, 0.12, 0.26, -0.3, 1.6, 0.05, 0, 3, [1, 0.1, 0.1]), bx(0.5, 0.12, 0.26, 0.3, 1.6, 0.05, 0, 4, [0.1, 0.3, 1]),
      ...[-1, 1].flatMap((s) => [bx(0.03, 0.34, 0.95, s * (S.w / 2 + 0.01), 0.72, -0.55, 0, 0, lin(0.92, 0.92, 0.92)), bx(0.03, 0.34, 0.9, s * (S.w / 2 + 0.01), 0.72, 0.55, 0, 0, lin(0.92, 0.92, 0.92))]),
      bx(1.2, 0.3, 0.1, 0, 0.55, -2.34, 0, 0, DARK)], S, { wstyle: 2 });
    // wagon: longer roof, near-vertical tail, roof rack
    const W = { ...S, len: 4.7, roofY: 1.46, C: 1.85, D: 2.2, tY0: 0.7, tY1: 1.0, deck: 1.0, seats: [0.1, 0.95], rack: true, wz: [-1.45, 1.55], wf: [-1.45], wr: [1.55], doorZ: [-1.02, 0.3, 1.05], wstyle: 1 };
    T.wagon = def(carModel(W), W);
  }
  // ---- compact / hatch family ----
  {
    const S = { len: 3.75, w: 1.7, r: 0.31, wz: [-1.18, 1.18], wf: [-1.18], wr: [1.18], belt: 0.93, cowl: 0.9, deck: 0.98, roofY: 1.42, A: -0.78, B: -0.12, C: 1.3, D: 1.78, hoodF: 0.8, nose1: 0.74, nose0: 0.66, tY0: 0.66, tY1: 0.92,
      seats: [0.15, 0.95], bps: [0.35], doorZ: [-0.86, 0.35, 1.0], hy: 0.68, ty: 0.78, gy: 0.58, py: 0.45, wstyle: 2, speed: 0.95 };
    const base = carModel(S);
    T.compact = def(base, S);
    T.rideshare = def([...base, bx(0.34, 0.12, 0.04, 0.45, 1.12, -0.7, 0, 5, [0.3, 1, 0.75])], S, { wstyle: 0 });
    // 3-door sporty hatch: low contrast roof, spoiler, one long door
    const H = { ...S, len: 3.85, roofY: 1.36, A: -0.7, B: 0.0, C: 1.2, D: 1.82, roofDark: true, seats: [0.15], bps: [], doorZ: [-0.86, 0.95], wstyle: 1, w: 1.74 };
    const hp = carModel(H);
    hp.push(bx(H.w - 0.3, 0.04, 0.34, 0, 1.38, 1.86), bx(0.05, 0.14, 0.1, -0.7, 1.31, 1.84), bx(0.05, 0.14, 0.1, 0.7, 1.31, 1.84),
      bx(0.2, 0.012, 3.0, 0, 1.0, -0.2, 0, 0, lin(0.9, 0.9, 0.9)));
    T.compact2 = def(hp, H);
  }
  // ---- SUV family ----
  {
    const S = { len: 4.5, w: 1.9, r: 0.38, wz: [-1.4, 1.35], wf: [-1.4], wr: [1.35], belt: 1.2, cowl: 1.12, deck: 1.18, roofY: 1.74, A: -1.3, B: -0.55, C: 1.95, D: 2.18, hoodF: 1.06, nose1: 1.0, nose0: 0.82, tY0: 0.74, tY1: 1.1,
      seats: [-0.15, 0.85], bps: [0.0, 0.95], doorZ: [-0.95, 0.0, 0.9], hy: 0.88, ty: 1.0, gy: 0.77, py: 0.55, wstyle: 1, speed: 0.95 };
    T.suv = def([...carModel(S), bx(1.4, 0.04, 1.6, 0, 1.78, 0.4, 0, 0, DARK)], { ...S }, {});
    // boxy off-roader: roof rack, black cladding, spare cover
    const X = { ...S, len: 4.4, w: 1.94, roofY: 1.82, A: -1.12, B: -0.62, C: 2.0, D: 2.18, hoodF: 1.12, nose1: 1.06, nose0: 0.9, tY1: 1.14, rack: true, wstyle: 0, bps: [-0.05, 1.0], doorZ: [-0.92, -0.05, 0.92] };
    const xp = carModel(X);
    for (const s of [-1, 1]) xp.push(bx(0.08, 0.14, 3.4, s * (X.w / 2 + 0.01), 0.52, 0.1, 0, 0, DARK));
    xp.push(bx(0.9, 0.9, 0.1, 0, 0.98, X.len / 2 + 0.06, 0, 0, lin(0.1, 0.1, 0.11)), tag(new THREE.CylinderGeometry(0.4, 0.4, 0.1, 10).rotateX(Math.PI / 2).translate(0, 0.98, X.len / 2 + 0.07), 0, 0, lin(0.05, 0.05, 0.05)));
    T.suv2 = def(xp, X);
  }
  // ---- sports coupe ----
  {
    const S = { len: 4.45, w: 1.95, r: 0.33, wz: [-1.38, 1.38], wf: [-1.38], wr: [1.38], belt: 0.86, cowl: 0.82, deck: 0.9, roofY: 1.2, A: -0.9, B: -0.2, C: 0.7, D: 1.6, hoodF: 0.66, nose1: 0.62, nose0: 0.52, tY0: 0.62, tY1: 0.88,
      seats: [0.2], bps: [], doorZ: [-0.78, 0.9], hy: 0.62, ty: 0.7, gy: 0.5, py: 0.4, wstyle: 1, speed: 1.2, floor: 0.55 };
    const p = carModel(S);
    p.push(bx(S.w - 0.1, 0.05, 0.34, 0, 1.06, 2.05), bx(0.07, 0.2, 0.1, -0.7, 0.96, 2.0), bx(0.07, 0.2, 0.1, 0.7, 0.96, 2.0), bx(0.5, 0.03, 1.4, 0, 0.88, -1.4, 0, 0, DARK),
      bx(0.14, 0.012, 4.0, -0.2, 0.93, -0.1, 0, 0, lin(0.95, 0.95, 0.95)), bx(0.14, 0.012, 4.0, 0.2, 0.93, -0.1, 0, 0, lin(0.95, 0.95, 0.95)));
    T.sports = def(p, S);
  }
  // ---- pickup family (+ urban maintenance utility) ----
  {
    const S = { len: 5.4, w: 2.0, r: 0.4, wz: [-1.75, 1.7], wf: [-1.75], wr: [1.7], belt: 1.28, cowl: 1.14, roofY: 1.9, A: -0.8, B: -0.1, C: 0.7, D: 0.82, rear: 'bed', rim: 1.2, bedFloor: 0.96, hoodF: 1.12, nose1: 1.08, nose0: 0.85,
      seats: [0.3], bps: [], doorZ: [-0.85, 0.78], hy: 0.95, ty: 1.04, gy: 0.84, py: 0.6, wstyle: 0, speed: 0.95, bumper: 0 };
    const bedParts = (Sx, z0) => {
      const h = Sx.len / 2, bl = h - z0;
      return [bx(Sx.w - 0.5, 0.025, bl - 0.1, 0, Sx.bedFloor + 0.012, (z0 + h) / 2, 0, 0, lin(0.06, 0.06, 0.065)),
        tag(B(Sx.w - 0.38, Sx.rim - Sx.bedFloor + 0.04, 0.07, 0, (Sx.rim + Sx.bedFloor) / 2, h - 0.04), 1, 0, [1, 1, 1]),
        bx(Sx.w - 0.2, 0.04, 0.08, 0, Sx.rim + 0.02, h - 0.04, 0, 11, CHROME),
        bx(Sx.w - 0.1, 0.2, 0.2, 0, 0.5, h - 0.03, 0, 11, CHROME), bx(Sx.w - 0.1, 0.18, 0.2, 0, 0.42, -h + 0.03, 0, 11, CHROME)];
    };
    const p = carModel({ ...S, bumper: 0 });
    p.push(...bedParts(S, 0.9));
    T.pickup = def(p, S);
    // crew cab + bull bar + step rails
    const X = { ...S, len: 5.7, w: 2.04, wz: [-1.9, 1.85], wf: [-1.9], wr: [1.85], A: -1.0, B: -0.3, C: 1.1, D: 1.22, roofY: 1.92, hoodF: 1.14, seats: [0.2, 1.0], bps: [0.4], doorZ: [-1.05, 0.4, 1.18], wstyle: 1, rim: 1.22, bedFloor: 0.97 };
    const xp = carModel({ ...X, bumper: 0 });
    xp.push(...bedParts(X, 1.24));
    for (const s of [-1, 1]) xp.push(bx(0.06, 0.07, 2.4, s * (X.w / 2 + 0.07), 0.38, 0.1, 0, 11, CHROME), bx(0.05, 0.6, 0.05, s * 0.5, 0.85, -X.len / 2 - 0.1, 0, 11, CHROME));
    xp.push(bx(1.2, 0.05, 0.05, 0, 1.12, -X.len / 2 - 0.1, 0, 11, CHROME), bx(1.2, 0.05, 0.05, 0, 0.62, -X.len / 2 - 0.1, 0, 11, CHROME), bx(1.25, 0.1, 0.35, 0, 1.97, -0.2, 0, 0, DARK));
    T.pickup2 = def(xp, X);
    // utility: bucket-boom maintenance truck with amber beacons
    const U = { ...S, len: 5.7, w: 2.06, wz: [-1.85, 1.85], wf: [-1.85], wr: [1.85], rim: 1.3, bedFloor: 1.02, belt: 1.3, wstyle: 2, A: -0.85, B: -0.15, C: 0.75, D: 0.87 };
    const up = carModel({ ...U, bumper: 0 });
    up.push(...bedParts(U, 0.95));
    const piv = [2.35, 1.35], tip = [0.55, 3.9];
    up.push(bx(U.w - 0.3, 0.14, 2.4, 0, 1.34, 1.7, 1), tag(bar(piv, tip, 0, 0.24, 0.2), 0, 0, lin(0.85, 0.85, 0.85)), tag(bar([piv[0] - 0.15, piv[1] - 0.1], [tip[0] + 0.25, tip[1] - 0.45], 0, 0.14, 0.14), 0, 11, CHROME),
      bx(0.5, 0.5, 0.5, 0, 1.6, piv[0], 0, 0, lin(0.35, 0.36, 0.38)));
    up.push(bx(0.95, 0.08, 0.95, 0, tip[1] - 0.2, tip[0] - 0.1, 0, 0, lin(0.35, 0.36, 0.38)));
    for (const [dx, dz] of [[-0.46, -0.46], [0.46, -0.46], [-0.46, 0.46], [0.46, 0.46]]) up.push(bx(0.05, 0.62, 0.05, dx, tip[1] + 0.12, tip[0] - 0.1 + dz, 0, 0, lin(0.9, 0.5, 0.05)));
    for (const dz of [-0.46, 0.46]) up.push(bx(0.95, 0.05, 0.05, 0, tip[1] + 0.4, tip[0] - 0.1 + dz, 0, 0, lin(0.9, 0.5, 0.05)));
    for (const s of [-1, 1]) up.push(bx(0.5, 0.7, 1.6, s * (U.w / 2 - 0.3), 1.55, 1.9, 1), bx(0.05, 0.1, 0.4, s * (U.w / 2 - 0.05), 1.65, 2.4, 0, 7, AMBER), bx(0.08, 0.8, 0.08, s * (U.w / 2 - 0.12), 0.7, 1.15, 0, 0, DARK));
    up.push(bx(0.5, 0.14, 0.22, 0, 2.0, 0.15, 0, 7, AMBER), bx(0.56, 0.05, 0.26, 0, 1.94, 0.15, 0, 0, DARK), bx(U.w - 0.3, 0.14, 0.03, 0, 0.72, U.len / 2 + 0.03, 0, 0, lin(0.95, 0.8, 0.05)), bx(0.34, 0.14, 0.04, -0.5, 0.72, U.len / 2 + 0.035, 0, 0, BLK), bx(0.34, 0.14, 0.04, 0.5, 0.72, U.len / 2 + 0.035, 0, 0, BLK));
    T.utility = def(up, U, { speed: 0.85 });
  }
  // ---- panel van + delivery van ----
  {
    const S = { len: 5.3, w: 2.0, r: 0.38, wz: [-1.7, 1.75], wf: [-1.7], wr: [1.75], rear: 'box', boxY: 2.42, belt: 1.4, cowl: 1.32, roofY: 2.44, A: -2.2, B: -1.6, C: -0.7, D: -0.7, hoodF: 1.26, nose1: 1.2, nose0: 0.92,
      seats: [-0.95], bps: [-1.45], doorZ: [-2.05, -1.45, -0.75], hy: 0.85, ty: 0.9, gy: 0.74, py: 0.55, wstyle: 2, speed: 0.9 };
    const base = carModel({ ...S, cabOnly: false });
    const side = [-1, 1].flatMap((s) => [bx(0.014, 1.0, 0.03, s * (S.w / 2 + 0.004), 1.6, 0.4), bx(0.014, 1.0, 0.03, s * (S.w / 2 + 0.004), 1.6, 2.2), bx(0.014, 0.03, 1.8, s * (S.w / 2 + 0.004), 1.1, 1.3), bx(0.02, 0.05, 0.2, s * (S.w / 2 + 0.01), 1.6, 0.55, 0, 11, CHROME)]);
    const vparts = [...base, ...side, bx(1.4, 0.03, 1.8, 0, 2.43, 1.0, 0, 0, lin(0.8, 0.8, 0.82)), bx(0.8, 0.04, 0.04, 0, 1.9, S.len / 2 + 0.02, 0, 0, DARK)];
    T.van = def(vparts, S);
    T.delivery = def([...vparts, bx(S.w + 0.04, 0.9, 2.8, 0, 1.6, 0.9, 0, 0, lin(0.95, 0.55, 0.1)), bx(S.w + 0.04, 0.18, 2.8, 0, 1.0, 0.9, 0, 0, lin(0.15, 0.2, 0.45)), bx(1.2, 0.3, 0.03, 0, 1.75, S.len / 2 + 0.03, 0, 0, lin(0.95, 0.55, 0.1))], S);
  }
  // ---- ambulance ----
  {
    const S = { len: 6, w: 2.1, r: 0.4, wz: [-1.95, 1.9], wf: [-1.95], wr: [1.9], rear: 'box', boxY: 2.62, belt: 1.5, cowl: 1.4, roofY: 2.64, A: -2.3, B: -1.7, C: -0.9, D: -0.9, hoodF: 1.3, nose1: 1.24, nose0: 0.96, tint: 0, paint: lin(0.95, 0.95, 0.95),
      seats: [-1.1], bps: [-1.5], doorZ: [-2.15, -1.5, -0.95], hy: 0.85, ty: 0.9, gy: 0.74, py: 0.55, wstyle: 2, speed: 0.95 };
    const p = carModel(S);
    const red = lin(0.85, 0.08, 0.06);
    p.push(bx(S.w + 0.03, 0.25, S.len - 0.2, 0, 1.25, 0, 0, 0, red), bx(0.5, 0.14, 0.25, -0.35, 2.74, -1.5, 0, 3, [1, 0.1, 0.1]), bx(0.5, 0.14, 0.25, 0.35, 2.74, -1.5, 0, 4, [0.1, 0.3, 1]), bx(1.3, 0.1, 0.3, 0, 2.7, -1.5, 0, 0, DARK));
    for (const s of [-1, 1]) p.push(bx(0.02, 0.6, 0.18, s * (S.w / 2 + 0.01), 1.85, 0.4, 0, 0, red), bx(0.02, 0.18, 0.6, s * (S.w / 2 + 0.01), 1.85, 0.4, 0, 0, red), bx(0.02, 0.4, 0.03, s * (S.w / 2 + 0.01), 1.8, 2.2), bx(0.025, 0.4, 0.2, s * (S.w / 2 + 0.01), 1.8, 1.3, 0, 12, GLASS));
    p.push(bx(0.9, 0.9, 0.04, 0, 1.9, 3.03, 0, 0, lin(0.9, 0.9, 0.9)), bx(0.05, 2.0, 0.05, 0, 1.6, 3.03), bx(0.5, 0.14, 0.14, -0.7, 2.7, 3.0, 0, 3, [1, 0.1, 0.1]), bx(0.5, 0.14, 0.14, 0.7, 2.7, 3.0, 0, 4, [0.1, 0.3, 1]), ...tailKit(S.w, 3.0, 1.0, 0.7));
    T.ambulance = def(p, S);
  }
  // ---- city bus ----
  {
    const S = { len: 12, w: 2.55, r: 0.5, wz: [-4, 3.6], wf: [-4], wr: [3.6], sill: 1.25, roofY: 3.0, floorY: 0.95, pitch: 1.45, rowStep: 1.15, sign: 1.8, wstyle: 2, speed: 0.75 };
    T.bus = def(busModel(S), S, { ww: 0.5 });
    const M = { len: 7.2, w: 2.2, r: 0.42, wz: [-2.4, 2.4], wf: [-2.4], wr: [2.4], sill: 1.15, roofY: 2.8, floorY: 0.9, pitch: 1.3, rowStep: 1.2, sign: 1.2, wstyle: 2, speed: 0.85 };
    T.minibus = def(busModel(M), M, { ww: 0.42 });
  }
  // ---- heavy trucks (cab shell + custom bodies) ----
  const cab = (S, z0, axle) => carModel({ len: 1.8, w: S.w, r: S.r, wz: [axle - z0], rear: 'box', boxY: 2.45, belt: 1.6, cowl: 1.5, roofY: 2.47, A: -0.78, B: -0.5, C: 0.78, D: 0.78, hoodF: 1.46, nose1: 1.42, nose0: 1.0, cabOnly: true,
    seats: [0.4], bps: [0.1], doorZ: [-0.82, 0.1, 0.72], hy: 0.9, ty: 0.9, gy: 0.7, py: 0.5, floor: 0.9, ...(S.cab || {}) }).map((g) => g.translate(0, 0, z0));
  {
    const S = { len: 8, w: 2.4, r: 0.48, wf: [-3.0], wr: [2.4, 3.3], wstyle: 2, speed: 0.8 };
    const p = [...cab(S, -3.1, -3.0), bx(S.w - 0.4, 0.3, 7.6, 0, 0.62, 0, 0, 0, DARK),
      tag(B(S.w + 0.05, 2.9, 5.6, 0, 2.05, 1.2), 0, 0, lin(0.85, 0.85, 0.83)), bx(S.w + 0.07, 0.08, 5.6, 0, 3.52, 1.2, 0, 0, lin(0.7, 0.7, 0.72)), ...tailKit(S.w, S.len / 2, 0.95, 0.65)];
    for (const s of [-1, 1]) p.push(bx(0.03, 2.6, 0.03, s * (S.w / 2 + 0.03), 2.05, 0.6), bx(0.03, 2.6, 0.03, s * (S.w / 2 + 0.03), 2.05, 2.8), bx(0.1, 0.1, 0.18, s * (S.w / 2 + 0.2), 2.1, -3.65, 0, 0, DARK), bx(0.04, 0.5, 0.2, s * (S.w / 2 + 0.26), 2.15, -3.65, 0, 12, GLASS));
    p.push(bx(0.03, 2.6, 0.03, 0, 2.05, S.len / 2 + 0.03, 0, 0, DARK), bx(0.7, 0.03, 0.03, 0, 1.7, 4.02), bx(0.05, 0.2, 0.05, 0.9, 1.9, 4.03, 0, 11, CHROME));
    T.truck = def(p, { ...S, wz: [] }, {});
    T.truck.wheels = [-1.05, 1.05].flatMap((x) => [-3.0, 2.4, 3.3].map((z) => [x, z]));
    T.truck.ww = 0.5;
  }
  // ---- garbage truck ----
  {
    const S = { len: 8.6, w: 2.5, r: 0.52, wf: [-3.2], wr: [2.2, 3.3], wstyle: 2, speed: 0.7, cab: { tint: 0, paint: lin(0.92, 0.92, 0.9) } };
    const hopper = tag(profile([[-1.9, 0.9], [-1.9, 3.2], [3.2, 3.2], [4.3, 2.4], [4.3, 0.9]], S.w), 1, 0, [1, 1, 1]);
    const p = [...cab({ ...S, w: 2.5 }, -3.4, -3.2), hopper, bx(S.w - 0.3, 0.3, 8.2, 0, 0.62, 0, 0, 0, DARK), bx(S.w - 0.4, 0.6, 0.6, 0, 1.0, 4.4, 0, 0, lin(0.15, 0.15, 0.16)), bx(0.5, 0.14, 0.22, 0, 3.4, -1.9, 0, 7, AMBER), bx(0.4, 0.12, 0.22, 0, 3.35, 4.0, 0, 7, AMBER),
      ...tailKit(S.w, 4.3, 1.3, 0.8)];
    for (const s of [-1, 1]) p.push(bx(0.03, 1.8, 0.3, s * (S.w / 2 + 0.015), 1.8, 3.4), bx(0.03, 0.12, 5.2, s * (S.w / 2 + 0.015), 2.2, 0.8, 0, 0, lin(0.12, 0.4, 0.2)));
    T.garbage = def(p, { ...S, wz: [] });
    T.garbage.wheels = [-1.08, 1.08].flatMap((x) => [-3.2, 2.2, 3.3].map((z) => [x, z]));
    T.garbage.ww = 0.52;
  }
  // ---- fire engine ----
  {
    const S = { len: 9.4, w: 2.5, r: 0.52, wf: [-3.4], wr: [2.6, 3.6], wstyle: 2, speed: 0.85 };
    const c = cab({ ...S, cab: { A: -0.8, hoodF: 1.5 } }, -3.6, -3.4);
    const bodyR = tag(B(S.w, 2.3, 6.9, 0, 1.65, 1.15), 1, 0, [1, 1, 1]);
    const white = lin(0.95, 0.92, 0.85);
    const ladder = [tag(B(0.9, 0.16, 7.6, 0, 3.0, 0.6), 0, 11, CHROME), ...[-0.45, 0.45].map((x) => tag(B(0.08, 0.3, 7.6, x, 3.18, 0.6), 0, 11, CHROME))];
    for (let z = -3; z < 4.2; z += 0.5) ladder.push(bx(0.9, 0.04, 0.04, 0, 3.12, z, 0, 11, CHROME));
    const lockers = [-1, 1].flatMap((s) => [tag(B(0.03, 1.3, 2.4, s * (S.w / 2 + 0.01), 1.6, 0.0), 0, 11, lin(0.55, 0.56, 0.58)), tag(B(0.03, 1.3, 2.4, s * (S.w / 2 + 0.01), 1.6, 2.6), 0, 11, lin(0.55, 0.56, 0.58))]);
    const p = [...c, bodyR, ...ladder, ...lockers, bx(S.w + 0.05, 0.16, 6.8, 0, 0.85, 1.15, 0, 0, white), bx(S.w + 0.05, 0.1, 3.8, 0, 2.3, -2.6 + 0.0, 0, 0, white), bx(S.w - 0.4, 0.3, 9.0, 0, 0.62, 0, 0, 0, DARK),
      bx(0.7, 0.16, 0.3, -0.45, 2.92, -4.4, 0, 3, [1, 0.1, 0.1]), bx(0.7, 0.16, 0.3, 0.45, 2.92, -4.4, 0, 3, [1, 0.1, 0.1]), bx(0.5, 0.14, 0.2, -0.8, 3.2, 4.2, 0, 3, [1, 0.1, 0.1]), bx(0.5, 0.14, 0.2, 0.8, 3.2, 4.2, 0, 4, [0.1, 0.3, 1]), ...tailKit(S.w, 4.7, 1.0, 0.7)];
    T.fire = def(p, { ...S, wz: [] });
    T.fire.wheels = [-1.08, 1.08].flatMap((x) => [-3.4, 2.6, 3.6].map((z) => [x, z]));
    T.fire.ww = 0.52;
  }
  // ---- motorcycle + rider ----
  {
    const len = 2.1, w = 0.6;
    const frame = tag(profile([[-0.9, 0.45], [0.9, 0.45], [0.75, 0.8], [0.2, 0.95], [-0.4, 0.9], [-0.85, 0.75]], 0.36, 0.05), 1, 0, [1, 1, 1]);
    const dk = lin(0.15, 0.15, 0.18);
    const rider = [
      tag(B(0.36, 0.55, 0.3, 0, 1.25, 0.1), 0, 0, dk),
      tag(new THREE.SphereGeometry(0.15, 10, 8).translate(0, 1.66, -0.05), 0, 0, lin(0.1, 0.1, 0.12)),
      tag(B(0.14, 0.45, 0.14, -0.16, 0.85, -0.05), 0, 0, lin(0.15, 0.17, 0.25)), tag(B(0.14, 0.45, 0.14, 0.16, 0.85, -0.05), 0, 0, lin(0.15, 0.17, 0.25)),
      tag(B(0.1, 0.4, 0.1, -0.22, 1.25, -0.3), 0, 0, dk), tag(B(0.1, 0.4, 0.1, 0.22, 1.25, -0.3), 0, 0, dk),
    ];
    T.moto = { geo: merge([frame, ...rider, bx(0.18, 0.12, 0.08, 0, 0.9, -1.0, 0, 1, HEAD), bx(0.16, 0.08, 0.06, 0, 0.8, 1.0, 0, 2, TAIL), bx(0.22, 0.08, 0.04, 0, 0.7, 1.05, 0, 10, PLATE),
      bx(0.04, 0.04, 0.3, -0.32, 1.12, -0.5), bx(0.04, 0.04, 0.3, 0.32, 1.12, -0.5), bx(0.1, 0.06, 0.06, -0.38, 1.16, -0.42, 0, 8, AMBER), bx(0.1, 0.06, 0.06, 0.38, 1.16, -0.42, 0, 9, AMBER),
      bx(0.2, 0.2, 0.5, 0, 0.55, 0.1, 0, 11, CHROME), bx(0.05, 0.5, 0.05, 0, 0.55, -0.82)]), len, w, wheels: [[0, -0.75], [0, 0.75]], r: 0.32, speed: 1.1, wstyle: 1, ww: 0.22 };
  }
  T.wheels = [0, 1, 2].map(buildWheel);
  T.wheel = T.wheels[0];
  return T;
}

// Shared vehicle material: instance colour on painted parts, lights emissive
// by night/brake/siren flags. aFlags per instance (vec4):
//   x brake 0..1 (continuous) · y siren · z damage
//   w turn signal (-1 left, 0, +1 right) + 4 when reversing
// damage 0..1 dents, scuffs and chars the body, and 1..2 marks a burning
// wreck (embers glowing through the char).
export function vehicleMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.22 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = ENV.uNight;
    sh.uniforms.uTime = ENV.uTime;
    sh.uniforms.uCityLights = ENV.uCityLights;
    sh.uniforms.uWet = ENV.uWet;
    sh.uniforms.uSkyColor = ENV.uSkyColor;
    sh.uniforms.uFogColor = ENV.uFogColor;
    sh.uniforms.uSunDir = ENV.uSunDir;
    sh.uniforms.uSunColor = ENV.uSunColor;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aTint; attribute float aLight; attribute vec4 aFlags;
        varying float vTint; varying float vLight; varying vec4 vFlags; varying vec3 vInstCol; varying vec3 vLocal;
        float vhash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLocal = position;
        {
          // crumple: per-panel dents that deepen with damage, roof sags on wrecks
          float dmg = min(aFlags.z, 1.0);
          if (dmg > 0.2) {
            float n = vhash(floor(position * 2.6));
            transformed -= normal * n * (dmg - 0.2) * 0.16;
            transformed.y -= max(0.0, position.y - 1.0) * smoothstep(0.75, 1.0, dmg) * 0.22;
          }
        }`)
      .replace('#include <color_vertex>', `
        vColor = vec4(color, 1.0);
        vTint = aTint; vLight = aLight; vFlags = aFlags;
        #ifdef USE_INSTANCING_COLOR
          vInstCol = instanceColor;
        #else
          vInstCol = vec3(1.0);
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vTint; varying float vLight; varying vec4 vFlags; varying vec3 vInstCol; varying vec3 vLocal;
        uniform float uNight; uniform float uTime; uniform float uCityLights; uniform float uWet;
        uniform vec3 uSkyColor; uniform vec3 uFogColor; uniform vec3 uSunDir; uniform vec3 uSunColor;
        float fhash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float fnoise(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(fhash(i), fhash(i + vec3(1,0,0)), f.x), mix(fhash(i + vec3(0,1,0)), fhash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(fhash(i + vec3(0,0,1)), fhash(i + vec3(1,0,1)), f.x), mix(fhash(i + vec3(0,1,1)), fhash(i + vec3(1,1,1)), f.x), f.y), f.z); }
        float vDmg; float vBurn; float vChar; int vL; float vRev; float vTurn; float vFres;`)
      .replace('#include <color_fragment>', `
        vL = int(vLight + 0.5);
        vRev = step(2.0, vFlags.w);
        vTurn = vFlags.w - 4.0 * vRev;
        diffuseColor.rgb = mix(vColor.rgb, vInstCol, vTint);
        vDmg = min(vFlags.z, 1.0);
        vBurn = max(vFlags.z - 1.0, 0.0);
        vChar = 0.0;
        {
          // glass: screen-door translucency up close (order independent), opaque far away
          vec3 Nf = normalize(vNormal);
          vec3 Vf = normalize(vViewPosition);
          vFres = pow(1.0 - clamp(abs(dot(Nf, Vf)), 0.0, 1.0), 3.0);
          if (vL == 12) {
            float cov = 0.36 * (1.0 - vFres) * (1.0 - smoothstep(25.0, 55.0, length(vViewPosition))) * (1.0 - smoothstep(0.55, 0.75, vDmg));
            float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            if (ign < cov) discard;
          }
        }
        if (vDmg > 0.01) {
          float n = fnoise(vLocal * 3.1) * 0.65 + fnoise(vLocal * 9.0) * 0.35;
          // scuffs and bare-metal scratches first, then soot, then a burnt-out shell
          float scratch = step(0.86, fnoise(vec3(vLocal.x * 22.0, vLocal.y * 2.0, vLocal.z * 22.0))) * smoothstep(0.1, 0.4, vDmg) * vTint;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.56, 0.58), scratch * 0.7);
          vChar = clamp((vDmg - 0.35) * 2.2 + (n - 0.5) * 1.2, 0.0, 1.0);
          if (vDmg > 0.999) vChar = max(vChar, 0.82 + n * 0.18);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.028), vChar);
          // shattered glass reads dark and matte
          if (vL == 12) diffuseColor.rgb *= 1.0 - smoothstep(0.45, 0.7, vDmg) * 0.8;
        }
        if (vL == 10) {
          // fictional plate: pale plate with a dark band of block characters
          float chars = step(0.5, fract(vLocal.x * 24.0 + vLocal.z * 24.0)) * step(abs(fract(vLocal.y * 8.33) - 0.5), 0.28);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.07, 0.12), chars * 0.85);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = vTint > 0.5 ? 0.3 : (vL == 12 ? 0.08 : (vL == 11 ? 0.18 : 0.6));
        roughnessFactor = mix(roughnessFactor, 0.12, uWet * (vL == 12 || vTint > 0.5 ? 1.0 : 0.0));
        roughnessFactor = mix(roughnessFactor, 0.95, vChar);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = vTint > 0.5 ? 0.25 : (vL == 12 ? 0.0 : 0.15);
        metalnessFactor = mix(metalnessFactor, 0.05, vChar);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float on = max(uCityLights, 0.15);
          vec3 e = vec3(0.0);
          float blink = step(0.0, sin(uTime * 7.0));
          if (vL == 1) e = vColor.rgb * 5.0 * on;
          else if (vL == 2) e = vColor.rgb * (1.2 * on + vFlags.x * 5.0);
          else if (vL == 3) e = vColor.rgb * vFlags.y * 9.0 * step(0.0, sin(uTime * 14.0));
          else if (vL == 4) e = vColor.rgb * vFlags.y * 9.0 * step(0.0, -sin(uTime * 14.0));
          else if (vL == 5) e = vColor.rgb * 2.5 * on;
          else if (vL == 6) e = vColor.rgb * vRev * 6.0;
          else if (vL == 7) e = vColor.rgb * (1.2 + 7.0 * step(0.0, sin(uTime * 9.0))) * (0.3 + 0.7 * clamp(uNight + uCityLights, 0.0, 1.0));
          else if (vL == 8) e = vColor.rgb * (0.15 * on + 7.0 * blink * step(0.5, -vTurn));
          else if (vL == 9) e = vColor.rgb * (0.15 * on + 7.0 * blink * step(0.5, vTurn));
          // dead electrics on a smashed car (brake/alarm flashers survive)
          if (vL == 1) e *= 1.0 - smoothstep(0.6, 0.75, vDmg);
          if (vL == 5) e *= 1.0 - step(0.6, vDmg);
          totalEmissiveRadiance += e;
          // embers glowing through the char of a burning wreck
          if (vBurn > 0.0) {
            float em = fnoise(vLocal * 5.0 + vec3(0.0, uTime * 0.7, 0.0));
            totalEmissiveRadiance += vec3(1.0, 0.32, 0.06) * smoothstep(0.55, 0.85, em) * vBurn * 3.0 * (0.7 + 0.3 * sin(uTime * 9.0 + vLocal.x * 5.0));
          }
        }`)
      .replace('#include <opaque_fragment>', `
        {
          // fake clear-coat / glass / chrome reflection of the sky dome (no scene env map in Free Roam)
          float k = vTint > 0.5 ? 0.36 : (vL == 12 ? 1.1 : (vL == 11 ? 0.8 : 0.0));
          if (k > 0.0) {
            vec3 Vr = normalize(vViewPosition);
            vec3 R = inverseTransformDirection(reflect(-Vr, normal), viewMatrix);
            float up = smoothstep(-0.05, 0.75, R.y);
            vec3 env = mix(uFogColor * 0.55, uSkyColor * 1.1, up);
            env += uSunColor * pow(max(dot(R, normalize(uSunDir)), 0.0), 140.0) * 1.4 * (1.0 - uNight);
            env *= 1.0 - 0.8 * uNight;
            float fr = 0.06 + 0.94 * vFres;
            if (vL == 11) fr = 0.55 + 0.45 * vFres;
            outgoingLight += env * fr * k * (1.0 + uWet) * (1.0 - vChar);
          }
        }
        #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'vehicle-v3';
  return m;
}

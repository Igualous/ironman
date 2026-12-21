import { lin, linRGB } from './geobuf.js';

// ---------------------------------------------------------------------------
// Walk-in shop rooms (docs/expansao-spec.md §5). A unit marked `enter` in the
// retail podium (archetypes.js) gets a room 7.6-11.6 m deep carved into the
// building core. planRoom(u) lays out its furniture deterministically from the
// unit seed; the same plan feeds
//   - buildRoom()            static geometry (streamed with the storefront), and
//   - src/world/interiors    NPC posts / seats, interactables, TVs, furniture
//                            push-out and the door.
// Unit-local frame: a along the facade (tangent), o outward (the room is
// o < 0), y up from the street; floor top at Y.
// ---------------------------------------------------------------------------
const L = (h) => lin(h);
const MATTE = [0, 0.05, 0.85, 0], METAL = [0, 0.8, 0.35, 0], GLOSS = [0, 0.1, 0.3, 0];
const glow = (e) => [e, 0, 0.5, 0];
export const ROOM_Y = 0.17;
const Y = ROOM_Y;

function rngOf(seed) {
  let a = (Math.floor(seed * 2654435761) ^ 0x5bd1e995) >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const PAL = [linRGB(0.8, 0.2, 0.2), linRGB(0.2, 0.4, 0.8), linRGB(0.9, 0.8, 0.3), linRGB(0.2, 0.6, 0.35), linRGB(0.85, 0.85, 0.85), linRGB(0.15, 0.15, 0.15), linRGB(0.6, 0.3, 0.6), linRGB(0.95, 0.55, 0.15)];

// --------------------------------------------------------------- the plan
export function planRoom(u) {
  if (u._plan) return u._plan;
  const t = u.type, r = rngOf(u.seed + 0.123);
  const W = u.w, D = u.dep;
  const AL = -W / 2 + 0.55, AR = W / 2 - 0.55, OB = -D + 0.25, OF = -0.3;
  const door = { a: u.doorA, w: u.doorW };
  const P = { W, D, AL, AR, OB, OF, door, pieces: [], staff: [], seats: [], spots: [], tvs: [], acts: [], blocks: [], cat: t.cat };
  const piece = (kind, o) => { const p = { kind, ...o }; P.pieces.push(p); return p; };
  const block = (a0, a1, o0, o1) => P.blocks.push({ a0: Math.min(a0, a1), a1: Math.max(a0, a1), o0: Math.min(o0, o1), o1: Math.max(o0, o1) });
  const act = (kind, a, o, label, extra = {}) => P.acts.push({ kind, a, o, label, r: extra.r ?? 1.5, ...extra });
  // the doorway corridor stays clear: nothing within 1.5 m of the door line for the first 3.2 m
  const clear = (a, o, rad = 0.6) => !(Math.abs(a - door.a) < door.w / 2 + 0.9 + rad && o > -3.4 - rad);
  const inRoom = (a, o, rad = 0.4) => a - rad > AL && a + rad < AR && o - rad > OB && o + rad < OF;
  // a counter with someone behind it (staff stands toward the back wall, facing the door side)
  const counter = (a, o, w, col, label, role = 'cashier', top = null) => {
    piece('counter', { a, o, w, d: 0.7, col, top });
    block(a - w / 2, a + w / 2, o - 0.35, o + 0.35);
    P.staff.push({ a: a + (r() - 0.5) * Math.max(0, w - 1.2), o: o - 0.85, face: [0, 1], role });
    act('counter', a, o + 0.75, label, { r: Math.max(1.4, w / 2) });
  };
  const tables = (o0, o1, step, col, chairCol, rad = 0.4) => {
    for (let o = o1; o >= o0; o -= step) {
      for (let a = AL + 1.1; a <= AR - 1.1; a += 2.3) {
        if (!clear(a, o, 1) || !inRoom(a, o, 1)) continue;
        piece('table', { a, o, r: rad, col });
        block(a - rad, a + rad, o - rad, o + rad);
        for (const s of [-1, 1]) {
          piece('chair', { a: a + s * 0.62, o, face: [-s, 0], col: chairCol });
          P.seats.push({ a: a + s * 0.62, o, face: [-s, 0] });
        }
      }
    }
  };
  const tvOnSide = (side, o, y = 2.3, w = 1.3) => {
    const a = side < 0 ? AL - 0.05 : AR + 0.05;
    P.tvs.push({ a, o, y, w, h: w * 0.56, face: [-side, 0] });
    act('tv', a - side * 1.0, o, 'TV', { tv: P.tvs.length - 1, r: 1.6 });
  };
  const wall = L(t.wall), acc = t.accent != null ? L(t.accent) : L(t.fascia), steel = linRGB(0.62, 0.64, 0.66);
  const pc = () => PAL[Math.floor(r() * PAL.length)];

  switch (t.cat) {
    case 'cafe': case 'bakery': case 'burger': case 'restaurant': {
      const food = t.cat;
      // kitchen line along the back wall (hood, stove, prep, fridge) and the pass counter
      piece('kitchen', { a: (AL + AR) / 2, o: OB + 0.45, w: AR - AL - 0.2, hot: food !== 'cafe' && food !== 'bakery' });
      block(AL, AR, OB, OB + 0.8);
      P.staff.push({ a: AL + 1 + r() * (AR - AL - 2), o: OB + 1.25, face: [0, -1], role: 'cook' });
      const cw = Math.min(AR - AL - 1.4, food === 'restaurant' ? 4 : 5.5);
      const ca = r() < 0.5 ? AL + cw / 2 : AR - cw / 2;
      counter(ca, OB + 2.15, cw, food === 'burger' ? L(t.pier) : linRGB(0.3, 0.19, 0.11), food === 'restaurant' ? 'ORDER AT THE BAR' : 'ORDER', 'cashier', food === 'cafe' || food === 'bakery' ? 'case' : food === 'burger' ? 'register' : 'taps');
      piece('menu', { a: ca, o: OB + 0.02, y: 2.55, w: Math.min(cw, 3.6) });
      tables(OB + 3.4, -1.25, food === 'restaurant' ? 2.0 : 1.9, food === 'restaurant' ? linRGB(0.62, 0.12, 0.1) : food === 'burger' ? linRGB(0.92, 0.9, 0.86) : linRGB(0.5, 0.34, 0.2), food === 'burger' ? linRGB(0.8, 0.1, 0.1) : linRGB(0.3, 0.2, 0.12), food === 'restaurant' ? 0.45 : 0.4);
      if (food === 'restaurant' || food === 'burger') tvOnSide(ca < 0 ? 1 : -1, (OB + OF) / 2, 2.35, 1.4);
      piece('plant', { a: door.a + (door.a < 0 ? 1.6 : -1.6), o: -0.7 });
      break;
    }
    case 'fashion': case 'sports': {
      // two rails of clothes, mannequins at the window, fitting rooms at the back, counter
      const fit = r() < 0.5 ? -1 : 1;
      const fa0 = fit < 0 ? AL : AR - 2.6, fa1 = fa0 + 2.6;
      piece('fitting', { a0: fa0, a1: fa1, o0: OB, o1: OB + 1.6, col: acc });
      block(fa0, fa1, OB, OB + 1.6);
      act('fitting', (fa0 + fa1) / 2, OB + 2.1, 'FITTING ROOM');
      const ca = fit < 0 ? AR - 1.4 : AL + 1.4;
      counter(ca, OB + 1.0, 2.2, L(t.pier), 'CHECKOUT', 'sales');
      for (const o of [OB + 3.0, OB + 4.6].filter((o) => o < -3.2)) {
        for (let a = AL + 1.4; a <= AR - 1.4; a += 3.0) {
          if (!clear(a, o, 1)) continue;
          piece('rack', { a, o, w: 1.8, gear: t.cat === 'sports' });
          block(a - 0.95, a + 0.95, o - 0.3, o + 0.3);
          P.spots.push({ a, o: o + 0.75, face: [0, -1] });
          act('look', a, o + 0.8, t.cat === 'sports' ? 'BROWSE GEAR' : 'BROWSE CLOTHES', { what: t.cat === 'sports' ? 'gear' : 'clothes' });
        }
      }
      for (let a = AL + 0.6; a <= AR - 0.6; a += 1.5) if (clear(a, -0.9, 0.3)) piece('mannequin', { a, o: -0.8, col: (Math.round(a) & 1) ? acc : pc() });
      piece('mirror', { a: fit < 0 ? AR + 0.02 : AL - 0.02, o: (OB + OF) / 2, side: fit < 0 ? 1 : -1 });
      // a table of folded stock in the middle
      const ta = (AL + AR) / 2, to = Math.max(OB + 5.8, -3.9);
      if (clear(ta, to, 1) && to < -1.5) { piece('stock', { a: ta, o: to, w: 1.8 }); block(ta - 0.9, ta + 0.9, to - 0.45, to + 0.45); P.spots.push({ a: ta, o: to + 0.85, face: [0, -1] }); }
      break;
    }
    case 'tech': {
      // TV wall on the back, demo tables, side shelves, service counter
      const n = Math.max(2, Math.min(5, Math.floor((AR - AL) / 1.9)));
      for (let i = 0; i < n; i++) { const a = AL + (i + 0.5) * ((AR - AL) / n); P.tvs.push({ a, o: OB - 0.05, y: 1.85 + (i % 2) * 0.05, w: 1.5, h: 0.84, face: [0, 1] }); }
      act('tv', (AL + AR) / 2, OB + 1.4, 'TV WALL', { tv: -1, r: 2.2 });
      for (let o = OB + 2.4; o <= -2.0; o += 2.6) {
        for (let a = AL + 1.4; a <= AR - 1.4; a += 3.1) {
          if (!clear(a, o, 1.1)) continue;
          piece('demo', { a, o, w: 2.0 });
          block(a - 1.05, a + 1.05, o - 0.5, o + 0.5);
          P.spots.push({ a: a + (r() - 0.5), o: o + 0.95, face: [0, -1] });
          act('device', a, o + 0.9, 'TRY A DEMO UNIT', { r: 1.3 });
        }
      }
      const side = door.a < 0 ? 1 : -1;
      piece('wallShelf', { a: side > 0 ? AR - 0.2 : AL + 0.2, o: (OB + OF) / 2 - 0.5, len: Math.min(4, D - 4), side });
      counter(side > 0 ? AR - 1.3 : AL + 1.3, -2.0, 2.0, linRGB(0.12, 0.12, 0.14), 'SERVICE DESK', 'sales');
      break;
    }
    case 'market': case 'convenience': case 'pharmacy': {
      // aisles run front-to-back; coolers (or the pharmacy counter) on the back wall; tills by the door
      const pharm = t.cat === 'pharmacy';
      if (pharm) counter((AL + AR) / 2, OB + 1.0, Math.min(4, AR - AL - 1), L(t.pier), 'PHARMACY COUNTER', 'pharmacist');
      else { piece('fridge', { a: (AL + AR) / 2, o: OB + 0.4, w: AR - AL - 0.2 }); block(AL, AR, OB, OB + 0.75); act('look', (AL + AR) / 2, OB + 1.4, 'COOLERS', { what: 'cooler', r: 2.5 }); }
      const tillSide = door.a < 0 ? 1 : -1;
      const ta = tillSide > 0 ? AR - 1.1 : AL + 1.1;
      counter(ta, -1.9, 1.6, L(t.pier), 'CHECKOUT', 'cashier', 'register');
      const o0 = OB + (pharm ? 2.3 : 1.7), o1 = -3.5;
      if (o1 - o0 > 1.2) {
        for (let a = AL + 1.2; a <= AR - 1.2; a += 2.3) {
          if (Math.abs(a - ta) < 1.6) continue;
          piece('shelf', { a, o: (o0 + o1) / 2, len: o1 - o0, h: pharm ? 1.6 : 1.8, pharm });
          block(a - 0.45, a + 0.45, o0, o1);
          for (const s of [-1, 1]) P.spots.push({ a: a + s * 0.95, o: (o0 + o1) / 2 + (r() - 0.5) * (o1 - o0) * 0.6, face: [-s, 0] });
          act('look', a + 1.0, (o0 + o1) / 2, pharm ? 'BROWSE MEDICINE' : 'BROWSE PRODUCTS', { what: pharm ? 'pharmacy' : t.cat === 'market' ? 'grocery' : 'snacks', r: 1.3 });
        }
      }
      for (let i = 0; i < 2; i++) piece('cart', { a: door.a + (door.a < 0 ? 1.7 : -1.7) + i * 0.35 * (door.a < 0 ? 1 : -1), o: -0.75 });
      break;
    }
    case 'dealer': {
      const n = Math.max(1, Math.min(2, Math.floor((AR - AL) / 6)));
      for (let i = 0; i < n; i++) {
        const a = AL + (i + 0.5) * ((AR - AL) / n), o = OB + 3.6;
        if (o > -2.4) break;
        piece('car', { a, o, col: pc() });
        block(a - 2.2, a + 2.2, o - 1.0, o + 1.0);
        P.spots.push({ a: a + 1.2, o: o + 1.6, face: [0, -1] });
        act('car', a, o + 1.6, 'INSPECT THE CAR', { r: 2.2 });
      }
      const da = door.a < 0 ? AR - 1.4 : AL + 1.4;
      piece('desk', { a: da, o: OB + 1.0, w: 1.8 });
      block(da - 0.9, da + 0.9, OB + 0.6, OB + 1.4);
      P.staff.push({ a: da, o: OB + 0.35, face: [0, 1], role: 'sales' });
      act('counter', da, OB + 2.0, 'TALK FINANCING');
      for (const s of [-1, 1]) { piece('chair', { a: da + s * 0.5, o: OB + 1.9, face: [0, -1], col: linRGB(0.12, 0.12, 0.14) }); P.seats.push({ a: da + s * 0.5, o: OB + 1.9, face: [0, -1] }); }
      tvOnSide(door.a < 0 ? -1 : 1, OB + 2, 2.4, 1.6);
      break;
    }
    case 'bank': {
      // teller line across the back behind glass, ATM by the door, waiting sofa, queue posts
      const tw = Math.min(AR - AL - 0.6, 6.5);
      piece('teller', { a: (AL + AR) / 2, o: OB + 1.6, w: tw });
      block((AL + AR) / 2 - tw / 2, (AL + AR) / 2 + tw / 2, OB + 1.25, OB + 1.95);
      const nt = tw > 4.5 ? 2 : 1;
      for (let i = 0; i < nt; i++) P.staff.push({ a: (AL + AR) / 2 + (nt > 1 ? (i - 0.5) * tw * 0.5 : 0), o: OB + 0.85, face: [0, 1], role: 'teller' });
      act('counter', (AL + AR) / 2, OB + 2.4, 'TELLER', { r: tw / 2 });
      const atmA = door.a < 0 ? AR + 0.03 : AL - 0.03, s = door.a < 0 ? 1 : -1;
      piece('atm', { a: atmA, o: -1.6, side: s });
      act('atm', atmA - s * 0.9, -1.6, 'USE ATM', { r: 1.2 });
      for (let o = OB + 3.2; o <= -3.0; o += 1.6) piece('post', { a: (AL + AR) / 2 - 1.2, o }), piece('post', { a: (AL + AR) / 2 + 1.2, o });
      const sa = door.a < 0 ? AL + 1.3 : AR - 1.3;
      if (-3.4 - OB > 3) {
        piece('sofa', { a: sa, o: OB + 3.4, w: 2.0, face: [0, 1], col: linRGB(0.2, 0.25, 0.32) });
        block(sa - 1.0, sa + 1.0, OB + 3.0, OB + 3.8);
        for (const d of [-0.5, 0.5]) P.seats.push({ a: sa + d, o: OB + 3.5, face: [0, 1] });
      }
      piece('plant', { a: sa, o: -0.8 });
      break;
    }
    case 'garage': {
      const la = (AL + AR) / 2 + (door.a < 0 ? 1 : -1) * Math.min(1.5, (AR - AL) / 6), lo = OB + 3.0;
      piece('lift', { a: la, o: lo, col: pc() });
      block(la - 2.1, la + 2.1, lo - 1.25, lo + 1.25);
      act('car', la, lo + 1.9, 'CHECK THE REPAIR', { r: 2.0 });
      P.staff.push({ a: la + 1.6, o: lo + 1.6, face: [-0.6, -0.8], role: 'mechanic' });
      piece('toolchest', { a: AL + 0.45, o: OB + 0.8 }); block(AL, AL + 0.9, OB + 0.3, OB + 1.3);
      piece('bench', { a: (AL + AR) / 2, o: OB + 0.35, w: Math.min(4, AR - AL - 2) }); block(AL + 1, AR - 1, OB, OB + 0.7);
      piece('tires', { a: AR - 0.5, o: OB + 0.8 }); block(AR - 1, AR, OB + 0.3, OB + 1.3);
      const ca = door.a < 0 ? AR - 1.1 : AL + 1.1;
      counter(ca, -1.7, 1.6, linRGB(0.25, 0.25, 0.27), 'SERVICE COUNTER', 'cashier', 'register');
      break;
    }
    default: break;
  }
  // inner wall lining (the room reads as finished, not a hole in the core)
  P.wallCol = wall;
  u._plan = P;
  return P;
}

// local (a, o) facing vector -> world xz direction
export function faceWorld(u, fa, fo) {
  const nx = Math.sin(u.yaw), nz = Math.cos(u.yaw), tx = Math.cos(u.yaw), tz = -Math.sin(u.yaw);
  return [tx * fa + nx * fo, tz * fa + nz * fo];
}

// --------------------------------------------------------------- geometry
export function buildRoom(u, bx, cyl, sph, glass) {
  const P = planRoom(u), t = u.type, r = rngOf(u.seed + 0.77);
  const pc = () => PAL[Math.floor(r() * PAL.length)];
  const H = u.ceilY ?? u.h - 1.25;
  const wall = P.wallCol;
  // lining: side walls, a skirting board, the back wall's lower panel
  for (const s of [-1, 1]) {
    bx(s * (u.w / 2 - 0.52), -P.D / 2 - 0.05, H / 2, 0.04, H, P.D - 0.4, wall, MATTE);
    bx(s * (u.w / 2 - 0.55), -P.D / 2 - 0.05, Y + 0.06, 0.04, 0.12, P.D - 0.4, linRGB(0.15, 0.15, 0.15), MATTE);
  }
  bx(0, -P.D + 0.22, Y + 0.6, u.w - 1.1, 1.2, 0.04, L(t.pier), MATTE);
  const steel = linRGB(0.62, 0.64, 0.66), dark = linRGB(0.12, 0.12, 0.13), wood = linRGB(0.42, 0.28, 0.16);
  for (const p of P.pieces) {
    const { a, o } = p;
    switch (p.kind) {
      case 'counter': {
        bx(a, o, Y + 0.5, p.w, 1.0, p.d, p.col, GLOSS);
        bx(a, o, Y + 1.02, p.w + 0.1, 0.05, p.d + 0.1, linRGB(0.85, 0.85, 0.82), GLOSS);
        if (p.top === 'case') {   // pastry / cake display
          glass(a - p.w * 0.2, o + 0.05, Y + 1.27, p.w * 0.45, 0.45, 0.6, linRGB(0.6, 0.7, 0.75));
          for (let k = 0; k < 6; k++) sph(a - p.w * 0.4 + k * p.w * 0.075, o + 0.05, Y + 1.12, 0.07, [linRGB(0.75, 0.48, 0.2), linRGB(0.9, 0.85, 0.7), linRGB(0.5, 0.25, 0.15)][k % 3]);
          bx(a + p.w * 0.3, o - 0.1, Y + 1.25, 0.45, 0.42, 0.4, steel, METAL);   // espresso machine
        } else if (p.top === 'register') {
          bx(a, o, Y + 1.15, 0.4, 0.2, 0.35, dark, MATTE);
          bx(a, o + 0.05, Y + 1.38, 0.32, 0.22, 0.03, linRGB(0.3, 0.7, 0.9), glow(0.6));
        } else if (p.top === 'taps') {
          for (let k = 0; k < 4; k++) cyl(a - 0.6 + k * 0.4, o - 0.15, Y + 1.25, 0.03, 0.4, steel, METAL);
          for (let k = 0; k < 10; k++) cyl(a - p.w / 2 + 0.3 + k * (p.w - 0.6) / 9, o - 1.35, Y + 1.7 + (k % 2) * 0.4, 0.05, 0.3, pc(), GLOSS);   // bottles behind
          bx(a, o - 1.4, Y + 1.5, p.w, 0.04, 0.3, wood, MATTE);
          bx(a, o - 1.4, Y + 1.9, p.w, 0.04, 0.3, wood, MATTE);
        } else bx(a, o, Y + 1.15, 0.36, 0.22, 0.3, dark, MATTE);
        break;
      }
      case 'kitchen': {
        bx(a, o, Y + 0.45, p.w, 0.9, 0.7, steel, METAL);
        bx(a, o, Y + 0.92, p.w, 0.04, 0.72, linRGB(0.75, 0.76, 0.78), METAL);
        const n = Math.max(2, Math.floor(p.w / 1.2));
        for (let i = 0; i < n; i++) {
          const x = a - p.w / 2 + (i + 0.5) * (p.w / n);
          if (p.hot && i % 2 === 0) { for (const d of [-0.2, 0.2]) cyl(x + d, o, Y + 0.95, 0.12, 0.02, linRGB(0.9, 0.3, 0.1), glow(0.7), 'cyl12'); }
          else { bx(x, o, Y + 1.0, 0.5, 0.08, 0.4, linRGB(0.9, 0.9, 0.88), MATTE); }
        }
        bx(a, o + 0.05, Y + 2.25, p.w, 0.5, 0.9, steel, METAL);   // hood
        bx(a + p.w / 2 - 0.4, o - 0.05, Y + 1.0, 0.75, 2.0, 0.6, linRGB(0.85, 0.86, 0.88), METAL);   // fridge
        break;
      }
      case 'menu': {
        bx(a, o, Y + p.y - 0.17, p.w, 0.7, 0.04, linRGB(0.08, 0.08, 0.08), MATTE);
        for (let k = 0; k < 5; k++) bx(a - p.w / 2 + 0.3 + k * (p.w - 0.6) / 4, o + 0.03, Y + p.y - 0.1, (p.w - 0.6) / 5, 0.04, 0.01, linRGB(1, 0.9, 0.7), glow(0.7));
        break;
      }
      case 'table': {
        cyl(a, o, Y + 0.75, p.r, 0.05, p.col, GLOSS, 'cyl12');
        cyl(a, o, Y + 0.375, 0.05, 0.75, dark, METAL);
        cyl(a, o, Y + 0.02, 0.25, 0.04, dark, METAL, 'cyl12');
        if (r() < 0.6) { cyl(a + 0.12, o, Y + 0.82, 0.05, 0.09, linRGB(0.95, 0.95, 0.95), GLOSS); }
        break;
      }
      case 'chair': {
        const [fa, fo] = p.face;
        bx(a, o, Y + 0.46, 0.44, 0.05, 0.44, p.col, MATTE);
        bx(a - fa * 0.2, o - fo * 0.2, Y + 0.72, fa ? 0.04 : 0.44, 0.5, fo ? 0.04 : 0.44, p.col, MATTE);
        for (const [da, dd] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) bx(a + da, o + dd, Y + 0.22, 0.04, 0.44, 0.04, dark, METAL);
        break;
      }
      case 'plant': cyl(a, o, Y + 0.3, 0.25, 0.6, linRGB(0.35, 0.3, 0.28), MATTE); sph(a, o, Y + 1.05, 0.5, linRGB(0.15, 0.38, 0.12)); break;
      case 'fitting': {
        const w = p.a1 - p.a0, n = 2;
        for (let i = 0; i <= n; i++) bx(p.a0 + i * w / n, (p.o0 + p.o1) / 2, Y + 1.2, 0.06, 2.4, p.o1 - p.o0, wall, MATTE);
        for (let i = 0; i < n; i++) bx(p.a0 + (i + 0.5) * w / n, p.o1, Y + 1.15, w / n - 0.1, 2.0, 0.03, p.col, MATTE);   // curtains
        bx((p.a0 + p.a1) / 2, p.o1, Y + 2.35, w, 0.06, 0.06, steel, METAL);
        break;
      }
      case 'rack': {
        bx(a, o, Y + 1.5, p.w, 0.04, 0.04, steel, METAL);
        for (const s of [-1, 1]) bx(a + s * p.w / 2, o, Y + 0.75, 0.04, 1.5, 0.04, steel, METAL);
        const n = Math.floor(p.w / 0.16);
        for (let k = 0; k < n; k++) bx(a - p.w / 2 + 0.1 + k * 0.16, o, Y + 1.05, 0.04, 0.8 + (k % 3) * 0.06, 0.45, p.gear ? [linRGB(0.2, 0.35, 0.2), linRGB(0.6, 0.3, 0.1), linRGB(0.1, 0.2, 0.4)][k % 3] : pc(), MATTE);
        break;
      }
      case 'mannequin': {
        cyl(a, o, Y + 0.05, 0.22, 0.1, dark, METAL);
        cyl(a, o, Y + 0.5, 0.04, 0.9, linRGB(0.6, 0.6, 0.6), METAL);
        bx(a, o, Y + 1.25, 0.42, 0.62, 0.24, p.col, MATTE);
        bx(a, o, Y + 0.8, 0.36, 0.3, 0.22, linRGB(0.12, 0.12, 0.15), MATTE);
        sph(a, o, Y + 1.7, 0.12, linRGB(0.9, 0.9, 0.88), GLOSS);
        break;
      }
      case 'mirror': bx(a, o, Y + 1.3, 0.03, 2.0, 1.0, linRGB(0.75, 0.8, 0.85), [0.15, 1, 0.02, 0]); break;
      case 'stock': {
        bx(a, o, Y + 0.4, p.w, 0.8, 0.9, wood, MATTE);
        for (let k = 0; k < 6; k++) bx(a - p.w / 2 + 0.2 + k * (p.w - 0.4) / 5, o, Y + 0.86, 0.26, 0.1, 0.34, pc(), MATTE);
        break;
      }
      case 'demo': {
        bx(a, o, Y + 0.85, p.w, 0.05, 1.0, linRGB(0.85, 0.85, 0.85), GLOSS);
        bx(a, o, Y + 0.42, p.w - 0.2, 0.84, 0.8, linRGB(0.6, 0.6, 0.62), MATTE);
        for (let k = -1; k <= 1; k++) {
          bx(a + k * 0.6, o + 0.1, Y + 0.89, 0.34, 0.02, 0.24, dark, METAL);
          bx(a + k * 0.6, o - 0.03, Y + 1.0, 0.34, 0.22, 0.02, linRGB(0.35, 0.6, 0.9), glow(0.7));
          bx(a + k * 0.6 + 0.25, o + 0.3, Y + 0.885, 0.08, 0.01, 0.15, linRGB(0.4, 0.7, 0.9), glow(0.6));
        }
        break;
      }
      case 'wallShelf': {
        bx(a, o, Y + 1.2, 0.35, 2.2, p.len, linRGB(0.8, 0.8, 0.8), MATTE);
        for (let k = 0; k < 4; k++) for (let j = 0; j < Math.floor(p.len / 0.5); j++) bx(a - p.side * 0.05, o - p.len / 2 + 0.25 + j * 0.5, Y + 0.45 + k * 0.5, 0.25, 0.3, 0.36, pc(), MATTE);
        break;
      }
      case 'fridge': {
        bx(a, o, Y + 1.05, p.w, 2.1, 0.7, linRGB(0.85, 0.86, 0.88), METAL);
        bx(a, o + 0.36, Y + 1.05, p.w - 0.2, 1.8, 0.02, linRGB(0.7, 0.9, 1), glow(0.35));
        for (let k = 0; k < 5; k++) for (let j = 0; j < Math.floor((p.w - 0.3) / 0.25); j++) if (r() < 0.85) bx(a - p.w / 2 + 0.25 + j * 0.25, o + 0.2, Y + 0.35 + k * 0.38, 0.16, 0.26, 0.16, pc(), GLOSS);
        for (let k = 1; k < Math.floor(p.w / 1.2); k++) bx(a - p.w / 2 + k * 1.2, o + 0.37, Y + 1.05, 0.05, 1.9, 0.04, steel, METAL);
        break;
      }
      case 'shelf': {
        bx(a, o, Y + p.h / 2, 0.85, p.h, p.len, linRGB(0.78, 0.78, 0.76), METAL);
        const nk = 4, nj = Math.floor(p.len / 0.45);
        for (let k = 0; k < nk; k++) for (const s of [-1, 1]) for (let j = 0; j < nj; j++) if (r() < 0.88) bx(a + s * 0.36, o - p.len / 2 + 0.25 + j * 0.45, Y + 0.25 + k * (p.h / nk), 0.14, p.h / nk * 0.6, 0.36, p.pharm ? [linRGB(0.95, 0.95, 0.95), linRGB(0.2, 0.6, 0.4), linRGB(0.3, 0.5, 0.85)][j % 3] : pc(), MATTE);
        bx(a, o + p.len / 2 + 0.01, Y + p.h + 0.12, 0.85, 0.25, 0.02, linRGB(0.95, 0.95, 0.95), glow(0.35));   // aisle sign
        break;
      }
      case 'cart': {
        bx(a, o, Y + 0.75, 0.5, 0.4, 0.8, linRGB(0.7, 0.72, 0.74), METAL);
        bx(a, o, Y + 0.3, 0.45, 0.04, 0.7, steel, METAL);
        for (const s of [-1, 1]) for (const e of [-1, 1]) cyl(a + s * 0.2, o + e * 0.32, Y + 0.06, 0.05, 0.05, dark, MATTE);
        break;
      }
      case 'car': {
        cyl(a, o, Y + 0.03, 2.6, 0.06, linRGB(0.85, 0.85, 0.88), GLOSS, 'disc');
        bx(a, o, Y + 0.55, 4.2, 0.7, 1.8, p.col, [0, 0.6, 0.25, 0]);
        bx(a + 0.2, o, Y + 1.1, 2.2, 0.5, 1.6, linRGB(0.1, 0.12, 0.14), [0, 0.8, 0.1, 0]);
        for (const s of [-1, 1]) for (const e of [-1, 1]) cyl(a + s * 1.4, o + e * 0.85, Y + 0.32, 0.32, 0.25, dark, MATTE, 'cyl12');
        bx(a + 2.1, o, Y + 0.6, 0.05, 0.12, 1.4, linRGB(1, 0.95, 0.85), glow(0.7));
        break;
      }
      case 'desk': {
        bx(a, o, Y + 0.74, p.w, 0.05, 0.8, linRGB(0.9, 0.9, 0.9), GLOSS);
        for (const s of [-1, 1]) bx(a + s * (p.w / 2 - 0.05), o, Y + 0.37, 0.05, 0.74, 0.75, dark, METAL);
        bx(a, o - 0.2, Y + 1.0, 0.55, 0.34, 0.03, linRGB(0.3, 0.55, 0.85), glow(0.6));
        break;
      }
      case 'teller': {
        bx(a, o, Y + 0.55, p.w, 1.1, 0.7, wood, GLOSS);
        bx(a, o, Y + 1.12, p.w + 0.1, 0.05, 0.8, linRGB(0.8, 0.78, 0.72), GLOSS);
        glass(a, o + 0.1, Y + 1.75, p.w, 1.2, 0.04, linRGB(0.6, 0.7, 0.75));
        for (let k = 0; k <= Math.round(p.w / 1.6); k++) bx(a - p.w / 2 + k * p.w / Math.round(p.w / 1.6), o + 0.1, Y + 1.75, 0.05, 1.2, 0.06, linRGB(0.7, 0.6, 0.35), METAL);
        bx(a, -P.D + 0.24, Y + 2.3, Math.min(p.w, 4), 0.5, 0.04, linRGB(0.09, 0.2, 0.32), glow(0.25));
        break;
      }
      case 'atm': {
        bx(a, o, Y + 0.85, 0.5, 1.7, 0.8, linRGB(0.25, 0.27, 0.3), METAL);
        bx(a - p.side * 0.26, o, Y + 1.3, 0.02, 0.3, 0.4, linRGB(0.3, 0.7, 0.4), glow(0.7));
        bx(a - p.side * 0.3, o, Y + 1.0, 0.12, 0.05, 0.4, linRGB(0.5, 0.5, 0.5), METAL);
        break;
      }
      case 'post': cyl(a, o, Y + 0.5, 0.04, 1.0, linRGB(0.75, 0.62, 0.3), METAL); cyl(a, o, Y + 0.02, 0.16, 0.04, linRGB(0.75, 0.62, 0.3), METAL, 'cyl12'); break;
      case 'sofa': {
        const [fa, fo] = p.face;
        bx(a, o, Y + 0.25, p.w, 0.5, 0.8, p.col, MATTE);
        bx(a, o - fo * 0.35, Y + 0.65, p.w, 0.6, 0.15, p.col, MATTE);
        void fa;
        break;
      }
      case 'lift': {
        for (const s of [-1, 1]) { bx(a + s * 1.9, o, Y + 1.4, 0.25, 2.8, 0.35, linRGB(0.9, 0.7, 0.1), METAL); bx(a + s * 1.2, o, Y + 1.15, 1.4, 0.08, 0.3, linRGB(0.35, 0.35, 0.37), METAL); }
        bx(a, o, Y + 1.75, 4.0, 0.65, 1.7, p.col, [0, 0.6, 0.25, 0]);
        bx(a + 0.2, o, Y + 2.25, 2.1, 0.45, 1.5, linRGB(0.1, 0.12, 0.14), [0, 0.8, 0.1, 0]);
        for (const s of [-1, 1]) for (const e of [-1, 1]) cyl(a + s * 1.35, o + e * 0.82, Y + 1.5, 0.32, 0.24, dark, MATTE, 'cyl12');
        bx(a, o, Y + 0.01, 4.4, 0.02, 2.4, linRGB(0.85, 0.75, 0.1), MATTE);
        break;
      }
      case 'toolchest': bx(a, o, Y + 0.6, 0.7, 1.2, 0.9, linRGB(0.75, 0.1, 0.08), GLOSS); for (let k = 0; k < 5; k++) bx(a + 0.36, o, Y + 0.2 + k * 0.22, 0.02, 0.03, 0.6, steel, METAL); break;
      case 'bench': bx(a, o, Y + 0.45, p.w, 0.9, 0.6, linRGB(0.3, 0.32, 0.35), METAL); bx(a, o - 0.25, Y + 1.5, p.w, 1.0, 0.04, linRGB(0.35, 0.37, 0.4), METAL); for (let k = 0; k < 8; k++) bx(a - p.w / 2 + 0.3 + k * (p.w - 0.6) / 7, o - 0.2, Y + 1.3 + (k % 3) * 0.2, 0.05, 0.22, 0.04, steel, METAL); break;
      case 'tires': for (let k = 0; k < 4; k++) cyl(a, o, Y + 0.12 + k * 0.24, 0.36, 0.22, dark, MATTE, 'cyl12'); break;
      default: break;
    }
  }
  // TV brackets (the screens are live meshes in src/world/interiors)
  for (const tv of P.tvs) bx(tv.a - tv.face[0] * 0.04, tv.o - tv.face[1] * 0.04, Y + tv.y, tv.face[0] ? 0.06 : tv.w + 0.08, tv.h + 0.08, tv.face[1] ? 0.06 : tv.w + 0.08, linRGB(0.05, 0.05, 0.05), GLOSS);
}

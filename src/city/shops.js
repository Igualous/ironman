import { lin, linRGB } from './geobuf.js';
import { buildRoom } from './shopRooms.js';

// ---------------------------------------------------------------------------
// Storefront catalogue. Each model is a distinct shop (all brands invented
// for this city): its own fascia, lettering style, awning, window framing,
// interior layout and sidewalk furniture. Units are recessed into the
// building's ground floor (real depth: floor, back wall, lit ceiling, glass
// front, furniture behind the glass) and streamed in only near the camera;
// the lettering is static so the shopping streets glow from afar at night.
// ---------------------------------------------------------------------------
const L = (h) => lin(h);
const MATTE = [0, 0.05, 0.85, 0], METAL = [0, 0.8, 0.35, 0], GLOSS = [0, 0.1, 0.3, 0];
const glow = (e) => [e, 0, 0.5, 0];
const nglow = (e) => [e, 0, 0.5, 1];

export const SHOP_TYPES = [
  { key: 'lumen', name: 'LUMEN', sub: 'devices', cat: 'tech', fascia: 0xeeeeec, pier: 0xdcdcda, wall: 0xf4f4f2, floor: 0xd8d4cc, light: [1, 1, 1], sign: { fg: '#2a2a2a', weight: 300, font: 'Helvetica, Arial' }, signGlow: 0.6, awning: 'none', inside: 'techTables', outside: 'none', frame: 0xbfc2c6 },
  { key: 'voltra', name: 'VOLTRA', sub: 'electronics', cat: 'tech', fascia: 0x1c1f24, pier: 0x2a2e34, wall: 0x22262c, floor: 0x3a3d42, light: [0.7, 0.85, 1], sign: { fg: '#7fe0ff', glow: '#22b8ff', weight: 900, italic: true }, signGlow: 2.2, awning: 'none', inside: 'tvWall', outside: 'none', frame: 0x101214 },
  { key: 'stride', name: 'STRIDE', sub: 'athletics', cat: 'sports', fascia: 0x111111, pier: 0x1a1a1a, wall: 0x2b2b2b, floor: 0x6a6a6a, light: [1, 0.95, 0.9], sign: { fg: '#ff7a1a', weight: 900, italic: true }, signGlow: 1.8, awning: 'flat', awningCol: 0x111111, inside: 'mannequins', outside: 'none', frame: 0x222222, accent: 0xff7a1a },
  { key: 'summit', name: 'SUMMIT OUTFITTERS', cat: 'sports', fascia: 0x3d4a2e, pier: 0x6b4d33, wall: 0xb89a74, floor: 0x7a5b3c, light: [1, 0.88, 0.7], sign: { fg: '#f2e6c8', weight: 800, font: 'Georgia, serif' }, signGlow: 0.9, awning: 'flat', awningCol: 0x2f3a24, inside: 'gear', outside: 'bikes', frame: 0x4a3828 },
  { key: 'halvorsen', name: 'HALVORSEN & CO.', cat: 'department', fascia: 0xd9cfbd, pier: 0xc9bea8, wall: 0xf0e8dc, floor: 0xcfc6b4, light: [1, 0.92, 0.8], sign: { fg: '#b08d3c', weight: 700, font: 'Georgia, serif' }, signGlow: 1.0, awning: 'glass', inside: 'mannequins', outside: 'planters', frame: 0x8a7a5a, wide: true },
  { key: 'beantheory', name: 'BEAN THEORY', sub: 'coffee', cat: 'cafe', fascia: 0x3b2618, pier: 0x4a3222, wall: 0xd9c2a0, floor: 0x6e4b30, light: [1, 0.78, 0.5], sign: { fg: '#f6e3c3', weight: 700, font: 'Georgia, serif', italic: true }, signGlow: 1.1, awning: 'stripe', awningCol: 0x5a3a24, awningCol2: 0xe8dcc4, inside: 'cafe', outside: 'tables', frame: 0x2a1a10 },
  { key: 'copperkettle', name: 'COPPER KETTLE', cat: 'cafe', fascia: 0x1e3b2f, pier: 0x284a3c, wall: 0xc8b48e, floor: 0x5a4030, light: [1, 0.75, 0.45], sign: { fg: '#e0a060', weight: 800, font: 'Georgia, serif' }, signGlow: 1.2, awning: 'flat', awningCol: 0x1e3b2f, inside: 'cafe', outside: 'aboard', frame: 0x1a2a22, lamps: 0xc87a3a },
  { key: 'bigstack', name: 'BIG STACK BURGERS', cat: 'burger', fascia: 0xc81e1e, pier: 0xe8e2d6, wall: 0xf2ece0, floor: 0x222222, light: [1, 0.92, 0.8], sign: { fg: '#ffd23f', glow: '#ff9a00', weight: 900 }, signGlow: 2.6, awning: 'stripe', awningCol: 0xc81e1e, awningCol2: 0xf6f0e4, inside: 'diner', outside: 'tables', frame: 0xb0b0b0, blade: true },
  { key: 'smokehouse', name: 'SMOKEHOUSE 88', cat: 'restaurant', fascia: 0x221812, pier: 0x3a2a20, wall: 0x5a4030, floor: 0x3a2818, light: [1, 0.65, 0.35], sign: { fg: '#ffcf70', glow: '#ff8a20', weight: 900 }, signGlow: 2.0, awning: 'marquee', awningCol: 0x221812, inside: 'longTables', outside: 'none', frame: 0x1a120c },
  { key: 'nonna', name: 'TRATTORIA NONNA LUCIA', cat: 'restaurant', fascia: 0x8a3a22, pier: 0xb85a38, wall: 0xe8d2b0, floor: 0x7a3020, light: [1, 0.72, 0.42], sign: { fg: '#fff4dc', weight: 700, font: 'Georgia, serif', italic: true }, signGlow: 1.1, awning: 'stripe', awningCol: 0x1f6b3a, awningCol2: 0xf4efe4, inside: 'diningRed', outside: 'tablesRed', frame: 0x4a2a1a, stringLights: true },
  { key: 'kaito', name: 'KAITO RAMEN', cat: 'restaurant', fascia: 0x141414, pier: 0x2a1a12, wall: 0x6a4a30, floor: 0x2a2018, light: [1, 0.7, 0.4], sign: { fg: '#ffffff', bg: '#b3161a', weight: 900 }, signGlow: 1.6, awning: 'noren', awningCol: 0x1a2a4a, inside: 'bar', outside: 'lanterns', frame: 0x1a1008 },
  { key: 'thread', name: 'THREAD & NEEDLE', cat: 'fashion', fascia: 0xece6da, pier: 0x1a1a1a, wall: 0xf4efe6, floor: 0xbfa98a, light: [1, 0.95, 0.88], sign: { fg: '#111111', weight: 400, font: 'Georgia, serif' }, signGlow: 0.5, awning: 'flat', awningCol: 0x1a1a1a, inside: 'racks', outside: 'planters', frame: 0x111111 },
  { key: 'novamoda', name: 'NOVA MODA', cat: 'fashion', fascia: 0xf6e6ee, pier: 0xf0d6e2, wall: 0xfff6fa, floor: 0xe8e0e4, light: [1, 0.9, 0.95], sign: { fg: '#ff4fa0', glow: '#ff4fa0', weight: 300, font: 'Helvetica, Arial' }, signGlow: 2.2, awning: 'none', inside: 'podiums', outside: 'none', frame: 0xd8b8c8 },
  { key: 'freshfields', name: 'FRESHFIELDS', sub: 'market', cat: 'market', fascia: 0x2f7a3a, pier: 0xe8e8e4, wall: 0xf2f2ee, floor: 0xc8c8c0, light: [1, 1, 0.95], sign: { fg: '#ffffff', weight: 900 }, signGlow: 1.6, awning: 'flat', awningCol: 0x2f7a3a, inside: 'aisles', outside: 'produce', frame: 0x9a9a9a, wide: true },
  { key: 'dailybasket', name: 'DAILY BASKET', sub: 'grocer', cat: 'market', fascia: 0x1f4f8a, pier: 0x8a7a64, wall: 0xe6ddc8, floor: 0x9a8a70, light: [1, 0.95, 0.85], sign: { fg: '#ffffff', weight: 800 }, signGlow: 1.2, awning: 'stripe', awningCol: 0x1f4f8a, awningCol2: 0xf0f0f0, inside: 'aisles', outside: 'produce', frame: 0x3a3a3a },
  { key: 'quickstop', name: 'QUICKSTOP 24', cat: 'convenience', fascia: 0xf4f4f4, pier: 0xd02020, wall: 0xf8f8f8, floor: 0xd8d8d8, light: [1, 1, 1], sign: { fg: '#ffffff', bg: '#d02020', weight: 900 }, signGlow: 2.4, awning: 'none', inside: 'aisles', outside: 'icebox', frame: 0xd02020 },
  { key: 'velocity', name: 'VELOCITY MOTORS', cat: 'dealer', fascia: 0x2a2d33, pier: 0xa8adb4, wall: 0xe6e8ea, floor: 0xf0f0f0, light: [1, 1, 1], sign: { fg: '#d9dde3', weight: 900, italic: true }, signGlow: 1.6, awning: 'none', inside: 'cars', outside: 'none', frame: 0x9aa0a8, wide: true, minW: 16 },
  { key: 'petal', name: 'PETAL & STEM', sub: 'florist', cat: 'florist', fascia: 0x6a8a5a, pier: 0xeee6d6, wall: 0xf2ead8, floor: 0x9a8a70, light: [1, 0.92, 0.8], sign: { fg: '#fff8e8', weight: 600, font: 'Georgia, serif', italic: true }, signGlow: 0.8, awning: 'scallop', awningCol: 0x6a8a5a, awningCol2: 0xeee6d6, inside: 'flowers', outside: 'flowers', frame: 0x4a5a3a },
  { key: 'pageturner', name: 'PAGE TURNER BOOKS', cat: 'books', fascia: 0x183a2a, pier: 0x5a3a24, wall: 0x7a5a3a, floor: 0x4a3020, light: [1, 0.8, 0.55], sign: { fg: '#e8d29a', weight: 700, font: 'Georgia, serif' }, signGlow: 0.9, awning: 'flat', awningCol: 0x183a2a, inside: 'books', outside: 'aboard', frame: 0x2a1a10 },
  { key: 'ironpulse', name: 'IRON PULSE GYM', cat: 'gym', fascia: 0x111111, pier: 0x222222, wall: 0x2a2a2a, floor: 0x1a1a1a, light: [0.9, 0.95, 1], sign: { fg: '#ffe000', weight: 900, italic: true }, signGlow: 2.0, awning: 'none', inside: 'gym', outside: 'none', frame: 0xffe000 },
  { key: 'glow', name: 'GLOW PHARMACY', cat: 'pharmacy', fascia: 0xf4f6f4, pier: 0x1f9a5a, wall: 0xf8faf8, floor: 0xe4e8e4, light: [0.95, 1, 0.98], sign: { fg: '#1f9a5a', weight: 800 }, signGlow: 1.4, awning: 'none', inside: 'aisles', outside: 'cross', frame: 0x1f9a5a },
  { key: 'pixel', name: 'PIXEL PALACE', sub: 'arcade', cat: 'arcade', fascia: 0x140a28, pier: 0x220e40, wall: 0x1a0c30, floor: 0x10081c, light: [0.6, 0.4, 1], sign: { fg: '#5cf2ff', glow: '#9b5cff', weight: 900 }, signGlow: 3.0, awning: 'marquee', awningCol: 0x220e40, inside: 'arcade', outside: 'none', frame: 0x9b5cff },
  { key: 'goldencrust', name: 'GOLDEN CRUST', sub: 'bakery', cat: 'bakery', fascia: 0xe8d6b0, pier: 0x8a5a30, wall: 0xf4e6c8, floor: 0xb08a5a, light: [1, 0.85, 0.6], sign: { fg: '#7a4a1a', weight: 800, font: 'Georgia, serif', italic: true }, signGlow: 0.8, awning: 'scallop', awningCol: 0x8a5a30, awningCol2: 0xf0e2c0, inside: 'cases', outside: 'tables', frame: 0x6a4020 },
  { key: 'vista', name: 'VISTA OPTICS', cat: 'optics', fascia: 0x1a4a8a, pier: 0xf0f2f4, wall: 0xf4f6f8, floor: 0xdadde0, light: [0.95, 0.98, 1], sign: { fg: '#ffffff', weight: 500, font: 'Helvetica, Arial' }, signGlow: 1.3, awning: 'none', inside: 'displays', outside: 'none', frame: 0x1a4a8a },
  { key: 'spincycle', name: 'SPIN CYCLE', sub: 'laundry', cat: 'laundry', fascia: 0x2aa8c8, pier: 0xe8f0f2, wall: 0xf0f6f8, floor: 0xb8c4c8, light: [0.9, 0.97, 1], sign: { fg: '#ffffff', weight: 900, italic: true }, signGlow: 1.6, awning: 'none', inside: 'washers', outside: 'none', frame: 0x2aa8c8 },
  { key: 'casaverde', name: 'CASA VERDE', sub: 'plant co.', cat: 'plants', fascia: 0xe4dccc, pier: 0x3a5a3a, wall: 0xf0ead8, floor: 0xa08060, light: [1, 0.93, 0.8], sign: { fg: '#2e5a32', weight: 700, font: 'Georgia, serif' }, signGlow: 0.6, awning: 'glass', inside: 'plants', outside: 'flowers', frame: 0x3a5a3a },
];

// walk-in only variants: never in the district pick lists (so the seeded
// city layout stays identical), they replace a few picks via shopVariant()
export const SHOP_EXTRA = [
  { key: 'harbor', name: 'FIRST HARBOR BANK', cat: 'bank', fascia: 0x16324f, pier: 0xd8d4ca, wall: 0xece6d8, floor: 0xcfc8b8, light: [1, 0.95, 0.86], sign: { fg: '#e6c77a', weight: 700, font: 'Georgia, serif' }, signGlow: 1.2, awning: 'none', inside: 'bank', outside: 'planters', frame: 0x8a7444 },
  { key: 'boltpiston', name: 'BOLT & PISTON AUTO', sub: 'repair', cat: 'garage', fascia: 0x2a2a2a, pier: 0x5a5a5a, wall: 0xb8b8b0, floor: 0x6a6a66, light: [1, 0.97, 0.9], sign: { fg: '#ffcc00', weight: 900, italic: true }, signGlow: 1.8, awning: 'none', inside: 'garage', outside: 'none', frame: 0x3a3a3a },
];
for (const t of SHOP_EXTRA) SHOP_TYPES.push(t);

// categories with a walk-in interior (docs/expansao-spec.md §5.1)
const WALK_IN = new Set(['tech', 'fashion', 'sports', 'cafe', 'burger', 'restaurant', 'bakery', 'market', 'convenience', 'pharmacy', 'dealer', 'bank', 'garage']);
export const enterableType = (t) => WALK_IN.has(t.cat);
export function shopVariant(t, seed, district, w) {
  const k = (seed * 104729) % 1;
  if (w >= 9 && (district === 'financial' || district === 'commercial' || district === 'residential') && k < 0.1) return SHOP_BY_KEY.harbor;
  if ((district === 'industrial' || district === 'suburb') && k < 0.3) return SHOP_BY_KEY.boltpiston;
  return t;
}

// which models suit a district (variety per neighbourhood)
const BY_DISTRICT = {
  financial: ['lumen', 'halvorsen', 'beantheory', 'thread', 'novamoda', 'vista', 'smokehouse', 'kaito', 'copperkettle', 'voltra', 'stride'],
  commercial: SHOP_TYPES.map((t) => t.key).filter((k) => k !== 'velocity' && k !== 'harbor' && k !== 'boltpiston'),
  residential: ['dailybasket', 'quickstop', 'goldencrust', 'spincycle', 'pageturner', 'petal', 'glow', 'beantheory', 'kaito', 'nonna', 'bigstack', 'pixel', 'casaverde', 'ironpulse'],
  suburb: ['quickstop', 'dailybasket', 'goldencrust', 'glow', 'spincycle'],
  industrial: ['quickstop', 'bigstack', 'smokehouse', 'velocity', 'ironpulse'],
  tech: ['lumen', 'voltra', 'copperkettle', 'kaito', 'ironpulse', 'beantheory', 'vista', 'pixel'],
  leisure: ['beantheory', 'bigstack', 'nonna', 'goldencrust', 'stride', 'summit', 'petal', 'pixel', 'copperkettle', 'casaverde'],
};
export const SHOP_BY_KEY = Object.fromEntries(SHOP_TYPES.map((t) => [t.key, t]));

export function pickShop(district, rng, avoid) {
  const list = BY_DISTRICT[district] || BY_DISTRICT.commercial;
  for (let i = 0; i < 4; i++) {
    const k = list[Math.floor(rng() * list.length)];
    if (k !== avoid) return SHOP_BY_KEY[k];
  }
  return SHOP_BY_KEY[list[0]];
}

export function signStyle(t) {
  return t.sign;
}

// ---------------------------------------------------------------------------
// Geometry. A unit sits on a facade line: origin (fx, fz) at the centre of
// the opening, yaw = outward normal. Local coordinates: a along the facade,
// o outward (negative = inside), y up.
// ---------------------------------------------------------------------------
export function shopFrame(u) {
  const nx = Math.sin(u.yaw), nz = Math.cos(u.yaw), tx = Math.cos(u.yaw), tz = -Math.sin(u.yaw);
  return { nx, nz, tx, tz, P: (a, o) => [u.x + tx * a + nx * o, u.z + tz * a + nz * o] };
}

export function buildShopUnit(B, u) {
  const t = u.type;
  const { D, G } = B;
  const F = shopFrame(u);
  const W = u.w, H = u.h, DEP = u.dep, FAS = 1.15;
  const bx = (a, o, y, sa, sy, so, col, det = MATTE, name = 'box') => {
    const [x, z] = F.P(a, o);
    D.add(name, x, y, z, sa, sy, so, col, det, u.yaw);
  };
  const cyl = (a, o, y, r, h, col, det = MATTE, name = 'cyl8') => { const [x, z] = F.P(a, o); D.add(name, x, y, z, r * 2, h, r * 2, col, det); };
  const sph = (a, o, y, r, col, det = MATTE) => { const [x, z] = F.P(a, o); D.add(r < 0.2 ? 'ico0' : 'ico1', x, y, z, r * 2, r * 2, r * 2, col, det); };
  const wall = L(t.wall), floor = L(t.floor), fascia = L(t.fascia), pier = L(t.pier), frame = L(t.frame);
  const lc = t.light;
  const lightCol = [lc[0], lc[1], lc[2]];
  const y0 = 0.16;
  // shell of the unit: floor, back wall (softly self-lit: interior lighting), ceiling + light panels
  bx(0, -DEP / 2, y0 + 0.01, W, 0.02, DEP, floor, GLOSS);
  bx(0, -DEP + 0.1, H / 2, W, H, 0.2, wall, glow(u.enter ? 0.06 : 0.14));
  for (const s of [-1, 1]) bx(s * (W / 2 - 0.25), -DEP / 2 + 0.15, H / 2, 0.5, H, DEP + 0.3, pier, MATTE);
  bx(0, -DEP / 2, H - FAS - 0.05, W - 0.9, 0.1, DEP, linRGB(0.85, 0.85, 0.83), glow(u.enter ? 0.04 : 0.1));
  const nl = Math.max(1, Math.floor((W - 1) / 2.6));
  const rows = u.enter ? Math.max(2, Math.round(DEP / 2.6)) : 2;
  for (let i = 0; i < nl; i++) {
    const a = -W / 2 + 0.45 + (i + 0.5) * ((W - 0.9) / nl);
    for (let j = 0; j < rows; j++) bx(a, u.enter ? -DEP * (j + 0.5) / rows : -DEP * (j ? 0.75 : 0.35), H - FAS - 0.12, 1.1, 0.04, 0.6, lightCol, glow(u.enter ? 0.9 : 1.6));
  }
  // fascia band (the sign is mounted on it), soffit
  bx(0, 0.12, H - FAS / 2, W, FAS, 0.34, fascia, MATTE);
  bx(0, -DEP / 2, H - 0.02, W, 0.04, DEP + 0.3, fascia, MATTE);
  // glazing: sill, head, mullions, door
  const doorW = u.doorW ?? Math.min(2.2, W * 0.25);
  const doorTop = u.doorTop ?? y0 + 2.45;
  const doorA = u.doorA ?? 0;
  if (u.enter) {   // the sill stops at the doorway
    for (const [a0, a1] of [[-W / 2 + 0.5, doorA - doorW / 2 - 0.05], [doorA + doorW / 2 + 0.05, W / 2 - 0.5]]) if (a1 - a0 > 0.05) bx((a0 + a1) / 2, 0.02, y0 + 0.25, a1 - a0, 0.5, 0.3, frame, METAL);
  } else bx(0, 0.02, y0 + 0.25, W - 1, 0.5, 0.3, frame, METAL);
  bx(0, 0.02, H - FAS - 0.06, W - 1, 0.12, 0.16, frame, METAL);
  const gy0 = y0 + 0.5, gy1 = H - FAS - 0.12, gh = gy1 - gy0;
  const segs = [[-W / 2 + 0.5, doorA - doorW / 2], [doorA + doorW / 2, W / 2 - 0.5]];
  for (const [a0, a1] of segs) {
    if (a1 - a0 < 0.3) continue;
    const [x, z] = F.P((a0 + a1) / 2, 0);
    G.add('box', x, gy0 + gh / 2, z, a1 - a0, gh, 0.05, linRGB(0.55, 0.62, 0.66), [0, 0.9, 0.05, 0], u.yaw);
    const nm = Math.floor((a1 - a0) / 2.4);
    for (let k = 1; k <= nm; k++) bx(a0 + (k * (a1 - a0)) / (nm + 1), 0.02, gy0 + gh / 2, 0.08, gh, 0.14, frame, METAL);
  }
  // door: two glass leaves with frames, slightly recessed (walk-in shops: the
  // leaves are live meshes owned by src/world/interiors, only the frame is static)
  for (const s of [-1, 1]) {
    const [x, z] = F.P(doorA + s * doorW / 4, -0.15);
    if (!u.enter) G.add('box', x, y0 + 1.15, z, doorW / 2 - 0.08, 2.2, 0.04, linRGB(0.45, 0.52, 0.56), [0, 0.9, 0.05, 0], u.yaw);
    bx(doorA + s * (doorW / 2), -0.1, doorTop / 2, 0.1, doorTop, 0.16, frame, METAL);
    if (!u.enter) bx(doorA + s * 0.05, -0.18, y0 + 1.1, 0.05, 0.5, 0.06, linRGB(0.7, 0.7, 0.7), METAL);
  }
  bx(doorA, -0.1, doorTop, doorW + 0.1, 0.12, 0.16, frame, METAL);
  if (u.enter && gy1 - doorTop > 0.3) {   // transom glass over the taller door
    const [x, z] = F.P(doorA, 0);
    G.add('box', x, (doorTop + gy1) / 2, z, doorW, gy1 - doorTop, 0.05, linRGB(0.55, 0.62, 0.66), [0, 0.9, 0.05, 0], u.yaw);
  }
  // entry mat
  bx(doorA, 0.6, y0 + 0.012, doorW, 0.02, 1.0, linRGB(0.06, 0.06, 0.06), MATTE);

  awning(t, u, bx, cyl, sph, W, H, FAS);
  if (u.enter) buildRoom(u, bx, cyl, sph, (a, o, y, sa, sy, so, col) => { const [x, z] = F.P(a, o); G.add('box', x, y, z, sa, sy, so, col, [0, 0.9, 0.05, 0], u.yaw); });
  else interior(t, u, bx, cyl, sph, W, H, DEP, doorA, doorW, FAS);
  outside(t, u, bx, cyl, sph, W, H, doorA, doorW);
}

function awning(t, u, bx, cyl, sph, W, H, FAS) {
  const ac = t.awningCol != null ? L(t.awningCol) : null, ac2 = t.awningCol2 != null ? L(t.awningCol2) : null;
  const yA = H - FAS - 0.1;
  switch (t.awning) {
    case 'flat':
      bx(0, 0.9, yA + 0.12, W - 0.4, 0.14, 1.8, ac, METAL);
      for (const s of [-1, 1]) bx(s * (W / 2 - 0.6), 0.9, yA + 0.4, 0.06, 0.6, 1.7, linRGB(0.15, 0.15, 0.15), METAL, 'box');
      break;
    case 'glass': {
      bx(0, 1.1, yA + 0.3, W - 0.4, 0.06, 2.2, linRGB(0.6, 0.7, 0.75), [0.05, 0.9, 0.05, 0]);
      for (let a = -W / 2 + 1; a < W / 2; a += 2.5) bx(a, 1.1, yA + 0.25, 0.08, 0.1, 2.2, linRGB(0.2, 0.2, 0.2), METAL);
      break;
    }
    case 'stripe': case 'scallop': {
      // sloped fabric awning in stripes, valance along the front edge
      const n = Math.max(4, Math.round((W - 0.6) / 0.6));
      const sw = (W - 0.6) / n;
      for (let i = 0; i < n; i++) {
        const a = -W / 2 + 0.3 + (i + 0.5) * sw;
        const col = i % 2 ? ac2 : ac;
        const [x, z] = [u.x + Math.cos(u.yaw) * a + Math.sin(u.yaw) * 0.85, u.z - Math.sin(u.yaw) * a + Math.cos(u.yaw) * 0.85];
        // tilt about the facade tangent: rotX in the unit's local frame
        bx(a, 0.85, yA + 0.05, sw, 0.04, 1.85, col, MATTE);
        bx(a, 1.74, yA - 0.3 + (t.awning === 'scallop' && i % 2 ? 0.08 : 0), sw, 0.34, 0.04, col, MATTE);
        void x; void z;
      }
      // the slope: raise the inner edge by stacking a wedge-like riser
      bx(0, 0.1, yA + 0.35, W - 0.6, 0.6, 0.12, ac, MATTE);
      break;
    }
    case 'marquee': {
      // projecting marquee with a band of bulbs (theatre / diner)
      bx(0, 1.0, yA + 0.35, W - 0.4, 0.7, 2.0, ac, METAL);
      const n = Math.floor((W - 1) / 0.5);
      for (let i = 0; i <= n; i++) sph(-W / 2 + 0.5 + i * ((W - 1) / n), 2.02, yA + 0.35, 0.07, linRGB(1, 0.85, 0.5), glow(5));
      for (let i = 0; i <= 4; i++) sph(-W / 2 + 0.25, 1.95 - i * 0.45, yA + 0.35, 0.07, linRGB(1, 0.85, 0.5), glow(5));
      break;
    }
    case 'noren': {
      // short split curtain over the door + paper lanterns
      for (let i = -2; i <= 2; i++) bx((u.doorA || 0) + i * 0.45, 0.05, yA - 0.35, 0.4, 0.7, 0.03, ac, MATTE);
      break;
    }
    default: break;
  }
  if (t.stringLights) {
    for (let i = 0; i < Math.floor(W / 0.7); i++) sph(-W / 2 + 0.35 + i * 0.7, 2.1 + Math.sin(i * 0.9) * 0.08, yA + 0.15 - Math.abs(Math.sin(i * 0.45)) * 0.2, 0.06, linRGB(1, 0.8, 0.45), nglow(6));
  }
  if (t.lamps) {
    for (const s of [-1, 1]) { bx(s * (W / 2 - 0.9), 0.35, yA + 0.4, 0.06, 0.4, 0.5, L(t.lamps), METAL); sph(s * (W / 2 - 0.9), 0.55, yA + 0.05, 0.16, linRGB(1, 0.75, 0.4), nglow(4)); }
  }
}

function interior(t, u, bx, cyl, sph, W, H, DEP, doorA, doorW, FAS) {
  const y = 0.17;
  const r = u.rng;
  const inner = W - 1.4;
  const acc = t.accent != null ? L(t.accent) : L(t.fascia);
  const pal = [linRGB(0.8, 0.2, 0.2), linRGB(0.2, 0.4, 0.8), linRGB(0.9, 0.8, 0.3), linRGB(0.2, 0.6, 0.35), linRGB(0.85, 0.85, 0.85), linRGB(0.15, 0.15, 0.15), linRGB(0.6, 0.3, 0.6)];
  const pc = () => pal[Math.floor(r() * pal.length)];
  const along = (n, fn) => { for (let i = 0; i < n; i++) fn(-inner / 2 + (i + 0.5) * (inner / n), i); };
  const mannequin = (a, o, shirt) => {
    cyl(a, o, y + 0.05, 0.22, 0.1, linRGB(0.15, 0.15, 0.15), METAL);
    cyl(a, o, y + 0.5, 0.04, 0.9, linRGB(0.6, 0.6, 0.6), METAL);
    bx(a, o, y + 1.25, 0.42, 0.62, 0.24, shirt, MATTE);
    bx(a, o, y + 0.8, 0.36, 0.3, 0.22, linRGB(0.12, 0.12, 0.15), MATTE);
    sph(a, o, y + 1.7, 0.12, linRGB(0.9, 0.9, 0.88), GLOSS);
    for (const s of [-1, 1]) bx(a + s * 0.27, o, y + 1.2, 0.08, 0.55, 0.08, linRGB(0.9, 0.9, 0.88), GLOSS);
  };
  const table = (a, o, top, h = 0.75, rad = 0.4) => { cyl(a, o, y + h, rad, 0.05, top, GLOSS, 'cyl12'); cyl(a, o, y + h / 2, 0.04, h, linRGB(0.15, 0.15, 0.15), METAL); };
  const chair = (a, o, col) => { bx(a, o, y + 0.45, 0.42, 0.05, 0.42, col, MATTE); bx(a, o - 0.2, y + 0.7, 0.42, 0.5, 0.04, col, MATTE); };
  const shelf = (a, o, w, h, colorful = true) => {
    bx(a, o, y + h / 2, w, h, 0.45, linRGB(0.75, 0.75, 0.73), METAL);
    for (let k = 0; k < 4; k++) for (let j = 0; j < Math.floor(w / 0.7); j++) if (r() < 0.85) bx(a - w / 2 + 0.38 + j * 0.7, o + 0.16, y + 0.3 + k * (h / 4.2), 0.62, h / 6, 0.12, colorful ? pc() : linRGB(0.5, 0.5, 0.5), MATTE);
  };
  const counter = (a, o, w, col) => { bx(a, o, y + 0.5, w, 1.0, 0.7, col, GLOSS); bx(a, o, y + 1.02, w + 0.1, 0.05, 0.8, linRGB(0.85, 0.85, 0.82), GLOSS); };
  switch (t.inside) {
    case 'techTables':
      along(Math.max(1, Math.floor(inner / 3.2)), (a) => {
        bx(a, -DEP * 0.45, y + 0.42, 2.2, 0.06, 1.0, linRGB(0.55, 0.4, 0.26), GLOSS);
        bx(a, -DEP * 0.45, y + 0.2, 2.0, 0.4, 0.8, linRGB(0.5, 0.36, 0.24), MATTE);
        for (let k = -1; k <= 1; k++) bx(a + k * 0.6, -DEP * 0.45, y + 0.47, 0.3, 0.02, 0.2, linRGB(0.4, 0.6, 0.8), glow(1.5));
      });
      bx(0, -DEP + 0.25, H * 0.5, inner * 0.6, H * 0.35, 0.05, linRGB(0.6, 0.75, 0.9), glow(1.2));
      break;
    case 'tvWall':
      for (let k = 0; k < 3; k++) along(Math.floor(inner / 1.6), (a) => bx(a, -DEP + 0.25, y + 1.0 + k * 0.85, 1.4, 0.75, 0.06, pc(), glow(1.6)));
      counter(0, -DEP * 0.4, Math.min(4, inner * 0.4), linRGB(0.15, 0.15, 0.17));
      break;
    case 'mannequins': case 'podiums':
      along(Math.max(2, Math.floor(inner / 1.6)), (a, i) => {
        if (Math.abs(a - doorA) < doorW / 2 + 0.3) return;
        if (t.inside === 'podiums') cyl(a, -0.9, y + 0.15, 0.45, 0.3, linRGB(0.95, 0.95, 0.95), GLOSS);
        mannequin(a, -0.9, i % 2 ? acc : pc());
      });
      if (t.accent != null) bx(0, -DEP + 0.25, H * 0.45, inner * 0.5, H * 0.4, 0.05, acc, glow(1.0));
      break;
    case 'racks': case 'gear':
      along(Math.max(2, Math.floor(inner / 2.4)), (a) => {
        bx(a, -DEP * 0.5, y + 1.5, 1.6, 0.05, 0.05, linRGB(0.6, 0.6, 0.6), METAL);
        for (let k = 0; k < 7; k++) bx(a - 0.7 + k * 0.23, -DEP * 0.5, y + 1.05, 0.04, 0.85, 0.45, t.inside === 'gear' ? [linRGB(0.2, 0.35, 0.2), linRGB(0.6, 0.3, 0.1), linRGB(0.1, 0.2, 0.4)][k % 3] : pc(), MATTE);
      });
      along(2, (a) => mannequin(a, -0.8, pc()));
      if (t.inside === 'gear') { const [x, z] = [0, 0]; void x; void z; cyl(-inner / 4, -DEP * 0.8, y + 0.6, 0.9, 1.2, linRGB(0.85, 0.45, 0.1), MATTE, 'cone6'); bx(0, -DEP + 0.35, H * 0.55, inner * 0.6, 0.35, 0.35, linRGB(0.9, 0.5, 0.1), MATTE); }
      break;
    case 'cafe': case 'diningRed': case 'longTables':
      counter(inner / 4, -DEP + 0.9, Math.min(4, inner * 0.45), t.inside === 'cafe' ? linRGB(0.25, 0.16, 0.1) : linRGB(0.2, 0.12, 0.08));
      if (t.inside === 'cafe') { bx(inner / 4 + 0.6, -DEP + 0.9, y + 1.25, 0.4, 0.45, 0.4, linRGB(0.7, 0.7, 0.7), METAL); bx(0, -DEP + 0.25, H * 0.6, inner * 0.4, 0.8, 0.04, linRGB(0.1, 0.1, 0.1), glow(0.4)); }
      along(Math.max(1, Math.floor(inner / 2.4)), (a) => {
        if (Math.abs(a - doorA) < doorW / 2 + 0.4) return;
        if (t.inside === 'longTables') { bx(a, -DEP * 0.4, y + 0.75, 1.8, 0.06, 0.9, linRGB(0.35, 0.22, 0.12), MATTE); chair(a - 0.5, -DEP * 0.4 - 0.7, linRGB(0.3, 0.2, 0.12)); chair(a + 0.5, -DEP * 0.4 - 0.7, linRGB(0.3, 0.2, 0.12)); }
        else { table(a, -1.2, t.inside === 'diningRed' ? linRGB(0.7, 0.1, 0.08) : linRGB(0.85, 0.82, 0.76)); chair(a - 0.55, -1.2, linRGB(0.3, 0.2, 0.12)); chair(a + 0.55, -1.2, linRGB(0.3, 0.2, 0.12)); }
      });
      break;
    case 'diner':
      counter(0, -DEP + 1.0, inner * 0.7, L(t.pier));
      along(Math.floor(inner * 0.7 / 0.9), (a) => cyl(a * 0.7, -DEP + 1.75, y + 0.4, 0.2, 0.8, linRGB(0.8, 0.1, 0.1), GLOSS, 'cyl12'));
      along(Math.max(1, Math.floor(inner / 1.8)), (a) => bx(a, -DEP + 0.26, H - FAS - 0.7, 1.4, 0.7, 0.04, [linRGB(1, 0.8, 0.3), linRGB(1, 0.4, 0.2)][Math.floor(r() * 2)], glow(2.0)));
      along(Math.max(1, Math.floor(inner / 2.6)), (a) => { if (Math.abs(a - doorA) > doorW / 2 + 0.5) { bx(a, -0.9, y + 0.4, 1.3, 0.8, 0.5, linRGB(0.75, 0.08, 0.08), GLOSS); table(a, -1.6, linRGB(0.9, 0.9, 0.88), 0.75, 0.45); } });
      break;
    case 'bar':
      counter(0, -DEP + 1.2, inner * 0.8, linRGB(0.35, 0.22, 0.12));
      along(Math.floor(inner * 0.8 / 0.8), (a) => cyl(a * 0.8, -DEP + 2.0, y + 0.38, 0.18, 0.76, linRGB(0.15, 0.1, 0.08), MATTE, 'cyl12'));
      along(Math.floor(inner / 1.6), (a) => sph(a, -DEP + 0.6, H - FAS - 0.6, 0.22, linRGB(1, 0.3, 0.15), glow(2.4)));
      break;
    case 'aisles':
      along(Math.max(1, Math.floor(inner / 2.2)), (a) => { if (Math.abs(a - doorA) > doorW / 2) shelf(a, -DEP * 0.55, 1.1, 1.7); });
      shelf(0, -DEP + 0.4, inner * 0.9, 2.0);
      counter(-inner / 2 + 1.2, -1.2, 1.6, L(t.pier));
      break;
    case 'cars': {
      const n = Math.max(1, Math.floor(inner / 6));
      along(n, (a) => {
        const col = pc();
        bx(a, -DEP * 0.5, y + 0.55, 4.2, 0.7, 1.8, col, [0, 0.6, 0.25, 0]);
        bx(a + 0.2, -DEP * 0.5, y + 1.1, 2.2, 0.5, 1.6, linRGB(0.1, 0.12, 0.14), [0, 0.8, 0.1, 0]);
        for (const s of [-1, 1]) for (const e of [-1, 1]) cyl(a + s * 1.4, -DEP * 0.5 + e * 0.85, y + 0.32, 0.32, 0.25, linRGB(0.05, 0.05, 0.05), MATTE, 'cyl12');
        cyl(a, -DEP * 0.5, y + 0.03, 2.6, 0.06, linRGB(0.85, 0.85, 0.88), GLOSS, 'disc');
      });
      break;
    }
    case 'flowers': case 'plants':
      along(Math.max(2, Math.floor(inner / 1.2)), (a) => {
        cyl(a, -DEP + 1.0, y + 0.3, 0.25, 0.6, linRGB(0.55, 0.32, 0.2), MATTE);
        sph(a, -DEP + 1.0, y + (t.inside === 'plants' ? 1.1 : 0.8), t.inside === 'plants' ? 0.5 : 0.32, t.inside === 'plants' ? linRGB(0.15, 0.4, 0.12) : pc(), MATTE);
      });
      bx(0, -DEP * 0.4, y + 0.45, Math.min(3, inner * 0.4), 0.9, 0.8, linRGB(0.5, 0.4, 0.3), MATTE);
      break;
    case 'books':
      along(Math.max(1, Math.floor(inner / 2)), (a) => shelf(a, -DEP + 0.4, 1.8, 2.4));
      along(Math.max(1, Math.floor(inner / 3)), (a) => { if (Math.abs(a - doorA) > doorW / 2) { bx(a, -1.4, y + 0.45, 1.6, 0.9, 0.9, linRGB(0.3, 0.2, 0.12), MATTE); for (let k = 0; k < 4; k++) bx(a - 0.6 + k * 0.4, -1.4, y + 0.95, 0.3, 0.1, 0.4, pc(), MATTE); } });
      break;
    case 'gym':
      along(Math.max(1, Math.floor(inner / 1.4)), (a) => {
        if (Math.abs(a - doorA) < doorW / 2) return;
        bx(a, -1.4, y + 0.15, 0.8, 0.3, 1.8, linRGB(0.12, 0.12, 0.12), MATTE);
        bx(a, -0.8, y + 1.1, 0.7, 0.5, 0.08, linRGB(0.2, 0.25, 0.3), glow(0.8));
        bx(a, -0.8, y + 0.65, 0.06, 1.0, 0.06, linRGB(0.5, 0.5, 0.5), METAL);
      });
      bx(0, -DEP + 0.3, y + 1.2, inner * 0.8, 1.8, 0.04, linRGB(0.7, 0.75, 0.8), [0.2, 0.95, 0.05, 0]);
      break;
    case 'arcade':
      along(Math.max(2, Math.floor(inner / 1.0)), (a) => {
        if (Math.abs(a - doorA) < doorW / 2 + 0.2) return;
        const o = -DEP + 1.2;
        bx(a, o, y + 0.9, 0.7, 1.8, 0.8, linRGB(0.08, 0.05, 0.15), MATTE);
        bx(a, o + 0.41, y + 1.3, 0.55, 0.45, 0.02, pc(), glow(3.0));
        bx(a, o + 0.3, y + 1.9, 0.7, 0.2, 0.3, pc(), glow(2.0));
      });
      break;
    case 'cases':
      along(Math.max(1, Math.floor(inner / 2.2)), (a) => {
        if (Math.abs(a - doorA) < doorW / 2) return;
        bx(a, -1.8, y + 0.5, 2.0, 1.0, 0.8, linRGB(0.8, 0.7, 0.55), MATTE);
        for (let k = 0; k < 6; k++) sph(a - 0.75 + k * 0.3, -1.8, y + 1.08, 0.12, linRGB(0.75, 0.48, 0.2), MATTE);
      });
      shelf(0, -DEP + 0.4, inner * 0.8, 2.0, false);
      break;
    case 'displays':
      along(Math.max(2, Math.floor(inner / 1.4)), (a) => { bx(a, -DEP + 0.3, y + 1.5, 1.1, 1.6, 0.12, linRGB(0.9, 0.92, 0.94), MATTE); for (let k = 0; k < 4; k++) bx(a, -DEP + 0.4, y + 0.9 + k * 0.35, 0.9, 0.03, 0.12, linRGB(0.2, 0.2, 0.25), METAL); });
      counter(0, -1.6, Math.min(3, inner * 0.4), L(t.fascia));
      break;
    case 'washers':
      along(Math.max(2, Math.floor(inner / 0.75)), (a) => {
        bx(a, -DEP + 0.6, y + 0.45, 0.68, 0.9, 0.7, linRGB(0.92, 0.92, 0.92), GLOSS);
        cyl(a, -DEP + 0.96, y + 0.5, 0.22, 0.02, linRGB(0.3, 0.4, 0.45), [0, 0.8, 0.1, 0], 'cyl12');
        bx(a, -DEP + 0.6, y + 1.35, 0.68, 0.9, 0.7, linRGB(0.85, 0.85, 0.85), GLOSS);
      });
      bx(0, -1.3, y + 0.25, inner * 0.6, 0.45, 0.45, linRGB(0.6, 0.6, 0.62), METAL);
      break;
    default: break;
  }
}

function outside(t, u, bx, cyl, sph, W, H, doorA, doorW) {
  const y = 0.16;
  if (!u.outdoor) return;   // narrow sidewalks keep clear
  switch (t.outside) {
    case 'tables': case 'tablesRed': {
      const n = Math.max(1, Math.floor((W - doorW) / 3));
      for (let i = 0; i < n; i++) {
        let a = -W / 2 + 1.5 + i * 3;
        if (Math.abs(a - doorA) < doorW / 2 + 0.8) continue;
        cyl(a, 1.3, y + 0.74, 0.38, 0.04, t.outside === 'tablesRed' ? linRGB(0.7, 0.1, 0.08) : linRGB(0.85, 0.85, 0.82), GLOSS, 'cyl12');
        cyl(a, 1.3, y + 0.37, 0.03, 0.74, linRGB(0.1, 0.1, 0.1), METAL);
        for (const s of [-1, 1]) { bx(a + s * 0.6, 1.3, y + 0.44, 0.4, 0.04, 0.4, linRGB(0.2, 0.2, 0.2), METAL); bx(a + s * 0.78, 1.3, y + 0.66, 0.04, 0.45, 0.4, linRGB(0.2, 0.2, 0.2), METAL); }
        if (t.awning === 'none' || i % 2) { cyl(a, 1.3, y + 1.3, 0.02, 1.2, linRGB(0.6, 0.6, 0.6), METAL); cyl(a, 1.3, y + 2.1, 1.1, 0.35, L(t.awningCol ?? t.fascia), MATTE, 'cone6'); }
      }
      break;
    }
    case 'aboard':
      bx(doorA + doorW / 2 + 0.8, 0.9, y + 0.5, 0.6, 1.0, 0.25, linRGB(0.08, 0.08, 0.08), MATTE);
      break;
    case 'produce': {
      const n = Math.floor((W - doorW - 1) / 1.4);
      for (let i = 0; i < n; i++) {
        const a = -W / 2 + 0.9 + i * 1.4;
        if (Math.abs(a - doorA) < doorW / 2 + 0.6) continue;
        bx(a, 0.7, y + 0.45, 1.2, 0.5, 0.8, linRGB(0.45, 0.32, 0.2), MATTE);
        bx(a, 0.7, y + 0.75, 1.1, 0.12, 0.7, [linRGB(0.8, 0.15, 0.1), linRGB(0.9, 0.6, 0.1), linRGB(0.3, 0.6, 0.15)][i % 3], MATTE);
      }
      break;
    }
    case 'flowers':
      for (let i = 0; i < 5; i++) {
        const a = doorA + doorW / 2 + 0.6 + i * 0.6;
        if (a > W / 2 - 0.3) break;
        cyl(a, 0.6, y + 0.25, 0.22, 0.5, linRGB(0.25, 0.25, 0.28), MATTE);
        sph(a, 0.6, y + 0.65, 0.3, [linRGB(0.9, 0.2, 0.35), linRGB(0.95, 0.85, 0.2), linRGB(0.7, 0.4, 0.9), linRGB(0.95, 0.95, 0.95)][i % 4], MATTE);
      }
      break;
    case 'planters':
      for (const s of [-1, 1]) { bx(doorA + s * (doorW / 2 + 0.8), 0.5, y + 0.4, 0.8, 0.8, 0.8, linRGB(0.3, 0.3, 0.3), MATTE); sph(doorA + s * (doorW / 2 + 0.8), 0.5, y + 1.15, 0.45, linRGB(0.12, 0.3, 0.1), MATTE); }
      break;
    case 'bikes':
      for (let i = 0; i < 3; i++) {
        const a = doorA + doorW / 2 + 1 + i * 0.8;
        if (a > W / 2) break;
        for (const s of [-1, 1]) cyl(a, 0.9 + s * 0.5, y + 0.36, 0.34, 0.04, linRGB(0.1, 0.1, 0.1), MATTE, 'ring');
        bx(a, 0.9, y + 0.6, 0.05, 0.05, 1.0, [linRGB(0.8, 0.2, 0.1), linRGB(0.1, 0.4, 0.8), linRGB(0.2, 0.6, 0.2)][i], METAL);
      }
      break;
    case 'icebox':
      bx(doorA + doorW / 2 + 1.0, 0.55, y + 0.55, 1.4, 1.1, 0.8, linRGB(0.85, 0.9, 0.95), GLOSS);
      bx(doorA + doorW / 2 + 1.0, 0.96, y + 0.65, 1.2, 0.35, 0.02, linRGB(0.2, 0.5, 0.9), glow(1.2));
      break;
    case 'lanterns':
      for (const s of [-1, 1]) sph(doorA + s * (doorW / 2 + 0.5), 0.5, H - 1.7, 0.28, linRGB(1, 0.25, 0.1), nglow(3));
      break;
    case 'cross': {
      // the pharmacy's green cross lightbox on a bracket
      const a = W / 2 - 0.9;
      bx(a, 0.6, H - 0.6, 0.9, 0.3, 0.12, linRGB(0.12, 0.85, 0.4), glow(3.5));
      bx(a, 0.6, H - 0.6, 0.3, 0.9, 0.12, linRGB(0.12, 0.85, 0.4), glow(3.5));
      bx(a, 0.3, H - 0.6, 0.06, 0.06, 0.6, linRGB(0.3, 0.3, 0.3), METAL);
      break;
    }
    default: break;
  }
}

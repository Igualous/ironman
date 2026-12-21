// ---------------------------------------------------------------------------
// City geography (pure data, no three.js): the main river and its banks, the
// arts canal, park lakes, the reserve's hills and streams.
//
// The river runs west -> east through a corridor between the historic grid's
// north edge (z = -1183) and the north-bank River Drive (z = -1758). Its
// centre line and both bank offsets are functions of x, so every query
// (water, ground height, bank type) is O(1) on small lookup tables:
//
//   centre   two sine meanders (~130 m amplitude)
//   width    90 - 200 m, plus bays: a marina basin on the north bank, a
//            small inlet with steps below the Financial District, a wide
//            lake-like reach by the Greenwood Reserve
//   banks    clamped to leave >= 30 m of riverside park on both sides;
//            stone quays along the urban reaches, natural slopes with rocks
//            and reeds elsewhere
// ---------------------------------------------------------------------------

export const GEO = {
  waterY: -4.5,          // river / canal surface
  bedY: -11,             // river bed at mid-channel
  x0: -4400, x1: 4400,   // river extent (well past the map, into the haze)
  step: 4,
  zRingN: -1183,         // north curb of the historic grid's ring avenue
  zRoadN: -1758.5,       // south curb of the north grid's first avenue (the old "River Drive")
  rowDepth: 140,         // depth of the riverfront block rows on each bank
  marginalW: 38,         // width of the two River Drive avenues that hug the river
  zSouthLand: -1361,     // north curb of the south River Drive (the land ends here, promenade side)
  zNorthLand: -1580.5,   // south curb of the north River Drive
  corridor: [-1800, -1140],
  minPark: 24,           // promenade depth between the river drives and the water inside the city
  cityX: 1830,           // beyond this |x| the corridor is open country
};
// the Riverside Park stretch: one continuous green reach of the banks (west of the arts district)
export const RIVER_PARK = { x0: -1250, x1: -1000, nx0: -1840 };   // south bank x0..x1; north bank nx0..x1 (joins the Greenwood Reserve)

const gauss = (x, c, s) => Math.exp(-(((x - c) / s) ** 2));
const sstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function rawCenter(x) {
  // gentle meander through the city, wilder in the open country on both sides
  const k = 0.3 + 0.7 * sstep(GEO.cityX - 100, GEO.cityX + 500, Math.abs(x));
  return -1470 + k * (92 * Math.sin(x / 470 + 0.9) + 38 * Math.sin(x / 205 + 2.3));
}
function rawHalf(x, side) {
  const base = 70 + 18 * Math.sin(x / 380 + 1.7) + 9 * Math.sin(x / 140 + 0.4 + side);
  if (side > 0) {
    // north bank (side=1): marina basin, the reserve's wide reach
    return base + 78 * gauss(x, 1010, 95) + 46 * gauss(x, -1430, 260) + 18 * gauss(x, -560, 60);
  }
  // south bank: small stepped inlet below the Financial District
  return base + 40 * gauss(x, -330, 70) + 22 * gauss(x, 1550, 120);
}

const N = Math.round((GEO.x1 - GEO.x0) / GEO.step) + 1;
const ZC = new Float32Array(N), ZS = new Float32Array(N), ZN = new Float32Array(N);
for (let i = 0; i < N; i++) {
  const x = GEO.x0 + i * GEO.step;
  const c = rawCenter(x);
  let zs = c + rawHalf(x, -1), zn = c - rawHalf(x, 1);
  // keep a promenade between the River Drives and the water inside the city
  // (the room opens up smoothly into open country on both sides)
  const room = GEO.minPark - 320 * sstep(GEO.cityX - 100, GEO.cityX + 450, Math.abs(x));
  zs = Math.min(zs, GEO.zSouthLand - room);
  zn = Math.max(zn, GEO.zNorthLand + room);
  ZC[i] = c; ZS[i] = zs; ZN[i] = zn;
}
// smooth the clamped banks a little so quays do not kink
for (const A of [ZS, ZN]) {
  const tmp = A.slice();
  for (let i = 2; i < N - 2; i++) A[i] = (tmp[i - 2] + tmp[i - 1] * 2 + tmp[i] * 3 + tmp[i + 1] * 2 + tmp[i + 2]) / 9;
}
for (let i = 0; i < N; i++) ZC[i] = (ZS[i] + ZN[i]) / 2;

function lerpTable(A, x) {
  const f = (Math.min(GEO.x1, Math.max(GEO.x0, x)) - GEO.x0) / GEO.step;
  const i = Math.min(N - 2, Math.floor(f)), t = f - i;
  return A[i] + (A[i + 1] - A[i]) * t;
}
// south bank (larger z) and north bank (smaller z) of the river at x
export function riverBanks(x, out = {}) {
  out.zs = lerpTable(ZS, x); out.zn = lerpTable(ZN, x); out.zc = (out.zs + out.zn) / 2;
  return out;
}
export const riverCenter = (x) => (lerpTable(ZS, x) + lerpTable(ZN, x)) / 2;
export const riverWidth = (x) => lerpTable(ZS, x) - lerpTable(ZN, x);

// bank finish: quay (stone wall, urban) or natural (slope, rocks, reeds)
export function bankType(side, x) {
  if (Math.abs(x) > GEO.cityX) return 'natural';
  // Riverside Park: grass banks, rocks and reeds (one continuous reach)
  if (x > (side === 's' ? RIVER_PARK.x0 : RIVER_PARK.nx0) && x < RIVER_PARK.x1) return 'natural';
  return 'quay';                       // everywhere else the river is walled with stone quays + promenades
}
export const inRiverPark = (side, x) => bankType(side, x) === 'natural' && Math.abs(x) <= GEO.cityX;
export const NATURAL_SLOPE = 16;          // horizontal run of a natural bank (m)

// ---------------------------------------------------------------------------
// Arts canal: a straight urban canal from the river north through the arts
// district, ending in a round basin.
// ---------------------------------------------------------------------------
export const CANAL = { x: -602.5, w: 24, z0: -1797, z1: -2140, basinR: 34 };   // set by layout

function inCanal(x, z) {
  if (Math.abs(x - CANAL.x) < CANAL.w / 2 && z < CANAL.z0 && z > CANAL.z1) return true;
  return Math.abs(x - CANAL.x) < CANAL.basinR && Math.abs(z - CANAL.z1) < CANAL.basinR * 0.8;
}

// ---------------------------------------------------------------------------
// Lakes (park ponds). Blob shapes: r(theta) = 1 + wob * sin(k theta + ph).
// Level is slightly below the lawns.
// ---------------------------------------------------------------------------
export const LAKES = [];
export function addLake(L) {
  L.level = L.level ?? -0.9;
  L.wob = L.wob ?? 0.12; L.k = L.k ?? 3; L.ph = L.ph ?? 0; L.rot = L.rot ?? 0;
  L.R = Math.max(L.rx, L.rz) * (1 + L.wob);
  LAKES.push(L);
  return L;
}
// <1 inside, 1 on the shore
export function lakeField(L, x, z) {
  const c = Math.cos(L.rot), s = Math.sin(L.rot);
  const dx = x - L.x, dz = z - L.z;
  const u = (dx * c + dz * s) / L.rx, v = (-dx * s + dz * c) / L.rz;
  const a = Math.atan2(v, u);
  return Math.hypot(u, v) / (1 + L.wob * Math.sin(L.k * a + L.ph));
}
function lakeAt(x, z) {
  for (const L of LAKES) {
    if (Math.abs(x - L.x) > L.R || Math.abs(z - L.z) > L.R) continue;
    if (lakeField(L, x, z) < 1) return L;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Greenwood Reserve hills: smooth bumps that fade to 0 at the rect border.
// ---------------------------------------------------------------------------
export const RESERVE = { x0: -1823, x1: -1183, z0: -2318, z1: -1758.5, hills: [] };
// layout calls this once the reserve rectangle is known
export function setReserve(x0, x1, z0, z1) {
  Object.assign(RESERVE, { x0, x1, z0, z1 });
  const w = x1 - x0, d = z1 - z0, H = RESERVE.hills;
  H.length = 0;
  const at = (u, v, r, a) => H.push([x0 + u * w, z0 + v * d, r * Math.min(w, d) / 500, a]);
  at(0.25, 0.30, 120, 15); at(0.62, 0.18, 95, 11); at(0.8, 0.62, 85, 8); at(0.18, 0.7, 75, 6); at(0.5, 0.55, 60, -2.5);
}
function hillHeight(x, z) {
  const R = RESERVE;
  if (x < R.x0 || x > R.x1 || z < R.z0 || z > R.z1) return 0;
  const e = Math.min(x - R.x0, R.x1 - x, z - R.z0, R.z1 - z);
  const fade = Math.min(1, e / 70);
  let h = 0;
  for (const [hx, hz, r, a] of R.hills) {
    const d2 = ((x - hx) ** 2 + (z - hz) ** 2) / (r * r);
    if (d2 < 9) h += a * Math.exp(-d2);
  }
  // gentle undulation
  h += 1.2 * Math.sin(x * 0.021 + 1.3) * Math.sin(z * 0.017 + 0.4);
  const f = fade * fade * (3 - 2 * fade);
  return Math.max(0, h) * f;
}

// streams in the reserve: polylines of [x,z]; width ~4 m, shallow
export const STREAMS = [];   // { pts: [[x,z]...], w }
export function addStream(pts, w = 4) { STREAMS.push({ pts, w, bb: [Math.min(...pts.map((p) => p[0])) - w * 3, Math.max(...pts.map((p) => p[0])) + w * 3, Math.min(...pts.map((p) => p[1])) - w * 3, Math.max(...pts.map((p) => p[1])) + w * 3] }); }
// distance to the nearest stream centre line (Infinity if far)
export function streamDist(x, z) {
  let best = Infinity;
  for (const S of STREAMS) {
    if (x < S.bb[0] || x > S.bb[1] || z < S.bb[2] || z > S.bb[3]) continue;
    for (let i = 0; i < S.pts.length - 1; i++) {
      const [ax, az] = S.pts[i], [bx, bz] = S.pts[i + 1];
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      const d = Math.hypot(x - (ax + dx * t) , z - (az + dz * t)) - S.w * 0.5;
      if (d < best) best = d;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Queries used by collisions, placement and the water shaders.
// ---------------------------------------------------------------------------
const _b = {};
export function riverWaterAt(x, z) {
  if (z < GEO.corridor[0] || z > GEO.corridor[1]) return false;
  riverBanks(x, _b);
  return z > _b.zn && z < _b.zs;
}
export function isWaterGeo(x, z) {
  if (riverWaterAt(x, z)) return true;
  if (inCanal(x, z)) return true;
  if (lakeAt(x, z)) return true;
  return STREAMS.length > 0 && streamDist(x, z) < 0;
}

// Terrain height (ignores colliders): water surface on water, natural bank
// slopes, reserve hills, flat 0 elsewhere.
export function terrainHeight(x, z) {
  if (z > GEO.corridor[0] - 20 && z < GEO.corridor[1]) {
    riverBanks(x, _b);
    if (z > _b.zn && z < _b.zs) return GEO.waterY;
    const south = z >= _b.zs;
    const d = south ? z - _b.zs : _b.zn - z;
    if (d < NATURAL_SLOPE && bankType(south ? 's' : 'n', x) === 'natural') {
      const t = d / NATURAL_SLOPE;
      return GEO.waterY + 0.35 + (0 - GEO.waterY - 0.35) * (t * t * (3 - 2 * t));
    }
  }
  if (inCanal(x, z)) return GEO.waterY;
  const L = lakeAt(x, z);
  if (L) return L.level;
  let h = hillHeight(x, z);
  if (STREAMS.length) {
    const sd = streamDist(x, z);
    if (sd < 5) h = Math.min(h, -0.35 + Math.max(0, sd) * 0.35);   // shallow carved bed, water at -0.35 .. -0.1
  }
  return h;
}
export { hillHeight };

// Irregular forest edge of the Greenwood Reserve: 0 at the (wavy) border, 1 deep inside.
export function reserveEdge(x, z) {
  const R = RESERVE;
  const e = Math.min(x - R.x0, R.x1 - x, z - R.z0, R.z1 - z);
  // wavy border: a few tens of metres of meander, then a long thinning toward the forest core
  const w = 55 + 38 * Math.sin(x * 0.013 + 1.1) * Math.cos(z * 0.011 + 0.4) + 26 * Math.sin(x * 0.037 - z * 0.029 + 2.0) + 14 * Math.sin(z * 0.083 + x * 0.047);
  return Math.max(0, Math.min(1, (e - w * 0.6) / 110));
}

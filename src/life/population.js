// ---------------------------------------------------------------------------
// Central population config: how many pedestrians / cars, where they gather,
// when, and how far from the camera they are simulated, spawned and drawn.
// Crowd (peds.js) and Traffic (traffic.js) read everything from here; the
// head counts themselves (peds / cars) live in the quality presets.
//
//   simFull      m  full-rate AI + animation radius
//   aiEvery      frames between updates of far agents (dt is accumulated)
//   spawnMin/Max m  ring around the camera where recycled agents re-appear
//                   (out of the view frustum whenever possible)
//   recycle      m  agents farther than this are moved next to the camera
//   renderDist   m  pedestrians beyond this are not drawn
//   groupFrac    share of pedestrians that walk in pairs / families / groups
// ---------------------------------------------------------------------------
export const POP = {
  min:    { simFull: 70,  aiEvery: 4, spawnMin: 45, spawnMax: 170, recycle: 240, renderDist: 90,  groupFrac: 0.2, carRecycle: 330, carSpawnMin: 110, carSpawnMax: 300, carSimFull: 130 },
  low:    { simFull: 85,  aiEvery: 4, spawnMin: 50, spawnMax: 200, recycle: 280, renderDist: 120, groupFrac: 0.3, carRecycle: 380, carSpawnMin: 120, carSpawnMax: 340, carSimFull: 160 },
  medium: { simFull: 100, aiEvery: 3, spawnMin: 55, spawnMax: 220, recycle: 320, renderDist: 150, groupFrac: 0.35, carRecycle: 430, carSpawnMin: 130, carSpawnMax: 380, carSimFull: 190 },
  high:   { simFull: 120, aiEvery: 3, spawnMin: 60, spawnMax: 240, recycle: 350, renderDist: 170, groupFrac: 0.4, carRecycle: 470, carSpawnMin: 140, carSpawnMax: 420, carSimFull: 220 },
};
export const popOf = (quality) => POP[quality.key] || POP.medium;

// ---- region factors (district ped/traffic hints live in city/districts.js) ----
// zone multipliers on top of the block's own pedDensity
export const ZONE_PED = { downtown: 1.25, commercial: 1.2, plaza: 1.3, plazaSmall: 1.2, park: 1.0, industrial: 0.5, logistics: 0.4, suburb: 0.7, residential: 0.9, parking: 0.5 };
// vehicle kind affinity per district: which categories favour which region
export const TYPE_AFFINITY = {
  financial:   { taxi: 2.2, rideshare: 2, bus: 1.6, sedan: 1.2, sports: 1.5, delivery: 0.8, truck: 0.3, garbage: 0.5 },
  commercial:  { delivery: 2, van: 1.8, taxi: 1.6, bus: 1.5, rideshare: 1.4, truck: 0.8, moto: 1.5 },
  residential: { compact: 1.5, suv: 1.4, sedan: 1.2, garbage: 1.6, pickup: 1.2, taxi: 0.5, bus: 0.8 },
  suburb:      { suv: 1.6, pickup: 1.6, compact: 1.3, sedan: 1, taxi: 0.2, bus: 0.4, truck: 0.5 },
  industrial:  { truck: 4, garbage: 2.5, van: 2, delivery: 2, pickup: 1.8, taxi: 0.3, sports: 0.3, compact: 0.5 },
  tech:        { sedan: 1.3, rideshare: 1.6, sports: 1.6, van: 1, bus: 1.2, truck: 0.6 },
  leisure:     { minibus: 3, taxi: 1.5, rideshare: 1.5, moto: 1.5, compact: 1.2, truck: 0.3, garbage: 0.5 },
};
// visual variants share their base type's district affinity
const VARIANT_BASE = { wagon: 'sedan', compact2: 'compact', suv2: 'suv', pickup2: 'pickup', utility: 'pickup' };
for (const t of Object.values(TYPE_AFFINITY)) for (const [v, b] of Object.entries(VARIANT_BASE)) if (t[b] != null && t[v] == null) t[v] = t[b];


// ---- time of day (env.hours, 0..24) ----
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bump = (h, c, w) => Math.exp(-(((h - c + 36) % 24 - 12) ** 2) / (2 * w * w));   // circular gaussian
// 0..1 global activity of the street at this hour (rush hours, lunch, night lull)
export function dayActivity(h) {
  return Math.min(1, 0.3 + 0.7 * smooth(5.5, 8, h) * (1 - smooth(21, 24, h)) + 0.25 * bump(h, 8, 1.3) + 0.2 * bump(h, 18, 1.6) + 0.12 * bump(h, 13, 1));
}
// extra boost of pedestrians in shopping / nightlife districts at lunch and in the evening
export function pedTimeFactor(h, district) {
  const act = dayActivity(h);
  const night = 1 - smooth(5, 7, h) * (1 - smooth(22, 24, h));          // 1 at night
  const lively = district === 'commercial' || district === 'financial' || district === 'leisure';
  let f = 0.35 + 0.65 * act * 1.0;
  if (district === 'commercial') f += 0.35 * bump(h, 13, 1.5) + 0.25 * bump(h, 20, 2);   // lunch + evening shopping / leisure
  if (district === 'financial') f += 0.4 * bump(h, 12.7, 1.1) + 0.2 * bump(h, 8.3, 1);
  if (district === 'leisure') f += 0.3 * bump(h, 16, 3);
  if (lively) f = Math.max(f, 0.55 + 0.15 * (1 - night));                 // entertainment keeps the night alive
  if (district === 'industrial') f *= 0.6 + 0.4 * bump(h, 7, 2);
  return Math.min(1.4, f);
}
export function carTimeFactor(h) {
  return Math.min(1.25, 0.32 + 0.68 * dayActivity(h) + 0.25 * bump(h, 8, 1.2) + 0.25 * bump(h, 17.8, 1.4));
}

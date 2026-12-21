// ---------------------------------------------------------------------------
// Wanted system tables. Everything tunable lives here (crime points, level
// thresholds, escape timings, unit budgets, quality multipliers).
// ---------------------------------------------------------------------------

// threat points per crime
export const CRIME = {
  damageCiv: 10, destroyCiv: 25, attackCiv: 20, killCiv: 40,
  attackCop: 35, killCop: 60, destroyPolice: 50, destroyMilitary: 70,
  attackUnit: 20, killUnit: 45, attackFacility: 45,
};

// threat needed for level 0..5
export const THRESHOLDS = [0, 20, 110, 280, 560, 950];

// consecutive crimes: another crime within `window` s multiplies the points
// (+25 % per crime in the streak, capped at x2)
export const STREAK = { window: 8, step: 0.25, max: 2 };

// sub-star threat (level 0) bleeds away on its own after `idle` s, per second
export const COOL = { idle: 6, rate: 4 };

// escape process, seconds by current level (index = level). Each star needs its own hidden period.
export const ESCAPE = {
  lost: 2.5,                                 // no unit saw the player for this long -> 'lost'
  lostHold: [0, 7, 7, 8, 9, 10],             // (L1 raised 3->7 s: cars must arrive before the search ends) 'lost' (units rush to the last known spot) before 'search'
  search: [0, 10, 14, 20, 28, 36],           // 'search' around lastKnown
  wide: [0, 8, 12, 16, 22, 28],              // 'wide' (bigger radius)
  step: [0, 6, 7, 8, 9, 10],                 // 'demob': one star drops per step
};

// detection (metres) by level; ground observers, air gets x1.6
export const SIGHT = { base: 150, perLevel: 18, air: 1.6, highAlt: 250, highSpeed: 60, highMul: 0.55, coverMul: 0.55 };

// desired active counts per level. jets only count while the player flies (core handles it).
const L = (o) => ({ policeCars: 0, swatVans: 0, armored: 0, militaryTrucks: 0, roadblocks: 0, shieldCars: 0, footCap: 0,
  policeHeli: 0, attackHeli: 0, troopHeli: 0, recon: 0, jets: 0, drones: 0, shieldHeli: 0, widow: 0, hawk: 0, hulk: 0, thor: 0, ...o });
export const BUDGET = [
  L({}),
  L({ policeCars: 2, footCap: 4 }),
  L({ policeCars: 4, roadblocks: 1, policeHeli: 1, footCap: 8 }),
  L({ policeCars: 4, swatVans: 2, armored: 1, militaryTrucks: 1, roadblocks: 2, policeHeli: 1, attackHeli: 1, troopHeli: 1, recon: 1, jets: 2, footCap: 14 }),
  L({ policeCars: 3, swatVans: 2, armored: 2, militaryTrucks: 2, roadblocks: 2, shieldCars: 2, policeHeli: 0, attackHeli: 2, troopHeli: 1, recon: 1, jets: 2, drones: 4, shieldHeli: 1, widow: 1, hawk: 1, footCap: 18 }),
  L({ policeCars: 3, swatVans: 2, armored: 2, militaryTrucks: 2, roadblocks: 2, shieldCars: 3, attackHeli: 2, troopHeli: 1, recon: 1, jets: 2, drones: 6, shieldHeli: 1, widow: 1, hawk: 1, hulk: 1, thor: 1, footCap: 22 }),
];

// quality multipliers (mirror paramilitary CAPS: min < low < medium < high)
export const QUALITY = {
  min: { n: 0.5, air: 0.5, foot: 0.45, drones: 0.34, hulk: 0, thor: 1 },
  low: { n: 0.65, air: 0.6, foot: 0.6, drones: 0.5, hulk: 1, thor: 1 },
  medium: { n: 0.85, air: 0.85, foot: 0.8, drones: 0.75, hulk: 1, thor: 1 },
  high: { n: 1, air: 1, foot: 1, drones: 1, hulk: 1, thor: 1 },
};
const KIND = { policeCars: 'n', swatVans: 'n', armored: 'n', militaryTrucks: 'n', roadblocks: 'n', shieldCars: 'n', footCap: 'foot',
  policeHeli: 'air', attackHeli: 'air', troopHeli: 'air', recon: 'air', jets: 'air', shieldHeli: 'air', drones: 'drones' };

export function scaledBudget(level, qkey, flying, out = {}) {
  const b = BUDGET[Math.max(0, Math.min(5, level | 0))], q = QUALITY[qkey] || QUALITY.medium;
  for (const k of Object.keys(b)) {
    const v = b[k], m = KIND[k];
    if (m) out[k] = v > 0 ? Math.max(1, Math.round(v * q[m])) : 0;
    else out[k] = v ? (q[k] ?? 1) ? 1 : 0 : 0;   // widow / hawk / hulk / thor: 0 / 1
  }
  if (!flying) out.jets = 0;   // fighters only chase a flying player
  return out;
}

// HUD
export const LABEL = { active: 'PURSUIT', lost: 'SEARCHING', search: 'SEARCHING', wide: 'WIDE SEARCH', demob: 'STANDING DOWN', clear: 'CLEAR' };
export const LEVEL_ALERT = { 2: ['AIR SUPPORT INBOUND', 'warn'], 3: ['MILITARY RESPONSE', 'warn'], 4: ['S.H.I.E.L.D. DEPLOYED', 'crit'], 5: ['MAXIMUM THREAT', 'crit'] };

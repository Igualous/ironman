// ---------------------------------------------------------------------------
// Offer weights for the living world. Pure data + pure functions (no three.js,
// no DOM) so the catalog board (missions.js), the spontaneous spawner and
// scripts/dev/missionmix.mjs all share the same tuning.
//
//   weight = CATEGORY_WEIGHTS[cat] x hour x region x active-events x recency x def.weight
//
// m2 (new categories): add the category to registry.js CATEGORIES (the keys
// protect/combat/investigate/intercept/skill are already declared here and
// registered there) and, if wanted, tweak the tables below. Nothing else.
// ---------------------------------------------------------------------------
export const CATEGORY_WEIGHTS = {
  contract: 0.28,
  crime: 1.0,
  pursuit: 0.35,      // chases dominated the old uniform board: keep them rare
  rescue: 0.8,
  accident: 0.5,
  challenge: 0.4,     // sky runs / drone races
  villain: 0.6,
  special: 0.5,
  protect: 1.5,
  combat: 1.5,
  investigate: 1.3,
  intercept: 1.3,
  skill: 1.2,
};

// board caps (per BOARD_SIZE listing); anything not listed falls back to DEFAULT_CAP
export const BOARD_CAPS = { pursuit: 1, challenge: 1 };
export const DEFAULT_CAP = 2;

// hour-of-day multipliers: night favours crime/combat, day favours skill/rescue
const NIGHT = { crime: 1.35, combat: 1.35, villain: 1.15, intercept: 1.1, rescue: 0.85, skill: 0.6, challenge: 0.6, protect: 1.0 };
const DAY = { skill: 1.4, rescue: 1.25, challenge: 1.2, protect: 1.1, crime: 0.9, combat: 0.85 };
const isNight = (h) => h >= 20 || h < 5.5;
export const hourMult = (cat, hour) => ((isNight(hour) ? NIGHT : DAY)[cat] ?? 1);

// district multipliers (see city/districts.js: leisure financial tower commercial tech residential industrial suburb)
export const REGION_BIAS = {
  industrial:  { combat: 1.6, accident: 1.4, investigate: 1.2, crime: 1.0, skill: 0.7 },
  financial:   { crime: 1.3, protect: 1.3, intercept: 1.2, skill: 1.1 },
  tower:       { protect: 1.2, skill: 1.3, special: 1.2 },
  tech:        { investigate: 1.4, special: 1.3, protect: 1.2 },
  commercial:  { crime: 1.25, protect: 1.2, pursuit: 1.1 },
  residential: { rescue: 1.3, accident: 1.1, crime: 0.9, combat: 0.8 },
  suburb:      { rescue: 1.1, investigate: 1.2, pursuit: 1.1 },
  leisure:     { skill: 1.4, challenge: 1.3, rescue: 1.1 },
};
export const regionMult = (cat, region) => REGION_BIAS[region]?.[cat] ?? 1;

// live conditions: weather key ('storm','rain','fog',...) and the set of live event type ids
const WEATHER_BIAS = { storm: { rescue: 1.6, accident: 1.5, skill: 0.4, challenge: 0.3, pursuit: 0.6 }, rain: { accident: 1.2, skill: 0.8 }, fog: { investigate: 1.3, skill: 0.6 } };
const EVENT_BIAS = {
  blackout: { rescue: 1.5, accident: 1.4, crime: 1.4, protect: 1.3 },
  gale: { rescue: 1.4, accident: 1.4 },
  tilt: { rescue: 1.3 },
};
export function activeMult(cat, weather, activeTypes) {
  let m = WEATHER_BIAS[weather]?.[cat] ?? 1;
  if (activeTypes) for (const t of activeTypes) m *= EVENT_BIAS[t]?.[cat] ?? 1;
  return m;
}

// ----- recency: newest-last lists of what was offered/spawned -----
// penalty = base^(sum of decay^age over matches); age 0 = the most recent entry
export function recencyMult(list, key, { base = 0.55, decay = 0.72 } = {}) {
  let s = 0;
  for (let i = list.length - 1, age = 0; i >= 0; i--, age++) if (list[i] === key) s += Math.pow(decay, age);
  return s ? Math.pow(base, s) : 1;
}
// board history: [{types:[...], cats:[...]}] newest last (N boards). A key offered in the previous
// board hurts more than one offered four boards ago.
export const BOARD_MEMORY = 4;
export function boardRecency(hist, key, field) {
  let s = 0;
  for (let i = hist.length - 1, age = 0; i >= 0; i--, age++) if (hist[i][field].includes(key)) s += Math.pow(0.6, age);
  return s;
}
export const boardTypeMult = (hist, type) => Math.pow(0.35, boardRecency(hist, type, 'types'));
export const boardCatMult = (hist, cat) => Math.pow(0.7, boardRecency(hist, cat, 'cats'));

// a little chance that the board leans into the special category
export const SPECIAL_CHANCE = 0.12;
export const rollSpecialBoost = (rng = Math.random) => (rng() < SPECIAL_CHANCE ? 4 : 1);

// weight of a category in a context: { hour, weather, active:Set, region?, special? }
export function categoryMult(cat, c = {}) {
  let w = CATEGORY_WEIGHTS[cat] ?? 1;
  if (c.hour != null) w *= hourMult(cat, c.hour);
  if (c.region) w *= regionMult(cat, c.region);
  w *= activeMult(cat, c.weather, c.active);
  if (cat === 'special' && c.special) w *= c.special;
  return w;
}

// weighted pick without replacement helper: returns index or -1
export function pickIndex(ws, rng = Math.random) {
  let total = 0; for (const w of ws) total += w > 0 ? w : 0;
  if (total <= 0) return -1;
  let r = rng() * total;
  for (let i = 0; i < ws.length; i++) { if (ws[i] > 0 && (r -= ws[i]) <= 0) return i; }
  return ws.length - 1;
}

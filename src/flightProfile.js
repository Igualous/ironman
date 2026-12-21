// ---------------------------------------------------------------------------
// Flight handling per armor. Derived from the stat sheet (so story upgrades
// that scale maxSpeed / boostSpeed / accel keep working) times a small tuning
// row. Reference (middle of the fleet) is the Mark VII: cruise 47.5 m/s,
// turbo 78 m/s, climb 14.3 m/s. More advanced armor is somewhat faster and
// more agile; the Hulkbuster and War Machine are slower and heavier.
//
//   cruise  m/s  normal flight (stats.maxSpeed x 0.5 x c)
//   turbo   m/s  TAB / Shift (stats.boostSpeed x 0.3 x b: half of the old 0.6)
//   climb   m/s  pure vertical climb (Space alone): 30% of cruise (x v)
//   accel   m/s2 thrust authority (stats.accel x a)
//   brake   x    S-brake deceleration multiplier
//   control x    directional authority (sideways steering of the velocity)
//   weight  x    1 = Mark VII; drives the barrel-roll timing / cost
// ---------------------------------------------------------------------------
export const FLY_STD = 0.5;          // cruise = maxSpeed * FLY_STD (unchanged)
export const FLY_BOOST = 0.3;        // turbo = boostSpeed * FLY_BOOST (was 0.6)
export const CLIMB_FRACTION = 0.3;   // pure vertical climb (was 1.0 of cruise)

//            cruise turbo climb accel brake control weight
const TUNE = {
  mk2:        { c: 0.85, b: 0.82, v: 1, a: 1.05, d: 0.95, k: 1.15, w: 0.8 },
  mk3:        { c: 1.0,  b: 1.0,  v: 1, a: 0.95, d: 0.95, k: 0.95, w: 0.95 },
  mk6:        { c: 0.98, b: 0.96, v: 1, a: 1.0,  d: 1.0,  k: 1.0,  w: 1.0 },
  mk7:        { c: 1.0,  b: 1.0,  v: 1, a: 1.0,  d: 1.0,  k: 1.0,  w: 1.05 },
  mk42:       { c: 1.0,  b: 1.0,  v: 1, a: 1.05, d: 1.05, k: 1.05, w: 0.95 },
  mk50:       { c: 1.0,  b: 1.0,  v: 1, a: 1.08, d: 1.1,  k: 1.1,  w: 1.0 },
  mk85:       { c: 1.0,  b: 1.0,  v: 1, a: 1.1,  d: 1.1,  k: 1.1,  w: 1.05 },
  warmachine: { c: 1.0,  b: 1.0,  v: 1, a: 0.9,  d: 0.85, k: 0.85, w: 1.35 },
  // 4.35x body: speeds raised so the giant still crosses the city (cruise ~44 m/s), but accel/brake/control stay sluggish
  hulkbuster: { c: 1.35, b: 1.2,  v: 1.4, a: 0.7, d: 0.65, k: 0.6,  w: 2.4 },
  stealth:    { c: 1.0,  b: 1.0,  v: 1, a: 1.12, d: 1.15, k: 1.2,  w: 0.7 },
};

export function flightProfile(def) {
  const st = def.stats;
  const t = TUNE[def.id] || { c: 1, b: 1, v: 1, a: 1, d: 1, k: 1, w: Math.max(0.7, st.scale || 1) };
  const cruise = st.maxSpeed * FLY_STD * t.c;
  return {
    cruise,
    turbo: st.boostSpeed * FLY_BOOST * t.b,
    climb: cruise * CLIMB_FRACTION * t.v,
    accel: st.accel * t.a,
    brake: t.d,
    control: t.k,
    weight: t.w,
  };
}

// the pre-change numbers, for the comparison table (cruise 0.5x, turbo 0.6x, climb = cruise)
export function legacyProfile(def) {
  const st = def.stats;
  return { cruise: st.maxSpeed * 0.5, turbo: st.boostSpeed * 0.6, climb: st.maxSpeed * 0.5, accel: st.accel };
}

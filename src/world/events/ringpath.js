// ---------------------------------------------------------------------------
// Ring courses (SKY RUN, RIVAL DRONE RACE, TRAINING DAY): smooth curving
// trajectories with altitude changes that keep CLEARANCE metres from buildings
// and ground, for every ring and for the straight leg to the next one.
// Pure maths + `world.solid.near` / `world.groundHeight`; no three.js.
// ---------------------------------------------------------------------------
export const MAX_RINGS = 40;          // absolute ceiling for any ring generator
export const CLEARANCE = 12;          // m between a ring / its leg and any collider
const MIN_Y = 45, MAX_Y = 400, STEP = 6;

export const clampRings = (n) => Math.max(1, Math.min(MAX_RINGS, Math.floor(n)));

// ~85% ordinary runs of 10-25 rings, ~15% extended runs of 30-40
export function sampleRingCount(rng = Math.random) {
  if (rng() < 0.15) return clampRings(30 + Math.floor(rng() * 11));
  return clampRings(10 + Math.floor(rng() * 16));
}
export const isExtended = (n) => n >= 30;

const _o = [];
// lowest y that clears the world at (x,z): ground + CLEARANCE, or the top of any collider whose
// (inflated) footprint contains the point + CLEARANCE
export function minYAt(world, x, z) {
  let m = (world.groundHeight ? world.groundHeight(x, z) : 0) + CLEARANCE;
  const solid = world.solid;
  if (!solid) return m;
  const r = CLEARANCE;
  for (const c of solid.near(x - r, z - r, x + r, z + r, _o)) {
    if (c.tag === 'ground') continue;
    if (x >= c.min.x - r && x <= c.max.x + r && z >= c.min.z - r && z <= c.max.z + r) m = Math.max(m, c.max.y + r);
  }
  return m;
}

// y that the candidate point `c` needs so that it and the leg from `a` stay clear (a is fixed)
function neededY(world, a, c) {
  let y = Math.max(c[1], minYAt(world, c[0], c[2]));
  const L = Math.hypot(c[0] - a[0], c[2] - a[2]);
  const k = Math.max(1, Math.ceil(L / STEP));
  for (let i = 1; i < k; i++) {
    const t = i / k, x = a[0] + (c[0] - a[0]) * t, z = a[2] + (c[2] - a[2]) * t;
    const need = minYAt(world, x, z);
    // line height at t = a.y*(1-t) + y*t  >= need  =>  y >= (need - a.y*(1-t)) / t
    y = Math.max(y, (need - a[1] * (1 - t)) / t);
  }
  return y;
}

// verification (also used by the test script): max clearance violation in metres (0 = clean)
export function violation(world, rings) {
  let worst = 0;
  for (let i = 0; i < rings.length; i++) {
    worst = Math.max(worst, minYAt(world, rings[i][0], rings[i][2]) - rings[i][1]);
    if (i) {
      const a = rings[i - 1], c = rings[i], L = Math.hypot(c[0] - a[0], c[2] - a[2]), k = Math.max(1, Math.ceil(L / STEP));
      for (let j = 1; j < k; j++) {
        const t = j / k;
        worst = Math.max(worst, minYAt(world, a[0] + (c[0] - a[0]) * t, a[2] + (c[2] - a[2]) * t) - (a[1] + (c[1] - a[1]) * t));
      }
    }
  }
  return Math.max(0, worst);
}

/**
 * start: [x,y,z] first ring. opts: { n, world, rng, bounds, dist:[min,max] }
 * Returns an array of [x,y,z] (length clampRings(n)).
 */
export function genRingPath(start, { n = 12, world = null, rng = Math.random, bounds = 1500, dist = [85, 135] } = {}) {
  n = clampRings(n);
  const w = world || {};
  const first = [start[0], Math.min(MAX_Y, Math.max(start[1], MIN_Y)), start[2]];
  if (w.groundHeight || w.solid) first[1] = Math.min(MAX_Y, Math.max(first[1], neededY(w, first, first)));
  const rings = [first];
  let h = rng() * Math.PI * 2, turn = 0, climb = 0, pull = 0;
  while (rings.length < n) {
    const a = rings[rings.length - 1];
    turn = turn * 0.7 + (rng() - 0.5) * 0.55;             // smooth heading rate (a gentle serpentine, never zig-zag)
    turn = Math.max(-0.5, Math.min(0.5, turn));
    climb = climb * 0.6 + (rng() - 0.5) * 38;              // altitude drifts, not jumps
    const d = dist[0] + rng() * (dist[1] - dist[0]);
    // pull the heading back towards the city centre when near the edge
    if (Math.hypot(a[0], a[2]) > bounds * 0.8) pull = Math.atan2(-a[0], -a[2]) - h, pull = Math.atan2(Math.sin(pull), Math.cos(pull)) * 0.35; else pull = 0;
    let best = null;
    for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 8, -8]) {      // try the planned bend first, then fan out
      const hh = h + turn + pull + k * 0.3;
      const c = [a[0] + Math.sin(hh) * d, 0, a[2] + Math.cos(hh) * d];
      c[0] = Math.max(-bounds, Math.min(bounds, c[0])); c[2] = Math.max(-bounds, Math.min(bounds, c[2]));
      const want = Math.min(MAX_Y, Math.max(MIN_Y, a[1] + climb));
      c[1] = want;
      if (w.groundHeight || w.solid) c[1] = neededY(w, a, c);
      const cost = (c[1] - want) + Math.abs(k) * 6 + (c[1] > MAX_Y ? 5000 : 0);          // prefer small detours and small climbs
      if (!best || cost < best.cost) best = { c, cost, hh };
      if (cost < 1) break;
    }
    h = best.hh; rings.push(best.c);
  }
  return rings;
}

export const pathLength = (rings) => rings.reduce((s, r, i) => (i ? s + Math.hypot(r[0] - rings[i - 1][0], r[1] - rings[i - 1][1], r[2] - rings[i - 1][2]) : 0), 0);
// time limit grows with the course (about 15 m/s required) plus a start allowance
export const timeLimit = (rings) => Math.round(18 + pathLength(rings) / 15);
// credits grow with the number of rings; extended runs pay a premium
export const ringCredits = (n) => Math.round((50 + 7 * clampRings(n)) * (isExtended(n) ? 1.35 : 1));

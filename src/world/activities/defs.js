// ---------------------------------------------------------------------------
// Static + geography-derived definitions of every activity. Routes follow the
// real street grid (layout.nodes), the river (CITY.riverZ0..1), the bridges
// (layout.bridges) and the districts, so nothing is a straight line of rings.
//   gate: { x, y, z, r, type: 'ring'|'pad'|'hold'|'act', act?, hold?, agl? }
//   kinds: race | precision | altitude | maneuver | landing | lowalt | test
//          | arena | tgt (target tests)  -> `group` is the UI category
// Par times: [gold, silver, bronze] seconds (lower better); arenas: score frac.
// ---------------------------------------------------------------------------
import { CITY } from '../../city/layout.js';
import { POIS } from '../../city/districts.js';

const WATER = CITY.waterY;
const RIVER_Z = (CITY.riverZ0 + CITY.riverZ1) / 2;

// nearest road grid lines
function grid(world) {
  const xs = new Set(), zs = new Set();
  for (const n of world.layout.nodes) { if (Math.abs(n.x) < 1700 && n.z > -1100 && n.z < 1950) { xs.add(Math.round(n.x)); zs.add(Math.round(n.z)); } }
  return { xs: [...xs].sort((a, b) => a - b), zs: [...zs].sort((a, b) => a - b) };
}
const nearest = (arr, v) => { let b = arr[0], bd = 1e9; for (const a of arr) { const d = Math.abs(a - v); if (d < bd) { bd = d; b = a; } } return b; };

export function buildDefs(world) {
  const G = grid(world);
  const snap = (x, z) => [nearest(G.xs, x), nearest(G.zs, z)];
  const ground = (x, z) => world.groundHeight(x, z);
  const defs = [];
  const poi = (name) => POIS.find((p) => p.name.includes(name)).at;

  // Manhattan route along real roads. pts: [x, z, altitudeAboveGround]
  function road(pts, step = 110, r = 14) {
    const out = [];
    let prev = null;
    for (const [px, pz, a] of pts) {
      const [x, z] = snap(px, pz);
      if (prev) {
        const legs = [[prev.x, prev.z, x, prev.z], [x, prev.z, x, z]];
        for (const [x0, z0, x1, z1] of legs) {
          const L = Math.hypot(x1 - x0, z1 - z0), n = Math.floor(L / step);
          for (let i = 1; i <= n; i++) { const t = i / n; out.push({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, a: prev.a + (a - prev.a) * ((out.length % 6) / 6 + 0.1), r }); }
        }
      }
      out.push({ x, z, a, r }); prev = { x, z, a };
    }
    return out.map((g) => ({ x: g.x, z: g.z, y: ground(g.x, g.z) + g.a, r: g.r, type: 'ring', agl: g.a }));
  }
  const len = (gs, s) => { let L = 0, p = s; for (const g of gs) { L += Math.hypot(g.x - p.x, g.y - p.y, g.z - p.z); p = g; } return L; };
  const add = (d) => {
    const s = d.gates[0];
    d.start = { x: s.x, y: s.y, z: s.z, r: Math.max(s.r, 12) };
    d.gates = d.gates.slice(1);
    if (!d.par) { const L = len(d.gates, d.start), v = d.speed || 105; d.par = [L / (v * 1.25), L / v, L / (v * 0.78)].map((x) => Math.round(x * 2 + 4) / 2); }
    d.len = Math.round(len(d.gates, d.start));
    d.limit ||= Math.round(d.par[2] * 1.7);
    defs.push(d);
  };
  const ringsAt = (list, r = 14, mode = 'g') => list.map(([x, z, a]) => ({ x, z, y: mode === 'a' ? a : ground(x, z) + a, r, type: 'ring', agl: mode === 'a' ? undefined : a }));

  // ------------------------------------------------------------- RACES
  add({ id: 'r_canyon', kind: 'race', group: 'race', diff: 1, name: 'DOWNTOWN CANYON', desc: 'Weave between the financial towers above the avenues.',
    gates: road([[-300, -300, 70], [300, -300, 95], [300, 300, 60], [-300, 300, 100], [0, 0, 80]], 120, 15) });
  add({ id: 'r_river', kind: 'race', group: 'race', diff: 1, name: 'RIVER SPRINT', desc: 'Follow the river west to east, weaving over the water.', speed: 125,
    gates: Array.from({ length: 16 }, (_, i) => { const x = -1300 + i * 175; const z = RIVER_Z + Math.sin(i * 0.9) * 45; return { x, z, y: WATER + 12 + (i % 3) * 7, r: 17, type: 'ring' }; }) });
  const br = [...(world.layout.bridges || [])].sort((a, b) => a.x - b.x);
  add({ id: 'r_bridges', kind: 'race', group: 'race', diff: 2, name: 'BRIDGE SLALOM', desc: 'Pass over then under every bridge, alternating.', speed: 100,
    gates: br.flatMap((b, i) => [
      { x: b.x, z: RIVER_Z - 70, y: WATER + 24 + b.deckY, r: 16, type: 'ring' },
      { x: b.x, z: RIVER_Z, y: WATER + (i % 2 ? b.deckY + 8 : 2.5), r: i % 2 ? 14 : 8, type: 'ring' },
      { x: b.x, z: RIVER_Z + 70, y: WATER + 14, r: 14, type: 'ring' },
    ]) });
  const refinery = poi('IRONWORKS');
  add({ id: 'r_iron', kind: 'race', group: 'race', diff: 2, name: 'IRONWORKS GAUNTLET', desc: 'Industrial yards, tight corners, stacks and pipe racks.', speed: 95,
    gates: road([[refinery[0] + 250, refinery[1] + 250, 30], [refinery[0] - 150, refinery[1] + 250, 45], [refinery[0] - 150, refinery[1] - 200, 22], [refinery[0] + 250, refinery[1] - 200, 55], [refinery[0] + 250, refinery[1] + 60, 25], [refinery[0] - 400, refinery[1] + 60, 38]], 95, 12) });
  add({ id: 'r_skim', kind: 'race', group: 'race', diff: 3, name: 'STREET SKIM', desc: 'Low altitude down the market streets. Do not touch anything.', speed: 85,
    gates: road([[-600, 400, 9], [-600, 700, 8], [-100, 700, 10], [-100, 450, 8], [500, 450, 9], [500, 750, 8]], 90, 10) });
  add({ id: 'r_zig', kind: 'race', group: 'race', diff: 3, name: 'SKYLINE ZIGZAG', desc: 'Violent direction changes, climbing and diving between districts.', speed: 90,
    gates: road([[620, 520, 40], [-460, 160, 130], [520, -560, 50], [-330, -930, 140], [930, -320, 45], [-720, -620, 120], [60, 800, 60]], 140, 15) });
  const tour = ['HORIZON', 'HALCYON', 'VERTEX', 'SKYLINE', 'ATLAS', 'CITYLINE', 'MERIDIAN', 'ST. ALDEN', 'IRONWORKS', 'CENTRAL RAIL', 'SKYNEEDLE', 'METRO'].map((n) => poi(n));
  add({ id: 'r_grand', kind: 'race', group: 'race', diff: 3, name: 'GRAND CITY TOUR', desc: 'Long distance: twelve landmarks across every district.', speed: 125,
    gates: [{ x: world.stark.cx + 60, z: world.stark.cz + 60, y: ground(world.stark.cx, world.stark.cz) + 80, r: 24, type: 'ring' }, ...tour.map(([x, z], i) => ({ x, z, y: ground(x, z) + 150 + (i % 4) * 40, r: 24, type: 'ring' }))] });

  // ------------------------------------------------------------- GYMKHANAS
  const sx = world.stark.cx, sz = world.stark.cz;
  add({ id: 'g_needle', kind: 'precision', group: 'gymkhana', diff: 2, name: 'NEEDLE EYE', desc: 'Very narrow gates between the plaza buildings. Slow is smooth.',
    gates: road([[sx, sz + 110, 22], [sx + 160, sz + 110, 18], [sx + 160, sz - 90, 26], [sx - 180, sz - 90, 16], [sx - 180, sz + 110, 24]], 70, 5.5), par: [34, 46, 64] });
  add({ id: 'g_water', kind: 'lowalt', group: 'gymkhana', diff: 2, name: 'WATERLINE', desc: 'Skim the river a few metres above the surface.',
    gates: Array.from({ length: 14 }, (_, i) => ({ x: -900 + i * 120, z: RIVER_Z + Math.cos(i * 0.8) * 55, y: WATER + 3.2, r: 7, type: 'ring' })), par: [26, 33, 44] });
  add({ id: 'g_ladder', kind: 'altitude', group: 'gymkhana', diff: 1, name: 'SKY LADDER', desc: 'Suspended checkpoints climb to 400 m then drop back down fast.',
    gates: [...[120, 200, 290, 380].map((a, i) => ({ x: sx + 120 * Math.cos(i * 1.6), z: sz + 120 * Math.sin(i * 1.6), y: a, r: 22, type: 'ring' })),
      ...[260, 150, 70].map((a, i) => ({ x: sx - 160 + i * 40, z: sz - 160 + i * 70, y: a, r: 20, type: 'ring' }))], par: [30, 40, 55] });
  add({ id: 'g_relay', kind: 'altitude', group: 'gymkhana', diff: 2, name: 'PLATFORM RELAY', desc: 'Hold position on timed holographic platforms.',
    gates: [{ x: sx + 80, z: sz, y: 100, r: 14, type: 'ring' }, ...[[sx + 220, sz + 80, 160], [sx - 100, sz + 260, 240], [sx - 280, sz - 40, 190], [sx + 40, sz - 260, 120]].map(([x, z, y]) => ({ x, z, y, r: 12, type: 'hold', hold: 1.4 }))], par: [24, 32, 44] });
  add({ id: 'g_stunt', kind: 'maneuver', group: 'gymkhana', diff: 2, name: 'STUNT SEQUENCE', desc: 'Perform each manoeuvre as it is called: sprint, dive, brake, hard turn, climb, spin.',
    gates: [{ x: sx, z: sz + 140, y: ground(sx, sz) + 200, r: 30, type: 'ring' }, ...['sprint', 'dive', 'brake', 'turn', 'climb', 'spin'].map((a) => ({ type: 'act', act: a, x: 0, y: 0, z: 0, r: 0 }))], par: [38, 52, 70] });
  const roofs = [poi('VERTEX'), poi('CITYLINE'), poi('GRAND METRO'), poi('ATLAS')].map(([x, z]) => [x, z]);
  add({ id: 'g_landing', kind: 'landing', group: 'gymkhana', diff: 2, name: 'ROOFTOP TOUCHDOWN', desc: 'Land softly on four marked rooftops.',
    gates: [{ x: roofs[0][0] + 40, z: roofs[0][1] + 40, y: ground(roofs[0][0], roofs[0][1]) + 120, r: 25, type: 'ring' }, ...roofs.map(([x, z]) => ({ x, z, y: 0, r: 7, type: 'pad', roof: true }))], par: [55, 75, 100] });
  add({ id: 'g_tree', kind: 'lowalt', group: 'gymkhana', diff: 3, name: 'TREELINE', desc: 'Skim the tree canopy of Riverside Commons.',
    gates: Array.from({ length: 12 }, (_, i) => { const x = -420 + i * 75, z = 1450 + Math.sin(i * 1.1) * 150; return { x, z, y: ground(x, z) + 6, r: 8, type: 'ring', agl: 6 }; }), par: [22, 28, 38] });

  // ------------------------------------------------------------- TECH TESTS
  const ring = (n, R, a0, ay, fn) => Array.from({ length: n }, (_, i) => { const t = a0 + (i / n) * Math.PI * 2; return fn(sx + Math.cos(t) * R, sz + Math.sin(t) * R, ay(i), i); });
  const spd = poi('HALCYON');
  const xr = nearest(G.xs, 700);
  add({ id: 't_speed', kind: 'test', group: 'test', diff: 2, name: 'VELOCITY TRIAL', desc: 'Straight 1.8 km avenue. Boost and hold it.',
    gates: Array.from({ length: 12 }, (_, i) => ({ x: xr, z: -850 + i * 160, y: ground(xr, -850) + 55, r: 20, type: 'ring' })), par: [15, 19, 26] });
  add({ id: 't_flight', kind: 'test', group: 'test', diff: 2, name: 'SUSTAINED FLIGHT', desc: 'Three laps around Stark Tower without touching down.',
    gates: ring(18, 170, 0, (i) => 110 + (i % 6) * 8, (x, z, y) => ({ x, z, y, r: 18, type: 'ring' })), par: [44, 54, 72] });
  add({ id: 't_hover', kind: 'test', group: 'test', diff: 1, name: 'STABILITY TRIAL', desc: 'Hold perfect stability in three markers, then settle on the tower pad.',
    gates: [{ x: sx + 70, z: sz, y: ground(sx, sz) + 70, r: 14, type: 'ring' }, { x: sx + 70, z: sz + 10, y: ground(sx, sz) + 70, r: 8, type: 'hold', hold: 3 }, { x: sx - 70, z: sz + 10, y: ground(sx, sz) + 95, r: 8, type: 'hold', hold: 3 }, { x: sx, z: sz - 80, y: ground(sx, sz) + 60, r: 8, type: 'hold', hold: 3 }], par: [14, 20, 30] });
  void spd;
  const T = (id, name, desc, n, kindOf, par, extra = {}) => defs.push({ id, kind: 'tgt', group: 'test', diff: extra.diff || 2, name, desc, start: { x: sx + 40, y: ground(sx, sz) + 30, z: sz + 90, r: 14 }, targets: n, tgt: kindOf, par, limit: par[2] + 10, ...extra });
  T('t_repulsor', 'REPULSOR CALIBRATION', 'Six floating targets around the tower. Fast and clean.', 6, { hp: 1, R: 55, alt: [20, 45], orbit: 0.25 }, [18, 26, 38], { diff: 1 });
  T('t_unibeam', 'UNIBEAM BURN TEST', 'Three armored targets. Burn through them.', 3, { hp: 4, R: 70, alt: [30, 60], orbit: 0.1 }, [14, 22, 34]);
  T('t_missile', 'MISSILE RANGE', 'Eight distant targets, long range lock.', 8, { hp: 1.5, R: 190, alt: [30, 120], orbit: 0.05 }, [28, 40, 58], { diff: 3 });

  // ------------------------------------------------------------- ARENAS
  const A = (id, name, desc, at, waves, o) => defs.push({ id, kind: 'arena', group: 'arena', diff: o.diff, name, desc, start: { x: at[0], y: ground(at[0], at[1]) + 22, z: at[1], r: 16 }, waves, hp: o.hp || 1, alt: o.alt || [18, 45], R: o.R || 55, time: o.time || 0, par: o.par });
  A('a_yard', 'STARK YARD DEFENSE', 'Three waves of hostile drones over the tower plaza.', [sx - 60, sz + 120], [4, 6, 8], { diff: 1 });
  A('a_metro', 'METRO ARENA SCRAMBLE', 'Take down 14 drones before the clock runs out.', poi('METRO'), [5, 5, 4], { diff: 2, time: 75, R: 70 });
  A('a_iron', 'IRONWORKS HEAVY ASSAULT', 'Heavily armored drones. Conserve energy, mind the combos.', [refinery[0] + 200, refinery[1] + 200], [3, 4, 5], { diff: 3, hp: 3, alt: [15, 35] });
  A('a_air', 'VERTEX AIR COMBAT', 'Aerial dogfight above the research campus.', poi('VERTEX'), [5, 7, 9], { diff: 3, alt: [110, 220], R: 90 });
  defs.push({ id: 't_endure', kind: 'arena', group: 'test', diff: 3, name: 'ENDURANCE TRIAL', desc: 'Survive 45 seconds under constant fire.', survive: 45,
    start: { x: sx + 100, y: ground(sx, sz) + 25, z: sz - 80, r: 14 }, waves: [4], hp: 1, alt: [20, 50], R: 50 });
  return defs;
}

// ---------------------------------------------------------------------------
// Collectibles: id, category, name, anchor, x, z, offset (null = ground+1.4)
// anchor: 'roof' (highest surface) | 'ground' | 'abs' (offset is the y)
// hidden: only revealed within 40 m (the rest within 130 m)
// ---------------------------------------------------------------------------
export const COLLECT_CATS = {
  armor:   { label: 'ARMOR COMPONENT', color: 0xffc857, glyph: 'A' },
  repulsor:{ label: 'REPULSOR PROTOTYPE', color: 0x6fe3ff, glyph: 'R' },
  tech:    { label: 'TECH PART', color: 0x5dffa8, glyph: 'T' },
  project: { label: 'EXPERIMENTAL PROJECT', color: 0xc79bff, glyph: 'P' },
  drone:   { label: 'SPECIAL DRONE', color: 0xff9d3c, glyph: 'D' },
  record:  { label: 'SECRET RECORD', color: 0xe8f4ff, glyph: 'S' },
  alien:   { label: 'ALIEN FRAGMENT', color: 0xff4fd0, glyph: 'X' },
  crime:   { label: 'CRIME DOSSIER', color: 0xff6a4d, glyph: 'C' },
  event:   { label: 'EVENT ARTIFACT', color: 0xffe27a, glyph: 'E' },
};
// [id, cat, name, anchor, x, z, offset, hidden, extra]
export const COLLECTIBLES = [
  // rooftops
  ['c01', 'armor', 'Servo actuator housing', 'roof', 620, 520, 1.4], ['c02', 'repulsor', 'Repulsor emitter Mk0', 'roof', -460, 160, 1.4],
  ['c03', 'tech', 'Arc-reactor coil', 'roof', 520, -560, 1.4], ['c04', 'project', 'Project BLUEWING schematics', 'roof', 1420, -380, 1.4, 1],
  ['c05', 'record', 'Encrypted dossier: Halcyon', 'roof', 1450, 720, 1.4], ['c06', 'armor', 'Gauntlet servo', 'roof', -720, -620, 1.4],
  ['c07', 'tech', 'Flux capacitor', 'roof', -860, -230, 1.4], ['c08', 'event', 'Broadcast anniversary badge', 'roof', -860, -230, 70, 1],
  ['c09', 'drone', 'Courier drone "Pip"', 'roof', 930, -320, 1.4], ['c10', 'crime', 'Ledger of the Dockside Crew', 'roof', -330, -930, 1.4, 1],
  ['c11', 'tech', 'Thermal regulator', 'roof', 1560, -900, 1.4], ['c12', 'project', 'Project SKYHOOK notes', 'roof', -560, 1450, 1.4, 1],
  // parks and riverside
  ['c13', 'tech', 'Park irrigation drone core', 'ground', 0, 1500, 1.4], ['c14', 'alien', 'Cold-glass fragment', 'ground', -300, 1650, 1.4, 1],
  ['c15', 'armor', 'Greave plating', 'ground', 420, 1580, 1.4], ['c16', 'repulsor', 'Pocket repulsor', 'ground', 300, 1750, 1.4],
  ['c17', 'record', 'Gardener\'s logbook', 'ground', -150, 1800, 1.4, 1], ['c18', 'event', 'Festival lantern token', 'ground', 560, 1350, 1.4],
  ['c19', 'tech', 'River sensor buoy', 'ground', -1000, -1245, 1.4], ['c20', 'drone', 'Survey drone "Marlow"', 'ground', 0, -1440, 1.4],
  ['c21', 'crime', 'Smuggler manifest', 'ground', 1100, -1245, 1.4, 1], ['c22', 'alien', 'Humming shard', 'ground', -1450, -1440, 1.4, 1],
  // bridges
  ['c23', 'armor', 'Helmet HUD lens', 'bridge', 0, 0, 2, 0, { bridge: 0 }], ['c24', 'tech', 'Cable tension node', 'bridge', 0, 0, 2, 1, { bridge: 1 }],
  ['c25', 'repulsor', 'Resonance coil', 'bridge', 0, 0, 2, 0, { bridge: 2 }], ['c26', 'record', 'Engineer\'s notebook', 'bridge', 0, 0, 2, 1, { bridge: 3 }],
  ['c27', 'crime', 'Cargo seal ledger', 'bridge', 0, 0, 2, 1, { bridge: 4 }], ['c28', 'project', 'Truss resonance study', 'bridge', 0, 0, 2, 1, { bridge: 5 }],
  // industrial
  ['c29', 'armor', 'Cooling manifold', 'ground', -1520, -200, 1.4], ['c30', 'tech', 'Capacitor bank', 'roof', -1520, -260, 1.4],
  ['c31', 'crime', 'Racket payroll', 'ground', -1650, -320, 1.4, 1], ['c32', 'alien', 'Slag-fused fragment', 'ground', -1400, -420, 1.4, 1],
  ['c33', 'drone', 'Welder drone "Sparks"', 'roof', -1480, -150, 1.4], ['c34', 'project', 'Project FURNACE plans', 'ground', -1580, -150, 1.4, 1],
  // hard to reach / sky
  ['c35', 'event', 'Skyline flag', 'roof', 0, 0, 3, 1, { tower: true }], ['c36', 'repulsor', 'Prototype lance', 'abs', -300, 240, 230, 1],
  ['c37', 'alien', 'Floating shard', 'abs', 800, -700, 300, 1], ['c38', 'project', 'Weather-balloon payload', 'abs', -900, 500, 260, 1],
  ['c39', 'record', 'Black-box recording', 'abs', 1300, 1000, 180, 1], ['c40', 'tech', 'Satellite relay board', 'abs', 400, 1100, 210, 1],
  // districts
  ['c41', 'armor', 'Reinforced knuckle', 'ground', 1250, -120, 1.4], ['c42', 'repulsor', 'Trigger array', 'ground', -1020, 560, 1.4],
  ['c43', 'tech', 'Fuel injector', 'ground', 1250, 1550, 1.4], ['c44', 'crime', 'Cartel chat log', 'ground', -920, 1150, 1.4, 1],
  ['c45', 'event', 'Courts champion pin', 'ground', 1350, 1250, 1.4], ['c46', 'drone', 'Stray drone "Pixel"', 'ground', -1450, 1500, 1.4],
  ['c47', 'record', 'Station master tape', 'roof', -1300, 820, 1.4, 1], ['c48', 'project', 'Project TIDE schematics', 'ground', 960, 1700, 1.4, 1],
  // reserved for secrets (hidden flag 2: only collectible from inside the secret)
  ['c49', 'record', 'Foundry decryption key', 'secret', 0, 0, 0, 2, { secret: 's_pumps' }], ['c50', 'record', 'Skunkworks access card', 'secret', 0, 0, 0, 2, { secret: 's_foundry' }],
  ['c51', 'record', 'Annex survey tape', 'secret', 0, 0, 0, 2, { secret: 's_skunk' }], ['c52', 'alien', 'Annex core fragment', 'secret', 0, 0, 0, 2, { secret: 's_annex' }],
];

// secrets: entrance position is derived; `needs` = id of the secret whose record decodes this one
export const SECRETS = [
  { id: 's_pumps', name: 'UNDERCROFT PUMP STATION', desc: 'A maintenance hatch under a bridge abutment.', at: 'bridge', bridge: 2, reward: { credits: 400, cosmetic: 'finish_gunmetal' }, hint: 'Something hums beneath the Archway Bridge.' },
  { id: 's_foundry', name: 'FOUNDRY VAULT', desc: 'A sealed bay behind the refinery stacks.', at: 'abs', x: -1585, z: -330, needs: 's_pumps', reward: { credits: 500, cosmetic: 'trail_ember' }, hint: 'Decrypted: a vault behind the refinery stacks.' },
  { id: 's_skunk', name: 'ROOFTOP SKUNKWORKS', desc: 'A lab built into a research tower crown.', at: 'roof', x: 1380, z: -340, needs: 's_foundry', reward: { credits: 600, cosmetic: 'shot_gold' }, hint: 'Decrypted: an access door on the Vertex tower crown.' },
  { id: 's_annex', name: 'SUNKEN OBSERVATION ANNEX', desc: 'A drowned research annex beside the river channel.', at: 'water', x: 640, z: RIVER_Z + 30, needs: 's_skunk', reward: { credits: 800, cosmetic: 'accent_cobalt' }, hint: 'Decrypted: a platform just above the river east of the cable bridge.' },
];
export { RIVER_Z, WATER };

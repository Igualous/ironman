import { makeRng } from '../gfx.js';
import { assignDistricts } from './districts.js';
import { generateNorth } from './north.js';
import { GEO } from './geo.js';
import { generateOutskirts } from './outskirts.js';

// ---------------------------------------------------------------------------
// City layout: pure data, no three.js. Everything else (road meshes, lane
// graph, sidewalks, building lots, light map, traffic) is derived from this.
//
//   * NS roads run along Z at fixed x; EW roads run along X at fixed z.
//   * Road types differ in width and cross-section (lanes, median, bike
//     lanes, parking lanes).
//   * The historic core (|x|,|z| <= CITY.half) is generated exactly as
//     before; the metropolitan expansion continues the same street grid
//     east, west and south (the river bounds the north) out to CITY.xHalf /
//     CITY.zSouth, roughly doubling the urban area. The old outer ring is
//     now a grand avenue stitching the core to the new districts.
//   * A river crosses the north edge; two NS avenues bridge it.
//   * An elevated expressway (viaduct) runs north-south on its own deck.
// ---------------------------------------------------------------------------

export const CITY = {
  half: 1150,              // historic core grid extent (+-)
  xHalf: 1690,             // metropolitan extent east/west
  zSouth: 1990,            // metropolitan extent south
  riverZ0: -1420,          // river band (north)
  riverZ1: -1255,
  northEdge: -1950,
  waterY: -4.5,
  plazaHalf: 56,
};

const TYPES = {
  // 5 lanes per direction, wide planted median (the "Grand Metropolitan")
  mega: { width: 44, lanes: 5, median: 6, bike: 0, parking: 0, sidewalk: 7 },
  // 4 lanes per direction + median + protected bike lanes
  grand: { width: 38, lanes: 4, median: 4, bike: 2, parking: 0, sidewalk: 6.5 },
  avenue: { width: 27, lanes: 3, median: 3, bike: 0, parking: 0, sidewalk: 5.5 },
  boulevard: { width: 22, lanes: 2, median: 0, bike: 2, parking: 2.5, sidewalk: 5 },
  street: { width: 13, lanes: 1, median: 0, bike: 0, parking: 2.6, sidewalk: 4 },
};
export const LANE_W = 3.4;

function roadSpec(type) {
  return { type, ...TYPES[type] };
}

// Generate road center positions outward from the central plaza. The core
// loop is untouched (same rng draws => same historic street grid); the
// expansion uses its own generator so the core never shifts.
function axisRoads(rng, rngX, limits) {
  const roads = [];
  const pattern = ['avenue', 'street', 'boulevard', 'street', 'street', 'avenue', 'street', 'boulevard', 'street', 'avenue', 'street', 'street', 'boulevard', 'avenue'];
  const ext = ['street', 'boulevard', 'street', 'avenue', 'street', 'street', 'grand', 'street', 'boulevard', 'street', 'avenue', 'street', 'mega', 'street'];
  for (const dir of [1, -1]) {
    let edge = CITY.plazaHalf;
    let k = 0;
    while (true) {
      const spec = roadSpec(pattern[k % pattern.length]);
      const pos = dir * (edge + spec.width / 2);
      if (Math.abs(pos) > CITY.half) break;
      roads.push({ pos, ...spec });
      const block = 78 + rng() * 52;
      edge = Math.abs(pos) + spec.width / 2 + block;
      k++;
    }
  }
  // the historic outer ring, upgraded to a grand avenue (same centre line)
  for (const s of [-1, 1]) roads.push({ pos: s * (CITY.half + 14), ...roadSpec('grand'), ring: true });
  // metropolitan expansion
  for (const dir of [1, -1]) {
    const lim = dir > 0 ? limits.pos : limits.neg;
    if (lim <= CITY.half + 60) continue;
    let edge = CITY.half + 14 + TYPES.grand.width / 2 + 82 + rngX() * 40;
    let k = 0;
    while (true) {
      let spec = roadSpec(ext[k % ext.length]);
      let pos = dir * (edge + spec.width / 2);
      if (Math.abs(pos) > lim) {
        // closing avenue bounds the last row of blocks
        spec = roadSpec('avenue');
        pos = dir * (edge + spec.width / 2);
        roads.push({ pos, ...spec, outer: true });
        break;
      }
      roads.push({ pos, ...spec, ext: true });
      const block = (spec.type === 'mega' || spec.type === 'grand' ? 96 : 80) + rngX() * 50;
      edge = Math.abs(pos) + spec.width / 2 + block;
      k++;
    }
  }
  roads.sort((a, b) => a.pos - b.pos);
  return roads;
}

export function generateLayout(seed = 1337) {
  const rng = makeRng(seed);
  const rngX = makeRng(seed * 7 + 11);
  const ns = axisRoads(rng, rngX, { neg: CITY.xHalf, pos: CITY.xHalf });   // fixed x
  const ew = axisRoads(rng, rngX, { neg: CITY.half, pos: CITY.zSouth });   // fixed z (river to the north)
  const rngZ = makeRng(seed * 3 + 5);
  ns.forEach((r, i) => { r.axis = 'ns'; r.id = `ns${i}`; r.index = i; });
  ew.forEach((r, i) => { r.axis = 'ew'; r.id = `ew${i}`; r.index = i; });

  const zMin = ew[0].pos, zMax = ew[ew.length - 1].pos;
  const xMin = ns[0].pos, xMax = ns[ns.length - 1].pos;

  // ---- intersections ----
  const nodes = [];
  const nodeAt = new Map();
  for (const a of ns) {
    for (const b of ew) {
      const n = {
        id: `n_${a.index}_${b.index}`, x: a.pos, z: b.pos, ns: a, ew: b,
        hx: a.width / 2, hz: b.width / 2,
        type: (a.type === 'street' && b.type === 'street') ? 'stop' : 'signal',
        edges: [],
      };
      nodes.push(n);
      nodeAt.set(`${a.index},${b.index}`, n);
    }
  }
  // one roundabout on an avenue x avenue crossing in the NE quadrant
  const rb = nodes
    .filter((n) => n.ns.type === 'avenue' && n.ew.type === 'avenue' && n.x > 150 && n.z < -150 && Math.abs(n.x) < 900 && Math.abs(n.z) < 900)
    .sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0];
  if (rb) { rb.type = 'roundabout'; rb.radius = 22; rb.hx = rb.hz = 26; }

  // ---- road segments between intersections (the lane graph edges) ----
  const segments = [];
  const addSeg = (road, a, b, extra = {}) => {
    const seg = {
      id: `s${segments.length}`, road, a, b, axis: road.axis,
      // start/end coordinate along the road's running axis, trimmed to the
      // intersection boxes
      ...extra,
    };
    if (road.axis === 'ns') {
      seg.x = road.pos;
      seg.s0 = a.z + a.hz; seg.s1 = b.z - b.hz;
    } else {
      seg.z = road.pos;
      seg.s0 = a.x + a.hx; seg.s1 = b.x - b.hx;
    }
    seg.length = seg.s1 - seg.s0;
    if (seg.length < 4) return null;
    segments.push(seg);
    a.edges.push(seg); b.edges.push(seg);
    return seg;
  };
  for (const r of ns) {
    for (let j = 0; j < ew.length - 1; j++) addSeg(r, nodeAt.get(`${r.index},${j}`), nodeAt.get(`${r.index},${j + 1}`));
  }
  for (const r of ew) {
    for (let i = 0; i < ns.length - 1; i++) addSeg(r, nodeAt.get(`${i},${r.index}`), nodeAt.get(`${i + 1},${r.index}`));
  }

  // ---- blocks ----
  const blocks = [];
  for (let i = 0; i < ns.length - 1; i++) {
    for (let j = 0; j < ew.length - 1; j++) {
      const x0 = ns[i].pos + ns[i].width / 2, x1 = ns[i + 1].pos - ns[i + 1].width / 2;
      const z0 = ew[j].pos + ew[j].width / 2, z1 = ew[j + 1].pos - ew[j + 1].width / 2;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const sw = Math.max(ns[i].sidewalk, ns[i + 1].sidewalk, ew[j].sidewalk, ew[j + 1].sidewalk);
      blocks.push({
        id: `b${i}_${j}`, i, j, x0, x1, z0, z1, cx, cz, sidewalk: sw,
        w: x1 - x0, d: z1 - z0, r: Math.hypot(cx, cz),
        roads: { w: ns[i], e: ns[i + 1], n: ew[j], s: ew[j + 1] },
        zone: null, district: null, lots: [],
      });
    }
  }

  // ---- districts, zoning and points of interest ----
  const plaza = blocks.find((b) => b.x0 < 0 && b.x1 > 0 && b.z0 < 0 && b.z1 > 0);
  const starkBlock = blocks.find((b) => plaza && b.i === plaza.i && b.j === plaza.j - 1);
  const pois = assignDistricts(blocks, { plaza, starkBlock, roundabout: rb, rng: rngZ });

  // ---- the edge of the grid dissolves: outermost ring = houses, next ring = low-rise ----
  {
    const keep = new Set(['poi', 'park', 'plaza', 'stark']);
    const nI = ns.length - 2, nJ = ew.length - 2;
    for (const b of blocks) {
      if (keep.has(b.zone) || b.grandPark) continue;
      const ring = Math.min(b.i, nI - b.i, nJ - b.j);
      if (ring === 0) { b.zone = 'suburb'; b.district = 'suburb'; }
      else if (ring === 1 && (b.zone === 'industrial' || b.zone === 'tech' || b.zone === 'downtown' || b.zone === 'midtown' || b.zone === 'commercial' || b.zone === 'parking')) { b.zone = 'residential'; b.district = 'residential'; }
    }
  }

  // ---- lots inside each block ----
  const lotsFor = (b, rngZ) => {
    if (b.poi) return;   // points of interest lay out their own grounds
    const inset = b.sidewalk;
    const lx0 = b.x0 + inset, lx1 = b.x1 - inset, lz0 = b.z0 + inset, lz1 = b.z1 - inset;
    const W = lx1 - lx0, D = lz1 - lz0;
    if (W < 12 || D < 12) return;
    const big = b.zone === 'downtown' || b.zone === 'stark' || b.zone === 'industrial' || b.zone === 'tech' || b.zone === 'northbank' || b.zone === 'cultural' || b.zone === 'logistics';
    const small = b.zone === 'suburb';
    const lim = big ? 95 : small ? 34 : 60;
    const splitX = small ? Math.max(2, Math.round(W / 26)) : W > lim ? (W > 140 ? 3 : 2) : 1;
    const splitZ = small ? 2 : D > lim ? (D > 140 ? 3 : 2) : 1;
    const gap = b.zone === 'residential' ? 4 : small ? 3 : 2.5;
    // uneven splits read less like a grid
    const cuts = (n, len) => {
      const w = Array.from({ length: n }, () => 0.7 + rngZ() * 0.6);
      const sum = w.reduce((s, v) => s + v, 0);
      let acc = 0;
      return w.map((v) => { const a = acc; acc += (v / sum) * len; return [a, acc]; });
    };
    for (const [ax0, ax1] of cuts(splitX, W)) {
      for (const [az0, az1] of cuts(splitZ, D)) {
        const lot = {
          x0: lx0 + ax0 + (ax0 > 0 ? gap / 2 : 0), x1: lx0 + ax1 - (ax1 < W - 0.01 ? gap / 2 : 0),
          z0: lz0 + az0 + (az0 > 0 ? gap / 2 : 0), z1: lz0 + az1 - (az1 < D - 0.01 ? gap / 2 : 0),
        };
        lot.w = lot.x1 - lot.x0; lot.d = lot.z1 - lot.z0;
        lot.cx = (lot.x0 + lot.x1) / 2; lot.cz = (lot.z0 + lot.z1) / 2;
        // which edges face a street (for storefronts, signs, entrances)
        lot.front = {
          w: Math.abs(lot.x0 - lx0) < 0.1, e: Math.abs(lot.x1 - lx1) < 0.1,
          n: Math.abs(lot.z0 - lz0) < 0.1, s: Math.abs(lot.z1 - lz1) < 0.1,
        };
        lot.block = b;
        b.lots.push(lot);
      }
    }
  };
  for (const b of blocks) lotsFor(b, rngZ);

  // ---- tunnel: a park deck over one street segment in midtown ----
  let tunnel = null;
  {
    const cands = segments.filter((s) => s.road.type === 'boulevard' && s.axis === 'ew' && s.length > 70 && s.length < 140 &&
      Math.abs(s.z) > 300 && Math.abs(s.z) < 700 && Math.min(Math.abs(s.s0), Math.abs(s.s1)) > 250 && Math.max(Math.abs(s.s0), Math.abs(s.s1)) < 750);
    const seg = cands[Math.floor(rngZ() * cands.length)];
    if (seg) {
      tunnel = { seg, x0: seg.s0 + 6, x1: seg.s1 - 6, z: seg.z, halfW: seg.road.width / 2 + seg.road.sidewalk, deckY: 8.5, deckT: 1.3 };
      seg.tunnel = tunnel;
    }
  }

  // ---- north bank: River Drive, the north grid, bridges ----
  const rngN = makeRng(seed * 13 + 3);
  const north = generateNorth({ ns, ew, nodes, nodeAt, segments, blocks, TYPES, addSeg, roadSpec, rngN });
  {
    const nb = blocks.filter((q) => q.north && !q.big && q.zone && !['river', 'canal'].includes(q.zone));
    nb.forEach((q) => lotsFor(q, rngN));
  }
  // ---- ragged fringe: patches of the outer two rings go back to countryside (irregular contour) ----
  const dropped = [];
  {
    const nI = ns.length - 2, nJ = ew.length - 2, K = north.rows;
    const rngD = makeRng(seed * 41 + 11);
    const keep = new Set(['poi', 'park', 'plaza', 'stark', 'landmark', 'reserve', 'centralpark', 'canal', 'river']);
    const hash = (i, j) => { const v = Math.sin(i * 12.9898 + j * 78.233 + seed) * 43758.5453; return v - Math.floor(v); };
    const smooth = (i, j) => 0.5 + 0.5 * Math.sin(i * 0.55 + 1.3) * Math.cos(j * 0.47 + 0.6);
    for (const b of blocks) {
      if (b.big || b.riverfront || keep.has(b.zone) || b.poi || b.grandPark || b.i < 0) continue;
      const ring = b.north ? Math.min(b.i, nI - b.i, K + b.j) : Math.min(b.i, nI - b.i, nJ - b.j);
      if (ring > 1 || ring < 0) continue;
      const q = 0.55 * smooth(b.i + (b.north ? 7 : 0), b.j) + 0.45 * hash(b.i, b.j);
      if (q < (ring === 0 ? 0.5 : 0.24)) {
        b.zone = 'river'; b.district = 'suburb'; b.area = 'Countryside'; b.lots = []; b.dropped = true;
        dropped.push(b);
      }
    }
    void rngD;
  }
  const bridges = north.bridges;
  const eastAve = ns.find((r) => r.type === 'avenue' && r.pos > 150);

  // ---- elevated expressway (viaduct), on its own deck over an avenue ----
  let viaduct = null;
  if (eastAve) {
    viaduct = {
      x: eastAve.pos, width: 21, lanes: 3, deckY: 13,
      z0: zMax + 220, z1: north.ewN[north.ewN.length - 1].pos - 40, // south ramp end -> north ramp end
      rampLen: 170,
    };
  }
  const northRoadZ = north.ewN[0].pos;
  const outskirts = generateOutskirts({ ns, ew, north, dropped }, blocks, seed);

  return {
    ns, ew, nodes, nodeAt, segments, blocks, plaza, starkBlock, roundabout: rb,
    tunnel, bridges, viaduct, northRoadZ, pois, north, outskirts,
    bounds: { xMin, xMax, zMin, zMax, zNorth: north.ewN[north.ewN.length - 1].pos },
    TYPES, LANE_W,
  };
}

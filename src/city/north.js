import { GEO, CANAL, setReserve, RIVER_PARK } from './geo.js';

// ---------------------------------------------------------------------------
// North bank: the street grid continues across the river (pure data).
//
//   River Drive (grand avenue) hugs the north bank; EW streets continue
//   north to the closing avenue. The same NS roads continue north; six of
//   them cross the river on bridges (the others stop at the ring avenue /
//   River Drive). Three rectangles of the grid are not built as streets:
//   the Greenwood Reserve (west), Meridian Park (centre) and the Arts
//   canal column.
//
//   Row index j<0 counts north: road -1 is River Drive, block (i,-1) is the
//   river corridor, block (i,-2) is the first row of city north of the drive.
// ---------------------------------------------------------------------------
export const BRIDGE_COLUMNS = [
  // ns index, kind, deck height above street level, ramp lengths (south, north)
  { i: 0, kind: 'conventional', name: 'WESTGATE BRIDGE', deckY: 9, rampS: 120, rampN: 130 },
  { i: 5, kind: 'suspension', name: 'HALCYON SUSPENSION BRIDGE', deckY: 15, rampS: 130, rampN: 135 },
  { i: 9, kind: 'arch', name: 'ARCHWAY BRIDGE', deckY: 11, rampS: 120, rampN: 130 },
  { i: 14, kind: 'cable', name: 'MERIDIAN CABLE BRIDGE', deckY: 14, rampS: 125, rampN: 130 },
  { i: 20, kind: 'conventional', name: 'EASTWAY VIADUCT BRIDGE', deckY: 6, rampS: 100, rampN: 110, viaduct: true },
  { i: 24, kind: 'truss', name: 'IRONGATE TRUSS BRIDGE', deckY: 10, rampS: 115, rampN: 125 },
];
export const FOOTBRIDGES = [
  { x: -1420, style: 'tiedArch', name: 'WILLOW FOOTBRIDGE', deckY: 7 },
  { x: -390, style: 'cableFoot', name: 'ARTS PROMENADE BRIDGE', deckY: 8 },
  { x: 360, style: 'helix', name: 'PARKSIDE FOOTBRIDGE', deckY: 7.5 },
  { x: 1090, style: 'tiedArch', name: 'MARINA FOOTBRIDGE', deckY: 6.5 },
];
const RESERVE_I = [0, 4];          // blocks i=0..3
const PARK_I = [12, 18];           // blocks i=12..17
const PARK_ROWS = 4;               // rows -2..-5
const CANAL_I = 9;
const CANAL_ROWS = 3;              // rows -2..-4

let RESERVE_X1 = -1183;
export function generateNorth(ctx) {
  const { ns, ew, nodes, nodeAt, segments, blocks, TYPES, addSeg, roadSpec, rngN } = ctx;

  // ---- east-west roads north of the river ----
  const RD = { pos: GEO.zRoadN - TYPES.grand.width / 2, ...roadSpec('grand'), riverDrive: true };
  const ewN = [RD];
  {
    let edge = RD.pos - RD.width / 2;
    const pat = ['boulevard', 'street', 'avenue', 'street', 'boulevard', 'street', 'avenue'];
    let k = 0;
    while (true) {
      let spec = roadSpec(pat[k % pat.length]);
      const block = 98 + rngN() * 26;
      let pos = edge - block - spec.width / 2;
      if (pos - spec.width / 2 < -2380 || ewN.length >= 8) {
        spec = roadSpec('avenue');
        pos = edge - block - spec.width / 2;
        ewN.push({ pos, ...spec, outer: true });
        break;
      }
      ewN.push({ pos, ...spec });
      edge = pos - spec.width / 2;
      k++;
    }
  }
  RESERVE_X1 = ns[RESERVE_I[1]].pos - ns[RESERVE_I[1]].width / 2;
  const K = ewN.length;               // roads -1 .. -K
  ewN.forEach((r, n) => { r.axis = 'ew'; r.id = `ewN${n + 1}`; r.index = -(n + 1); r.north = true; });
  const ewAt = (j) => (j >= 0 ? ew[j] : ewN[-j - 1]);

  // ---- which grid cells are not streets ----
  const parkRows = (j) => j <= -2 && j >= -(1 + PARK_ROWS);
  const bridgeCols = new Map(BRIDGE_COLUMNS.map((b) => [b.i, b]));
  const removedNode = (i, j) => {
    if (j >= 0) return false;
    if (i > RESERVE_I[0] && i < RESERVE_I[1]) return true;                       // inside the reserve
    if (j === -1) return false;                                                    // the avenue itself keeps its junctions
    if (i > PARK_I[0] && i < PARK_I[1] && j <= -1 && j >= -PARK_ROWS) {          // inside Meridian Park
      return true;
    }
    return false;
  };

  // ---- intersections ----
  for (const b of ewN) {
    for (const a of ns) {
      if (removedNode(a.index, b.index)) continue;
      const n = {
        id: `n_${a.index}_${b.index}`, x: a.pos, z: b.pos, ns: a, ew: b, hx: a.width / 2, hz: b.width / 2,
        type: (a.type === 'street' && b.type === 'street') ? 'stop' : 'signal', edges: [],
      };
      nodes.push(n);
      nodeAt.set(`${a.index},${b.index}`, n);
    }
  }

  // ---- the two River Drives hugging the water, and the riverfront block rows ----
  //   south row: ring avenue .. south River Drive;  north row: avenue -1 .. north River Drive.
  //   Bridge columns pass over both drives (grade separated), the Riverside Park stretch has no cross streets.
  const mkDrive = (pos, id) => ({ pos, ...roadSpec('grand'), axis: 'ew', id, index: id, north: true, riverDrive: true, marginal: true });
  const RS = mkDrive(GEO.zSouthLand + TYPES.grand.width / 2, 'rdS');
  const RN = mkDrive(GEO.zNorthLand - TYPES.grand.width / 2, 'rdN');
  // the riverside rows are urban all along the river now (the Riverside Park is the promenade/bank strip itself);
  // only the stretch beside the Greenwood Reserve stays wooded (no cross streets there)
  const parkS = () => false;
  const parkN = () => false;
  const hasS = (i) => !bridgeCols.has(i) && !parkS(i);
  const hasN = (i) => !bridgeCols.has(i) && !parkN(i) && !removedNode(i, -1);
  for (const [R, has] of [[RS, hasS], [RN, hasN]]) {
    for (const a of ns) {
      if (!has(a.index)) continue;
      const n = {
        id: `n_${a.index}_${R.id}`, x: a.pos, z: R.pos, ns: a, ew: R, hx: a.width / 2, hz: R.width / 2, type: 'signal', edges: [],
      };
      nodes.push(n);
      nodeAt.set(`${a.index},${R.id}`, n);
    }
  }

  // ---- bridges (NS segments between River Drive and the ring avenue) ----
  const bridges = [];
  for (const spec of BRIDGE_COLUMNS) {
    const road = ns[spec.i];
    const a = nodeAt.get(`${spec.i},-1`), b = nodeAt.get(`${spec.i},0`);
    if (!a || !b) continue;
    const br = { ...spec, x: road.pos, road, width: road.width, ped: false };
    const seg = addSeg(road, a, b, { bridge: br });
    if (!seg) continue;
    br.seg = seg;
    br.s0 = seg.s0; br.s1 = seg.s1;
    // street-level -> deck profile; s grows toward the south (ring avenue)
    const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return 0.5 - 0.5 * Math.cos(Math.PI * t); };
    br.yAt = (s) => {
      const u = (s - seg.s0) / (seg.s1 - seg.s0);
      const camber = spec.kind === 'arch' ? 1.2 : spec.kind === 'suspension' ? 1.6 : 0;
      let y = spec.deckY * Math.min(smooth((s - seg.s0) / spec.rampN), smooth((seg.s1 - s) / spec.rampS));
      y += camber * Math.sin(Math.PI * Math.max(0, Math.min(1, u))) * Math.min(1, y / spec.deckY);
      return y;
    };
    seg.bridge = br; seg.yAt = br.yAt;
    bridges.push(br);
  }

  // ---- river drive segments + the cross streets of the riverfront rows ----
  for (const [R, has] of [[RS, hasS], [RN, hasN]]) {
    let prev = null;
    for (const a of ns) {
      const n = nodeAt.get(`${a.index},${R.id}`);
      if (!n) continue;
      if (prev) addSeg(R, prev, n);
      prev = n;
      if (R === RS) addSeg(a, n, nodeAt.get(`${a.index},0`));
      else addSeg(a, nodeAt.get(`${a.index},-1`), n);
    }
  }

  // ---- other north segments ----
  const canalSkip = (i, j) => i === CANAL_I && j <= -2 && j >= -(1 + CANAL_ROWS);
  for (const r of ns) {
    for (let m = 1; m < K; m++) {                // (i,-(m+1)) .. (i,-m)
      const a = nodeAt.get(`${r.index},${-(m + 1)}`), b = nodeAt.get(`${r.index},${-m}`);
      if (a && b) addSeg(r, a, b);
    }
  }
  for (const r of ewN) {
    for (let i = 0; i < ns.length - 1; i++) {
      const a = nodeAt.get(`${i},${r.index}`);
      let b = nodeAt.get(`${i + 1},${r.index}`);
      if (!a) continue;
      if (!b && r.riverDrive) {               // River Drive runs straight past the reserve / park
        let q = i + 2;
        while (q < ns.length && !nodeAt.get(`${q},${r.index}`)) q++;
        b = nodeAt.get(`${q},${r.index}`);
      }
      if (!b) continue;
      if (canalSkip(i, r.index)) continue;
      addSeg(r, a, b);
    }
  }

  // ---- blocks ----
  const B = [];
  const mk = (i, j, extra = {}) => {
    const x0 = ns[i].pos + ns[i].width / 2, x1 = ns[i + 1].pos - ns[i + 1].width / 2;
    // block j lies between road j (north) and road j+1 (south)
    const rN = ewAt(j), rS = ewAt(j + 1);
    const z0 = rN.pos + rN.width / 2, z1 = rS.pos - rS.width / 2;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const sw = Math.max(ns[i].sidewalk, ns[i + 1].sidewalk, rN.sidewalk, rS.sidewalk);
    const b = {
      id: `b${i}_${j}`, i, j, x0, x1, z0, z1, cx, cz, sidewalk: sw, w: x1 - x0, d: z1 - z0, r: Math.hypot(cx, cz),
      roads: { w: ns[i], e: ns[i + 1], n: rN, s: rS }, zone: null, district: null, lots: [], north: true, ...extra,
    };
    B.push(b);
    return b;
  };
  // riverfront rows (south: ring avenue .. south River Drive; north: avenue -1 .. north River Drive)
  const corridor = [];
  const rowBlock = (i, rN, rS, j, extra) => {
    const x0 = ns[i].pos + ns[i].width / 2, x1 = ns[i + 1].pos - ns[i + 1].width / 2;
    const z0 = rN.pos + rN.width / 2, z1 = rS.pos - rS.width / 2;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const sw = Math.max(ns[i].sidewalk, ns[i + 1].sidewalk, rN.sidewalk, rS.sidewalk);
    const b = {
      id: `b${i}_${j}`, i, j, x0, x1, z0, z1, cx, cz, sidewalk: sw, w: x1 - x0, d: z1 - z0, r: Math.hypot(cx, cz),
      roads: { w: ns[i], e: ns[i + 1], n: rN, s: rS }, zone: null, district: null, lots: [], north: true, riverfront: true, ...extra,
    };
    B.push(b);
    return b;
  };
  for (let i = 0; i < ns.length - 1; i++) {
    const sb = rowBlock(i, RS, ew[0], -0.4, { side: 's' });
    const nb = rowBlock(i, RD, RN, -1.4, { side: 'n' });
    zoneBank(sb, rngN); zoneBank(nb, rngN);
    corridor.push(sb, nb);
  }

  // the reserve and the central park are single synthetic blocks
  const bigBlock = (id, i0, i1, jN, jS, zone, extra) => {
    const x0 = ns[i0].pos + ns[i0].width / 2, x1 = ns[i1].pos - ns[i1].width / 2;
    const rN = ewAt(jN), rS = ewAt(jS);
    const z0 = rN.pos + rN.width / 2, z1 = rS.pos - rS.width / 2;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const b = {
      id, i: i0, j: jN, x0, x1, z0, z1, cx, cz, sidewalk: 0, w: x1 - x0, d: z1 - z0, r: Math.hypot(cx, cz),
      roads: { w: ns[i0], e: ns[i1], n: rN, s: rS }, zone, district: 'leisure', lots: [], north: true, big: true, ...extra,
    };
    B.push(b);
    return b;
  };
  const reserve = bigBlock('reserve', RESERVE_I[0], RESERVE_I[1], -K, -1, 'reserve', { area: 'Greenwood Reserve', parkName: 'GREENWOOD RESERVE' });
  const central = bigBlock('central', PARK_I[0], PARK_I[1], -(1 + PARK_ROWS), -1, 'centralpark', { area: 'Meridian Park', parkName: 'MERIDIAN PARK', parkKind: 'central' });
  setReserve(reserve.x0, reserve.x1, reserve.z0, reserve.z1);
  // canal column
  const cb = ns[CANAL_I], cb1 = ns[CANAL_I + 1];
  CANAL.x = (cb.pos + cb.width / 2 + cb1.pos - cb1.width / 2) / 2;
  CANAL.w = 24;
  const canalBlocks = [];
  for (let j = -2; j >= -(1 + CANAL_ROWS); j--) canalBlocks.push(mk(CANAL_I, j, { zone: 'canal', district: 'leisure', area: 'Arts Canal' }));
  CANAL.z0 = RD.pos - RD.width / 2;
  CANAL.z1 = canalBlocks[canalBlocks.length - 1].cz;
  CANAL.basinR = Math.min(46, canalBlocks[0].w * 0.45);

  // ordinary blocks
  const nRows = K;
  for (let i = 0; i < ns.length - 1; i++) {
    for (let j = -2; j >= -nRows; j--) {
      if (i >= RESERVE_I[0] && i < RESERVE_I[1]) continue;
      if (i >= PARK_I[0] && i < PARK_I[1] && parkRows(j)) continue;
      if (i === CANAL_I && canalSkip(i, j)) continue;
      const b = mk(i, j);
      zoneNorth(b, i, j, nRows, rngN);
    }
  }
  // landmark blocks: the best-fitting block near a target
  const lm = (key, zones, iRange, target) => {
    let best = null, bd = Infinity;
    for (const b of B) {
      if (b.big || !zones.includes(b.zone) || b.i < iRange[0] || b.i > iRange[1] || b.w < 80 || b.d < 80) continue;
      const d = Math.hypot(b.cx - target[0], b.cz - target[1]);
      if (d < bd) { bd = d; best = b; }
    }
    if (best) { best.zone = 'landmark'; best.landmark = key; best.area = best.area || ''; }
    return best;
  };
  lm('supertall', ['northbank'], [18, 21], [560, -1950]);
  lm('crownTower', ['northbank'], [12, 17], [70, -2370]);
  lm('twinCrown', ['northbank'], [18, 22], [650, -2250]);
  lm('helixTower', ['tech'], [23, 27], [1300, -1950]);
  lm('grandMuseum', ['cultural'], [10, 11], [-420, -1920]);
  lm('arena', ['logistics', 'tech', 'northbank'], [25, 28], [1620, -2200]);
  blocks.push(...B);
  return { ewN, RS, RN, bridges, reserve, central, corridor, rows: nRows, ewAt, parkBlocks: [central], canalBlocks };
}

// ---------------------------------------------------------------------------
// Zoning of the north bank, east to west:
//   Hillcrest (houses)  Riverside Heights (apartments)  Arts Quarter
//   Meridian Park + Northbank Financial  Riverside / Marina  Helix Tech
//   Northport (logistics)
// ---------------------------------------------------------------------------
function zoneNorth(b, i, j, nRows, rng) {
  const f = rng();
  const row = -j - 1;          // 1 = first row north of River Drive
  const north = row >= nRows - 2;
  let d = 'residential', area = 'Riverside Heights', z;
  if (i <= 5) { d = 'suburb'; area = 'Hillcrest'; z = f < 0.1 ? 'park' : 'suburb'; }
  else if (i <= 8) { d = 'residential'; area = 'Riverside Heights'; z = f < 0.12 ? 'park' : f < 0.5 ? 'riverside' : f < 0.7 ? 'residential' : 'riverside'; if (row >= 4) { area = 'Hillcrest'; if (f < 0.6) z = 'suburb'; } }
  else if (i <= 11) {
    d = 'leisure'; area = 'Arts Quarter';
    z = row >= 6 ? 'northbank' : f < 0.1 ? 'plazaSmall' : 'cultural';
    if (row >= 6) { d = 'financial'; area = 'Northbank Financial'; }
  } else if (i >= 12 && i <= 17) { d = 'financial'; area = 'Northbank Financial'; z = f < 0.06 ? 'plazaSmall' : 'northbank'; }
  else if (i <= 20) { d = 'financial'; area = 'Northbank Financial'; z = f < 0.05 ? 'plazaSmall' : 'northbank'; if (row === 1 && f < 0.5) { z = 'cultural'; d = 'leisure'; area = 'Meridian Park'; } }
  else if (i <= 23) { d = 'residential'; area = 'Marina Heights'; z = row <= 2 ? (f < 0.2 ? 'park' : 'riverside') : f < 0.1 ? 'park' : f < 0.5 ? 'northbank' : 'riverside'; if (row >= 5) { d = 'commercial'; area = 'Northport'; z = f < 0.1 ? 'parking' : 'logistics'; } }
  else if (i <= 26) { d = 'tech'; area = 'Helix Tech Campus'; z = row >= 6 ? 'logistics' : f < 0.08 ? 'park' : 'tech'; if (row >= 6) { d = 'commercial'; area = 'Northport'; } }
  else { d = 'commercial'; area = 'Northport'; z = row <= 2 ? (f < 0.2 ? 'tech' : 'logistics') : f < 0.1 ? 'parking' : 'logistics'; }
  if (north && i <= 11 && z === 'cultural') z = 'residential';
  // the outer ring of the north grid thins out into houses
  if (row >= nRows - 1 || i >= 28) { d = 'suburb'; area = 'Northgate'; z = 'suburb'; }
  else if (row >= nRows - 2 && (z === 'logistics' || z === 'tech' || z === 'northbank')) { d = 'residential'; z = 'residential'; }
  b.district = d; b.area = area; b.zone = z;
}

// ---------------------------------------------------------------------------
// Riverfront rows: Riverside Park (green reach), arts quarter / northbank
// financial towers on the north side, apartments + commercial on the south
// side, thinning to houses toward both ends of the river.
// ---------------------------------------------------------------------------
function zoneBank(b, rng) {
  const f = rng(), x = b.cx, ax = Math.abs(x), n = b.side === 'n';
  const park = n && x < RESERVE_X1;
  if (park) { b.zone = 'river'; b.district = 'leisure'; b.area = 'Riverside Park'; return; }
  let d = 'residential', area = n ? 'North Riverfront' : 'South Riverfront', z;
  if (ax > 1250) { d = 'suburb'; area = x < 0 ? 'Willowbank' : 'Eastbank'; z = f < 0.08 ? 'park' : 'suburb'; }
  else if (n) {
    if (x < -418) { d = 'leisure'; area = 'Arts Quarter'; z = f < 0.14 ? 'plazaSmall' : 'cultural'; }
    else if (x < 760) { d = 'financial'; area = 'Northbank Financial'; z = f < 0.07 ? 'plazaSmall' : 'northbank'; }
    else { d = 'residential'; area = 'Marina Heights'; z = f < 0.1 ? 'park' : f < 0.75 ? 'riverside' : 'residential'; }
  } else if (ax < 520) { d = 'commercial'; area = 'Riverside Market'; z = f < 0.1 ? 'plazaSmall' : f < 0.5 ? 'riverside' : f < 0.8 ? 'commercial' : 'midtown'; }
  else { d = 'residential'; area = 'Riverside Heights'; z = f < 0.1 ? 'park' : f < 0.5 ? 'riverside' : f < 0.75 ? 'residential' : 'commercial'; }
  b.district = d; b.area = area; b.zone = z;
}

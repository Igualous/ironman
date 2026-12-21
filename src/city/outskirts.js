import { makeRng } from '../gfx.js';
import { riverBanks } from './geo.js';

// ---------------------------------------------------------------------------
// City outskirts: instead of a straight concrete edge the city dissolves into
// sprawl -- scattered houses along the closing avenues that thin out with
// distance, then fields, hedgerows and woods, with country roads leaving the
// grid. Pure data here (layout time); roads.js / parks.js consume the plan.
// ---------------------------------------------------------------------------
const LIM = 2480;           // keep clear of the player bound (2600)

export function generateOutskirts(layout, blocks, seed = 1337) {
  const rng = makeRng(seed * 29 + 7);
  const { ns, ew } = layout;
  const eN = layout.north.ewN;
  const Xw = ns[0].pos - ns[0].width / 2, Xe = ns[ns.length - 1].pos + ns[ns.length - 1].width / 2;
  const Zs = ew[ew.length - 1].pos + ew[ew.length - 1].width / 2;
  const Zn = eN[eN.length - 1].pos - eN[eN.length - 1].width / 2;
  const edge = { Xw, Xe, Zs, Zn };

  const bb = {};
  const wet = (x, z, m) => { riverBanks(x, bb); return z > bb.zn - m && z < bb.zs + m; };
  const inCity = (x, z) => x > Xw - 4 && x < Xe + 4 && z > Zn - 4 && z < Zs + 4;

  // ---- scattered houses (lots on synthetic blocks, built like suburb lots) ----
  const lots = [];
  const PROB = [0.8, 0.55, 0.32, 0.14];
  const addRow = (dir, along0, along1, depthMax) => {
    // dir: 'w' | 'e' | 's' | 'n' (which side of the city)
    for (let k = 0; k < PROB.length; k++) {
      let a = along0 + rng() * 30;
      while (a < along1) {
        const step = 36 + rng() * 34;
        const off = 24 + k * 58 + (rng() - 0.5) * 20;
        a += step;
        if (off + 25 > depthMax || rng() > PROB[k]) continue;
        const long = 17 + rng() * 9, short = 14 + rng() * 7;
        let cx, cz, w, d, front;
        if (dir === 'w' || dir === 'e') {
          w = long; d = short; cz = a;
          cx = dir === 'w' ? Xw - off : Xe + off;
          front = dir === 'w' ? 'e' : 'w';
        } else {
          w = short; d = long; cx = a;
          cz = dir === 's' ? Zs + off : Zn - off;
          front = dir === 's' ? 'n' : 's';
        }
        if (Math.abs(cx) > LIM || Math.abs(cz) > LIM) continue;
        if (inCity(cx, cz) || wet(cx, cz, 55)) continue;
        lots.push({
          x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, cx, cz, w, d, front: { [front]: true },
        });
      }
    }
  };
  addRow('w', Zn - 120, Zs + 260, 250);
  addRow('e', Zn - 120, Zs + 260, 250);
  addRow('s', Xw, Xe, 260);
  addRow('n', Xw, Xe, 110);

  // fringe blocks that went back to countryside: a few farmhouses and a copse each
  const dropWoods = [];
  for (const d of layout.dropped || []) {
    const n = Math.floor(rng() * 4);
    for (let k = 0; k < n; k++) {
      const long = 17 + rng() * 9, short = 14 + rng() * 7;
      const cx = d.x0 + 28 + rng() * Math.max(1, d.w - 56), cz = d.z0 + 28 + rng() * Math.max(1, d.d - 56);
      lots.push({ x0: cx - long / 2, x1: cx + long / 2, z0: cz - short / 2, z1: cz + short / 2, cx, cz, w: long, d: short, front: { [rng() < 0.5 ? 'n' : 's']: true } });
    }
    if (rng() < 0.6) dropWoods.push({ x: d.cx + (rng() - 0.5) * d.w * 0.4, z: d.cz + (rng() - 0.5) * d.d * 0.4, r: 30 + rng() * 40 });
  }

  // chunk the lots into a few synthetic blocks (the building pass iterates blocks -> lots)
  const rural = [];
  const CH = 600;
  const groups = new Map();
  for (const l of lots) {
    const k = `${Math.floor(l.cx / CH)},${Math.floor(l.cz / CH)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(l);
  }
  let gi = 0;
  for (const g of groups.values()) {
    const x0 = Math.min(...g.map((l) => l.x0)), x1 = Math.max(...g.map((l) => l.x1));
    const z0 = Math.min(...g.map((l) => l.z0)), z1 = Math.max(...g.map((l) => l.z1));
    const b = {
      id: `rural${gi}`, i: -100 - gi, j: -100, x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, sidewalk: 0, w: x1 - x0, d: z1 - z0,
      r: Math.hypot((x0 + x1) / 2, (z0 + z1) / 2), roads: {}, zone: 'suburb', district: 'suburb', area: 'Countryside', lots: g, big: true, rural: true,
    };
    for (const l of g) l.block = b;
    rural.push(b);
    gi++;
  }
  blocks.push(...rural);

  // ---- fields and woods (ground patches + tree stands) ----
  const fields = [], woods = dropWoods;
  const patch = (x, z) => {
    if (Math.abs(x) > LIM || Math.abs(z) > LIM || inCity(x, z) || wet(x, z, 70)) return;
    const dEdge = Math.max(Xw - x, x - Xe, Zn - z, z - Zs);
    if (dEdge < 90) return;
    const r = rng();
    if (r < 0.5) {
      // fields: long strips, tinted differently (crop / pasture / fallow)
      const w = 70 + rng() * 130, d = 60 + rng() * 110;
      const x0 = x - w / 2, z0 = z - d / 2;
      if (inCity(x0, z0) || inCity(x0 + w, z0 + d) || wet(x, z, 90)) return;
      const k = rng();
      const pad = 6;
      if (fields.some((q) => q.x0 < x0 + w + pad && q.x1 > x0 - pad && q.z0 < z0 + d + pad && q.z1 > z0 - pad)) return;
      if (woods.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + Math.max(w, d) * 0.6)) return;
      void k;
      fields.push({ x0, z0, x1: x0 + w, z1: z0 + d, mode: 'lawn', a: (rng() - 0.5) * 5 });
    } else {
      if (fields.some((q) => x > q.x0 - 60 && x < q.x1 + 60 && z > q.z0 - 60 && z < q.z1 + 60) || woods.some((q) => Math.hypot(q.x - x, q.z - z) < q.r + 60)) return;
      woods.push({ x, z, r: 40 + rng() * 70 + Math.min(80, (dEdge - 90) * 0.12) });
    }
  };
  const sample = (x0, z0, x1, z1, n) => { for (let i = 0; i < n; i++) patch(x0 + rng() * (x1 - x0), z0 + rng() * (z1 - z0)); };
  sample(-LIM, Zn - 700, Xw - 20, Zs + 500, 260);            // west
  sample(Xe + 20, Zn - 700, LIM, Zs + 500, 260);             // east
  sample(Xw, Zs + 20, Xe, LIM, 170);                         // south
  sample(Xw, -LIM, Xe, Zn - 20, 40);                         // north

  // ---- country roads leaving the grid ----
  const roads = [];
  const bend = (pts, sx, sz, ex, ez, hw, amp, seed) => {
    const n = Math.max(2, Math.round(Math.hypot(ex - sx, ez - sz) / 70));
    const out = [], horizontal = Math.abs(ex - sx) > Math.abs(ez - sz);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const w = Math.sin(t * Math.PI) * amp * Math.sin(t * 5 + seed);
      out.push(horizontal ? [sx + (ex - sx) * t, sz + (ez - sz) * t + w] : [sx + (ex - sx) * t + w, sz + (ez - sz) * t]);
    }
    if (horizontal ? ex < sx : ez < sz) out.reverse();
    roads.push({ pts: out, hw });
  };
  // every other NS road continues south / north; a few EW roads continue east / west
  ns.forEach((r, i) => {
    if (i % 3 !== 1 || i === 0 || i === ns.length - 1) return;
    bend(roads, r.pos, Zs - 2, r.pos, Math.min(LIM, Zs + 380 + (i % 4) * 90), 4.2, 18, i);
    if (i % 6 === 1) bend(roads, r.pos, Zn + 2, r.pos, Math.max(-LIM, Zn - 110), 4.2, 10, i + 3);
  });
  ew.forEach((r, j) => {
    if (j % 3 !== 1 || r.pos < -1100) return;
    bend(roads, Xe - 2, r.pos, Math.min(LIM, Xe + 420 + (j % 3) * 120), r.pos, 4.2, 20, j);
    bend(roads, Xw + 2, r.pos, Math.max(-LIM, Xw - 420 - (j % 3) * 120), r.pos, 4.2, 20, j + 5);
  });
  eN.forEach((r, j) => {
    if (j % 2 !== 1) return;
    bend(roads, Xe - 2, r.pos, Math.min(LIM, Xe + 360), r.pos, 4.2, 16, j + 2);
    bend(roads, Xw + 2, r.pos, Math.max(-LIM, Xw - 360), r.pos, 4.2, 16, j + 7);
  });

  return { edge, lots: lots.length, fields, woods, roads, blocks: rural };
}

// ground patches: called by roads.js with its GroundBuilder + GROUND table
export function outskirtsGround(ground, GROUND, plan) {
  for (const f of plan.fields) {
    const mode = f.mode === 'sand' ? GROUND.sand : GROUND.lawn;
    ground.rect(f.x0, f.z0, f.x1, f.z1, -0.012, mode, [f.a, f.a, 0]);
  }
  for (const w of plan.woods) {
    // forest floor under tree stands: a polygon-ish blob from a few rects
    const r = w.r;
    ground.rect(w.x - r * 0.8, w.z - r * 0.55, w.x + r * 0.8, w.z + r * 0.55, -0.011, GROUND.forest);
    ground.rect(w.x - r * 0.55, w.z - r * 0.85, w.x + r * 0.55, w.z + r * 0.85, -0.011, GROUND.forest);
  }
}

// tree stands, hedgerows along field edges, shrubs along the roads
export function plantOutskirts(veg, plan, rng, terrainY) {
  const add = (sp, x, z, s, sy) => veg.add(sp, x, 0, z, s, sy, rng() * 6.28, -1, rng);
  void terrainY;
  for (const w of plan.woods) {
    const n = Math.round(w.r * w.r / 190);
    for (let k = 0; k < n; k++) {
      const a = rng() * 6.283, d = Math.sqrt(rng()) * w.r * 0.9;
      const x = w.x + Math.cos(a) * d * 1.1, z = w.z + Math.sin(a) * d * 0.8;
      const r = rng();
      add(r < 0.35 ? 'conifer' : r < 0.55 ? 'broad' : r < 0.75 ? 'oak' : r < 0.9 ? 'poplar' : 'round', x, z, 1.1 + rng() * 0.8, 0.9 + rng() * 0.5);
      if (rng() < 0.3) add('shrub', x + 3, z + 2, 0.8 + rng() * 0.6, 1);
    }
  }
  for (const f of plan.fields) {
    // hedgerow trees along two edges, now and then
    const edges = [[f.x0, f.z0, f.x1, f.z0], [f.x0, f.z1, f.x1, f.z1]];
    for (const [ax, az, bx, bz] of edges) {
      if (rng() < 0.45) continue;
      const L = Math.hypot(bx - ax, bz - az), n = Math.floor(L / 22);
      for (let k = 0; k < n; k++) {
        if (rng() < 0.35) continue;
        const t = (k + rng() * 0.6) / n;
        add(rng() < 0.6 ? 'broad' : 'round', ax + (bx - ax) * t, az + (bz - az) * t + (rng() - 0.5) * 3, 0.9 + rng() * 0.5, 0.9 + rng() * 0.3);
      }
    }
  }
  for (const rd of plan.roads) {
    const pts = rd.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      if (rng() < 0.5) continue;
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const horizontal = Math.abs(bx - ax) > Math.abs(bz - az);
      for (const s of [-1, 1]) {
        if (rng() < 0.4) continue;
        const t = rng();
        const x = ax + (bx - ax) * t + (horizontal ? 0 : s * (8 + rng() * 5)), z = az + (bz - az) * t + (horizontal ? s * (8 + rng() * 5) : 0);
        add(rng() < 0.7 ? 'poplar' : 'broad', x, z, 0.9 + rng() * 0.4, 1);
      }
    }
  }
  // some individual trees around the sprawl houses
  for (const b of plan.blocks) {
    for (const l of b.lots) {
      const n = 1 + Math.floor(rng() * 3);
      for (let k = 0; k < n; k++) add(rng() < 0.6 ? 'broad' : 'orn', l.cx + (rng() - 0.5) * 36, l.cz + (rng() - 0.5) * 36, 0.8 + rng() * 0.5, 0.9 + rng() * 0.3);
    }
  }
}

// asphalt for the country roads (called with roads.js' QuadBuilder)
export function outskirtsRoads(roads, plan, Y = 0.0) {
  for (const rd of plan.roads) {
    const hw = rd.hw, pts = rd.pts;
    let v = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const horizontal = Math.abs(bx - ax) > Math.abs(bz - az);
      const l0 = v, l1 = v + Math.hypot(bx - ax, bz - az);
      v = l1;
      const aSeg = [1e5, 0, 0, 0], aLane = [1, 0, 0, 0];
      if (horizontal) {
        roads.quad([[ax, Y, az - hw], [bx, Y, bz - hw], [bx, Y, bz + hw], [ax, Y, az + hw]],
          { aRoad: [[-hw, l0, hw, 0], [-hw, l1, hw, 0], [hw, l1, hw, 0], [hw, l0, hw, 0]], aLane, aSeg });
      } else {
        roads.quad([[ax - hw, Y, az], [ax + hw, Y, az], [bx + hw, Y, bz], [bx - hw, Y, bz]],
          { aRoad: [[hw, l0, hw, 0], [-hw, l0, hw, 0], [-hw, l1, hw, 0], [hw, l1, hw, 0]], aLane, aSeg });
      }
    }
  }
}

import * as THREE from 'three';
import { DetailBuilder, linRGB } from './geobuf.js';
import { detailMaterial } from './facade.js';
import { GROUND } from './roads.js';
import { splitGeometry } from './chunk.js';
import { plantOutskirts } from './outskirts.js';
import { addLake, addStream, LAKES, lakeField, RESERVE, riverBanks, bankType, GEO, RIVER_PARK, reserveEdge, terrainHeight, streamDist, isWaterGeo } from './geo.js';
import { smoothPath, meshHeight } from './terrain.js';
import { makeRng } from '../gfx.js';

// ---------------------------------------------------------------------------
// The three great parks.
//
//   Meridian Park   formal central park: axial promenades aligned with the
//                   cable-stayed bridge, fountains, boating lake, moon-bridge
//                   pond, rose garden, great lawn, kiosks and a lakeside café
//   Greenwood       natural reserve: hills, clumped dense forest with a real
//                   canopy, clearings, winding gravel trails, streams with
//                   timber bridges, lake, boardwalk, lookout tower, rocks
//   Riverside Park  both banks of the river: promenade + bike path, lawns,
//                   tree groups, piers, a marina, lookouts, stairs, lamps
//
// planParks() is pure data (lakes, streams, paths) and runs before the
// terrain is meshed; buildParks() places structures and plants everything.
// ---------------------------------------------------------------------------
const C = {
  wood: linRGB(0.4, 0.28, 0.18), woodD: linRGB(0.26, 0.18, 0.12), conc: linRGB(0.55, 0.55, 0.53), steel: linRGB(0.3, 0.33, 0.37),
  stone: linRGB(0.5, 0.48, 0.44), white: linRGB(0.88, 0.88, 0.86), water: linRGB(0.16, 0.36, 0.45), lamp: linRGB(1, 0.8, 0.5),
  green: linRGB(0.1, 0.22, 0.06), red: linRGB(0.75, 0.16, 0.1), teal: linRGB(0.12, 0.45, 0.45), cream: linRGB(0.85, 0.8, 0.68),
};
const MATTE = [0, 0.05, 0.85, 0], METAL = [0, 0.8, 0.4, 0], GLOW = (k) => [k, 0, 0.5, 1];
const WARM = [1, 0.8, 0.5];

// ---------------- path index (distance queries) ----------------
class PathIndex {
  constructor() { this.cells = new Map(); this.CELL = 24; }
  add(pts, w) {
    for (let i = 0; i < pts.length - 1; i++) {
      const s = { a: pts[i], b: pts[i + 1], w };
      const x0 = Math.min(s.a[0], s.b[0]) - w, x1 = Math.max(s.a[0], s.b[0]) + w, z0 = Math.min(s.a[1], s.b[1]) - w, z1 = Math.max(s.a[1], s.b[1]) + w;
      for (let ix = Math.floor(x0 / this.CELL); ix <= Math.floor(x1 / this.CELL); ix++) {
        for (let iz = Math.floor(z0 / this.CELL); iz <= Math.floor(z1 / this.CELL); iz++) {
          const k = ix * 100003 + iz;
          if (!this.cells.has(k)) this.cells.set(k, []);
          this.cells.get(k).push(s);
        }
      }
    }
  }
  // distance from the nearest path edge (negative = on the path)
  dist(x, z) {
    const ix = Math.floor(x / this.CELL), iz = Math.floor(z / this.CELL);
    let best = 1e9;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const c = this.cells.get((ix + dx) * 100003 + iz + dz);
        if (!c) continue;
        for (const s of c) {
          const ex = s.b[0] - s.a[0], ez = s.b[1] - s.a[1], L2 = ex * ex + ez * ez || 1;
          const t = Math.max(0, Math.min(1, ((x - s.a[0]) * ex + (z - s.a[1]) * ez) / L2));
          const d = Math.hypot(x - (s.a[0] + ex * t), z - (s.a[1] + ez * t)) - s.w / 2;
          if (d < best) best = d;
        }
      }
    }
    return best;
  }
}

const lerp = (a, b, t) => a + (b - a) * t;
function offsetPath(pts, off) {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [p[0] + (-dz / L) * off, p[1] + (dx / L) * off];
  });
}
function lakeRing(L, k, n = 36) {
  const pts = [], cs = Math.cos(L.rot), sn = Math.sin(L.rot);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, r = (1 + L.wob * Math.sin(L.k * a + L.ph)) * k;
    const lx = Math.cos(a) * L.rx * r, lz = Math.sin(a) * L.rz * r;
    pts.push([L.x + lx * cs - lz * sn, L.z + lx * sn + lz * cs]);
  }
  return pts;
}

// ---------------------------------------------------------------------------
export function planParks(layout) {
  const N = layout.north, R = N.reserve, M = N.central;
  const plan = { paths: [], idx: new PathIndex(), M, R, structures: [], clearings: [], lakes: {}, plazas: [], walkLoops: [] };
  const path = (pts, w, mode, extra = [0, 0], smooth = 5) => {
    const p = smooth ? smoothPath(pts, smooth) : pts;
    plan.paths.push({ pts: p, w, mode, extra });
    if (mode !== GROUND.bike || true) plan.idx.add(p, w);
    return p;
  };
  const Mp = (u, v) => [M.x0 + u * M.w, M.z0 + v * M.d];
  const Rp = (u, v) => [R.x0 + u * R.w, R.z0 + v * R.d];

  // ================= Meridian Park =================
  const axisX = layout.bridges.find((b) => b.kind === 'cable')?.x ?? M.cx;
  plan.axisX = axisX;
  const cz = M.cz + 40;
  plan.crossZ = cz;
  plan.lakeA = addLake({ x: axisX + 300, z: cz + 85, rx: 92, rz: 54, rot: 0.15, k: 3, ph: 0.4, wob: 0.1, name: 'Boating Lake' });
  plan.lakeB = addLake({ x: axisX - 190, z: cz + 30, rx: 56, rz: 26, rot: -0.1, k: 4, ph: 1.0, wob: 0.07, name: 'Moon Lake' });
  plan.pondC = addLake({ x: axisX + 170, z: M.z1 - 96, rx: 36, rz: 22, rot: 0.5, k: 3, ph: 2, wob: 0.12, name: 'Gate Pond' });
  // promenades
  path([[axisX, M.z1 - 2], [axisX, M.z1 - 40], [axisX, cz + 40], [axisX, cz], [axisX, M.z0 + 30]], 11, GROUND.tiles, [0, 0], 0);
  path([[M.x0 + 4, cz], [axisX - 80, cz], [axisX, cz], [axisX + 100, cz], [M.x1 - 4, cz]], 9, GROUND.tiles, [0, 0], 0);
  // bike loop + footpath loop inside the perimeter
  const inset = 18;
  const loop = [[M.x0 + inset, M.z1 - inset], [M.x0 + inset + 6, M.z0 + inset], [M.cx, M.z0 + inset - 3], [M.x1 - inset, M.z0 + inset + 5], [M.x1 - inset + 4, M.z1 - inset], [M.cx, M.z1 - inset + 4]];
  const loopPath = smoothPath(loop, 10, true); loopPath.push(loopPath[0]);
  path(loopPath, 5, GROUND.gravel, [0, 0], 0);
  path(offsetPath(loopPath, 5.5), 3, GROUND.bike, [0, 0], 0);
  plan.walkLoops.push({ pts: loopPath, y: 0, w: 5 });
  // lake rings and connections
  for (const L of [plan.lakeA, plan.lakeB, plan.pondC]) { const r = lakeRing(L, 1.22); r.push(r[0]); path(r, 3.4, GROUND.gravel, [0, 0], 0); plan.walkLoops.push({ pts: r, y: 0, w: 3.4 }); }
  path([[axisX + 70, cz], [axisX + 150, cz + 30], [plan.lakeA.x - plan.lakeA.rx * 1.2, plan.lakeA.z]], 3.4, GROUND.gravel);
  path([[axisX, M.z1 - 60], [axisX + 70, M.z1 - 82], [plan.pondC.x - 45, plan.pondC.z]], 3.4, GROUND.gravel);
  path([[axisX - 80, cz], [axisX - 150, cz + 10], [plan.lakeB.x + plan.lakeB.rx * 1.2, plan.lakeB.z]], 3.4, GROUND.gravel);
  // gate plaza: round paved plaza where the cable-stayed bridge lands
  plan.plazas.push({ x: axisX, z: M.z1 - 36, r: 34, mode: GROUND.tiles });
  plan.plazas.push({ x: axisX, z: cz, r: 22, mode: GROUND.tiles });
  // rose garden
  plan.rose = { x: axisX - 140, z: M.z0 + 80, w: 78, d: 50 };
  plan.plazas.push({ x: plan.rose.x, z: plan.rose.z, r: 0, rect: plan.rose, mode: GROUND.gravel });
  // moon bridge across Moon Lake (N-S line through its centre)
  plan.moonBridge = { x: plan.lakeB.x, zA: plan.lakeB.z + plan.lakeB.rz * 1.35, zB: plan.lakeB.z - plan.lakeB.rz * 1.35, w: 4.2 };
  path([[plan.moonBridge.x, plan.moonBridge.zA + 14], [plan.moonBridge.x, plan.moonBridge.zA], [plan.moonBridge.x, plan.moonBridge.zB], [plan.moonBridge.x, plan.moonBridge.zB - 14]], 3.4, GROUND.gravel, [0, 0], 0);
  // great lawn (kept clear of trees)
  plan.lawn = { x: M.x0 + 110, z: M.z1 - 100, rx: 95, rz: 62 };

  // ================= Greenwood Reserve =================
  const lakeG = addLake({ x: Rp(0.5, 0.56)[0], z: Rp(0.5, 0.56)[1], rx: 66, rz: 44, rot: 0.3, k: 3, ph: 1.2, wob: 0.14, name: 'Greenwood Lake' });
  const pondG = addLake({ x: Rp(0.78, 0.2)[0], z: Rp(0.78, 0.2)[1], rx: 28, rz: 20, rot: -0.4, k: 2, ph: 0, wob: 0.15, name: 'Heron Pond' });
  plan.lakeG = lakeG; plan.pondG = pondG;
  addStream([Rp(0.28, 0.06), Rp(0.31, 0.18), Rp(0.37, 0.27), Rp(0.34, 0.38), Rp(0.41, 0.47), [lakeG.x - lakeG.rx * 0.9, lakeG.z - lakeG.rz * 0.5]], 4.5);
  addStream([Rp(0.9, 0.05), Rp(0.84, 0.12), [pondG.x + pondG.rx * 0.9, pondG.z - 4]], 3.6);
  addStream([[pondG.x - pondG.rx * 0.9, pondG.z + 4], Rp(0.7, 0.34), Rp(0.66, 0.44), [lakeG.x + lakeG.rx * 0.95, lakeG.z - lakeG.rz * 0.4]], 3.6);
  plan.hillTop = { x: R.x0 + R.w * 0.25, z: R.z0 + R.d * 0.3 };
  const gate = Rp(0.46, 1.0);
  const t1 = path([[gate[0], R.z1 - 2], Rp(0.45, 0.93), Rp(0.4, 0.86), Rp(0.36, 0.78), Rp(0.31, 0.7), Rp(0.25, 0.6), Rp(0.22, 0.5), Rp(0.24, 0.4), plan.hillTop ? [plan.hillTop.x + 14, plan.hillTop.z + 22] : Rp(0.25, 0.3)], 2.8, GROUND.gravel, [0, 0], 6);
  const t2 = path([Rp(0.43, 0.86), Rp(0.55, 0.83), Rp(0.66, 0.78), Rp(0.72, 0.68), Rp(0.74, 0.55), Rp(0.72, 0.42), Rp(0.66, 0.32), Rp(0.62, 0.22), Rp(0.7, 0.14)], 2.6, GROUND.gravel, [0, 0], 6);
  const t3 = path([[plan.hillTop.x + 14, plan.hillTop.z + 22], Rp(0.3, 0.2), Rp(0.4, 0.12), Rp(0.52, 0.1), Rp(0.62, 0.18)], 2.4, GROUND.gravel, [0, 0], 6);
  plan.trails = [t1, t2, t3];
  plan.walkLoops.push({ pts: t1, y: 'terrain', w: 2.8 }, { pts: t2, y: 'terrain', w: 2.6 });
  // boardwalk along the south shore of the lake (timber)
  const bw = [];
  for (let i = 0; i <= 10; i++) { const a = Math.PI * (0.12 + 0.76 * i / 10); bw.push([lakeG.x + Math.cos(a) * lakeG.rx * 1.18, lakeG.z + Math.sin(a) * lakeG.rz * 1.3]); }
  plan.boardwalk = path(bw, 2.4, GROUND.boards, [0, 0], 3);
  plan.walkLoops.push({ pts: plan.boardwalk, y: 'terrain', w: 2.4 });
  plan.clearings = [
    { x: Rp(0.62, 0.9)[0], z: Rp(0.62, 0.9)[1], r: 28 }, { x: Rp(0.14, 0.82)[0], z: Rp(0.14, 0.82)[1], r: 24 },
    { x: Rp(0.88, 0.3)[0], z: Rp(0.88, 0.3)[1], r: 30 }, { x: Rp(0.5, 0.26)[0], z: Rp(0.5, 0.26)[1], r: 22 },
  ];
  // ================= Riverside park (both banks) =================
  {
    const xs = [];
    for (let x = -1790; x <= 1790; x += 24) xs.push(x);
    const b = {};
    const south = [], southB = [], north = [], northB = [];
    xs.forEach((x) => {
      riverBanks(x, b);
      const wob = Math.sin(x * 0.011) * 2.5 + Math.sin(x * 0.027 + 1) * 1.5;
      const qs = bankType('s', x) === 'quay', qn = bankType('n', x) === 'quay';
      south.push([x, b.zs + (qs ? 13 : 22) + wob]); southB.push([x, b.zs + (qs ? 9.4 : 18.4) + wob * 0.8]);
      north.push([x, b.zn - (qn ? 13 : 22) - wob]); northB.push([x, b.zn - (qn ? 9.4 : 18.4) - wob * 0.8]);
    });
    const sp = smoothPath(south, 3), sb = smoothPath(southB, 3), np = smoothPath(north, 3), nb = smoothPath(northB, 3);
    path(sp, 3.4, GROUND.gravel, [0, 0], 0); path(sb, 2.8, GROUND.bike, [0, 0], 0);
    path(np, 3.4, GROUND.gravel, [0, 0], 0); path(nb, 2.8, GROUND.bike, [0, 0], 0);
    plan.riverPaths = { sp, sb, np, nb };
    plan.walkLoops.push({ pts: sp, y: 0, w: 3.4, river: true }, { pts: np, y: 0, w: 3.4, river: true });
  }
  return plan;
}

// ---------------------------------------------------------------------------
function terrainY(x, z) {
  return Math.max(meshHeight(x, z), -8);
}

export function buildParks(layout, scene, colliders, veg, rngSeed = 77) {
  const plan = layout.parkPlan;
  layout.parkPOIs = layout.parkPOIs || [];
  const rng = makeRng(rngSeed);
  const lights = [];
  const meshes = [];
  const mat = detailMaterial();
  const mesh = (D, name) => {
    const g = D.build();
    if (!g) return;
    for (const cg of splitGeometry(g, 360)) {
      const m = new THREE.Mesh(cg, mat);
      m.castShadow = true; m.receiveShadow = true; m.name = name;
      m.userData.cull = cg.boundingSphere;
      scene.add(m); meshes.push(m);
    }
  };
  const Dc = new DetailBuilder(), Dr = new DetailBuilder(), Dv = new DetailBuilder();
  const M = plan.M, R = plan.R;
  const benches = [];

  // ---- small helpers on a builder ----
  const lamp = (D, x, z, y = 0, h = 4.6) => {
    D.add('cyl6', x, y + h / 2, z, 0.16, h, 0.16, C.steel, METAL);
    D.add('sphere', x, y + h + 0.1, z, 0.55, 0.55, 0.55, C.lamp, GLOW(4));
    lights.push({ x, z, r: 13, c: WARM, y: y + h });
  };
  const bench = (D, x, z, rot, y = 0) => {
    D.add('box', x, y + 0.45, z, 1.8, 0.1, 0.5, C.wood, MATTE, rot);
    D.add('box', x - Math.sin(rot) * 0.22, y + 0.8, z - Math.cos(rot) * 0.22, 1.8, 0.4, 0.08, C.wood, MATTE, rot);
    for (const s of [-0.8, 0.8]) D.add('box', x + Math.cos(rot) * s, y + 0.22, z - Math.sin(rot) * s, 0.1, 0.44, 0.45, C.steel, METAL, rot);
  };
  const along = (pts, step, fn, start = 0) => {
    let acc = start, i = 0;
    for (; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let d = acc;
      while (d < L) {
        const t = d / L;
        fn(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[0] - a[0], b[1] - a[1]), i);
        d += step;
      }
      acc = d - L;
    }
  };
  const inRect = (x, z, r, m = 0) => x > r.x0 + m && x < r.x1 - m && z > r.z0 + m && z < r.z1 - m;
  const noWater = (x, z, m = 1.3) => {
    for (const L of LAKES) { if (Math.abs(x - L.x) > L.R * 1.4 || Math.abs(z - L.z) > L.R * 1.4) continue; if (lakeField(L, x, z) < m) return false; }
    return true;
  };
  const fbm = (x, z, s) => 0.5 + 0.28 * Math.sin(x * s + 1.3) * Math.cos(z * s * 0.9 + 0.7) + 0.18 * Math.sin(x * s * 2.3 + z * s * 1.7) + 0.12 * Math.cos(x * s * 4.1 - z * s * 3.3);
  const plant = (sp, x, z, s, sy, y = null) => veg.add(sp, x, y ?? terrainY(x, z), z, s, sy, rng() * 6.28, -1, rng);

  // =============================== Meridian Park ===============================
  {
    const ax = plan.axisX, cz = plan.crossZ;
    // tree-lined promenades: double rows of round / broadleaf trees every 10 m
    const rowTrees = (pts, off, step, sp, sc) => {
      along(offsetPath(pts, off), step, (x, z) => { if (noWater(x, z, 1.4) && inRect(x, z, M, 3)) plant(sp, x + (rng() - 0.5), z + (rng() - 0.5), sc * (0.9 + rng() * 0.3), 0.95 + rng() * 0.3); });
    };
    const axis = [[ax, M.z1 - 2], [ax, M.z0 + 30]];
    const cross = [[M.x0 + 4, cz], [M.x1 - 4, cz]];
    for (const off of [-8.5, 8.5]) { rowTrees(axis, off, 11, 'broad', 1.15); rowTrees(cross, off, 11, 'round', 1.1); }
    for (const off of [-13, 13]) rowTrees(axis, off, 22, 'orn', 1.0);
    // perimeter wall of green: the park fades into the city through a dense belt 14-30 m deep
    for (let side = 0; side < 4; side++) {
      const lenA = side % 2 ? M.d : M.w, step = 6.5;
      for (let t = 6; t < lenA - 6; t += step) {
        for (let layer = 0; layer < 3; layer++) {
          const dep = 4 + layer * 8 + rng() * 5;
          const x = side === 0 ? M.x0 + t : side === 1 ? M.x1 - dep : side === 2 ? M.x0 + t : M.x0 + dep;
          const z = side === 0 ? M.z0 + dep : side === 1 ? M.z0 + t : side === 2 ? M.z1 - dep : M.z0 + t;
          if (!noWater(x, z, 1.4) || plan.idx.dist(x, z) < 3.5) continue;
          if (side === 2 && Math.abs(x - ax) < 24) continue;                        // keep the gate open
          const r = rng();
          plant(layer === 0 ? (r < 0.4 ? 'poplar' : r < 0.7 ? 'conifer' : 'broad') : (r < 0.5 ? 'broad' : r < 0.8 ? 'oak' : 'round'), x, z, 1.0 + rng() * 0.5, 0.9 + rng() * 0.4);
        }
      }
    }
    // groves + scattered trees; the great lawn and the plazas stay open
    const lawn = plan.lawn;
    for (let x = M.x0 + 12; x < M.x1 - 12; x += 9) {
      for (let z = M.z0 + 12; z < M.z1 - 12; z += 9) {
        const px = x + (rng() - 0.5) * 8, pz = z + (rng() - 0.5) * 8;
        const g = fbm(px, pz, 0.021);
        const p = g > 0.62 ? 0.5 : g > 0.5 ? 0.07 : 0.012;
        if (rng() > p) continue;
        if (!noWater(px, pz, 1.5) || plan.idx.dist(px, pz) < 4) continue;
        if (((px - lawn.x) / lawn.rx) ** 2 + ((pz - lawn.z) / lawn.rz) ** 2 < 1) continue;
        if (plan.plazas.some((q) => q.r && Math.hypot(px - q.x, pz - q.z) < q.r + 4)) continue;
        if (px > plan.rose.x - plan.rose.w / 2 - 6 && px < plan.rose.x + plan.rose.w / 2 + 6 && pz > plan.rose.z - plan.rose.d / 2 - 6 && pz < plan.rose.z + plan.rose.d / 2 + 6) continue;
        const r = rng();
        plant(r < 0.3 ? 'oak' : r < 0.55 ? 'broad' : r < 0.7 ? 'round' : r < 0.8 ? 'poplar' : r < 0.9 ? 'orn' : 'willow', px, pz, 0.9 + rng() * 0.6, 0.9 + rng() * 0.35);
        if (rng() < 0.35) plant('shrub', px + (rng() - 0.5) * 6, pz + (rng() - 0.5) * 6, 0.8 + rng() * 0.6, 1);
      }
    }
    // willows and reeds around the lakes
    for (const L of [plan.lakeA, plan.lakeB, plan.pondC]) {
      for (const [x, z] of lakeRing(L, 1.34, 22)) { if (rng() < 0.55 && plan.idx.dist(x, z) > 3) plant('willow', x, z, 0.9 + rng() * 0.4, 1); }
      for (const [x, z] of lakeRing(L, 1.02, 60)) if (rng() < 0.6) plant('reed', x + (rng() - 0.5), z + (rng() - 0.5), 0.8 + rng() * 0.6, 1, -0.9);
    }
    // meadow flowers: beds along the promenades + at the fountains
    const beds = (pts, off) => along(offsetPath(pts, off), 3.2, (x, z) => { if (inRect(x, z, M, 3)) { plant('flower', x, z, 0.9 + rng() * 0.5, 1); if (rng() < 0.5) plant('shrub', x + 1, z, 0.5, 0.8); } });
    beds(axis, -6.3); beds(axis, 6.3);
    // hedges around the gate plaza and the rose garden
    const hedgeLine = (x0, z0, x1, z1, rot, h = 1.2) => { const L = Math.hypot(x1 - x0, z1 - z0); veg.add('hedge', (x0 + x1) / 2, terrainY(x0, z0), (z0 + z1) / 2, 1, 1, rot, -1, rng); void L; };
    void hedgeLine;
    const rg = plan.rose;
    for (const [x, z, w, d] of [[rg.x, rg.z - rg.d / 2, rg.w, 1.6], [rg.x, rg.z + rg.d / 2, rg.w, 1.6], [rg.x - rg.w / 2, rg.z, 1.6, rg.d], [rg.x + rg.w / 2, rg.z, 1.6, rg.d]]) {
      for (let k = 0; k < Math.max(w, d) / 2.6; k++) {
        const hx = w > d ? x - w / 2 + k * 2.6 + 1.3 : x, hz = w > d ? z : z - d / 2 + k * 2.6 + 1.3;
        veg.add('hedge', hx, terrainY(hx, hz), hz, 1.7, 1, w > d ? 0 : Math.PI / 2, -1, rng);
      }
    }
    // rose garden parterre: concentric flower beds + central gazebo
    for (let i = 0; i < 160; i++) {
      const x = rg.x + (rng() - 0.5) * (rg.w - 8), z = rg.z + (rng() - 0.5) * (rg.d - 8);
      if (Math.hypot(x - rg.x, z - rg.z) < 6) continue;
      if (Math.abs(x - rg.x) < 1.6 || Math.abs(z - rg.z) < 1.6) continue;
      plant('flower', x, z, 0.8 + rng() * 0.5, 1);
    }
    Dc.add('cyl12', rg.x, 0.1, rg.z, 12, 0.2, 12, C.stone, MATTE);
    for (let k = 0; k < 8; k++) { const a = k / 8 * 6.28; Dc.add('cyl6', rg.x + Math.cos(a) * 4.6, 1.6, rg.z + Math.sin(a) * 4.6, 0.22, 3.2, 0.22, C.white, MATTE); }
    Dc.add('cone12', rg.x, 3.9, rg.z, 11, 1.8, 11, C.teal, METAL);
    // fountains (two big, one small) -- basin, tiers, jets
    const fountain = (x, z, R0, tall) => {
      Dc.add('cyl20', x, 0.45, z, R0 * 2, 0.9, R0 * 2, C.stone, MATTE);
      Dc.add('cyl20', x, 0.92, z, R0 * 2 - 1.2, 0.08, R0 * 2 - 1.2, C.water, [0.4, 0.7, 0.05, 0]);
      Dc.add('cyl12', x, 1.8, z, R0 * 0.5, 1.8, R0 * 0.5, C.stone, MATTE);
      Dc.add('cyl20', x, 2.6, z, R0 * 1.0, 0.3, R0 * 1.0, C.stone, MATTE);
      Dc.add('cone12', x, 2.9 + tall / 2, z, 0.9, tall, 0.9, linRGB(0.8, 0.92, 1), [1.2, 0, 0.2, 0]);
      for (let k = 0; k < 10; k++) {
        const a = k / 10 * 6.28;
        Dc.beam([x + Math.cos(a) * R0 * 0.35, 2.7, z + Math.sin(a) * R0 * 0.35], [x + Math.cos(a) * R0 * 0.8, 1.0, z + Math.sin(a) * R0 * 0.8], 0.18, linRGB(0.8, 0.92, 1), [1.0, 0, 0.2, 0], 'cyl6');
      }
      for (let k = 0; k < 6; k++) { const a = k / 6 * 6.28; Dc.add('sphere', x + Math.cos(a) * (R0 + 0.5), 1.1, z + Math.sin(a) * (R0 + 0.5), 0.45, 0.45, 0.45, linRGB(0.5, 0.9, 1), GLOW(3)); }
      lights.push({ x, z, r: R0 * 2 + 14, c: [0.55, 0.85, 1], y: 2 });
      colliders.addBox(x, 0, z, R0 * 1.9, 0.9, R0 * 1.9, 'building');
    };
    fountain(ax, cz, 13, 10);
    fountain(ax, M.z1 - 36, 9, 7);
    fountain(plan.pondC.x - 0, plan.pondC.z - plan.pondC.rz * 1.35 - 9, 5, 5);
    // paved plazas ring + benches around both big fountains
    for (const [x, z] of [[ax, cz], [ax, M.z1 - 36]]) {
      for (let k = 0; k < 8; k++) { const a = k / 8 * 6.28 + 0.2; bench(Dc, x + Math.cos(a) * 24, z + Math.sin(a) * 24, -a + Math.PI / 2); }
    }
    // lamps + benches along every promenade
    for (const p of plan.paths) {
      if (!inRect(p.pts[0][0], p.pts[0][1], { x0: M.x0 - 2, x1: M.x1 + 2, z0: M.z0 - 2, z1: M.z1 + 2 })) continue;
      if (p.mode === GROUND.bike) continue;
      along(p.pts, p.w > 8 ? 26 : 30, (x, z, yaw) => {
        const nx = Math.cos(yaw), nz = -Math.sin(yaw), o = p.w / 2 + 0.9;
        if (noWater(x + nx * o, z + nz * o, 1.1)) lamp(Dc, x + nx * o, z + nz * o, terrainY(x, z));
      });
      along(p.pts, 52, (x, z, yaw) => {
        const nx = Math.cos(yaw), nz = -Math.sin(yaw), o = p.w / 2 + 1.7;
        if (noWater(x + nx * o, z + nz * o, 1.1) && rng() < 0.7) { bench(Dc, x + nx * o, z + nz * o, yaw + Math.PI / 2 + (rng() < 0.5 ? 0 : Math.PI), terrainY(x, z)); benches.push({ x, z }); }
      }, 14);
    }
    // kiosks + cafés
    const kiosk = (x, z, w, d, name, col, yaw = 0) => {
      Dc.add('box', x, 1.6, z, w, 3.2, d, C.cream, MATTE, yaw);
      Dc.add('box', x, 3.4, z, w + 1.6, 0.35, d + 1.6, col, MATTE, yaw);
      Dc.add('box', x, 0.8, z + d / 2 + 0.05, w * 0.7, 1.6, 0.08, linRGB(0.3, 0.55, 0.65), [0.8, 0.5, 0.1, 1], yaw);
      Dc.add('box', x, 2.9, z + d / 2 + 0.7, w, 0.1, 1.5, col, MATTE, yaw);      // awning
      for (let k = -1; k <= 1; k += 2) Dc.add('cyl6', x + k * w * 0.46, 1.4, z + d / 2 + 1.3, 0.12, 2.8, 0.12, C.steel, METAL);
      for (let k = 0; k < 3; k++) { Dc.add('cyl12', x - w / 2 + 2 + k * 2.6, 0.75, z + d / 2 + 3.2, 1.1, 0.06, 1.1, C.white, MATTE); Dc.add('cyl6', x - w / 2 + 2 + k * 2.6, 0.38, z + d / 2 + 3.2, 0.1, 0.76, 0.1, C.steel, METAL); }
      colliders.addBox(x, 0, z, w, 3.6, d, 'building');
      lights.push({ x, z: z + d / 2 + 2, r: 12, c: [1, 0.85, 0.6], y: 2 });
      layout.parkPOIs.push({ key: 'cafe', name, x, z });
    };
    layout.parkPOIs = layout.parkPOIs || [];
    kiosk(ax - 34, cz - 24, 8, 6, 'PARK KIOSK', C.red);
    kiosk(ax + 36, cz + 22, 8, 6, 'GARDEN CAFE', C.teal);
    kiosk(ax + 24, M.z1 - 64, 7, 5, 'ICE CREAM', linRGB(0.9, 0.5, 0.6));
    {   // lakeside pavilion café with a terrace over the water
      const L = plan.lakeA, x = L.x - L.rx * 1.18, z = L.z + 4;
      Dc.add('box', x, 2.2, z, 14, 4.4, 10, C.cream, MATTE);
      Dc.add('box', x, 4.7, z, 17, 0.5, 13, C.teal, MATTE);
      Dc.add('box', x + 10, 0.35, z, 8, 0.2, 12, C.wood, MATTE);
      Dc.add('box', x + 2, 1.9, z + 5.05, 9, 2.8, 0.1, linRGB(0.3, 0.55, 0.65), [0.8, 0.5, 0.1, 1]);
      for (let k = 0; k < 4; k++) Dc.add('cyl12', x + 9 + (k % 2) * 3, 0.9, z - 3 + Math.floor(k / 2) * 6, 1.2, 0.07, 1.2, C.white, MATTE);
      colliders.addBox(x, 0, z, 14, 5, 10, 'building');
      lights.push({ x: x + 8, z, r: 18, c: [1, 0.85, 0.6], y: 2 });
      layout.parkPOIs.push({ key: 'cafe', name: 'LAKESIDE CAFE', x, z });
    }
    // moon bridge over Moon Lake: stone arch, steps, lamps
    {
      const B = plan.moonBridge, n = 14;
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n, z0 = B.zA + (B.zB - B.zA) * t0, z1 = B.zA + (B.zB - B.zA) * t1;
        const y0 = Math.sin(Math.PI * t0) * 3.2 + 0.05, y1 = Math.sin(Math.PI * t1) * 3.2 + 0.05;
        const zc = (z0 + z1) / 2, ym = (y0 + y1) / 2, len = Math.hypot(z1 - z0, y1 - y0), rotx = -Math.atan((y1 - y0) / (z1 - z0));
        Dc.add('box', B.x, ym - 0.3, zc, B.w, 0.6, len, C.stone, MATTE, 0, rotx);
        for (const s of [-1, 1]) Dc.add('box', B.x + s * (B.w / 2 - 0.1), ym + 0.5, zc, 0.2, 0.9, len, C.stone, MATTE, 0, rotx);
        colliders.addBox(B.x, Math.min(y0, y1) - 0.6, zc, B.w, Math.abs(y1 - y0) + 0.7, Math.abs(z1 - z0), 'deck');
      }
      for (const s of [-1, 1]) for (const zz of [B.zA, B.zB]) lamp(Dc, B.x + s * 2.6, zz, 0, 3.2);
      // supports in the water
      Dc.add('box', B.x, -0.7, (B.zA + B.zB) / 2, B.w, 2.4, 3, C.stone, MATTE);
    }
    // basketball court + playground
    {
      const x = ax + 190, z = M.z0 + 120;
      Dc.add('box', x, 0.06, z, 28, 0.1, 15, linRGB(0.22, 0.4, 0.55), MATTE);
      Dc.add('box', x, 0.12, z, 0.15, 0.04, 15, linRGB(0.9, 0.9, 0.9), MATTE);
      for (const s of [-1, 1]) { Dc.add('cyl6', x + s * 13, 1.8, z, 0.14, 3.6, 0.14, C.steel, METAL); Dc.add('box', x + s * 12.7, 3.5, z, 0.08, 1.1, 1.8, C.white, MATTE); }
      lights.push({ x, z, r: 22, c: [1, 0.95, 0.85], y: 6 });
      for (let k = 0; k < 4; k++) { Dc.add('cyl6', x + 22 + k * 3, 1.2, z - 4, 0.12, 2.4, 0.12, C.red, METAL); Dc.add('box', x + 22 + k * 3, 2.4, z - 4, 2.4, 0.12, 0.4, C.red, METAL); }
    }
  }

  // =============================== Greenwood Reserve ===============================
  {
    const trailDist = (x, z) => plan.idx.dist(x, z);
    const clearDist = (x, z) => { let d = 1e9; for (const c of plan.clearings) d = Math.min(d, Math.hypot(x - c.x, z - c.z) - c.r); return d; };
    const inReserve = (x, z) => inRect(x, z, R, 8);
    let nTrees = 0;
    // dense, clumped forest: density noise + hill/valley species mix
    for (let x = R.x0 + 8; x < R.x1 - 8; x += 6.2) {
      for (let z = R.z0 + 8; z < R.z1 - 8; z += 6.2) {
        const px = x + (rng() - 0.5) * 6, pz = z + (rng() - 0.5) * 6;
        const n = fbm(px, pz, 0.014), n2 = fbm(px + 90, pz - 40, 0.045);
        let rho = 0.2 + 0.78 * Math.max(0, Math.min(1, (n - 0.32) * 3.2));
        if (n2 < 0.3) rho *= 0.25;                                        // small glades
        rho *= 0.12 + 0.88 * reserveEdge(px, pz);                         // ragged, thinning edge
        if (rng() > rho) {
          const ed = reserveEdge(px, pz);
          if (ed < 0.6 && rng() < 0.5 && noWater(px, pz, 1.2) && trailDist(px, pz) > 3) plant('shrub', px, pz, 0.6 + rng() * 0.8, 0.8 + rng() * 0.5);
          continue;
        }
        if (!noWater(px, pz, 1.2) || trailDist(px, pz) < 3.2 || clearDist(px, pz) < 0) continue;
        const sd = streamDist(px, pz);
        if (sd < 2.6) continue;
        const h = terrainY(px, pz);
        const r = rng();
        let sp;
        if (h > 6) sp = r < 0.6 ? 'conifer' : r < 0.85 ? 'oak' : 'poplar';
        else if (sd < 14) sp = r < 0.35 ? 'willow' : r < 0.7 ? 'broad' : 'oak';
        else sp = r < 0.34 ? 'oak' : r < 0.6 ? 'broad' : r < 0.82 ? 'conifer' : r < 0.93 ? 'poplar' : 'orn';
        const big = sp === 'oak' ? 1.3 + rng() * 0.8 : sp === 'conifer' ? 1.1 + rng() * 0.8 : 1.0 + rng() * 0.7;
        plant(sp, px, pz, big, 0.9 + rng() * 0.4, h);
        nTrees++;
        // understory: shrubs, ferns (grass tufts), fallen rocks
        if (rng() < 0.55) plant('shrub', px + (rng() - 0.5) * 7, pz + (rng() - 0.5) * 7, 0.7 + rng() * 0.9, 0.8 + rng() * 0.6);
        if (rng() < 0.7) plant('grass', px + (rng() - 0.5) * 6, pz + (rng() - 0.5) * 6, 0.9 + rng() * 0.8, 1);
        if (rng() < 0.05) plant('rock', px + (rng() - 0.5) * 6, pz + (rng() - 0.5) * 6, 0.6 + rng() * 1.2, 0.7 + rng() * 0.6);
      }
    }
    // clearings: meadow grass + flowers + picnic benches
    for (const c of plan.clearings) {
      for (let i = 0; i < 70; i++) {
        const a = rng() * 6.28, d = Math.sqrt(rng()) * (c.r - 2);
        const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        plant(rng() < 0.55 ? 'flower' : 'grass', x, z, 1 + rng() * 0.6, 1);
      }
      for (let k = 0; k < 3; k++) {
        const a = k * 2.1 + rng(), x = c.x + Math.cos(a) * c.r * 0.35, z = c.z + Math.sin(a) * c.r * 0.35, y = terrainY(x, z);
        Dr.add('box', x, y + 0.75, z, 2.0, 0.08, 0.8, C.wood, MATTE, a);
        Dr.add('box', x, y + 0.45, z + 0.9, 2.0, 0.08, 0.4, C.wood, MATTE, a);
        Dr.add('box', x, y + 0.45, z - 0.9, 2.0, 0.08, 0.4, C.wood, MATTE, a);
        Dr.add('box', x, y + 0.38, z, 0.2, 0.76, 0.6, C.woodD, MATTE, a);
      }
      lights.push({ x: c.x, z: c.z, r: 18, c: [0.7, 0.9, 0.7], y: 2 });
    }
    // lakeside reeds + rocks
    for (const L of [plan.lakeG, plan.pondG]) {
      for (const [x, z] of lakeRing(L, 1.03, 70)) if (rng() < 0.7) plant('reed', x + (rng() - 0.5) * 1.5, z + (rng() - 0.5) * 1.5, 0.8 + rng() * 0.7, 1, L.level - 0.1);
      for (const [x, z] of lakeRing(L, 1.12, 34)) if (rng() < 0.6) plant('rock', x, z, 0.5 + rng() * 1.1, 0.6 + rng() * 0.6);
    }
    const bridges = [];
    // find trail/stream crossings numerically
    for (const trail of plan.trails) {
      let last = -50;
      for (let i = 0; i < trail.length - 1; i++) {
        const a = trail[i], b = trail[i + 1];
        for (let t = 0; t < 1; t += 0.25) {
          const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
          if (streamDist(x, z) < 1.6 && i - last > 3) {
            last = i;
            bridges.push({ x, z, yaw: Math.atan2(b[0] - a[0], b[1] - a[1]) });
          }
        }
      }
    }
    for (const B of bridges) {
      const y = terrainY(B.x, B.z) + 0.55, L = 11;
      const sx = Math.sin(B.yaw), cx = Math.cos(B.yaw);
      Dr.add('box', B.x, y - 0.12, B.z, 2.6, 0.25, L, C.wood, MATTE, B.yaw);
      for (let k = -1; k <= 1; k += 2) {
        Dr.add('box', B.x + cx * 1.3 * k, y + 0.55, B.z - sx * 1.3 * k, 0.1, 0.1, L, C.woodD, MATTE, B.yaw);
        Dr.add('box', B.x + cx * 1.3 * k, y + 0.2, B.z - sx * 1.3 * k, 0.08, 0.08, L, C.woodD, MATTE, B.yaw);
        for (let p = -2; p <= 2; p++) Dr.add('box', B.x + cx * 1.3 * k + sx * p * 2.4, y + 0.3, B.z - sx * 1.3 * k + cx * p * 2.4, 0.14, 0.9, 0.14, C.woodD, MATTE);
      }
      colliders.addBox(B.x, y - 0.6, B.z, Math.abs(cx) * 2.6 + Math.abs(sx) * L, 0.7, Math.abs(sx) * 2.6 + Math.abs(cx) * L, 'deck');
    }
    plan.timberBridges = bridges;
    // lookout tower on the highest hill
    {
      const x = plan.hillTop.x, z = plan.hillTop.z, y0 = terrainY(x, z), H = 22;
      for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        Dr.beam([x + sx * 4.2, y0 - 1, z + sz * 4.2], [x + sx * 2.8, y0 + H, z + sz * 2.8], 0.5, C.woodD, MATTE);
      }
      for (let lvl = 4; lvl <= H; lvl += 6) { for (const s of [-1, 1]) { Dr.beam([x - 3.5 * s, y0 + lvl, z + 3.5], [x + 3.5 * s, y0 + lvl + 3, z - 3.5 * s], 0.18, C.wood, MATTE); } }
      Dr.add('box', x, y0 + H, z, 8.4, 0.4, 8.4, C.wood, MATTE);
      for (const [sx, sz, w, d] of [[0, 4.1, 8.4, 0.12], [0, -4.1, 8.4, 0.12], [4.1, 0, 0.12, 8.4], [-4.1, 0, 0.12, 8.4]]) Dr.add('box', x + sx, y0 + H + 0.6, z + sz, w, 1.0, d, C.woodD, MATTE);
      Dr.add('cone4', x, y0 + H + 4.2, z, 9.4, 2.6, 9.4, C.woodD, MATTE);
      for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) Dr.add('cyl6', x + sx * 4, y0 + H + 2.0, z + sz * 4, 0.2, 3.4, 0.2, C.woodD, MATTE);
      // stair flights
      for (let s = 0; s < 30; s++) Dr.add('box', x + 4.8, y0 + 0.4 + s * (H / 30), z - 3.6 + s * 0.24, 1.6, 0.14, 0.5, C.wood, MATTE);
      colliders.addBox(x, y0 + H - 0.5, z, 8.4, 0.9, 8.4, 'deck');
      colliders.addBox(x - 3.2, y0, z, 0.8, H - 1, 8, 'pillar');
      lights.push({ x, z, r: 24, c: [1, 0.85, 0.6], y: y0 + H });
      Dr.add('sphere', x, y0 + H + 5.9, z, 0.5, 0.5, 0.5, linRGB(1, 0.1, 0.05), [-8, 0, 0.5, 1]);
      layout.parkPOIs.push({ key: 'lookout', name: 'GREENWOOD LOOKOUT', x, z, y: y0 + H });
    }
    // timber pier into the lake + boardwalk railings
    {
      const L = plan.lakeG, x = L.x, z = L.z + L.rz * 1.25;
      for (let i = 0; i < 12; i++) Dr.add('box', x, -0.55, z - 2 - i * 1.5, 2.6, 0.18, 1.4, C.wood, MATTE);
      colliders.addBox(x, -0.75, z - 11, 2.8, 0.45, 18, 'deck');
      for (let i = 0; i < 6; i++) for (const s of [-1, 1]) Dr.add('cyl6', x + s * 1.2, -1.4, z - 2 - i * 3, 0.22, 2, 0.22, C.woodD, MATTE);
    }
    // benches along trails + lantern posts at the trailhead
    for (const t of plan.trails) along(t, 70, (x, z, yaw) => { const nx = Math.cos(yaw), nz = -Math.sin(yaw); if (rng() < 0.6) bench(Dr, x + nx * 2.3, z + nz * 2.3, yaw + Math.PI / 2, terrainY(x, z)); }, 40);
    for (const t of plan.trails) along(t, 45, (x, z, yaw) => { const nx = Math.cos(yaw), nz = -Math.sin(yaw); lamp(Dr, x + nx * 1.9, z + nz * 1.9, terrainY(x, z), 3.0); }, 12);
    void inReserve; void nTrees;
  }

  // =============================== Riverside Park ===============================
  {
    const xs = [];
    for (let x = -1790; x <= 1790; x += 24) xs.push(x);
    const b = {};
    const { sp, sb, np, nb } = plan.riverPaths;
    // ribbons are added to the terrain by buildTerrain (paths registered here after planParks are picked up there)
    // lamps, benches, quay railings, stairs, lookouts, piers
    const quayRail = (side, x0, x1) => {
      const sgn = side === 's' ? 1 : -1;
      const pts = [];
      for (let x = x0; x <= x1; x += 6) { riverBanks(x, b); pts.push([x, (side === 's' ? b.zs : b.zn) + sgn * 0.3]); }
      for (let i = 0; i < pts.length - 1; i++) {
        Dv.beam([pts[i][0], 1.05, pts[i][1]], [pts[i + 1][0], 1.05, pts[i + 1][1]], 0.07, C.steel, METAL);
        Dv.beam([pts[i][0], 0.5, pts[i][1]], [pts[i + 1][0], 0.5, pts[i + 1][1]], 0.05, C.steel, METAL);
        Dv.add('box', pts[i][0], 0.55, pts[i][1], 0.08, 1.1, 0.08, C.steel, METAL);
      }
    };
    for (const side of ['s', 'n']) {
      let start = null;
      for (let x = -1800; x <= 1800; x += 6) {
        const q = bankType(side, x) === 'quay';
        if (q && start === null) start = x;
        if ((!q || x >= 1800) && start !== null) { quayRail(side, start, x); start = null; }
      }
    }
    xs.forEach((x, i) => {
      riverBanks(x, b);
      for (const side of ['s', 'n']) {
        const q = bankType(side, x) === 'quay';
        const sgn = side === 's' ? 1 : -1, zb = side === 's' ? b.zs : b.zn;
        if (i % 2 === 0) { lamp(Dv, x, zb + sgn * (q ? 2.4 : 14), 0, 4.8); }
        if (i % 4 === 1 && q) bench(Dv, x + 8, zb + sgn * 3.4, side === 's' ? Math.PI : 0);
        if (i % 5 === 3 && !q) bench(Dv, x, zb + sgn * 16, side === 's' ? Math.PI : 0, 0.2);
      }
    });
    // tree groups on both lawns + willows by the water + palms on the quays
    const lawnTrees = (side) => {
      for (let x = -1800; x < 1800; x += 34) {
        riverBanks(x, b);
        const q = bankType(side, x) === 'quay';
        const sgn = side === 's' ? 1 : -1, zb = side === 's' ? b.zs : b.zn;
        const room = side === 's' ? (GEO.zSouthLand - b.zs) : (b.zn - GEO.zNorthLand);          // promenade depth between the drive and the water
        const depth = Math.abs(room);
        if (rng() < 0.28 || depth < 28) { if (q && rng() < 0.7) plant('palm', x, zb + sgn * 5.6, 1 + rng() * 0.3, 1 + rng() * 0.3, 0); continue; }
        // a grove: 3..9 trees in a loose ring at 18..(depth-8) from the water
        const cd = 17 + rng() * Math.min(depth - 28, 70);
        const gx = x + (rng() - 0.5) * 14, gz = zb + sgn * cd;
        const n = 3 + Math.floor(rng() * 7), kinds = rng() < 0.4 ? ['willow', 'broad'] : rng() < 0.7 ? ['oak', 'broad', 'round', 'poplar'] : ['orn', 'round', 'broad'];
        for (let k = 0; k < n; k++) {
          const px = gx + (rng() - 0.5) * 24, pz = gz + sgn * (rng() - 0.5) * 18;
          if (plan.idx.dist(px, pz) < 3.5) continue;
          if (side === 's' ? pz > GEO.zSouthLand - 3 : pz < GEO.zNorthLand + 3) continue;
          plant(kinds[Math.floor(rng() * kinds.length)], px, pz, 0.95 + rng() * 0.6, 0.9 + rng() * 0.4, 0);
          if (rng() < 0.4) plant('shrub', px + 2, pz + 2, 0.9, 1, 0);
        }
        // shoreline willows on the natural reaches, quay planters on the urban ones
        if (!q && rng() < 0.7) plant('willow', x + 4, zb + sgn * 9, 1.1 + rng() * 0.3, 1, terrainY(x + 4, zb + sgn * 9));
        for (let k = 0; k < 4; k++) { if (!q) plant('reed', x + (rng() - 0.5) * 14, zb - sgn * (rng() * 2.5), 0.9 + rng() * 0.7, 1, GEO.waterY); }
        if (!q && rng() < 0.5) plant('rock', x + (rng() - 0.5) * 10, zb + sgn * (1 + rng() * 5), 0.7 + rng() * 1.2, 0.8, terrainY(x, zb + sgn * 3));
        // flower beds near the path
        for (let k = 0; k < 6; k++) plant('flower', x + (rng() - 0.5) * 18, zb + sgn * (cd - 4 + rng() * 3), 1, 1, 0);
      }
    };
    lawnTrees('s'); lawnTrees('n');
    // Riverside Park behind the river drives: lawns up to the ring avenue / avenue -1 with tree groups, paths and benches
    for (const side of ['n']) {
      const x0 = RIVER_PARK.nx0, x1 = RESERVE.x1;
      const zA = side === 's' ? GEO.zSouthLand + GEO.marginalW + 6 : GEO.zRoadN + 8, zB = side === 's' ? GEO.zRingN - 8 : GEO.zNorthLand - GEO.marginalW - 6;
      const zlo = Math.min(zA, zB), zhi = Math.max(zA, zB);
      for (let x = x0 + 12; x < x1 - 6; x += 13) {
        if (rng() < 0.06) continue;
        const gx = x + (rng() - 0.5) * 12, gz = zlo + rng() * (zhi - zlo);
        const n = 3 + Math.floor(rng() * 7), kinds = rng() < 0.5 ? ['oak', 'broad', 'round', 'conifer'] : ['willow', 'poplar', 'orn', 'broad'];
        for (let k = 0; k < n; k++) {
          const px = gx + (rng() - 0.5) * 22, pz = Math.max(zlo, Math.min(zhi, gz + (rng() - 0.5) * 18));
          plant(kinds[Math.floor(rng() * kinds.length)], px, pz, 0.95 + rng() * 0.6, 0.9 + rng() * 0.4, 0);
          if (rng() < 0.35) plant('shrub', px + 2, pz + 2, 0.9, 1, 0);
        }
      }
    }
    // piers, lookouts and stairs
    const piers = [];
    // simple explicit piers: direction toward the water is -z from the south bank, +z from the north bank
    const makePier = (x, side, len, w = 3.4) => {
      riverBanks(x, b);
      const dir = side === 's' ? -1 : 1, zb = side === 's' ? b.zs : b.zn;
      const zc = zb + dir * (len / 2 - 0.5);
      Dv.add('box', x, 0.12, zc, w, 0.24, len, C.wood, MATTE);
      for (let i = 0; i < len / 1.5; i++) Dv.add('box', x, 0.26, zb + dir * (i * 1.5 - 0.3), w - 0.3, 0.03, 0.08, C.woodD, MATTE);
      for (let i = 0; i <= len / 3; i++) for (const s of [-1, 1]) {
        Dv.add('cyl6', x + s * (w / 2 - 0.2), -3.2, zb + dir * i * 3, 0.3, 6.4, 0.3, C.woodD, MATTE);
        if (i % 2 === 0) Dv.add('box', x + s * (w / 2), 0.6, zb + dir * i * 3, 0.08, 0.9, 0.08, C.woodD, MATTE);
      }
      Dv.add('box', x - w / 2, 1.02, zc, 0.08, 0.08, len, C.woodD, MATTE); Dv.add('box', x + w / 2, 1.02, zc, 0.08, 0.08, len, C.woodD, MATTE);
      colliders.addBox(x, -0.2, zc, w, 0.45, len, 'deck');
      lights.push({ x, z: zb + dir * (len - 2), r: 12, c: [1, 0.85, 0.6], y: 2 });
      Dv.add('sphere', x, 3.0, zb + dir * (len - 0.5), 0.4, 0.4, 0.4, C.lamp, GLOW(4)); Dv.add('cyl6', x, 1.6, zb + dir * (len - 0.5), 0.12, 3, 0.12, C.steel, METAL);
      piers.push({ x, side, len, z: zb + dir * len });
    };
    for (const x of [-1500, -1100, -700, -140, 280, 760, 1360, 1700]) makePier(x, x % 2 ? 's' : 'n', 22 + (Math.abs(x) % 7) * 3);
    // lookouts: round platforms hanging over the water
    const lookout = (x, side) => {
      riverBanks(x, b);
      const dir = side === 's' ? -1 : 1, zb = side === 's' ? b.zs : b.zn, z = zb + dir * 3;
      Dv.add('cyl20', x, 0.1, z, 14, 0.5, 14, C.conc, MATTE);
      Dv.add('cyl20', x, 0.4, z, 13, 0.1, 13, C.wood, MATTE);
      for (let k = 0; k < 14; k++) { const a = k / 14 * 6.28; Dv.add('box', x + Math.cos(a) * 6.8, 0.95, z + Math.sin(a) * 6.8, 0.1, 1.1, 0.1, C.steel, METAL); }
      Dv.add('ring', x, 1.5, z, 13.6, 13.6, 6, C.steel, METAL, 0, Math.PI / 2);
      for (let k = 0; k < 3; k++) { const a = k * 2.1; bench(Dv, x + Math.cos(a) * 4.4, z + Math.sin(a) * 4.4, -a + Math.PI / 2, 0.4); }
      Dv.add('cyl6', x, 2.4, z, 0.2, 4.8, 0.2, C.steel, METAL); Dv.add('sphere', x, 4.9, z, 0.8, 0.8, 0.8, C.lamp, GLOW(4));
      lights.push({ x, z, r: 18, c: [1, 0.85, 0.6], y: 4 });
      colliders.addBox(x, -0.2, z, 14, 0.7, 14, 'deck');
      layout.parkPOIs.push({ key: 'lookout', name: 'RIVER LOOKOUT', x, z });
    };
    for (const [x, s] of [[-1300, 's'], [-30, 'n'], [500, 's'], [1230, 'n'], [-860, 'n']]) lookout(x, s);
    // stairs down to the water on the urban quays
    const stairs = (x, side) => {
      riverBanks(x, b);
      const dir = side === 's' ? -1 : 1, zb = side === 's' ? b.zs : b.zn;
      for (let i = 0; i < 12; i++) {
        const y = -i * 0.4 - 0.1, z = zb + dir * (0.4 + i * 0.7);
        Dv.add('box', x, y - 0.2, z, 7, 0.4, 0.75, C.stone, MATTE);
      }
      colliders.addBox(x, -4.7, zb + dir * 4.3, 7, 4.5, 8.4, 'ground');
      for (const s of [-1, 1]) Dv.add('box', x + s * 3.6, 0.45, zb + dir * 4.2, 0.4, 0.9, 8.6, C.stone, MATTE);
    };
    for (const x of [-1000, -330 - 30, -330 + 30, 120, 640, 1050, 1300]) stairs(x, bankType('s', x) === 'quay' ? 's' : 'n');

    // marina: finger piers, moored boats, boat house, fuel dock (north bank bay)
    plan.marina = { x: 1010 };
    {
      const mx = 1010;
      riverBanks(mx, b);
      const zb = b.zn;
      Dv.add('box', mx, 0.12, zb + 12, 70, 0.26, 3.4, C.wood, MATTE);                     // main pier along the bay
      colliders.addBox(mx, -0.2, zb + 12, 70, 0.45, 3.6, 'deck');
      plan.moored = [];
      for (let k = 0; k < 9; k++) {
        const x = mx - 30 + k * 7.5;
        Dv.add('box', x, 0.12, zb + 12 + 11, 1.3, 0.24, 20, C.wood, MATTE);
        colliders.addBox(x, -0.2, zb + 23, 1.4, 0.45, 20, 'deck');
        for (let i = 0; i < 6; i++) Dv.add('cyl6', x + 0.8, -3, zb + 14 + i * 3.4, 0.22, 6, 0.22, C.woodD, MATTE);
        if (k < 8) plan.moored.push({ x: x + 3.75, z: zb + 23, yaw: Math.PI / 2, kind: k % 3 });
      }
      // boat house + maintenance shed
      Dv.add('box', mx - 44, 3, zb - 8, 16, 6, 10, C.cream, MATTE); Dv.add('gable', mx - 44, 6, zb - 8, 17, 3, 11, C.red, MATTE, Math.PI / 2);
      Dv.add('box', mx + 44, 2.4, zb - 7, 12, 4.8, 8, C.steel, METAL); Dv.add('box', mx + 44, 6.2, zb - 7, 13, 0.4, 9, C.conc, MATTE);
      colliders.addBox(mx - 44, 0, zb - 8, 16, 6.5, 10, 'building'); colliders.addBox(mx + 44, 0, zb - 7, 12, 5, 8, 'building');
      // crane
      Dv.beam([mx + 52, 0, zb - 7], [mx + 52, 14, zb - 7], 0.7, C.red, METAL); Dv.beam([mx + 52, 14, zb - 7], [mx + 52, 13, zb + 6], 0.5, C.red, METAL);
      for (const x of [-44, 44]) lights.push({ x: mx + x, z: zb - 4, r: 16, c: [1, 0.85, 0.6], y: 3 });
      layout.parkPOIs.push({ key: 'marina', name: 'NORTHBANK MARINA', x: mx, z: zb + 14 });
    }
    // river terminal on the south bank inlet (ferry pontoon + sheds)
    {
      const tx = -330;
      riverBanks(tx, b);
      Dv.add('box', tx, 3, b.zs + 12, 26, 6, 12, C.steel, METAL); Dv.add('box', tx, 6.4, b.zs + 12, 28, 0.5, 14, C.teal, MATTE);
      colliders.addBox(tx, 0, b.zs + 12, 26, 6.5, 12, 'building');
      Dv.add('box', tx, 0.1, b.zs - 14, 6, 0.3, 28, C.wood, MATTE); colliders.addBox(tx, -0.25, b.zs - 14, 6, 0.5, 28, 'deck');
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) Dv.add('cyl6', tx + s * 2.8, -3, b.zs - 2 - i * 6, 0.3, 6, 0.3, C.woodD, MATTE);
      lights.push({ x: tx, z: b.zs - 4, r: 22, c: [0.9, 0.95, 1], y: 4 });
      layout.parkPOIs.push({ key: 'ferry', name: 'CENTRAL RIVER TERMINAL', x: tx, z: b.zs + 12 });
      plan.ferryBerth = { x: tx + 5, z: b.zs - 20 };
    }
  }

  // buoys and channel markers along the river: instanced (small) -> use detail builder
  {
    const b = {};
    for (let x = -1700; x < 1700; x += 90) {
      riverBanks(x, b);
      for (const [dz, col] of [[0.34, [0.9, 0.1, 0.08]], [-0.34, [0.1, 0.8, 0.2]]]) {
        const z = b.zc + (b.zs - b.zn) * dz * 0.9;
        Dv.add('cyl6', x, GEO.waterY + 0.35, z, 0.9, 1.4, 0.9, linRGB(...col), METAL);
        Dv.add('sphere', x, GEO.waterY + 1.4, z, 0.35, 0.35, 0.35, linRGB(...col), [-5, 0, 0.5, 1]);
      }
    }
  }

  mesh(Dc, 'meridianPark'); mesh(Dr, 'greenwood'); mesh(Dv, 'riverside');
  if (layout.outskirts) plantOutskirts(veg, layout.outskirts, rng);
  veg.finish(rng);
  // small props (benches, lamps, buoys...) are not worth drawing beyond the detail distance
  const cull = (cam, detailDist) => {
    const reach = detailDist * 1.5 + Math.max(0, cam.y) * 1.5;
    for (const m of meshes) { const b = m.userData.cull; if (!b) continue; const d = Math.hypot(b.center.x - cam.x, b.center.z - cam.z) - b.radius; m.visible = d < reach; m.castShadow = d < detailDist * 0.8; }
  };
  return { lights, meshes, benches, plan, cull };
}

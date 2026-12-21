// ---------------------------------------------------------------------------
// Central spawn validation (single validator for every ground NPC: gangs,
// holdups, hostages, victims, emergency civilians, chases, side missions).
// A candidate point is valid when it is
//   1. inside the playable layout and not in water,
//   2. outside every tall grounded solid (building, wall, container...) with
//      the actor radius as clearance,
//   3. on a walkable surface: no roof/ledge higher than the terrain at that
//      spot (unless `roof` is allowed) and never below the terrain,
//   4. not overlapping another NPC (`avoid`), and
//   5. reachable: an open pocket of >= ~12 m of free ground around it (not a
//      sealed yard / gap between two buildings).
// findOpenGround() tries the candidate, then rings of growing radius (nearest
// sidewalk / street / yard), and returns where it settled.
// Actors.sanitize() applies it to everything that spawns.
// ---------------------------------------------------------------------------
const _o = [];
const solidAt = (world, x, z, r) => {
  const g = world.groundHeight(x, z);
  for (const c of world.solid.near(x - r, z - r, x + r, z + r, _o)) {
    if (c.max.y - g < 2.4 || c.min.y > g + 2.5) continue;                       // low / floating (awnings, bridges above)
    if (c.max.x - c.min.x < 1.3 && c.max.z - c.min.z < 1.3) continue;           // lamp posts, signs
    if (x > c.min.x - r && x < c.max.x + r && z > c.min.z - r && z < c.max.z + r) return true;
  }
  return false;
};
export const isInsideBuilding = (world, x, z, r = 0) => solidAt(world, x, z, r);
export const isBlocked = (world, x, z, r = 1.2) => solidAt(world, x, z, r) || waterAt(world, x, z);

// open water only: a bridge deck / pier over it is walkable
export const waterAt = (world, x, z) => !!world.isWater?.(x, z) && world.supportHeight(x, z, world.groundHeight(x, z) + 8, 1) <= world.groundHeight(x, z) + 0.3;
const inLayout = (world, x, z) => {
  const b = world.layout?.bounds;
  if (!b) return true;
  const m = 400;                                                      // generous: the city streams past the road bounds
  return x > b.xMin - m && x < b.xMax + m && z > b.zNorth - m && z < b.zMax + m;
};
// walkable: terrain (or a flat low prop) under the point, not a roof / ledge
const surfaceOk = (world, x, z, roof) => {
  const g = world.groundHeight(x, z);
  if (!Number.isFinite(g)) return false;
  if (roof) return true;
  return world.supportHeight(x, z, g + 2.4, 0.8) <= g + 0.9;       // overpasses above do not count; a crate / low wall under the feet does
};
// open pocket: flood a 2 m grid from (x,z); reachable when it can grow past N free cells
const reachable = (world, x, z, r, need = 28) => {
  const seen = new Set([0]), q = [[0, 0]];
  const key = (i, j) => (i + 40) * 100 + (j + 40);
  seen.clear(); seen.add(key(0, 0));
  let n = 0;
  while (q.length && n < need) {
    const [i, j] = q.pop(); n++;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj, k = key(a, b);
      if (seen.has(k) || Math.abs(a) > 12 || Math.abs(b) > 12) continue;
      seen.add(k);
      const px = x + a * 2, pz = z + b * 2;
      if (solidAt(world, px, pz, Math.min(r, 0.9)) || waterAt(world, px, pz) || !surfaceOk(world, px, pz, false)) continue;
      q.push([a, b]);
    }
  }
  return n >= need;
};

/** full check of one candidate. `o`: { water, roof, avoid:[{x,z,r}], reach } */
export function spotOk(world, x, z, r = 1.2, o = {}) {
  if (!inLayout(world, x, z)) return false;
  if (!o.water && waterAt(world, x, z)) return false;
  if (solidAt(world, x, z, r)) return false;
  if (!surfaceOk(world, x, z, o.roof)) return false;
  if (o.avoid) for (const a of o.avoid) { const dx = a.x - x, dz = a.z - z, m = (a.r || 0.7) + Math.min(r, 0.7); if (dx * dx + dz * dz < m * m) return false; }
  if (o.reach !== false && !o.roof && !reachable(world, x, z, r)) return false;
  return true;
}

export function findOpenGround(world, x, z, r = 1.2, maxD = 70, water = false, o = {}) {
  if (globalThis.__NOSAFE) return { x, z, moved: 0 };
  const opt = { ...o, water };
  if (spotOk(world, x, z, r, opt)) return { x, z, moved: 0 };
  for (let d = 1.5; d <= maxD; d += 1.5) {
    const n = Math.max(8, Math.round(d * 1.3)), a0 = Math.random() * 6.283;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.283, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (spotOk(world, px, pz, r, opt)) return { x: px, z: pz, moved: d };
    }
  }
  // last resort: ignore reachability / overlap (still never inside a solid or water)
  const loose = { water, roof: o.roof, reach: false };
  for (let d = 1.5; d <= maxD * 2; d += 2) {
    const n = Math.max(8, Math.round(d * 1.3)), a0 = Math.random() * 6.283;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.283, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (spotOk(world, px, pz, r, loose)) return { x: px, z: pz, moved: d };
    }
  }
  return { x, z, moved: -1 };
}

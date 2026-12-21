// ---------------------------------------------------------------------------
// Shared collateral tracking for crime / emergency events:
//   * blasts (havoc.blast is wrapped once; listeners receive pos/radius)
//   * civilian vehicles destroyed near an event (polled from traffic.near)
// ---------------------------------------------------------------------------
const listeners = new Set();
let installed = false;
export function installHooks(ctx) {
  if (installed || !ctx.havoc) return;
  installed = true;
  const orig = ctx.havoc.blast;
  ctx.havoc.blast = function (pos, radius, damage, force) {
    const r = orig.apply(this, arguments);
    for (const f of listeners) f(pos, radius, damage);
    return r;
  };
}
export const onBlast = (f) => { listeners.add(f); return () => listeners.delete(f); };

// count destroyed civilian vehicles inside r of (x,z) since `seen` was last reset
export function vehiclesLost(ctx, x, z, r, seen) {
  let n = 0;
  const tn = ctx.traffic?.near;
  if (!tn) return 0;
  for (const v of tn) {
    if (!v.destroyed || seen.has(v)) continue;
    if (Math.hypot(v.x - x, v.z - z) < r) { seen.add(v); n++; }
  }
  return n;
}
// the nearest building box to p: entrance point just outside it + outward normal
export function findDoor(world, p, maxD = 70) {
  let best = null, bd = maxD * maxD;
  for (const c of world.colliders) {
    if (c.tag !== 'building' || c.max.y < 6) continue;
    const x = Math.min(c.max.x, Math.max(c.min.x, p.x)), z = Math.min(c.max.z, Math.max(c.min.z, p.z));
    const d = (x - p.x) ** 2 + (z - p.z) ** 2;
    if (d < bd) { bd = d; best = { c, x, z }; }
  }
  if (!best) return { x: p.x + 8, z: p.z, nx: 1, nz: 0, h: 10 };
  const { c } = best, cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2;
  const inX = p.x >= c.min.x && p.x <= c.max.x, inZ = p.z >= c.min.z && p.z <= c.max.z;
  let nx = 0, nz = 0;
  if (inX && !inZ) nz = Math.sign(p.z - cz) || 1; else if (inZ && !inX) nx = Math.sign(p.x - cx) || 1;
  else if (Math.abs(p.x - best.x) > Math.abs(p.z - best.z)) nx = Math.sign(p.x - best.x) || 1; else nz = Math.sign(p.z - best.z) || 1;
  return { x: best.x + nx * 1.6, z: best.z + nz * 1.6, nx, nz, h: c.max.y - c.min.y };
}

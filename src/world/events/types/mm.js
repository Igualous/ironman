// ---------------------------------------------------------------------------
// Shared helpers of the 17/12 mission families (accident, escort, ambush,
// intercept, skill, search). Pure helpers: no event registered here.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { Driver } from '../crime/driver.js';
import { nearestBay } from '../../../city/health.js';

export const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
export const rf = (a, b) => a + Math.random() * (b - a);
// event difficulty clamped to 1..3 (easy / normal / hard)
export const lvl = (ev) => Math.max(1, Math.min(3, ev.difficulty | 0));
export const LVL_NAME = ['', 'easy', 'normal', 'hard'];
export function pickW(w) {
  let t = 0; for (const k in w) t += w[k];
  t *= Math.random();
  for (const k in w) if ((t -= w[k]) <= 0) return k;
  return Object.keys(w)[0];
}
// accumulate time near a point; true once `need` seconds were reached (decays when away)
export function hold(o, dt, near, need) {
  o.hold = near ? (o.hold || 0) + dt : Math.max(0, (o.hold || 0) - dt * 0.8);
  return o.hold >= need;
}
export const d2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const setMk = (ev, p, up = 10) => ev.mpos.set(p.x, (p.y ?? ev.pos.y) + up, p.z);

// ---- ground discs / rings (shared geometry + one material per colour) ----
const RING = new THREE.TorusGeometry(1, 0.07, 6, 48).rotateX(Math.PI / 2);
const MATS = new Map();
const matOf = (hex, op = 0.8) => { const k = hex + ':' + op; if (!MATS.has(k)) MATS.set(k, new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: op, depthWrite: false })); return MATS.get(k); };
export function disc(ctx, x, z, r, hex = 0xffd24a, y = null, op = 0.8) {
  const m = new THREE.Mesh(RING, matOf(hex, op)); m.scale.setScalar(r);
  m.position.set(x, (y ?? ctx.world.groundHeight(x, z)) + 0.5, z); ctx.scene.add(m);
  return m;
}
export function dropMesh(ctx, m) { if (m) ctx.scene.remove(m); }

// ---- actor lists ----
export function releaseAll(ctx, list) { for (const a of list || []) ctx.actors.release(a); }
// n armed thugs scattered on a ring (the Actors sanitiser moves them out of buildings)
export function foes(ctx, cx, cz, n, r0, r1, look = 'merc', opts = {}) {
  const out = [], a0 = Math.random() * 6.283;
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * 6.283 + rf(-0.3, 0.3), r = rf(r0, r1);
    const t = ctx.actors.thug({ look, leader: !!opts.leader && i === 0 });
    ctx.actors.place(t, cx + Math.cos(a) * r, cz + Math.sin(a) * r);
    t.label = opts.label || t.label;
    out.push(t);
  }
  return out;
}
export const alive = (list) => (list || []).filter((t) => t.alive && !t.escaped && !t.arrested).length;

// ---- vehicles driven by the road-network Driver ----
export function newDriver(ctx, x, z, { skill = 2, vk = 0.6, goal = null, heading = null } = {}) {
  const d = new Driver(ctx.world, { x, z, heading, skill, vmax: vk });
  if (goal) d.goal = goal;
  return d;
}
export function syncCar(ctx, car, drv, dt) {
  const w = ctx.world, g = w.groundHeight(drv.x, drv.z), sup = w.supportHeight(drv.x, drv.z, g + 14);
  const y = Math.max(g, sup > g && sup < g + 14 ? sup : g) + 1.1;
  car.position.set(drv.x, y, drv.z);
  car.group.rotation.y = drv.h; car.heading = drv.h; car.speed = drv.speed;
  const k = Math.min(1, dt * 6), M = THREE.MathUtils;
  car.group.rotation.z = M.lerp(car.group.rotation.z, M.clamp(-drv.lat * 0.012, -0.12, 0.12), k);
  car.group.rotation.x = M.lerp(car.group.rotation.x, M.clamp(-(drv.accel || 0) * 0.004, -0.06, 0.06), k);
}
// run the driver one step with the traffic near it as obstacles; stops when `stop`
export function driveStep(ctx, drv, dt, { stop = false, threat = null, cap = Infinity } = {}) {
  const tn = ctx.traffic?.near, obs = [];
  if (tn) for (let i = 0; i < tn.length; i++) { const v = tn[i]; if (Math.abs(v.x - drv.x) > 40 || Math.abs(v.z - drv.z) > 40 || v.destroyed) continue; obs.push({ x: v.x, z: v.z, r: Math.max(1.6, v.len * 0.3), ref: v }); }
  drv.cap = cap; drv.stopping = stop; drv.hit = null;
  drv.step(dt, { threat, obstacles: obs, hold: stop });
}
export function tintCar(car, material) { car.group.children[0].material = material; }
export const WHITE_M = new THREE.MeshStandardMaterial({ color: 0xeef1f3, metalness: 0.3, roughness: 0.45 });
export const CIV_M = new THREE.MeshStandardMaterial({ color: 0x3f7fb5, metalness: 0.5, roughness: 0.4 });
export const GREY_M = new THREE.MeshStandardMaterial({ color: 0x7c8088, metalness: 0.5, roughness: 0.5 });

// ambulance bay (or a fallback point) the player should deliver to / drive towards
export function bayNear(pos, max = 1600) { const b = nearestBay(pos, max); return b ? { x: b.bay.x, z: b.bay.z, y: b.bay.y, name: b.unit.name } : null; }

// roof of a building box near p: returns {x,z,y,hw,hd,c}. Prefers boxes with a clear top (nothing above).
export function roofSpot(world, p, minD, maxD, hMin, hMax, minSize = 9) {
  const cs = [];
  for (const c of world.colliders) {
    if (c.tag !== 'building' || c.max.y < hMin || c.max.y > hMax) continue;
    const w = c.max.x - c.min.x, d = c.max.z - c.min.z;
    if (w < minSize || d < minSize) continue;
    const x = (c.min.x + c.max.x) / 2, z = (c.min.z + c.max.z) / 2, dd = Math.hypot(x - p.x, z - p.z);
    if (dd < minD || dd > maxD || Math.abs(x) > 1500 || z < -1100 || z > 1850) continue;
    if (world.supportHeight(x, z) > c.max.y + 0.6) continue;                // something above the roof
    cs.push({ x, z, y: c.max.y, hw: w / 2, hd: d / 2 });
    if (cs.length >= 120) break;
  }
  return cs.length ? cs[(Math.random() * cs.length) | 0] : null;
}

// A road vehicle only gets as close to its target as the street grid allows. True when it is inside `near`, or inside
// `soft` and no longer getting closer (circling the block): `o` is a scratch object ({ minD, stall }) kept by the caller.
export function arrived(o, d, dt, near, soft = 120) {
  if (d < near) return true;
  if (o.minD == null || d < o.minD - 4) { o.minD = d; o.stall = 0; } else o.stall = (o.stall || 0) + dt;
  return d < soft && o.stall > 5;
}

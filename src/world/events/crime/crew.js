// ---------------------------------------------------------------------------
// Criminal behaviours on top of the shared mercenary actor (actors.thug +
// thugAI, so combat/damage/collisions are NOT duplicated):
//   fight     shoots at the hero            surrender  kneels; arrested when approached
//   flee      runs along the street grid    shield     holds a hostage in front of him
//   hide      runs to cover and crouches    call       radios reinforcements, then fights
//   inside    out of sight in the venue     loot       carries the take towards the exit
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { civSet } from './civ.js';
import { isBlocked, isInsideBuilding, findOpenGround } from './ground.js';

const _d = new THREE.Vector3();
export const neutral = (a) => !a.alive || a.arrested || a.escaped;

export function setBhv(a, b, o = {}) {
  a.bhv = b; a.tB = 0; a.dest = o.dest || null; a.onDone = o.onDone || null;
  a.group.scale.setScalar(a.leader ? 1.25 : 1);
}

export function arrest(ctx, a) {
  a.arrested = true; a.alive = false; a.bhv = 'arrested';
  const i = ctx.enemies.list.indexOf(a);
  if (i >= 0) ctx.enemies.list.splice(i, 1);
  ctx.fx.ring?.(a.position.clone(), 0.8);
}
export function enterVenue(ctx, a) {        // vanishes inside: untargetable until it comes out again
  a.inside = true; a.group.visible = false;
  const i = ctx.enemies.list.indexOf(a);
  if (i >= 0) ctx.enemies.list.splice(i, 1);
}
export function leaveVenue(ctx, a, x, z) {
  a.inside = false; a.group.visible = true;
  if (!ctx.enemies.list.includes(a)) ctx.enemies.list.push(a);
  ctx.actors.place(a, x, z);
}
export function freeHostage(ctx, a) {
  const h = a.hostage; a.hostage = null;
  if (h) { h.hostOf = null; civSet(h, 'plead'); h.group.rotation.x = 0; }
  return h;
}

function step(ctx, a, dx, dz, spd, dt) {
  const l = Math.hypot(dx, dz) || 1;
  const nx = a.position.x + (dx / l) * spd * dt, nz = a.position.z + (dz / l) * spd * dt;
  const gy = ctx.world.groundHeight(nx, nz);
  if (ctx.world.supportHeight(nx, nz) > gy + 2.4 || isBlocked(ctx.world, nx, nz, 0.45)) return false;
  a.position.set(nx, gy + 1.1, nz);
  a.group.rotation.y = Math.atan2(-dx, -dz);
  return true;
}

// ---- on-foot escape over a pedestrian bridge (layout.footbridges; falls back to a river road bridge deck)
// returns a waypoint route [{x,z}] from the nearest crossing within `maxD` of (x,z), or null
export function footRoute(world, x, z, maxD = 380) {
  const L = world.layout, best = { d: maxD, r: null };
  for (const fb of L.footbridges || []) {
    for (const [a, b] of [[fb.zS, fb.zN], [fb.zN, fb.zS]]) {
      const d = Math.hypot(fb.x - x, a - z);
      if (d < best.d) { best.d = d; best.r = { name: fb.name, pts: [{ x: fb.x, z: a }, { x: fb.x, z: (a + b) / 2 }, { x: fb.x, z: b }] }; }
    }
  }
  if (!best.r) for (const br of L.bridges || []) {            // no footbridge close: the sidewalk of a river road bridge
    const a = br.s0, b = br.s1;                                    // road bridges run along z
    if (br.x == null || a == null || b == null) continue;
    const d = Math.min(Math.hypot(br.x - x, a - z), Math.hypot(br.x - x, b - z));
    if (d < best.d) { best.d = d; const [p, q] = Math.abs(a - z) < Math.abs(b - z) ? [a, b] : [b, a]; best.r = { name: br.name || 'BRIDGE', pts: [{ x: br.x + 2, z: p }, { x: br.x + 2, z: (p + q) / 2 }, { x: br.x + 2, z: q }] }; }
  }
  return best.r;
}
// starts the run for one criminal; false when no crossing is near (caller picks another behaviour)
export function sendOnBridge(ctx, a, maxD = 380) {
  const r = footRoute(ctx.world, a.position.x, a.position.z, maxD);
  if (!r) return false;
  setBhv(a, 'bridge'); a.route = { pts: r.pts, i: 0, name: r.name };
  return r.name;
}
const vanish = (ctx, a) => { a.escaped = true; a.fledBridge = true; a.group.visible = false; const i = ctx.enemies.list.indexOf(a); if (i >= 0) ctx.enemies.list.splice(i, 1); };
// walks (running) along the route on the deck surface; the hero can intercept him anywhere on the way
function bridgeStep(ctx, a, dt) {
  const r = a.route; a.tB += dt;
  const w = r.pts[r.i];
  if (!w || a.tB > 75) { vanish(ctx, a); return; }
  const dx = w.x - a.position.x, dz = w.z - a.position.z, l = Math.hypot(dx, dz);
  if (l < 2.2) { r.i++; return; }
  const spd = 7.2, sx = (dx / l) * spd * dt, sz = (dz / l) * spd * dt;
  for (const [mx, mz] of [[sx, sz], [sz, -sx], [-sz, sx]]) {      // straight, else slide around an obstacle
    const nx = a.position.x + mx, nz = a.position.z + mz, g = ctx.world.groundHeight(nx, nz);
    const sup = ctx.world.supportHeight(nx, nz, Math.max(g, a.position.y - 1.1) + 1.6);
    const onDeck = sup > g + 0.4;                                  // deck colliders read as solids from the ground: only test off the deck
    if (!onDeck && isBlocked(ctx.world, nx, nz, 0.45)) continue;
    const y = Math.max(g, sup) + 1.1;
    if (Math.abs(y - a.position.y) > 1.8) continue;
    a.position.set(nx, y, nz); a.group.rotation.y = Math.atan2(-mx, -mz); return;
  }
  a.tB += dt * 2;                                                  // wedged
}

// one frame of behaviour for a live thug. `o`: { range, origin (Vector3), escapeAt (Vector3), cover (Vector3) }
// Guard around the behaviours: a walker that ended the frame inside a building footprint (corner clipping by thugAI / knockback /
// dismount scatter) is put back on its last valid spot, so spawn validation holds between the 4 Hz sweeps too.
export function crewTick(ctx, a, dt, o = {}) {
  if (!a.alive || a.inside) return;
  const w = ctx.world, p = a.position;
  if (!a.pOk) a.pOk = { x: p.x, z: p.z };
  tickBhv(ctx, a, dt, o);
  if (a.group.visible && a.bhv !== 'bridge' && p.y < w.groundHeight(p.x, p.z) + 4) {   // bridge runners walk on deck colliders (building-tagged): exempt
    if (bad(w, p.x, p.z)) { if (a.pOk.ok && Math.hypot(a.pOk.x - p.x, a.pOk.z - p.z) < 8) p.set(a.pOk.x, w.groundHeight(a.pOk.x, a.pOk.z) + 1.1, a.pOk.z); }
    else { a.pOk.x = p.x; a.pOk.z = p.z; a.pOk.ok = true; }
  }
}
function tickBhv(ctx, a, dt, o) {
  const p = ctx.player.position, A = ctx.actors, range = o.range || 100;
  const dist = Math.hypot(p.x - a.position.x, p.z - a.position.z);
  switch (a.bhv) {
    case 'fight': A.thugAI(a, dt, ctx.player, true, range); break;
    case 'idle': A.thugAI(a, dt, ctx.player, false, range); break;
    case 'surrender': {
      A.thugAI(a, dt, ctx.player, false, range);
      a.tB = dist < 9 ? a.tB + dt : Math.max(0, a.tB - dt * 0.5);
      if (a.tB > 1.1) arrest(ctx, a);
      break;
    }
    case 'flee': {
      a.tB += dt;
      let dx, dz;
      if (a.dest) { dx = a.dest.x - a.position.x; dz = a.dest.z - a.position.z; if (Math.hypot(dx, dz) < 2.5 || a.tB > 14) { a.escaped = true; a.group.visible = false; const i = ctx.enemies.list.indexOf(a); if (i >= 0) ctx.enemies.list.splice(i, 1); return; } }
      else { dx = a.position.x - p.x; dz = a.position.z - p.z; if (Math.abs(dx) > Math.abs(dz)) { dz = 0; dx = Math.sign(dx) || 1; } else { dx = 0; dz = Math.sign(dz) || 1; } }
      if (!step(ctx, a, dx, dz, 8.6, dt)) { a.tB += 0.5; step(ctx, a, dz, -dx, 8.6, dt); }
      if (!a.dest && ((o.origin && Math.hypot(a.position.x - o.origin.x, a.position.z - o.origin.z) > 110) || a.tB > 15)) { a.escaped = true; a.group.visible = false; const i = ctx.enemies.list.indexOf(a); if (i >= 0) ctx.enemies.list.splice(i, 1); }
      break;
    }
    case 'bridge': {
      if (a.route) bridgeStep(ctx, a, dt); else setBhv(a, 'flee');
      break;
    }
    case 'shield': {
      A.thugAI(a, dt, ctx.player, true, range);
      const h = a.hostage;
      if (h) {
        const f = a.group.rotation.y;
        let hx = a.position.x - Math.sin(f) * 1.0, hz = a.position.z - Math.cos(f) * 1.0;
        if (isBlocked(ctx.world, hx, hz, 0.5)) { hx = a.position.x + Math.sin(f) * 1.0; hz = a.position.z + Math.cos(f) * 1.0; if (isBlocked(ctx.world, hx, hz, 0.5)) { hx = a.position.x; hz = a.position.z; } }   // never push the hostage into a wall
        h.position.set(hx, a.position.y, hz);
        h.group.rotation.y = f; h.mode = 'hostage';
        if (o.escapeAt) step(ctx, a, o.escapeAt.x - a.position.x, o.escapeAt.z - a.position.z, 1.6, dt);
      }
      break;
    }
    case 'hide': {
      const c = a.dest || o.cover;
      if (c && a.tB < 4 && Math.hypot(c.x - a.position.x, c.z - a.position.z) > 1.5) { if (!step(ctx, a, c.x - a.position.x, c.z - a.position.z, 7, dt)) a.tB += dt * 2; }   // blocked on the way: give up after a few seconds and crouch where he is
      else {
        a.tB += dt;
        if (dist < 12 && a.tB > 0.6) { if (Math.random() < 0.55) setBhv(a, 'surrender'); else setBhv(a, 'fight'); }
      }
      break;
    }
    case 'walk': {
      if (!a.dest) break;
      const dx = a.dest.x - a.position.x, dz = a.dest.z - a.position.z;
      a.tB += dt;
      if (Math.hypot(dx, dz) < 1.8 || a.tB > 9) { const cb = a.onDone; a.onDone = null; a.bhv = 'idle'; cb?.(a); }
      else if (!step(ctx, a, dx, dz, 4.6, dt)) { step(ctx, a, dz, -dx, 4.6, dt) || step(ctx, a, -dz, dx, 4.6, dt); }
      break;
    }
    case 'call': {
      a.tB += dt;
      A.thugAI(a, dt, ctx.player, false, range);
      if (a.tB > 2.2) { const cb = a.onDone; setBhv(a, 'fight'); cb?.(a); }
      break;
    }
    default: break;
  }
}
void _d;

// A walker's centre inside ANY tall building-tagged box, thin pillars included (Actors validation ignores <1.3 m posts on purpose;
// a body clipping through a 1 m column still looks wrong, and the spawn test counts it).
const _nb = [];
export function inBuildingBox(w, x, z) {
  const g = w.groundHeight(x, z);
  for (const c of w.solid.near(x - 0.6, z - 0.6, x + 0.6, z + 0.6, _nb)) {
    if (c.tag !== 'building' || c.max.y - g < 3 || c.min.y > g + 2) continue;
    if (x > c.min.x - 0.1 && x < c.max.x + 0.1 && z > c.min.z - 0.1 && z < c.max.z + 0.1) return true;
  }
  return false;
}
const bad = (w, x, z) => inBuildingBox(w, x, z) || isInsideBuilding(w, x, z, 0.3);
function clearSpot(w, x, z, r) {
  const o = findOpenGround(w, x, z, r, 40);
  if (o.moved >= 0 && !bad(w, o.x, o.z)) return o;
  for (let d = 1.2; d < 12; d += 1.2) for (let i = 0; i < 10; i++) {
    const a = (i / 10) * 6.283 + d, px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
    if (!bad(w, px, pz) && !isBlocked(w, px, pz, 0.5)) return { x: px, z: pz, moved: d };
  }
  return null;
}
// End-of-frame guard for everything an event owns (thugs, hostages, bystanders, cars): whatever scripted movement, shield offsets,
// knockback or dismount scatter pushed into a building footprint is projected back to open ground before the frame ends,
// so validity never depends on the 4 Hz Actors.sweep() having run since.
export function keepOut(ctx, list, r = 0.3, carR = 0) {
  const w = ctx.world;
  for (const a of list) {
    if (!a || !a.group?.visible || a.inside || a.bhv === 'bridge') continue;
    const p = a.position, g = w.groundHeight(p.x, p.z);
    if (p.y > g + 4 || !bad(w, p.x, p.z)) continue;
    const o = clearSpot(w, p.x, p.z, carR || 0.9);
    if (o) p.set(o.x, w.groundHeight(o.x, o.z) + Math.max(1, p.y - g), o.z);
  }
}

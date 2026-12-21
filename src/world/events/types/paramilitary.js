// ---------------------------------------------------------------------------
// LARGE EVENT: PARAMILITARY OPERATION (paramilitary). Rare, announced, never simultaneous (LargeDirector).
// The MERIDIAN CONTRACT GROUP (original faction, models in src/paramil/models.js) occupies a district. Four phases:
//   1 CONVOYS  two armored convoys roll in on real streets (Dijkstra over the road graph) towards the command post.
//              Disable the lead truck (hull < 40%) to halt a convoy; its riders dismount and fight. A convoy that
//              reaches the post reinforces it.
//   2 BASES    two fortified bases (sandbag ring, AA launcher, turrets, riflemen, shield trooper, rooftop sniper,
//              field tech, detainees). Clear every defender, then hold beside the flag to retake it.
//   3 AIR      gunships (shoot-downable) and cover drones scramble over the post.
//   4 COMMAND  the command post: guards, specialists and COMMANDER RANE in exo-armor (energy shield -> slam ->
//              barrage, summons reinforcements below 35%).
// Specialists: SNIPER (rooftop, telegraphed red laser that locks, move out of it), AA LAUNCHER (locks only above 22 m
// of altitude, slow homing missile: fly low or break behind cover), SHIELD TROOPER (frontal shield, flank it or break
// the shield), FIELD TECH (repairs downed turrets: kill it first).
// Performance: everything is created lazily by distance (sites spawn inside 330 m, are released beyond 480 m, and
// remember who is dead), one shared geometry/material kit, a per-preset cap on simultaneous actors, full dispose.
// End: commander down -> won; time out after 2+ phases or the commander flees -> partial; player down / nothing done -> lost.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { regionOf } from '../spawner.js';
import { setBhv, crewTick, neutral } from '../crime/crew.js';
import { findOpenGround, isBlocked } from '../crime/ground.js';
import { neighbours, nodeOk } from '../crime/driver.js';
import { civSet, civTick, scareCrowd } from '../crime/civ.js';
import { towers } from './common.js';
import { acquireKit, releaseKit, makeHeli, makeAA, makeShield, makeMissile, makeBeam, makeDisc, makeBaseProps, makeExo, FACTION } from '../../../paramil/models.js';
import { quality } from '../../../quality.js';
import { audio } from '../../../audio.js';
import { bus } from '../../bus.js';

const WARN = 26, LIMIT = 900, SR = 330, DR = 480, SPEED = 12.5;
const CAPS = { min: { foot: 6, heli: 1, drone: 2, tur: 3 }, low: { foot: 9, heli: 1, drone: 3, tur: 4 }, medium: { foot: 13, heli: 2, drone: 4, tur: 5 }, high: { foot: 18, heli: 2, drone: 6, tur: 6 } };
const cap = () => CAPS[quality.key] || CAPS.medium;
const FOOT = new Set(['rifle', 'shield', 'sniper', 'tech']);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = THREE.MathUtils.clamp;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const wrap = (a) => { while (a > Math.PI) a -= 6.2832; while (a < -Math.PI) a += 6.2832; return a; };
const SAY = (ctx, s) => ctx.hud.jarvis(s);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _f = new THREE.Vector3(0, 0, -1);
const gh = (ctx, x, z) => ctx.world.groundHeight(x, z);
const alt = (ctx) => ctx.player.position.y - gh(ctx, ctx.player.position.x, ctx.player.position.z);
const std = (ctx, a) => (amt, hit) => ctx.enemies._damage(a, amt, hit);
function hurt(ctx, n, from) { const P = ctx.player; if (P.dead) return; P.takeDamage(n, from); ctx.hud.damageFlash?.(); P.shake = Math.min(1, (P.shake || 0) + 0.4); }
function los(ctx, a, b) {   // coarse line of sight through solids (buildings)
  for (let i = 1; i < 9; i++) { _u.lerpVectors(a, b, i / 9); if (ctx.world.pointInSolid(_u)) return false; }
  return true;
}

// ------------------------------------------------------------------ roads: Dijkstra over the intersection graph
function roadRoute(world, from, to, maxR) {
  const nodes = world.layout.nodes; let s = null, t = null, bs = 1e9, bt = 1e9;
  for (const n of nodes) { if (!nodeOk(world, n, false)) continue; const a = Math.hypot(n.x - from.x, n.z - from.z), b = Math.hypot(n.x - to.x, n.z - to.z); if (a < bs) { bs = a; s = n; } if (b < bt) { bt = b; t = n; } }
  if (!s || !t || s === t) return null;
  const dist = new Map([[s, 0]]), prev = new Map(), open = [[0, s]], done = new Set();
  while (open.length) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [d, n] = open.splice(bi, 1)[0]; if (done.has(n)) continue; done.add(n);
    if (n === t) break;
    for (const o of neighbours(world, n, false)) {
      if (done.has(o) || Math.hypot(o.x - to.x, o.z - to.z) > maxR) continue;
      const nd = d + Math.hypot(o.x - n.x, o.z - n.z); if (nd < (dist.get(o) ?? 1e9)) { dist.set(o, nd); prev.set(o, n); open.push([nd, o]); }
    }
  }
  if (!prev.has(t)) return null;
  const pts = []; for (let n = t; n; n = prev.get(n)) pts.unshift([n.x, n.z]);
  return pts;
}
function polyAt(cv, d, out) {
  const P = cv.pts, c = cv.cum; d = clamp(d, 0, cv.len - 0.01);
  let i = 1; while (i < c.length - 1 && c[i] < d) i++;
  const k = (d - c[i - 1]) / Math.max(0.001, c[i] - c[i - 1]), a = P[i - 1], b = P[i];
  out.x = a[0] + (b[0] - a[0]) * k; out.z = a[1] + (b[1] - a[1]) * k; out.h = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
  return out;
}
const _o = { x: 0, z: 0, h: 0 };

// ------------------------------------------------------------------ layout (all plain data: JSON-safe)
function mem(k, x, z, o = {}) { return { k, x, z, dead: false, ...o }; }
function baseMembers(ctx, c, big, roof) {
  const m = [], ring = (i, n, r, a0 = 0) => { const a = a0 + (i / n) * 6.2832; return [c.x + Math.cos(a) * r, c.z + Math.sin(a) * r]; };
  for (let i = 0; i < (big ? 4 : 3); i++) m.push(mem('rifle', ...ring(i, 4, 7 + (i % 2) * 3, 0.4)));
  m.push(mem('shield', ...ring(0, 1, 12, 1.2)), mem('tech', c.x - 3, c.z + 3), mem('turret', ...ring(0, 3, 11, 0.2)), mem('turret', ...ring(1, 3, 11, 0.2)), mem('aa', ...ring(2, 3, 12, 0.2)));
  if (big) m.push(mem('turret', c.x, c.z - 13));
  m.push(roof ? mem('sniper', roof.x, roof.z, { y: roof.y }) : mem('sniper', c.x + 9, c.z - 9));
  return m;
}
function snap(ctx, x, z, r = 8) { const o = findOpenGround(ctx.world, x, z, r, 90); return o.moved < 0 ? null : { x: o.x, z: o.z }; }
function roofNear(ctx, c) {
  const t = towers(ctx.world, c, 55, 150, 12, 45, 120); if (!t.length) return null;
  const b = t[(Math.random() * t.length) | 0]; return { x: (b.min.x + b.max.x) / 2, z: (b.min.z + b.max.z) / 2, y: b.max.y };
}

// ------------------------------------------------------------------ entities
function freeEnt(ev, ctx, e) {
  const E = ev.ent, A = ctx.actors;
  E.map.delete(e.pm);
  if (e.k === 'turret' || e.k === 'aa') {
    e.alive = false; ctx.scene.remove(e.group); const i = ctx.enemies.list.indexOf(e); if (i >= 0) ctx.enemies.list.splice(i, 1);
  } else {
    const a = e; a.k = null; a.site = null;
    if (a.sh) { a.group.remove(a.sh.mesh); a.sh = null; }
    if (a.sn) { ctx.scene.remove(a.sn.beam); a.sn = null; }
    if (a.exo) { a.group.remove(a.exo); a.exo = null; }
    if (a.bossS) { a.bossS = null; a.group.scale.setScalar(1); if (E.bossBar) { E.bossBar = false; ctx.hud.hideBoss(); } }
    a.takeDamage = std(ctx, a); a.onHit = null; a.pm = null; a.riding = false; a.tc = null; a.mor = 0; a.dest = null;
    A.release(a);
  }
}
function spawnMember(ev, ctx, site, m) {
  const E = ev.ent, K = E.K, A = ctx.actors, c = cap(), D = ev.data;
  const foot = [...E.map.values()].filter((e) => FOOT.has(e.k) && !e.pm.dead).length, tur = [...E.map.values()].filter((e) => e.k === 'turret' || e.k === 'aa').length;
  let e = null;
  if (m.ride != null && (site.cv.state !== 'run' || site.cv.trucks[m.ride].st !== 'ok')) { const t = site.cv.trucks[m.ride]; polyAt(site.cv, t.fd ?? site.cv.d - t.off, _o); m.x = _o.x + rnd(-5, 5); m.z = _o.z + rnd(-5, 5); m.ride = null; }
  if (m.k === 'turret' || m.k === 'aa') {
    if (tur >= c.tur) return false;
    const y = gh(ctx, m.x, m.z);
    if (m.k === 'turret') { e = ctx.enemies.spawnTurret(_v.set(m.x, y, m.z)); e.label = 'MCG TURRET'; e.health = e.maxHealth = 120; }
    else {
      const h = makeAA(K); h.group.position.set(m.x, y, m.z); ctx.scene.add(h.group);
      e = { kind: 'aa', label: 'MCG AA LAUNCHER', group: h.group, head: h.head, lamp: h.lamp, alive: true, health: 150, maxHealth: 150, radius: 3.2, position: h.group.position, lock: 0, cd: 3, warned: false, takeDamage: null, onDeath: null };
      e.takeDamage = (amt, hit) => ctx.enemies._damage(e, amt, hit);
      e.onDeath = () => { ctx.scene.remove(e.group); ctx.fx.smoke?.(e.position.clone(), _v.set(0, 5, 0), 3, 0.4, 0.05); };
      ctx.enemies.list.push(e); h.group.position.y = y;
    }
    e.k = m.k; e.pm = m; e.site = site; E.map.set(m, e); return true;
  }
  if (m.k === 'civ') {
    const cv = A.civilian(); A.place(cv, m.x, m.z); civSet(cv, 'plead', { delay: 0 }); cv.k = 'civ'; cv.pm = m; cv.site = site; cv.threat = m.threat || 0; cv.dead = false; E.map.set(m, cv); return true;
  }
  if (FOOT.has(m.k) && foot >= c.foot && m.k !== 'sniper') return false;
  if (m.k === 'sniper' && foot >= c.foot + 1) return false;
  if (m.k === 'boss') {
    const a = A.thug({ leader: true, look: 'armored', tint: FACTION.color }); a.label = FACTION.commander;
    const hp = 560 + D.diff * 70; a.maxHealth = a.health = hp; A.place(a, m.x, m.z);
    a.group.scale.setScalar(1.75); a.exo = makeExo(K); a.group.add(a.exo); a.bhv = 'boss';
    const S = a.bossS = { shield: 280, shieldMax: 280, hpMax: hp, phase: 1, cd: 3.5, atk: null, hitT: 0 };
    a.takeDamage = (amt, hit) => {
      if (S.shield > 0) {
        S.shield -= amt; ctx.fx.sparks?.((hit || a.position).clone(), new THREE.Color(0.3, 0.85, 1));
        if (S.shield <= 0) { S.phase = 2; S.cd = 1.5; ctx.hud.banner?.('EXO-SHIELD DOWN'); SAY(ctx, 'His shield generator is gone, sir. He is angry and he is coming for you.'); ctx.mgr.ui.toast('SHIELD BROKEN', 'The commander charges the ground', 'villain'); a.exo.children[a.exo.children.length - 1].visible = false; }
        return;
      }
      ctx.enemies._damage(a, amt, hit);
    };
    a.k = 'boss'; a.pm = m; a.site = site; E.map.set(m, a); E.bossBar = true; ctx.hud.showBoss(FACTION.commander); return true;
  }
  const a = A.thug({ look: m.k === 'shield' ? 'armored' : m.k === 'tech' ? 'tech' : m.k === 'sniper' ? 'specialist' : 'merc', tint: FACTION.color });
  a.k = m.k; a.pm = m; a.site = site; a.label = { rifle: 'MCG RIFLEMAN', shield: 'MCG SHIELD TROOPER', sniper: 'MCG SNIPER', tech: 'MCG FIELD TECH' }[m.k];
  if (m.k === 'sniper') { a.maxHealth = a.health = 55; a.position.set(m.x, (m.y ?? gh(ctx, m.x, m.z)) + 1.1, m.z); const i = A.fresh.indexOf(a); if (i >= 0) A.fresh.splice(i, 1); a.sn = { st: 'idle', t: 0, cd: rnd(1, 3), beam: makeBeam(K), tx: 0, ty: 0, tz: 0 }; ctx.scene.add(a.sn.beam); setBhv(a, 'idle'); }
  else if (m.ride != null) { const t = site.cv.trucks[m.ride]; polyAt(site.cv, site.cv.d - t.off, _o); a.rideIdx = m.ride; a.position.set(_o.x, gh(ctx, _o.x, _o.z) + 2.4, _o.z); const i = A.fresh.indexOf(a); if (i >= 0) A.fresh.splice(i, 1); a.riding = true; setBhv(a, 'idle'); }
  else { A.place(a, m.x, m.z); setBhv(a, 'idle'); }
  if (m.k === 'shield') {
    a.maxHealth = a.health = 110; const sh = makeShield(K); a.group.add(sh); a.sh = { mesh: sh, hp: 150 };
    a.takeDamage = (amt, hit) => {
      const P = ctx.player.position, dx = P.x - a.position.x, dz = P.z - a.position.z, l = Math.hypot(dx, dz) || 1;
      const front = a.sh && (-Math.sin(a.group.rotation.y) * dx - Math.cos(a.group.rotation.y) * dz) / l > 0.45;
      if (front) { a.sh.hp -= amt; ctx.fx.sparks?.((hit || a.position).clone(), new THREE.Color(1, 0.8, 0.3)); if (a.sh.hp <= 0) { a.group.remove(a.sh.mesh); a.sh = null; ctx.mgr.ui.toast('SHIELD BROKEN', 'The trooper is exposed', 'villain'); } ctx.enemies._damage(a, amt * 0.08, null); return; }
      ctx.enemies._damage(a, amt, hit);
    };
  }
  if (m.k === 'tech') { a.maxHealth = a.health = 60; a.tc = { fix: 0 }; }
  a.onHit = () => { site.alert = true; };
  E.map.set(m, a); return true;
}

function memTick(ev, ctx, e, dt) {
  const P = ctx.player.position, s = e.site, D = ev.data, E = ev.ent, m = e.pm;
  if (e.k === 'civ') { civTick(ctx, e, dt); return; }
  if (e.k === 'turret') { if (!e.alive) { m.dead = true; freeEnt(ev, ctx, e); } return; }
  if (e.k === 'aa') { aaTick(ev, ctx, e, dt); if (!e.alive) { m.dead = true; freeEnt(ev, ctx, e); } return; }
  if (e.k === 'boss') { bossTick(ev, ctx, e, dt); if (!e.alive) { m.dead = true; for (const d of E.tele) d.visible = false; } return; }
  const dist = flat(e.position, P), near = dist < (e.k === 'sniper' ? 320 : 120);
  if (dist < 100 || (s.type === 'convoy' && s.cv.state !== 'run')) s.alert = true;
  if (neutral(e)) { m.dead = true; return; }
  if (e.k === 'sniper') { sniperTick(ev, ctx, e, dt); return; }
  if (e.riding) {   // sits in the truck bed, shoots when the hero is close
    const cv = s.cv, t = cv.trucks[e.rideIdx];
    if (cv.state !== 'run' || t.st !== 'ok') { e.riding = false; m.ride = null; const sx = (Math.random() < 0.5 ? -1 : 1) * rnd(3.5, 6); polyAt(cv, t.st === 'ok' ? cv.d - t.off : (t.fd ?? cv.d - t.off), _o); ctx.actors.place(e, _o.x + Math.cos(_o.h) * sx, _o.z - Math.sin(_o.h) * sx); setBhv(e, 'fight'); return; }
    const y = e.position.y; ctx.actors.thugAI(e, dt, ctx.player, dist < 90, 100); polyAt(cv, cv.d - t.off, _o); e.position.set(_o.x + Math.cos(_o.h) * (e.rideIdx ? 0.6 : -0.6), gh(ctx, _o.x, _o.z) + 2.4, _o.z); void y; return;
  }
  if (e.k === 'tech') {
    const tc = e.tc; if (s.alert && e.bhv === 'idle') { e.dest = { x: s.x, z: s.z }; setBhv(e, 'hide', { dest: { x: s.x - 4, z: s.z + 4 } }); }
    const dead = s.mem.find((q) => q.k === 'turret' && q.dead && !q.fixed);
    if (dead && e.bhv !== 'surrender' && e.bhv !== 'flee' && flat(e.position, dead) < 22) {
      tc.fix += dt; if (Math.random() < dt * 6) ctx.fx.sparks?.(_v.set(dead.x, gh(ctx, dead.x, dead.z) + 1.5, dead.z));
      if (tc.fix > 6) { tc.fix = 0; dead.dead = false; dead.fixed = true; ctx.mgr.ui.toast('TURRET RESTORED', 'Kill the field tech first', 'villain'); }
    } else if (!dead) tc.fix = 0;
    crewTick(ctx, e, dt, { origin: s, range: 90, cover: s });
    return;
  }
  if (e.k === 'shield') {
    if (near && s.alert && e.bhv === 'idle') setBhv(e, 'fight');
    ctx.actors.thugAI(e, dt, ctx.player, e.bhv === 'fight', 90);
    if (e.bhv === 'fight' && dist > 14 && !e.stun) { const dx = P.x - e.position.x, dz = P.z - e.position.z, l = Math.hypot(dx, dz) || 1, nx = e.position.x + (dx / l) * 3.2 * dt, nz = e.position.z + (dz / l) * 3.2 * dt; if (!isBlocked(ctx.world, nx, nz, 0.7)) e.position.set(nx, gh(ctx, nx, nz) + 1.1, nz); }
    return;
  }
  // rifleman: fights when the site is alerted; may radio for help once per base; wavering morale
  if (s.alert && e.bhv === 'idle') {
    if (s.type !== 'convoy' && !s.call) { s.call = true; setBhv(e, 'call', { onDone: () => reinforce(ev, ctx, s) }); } else setBhv(e, 'fight');
  }
  if (e.bhv === 'fight' && !e.mor) {
    const left = s.mem.filter((q) => (q.k === 'rifle' || q.k === 'shield') && !q.dead).length;
    if (left <= 2) { e.mor = 1; const r = Math.random(); if (r < 0.28) setBhv(e, 'surrender'); else if (r < 0.5) { setBhv(e, 'flee', { dest: { x: s.x + (e.position.x - s.x) * 14, z: s.z + (e.position.z - s.z) * 14 } }); } }
  }
  crewTick(ctx, e, dt, { origin: s, range: 115 });
}
function reinforce(ev, ctx, s) {
  if (ev.state !== 'active') return;
  for (let i = 0; i < 2; i++) { const a = rnd(0, 6.28); s.mem.push(mem('rifle', s.x + Math.cos(a) * 17, s.z + Math.sin(a) * 17, { fresh: 1 })); }
  s.alert = true; ctx.mgr.ui.toast('REINFORCEMENTS', 'MCG riflemen are coming through the gate.', 'villain');
}

// ---- sniper: rooftop, red laser that tracks (2.1 s), locks (0.55 s) then fires at the locked point
function sniperTick(ev, ctx, a, dt) {
  const P = ctx.player.position, S = a.sn, hd = _v.set(P.x, P.y + 1.4, P.z), dist = flat(a.position, P);
  a.knockV.set(0, 0, 0); a.stun = 0; a.group.rotation.y = Math.atan2(-(P.x - a.position.x), -(P.z - a.position.z));
  S.cd -= dt;
  const see = dist < 300 && !ctx.player.dead && !ctx.player.indoors && los(ctx, _w.set(a.position.x, a.position.y + 1.2, a.position.z), hd);
  const muzzle = _w.set(a.position.x, a.position.y + 1.3, a.position.z);
  if (S.st === 'idle') { S.beam.visible = false; if (see && S.cd <= 0) { S.st = 'aim'; S.t = 0; ctx.hud.alert?.('SNIPER LASER', 'crit', 1.5); audio.warning?.(); } return; }
  S.t += dt;
  if (S.st === 'aim') { S.tx = P.x; S.ty = P.y + 1; S.tz = P.z; if (!see) { S.st = 'idle'; S.cd = 1.5; S.beam.visible = false; return; } if (S.t > 2.1) { S.st = 'lock'; S.t = 0; } }
  if (S.st === 'lock' && S.t > 0.55) {
    const d2 = Math.hypot(P.x - S.tx, P.y + 1 - S.ty, P.z - S.tz);
    ctx.fx.sparks?.(muzzle.clone(), new THREE.Color(1, 0.9, 0.5));
    if (d2 < 3.2 && !ctx.player.dead) hurt(ctx, 26, a.position); else ctx.fx.sparks?.(_u.set(S.tx, S.ty, S.tz));
    S.st = 'idle'; S.cd = rnd(3.2, 4.6); S.beam.visible = false; return;
  }
  _u.set(S.tx, S.ty, S.tz); const len = _u.distanceTo(muzzle), th = S.st === 'lock' ? 0.07 : 0.035;
  S.beam.visible = true; S.beam.position.copy(muzzle); S.beam.quaternion.setFromUnitVectors(_f, _u.sub(muzzle).normalize()); S.beam.scale.set(th, th, len);
}

// ---- AA launcher: locks only above 22 m, slow homing missile
function aaTick(ev, ctx, e, dt) {
  const P = ctx.player.position, E = ev.ent, dist = Math.hypot(P.x - e.position.x, P.z - e.position.z), high = alt(ctx) > 22 && !ctx.player.indoors && !ctx.player.dead && dist < 470;
  const yaw = Math.atan2(-(P.x - e.position.x), -(P.z - e.position.z)); e.head.rotation.y += clamp(wrap(yaw - e.head.rotation.y), -dt * 1.6, dt * 1.6); e.head.rotation.x = high ? -0.5 : -0.1;
  e.cd -= dt;
  if (high && e.cd <= 0 && los(ctx, _w.set(e.position.x, e.position.y + 2, e.position.z), P)) {
    e.lock += dt; e.lamp.visible = Math.sin(e.lock * 30) > 0;
    if (!e.warned) { e.warned = true; ctx.hud.alert?.('MISSILE LOCK: DIVE OR BREAK COVER', 'crit', 2); audio.warning?.(); }
    if (e.lock >= 1.5) { e.lock = 0; e.warned = false; e.cd = 7; const ms = E.mis.find((q) => !q.live); if (ms) { ms.live = true; ms.life = 8; ms.g.visible = true; ms.g.position.set(e.position.x, e.position.y + 3.5, e.position.z); ms.v.set(0, 24, 0); audio.missileWhoosh?.(); } }
  } else { e.lock = Math.max(0, e.lock - dt * 2); e.warned = e.lock > 0.2 ? e.warned : false; e.lamp.visible = false; }
}
function missileTick(ev, ctx, dt) {
  const P = ctx.player.position;
  for (const ms of ev.ent.mis || []) {
    if (!ms.live) continue;
    ms.life -= dt;
    _u.set(P.x, P.y + 1, P.z).sub(ms.g.position); const d = _u.length(); _u.divideScalar(d || 1);
    const want = _w.copy(ms.v).normalize(); const turn = Math.min(1, dt * 0.95);   // slow turn rate: it can be out-maneuvered
    want.lerp(_u, turn).normalize(); const spd = Math.min(58, ms.v.length() + 20 * dt); ms.v.copy(want).multiplyScalar(spd);
    ms.g.position.addScaledVector(ms.v, dt); ms.g.quaternion.setFromUnitVectors(_f, want);
    if (Math.random() < dt * 30) ctx.fx.smoke?.(ms.g.position.clone(), _u.set(0, 0.5, 0), 0.7, 0.3, 0.05);
    const hit = d < 4.5 && !ctx.player.dead, wall = ctx.world.pointInSolid(ms.g.position), g = ms.g.position.y < gh(ctx, ms.g.position.x, ms.g.position.z) + 0.3;
    if (hit || wall || g || ms.life <= 0) {
      ctx.fx.explosion(ms.g.position.clone(), 1.8, false); audio.explosion?.(false);
      if (hit) hurt(ctx, 28, ms.g.position); else if (flat(ms.g.position, P) < 9 && Math.abs(ms.g.position.y - P.y) < 8) hurt(ctx, 10, ms.g.position);
      ms.live = false; ms.g.visible = false;
    }
  }
}

// ---- commander in exo-armor: shield, slam, barrage, reinforcements
function bossTick(ev, ctx, a, dt) {
  const S = a.bossS, P = ctx.player.position, E = ev.ent, dist = flat(a.position, P);
  if (!S) return;
  if (!a.alive) return;
  const exoRing = a.exo?.children[a.exo.children.length - 1]; if (exoRing && S.shield > 0) { exoRing.rotation.z += dt * 2; exoRing.material.opacity = 0.12 + 0.12 * (S.shield / S.shieldMax); }
  const ph = S.phase === 3 ? 3 : S.shield > 0 ? 1 : 2;
  if (a.health / S.hpMax < 0.35 && S.phase < 3 && S.shield <= 0) { S.phase = 3; S.cd = 1.2; ctx.hud.banner?.('COMMANDER ENRAGED'); SAY(ctx, 'Rane is calling everything he has left, sir.'); for (let i = 0; i < 2; i++) { const q = rnd(0, 6.28); a.site.mem.push(mem('rifle', a.position.x + Math.cos(q) * 16, a.position.z + Math.sin(q) * 16, { fresh: 1 })); } }
  ctx.hud.setBoss(Math.max(0, S.shield + a.health) / (S.shieldMax + S.hpMax));
  const spd = S.phase === 3 ? 6.4 : 4.4, dx = P.x - a.position.x, dz = P.z - a.position.z, l = Math.hypot(dx, dz) || 1;
  if (!S.atk) {
    if (l > 22 && !a.stun) { const nx = a.position.x + (dx / l) * spd * dt, nz = a.position.z + (dz / l) * spd * dt; if (!isBlocked(ctx.world, nx, nz, 1.2)) a.position.set(nx, gh(ctx, nx, nz) + 1.1, nz); }
    ctx.actors.thugAI(a, dt, ctx.player, dist < 130, 140); if (S.phase === 3) ctx.actors.thugAI(a, dt, ctx.player, dist < 130, 140);
    S.cd -= dt;
    if (S.cd <= 0 && ph >= 2 && !ctx.player.dead) { S.atk = { k: S.phase === 3 && Math.random() < 0.55 ? 'barrage' : 'slam', t: 0, pts: [] }; const A = S.atk; if (A.k === 'slam') A.pts.push([P.x, P.z, 9]); else for (let i = 0; i < 3; i++) A.pts.push([P.x + ctx.player.velocity.x * (0.4 + i * 0.35) + rnd(-6, 6), P.z + ctx.player.velocity.z * (0.4 + i * 0.35) + rnd(-6, 6), 5.5]); ctx.hud.alert?.(A.k === 'slam' ? 'GROUND SLAM' : 'ROCKET BARRAGE', 'warn', 1.4); }
    return;
  }
  const A = S.atk; A.t += dt; a.group.rotation.y = Math.atan2(-dx, -dz);
  const wind = A.k === 'slam' ? 1.2 : 1.5;
  A.pts.forEach((p, i) => { const d = E.tele[i]; if (!d) return; d.visible = A.t < wind + 0.1; d.position.set(p[0], gh(ctx, p[0], p[1]) + 0.35, p[1]); d.scale.set(p[2], 1, p[2]); });
  if (A.t >= wind && !A.done) {
    A.done = true;
    for (const p of A.pts) {
      _w.set(p[0], gh(ctx, p[0], p[1]) + 1, p[1]); ctx.fx.explosion(_w.clone(), A.k === 'slam' ? 2.2 : 1.5, false); ctx.fx.dust?.(_w.clone(), 2); ctx.havoc?.blast(_w.clone(), p[2] + 3, 90, 18);
      if (!ctx.player.dead && Math.hypot(P.x - p[0], P.z - p[1]) < p[2] && P.y - _w.y < 7) { hurt(ctx, A.k === 'slam' ? 24 : 15, _w); _u.set(P.x - p[0], 0.5, P.z - p[1]).normalize(); ctx.player.velocity.addScaledVector(_u, 22); }
    }
    ctx.player.shake = Math.max(ctx.player.shake || 0, 0.7);
  }
  if (A.t > wind + 0.7) { S.atk = null; S.cd = S.phase === 3 ? 2.6 : 4.2; for (const d of E.tele) d.visible = false; }
}

// ---- gunship
function spawnHeli(ev, ctx, x, z) {
  const E = ev.ent, h = makeHeli(E.K), y = gh(ctx, x, z) + 75;
  h.group.position.set(x, y, z); ctx.scene.add(h.group);
  const e = { kind: 'heli', label: 'MCG GUNSHIP', group: h.group, h, alive: true, health: 380, maxHealth: 380, radius: 6.5, position: h.group.position, vel: new THREE.Vector3(), ang: rnd(0, 6.28), dir: Math.random() < 0.5 ? 1 : -1, fireT: rnd(2.5, 4.5), burst: 0, bT: 0, st: 'patrol', cv: null, em: null, done: false, smokeT: 0 };
  e.takeDamage = (amt, hit) => ctx.enemies._damage(e, amt, hit);
  e.onDeath = () => { e.st = 'crash'; e.cv = { vy: -2, spin: rnd(2, 4) * e.dir }; e.h.cone.visible = false; ctx.hud.alert?.('GUNSHIP DOWN', 'warn', 1.6); };
  ctx.enemies.list.push(e); E.air.push(e); return e;
}
function heliTick(ev, ctx, e, dt) {
  const P = ctx.player.position, p = e.position, H = e.h, post = ev.pos;
  H.rotor.rotation.y += dt * (e.st === 'crash' ? 12 : 34); H.tail.rotation.x += dt * 50;
  if (audio.ctx) { if (!e.em) e.em = audio.createEmitter('heli'); e.em?.set(p, 1); }
  if (e.st === 'crash') {
    e.cv.vy -= 26 * dt; p.y += e.cv.vy * dt; e.group.rotation.y += e.cv.spin * dt; e.group.rotation.z += 1.1 * dt; e.group.rotation.x = 0.35;
    e.smokeT -= dt; if (e.smokeT <= 0) { e.smokeT = 0.12; ctx.fx.smoke?.(p.clone(), _v.set(0, 3, 0), 2, 0.5, 0.05); }
    if (p.y < gh(ctx, p.x, p.z) + 2 || ctx.world.pointInSolid(p)) {
      ctx.fx.explosion(p.clone(), 3.5, true); ctx.fx.debris?.(p.clone(), 2); ctx.havoc?.blast(p.clone(), 22, 110, 24); audio.explosion?.(true);
      ctx.player.shake = Math.max(ctx.player.shake || 0, 0.6 * Math.max(0, 1 - flat(p, P) / 200));
      e.done = true; e.group.visible = false; ctx.scene.remove(e.group); e.em?.stop?.(); e.em = null;
    }
    return;
  }
  const dist = flat(p, P), eng = dist < 430 && !ctx.player.dead && !ctx.player.indoors;
  let tx, tz, ty, sp;
  if (eng) { e.ang += dt * 0.38 * e.dir; tx = P.x + Math.cos(e.ang) * 95; tz = P.z + Math.sin(e.ang) * 95; ty = Math.max(P.y + 14, gh(ctx, tx, tz) + 38); sp = 30; }
  else { e.ang += dt * 0.12 * e.dir; tx = post.x + Math.cos(e.ang) * 150; tz = post.z + Math.sin(e.ang) * 150; ty = gh(ctx, tx, tz) + 62; sp = 17; }
  _v.set(tx - p.x, (ty - p.y) * 0.8, tz - p.z); const dl = _v.length(); if (dl > sp) _v.multiplyScalar(sp / dl);
  e.vel.lerp(_v, Math.min(1, dt * 1.4)); p.addScaledVector(e.vel, dt);
  const sh = ctx.world.supportHeight(p.x + e.vel.x * 1.5, p.z + e.vel.z * 1.5); if (p.y < sh + 12) p.y += (sh + 12 - p.y) * Math.min(1, dt * 3);
  const want = eng ? Math.atan2(-(P.x - p.x), -(P.z - p.z)) : Math.atan2(-e.vel.x, -e.vel.z); e.group.rotation.y += clamp(wrap(want - e.group.rotation.y), -dt * 1.5, dt * 1.5);
  e.group.rotation.x = 0.1 * clamp(e.vel.length() / 30, 0, 1); e.group.rotation.z = THREE.MathUtils.lerp(e.group.rotation.z, clamp(-(e.vel.x * Math.cos(e.group.rotation.y) - e.vel.z * Math.sin(e.group.rotation.y)) * 0.01, -0.25, 0.25), Math.min(1, dt * 3));
  if (e.health < e.maxHealth * 0.3) { e.smokeT -= dt; if (e.smokeT <= 0) { e.smokeT = 0.2; ctx.fx.smoke?.(p.clone(), _v.set(0, 2, 0), 1.4, 0.4, 0.05); } }
  if (eng) {
    e.fireT -= dt;
    const tele = e.fireT < 0.9 && e.fireT > 0; H.cone.visible = tele || e.burst > 0; H.lamp.visible = tele ? Math.sin(e.fireT * 40) > 0 : true;
    if (e.fireT < 0.9 && !e.warn) { e.warn = true; ctx.hud.alert?.('GUNSHIP LOCKED ON', 'warn', 1.2); }
    if (e.fireT <= 0) { e.burst = 6; e.bT = 0; e.fireT = rnd(4.6, 6.5); e.warn = false; }
    if (e.burst > 0) { e.bT -= dt; if (e.bT <= 0) { e.bT = 0.12; e.burst--; const d = _w.copy(P).addScaledVector(ctx.player.velocity, dist / 140).sub(p).normalize(); d.x += rnd(-0.05, 0.05); d.y += rnd(-0.05, 0.05); ctx.enemies.fireShot(_u.copy(p).addScaledVector(d, 4), d, 140, 5); } }
  } else H.cone.visible = false;
}

// ------------------------------------------------------------------ convoys
function truckEnt(ev, ctx, cv, t, i) {
  const car = ctx.actors.car('military'); car.label = 'MCG TRANSPORT'; car.maxHealth = car.health = 620; car.speed = 0;
  if (t.st === 'dis') car.health = 150;
  car.onHit = () => { if (car.alive && car.health < car.maxHealth * 0.4 && t.st === 'ok') disableTruck(ev, ctx, cv, t, car); };
  car.tk = t; car.cvi = cv.i; ev.ent.cars.push(car); t.ent = car;
  if (t.st === 'wreck') { car.alive = false; const k = ctx.enemies.list.indexOf(car); if (k >= 0) ctx.enemies.list.splice(k, 1); car.group.children[0].material = car.group.children[1].material; }
  void i; return car;
}
function disableTruck(ev, ctx, cv, t, car) {
  t.st = 'dis'; t.fd = cv.d - t.off; car.speed = 0;
  ctx.fx.smoke?.(car.position.clone(), _v.set(0, 4, 0), 3, 0.5, 0.05);
  if (t === cv.trucks[0]) { ctx.hud.jarvis('Lead transport is crippled. The convoy is dead in the road.'); }
}
function convoyTick(ev, ctx, dt) {   // kinematics: runs every tick, spawned or not
  const D = ev.data;
  for (const cv of D.cv) {
    if (cv.state === 'run' || cv.state === 'halt') {
      const lead = cv.trucks[0];
      if (cv.state === 'run' && (lead.st !== 'ok')) cv.state = 'halt';
      cv.v += ((cv.state === 'halt' ? 0 : SPEED) - cv.v) * Math.min(1, dt * (cv.state === 'halt' ? 1.6 : 0.8));
      cv.d += cv.v * dt;
      if (cv.state === 'halt' && cv.v < 0.4) { cv.state = 'stopped'; cv.v = 0; ctx.mgr.ui.toast('CONVOY HALTED', 'The riders dismount and fight', 'villain'); for (const t of cv.trucks) if (t.st === 'ok') { t.st = 'dis'; t.fd = cv.d - t.off; } for (const m of ev.ent.siteMap[cv.site].mem) if (m.ride != null) { polyAt(cv, cv.trucks[m.ride].fd ?? cv.d - cv.trucks[m.ride].off, _o); m.x = _o.x + rnd(-5, 5); m.z = _o.z + rnd(-5, 5); if (!ev.ent.map.has(m)) m.ride = null; } }
      if (cv.d >= cv.len - 28 && cv.state === 'run') {
        cv.state = 'arrived'; D.arrived++; ctx.mgr.ui.toast('CONVOY AT THE POST', 'MCG reinforcements dismount at the command post', 'villain');
        const post = ev.ent.siteMap.post, S = ev.ent.siteMap[cv.site];
        for (const m of S.mem) if (!m.dead && m.ride != null) { const e = ev.ent.map.get(m); if (e) freeEnt(ev, ctx, e); m.ride = null; m.x = post.x + rnd(-14, 14); m.z = post.z + rnd(-14, 14); post.mem.push(m); }
        S.mem = S.mem.filter((m) => !post.mem.includes(m));
        for (const t of cv.trucks) if (t.ent) { const k = ev.ent.cars.indexOf(t.ent); if (k >= 0) ev.ent.cars.splice(k, 1); ctx.actors.release(t.ent); t.ent = null; }
        for (const t of cv.trucks) t.st = 'gone';
      }
    }
  }
}
function carsTick(ev, ctx, dt) {
  const D = ev.data, P = ctx.player.position, E = ev.ent;
  for (const cv of D.cv) {
    if (cv.state === 'arrived') continue;
    cv.trucks.forEach((t, i) => {
      polyAt(cv, t.st === 'ok' ? cv.d - t.off : (t.fd ?? cv.d - t.off), _o); t.x = _o.x; t.z = _o.z; t.h = _o.h;
      const d = Math.hypot(_o.x - P.x, _o.z - P.z);
      if (!t.ent && d < SR) truckEnt(ev, ctx, cv, t, i);
      else if (t.ent && d > DR) { const k = E.cars.indexOf(t.ent); if (k >= 0) E.cars.splice(k, 1); t.ent.onHit = null; ctx.actors.release(t.ent); t.ent = null; }
      const car = t.ent; if (!car) return;
      if (!car.alive && t.st !== 'wreck') { t.st = 'wreck'; if (cv.trucks[0] === t) cv.state = cv.state === 'run' ? 'halt' : cv.state; ctx.fx.explosion(car.position.clone(), 2, false); }
      const y = gh(ctx, _o.x, _o.z) + 1.4; car.position.set(_o.x, y, _o.z);
      car.group.rotation.y += clamp(wrap(_o.h - car.group.rotation.y), -dt * 3, dt * 3); car.heading = car.group.rotation.y;
      if (t.st === 'dis' && Math.random() < dt * 3) ctx.fx.smoke?.(car.position.clone(), _v.set(0, 3, 0), 1.6, 0.4, 0.05);
    });
  }
}

// ------------------------------------------------------------------ sites: lazy spawn by distance
function siteCenter(ev, s) {
  if (s.type === 'convoy') { polyAt(s.cv, s.cv.d - 6, _o); return { x: _o.x, z: _o.z }; }
  return s;
}
function siteTick(ev, ctx, dt) {
  const E = ev.ent, K = E.K, P = ctx.player.position, D = ev.data;
  const sites = Object.values(E.siteMap).filter((s) => s.on).map((s) => ({ s, d: flat(siteCenter(ev, s), P) })).sort((a, b) => a.d - b.d);
  for (const { s, d } of sites) {
    if (d < SR) {
      if (s.type !== 'convoy' && !s.props) { s.props = makeBaseProps(K, ctx.scene, (x, z) => gh(ctx, x, z), s.x, s.z, s.ang || 0, s.type === 'post' ? 17 : 15, [2, 7]); }
      for (const m of s.mem) if (!m.dead && !E.map.has(m)) { if (m.k === 'boss' && D.stage !== 'command') continue; if (!spawnMember(ev, ctx, s, m)) { if (FOOT.has(m.k)) break; } }
    } else if (d > DR) {
      for (const m of s.mem) { const e = E.map.get(m); if (e) { if (e.k === 'civ') m.threat = e.threat; freeEnt(ev, ctx, e); } }
      if (s.props) { for (const o of s.props) ctx.scene.remove(o); s.props = null; }
    }
  }
  for (const e of [...E.map.values()]) memTick(ev, ctx, e, dt);
  // civilians held at a base: lost when soldiers camp on them while the hero is away
  for (const s of Object.values(E.siteMap)) {
    if (s.type !== 'base' || s.retaken || !s.on) continue;
    for (const m of s.mem) {
      if (m.k !== 'civ' || m.dead) continue;
      const c = E.map.get(m); if (!c) continue;
      const away = flat(c.position, P) > 55; let near = false;
      for (const q of E.map.values()) if (q.alive && q.k && q.k !== 'civ' && FOOT.has(q.k) && flat(q.position, c.position) < 30) { near = true; break; }
      c.threat = near && away ? c.threat + dt : Math.max(0, c.threat - dt);
      if (c.threat > 22) { m.dead = true; m.lost = true; D.civLost++; ev.stats.civLost++; ctx.fx.explosion(c.position.clone(), 0.8, false); freeEnt(ev, ctx, c); ctx.mgr.setObj(ev, 'clean', { text: 'No detainee lost (lost ' + D.civLost + ')' }); ctx.mgr.ui.toast('DETAINEE LOST', 'MCG executed a hostage', 'villain'); }
    }
  }
}

// ------------------------------------------------------------------ type
function nearestIn(list, P) { let b = null, bd = 1e9; for (const o of list) { const d = Math.hypot(o.x - P.x, o.z - P.z); if (d < bd) { bd = d; b = o; } } return b; }

export default registerType({
  id: 'paramilitary', name: 'PARAMILITARY OPERATION', category: 'villain', scale: 'large', spawnable: false, cooldown: 2400,
  par: 600, radius: 420, abandonR: 2600, difficulty: 3,
  rewards: { credits: 1300, components: 14, database: 'meridian_operation_files', achievement: 'meridian_breaker' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(ev.rewards.credits * (form === 'partial' ? 0.5 : 1)) }; },

  create(ev, ctx) {
    const W = ctx.world, post = snap(ctx, ev.pos.x, ev.pos.z, 8) || { x: ev.pos.x, z: ev.pos.z };
    ev.pos.set(post.x, gh(ctx, post.x, post.z), post.z); ev.mpos.set(post.x, ev.pos.y + 12, post.z); ev.region = regionOf(post.x, post.z);
    const th = Math.random() * 6.28, sites = [], cv = [];
    // two bases ~250 m out, roughly opposite; two convoys enter from the other quadrants
    for (let i = 0; i < 2; i++) {
      const a = th + i * Math.PI + rnd(-0.4, 0.4), r = rnd(220, 290), c = snap(ctx, post.x + Math.cos(a) * r, post.z + Math.sin(a) * r, 8) || { x: post.x + Math.cos(a) * r, z: post.z + Math.sin(a) * r };
      sites.push({ id: 'b' + i, type: 'base', x: c.x, z: c.z, ang: a, on: false, alert: false, call: false, retaken: false, hold: 0, mem: [...baseMembers(ctx, c, ev.difficulty >= 4, roofNear(ctx, c)), mem('civ', c.x - 5, c.z - 4), mem('civ', c.x - 6, c.z - 2)] });
    }
    sites.push({ id: 'post', type: 'post', x: post.x, z: post.z, ang: th + 1.2, on: false, alert: false, call: false, mem: [mem('rifle', post.x + 6, post.z + 5), mem('rifle', post.x - 6, post.z + 5), mem('rifle', post.x + 2, post.z - 8), mem('shield', post.x, post.z + 12), mem('tech', post.x - 4, post.z - 3), mem('turret', post.x + 12, post.z), mem('turret', post.x - 12, post.z + 2), mem('aa', post.x + 3, post.z + 14), mem('sniper', post.x - 9, post.z - 9), mem('boss', post.x, post.z - 4)] });
    const rf = roofNear(ctx, post); if (rf) { const sn = sites[2].mem.find((m) => m.k === 'sniper'); sn.x = rf.x; sn.z = rf.z; sn.y = rf.y; }
    const used = [];
    for (let i = 0; i < 2; i++) {
      let route = null;
      for (let tries = 0; tries < 14 && !route; tries++) {
        const a = th + Math.PI / 2 + i * Math.PI + rnd(-0.7, 0.7), r = rnd(620, 820), from = { x: post.x + Math.cos(a) * r, z: post.z + Math.sin(a) * r };
        if (used.some((u) => Math.abs(wrap(u - a)) < 1.2)) continue;
        const rt = roadRoute(W, from, post, 1500); if (rt && rt.length > 3) { let L = 0; for (let k = 1; k < rt.length; k++) L += Math.hypot(rt[k][0] - rt[k - 1][0], rt[k][1] - rt[k - 1][1]); if (L > 380 && L < 1700) { route = rt; used.push(a); } }
      }
      if (!route) { const a = th + Math.PI / 2 + i * Math.PI, f = [post.x + Math.cos(a) * 560, post.z + Math.sin(a) * 560]; route = [f, [post.x, post.z]]; }   // straight run when the grid offers no path
      const cum = [0]; for (let k = 1; k < route.length; k++) cum.push(cum[k - 1] + Math.hypot(route[k][0] - route[k - 1][0], route[k][1] - route[k - 1][1]));
      const c = { i, pts: route, cum, len: cum[cum.length - 1], d: 0, v: 0, state: 'wait', site: 'c' + i, trucks: [{ off: 0, st: 'ok' }, { off: 17, st: 'ok' }] };
      cv.push(c);
      sites.push({ id: 'c' + i, type: 'convoy', on: false, alert: false, mem: [mem('rifle', 0, 0, { ride: 0 }), mem('rifle', 0, 0, { ride: 0 }), mem('rifle', 0, 0, { ride: 1 }), mem('rifle', 0, 0, { ride: 1 })] });
    }
    ev.data = { stage: 'warn', goAt: ctx.mgr.time + WARN, diff: ev.difficulty, sites, cv, arrived: 0, civLost: 0, air: { total: 0 }, result: null, t: 0, retaken: 0, stopped: 0, flee: false };
    ev.desc = `${FACTION.name} has seized a district: convoys, fortified bases, gunships and a commander in exo-armor. Break the occupation.`;
    ev.objectives = [{ id: 'prep', text: 'Brace: convoys arrive in ' + WARN + ' s', progress: '' }];
    ev.expireAt = 1e12; ev.stats.collateral = 0;
  },
  restore(ev) { ev.data.dead = true; },

  spawn(ev, ctx) {
    const E = ev.ent, K = acquireKit();
    E.K = K; E.map = new Map(); E.cars = []; E.air = []; E.siteMap = {}; E.mis = []; E.tele = [];
    for (const s of ev.data.sites) { E.siteMap[s.id] = s; if (s.type === 'convoy') s.cv = ev.data.cv[+s.id.slice(1)]; }
    for (let i = 0; i < 3; i++) { const g = makeMissile(K); ctx.scene.add(g); E.mis.push({ g, live: false, v: new THREE.Vector3(), life: 0 }); }
    for (let i = 0; i < 3; i++) { const d = makeDisc(K); ctx.scene.add(d); E.tele.push(d); }
  },
  despawn(ev, ctx) {
    const E = ev.ent; if (!E.K) return;
    for (const e of [...E.map.values()]) freeEnt(ev, ctx, e);
    for (const s of Object.values(E.siteMap)) { if (s.props) { for (const o of s.props) ctx.scene.remove(o); s.props = null; } }
    for (const c of E.cars) { c.onHit = null; ctx.actors.release(c); c.tk && (c.tk.ent = null); }
    for (const e of E.air) { e.alive = false; ctx.scene.remove(e.group); e.em?.stop?.(); const i = ctx.enemies.list.indexOf(e); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    for (const m of E.mis) ctx.scene.remove(m.g);
    for (const d of E.tele) ctx.scene.remove(d);
    if (E.bossBar) { E.bossBar = false; ctx.hud.hideBoss(); }
    E.cars = []; E.air = []; E.mis = []; E.tele = []; E.map.clear(); E.siteMap = {};
    for (const t of ev.data.cv || []) for (const tr of t.trucks) tr.ent = null;
    releaseKit(); E.K = null;
  },
  onEnd(ev, ctx) { if (ev.ent.bossBar) { ev.ent.bossBar = false; ctx.hud.hideBoss(); } },

  activate(ev, ctx) {
    const D = ev.data; if (D.stage !== 'warn') return;
    D.stage = 'convoys'; D.t = 0;
    for (const cv of D.cv) cv.state = 'run';
    for (const s of D.sites) if (s.type === 'convoy') s.on = true;
    ev.objectives = [
      { id: 'convoys', text: 'Halt both MCG convoys (disable the lead truck)', progress: '0/2' },
      { id: 'bases', text: 'Retake the two occupied bases', progress: '0/2' },
      { id: 'air', text: 'Shoot down the gunships and cover drones', progress: '' },
      { id: 'boss', text: 'Take down ' + FACTION.commander, progress: '' },
      { id: 'stopped', text: 'Stop both convoys before they reach the post', optional: true },
      { id: 'clean', text: 'No detainee lost', optional: true },
      { id: 'fast', text: 'Finish within 600 s', optional: true },
    ];
    ctx.hud.banner?.(FACTION.name); ctx.hud.alert?.('PARAMILITARY OPERATION', 'crit', 3);
    SAY(ctx, `${FACTION.short} convoys are rolling into the district on two routes, sir. Disable the lead trucks before they reach the command post.`);
    scareCrowd(ctx, ev.pos, 240);
    bus.emit('bigevent:assist', { id: ev.type, pos: { x: ev.pos.x, y: ev.pos.y, z: ev.pos.z } });
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, P = ctx.player.position;
    if (D.dead) { m.cancel(ev, 'lost on reload'); return; }
    if (D.stage === 'warn') {
      const left = Math.ceil(D.goAt - m.time);
      m.setObj(ev, 'prep', { text: `Brace: convoys arrive in ${Math.max(0, left)} s` });
      if (left <= 0 && !ctx.player.dead) { if (!ev.spawned) m._spawn(ev); m.activate(ev); }
      return;
    }
    if (!ev.spawned || ev.state !== 'active' || !E.K || D.stage === 'done') return;
    D.t += dt;
    if (ctx.player.dead) { this.end(ev, ctx, 'lost'); return; }
    convoyTick(ev, ctx, dt);
    const stopped = D.cv.filter((c) => c.state === 'stopped').length, arrived = D.arrived;
    ev.stats.collateral = ev.stats.collateral || 0;
    // ---- stage machine
    if (D.stage === 'convoys') {
      m.setObj(ev, 'convoys', { progress: `${stopped}/2` });
      const tgt = nearestIn(D.cv.filter((c) => c.state === 'run' || c.state === 'halt').map((c) => { polyAt(c, c.d, _o); return { x: _o.x, z: _o.z }; }), P);
      if (tgt) ev.mpos.set(tgt.x, gh(ctx, tgt.x, tgt.z) + 14, tgt.z);
      if (D.cv.every((c) => c.state === 'stopped' || c.state === 'arrived')) {
        if (!arrived) m.setObj(ev, 'stopped', { done: true });
        m.setObj(ev, 'convoys', { done: true, progress: `${stopped}/2` });
        D.stage = 'bases'; for (const s of D.sites) if (s.type === 'base') s.on = true;
        ctx.hud.banner?.('OCCUPIED BASES'); SAY(ctx, 'Convoys are dealt with. Two fortified bases are holding the district: AA launchers, turrets, a sniper on a roof. Stay low near the launchers.');
        m.ui.toast('PHASE 2', 'Retake the occupied bases', 'villain');
      }
    } else if (D.stage === 'bases') {
      let n = 0;
      for (const s of D.sites) {
        if (s.type !== 'base') continue;
        if (s.retaken) { n++; continue; }
        const live = s.mem.filter((q) => q.k !== 'civ' && !q.dead).length, near = flat(s, P) < 13;
        if (!live) { s.hold = near ? s.hold + dt : Math.max(0, s.hold - dt * 0.4); if (s.hold >= 4) this.retake(ev, ctx, s); }
        else s.hold = 0;
      }
      D.retaken = n; m.setObj(ev, 'bases', { progress: `${n}/2` });
      const cand = D.sites.filter((s) => s.type === 'base' && !s.retaken), t = nearestIn(cand, P);
      if (t) { ev.mpos.set(t.x, gh(ctx, t.x, t.z) + 14, t.z); const live = t.mem.filter((q) => q.k !== 'civ' && !q.dead).length; m.setObj(ev, 'bases', { text: live ? `Retake the two occupied bases (${live} defenders on the nearest)` : 'Base clear: hold beside the flag to retake it' }); }
      if (n >= 2) { m.setObj(ev, 'bases', { done: true }); this.toAir(ev, ctx); }
    } else if (D.stage === 'air') {
      const heli = E.air.filter((e) => e.kind === 'heli'), dr = E.air.filter((e) => e.kind === 'drone');
      const down = heli.filter((e) => !e.alive).length + dr.filter((e) => !e.alive).length, tot = heli.length + dr.length, crashing = heli.some((e) => e.st === 'crash' && !e.done);
      m.setObj(ev, 'air', { progress: `${down}/${tot}` });
      const alive = E.air.find((e) => e.alive); if (alive) ev.mpos.set(alive.position.x, alive.position.y, alive.position.z); else ev.mpos.set(ev.pos.x, ev.pos.y + 14, ev.pos.z);
      if (down >= tot && !crashing) { m.setObj(ev, 'air', { done: true }); D.stage = 'command'; E.siteMap.post.on = true; ctx.hud.banner?.('COMMAND POST'); SAY(ctx, `Air cover is gone. ${FACTION.commander} is at the command post in exo-armor, sir. Break his shield, then keep moving.`); m.ui.toast('PHASE 4', FACTION.commander + ' is at the command post', 'villain'); }
    } else if (D.stage === 'command') {
      const bm = E.siteMap.post.mem.find((q) => q.k === 'boss'), be = E.map.get(bm);
      ev.mpos.set(ev.pos.x, ev.pos.y + 14, ev.pos.z);
      if (be?.bossS) m.setObj(ev, 'boss', { progress: be.bossS.shield > 0 ? 'shield ' + Math.round(be.bossS.shield / be.bossS.shieldMax * 100) + '%' : 'hull ' + Math.round(be.health / be.bossS.hpMax * 100) + '%' });
      if (bm.dead) { m.setObj(ev, 'boss', { done: true }); if (!D.civLost) m.setObj(ev, 'clean', { done: true }); if (D.t <= 600) m.setObj(ev, 'fast', { done: true }); this.end(ev, ctx, 'won'); return; }
    }
    if (D.t > LIMIT) this.end(ev, ctx, D.stage === 'command' || D.retaken >= 1 ? 'partial' : 'lost');
  },

  retake(ev, ctx, s) {
    s.retaken = true; const E = ev.ent, D = ev.data;
    let saved = 0;
    for (const m of s.mem) if (m.k === 'civ' && !m.dead) { m.dead = true; m.freed = true; saved++; const c = E.map.get(m); if (c) civSet(c, 'cheer'); }
    ev.stats.civSaved += saved;
    if (s.props) for (const o of s.props) if (o.children?.length) o.visible = false;   // the MCG banner comes down
    ctx.fx.ring?.(_v.set(s.x, gh(ctx, s.x, s.z) + 1, s.z), 1.2);
    ctx.mgr.ui.toast('BASE RETAKEN', saved ? `${saved} detainees freed` : 'The MCG flag comes down', 'villain'); void D;
    if (s.retaken && ev.data.retaken < 1) SAY(ctx, 'One base is ours, sir.');
  },
  toAir(ev, ctx) {
    const D = ev.data, E = ev.ent, c = cap(); D.stage = 'air';
    const nh = Math.min(c.heli, 1 + (ev.difficulty >= 3 ? 1 : 0)), nd = Math.min(c.drone, 3 + ev.difficulty);
    for (let i = 0; i < nh; i++) { const a = (i / Math.max(1, nh)) * 6.28 + 1; spawnHeli(ev, ctx, ev.pos.x + Math.cos(a) * 230, ev.pos.z + Math.sin(a) * 230); }
    for (let i = 0; i < nd; i++) { const a = rnd(0, 6.28), r = rnd(30, 90), d = ctx.enemies.spawnDrone(new THREE.Vector3(ev.pos.x + Math.cos(a) * r, ev.pos.y + 55 + rnd(0, 40), ev.pos.z + Math.sin(a) * r)); d.label = 'MCG DRONE'; E.air.push(d); }
    D.air.total = nh + nd;
    ctx.mgr.setObj(ev, 'air', { progress: `0/${nh + nd}` });
    ctx.hud.banner?.('AIR COVER'); ctx.hud.alert?.('GUNSHIPS INBOUND', 'crit', 3);
    SAY(ctx, `Both bases are ours, so ${FACTION.short} is scrambling gunships and drones over the post. Keep moving, and watch for the red laser from the rooftops.`);
    ctx.mgr.ui.toast('PHASE 3', 'Gunships and drones scramble', 'villain');
  },

  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent; if (!E.K || D.stage === 'warn' || D.stage === 'done') return;
    carsTick(ev, ctx, dt);
    siteTick(ev, ctx, dt);
    missileTick(ev, ctx, dt);
    for (const e of E.air) if (e.kind === 'heli' && !e.done) heliTick(ev, ctx, e, dt);   // drones run on the engine's own AI
  },

  end(ev, ctx, result) {
    const m = ctx.mgr, D = ev.data, E = ev.ent; if (D.result) return; D.result = result; D.stage = 'done';
    // whoever is left stands down: weapons systems blow, riflemen surrender, the air cover is called off
    for (const e of [...E.map.values()]) { if (e.k === 'turret' || e.k === 'aa') { e.health = 0; e.alive = false; ctx.fx.explosion(e.position.clone(), 1.2, false); } else if (FOOT.has(e.k) && e.alive && result === 'won') setBhv(e, 'surrender'); }
    for (const e of E.air) if (e.alive || (e.st === 'crash' && !e.done)) { e.alive = false; e.done = true; ctx.fx.explosion(e.position.clone(), e.kind === 'heli' ? 2.5 : 1.2, false); ctx.scene.remove(e.group); e.em?.stop?.(); e.em = null; }
    this.onEnd(ev, ctx);
    if (result === 'lost') m.fail(ev, 'operation succeeds');
    else m.complete(ev, result === 'partial' ? 'partial' : 'commander down');
  },
  onComplete(ev, form, st, ctx) { SAY(ctx, form === 'partial' ? `${FACTION.commander} slipped away by air, sir. The occupation is broken, but he will regroup.` : `${FACTION.commander} is down and the occupation has collapsed, sir. I am filing the operation files.`); },
  onFail(ev, reason, ctx) { SAY(ctx, `${FACTION.short} holds the district, sir. Fall back and regroup.`); },
});

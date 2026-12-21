// ---------------------------------------------------------------------------
// Wanted AirForce — helicopter behaviours (police spotter, attack, troop transport, SHIELD hybrid).
//   think (reduced rate when far) decides goal/look/light + weapons; move integrates every frame.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { findOpenGround } from '../events/crime/ground.js';
import { rnd, clamp, wrap, flat, V, floorAhead } from './air_util.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), DOWN = new THREE.Vector3(0, -1, 0);
const SENSE = { police: 560, attack: 400, troop: 350, shield: 420 };

export function heliSpawnInit(af, u) {
  const P = af.P, sys = af.sys;
  _a.set(P.x - u.pos.x, 0, P.z - u.pos.z).normalize();
  u.vel.copy(_a).multiplyScalar(22); u.group.rotation.y = Math.atan2(-_a.x, -_a.z);
  u.cyc = Math.random() < 0.5 ? 0 : 1; u.flipT = rnd(8, 14); u.si = Math.floor(Math.random() * 3); u.dwell = 0; u.k = 0; u.margin = 16;
  u.agil = u.type === 'police' ? 1.5 : 1.2;
  if (u.type === 'troop' || u.type === 'shield') { u.st = 'in'; u.dropped = false; u.lz = null; u.dropT = 0; if (sys.level >= 4 && u.e.wanted) u.e.wanted.faction = 'shield'; }
  else u.st = 'in';
  if (u.type === 'attack') u.fireT = rnd(3, 5);
}

// ---- landing zone for the troop heli: open ground near lastKnown, out of the player's immediate fire
function pickLZ(af, u) {
  const sys = af.sys, world = af.world, P = af.P, L = sys.lastKnown;
  let best = null, bs = -1e9;
  for (let i = 0; i < 7; i++) {
    const a = Math.random() * 6.283, d = rnd(70, 140);
    const o = findOpenGround(world, L.x + Math.cos(a) * d, L.z + Math.sin(a) * d, 7, 30, false, {});
    if (!o || o.moved < 0) continue;
    const g = world.groundHeight(o.x, o.z), dp = Math.hypot(o.x - P.x, o.z - P.z);
    _a.set(o.x, g + 4, o.z); _b.set(P.x, P.y, P.z);
    const hidden = sys.los ? !sys.los(_a, _b) : false;
    const score = (hidden ? 60 : 0) + Math.min(dp, 120) - Math.abs(Math.hypot(o.x - L.x, o.z - L.z) - 100) * 0.3 - (dp < 55 ? 200 : 0);
    if (score > bs) { bs = score; best = { x: o.x, z: o.z, g }; }
  }
  if (!best) { const a = Math.random() * 6.283; best = { x: L.x + Math.cos(a) * 90, z: L.z + Math.sin(a) * 90, g: world.groundHeight(L.x, L.z) }; }
  u.lz = best; u.lzFor = L.clone();
}

// ---- weapons: telegraphed sequences (gun burst / rocket pair); at most 2 aircraft shoot at once (af.token)
function weapon(af, u, dt, c) {
  const g = u.g || (u.g = { ph: 0, t: 0, n: 0 }), sys = af.sys, P = af.P, p = u.pos;
  const can = sys.state === 'active' && u.seesT < 1.3 && !af.player.dead && u.dist3 < c.range && !(c.waitJet && af.jetRun());
  u.tele = g.ph === 1;
  if (g.ph === 0) {
    u.fireT -= dt * (1 + u.aggr * 0.4);
    if (u.fireT <= 0 && can) { if (af.token(u, c.tele + c.n * c.gap + 0.8)) { g.ph = 1; g.t = c.tele; if (c.warn) af.hud.alert?.(c.warn, 'warn', 1.3); } else u.fireT = 0.7; }
    return;
  }
  if (!can && g.ph === 1) { g.ph = 0; u.fireT = 1.5; af.tokenFree(u); return; }
  if (g.ph === 1) { g.t -= dt; if (g.t <= 0) { g.ph = 2; g.n = c.n; g.t = 0; } return; }
  g.t -= dt;
  if (g.t > 0) return;
  g.t = c.gap; g.n--;
  const vel = af.player.velocity, tl = u.dist3 / c.speed;
  _a.set(P.x + vel.x * tl * 0.8, P.y + 0.4 + vel.y * tl * 0.8, P.z + vel.z * tl * 0.8);
  _b.copy(p); _b.y -= 0.8;
  if (c.rocket) {
    const side = (g.n & 1) ? 1 : -1; _b.x += Math.cos(u.group.rotation.y) * 2.4 * side; _b.z -= Math.sin(u.group.rotation.y) * 2.4 * side;
    _a.subVectors(_a, _b).normalize(); _a.y += 0.12; _a.normalize();
    af.fireMissile(u, _b, _a.multiplyScalar(14), { spd: c.speed, turn: c.turn, dmg: c.dmg, life: 9, acc: 18, size: 0.8 });
  } else {
    _a.sub(_b).normalize(); _a.x += rnd(-c.spread, c.spread); _a.y += rnd(-c.spread, c.spread); _a.z += rnd(-c.spread, c.spread); _a.normalize();
    _b.addScaledVector(_a, 4.5);
    if (sys.shoot) sys.shoot(_b.clone(), _a.clone(), c.speed, c.dmg, { sound: c.sound }); else af.enemies.fireShot(_b, _a, c.speed, c.dmg);
  }
  if (g.n <= 0) { g.ph = 0; u.fireT = rnd(c.cd[0], c.cd[1]); af.tokenFree(u); u.cyc ^= 1; }
}
const GUN_POLICE = { range: 240, tele: 0.9, n: 4, gap: 0.2, dmg: 4, speed: 125, spread: 0.045, sound: 'pistol', cd: [3.6, 6] };
const GUN_ATTACK = { range: 300, tele: 0.8, n: 9, gap: 0.1, dmg: 5, speed: 150, spread: 0.04, sound: 'heavy', cd: [2.2, 3.4], waitJet: true, warn: 'GUNSHIP LOCKED ON' };
const GUN_SHIELD = { range: 280, tele: 0.8, n: 7, gap: 0.1, dmg: 5, speed: 160, spread: 0.035, sound: 'rifle', cd: [2.4, 3.6], waitJet: true };
const ROCKET = { range: 380, tele: 1.3, n: 2, gap: 0.5, dmg: 24, speed: 46, turn: 0.55, rocket: true, cd: [3.5, 5.5], waitJet: true, warn: 'ROCKETS INBOUND' };

function lookAt(u, x, y, z) { (u.lookV ||= V()).set(x, y, z); u.look = u.lookV; }
function setLight(u, target) { u.light.copy(target); u.lightOn = true; }

export function heliThink(af, u, dt) {
  const sys = af.sys, P = af.P, p = u.pos, world = af.world, type = u.type, st = sys.state, pv = af.player.velocity;
  u.dist3 = Math.hypot(p.x - P.x, p.y - P.y, p.z - P.z);
  // ---- sensing / reporting (strong for the police spotter)
  u.senseT -= dt;
  if (u.senseT <= 0 && !u.leaving) {
    u.senseT = type === 'police' ? 0.3 : 0.45;
    const sees = !af.player.dead && sys.canSee(p, { range: SENSE[type], air: true });
    u.seesT = sees ? 0 : u.seesT + u.accDt + 0.3;
    sys.report?.(u.e, sees);
    if (sees && type === 'police') af.say('visual', 'Visual on the suspect. Tracking.', 'AIR ONE');
    if (sees && type === 'attack') af.say('atk', 'Gunship engaging.', 'AIR');
  } else u.seesT += dt;
  af.sep(u, u.sepV, 60, 26);
  const gh = world.groundHeight(p.x, p.z);
  u.floorY = floorAhead(world, p, u.vel, u.margin);
  u.lightOn = false; u.look = null;
  const spd = Math.hypot(pv.x, pv.z);

  // ---- evasive jink when the reticle is on us
  u.jinkCD -= dt;
  if (u.jinkCD <= 0 && !u.leaving && af.aimedAt(u)) {
    u.jinkCD = rnd(3.5, 5.5); u.jink = rnd(0.9, 1.4);
    _a.subVectors(u.pos, P).setY(0).normalize(); u.jinkV.set(-_a.z * (Math.random() < 0.5 ? 1 : -1), rnd(-0.25, 0.5), _a.x).normalize().multiplyScalar(type === 'attack' ? 24 : 18);
  }
  if (u.jink > 0) u.jink -= dt;

  // ---- leaving: away from the player, climbing
  if (u.leaving) {
    _a.set(p.x - P.x, 0, p.z - P.z); if (_a.lengthSq() < 1) _a.set(1, 0, 0); _a.normalize();
    u.goal.set(p.x + _a.x * 400, Math.max(p.y, gh + 90) + 30, p.z + _a.z * 400); u.gspd = 52; u.margin = 18;
    return;
  }
  const searching = st === 'lost' || st === 'search' || st === 'wide';

  // ---- troop transport / SHIELD hybrid: landing mission
  if ((type === 'troop' || type === 'shield') && !u.dropped) { troopMission(af, u, dt, gh); return; }

  if (searching && type !== 'troop') {
    const pt = st === 'lost' ? sys.lastKnown : (sys.searchPoint?.(u.id * 2 + u.si) || sys.lastKnown);
    const alt = (st === 'wide' ? 75 : 48) + (type === 'attack' ? 12 : 0);
    u.goal.set(pt.x, world.groundHeight(pt.x, pt.z) + alt, pt.z); u.gspd = 38; u.st = 'sweep'; u.margin = 16;
    if (flat(p, pt) < 45) u.dwell += dt; if (u.dwell > 3.5) { u.si++; u.dwell = 0; }
    const t = af.t * 0.8 + u.id;
    _a.set(pt.x + Math.cos(t) * 20, world.groundHeight(pt.x, pt.z), pt.z + Math.sin(t) * 20); setLight(u, _a); lookAt(u, _a.x, _a.y, _a.z); return;
  }

  // ---- active pursuit
  u.st = 'shadow'; u.margin = 16;
  if (type === 'police') {
    // reposition when the player turns abruptly
    u.hT = (u.hT || 0) - dt;
    if (u.hT <= 0 && spd > 8) { u.hT = 0.6; const h = Math.atan2(pv.x, pv.z); if (u.lastHdg !== undefined && Math.abs(wrap(h - u.lastHdg)) > 1.1) { u.ang += rnd(1.6, 3.2) * u.dir; u.rad = rnd(70, 120); u.flipPlay = 1; } u.lastHdg = h; }
    u.ang += u.dir * dt * 0.22;
    const lx = P.x + pv.x * 1.4, lz = P.z + pv.z * 1.4;
    u.goal.set(lx + Math.cos(u.ang) * u.rad, Math.max(P.y + 26 + Math.sin(af.t * 0.5 + u.id) * 6, gh + 45), lz + Math.sin(u.ang) * u.rad);
    u.gspd = clamp(30 + spd * 0.9, 30, 90);
    lookAt(u, P.x, P.y, P.z); setLight(u, P);
    weapon(af, u, dt, GUN_POLICE);
  } else {   // attack / shield gunship (after drop) / troop after nothing to do
    u.flipT -= dt; if (u.flipT <= 0) { u.dir *= -1; u.flipT = rnd(9, 16); u.rad = rnd(60, 120); }
    u.ang += u.dir * dt * (0.34 + u.aggr * 0.08);
    const lx = P.x + pv.x * 0.8, lz = P.z + pv.z * 0.8;
    const climb = Math.sin(af.t * 0.35 + u.id * 2) * 20;                 // climbs and dives around the player's altitude
    u.goal.set(lx + Math.cos(u.ang) * u.rad, Math.max(P.y + 22 + climb, gh + 40), lz + Math.sin(u.ang) * u.rad);
    u.gspd = clamp(34 + spd * 0.8, 34, 90);
    lookAt(u, P.x, P.y, P.z); setLight(u, P);
    if (type === 'attack') weapon(af, u, dt, u.cyc ? ROCKET : GUN_ATTACK);
    else weapon(af, u, dt, u.cyc ? { ...ROCKET, n: 1, cd: [5, 7] } : GUN_SHIELD);
  }
}

function troopMission(af, u, dt, gh) {
  const sys = af.sys, world = af.world, p = u.pos;
  if (!u.lz || (u.st === 'in' && u.lzFor && flat(u.lzFor, sys.lastKnown) > 170)) pickLZ(af, u);
  const lz = u.lz, lg = lz.g;
  u.look = null; u.margin = 16;
  if (u.st === 'in' || u.st === 'shadow' || u.st === 'sweep') {
    u.st = 'in';
    u.goal.set(lz.x, Math.max(lg + 55, world.supportHeight(lz.x, lz.z) + 40), lz.z); u.gspd = 56;
    lookAt(u, lz.x, p.y, lz.z);
    if (flat(p, lz) < 140) u.st = 'land';
    return;
  }
  if (u.st === 'land') {
    u.goal.set(lz.x, lg + 4.6, lz.z); u.gspd = 26; u.margin = 2.6; u.floorY = lg + 2.8;
    _a.set(lz.x, lg, lz.z); lookAt(u, lz.x + 30, p.y, lz.z); setLight(u, _a);
    if (flat(p, lz) < 14 && p.y - lg < 9) { u.st = 'drop'; u.dropT = 3.4; dropNow(af, u, lz); }
    return;
  }
  if (u.st === 'drop') {
    u.goal.set(lz.x, lg + 4.6, lz.z); u.gspd = 8; u.margin = 2.6; u.floorY = lg + 2.8; u.dropT -= dt;
    _a.set(lz.x, lg, lz.z); setLight(u, _a);
    if (u.dropT <= 0) {
      u.dropped = true; u.margin = 16;
      if (u.type === 'troop') af.leave(u); else { u.st = 'shadow'; u.fireT = 2; }
    }
  }
}
function dropNow(af, u, lz) {
  const sys = af.sys, fac = sys.level >= 4 ? 'shield' : 'military';
  af.drops++;
  _a.set(lz.x, lz.g, lz.z);
  if (sys.ground?.dropTroops) sys.ground.dropTroops(_a.clone(), 4, fac);
  sys.radio?.(fac === 'shield' ? 'Strike team deployed at the LZ. Moving in.' : 'Troops on the ground. Moving in.', 'AIR TROOP');
}

export function heliMove(af, u, dt) {
  const p = u.pos, v = u.vel, g = u.goal, m = u.m, near = u.dist < 900;
  _a.set(g.x - p.x, 0, g.z - p.z); const dh = _a.length();
  const sp = Math.min(u.gspd, dh * 0.7 + 0.5); if (dh > 0.01) _a.multiplyScalar(sp / dh);
  _a.y = clamp((g.y - p.y) * 0.8, -14, 18);
  if (u.jink > 0) _a.addScaledVector(u.jinkV, Math.sin(Math.min(1, u.jink) * 3.1416));
  _a.add(u.sepV);
  v.lerp(_a, Math.min(1, dt * u.agil));
  p.addScaledVector(v, dt);
  if (p.y < u.floorY) { p.y += (u.floorY - p.y) * Math.min(1, dt * 5); if (v.y < 0) v.y *= 0.92; }
  // orientation
  const grp = u.group, hs = Math.hypot(v.x, v.z);
  let want = grp.rotation.y;
  if (u.look) want = Math.atan2(-(u.look.x - p.x), -(u.look.z - p.z)); else if (hs > 2) want = Math.atan2(-v.x, -v.z);
  grp.rotation.y += clamp(wrap(want - grp.rotation.y), -dt * 1.8, dt * 1.8);
  const yaw = grp.rotation.y, vr = v.x * Math.cos(yaw) - v.z * Math.sin(yaw), vf = -(v.x * Math.sin(yaw) + v.z * Math.cos(yaw));
  grp.rotation.x += (-clamp(vf * 0.005, -0.18, 0.18) - grp.rotation.x) * Math.min(1, dt * 3);
  grp.rotation.z += (-clamp(vr * 0.014, -0.3, 0.3) - grp.rotation.z) * Math.min(1, dt * 3);
  if (near) {
    m.rotor.rotation.y += dt * 34; m.tail.rotation.x += dt * 50;
    if (m.sR) { const s = Math.sin(af.t * 14) > 0; m.sR.visible = s; m.sB.visible = !s; }
    m.lamp.visible = u.tele ? Math.sin(af.t * 40) > 0 : true;
    // searchlight
    if (false && u.lightOn && af.night > 0.2) {   // searchlight cone + ground pool disabled: too bright/large over the player
      _q.copy(grp.quaternion).invert();
      _b.subVectors(u.light, p); const len = clamp(_b.length(), 15, 260); _b.normalize().applyQuaternion(_q);
      m.cone.quaternion.setFromUnitVectors(DOWN, _b); m.cone.position.set(0, -1.15, -2.4);
      const r = 2 + len * 0.085; m.cone.scale.set(r, len, r); m.cone.visible = true;
      const lg = af.world.groundHeight(u.light.x, u.light.z);
      if (u.light.y - lg < 8) { m.pool.visible = true; m.pool.position.set(u.light.x, lg + 0.35, u.light.z); m.pool.scale.setScalar(r * 0.9); } else m.pool.visible = false;
    } else { m.cone.visible = false; m.pool.visible = false; }
  }
  if (u.e.health < u.e.maxHealth * 0.3) { u.smokeT -= dt; if (u.smokeT <= 0) { u.smokeT = 0.2; af.fx.smoke?.(p.clone(), _a.set(0, 2, 0), 1.4, 0.4, 0.05); } }
  af.sound(u);
}

export function heliCrash(af, u, dt) {
  const p = u.pos, c = u.cv, m = u.m;
  if (m.rotor) m.rotor.rotation.y += dt * 12; else if (m.rotors) for (const r of m.rotors) r.rotation.y += dt * 30;   // quad drone has rotors[]
  c.vy -= 26 * dt; p.y += c.vy * dt; p.x += u.vel.x * dt * 0.5; p.z += u.vel.z * dt * 0.5; u.group.rotation.y += c.spin * dt; u.group.rotation.z += 1.1 * dt; u.group.rotation.x = 0.35;
  u.smokeT -= dt; if (u.smokeT <= 0) { u.smokeT = 0.1; af.fx.smoke?.(p.clone(), _a.set(0, 3, 0), 2, 0.5, 0.05); }
  af.sound(u);
  if (p.y < af.world.groundHeight(p.x, p.z) + 2 || af.world.pointInSolid(p)) af.impact(u, false);
}

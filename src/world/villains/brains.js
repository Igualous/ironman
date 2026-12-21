// ---------------------------------------------------------------------------
// Per-phase brains for the recurring villains. Each brain is an array of
//   { from, name, enter(b, shift), tick(b, dt) }
// in descending `from` (fraction of max HP at which the phase starts). `b` is
// the Boss (boss.js); per-phase scratch state lives in `b.s` (reset on enter).
// No allocation in tick(): module-level scratch vectors only.
//   GUNMETAL  1 SUPPRESSION · 2 AIR COMBAT · 3 DRONE CALL · 4 ARMOR BREACH · 5 LAST STAND
//   VANTAGE   1 STRAFING RUNS · 2 HOMING BARRAGE · 3 TRACKERS · 4 HIGH-SPEED PURSUIT
//   NIGHTJAR  1 SHADOW · 2 SMOKE SCREEN · 3 RECON LINK · 4 ROOFTOP ESCAPE
//   ARCLIGHT  1 CONDUCTOR · 2 SHOCK RINGS · 3 FIELD GRID · 4 OVERVOLT
//   BASTION   1 ADVANCE · 2 SIEGE · 3 PLATE OFF · 4 CORE MELTDOWN
//   TETRAD    1 ARM FLURRY · 2 TURRET GRID · 3 MINEFIELD · 4 SYSTEM HIJACK
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { rnd } from './boss.js';

const _m = new THREE.Vector3(), _p = new THREE.Vector3(), _t = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Vector3();
const ZERO = new THREE.Vector3();
const C_FIRE = new THREE.Color(1, 0.45, 0.15), C_VIO = new THREE.Color(0.6, 0.4, 1), C_RED = new THREE.Color(1, 0.2, 0.25);
const TAU = Math.PI * 2;

const go = (b, st) => { b.s.st = st; b.s.t = 0; };
const flatDist = (a, c) => Math.hypot(a.x - c.x, a.z - c.z);
function armed(b, a, label, kind = 'arm') { b.expo = 1; b.armorTag(a, kind, label); }
// aimed shot at the player with a little lead
function shoot(b, kind, from, o = {}) {
  const P = b.P; _t.copy(P.position).addScaledVector(P.velocity || ZERO, o.lead ?? 0.22); _t.y += 0.9;
  b.fire(kind, from, _t, o);
}
// timed burst: b.s.bn shots left, one every `rate` seconds
function burst(b, dt, rate, fn) { const s = b.s; if (s.bn > 0 && (s.bt -= dt) <= 0) { s.bt = rate; s.bn--; fn(); } }
function ringAtPlayer(b, R, dur, col = C_RED) { _p.copy(b.P.position); _p.y = b.groundY(_p.x, _p.z) + 0.3; b.ctx.fx.ring(_p, col, R, dur); }
function slamDmg(b, dmg, reach, from) { const P = b.P; if (!P.dead && P.position.distanceTo(from) < reach) { P.takeDamage(dmg * b.dmgK, from); return true; } return false; }

// ============================================================ GUNMETAL
function podMissiles(b, perPod, o = {}) {
  let n = 0;
  for (const id of ['podL', 'podR']) {
    if (!b.partAlive(id)) continue;
    b.model.anchors[id].getWorldPosition(_m); _m.y += 0.6;
    for (let i = 0; i < perPod; i++) {
      _q.copy(_m); _q.x += rnd(-1, 1); _q.z += rnd(-1, 1);
      b.shots.fire('missile', _q, _d.set(rnd(-0.5, 0.5), 1.1, rnd(-0.5, 0.5)).add(_p.copy(b.P.position).sub(_m).normalize()),
        { speed: 50, dmg: 9, blast: 9, turn: 1.25, life: 6, shootable: true, hp: 12, size: 1.1, len: 3, color: 0xffb060, ...o });
      n++;
    }
  }
  return n;
}
const gSpeed = (b) => (b.partAlive('pack') ? 1 : 0.55);
function gBolts(b, dt, n = 3, rate = 0.16) { if (b.cd('burst', 1.5)) { b.s.bn = n; b.s.bt = 0; } burst(b, dt, rate, () => shoot(b, 'bolt', b.muzzle(0, _m), { speed: 135, dmg: 5, color: 0xff8a30, spread: 3.2, size: 0.7, len: 2.4 })); }

const GUNMETAL = [
  { from: 1, name: 'SUPPRESSION',
    enter(b) { b.s = { st: 'orbit', t: 0, bn: 0, bt: 0 }; armed(b, 0.4, 'ARMORED'); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt);
      b.orbit(62, 26, 0.32, dt, 32 * gSpeed(b));
      if (b.cd('salvo', 3.2)) { b.aiming = true; s.aim = 0.9; if (!podMissiles(b, 2)) b.say('nopods'); }
      s.aim = (s.aim || 0) - dt; b.aiming = s.aim > 0 || s.bn > 0;
      gBolts(b, dt);
    } },
  { from: 0.78, name: 'AIR COMBAT',
    enter(b) { b.s = { st: 'circle', t: 0, bn: 0, bt: 0, hit: false }; armed(b, 0.3, 'ARMORED'); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt);
      if (s.st === 'circle') {
        b.orbit(34, 10, 0.95, dt, 54 * gSpeed(b)); b.aiming = s.bn > 0; gBolts(b, dt, 4, 0.13);
        if (b.cd('charge', 5.5)) { go(b, 'tele'); s.tg = s.tg || new THREE.Vector3(); s.tg.copy(b.P.position); ringAtPlayer(b, 11, 0.7); b.ctx.hud.alert?.('GUNMETAL CHARGING', 'warn', 1); }
      } else if (s.st === 'tele') {
        b.vel.multiplyScalar(Math.exp(-5 * dt)); b.pos.addScaledVector(b.vel, dt); b.aiming = true;
        if (s.t > 0.7) { go(b, 'charge'); s.hit = false; }
      } else if (s.st === 'charge') {
        _d.copy(s.tg).sub(b.pos); const dist = _d.length(); _d.normalize();
        b.vel.copy(_d).multiplyScalar(98 * gSpeed(b)); b.pos.addScaledVector(b.vel, dt); b.keepAbove(4, dt);
        if (!s.hit && b.pos.distanceTo(b.P.position) < 8) { s.hit = true; slamDmg(b, 14, 9, b.pos); b.ctx.fx.explosion(b.pos.clone(), 1, false); }
        if (s.t > 1.35 || dist < 4) { go(b, 'cool'); b.expose(1.5, 'THRUSTERS OVERHEATED'); }
      } else {   // cool: drifting, hull exposed
        b.vel.multiplyScalar(Math.exp(-2 * dt)); b.vel.y += 6 * dt; b.pos.addScaledVector(b.vel, dt); b.aiming = false;
        if (s.t > 2.2) { go(b, 'circle'); armed(b, 0.3, 'ARMORED'); }
      }
    } },
  { from: 0.55, name: 'DRONE CALL',
    enter(b, shift) { b.s = { st: 'call', t: 0, waves: 0, bn: 0, bt: 0 }; b.spawnDrones(4, 'HK DRONE'); armed(b, 0.8, 'SHIELDED · DESTROY DRONES', 'shd'); if (shift) b.say('drones', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt);
      b.orbit(70, 40, 0.14, dt, 24 * gSpeed(b)); b.aiming = false;
      if (s.st === 'call') {
        if (b.cd('salvo', 5)) podMissiles(b, 1);
        if (!b.minionsAlive()) { go(b, 'open'); b.expose(1.8, 'EXPOSED · DRONES DOWN'); b.say('downed', true); }
      } else if (s.st === 'open') {
        gBolts(b, dt, 3, 0.2);
        if (s.t > 5) { if (s.waves < 1) { s.waves++; b.spawnDrones(3, 'HK DRONE'); armed(b, 0.8, 'SHIELDED · DESTROY DRONES', 'shd'); go(b, 'call'); } else { armed(b, 0.3, 'ARMORED'); go(b, 'free'); } }
      } else { if (b.cd('salvo', 3.4)) podMissiles(b, 2); gBolts(b, dt); }
    } },
  { from: 0.35, name: 'ARMOR BREACH',
    enter(b) { b.s = { st: 'strafe', t: 0, bn: 0, bt: 0 }; b.exposedWire = true; b.expose(1.5, 'ARMOR BREACHED · CORE EXPOSED'); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt);
      b.orbit(40, 7, 0.78, dt, 46 * gSpeed(b));
      b.aiming = s.bn > 0;
      if (b.cd('fan', 1.6)) { b.muzzle(0, _m); for (let i = -2; i <= 2; i++) { _t.copy(b.P.position); _t.x += i * 4; _t.y += 1; b.fire('bolt', _m, _t, { speed: 120, dmg: 4.5, color: 0xff6a20, size: 0.7, len: 2.2 }); } }
      if (b.cd('barrage', 3.2)) { _p.copy(b.P.position).addScaledVector(b.P.velocity || ZERO, 1.0); _p.y = b.groundY(_p.x, _p.z); b.aoe(_p, 14, 1.1, 16, 0xff7030); }
      if (b.cd('salvo', 4)) podMissiles(b, 2);
    } },
  { from: 0.12, name: 'LAST STAND',
    enter(b, shift) { b.s = { st: 'wind', t: 0, hit: false }; b.dmgK *= 1.2; b.exposedWire = true; b.expose(2, 'OVERLOAD · CRITICAL'); if (shift) b.say('last', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt);
      if (s.st === 'wind') {
        b.vel.multiplyScalar(Math.exp(-4 * dt)); b.pos.addScaledVector(b.vel, dt); b.aiming = true;
        if (s.t < dt * 1.5) { s.tg = s.tg || new THREE.Vector3(); s.tg.copy(b.P.position); ringAtPlayer(b, 13, 0.9, C_FIRE); }
        if (s.t > 0.9) { go(b, 'ram'); s.hit = false; }
      } else if (s.st === 'ram') {
        _d.copy(s.tg).sub(b.pos); const dist = _d.length(); _d.normalize();
        b.vel.copy(_d).multiplyScalar(115); b.pos.addScaledVector(b.vel, dt); b.keepAbove(3, dt);
        if (dist < 5 || s.t > 1.2) { go(b, 'drift'); b.ctx.fx.explosion(b.pos.clone(), 2, false); slamDmg(b, 20, 17, b.pos); b.ctx.fx.ring(b.pos.clone(), C_FIRE, 17, 0.4); s.ring = false; }
      } else {
        b.vel.multiplyScalar(Math.exp(-1.5 * dt)); b.vel.y += 8 * dt; b.pos.addScaledVector(b.vel, dt); b.aiming = false;
        if (!s.ring && s.t > 0.4) { s.ring = true; for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; b.shots.fire('missile', b.pos, _d.set(Math.cos(a), 0.4, Math.sin(a)), { speed: 44, dmg: 8, blast: 8, turn: 0.9, life: 5, shootable: true, hp: 10, size: 1, len: 2.6, color: 0xff5a20 }); } }
        if (s.t > 2) go(b, 'wind');
      }
    } },
];

// ============================================================ VANTAGE
function startRoll(b) {
  const s = b.s; if (!s || s.rollCd > 0 || s.rolling > 0) return;
  s.rolling = 0.6; s.rollCd = 3.2; b.rolling = 0.6; b.rollAng = 0;
  s.sv0 = b.armor; s.sv1 = b.expo; s.sv2 = b.tag; s.sv3 = b.tagKind;
  _d.copy(b.P.position).sub(b.pos); _d.y = 0; _d.normalize();
  const sg = Math.random() < 0.5 ? -1 : 1; s.rv = s.rv || new THREE.Vector3(); s.rv.set(-_d.z * sg, rnd(-0.3, 0.5), _d.x * sg).multiplyScalar(78);
  b.armor = 0.75; b.expo = 1; b.tag = 'EVADING'; b.tagKind = 'shd';
}
// returns true while the barrel roll owns the movement
function vCommon(b, dt) {
  const s = b.s;
  if (s.rollCd > 0) s.rollCd -= dt;
  if (s.hr > 0) s.hr = Math.max(0, s.hr - dt * 1.4);
  if (s.rolling > 0) {
    s.rolling -= dt; b.rolling = s.rolling; b.rollAng += dt * TAU / 0.6;
    b.vel.copy(s.rv); b.pos.addScaledVector(b.vel, dt); b.keepAbove(5, dt); b.face(dt, 4);
    if (s.rolling <= 0) { b.rolling = 0; b.armor = s.sv0; b.expo = s.sv1; b.tag = s.sv2; b.tagKind = s.sv3; }
    return true;
  }
  return false;
}
function vantageOnHit(b) {
  const s = b.s; if (!s || b.fled) return;
  s.hr = (s.hr || 0) + 1; if (s.hr >= 2.6) { s.hr = 0; startRoll(b); }
}
function vBolts(b, dt, rate = 0.11) { b.aiming = b.s.bn > 0; burst(b, dt, rate, () => shoot(b, 'bolt', b.muzzle(0, _m), { speed: 150, dmg: 4, color: 0xff3a4a, spread: 1.8, size: 0.55, len: 2.2, lead: 0.12 })); }
function wrist(b, n, o = {}) {
  b.muzzle(0, _m);
  for (let i = 0; i < n; i++) {
    _q.copy(_m); _q.x += (i - (n - 1) / 2) * 0.9;
    _d.copy(b.P.position).sub(_q).normalize(); _d.x += (i - (n - 1) / 2) * 0.28; _d.y += 0.35;
    b.shots.fire('missile', _q, _d, { speed: 66, dmg: 9, blast: 7, turn: 1.7, life: 5.5, shootable: true, hp: 10, size: 0.9, len: 2.6, color: 0xff4a5a, ...o });
  }
}
function pullTrackers(b, dt, speed) { for (const m of b.minions) if (m.alive) { _d.copy(b.P.position).sub(m.position); const L = _d.length(); if (L > 40) m.position.addScaledVector(_d, speed * dt / L); } }

const VANTAGE = [
  { from: 1, name: 'STRAFING RUNS',
    enter(b) { b.s = { st: 'loiter', t: 0, bn: 0, bt: 0, hr: 0, rollCd: 1, rolling: 0 }; armed(b, 0.1, ''); b.wingSweep = 0.2; },
    tick(b, dt) {
      const s = b.s; s.t += dt; if (vCommon(b, dt)) return;
      if (s.st === 'loiter') {
        b.face(dt); b.orbit(75, 24, 0.5, dt, 62); b.wingSweep = 0.2; b.aiming = false;
        if (s.t > 3.4) { go(b, 'lock'); ringAtPlayer(b, 9, 0.6); }
      } else if (s.st === 'lock') {
        b.face(dt); b.vel.multiplyScalar(Math.exp(-4 * dt)); b.pos.addScaledVector(b.vel, dt); b.aiming = true;
        if (s.t > 0.6) { go(b, 'run'); s.dir = s.dir || new THREE.Vector3(); s.dir.copy(b.P.position).sub(b.pos).normalize(); s.bn = 99; s.bt = 0; }
      } else if (s.st === 'run') {
        b.wingSweep = 1; b.vel.copy(s.dir).multiplyScalar(108); b.pos.addScaledVector(b.vel, dt); b.keepAbove(5, dt);
        b.group.rotation.y = Math.atan2(s.dir.x, s.dir.z); vBolts(b, dt);
        if (s.t > 1.6) { s.bn = 0; go(b, 'climb'); }
      } else {
        b.vel.x *= Math.exp(-0.8 * dt); b.vel.z *= Math.exp(-0.8 * dt); b.vel.y = 28; b.pos.addScaledVector(b.vel, dt); b.aiming = false;
        if (s.t > 1.3) go(b, 'loiter');
      }
    } },
  { from: 0.72, name: 'HOMING BARRAGE',
    enter(b) { b.s = { st: 'weave', t: 0, bn: 0, bt: 0, hr: 0, rollCd: 1, rolling: 0 }; armed(b, 0.1, ''); b.wingSweep = 0.3; },
    tick(b, dt) {
      const s = b.s; s.t += dt; if (vCommon(b, dt)) return;
      b.face(dt);
      if (s.st === 'weave') {
        b.orbit(86, 28 + Math.sin(b.tt * 1.6) * 8, 0.42, dt, 60); b.aiming = false;
        if (s.t > 3.6) { go(b, 'launch'); ringAtPlayer(b, 12, 0.9); b.ctx.hud.alert?.('VANTAGE · MISSILE LOCK', 'warn', 1.2); }
      } else if (s.st === 'launch') {
        b.vel.multiplyScalar(Math.exp(-3 * dt)); b.pos.addScaledVector(b.vel, dt); b.aiming = true;
        if (s.t > 0.9 && !s.fired) { s.fired = true; wrist(b, 4); }
        if (s.t > 1.3) { s.fired = false; go(b, 'rearm'); b.expose(1.35, 'REARMING'); }
      } else {
        b.orbit(86, 30, 0.5, dt, 52); b.aiming = false;
        if (s.t > 2) { go(b, 'weave'); armed(b, 0.1, ''); }
      }
    } },
  { from: 0.48, name: 'TRACKERS',
    enter(b, shift) { b.s = { st: 'shield', t: 0, waves: 0, bn: 0, bt: 0, hr: 0, rollCd: 2, rolling: 0 }; b.spawnDrones(3, 'TRACKER', 0.8); armed(b, 0.75, 'SHIELDED · DESTROY TRACKERS', 'shd'); if (shift) b.say('trackers', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; pullTrackers(b, dt, 24); if (vCommon(b, dt)) return;
      b.face(dt); b.orbit(56, 18, 0.7, dt, 66); b.aiming = false; b.wingSweep = 0.5;
      if (s.st === 'shield') {
        if (b.cd('lone', 5)) wrist(b, 1);
        if (!b.minionsAlive()) { go(b, 'open'); b.expose(1.5, 'EXPOSED · TRACKERS DOWN'); }
      } else if (s.st === 'open') {
        if (b.cd('pair', 2.6)) wrist(b, 2);
        if (s.t > 5) { if (s.waves < 1) { s.waves++; b.spawnDrones(2, 'TRACKER', 0.8); armed(b, 0.75, 'SHIELDED · DESTROY TRACKERS', 'shd'); go(b, 'shield'); } else { armed(b, 0.1, ''); go(b, 'free'); } }
      } else if (b.cd('trio', 3.4)) wrist(b, 3);
    } },
  { from: 0.25, name: 'HIGH-SPEED PURSUIT',
    enter(b, shift) { b.s = { st: 'chase', t: 0, bn: 0, bt: 0, hr: 0, rollCd: 2, rolling: 0 }; armed(b, 0.1, ''); b.wingSweep = 1; if (shift) b.say('pursuit', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; if (vCommon(b, dt)) return;
      const P = b.P, sp = Math.hypot(P.velocity?.x || 0, P.velocity?.z || 0);
      if (s.st === 'chase') {
        b.face(dt, 10); b.wingSweep = 1;
        if (sp > 8) { _t.set(-P.velocity.x / sp, 0, -P.velocity.z / sp).multiplyScalar(26).add(P.position); _t.y += 4; b.seek(_t, 128, dt, 3.2, 5); }
        else b.orbit(30, 6, 1.3, dt, 100);
        b.aiming = false;
        if (b.cd('shot', 0.22, 0.1) && b.pos.distanceTo(P.position) < 95) { b.aiming = true; shoot(b, 'bolt', b.muzzle(0, _m), { speed: 150, dmg: 3.5, color: 0xff3a4a, spread: 2.2, size: 0.55, len: 2.2, lead: 0.2 }); }
        if (b.cd('jink', 5)) startRoll(b);
        if (b.cd('pass', 7.5)) { go(b, 'pass'); s.dir = s.dir || new THREE.Vector3(); s.dir.copy(P.position).sub(b.pos).normalize(); s.hit = false; }
      } else if (s.st === 'pass') {
        b.vel.copy(s.dir).multiplyScalar(145); b.pos.addScaledVector(b.vel, dt); b.keepAbove(4, dt); b.group.rotation.y = Math.atan2(s.dir.x, s.dir.z);
        if (!s.hit && b.pos.distanceTo(P.position) < 5.5) { s.hit = true; slamDmg(b, 9, 6, b.pos); }
        if (s.t > 1.2) { go(b, 'over'); b.expose(1.6, 'OVEREXTENDED'); }
      } else {
        b.vel.multiplyScalar(Math.exp(-1.2 * dt)); b.pos.addScaledVector(b.vel, dt); b.face(dt, 6);
        if (s.t > 1.8) { go(b, 'chase'); armed(b, 0.1, ''); }
      }
    } },
];

// ============================================================ NIGHTJAR
const FEET = 3.3;
const cloakTo = (b, k, dt, rate = 5) => { b.cloak += (k - b.cloak) * Math.min(1, rate * dt); };
// stalk point on the ring around the player; height follows the player up to 28 m over the rooftops
function nTarget(b, ang, dist, out) {
  const P = b.P.position, W = b.ctx.world;
  out.set(P.x + Math.cos(ang) * dist, 0, P.z + Math.sin(ang) * dist);
  const g = Math.max(W.groundHeight(out.x, out.z), W.supportHeight(out.x, out.z) || 0);
  out.y = g + FEET + Math.max(0, Math.min(P.y - 2 - g, 28));
  return out;
}
function nOnHit(b) { const s = b.s; if (s) s.reveal = Math.max(s.reveal || 0, 1.8); }
function kunai(b, n, o = {}) {
  b.muzzle(0, _m);
  for (let i = 0; i < n; i++) { _t.copy(b.P.position); _t.y += 1; _t.x += (i - (n - 1) / 2) * 3; _t.z += (i - (n - 1) / 2) * 1.5; b.fire('bolt', _m, _t, { speed: 160, dmg: 5, color: 0xa070ff, size: 0.45, len: 2, ...o }); }
}
// ambush: dash at the player, wind-up slash, vanish. Returns true while it owns movement.
function startStrike(b) { go(b, 'dash'); b.s.hit = false; }
function strike(b, dt) {
  const s = b.s, P = b.P;
  if (s.st === 'dash') {
    _t.copy(P.position); _t.y = Math.max(_t.y, b.pos.y - 3); b.seek(_t, 78, dt, 4, FEET); b.face(dt, 12);
    if (b.pos.distanceTo(P.position) < 7.5) { go(b, 'slash'); b.slash = true; ringAtPlayer(b, 8, 0.32); s.reveal = 2.6; }
  } else if (s.st === 'slash') {
    b.vel.multiplyScalar(Math.exp(-6 * dt)); b.pos.addScaledVector(b.vel, dt); b.face(dt, 14); s.reveal = 2.6;
    if (s.t > 0.32 && !s.hit) { s.hit = true; slamDmg(b, 13, 8.5, b.pos); b.ctx.fx.sparks?.(_p.copy(P.position), C_VIO); }
    if (s.t > 0.7) { b.slash = false; go(b, 'back'); _d.copy(b.pos).sub(P.position); _d.y = 0.3; _d.normalize(); b.vel.copy(_d).multiplyScalar(62); }
  } else if (s.st === 'back') {
    b.vel.multiplyScalar(Math.exp(-2.5 * dt)); b.pos.addScaledVector(b.vel, dt); b.keepAbove(FEET, dt);
    if (s.t > 0.6) go(b, s.home);
  } else return false;
  return true;
}
function nCloak(b, dt, want) {
  const s = b.s; if (s.reveal > 0) s.reveal -= dt;
  let k = s.reveal > 0 ? 0 : want;
  if (k > 0.55 && b.pos.distanceTo(b.P.position) < 14) k = 0.55;   // shimmer when close
  cloakTo(b, k, dt, s.reveal > 0 ? 9 : 3);
}
// covered = cloaked: harder to hurt; revealed = open to attack
function nTag(b, coverArmor, label) {
  const s = b.s;
  if (b.cloak > 0.7) { b.expo = 1; b.armorTag(coverArmor, 'shd', label); }
  else if (s.reveal > 0 || b.cloak < 0.3) { b.armor = 0; b.expose(1.4, 'REVEALED'); }
  else { b.expo = 1; b.armorTag(0.2, 'arm', 'SHIMMERING'); }
}

const NIGHTJAR = [
  { from: 1, name: 'SHADOW',
    enter(b) { b.s = { st: 'stalk', home: 'stalk', t: 0, bn: 0, bt: 0, reveal: 0 }; b.ang ??= rnd(0, TAU); },
    tick(b, dt) {
      const s = b.s; s.t += dt; nCloak(b, dt, 1); nTag(b, 0.5, 'CLOAKED');
      if (strike(b, dt)) return;
      b.ang += 0.33 * dt; b.face(dt, 6);
      b.seek(nTarget(b, b.ang, 34, _p), 30, dt, 2.5, FEET);
      if (b.cd('kunai', 3.6)) { kunai(b, 1, { speed: 180 }); s.reveal = Math.max(s.reveal, 0.5); }
      if (b.cd('ambush', 7)) startStrike(b);
    } },
  { from: 0.75, name: 'SMOKE SCREEN',
    enter(b, shift) { b.s = { st: 'stalk', home: 'stalk', t: 0, bn: 0, bt: 0, reveal: 0, sT: 0, puff: 0, sp: new THREE.Vector3(), cover: false }; b.ang ??= rnd(0, TAU); b.cds.bomb = 0; if (shift) b.say('smoke', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt;
      if (s.st === 'stalk' || s.st === 'smoke') s.st = s.home = s.sT > 0 ? 'smoke' : 'stalk';
      if (s.sT > 0) {
        s.sT -= dt;
        if ((s.puff -= dt) <= 0) { s.puff = 0.22; _q.set(rnd(-1, 1), 0.3, rnd(-1, 1)).multiplyScalar(5); b.ctx.fx.smoke?.(_t.copy(s.sp).add(_q).add(_d.set(0, 1.5, 0)), _d.set(rnd(-1, 1), 1, rnd(-1, 1)), 3.2, 0.5, 0.35); }
      }
      s.cover = s.sT > 0 && flatDist(b.pos, s.sp) < 15;
      nCloak(b, dt, s.cover ? 1 : 0.25); nTag(b, 0.55, 'SMOKE COVER');
      if (strike(b, dt)) return;
      b.face(dt, 6);
      if (s.sT > 0) {
        s.ang = (s.ang || 0) + 0.8 * dt; _t.set(s.sp.x + Math.cos(s.ang) * 6, s.sp.y + FEET + 1, s.sp.z + Math.sin(s.ang) * 6); b.seek(_t, 40, dt, 3, FEET);
        if (b.cd('fan', 1.9)) kunai(b, 3, { dmg: 4.5 });
        if (b.cd('ambush', 7.5)) startStrike(b);
      } else {
        b.ang += 0.4 * dt; b.seek(nTarget(b, b.ang, 38, _p), 34, dt, 2.5, FEET);
        if (b.cd('bomb', 4.5)) {   // lob a smoke bomb between us and the player
          _d.copy(b.P.position).sub(b.pos).multiplyScalar(0.55).add(b.pos); s.sp.set(_d.x, b.groundY(_d.x, _d.z), _d.z); s.sT = 9; s.puff = 0;
          b.ctx.fx.ring(s.sp.clone(), C_VIO, 15, 0.8); b.ctx.fx.sparks?.(b.pos.clone(), C_VIO); b.say('bomb');
        }
      }
    } },
  { from: 0.5, name: 'RECON LINK',
    enter(b, shift) { b.s = { st: 'linked', home: 'linked', t: 0, waves: 0, bn: 0, bt: 0, reveal: 0 }; b.ang ??= rnd(0, TAU); b.spawnDrones(2, 'RECON DRONE', 0.9); if (shift) b.say('recon', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt;
      const linked = s.st === 'linked' || s.st === 'dash' || s.st === 'slash' || s.st === 'back';
      if (s.st === 'blind') {
        cloakTo(b, 0, dt, 8); b.expo = 1; b.armor = 0; b.expose(1.6, 'LINK LOST · EXPOSED');
        b.face(dt, 4); b.vel.multiplyScalar(Math.exp(-2 * dt)); b.pos.addScaledVector(b.vel, dt); b.keepAbove(FEET, dt);
        if (s.t > 4.5) { if (s.waves < 1) { s.waves++; b.spawnDrones(2, 'RECON DRONE', 0.9); } go(b, 'linked'); s.home = 'linked'; }
        return;
      }
      nCloak(b, dt, linked ? 1 : 0.2);
      if (b.minionsAlive() > 0) { b.expo = 1; if (b.cloak > 0.7) b.armorTag(0.6, 'shd', 'DRONE-LINKED'); else nTag(b, 0.6, 'DRONE-LINKED'); }
      else if (s.waves < 1) { go(b, 'blind'); s.reveal = 0; b.say('blind'); return; }
      else nTag(b, 0.5, 'CLOAKED');
      if (strike(b, dt)) return;
      b.ang += 0.4 * dt; b.face(dt, 6); b.seek(nTarget(b, b.ang, 30, _p), 34, dt, 2.5, FEET);
      if (b.cd('homing', 2.4)) { kunai(b, 1, { speed: 85, turn: 2.2, dmg: 6, life: 4, color: 0xffb040 }); s.reveal = Math.max(s.reveal, 0.4); }
      if (b.cd('ambush', 8)) startStrike(b);
    } },
  { from: 0.28, name: 'ROOFTOP ESCAPE',
    enter(b, shift) { b.s = { st: 'land', home: 'land', t: 0, bn: 0, bt: 0, reveal: 0, from: new THREE.Vector3(), to: new THREE.Vector3(), dur: 1, arc: 12 }; b.slash = false; if (shift) b.say('escape', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 8);
      if (s.st === 'hop') {
        const k = Math.min(1, s.t / s.dur);
        b.pos.x = s.from.x + (s.to.x - s.from.x) * k; b.pos.z = s.from.z + (s.to.z - s.from.z) * k;
        b.pos.y = s.from.y + (s.to.y - s.from.y) * k + s.arc * 4 * k * (1 - k);
        b.vel.set((s.to.x - s.from.x) / s.dur, 0, (s.to.z - s.from.z) / s.dur); cloakTo(b, 0.6, dt, 6);
        if (k >= 1) { go(b, 'land'); }
      } else {   // land: exposed for a beat, throws a fan, then leaps again
        b.vel.multiplyScalar(Math.exp(-6 * dt)); cloakTo(b, s.t < 0.9 ? 0.15 : 0.8, dt, 5);
        if (s.t < 0.9) { b.expo = 1; b.armor = 0; b.expose(1.45, 'LANDING · EXPOSED'); } else { b.expo = 1; b.armorTag(0.3, 'arm', ''); }
        if (!s.fan && s.t > 0.25) { s.fan = true; kunai(b, 3, { dmg: 4.5 }); }
        if (s.t > 1.2) {
          s.fan = false; s.from.copy(b.pos);
          let best = -1e9; const P = b.P.position, W = b.ctx.world;
          for (let i = 0; i < 6; i++) {   // highest rooftop on a ring 70-110 m from the player
            const a = rnd(0, TAU), r = rnd(70, 110), x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
            const y = Math.max(W.groundHeight(x, z), W.supportHeight(x, z) || 0) + rnd(0, 3);
            if (y > best) { best = y; s.to.set(x, y + FEET, z); }
          }
          s.dur = Math.max(1.3, s.from.distanceTo(s.to) / 52); s.arc = 10 + s.dur * 4;
          b.ctx.fx.smoke?.(_t.copy(b.pos), _d.set(0, 1, 0), 3, 0.5, 0.3); b.ctx.fx.ring(_t.copy(b.pos).setY(b.groundY() + 0.3), C_VIO, 12, 0.9);
          b.aoe(_t.copy(b.pos).setY(b.groundY()), 10, 0.9, 10, 0xa070ff);
          b.expo = 1; b.armorTag(0.3, 'arm', ''); go(b, 'hop');
        }
      }
    } },
];

// ======================================================= shared: ground shockwaves, HUD jamming
const C_CYAN = new THREE.Color(0.55, 0.9, 1), C_AMB = new THREE.Color(1, 0.6, 0.2), C_TEAL = new THREE.Color(0.25, 1, 0.8), C_ORG = new THREE.Color(1, 0.4, 0.15);
const overGround = (b, p) => p.y - Math.max(b.groundY(p.x, p.z), b.ctx.world.supportHeight(p.x, p.z) || 0);
// expanding ring on the floor: hurts anyone still LOW (below maxY) when the front passes; fly over it to dodge
function wvInit(b) { if (!b.wv) { b.wv = []; for (let i = 0; i < 5; i++) b.wv.push({ on: false, t: 0, dur: 1, R: 20, dmg: 10, maxY: 5, hit: false, started: false, col: C_AMB, p: new THREE.Vector3() }); } }
function wave(b, x, z, R, dur, dmg, o = {}) {
  wvInit(b); const w = b.wv.find((q) => !q.on); if (!w) return;
  w.on = true; w.t = -(o.delay || 0); w.R = R; w.dur = dur; w.dmg = dmg; w.maxY = o.maxY ?? 5; w.hit = false; w.col = o.col || C_AMB; w.started = false;
  w.p.set(x, b.groundY(x, z) + 0.3, z);
}
function updWaves(b, dt) {
  if (!b.wv) return; const P = b.P;
  for (const w of b.wv) {
    if (!w.on) continue; w.t += dt; if (w.t < 0) continue;
    if (!w.started) { w.started = true; b.ctx.fx.ring(w.p.clone(), w.col, w.R, w.dur); b.ctx.fx.explosion(w.p.clone(), 0.7, false); }
    if (!w.hit && !P.dead) {
      const d = Math.hypot(P.position.x - w.p.x, P.position.z - w.p.z);
      if (d <= w.R * Math.min(1, w.t / w.dur) && d < w.R && overGround(b, P.position) < w.maxY) { w.hit = true; P.takeDamage(w.dmg * b.dmgK, w.p); P.shake = Math.min(1, P.shake + 0.45); }
    }
    if (w.t >= w.dur) w.on = false;
  }
}
// reversible HUD interference: a CSS class on #hud (static + jitter) for a few seconds; cleared by timer, dispose or death
const JAM_CSS = `#hud.vilJam > *:not(#vilBar){animation:vilJit .11s steps(2) infinite;filter:contrast(1.5) saturate(.2) brightness(1.15)}
#hud.vilJam::after{content:'';position:absolute;inset:0;pointer-events:none;z-index:7;opacity:.22;background:repeating-linear-gradient(0deg,rgba(255,255,255,.55) 0 1px,transparent 1px 3px);animation:vilJit .09s steps(2) infinite}
@keyframes vilJit{0%{transform:translate(0,0)}50%{transform:translate(3px,-2px)}100%{transform:translate(-3px,2px)}}`;
let jamStyle = null;
export function setJam(on, hud = null) {
  const h = typeof document !== 'undefined' ? document.getElementById('hud') : null; if (!h) return;
  if (on && !jamStyle) { jamStyle = document.createElement('style'); jamStyle.textContent = JAM_CSS; document.head.appendChild(jamStyle); }
  if (hud?.setJam) hud.setJam(on); else h.classList.toggle('vilJam', !!on);   // real HUD owns the class (hud.setJam); bench stub falls back
}
function jam(b, secs) { b.jamT = secs; setJam(true, b.ctx.hud); b.ctx.hud.alert?.('SYSTEMS JAMMED', 'warn', secs); b.P.shake = Math.min(1, b.P.shake + 0.25); }
function jamTick(b, dt) { if (b.jamT > 0 && (b.jamT -= dt) <= 0) { b.jamT = 0; setJam(false, b.ctx.hud); } }
export function clearJam(b) { if (b) b.jamT = 0; setJam(false, b?.ctx?.hud); }

// ============================================================ ARCLIGHT
//   1 CONDUCTOR (arcs + lightning strikes) · 2 SHOCK RINGS (dive, floor waves: gain altitude) · 3 FIELD GRID (shield: break the orbs) · 4 OVERVOLT (HUD jamming + blasts)
const orbParts = (b) => ['orb0', 'orb1', 'orb2'].map((id) => b.part(id)).filter(Boolean);
function orbsOnOff(b, on, revive) { for (const p of orbParts(b)) { p.off = !on; if (revive) { p.dead = false; p.hp = p.max; } } b.orbOn = on; b._syncParts?.(); }
function arcBolts(b, n, o = {}) { b.muzzle(0, _m); for (let i = 0; i < n; i++) { _t.copy(b.P.position); _t.x += (i - (n - 1) / 2) * 5; _t.y += 0.8; b.fire('bolt', _m, _t, { speed: 150, dmg: 4, color: 0x6fe3ff, size: 0.6, len: 2.4, ...o }); } }
function strikeAt(b, pos, delay = 0.8, R = 8, dmg = 11) {   // lightning strike: telegraph ring, then a bolt from above
  b.aoe(pos, R, delay, dmg, 0x9fe8ff, { fn: (p) => { b.ctx.fx.sparks?.(p.clone().setY(p.y + 2), C_CYAN); b.ctx.fx.sparks?.(p.clone().setY(p.y + 9), C_CYAN); } });
}
function predict(b, lead, out = _p) { out.copy(b.P.position).addScaledVector(b.P.velocity || ZERO, lead); out.y = b.groundY(out.x, out.z); return out; }

const ARCLIGHT = [
  { from: 1, name: 'CONDUCTOR',
    enter(b) { b.s = { st: 'orbit', t: 0, bn: 0, bt: 0, k: 0 }; armed(b, 0.15, ''); b.charge = 0; b.cast = false; orbsOnOff(b, false); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 6); updWaves(b, dt);
      if (s.st === 'orbit') {
        b.charge = 0; b.orbit(58, 16 + Math.sin(b.tt) * 4, 0.36, dt, 34); b.cast = s.bn > 0;
        if (b.cd('arcs', 2.6)) { s.bn = 4; s.bt = 0; }
        burst(b, dt, 0.16, () => arcBolts(b, 1, { spread: 2.5 }));
        if (b.cd('orb', 7)) { b.muzzle(0, _m); _t.copy(b.P.position); b.fire('orb', _m, _t, { speed: 36, dmg: 9, blast: 7, turn: 0.8, life: 6, shootable: true, hp: 12, size: 1.6, len: 2.4, color: 0x6fe3ff }); }
        if (b.cd('discharge', 6.2)) { go(b, 'discharge'); s.k = 0; b.ctx.hud.alert?.('ARCLIGHT CHARGING', 'warn', 1); }
      } else if (s.st === 'discharge') {
        b.vel.multiplyScalar(Math.exp(-4 * dt)); b.pos.addScaledVector(b.vel, dt); b.cast = true; b.charge = Math.min(1, s.t / 0.8);
        if (s.k < 3 && s.t > 0.5 + s.k * 0.5) { s.k++; strikeAt(b, predict(b, 0.8)); b.ctx.fx.sparks?.(b.pos.clone(), C_CYAN); }
        if (s.t > 2.2) { go(b, 'spent'); b.expose(1.35, 'DISCHARGE SPENT · EXPOSED'); b.cast = false; }
      } else { b.charge = 0; b.orbit(58, 14, 0.3, dt, 22); if (s.t > 1.8) { go(b, 'orbit'); armed(b, 0.15, ''); } }
    } },
  { from: 0.76, name: 'SHOCK RINGS',
    enter(b, shift) { b.s = { st: 'hover', t: 0, bn: 0, bt: 0 }; armed(b, 0.2, ''); b.cast = false; b.charge = 0; orbsOnOff(b, false); if (shift) b.say('rings', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 6); updWaves(b, dt);
      const P = b.P.position;
      if (s.st === 'hover') {
        b.charge = 0; b.cast = false;
        b.ang = (b.ang ?? 0) + 0.5 * dt; _t.set(P.x + Math.cos(b.ang) * 34, Math.max(P.y, b.groundY(P.x, P.z) + 12) - 2, P.z + Math.sin(b.ang) * 34); b.seek(_t, 42, dt, 2.5, 7);
        if (b.cd('arcs', 3.2)) { s.bn = 3; s.bt = 0; } burst(b, dt, 0.14, () => arcBolts(b, 1, { spread: 3 }));
        if (b.cd('dive', 5.2)) { go(b, 'dive'); b.cast = true; }
      } else if (s.st === 'dive') {   // plunges to the floor near the player; the ring marker shows where the shock starts
        const gy = b.groundY(b.pos.x, b.pos.z) + 4.2; _t.set(b.pos.x + (P.x - b.pos.x) * dt * 2, gy, b.pos.z + (P.z - b.pos.z) * dt * 2); b.seek(_t, 64, dt, 6, 3.6);
        b.charge = Math.min(1, s.t / 0.9);
        if (s.t < dt * 1.5) { _d.copy(b.pos); _d.y = b.groundY(_d.x, _d.z) + 0.3; b.ctx.fx.ring(_d, C_CYAN, 24, 0.9); }
        if (s.t > 0.9) go(b, 'slam');
      } else if (s.st === 'slam') {
        b.vel.multiplyScalar(Math.exp(-8 * dt)); b.charge = 1;
        if (s.t < dt * 1.5) { for (let i = 0; i < 3; i++) wave(b, b.pos.x, b.pos.z, 46, 1.5, 12, { delay: i * 0.55, col: C_CYAN, maxY: 6 }); b.ctx.fx.explosion(b.pos.clone(), 1.4, false); b.P.shake = Math.min(1, b.P.shake + 0.4); }
        if (s.t > 1.8) { go(b, 'grounded'); b.expose(1.5, 'GROUNDED · EXPOSED'); b.cast = false; }
      } else {   // grounded: drained, drifting back up
        b.charge = 0; b.vel.y = 6; b.vel.multiplyScalar(Math.exp(-2 * dt)); b.pos.addScaledVector(b.vel, dt); b.keepAbove(3.6, dt);
        if (s.t > 2) { go(b, 'hover'); armed(b, 0.2, ''); }
      }
    } },
  { from: 0.52, name: 'FIELD GRID',
    enter(b, shift) { b.s = { st: 'grid', t: 0, waves: 0, zap: 0 }; orbsOnOff(b, true, true); armed(b, 0.85, 'SHIELDED · DESTROY THE ORBS', 'shd'); b.cast = false; b.charge = 0.3; if (shift) b.say('grid', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 6); updWaves(b, dt);
      const left = orbParts(b).filter((p) => !p.dead);
      b.orbit(48, 13, 0.5, dt, 34);
      if (s.st === 'grid') {
        b.charge = 0.3; b.cast = false;
        if (left.length && (s.zap -= dt) <= 0) { s.zap = 2.1 / Math.max(1, left.length * 0.6); const p = left[(Math.random() * left.length) | 0]; _t.copy(b.P.position); _t.y += 0.8; b.fire('bolt', p.center, _t, { speed: 140, dmg: 5, color: 0x6fe3ff, size: 0.6, len: 2.4, spread: 2 }); }
        if (b.cd('strike', 6.5)) strikeAt(b, predict(b, 0.8), 0.9, 9, 12);
        if (!left.length) { go(b, 'down'); orbsOnOff(b, false); b.expose(1.8, 'FIELD DOWN · EXPOSED'); b.say('fielddown', true); }
      } else if (s.st === 'down') {
        b.charge = 0; if (b.cd('arc', 2.4)) arcBolts(b, 2, { spread: 2.5 });
        if (s.t > 5) { if (s.waves < 1) { s.waves++; orbsOnOff(b, true, true); armed(b, 0.85, 'SHIELDED · DESTROY THE ORBS', 'shd'); go(b, 'grid'); } else { armed(b, 0.2, ''); go(b, 'free'); } }
      } else { if (b.cd('strike', 4.2)) strikeAt(b, predict(b, 0.8), 0.9, 9, 12); if (b.cd('arcs', 2.6)) arcBolts(b, 3, { spread: 2.5 }); }
    } },
  { from: 0.26, name: 'OVERVOLT',
    enter(b, shift) { b.s = { st: 'surge', t: 0 }; orbsOnOff(b, false); b.dmgK *= 1.15; armed(b, 0.2, ''); b.cast = false; b.charge = 0.5; if (shift) b.say('overvolt', true); jam(b, 2.8); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 8); updWaves(b, dt); jamTick(b, dt);
      if (b.cd('jam', 9)) jam(b, 2.8);
      const P = b.P.position;
      if (s.st === 'surge') {
        b.charge = 0.5; b.cast = false; b.orbit(40, 9, 0.9, dt, 52);
        if (b.cd('curtain', 3.6)) {   // a row of strikes marching across the player's path
          _d.copy(P).sub(b.pos); _d.y = 0; _d.normalize(); _q.set(-_d.z, 0, _d.x);
          for (let i = -2; i <= 2; i++) { _p.copy(P).addScaledVector(_q, i * 9); _p.y = b.groundY(_p.x, _p.z); b.aoe(_p, 7, 0.7 + (i + 2) * 0.18, 10, 0x9fe8ff); }
        }
        if (b.cd('fan', 1.8)) arcBolts(b, 5, { spread: 1.5, dmg: 3.5 });
        if (b.cd('overload', 8)) { go(b, 'overload'); b.cast = true; }
      } else if (s.st === 'overload') {   // charging the big blast: sits still, wide open
        b.vel.multiplyScalar(Math.exp(-5 * dt)); b.pos.addScaledVector(b.vel, dt); b.charge = Math.min(1.4, s.t / 1.3 * 1.4); b.cast = true;
        if (s.t < dt * 1.5) { b.expose(1.6, 'OVERCHARGED · EXPOSED'); _d.copy(b.pos); b.ctx.fx.ring(_d, C_CYAN, 34, 1.3); }
        if (s.t > 1.4) { go(b, 'blast'); s.hit = false; }
      } else {   // blast: a sphere of lightning (dodge by distance) plus floor rings
        b.charge = 1.4;
        if (!s.hit) { s.hit = true; b.ctx.fx.explosion(b.pos.clone(), 2, false); b.ctx.fx.ring(b.pos.clone(), C_CYAN, 34, 0.5); if (!b.P.dead && P.distanceTo(b.pos) < 34) b.P.takeDamage(16 * b.dmgK, b.pos); for (let i = 0; i < 2; i++) wave(b, b.pos.x, b.pos.z, 40, 1.2, 10, { delay: 0.2 + i * 0.5, col: C_CYAN }); b.P.shake = Math.min(1, b.P.shake + 0.5); }
        if (s.t > 0.6) { go(b, 'surge'); armed(b, 0.2, ''); b.cast = false; }
      }
    } },
];

// ============================================================ BASTION
//   1 ADVANCE (cannon volleys + arm slams) · 2 SIEGE (howitzer barrage + double hammer) · 3 PLATE OFF (core exposed: stride, stomp, spray) · 4 CORE MELTDOWN
const BH = 5.6;
const cannonsLeft = (b) => (b.partAlive('cannonL') ? 1 : 0) + (b.partAlive('cannonR') ? 1 : 0);
const armsLeft = (b) => (b.partAlive('armL') ? 1 : 0) + (b.partAlive('armR') ? 1 : 0);
// body centre rides 5.6 m above the floor; striding = heavy footfalls with a small camera tremor
function bastionBase(b, dt) {
  b.pos.y = b.groundY() + BH; updWaves(b, dt);
  const P = b.P.position; b.aimPitch = THREE.MathUtils.clamp(Math.atan2(P.y - b.pos.y - 3, Math.max(8, flatDist(b.pos, P))), -0.2, 0.9);
  const sg = Math.sin(b.tt * 2.1) > 0;
  if (sg !== b.fsg) {
    b.fsg = sg;
    if (b.walk > 0.25) { const d = flatDist(b.pos, P); b.P.shake = Math.min(1, b.P.shake + Math.max(0, 1 - d / 120) * 0.22 * b.walk); b.ctx.fx.dust?.(_p.set(b.pos.x + (sg ? 2.2 : -2.2), b.groundY() + 0.2, b.pos.z), 0.9); }
  }
}
function bMove(b, dt, speed, accel = 1.8) {   // walk toward the player (speed 0 = plant the feet)
  const P = b.P.position, dx = P.x - b.pos.x, dz = P.z - b.pos.z, d = Math.hypot(dx, dz) || 1;
  const sp = speed > 0 ? Math.min(speed, Math.max(0, d - 14) * 1.5) : 0, k = 1 - Math.exp(-accel * dt);
  b.vel.x += (dx / d * sp - b.vel.x) * k; b.vel.z += (dz / d * sp - b.vel.z) * k; b.vel.y = 0;
  b.pos.x += b.vel.x * dt; b.pos.z += b.vel.z * dt;
  b.walk = (b.walk || 0) + (Math.min(1, Math.hypot(b.vel.x, b.vel.z) / 7) - (b.walk || 0)) * Math.min(1, dt * 4);
}
function fistAt(b, side, out) { const y = b.group.rotation.y; out.set(b.pos.x + Math.sin(y) * 9 + Math.cos(y) * side * 4.6, 0, b.pos.z + Math.cos(y) * 9 - Math.sin(y) * side * 4.6); out.y = b.groundY(out.x, out.z) + 0.3; return out; }
function pickArm(b) {
  const L = b.partAlive('armL'), R = b.partAlive('armR'); if (!L && !R) return 0; if (!L) return 1; if (!R) return -1;
  const y = b.group.rotation.y, P = b.P.position; return ((P.x - b.pos.x) * Math.cos(y) - (P.z - b.pos.z) * Math.sin(y)) < 0 ? -1 : 1;
}
function volley(b, o = {}) {   // one bolt per surviving cannon (a lost cannon = less fire)
  for (const [id, side] of [['cannonL', -1], ['cannonR', 1]]) if (b.partAlive(id)) { b.model.tip(side, _m); shoot(b, 'bolt', _m, { speed: 115, dmg: 8, color: 0xff7040, size: 1.1, len: 4, spread: 2.5, lead: 0.3, ...o }); }
}
function howitzer(b) {   // lobbed shootable missiles from each live cannon
  for (const [id, side] of [['cannonL', -1], ['cannonR', 1]]) if (b.partAlive(id)) {
    b.model.tip(side, _m); _d.copy(b.P.position).sub(_m).normalize(); _d.y += 0.9;
    b.shots.fire('missile', _m, _d, { speed: 46, dmg: 11, blast: 10, turn: 1.0, life: 6, shootable: true, hp: 16, size: 1.5, len: 3.6, color: 0xff8a40 });
  }
}
function stompTele(b, R, dmg, delay = 0.7) { _p.set(b.pos.x, b.groundY() + 0.3, b.pos.z); b.ctx.fx.ring(_p.clone(), C_ORG, R, delay); b.delayed.push({ t: delay, fn: () => { b.P.shake = Math.min(1, b.P.shake + 0.35); wave(b, b.pos.x, b.pos.z, R, 0.9, dmg, { col: C_ORG, maxY: 5 }); } }); }
function slamStart(b, s, side) {   // side -1 / 1 = one arm, 0 = both
  s.side = side; b.armSlamL = side <= 0; b.armSlamR = side >= 0; b.slamPhase = 'up';
  for (const sd of side ? [side] : [-1, 1]) { fistAt(b, sd, _p); b.ctx.fx.ring(_p.clone(), C_ORG, 22, 0.9); }
}
function slamHit(b, side, R, dmg) {
  b.slamPhase = 'down';
  for (const sd of side ? [side] : [-1, 1]) { fistAt(b, sd, _p); wave(b, _p.x, _p.z, R, 1.0, dmg, { col: C_ORG, maxY: 5.5, delay: sd === 1 && !side ? 0.25 : 0 }); }
  b.P.shake = Math.min(1, b.P.shake + 0.45);
}
const slamOff = (b) => { b.armSlamL = b.armSlamR = false; b.slamPhase = ''; };
const coreOut = (b, out) => { b.model.anchors.core.getWorldPosition(out); return out; };

const BASTION = [
  { from: 1, name: 'ADVANCE',
    enter(b) { b.s = { st: 'walk', t: 0, bn: 0, bt: 0, side: 0 }; armed(b, 0.35, 'PLATED'); b.exposed = false; slamOff(b); },
    tick(b, dt) {
      const s = b.s; s.t += dt; bastionBase(b, dt); b.face(dt, 1.6); const d = flatDist(b.pos, b.P.position);
      if (s.st === 'walk') {
        bMove(b, dt, 7); b.aiming = false;
        if (b.cd('volley', 3.6) && cannonsLeft(b)) go(b, 'aim');
        else if (d < 40 && b.cd('slam', 5.5)) { if (armsLeft(b)) { go(b, 'slamUp'); slamStart(b, s, pickArm(b)); } else go(b, 'stompUp'); }
      } else if (s.st === 'aim') { bMove(b, dt, 0); b.aiming = true; if (s.t > 0.7) { go(b, 'fire'); s.bn = 3 * cannonsLeft(b); s.bt = 0; } }
      else if (s.st === 'fire') { bMove(b, dt, 0); burst(b, dt, 0.3, () => volley(b)); if (s.bn <= 0 && s.t > 1.2) go(b, 'walk'); }
      else if (s.st === 'slamUp') { bMove(b, dt, 0); if (s.t > 0.9) { slamHit(b, s.side, 26, 15); go(b, 'slamDown'); } }
      else if (s.st === 'slamDown') { bMove(b, dt, 0); if (s.t > 0.5) { slamOff(b); go(b, 'stuck'); b.expose(1.35, 'ARM STUCK · EXPOSED'); } }
      else if (s.st === 'stompUp') { bMove(b, dt, 0); if (s.t < dt * 1.5) stompTele(b, 20, 10); if (s.t > 0.9) go(b, 'walk'); }
      else { bMove(b, dt, 0); if (s.t > 1.7) { go(b, 'walk'); armed(b, 0.35, 'PLATED'); } }
    } },
  { from: 0.74, name: 'SIEGE',
    enter(b, shift) { b.s = { st: 'plant', t: 0, n: 0, k: 0, side: 0 }; armed(b, 0.3, 'PLATED'); b.exposed = false; slamOff(b); if (shift) b.say('siege', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; bastionBase(b, dt); b.face(dt, 1.4); const d = flatDist(b.pos, b.P.position);
      if (s.st === 'plant') {
        b.aiming = false; bMove(b, dt, d < 36 ? 0 : 5);
        if (b.cd('barrage', 4.6)) { go(b, 'barrage'); s.n = 1 + 2 * cannonsLeft(b); s.k = 0; s.fired = false; }
        else if (d < 34 && armsLeft(b) && b.cd('hammer', 6.8)) { go(b, 'hammerUp'); slamStart(b, s, armsLeft(b) === 1 ? pickArm(b) : 0); }
      } else if (s.st === 'barrage') {
        bMove(b, dt, 0); b.aiming = true;
        if (s.k < s.n && s.t > 0.4 + s.k * 0.4) { s.k++; predict(b, 0.9 + s.k * 0.15, _p); _p.x += rnd(-7, 7); _p.z += rnd(-7, 7); b.aoe(_p, 12, 1.2, 13, 0xff7030); }
        if (!s.fired && s.t > 0.4) { s.fired = true; howitzer(b); }
        if (s.t > 0.8 + s.n * 0.4) { go(b, 'vent'); b.expose(1.4, 'RELOADING · EXPOSED'); b.aiming = false; }
      } else if (s.st === 'hammerUp') { bMove(b, dt, 0); if (s.t > 1.0) { slamHit(b, s.side, 30, 14); go(b, 'hammerDown'); } }
      else if (s.st === 'hammerDown') { bMove(b, dt, 0); if (s.t > 0.5) { slamOff(b); go(b, 'vent'); b.expose(1.4, 'ARMS STUCK · EXPOSED'); } }
      else { bMove(b, dt, 0); if (s.t > 2.4) { go(b, 'plant'); armed(b, 0.3, 'PLATED'); } }
    } },
  { from: 0.48, name: 'PLATE OFF',
    enter(b, shift) {
      b.s = { st: 'stride', t: 0, side: 0 }; slamOff(b); b.exposed = true; b.armor = 0; b.expose(1.2, 'CORE EXPOSED');
      const p = b.part('plate'); if (p && !p.dead) b.breakPart(p); if (shift) b.say('plateoff', true);
    },
    tick(b, dt) {
      const s = b.s; s.t += dt; bastionBase(b, dt); b.face(dt, 2.4); const d = flatDist(b.pos, b.P.position);
      if (s.st === 'stride') {
        bMove(b, dt, 13, 2.4);
        if (d < 24 || s.t > 3.5) { if (armsLeft(b) && Math.random() < 0.5) { go(b, 'slamUp'); slamStart(b, s, pickArm(b)); } else go(b, 'stompUp'); }
      } else if (s.st === 'stompUp') { bMove(b, dt, 0); if (s.t < dt * 1.5) stompTele(b, 26, 16, 0.8); if (s.t > 1) { go(b, 'spray'); s.fan = false; } }
      else if (s.st === 'slamUp') { bMove(b, dt, 0); if (s.t > 0.8) { slamHit(b, s.side, 28, 16); go(b, 'slamDown'); } }
      else if (s.st === 'slamDown') { bMove(b, dt, 0); if (s.t > 0.4) { slamOff(b); go(b, 'spray'); s.fan = false; } }
      else if (s.st === 'spray') {   // fan of bolts straight out of the exposed core
        bMove(b, dt, 0); b.aiming = true;
        if (!s.fan && s.t > 0.6) { s.fan = true; coreOut(b, _m); for (let i = -3; i <= 3; i++) { _t.copy(b.P.position); _t.x += i * 4; _t.y += 1; b.fire('bolt', _m, _t, { speed: 100, dmg: 6, color: 0xff5030, size: 0.9, len: 3 }); } volley(b); }
        if (s.t > 1.4) { b.aiming = false; go(b, 'vent'); b.expose(1.9, 'CORE VENTING · EXPOSED'); }
      } else { bMove(b, dt, 0); if (s.t > 2.6) { go(b, 'stride'); b.expose(1.2, 'CORE EXPOSED'); } }
    } },
  { from: 0.2, name: 'CORE MELTDOWN',
    enter(b, shift) { b.s = { st: 'rage', t: 0, side: 0 }; slamOff(b); b.dmgK *= 1.2; b.exposed = true; b.armor = 0; b.expose(1.5, 'CORE OVERLOAD'); const p = b.part('plate'); if (p && !p.dead) b.breakPart(p, true); if (shift) b.say('meltdown', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; bastionBase(b, dt); b.face(dt, 2.6); const d = flatDist(b.pos, b.P.position);
      if (s.st === 'rage') {
        bMove(b, dt, 10, 2.6);
        if (b.cd('stomp', 2.6)) stompTele(b, 24, 14, 0.55);
        if (b.cd('fan', 1.6)) { coreOut(b, _m); for (let i = -2; i <= 2; i++) { _t.copy(b.P.position); _t.x += i * 5; _t.y += 1; b.fire('bolt', _m, _t, { speed: 105, dmg: 5, color: 0xff3a20, size: 0.9, len: 3 }); } }
        if (b.cd('guns', 2.2)) volley(b);
        if (d < 36 && armsLeft(b) && b.cd('slam', 4.8)) { go(b, 'slamUp'); slamStart(b, s, pickArm(b)); }
        if (b.cd('sparks', 0.3)) { coreOut(b, _m); b.ctx.fx.sparks?.(_m.clone(), C_ORG); }
      } else if (s.st === 'slamUp') { bMove(b, dt, 2); if (s.t > 0.7) { slamHit(b, s.side, 30, 16); go(b, 'slamDown'); } }
      else { bMove(b, dt, 2); if (s.t > 0.4) { slamOff(b); go(b, 'rage'); } }
    } },
];

// ============================================================ TETRAD
//   1 ARM FLURRY (lunge + jab / grab) · 2 TURRET GRID (shield bubble held by deployed turrets) · 3 MINEFIELD (mines + marked fields, drones) · 4 SYSTEM HIJACK (overclocked turrets, launched debris)
const TUR_HP = 70;
const turAlive = (b) => (b.model.turrets.filter((t) => t.userData.e?.alive).length);
function deploy(b, n, hpK = 1) {
  const P = b.P.position, W = b.ctx.world; let k = 0;
  for (const t of b.model.turrets) {
    if (k >= n) break; if (t.userData.e?.alive) continue;
    const a = rnd(0, TAU), r = rnd(26, 42), x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r, y = Math.max(W.groundHeight(x, z), W.supportHeight(x, z) || 0);
    let e = t.userData.e;
    if (!e) {
      e = t.userData.e = { kind: 'vturret', label: 'AUTO TURRET', group: t, alive: true, health: 1, maxHealth: 1, radius: 2.6, position: new THREE.Vector3(), noAlly: true, knock() {}, bn: 0, fireT: 1, drop: 0, y0: 0 };
      e.takeDamage = (a2, h) => b.ctx.enemies._damage(e, a2, h);
      e.onDeath = () => { t.visible = false; const i = b.ctx.enemies.list.indexOf(e); if (i >= 0) b.ctx.enemies.list.splice(i, 1); };
    }
    e.alive = true; e.health = e.maxHealth = TUR_HP * hpK; e.drop = 0.7; e.y0 = y; e.fireT = 1.2 + k * 0.4; e.bn = 0;
    t.position.set(x, y + 45, z); t.visible = true;
    if (!b.ctx.enemies.list.includes(e)) b.ctx.enemies.list.push(e);
    b.ctx.fx.ring(_p.set(x, y + 0.3, z).clone(), C_TEAL, 6, 0.7); k++;
  }
}
function turretsTick(b, dt, rate) {
  const P = b.P.position;
  for (const t of b.model.turrets) {
    const e = t.userData.e; if (!e || !e.alive) continue;
    if (e.drop > 0) { e.drop -= dt; t.position.y = e.y0 + 45 * Math.max(0, e.drop / 0.7) ** 2; if (e.drop <= 0) { t.position.y = e.y0; b.ctx.fx.explosion(t.position.clone(), 0.6, false); } }
    e.position.set(t.position.x, t.position.y + 1.6, t.position.z);
    t.userData.head.rotation.y = Math.atan2(P.x - t.position.x, P.z - t.position.z);
    if (e.drop > 0 || rate <= 0 || b.P.dead) continue;
    if ((e.fireT -= dt * rate) <= 0) {
      if (e.bn <= 0) { e.bn = 3; }
      e.bn--; e.fireT = e.bn > 0 ? 0.16 : 1.9 + Math.random() * 0.6;
      _m.set(t.position.x, t.position.y + 3.2, t.position.z); _t.copy(P); _t.y += 0.9;
      b.fire('bolt', _m, _t, { speed: 115, dmg: 4, color: 0x40ffc8, size: 0.6, len: 2.2, spread: 1.6, lead: 0 });
    }
  }
}
export function killTurrets(b) {
  const L = b.ctx.enemies.list;
  for (const t of b.model.turrets) { const e = t.userData.e; if (e) { e.alive = false; const i = L.indexOf(e); if (i >= 0) L.splice(i, 1); } t.visible = false; }
  for (const t of b.model.traps) t.userData.on = false;
}
// floor traps: a mine (small, arms in 1.2 s, bursts when the player is near AND low) and a field (big marked disc, shocks while the player is on it)
function layTrap(b, kind, x, z, life = 12) {
  const t = b.model.traps.find((q) => !q.userData.on); if (!t) return;
  const U = t.userData; U.on = true; U.kind = kind; U.R = kind === 'field' ? 9 : 3.2; U.arm = 0; U.life = life; U.acc = 0; t.position.set(x, Math.max(b.groundY(x, z), b.ctx.world.supportHeight(x, z) || 0) + 0.1, z); t.visible = true;
  b.ctx.fx.sparks?.(t.position.clone(), C_TEAL);
}
function trapsTick(b, dt) {
  const P = b.P, pp = P.position;
  for (const t of b.model.traps) {
    const U = t.userData; if (!U.on) continue;
    U.life -= dt; U.arm = Math.min(1, U.arm + dt / (U.kind === 'mine' ? 1.2 : 0.9));
    const h = Math.hypot(pp.x - t.position.x, pp.z - t.position.z), low = !P.dead && overGround(b, pp) < 8;
    if (U.kind === 'mine') {
      if ((U.arm >= 1 && h < U.R + 2.5 && low) || U.life <= 0) {
        b.ctx.fx.explosion(t.position.clone(), 1.0, false); b.ctx.fx.ring(t.position.clone(), C_AMB, 10, 0.4); U.on = false; t.visible = false;
        if (low && h < U.R + 4) { P.takeDamage(14 * b.dmgK, t.position); P.shake = Math.min(1, P.shake + 0.3); }
      }
    } else {
      if (U.arm >= 1 && h < U.R && low && (U.acc -= dt) <= 0) { U.acc = 0.5; P.takeDamage(4 * b.dmgK, t.position); b.ctx.fx.sparks?.(pp.clone(), C_TEAL); P.shake = Math.min(1, P.shake + 0.1); }
      if (U.life <= 0) { U.on = false; t.visible = false; }
    }
  }
}
function armsTo(b, dt, goal, x, y, z, sel = -1) {
  b.armTarget ||= new THREE.Vector3(); if (x !== undefined) b.armTarget.set(x, y, z);
  b.armSel = sel; b.armExt = (b.armExt || 0) + (goal - (b.armExt || 0)) * Math.min(1, dt * 9);
}
function tBolts(b, n, o = {}) { b.muzzle(0, _m); for (let i = 0; i < n; i++) { _t.copy(b.P.position); _t.x += (i - (n - 1) / 2) * 4; _t.y += 0.9; b.fire('bolt', _m, _t, { speed: 115, dmg: 4.5, color: 0x40ffc8, size: 0.6, len: 2.2, ...o }); } }
// remote launch: loose equipment around the player is lifted off the ground (ring marker), then flung at them
function launch(b, n) {
  const P = b.P.position;
  for (let i = 0; i < n; i++) {
    const a = rnd(0, TAU), r = rnd(14, 26), x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r, y = b.groundY(x, z);
    const pos = new THREE.Vector3(x, y + 0.3, z), delay = 0.9 + i * 0.3;
    b.ctx.fx.ring(pos.clone(), C_AMB, 5, delay);
    b.delayed.push({ t: delay, fn: () => { pos.y += 3; const d = b.P.position.clone().sub(pos); d.y += 0.5; b.shots.fire('orb', pos, d, { speed: 56, dmg: 10, blast: 7, size: 2.2, len: 3, color: 0xb08a3a, life: 3.5 }); } });
  }
}
function wing(b, dt, st) {   // lunge → telegraphed jab / grab → recover (exposed)
  const s = b.s, P = b.P;
  if (st === 'lunge') {
    _t.copy(P.position).sub(b.pos).setY(0).normalize().multiplyScalar(-7).add(P.position); _t.y = P.position.y + 1; b.seek(_t, 80, dt, 4, 6); b.face(dt, 10); armsTo(b, dt, 0);
    if (b.pos.distanceTo(P.position) < 15 || s.t > 1.6) { go(b, 'wind'); s.kind = Math.random() < 0.45 ? 'grab' : 'jab'; s.done = false; b.armTarget ||= new THREE.Vector3(); b.armTarget.copy(P.position).addScaledVector(P.velocity || ZERO, 0.25); b.armSel = s.kind === 'grab' ? -1 : (Math.random() * 4) | 0; _p.copy(P.position); _p.y = b.groundY(_p.x, _p.z) + 0.3; b.ctx.fx.ring(_p, s.kind === 'grab' ? C_AMB : C_TEAL, s.kind === 'grab' ? 9 : 6, 0.65); }
  } else if (st === 'wind') {
    b.vel.multiplyScalar(Math.exp(-5 * dt)); b.pos.addScaledVector(b.vel, dt); b.face(dt, 12); armsTo(b, dt, 0.5, undefined, 0, 0, b.armSel);
    if (s.t > 0.65) go(b, 'strike');
  } else if (st === 'strike') {
    b.face(dt, 4); armsTo(b, dt, 1, undefined, 0, 0, b.armSel);
    if (!s.done && s.t > 0.15) {
      s.done = true; const d = b.pos.distanceTo(P.position), grab = s.kind === 'grab';
      if (d < (grab ? 17 : 15) && !P.dead) { P.takeDamage((grab ? 8 : 11) * b.dmgK, b.pos); b.ctx.fx.sparks?.(P.position.clone(), C_TEAL); if (grab && P.velocity) P.velocity.addScaledVector(_d.copy(b.pos).sub(P.position).normalize(), 28); P.shake = Math.min(1, P.shake + 0.3); }
    }
    if (s.t > 0.5) { go(b, 'recover'); b.expose(1.35, 'ARMS EXTENDED · EXPOSED'); }
  }
}

const TETRAD = [
  { from: 1, name: 'ARM FLURRY',
    enter(b) { b.s = { st: 'hover', t: 0 }; armed(b, 0.15, ''); b.bubbleOn = false; b.armExt = 0; deploy(b, 2); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 6); turretsTick(b, dt, 1);
      if (s.st === 'hover') {
        armsTo(b, dt, 0); b.orbit(32, 5, 0.5, dt, 34);
        if (b.cd('bolts', 2.8)) tBolts(b, 3, { spread: 1.5 });
        if (b.cd('lunge', 4)) { go(b, 'lunge'); }
        if (turAlive(b) < 2 && b.cd('redeploy', 14)) deploy(b, 1);
      } else if (s.st === 'recover') { armsTo(b, dt, 0); b.vel.multiplyScalar(Math.exp(-2 * dt)); b.pos.addScaledVector(b.vel, dt); if (s.t > 1.5) { go(b, 'hover'); armed(b, 0.15, ''); } }
      else wing(b, dt, s.st);
    } },
  { from: 0.72, name: 'TURRET GRID',
    enter(b, shift) { b.s = { st: 'grid', t: 0, waves: 0 }; deploy(b, 3); b.bubbleOn = true; armed(b, 0.85, 'SHIELDED · DESTROY TURRETS', 'shd'); if (shift) b.say('grid', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 6); turretsTick(b, dt, 1.25); armsTo(b, dt, 0); b.orbit(44, 10, 0.4, dt, 30);
      if (s.st === 'grid') {
        if (b.cd('bolts', 3)) tBolts(b, 3, { spread: 1.5 });
        if (!turAlive(b)) { go(b, 'open'); b.bubbleOn = false; b.expose(1.7, 'EXPOSED · TURRETS DOWN'); b.say('open', true); }
      } else if (s.st === 'open') {
        if (b.cd('pair', 2.6)) tBolts(b, 2, { spread: 1.5 });
        if (s.t > 5) { if (s.waves < 1) { s.waves++; deploy(b, 2); b.bubbleOn = true; armed(b, 0.85, 'SHIELDED · DESTROY TURRETS', 'shd'); go(b, 'grid'); } else { armed(b, 0.2, ''); go(b, 'free'); } }
      } else { if (b.cd('trio', 2.4)) tBolts(b, 3, { spread: 1.5 }); if (b.cd('orb', 6)) { b.muzzle(0, _m); _t.copy(b.P.position); b.fire('orb', _m, _t, { speed: 40, dmg: 8, blast: 6, turn: 0.7, life: 6, shootable: true, hp: 12, size: 1.4, len: 2.2, color: 0x40ffc8 }); } }
    } },
  { from: 0.48, name: 'MINEFIELD',
    enter(b, shift) { b.s = { st: 'sweep', t: 0, k: 0 }; b.bubbleOn = false; armed(b, 0.2, ''); b.spawnDrones(2, 'LAB DRONE', 0.9); if (shift) b.say('mines', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 6); turretsTick(b, dt, 1); trapsTick(b, dt);
      if (s.st === 'sweep') {
        armsTo(b, dt, 0); b.orbit(40, 12, 0.45, dt, 30);
        if (b.cd('bolts', 2.4)) tBolts(b, 3, { spread: 1.5 });
        if (b.cd('lay', 3.4)) { go(b, 'plant'); s.k = 0; }
        if (!b.minionsAlive() && b.cd('drones', 12)) b.spawnDrones(2, 'LAB DRONE', 0.9);
      } else {   // plant: the four arms reach down and seed a net of mines around the player's path, plus a marked field underneath
        b.vel.multiplyScalar(Math.exp(-3 * dt)); b.pos.addScaledVector(b.vel, dt); const g = predict(b, 1.0, _p);
        armsTo(b, dt, 0.8, g.x, g.y, g.z, -1);
        if (s.k === 0 && s.t > 0.5) { s.k = 1; layTrap(b, 'field', g.x, g.z, 9); for (let i = 0; i < 3; i++) { const a = i * 2.09 + rnd(0, 1); layTrap(b, 'mine', g.x + Math.cos(a) * 12, g.z + Math.sin(a) * 12, 13); } }
        if (s.t < dt * 1.5) b.expose(1.3, 'ARMS BUSY · EXPOSED');
        if (s.t > 1.6) { go(b, 'sweep'); armed(b, 0.2, ''); }
      }
    } },
  { from: 0.24, name: 'SYSTEM HIJACK',
    enter(b, shift) { b.s = { st: 'orbit', t: 0, k: 0 }; b.bubbleOn = false; b.dmgK *= 1.15; armed(b, 0.2, ''); deploy(b, 2, 1.4); b.spawnDrones(2, 'LAB DRONE', 0.9); if (shift) b.say('hijack', true); },
    tick(b, dt) {
      const s = b.s; s.t += dt; b.face(dt, 8); trapsTick(b, dt);
      turretsTick(b, dt, s.st === 'overload' ? 0 : 2);
      if (s.st === 'orbit') {
        armsTo(b, dt, 0); b.orbit(34, 8, 0.7, dt, 40);
        if (b.cd('trio', 2.2)) tBolts(b, 3, { spread: 1.5 });
        if (b.cd('hijack', 7)) { go(b, 'hijack'); b.ctx.hud.alert?.('TETRAD · SYSTEM HIJACK', 'warn', 1.4); }
        else if (b.pos.distanceTo(b.P.position) < 24 && b.cd('grab', 6)) { go(b, 'lunge'); }
        if (!b.minionsAlive() && b.cd('drones', 12)) b.spawnDrones(2, 'LAB DRONE', 0.9);
      } else if (s.st === 'hijack') {   // arms raised, equipment around the player lifts off the floor
        b.vel.multiplyScalar(Math.exp(-4 * dt)); b.pos.addScaledVector(b.vel, dt); armsTo(b, dt, 0.9, b.pos.x, b.pos.y + 14, b.pos.z, -1);
        if (s.t < dt * 1.5) launch(b, 4);
        if (s.t > 1.6) { go(b, 'overload'); b.expose(1.5, 'HIJACK OVERLOAD · EXPOSED'); }
      } else if (s.st === 'overload') { armsTo(b, dt, 0); b.vel.multiplyScalar(Math.exp(-2 * dt)); b.pos.addScaledVector(b.vel, dt); if (s.t > 2.6) { go(b, 'orbit'); armed(b, 0.2, ''); } }
      else if (s.st === 'recover') { armsTo(b, dt, 0); b.vel.multiplyScalar(Math.exp(-2 * dt)); b.pos.addScaledVector(b.vel, dt); if (s.t > 1.2) { go(b, 'orbit'); armed(b, 0.2, ''); } }
      else wing(b, dt, s.st);
    } },
];

export const BRAINS = { gunmetal: GUNMETAL, vantage: VANTAGE, nightjar: NIGHTJAR, arclight: ARCLIGHT, bastion: BASTION, tetrad: TETRAD };
export const HITS = { vantage: vantageOnHit, nightjar: nOnHit };
export const FLEE = {
  bastion: { dur: 4, tick(b, dt) { _d.copy(b.pos).sub(b.P.position); _d.y = 0; _d.normalize(); b.vel.copy(_d).multiplyScalar(16); b.pos.addScaledVector(b.vel, dt); b.walk = 1; bastionBase(b, dt); const a = Math.atan2(_d.x, _d.z); b.group.rotation.y += Math.atan2(Math.sin(a - b.group.rotation.y), Math.cos(a - b.group.rotation.y)) * Math.min(1, 3 * dt); } },
  tetrad: { dur: 3, tick(b, dt) { killTurrets(b); b.bubbleOn = false; b.seek(_t.set(b.pos.x + b.vel.x + 1, b.pos.y + 70, b.pos.z + 40), 85, dt, 1.5, 4); } },
  nightjar: { dur: 3, tick(b, dt) {      // runs away over the rooftops: target height follows the tallest surface ahead (hops roof to roof, never through them)
    cloakTo(b, 1, dt, 3); const W = b.ctx.world;
    _t.copy(b.pos).sub(b.P.position); _t.y = 0; _t.normalize(); const dx = _t.x, dz = _t.z;
    _t.multiplyScalar(60).add(b.pos);
    let top = 0; for (let k = 1; k <= 4; k++) { const x = b.pos.x + dx * 15 * k, z = b.pos.z + dz * 15 * k; top = Math.max(top, W.groundHeight(x, z), W.supportHeight(x, z) || 0); }
    _t.y = Math.max(top, W.groundHeight(b.pos.x, b.pos.z), W.supportHeight(b.pos.x, b.pos.z) || 0) + FEET + 0.8;
    b.seek(_t, 80, dt, 2, FEET);
  } },
};

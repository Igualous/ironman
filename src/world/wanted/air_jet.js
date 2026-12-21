// ---------------------------------------------------------------------------
// Wanted AirForce — fixed-wing flight model + fighter jet dogfight AI + recon plane.
// Flight model: heading `fw` rotates toward a desired direction at a limited turn rate (omega), body-up `upv` is carried
// along (so loops go over the top), wings level toward world-up with a bank proportional to the turn → Immelmann / split-S
// look right. Jets never hover: speed stays in [MIN, MAX]; climbing bleeds speed, diving gains it.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { rnd, clamp, flat, V, UP } from './air_util.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _ax = new THREE.Vector3(), _r = new THREE.Vector3(), _w = new THREE.Vector3(), _to = new THREE.Vector3(), _aim = new THREE.Vector3();
const _m = new THREE.Matrix4(), _fw0 = new THREE.Vector3(0, 0, -1);
const MIN = 85, MAX = 215;

export function jetSpawnInit(af, u) {
  const P = af.P;
  const isJet = u.type === 'jet';
  _to.set(P.x - u.pos.x, 0, P.z - u.pos.z).normalize();
  u.fw.copy(_to); u.upv = V(0, 1, 0); u.bank = 0;
  u.spd = isJet ? 140 : 62; u.spdT = u.spd; u.omega = isJet ? 1.5 : 0.45; u.des = u.fw.clone(); u.st = isJet ? 'ingress' : 'loiter';
  u.boost = 0; u.runs = 0; u.gun = rnd(0.5, 1.5); u.msl = rnd(3, 6); u.lock = 0; u.burst = 0; u.bT = 0; u.lat = (u.slot % 2 ? 1 : -1) * rnd(70, 140); u.t0 = 0; u.stT = 0; u.avoid = false; u.avT = 0; u.run = false;
  u.c = V(P.x, 0, P.z); u.dirSign = Math.random() < 0.5 ? 1 : -1; u.reconAng = Math.atan2(u.pos.z - P.z, u.pos.x - P.x);
  orient(u);
}

// rotate heading toward `des` (unit) by at most omega*dt, carrying body-up and levelling the wings
function steer(u, des, omega, dt) {
  const fw = u.fw;
  const ang = Math.acos(clamp(fw.dot(des), -1, 1)), step = Math.min(ang, omega * dt);
  let bank = 0;
  if (step > 1e-5) {
    _ax.crossVectors(fw, des);
    if (_ax.lengthSq() < 1e-10) _ax.crossVectors(fw, u.upv);   // exactly behind: turn about the wing axis
    _ax.normalize(); fw.applyAxisAngle(_ax, step); u.upv.applyAxisAngle(_ax, step);
    bank = _ax.y * (step / dt) * 0.9;
  }
  fw.normalize(); u.upv.addScaledVector(fw, -u.upv.dot(fw)).normalize();
  u.bank += (clamp(bank, -1.25, 1.25) - u.bank) * Math.min(1, dt * 4);
  _w.copy(UP).addScaledVector(fw, -UP.dot(fw));
  if (_w.lengthSq() > 0.02) {
    _w.normalize();
    if (Math.abs(u.bank) > 1e-3) { _r.crossVectors(fw, _w); _w.multiplyScalar(Math.cos(u.bank)).addScaledVector(_r, -Math.sin(u.bank)); }
    const a2 = Math.atan2(fw.dot(_ax.crossVectors(u.upv, _w)), u.upv.dot(_w));
    u.upv.applyAxisAngle(fw, clamp(a2, -2.4 * dt, 2.4 * dt));
  }
}
function orient(u) {
  _r.crossVectors(u.fw, u.upv).normalize();
  _m.makeBasis(_r, u.upv, _a.copy(u.fw).negate());
  u.group.quaternion.setFromRotationMatrix(_m);
}

export function jetMove(af, u, dt) {
  const p = u.pos, fw = u.fw, boost = u.boost > 0;
  steer(u, u.des, u.omega * (u.jink > 0 ? 1.25 : 1) * (u.avoid ? 1.3 : 1), dt);
  u.boost -= dt;
  u.spd += clamp(u.spdT - u.spd, -35 * dt, 55 * dt) - fw.y * 30 * dt;
  u.spd = clamp(u.spd, MIN * (u.type === 'recon' ? 0.55 : 1), MAX + (boost ? 25 : 0));
  p.addScaledVector(fw, u.spd * dt);
  const sh = af.world.supportHeight(p.x, p.z) + (u.type === 'recon' ? 80 : 18);
  if (p.y < sh) { p.y = sh; if (fw.y < 0) { fw.y *= 0.5; fw.normalize(); } }
  orient(u);
  if (u.m.burn) {
    const k = clamp((u.spd - 90) / 100, 0.15, 1.3) * (boost ? 1.35 : 1) * (0.9 + Math.random() * 0.2);
    u.m.f1.scale.z = 6 * k; u.m.f2.scale.z = 3.4 * k;
  }
  if (u.m.strobe) u.m.strobe.visible = Math.sin(af.t * 7 + u.id) > 0.85;
  af.sound(u);
}

// ------------------------------------------------------------------------------------------ fighter jets
export function jetThink(af, u, dt) {
  const sys = af.sys, P = af.P, p = u.pos, fw = u.fw, pv = af.player.velocity, st = sys.state, world = af.world;
  _to.set(P.x - p.x, P.y + 1 - p.y, P.z - p.z); const range = _to.length(); _to.divideScalar(range || 1);
  const dotF = fw.dot(_to), ang = Math.acos(clamp(dotF, -1, 1));
  u.dist3 = range; u.stT += dt;
  // sensing
  u.senseT -= dt;
  if (u.senseT <= 0 && !u.leaving) { u.senseT = 0.4; const sees = !af.player.dead && sys.canSee(p, { range: 900, air: true }); u.seesT = sees ? 0 : u.seesT + 0.4; sys.report?.(u.e, sees); }
  // terrain / building probe: 1.0 s and 2.2 s ahead, plus a ground floor
  u.avT -= dt;
  if (u.avT <= 0) {
    u.avT = 0.07; let av = false;
    for (const k of [0.9, 1.8, 2.8]) {
      _a.copy(p).addScaledVector(fw, u.spd * k);
      if (_a.y < world.supportHeight(_a.x, _a.z) + 38 + u.spd * 0.1 * (k - 0.9) || world.pointInSolid(_a)) { av = true; break; }
    }
    u.avoid = av;
  }
  // evasive jink when the reticle is on us
  u.jinkCD -= dt;
  if (u.jink > 0) u.jink -= dt;
  else if (u.jinkCD <= 0 && u.st !== 'leave' && af.aimedAt(u, 0.99, 700)) {
    u.jinkCD = rnd(3.5, 5.5); u.jink = rnd(0.9, 1.3); u.boost = 1.2;
    _a.set(rnd(-1, 1), rnd(-0.5, 0.7), rnd(-1, 1)).normalize(); u.jinkDir = (u.jinkDir || V()).copy(_a);
  }
  u.run = false;
  const des = u.des;
  // ---- state machine
  if (u.leaving && u.st !== 'leave') u.st = 'leave';
  switch (u.st) {
    case 'ingress': {
      _aim.set(P.x, Math.max(P.y + 70, world.groundHeight(P.x, P.z) + 150), P.z);
      des.subVectors(_aim, p).normalize(); u.spdT = 150;
      if (range < 1100) { u.st = 'attack'; u.stT = 0; af.say('jets', 'Fighters inbound. Weapons free.', 'AIR WING'); }
      break;
    }
    case 'attack': {
      u.spdT = 150 + u.aggr * 12;
      const tl = clamp(range / (u.spd + 60), 0, 1.4) * 0.85;
      _aim.set(P.x + pv.x * tl, P.y + 2 + pv.y * tl, P.z + pv.z * tl);
      // curved lateral approach, decays inside 250 m so the guns can line up
      _b.set(-_to.z, 0, _to.x).multiplyScalar(u.lat * clamp((range - 150) / 450, 0, 1));
      _aim.add(_b); _aim.y += clamp(range * 0.07, 0, 60);
      const sh = world.supportHeight(_aim.x, _aim.z) + 70; if (_aim.y < sh) _aim.y = sh;
      des.subVectors(_aim, p).normalize();
      u.run = range < 700 && dotF > 0.7;
      // guns: nose within ~8° and in range (bursts, token-gated)
      u.gun -= dt;
      if (u.burst <= 0 && u.gun <= 0 && range < 450 && ang < 0.14 && !af.player.dead && u.seesT < 2 && af.token(u, 1.1)) { u.burst = 11; u.bT = 0; u.gun = rnd(2.2, 3.6) / (1 + u.aggr * 0.3); }
      if (u.burst > 0) {
        u.bT -= dt;
        if (u.bT <= 0) {
          u.bT = 0.06; u.burst--;
          const tl2 = range / 330; _a.set(P.x + pv.x * tl2, P.y + 0.5 + pv.y * tl2, P.z + pv.z * tl2).sub(p).normalize();
          _a.x += rnd(-0.012, 0.012); _a.y += rnd(-0.012, 0.012); _a.z += rnd(-0.012, 0.012); _a.normalize();
          _b.copy(p).addScaledVector(fw, 8); _b.y -= 0.6;
          if (sys.shoot) sys.shoot(_b.clone(), _a.clone(), 330, 5, { sound: 'heavy' }); else af.enemies.fireShot(_b, _a, 330, 5);
          if (u.burst <= 0) af.tokenFree(u);
        }
      }
      // missile: lock warning (1.7 s), then launch; dodgeable (slow turn rate)
      u.msl -= dt;
      if (u.lock <= 0 && u.msl <= 0 && range > 300 && range < 900 && ang < 0.55 && !af.player.dead && u.seesT < 2 && af.token(u, 2.4)) {
        u.lock = 1.7; sys.alert?.('MISSILE LOCK', 'crit'); audio.warning?.();
      }
      if (u.lock > 0) {
        u.lock -= dt;
        if (ang > 0.9 || range > 1000) { u.lock = 0; u.msl = 3; af.tokenFree(u); }
        else if (u.lock <= 0) {
          _b.copy(p).addScaledVector(fw, 6); _b.y -= 1.2;
          af.fireMissile(u, _b, _a.copy(fw).multiplyScalar(u.spd), { spd: 120, turn: 0.95, dmg: 30, life: 10, acc: 40, size: 1.2 });
          u.msl = rnd(11, 17) / (1 + u.aggr * 0.25); af.tokenFree(u);
        }
      }
      // pass finished (overshoot) → extend
      if (range < 75 || (dotF < 0.05 && range < 520 && u.stT > 1.5)) { u.st = 'extend'; u.stT = 0; u.extT = rnd(2.4, 3.6); u.burst = 0; u.runs++; _a.copy(fw); u.exDir = (u.exDir || V()).set(_a.x, 0.12, _a.z).normalize(); u.boost = 2.5; }
      break;
    }
    case 'extend': {   // burn straight out, then pick the turn-around
      u.spdT = 190; des.copy(u.exDir); u.boost = Math.max(u.boost, 0.1);
      if (u.stT > u.extT) {
        const alt = p.y - world.groundHeight(p.x, p.z);
        u.st = alt > 300 && Math.random() < 0.5 ? 'splits' : 'immel'; u.stT = 0; u.lat = -u.lat * rnd(0.6, 1.2);
      }
      break;
    }
    case 'immel': {   // pull up and over the top, half-roll upright, come back onto the target
      u.spdT = 175;
      if (u.stT < 1.15) des.set(fw.x * 0.25, 1, fw.z * 0.25).normalize();
      else { des.copy(_to); if (u.stT > 1.7 && dotF > 0.35) { u.st = 'attack'; u.stT = 0; } }
      if (u.stT > 5) { u.st = 'attack'; u.stT = 0; }
      break;
    }
    case 'splits': {  // half-roll, dive through the bottom, re-engage from below/behind
      u.spdT = 205;
      if (u.stT < 1.1) des.set(fw.x * 0.2, -1, fw.z * 0.2).normalize();
      else { des.copy(_to); if (u.stT > 1.6 && dotF > 0.35) { u.st = 'attack'; u.stT = 0; } }
      if (u.stT > 5) { u.st = 'attack'; u.stT = 0; }
      break;
    }
    case 'leave': {   // RTB: away from the player, gentle climb
      u.spdT = 170; _a.set(p.x - P.x, 0, p.z - P.z); if (_a.lengthSq() < 4) _a.copy(fw); _a.normalize(); des.set(_a.x, 0.12, _a.z).normalize();
      break;
    }
    default: u.st = 'attack';
  }
  // safety / separation / jink overrides
  if (u.avoid) { des.set(fw.x * 0.35, 1, fw.z * 0.35).normalize(); }
  else {
    af.sep(u, u.sepV, 150, 2.2); if (u.sepV.lengthSq() > 1e-4) { des.add(u.sepV).normalize(); }
    if (u.jink > 0 && u.jinkDir) des.addScaledVector(u.jinkDir, 1.0).normalize();
  }
  // altitude ceiling so loops stay in view
  if (p.y > world.groundHeight(p.x, p.z) + 900 && des.y > 0) des.y = -0.1;
}

// ------------------------------------------------------------------------------------------ recon plane
export function reconThink(af, u, dt) {
  const sys = af.sys, P = af.P, p = u.pos, world = af.world, st = sys.state;
  u.dist3 = Math.hypot(p.x - P.x, p.y - P.y, p.z - P.z);
  if (u.leaving) { _a.set(p.x - P.x, 0, p.z - P.z).normalize(); u.des.set(_a.x, 0.1, _a.z).normalize(); u.spdT = 75; return; }
  // loiter circle follows the pursuit; it widens while the hunt goes wider
  const C = st === 'active' ? P : sys.lastKnown;
  u.c.x += (C.x - u.c.x) * Math.min(1, dt * 0.15); u.c.z += (C.z - u.c.z) * Math.min(1, dt * 0.15);
  const R = st === 'active' ? 380 : st === 'lost' ? 460 : st === 'search' ? 580 : 820;
  u.reconR = (u.reconR || R) + (R - (u.reconR || R)) * Math.min(1, dt * 0.2);
  u.reconAng += u.dirSign * dt * (u.spd / u.reconR);
  const gx = u.c.x + Math.cos(u.reconAng + u.dirSign * 0.35) * u.reconR, gz = u.c.z + Math.sin(u.reconAng + u.dirSign * 0.35) * u.reconR;
  const gy = Math.max(world.groundHeight(gx, gz) + 330, P.y + 220);
  u.des.set(gx - p.x, (gy - p.y) * 0.5, gz - p.z).normalize(); u.spdT = 68;
  u.avoid = false;
  af.sep(u, u.sepV, 150, 1.5); if (u.sepV.lengthSq() > 1e-4) u.des.add(u.sepV).normalize();
  // huge sensor range (air flag): feeds sys.report
  u.senseT -= dt;
  if (u.senseT <= 0) { u.senseT = 0.5; const sees = !af.player.dead && sys.canSee(p, { range: 1100, air: true }); u.seesT = sees ? 0 : u.seesT + 0.5; sys.report?.(u.e, sees); if (sees) af.say('recon', 'Recon has the target. Feeding coordinates.', 'RECON'); }
}

// wreck of a jet / recon: keeps its momentum, noses over, rolls, burns until it hits something
export function flyCrash(af, u, dt) {
  const p = u.pos, c = u.cv, fw = u.fw;
  c.t += dt;
  c.vy -= 32 * dt;
  fw.y = clamp(fw.y - dt * 0.7, -0.95, 1); fw.normalize();
  u.spd = Math.max(40, u.spd * (1 - dt * 0.05));
  p.x += fw.x * u.spd * dt; p.z += fw.z * u.spd * dt; p.y += (fw.y * u.spd + c.vy) * dt;
  u.upv.applyAxisAngle(fw, c.spin * dt);
  orient(u);
  u.smokeT -= dt; if (u.smokeT <= 0) { u.smokeT = 0.05; af.fx.smoke?.(p.clone(), _a.set(0, 1, 0), 2.4, 0.5, 0.05); if (Math.random() < 0.3) af.fx.sparks?.(p.clone()); }
  if (u.m.burn) { u.m.f1.scale.z = 9 * (0.7 + Math.random() * 0.6); }
  af.sound(u);
  if (p.y < af.world.groundHeight(p.x, p.z) + 3 || af.world.pointInSolid(p)) af.impact(u, true);
}
void flat; void _fw0;

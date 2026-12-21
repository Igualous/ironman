import * as THREE from 'three';
import { audio } from '../audio.js';
import { quality } from '../quality.js';
import { rayHitEnemy, pointHitEnemy, segmentHitEnemy } from '../enemies.js';
import { hitEnemy, blastEnemies, knock } from './react.js';
import { LaserPool, FlarePool, GroundWaves, MissilePool } from './fx.js';
import { Ability } from './ability-base.js';
import { GuidedMissiles, HeavyMissile, Shockwave, EnergyField, AutoTurrets, CombatDrones, POWER_INFO } from './powers.js';
import { loadout, DEFAULTS, COMPAT, compatible } from './loadout.js';

// ---------------------------------------------------------------------------
// E / Q — two powers per armor (slot 0 = E, slot 1 = Q), chosen in the garage
// (combat/loadout.js: compatibility table, defaults, persistence). The notes
// below describe the single-power core that both slots share.
//
// Architecture
//  - SUIT_ABILITY is the explicit armor → power table. Every playable armor
//    id must appear here; validateAbilityMap() checks it (and that every
//    power exists) at load, and abilityFor() never falls back to another
//    armor's power: an unknown armor simply has no special.
//  - ABILITIES holds the power classes. A power is a small state machine
//    (prep → transform → execute → recover) that drives the body through a
//    clip owned on armor/combat.js (Combat.perform), its own props on the
//    suit (hatches, nano emitters, a cannon...), pooled FX (combat/fx.js),
//    damage + enemy reactions (combat/react.js) and sounds (audio.js).
//    To add one: write a class with static meta { name, short, cooldown,
//    energy }, start(), update(dt) → false when finished, cancel(); register
//    it in ABILITIES and map armor ids to it in SUIT_ABILITY.
//  - AbilitySystem (one per WeaponSystem) resolves the power for the armor
//    being worn — re-resolved whenever the armor changes — and owns the
//    cooldown, the pools and the free-flying projectiles (missiles, bolts,
//    the Mark XLII gauntlet) so they outlive the power that launched them.
// ---------------------------------------------------------------------------

export const SUIT_ABILITY = Object.freeze({
  // classic plated Marks: coordinated micro-missiles, by generation
  mk1: 'missiles', mk2: 'missiles', mk3: 'missiles', 'ch2-mk4': 'missiles', 'ch2-mk5': 'missiles', mk6: 'missiles', mk7: 'missiles',
  mk42: 'gauntlet',     // prehensile: the gauntlet flies on its own
  mk50: 'laserSpin',    // nanotech: emitters grow, 360° laser sweep
  mk85: 'nanoCannon',   // nanotech: forms a heavy cannon, one massive shot
  warmachine: 'ordnance',  // shoulder gun suppression + shoulder rockets
  hulkbuster: 'slam',      // seismic ground slam
  stealth: 'blitz',        // multi-target hyper-speed strikes
});

// Micro-missiles per generation: how many, from where, how fast, how they
// fly. points: 'forearm' | 'shoulder' | 'hip' | 'back' (both sides each).
export const MISSILE_GEN = Object.freeze({
  mk1: { count: 2, speed: 70, turn: 1.6, wobble: 2.4, delay: 0.16, points: ['forearm'], trail: 0.9, dmg: 34, color: 0xffb060 },
  mk2: { count: 4, speed: 105, turn: 2.2, wobble: 2.0, delay: 0.1, points: ['forearm'], trail: 0.8, dmg: 28, color: 0xffc070 },
  mk3: { count: 4, speed: 120, turn: 2.6, wobble: 1.8, delay: 0.09, points: ['forearm', 'shoulder'], trail: 0.75, dmg: 30, color: 0xffd27a },
  'ch2-mk4': { count: 4, speed: 125, turn: 2.8, wobble: 1.7, delay: 0.085, points: ['shoulder', 'forearm'], trail: 0.7, dmg: 30, color: 0xffd27a },
  'ch2-mk5': { count: 2, speed: 115, turn: 2.6, wobble: 1.6, delay: 0.1, points: ['forearm'], trail: 0.65, dmg: 28, color: 0xffd8a0 },
  mk6: { count: 6, speed: 135, turn: 3.0, wobble: 1.6, delay: 0.07, points: ['forearm', 'hip', 'shoulder'], trail: 0.7, dmg: 30, color: 0xffd890 },
  mk7: { count: 8, speed: 150, turn: 3.4, wobble: 1.5, delay: 0.055, points: ['shoulder', 'back', 'forearm', 'hip'], trail: 0.65, dmg: 32, color: 0xffe0a0 },
});

const MISSILE_COOLDOWN = 4;

const UP_N = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);
const DOWN_Y = new THREE.Vector3(0, -1, 0);
const smooth = (u) => { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); };

// ======================================================= MICRO-MISSILES ==
// Compartments open on the armor (shoulder pods where the suit has them,
// otherwise procedural hatches that swing out of the forearms / thighs /
// shoulders / back), the missiles leave one by one from alternating ports,
// each picks a target and flies its own curved path, then the hatches close.
class MicroMissiles extends Ability {
  static meta = { name: 'MICRO-MISSILES', short: 'MISSILES', cooldown: MISSILE_COOLDOWN, energy: 10 };
  start() {
    const id = this.p.def.id;
    const cfg = this.cfg = MISSILE_GEN[id];
    if (!cfg) throw new Error(`missiles: no generation config for ${id}`);
    this.ports = this.sys.hatches(this.S, cfg.points);
    this.targets = this.sys.targets({ range: 800, max: cfg.count, cone: -1, los: false });
    this.aim = this.targets.length ? null : this.sys.aimPoint(new THREE.Vector3());
    // crosshair on a car or a person with no hostile ahead: fire where aimed
    if (this.targets.length && this.sys.havoc) {
      const o = this.p.camera.getWorldPosition(_v1), d = this.p.aimDirection(_v2);
      const civ = this.sys.havoc.raycast(o, d, 400);
      const ahead = this.targets.some((T) => _v3.copy(T.e.position).sub(o).normalize().dot(d) > 0.87);
      if (civ && !ahead) { this.targets = []; this.aim = this.sys.aimPoint(new THREE.Vector3()); }
    }
    this.fired = 0;
    this.next = 0.3;                       // hatches open first
    // in flight the salvo leaves without taking the body (no hover-lock)
    if (this.onGround) this.body('volley', () => this.phase !== 'close');
    this.phase = 'open';
    this.p.podTimer = 2.5;                 // shoulder pods (Mk VII / War Machine) swing open
    audio.hatch(0.8);
    this.sys.hud?.jarvis?.('Micro-missile barrage deployed.');
  }
  update(dt) {
    this.t += dt;
    const open = this.phase === 'close' ? Math.max(0, 1 - (this.t - this.closeAt) / 0.28) : smooth(this.t / 0.25);
    for (const h of this.ports) this.sys.setHatch(h, open);
    if (this.phase === 'open' && this.t >= this.next) {
      if (this.fired < this.cfg.count) {
        const port = this.ports[this.fired % this.ports.length];
        const T = this.targets.length ? this.targets[this.fired % this.targets.length] : null;
        this.sys.launchMissile(port, T?.e || null, this.aim, this.cfg, this.fired);
        this.fired++;
        this.next = this.t + this.cfg.delay;
        this.p.combat.jolt(0.25);
      } else if (this.t >= this.next + 0.12) {
        this.phase = 'close';
        this.closeAt = this.t;
        audio.hatch(0.5);
      }
    }
    if (this.phase === 'close' && this.t - this.closeAt > 0.3) { this.cleanup(); return false; }
    return true;
  }
  cleanup() { for (const h of this.ports || []) this.sys.setHatch(h, 0); }
}

// ================================================= MARK L: LASER SPIN 360 ==
// Nanites flow out of the reactor and grow emitter rings + fins on both
// forearms and hands, the boots lift the suit, it turns a full 360° with
// the arms spread while every emitter fires, the beams sweep the area, then
// the emitters dissolve back and the suit settles.
class LaserSpin extends Ability {
  static meta = { name: 'NANO LASER ARRAY', short: 'LASER 360', cooldown: 9, energy: 28 };
  start() {
    this.props = this.sys.nanoEmitters(this.S);
    this.yaw0 = this.p.bodyYaw;
    this.grounded0 = this.p.grounded;
    this.body('spin', () => this.phase !== 'land');
    this.phase = 'form';
    audio.nanoForm(0.55);
    const q = quality.p;
    this.trailN = q.particles >= 0.8 ? 2 : q.particles >= 0.6 ? 1 : 0;
    this.lasers = [];
    this.hist = [];
    this.hitT = new Map();
    this.knocked = new Set();
    this.cutT = new Map();
    this.spin = 0;
  }
  // emitter world positions + beam directions (from the forearm/hand frames)
  _emitters(out) {
    out.length = 0;
    for (const key of ['left', 'right']) {
      const A = this.S.arms[key];
      const sd = A.side;
      // hand: straight out of the palm side of the spread arm
      A.palm.getWorldPosition(_v1);
      A.wristRoll.getWorldPosition(_v2);
      A.elbow.getWorldPosition(_v3);
      const along = _v4.subVectors(_v2, _v3).normalize();   // forearm direction (out to the hand)
      out.push({ from: _v1.clone().addScaledVector(along, 0.06 * this.s), dir: along.clone().setY(along.y * 0.05).normalize() });
      // forearm emitter: angled up and back from the outer forearm
      const mid = _v3.clone().lerp(_v2, 0.5);
      const fwd = new THREE.Vector3(-Math.sin(this.p.bodyYaw), 0, -Math.cos(this.p.bodyYaw));
      const side = new THREE.Vector3().crossVectors(fwd, UP).multiplyScalar(-sd);   // outward of this arm
      out.push({ from: mid, dir: side.clone().multiplyScalar(0.55).addScaledVector(fwd, -0.75 * sd).add(_v4.set(0, 0.06, 0)).normalize() });
      out.push({ from: mid.clone(), dir: side.clone().multiplyScalar(0.55).addScaledVector(fwd, 0.75 * sd).add(_v4.set(0, -0.05, 0)).normalize() });
    }
    return out;
  }
  update(dt) {
    this.t += dt;
    const p = this.p, t = this.t;
    // transform: emitters grow (0..0.55), retract at the end
    const grow = this.phase === 'land' ? Math.max(0, 1 - (t - this.landAt) / 0.35) : smooth((t - 0.1) / 0.45);
    this.sys.setNano(this.props, grow, t);
    if (t < 0.55) this.sys.nanoFlow(this.S, this.props, dt);
    if (this.phase === 'form' && t >= 0.55) {
      this.phase = 'rise';
      if (this.grounded0) p.airPose = { lift: 0.55, tuck: 0.5 };
      p.thrustFx = { boot: 0.95, palm: 0 };
      this.sys.fx.ring(p.position.clone().add(_v1.set(0, 0.2, 0)), new THREE.Color(this.glow), 4 * this.s, 0.35, UP_N);
      this.sys.fx.dust?.(p.position.clone(), 1.2);
      audio.dashBurst(null, 0.9);
    }
    if (this.phase === 'rise' && t >= 0.75) {
      this.phase = 'spin';
      this.spinAt = t;
      this.loop = audio.laserLoop();
      p.yawSnap = true;
    }
    if (this.phase === 'spin') {
      const u = (t - this.spinAt) / 1.0;
      // ease in/out: the turn winds up, carries through and brakes
      const e = u < 1 ? (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2) : 1;
      this.spin = e * Math.PI * 2;
      p.faceYaw = this.yaw0 + this.spin;
      this._fire(dt);
      if (u >= 1) {
        this.phase = 'land';
        this.landAt = t;
        this.loop?.stop();
        this.sys.lasers.releaseAll();
        this.lasers.length = 0;
        p.yawSnap = false;
        p.faceYaw = null;
        p.airPose = null;
        p.thrustFx = null;
        this.letGo();
        this.sys.fx.dust?.(p.position.clone(), 0.8);
        audio.footstep();
      }
    }
    if (this.phase === 'land' && t - this.landAt > 0.5) { this.cleanup(); return false; }
    return true;
  }
  _fire(dt) {
    const sys = this.sys, em = this._emitters(this._em || (this._em = []));
    const range = 46;
    if (!this.lasers.length) for (let i = 0; i < em.length * (1 + this.trailN); i++) { const L = sys.lasers.acquire(); if (L) this.lasers.push(L); }
    // trails: the directions a few frames back
    this.hist.unshift(em.map((E) => ({ from: E.from.clone(), dir: E.dir.clone() })));
    if (this.hist.length > 7) this.hist.pop();
    const time = this.t;
    em.forEach((E, i) => {
      const end = this._cast(E.from, E.dir, range, dt, i);
      const L = this.lasers[i];
      if (L) sys.lasers.draw(L, E.from, end, 0.05 * this.s, this.glow, 1.8, time);
      for (let k = 1; k <= this.trailN; k++) {
        const H = this.hist[Math.min(this.hist.length - 1, k * 3)]?.[i];
        const LT = this.lasers[em.length * k + i];
        if (H && LT) sys.lasers.draw(LT, H.from, _v4.copy(H.from).addScaledVector(H.dir, end.distanceTo(E.from)), 0.08 * this.s, this.glow, 0.5 / k, time);
      }
    });
  }
  // one beam: clip at the world, damage the first enemy on it
  _cast(from, dir, range, dt, i) {
    const sys = this.sys;
    let best = range, hitE = null;
    for (const e of sys.enemies.list) {
      if (!e.alive) continue;
      // generous pad: the blade is drawn wide and a spin has one chance per target
      const d = rayHitEnemy(e, from, dir, 2.0);
      if (d !== null && d < best) { best = d; hitE = e; }
    }
    const w = sys.world.raycast(from, dir, best, 2);
    if (w !== null && w < best) { best = w; hitE = null; }
    const end = from.clone().addScaledVector(dir, best);
    const civ = sys.havoc?.raycast(from, dir, best);
    if (civ && civ.t > 0.5 && !hitE) { end.copy(from).addScaledVector(dir, civ.t); sys.havoc.beam(civ, end, dir, 160 * this.dmg, dt); }
    if (hitE) {
      // a sweep crosses a target in a few frames: each pass cuts a slice
      // (once per target per 0.18 s) on top of the burn while it's on it
      const cut = this.cutT.get(hitE) ?? -1;
      const slice = this.t - cut > 0.18 ? 38 : 0;
      if (slice) this.cutT.set(hitE, this.t);
      hitEnemy(sys.enemies, hitE, (150 * dt + slice) * this.dmg, end, dir, 0, 'laser');
      if (!this.knocked.has(hitE)) { this.knocked.add(hitE); knock(hitE, dir, 0.9, 'laser'); }
      const last = this.hitT.get(i) || 0;
      if (this.t - last > 0.06) { this.hitT.set(i, this.t); sys.fx.sparks(end.clone(), new THREE.Color(1, 0.85, 0.55)); sys.flares.pop(end, this.glow, 1.6 * this.s, 0.12); sys.hud?.hitmarker?.(); }
    } else if (best < range) {
      const last = this.hitT.get(i) || 0;
      if (this.t - last > 0.09) {
        this.hitT.set(i, this.t);
        sys.fx.sparks(end.clone(), new THREE.Color(1, 0.6, 0.3));
        if (Math.random() < 0.4) sys.fx.smoke?.(end.clone(), new THREE.Vector3(0, 1.5, 0), 0.8, 0.22);
      }
    }
    return end;
  }
  cleanup() {
    this.loop?.stop();
    this.sys.lasers.releaseAll();
    this.sys.setNano(this.props, 0, 0);
    const p = this.p;
    p.yawSnap = false; p.faceYaw = null; p.airPose = null; p.thrustFx = null;
  }
}

// ================================================ MARK LXXXV: NANO CANNON ==
class NanoCannon extends Ability {
  static meta = { name: 'NANO CANNON', short: 'CANNON', cooldown: 10, energy: 32 };
  start() {
    this.prop = this.sys.nanoCannon(this.S);
    this.body('cannon', () => this.phase === 'form' || this.phase === 'charge');
    this.phase = 'form';
    audio.nanoForm(0.6);
    this.flare = this.sys.flares.claim();
  }
  update(dt) {
    this.t += dt;
    const p = this.p, t = this.t;
    const grow = this.phase === 'retract' ? Math.max(0, 1 - (t - this.firedAt - 0.25) / 0.45) : smooth(t / 0.55);
    this.sys.setCannon(this.prop, grow, t);
    if (t < 0.6) this.sys.nanoFlow(this.S, [this.prop], dt);
    const muzzle = this.prop.muzzle.getWorldPosition(new THREE.Vector3());
    if (this.phase === 'form' && t >= 0.6) { this.phase = 'charge'; audio.chargeHum(0.55, 60); p.beamCamT = 0.55; }
    if (this.phase === 'charge') {
      const k = (t - 0.6) / 0.55;
      this.sys.flares.hold(this.flare, muzzle, this.glow, (0.4 + k * 1.4) * this.s, 0.5 + k * 0.5);
      // energy converging on the muzzle
      for (let i = 0; i < 3; i++) {
        const r = _v1.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(1.4 * this.s);
        this.sys.fx.spawn(muzzle.clone().add(r), r.clone().multiplyScalar(-4.5), new THREE.Color(this.glow), 0.5, 0.22, 1);
      }
      p.combat.jolt(0.05 + k * 0.1);
      if (k >= 1) this._shoot(muzzle);
    }
    if (this.phase === 'retract' && t - this.firedAt > 0.75) { this.cleanup(); return false; }
    return true;
  }
  _shoot(muzzle) {
    const p = this.p, sys = this.sys;
    this.phase = 'retract';
    this.firedAt = this.t;
    p.beamCamT = 0;
    sys.flares.free(this.flare); this.flare = null;
    const aim = sys.aimPoint(new THREE.Vector3());
    const dir = aim.sub(muzzle).normalize();
    sys.launchBolt(muzzle, dir, { speed: 150, radius: 16, damage: 190 * this.dmg, color: this.glow, size: 1.3 * this.s });
    audio.cannonFire();
    sys.fx.ring(muzzle.clone(), new THREE.Color(this.glow), 5 * this.s, 0.3);
    sys.flares.pop(muzzle, 0xffffff, 3 * this.s, 0.18);
    sys.fx.flash?.(muzzle, this.glow, 1.2, 0.2);
    // recoil: the clip drives back, the suit is shoved off the line
    p.velocity.addScaledVector(dir, -5 * (p.grounded ? 0.6 : 1.6));
    p.shake = Math.min(1, p.shake + 0.55);
    p.camKick = 1;
    p.combat.jolt(1.6);
  }
  cleanup() {
    this.sys.setCannon(this.prop, 0, 0);
    this.sys.flares.free(this.flare);
    this.p.beamCamT = 0;
  }
}

// ============================================== WAR MACHINE: HEAVY ORDNANCE ==
class Ordnance extends Ability {
  static meta = { name: 'HEAVY ORDNANCE', short: 'ORDNANCE', cooldown: 11, energy: 30 };
  start() {
    this.body('ordnance', () => this.phase !== 'wind');
    this.phase = 'spinup';
    this.p.podTimer = 3.2;
    this.next = 0;
    this.rockets = 0;
    this.flare = this.sys.flares.claim();
    audio.servo(0.9);
    audio.hatch(0.7);
  }
  get gun() { return this.S.minigun; }
  update(dt) {
    this.t += dt;
    const p = this.p, t = this.t;
    p.minigunSpin = this.phase === 'wind' ? Math.max(0, 40 * (1 - (t - this.windAt) / 0.5)) : Math.min(46, t * 110);
    if (this.phase === 'spinup' && t >= 0.42) { this.phase = 'fire'; this.loop = audio.minigunLoop(); }
    if (this.phase === 'fire') {
      while (this.next <= t - 0.42 && t - 0.42 < 2.0) { this._round(); this.next += 1 / 22; }
      if (this.rockets === 0 && t > 0.95) { this._rocket(0); this.rockets = 1; }
      if (this.rockets === 1 && t > 1.65) { this._rocket(1); this.rockets = 2; }
      if (t - 0.42 >= 2.0) { this.phase = 'wind'; this.windAt = t; this.loop?.stop(); this.letGo(); this.sys.flares.free(this.flare); this.flare = null; }
    }
    if (this.phase === 'wind' && t - this.windAt > 0.55) { this.cleanup(); return false; }
    return true;
  }
  _muzzle(out) {
    if (this.gun) return this.gun.localToWorld(out.set(0, 0, -0.2));
    return this.p.getPalmWorld('right', out);
  }
  _round() {
    const sys = this.sys, p = this.p;
    const m = this._muzzle(new THREE.Vector3());
    // aim assist: the gun tracks the nearest live target in front (re-picked
    // every 0.35 s so a burst walks across a group), else the crosshair
    if (!this._pickT || this.t - this._pickT > 0.35 || !this._tgt?.alive) {
      this._pickT = this.t;
      this._tgt = sys.targets({ range: 160, max: 3, cone: 0.75, los: true })[Math.floor(Math.random() * 2)]?.e || sys.targets({ range: 160, max: 1, cone: 0.75, los: true })[0]?.e || null;
    }
    const aim = this._tgt?.alive ? this._tgt.position.clone() : sys.aimPoint(new THREE.Vector3());
    const dir = aim.sub(m).normalize();
    dir.x += (Math.random() - 0.5) * 0.024; dir.y += (Math.random() - 0.5) * 0.024; dir.z += (Math.random() - 0.5) * 0.024;
    dir.normalize();
    const hit = sys.hitscan(m, dir, 600);
    if (hit.e) { hitEnemy(sys.enemies, hit.e, 9 * this.dmg, hit.at, dir, 0.22, 'bullet'); sys.hud?.hitmarker?.(); }
    else if (hit.civ) sys.havoc.hit(hit.civ, hit.at, dir, 12 * this.dmg, 3);
    if (hit.dist < 600 && Math.random() < 0.7) sys.fx.sparks(hit.at.clone(), new THREE.Color(1, 0.75, 0.4));
    sys.tracer(m, hit.at, 0xffc88a);
    sys.flares.hold(this.flare, m, 0xffd080, (0.5 + Math.random() * 0.5) * this.s, 1);
    // spent casings out of the right side of the gun
    if (Math.random() < 0.6) {
      const side = _v1.set(Math.cos(p.suit.root.rotation.y), 0, -Math.sin(p.suit.root.rotation.y));
      sys.fx.spawn(m.clone(), side.multiplyScalar(5 + Math.random() * 3).add(_v2.set(0, 3, 0)), new THREE.Color(1, 0.75, 0.3), 0.25, 0.6, 0.98, 22);
    }
    p.combat.jolt(0.12);
    p.shake = Math.min(0.35, p.shake + 0.03);
    sys.havoc?.shot(m, hit.at);
  }
  _rocket(i) {
    const sys = this.sys;
    const pods = this.S.pods;
    const pod = pods[i % Math.max(1, pods.length)];
    const from = pod ? pod.pivot.getWorldPosition(new THREE.Vector3()) : this.p.getChestWorld(new THREE.Vector3());
    const T = sys.targets({ range: 700, max: 2, cone: 0.5, los: false })[i] || null;
    const aim = T ? null : sys.aimPoint(new THREE.Vector3());
    sys.launchMissile({ world: from, dir: new THREE.Vector3(0, 1, 0) }, T?.e || null, aim,
      { speed: 170, turn: 4, wobble: 0.2, trail: 1.2, dmg: 70, color: 0xffa050, heavy: true }, i);
    audio.missileWhoosh();
    this.p.combat.jolt(0.6);
  }
  cleanup() {
    this.loop?.stop();
    this.p.minigunSpin = 0;
    this.sys.flares.free(this.flare);
  }
}

// ================================================ HULKBUSTER: SEISMIC SLAM ==
class SeismicSlam extends Ability {
  static meta = { name: 'SEISMIC SLAM', short: 'SLAM', cooldown: 9, energy: 26 };
  start() {
    this.body('slam', null);
    this.phase = 'windup';
    audio.chargeHum(0.42, 45);
    audio.servo(1);
    this.sys.combatFx = (name) => { if (name === 'slam') this._impact(); };
  }
  update(dt) {
    this.t += dt;
    if (this.phase === 'windup' && this.t > 0.6) this._impact();   // airborne: the clip key never fires
    if (this.t > 1.3) { this.cleanup(); return false; }
    return true;
  }
  _impact() {
    if (this.phase !== 'windup') return;
    this.phase = 'impact';
    const p = this.p, sys = this.sys, s = this.s;
    // the point between the fists, on the ground
    const a = this.S.arms.left.palm.getWorldPosition(new THREE.Vector3());
    const b = this.S.arms.right.palm.getWorldPosition(new THREE.Vector3());
    const at = a.add(b).multiplyScalar(0.5);
    const gy = sys.world.groundHeight(at.x, at.z);
    const sup = p.world.supportHeight?.(at.x, at.z, p.position.y + 1) ?? gy;
    const ground = Math.max(gy, sup);
    const onGround = this.onGround;
    if (onGround) at.y = ground;
    const R = 14 * Math.min(s, 3);   // capped: a 4x Hulkbuster still shakes ~40 m, not a whole district
    if (onGround || at.y - ground < 18) {
      const g = at.clone(); g.y = ground;
      sys.waves.spawn(g, R * 1.5, 0xffe2b8, 0.8);
      sys.waves.spawn(g, R * 0.8, 0xffffff, 0.45);
      sys.fx.dust?.(g.clone(), 3.2 * Math.max(1, s / 2));
      sys.fx.debris?.(g.clone(), 2);
      sys.fx.debris?.(g.clone().add(_v1.set(2, 0, 1)), 1.5);
      // a ring of dust rolling outward
      for (let i = 0; i < 22; i++) {
        const ang = (i / 22) * Math.PI * 2;
        _v1.set(Math.cos(ang), 0, Math.sin(ang));
        sys.fx.smoke?.(g.clone().addScaledVector(_v1, 1.5 * s).add(_v2.set(0, 0.4, 0)), _v1.clone().multiplyScalar(16 + Math.random() * 6).add(_v2.set(0, 1.5, 0)), 2.2, 0.32, 0.45);
      }
      sys.fx.burst(g.clone().add(_v1.set(0, 0.3, 0)), 40, { speed: 18, color: new THREE.Color(0.6, 0.5, 0.4), size: 1.2, lifetime: 1.1, gravity: 26, spread: 0.6 });
    }
    sys.fx.ring(at.clone(), new THREE.Color(1, 0.9, 0.7), R, 0.45, UP_N);
    sys.fx.flash?.(at, 0xffe0b0, 2, 0.25);
    blastEnemies(sys.enemies, at, R, 110 * this.dmg, 2.4, 'blast');
    sys.enemies.blast?.(at, R * 2, 40);
    sys.havoc?.blast(at, R, 70, 26);
    sys.havoc?.shot(at, at);
    audio.slam();
    p.shake = 1;
    p.camKick = 1;
    p.combat.jolt(2);
  }
  cleanup() { this.sys.combatFx = null; }
}

// ================================================ SHADOW: PHANTOM BLITZ ==
class PhantomBlitz extends Ability {
  static meta = { name: 'PHANTOM BLITZ', short: 'BLITZ', cooldown: 8, energy: 26 };
  start() {
    const sys = this.sys, p = this.p;
    this.queue = sys.targets({ range: 75, max: 5, cone: 0.1, los: true }).map((T) => T.e);
    this.body('rush', () => this.phase !== 'end');
    this.phase = 'gather';
    this.leg = null;
    this.streaks = [];
    this.hitList = new Set();
    audio.blitz();
    sys.fx.ring(p.getChestWorld(new THREE.Vector3()), new THREE.Color(this.glow), 3 * this.s, 0.25);
    p.motionHook = (dt) => this._motion(dt);
    if (!this.queue.length) {
      // nothing to hunt: one long phase-dash along the crosshair
      const o = p.position.clone().add(_v1.set(0, 1 * this.s, 0));
      const d = p.aimDirection(new THREE.Vector3());
      if (this.onGround) { d.y = Math.max(0, d.y); d.normalize(); }
      const w = sys.world.raycast(o, d, 36);
      this.sweep = p.position.clone().addScaledVector(d, Math.max(2, (w ?? 36) - 2));
    }
  }
  _nextLeg() {
    const p = this.p, sys = this.sys;
    let e;
    while ((e = this.queue.shift())) if (e.alive) break;
    const from = p.position.clone();
    let to;
    if (e) {
      const d = _v1.copy(e.position).sub(p.position);
      const len = d.length();
      to = p.position.clone().addScaledVector(d.normalize(), Math.max(0, len - (e.radius || 1.5) - 1.6 * this.s));
      to.y -= 0.9 * this.s;   // chest at the target's height
      if (this.onGround && e.position.y - p.position.y > 3) { p.grounded = false; p.jumping = false; }
    } else if (this.sweep) { to = this.sweep; this.sweep = null; } else return null;
    const dist = from.distanceTo(to);
    return { e, from, to, t: 0, dur: Math.max(0.07, dist / 95), struck: false };
  }
  _motion(dt) {
    const p = this.p;
    const L = this.leg;
    if (!L || this.pause > 0) { p.velocity.multiplyScalar(Math.pow(0.001, dt)); return; }
    const u = Math.min(1, (L.t + dt) / L.dur);
    _v1.copy(L.from).lerp(L.to, u).sub(p.position);
    p.velocity.copy(_v1).divideScalar(Math.max(dt, 1e-4));
  }
  update(dt) {
    this.t += dt;
    const p = this.p, sys = this.sys;
    for (const S of this.streaks) {
      S.a -= dt * 2.2;
      if (S.a <= 0) { sys.lasers.release(S.L); S.L = null; continue; }
      sys.lasers.draw(S.L, S.from, S.to, 0.12 * this.s, this.glow, S.a, this.t);
    }
    this.streaks = this.streaks.filter((S) => S.L);
    if (this.pause > 0) { this.pause -= dt; return true; }
    if (this.phase === 'gather' && this.t > 0.18) { this.phase = 'go'; this.leg = this._nextLeg(); if (this.leg) this._legStart(); }
    if (this.phase === 'go') {
      const L = this.leg;
      if (!L) { this._end(); return true; }
      L.t += dt;
      // after-images: violet motes and flares along the path
      const c = p.getChestWorld(new THREE.Vector3());
      sys.fx.burst(c, 3, { speed: 3, color: new THREE.Color(this.glow), size: 1.4, lifetime: 0.35 });
      if (Math.random() < 0.5) sys.flares.pop(c, this.glow, 1.4 * this.s, 0.25);
      if (L.streak) sys.lasers.draw(L.streak, L.from.clone().add(_v1.set(0, 1 * this.s, 0)), c, 0.12 * this.s, this.glow, 1.2, this.t);
      if (L.t >= L.dur) {
        if (L.streak) this.streaks.push({ L: L.streak, from: L.from.clone().add(_v1.set(0, 1 * this.s, 0)), to: c.clone(), a: 1 });
        if (L.e?.alive) {
          const dir = _v2.copy(L.e.position).sub(p.position).normalize();
          hitEnemy(sys.enemies, L.e, 55 * this.dmg, L.e.position.clone().addScaledVector(dir, -(L.e.radius || 1.5)), dir, 1.4, 'melee');
          sys.fx.sparks(L.e.position.clone(), new THREE.Color(this.glow));
          sys.flares.pop(L.e.position, 0xffffff, 2.5 * this.s, 0.15);
          sys.fx.flash?.(L.e.position, this.glow, 0.8, 0.12);
          sys.hud?.hitmarker?.();
          audio.impact(L.e.position);
          p.combat.request(Math.random() < 0.5 ? 'straight' : 'hook', Math.random() < 0.5 ? 'left' : 'right');
          p.shake = Math.min(1, p.shake + 0.3);
          this.pause = 0.07;       // hit-stop at each strike
        } else if (!L.e) {
          // sweep: everything near the path takes a slash
          for (const e of sys.enemies.list) {
            if (!e.alive || this.hitList.has(e)) continue;
            if (distToSegment(e.position, L.from, L.to) < (e.radius || 1.5) + 2.5) { this.hitList.add(e); hitEnemy(sys.enemies, e, 45 * this.dmg, e.position, _v3.copy(L.to).sub(L.from).normalize(), 1.2, 'melee'); }
          }
        }
        this.leg = this._nextLeg();
        if (this.leg) { this._legStart(); audio.blitz(); } else this._end();
      }
    }
    if (this.phase === 'end' && this.t - this.endAt > 0.4 && !this.streaks.length) { this.cleanup(); return false; }
    return true;
  }
  _legStart() {
    const p = this.p;
    if (this.onGround && p.grounded) p.airPose = { lift: 0.3, tuck: 0.35, skate: true };
    p.thrustFx = { boot: 1, back: 1 };
    this.leg.streak = this.sys.lasers.acquire();
    p.faceYaw = Math.atan2(-(this.leg.to.x - p.position.x), -(this.leg.to.z - p.position.z));
  }
  _end() {
    const p = this.p;
    this.phase = 'end';
    this.endAt = this.t;
    p.motionHook = null;
    p.velocity.multiplyScalar(0.15);
    p.airPose = null; p.thrustFx = null; p.faceYaw = null;
    this.letGo();
  }
  cleanup() {
    const p = this.p;
    if (p.motionHook) p.motionHook = null;
    p.airPose = null; p.thrustFx = null; p.faceYaw = null;
    for (const S of this.streaks) this.sys.lasers.release(S.L);
    if (this.leg?.streak) this.sys.lasers.release(this.leg.streak);
    this.streaks = [];
  }
}

function distToSegment(p, a, b) {
  _v4.subVectors(b, a);
  const l2 = _v4.lengthSq();
  const t = l2 > 0 ? Math.max(0, Math.min(1, _v3.subVectors(p, a).dot(_v4) / l2)) : 0;
  return _v3.copy(a).addScaledVector(_v4, t).distanceTo(p);
}

// ======================================== MARK XLII: PREHENSILE GAUNTLET ==
// The right gauntlet unlocks at the elbow and flies on its own thrusters,
// chains through up to four targets and comes back to lock on again.
class PrehensileGauntlet extends Ability {
  static meta = { name: 'PREHENSILE STRIKE', short: 'GAUNTLET', cooldown: 7, energy: 18 };
  start() {
    this.queue = this.sys.targets({ range: 65, max: 4, cone: 0.2, los: true }).map((T) => T.e);
    this.body('gauntlet', () => this.phase !== 'caught');
    this.phase = 'windup';
    this.sys.combatFx = (name) => { if (name === 'launch') this._launch(); };
    audio.servo(0.8);
  }
  _launch() {
    if (this.phase !== 'windup') return;
    const sys = this.sys;
    this.phase = 'out';
    this.g = sys.launchGauntlet(this.S, this.queue, this.queue.length ? null : sys.aimPoint(new THREE.Vector3()), this.dmg, () => { this.phase = 'caught'; });
    audio.dashBurst(null, 0.8);
    audio.clank(0.6);
  }
  update(dt) {
    this.t += dt;
    if (this.phase === 'windup' && this.t > 0.5) this._launch();
    if (this.phase === 'caught') { if (!this.doneAt) this.doneAt = this.t; if (this.t - this.doneAt > 0.35) { this.cleanup(); return false; } }
    if (this.t > 6) { this.sys.recallGauntlet(this.g, true); this.cleanup(); return false; }
    return true;
  }
  cleanup() { this.sys.combatFx = null; }
  cancel() { this.sys.recallGauntlet(this.g, true); super.cancel(); }
}

export const ABILITIES = Object.freeze({
  missiles: MicroMissiles,
  laserSpin: LaserSpin,
  nanoCannon: NanoCannon,
  ordnance: Ordnance,
  slam: SeismicSlam,
  blitz: PhantomBlitz,
  gauntlet: PrehensileGauntlet,
  // modular powers (combat/powers.js)
  lockMissiles: GuidedMissiles,
  heavyMissile: HeavyMissile,
  shockwave: Shockwave,
  field: EnergyField,
  turrets: AutoTurrets,
  drones: CombatDrones,
});

// garage / HUD text for the powers that predate powers.js
const BASE_INFO = {
  missiles: { type: 'MISSILE', desc: 'Micro-missile barrage from the armor\'s own racks; each missile picks a target and curves in.', est: (d) => { const g = MISSILE_GEN[d.id]; return g ? `${g.count} x ${Math.round(g.dmg * d.stats.damage)}` : '-'; } },
  laserSpin: { type: 'LASER / AREA', desc: 'Nanite emitters grow and the suit spins 360 degrees, sweeping the area with beams.', est: (d) => `~${Math.round(150 * d.stats.damage)}/s per beam` },
  nanoCannon: { type: 'CHARGED CANNON', desc: 'Nanites form a heavy cannon; charge, then one massive shot with a wide blast.', est: (d) => `${Math.round(190 * d.stats.damage)} + blast` },
  ordnance: { type: 'HEAVY / MECHANICAL', desc: 'Shoulder minigun suppression followed by two heavy rockets.', est: (d) => `44 x ${Math.round(9 * d.stats.damage)} + 2 x ${Math.round(70 * d.stats.damage)}` },
  slam: { type: 'HEAVY / AREA', desc: 'Seismic ground slam: a huge area blast and shove.', est: (d) => `${Math.round(110 * d.stats.damage)} in ${Math.round(14 * (d.stats.scale || 1))} m` },
  blitz: { type: 'MOBILITY / STRIKE', desc: 'Hyper-speed strikes through several targets in a row.', est: (d) => `up to 5 strikes` },
  gauntlet: { type: 'MECHANICAL / TRACKING', desc: 'The prehensile gauntlet flies off on its own, grabs a target and returns.', est: (d) => `${Math.round(60 * d.stats.damage)}` },
};
const INFO = { ...BASE_INFO, ...POWER_INFO };

// Everything the garage shows about one power for one armor: name, type,
// description, cooldown, energy, estimated damage, unlock requirement.
export function abilityInfo(id, def) {
  const C = ABILITIES[id], I = INFO[id];
  if (!C || !I) return null;
  const m = C.meta;
  const names = (COMPAT[id] || []).join(', ');
  return {
    id, name: m.name, short: m.short, type: I.type, desc: I.desc,
    cooldown: m.cooldown, energy: m.energy,
    damage: def ? I.est(def) : '',
    armors: COMPAT[id] || [],
    req: `Armors: ${names}`,
  };
}

// the classic E power of an armor, or the equipped one when a def is given
export function abilityIdFor(def, slot = 0) {
  if (!def) return null;
  const id = loadout.get(def.id)[slot] ?? null;
  if (!id) { if (slot === 0 && !SUIT_ABILITY[def.id]) console.error(`abilities: armor "${def.id}" has no special ability mapped`); return null; }
  if (!ABILITIES[id]) { console.error(`abilities: "${def.id}" maps to unknown ability "${id}"`); return null; }
  if (id === 'missiles' && !MISSILE_GEN[def.id]) { console.error(`abilities: "${def.id}" has no missile generation`); return null; }
  return id;
}
export function validateAbilityMap(defs) {
  const problems = [];
  for (const d of defs) {
    const id = SUIT_ABILITY[d.id];
    if (!id) problems.push(`${d.id}: not mapped`);
    else if (!ABILITIES[id]) problems.push(`${d.id}: unknown ability ${id}`);
    else if (id === 'missiles' && !MISSILE_GEN[d.id]) problems.push(`${d.id}: missing MISSILE_GEN`);
    const df = DEFAULTS[d.id];
    if (!df) problems.push(`${d.id}: no default E/Q loadout`);
    else {
      if (df[0] !== id) problems.push(`${d.id}: default E ${df[0]} differs from SUIT_ABILITY ${id}`);
      df.forEach((a, i) => {
        if (a && !ABILITIES[a]) problems.push(`${d.id}: slot ${i} unknown ${a}`);
        else if (a && !compatible(a, d.id)) problems.push(`${d.id}: slot ${i} ${a} not in compatibility list`);
      });
    }
  }
  for (const [suit, id] of Object.entries(SUIT_ABILITY)) if (!ABILITIES[id]) problems.push(`${suit}: unknown ability ${id}`);
  for (const [id, suits] of Object.entries(COMPAT)) {
    if (!ABILITIES[id]) problems.push(`compat: unknown ability ${id}`);
    if (id === 'missiles') for (const sId of suits) if (!MISSILE_GEN[sId] && defs.some((d) => d.id === sId)) problems.push(`compat: missiles on ${sId} lacks MISSILE_GEN`);
  }
  return problems;
}
export function abilityMeta(id) { return ABILITIES[id]?.meta || null; }

// ===========================================================================
// AbilitySystem: resolution, cooldown, pools, free-flying projectiles
// ===========================================================================
export class AbilitySystem {
  constructor(ws) {
    this.ws = ws;
    // slot 0 = E, slot 1 = Q: each has its own power and cooldown; only one
    // cast runs at a time (the casts themselves are short - deployables
    // such as turrets, drones and the field live on in `deploys`)
    this.slots = [0, 1].map((i) => ({ i, key: i ? 'Q' : 'E', id: null, cd: 0, cdMax: 1, pending: 0, denied: 0 }));
    this.active = null;       // the running cast
    this.activeSlot = null;
    this.forSuit = null;
    this.forVersion = -1;
    this.missiles = [];
    this.bolts = [];
    this.gauntlets = [];
    this.tracers = [];
    this.deploys = [];
    this.lockedTargets = null;
    this.combatFx = null;
    this._pools = null;
    // clip fx keys (slam contact, gauntlet launch) reach the running power
    ws.player.combat.onFx = (name, act) => this.combatFx?.(name, act);
  }
  get player() { return this.ws.player; }
  get fx() { return this.ws.fx; }
  get enemies() { return this.ws.enemies; }
  get world() { return this.ws.world; }
  get hud() { return this.ws.hud; }
  get havoc() { return this.ws.havoc; }
  get scene() { return this.ws.scene; }
  // slot 0 mirrors (kept for older callers: E status, cooldown, id)
  get id() { return this.slots[0].id; }
  get cd() { return this.slots[0].cd; }
  get cdMax() { return this.slots[0].cdMax; }
  get denied() { return this.slots[0].denied; }
  get meta() { const id = this.slots[0].id; return id ? ABILITIES[id].meta : null; }
  metaOf(i) { const id = this.slots[i].id; return id ? ABILITIES[id].meta : null; }
  aimPoint(out) { return this.ws.aimPoint(out); }

  // pools are built on first use (no cost for suits that never press E/Q)
  get pools() {
    if (!this._pools) {
      const sc = this.scene;
      this._pools = { lasers: new LaserPool(sc, 32), flares: new FlarePool(sc, 18), waves: new GroundWaves(sc, 4), missiles: new MissilePool(sc, 32) };
    }
    return this._pools;
  }
  get lasers() { return this.pools.lasers; }
  get flares() { return this.pools.flares; }
  get waves() { return this.pools.waves; }

  // the armor or the garage choice changed: drop the running power and the
  // deployables, re-resolve both slots from the loadout
  refresh() {
    const p = this.player;
    const sameSuit = p.suit === this.forSuit && p.def.id === this.forId;
    if (sameSuit && this.forVersion === loadout.version) return;
    if (!sameSuit) {
      if (this.active) { this.active.cancel(); this.active = null; this.activeSlot = null; }
      this.clearDeploys();
    }
    this.forSuit = p.suit;
    this.forId = p.def.id;
    this.forVersion = loadout.version;
    for (const sl of this.slots) {
      const id = abilityIdFor(p.def, sl.i);
      if (id !== sl.id || !sameSuit) {
        sl.id = id;
        sl.cdMax = id ? ABILITIES[id].meta.cooldown : 1;
        sl.cd = Math.min(sl.cd, 1.2);   // a fresh suit is ready almost at once
        sl.pending = 0;
      }
    }
    // build the suit's missile hatches now, not on the first press: they use
    // the armor's own shader variant, which then compiled mid-fight
    if (!sameSuit && p.suit && this.slots.some((sl) => sl.id === 'missiles') && MISSILE_GEN[p.def.id]) {
      try { this.hatches(p.suit, MISSILE_GEN[p.def.id].points); } catch { /* built on first use instead */ }
    }
    if (!sameSuit) this.onSuitReady?.();   // main.js: compile the new suit's hidden props + effects
  }

  deploy(d) { d.slotId = this.slots[this.activeSlot ?? 0]?.id || null; this.deploys.push(d); return d; }
  clearDeploys() { for (const d of this.deploys) d.dispose(); this.deploys.length = 0; }

  // E (slot 0) or Q (slot 1) pressed
  trigger(slot = 0) {
    const p = this.player;
    this.refresh();
    const sl = this.slots[slot];
    if (!sl?.id || p.dead) return false;
    if (this.active) { if (this.activeSlot !== slot) sl.pending = 0.4; return false; }
    if (sl.cd > 0) { sl.denied = 0.5; return false; }
    const m = ABILITIES[sl.id].meta;
    if (p.energy < m.energy) { sl.denied = 0.5; this.hud?.alert?.('REACTOR OUTPUT LOW', 'warn', 1.2); return false; }
    if (this.ws.beamBusy || !p.combat.canInterrupt) { sl.pending = 0.4; return true; }
    return this._begin(slot);
  }
  _begin(slot) {
    const p = this.player;
    const sl = this.slots[slot];
    const A = new ABILITIES[sl.id](this);
    A.slot = slot;
    p.energy -= A.meta.energy;
    this.active = A;
    this.activeSlot = slot;
    sl.pending = 0;
    A.start();
    this.lastCast = { slot, id: sl.id, t: performance.now() };
    return true;
  }
  cancel() { if (this.active) { this.active.cancel(); this.active = null; this.activeSlot = null; } }

  update(dt) {
    this.refresh();
    for (const sl of this.slots) {
      sl.cd = Math.max(0, sl.cd - dt);
      sl.denied = Math.max(0, sl.denied - dt);
      if (sl.pending > 0) {
        sl.pending -= dt;
        const p = this.player;
        if (!this.active && !this.ws.beamBusy && p.combat.canInterrupt && sl.cd <= 0 && sl.id && p.energy >= ABILITIES[sl.id].meta.energy) this._begin(sl.i);
      }
    }
    const A = this.active;
    if (A) {
      const sl = this.slots[this.activeSlot];
      if (this.player.dead) { A.cancel(); this.active = null; this.activeSlot = null; sl.cd = sl.cdMax; }
      else if (!A.update(dt)) { this.active = null; this.activeSlot = null; sl.cd = sl.cdMax; }
    }
    for (let i = this.deploys.length - 1; i >= 0; i--) {
      if (!this.deploys[i].update(dt)) { this.deploys[i].dispose(); this.deploys.splice(i, 1); }
    }
    if (this._pools) {
      this._updateMissiles(dt);
      this._updateBolts(dt);
      this._updateGauntlets(dt);
      this._updateTracers(dt);
      this._pools.flares.update(dt);
      this._pools.waves.update(dt);
    }
  }

  // HUD status of one slot
  statusOf(i) {
    const sl = this.slots[i];
    const m = sl.id ? ABILITIES[sl.id].meta : null;
    const mine = this.activeSlot === i;
    return {
      id: sl.id, name: m?.name || 'NO POWER', short: m?.short || '—', key: sl.key,
      active: mine, cd: sl.cd, cdMax: sl.cdMax,
      ready: !!m && !this.active && sl.cd <= 0 && this.player.energy >= m.energy,
      denied: sl.denied > 0,
      deployed: sl.id && this.deploys.length ? this.deploys.some((d) => d.slotId === sl.id) : false,
    };
  }
  status() { return this.statusOf(0); }

  // -------------------------------------------------------------- targets --
  // live enemies by score (distance, weighted toward the crosshair).
  // cone: minimum dot with the camera direction (-1 = all around)
  targets({ range = 100, max = 4, cone = 0.3, los = true, from = null } = {}) {
    const p = this.player;
    const o = from || p.getChestWorld(new THREE.Vector3());
    const look = p.aimDirection(new THREE.Vector3());
    const out = [];
    for (const e of this.enemies.list) {
      if (!e.alive || e.noTarget) continue;
      const d = _v1.copy(e.position).sub(o);
      const dist = d.length();
      if (dist > range || dist < 0.5) continue;
      const dot = d.divideScalar(dist).dot(look);
      if (dot < cone) continue;
      out.push({ e, dist, score: dist * (1.6 - dot) });
    }
    out.sort((a, b) => a.score - b.score);
    const res = [];
    for (const T of out) {
      if (res.length >= max) break;
      if (los) {
        const d = _v2.copy(T.e.position).sub(o);
        const len = d.length();
        const w = this.world.raycast(o, d.divideScalar(len), Math.max(0, len - (T.e.radius || 1.5)), 2);
        if (w !== null) continue;
      }
      res.push(T);
    }
    return res;
  }

  hitscan(from, dir, range) {
    let best = range, e = null;
    for (const x of this.enemies.list) {
      if (!x.alive) continue;
      const t = rayHitEnemy(x, from, dir, 1);
      if (t !== null && t < best) { best = t; e = x; }
    }
    const w = this.world.raycast(from, dir, best, 3);
    if (w !== null && w < best) { best = w; e = null; }
    const civ = this.havoc?.raycast(from, dir, best);
    if (civ && civ.t > 0.5) return { e: null, civ, at: from.clone().addScaledVector(dir, civ.t), dist: civ.t };
    return { e, civ: null, at: from.clone().addScaledVector(dir, best), dist: best };
  }

  tracer(a, b, color) {
    const L = this.lasers.acquire();
    if (!L) return;
    const len = a.distanceTo(b);
    this.tracers.push({ L, a: a.clone(), b: b.clone(), len, t: 0, dur: Math.max(0.04, len / 500), color });
  }
  _updateTracers(dt) {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const T = this.tracers[i];
      T.t += dt;
      const u = T.t / T.dur;
      if (u >= 1) { this.lasers.release(T.L); this.tracers.splice(i, 1); continue; }
      const head = _v1.copy(T.a).lerp(T.b, Math.min(1, u + 0.15));
      const tail = _v2.copy(T.a).lerp(T.b, Math.max(0, u - 0.1));
      this.lasers.draw(T.L, tail, head, 0.035, T.color, 1.4, 0);
    }
  }

  // --------------------------------------------------------- missile racks --
  // ports for a list of point kinds; existing shoulder pods are used as-is
  hatches(S, kinds) {
    ud(S).hatches ||= {};
    const out = [];
    for (const kind of kinds) {
      for (const key of ['left', 'right']) {
        if (kind === 'shoulder' && S.pods.length) {
          const pod = S.pods.find((pd) => (pd.side < 0) === (key === 'left'));
          if (pod) { out.push({ pod, kind, key }); continue; }
        }
        const id = kind + ':' + key;
        out.push(ud(S).hatches[id] ||= buildHatch(S, kind, key));
      }
    }
    // alternate sides so consecutive launches come from different places
    const L = out.filter((h) => h.key === 'left'), R = out.filter((h) => h.key === 'right');
    const mixed = [];
    for (let i = 0; i < Math.max(L.length, R.length); i++) { if (R[i]) mixed.push(R[i]); if (L[i]) mixed.push(L[i]); }
    return mixed;
  }
  setHatch(h, k) {
    if (h.pod) return;   // pods are animated by Player.podTimer
    h.group.visible = k > 0.001;
    h.group.scale.set(1, 0.25 + 0.75 * k, 1);
    h.group.position.copy(h.rest).addScaledVector(h.normal, 0.012 * k);
    h.lid.rotation[h.hingeAxis] = h.hingeSign * 1.9 * k;
  }
  _port(h, out, dir) {
    if (h.world) { out.copy(h.world); dir.copy(h.dir); return; }
    if (h.pod) {
      h.pod.pivot.getWorldPosition(out);
      h.pod.pivot.getWorldQuaternion(_q1);
      dir.set(h.pod.side * 0.4, 1, 0.3).applyQuaternion(_q1).normalize();
      return;
    }
    h.mouth.getWorldPosition(out);
    h.group.getWorldQuaternion(_q1);
    dir.copy(h.normal).applyQuaternion(_q1).add(_v4.set(0, 0.6, 0)).normalize();
  }

  launchMissile(port, target, aim, cfg, i) {
    const it = this.pools.missiles.acquire();
    if (!it) return;
    const from = new THREE.Vector3(), dir = new THREE.Vector3();
    this._port(port, from, dir);
    it.g.position.copy(from);
    it.vel.copy(dir).multiplyScalar(cfg.heavy ? 40 : 26).addScaledVector(this.player.velocity, 0.8);
    it.g.scale.setScalar(cfg.heavy ? 2.2 : 1);
    this.pools.missiles.orient(it);
    it.flame.material.color.set(cfg.color);
    this.missiles.push({
      it, target, cfg, life: 6, arm: 0.12 + (cfg.heavy ? 0.05 : 0.1),
      aim: aim ? aim.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 4)) : null,
      phase: Math.random() * Math.PI * 2, wob: (0.6 + Math.random() * 0.8) * cfg.wobble * (i % 2 ? 1 : -1),
      side: new THREE.Vector3(), prev: new THREE.Vector3(),
    });
    // the port puffs as it fires
    this.fx.smoke?.(from.clone(), dir.clone().multiplyScalar(3), 0.5, 0.25, 0.6);
    this.fx.burst(from, 6, { speed: 6, color: new THREE.Color(1, 0.75, 0.4), size: 0.6, lifetime: 0.2 });
    if (!cfg.heavy) audio.missileWhoosh();
  }
  _updateMissiles(dt) {
    const budget = quality.p.particles;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const M = this.missiles[i], it = M.it, cfg = M.cfg;
      M.life -= dt; M.arm -= dt;
      const pos = it.g.position;
      M.prev.copy(pos);
      if (M.arm <= 0) {
        const goal = M.target?.alive ? _v1.copy(M.target.position) : M.aim ? _v1.copy(M.aim) : null;
        if (goal) {
          const to = _v2.copy(goal).sub(pos);
          const dist = to.length();
          to.divideScalar(Math.max(dist, 1e-3));
          // independent curved paths: each missile weaves on its own
          // sideways axis, the weave dies out on the terminal approach
          M.side.crossVectors(to, UP);
          if (M.side.lengthSq() < 1e-4) M.side.set(1, 0, 0);
          M.side.normalize();
          const weave = M.wob * Math.min(1, dist / 40);
          M.phase += dt * 6;
          to.addScaledVector(M.side, Math.sin(M.phase) * weave * 0.35).addScaledVector(UP, Math.cos(M.phase * 0.7) * weave * 0.2).normalize();
          const sp = Math.min(cfg.speed, it.vel.length() + dt * cfg.speed * 1.8);
          // terminal guidance: the closer it gets, the harder it steers
          // (a fixed turn rate would orbit or overshoot a near target)
          const turn = cfg.turn * (1 + 26 / Math.max(dist, 3)) * (M.target ? 1 : 0.7);
          it.vel.lerp(to.multiplyScalar(cfg.speed), Math.min(1, dt * turn)).setLength(Math.max(sp, 30));
        } else {
          it.vel.y -= 6 * dt;
        }
      }
      pos.addScaledVector(it.vel, dt);
      this.pools.missiles.orient(it);
      // smoke trail + hot exhaust
      if (Math.random() < cfg.trail * budget) this.fx.smoke?.(pos.clone(), _v3.copy(it.vel).multiplyScalar(-0.04), cfg.heavy ? 1.1 : 0.45, 0.3, 0.55);
      if (Math.random() < 0.7) this.fx.spawn(pos.clone(), _v3.copy(it.vel).multiplyScalar(-0.08), new THREE.Color(1, 0.7, 0.35), cfg.heavy ? 1.8 : 1, 0.12, 0.9);
      it.flame.scale.setScalar((cfg.heavy ? 0.9 : 0.45) * (0.8 + Math.random() * 0.4));
      // impact
      let hitE = null;
      // swept test: at 100+ m/s a missile moves several metres per frame
      for (const e of this.enemies.list) { if (e.alive && (pointHitEnemy(e, pos, cfg.heavy ? 2.6 : 1.8) || segmentHitEnemy(e, M.prev, pos))) { hitE = e; break; } }
      let boom = !!hitE;
      if (!boom && M.arm <= 0 && this.havoc) {
        const step = it.vel.length() * dt;
        const civ = this.havoc.raycast(M.prev, _v4.copy(it.vel).normalize(), step + 0.8);
        if (civ) { if (civ.kind === 'car') this.havoc.hit(civ, pos.clone(), _v4, cfg.dmg * 2, 10); boom = true; }
      }
      if (!boom && (pos.y <= this.world.groundHeight(pos.x, pos.z) || this.world.pointInSolid(pos))) boom = true;
      if (boom || M.life <= 0) {
        const dir = _v4.copy(it.vel).normalize();
        if (hitE) { hitEnemy(this.enemies, hitE, cfg.dmg * this.player.def.stats.damage, pos.clone(), dir, cfg.heavy ? 1.8 : 1, 'blast'); this.hud?.hitmarker?.(); }
        // a small splash so near-misses still count (the direct hit is excluded)
        blastEnemies(this.enemies, pos, cfg.blast ?? (cfg.heavy ? 5 : 3.2), cfg.dmg * 0.45 * this.player.def.stats.damage, cfg.blast ? 1.8 : 0.8, 'blast', hitE);
        // close to the camera (a facade at point-blank) the additive fireball + light
        // fills the screen: shrink the blast with proximity so enemies/HUD stay readable
        const camD = this.player.camera.getWorldPosition(_v1).distanceTo(pos);
        this.fx.explosion(pos.clone(), (cfg.boom ?? (cfg.heavy ? 1.3 : 0.7)) * Math.min(1, Math.max(0.3, camD / 35)));
        this.enemies.blast?.(pos, cfg.blast ? cfg.blast * 4 : cfg.heavy ? 30 : 22, cfg.heavy ? 45 : 30);
        audio.explosion(cfg.heavy, pos);
        this.pools.missiles.release(it);
        this.missiles.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------------- plasma bolt ----
  launchBolt(from, dir, o) {
    const fl = this.flares.claim();
    this.bolts.push({ pos: from.clone(), vel: dir.clone().multiplyScalar(o.speed), life: 4, fl, ...o, prev: from.clone() });
  }
  _updateBolts(dt) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const B = this.bolts[i];
      B.life -= dt;
      B.prev.copy(B.pos);
      B.pos.addScaledVector(B.vel, dt);
      this.flares.hold(B.fl, B.pos, B.color, B.size * (2.2 + Math.random() * 0.5), 1);
      for (let k = 0; k < 3; k++) this.fx.spawn(B.pos.clone(), _v1.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(6), new THREE.Color(B.color), 1.6, 0.3, 0.92);
      const dir = _v2.copy(B.vel).normalize();
      const step = B.vel.length() * dt;
      let hit = false;
      for (const e of this.enemies.list) if (e.alive && rayHitEnemy(e, B.prev, dir, 1.3) !== null && e.position.distanceTo(B.pos) < step + (e.radius || 2) * 1.5) { hit = true; break; }
      if (!hit) { const w = this.world.raycast(B.prev, dir, step, 2); if (w !== null) { B.pos.copy(B.prev).addScaledVector(dir, w); hit = true; } }
      if (!hit && this.havoc) { const c = this.havoc.raycast(B.prev, dir, step); if (c) hit = true; }
      if (hit || B.life <= 0) {
        this.flares.free(B.fl);
        this.fx.explosion(B.pos.clone(), 2.2, true);
        this.waves.spawn(_v3.set(B.pos.x, this.world.groundHeight(B.pos.x, B.pos.z), B.pos.z), B.radius * 1.4, 0xbfe8ff, 0.7);
        this.fx.ring(B.pos.clone(), new THREE.Color(B.color), B.radius * 1.8, 0.5);
        blastEnemies(this.enemies, B.pos, B.radius, B.damage, 2.5, 'blast');
        this.enemies.blast?.(B.pos, B.radius * 2, 60);
        audio.explosion(true, B.pos);
        this.player.shake = Math.min(1, this.player.shake + 0.4);
        this.bolts.splice(i, 1);
      }
    }
  }

  // ------------------------------------------------- prehensile gauntlet --
  launchGauntlet(S, queue, aim, dmg, onCaught) {
    const A = S.arms.right;
    const clone = gauntletClone(S);
    A.elbow.updateWorldMatrix(true, false);
    A.elbow.matrixWorld.decompose(clone.position, clone.quaternion, clone.scale);
    this.scene.add(clone);
    clone.visible = true;
    A.elbow.visible = false;
    const G = {
      S, A, clone, queue: queue.slice(), aim, dmg, onCaught, phase: 'out', t: 0,
      vel: _v1.set(0, -1, 0).applyQuaternion(clone.quaternion).multiplyScalar(45).clone(),
      flare: this.flares.claim(), hitList: new Set(),
    };
    G.goal = G.queue.shift() || null;
    this.gauntlets.push(G);
    return G;
  }
  recallGauntlet(G, instant = false) {
    if (!G || G.done) return;
    if (instant) {
      G.done = true;
      G.A.elbow.visible = true;
      G.clone.parent?.remove(G.clone);
      this.flares.free(G.flare);
      this.gauntlets.splice(this.gauntlets.indexOf(G), 1);
      G.onCaught?.();
    } else G.phase = 'back';
  }
  _updateGauntlets(dt) {
    for (const G of this.gauntlets.slice()) {
      G.t += dt;
      const pos = G.clone.position;
      let goal;
      if (G.phase === 'out') {
        while (G.goal && !G.goal.alive) G.goal = G.queue.shift() || null;
        goal = G.goal ? G.goal.position : G.aim;
        if (!goal || G.t > 3.5) { G.phase = 'back'; goal = null; }
      }
      if (G.phase === 'back' || !goal) {
        goal = G.A.elbow.getWorldPosition(_v3);
        if (G.S.root.parent == null || G.S !== this.player.suit) { this.recallGauntlet(G, true); continue; }
      }
      const to = _v1.copy(goal).sub(pos);
      const dist = to.length();
      to.divideScalar(Math.max(dist, 1e-3));
      const speed = G.phase === 'back' ? 85 : 75;
      G.vel.lerp(to.multiplyScalar(speed), Math.min(1, dt * (G.phase === 'back' ? 9 : 6)));
      pos.addScaledVector(G.vel, dt);
      // forearm axis (-y local) along the flight; a slow barrel roll
      _q1.setFromUnitVectors(DOWN_Y, _v2.copy(G.vel).normalize());
      G.clone.quaternion.slerp(_q1, Math.min(1, dt * 14));
      // thruster at the open elbow end
      const tail = _v2.set(0, 0.02, 0).applyMatrix4(G.clone.matrixWorld);
      G.clone.updateMatrixWorld();
      this.flares.hold(G.flare, tail, this.player.def.glow, 0.7, 1);
      this.fx.spawn(tail.clone(), _v4.copy(G.vel).multiplyScalar(-0.15), new THREE.Color(this.player.def.glow), 0.7, 0.18, 0.9);
      if (G.phase === 'out' && G.goal && dist < (G.goal.radius || 1.5) + 0.8) {
        const dir = _v4.copy(G.vel).normalize();
        hitEnemy(this.enemies, G.goal, 55 * G.dmg, pos.clone(), dir, 1.5, 'melee');
        this.fx.sparks(pos.clone(), new THREE.Color(1, 0.8, 0.45));
        this.flares.pop(pos, 0xffffff, 2, 0.12);
        audio.impact(pos);
        audio.clank(0.5);
        this.hud?.hitmarker?.();
        G.vel.multiplyScalar(-0.3).add(_v2.set(0, 12, 0));   // bounce off toward the next one
        G.goal = G.queue.shift() || null;
        if (!G.goal) G.phase = 'back';
      } else if (G.phase === 'out' && !G.goal && G.aim && dist < 1.5) {
        G.phase = 'back';
      }
      // anything in its path on the way out takes a knock
      if (G.phase === 'out') {
        for (const e of this.enemies.list) {
          if (!e.alive || e === G.goal || G.hitList.has(e)) continue;
          if (pointHitEnemy(e, pos, 0.6)) { G.hitList.add(e); hitEnemy(this.enemies, e, 30 * G.dmg, pos.clone(), _v4.copy(G.vel).normalize(), 1, 'melee'); }
        }
      }
      if (G.phase === 'back' && dist < 0.5 * (this.player.def.stats.scale || 1) + G.vel.length() * dt) {
        audio.clank(0.9);
        this.fx.sparks(goal.clone(), new THREE.Color(this.player.def.glow));
        this.recallGauntlet(G, true);
      }
    }
  }

  // ------------------------------------------------------- nanotech props --
  nanoEmitters(S) { return (ud(S).nanoEmit ||= buildNanoEmitters(S)); }
  setNano(props, k, t) {
    for (const P of props || []) {
      P.group.visible = k > 0.001;
      P.group.scale.setScalar(Math.max(0.001, k));
      for (const r of P.spin) r.rotation.y = t * 9;
      P.glow.emissiveIntensity = 2 + k * 4 + Math.sin(t * 40) * 0.6 * k;
    }
  }
  nanoCannon(S) { return (ud(S).nanoCannon ||= buildNanoCannon(S)); }
  setCannon(P, k, t) {
    P.group.visible = k > 0.001;
    P.group.scale.set(Math.max(0.001, 0.4 + 0.6 * k), Math.max(0.001, k), Math.max(0.001, 0.4 + 0.6 * k));
    for (const r of P.spin) r.rotation.y = t * 5;
    P.glow.emissiveIntensity = 2 + 3 * k;
  }
  // nanites streaming from the reactor to the props
  nanoFlow(S, props, dt) {
    if (Math.random() > Math.min(1, 40 * dt * quality.p.particles + 0.2)) return;
    const from = S.reactor.getWorldPosition(new THREE.Vector3());
    for (const P of props) {
      const to = P.group.getWorldPosition(_v2);
      const v = _v3.copy(to).sub(from).multiplyScalar(3.2);
      this.fx.spawn(from.clone().add(_v4.set((Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.08)), v.clone(), new THREE.Color(this.player.def.glow), 0.22, 0.3, 1);
    }
  }
}

// ------------------------------------------------------- prop builders ----
const HATCH_GEO = {
  housing: new THREE.BoxGeometry(0.05, 0.11, 0.06),
  lid: new THREE.BoxGeometry(0.056, 0.115, 0.008),
  tube: new THREE.CylinderGeometry(0.009, 0.009, 0.02, 8),
};
HATCH_GEO.lid.translate(0, 0, -0.004);
// where each rack sits on the rig (suit units, parent-local) and which way
// its mouths face; side-relative x (sd = -1 left, +1 right)
function buildHatch(S, kind, key) {
  const sd = key === 'left' ? -1 : 1;
  const M = S.mats;
  let parent, pos, normal, hingeAxis = 'z', hingeSign = sd, rotY = 0;
  if (kind === 'forearm') { parent = S.arms[key].elbow; pos = new THREE.Vector3(sd * 0.058, -0.13, 0.0); normal = new THREE.Vector3(sd, 0, 0); }
  else if (kind === 'hip') { parent = S.legs[key].hip; pos = new THREE.Vector3(sd * 0.1, -0.13, 0.0); normal = new THREE.Vector3(sd, 0, 0); }
  else if (kind === 'back') { parent = S.torso; pos = new THREE.Vector3(sd * 0.075, 0.34, 0.135); normal = new THREE.Vector3(0, 0.3, 1).normalize(); hingeAxis = 'x'; hingeSign = 1; rotY = Math.PI / 2; }
  else { parent = S.torso; pos = new THREE.Vector3(sd * 0.155, 0.43, 0.035); normal = new THREE.Vector3(sd * 0.3, 1, 0.25).normalize(); hingeAxis = 'x'; hingeSign = 1; rotY = Math.PI / 2; }
  const group = new THREE.Group();
  group.position.copy(pos);
  // orient the rack: its local +x (sd) faces `normal`
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(sd, 0, 0), normal);
  group.quaternion.copy(q);
  if (rotY) group.rotateOnAxis(new THREE.Vector3(sd, 0, 0), rotY);
  const housing = new THREE.Mesh(HATCH_GEO.housing, M.dark);
  group.add(housing);
  // lid hinged along the rack's back edge
  const hinge = new THREE.Group();
  hinge.position.set(sd * 0.028, 0, 0.03);
  group.add(hinge);
  const lid = new THREE.Mesh(HATCH_GEO.lid, M.paint);
  lid.position.set(0, 0, -0.03);
  lid.rotation.y = Math.PI / 2;
  hinge.add(lid);
  // three tube mouths with glowing rims
  for (let i = 0; i < 3; i++) {
    const t = new THREE.Mesh(HATCH_GEO.tube, M.trim);
    t.rotation.z = Math.PI / 2;
    t.position.set(sd * 0.022, -0.035 + i * 0.035, 0);
    group.add(t);
    const r = new THREE.Mesh(HATCH_GEO.tube, M.glow);
    r.scale.set(0.7, 0.2, 0.7);
    r.rotation.z = Math.PI / 2;
    r.position.set(sd * 0.033, -0.035 + i * 0.035, 0);
    group.add(r);
  }
  const mouth = new THREE.Object3D();
  mouth.position.set(sd * 0.04, 0, 0);
  group.add(mouth);
  group.visible = false;
  parent.add(group);
  return { kind, key, group, lid: hinge, mouth, rest: pos.clone(), normal: new THREE.Vector3(sd, 0, 0).applyQuaternion(group.quaternion), hingeAxis, hingeSign: -hingeSign };
}

function nanoGlowMat(S) {
  const m = S.mats.glow.clone();
  m.emissiveIntensity = 3;
  return m;
}
const NANO_GEO = {
  ring: new THREE.TorusGeometry(0.05, 0.009, 8, 24),
  fin: new THREE.BoxGeometry(0.01, 0.16, 0.05),
  lens: new THREE.CylinderGeometry(0.03, 0.036, 0.016, 16),
};
// Mark L: emitter rings at both wrists and twin fins on each forearm
function buildNanoEmitters(S) {
  const glow = nanoGlowMat(S);
  const out = [];
  for (const key of ['left', 'right']) {
    const A = S.arms[key], sd = A.side;
    const group = new THREE.Group();
    group.position.set(0, -0.15, 0);
    A.elbow.add(group);
    const spin = [];
    // wrist ring + lens around the forearm end
    const ring = new THREE.Mesh(NANO_GEO.ring, glow);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.1;
    ring.scale.setScalar(1.25);
    group.add(ring);
    spin.push(ring);
    for (const z of [-1, 1]) {
      const fin = new THREE.Mesh(NANO_GEO.fin, S.mats.paint);
      fin.position.set(sd * 0.055, 0.0, z * 0.025);
      fin.rotation.z = sd * 0.15;
      group.add(fin);
      const edge = new THREE.Mesh(NANO_GEO.fin, glow);
      edge.scale.set(0.35, 0.92, 0.25);
      edge.position.set(sd * 0.062, 0.0, z * 0.025);
      edge.rotation.z = sd * 0.15;
      group.add(edge);
    }
    const lens = new THREE.Mesh(NANO_GEO.lens, glow);
    lens.rotation.z = Math.PI / 2;
    lens.position.set(sd * 0.06, -0.05, 0);
    group.add(lens);
    group.visible = false;
    out.push({ group, glow, spin });
  }
  return out;
}
// Mark LXXXV: a heavy barrel grown over the right forearm and fist
function buildNanoCannon(S) {
  const A = S.arms.right;
  const glow = nanoGlowMat(S);
  const group = new THREE.Group();
  group.position.set(0, -0.05, 0);
  A.elbow.add(group);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.07, 0.36, 18), S.mats.paint);
  body.position.y = -0.2;
  group.add(body);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.24, 18), S.mats.dark);
  barrel.position.y = -0.48;
  group.add(barrel);
  const spin = [];
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(new THREE.TorusGeometry(0.075 - i * 0.006, 0.012, 8, 24), i === 1 ? glow : S.mats.accent);
    r.rotation.x = Math.PI / 2;
    r.position.y = -0.38 - i * 0.07;
    group.add(r);
    spin.push(r);
  }
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.26, 0.05), S.mats.accent);
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    fin.position.set(Math.cos(a) * 0.09, -0.22, Math.sin(a) * 0.09);
    fin.rotation.y = -a;
    group.add(fin);
  }
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.01, 18), glow);
  lens.position.y = -0.6;
  group.add(lens);
  const muzzle = new THREE.Object3D();
  muzzle.position.y = -0.64;
  group.add(muzzle);
  group.visible = false;
  return { group, glow, spin, muzzle };
}

// per-instance prop cache (suits are pooled per armor id, so it survives re-wear)
function ud(S) { return (S.userData ||= {}); }

// a free copy of the right forearm + hand (shares geometry/materials),
// cached on the suit instance; thruster flames are left behind
function gauntletClone(S) {
  if (ud(S).gauntlet) return ud(S).gauntlet;
  const A = S.arms.right;
  const stash = [];
  A.elbow.traverse((o) => { if (o.userData?.flame || o.isPoints || (o.material && o.material.type === 'ShaderMaterial')) stash.push([o, o.parent]); });
  for (const [o, par] of stash) par.remove(o);
  const c = A.elbow.clone(true);
  for (const [o, par] of stash) par.add(o);
  c.traverse((o) => { if (o.userData?.hatchKind) o.visible = false; });
  ud(S).gauntlet = c;
  return c;
}

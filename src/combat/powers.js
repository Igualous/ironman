import * as THREE from 'three';
import { audio } from '../audio.js';
import { quality } from '../quality.js';
import { hitEnemy, blastEnemies } from './react.js';
import { Ability } from './ability-base.js';

// ---------------------------------------------------------------------------
// Modular powers added on top of the armor specials in abilities.js. None of
// them takes the body away from flight (no Combat.perform clip): the suit
// keeps moving while a salvo leaves, a field spins up or a wave is released.
// Persistent things (turrets, drones, the field) are "deployables": objects
// with update(dt) -> alive and dispose(), owned by AbilitySystem.deploys so
// they outlive the cast, are cleared on an armor swap and obey the same
// pools / quality budget as the rest of combat/.
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const UP_N = new THREE.Vector3(0, 1, 0);
const smooth = (u) => { u = Math.min(1, Math.max(0, u)); return u * u * (3 - 2 * u); };

// where a salvo leaves the suit: both shoulders, up and out
function shoulderPort(p, side, out) {
  const s = p.def.stats.scale || 1;
  const yaw = p.bodyYaw;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const rx = -fz, rz = fx;
  p.getChestWorld(out);
  out.x += rx * side * 0.5 * s; out.z += rz * side * 0.5 * s; out.y += 0.42 * s;
  const dir = new THREE.Vector3(rx * side * 0.55 + fx * 0.35, 1, rz * side * 0.55 + fz * 0.35).normalize();
  return { world: out.clone(), dir };
}

// ======================================================= GUIDED MISSILES ==
// Multi-lock: every enemy in the lock cone (line of sight required) gets
// marked, missiles are shared out across the marks (at least one each).
export class GuidedMissiles extends Ability {
  static meta = { name: 'GUIDED MISSILES', short: 'LOCK-ON', cooldown: 7, energy: 16 };
  start() {
    const st = this.p.def.stats;
    this.count = Math.max(4, Math.min(12, st.missiles || 6));
    this.locks = this.sys.targets({ range: 700, max: Math.min(this.count, 6), cone: 0.35, los: true });
    this.aim = this.locks.length ? null : this.sys.aimPoint(new THREE.Vector3());
    this.cfg = { speed: 165, turn: 4.4, wobble: 1.1, trail: 0.7, dmg: 30, color: 0xb8e8ff };
    this.fired = 0;
    this.next = 0.12;
    this.phase = 'lock';
    // lock marks: a pulse on every locked target
    for (const T of this.locks) {
      this.sys.flares.pop(T.e.position, 0xff5040, Math.max(2.5, (T.e.radius || 1.5) * 2.2), 0.55);
      this.sys.fx.ring(T.e.position.clone(), new THREE.Color(1, 0.35, 0.25), (T.e.radius || 1.5) * 2.4, 0.45);
    }
    this.sys.lockedTargets = this.locks.map((T) => T.e);
    audio.hatch?.(0.6);
    this.sys.hud?.jarvis?.(this.locks.length ? `${this.locks.length} target${this.locks.length > 1 ? 's' : ''} locked.` : 'No lock, firing on the crosshair.');
  }
  update(dt) {
    this.t += dt;
    if (this.fired < this.count) {
      while (this.t >= this.next && this.fired < this.count) {
        const side = this.fired % 2 ? 1 : -1;
        const port = shoulderPort(this.p, side, new THREE.Vector3());
        const T = this.locks.length ? this.locks[this.fired % this.locks.length] : null;
        this.sys.launchMissile(port, T?.e || null, this.aim, this.cfg, this.fired);
        this.fired++;
        this.next += 0.075;
      }
      return true;
    }
    this.sys.lockedTargets = null;
    return false;
  }
  cleanup() { this.sys.lockedTargets = null; }
}

// ========================================================= HEAVY MISSILE ==
// Preparation (reactor feeds the launcher, audible and visible), then one
// big missile with a wide blast. Long cooldown.
export class HeavyMissile extends Ability {
  static meta = { name: 'HEAVY MISSILE', short: 'BIG MISSILE', cooldown: 16, energy: 30 };
  static PREP = 0.9;
  start() {
    this.phase = 'prep';
    this.flare = this.sys.flares.claim();
    this.tgt = this.sys.targets({ range: 900, max: 1, cone: 0.55, los: true })[0]?.e || null;
    audio.chargeHum?.(HeavyMissile.PREP, 55);
    this.sys.hud?.jarvis?.('Heavy ordnance spooling.');
  }
  update(dt) {
    this.t += dt;
    const port = shoulderPort(this.p, 1, _v1);
    if (this.phase === 'prep') {
      const k = Math.min(1, this.t / HeavyMissile.PREP);
      this.sys.flares.hold(this.flare, port.world, 0xffb060, (0.4 + k * 1.6) * this.s, 0.4 + k * 0.6);
      if (Math.random() < 0.6) {
        const r = _v2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(1.2 * this.s);
        this.sys.fx.spawn(port.world.clone().add(r), r.clone().multiplyScalar(-4), new THREE.Color(1, 0.7, 0.35), 0.4, 0.2, 1);
      }
      if (this.t >= HeavyMissile.PREP) this._launch(port);
      return true;
    }
    return this.t - this.launchedAt < 0.2;
  }
  _launch(port) {
    this.phase = 'fired';
    this.launchedAt = this.t;
    this.sys.flares.free(this.flare); this.flare = null;
    const tgt = this.tgt?.alive ? this.tgt : null;
    const aim = tgt ? null : this.sys.aimPoint(new THREE.Vector3());
    this.sys.launchMissile(port, tgt, aim,
      { speed: 190, turn: 3.4, wobble: 0.1, trail: 1.3, dmg: 170, color: 0xffa050, heavy: true, blast: 15, boom: 2.4 }, 0);
    audio.missileWhoosh?.();
    this.sys.flares.pop(port.world, 0xffe0b0, 3 * this.s, 0.2);
    this.p.shake = Math.min(1, this.p.shake + 0.4);
    this.p.velocity.addScaledVector(port.dir, -3);
  }
  cleanup() { this.sys.flares.free(this.flare); this.flare = null; }
}

// ============================================================== SHOCKWAVE ==
// A pressure wave off the reactor: damage + shove in a sphere, works in the
// air (spherical ring) and on the ground (ground wave + dust).
export class Shockwave extends Ability {
  static meta = { name: 'SHOCKWAVE', short: 'SHOCK', cooldown: 10, energy: 22 };
  static R = 24;
  start() {
    this.phase = 'wind';
    const c = this.p.getChestWorld(new THREE.Vector3());
    // the air pulls in first (0.22 s), then it lets go
    this.sys.fx.ring(c, new THREE.Color(this.glow), 1.2 * this.s, 0.22);
    audio.chargeHum?.(0.25, 90);
  }
  update(dt) {
    this.t += dt;
    if (this.phase === 'wind' && this.t >= 0.22) this._release();
    return this.t < 0.5;
  }
  _release() {
    this.phase = 'out';
    const sys = this.sys, p = this.p;
    const R = Shockwave.R * this.s;
    const c = p.getChestWorld(new THREE.Vector3());
    const gy = Math.max(sys.world.groundHeight(c.x, c.z), p.supportHeight?.(c.x, c.z) ?? 0);
    const agl = c.y - gy;
    sys.fx.ring(c.clone(), new THREE.Color(this.glow), R, 0.5);
    sys.fx.ring(c.clone(), new THREE.Color(1, 1, 1), R * 0.6, 0.35, UP_N);
    sys.fx.flash?.(c, this.glow, 1.6, 0.2);
    sys.fx.burst(c.clone(), 30, { speed: 26, color: new THREE.Color(this.glow), size: 1, lifetime: 0.4 });
    if (agl < 14) {
      const g = new THREE.Vector3(c.x, gy, c.z);
      sys.waves.spawn(g, R * 1.2, 0xcfe8ff, 0.7);
      sys.fx.dust?.(g.clone(), 2);
    }
    blastEnemies(sys.enemies, c, R, 55 * this.dmg, 2.2, 'blast');
    sys.enemies.blast?.(c, R * 1.6, 35);
    sys.havoc?.blast(c, R * 0.7, 40, 22);
    audio.slam?.();
    p.shake = Math.min(1, p.shake + 0.6);
    p.camKick = 1;
  }
}

// ============================================================ ENERGY FIELD ==
// A sphere of energy around the suit: soaks damage until it is spent or the
// time runs out. Every impact flares the shell where it was hit.
class FieldDeploy {
  constructor(sys, ability) {
    this.sys = sys;
    this.p = sys.player;
    this.s = this.p.def.stats.scale || 1;
    this.life = FieldDeploy.DURATION;
    this.cap = FieldDeploy.CAP * (this.p.def.stats.damage > 1.2 ? 1.2 : 1);
    this.max = this.cap;
    this.flash = 0;
    this.k = 0;
    const mat = new THREE.MeshBasicMaterial({
      color: this.p.def.glow, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, wireframe: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), mat);
    this.mesh.renderOrder = 7;
    this.mesh.frustumCulled = false;
    sys.scene.add(this.mesh);
    this.ripple = new THREE.Vector3(0, 0, 0);
    this.p.damageAbsorb = (amount, from) => this.absorb(amount, from);
    audio.chargeHum?.(0.5, 120);
  }
  absorb(amount, from) {
    if (this.life <= 0) return amount;
    const take = Math.min(this.cap, amount);
    this.cap -= take;
    this.flash = 1;
    const c = this.p.getChestWorld(_v1);
    const d = from ? _v2.copy(from).sub(c).normalize() : _v2.set(0, 1, 0);
    const at = c.clone().addScaledVector(d, 1.5 * this.s);
    this.sys.fx.sparks(at, new THREE.Color(this.p.def.glow));
    this.sys.fx.ring(at, new THREE.Color(this.p.def.glow), 2.2 * this.s, 0.25, d.clone());
    this.sys.fx.flash?.(at, this.p.def.glow, 0.5, 0.1);
    audio.impact?.(at);
    if (this.cap <= 0) { this.life = Math.min(this.life, 0.01); this.broken = true; }
    return amount - take;
  }
  get fraction() { return Math.max(0, this.cap / this.max); }
  update(dt) {
    this.life -= dt;
    const alive = this.life > 0;
    this.k += ((alive ? 1 : 0) - this.k) * Math.min(1, dt * (alive ? 9 : 14));
    this.flash = Math.max(0, this.flash - dt * 4);
    const c = this.p.getChestWorld(_v1);
    this.mesh.position.copy(c);
    const R = 2.0 * this.s * (0.9 + 0.1 * this.k) * (1 + this.flash * 0.05);
    this.mesh.scale.setScalar(R);
    const warn = this.life < 1.2 && alive ? 0.5 + 0.5 * Math.sin(this.life * 30) : 1;
    this.mesh.material.opacity = this.k * (0.1 + 0.25 * this.flash + 0.05 * this.fraction) * warn;
    this.mesh.visible = this.k > 0.01;
    return alive || this.k > 0.03;
  }
  dispose() {
    if (this.p.damageAbsorb) this.p.damageAbsorb = null;
    if (this.broken) {
      const c = this.p.getChestWorld(new THREE.Vector3());
      this.sys.fx.burst(c, 24, { speed: 16, color: new THREE.Color(this.p.def.glow), size: 1, lifetime: 0.4 });
      this.sys.fx.ring(c, new THREE.Color(this.p.def.glow), 5 * this.s, 0.35);
    }
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
FieldDeploy.DURATION = 7;
FieldDeploy.CAP = 90;

export class EnergyField extends Ability {
  static meta = { name: 'ENERGY FIELD', short: 'FIELD', cooldown: 14, energy: 24 };
  start() {
    this.sys.deploys.filter((d) => d instanceof FieldDeploy).forEach((d) => { d.life = 0; });
    this.sys.deploy(new FieldDeploy(this.sys, this));
    this.sys.hud?.jarvis?.('Energy field up.');
  }
  update() { return false; }
}

// ============================================================== TURRETS ==
// Drop auto-turrets: they fall to a surface, plant, then shoot the nearest
// hostile with a clear line until the time or the ammo runs out.
class TurretDeploy {
  constructor(sys, pos, vel, i) {
    this.sys = sys;
    this.p = sys.player;
    this.s = this.p.def.stats.scale || 1;
    this.pos = pos.clone();
    this.vel = vel.clone();
    this.life = TurretDeploy.DURATION;
    this.ammo = TurretDeploy.AMMO;
    this.cool = 0.5 + i * 0.15;
    this.planted = false;
    this.fallT = 0;
    this.yaw = 0;
    const g = this.g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 0.4, 10), new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.8, roughness: 0.4 }));
    body.position.y = 0.2;
    this.head = new THREE.Group();
    this.head.position.y = 0.5;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshStandardMaterial({ color: this.p.def.primary, metalness: 0.7, roughness: 0.35 }));
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.5), new THREE.MeshStandardMaterial({ color: 0x20242a, metalness: 0.9, roughness: 0.3 }));
    barrel.position.z = -0.3;
    this.eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 6), new THREE.MeshBasicMaterial({ color: this.p.def.glow }));
    this.eye.position.set(0, 0.04, -0.2);
    this.head.add(dome, barrel, this.eye);
    g.add(body, this.head);
    g.scale.setScalar(this.s * 1.3);
    g.position.copy(pos);
    sys.scene.add(g);
    this.muzzle = new THREE.Vector3();
  }
  update(dt) {
    const sys = this.sys;
    this.life -= dt;
    if (!this.planted) {
      this.fallT += dt;
      this.vel.y -= 26 * dt;
      this.pos.addScaledVector(this.vel, dt);
      const floor = Math.max(sys.world.groundHeight(this.pos.x, this.pos.z), sys.world.supportHeight?.(this.pos.x, this.pos.z, this.pos.y + 1) ?? 0);
      if (this.pos.y <= floor) {
        this.pos.y = floor; this.planted = true;
        sys.fx.dust?.(this.pos.clone(), 0.5);
        sys.fx.ring(this.pos.clone().add(_v1.set(0, 0.1, 0)), new THREE.Color(this.p.def.glow), 1.6, 0.25, UP_N);
        audio.clank?.(0.4);
      } else if (this.fallT > 4) this.life = 0;
      this.g.position.copy(this.pos);
      return this.life > 0;
    }
    this.g.position.copy(this.pos);
    this.cool -= dt;
    // nearest hostile with a clear line within range
    const o = _v1.copy(this.pos).add(_v2.set(0, 0.5 * this.s * 1.3, 0));
    let best = null, bd = TurretDeploy.RANGE;
    for (const e of sys.enemies.list) {
      if (!e.alive || e.noTarget) continue;
      const d = e.position.distanceTo(o);
      if (d < bd) { bd = d; best = e; }
    }
    if (best) {
      const to = _v3.copy(best.position).sub(o);
      const len = to.length();
      to.divideScalar(len);
      const wantYaw = Math.atan2(-to.x, -to.z);
      let dy = wantYaw - this.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw += dy * Math.min(1, dt * 12);
      this.head.rotation.set(Math.asin(THREE.MathUtils.clamp(to.y, -1, 1)), this.yaw, 0, 'YXZ');
      if (this.cool <= 0 && this.ammo > 0) {
        const w = sys.world.raycast(o, to, Math.max(0, len - (best.radius || 1.5)), 2);
        if (w === null) { this._shoot(o, to, best); this.cool = 1 / TurretDeploy.ROF; }
        else this.cool = 0.15;
      }
    } else this.head.rotation.y += dt * 0.8;   // idle sweep
    return this.life > 0 && this.ammo > 0;
  }
  _shoot(o, dir, e) {
    const sys = this.sys;
    this.ammo--;
    const muzzle = this.muzzle.copy(o).addScaledVector(dir, 0.6);
    dir.x += (Math.random() - 0.5) * 0.02; dir.y += (Math.random() - 0.5) * 0.02; dir.z += (Math.random() - 0.5) * 0.02;
    dir.normalize();
    const hit = sys.hitscan(muzzle, dir, TurretDeploy.RANGE + 20);
    if (hit.e) { hitEnemy(sys.enemies, hit.e, TurretDeploy.DMG * (this.p.def.stats.damage || 1), hit.at, dir, 0.2, 'bullet'); sys.hud?.hitmarker?.(); }
    else if (hit.civ) sys.havoc?.hit(hit.civ, hit.at, dir, 8, 2);
    sys.tracer(muzzle.clone(), hit.at, this.p.def.glow);
    sys.fx.sparks(hit.at.clone(), new THREE.Color(1, 0.8, 0.5));
    sys.flares.pop(muzzle, 0xffd080, 0.6, 0.06);
    audio.repulsor?.(muzzle);
  }
  dispose() {
    this.sys.fx.burst(this.pos.clone().add(_v1.set(0, 0.3, 0)), 10, { speed: 7, color: new THREE.Color(this.p.def.glow), size: 0.8, lifetime: 0.3 });
    this.g.parent?.remove(this.g);
    this.g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  }
}
TurretDeploy.DURATION = 16; TurretDeploy.AMMO = 36; TurretDeploy.RANGE = 110; TurretDeploy.ROF = 5; TurretDeploy.DMG = 9;

export class AutoTurrets extends Ability {
  static meta = { name: 'AUTO TURRETS', short: 'TURRETS', cooldown: 18, energy: 20 };
  start() {
    const p = this.p;
    const n = (p.def.stats.scale || 1) > 1.2 || p.def.id === 'warmachine' ? 3 : 2;
    const yaw = p.bodyYaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    for (let i = 0; i < n; i++) {
      const a = (i - (n - 1) / 2) * 0.9;
      const v = new THREE.Vector3(fx * Math.cos(a) - fz * Math.sin(a), 0.4, fz * Math.cos(a) + fx * Math.sin(a)).multiplyScalar(7);
      v.addScaledVector(p.velocity, 0.5);
      this.sys.deploy(new TurretDeploy(this.sys, p.position.clone().add(_v1.set(0, 1 * this.s, 0)), v, i));
    }
    audio.hatch?.(0.7);
    this.sys.hud?.jarvis?.('Turrets deployed.');
  }
  update() { return false; }
}

// =============================================================== DRONES ==
// Combat drones circle the suit, pick targets with a clear line and fire.
class DroneDeploy {
  constructor(sys, i, n) {
    this.sys = sys;
    this.p = sys.player;
    this.s = this.p.def.stats.scale || 1;
    this.i = i; this.n = n;
    this.life = DroneDeploy.DURATION;
    this.ammo = DroneDeploy.AMMO;
    this.cool = 0.4 + i * 0.12;
    this.pos = this.p.getChestWorld(new THREE.Vector3());
    this.ph = (i / n) * Math.PI * 2;
    const g = this.g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), new THREE.MeshStandardMaterial({ color: 0x59626e, metalness: 0.85, roughness: 0.35 })));
    this.eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: this.p.def.glow }));
    this.eye.position.z = -0.2;
    g.add(this.eye);
    g.scale.setScalar(this.s * 1.4);
    sys.scene.add(g);
    g.position.copy(this.pos);
    this.tgt = null;
    this.tgtT = 0;
  }
  update(dt) {
    const sys = this.sys, p = this.p;
    this.life -= dt;
    this.ph += dt * 1.6;
    const c = p.getChestWorld(_v1);
    const R = 2.8 * this.s;
    // orbit slot (tilted ring) leading the suit a little so it keeps up in flight
    const want = _v2.set(c.x + Math.cos(this.ph) * R, c.y + 0.9 * this.s + Math.sin(this.ph * 1.7 + this.i) * 0.4, c.z + Math.sin(this.ph) * R);
    want.addScaledVector(p.velocity, 0.08);
    this.pos.lerp(want, Math.min(1, dt * 7));
    this.g.position.copy(this.pos);
    this.tgtT -= dt;
    if (this.tgtT <= 0 || !this.tgt?.alive) {
      this.tgtT = 0.4;
      this.tgt = null;
      let bd = DroneDeploy.RANGE;
      for (const e of sys.enemies.list) {
        if (!e.alive || e.noTarget) continue;
        const d = e.position.distanceTo(this.pos);
        if (d >= bd) continue;
        const to = _v3.copy(e.position).sub(this.pos);
        const len = to.length();
        if (sys.world.raycast(this.pos, to.divideScalar(len), Math.max(0, len - (e.radius || 1.5)), 2) !== null) continue;
        bd = d; this.tgt = e;
      }
    }
    if (this.tgt) {
      const to = _v3.copy(this.tgt.position).sub(this.pos).normalize();
      this.g.rotation.set(Math.asin(THREE.MathUtils.clamp(to.y, -1, 1)), Math.atan2(-to.x, -to.z), 0, 'YXZ');
      this.cool -= dt;
      if (this.cool <= 0 && this.ammo > 0) {
        this.ammo--;
        this.cool = 1 / DroneDeploy.ROF;
        const o = this.pos.clone().addScaledVector(to, 0.4);
        const hit = sys.hitscan(o, to, DroneDeploy.RANGE + 20);
        if (hit.e) { hitEnemy(sys.enemies, hit.e, DroneDeploy.DMG * (p.def.stats.damage || 1), hit.at, to, 0.15, 'bullet'); sys.hud?.hitmarker?.(); }
        sys.tracer(o, hit.at, p.def.glow);
        sys.fx.sparks(hit.at.clone(), new THREE.Color(0.7, 0.9, 1));
        audio.repulsor?.(o);
      }
    } else this.g.rotation.y += dt * 2;
    return this.life > 0 && this.ammo > 0;
  }
  dispose() {
    this.sys.fx.burst(this.pos.clone(), 8, { speed: 6, color: new THREE.Color(this.p.def.glow), size: 0.7, lifetime: 0.3 });
    this.g.parent?.remove(this.g);
    this.g.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  }
}
DroneDeploy.DURATION = 18; DroneDeploy.AMMO = 60; DroneDeploy.RANGE = 130; DroneDeploy.ROF = 3.5; DroneDeploy.DMG = 7;

export class CombatDrones extends Ability {
  static meta = { name: 'COMBAT DRONES', short: 'DRONES', cooldown: 22, energy: 26 };
  start() {
    const n = this.p.def.stats.damage >= 1.25 ? 4 : 3;
    for (let i = 0; i < n; i++) this.sys.deploy(new DroneDeploy(this.sys, i, n));
    audio.hatch?.(0.6);
    this.sys.hud?.jarvis?.('Combat drones away.');
  }
  update() { return false; }
}

// per-power info for the garage / HUD: type, text, estimated damage, requirement
export const POWER_INFO = {
  lockMissiles: { type: 'MISSILE / TRACKING', desc: 'Locks every target in front (line of sight needed) and shares a salvo of guided missiles across them.', est: (d) => `${Math.max(4, Math.min(12, d.stats.missiles || 6))} x ${Math.round(30 * d.stats.damage)}` },
  heavyMissile: { type: 'HEAVY / AREA', desc: 'Spools up for about a second, then fires one big missile with a wide blast. Long cooldown.', est: (d) => `${Math.round(170 * d.stats.damage)} + blast` },
  shockwave: { type: 'AREA / PUSH', desc: 'Pressure wave off the reactor: damages and shoves everything nearby, in the air or on the ground.', est: (d) => `${Math.round(55 * d.stats.damage)} in ${Math.round(Shockwave.R * (d.stats.scale || 1))} m` },
  field: { type: 'DEFENSE', desc: `Energy shell that soaks incoming damage (about ${FieldDeploy.CAP} points) for ${FieldDeploy.DURATION} s; flares where it is hit.`, est: () => `absorbs ${FieldDeploy.CAP}` },
  turrets: { type: 'DEPLOYABLE', desc: `Drops auto-turrets that plant on a surface and shoot the nearest hostile (${TurretDeploy.DURATION} s / ${TurretDeploy.AMMO} rounds each).`, est: (d) => `${TurretDeploy.AMMO} x ${Math.round(TurretDeploy.DMG * d.stats.damage)} each` },
  drones: { type: 'DEPLOYABLE / TRACKING', desc: `Combat drones orbit the suit and fire at targets with a clear line (${DroneDeploy.DURATION} s / ${DroneDeploy.AMMO} rounds each).`, est: (d) => `${DroneDeploy.AMMO} x ${Math.round(DroneDeploy.DMG * d.stats.damage)} each` },
};

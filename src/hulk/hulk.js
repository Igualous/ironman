import * as THREE from 'three';
import { HulkModel, HULK_SCALE as HS } from './model.js';
import { HulkAnimator, CLIPS } from './anim.js';
import { JumpPlanner, GRAV } from './jump.js';
import { hsfx } from './sfx.js';
import { CityDamage } from '../invasion/damage.js';

// ---------------------------------------------------------------------------
// The Hulk actor: an AI ally that fights the Chitauri by leaping across the
// city. Owns the model + animator, ballistic flight with wall / ground
// collision, the six attacks (A air punch, B grab-and-smash, C two-handed
// hammer, D wide hook, E dive onto a group, F grab-and-throw), the physical
// consequences on soldiers (launched along the blow, chained into others,
// smashed into facades / cars) and on the city (roof craters through the
// shared CityDamage, crack decals, debris, dust, Havoc blasts on traffic and
// pedestrians). Target choice lives in _decide().
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _m3 = new THREE.Vector3();
const _col = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const R = (a, b) => a + Math.random() * (b - a);
const _list = [];
const _contact = { point: new THREE.Vector3(), normal: new THREE.Vector3(), depth: 0 };

export class Hulk {
  constructor(front) {
    this.front = front;
    const inv = front.inv;
    this.inv = inv;
    this.scene = inv.scene;
    this.world = inv.world;
    this.fx = inv.fx;
    this.damage = inv.damage;
    this.swarm = inv.swarm;
    this.enemies = inv.enemies;
    this.vfx = front.vfx;
    this.planner = new JumpPlanner(this.world);
    this.model = new HulkModel();
    this.model.root.scale.setScalar(HS);
    this.anim = null;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.faceYaw = 0;
    this.mode = 'hidden';
    this.t = 0;
    this.decideT = 0;
    this.history = [];
    this.flying = [];
    this.held = null;
    this.target = null;
    this.hurtAcc = 0;
    this.rage = 0;
    this.nodT = 0;
    this.animAcc = 0;
    this.frame = 0;
    this.stats = { jumps: 0, landings: 0, hits: 0, kills: 0, craters: 0, attacks: {}, started: {} };
    this.ready = false;
  }

  get position() { return this.pos; }
  get chest() { return _v4.copy(this.pos).setY(this.pos.y + 2.7 * HS); }
  get grounded() { return this.mode !== 'air' && this.mode !== 'hidden'; }

  async load() {
    await this.model.load();
    this.anim = new HulkAnimator(this.model);
    this.model.root.visible = false;
    this.scene.add(this.model.root);
    this.ready = true;
    return this;
  }

  dispose() {
    this.model.dispose();
    this.release();
  }

  place(pos, yaw) {
    this.pos.copy(pos);
    this.yaw = this.faceYaw = yaw;
    this.model.root.visible = true;
    this.mode = 'stand';
    this.anim.play('idle', 0);
    this._sync();
  }

  // --------------------------------------------------------------- frames
  fwd(out = _v1) { return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  left(out = _v2) { return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)); }
  bonePos(name, out) { return this.model.bones[name].getWorldPosition(out); }

  _sync() {
    const r = this.model.root;
    r.position.copy(this.pos);
    r.rotation.y = this.yaw;
  }

  // ---------------------------------------------------------------- jumps
  // plan = { spot, kind, attack: null|'A'|'E', target, v0, T, S }
  jump(plan) {
    this.plan = plan;
    this.mode = 'prep';
    this.t = 0;
    this.prepT = plan.quick ? 0.22 : 0.42;
    this.anim.play('crouch', 0.15, plan.quick ? 1.9 : 1);
    const d = _v3.copy(plan.spot.pos).sub(this.pos);
    if (plan.aim) d.copy(plan.aim).sub(this.pos);
    this.faceYaw = Math.atan2(d.x, d.z);
    hsfx.grunt(this.chest.clone(), 0.6);
    this.stats.jumps++;
    this.lastJump = plan.kind;
    if (plan.attack) this._noteAttack(plan.attack);
  }

  _takeoff() {
    const P = this.plan;
    // re-solve from where the feet really are
    const sol = P.solve ? P.solve() : this.planner.solve(this.pos, P.spot.pos, { apexExtra: P.apexExtra, check: false });
    if (!sol) { this.mode = 'stand'; this.anim.play('idle', 0.25); return; }
    this.vel.copy(sol.v0);
    this.mode = 'air';
    this.t = 0;
    this.airT = sol.T;
    this.anim.play('launch', 0.05);
    this.anim.airMix = 0;
    const k = THREE.MathUtils.clamp(sol.v0.length() / 55, 0.3, 1.2);
    hsfx.leap(this.pos.clone(), k);
    if (Math.random() < 0.5) hsfx.grunt(this.chest.clone(), 0.8);
    hsfx.whoosh(this.chest.clone(), Math.min(3, sol.T), k);
    // push-off: the surface cracks under both feet
    this.vfx.crack(this.pos, (1.6 + k * 1.6) * HS);
    this.vfx.dustBurst(this.pos, 6 * HS, k * 0.5);
    this.damage.chip(_v1.copy(this.pos).setY(this.pos.y + 0.3), UP, Math.round(4 + k * 6));
    if (this.standRoof && k > 0.8 && Math.random() < 0.6) {
      this._crater(_v1.copy(this.pos).addScaledVector(this.fwd(_v2), -1.2 * HS), UP, this.standRoof, (1.6 + k) * 1.4, null);
    }
    this._shake(this.pos, 70, 0.25 * k);
    // scheduled air attacks
    this.punchHitAt = null;
    if (P.attack === 'A') this.punchAt = P.tHit - CLIPS.airPunch.hit;
    else if (P.attack === 'E') this.slamAt = Math.max(0.2, sol.T - 0.75);
    else this.punchAt = this.slamAt = null;
    this.standRoof = null;
  }

  _air(dt) {
    this.t += dt;
    const P = this.plan;
    // poses: launch -> air blend; air attacks override
    if (this.anim.cur.name === 'launch' && this.t > 0.12) this.anim.airMix = Math.min(1, this.anim.airMix + dt * 5);
    if (this.punchAt !== null && this.punchAt !== undefined && this.t >= this.punchAt) {
      this.punchAt = null;
      this.anim.play('airPunch', 0.08, 1, P.side || 1);
      this.anim.airMix = 0;
      this.punchHitAt = this.t + CLIPS.airPunch.hit;
      hsfx.grunt(this.chest.clone(), 1);
    }
    if (this.punchHitAt && this.t >= this.punchHitAt) {
      this.punchHitAt = 0;
      this._strikeAir(P);
    }
    if (this.anim.cur.name === 'airPunch' && this.anim.t > 0.9) this.anim.airMix = Math.min(1, this.anim.airMix + dt * 3);
    if (this.slamAt !== null && this.slamAt !== undefined && this.t >= this.slamAt) {
      this.slamAt = null;
      this.anim.play('slamAir', 0.2);
      this.anim.airMix = 0;
      hsfx.roar(this.chest.clone(), 0.7, 1.1);
    }
    this.anim.airVy = this.vel.y;
    // A: steer the arc so the fist meets the (moving) soldier at the hit time
    if (P.attack === 'A' && this.punchHitAt !== 0 && P.target && P.target.alive) {
      const left = (this.punchHitAt || (P.tHit ?? 0)) - this.t;
      if (left > 0.05) {
        const u = P.target;
        const want = _v3.copy(u.position).addScaledVector(u.vel, left);
        const dir = _v1.set(want.x - this.pos.x, 0, want.z - this.pos.z).normalize();
        want.addScaledVector(dir, -1.4 * HS).y -= 4.1 * HS;           // root position that puts the fist on it
        const pred = _v2.copy(this.pos).addScaledVector(this.vel, left);
        pred.y -= 0.5 * GRAV * left * left;
        const err = want.sub(pred).divideScalar(left);
        if (err.length() > 25) err.setLength(25);
        this.vel.addScaledVector(err, Math.min(1, dt * 5));
      }
    }
    // integrate
    const prevY = this.pos.y;
    this.vel.y -= GRAV * dt;
    this.pos.addScaledVector(this.vel, dt);
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (hs > 2) {
      let d = Math.atan2(this.vel.x, this.vel.z) - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 4);
    }
    // a speed trail of dust on fast leaps
    if (hs > 38 && (this.frame & 1)) this.fx.smokeSpawn(_v1.copy(this.pos).setY(this.pos.y + 1.6 * HS), _v2.set(0, 0.4, 0), new THREE.Color(0.45, 0.43, 0.4), 0.1, 1.4, 2.5 * HS, 0.5, 0);
    // walls: smash into the facade and drop
    const W = this.world;
    const chestP = _v1.copy(this.pos).setY(this.pos.y + 2.2 * HS);
    if (this.t > 0.15 && W.pointInSolid(chestP)) {
      const c = this._colliderAt(chestP);
      const back = _v3.copy(this.pos).addScaledVector(this.vel, -dt * 2).setY(chestP.y);
      if (c && CityDamage.contact(back, this.vel.length() * dt * 2 + 2, c, _contact)) {
        this._crater(_contact.point, _contact.normal, c, THREE.MathUtils.clamp(hs * 0.08, 2.5, 5) * 1.4, this.vel.clone().multiplyScalar(0.3), true);
        this.stats.craters++;
        this.pos.x = _contact.point.x + _contact.normal.x * 1.6 * HS;
        this.pos.z = _contact.point.z + _contact.normal.z * 1.6 * HS;
        this._shake(_contact.point, 120, 0.4);
        hsfx.land(_contact.point.clone(), 0.7);
      } else {
        this.pos.x -= this.vel.x * dt; this.pos.z -= this.vel.z * dt;
      }
      this.vel.x *= -0.15; this.vel.z *= -0.15;
      this.vel.y = Math.min(this.vel.y, 0);
      this.plan.bounced = true;
    }
    // ground / roofs
    if (this.vel.y < 0) {
      const sup = W.supportHeight(this.pos.x, this.pos.z, prevY + 0.3, 0.3);
      if (this.pos.y <= sup) {
        this.pos.y = sup;
        this._touchdown(sup);
        return;
      }
    }
    // never leave the city
    const b = this.planner.getBounds();
    if (this.pos.x < b.x0 - 40 || this.pos.x > b.x1 + 40 || this.pos.z < b.z0 - 40 || this.pos.z > b.z1 + 40) {
      this.vel.x *= -0.5; this.vel.z *= -0.5;
    }
    if (this.pos.y < -20) { this.pos.y = W.supportHeight(this.pos.x, this.pos.z); this._touchdown(this.pos.y); }
  }

  _colliderAt(p) {
    for (const c of this.world.solid.at(p.x, p.z)) {
      if (p.x > c.min.x && p.x < c.max.x && p.y > c.min.y && p.y < c.max.y && p.z > c.min.z && p.z < c.max.z) return c;
    }
    return null;
  }

  _roofUnder(p) {
    let best = null;
    for (const c of this.world.solid.at(p.x, p.z)) {
      if (c.tag === 'ground') continue;
      if (p.x >= c.min.x && p.x <= c.max.x && p.z >= c.min.z && p.z <= c.max.z && Math.abs(c.max.y - p.y) < 0.6) best = c;
    }
    return best;
  }

  _touchdown(y) {
    const P = this.plan || {};
    const fall = Math.max(0, (P.apexY || this.pos.y + 10) - y);
    const sp = this.vel.length();
    const k = THREE.MathUtils.clamp(sp / 48 + (P.attack === 'E' ? 0.35 : 0), 0.25, 1.4);
    this.vel.set(0, 0, 0);
    this.anim.airMix = 0;
    this.mode = 'land';
    this.t = 0;
    this.stats.landings++;
    const roof = this._roofUnder(this.pos);
    this.standRoof = roof && roof.tag !== 'deck' ? roof : null;
    if (P.attack === 'E') this.anim.play('slamLand', 0.05);
    else this.anim.play(k > 0.95 ? 'landHeavy' : 'land', 0.06);
    this._impact(this.pos, k, roof, P.attack === 'E');
    void fall;
    this.front.onLanded?.(this, k, P);
    this.plan = null;
  }

  // ---------------------------------------------------------- destruction
  _impact(at, k, roof, slam = false) {
    const pos = at.clone();
    const R1 = ((slam ? 13 : 7) + k * 5) * (0.5 + 0.5 * HS);
    this.vfx.shockwave(pos, R1 * 1.8 + 6, 0.55 + k * 0.25);
    this.vfx.dustBurst(pos, R1, k);
    this.vfx.crack(pos, (2.4 + k * 2.6) * HS);
    hsfx.land(pos, k);
    if (k > 0.5) hsfx.crack(pos, k);
    // concrete fragments thrown sideways (shared debris pool)
    const D = this.damage;
    const n = Math.round(8 + k * 22);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (0.3 + Math.random() * 0.9) * (0.7 + k * 0.4) * (0.5 + 0.5 * HS);
      _v1.set(pos.x + Math.cos(a) * 1.5 * HS, pos.y + 0.4, pos.z + Math.sin(a) * 1.5 * HS);
      _v2.set(Math.cos(a) * R(6, 16) * k, R(5, 14) * k, Math.sin(a) * R(6, 16) * k);
      const g = 0.32 + Math.random() * 0.25;
      D._spawnDebris(D.chunks, _v1, _v2, s, s * 0.6, s * 0.8, R(5, 9), new THREE.Color(g, g * 0.97, g * 0.92));
    }
    // the roof gives way under heavy landings (localised crater, persistent)
    if (roof && roof.tag !== 'deck' && k > 0.55) {
      const off = this.fwd(_v3).multiplyScalar(1.2 * HS);
      this._crater(_v1.copy(pos).add(off), UP, roof, THREE.MathUtils.clamp(1.4 + k * 2.2, 1.6, 4.2) * 1.4, _v2.set(0, -10 * k, 0));
      this.stats.craters++;
    }
    // traffic and pedestrians
    const hv = this.front.havoc;
    if (hv && pos.y < 3) {
      hv.blast(pos, (9 + k * 8) * 1.5, 35 * k, 12 + 10 * k);
      hv.crowd?.addDanger?.(pos, 60, 6);
      hv.traffic?.addDanger?.(pos, 60);
    }
    // soldiers: near ones are launched, the rest scatter
    this._radial(pos, R1, (slam ? 16 : 10) * HS, 55 * Math.max(0.6, k), slam ? 'E' : 'land');
    this.swarm.blast(pos, R1 * 2.6 + 10, 22 * k);
    this._shake(pos, 140, 0.25 + k * 0.4);
  }

  // a crater he makes himself: the shared carving + debris, but without the
  // facade-hit dust cloud and the burning smoke column (those are tuned for
  // Leviathan hits and would bury him); his own dust ring comes from vfx
  _crater(p, n, c, r, vel, wall = false) {
    const D = this.damage;
    const fx = D._impactFx;
    let cr = null;
    D._impactFx = (point, normal, radius, v) => {
      const k = Math.min(1, radius / 6);
      for (let i = 0; i < 10 + 10 * k; i++) {
        _v3.copy(point).addScaledVector(normal, 0.8).add(_v4.set(R(-0.5, 0.5) * radius, R(-0.2, 0.5) * radius * (wall ? 1 : 0.2), R(-0.5, 0.5) * radius));
        const sp = _v4.copy(normal).multiplyScalar(R(5, 14)).add(_m3.set(R(-9, 9), R(2, 10), R(-9, 9)));
        if (v) sp.addScaledVector(v, 0.25);
        const s = R(0.5, 1.8) * (0.7 + k * 0.5), g = R(0.3, 0.55);
        D._spawnDebris(D.chunks, _v3, sp, s, s * 0.6, s * 0.8, R(5, 9), _col.setRGB(g, g * 0.97, g * 0.92));
      }
      if (wall) this.vfx.dustBurst(point, radius * 2, 0.4);
    };
    try { cr = D.impact(p, n, c, r, vel, { quiet: true }); } finally { D._impactFx = fx; }
    if (cr) cr.heat = 0;
    return cr;
  }

  _shake(at, radius, amount) {
    const p = this.enemies.player;
    if (!p) return;
    const d = p.position.distanceTo(at);
    if (d > radius) return;
    p.shake = Math.min(1, (p.shake || 0) + amount * (1 - d / radius));
  }

  // --------------------------------------------------------------- combat
  units(out = []) {
    out.length = 0;
    for (const u of this.swarm.units) if (u.alive && (u.state === 'ai' || u.state === 'launch') && u !== this.held) out.push(u);
    return out;
  }

  // launch every soldier within reach of `at` away from it
  _radial(at, radius, vReach, force, why) {
    let n = 0;
    for (const u of this.units(_list)) {
      const dy = u.position.y - at.y;
      if (dy < -3 || dy > vReach) continue;
      const d = Math.hypot(u.position.x - at.x, u.position.z - at.z);
      if (d > radius) continue;
      const dir = _v1.copy(u.position).sub(at).setY(0);
      if (dir.lengthSq() < 0.01) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
      dir.normalize().multiplyScalar(force * (1 - d / radius * 0.5)).setY(force * 0.45 + R(4, 12));
      this.hitUnit(u, dir, why, 999);
      n++;
    }
    return n;
  }

  // one soldier takes a blow: killed (usually) and thrown along `impulse`
  hitUnit(u, impulse, why = 'hit', dmg = 999) {
    if (!u || u.state === 'free' || u.state === 'dying' && why !== 'chain') return;
    const at = u.position.clone();
    this.stats.hits++;
    this.stats.attacks[why] = (this.stats.attacks[why] || 0) + 1;
    if (u.alive) this.enemies._damage(u, dmg, at.clone().sub(_v3.copy(impulse).normalize()));
    if (!u.alive) this.stats.kills++;
    u.vel.copy(impulse);
    u.spinX = R(-8, 8); u.spinZ = R(-10, 10);
    u.dieT = 7;            // fly until it hits something
    hsfx.punch(at, Math.min(1, impulse.length() / 60));
    this.fx.burst(at, 10, { speed: 22, color: new THREE.Color(1, 0.6, 0.25), size: 1.6, lifetime: 0.4, gravity: 18 });
    this.fx.flash(at, 0xffb070, 0.8, 0.1);
    this.track(u, why);
  }

  track(u, why) {
    if (this.flying.length >= 24) this.flying.shift();
    this.flying.push({ u, prev: u.position.clone(), t: 0, why });
  }

  // thrown bodies: facades, cars and other soldiers in their path
  _updateFlying(dt) {
    const W = this.world, hv = this.front.havoc;
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const F = this.flying[i];
      const u = F.u;
      F.t += dt;
      if (u.state === 'free' || F.t > 7) { this.flying.splice(i, 1); continue; }
      const sp = u.vel.length();
      // building in the way: a crater where it hits, then it blows up there
      if (W.pointInSolid(u.position)) {
        const c = this._colliderAt(u.position);
        if (c && CityDamage.contact(F.prev, F.prev.distanceTo(u.position) + 2, c, _contact)) {
          if (sp > 18) {
            this.damage.impact(_contact.point, _contact.normal, c, THREE.MathUtils.clamp(sp * 0.05, 1.8, 4.2), u.vel.clone().multiplyScalar(0.3));
            this.stats.craters++;
          } else this.damage.chip(_contact.point, _contact.normal, 5);
          u.position.copy(_contact.point).addScaledVector(_contact.normal, 0.8);
          hsfx.bodyHit(u.position.clone(), Math.min(1, sp / 50));
        }
        u.vel.set(0, -2, 0);
        u.t = u.dieT + 1;
        this.flying.splice(i, 1);
        continue;
      }
      // cars
      if (hv && u.position.y < 6) {
        for (const v of hv.traffic.sphere(u.position, 2.6, _list)) {
          hv.traffic.damage(v, 90, u.position.clone(), _v1.copy(u.vel).multiplyScalar(0.25).setY(6), 'blast');
          hsfx.bodyHit(u.position.clone(), 1);
          u.t = u.dieT + 1;
        }
      }
      // other soldiers (bowling)
      if (sp > 20) {
        for (const o of this.swarm.units) {
          if (o === u || !o.alive || (o.state !== 'ai' && o.state !== 'launch')) continue;
          if (o.position.distanceToSquared(u.position) > 4.5 * 4.5) continue;
          this.hitUnit(o, _v1.copy(u.vel).multiplyScalar(0.7).add(_v2.set(R(-6, 6), R(4, 10), R(-6, 6))), 'chain');
          this.fx.explosion(u.position.clone(), 0.6);
        }
      }
      F.prev.copy(u.position);
    }
  }

  // A: the fist meets whoever is near it in the air
  _strikeAir(P) {
    const side = P.side || 1;
    const hand = this.bonePos(side > 0 ? 'middle1_R' : 'middle1_L', _v3).clone();
    let n = 0;
    const dir = _v1.copy(this.vel).normalize();
    for (const u of this.units(_list)) {
      if (u.position.distanceTo(hand) > (u === P.target ? 9 : 7) * (0.4 + 0.6 * HS)) continue;
      this.hitUnit(u, _v2.copy(dir).multiplyScalar(R(55, 75)).add(_v4.set(0, R(10, 22), 0)), 'A', 999);
      n++;
    }
    if (n) { this._shake(hand, 90, 0.35); this.fx.ring?.(hand, new THREE.Color(1, 0.85, 0.6), 7, 0.3); }
  }

  // ground attack: pick a clip, face the target, strike at the clip's hit time
  attack(name, target, side = Math.random() < 0.5 ? 1 : -1) {
    this.mode = 'attack';
    this.t = 0;
    this.atk = { name, target, side, hit: CLIPS[name].hit, struck: false, grabbed: false };
    this.anim.play(name, 0.14, name === 'hook' ? 1.15 : 1, side);
    if (target) { const d = _v1.copy(target.position).sub(this.pos); this.faceYaw = Math.atan2(d.x, d.z); }
    this._noteAttack(name);
    this.front.onAttack?.(name, target);
  }

  _attack(dt) {
    const A = this.atk;
    const t = this.anim.t;
    const side = A.side;
    const handName = side > 0 ? 'middle1_R' : 'middle1_L';
    // telegraph: targets may dodge the wind-up
    if (!A.warned && t > 0.12) { A.warned = true; this.front.telegraph?.(this.pos, A.name); }
    if ((A.name === 'smash' || A.name === 'throw') && !A.grabbed && t > 0.28) {
      A.grabbed = true;
      const hand = this.bonePos(handName, _v3);
      let best = null, bd = 9 * (0.4 + 0.6 * HS);
      for (const u of this.units(_list)) { const d = u.position.distanceTo(hand); if (d < bd) { bd = d; best = u; } }
      if (best) { this.held = best; best.shotTimer = 99; hsfx.punch(hand.clone(), 0.6); }
    }
    if (this.held) {
      const u = this.held;
      if (u.state === 'free') this.held = null;
      else {
        this.bonePos(handName, _v3);
        u.position.lerp(_v3, Math.min(1, dt * 18));
        u.vel.set(0, 0, 0);
        u.shotTimer = 99;
      }
    }
    if (!A.struck && t >= A.hit) {
      A.struck = true;
      const hand = this.bonePos(handName, _v3).clone();
      if (A.name === 'hook') {
        // D: wide horizontal sweep, everyone in the arc goes sideways
        const f = this.fwd(_v1).clone(), l = this.left(_v2).clone().multiplyScalar(side > 0 ? 1 : -1);
        let n = 0;
        for (const u of this.units(_list)) {
          const d = _v4.copy(u.position).sub(this.pos);
          const dy = d.y - 2.6 * HS;
          d.y = 0;
          const dist = d.length();
          if (dist > 9.5 * HS || Math.abs(dy) > 6 * HS || d.normalize().dot(f) < -0.25) continue;
          this.hitUnit(u, _v4.copy(f).multiplyScalar(R(25, 40)).addScaledVector(l, R(40, 60)).setY(R(8, 18)), 'D');
          n++;
        }
        hsfx.grunt(this.chest.clone(), 1);
        if (n) this._shake(hand, 80, 0.3);
        this.fx.smokeSpawn(hand, _v4.copy(l).multiplyScalar(8 * HS), new THREE.Color(0.5, 0.48, 0.45), 0.2, 1.5, 4 * HS, 0.5, 0);
      } else if (A.name === 'hammer') {
        // C: two-handed blow into the surface: small shockwave + crater
        const p = _v1.copy(this.pos).addScaledVector(this.fwd(_v2), 2.4 * HS);
        p.y = this.pos.y;
        this._groundHit(p, 0.85, 11 * 1.5);
        this._radial(p, 11 * 1.5, 10 * HS, 48, 'C');
      } else if (A.name === 'smash') {
        // B: the held soldier is driven into the surface
        const p = _v1.copy(this.pos).addScaledVector(this.fwd(_v2), 2.2 * HS);
        p.y = this.pos.y;
        const u = this.held;
        this.held = null;
        if (u) {
          u.position.copy(p).setY(p.y + 0.6);
          this.hitUnit(u, _v4.set(0, -30, 0), 'B');
          u.t = u.dieT + 1;
          // a hot flash and sparks, not a fireball: the smoke would hide him
          this.fx.burst(u.position, 18, { speed: 26, color: new THREE.Color(1, 0.55, 0.2), size: 1.8, lifetime: 0.5, gravity: 16 });
          this.fx.flash(u.position, 0xffa860, 1.4, 0.15);
        }
        this._groundHit(p, 0.75, 7 * 1.5);
        this._radial(p, 7 * 1.5, 6 * HS, 35, 'B');
      } else if (A.name === 'throw') {
        // F: hurl the held soldier at another group or a facade
        const u = this.held;
        this.held = null;
        if (u) {
          const aim = this.front.throwTarget(this, hand, u) || _v4.copy(hand).addScaledVector(this.fwd(_v2), 60).setY(hand.y + 6);
          const d = _v2.copy(aim).sub(hand);
          const dist = d.length();
          const tFly = Math.max(0.4, dist / 80);
          d.divideScalar(tFly);
          d.y += 0.5 * 28 * tFly;         // dying units fall at 28 m/s²
          this.hitUnit(u, d, 'F');
          hsfx.grunt(this.chest.clone(), 1);
        }
      }
    }
    if (this.anim.done) { this.held = null; this.mode = 'stand'; this.anim.play('idle', 0.3); this.decideT = R(0.15, 0.5); }
  }

  _groundHit(p, k, r) {
    this.vfx.shockwave(p, r * 1.6, 0.5);
    this.vfx.dustBurst(p, r, k);
    this.vfx.crack(p, (2 + k * 2) * HS);
    hsfx.land(p.clone(), k * 0.8);
    hsfx.crack(p.clone(), k);
    const roof = this._roofUnder(p);
    if (roof && roof.tag !== 'deck') { this._crater(p.clone(), UP, roof, (1.6 + k * 1.4) * 1.4, null); this.stats.craters++; }
    const hv = this.front.havoc;
    if (hv && p.y < 3) hv.blast(p.clone(), (8 + k * 6) * 1.5, 30 * k, 14);
    this.swarm.blast(p, r * 2.5, 18 * k);
    this._shake(p, 110, 0.3 + k * 0.3);
  }

  // shots and blasts on the Hulk: flinch, get angry, go after the shooter
  hurt(amount, from) {
    if (this.mode === 'hidden') return;
    this.hurtAcc += amount;
    this.rage = Math.min(1, this.rage + amount / 60);
    if (from) this.aggro = from;
    this.anim.extra.flinch = Math.min(1, this.anim.extra.flinch + amount / 12);
    if (this.hurtAcc > 22 && (this.mode === 'stand' || this.mode === 'land')) {
      this.hurtAcc = 0;
      this.mode = 'react';
      this.anim.play(Math.random() < 0.6 ? 'hurt' : 'roar', 0.1);
      if (this.anim.cur.name === 'roar') hsfx.roar(this.chest.clone(), 0.9); else hsfx.grunt(this.chest.clone(), 1);
    }
  }

  roar(k = 1) {
    this.mode = 'react';
    this.anim.play('roar', 0.2);
    hsfx.roar(this.chest.clone(), k);
    this.swarm.blast(this.pos, 30 * HS, 10);
  }

  nod() {
    this.mode = 'react';
    this.anim.play('nod', 0.2);
    hsfx.grunt(this.chest.clone(), 0.5);
  }

  release() {
    this.held = null;
    this.flying.length = 0;
  }

  // ----------------------------------------------------------------- brain
  _decide() {
    const F = this.front;
    const pick = F.pickTarget(this);
    this.target = pick ? pick.unit : null;
    if (!pick) {
      // nothing to fight: stay near the player / the action
      const go = F.idleGoal(this);
      if (go) { const plan = this._planChase(go, 'reposition'); if (plan) return this.jump(plan); }
      this.decideT = R(1.2, 2.5);
      if (Math.random() < 0.15) this.roar(0.7);
      return;
    }
    const u = pick.unit;
    const d = _v1.copy(u.position).sub(this.pos);
    const dy = d.y - 2.6 * HS;
    const dh = Math.hypot(d.x, d.z);
    const count = pick.count;
    const recent = (n) => this.history.slice(-2).includes(n);
    // 1. in reach: melee
    if (dh < 8 * HS && Math.abs(dy) < 5 * HS) {
      // groups favour the area blows, a lone soldier gets grabbed; within
      // that, the least used move wins so all four keep showing up
      const base = count >= 3 ? { hammer: 1.4, hook: 1.2, smash: 0.8, throw: 0.8 } : { smash: 1.4, throw: 1.1, hammer: 0.9, hook: 0.7 };
      return this.attack(this._pickMove(base, recent), u);
    }
    // 2. flying just overhead / near: a leaping punch (A)
    const surfaceBelow = this.world.supportHeight(u.position.x, u.position.z, u.position.y);
    const lowEnough = u.position.y - surfaceBelow < 42 && u.position.y - this.pos.y < 48;
    if (dh < 150 && lowEnough) {
      const st = this.stats.started;
      const lowGroup = count >= 2 && u.position.y - surfaceBelow < 24;
      const wantSlam = lowGroup && !recent('E') && (st.E || 0) <= (st.A || 0) + 1;
      if (wantSlam) { const plan = this._planSlam(pick); if (plan) return this.jump(plan); }
      if (!recent('A') || Math.random() < 0.4) { const plan = this._planAirPunch(u); if (plan) return this.jump(plan); }
      if (!wantSlam && lowGroup) { const plan = this._planSlam(pick); if (plan) return this.jump(plan); }
    }
    // 3. chase: land close to it
    const plan = this._planChase(u.position, dh > 120 ? 'long' : 'chase');
    if (plan) return this.jump(plan);
    this.decideT = R(0.5, 1);
  }

  _noteAttack(name) {
    const L = { airPunch: 'A', smash: 'B', hammer: 'C', hook: 'D', throw: 'F' }[name] || name;
    this.stats.started[L] = (this.stats.started[L] || 0) + 1;
    this.history.push(name);
    if (this.history.length > 4) this.history.shift();
  }

  // weighted choice that pushes toward the moves used least so far
  _pickMove(base, recent) {
    const L = { smash: 'B', hammer: 'C', hook: 'D', throw: 'F' };
    const st = this.stats.started;
    let tot = 0;
    const w = {};
    for (const n in base) { w[n] = recent(n) ? 0.05 : base[n] / (1 + (st[L[n]] || 0)); tot += w[n]; }
    let r = Math.random() * tot;
    for (const n in w) { r -= w[n]; if (r <= 0) return n; }
    return Object.keys(base)[0];
  }

  _planChase(goal, kind) {
    const from = this.pos;
    const d = _v1.copy(goal).sub(from).setY(0);
    const dist = d.length();
    const want = Math.min(dist, 200);
    const center = from.clone().addScaledVector(d.normalize(), Math.max(0, want - R(10, 25)));
    let spots = this.planner.spots(center, 45, from, { rMin: 12, rMax: 230 });
    spots = spots.sort((a, b) => a.pos.distanceTo(center) - b.pos.distanceTo(center)).slice(0, 6);
    for (const s of spots) {
      const sol = this.planner.solve(from, s.pos);
      if (!sol) continue;
      const k = s.pos.y > from.y + 15 ? 'vertical' : s.pos.y < from.y - 15 ? 'descend' : dist > 90 ? 'long' : kind;
      return { spot: s, kind: k, apexY: sol.apex, solve: () => this.planner.solve(this.pos, s.pos, { apexExtra: sol.apex - Math.max(this.pos.y, s.pos.y), check: false }) };
    }
    return null;
  }

  _planSlam(pick) {
    const c = pick.center;
    const from = this.pos;
    let spots = this.planner.spots(c, 16, from, { rMin: 6, rMax: 200 });
    spots = spots.sort((a, b) => a.pos.distanceTo(c) - b.pos.distanceTo(c)).slice(0, 5);
    for (const s of spots) {
      const sol = this.planner.solve(from, s.pos, { apexExtra: THREE.MathUtils.clamp(c.y - Math.max(from.y, s.pos.y) + 8, 10, 45) });
      if (!sol) continue;
      return { spot: s, kind: 'slam', attack: 'E', target: pick.unit, apexY: sol.apex,
        solve: () => this.planner.solve(this.pos, s.pos, { apexExtra: sol.apex - Math.max(this.pos.y, s.pos.y), check: false }) };
    }
    return null;
  }

  // A: aim the arc so the fist reaches the soldier near the apex, then keep
  // flying on the same parabola to wherever it lands
  _planAirPunch(u) {
    const from = this.pos;
    const C = u.position.clone().addScaledVector(u.vel, 0.6);
    const dir = _v1.copy(C).sub(from).setY(0);
    const dh = dir.length();
    dir.normalize();
    C.addScaledVector(dir, -1.4 * HS).y -= 4.1 * HS;
    if (C.y < from.y - 2) C.y = from.y - 2;
    const sol = this.planner.solve(from, C, { apexExtra: R(1.5, 4), check: true });
    if (!sol) return null;
    // where does the arc come down?
    const W = this.world;
    let land = null;
    for (let t = sol.T + 0.1; t < sol.T + 6; t += 0.1) {
      const p = this.planner.at(from, sol.v0, t, _v2);
      if (!this.planner.inBounds(p.x, p.z) || W.isWater(p.x, p.z)) return null;
      const s = W.supportHeight(p.x, p.z, p.y + 0.3, 0.3);
      if (p.y <= s) { land = p.clone().setY(s); break; }
    }
    if (!land) return null;
    void dh;
    return { spot: { pos: land, kind: 'arc' }, kind: 'airPunch', attack: 'A', target: u, tHit: sol.T, aim: C.clone(), side: Math.random() < 0.5 ? 1 : -1, apexY: sol.apex,
      solve: () => ({ v0: sol.v0, T: sol.T, apex: sol.apex }) };
  }

  // ---------------------------------------------------------------- update
  update(dt, camera) {
    if (!this.ready || this.mode === 'hidden') return;
    this.frame++;
    this.t += dt;
    this.rage = Math.max(0, this.rage - dt * 0.05);
    this.anim.extra.flinch = Math.max(0, this.anim.extra.flinch - dt * 3);
    switch (this.mode) {
      case 'stand': {
        // turn toward the target, then decide
        const tgt = this.target && this.target.alive ? this.target.position : null;
        if (tgt) { const d = _v1.copy(tgt).sub(this.pos); this.faceYaw = Math.atan2(d.x, d.z); }
        this.decideT -= dt * (1 + this.rage);
        if (this.decideT <= 0) this._decide();
        break;
      }
      case 'prep':
        if (this.t >= this.prepT) this._takeoff();
        break;
      case 'air':
        this._air(dt);
        break;
      case 'land':
        if (this.anim.done || this.t > 1.8) { this.mode = 'stand'; this.anim.play('idle', 0.3); this.decideT = R(0.2, 0.7); }
        break;
      case 'attack':
        this._attack(dt);
        break;
      case 'react':
        if (this.anim.done) { this.mode = 'stand'; this.anim.play('idle', 0.3); this.decideT = R(0.1, 0.4); }
        break;
    }
    if (this.mode !== 'air') {
      let d = this.faceYaw - this.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const rate = this.mode === 'attack' ? 7 : this.mode === 'prep' ? 9 : 3.5;
      this.yaw += d * Math.min(1, dt * rate);
    }
    this._sync();
    // look at the player when he is close, else at the target
    const pl = this.enemies.player;
    const dCam = camera.position.distanceTo(this.pos);
    let look = null;
    if (pl && pl.position.distanceTo(this.pos) < 45 * HS && this.mode !== 'attack') look = pl.position;
    else if (this.target && this.target.alive) look = this.target.position;
    this.anim.lookW = THREE.MathUtils.lerp(this.anim.lookW, look ? 1 : 0, Math.min(1, dt * 3));
    if (look) {
      this.model.root.updateMatrixWorld();
      _m.copy(this.model.root.matrixWorld).invert();
      this.anim.look = (this.anim.look || new THREE.Vector3()).copy(look).applyMatrix4(_m);
    }
    // animation (throttled when far away)
    this.animAcc += dt;
    const every = dCam < 250 ? 1 : dCam < 600 ? 2 : 4;
    if (this.frame % every === 0) { this.anim.update(this.animAcc); this.animAcc = 0; }
    this.model.updateLod(dCam / HS);
    this._updateFlying(dt);
  }
}

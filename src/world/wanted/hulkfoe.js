// ---------------------------------------------------------------------------
// Hostile Hulk (level 5). The same actor, model and animator as the friendly
// Hulk (src/hulk: Hulk -> RoamHulk) behind a "foe front": instead of picking
// criminals, `pickTarget` returns the player (a proxy). Everything physical is
// already in the actor: JumpPlanner leaps (incl. leaping punches at a flying
// target: the arc is steered to the predicted point), ground slams, claps,
// sweeps. What this file adds is the DAMAGE the blows deal to the player, the
// brain (attack token, intercept leaps, search, enrage at 50%, retreat at 0 hp),
// a car throw and the sky-drop entrance with a landing crater.
// The friendly roaming Hulk and the Leviathan front's Hulk never coexist with
// it (the force pauses the director; Leviathan busy -> this one does not spawn).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { RoamFront, RoamHulk } from '../../hulk/roam.js';
import { Hulk } from '../../hulk/hulk.js';
import { HULK_SCALE as HS } from '../../hulk/model.js';
import { hsfx } from '../../hulk/sfx.js';
import { largeHulkBusy } from '../heroes/hulkroam.js';
import { UnitBase, rnd, flat } from './heroes_base.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _e = new THREE.Vector3();
const _list = [];

// the front the actor talks to ---------------------------------------------------
class FoeFront extends RoamFront {
  constructor({ scene, world, fx, enemies, havoc, owner }) {
    super({ scene, world, fx, enemies, havoc, gate: { on: false }, foeOk: () => false, brain: owner });
    this.owner = owner;
    // havoc at nearly full strength: cars are thrown aside, people scatter
    this.havoc = havoc ? { traffic: havoc.traffic, crowd: havoc.crowd, blast: (pos, r, dmg, force) => { owner.F.sys.noBlame?.(1.5); return havoc.blast(pos, r, Math.min(dmg, 40), force); } } : null;
  }
  pickTarget(h) { return this.owner.pick(h); }
  idleGoal() { return this.owner.searchGoal(); }
  throwTarget() { return this.owner.F.player.position.clone(); }
  onLanded() { /* landing damage comes from HulkFoe._impact; no parked-car shoving */ }
}

// the actor ------------------------------------------------------------------------
class HulkFoe extends RoamHulk {
  constructor(front, owner) { super(front); this.owner = owner; }
  units(out = []) { out.length = 0; return out; }       // no criminals to pick up / launch
  hitUnit() {}
  _shake(at, radius, amount) { Hulk.prototype._shake.call(this, at, radius, amount * 0.8); }
  _planAirPunch(u) { return Hulk.prototype._planAirPunch.call(this, u); }   // the friendly roam variant disables the leaping punch

  _strikeAir() {
    const hand = this.bonePos(this.plan?.side > 0 ? 'middle1_R' : 'middle1_L', _a);
    this.owner.onAirPunch(this, hand);
  }
  _impact(at, k, roof, slam = false) {
    super._impact(at, k, roof, slam);
    this.owner.onLand(this, at, k, slam);
  }
  _attack(dt) {
    const A = this.atk, was = A.struck;
    super._attack(dt);
    if (!was && A.struck) this.owner.onStrike(this, A);
  }
  _decide() { this.owner.decide(this); }
  update(dt, camera) {
    if (this.owner.enraged && this.mode !== 'hidden') this.rage = Math.max(this.rage, 0.75);
    super.update(dt, camera);
  }
}

// the unit (lifecycle, brain, damage) -------------------------------------------------
export class HulkFoeUnit extends UnitBase {
  constructor(F) {
    super(F, 'hulk', 'Hulk', 6000, { radius: 5.6, cool: 75 });
    this.hulk = null; this.front = null; this.loading = null;
    this.canEnrage = true; this.enraged = false;
    this.ghost = { alive: true, position: new THREE.Vector3(), vel: new THREE.Vector3(), radius: 1, kind: 'ghost' };
    this.spot = null; this.retreatGoal = new THREE.Vector3();
    this.dmgBase = 1; this.searchI = 5; this.searchT = 0; this.goal = new THREE.Vector3(); this.rtT = 0; this.idleStuck = 0;
  }

  // ------------------------------------------------------------- model
  preload() {
    if (this.hulk || this.loading || performance.now() - (this.failAt || -1e9) < 30000) return this.loading;
    const F = this.F, D = F.sys.deps, inv = D.enemies.invasion;
    if (!inv?.havoc) return null;
    const front = new FoeFront({ scene: F.scene, world: F.world, fx: F.fx, enemies: D.enemies, havoc: inv.havoc, owner: this });
    const h = new HulkFoe(front, this);
    this.loading = h.load().then(() => {
      this.front = front; this.hulk = h; this.loading = null;
      h.model.root.removeFromParent(); F.group.add(h.model.root);
    }).catch((e) => { this.loading = null; this.failAt = performance.now(); console.warn('hostile hulk load failed', e); });
    return this.loading;
  }
  freeModel() {
    if (!this.hulk || this.active) return;
    this.hulk.dispose(); this.front.dispose(); this.hulk = null; this.front = null;
  }
  dispose() { if (this.hulk) { this.hulk.dispose(); this.front.dispose(); this.hulk = null; } }

  // -------------------------------------------------------- lifecycle
  begin() {
    const F = this.F;
    if (!this.hulk) { this.preload(); return false; }
    const spot = F.spot(55, 90, { front: true });
    if (!spot) return false;
    const h = this.hulk;
    h.appear(spot, Math.atan2(F.player.position.x - spot.x, F.player.position.z - spot.z));
    // sky drop: a thunderous landing crater near the player
    h.pos.y = F.world.groundHeight(spot.x, spot.z) + 120;
    _a.set(F.player.position.x - spot.x, 0, F.player.position.z - spot.z).normalize();
    h.vel.set(_a.x * 4, -34, _a.z * 4);
    h.mode = 'air'; h.t = 0; h.plan = { attack: 'E', apexY: h.pos.y, kind: 'drop', spot: { pos: spot.clone() } };
    h.slamAt = 0.05; h.punchAt = null; h.punchHitAt = null;
    h.anim.play('slamAir', 0.1); h.anim.airMix = 0;
    h._sync();
    hsfx.roar(h.chest.clone(), 1, 2.2);
    F.player.shake = Math.max(F.player.shake || 0, 0.25);
    this._register();
    this.state = 'enter'; this.t = 0; this.enraged = false; this.sub = 'drop';
    this.landed = false;
    F.say('hulk', 'enter');
    return true;
  }

  flinch(d, p) {
    this.hulk?.hurt(d * 0.3, this.F.player.position);
    this.F.fx.sparks?.(p ? p.clone() : this.pos.clone(), new THREE.Color(0.7, 1, 0.5));
  }
  onEnrage() {
    const h = this.hulk;
    if (h && (h.mode === 'stand' || h.mode === 'land')) h.roar(1);
    this.F.sys.radio?.('Hulk is enraged!', 'HILL');
    this.dmgBase = 1.3;
  }
  onDefeat() { this._unregister(); this._retreat(); this.F.tokenFree('hulk'); }
  onLeave() { this._retreat(); this.F.tokenFree('hulk'); }
  _retreat() {
    const h = this.hulk, P = this.F.player.position;
    this.rtT = 0;
    if (!h) return;
    _a.set(h.pos.x - P.x, 0, h.pos.z - P.z); if (_a.lengthSq() < 1) _a.set(1, 0, 0); _a.normalize();
    this.retreatGoal.set(h.pos.x + _a.x * 320, 0, h.pos.z + _a.z * 320);
    h.target = null;
    if (h.mode === 'attack' || h.mode === 'react' || h.mode === 'prep') { h.plan = null; h.mode = 'stand'; h.anim.play('idle', 0.2); }
    h.decideT = 0.1;
    if (h.mode === 'stand') h.roar(1);
  }
  onRelease() {
    if (this.hulk) this.hulk.vanish();
    this.F.tokenFree('hulk');
  }

  // -------------------------------------------------------------- frame
  update(dt) {
    const F = this.F, h = this.hulk;
    if (!h) { this.release(0); return; }
    this.t += dt;
    h.update(dt, F.camera);
    this.front.vfx.update(dt);
    this.pos.set(h.pos.x, h.pos.y + 2.7 * HS, h.pos.z);
    if ((this.busyChk = (this.busyChk || 0) - dt) <= 0) { this.busyChk = 1; if (largeHulkBusy({ enemies: F.enemies, living: F.sys.deps.living })) { this.release(0); return; } }
    if (this.state === 'enter') {
      if (h.mode === 'land' || h.mode === 'stand') { this.landed = true; }
      if (this.landed && this.t > 1.2 || this.t > 9) { this.state = 'fight'; this.t = 0; if (h.mode === 'stand') h.roar(1); }
      return;
    }
    if (this.state === 'down' || this.state === 'exit') {
      this.rtT += dt;
      const far = flat(h.pos, F.player.position) > 260;
      if ((far && (h.mode === 'stand' || h.mode === 'land')) || this.rtT > 14 || h.mode === 'hidden') {
        F.fx.dust?.(h.pos.clone(), 1);
        this.release(this.state === 'down' ? this.coolFor : 0);
      }
      return;
    }
    this.look(dt, 300, true, this.pos);
    this.dbgMode = h.mode;
  }
  dbg() { return { mode: this.hulk?.mode, enr: this.enraged, jumps: this.hulk?.stats.jumps, loaded: !!this.hulk }; }

  // --------------------------------------------------------------- brain
  pick() {
    const F = this.F;
    if (!F.engaged()) return null;
    if (this.sees || F.sys.sinceSeen < 2.5) return { unit: F.proxy, count: 1, center: F.player.position };
    this.ghost.position.copy(F.sys.lastKnown);
    return { unit: this.ghost, count: 1, center: this.ghost.position };
  }
  searchGoal() {
    const F = this.F;
    if (this.state === 'down' || this.state === 'exit') return this.retreatGoal;
    if (F.engaged()) return null;
    if ((this.searchT -= 0.5) <= 0) { this.searchT = 12; this.searchI += 2; this.goal.copy(F.sys.searchPoint(this.searchI) || F.sys.lastKnown); }
    return this.goal;
  }

  decide(h) {
    const F = this.F, P = F.player.position;
    if (this.state === 'down' || this.state === 'exit') {
      // retreat in long leaps until far from the city centre / the player
      const plan = h._planChase(this.retreatGoal, 'long');
      if (plan) h.jump(plan); else h.decideT = 0.5;
      return;
    }
    const pk = this.pick();
    if (!pk) {
      h.target = null;
      const g = this.searchGoal();
      if (g && flat(g, h.pos) > 35) { const plan = h._planChase(g, 'chase'); if (plan) return h.jump(plan); }
      h.decideT = rnd(1.2, 2.2);
      return;
    }
    const u = pk.unit;
    h.target = u;
    const d = _b.copy(u.position).sub(h.pos);
    const dy = d.y - 2.6 * HS, dh = Math.hypot(d.x, d.z);
    if (u === this.ghost && dh < 22) { h.decideT = rnd(0.8, 1.5); if (Math.random() < 0.25) h.roar(0.6); return; }
    const alt = F.altitude(), flying = F.flying() && alt > 8;
    const thorBusy = F.tok.owner === 'thor' && F.time < F.tok.until;
    const recent = (n) => h.history.slice(-2).includes(n);
    // 1. in reach: melee (clap, sweep, smash, car throw)
    if (dh < 8.5 * HS && Math.abs(dy) < 6 * HS) {
      if (thorBusy || !F.tokenTry('hulk', 2.2)) { h.decideT = 0.45; return; }
      const names = ['hammer', 'hook', 'smash', 'throw'];
      const w = { hammer: 1.4, hook: 1.1, smash: 0.8, throw: this._carNear(h) ? 1.2 : 0 };
      return h.attack(h._pickMove(w, recent) || names[0], u);
    }
    // 2. leap: intercept in the air / slam on the ground / plain chase
    if (!flying && F.playerDown() && dh < 120 && !thorBusy && Math.random() < 0.5 && F.tokenTry('hulk', 2.6)) { const plan = h._planSlam(pk); if (plan) return h.jump(plan); }
    if (dh < 220 && u.position.y - h.pos.y < 140 && (flying || Math.random() < 0.4)) {
      if (!recent('airPunch') || flying) { const plan = h._planAirPunch(u); if (plan) { if (flying) F.tokenTry('hulk', 2.0); return h.jump(plan); } }
    }
    if (!flying && dh > 18 && dh < 130 && Math.random() < 0.35 && !thorBusy && F.tokenTry('hulk', 2.4)) { const plan = h._planSlam(pk); if (plan) return h.jump(plan); }
    const plan = h._planChase(u.position, dh > 120 ? 'long' : 'chase');
    if (plan) return h.jump(plan);
    h.decideT = rnd(0.4, 0.8);
  }

  _carNear(h) {
    const hv = this.front.havoc;
    if (!hv?.traffic) return false;
    const hand = h.bonePos('middle1_R', _c);
    for (const v of hv.traffic.sphere(hand, 14 * HS, _list)) if (!v.destroyed) return true;
    return false;
  }

  // -------------------------------------------------- blows -> player damage
  _hit(dmg, from, knockDir, speed, secs, down = 0, stun = 0) {
    const F = this.F;
    F.hurtPlayer(dmg * this.dmgBase, from);
    if (speed > 0) F.knockPlayer(knockDir, speed, secs, down);
    if (stun) F.stunPlayer(stun);
  }
  onStrike(h, A) {
    const F = this.F, P = F.player.position, f = h.fwd(_a).clone();
    const dx = P.x - h.pos.x, dz = P.z - h.pos.z, d = Math.hypot(dx, dz), dyp = P.y - h.pos.y;
    if (F.player.dead) return;
    if (A.name === 'hook') {
      const dot = (dx * f.x + dz * f.z) / (d || 1);
      if (d < 17 && dot > -0.2 && dyp > -3 && dyp < 14) { const l = h.left(_b).clone().multiplyScalar(A.side > 0 ? 1 : -1); this._hit(24, h.pos, _c.copy(f).multiplyScalar(0.4).add(l).setY(0.2), 46, 0.5, 0, 0.5); }
    } else if (A.name === 'hammer' || A.name === 'smash') {
      const R = A.name === 'hammer' ? 17 : 11, base = A.name === 'hammer' ? 28 : 20;
      _e.copy(h.pos).addScaledVector(f, 2.4 * HS);
      const dd = Math.hypot(P.x - _e.x, P.z - _e.z);
      if (dd < R && dyp < 12) { const k = 1 - 0.5 * dd / R; this._hit(base * k, _e, _c.set(P.x - _e.x, 0.55, P.z - _e.z), 40 * k + 8, 0.55, 8, 0.6); }
      F.B.ring(_c.copy(_e).setY(_e.y + 0.3), R, 0xffd890, 0.6);
    } else if (A.name === 'throw') this._throwCar(h);
  }
  _throwCar(h) {
    const F = this.F, hv = this.front.havoc;
    const hand = h.bonePos('middle1_R', _c);
    let best = null, bd = 1e9;
    if (hv?.traffic) for (const v of hv.traffic.sphere(hand, 14 * HS, _list)) { if (v.destroyed) continue; const dd = hv.traffic.center(v, _e).distanceTo(hand); if (dd < bd) { bd = dd; best = v; } }
    if (!best) { _e.copy(hand).addScaledVector(h.fwd(_a), 3); F.B.ring(_e, 8, 0xffd890, 0.5); return; }
    F.sys.noBlame?.(2);
    const cen = hv.traffic.center(best, _e).clone();
    const dir = _a.copy(F.player.position).sub(cen); const dist = dir.length(); dir.normalize();
    hv.traffic.damage(best, 70, cen, _b.copy(dir).multiplyScalar(best.mass * Math.min(48, 14 + dist * 0.6)).setY(best.mass * (8 + dist * 0.12)), 'blast');
    hsfx.punch(cen.clone(), 1);
    F.fx.sparks?.(cen.clone(), new THREE.Color(1, 0.8, 0.4));
    this.cars = (this.cars || 0) + 1;
  }
  onAirPunch(h, hand) {
    const F = this.F, P = F.player;
    if (P.dead || hand.distanceTo(_e.copy(P.position).setY(P.position.y + 0.5)) > 12) return;
    _a.copy(h.vel).setY(0).normalize();
    this._hit(32, hand, _a, 52, 0.95, -34, 0.9);        // knocked out of the sky: strong downward impulse + control loss
    F.fx.flash?.(hand.clone(), 0xffd890, 3, 0.2); F.B.ring(hand, 9, 0xffd890, 0.4);
    hsfx.punch(hand.clone(), 1);
    this.airHits = (this.airHits || 0) + 1;
  }
  onLand(h, at, k, slam) {
    const F = this.F, P = F.player;
    this.landings = (this.landings || 0) + 1;
    if (P.dead || (this.state === 'down' || this.state === 'exit')) return;
    const R = slam ? 19 : 13;
    const d = Math.hypot(P.position.x - at.x, P.position.z - at.z), dyp = P.position.y - at.y;
    if (k < 0.4 || d > R || dyp > 14) return;
    const kk = 1 - 0.55 * d / R;
    this._hit((slam ? 34 : 16) * kk * Math.min(1.2, 0.5 + k), at, _a.set(P.position.x - at.x, 0.6, P.position.z - at.z), 30 * kk + 6, 0.5, 6, slam ? 0.7 : 0.3);
    F.B.ring(_b.copy(at).setY(at.y + 0.3), R, 0xffd890, 0.7);
  }
}

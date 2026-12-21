// ---------------------------------------------------------------------------
// Black Widow and Hawkeye as hostile operatives (level 4). They wear the Ally /
// hero model of story/ch3 but think with their own brains:
//   Widow   stalks through cover and flanks while Iron Man is busy, roll-dodges
//           when he aims at her, dual-pistol bursts at mid range, closes in for
//           wrist-shock combos (stun), and when he flies she grapples onto a roof
//           and pins him from there (she cannot fly).
//   Hawkeye picks a rooftop with line of sight, leads his shots (standard,
//           explosive, EMP, net arrows), relocates after 2-3 shots or when
//           the player closes in.
// Coordination through the force's blackboard: Hawk waits for Widow to engage
// (player distracted), Widow pushes in when an explosive arrow lands, and the
// two never fire inside the same 0.6 s window.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { Ally } from '../../story/ch3/ally.js';
import { nextHop, pickRoof, clearLine, groundOk } from '../heroes/spots.js';
import { audio } from '../../audio.js';
import { UnitBase, rnd, flat, leadPoint, roofSpots } from './heroes_base.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _e = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// ============================================================== shared base
export class Op extends UnitBase {
  constructor(F, id, label, hp, spec) {
    super(F, id, label, hp, { radius: 1.15, cool: 40 });
    this.spec = spec; this.ally = null;
    this.hop = null; this.hopT = 0; this.trail = []; this.stuck = { t: 0, x: 0, z: 0 };
    this.gr = null; this.roof = null; this.searchI = id === 'widow' ? 0 : 1; this.searchT = 0;
    this.sub = ''; this.canEnrage = false; this.armor = 1;
  }
  model() {
    if (!this.ally) { this.ally = new Ally(this.F.host, this.id, new THREE.Vector3(0, -500, 0)); this.ally.hero.root.visible = false; this.ally.mode = 'script'; }
    return this.ally;
  }
  dbg() { return { sees: this.sees, shot: +(this.cd?.shot ?? 0).toFixed(1), n: this.shotsHere, roof: !!this.roof, perched: this.ally?.perched }; }
  dispose() { if (this.ally) { this.ally.dispose(); this.ally.hero.root.removeFromParent(); this.ally = null; } }

  _wake(pos) {
    const a = this.model(), h = a.hero;
    a.position.copy(pos); a.air = false; a.vy = 0; a.vx = a.vz = 0; a.perched = false; a.atk = null; a.target = null;
    h.pose = null; h.state = 'ready'; h.speed = 0; h.hurtT = 0; h.act = 0; h.airborne = false; h.root.visible = true; h.root.rotation.x = 0;
    h.heading = Math.atan2(-(this.F.player.position.x - pos.x), -(this.F.player.position.z - pos.z));
    this.hop = null; this.gr = null; this.roof = null; this.trail.length = 0;
    this.F.group.add(h.root);
  }

  flinch(d, p) {
    const a = this.ally; if (!a) return;
    a.hero.hurtT = 0.25;
    this.F.fx.sparks?.(p ? p.clone() : this.pos.clone(), new THREE.Color(1, 0.7, 0.4));
  }

  // graceful teleport-out (knocked out / dismissed): flash, bolt of light, gone
  extract() {
    const F = this.F, a = this.ally, p = a.position;
    F.B.zap(_a.set(p.x, p.y + 70, p.z), _b.set(p.x, p.y + 1, p.z), 0x9fd8ff, 0.35, 1);
    F.fx.flash?.(_c.set(p.x, p.y + 1.2, p.z), 0x9fd8ff, 3, 0.3);
    F.fx.sparks?.(_c.clone(), new THREE.Color(0.6, 0.85, 1));
    a.hero.root.visible = false; a.perched = false;
  }
  onDefeat() { const a = this.ally; a.hero.pose = 'down'; a.hero.speed = 0; a.atk = null; a.perched = false; this._unregister(); }
  onLeave() { /* walk off, then extract */ }
  onRelease() { if (this.ally) { this.ally.hero.root.visible = false; this.ally.hero.root.removeFromParent(); } }

  // street walk with corner routing (same hop logic as the friendly routines)
  walk(dt, goal, speed, stop = 1.5) {
    const a = this.ally, p = a.position;
    if (flat(p, goal) < stop) { a._stop(dt); return true; }
    if (!this.hop || flat(p, this.hop) < 3 || (this.hopT -= dt) <= 0) {
      this.trail.push(p.clone()); if (this.trail.length > 6) this.trail.shift();
      this.hop = nextHop(this.F.world, p, goal, this.trail); this.hopT = 5;
      if (!this.hop) { this.hop = goal; this.hopT = 3; }
    }
    a._moveTo(this.hop.x, this.hop.z, speed, dt, 1.2);
    const s = this.stuck;
    if ((s.t += dt) > 2.2) {
      if (Math.hypot(p.x - s.x, p.z - s.z) < 1.0) { this.hop = null; this._unwedge(); }
      s.x = p.x; s.z = p.z; s.t = 0;
    }
    return false;
  }
  _unwedge() {
    const a = this.ally, W = this.F.world, p = a.position;
    if (a.air || a.perched) return;
    for (let i = 0; i < 16; i++) {
      const an = rnd(0, 6.283), r = 2.5 + i * 0.5, x = p.x + Math.cos(an) * r, z = p.z + Math.sin(an) * r;
      if (groundOk(W, x, z) && Math.abs(W.groundHeight(x, z) - p.y) < 1.5) { p.set(x, W.groundHeight(x, z), z); return; }
    }
  }

  // wire-grapple to `to` (a roof or a street spot): short arc, then lands
  grapple(to, dur = 0.75, perch = false) {
    const a = this.ally, F = this.F;
    this.gr = { from: a.position.clone(), to: to.clone(), t: 0, dur, perch };
    a.perched = false; a.atk = null; a.hero.state = 'ready'; a.hero.speed = 0;
    F.B.zap(_a.set(a.position.x, a.position.y + 1.4, a.position.z), _b.set(to.x, to.y + 0.5, to.z), 0xdfe8ff, 0.45, 0.4);
  }
  _grappling(dt) {
    const g = this.gr; if (!g) return false;
    const a = this.ally, h = a.hero;
    g.t += dt;
    const k = Math.min(1, g.t / g.dur), e = k * k * (3 - 2 * k);
    a.position.lerpVectors(g.from, g.to, e);
    a.position.y += Math.sin(Math.PI * k) * Math.min(7, g.from.distanceTo(g.to) * 0.12);
    h.state = 'dodge'; h.act = k; h.speed = 0;
    if (k >= 1) { this.gr = null; a.position.copy(g.to); h.state = 'ready'; a.perched = !!g.perch; return false; }
    return true;
  }

  // search behaviour for 'lost' / 'search' / 'wide': head for the core's search waypoints
  searchMove(dt, speed) {
    const F = this.F, a = this.ally;
    a.perched = false;
    if ((this.searchT -= dt) <= 0) { this.searchT = rnd(7, 11); this.searchI += 2; this.goal = F.sys.searchPoint(this.searchI)?.clone() || F.sys.lastKnown.clone(); this.goal.y = F.world.groundHeight(this.goal.x, this.goal.z); this.hop = null; }
    this.sub = 'search';
    if (this.goal) this.walk(dt, this.goal, speed, 4); else a._stop(dt);
    a.hero.lookTarget = null;
  }

  // aim point on the player with lead
  aimAt(from, speed, out) {
    const P = this.F.player;
    _e.copy(P.position); _e.y += 0.4;
    return leadPoint(from, _e, P.velocity, speed, out);
  }
}

// ================================================================== WIDOW
export class Widow extends Op {
  constructor(F) {
    super(F, 'widow', 'Black Widow', 620, { speed: 8.6 });
    this.cd = { shot: 2, roll: 3, melee: 0, call: 5 }; this.burst = 0; this.burstT = 0; this.combo = null;
    this.rollT = 0; this.rollDir = 1; this.meleeUntil = 0; this.goal = null; this.wp = null; this.wpT = 0; this.shots = 0;
    this.landed = false;
  }

  begin() {
    const F = this.F;
    const spot = F.spot(48, 90, { front: false });
    if (!spot) return false;
    this._wake(spot);
    const a = this.ally, h = a.hero;
    // drops in from a SHIELD helicopter (no model needed: a cable and a fall) and rolls out of it
    a.position.y = spot.y + 34; a.air = true; a.vy = -4; a.vx = a.vz = 0;
    h.state = 'brace'; h.airborne = true;
    F.B.zap(_a.set(spot.x, spot.y + 46, spot.z), _b.set(spot.x, spot.y + 34, spot.z), 0xdfe8ff, 0.6, 0.3);
    this._register();
    this.state = 'enter'; this.t = 0; this.landed = false; this.rollT = 0;
    this.cd.shot = 1.8; this.cd.melee = 2; this.cd.roll = 3; this.sub = 'drop';
    F.say('widow', 'enter');
    return true;
  }

  update(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position;
    this.t += dt;
    for (const k in this.cd) this.cd[k] -= dt;
    a.hero.update(dt);
    this.pos.set(a.position.x, a.position.y + 1.05, a.position.z);
    if (this.state === 'enter') {
      if (a.air) { a._ground(dt); h.state = 'brace'; if (!a.air) { this.landed = true; this.rollT = 0.01; h.airborne = false; F.fx.dust?.(a.position.clone(), 0.4); } return; }
      // landing roll toward the player
      this.rollT += dt; h.state = 'dodge'; h.act = Math.min(1, this.rollT / 0.7);
      _a.set(P.x - a.position.x, 0, P.z - a.position.z).normalize();
      this._step(_a.x * 9 * dt, _a.z * 9 * dt);
      a._ground(dt);
      if (this.rollT > 0.7) { this.state = 'fight'; this.t = 0; h.state = 'ready'; h.act = 0; }
      return;
    }
    if (this.state === 'down') {
      a._ground(dt); h.pose = 'down';
      if (this.t > 1.4) { this.extract(); this.release(this.coolFor); }
      return;
    }
    if (this.state === 'exit') {
      a.perched = false;
      _a.set(a.position.x - P.x, 0, a.position.z - P.z).normalize();
      a._moveTo(a.position.x + _a.x * 20, a.position.z + _a.z * 20, this.spec.speed, dt, 1); h.state = 'idle';
      if (this.t > 3 || F.proxyFar(a.position, 260)) { this.extract(); this.release(0); }
      return;
    }
    this.fight(dt);
  }

  _step(dx, dz) {
    const a = this.ally, W = this.F.world, p = a.position;
    if (!W.pointInSolid(_c.set(p.x + dx, p.y + 0.6, p.z + dz)) && !W.pointInSolid(_c.set(p.x + dx, p.y + 1.6, p.z + dz))) { p.x += dx; p.z += dz; return true; }
    return false;
  }

  fight(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position, now = F.time;
    if (this._grappling(dt)) { return; }
    // ---- roll-dodge in progress
    if (this.rollT > 0) {
      this.rollT -= dt; h.state = 'dodge'; h.act = 1 - Math.max(0, this.rollT) / 0.6; this.armor = 0.35;
      _a.set(P.x - a.position.x, 0, P.z - a.position.z).normalize();
      this._step(-_a.z * this.rollDir * 12 * dt, _a.x * this.rollDir * 12 * dt);
      a._ground(dt);
      if (this.rollT <= 0) { this.armor = 1; h.state = 'ready'; h.act = 0; }
      return;
    }
    this.armor = 1;
    const eyes = _b.set(a.position.x, a.position.y + 1.6, a.position.z);
    const sees = this.look(dt, 120, true, eyes);
    if (this.burst > 0) this._burst(dt);
    const eng = F.engaged();
    if (!eng) { this.searchMove(dt, this.spec.speed * 0.9); h.state = h.speed > 0.5 ? 'idle' : 'ready'; a._ground(dt); return; }
    if (sees) { F.bb.widowEng = now; }
    const d = flat(a.position, P), dy = P.y - a.position.y, alt = F.altitude();
    const flying = F.flying() && alt > 10;
    h.lookTarget = sees ? _a.copy(P) : null;

    // ---- the player flies: she cannot, so she grapples to a roof and pins him from there
    if (flying) {
      if (!a.perched) {
        if (!this.roof && this.cd.call <= 0) this._pickRoof();
        if (this.roof) {
          if (flat(a.position, this.roof) < 34) { this.grapple(this.roof, 0.8, true); return; }
          this.sub = 'to-roof'; this.walk(dt, this.roof, this.spec.speed * 1.25, 20); h.state = 'idle'; a._ground(dt); return;
        }
      } else { this._perchFire(dt, sees, d, alt); return; }
    } else if (a.perched) {
      // he came down: jump off the roof and take the fight to the street
      a.perched = false; this.roof = null;
      const g = pickLanding(F, P, 14, 26) || P.clone();
      this.grapple(g, 0.7, false); return;
    }

    // ---- ground fight
    const rush = now - F.bb.boomT < 3 && F.bb.boomT > 0;                  // Hawk's explosive just landed: push
    const wantMelee = rush || now < this.meleeUntil || (F.playerBusy() && d < 34);
    const seen = F.facing(a.position) > 0.55 && d < 70;                    // he is looking at her
    // roll when he aims at her
    if (sees && this.cd.roll <= 0 && d < 80 && F.facing(a.position) > 0.965) {
      this.cd.roll = rnd(4.5, 6.5); this.rollT = 0.6; this.rollDir = Math.random() < 0.5 ? 1 : -1; this.sub = 'roll'; return;
    }
    if (now < (this.retreatUntil || 0) && !this.combo) {   // after a combo: back off and shoot
      this.sub = 'retreat'; a._face(P, dt, 9);
      _a.set(a.position.x - P.x, 0, a.position.z - P.z).normalize();
      if (d < 16) this._step(_a.x * this.spec.speed * dt, _a.z * this.spec.speed * dt);
      h.state = 'aim2'; h.speed = 3; a._ground(dt);
      if (this.cd.shot <= 0) this._shoot(sees);
      return;
    }
    if (d < 3.6 && Math.abs(dy) < 3.2) { this._melee(dt); return; }
    if (this.combo) { this._melee(dt); return; }
    if (wantMelee && d < 45) {
      this.sub = 'rush';
      if (this.meleeUntil < now) { this.meleeUntil = now + 6; }
      this.walk(dt, P, this.spec.speed * 1.3, 2.4); h.state = 'aim2'; h.speed = Math.max(h.speed, 3);
      a._face(P, dt, 10);
      if (sees && this.cd.shot <= 0 && d > 8) this._shoot(sees);
      a._ground(dt); return;
    }
    if (d > 44 || !sees) {
      // approach: flank through cover while he is looking elsewhere
      this.sub = seen ? 'cover' : 'flank';
      this._flank(dt, seen, d);
      if (sees && d < 70 && this.cd.shot <= 0 && F.playerBusy()) this._shoot(sees);
      a._ground(dt); return;
    }
    // mid range: strafe and fire bursts
    this.sub = 'strafe';
    a._face(P, dt, 9);
    const want = 22, side = Math.sin(now * 0.45 + 1.7) > 0 ? 1 : -1;
    _a.set(P.x - a.position.x, 0, P.z - a.position.z).normalize();
    const rad = d > want + 6 ? 0.7 : d < want - 8 ? -0.7 : 0;
    this._step((_a.x * rad - _a.z * side * 0.8) * this.spec.speed * dt, (_a.z * rad + _a.x * side * 0.8) * this.spec.speed * dt);
    h.state = 'aim2'; h.speed = 3;
    a._ground(dt);
    if (this.cd.shot <= 0) this._shoot(sees);
  }

  _flank(dt, seen, d) {
    const F = this.F, a = this.ally, P = F.player.position;
    if (!this.wp || this.wpT <= 0 || flat(a.position, this.wp) < 4) {
      let best = null, bs = -1e9;
      for (let i = 0; i < 6; i++) {
        const c = F.spot(10, 38, { tries: 3 });
        if (!c) continue;
        const f = F.facing(c);
        let s = -flat(c, a.position) * 0.35 + (f < 0.3 ? 40 : -20 * f) + (clearLine(F.world, c, P) ? 12 : 0) - Math.abs(flat(c, P) - 24) * 0.6;
        if (s > bs) { bs = s; best = c; }
      }
      this.wp = best || P.clone(); this.wpT = 5; this.hop = null;
    }
    this.wpT -= dt;
    const speed = this.spec.speed * (F.playerBusy() ? 1.25 : 1);
    this.walk(dt, this.wp, speed, 3);
    a.hero.state = a.hero.speed > 0.5 ? 'idle' : 'ready';
    if (!seen) a._face(P, dt, 4);
    void d;
  }

  _shoot() {
    const F = this.F;
    if (!F.fireOk('widow', 'hawk')) { this.cd.shot = 0.25; return; }
    this.burst = 3; this.burstT = 0; this.cd.shot = rnd(1.6, 2.4);
    F.bb.widowEng = F.time;
  }
  _burst(dt) {
    const F = this.F, a = this.ally, h = a.hero;
    if ((this.burstT -= dt) > 0) return;
    this.burstT = 0.13; this.burst--;
    const from = h.weaponPoint(_c, this.shots++);
    const tgt = this.aimAt(from, 150, _e);
    const dir = _a.copy(tgt).sub(from);
    const dist = dir.length();
    h.aimPitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    const spread = 0.025 + dist * 0.0006 + Math.min(0.05, F.player.velocity.length() * 0.0003);
    dir.x += rnd(-1, 1) * dist * spread; dir.y += rnd(-1, 1) * dist * spread * 0.7; dir.z += rnd(-1, 1) * dist * spread;
    F.B.bolt(from, dir, 150, 5.5, 'ally', 0xff9a50);
    F.fx.flash?.(from, 0xff9a50, 1.2, 0.05);
    audio.ui?.(1500 + Math.random() * 300, 0.04);
  }

  // wrist-shock combo: three quick strikes, each jolts and slows him
  _melee(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position;
    this.sub = 'melee';
    a._face(P, dt, 14);
    if (!this.combo) { if (this.cd.melee > 0) { a._stop(dt); a._ground(dt); h.state = 'ready'; return; } this.combo = { n: 0, t: 0, fired: false }; }
    const c = this.combo;
    c.t += dt; h.state = 'shock'; h.act = Math.min(1, c.t / 0.45); h.speed = 0;
    if (!c.fired && c.t > 0.2) {
      c.fired = true;
      const d = flat(a.position, P);
      F.B.zap(h.weaponPoint(_c), _e.set(P.x, P.y + 0.3, P.z), 0x7fc8ff, 0.14, 0.6);
      if (d < 5.2 && Math.abs(P.y - a.position.y) < 4.5) {
        F.hurtPlayer(9, _a.copy(a.position)); F.stunPlayer(0.55);
        _a.set(P.x - a.position.x, 0.15, P.z - a.position.z);
        F.knockPlayer(_a, 9, 0.2);
      }
    }
    if (c.t > 0.45) { c.n++; c.t = 0; c.fired = false; if (c.n >= 3) { this.combo = null; this.cd.melee = rnd(2.2, 3.4); this.meleeUntil = F.time + 1.2; this.retreatUntil = F.time + rnd(3, 5); this.rollT = 0.6; this.rollDir = Math.random() < 0.5 ? 1 : -1; this.cd.roll = 4; } }
    a._ground(dt);
  }

  _pickRoof() {
    const F = this.F, P = F.player.position;
    this.cd.call = 8;
    let best = null, bs = -1e9;
    const cand = [];
    for (let i = 0; i < 3; i++) { const r = pickRoof(F.world, P, 12, 55, 30); if (r) cand.push(r); }
    for (const r of roofSpots(F.world, P, 10, 60, 140)) cand.push(r);
    for (const r of cand) {
      const s = -flat(r, this.ally.position) * 0.05 - Math.abs(r.y - P.y) * 0.3 - flat(r, P) * 0.2;
      if (s > bs) { bs = s; best = r; }
    }
    this.roof = best;
    if (!best) this.cd.call = 3;
    if (best) F.sys.radio?.('Widow: He\'s airborne. Pinning him from the roofs.', 'WIDOW');
  }

  _perchFire(dt, sees, d, alt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position;
    a.perched = true; a._stop(dt); a._ground(dt);
    this.sub = 'perch';
    a._face(P, dt, 10);
    h.state = 'aim2'; h.speed = 0;
    F.bb.callT = F.time;
    if (sees && d < 130 && this.cd.shot <= 0) {
      if (F.fireOk('widow', 'hawk')) { this.burst = 4; this.burstT = 0; this.cd.shot = rnd(1.7, 2.5); } else this.cd.shot = 0.25;
    }
    // he flew off: find a new roof
    if (d > 85 && this.cd.call <= 0) { a.perched = false; this.roof = null; this._pickRoof(); if (this.roof) this.grapple(this.roof, 0.9, true); }
    void alt;
  }
}

// street spot at distance r0..r1 from c, walkable
function pickLanding(F, c, r0, r1) {
  for (let i = 0; i < 10; i++) {
    const an = rnd(0, 6.283), r = rnd(r0, r1), x = c.x + Math.cos(an) * r, z = c.z + Math.sin(an) * r;
    if (groundOk(F.world, x, z)) return new THREE.Vector3(x, F.world.groundHeight(x, z), z);
  }
  return null;
}

// ================================================================= HAWKEYE
const ARROWS = {
  std: { color: 0xc79bff, dmg: 14, size: 1.1 },
  boom: { color: 0xff7a30, dmg: 9, size: 1.7 },
  emp: { color: 0x56d8ff, dmg: 7, size: 1.3 },
  net: { color: 0xdddddd, dmg: 5, size: 1.4 },
};

export class Hawk extends Op {
  constructor(F) {
    super(F, 'hawk', 'Hawkeye', 520, { speed: 6.8 });
    this.cd = { shot: 2.5, move: 0, grap: 0 }; this.draw = null; this.seq = 0; this.shotsHere = 0; this.goal = null;
    this.arrows = []; this.arrowGroup = null; this.plan = 'perch'; this.noRoof = 0;
  }
  _arrow() {
    if (!this.arrowGroup) {
      this.arrowGroup = new THREE.Group(); this.F.group.add(this.arrowGroup);
      const geo = new THREE.CylinderGeometry(0.045, 0.045, 1.5, 5).rotateX(Math.PI / 2);
      const tip = new THREE.SphereGeometry(0.16, 6, 5);
      for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xc79bff, toneMapped: false, fog: false }));
        const t = new THREE.Mesh(tip, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false })); t.position.z = -0.75; m.add(t);
        m.visible = false; this.arrowGroup.add(m);
        this.arrows.push({ m, on: false, v: new THREE.Vector3(), type: 'std', life: 0 });
      }
    }
    return this.arrows.find((x) => !x.on) || null;
  }
  dispose() { this.arrowGroup?.removeFromParent(); this.arrowGroup = null; this.arrows.length = 0; super.dispose(); }

  begin() {
    const F = this.F;
    let roof = this._findPerch(F.player.position, 40, 95, true) || this._findPerch(F.player.position, 25, 130, true);
    this.onGround = false;
    if (!roof) { roof = F.spot(45, 90, { hidden: false }); this.onGround = true; }   // tall downtown: no usable roof, start on the street and climb later
    if (!roof) return false;
    this._wake(roof);
    const a = this.ally, h = a.hero;
    // arrow-zip arrival: a grapple line from above the skyline snaps taut on the roof
    F.B.zap(_a.set(roof.x - 18, roof.y + 60, roof.z - 18), _b.set(roof.x, roof.y + 1, roof.z), 0xc79bff, 0.7, 0.5);
    F.fx.flash?.(_c.set(roof.x, roof.y + 1.2, roof.z), 0xc79bff, 3, 0.25);
    a.perched = !this.onGround; h.state = this.onGround ? 'ready' : 'snipe'; h.act = 0.7;
    this._register();
    this.state = 'enter'; this.t = 0; this.cd.shot = 2.2; this.cd.move = 6; this.cd.grap = this.onGround ? 3 : 0; this.shotsHere = 0; this.sub = this.onGround ? 'street' : 'perch'; this.roof = this.onGround ? null : roof;
    F.say('hawk', 'enter');
    return true;
  }

  // a flat roof (>= 16 m up) with a clear line to the player, not too close to him
  _findPerch(c, minD, maxD, loose = false) {
    const F = this.F, W = F.world;
    let best = null, bs = -1e9;
    const cand = [];
    for (let i = 0; i < 4; i++) { const r = pickRoof(W, c, minD, maxD, 24); if (r) cand.push(r); }
    const extra = roofSpots(W, c, minD, maxD, 170);
    for (let i = 0; i < Math.min(8, extra.length); i++) cand.push(extra[(Math.random() * extra.length) | 0]);
    for (const r of cand) {
      if (r.y < 16 && !loose) continue;
      if (r.y < 14) continue;
      // line of fire roof -> player
      _a.set(r.x, r.y + 1.7, r.z); _b.set(c.x, c.y + 0.8, c.z).sub(_a);
      const dist = _b.length(); _b.divideScalar(dist);
      if (W.raycast(_a, _b, dist - 2, 2) !== null) continue;
      if (this.roof && flat(r, this.roof) < 25) continue;
      const s = r.y * 0.4 - Math.abs(dist - 62) * 0.5 + rnd(0, 6);
      if (s > bs) { bs = s; best = r; }
    }
    return best;
  }

  update(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position;
    this.t += dt;
    for (const k in this.cd) this.cd[k] -= dt;
    a.hero.update(dt);
    this.pos.set(a.position.x, a.position.y + 1.05, a.position.z);
    this._arrowsTick(dt);
    if (this.state === 'enter') { a._ground(dt); h.state = this.onGround ? 'ready' : 'snipe'; if (this.t > 1.5) { this.state = 'fight'; this.t = 0; } return; }
    if (this.state === 'down') {
      this.gr = null; a._ground(dt); h.pose = 'down';
      if (this.t > 1.2) { this.extract(); this.release(this.coolFor); }
      return;
    }
    if (this.state === 'exit') {
      if (this.t > 0.8) { this.extract(); this.release(0); }
      return;
    }
    this.fight(dt);
    void P;
  }

  fight(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position, now = F.time;
    if (this._grappling(dt)) return;
    const eyes = _b.set(a.position.x, a.position.y + 1.7, a.position.z);
    const sees = this.look(dt, 190, true, eyes);
    const eng = F.engaged();
    const d = flat(a.position, P);
    if (!eng) {
      // lost / search: stay up, scan; if the trail goes cold climb to a roof nearer the last known position
      this.sub = 'scan'; h.state = 'snipe'; h.act = 0.7; a._ground(dt);
      h.lookTarget = null;
      if (this.cd.move <= 0) { this.cd.move = rnd(10, 14); const r = this._findPerch(F.sys.lastKnown, 20, 70, true); if (r) { this.roof = r; this.grapple(r, 1.0, true); } }
      return;
    }
    h.lookTarget = _a.copy(P);
    // the player closes in (or a perch with no more line of fire): relocate
    this.blockT = sees ? 0 : (this.blockT || 0) + dt;
    const blocked = this.blockT > 3.5;
    if ((this.onGround || d < 18 || this.shotsHere >= (this._lim ??= 3) || blocked) && this.cd.grap <= 0 && !this.draw) {
      const r = this._findPerch(P, 34, 100) || (this.onGround ? this._findPerch(P, 25, 120, true) : null);
      if (r) { this.onGround = false; this.roof = r; this.grapple(r, 0.85, true); this.cd.grap = 4; this.blockT = 0; this.shotsHere = 0; this._lim = 2 + (Math.random() < 0.5 ? 1 : 0); this.sub = 'relocate'; a.perched = false; return; }
      this.cd.grap = this.onGround ? 7 : 2.5;
    }
    if (this.onGround && !this.draw) {   // street fallback: hold 30-65 m, shoot from cover distance
      a.perched = false; this.sub = 'street';
      if (d < 28) { _a.set(a.position.x - P.x, 0, a.position.z - P.z).normalize(); this.walk(dt, _c.set(a.position.x + _a.x * 20, 0, a.position.z + _a.z * 20), this.spec.speed, 2); }
      else if (d > 70) this.walk(dt, P, this.spec.speed, 60);
      else a._stop(dt);
      a._ground(dt);
    } else { a.perched = !this.onGround; a._stop(dt); a._ground(dt); if (!this.onGround) this.sub = 'perch'; }
    a._face(P, dt, 8);
    // wait for Widow to engage (player distracted) unless she is out of the fight
    const widow = F.U.widow, wOn = widow.active && widow.state !== 'down' && widow.state !== 'exit';
    const ok = !wOn || now - F.bb.widowEng < 5 || now - F.bb.callT < 6 || this.t > 20;
    if (this.draw) { this._drawing(dt); return; }
    h.state = this.onGround ? 'ready' : 'snipe'; h.act = 0.7;
    if (sees && ok && this.cd.shot <= 0 && d < 190) {
      if (F.fireOk('hawk', 'widow')) {
        const kinds = F.flying() ? ['std', 'emp', 'std', 'boom', 'emp'] : ['std', 'boom', 'net', 'std', 'boom'];
        this.draw = { t: 0, type: kinds[this.seq++ % kinds.length] };
      } else this.cd.shot = 0.25;
    }
  }

  _drawing(dt) {
    const F = this.F, a = this.ally, h = a.hero, dr = this.draw;
    dr.t += dt; h.state = 'draw'; h.act = Math.min(1, dr.t / 0.8);
    const from0 = h.weaponPoint(_c);
    _a.copy(F.player.position).sub(from0);
    h.aimPitch = Math.atan2(_a.y, Math.hypot(_a.x, _a.z));
    if (dr.t >= 0.8) {
      const T = ARROWS[dr.type], speed = 125;
      const ar = this._arrow();
      if (ar) {
        const from = h.weaponPoint(_c).clone();
        const tgt = this.aimAt(from, speed, _e);
        const dir = _a.copy(tgt).sub(from).normalize();
        ar.on = true; ar.type = dr.type; ar.life = 3.5;
        ar.m.position.copy(from); ar.v.copy(dir).multiplyScalar(speed);
        ar.m.material.color.set(T.color); ar.m.scale.setScalar(T.size);
        ar.m.lookAt(_b.copy(from).add(dir)); ar.m.visible = true;
        F.fx.flash?.(from, T.color, 1.4, 0.06);
        audio.ui?.(dr.type === 'boom' ? 380 : 700, 0.05);
      }
      this.draw = null; this.cd.shot = rnd(1.8, 2.8); this.shotsHere++; h.state = 'snipe';
    }
  }

  _arrowsTick(dt) {
    const F = this.F, W = F.world, P = F.player;
    for (const ar of this.arrows) {
      if (!ar.on) continue;
      ar.life -= dt;
      const steps = Math.max(1, Math.ceil(ar.v.length() * dt / 3));
      let end = ar.life <= 0, hit = false;
      for (let s = 0; s < steps && !end; s++) {
        ar.m.position.addScaledVector(ar.v, dt / steps);
        const p = ar.m.position;
        if (!P.dead && p.distanceToSquared(_e.copy(P.position).setY(P.position.y + 0.3)) < 2.4 * 2.4) { hit = true; end = true; break; }
        if (p.y < W.groundHeight(p.x, p.z) || W.pointInSolid(p)) { end = true; break; }
      }
      if (end) { this._arrowLand(ar, hit); ar.on = false; ar.m.visible = false; }
    }
  }
  _arrowLand(ar, hit) {
    const F = this.F, P = F.player, T = ARROWS[ar.type], at = ar.m.position.clone();
    F.fx.sparks?.(at.clone(), new THREE.Color(T.color));
    if (ar.type === 'boom') {
      F.sys.noBlame?.(1.5);
      F.sys.noBlame?.(0.5); F.fx.explosion?.(at.clone(), 0.9, false);
      audio.explosion?.(false, at);
      F.bb.boomT = F.time; F.bb.boomPos.copy(at);
      const d = at.distanceTo(P.position);
      if (d < 8.5 && !P.dead) {
        F.hurtPlayer(T.dmg + 16 * (1 - d / 8.5), at);
        _a.copy(P.position).sub(at).setY(0.6);
        F.knockPlayer(_a, 22 * (1 - d / 8.5) + 6, 0.35);
      }
      F.B.ring(at, 8, 0xff9a50, 0.5);
      return;
    }
    if (!hit) return;
    F.hurtPlayer(T.dmg, at);
    if (ar.type === 'emp') {
      F.jamHud(3.2); F.slowPlayer(1.6, 2.2);
      F.B.zap(_a.copy(at).setY(at.y + 2), at, 0x56d8ff, 0.3, 1.5);
      F.sys.alert?.('EMP — systems disrupted', 'warn');
    } else if (ar.type === 'net') {
      if (P.grounded) F.rootPlayer(1.7); else F.slowPlayer(3.2, 1.3);
      F.sys.alert?.('Net — breaking free', 'warn');
    }
  }
}
void UP;

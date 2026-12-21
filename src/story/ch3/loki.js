import * as THREE from 'three';
import { makeHero } from './heroes.js';

// ---------------------------------------------------------------------------
// Loki: four-phase boss with his own behaviour.
//   P1 RANGE      scepter bolts at the player, short blinks, one decoy
//   P2 CLOSE      blinks next to the player, scepter strikes, side-steps
//                 incoming fire and counter-strikes
//   P3 ILLUSIONS  four duplicates; only the real one casts a shadow, takes
//                 damage and fires full bolts; duplicates vanish when hit and
//                 are re-summoned
//   P4 YIELD      he drops; the mission runs the finish with the other heroes
// All bodies are real Hero rigs; duplicates are shimmering green clones.
// ---------------------------------------------------------------------------
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();
const R = (a, b) => a + Math.random() * (b - a);
const GREEN = 0x58e0a0;

export const LOKI_HP = [420, 520, 520];   // pools for P1..P3

export class Loki {
  constructor(mission, pos) {
    this.m = mission;
    this.world = mission.world;
    this.hero = makeHero('loki');
    mission.actor(this.hero, 'loki');
    this.position = this.hero.position;
    this.position.copy(pos);
    this.phase = 1;
    this.hp = LOKI_HP[0];
    this.alive = true;
    this.state = 'taunt';
    this.t = 0;
    this.cd = { bolt: 2.5, blink: 6, melee: 1, step: 3, summon: 3 };
    this.clones = [];
    this.vy = 0;
    this.air = false;
    this.stunT = 0;
    this.yielded = false;
    this.active = false;   // scripted idle until the mission lets him fight
    this.blinkFx = 0;
    // boss entry the weapons / allies see
    this.entry = {
      kind: 'loki', label: 'LOKI', noAlly: true, alive: true, health: 1, maxHealth: 1, radius: 1.5, position: new THREE.Vector3(), real: true,
      takeDamage: (a, p) => this.damage(a, p),
      knock: (dir) => { this.stunT = Math.max(this.stunT, 0.25); this.hero.hurtT = 0.3; void dir; },
    };
    this.m.enemies.list.push(this.entry);
    this._shadow(this.hero, true);
    this.onPhase = null;
    this.maxPhaseHp = LOKI_HP[0];
  }

  get frac() { return this.phase > 3 ? 0 : Math.max(0, this.hp / LOKI_HP[this.phase - 1]); }

  _shadow(hero, on) { hero.root.traverse((o) => { if (o.isMesh) o.castShadow = on; }); }

  damage(amt, hit) {
    if (!this.alive || this.yielded) return;
    if (this.stunT > 0 && this.phase === 2) amt *= 1.25;
    // side-step: sometimes he evades incoming fire in P2 (counter-strike window opens)
    if (this.phase === 2 && this.cd.step <= 0 && Math.random() < 0.35 && this.state !== 'blink') {
      this.cd.step = 4; this.state = 'step'; this.t = 0; this.hero.pose = 'dodge';
      this.m.fx.flash?.(this.position, GREEN, 2, 0.2);
      return;
    }
    this.hp -= amt * 0.9;
    this.hero.hurtT = 0.25;
    this.m.fx.sparks?.(hit ? hit.clone() : this.position.clone(), new THREE.Color(0.4, 1, 0.7));
    if (this.hp <= 0) this._nextPhase();
  }

  _nextPhase() {
    this.phase++;
    this.clearClones();
    this.m.fx.flash?.(this.position, GREEN, 4, 0.4);
    if (this.phase <= 3) { this.hp = LOKI_HP[this.phase - 1]; this.cd.summon = 1.5; this.cd.blink = 1; }
    else this._yield();
    this.onPhase?.(this.phase);
  }

  _yield() {
    this.yielded = true;
    this.state = 'down';
    this.hero.pose = 'down';
    this.entry.alive = false;
    const k = this.m.enemies.list.indexOf(this.entry); if (k >= 0) this.m.enemies.list.splice(k, 1);
    this.m.fx.explosion?.(this.position.clone(), 0.8, false);
  }

  clearClones() {
    for (const c of this.clones) this._killClone(c, false);
    this.clones.length = 0;
  }

  _spawnClone(pos) {
    const hero = makeHero('loki');
    this.m.actor(hero);
    hero.position.copy(pos);
    this._shadow(hero, false);
    hero.root.traverse((o) => { if (o.isMesh && o.material) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.78; if (o.material.emissive) o.material.emissiveIntensity *= 1.2; o.material.color?.lerp(new THREE.Color(0x66ffc0), 0.18); } });
    const c = { hero, pos: hero.position, entry: null, t: R(0, 2), fireT: R(1, 3), alive: true };
    c.entry = {
      kind: 'loki', label: 'LOKI?', noAlly: true, alive: true, health: 1, maxHealth: 1, radius: 1.5, position: new THREE.Vector3(), real: false, fake: true,
      takeDamage: (a, p) => { this._killClone(c, true, p); },
      knock: () => {},
    };
    this.m.enemies.list.push(c.entry);
    this.m.fx.flash?.(pos, GREEN, 2.5, 0.3);
    this.clones.push(c);
    return c;
  }

  _killClone(c, fx = true, p = null) {
    if (!c.alive) return;
    c.alive = false; c.entry.alive = false;
    if (fx) { this.m.fx.sparks?.((p || c.pos).clone(), new THREE.Color(0.4, 1, 0.7)); this.m.fx.flash?.(c.pos, GREEN, 3, 0.35); this.m.battle.ring(c.pos, 6, GREEN, 0.5); }
    c.hero.root.removeFromParent();
    const i = this.m.actors.indexOf(c.hero); if (i >= 0) this.m.actors.splice(i, 1);
    const k = this.m.enemies.list.indexOf(c.entry); if (k >= 0) this.m.enemies.list.splice(k, 1);
    const j = this.clones.indexOf(c); if (j >= 0) this.clones.splice(j, 1);
  }

  // short-range teleport to `to` (green flash both ends)
  blink(to) {
    this.m.fx.flash?.(this.position, GREEN, 3, 0.3);
    this.m.fx.sparks?.(this.position.clone().setY(this.position.y + 1), new THREE.Color(0.4, 1, 0.7));
    this.position.copy(to);
    this.air = to.y > this.world.supportHeight(to.x, to.z) + 1; this.vy = 0;
    this.m.fx.flash?.(to, GREEN, 3, 0.3);
    this.hero.act = 0;
  }

  _spot(P, rMin, rMax, y0 = null) {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * 6.28, r = R(rMin, rMax);
      const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
      const gy = this.world.supportHeight(x, z, P.y);
      if (gy > 4 || this.world.pointInSolid(_v.set(x, gy + 1, z))) continue;
      return new THREE.Vector3(x, y0 ?? gy, z);
    }
    return null;
  }

  _bolt(from, to, dmg, spread = 0.03, color = 0x58b4ff) {
    const dir = _d.copy(to).sub(from);
    dir.x += (Math.random() - 0.5) * spread * dir.length(); dir.y += (Math.random() - 0.5) * spread * dir.length();
    this.m.battle.bolt(from, dir, 68, dmg, 'foe', color, { size: 1.9, life: 4 });
  }

  update(dt) {
    const P = this.m.suit;
    const h = this.hero;
    if (!this.alive) return;
    this.entry.position.copy(this.position).setY(this.position.y + 1.3);
    for (const k of Object.keys(this.cd)) this.cd[k] -= dt;
    this.t += dt;
    // physics for blinks into the air
    if (this.air) {
      this.vy -= 28 * dt; this.position.y += this.vy * dt;
      const gy = this.world.supportHeight(this.position.x, this.position.z, this.position.y);
      if (this.position.y <= gy) { this.position.y = gy; this.air = false; }
    } else this.position.y += (this.world.supportHeight(this.position.x, this.position.z, this.position.y + 1) - this.position.y) * Math.min(1, dt * 12);
    // clones act
    for (const c of this.clones) {
      c.t += dt;
      c.hero.heading = this._yawTo(c.pos, P);
      c.hero.pose = c.fireT < 0.5 ? 'cast' : null; c.hero.state = c.fireT < 0.5 ? 'cast' : 'ready'; c.hero.act = 0.6;
      c.hero.lookTarget = P.position;
      c.entry.position.copy(c.pos).setY(c.pos.y + 1.3);
      c.fireT -= dt;
      if (c.fireT <= 0) { c.fireT = R(2.2, 4); c.hero.weaponPoint(_w); this._bolt(_w, _d.copy(P.position), 3.5, 0.05); }
      c.hero.speed = 0;
    }
    if (this.yielded) { h.lookTarget = P.position; return; }
    if (!this.active) { h.lookTarget = P.position; h.speed = 0; return; }
    if (this.stunT > 0) { this.stunT -= dt; h.state = 'stagger'; h.pose = 'stagger'; return; }
    h.pose = null;
    h.lookTarget = P.position;
    const dx = P.position.x - this.position.x, dz = P.position.z - this.position.z, d = Math.hypot(dx, dz);
    h.heading = this._yawTo(this.position, P, h.heading, dt);
    switch (this.phase) {
      case 1: this._range(dt, P, d); break;
      case 2: this._close(dt, P, d); break;
      case 3: this._illusions(dt, P, d); break;
      default: break;
    }
  }

  _yawTo(pos, P, cur = null, dt = 1) {
    const dx = P.position.x - pos.x, dz = P.position.z - pos.z;
    const want = Math.atan2(-dx, -dz);
    if (cur === null) return want;
    let dy = want - cur; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    return cur + THREE.MathUtils.clamp(dy, -dt * 8, dt * 8);
  }

  _move(dir, speed, dt) {
    const p = this.position, h = this.hero;
    const nx = p.x + dir.x * speed * dt, nz = p.z + dir.z * speed * dt;
    if (!this.world.pointInSolid(_v.set(nx, p.y + 1, nz))) { p.x = nx; p.z = nz; }
    h.speed = speed;
  }

  _range(dt, P, d) {
    const h = this.hero;
    const dx = P.position.x - this.position.x, dz = P.position.z - this.position.z;
    // keep ~30 m, strafing
    if (d < 22) this._move(_d.set(-dx, 0, -dz).normalize(), 6, dt);
    else if (d > 45) this._move(_d.set(dx, 0, dz).normalize(), 6, dt);
    else { h.speed = 0.01; h.state = 'ready'; }
    if (this.cd.bolt <= 0 && !this.air) {
      this.cd.bolt = R(1.8, 2.6);
      h.state = 'cast'; h.act = 0.2;
      h.weaponPoint(_w);
      const lead = _v.copy(P.position).addScaledVector(P.velocity, d / 68).setY(P.position.y + 0.8);
      this._bolt(_w, lead, 12, 0.02);
      this.m.fx.flash?.(_w, 0x58b4ff, 2.2, 0.1);
      setTimeout(() => { if (this.phase === 1) h.state = 'ready'; }, 350);
    }
    if (this.cd.blink <= 0) {
      this.cd.blink = R(5, 8);
      const s = this._spot(P.position, 18, 38);
      if (s) this.blink(s);
      if (!this.clones.length && this.hp < LOKI_HP[0] * 0.6) this._spawnClone(this._spot(P.position, 20, 40) || this.position.clone().add(_v.set(8, 0, 0)));
    }
    // shoot clones' decoy once hurt
  }

  _close(dt, P, d) {
    const h = this.hero;
    const dx = P.position.x - this.position.x, dz = P.position.z - this.position.z;
    if (this.state === 'step') {
      h.pose = 'dodge';
      this._move(_d.set(-dz, 0, dx).normalize(), 12, dt);
      if (this.t > 0.45) { this.state = 'counter'; this.t = 0; this.cd.melee = 0; this.blink(_w.copy(P.position).add(_v.set(R(-3, 3), 0, R(-3, 3))).setY(P.position.y)); }
      return;
    }
    if (this.state === 'blink') { if (this.t > 0.4) this.state = 'idle'; return; }
    if (d > 7) this._move(_d.set(dx, 0, dz).normalize(), 9.5, dt); else h.speed = 0.01;
    if (this.cd.melee <= 0 && d < 7.5) {
      this.cd.melee = R(1.6, 2.4);
      h.state = 'cast'; h.act = 0.8;
      // sweep: hits the player if still in front within 6 m
      setTimeout(() => {
        if (this.phase !== 2 || !this.alive) return;
        const P2 = this.m.suit;
        if (P2.position.distanceTo(this.position) < 7.5) { P2.takeDamage(18, this.position); P2.knock?.(_d.copy(P2.position).sub(this.position).setY(0.3).normalize().multiplyScalar(22)); this.m.cine?.shake?.(0.3); this.m.fx.sparks?.(P2.position.clone(), new THREE.Color(0.4, 1, 0.7)); }
        h.state = 'ready';
      }, 380);
    }
    if (this.cd.blink <= 0 && d > 16) {
      this.cd.blink = R(3.5, 6);
      this.blink(_w.copy(P.position).add(_v.set(R(-4, 4), R(0, 1.5), R(-4, 4))));
      this.cd.melee = 0.35;
      this.state = 'blink'; this.t = 0;
    }
  }

  _illusions(dt, P, d) {
    const h = this.hero;
    if (this.cd.summon <= 0 && this.clones.length < 2) {
      this.cd.summon = 7;
      // swap: scatter the real one among four copies
      for (let i = this.clones.length; i < 4; i++) { const s = this._spot(P.position, 14, 36); if (s) this._spawnClone(s); }
      const s = this._spot(P.position, 14, 36);
      if (s) this.blink(s);
      this.m.onIllusion?.();
    }
    // the real one keeps distance, firing real bolts
    const dx = P.position.x - this.position.x, dz = P.position.z - this.position.z;
    if (d < 20) this._move(_d.set(-dx, 0, -dz).normalize(), 7, dt);
    else if (d > 40) this._move(_d.set(dx, 0, dz).normalize(), 7, dt);
    else h.speed = 0.01;
    if (this.cd.bolt <= 0) {
      this.cd.bolt = R(2, 3);
      h.state = 'cast'; h.act = 0.3; h.weaponPoint(_w);
      this._bolt(_w, _v.copy(P.position).addScaledVector(P.velocity, d / 68).setY(P.position.y + 0.8), 10, 0.02);
      setTimeout(() => { if (this.phase === 3) h.state = 'ready'; }, 350);
    }
    if (this.cd.blink <= 0) { this.cd.blink = R(6, 9); const s = this._spot(P.position, 16, 36); if (s) this.blink(s); }
  }

  dispose() {
    this.clearClones();
    const k = this.m.enemies.list.indexOf(this.entry); if (k >= 0) this.m.enemies.list.splice(k, 1);
  }
}

import * as THREE from 'three';
import { makeHero } from './heroes.js';

// ---------------------------------------------------------------------------
// Ally: AI wrapper around a Hero model. Each hero fights in its own way:
//   cap    runs at groups, hurls the shield (it ricochets across up to four
//          foes and flies back), shield-bashes up close, blocks under fire
//   thor   charges clusters; hammer swings, overhead slam (shockwave), calls
//          lightning onto distant groups, leaps across blocks, throws
//          Chitauri toward Iron Man
//   widow  keeps moving at mid range, dual-pistol fire, roll-dodges bolts,
//          wrist-shock strikes in melee
//   hawk   holds back, draws and looses arrows (explosive every few), prefers
//          whatever is chasing Iron Man
// Modes: 'fight' (default) · 'follow' (stay near a point) · 'script' (the
// mission moves them) · 'formation' (walk to a slot, hold a pose) · 'free'
// (Free Roam: the routine controller `ctl` drives them while no foe is near)
//
// HOST interface (what Ally/Battle need from whoever owns them; the campaign
// passes the CityMission, Free Roam passes src/world/heroes/host.js):
//   scene, fx, world, enemies{list}, suit (the player; Battle only),
//   cityT (seconds, drives strafe phases), actor(hero) (optional: adds the
//   model to the scene; default scene.add) and the optional cine.shake,
//   bark(id, text), sfx.thud, audio.explosion.
// Free-mode extras on the Ally: ctl {idle(dt,B), flying, flight(dt,B), land(ally)},
//   targetOk(e) foe filter, perched (no walking: holds a rooftop).
// ---------------------------------------------------------------------------
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3(), _h = new THREE.Vector3();
const R = (a, b) => a + Math.random() * (b - a);

const SPEC = {
  cap: { speed: 7.2, hp: 900 },
  thor: { speed: 7.6, hp: 1600 },
  widow: { speed: 7.8, hp: 700 },
  hawk: { speed: 6.2, hp: 700 },
  spider: { speed: 10.5, hp: 800 },   // Free Roam only (src/world/heroes/spider.js)
};

export class Ally {
  constructor(mission, id, pos, { yaw = 0 } = {}) {
    this.m = mission;
    this.id = id;
    this.hero = makeHero(id);
    this.hero.heading = yaw;
    if (mission.actor) mission.actor(this.hero); else mission.scene.add(this.hero.root);
    this.position = this.hero.position;
    this.position.copy(pos);
    this.world = mission.world;
    this.spec = SPEC[id];
    this.hp = this.maxHp = this.spec.hp;
    this.hitable = true;
    this.mode = 'fight';
    this.target = null;
    this.thinkT = R(0, 0.4);
    this.cd = { a: R(0.5, 1.5), b: R(3, 6), c: R(5, 9), dodge: 4 };
    this.atk = null;       // current move { name, t, dur }
    this.vy = 0;
    this.air = false;
    this.downT = 0;
    this.shield = null;    // Cap: shield in flight
    this.slot = null;
    this.shots = 0;
    this.say = 0;
    this.ctl = null;       // Free Roam routine controller (mode 'free')
    this.targetOk = null;  // optional foe filter
    this.perched = false;
    this.coop = null;      // Free Roam co-op brain (src/world/heroes/coop.js): target allocation, spacing, retreat. null in the campaign
  }

  dispose() { this.hero.props.shield?.removeFromParent(); }

  hurt(dmg, from) {
    if (this.hp <= 0) return;
    this.hp -= dmg;
    this.hero.hurtT = 0.3;
    this.m.fx.sparks?.(from ? from.clone() : this.position.clone().setY(this.position.y + 1.2), new THREE.Color(1, 0.7, 0.4));
    if (this.hp <= 0) { this.downT = 5; this.hitable = false; this.atk = null; this.hero.pose = 'down'; this.m.bark?.(this.id, DOWN[this.id] || 'I need a moment.'); }
  }

  // ---------------------------------------------------------------- brains
  _scoreFoe(e, B) {
    const d = e.position.distanceTo(this.position);
    let s = -d;
    const P = B.player;
    if (P && e.position.distanceTo(P.position) < 45) s += this.id === 'hawk' ? 60 : 12;   // whatever harasses Iron Man
    if (e.heavy) s += this.id === 'thor' ? 30 : this.id === 'cap' ? -10 : 0;
    if (e.kind === 'chitauri') s += this.id === 'cap' ? -30 : 0;   // cap works the street
    return s;
  }

  think(B) {
    if (this.coop?.on) { this.target = this.coop.pick(this, B); return; }
    let best = null, bs = -1e9;
    const reach = this.id === 'hawk' ? 140 : this.id === 'thor' ? 80 : 60;
    for (const e of this.m.enemies.list) {
      if (!e.alive || e.ally || e.noAlly || e.kind === 'boss' || (this.targetOk && !this.targetOk(e))) continue;
      const d = e.position.distanceTo(this.position);
      if (d > reach) continue;
      const hi = e.position.y - this.world.groundHeight(e.position.x, e.position.z);
      if (hi > 30 && this.id !== 'hawk' && this.id !== 'thor') continue;
      const s = this._scoreFoe(e, B);
      if (s > bs) { bs = s; best = e; }
    }
    this.target = best;
  }

  update(dt, B) {
    const h = this.hero;
    this.cd.a -= dt; this.cd.b -= dt; this.cd.c -= dt; this.cd.dodge -= dt;
    // ---- knocked down: rest, then rise ----
    if (this.hp <= 0) {
      this.downT -= dt;
      h.pose = 'down'; h.speed = 0;
      if (this.downT <= 0) { this.hp = this.maxHp * 0.6; this.hitable = true; h.pose = null; h.state = 'idle'; this.m.bark?.(this.id, UP[this.id] || 'Back in it.'); }
      return;
    }
    if (this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.015 * dt);
    this._shieldFlight(dt, B);
    if (this.mode === 'script') { this._ground(dt); return; }
    if (this.mode === 'formation') { this._formation(dt); return; }
    if (this.mode === 'free' && this.ctl?.flying) {   // airborne routine: a foe in reach ends the flight with a dive
      this.thinkT -= dt;
      if (this.thinkT <= 0) { this.thinkT = R(0.3, 0.55); this.think(B); }
      if (this.target && this.target.alive) this.ctl.land(this); else { this.ctl.flight(dt, B); return; }
    }
    this.thinkT -= dt;
    if (this.thinkT <= 0) { this.thinkT = R(0.3, 0.55); this.think(B); }
    const P = B.player;
    // ---- ongoing move ----
    if (this.coop && this.coop.control(this, dt, B)) return;   // co-op: dodge a telegraphed blast / retreat (both cut an attack short), keep apart, hold a boss ring
    if (this.atk) { this._doAttack(dt, B); this._ground(dt); return; }
    const tg = this.target && this.target.alive ? this.target : null;
    if (!tg && this.mode === 'free') { this.ctl.idle(dt, B); return; }
    if (!tg) {
      // regroup around Iron Man; glance at him now and then
      h.lookTarget = P ? _h.copy(P.position) : null;
      if (P) {
        const d = Math.hypot(P.position.x - this.position.x, P.position.z - this.position.z);
        const slotA = this.id === 'cap' ? 0.6 : this.id === 'thor' ? 1.9 : this.id === 'widow' ? 3.1 : 4.4;
        const gx = P.position.x + Math.cos(slotA + this.m.cityT * 0.05) * 14, gz = P.position.z + Math.sin(slotA + this.m.cityT * 0.05) * 14;
        if (d > 30 || this.mode === 'follow') this._moveTo(gx, gz, this.spec.speed, dt, 5);
        else this._stop(dt);
      } else this._stop(dt);
      return;
    }
    h.lookTarget = tg.position;
    this._fight(tg, dt, B);
  }

  // co-op ring slot beside `tg` (null: no co-op, the hero walks at the target as in the campaign). true = still walking there, false = in place
  _slotMove(tg, dt, speed = this.spec.speed) {
    const S = this.coop?.slotOf(this, tg);
    if (!S) return null;
    if (Math.hypot(S.x - this.position.x, S.z - this.position.z) > 1.8) { this._moveTo(S.x, S.z, speed, dt, 1.2); return true; }
    return false;
  }

  _stop(dt) { this.hero.speed *= Math.exp(-8 * dt); if (this.hero.speed < 0.3) { this.hero.speed = 0; this.hero.state = 'ready'; } this._ground(dt); }

  // walk toward (x,z); stops within `stop` metres
  _moveTo(x, z, speed, dt, stop = 1) {
    const h = this.hero, p = this.position;
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
    if (d < stop || this.perched) { this._stop(dt); return d; }
    const want = Math.atan2(-dx, -dz);
    let dy = want - h.heading; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    h.heading += THREE.MathUtils.clamp(dy, -dt * 7, dt * 7);
    const sp = speed * Math.min(1, d / 6 + 0.4);
    const nx = p.x - Math.sin(h.heading) * sp * dt, nz = p.z - Math.cos(h.heading) * sp * dt;
    if (!this.world.pointInSolid(_v.set(nx, p.y + 0.5, nz)) && !this.world.pointInSolid(_v.set(nx, p.y + 1.6, nz))) { p.x = nx; p.z = nz; }
    else { // slide around: sidestep
      h.heading += dt * 3;
    }
    h.speed = sp; h.state = 'idle';
    this._ground(dt);
    return d;
  }

  _ground(dt) {
    const p = this.position, W = this.world;
    const gy = W.supportHeight(p.x, p.z, p.y + 0.8);
    if (this.air) {
      this.vy -= 30 * dt;
      p.y += this.vy * dt;
      this.hero.airborne = true;
      if (p.y <= gy && this.vy < 0) { p.y = gy; this.air = false; this.hero.airborne = false; this.onLand?.(); }
      else {
        p.x += this.vx * dt; p.z += this.vz * dt;
      }
    } else p.y += (gy - p.y) * Math.min(1, dt * 14);
  }

  leap(to, h = 9) {
    const p = this.position;
    const T = Math.max(0.6, Math.hypot(to.x - p.x, to.z - p.z) / 24);
    this.vx = (to.x - p.x) / T; this.vz = (to.z - p.z) / T;
    this.vy = (to.y - p.y) / T + 15 * T + h * 0.2;
    this.air = true;
    this.hero.heading = Math.atan2(-this.vx, -this.vz);
    this.hero.state = 'idle';
  }

  _begin(name, dur) { this.atk = { name, t: 0, dur, fired: false }; this.hero.state = name; this.hero.act = 0; this.hero.speed = 0; }

  _face(pos, dt, rate = 12) {
    const h = this.hero, dx = pos.x - this.position.x, dz = pos.z - this.position.z;
    let dy = Math.atan2(-dx, -dz) - h.heading; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    h.heading += THREE.MathUtils.clamp(dy, -dt * rate, dt * rate);
  }

  // ------------------------------------------------------------ per-hero
  _fight(tg, dt, B) {
    const h = this.hero, p = this.position, id = this.id;
    const dx = tg.position.x - p.x, dz = tg.position.z - p.z, d = Math.hypot(dx, dz);
    const hi = tg.position.y - p.y;
    if (id === 'cap') {
      if (d < 2.8 && Math.abs(hi) < 3 && this.cd.a <= 0) { this.cd.a = 1.1; this._begin('bash', 0.5); return; }
      if (d < 26 && this.cd.b <= 0 && !this.shield) { this.cd.b = R(2.6, 4); this._begin('throw', 0.75); return; }
      const sm = this._slotMove(tg, dt);
      if (sm === null ? d > 7 : sm) { if (sm === null) this._moveTo(tg.position.x, tg.position.z, this.spec.speed, dt, 7); }
      else { this._face(tg.position, dt); this._stop(dt); h.state = 'ready'; }
      if (B.player && this.cd.dodge < 0 && this._underFire(B)) { this.cd.dodge = 3; this._begin('block', 1.1); }
    } else if (id === 'thor') {
      const cluster = B.foesNear(tg.position, 11).length;
      if (this.cd.c <= 0 && cluster >= 2 && d < 55) { this.cd.c = R(6, 9); this._begin('call', 1.3); return; }
      if (d < 6 && this.cd.a <= 0) { this.cd.a = 0.9; this._begin(cluster >= 3 ? 'slam' : 'swing', cluster >= 3 ? 1.1 : 0.7); return; }
      if (d > 38 && !this.air && this.cd.b <= 0) { this.cd.b = 5; this.leap(_w.copy(tg.position).add(_v.set(-dx, 0, -dz).setLength(5)).setY(this.world.supportHeight(tg.position.x, tg.position.z)), 9); this.onLand = () => B.shock(this.position, 8, 70, 12, { color: 0x9fd8ff }); return; }
      if (!this.air) { if (this._slotMove(tg, dt) === null) this._moveTo(tg.position.x, tg.position.z, this.spec.speed, dt, 4); }
      else this._ground(dt);
    } else if (id === 'widow') {
      const keep = 22;
      const sm = this._slotMove(tg, dt);
      if (sm) { h.state = 'aim2'; }   // walking to the ring slot
      else if (sm === false && !(d < 3 && Math.abs(hi) < 3)) { this._face(tg.position, dt); this._stop(dt); h.state = 'aim2'; }
      else if (sm === null && d > keep + 8) this._moveTo(tg.position.x, tg.position.z, this.spec.speed, dt, keep);
      else if (d < 3 && Math.abs(hi) < 3) { if (this.cd.a <= 0) { this.cd.a = 0.9; this._begin('shock', 0.5); return; } this._face(tg.position, dt); this._stop(dt); }
      else {   // circle-strafe at mid range
        this._face(tg.position, dt);
        const s = Math.sin(this.m.cityT * 0.4 + this.hero.phase) > 0 ? 1 : -1;
        this._moveTo(p.x + -dz / (d + 1e-3) * s * 6, p.z + dx / (d + 1e-3) * s * 6, this.spec.speed * 0.8, dt, 0.5);
        h.state = 'aim2'; h.speed = Math.max(h.speed, 1);
      }
      if (this.cd.a <= 0 && d < 55) { this.cd.a = 0.28; this._widowShot(tg, B); }
      if (this.cd.dodge < 0 && this._underFire(B)) { this.cd.dodge = 4.5; this._begin('dodge', 0.7); }
    } else if (this.ctl?.ownFight) {   // Free Roam heroes with their own combat brain (Spider-Man)
      this.ctl.fight(tg, dt, B, this);
    } else if (id === 'hawk') {
      const keep = 34;
      const sm = this._slotMove(tg, dt);
      if (sm) { /* walking to the ring slot */ }
      else if (sm === false) { this._face(tg.position, dt); this._stop(dt); }
      else if (d > keep + 14) this._moveTo(tg.position.x, tg.position.z, this.spec.speed, dt, keep);
      else if (d < 12) this._moveTo(p.x - dx, p.z - dz, this.spec.speed, dt, 0.5);
      else { this._face(tg.position, dt); this._stop(dt); }
      if (this.cd.a <= 0 && d < 140) { this.cd.a = R(1.1, 1.6); this._begin('draw', 0.75); }
    }
  }

  _underFire(B) {
    for (const b of B.bolts) if (b.on && b.team === 'foe' && b.p.distanceToSquared(this.position) < 28 * 28 && _d.copy(b.v).normalize().dot(_w.copy(this.position).sub(b.p).normalize()) > 0.85) return true;
    return false;
  }

  _widowShot(tg, B) {
    const h = this.hero;
    const from = h.weaponPoint(_v, this.shots++);
    const dir = _d.copy(tg.position).sub(from);
    h.aimPitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
    dir.x += R(-0.6, 0.6); dir.y += R(-0.4, 0.4);
    B.bolt(from, dir, 150, 16, 'ally', 0xff9a50);
    B.fx.flash?.(from, 0xff9a50, 1.2, 0.05);
  }

  _doAttack(dt, B) {
    const a = this.atk, h = this.hero, tg = this.target && this.target.alive ? this.target : null;
    a.t += dt;
    h.act = a.t / a.dur;
    h.state = a.name;
    if (tg && !['dodge', 'block'].includes(a.name)) this._face(tg.position, dt, 14);
    if (a.name === 'dodge') this._moveTo(this.position.x + Math.cos(h.heading) * 6, this.position.z - Math.sin(h.heading) * 6, 11, dt, 0.2);
    switch (a.name) {
      case 'throw':
        if (!a.fired && h.act > 0.42 && tg) { a.fired = true; this._launchShield(tg, B); }
        break;
      case 'bash':
        if (!a.fired && h.act > 0.4) { a.fired = true; this._meleeAt(B, 3.4, 70, 14); }
        break;
      case 'swing':
        if (!a.fired && h.act > 0.5) { a.fired = true; this._meleeAt(B, 4.6, 90, 22); B.zap(h.weaponPoint(_v), _w.copy(h.weaponPoint(_w)).addScaledVector(_d.set(R(-2, 2), 1, R(-2, 2)), 2), 0x9fd8ff); }
        break;
      case 'slam':
        if (!a.fired && h.act > 0.78) { a.fired = true; _h.copy(this.position).addScaledVector(_d.set(-Math.sin(h.heading), 0, -Math.cos(h.heading)), 2.4); B.shock(_h, 15, 130, 24, { color: 0xbfe4ff }); B.fx.explosion?.(_h.clone().setY(_h.y + 0.3), 0.7, false); this.m.cine?.shake?.(0.3); }
        break;
      case 'call':
        if (!a.fired && h.act > 0.45) {
          a.fired = true;
          const sky = h.weaponPoint(_h);
          let n = 0;
          for (const e of this.m.enemies.list) {
            if (!e.alive || e.ally || e.noAlly || e.kind === 'boss' || n >= 5 || e.position.distanceTo(this.position) > 60) continue;
            B.zap(_w.copy(e.position).setY(e.position.y + 70 + R(0, 20)), e.position, 0xcfeaff, 0.28, 5);
            B.zap(sky, e.position, 0x9fd8ff, 0.2, 2.2);
            e.takeDamage?.(110, e.position); if (e.knock) e.knock(_d.set(R(-1, 1), 0.8, R(-1, 1)).normalize(), 12, 'shock');
            n++;
          }
          if (this.m.audio?.explosion) this.m.audio.explosion(false);
        }
        break;
      case 'shock':
        if (!a.fired && h.act > 0.4) { a.fired = true; this._meleeAt(B, 3, 60, 10); B.zap(h.weaponPoint(_v), _w.copy(_v).addScaledVector(_d.set(-Math.sin(h.heading), 0.2, -Math.cos(h.heading)), 2.2), 0x7fc8ff, 0.15, 0.4); }
        break;
      case 'draw':
        if (!a.fired && h.act > 0.7 && tg) {
          a.fired = true;
          const from = h.weaponPoint(_v);
          const dir = _d.copy(tg.position).sub(from);
          const dist = dir.length();
          dir.addScaledVector(tg.vel || _w.set(0, 0, 0), dist / 130);
          h.aimPitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
          const boom = ++this.shots % 4 === 0;
          B.bolt(from, dir, 130, boom ? 40 : 58, 'ally', boom ? 0xff7a30 : 0xc79bff, { size: boom ? 1.8 : 1.1, boom: boom ? 1.4 : 0, life: 2 });
        }
        break;
      default: this.ctl?.attack?.(this, a, dt, B, tg); break;
    }
    if (a.t >= a.dur) { this.atk = null; h.act = 0; h.state = 'ready'; this.cd.a = Math.max(this.cd.a, 0.3); }
  }

  _meleeAt(B, reach, dmg, push) {
    const h = this.hero;
    _h.copy(this.position).addScaledVector(_d.set(-Math.sin(h.heading), 0, -Math.cos(h.heading)), reach * 0.6).setY(this.position.y + 1);
    for (const e of this.m.enemies.list) {
      if (!e.alive || e.ally || e.noAlly || e.kind === 'boss') continue;
      if (e.position.distanceTo(_h) < reach + (e.radius || 1)) {
        e.takeDamage?.(dmg, e.position);
        const dir = _d.set(-Math.sin(h.heading), 0.35, -Math.cos(h.heading));
        // thor sometimes hurls the foe toward Iron Man
        if (this.id === 'thor' && B.player && Math.random() < 0.3) dir.copy(B.player.position).sub(e.position).setY(2).normalize();
        e.knock ? e.knock(dir, push, 'melee') : e.vel?.addScaledVector(dir, push);
        B.fx.sparks?.(e.position.clone(), new THREE.Color(1, 0.9, 0.6));
      }
    }
  }

  // ---- Captain America's shield: ricochet chain ----
  _launchShield(tg, B) {
    const h = this.hero;
    const sh = h.releaseShield(this.m.scene);
    h.props.shield.userData.flight = true;
    // chain: nearest foes to the previous point, up to 4
    const chain = [tg];
    for (let i = 0; i < 3; i++) {
      let best = null, bd = 16;
      for (const e of this.m.enemies.list) {
        if (!e.alive || e.ally || e.noAlly || chain.includes(e) || e.kind === 'boss') continue;
        const d = e.position.distanceTo(chain[chain.length - 1].position);
        if (d < bd) { bd = d; best = e; }
      }
      if (!best) break;
      chain.push(best);
    }
    this.shield = { chain, i: 0, back: false, spin: 0, mesh: sh };
    this.m.sfx?.thud?.(null, 0.2);
  }

  _shieldFlight(dt, B) {
    const S = this.shield;
    if (!S) return;
    const m = S.mesh;
    S.spin += dt * 24;
    m.rotation.set(0, S.spin, 0);
    m.rotation.x = 0.15;
    let to;
    if (!S.back) {
      const e = S.chain[S.i];
      to = e && e.alive ? e.position : (S.last || this.position);
    } else to = this.hero.arms.left.hand.getWorldPosition(_h);
    const dir = _d.copy(to).sub(m.position), dist = dir.length();
    const sp = 62 * dt;
    if (dist <= sp + 0.8) {
      if (!S.back) {
        const e = S.chain[S.i];
        if (e && e.alive) { e.takeDamage?.(55, m.position); e.knock?.(dir.normalize(), 8, 'melee'); B.fx.sparks?.(m.position.clone(), new THREE.Color(1, 1, 0.8)); this.m.sfx?.thud?.(null, 0.1); }
        S.last = e ? e.position.clone() : m.position.clone();
        S.i++;
        if (S.i >= S.chain.length) S.back = true;
      } else { this.hero.shieldBack(); this.shield = null; return; }
    } else m.position.addScaledVector(dir.normalize(), sp);
  }

  // ------------------------------------------------------------- formation
  holdAt(pos, yaw, pose = 'stand') { this.mode = 'formation'; this.slot = { pos: pos.clone(), yaw, pose }; this.atk = null; }
  _formation(dt) {
    const s = this.slot, h = this.hero;
    const d = this._moveTo(s.pos.x, s.pos.z, this.spec.speed * 1.2, dt, 0.4);
    if (d < 0.6) {
      let dy = s.yaw - h.heading; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      h.heading += THREE.MathUtils.clamp(dy, -dt * 5, dt * 5);
      h.speed = 0; h.state = s.pose; h.pose = s.pose; h.act = 0.5;
      if (this.id === 'cap') h.state = 'block';
    }
  }
  release() { this.mode = 'fight'; this.hero.pose = null; this.slot = null; }
}

const DOWN = { cap: 'Knocked flat. Give me five seconds.', thor: 'Not even a god enjoys that.', widow: 'Down — covering from here.', hawk: 'Bad angle. Reloading.', spider: 'Ow. Okay, that one counted.' };
const UP = { cap: 'Back on my feet.', thor: 'Again!', widow: 'Moving.', hawk: 'Nocked and ready.', spider: 'Right. Round two.' };

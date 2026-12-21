import * as THREE from 'three';
import { makeCharacter } from '../actors/human.js';
import { sfx } from '../sfx.js';
import { audio } from '../../audio.js';

// ---------------------------------------------------------------------------
// Infantry AI for the story missions.
//
// Each unit is a Human with a small state machine:
//   idle/patrol -> (sees or hears the player) -> combat
//   combat: pick a cover point that breaks line of sight from the target,
//           run to it, crouch, pop up to fire bursts, re-pick when flanked
//   flank:  some units circle to cover points off the target's side
//   retreat: against armor at close range, low health or broken morale,
//           fall back to cover farther away
//   stagger: explosions nearby knock them down / make them cower
// Shooting is hitscan with distance/movement/crouch based accuracy, visible
// tracers, muzzle flashes and spatial gunshots.
// ---------------------------------------------------------------------------
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class Squad {
  constructor(mission, { targets = null } = {}) {
    this.m = mission;
    this.world = mission.world;
    this.units = [];
    this.cover = [];          // { pos: Vector3, owner: unit|null }
    this.targets = targets;   // optional Targets registry (suit weapons)
    this.alertAll = false;
    this.onKill = null;
    this.kills = 0;
    this.accuracyMul = 1;
    // tracer pool
    this.tracers = [];
    const mat = new THREE.LineBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 40; i++) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
      const l = new THREE.Line(g, mat.clone());
      l.visible = false;
      l.frustumCulled = false;
      mission.scene.add(l);
      this.tracers.push({ line: l, life: 0 });
    }
  }

  addCover(x, y, z) { this.cover.push({ pos: new THREE.Vector3(x, y, z), owner: null }); }

  spawn(pos, opts = {}) {
    const h = opts.human || makeCharacter(opts.type || 'insurgent');
    h.position.copy(pos);
    h.heading = opts.heading ?? Math.random() * Math.PI * 2;
    this.m.actor(h);
    const u = {
      h, hp: opts.hp ?? 30, maxHp: opts.hp ?? 30,
      state: opts.state || 'idle',
      patrol: opts.patrol || null, pi: 0,
      home: pos.clone(), leash: opts.leash ?? 40,
      goal: null, cover: null,
      fireT: 1 + Math.random() * 2, burst: 0, popT: 0, popped: false,
      accuracy: opts.accuracy ?? 0.35, damage: opts.damage ?? 6, range: opts.range ?? 60,
      role: opts.role || (Math.random() < 0.3 ? 'flank' : 'rifle'),
      morale: 1, staggerT: 0, thinkT: Math.random(), stuckT: 0, lastPos: pos.clone(),
      sight: opts.sight ?? 45, speed: opts.speed ?? (3.6 + Math.random() * 0.8),
      noRetreat: !!opts.noRetreat, fleeFromArmor: opts.fleeFromArmor ?? true, static: !!opts.static, standoff: opts.standoff ?? null,
      target: null, dead: false,
      chest: new THREE.Vector3(),
    };
    if (this.targets) {
      u.tgt = this.targets.add({
        position: u.chest, radius: 0.7, kind: 'soldier', label: '',
        onDamage: (amt, hp) => this.damage(u, amt, hp),
      });
    }
    this.units.push(u);
    return u;
  }

  get alive() { return this.units.filter((u) => !u.dead); }
  aliveCount() { return this.units.reduce((n, u) => n + (u.dead ? 0 : 1), 0); }

  damage(u, amt, from) {
    if (u.dead) return;
    u.hp -= amt;
    u.h.hurt();
    u.state = u.state === 'idle' || u.state === 'patrol' ? 'combat' : u.state;
    if (u.hp <= 0) this.kill(u, from);
  }

  kill(u, from) {
    if (u.dead) return;
    u.dead = true;
    if (u.tgt) u.tgt.alive = false;
    if (u.cover) { u.cover.owner = null; u.cover = null; }
    const side = from ? Math.sign((from.x - u.h.position.x) * Math.cos(u.h.heading) - (from.z - u.h.position.z) * Math.sin(u.h.heading)) : 0;
    u.h.kill(side);
    u.h.speed = 0;
    this.kills++;
    // morale hit for nearby allies
    for (const o of this.units) if (!o.dead && o.h.position.distanceTo(u.h.position) < 15) o.morale -= 0.25;
    this.onKill?.(u);
  }

  // explosion / shockwave: damage and stagger
  explosion(pos, radius, dmg) {
    for (const u of this.units) {
      if (u.dead) continue;
      const d = u.h.position.distanceTo(pos);
      if (d < radius) this.damage(u, dmg * (1 - d / radius), pos);
      if (!u.dead && d < radius * 2.5) { u.staggerT = 1.2 + Math.random(); u.state = 'combat'; u.morale -= 0.2; }
    }
  }

  // flamethrower cone
  cone(origin, dir, range, halfAngle, dps, dt) {
    for (const u of this.units) {
      if (u.dead) continue;
      _a.copy(u.h.position).setY(u.h.position.y + 1).sub(origin);
      const d = _a.length();
      if (d > range) continue;
      _a.divideScalar(d);
      if (_a.dot(dir) < Math.cos(halfAngle)) continue;
      this.damage(u, dps * dt, origin);
      u.morale -= dt * 0.5;
      if (!u.dead) u.burning = 2;
    }
  }

  // melee sphere (Mark I punch); returns hits
  sphere(center, radius, dmg, knock) {
    let n = 0;
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.h.position.distanceTo(_a.copy(center).setY(u.h.position.y)) < radius) {
        n++;
        this.damage(u, dmg, center);
        if (knock && u.dead) u.h.body.position.addScaledVector(knock, 0.6);
      }
    }
    return n;
  }

  alert() { this.alertAll = true; for (const u of this.units) if (!u.dead && (u.state === 'idle' || u.state === 'patrol')) u.state = 'combat'; }

  _tracer(a, b) {
    const t = this.tracers.find((x) => x.life <= 0);
    if (!t) return;
    const p = t.line.geometry.attributes.position;
    // short streak travelling along the shot
    const mid = _c.copy(a).lerp(b, 0.25 + Math.random() * 0.5);
    p.setXYZ(0, a.x, a.y, a.z);
    p.setXYZ(1, mid.x, mid.y, mid.z);
    p.needsUpdate = true;
    t.from = a.clone(); t.to = b.clone();
    t.life = 0.09;
    t.line.visible = true;
  }

  _fire(u, target) {
    const h = u.h;
    const muzzle = h.muzzleWorld(new THREE.Vector3());
    const aim = target.position.clone().setY(target.position.y + (target.isArmored ? 1.5 : 1.15));
    const dist = muzzle.distanceTo(aim);
    let p = u.accuracy * this.accuracyMul * THREE.MathUtils.clamp(1.4 - dist / u.range, 0.15, 1.2);
    if (target.moving) p *= 0.65;
    if (target.crouched) p *= 0.6;
    if (target.isArmored) p = Math.min(0.95, p * 1.8);   // big target
    const hit = Math.random() < p && this.world.los(muzzle, aim);
    const end = aim.clone();
    if (!hit) {
      end.x += (Math.random() - 0.5) * 3; end.y += (Math.random() - 0.5) * 1.6; end.z += (Math.random() - 0.5) * 3;
      // dust kick where the miss lands
      _a.subVectors(end, muzzle).normalize();
      const t = this.world.raycast(muzzle, _a, dist + 8, 0.6);
      if (t !== null) {
        end.copy(muzzle).addScaledVector(_a, t);
        if (Math.random() < 0.6) this.m.fx.burst(end.clone(), 4, { speed: 3, color: new THREE.Color(0.7, 0.6, 0.45), size: 0.5, lifetime: 0.35, gravity: -6 });
        if (Math.random() < 0.25) sfx.ricochet(end);
      }
    } else {
      target.takeDamage(u.damage, muzzle);
    }
    this._tracer(muzzle, end);
    this.m.fx.flash?.(muzzle, 0xffc070, 0.15, 0.05);
    this.m.fx.burst(muzzle, 3, { speed: 4, color: new THREE.Color(1, 0.75, 0.35), size: 0.35, lifetime: 0.06 });
    sfx.gunshot(muzzle, { dist: dist / 20 });
  }

  // best cover for u against a target position
  _pickCover(u, tp, mode) {
    let best = null, bestS = -Infinity;
    const hp = u.h.position;
    for (const c of this.cover) {
      if (c.owner && c.owner !== u) continue;
      const dU = c.pos.distanceTo(hp);
      if (dU > 28) continue;
      const dT = c.pos.distanceTo(tp);
      if (c.pos.distanceTo(u.home) > u.leash) continue;
      let s = -dU * 0.6;
      if (mode === 'retreat') s += dT * 1.5;
      else {
        s -= Math.abs(dT - (u.standoff ?? 18)) * 0.5;
        if (dT < 7) s -= 30;
      }
      if (mode === 'flank') {
        // prefer positions to the side of the target relative to u
        _a.subVectors(hp, tp).setY(0).normalize();
        _b.subVectors(c.pos, tp).setY(0).normalize();
        s += (1 - Math.abs(_a.dot(_b))) * 14;
      }
      // must actually block the target's view of a crouched body
      _a.copy(c.pos).setY(c.pos.y + 0.75);
      _b.copy(tp).setY(tp.y + 1.5);
      if (this.world.los(_b, _a)) s -= 25;
      if (s > bestS) { bestS = s; best = c; }
    }
    return best;
  }

  update(dt, target) {
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      if (t.life <= 0) t.line.visible = false;
    }
    for (const u of this.units) {
      u.h.chestWorld(u.chest);
      if (u.dead) continue;
      this._think(u, dt, target);
    }
  }

  _think(u, dt, target) {
    const h = u.h;
    const tp = target?.position;
    const canFight = target && target.alive !== false && tp;
    if (u.burning > 0) { u.burning -= dt; if (Math.random() < dt * 20) this.m.fx.spawn(h.position.clone().setY(h.position.y + 1 + Math.random()), new THREE.Vector3(0, 3, 0), new THREE.Color(1, 0.5, 0.1), 1, 0.4, 0.95, -2); }
    if (u.staggerT > 0) {
      u.staggerT -= dt;
      h.speed = 0;
      h.state = 'cower';
      return;
    }
    // perception
    if ((u.state === 'idle' || u.state === 'patrol') && canFight) {
      const d = h.position.distanceTo(tp);
      _a.subVectors(tp, h.position).setY(0).normalize();
      const facing = _b.set(-Math.sin(h.heading), 0, -Math.cos(h.heading)).dot(_a);
      const loud = target.isArmored || target.moving && d < 10;
      if (this.alertAll || (d < u.sight && (facing > 0.2 || loud && d < 25) && this.world.los(h.headWorld(_c), _b.copy(tp).setY(tp.y + 1.4)))) {
        u.state = 'combat';
        if (!this.alertAll && Math.random() < 0.5) this.m.bark?.('guard', ['There! Shoot him!', 'He is here!', 'Stop him!'][Math.floor(Math.random() * 3)]);
      }
    }
    if (u.state === 'patrol' && u.patrol) {
      const goal = u.patrol[u.pi];
      if (this._moveTo(u, goal, 1.4, dt)) u.pi = (u.pi + 1) % u.patrol.length;
      h.state = h.rifle ? 'hold' : 'idle';
      return;
    }
    if (u.state === 'idle') { h.speed = 0; h.state = h.rifle ? 'hold' : 'idle'; return; }
    if (!canFight) { h.speed = 0; h.state = 'hold'; return; }

    // ---- combat ----
    const dist = h.position.distanceTo(tp);
    u.thinkT -= dt;
    if (u.thinkT <= 0 && !u.static) {
      u.thinkT = 0.8 + Math.random() * 0.8;
      let mode = u.role === 'flank' ? 'flank' : 'hold';
      if (!u.noRetreat && (u.morale < 0.35 || u.hp < u.maxHp * 0.3 || (u.fleeFromArmor && target.isArmored && dist < 11))) mode = 'retreat';
      u.mode = mode;
      // cover still valid?
      const compromised = u.cover && this.world.los(_b.copy(tp).setY(tp.y + 1.5), _a.copy(u.cover.pos).setY(u.cover.pos.y + 0.75));
      const tooClose = u.cover && u.cover.pos.distanceTo(tp) < (mode === 'retreat' ? 16 : 6);
      if (!u.cover || compromised || tooClose || (mode === 'retreat' && !u.retreating)) {
        const c = this._pickCover(u, tp, mode);
        if (c && c !== u.cover) {
          if (u.cover) u.cover.owner = null;
          u.cover = c; c.owner = u;
          u.retreating = mode === 'retreat';
          u.goal = c.pos;
        } else if (!c && !u.cover) {
          // no cover around: strafe to a spot at mid range
          _a.subVectors(h.position, tp).setY(0).normalize();
          const off = new THREE.Vector3(-_a.z, 0, _a.x).multiplyScalar((Math.random() - 0.5) * 8);
          u.goal = tp.clone().addScaledVector(_a, mode === 'retreat' ? 25 : (u.standoff ?? 16)).add(off);
          u.goal.y = this.world.groundHeight(u.goal.x, u.goal.z);
        }
      }
    }
    const goal = u.goal;
    const atGoal = u.static || !goal || this._moveTo(u, goal, u.retreating ? u.speed * 1.15 : u.speed, dt);
    if (!atGoal) {
      h.state = 'idle';
      // shoot on the move occasionally
      u.fireT -= dt * 0.3;
    } else {
      h.speed = 0;
      // face the target
      const want = Math.atan2(-(tp.x - h.position.x), -(tp.z - h.position.z));
      let d = want - h.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
      h.heading += d * Math.min(1, dt * 6);
      h.aimPitch = Math.atan2(tp.y + 1.2 - (h.position.y + 1.4), dist);
      // cover rhythm: crouched, pop up, burst, duck
      u.popT -= dt;
      if (u.cover && !u.popped) {
        h.state = 'crouch';
        if (u.popT <= 0) { u.popped = true; u.popT = 1.4 + Math.random() * 1.2; u.burst = 3 + Math.floor(Math.random() * 4); u.fireT = 0.35; }
      } else {
        h.state = 'aim';
        if (u.cover && u.popT <= 0) { u.popped = false; u.popT = 1.2 + Math.random() * 2; }
      }
      if ((h.state === 'aim') && dist < u.range) {
        u.fireT -= dt;
        if (u.fireT <= 0) {
          u.fireT = 0.11 + Math.random() * 0.08;
          if (u.burst-- <= 0) { u.burst = 3 + Math.floor(Math.random() * 4); u.fireT = 0.7 + Math.random() * 1.0; }
          else if (this.world.los(h.headWorld(_c), _b.copy(tp).setY(tp.y + 1.3))) this._fire(u, target);
        }
      }
    }
    if (!atGoal && u.fireT <= 0 && dist < u.range * 0.6) {
      u.fireT = 0.6;
      if (this.world.los(h.headWorld(_c), _b.copy(tp).setY(tp.y + 1.3))) this._fire(u, target);
    }
  }

  // walk/run toward a point; returns true on arrival
  _moveTo(u, goal, speed, dt) {
    const h = u.h;
    _a.subVectors(goal, h.position).setY(0);
    const d = _a.length();
    if (d < 0.5) { h.speed = 0; return true; }
    _a.divideScalar(d);
    const want = Math.atan2(-_a.x, -_a.z);
    let dh = want - h.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    h.heading += dh * Math.min(1, dt * 8);
    const s = Math.min(speed, d * 3);
    h.speed = s;
    h.position.addScaledVector(_a, s * dt);
    this.world.pushOut(h.position, 0.32, 1.8);
    h.position.y = this.world.supportHeight(h.position.x, h.position.z, h.position.y + 0.3, 0.5);
    // unstick: sidestep when blocked
    u.stuckT += dt;
    if (u.stuckT > 0.6) {
      if (u.lastPos.distanceTo(h.position) < 0.3) {
        h.position.x += -_a.z * 0.6 * (Math.random() < 0.5 ? -1 : 1);
        h.position.z += _a.x * 0.6;
      }
      u.lastPos.copy(h.position);
      u.stuckT = 0;
    }
    return false;
  }

  dispose() {
    for (const t of this.tracers) this.m.scene.remove(t.line);
  }
}
void audio;

import * as THREE from 'three';
import { SuitController } from '../ctl/suit.js';

// ---------------------------------------------------------------------------
// Chapter 2 suit controller: the shared story SuitController plus what the
// chapter's fights need —
//   held      immobilized by a whip / grapple (input off, pinned in place)
//   stun(t)   knocked down: no control for t seconds
//   ceiling   max altitude above ground (Mark V "suitcase" thrusters)
//   bounds    soft arena radius around a centre (keeps fights on the set)
// Missile splash is enabled on the target list; props register as `havoc`.
// ---------------------------------------------------------------------------
export class Ch2Suit extends SuitController {
  constructor(mission, suit, opts = {}) {
    super(mission, suit, opts);
    this.held = null;
    mission.story?.hud?.setSuit?.(suit.name);
    // any chapter-2 mission that hands out the suit needs mouse look/aim
    if (mission.story && mission.story.mission === mission) mission.story.setWantsLock(true);
    this.stunT = 0;
    this.ceiling = opts.ceiling ?? null;
    this.bounds = opts.bounds ?? null;
    this.targets.blastSplash = true;
    if (mission.props) this.weapons.havoc = mission.props;
    // E is both "interact" and "missiles": next to an interaction point the
    // weapons see E as released so scanning doesn't launch a salvo
  }

  takeDamage(amount, from) { this._calm = 0; super.takeDamage(amount, from); }

  stun(t) { this.stunT = Math.max(this.stunT, t); }

  // knock the suit along `dir` (world vector, magnitude = m/s)
  knock(dir) { this.player.velocity.add(dir); this.player.grounded = false; }

  update(dt) {
    if (!this.m.focus) return this._update(dt);
    const raw = this.input, down = raw.down, take = raw.takePress;
    raw.down = (k) => (k === 'KeyE' ? false : down.call(raw, k));
    if (take) raw.takePress = (b) => (b === 'KeyE' ? (take.call(raw, b), false) : take.call(raw, b));
    try { this._update(dt); } finally { raw.down = down; if (take) raw.takePress = take; }
  }

  _update(dt) {
    const p = this.player;
    // slow out-of-combat repair (Ch.2 suits): after 4 s without damage, +6%/s up to 60%
    this._calm = (this._calm ?? 0) + dt;
    if (this.enabled && !p.dead && this._calm > 4) {
      const mx = p.def.stats.maxHealth;
      if (p.health < mx * 0.6) p.health = Math.min(mx * 0.6, p.health + mx * 0.06 * dt);
    }
    const locked = !!this.held || this.stunT > 0;
    if (this.stunT > 0) this.stunT -= dt;
    if (locked) {
      const en = this.enabled;
      this.enabled = false;
      super.update(dt);
      this.enabled = en;
      if (this.held) { p.position.lerp(this.held, Math.min(1, dt * 10)); p.velocity.set(0, 0, 0); }
    } else super.update(dt);
    const g = this.m.world.groundHeight(p.position.x, p.position.z);
    if (this.ceiling != null && p.position.y > g + this.ceiling) {
      p.position.y = g + this.ceiling;
      if (p.velocity.y > 0) p.velocity.y *= 0.2;
      if (!this._ceilWarn || this.m.time - this._ceilWarn > 6) { this._ceilWarn = this.m.time; this.m.story.hud.alert('THRUST LIMIT · PORTABLE UNIT', 'warn', 1.4); }
    }
    if (this.bounds) {
      const { center, radius } = this.bounds;
      const dx = p.position.x - center.x, dz = p.position.z - center.z;
      const d = Math.hypot(dx, dz);
      if (d > radius) {
        p.position.x = center.x + dx / d * radius; p.position.z = center.z + dz / d * radius;
        const vr = (p.velocity.x * dx + p.velocity.z * dz) / d;
        if (vr > 0) { p.velocity.x -= dx / d * vr; p.velocity.z -= dz / d * vr; }
      }
    }
  }
}

export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

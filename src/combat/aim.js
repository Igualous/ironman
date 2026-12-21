import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Repulsor aim assist. NOT homing: it only corrects the direction a bolt
// leaves with, and only when a target sits inside a small cone around the
// crosshair. The pick weighs how central the target is against how far it
// is, needs a clear line (a raycast against the buildings: nothing behind an
// obstacle is ever picked), leads by the target's velocity, and sticks to
// its current target (hysteresis) so the choice does not flicker between
// two similar candidates.
//
//   const a = new AimAssist({ enemies, world });
//   a.update(dt);                                  // every frame: target velocities
//   const r = a.resolve(camOrigin, camDir, muzzle, boltSpeed, flying);
//   r = { dir, target, lead, angle } or null       // dir: unit vector from the muzzle
// ---------------------------------------------------------------------------
export const ASSIST = {
  coneGround: THREE.MathUtils.degToRad(4.5),   // half-angle on foot / hovering
  coneFlight: THREE.MathUtils.degToRad(6),     // a little wider in flight
  range: 900,
  stickBonus: 0.55,        // score multiplier for the current target (lower = stickier)
  stickCone: 1.35,         // the current target may drift this far past the cone before it is dropped
  holdTime: 0.45,          // s the lock is remembered after the target leaves the cone/LOS
  maxLeadTime: 1.2,
};

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();

export class AimAssist {
  constructor({ enemies, world }) {
    this.enemies = enemies;
    this.world = world;
    this.track = new Map();       // enemy -> { p: Vector3, v: Vector3 }
    this.current = null;          // locked enemy (hysteresis)
    this.currentT = 0;            // s since it was last valid
    this.last = null;             // last resolve() result (for HUD / tests)
    this.enabled = true;
  }

  // velocities of every live target (real velocity when the enemy has one,
  // otherwise estimated from its position, lightly smoothed)
  update(dt) {
    if (dt <= 0) return;
    for (const e of this.enemies.list) {
      if (!e.alive) { this.track.delete(e); continue; }
      let T = this.track.get(e);
      if (!T) { T = { p: e.position.clone(), v: new THREE.Vector3() }; this.track.set(e, T); continue; }
      _a.copy(e.position).sub(T.p).divideScalar(dt);
      if (_a.lengthSq() > 250 * 250) _a.set(0, 0, 0);     // a teleport is not a velocity
      T.v.lerp(_a, Math.min(1, dt * 14));
      T.p.copy(e.position);
    }
    this.currentT += dt;
    if (this.current && (!this.current.alive || this.currentT > ASSIST.holdTime)) this.current = null;
  }

  velocityOf(e) {
    const T = this.track.get(e);
    if (T && T.v.lengthSq() > 1e-4) return T.v;
    const v = e.vel || e.velocity;
    return v && v.isVector3 ? v : null;
  }

  // clear line from `from` to the target's centre? (buildings only; the
  // target's own radius is allowed to touch)
  clear(from, e) {
    const to = _b.copy(e.position).sub(from);
    const len = to.length();
    if (len < 1) return true;
    const r = e.radius || 1.5;
    return this.world.raycast(from, to.divideScalar(len), Math.max(0, len - r), 2) === null;
  }

  // origin/dir: the crosshair ray (camera); muzzle: where the bolt starts
  resolve(origin, dir, muzzle, boltSpeed, flying = false) {
    this.last = null;
    if (!this.enabled) return null;
    const cone = flying ? ASSIST.coneFlight : ASSIST.coneGround;
    let best = null, bestScore = Infinity;
    for (const e of this.enemies.list) {
      if (!e.alive || e.noTarget) continue;
      const to = _a.copy(e.position).sub(origin);
      const dist = to.length();
      if (dist < 2 || dist > ASSIST.range) continue;
      const cos = to.divideScalar(dist).dot(dir);
      if (cos <= 0) continue;
      const ang = Math.acos(Math.min(1, cos));
      // a big target is hit by a ray that passes through its body: count its angular radius
      const body = Math.atan(Math.min(dist * 0.9, (e.radius || 1.5) * 0.85) / dist);
      const stick = e === this.current;
      const lim = (stick ? cone * ASSIST.stickCone : cone) + body * 0.5;
      const off = Math.max(0, ang - body * 0.5);
      if (off > lim) continue;
      // central beats far: weigh the offset against the cone and the distance against the range
      let score = off / (cone + 1e-6) * 0.65 + Math.min(1, dist / 400) * 0.35;
      if (stick) score *= ASSIST.stickBonus;
      if (score >= bestScore) continue;
      // the line of sight is the costly test: only for contenders that beat the best so far
      if (!this.clear(muzzle, e)) continue;
      best = { e, ang, dist }; bestScore = score;
    }
    if (!best) return null;
    if (best.e !== this.current) { this.current = best.e; }
    this.currentT = 0;
    // lead: where the target will be when the bolt arrives (two refinements)
    const e = best.e;
    const v = this.velocityOf(e);
    const lead = _c.copy(e.position);
    if (v) {
      let tt = muzzle.distanceTo(e.position) / boltSpeed;
      for (let i = 0; i < 2; i++) {
        tt = Math.min(ASSIST.maxLeadTime, tt);
        lead.copy(e.position).addScaledVector(v, tt);
        tt = muzzle.distanceTo(lead) / boltSpeed;
      }
    }
    const out = _d.copy(lead).sub(muzzle).normalize();
    // never turn the shot further from the crosshair than the cone plus the lead allowance
    const dev = Math.acos(Math.min(1, Math.max(-1, out.dot(dir))));
    const maxDev = cone * 1.4 + (v ? Math.min(0.35, v.length() / boltSpeed * 1.2) : 0) + Math.atan((e.radius || 1.5) / Math.max(10, best.dist));
    if (dev > maxDev) return null;
    this.last = { dir: out.clone(), target: e, lead: lead.clone(), angle: best.ang, dev };
    return this.last;
  }
}

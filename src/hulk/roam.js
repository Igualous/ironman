import * as THREE from 'three';
import { Hulk } from './hulk.js';
import { HulkVFX } from './vfx.js';
import { HULK_SCALE as HS } from './model.js';
import { hsfx } from './sfx.js';

// ---------------------------------------------------------------------------
// ROAM mode of the Hulk (Free Roam hero director, src/world/heroes/hulkroam.js).
// The same actor / model / animator / attacks as the Leviathan front (hulk.js,
// front.js stay untouched), but wired to the CITY instead of the Chitauri:
//   * foes are the criminals of live events (enemies.list, pool 'thug'), never
//     bosses / vehicles / civilians. Every blow goes through enemies.takeDamage
//     with the hero kill gate ON (src/world/heroes/host.js): a criminal is never
//     taken below 30% health, the player keeps the kills.
//   * thrown / launched criminals fly a short ballistic arc of their own
//     (they are not swarm units), land stunned, and never enter a solid.
//   * no building damage: roof / facade craters are disabled, landings only
//     crack the street (decals), raise dust and shove people and cars gently
//     (havoc blasts are scaled down); parked cars right under a landing are
//     smashed aside ("localised obstacles", rate-limited).
//   * camera shake is capped (a light tremor, not the event's jolt).
// Landing spots are streets or LOW roofs (<= 14 m above the street).
// The front object (RoamFront) is the duck-typed owner Hulk expects.
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const R = (a, b) => a + Math.random() * (b - a);
const GRAV = 28;
const _list = [];
const NO_SWARM = { units: [], blast() {}, activeCount: 0 };

export const isCriminal = (e) => !!e && e.alive && e.pool === 'thug' && !e.wanted && !e.inside && !e.ally && !e.arrested && e.group?.visible !== false;   // wanted-system police / soldiers are never Hulk's targets

export class RoamFront {
  constructor({ scene, world, fx, enemies, havoc, gate, foeOk, brain }) {
    this.inv = { scene, world, fx, enemies, damage: enemies.invasion.damage, swarm: NO_SWARM };
    this.gate = gate; this.foeOk = foeOk; this.brain = brain;
    this.vfx = new HulkVFX(scene, fx);
    // havoc, softened: people are knocked over and cars dented / pushed, nothing is blown up
    const hv = havoc;
    this.havoc = hv ? {
      traffic: hv.traffic, crowd: hv.crowd,
      blast: (pos, r, dmg, force) => hv.blast(pos, r * 0.6, Math.min(dmg, 6), force * 0.55),
    } : null;
    this.stats = { smashed: 0, landings: 0, throws: 0 };
    this.ignored = new Map();
    this.smashT = 0;
  }
  dispose() { this.vfx.dispose(); }

  // ----- Hulk's choices (see hulk.js _decide)
  pickTarget(h) {
    let best = null, bs = -Infinity;
    const C = _list; C.length = 0;
    for (const e of this.inv.enemies.list) {
      if (!isCriminal(e) || !this.foeOk(e) || (this.ignored.get(e) || 0) > performance.now()) continue;
      const d = e.position.distanceTo(h.pos);
      if (d > 190) continue;
      let s = 100 - d * 0.4 - (this.brain.claimPenalty?.(e) || 0);   // co-op: a foe another hero already works on
      if (e === h.target) s += 25;
      if (h.grounded && Math.hypot(e.position.x - h.pos.x, e.position.z - h.pos.z) < 8 * HS) s += 60;
      if (s > bs) { bs = s; best = e; }
      C.push(e);
    }
    if (!best) return null;
    const center = new THREE.Vector3();
    let count = 0;
    for (const e of C) if (e.position.distanceTo(best.position) < 22) { center.add(e.position); count++; }
    if (count) center.divideScalar(count); else center.copy(best.position);
    center.y = best.position.y;
    return { unit: best, count, center };
  }
  ignore(e, secs) { this.ignored.set(e, performance.now() + secs * 1000); }
  idleGoal() { return this.brain.goalFor(); }

  throwTarget(h, hand, held) {
    const f = h.fwd(_v1).clone();
    let best = null, bs = -Infinity;
    for (const u of this.inv.enemies.list) {
      if (u === held || !isCriminal(u)) continue;
      const d = _v2.copy(u.position).sub(hand), dist = d.length();
      if (dist < 14 || dist > 90) continue;
      const s = d.normalize().dot(f) * 2 - dist / 100;
      if (s > bs) { bs = s; best = u; }
    }
    this.stats.throws++;
    if (best && bs > 0.4) return best.position.clone();
    const dir = f.setY(0.1).normalize(), W = this.inv.world;
    const t = W.raycast(hand, dir, 60, 2);
    return hand.clone().addScaledVector(dir, Math.min(40, t !== null ? Math.max(8, t - 3) : 40));
  }

  telegraph() { /* criminals do not dodge */ }
  onAttack() {}
  onLanded(h, k) {
    this.stats.landings++;
    this.brain.onLanded?.(h, k);
    // localised obstacles: parked cars right under the landing are smashed aside (rate-limited, never moving traffic)
    const hv = this.havoc;
    if (!hv || k < 0.45 || this.smashT > performance.now() - 5000) return;
    let n = 0;
    for (const v of hv.traffic.sphere(h.pos, 7 * HS, _list)) {
      if (v.kind !== 'parked' || v.destroyed) continue;
      const c = hv.traffic.center(v, _v1);
      _v2.copy(c).sub(h.pos).setY(0).normalize().multiplyScalar(9 * k).setY(4 * k);
      hv.traffic.damage(v, 40, c.clone(), _v2, 'blast');
      this.stats.smashed++;
      if (++n >= 2) break;
    }
    if (n) this.smashT = performance.now();
  }
}

export class RoamHulk extends Hulk {
  constructor(front) {
    super(front);
    this.idleFails = 0;
    this.thrown = [];     // criminals in ballistic flight { u, v, t }
  }

  // ----- foes: criminals of live events
  units(out = []) {
    out.length = 0;
    for (const e of this.enemies.list) if (isCriminal(e) && e !== this.held) { if (!e.vel) e.vel = new THREE.Vector3(); out.push(e); }
    return out;
  }
  get gate() { return this.front.gate; }

  // one criminal takes a blow: gated damage (never below the floor), thrown along `impulse`, stunned
  hitUnit(u, impulse, why = 'hit', dmg = 999) {
    if (!isCriminal(u)) return;
    if (!u.vel) u.vel = new THREE.Vector3();
    const at = u.position.clone();
    this.stats.hits++;
    this.stats.attacks[why] = (this.stats.attacks[why] || 0) + 1;
    const g = this.gate, was = g.on;
    g.on = true;
    try { u.takeDamage?.(dmg, at.clone().sub(_v3.copy(impulse).normalize())); } finally { g.on = was; }
    if (!u.alive) this.stats.kills++;      // (the gate keeps this at zero)
    const v = u.vel.copy(impulse);
    const sp = Math.hypot(v.x, v.z);
    if (sp > 34) { v.x *= 34 / sp; v.z *= 34 / sp; }   // a throw across a block, not across the city
    v.y = Math.min(v.y, 22);
    u.stun = Math.max(u.stun || 0, 2.5);
    u.knockV?.set(0, 0, 0);
    hsfx.punch(at, Math.min(1, impulse.length() / 60));
    this.fx.burst(at, 10, { speed: 20, color: new THREE.Color(1, 0.7, 0.35), size: 1.4, lifetime: 0.35, gravity: 18 });
    this.fx.flash(at, 0xffc890, 0.7, 0.1);
    this.track(u, why);
  }
  track(u, why) {
    const i = this.thrown.findIndex((f) => f.u === u);
    if (i >= 0) this.thrown.splice(i, 1);
    if (this.thrown.length >= 8) this.thrown.shift();
    this.thrown.push({ u, t: 0, why, spin: R(-6, 6) });
  }
  release() { super.release(); this.thrown.length = 0; }

  // thrown criminals: gravity arc, stop at any solid / the street, land stunned
  _updateFlying(dt) {
    const W = this.world;
    for (let i = this.thrown.length - 1; i >= 0; i--) {
      const F = this.thrown[i], u = F.u;
      F.t += dt;
      if (!u.alive && u.group?.visible === false || F.t > 5) { this.thrown.splice(i, 1); continue; }
      u.stun = Math.max(u.stun || 0, 0.6);
      const p = u.position;
      u.vel.y -= GRAV * dt;
      _v1.copy(p).addScaledVector(u.vel, dt);
      if (W.pointInSolid(_v1)) { u.vel.x *= -0.15; u.vel.z *= -0.15; if (u.vel.y > 0) u.vel.y = 0; }
      else p.copy(_v1);
      const gy = W.supportHeight(p.x, p.z, p.y + 0.5, 0.3) + 1.1;
      u.group.rotation.z = F.spin * F.t * 0.6; u.group.rotation.x = F.spin * F.t * 0.3;
      if (p.y <= gy && u.vel.y < 0) {
        p.y = gy;
        const sp = u.vel.length();
        u.group.rotation.x = 0; u.group.rotation.z = 0;
        u.vel.set(0, 0, 0);
        if (sp > 10) {
          hsfx.bodyHit(p.clone(), Math.min(1, sp / 40));
          this.fx.dust?.(p.clone(), 0.6);
          // landing on another criminal: bowling, gated like everything else
          for (const o of this.units(_list)) {
            if (o === u || o.position.distanceToSquared(p) > 3.5 * 3.5) continue;
            this.hitUnit(o, _v2.copy(o.position).sub(p).setY(0).normalize().multiplyScalar(14).setY(7), 'chain', 25);
          }
          const g = this.gate, was = g.on; g.on = true;
          try { u.takeDamage?.(14, p.clone()); } finally { g.on = was; }
        }
        u.stun = Math.max(u.stun, 1.8);
        this.thrown.splice(i, 1);
      }
    }
  }

  // a foe he cannot reach (walled-in courtyard, no clear arc): after a few empty decisions leave it alone for a while
  _decide() {
    super._decide();
    if (this.mode === 'stand') {
      if (this.target && ++this.idleFails >= 5) { this.front.ignore(this.target, 25); this.target = null; this.idleFails = 0; }
    } else this.idleFails = 0;
  }

  // ----- no building damage
  _crater() { return null; }
  // a light tremor: never accumulates past 0.35 (the event Hulk adds up to a full jolt)
  _shake(at, radius, amount) {
    const p = this.enemies.player;
    if (!p) return;
    const d = p.position.distanceTo(at);
    if (d > radius) return;
    p.shake = Math.max(p.shake || 0, Math.min(0.35, amount * 0.6 * (1 - d / radius)));
  }

  // ----- no leaping punch (criminals have no velocity to lead); ground pound ('E') and the rest stay
  _planAirPunch() { return null; }

  // landing spots: street or low roofs only
  _planChase(goal, kind) {
    const from = this.pos, W = this.world;
    const d = _v1.copy(goal).sub(from).setY(0);
    const dist = d.length();
    const want = Math.min(dist, 170);
    const center = from.clone().addScaledVector(d.normalize(), Math.max(0, want - R(8, 20)));
    let spots = this.planner.spots(center, 45, from, { rMin: 12, rMax: 200 })
      .filter((s) => s.pos.y - W.groundHeight(s.pos.x, s.pos.z) <= 14 && !(s.kind === 'deck'));
    spots = spots.sort((a, b) => a.pos.distanceTo(center) - b.pos.distanceTo(center)).slice(0, 6);
    if (!spots.length && dist < 140) {   // a tight spot (alley, courtyard): look wider around the goal itself
      spots = this.planner.spots(goal, 70, from, { rMin: 6, rMax: 200 }).filter((s) => s.pos.y - W.groundHeight(s.pos.x, s.pos.z) <= 14 && s.kind !== 'deck')
        .sort((a, b) => a.pos.distanceTo(goal) - b.pos.distanceTo(goal)).slice(0, 6);
    }
    for (const s of spots) {
      const sol = this.planner.solve(from, s.pos);
      if (!sol) continue;
      const k = s.pos.y > from.y + 15 ? 'vertical' : s.pos.y < from.y - 15 ? 'descend' : dist > 90 ? 'long' : kind;
      return { spot: s, kind: k, apexY: sol.apex, solve: () => this.planner.solve(this.pos, s.pos, { apexExtra: sol.apex - Math.max(this.pos.y, s.pos.y), check: false }) };
    }
    return null;
  }
  _planSlam(pick) {
    const c = pick.center, from = this.pos, W = this.world;
    let spots = this.planner.spots(c, 16, from, { rMin: 6, rMax: 160, roofs: false });
    spots = spots.filter((s) => s.pos.y - W.groundHeight(s.pos.x, s.pos.z) <= 14).sort((a, b) => a.pos.distanceTo(c) - b.pos.distanceTo(c)).slice(0, 5);
    for (const s of spots) {
      const sol = this.planner.solve(from, s.pos, { apexExtra: THREE.MathUtils.clamp(c.y - Math.max(from.y, s.pos.y) + 8, 10, 40) });
      if (!sol) continue;
      return { spot: s, kind: 'slam', attack: 'E', target: pick.unit, apexY: sol.apex,
        solve: () => this.planner.solve(this.pos, s.pos, { apexExtra: sol.apex - Math.max(this.pos.y, s.pos.y), check: false }) };
    }
    return null;
  }

  // ----- pooled lifecycle (the model is built once and reused)
  appear(pos, yaw) {
    this.place(pos, yaw);
    this.decideT = R(0.6, 1.4); this.target = null; this.held = null; this.thrown.length = 0; this.plan = null;
    this.standRoof = null;
  }
  vanish() {
    if (this.held) { this.held.stun = 0; this.held = null; }
    for (const f of this.thrown) { f.u.group.rotation.x = f.u.group.rotation.z = 0; }
    this.thrown.length = 0; this.plan = null;
    this.mode = 'hidden';
    this.model.root.visible = false;
    this.front.vfx.setTarget(null);
    this.front.vfx.setAlly(null, null, false);
  }
  dispose() {
    this.vanish();
    super.dispose();
  }
}

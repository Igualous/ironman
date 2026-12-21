// ---------------------------------------------------------------------------
// Shared base of the hostile heroes (W4): one engagement lifecycle for Black
// Widow, Hawkeye, Hulk and Thor.
//   off -> enter (arrival, invulnerable-ish) -> fight -> down (defeated: knocked
//   out, "extracted") -> cool (cooldown, may return while the level persists)
//   fight -> exit (level dropped / demob: leave the scene) -> off
// Every unit owns a `wrap` entry that lives in the SHARED enemies.list while it
// is on stage (registered through sys.register, so friendly heroes ignore it
// and the player's hits become crimes). The wrapper has real hp and NEVER dies
// through enemies._damage: at 0 hp the hero is extracted instead.
// ---------------------------------------------------------------------------
import * as THREE from 'three';

export const rnd = (a, b) => a + Math.random() * (b - a);
export const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class UnitBase {
  constructor(F, id, label, maxHp, { radius = 1.2, cool = 45 } = {}) {
    this.F = F; this.id = id; this.label = label;
    this.maxHp = maxHp; this.hp = maxHp;
    this.state = 'off'; this.t = 0; this.coolT = 0; this.coolFor = cool;
    this.seeT = 0; this.sees = false; this.hitT = -9; this.dmgMul = 1; this.rage = 0;
    this.deaths = 0; this.spawns = 0;
    this.wrap = {
      alive: false, kind: id, label, hero: true, pool: 'hero', health: maxHp, maxHealth: maxHp, radius,
      position: new THREE.Vector3(), vel: new THREE.Vector3(),
      takeDamage: (a, p) => this.onHit(a, p),
      knock: () => {},
    };
  }
  get active() { return this.state !== 'off' && this.state !== 'cool'; }
  get fighting() { return this.state === 'fight'; }
  get pos() { return this.wrap.position; }       // body centre (aim point for the player's weapons)

  // ---- registration in the shared enemies list
  _register() {
    this.reg = true;
    this.hp = this.maxHp; this.wrap.health = this.maxHp; this.wrap.alive = true;
    this.F.sys.register(this.wrap, { faction: 'hero', kind: this.id, label: this.label });
  }
  _unregister() { this.wrap.alive = false; if (this.reg) { this.reg = false; this.F.sys.unregister(this.wrap); } }

  // damage taken from the player (scaled by the subclass through `armor`)
  onHit(a, p) {
    if (!this.wrap.alive || this.state === 'down' || this.state === 'off' || this.state === 'cool') return;
    if (this.state === 'enter' && this.t < 1.2) return;        // arrival frames: no free hits
    const d = a * (this.armor ?? 1);
    this.hp = Math.max(0, this.hp - d);
    this.wrap.health = this.hp;
    this.hitT = this.F.time;
    this.flinch?.(d, p);
    if (!this.enraged && this.hp < this.maxHp * 0.5 && this.canEnrage) { this.enraged = true; this.onEnrage?.(); }
    if (this.hp <= 0) this.defeat();
  }

  // defeated: not dead, extracted (teleport-out / retreat), cooldown then it may return
  defeat() {
    if (this.state === 'down') return;
    this.deaths++;
    this.state = 'down'; this.t = 0;
    this.wrap.alive = false;            // stops being a target while it retreats
    this.onDefeat?.();
    this.F.sys.radio?.(this.F.line(this.id, 'down'), this.label.toUpperCase());
  }

  // level dropped below the tier / demob: leave the scene gracefully
  leave(immediate = false) {
    if (this.state === 'off' || this.state === 'cool') return;
    if (immediate) { this.release(); return; }
    if (this.state === 'exit' || this.state === 'down') return;
    this.state = 'exit'; this.t = 0; this._unregisterSoft();
    this.onLeave?.();
  }
  _unregisterSoft() { this.wrap.alive = false; }

  release(cool = 0) {
    this._unregister();
    this.state = cool ? 'cool' : 'off'; this.coolT = cool; this.t = 0;
    this.enraged = false;
    this.onRelease?.();
  }

  // seen-by-this-unit test (throttled); reports to the core
  look(dt, range, air = true, from = null) {
    this.seeT -= dt;
    if (this.seeT <= 0) {
      this.seeT = 0.25;
      const F = this.F, pos = from || this.pos;
      const s = !F.player.dead && F.sys.canSee(pos, { range, air, fov: 6.3 });
      this.sees = !!s;
      if (s) F.sys.report(this.wrap, true);
    }
    return this.sees;
  }
}

// small helpers shared by the AI files -------------------------------------
const _v = new THREE.Vector3();
export function leadPoint(from, target, vel, speed, out = new THREE.Vector3()) {
  // predicted intercept for a projectile of `speed` (2 refinement steps)
  out.copy(target);
  for (let i = 0; i < 3; i++) {
    const t = from.distanceTo(out) / speed;
    out.copy(target).addScaledVector(vel, Math.min(t, 1.6));
  }
  return out;
}
export function groundY(world, p) { return world.groundHeight(p.x, p.z); }
export function hash01(n) { return Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1; }
void _v;

// roofs from the building colliders: a point on a flat top between minD and maxD of `c`, 12..maxH above the street
const _near = [];
export function roofSpots(world, c, minD, maxD, maxH = 170, out = []) {
  out.length = 0;
  world.solid.near(c.x - maxD, c.z - maxD, c.x + maxD, c.z + maxD, _near);
  for (const b of _near) {
    if (b.tag !== 'building') continue;
    const w = b.max.x - b.min.x, d = b.max.z - b.min.z, y = b.max.y;
    if (w < 7 || d < 7 || y < 12 || y > maxH) continue;
    const x = Math.min(b.max.x - 3, Math.max(b.min.x + 3, c.x)), z = Math.min(b.max.z - 3, Math.max(b.min.z + 3, c.z));
    const r = Math.hypot(x - c.x, z - c.z);
    if (r < minD * 0.6 || r > maxD) continue;
    if (world.supportHeight(x, z) > y + 0.5) continue;
    if (world.pointInSolid(_v.set(x, y + 1.0, z)) || world.pointInSolid(_v.set(x, y + 2.2, z))) continue;
    out.push(new THREE.Vector3(x, y, z));
  }
  return out;
}

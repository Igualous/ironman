import * as THREE from 'three';
import { SkyPortal } from '../../invasion/portal.js';
import { sfx as isfx } from '../../invasion/sfx.js';

// ---------------------------------------------------------------------------
// Skies: the invasion director for the city missions. It owns
//   * the sky portal (the Free Roam SkyPortal, opened over a chosen point) and
//     the blue wash it casts on the city (hemisphere light tint, no new lights)
//   * a Chitauri feeder: fliers pour out of the rift through the Free Roam
//     swarm (src/invasion/chitauri.js), ground troopers drop into the streets
//   * facade strikes through the Free Roam crater system (CityDamage) so the
//     avenues pick up persistent damage, smoke and debris
// ---------------------------------------------------------------------------
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3();
const R = (a, b) => a + Math.random() * (b - a);
const BLUE = new THREE.Color(0x3a78ff);

export class Skies {
  constructor(mission) {
    this.m = mission;
    this.inv = mission.inv;
    this.world = mission.world;
    this.portal = null;
    this.glow = 0;            // 0..1 portal wash on the city
    this.trickle = 0;         // fliers per second out of the rift (0 = off)
    this.maxFliers = 14;
    this.groundRate = 0;      // seconds between trooper drops (0 = off)
    this.strikeRate = 0;      // seconds between facade strikes (0 = off)
    this._tT = 0; this._gT = 0; this._sT = 0;
    this.center = new THREE.Vector3();
    this.role = 'hunter';
    this.maxHeavy = 2;
    this.smoke = [];
  }

  open(center, radius = 170, { quick = false } = {}) {
    this.center.copy(center);
    this.portal = new SkyPortal(this.m.scene, center, radius);
    if (quick) { this.portal.t = 3.2; }
    isfx.portal?.(center.clone());
    this.glowTarget = 1;
    this.m.owned.push(this.portal.group);
  }
  close() { this.portal?.close(); this.glowTarget = 0; isfx.portal?.(this.center.clone(), true); }

  // launch one flier out of the rift rim toward the player's district
  launch(role = this.role) {
    const sw = this.inv.swarm;
    const a = Math.random() * 6.283, r = this.portal ? this.portal.radius * R(0.1, 0.8) : 60;
    const pos = _v.set(this.center.x + Math.cos(a) * r, this.center.y - 8, this.center.z + Math.sin(a) * r);
    const goal = this.m.suit ? this.m.suit.position : _w.set(0, 100, 0);
    const vel = _n.copy(goal).sub(pos).normalize().multiplyScalar(38);
    const u = sw.spawn(pos.clone(), vel.clone(), role);
    if (u) isfx.deploy?.(pos.clone());
    return u;
  }

  fliers() { return this.inv.swarm.activeCount; }

  // blast a facade near `around` (persistent crater + debris + smoke) via CityDamage
  strike(around, rMin = 40, rMax = 130, radius = R(5, 12)) {
    const W = this.world, near = [];
    const a = Math.random() * 6.283, d = R(rMin, rMax);
    const cx = around.x + Math.cos(a) * d, cz = around.z + Math.sin(a) * d;
    W.solid.near(cx - 45, cz - 45, cx + 45, cz + 45, near);
    const tall = near.filter((c) => c.tag === 'building' && c.max.y > 25 && c.max.x - c.min.x > 8);
    if (!tall.length) return false;
    const c = tall[Math.floor(Math.random() * tall.length)];
    const ax = Math.abs(around.x - (c.min.x + c.max.x) / 2) > Math.abs(around.z - (c.min.z + c.max.z) / 2);
    const s = ax ? Math.sign(around.x - (c.min.x + c.max.x) / 2) : Math.sign(around.z - (c.min.z + c.max.z) / 2);
    const y = R(10, Math.min(c.max.y - 4, 70));
    const p = ax ? new THREE.Vector3(s > 0 ? c.max.x : c.min.x, y, R(c.min.z + 2, c.max.z - 2)) : new THREE.Vector3(R(c.min.x + 2, c.max.x - 2), y, s > 0 ? c.max.z : c.min.z);
    const n = ax ? new THREE.Vector3(s, 0, 0) : new THREE.Vector3(0, 0, s);
    this.inv.damage.impact(p, n, c, radius, n.clone().multiplyScalar(14), {});
    this.m.fx.explosion?.(p.clone().addScaledVector(n, 3), radius / 8, radius > 9);
    this.m.free.havoc?.blast?.(new THREE.Vector3(p.x, W.groundHeight(p.x, p.z), p.z), 40, 1);
    isfx.crash?.(p.clone(), 0.8);
    return true;
  }

  update(dt) {
    const P = this.portal;
    if (P) {
      P.update(dt);
      if (P.done) { P.dispose(); this.portal = null; }
    }
    // wash the city with portal light (hemisphere tint; no extra shader lights)
    this.glow += ((this.glowTarget || 0) * (P ? Math.min(1, P.open) : 0) - this.glow) * Math.min(1, dt * 1.5);
    const env = this.m.env;
    if (this.glow > 0.01) {
      env.hemi.color.lerp(BLUE, this.glow * 0.5);
      env.hemi.intensity += this.glow * 0.45;
    }
    if (P && P.state === 'open') {
      if (this.trickle > 0) {
        this._tT -= dt;
        if (this._tT <= 0) { this._tT = 1 / this.trickle * R(0.7, 1.3); if (this.fliers() < this.maxFliers) this.launch(); }
      }
    }
    if (this.groundRate > 0 && this.m.battle?.ground) {
      this._gT -= dt;
      const G = this.m.battle.ground;
      if (this._gT <= 0) {
        this._gT = this.groundRate * R(0.7, 1.3);
        const heavy = G.heavyCount < this.maxHeavy && Math.random() < 0.18;
        const spot = G.spotAround(this.m.suit.position, 35, 85);
        if (spot) G.spawn(spot, !!heavy);
      }
    }
    if (this.strikeRate > 0) {
      this._sT -= dt;
      if (this._sT <= 0) { this._sT = this.strikeRate * R(0.6, 1.4); this.strike(this.m.suit.position); }
    }
    if (this.m.free.traffic) this.m.free.traffic.alarm = this.strikeRate > 0 || this.trickle > 0 ? 1 : 0;
  }

  dispose() { if (this.m.free.traffic) this.m.free.traffic.alarm = 0; }
}

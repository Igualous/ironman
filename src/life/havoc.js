import * as THREE from 'three';
import { audio } from '../audio.js';

const _d = new THREE.Vector3(), _p = new THREE.Vector3(), _j = new THREE.Vector3();
const _list = [];
const _n = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Havoc: one place where the suit's weapons and body meet the living city.
// The weapon system asks it what a shot hits (cars, pedestrians), and it
// turns hits, blasts, punches and fly-through collisions into vehicle
// damage/impulses and pedestrian reactions. Explosions are queued and
// applied next frame so chain reactions never recurse.
// ---------------------------------------------------------------------------
export class Havoc {
  constructor({ traffic, crowd, fx, hud }) {
    this.traffic = traffic;
    this.crowd = crowd;
    this.fx = fx;
    this.hud = hud;
    this.blasts = [];
    this.enabled = true;
  }

  // nearest civilian target along a ray: { t, kind: 'car'|'ped', v|p }
  raycast(origin, dir, maxT) {
    if (!this.enabled) return null;
    const c = this.traffic.raycast(origin, dir, maxT);
    const p = this.crowd.raycast(origin, dir, c ? c.t : maxT);
    if (p) return { t: p.t, kind: 'ped', p: p.p };
    if (c) return { t: c.t, kind: 'car', v: c.v };
    return null;
  }

  // a projectile moved prev -> cur this frame; returns the hit point or null
  segment(prev, cur, damage, force = 5) {
    const len = _d.copy(cur).sub(prev).length();
    if (len < 1e-4) return null;
    _d.divideScalar(len);
    const h = this.raycast(prev, _d, len);
    if (!h) return null;
    const at = prev.clone().addScaledVector(_d, h.t);
    this.hit(h, at, _d, damage, force);
    return at;
  }

  hit(h, at, dir, damage, force, src = 'hit') {
    if (h.kind === 'car') {
      this.traffic.damage(h.v, damage, at, _j.copy(dir).multiplyScalar(force).setY(Math.max(0.5, dir.y * force + force * 0.15)), src);
    } else {
      this.crowd.knock(h.p, at.clone().addScaledVector(dir, -1), Math.max(4, force));
      this.fx.dust?.(h.p.pos.clone(), 0.35);
      audio.impact?.(at);
    }
    this.hud?.hitmarker?.();
  }

  // continuous beam: damage per second at whatever the beam touches
  beam(h, at, dir, dps, dt) {
    if (h.kind === 'car') {
      this.traffic.damage(h.v, dps * dt, at, _j.copy(dir).multiplyScalar(14 * dt), 'beam');
      if (Math.random() < dt * 12) this.fx.sparks(at.clone(), new THREE.Color(1, 0.75, 0.4));
    } else if (h.p.down <= 0) {
      this.crowd.knock(h.p, at.clone().addScaledVector(dir, -1), 7);
    }
  }

  // radial blast (missiles, explosions); applied next frame
  blast(pos, radius, damage, force = 16) {
    if (this.blasts.length < 24) this.blasts.push({ pos: pos.clone(), radius, damage, force });
  }

  // fist strike in front of the suit
  punch(pos, dir, strength) {
    let n = 0;
    for (const v of this.traffic.sphere(pos, 1.2, _list)) {
      this.traffic.damage(v, 30 * strength, pos, _j.copy(dir).multiplyScalar(14 * strength).setY(3));
      n++;
    }
    for (const p of this.crowd.peds) {
      if (p.down > 0) continue;
      if (Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z) < 1.6 && Math.abs(p.pos.y + 1 - pos.y) < 1.6) { this.crowd.knock(p, pos.clone().addScaledVector(dir, -1), 6); n++; }
    }
    return n;
  }

  // gunfire noise: people nearby bolt
  shot(from, impact) {
    this.crowd.addDanger(from, 26, 3.5);
    if (impact) this.crowd.addDanger(impact, 22, 4);
  }

  // the suit itself slamming through traffic or a crowd
  ram(player, dt) {
    if (player.dead || player.indoors) return;
    const sp = player.speed;
    if (sp < 14) return;
    const P = player.position, s = player.def.stats.scale;
    _p.set(P.x, P.y + 0.9 * s, P.z);
    // vehicle contact itself (any speed) lives in Player._collideVehicles → Traffic.playerContact; here only the show
    const hit = this.traffic.playerHit;
    if (hit && hit.fresh) {
      hit.fresh = false;
      if (hit.into >= 6) {
        const k = Math.min(1, sp / 120);
        player.shake = Math.min(1, player.shake + 0.3 + k * 0.5);
        this.fx.ring(_p.clone(), new THREE.Color(1, 0.8, 0.5), 3 + k * 5, 0.35);
        this.crowd.addDanger(P, 40, 5);
      }
    }
    if (P.y < 8) {
      for (const p of this.crowd.peds) {
        if (p.down > 0) continue;
        const dx = p.pos.x - P.x, dz = p.pos.z - P.z;
        if (dx * dx + dz * dz < (1.1 * s) ** 2 && P.y - p.pos.y < 2) this.crowd.knock(p, P, 5 + sp * 0.05);
      }
    }
    void dt;
  }

  update(dt, player) {
    this.traffic.refreshNear(player.position);
    for (const v of this.traffic.near) if (v.ramCd > 0) v.ramCd -= dt;
    this.ram(player, dt);
    if (this.traffic.playerHit) this.traffic.playerHit.fresh = false;
    const list = this.blasts.splice(0, this.blasts.length);
    for (const b of list) {
      for (const v of this.traffic.sphere(b.pos, b.radius, _list)) {
        const c = this.traffic.center(v, _p);
        const d = Math.max(0.5, c.distanceTo(b.pos) - v.len * 0.3);
        const k = Math.max(0, 1 - d / b.radius);
        if (k <= 0) continue;
        _j.copy(c).sub(b.pos).setY(0).normalize().multiplyScalar(b.force * k).setY(b.force * k * 0.6);
        this.traffic.damage(v, b.damage * k, c.clone(), _j, 'blast');
      }
      this.crowd.blast(b.pos, b.radius * 0.7, 9);
    }
  }
}

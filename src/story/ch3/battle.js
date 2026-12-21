import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Battle: the shared combat layer of the Chapter 3 city missions.
//   * bolts   pooled energy projectiles (Chitauri fire, Widow's pistols,
//             Hawkeye's arrows, Loki's scepter) with team-aware hits
//   * zaps    lightning bolts (Thor's call, Loki's scepter arcs), they light up
//             the street through the shared FX light pool
//   * rings   expanding shockwaves (hammer slams, Hulk landings)
//   * foes    everything hostile = Free Roam enemies.list (Chitauri swarm,
//             Leviathan, story targets) + the ground Chitauri of ch3/chitauri.js
// Allies and foes talk to each other only through this object.
// ---------------------------------------------------------------------------
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
const Z = new THREE.Vector3(0, 0, 1);
const _m4 = new THREE.Matrix4(), _s = new THREE.Vector3();

export class Battle {
  constructor(mission) {
    this.m = mission;
    this.scene = mission.scene;
    this.fx = mission.fx;
    this.world = mission.world;
    this.allies = [];
    this.ground = null;          // GroundChitauri manager (optional)
    this.civilianFear = 0;
    // ---- bolt pool (instanced stretched boxes) ----
    const N = 200;
    this.N = N;
    this.bolts = [];
    const geo = new THREE.BoxGeometry(0.16, 0.16, 1.7);
    const bm = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false });
    this.boltMesh = new THREE.InstancedMesh(geo, bm, N);
    this.boltMesh.frustumCulled = false;
    this.boltMesh.count = 0;
    this.boltMesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.scene.add(this.boltMesh);
    for (let i = 0; i < N; i++) this.bolts.push({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, dmg: 0, team: 'foe', color: new THREE.Color(), r: 1.4, boom: 0, size: 1 });
    // ---- zaps (lightning lines) ----
    this.zaps = [];
    const zm = new THREE.LineBasicMaterial({ color: 0xbfe4ff, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false });
    for (let i = 0; i < 14; i++) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(18 * 3), 3));
      const l = new THREE.Line(g, zm.clone());
      l.frustumCulled = false; l.visible = false;
      this.scene.add(l);
      this.zaps.push({ line: l, life: 0 });
    }
    // ---- rings ----
    this.rings = [];
    const rg = new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < 8; i++) {
      const r = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false }));
      r.visible = false; r.frustumCulled = false;
      this.scene.add(r);
      this.rings.push({ mesh: r, t: 9, dur: 0.6, R: 10 });
    }
    this.owned = [this.boltMesh, ...this.zaps.map((z) => z.line), ...this.rings.map((r) => r.mesh)];
    this.onFoeKilled = null;
  }

  dispose() {
    for (const o of this.owned) o.removeFromParent();
    this.ground?.dispose();
    for (const a of this.allies) a.dispose?.();
  }

  // -------------------------------------------------------------- queries
  get player() { return this.m.suit; }
  foes() { return this.m.enemies.list; }
  // nearest living foe to `pos` within range; filter(e) optional
  nearestFoe(pos, range = 120, filter = null, vertical = 1) {
    let best = null, bd = range * range;
    for (const e of this.m.enemies.list) {
      if (!e.alive || e.ally || e.noAlly || (filter && !filter(e))) continue;
      const dx = e.position.x - pos.x, dz = e.position.z - pos.z, dy = (e.position.y - pos.y) * vertical;
      const d = dx * dx + dz * dz + dy * dy;
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  // foes within r of pos
  foesNear(pos, r, out = []) {
    out.length = 0;
    for (const e of this.m.enemies.list) if (e.alive && !e.ally && e.position.distanceToSquared(pos) < (r + (e.radius || 1)) ** 2) out.push(e);
    return out;
  }

  // -------------------------------------------------------------- effects
  bolt(from, dir, speed, dmg, team = 'foe', color = 0xff7a30, { life = 3.2, size = 1, boom = 0 } = {}) {
    const b = this.bolts.find((x) => !x.on);
    if (!b) return null;
    b.on = true; b.p.copy(from); b.v.copy(dir).normalize().multiplyScalar(speed);
    b.life = life; b.dmg = dmg; b.team = team; b.color.set(color); b.size = size; b.boom = boom;
    b.r = 1.1 + size * 0.5;
    return b;
  }

  zap(a, b, color = 0xbfe4ff, life = 0.2, jag = 1.6) {
    const z = this.zaps.find((x) => x.life <= 0);
    if (!z) return;
    z.life = z.max = life;
    z.line.material.color.set(color);
    const p = z.line.geometry.attributes.position;
    const n = 18, len = a.distanceTo(b);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), s = i === 0 || i === n - 1 ? 0 : jag * Math.min(1, len / 40);
      p.setXYZ(i, a.x + (b.x - a.x) * t + (Math.random() - 0.5) * s, a.y + (b.y - a.y) * t + (Math.random() - 0.5) * s, a.z + (b.z - a.z) * t + (Math.random() - 0.5) * s);
    }
    p.needsUpdate = true;
    z.line.visible = true;
    this.fx.flash?.(_w.copy(b), color, 2.4, 0.16);
  }

  ring(pos, R = 14, color = 0xffd890, dur = 0.7) {
    const r = this.rings.find((x) => x.t >= x.dur) || this.rings[0];
    r.t = 0; r.dur = dur; r.R = R;
    r.mesh.position.copy(pos);
    r.mesh.material.color.set(color);
    r.mesh.visible = true;
  }

  // area damage: foes take dmg falling off to 40%, are shoved and tumbled
  shock(pos, R, dmg, push = 18, { ring = true, color = 0xffd890, player = false } = {}) {
    if (ring) this.ring(pos, R, color);
    this.fx.sparks?.(pos.clone().setY(pos.y + 0.4), new THREE.Color(color));
    for (const e of this.m.enemies.list) {
      if (!e.alive || e.ally || e.noAlly) continue;
      const d = e.position.distanceTo(pos);
      if (d > R + (e.radius || 1)) continue;
      const k = 1 - 0.6 * Math.min(1, d / R);
      e.takeDamage?.(dmg * k, e.position);
      if (e.knock) e.knock(_v.copy(e.position).sub(pos).setY(0.5).normalize(), push * k, 'shock');
      else if (e.vel) e.vel.addScaledVector(_v.copy(e.position).sub(pos).setY(0.4).normalize(), push * k);
    }
    this.m.cine?.shake?.(0.25);
    if (player) { const s = this.player; if (s && s.position.distanceTo(pos) < R) s.takeDamage(dmg * 0.5); }
  }

  // -------------------------------------------------------------- frame
  update(dt) {
    this.ground?.update(dt, this);
    for (const a of this.allies) a.update(dt, this);
    // bolts
    const P = this.player;
    const pp = P && P.position;
    let n = 0;
    const mesh = this.boltMesh;
    for (const b of this.bolts) {
      if (!b.on) continue;
      b.life -= dt;
      const steps = Math.max(1, Math.ceil(b.v.length() * dt / 3));
      let dead = b.life <= 0;
      for (let s = 0; s < steps && !dead; s++) {
        b.p.addScaledVector(b.v, dt / steps);
        if (b.p.y < this.world.groundHeight(b.p.x, b.p.z) || this.world.pointInSolid(b.p)) { dead = true; this._boltBurst(b, true); break; }
        if (b.team === 'foe') {
          if (pp && !P.cineInvuln && b.p.distanceToSquared(_v.copy(pp).setY(pp.y + 0.6)) < (b.r + 1.2) ** 2) { P.takeDamage(b.dmg, b.p); dead = true; this._boltBurst(b); break; }
          for (const a of this.allies) {
            if (!a.hitable || a.hp <= 0) continue;
            if (b.p.distanceToSquared(_v.copy(a.hero.position).setY(a.hero.position.y + 1.1 * a.hero.def.height)) < (b.r + 0.6) ** 2) { a.hurt(b.dmg, b.p); dead = true; this._boltBurst(b); break; }
          }
        } else {
          for (const e of this.m.enemies.list) {
            if (!e.alive || e.ally || e.noAlly) continue;
            const r = (e.radius || 1.2) + b.size * 0.4;
            if (b.p.distanceToSquared(e.position) < r * r && !(e.parts && !this._partHit(e, b.p))) {
              e.takeDamage?.(b.dmg, b.p); dead = true; this._boltBurst(b); break;
            }
          }
        }
        if (dead) break;
      }
      if (dead) { b.on = false; continue; }
      if (n < this.N) {
        _q.setFromUnitVectors(Z, _w.copy(b.v).normalize());
        mesh.setMatrixAt(n, _m4.compose(b.p, _q, _s.set(b.size, b.size, 1 + b.size * 0.3)));
        mesh.setColorAt(n, b.color);
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // zaps
    for (const z of this.zaps) {
      if (z.life <= 0) continue;
      z.life -= dt;
      z.line.material.opacity = Math.max(0, z.life / z.max) * 1.2;
      if (z.life <= 0) z.line.visible = false;
    }
    // rings
    for (const r of this.rings) {
      if (r.t >= r.dur) { r.mesh.visible = false; continue; }
      r.t += dt;
      const k = r.t / r.dur;
      r.mesh.scale.setScalar(1 + (r.R - 1) * (1 - (1 - k) ** 2));
      r.mesh.material.opacity = (1 - k) * 0.8;
    }
  }

  _partHit(e, p) {
    for (const part of e.parts) if (p.distanceTo(part.center) < part.r) return true;
    return false;
  }

  _boltBurst(b, wall = false) {
    this.fx.sparks?.(b.p.clone(), b.color);
    if (b.boom) {
      this.fx.explosion?.(b.p.clone(), b.boom, false);
      this.shock(b.p, b.boom * 7, b.dmg * 1.5, 12, { ring: true, color: b.color.getHex() });
    } else if (!wall && Math.random() < 0.3) this.fx.flash?.(b.p, b.color.getHex(), 1.2, 0.08);
  }
}

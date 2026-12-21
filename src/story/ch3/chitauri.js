import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { superEllipsoid } from '../../armor/geom.js';

// ---------------------------------------------------------------------------
// Ground Chitauri: the infantry classes that complement the Free Roam swarm
// (src/invasion/chitauri.js, flying units).
//   trooper   2.0 m, fast, 60 hp, rifle bursts, flanks and strafes
//   heavy     3.1 m, slow, 420 hp, plated, shoulder cannon (explosive rounds)
// Procedural model: scaled alien armour (dark bronze + violet), a swept
// skull-helm with blue slit eyes, energy staff / cannon. Units register in the
// Free Roam enemies.list so every weapon of the suit (and every ally) hits them.
// ---------------------------------------------------------------------------
const R = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();

let ASSETS = null;
function assets() {
  if (ASSETS) return ASSETS;
  const armor = new THREE.MeshStandardMaterial({ color: 0x2c2a36, roughness: 0.42, metalness: 0.85 });
  const plate = new THREE.MeshStandardMaterial({ color: 0x4a3f3a, roughness: 0.5, metalness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0x3a3e4a, roughness: 0.7, metalness: 0.2 });
  const glow = new THREE.MeshStandardMaterial({ color: 0x40b0ff, emissive: 0x40b0ff, emissiveIntensity: 3.2, roughness: 0.3 });
  const E = (rx, ry, rz, e = 0.6, x = 0, y = 0, z = 0) => superEllipsoid(rx, ry, rz, e, e, 14, 10).translate(x, y, z);
  const merge = (list) => mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; }));
  // torso + head + shoulders as one piece (y up, feet at 0, facing -z)
  const torso = merge([
    E(0.27, 0.34, 0.2, 0.55, 0, 1.18, 0),                    // chest
    E(0.2, 0.16, 0.17, 0.6, 0, 0.86, 0),                     // abdomen
    E(0.13, 0.19, 0.17, 0.7, 0, 1.68, -0.02),                // skull
    E(0.07, 0.14, 0.2, 0.7, 0, 1.64, -0.16).rotateX(0.2),     // muzzle ridge
    E(0.16, 0.06, 0.2, 0.8, 0, 1.84, 0.04).rotateX(-0.35),    // crest
    E(0.14, 0.1, 0.16, 0.6, -0.34, 1.42, 0), E(0.14, 0.1, 0.16, 0.6, 0.34, 1.42, 0),   // pauldrons
    E(0.1, 0.12, 0.05, 0.7, 0, 1.2, -0.17),                  // breast plate
  ]);
  const eyes = merge([new THREE.BoxGeometry(0.05, 0.016, 0.02).translate(-0.065, 1.69, -0.2), new THREE.BoxGeometry(0.05, 0.016, 0.02).translate(0.065, 1.69, -0.2),
    new THREE.BoxGeometry(0.06, 0.05, 0.01).translate(0, 1.2, -0.215)]);
  const limbU = merge([E(0.075, 0.2, 0.075, 0.7, 0, -0.18, 0)]);
  const limbL = merge([E(0.065, 0.2, 0.065, 0.7, 0, -0.18, 0), E(0.08, 0.06, 0.09, 0.6, 0, -0.38, 0)]);
  const leg = merge([E(0.11, 0.26, 0.11, 0.7, 0, -0.26, 0), E(0.08, 0.26, 0.08, 0.7, 0, -0.62, 0.05).rotateX(-0.15), E(0.09, 0.05, 0.16, 0.6, 0, -0.9, -0.05)]);
  const staff = merge([new THREE.CylinderGeometry(0.022, 0.022, 1.5, 8).rotateX(Math.PI / 2).translate(0, 0, -0.3), E(0.06, 0.06, 0.18, 0.7, 0, 0, -1.0)]);
  const staffTip = new THREE.SphereGeometry(0.05, 10, 8).translate(0, 0, -1.2);
  ASSETS = { armor, plate, skin, glow, torso, eyes, limbU, limbL, leg, staff, staffTip, boltPos: new THREE.Vector3(0, 0, -1.25) };
  return ASSETS;
}

function build(kind) {
  const A = assets();
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const add = (parent, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  add(body, A.torso, A.armor);
  add(body, A.eyes, A.glow);
  const legs = [-1, 1].map((s) => { const g = new THREE.Group(); g.position.set(s * 0.14, 0.95, 0); body.add(g); add(g, A.leg, A.plate); return g; });
  const arm = (s) => { const sh = new THREE.Group(); sh.position.set(s * 0.37, 1.46, 0); body.add(sh); add(sh, A.limbU, A.skin); const el = new THREE.Group(); el.position.set(0, -0.36, 0); sh.add(el); add(el, A.limbL, A.armor); return { sh, el }; };
  const armL = arm(-1), armR = arm(1);
  const weapon = new THREE.Group();
  add(weapon, A.staff, A.plate); add(weapon, A.staffTip, A.glow);
  armR.el.add(weapon); weapon.position.set(0, -0.38, 0);
  weapon.rotation.x = Math.PI / 2 - 0.2;
  if (kind === 'heavy') {
    // extra plating + a shoulder cannon
    add(body, superEllipsoid(0.36, 0.3, 0.26, 0.5, 0.5, 12, 8), A.plate, 0, 1.2, 0.02);
    const cannon = new THREE.Group();
    add(cannon, new THREE.CylinderGeometry(0.09, 0.11, 0.9, 10).rotateX(Math.PI / 2), A.armor, 0, 0, -0.3);
    add(cannon, new THREE.SphereGeometry(0.09, 10, 8), A.glow, 0, 0, -0.78);
    cannon.position.set(-0.46, 1.62, 0.1);
    body.add(cannon);
    root.userData.cannon = cannon;
  }
  root.userData = { ...root.userData, body, legs, armL, armR, weapon };
  return root;
}

// ---------------------------------------------------------------------------
export class GroundChitauri {
  constructor(mission, { max = 26 } = {}) {
    this.m = mission;
    this.world = mission.world;
    this.units = [];
    this.max = max;
    this.kills = 0;
    this.onKill = null;
    this.paused = false;
  }

  get count() { let n = 0; for (const u of this.units) if (u.alive) n++; return n; }
  get heavyCount() { let n = 0; for (const u of this.units) if (u.alive && u.heavy) n++; return n; }

  // drop one in at `pos` (street level); returns the unit or null at the cap
  spawn(pos, heavy = false) {
    if (this.count >= this.max) return null;
    const kind = heavy ? 'heavy' : 'trooper';
    const root = build(kind);
    const S = heavy ? 1.55 : 1;
    root.scale.setScalar(S);
    root.position.copy(pos);
    this.m.scene.add(root);
    const u = {
      kind: 'chitauriG', label: heavy ? 'CHITAURI HEAVY' : 'CHITAURI', heavy, root, alive: true, S,
      position: new THREE.Vector3(pos.x, pos.y + 1.2 * S, pos.z), vel: new THREE.Vector3(), radius: heavy ? 1.9 : 1.1,
      health: heavy ? 420 : 60, maxHealth: heavy ? 420 : 60,
      yaw: Math.random() * 6.28, phase: Math.random() * 10, speed: heavy ? 3.2 : 5.5,
      fireT: R(2.5, 5), burst: 0, strafe: Math.random() < 0.5 ? -1 : 1, strafeT: R(1, 3), state: 'drop', t: 0, stagger: 0, dieT: 0, fall: 1,
      goal: null, hold: R(16, 30),
    };
    u.takeDamage = (amt, hit) => this.damage(u, amt, hit);
    u.knock = (dir, pw = 1, why) => { u.vel.addScaledVector(dir, 6 + pw * 0.4); u.vel.y += 3 + pw * 0.1; u.stagger = Math.max(u.stagger, why === 'melee' ? 0.7 : 0.4); };
    u.onHit = null;
    // arrival: a flash of blue and a beam from the sky
    this.m.fx.flash?.(u.position, 0x58b8ff, 2.5, 0.35);
    u.root.position.y += 40; u.state = 'drop';
    this.units.push(u);
    this.m.enemies.list.push(u);
    return u;
  }

  damage(u, amt, hit) {
    if (!u.alive) return;
    u.health -= amt;
    if (hit) this.m.fx.sparks?.(hit.clone(), new THREE.Color(0.6, 0.8, 1));
    u.hurtT = 0.15;
    if (u.health <= 0) this.kill(u, hit);
  }

  kill(u, hit) {
    u.alive = false; u.state = 'dying'; u.dieT = 0;
    this.kills++;
    this.m.fx.sparks?.(u.position.clone(), new THREE.Color(0.5, 0.8, 1));
    this.m.fx.flash?.(u.position, 0x58b8ff, 1.2, 0.14);
    if (hit) u.vel.addScaledVector(_d.copy(u.position).sub(hit).setY(0).normalize(), 5);
    u.vel.y += 2.5;
    if (u.heavy) this.m.fx.explosion?.(u.position.clone(), 1.3, false);
    this.onKill?.(u);
    this.m.enemies.onKill?.(u);
  }

  // a street-level spot around a centre, outside solids and off rooftops
  spotAround(c, rMin = 40, rMax = 90) {
    const W = this.world;
    for (let i = 0; i < 20; i++) {
      const a = Math.random() * 6.28, r = R(rMin, rMax);
      const x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r;
      const y = W.supportHeight(x, z);
      if (y > 3 || y < -1) continue;
      if (W.pointInSolid(_v.set(x, y + 1, z)) || W.pointInSolid(_v.set(x, y + 2.5, z))) continue;
      return new THREE.Vector3(x, y, z);
    }
    return null;
  }

  update(dt, B) {
    if (this.paused) return;
    const W = this.world;
    const P = B.player;
    const pp = P ? P.position : null;
    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i];
      const r = u.root, ud = r.userData;
      u.t += dt;
      if (u.state === 'dying') {
        u.dieT += dt;
        u.vel.y -= 22 * dt;
        u.position.addScaledVector(u.vel, dt);
        const gy = W.supportHeight(u.position.x, u.position.z, u.position.y);
        if (u.position.y < gy + 0.5) { u.position.y = gy + 0.5; u.vel.x *= 0.85; u.vel.z *= 0.85; u.vel.y = 0; }
        r.position.set(u.position.x, u.position.y - 0.5 * u.S, u.position.z);
        r.rotation.x = Math.min(1.5, u.dieT * 4) * -1; r.rotation.z = u.strafe * Math.min(0.4, u.dieT);
        if (u.dieT > 4) { r.scale.multiplyScalar(1 - dt * 2); }
        if (u.dieT > 5.2) { this._remove(u, i); }
        continue;
      }
      // ---- arrival drop ----
      if (u.state === 'drop') {
        r.position.y -= 70 * dt;
        const gy = W.supportHeight(r.position.x, r.position.z);
        if (r.position.y <= gy) { r.position.y = gy; u.state = 'ai'; B.shock(r.position, 5, 6, 8, { ring: true, color: 0x58b8ff }); }
        u.position.set(r.position.x, r.position.y + 1.2 * u.S, r.position.z);
        continue;
      }
      // ---- AI: pick the nearest target among player and allies ----
      u.hurtT = Math.max(0, (u.hurtT || 0) - dt);
      let tgt = null, td = 1e9;
      if (pp) { td = Math.hypot(pp.x - u.position.x, pp.z - u.position.z); tgt = pp; }
      for (const a of B.allies) {
        if (!a.hitable || a.hp <= 0) continue;
        const d = Math.hypot(a.hero.position.x - u.position.x, a.hero.position.z - u.position.z);
        if (d < td * 0.7) { td = d; tgt = a.hero.position; }
      }
      u.stagger = Math.max(0, u.stagger - dt);
      // physics: knockback velocity decays, ground follows terrain
      u.position.x += u.vel.x * dt; u.position.z += u.vel.z * dt;
      u.vel.x *= Math.exp(-4 * dt); u.vel.z *= Math.exp(-4 * dt);
      let gy = W.supportHeight(u.position.x, u.position.z, u.position.y);
      if (u.vel.y !== 0 || u.position.y > gy + 1.25 * u.S) {
        u.vel.y -= 25 * dt; u.position.y += u.vel.y * dt;
        if (u.position.y <= gy + 1.2 * u.S) { u.position.y = gy + 1.2 * u.S; u.vel.y = 0; }
      } else u.position.y = gy + 1.2 * u.S;
      let walk = 0;
      if (u.stagger <= 0 && tgt) {
        const dx = tgt.x - u.position.x, dz = tgt.z - u.position.z, d = Math.hypot(dx, dz) + 1e-3;
        const want = Math.atan2(-dx, -dz);
        let dy = want - u.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        u.yaw += THREE.MathUtils.clamp(dy, -dt * 5, dt * 5);
        // advance to firing distance, strafe when close
        u.strafeT -= dt;
        if (u.strafeT < 0) { u.strafe *= -1; u.strafeT = R(1.2, 3.2); }
        let mx = 0, mz = 0;
        if (d > u.hold) { mx = dx / d; mz = dz / d; walk = 1; }
        else if (d < u.hold * 0.55) { mx = -dx / d; mz = -dz / d; walk = -0.7; }
        else { mx = -dz / d * u.strafe * 0.6; mz = dx / d * u.strafe * 0.6; walk = 0.6; }
        const sp = u.speed;
        const nx = u.position.x + mx * sp * dt, nz = u.position.z + mz * sp * dt;
        const ny = u.position.y;
        if (!W.pointInSolid(_v.set(nx, ny + 0.2, nz)) && !W.pointInSolid(_v.set(nx, ny + 1.2, nz))) { u.position.x = nx; u.position.z = nz; }
        else { u.strafe *= -1; u.strafeT = 1; }
        // fire in bursts
        u.fireT -= dt;
        if (u.fireT <= 0 && d < 75) {
          if (u.burst <= 0) { u.burst = 1; u.fireT = u.heavy ? R(3.4, 5.2) : R(3, 5); }
          u.burst--;
          if (u.burst > 0) u.fireT = 0.16;
          this._fire(u, tgt, B);
        }
      } else if (u.stagger > 0) walk = 0;
      // ---- pose ----
      u.phase += dt * u.speed * 1.5 * Math.abs(walk);
      const sw = Math.sin(u.phase) * 0.7 * Math.min(1, Math.abs(walk));
      ud.legs[0].rotation.x = sw; ud.legs[1].rotation.x = -sw;
      ud.armL.sh.rotation.x = -sw * 0.5 - 0.2; ud.armR.sh.rotation.x = -1.0;
      ud.armR.el.rotation.x = -0.7; ud.weapon.rotation.x = Math.PI / 2 - 0.5;
      ud.body.position.y = Math.abs(Math.sin(u.phase)) * 0.05 * (walk ? 1 : 0);
      ud.body.rotation.x = u.stagger > 0 ? -0.4 : 0.08 * Math.abs(walk);
      r.position.set(u.position.x, u.position.y - 1.2 * u.S, u.position.z);
      r.rotation.y = u.yaw;
      if (u.hurtT > 0) ud.body.rotation.z = Math.sin(u.t * 60) * 0.06; else ud.body.rotation.z = 0;
    }
  }

  _fire(u, tgt, B) {
    const ud = u.root.userData;
    const from = u.root.localToWorld(_w.set(0.4 * 1, 1.5, -0.8).multiplyScalar(1));
    const to = _d.copy(tgt).add(_v.set((Math.random() - 0.5) * 7, 1.2 + (Math.random() - 0.3) * 3, (Math.random() - 0.5) * 7));
    const dir = to.sub(from);
    const dist = dir.length();
    dir.normalize();
    B.bolt(from, dir, u.heavy ? 60 : 62, u.heavy ? 9 : 2, 'foe', u.heavy ? 0xff8a40 : 0x58b8ff, { size: u.heavy ? 2 : 1, boom: 0 });
    B.fx.flash?.(from, u.heavy ? 0xff8a40 : 0x58b8ff, 1.5, 0.06);
    void ud; void dist;
  }

  _remove(u, i) {
    u.root.removeFromParent();
    this.units.splice(i, 1);
    const k = this.m.enemies.list.indexOf(u);
    if (k >= 0) this.m.enemies.list.splice(k, 1);
  }

  dispose() {
    for (const u of this.units) {
      u.root.removeFromParent();
      const k = this.m.enemies.list.indexOf(u);
      if (k >= 0) this.m.enemies.list.splice(k, 1);
    }
    this.units.length = 0;
  }
}

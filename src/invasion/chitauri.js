import * as THREE from 'three';
import { INVASION } from './config.js';
import { Bag, M } from './geo.js';
import { quality } from '../quality.js';
import { audio } from '../audio.js';
import { refreshInstanceBounds } from '../instanceBounds.js';

// ---------------------------------------------------------------------------
// Chitauri foot soldiers on flying sleds, launched from the Leviathan's bays.
//
//  * Pooled: a fixed set of unit objects is recycled; each one is also an
//    entry in EnemyManager.list, so weapons, lock-on, markers and the radar
//    treat them like any other enemy.
//  * Instanced: three InstancedMeshes (detailed, distant LOD, glow) draw the
//    whole swarm in three calls.
//  * AI by role (hunter, skirmish, street, roof, escort) with per-unit
//    variation (orbit distance, altitude, strafe side, agility, aim) so the
//    swarm never moves or fires in lockstep. Far units think less often.
// ---------------------------------------------------------------------------

const POOL = Math.max(...Object.values(INVASION.maxChitauri));
const HEALTH = 26;
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3(1, 1, 1);
const rand = (a, b) => a + Math.random() * (b - a);

const COL = {
  hull: [0.19, 0.2, 0.22], deck: [0.3, 0.28, 0.25], dark: [0.08, 0.085, 0.09], metal: [0.36, 0.37, 0.4],
  armor: [0.24, 0.25, 0.27], brass: [0.45, 0.36, 0.2], skin: [0.3, 0.27, 0.22],
};
const GL = (k) => [1.0 * k, 0.55 * k, 0.16 * k];

function buildLod0() {
  const b = new Bag();
  // sled
  b.add(new THREE.CylinderGeometry(0.75, 0.55, 4.4, 6).rotateX(Math.PI / 2), M(0, 0, 0.2, 1.25, 0.45, 1), COL.hull);
  b.add(new THREE.ConeGeometry(0.62, 1.9, 6).rotateX(-Math.PI / 2), M(0, 0, -2.95, 1.25, 0.45, 1), COL.hull);
  b.add(new THREE.BoxGeometry(1.3, 0.12, 3.0), M(0, 0.3, 0.3), COL.deck);
  for (const s of [-1, 1]) {
    b.add(new THREE.BoxGeometry(1.7, 0.08, 1.2), M(s * 1.25, 0, 1.0, 1, 1, 1, 0, s * 0.45, s * -0.12), COL.dark);
    b.add(new THREE.BoxGeometry(0.08, 0.75, 1.0), M(s * 2.0, -0.28, 1.35, 1, 1, 1, 0, 0, s * 0.2), COL.dark);
    b.add(new THREE.BoxGeometry(0.18, 0.2, 2.6), M(s * 0.88, 0.05, 0.1), COL.metal);
  }
  b.add(new THREE.CylinderGeometry(0.45, 0.62, 1.2, 8).rotateX(Math.PI / 2), M(0, -0.05, 2.75), COL.metal);
  b.add(new THREE.BoxGeometry(0.12, 1.05, 0.12), M(0, 0.8, -1.3, 1, 1, 1, -0.35, 0, 0), COL.dark);
  b.add(new THREE.BoxGeometry(1.0, 0.1, 0.12), M(0, 1.28, -1.12), COL.dark);
  // rider
  for (const s of [-1, 1]) {
    b.add(new THREE.BoxGeometry(0.22, 0.5, 0.26), M(s * 0.2, 0.6, 0.35, 1, 1, 1, 0.35, 0, 0), COL.armor);
    b.add(new THREE.BoxGeometry(0.2, 0.5, 0.24), M(s * 0.2, 1.02, 0.25, 1, 1, 1, -0.3, 0, 0), COL.armor);
    b.add(new THREE.BoxGeometry(0.26, 0.12, 0.45), M(s * 0.2, 0.4, 0.3), COL.dark);
    b.add(new THREE.SphereGeometry(0.2, 8, 6), M(s * 0.38, 1.92, -0.02), COL.brass);
    b.add(new THREE.BoxGeometry(0.15, 0.55, 0.15), M(s * 0.4, 1.62, -0.35, 1, 1, 1, -0.95, 0, s * 0.1), COL.armor);
    b.add(new THREE.BoxGeometry(0.13, 0.5, 0.13), M(s * 0.33, 1.42, -0.8, 1, 1, 1, -1.35, 0, 0), COL.skin);
  }
  b.add(new THREE.BoxGeometry(0.5, 0.25, 0.3), M(0, 1.28, 0.2), COL.dark);
  b.add(new THREE.BoxGeometry(0.62, 0.7, 0.36), M(0, 1.66, 0.05, 1, 1, 1, -0.28, 0, 0), COL.armor);
  b.add(new THREE.BoxGeometry(0.66, 0.38, 0.18), M(0, 1.76, -0.15, 1, 1, 1, -0.28, 0, 0), COL.brass);
  b.add(new THREE.SphereGeometry(0.24, 10, 8), M(0, 2.2, -0.12, 0.9, 1.05, 1.25), COL.skin);
  b.add(new THREE.ConeGeometry(0.13, 0.55, 4), M(0, 2.38, 0.18, 1, 1, 1, Math.PI / 2 - 0.5, 0, 0), COL.brass);
  b.add(new THREE.BoxGeometry(0.3, 0.16, 0.12), M(0, 2.16, -0.38), COL.dark);
  // staff rifle
  b.add(new THREE.BoxGeometry(0.1, 0.12, 1.5), M(0.32, 1.5, -0.95), COL.metal);
  return b.build();
}

function buildLod1() {
  const b = new Bag();
  b.add(new THREE.BoxGeometry(1.7, 0.5, 5.2), M(0, 0, -0.2), COL.hull);
  b.add(new THREE.BoxGeometry(3.6, 0.1, 1.1), M(0, 0, 1.0), COL.dark);
  b.add(new THREE.BoxGeometry(0.6, 1.8, 0.45), M(0, 1.25, 0.1), COL.armor);
  b.add(new THREE.BoxGeometry(0.35, 0.35, 0.4), M(0, 2.25, -0.1), COL.skin);
  return b.build();
}

function buildGlow() {
  const b = new Bag();
  b.add(new THREE.SphereGeometry(0.55, 10, 6), M(0, -0.05, 3.3, 1, 1, 0.3), GL(3));
  for (const s of [-1, 1]) {
    b.add(new THREE.BoxGeometry(0.05, 0.05, 2.2), M(s * 1.0, 0.08, 0.2), GL(2.2));
    b.add(new THREE.SphereGeometry(0.045, 6, 4), M(s * 0.08, 2.24, -0.36), GL(4));
  }
  b.add(new THREE.SphereGeometry(0.09, 6, 4), M(0.32, 1.5, -1.72), GL(4));
  return b.build();
}

let ASSETS = null;
function assets() {
  if (ASSETS) return ASSETS;
  ASSETS = {
    lod0: buildLod0(), lod1: buildLod1(), glow: buildGlow(),
    mat: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.45, envMapIntensity: 0.6 }),
    glowMat: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
  return ASSETS;
}

export class ChitauriSwarm {
  constructor(scene, world, fx, enemies) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.enemies = enemies;
    const A = assets();
    const mk = (geo, mat, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, POOL);
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      scene.add(m);
      return m;
    };
    this.lod0 = mk(A.lod0, A.mat, true);
    this.lod1 = mk(A.lod1, A.mat, false);
    this.glow = mk(A.glow, A.glowMat, false);
    // swarm shadows only from the medium preset up (quality.p.shadows)
    const syncShadows = () => { this.lod0.castShadow = quality.p.shadows; };
    quality.onChange(syncShadows);
    syncShadows();
    this.units = [];
    for (let i = 0; i < POOL; i++) this.units.push(this._makeUnit(i));
    this.kills = 0;
    this.frame = 0;
    this.shotTokens = 3;
    this.boomTimer = 0;
  }

  _makeUnit(i) {
    const u = {
      kind: 'chitauri', label: 'CHITAURI', id: i,
      alive: false, state: 'free', inList: false,
      position: new THREE.Vector3(0, -1000, 0), vel: new THREE.Vector3(), want: new THREE.Vector3(),
      radius: 2.6, health: HEALTH, maxHealth: HEALTH,
      quat: new THREE.Quaternion(), yaw: 0, pitch: 0, roll: 0, spinX: 0, spinZ: 0,
      role: 'hunter', t: 0, aiAcc: 0, shotTimer: 2, burst: 0,
      goal: new THREE.Vector3(), orbit: 80, alt: 20, strafe: 1, phase: 0, agility: 2, maxSpeed: 55, aim: 0.05,
      smokeT: 0,
    };
    u.takeDamage = (amt, hitPos) => this.enemies._damage(u, amt, hitPos);
    u.onHit = (amt, hitPos) => {
      // knocked around by hits: shoves away from the impact
      if (hitPos) u.vel.addScaledVector(_v1.copy(u.position).sub(hitPos).normalize(), 6 + amt * 0.4);
      u.vel.y += 2;
    };
    return u;
  }

  get cap() { return INVASION.maxChitauri[quality.key] || 60; }
  get activeCount() {
    let n = 0;
    for (const u of this.units) if (u.alive) n++;
    return n;
  }

  // launch a soldier from pos with an initial velocity; returns the unit
  spawn(pos, vel, role = 'hunter') {
    if (this.activeCount >= this.cap) return null;
    const u = this.units.find((x) => x.state === 'free');
    if (!u) return null;
    u.state = 'launch';
    u.alive = true;
    u.health = u.maxHealth = HEALTH;
    u.position.copy(pos);
    u.vel.copy(vel);
    u.t = 0;
    u.launchT = rand(1.0, 1.7);
    u.role = role;
    u.orbit = rand(50, 140);
    u.alt = role === 'street' ? rand(9, 22) : rand(-15, 45);
    u.strafe = Math.random() < 0.5 ? -1 : 1;
    u.phase = Math.random() * 10;
    u.agility = rand(1.4, 3.0);
    u.maxSpeed = role === 'escort' ? rand(85, 115) : role === 'street' ? rand(40, 55) : rand(50, 72);
    u.aim = rand(0.025, 0.08);
    u.shotTimer = rand(1.5, 4.5);
    u.burst = 0;
    u.aiAcc = 0;
    u.goal.copy(pos);
    u.roof = null;
    u.yaw = Math.atan2(-vel.x, -vel.z);
    if (!u.inList) { this.enemies.list.push(u); u.inList = true; }
    return u;
  }

  // EnemyManager._damage calls this when a unit's health runs out
  kill(u, hitPos) {
    u.alive = false;
    u.state = 'dying';
    u.t = 0;
    u.dieT = rand(1.2, 2.6);
    u.spinX = rand(-3, 3);
    u.spinZ = rand(-6, 6);
    if (hitPos) u.vel.addScaledVector(_v1.copy(u.position).sub(hitPos).normalize(), 10);
    u.vel.y += 6;
    this.kills++;
    this.fx.sparks(u.position.clone(), new THREE.Color(1, 0.6, 0.25));
    this.fx.flash(u.position, 0xffa050, 0.5, 0.12);
  }

  // everything loses its link to the mothership and drops
  collapse() {
    for (const u of this.units) {
      if (!u.alive) continue;
      u.alive = false;
      u.state = 'dying';
      u.t = -Math.random() * 2.5;     // staggered
      u.dieT = rand(2, 4);
      u.spinX = rand(-1.5, 1.5);
      u.spinZ = rand(-4, 4);
    }
  }

  blast(pos, radius, force) {
    for (const u of this.units) {
      if (u.state !== 'ai' && u.state !== 'launch') continue;
      const d = u.position.distanceTo(pos);
      if (d > radius) continue;
      u.vel.addScaledVector(_v1.copy(u.position).sub(pos).normalize(), force * (1 - d / radius));
    }
  }

  reset() {
    for (const u of this.units) {
      u.alive = false; u.state = 'free'; u.inList = false;
      u.position.set(0, -1000, 0);
    }
    this.kills = 0;
    this.lod0.count = this.lod1.count = this.glow.count = 0;
  }

  // ------------------------------------------------------------------ AI
  _think(u, dt, player, lev) {
    const W = this.world;
    const toP = _v1.copy(player.position).sub(u.position);
    const dist = toP.length();
    const canFight = !player.dead && !player.indoors;
    const want = u.want.set(0, 0, 0);
    let role = u.role;
    // anyone close enough gets pulled into a dogfight
    if (canFight && dist < 110 && role !== 'escort' && !u.hulkPin) role = 'skirmish';   // hulkPin: held low by the Hulk front (src/hulk/front.js)

    if ((role === 'hunter' && canFight && dist < 1400) || role === 'skirmish') {
      const ideal = role === 'skirmish' ? u.orbit * 0.6 : u.orbit;
      toP.divideScalar(Math.max(dist, 1e-3));
      want.copy(toP).multiplyScalar((dist - ideal) * 0.8);
      want.addScaledVector(_v2.set(-toP.z, 0, toP.x).normalize(), 26 * u.strafe);
      want.y += (player.position.y + u.alt - u.position.y) * 0.6 + Math.sin(u.t * 1.3 + u.phase) * 7;
      if (Math.random() < dt * 0.15) u.strafe *= -1;
    } else if (role === 'street') {
      // patrol low along the streets; engage the player when nearby
      if (canFight && dist < 260) {
        toP.divideScalar(Math.max(dist, 1e-3));
        want.copy(toP).multiplyScalar((dist - u.orbit * 0.7) * 0.7);
        want.addScaledVector(_v2.set(-toP.z, 0, toP.x).normalize(), 18 * u.strafe);
        want.y += (Math.max(player.position.y, W.groundHeight(u.position.x, u.position.z) + u.alt) - u.position.y) * 0.8;
      } else {
        if (u.position.distanceTo(u.goal) < 30 || u.t > (u.goalT || 0)) this._streetGoal(u);
        want.copy(u.goal).sub(u.position);
      }
    } else if (role === 'roof') {
      if (!u.roof) this._roofGoal(u);
      const hover = _v2.set(Math.cos(u.t * 0.6 + u.phase) * 10, 6 + Math.sin(u.t * 1.1) * 2, Math.sin(u.t * 0.6 + u.phase) * 10);
      want.copy(u.roof).add(hover).sub(u.position).multiplyScalar(0.8);
    } else if (role === 'escort' && lev && !lev.dead) {
      // circle the creature's flank
      const s = lev.segs[(u.id * 3) % lev.segs.length];
      const a = u.t * 0.5 * u.strafe + u.phase;
      _v2.set(Math.cos(a), Math.sin(a * 0.7) * 0.4, Math.sin(a)).multiplyScalar(s.R + 40 + u.orbit * 0.4);
      want.copy(s.pos).add(_v2).sub(u.position).multiplyScalar(1.2).addScaledVector(lev.vel, 0.9);
    } else {
      // idle drift toward the player's district
      want.copy(toP).setY(0).normalize().multiplyScalar(25);
      want.y = (180 - u.position.y) * 0.3;
    }

    // keep clear of rooftops and walls
    const look = _v2.copy(u.position).addScaledVector(u.vel, 0.9);
    if (W.pointInSolid(look)) {
      want.y += 45;
      want.x *= 0.3; want.z *= 0.3;
    }
    const floor = W.groundHeight(u.position.x, u.position.z) + 5;
    if (u.position.y < floor + 4) want.y += (floor + 4 - u.position.y) * 3;
    // stay inside the playable city
    if (Math.abs(u.position.x) > 1250) want.x -= Math.sign(u.position.x) * 40;
    if (Math.abs(u.position.z) > 1250) want.z -= Math.sign(u.position.z) * 40;
    const ms = role === 'skirmish' ? u.maxSpeed * 1.1 : u.maxSpeed;
    if (want.length() > ms) want.setLength(ms);
  }

  _streetGoal(u) {
    const L = this.world.layout;
    // snap to the nearest road axis, then run along it
    const ns = L.ns[Math.floor(Math.random() * L.ns.length)];
    const ew = L.ew[Math.floor(Math.random() * L.ew.length)];
    const nearX = L.ns.reduce((b, r) => (Math.abs(r.pos - u.position.x) < Math.abs(b.pos - u.position.x) ? r : b), ns);
    const nearZ = L.ew.reduce((b, r) => (Math.abs(r.pos - u.position.z) < Math.abs(b.pos - u.position.z) ? r : b), ew);
    if (Math.random() < 0.5) u.goal.set(nearX.pos, 0, u.position.z + rand(-160, 160));
    else u.goal.set(u.position.x + rand(-160, 160), 0, nearZ.pos);
    u.goal.x = THREE.MathUtils.clamp(u.goal.x, -1100, 1100);
    u.goal.z = THREE.MathUtils.clamp(u.goal.z, -1100, 1100);
    u.goal.y = this.world.groundHeight(u.goal.x, u.goal.z) + u.alt;
    u.goalT = u.t + 12;
  }

  _roofGoal(u) {
    const roofs = this.world.buildings.roofs;
    const cands = [];
    // exposed roofs around where it was dropped
    for (const c of this.world.solid.near(u.position.x - 260, u.position.z - 260, u.position.x + 260, u.position.z + 260, [])) {
      if (c.tag !== 'building' || c.max.y < 25) continue;
      const x = (c.min.x + c.max.x) / 2, z = (c.min.z + c.max.z) / 2;
      if (this.world.supportHeight(x, z) > c.max.y + 0.5) continue;
      cands.push(_v3.set(x, c.max.y, z).clone());
      if (cands.length > 12) break;
    }
    if (!cands.length && roofs.length) {
      const r = roofs[Math.floor(Math.random() * roofs.length)];
      cands.push(new THREE.Vector3(r.x, r.y, r.z));
    }
    u.roof = cands.length ? cands[Math.floor(Math.random() * cands.length)] : u.position.clone().setY(150);
  }

  // ---------------------------------------------------------------- update
  update(dt, player, lev, camera) {
    this.frame++;
    const W = this.world;
    this.shotTokens = Math.min(INVASION.globalShotsPerSec, this.shotTokens + dt * INVASION.globalShotsPerSec);
    this.boomTimer -= dt;
    const camPos = camera.position;
    let n0 = 0, n1 = 0, ng = 0;
    const nearLod = INVASION.lodNear * INVASION.lodNear;
    const drawD = INVASION.drawDist * INVASION.drawDist;

    for (const u of this.units) {
      if (u.state === 'free') continue;
      u.t += dt;
      const dPlayer = u.position.distanceTo(player.position);

      if (u.state === 'launch') {
        // ballistic drop out of the bay, thrusters catch it
        u.vel.multiplyScalar(1 - dt * 0.9);
        u.vel.y -= (u.t < 0.5 ? 14 : -6) * dt;
        if (u.t > u.launchT) u.state = 'ai';
      } else if (u.state === 'ai') {
        // think at a rate that depends on distance (near: every frame)
        const every = dPlayer < 450 ? 1 : dPlayer < 1100 ? 2 : 4;
        u.aiAcc += dt;
        if ((this.frame + u.id) % every === 0) {
          this._think(u, u.aiAcc, player, lev);
          u.aiAcc = 0;
        }
        u.vel.lerp(u.want, Math.min(1, dt * u.agility));
        this._fire(u, dt, player, dPlayer);
        // far from the action: recycle silently
        if (dPlayer > INVASION.despawnDist && u.role !== 'hunter' && u.t > 8) {
          u.alive = false; u.state = 'free'; u.position.set(0, -1000, 0);
          continue;
        }
      } else if (u.state === 'dying') {
        if (u.t < 0) {
          // collapse stagger: still flying for a moment
          u.vel.multiplyScalar(1 - dt * 0.5);
        } else {
          u.vel.y -= 28 * dt;
          u.vel.multiplyScalar(1 - dt * 0.2);
          u.pitch += u.spinX * dt;
          u.roll += u.spinZ * dt;
          u.smokeT -= dt;
          if (u.smokeT <= 0) {
            u.smokeT = 0.07;
            this.fx.smoke(u.position.clone(), _v1.set(0, 2, 0), 0.6, 0.45, 0.08);
            if (Math.random() < 0.5) this.fx.spawn(u.position.clone(), _v1.set(rand(-2, 2), rand(0, 3), rand(-2, 2)), new THREE.Color(1, 0.5, 0.15), 1.4, 0.4, 0.95, 0);
          }
          const hitGround = u.position.y <= W.groundHeight(u.position.x, u.position.z) + 0.8 || W.pointInSolid(u.position);
          if (hitGround || u.t > u.dieT) {
            this.fx.explosion(u.position.clone(), 0.85);
            if (this.boomTimer <= 0 && dPlayer < 900) { audio.explosion(false, u.position.clone()); this.boomTimer = 0.18; }
            u.state = 'free';
            u.position.set(0, -1000, 0);
            continue;
          }
        }
      }

      u.position.addScaledVector(u.vel, dt);
      // never get stuck inside a building: pop out over the roof
      if (u.state !== 'dying' && ((this.frame + u.id) & 3) === 0 && W.pointInSolid(u.position)) {
        u.position.y = W.supportHeight(u.position.x, u.position.z) + 3;
        u.vel.y = Math.max(u.vel.y, 8);
      }
      const gy = W.groundHeight(u.position.x, u.position.z) + 2;
      if (u.state !== 'dying' && u.position.y < gy) { u.position.y = gy; u.vel.y = Math.max(0, u.vel.y); }

      // orientation: nose along velocity, bank into turns
      if (u.state !== 'dying' || u.t < 0) {
        const sp = Math.hypot(u.vel.x, u.vel.z);
        const toYaw = sp > 2 ? Math.atan2(-u.vel.x, -u.vel.z) : u.yaw;
        let dy = toYaw - u.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        u.yaw += dy * Math.min(1, dt * 4);
        u.pitch = THREE.MathUtils.lerp(u.pitch, THREE.MathUtils.clamp(Math.atan2(u.vel.y, Math.max(sp, 1)), -0.6, 0.6), Math.min(1, dt * 3));
        u.roll = THREE.MathUtils.lerp(u.roll, THREE.MathUtils.clamp(-dy * 6, -0.8, 0.8), Math.min(1, dt * 3));
      }
      _q.setFromEuler(_e.set(u.pitch, u.yaw, u.roll, 'YXZ'));
      u.quat.copy(_q);

      // draw
      const dc = u.position.distanceToSquared(camPos);
      if (dc > drawD) continue;
      _m.compose(u.position, u.quat, _s);
      if (dc < nearLod) this.lod0.setMatrixAt(n0++, _m);
      else this.lod1.setMatrixAt(n1++, _m);
      if (u.state !== 'dying') this.glow.setMatrixAt(ng++, _m);
    }
    this.lod0.count = n0; this.lod1.count = n1; this.glow.count = ng;
    this.lod0.instanceMatrix.needsUpdate = true;
    this.lod1.instanceMatrix.needsUpdate = true;
    this.glow.instanceMatrix.needsUpdate = true;
    // units move every frame: the culling sphere follows the live instances
    refreshInstanceBounds(this.lod0);
    refreshInstanceBounds(this.lod1);
    refreshInstanceBounds(this.glow);
  }

  _fire(u, dt, player, dist) {
    if (player.dead || player.indoors) return;
    u.shotTimer -= dt;
    if (u.shotTimer > 0) return;
    const range = u.role === 'street' ? 300 : u.role === 'roof' ? 420 : 520;
    if (dist > range) { u.shotTimer = rand(0.5, 1.5); return; }
    if (this.shotTokens < 1) { u.shotTimer = rand(0.2, 0.8); return; }
    this.shotTokens -= 1;
    // short bursts at uneven intervals
    if (u.burst > 0) { u.burst--; u.shotTimer = rand(0.12, 0.22); } else { u.burst = Math.random() < 0.35 ? 2 : 0; u.shotTimer = rand(1.8, 4.2); }
    const lead = _v2.copy(player.position).addScaledVector(player.velocity, dist / 140);
    const dir = lead.sub(u.position).normalize();
    const spread = u.aim * (1 + dist / 300);
    dir.x += (Math.random() - 0.5) * spread;
    dir.y += (Math.random() - 0.5) * spread;
    dir.z += (Math.random() - 0.5) * spread;
    dir.normalize();
    const muzzle = _v3.copy(u.position).addScaledVector(dir, 2.5);
    muzzle.y += 1.5;
    this.enemies.fireShot(muzzle, dir, 140, INVASION.shotDamage);
    this.fx.flash(muzzle, 0xffa040, 0.15, 0.06);
  }
}

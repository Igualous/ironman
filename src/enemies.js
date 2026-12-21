import * as THREE from 'three';
import { audio } from './audio.js';
import { Invasion } from './invasion/index.js';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();

const DRONE_HEALTH = 45;
const TURRET_HEALTH = 90;

// ---- hit tests that understand multi-sphere enemies (the Leviathan) ----
function raySphereT(origin, dir, center, radius) {
  const ox = origin.x - center.x, oy = origin.y - center.y, oz = origin.z - center.z;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : null;
}
// distance along the ray to the enemy, or null
export function rayHitEnemy(e, origin, dir, pad = 1.4) {
  if (!Array.isArray(e.parts)) return raySphereT(origin, dir, e.position, e.radius * pad);
  let best = null;
  for (const p of e.parts) {
    const t = raySphereT(origin, dir, p.center, p.r);
    if (t !== null && (best === null || t < best)) best = t;
  }
  return best;
}
const _seg = new THREE.Vector3();
const _toC = new THREE.Vector3();
function segSphere(a, b, center, radius) {
  _seg.copy(b).sub(a);
  const len = _seg.length();
  if (len < 1e-6) return a.distanceTo(center) < radius;
  _seg.divideScalar(len);
  _toC.copy(center).sub(a);
  const t = THREE.MathUtils.clamp(_toC.dot(_seg), 0, len);
  _toC.copy(a).addScaledVector(_seg, t);
  return _toC.distanceTo(center) < radius;
}
export function segmentHitEnemy(e, a, b) {
  if (!Array.isArray(e.parts)) return segSphere(a, b, e.position, e.radius);
  for (const p of e.parts) if (segSphere(a, b, p.center, p.r)) return true;
  return false;
}
export function pointHitEnemy(e, p, pad = 0) {
  if (!Array.isArray(e.parts)) return p.distanceTo(e.position) < (e.radius || 1.5) + pad;
  for (const part of e.parts) if (p.distanceTo(part.center) < part.r + pad) return true;
  return false;
}

export class EnemyManager {
  constructor(scene, world, fx, hud) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.hud = hud;
    this.list = [];
    this.boss = null;
    this.onKill = null; // (enemy) => void
    this.player = null; // set by main after construction

    // shared enemy projectile pool
    this.shots = [];
    const shotGeo = new THREE.SphereGeometry(0.45, 8, 8);
    for (let i = 0; i < 160; i++) {
      const mesh = new THREE.Mesh(shotGeo, new THREE.MeshBasicMaterial({
        color: 0xff7a30, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      mesh.visible = false;
      scene.add(mesh);
      this.shots.push({ mesh, vel: new THREE.Vector3(), life: 0, damage: 0 });
    }

    // Free Roam Leviathan invasion (creature, Chitauri swarm, city damage)
    this.invasion = new Invasion(scene, world, fx, hud, this);
  }

  // shockwave: shoves light enemies away (missiles, impacts)
  blast(pos, radius, force) {
    this.invasion.swarm.blast(pos, radius, force);
  }

  // hitbox of the player: unchanged sphere at the feet for normal suits; a giant (Hulkbuster) is a vertical capsule over its whole body
  _hitsPlayer(p, player) {
    const s = player.def.stats.scale;
    if (s <= 1.6) return p.distanceTo(player.position) < 2.2 * s;
    const y0 = player.position.y + 0.6 * s, y1 = player.position.y + 1.7 * s;
    const dx = p.x - player.position.x, dz = p.z - player.position.z;
    const dy = p.y - Math.min(y1, Math.max(y0, p.y));
    return Math.hypot(dx, dy, dz) < 1.0 * s;
  }

  // highest surface (roof scan, ignores the querier's height)
  supportHeight(x, z) {
    return this.world.supportHeight(x, z);
  }

  fireShot(from, dir, speed, damage) {
    const s = this.shots.find((x) => x.life <= 0);
    if (!s) return;
    s.mesh.position.copy(from);
    s.vel.copy(dir).normalize().multiplyScalar(speed);
    s.life = 5;
    s.damage = damage;
    s.mesh.visible = true;
  }

  // -------------------------------------------------------------------------
  spawnDrone(pos) {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.4, 1),
      new THREE.MeshStandardMaterial({ color: 0x474f5c, metalness: 0.85, roughness: 0.35 })
    );
    body.scale.set(1, 0.6, 1.3);
    group.add(body);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.6, 0.12, 8, 24),
      new THREE.MeshStandardMaterial({ color: 0x2a2f38, metalness: 0.8, roughness: 0.4 })
    );
    ring.rotation.x = Math.PI / 2;
    group.add(ring);
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0xff3020, emissive: 0xff3020, emissiveIntensity: 4 })
    );
    eye.position.set(0, 0, -1.2);
    group.add(eye);
    group.position.copy(pos);
    this.scene.add(group);

    const enemy = {
      kind: 'drone',
      label: 'HK DRONE',
      group,
      ring,
      alive: true,
      health: DRONE_HEALTH,
      maxHealth: DRONE_HEALTH,
      radius: 2.2,
      position: group.position,
      home: pos.clone(),
      phase: Math.random() * Math.PI * 2,
      shotTimer: 1 + Math.random() * 2,
      strafeDir: Math.random() < 0.5 ? 1 : -1,
      takeDamage: (amt, hitPos) => this._damage(enemy, amt, hitPos),
      // hit reaction (combat/react.js): shoved along the blow, tumbles and
      // loses control for a moment — heavy blows launch it
      knockV: new THREE.Vector3(), stun: 0, tumble: new THREE.Vector3(),
      knock: (dir, power) => {
        enemy.knockV.addScaledVector(dir, 5 + power * 16);
        enemy.stun = Math.max(enemy.stun, 0.2 + power * 0.35);
        enemy.tumble.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 10).multiplyScalar(0.4 + power * 0.5);
        enemy.shotTimer = Math.max(enemy.shotTimer, enemy.stun + 0.3);
      },
    };
    this.list.push(enemy);
    return enemy;
  }

  spawnTurret(pos) {
    const group = new THREE.Group();
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(2.2, 2.8, 1.6, 10),
      new THREE.MeshStandardMaterial({ color: 0x3a4048, metalness: 0.7, roughness: 0.5 })
    );
    base.position.y = 0.8;
    group.add(base);
    const head = new THREE.Group();
    head.position.y = 2.1;
    group.add(head);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.5, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0x59616d, metalness: 0.8, roughness: 0.4 })
    );
    head.add(dome);
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.3, 3.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x22262c, metalness: 0.8, roughness: 0.4 })
    );
    barrel.rotation.x = Math.PI / 2;
    barrel.position.z = -1.8;
    head.add(barrel);
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xff3020, emissive: 0xff3020, emissiveIntensity: 4 })
    );
    eye.position.set(0, 0.4, -1.3);
    head.add(eye);

    group.position.copy(pos);
    this.scene.add(group);

    const enemy = {
      kind: 'turret',
      label: 'AA TURRET',
      group,
      head,
      alive: true,
      health: TURRET_HEALTH,
      maxHealth: TURRET_HEALTH,
      radius: 3.2,
      position: group.position,
      shotTimer: 1.5,
      burst: 0,
      takeDamage: (amt, hitPos) => this._damage(enemy, amt, hitPos),
      // hit reaction: the head is knocked back and has to re-acquire
      recoil: 0,
      knock: (dir, power) => {
        enemy.recoil = Math.min(1.2, enemy.recoil + 0.25 + power * 0.4);
        enemy.shotTimer = Math.max(enemy.shotTimer, 0.3 + power * 0.5);
      },
    };
    this.list.push(enemy);
    return enemy;
  }

  // The Leviathan event: a ~330 m sky-serpent that ferries Chitauri into the
  // city (see src/invasion/). Returns its boss entry, like before.
  spawnBoss(pos, opts) {
    const enemy = this.invasion.start(pos, opts);
    this.list.push(enemy);
    this.boss = enemy;
    this.hud.showBoss(enemy.label);
    return enemy;
  }

  _damage(enemy, amount, hitPos) {
    if (!enemy.alive) return;
    enemy.health -= amount;
    if (enemy.onHit) enemy.onHit(amount, hitPos);
    if (hitPos && Math.random() < 0.6) this.fx.sparks(hitPos.clone());
    if (enemy.health <= 0) {
      enemy.alive = false;
      if (enemy.kind === 'chitauri') {
        // spins down trailing smoke; the swarm blows it up when it lands
        this.invasion.swarm.kill(enemy, hitPos);
      } else {
        const big = enemy.kind === 'boss';
        if (enemy.pool === 'thug') { this.fx.sparks(enemy.position.clone()); this.fx.dust?.(enemy.position.clone(), 0.5); }    // a human criminal goes down (npcAnim plays the fall); no blast
        else { this.fx.explosion(enemy.position.clone(), big ? 4 : 1.4, big); audio.explosion(big, enemy.position); }
        if (enemy.onDeath) enemy.onDeath();
        else this.scene.remove(enemy.group);
      }
      if (enemy === this.boss) {
        this.boss = null;
        this.hud.hideBoss();
      }
      if (this.onKill) this.onKill(enemy);
    }
  }

  clearAll() {
    for (const e of this.list) {
      if (e.alive && e.group && !e.parts) this.scene.remove(e.group);
    }
    this.invasion.stop();
    this.list.length = 0;
    this.boss = null;
    this.hud.hideBoss();
    for (const s of this.shots) { s.life = 0; s.mesh.visible = false; }
  }

  aliveCount(kind = null) {
    return this.list.filter((e) => e.alive && (!kind || e.kind === kind)).length;
  }

  update(dt, elapsed) {
    const player = this.player;
    if (!player) return;

    for (const e of this.list) {
      if (!e.alive) continue;
      if (e.kind === 'drone') this._updateDrone(e, dt, elapsed, player);
      else if (e.kind === 'turret') this._updateTurret(e, dt, player);
    }
    this.invasion.update(dt, player.camera);
    if (this.boss) this.hud.setBoss(this.boss.health / this.boss.maxHealth);

    // projectiles
    for (const s of this.shots) {
      if (s.life <= 0) continue;
      s.life -= dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      const p = s.mesh.position;
      if (!player.dead && this._hitsPlayer(p, player)) {
        player.takeDamage(s.damage);
        this.fx.sparks(p.clone(), new THREE.Color(1, 0.5, 0.2));
        this.hud.damageFlash();
        s.life = 0;
      } else if (p.y <= 0 || this.world.pointInSolid(p)) {
        this.fx.sparks(p.clone(), new THREE.Color(1, 0.5, 0.2));
        s.life = 0;
      }
      if (s.life <= 0) s.mesh.visible = false;
    }
  }

  _updateDrone(e, dt, elapsed, player) {
    // knocked: coast along the blow and tumble, then recover
    if (e.knockV.lengthSq() > 0.01) {
      e.position.addScaledVector(e.knockV, dt);
      e.knockV.multiplyScalar(Math.exp(-2.6 * dt));
      if (this.world.pointInSolid(e.position)) { e.knockV.multiplyScalar(-0.3); }
    }
    if (e.stun > 0) {
      e.stun -= dt;
      e.group.rotation.x += e.tumble.x * dt;
      e.group.rotation.y += e.tumble.y * dt;
      e.group.rotation.z += e.tumble.z * dt;
      e.ring.rotation.z += dt * 2;
      return;
    }
    const toPlayer = _v1.copy(player.position).sub(e.position);
    const dist = toPlayer.length();
    const engaged = dist < 450 && !player.dead && !player.indoors;

    e.ring.rotation.z += dt * 6;

    let want;
    if (engaged) {
      // hold 70m and strafe-orbit
      const ideal = 70;
      want = _v2.copy(toPlayer).normalize().multiplyScalar((dist - ideal) * 0.6);
      const tangent = new THREE.Vector3(-toPlayer.z, 0, toPlayer.x).normalize();
      want.addScaledVector(tangent, 22 * e.strafeDir);
      want.y += Math.sin(elapsed * 1.7 + e.phase) * 8;

      e.shotTimer -= dt;
      if (e.shotTimer <= 0 && dist < 380) {
        e.shotTimer = 1.4 + Math.random() * 1.8;
        // aim with lead and some spread (fresh vectors: _v1/_v2 hold steering state here)
        const dir = player.position.clone().addScaledVector(player.velocity, dist / 150)
          .sub(e.position).normalize();
        dir.x += (Math.random() - 0.5) * 0.06;
        dir.y += (Math.random() - 0.5) * 0.06;
        const muzzle = e.position.clone().addScaledVector(dir, 2);
        this.fireShot(muzzle, dir, 150, 8);
        if (Math.random() < 0.3) e.strafeDir *= -1;
      }
    } else {
      // lazy patrol around home
      const t = elapsed * 0.3 + e.phase;
      want = _v2.set(
        e.home.x + Math.cos(t) * 30 - e.position.x,
        e.home.y + Math.sin(t * 1.3) * 6 - e.position.y,
        e.home.z + Math.sin(t) * 30 - e.position.z
      );
    }

    // stay clear of rooftops
    const minY = this.supportHeight(e.position.x, e.position.z) + 8;
    if (e.position.y < minY) want.y += (minY - e.position.y) * 2;

    const maxSpeed = engaged ? 38 : 14;
    if (want.length() > maxSpeed) want.setLength(maxSpeed);
    e.position.addScaledVector(want, dt);
    e.group.lookAt(_v1.copy(player.position));
  }

  _updateTurret(e, dt, player) {
    if (e.recoil > 0) {
      e.recoil = Math.max(0, e.recoil - dt * 1.8);
      e.head.rotation.x = -e.recoil * 0.45 * Math.cos(e.recoil * 9);
      e.head.rotation.z = Math.sin(e.recoil * 23) * e.recoil * 0.06;
    }
    const toPlayer = _v1.copy(player.position).sub(e.position);
    const dist = toPlayer.length();
    if (dist > 520 || player.dead || player.indoors) return;

    // track the player
    const targetYaw = Math.atan2(-toPlayer.x, -toPlayer.z) + Math.PI;
    let dy = targetYaw - e.head.rotation.y;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    e.head.rotation.y += THREE.MathUtils.clamp(dy, -dt * 2.2, dt * 2.2);

    e.shotTimer -= dt;
    if (e.shotTimer <= 0 && Math.abs(dy) < 0.25) {
      // 3-round bursts
      e.burst = (e.burst + 1) % 4;
      e.shotTimer = e.burst === 3 ? 2.4 : 0.16;
      if (e.burst < 3) {
        const lead = _v2.copy(player.position).addScaledVector(player.velocity, dist / 190);
        const dir = lead.sub(e.position).sub(new THREE.Vector3(0, -2.5, 0)).normalize();
        dir.x += (Math.random() - 0.5) * 0.04;
        dir.y += (Math.random() - 0.5) * 0.04;
        const muzzle = _v1.copy(e.position).add(new THREE.Vector3(0, 2.5, 0)).addScaledVector(dir, 3.5);
        this.fireShot(muzzle, dir, 190, 6);
      }
    }
  }
}

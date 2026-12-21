import * as THREE from 'three';
import { audio } from '../../audio.js';
import { sfx } from '../sfx.js';
import { buildMark1 } from '../actors/mark1.js';

// ---------------------------------------------------------------------------
// Third-person character controllers.
//
// WalkerController: Tony on foot. Camera-relative WASD, sprint, crouch,
// over-the-shoulder orbit camera with collision, health with regen.
// Mark1Controller: the cave armor. Slow, heavy, camera-shaking steps; LMB
// flamethrowers (heat builds, overheat locks weapons), RMB shoulder rocket
// (limited ammo), F/Q haymaker punch that smashes obstacles and enemies,
// narrow visor slit, and a short jump-jet burst only when the mission allows.
// ---------------------------------------------------------------------------
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dir = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export class WalkerController {
  constructor(mission, actor, opts = {}) {
    this.m = mission;
    this.actor = actor;
    this.input = mission.input;
    this.camera = mission.camera;
    this.world = mission.world;
    this.o = { walk: 1.7, run: 4.4, crouch: 1.1, accel: 10, radius: 0.32, height: 1.8, camDist: 2.9, camHeight: 1.62, shoulder: 0.42, fov: 62, health: 100, regen: 9, regenDelay: 4, ...opts };
    this.position = actor.position;
    this.velocity = new THREE.Vector3();
    this.yaw = actor.heading || 0;
    this.pitch = 0.12;
    this.enabled = true;
    this.alive = true;
    this.maxHealth = this.o.health;
    this.health = this.o.health;
    this.sinceHit = 99;
    this.crouched = false;
    this.sprinting = false;
    this.camPos = new THREE.Vector3();
    this.camInit = false;
    this.lastStep = 0;
    this.shake = 0;
    this.speedMul = 1;
    this.lookOnly = false;      // e.g. seated in the humvee: mouse look, no walking
    this.invuln = false;
  }

  get moving() { return this.velocity.lengthSq() > 0.2; }
  get isArmored() { return false; }

  takeDamage(amount, from) {
    if (!this.alive || this.invuln || this.cineInvuln) return;
    this.health -= amount;
    this.sinceHit = 0;
    this.m.ui.hurt(0.4 + amount / 40);
    setTimeout(() => this.m.ui.hurt(Math.max(0, 1 - this.health / this.maxHealth) * 0.5), 180);
    this.actor.hurt?.();
    audio.damage?.(amount * 0.4);
    if (from) this.lastHitFrom = from.clone();
    if (this.health <= 0) { this.health = 0; this.alive = false; this.onDeath?.(); }
  }

  key(code) {
    if (!this.enabled) return;
    if (code === 'KeyC' || code === 'ControlLeft') this.crouched = !this.crouched;
  }

  setYaw(y) { this.yaw = y; this.actor.heading = y; }

  update(dt) {
    const I = this.input, o = this.o;
    this.sinceHit += dt;
    if (this.alive && this.sinceHit > o.regenDelay) this.health = Math.min(this.maxHealth, this.health + o.regen * dt);
    if (this.alive && this.sinceHit > 1) this.m.ui.hurt(Math.max(0, 0.6 - this.health / this.maxHealth) * 0.9);

    const mouse = I.consumeMouse();
    if (this.enabled && !this.m.cine.active) {
      this.yaw -= mouse.x * 0.0022;
      this.pitch = THREE.MathUtils.clamp(this.pitch + mouse.y * 0.0022, -0.9, 1.1);
    }
    let fwd = 0, str = 0;
    if (this.enabled && this.alive && !this.lookOnly) {
      fwd = (I.down('KeyW') ? 1 : 0) - (I.down('KeyS') ? 1 : 0);
      str = (I.down('KeyD') ? 1 : 0) - (I.down('KeyA') ? 1 : 0);
    }
    this.sprinting = I.down('ShiftLeft') && fwd > 0 && !this.crouched && this.enabled;
    const maxS = (this.crouched ? o.crouch : this.sprinting ? o.run : o.walk) * this.speedMul;
    const f = _v.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const r = _v2.set(-f.z, 0, f.x);
    const want = _dir.set(0, 0, 0).addScaledVector(f, fwd).addScaledVector(r, str);
    if (want.lengthSq() > 1) want.normalize();
    want.multiplyScalar(maxS);
    this.velocity.x += (want.x - this.velocity.x) * Math.min(1, o.accel * dt);
    this.velocity.z += (want.z - this.velocity.z) * Math.min(1, o.accel * dt);
    if (!this.enabled) this.velocity.multiplyScalar(Math.exp(-8 * dt));

    if (!this.externalMove) {
      this.position.x += this.velocity.x * dt;
      this.position.z += this.velocity.z * dt;
      this.world.pushOut(this.position, o.radius, o.height);
      if (this.bounds) this.bounds(this.position);
      const floor = this.world.supportHeight(this.position.x, this.position.z, this.position.y + 0.1, 0.5);
      if (this.velocity.y > 0 || this.position.y > floor + 0.3) {
        // airborne (jump jets / falling off a ledge)
        this.velocity.y -= 16 * dt;
        this.position.y += this.velocity.y * dt;
        if (this.position.y <= floor) {
          if (this.velocity.y < -6) this.onLand?.(-this.velocity.y);
          this.position.y = floor;
          this.velocity.y = 0;
        }
      } else {
        this.velocity.y = 0;
        this.position.y += (floor - this.position.y) * Math.min(1, dt * 14);
      }
    }

    // actor facing + locomotion state
    const hs = Math.hypot(this.velocity.x, this.velocity.z);
    if (hs > 0.3 && this.enabled) {
      const target = Math.atan2(-this.velocity.x, -this.velocity.z);
      let d = target - this.actor.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.actor.heading += d * Math.min(1, dt * 9);
    }
    this.actor.speed = hs;
    if (this.actor.state !== 'dead' && !this.poseLock) this.actor.state = this.crouched ? 'crouch' : 'idle';
    this._steps(dt, hs);
    if (!this.m.cine.active) this._camera(dt);
  }

  _steps(dt, hs) {
    if (hs < 0.4) return;
    this.lastStep += dt * hs;
    if (this.lastStep > (this.o.stride || 0.75)) {
      this.lastStep = 0;
      this.onStep?.();
    }
  }

  _camera(dt) {
    const o = this.o;
    const head = _v.copy(this.position);
    head.y += (this.crouched ? o.camHeight * 0.68 : o.camHeight);
    const back = _v2.set(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    const right = _dir.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const pivot = head.clone().addScaledVector(right, o.shoulder);
    let dist = o.camDist * (this.sprinting ? 1.12 : 1);
    // pull in when something is between the head and the camera
    const t = this.world.raycast(pivot, back, dist + 0.3, 0.2);
    if (t !== null) dist = Math.max(0.6, t - 0.3);
    const desired = pivot.clone().addScaledVector(back, dist);
    const gy = this.world.groundHeight(desired.x, desired.z) + 0.25;
    if (desired.y < gy) desired.y = gy;
    if (!this.camInit) { this.camPos.copy(desired); this.camInit = true; }
    this.camPos.lerp(desired, Math.min(1, dt * 16));
    this.camera.position.copy(this.camPos);
    const look = pivot.clone().addScaledVector(back, -12);
    this.camera.lookAt(look);
    if (this.shake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.12;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.12;
      this.shake = Math.max(0, this.shake - dt * 3);
    }
    const fov = o.fov + (this.sprinting ? 5 : 0);
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 5); this.camera.updateProjectionMatrix(); }
  }

  aimRay(origin, dir) {
    this.camera.getWorldPosition(origin);
    this.camera.getWorldDirection(dir);
  }

  dispose() {}
}

// ---------------------------------------------------------------------------
// Mark I actor: Human-compatible interface over the Mark I rig, with heavy
// procedural animation (lumbering gait, weapon poses, punch, boot-up).
// ---------------------------------------------------------------------------
export class Mark1Actor {
  constructor(parts = buildMark1()) {
    this.p = parts;
    this.root = parts.root;
    this.position = this.root.position;
    this.heading = 0;
    this.speed = 0;
    this.state = 'idle';
    this.phase = 0;
    this.t = 0;
    this.flame = 0;       // 0..1 flamethrower arms raised
    this.rocketT = 0;
    this.punchT = 0;
    this.power = 1;       // boot-up / damage slump
    this.alive = true;
  }
  talk() {}
  hurt() { this.hurtT = 0.25; }
  update(dt) {
    const P = this.p;
    this.t += dt;
    this.root.rotation.y = this.heading;
    const k = Math.min(1, dt * 7);
    const s = this.speed;
    const set = (o, x, y, z) => { o.rotation.x += (x - o.rotation.x) * k; o.rotation.y += (y - o.rotation.y) * k; o.rotation.z += (z - o.rotation.z) * k; };
    const pw = this.power;
    let hipY = 1.0 - (1 - pw) * 0.25;
    // gait: slow and wide with a side-to-side weight shift
    let lh = 0, rh = 0, lk = 0, rk = 0, sway = 0, bob = 0, armL = 0, armR = 0;
    if (s > 0.15) {
      this.phase += dt * s * 2.2;
      const sw = Math.sin(this.phase), cw = Math.cos(this.phase);
      lh = sw * 0.38; rh = -sw * 0.38;
      lk = Math.max(0, -cw) * 0.75; rk = Math.max(0, cw) * 0.75;
      sway = sw * 0.07; bob = Math.abs(cw) * 0.05;
      armL = -sw * 0.25; armR = sw * 0.25;
      // step impact on each footfall
      const foot = Math.sign(cw);
      if (foot !== this._foot) { this._foot = foot; this.onStep?.(); }
    }
    P.hips.position.y += ((hipY - bob) - P.hips.position.y) * k;
    set(P.hips, 0, 0, sway);
    set(P.torso, 0.08 + (1 - pw) * 0.45, 0, -sway * 0.6);
    set(P.head, -(1 - pw) * 0.3, 0, 0);
    // three.js: -x swings a limb forward
    set(P.legs.left.hip, -lh, 0, 0.05); set(P.legs.right.hip, -rh, 0, -0.05);
    set(P.legs.left.knee, lk, 0, 0); set(P.legs.right.knee, rk, 0, 0);
    const A = P.arms;
    // weapon poses override the swing
    const fl = this.flame;
    let lsx = -armL, rsx = -armR, lex = -0.35, rex = -0.35, lsz = 0.12, rsz = -0.12;
    if (fl > 0.01) { lsx = -1.35 * fl + lsx * (1 - fl); rsx = -1.35 * fl + rsx * (1 - fl); lex = -0.2; rex = -0.2; lsz = 0.05; rsz = -0.05; }
    if (this.rocketT > 0) { this.rocketT -= dt; lsx = -1.5; lex = -0.05; }
    if (this.punchT > 0) {
      this.punchT -= dt;
      const ph = 1 - this.punchT / 0.55;
      const wind = ph < 0.35 ? ph / 0.35 : 1 - (ph - 0.35) / 0.65;
      rsx = ph < 0.35 ? 0.6 * wind : -1.55; rex = ph < 0.35 ? -1.6 : -0.1;
      set(P.torso, 0.1, ph < 0.35 ? 0.35 : -0.4, 0);
    }
    if ((1 - pw) > 0.3) { lsx = 0.1; rsx = 0.1; lex = -0.1; rex = -0.1; }
    set(A.left.shoulder, lsx, 0, lsz); set(A.right.shoulder, rsx, 0, rsz);
    set(A.left.elbow, lex, 0, 0); set(A.right.elbow, rex, 0, 0);
    if (this.hurtT > 0) { this.hurtT -= dt; P.torso.rotation.x -= 0.08; }
  }
}

export class Mark1Controller extends WalkerController {
  constructor(mission, actor, opts = {}) {
    super(mission, actor, { walk: 1.25, run: 2.1, crouch: 1.0, accel: 3.2, radius: 0.55, height: 2.2, camDist: 4.4, camHeight: 2.3, shoulder: 0.7, fov: 58, health: 260, regen: 0, stride: 1.1, ...opts });
    this.heat = 0;
    this.overheat = false;
    this.rockets = opts.rockets ?? 2;
    this.rocketCd = 0;
    this.punchCd = 0;
    this.jets = false;          // enabled by the mission at the cave mouth
    this.jetFuel = 1;
    this.flaming = false;
    this.flameLoop = mission.sound('flame');
    this.visor = opts.visor ?? true;
    actor.onStep = () => {
      this.shake = Math.min(1, this.shake + 0.35);
      sfx.thud(this.position, 0.8);
      audio.servo?.(0.6);
      if (Math.random() < 0.5) mission.fx.dust?.(this.position.clone(), 0.25);
    };
    // flame visuals: cone of additive particles from both forearm nozzles
    this.nozzleL = actor.p.arms.left.nozzle;
    this.nozzleR = actor.p.arms.right.nozzle;
    this.flameLight = new THREE.PointLight(0xff7a20, 0, 18, 1.6);
    mission.scene.add(this.flameLight);
  }

  get isArmored() { return true; }

  takeDamage(amount, from) {
    // bullets mostly spark off the plates
    super.takeDamage(amount * 0.35, from);
    this.m.ui.hurt(0);
    sfx.ping(this.position);
    if (from) this.m.fx.sparks(this.position.clone().add(new THREE.Vector3(0, 1.4 + Math.random() * 0.6, 0)).addScaledVector(_v.copy(from).sub(this.position).setY(0).normalize(), 0.5), new THREE.Color(1, 0.75, 0.35));
  }

  key(code) {
    if (!this.enabled || !this.alive) return;
    if ((code === 'KeyF' || code === 'KeyQ') && this.punchCd <= 0) this.punch();
  }

  punch() {
    this.punchCd = 0.9;
    this.actor.punchT = 0.55;
    audio.servo?.(1);
    setTimeout(() => {
      if (!this.alive) return;
      const fwd = _v.set(-Math.sin(this.actor.heading), 0, -Math.cos(this.actor.heading));
      const hit = this.position.clone().addScaledVector(fwd, 1.4).setY(this.position.y + 1.4);
      const n = this.onPunch?.(hit, fwd) || 0;
      if (n) { sfx.thud(hit, 1.4); this.shake = 1; this.m.fx.debris?.(hit, 1); }
    }, 200);
  }

  update(dt) {
    super.update(dt);
    const I = this.input;
    this.rocketCd -= dt;
    this.punchCd -= dt;
    // heading follows the camera when using weapons (strafe-aim)
    const wantsFlame = this.enabled && this.alive && I.firePrimary && !this.overheat;
    this.flaming = wantsFlame;
    if (wantsFlame || I.fireSecondary) {
      let d = this.yaw - this.actor.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.actor.heading += d * Math.min(1, dt * 6);
    }
    this.actor.flame += ((wantsFlame ? 1 : 0) - this.actor.flame) * Math.min(1, dt * 8);
    this.heat = Math.max(0, Math.min(100, this.heat + (wantsFlame ? 26 : -14) * dt));
    if (this.heat >= 100 && !this.overheat) { this.overheat = true; sfx.error(); this.m.bark('tony', 'Come on, come on — cool down!'); }
    if (this.overheat && this.heat < 35) this.overheat = false;
    this.flameLoop.set(wantsFlame ? 0.55 : 0, wantsFlame ? 1200 : 600);
    this.flameLight.intensity += ((wantsFlame ? 60 : 0) - this.flameLight.intensity) * Math.min(1, dt * 10);
    if (wantsFlame) this._flame(dt);

    if (this.enabled && this.alive && I.fireSecondary && this.rocketCd <= 0 && this.rockets > 0) this._rocket();

    // jump jets: short, wobbly bursts (no real flight)
    if (this.jets && this.enabled && I.down('Space') && this.jetFuel > 0) {
      this.jetFuel = Math.max(0, this.jetFuel - dt * 0.45);
      this.velocity.y = Math.min(6, (this.velocity.y || 0) + 22 * dt);
      this.shake = Math.max(this.shake, 0.5);
    }

    // HUD
    const ui = this.m.ui;
    ui.visor(this.visor && !this.m.cine.active);
    ui.crosshair(this.m.cine.active ? null : 'big');
    ui.meter('armor', 'ARMOR', this.health / this.maxHealth, '#c8c2b8', null, this.health / this.maxHealth < 0.25);
    ui.meter('heat', this.overheat ? 'OVERHEAT' : 'FLAME HEAT', this.heat / 100, this.overheat ? '#ff4020' : '#ff9a30', null, this.overheat);
    ui.meter('rocket', 'ROCKETS', this.rockets / 2, '#e0d0a0', `${this.rockets}`);
    if (this.jets) ui.meter('jets', 'JET FUEL', this.jetFuel, '#8fdcff');
  }

  _flame(dt) {
    const fx = this.m.fx;
    const fwd = _dir.set(-Math.sin(this.actor.heading), -0.08 + -this.pitch * 0.3, -Math.cos(this.actor.heading)).normalize();
    for (const nz of [this.nozzleL, this.nozzleR]) {
      nz.getWorldPosition(_v);
      for (let i = 0; i < 4; i++) {
        const sp = fwd.clone().multiplyScalar(24 + Math.random() * 8);
        sp.x += (Math.random() - 0.5) * 3; sp.y += (Math.random() - 0.5) * 2 + 1; sp.z += (Math.random() - 0.5) * 3;
        const c = new THREE.Color().setHSL(0.05 + Math.random() * 0.05, 1, 0.5 + Math.random() * 0.2);
        fx.spawn(_v.clone(), sp, c, 1.2 + Math.random() * 1.5, 0.6 + Math.random() * 0.3, 0.94, -2);
      }
      if (Math.random() < 0.3) fx.smoke?.(_v.clone().addScaledVector(fwd, 9), new THREE.Vector3(0, 2, 0), 1.2, 0.25, 0.08);
    }
    this.flameLight.position.copy(this.position).addScaledVector(fwd, 5).setY(this.position.y + 1.5);
    this.onFlame?.(this.position.clone().setY(this.position.y + 1.3), fwd.clone(), 14.5, 0.4, dt);
  }

  _rocket() {
    this.rockets--;
    this.rocketCd = 1.2;
    this.actor.rocketT = 0.7;
    const start = new THREE.Vector3();
    this.actor.p.rocket.getWorldPosition(start);
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    // aim at what the crosshair hits
    const camO = this.camera.getWorldPosition(new THREE.Vector3());
    const t = this.world.raycast(camO, dir, 120, 0.5) ?? 120;
    const target = camO.addScaledVector(dir, t);
    const vel = target.clone().sub(start).normalize().multiplyScalar(38);
    audio.missile?.();
    const mesh = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.5, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5a5048, emissive: 0xff6020, emissiveIntensity: 0.4 }));
    mesh.position.copy(start);
    this.m.scene.add(mesh);
    let life = 4;
    this.m.sched.every((dt) => {
      life -= dt;
      mesh.position.addScaledVector(vel, dt);
      mesh.lookAt(_v.copy(mesh.position).add(vel));
      this.m.fx.smoke?.(mesh.position.clone(), new THREE.Vector3(0, 0.5, 0), 0.6, 0.35, 0.3);
      const hitEnemy = this.onRocketProbe?.(mesh.position);
      const p = mesh.position;
      if (life <= 0 || hitEnemy || p.y < this.world.groundHeight(p.x, p.z) || this.world.pointInSolid(p)) {
        this.m.scene.remove(mesh);
        this.m.fx.explosion(p.clone(), 1.3);
        audio.explosion(false, p);
        this.onExplosion?.(p.clone(), 6, 120);
        return true;
      }
      return false;
    });
  }

  dispose() { this.flameLoop.stop(); }
}

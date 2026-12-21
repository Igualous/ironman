import * as THREE from 'three';
import { SUITS, buildSuit, suitHeight, suitRadius } from './suits.js';
import { audio } from './audio.js';
import { createFlame } from './fx/thrusters.js';
import { damp } from './shared.js';
import { articulate, handPose, Assembly, setHelmet } from './armor/rig.js';
import { Gait, GROUND_SPEED } from './armor/gait.js';
import { FlightPose } from './armor/flight.js';
import { Combat } from './armor/combat.js';
import { AnimLayers, rollAngle } from './armor/layers.js';
import { FLY_STD, FLY_BOOST, flightProfile } from './flightProfile.js';

const GRAVITY = 28;
// Flight pace: per-armor profile derived from the stat sheet (flightProfile.js).
// Turbo is half of what it was (0.3 x boostSpeed), a pure climb is 30% of cruise.
export { FLY_STD, FLY_BOOST };
// minimum ARC charge (fraction of maxEnergy) needed to engage the turbo
const BOOST_MIN_ENERGY = 0.25;
const BRAKE_K = 1.5, BRAKE_MIN = 7, BRAKE_MAX = 120;   // S: decel = min + k*speed (1/s), capped (m/s^2)
const WORLD_BOUND = 2600;
const CEILING = 1500;
const JUMP_SPEED = 9;          // m/s: a single Space tap is a plain hop
const DOUBLE_TAP = 0.32;       // s: two Space taps inside this window engage the thrusters

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const _near = [];
const _n = new THREE.Vector3();
// flight collision classes: fK/fMax = damage as a fraction of max health, keep = speed kept,
// sink = altitude lost (m/s), dur = loss of control (s), ctl = steering available at the moment of impact
const IMPACT = {
  light: { fK: 0.10, fMax: 0.07, keep: 0.55, sink: 9, dur: 1.0, ctl: 0.25 },
  strong: { fK: 0.18, fMax: 0.13, keep: 0.35, sink: 14, dur: 1.15, ctl: 0.1 },
  bridge: { fK: 0.13, fMax: 0.09, keep: 0.45, sink: 11, dur: 1.0, ctl: 0.2 },
  terrain: { fK: 0.08, fMax: 0.05, keep: 0.5, sink: 0, dur: 0.8, ctl: 0.35 },
  vehicle: { fK: 0.14, fMax: 0.08, keep: 0.4, sink: 8, dur: 0.9, ctl: 0.3 },
  object: { fK: 0.04, fMax: 0.03, keep: 0.75, sink: 4, dur: 0.6, ctl: 0.6 },
};
const DOWN = new THREE.Vector3(0, -1, 0);
const CAR_STEP = 0.35;
// walkable height of a car body at local length offset lz: bonnet / boot are lower than the cabin on cars
const CAR_HT = (v, lz) => (v.h > 2.2 || Math.abs(lz) < v.len * 0.25 ? v.h : v.h * 0.62);
const UP = new THREE.Vector3(0, 1, 0);
const COM = new THREE.Vector3(0, 1.1, 0);   // body rotates around the chest, not the feet

export class Player {
  constructor(scene, camera, world, fx) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.fx = fx;

    this.group = new THREE.Group();
    scene.add(this.group);

    // reactor/thruster glow so the suit never goes full silhouette at night
    this.glowLight = new THREE.PointLight(0x8fd8ff, 25, 18, 1.8);
    this.glowLight.position.set(0, 1.3, -0.6);
    this.group.add(this.glowLight);

    this.velocity = new THREE.Vector3();
    this.traffic = null;     // set by Traffic.update: car collision / perception
    this._cars = []; this._roofCar = null; this._roofV = null; this._roofX = 0; this._roofZ = 0;
    this.yaw = 0;
    this.pitch = 0.12;
    this.grounded = true;
    this.jumping = false;        // airborne without thrust (hop or fall); flight needs a Space double-tap
    this.spaceHeld = false;
    this.lastSpaceTap = -1;
    this.clock = 0;
    this.boosting = false;
    this.dead = false;
    this.firstPerson = false;
    this.timeSinceDamage = 99;
    this.camDistance = 3.5;
    this.flameTime = 0;
    this.throttle = 0;
    this.fireTimer = { left: 0, right: 0 };
    this.unibeam = false;
    this.podTimer = 0;
    this.landTimer = 0;
    this.takeoffTimer = 0;
    this.wasBoosting = false;
    this.dodgeT = 0;         // legacy field (the conventional dodge was removed); always 0
    this.damageAbsorb = null;   // (amount, from) => remaining: the energy field soaks damage here
    // barrel roll (TAB + A/D) and flight collisions: plain state for the animation layer
    this.rollState = { active: false, phase: 'idle', dir: 0, side: null, t: 0, dur: 0.6, u: 0, angle: 0, cd: 0, count: 0, weight: 1 };
    this.collisionState = { active: false, kind: null, direction: null, side: null, normal: new THREE.Vector3(), speed: 0, t: 0, dur: 1, control: 1, damage: 0, count: 0 };
    this._strafePrev = 0;
    // free fall (no thrusters), LMB recoil, thruster overrides and unibeam links for the animation layers (armor/layers.js)
    this.fallState = { active: false, airborne: false, top: 0, drop: 0, vy: 0, u: 0, t: 0, recover: 0, seed: 0, count: 0 };
    this.fallRecover = 0;
    this.fireKick = { left: 0, right: 0 };
    this.animFx = null;
    this.beamRef = null;       // WeaponSystem.beam (state machine) — set by the weapon system
    this.beamCharge = 0.5;
    this.beamBrace = 0;
    this.isCarved = null;    // (point, collider) => true when the collider is destroyed there (set by main.js)
    this.camVel = new THREE.Vector3();
    this._prevCam = new THREE.Vector3();
    this.shake = 0;
    this.camKick = 0;        // heavy blows: a short push of the camera
    this.beamCam = 0;        // unibeam over-the-shoulder zoom (0..1)
    this.beamCamT = 0;
    this.faceYaw = null;     // combat soft lock / dash / abilities steer the body
    this.yawSnap = false;    // abilities that spin the body set the yaw directly
    this.airPose = null;     // { lift, tuck } — hover legs while grounded (dash skate, ability hops)
    this.thrustFx = null;    // { boot, back, palm } flame overrides for powers

    this.suitIndex = 0;
    this.suit = null;
    // faceplate mechanism: 0 sealed .. 1 open (H on the ground; seals for flight)
    this.helmetOpen = 0;
    this.helmetTarget = 0;
    this.def = SUITS[0];
    this.health = this.def.stats.maxHealth;
    this.energy = this.def.stats.maxEnergy;
    this.combat = new Combat(this);   // melee animation layer (armor/combat.js)
    this.layers = new AnimLayers(this);   // priority / blend resolver over locomotion + clips
    this.switchSuit(0, true);

    this.group.position.set(0, 0.2, 40);
  }

  get position() { return this.group.position; }
  // body yaw: root.rotation.y is polluted by the barrel-roll quaternion, so during a roll use the base yaw
  get bodyYaw() { return this.rollState.active && this._poseY !== undefined ? this._poseY : this.suit.root.rotation.y; }
  get speed() { return this.velocity.length(); }
  // per-armor flight numbers (cruise / turbo / climb / accel / brake / control / weight)
  get flight() {
    const st = this.def.stats;
    const c = this._fp;
    if (!c || c.def !== this.def || c.ms !== st.maxSpeed || c.bs !== st.boostSpeed || c.ac !== st.accel) {
      this._fp = { def: this.def, ms: st.maxSpeed, bs: st.boostSpeed, ac: st.accel, p: flightProfile(this.def) };
    }
    return this._fp.p;
  }
  // 0..1 of the armor's turbo speed (speed FX / grading normalise by this)
  // speed grading while coasting after a turbo run, normalised by the armor's own turbo
  get coastFx() { const f = this.flight; return Math.max(0, (this.speed - f.cruise * 1.2) / Math.max(1, f.turbo - f.cruise * 1.2)) * 0.38; }
  get speedNorm() { return Math.min(1, this.speed / this.flight.turbo); }

  // World-space muzzle positions for the weapon system.
  getPalmWorld(side, target) { return this.suit.arms[side].palm.getWorldPosition(target); }
  getChestWorld(target) { return this.suit.reactor.getWorldPosition(target); }
  aimDirection(target) { return this.camera.getWorldDirection(target); }

  // weapon hooks drive the arm/pod animation
  notifyFire(side) { this.fireTimer[side] = 0.55; this.fireKick[side] = 1; }
  notifyMissiles() { this.podTimer = 1.2; }
  notifyUnibeam(on) { this.unibeam = on; this.beamCamT = on ? 1 : 0; }

  switchSuit(index, instant = false) {
    if (index === this.suitIndex && this.suit) return;
    const healthFrac = this.suit ? this.health / this.def.stats.maxHealth : 1;
    const energyFrac = this.suit ? this.energy / this.def.stats.maxEnergy : 1;

    if (this.suit) this.group.remove(this.suit.root);
    this.suitIndex = index;
    this.def = SUITS[index];
    this.suit = buildSuit(this.def);
    this.gait = new Gait(this.suit);
    this.flightPose = new FlightPose();
    this.softLand = 0; this.softPeak = 0; this.softDur = 0.4; this.prep = null; this.hopFx = 0;
    this.helmetOpen = 0;
    this.helmetTarget = 0;
    // yaw about world up first, then pitch/roll in the body frame, so the
    // suit still turns correctly when pitched flat (turbo flight)
    this.suit.root.rotation.order = 'YXZ';
    this.group.add(this.suit.root);
    this.glowLight.color.set(this.def.glow);

    this.health = this.def.stats.maxHealth * healthFrac;
    this.energy = this.def.stats.maxEnergy * energyFrac;
    this._buildFlames();

    this.pieceAsm = null;
    if (!instant) {
      if (this.def.style?.extras?.includes('nano')) {
        // nanotech: the surface grows outward from the reactor (dissolve front)
        this.suit.assemble.uAsm.value = 0;
        this.assembling = 0.0001;
      } else {
        // plated suits: every component flies in, spins into its socket, locks
        this.suit.assemble.uAsm.value = 1;
        this.suit.assembly ||= new Assembly(this.suit);
        this.pieceAsm = this.suit.assembly;
        this.pieceAsm.set(0);
        this.pieceAsmT = 0;
        let clanks = 0;
        this.pieceAsm.onLock = () => { if (clanks++ % 6 === 0) audio.clank?.(0.35); };
      }
      this.fx.ring(this.position.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Color(this.def.glow), 8, 0.5);
      audio.suitUp?.();
    }
  }

  _buildFlames() {
    for (const f of this.flames || []) f.mesh.parent?.remove(f.mesh);
    this.flames = [];
    const color = new THREE.Color(this.def.glow);
    const add = (anchor, kind) => {
      const f = createFlame(color);
      anchor.add(f.mesh);
      f.kind = kind;
      this.flames.push(f);
    };
    add(this.suit.legs.left.sole, 'boot');
    add(this.suit.legs.right.sole, 'boot');
    add(this.suit.arms.left.palm, 'palm');
    add(this.suit.arms.right.palm, 'palm');
    for (const b of this.suit.backThrusters || []) add(b, 'back');
  }

  // Highest support surface at or below the suit (ground, roof, deck).
  supportHeight(x, z) {
    const h = this.world.supportHeight(x, z, this.position.y);
    return this._cars.length ? Math.max(h, this._carTop(x, z)) : h;
  }

  // Roof / hood / boot of a nearby car as walkable surface (only within a step of the feet; else the side is a wall)
  _carTop(x, z) {
    let best = -1e9;
    const R = 0.15, y = this.position.y;
    for (const v of this._cars) {
      if (Math.abs(v.roll) > 1.2) continue;
      const c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
      const ox = x - v.x, oz = z - v.z;
      const lx = ox * c - oz * sn, lz = ox * sn + oz * c;
      if (Math.abs(lx) > v.w / 2 + R || Math.abs(lz) > v.len / 2 + R) continue;
      const top = v.y + CAR_HT(v, lz);
      if (top <= y + CAR_STEP && top > best) { best = top; this._roofCar = v; }
    }
    return best;
  }

  // Suit capsule vs every car within ~15 m, at any speed: penetration is resolved against the car's yaw-aligned
  // box (the player is pushed out, never through); the exchange of momentum / damage lives in Traffic.playerContact.
  _collideVehicles() {
    const T = this.traffic, cars = this._cars;
    if (!T || this.indoors || this.dead || !T.near.length) { cars.length = 0; this._roofV = null; return; }
    const p = this.position, R = suitRadius(this.def), H = suitHeight(this.def);
    // riding on a moving car: follow it
    if (this._roofV && this.grounded) { p.x += this._roofV.x - this._roofX; p.z += this._roofV.z - this._roofZ; }
    for (let it = 0; it < 2 * cars.length; it++) {   // two passes: pushing out of one car must not leave us inside its neighbour
      const v = cars[it % cars.length], first = it < cars.length;
      const c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
      const ox = p.x - v.x, oz = p.z - v.z;
      const lx = ox * c - oz * sn, lz = ox * sn + oz * c;
      const hw = v.w / 2, hl = v.len / 2;
      const cx = lx < -hw ? -hw : lx > hw ? hw : lx, cz = lz < -hl ? -hl : lz > hl ? hl : lz;
      if (p.y >= v.y + CAR_HT(v, cz) - CAR_STEP || p.y + H <= v.y + 0.05) continue;
      let nl = lx - cx, nm = lz - cz, pen;
      const d = Math.hypot(nl, nm);
      if (d > 1e-5) { if (d >= R) continue; pen = R - d; nl /= d; nm /= d; }
      else {
        const px = hw + R - Math.abs(lx), pz = hl + R - Math.abs(lz);
        if (px < pz) { nl = lx < 0 ? -1 : 1; nm = 0; pen = px; } else { nl = 0; nm = lz < 0 ? -1 : 1; pen = pz; }
      }
      const nx = nl * c + nm * sn, nz = -nl * sn + nm * c;
      p.x += nx * pen; p.z += nz * pen;
      // closing speed along the normal, relative to the car's own motion
      let cvx = 0, cvz = 0;
      if (v.mode === 'lane' || v.mode === 'turn' || v.mode === 'highway') { cvx = -sn * v.v; cvz = -c * v.v; }
      else if (v.mode === 'phys') { cvx = v.vx; cvz = v.vz; }
      const into = -((this.velocity.x - cvx) * nx + (this.velocity.z - cvz) * nz);
      if (first && into > 0) T.playerContact(this, v, nx, nz, into, p.x, p.z);
    }
    this._roofV = this.grounded ? this._roofCar : null;
    if (this._roofV) { this._roofX = this._roofV.x; this._roofZ = this._roofV.z; }
  }

  takeDamage(amount, from) {   // from: optional world position of the source (directional reaction)
    if (this.dead) return;
    const raw = amount;
    if (this.blocking) amount *= 0.4;
    if (this.damageAbsorb) amount = this.damageAbsorb(amount, from);   // energy field
    if (amount <= 0) { this.combat?.onHit?.(0, from); return; }
    this.health -= amount;
    this.timeSinceDamage = 0;
    this.shake = Math.min(1, this.shake + amount / 30);
    this.combat?.onHit(raw, from);
    audio.damage ? audio.damage(amount) : audio.hit();
    if (this.health <= 0) {
      this.health = 0;
      this.dead = true;
      this.fx.explosion(this.position.clone(), 2);
      audio.explosion(true);
    }
  }

  // contact mass for vehicle collisions (tonne-ish units shared with traffic MASS)
  get mass() { return 0.55 * Math.pow(this.def.stats.scale, 1.5); }

  respawn() {
    this.dead = false;
    this.health = this.def.stats.maxHealth;
    this.energy = this.def.stats.maxEnergy;
    this.velocity.set(0, 0, 0);
    this.group.position.set(0, 0.2, 40);
    this.grounded = true;
  }

  update(dt, input) {
    const stats = this.def.stats;
    this.timeSinceDamage += dt;
    if (this.pieceAsm) {
      this.pieceAsmT += dt * 0.8;
      this.pieceAsm.set(this.pieceAsmT);
      if (this.pieceAsmT >= 1.05) { this.pieceAsm.finish(); this.pieceAsm = null; }
    }
    if (this.punchT > 0) this.punchT -= dt;
    this.clock += dt;
    if (this.grounded) this.jumping = false;
    if (this.assembling) {
      this.assembling = Math.min(1, this.assembling + dt * 0.9);
      this.suit.assemble.uAsm.value = this.assembling;
      this.getChestWorld(this.suit.assemble.uAsmCenter.value);
      if (this.assembling >= 1) this.assembling = 0;
    }

    // ---- camera orbit from mouse ----
    const mouse = input.consumeMouse();
    this.yaw -= mouse.x * 0.0023;
    this.pitch += mouse.y * 0.0023;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.45, 1.45);

    if (this.dead) {
      this.velocity.y -= GRAVITY * dt;
      this.group.position.addScaledVector(this.velocity, dt);
      const floor = this.supportHeight(this.position.x, this.position.z);
      if (this.position.y < floor) { this.position.y = floor; this.velocity.set(0, 0, 0); }
      this._updateCamera(dt);
      audio.setThruster(0);
      this._updateFlames(dt, 0);
      return;
    }

    this._roofCar = null;
    if (this.traffic) this.traffic.carsNear(this.position, 15, this._cars);

    // ---- input direction ----
    const camDir = _v1.set(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      -Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch)
    );
    const flatFwd = _v2.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = _v3.set(-flatFwd.z, 0, flatFwd.x);

    _desired.set(0, 0, 0);
    const fwdInput = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
    const strafeInput = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
    const upInput = (input.down('Space') ? 1 : 0) - (input.down('KeyC') ? 1 : 0);
    this.inputs = { fwd: fwdInput, strafe: strafeInput, up: upInput };

    // Space: one tap hops, a quick double tap lights the thrusters (from the
    // ground or mid-jump). Once flying, holding Space climbs as before.
    const spaceDown = input.down('Space');
    let spaceTap = false, doubleTap = false;
    if (spaceDown && !this.spaceHeld) {
      spaceTap = true;
      doubleTap = this.lastSpaceTap >= 0 && this.clock - this.lastSpaceTap < DOUBLE_TAP;
      this.lastSpaceTap = doubleTap ? -1 : this.clock;
    }
    this.spaceHeld = spaceDown;
    // ground launches have a short preparation (knees load, arms swing back) before the impulse
    if (this.prep) {
      this.prep.t -= dt;
      if (doubleTap && this.prep.kind === 'jump') this.prep.kind = 'fly';
      if (this.prep.t <= 0) { const kind = this.prep.kind; this.prep = null; if (this.grounded) kind === 'fly' ? this._takeOff() : this._jump(); }
    } else if (doubleTap && this.jumping) this._takeOff();
    else if (doubleTap && !this.grounded && !this.jumping && this.takeoffTimer <= 0 && !this.dead) this._cancelFlight();   // flying: double-tap cuts the thrusters (a fresh pair of taps re-lights them)
    else if ((doubleTap || spaceTap) && this.grounded && !this.combat.locked) {
      if (!doubleTap) this._jump();   // a plain jump leaves on the same frame (no input lag); the knees tuck on the rise
      else { const pt = this.def.stats.scale > 1.6 ? 0.42 : 0.13; this.prep = { kind: 'fly', t: pt, t0: pt }; this.combat.cancel(); }   // the Hulkbuster crouches and charges longer
      this.gait.compress.kick(-3);
    } else if (doubleTap && this.grounded) this._takeOff();
    else if (spaceTap && this.grounded) this._jump();

    // S in flight is a universal brake, never reverse thrust
    const flying = !this.grounded && !this.jumping;
    const braking = flying && input.down('KeyS');
    const thrustFwd = flying ? (input.down('KeyW') ? 1 : 0) : fwdInput;
    this.braking = braking;
    if (braking) this.lastBrake = this.clock;
    // ARC turbo gate: engaging needs a minimum charge (BOOST_MIN_ENERGY of max); once
    // engaged it runs down to 0. After a depletion the key must be released before it
    // can re-engage, so holding TAB on an empty reactor no longer stutters on/off.
    const boostKey = input.down('ShiftLeft') || input.down('Tab');
    if (!boostKey) this._boostLockout = false;
    const boostEnergyOk = this.wasBoosting ? this.energy > 0 : (!this._boostLockout && this.energy >= this.def.stats.maxEnergy * BOOST_MIN_ENERGY);
    this.boosting = boostKey && boostEnergyOk && thrustFwd > 0 && !braking && flying && !(this.collisionState.active && this.collisionState.t < 0.6);
    this._updateRoll(dt, strafeInput);
    if (this.boosting && !this.wasBoosting) {
      // break the sound barrier: vapor cone + shockwave + boom
      this.fx.vaporCone?.(this.position.clone().add(new THREE.Vector3(0, 1.1, 0)), camDir.clone());
      this.fx.ring(this.position.clone().add(new THREE.Vector3(0, 1.1, 0)), new THREE.Color(0.85, 0.92, 1), 26, 0.55);
      audio.boostStart?.();
      this.shake = Math.min(1, this.shake + 0.5);
    }
    this.wasBoosting = this.boosting;

    let floorY = NaN;   // support height under the suit, when flight already looked it up
    if (this.grounded) {
      // ---- walking ----
      // three paces: C = slow walk, default = walk, Shift = run. The armour is
      // heavy: speed builds up and bleeds off over a few tenths of a second.
      // giants cover ground in proportion to their legs (gait.js cadence falls with 1/sqrt(scale))
      const gk = this.def.stats.scale > 1.6 ? Math.sqrt(this.def.stats.scale) : 1;
      const pace = gk * (input.down('ShiftLeft') || input.down('ShiftRight') ? GROUND_SPEED.run
        : input.down('KeyC') ? GROUND_SPEED.slow : GROUND_SPEED.walk);
      _desired.addScaledVector(flatFwd, fwdInput).addScaledVector(right, strafeInput);
      if (_desired.lengthSq() > 0) {
        // a pure side-step and walking backward are slower than walking forward
        const sideOnly = fwdInput === 0 ? 1 : 0;
        // (side steps also have a ceiling: past it the legs would have to split)
        _desired.normalize().multiplyScalar(Math.min(pace * (fwdInput < 0 ? 0.6 : 1) * (1 - 0.45 * sideOnly), sideOnly ? GROUND_SPEED.strafeMax * gk : Infinity));
        _desired.multiplyScalar(this.combat.moveScale);   // rooted while a strike/kick is committed
      }
      const hv = Math.hypot(this.velocity.x, this.velocity.z);
      const kAcc = _desired.length() > hv + 0.05 ? 2.6 : 4.5;
      this.velocity.x += (_desired.x - this.velocity.x) * damp(kAcc, dt);
      this.velocity.z += (_desired.z - this.velocity.z) * damp(kAcc, dt);
      this.velocity.y = 0;
    } else if (this.jumping) {
      // ---- unpowered hop / fall: gravity, a little air control ----
      _desired.addScaledVector(flatFwd, fwdInput).addScaledVector(right, strafeInput);
      const hv = Math.hypot(this.velocity.x, this.velocity.z);
      // steering never bleeds momentum: after a cancelled flight the suit keeps its speed (input only bends it)
      if (_desired.lengthSq() > 0) _desired.normalize().multiplyScalar(Math.max(GROUND_SPEED.run, hv));
      if (_desired.lengthSq() > 0 || hv < GROUND_SPEED.run * 1.2) {
        this.velocity.x += (_desired.x - this.velocity.x) * damp(1.2, dt);
        this.velocity.z += (_desired.z - this.velocity.z) * damp(1.2, dt);
      }
      this.velocity.y -= GRAVITY * dt;
    } else {
      // ---- flying ----
      const FP = this.flight;
      const targetSpeed = this.boosting ? FP.turbo : FP.cruise;
      // control after a collision: steering is partly lost for ~1 s
      const ctl = this.collisionState.active ? this.collisionState.control : 1;
      // TAB: A/D are the barrel roll, not strafe (trajectory and speed are preserved)
      const steerStrafe = this.rollState.active ? 0 : strafeInput;   // the roll fires on the key EDGE; held (and after the roll) A/D steer even in turbo
      if (!braking) {
        _desired.addScaledVector(camDir, thrustFwd * ctl)
          .addScaledVector(right, steerStrafe * ctl)
          .add(_v1.set(0, upInput * ctl, 0));
        if (_desired.lengthSq() > 0) {
          const pureClimb = upInput > 0 && thrustFwd === 0 && steerStrafe === 0;
          _desired.normalize().multiplyScalar((pureClimb ? FP.climb : targetSpeed) * this.combat.moveScale * (0.4 + 0.6 * ctl));
        }
      }

      const steer = _v1.copy(_desired).sub(this.velocity);
      const maxStep = FP.accel * (this.boosting ? 1.6 * FLY_BOOST : FLY_STD) * dt;
      if (!braking) {
        if (steer.length() > maxStep) steer.setLength(maxStep);
        if (this.boosting && FP.control < 1 && this.velocity.lengthSq() > 4) {
          // directional control: the part of the steering that turns the velocity vector
          const vd = _v2.copy(this.velocity).normalize();
          const par = steer.dot(vd);
          _v3.copy(steer).addScaledVector(vd, -par);                      // the turning part (perpendicular to the velocity), computed BEFORE steer is overwritten
          steer.copy(vd).multiplyScalar(par).addScaledVector(_v3, Math.max(0.85, FP.control));
        }
        this.velocity.add(steer);
        // natural soft landing, no S needed: holding the descend key, or hanging
        // slowly within ~1.5 m of a surface with no thrust input, rides the same
        // capped descent as S + C and touches down gently
        if (!this.boosting && !this.combat.locked && this.takeoffTimer <= 0 && upInput <= 0) {
          floorY = this.supportHeight(this.position.x, this.position.z);
          const agl = this.position.y - floorY;
          const idle = thrustFwd === 0 && strafeInput === 0 && this.speed < 4 && agl < 1.5;
          if (upInput < 0 || idle) {
            const limit = -Math.min(14, 1.4 + Math.max(0, agl) * 0.6);
            if (upInput < 0) this.velocity.y = Math.max(this.velocity.y, limit);
            else this.velocity.y += (limit - this.velocity.y) * damp(6, dt);
            if (idle) this.velocity.multiplyScalar(Math.pow(0.3, dt));
            this.lastBrake = this.clock;
          }
        }
      } else {
        // S: shed the current velocity (all axes) along its own direction, so
        // it never reverses; the harder the faster, and harder near the ground
        floorY = this.supportHeight(this.position.x, this.position.z);
        const agl = this.position.y - floorY;
        const near = THREE.MathUtils.clamp(1 - agl / 30, 0, 1);
        const sp = this.velocity.length();
        const vyKeep = this.velocity.y;
        if (sp > 1e-4) {
          const dec = Math.min(BRAKE_MAX, (BRAKE_MIN + BRAKE_K * sp) * this.flight.brake * (1 + 1.5 * near * (this.velocity.y < 0 ? 1 : 0))) * dt;
          this.velocity.multiplyScalar(Math.max(0, sp - dec) / sp);
          if (sp - dec < 0.05) this.velocity.set(0, 0, 0);
        }
        // approaching a surface: the descent is capped so touchdown is gentle;
        // S + the descend key = controlled descent along that cap (S alone just stops)
        const limit = -Math.min(14, 1.4 + Math.max(0, agl) * 0.6);
        if (upInput < 0) this.velocity.y = vyKeep + (limit - vyKeep) * damp(4 + 8 * near, dt);
        else if (this.velocity.y < limit) this.velocity.y += (limit - this.velocity.y) * damp(5 + 8 * near, dt);
      }

      if (this.fallRecover > 0) {
        this.fallRecover = Math.max(0, this.fallRecover - dt);
        if (this.velocity.y < 3) this.velocity.y += Math.min((3 - this.velocity.y) * 3.2, 60) * dt;
      }
      if (this.takeoffTimer > 0.12 && !braking && upInput >= 0 && this.velocity.y < 18) this.velocity.y = Math.min(18, this.velocity.y + 62 * dt);   // progressive lift-off

      // hover: gentle gravity tug only when no thrust input at all
      if (braking) {
        // held stable: no sag while the brake is down
      } else if (_desired.lengthSq() === 0 && this.combat.locked) {
        // a power holds the suit in a stable hover
        this.velocity.multiplyScalar(Math.pow(0.08, dt));
      } else if (_desired.lengthSq() === 0) {
        this.velocity.y -= GRAVITY * 0.12 * dt;
        this.velocity.multiplyScalar(Math.pow(0.6, dt));
      }

      if (this.boosting) {
        this.energy -= 14 * dt;
        if (this.energy <= 0) { this.energy = 0; this.boosting = false; this._boostLockout = true; }
      }
    }

    if (!this.grounded) {
      // landing: descend onto a surface
      const floor = floorY === floorY ? floorY : this.supportHeight(this.position.x, this.position.z);
      this.agl = this.position.y - floor;
      // predictive: a fast fall (>1 m per frame) must not tunnel through the floor and skip the landing
      if (this.position.y + Math.min(0, this.velocity.y) * dt <= floor + 0.05 && this.velocity.y <= 0) {
        const impact = -this.velocity.y;
        if (this.world.isWater(this.position.x, this.position.z) && floor <= this.world.groundHeight(this.position.x, this.position.z) + 0.01) {
          // Iron Man doesn't swim: skim the surface and bounce back to a hover
          this.position.y = floor + 0.05;
          this.velocity.y = Math.max(4, impact * 0.3);
          this.jumping = false;
          this.fx.splash?.(this.position.clone(), 1 + impact / 20);
          audio.splash?.(impact);
        } else {
          this.position.y = floor;
          if (!this.jumping && impact > 22) this.impact('terrain', UP, impact, { damage: false });   // belly-flop: state for the animation, damage below
          if (impact > 35) {
            this.takeDamage((impact - 35) * 0.8);
            this.fx.explosion(this.position.clone(), 0.6);
            audio.explosion(false);
          }
          this.velocity.y = 0;
          this.grounded = true;
          const hop = this.jumping;
          this.jumping = false;
          // hard landings get the three-point superhero pose
          this.landHard = hop ? impact > 24 : impact > 14 || this.speed > 30;
          const bigL = this.def.stats.scale > 1.6;
          this.landTimer = this.landHard ? (bigL ? 1.5 : 1.0) : 0.35;
          this.lastImpact = +impact.toFixed(2);
          // braked with S on the way down: a controlled touchdown (knees give, torso folds a little)
          // three landing grades: light (knees dip), moderate (deeper, arms out), hard (superhero)
          const sbrake = this.clock - (this.lastBrake ?? -9) < 1.5;
          this.softPeak = this.landHard ? 0 : impact < 5 ? 0.2 : Math.min(0.5, 0.3 + (impact - 5) * 0.022);
          this.softDur = impact < 5 ? 0.4 : 0.6;
          if (sbrake && !this.landHard) { this.softPeak = Math.max(this.softPeak, 0.34); this.softDur = 0.7; }
          this.softLand = this.landHard ? 0 : this.softDur;
          this.gait.compress.kick(-Math.min(9, 1.2 + impact * 0.55));   // legs absorb it (moving landings use the walk IK)
          if (!this.landHard && impact > 5) { this.fx.dust?.(this.position.clone(), 0.5 + impact * 0.04); this.shake = Math.min(1, this.shake + impact * 0.02); }
          this.shake = Math.min(1, this.shake + Math.min(0.8, impact / 40));
          this.fx.ring(this.position.clone().add(new THREE.Vector3(0, 0.3, 0)), new THREE.Color(0.7, 0.9, 1), bigL ? 14 : 6, bigL ? 0.6 : 0.4);
          this.fx.dust?.(this.position.clone(), (this.landHard ? 2.5 : 1) * (bigL ? 2 : 1));
          if (bigL) this.shake = Math.min(1, this.shake + 0.35);
          audio.land?.(impact);
        }
      }
    }

    if (!this.boosting) this.energy = Math.min(stats.maxEnergy, this.energy + stats.energyRegen * dt);
    if (this.timeSinceDamage > 6) this.health = Math.min(stats.maxHealth, this.health + 2.5 * dt);

    // approach dash / power motion overrides the velocity before integration
    this.combat.physics(dt);
    this.motionHook?.(dt);

    // ---- integrate ----
    this.group.position.addScaledVector(this.velocity, dt);
    // TAB + A/D: the barrel roll also dashes sideways (quick evasive sidestep);
    // applied as displacement so the flight velocity/heading stay untouched,
    // and before the building collision pass so walls still stop it
    if (this._rollDash) { this.group.position.add(this._rollDash); this._rollDash = null; }
    this.position.x = THREE.MathUtils.clamp(this.position.x, -WORLD_BOUND, WORLD_BOUND);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -WORLD_BOUND, WORLD_BOUND);
    if (this.position.y > CEILING) { this.position.y = CEILING; this.velocity.y = Math.min(0, this.velocity.y); }
    const ground = this.world.groundHeight(this.position.x, this.position.z);
    if (this.position.y < ground) {
      this.position.y = ground;
      if (this.world.isWater(this.position.x, this.position.z)) { this.velocity.y = 4; this.grounded = false; this.jumping = false; }
      else { this.velocity.y = 0; this.grounded = true; }
    }

    this._resolveBuildingCollisions();
    this._collideVehicles();

    // walked off an edge?
    if (this.grounded) {
      const floor = this.supportHeight(this.position.x, this.position.z);
      if (this.position.y > floor + 0.5) { this.grounded = false; this.jumping = true; }   // falls, no thrust
      else this.position.y = floor;
    }

    // ---- throttle: drives flames, audio, flaps ----
    const targetThrottle = this.grounded || this.jumping ? 0 :
      this.boosting ? 0.45 + 0.55 * Math.min(1, this.speedNorm * 1.35) : Math.max(this.flightPose.out.thrust, Math.min(1, this.speed / this.flight.cruise) * 0.55 + 0.2 + Math.abs(upInput) * 0.15);
    this.throttle += (targetThrottle - this.throttle) * damp(this.grounded ? 10 : 5, dt);

    this.landTimer = Math.max(0, this.landTimer - dt);
    this.softLand = Math.max(0, this.softLand - dt);
    this.takeoffTimer = Math.max(0, this.takeoffTimer - dt);
    this.podTimer = Math.max(0, this.podTimer - dt);
    this.fireTimer.left = Math.max(0, this.fireTimer.left - dt);
    this.fireTimer.right = Math.max(0, this.fireTimer.right - dt);
    this.shake = Math.max(0, this.shake - dt * 1.8);

    this._updateCollisionState(dt);
    this._updateFall(dt);
    this.combat.input(input);   // R guard (sets this.blocking; cancels the combo)
    this._animate(dt, fwdInput, strafeInput);
    this._combatPoses(dt);
    this.layers.finish(dt);     // priority/blend layers on top of locomotion + clips (before articulate)
    this._dashFx();
    articulate(this.suit);
    if (this.grounded) this.gait.plates(dt);
    this._updateHelmet(dt);
    this._updateCamera(dt);
    audio.setThruster(this.throttle, { speed: this.speed, boost: this.boosting, grounded: this.grounded, altitude: this.position.y });
    this._updateFlames(dt, this.throttle);
    this._damageFx(dt);
  }

  _jump() {
    this.grounded = false;
    this.jumping = true;
    this.velocity.y = JUMP_SPEED;
    this.fx.dust?.(this.position.clone(), 0.6);
    audio.footstep?.();
  }

  // thrusters off, velocity kept: the unpowered branch (gravity) and the free-fall layer take over
  _cancelFlight() {
    this.jumping = true;
    this.boosting = false;
    this.throttle = 0;
    this.lastSpaceTap = -1;
    this.fallRecover = 0;
    this.fx.burst?.(this.position.clone(), 10, { speed: 6, color: new THREE.Color(0.65, 0.85, 1), size: 2, lifetime: 0.3 });
  }

  _takeOff() {
    this.combat.cancel();   // lift-off breaks the melee chain
    this.grounded = false;
    this.jumping = false;
    if (this.fallState.u > 0.25 || this.velocity.y < -8) this.fallRecover = 0.9;   // thrusters light in a fall: decelerate, no snap
    else this.velocity.y = Math.max(this.velocity.y, 7);   // the boots then push it up to ~18 (see flight block)
    this.takeoffTimer = 0.5;
    this.fx.burst(this.position.clone(), 24, { speed: 14, color: new THREE.Color(0.65, 0.85, 1), size: 3, lifetime: 0.5 });
    this.fx.dust?.(this.position.clone(), this.def.stats.scale > 1.6 ? 3 : 1.4);
    if (this.def.stats.scale > 1.6) { this.shake = Math.min(1, this.shake + 0.4); this.fx.ring?.(this.position.clone().add(new THREE.Vector3(0, 0.3, 0)), new THREE.Color(this.def.glow), 12, 0.6); }
    audio.takeoff?.();
  }

  toggleHelmet() {
    if (!this.suit || this.dead) return false;
    if (this.helmetTarget === 0 && !this.grounded && !this.jumping) return false;   // sealed in flight
    this.helmetTarget = this.helmetTarget ? 0 : 1;
    const p = this.suit.head.getWorldPosition(new THREE.Vector3());
    if (this.helmetTarget) audio.armMotor?.(p, 0.6); else audio.helmetSeal?.(p);
    return true;
  }

  _updateHelmet(dt) {
    if ((!this.grounded && !this.jumping) || this.boosting || this.dead) this.helmetTarget = 0;
    if (this.helmetOpen === this.helmetTarget) return;
    const step = dt / 0.85;   // full cycle ~0.85 s
    this.helmetOpen = this.helmetTarget > this.helmetOpen
      ? Math.min(this.helmetTarget, this.helmetOpen + step)
      : Math.max(this.helmetTarget, this.helmetOpen - step * 1.3);
    setHelmet(this.suit, this.helmetOpen);
  }

  // ---- free fall: unpowered drop from height (not a flight collision) ----
  // fallState.u (0..1) is how far the body has gone into the head-down dive (armor/layers.js)
  _updateFall(dt) {
    const F = this.fallState;
    const falling = this.jumping && !this.grounded;
    const flying = !this.grounded && !this.jumping;
    F.vy = this.velocity.y;
    if (falling) {
      if (!F.airborne) { F.airborne = true; F.top = this.position.y; F.t = 0; F.seed = Math.random() * 6.28; }
      F.top = Math.max(F.top, this.position.y);
      F.drop = F.top - this.position.y;
      F.t += dt;
      if (!F.active && this.velocity.y < -11 && F.drop > 5) { F.active = true; F.count++; }
      const agl = this.agl ?? 99;
      const tti = agl / Math.max(1, -this.velocity.y);     // time to the ground: the suit rights itself for the landing
      const tgt = F.active ? THREE.MathUtils.clamp((-this.velocity.y - 10) / 14, 0, 1) * (tti < 0.4 ? THREE.MathUtils.smoothstep(tti, 0.05, 0.4) : 1) : 0;
      F.u += (tgt - F.u) * damp(tgt > F.u ? 3.2 : 8, dt);
    } else {
      if (flying && F.u > 0.12 && F.airborne) F.recover = 0.7;   // thrusters lit mid-fall
      F.airborne = false; F.active = false; F.drop = 0;
      F.u += (0 - F.u) * damp(this.grounded ? 22 : 6, dt);
      if (F.u < 0.01) F.u = 0;
    }
    F.recover = Math.max(0, F.recover - dt);
  }

  // collider -> impact class (damage / response differ per class)
  _classify(c) {
    const w = c.max.x - c.min.x, d = c.max.z - c.min.z, h = c.max.y - c.min.y;
    if (c.tag === 'deck' || c.tag === 'pillar') return 'bridge';
    if (c.tag === 'prop' || Math.max(w, d, h) < 5) return 'object';
    if (c.tag === 'ground') return 'terrain';
    return h >= 45 || Math.min(w, d) >= 30 ? 'strong' : 'light';
  }

  // Flight collision response. kind: light (facade) | strong (tower) | bridge |
  // terrain | vehicle | object. normal: unit vector pointing out of the obstacle
  // into the suit. into: speed (m/s) driving into it. Damage is a fraction of
  // max health (small to moderate), speed is bled, altitude is lost, steering
  // returns over ~1 s. State goes to this.collisionState for the animation layer.
  // Also the entry point for vehicles / small objects (callers outside the colliders).
  impact(kind, normal, into, { damage = true } = {}) {
    const CS = this.collisionState;
    if (this.dead || into < 12 || CS.cd > 0) return false;
    const T = IMPACT[kind] || IMPACT.light;
    const hp = this.def.stats.maxHealth;
    const dmg = damage ? hp * Math.min(T.fMax, Math.max(0, (into - 12) / 100 * T.fK)) : 0;
    const speed = this.velocity.length();
    this.velocity.multiplyScalar(T.keep);
    if (kind !== 'terrain') this.velocity.y -= T.sink;
    const cos = into / Math.max(1, speed);
    const yaw = (this._poseY ?? this.suit.root.rotation.y);
    const rightX = Math.cos(yaw), rightZ = -Math.sin(yaw);
    CS.active = true; CS.kind = kind;
    CS.direction = cos > 0.7 ? 'frontal' : 'lateral';
    CS.side = CS.direction === 'frontal' ? null : (-(normal.x * rightX + normal.z * rightZ) > 0 ? 'right' : 'left');
    CS.normal.copy(normal); CS.speed = +into.toFixed(1); CS.t = 0; CS.dur = T.dur; CS.ctl0 = T.ctl; CS.control = T.ctl;
    CS.damage = +dmg.toFixed(1); CS.cd = 0.5; CS.count++;
    const at = _v1.copy(this.position).add(_v2.set(0, 1 * this.def.stats.scale, 0)).addScaledVector(normal, -0.6);
    this.fx.sparks(at.clone(), new THREE.Color(1, 0.7, 0.3));
    this.fx.debris?.(at.clone(), kind === 'strong' ? 1.5 : kind === 'object' ? 0.4 : 1);
    this.fx.ring?.(at.clone(), new THREE.Color(1, 0.85, 0.6), 2 + into * 0.04, 0.3, normal.clone());
    this.shake = Math.min(1, this.shake + 0.35 + into / 150);
    if (dmg >= 0.5) this.takeDamage(dmg);
    else audio.hit();
    return true;
  }

  _updateCollisionState(dt) {
    const CS = this.collisionState;
    CS.cd = Math.max(0, (CS.cd || 0) - dt);
    if (!CS.active) return;
    CS.t += dt;
    const k = Math.min(1, CS.t / CS.dur);
    CS.control = CS.ctl0 + (1 - CS.ctl0) * (k * k * (3 - 2 * k));
    if (CS.t >= CS.dur) { CS.active = false; CS.control = 1; }
  }

  // ---- barrel roll: TAB + A / D (flight only), relative to the character ----
  _updateRoll(dt, strafe) {
    const R = this.rollState;
    R.cd = Math.max(0, R.cd - dt);
    const edge = strafe !== 0 && strafe !== this._strafePrev;
    this._strafePrev = strafe;
    R.weight = this.flight.weight;
    if (R.active) {
      R.t += dt;
      const u = R.u = Math.min(1, R.t / R.dur);
      const ra = rollAngle(u);
      R.phase = ra.phase;
      const a = ra.a;
      R.angle = a;
      // side dash: ease-out over the first 55% of the roll (fast burst, then it settles)
      if (R.dashDir) {
        const k = Math.min(1, R.t / (R.dur * 0.55));
        const d = R.dashDist * (1 - Math.pow(1 - k, 3));
        this._rollDash = (this._rollDash || new THREE.Vector3()).copy(R.dashDir).multiplyScalar(d - R.dashDone);
        R.dashDone = d;
      }
      if (R.t >= R.dur) {
        R.active = false; R.phase = 'idle'; R.angle = 0; R.u = 0;
        R.cd = 0.45 + 0.35 * R.weight;
      }
      return;
    }
    if (!edge || !this.boosting || R.cd > 0 || this.dead || this.combat.locked || this.energy < 8) return;
    const w = R.weight;
    R.active = true; R.phase = 'start'; R.t = 0; R.u = 0; R.angle = 0;
    R.dir = strafe > 0 ? 1 : -1; R.side = R.dir > 0 ? 'right' : 'left';
    R.dur = THREE.MathUtils.clamp(0.5 + 0.18 * (w - 0.7), 0.5, 0.95);   // light armor snaps around, the Hulkbuster lumbers
    R.base = this.suit.root.rotation.z;
    // dash direction: horizontal right of the flight path (camera right as fallback)
    const fwd = _v1.copy(this.velocity); fwd.y = 0;
    if (fwd.lengthSq() < 1) { this.camera.getWorldDirection(fwd); fwd.y = 0; }
    fwd.normalize();
    R.dashDir = new THREE.Vector3(-fwd.z, 0, fwd.x).multiplyScalar(R.dir);   // fwd x up = right
    R.dashDist = THREE.MathUtils.clamp(11 - 5 * (w - 0.7), 6, 12);   // light suits dart farther, the Hulkbuster shoves over less
    R.dashDone = 0;
    R.count++;
    this.energy -= 4 + 3 * w;
    audio.servo?.(0.7);
    this.fx.ring(this.position.clone().add(_v1.set(0, 1.1 * this.def.stats.scale, 0)), new THREE.Color(this.def.glow), 2.5 * this.def.stats.scale, 0.3);
  }

  _resolveBuildingCollisions() {
    const p = this.position;
    const radius = suitRadius(this.def);
    const height = suitHeight(this.def);
    const flying = !this.grounded && !this.jumping;
    for (const c of this.world.solid.near(p.x - radius, p.z - radius, p.x + radius, p.z + radius, _near)) {
      if (
        p.x + radius < c.min.x || p.x - radius > c.max.x ||
        p.z + radius < c.min.z || p.z - radius > c.max.z ||
        p.y > c.max.y || p.y + height < c.min.y
      ) continue;

      // standing on top is handled by supportHeight; only resolve side hits
      if (p.y >= c.max.y - 1.5 && this.velocity.y <= 0) continue;
      // destroyed geometry is not solid: a facade carved open by the Leviathan can be flown through
      if (this.isCarved && this.isCarved(_v1.set(p.x, p.y + height * 0.5, p.z), c)) continue;
      // decks overhead: bonk the head instead of being shoved sideways
      if (c.tag === 'deck' && p.y + height > c.min.y && p.y < c.min.y) {
        const up = this.velocity.y;
        p.y = c.min.y - height;
        this.velocity.y = Math.min(0, this.velocity.y);
        if (flying && up > 14) this.impact('bridge', _n.set(0, -1, 0), up);
        continue;
      }

      const pushLeft = (p.x + radius) - c.min.x;
      const pushRight = c.max.x - (p.x - radius);
      const pushBack = (p.z + radius) - c.min.z;
      const pushFront = c.max.z - (p.z - radius);
      const minPush = Math.min(pushLeft, pushRight, pushBack, pushFront);

      const impactSpeed = Math.hypot(this.velocity.x, this.velocity.z);
      let nx = 0, nz = 0, into = 0;
      if (minPush === pushLeft) { p.x = c.min.x - radius; nx = -1; into = Math.max(0, this.velocity.x); this.velocity.x = Math.min(0, this.velocity.x) * -0.2; }
      else if (minPush === pushRight) { p.x = c.max.x + radius; nx = 1; into = Math.max(0, -this.velocity.x); this.velocity.x = Math.max(0, this.velocity.x) * -0.2; }
      else if (minPush === pushBack) { p.z = c.min.z - radius; nz = -1; into = Math.max(0, this.velocity.z); this.velocity.z = Math.min(0, this.velocity.z) * -0.2; }
      else { p.z = c.max.z + radius; nz = 1; into = Math.max(0, -this.velocity.z); this.velocity.z = Math.max(0, this.velocity.z) * -0.2; }

      if (flying) {
        this.impact(this._classify(c), _n.set(nx, 0, nz), into);
      } else if (impactSpeed > 45) {
        this.takeDamage((impactSpeed - 45) * 0.5);
        this.fx.sparks(p.clone().add(new THREE.Vector3(0, 1, 0)), new THREE.Color(1, 0.7, 0.3));
        this.fx.debris?.(p.clone().add(new THREE.Vector3(0, 1, 0)), 1);
        audio.hit();
      }
    }
  }

  // -------------------------------------------------------------------------
  // Pose system: every frame each joint gets a target rotation from the
  // current state, then slerps toward it. Fire/unibeam/landing layer on top.
  // -------------------------------------------------------------------------
  _joint(obj, x, y, z, k, dt) {
    _q.setFromEuler(_e.set(x, y, z));
    obj.quaternion.slerp(_q, damp(k, dt));
  }

  _animate(dt, fwdInput, strafeInput) {
    const S = this.suit;
    this.layers.begin();      // joints back to the pre-layer pose of last frame
    const root = S.root;
    const stats = this.def.stats;
    const speedFrac = Math.min(1, this.speed / this.flight.cruise);
    this.flameTime += dt;
    const t = this.flameTime;

    // body yaw follows camera
    // on foot, a diagonal is just a walk: the body turns toward where it is
    // going (walking backward: away from it). Only a pure strafe side-steps.
    const fi = this.inputs?.fwd ?? 0, si = this.inputs?.strafe ?? 0;
    const turnOK = this.grounded && fi !== 0 && si !== 0 && !this.blocking && this.fireTimer.left <= 0 && this.fireTimer.right <= 0;
    const offT = turnOK ? (fi > 0 ? -Math.atan2(si, fi) : Math.atan2(si, -fi)) : 0;
    this.moveYawOff = (this.moveYawOff || 0) + (offT - (this.moveYawOff || 0)) * damp(7, dt);
    // flight: the legs/pelvis follow the flight path while the torso, arms and
    // head may aim elsewhere (firing, or torsoAim) - the twist is the difference
    const flyPose = !this.grounded && !this.jumping;
    let bodyYaw = this.faceYaw ?? this.yaw + this.moveYawOff;
    const hsp = Math.hypot(this.velocity.x, this.velocity.z);
    const aimOn = flyPose && this.faceYaw === null && hsp > 8 && !this.unibeam && (this.torsoAim || this.fireTimer.left > 0 || this.fireTimer.right > 0);
    let twistT = 0;
    if (aimOn) {
      const head = Math.atan2(-this.velocity.x, -this.velocity.z);
      const off = Math.atan2(Math.sin(this.yaw - head), Math.cos(this.yaw - head));
      const lim = 1.25;
      bodyYaw = Math.abs(off) > lim ? this.yaw - Math.sign(off) * lim : head;
      twistT = Math.atan2(Math.sin(this.yaw - bodyYaw), Math.cos(this.yaw - bodyYaw));
    }
    this.twist = (this.twist || 0) + (twistT - (this.twist || 0)) * damp(aimOn ? 9 : 5, dt);
    if (this._poseY === undefined || this._poseRoot !== root) { this._poseRoot = root; this._poseX = root.rotation.x; this._poseY = root.rotation.y; this._poseZ = root.rotation.z; }
    let dy = bodyYaw - this._poseY;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this._poseY += this.yawSnap ? dy : dy * Math.min(1, dt * (this.faceYaw !== null ? 14 : 8));

    let pitchT = 0, rollT = 0, fpo = null;
    if (flyPose) {
      fpo = this.flightPose.update(dt, {
        vel: this.velocity, rootYaw: this._poseY, camYaw: this.yaw, camPitch: this.pitch, t,
        vStd: this.flight.cruise, vBoost: this.flight.turbo, boosting: this.boosting,
        brake: this.braking, agl: this.agl ?? 99, torsoYaw: this.twist, up: this.inputs?.up ?? 0,
      });
      pitchT = fpo.pitch; rollT = fpo.roll;
      if (this.unibeam) pitchT = Math.max(pitchT, -0.2);
    } else this.flightPose.reset(this.velocity);
    // the body follows the posture with inertia: pitch settles slower than roll
    this._poseX = THREE.MathUtils.lerp(this._poseX, pitchT, damp(this.grounded ? 8 : this.boosting ? 4 : 4.5, dt));
    this._poseZ = THREE.MathUtils.lerp(this._poseZ, rollT, damp(this.grounded ? 8 : 4, dt));
    this.layers.update(dt);
    const ro = this.layers.rootOff;   // layer body offsets (collision tumble, free fall, unibeam lean)
    root.rotation.set(this._poseX + ro.x, this._poseY + ro.y, this._poseZ + ro.z);
    // barrel roll: about the body's LONGITUDINAL axis (local +Y = head, which points down the flight path
    // in turbo); +angle about the heading (-z) drops the right side, so D (dir +1) = +angle
    if (this.rollState.active) root.quaternion.multiply(_q.setFromAxisAngle(_v1.set(0, 1, 0), this.rollState.dir * this.rollState.angle));

    // rotate about the chest: offset the root so the centre of mass stays put
    root.updateMatrix();
    _q2.copy(root.quaternion);
    const s = this.def.stats.scale;
    const c = _v2.copy(COM).multiplyScalar(s);
    const rc = _v3.copy(c).applyQuaternion(_q2);
    const bob = !this.grounded && !this.jumping && speedFrac < 0.12 ? Math.sin(t * 2.2) * 0.08 : 0;
    root.position.set(c.x - rc.x, c.y - rc.y + bob, c.z - rc.z);
    // keep the feet on the ground while landed (a hover pose lifts the body)
    if (this.grounded) {
      this.airLift = THREE.MathUtils.lerp(this.airLift || 0, this.airPose ? this.airPose.lift * s : 0, damp(this.airPose ? 10 : 7, dt));
      root.position.set(0, this.airLift, 0);
    }

    const L = S.arms.left, R = S.arms.right, LL = S.legs.left, RL = S.legs.right;
    const K = 10;

    // ---------- legs + torso ----------
    let torsoX = 0, headX = 0;
    let torsoY = 0, torsoZ = 0, headY = 0, headZ = 0;
    const landing = this.grounded && this.landTimer > 0 && this.landHard;
    const G = this.gait;
    if (this.grounded && this.airPose) {
      // boot-thruster hover over the ground: approach dash (skate: lead leg
      // forward, rear leg trailing) or an ability hop (knees tucked)
      G.relax(dt);
      const ap = this.airPose, tk = ap.tuck ?? 0.3;
      const skate = ap.skate ? 1 : 0;
      this._joint(LL.hip, 0.25 + tk * 0.6 + skate * 0.25, 0, 0.07, 14, dt);
      this._joint(RL.hip, -0.1 + tk * 0.5 - skate * 0.35, 0, -0.07, 14, dt);
      this._joint(LL.knee, -0.35 - tk * 0.9, 0, 0, 14, dt);
      this._joint(RL.knee, -0.25 - tk * 0.8 - skate * 0.25, 0, 0, 14, dt);
      this._joint(LL.ankle, 0.2 + skate * 0.15, 0, 0, 14, dt);
      this._joint(RL.ankle, 0.35 + skate * 0.25, 0, 0, 14, dt);
      torsoX = -0.15 * skate;
    } else if (this.grounded && !landing && this.prep && hsp < 2.5) {
      // preparation: knees load, torso folds a touch before the impulse
      const pk = 1 - this.prep.t / this.prep.t0;
      const g = G.land(dt, { group: this.group, root, s, soft: true }, (this.prep.kind === 'fly' ? 0.36 : 0.28) * pk);
      torsoX = g.torso.x; torsoY = g.torso.y; torsoZ = g.torso.z;
      headX = g.head.x; headY = g.head.y; headZ = g.head.z;
    } else if (this.grounded && !landing && this.beamBrace > 0.05) {
      // unibeam on the ground: planted wide stance, knees give (the layer adds the chest arch)
      const g = G.land(dt, { group: this.group, root, s, soft: true, stance: true }, 0.34 * this.beamBrace);
      torsoX = g.torso.x; torsoY = g.torso.y; torsoZ = g.torso.z;
      headX = g.head.x; headY = g.head.y; headZ = g.head.z;
    } else if (this.grounded && !landing && this.softLand > 0 && hsp < 2.5) {
      // touchdown graded by impact (and S-braking): knees give, torso folds, then the walk resumes
      const kk = this.softPeak * Math.pow(Math.sin(Math.PI * THREE.MathUtils.clamp(1 - this.softLand / this.softDur, 0, 1)), 0.8);
      const g = G.land(dt, { group: this.group, root, s, soft: true }, kk);
      torsoX = g.torso.x; torsoY = g.torso.y; torsoZ = g.torso.z;
      headX = g.head.x; headY = g.head.y; headZ = g.head.z;
    } else if (this.grounded && !landing) {
      // procedural gait: world-locked feet, two-bone leg IK, pelvis/torso/head
      // counter-motion (see armor/gait.js)
      const g = G.update(dt, {
        group: this.group, root, vel: this.velocity, s,
        want: Math.abs(fwdInput) + Math.abs(strafeInput) > 0,
        hop: this.dodgeT > 0,
      });
      torsoX = g.torso.x; torsoY = g.torso.y; torsoZ = g.torso.z;
      headX = g.head.x; headY = g.head.y; headZ = g.head.z;
      if (g.steps) {
        audio.footstep?.();
        if (g.impact > 0.6) {
          const big = s > 1.6;
          this.shake = Math.min(1, this.shake + 0.04 * g.impact * (big ? 2.2 : 1));
          if (big) {   // heavy footfall: dust puff under the planted boot + ground thud ring
            this._stepSide = !this._stepSide;
            const sole = this.suit.legs[this._stepSide ? 'left' : 'right'].sole.getWorldPosition(_v1);
            sole.y = this.position.y + 0.1;
            this.fx.dust?.(sole.clone(), Math.min(1.8, 0.5 * g.impact * s / 2));
            this.fx.ring?.(sole.clone(), new THREE.Color(this.def.glow), 1.2 * s, 0.35, UP);
          }
        }
      }
    } else if (this.jumping) {
      G.relax(dt);
      // hop in three phases by vertical speed: impulse (legs extend, boots fire),
      // apex (knees tuck), descent (legs reach for the ground)
      const up = THREE.MathUtils.clamp(this.velocity.y / JUMP_SPEED, -1, 1);
      const sm = (a, b, x) => { const u = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
      const ext = sm(0.4, 0.8, up), fall = sm(0.1, -0.6, up);
      const L3 = THREE.MathUtils.lerp;
      const hipL = L3(L3(0.32, -0.18, ext), 0.3, fall), hipR = L3(L3(0.18, -0.12, ext), 0.15, fall);
      const knL = L3(L3(-0.45, -0.06, ext), -0.3, fall), knR = L3(L3(-0.32, -0.1, ext), -0.2, fall);
      const ank = L3(L3(0.15, -0.75, ext), 0.25, fall);
      this._joint(LL.hip, hipL, 0, 0.05, 11, dt);
      this._joint(RL.hip, hipR, 0, -0.05, 11, dt);
      this._joint(LL.knee, knL, 0, 0, 11, dt);
      this._joint(RL.knee, knR, 0, 0, 11, dt);
      this._joint(LL.ankle, ank, 0, 0, 10, dt);
      this._joint(RL.ankle, ank, 0, 0, 10, dt);
      torsoX = -0.05 - 0.07 * (1 - ext) * (1 - fall);
    } else if (fpo) {
      G.relax(dt);
      // flight: hover / aerodynamic / climb / brake / landing blend (armor/flight.js);
      // hips and knees follow more slowly than the torso, so the legs trail it
      for (let li = 0; li < 2; li++) {
        const lg = fpo.legs[li], J = li === 0 ? LL : RL;
        this._joint(J.hip, lg.hip[0], lg.hip[1], lg.hip[2], 5, dt);
        this._joint(J.knee, lg.knee, 0, 0, 5.5, dt);
        this._joint(J.ankle, lg.ankle, 0, 0, 6, dt);
      }
      if (this.takeoffTimer > 0) this._joint(LL.hip, Math.sin((0.5 - this.takeoffTimer) * 6.3) * 0.3, 0, 0.04, 6, dt);
      torsoX = fpo.torso[0]; torsoY = fpo.torso[1]; torsoZ = fpo.torso[2];
      headX = fpo.head[0]; headY = fpo.head[1]; headZ = fpo.head[2];
    }

    // ---------- superhero landing ----------
    // same IK as the gait: right foot ahead, left knee down, torso folded
    // forward over the thigh (rig signs: knee flex and torso lean are -X)
    if (landing) {
      const k = Math.min(1, this.landTimer / 0.35);
      const g = G.land(dt, { group: this.group, root, s }, k);
      torsoX = g.torso.x; torsoY = g.torso.y; torsoZ = g.torso.z;
      headX = g.head.x; headY = g.head.y; headZ = g.head.z;
    }
    if (this.grounded && !landing && hsp >= 2.5) {   // moving landing / launch: lean into the absorb or the push
      if (this.softLand > 0) torsoX -= this.softPeak * 0.45 * (this.softLand / this.softDur);
      if (this.prep) torsoX -= 0.14 * (1 - this.prep.t / this.prep.t0);
    }
    // boot thrusters fire on the impulse of a hop
    this.hopFx += ((this.jumping && this.velocity.y > 0.4 * JUMP_SPEED ? 0.9 : 0) - this.hopFx) * damp(this.jumping ? 14 : 8, dt);
    const walkK = this.grounded && !landing ? 14 : 8;
    this._joint(S.torso, torsoX, torsoY, torsoZ, walkK, dt);
    this._joint(S.head, headX, headY, headZ, walkK - 4, dt);

    // ---------- arms ----------
    const aimLocal = (side) => {
      // aim direction in the shoulder's parent (torso) space
      S.torso.getWorldQuaternion(_q2);
      return this.aimDirection(_v1).applyQuaternion(_q2.invert()).normalize();
    };
    for (const A of [L, R]) {
      const sd = A.side;
      const key = sd < 0 ? 'left' : 'right';
      let sx, sz, ex, wrRoll, wrBend, curl, k = K;
      if (this.grounded) {
        // arm swing from the gait: opposite the legs, per-side lag/amplitude;
        // the slerp below adds the armour's inertia
        const ga = G.out.arms[key];
        sx = ga.sx; sz = ga.sz; ex = ga.ex; wrRoll = ga.wy; wrBend = ga.wz; curl = 0.55; k = 9;
        if (this.landTimer > 0 && this.landHard && sd > 0) { sx = 0.9; sz = sd * 0.2; ex = 0.2; curl = 1.2; }  // fist to the ground
        if (this.landTimer > 0 && this.landHard && sd < 0) { sx = -0.4; sz = sd * 0.9; ex = 0.4; curl = 0.2; }
        if (this.softLand > 0 && !this.landHard && this.softPeak > 0.28) { const e = this.softLand / this.softDur; sx = THREE.MathUtils.lerp(sx, 0.3, e); sz = THREE.MathUtils.lerp(sz, sd * 0.5, e); }   // arms out to steady
        if (this.prep) { const pk = 1 - this.prep.t / this.prep.t0; sx = THREE.MathUtils.lerp(sx, -0.65, pk); sz = THREE.MathUtils.lerp(sz, sd * 0.2, pk); }   // swing back
      } else if (this.jumping) {
        // hop: arms out for balance
        {
          const up = THREE.MathUtils.clamp(this.velocity.y / JUMP_SPEED, -1, 1), e1 = THREE.MathUtils.smoothstep(up, 0.4, 0.8);
          sx = 0.25 + e1 * 0.45; sz = sd * (0.45 - e1 * 0.12); ex = 0.5 - e1 * 0.25; wrRoll = 0; wrBend = 0; curl = 0.4;
        }
      } else {
        // flight: hover / aero / brake / climb / landing arms from armor/flight.js
        const fa = fpo.arms[sd < 0 ? 0 : 1];
        sx = fa.sx; sz = fa.sz; ex = fa.ex; wrRoll = fa.wr; wrBend = fa.wb; curl = fa.curl; k = 6.5;
      }
      // firing stance overrides: arm points down the crosshair, palm open
      const firing = this.fireTimer[key] > 0 || (this.unibeam && false);
      if (firing && !this.dead) {
        const d = aimLocal(sd);
        _q.setFromUnitVectors(DOWN, d);
        A.shoulder.quaternion.slerp(_q, damp(22, dt));
        this._joint(A.elbow, 0.05, 0, 0, 22, dt);
        this._joint(A.wristRoll, 0, 0, 0, 22, dt);
        this._joint(A.wrist, 0, 0, sd * Math.PI / 2, 22, dt);
        this._fingers(A, -0.3, dt, 22);
        continue;
      }
      this._joint(A.shoulder, sx, 0, sz, k, dt);
      this._joint(A.elbow, ex, 0, 0, k, dt);
      this._joint(A.wristRoll, 0, wrRoll, 0, k, dt);
      this._joint(A.wrist, 0, 0, wrBend, k, dt);
      this._fingers(A, curl, dt, k);
    }

    // ---------- flaps, pods, minigun ----------
    const flight = this.grounded || this.jumping ? 0 : 1;
    for (const f of S.flaps.back) this._joint(f.pivot, f.dir * (0.15 + this.throttle * 0.75) * flight, 0, 0, 6, dt);
    for (const f of S.flaps.calf) this._joint(f.pivot, f.dir * (0.12 + this.throttle * 0.45) * flight, 0, 0, 6, dt);
    for (const p of S.pods) this._joint(p.pivot, 0, 0, this.podTimer > 0 ? -p.side * 1.1 : 0, 9, dt);
    if (S.minigun) S.minigun.rotation.z += dt * ((this.fireTimer.right > 0 || this.fireTimer.left > 0) ? 40 : 0.5 + (this.minigunSpin || 0));
  }

  // ---- melee / evasive actions (Free Roam + story suits) ----
  // F: straight punches (alternating hands; in rhythm they chain into
  // cross and hook). The hit, sparks and sound fire on the clip's contact
  // frame from the real fist position (armor/combat.js).
  punch() { return this.combat.punch(); }
  // The conventional dodge was removed (Q is ability slot 2). Kept as a no-op so
  // old callers (story scripts, dev benches) do not throw.
  dodge() { return false; }

  // approach dash: boot thrusters light, the suit skates a hand's width off
  // the ground (visible acceleration, never a teleport)
  onDash(phase) {
    const s = this.def.stats.scale;
    if (phase === 'start') {
      this.airPose = { lift: 0.06, tuck: 0.05, skate: true };
      this.thrustFx = { boot: 0.75, back: 0.5 };
      const p = this.position.clone().add(_v1.set(0, 0.25 * s, 0));
      this.fx.ring(p, new THREE.Color(this.def.glow), 1.3 * s, 0.22);
      this.fx.dust?.(this.position.clone(), 0.7);
      this.fx.flash?.(p, this.def.glow, 0.12, 0.1);
      audio.dashBurst?.(p);
      this.shake = Math.min(1, this.shake + 0.12);
    } else {
      this.airPose = null;
      this.thrustFx = null;
      this.fx.dust?.(this.position.clone(), 0.5);
      audio.footstep?.();
    }
  }

  // clip fx keys (armor/combat.js): the finisher's thruster-assisted drive
  onCombatFx(name, A) {
    if (name === 'boot' || name === 'boots') {   // boot thrusters flare on a hard kick / the finisher's launch
      const glow = new THREE.Color(this.def.glow);
      for (const side of name === 'boots' ? ['left', 'right'] : [A.side]) {
        const sole = this.suit.legs[side].sole.getWorldPosition(_v1);
        for (let i = 0; i < 9; i++) this.fx.spawn(sole, _v3.set((Math.random() - 0.5) * 3, -2 - Math.random() * 3, (Math.random() - 0.5) * 3).addScaledVector(_v2.set(Math.sin(this.bodyYaw), 0, Math.cos(this.bodyYaw)), 5 + Math.random() * 5), glow, 0.55, 0.18 + Math.random() * 0.1, 0.9);
        this.fx.flash?.(sole, this.def.glow, 0.1, 0.1);
      }
      audio.dashBurst?.(this.position, 0.6);
      return;
    }
    if (name !== 'thrust') return;
    const arm = this.suit.arms[A.side];
    const e = arm.elbow.getWorldPosition(new THREE.Vector3());
    const w = arm.wristRoll.getWorldPosition(_v2);
    const back = e.clone().sub(w).normalize();             // out of the back of the elbow
    for (let i = 0; i < 14; i++) {
      this.fx.spawn(e, _v3.copy(back).multiplyScalar(10 + Math.random() * 10).add(_v1.set((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3)),
        new THREE.Color(this.def.glow), 0.6 + Math.random() * 0.5, 0.18 + Math.random() * 0.12, 0.9);
    }
    this.fx.flash?.(e.clone().addScaledVector(back, 0.6), this.def.glow, 0.12, 0.1);
    audio.dashBurst?.(e, 0.7);
  }

  _dashFx() {
    if (!this.combat.dashing) return;
    const glow = new THREE.Color(this.def.glow);
    for (const side of ['left', 'right']) {
      const p = this.suit.legs[side].sole.getWorldPosition(_v1);
      if (Math.random() < 0.9) this.fx.spawn(p, _v2.set(-this.velocity.x * 0.15 + (Math.random() - 0.5) * 2, 0.6 + Math.random(), -this.velocity.z * 0.15 + (Math.random() - 0.5) * 2), glow, 0.55, 0.22, 0.9);
      if (Math.random() < 0.35) this.fx.smoke?.(p.clone(), _v2.set(-this.velocity.x * 0.1, 0.8, -this.velocity.z * 0.1).clone(), 0.6, 0.18, 0.55);
    }
  }

  // overlays on top of the locomotion pose: punches, dodges, guard, hands
  _combatPoses(dt) {
    const S = this.suit;
    // strikes, kicks, guards, slips, hit reactions: whole-body clips + IK
    const held = this.combat.apply(dt);
    // hand shapes follow what the arm is doing
    for (const A of [S.arms.left, S.arms.right]) {
      const key = A.side < 0 ? 'left' : 'right';
      if (held[key] > 0.5) continue;
      const pose = this.fireTimer[key] > 0 ? 'repulsor' : this.unibeam ? 'fist' : !this.grounded && !this.jumping && this.speed < 30 ? 'repulsor' : this.grounded || this.jumping ? this.gait.out.hand : 'blade';
      handPose(A, pose, damp(14, dt));
    }
  }

  _fingers(A, curl, dt, k) {
    const sd = A.side;
    A.fingers.forEach((chain, f) => {
      const c = curl + (curl > 0.5 ? f * 0.05 : 0);
      chain.forEach((j, n) => this._joint(j, 0, 0, -sd * c * (n === 0 ? 0.85 : 1.15), k, dt));
    });
    const tc = Math.max(-0.2, curl) * 0.6;
    this._joint(A.thumb[1], 0, 0, -sd * tc, k, dt);
    this._joint(A.thumb[2], 0, 0, -sd * tc, k, dt);
  }

  _updateFlames(dt, throttle) {
    const fp = this.firstPerson;
    for (const f of this.flames) {
      let th = throttle;
      if (f.kind === 'palm') {
        // palms stabilise in hover, fire bursts on shots, shut off while aiming
        const side = f.mesh.parent === this.suit.arms.left.palm ? 'left' : 'right';
        th = this.grounded || this.jumping ? 0 : this.fireTimer[side] > 0 ? 0 : Math.max(throttle * (this.speed < 30 ? 0.9 : 0.6), this.flightPose.out.brakeFx * 0.95, this.flightPose.out.landFx * 0.7);   // S braking: palms flare forward
      } else if (f.kind === 'back') {
        th = this.grounded || this.jumping ? 0 : Math.max(0, throttle - 0.35) * 1.4;
      }
      if (f.kind === 'boot') th = Math.max(th, this.hopFx);
      const o = this.thrustFx?.[f.kind];
      if (o != null) th = Math.max(th, o);
      const o2 = this.animFx?.[f.kind];
      if (o2 != null && !this.grounded) th = Math.max(th, o2);
      f.set(this.dead ? 0 : th, f.kind === 'boot' ? 0.085 : f.kind === 'back' ? 0.06 : 0.06, f.kind === 'boot' ? 1.15 : 0.7);
      f.mesh.visible = f.mesh.visible && !fp;
    }
    // no glow light while flying (it sat next to the body and bloomed into a halo); unibeam flash still uses glowBoost
    const airborne = !this.grounded && !this.jumping;
    this.glowLight.intensity = (airborne ? 0 : 1.0 + throttle * 1.0) + (this.glowBoost || 0);
    // contrail particles + light trail
    if (!this.grounded && !this.jumping && (this.boosting || this.speed > 30)) {
      for (const side of ['left', 'right']) {
        const pos = this.suit.legs[side].sole.getWorldPosition(_v1);
        if (Math.random() < 0.35) {
          this.fx.spawn(
            pos.clone(),
            _v2.set((Math.random() - 0.5) * 3, -2, (Math.random() - 0.5) * 3).clone(),
            new THREE.Color(0.2, 0.35, 0.5),
            this.boosting ? 0.4 : 0.25,
            this.boosting ? 0.25 : 0.15,
            0.92
          );
        }
        this.fx.trail?.(side, pos, this.boosting ? 1 : (this.speed - 30) / 70, this.trailColor ?? this.def.glow);
      }
    } else {
      this.fx.trail?.('left', null, 0);
      this.fx.trail?.('right', null, 0);
    }
  }

  // heavily damaged armor smokes and sparks
  _damageFx(dt) {
    const frac = this.health / this.def.stats.maxHealth;
    if (frac > 0.4 || this.dead) return;
    const sev = 1 - frac / 0.4;
    if (Math.random() < dt * (4 + sev * 14)) {
      const p = this.suit.torso.getWorldPosition(_v1).add(new THREE.Vector3((Math.random() - 0.5) * 0.4, Math.random() * 0.4, (Math.random() - 0.5) * 0.4));
      this.fx.smoke?.(p.clone(), this.velocity.clone().multiplyScalar(0.3).add(new THREE.Vector3(0, 1.5, 0)), 0.7 + sev, 0.18);
    }
    if (Math.random() < dt * sev * 3) {
      const p = this.suit.arms[Math.random() < 0.5 ? 'left' : 'right'].elbow.getWorldPosition(_v1);
      this.fx.sparks(p.clone(), new THREE.Color(1, 0.75, 0.35));
      audio.spark?.();
    }
  }

  _updateCamera(dt) {
    const prev = this._prevCam.copy(this.camera.position);
    if (this.firstPerson) {
      const head = this.suit.head.getWorldPosition(_v1);
      this.camera.position.copy(head);
      this.suit.root.visible = false;
      const look = _v2.set(
        -Math.sin(this.yaw) * Math.cos(this.pitch),
        -Math.sin(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch)
      );
      this.camera.lookAt(head.clone().add(look));
    } else {
      this.suit.root.visible = !this.dead;

      const speedFrac = Math.min(1, this.speed / this.flight.turbo);
      const sc = this.def.stats.scale;
      // unibeam: a quick, smooth push in over the right shoulder (eased both
      // ways, the aim direction never changes) and a slow return
      this.beamCam += (this.beamCamT - this.beamCam) * damp(this.beamCamT > this.beamCam ? 5.5 : 2.6, dt);
      const bc = this.beamCam * this.beamCam * (3 - 2 * this.beamCam);
      // giants (Hulkbuster) frame proportionally: the whole follow rig scales with the body instead of the linear (sc-1) offset
      const giant = sc > 1.6;
      const ck = giant ? 1 + (sc - 1) * 0.8 : 1;
      const targetDist = giant
        ? THREE.MathUtils.lerp((3.2 + speedFrac * 1.8) * ck + (this.camExtra || 0) * sc, 2.4 * ck, bc)
        : THREE.MathUtils.lerp(3.2 + speedFrac * 1.8 + (sc - 1) * 3.5 + (this.camExtra || 0), 2.2 + (sc - 1) * 2.2, bc);
      this.camDistance = THREE.MathUtils.lerp(this.camDistance, targetDist, Math.min(1, dt * (bc > 0.01 ? 7 : 3)));

      const eye = this.position.clone().add(new THREE.Vector3(0, suitHeight(this.def) * THREE.MathUtils.lerp(0.78, 0.74, bc), 0));
      const back = new THREE.Vector3(
        Math.sin(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
        Math.cos(this.yaw) * Math.cos(this.pitch)
      );
      // shoulder offset: camera right, a little lower than the usual high follow
      const side = _v2.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(0.95 * sc * bc);
      eye.add(side);
      // heavy blows: the camera is shoved toward the action for a moment
      this.camKick = Math.max(0, this.camKick - dt * 4);
      const kick = this.camKick * this.camKick * 0.35;
      let desired = eye.clone().addScaledVector(back, this.camDistance - kick).add(new THREE.Vector3(0, THREE.MathUtils.lerp(0.9, 0.3, bc) * (giant ? sc * 0.8 : 1), 0));

      // keep the camera out of buildings: march from the eye outward
      const steps = 10;
      for (let i = 1; i <= steps; i++) {
        const tt = i / steps;
        const probe = _v1.copy(eye).lerp(desired, tt);
        if (this.world.pointInSolid(probe)) {
          desired = eye.clone().lerp(desired, Math.max(giant ? 0.2 : 0.08, (i - 1) / steps));
          break;
        }
      }
      const minY = this.world.groundHeight(desired.x, desired.z) + (giant ? 1.2 * sc * 0.6 : 1.2);
      if (desired.y < minY) desired.y = minY;

      // carry the camera along with the suit first, so the smoothing below
      // doesn't leave it tens of metres behind at turbo speed
      this.camera.position.addScaledVector(this.velocity, dt);
      this.camera.position.lerp(desired, Math.min(1, dt * 14));
      const lookTarget = eye.clone().addScaledVector(back, -10);
      this.camera.lookAt(lookTarget);
    }
    // camera shake from impacts, landings and boost
    const sh = this.shake * this.shake * 0.25 + (this.boosting ? 0.015 : 0);
    if (sh > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * sh;
      this.camera.position.y += (Math.random() - 0.5) * sh;
      this.camera.rotateZ((Math.random() - 0.5) * sh * 0.05);
    }
    if (dt > 0) this.camVel.copy(this.camera.position).sub(prev).divideScalar(dt);
  }
}

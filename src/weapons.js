import * as THREE from 'three';
import { audio } from './audio.js';
import { quality } from './quality.js';
import { rayHitEnemy, segmentHitEnemy } from './enemies.js';
import { EnergyBeam } from './combat/fx.js';
import { AbilitySystem } from './combat/abilities.js';
import { hitEnemy, knock } from './combat/react.js';
import { AimAssist } from './combat/aim.js';

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _ray = new THREE.Vector3();

const REPULSOR_SPEED = 720;   // m/s (was 320): near-instant at city ranges
const REPULSOR_LIFE = 1.6;
const REPULSOR_DAMAGE = 14;
const PALM_SPEED = 150;      // combo palm blast: slow enough to read, ~10 m reach
const PALM_RANGE = 10;
// flight cadence (x the armor's fireRate; was 0.5 with a 0.24 s floor).
// The first shot of a press fires on the same frame, no wind-up.
const REPULSOR_CADENCE = 0.8;   // was 1.5: user found the gap between shots too short
const REPULSOR_MIN_GAP = 0.16;
const UNIBEAM_DPS = 65;
const UNIBEAM_DRAIN = 26;
const UNIBEAM_RANGE = 700;
const UNIBEAM_CHARGE = 0.5;      // s of build-up before the beam releases
const UNIBEAM_MIN_FIRE = 0.3;    // a tap still fires a short pulse

// ---------------------------------------------------------------------------
// Weapons and the command router for the suit's attacks.
//
//   LMB  on foot (ground or hop): 8-hit melee combo (punches, palm
//        repulsor blasts, kicks, dual-blast finisher) with approach dash
//        (armor/combat.js); in flight: repulsor bolts from alternating palms
//   RMB  unibeam: charge (body + reactor + sound) → release → sustained beam
//   E/Q  the armor's two powers (combat/abilities.js, chosen in the garage)
//   R    guard is read by Player + Combat; a power that owns the
//        body (Combat.owner) blocks it, and vice versa. There is no dodge.
// ---------------------------------------------------------------------------
export class WeaponSystem {
  constructor(scene, player, fx, world, enemies, hud) {
    this.scene = scene;
    this.player = player;
    this.fx = fx;
    this.world = world;
    this.enemies = enemies;
    this.hud = hud;

    this.fireTimer = 0;
    this.nextHand = 'right';
    this.unibeamActive = false;   // the beam is out (damage, drain, loop sound)
    this.beam = { state: 'idle', t: 0, fireT: 0, k: 0, flare: null, lightT: 0, knockT: new Map() };
    player.beamRef = this.beam;
    player.beamCharge = UNIBEAM_CHARGE;
    this.ePrev = false;
    this.qPrev = false;
    this.lmbPrev = false;
    this.rmbPrev = false;

    // --- repulsor pool ---
    this.bolts = [];
    const boltGeo = new THREE.SphereGeometry(0.35, 8, 8);
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x9fdcff, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(boltGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.bolts.push({ mesh, vel: new THREE.Vector3(), life: 0, damage: 0 });
    }

    // --- unibeam: a needle at the reactor that widens with distance ---
    this.beamFx = new EnergyBeam(scene, [
      // outer additive glow, then a solid (normal-blended) body and a solid white-hot core
      { scale: 1.9, color: 0x9fdcff, alpha: 0.38, sharp: 3.2, core: 0, noise: 0.7, flow: 16, wobble: 0.08, far: 1 },
      { scale: 1.0, color: 0x7fcfff, alpha: 0.92, sharp: 1.7, core: 0.6, noise: 0.12, flow: 32, wobble: 0.04, far: 0, solid: 0.85 },
      { scale: 0.5, color: 0xeaf8ff, alpha: 1.0, sharp: 1.1, core: 1.6, noise: 0.05, flow: 55, wobble: 0.02, far: 0, solid: 1 },
    ]);
    this._beamShimmerOn = quality.key !== 'min';
    this.beamFxShimmer = this._beamShimmerOn ? new EnergyBeam(scene, [
      { scale: 2.7, color: 0xffe8c8, alpha: 0.16, shimmer: true, flow: 20, wobble: 0.03, fadeIn: 0.25 },
    ]) : null;
    quality.onChange((p, key) => {
      this._beamShimmerOn = key !== 'min';
      if (this._beamShimmerOn && !this.beamFxShimmer) {
        this.beamFxShimmer = new EnergyBeam(scene, [
          { scale: 2.7, color: 0xffe8c8, alpha: 0.16, shimmer: true, flow: 20, wobble: 0.03, fadeIn: 0.25 },
        ]);
      }
      if (!this._beamShimmerOn) this.beamFxShimmer?.hide();
    });

    // --- the armor's special (E) and the melee target finder ---
    this.abilities = new AbilitySystem(this);
    this.aimAssist = new AimAssist({ enemies, world });
    player.combat.targeter = () => this.meleeTarget();
    player.combat.onPalm = (name, A) => this.palmBlast(name, A);
    this.palmStats = { shots: 0, last: null };
  }

  // Point the crosshair ray actually hits (enemy, building, ground, or far point).
  aimPoint(target) {
    const origin = this.player.camera.getWorldPosition(_v1);
    const dir = this.player.aimDirection(_ray);
    let bestT = 900;

    for (const e of this.enemies.list) {
      if (!e.alive) continue;
      const t = rayHitEnemy(e, origin, dir, 1.4);
      if (t !== null && t > 8 && t < bestT) bestT = t;
    }
    const tB = this._rayWorld(origin, dir, bestT);
    if (tB !== null && tB < bestT) bestT = tB;
    // cars and pedestrians are solid to the crosshair too
    const tC = this.havoc?.raycast(origin, dir, bestT);
    if (tC && tC.t > 4 && tC.t < bestT) bestT = tC.t;
    return target.copy(origin).addScaledVector(dir, bestT);
  }

  _rayWorld(origin, dir, maxT) {
    // spatial-index ray march (ground, water, buildings, decks)
    return this.world.raycast(origin, dir, maxT, 3);
  }

  _inBuilding(p) {
    return this.world.pointInSolid(p);
  }

  // small shock ring lying on the surface a bolt hit: ground = up, wall = probed outward normal
  _impactRing(pos, vel) {
    const n = _v3.set(0, 0, 0);
    if (this._hitGround(pos)) n.set(0, 1, 0);
    else {
      for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
        _v4.set(pos.x + x * 1.5, pos.y + y * 1.5, pos.z + z * 1.5);
        if (!this.world.pointInSolid(_v4)) n.add(_v4.set(x, y, z));
      }
      if (n.lengthSq() < 1e-4) n.copy(vel).negate();
    }
    this.fx.ring(pos.clone().addScaledVector(n.normalize(), 0.08), new THREE.Color(this.player.def.glow), 1.6 * (this.player.def.stats.scale || 1), 0.22, n.clone());
  }

  _hitGround(p) {
    return p.y <= this.world.groundHeight(p.x, p.z);
  }

  // Melee auto-target for the combo / approach dash: live enemies at body
  // height within dash range, in front of the camera, with a clear line
  // (no dash through walls); nearest + most centred wins. Runs only on a
  // press, never per frame.
  meleeTarget() {
    const p = this.player;
    const s = p.def.stats.scale || 1;
    const P = p.position;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const range = 15 * s;
    let best = null, bestScore = Infinity;
    for (const e of this.enemies.list) {
      if (!e.alive || e.noTarget) continue;
      const dx = e.position.x - P.x, dz = e.position.z - P.z;
      const dy = e.position.y - P.y;
      const r = e.radius || 1.5;
      if (dy < -1.5 || dy > 3.2 * s + r) continue;          // body height only
      const flat = Math.hypot(dx, dz);
      const gap = flat - r;
      if (gap > range) continue;
      const dot = flat > 1e-3 ? (dx * fx + dz * fz) / flat : 1;
      if (dot < (gap < 2.5 * s ? 0.1 : 0.55)) continue;       // ~57° cone (wider up close)
      const score = gap * (1.8 - dot);
      if (score < bestScore) { bestScore = score; best = { e, gap, flat, r }; }
    }
    if (!best) return null;
    // line of sight from the chest to the target's near side
    const o = _v1.set(P.x, P.y + 1 * s, P.z);
    const d = _v2.set(best.e.position.x - o.x, Math.min(best.e.position.y, P.y + 1.4 * s) - o.y, best.e.position.z - o.z);
    const len = d.length();
    if (len > 0.5) {
      const w = this.world.raycast(o, d.divideScalar(len), Math.max(0, len - best.r), 2);
      if (w !== null && best.gap > 1.5 * s) return null;
    }
    return { e: best.e, position: best.e.position, gap: best.gap, radius: best.r };
  }

  get beamBusy() { return this.beam.state !== 'idle'; }

  fireRepulsor() {
    const free = this.bolts.find((b) => b.life <= 0);
    if (!free) return;
    const stats = this.player.def.stats;
    if (this.player.energy < 2) return;
    this.player.energy -= 1.0;

    const flying = !this.player.grounded && !this.player.jumping;
    const aim = this.aimPoint(new THREE.Vector3());
    this.player.notifyFire?.(this.nextHand);
    const palm = this.player.getPalmWorld(this.nextHand, new THREE.Vector3());
    this.nextHand = this.nextHand === 'right' ? 'left' : 'right';

    // the crosshair direction, corrected inside a small cone toward a clear target
    const dir = free.vel.copy(aim).sub(palm).normalize();
    const cam = this.player.camera.getWorldPosition(_v2);
    const look = this.player.aimDirection(_v3);
    const assist = this.aimAssist.resolve(cam, look, palm, REPULSOR_SPEED, flying);
    free.assisted = assist ? assist.target : null;
    if (assist) dir.copy(assist.dir);
    this.lastShot = { palm: palm.clone(), dir: dir.clone(), assisted: !!assist, target: assist?.target || null };

    free.mesh.position.copy(palm);
    free.vel.copy(dir).multiplyScalar(REPULSOR_SPEED);
    free.life = REPULSOR_LIFE;
    free.damage = REPULSOR_DAMAGE * stats.damage;
    free.mesh.visible = true;
    free.mesh.material.color.set(this.player.shotColor ?? this.player.def.glow);
    free.mesh.scale.set(1, 1, 3.2);                     // a streak, the bolt covers 12 m a frame
    free.mesh.lookAt(_v4.copy(palm).add(dir));

    this.fx.burst(palm, 6, {
      speed: 8, color: new THREE.Color(this.player.def.glow), size: 0.7, lifetime: 0.15,
    });
    audio.repulsor(palm);       // same frame as the bolt
    this.fx.flash?.(palm, this.player.def.glow, 0.18, 0.08);
    this.havoc?.shot(palm, palm.clone().addScaledVector(dir, 60));
  }

  // Combo palm blast (armor/combat.js clip keys 'palm' / 'dual'): the
  // repulsor's bolt, flash and sound from the striking palm(s), but short
  // range (~10 m) and slow enough to see; aimed at the melee target when
  // there is one in front, otherwise along the facing.
  palmBlast(name, A) {
    const p = this.player;
    if (p.dead || p.indoors || p.energy < 1.5) return;
    const stats = p.def.stats, s = stats.scale || 1;
    const sides = name === 'dual' ? ['left', 'right'] : [A.side];
    const yaw = p.bodyYaw;
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const T = p.combat.targeter?.();
    for (const side of sides) {
      const free = this.bolts.find((b) => b.life <= 0);
      if (!free) break;
      p.energy -= 0.5;
      const palm = p.getPalmWorld(side, new THREE.Vector3());
      const dir = free.vel.copy(fwd);
      if (T) {
        const to = _v2.copy(T.e.position).sub(palm).normalize();
        if (to.dot(fwd) > 0.6) dir.copy(to);
      }
      const aimed = dir.toArray();
      free.mesh.position.copy(palm).addScaledVector(dir, 0.15 * s);
      free.vel.copy(dir).multiplyScalar(PALM_SPEED * Math.sqrt(s));
      free.life = PALM_RANGE * s / (PALM_SPEED * Math.sqrt(s));
      free.damage = REPULSOR_DAMAGE * stats.damage * (name === 'dual' ? 1.6 : 1.3);
      free.mesh.visible = true;
      free.mesh.material.color.set(p.shotColor ?? p.def.glow);
      free.mesh.scale.set(1.5, 1.5, 2.4);
      free.mesh.lookAt(_v4.copy(palm).add(dir));
      this.fx.burst(palm, 10, { speed: 10, color: new THREE.Color(p.def.glow), size: 0.8, lifetime: 0.18 });
      audio.repulsor(palm);
      this.fx.flash?.(palm, p.def.glow, 0.3, 0.1);
      this.palmStats.shots++;
      this.palmStats.last = { side, name, dir: aimed };
    }
  }

  // kept for callers of the old API: E now runs the armor's own special
  fireMissiles() { return this.abilities.trigger(0); }

  update(dt, input) {
    const player = this.player;
    this.fireTimer -= dt;
    const take = (b) => (input.takePress ? input.takePress(b) : false);
    const lmbPress = take(0) || (input.firePrimary && !this.lmbPrev);
    const rmbPress = take(2) || (input.fireSecondary && !this.rmbPrev);
    this.lmbPrev = !!input.firePrimary;
    this.rmbPrev = !!input.fireSecondary;
    const eClaim = !!input.blocked?.('KeyE');   // an interaction prompt owns E
    const eDown = !eClaim && !!input.down('KeyE');
    const ePress = (take('KeyE') && !eClaim) || (eDown && !this.ePrev);
    this.ePrev = eDown;
    const qClaim = !!input.blocked?.('KeyQ');
    const qDown = !qClaim && !!input.down('KeyQ');
    const qPress = (take('KeyQ') && !qClaim) || (qDown && !this.qPrev);
    this.qPrev = qDown;
    this.aimAssist.update(dt);
    const onFoot = player.grounded || player.jumping;
    const locked = player.combat.locked;

    // weapons stay safed inside Stark Tower (fists still work)
    const safe = player.indoors;
    if (safe && ((input.firePrimary && !onFoot) || input.fireSecondary || eDown || qDown) && !this._safeWarned) {
      this._safeWarned = true;
      this.hud.jarvis('Weapons are locked inside the tower, sir.');
      setTimeout(() => { this._safeWarned = false; }, 6000);
    }
    if (!player.dead && onFoot && lmbPress && !locked && !this.beamBusy) player.combat.attack();
    if (!player.dead && !safe) {
      // LMB in flight: repulsors at the deliberate cadence
      if (!onFoot && (input.firePrimary || lmbPress) && this.fireTimer <= 0 && !locked && !this.beamBusy) {
        this.fireRepulsor();
        this.fireTimer = Math.max(REPULSOR_MIN_GAP, 1 / (player.def.stats.fireRate * REPULSOR_CADENCE));
      }
      this._beam(dt, !!input.fireSecondary, rmbPress);
      if (ePress) this.abilities.trigger(0);
      if (qPress) { if (onFoot) player.combat.cancel(); this.abilities.trigger(1); }
    } else if (this.beamBusy) this._beamEnd(true);

    this.abilities.update(dt);
    this._updateBolts(dt);
    this._updateBeamFx(dt);
  }

  // ------------------------------------------------------------ unibeam --
  // idle → charge (UNIBEAM_CHARGE s) → fire (held) → fade → idle
  _beam(dt, want, press) {
    const B = this.beam, p = this.player;
    B.t += dt;
    if (B.state === 'idle') {
      if ((want || press) && p.energy > 3 && !this.abilities.active && p.combat.canInterrupt) this._beamCharge();
      return;
    }
    if (B.state === 'charge') {
      if (B.t >= UNIBEAM_CHARGE) this._beamFire();
      return;
    }
    if (B.state === 'fire') {
      B.fireT += dt;
      if ((!want && B.fireT >= UNIBEAM_MIN_FIRE) || p.energy <= 0.5 || p.dead) { this._beamEnd(); return; }
      this._updateUnibeam(dt);
      return;
    }
    if (B.state === 'fade' && B.t > 0.22) {
      B.state = 'idle';
      p.notifyUnibeam?.(false);
      p.combat.release('unibeam');
    }
  }
  _beamCharge() {
    const B = this.beam, p = this.player;
    B.state = 'charge'; B.t = 0; B.fireT = 0;
    p.notifyUnibeam?.(true);
    p.combat.claim('unibeam');   // the pose is the unibeam layer (armor/layers.js); the body stays free to move
    audio.unibeamCharge(UNIBEAM_CHARGE);
  }
  _beamFire() {
    const B = this.beam, p = this.player;
    B.state = 'fire'; B.t = 0; B.fireT = 0;
    this.unibeamActive = true;
    audio.unibeamStart();
    // the release: a pressure pulse off the chest
    const c = p.getChestWorld(new THREE.Vector3());
    const glow = new THREE.Color(p.def.glow);
    this.fx.ring(c.clone(), glow, 2.2 * p.def.stats.scale, 0.28);
    this.fx.burst(c, 28, { speed: 14, color: glow, size: 1, lifetime: 0.3 });
    this.fx.flash?.(c, p.def.glow, 0.9, 0.2);
    p.shake = Math.min(1, p.shake + 0.35);
    p.combat.jolt(1.2);
  }
  _beamEnd(silent = false) {
    const B = this.beam, p = this.player;
    if (B.state === 'idle') return;
    if (this.unibeamActive) audio.unibeamStop();
    this.unibeamActive = false;
    if (silent) { B.state = 'idle'; p.notifyUnibeam?.(false); p.combat.release('unibeam'); return; }
    B.state = 'fade'; B.t = 0;
  }

  _updateUnibeam(dt) {
    const player = this.player;
    player.energy = Math.max(0, player.energy - UNIBEAM_DRAIN * dt);
    const origin = player.getChestWorld(_v3);
    const aim = this.aimPoint(new THREE.Vector3());
    const dir = aim.clone().sub(origin).normalize();

    // find what the beam hits along its own path
    let range = UNIBEAM_RANGE;
    let hitE = null;
    for (const e of this.enemies.list) {
      if (!e.alive) continue;
      const t = rayHitEnemy(e, origin, dir, 1.3);
      if (t !== null && t > 1 && t < range) { range = t; hitE = e; }
    }
    const tWorld = this._rayWorld(origin, dir, range);
    if (tWorld !== null && tWorld < range) { range = tWorld; hitE = null; }
    const civ = this.havoc?.raycast(origin, dir, range);
    if (civ && civ.t > 1) { range = civ.t; hitE = null; }
    const end = origin.clone().addScaledVector(dir, range);
    this.beam.end = end;
    this.beam.dir = dir;
    this.beam.range = range;
    this.beam.hit = hitE ? 'enemy' : civ && civ.t > 1 ? 'civ' : range < UNIBEAM_RANGE ? 'world' : null;

    const B = this.beam;
    if (hitE) {
      hitEnemy(this.enemies, hitE, UNIBEAM_DPS * player.def.stats.damage * dt, end, dir, 0, 'beam');
      // shoved down the beam in pulses (not every frame)
      const last = B.knockT.get(hitE) || -1;
      if (B.t - last > 0.25) { B.knockT.set(hitE, B.t); knock(hitE, dir, 0.55, 'beam'); }
      this.hud.hitmarker();
      if (Math.random() < 0.5) this.fx.sparks(end, new THREE.Color(1, 0.8, 0.5));
    } else if (civ && civ.t > 1) {
      this.havoc.beam(civ, end, dir, UNIBEAM_DPS * player.def.stats.damage, dt);
      if (Math.random() < dt * 2) this.havoc.shot(origin, end);
    } else if (range < UNIBEAM_RANGE && Math.random() < 0.4) {
      this.fx.sparks(end, new THREE.Color(1, 0.6, 0.3));
    }
  }

  // beam visuals + reactor/body light, every frame (also while charging/fading)
  _updateBeamFx(dt) {
    const B = this.beam, p = this.player;
    const S = p.suit;
    const glowHex = p.def.glow;
    // reactor brightness: climbs through the charge, burns while firing
    const target = B.state === 'charge' ? Math.min(1, B.t / UNIBEAM_CHARGE) : B.state === 'fire' ? 1 : 0;
    B.k += (target - B.k) * (1 - Math.exp(-(target > B.k ? 14 : 6) * dt));
    if (S?.glowMat) {
      S.glowMat.userData.base ??= S.glowMat.emissiveIntensity;
      S.glowMat.emissiveIntensity = S.glowMat.userData.base * (1 + B.k * 2.2 + (B.state === 'charge' ? Math.random() * 0.6 * B.k : 0));
    }
    p.glowBoost = B.k * (B.state === 'fire' ? 26 : 14);
    if (B.state === 'charge' && S) {
      // energy drawn into the reactor from around the chest
      const c = p.getChestWorld(_v1);
      const n = Math.ceil(3 * quality.p.particles);
      for (let i = 0; i < n; i++) {
        const r = _v2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar((0.5 + Math.random() * 0.4) * p.def.stats.scale);
        this.fx.spawn(c.clone().add(r), r.clone().multiplyScalar(-3.2), new THREE.Color(glowHex), 0.12, 0.28, 1);
      }
      if (Math.random() < 0.25) this.fx.sparks(c.clone(), new THREE.Color(glowHex));
    }
    // beam mesh
    const show = B.state === 'fire' || (B.state === 'fade' && B.end);
    if (!show || !B.end) { this.beamFx.hide(); this.beamFxShimmer?.hide(); if (this._flare) { this.abilities.flares.free(this._flare); this._flare = null; } return; }
    const fade = B.state === 'fade' ? Math.max(0, 1 - B.t / 0.2) : Math.min(1, B.fireT / 0.08);
    const origin = p.getChestWorld(_v1);
    if (B.state === 'fade') B.end.addScaledVector(B.dir, 0);   // the tail stays on its last target
    const s = p.def.stats.scale;
    const flick = 0.92 + Math.random() * 0.16;
    this.beamFx.set(origin, B.end, { r0: 0.035 * s, r1: 1.35 * s * flick * (0.6 + 0.4 * fade), grow: 20, intensity: fade, time: performance.now() / 1000, color: null });
    if (this._beamShimmerOn && this.beamFxShimmer) {
      this.beamFxShimmer.set(origin, B.end, { r0: 0.06 * s, r1: 2.1 * s * (0.7 + 0.3 * fade), grow: 24, intensity: fade, time: performance.now() / 1000, color: null });
    } else this.beamFxShimmer?.hide();
    if (B.state !== 'fire') return;
    // impact: a held flare where it lands, sparks, smoke, light on what it hits
    const fl = this._flare ||= this.abilities.flares.claim();
    const rEnd = 0.035 + (1.35 - 0.035) * (1 - Math.exp(-B.range / 20));
    if (B.range < UNIBEAM_RANGE) {
      this.abilities.flares.hold(fl, B.end, glowHex, (2 + rEnd * 2.4) * s * flick, 1);
      B.lightT -= dt;
      if (B.lightT <= 0) { B.lightT = 0.09; this.fx.flash?.(B.end, glowHex, 0.9, 0.14); }
      if (B.hit === 'world' && Math.random() < 0.35) this.fx.smoke?.(B.end.clone(), new THREE.Vector3(0, 2.5, 0), 1.2, 0.22);
      if (Math.random() < 0.25) this.fx.dust?.(B.end.clone(), 0.3);
    } else this.abilities.flares.hold(fl, B.end, glowHex, 0.01, 0);
    // motes riding the outer layer of the beam
    const n = Math.ceil(4 * quality.p.particles);
    for (let i = 0; i < n; i++) {
      const d = Math.random() * Math.min(B.range, 40);
      const r = (0.035 + 1.35 * (1 - Math.exp(-d / 20))) * s * (0.8 + Math.random() * 0.8);
      const a = Math.random() * Math.PI * 2;
      _v2.set(Math.cos(a), Math.sin(a), 0);
      // a vector perpendicular to the beam
      const perp = _v3.copy(B.dir).cross(Math.abs(B.dir.y) < 0.9 ? _ray.set(0, 1, 0) : _ray.set(1, 0, 0)).normalize();
      perp.applyAxisAngle(B.dir, a).multiplyScalar(r);
      this.fx.spawn(origin.clone().addScaledVector(B.dir, d).add(perp), B.dir.clone().multiplyScalar(40 + Math.random() * 40).addScaledVector(perp, 2), new THREE.Color(glowHex), 0.16, 0.22, 0.97);
    }
  }

  // --------------------------------------------------- repulsor bolts ----
  _updateBolts(dt) {
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const prev = _v1.copy(b.mesh.position);
      const end = b.mesh.position.addScaledVector(b.vel, dt);
      let dead = b.life <= 0;

      // swept against the buildings first (at 720 m/s a bolt moves 12 m a
      // frame: a point test would tunnel through a wall, and an enemy behind
      // the wall must not be hit through it)
      const step = b.vel.length() * dt;
      let hitWorld = false;
      const w = this.world.raycast(prev, _v3.copy(b.vel).normalize(), step, 2);
      if (w !== null) { end.copy(prev).addScaledVector(_v3, w); hitWorld = true; }
      else if (this._hitGround(end)) hitWorld = true;

      if (!dead) {
        for (const e of this.enemies.list) {
          if (!e.alive) continue;
          if (segmentHitEnemy(e, prev, end)) {
            hitEnemy(this.enemies, e, b.damage, end, _v2.copy(b.vel).normalize(), 0.35, 'bullet');
            this.fx.sparks(end.clone(), new THREE.Color(this.player.def.glow));
            this.hud.hitmarker();
            dead = true; hitWorld = false;
            break;
          }
        }
      }
      if (!dead && this.havoc) {
        const at = this.havoc.segment(prev, end, b.damage, 5.5);
        if (at) {
          this.fx.sparks(at, new THREE.Color(this.player.def.glow));
          this.fx.flash?.(at, this.player.def.glow, 0.25, 0.08);
          dead = true; hitWorld = false;
        }
      }
      if (!dead && hitWorld) {
        this.fx.sparks(end.clone(), new THREE.Color(0.8, 0.9, 1));
        this._impactRing(end, b.vel);
        // impact scorch puff on the street
        if (end.y < 40) this.fx.dust?.(end.clone(), 0.25);
        dead = true;
      }
      if (dead) {
        b.life = 0;
        b.mesh.visible = false;
      } else {
        b.mesh.lookAt(_v4.copy(end).add(b.vel));
      }
    }
  }

  // HUD: what each command does right now and whether it's available
  status() {
    const p = this.player, c = p.combat;
    const onFoot = p.grounded || p.jumping;
    const busy = c.locked || this.beamBusy;
    return {
      lmb: onFoot ? { label: c.dashing ? 'DASH' : 'STRIKE', sub: `COMBO ${c.comboStep + 1}/${c.comboLength}`, state: busy ? 'locked' : c.active && !c.act?.clip.upperOnly ? 'active' : 'ready' }
        : { label: 'REPULSOR', sub: p.energy < 2 ? 'LOW POWER' : '', state: busy ? 'locked' : this.fireTimer > 0 ? 'cool' : 'ready', k: Math.max(0, this.fireTimer) / Math.max(REPULSOR_MIN_GAP, 1 / (p.def.stats.fireRate * REPULSOR_CADENCE)) },
      rmb: { label: 'UNIBEAM', sub: this.beam.state === 'charge' ? 'CHARGING' : this.beam.state === 'fire' ? 'FIRING' : '', state: this.beamBusy ? 'active' : p.energy <= 3 || this.abilities.active ? 'locked' : 'ready' },
      e: this.abilities.statusOf(0),
      q: this.abilities.statusOf(1),
      r: { label: 'GUARD', state: c.locked ? 'locked' : p.blocking ? 'active' : 'ready' },
    };
  }
}

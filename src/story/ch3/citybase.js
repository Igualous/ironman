import * as THREE from 'three';
import { Mission } from '../mission.js';
import { Ch2Suit } from '../ch2/suitctl.js';
import { Targets } from '../ctl/suit.js';
import { SUITS } from '../../suits.js';
import { Battle } from './battle.js';
import { GroundChitauri } from './chitauri.js';
import { Ally } from './ally.js';
import './cast.js';

// ---------------------------------------------------------------------------
// CityMission: a story mission that plays inside the Free Roam city (the real
// Manhattan-style streets, Stark Tower, traffic, crowd, Leviathan / Chitauri /
// Hulk systems of src/invasion + src/hulk). The mission borrows the shared
// scene, world, FX pool and EnemyManager from main.js (story.free) and drives
// their per-frame simulation itself; leaving restores everything.
// ---------------------------------------------------------------------------
const _a = new THREE.Vector3();

// Targets that share the Free Roam EnemyManager's list so the story suit's
// weapons see Chitauri swarm units, the Leviathan and story targets alike.
class SharedTargets extends Targets {
  constructor(fx, enemies) {
    super(fx);
    this.list = enemies.list;
    this.enemies = enemies;
  }
  blast(pos, radius, dmg) { this.enemies.blast(pos, radius, dmg); super.blast(pos, radius, dmg); }
  clearAll() {}
}

const _wv = new THREE.Vector3();
export class CityMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.free = story.free;
    this.world = this.free.world;
    this.env = this.free.env;
    this.enemies = this.free.enemies;
    this.props = this.free.havoc;       // weapons -> crowd / traffic knock-on
    this.owned = [];                    // objects added to the shared scene
    this.hours = 17.2;                  // time of day
    this.weather = 'clear';
    this.simCity = true;
    this.cityT = 0;
    this.camVel = new THREE.Vector3();
    this._lastCam = new THREE.Vector3();
  }

  get inv() { return this.enemies.invasion; }

  // adds to the shared scene and remembers to remove it on dispose
  add(obj) { this.scene.add(obj); this.owned.push(obj); return obj; }
  actor(h, who) { this.owned.push(h.root); return super.actor(h, who); }

  async build() {
    const F = this.free;
    this._saved = {
      hours: this.env.hours, scale: this.env.timeScale, auto: this.env.autoWeather, weather: this.env.weatherKey,
      pv: F.player.group.visible, enemiesPlayer: this.enemies.player,
    };
    F.player.group.visible = false;
    this.enemies.clearAll();
    this.env.hours = this.hours;
    this.env.timeScale = 0;
    this.env.autoWeather = false;
    this.env.setWeather(this.weather);
    this.env.advanceTime(0);
  }

  // stream the city around a point before the mission begins
  async primeAt(pos) {
    this.camera.position.set(pos.x, Math.max(pos.y, 60), pos.z);
    this.world.buildings?.stream?.prime?.(pos);
    for (let i = 0; i < 4; i++) { this.world.update(0.05, this.cityT, this.camera); await this.yield(); }
  }

  // ---- the suit (Ch2Suit gives held/stun/bounds and the pointer-lock request)
  wearSuit(id, pos, yaw = 0, opts = {}) {
    const def = typeof id === 'string' ? SUITS.find((s) => s.id === id) || id : id;
    const ctl = new Ch2Suit(this, def, opts);
    ctl.targets = new SharedTargets(this.fx, this.enemies);
    ctl.weapons.enemies = ctl.targets;
    ctl.place(pos, yaw);
    this.player = ctl;
    this.suit = ctl;
    // the shared enemy shots / swarm fire damage through the story controller
    const proxy = Object.create(ctl.player);
    proxy.takeDamage = (a, f) => ctl.takeDamage(a, f);
    this.enemies.player = proxy;
    this.playerProxy = proxy;
    ctl.onDeath = () => this.fail('ARMOR OFFLINE');
    // turbo into a facade: warn ahead of impact, and no single sourceless hit
    // (wall/ground collision) may take more than 45% of the armor
    const P = ctl.player, rawHit = P.takeDamage.bind(P);
    P.takeDamage = (a, f) => rawHit(f ? a : Math.min(a, ctl.maxHealth * 0.45), f);
    let warnCd = 0;
    this.onUpdate((dt) => {
      warnCd -= dt;
      if (warnCd > 0 || P.dead || P.speed < 70) return;
      const v = _wv.copy(P.velocity); const sp = v.length(); if (sp < 70) return;
      v.divideScalar(sp);
      const t = this.world.raycast(P.position, v, sp * 1.4, 1.5);
      if (t != null) { warnCd = 1.2; this.story.hud.alert?.('OBSTACLE AHEAD · BRAKE', 'crit', 1); this.bark('jarvis', 'Sir, brake — impact imminent.'); }
    });
    return ctl;
  }

  // the shared fight layer (bolts, zaps, shockwaves, allies, ground Chitauri)
  initBattle({ ground = 0 } = {}) {
    this.battle = new Battle(this);
    if (ground) this.battle.ground = new GroundChitauri(this, { max: ground });
    this.m = this;   // Loki / allies address the mission as `m`
    return this.battle;
  }
  addAlly(id, pos, yaw = 0) {
    const a = new Ally(this, id, pos, { yaw });
    this.battle.allies.push(a);
    return a;
  }
  ally(id) { return this.battle?.allies.find((a) => a.id === id); }
  // repairs between phases (difficulty rule: regenerate between beats)
  heal(frac = 0.5) {
    const p = this.suit.player, st = p.def.stats;
    p.health = Math.min(st.maxHealth, Math.max(p.health, p.health + st.maxHealth * frac));
    p.energy = st.maxEnergy;
    this.ui.toast('ARMOR REPAIRED · REACTOR RECHARGED', 2);
  }
  // street-level spot near (x,z) that is free of solids
  freeSpot(x, z, r = 40) {
    const W = this.world;
    for (let i = 0; i < 60; i++) {
      const a = i * 2.4, rr = (i / 60) * r;
      const px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr, y = W.supportHeight(px, pz);
      if (y < 3 && !W.pointInSolid(_a.set(px, y + 1, pz)) && !W.pointInSolid(_a.set(px, y + 2.4, pz))) return new THREE.Vector3(px, y, pz);
    }
    return new THREE.Vector3(x, W.groundHeight(x, z), z);
  }
  bossBar(name, frac) {
    const hud = this.story.hud;
    if (frac == null) { hud.hideBoss?.(); this._boss = false; this._bossName = null; return; }
    if (!this._boss || this._bossName !== name) { hud.showBoss?.(name); this._boss = true; this._bossName = name; }
    hud.setBoss?.(frac);
  }

  // airborne at `pos`, already flying toward `look` at `speed` m/s
  flyAt(ctl, pos, look, speed = 60) {
    const d = new THREE.Vector3().subVectors(look, pos);
    const yaw = Math.atan2(-d.x, -d.z), pitch = Math.atan2(-d.y, Math.hypot(d.x, d.z));
    ctl.place(pos, yaw);
    const p = ctl.player;
    p.grounded = false; p.jumping = false; p.pitch = pitch;
    p.velocity.copy(d).normalize().multiplyScalar(speed);
    p.takeoffTimer = 0;
  }

  tick(dt) {
    this.cityT += dt;
    if (!this.simCity) return;
    const F = this.free, cam = this.camera;
    this.camVel.copy(cam.position).sub(this._lastCam).divideScalar(Math.max(dt, 1e-3));
    this._lastCam.copy(cam.position);
    this.env.update(dt, cam, this.camVel);
    this.world.update(dt, this.cityT, cam);
    F.traffic.update(dt, cam, this.cityT);
    F.crowd.update(dt, cam);
    F.heli.update(dt, cam);
    if (this.playerProxy) {
      this.enemies.update(dt, this.cityT);
      F.havoc.update(dt, this.suit.player);
      F.tower.update(dt, this.suit.player, cam);
    }
    this.battle?.update(dt);
    this.cityTick?.(dt);
  }

  dispose() {
    for (const o of this.owned) o.removeFromParent();
    this.owned.length = 0;
    this.battle?.dispose();
    this.story.hud?.hideBoss?.();
    const F = this.free;
    try { this.enemies.clearAll(); } catch { /* already clean */ }
    if (this._saved) {
      F.player.group.visible = this._saved.pv;
      this.enemies.player = this._saved.enemiesPlayer;
      this.env.timeScale = this._saved.scale;
      this.env.autoWeather = this._saved.auto;
      this.env.setWeather(this._saved.weather);
    }
    this.suit?.player?.group?.removeFromParent();
    super.dispose();
  }
}

export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
void _a;

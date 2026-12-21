import * as THREE from 'three';
import { Player } from '../../player.js';
import { WeaponSystem } from '../../weapons.js';
import { SUITS } from '../../suits.js';
import { applyUpgrades } from '../campaign.js';
import { audio } from '../../audio.js';
import { buildSuit } from '../../armor/build.js';
import { Gait } from '../../armor/gait.js';
import { Assembly } from '../../armor/rig.js';

// Wear an armor definition that is not part of the Free Roam catalogue
// (story-only Marks such as the Chapter 2 Mark IV / Mark V). Mirrors
// Player.switchSuit() for a def object; `animate` plays the plate-by-plate
// assembly (components fly in and lock) instead of appearing at once.
export function wearDef(player, def, { animate = false } = {}) {
  const p = player;
  if (p.suit) p.group.remove(p.suit.root);
  p.suitIndex = -1;
  // a story controller's suit keeps its mission stats (upgrades, health
  // multiplier) when the armour shell is swapped mid-mission
  p.def = p.def?.__story ? { ...def, stats: p.def.stats, __story: true } : def;
  p.suit = buildSuit(def);
  p.gait = new Gait(p.suit);
  p.helmetOpen = 0;
  p.helmetTarget = 0;
  p.suit.root.rotation.order = 'YXZ';
  p.group.add(p.suit.root);
  p.glowLight.color.set(def.glow);
  p._buildFlames();
  p.pieceAsm = null;
  if (animate) {
    p.suit.assemble.uAsm.value = 1;
    p.suit.assembly ||= new Assembly(p.suit);
    p.pieceAsm = p.suit.assembly;
    p.pieceAsm.set(0);
    p.pieceAsmT = 0;
    let clanks = 0;
    p.pieceAsm.onLock = () => { if (clanks++ % 6 === 0) audio.clank?.(0.35); };
    audio.suitUp?.();
  }
}

// ---------------------------------------------------------------------------
// Targets: the enemy registry the shared WeaponSystem shoots at. Anything
// damageable in a story mission (soldiers, vehicles, depots, Iron Monger's
// hit zones) registers an entry { position, radius, alive, label, onDamage }.
// ---------------------------------------------------------------------------
export class Targets {
  constructor(fx) {
    this.fx = fx;
    this.list = [];
    this.boss = null;
  }
  add(t) {
    const e = { alive: true, radius: 1, kind: 'target', label: '', health: 1, ...t };
    // the shared WeaponSystem calls takeDamage() on whatever it hits
    e.takeDamage = (amount, hitPos) => { if (e.alive) e.onDamage?.(amount, hitPos, e); };
    this.list.push(e);
    return e;
  }
  remove(e) { const i = this.list.indexOf(e); if (i >= 0) this.list.splice(i, 1); }
  // WeaponSystem calls this on every hit
  _damage(e, amount, hitPos) {
    if (!e.alive) return;
    e.onDamage?.(amount, hitPos, e);
  }
  // splash damage helper (explosions)
  splash(pos, radius, dmg, except = null) {
    for (const e of this.list) {
      if (!e.alive || e === except) continue;
      const d = e.position.distanceTo(pos);
      if (d < radius + e.radius) e.onDamage?.(dmg * (1 - Math.min(1, d / (radius + e.radius)) * 0.6), pos, e, true);
    }
  }
  // missile splash (WeaponSystem calls enemies.blast when a missile detonates).
  // Opt-in per mission (Chapter 2) so Chapter 1 balance is unchanged.
  blast(pos, radius, dmg) {
    if (this.blastSplash) this.splash(pos, radius * 0.4, dmg);
    this.onBlast?.(pos, radius, dmg);
  }
  clearAll() { this.list.length = 0; }
  aliveCount(kind) { return this.list.filter((e) => e.alive && (!kind || e.kind === kind)).length; }
}

// ---------------------------------------------------------------------------
// Suit controller: the Free Roam flight model and weapons, driven inside a
// story scene. Mark II / Mark III stats get the fabrication-bay upgrades.
// ---------------------------------------------------------------------------
export class SuitController {
  constructor(mission, suitId, { energyCap = 1, healthMul = 1 } = {}) {
    this.m = mission;
    this.input = mission.input;
    // suitId: a Free Roam catalogue id, or a story-only armor definition
    const custom = typeof suitId === 'object' ? suitId : null;
    const idx = custom ? -1 : SUITS.findIndex((s) => s.id === suitId);
    this.player = new Player(mission.scene, mission.camera, mission.world, mission.fx);
    if (custom) wearDef(this.player, custom);
    else if (idx > 0) this.player.switchSuit(idx, true);
    // story copy of the definition: upgrades must not leak into Free Roam
    const base = custom || SUITS[idx];
    const stats = applyUpgrades(base.stats, mission.save);
    stats.maxHealth = Math.round(stats.maxHealth * healthMul);
    stats.maxEnergy = stats.maxEnergy * energyCap;
    this.player.def = { ...base, stats, __story: true };
    this.player.health = stats.maxHealth;
    this.player.energy = stats.maxEnergy;
    this.player.respawn = () => {};
    this.targets = new Targets(mission.fx);
    const hud = mission.story.hud;
    this.hudShim = {
      jarvis: (t) => { if (!/Micro-missile/.test(t)) mission.bark('jarvis', t); },
      hitmarker: () => hud.hitmarker(),
      damageFlash: () => hud.damageFlash(),
    };
    this.player.onPunch = (hit, dir, info) => {
      const pw = info?.power ?? 1;
      let n = 0;
      for (const e of this.targets.list) if (e.alive && e.position.distanceTo(hit) < e.radius + 2) { e.takeDamage(55 * Math.max(1, pw) * this.player.def.stats.damage, hit); e.knock?.(dir, pw, 'melee'); n++; }
      return n;
    };
    const _before = new Set(mission.scene.children);   // what the weapon/ability pools add, freed in dispose()
    this.weapons = new WeaponSystem(mission.scene, this.player, mission.fx, mission.world, this.targets, this.hudShim);
    this._wpnNodes = mission.scene.children.filter((c) => !_before.has(c));
    this.enabled = true;
    this.weaponsEnabled = true;
    this.alive = true;
    this.hudOn = true;
  }

  get position() { return this.player.position; }
  get velocity() { return this.player.velocity; }
  get health() { return this.player.health; }
  get maxHealth() { return this.player.def.stats.maxHealth; }
  get isArmored() { return true; }
  get group() { return this.player.group; }

  takeDamage(amount, from) {
    if (this.cineInvuln) return;
    if (this.graceUntil && performance.now() < this.graceUntil) return;
    this.player.takeDamage(amount, from);
    this.m.story.hud.damageFlash();
    if (this.player.dead) { this.alive = false; this.onDeath?.(); }
  }

  place(pos, yaw = 0) {
    this.player.group.position.copy(pos);
    this.player.velocity.set(0, 0, 0);
    this.player.yaw = yaw;
    // the heading lives on the suit root (Player.update drives it from yaw);
    // turning the group too would apply the yaw twice and show the suit sideways/backwards
    this.player.group.rotation.set(0, 0, 0);
    if (this.player.suit?.root) this.player.suit.root.rotation.y = yaw;
  }

  key(code) {
    if (code === 'KeyV') this.player.firstPerson = !this.player.firstPerson;
    if (!this.enabled) return;
    // Q is ability slot 2 (weapons.js); the conventional dodge no longer exists
  }

  update(dt) {
    const p = this.player;
    if (!this.manualMotion) {
      p.group.rotation.y = 0;   // missions set group.rotation.y for cutscene facing; the root already carries the yaw
      if (this.enabled) {
        p.update(dt, this.input);
        if (this.weaponsEnabled) this.weapons.update(dt, this.input);
        else this.weapons.update(dt, NO_INPUT);
      } else {
        // cutscene: keep the suit animating in place without input
        p.update(dt, NO_INPUT);
        this.weapons.update(dt, NO_INPUT);
      }
    }
    if (p.dead && this.alive) { this.alive = false; this.onDeath?.(); }
    this._hud(dt);
  }

  _hud(dt) {
    const hud = this.m.story.hud;
    const show = this.hudOn && !this.m.cine.active;
    hud.setActive(show);
    document.getElementById('hud').classList.toggle('storySuit', true);
    if (!show) return;
    const p = this.player, st = p.def.stats;
    hud.setVitals(p.health, st.maxHealth, p.energy, st.maxEnergy);
    const groundY = this.m.world.groundHeight(p.position.x, p.position.z);
    const mode = p.dead ? 'OFFLINE' : p.grounded ? 'SURFACE' : p.boosting ? 'SUPERSONIC' : p.speed > 25 ? 'FLIGHT' : 'HOVER';
    hud.setFlight(p.speed, p.grounded ? 0 : p.position.y - groundY, mode, p.boosting);
    hud.setCombat?.(this.weapons.status());
    const radar = this.targets.list.filter((e) => e.alive && e.radar !== false).slice(0, 24).map((e) => ({ position: e.position, type: 'enemy', label: e.label }))
      .concat(this.m.markerList.map((mm) => ({ position: mm.position, type: 'objective', label: mm.label })));
    hud.drawHolo({
      yaw: p.yaw, pitch: p.pitch, speed: p.speed, alt: p.position.y, throttle: p.throttle,
      energy: p.energy / st.maxEnergy, health: p.health / st.maxHealth, boosting: p.boosting, mode,
      markers: radar, camera: this.m.camera, playerPos: p.position,
      timeLabel: this.m.timeLabel || '', period: '', weather: this.m.weatherLabel || 'CLEAR', dt, quality: '', fps: 60,
    });
    if (!p.grounded && p.position.y - groundY < 20 && p.speed > 80) hud.alert('ALTITUDE LOW', 'warn', 1);
    if (p.health / st.maxHealth < 0.25 && !p.dead) hud.alert('ARMOR INTEGRITY CRITICAL', 'crit', 1);
    // the composer grade reads these via main's uniforms (set in story frame)
    this.m.gradeHints = { boost: p.boosting ? 1 : p.coastFx, hud: 1, damage: Math.max(0, 1 - p.health / st.maxHealth - 0.5) * 2 };
    void audio;
  }

  dispose() {
    this.m.story.hud.setActive(false);
    // restarts must not pile up weapon pools (bolts, beams, ability meshes) in the scene
    for (const n of this._wpnNodes || []) {
      n.removeFromParent();
      n.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; if (Array.isArray(m)) m.forEach((x) => x.dispose?.()); else m?.dispose?.(); });
    }
    this._wpnNodes = [];
    document.getElementById('hud').classList.remove('storySuit');
    audio.setThruster(0);
    if (this.weapons.unibeamActive) audio.unibeamStop();
    this.weapons.abilities?.cancel();
  }
}

const NO_INPUT = {
  firePrimary: false, fireSecondary: false,
  down: () => false,
  consumeMouse: () => ({ x: 0, y: 0 }),
};

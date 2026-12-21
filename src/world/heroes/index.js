// ---------------------------------------------------------------------------
// Free Roam hero director. The campaign's AI heroes (Captain America, Thor,
// Black Widow, Hawkeye, Spider-Man: src/story/ch3/ally.js + heroes.js) wander the real
// city with their own routines (routines.js): patrol, landmark, rooftop,
// investigate an active event, fight criminals of nearby events, guard a
// rescue. At most 1-2 are alive at once (quality preset), they spawn out of
// sight, are pooled (one model per hero, built once) and despawn far away.
// Combat reuses the campaign's Ally + Battle through the duck-typed host in
// host.js; hero damage is gated so the player keeps the kill (see host.js).
// Emits `hero:met` (src/world/contracts.md) when the player comes close.
//   ?noheroes disables the system.   Dev: window.__GAME__.heroes
// Hooks for later batches: hooks.onRescue(routine, ev), hooks.onState(routine, from, to),
//   spawn(id, {pos}) for scripted appearances (spontaneous encounters, cooperative AI).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { Ally } from '../../story/ch3/ally.js';
import { Battle } from '../../story/ch3/battle.js';
import { quality } from '../../quality.js';
import { bus } from '../bus.js';
import { regionOf } from '../events/spawner.js';
import { makeHost, foeOk } from './host.js';
import { Routine } from './routines.js';
import { pickCorner, flat, groundOk } from './spots.js';
import { NAMES, LINES } from './lines.js';
import { HulkRoam, largeHulkBusy } from './hulkroam.js';
import { Coop } from './coop.js';
import { Encounters } from './encounters.js';
import { Interactions } from './interactions.js';

const MAX_BY_QUALITY = { min: 1, low: 1, medium: 2, high: 2 };
const RANGED = new Set(['hawk', 'widow']);   // projectile users: they only pick foes they can actually hit (clearShot)
const IDS = ['cap', 'thor', 'widow', 'hawk', 'spider'];
const CFG = { firstDelay: 35, gapMin: 50, gapMax: 100, despawnR: 330, farR: 210, nearR: 180, hideR: 380, metR: 26, metCool: 90, maxAge: 240 };
const _c = new THREE.Vector3(), _f = new THREE.Vector3(), _s = new THREE.Vector3();

export function createHeroes(deps) {
  if (/[?&]noheroes\b/.test(location.search)) return null;
  return new HeroDirector(deps);
}

class HeroDirector {
  constructor({ scene, world, enemies, player, fx, hud, camera, living, active = () => true }) {
    this.D = { world, player, living, camera, hud, enemies, hooks: {}, battle: null };
    this.fx = fx; this.enemies = enemies;
    this.scene = scene; this.camera = camera; this.isActive = active;
    this.group = new THREE.Group(); this.group.name = 'free-roam-heroes';
    scene.add(this.group);
    this.host = makeHost({ scene, world, enemies, player, fx, hud });
    this.host.actor = (h) => { this.group.add(h.root); return h; };
    this.pool = new Map();     // id -> entry { id, ally, routine, active }
    this.active = [];
    this.cfg = { ...CFG };
    this.auto = true;          // natural spawns (the bench turns it off)
    this.hooks = this.D.hooks;
    this.time = 0; this.nextSpawn = CFG.firstDelay; this.tCheck = 0; this.tFar = 0; this.last = performance.now();
    this.D.battle = null;
    this.coop = this.D.coop = new Coop(this);   // cooperative AI (coop.js): shared targets, ring slots, retreat, boss / big-event reactions
    this.hooks.onRescue = (r, ev) => this.coop.rescue(r, ev);
    this.enc = new Encounters(this);           // spontaneous encounters (encounters.js): rare, one at a time, persisted cooldown
    this.inter = new Interactions(this);       // short cinematic interactions (interactions.js)
    this._wd = setInterval(() => {   // the loop is not updating (story / menu): hide, and after a while release everyone
      const idle = performance.now() - this.last > 800;
      this.group.visible = !idle || this.isActive();
      if (idle && !this.isActive() && performance.now() - this.last > 6000 && this.active.length) this.despawnAll();
    }, 500);
  }

  get battle() { return this.D.battle || (this.D.battle = new Battle(this.host)); }
  get max() { return this.maxOverride ?? MAX_BY_QUALITY[quality.key] ?? 1; }   // maxOverride: bench only

  // ------------------------------------------------------------- lifecycle
  _entry(id) {
    let e = this.pool.get(id);
    if (!e) {
      const ally = new Ally(this.host, id, new THREE.Vector3(0, -500, 0));
      ally.targetOk = RANGED.has(id) ? (e) => foeOk(e) && this.clearShot(ally, e) : foeOk;
      ally.coop = this.coop;
      const routine = new Routine(this.D, ally);
      e = { id, ally, routine, active: false, born: 0, metT: -999, sinceFight: 0 };
      this.pool.set(id, e);
    }
    return e;
  }

  // Line of fire hero -> foe through the city (cached ~0.4 s per pair). Root cause of the flaky hawk / widow benches: their arrows /
  // bolts are real projectiles that burst on the first wall, and Ally.think picks the NEAREST foe within 140 / 60 m without any
  // visibility test, so a hero walled in on another street shot the buildings (25-38 arrows, 0 hits) and, being "in a fight", never resumed
  // the investigate walk that brings it to the foes. Foes without a clear shot are simply not targets -> the routine keeps walking.
  clearShot(a, e) {
    const c = (e._cs ||= {});
    const hit = c[a.id];
    if (hit && this.time - hit.t < 0.4) return hit.ok;
    const W = this.D.world, o = a.hero.weaponPoint ? a.hero.weaponPoint(_c) : _c.set(a.position.x, a.position.y + 1.6, a.position.z);   // the arrow / bolt leaves from here
    _f.set(e.position.x, e.position.y + 1.0, e.position.z).sub(o);
    const d = _f.length();
    let ok = true;
    if (d > 3) { _f.divideScalar(d); ok = W.raycast(o, _f, d - 1.2, 2) === null; }
    c[a.id] = { t: this.time, ok };
    return ok;
  }

  // appear at `pos` (default: a hidden street spot). Returns the entry or null.
  spawn(id, { pos = null, state = null, yaw = 0, near = null } = {}) {
    if (id === 'hulk') return this._spawnHulk(pos, yaw, near);
    const E = this._entry(id);
    if (E.active) return E;
    pos = pos || this._hiddenSpot(id, near);
    if (!pos) return null;
    const a = E.ally, h = a.hero;
    a.hp = a.maxHp; a.hitable = true; a.target = null; a.atk = null; a.air = false; a.vy = 0; a.perched = false; a.shield = null; a.downT = 0; a.mode = 'free'; a.ctl = E.routine;
    h.shieldBack?.(); h.pose = null; h.state = 'ready'; h.speed = 0; h.heading = yaw || Math.random() * 6.283; h.root.rotation.x = 0; h.hurtT = 0;
    a.position.copy(pos);
    E.routine.flying = false; E.routine.fp = null; E.routine.ev = null; E.routine.roof = null; E.routine.cl = null; E.routine.gr = null;
    if (E.routine.sp) { E.routine.sp.reset(); this.group.add(E.routine.sp.root); }
    this.group.add(h.root); h.root.visible = true;
    E.active = true; E.born = this.time; E.metT = -999; E.far = false;
    this.active.push(E);
    this.battle.allies.push(a);
    E.routine.set('patrol');
    E.routine.choose(state);
    return E;
  }

  // ---- the Hulk (src/hulk in `roam` mode): one pooled instance, never next to a large event's Hulk
  get hulkRoam() {
    return this._hr || (this._hr = new HulkRoam(this.D, { scene: this.scene, enemies: this.enemies, fx: this.fx, host: this.host, group: this.group }));
  }
  _spawnHulk(pos, yaw, near = null) {
    if (largeHulkBusy(this.D)) return null;
    const R = this.hulkRoam;
    let E = this.pool.get('hulk');
    if (E?.active) return E;
    pos = pos || this._hiddenSpot('hulk', near);
    if (!pos) return null;
    if (!E) { E = { id: 'hulk', roam: R, ally: R.ally, routine: R.routine, active: false, born: 0, metT: -999, sinceFight: 0 }; this.pool.set('hulk', E); }
    E.active = true; E.born = this.time; E.metT = -999; E.far = false; E.pending = true;
    this.active.push(E);
    const p = pos.clone(), y = yaw || Math.random() * 6.283;
    R.ensure().then((h) => {
      if (!h || !E.active || !E.pending) return;
      E.pending = false;
      if (largeHulkBusy(this.D)) { this.despawn(E); return; }
      R.appear(p, y);
    });
    return E;
  }
  _despawnHulk(E) {
    const i = this.active.indexOf(E);
    if (i >= 0) this.active.splice(i, 1);
    E.active = false; E.pending = false;
    E.roam.vanish();
    this._hulkGone = this.time;
  }

  despawn(E) {
    if (!E.active) return;
    if (E.roam) { this._despawnHulk(E); return; }
    const a = E.ally, h = a.hero, i = this.active.indexOf(E);
    if (i >= 0) this.active.splice(i, 1);
    this.coop.forget(E); E.routine.as = null;
    const b = this.D.battle;
    if (b) { const k = b.allies.indexOf(a); if (k >= 0) b.allies.splice(k, 1); }
    if (a.shield) { a.shield = null; h.shieldBack?.(); }
    h.shieldBack?.();
    h.root.removeFromParent(); E.active = false;
    if (E.routine.sp) { E.routine.sp.reset(); E.routine.sp.root.removeFromParent(); h.spinA = h.flipA = 0; h.j.body.rotation.set(0, 0, 0); h.j.body.position.set(0, 0, 0); }
    E.routine.flying = false; a.target = null; a.atk = null; a.perched = false; a.onLand = null; h.pose = null; h.root.rotation.x = 0;
  }
  despawnAll() { for (const E of this.active.slice()) this.despawn(E); }

  dispose() {
    clearInterval(this._wd);
    this.despawnAll();
    this.enc.dispose(); this.inter.dispose();
    this.coop.dispose();
    this._hr?.free(); this._hr = null;
    for (const E of this.pool.values()) {
      if (E.roam) continue;
      E.ally.dispose(); E.routine.sp?.dispose();
      E.ally.hero.root.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose?.()); });
    }
    this.pool.clear();
    this.D.battle?.dispose(); this.D.battle = null;
    this.host.restore();
    this.group.removeFromParent();
  }

  // ------------------------------------------------------------- spawning
  _hidden(x, y, z) {
    const cam = this.camera, W = this.D.world;
    _c.set(x, y + 1.5, z).sub(cam.position);
    const d = _c.length(); _c.divideScalar(d || 1);
    cam.getWorldDirection(_f);
    if (_c.dot(_f) < 0.2) return true;                     // behind / beside the camera
    return W.raycast(cam.position, _c, d - 3, 4) !== null;  // or behind a building
  }
  _hiddenSpot(id, near = null) {   // `near`: a point of interest (co-op assist): appear 60-150 m from it instead of from the player
    const P = this.D.player.position, W = this.D.world;
    for (let i = 0; i < 14; i++) {
      const c = near ? pickCorner(W, near, 60, 150) : pickCorner(W, P, 95, 190);
      if (c && this._hidden(c.x, c.y, c.z)) return c;
    }
    if (near) { for (let i = 0; i < 10; i++) { const c = pickCorner(W, near, 80, 150); if (c) return c; } }   // an assist must not fail on camera luck: a visible corner far from the event does
    void id;
    return null;
  }
  hulkOk() {
    return (quality.key === 'medium' || quality.key === 'high') && !largeHulkBusy(this.D) && this.time > 150 && this.time - (this._hulkGone ?? -1e9) > 420;
  }
  _pickId() {
    const live = this.D.living?.events || [];
    const crime = live.some((e) => e.spawned && (e.category === 'crime' || e.category === 'pursuit'));
    const rescue = live.some((e) => e.spawned && (e.category === 'rescue' || e.category === 'accident'));
    const w = { cap: 1, thor: 0.7, widow: 1, hawk: 1, spider: 1 };
    if (crime) { w.widow += 0.6; w.cap += 0.5; w.hawk += 0.4; w.spider += 0.7; }
    if (rescue) { w.thor += 0.8; w.cap += 0.5; w.spider += 0.5; }
    // the Hulk: rare, medium / high only, never next to a large event, not twice in a row, long cooldown
    if (this.hulkOk()) w.hulk = crime ? 0.45 : 0.25;
    const cand = [...IDS, ...(w.hulk ? ['hulk'] : [])].filter((i) => !this.pool.get(i)?.active);
    let tot = 0; cand.forEach((i) => (tot += w[i]));
    let r = Math.random() * tot;
    for (const i of cand) if ((r -= w[i]) <= 0) return i;
    return cand[0] || null;
  }

  // ------------------------------------------------------------- frame
  update(dt) {
    this.last = performance.now();
    this.group.visible = true;
    dt = Math.min(dt, 0.1);
    this.time += dt; this.host.cityT += dt;
    const P = this.D.player.position;
    // ---- mutual exclusion: a large event / the Leviathan front owns the (only) Hulk
    if (this._hr && (this._hr.active || this._hr.loading || this._hr.hulk) && largeHulkBusy(this.D)) {
      const E = this.pool.get('hulk');
      if (E?.active) this.despawn(E);
      this._hr.free();
    }
    this.enc.update(dt); this.inter.update(dt);
    // ---- directing (1 Hz)
    if ((this.tCheck -= dt) <= 0) {
      this.tCheck = 1;
      while (this.active.length > this.max) this.despawn(this.active[this.active.length - 1]);
      for (const E of this.active.slice()) {
        if (E.pending) continue;
        const d = flat(E.ally.position, P);
        const a = E.ally;
        const shot = a.target?.alive;
        if ((d > this.cfg.despawnR && !(E.keep && d < 650)) || (this.time - E.born > this.cfg.maxAge && !shot && d > 110 && this._hidden(a.position.x, a.position.y, a.position.z))) this.despawn(E);
        else if (d < this.cfg.metR && this.time - E.metT > this.cfg.metCool && !this.D.player.dead) this._met(E);
      }
      if (this.auto && this.time >= this.nextSpawn && this.active.length < this.max && !this.D.player.dead) {
        const id = this._pickId(), E = id && this.spawn(id);
        this.nextSpawn = this.time + (E ? this.cfg.gapMin + Math.random() * (this.cfg.gapMax - this.cfg.gapMin) : 6);
      }
    }
    if (!this.active.length) { if (this.D.battle) this._battle(dt); return; }
    // ---- LOD: near heroes ride Battle.update, far ones tick at 4 Hz
    const B = this.battle;
    this.tFar += dt;
    const farTick = this.tFar >= 0.25;
    for (const E of this.active) {
      if (E.roam) { if (!E.pending) E.roam.update(dt, this.camera); continue; }
      const a = E.ally, d = flat(a.position, P);
      const far = E.far ? d > this.cfg.nearR : d > this.cfg.farR;
      if (far !== E.far) { E.far = far; const k = B.allies.indexOf(a); if (far && k >= 0) B.allies.splice(k, 1); else if (!far && k < 0) B.allies.push(a); }
      a.hero.root.visible = d < this.cfg.hideR;
      if (!far) a.hero.update(dt);
      E.routine.sp?.fxUpdate(dt);
    }
    this.coop.update(dt, this.active);
    this._battle(dt);
    if (farTick) {
      const g = this.host.gate; g.on = true;
      for (const E of this.active) if (E.far && !E.roam) E.ally.update(this.tFar, B);
      g.on = false; this.tFar = 0;
    }
  }
  _battle(dt) { const g = this.host.gate; g.on = true; this.D.battle.update(dt); g.on = false; }

  _met(E) {
    E.metT = this.time;
    const P = this.D.player.position, st = E.routine.state;
    const kind = st === 'fight' ? 'fight' : st === 'rescue' ? 'rescue' : st === 'rooftop' ? 'rooftop' : 'patrol';
    const pos = { x: E.ally.position.x, z: E.ally.position.z };
    bus.emit('hero:met', { id: E.id, name: NAMES[E.id], kind, region: regionOf(P.x, P.z), pos });
    this.host.bark(E.id, LINES[E.id][kind] || LINES[E.id].patrol, NAMES[E.id].toUpperCase());
  }

  // dev / bench
  snapshot() {
    return this.active.map((E) => E.roam ? { id: 'hulk', st: E.routine.state, base: E.routine.st, x: +E.ally.position.x.toFixed(1), y: +E.ally.position.y.toFixed(1), z: +E.ally.position.z.toFixed(1), far: false, flying: E.roam.hulk?.mode === 'air', perched: false, hp: 1, target: !!E.ally.target?.alive, mode: E.roam.hulk?.mode, pending: !!E.pending } : { id: E.id, st: E.routine.state, base: E.routine.st, x: +E.ally.position.x.toFixed(1), y: +E.ally.position.y.toFixed(1), z: +E.ally.position.z.toFixed(1), far: !!E.far, flying: E.routine.flying, perched: E.ally.perched, hp: E.ally.hp, target: !!E.ally.target?.alive, mode: E.routine.sp?.mode, sp: E.routine.sp?.stats });
  }
}
void groundOk; void _s;

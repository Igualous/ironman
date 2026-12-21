// ---------------------------------------------------------------------------
// HeroForce (W4): the hostile SHIELD-adjacent heroes of the wanted system.
//   level 4  Black Widow + Hawkeye          (heroes_ops.js)
//   level 5  Hulk (hulkfoe.js) + Thor       (heroes_thor.js)
// They reuse the campaign / Free Roam hero pieces (story/ch3 Ally model + Battle,
// src/hulk actor) behind a PRIVATE host whose only "enemy" is a proxy of the
// player, so their bolts / blows damage Iron Man and nothing else; the shared
// enemies.list only ever receives one wrapper per hero (sys.register), through
// which the player can fight them (real hp, extraction instead of death).
// Coordination lives here: blackboard (Widow/Hawk), attack token (Hulk/Thor),
// player status effects (knock, slow, root, HUD jam), entrances, radio lines.
// Dev: window.__GAME__.wanted.heroes
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { Battle } from '../../story/ch3/battle.js';
import { pickCorner, flat, groundOk } from '../heroes/spots.js';
import { findOpenGround } from '../events/crime/ground.js';
import { largeHulkBusy } from '../heroes/hulkroam.js';
import { Widow, Hawk } from './heroes_ops.js';
import { ThorFoe } from './heroes_thor.js';
import { HulkFoeUnit } from './hulkfoe.js';
import { rnd } from './heroes_base.js';

const _f = new THREE.Vector3(), _d = new THREE.Vector3();

const LINES = {
  squad: 'This is Hill. Widow, Hawkeye, you\'re cleared. Bring him down.',
  big: 'Hill to all Avengers-class assets: maximum threat. Hulk, Thor, you are cleared to engage.',
  widow: { enter: 'Widow: Visual on the target. Moving in.', down: 'Widow: I\'m hit. Falling back.', back: 'Widow: Back in position.' },
  hawk: { enter: 'Hawkeye: I have the high ground.', down: 'Hawkeye: Bad angle. Pulling out.', back: 'Hawkeye: Nocked and ready.' },
  hulk: { enter: 'Hulk: SMASH!', down: 'Hulk: ...Hulk leave. For now.', back: 'Hulk: HULK BACK!' },
  thor: { enter: 'Thor: Thou art no match for the thunder, mortal.', down: 'Thor: A worthy foe. We shall meet again.', back: 'Thor: Again!' },
};

export class HeroForce {
  constructor(sys) {
    this.sys = sys;
    const d = sys.deps;
    this.world = d.world; this.player = d.player; this.camera = d.camera; this.scene = d.scene; this.fx = d.fx; this.hud = d.hud; this.enemies = d.enemies;
    this.time = 0; this.built = false;
    this.group = null; this.B = null; this.host = null; this.proxy = null;
    this.U = {};                       // widow, hawk, hulk, thor
    this.bb = { last: { widow: -9, hawk: -9, hulk: -9, thor: -9 }, boomT: -9, boomPos: new THREE.Vector3(), widowEng: -9, callT: -9 };
    this.tok = { owner: null, until: 0 };
    this.eff = { knockT: 0, knockV: new THREE.Vector3(), knockMix: 0, slowT: 0, slowK: 0, rootT: 0, jamT: 0, jammed: false, stunT: 0 };
    this.camFwd = new THREE.Vector3(0, 0, -1);
    this.busy = 0; this.busyT = 0;
    this.dmgWin = { t: 0, sum: 0 };
    this.spawnGap = 0; this.idleT = 0;
    this.shown = new Set();
    this.dmgTaken = 0;
  }

  // ---------------------------------------------------------------- build
  _build() {
    if (this.built) return;
    this.built = true;
    const pl = this.player, me = this;
    this.group = new THREE.Group(); this.group.name = 'wanted-heroes';
    this.scene.add(this.group);
    // the player as the ONLY foe of the private battle
    this.proxy = {
      alive: true, kind: 'player', radius: 1.5, health: 1e9, maxHealth: 1e9,
      position: pl.position, vel: pl.velocity,
      takeDamage: (a, p) => me.hurtPlayer(a, p),
      knock: (dir, power) => { if (power > 0) me.knockPlayer(dir, Math.min(40, power * 0.8), 0.25); },
    };
    this.host = {
      scene: this.scene, world: this.world, fx: this.fx, suit: pl, cityT: 0, audio: null, sfx: null,
      enemies: { list: [this.proxy] },
      cine: { shake: (k) => { pl.shake = Math.max(pl.shake || 0, Math.min(0.5, k * 0.5)); } },
      actor: (h) => { this.group.add(h.root); return h; },
      bark() {},
    };
    this.B = new Battle(this.host);
    this.U.widow = new Widow(this); this.U.hawk = new Hawk(this);
    this.U.thor = new ThorFoe(this); this.U.hulk = new HulkFoeUnit(this);
  }

  line(id, k) { return LINES[id]?.[k] || ''; }
  get list() { return Object.values(this.U); }

  // ----------------------------------------------------- shared queries
  // the units attack only while the pursuit is active (or they saw him in the last seconds)
  engaged() { return this.sys.state === 'active' && !this.player.dead; }
  // where to go: the player when anyone sees him, else the last confirmed position
  known(out = _f) { return this.sys.sinceSeen < 2.5 ? out.copy(this.player.position) : out.copy(this.sys.lastKnown); }
  altitude() { return this.player.position.y - this.world.groundHeight(this.player.position.x, this.player.position.z); }
  flying() { return this.sys.playerFlying(); }
  // is the player looking toward `pos`? (camera forward dot direction)
  facing(pos) { _d.copy(pos).sub(this.camera.position).normalize(); return this.camFwd.dot(_d); }
  proxyFar(pos, r) { return flat(pos, this.player.position) > r; }
  playerBusy() { return this.busy >= 2 || this.time - (this.dmgT ?? -9) < 2; }

  // exclusive firing windows: nobody of the pair fires within 0.6 s of the other
  fireOk(who, other, gap = 0.6) {
    if (this.time - this.bb.last[other] < gap) return false;
    this.bb.last[who] = this.time; return true;
  }
  // L5 attack token: one big attack window at a time, so the player gets openings
  tokenTry(id, dur) {
    const k = this.tok;
    if (k.owner && k.owner !== id && this.time < k.until) return false;
    k.owner = id; k.until = this.time + dur; return true;
  }
  tokenFree(id) { if (this.tok.owner === id) this.tok.until = this.time; }
  playerDown() { const e = this.eff; return (this.player.grounded && this.altitude() < 4) || e.knockT > 0 || e.rootT > 0 || e.stunT > 0; }

  // -------------------------------------------- damage + status on the player
  hurtPlayer(dmg, from, { silent = false } = {}) {
    const pl = this.player;
    if (pl.dead || pl.cineInvuln || dmg <= 0) return;
    // soft cap: never more than ~45 hp per second from the heroes combined (no deletion in one burst)
    const w = this.dmgWin;
    if (this.time - w.t > 1) { w.t = this.time; w.sum = 0; }
    const room = Math.max(0, 45 - w.sum);
    const a = dmg <= room ? dmg : room + (dmg - room) * 0.25;
    w.sum += a;
    pl.takeDamage(a, from);
    this.dmgTaken += a;
    this.dmgT = this.time;
    if (!silent) this.hud?.damageFlash?.();
  }
  knockPlayer(dir, speed, secs = 0.5, down = 0) {
    const e = this.eff, pl = this.player;
    if (pl.dead) return;
    e.knockT = Math.max(e.knockT, secs);
    e.knockV.copy(dir).normalize().multiplyScalar(speed); e.knockV.y += down;
    e.knockMix = 0.85;
    pl.velocity.addScaledVector(dir, speed * 0.5);
    pl.velocity.y += down * 0.5;
    pl.shake = Math.min(1, (pl.shake || 0) + 0.35);
  }
  slowPlayer(k, secs) { this.eff.slowK = Math.max(this.eff.slowK, k); this.eff.slowT = Math.max(this.eff.slowT, secs); }
  rootPlayer(secs) { this.eff.rootT = Math.max(this.eff.rootT, secs); }
  stunPlayer(secs) { this.eff.stunT = Math.max(this.eff.stunT, secs); this.player.shake = Math.min(1, (this.player.shake || 0) + 0.4); this.slowPlayer(5, secs); }
  jamHud(secs) { this.eff.jamT = Math.max(this.eff.jamT, secs); }

  _effects(dt) {
    const e = this.eff, pl = this.player, v = pl.velocity;
    if (e.knockT > 0) {
      e.knockT -= dt;
      if (!pl.dead) { v.lerp(e.knockV, Math.min(1, dt * 6) * e.knockMix); e.knockV.y -= 18 * dt; e.knockV.multiplyScalar(Math.exp(-0.8 * dt)); }
    }
    if (e.slowT > 0) { e.slowT -= dt; v.multiplyScalar(Math.exp(-e.slowK * dt)); if (e.slowT <= 0) e.slowK = 0; }
    if (e.rootT > 0) {
      e.rootT -= dt;
      if (pl.grounded) { v.x = 0; v.z = 0; } else v.multiplyScalar(Math.exp(-4 * dt));
    }
    if (e.stunT > 0) e.stunT -= dt;
    if (e.jamT > 0) { e.jamT -= dt; if (!e.jammed) { e.jammed = true; this.hud?.setJam?.(true); } }
    else if (e.jammed) { e.jammed = false; this.hud?.setJam?.(false); }
  }

  // ------------------------------------------------------------- spawning
  // a free street spot between minD and maxD of the player; front: prefer the camera's field of view
  spot(minD, maxD, { front = false, hidden = false, tries = 14 } = {}) {
    const P = this.player.position, W = this.world;
    for (let i = 0; i < tries; i++) {
      const c = pickCorner(W, P, minD, maxD, 4);
      if (!c) continue;
      _d.copy(c).sub(this.camera.position).setY(0).normalize();
      const dot = this.camFwd.dot(_d);
      if (front && dot < 0.35) continue;
      if (hidden && dot > 0.1 && flat(c, P) < 150) continue;
      return c;
    }
    // sparse intersection grids leave the ring empty (no node 48-90 m away): widen it step by step instead of failing,
    // otherwise the Widow retried forever while Hawkeye (roof spots) spawned fine
    for (let k = 1; k <= 4; k++) {
      const c = pickCorner(W, P, Math.max(20, minD - 14 * k), maxD + 45 * k, 10);
      if (c) return c;
    }
    // no intersection corner at all (outskirts / flying far from the street grid): any open ground at the right range
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2, r = minD + Math.random() * (maxD - minD);
      const g = findOpenGround(W, P.x + Math.cos(a) * r, P.z + Math.sin(a) * r, 1.2, 25, false);
      if (g && g.moved >= 0 && groundOk(W, g.x, g.z)) return new THREE.Vector3(g.x, W.groundHeight(g.x, g.z), g.z);
    }
    return null;
  }
  say(who, kind) {
    const l = LINES[who]?.[kind]; if (l) this.sys.radio?.(l, who === 'widow' ? 'WIDOW' : who === 'hawk' ? 'HAWKEYE' : who.toUpperCase());
  }

  _canSpawn(u) {
    if (this.player.dead || this.sys.state === 'demob' || this.sys.state === 'clear') return false;
    if (this.spawnGap > 0) return false;
    if (u.id === 'hulk' || u.id === 'thor') { if (largeHulkBusy({ enemies: this.enemies, living: this.sys.deps.living })) return false; }
    return true;
  }

  // ---------------------------------------------------------------- frame
  update(dt) {
    dt = Math.min(dt, 0.1);
    const sys = this.sys, b = sys.budget();
    const want = { widow: !!b.widow, hawk: !!b.hawk, hulk: !!b.hulk, thor: !!b.thor };
    const any = want.widow || want.hawk || want.hulk || want.thor;
    if (!this.built) { if (!any) return; this._build(); }
    this.time += dt; this.host.cityT += dt;
    if (this.spawnGap > 0) this.spawnGap -= dt;
    this.camera.getWorldDirection(this.camFwd);
    this.proxy.alive = !this.player.dead;
    this.proxy.position = this.player.position;
    // how busy is the player with the other units (cheap, 2 Hz)
    if ((this.busyT -= dt) <= 0) {
      this.busyT = 0.5; let n = 0;
      const P = this.player.position;
      for (const e of this.enemies.list) if (e.alive && e.wanted && e.wanted.faction !== 'hero' && Math.abs(e.position.x - P.x) < 70 && Math.abs(e.position.z - P.z) < 70) n++;
      this.busy = n;
    }
    if (any && this.sys.level >= 4) this.U.hulk.preload?.();
    for (const u of this.list) {
      if (u.state === 'cool') { u.coolT -= dt; if (u.coolT <= 0) u.state = 'off'; }
      if (u.state === 'off' && want[u.id] && this.time >= (u.retryAt || 0) && this._canSpawn(u)) {
        if (!u.begin()) u.retryAt = this.time + 1.5;
        else {
          this.spawnGap = u.id === 'hulk' ? 2.5 : 4;
          if (!this.shown.has(u.id)) {
            this.shown.add(u.id);
            if (u.id === 'widow') sys.radio?.(LINES.squad, 'HILL');
            if (u.id === 'hulk' || u.id === 'thor') { if (!this.shown.has('big')) { this.shown.add('big'); sys.radio?.(LINES.big, 'HILL'); sys.alert?.('Hulk and Thor have been deployed', 'crit'); } }
          } else this.say(u.id, 'back');
        }
      } else if (u.active && !want[u.id]) u.leave();
      if (u.state !== 'off' && u.state !== 'cool') u.update(dt);
    }
    this._effects(dt);
    this.B.update(dt);
    // idle: a long stretch at level 0 frees the heavy Hulk model
    if (!any && !this.list.some((u) => u.active)) { this.idleT += dt; if (this.idleT > 150) { this.U.hulk.freeModel?.(); this.idleT = 0; } } else this.idleT = 0;
  }

  units(out) {
    if (!this.built) return;
    for (const u of this.list) if (u.active && u.state !== 'exit') out.push({ position: u.pos, label: u.label, type: 'wanted' });
  }

  clear(immediate) {
    if (!this.built) return;
    for (const u of this.list) u.leave(!!immediate);
    if (immediate) {
      this._resetFx();
      for (const z of this.B.bolts) z.on = false;
      this.B.boltMesh.count = 0;
    }
  }
  _resetFx() {
    const e = this.eff;
    e.knockT = e.slowT = e.rootT = e.jamT = e.stunT = 0;
    if (e.jammed) { e.jammed = false; this.hud?.setJam?.(false); }
  }

  dispose() {
    if (!this.built) return;
    this.clear(true);
    for (const u of this.list) u.dispose?.();
    this.B.dispose();
    this.group.removeFromParent();
    this.built = false;
  }

  pending() { return this.built ? this.list.filter((u) => u.state !== 'off' && u.state !== 'cool').length : 0; }
  stats() {
    const o = {};
    if (!this.built) return o;
    for (const u of this.list) o[u.id] = u.active && u.state !== 'exit' ? 1 : 0;
    return o;
  }
  // dev snapshot
  snap() {
    if (!this.built) return null;
    return this.list.map((u) => ({ id: u.id, st: u.state, hp: Math.round(u.hp), x: +u.pos.x.toFixed(0), y: +u.pos.y.toFixed(0), z: +u.pos.z.toFixed(0), sub: u.sub, deaths: u.deaths, ...(u.dbg ? u.dbg() : {}) }));
  }
}
void rnd;

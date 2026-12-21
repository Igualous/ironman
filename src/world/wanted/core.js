// ---------------------------------------------------------------------------
// Wanted system core (Free Roam only). Threat accumulation, five levels, the
// escape state machine, shared line-of-sight / detection, crime hooks on the
// existing damage paths, radio / gunshot helpers and the three unit forces.
// Contract: src/world/wanted/CONTRACT.md.   Dev: window.__GAME__.wanted (.dev)
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { t } from '../../i18n/index.js';
import { CRIME, THRESHOLDS, STREAK, COOL, ESCAPE, SIGHT, scaledBudget, LEVEL_ALERT } from './table.js';
import { WantedUI } from './ui.js';
import { GroundForce } from './ground.js';
import { AirForce } from './air.js';
import { HeroForce } from './heroes.js';

const LOS_BUDGET = 12;          // fresh raycasts per frame
const LOS_TTL = 0.3;            // s
const HIST = 20;
const _eye = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _s = new THREE.Vector3();
const _list = [];

const hashV = (a, b, ca, cb) => {
  let h = Math.imul(Math.floor(a.x / ca) | 0, 73856093) ^ Math.imul(Math.floor(a.y / 4) | 0, 19349663) ^ Math.imul(Math.floor(a.z / ca) | 0, 83492791);
  h = Math.imul(h ^ (Math.floor(b.x / cb) | 0), 2654435761) ^ Math.imul(Math.floor(b.y / 3) | 0, 40503) ^ Math.imul(Math.floor(b.z / cb) | 0, 668265263);
  return h;
};

export function createWanted(deps) {
  if (typeof location !== 'undefined' && /[?&]nowanted\b/.test(location.search)) return null;
  return new Wanted(deps);
}

class Wanted {
  constructor(deps) {
    this.deps = deps;
    const { player, world, quality } = deps;
    this.player = player; this.world = world; this.quality = quality;
    this.ctx = deps.living?.ctx || null;
    this.level = 0; this.threat = 0; this.state = 'clear';
    this.lastKnown = new THREE.Vector3(); this.sinceSeen = 0; this.time = 0;
    this.history = []; this.streak = 0;
    this._hostile = false;
    this.clock = 0; this.stateT = 0; this.stepT = 0; this.lastCrimeT = -1e9; this.lastRadioT = -1e9; this.lastSeenT = -1e9;
    this.hidden = false; this.disposed = false;
    this.listeners = { level: [], state: [], crime: [] };
    this.units = new Set();
    this.los_ = new Map(); this.losUsed = 0; this.losStats = { fresh: 0, hits: 0, over: 0 };
    this._cover = false; this._canyon = false; this._coverT = 0;
    this._mute = 0; this._inUnit = 0; this._blasts = []; this._flyT = -1e9; this._fireT = -1e9; this._shotDangerT = 0;
    this._heroAuto = null; this._busy = false; this._busyT = 0; this._seenTick = 0;
    this._sp = 0; this._budget = {};
    this._errs = new Set();

    this._installHooks();
    this.ui = new WantedUI(this);
    // forces last: their constructors may call back into sys
    if (!this.ctx) console.warn('[wanted] no living-world context (?noevents): ground force disabled');
    this.ground = this.ctx ? this._force('ground', GroundForce) : null;
    this.air = this._force('air', AirForce);
    this.heroes = this._force('heroes', HeroForce);
    this.forces = [this.ground, this.air, this.heroes].filter(Boolean);

    this.dev = {
      setLevel: (n) => this._devLevel(n),
      add: (pts) => { this._addThreat(pts); this._touch(this.player.position); },
      hide: (on = true) => { this.hidden = !!on; if (on) this.sinceSeen = Math.max(this.sinceSeen, ESCAPE.lost); },
      stats: () => this._stats(),
    };
  }

  // true while hostile heroes may be on the field (level >= 4); derived, writes are ignored
  get hostileHeroes() { return this.level >= 4; }
  set hostileHeroes(v) { void v; }

  _force(name, Cls) {
    try { return new Cls(this); } catch (e) { console.error(`[wanted] ${name} force failed`, e); return null; }
  }
  _guard(name, fn) {
    try { return fn(); } catch (e) { if (!this._errs.has(name)) { this._errs.add(name); console.error(`[wanted] ${name}`, e); } }
  }

  // ------------------------------------------------------------------ levels
  _levelFor(th) { let l = 0; for (let i = 1; i < THRESHOLDS.length; i++) if (th >= THRESHOLDS[i]) l = i; return l; }

  _emit(ev, a, b) { for (const f of this.listeners[ev].slice()) { try { f(a, b); } catch (e) { console.error('[wanted] listener', e); } } }
  on(ev, fn) {
    (this.listeners[ev] || (this.listeners[ev] = [])).push(fn);
    return () => { const l = this.listeners[ev]; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
  }

  _setLevel(n, why = 'crime') {
    n = Math.max(0, Math.min(5, n | 0));
    const prev = this.level;
    if (n === prev) return;
    this.level = n;
    if (prev === 0) { this.time = 0; this.stateT = 0; this.stepT = 0; this._busy = true; }
    if (n > prev) {
      audio.wantedUp?.(n);
      const a = LEVEL_ALERT[n];
      if (a) this.alert(a[0], a[1]);
      this.radio(RADIO_UP[n] || RADIO_UP[1], 'DISPATCH', true);
    }
    this._emit('level', n, prev);
    this._heroGate();
    void why;
  }

  _setState(s) {
    if (s === this.state) return;
    const prev = this.state;
    this.state = s; this.stateT = 0;
    if (s === 'demob') { this.stepT = 0; for (const f of this.forces) this._guard('clear', () => f.clear(false)); }
    if (s === 'lost') this.radio('Suspect lost. All units search the last known position.', 'DISPATCH', true);
    else if (s === 'wide') this.radio('Widen the search perimeter.', 'DISPATCH', true);
    else if (s === 'demob') this.radio('Contact timed out. Units, stand down in sequence.', 'DISPATCH', true);
    else if (s === 'active' && (prev === 'lost' || prev === 'search' || prev === 'wide' || prev === 'demob')) this.radio('Suspect is back in sight! Resume pursuit!', 'DISPATCH', true);
    this._emit('state', s, prev);
  }

  _addThreat(pts) {
    this.threat += pts;
    const n = this._levelFor(this.threat);
    if (n > this.level) this._setLevel(n);
  }

  _touch(pos) {   // crime / sighting: refresh position, wake the pursuit
    this.lastKnown.copy(this.player.position);
    this.sinceSeen = 0; this.lastSeenT = this.clock;
    if (pos && !this.player.dead) { /* crime position is informational; the player is the culprit */ }
    if (this.level > 0 && this.state !== 'active') this._setState('active');
  }

  _devLevel(n) {
    n = Math.max(0, Math.min(5, n | 0));
    if (n === 0) { this._finish(true); return; }
    this.threat = THRESHOLDS[n];
    if (this.level !== n) this._setLevel(n, 'dev');
    this._touch();
    this.hidden = false;
  }

  // the pursuit is over: forces demobilise (or vanish when `now`)
  _finish(now = false) {
    this.threat = 0; this.streak = 0; this.stepT = 0;
    const prevLevel = this.level;
    this.level = 0;
    for (const f of this.forces) this._guard('clear', () => f.clear(now));
    this.hidden = false;
    if (prevLevel > 0) this._emit('level', 0, prevLevel);
    this._setState('clear');
    this._heroGate();
    if (now) { this.history.length = 0; this.sinceSeen = 0; }
  }

  reset() {
    this.threat = 0; this.streak = 0; this.stepT = 0; this.stateT = 0; this.time = 0; this.sinceSeen = 0;
    const prevLevel = this.level, prevState = this.state; this.level = 0; this.state = 'clear'; this.hidden = false;
    this.history.length = 0; this.los_.clear(); this._blasts.length = 0; this._busy = false;
    for (const f of this.forces) this._guard('clear', () => f.clear(true));
    if (prevLevel > 0) this._emit('level', 0, prevLevel);
    if (prevState !== 'clear') this._emit('state', 'clear', prevState);
    this._heroGate();
    this.ui.reset();
  }

  // friendly heroes / roaming Hulk must not run alongside hostile ones (level >= 4)
  _heroGate() {
    const hostile = this.level >= 4;
    const H = this.deps.heroes;
    if (hostile === this._hostile) return;
    this._hostile = hostile;
    if (!H) return;
    if (hostile) { this._heroAuto = H.auto; H.auto = false; this._guard('heroes.despawnAll', () => H.despawnAll?.()); }
    else if (this._heroAuto !== null) { H.auto = this._heroAuto; this._heroAuto = null; }
  }

  // ------------------------------------------------------------------ crimes
  _live() { const a = this.deps.active; return !a || a(); }   // crimes only count in Free Roam (not Story / armory / hub)
  _fired() { return this.clock - this._fireT < 5; }            // the player pulled a trigger / used an ability recently
  crime(type, pos, meta) {
    if (this.disposed || this.player.dead || !this._live()) return 0;
    const base = meta?.points ?? CRIME[type];
    if (!(base > 0)) return 0;
    if (this.clock - this.lastCrimeT < STREAK.window) this.streak++; else this.streak = 1;
    this.lastCrimeT = this.clock;
    const mult = Math.min(STREAK.max, 1 + STREAK.step * (this.streak - 1));
    const pts = base * mult;
    this.history.push({ type, t: this.clock, pts, x: pos?.x ?? this.player.position.x, y: pos?.y ?? this.player.position.y, z: pos?.z ?? this.player.position.z });
    if (this.history.length > HIST) this.history.shift();
    this._busy = true;
    this._addThreat(pts);
    this._touch(pos);
    this._emit('crime', type, pts);
    return pts;
  }

  report(unit, sees) {
    if (!sees || this.hidden || this.disposed) return;
    if (this.player.dead || this.player.indoors) return;
    this._seenTick++;
    this.sinceSeen = 0; this.lastSeenT = this.clock;
    this.lastKnown.copy(this.player.position);
    if (this.level > 0 && this.state !== 'active') this._setState('active');
    void unit;
  }

  // a unit found the player somewhere canSee() does not look (e.g. searching the
  // shop the player ran into: src/world/interiors). Same effect as a sighting.
  reveal(pos) {
    if (this.disposed || this.player.dead || this.level <= 0) return;
    this._seenTick++;
    this.sinceSeen = 0; this.lastSeenT = this.clock;
    this.lastKnown.copy(pos || this.player.position);
    if (this.state !== 'active') this._setState('active');
  }

  // ------------------------------------------------------------ detection
  playerFlying() {
    const P = this.player;
    if (P.grounded) return false;
    return P.position.y - this.world.groundHeight(P.position.x, P.position.z) > 6;
  }

  los(a, b, dflt = false) {
    const key = hashV(a, b, 6, 3), now = this.clock;
    const c = this.los_.get(key);
    if (c && now - c.t < LOS_TTL) { this.losStats.hits++; return c.v; }
    if (this.losUsed >= LOS_BUDGET) { this.losStats.over++; return c ? c.v : dflt; }
    this.losUsed++; this.losStats.fresh++;
    const d = a.distanceTo(b), n = Math.max(3, Math.min(18, Math.ceil(d / 9)));
    let v = true;
    for (let i = 1; i < n; i++) { _s.lerpVectors(a, b, i / n); if (this.world.pointInSolid(_s)) { v = false; break; } }
    if (this.los_.size > 600) this.los_.clear();
    this.los_.set(key, { v, t: now });
    return v;
  }

  canSee(from, { range = 160, dir = null, fov = 2.2, air = false } = {}) {
    const P = this.player;
    if (this.hidden || P.dead || P.indoors) return false;
    const px = P.position.x, py = P.position.y, pz = P.position.z;
    const dx = px - from.x, dy = py + 1 - from.y, dz = pz - from.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    let r = range * (0.92 + 0.06 * Math.max(1, this.level));
    if (air) r *= SIGHT.air / 1.2;
    const high = py - this.world.groundHeight(px, pz) > SIGHT.highAlt && P.speed > SIGHT.highSpeed;
    if (high) r *= air ? 0.8 : SIGHT.highMul;
    if (this._cover) r *= air ? SIGHT.coverMul : 0.8;
    else if (this._canyon && air) r *= 0.85;
    if (d2 > r * r) return false;
    const d = Math.sqrt(d2) || 1e-3;
    if (dir && (dx * dir.x + dy * dir.y + dz * dir.z) / d < Math.cos(fov * 0.5)) return false;
    if (this._cover && air && d > 25) return false;
    if (d < 10) return true;
    _eye.set(px, py + 1, pz);
    return this.los(from, _eye);
  }

  _probeCover(dt) {   // under an overhang or inside a narrow canyon: air units struggle (4 Hz)
    this._coverT -= dt;
    if (this._coverT > 0) return;
    this._coverT = 0.25;
    const P = this.player.position, w = this.world;
    const ah = P.y - w.groundHeight(P.x, P.z);
    if (ah > 40 || this.player.indoors) { this._cover = this._canyon = false; return; }
    _a.set(P.x, P.y + 10, P.z); _b.set(P.x, P.y + 26, P.z);
    this._cover = w.pointInSolid(_a) || w.pointInSolid(_b);
    let walls = 0;
    for (const [x, z] of [[14, 0], [-14, 0], [0, 14], [0, -14]]) { _a.set(P.x + x, P.y + 2, P.z + z); if (w.pointInSolid(_a)) walls++; }
    this._canyon = walls >= 2;
  }

  // -------------------------------------------------------------- registry
  register(e, { faction = 'police', kind = 'unit', vehicle = false, label } = {}) {
    e.wanted = { faction, kind, vehicle, sys: this };
    e.noAlly = true;
    if (label) e.label = label;
    const L = this.deps.enemies.list;
    if (!L.includes(e)) L.push(e);
    this.units.add(e);
    e._wDead = false; e._wHitT = -1e9;
    return e;
  }
  unregister(e) {
    const L = this.deps.enemies.list, i = L.indexOf(e);
    if (i >= 0) L.splice(i, 1);
    this.units.delete(e);
    if (e.wanted) e.wanted = null;
    e.noAlly = false;
  }

  // ----------------------------------------------------------- audio / HUD
  shoot(from, dir, speed, dmg, { sound = 'pistol' } = {}) {
    this.deps.enemies.fireShot(from, dir, speed, dmg);
    if (sound) audio.gunshot?.(from, sound);
    if (this.clock - this._shotDangerT > 0.3) { this._shotDangerT = this.clock; this.deps.havoc?.shot?.(from, null); }
  }
  radio(text, who = 'DISPATCH', force = false) {
    if (this.clock - this.lastRadioT < 3 && !force) return false;
    if (this.clock - this.lastRadioT < 1.2) return false;   // even priority lines never stack
    this.lastRadioT = this.clock;
    this.deps.hud?.jarvis?.(t(text), t(who === 'JARVIS' ? 'DISPATCH' : who));
    audio.radio?.();
    return true;
  }
  alert(text, lvl = 'warn') { this.deps.hud?.alert?.(t(text), lvl); }

  budget() {
    const b = scaledBudget(this.level, this.quality?.key, this.level > 0 && (this.playerFlying() || this.clock - this._flyT < 10), this._budget);
    return b;
  }

  searchPoint(i) {
    const wide = this.state === 'wide' || this.state === 'demob';
    const R = wide ? 150 : 55, k = (i * 0.61803398875) % 1;
    const ang = i * 2.39996 + this.lastKnown.x * 0.013;
    const r = R * (0.25 + 0.75 * k);
    const x = this.lastKnown.x + Math.cos(ang) * r, z = this.lastKnown.z + Math.sin(ang) * r;
    return new THREE.Vector3(x, this.world.groundHeight(x, z), z);
  }

  // Radar: every wanted unit is registered in enemies.list (sys.register), and main.js radarMarkers() already
  // draws that list, so adding the force markers again produced duplicates. Single source = enemies.list.
  markers(out) { return out; }

  // ------------------------------------------------------------ crime hooks
  _installHooks() {
    const D = this.deps, self = this;
    const orig = this._orig = {};
    const wrap = (obj, name, fn) => {
      if (!obj || typeof obj[name] !== 'function') return;
      const prev = obj[name];
      const w = function (...args) { return fn.call(this, prev, args); };
      w._wanted = true;
      obj[name] = w;
      orig[`${obj === D.havoc ? 'havoc' : obj === D.enemies ? 'enemies' : 'x'}.${name}`] = { obj, name, prev, w };
    };
    const live = () => !self.disposed;
    const W = D.weapons;
    if (W && typeof W.update === 'function') {
      const pu = W.update; W.update = function (dt, input) { if (input && (input.firePrimary || input.fireSecondary) || W.beamBusy) self._fireT = self.clock; return pu.call(this, dt, input); };
      const ab = W.abilities;
      if (ab && typeof ab.trigger === 'function') { const pt = ab.trigger; ab.trigger = function (...a) { self._fireT = self.clock; return pt.apply(this, a); }; }
    }
    const H = D.havoc;
    wrap(H, 'hit', function (prev, a) { if (live()) self._civHit(a[0], a[3], a[4], 0); return prev.apply(this, a); });
    wrap(H, 'beam', function (prev, a) { if (live()) self._civHit(a[0], a[3] * (a[4] || 0), 0, a[4] || 0); return prev.apply(this, a); });
    wrap(H, 'punch', function (prev, a) { const n = prev.apply(this, a); if (live() && n > 0) self._punch(a[0], a[2]); return n; });
    wrap(H, 'blast', function (prev, a) { const r = prev.apply(this, a); if (live() && !self._inUnit && self.clock > self._mute && a[0]) self._blast(a[0], a[1], a[2]); return r; });
    // traffic: destroyed civilian cars / police cars
    const T = D.traffic;
    if (T) {
      const prevD = T.onDestroyed;
      T.onDestroyed = (v, c) => { prevD?.call(T, v, c); if (live()) self._carDestroyed(v, c); };
      orig.traffic = { prev: prevD, fn: T.onDestroyed };
    }
    // enemies: damage / kills of wanted units
    const E = D.enemies;
    wrap(E, '_damage', function (prev, a) {
      const e = a[0];
      if (!live() || !e || !e.wanted || e.wanted.sys !== self || !e.alive) return prev.apply(this, a);
      const h0 = e.health;
      self._inUnit++;
      let r;
      try { r = prev.apply(this, a); } finally { self._inUnit--; }
      if (!e.alive) self._unitKilled(e);
      else if (h0 - e.health > 0) self._unitHit(e);
      return r;
    });
    const prevKill = E.onKill;
    E.onKill = (e) => { prevKill?.call(E, e); if (live() && e?.wanted?.sys === self) self._unitKilled(e); };
    orig.onKill = { prev: prevKill, fn: E.onKill };
  }

  _uninstallHooks() {
    const D = this.deps, o = this._orig;
    for (const k of Object.keys(o)) {
      const r = o[k];
      if (k === 'traffic') { if (D.traffic?.onDestroyed === r.fn) D.traffic.onDestroyed = r.prev; continue; }
      if (k === 'onKill') { if (D.enemies.onKill === r.fn) D.enemies.onKill = r.prev; continue; }
      if (r.obj[r.name] === r.w) r.obj[r.name] = r.prev;   // else somebody wrapped on top: `disposed` makes our layer a pass-through
    }
  }

  // damage the player did to a civilian car / ped through havoc
  _civHit(h, damage, force, beamDt) {
    if (!h || this.player.dead || !this._live()) return;
    const now = this.clock;
    if (h.kind === 'car') {
      const v = h.v;
      if (!v || v.destroyed) return;
      v._wHitT = now;
      if (v.type === 'police') { if (now - (v._wCT ?? -1e9) > 2) { v._wCT = now; this.crime('attackCop', null); } return; }
      if (now - (v._wCT ?? -1e9) > 2.5) { v._wCT = now; this.crime('damageCiv', null); }
    } else if (h.kind === 'ped') {
      const p = h.p;
      if (!p || p.down > 0) return;
      if (beamDt) {
        p._wBeam = (p._wBeam || 0) + beamDt;
        if (p._wBeam > 0.7 && now - (p._wKT ?? -1e9) > 4) { p._wKT = now; this.crime('killCiv', null); return; }
      }
      if (now - (p._wCT ?? -1e9) < 3) return;
      p._wCT = now;
      this.crime(damage >= 45 || force >= 12 ? 'killCiv' : 'attackCiv', null);
    }
  }

  _punch(pos, strength) {
    if (!this._live()) return;
    const D = this.deps;
    let cars = 0;
    if (D.traffic?.sphere) for (const v of D.traffic.sphere(pos, 1.4, _list)) { if (v.destroyed) continue; v._wHitT = this.clock; cars++; if (v.type === 'police') { if (this.clock - (v._wCT ?? -1e9) > 2) { v._wCT = this.clock; this.crime('attackCop', null); } } else if (this.clock - (v._wCT ?? -1e9) > 2.5) { v._wCT = this.clock; this.crime('damageCiv', null); } }
    for (const p of D.crowd?.peds || []) {
      if (Math.hypot(p.pos.x - pos.x, p.pos.z - pos.z) < 2 && Math.abs(p.pos.y + 1 - pos.y) < 2) {
        if (this.clock - (p._wCT ?? -1e9) > 3) { p._wCT = this.clock; this.crime(strength >= 2 ? 'killCiv' : 'attackCiv', null); }
        break;
      }
    }
    void cars;
  }

  _blast(pos, radius, damage) {
    if (!this._live() || !this._fired()) return;   // blasts nobody on our side fired (NPC wrecks, events, allies) are not the player's crime
    const P = this.player.position;
    if (P.distanceTo(pos) > 70 + radius) return;   // not ours: far from the suit
    const b = { x: pos.x, y: pos.y, z: pos.z, r: radius + 3, t: this.clock };
    this._blasts.push(b); if (this._blasts.length > 8) this._blasts.shift();
    const D = this.deps;
    let car = false;
    if (D.traffic?.sphere) for (const v of D.traffic.sphere(pos, radius, _list)) if (!v.destroyed && v.type !== 'police') { v._wHitT = this.clock; car = true; }
    if (car && this.clock - (this._blastCT ?? -1e9) > 1) { this._blastCT = this.clock; this.crime('damageCiv', pos); }
    let ped = 0;
    const r2 = (radius * 0.8) ** 2;
    for (const p of D.crowd?.peds || []) {
      if (p.down > 0) continue;
      const dx = p.pos.x - pos.x, dy = p.pos.y - pos.y, dz = p.pos.z - pos.z;
      if (dx * dx + dy * dy + dz * dz < r2) { ped++; break; }
    }
    if (ped && this.clock - (this._blastPT ?? -1e9) > 1.5) { this._blastPT = this.clock; this.crime(damage >= 30 ? 'killCiv' : 'attackCiv', pos); }
  }

  _carDestroyed(v, c) {
    if (this.player.dead || !this._live()) return;
    let blame = this.clock - (v._wHitT ?? -1e9) < 8;
    if (!blame && this.clock > this._mute) {
      for (const b of this._blasts) {
        if (this.clock - b.t < 1.6 && Math.hypot(c.x - b.x, c.y - b.y, c.z - b.z) < b.r + 4) { blame = true; break; }
      }
    }
    if (!blame) return;
    this.crime(v.type === 'police' ? 'destroyPolice' : 'destroyCiv', c);
  }

  // forces can silence blast attribution (e.g. a crashing helicopter): sys.noBlame(seconds)
  noBlame(sec = 0.3) { this._mute = Math.max(this._mute, this.clock + sec); }

  _unitHit(e) {
    const now = this.clock;
    if (now - e._wHitT < 1.5 || this.player.dead) return;
    e._wHitT = now;
    this.crime(e.wanted.faction === 'police' ? 'attackCop' : 'attackUnit', e.position);
  }
  _unitKilled(e) {
    if (e._wDead || !e.wanted) return;
    e._wDead = true;
    const w = e.wanted;
    const type = w.faction === 'police' ? (w.vehicle ? 'destroyPolice' : 'killCop') : (w.vehicle ? 'destroyMilitary' : 'killUnit');
    this.crime(type, e.position);
  }

  // ---------------------------------------------------------------- update
  update(dt) {
    if (this.disposed) return;
    dt = Math.min(dt, 0.1);
    this.clock += dt;
    this.losUsed = 0;
    if (this.deps.active && !this.deps.active()) return;
    const P = this.player;
    if (this.level > 0 || this._busy) { if (this.playerFlying()) this._flyT = this.clock; this._probeCover(dt); }

    if (!P.dead) {
      if (this.clock - this.lastCrimeT > STREAK.window) this.streak = 0;
      if (this.level === 0) {
        if (this.threat > 0 && this.clock - this.lastCrimeT > COOL.idle) this.threat = Math.max(0, this.threat - COOL.rate * dt);
      } else {
        this.time += dt; this.stateT += dt; this.sinceSeen += dt;
        this._machine(dt);
      }
    }

    if (this._busy) {
      for (const f of this.forces) this._guard('update', () => f.update(dt));
      if (this.level === 0 && (this._busyT -= dt) <= 0) {   // after a pursuit: keep ticking until every unit has left
        this._busyT = 1;
        let n = 0;
        for (const f of this.forces) { if (f.pending) { n += this._guard('pending', () => f.pending()) || 0; continue; } const s = this._guard('stats', () => f.stats()) || {}; for (const k in s) n += s[k] || 0; }
        if (n === 0) this._busy = false;
      }
    }
    this.ui.update(dt);
  }

  _machine(dt) {
    void dt;
    const L = this.level;
    switch (this.state) {
      case 'clear': this._setState('active'); break;   // level raised from outside
      case 'active':
        if (this.sinceSeen >= ESCAPE.lost) this._setState('lost');
        break;
      case 'lost': if (this.stateT >= ESCAPE.lostHold[L]) this._setState('search'); break;
      case 'search': if (this.stateT >= ESCAPE.search[L]) this._setState('wide'); break;
      case 'wide': if (this.stateT >= ESCAPE.wide[L]) this._setState('demob'); break;
      case 'demob':
        this.stepT += dt;
        if (this.stepT >= ESCAPE.step[L]) {
          this.stepT = 0;
          const nl = L - 1;
          this.threat = THRESHOLDS[nl];
          if (nl <= 0) this._finish(false);
          else { this._setLevel(nl, 'escape'); this.radio('Stand down, level lowered. Hold positions.', 'DISPATCH'); }
        }
        break;
    }
  }

  _stats() {
    const s = { level: this.level, threat: Math.round(this.threat), state: this.state, sinceSeen: +this.sinceSeen.toFixed(1), time: +this.time.toFixed(1), streak: this.streak, hidden: this.hidden, hostileHeroes: this.hostileHeroes, los: { ...this.losStats }, units: this.units.size };
    for (const k of ['ground', 'air', 'heroes']) { const f = this[k]; if (f) s[k] = this._guard('stats', () => f.stats()) || {}; }
    return s;
  }

  dispose() {
    if (this.disposed) return;
    for (const f of this.forces) this._guard('dispose', () => { f.clear(true); f.dispose(); });
    this.disposed = true;
    this._uninstallHooks();
    this.ui.dispose();
  }
}

const RADIO_UP = {
  1: 'All units, suspect is hostile. Pursue and apprehend.',
  2: 'Dispatch: suspect armed and dangerous. Air support requested, set a roadblock.',
  3: 'Military response authorised. Fighters scrambled, SWAT and armour moving in.',
  4: 'S.H.I.E.L.D. has taken command. Agents Romanoff and Barton are inbound.',
  5: 'Maximum threat. All assets. Engage with extreme prejudice.',
};

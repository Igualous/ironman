// ---------------------------------------------------------------------------
// Wanted system — AIR FORCE (W3). Police/attack/troop/SHIELD helis, recon plane, fighter jets, combat drones.
// Driven by sys.budget(); registered through sys.register so the player can lock on / shoot / is credited a crime.
// Behaviours live in air_heli.js (helis + troop LZ), air_jet.js (flight model + dogfight + recon), air_drone.js.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { ENV } from '../../shared.js';
import { buildAirKit, disposeAirKit, makeAirHeli, makeJet, makeRecon, makeQuad, makeMissile } from './aircraft.js';
import { rnd, clamp, flat, V, separation } from './air_util.js';
import { heliThink, heliMove, heliSpawnInit, heliCrash } from './air_heli.js';
import { jetThink, jetMove, jetSpawnInit, reconThink, flyCrash } from './air_jet.js';
import { droneThink, droneMove, droneSpawnInit } from './air_drone.js';

// type → config. budget key, hp, label, faction, registered kind, hit radius
export const CFG = {
  police: { key: 'policeHeli', hp: 250, label: 'POLICE HELI', faction: 'police', kind: 'heli', radius: 6.5, far: 900, em: 'heli' },
  attack: { key: 'attackHeli', hp: 420, label: 'ATTACK HELI', faction: 'military', kind: 'heli', radius: 6.8, far: 900, em: 'heli' },
  troop: { key: 'troopHeli', hp: 380, label: 'TROOP HELI', faction: 'military', kind: 'heli', radius: 6.8, far: 900, em: 'heli' },
  shield: { key: 'shieldHeli', hp: 400, label: 'SHIELD GUNSHIP', faction: 'shield', kind: 'heli', radius: 6.8, far: 900, em: 'heli' },
  recon: { key: 'recon', hp: 300, label: 'RECON PLANE', faction: 'military', kind: 'plane', radius: 9, far: 1800, em: 'jet' },
  jet: { key: 'jets', hp: 200, label: 'FIGHTER JET', faction: 'military', kind: 'jet', radius: 6, far: 1900, em: 'jet' },
  drone: { key: 'drones', hp: 45, label: 'COMBAT DRONE', faction: 'military', kind: 'airdrone', radius: 2.1, far: 700, em: null },
};
const ORDER = ['police', 'attack', 'troop', 'shield', 'recon', 'jet', 'drone'];
const _d = new THREE.Vector3(), _c = new THREE.Vector3(), _f = new THREE.Vector3(0, 0, -1), _a = new THREE.Vector3(), _w = new THREE.Vector3();

export class AirForce {
  constructor(sys) {
    this.sys = sys;
    const d = sys.deps;
    this.deps = d; this.scene = d.scene; this.world = d.world; this.player = d.player; this.enemies = d.enemies; this.fx = d.fx; this.hud = d.hud; this.camera = d.camera; this.havoc = d.havoc;
    this.P = this.player.position;
    this.K = buildAirKit();
    this.list = []; this.pool = {}; this.t = 0; this.tokens = []; this.spawnT = 3; this.flyT = 0; this.nid = 1; this.night = 0;
    this.aim = new THREE.Vector3(0, 0, -1); this.aimOk = false; this.camF = new THREE.Vector3(0, 0, -1);
    this.cool = { troop: 0 }; this.drops = 0; this.said = {}; this.audioT = 0; this.cullT = 0; this.sepT = 0;
    this.mis = [];
    for (let i = 0; i < 8; i++) { const g = makeMissile(this.K.pk); g.visible = false; this.scene.add(g); this.mis.push({ g, live: false, v: V(), life: 0, dmg: 20, turn: 1, spd: 60, owner: null, smoke: 0 }); }
    this._off = [sys.on?.('state', (s) => { if (s === 'clear') { this.said = {}; this.drops = 0; } })];
  }

  // ------------------------------------------------------------------ public interface
  units(out) { for (const u of this.list) if (u.alive) out.push({ position: u.pos, label: u.cfg.label, type: 'wanted' }); }
  pending() { return this.list.length; }
  stats() { const o = {}; for (const k of ORDER) o[CFG[k].key] = 0; for (const u of this.list) if (u.alive) o[u.cfg.key]++; return o; }
  clear(immediate) {
    if (immediate) { for (const u of [...this.list]) this.free(u); for (const m of this.mis) { m.live = false; m.g.visible = false; } this.tokens.length = 0; return; }
    for (const u of this.list) this.leave(u);
  }
  dispose() {
    this.clear(true);
    for (const off of this._off) off?.();
    for (const m of this.mis) { this.scene.remove(m.g); }
    for (const arr of Object.values(this.pool)) for (const m of arr) this.scene.remove(m.group);
    this.pool = {};
    disposeAirKit(this.K);
  }

  // ------------------------------------------------------------------ helpers used by behaviours
  now() { return this.t; }
  // shooter token: at most 2 aircraft firing at once; returns true if `u` may fire for `dur` seconds
  token(u, dur) {
    const tk = this.tokens;
    for (let i = tk.length - 1; i >= 0; i--) if (tk[i].until < this.t || !tk[i].u.alive) tk.splice(i, 1);
    const mine = tk.find((x) => x.u === u);
    if (mine) { mine.until = Math.max(mine.until, this.t + dur); return true; }
    if (tk.length >= 2) return false;
    tk.push({ u, until: this.t + dur }); return true;
  }
  tokenFree(u) { const i = this.tokens.findIndex((x) => x.u === u); if (i >= 0) this.tokens.splice(i, 1); }
  jetRun() { for (const u of this.list) if (u.type === 'jet' && u.alive && u.run) return true; return false; }
  hurt(n, from) {
    const P = this.player; if (P.dead) return;
    P.takeDamage(n, from); this.hud.damageFlash?.(); P.shake = Math.min(1, (P.shake || 0) + 0.35);
  }
  say(key, text, who) { if (this.said[key] && this.t - this.said[key] < 25) return; this.said[key] = this.t; this.sys.radio?.(text, who); }
  // homing missile / rocket from the pool
  fireMissile(u, from, v0, o = {}) {
    const m = this.mis.find((q) => !q.live); if (!m) return false;
    m.live = true; m.life = o.life ?? 8; m.dmg = o.dmg ?? 22; m.turn = o.turn ?? 0.8; m.spd = o.spd ?? 60; m.acc = o.acc ?? 25; m.owner = u; m.smoke = 0;
    m.g.visible = true; m.g.position.copy(from); m.v.copy(v0); m.g.scale.setScalar(o.size ?? 1);
    m.g.quaternion.setFromUnitVectors(_f, _d.copy(v0).normalize());
    audio.missileWhoosh?.(); return true;
  }
  // is the player's reticle on this unit? (evasive jink trigger)
  aimedAt(u, cosT = 0.987, maxD = 650) {
    if (!this.aimOk) return false;
    _d.subVectors(u.pos, this.P); const d = _d.length(); if (d > maxD || d < 8) return false;
    return _d.dot(this.aim) / d > cosT;
  }
  sep(u, out, R, k) { return separation(this.list, u, out, R, k); }

  // ------------------------------------------------------------------ model pool
  model(type) {
    const p = this.pool[type]; if (p?.length) { const m = p.pop(); m.group.visible = true; return m; }
    if (type === 'jet') return makeJet(this.K);
    if (type === 'recon') return makeRecon(this.K);
    if (type === 'drone') return makeQuad(this.K);
    const h = makeAirHeli(this.K, type); h.group.rotation.order = 'YXZ'; return h;
  }
  giveBack(u) {
    const m = u.m; u.m = null; if (!m) return;
    this.scene.remove(m.group); m.group.visible = false; m.group.rotation.set(0, 0, 0); m.group.quaternion.identity();
    if (m.cone) { m.cone.visible = false; m.pool.visible = false; this.scene.remove(m.pool); }
    (this.pool[u.type] ||= []).push(m);
  }

  // ------------------------------------------------------------------ spawn / release
  spawnPos(type, out) {
    const P = this.P, cam = this.camera; cam.getWorldDirection(_c);
    const base = Math.atan2(_c.z, _c.x) + Math.PI + rnd(-0.9, 0.9);
    const dist = type === 'jet' ? rnd(1300, 1800) : type === 'recon' ? rnd(1000, 1400) : type === 'drone' ? rnd(320, 450) : rnd(560, 800);
    const x = P.x + Math.cos(base) * dist, z = P.z + Math.sin(base) * dist, g = this.world.groundHeight(x, z);
    let y;
    if (type === 'jet') y = Math.max(g + 170, P.y + 60);
    else if (type === 'recon') y = g + 340;
    else if (type === 'drone') y = Math.max(g + 50, P.y + 20);
    else y = Math.max(g + 85, P.y + 35);
    return out.set(x, y, z);
  }
  spawn(type, at) {
    const cfg = CFG[type], m = this.model(type), g = m.group;
    const pos = at ? at.clone() : this.spawnPos(type, V());
    g.position.copy(pos); this.scene.add(g); if (m.pool) this.scene.add(m.pool);
    const u = {
      id: this.nid++, type, cfg, m, group: g, pos: g.position, vel: V(), fw: V(0, 0, -1), alive: true, leaving: false, st: 'in', born: this.t,
      goal: pos.clone(), gspd: 40, look: null, light: V(), lightOn: false, seesT: 9, senseT: rnd(0, 0.3), thinkT: 0, accDt: 0, jink: 0, jinkCD: rnd(1, 3), jinkV: V(), sepV: V(),
      floorY: 0, aggr: 0, ang: rnd(0, 6.28), dir: Math.random() < 0.5 ? 1 : -1, rad: rnd(75, 110), em: null, smokeT: 0, dist: 1e9, fireT: rnd(2, 4), agil: 1.4, e: null, spin: 0,
    };
    const e = { kind: cfg.kind, label: cfg.label, group: g, alive: true, health: cfg.hp, maxHealth: cfg.hp, radius: cfg.radius, position: g.position, u };
    e.takeDamage = (amt, hit) => this.enemies._damage(e, amt, hit);
    e.onDeath = () => this.down(u);
    u.e = e;
    this.sys.register(e, { faction: cfg.faction, kind: cfg.kind, vehicle: true, label: cfg.label });
    this.list.push(u);
    if (type === 'jet') jetSpawnInit(this, u); else if (type === 'recon') jetSpawnInit(this, u); else if (type === 'drone') droneSpawnInit(this, u); else heliSpawnInit(this, u);
    return u;
  }
  leave(u) { if (u.alive && !u.leaving) { u.leaving = true; u.prevSt = u.st; u.st = 'leave'; this.tokenFree(u); } }
  free(u) {
    const i = this.list.indexOf(u); if (i >= 0) this.list.splice(i, 1);
    u.alive = false; u.e.alive = false; this.tokenFree(u);
    this.sys.unregister(u.e);
    u.em?.stop?.(); u.em = null; this.giveBack(u);
  }
  // shot down (called by enemies._damage → e.onDeath after the generic explosion)
  down(u) {
    u.alive = false; u.st = 'crash'; this.tokenFree(u);
    u.cv = { vy: Math.min(-2, u.vel.y), spin: rnd(2, 4) * u.dir, t: 0 };
    if (u.m.cone) { u.m.cone.visible = false; u.m.pool.visible = false; }
    this.hud.alert?.(u.type === 'jet' ? 'FIGHTER DOWN' : u.type === 'drone' ? 'DRONE DOWN' : 'AIRCRAFT DOWN', 'warn', 1.6);
    if (u.type !== 'drone') this.say('down', 'Bird down! Bird down!', 'AIR');
    for (const o of this.list) {   // the others get angrier and spread out
      if (o === u || !o.alive || o.type === 'drone') continue;
      o.aggr = Math.min(2, o.aggr + 0.6); o.ang += rnd(-1.6, 1.6); o.fireT = Math.min(o.fireT, 1.2); o.jink = Math.max(o.jink, 0.8);
      o.jinkV.set(rnd(-1, 1), rnd(-0.3, 0.6), rnd(-1, 1)).normalize().multiplyScalar(26);
    }
  }
  crashTick(u, dt) {
    u.accDt = 0;
    if (u.type === 'jet' || u.type === 'recon') flyCrash(this, u, dt); else heliCrash(this, u, dt);
  }
  impact(u, big) {
    const p = u.pos, fx = this.fx, P = this.P;
    this.sys.noBlame?.(0.5);
    fx.explosion(p.clone(), big ? 3.8 : 2.4, true); fx.debris?.(p.clone(), 2); audio.explosion?.(true, p);
    this.sys.noBlame?.(0.5); this.havoc?.blast(p.clone(), big ? 26 : 20, 110, 24);
    this.player.shake = Math.max(this.player.shake || 0, 0.6 * Math.max(0, 1 - flat(p, P) / 220));
    this.free(u);
  }

  // ------------------------------------------------------------------ frame update
  update(dt) {
    const sys = this.sys, st = sys.state;
    if (!this.list.length && (st === 'clear' || st === 'demob')) { this.flyT = 0; this.missiles?.(Math.min(dt, 0.1)); return; }
    dt = Math.min(dt, 0.1); this.t += dt;
    const P = this.P, player = this.player;
    this.night = ENV.uNight?.value ?? 0;
    this.K.M.cone.opacity = 0.06 + 0.11 * this.night; this.K.M.pool.opacity = 0.08 + 0.2 * this.night;
    this.camera.getWorldDirection(this.camF);
    this.aimOk = !player.dead && !!player.aimDirection; if (this.aimOk) player.aimDirection(this.aim);
    if (sys.playerFlying?.()) this.flyT = 8; else this.flyT = Math.max(0, this.flyT - dt);

    this.manage(dt, st);

    for (let i = this.list.length - 1; i >= 0; i--) {
      const u = this.list[i];
      if (u.st === 'crash') { this.crashTick(u, dt); continue; }
      u.dist = Math.hypot(u.pos.x - P.x, u.pos.z - P.z);
      u.accDt += dt; u.thinkT -= dt;
      const t = u.type;
      if (t === 'jet' || t === 'recon') {
        // flight model integrates every frame (turn limits); decisions each frame for jets, reduced for far recon
        if (t === 'jet') jetThink(this, u, dt); else if (u.thinkT <= 0) { u.thinkT = u.dist > 700 ? 0.25 : 0.08; reconThink(this, u, u.accDt); u.accDt = 0; }
        jetMove(this, u, dt);
      } else if (t === 'drone') {
        if (u.thinkT <= 0) { u.thinkT = u.dist > 250 ? 0.2 : 0.06; droneThink(this, u, u.accDt); u.accDt = 0; }
        droneMove(this, u, dt);
      } else {
        if (u.thinkT <= 0) { u.thinkT = u.dist > 250 ? 0.15 : 0.05; heliThink(this, u, u.accDt); u.accDt = 0; }
        heliMove(this, u, dt);
      }
      this.cullCheck(u);
    }
    this.missiles(dt);
    this.audioT -= dt; if (this.audioT <= 0) { this.audioT = 0.4; this.audio(); }
  }

  // spawn toward the budget, send extras away
  manage(dt, st) {
    const sys = this.sys, B = sys.budget?.() || {};
    const off = st === 'clear' || st === 'demob';
    const searching = st === 'lost' || st === 'search' || st === 'wide';
    const des = {};
    for (const t of ORDER) des[t] = off ? 0 : (B[CFG[t].key] | 0);
    des.jet = off || searching || this.flyT <= 0 ? 0 : des.jet;
    if (searching) des.drone = Math.min(des.drone, 2);
    if (this.cool.troop > 0) this.cool.troop -= dt;
    const act = {}; for (const t of ORDER) act[t] = 0;
    for (const u of this.list) if (u.alive && !u.leaving) act[u.type]++;
    // send extras away (one per call, farthest first)
    this.cullT -= dt;
    if (this.cullT <= 0) {
      this.cullT = 1;
      for (const t of ORDER) if (act[t] > des[t]) {
        let best = null; for (const u of this.list) if (u.type === t && u.alive && !u.leaving && (!best || u.dist > best.dist)) best = u;
        if (best) this.leave(best);
      }
    }
    if (off) { for (const u of this.list) if (u.alive) this.leave(u); return; }
    this.spawnT -= dt;
    if (this.spawnT > 0) return;
    for (const t of ORDER) {
      if (act[t] >= des[t]) continue;
      if (t === 'troop' && (this.cool.troop > 0 || this.drops >= 3)) continue;
      if (t === 'jet') {   // jets come in pairs, a few seconds apart from the rest
        const at = this.spawnPos('jet', V()), n = Math.min(2, des.jet - act.jet);
        for (let i = 0; i < n; i++) { const u = this.spawn('jet', _a.copy(at).add(_w.set(i * 90 - 45, i * 14, i * 70))); u.slot = i; }
        this.spawnT = 6; return;
      }
      if (t === 'drone') {
        const n = Math.min(4, des.drone - act.drone), at = this.spawnPos('drone', V());
        for (let i = 0; i < n; i++) { const u = this.spawn('drone', _a.copy(at).add(_w.set(rnd(-12, 12), rnd(-3, 6), rnd(-12, 12)))); u.slot = act.drone + i; }
        this.spawnT = 5; return;
      }
      const u = this.spawn(t);
      if (t === 'troop') { this.cool.troop = 40; }
      if (t === 'police' && !this.said.police) { this.sys.radio?.('Air One is up, vectoring to the pursuit.', 'AIR ONE'); this.said.police = this.t; }
      this.spawnT = 3.5; return;
    }
  }
  cullCheck(u) {
    if (!u.alive) return;
    const far = u.cfg.far;
    if (u.dist > far * 2.2) return this.free(u);
    if (u.leaving) {
      if (u.dist > far) return this.free(u);
      if (u.dist > 450 && _d.set(u.pos.x - this.P.x, 0, u.pos.z - this.P.z).normalize().dot(this.camF) < 0.1) this.free(u);
    }
  }

  // ------------------------------------------------------------------ missiles / rockets
  missiles(dt) {
    const P = this.P;
    for (const m of this.mis) {
      if (!m.live) continue;
      m.life -= dt;
      const pos = m.g.position;
      _d.set(P.x, P.y + 0.6, P.z).sub(pos); const d = _d.length(); _d.divideScalar(d || 1);
      // angle-limited homing: slow turn, so sharp turns / boost break the lock
      _w.copy(m.v).normalize();
      const ang = Math.acos(clamp(_w.dot(_d), -1, 1)), step = Math.min(ang, m.turn * dt);
      if (ang > 1e-4 && !this.player.dead) { _a.crossVectors(_w, _d); if (_a.lengthSq() > 1e-8) { _a.normalize(); _w.applyAxisAngle(_a, step); } }
      const spd = Math.min(m.spd, m.v.length() + m.acc * dt);
      m.v.copy(_w).multiplyScalar(spd);
      pos.addScaledVector(m.v, dt); m.g.quaternion.setFromUnitVectors(_f, _w);
      m.smoke -= dt; if (m.smoke <= 0) { m.smoke = 0.05; this.fx.smoke?.(pos.clone(), _a.set(0, 0.4, 0), 0.8, 0.28, 0.05); }
      const hit = d < 5 && !this.player.dead, wall = this.world.pointInSolid(pos), gr = pos.y < this.world.groundHeight(pos.x, pos.z) + 0.3;
      if (hit || wall || gr || m.life <= 0) {
        this.sys.noBlame?.(0.5); this.fx.explosion(pos.clone(), 1.8, false); audio.explosion?.(false, pos);
        if (hit) this.hurt(m.dmg, pos); else if (d < 10) this.hurt(Math.round(m.dmg * 0.35), pos);
        if (wall || gr) { this.sys.noBlame?.(0.5); this.havoc?.blast(pos.clone(), 6, 30, 10); }
        m.live = false; m.g.visible = false;
      }
    }
  }

  // ------------------------------------------------------------------ audio: only the nearest few units get an emitter
  audio() {
    if (!audio.ctx) return;
    const cand = this.list.filter((u) => u.cfg.em && u.dist < (u.cfg.em === 'jet' ? 300 : 180)).sort((a, b) => a.dist - b.dist);
    for (let i = 0; i < this.list.length; i++) { const u = this.list[i]; if (u.em && !cand.slice(0, 2).includes(u)) { u.em.stop?.(); u.em = null; } }
    for (const u of cand.slice(0, 2)) {
      if (u.em) continue;
      let em = null;
      if (u.cfg.em === 'jet') { em = audio.createEmitter('jet'); if (em && !em.nodes?.length) { em.stop?.(); em = audio.createEmitter('engine'); if (em) em.engine = true; } }
      else em = audio.createEmitter(u.cfg.em);
      u.em = em;
    }
  }
  sound(u) {
    if (!u.em) return;
    if (u.em.engine) u.em.set(u.pos, 2.2, clamp(0.6 + ((u.spd || 100) - 80) / 120, 0.4, 1.5));
    else u.em.set(u.pos, 1, clamp(((u.spd || 100) - 80) / 120, 0, 1.2));
  }
}

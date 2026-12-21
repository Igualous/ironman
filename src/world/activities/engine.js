// ---------------------------------------------------------------------------
// Activity engine: gate runs (races, gymkhanas, flight tests), target tests
// and combat arenas. Visuals are 3 instanced meshes (rings, pads, starts) and
// only the gates of the ACTIVE run (or starts within 900 m) are shown.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { bus } from '../bus.js';
import { markerClass } from '../events/registry.js';
import { actSave } from './save.js';
import { buildDefs } from './defs.js';
import { fmtTime } from './ui.js';

const MEDALS = ['gold', 'silver', 'bronze'];
const COL = { next: 0xffc857, up: 0x4fc7e8, hold: 0xc79bff, pad: 0x5dffa8, start: 0x6fe3ff };
const RING = new THREE.TorusGeometry(1, 0.055, 6, 40);
const PAD = new THREE.CylinderGeometry(1, 1, 0.25, 32, 1, true);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color(), _e = new THREE.Euler();
const mat = () => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
const hid = new THREE.Matrix4().makeScale(0, 0, 0);
const ACT_TXT = { sprint: 'SPRINT above 150 m/s', dive: 'DIVE steeply for a second', brake: 'BRAKE hard to a stop', turn: 'HARD TURN 150 degrees', climb: 'CLIMB steeply for a second', spin: 'SPIN a full circle' };

export class ActEngine {
  constructor({ scene, world, player, enemies, hud, ui, sink }) {
    Object.assign(this, { scene, world, player, enemies, hud, ui, sink });
    this.defs = buildDefs(world);
    this.byId = new Map(this.defs.map((d) => [d.id, d]));
    this.rings = new THREE.InstancedMesh(RING, mat(), 72); this.rings.frustumCulled = false;
    this.pads = new THREE.InstancedMesh(PAD, mat(), 8); this.pads.frustumCulled = false;
    this.starts = new THREE.InstancedMesh(RING, mat(), this.defs.length); this.starts.frustumCulled = false;
    for (const m of [this.rings, this.pads, this.starts]) { m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.renderOrder = 6; scene.add(m); }
    this.ghostMesh = new THREE.Mesh(new THREE.SphereGeometry(1.2, 10, 8), new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.45, depthWrite: false, fog: false }));
    this.ghostMesh.visible = false; scene.add(this.ghostMesh);
    this.run = null; this.cool = 0; this._acc = 0; this._nearStarts = []; this._mk = [];
    this.last = null; this.clock = 0;
    this.actTrack = { v0: 0, head: 0, hAcc: 0, hT: 0, spin: 0, spinT: 0, sT: 0 };
  }

  rec(id) { return actSave.data.records[id]; }
  medalOf(d, v) { if (d.kind === 'arena') return null; for (let i = 0; i < 3; i++) if (v <= d.par[i]) return MEDALS[i]; return null; }

  // ------------------------------------------------------------------ starts
  _refreshStarts() {
    const p = this.player.position, list = this._nearStarts; list.length = 0;
    let n = 0;
    for (let i = 0; i < this.defs.length; i++) {
      const d = this.defs[i], s = d.start, dist = Math.hypot(s.x - p.x, s.z - p.z);
      d._dist = dist;
      if (dist < 900) {
        _p.set(s.x, s.y, s.z);
        const ys = s.r * 0.9;
        _m.compose(_p, _q.setFromEuler(_e.set(0, d.kind === 'arena' ? 0 : (i * 0.7), 0)), _s.set(ys, ys, ys));
        if (d.kind === 'arena' || d.kind === 'tgt' || d.group === 'test') _m.compose(_p, _q.setFromEuler(_e.set(Math.PI / 2, 0, 0)), _s.set(ys, ys, ys));
        this.starts.setMatrixAt(n, _m);
        const done = this.rec(d.id)?.medal;
        this.starts.setColorAt(n, _c.set(done === 'gold' ? 0xffd24a : done ? 0xd6e2ee : COL.start));
        n++;
      }
      if (dist < 1500) list.push(d);
    }
    this.starts.count = this.run ? 0 : n;
    this.starts.instanceMatrix.needsUpdate = true;
    if (this.starts.instanceColor) this.starts.instanceColor.needsUpdate = true;
    list.sort((a, b) => a._dist - b._dist);
  }
  markers(out) {
    if (this.run) {
      const g = this.run.gates[this.run.idx];
      if (g && g.type !== 'act') { const m = this._mk[0] ||= { position: new THREE.Vector3(), label: '', type: markerClass('challenge') }; m.position.set(g.x, g.y, g.z); m.label = `${this.run.def.name} ${this.run.idx + 1}/${this.run.gates.length}`; out.push(m); }
      return out;
    }
    for (let i = 0; i < Math.min(3, this._nearStarts.length); i++) {
      const d = this._nearStarts[i]; const m = this._mk[i] ||= { position: new THREE.Vector3(), label: '', type: markerClass('challenge') };
      m.position.set(d.start.x, d.start.y, d.start.z); m.label = d.name; out.push(m);
    }
    return out;
  }

  // ------------------------------------------------------------------ run control
  start(id, force = false) {
    const d = this.byId.get(id); if (!d || this.run) return false;
    const run = { def: d, t: 0, idx: 0, state: 'go', cd: force ? 0 : 1.2, hold: 0, splits: [], ghost: [], gAcc: 0, dmg: 0, hpLast: this.player.health, kills: 0, combo: 0, comboMax: 0, lastKill: -9, wave: -1, enemies: [], acted: 0, passDt: 0, padT: 0 };
    run.gates = (d.gates || []).map((g) => ({ ...g, ok: false, fixed: false }));
    for (const g of run.gates) if (g.roof) g.y = this.world.supportHeight(g.x, g.z) + 0.3;
    if (d.kind === 'tgt') this._spawnTargets(run);
    if (d.kind === 'arena') { run.state = 'wait'; run.cd = 2.2; run.total = d.waves.reduce((a, b) => a + b, 0); }
    this.run = run; this.cool = 0;
    this.actTrack.v0 = this.player.speed; this.actTrack.head = Math.atan2(this.player.velocity.x, this.player.velocity.z); this.actTrack.hT = 0; this.actTrack.spin = 0; this.actTrack.sT = 0;
    const gh = this.rec(id)?.ghost; run.ghostRec = gh?.length ? gh : null;
    this.ghostMesh.visible = !!run.ghostRec;
    this.ui.showRun(true); this._drawGates();
    this.ui.toast(d.group === 'race' ? 'RACE STARTED' : 'ACTIVITY STARTED', d.name, d.kind === 'arena' ? 'Defeat every wave' : d.kind === 'tgt' ? 'Destroy every target' : 'Clear every gate');
    audio.checkpoint?.();
    bus.emit('activity:start', { id });
    return true;
  }
  abort(why = 'ABORTED') {
    const r = this.run; if (!r) return;
    this._cleanup(r);
    this.ui.toast(why, r.def.name, '', '#ff7a6a');
    this.run = null; this.cool = 3; this._hideAll();
    bus.emit('activity:abort', { id: r.def.id, why });
  }
  _hideAll() { this.rings.count = 0; this.pads.count = 0; this.ghostMesh.visible = false; this.ui.showRun(false); this.ui.nearby(null); }
  _cleanup(r) {
    for (const e of r.enemies) if (e.alive) { e.__abort = true; e.takeDamage(1e9, e.position.clone()); }
    r.enemies.length = 0;
  }

  // ------------------------------------------------------------------ visuals
  _drawGates() {
    const r = this.run; if (!r) return;
    let nr = 0, np = 0;
    const end = Math.min(r.gates.length, r.idx + 7);
    for (let i = r.idx; i < end; i++) {
      const g = r.gates[i];
      if (g.type === 'act') break;
      const nx = r.gates[i + 1] && r.gates[i + 1].type !== 'act' ? r.gates[i + 1] : null;
      _p.set(g.x, g.y, g.z);
      const first = i === r.idx;
      if (g.type === 'pad') {
        _m.compose(_p, _q.identity(), _s.set(g.r, 6, g.r)); this.pads.setMatrixAt(np, _m); this.pads.setColorAt(np, _c.set(COL.pad)); np++;
        _m.compose(_p, _q.setFromEuler(_e.set(Math.PI / 2, 0, 0)), _s.set(g.r, g.r, g.r)); this.rings.setMatrixAt(nr, _m); this.rings.setColorAt(nr, _c.set(COL.pad)); nr++;
        continue;
      }
      const to = nx ? _s.set(nx.x - g.x, nx.y - g.y, nx.z - g.z) : (i > 0 && r.gates[i - 1].type !== 'act' ? _s.set(g.x - r.gates[i - 1].x, g.y - r.gates[i - 1].y, g.z - r.gates[i - 1].z) : _s.set(0, 0, 1));
      _m.lookAt(_p, _p.clone().add(to), _p.set(0, 1, 0)); _q.setFromRotationMatrix(_m);
      _p.set(g.x, g.y, g.z);
      const k = first ? 1 : 0.8 - (i - r.idx) * 0.02;
      _m.compose(_p, _q, _s.set(g.r * k, g.r * k, g.r * k));
      this.rings.setMatrixAt(nr, _m);
      this.rings.setColorAt(nr, _c.set(g.type === 'hold' ? COL.hold : first ? COL.next : COL.up).multiplyScalar(first ? 1 : 0.55));
      nr++;
    }
    this.rings.count = nr; this.pads.count = np;
    for (const m of [this.rings, this.pads]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
  }

  // make sure upcoming gates are not buried in a (streamed-in) building
  _fixGate(g) {
    if (g.fixed || g.type === 'pad' || g.type === 'act') return;
    const w = this.world, gy = w.groundHeight(g.x, g.z);
    if (g.y < gy + 3) g.y = gy + 3;
    for (let i = 0; i < 14; i++) {
      let hit = false;
      for (const [dx, dz] of [[0, 0], [g.r, 0], [-g.r, 0], [0, g.r], [0, -g.r]]) { if (w.pointInSolid(_p.set(g.x + dx, g.y, g.z + dz)) || w.pointInSolid(_p.set(g.x + dx, g.y + g.r * 0.7, g.z + dz))) { hit = true; break; } }
      if (!hit) break;
      g.y += 9; g.moved = true;
    }
    g.fixed = true;
  }

  // ------------------------------------------------------------------ targets / arenas
  _drone(pos, hp, passive) {
    const e = this.enemies.spawnDrone(pos);
    if (hp !== 1) { e.health = e.maxHealth = e.maxHealth * hp; }
    e.__act = true; e.passive = passive;
    if (passive) { e.label = 'TEST TARGET'; e.shotTimer = 1e9; }
    return e;
  }
  _spawnTargets(r) {
    const d = r.def, c = d.start, t = d.tgt;
    for (let i = 0; i < d.targets; i++) {
      const a = (i / d.targets) * Math.PI * 2, y0 = this.world.groundHeight(c.x, c.z) + t.alt[0] + ((i * 37) % 100) / 100 * (t.alt[1] - t.alt[0]);
      const e = this._drone(_p.set(c.x + Math.cos(a) * t.R, y0, c.z + Math.sin(a) * t.R), t.hp, true);
      e.__orb = { a, R: t.R, y: y0, w: t.orbit * (i % 2 ? 1 : -1), cx: c.x, cz: c.z, bob: i };
      r.enemies.push(e);
    }
    r.total = d.targets;
  }
  _spawnWave(r) {
    const d = r.def, n = d.waves[r.wave], c = d.start;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.28, R = d.R * (0.6 + Math.random() * 0.6);
      const y = this.world.groundHeight(c.x, c.z) + d.alt[0] + Math.random() * (d.alt[1] - d.alt[0]);
      const e = this._drone(_p.set(c.x + Math.cos(a) * R, y, c.z + Math.sin(a) * R), d.hp, false);
      r.enemies.push(e);
    }
    this.ui.toast(`WAVE ${r.wave + 1}/${d.waves.length}`, `${n} HOSTILES`, '', '#ff6a4d');
  }
  onKill(e) {
    const r = this.run; if (!r || !e.__act || e.__abort) return;
    r.kills++;
    if (this.clock - r.lastKill < 3.2) r.combo++; else r.combo = 1;
    r.lastKill = this.clock; r.comboMax = Math.max(r.comboMax, r.combo);
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    this.clock += dt;
    const P = this.player;
    if (this.cool > 0) this.cool -= dt;
    this._acc += dt;
    if (this._acc > 0.4 || !this._nearStarts.length && this._acc > 0.1) { this._acc = 0; if (!this.run) this._refreshStarts(); }
    if (!this.run) {
      // start by flying through (or standing in) the start ring
      if (this.cool > 0 || P.dead || P.indoors || this.suspended) return;
      for (const d of this._nearStarts) {
        const s = d.start; if (d._dist > s.r + 30) break;
        if (Math.hypot(s.x - P.position.x, s.y - P.position.y, s.z - P.position.z) < s.r + 3) { this.start(d.id); break; }
      }
      return;
    }
    const r = this.run, d = r.def;
    if (P.dead || P.indoors) { this.abort(P.dead ? 'DOWN' : 'LEFT AREA'); return; }
    if (r.state === 'go' || r.state === 'wait') { r.cd -= dt; if (r.cd > 0) { this._panel(r); return; } if (r.state === 'wait') { r.state = 'go'; } }
    r.t += dt;
    if (P.health < r.hpLast) r.dmg += r.hpLast - P.health; r.hpLast = P.health;
    // ghost record / playback
    r.gAcc += dt;
    if (r.gAcc >= 0.25) { r.gAcc = 0; r.ghost.push(Math.round(P.position.x * 10) / 10, Math.round(P.position.y * 10) / 10, Math.round(P.position.z * 10) / 10); }
    if (r.ghostRec) {
      const f = r.t / 0.25, i = Math.min(Math.floor(f), r.ghostRec.length / 3 - 2); const G = r.ghostRec;
      if (i >= 0) { const k = f - i; this.ghostMesh.position.set(G[i * 3] + (G[i * 3 + 3] - G[i * 3]) * k, G[i * 3 + 1] + (G[i * 3 + 4] - G[i * 3 + 1]) * k, G[i * 3 + 2] + (G[i * 3 + 5] - G[i * 3 + 2]) * k); this.ghostMesh.visible = f < G.length / 3 - 1; }
    }
    if (d.kind === 'arena') this._arena(r, dt);
    else if (d.kind === 'tgt') this._tgt(r, dt);
    else this._gates(r, dt);
    if (this.run === r && d.limit && r.t > d.limit && d.kind !== 'arena') this._fail(r, 'TIME UP');
    if (this.run === r) this._panel(r);
  }

  _panel(r) {
    const d = r.def, best = this.rec(d.id);
    let sub = '', delta = null, frac = 0;
    if (d.kind === 'arena') { sub = `KILLS ${r.kills}/${r.total}  ·  WAVE ${Math.max(1, r.wave + 1)}/${d.waves.length}${d.survive ? '' : ''}`; frac = r.kills / r.total; if (d.survive) sub = `SURVIVE ${Math.max(0, d.survive - r.t).toFixed(0)}s  ·  HITS ${Math.round(r.dmg)}`; if (d.survive) frac = r.t / d.survive; }
    else if (d.kind === 'tgt') { sub = `TARGETS ${r.kills}/${r.total}`; frac = r.kills / r.total; }
    else {
      const g = r.gates[r.idx];
      sub = g?.type === 'act' ? ACT_TXT[g.act] : `GATE ${Math.min(r.idx + 1, r.gates.length)}/${r.gates.length}${g?.type === 'hold' ? ' · HOLD ' + Math.max(0, g.hold - r.hold).toFixed(1) : ''}`;
      frac = r.idx / r.gates.length;
      if (best?.splits?.[r.idx - 1] != null && r.idx > 0) delta = r.splits[r.idx - 1] - best.splits[r.idx - 1];
    }
    if (r.state === 'wait' && r.cd > 0) sub = `GET READY  ${Math.ceil(r.cd)}`;
    this.ui.setRun({ name: d.name, time: r.t, sub, delta, frac });
    // discreet distance hint to next gate
    const g = d.kind === 'arena' || d.kind === 'tgt' ? null : r.gates[r.idx];
    this.ui.nearby(g && g.type !== 'act' ? `<b>${Math.round(Math.hypot(g.x - this.player.position.x, g.y - this.player.position.y, g.z - this.player.position.z))} M</b> TO GATE` : null, 0);
  }

  _gates(r, dt) {
    const P = this.player, g = r.gates[r.idx], d = r.def;
    for (let i = r.idx; i < Math.min(r.gates.length, r.idx + 3); i++) this._fixGate(r.gates[i]);
    if (d.id === 't_flight' && P.grounded && r.t > 2) return this._fail(r, 'TOUCHED DOWN');
    if (r.spin) { /* reserved */ }
    if (!g) return;
    let pass = false;
    const px = P.position.x, py = P.position.y, pz = P.position.z, sp = P.speed;
    if (g.type === 'ring') pass = Math.hypot(g.x - px, g.y - py, g.z - pz) < g.r + (d.kind === 'precision' ? 0.8 : 2.4);
    else if (g.type === 'hold') {
      if (Math.hypot(g.x - px, g.y - py, g.z - pz) < g.r && sp < 7) r.hold += dt; else r.hold = Math.max(0, r.hold - dt * 1.5);
      pass = r.hold >= g.hold;
    } else if (g.type === 'pad') {
      const near = Math.hypot(g.x - px, g.z - pz) < g.r && py - g.y < 3.2 && py - g.y > -1;
      if (near && sp < 4 && (P.grounded || py - g.y < 2.2)) r.padT += dt; else r.padT = Math.max(0, r.padT - dt);
      pass = r.padT > 0.7;
    } else if (g.type === 'act') pass = this._act(g.act, dt, r);
    if (!pass) return;
    r.splits.push(Math.round(r.t * 100) / 100); r.idx++; r.hold = 0; r.padT = 0;
    this.actTrack.sT = 0; this.actTrack.spin = 0; this.actTrack.v0 = sp; this.actTrack.hAcc = 0; this.actTrack.hT = 0;
    audio.checkpoint?.();
    if (g.type !== 'act' && g.type !== 'pad') { _p.set(g.x, g.y, g.z); this.world.fx?.ring?.(_p, _c.set(0xffc857), g.r, 0.4); }
    if (r.idx >= r.gates.length) this._finish(r); else this._drawGates();
  }

  // manoeuvre detectors (called every frame while that act is current)
  _act(act, dt, r) {
    const P = this.player, v = P.velocity, sp = P.speed, T = this.actTrack;
    T.sT += dt;
    const head = Math.atan2(v.x, v.z);
    if (act === 'sprint') return sp > 150;
    if (act === 'dive') { T.hT = sp > 30 && v.y / sp < -0.65 ? T.hT + dt : 0; return T.hT > 1; }
    if (act === 'climb') { T.hT = sp > 30 && v.y / sp > 0.65 ? T.hT + dt : 0; return T.hT > 1; }
    if (act === 'brake') { if (sp > T.v0) T.v0 = sp; return T.v0 > 70 && sp < 9; }
    if (act === 'turn' || act === 'spin') {
      let dh = head - T.head; if (dh > Math.PI) dh -= 6.283; if (dh < -Math.PI) dh += 6.283; T.head = head;
      if (sp < 12) return false;
      T.spin += dh; T.hAcc += dt; if (T.hAcc > 3.5) { T.spin = 0; T.hAcc = 0; }
      return Math.abs(T.spin) > (act === 'turn' ? 2.6 : 5.9);
    }
    return false;
  }

  _tgt(r, dt) {
    const alive = r.enemies.filter((e) => e.alive).length;
    for (const e of r.enemies) {
      if (!e.alive || !e.__orb) continue;
      const o = e.__orb; o.a += o.w * dt;
      e.group.position.set(o.cx + Math.cos(o.a) * o.R, o.y + Math.sin(this.clock * 1.3 + o.bob) * 3, o.cz + Math.sin(o.a) * o.R);
      e.shotTimer = 1e9; e.knockV?.set(0, 0, 0);
    }
    r.kills = r.total - alive;
    if (alive === 0) this._finish(r);
  }

  _arena(r, dt) {
    const d = r.def, alive = r.enemies.filter((e) => e.alive).length;
    if (d.time && r.t > d.time) return this._finishArena(r, false);
    if (d.survive) {
      if (alive < 3 && r.t - (r.lastSpawn || -9) > 3) { r.lastSpawn = r.t; r.wave = 0; this._spawnWave(r); r.total = 0; }
      if (r.t >= d.survive) return this._finishArena(r, true);
      return;
    }
    if (alive === 0 && r.wave + 1 < d.waves.length) {
      r.gap = (r.gap ?? 2.5) - dt;
      if (r.gap <= 0) { r.gap = null; r.wave++; this._spawnWave(r); }
    } else if (alive === 0 && r.wave + 1 >= d.waves.length && r.wave >= 0) return this._finishArena(r, true);
  }

  // ------------------------------------------------------------------ results
  _fail(r, why) {
    this._cleanup(r);
    this.ui.result(`<div class="m med-none">${why}</div><div class="l">${r.def.name} · ${fmtTime(r.t)}</div>`, 4);
    this.run = null; this.cool = 4; this._hideAll();
    bus.emit('activity:fail', { id: r.def.id, why });
  }
  _finishArena(r, cleared) {
    const d = r.def; this._cleanup(r);
    const pot = d.survive ? 1000 : r.total * 100 + 150;
    let score = r.kills * 100 + r.comboMax * 30 + (cleared && d.time ? Math.max(0, d.time - r.t) * 3 : cleared ? Math.max(0, 90 - r.t) : 0) - r.dmg * 2;
    if (d.survive) score = 1000 - r.dmg * 8;
    score = Math.max(0, Math.round(score));
    const f = score / pot; const medal = (d.survive ? cleared : r.kills > 0) ? (f >= 0.85 ? 'gold' : f >= 0.6 ? 'silver' : f >= 0.3 ? 'bronze' : null) : null;
    this._record(r, { value: score, lower: false, score, medal, extra: { kills: r.kills, combo: r.comboMax, dmg: Math.round(r.dmg) } });
  }
  _finish(r) {
    const d = r.def, t = Math.round(r.t * 100) / 100;
    this._cleanup(r);
    const medal = this.medalOf(d, t);
    this._record(r, { value: t, lower: true, score: Math.min(1200, Math.round(1000 * d.par[0] / t)), medal, extra: { dmg: Math.round(r.dmg) } });
  }
  _record(r, { value, lower, score, medal, extra }) {
    const d = r.def, S = actSave.data;
    const rec = S.records[d.id] ||= { best: null, score: 0, medal: null, runs: 0, hist: [] };
    const prev = rec.best, isRec = prev == null || (lower ? value < prev : value > prev);
    rec.runs++;
    rec.hist.unshift({ v: value, s: score, m: medal, at: Date.now(), suit: this.player.def.id, ...extra });
    rec.hist = rec.hist.slice(0, 20);
    if (isRec) { rec.best = value; rec.score = score; if (r.ghost.length > 6 && d.kind !== 'arena' && r.ghost.length < 2400) { rec.ghost = r.ghost; rec.splits = r.splits; } }
    const order = [null, 'bronze', 'silver', 'gold'];
    const firstMedal = order.indexOf(medal) > order.indexOf(rec.medal);
    if (firstMedal) rec.medal = medal;
    const cr = firstMedal ? { gold: 150, silver: 90, bronze: 50 }[medal] * (d.diff || 1) : medal ? 10 : 0;
    if (cr) this.sink?.rnd?.(cr);
    actSave.touch(); actSave.flush();
    const board = rec.hist.slice().sort((a, b) => (lower ? a.v - b.v : b.v - a.v)).slice(0, 3);
    const fmtV = (v) => (lower ? fmtTime(v) : v + ' PTS');
    const delta = prev != null ? value - prev : null;
    this.last = { id: d.id, value, medal, isRec, prev };
    this.ui.result(`<div class="m med-${medal || 'none'}">${medal ? medal.toUpperCase() + ' MEDAL' : 'COMPLETE'}</div>
      <div class="l">${d.name} · ${fmtV(value)}${isRec ? ' · NEW RECORD' : ''}</div>
      <div class="l">${prev != null ? `PREVIOUS BEST ${fmtV(prev)} (${delta <= 0 === lower ? '' : '+'}${lower ? delta.toFixed(2) + ' s' : delta})` : 'FIRST RUN'}${cr ? ` · +${cr} R&D` : ''}</div>
      <div class="l">TOP: ${board.map((b, i) => `${i + 1}. ${fmtV(b.v)}`).join('  ')}</div>`, 8);
    this.run = null; this.cool = 4; this._hideAll(); audio.missionComplete?.();
    bus.emit('activity:done', { id: d.id, kind: d.kind, group: d.group, medal, value, score, record: isRec, dmg: r.dmg, kills: r.kills, combo: r.comboMax, diff: d.diff, suit: this.player.def.id });
  }

  // debug: run an activity to completion by visiting every gate
  debugComplete(id, time) {
    if (this.run) this.abort('RESET');
    const d = this.byId.get(id); if (!d) return null;
    this.cool = 0; this.start(id, true);
    const r = this.run; r.cd = 0; r.state = 'go';
    const P = this.player; P.grounded = false;
    if (d.kind === 'arena' || d.kind === 'tgt') {
      for (const e of r.enemies.slice()) { r.kills++; e.__act = true; }
      if (d.kind === 'tgt') { for (const e of r.enemies.slice()) e.takeDamage(1e9, e.position.clone()); r.t = time ?? d.par[0] - 1; this._finish(r); }
      else { r.kills = r.total = 5; r.comboMax = 3; r.t = time ?? 40; this._finishArena(r, true); }
    } else {
      for (let i = 0; i < r.gates.length && this.run === r; i++) {
        const g = r.gates[i];
        r.t = (time ?? d.par[0] - 1) * (i + 1) / r.gates.length;
        if (g.type === 'act') { r.idx++; r.splits.push(r.t); if (r.idx >= r.gates.length) this._finish(r); continue; }
        P.position.set(g.x, g.y, g.z); P.velocity.set(0, 0, 0);
        if (g.type === 'pad') { r.padT = 1; P.grounded = true; }
        if (g.type === 'hold') r.hold = g.hold;
        this._gates(r, 0.016);
        if (this.run === r && r.idx === i) { r.idx++; r.splits.push(r.t); if (r.idx >= r.gates.length) this._finish(r); }
      }
    }
    return this.last;
  }
}

// ---------------------------------------------------------------------------
// Wanted system - ground force (W2). Police cars, cops, roadblocks, SWAT vans,
// military trucks / armored vehicles / troops and SHIELD SUVs / agents.
//
// Reuses: living actors pools (thug()/car()/release/place), crime/driver.js
// Driver (road kinematics) routed with an A* over the same node graph, the
// crime/ground.js spawn validators, spawner.pickRoadSpot, and the core `sys`
// (register / shoot / canSee / report / los / budget / searchPoint).
//
// Cars: drive -> stop near the player -> dismount crew -> parked (lights on).
// Foot units: approach slot -> find cover (building edge / car side, validated
// against the player's line of sight) -> peek -> telegraphed burst -> cover.
// Search states: drive / walk to lastKnown then searchPoint(i), sweep. Demob: leave.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { Driver } from '../events/crime/driver.js';
import { pickRoadSpot } from '../events/spawner.js';
import { isBlocked } from '../events/crime/ground.js';
import { BAR } from '../events/actors.js';
import { nodeNear, route, walk, faceTo, coverCandidates, coverOk } from './ground_nav.js';

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pickOf = (a) => a[(Math.random() * a.length) | 0];

// ---- tables -------------------------------------------------------------------
const FOOT = {
  cop:     { look: 'police',  faction: 'police',   kind: 'cop',     label: 'POLICE OFFICER', hp: 70,  dmg: 4, burst: 3, gap: 0.22, range: 48,  alt: 22,  cd: [2.4, 4.2], err: 0.05,  run: 5.6, tele: 0.7,  snd: 'pistol', R: 24 },
  cop2:    { look: 'police2', faction: 'police',   kind: 'cop',     label: 'POLICE OFFICER', hp: 80,  dmg: 5, burst: 4, gap: 0.16, range: 72,  alt: 42,  cd: [2.0, 3.6], err: 0.042, run: 5.8, tele: 0.6,  snd: 'rifle',  R: 30 },
  swat:    { look: 'swat',    faction: 'police',   kind: 'swat',    label: 'SWAT OPERATOR',  hp: 150, dmg: 6, burst: 4, gap: 0.13, range: 95,  alt: 90,  cd: [1.6, 3.0], err: 0.034, run: 6.2, tele: 0.55, snd: 'rifle',  R: 38 },
  soldier: { look: 'soldier', faction: 'military', kind: 'soldier', label: 'SOLDIER',        hp: 115, dmg: 6, burst: 5, gap: 0.11, range: 115, alt: 130, cd: [1.5, 2.8], err: 0.04,  run: 5.9, tele: 0.55, snd: 'rifle',  R: 46 },
  agent:   { look: 'shield',  faction: 'shield',   kind: 'agent',   label: 'SHIELD AGENT',   hp: 125, dmg: 7, burst: 4, gap: 0.12, range: 105, alt: 110, cd: [1.1, 2.2], err: 0.024, run: 7.2, tele: 0.45, snd: 'rifle',  R: 32 },
};
const CAR = {
  patrol:  { kind: 'police',    faction: 'police',   vkind: 'car',     label: 'POLICE CAR',       skill: 2, vk: 1.2,  crew: 'cop',     n: 2, stopD: 34, siren: true,  dist: [145, 215] },
  swat:    { kind: 'swatVan',   faction: 'police',   vkind: 'swatvan', label: 'SWAT VAN',         skill: 2, vk: 1.0,  crew: 'swat',    n: 4, stopD: 46, siren: true,  dist: [190, 400], closer: true },
  armored: { kind: 'armored',   faction: 'military', vkind: 'armored', label: 'ARMORED VEHICLE',  skill: 2, vk: 0.72, crew: null,      n: 0, stopD: 62, siren: false, dist: [200, 420], turret: true },
  truck:   { kind: 'milTruck',  faction: 'military', vkind: 'truck',   label: 'MILITARY TRUCK',   skill: 1, vk: 0.95, crew: 'soldier', n: 4, stopD: 55, siren: false, dist: [200, 420], closer: true },
  shield:  { kind: 'shieldSuv', faction: 'shield',   vkind: 'suv',     label: 'SHIELD SUV',       skill: 3, vk: 1.05, crew: 'agent',   n: 2, stopD: 40, siren: false, dist: [180, 380] },
};
const BUDGET_KEY = { patrol: 'policeCars', swat: 'swatVans', armored: 'armored', truck: 'militaryTrucks', shield: 'shieldCars' };

// ---- shared props (roadblock barriers) -----------------------------------------
const PROP = {
  jersey: new THREE.BoxGeometry(3.2, 1.0, 0.9), sand: new THREE.BoxGeometry(2.4, 0.85, 1.1),
  jerseyM: new THREE.MeshStandardMaterial({ color: 0x8c8f94, roughness: 0.9 }), sandM: new THREE.MeshStandardMaterial({ color: 0x9a8a62, roughness: 1 }),
  cone: new THREE.ConeGeometry(2.6, 11, 10, 1, true), coneM: new THREE.MeshBasicMaterial({ color: 0xfff1c0, transparent: true, opacity: 0.1, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
};
PROP.cone.rotateX(-Math.PI / 2).translate(0, 0, -5.5);        // apex at the unit, opening along -z (forward)

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Vector3(), _f = new THREE.Vector3(), _cd = new THREE.Vector3();
const fwdOf = (a, out) => out.set(-Math.sin(a.group.rotation.y), 0, -Math.cos(a.group.rotation.y));

export class GroundForce {
  constructor(sys) {
    this.sys = sys;
    this.cars = []; this.foot = []; this.blocks = [];
    this.props = []; this.conePool = [];
    this.tokens = new Set(); this._rpAt = -9;
    this.spawnCd = { patrol: 0.5, swat: 2, armored: 4, truck: 3, shield: 1.5, block: 6 };
    this.t = 0; this.logicT = 0; this.flashT = 0; this.sirenT = 0; this.angT = 0; this.lvl = 0; this.uid = 1;
    this.demob = false; this.lastMode = 'clear'; this.radioT = {}; this.engaged = false;
    this.stat = { shots: 0, dismounts: 0, blocks: 0, spawned: 0 };
    this.sirens = 0;
  }
  get A() { return this.sys.ctx.actors; }
  get W() { return this.sys.deps.world; }
  get P() { return this.sys.deps.player; }

  // ===========================================================================
  // public API
  // ===========================================================================
  update(dt) {
    const sys = this.sys;
    if (dt <= 0 || dt > 0.5) dt = Math.min(Math.max(dt, 0), 0.1);
    this.t += dt;
    const st = sys.state;
    const mode = st === 'demob' || st === 'clear' || this.demob ? 'demob' : st === 'active' ? 'active' : 'search';
    if (st === 'active' && this.demob) this.demob = false;
    if (mode === 'demob' && !this.cars.length && !this.foot.length && !this.blocks.length) { this.mode = mode; return; }
    this.mode = mode;
    const P = this.P;
    this.flying = sys.playerFlying();
    this.alt = P.position.y - this.W.groundHeight(P.position.x, P.position.z);
    this.cam = this.sys.deps.camera;
    if (this.cam) this.cam.getWorldDirection(this.camDir || (this.camDir = new THREE.Vector3()));

    if (sys.level !== this.lvl) { if (sys.level > this.lvl) for (const k in this.spawnCd) this.spawnCd[k] = Math.min(this.spawnCd[k], 0.6 + Math.random()); this.lvl = sys.level; }
    this.logicT -= dt;
    if (this.logicT <= 0 && mode !== 'demob') { this.logicT = 0.5; this._spawnLogic(); }

    this._tokens();
    for (const u of this.cars) this._car(u, dt);
    for (const u of this.foot) this._foot(u, dt);
    for (const b of this.blocks) this._block(b, dt);
    this.angT -= dt; if (this.angT <= 0) { this.angT = 1; this._slots(); }
    this.sirenT -= dt; if (this.sirenT <= 0) { this.sirenT = 0.25; this._sirens(); }
    this._flash(dt);
    this._sweep(dt);
  }

  units(out) {
    const P = this.P.position;
    for (const u of this.cars) if (u.a.alive && u.a.group.visible && Math.hypot(u.a.position.x - P.x, u.a.position.z - P.z) < 420) out.push({ position: u.a.position, label: CAR[u.role]?.label || 'UNIT', type: 'wanted' });
    for (const u of this.foot) if (u.a.alive && Math.hypot(u.a.position.x - P.x, u.a.position.z - P.z) < 200) out.push({ position: u.a.position, label: u.def.label, type: 'wanted' });
  }

  clear(immediate = false) {
    if (immediate) {
      for (const u of [...this.foot]) this._relFoot(u);
      for (const u of [...this.cars]) this._relCar(u);
      for (const b of [...this.blocks]) this._relBlock(b);
      this.tokens.clear(); this.demob = false; this.engaged = false;
      for (const k in this.spawnCd) this.spawnCd[k] = 1;
      this._sirens(true);
    } else this.demob = true;
  }
  dispose() {
    this.clear(true);
    for (const m of this.props) { m.parent?.remove(m); }
    this.props.length = 0;
  }

  pending() { return this.cars.length + this.foot.length + this.blocks.length; }   // everything not yet released (corpses, wrecks included)
  stats() {
    const o = { policeCars: 0, swatVans: 0, armored: 0, militaryTrucks: 0, shieldCars: 0, parked: 0, roadblocks: 0, cops: 0, swat: 0, soldiers: 0, agents: 0, shooters: this.tokens.size };
    for (const u of this.cars) { if (!u.a.alive) continue; if (u.st === 'parked' || u.st === 'block') { o.parked++; continue; } o[BUDGET_KEY[u.role]]++; }
    for (const b of this.blocks) o.roadblocks++;
    for (const u of this.foot) if (u.a.alive) o[{ cop: 'cops', swat: 'swat', soldier: 'soldiers', agent: 'agents' }[u.def.kind]]++;
    return o;
  }
  debug() {
    const P = this.P.position;
    return {
      cars: this.cars.map((u) => ({ role: u.role, st: u.st, alive: u.a.alive, d: Math.round(Math.hypot(u.a.position.x - P.x, u.a.position.z - P.z)), v: +(u.drv?.speed || 0).toFixed(1) })),
      foot: this.foot.map((u) => ({ kind: u.def.kind, st: u.st, alive: u.a.alive, d: Math.round(Math.hypot(u.a.position.x - P.x, u.a.position.z - P.z)), cd: +u.cd.toFixed(1) })),
      blocks: this.blocks.map((b) => ({ cars: b.cars.length, crew: b.crew.length, armed: b.armed, mil: b.faction, d: Math.round(Math.hypot(b.cx - P.x, b.cz - P.z)) })),
      stat: this.stat,
    };
  }

  /** troops land (heli fast-rope / drop): they join the foot squad. */
  dropTroops(pos, n = 4, faction = 'military') {
    const key = faction === 'shield' ? 'agent' : faction === 'police' ? 'swat' : 'soldier';
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + Math.random(), r = 1.5 + Math.random() * 2.5;
      const u = this._spawnFoot(key, pos.x + Math.cos(a) * r, pos.z + Math.sin(a) * r, { st: 'approach' });
      if (u) out.push(u);
    }
    if (out.length) this._radio(key === 'agent' ? 'Agents on the ground. Engaging.' : 'Troops deployed. Engaging the target.', 'drop');
    return out.length;
  }

  // ===========================================================================
  // spawning
  // ===========================================================================
  _count(role) { let n = 0; for (const u of this.cars) if (u.role === role && u.a.alive && (u.st === 'drive' || u.st === 'stop' || u.st === 'siege')) n++; return n; }
  footAlive() { let n = 0; for (const u of this.foot) if (u.a.alive && !u.block) n++; return n; }

  _spawnLogic() {
    const sys = this.sys, b = sys.budget(), now = 0.5;
    for (const k in this.spawnCd) this.spawnCd[k] -= now;
    this.bud = b;
    const searching = this.mode === 'search';
    // roles: spawn when under budget (one per cooldown)
    for (const role of ['patrol', 'swat', 'armored', 'truck', 'shield']) {
      const want = b[BUDGET_KEY[role]] | 0, have = this._count(role);
      if (have < want && this.spawnCd[role] <= 0 && this.cars.length < 18) {
        const u = this._spawnCar(role);
        this.spawnCd[role] = u ? (role === 'patrol' ? rnd(3, 5) : rnd(5, 9)) / (searching ? 0.7 : 1) : 2;
      } else if (have > want && this.mode !== 'active') {                    // surplus after the level dropped: send the oldest away
        const ex = this.cars.find((c) => c.role === role && c.a.alive && c.st === 'drive');
        if (ex) this._leave(ex);
      }
    }
    // roadblocks
    const wantB = b.roadblocks | 0;
    if (this.blocks.length < wantB && this.spawnCd.block <= 0 && this.mode !== 'demob') {
      this.spawnCd.block = this._spawnBlock() ? rnd(10, 16) : 4;
    }
  }

  _regOf(e, def, extra) {
    const sys = this.sys, list = sys.deps.enemies.list;
    sys.register(e, { faction: def.faction, kind: def.kind, vehicle: !!extra?.vehicle, label: def.label });
    const f = list.indexOf(e);
    if (f < 0) list.push(e);
    else for (let k = list.lastIndexOf(e); k > f; k = list.lastIndexOf(e)) list.splice(k, 1);   // pooled actors are already in enemies.list
  }
  _unreg(e) { try { this.sys.unregister(e); } catch { /* */ } e.wanted = null; e.noAlly = false; }

  _hiddenSpot(x, z) {
    const P = this.P.position;
    if (Math.hypot(x - P.x, z - P.z) > 150) return true;
    return false;
  }

  _spawnCar(role, at = null) {
    const spec = CAR[role], W = this.W, P = this.P.position;
    const [d0, d1] = spec.dist;
    let spot = at;
    if (!spot) {
      const lastK = this.sys.lastKnown || P;
      const ctr = this.mode === 'search' ? lastK : P;
      const ok = (n) => !this._nearCar(n.x, n.z, 45);
      spot = pickRoadSpot(W, ctr, d0, d1, ok, 40) || pickRoadSpot(W, ctr, d0 * 0.95, d1 * 1.25, ok, 80);
      if (spot && Math.hypot(spot.x - P.x, spot.z - P.z) < 140) spot = null;
    }
    if (!spot) return null;
    const A = this.A, car = A.car(spec.kind);
    car.label = spec.label; car.onHit = null; car.parts = null;
    const drv = new Driver(W, { x: spot.x, z: spot.z, skill: spec.skill, vmax: spec.vk });
    car.position.set(drv.x, W.groundHeight(drv.x, drv.z) + 1.1, drv.z);
    car.group.rotation.y = drv.h; car.heading = drv.h;
    this._unfresh(car);
    this._regOf(car, spec, { vehicle: true }); car.label = spec.label;
    const u = { a: car, role, spec, drv, st: 'drive', rt: rnd(0, 1), pt: rnd(0, 0.5), sees: false, out: false, pending: 0, crew: [], idx: this.uid++, side: Math.random() < 0.5 ? -1 : 1, stuckT: 0, parkT: 0, wt: 0, goal: null, goalNode: null, flank: false, em: null, siren: !!spec.siren, tcd: rnd(1, 2), tele: 0, burst: 0, bt: 0, hold: 0, round: 0, obs: [], obsT: 0, lit: !!spec.siren };
    u.flank = role === 'patrol' && this.sys.level >= 2 && this.cars.filter((c) => c.role === 'patrol').length % 2 === 1;
    u.drv.speed = 6;
    this.cars.push(u); this.stat.spawned++;
    this._replan(u, true);
    return u;
  }
  _nearCar(x, z, r) { for (const u of this.cars) if (u.a.alive && Math.hypot(u.a.position.x - x, u.a.position.z - z) < r) return true; return false; }
  _unfresh(a) { const f = this.A.fresh, i = f.indexOf(a); if (i >= 0) f.splice(i, 1); }

  _spawnFoot(key, x, z, o = {}) {
    const def = FOOT[key], A = this.A;
    if (!def) return null;
    const a = A.thug({ look: def.look });
    a.maxHealth = a.health = def.hp;
    a.label = def.label; a.onHit = null; a.bhv = 'idle';
    A.place(a, x, z);
    this._unfresh(a);
    this._regOf(a, def, { vehicle: false });
    a.label = def.label;
    const P = this.P.position;
    const u = { a, key, def, st: o.st || 'approach', t: 0, cd: rnd(0.8, 2.2), cover: null, cands: null, ci: 0, peek: null, side: Math.random() < 0.5 ? -1 : 1, slot: Math.atan2(z - P.z, x - P.x) + rnd(-0.6, 0.6), R: def.R * rnd(0.85, 1.15), tele: 0, shots: 0, st2: 'go', sees: false, pt: rnd(0, 0.4), idx: this.uid++, round: 0, deadT: 0, car: o.car || null, block: o.block || null, post: o.post || null, fail: 0, lx: x, lz: z, stuck: 0, acc: 0, token: false, sweep: rnd(0, TAU), cone: null, wait: 0, gt: 0 };
    a.onHit = () => this._onHit(u);
    this.foot.push(u);
    return u;
  }
  _onHit(u) {
    if (!u.a.alive) return;
    if (u.st === 'search' || u.st === 'idle' || u.st === 'walkoff') u.st = 'approach';
    u.cd = Math.min(u.cd, 1.2);
  }

  // ===========================================================================
  // roadblocks
  // ===========================================================================
  _spawnBlock() {
    const sys = this.sys, W = this.W, P = this.P.position, lvl = sys.level;
    const cd = this.camDir;
    let dx = 0, dz = 0;
    const pv = this.P.velocity;
    if (pv && Math.hypot(pv.x, pv.z) > 6) { dx = pv.x; dz = pv.z; } else if (cd) { dx = cd.x; dz = cd.z; } else dz = -1;
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const dist = rnd(210, 320);
    const ax = P.x + dx * dist, az = P.z + dz * dist;
    const node = nodeNear(W, ax, az, 260, (n) => Math.hypot(n.x - P.x, n.z - P.z) > 160 && !this.blocks.some((b) => Math.hypot(b.cx - n.x, b.cz - n.z) < 130));
    if (!node) return false;
    const segs = (node.edges || []).filter((s) => s.length > 40 && s.road?.width);
    if (!segs.length) return false;
    // the segment that approaches the node from the player's side
    segs.sort((a, b) => {
      const oa = a.a === node ? a.b : a.a, ob = b.a === node ? b.b : b.a;
      return Math.hypot(oa.x - P.x, oa.z - P.z) - Math.hypot(ob.x - P.x, ob.z - P.z);
    });
    const s = segs[0], mid = (s.s0 + s.s1) / 2;
    const ns = s.axis === 'ns';
    const cx = ns ? s.x : mid, cz = ns ? mid : s.z, Wd = Math.min(26, Math.max(12, s.road.width));
    if (W.isWater?.(cx, cz)) return false;
    const faction = lvl >= 4 && Math.random() < 0.5 ? 'shield' : lvl >= 3 ? 'military' : 'police';
    const b = { id: this.uid++, cx, cz, ns, W: Wd, faction, cars: [], crew: [], props: [], armed: false, t: 0, toward: { x: P.x - cx, z: P.z - cz }, lvl };
    const h = ns ? Math.PI / 2 : 0, A = this.A;
    const slots = 5;
    const kinds = faction === 'military' ? ['truck', 'jersey', 'truck', 'jersey', 'sand'] : faction === 'shield' ? ['shield', 'jersey', 'shield', 'jersey', 'shield'] : ['patrol', 'jersey', 'patrol', 'jersey', 'patrol'];
    for (let i = 0; i < slots; i++) {
      const off = (i / (slots - 1) - 0.5) * Wd * 0.86;
      const x = cx + (ns ? off : rnd(-1, 1)), z = cz + (ns ? rnd(-1, 1) : off);
      const k = kinds[i];
      if (CAR[k]) {
        const spec = CAR[k], car = A.car(spec.kind);
        car.label = spec.label; car.onHit = null; car.parts = null;
        car.position.set(x, W.groundHeight(x, z) + 1.1, z); car.group.rotation.y = h + rnd(-0.12, 0.12); car.heading = car.group.rotation.y;
        this._unfresh(car); this._regOf(car, spec, { vehicle: true }); car.label = spec.label;
        const u = { a: car, role: k, spec, drv: null, st: 'block', block: b, siren: !!spec.siren || faction === 'police', lit: faction !== 'military', em: null, idx: this.uid++, pt: 0, out: true, wt: 0, parkT: 0, crew: [], tele: 0, bt: 0, burst: 0, tcd: 2 };
        this.cars.push(u); b.cars.push(u);
      } else {
        const m = this._prop(k === 'sand' ? 'sand' : 'jersey');
        m.position.set(x, W.groundHeight(x, z) + 0.5, z); m.rotation.y = h + rnd(-0.1, 0.1);
        b.props.push(m);
      }
    }
    // second row of sandbags / barriers in front for military & shield blocks
    if (faction !== 'police') for (let i = 0; i < 3; i++) {
      const off = (i / 2 - 0.5) * Wd * 0.7, front = 5.5;
      const sx = Math.sign(b.toward.x) || 1, sz = Math.sign(b.toward.z) || 1;
      const x = cx + (ns ? off : 0) + (ns ? 0 : sx * front), z = cz + (ns ? sz * front : 0) + (ns ? 0 : off);
      const m = this._prop('sand'); m.position.set(x, W.groundHeight(x, z) + 0.42, z); m.rotation.y = h; b.props.push(m);
    }
    this.blocks.push(b); this.stat.blocks++;
    return true;
  }
  _prop(kind) {
    let m = this.props.find((p) => !p.visible && p.userData.kind === kind);
    if (!m) { m = new THREE.Mesh(PROP[kind], kind === 'sand' ? PROP.sandM : PROP.jerseyM); m.userData.kind = kind; this.sys.deps.scene.add(m); this.props.push(m); }
    m.visible = true; return m;
  }

  _block(b, dt) {
    b.t += dt;
    const P = this.P.position, d = Math.hypot(b.cx - P.x, b.cz - P.z);
    if (!b.armed && this.mode !== 'demob' && (d < 150 || (this.mode === 'active' && d < 210))) this._armBlock(b);
    // release: far away, player passed it, or demob
    const behind = (b.cx - P.x) * b.toward.x * -1 + (b.cz - P.z) * b.toward.z * -1;
    const passed = d > 260 && b.t > 40 && behind < 0 && this._offscreen(b.cx, b.cz);
    if (d > 720 || (this.mode === 'demob' && this._offscreen(b.cx, b.cz) && b.t > 6) || passed || (this.mode === 'search' && b.t > 80 && d > 220 && this._offscreen(b.cx, b.cz))) this._relBlock(b);
    else if (this.mode === 'demob') for (const u of b.crew) if (u.st !== 'walkoff') u.st = 'walkoff';
  }
  _armBlock(b) {
    b.armed = true;
    const key = b.faction === 'military' ? 'soldier' : b.faction === 'shield' ? 'agent' : (this.sys.level >= 2 ? 'cop2' : 'cop');
    const n = b.faction === 'police' ? 2 : 3;
    const away = { x: -b.toward.x, z: -b.toward.z }; const l = Math.hypot(away.x, away.z) || 1; away.x /= l; away.z /= l;
    // behind = the far side of the line of vehicles, seen from the player
    const sgn = b.ns ? Math.sign(away.z) || 1 : Math.sign(away.x) || 1;
    for (let i = 0; i < n; i++) {
      const off = ((i + 0.5) / n - 0.5) * b.W * 0.7;
      const px = b.cx + (b.ns ? off : sgn * 3.0), pz = b.cz + (b.ns ? sgn * 3.0 : off);
      const u = this._spawnFoot(key, px, pz, { st: 'hold', block: b, post: { x: px, z: pz } });
      if (u) { u.a.bhv = 'hide'; b.crew.push(u); }
    }
    this._radio(b.faction === 'police' ? 'Roadblock in position ahead of the suspect.' : 'Checkpoint established. Hold the line.', 'block');
  }

  // ===========================================================================
  // cars
  // ===========================================================================
  _replan(u, first = false) {
    const W = this.W, P = this.P, pp = P.position, drv = u.drv, spec = u.spec;
    let gx, gz;
    const known = this.mode === 'active' ? pp : (this.sys.lastKnown || pp);
    if (this.mode === 'search') {
      if (this.sys.state === 'lost') { gx = known.x; gz = known.z; }
      else { const sp = this.sys.searchPoint(u.idx + u.round * 5); gx = sp.x; gz = sp.z; }
    } else {
      const pv = P.velocity, sp = pv ? Math.hypot(pv.x, pv.z) : 0;
      const lead = this.flying ? 2 : 3;
      const k = sp > 1 ? Math.min(sp, 45) / sp * lead : 0;
      let px = pp.x + (pv ? pv.x * k : 0), pz = pp.z + (pv ? pv.z * k : 0);
      let dx = pv ? pv.x : 0, dz = pv ? pv.z : 0; const dl = Math.hypot(dx, dz);
      if (dl < 5 && this.camDir) { dx = this.camDir.x; dz = this.camDir.z; }
      const nl = Math.hypot(dx, dz) || 1; dx /= nl; dz /= nl;
      if (u.flank) { px = pp.x + dx * 120 - dz * u.side * 70; pz = pp.z + dz * 120 + dx * u.side * 70; }
      else if (spec.closer) {                                         // close the escape: between the player and the nearest city exit
        const b = W.layout.bounds;
        const cand = [[b.xMax - pp.x, 1, 0], [pp.x - b.xMin, -1, 0], [b.zMax - pp.z, 0, 1], [pp.z - b.zNorth, 0, -1]].sort((a, c) => a[0] - c[0])[0];
        px = pp.x + cand[1] * 130 + dx * 40; pz = pp.z + cand[2] * 130 + dz * 40;
      }
      gx = px; gz = pz;
    }
    const gn = nodeNear(W, gx, gz, 500);
    if (!gn) return;
    u.goal = { x: gx, z: gz };
    if (!first && u.goalNode === gn && drv.nodes.length > 1 && drv.len - drv.d > 40) return;
    u.goalNode = gn;
    // start node: first node still ahead of the car
    const hx = -Math.sin(drv.h), hz = -Math.cos(drv.h);
    let sn = drv.nodes.find((n) => (n.x - drv.x) * hx + (n.z - drv.z) * hz > 4) || null;
    if (!sn) sn = nodeNear(W, drv.x + hx * 22, drv.z + hz * 22, 160);
    if (!sn) return;
    const path = route(W, sn, gn, { maxExp: 600 });
    if (!path || !path.length) return;
    drv.nodes = path; drv.prev = null;
    drv.rebuild(first);
  }

  _leave(u) {
    if (u.st === 'leave' || u.st === 'wreck') return;
    u.st = 'leave'; u.siren = false; u.lit = false; u.lvT = this.t;
    if (!u.drv) {
      const W = this.W;
      u.drv = new Driver(W, { x: u.a.position.x, z: u.a.position.z, heading: u.a.heading, skill: 2, vmax: 0.9 });
      u.drv.speed = 0;
    }
    u.drv.stopping = false;
    const P = this.P.position, W = this.W;
    // a node far from the player, away from the current position
    const spot = pickRoadSpot(W, P, 420, 700, null, 30);
    const gn = spot ? nodeNear(W, spot.x, spot.z, 200) : null;
    const hx = -Math.sin(u.drv.h), hz = -Math.cos(u.drv.h);
    const sn = nodeNear(W, u.drv.x + hx * 20, u.drv.z + hz * 20, 160);
    if (gn && sn) { const p = route(W, sn, gn, { maxExp: 800 }); if (p?.length) { u.drv.nodes = p; u.drv.prev = null; u.drv.rebuild(); } }
  }

  _car(u, dt) {
    const c = u.a, P = this.P, pp = P.position, W = this.W;
    const dxp = pp.x - c.position.x, dzp = pp.z - c.position.z, d = Math.hypot(dxp, dzp);
    if (!c.alive) { this._carWreck(u, dt, d); return; }
    // far units tick at 4 Hz
    if (d > 250 && u.st !== 'block') { u.acc = (u.acc || 0) + dt; if (u.acc < 0.25) return; dt = u.acc; u.acc = 0; }
    if (u.st === 'block') { this._carBlock(u, dt, d); return; }
    if (d > 720) { this._relCar(u); return; }
    if (this.mode === 'demob' && (u.st === 'drive' || u.st === 'stop' || u.st === 'siege')) this._leave(u);
    if (c.health < c.maxHealth * 0.45 && !u.out && u.spec.n) this._dismount(u, true);

    // perception
    u.pt -= dt;
    if (u.pt <= 0 && this.mode !== 'demob') {
      u.pt = 0.4 + Math.random() * 0.2;
      fwdOf(c, _f).set(-Math.sin(c.heading), 0, -Math.cos(c.heading));
      u.sees = this.sys.canSee(c.position, { range: 150, dir: _f, fov: 3.4, air: this.flying });
      if (!u.sees && d < 55) u.sees = true;                             // hears / spots him at close range
      this.sys.report(c, u.sees);
    }

    switch (u.st) {
      case 'drive': this._carDrive(u, dt, d); break;
      case 'stop': {
        u.drv.stopping = true; this._carStep(u, dt);
        if (u.drv.speed < 0.6 || (u.tstop = (u.tstop || 0) + dt) > 4) {
          if (u.spec.n && !u.out) { if (this._dismount(u, false)) { u.st = 'parked'; u.parkT = 0; } else { u.st = 'parked'; u.parkT = 0; } }
          else { u.st = 'parked'; u.parkT = 0; }
        }
        break;
      }
      case 'parked': {
        this._carSync(u, dt);
        u.parkT += dt;
        if (u.pending > 0 && this.mode === 'active' && !this.flying) { u.dm = (u.dm || 0) + dt; if (u.dm > 2.5) { u.dm = 0; this._dismount(u, false, true); } }
        const crewAlive = u.crew.some((k) => k.a.alive);
        if (this.mode === 'demob') { if (u.parkT > 6 || !crewAlive) this._leave(u); }
        else if (u.parkT > 55 && !crewAlive && d > 130 && this._offscreen(c.position.x, c.position.z)) this._relCar(u);
        else if (u.parkT > 150 && d > 200 && this._offscreen(c.position.x, c.position.z)) this._relCar(u);
        break;
      }
      case 'siege': this._carSiege(u, dt, d); break;
      case 'leave': {
        this._carStep(u, dt);
        if ((d > 140 && this._offscreen(c.position.x, c.position.z)) || d > 650) this._relCar(u);
        else if (u.drv.len - u.drv.d < 60 && d > 60 && this.t - u.lvT > 3) { u.st = 'drive'; this._leave(u); }
        break;
      }
      default: break;
    }
  }

  _carDrive(u, dt, d) {
    const c = u.a, spec = u.spec, drv = u.drv;
    u.rt -= dt;
    if (u.rt <= 0) { if (this.t - this._rpAt < 0.1) u.rt = 0.05; else { u.rt = rnd(1.4, 2.4); this._rpAt = this.t; this._replan(u); } }   // at most one A* per 0.1 s across the fleet
    drv.stopping = false;
    const mode = this.mode;
    if (mode === 'active') {
      const lowEnough = !this.flying || this.alt < 28;
      const gnd = u.goalNode ? Math.hypot(u.goalNode.x - c.position.x, u.goalNode.z - c.position.z) : 1e9;
      const arrived = d < spec.stopD || (gnd < 32 && d < 160);               // nearest street to the player reached: stop there
      if (spec.turret) { if ((d < spec.stopD + 8 || arrived) && this.alt < 140) { u.st = 'siege'; u.sg = 0; } }
      else if (arrived && lowEnough) { u.st = 'stop'; u.tstop = 0; }
      else if (this.flying && this.alt >= 28 && d < 26) drv.stopping = true;                  // tail him: hold under the player and keep watching
    } else if (mode === 'search') {
      // arrival at the search goal: hold, look around, then the next point
      const gd = u.goal ? Math.hypot(u.goal.x - c.position.x, u.goal.z - c.position.z) : 1e9;
      const gnd = u.goalNode ? Math.hypot(u.goalNode.x - c.position.x, u.goalNode.z - c.position.z) : 1e9;
      if ((gd < 42 || gnd < 32) && spec.n && !u.out && this.footAlive() < (this.bud?.footCap | 0)) { u.st = 'stop'; u.tstop = 0; }   // search on foot
      else if (gd < 30 || gnd < 24) {
        u.hold += dt; drv.stopping = true;
        if (u.hold > 5) { u.hold = 0; u.round++; this._replan(u); }
      } else u.hold = 0;
      if (u.sees && this.sys.state === 'active') u.round = 0;
    }
    // stuck (blocked by traffic / geometry) while the player is close: get out and fight
    if (drv.speed < 0.8 && !drv.stopping) { u.stuckT += dt; if (u.stuckT > 3.2) { u.stuckT = 0; if (mode === 'active' && d < 140 && spec.n) { u.st = 'stop'; u.tstop = 0; } else u.rt = 0; } } else u.stuckT = 0;
    this._carStep(u, dt);
  }

  _carStep(u, dt) {
    const c = u.a, drv = u.drv, W = this.W;
    // obstacles: other wanted cars + traffic (8 Hz cache)
    u.obsT -= dt;
    if (u.obsT <= 0) {
      u.obsT = 0.12; const o = u.obs; o.length = 0;
      for (const k of this.cars) if (k !== u && k.a.alive && Math.abs(k.a.position.x - c.position.x) < 36 && Math.abs(k.a.position.z - c.position.z) < 36) o.push({ x: k.a.position.x, z: k.a.position.z, r: (k.a.radius || 3.4) * 0.6 });
      const tr = this.sys.deps.traffic;
      if (tr?.near) for (const v of tr.near) { if (v.destroyed && v.mode === 'wreck') continue; if (Math.abs(v.x - c.position.x) < 36 && Math.abs(v.z - c.position.z) < 36 && o.length < 10) o.push({ x: v.x, z: v.z, r: Math.max(2, (v.len || 4.4) * 0.5) }); }
    }
    drv.step(dt, { threat: null, obstacles: u.obs, hold: false });
    this._carSync(u, dt);
  }
  _carSync(u, dt) {
    const c = u.a, drv = u.drv, W = this.W;
    if (drv && u.st !== 'parked') {
      const x = drv.x, z = drv.z, g = W.groundHeight(x, z), sup = W.supportHeight(x, z, g + 14);
      const y = Math.max(g, sup > g && sup < g + 14 ? sup : g) + 1.1;
      c.position.set(x, y, z);
      c.group.rotation.y = drv.h; c.heading = drv.h;
      c.group.rotation.z += (THREE.MathUtils.clamp(-drv.lat * 0.012, -0.12, 0.12) - c.group.rotation.z) * Math.min(1, dt * 6);
      c.speed = drv.speed;
    }
  }

  _carSiege(u, dt, d) {
    // armored vehicle: park near the player and pound him with the turret in telegraphed bursts
    const c = u.a, P = this.P, pp = P.position, spec = u.spec;
    u.drv.stopping = true; this._carStep(u, dt);
    if (this.mode !== 'active' || d > spec.stopD + 45 || (this.flying && this.alt > 150)) { u.st = 'drive'; u.rt = 0; this.tokens.delete(u); u.tele = 0; u.burst = 0; return; }
    const tur = c.ex.turret;
    const want = Math.atan2(-(pp.x - c.position.x), -(pp.z - c.position.z)) - c.group.rotation.y;
    let da = ((want - tur.rotation.y) % TAU + TAU + Math.PI) % TAU - Math.PI;
    tur.rotation.y += Math.max(-1.6 * dt, Math.min(1.6 * dt, da));
    u.cd = (u.cd ?? 2) - dt;
    if (u.burst > 0) {
      u.bt -= dt;
      if (u.bt <= 0 && !P.dead) {
        u.bt = 0.2; u.burst--;
        _m.set(c.position.x, c.position.y + 1.9, c.position.z).addScaledVector(_f.set(-Math.sin(c.group.rotation.y + tur.rotation.y), 0, -Math.cos(c.group.rotation.y + tur.rotation.y)), 2.6);
        this._fire(_m, 120, 11, 0.032, 'heavy', c);
      }
      if (u.burst <= 0) { u.cd = rnd(3.2, 4.6); this.tokens.delete(u); }
    } else if (u.tele > 0) {
      u.tele -= dt;
      c.ex.barR.visible = c.ex.barB.visible = true; BAR.red.color.setHex(0xff2a1a);        // telegraph: the turret glows while it lines up
      if (u.tele <= 0) { u.burst = 3; u.bt = 0; BAR.red.color.setHex(0x551111); c.ex.barR.visible = c.ex.barB.visible = false; }
    } else if (u.cd <= 0 && Math.abs(da) < 0.25 && d < 125) {
      if (this._los(c.position, 2, pp) && this.tokens.size < this._maxShooters() + 1) { this.tokens.add(u); u.tele = 0.9; this._radio('Armored unit engaging!', 'arm'); }
    }
  }

  _carBlock(u, dt, d) {
    const c = u.a;
    if (d > 760) return;
  }

  _carWreck(u, dt, d) {
    const c = u.a;
    if (u.st !== 'wreck') {
      u.st = 'wreck'; u.siren = false; u.lit = false; u.wt = 0;
      if (u.em) { u.em.stop(); u.em = null; }
      if (u.spec.n && !u.out) this._dismount(u, true);                    // occupants bail out of a destroyed vehicle
      this.tokens.delete(u);
    }
    u.wt += dt;
    const hidden = this._offscreen(c.position.x, c.position.z);
    if ((u.wt > 25 && hidden && d > 70) || u.wt > 90 || d > 760) this._relCar(u);
  }

  _dismount(u, force, retry = false) {
    const spec = u.spec; if (!spec.crew) return true;
    const b = this.bud || this.sys.budget();
    const cap = (b.footCap | 0) + (force ? 4 : 0);
    const left = retry ? u.pending : spec.n;
    let free = Math.max(0, cap - this.footAlive());
    if (spec.crew === 'cop' && this.sys.level >= 3) {                       // beat cops must not hog the squad cap once the heavy units arrive
      const lim = Math.ceil(cap * (this.sys.level >= 4 ? 0.3 : 0.45));
      let cops = 0; for (const f of this.foot) if (f.a.alive && !f.block && f.def.kind === 'cop') cops++;
      free = Math.min(free, Math.max(0, lim - cops));
    }
    const k = Math.min(left, free);
    if (k <= 0) { if (!retry) u.pending = left; return false; }
    const c = u.a, h = c.heading ?? c.group.rotation.y;
    const rx = Math.cos(h), rz = -Math.sin(h), fx = -Math.sin(h), fz = -Math.cos(h);
    const key = spec.crew === 'cop' ? (this.sys.level >= 2 ? 'cop2' : 'cop') : spec.crew;
    for (let i = 0; i < k; i++) {
      const side = i % 2 ? 1 : -1, row = Math.floor(i / 2);
      const off = (c.radius || 3.4) * 0.55 + 1.2;
      const x = c.position.x + rx * side * off + fx * (row * 2 - 0.6), z = c.position.z + rz * side * off + fz * (row * 2 - 0.6);
      const f = this._spawnFoot(key, x, z, { st: 'approach', car: u });
      if (f) { u.crew.push(f); f.cover = null; }
    }
    u.out = true; u.pending = left - k;
    this.stat.dismounts++;
    if (!retry) {
      if (spec.crew === 'cop') this._radio('Suspect located. Officers engaging!', 'dismount');
      else if (spec.crew === 'swat') this._radio('SWAT team deployed.', 'dismount');
      else if (spec.crew === 'soldier') this._radio('Troops unloading. Weapons free.', 'dismount');
      else this._radio('SHIELD agents on target.', 'dismount');
    }
    return true;
  }

  // ===========================================================================
  // foot units
  // ===========================================================================
  _maxShooters() { return Math.min(4, 2 + this.sys.level); }
  _tokens() { for (const t of this.tokens) if (t.a && !t.a.alive) this.tokens.delete(t); }

  _los(from, dy, to) {
    _v.set(from.x, from.y + dy, from.z);
    return this.sys.los(_v, to);
  }

  _foot(u, dt) {
    const a = u.a, def = u.def, P = this.P, pp = P.position, W = this.W;
    if (!a.alive) {
      if (u.token) { u.token = false; this.tokens.delete(u); }
      u.deadT += dt; if (u.deadT > 9 && (this._offscreen(a.position.x, a.position.z) || u.deadT > 30)) this._relFoot(u);
      return;
    }
    const dxp = pp.x - a.position.x, dzp = pp.z - a.position.z, d = Math.hypot(dxp, dzp);
    if (d > 700) { this._relFoot(u); return; }
    if (d > 250) { u.acc += dt; if (u.acc < 0.25) return; dt = u.acc; u.acc = 0; }
    u.cd -= dt; u.t += dt;
    const mode = this.mode;

    // perception + sighting report
    u.pt -= dt;
    if (u.pt <= 0 && mode !== 'demob') {
      u.pt = 0.35 + Math.random() * 0.2;
      fwdOf(a, _f);
      u.sees = this.sys.canSee(_v.set(a.position.x, a.position.y + 0.5, a.position.z), { range: Math.max(110, def.range + 30), dir: _f, fov: 2.6, air: this.flying });
      this.sys.report(a, u.sees);
    }

    if (mode === 'demob') { this._walkoff(u, dt, d); return; }
    if (u.st === 'walkoff') u.st = 'approach';
    if (mode === 'search' && u.st !== 'hold') {
      if (u.st !== 'search') { this._giveToken(u); u.st = 'search'; u.st2 = 'go'; u.wait = 0; u.gt = 0; }
      this._search(u, dt);
      return;
    }
    if (u.st === 'search') { u.st = 'approach'; u.cover = null; this._cone(u, false); u.a.bhv = 'idle'; }

    // player is in the air out of reach: keep eyes on him, call it in
    const reach = this.flying && this.alt > def.alt;
    if (reach && u.st !== 'hold') {
      this._giveToken(u);
      faceTo(a, pp.x, pp.z);
      a.bhv = 'idle';
      if (d > 40 && u.st !== 'track') walk(W, a, pp.x, pp.z, def.run, dt, false);
      u.st = 'track';
      faceTo(a, pp.x, pp.z);
      if (u.sees && !this.radioT.air) this._radio('Suspect is airborne! Requesting air support.', 'air');
      return;
    }
    if (u.st === 'track') { u.st = 'approach'; u.cover = null; }

    switch (u.st) {
      case 'approach': this._approach(u, dt, d); break;
      case 'cover': this._cover(u, dt, d); break;
      case 'peek': this._peek(u, dt, d); break;
      case 'fire': this._fireState(u, dt, d); break;
      case 'hold': this._hold(u, dt, d); break;
      default: u.st = 'approach';
    }
    // stuck detector (approach / cover movement only)
    if (u.st === 'approach' || u.st === 'cover' || u.st === 'peek') {
      if (Math.hypot(a.position.x - u.lx, a.position.z - u.lz) < 0.2 * dt * 3) u.stuck += dt; else { u.stuck = 0; u.lx = a.position.x; u.lz = a.position.z; }
      if (u.stuck > 2.2) { u.stuck = 0; u.cover = null; u.slot += rnd(-1.4, 1.4); u.R = Math.max(10, u.R * 0.85); u.st = 'approach'; }
    }
  }

  _giveToken(u) { if (u.token) { u.token = false; this.tokens.delete(u); } }
  _takeToken(u) { if (u.token) return true; if (this.tokens.size >= this._maxShooters()) return false; u.token = true; this.tokens.add(u); return true; }

  _approach(u, dt, d) {
    const a = u.a, def = u.def, pp = this.P.position, W = this.W;
    const tx = pp.x + Math.cos(u.slot) * u.R, tz = pp.z + Math.sin(u.slot) * u.R;
    a.bhv = 'idle';
    if (d < u.R + 3 || (u.sees && d < def.range * 0.62)) { u.st = 'cover'; u.cover = null; u.ci = 0; u.t = 0; return; }
    const moved = walk(W, a, tx, tz, def.run, dt);
    if (moved === 0 && Math.hypot(tx - a.position.x, tz - a.position.z) < 3) { u.st = 'cover'; u.cover = null; u.t = 0; }
  }

  _cover(u, dt, d) {
    const a = u.a, def = u.def, pp = this.P.position, W = this.W;
    if (!u.cover) {
      if (!u.cands) u.cands = coverCandidates(W, a.position, pp, u.car?.a?.alive ? u.car.a : null, []).sort((p, q) => Math.hypot(p.x - a.position.x, p.z - a.position.z) - Math.hypot(q.x - a.position.x, q.z - a.position.z));
      for (let k = 0; k < 2 && u.ci < u.cands.length && !u.cover; k++, u.ci++) { const c = u.cands[u.ci]; if (coverOk(this.sys, W, c, pp)) u.cover = c; }
      if (!u.cover && u.ci >= u.cands.length) u.cover = { x: a.position.x, z: a.position.z, kind: 'bare' };
      if (u.cover) u.cands = null; else { a.bhv = 'hide'; faceTo(a, pp.x, pp.z); return; }
      u.t = 0;
    }
    const c = u.cover, dist = Math.hypot(c.x - a.position.x, c.z - a.position.z);
    if (dist > 1.2) { a.bhv = 'idle'; if (!walk(W, a, c.x, c.z, def.run, dt)) u.stuck += dt; if (u.t > 7) { u.cover = { x: a.position.x, z: a.position.z, kind: 'bare' }; } return; }
    // behind cover: crouch until the cooldown is over
    a.bhv = 'hide'; faceTo(a, pp.x, pp.z);
    if (u.cd <= 0 && u.t > 0.8) { u.st = 'peek'; u.t = 0; u.peek = this._peekPos(u); }
  }
  _peekPos(u) {
    const c = u.cover, pp = this.P.position, W = this.W;
    let dx = pp.x - c.x, dz = pp.z - c.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    if (c.kind === 'bare') return { x: c.x, z: c.z };
    for (const s of [u.side, -u.side]) {
      const x = c.x - dz * 2.6 * s + dx * 0.4, z = c.z + dx * 2.6 * s + dz * 0.4;
      if (!isBlocked(W, x, z, 0.5)) return { x, z };
    }
    return { x: c.x, z: c.z };
  }
  _peek(u, dt, d) {
    const a = u.a, def = u.def, pp = this.P.position, W = this.W;
    const pk = u.peek || u.cover;
    a.bhv = 'fight';
    const dist = Math.hypot(pk.x - a.position.x, pk.z - a.position.z);
    if (dist > 0.8) walk(W, a, pk.x, pk.z, 3.8, dt, false);
    faceTo(a, pp.x, pp.z);
    u.sees = u.sees || false;
    if (dist <= 1.4 || u.t > 1.4) {
      const alt = !this.flying || this.alt <= def.alt;
      if (alt && d < def.range && this._los(a.position, 0.5, pp) && this._takeToken(u)) { u.st = 'fire'; u.t = 0; u.shots = 0; u.sh = 0; return; }
      if (u.t > 2.6) {
        u.fail++; u.t = 0;
        if (u.fail >= 2) { u.fail = 0; u.st = 'approach'; u.cover = null; u.cands = null; u.R = Math.max(9, u.R * 0.7); u.slot += rnd(-0.9, 0.9); }
        else { u.st = 'cover'; u.cd = rnd(0.5, 1.2); u.t = 0; }
      }
    }
  }
  _fireState(u, dt, d) {
    const a = u.a, def = u.def, pp = this.P.position;
    a.bhv = 'fight'; faceTo(a, pp.x, pp.z);
    if (this.P.dead) { this._endBurst(u); return; }
    if (u.t < def.tele) return;                                          // telegraph: aim before the burst
    if (!this._losLite(u, a, pp)) { u.lost = (u.lost || 0) + dt; if (u.lost > 0.6) { this._endBurst(u); return; } } else u.lost = 0;
    u.sh -= dt;
    if (u.sh <= 0) {
      u.sh = def.gap; u.shots++;
      fwdOf(a, _f);
      _m.set(a.position.x, a.position.y + 0.45, a.position.z).addScaledVector(_f, 0.7);
      a.shotT = (a.an?.prevShot ?? 0) + 0.6;
      const acc = def.err * (1 + 0.6 * (5 - this.sys.level) / 4);
      this._fire(_m, 95, def.dmg, acc, def.snd, a);
      if (u.shots >= def.burst) this._endBurst(u);
    }
  }
  _losLite(u, a, pp) { u.lt = (u.lt ?? 0) - 1; if (u.lt > 0) return u.lastLos; u.lt = 8; u.lastLos = this._los(a.position, 0.5, pp); return u.lastLos; }
  _endBurst(u) {
    this._giveToken(u);
    u.cd = rnd(u.def.cd[0], u.def.cd[1]) * (1 - (this.sys.level - 1) * 0.08);
    u.st = u.cover ? 'cover' : 'approach'; u.t = 0; u.lost = 0;
    if (u.block) u.st = 'hold';
  }

  _hold(u, dt, d) {                                                      // roadblock crew: keep to the post, stand up to shoot
    const a = u.a, def = u.def, pp = this.P.position, W = this.W;
    const post = u.post;
    if (u.token || u.shots > 0 || u.tele) { /* shooting handled below */ }
    if (Math.hypot(post.x - a.position.x, post.z - a.position.z) > 1.5) { a.bhv = 'idle'; walk(W, a, post.x, post.z, def.run, dt); return; }
    faceTo(a, pp.x, pp.z);
    if (this.mode !== 'active' || d > def.range + 15) { a.bhv = 'hide'; return; }
    if (u.burstOn) {
      a.bhv = 'fight'; u.t += dt;
      if (u.t < def.tele) return;
      u.sh -= dt;
      if (u.sh <= 0) {
        u.sh = def.gap; u.shots++;
        fwdOf(a, _f); _m.set(a.position.x, a.position.y + 0.45, a.position.z).addScaledVector(_f, 0.7);
        a.shotT = (a.an?.prevShot ?? 0) + 0.6;
        this._fire(_m, 95, def.dmg, def.err * 1.3, def.snd, a);
        if (u.shots >= def.burst) { u.burstOn = false; this._giveToken(u); u.cd = rnd(def.cd[0], def.cd[1]); }
      }
      return;
    }
    a.bhv = 'hide';
    const alt = !this.flying || this.alt <= def.alt;
    if (u.cd <= 0 && alt && d < def.range && this._los(a.position, 0.5, pp) && this._takeToken(u)) { u.burstOn = true; u.t = 0; u.shots = 0; u.sh = 0; }
    else if (u.cd <= 0) u.cd = 0.6;
  }

  /** one projectile through the core (gunshot audio + shared bolt pool), aimed with partial lead and a speed-dependent error. */
  _fire(from, speed, dmg, err, sound, shooter) {
    const P = this.P, pp = P.position;
    _w.copy(pp);
    const dist = from.distanceTo(pp);
    const pv = P.velocity;
    if (pv) _w.addScaledVector(pv, Math.min(0.9, dist / speed) * 0.55);
    _cd.copy(_w).sub(from);
    const l = _cd.length() || 1;
    const sp = pv ? Math.min(60, pv.length()) : 0, e = err * (1 + sp / 45);
    _cd.set(_cd.x / l + (Math.random() - 0.5) * 2 * e, _cd.y / l + (Math.random() - 0.5) * 2 * e, _cd.z / l + (Math.random() - 0.5) * 2 * e).normalize();
    this.sys.shoot(from, _cd, speed, dmg, { sound });
    this.stat.shots++;
  }

  // ---- search / patrol --------------------------------------------------------
  _search(u, dt) {
    const a = u.a, def = u.def, W = this.W, sys = this.sys;
    this._cone(u, true);
    a.bhv = 'idle';
    if (u.block) { u.a.bhv = 'hide'; return; }
    const target = sys.state === 'lost' ? sys.lastKnown : sys.searchPoint(u.idx + u.round * 5);
    if (u.st2 === 'go') {
      u.gt += dt;
      const dist = Math.hypot(target.x - a.position.x, target.z - a.position.z);
      if (dist < 3 || u.gt > 40) { u.st2 = 'sweep'; u.wait = rnd(3, 5); u.gt = 0; return; }
      const mv = walk(W, a, target.x, target.z, def.run * 0.62, dt);
      if (mv === 0) u.gt += dt * 4;
    } else {
      u.wait -= dt; u.sweep += dt * 1.1;
      a.group.rotation.y += Math.sin(u.sweep) * dt * 1.3;               // flashlight sweep left / right
      if (u.wait <= 0) { u.st2 = 'go'; u.round++; u.gt = 0; }
    }
  }
  _cone(u, on) {
    if (on) {
      if (!u.cone) {
        const m = this.conePool.pop() || new THREE.Mesh(PROP.cone, PROP.coneM);
        m.position.set(0.18, 0.5, -0.5); m.frustumCulled = false;
        u.a.group.add(m); u.cone = m;
      }
    } else if (u.cone) { u.a.group.remove(u.cone); this.conePool.push(u.cone); u.cone = null; }
  }

  _walkoff(u, dt, d) {
    const a = u.a, W = this.W, pp = this.P.position;
    this._giveToken(u); this._cone(u, false);
    u.st = 'walkoff'; a.bhv = 'idle';
    // toward the own car when it is close, else away from the player
    let tx, tz;
    const car = u.car?.a;
    if (car?.alive && Math.hypot(car.position.x - a.position.x, car.position.z - a.position.z) < 80) { tx = car.position.x; tz = car.position.z; }
    else { const dx = a.position.x - pp.x, dz = a.position.z - pp.z, l = Math.hypot(dx, dz) || 1; tx = a.position.x + dx / l * 30; tz = a.position.z + dz / l * 30; }
    walk(W, a, tx, tz, 3.4, dt);
    const near = car?.alive && Math.hypot(tx - a.position.x, tz - a.position.z) < 3;
    if ((near && this._offscreen(a.position.x, a.position.z)) || (this._offscreen(a.position.x, a.position.z) && d > 70) || d > 260) this._relFoot(u);
    else if (near) { u.wait += dt; if (u.wait > 3) this._relFoot(u); }
  }

  // surround: spread the active foot units evenly on a circle around the player (keeps their order)
  _slots() {
    if (this.sys.level < 2 || this.mode !== 'active') return;
    const pp = this.P.position, L = this.foot.filter((u) => u.a.alive && !u.block && (u.st === 'approach' || u.st === 'cover'));
    if (L.length < 2) return;
    for (const u of L) u._ang = Math.atan2(u.a.position.z - pp.z, u.a.position.x - pp.x);
    L.sort((p, q) => p._ang - q._ang);
    const a0 = L[0]._ang;
    L.forEach((u, i) => {
      const target = a0 + (i / L.length) * TAU;
      let df = ((target - u.slot) % TAU + TAU + Math.PI) % TAU - Math.PI;
      u.slot += df * 0.5;
    });
  }

  // ===========================================================================
  // shared: sirens, lights, release
  // ===========================================================================
  _offscreen(x, z) {
    const cd = this.camDir, cam = this.cam;
    if (!cd || !cam) return true;
    const p = cam.position, dx = x - p.x, dz = z - p.z, l = Math.hypot(dx, dz);
    if (l < 25) return false;
    return (dx * cd.x + dz * cd.z) / l < 0.3;
  }
  _radio(text, key) {
    const t = this.t;
    if (this.radioT[key] && t - this.radioT[key] < 25) return;
    this.radioT[key] = t;
    this.sys.radio?.(text);
  }

  _sirens(stopAll = false) {
    const pp = this.P.position, L = [];
    if (!stopAll) for (const u of this.cars) if (u.siren && u.a.alive && u.a.group.visible) L.push([Math.hypot(u.a.position.x - pp.x, u.a.position.z - pp.z), u]);
    L.sort((p, q) => p[0] - q[0]);
    const on = new Set();
    for (let i = 0; i < Math.min(2, L.length); i++) if (L[i][0] < 100) on.add(L[i][1]);   // only the sirens close to the player (a crowd of far emitters starved the audio budget)
    for (const u of this.cars) {
      if (on.has(u)) {
        if (!u.em && audio.ctx) u.em = audio.createEmitter('siren');
        u.em?.set(u.a.position, 1);
      } else if (u.em) { u.em.stop(); u.em = null; }
    }
    this.sirens = on.size;
  }
  _flash(dt) {
    this.flashT += dt;
    let any = false;
    for (const u of this.cars) if (u.lit && u.a.alive && u.a.group.visible && (u.a.ex.barR.visible)) { any = true; break; }
    if (!any) return;
    const ph = Math.floor(this.flashT * 5.5) % 2 === 0;
    BAR.red.color.setHex(ph ? 0xff2a1a : 0x2a0808); BAR.blue.color.setHex(ph ? 0x0a0a30 : 0x2a5aff);
  }

  // periodic housekeeping: keep wreck/dead cleanup + release out-of-range block crew
  _sweep(dt) {
    this._swT = (this._swT || 0) - dt; if (this._swT > 0) return; this._swT = 2;
    for (const u of [...this.foot]) if (!u.a.group.visible && !u.a.alive) this._relFoot(u);
    if (this.mode === 'demob' && !this.cars.length && !this.foot.length && !this.blocks.length) this.demob = false;
  }

  _relFoot(u) {
    const i = this.foot.indexOf(u); if (i < 0) return;
    this.foot.splice(i, 1);
    this._giveToken(u); this._cone(u, false);
    const a = u.a; a.onHit = null;
    this._unreg(a);
    this.A.release(a);
    if (u.car) { const k = u.car.crew.indexOf(u); if (k >= 0) u.car.crew.splice(k, 1); }
    if (u.block) { const k = u.block.crew.indexOf(u); if (k >= 0) u.block.crew.splice(k, 1); }
  }
  _relCar(u) {
    const i = this.cars.indexOf(u); if (i < 0) return;
    this.cars.splice(i, 1);
    this.tokens.delete(u);
    if (u.em) { u.em.stop(); u.em = null; }
    const c = u.a; c.onHit = null; c.ex.turret.rotation.y = 0;
    for (const f of this.foot) if (f.car === u) f.car = null;   // crew must not walk to a pooled car that now belongs to someone else
    this._unreg(c);
    this.A.release(c);
    if (u.block) { const k = u.block.cars.indexOf(u); if (k >= 0) u.block.cars.splice(k, 1); }
  }
  _relBlock(b) {
    const i = this.blocks.indexOf(b); if (i >= 0) this.blocks.splice(i, 1);
    for (const u of [...b.cars]) this._relCar(u);
    for (const u of [...b.crew]) this._relFoot(u);
    for (const m of b.props) m.visible = false;
    b.props.length = 0;
  }
}

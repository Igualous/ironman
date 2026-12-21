// ---------------------------------------------------------------------------
// Boss framework for the recurring villains.
//   * phases: each one changes the combat STYLE (movement, attacks, armor), not
//     only the HP; thresholds are fractions of the health bar
//   * armor / exposure: damage taken = raw * (1 - armor) * exposure; the bar
//     shows ARMORED / SHIELDED / EXPOSED so the player can read the fight
//   * parts: optional destructible parts (hit-tested as spheres, like the
//     Leviathan) with their own health and consequences
//   * projectile pool (bolts, orbs, shootable homing missiles), delayed ground
//     blasts with telegraph rings, support drones, flee / phase-shift beats
// A brain (brains.js) only supplies per-phase `enter` / `tick` functions.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { t } from '../../i18n/index.js';
import { bus } from '../bus.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
export const rnd = (a, b) => a + Math.random() * (b - a);
const Z = new THREE.Vector3(0, 0, 1);

// ------------------------------------------------------------------ HUD bar
let bar = null;
const CSS = `
#vilBar { position:absolute; left:50%; top:62px; transform:translateX(-50%); width:520px; display:none; font-family:Rajdhani,'Segoe UI',sans-serif; color:var(--hud); pointer-events:none; text-align:center; z-index:6; }
#vilBar .n { font-size:13px; letter-spacing:.42em; font-weight:700; color:var(--vc,#ff4fd0); text-shadow:0 0 8px #000; }
#vilBar .s { font-size:10px; letter-spacing:.22em; opacity:.75; margin:1px 0 4px; }
#vilBar .b { position:relative; height:9px; background:rgba(0,0,0,.55); border:1px solid var(--vc,#ff4fd0); }
#vilBar .f { height:100%; width:100%; background:linear-gradient(90deg,var(--vc,#ff4fd0),#fff4); transition:width .12s; }
#vilBar .f.hit { filter:brightness(2.2); }
#vilBar .tk { position:absolute; top:-2px; width:2px; height:13px; background:#fff; opacity:.7; }
#vilBar .st { margin-top:4px; font-size:11px; letter-spacing:.3em; font-weight:700; }
#vilBar .st.arm { color:#9fb4c8; } #vilBar .st.exp { color:#ffd24a; text-shadow:0 0 8px #ffb000; } #vilBar .st.shd { color:#6fe3ff; }
#vilBar .pt { margin-top:3px; font-size:10px; letter-spacing:.14em; display:flex; justify-content:center; gap:10px; flex-wrap:wrap; }
#vilBar .pt i { font-style:normal; padding:0 5px; border:1px solid currentColor; opacity:.9; }
#vilBar .pt i.x { opacity:.3; text-decoration:line-through; } #vilBar .pt i.w { color:#ffd24a; }
`;
function ensureBar() {
  if (bar) return bar;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const el = document.createElement('div'); el.id = 'vilBar';
  el.innerHTML = '<div class="n"></div><div class="s"></div><div class="b"><div class="f"></div></div><div class="st"></div><div class="pt"></div>';
  (document.getElementById('hud') || document.body).appendChild(el);
  bar = { el, n: el.children[0], s: el.children[1], b: el.children[2], f: el.children[2].firstChild, st: el.children[3], pt: el.children[4], key: '', pkey: '' };
  return bar;
}
export function hideBar() { if (bar) bar.el.style.display = 'none'; }

// -------------------------------------------------------------- projectiles
const GEO = {};
class Shots {
  constructor(scene, boss) {
    this.boss = boss; this.scene = scene; this.list = [];
    GEO.box ||= new THREE.BoxGeometry(0.3, 0.3, 1);
    GEO.mat ||= new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    const N = 56; this.N = N;
    this.mesh = new THREE.InstancedMesh(GEO.box, GEO.mat, N); this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    scene.add(this.mesh);
    this.pool = []; for (let i = 0; i < N; i++) this.pool.push({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, dmg: 0, size: 1, len: 2.4, color: new THREE.Color(), kind: 'bolt', turn: 0, blast: 0, ent: null, trail: 0 });
  }
  fire(kind, from, dir, { speed = 120, dmg = 7, color = 0xff7a30, size = 0.8, len = 2.6, life = 4, turn = 0, blast = 0, shootable = false, hp = 14 } = {}) {
    const s = this.pool.find((x) => !x.on); if (!s) return null;
    s.on = true; s.kind = kind; s.p.copy(from); s.v.copy(dir).normalize().multiplyScalar(speed); s.speed = speed;
    s.dmg = dmg * this.boss.dmgK; s.size = size; s.len = len; s.life = life; s.turn = turn; s.blast = blast; s.color.set(color); s.trail = 0;
    if (shootable) {
      const en = this.boss.ctx.enemies;
      const e = { kind: 'missile', label: 'MISSILE', alive: true, health: hp, maxHealth: hp, radius: 1.5, position: s.p, group: null, noAlly: true, takeDamage: (a, h) => { if (!e.alive) return; e.alive = false; this._pop(s, true); const i = en.list.indexOf(e); if (i >= 0) en.list.splice(i, 1); s.on = false; s.ent = null; this.boss.ctx.fx.sparks?.(s.p.clone(), s.color); } };
      s.ent = e; en.list.push(e);
    }
    return s;
  }
  _pop(s, safe) {
    const fx = this.boss.ctx.fx;
    fx.explosion?.(s.p.clone(), s.blast ? 0.9 + s.blast * 0.05 : 0.5, false);
    if (!safe && s.blast) {
      const P = this.boss.P;
      if (P.position.distanceTo(s.p) < s.blast && !P.dead) P.takeDamage(s.dmg, s.p);
    }
  }
  clear() {
    const en = this.boss.ctx.enemies;
    for (const s of this.pool) { if (s.ent) { const i = en.list.indexOf(s.ent); if (i >= 0) en.list.splice(i, 1); s.ent.alive = false; s.ent = null; } s.on = false; }
    this.mesh.count = 0;
  }
  dispose() { this.clear(); this.scene.remove(this.mesh); }
  update(dt) {
    const P = this.boss.P, ctx = this.boss.ctx, W = ctx.world;
    let n = 0;
    const m4 = this._m || (this._m = new THREE.Matrix4()), q = this._q || (this._q = new THREE.Quaternion()), sc = this._s || (this._s = new THREE.Vector3());
    for (const s of this.pool) {
      if (!s.on) continue;
      s.life -= dt;
      if (s.turn > 0 && !P.dead) {   // homing: rotate velocity toward the player, capped turn rate
        _a.copy(P.position).sub(s.p).normalize(); _b.copy(s.v).normalize();
        _b.lerp(_a, Math.min(1, s.turn * dt)).normalize(); s.v.copy(_b).multiplyScalar(s.speed);
      }
      const steps = Math.max(1, Math.ceil(s.speed * dt / 3));
      let dead = s.life <= 0, hitP = false;
      for (let i = 0; i < steps && !dead; i++) {
        s.p.addScaledVector(s.v, dt / steps);
        if (!P.dead && s.p.distanceToSquared(_c.copy(P.position)) < (1.9 * (P.def?.stats?.scale || 1) + s.size * 0.5) ** 2) { P.takeDamage(s.dmg, s.p); hitP = true; dead = true; }
        else if (s.p.y < W.groundHeight(s.p.x, s.p.z) || W.pointInSolid(s.p)) { dead = true; }
      }
      if (s.kind === 'missile' && (s.trail -= dt) <= 0) { s.trail = 0.05; ctx.fx.smoke?.(s.p.clone(), _a.set(0, 1, 0), 1.1, 0.35, 0.3); }
      if (dead) {
        this._pop(s, hitP && !s.blast);
        if (s.ent) { const i = ctx.enemies.list.indexOf(s.ent); if (i >= 0) ctx.enemies.list.splice(i, 1); s.ent.alive = false; s.ent = null; }
        s.on = false; continue;
      }
      if (n < this.N) {
        q.setFromUnitVectors(Z, _a.copy(s.v).normalize());
        m4.compose(s.p, q, sc.set(s.size, s.size, s.len * (s.kind === 'orb' ? 0.5 : 1)));
        this.mesh.setMatrixAt(n, m4); this.mesh.setColorAt(n, s.color); n++;
      }
    }
    this.mesh.count = n; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

// ------------------------------------------------- vulnerability aura (shared)
let AURA = null;
function aura() {
  if (AURA) return AURA;
  const mk = (c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide });
  AURA = { geo: new THREE.SphereGeometry(1, 16, 12), exp: mk(0xffc030), shd: mk(0x4fd8ff), arm: mk(0x8aa0b8) };
  return AURA;
}

// -------------------------------------------------------------------- Boss
export class Boss {
  // def: villain definition (defs.js); opts: {level, special, hpK, pos, model, onFlee, onDeath, partsDef}
  constructor(def, ctx, opts) {
    this.def = def; this.ctx = ctx; this.P = ctx.player; this.special = !!opts.special;
    this.lvl = opts.level || 0;
    this.dmgK = (1 + this.lvl * 0.1) * (opts.dmgK || 1);
    const hp = Math.round(def.hp * (1 + this.lvl * 0.18) * (this.special ? 1.35 : 1) * (opts.hpK || 1));
    this.maxHp = hp; this.hp = hp * (opts.hpFrac ?? 1);
    this.model = opts.model; this.group = this.model.group;
    this.pos = this.group.position; this.vel = new THREE.Vector3(); this.pos.copy(opts.pos);
    this.fleeable = !!opts.fleeable; this.fleeFrac = def.fleeFrac;
    this.onFlee = opts.onFlee; this.onDeath = opts.onDeath;
    this.armor = 0; this.expo = 1; this.tag = ''; this.tagKind = 'arm';
    this.inv = 0; this.tt = 0; this.t = 0; this.phase = -1; this.alive = true; this.fled = false; this.state = 'idle';
    this.cds = {}; this.delayed = []; this.minions = []; this.hitFlash = 0; this.assistLog = 0;
    this.shots = new Shots(ctx.scene, this);
    this.parts = null; this.partList = [];
    this.stunT = 0; this.cloak = 0;
    this.phases = def.phases;
    this.c = {
      kind: 'villain', label: def.name, group: this.group, alive: true, maxHealth: this.maxHp, radius: def.radius, position: this.pos,
      noAlly: true, boss: this, takeDamage: (a, h) => this.hit(a, h), knock: () => {},
      // melee / Hulk call enemies._damage(c, ..) which only lowers `health` and then calls onHit: health is a live view
      // of the boss HP (writes ignored) and onHit routes the blow through hit() so armor / parts / phases always apply
      onHit: (a, h) => this.hit(a, h),
    };
    Object.defineProperty(this.c, 'health', { get: () => (this.alive ? this.hp : 0), set: () => {}, enumerable: true });
    const A = aura(); this.aura = new THREE.Mesh(A.geo, A.exp); this.aura.visible = false; this.aura.frustumCulled = false; this.group.add(this.aura);
    this._smk = 0;
    ctx.enemies.list.push(this.c);
    ctx.scene.add(this.group);
    if (this.model.extras) for (const o of this.model.extras) ctx.scene.add(o);   // scene-space props owned by the model (turrets, floor traps)
    if (opts.partsDef) this._mkParts(opts.partsDef);
    ensureBar();
    this._enter(this.phaseFor(this.hpF));
  }
  get hpF() { return this.hp / this.maxHp; }
  phaseFor(f) { let i = 0; for (let k = 0; k < this.phases.length; k++) if (f <= this.phases[k].from) i = k; return i; }
  get ph() { return this.phases[this.phase]; }

  // ---------------------------------------------------------------- parts
  _mkParts(defs) {
    this.partList = defs.map((d) => ({ ...d, max: d.hp, dead: false, center: new THREE.Vector3(), anchor: this.model.anchors[d.id] }));
    this.c.parts = this.partList.map((p) => ({ center: p.center, r: p.r, ref: p }));
    this.hull = this.partList.find((p) => p.hull);
  }
  part(id) { return this.partList.find((p) => p.id === id); }
  partAlive(id) { const p = this.part(id); return !!p && !p.dead; }
  _syncParts() {
    for (const p of this.partList) { if (p.anchor) p.anchor.getWorldPosition(p.center); }
    this.c.parts = this.partList.filter((p) => (!p.dead || p.hull) && !p.off).map((p) => ({ center: p.center, r: p.r, ref: p }));
  }
  breakPart(p, silent) {
    if (p.dead) return; p.dead = true; p.hp = 0;
    this.model.breakPart?.(p.id);
    if (!silent) { this.ctx.fx.explosion(p.center.clone(), 1.6, false); this.say('part_' + p.id, true); this.ctx.hud.alert?.(t(p.label) + ' ' + t('DESTROYED'), 'warn', 1.6); }
    this.c.parts = this.partList.filter((q) => (!q.dead || q.hull) && !q.off).map((q) => ({ center: q.center, r: q.r, ref: q }));
    this.def.onPartBreak?.(this, p);
  }

  // --------------------------------------------------------------- damage
  hit(a, hp) {
    if (!this.alive || this.fled || this.inv > 0) { if (hp && this.inv > 0) this.ctx.fx.sparks?.(hp.clone(), new THREE.Color(0.7, 0.9, 1)); return; }
    let mult = (1 - this.armor) * this.expo;
    if (this.partList.length) {
      let best = null, bd = 1e9;
      for (const p of this.partList) { if ((p.dead && !p.hull) || p.off) continue; const d = hp ? p.center.distanceTo(hp) - p.r : 0; if (d < bd) { bd = d; best = p; } }
      const p = best || this.hull;
      if (p.shield && !this.part(p.shield)?.dead) mult *= 0.15;     // plate guarded by another part
      mult *= p.armor ?? 1;
      if (p !== this.hull) {
        const d = a * mult * (p.weak ? 1.6 : 1);
        p.hp -= d; p.flash = 0.12;
        if (p.hp <= 0) this.breakPart(p);
        this._dealt(Math.max(d * (p.share ?? 0.5), 0.2) / 1);
        if (hp) this.ctx.fx.sparks?.(hp.clone(), new THREE.Color(1, 0.8, 0.4));
        return;
      }
    }
    this._dealt(a * mult);
    if (hp) this.ctx.fx.sparks?.(hp.clone(), mult < 0.3 ? new THREE.Color(0.6, 0.7, 0.8) : new THREE.Color(1, 0.8, 0.4));
    this.def.onHit?.(this, a);
  }
  _dealt(d) {
    this.hitFlash = 0.1;
    let floor = 0;
    if (this.fleeable) floor = this.fleeFrac * this.maxHp;
    this.hp -= d;
    if (this.fleeable && this.hp <= floor) { this.hp = floor; this._flee(); return; }
    const np = this.phaseFor(this.hpF);
    if (np > this.phase) this._enter(np, true);
    if (this.hp <= 0) this._die();
  }
  assist(amount) { if (this.alive && !this.fled) { this._dealt(amount); this.assistLog++; } }
  _enter(i, shift = false) {
    this.phase = i; this.t = 0; this.cds = {}; this.delayed.length = 0;
    this.armor = 0; this.expo = 1; this.tag = '';
    if (shift) { this.inv = 1.3; this.ctx.fx.ring(this.pos.clone(), new THREE.Color(this.def.color), 22, 0.9); this.ctx.hud.alert?.(t(this.phases[i].name), 'warn', 2); }
    this.phases[i].enter?.(this, shift);
    if (shift) this.say('phase' + i);
    this.model.setPhase?.(i, this);
    bus.emit('villain:phase', { boss: this, id: this.def.id, phase: i });
  }
  _flee() {
    if (this.fled) return;
    this.fled = true; this.inv = 99; this.state = 'flee'; this.fleeT = 0;
    this.say('flee', true);
    this.ctx.fx.ring(this.pos.clone(), new THREE.Color(this.def.color), 30, 1.1);
    this.def.flee?.start?.(this);
    bus.emit('villain:flee', { boss: this, id: this.def.id });
  }
  _die() {
    if (!this.alive) return;
    this.alive = false; this.shots.clear(); this.def.onDispose?.(this);
    this.say('defeat', true);
    this.ctx.enemies._damage(this.c, 5, this.pos.clone());   // explosion + kill callbacks of the shared manager
    hideBar();
    bus.emit('villain:defeat', { boss: this, id: this.def.id });
    this.onDeath?.(this);
  }

  // -------------------------------------------------------------- helpers
  say(key, now) {
    const L = this.def.lines[key]; if (!L) return;
    if (!now && this._sayT > this.tt - 5) return;
    this._sayT = this.tt;
    const s = Array.isArray(L) ? L[(Math.random() * L.length) | 0] : L;
    this.ctx.hud.jarvis(t(s), this.def.name);
  }
  cd(name, every, jitter = 0.2) {   // true once every `every` seconds
    const v = this.cds[name] ?? (this.cds[name] = every * rnd(0.3, 0.8));
    if (this.tt < v) return false;
    this.cds[name] = this.tt + every * rnd(1 - jitter, 1 + jitter);
    return true;
  }
  armorTag(a, kind, label) { this.armor = a; this.tag = label || ''; this.tagKind = kind || 'arm'; }
  expose(mult, label) { this.expo = mult; this.tag = label || ('EXPOSED +' + Math.round((mult - 1) * 100) + '%'); this.tagKind = 'exp'; }
  dir(to, out = _b) { return out.copy(to).sub(this.pos).normalize(); }
  face(dt, rate = 8) {
    const P = this.P.position, a = Math.atan2(P.x - this.pos.x, P.z - this.pos.z);
    let d = a - this.group.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.group.rotation.y += d * Math.min(1, rate * dt);
  }
  // steer toward `to` with velocity smoothing; keeps above roofs and ground
  seek(to, speed, dt, accel = 2.5, minH = 6) {
    _a.copy(to).sub(this.pos); const d = _a.length();
    _a.multiplyScalar(d > 1e-3 ? Math.min(speed, d * 2.2) / d : 0);
    this.vel.lerp(_a, 1 - Math.exp(-accel * dt));
    this.pos.addScaledVector(this.vel, dt);
    this.keepAbove(minH, dt);
  }
  keepAbove(minH, dt) {
    const W = this.ctx.world, g = Math.max(W.groundHeight(this.pos.x, this.pos.z), W.supportHeight(this.pos.x + this.vel.x * 0.5, this.pos.z + this.vel.z * 0.5) || 0);
    if (this.pos.y < g + minH) { this.pos.y += (g + minH - this.pos.y) * Math.min(1, dt * 6); this.vel.y = Math.max(this.vel.y, 0); }
    if (W.pointInSolid(this.pos)) { this.pos.y += 40 * dt; this.vel.y = Math.max(this.vel.y, 14); }
  }
  orbit(dist, height, w, dt, speed = 38) {
    this.ang = (this.ang ?? Math.random() * 6.28) + w * dt;
    const P = this.P.position;
    _c.set(P.x + Math.cos(this.ang) * dist, P.y + height, P.z + Math.sin(this.ang) * dist);
    this.seek(_c, speed, dt);
  }
  groundY(x = this.pos.x, z = this.pos.z) { return this.ctx.world.groundHeight(x, z); }
  muzzle(off, out = _a) { return this.model.muzzle ? this.model.muzzle(off, out) : out.copy(this.pos); }
  fire(kind, from, to, o = {}) {
    const d = _b.copy(to).sub(from);
    if (o.spread) { d.x += rnd(-o.spread, o.spread); d.y += rnd(-o.spread, o.spread) * 0.6; d.z += rnd(-o.spread, o.spread); }
    return this.shots.fire(kind, from, d, o);
  }
  aimAt(lead = 0) { const P = this.P; return _c.copy(P.position).addScaledVector(P.velocity || _a.set(0, 0, 0), lead); }
  // ground blast with telegraph ring: lands after `delay` seconds
  aoe(pos, R, delay, dmg, color = 0xff6030, { air = false, fn = null } = {}) {
    const p = pos.clone();
    this.ctx.fx.ring(p, new THREE.Color(color), R, delay);
    this.delayed.push({ t: delay, fn: () => {
      this.ctx.fx.explosion(p.clone(), Math.min(2.4, R / 8), false);
      const P = this.P; if (!P.dead && !(air && false)) {
        const dx = P.position.x - p.x, dz = P.position.z - p.z, dy = P.position.y - p.y;
        if (Math.hypot(dx, dz) < R && dy < R * 0.9 + 3) P.takeDamage(dmg * this.dmgK, p);
      }
      fn?.(p);
    } });
  }
  spawnDrones(n, label, hpMul = 1) {
    const en = this.ctx.enemies; const out = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28 + rnd(0, 1);
      const d = en.spawnDrone(_a.set(this.pos.x + Math.cos(a) * 14, this.pos.y + rnd(2, 8), this.pos.z + Math.sin(a) * 14).clone());
      d.label = label; d.health *= hpMul; d.maxHealth *= hpMul; d.noAlly = false; d.villain = this;
      this.minions.push(d); out.push(d);
    }
    return out;
  }
  minionsAlive() { this.minions = this.minions.filter((m) => m.alive); return this.minions.length; }

  // ------------------------------------------------------------- per frame
  update(dt) {
    if (!this.alive) { this.shots.update(dt); return; }
    this.tt += dt; this.t += dt;
    if (this.inv > 0 && this.inv < 50) this.inv -= dt;
    if (this.hitFlash > 0) this.hitFlash -= dt;
    for (let i = this.delayed.length - 1; i >= 0; i--) { const d = this.delayed[i]; d.t -= dt; if (d.t <= 0) { this.delayed.splice(i, 1); d.fn(); } }
    if (this.fled) this._fleeing(dt);
    else if (this.stunT > 0) { this.stunT -= dt; this.vel.multiplyScalar(Math.exp(-3 * dt)); this.pos.addScaledVector(this.vel, dt); }
    else this.ph.tick?.(this, dt);
    if (this.special && !this.fled) this.def.special?.tick?.(this, dt);
    if (this.partList.length) this._syncParts();
    this.shots.update(dt);
    this.model.update(dt, this);
    this._fxState(dt);
    this._bar();
  }
  // visible state: aura = vulnerability (gold exposed / cyan shielded / grey armored), smoke + sparks as the hull fails
  _fxState(dt) {
    const A = aura(), a = this.aura;
    const k = this.expo > 1.05 ? A.exp : this.armor >= 0.6 ? A.shd : this.armor >= 0.3 ? A.arm : null;
    a.visible = !!k && !this.fled && this.cloak < 0.6;
    if (a.visible) { a.material = k; a.scale.setScalar(this.def.radius / (this.group.scale.x || 1) * (1 + Math.sin(this.tt * 6) * 0.04)); }
    const f = this.hpF;
    if (f < 0.55 && (this._smk -= dt) <= 0) {
      this._smk = f < 0.25 ? 0.07 : 0.16;
      this.ctx.fx.smoke?.(this.pos.clone(), _a.set(0, 2, 0), 1.2, 0.3, 0.1);
      if (f < 0.25) this.ctx.fx.sparks?.(this.pos.clone(), new THREE.Color(1, 0.6, 0.2));
    }
  }
  _free() {
    this.def.onDispose?.(this);
    this.ctx.scene.remove(this.group);
    if (this.model.extras) for (const o of this.model.extras) { this.ctx.scene.remove(o); o.traverse((x) => { if (x.geometry && x.geometry !== AURA?.geo) x.geometry.dispose(); }); }
    this.group.traverse((o) => { if (o.geometry && o.geometry !== AURA?.geo) o.geometry.dispose(); });
    this.model.dispose?.();
  }
  _fleeing(dt) {
    this.fleeT += dt;
    const F = this.def.flee;
    F.tick ? F.tick(this, dt) : this.seek(_c.set(this.pos.x + this.vel.x + 1, this.pos.y + 80, this.pos.z + 30), 90, dt, 1.5, 4);
    if (this.fleeT > (F.dur || 4)) { this.alive = false; this.c.alive = false; this.shots.clear(); hideBar(); const i = this.ctx.enemies.list.indexOf(this.c); if (i >= 0) this.ctx.enemies.list.splice(i, 1); this._free(); this.onFlee?.(this); }
  }
  _bar() {
    const B = bar; if (!B) return;
    B.el.style.display = 'block'; B.el.style.setProperty('--vc', this.def.color);
    const key = this.def.name + this.phase;
    if (B.key !== key) {
      B.key = key; B.n.textContent = t(this.def.name);
      B.b.querySelectorAll('.tk').forEach((e) => e.remove());
      for (const p of this.phases) if (p.from < 1) { const k = document.createElement('div'); k.className = 'tk'; k.style.left = (p.from * 100) + '%'; B.b.appendChild(k); }
    }
    B.s.textContent = `${t('PHASE')} ${this.phase + 1}/${this.phases.length} · ${t(this.ph.name)}${this.special ? ' · ' + t('SPECIAL BATTLE') : ''}`;
    B.f.style.width = Math.max(0, this.hpF * 100).toFixed(1) + '%';
    B.f.classList.toggle('hit', this.hitFlash > 0);
    const tg = this.fled ? 'RETREATING' : this.inv > 0 && this.inv < 50 ? 'PHASE SHIFT' : this.tag;
    const k = this.fled ? 'arm' : this.inv > 0 ? 'shd' : this.tagKind;
    B.st.className = 'st ' + k; B.st.textContent = tg ? t(tg) : '';
    if (this.partList.length) {
      const h = this.partList.filter((p) => !p.hull && !p.off).map((p) => `<i class="${p.dead ? 'x' : p.weak && !(p.shield && !this.part(p.shield)?.dead) ? 'w' : ''}">${t(p.label)}${p.dead ? '' : ' ' + Math.ceil(p.hp / p.max * 100) + '%'}</i>`).join('');
      if (h !== B.pkey) { B.pkey = h; B.pt.innerHTML = h; }
    } else if (B.pkey) { B.pkey = ''; B.pt.innerHTML = ''; }
  }

  dispose() {
    this.alive = false; this.c.alive = false;
    this.shots.dispose();
    for (const m of this.minions) if (m.alive) { m.alive = false; this.ctx.scene.remove(m.group); m.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); const i = this.ctx.enemies.list.indexOf(m); if (i >= 0) this.ctx.enemies.list.splice(i, 1); }
    this.minions.length = 0;
    const i = this.ctx.enemies.list.indexOf(this.c); if (i >= 0) this.ctx.enemies.list.splice(i, 1);
    this._free(); this.shots.mesh.dispose?.();
    hideBar();
  }
}

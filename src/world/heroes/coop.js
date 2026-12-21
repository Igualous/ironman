// ---------------------------------------------------------------------------
// Cooperative AI of the Free Roam heroes (2+ heroes, and the player, fighting
// together). One Coop per HeroDirector; the Ally brain (src/story/ch3/ally.js)
// reaches it through three generic hooks that are null in the campaign:
//   coop.pick(a, B)       the hero's current target (allocated here)
//   coop.slotOf(a, tg)    a ring slot beside the target (instead of "walk at it")
//   coop.control(a,dt,B)  true while co-op owns the frame: retreat / dodge a
//                         telegraphed blast / keep apart / hold a boss ring
// Rules (all at ~3 Hz, per-frame work is only movement):
//  * TARGETS: every foe has "claims" (heroes aimed at it). A hero scores foes
//    with the Ally's own taste (-distance, role bonuses) + DANGER (boss minions,
//    foes holding a hostage, harassing the player / the Hulk's...) - CLAIM
//    penalty (heavy for ordinary foes, light for dangerous ones: they may be
//    shared) + stickiness. Foes close to the kill-gate floor are left to the
//    player (penalty, and foeOk already hides the last 6%).
//  * BOSS: a live villain (kind 'villain') within 150 m becomes the focus of all
//    heroes: its minions / escorts are scored first and every hero holds a ring
//    around it (heroes cannot hurt it: noAlly), far enough to stay out of the
//    close blasts.
//  * SPACE: heroes that fight around the same centre share a circle; each one
//    gets a sector (equal angular split from the current positions) with a
//    role radius (hawk far, widow mid, cap / spider / thor near, thor and widow
//    flank), a personal slow orbit and jitter; slots are checked on the ground,
//    kept >= SEP apart and away from the player.
//  * RETREAT: under 35% HP a hero leaves the fight (45-65 m directly away),
//    rests (faster regeneration) and returns at 75% (or after 45 s).
//  * TELEGRAPHS: long fx.ring calls (>= 0.7 s, R >= 5) near a live boss are
//    blast warnings: heroes inside run out of the circle before it lands.
//  * SPECIALS: each hero primes its signature move on a dangerous target on a
//    personal 10-18 s cooldown (Cap shield, Thor lightning, Hawk explosive
//    arrow, Spider web).
//  * bigevent:assist / villains / rescues bring 1-2 heroes (preset cap kept).
// Hero damage stays behind the kill gate (host.js): nothing here deals damage.
// ---------------------------------------------------------------------------
import { bus } from '../bus.js';
import { flat, groundOk, pickCorner, clearLine } from './spots.js';
import { largeHulkBusy } from './hulkroam.js';
import { NAMES } from './lines.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const ROLE = {
  cap: { r: [2.4, 8], near: 0.35, reach: 60, jit: 0.25, sp: 0.8 },
  thor: { r: [3, 10], near: 0.25, reach: 60, jit: 0.7, sp: 1 },
  widow: { r: [12, 24], near: 0.05, reach: 60, jit: 0.7, sp: 0.8 },
  hawk: { r: [30, 44], near: 0, reach: 140, jit: 0.25, sp: 0.8 },
  spider: { r: [2.2, 5.5], near: 0.4, reach: 60, jit: 0.5, sp: 0.8 },
};
export const COOP = {
  SEP: 8,               // minimum distance between ring slots (m)
  NOW_SEP: 4.5,         // two heroes closer than this sidestep
  RETREAT_AT: 0.35, BACK_AT: 0.75, RETREAT_MAX: 45,
  DANGER: 80,           // a foe at least this dangerous may be shared by several heroes (lighter claim penalty)
  BOSS_R: 150,
};
const TEL_PAD = 3;

export class Coop {
  constructor(dir) {
    this.dir = dir; this.D = dir.D; this.fx = dir.fx;
    this.plans = new Map();      // hero id -> plan
    this.claims = new Map();     // foe -> [hero ids]   (last allocation)
    this.tels = [];              // telegraphed blasts { x, z, R, until, hit: Set }
    this.boss = null; this.bossSeen = new Set();
    this.acc = 0; this.tick1 = 0; this.vSeen = new Set(); this.vLast = -1e9; this.rescued = new Set();
    this.stats = { retreats: 0, returns: 0, dodges: 0, specials: 0, assists: 0, rescueHelp: 0, villainAllies: 0, switches: 0 };
    this.on = !/[?&]nocoop\b/.test(location.search);   // ?nocoop: the campaign brain, for A/B in the bench
    // fx.ring is the Boss' blast warning (Boss.aoe): watch it, without touching the boss code
    const fx = this.fx;
    if (fx && typeof fx.ring === 'function') {
      const orig = fx.ring;
      this._ringHook = function (pos, color, R, dur, n) { try { coop._tel(pos, R, dur); } catch { /* never break the fx */ } return orig.call(fx, pos, color, R, dur, n); };
      const coop = this; fx.ring = this._ringHook;
    }
    this._off = bus.on('bigevent:assist', (e) => this.assist(e?.pos, e?.id));
  }
  dispose() {
    this._off?.();
    if (this.fx && this.fx.ring === this._ringHook) delete this.fx.ring;
    this.plans.clear(); this.claims.clear(); this.tels.length = 0;
  }
  forget(E) { this.plans.delete(E.id); }

  // ------------------------------------------------------------ telegraphs
  _tel(pos, R, dur) {
    if (!pos || dur < 0.7 || R < 5) return;
    const b = this._bosses();
    if (!b.some((e) => flat(e.position, pos) < 160)) return;
    this.telegraph(pos, R, dur);
  }
  telegraph(pos, R, dur) { this.tels.push({ x: pos.x, z: pos.z, R, until: this.dir.time + dur, hit: new Set() }); }

  _bosses() {
    const out = [];
    for (const e of this.dir.enemies.list) if (e.alive && e.kind === 'villain' && e.position && !e.fled) out.push(e);
    return out;
  }

  // ------------------------------------------------------------ scoring
  danger(e, P, boss = this.boss) {
    let s = 0;
    if (e.kind === 'villain') s += 200;
    if (boss && e.villain && boss.boss && e.villain === boss.boss) s += 90;
    else if (boss && flat(e.position, boss.position) < 55) s += 35;
    if (e.hostage) s += 75;
    if (P) { const d = e.position.distanceTo(P); if (d < 22) s += 40; else if (d < 48) s += 22; }
    if (e.heavy) s += 20;
    const f0 = e.maxHealth || 0;
    if (f0) { const f = e.health / f0; if (f < 0.5) s -= 70; else if (f < 0.65) s -= 25; }   // nearly at the gate floor: leave it to the player
    return s;
  }
  claimsOf(e) { return this.claims.get(e)?.length || 0; }
  // for the Hulk's own target picker: penalty for a foe other heroes already work on
  claimPenalty(e, who = 'hulk') {
    const c = this.claims.get(e); if (!c) return 0;
    const n = c.filter((id) => id !== who).length;
    return n ? n * (this.danger(e, this.D.player.position) >= COOP.DANGER ? 25 : 55) : 0;
  }

  // ------------------------------------------------------------ the 3 Hz brain
  update(dt, active) {
    if (!this.on) return;
    this.acc += dt;
    for (let i = this.tels.length - 1; i >= 0; i--) if (this.tels[i].until < this.dir.time - 0.3) this.tels.splice(i, 1);
    if (this.acc < 0.3) return;
    const step = this.acc; this.acc = 0;
    const now = this.dir.time, P = this.D.player.position, B = this.D.battle;
    if (!B) return;
    // roster: hulk only reserves; heroes with a live brain take part
    const heroes = [];
    let hulkE = null;
    for (const E of active) {
      if (E.roam) { if (!E.pending) hulkE = E; continue; }
      const a = E.ally;
      let p = this.plans.get(E.id);
      if (!p) {
        const R = ROLE[E.id];
        p = { id: E.id, target: null, slot: null, boss: false, r: rnd(...R.r), rT: now + rnd(9, 15), jit: rnd(-R.jit, R.jit), drift: (Math.random() < 0.5 ? -1 : 1) * rnd(0.04, 0.11), retreat: null, retreatT: 0, cool: 0, spT: rnd(5, 10), dodged: 0, ang: null, sep: 0, sepDir: null, back: 0 };
        this.plans.set(E.id, p);
      }
      p.E = E; p.a = a;
      if (E.far || a.hp <= 0 || E.pending) { p.target = null; p.slot = null; continue; }
      heroes.push(p);
    }
    // ---- foes + boss focus
    const foes = [];
    let boss = null, bd = COOP.BOSS_R;
    const ref = heroes.length ? heroes[0].a.position : P;
    for (const e of this.dir.enemies.list) {
      if (!e.alive || e.ally || !e.position) continue;
      if (e.kind === 'villain') { const d = Math.min(flat(e.position, ref), flat(e.position, P)); if (d < bd) { bd = d; boss = e; } continue; }
      if (e.noAlly || e.kind === 'boss') continue;
      foes.push(e);
    }
    if (boss && !this.boss) { for (const p of heroes) if (!this.bossSeen.has(boss)) { this.dir.host.bark(p.id, 'Eyes on the big one. Spread out and keep it busy.', NAMES[p.id].toUpperCase()); break; } this.bossSeen.add(boss); }
    this.boss = boss;
    // ---- retreat bookkeeping
    for (const p of heroes) {
      const a = p.a, f = a.hp / a.maxHp;
      p.cool -= step;
      if (p.retreat) {
        p.retreatT += step;
        if ((f >= COOP.BACK_AT && p.retreatT > 6) || p.retreatT > COOP.RETREAT_MAX) { p.retreat = null; p.ret = p.home || null; if (p.a.ctl) p.a.ctl.hop = null; p.cool = 6; p.back = now; this.stats.returns++; this.dir.host.bark(p.id, 'Recovered. Back in it.', NAMES[p.id].toUpperCase()); }
      } else if (f < COOP.RETREAT_AT && p.cool <= 0 && (a.target?.alive || this._foeNear(a.position, foes, 45))) {
        this._startRetreat(p, foes);
      }
      p.boss = !!boss && !p.retreat;
    }
    // ---- allocation
    this.claims = new Map();
    const claim = (e, id) => { let c = this.claims.get(e); if (!c) this.claims.set(e, (c = [])); c.push(id); };
    if (hulkE?.ally.target?.alive) claim(hulkE.ally.target, 'hulk');
    const order = heroes.filter((p) => !p.retreat).sort((x, y) => (y.target?.alive ? 1 : 0) - (x.target?.alive ? 1 : 0) || ((x.id < y.id ? 1 : -1) * (Math.floor(now / 5) % 2 ? 1 : -1)));
    for (const p of order) {
      const a = p.a, R = ROLE[p.id];
      let best = null, bs = -1e9;
      for (const e of foes) {
        if (a.targetOk && !a.targetOk(e)) continue;
        const reach = boss ? Math.max(R.reach, 90) : R.reach;
        const d = e.position.distanceTo(a.position);
        if (d > reach && !(boss && flat(e.position, boss.position) < 45 && d < 150)) continue;
        if (e.position.y - a.world.groundHeight(e.position.x, e.position.z) > 30 && p.id !== 'hawk' && p.id !== 'thor') continue;
        const dg = this.danger(e, P, boss);
        let s = a._scoreFoe(e, B) + dg;
        if (p.target === e) s += 18;
        const n = (this.claims.get(e) || []).length;
        if (n) s -= n * (dg >= COOP.DANGER ? 40 : 95);
        if (s > bs) { bs = s; best = e; }
      }
      if (best !== p.target) { if (p.target) this.stats.switches++; p.rT = Math.min(p.rT, now + 0.5); }
      p.target = best;
      if (best) { claim(best, p.id); if (!a.target || !a.target.alive) a.target = best; }
    }
    for (const p of heroes) if (p.retreat) { p.target = null; p.a.target = null; }
    // ---- ring slots (shared circles, role radius, orbit, separation)
    this._slots(heroes, boss, now, step, P);
    // ---- specials (signature move primed on a dangerous target, personal cooldown)
    for (const p of heroes) {
      p.spT -= step;
      if (p.spT > 0 || p.retreat || !p.target) continue;
      const a = p.a;
      if (this.danger(p.target, P, boss) < 40 && heroes.length < 2) continue;
      p.spT = rnd(10, 18);
      this._special(a, p);
    }
    // ---- ~1 Hz: villains as ally encounters
    if ((this.tick1 -= step) <= 0) { this.tick1 = 1; this._villains(now); }
  }

  _foeNear(pos, foes, r) { for (const e of foes) if (flat(e.position, pos) < r) return true; return false; }

  // a street corner (reachable by the hero's corner-hop walking) well away from the foes
  _retreatGoal(a, foes) {
    const W = this.D.world;
    let cx = 0, cz = 0, n = 0;
    for (const e of foes) if (flat(e.position, a.position) < 60) { cx += e.position.x; cz += e.position.z; n++; }
    if (n) { cx /= n; cz /= n; } else { cx = a.position.x + 1; cz = a.position.z; }
    const d0 = Math.hypot(a.position.x - cx, a.position.z - cz);
    let g = null, gd = 0;
    for (let i = 0; i < 10; i++) {
      const c = pickCorner(W, a.position, 30, 90);
      if (!c) continue;
      const d = Math.hypot(c.x - cx, c.z - cz);
      if (d > d0 + 25 && d > gd) { g = { x: c.x, z: c.z }; gd = d; if (d > d0 + 45) break; }
    }
    if (!g) { const an = Math.atan2(a.position.z - cz, a.position.x - cx); g = { x: a.position.x + Math.cos(an) * 50, z: a.position.z + Math.sin(an) * 50 }; }
    return g;
  }
  _startRetreat(p, foes) {
    const a = p.a;
    p.retreat = this._retreatGoal(a, foes); p.home = { x: a.position.x, z: a.position.z }; p.retreatT = 0; p.reroutes = 0; p.target = null; a.target = null; a.atk = null;
    a.ctl?.cancel?.();
    this.stats.retreats++;
    this.dir.host.bark(p.id, 'Falling back. Cover me!', NAMES[p.id].toUpperCase());
  }

  // walk like the routines do (corner hops around buildings; Spider swings): true on arrival
  _walkTo(a, goal, dt, speed, stop = 1.5) {
    const c = a.ctl;
    if (c?.sp) return c.sp.travel(dt, goal, stop);
    if (c?._walk) return c._walk(dt, goal, speed, stop);
    return a._moveTo(goal.x, goal.z, speed, dt, stop) < stop;
  }
  // a clear, grounded point outside a blast circle, preferring the straight-away direction
  _fleePoint(a, T) {
    const W = this.D.world, p = a.position, dx = p.x - T.x, dz = p.z - T.z, d = Math.hypot(dx, dz);
    const base = d > 0.5 ? Math.atan2(dz, dx) : Math.random() * 6.283, need = Math.max(4, T.R + TEL_PAD - d) + 5;
    let fb = null;
    for (const da of [0, 0.5, -0.5, 1, -1, 1.5, -1.5, 2.2, -2.2, 3.14]) {
      const x = p.x + Math.cos(base + da) * need, z = p.z + Math.sin(base + da) * need;
      if (!groundOk(W, x, z)) continue;
      if (clearLine(W, p, { x, z })) return { x, z };
      fb = fb || { x, z };
    }
    return fb || { x: p.x + Math.cos(base) * need, z: p.z + Math.sin(base) * need };
  }

  _special(a, p) {
    const id = p.id;
    if (id === 'cap' && !a.shield) a.cd.b = 0;
    else if (id === 'thor') a.cd.c = 0;
    else if (id === 'hawk') a.shots += (3 - (a.shots % 4) + 4) % 4;   // the next arrow is the explosive one
    else if (id === 'spider') a.cd.b = 0;
    else if (id === 'widow') a.cd.a = 0;
    else return;
    this.stats.specials++;
    p.lastSpecial = this.dir.time;
  }

  // ------------------------------------------------------------ space
  _slots(heroes, boss, now, step, P) {
    const W = this.D.world;
    const members = [];
    for (const p of heroes) {
      p.slot = null;
      if (p.retreat) continue;
      const c = p.boss && boss ? boss.position : p.target?.position;
      if (!c) continue;
      members.push({ p, c });
    }
    // circles: heroes whose centres are within 30 m share one
    const groups = [];
    for (const m of members) {
      let g = groups.find((q) => flat(q.c, m.c) < 30);
      if (!g) groups.push((g = { c: { x: m.c.x, z: m.c.z }, list: [] }));
      g.list.push(m);
    }
    const placed = [];
    for (const g of groups) {
      const n = g.list.length;
      for (const m of g.list) m.cur = Math.atan2(m.p.a.position.z - g.c.z, m.p.a.position.x - g.c.x);
      g.list.sort((x, y) => x.cur - y.cur);
      let sx = 0, sz = 0;
      g.list.forEach((m, k) => { const d = m.cur - (2 * Math.PI * k) / n; sx += Math.cos(d); sz += Math.sin(d); });
      const mean = Math.atan2(sz, sx);
      g.list.forEach((m, k) => {
        const p = m.p, R = ROLE[p.id];
        if (now > p.rT) { p.r = Math.random() < R.near ? rnd(R.r[0], Math.min(R.r[1], 3.2)) : rnd(R.r[0], R.r[1]); p.rT = now + rnd(9, 15); p.jit = rnd(-R.jit, R.jit); }
        const bossR = p.boss ? Math.max(p.r * 1.5, 16 + R.r[0]) : p.r;
        const want = mean + (2 * Math.PI * k) / n + p.jit * 0.5 + p.drift * 2.5 + (n === 1 ? p.jit * 1.5 : 0);
        p.ang = p.ang == null ? m.cur : p.ang + wrap(want - p.ang) * Math.min(1, 0.7 * step * 2);
        let best = null;
        for (const [da, dr] of [[0, 1], [0.5, 1], [-0.5, 1], [1, 1], [-1, 1], [0, 0.7], [0.8, 0.7], [-0.8, 0.7], [0, 0.45]]) {
          const an = p.ang + da, r = bossR * dr, x = g.c.x + Math.cos(an) * r, z = g.c.z + Math.sin(an) * r;
          if (groundOk(W, x, z)) { best = { x, z, an, r }; break; }
        }
        if (!best) return;
        // keep apart from the other slots and from the player
        for (let it = 0; it < 3; it++) {
          for (const o of placed) {
            const dx = best.x - o.x, dz = best.z - o.z, d = Math.hypot(dx, dz);
            if (d < COOP.SEP) { const k2 = (COOP.SEP - d + 0.1) / (d || 1); const nx = best.x + (d ? dx : 1) * k2, nz = best.z + (d ? dz : 0) * k2; if (groundOk(W, nx, nz)) { best.x = nx; best.z = nz; } }
          }
          if (P) { const dx = best.x - P.x, dz = best.z - P.z, d = Math.hypot(dx, dz); if (d < 5) { const nx = best.x + (d ? dx / d : 1) * (5.2 - d), nz = best.z + (d ? dz / d : 0) * (5.2 - d); if (groundOk(W, nx, nz)) { best.x = nx; best.z = nz; } } }
        }
        placed.push(best);
        p.slot = { x: best.x, z: best.z, tg: p.target, boss: p.boss };
      });
    }
  }

  // ------------------------------------------------------------ Ally hooks
  pick(a) {
    const p = this.plans.get(a.id);
    if (!p) return a.target?.alive ? a.target : null;
    if (p.retreat) return null;
    const t = p.target;
    return t && t.alive ? t : null;
  }
  slotOf(a, tg) {
    const p = this.plans.get(a.id);
    return p && p.slot && p.target === tg && !p.retreat ? p.slot : null;
  }

  control(a, dt) {
    const p = this.plans.get(a.id);
    // a wounded hero on a roof / in flight comes down first (retreat is walked on the street)
    if (p && p.retreat && this.on && a.hp > 0 && (a.perched || a.ctl?.flying) && !a.ctl?.sp?.busy) { a.ctl.cancel?.(); if (a.perched) { a.perched = false; a.air = true; a.vy = 0; } }
    if (!p || !this.on || a.air || a.perched || a.ctl?.flying || a.ctl?.sp?.busy || a.hp <= 0) return false;
    const h = a.hero, now = this.dir.time;
    // 1. a telegraphed blast about to land on us: out of the circle (cuts a running attack short)
    for (const T of this.tels) {
      if (T.until < now - 0.05 || T.until - now > 3) continue;
      const d = Math.hypot(a.position.x - T.x, a.position.z - T.z);
      if (d >= T.R + TEL_PAD) { T.flee?.delete(a.id); continue; }
      if (!T.hit.has(a.id)) { T.hit.add(a.id); this.stats.dodges++; p.dodged = now; }
      const F = (T.flee ||= new Map());
      let g = F.get(a.id);
      if (!g) { g = this._fleePoint(a, T); F.set(a.id, g); }
      a.atk = null; h.act = 0; h.lookTarget = null; h.pose = null;
      a._moveTo(g.x, g.z, a.spec.speed * 1.8, dt, 0.6);   // a sprint (wind-ups are short)
      return true;
    }
    // 2. wounded: leave the fight, rest, come back
    if (p.retreat) {
      h.lookTarget = null; a.target = null; a.atk = null;
      if (a.ctl && a.ctl.fail >= 2 && p.reroutes < 4) {   // walled in on the way: another corner (after a few tries, straight off the spot)
        a.ctl.fail = 0; a.ctl.hop = null; p.reroutes++;
        const foes = []; for (const e of this.dir.enemies.list) if (e.alive && !e.ally && !e.noAlly && e.position) foes.push(e);
        p.retreat = this._retreatGoal(a, foes);
      }
      const arrived = this._walkTo(a, { x: p.retreat.x, y: a.position.y, z: p.retreat.z }, dt, a.spec.speed * 1.15, 2);
      if (arrived) { a._stop(dt); h.state = a.id === 'cap' ? 'block' : 'ready'; }
      let near = false; for (const e of this.dir.enemies.list) if (e.alive && !e.ally && !e.noAlly && flat(e.position, a.position) < 18) { near = true; break; }
      if (!near) a.hp = Math.min(a.maxHp, a.hp + a.maxHp * 0.03 * dt);
      return true;
    }
    if (a.atk) return false;
    // 2b. healed: walk back to where the fight was until a foe is in reach again
    if (p.ret) {
      if (a.target?.alive || now - p.back > 40 || flat(a.position, p.ret) < 8) p.ret = null;
      else { h.lookTarget = null; this._walkTo(a, { x: p.ret.x, y: a.position.y, z: p.ret.z }, dt, a.spec.speed * 1.05, 4); return true; }
    }
    // 3. too close to a mate (or the player): sidestep, with a short commit so it does not twitch
    p.sep -= dt;
    if (p.sep > 0 && p.sepDir) { a._moveTo(a.position.x + p.sepDir.x * 6, a.position.z + p.sepDir.z * 6, a.spec.speed * 0.9, dt, 0.4); return true; }
    if ((p.sepT = (p.sepT || 0) - dt) <= 0) {
      p.sepT = 0.25;
      let near = null, nd = COOP.NOW_SEP;
      for (const q of this.plans.values()) {
        if (q === p || !q.a || !q.E?.active || q.E.far) continue;
        const d = flat(q.a.position, a.position); if (d < nd) { nd = d; near = q.a.position; }
      }
      for (const E of this.dir.active) if (E.roam && E.ally.position) { const d = flat(E.ally.position, a.position); if (d < nd + 2) { nd = d; near = E.ally.position; } }
      if (near) {
        let dx = a.position.x - near.x, dz = a.position.z - near.z; const l = Math.hypot(dx, dz);
        if (l < 0.05) { const an = Math.random() * 6.283; dx = Math.cos(an); dz = Math.sin(an); } else { dx /= l; dz /= l; }   // stacked on the same spot: any direction
        const sg = Math.random() < 0.5 ? 1 : -1;   // not straight away: a bit to the side, random side
        p.sepDir = { x: dx * 0.8 - dz * 0.5 * sg, z: dz * 0.8 + dx * 0.5 * sg }; p.sep = rnd(0.5, 0.9);
        return false;
      }
    }
    // 4. a boss and nothing to hit: hold the ring, eyes on it
    if (p.boss && this.boss && !a.target?.alive) {
      const S = p.slot;
      h.lookTarget = this.boss.position;
      if (S && Math.hypot(S.x - a.position.x, S.z - a.position.z) > 2) this._walkTo(a, { x: S.x, y: a.position.y, z: S.z }, dt, a.spec.speed, 1.2);   // corner hops: a straight line is often a wall
      else { a._face(this.boss.position, dt, 5); a._stop(dt); h.state = 'ready'; }
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ calling heroes in
  _free(E) { return !E.far && !E.pending && !E.ally.target?.alive && E.ally.hp > 0; }
  // bring 1-2 heroes to a big event (preset cap respected: a missing hero spawns only while below it; otherwise a free one is re-tasked)
  assist(pos, id = '') {
    if (!pos || this.D.player.dead || this.dir.assistOff) return [];
    const D = this.dir, sent = [];
    const want = 1 + (Math.random() < 0.4 ? 1 : 0);
    const cands = D.active.filter((E) => this._free(E) && !(E.routine.as || E.roam?.as) && flat(E.ally.position, pos) < 700).sort((x, y) => flat(x.ally.position, pos) - flat(y.ally.position, pos));
    for (const E of cands) { if (sent.length >= want) break; this._send(E, pos); sent.push(E.id); }
    let guard = 0;
    while (sent.length < want && D.active.length < D.max && guard++ < 3) {
      const ids = ['cap', 'thor', 'widow', 'hawk', 'spider'].filter((i) => !D.pool.get(i)?.active);
      if (D.hulkOk() && !largeHulkBusy(this.D) && Math.random() < 0.2) ids.push('hulk', 'hulk');
      if (!ids.length) break;
      const E = D.spawn(ids[(Math.random() * ids.length) | 0], { near: pos });
      if (!E) break;
      this._send(E, pos); sent.push(E.id);
    }
    this.stats.assists += sent.length;
    if (sent.length) bus.emit('hero:assist', { id, heroes: sent, pos: { x: pos.x, z: pos.z } });
    return sent;
  }
  _send(E, pos, stay = rnd(40, 70)) {
    if (E.roam) { E.roam.assist(pos); return; }
    E.routine.assist(pos, stay);
    this.dir.host.bark(E.id, 'Heard the alarm. On my way.', NAMES[E.id].toUpperCase());
  }
  rescue(routine, ev) {
    if (!ev || this.rescued.has(ev.id)) return;
    this.rescued.add(ev.id);
    if (this.rescued.size > 40) this.rescued.delete(this.rescued.values().next().value);
    const D = this.dir;
    const mate = D.active.filter((E) => E.routine !== routine && !E.roam && this._free(E) && !E.routine.as && flat(E.ally.position, ev.pos) < 320).sort((x, y) => flat(x.ally.position, ev.pos) - flat(y.ally.position, ev.pos))[0];
    if (mate) { mate.routine.assist(ev.pos, rnd(18, 28)); this.stats.rescueHelp++; D.host.bark(mate.id, 'Over here. I will help with the rescue.', NAMES[mate.id].toUpperCase()); }
  }
  // rare: an active villain encounter brings a hero as an ally (needs room under the preset cap: medium / high)
  _villains(now) {
    const L = this.D.living, D = this.dir;
    if (!L || D.active.length >= D.max || D.max < 2 || now - this.vLast < 240 || D.assistOff) return;
    for (const ev of L.events) {
      if (ev.type !== 'villain' || !ev.spawned || this.vSeen.has(ev.id)) continue;
      const b = ev.ent?.boss;
      if (!b || !b.alive || !ev.data?.engaged || flat(b.pos, this.D.player.position) > 140) continue;
      this.vSeen.add(ev.id);
      if (Math.random() > 0.35) return;
      this.vLast = now;
      const sent = this.assist(b.pos, 'villain');
      this.stats.villainAllies += sent.length ? 1 : 0;
      return;
    }
  }
}

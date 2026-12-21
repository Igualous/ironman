// ---------------------------------------------------------------------------
// Spider-Man for the Free Roam hero director (model + poses: src/story/ch3/heroes.js).
// The Ally wrapper (src/story/ch3/ally.js) only provides hp / target picking / melee helpers;
// this module owns EVERYTHING that makes him move and fight like himself:
//
//   zip      web-line from the street (or a roof) up to a facade anchor; reels him up fast
//   swing    pendulum on a facade anchor: gravity + rope constraint + a little pump, released on the
//            way up so he arcs over the street, then a new anchor is thrown. Every anchor is
//            chosen by SIMULATING the whole arc first (no solid hit, never below the roofs / street)
//   air      ballistic flight (roof hops, dives onto a foe, between two swings)
//   cling    sticks to a facade (a swing / zip that meets a wall, or a planned climb) and climbs it,
//            then vaults over the roof edge
//   web fx   thin shared-geometry cylinders for ropes (pooled), a cocoon mesh around a webbed foe
//
// Combat (ctl.fight / ctl.attack, called by Ally through the `ownFight` hook): swings in on a foe, dives
// from roofs, shoots a web that stuns and pulls the foe (stun = the foe's own `stun` timer), spinning kick,
// tuck-flip dodge. Hero damage still goes through the host kill gate (never the last 30%).
// No per-frame allocation: module scratch vectors, pooled meshes. dispose() frees geometry / materials.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { flat } from './spots.js';
import { LINES, NAMES } from './lines.js';

const G = 24, VMAX = 30, PUMP = 7;
const rnd = (a, b) => a + Math.random() * (b - a);
const ease = (x) => x * x * (3 - 2 * x);
const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _A = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3();
const _h = new THREE.Vector3(), _c = new THREE.Vector3(), _UP = new THREE.Vector3(0, 1, 0), _f = new THREE.Vector3();
const _best = new THREE.Vector3(), _end = new THREE.Vector3();

export class Spider {
  constructor(D, ally, routine) {
    this.D = D; this.a = ally; this.R = routine; this.W = D.world; this.h = ally.hero;
    this.mode = 'none';           // none | zip | swing | air | cling | vault
    this.v = new THREE.Vector3(); this.A = new THREE.Vector3(); this.L = 10;
    this.t = 0; this.tAtt = 0; this.attach = true; this.onLand = null;
    this.f = new THREE.Vector3(1, 0, 0);    // journey direction (flat, unit)
    this.journey = false; this.jgoal = new THREE.Vector3(); this.jStart = new THREE.Vector3();
    this.dir = new THREE.Vector3(1, 0, 0);  // wall direction (cling)
    this.contact = false; this.climbed = 0; this.script = null;
    this.zt = 0; this.zlen = 0; this.zdone = 0;
    this.vt = 0; this.vFrom = new THREE.Vector3(); this.vTo = new THREE.Vector3();
    this.fails = 0; this.walkUntil = 0; this.landT = 0; this.sayT = 0; this.cool = 0;
    this.stats = { swingM: 0, zips: 0, swings: 0, climbs: 0, hops: 0, webs: 0, kicks: 0, flips: 0, dives: 0, tries: 0, cands: 0, simOk: 0, lowFail: 0 };
    this.shot = { t: 0, e: null };
    this.h.root.rotation.order = 'YXZ';
    // ---- web fx: pooled, shared geometry ----
    this.root = new THREE.Group(); this.root.name = 'spider-fx';
    this.ropeGeo = new THREE.CylinderGeometry(0.022, 0.022, 1, 5); this.ropeGeo.translate(0, 0.5, 0);
    this.ropeMat = new THREE.MeshBasicMaterial({ color: 0xf2f6fa });
    this.ropes = [0, 1].map(() => { const m = new THREE.Mesh(this.ropeGeo, this.ropeMat); m.visible = false; m.frustumCulled = false; this.root.add(m); return m; });
    this.cocGeo = new THREE.IcosahedronGeometry(1, 1);
    this.cocMat = new THREE.MeshStandardMaterial({ color: 0xeef2f5, roughness: 1, flatShading: true, transparent: true, opacity: 0.9 });
    this.cocs = [0, 1].map(() => { const m = new THREE.Mesh(this.cocGeo, this.cocMat); m.visible = false; m.userData.e = null; this.root.add(m); return m; });
  }

  get busy() { return this.mode !== 'none'; }

  reset() {
    this.mode = 'none'; this.script = null; this.v.set(0, 0, 0); this.journey = false; this.onLand = null; this.attach = true; this.landT = 0; this.shot.t = 0; this.shot.e = null; this.fails = 0; this.walkUntil = 0; this.cool = 0; this.sayT = 0;
    const h = this.h; h.spinA = 0; h.flipA = 0; h.root.rotation.x = 0; h.pose = null; h.airborne = false;
    for (const r of this.ropes) r.visible = false;
    for (const c of this.cocs) { c.visible = false; c.userData.e = null; }
  }
  dispose() {
    this.root.removeFromParent();
    this.ropeGeo.dispose(); this.ropeMat.dispose(); this.cocGeo.dispose(); this.cocMat.dispose();
  }
  // a scripted re-plan: whatever he is doing ends where he is (he falls)
  cancel() { if (this.mode === 'none') return; this.journey = false; this._toAir(false); }
  detach() { if (this.mode === 'swing' || this.mode === 'zip') this._toAir(false); }
  _toAir(attach) { this.mode = 'air'; this.attach = attach; this.tAtt = 0.4; this.onLand = null; }

  say(key) {
    const a = this.a; if (a.m.cityT - this.sayT < 16) return;
    this.sayT = a.m.cityT; a.m.bark?.('spider', LINES.spider[key], NAMES.spider.toUpperCase());
  }

  // ------------------------------------------------------------ collision helpers
  _solid(x, y, z) { return this.W.pointInSolid(_t.set(x, y, z)); }
  // body at p (feet) inside a solid, or (sim) closer than 2 m above the surface below
  _hit(p, sim) {
    if (this._solid(p.x, p.y + 0.9, p.z) || this._solid(p.x, p.y + 0.15, p.z)) return true;
    return p.y < this.W.supportHeight(p.x, p.z, p.y + 0.8) + (sim ? 2.0 : 0);
  }
  _wallAhead(p, d, r) { return this._solid(p.x + d.x * r, p.y + 0.5, p.z + d.z * r) || this._solid(p.x + d.x * r, p.y + 1.2, p.z + d.z * r) || this._solid(p.x + d.x * r, p.y + 2.6, p.z + d.z * r) || this._solid(p.x + d.x * r, p.y + 5, p.z + d.z * r); }
  _sup(p) { return this.W.supportHeight(p.x, p.z, p.y + 0.8); }
  // a segment from a to b is free of solids (b's last `tail` metres excluded: the anchor sits in the wall)
  _clear(a, b, tail = 1.4) {
    const D = a.distanceTo(b), len = D - tail;
    if (len <= 0) return true;
    const n = Math.ceil(len / 1.5);
    for (let i = 1; i <= n; i++) { const k = (len * i / n) / D; if (this._solid(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k)) return false; }
    return true;
  }

  // ------------------------------------------------------------ anchors
  _journeyDir() {
    const p = this.a.position, dx = this.jgoal.x - p.x, dz = this.jgoal.z - p.z, d = Math.hypot(dx, dz) || 1;
    this.f.set(dx / d, 0, dz / d); return d;
  }
  // the horizontal direction nearest to `f` that is open (no facade within 30 m at body height): the street axis, or the sky
  _openDir(p, f, out) {
    for (let k = 0; k < 9; k++) {
      const an = (k + 1 >> 1) * 0.4 * (k & 1 ? 1 : -1), ca = Math.cos(an), sa = Math.sin(an);
      const ux = f.x * ca - f.z * sa, uz = f.x * sa + f.z * ca;
      let ok = true;
      for (let d = 3; d <= 30; d += 3) if (this._solid(p.x + ux * d, p.y + 0.9, p.z + uz * d)) { ok = false; break; }
      if (ok) return out.set(ux, 0, uz);
    }
    return out.copy(f);
  }
  // a facade anchor ahead of p (flat dir f), at least `minUp` above p. Writes `out`; false when none
  _cand(out, p, f, minUp) {
    const W = this.W, s = rnd(10, 32), an = rnd(-1.0, 1.0), ca = Math.cos(an), sa = Math.sin(an);
    const ux = f.x * ca - f.z * sa, uz = f.x * sa + f.z * ca;     // a direction within ~57 deg of the journey
    const x = p.x + ux * s, z = p.z + uz * s;
    const top = W.supportHeight(x, z), ya = Math.min(top - 1.2, p.y + rnd(20, 38));
    if (ya < p.y + minUp || !this._solid(x, ya, z)) return false;
    let ax = x, az = z, k = 0;
    for (; k < 45; k++) { const nx = ax - ux * 0.7, nz = az - uz * 0.7; if (!this._solid(nx, ya, nz)) break; ax = nx; az = nz; }   // back out to the facade that faces us
    if (k >= 45) return false;
    out.set(ax, ya, az);
    _h.set(p.x, p.y + 1.7, p.z);
    return this._clear(_h, out);
  }

  // pendulum step shared by the live swing and the planning simulation
  _rope(p, v, A, L, dt) {
    v.y -= G * dt;
    if (p.y < A.y - L * 0.55) { const sp = Math.hypot(v.x, v.z); if (sp > 0.5 && sp < 22) { const k = PUMP * dt / sp; v.x += v.x * k; v.z += v.z * k; } }
    p.addScaledVector(v, dt);
    _d.copy(p).sub(A); const dist = _d.length();
    if (dist > L) { _d.multiplyScalar(1 / dist); p.copy(A).addScaledVector(_d, L); const vr = v.dot(_d); if (vr > 0) v.addScaledVector(_d, -vr); }
    const sp = v.length(); if (sp > VMAX) v.multiplyScalar(VMAX / sp);
  }
  _released(p, v, A, L, t) {
    const fw = (p.x - A.x) * this.f.x + (p.z - A.z) * this.f.z;
    return t > 0.35 && ((fw > L * 0.42 && v.y > 0.5) || t > 2.6);
  }
  // simulate the whole arc: progress along f in metres, or -1 when it would hit anything
  _sim(A) {
    const p = this.a.position;
    _p.copy(p); _v.copy(this.v);
    const L = Math.max(6, _p.distanceTo(A));
    _c.copy(_p).sub(A).divideScalar(L); const vr = _v.dot(_c); if (vr > 0) _v.addScaledVector(_c, -vr);
    for (let i = 1; i <= 60; i++) {
      this._rope(_p, _v, A, L, 0.05);
      if (this._hit(_p, true)) return -1;
      if (this._released(_p, _v, A, L, i * 0.05)) { _end.copy(_p); return (_p.x - p.x) * this.f.x + (_p.z - p.z) * this.f.z; }
    }
    return -1;
  }

  _tryAttach() {
    const a = this.a, p = a.position;
    if (!this.journey) return false;
    if (p.y - this._sup(p) < 5) { this.stats.lowFail++; return false; }
    const gx = this.jgoal.x - p.x, gz = this.jgoal.z - p.z, gd = Math.hypot(gx, gz) || 1;
    if (gd < 36) return false;
    const sp = Math.hypot(this.v.x, this.v.z);
    if (sp > 3) this.f.set(this.v.x / sp, 0, this.v.z / sp); else this.f.set(gx / gd, 0, gz / gd);
    let bs = -1e9, ok = false; this.stats.tries++;
    for (let i = 0; i < 8; i++) {
      if (!this._cand(_A, p, this.f, 8)) continue;
      this.stats.cands++;
      const pr = this._sim(_A);
      if (pr < 10) continue;
      this.stats.simOk++;
      const sc = ((_end.x - p.x) * gx + (_end.z - p.z) * gz) / gd + pr * 0.3;
      if (sc > bs) { bs = sc; _best.copy(_A); ok = true; }
    }
    if (!ok) return false;
    this.A.copy(_best); this.L = Math.max(6, p.distanceTo(this.A));
    _c.copy(p).sub(this.A).divideScalar(this.L); const vr = this.v.dot(_c); if (vr > 0) this.v.addScaledVector(_c, -vr);
    this.mode = 'swing'; this.t = 0; this.stats.swings++;
    return true;
  }

  _tryZip(minUp = 14) {
    const a = this.a, p = a.position;
    if (this.cool > 0) return false;
    this._journeyDir();
    let bs = -1e9, ok = false;
    for (let i = 0; i < 8; i++) {
      if (!this._cand(_A, p, this.f, minUp)) continue;
      const sc = (_A.x - p.x) * this.f.x + (_A.z - p.z) * this.f.z + (_A.y - p.y) * 0.7 + rnd(0, 3);
      if (sc > bs) { bs = sc; _best.copy(_A); ok = true; }
    }
    if (!ok) return false;
    this.A.copy(_best); this.cool = 1.2; this.mode = 'zip'; this.zt = 0; this.zdone = 0; this.zlen = p.distanceTo(this.A) * 0.72; this.stats.zips++;
    this.v.set(0, 0, 0); a.air = false; a.perched = false;
    return true;
  }

  // ------------------------------------------------------------ public motion
  // go to `goal` (walk short hops, swing across the city for long ones). true on arrival.
  travel(dt, goal, stop = 3) {
    const a = this.a, R = this.R, p = a.position, now = a.m.cityT;
    if (this.busy) { this.tick(dt); return false; }
    const d = flat(p, goal);
    if (d < stop) { a._stop(dt); this.journey = false; return true; }
    const high = p.y - this.W.groundHeight(p.x, p.z) > 3.5;
    if (this.landT > 0) { a._stop(dt); return false; }
    if (d > 36 && now > this.walkUntil) { this._start(goal); return false; }
    if (high) { this._jumpTo(goal, false); return false; }   // on a roof: hop off toward it
    return R._walk(dt, goal, a.spec.speed * (R.sprint ? 1 : 0.85), stop);
  }

  _start(goal) {
    const a = this.a, p = a.position;
    this.jgoal.copy(goal); this.jStart.copy(p); this.journey = true; this.attach = true;
    this._journeyDir();
    if (this._tryZip(12)) return;
    if (p.y - this.W.groundHeight(p.x, p.z) > 4) {   // on a roof: a running leap off the edge, then anchors in the air
      this.v.set(this.f.x * 8, 6, this.f.z * 8); this.mode = 'air'; this.attach = true; this.tAtt = 0.1; a.air = false; a.perched = false;
      a.hero.heading = Math.atan2(-this.f.x, -this.f.z); return;
    }
    this.walkUntil = a.m.cityT + 5; this.journey = false;   // no facade to reel up to: walk for a while
  }

  // ballistic jump to a point (roof hop / drop / dive). `cb` runs when he lands.
  _jumpTo(to, dive, cb = null) {
    const a = this.a, p = a.position, d = flat(p, to), T = Math.min(1.5, Math.max(0.5, d / (dive ? 20 : 13)));
    this.v.set((to.x - p.x) / T, (to.y - p.y) / T + 0.5 * G * T, (to.z - p.z) / T);
    this.mode = 'air'; this.attach = false; this.tAtt = 99; this.onLand = cb; this.journey = false; a.air = false; a.perched = false;
    a.hero.heading = Math.atan2(-this.v.x, -this.v.z);
  }
  // is the ballistic arc to `to` free of walls? (roof hops)
  arcClear(to) {
    const p = this.a.position, d = flat(p, to), T = Math.min(1.5, Math.max(0.5, d / 13));
    const vx = (to.x - p.x) / T, vy = (to.y - p.y) / T + 0.5 * G * T, vz = (to.z - p.z) / T;
    for (let t = 0.08; t < T - 0.15; t += 0.08) {
      if (this._solid(p.x + vx * t, p.y + vy * t - 0.5 * G * t * t + 0.9, p.z + vz * t)) return false;
    }
    return d < 26;
  }
  hop(to, cb) { this.stats.hops++; this._jumpTo(to, false, cb); }
  dive(tg) {
    const a = this.a, p = a.position;
    _f.set(p.x - tg.position.x, 0, p.z - tg.position.z).setLength(2.4);
    _h.set(tg.position.x + _f.x, this.W.supportHeight(tg.position.x + _f.x, tg.position.z + _f.z, tg.position.y + 1), tg.position.z + _f.z);
    this.stats.dives++; this._jumpTo(_h, true);
  }
  // planned climb: he is at `base`, the facade is along `dir`
  startClimb(base, dir, roof = null) {
    const a = this.a; a.position.copy(base); this.dir.copy(dir); this.dir.y = 0; this.dir.normalize();
    this.script = roof;   // known roof point (pickClimb): the climb is scripted up to it, whatever the collider layout of the facade
    this.mode = 'cling'; this.contact = false; this.climbed = 0; a.air = false; a.perched = false; this.v.set(0, 0, 0); this.stats.climbs++;
    a.hero.heading = Math.atan2(-this.dir.x, -this.dir.z);
  }
  _wall() {
    const a = this.a, p = a.position;
    this.dir.set(this.v.x, 0, this.v.z); if (this.dir.lengthSq() < 0.01) this.dir.set(-Math.sin(a.hero.heading), 0, -Math.cos(a.hero.heading));
    this.dir.normalize();
    // a very tall facade on a journey: kick off it and keep swinging instead of climbing it all
    if (this.journey && this.attach && this.W.supportHeight(p.x + this.dir.x * 1.2, p.z + this.dir.z * 1.2) - p.y > 45) {
      this.v.set(-this.dir.x * 7, 6, -this.dir.z * 7); this.mode = 'air'; this.tAtt = 0.1; this.stats.rebounds = (this.stats.rebounds || 0) + 1; return;
    }
    this.script = null; this.mode = 'cling'; this.contact = false; this.climbed = 0; this.v.set(0, 0, 0); this.stats.climbs++;
    a.hero.heading = Math.atan2(-this.dir.x, -this.dir.z);
    void p;
  }
  _land(sup) {
    const a = this.a, p = a.position, impact = -this.v.y;
    p.y = sup; a.air = false; a.vy = 0; a.hero.airborne = false;
    this.mode = 'none'; this.attach = true;
    a.hero.speed = 0; a.hero.pose = null;
    if (impact > 9) this.landT = 0.3;
    if (this.journey) { if (flat(p, this.jStart) < 18) this.fails++; else this.fails = 0; if (this.fails >= 3) { this.walkUntil = a.m.cityT + 10; this.fails = 0; } }
    this.journey = false; this.v.set(0, 0, 0);
    const cb = this.onLand; this.onLand = null; cb?.();
  }

  // ------------------------------------------------------------ simulation tick (called by the routine while busy)
  tick(dt) {
    const n = Math.max(1, Math.ceil(dt / 0.05)), s = dt / n;
    for (let i = 0; i < n && this.mode !== 'none'; i++) this._step(s);
  }
  _step(s) {
    const a = this.a, p = a.position, W = this.W;
    if (this.cool > 0) this.cool -= s;
    switch (this.mode) {
      case 'zip': {
        this.zt += s;
        const sp = Math.min(30, 12 + 75 * this.zt);
        _d.copy(this.A).sub(p); _d.y -= 1.5; const dist = _d.length() || 1; _d.multiplyScalar(1 / dist);
        _p.copy(p).addScaledVector(_d, sp * s);
        this.zdone += sp * s; this.stats.swingM += sp * s;
        if (this._hit(_p, false)) { this._wall(); break; }
        p.copy(_p);
        if (this.zdone >= this.zlen || dist < 3) {   // reeled in: let go with the momentum, mostly forward
          this._journeyDir(); this._openDir(p, this.f, _f);   // let go along the open corridor, not into the facade he was reeled toward
          this.v.set(_f.x * sp * 0.75, THREE.MathUtils.clamp(_d.y * sp * 0.5, 3, 12), _f.z * sp * 0.75); this.f.copy(_f);
          this.mode = 'air'; this.attach = true; this.tAtt = 0.2;
        }
        break;
      }
      case 'swing': {
        this.t += s;
        _p.copy(p);
        this._rope(_p, this.v, this.A, this.L, s);
        this.stats.swingM += _p.distanceTo(p);
        if (_p.y <= W.supportHeight(_p.x, _p.z, p.y + 0.8) + 0.05) { p.copy(_p); this._land(_p.y); break; }
        if (this._hit(_p, false)) { this._wall(); break; }
        p.copy(_p);
        if (this._released(p, this.v, this.A, this.L, this.t)) { this.mode = 'air'; this.attach = true; this.tAtt = 0.3; }
        break;
      }
      case 'air': {
        this.v.y -= G * s;
        _p.copy(p).addScaledVector(this.v, s);
        const sp = this.v.length(); if (sp > 40) this.v.multiplyScalar(40 / sp);
        const sup = W.supportHeight(_p.x, _p.z, p.y + 0.8);
        if (this.v.y <= 0 && _p.y <= sup + 0.05) { p.set(_p.x, sup, _p.z); this._land(sup); break; }
        if (this._solid(_p.x, _p.y + 0.9, _p.z) || this._solid(_p.x, _p.y + 0.15, _p.z)) { if (this.attach || this.v.y > -4) this._wall(); else { this.v.x = this.v.z = 0; } break; }
        this.stats.swingM += this.v.length() * s * (this.journey ? 1 : 0);
        p.copy(_p);
        if (this.attach && this.journey && (this.tAtt -= s) <= 0) {
          this.tAtt = 0.12;
          if (!this._tryAttach()) {
            this.tAtt = 0.3;
            if (this.v.y < 0 && p.y - this._sup(p) < 9 && this._journeyDir() > 40 && this._tryZip(10)) break;   // dropping low: reel back up
          }
        }
        break;
      }
      case 'cling': {
        const d = this.dir;
        if (this.script) {   // planned climb: slide onto the wall, climb straight up, vault onto the roof point
          if (!this.contact) {
            if (this._wallAhead(p, d, 0.55) || this.climbed > 2.6) { this.contact = true; this.climbed = 0; } else { p.x += d.x * 3.5 * s; p.z += d.z * 3.5 * s; this.climbed += 3.5 * s; }
            break;
          }
          p.y += 5.6 * s; this.climbed += 5.6 * s;
          for (let k = 0; k < 10 && (this._solid(p.x, p.y + 1.2, p.z) || this._solid(p.x, p.y + 0.5, p.z) || this._solid(p.x, p.y + 1.8, p.z)); k++) { p.x -= d.x * 0.08; p.z -= d.z * 0.08; }   // overhangs: never inside the facade
          if (p.y >= this.script.y - 0.9) { this.vFrom.copy(p); this.vTo.copy(this.script); this.vt = 0; this.mode = 'vault'; this.script = null; }
          break;
        }
        if (!this.contact) {   // slide the last metre onto the facade
          if (this._solid(p.x + d.x * 0.6, p.y + 0.9, p.z + d.z * 0.6)) this.contact = true;
          else { p.x += d.x * 4 * s; p.z += d.z * 4 * s; this.climbed += 4 * s; if (this.climbed > 4) { this._toAir(false); } }
          if (this.contact) this.climbed = 0;
          break;
        }
        p.y += 5.6 * s; this.climbed += 5.6 * s;
        for (let k = 0; k < 10 && (this._solid(p.x, p.y + 1.2, p.z) || this._solid(p.x, p.y + 0.5, p.z) || this._solid(p.x, p.y + 1.8, p.z)); k++) { p.x -= d.x * 0.08; p.z -= d.z * 0.08; }   // balconies / cornices: never inside the facade (same guard as the planned climb)
        if (!this._solid(p.x + d.x * 0.6, p.y + 0.9, p.z + d.z * 0.6)) {   // over the top?
          const sup = W.supportHeight(p.x + d.x * 1.4, p.z + d.z * 1.4, p.y + 1.6);
          if (sup > p.y - 1.5) { this.vFrom.copy(p); this.vTo.set(p.x + d.x * 1.5, Math.max(sup, p.y - 0.3), p.z + d.z * 1.5); this.vt = 0; this.mode = 'vault'; }
          else this._toAir(false);
        } else if (this.climbed > 150) this._toAir(false);
        break;
      }
      case 'vault': {
        this.vt += s / 0.5;
        const k = Math.min(1, this.vt);
        // up first (clear of the parapet), then over, then down onto the roof point: never through the facade
        const hx = ease(THREE.MathUtils.clamp((k - 0.3) / 0.7, 0, 1)), top = Math.max(this.vFrom.y, this.vTo.y) + 0.45;
        p.x = this.vFrom.x + (this.vTo.x - this.vFrom.x) * hx; p.z = this.vFrom.z + (this.vTo.z - this.vFrom.z) * hx;
        p.y = k < 0.45 ? this.vFrom.y + (top - this.vFrom.y) * ease(k / 0.45) : top + (this.vTo.y - top) * ease((k - 0.45) / 0.55);
        if (k >= 1) { p.copy(this.vTo); a.air = false; this.mode = 'none'; this.v.set(0, 0, 0); a.hero.pose = null; this.landT = 0.2; const cb = this.onLand; this.onLand = null; cb?.(); }
        break;
      }
      default: break;
    }
  }

  // ------------------------------------------------------------ per-frame visuals (director calls this for every active hero)
  fxUpdate(dt) {
    const a = this.a, h = this.h, p = a.position, m = this.mode;
    if (a.hp <= 0 && m !== 'none' && m !== 'air') this._toAir(false);
    if (a.hp <= 0 && m === 'air') this.tick(dt);
    if (this.landT > 0) this.landT -= dt;
    // pose + orientation per mode (poses owned here: webswing / leap / climb / land; the routine owns the rest)
    const mine = (x) => x === 'webswing' || x === 'leap' || x === 'climb' || x === 'land';
    let pose; let pitch = 0;
    if (m === 'zip' || m === 'swing') {
      pose = 'webswing'; h.speed = 0; h.state = 'ready'; h.airborne = true;
      const sp = Math.hypot(this.v.x, this.v.z);
      if (m === 'swing' && sp > 2) h.heading += wrap(Math.atan2(-this.v.x, -this.v.z) - h.heading) * Math.min(1, dt * 6);
      else if (m === 'zip') h.heading += wrap(Math.atan2(-this.f.x, -this.f.z) - h.heading) * Math.min(1, dt * 8);
      const fx = -Math.sin(h.heading), fz = -Math.cos(h.heading);
      const ahead = (this.A.x - p.x) * fx + (this.A.z - p.z) * fz;
      pitch = -THREE.MathUtils.clamp(Math.atan2(ahead, this.A.y - p.y - 1), -0.9, 0.9) * 0.85;
    } else if (m === 'air') {
      pose = 'leap'; h.speed = 0; h.state = 'ready'; h.airborne = true;
      const sp = Math.hypot(this.v.x, this.v.z);
      if (sp > 2) h.heading += wrap(Math.atan2(-this.v.x, -this.v.z) - h.heading) * Math.min(1, dt * 6);
      pitch = -THREE.MathUtils.clamp(Math.atan2(sp, -this.v.y) - 1.57, -0.5, 0.5) * 0.5;
    } else if (m === 'cling') { pose = 'climb'; h.speed = 0; h.state = 'ready'; h.airborne = false; h.heading += wrap(Math.atan2(-this.dir.x, -this.dir.z) - h.heading) * Math.min(1, dt * 12); }
    else if (m === 'vault') { pose = 'leap'; h.speed = 0; h.airborne = false; }
    else if (this.landT > 0 && !a.atk) { pose = 'land'; h.speed = 0; h.airborne = false; }
    else if (mine(h.pose)) { pose = null; h.airborne = false; }
    if (pose !== undefined) h.pose = pose;
    h.root.rotation.x += (pitch - h.root.rotation.x) * Math.min(1, dt * 9);
    if (!a.atk) { if (h.spinA) h.spinA = 0; if (h.flipA) h.flipA = 0; }
    // ---- ropes
    const r0 = this.ropes[0], r1 = this.ropes[1];
    if (m === 'swing' || m === 'zip') { h.arms.right.hand.getWorldPosition(_h); this._rope3(r0, _h, this.A); } else r0.visible = false;
    const S = this.shot;
    if (S.t > 0 && S.e) {
      S.t -= dt;
      h.arms.right.hand.getWorldPosition(_h);
      _c.set(S.e.position.x, S.e.position.y + 0.3, S.e.position.z);
      const k = Math.min(1, (0.55 - S.t) / 0.12);
      _d.lerpVectors(_h, _c, k);
      this._rope3(r1, _h, _d);
      if (S.t <= 0) { r1.visible = false; S.e = null; }
    } else r1.visible = false;
    // ---- cocoons
    for (const c of this.cocs) {
      const e = c.userData.e; if (!e) continue;
      if (!e.alive || !(e.stun > 0.05)) { c.visible = false; c.userData.e = null; continue; }
      const big = e.kind === 'drone' || e.kind === 'turret';
      c.position.set(e.position.x, e.position.y + (big ? 0 : 0.1), e.position.z);
      const w = big ? (e.radius || 2) * 1.15 : 0.85, hh = big ? w : 1.3;
      c.scale.set(w, hh, w); c.rotation.y += dt * 0.3;
      c.material.opacity = e.stun < 0.8 ? 0.9 * e.stun / 0.8 : 0.9;
    }
  }
  _rope3(mesh, from, to) {
    _f.copy(to).sub(from); const len = _f.length();
    if (len < 0.1) { mesh.visible = false; return; }
    mesh.position.copy(from); mesh.scale.set(1, len, 1); mesh.quaternion.setFromUnitVectors(_UP, _f.multiplyScalar(1 / len)); mesh.visible = true;
  }

  // ------------------------------------------------------------ combat
  webTarget(tg) {
    if (!('stun' in tg)) return false;
    tg.stun = Math.max(tg.stun || 0, rnd(3.6, 4.6));
    tg.tumble?.set?.(0, 0, 0);
    if (tg.knockV) { _d.set(this.a.position.x - tg.position.x, 0, this.a.position.z - tg.position.z).normalize(); tg.knockV.addScaledVector(_d, tg.kind === 'drone' ? 7 : 13); }
    this.shot.t = 0.55; this.shot.e = tg;
    let c = this.cocs.find((m) => !m.userData.e) || this.cocs[0];
    c.userData.e = tg; c.visible = true;
    this.stats.webs++;
    this.say('web');
    return true;
  }

  fight(tg, dt, B, a) {
    const h = a.hero, p = a.position, d = flat(tg.position, p), hi = tg.position.y - p.y, cd = a.cd;
    h.lookTarget = tg.position;
    if (this.busy) {
      if ((this.mode === 'swing' || this.mode === 'zip') && d < 24) this.detach();
      else if (!this.journey && this.mode === 'air' && d > 40) { this.jgoal.copy(tg.position); this.journey = true; this.attach = true; }
      this.tick(dt); return;
    }
    if (this.landT > 0) { a._stop(dt); return; }
    a._face(tg.position, dt, 10);
    if (cd.dodge < 0 && a._underFire(B)) { cd.dodge = 3.5; a._begin('flip', 0.8); a.atk.sgn = Math.random() < 0.5 ? 1 : -1; this.stats.flips++; return; }
    if (d > 40 && a.m.cityT > this.walkUntil) { this.travel(dt, tg.position, 30); return; }
    if (hi < -7 && d < 24 && d > 5) { this.dive(tg); return; }
    const stunned = tg.stun > 0.4;
    if (!stunned && d > 5 && d < 32 && cd.b <= 0 && 'stun' in tg && hi < 14 && hi > -14) { cd.b = rnd(3.2, 5); a._begin('webshot', 0.62); return; }
    if (d < 3.4 && Math.abs(hi) < 3.5 && cd.a <= 0) { cd.a = 0.85; a._begin('kick', 0.62); this.stats.kicks++; return; }
    if (hi > 5 && d < 6) { a._stop(dt); return; }   // out of reach above: wait for the web to bring him down
    const sm = a._slotMove(tg, dt);
    if (sm) return;
    if (sm === null && d > 2.4) a._moveTo(tg.position.x, tg.position.z, a.spec.speed, dt, 2.4); else { a._face(tg.position, dt, 10); a._stop(dt); h.state = 'ready'; }
  }

  attack(a, atk, dt, B, tg) {
    const h = a.hero, p = a.position;
    switch (atk.name) {
      case 'webshot':
        if (!atk.fired && h.act > 0.3 && tg) { atk.fired = true; this.webTarget(tg); }
        break;
      case 'kick': {
        const s = THREE.MathUtils.clamp((h.act - 0.12) / 0.6, 0, 1);
        h.spinA = s > 0 && s < 1 ? Math.PI * 2 * ease(s) : 0;
        if (!atk.fired && h.act > 0.42) { atk.fired = true; a._meleeAt(B, 3.8, 64, 14); B.fx.sparks?.(_h.copy(p).setY(p.y + 1), new THREE.Color(1, 0.9, 0.6)); }
        break;
      }
      case 'flip': {
        const k = atk.t / atk.dur, sg = atk.sgn || 1;
        h.flipA = Math.PI * 2 * ease(Math.min(1, k * 1.05));
        _d.set(Math.cos(h.heading) * sg, 0, -Math.sin(h.heading) * sg);
        const nx = p.x + _d.x * 8.5 * dt, nz = p.z + _d.z * 8.5 * dt;
        if (!this._solid(nx, p.y + 0.6, nz) && !this._solid(nx, p.y + 1.6, nz)) { p.x = nx; p.z = nz; }
        p.y += (this.W.supportHeight(p.x, p.z, p.y + 0.8) - p.y) * Math.min(1, dt * 14);
        if (k > 0.97) h.flipA = 0;
        break;
      }
      default: break;
    }
  }
}

const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));

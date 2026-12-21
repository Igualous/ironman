// ---------------------------------------------------------------------------
// Thor, hostile (level 5). NEW free flight (the campaign / Free Roam Thor only
// leaps): a velocity-driven air state on the Ally Thor model (pose 'fly': fist
// and hammer forward). He chases the player at altitude with prediction and
// rotates between
//   bolts      volleys of lightning bolts (Battle bolts, visible, dodgeable)
//   hammer     Mjolnir thrown at the predicted point, returns to his hand
//   dive       climbs, then dive-bombs: shock ring on impact, then he stands
//              on the ground for a moment (the player's opening)
//   storm      lightning storm: ring telegraphs around the player, then strikes
//   melee      hammer swings when the player is close
// Big attacks (hammer, dive, storm) hold the force's attack token, so he and
// the Hulk never hit in the same window. He avoids buildings (altitude floor
// from world.supportHeight) and retreats skyward when defeated.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { Op } from './heroes_ops.js';
import { audio } from '../../audio.js';
import { rnd, flat } from './heroes_base.js';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _e = new THREE.Vector3();
const BLUE = 0x9fd8ff;

export class ThorFoe extends Op {
  constructor(F) {
    super(F, 'thor', 'Thor', 4500, { speed: 7.6 });
    this.cool_ = 70; this.coolFor = 70;
    this.wrap.radius = 2.4;
    this.vel = new THREE.Vector3(); this.pitch = 0; this.orbit = rnd(0, 6.28); this.dir = 1;
    this.cd = { bolt: 2, hammer: 7, dive: 10, storm: 12, melee: 0, pick: 1 };
    this.mode = 'hover'; this.mt = 0; this.burst = 0; this.burstT = 0; this.mj = null; this.storm = null; this.dv = null;
    this.goal = new THREE.Vector3(); this.searchI = 3;
  }

  begin() {
    const F = this.F, W = F.world;
    const spot = F.spot(75, 130, { front: true });
    if (!spot) return false;
    this._wake(spot);
    const a = this.ally, h = a.hero;
    a.position.y = Math.max(spot.y + 26, F.player.position.y + 8);
    this.vel.set(0, 0, 0); this.pitch = 0;
    h.pose = 'call'; h.airborne = true; h.root.rotation.order = 'YXZ'; h.root.visible = false;
    h.props.hammer.visible = true;
    // lightning strike arrival: the sky cracks first, he steps out of the flash
    const p = a.position;
    F.B.zap(_a.set(p.x + 4, p.y + 130, p.z - 3), _b.copy(p), 0xdff0ff, 0.5, 4);
    F.B.ring(_c.set(p.x, W.groundHeight(p.x, p.z) + 0.3, p.z), 16, BLUE, 0.9);
    F.fx.flash?.(_e.copy(p), 0xdff0ff, 6, 0.6);
    audio.thunder?.(120, 0.9);
    F.player.shake = Math.max(F.player.shake || 0, 0.4);
    this._register();
    this.state = 'enter'; this.t = 0; this.mode = 'hover'; this.mt = 0;
    this.cd.bolt = 2.5; this.cd.hammer = 7; this.cd.dive = 9; this.cd.storm = 11; this.cd.melee = 0;
    this.mj = null; this.storm = null; this.dv = null; this.burst = 0;
    F.say('thor', 'enter');
    return true;
  }

  // ------------------------------------------------------------ movement
  _fly(dt, goal, speed, acc = 2.4) {
    const F = this.F, W = F.world, a = this.ally, p = a.position, v = this.vel;
    _a.copy(goal).sub(p);
    const d = _a.length();
    const sp = Math.min(speed, d * 1.8 + 3);
    _a.normalize().multiplyScalar(sp);
    v.lerp(_a, Math.min(1, acc * dt));
    // keep above the roofs ahead
    const px = p.x + v.x * 0.9, pz = p.z + v.z * 0.9;
    const floor = Math.max(W.supportHeight(p.x, p.z), W.supportHeight(px, pz), W.supportHeight((p.x + px) / 2, (p.z + pz) / 2)) + 7;
    if (p.y + v.y * 0.9 < floor) v.y = Math.max(v.y, (floor - p.y) * 1.6 + 2);
    p.addScaledVector(v, dt);
    const g = W.groundHeight(p.x, p.z) + 3;
    if (p.y < g && !this.grounded) p.y = g;
    if (W.pointInSolid(_c.set(p.x, p.y + 1, p.z))) { p.y = W.supportHeight(p.x, p.z) + 3; v.y = Math.max(0, v.y); }
  }
  _pose(dt, face = null, pose = 'fly', pitchTo = null) {
    const a = this.ally, h = a.hero, v = this.vel;
    h.pose = pose; h.airborne = pose === 'fly' || pose === 'call'; h.speed = 0;
    let want = h.heading;
    const sp = Math.hypot(v.x, v.z);
    if (face) want = Math.atan2(-(face.x - a.position.x), -(face.z - a.position.z));
    else if (sp > 3) want = Math.atan2(-v.x, -v.z);
    let dy = want - h.heading; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    h.heading += THREE.MathUtils.clamp(dy, -dt * 5, dt * 5);
    const pt = pitchTo ?? (pose === 'fly' ? -Math.min(1.25, v.length() / 38) : 0);
    this.pitch += (pt - this.pitch) * Math.min(1, dt * 5);
    h.root.rotation.x = this.pitch;
  }

  // hover point: ~26 m from the player, orbiting, above the roofs
  _hoverGoal(out, R = 26, up = 12) {
    const F = this.F, P = F.player.position, W = F.world;
    this.orbit += this.dir * 0.35 * 0.016;
    out.set(P.x + Math.cos(this.orbit) * R + F.player.velocity.x * 0.8, 0, P.z + Math.sin(this.orbit) * R + F.player.velocity.z * 0.8);
    out.y = Math.max(P.y + up, W.supportHeight(out.x, out.z) + 14, W.groundHeight(out.x, out.z) + 22);
    return out;
  }

  update(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position, W = F.world, now = F.time;
    this.t += dt; this.mt += dt;
    for (const k in this.cd) this.cd[k] -= dt;
    h.update(dt);
    this.pos.set(a.position.x, a.position.y + 1.2, a.position.z);
    this._mjTick(dt);
    if (this.state === 'enter') {
      h.root.visible = this.t > 0.45;
      this._pose(dt, P, 'call', 0);
      if (this.t > 1.3) { this.state = 'fight'; this.t = 0; this.mode = 'hover'; this.mt = 0; h.pose = 'fly'; }
      return;
    }
    if (this.state === 'down' || this.state === 'exit') {
      // retreat skyward, trailing lightning
      this._fly(dt, _a.set(a.position.x + this.vel.x, a.position.y + 200, a.position.z + this.vel.z), 130, 2.2);
      this.grounded = false;
      this._pose(dt, null, 'fly', -1.4);
      if (this.state === 'down' && this.t < 0.2) F.B.zap(_b.copy(a.position), _c.set(a.position.x + rnd(-15, 15), a.position.y + 40, a.position.z + rnd(-15, 15)), BLUE, 0.2, 3);
      if (this.t > 2.2 || a.position.y - W.groundHeight(a.position.x, a.position.z) > 190) {
        F.fx.flash?.(_e.copy(a.position), 0xdff0ff, 4, 0.3);
        this.storm = null; this.dv = null; this.mj = null;
        this.release(this.state === 'down' ? this.coolFor : 0); F.tokenFree('thor');
      }
      return;
    }
    // ---- fight
    const eyes = _b.copy(a.position).setY(a.position.y + 1.6);
    const sees = this.look(dt, 300, true, eyes);
    const eng = F.engaged();
    if (!eng) {
      this.sub = 'search'; this.mode = 'hover';
      if ((this.searchT = (this.searchT ?? 0) - dt) <= 0) { this.searchT = rnd(8, 12); this.searchI += 2; this.goal.copy(F.sys.searchPoint(this.searchI) || F.sys.lastKnown); }
      _e.copy(this.goal).setY(Math.max(this.goal.y, W.supportHeight(this.goal.x, this.goal.z)) + 38);
      this._fly(dt, _e, 40);
      this._pose(dt, null, 'fly');
      F.tokenFree('thor');
      return;
    }
    const d3 = a.position.distanceTo(P), dF = flat(a.position, P);
    h.lookTarget = P;
    // too far: close the gap fast (he is a thunder god, not a slow target)
    const catchUp = d3 > 170 ? 130 : d3 > 90 ? 85 : 52;
    switch (this.mode) {
      case 'hover': this._hover(dt, d3, dF, sees, catchUp); break;
      case 'melee': this._melee(dt); break;
      case 'bolt': this._boltMode(dt); break;
      case 'hammer': this._hammerMode(dt); break;
      case 'storm': this._stormMode(dt); break;
      case 'dive': this._diveMode(dt); break;
      case 'recover': this._recover(dt); break;
    }
  }

  _setMode(m) { this.mode = m; this.mt = 0; }

  _hover(dt, d3, dF, sees, catchUp) {
    const F = this.F, a = this.ally, P = F.player.position, now = F.time;
    this.sub = 'hover';
    const far = d3 > 70;
    this._hoverGoal(_a, far ? 30 : 24, F.flying() ? 8 : 14);
    this._fly(dt, _a, catchUp, far ? 2.8 : 2.0);
    this._pose(dt, P, 'fly');
    if (this.cd.pick > 0 || !sees) return;
    // choose the next move
    if (d3 < 8 && this.cd.melee <= 0) { this._setMode('melee'); this.melee = { fired: false }; return; }
    const down = F.playerDown();
    if (down && this.cd.dive <= 0 && d3 < 150 && F.tokenTry('thor', 6)) { this._startDive(); return; }
    if (this.cd.bolt <= 0 && d3 < 200) { this._setMode('bolt'); this.burst = 3 + (Math.random() < 0.4 ? 2 : 0); this.burstT = 0.5; this.cd.bolt = rnd(2.6, 3.8); return; }
    if (this.cd.hammer <= 0 && d3 > 14 && d3 < 120 && F.tokenTry('thor', 3.4)) { this._startHammer(); return; }
    if (this.cd.storm <= 0 && d3 < 160 && F.tokenTry('thor', 4.8)) { this._startStorm(); return; }
    this.cd.pick = 0.5;
    void dF; void now;
  }

  // ---- bolts
  _boltMode(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position;
    this._fly(dt, this._hoverGoal(_a, 26, 10), 34, 1.8);
    this._pose(dt, P, 'call', -0.1);
    if ((this.burstT -= dt) <= 0) {
      if (this.burst <= 0) { this.cd.pick = 0.8; this._setMode('hover'); return; }
      this.burst--; this.burstT = 0.22;
      if (!F.fireOk('thor', 'hulk', 0.0)) return;
      const from = h.weaponPoint(_c);
      const tgt = F.player.velocity.length() > 1 ? this.aimAt(from, 115, _e) : _e.copy(P);
      const dir = _a.copy(tgt).sub(from);
      const dist = dir.length();
      dir.x += rnd(-1, 1) * dist * 0.025; dir.y += rnd(-1, 1) * dist * 0.02; dir.z += rnd(-1, 1) * dist * 0.025;
      F.B.bolt(from, dir, 115, 9, 'ally', BLUE, { size: 1.6, life: 3 });
      F.B.zap(from, _b.copy(from).addScaledVector(dir.normalize(), 3), 0xdff0ff, 0.1, 0.5);
      audio.ui?.(900 + Math.random() * 400, 0.05);
    }
  }

  // ---- Mjolnir thrown
  _startHammer() {
    const F = this.F, a = this.ally, h = a.hero;
    this._setMode('hammer'); this.cd.hammer = rnd(9, 13); this.hm = { phase: 'wind', t: 0 };
    F.B.ring(_c.copy(a.position), 6, BLUE, 0.5);
    void h;
  }
  _hammerMode(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position, m = this.hm;
    m.t += dt;
    this._fly(dt, this._hoverGoal(_a, 28, 10), 25, 1.6);
    this._pose(dt, P, 'swing', -0.1);
    h.state = 'swing'; h.act = Math.min(1, m.t / 0.6);
    if (m.phase === 'wind' && m.t > 0.55) {
      m.phase = 'thrown';
      this._throw();
    }
    if (m.t > 1.2 && !this.mj) { this.cd.pick = 1.2; this._setMode('hover'); F.tokenFree('thor'); }
  }
  _throw() {
    const F = this.F, a = this.ally, h = a.hero;
    if (!this.mjMesh) {
      const g = new THREE.Group();
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.62, 0.62), new THREE.MeshStandardMaterial({ color: 0x9aa1ac, metalness: 0.9, roughness: 0.3, emissive: 0x335577, emissiveIntensity: 0.6 }));
      const haft = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.1, 6), new THREE.MeshStandardMaterial({ color: 0x3a2a1c }));
      haft.position.y = -0.75; g.add(head, haft); g.scale.setScalar(1.2);
      this.mjMesh = g; F.group.add(g);
    }
    const from = h.weaponPoint(_c).clone();
    const tgt = this.aimAt(from, 80, _e).clone();
    this.mj = { p: from, to: tgt, v: new THREE.Vector3(), back: false, t: 0, hit: false };
    this.mj.v.copy(tgt).sub(from).normalize().multiplyScalar(80);
    this.mjMesh.visible = true; this.mjMesh.position.copy(from);
    h.props.hammer.visible = false;
    audio.ui?.(260, 0.06);
  }
  _mjTick(dt) {
    const m = this.mj; if (!m) return;
    const F = this.F, a = this.ally, h = a.hero, P = F.player, W = F.world;
    m.t += dt;
    this.mjMesh.rotation.x += dt * 18;
    if (!m.back) {
      m.p.addScaledVector(m.v, dt);
      if (!P.dead && m.p.distanceTo(_e.copy(P.position).setY(P.position.y + 0.3)) < 3.4 && !m.hit) {
        m.hit = true; F.hurtPlayer(24, m.p); _a.copy(m.v).setY(0.3); F.knockPlayer(_a, 26, 0.35);
        F.B.zap(_b.copy(m.p), _c.copy(m.p).add(_a.set(rnd(-5, 5), rnd(0, 5), rnd(-5, 5))), BLUE, 0.2, 2);
        F.fx.sparks?.(m.p.clone(), new THREE.Color(BLUE)); m.back = true;
      } else if (W.pointInSolid(m.p) || m.p.y < W.groundHeight(m.p.x, m.p.z) || m.t > 1.6 || m.p.distanceTo(m.to) < 1.5 && m.t > 0.2) {
        F.B.ring(m.p, 8, BLUE, 0.5); F.fx.sparks?.(m.p.clone(), new THREE.Color(BLUE));
        const dd = m.p.distanceTo(P.position);
        if (!m.hit && dd < 7) { m.hit = true; F.hurtPlayer(14, m.p); }
        m.back = true;
      }
    } else {
      const hand = h.weaponPoint(_c);
      _a.copy(hand).sub(m.p); const dist = _a.length();
      const sp = 95 * dt;
      if (dist < sp + 1.2 || m.t > 5) { this.mj = null; this.mjMesh.visible = false; h.props.hammer.visible = true; F.fx.flash?.(_b.copy(hand), BLUE, 1.5, 0.1); return; }
      m.p.addScaledVector(_a.normalize(), sp);
    }
    this.mjMesh.position.copy(m.p);
  }

  // ---- dive-bomb
  _startDive() {
    this.F.tokenTry('thor', 6);
    this._setMode('dive'); this.cd.dive = rnd(10, 14); this.dv = { phase: 'climb', t: 0 };
    this.F.sys.radio?.('Thor: Stand and face the thunder!', 'THOR');
  }
  _diveMode(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position, W = F.world, dv = this.dv, p = a.position;
    dv.t += dt;
    if (dv.phase === 'climb') {
      _a.set(P.x + 6, Math.max(P.y + 48, W.supportHeight(P.x, P.z) + 55), P.z + 6);
      this._fly(dt, _a, 60, 3);
      this._pose(dt, P, 'call', -0.1);
      F.B.ring(_c.set(P.x, W.groundHeight(P.x, P.z) + 0.3, P.z), 11, BLUE, 0.4);   // marker under the player's feet
      if (dv.t > 1.15 || p.y > _a.y - 6) { dv.phase = 'drop'; dv.t = 0; this.vel.set(0, 0, 0); }
    } else {
      // dive straight at where he will be, fast
      const T = _e.copy(P).addScaledVector(F.player.velocity, 0.25);
      _a.copy(T).sub(p); const d = _a.length();
      this.vel.lerp(_a.normalize().multiplyScalar(105), Math.min(1, dt * 5));
      p.addScaledVector(this.vel, dt);
      this._pose(dt, null, 'fly', -1.5);
      h.root.rotation.x = -1.45;
      const gy = W.groundHeight(p.x, p.z) + 1.4;
      if (d < 5 || p.y < gy + 0.5 || W.pointInSolid(_c.set(p.x, p.y + 0.5, p.z)) || dv.t > 2.2) this._impact(p.y < gy ? gy : p.y);
    }
  }
  _impact(y) {
    const F = this.F, a = this.ally, p = a.position, W = F.world, P = F.player;
    p.y = Math.max(y, W.supportHeight(p.x, p.z));
    this.grounded = true; this.vel.set(0, 0, 0);
    F.B.ring(_c.set(p.x, p.y + 0.3, p.z), 16, BLUE, 0.8);
    F.B.zap(_a.set(p.x, p.y + 80, p.z), _b.set(p.x, p.y + 1, p.z), 0xdff0ff, 0.35, 3);
    F.sys.noBlame?.(0.5); F.fx.explosion?.(_c.set(p.x, p.y + 0.5, p.z).clone(), 1.1, false);
    F.fx.dust?.(p.clone(), 0.9);
    audio.explosion?.(true, p.clone());
    audio.thunder?.(60, 0.8);
    const d = Math.hypot(P.position.x - p.x, P.position.z - p.z), dy = Math.abs(P.position.y - p.y);
    if (!P.dead && d < 15 && dy < 14) {
      const k = 1 - 0.5 * d / 15;
      F.hurtPlayer(34 * k, p);
      _a.set(P.position.x - p.x, 0.5, P.position.z - p.z);
      F.knockPlayer(_a, 34 * k, 0.5, 0);
      F.stunPlayer(0.5);
    }
    F.player.shake = Math.min(1, (F.player.shake || 0) + 0.5);
    this._setMode('recover'); this.dv = null;
  }
  // grounded after the dive: an opening for the player
  _recover(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position, W = F.world;
    this.sub = 'recover';
    a.position.y += (W.supportHeight(a.position.x, a.position.z) - a.position.y) * Math.min(1, dt * 12);
    this._pose(dt, P, 'slam', 0);
    h.pose = null; h.state = 'slam'; h.act = Math.min(1, this.mt / 1.0); h.airborne = false;
    h.root.rotation.x = 0;
    if (this.mt > 1.7) { this.grounded = false; this.cd.pick = 1; this._setMode('hover'); F.tokenFree('thor'); h.state = 'ready'; this.vel.set(0, 6, 0); h.pose = 'fly'; }
  }

  // ---- lightning storm
  _startStorm() {
    const F = this.F, P = F.player.position, W = F.world;
    this._setMode('storm'); this.cd.storm = rnd(14, 19);
    const pts = [];
    // one strike aimed where he is heading, the rest around him
    const T = _e.copy(P).addScaledVector(F.player.velocity, 1.2);
    pts.push(new THREE.Vector3(T.x, W.groundHeight(T.x, T.z), T.z));
    for (let i = 0; i < 6; i++) { const an = rnd(0, 6.28), r = rnd(6, 22); pts.push(new THREE.Vector3(P.x + Math.cos(an) * r, W.groundHeight(P.x + Math.cos(an) * r, P.z + Math.sin(an) * r), P.z + Math.sin(an) * r)); }
    this.storm = { pts, t: 0, fired: 0 };
    for (let i = 0; i < Math.min(6, pts.length); i++) F.B.ring(_c.set(pts[i].x, pts[i].y + 0.3, pts[i].z), 5, BLUE, 1.5);
    audio.thunder?.(400, 0.5);
    F.sys.radio?.('Thor: Lightning, answer me!', 'THOR');
  }
  _stormMode(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player, S = this.storm;
    S.t += dt;
    _a.copy(this._hoverGoal(_b, 34, 22));
    this._fly(dt, _a, 28, 1.6);
    this._pose(dt, P.position, 'call', -0.05);
    h.state = 'call'; h.act = Math.min(1, S.t / 1.2);
    if (S.t > 1.5) {
      const i = Math.floor((S.t - 1.5) / 0.14);
      while (S.fired <= i && S.fired < S.pts.length) {
        const q = S.pts[S.fired++];
        F.B.zap(_c.set(q.x + rnd(-6, 6), q.y + 110, q.z + rnd(-6, 6)), _e.copy(q), 0xdff0ff, 0.35, 5);
        F.sys.noBlame?.(0.5); F.fx.explosion?.(q.clone().setY(q.y + 0.6), 0.55, false);
        audio.thunder?.(150, 0.5);
        const d = Math.hypot(P.position.x - q.x, P.position.z - q.z);
        if (!P.dead && d < 5.5) { F.hurtPlayer(26 * (1 - d / 11), q); F.stunPlayer(0.5); _a.set(P.position.x - q.x, 0.8, P.position.z - q.z); F.knockPlayer(_a, 14, 0.3); }
      }
      if (S.fired >= S.pts.length && S.t > 1.5 + S.pts.length * 0.14 + 0.4) { this.storm = null; this.cd.pick = 1; this._setMode('hover'); F.tokenFree('thor'); }
    }
  }

  // ---- melee
  _melee(dt) {
    const F = this.F, a = this.ally, h = a.hero, P = F.player.position;
    const d3 = a.position.distanceTo(P);
    this._fly(dt, _a.copy(P).setY(P.y + 1), 26, 3);
    this._pose(dt, P, 'swing', 0);
    h.state = 'swing'; h.act = Math.min(1, this.mt / 0.7);
    if (!this.melee.fired && this.mt > 0.42) {
      this.melee.fired = true;
      F.B.zap(h.weaponPoint(_c), _e.copy(P).setY(P.y + 1), BLUE, 0.15, 1);
      if (d3 < 9.5) { F.hurtPlayer(26, a.position); _a.set(P.x - a.position.x, 0.25, P.z - a.position.z); F.knockPlayer(_a, 30, 0.4); F.stunPlayer(0.3); }
    }
    if (this.mt > 0.8) { this.cd.melee = rnd(1.6, 2.4); this.cd.pick = 0.4; this._setMode('hover'); }
  }

  flinch(d, p) {
    this.ally.hero.hurtT = 0.2;
    this.F.fx.sparks?.(p ? p.clone() : this.pos.clone(), new THREE.Color(0.7, 0.85, 1));
  }
  onDefeat() {
    const a = this.ally;
    this._unregister(); this.mode = 'hover'; this.storm = null; this.dv = null; this.grounded = false;
    if (this.mj) { this.mj = null; this.mjMesh.visible = false; a.hero.props.hammer.visible = true; }
    this.F.tokenFree('thor');
    this.vel.set(0, 30, 0);
  }
  onLeave() { this.vel.set(0, 25, 0); this.F.tokenFree('thor'); this.storm = null; this.dv = null; this.grounded = false; }
  onRelease() {
    const a = this.ally;
    if (a) { a.hero.root.visible = false; a.hero.root.removeFromParent(); a.hero.airborne = false; a.hero.root.rotation.x = 0; a.hero.pose = null; a.hero.props.hammer.visible = true; }
    if (this.mjMesh) this.mjMesh.visible = false;
    this.mj = null;
  }
  dispose() { this.mjMesh?.removeFromParent(); this.mjMesh = null; super.dispose(); }
  dbg() { return { mode: this.mode, alt: this.ally ? Math.round(this.ally.position.y - this.F.world.groundHeight(this.ally.position.x, this.ally.position.z)) : 0 }; }
}

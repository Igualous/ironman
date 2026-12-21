import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Procedural walk / run for the player suit.
//
// The feet are planted in WORLD space and the legs are solved with analytic
// two-bone IK every frame, so a foot on the ground never slides — whatever
// the body does (accelerate, turn, strafe, stop). The gait cycle is driven by
// distance travelled (phase rate = speed / stride), not by time, so cadence
// always matches the real displacement and the cycle stops when the body
// stops.
//
// Cycle phase φ ∈ [0,1): left heel strike at φ = 0, right at φ = 0.5.
// Each foot:  stance  p ∈ [0, β)  heel strike → foot flat → mid-stance →
//                                   heel rise → push-off on the ball
//             swing   p ∈ [β, 1)  knee flexes, foot clears the ground, swings
//                                   forward, heel reaches for the next contact
// β (duty factor) goes from ~0.62 (walk: double support) to ~0.22 (run:
// flight phase). Stride length and cadence both grow with speed, and the
// cadence scales with 1/√(suit scale) so big suits take longer, slower steps.
//
// The upper body is layered on top of the cycle: pelvis rotation / list /
// lateral weight shift / vertical bob, torso counter-rotation, arms swinging
// opposite the legs with per-side lag and amplitude, a head that stabilises
// toward the walking direction, and two springs for the armour's weight
// (footfall compression and a short high-frequency mechanical ring).
//
// Rig conventions (measured, suit faces -z): hip +X = thigh forward,
// knee -X = flex, ankle +X = toes up, pelvis +Y = left hip back,
// pelvis/torso +Z = left side drops, torso/head +X = tilt back.
// ---------------------------------------------------------------------------

// strafeMax: fastest pure side-step (m/s). Short firm side steps top out
// around 7 steps/s; faster than this the legs would have to split or the hips
// sink, so a Shift-strafe is a brisk shuffle rather than a 4.4 m/s slide.
export const GROUND_SPEED = { slow: 1.6, walk: 3.3, run: 8, strafeMax: 2.2 };
// side steps (suit units): longest step, fastest cadence (steps / s), and the
// gap left between the feet when the trailing foot closes up
const LAT_STEP_MAX = 0.3;
const LAT_CADENCE_MAX = 7;
const LAT_GAP = 0.13;
const LAT_CROUCH = 0.003;

const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const frac = (x) => x - Math.floor(x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const THREE_clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (k, dt) => 1 - Math.exp(-k * dt);

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _D = new THREE.Vector3();
const _X = new THREE.Vector3();
const _Y = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _hint = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _mInv = new THREE.Matrix4();
const _basis = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _qPelvisW = new THREE.Quaternion();
const _e = new THREE.Euler();
const _eY = new THREE.Euler(0, 0, 0, 'YXZ');
const X_AXIS = new THREE.Vector3(1, 0, 0);
const FWD = new THREE.Vector3(0, 0, -1);

// damped spring: x'' = -w² x - 2ζw x'
class Spring {
  constructor(hz, zeta) { this.w = TAU * hz; this.z = zeta; this.x = 0; this.v = 0; }
  kick(v) { this.v += v; }
  step(dt) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-this.w * this.w * this.x - 2 * this.z * this.w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

export class Gait {
  constructor(S) {
    this.S = S;
    const L = S.legs.left;
    this.thigh = L.knee.position.length();
    this.shin = L.ankle.position.length();
    this.pelvisRest = S.pelvis.position.clone();
    this.hipRest = { left: S.legs.left.hip.position.clone(), right: S.legs.right.hip.position.clone() };
    // ankle height above the ground with a straight leg (suit units)
    this.ankleH = this.pelvisRest.y + this.hipRest.left.y - this.thigh - this.shin;
    this.heelZ = 0.075;   // rocker pivots, relative to the ankle (suit faces -z)
    this.ballZ = -0.105;
    this.feet = {};
    for (const key of ['left', 'right']) {
      const sd = key === 'left' ? -1 : 1;
      this.feet[key] = {
        key, sd, off: key === 'left' ? 0 : 0.5,
        homeX: this.hipRest[key].x * 1.18,
        plant: new THREE.Vector3(), yaw: 0,
        from: new THREE.Vector3(), fromYaw: 0,
        target: new THREE.Vector3(), targetYaw: 0,
        swing: false, adjust: false, u: 0, dur: 0.38, lift: 0,
        pitch: 0, liftPitch: 0, us: 0.5, ankle: new THREE.Vector3(), footYaw: 0,
      };
    }
    this.phase = 0;
    this.mode = 'idle';
    this.stopping = false;
    this.ready = false;
    this.ikW = 0;
    this.speedS = 0;
    this.runS = 0;
    this.latS = 0;
    this.latHalf = 0;
    this.gw = 0;
    this.prevYaw = 0;
    this.yawRate = 0;
    this.prevFwd = 0;
    this.accFwd = 0;
    this.idleT = 0;
    this.time = 0;
    this.lastBeta = 0.62;
    this.compress = new Spring(5.5, 0.45);   // footfall: legs absorb the armour's mass
    this.ring = new Spring(15, 0.14);        // mechanical ring through the plates
    this.pelvisYaw = 0;
    this.out = {
      torso: new THREE.Euler(), head: new THREE.Euler(),
      arms: { left: { sx: 0, sz: 0, ex: 0, wy: 0, wz: 0 }, right: { sx: 0, sz: 0, ex: 0, wy: 0, wz: 0 } },
      hand: 'relaxed', steps: 0, impact: 0, ring: 0, run: 0, speed: 0,
    };
  }

  // world-space home of a foot under the body
  _home(F, pos, yaw, s, out) {
    const x = F.homeX * s;
    return out.set(pos.x + x * Math.cos(yaw), pos.y, pos.z - x * Math.sin(yaw));
  }

  reset(pos, yaw, s) {
    for (const F of Object.values(this.feet)) {
      this._home(F, pos, yaw, s, F.plant);
      F.yaw = yaw; F.swing = false; F.adjust = false; F.pitch = 0;
    }
    this.mode = 'idle';
    this.stopping = false;
    this.ready = true;
  }

  // Continuity of the pelvis height across the air -> ground switch: the first
  // grounded frame keeps the old height as an offset that a spring bleeds off,
  // so touchdown has no 1-frame step. (Applied before the reach checks, so the
  // planted feet never get asked for more leg than exists.)
  _py(dt, y) {
    const P = this.S.pelvis;
    if (this.pyFresh) { this.pyFresh = false; this.pyOff = THREE_clamp(P.position.y - y, -0.2, 0.2); this.pyVel = 0; }
    if (this.pyOff) {
      const w = 22;   // critically damped
      this.pyVel += (-w * w * this.pyOff - 2 * w * this.pyVel) * dt;
      this.pyOff += this.pyVel * dt;
      if (Math.abs(this.pyOff) < 1e-4 && Math.abs(this.pyVel) < 1e-3) this.pyOff = 0;
    }
    return y + (this.pyOff || 0);
  }

  // Called whenever the suit is not on the ground: ease the pelvis back to rest
  // so the flight poses start from a neutral hip, and re-plant on landing.
  relax(dt) {
    const P = this.S.pelvis;
    P.position.lerp(this.pelvisRest, damp(8, dt));
    _q1.identity();
    P.quaternion.slerp(_q1, damp(8, dt));
    this.ready = false;
    this.landing = false;
    this.pyFresh = true;   // first grounded frame blends the pelvis height from where it was
    this.ikW = 0;
    this.gw = 0;
    this.out.steps = 0;
  }

  /**
   * @param {number} dt
   * @param {object} o  group (player THREE.Group), root (suit root), vel (world velocity),
   *                    s (suit scale), want (movement input held), hop (ground dodge),
   *                    run (run key held)
   */
  update(dt, o) {
    const S = this.S, out = this.out;
    const { group, root, vel, s } = o;
    const pos = group.position;
    const yaw = root.rotation.y;
    this.time += dt;
    this._s = s;
    out.steps = 0; out.impact = 0;
    if (this.landing) { this.landing = false; this.idleT = 0; this.compress.kick(-0.08); }
    if (!this.ready) { this.reset(pos, yaw, s); this.prevYaw = yaw; }
    // IK fades in from the flight pose; faster when moving, so a running landing does not skate
    this.ikW = Math.min(1, this.ikW + dt / (Math.hypot(vel.x, vel.z) > 1.5 ? 0.09 : 0.22));

    // ---------------- body motion ----------------
    const v = Math.hypot(vel.x, vel.z);
    this.speedS += (v - this.speedS) * damp(7, dt);
    // giants (Froude scaling): shape parameters are tuned for a 1x suit, so feed them the speed a 1x suit
    // would have at the same gait; stride and cadence below still use the real speed (longer, slower steps)
    const kv = s > 1.6 ? Math.sqrt(s) : 1;
    const sv = this.speedS / kv, svReal = this.speedS;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const lvx = vel.x * cy - vel.z * sy;          // body-local velocity
    const lvz = vel.x * sy + vel.z * cy;
    const fwdSpeed = -lvz;
    const fwdness = v > 0.05 ? clamp(fwdSpeed / v, -1, 1) : 1;
    this.yawRate += (clamp(wrap(yaw - this.prevYaw) / Math.max(dt, 1e-4), -6, 6) - this.yawRate) * damp(6, dt);
    this.prevYaw = yaw;
    this.accFwd += ((fwdSpeed - this.prevFwd) / Math.max(dt, 1e-4) - this.accFwd) * damp(5, dt);
    this.prevFwd = fwdSpeed;
    const latF = v > 0.05 ? Math.abs(lvx) / v : 0;
    // lateral cycle weight: a pure strafe side-steps (step out, transfer the
    // weight, close the other foot); diagonals are walked (the body turns)
    this.latS += (smooth(0.45, 0.85, latF) - this.latS) * damp(8, dt);
    const lat = this.latS;
    const r = smooth(4.2, 7, sv) * (1 - lat);   // walk → run blend (side steps never "run")
    this.runS = r;

    // teleport (elevator, respawn, story warp): re-plant under the body
    for (const F of Object.values(this.feet)) {
      if (!F.swing && Math.hypot(F.plant.x - pos.x, F.plant.z - pos.z) > 2.5 * s) { this.reset(pos, yaw, s); break; }
    }

    // gait parameters for the current speed
    const sc = 1 / Math.sqrt(s);
    // sideways and backward steps are shorter (and so quicker) than forward ones
    const strideK = 1 - 0.6 * latF - 0.3 * Math.max(0, -fwdness) * (1 - latF);
    const cadWalk = Math.min(4, lerp(clamp(1.8 + 0.6 * sv, 1.9, 3.85), 3.0 + 0.08 * sv, r) * sc / strideK);   // steps / s
    // Side steps: the legs can only splay so far before the hip has to sink
    // (a 0.45 m side step at 4 steps/s splayed them ~30° and dropped the
    // pelvis 8 cm per step). Keep each step short — its length set by how far
    // a nearly straight leg reaches sideways — and let the cadence follow the
    // speed instead.
    const latStep = clamp(0.09 + 0.1 * sv, 0.13, LAT_STEP_MAX) * s;
    const cadLat = clamp(svReal / latStep, 1.6 * sc, LAT_CADENCE_MAX * sc);
    const cadence = lerp(cadWalk, cadLat, lat);
    const beta = lerp(lerp(0.64 - 0.04 * smooth(0.5, 3, sv) - 0.1 * latF, clamp(0.34 - 0.015 * sv, 0.2, 0.32), r), 0.46, lat);
    this.lastBeta = beta;
    const stride = Math.max(0.05, svReal) / cadence;   // one step, metres
    let rate = svReal > 0.05 ? svReal / (2 * stride) : 0;  // cycles / s, from distance travelled
    // step-close stance: the feet straddle the body by half a step plus a
    // small gap, so the trailing foot closes up beside the leading one
    // without crossing, and both legs stay within a few degrees of vertical
    this.latHalf = lerp(0, Math.max(0, stride * beta + LAT_GAP * s / 2 - this.feet.right.homeX * s), lat);

    const moving = o.hop ? false : (v > 0.3 || (o.want && v > 0.08));
    const targetGw = moving ? smooth(0.15, 1.1, sv) : 0;
    this.gw += (targetGw - this.gw) * damp(moving ? 4 : 3, dt);
    const gw = this.gw;
    const pf = clamp(fwdness, 0.2, 1) * Math.max(gw, 0.35);   // heel-toe roll only when walking forward

    if (o.hop) {
      for (const F of Object.values(this.feet)) { this._home(F, pos, yaw, s, F.plant); F.yaw = yaw; F.swing = false; F.adjust = false; F.pitch *= 0.8; }
      this.mode = 'idle';
    } else if (this.mode === 'idle' && moving) {
      this._startWalk(vel, beta);
    }

    if (this.mode === 'walk') {
      if (!moving) this.stopping = true;
      else this.stopping = false;
      if (this.stopping) rate = Math.max(rate, 0.85 * sc);   // finish the step in progress
      rate = Math.max(rate, 0.3);
      this.phase = frac(this.phase + rate * dt);
      // land ahead so mid-stance is under the hip (side steps: centred on it)
      const lead = lerp(lerp(0.36, 0.34, r), 0.5, lat) * beta / rate;
      for (const F of Object.values(this.feet)) {
        const p = frac(this.phase + F.off);
        const stance = p < beta;
        if (!stance && !F.swing) {
          // toe-off
          F.swing = true; F.adjust = false;
          F.from.copy(F.plant); F.fromYaw = F.yaw; F.liftPitch = Math.min(F.pitch, 0);
          F.lift = lerp(lerp(0.06 + 0.015 * Math.min(sv, 3.5), 0.16 + 0.02 * sv, r), 0.026 + 0.005 * Math.min(sv, 3), lat) * s * Math.max(0.45, gw);   // side steps skim the ground
        }
        if (F.swing) {
          const u = clamp((p - beta) / (1 - beta), 0, 1);
          // Time to touchdown. On the frame the phase wraps into stance the
          // foot is landing now (p/rate ago), not a whole cycle from now.
          // The forward walk is tuned around that extra cycle (its heel lands
          // on the 0.62-leg reach clamp), so it is kept along the body's
          // forward axis only; sideways it threw the foot ~0.5 m out and split
          // the legs on every side step.
          const tr = stance ? -p / rate : (1 - p) / rate;
          this._target(F, pos, yaw, vel, tr, lead, s, stance ? (1 - smooth(0.15, 0.55, latF)) / rate : 0);
          if (stance || (this.stopping && u >= 0.999)) this._strike(F, r, sv);
          else this._swingPose(F, u, pos, r, pf, beta);
        }
        if (!F.swing) {
          const us = clamp(p / beta, 0, 1);
          F.us = us;
          F.pitch = this._stancePitch(us, r, pf);
          F.footYaw = F.yaw;
          this._ankleFromPlant(F, pos.y, s);
        }
      }
      if (this.stopping && !this.feet.left.swing && !this.feet.right.swing) {
        this.mode = 'idle'; this.stopping = false; this.idleT = 0;
      }
    }

    if (this.mode === 'idle') {
      this.idleT += dt;
      this._idleFeet(dt, pos, yaw, s);
    }

    // ---------------- pelvis ----------------
    const ph = this.phase;
    const mid = ph - beta / 2;   // 0 at left mid-stance
    // walk: vault over the leg; run: compress; side steps: level (the centre
    // of mass glides, only the weight shifts from foot to foot)
    const bobAmp = lerp(0.008 * smooth(0.3, 2.5, sv) + 0.003, -0.028, r) * gw * (1 - lat);
    let py = bobAmp * Math.cos(2 * TAU * mid);
    let px = -lerp(lerp(0.024, 0.01, r), 0.012, lat) * gw * Math.cos(TAU * mid);   // weight over the stance leg
    let pYaw = -lerp(0.075, 0.12, r) * gw * smooth(0.2, 2, sv) * Math.cos(TAU * ph) * (1 - 0.75 * lat);
    let pRoll = -lerp(0.04, 0.025, r) * gw * Math.cos(TAU * mid) * (1 - 0.6 * lat);
    const bank = clamp(this.yawRate * sv * 0.02 - lvx * 0.012, -0.13, 0.13);
    // firm, nearly straight support leg (~10-15° of knee flex); a little more
    // when running, and a constant few mm more when side-stepping so the wider
    // stance is reached without the hips dipping on every step
    const crouch = 0.005 + gw * 0.004 + 0.03 * r + LAT_CROUCH * lat * gw + (o.hop ? 0.13 : 0);
    if (this.mode === 'idle') {
      // stand between the feet, slow weight shift, breathing
      const lf = this.feet.left, rf = this.feet.right;
      const midX = ((lf.plant.x + rf.plant.x) / 2 - pos.x) * cy - ((lf.plant.z + rf.plant.z) / 2 - pos.z) * sy;
      px += (midX / s) * 0.6 + Math.sin(this.time * 0.45) * 0.007 * (1 - gw);
      pRoll += Math.sin(this.time * 0.45) * 0.012 * (1 - gw);
      py += Math.sin(this.time * 1.4) * 0.003;
    }
    const comp = this.compress.step(dt);
    const ringX = this.ring.step(dt);
    out.ring = ringX;
    this.pelvisYaw = pYaw;
    const P = S.pelvis;
    P.position.set(this.pelvisRest.x + px, this._py(dt, this.pelvisRest.y - crouch + py + comp), this.pelvisRest.z);
    _e.set(-0.03 * r * Math.max(0, fwdness) + comp * 1.2, pYaw, pRoll + bank, 'XYZ');
    P.quaternion.setFromEuler(_e);

    // never ask a stance leg for more than it can reach: lower the pelvis
    this._pelvisMatrix(group, root, P);
    let drop = 0;
    const reach = (this.thigh + this.shin) * 0.997 * s;
    for (const F of Object.values(this.feet)) {
      const hw = _v1.copy(this.hipRest[F.key]).applyMatrix4(_m);
      const dh = Math.hypot(hw.x - F.ankle.x, hw.z - F.ankle.z);
      const maxDy = Math.sqrt(Math.max(0, reach * reach - dh * dh));
      const weight = F.swing ? smooth(0.55, 0.95, F.u) : 1;
      let dd = (hw.y - F.ankle.y - maxDy) * weight;
      if (dd > 0 && !F.swing && this.mode === 'walk') dd = this._rockToReach(F, hw, reach, pos.y, s);
      drop = Math.max(drop, dd);
    }
    // instant attack (a planted foot must stay reachable), soft release
    // (side steps release slowly: the hips hold their height instead of
    // bobbing back up between footfalls)
    this.dropS = Math.max(drop / s, (this.dropS || 0) * (1 - damp(lerp(14, 6, lat), dt)));
    if (this.dropS > 1e-5) {
      P.position.y -= this.dropS;
      this._pelvisMatrix(group, root, P);
    }

    // ---------------- legs (two-bone IK) ----------------
    for (const F of Object.values(this.feet)) this._legIK(F);

    // ---------------- torso / head ----------------
    const lean = -(0.035 * smooth(0.5, 2.8, sv) * gw + 0.15 * r) * Math.max(0, fwdness)
      + 0.05 * gw * Math.max(0, -fwdness)                   // walking backward: upright, slight lean back
      - clamp(this.accFwd * 0.012, -0.08, 0.08)            // inertia: lean into acceleration
      + comp * 2.0 + ringX * 0.004;
    const breathe = Math.sin(this.time * 1.4) * 0.012 * (1 - gw);
    const tYaw = -pYaw * 1.65;                              // shoulders counter-rotate the pelvis
    const tRoll = -(pRoll + bank) * 0.75;
    out.torso.set(lean + breathe + (o.hop ? -0.12 : 0), tYaw, tRoll);
    // head: stabilised toward the direction of travel, a little behind the body
    const headBob = -bobAmp * 0.6 * Math.cos(2 * TAU * mid);
    out.head.set(-lean * 0.75 + headBob - comp * 2.5 + ringX * 0.006 + Math.sin(this.time * 0.31) * 0.01 * (1 - gw),
      -(pYaw + tYaw) * 0.9 + clamp(this.yawRate * 0.06, -0.15, 0.15) + Math.sin(this.time * 0.23) * 0.04 * (1 - gw),
      -(pRoll + bank + tRoll) * 0.6);

    // ---------------- arms ----------------
    // (side steps: the legs do not swing fore-aft, so neither do the arms much)
    const armAmp = gw * lerp(lerp(0.1, 0.3, smooth(0.6, 2.6, sv)), 0.55, r) * (1 - 0.7 * lat);
    for (const key of ['left', 'right']) {
      const A = out.arms[key];
      const sd = key === 'left' ? -1 : 1;
      const lag = key === 'left' ? 0.075 : 0.05;            // asymmetric: two pendulums, not one axle
      const ampK = key === 'left' ? 0.9 : 1;
      const aph = ph + (key === 'left' ? 0.5 : 0) - lag;    // right arm forward with the left leg
      const swing = Math.cos(TAU * aph);
      const fore = 0.5 + 0.5 * Math.cos(TAU * (aph - 0.08)); // forearm trails the upper arm
      A.sx = 0.03 + 0.1 * r + armAmp * ampK * swing + Math.sin(this.time * 1.4 + sd) * 0.008 * (1 - gw);
      A.sz = sd * (0.25 + 0.02 * r - 0.035 * gw * Math.max(0, swing));
      A.ex = lerp(0.27, 1.3, r) + gw * lerp(0.14, 0.28, r) * fore + Math.max(0, -ringX) * 0.01;
      A.wy = sd * 0.1 * swing * gw;
      A.wz = -sd * 0.05 * gw * fore;
    }
    out.hand = r > 0.5 ? 'grip' : 'relaxed';
    out.run = r;
    out.speed = sv;
    return out;
  }

  // Superhero landing, k 1 → 0 as the suit rises: right foot planted ahead,
  // left knee down behind on the toes, torso folded over the front thigh.
  // When k reaches 0 the feet are still where they landed; the idle
  // re-stepping then walks them back under the body.
  land(dt, o, k) {
    const S = this.S, out = this.out;
    const { group, root, s } = o;
    const pos = group.position, yaw = root.rotation.y;
    this._s = s;
    this.time += dt;
    out.steps = 0; out.impact = 0;
    // o.soft: graded touchdown / launch crouch - feet plant at their idle home
    // (or stay where the walk left them), IK fades in from the flight pose, and
    // the walk resumes from the same stance with no slide or pop
    const soft = !!o.soft;
    if (!this.landing) {
      const keep = soft && this.ready;
      this.landing = true; this.ready = true; this.mode = 'idle'; this.stopping = false;
      if (!soft) this.ikW = 0.35;
      this.gw = 0; this.dropS = 0;
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      for (const F of Object.values(this.feet)) {
        if (!keep) {
          if (soft) { this._home(F, pos, yaw, s, F.plant); F.yaw = yaw; }
          else {
            const lx = F.homeX * s * 1.15, lz = (F.sd > 0 ? -0.36 : 0.34) * s;
            F.plant.set(pos.x + lx * cy + lz * sy, pos.y, pos.z - lx * sy + lz * cy);
            F.yaw = yaw + (F.sd > 0 ? -0.12 : 0.1);
          }
        }
        F.swing = false; F.adjust = false; F.us = 0.5;
      }
    }
    this.ikW = Math.min(1, this.ikW + dt / (soft ? 0.2 : 0.12));
    const lf = this.feet.left, rf = this.feet.right;
    // o.stance (unibeam on the ground): both boots flat and planted at home, no kneeling foot
    lf.pitch = o.stance ? 0.04 * k : -1.15 * k; rf.pitch = 0.04 * k;
    // stance: boots track their home under the body (it may still shuffle slowly while firing)
    if (o.stance) for (const F of [lf, rf]) { this._home(F, pos, yaw, s, F.plant); F.yaw = yaw; }
    for (const F of [lf, rf]) { F.footYaw = F.yaw; this._ankleFromPlant(F, pos.y, s); }
    const P = S.pelvis;
    P.position.set(this.pelvisRest.x, this._py(dt, this.pelvisRest.y - 0.008 - (o.stance ? 0.04 : 0.47) * k), this.pelvisRest.z);
    _e.set(o.stance ? 0 : -0.12 * k, o.stance ? 0 : 0.16 * k, 0, 'XYZ');
    P.quaternion.setFromEuler(_e);
    this._pelvisMatrix(group, root, P);
    // never ask for more leg than there is: lower until both feet reach
    let drop = 0;
    const reach = (this.thigh + this.shin) * 0.997 * s;
    for (const F of [lf, rf]) {
      const hw = _v1.copy(this.hipRest[F.key]).applyMatrix4(_m);
      const dh = Math.hypot(hw.x - F.ankle.x, hw.z - F.ankle.z);
      drop = Math.max(drop, hw.y - F.ankle.y - Math.sqrt(Math.max(0, reach * reach - dh * dh)));
    }
    if (drop > 0) { P.position.y -= drop / s; this._pelvisMatrix(group, root, P); }
    for (const F of [lf, rf]) this._legIK(F);
    if (o.stance) { out.torso.set(0, 0, 0); out.head.set(0, 0, 0); }   // the beam layer owns chest/head
    else {
      out.torso.set(-0.55 * k, -0.2 * k, 0.04 * k);
      out.head.set(0.5 * k, 0.15 * k, 0);
    }
    out.ring = this.ring.step(dt);
    this.compress.step(dt);
    return out;
  }

  // plate lag: hip tassets / calf flaps trail the thigh and ring on contact
  plates(dt) {
    const S = this.S, M = S.mech;
    const k = this.out.ring;
    if (M?.tasset) for (const key of ['left', 'right']) { const t = M.tasset[key]; if (t) t.rotation.x += k * 0.02; }
  }

  // ---------------------------------------------------------------- feet --
  _startWalk(vel, beta) {
    const lf = this.feet.left, rf = this.feet.right;
    const swinging = lf.swing ? lf : rf.swing ? rf : null;
    let first;
    if (swinging) {
      first = swinging;
      this.phase = frac(beta + swinging.u * (1 - beta) - first.off);
      first.adjust = false;
    } else {
      // the foot that is further behind (along the motion) lifts first
      const d = vel.x * (lf.plant.x - rf.plant.x) + vel.z * (lf.plant.z - rf.plant.z);
      first = d <= 0 ? lf : rf;
      this.phase = frac(beta + 0.002 - first.off);
    }
    this.mode = 'walk';
    this.stopping = false;
  }

  _target(F, pos, yaw, vel, tLand, lead, s, extraFwd = 0) {
    const tAhead = tLand + lead;
    const pyaw = yaw + clamp(this.yawRate * (tAhead + extraFwd), -0.6, 0.6);
    this._home(F, pos, pyaw, s, F.target);
    // side steps: wider stance (see latHalf)
    F.target.x += F.sd * this.latHalf * Math.cos(pyaw);
    F.target.z -= F.sd * this.latHalf * Math.sin(pyaw);
    F.target.x += vel.x * tAhead;
    F.target.z += vel.z * tAhead;
    if (extraFwd) {
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const dz = (vel.x * sy + vel.z * cy) * extraFwd;   // body-local forward travel
      F.target.x += dz * sy; F.target.z += dz * cy;
    }
    // body-local clamp: never cross the feet when strafing, never overreach.
    // Sideways it is measured from where the body will be when the foot lands,
    // so the clamp does not drag a closing foot back during its swing.
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const bx = pos.x + vel.x * tLand, bz = pos.z + vel.z * tLand;
    let lx = (F.target.x - bx) * cy - (F.target.z - bz) * sy;
    let lz = (F.target.x - pos.x) * sy + (F.target.z - pos.z) * cy;
    const legLen = (this.thigh + this.shin) * s;
    const inner = Math.max(0.05 * s, LAT_GAP * s / 2 * this.latS);
    lx = F.sd < 0 ? clamp(lx, -0.55 * legLen, -inner) : clamp(lx, inner, 0.55 * legLen);
    lx += (bx - pos.x) * cy - (bz - pos.z) * sy;
    // and never land on / across the other foot while it is planted
    // (quick left-right reversals)
    const O = this.feet[F.sd < 0 ? 'right' : 'left'];
    if (!O.swing) {
      const ox = (O.plant.x - pos.x) * cy - (O.plant.z - pos.z) * sy;
      const gap = 0.1 * s;
      lx = F.sd < 0 ? Math.min(lx, ox - gap) : Math.max(lx, ox + gap);
    }
    lz = clamp(lz, -0.62 * legLen, 0.62 * legLen);
    F.target.set(pos.x + lx * cy + lz * sy, pos.y, pos.z - lx * sy + lz * cy);
    F.targetYaw = pyaw;
  }

  _swingPose(F, u, pos, r, pf, beta) {
    F.u = u;
    const k = u * u * (3 - 2 * u);
    const lift = F.lift * Math.sin(Math.PI * Math.pow(u, lerp(0.8, 0.62, r)));
    const yawF = F.fromYaw + wrap(F.targetYaw - F.fromYaw) * k;
    const heel = lerp(0.24, 0.06, r) * pf;
    F.pitch = lerp(F.liftPitch, heel, smooth(0.08, 0.92, u));
    F.footYaw = yawF;
    // interpolated ground point, then the same rocker offset as in stance
    _v3.lerpVectors(F.from, F.target, k);
    _v3.y = pos.y;
    this._ankleAt(F, _v3, yawF, F.pitch, lift);
  }

  _stancePitch(us, r, pf) {
    const heel = lerp(0.24, 0.06, r) * pf, toeOff = lerp(0.6, 0.8, r) * pf;
    const heelOff = lerp(0.5, 0.3, r);
    if (us < 0.16) return heel * (1 - smooth(0, 0.16, us));        // heel → foot flat
    if (us < heelOff) return 0;                                    // mid-stance
    return -toeOff * Math.pow(smooth(heelOff, 1, us), 1.2);        // heel rise → push-off
  }

  // A stance leg that cannot reach first rolls the foot: the heel lifts
  // earlier on push-off (ball pivot), the toes stay up longer after heel
  // strike (heel pivot). Only what is left over lowers the pelvis.
  _rockToReach(F, hw, reach, groundY, s) {
    const late = F.us > 0.3;
    const lim = late ? -1.05 : 0.42;
    let p = F.pitch, dd = 0;
    _v3.copy(F.plant); _v3.y = groundY;
    for (let i = 0; i < 24; i++) {
      const dh = Math.hypot(hw.x - F.ankle.x, hw.z - F.ankle.z);
      dd = hw.y - F.ankle.y - Math.sqrt(Math.max(0, reach * reach - dh * dh));
      if (dd <= 0 || (late ? p <= lim : p >= lim)) break;
      p = late ? Math.max(lim, Math.min(p, 0) - 0.045) : Math.min(lim, Math.max(p, 0) + 0.03);
      this._ankleAt(F, _v3, F.yaw, p, 0, s);
    }
    F.pitch = p;
    return Math.max(0, dd);
  }

  _strike(F, r, sv) {
    F.swing = false; F.adjust = false; F.u = 0;
    F.plant.copy(F.target);
    F.yaw = F.targetYaw;
    const impact = (0.35 + 0.65 * r) * smooth(0.2, 2.5, sv) + 0.15;
    this.compress.kick(-0.06 * impact);
    this.ring.kick((Math.random() < 0.5 ? -1 : 1) * 6 * impact);
    this.out.steps++;
    this.out.impact = Math.max(this.out.impact, impact);
  }

  _ankleFromPlant(F, groundY, s) {
    _v3.copy(F.plant); _v3.y = groundY;
    this._ankleAt(F, _v3, F.yaw, F.pitch, 0, s);
  }

  // ankle world position from a ground point, foot yaw and rocker pitch:
  // pitch > 0 (toes up) pivots on the heel, pitch < 0 on the ball of the foot
  _ankleAt(F, ground, yaw, pitch, lift, s = this._s) {
    const c = pitch >= 0 ? this.heelZ : this.ballZ;
    const y0 = this.ankleH, z0 = -c;
    const ly = y0 * Math.cos(pitch) - z0 * Math.sin(pitch);
    const lz = c + y0 * Math.sin(pitch) + z0 * Math.cos(pitch);
    F.ankle.set(ground.x + lz * Math.sin(yaw) * s, ground.y + ly * s + lift, ground.z + lz * Math.cos(yaw) * s);
  }

  _idleFeet(dt, pos, yaw, s) {
    const feet = [this.feet.left, this.feet.right];
    let active = feet.find((F) => F.swing);
    if (!active && this.idleT > 0.12) {
      // settle / turn-in-place: re-step the foot furthest from its home
      let worst = null, worstE = 0;
      for (const F of feet) {
        this._home(F, pos, yaw, s, _v2);
        const e = Math.hypot(F.plant.x - _v2.x, F.plant.z - _v2.z) / s + Math.abs(wrap(F.yaw - yaw)) * 0.25;
        if (e > worstE) { worstE = e; worst = F; }
      }
      if (worst && worstE > 0.13) {
        active = worst;
        worst.swing = true; worst.adjust = true; worst.u = 0;
        worst.from.copy(worst.plant); worst.fromYaw = worst.yaw;
        worst.dur = 0.36 * Math.sqrt(s);
        worst.lift = 0.055 * s;
      }
    }
    for (const F of feet) {
      if (F.swing) {
        F.u = Math.min(1, F.u + dt / F.dur);
        this._home(F, pos, yaw, s, F.target);
        F.targetYaw = yaw;
        if (F.u >= 1) {
          F.swing = false; F.adjust = false;
          F.plant.copy(F.target); F.yaw = yaw;
          this.compress.kick(-0.025);
          this.ring.kick(2.5);
          this.out.steps++; this.out.impact = Math.max(this.out.impact, 0.12);
          this.idleT = 0;
        } else {
          const k = F.u * F.u * (3 - 2 * F.u);
          _v3.lerpVectors(F.from, F.target, k); _v3.y = pos.y;
          F.pitch = 0.08 * Math.sin(Math.PI * F.u) - 0.1 * Math.sin(Math.PI * Math.min(1, F.u * 2)) * (F.u < 0.5 ? 1 : 0);
          F.footYaw = F.fromYaw + wrap(yaw - F.fromYaw) * k;
          this._ankleAt(F, _v3, F.footYaw, F.pitch, F.lift * Math.sin(Math.PI * F.u));
        }
      }
      if (!F.swing) {
        F.pitch *= 1 - damp(10, dt);
        F.footYaw = F.yaw;
        this._ankleFromPlant(F, pos.y, s);
      }
    }
  }

  // ------------------------------------------------------------------ IK --
  _pelvisMatrix(group, root, P) {
    group.updateMatrix(); root.updateMatrix(); P.updateMatrix();
    _m.multiplyMatrices(group.matrix, root.matrix).multiply(P.matrix);
    if (group.parent && !group.parent.isScene) _m.premultiply(group.parent.matrixWorld);
    _mInv.copy(_m).invert();
    _qPelvisW.copy(group.quaternion).multiply(root.quaternion).multiply(P.quaternion);
  }

  _legIK(F) {
    const Lg = this.S.legs[F.key];
    const a = this.thigh, b = this.shin;
    const hip = this.hipRest[F.key];
    // target in pelvis space
    _D.copy(F.ankle).applyMatrix4(_mInv).sub(hip);
    let d = _D.length();
    d = clamp(d, Math.abs(a - b) + 0.02, (a + b) * 0.9995);
    _D.normalize();
    // foot orientation in pelvis space (world yaw + rocker pitch + toe-out)
    _eY.set(F.pitch, F.footYaw - F.sd * 0.07, 0, 'YXZ');
    _q1.setFromEuler(_eY);
    _q2.copy(_qPelvisW).invert().multiply(_q1);               // foot in pelvis space
    // knee points where the foot points
    _hint.copy(FWD).applyQuaternion(_q2); _hint.y = 0;
    if (_hint.lengthSq() < 1e-4) _hint.copy(FWD);
    _hint.normalize();
    _X.crossVectors(_D, _hint);
    if (_X.lengthSq() < 1e-6) _X.copy(X_AXIS);
    _X.normalize();
    const alpha = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
    const kappa = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
    _Y.copy(_D).applyAxisAngle(_X, alpha).negate();            // thigh runs along -Y
    _Z.crossVectors(_X, _Y).normalize();
    _basis.makeBasis(_X, _Y, _Z);
    _q3.setFromRotationMatrix(_basis);
    const w = this.ikW;
    Lg.hip.quaternion.slerp(_q3, w);
    _e.set(-kappa, 0, 0, 'XYZ');
    _q1.setFromEuler(_e);
    Lg.knee.quaternion.slerp(_q1, w);
    // ankle = (hip·knee)⁻¹ · foot, within the boot's range of motion
    _q1.copy(_q3).multiply(_qK.setFromEuler(_e)).invert().multiply(_q2);
    _e.setFromQuaternion(_q1, 'XYZ');
    _e.set(clamp(_e.x, -0.95, 0.75), clamp(_e.y, -0.4, 0.4), clamp(_e.z, -0.3, 0.3), 'XYZ');
    _q1.setFromEuler(_e);
    Lg.ankle.quaternion.slerp(_q1, w);
  }
}
const _qK = new THREE.Quaternion();

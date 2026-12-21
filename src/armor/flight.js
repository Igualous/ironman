import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Procedural flight posture. Pure targets: Player._animate feeds them to the
// joints through its damped slerps (each group has its own stiffness, so the
// segments lag one another instead of moving in lockstep). Combat poses are
// layered on top by the caller and are never overwritten here.
//
// Rig signs (see memory suit-rig-axes): suit faces -z; root -X tips the body
// forward; shoulder/elbow +X swings forward; hip +X thigh forward, knee -X
// flexes, ankle +X toes up; torso/head +X tilt back; pelvis/torso +Z left side
// drops. Player yaw increases when turning left.
// ---------------------------------------------------------------------------
const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = THREE.MathUtils.lerp;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class FlightPose {
  constructor() {
    this.prevV = new THREE.Vector3(); this.have = false;
    this.acc = new THREE.Vector3();      // smoothed world acceleration
    this.prevYaw = 0; this.yawRate = 0;
    this.brakeK = 0; this.landK = 0; this.aeroK = 0; this.latK = 0; this.climbK = 0;
    this.out = {
      pitch: 0, roll: 0, torso: [0, 0, 0], head: [0, 0, 0], thrust: 0, brakeFx: 0, landFx: 0,
      legs: [{ hip: [0, 0, 0], knee: 0, ankle: 0 }, { hip: [0, 0, 0], knee: 0, ankle: 0 }],
      arms: [{ sx: 0, sz: 0, ex: 0, wr: 0, wb: 0, curl: 0 }, { sx: 0, sz: 0, ex: 0, wr: 0, wb: 0, curl: 0 }],
    };
    this.info = {};
  }

  reset(v) { this.have = false; this.brakeK = this.landK = this.aeroK = this.latK = this.climbK = 0; this.acc.set(0, 0, 0); if (v) this.prevV.copy(v); }

  // o: { vel, rootYaw, camYaw, camPitch, t, vStd, vBoost, boosting, brake, agl,
  //      aiming, torsoYaw (current torso twist), up (Space/C input) }
  update(dt, o) {
    const out = this.out, v = o.vel;
    if (!this.have) { this.prevV.copy(v); this.prevYaw = o.rootYaw; this.have = true; }
    // acceleration (finite difference, then smoothed so a frame hiccup is not a jolt)
    const inv = 1 / Math.max(dt, 1e-4);
    const ax = (v.x - this.prevV.x) * inv, ay = (v.y - this.prevV.y) * inv, az = (v.z - this.prevV.z) * inv;
    this.prevV.copy(v);
    const ka = damp(7, dt);
    this.acc.x += (ax - this.acc.x) * ka; this.acc.y += (ay - this.acc.y) * ka; this.acc.z += (az - this.acc.z) * ka;
    const yr = wrap(o.rootYaw - this.prevYaw) * inv; this.prevYaw = o.rootYaw;
    this.yawRate += (clamp(yr, -6, 6) - this.yawRate) * damp(6, dt);

    // velocity / acceleration in the body frame (suit faces -z, +x is its right)
    const cy = Math.cos(o.rootYaw), sy = Math.sin(o.rootYaw);
    const lvx = v.x * cy - v.z * sy, lvz = v.x * sy + v.z * cy;       // = v rotated by -yaw
    const lax = this.acc.x * cy - this.acc.z * sy, laz = this.acc.x * sy + this.acc.z * cy;
    const fwd = -lvz, lat = lvx, vy = v.y;
    const hs = Math.hypot(v.x, v.z), sp = Math.hypot(hs, vy);
    const spf = clamp(sp / o.vStd, 0, 1.4);
    const boostK = clamp((sp - o.vStd) / Math.max(1, o.vBoost - o.vStd), 0, 1);
    const hover = 1 - sstep(0.03, 0.22, spf);

    // smoothed blend weights (damped so a posture eases in and out)
    const horiz = hs / (sp + 1e-3);                                     // 1 = purely horizontal
    const aeroT = clamp(0.62 * Math.min(1, spf) + 0.38 * boostK, 0, 1) * (0.25 + 0.75 * horiz);
    this.aeroK += (aeroT * (1 - 0.8 * (o.brake ? 1 : 0)) - this.aeroK) * damp(3.2, dt);
    const brakeT = o.brake ? clamp(sp / (o.vStd * 0.45), 0, 1) : 0;
    this.brakeK += (brakeT - this.brakeK) * damp(o.brake ? 6 : 3, dt);
    const descending = vy < -0.8 || (o.brake && o.agl < 40);
    const landT = descending && vy < 3 ? clamp(1 - o.agl / 7, 0, 1) * (1 - 0.6 * clamp(hs / o.vStd, 0, 1)) : 0;
    this.landK += (landT - this.landK) * damp(4, dt);
    this.latK += (clamp(lat / o.vStd, -1, 1) - this.latK) * damp(5, dt);
    this.climbK += (clamp(vy / o.vStd, -1, 1) - this.climbK) * damp(4, dt);
    const aero = this.aeroK, brk = this.brakeK, land = this.landK, latK = this.latK, climb = this.climbK;
    const fastClimb = clamp(climb * 1.4 - 0.2, 0, 1);

    // ---- body pitch / roll: align the body axis with the path ----
    // gamma = path elevation; theta = angle of the body axis from vertical
    const hf = Math.max(0, fwd) + Math.abs(lat) * 0.35;
    const gamma = clamp(Math.atan2(vy, hf + 0.01), -1.05, 1.2);
    const theta = Math.PI / 2 - gamma;
    const w = 0.62 * Math.min(1, spf) + 0.38 * boostK;
    let pitch = -theta * w * (0.3 + 0.7 * horiz) - Math.min(0, vy) * 0.0;
    if (fwd < 0) pitch += clamp(-fwd / o.vStd, 0, 1) * 0.25;           // drifting backward: lean back
    pitch += clamp(laz * 0.0042, -0.28, 0.42);                          // thrust forward -> lean in; decel -> lean back
    pitch += brk * 0.42;                                                // S: flare the torso back, proportional to speed
    pitch += hover * (Math.sin(o.t * 1.7) * 0.03 + Math.sin(o.t * 4.3) * 0.012);
    pitch = lerp(pitch, 0.02, land * 0.85);
    // turbo: flat along the path - but only as far as the speed actually got there
    // (TAB at a standstill must not look supersonic): blend by speed relative to the turbo top
    const bw = o.boosting ? sstep(0.3, 0.78, sp / o.vBoost) : 0;
    if (bw > 0) pitch = lerp(pitch, clamp(-Math.atan2(Math.max(fwd, 1), vy), -2.1, -0.5), bw);
    // bank: into lateral motion and into turns, damped by lag in the caller
    let roll = -clamp(lat / o.vStd, -1.2, 1.2) * 0.5 * Math.min(1, 0.35 + spf);
    roll += clamp(this.yawRate * 0.2, -0.5, 0.5) * clamp(hs / o.vStd * 1.3, 0, 1);
    roll += clamp(-lax * 0.0035, -0.2, 0.2);
    roll += hover * (Math.sin(o.t * 1.3 + 1) * 0.035 + Math.sin(o.t * 3.7) * 0.01);
    roll *= 1 - 0.45 * bw;
    roll *= 1 - land * 0.7;
    out.pitch = pitch; out.roll = roll;

    // ---- torso / head: segments counter-rotate against the body roll/yaw ----
    const tw = o.torsoYaw || 0;
    out.torso[0] = 0.05 * bw + brk * -0.1 + aero * 0.04 + land * -0.1 + hover * Math.sin(o.t * 1.1) * 0.02;
    out.torso[1] = clamp(-this.yawRate * 0.07, -0.2, 0.2) * Math.min(1, spf + 0.3) + tw;
    out.torso[2] = -roll * 0.28 + Math.sin(o.t * 1.9) * 0.012 * hover;
    // head looks where the camera looks (relative to the torso), levelled against the bank
    const lookY = clamp(wrap(o.camYaw - o.rootYaw) - tw, -0.55, 0.55);
    const lookX = clamp(-o.camPitch * 0.5, -0.4, 0.4);                  // camPitch > 0 looks down
    out.head[0] = Math.min(0.75, -pitch * 0.55) * (0.8 + 0.2 * bw) + lookX * 0.6 * (1 - aero * 0.5);
    out.head[1] = lookY * (0.35 + 0.4 * hover);
    out.head[2] = -roll * 0.45;

    // ---- legs ----
    // hover: relaxed, one foot slightly ahead, toes down, small corrections
    const sw = Math.sin(o.t * 1.5), sw2 = Math.sin(o.t * 2.3 + 1.7);
    const L = out.legs[0], R = out.legs[1];
    const hovHip = [0.06 + sw * 0.03, -0.12 + sw2 * 0.03], hovKnee = [-0.16, -0.3], hovAnk = [-0.38 + sw2 * 0.05, -0.45 + sw * 0.05];
    const aeroHip = [-0.04, -0.06], aeroKnee = [-0.04, -0.1], aeroAnk = [-0.75, -0.75];
    const brkHip = [0.55, 0.38], brkKnee = [-0.55, -0.85], brkAnk = [0.15, 0.1];
    const landHip = [0.3, 0.2], landKnee = [-0.5, -0.4], landAnk = [0.05, 0.05];
    const clHip = [0.04, 0.0], clKnee = [-0.1, -0.12], clAnk = [-0.55, -0.55];
    for (let i = 0; i < 2; i++) {
      const sd = i === 0 ? -1 : 1;                                       // -1 left, +1 right (limb side)
      let hip = lerp(hovHip[i], aeroHip[i], aero), knee = lerp(hovKnee[i], aeroKnee[i], aero), ank = lerp(hovAnk[i], aeroAnk[i], aero);
      hip = lerp(hip, clHip[i], Math.abs(climb) * (1 - aero) * 0.8); knee = lerp(knee, clKnee[i], Math.abs(climb) * (1 - aero) * 0.8); ank = lerp(ank, clAnk[i], Math.abs(climb) * (1 - aero) * 0.8);
      hip = lerp(hip, brkHip[i], brk); knee = lerp(knee, brkKnee[i], brk); ank = lerp(ank, brkAnk[i], brk);
      hip = lerp(hip, landHip[i], land); knee = lerp(knee, landKnee[i], land); ank = lerp(ank, landAnk[i], land);
      // acceleration: feet trail a touch (inertia), more so at the lag of the thigh
      hip += clamp(laz * 0.0016, -0.1, 0.16);
      const leg = out.legs[i];
      // legs stay together (z ~ slightly inward), the lead leg reaches into a sidestep
      const inward = 0.03 * (1 - 0.6 * land);
      const lead = Math.max(0, latK * sd) * 0.3 - Math.max(0, -latK * sd) * 0.05;
      leg.hip[0] = hip + Math.abs(latK) * 0.05; leg.hip[1] = 0; leg.hip[2] = -sd * inward + sd * lead + sd * brk * 0.06;
      leg.knee = knee; leg.ankle = ank;
    }

    // ---- arms ----
    // hover: down and out, palms flat to the ground; aero: swept back, palms
    // thrusting rearward; brake: raised forward, palms facing the motion;
    // fast climb: pulled in along the body
    for (let i = 0; i < 2; i++) {
      const sd = i === 0 ? -1 : 1;
      const ph = sd * 1.3, sway = Math.sin(o.t * 2.3 + ph) * 0.03, sway2 = Math.sin(o.t * 1.6 + ph * 2) * 0.05;
      let sx = 0.12 + sway2 * hover, sz = sd * (0.32 + sway), ex = 0.2 + sway2 * 0.5, wr = 0, wb = sd * Math.PI / 2 * 0.85, curl = -0.12;
      // aerodynamic
      const asx = -0.42 - boostK * 0.18, asz = sd * (0.14 + 0.06 * (1 - boostK)), aex = 0.1, awr = sd * Math.PI / 2, awb = sd * 0.35, acurl = 0.05;
      const a = aero;
      sx = lerp(sx, asx, a); sz = lerp(sz, asz, a); ex = lerp(ex, aex, a); wr = lerp(wr, awr, a); wb = lerp(wb, awb, a); curl = lerp(curl, acurl, a);
      // fast climb: arms trail down the body
      const fc = fastClimb * (1 - a);
      sx = lerp(sx, -0.15, fc); sz = lerp(sz, sd * 0.16, fc); wb = lerp(wb, sd * Math.PI / 2 * 0.6, fc);
      // lateral: arm on the travel side opens toward it, the other tucks in
      const lt = latK * sd * 0.18 * (1 - a * 0.5);
      sz += lt;
      // brake: forearms forward, palms toward the direction of travel
      sx = lerp(sx, 0.95, brk); sz = lerp(sz, sd * 0.42, brk); ex = lerp(ex, 0.25, brk); wr = lerp(wr, 0, brk); wb = lerp(wb, sd * Math.PI / 2 * 0.15, brk);
      // landing: arms out for balance, palms down
      sx = lerp(sx, 0.2, land); sz = lerp(sz, sd * 0.5, land); ex = lerp(ex, 0.3, land);
      // acceleration swings arms back a touch (inertia)
      sx += clamp(laz * -0.0018, -0.1, 0.12);
      const arm = out.arms[i];
      arm.sx = sx; arm.sz = sz; arm.ex = ex; arm.wr = wr; arm.wb = wb; arm.curl = curl;
    }

    // ---- thruster intensity: speed + accel + brake effort + landing lift ----
    const accMag = Math.hypot(this.acc.x, this.acc.y + (o.agl < 30 ? 0 : 0), this.acc.z);
    out.thrust = clamp(0.18 + 0.5 * Math.min(1, spf) + clamp(accMag / 90, 0, 0.3) + 0.15 * Math.abs(o.up || 0) + brk * 0.3 + land * 0.35, 0, 1);
    out.brakeFx = brk; out.landFx = land;
    const i = this.info;
    i.fwd = fwd; i.lat = lat; i.vy = vy; i.aero = aero; i.brk = brk; i.land = land; i.yawRate = this.yawRate; i.hover = hover; i.laz = laz;
    return out;
  }
}
export { TAU };

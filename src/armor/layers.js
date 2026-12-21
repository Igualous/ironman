import * as THREE from 'three';
import { handPose } from './rig.js';

// ---------------------------------------------------------------------------
// Animation layer resolver (priority + blend) for the player suit.
//
//   collision (100) > free fall (90) > unibeam (80) > clip powers / melee (75)
//   > barrel roll (60) > LMB repulsor fire (40) > locomotion (base, always on)
//
// Locomotion (gait / flight pose, armor/gait.js + armor/flight.js) writes the
// joints first; the melee/power clips (armor/combat.js) overlay it; then
// Player calls finish(), which blends every active layer on top:
//
//  - each layer has a smoothed weight (w) and a per-part mask (root, pelvis,
//    torso, head, armL, armR, legL, legR), so upper and lower body can be
//    claimed separately (a free fall keeps the legs even while the unibeam
//    still holds half of the arms);
//  - per part, layers are walked from the highest priority down; an absolute
//    layer takes min(remaining, w * mask) of the part and lowers what is left
//    for the layers below; locomotion keeps whatever remains. Additive layers
//    (roll, fire recoil) ride on top of what is left;
//  - "reserve" layers (clips / melee) hold weight without posing: their pose
//    is already in the joints, they only stop the layers below from fighting
//    them.
// The joints are snapshotted before the layers touch them and restored at the
// start of the next frame, so locomotion's damped slerps never chase a pose
// the layers wrote (no feedback, weights stay exact).
//
// Rig signs (memory suit-rig-axes): suit faces -z. root/torso/head +X tilts
// BACK (-X forward); shoulder/elbow +X swings forward / flexes; hip +X thigh
// forward, knee -X flexes, ankle +X toes up; +Z = left side drops; for the
// left (-1) limb -Z opens it outward, +Z for the right (+1).
// ---------------------------------------------------------------------------
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const sm = (u) => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };
const TAU = Math.PI * 2;

export const PRIORITY = { collision: 100, freefall: 90, beam: 80, clip: 75, roll: 60, fire: 40 };

const PARTS = ['root', 'pelvis', 'torso', 'head', 'armL', 'armR', 'legL', 'legR'];
// root/pelvis: [x,y,z] rotation offsets (additive). torso/head: [x,y,z] euler.
// arm: [shoulder x,y,z, elbow x, wristRoll y, wrist z]; leg: [hip x,y,z, knee x, ankle x]
const SIZE = { root: 3, pelvis: 3, torso: 3, head: 3, armL: 6, armR: 6, legL: 5, legR: 5 };
const ADD_ONLY = { root: true, pelvis: true };

const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();

// barrel roll angle (rad, 0..2pi) over u = 0..1 and its phase name; Player drives
// the rigid root roll from it, the roll layer derives lead / lag from it
export function rollAngle(u) {
  if (u < 0.15) return { phase: 'start', a: -0.2 * Math.sin(u / 0.15 * Math.PI / 2) };
  if (u < 0.82) { const v = (u - 0.15) / 0.67; return { phase: 'roll', a: -0.2 + (TAU + 0.2) * v * v * (3 - 2 * v) }; }
  return { phase: 'recover', a: TAU + 0.08 * Math.sin((u - 0.82) / 0.18 * Math.PI) };
}
const rollA = (u) => (u <= 0 ? 0 : u >= 1 ? TAU : rollAngle(u).a);

// wind flutter: two incommensurate sines (limbs buffeted in a free fall)
const flutter = (t, f, a, ph = 0) => a * (Math.sin(TAU * f * t + ph) + 0.5 * Math.sin(TAU * f * 2.37 * t + ph * 1.9 + 0.7));

class Layer {
  constructor(id, w0 = 0) {
    this.id = id; this.pri = PRIORITY[id]; this.w = w0;
    this.reserve = false;
    this.hand = null;                // hand shape while this layer is on top ('fist' | 'open' ...)
    this.tg = {}; this.mask = {}; this.add = {};
    for (const p of PARTS) { this.tg[p] = new Float64Array(SIZE[p]); this.mask[p] = 0; this.add[p] = !!ADD_ONLY[p]; }
  }
  clear() { for (const p of PARTS) { this.tg[p].fill(0); this.mask[p] = 0; } this.hand = null; }
  setArm(i, sx, sy, sz, ex, wr = 0, wb = 0) { const a = this.tg[i ? 'armR' : 'armL']; a[0] = sx; a[1] = sy; a[2] = sz; a[3] = ex; a[4] = wr; a[5] = wb; }
  setLeg(i, hx, hy, hz, kx, ax) { const a = this.tg[i ? 'legR' : 'legL']; a[0] = hx; a[1] = hy; a[2] = hz; a[3] = kx; a[4] = ax; }
  set3(part, x, y, z) { const a = this.tg[part]; a[0] = x; a[1] = y; a[2] = z; }
}

// unibeam key poses. lean = torso x (+ back), head = head x, sx = shoulder x (- back),
// open = shoulder abduction, el = elbow flex, brace = legs/stance 0..1, root = body tilt
const BEAM_KEYS = {
  prep:    { lean: -0.20, head: 0.14, sx: 0.55, open: 0.20, el: 1.05, brace: 0.35, root: -0.04, trem: 0.0, curl: 0.9 },
  gather:  { lean: -0.36, head: 0.24, sx: 0.90, open: 0.05, el: 1.80, brace: 0.55, root: -0.10, trem: 0.3, curl: 1.3 },
  arch:    { lean: 0.20, head: -0.02, sx: 0.10, open: 0.55, el: 1.30, brace: 0.80, root: 0.08, trem: 0.55, curl: 1.35 },
  peak:    { lean: 0.74, head: -0.44, sx: -0.58, open: 1.28, el: 0.82, brace: 1.0, root: 0.30, trem: 0.8, curl: 1.4 },
  sustain: { lean: 0.60, head: -0.36, sx: -0.44, open: 1.12, el: 0.95, brace: 1.0, root: 0.22, trem: 1.0, curl: 1.4 },
  end:     { lean: 0.22, head: -0.10, sx: 0.0, open: 0.55, el: 1.10, brace: 0.5, root: 0.06, trem: 0.0, curl: 0.9 },
};
const mixPP = (a, b, u, out) => { for (const k in a) out[k] = lerp(a[k], b[k], u); return out; };

// collision classes: pose amplitude
const COLL_AMP = { light: 0.55, strong: 1.0, bridge: 0.8, terrain: 0.7, vehicle: 0.9, object: 0.4 };

export class AnimLayers {
  constructor(player) {
    this.p = player;
    this.S = null;
    this.rootOff = new THREE.Vector3();           // applied by Player before the centre-of-mass offset
    this.dirty = false;
    this.saved = [];
    this.t = 0;
    this.L = {
      collision: new Layer('collision'), freefall: new Layer('freefall'), beam: new Layer('beam'),
      clip: new Layer('clip'), roll: new Layer('roll'), fire: new Layer('fire'),
    };
    this.L.clip.reserve = true;
    this.sorted = Object.values(this.L).sort((a, b) => b.pri - a.pri);
    this.res = {};
    for (const p of PARTS) this.res[p] = { W: 0, abs: new Float64Array(SIZE[p]), add: new Float64Array(SIZE[p]), addOn: false };
    this.info = { w: {}, top: 'locomotion', beamBrace: 0 };
    // unibeam state
    this.pp = { ...BEAM_KEYS.end }; this.beamRet = 1; this.beamKick = 0; this.beamPrev = 'idle';
    this.beamMix = { ...BEAM_KEYS.end };
    this.collT = 0; this.collCount = 0;
  }

  _bind(S) {
    this.S = S;
    this.saved = [];
    this.dirty = false;
    const J = this.joints = {
      pelvis: [S.pelvis], torso: [S.torso], head: [S.head],
      armL: [S.arms.left.shoulder, S.arms.left.elbow, S.arms.left.wristRoll, S.arms.left.wrist],
      armR: [S.arms.right.shoulder, S.arms.right.elbow, S.arms.right.wristRoll, S.arms.right.wrist],
      legL: [S.legs.left.hip, S.legs.left.knee, S.legs.left.ankle],
      legR: [S.legs.right.hip, S.legs.right.knee, S.legs.right.ankle],
    };
    for (const k in J) for (const j of J[k]) if (!j) throw new Error('layers: missing joint in ' + k);
    for (const k in J) for (const j of J[k]) this.saved.push({ j, q: j.quaternion.clone() });
  }

  // frame start: put the joints back to what locomotion + clips left last frame
  begin() {
    const S = this.p.suit;
    if (!S) return;
    if (S !== this.S) this._bind(S);
    if (!this.dirty) return;
    for (const s of this.saved) s.j.quaternion.copy(s.q);
    this.dirty = false;
  }

  // ------------------------------------------------------------- state --
  update(dt) {
    const p = this.p;
    if (!p.suit || p.dead) { for (const k in this.L) this.L[k].w = 0; this.rootOff.set(0, 0, 0); this.info.top = 'locomotion'; p.animFx = null; return; }
    this.t += dt;
    const fx = this._fx || (this._fx = { boot: 0, back: 0, palm: 0 });
    fx.boot = fx.back = fx.palm = 0;
    this._collision(dt, fx);
    this._freefall(dt, fx);
    this._beam(dt, fx);
    this._clip(dt);
    this._roll(dt, fx);
    this._fire(dt);
    // coexistence: a free fall leaves the unibeam half of the arms and chest
    const bw = this.L.beam.w, ff = this.L.freefall;
    ff.mask.armL *= 1 - 0.5 * bw; ff.mask.armR *= 1 - 0.5 * bw; ff.mask.torso *= 1 - 0.3 * bw;
    p.animFx = fx.boot + fx.back + fx.palm > 0.01 ? fx : null;
    this._resolve();
  }

  _resolve() {
    const info = this.info;
    info.top = 'locomotion';
    let topPri = 0;
    for (const L of this.sorted) { info.w[L.id] = +L.w.toFixed(3); if (L.w > 0.05 && L.pri > topPri) { topPri = L.pri; info.top = L.id; } }
    for (const part of PARTS) {
      const R = this.res[part];
      let remain = 1, W = 0;
      R.abs.fill(0); R.add.fill(0); R.addOn = false;
      for (const L of this.sorted) {
        if (L.w < 0.002) continue;
        const g = L.w * L.mask[part];
        if (g < 0.002) continue;
        if (L.reserve) { remain -= Math.min(remain, g); continue; }
        const tg = L.tg[part];
        if (L.add[part]) {
          const ew = g * remain;
          for (let i = 0; i < tg.length; i++) R.add[i] += ew * tg[i];
          R.addOn = true;
        } else {
          const ew = Math.min(remain, g);
          for (let i = 0; i < tg.length; i++) R.abs[i] += ew * tg[i];
          W += ew; remain -= ew;
        }
      }
      if (W > 1e-4) for (let i = 0; i < R.abs.length; i++) R.abs[i] /= W;
      R.W = W;
    }
    const ro = this.res.root;
    this.rootOff.set(ro.add[0], ro.add[1], ro.add[2]);
  }

  // blend the resolved layers onto the joints (after locomotion + clips, before articulate())
  finish(dt) {
    const S = this.S;
    if (!S) return;
    let any = false;
    for (const part of PARTS) if (part !== 'root' && (this.res[part].W > 1e-3 || this.res[part].addOn)) { any = true; break; }
    if (!any) return;
    for (const s of this.saved) s.q.copy(s.j.quaternion);
    this.dirty = true;
    const abs = (j, x, y, z, W) => { _q.setFromEuler(_e.set(x, y, z)); j.quaternion.slerp(_q, W); };
    const add = (j, x, y, z) => { _q.setFromEuler(_e.set(x, y, z)); j.quaternion.multiply(_q); };
    for (const part of ['torso', 'head']) {
      const R = this.res[part], j = this.joints[part][0];
      if (R.W > 1e-3) abs(j, R.abs[0], R.abs[1], R.abs[2], R.W);
      if (R.addOn) add(j, R.add[0], R.add[1], R.add[2]);
    }
    { const R = this.res.pelvis; if (R.addOn) add(this.joints.pelvis[0], R.add[0], R.add[1], R.add[2]); }
    for (const part of ['armL', 'armR']) {
      const R = this.res[part], [sh, el, wr, wb] = this.joints[part];
      if (R.W > 1e-3) {
        abs(sh, R.abs[0], R.abs[1], R.abs[2], R.W); abs(el, R.abs[3], 0, 0, R.W);
        abs(wr, 0, R.abs[4], 0, R.W); abs(wb, 0, 0, R.abs[5], R.W);
      }
      if (R.addOn) { add(sh, R.add[0], R.add[1], R.add[2]); add(el, R.add[3], 0, 0); }
    }
    for (const part of ['legL', 'legR']) {
      const R = this.res[part], [hip, knee, ank] = this.joints[part];
      if (R.W > 1e-3) { abs(hip, R.abs[0], R.abs[1], R.abs[2], R.W); abs(knee, R.abs[3], 0, 0, R.W); abs(ank, R.abs[4], 0, 0, R.W); }
      if (R.addOn) { add(hip, R.add[0], R.add[1], R.add[2]); add(knee, R.add[3], 0, 0); add(ank, R.add[4], 0, 0); }
    }
    // hand shapes follow the dominant layer of each arm
    for (const [part, A] of [['armL', S.arms ? this.p.suit.arms.left : null], ['armR', this.p.suit.arms.right]]) {
      const R = this.res[part];
      if (R.W < 0.35) continue;
      let hand = null;
      for (const L of this.sorted) if (L.w * L.mask[part] > 0.3 && L.hand) { hand = L.hand; break; }
      if (hand) handPose(A, hand, damp(16, dt));
    }
  }

  // ----------------------------------------------------------- layers --
  // masks: legs only when airborne (on the ground the gait IK owns the feet)
  _airMasks(L, legs = 1) {
    const p = this.p;
    const lg = p.grounded ? 0 : p.jumping ? legs * 0.7 : legs;
    L.mask.legL = L.mask.legR = lg;
  }

  // ---- 1. collision (flight), from player.collisionState ----
  _collision(dt, fx) {
    const L = this.L.collision, p = this.p, CS = p.collisionState;
    if (!CS.active || p.grounded) { L.w += (0 - L.w) * damp(10, dt); if (L.w < 0.003) L.w = 0; return; }
    const u = clamp(CS.t / CS.dur, 0, 1);
    const kind = CS.kind || 'light';
    const amp = (COLL_AMP[kind] ?? 0.6) * clamp(CS.speed / 55, 0.55, 1.25);
    const sgn = CS.direction === 'lateral' ? (CS.side === 'left' ? -1 : 1) : 0;   // side that took the hit
    const e1 = sm(u / 0.12);                                    // impact snap
    const e2 = sm((u - 0.08) / 0.3) * (1 - sm((u - 0.5) / 0.35));   // loss of stability / tumble
    const e3 = sm((u - 0.42) / 0.4);                            // recovery (thrusters, arms out to steady)
    const hold = e1 * (1 - e3);
    const t = this.t, fl = Math.sin(u * 26) * e2 * 0.3 * amp;
    L.clear();
    // body: frontal = stopped dead, nose lifts, then the body tips toward the ground;
    // lateral = rolled / yawed by the hit, shoved away from the obstacle
    const front = sgn === 0 ? 1 : 0.35;
    const rx = (0.5 * hold - 0.95 * e2 * (1 - 0.8 * e3)) * amp * front - 0.55 * e2 * amp * (1 - front);
    const ry = -sgn * (0.7 * hold + 0.4 * e2) * amp;
    const rz = sgn * 0.55 * (e1 * (1 - e3) + 0.5 * e2) * amp + Math.sin(u * 17) * 0.1 * e2 * amp;
    L.set3('root', rx, ry, rz);
    L.set3('pelvis', 0.3 * hold * amp * front, -sgn * 0.3 * hold * amp, sgn * 0.12 * hold * amp);
    // chest whips back (frontal) or twists into the hit (lateral); the head lags behind it
    L.set3('torso', (0.75 * front + 0.2) * amp * e1 * (1 - 0.6 * e2) - 0.28 * e2 * amp + fl * 0.15, sgn * 0.5 * amp * hold, sgn * 0.3 * amp * e1);
    L.set3('head', 0.85 * amp * e1 * (1 - e2) - 0.2 * e2 + fl * 0.25, -sgn * 0.45 * amp * e1, -sgn * 0.3 * amp * e1 + fl * 0.15);
    // arms: thrown back and up by the impact, flailing, then out to steady the recovery
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, hit = sgn === sd ? 1 : 0, far = sgn !== 0 && sgn !== sd ? 1 : 0;
      const sx = lerp(-1.15 * amp * e1 + fl * 1.2, 0.35, e3) - hit * 0.4 * hold;
      const sz = sd * (lerp((0.55 + 0.6 * amp) * hold + 0.2, 0.62, e3) + far * 0.45 * hold - hit * 0.2 * hold + Math.sin(u * 21 + i * 2) * 0.12 * e2);
      L.setArm(i, sx, 0, sz, lerp(0.7 + 0.5 * e1 + fl * 0.8, 0.3, e3), sd * 0.4 * e1, sd * 0.5);
    }
    // legs: swing forward with the stop, knees folding, then trail as the thrusters take over
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, lead = i ? 0.75 : 1;
      L.setLeg(i, lerp(0.95 * amp * e1 * lead + 0.3 * e2 - fl * 0.7, 0.1, e3), 0, sd * (0.18 + 0.2 * sgn * (-1) * 0.0) + sgn * 0.25 * hold * amp, lerp(-0.85 * amp * e1 - 0.3 * e2, -0.3, e3), lerp(0.3 * e1, -0.35, e3));
    }
    for (const part of PARTS) L.mask[part] = 1;
    L.mask.legL = L.mask.legR = 1;
    L.hand = 'open';
    // thrusters: cut by the hit, relight into the recovery
    const relight = sm((u - 0.38) / 0.25) * (1 - 0.35 * sm((u - 0.8) / 0.2));
    fx.boot = Math.max(fx.boot, relight); fx.back = Math.max(fx.back, relight); fx.palm = Math.max(fx.palm, relight * 0.8);
    const wMax = clamp(0.5 + 0.5 * amp, 0.55, 1);
    const wT = wMax * (1 - sm((u - 0.5) / 0.5));
    L.w += (wT - L.w) * damp(wT > L.w ? 40 : 7, dt);
  }

  // ---- 2. free fall (no thrusters), from player.fallState ----
  _freefall(dt, fx) {
    const L = this.L.freefall, p = this.p, F = p.fallState;
    const u = F.u;
    if (u < 0.01 && L.w < 0.003) { L.w = 0; return; }
    const t = this.t + F.seed, sp = clamp(-F.vy / 40, 0.25, 1.4);
    const rec = clamp(F.recover / 0.7, 0, 1);               // thrusters just lit: posture coming back
    L.clear();
    // mostly head-first: the suit tips past horizontal toward the ground and slowly wanders
    const tilt = 3.0 + 0.2 * Math.sin(t * 0.8) + 0.08 * Math.sin(t * 2.1);
    L.set3('root', -u * tilt, u * (0.75 * Math.sin(t * 0.55 + 1.3) + 0.3 * Math.sin(t * 1.3)), u * (0.35 * Math.sin(t * 0.9) + 0.15 * Math.sin(t * 2.3 + 0.5)));
    L.set3('pelvis', 0.1 * Math.sin(t * 1.7), 0.18 * Math.sin(t * 1.1 + 1), 0.12 * Math.sin(t * 1.4));
    L.pelvisAdd = true;
    const fa = 0.04 + 0.09 * sp;                            // wind flutter amplitude
    L.set3('torso', -0.15 + 0.12 * Math.sin(t * 1.2) + flutter(t, 3.1, fa * 0.5), flutter(t, 1.3, 0.05) + 0.12 * Math.sin(t * 0.7), flutter(t, 2.3, fa * 0.5, 1));
    L.set3('head', -0.3 + 0.15 * Math.sin(t * 1.9) + flutter(t, 4.1, fa * 0.6, 2), 0.2 * Math.sin(t * 0.8), flutter(t, 3.3, fa * 0.5, 3));
    // arms are asymmetric and swap over time: one streamlined ahead, one wide and flapping
    const sw = 0.5 + 0.5 * Math.sin(t * 0.9);
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, k = i ? sw : 1 - sw;              // k = 1: this arm is the streamlined one
      const sx = lerp(0.4, 2.45, k) + flutter(t, 5.2 + i, fa * 1.2, i * 2);
      const sz = sd * (lerp(1.25, 0.12, k) + flutter(t, 4.4 + i, fa * 1.5, 1 + i));
      const ex = lerp(0.85, 0.15, k) + flutter(t, 6.1, fa, i);
      L.setArm(i, lerp(sx, 0.55, rec), 0, lerp(sz, sd * 0.95, rec), lerp(ex, 0.3, rec), sd * 0.3 * k, sd * 0.4);
    }
    // legs raised and flexed, one folded high and the other trailing, swapping slowly
    const sl = 0.5 + 0.5 * Math.sin(t * 0.9 + 1.6);
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, k = i ? sl : 1 - sl;
      L.setLeg(i, lerp(lerp(0.15, 1.05, k) + flutter(t, 4.7 + i, fa * 1.2, i), 0.22, rec), 0, sd * lerp(0.1, 0.32, k) + flutter(t, 3.9, fa * 0.5, i),
        lerp(lerp(-0.45, -1.35, k) + flutter(t, 5.3, fa, 2 + i), -0.35, rec), lerp(lerp(-0.2, 0.25, k), 0.15, rec));
    }
    for (const part of PARTS) L.mask[part] = 1;
    L.hand = 'open';
    // thrusters light as the suit recovers
    if (rec > 0) { fx.boot = Math.max(fx.boot, rec); fx.back = Math.max(fx.back, rec); fx.palm = Math.max(fx.palm, rec * 0.8); }
    const wT = sm(u);
    L.w += (wT - L.w) * damp(wT > L.w ? 14 : p.grounded ? 22 : 9, dt);
    if (L.w < 0.003 && u < 0.01) L.w = 0;
  }

  // ---- 3. unibeam (RMB), from the weapon's beam state machine ----
  _beam(dt, fx) {
    const L = this.L.beam, p = this.p, B = p.beamRef;
    const st = B ? B.state : 'idle';
    const C = p.beamCharge || 0.5;
    if (st === 'idle' && this.beamPrev === 'idle' && L.w < 0.003) { L.w = 0; this.info.beamBrace = p.beamBrace = 0; return; }
    const prev = this.beamPrev; this.beamPrev = st;
    if (st === 'fire' && prev !== 'fire') this.beamKick = 1;
    if (st !== 'idle' && prev === 'idle') this.beamRet = 0;
    this.beamKick *= Math.exp(-6.5 * dt);
    const K = BEAM_KEYS, pp = this.pp, mx = this.beamMix;
    if (st === 'charge') {
      const tau = clamp(B.t / C, 0, 1);
      if (tau < 0.4) mixPP(K.prep, K.gather, sm(tau / 0.4), mx); else mixPP(K.gather, K.arch, sm((tau - 0.4) / 0.6), mx);
      Object.assign(pp, mx);
    } else if (st === 'fire') {
      const f = B.fireT;
      if (f < 0.16) mixPP(K.arch, K.peak, sm(f / 0.16), mx); else mixPP(K.peak, K.sustain, sm((f - 0.16) / 0.45), mx);
      Object.assign(pp, mx);
    } else if (st === 'fade') {
      mixPP(K.sustain, K.end, sm(B.t / 0.22), mx);
      Object.assign(pp, mx);
    } else {
      // gradual return: the end pose is held while the layer's weight leaves
      this.beamRet = Math.min(1, this.beamRet + dt / 0.95);
    }
    const active = st !== 'idle';
    const wT = active ? 1 : 1 - sm(this.beamRet);
    L.w += (wT - L.w) * damp(active ? (L.w < 0.5 ? 16 : 24) : 40, dt);
    if (!active && wT <= 0.002) L.w = 0;
    p.beamBrace = this.info.beamBrace = pp.brace * L.w;

    // movement adaptation: the pose rides on top of the flight/walk posture; a fast
    // run through the air trails the legs and leans less, climbing/lateral banks keep working
    const mv = clamp((p.speedNorm || 0) * 1.6, 0, 1) * (p.grounded ? 0 : 1);
    const t = this.t, tr = pp.trem * (st === 'fire' ? 1 : 0.6) * L.w, k = this.beamKick;
    const n1 = Math.sin(t * 47) + 0.6 * Math.sin(t * 31 + 1), n2 = Math.sin(t * 39 + 2) + 0.5 * Math.sin(t * 23);
    const breathe = st === 'fire' ? Math.sin(t * 3.1) * 0.02 : 0;
    L.clear();
    const lean = pp.lean + k * 0.14 + breathe + n1 * 0.011 * tr;
    L.set3('root', (pp.root + k * 0.1) * (1 - 0.45 * mv) * (p.grounded ? 0.25 : 1), 0, n2 * 0.01 * tr);
    L.set3('pelvis', -0.2 * lean, 0, n2 * 0.006 * tr);
    L.set3('torso', lean, n2 * 0.015 * tr, n1 * 0.01 * tr);
    L.set3('head', pp.head - 0.2 * k + n2 * 0.012 * tr, 0, n1 * 0.01 * tr);
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1;
      L.setArm(i, pp.sx - k * 0.1 + n1 * 0.035 * tr * (i ? 1 : -0.8), 0, sd * (pp.open + k * 0.18 + n2 * 0.03 * tr), pp.el + n2 * 0.05 * tr * (i ? -1 : 1), 0, 0);
    }
    // legs: braced, thighs forward, knees flexed, staggered, absorbing the recoil
    const b = pp.brace, trail = 1 - 0.7 * mv;
    L.setLeg(0, (0.46 * trail - 0.1 * (1 - trail)) * b + n1 * 0.015 * tr, 0, -0.2 * b, -0.55 * b - n2 * 0.02 * tr, 0.25 * b);
    L.setLeg(1, (0.24 * trail - 0.14 * (1 - trail)) * b + n2 * 0.015 * tr, 0, 0.2 * b, -0.75 * b + n1 * 0.02 * tr, 0.15 * b);
    L.mask.root = 1; L.mask.pelvis = 1; L.mask.torso = 1; L.mask.head = 1; L.mask.armL = 1; L.mask.armR = 1;
    this._airMasks(L);
    L.hand = 'fist';
    if (!p.grounded) {
      const th = (st === 'idle' ? L.w : 1) * (st === 'fire' ? 0.7 : 0.45);
      fx.back = Math.max(fx.back, th); fx.boot = Math.max(fx.boot, th * 0.8);
    }
  }

  // ---- 4. melee / power clips (armor/combat.js): reserve only ----
  _clip(dt) {
    const L = this.L.clip, c = this.p.combat;
    const w = c && c.owner !== 'unibeam' ? c.wUp : 0;
    L.w = 1;
    L.mask.torso = L.mask.head = L.mask.armL = L.mask.armR = clamp(w, 0, 1);
    L.mask.legL = L.mask.legR = L.mask.pelvis = clamp(c?.wLow ?? 0, 0, 1);
    L.mask.root = 0;
  }

  // ---- 5. barrel roll: lead / lag through the body instead of one rigid turn ----
  _roll(dt, fx) {
    const L = this.L.roll, p = this.p, R = p.rollState;
    if (!R.active) { L.w += (0 - L.w) * damp(14, dt); if (L.w < 0.003) L.w = 0; if (L.w === 0) return; }
    const u = R.active ? R.u : 1, d = R.dir || 1, wt = R.weight || 1;
    const amp = clamp(1.28 - 0.42 * (wt - 0.7), 0.55, 1.25);   // light suits whip, heavy ones lumber
    const env = Math.sin(Math.PI * clamp((u - 0.04) / 0.9, 0, 1));
    const du = 0.07, dd = 0.1;
    const lead = (rollA(u + du) - rollA(u)), lag = (rollA(u) - rollA(u - du)), hl = (rollA(u) - rollA(u - dd));
    L.clear();
    // chest leads the turn, hips follow, the head stays a beat behind (eyes on the horizon)
    // (the body turns about its long axis = local Y, so lead / lag are twists about the spine)
    L.set3('torso', -0.08 * env * amp, d * lead * 0.5 * amp, 0.1 * d * env * amp);
    L.set3('pelvis', 0, -d * lag * 0.42 * amp, 0);
    L.set3('head', 0.1 * env, -d * hl * 0.6 * amp, 0);
    // arms: the side being rolled into reaches out, the other tucks across the chest
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, into = sd === d ? 1 : 0;
      const a = L.tg[i ? 'armR' : 'armL'];
      a[0] = (into ? 0.25 : -0.3) * env * amp; a[2] = sd * (into ? 0.55 : -0.28) * env * amp; a[3] = (into ? 0.15 : 0.55) * env * amp;
    }
    // legs: knees tuck mid-roll, the trailing leg crosses behind
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, into = sd === d ? 1 : 0;
      const a = L.tg[i ? 'legR' : 'legL'];
      a[0] = (into ? -0.18 : 0.12) * env * amp; a[2] = sd * (into ? 0.1 : -0.2) * env * amp - d * lag * 0.1; a[3] = -(into ? 0.25 : 0.5) * env * amp; a[4] = 0.15 * env;
    }
    for (const part of PARTS) { L.mask[part] = 1; L.add[part] = true; }
    L.mask.root = 0;
    // subtle thruster effect: palms vector the turn, boots / back keep the line
    fx.palm = Math.max(fx.palm, 0.55 * env); fx.boot = Math.max(fx.boot, (0.25 + 0.35 * env) * L.w); fx.back = Math.max(fx.back, 0.55 * env);
    const wT = R.active ? 1 : 0;
    L.w += (wT - L.w) * damp(wT ? 22 : 14, dt);
  }

  // ---- 6. LMB repulsor: recoil of the firing hand, the other arm tucks ----
  _fire(dt) {
    const L = this.L.fire, p = this.p, K = p.fireKick;
    K.left *= Math.exp(-9 * dt); K.right *= Math.exp(-9 * dt);
    const fly = !p.grounded && !p.jumping;
    const any = Math.max(K.left, K.right);
    const up = { left: clamp(p.fireTimer.left / 0.55, 0, 1), right: clamp(p.fireTimer.right / 0.55, 0, 1) };
    const wT = fly && (any > 0.02 || up.left + up.right > 0.02) ? 1 : 0;
    L.w += (wT - L.w) * damp(wT ? 20 : 8, dt);
    if (L.w < 0.003) { L.w = 0; return; }
    L.clear();
    const kl = K.left, kr = K.right, ks = kl + kr;
    // torso turns toward the side that fires, chest rocks back with the shot
    L.set3('torso', 0.07 * ks, (kr - kl) * 0.11, (kl - kr) * 0.04);
    L.set3('head', -0.04 * ks, (kl - kr) * 0.05, 0);
    L.set3('pelvis', 0, (kr - kl) * 0.04, 0);
    for (let i = 0; i < 2; i++) {
      const sd = i ? 1 : -1, k = i ? kr : kl, o = i ? kl : kr, upS = i ? up.right : up.left, upO = i ? up.left : up.right;
      const a = L.tg[i ? 'armR' : 'armL'];
      // firing hand: the shoulder kicks back and the elbow gives; resting hand: drops and opens a little
      a[0] = -0.26 * k - 0.16 * (1 - upS) * upO; a[2] = sd * (0.06 * k + 0.1 * (1 - upS) * upO); a[3] = 0.3 * k + 0.12 * o * 0;
    }
    for (let i = 0; i < 2; i++) { const a = L.tg[i ? 'legR' : 'legL']; a[0] = 0.05 * ks; a[3] = -0.06 * ks; }
    for (const part of PARTS) { L.mask[part] = 1; L.add[part] = true; }
    L.mask.root = 1;
    L.set3('root', 0.025 * ks, 0, 0);
  }
}

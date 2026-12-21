import * as THREE from 'three';
import { audio } from '../audio.js';
import { handPose } from './rig.js';

// ---------------------------------------------------------------------------
// Melee combat animation for the player suit: strikes, kicks, guards, slips
// and hit reactions, layered over the locomotion pose (armor/gait.js).
//
// How it works
//  - Every action is a CLIP: keyframes of one whole-body POSE (52 channels:
//    pelvis offset/rotation, torso, head, per-arm wrist target / elbow pole /
//    palm direction / fist, per-leg kick target / knee pole / ankle / support
//    foot pivot). Keys follow anticipation → strike → contact → recoil →
//    recovery. Clips are authored once for the RIGHT side and mirrored.
//  - Body parts are coordinated, not keyed one by one: arms and legs are
//    solved with two-bone IK from wrist/ankle targets in body space, so a
//    straight punch travels in a straight line and a hook in an arc while
//    the elbow extends naturally; the head auto-stabilises toward the
//    target against the pelvis/torso rotation; the kinetic chain leads
//    (pelvis samples the clip ~35 ms ahead of the torso, the torso ahead of
//    the arm, the head lags).
//  - Feet: during an action the planted feet are locked in WORLD space and
//    the legs re-solved for the new pelvis, so weight shifts, hip turns and
//    crouches never slide a foot. Support-foot pivots (cross, roundhouse)
//    rotate the foot about the ball, with the heel lifting.
//  - Contact: the hit is resolved on the contact key, from the real fist /
//    foot position, with sparks + metal impact sound in the same frame and a
//    short hit-stop (the clip freezes ~70 ms) when something was struck.
//  - Secondary motion: damped springs for the armour's ring, strike recoil
//    and directional reactions to incoming hits.
//  - Blending: upper body (torso/head/arms) and lower body (pelvis/legs)
//    have separate weights over the locomotion pose; transitions start from
//    a snapshot of the pose on screen, so cancels and combos never pop.
//
// Rig conventions (measured; suit faces -z, +x = suit's right):
//  pelvis/torso +Y = turn left (right shoulder forward), +Z = left side
//  drops, +X = tilt back; shoulder +X = arm forward; elbow +X = flex;
//  hip +X = thigh forward; knee -X = flex; ankle +X = toes up.
// Pose units are suit units (root-local, scale 1 ≈ 1.9 m tall); arm/leg x
// values are SIDE-RELATIVE (+ = outward for that limb).
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;
const LUNGE_GAIN = 15.5;   // impulse (m/s) per metre of step: the rooted-action drag (damp 14) integrates it to ~1 m
const clamp = THREE.MathUtils.clamp;
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const smooth = (u) => u * u * (3 - 2 * u);

// ------------------------------------------------------------ channels --
const C = {};
let NCH = 0;
for (const k of ['px', 'py', 'pz', 'prx', 'pry', 'prz', 'trx', 'try', 'trz', 'hrx', 'hry', 'hrz']) C[k] = NCH++;
for (const s of ['L', 'R']) for (const k of ['wx', 'wy', 'wz', 'ox', 'oy', 'oz', 'nx', 'ny', 'nz', 'fist', 'sp']) C[`${s}.${k}`] = NCH++;
for (const s of ['LL', 'RL']) for (const k of ['kw', 'ax', 'ay', 'az', 'kx', 'ky', 'kz', 'ank', 'yaw', 'pitch']) C[`${s}.${k}`] = NCH++;
C.hop = NCH++;   // support feet leave the ground by this much (suit units): the roundhouse hop
const ARM = { L: C['L.wx'], R: C['R.wx'] };
const LEG = { LL: C['LL.kw'], RL: C['RL.kw'] };
const NEG = ['px', 'pry', 'prz', 'try', 'trz', 'hry', 'hrz'].map((k) => C[k]);
// kinetic-chain time offsets (s): hips lead, torso next, the limb last, head lags
const LEAD = new Float64Array(NCH);
for (let i = 0; i < NCH; i++) LEAD[i] = i < 6 ? 0.035 : i < 9 ? 0.018 : i < 12 ? -0.02 : i >= LEG.LL ? 0.012 : 0;

const mirrorPose = (p) => {
  const o = Float64Array.from(p);
  for (const i of NEG) o[i] = -p[i];
  for (let k = 0; k < 11; k++) { o[ARM.L + k] = p[ARM.R + k]; o[ARM.R + k] = p[ARM.L + k]; }
  for (let k = 0; k < 10; k++) { o[LEG.LL + k] = p[LEG.RL + k]; o[LEG.RL + k] = p[LEG.LL + k]; }
  return o;
};
const mirrorKey = (name) => name.startsWith('L.') ? 'R.' + name.slice(2) : name.startsWith('R.') ? 'L.' + name.slice(2)
  : name.startsWith('LL.') ? 'RL.' + name.slice(3) : name.startsWith('RL.') ? 'LL.' + name.slice(3) : name;

function pose(base, o) {
  const p = base ? Float64Array.from(base) : new Float64Array(NCH);
  for (const k in o) {
    if (k.length === 1 || !(k in C)) {
      // shorthand vectors: 'R.w': [x,y,z], 'R.o' pole, 'R.n' palm, 'RL.a' ankle, 'RL.k' knee pole
      const i = C[k + 'x'];
      if (i === undefined) throw new Error('combat: bad channel ' + k);
      p[i] = o[k][0]; p[i + 1] = o[k][1]; p[i + 2] = o[k][2];
    } else p[C[k]] = o[k];
  }
  return p;
}

// ---------------------------------------------------------------- poses --
const LEG_REST = { kw: 0, ax: 0.115, ay: 0.09, az: 0, kx: 0, ky: 0, kz: -1, ank: 0, yaw: 0, pitch: 0 };
const legs = () => { const o = {}; for (const s of ['LL', 'RL']) for (const k in LEG_REST) o[`${s}.${k}`] = LEG_REST[k]; return o; };

// Fighting stance (orthodox: left side leads). Knees soft, hips bladed a
// little to the right, fists at chin height, elbows down over the ribs.
const STANCE = pose(null, {
  ...legs(),
  px: 0, py: -0.015, pz: 0, prx: -0.03, pry: -0.22, prz: 0,
  trx: -0.06, try: -0.06, trz: 0, hrx: -0.04, hry: 0, hrz: 0,
  'L.w': [0.06, 1.43, -0.38], 'L.o': [0.45, -1, 0.1], 'L.n': [-1, 0.1, 0.25], 'L.fist': 1, 'L.sp': 1,
  'R.w': [0.1, 1.43, -0.3], 'R.o': [0.55, -1, 0.15], 'R.n': [-1, 0, 0.3], 'R.fist': 1, 'R.sp': 1,
});
// High guard: forearms up in front of the face, elbows in over the ribs,
// chin tucked, knees a little deeper.
const HIGH = pose(STANCE, {
  py: -0.025, pry: -0.12, trx: -0.12, try: -0.03, hrx: -0.1,
  'L.w': [0.065, 1.56, -0.22], 'L.o': [0.15, -1, -0.45], 'L.n': [-0.55, 0, 0.85],
  'R.w': [0.075, 1.55, -0.18], 'R.o': [0.15, -1, -0.45], 'R.n': [-0.55, 0, 0.85],
});
// Forearm block: forearms stacked across the chest and face, elbows out.
const CROSS = pose(STANCE, {
  py: -0.03, pry: -0.1, trx: -0.14, try: 0, hrx: -0.12,
  'L.w': [-0.13, 1.5, -0.4], 'L.o': [1, -0.35, 0.1], 'L.n': [0, 0.2, 1],
  'R.w': [-0.12, 1.4, -0.33], 'R.o': [1, -0.45, 0.1], 'R.n': [0, 0.2, 1],
});
// Overhead block: forearms roofed over the crown, elbows out, legs braced.
const OVER = pose(STANCE, {
  py: -0.04, pry: -0.08, prx: 0, trx: -0.05, try: 0, hrx: -0.16,
  'L.w': [-0.02, 1.9, -0.14], 'L.o': [1, 0.2, 0.15], 'L.n': [0, 0.35, -1],
  'R.w': [-0.01, 1.85, -0.07], 'R.o': [1, 0.15, 0.2], 'R.n': [0, 0.35, -1],
});
const POSES = { stance: STANCE, high: HIGH, cross: CROSS, over: OVER };

// ---------------------------------------------------------------- clips --
// key: { t, d: deltas over the clip's reference pose, a: absolutes,
//        ease: 'in'|'out'|'io'|'lin' (linear-eased segment INTO this key;
//        otherwise monotone cubic through the keys), hit, fx }
// 'from' = the pose on screen when the action starts; 'base' = whatever the
// suit returns to (current guard / stance), re-evaluated every frame.
const GUARD_L = { 'L.w': [0.08, 1.47, -0.3], 'L.n': [-0.6, 0, 0.8] };
const CLIPS = {
  // ---- straight punch (jab with the lead hand when mirrored) ----
  straight: {
    lower: true, leadRot: 0.6, leadFeet: 0.2,
    keys: [
      { t: 0, from: true },
      { t: 0.09, d: { pry: -0.08, try: -0.04, px: 0.02, py: -0.006 }, a: { 'R.w': [0.11, 1.41, -0.17] } },
      { t: 0.2, ease: 'in', hit: { limb: 'R', power: 0.8, reach: 0.6 },
        d: { pry: 0.36, try: 0.22, px: -0.03, pz: -0.04, prx: -0.03, trx: -0.05, py: -0.007, prz: 0.03 },
        a: { 'R.w': [0.0, 1.48, -0.84], 'R.o': [0.7, -1, 0.3], 'R.n': [0, -1, 0], 'R.sp': 0, ...GUARD_L, 'RL.pitch': -0.22, 'RL.yaw': -0.16 } },
      { t: 0.27, ease: 'out', d: { pry: 0.3, try: 0.2, px: -0.025, pz: -0.03, prx: -0.02, trx: -0.04, prz: 0.02 },
        a: { 'R.w': [0.02, 1.47, -0.7], 'R.o': [0.6, -1, 0.3], 'R.n': [0, -1, 0], 'R.sp': 0, ...GUARD_L, 'RL.pitch': -0.16, 'RL.yaw': -0.12 } },
      { t: 0.52, base: true },
    ],
  },
  // ---- cross: rear hand, full hip turn, rear heel pivots ----
  cross: {
    lower: true, leadRot: 0.75, leadFeet: 0.5,
    keys: [
      { t: 0, from: true },
      { t: 0.12, d: { pry: -0.12, try: -0.06, px: 0.04, py: -0.011, trx: 0.02 }, a: { 'R.w': [0.13, 1.4, -0.14] } },
      { t: 0.21, ease: 'in', d: { pry: 0.25, try: 0.12, px: -0.02, py: -0.017 }, a: { 'R.w': [0.08, 1.46, -0.45], 'R.o': [0.9, -0.7, 0.3], 'R.n': [-0.3, -1, 0], 'R.sp': 0, ...GUARD_L, 'RL.pitch': -0.3, 'RL.yaw': -0.25 } },
      { t: 0.27, ease: 'lin', hit: { limb: 'R', power: 1.15, reach: 0.6 },
        d: { pry: 0.46, try: 0.26, px: -0.065, pz: -0.06, py: -0.019, prz: 0.05, trx: -0.1, hrx: -0.04 },
        a: { 'R.w': [-0.07, 1.5, -0.82], 'R.o': [0.9, -0.6, 0.3], 'R.n': [0, -1, 0], 'R.sp': 0, 'L.w': [0.05, 1.5, -0.25], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.5, 'RL.yaw': -0.45 } },
      { t: 0.34, ease: 'out', d: { pry: 0.4, try: 0.23, px: -0.055, pz: -0.05, py: -0.017, prz: 0.04, trx: -0.08 },
        a: { 'R.w': [-0.04, 1.48, -0.7], 'R.o': [0.8, -0.7, 0.3], 'R.n': [0, -1, 0], 'R.sp': 0, 'L.w': [0.05, 1.5, -0.25], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.45, 'RL.yaw': -0.4 } },
      { t: 0.64, base: true },
    ],
  },
  // ---- hook: the elbow stays bent ~90° the whole way — the fist is carried
  //      by the shoulder and the hip turn, not thrown by the forearm. Wind-up
  //      drops the elbow and loads the hip; the elbow rises to shoulder
  //      height as the fist sweeps a flat arc across the centre line ----
  hook: {
    lower: true, leadRot: 0.55, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.12, d: { pry: -0.24, try: -0.14, px: 0.04, py: -0.016, prz: -0.03, trz: -0.03 },
        a: { 'R.w': [0.17, 1.4, -0.24], 'R.o': [1, -0.7, 0.25], 'R.n': [-0.8, -0.2, 0.5] } },
      { t: 0.2, ease: 'in', d: { pry: 0.12, try: 0.06, px: 0, py: -0.02 },
        a: { 'R.w': [0.2, 1.5, -0.36], 'R.o': [1, 0.15, 0.35], 'R.n': [-0.7, -0.7, 0], 'L.w': [0.06, 1.5, -0.3], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.2, 'RL.yaw': -0.2 } },
      { t: 0.26, ease: 'lin', hit: { limb: 'R', power: 1.05, reach: 0.55 },
        d: { pry: 0.5, try: 0.3, px: -0.045, py: -0.024, prz: 0.05, trx: -0.06, trz: 0.03 },
        a: { 'R.w': [0.02, 1.53, -0.4], 'R.o': [1, 0.45, 0.05], 'R.n': [-0.6, -0.8, 0], 'L.w': [0.06, 1.5, -0.3], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.38, 'RL.yaw': -0.42 } },
      { t: 0.34, ease: 'out', d: { pry: 0.58, try: 0.34, px: -0.05, py: -0.024, prz: 0.05, trx: -0.06, trz: 0.03 },
        a: { 'R.w': [-0.05, 1.51, -0.34], 'R.o': [1, 0.35, 0.1], 'R.n': [-0.6, -0.8, 0], 'L.w': [0.06, 1.5, -0.3], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.38, 'RL.yaw': -0.42 } },
      { t: 0.62, base: true },
    ],
  },
  // ---- combo finisher: thruster-assisted rising haymaker. Deep load on
  //      the rear leg, the body lunges forward off the back foot, the hips
  //      whip through and the fist drives up and out; a palm/elbow thruster
  //      burst sells the extra force (fx: 'thrust' on the drive key) ----
  smash: {
    lower: true, leadRot: 1, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.18, ease: 'out', d: { pry: -0.34, try: -0.2, px: 0.05, py: -0.05, pz: 0.03, prz: -0.04, trx: 0.04, trz: -0.05, hrx: -0.04 },
        a: { 'R.w': [0.22, 1.12, 0.06], 'R.o': [0.7, -1, 0.5], 'R.n': [-0.3, 0, -1], 'R.sp': 0, 'L.w': [0.1, 1.48, -0.38], 'L.n': [-0.6, 0, 0.8], 'LL.pitch': -0.1 } },
      { t: 0.27, ease: 'in', fx: 'thrust', d: { pry: 0.3, try: 0.2, px: -0.02, py: -0.04, pz: -0.08, prx: -0.04, trx: -0.1, prz: 0.03 },
        a: { 'R.w': [0.14, 1.32, -0.5], 'R.o': [0.8, -1, 0.3], 'R.n': [-0.4, -0.2, -0.9], 'R.sp': 0, 'L.w': [0.12, 1.42, -0.2], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.35, 'RL.yaw': -0.3 } },
      { t: 0.32, ease: 'lin', hit: { limb: 'R', power: 2.2, reach: 0.65 },
        d: { pry: 0.62, try: 0.36, px: -0.07, py: -0.032, pz: -0.15, prx: -0.07, trx: -0.2, prz: 0.07, hrx: -0.06 },
        a: { 'R.w': [0.02, 1.62, -0.84], 'R.o': [0.9, -0.8, 0.2], 'R.n': [-0.2, -0.4, -1], 'R.sp': 0, 'L.w': [0.14, 1.38, -0.12], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.62, 'RL.yaw': -0.55 } },
      { t: 0.44, ease: 'out', d: { pry: 0.66, try: 0.36, px: -0.07, py: -0.035, pz: -0.15, prx: -0.06, trx: -0.17, prz: 0.07 },
        a: { 'R.w': [0.0, 1.66, -0.76], 'R.o': [0.9, -0.7, 0.2], 'R.n': [-0.2, -0.4, -1], 'R.sp': 0, 'L.w': [0.14, 1.38, -0.12], 'L.n': [-0.5, 0, 0.9], 'RL.pitch': -0.6, 'RL.yaw': -0.55 } },
      { t: 0.62, d: { pry: 0.3, try: 0.16, px: -0.03, py: -0.03, pz: -0.08, trx: -0.08 }, a: { 'RL.pitch': -0.2, 'RL.yaw': -0.2 }, fx: 'step' },
      { t: 0.9, base: true },
    ],
  },
  // ---- palm blast: the arm is cocked at the ribs with the palm turned
  //      forward, the hips drive it out and the repulsor fires point-blank
  //      (fx 'palm' → WeaponSystem); the whole body is shoved back by the
  //      recoil — chest rocks, arm kicks up, the feet slide back a step ----
  palm: {
    lower: true, leadRot: 0.8, leadFeet: 0.6,
    keys: [
      { t: 0, from: true },
      { t: 0.11, d: { pry: -0.14, try: -0.08, px: 0.03, py: -0.012, trx: -0.02 },
        a: { 'R.w': [0.16, 1.36, -0.2], 'R.o': [0.8, -1, 0.3], 'R.n': [0, -0.3, -1], 'R.fist': 2, 'R.sp': 0, ...GUARD_L } },
      { t: 0.2, ease: 'in', hit: { limb: 'R', power: 1.0, reach: 0.85 }, fx: 'palm', lunge: -0.1,
        d: { pry: 0.3, try: 0.18, px: -0.03, pz: -0.05, trx: -0.07, py: -0.014, prz: 0.03 },
        a: { 'R.w': [0.0, 1.5, -0.8], 'R.o': [0.8, -1, 0.3], 'R.n': [0, 0, -1], 'R.fist': 2, 'R.sp': 0, ...GUARD_L, 'RL.pitch': -0.3, 'RL.yaw': -0.22 } },
      { t: 0.3, ease: 'out', d: { pry: 0.22, try: 0.12, px: -0.02, pz: 0.04, trx: 0.1, py: -0.02, prz: 0.03, hrx: -0.05 },
        a: { 'R.w': [0.04, 1.56, -0.6], 'R.o': [0.8, -1, 0.3], 'R.n': [0, 0.25, -1], 'R.fist': 2, 'R.sp': 0, ...GUARD_L, 'RL.pitch': -0.2, 'RL.yaw': -0.15 } },
      { t: 0.58, base: true },
    ],
  },
  // ---- combo finisher: dual palm blast. Deep load with both palms at the
  //      hips, the boots light and throw the body forward, both arms
  //      snap out and the repulsors fire together ----
  finale: {
    lower: true, leadRot: 1, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.17, ease: 'out', d: { py: -0.05, pry: -0.2, try: -0.1, trx: -0.18, hrx: 0.1, px: 0.03, pz: 0.03 },
        a: { 'R.w': [0.2, 1.18, 0.0], 'L.w': [0.2, 1.18, 0.0], 'R.o': [0.8, -1, 0.4], 'L.o': [0.8, -1, 0.4], 'R.n': [0, -0.4, -1], 'L.n': [0, -0.4, -1], 'R.fist': 2, 'L.fist': 2, 'R.sp': 0, 'L.sp': 0 } },
      { t: 0.27, ease: 'in', fx: 'boots', lunge: 0.55, d: { py: -0.045, pry: 0.05, trx: -0.3, pz: -0.1, prx: -0.03 },
        a: { 'R.w': [0.14, 1.35, -0.45], 'L.w': [0.14, 1.35, -0.45], 'R.o': [0.8, -1, 0.4], 'L.o': [0.8, -1, 0.4], 'R.n': [0, -0.2, -1], 'L.n': [0, -0.2, -1], 'R.fist': 2, 'L.fist': 2, 'R.sp': 0, 'L.sp': 0, 'LL.pitch': -0.1, 'RL.pitch': -0.1 } },
      { t: 0.36, ease: 'lin', hit: { limb: 'R', power: 2.4, reach: 0.9 }, fx: 'dual',
        d: { py: -0.035, pry: 0.06, trx: -0.22, pz: -0.14, prx: -0.05, hrx: -0.05 },
        a: { 'R.w': [0.06, 1.5, -0.84], 'L.w': [0.06, 1.5, -0.84], 'R.o': [0.9, -1, 0.3], 'L.o': [0.9, -1, 0.3], 'R.n': [0, 0, -1], 'L.n': [0, 0, -1], 'R.fist': 2, 'L.fist': 2, 'R.sp': 0, 'L.sp': 0, 'LL.pitch': -0.12, 'RL.pitch': -0.12 } },
      { t: 0.5, ease: 'out', d: { py: -0.035, pry: 0.06, trx: 0.04, pz: -0.05, hrx: -0.04 },
        a: { 'R.w': [0.08, 1.56, -0.66], 'L.w': [0.08, 1.56, -0.66], 'R.o': [0.9, -1, 0.3], 'L.o': [0.9, -1, 0.3], 'R.n': [0, 0.25, -1], 'L.n': [0, 0.25, -1], 'R.fist': 2, 'L.fist': 2, 'R.sp': 0, 'L.sp': 0 } },
      { t: 0.74, d: { py: -0.03, pry: 0.02, trx: -0.05 }, fx: 'step' },
      { t: 1.0, base: true },
    ],
  },
  // ---- approach dash: boot thrusters skate the suit at the target; the
  //      body leans into it, the striking fist is chambered at the ribs and
  //      the other arm leads as a guard. Held while the dash lasts. ----
  rush: {
    lower: false, upperOnly: true, owns: false, leadRot: 1, leadFeet: 0, holdAt: 0.14,
    keys: [
      { t: 0, from: true },
      { t: 0.14, ease: 'out', d: { trx: -0.34, try: -0.12, hrx: 0.22 },
        a: { 'R.w': [0.2, 1.22, 0.02], 'R.o': [0.6, -1, 0.5], 'R.n': [-1, 0, 0], 'R.sp': 0, 'L.w': [0.08, 1.4, -0.42], 'L.o': [0.6, -1, 0.1], 'L.n': [-0.6, 0, 0.8], 'L.sp': 0 } },
      { t: 0.3, base: true },
    ],
  },
  // ---- front kick: weight over the support leg, knee up, snap, retract ----
  front: {
    lower: true, leadRot: 1, leadFeet: 1, kick: true,
    keys: [
      { t: 0, from: true },
      { t: 0.16, d: { px: -0.075, py: -0.011, prz: 0.05, trz: -0.03, pry: 0.08 } },
      { t: 0.32, d: { px: -0.085, py: -0.019, prx: 0.08, prz: 0.05, trx: 0.06, pry: 0.12 },
        a: { 'RL.kw': 1, 'RL.a': [0.1, 0.5, -0.26], 'RL.k': [0, 0.45, -1], 'RL.ank': 0.05 } },
      { t: 0.42, ease: 'in', hit: { limb: 'RL', power: 1.3, reach: 0.45 },
        d: { px: -0.085, py: -0.019, pz: -0.05, prx: 0.16, prz: 0.04, trx: 0.15, pry: 0.12, hrx: -0.08 },
        a: { 'RL.kw': 1, 'RL.a': [0.06, 0.86, -0.78], 'RL.k': [0, 0.3, -1], 'RL.ank': 0.55,
          'L.w': [0.13, 1.38, -0.33], 'R.w': [0.17, 1.32, -0.1], 'LL.yaw': 0.12 } },
      { t: 0.48, d: { px: -0.085, py: -0.019, pz: -0.045, prx: 0.15, prz: 0.04, trx: 0.14, pry: 0.12, hrx: -0.08 },
        a: { 'RL.kw': 1, 'RL.a': [0.06, 0.84, -0.74], 'RL.k': [0, 0.3, -1], 'RL.ank': 0.5,
          'L.w': [0.13, 1.38, -0.33], 'R.w': [0.17, 1.32, -0.1], 'LL.yaw': 0.12 } },
      { t: 0.62, d: { px: -0.08, py: -0.019, prx: 0.08, prz: 0.05, trx: 0.06, pry: 0.12 },
        a: { 'RL.kw': 1, 'RL.a': [0.1, 0.5, -0.24], 'RL.k': [0, 0.45, -1], 'RL.ank': 0.05, 'LL.yaw': 0.08 } },
      { t: 0.78, d: { px: -0.03, py: -0.025, pry: 0.05 }, a: { 'RL.kw': 0 }, fx: 'step' },
      { t: 0.94, base: true },
    ],
  },
  // ---- side kick: hips turn side-on, chamber, heel drives out, recoil ----
  side: {
    lower: true, leadRot: 1, leadFeet: 1, kick: true,
    keys: [
      { t: 0, from: true },
      { t: 0.18, d: { px: -0.07, py: -0.017, pry: 0.5, prz: 0.05, try: -0.15 }, a: { 'LL.yaw': 0.5, 'LL.pitch': -0.12 } },
      { t: 0.36, d: { px: -0.08, py: -0.025, pry: 1.0, prz: 0.12, trz: 0.05, try: -0.32, prx: 0.04 },
        a: { 'RL.kw': 1, 'RL.a': [0.12, 0.6, -0.26], 'RL.k': [-1, 0.35, -0.5], 'RL.ank': 0.3, 'LL.yaw': 0.9, 'LL.pitch': -0.05,
          'L.w': [0.1, 1.48, -0.34], 'R.w': [0.08, 1.46, -0.2] } },
      { t: 0.48, ease: 'in', hit: { limb: 'RL', power: 1.5, reach: 0.45 },
        d: { px: -0.1, py: -0.025, pry: 1.22, prz: 0.3, trz: 0.12, try: -0.42, prx: 0.02 },
        a: { 'RL.kw': 1, 'RL.a': [0.05, 0.94, -0.84], 'RL.k': [-1, -0.25, -0.2], 'RL.ank': 0.35, 'LL.yaw': 1.0, 'LL.pitch': 0,
          'L.w': [0.12, 1.45, -0.38], 'R.w': [0.14, 1.38, -0.12] } },
      { t: 0.55, d: { px: -0.1, py: -0.025, pry: 1.2, prz: 0.28, trz: 0.11, try: -0.42, prx: 0.02 },
        a: { 'RL.kw': 1, 'RL.a': [0.06, 0.92, -0.8], 'RL.k': [-1, -0.25, -0.2], 'RL.ank': 0.35, 'LL.yaw': 1.0,
          'L.w': [0.12, 1.45, -0.38], 'R.w': [0.14, 1.38, -0.12] } },
      { t: 0.7, d: { px: -0.08, py: -0.025, pry: 0.95, prz: 0.12, trz: 0.05, try: -0.3, prx: 0.04 },
        a: { 'RL.kw': 1, 'RL.a': [0.12, 0.58, -0.24], 'RL.k': [-1, 0.35, -0.5], 'RL.ank': 0.3, 'LL.yaw': 0.85,
          'L.w': [0.1, 1.48, -0.34], 'R.w': [0.08, 1.46, -0.2] } },
      { t: 0.86, d: { px: -0.03, py: -0.025, pry: 0.3 }, a: { 'RL.kw': 0, 'LL.yaw': 0.3 }, fx: 'step' },
      { t: 1.02, base: true },
    ],
  },
  // ---- roundhouse: support foot turns out, knee lifts to the side,
  //      hips whip through, the shin travels a horizontal arc ----
  round: {
    lower: true, leadRot: 0.85, leadFeet: 1, kick: true,
    keys: [
      { t: 0, from: true },
      { t: 0.14, d: { pry: -0.1, px: -0.05, py: -0.014 } },
      { t: 0.32, d: { px: -0.085, py: -0.025, pry: 0.55, prz: 0.15, trz: 0.06, try: -0.15 },
        a: { 'RL.kw': 1, 'RL.a': [0.42, 0.68, -0.12], 'RL.k': [0.5, 0.1, -1], 'RL.ank': -0.6, 'LL.yaw': 0.9, 'LL.pitch': -0.25,
          'L.w': [0.12, 1.46, -0.34], 'R.w': [0.12, 1.42, -0.18] } },
      { t: 0.42, ease: 'in', d: { pry: 1.0, prz: 0.3, px: -0.095, py: -0.025, trz: 0.1, try: -0.3 },
        a: { 'RL.kw': 1, 'RL.a': [0.36, 0.98, -0.5], 'RL.k': [0.1, 0.1, -1], 'RL.ank': -0.6, 'LL.yaw': 1.2, 'LL.pitch': -0.3 } },
      { t: 0.48, ease: 'lin', hit: { limb: 'RL', power: 1.6, reach: 0.4 },
        d: { pry: 1.28, prz: 0.36, trz: 0.13, try: -0.42, px: -0.1, py: -0.028 },
        a: { 'RL.kw': 1, 'RL.a': [0.0, 1.06, -0.76], 'RL.k': [-0.5, 0.1, -1], 'RL.ank': -0.6, 'LL.yaw': 1.3, 'LL.pitch': -0.3,
          'L.w': [0.14, 1.44, -0.36], 'R.w': [0.2, 1.36, -0.08] } },
      { t: 0.56, ease: 'out', d: { pry: 1.36, prz: 0.34, trz: 0.12, try: -0.42, px: -0.1, py: -0.028 },
        a: { 'RL.kw': 1, 'RL.a': [-0.1, 0.98, -0.62], 'RL.k': [-0.7, 0.1, -1], 'RL.ank': -0.55, 'LL.yaw': 1.3, 'LL.pitch': -0.3,
          'L.w': [0.14, 1.44, -0.36], 'R.w': [0.2, 1.36, -0.08] } },
      { t: 0.74, d: { px: -0.08, py: -0.025, pry: 0.6, prz: 0.14, trz: 0.05, try: -0.15 },
        a: { 'RL.kw': 1, 'RL.a': [0.38, 0.64, -0.12], 'RL.k': [0.4, 0.1, -1], 'RL.ank': -0.4, 'LL.yaw': 0.9, 'LL.pitch': -0.2 } },
      { t: 0.9, d: { px: -0.03, py: -0.025, pry: 0.15 }, a: { 'RL.kw': 0, 'LL.yaw': 0.3 }, fx: 'step' },
      { t: 1.08, base: true },
    ],
  },
  // ---- lateral slip: weight onto one leg, torso and head ride off-line ----
  slip: {
    lower: true, rel: 'high', leadRot: 1, leadFeet: 1, iframes: true,
    keys: [
      { t: 0, from: true },
      { t: 0.14, ease: 'out', d: { px: 0.11, py: -0.022, prz: -0.1, pry: 0.06, trz: -0.24, trx: -0.04, try: 0.05, hrz: 0.08 }, a: { 'LL.pitch': -0.18, 'LL.yaw': -0.06 } },
      { t: 0.32, d: { px: 0.115, py: -0.025, prz: -0.11, pry: 0.06, trz: -0.25, trx: -0.04, try: 0.05, hrz: 0.08 }, a: { 'LL.pitch': -0.2, 'LL.yaw': -0.06 } },
      { t: 0.62, base: true },
    ],
  },
  // overlay used while the dash-dodge moves the body (feet stay with the gait)
  dash: {
    lower: false, upperOnly: true, rel: 'high', leadRot: 1, leadFeet: 0,
    keys: [
      { t: 0, from: true },
      { t: 0.12, ease: 'out', d: { trz: -0.22, trx: -0.06, hrz: 0.1 } },
      { t: 0.38, d: { trz: -0.18, trx: -0.05, hrz: 0.08 } },
      { t: 0.6, base: true },
    ],
  },
  // ---- guarded hit reactions (return to the guard that is held) ----
  parry: {
    lower: true, rel: 'high', leadRot: 1, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.07, ease: 'out', d: { try: 0.12, trx: 0.06, py: -0.011, pz: 0.025 },
        a: { 'R.w': [0.2, 1.52, -0.42], 'R.o': [0.9, -0.6, -0.2], 'R.n': [0.5, 0, -0.85] } },
      { t: 0.16, d: { try: 0.1, trx: 0.04, py: -0.011, pz: 0.02 }, a: { 'R.w': [0.17, 1.53, -0.38], 'R.o': [0.8, -0.7, -0.2], 'R.n': [0.4, 0, -0.9] } },
      { t: 0.44, base: true },
    ],
  },
  blockCross: {
    lower: true, rel: 'cross', leadRot: 1, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.06, ease: 'out', d: { trx: 0.09, py: -0.014, pz: 0.03, 'L.wz': 0.05, 'R.wz': 0.05, hrx: 0.05 } },
      { t: 0.36, base: true },
    ],
  },
  blockOver: {
    lower: true, rel: 'over', leadRot: 1, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.06, ease: 'out', d: { py: -0.019, trx: -0.05, 'L.wy': -0.06, 'R.wy': -0.06, hrx: -0.04 } },
      { t: 0.4, base: true },
    ],
  },
  // ---- heavy unguarded hit from the front: recoil, absorb, recover ----
  stagger: {
    lower: true, leadRot: 1, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.08, ease: 'out', d: { trx: 0.3, pz: 0.07, py: -0.028, prx: 0.1, hrx: 0.22, try: 0.05 },
        a: { 'L.w': [0.24, 1.26, -0.24], 'R.w': [0.28, 1.22, -0.12], 'L.o': [1, -0.5, 0.3], 'R.o': [1, -0.5, 0.3], 'L.fist': 0.4, 'R.fist': 0.4, 'LL.pitch': -0.15 } },
      { t: 0.3, d: { trx: 0.1, pz: 0.03, py: -0.033, prx: 0.03, hrx: 0.06 } },
      { t: 0.72, base: true },
    ],
  },

  // =================== powers (owned by weapons / abilities) ===============
  // Clips flagged `owns` take the whole body: melee, guard and dodge wait
  // until they end. `holdAt` freezes the clip on that key while the owner's
  // hold() callback returns true (charging, sustained fire, a spin...).

  // ---- unibeam: hunch over the reactor gathering energy, then throw the
  //      chest open — hips squared, arms flung back and down, fists shut ----
  beam: {
    lower: true, owns: true, leadRot: 1, leadFeet: 1, holdAt: 0.36, shake: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.17, ease: 'out', d: { py: -0.035, pry: 0.14, try: 0.04, trx: -0.26, hrx: 0.12, prx: -0.03 },
        a: { 'L.w': [0.09, 1.24, -0.24], 'R.w': [0.09, 1.24, -0.24], 'L.o': [1, -0.5, 0.2], 'R.o': [1, -0.5, 0.2], 'L.n': [-1, 0, 0.2], 'R.n': [-1, 0, 0.2], 'L.sp': 0, 'R.sp': 0 } },
      { t: 0.36, ease: 'out', d: { py: -0.05, pz: 0.02, pry: 0.22, try: 0.06, trx: -0.13, hrx: 0.16, prx: 0.02 },
        a: { 'L.w': [0.3, 0.98, 0.15], 'R.w': [0.3, 0.98, 0.15], 'L.o': [0.6, -0.3, 1], 'R.o': [0.6, -0.3, 1], 'L.n': [0.3, 0, 1], 'R.n': [0.3, 0, 1], 'L.sp': 0, 'R.sp': 0, 'LL.pitch': -0.08, 'RL.pitch': -0.08 } },
      { t: 0.66, base: true },
    ],
  },
  // ---- micro-missile salvo: hips square, chest up, both forearm launchers
  //      raised and aimed; held while the racks empty ----
  volley: {
    lower: true, owns: true, leadRot: 1, leadFeet: 1, holdAt: 0.3, shake: 0.35,
    keys: [
      { t: 0, from: true },
      { t: 0.18, ease: 'out', d: { py: -0.03, pry: 0.2, try: 0.04, trx: 0.03, hrx: -0.04 },
        a: { 'L.w': [0.24, 1.4, -0.36], 'R.w': [0.24, 1.4, -0.36], 'L.o': [1, -1, 0.1], 'R.o': [1, -1, 0.1], 'L.n': [-1, 0, 0], 'R.n': [-1, 0, 0], 'L.sp': 0, 'R.sp': 0 } },
      { t: 0.3, d: { py: -0.035, pry: 0.22, try: 0.04, trx: 0.06, hrx: -0.05 },
        a: { 'L.w': [0.24, 1.46, -0.44], 'R.w': [0.24, 1.46, -0.44], 'L.o': [1, -1, 0.1], 'R.o': [1, -1, 0.1], 'L.n': [-1, 0, 0], 'R.n': [-1, 0, 0], 'L.sp': 0, 'R.sp': 0 } },
      { t: 0.62, base: true },
    ],
  },
  // ---- Mark L laser spin (upper body; the legs are tucked in a hover by
  //      the player while the root turns 360°): fold, then arms out wide ----
  spin: {
    lower: false, owns: true, leadRot: 1, leadFeet: 0, holdAt: 0.62, shake: 0.25,
    keys: [
      { t: 0, from: true },
      { t: 0.36, ease: 'out', d: { trx: -0.28, hrx: 0.14, try: 0.06 },
        a: { 'L.w': [-0.06, 1.3, -0.26], 'R.w': [-0.02, 1.36, -0.28], 'L.o': [1, -0.3, 0.3], 'R.o': [1, -0.3, 0.3], 'L.n': [0, 0, 1], 'R.n': [0, 0, 1], 'L.sp': 0, 'R.sp': 0 } },
      { t: 0.62, ease: 'out', d: { trx: 0.08, hrx: -0.04 },
        a: { 'L.w': [0.7, 1.42, -0.12], 'R.w': [0.7, 1.42, -0.12], 'L.o': [0, -1, 0.4], 'R.o': [0, -1, 0.4], 'L.n': [1, 0, 0], 'R.n': [1, 0, 0], 'L.fist': 0, 'R.fist': 0, 'L.sp': 0, 'R.sp': 0 } },
      { t: 0.98, base: true },
    ],
  },
  // ---- Mark LXXXV nano cannon: bladed, braced, right arm locked out, left
  //      hand under the barrel; the release drives the body back ----
  cannon: {
    lower: true, owns: true, leadRot: 1, leadFeet: 1, holdAt: 0.3, shake: 0.6,
    keys: [
      { t: 0, from: true },
      { t: 0.3, ease: 'out', d: { py: -0.05, pry: 0.36, try: 0.2, trx: -0.07, hrx: 0.02 },
        a: { 'R.w': [0.02, 1.45, -0.74], 'R.o': [1, -1, 0], 'R.n': [-1, 0, 0], 'R.sp': 0,
          'L.w': [-0.05, 1.37, -0.46], 'L.o': [1, -1, 0.1], 'L.n': [0, 1, 0], 'L.fist': 0.3, 'L.sp': 0, 'RL.pitch': -0.15 } },
      { t: 0.4, ease: 'out', d: { py: -0.06, pz: 0.07, pry: 0.3, try: 0.12, trx: 0.12, hrx: -0.08 },
        a: { 'R.w': [0.08, 1.58, -0.6], 'R.o': [1, -1, 0], 'R.n': [-1, 0, 0], 'R.sp': 0,
          'L.w': [0.02, 1.42, -0.38], 'L.o': [1, -1, 0.1], 'L.n': [0, 1, 0], 'L.sp': 0, 'RL.pitch': -0.05 } },
      { t: 0.85, base: true },
    ],
  },
  // ---- War Machine ordnance: wide braced stance, leaning into the recoil,
  //      forearm guns forward; held while the shoulder gun runs ----
  ordnance: {
    lower: true, owns: true, leadRot: 1, leadFeet: 1, holdAt: 0.22, shake: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.22, ease: 'out', d: { py: -0.055, pry: 0.22, try: 0.03, trx: -0.17, hrx: 0.12, prx: -0.03 },
        a: { 'L.w': [0.24, 1.3, -0.5], 'R.w': [0.26, 1.3, -0.5], 'L.o': [1, -1, 0.2], 'R.o': [1, -1, 0.2], 'L.n': [-1, 0, 0], 'R.n': [-1, 0, 0], 'L.sp': 0, 'R.sp': 0, 'LL.pitch': -0.06 } },
      { t: 0.58, base: true },
    ],
  },
  // ---- Hulkbuster seismic slam: rise onto the toes with both fists
  //      overhead, then drop the whole mass into a deep squat and drive both
  //      fists into the ground (fx 'slam' on contact) ----
  slam: {
    lower: true, owns: true, leadRot: 1, leadFeet: 1,
    keys: [
      { t: 0, from: true },
      { t: 0.34, ease: 'out', d: { py: 0.015, pry: 0.22, trx: 0.2, hrx: -0.12 },
        a: { 'L.w': [0.13, 2.02, -0.12], 'R.w': [0.13, 2.02, -0.12], 'L.o': [1, 0.3, 0.4], 'R.o': [1, 0.3, 0.4], 'L.n': [-1, 0, 0], 'R.n': [-1, 0, 0], 'L.sp': 0, 'R.sp': 0, 'LL.pitch': -0.2, 'RL.pitch': -0.2 } },
      { t: 0.48, ease: 'in', fx: 'slam', d: { py: -0.3, pz: -0.04, pry: 0.22, trx: -0.95, hrx: 0.62, prx: -0.1 },
        a: { 'L.w': [0.16, 0.26, -0.6], 'R.w': [0.16, 0.26, -0.6], 'L.o': [1, 0.2, 0.6], 'R.o': [1, 0.2, 0.6], 'L.n': [0, -1, 0], 'R.n': [0, -1, 0], 'L.sp': 0, 'R.sp': 0 } },
      { t: 0.78, d: { py: -0.28, pz: -0.04, pry: 0.22, trx: -0.88, hrx: 0.58, prx: -0.1 },
        a: { 'L.w': [0.17, 0.3, -0.58], 'R.w': [0.17, 0.3, -0.58], 'L.o': [1, 0.2, 0.6], 'R.o': [1, 0.2, 0.6], 'L.n': [0, -1, 0], 'R.n': [0, -1, 0], 'L.sp': 0, 'R.sp': 0 } },
      { t: 1.25, base: true },
    ],
  },
  // ---- Mark XLII prehensile gauntlet: wind up and throw the forearm; the
  //      arm stays out while the gauntlet flies, then catches it ----
  gauntlet: {
    lower: true, owns: true, leadRot: 1, leadFeet: 1, holdAt: 0.3,
    keys: [
      { t: 0, from: true },
      { t: 0.16, d: { pry: -0.22, try: -0.12, px: 0.04, py: -0.02 },
        a: { 'R.w': [0.2, 1.3, 0.02], 'R.o': [0.6, -1, 0.5], 'R.n': [-1, 0, 0], 'R.sp': 0 } },
      { t: 0.24, ease: 'in', fx: 'launch', d: { pry: 0.36, try: 0.22, px: -0.04, py: -0.02, pz: -0.04, trx: -0.06 },
        a: { 'R.w': [0.04, 1.47, -0.8], 'R.o': [0.7, -1, 0.3], 'R.n': [0, -1, 0], 'R.sp': 0, ...GUARD_L, 'RL.pitch': -0.25, 'RL.yaw': -0.2 } },
      { t: 0.3, d: { pry: 0.32, try: 0.2, px: -0.035, py: -0.02, pz: -0.03, trx: -0.04 },
        a: { 'R.w': [0.06, 1.47, -0.74], 'R.o': [0.7, -1, 0.3], 'R.n': [0, -1, 0], 'R.sp': 0, ...GUARD_L, 'RL.pitch': -0.2, 'RL.yaw': -0.18 } },
      { t: 0.42, ease: 'out', d: { pry: 0.18, try: 0.1, pz: 0.03, trx: 0.06 },
        a: { 'R.w': [0.1, 1.44, -0.5], 'R.o': [0.7, -1, 0.3], 'R.n': [-0.5, -0.5, 0], 'R.sp': 0 } },
      { t: 0.72, base: true },
    ],
  },
};
// ---- combo variants: the same clips with a step (lunge: metres, + forward),
//      boot-thruster fx and the roundhouse hop layered on specific keys ----
function variant(src, name, patch) {
  const c = { ...CLIPS[src], keys: CLIPS[src].keys.map((K) => ({ ...K })) };
  for (const [t, extra] of patch) {
    const K = c.keys.find((k) => Math.abs(k.t - t) < 1e-6);
    if (!K) throw new Error(`combat: ${src} has no key at ${t}`);
    const { d, a, ...rest } = extra;
    Object.assign(K, rest);
    if (d) K.d = { ...K.d, ...d };
    if (a) K.a = { ...K.a, ...a };
  }
  CLIPS[name] = c;
}
variant('straight', 'jab', [[0.09, { lunge: 0.2 }]]);
variant('hook', 'hookStep', [[0.12, { lunge: 0.16 }]]);
variant('front', 'frontStep', [[0.42, { fx: 'boot' }], [0.78, { lunge: 0.32 }]]);
variant('side', 'sideSlide', [[0.18, { lunge: 0.2 }], [0.48, { fx: 'boot' }]]);
// roundhouse hop: crouch, spring off the support foot (pelvis and foot rise
// together), whip the kick through in the air and land one step further on
{
  const h = 0.14, hl = 0.1;
  variant('round', 'roundHop', [
    [0.14, { lunge: 0.28, d: { py: -0.045 } }],
    [0.32, { d: { py: -0.04 } }],
    [0.42, { d: { py: -0.025 + h }, a: { hop: h } }],
    [0.48, { fx: 'boot', d: { py: -0.028 + h }, a: { hop: h } }],
    [0.56, { d: { py: -0.028 + h }, a: { hop: h } }],
    [0.74, { d: { py: -0.025 + hl }, a: { hop: hl } }],
    [0.9, { d: { py: -0.04 }, a: { hop: 0 } }],
  ]);
}
for (const k in CLIPS) CLIPS[k].name = k;

// compile clips for both sides (right = authored, left = mirrored)
function compile(clip, side) {
  const ref = POSES[clip.rel || 'stance'];
  const left = side === 'left';
  const ld = left ? clip.leadRot : 1, lf = left ? clip.leadFeet : 1;
  return clip.keys.map((K) => {
    if (K.from || K.base) return { ...K, pose: null };
    // build the right-side pose (ref + deltas, absolutes), then mirror
    const refR = left ? mirrorPose(ref) : ref;   // deltas are applied in the authored frame
    let p = Float64Array.from(refR);
    for (const k in K.d || {}) {
      const scale = left && ['pry', 'try', 'prz', 'trz'].includes(k) ? ld : 1;
      p[C[k]] += K.d[k] * scale;
    }
    const abs = pose(p, K.a || {});
    p = abs;
    for (const k of ['LL', 'RL']) { p[C[k + '.yaw']] *= lf; p[C[k + '.pitch']] *= lf; }
    if (left) p = mirrorPose(p);
    const hit = K.hit ? { ...K.hit, limb: left ? mirrorKey(K.hit.limb + '.').slice(0, -1) : K.hit.limb } : null;
    return { ...K, pose: p, hit };
  });
}
const REACTIONS = ['parry', 'blockCross', 'blockOver', 'stagger'];
for (const k in CLIPS) { const c = CLIPS[k]; c.hitClip = c.keys.some((K) => K.hit); c.reaction = REACTIONS.includes(k); c.side = { right: compile(c, 'right'), left: compile(c, 'left') }; c.dur = c.keys[c.keys.length - 1].t; c.contact = (c.keys.find((K) => K.hit) || {}).t ?? c.dur * 0.4; }

// ----------------------------------------------------------------- math --
class Spring {
  constructor(hz, zeta) { this.w = TAU * hz; this.z = zeta; this.x = 0; this.v = 0; }
  kick(v) { this.v += v; }
  step(dt) {
    const n = Math.max(1, Math.ceil(dt / (1 / 240)));
    const h = dt / n;
    for (let i = 0; i < n; i++) { this.v += (-this.w * this.w * this.x - 2 * this.z * this.w * this.v) * h; this.x += this.v * h; }
    return this.x;
  }
}
const EASE = { in: (u) => Math.pow(u, 1.7), out: (u) => 1 - (1 - u) * (1 - u), io: smooth, lin: (u) => u };

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _D = new THREE.Vector3(), _X = new THREE.Vector3(), _Y = new THREE.Vector3(), _Z = new THREE.Vector3(), _H = new THREE.Vector3();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _mRW = new THREE.Matrix4(), _mWR = new THREE.Matrix4(), _basis = new THREE.Matrix4();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _qRW = new THREE.Quaternion(), _qP = new THREE.Quaternion();
const _e = new THREE.Euler(), _eY = new THREE.Euler(0, 0, 0, 'YXZ');
const UNIT = new THREE.Vector3(1, 1, 1);
const FWD = new THREE.Vector3(0, 0, -1);
const ID = new THREE.Quaternion();

// LMB on foot: the combo. Each click inside the chain window advances one
// step; after the finisher (or a pause) it starts over. Kicks need the
// ground — in a hop they are skipped so the chain never stalls.
const COMBO_8 = [
  { kind: 'jab', side: 'right' },        // 1 straight, steps in
  { kind: 'cross', side: 'left' },       // 2 rear hand, full hip turn
  { kind: 'hookStep', side: 'right' },   // 3 hook, short step
  { kind: 'palm', side: 'left' },        // 4 point-blank palm repulsor, recoil step back
  { kind: 'frontStep', side: 'right' },  // 5 front kick, lands a step ahead
  { kind: 'sideSlide', side: 'left' },   // 6 side kick off a sliding step, boot thruster
  { kind: 'roundHop', side: 'right' },   // 7 roundhouse in a hop, boot thruster
  { kind: 'finale', side: 'right' },     // 8 boots light, dual palm blast
];
// legacy 4-step chain, fallback only (?combo4=1)
const COMBO_4 = [
  { kind: 'straight', side: 'right' },
  { kind: 'cross', side: 'left' },
  { kind: 'hook', side: 'right' },
  { kind: 'smash', side: 'left' },
];
const NEW_COMBO = !(typeof location !== 'undefined' && /[?&]combo4=1/.test(location.search));
export const COMBO = NEW_COMBO ? COMBO_8 : COMBO_4;
const COMBO_KINDS = new Set(COMBO.map((c) => c.kind));
const MELEE = ['straight', 'cross', 'hook', 'smash', ...COMBO_KINDS];

export const COMBAT_KEYS = {
  Mouse0: 'no chão: combo de 8 golpes (socos, repulsor na palma, chutes, finalização); inimigo distante: dash de aproximação',
  KeyR: 'guarda alta (segurar) · +C bloqueio com antebraços · olhando para cima: defesa superior · cancela o combo',
  KeyQ: 'esquiva · cancela o combo',
};

export class Combat {
  constructor(player) {
    this.p = player;
    this.S = null;
    this.cur = Float64Array.from(STANCE);      // pose on screen (combat layer)
    this.tmp = new Float64Array(NCH);
    this.act = null;
    this.buffer = null;
    this.wUp = 0; this.wLow = 0; this.wLock = 0;
    this.wArm = { left: 0, right: 0 };
    this.readyT = 0;
    this.guard = null;          // 'high' | 'cross' | 'over' while R is held
    this.keysHeld = {};
    this.lastStrike = null;     // { kind, side, at }
    this.clock = 0;
    this.kickSide = 'right';
    this.hookSide = 'left';
    this.reactCd = 0;
    // secondary motion
    this.sp = {
      hitX: new Spring(3.2, 0.5), hitZ: new Spring(3.2, 0.5), hitY: new Spring(2.6, 0.55),
      headX: new Spring(2.4, 0.42), headZ: new Spring(2.4, 0.42),
      shoveX: new Spring(2.2, 0.6), shoveZ: new Spring(2.2, 0.6),
      recoil: new Spring(6, 0.38), ring: new Spring(15, 0.12),
    };
    this.addT = new THREE.Quaternion(); this.addH = new THREE.Quaternion();
    this.locks = { left: null, right: null };
    this.lastYaw = null;
    this.stats = { contacts: 0, lastHit: null, dashes: 0 };
    // central arbitration: an owner (unibeam, armor ability) holds the whole
    // body; melee, guard and dodge wait until it lets go
    this.owner = null;
    this.dash = null;           // approach dash in progress
    this.faced = false;         // this layer is steering player.faceYaw
    this.targeter = null;       // () => nearest melee target (set by WeaponSystem)
    this.onFx = null;           // (name, act) => void: clip fx keys for owners
    this.onPalm = null;         // (name 'palm'|'dual', act) => void: the combo's palm repulsor (WeaponSystem)
    this._guardPrev = false;
  }

  // ------------------------------------------------------------- binding --
  _bind(S) {
    this.S = S;
    const L = S.legs.left;
    this.thigh = L.knee.position.length();
    this.shin = L.ankle.position.length();
    this.upper = S.arms.left.elbow.position.length();
    this.fore = S.arms.left.wristRoll.position.length();
    this.pelvisRest = (S.pelvis.userData.rest?.p || S.pelvis.position).clone();
    this.torsoOrigin = this.pelvisRest.clone().add(S.torso.userData.rest?.p || S.torso.position);
    this.ankleH = this.pelvisRest.y + L.hip.position.y - this.thigh - this.shin;
    this.ballZ = -0.105;
    // palm normal in the forearm (elbow) frame with the wrist neutral
    this.palm0 = {};
    for (const key of ['left', 'right']) {
      const A = S.arms[key];
      const q = _q1.copy(A.hand.quaternion).multiply(A.palm.quaternion);
      const n = new THREE.Vector3(0, -1, 0).applyQuaternion(q);
      this.palm0[key] = Math.atan2(-n.z, n.x);
    }
    this.act = null; this.buffer = null;
    this.locks = { left: null, right: null };
    this.wUp = this.wLow = this.wLock = 0;
    this.addT.identity(); this.addH.identity();
    this.cur.set(STANCE);
  }

  get active() { return !!this.act; }
  get locked() { return !!this.owner; }
  get dashing() { return !!this.dash; }
  // walking-input scale for Player: rooted during committed strikes/kicks,
  // approach dashes and full-body powers
  // (powers no longer freeze the suit in the air; on foot the unibeam is a slow braced walk)
  get moveScale() {
    if (this.dash) return 0;
    if (!this.p.grounded) return 1;   // never slows flight (and a hop/fall keeps its own air control)
    if (this.owner) return this.owner === 'unibeam' ? 0.55 : 0;
    return this.act?.lower ? 0 : 1 - 0.95 * this.wLock;
  }
  get busy() { return !!this.act && !this.act.clip.upperOnly; }
  // a power may start now (melee only blocks it before its cancel window)
  get canInterrupt() { return !this.owner && (!this.act || this.act.clip.upperOnly || this._canCancel()); }
  // the combo step the next attack press would throw
  get comboStep() {
    const prev = this.act && COMBO_KINDS.has(this.act.kind) ? this.act : this._chain() ? this.lastStrike : null;
    return prev && prev.combo != null && prev.combo < COMBO.length - 1 ? prev.combo + 1 : 0;
  }
  get comboLength() { return COMBO.length; }

  // Q / R / take-off: drop the strike in progress (and the approach dash,
  // the buffered click and the chain). The pose eases back to the stance
  // from wherever it is, so nothing pops. Reactions and powers are left alone.
  cancel() {
    if (this.dash) this._endDash(false);
    this.buffer = null;
    const A = this.act;
    if (A && !A.owner && !A.clip.reaction && !A.clip.upperOnly) this.act = null;
    if (this.lastStrike) { if (this.lastStrike.end === Infinity) this.lastStrike.end = this.clock; this.lastStrike = null; }
  }

  // ---------------------------------------------------------------- input --
  // called every frame by Player.update (replaces the old KeyR poll)
  input(input) {
    const p = this.p;
    const down = (c) => !!input.down?.(c);
    const held = down('KeyR') && !p.dead && !this.owner;
    this.guard = held ? (down('KeyC') ? 'cross' : p.pitch < -0.38 ? 'over' : 'high') : null;
    if (held && this.dash) this._endDash(false);   // raising the guard aborts the approach
    // raising the guard breaks the combo off at once (the pose blends out)
    if (held && !this._guardPrev) this.cancel('guard');
    this._guardPrev = held;
    // damage reduction while the guard is up (a strike drops it)
    p.blocking = held && (!this.act || !this.act.clip.hitClip);
  }

  // LMB on foot / F: one step of the combo — right straight → left cross →
  // right hook → left thruster finisher. Presses inside the chain window
  // advance it; a press during a strike is buffered and thrown at the
  // strike's cancel point. A target out of reach (but in range, in front,
  // with a clear line) gets an approach dash that ends in the strike.
  punch() { return this.attack(); }
  attack() {
    const p = this.p;
    if (p.dead || this.owner) return false;
    if (p.landTimer > 0 && p.landHard) return false;
    if (this.dash) { this.dash.queued = true; return true; }
    if (this.act && !this._canCancel()) { this.buffer = { attack: true, ttl: 0.8 }; return true; }
    let step = this.comboStep;
    const T = this.targeter?.();
    const s = p.def?.stats?.scale || 1;
    // a target overhead (drone, flyer) can't be kicked: those steps are skipped
    // for the palm / punches, which the repulsor aims up at the target
    const high = !!T && T.e.position.y - p.position.y > 1.7 * s;
    for (let i = 0; i < COMBO.length && CLIPS[COMBO[step].kind].kick && (!p.grounded || high); i++) step = (step + 1) % COMBO.length;
    if (T) {
      this._face(T.position);
      if (T.gap > 1.15 * s && p.grounded && !p.jumping) return this._startDash(T, step);
    }
    const c = COMBO[step];
    return this.request(c.kind, c.side, step);
  }

  _face(pos) {
    const P = this.p.position;
    this.p.faceYaw = Math.atan2(-(pos.x - P.x), -(pos.z - P.z));
    this.faced = true;
  }

  // ---- approach dash: accelerate, skate on the boot thrusters, brake into
  //      the strike. Physics run in physics() after the player's movement ----
  _startDash(T, step) {
    const p = this.p;
    this.dash = { e: T.e, radius: T.radius, t: 0, v: Math.hypot(p.velocity.x, p.velocity.z), step, stall: 0, prev: Infinity, queued: false };
    this.stats.dashes++;
    if (this.act && !this.act.clip.upperOnly) this.act = null;
    this._start('rush', 'right', true);
    this.act.hold = () => !!this.dash;
    p.onDash?.('start');
    return true;
  }

  _endDash(strike) {
    const D = this.dash;
    if (!D) return;
    this.dash = null;
    const p = this.p;
    p.velocity.x *= 0.3; p.velocity.z *= 0.3;
    p.onDash?.('end');
    if (strike && !p.dead) { const c = COMBO[D.step]; this.request(c.kind, c.side, D.step, true); }
  }

  // called by Player.update after its own movement (overrides the velocity)
  physics(dt) {
    const D = this.dash, p = this.p;
    if (!D) return;
    D.t += dt;
    const s = p.def?.stats?.scale || 1;
    const P = p.position, E = D.e.position;
    const dx = E.x - P.x, dz = E.z - P.z;
    const flat = Math.hypot(dx, dz);
    const gap = flat - D.radius - 0.95 * s;          // fist range in front of the target
    if (!D.e.alive || p.dead || !p.grounded || this.owner || D.t > 0.9) { this._endDash(D.e.alive && !p.dead && gap < 2.5 * s); return; }
    // blocked by geometry (collision response ate the motion): stop and strike
    if (D.prev - flat < D.v * dt * 0.25 && D.t > 0.1) { if (++D.stall > 3) { this._endDash(gap < 2 * s); return; } } else D.stall = 0;
    D.prev = flat;
    const vMax = 24 * Math.sqrt(s);
    // accelerate hard, brake on a constant-deceleration curve into the stop
    D.v = Math.min(vMax, D.v + 150 * dt, Math.sqrt(2 * 110 * Math.max(0, gap)) + 1.5);
    p.velocity.x = (dx / flat) * D.v;
    p.velocity.z = (dz / flat) * D.v;
    this._face(E);
    // throw the strike just before arrival so it lands as the body stops
    if (gap < D.v * 0.07 + 0.12) this._endDash(true);
  }

  // public: a power takes the body (abilities, unibeam). hold() keeps the
  // clip on its holdAt key; returns the action or null.
  perform(kind, owner, { side = 'right', hold = null } = {}) {
    if (this.p.dead) return null;
    if (this.dash) this._endDash(false);
    this.buffer = null;
    this.owner = owner;
    this._start(kind, side, true);
    this.act.hold = hold;
    this.act.owner = owner;
    return this.act;
  }
  // an owner that takes no clip (the unibeam pose lives in armor/layers.js): arbitrates melee/powers only
  claim(owner) {
    if (this.p.dead) return;
    if (this.dash) this._endDash(false);
    this.buffer = null;
    this.owner = owner;
  }
  // the owner lets go early (cancel); the clip itself plays out to the base
  release(owner) {
    if (this.owner !== owner) return;
    this.owner = null;
    if (this.act?.owner === owner) this.act.hold = null;
  }
  // recoil / rumble from the outside (weapons, impacts)
  jolt(k = 1) { this.sp.recoil.kick(1.5 * k); this.sp.ring.kick(6 * k); }

  strike(kind) {
    const side = this._chain() ? (this.lastStrike.side === 'left' ? 'right' : 'left') : (this.hookSide = this.hookSide === 'left' ? 'right' : 'left');
    return this.request(kind, side);
  }

  kick(kind) {
    const p = this.p;
    if (!p.grounded) return false;
    const side = this.kickSide;
    this.kickSide = side === 'right' ? 'left' : 'right';
    return this.request(kind, side);
  }

  // Q: in a fighting stance on the ground, an in-place slip (weight onto one
  // leg, torso and head off the line); otherwise the dash keeps its physics
  // and only the upper body leans into it. Returns true when handled here.
  dodge(dir) {
    const p = this.p;
    const side = dir > 0 ? 'right' : 'left';
    if (this.dash) this._endDash(false);          // Q cancels an approach dash
    if (!p.grounded) return false;
    if ((this.guard || this.readyT > 0) && !this.busy) { this._start('slip', side, true); return true; }
    if (!this.busy) this._start('dash', side, true);
    return false;
  }

  // pressed within the combo window after the last strike ended
  _chain() { return !!this.lastStrike && this.clock - this.lastStrike.end < 0.4; }
  // on the ground for the leg layer (an ability hover counts as airborne)
  _grounded() { const p = this.p; return p.grounded && !p.jumping && !p.airPose; }

  request(kind, side, combo = null) {
    const p = this.p;
    if (p.dead || this.owner) return false;
    if (p.landTimer > 0 && p.landHard) return false;
    if (CLIPS[kind].kick && !p.grounded) return false;
    if (this.dash) this._endDash(false);
    if (this.act && !this._canCancel()) { this.buffer = { kind, side, combo, ttl: 0.35 }; return true; }
    this._start(kind, side, false, combo);
    return true;
  }

  _canCancel() {
    const A = this.act;
    if (!A) return true;
    if (A.clip.upperOnly) return true;
    if (A.clip.reaction) return A.t > 0.12;
    return A.t >= A.clip.contact + 0.06 && A.stop <= 0;
  }

  _start(kind, side, force = false, combo = null) {
    const clip = CLIPS[kind];
    const p = this.p;
    if (!this.S || this.S !== p.suit) this._bind(p.suit);
    if (this.lastStrike?.end === Infinity) this.lastStrike.end = this.clock;   // interrupted
    const melee = MELEE.includes(kind);
    if (melee && combo == null) combo = kind === 'straight' ? 0 : null;   // the combo passes its own index
    this.act = {
      clip, kind, side, keys: clip.side[side], t: 0, stop: 0, fired: new Set(),
      snap: Float64Array.from(this.cur), lower: clip.lower && this._grounded(), combo,
      // no two strikes look the same: a little more or less hip/torso drive
      gain: melee ? 0.9 + Math.random() * 0.22 : 1,
    };
    this.buffer = null;
    if (clip.hitClip || clip.kick || melee) {
      this.lastStrike = { kind, side, at: this.clock, end: Infinity, combo };
      p.punchSide = side;
      audio.servo?.(clip.kick ? 0.8 : kind === 'smash' ? 1 : 0.6);
    }
    void force;
    if (kind === 'slip') audio.servo?.(0.4);
    this.readyT = Math.max(this.readyT, 3);
  }

  // ------------------------------------------------------------ reactions --
  // incoming damage; `from` = world position of the source (optional)
  onHit(amount, from) {
    const p = this.p;
    if (!this.S || p.dead || amount <= 0) return;
    const yaw = p.bodyYaw;
    let lx = 0, ly = 0, lz = -1;
    if (from) {
      p.getChestWorld(_v1);
      _v2.copy(from).sub(_v1);
      if (_v2.lengthSq() > 1e-6) {
        _v2.normalize().applyAxisAngle(_v3.set(0, 1, 0), -yaw);   // body-local
        lx = _v2.x; ly = _v2.y; lz = _v2.z;
      }
    }
    const k = clamp(amount / 30, 0.05, 1.2) * (p.blocking ? 0.45 : 1);
    // pushed away from the source: front → lean back (+X), right → lean left (+Z)
    const sp = this.sp;
    sp.hitX.kick(-lz * k * 7 - ly * k * 2);
    sp.hitZ.kick(lx * k * 6);
    sp.hitY.kick(lx * k * 3);
    sp.headX.kick(-lz * k * 9);
    sp.headZ.kick(lx * k * 8);
    sp.shoveZ.kick(-lz * k * 0.5);
    sp.shoveX.kick(-lx * k * 0.5);
    sp.ring.kick(k * 9);
    if (amount < 4 || this.reactCd > 0 || this.owner) return;   // a power in progress only rocks
    this.reactCd = 0.25;
    if (this.dash && amount >= 12) this._endDash(false);
    this.readyT = Math.max(this.readyT, 3);
    if (p.blocking && p.grounded) {
      const kind = ly > 0.55 || this.guard === 'over' ? 'blockOver' : this.guard === 'cross' || amount >= 20 ? 'blockCross' : 'parry';
      this._start(kind, lx > 0.25 ? 'right' : 'left');
      audio.clank?.(0.6);
      const c = this.S.arms[lx > 0 ? 'right' : 'left'].elbow.getWorldPosition(_v4);
      this.p.fx?.sparks?.(c.clone(), new THREE.Color(1, 0.8, 0.45));
    } else if (amount >= 18 && p.grounded && !this.act?.clip.kick) {
      this._start('stagger', lx > 0 ? 'right' : 'left');
    }
  }

  // ---------------------------------------------------------------- frame --
  // Applies the combat layer after the locomotion pose. Returns the weight
  // with which each hand is driven by combat (the caller skips hand shapes).
  apply(dt) {
    const p = this.p, S = p.suit;
    if (S !== this.S) this._bind(S);
    this.clock += dt;
    this.reactCd = Math.max(0, this.reactCd - dt);
    const ts = 1 / Math.sqrt(p.def?.stats?.scale || 1);   // heavy suits move slower
    const grounded = this._grounded();
    const hardLanding = p.landTimer > 0 && p.landHard;
    if (p.dead) { this.act = null; this.buffer = null; this.guard = null; this.owner = null; if (this.dash) this._endDash(false); }

    // ---- action clock / hit-stop / hold / buffered combo ----
    const A = this.act;
    if (A) {
      if (A.stop > 0) A.stop -= dt;
      else A.t += dt * (A.owner ? 1 : ts);
      // held keys (charging, sustained fire, spinning): stay on holdAt
      A.holding = false;
      if (A.hold && A.clip.holdAt != null && A.t >= A.clip.holdAt) {
        if (A.hold()) { A.t = A.clip.holdAt; A.holding = true; } else A.hold = null;
      }
      if (A.lower && !grounded) A.lower = false;
    }
    if (this.buffer) {
      this.buffer.ttl -= dt;
      if (this.buffer.ttl <= 0 || this.owner) this.buffer = null;
      else if (this._canCancel()) {
        const B = this.buffer;
        this.buffer = null;
        if (B.attack) this.attack(); else this._start(B.kind, B.side, false, B.combo);
      }
    }
    // the combo's soft lock lets go of the facing once the exchange is over
    if (this.faced && !this.act && !this.dash && !this.buffer) { this.faced = false; p.faceYaw = null; }
    const speed = Math.hypot(p.velocity.x, p.velocity.z);
    if (this.guard || this.act) this.readyT = Math.max(this.readyT, 2.5);
    this.readyT = Math.max(0, this.readyT - dt * (speed > 5 ? 4 : 1));
    if (!grounded && !this.act) this.readyT = 0;

    // ---- layer weights ----
    const act = this.act;
    const upT = !p.dead && !hardLanding && (act || this.guard || this.readyT > 0) ? 1 : 0;
    const moving = speed > 0.6;
    const lowT = !grounded || hardLanding || p.dead ? 0 : act?.lower ? 1 : act?.clip.upperOnly ? 0 : upT && !moving ? 0.55 : 0;
    const lockT = act?.lower && grounded ? 1 : 0;
    this.wUp += (upT - this.wUp) * damp(upT > this.wUp ? (act ? 26 : 14) : 5, dt);
    this.wLow += (lowT - this.wLow) * damp(lowT > this.wLow ? 16 : moving ? 12 : 5, dt);
    this.wLock += (lockT - this.wLock) * damp(lockT > this.wLock ? 30 : 6, dt);
    if (!grounded) { this.wLow = 0; this.wLock = 0; }
    for (const key of ['left', 'right']) {
      // repulsor aim and the unibeam take the arms unless a power owns them
      const yieldT = !this.owner && (p.fireTimer?.[key] > 0 || p.unibeam) ? 0 : 1;
      this.wArm[key] += (yieldT * this.wUp - this.wArm[key]) * damp(yieldT ? (act ? 30 : 12) : 25, dt);
    }

    // ---- pose for this frame ----
    const base = this.guard ? POSES[this.guard] : STANCE;
    if (act) this._sample(act, base, this.cur);
    else { const k = damp(this.guard ? 16 : 9, dt); for (let i = 0; i < NCH; i++) this.cur[i] += (base[i] - this.cur[i]) * k; }

    // ---- rooted actions: damp drift and hold the facing while committed ----
    const root = S.root;
    if (act?.lower && grounded) {
      const k = damp(14, dt);
      p.velocity.x -= p.velocity.x * k; p.velocity.z -= p.velocity.z * k;
    }
    if (this.lastYaw !== null && this.wLock > 0.01 && !p.rollState?.active) {
      let dy = root.rotation.y - this.lastYaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      root.rotation.y = this.lastYaw + dy * (1 - 0.8 * this.wLock);
    }
    this.lastYaw = p.bodyYaw;

    // ---- springs (secondary motion) ----
    const sp = this.sp;
    for (const k in sp) sp[k].step(dt);

    if (this.wUp < 0.002 && this.wLow < 0.002 && Math.abs(sp.hitX.x) + Math.abs(sp.hitZ.x) + Math.abs(sp.ring.x) < 1e-4) {
      this._unadd(S);
      this._releaseLocks();
      p.punchT = 0;
      return this.wArm;
    }
    this._unadd(S);
    this._applyBody(dt, S, p);
    if (act) {
      this._events(act);                    // contact on the solved pose of this frame
      if (act.t >= act.clip.dur && this.act === act) {
        this.act = null;
        if (act.owner && this.owner === act.owner) this.owner = null;
        if (this.lastStrike && this.lastStrike.end === Infinity) this.lastStrike.end = this.clock;
      }
    }
    p.punchT = act ? Math.max(0.001, (act.clip.dur - act.t) / ts) : 0;
    return this.wArm;
  }

  // remove last frame's additive spring offsets before blending again
  _unadd(S) {
    S.torso.quaternion.multiply(_q1.copy(this.addT).invert());
    S.head.quaternion.multiply(_q1.copy(this.addH).invert());
    this.addT.identity(); this.addH.identity();
  }

  _releaseLocks() { this.locks.left = this.locks.right = null; }

  // fire contact / step events whose key time was crossed this frame
  _events(A) {
    A.keys.forEach((K, i) => {
      if (A.fired.has(i) || A.t < K.t || (!K.hit && !K.fx && !K.lunge)) return;
      A.fired.add(i);
      if (K.lunge && A.lower) this._lunge(K.lunge);
      if (K.hit) this._contact(A, K.hit);
      if (K.fx === 'step' && this.p.grounded) { audio.footstep?.(); this.sp.ring.kick(3); }
      else if (K.fx) {
        if (K.fx === 'palm' || K.fx === 'dual') { this.sp.recoil.kick(K.fx === 'dual' ? 4 : 2.4); this.onPalm?.(K.fx, A); }
        this.p.onCombatFx?.(K.fx, A); this.onFx?.(K.fx, A);
      }
    });
  }

  // A combo step: push the body `d` metres along the facing (negative = a
  // recoil step back) and carry both planted feet with it, lead foot first,
  // each in a short arc, so the stance is re-set instead of skating.
  // A forward step stops a fist's length short of the target.
  _lunge(d) {
    const p = this.p;
    if (!p.grounded || p.jumping) return;
    const s = p.def?.stats?.scale || 1;
    let m = d * s;
    if (m > 0) { const T = this.targeter?.(); if (T) m = Math.min(m, Math.max(0, T.gap - 0.8 * s)); }
    if (Math.abs(m) < 0.02) return;
    const yaw = p.bodyYaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const v = m * LUNGE_GAIN;
    p.velocity.x += fx * v; p.velocity.z += fz * v;
    for (const key of ['left', 'right']) {
      const L = this.locks[key];
      if (!L) continue;
      const lead = (key === 'left') === (m > 0);
      L.step = { x0: L.pos.x, z0: L.pos.z, x1: L.pos.x + fx * m, z1: L.pos.z + fz * m, t: 0, delay: lead ? 0 : 0.07, dur: 0.17, h: 0.05 };
    }
  }

  _contact(A, hit) {
    const p = this.p, S = this.S;
    const s = p.def?.stats?.scale || 1;
    S.root.updateMatrixWorld(true);
    const tip = new THREE.Vector3();
    if (hit.limb === 'L' || hit.limb === 'R') {
      const arm = S.arms[hit.limb === 'L' ? 'left' : 'right'];
      arm.hand.getWorldPosition(tip);
      arm.wristRoll.getWorldPosition(_v1);
      arm.elbow.getWorldPosition(_v2);
      tip.addScaledVector(_v3.subVectors(_v1, _v2).normalize(), 0.07 * s);   // knuckles
    } else {
      const leg = S.legs[hit.limb === 'LL' ? 'left' : 'right'];
      leg.ankle.getWorldPosition(tip);
    }
    const yaw = p.bodyYaw;
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const at = tip.clone().addScaledVector(fwd, hit.reach * s);
    const n = p.onPunch?.(at, fwd.clone(), { kind: A.kind, side: A.side, power: hit.power, contact: tip.clone() }) || 0;
    this.stats.contacts++;
    this.stats.lastHit = { kind: A.kind, side: A.side, tip: tip.toArray().map((v) => +v.toFixed(3)), at: at.toArray().map((v) => +v.toFixed(3)), n };
    if (hit.power >= 2) {
      // finisher: a pressure wave off the knuckles, hit or miss
      p.fx?.ring?.(tip.clone(), new THREE.Color(1, 0.86, 0.62), 3.2 * s, 0.32);
      p.fx?.burst?.(tip.clone(), 18, { speed: 16, color: new THREE.Color(0.75, 0.9, 1), size: 1.1, lifetime: 0.3 });
      p.camKick = Math.min(1, (p.camKick || 0) + (n ? 1 : 0.4));
    }
    if (n) {
      A.stop = 0.055 + 0.03 * hit.power;                 // hit-stop
      p.shake = Math.min(1, (p.shake || 0) + 0.3 + 0.2 * hit.power);
      audio.impact?.(tip);
      audio.clank?.(0.3 * hit.power);
      p.fx?.sparks?.(tip.clone(), new THREE.Color(1, 0.8, 0.4));
      this.sp.recoil.kick(2.2 * hit.power);
      this.sp.ring.kick(10 * hit.power);
    } else {
      this.sp.recoil.kick(0.6 * hit.power);              // over-extension, no stop
      this.sp.ring.kick(3);
    }
  }

  // ------------------------------------------------------------- sampling --
  _sample(A, base, out) {
    const keys = A.keys, nK = keys.length;
    const val = (j, i) => (keys[j].from ? A.snap[i] : keys[j].base ? base[i] : keys[j].pose[i]);
    for (let i = 0; i < NCH; i++) {
      let t = clamp(A.t + LEAD[i], 0, A.clip.dur);
      if (A.hold && A.clip.holdAt != null) t = Math.min(t, A.clip.holdAt);   // the chain waits on a held key
      let j = 0;
      while (j < nK - 2 && t >= keys[j + 1].t) j++;
      const K0 = keys[j], K1 = keys[j + 1];
      const h = Math.max(1e-4, K1.t - K0.t);
      const u = clamp((t - K0.t) / h, 0, 1);
      const p0 = val(j, i), p1 = val(j + 1, i);
      if (K1.ease) { out[i] = p0 + (p1 - p0) * EASE[K1.ease](u); continue; }
      // monotone cubic Hermite (no overshoot, continuous velocity)
      const dPrev = j > 0 ? (p0 - val(j - 1, i)) / Math.max(1e-4, K0.t - keys[j - 1].t) : 0;
      const dCur = (p1 - p0) / h;
      const dNext = j + 2 < nK ? (val(j + 2, i) - p1) / Math.max(1e-4, keys[j + 2].t - K1.t) : 0;
      const tan = (a, b) => (a * b <= 0 ? 0 : (Math.sign(a) * Math.min(Math.abs(a + b) / 2, 3 * Math.min(Math.abs(a), Math.abs(b)))));
      const m0 = j === 0 ? 0 : tan(dPrev, dCur), m1 = j + 2 >= nK ? 0 : tan(dCur, dNext);
      const u2 = u * u, u3 = u2 * u;
      out[i] = (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * h * m1;
    }
    // per-strike variation: scale the hip/torso drive around the base pose
    // (weighted to 0 at both ends of the clip, so it never pops)
    if (A.gain !== 1) {
      const g = 1 + (A.gain - 1) * Math.sin(Math.PI * clamp(A.t / A.clip.dur, 0, 1));
      for (let i = 3; i < 9; i++) out[i] = base[i] + (out[i] - base[i]) * g;
    }
  }

  // ----------------------------------------------------------- body solve --
  _applyBody(dt, S, p) {
    const P = this.cur, root = S.root, sp = this.sp;
    const wU = this.wUp, wL = this.wLow, wK = this.wLock;
    const g = p.group;

    // root → world (rotation only from group/root; the group may sit in a lift)
    g.updateMatrix(); root.updateMatrix();
    _mRW.multiplyMatrices(g.matrix, root.matrix);
    if (g.parent && !g.parent.isScene) _mRW.premultiply(g.parent.matrixWorld);
    _mWR.copy(_mRW).invert();
    _qRW.copy(g.quaternion).multiply(root.quaternion);

    // ---- what the locomotion layer did to the legs (world ankle + foot) ----
    const pelvis = S.pelvis;
    pelvis.updateMatrix();
    const loco = {};
    for (const key of ['left', 'right']) {
      const Lg = S.legs[key];
      _m1.compose(Lg.hip.position, Lg.hip.quaternion, UNIT);
      _m2.compose(Lg.knee.position, Lg.knee.quaternion, UNIT);
      const ank = Lg.ankle.position.clone().applyMatrix4(_m2).applyMatrix4(_m1).applyMatrix4(pelvis.matrix);   // root space
      const q = pelvis.quaternion.clone().multiply(Lg.hip.quaternion).multiply(Lg.knee.quaternion).multiply(Lg.ankle.quaternion);
      loco[key] = { ank, q, hip: Lg.hip.quaternion.clone(), knee: Lg.knee.quaternion.clone(), ankleQ: Lg.ankle.quaternion.clone() };
      // world locks for planted feet during an action
      if (wK > 0.001 && this.act?.lower && !this.locks[key]) {
        // a foot caught mid-step is set down where it is (and never left
        // further than a short stance from its home under the hip)
        const sd0 = key === 'left' ? -1 : 1;
        const lb = ank.clone();
        const hx = sd0 * 0.115, rx = lb.x - hx, rz = lb.z, rr = Math.hypot(rx, rz), rMax = 0.28;
        if (rr > rMax) { lb.x = hx + rx * rMax / rr; lb.z = rz * rMax / rr; }
        lb.y = this.ankleH;
        const wpos = lb.applyMatrix4(_mRW);
        const wq = _qRW.clone().multiply(q);
        const f = _v1.copy(FWD).applyQuaternion(wq);
        this.locks[key] = { pos: wpos, yaw: Math.atan2(-f.x, -f.z) };
      }
    }
    if (wK < 0.002 && !this.act?.lower) this._releaseLocks();

    // ---- pelvis ----
    const rest = this.pelvisRest;
    const shove = _v3.set(sp.shoveX.x, 0, sp.shoveZ.x);
    if (wL > 0.001) {
      _v1.set(rest.x + P[C.px], rest.y + P[C.py], rest.z + P[C.pz]).add(shove);
      pelvis.position.lerp(_v1, wL);
      _q1.setFromEuler(_e.set(P[C.prx], P[C.pry], P[C.prz], 'XYZ'));
      pelvis.quaternion.slerp(_q1, wL);
    }
    pelvis.updateMatrix();

    // ---- legs: re-solve both with two-bone IK for the new pelvis ----
    if (wL > 0.001 && p.grounded) {
      const s = root.scale.x || 1;
      const tg = {};
      for (const key of ['left', 'right']) {
        const sd = key === 'left' ? -1 : 1, lk = key === 'left' ? 'LL' : 'RL';
        const lo = loco[key];
        // planted target: locomotion ankle, pulled to the world lock
        const ank = lo.ank.clone();
        const fq = lo.q.clone();
        const L = this.locks[key];
        if (L && L.step) {
          const st = L.step;
          st.t += dt;
          const u = clamp((st.t - st.delay) / st.dur, 0, 1), e = smooth(u);
          L.pos.x = st.x0 + (st.x1 - st.x0) * e; L.pos.z = st.z0 + (st.z1 - st.z0) * e;
          L.lift = Math.sin(Math.PI * u) * st.h;
          if (u >= 1) { L.step = null; L.lift = 0; }
        }
        if (L && wK > 0.001) {
          // the body can still be sliding to a stop: a foot left too far
          // behind or ahead skids along with it instead of over-stretching
          const lb = _v1.copy(L.pos).applyMatrix4(_mWR);
          const hx = sd * 0.115, rx = lb.x - hx, rz = lb.z, rr = Math.hypot(rx, rz), rMax = 0.3;
          if (rr > rMax) { lb.x = hx + rx * rMax / rr; lb.z = rz * rMax / rr; L.pos.copy(lb.applyMatrix4(_mRW)); }
          const yawW = L.yaw + (-sd) * P[C[lk + '.yaw']];
          const pitch = Math.min(0, P[C[lk + '.pitch']]);
          // rotate about the ball of the foot (heel lifts, heel swings)
          const ball = _v1.set(0, -this.ankleH * s, this.ballZ * s).applyAxisAngle(_v4.set(0, 1, 0), L.yaw).add(L.pos);
          const off = _v2.set(0, this.ankleH * s, -this.ballZ * s).applyAxisAngle(_v4.set(1, 0, 0), pitch).applyAxisAngle(_v4.set(0, 1, 0), yawW);
          const lockB = ball.add(off).applyMatrix4(_mWR);
          lockB.y += (L.lift || 0) + P[C.hop];   // step arc + the hop (root units)
          ank.lerp(lockB, wK);
          _q2.setFromEuler(_eY.set(pitch, yawW, 0, 'YXZ'));
          _q3.copy(_qRW).invert().multiply(_q2);            // foot in root space
          fq.slerp(_q3, wK);
        }
        // kicking leg: free ankle target in body space
        const kw = clamp(P[C[lk + '.kw']], 0, 1) * wK;
        let hint = null;
        if (kw > 0.001) {
          _v1.set(sd * P[C[lk + '.ax']], P[C[lk + '.ay']], P[C[lk + '.az']]);
          ank.lerp(_v1, kw);
          hint = new THREE.Vector3(sd * P[C[lk + '.kx']], P[C[lk + '.ky']], P[C[lk + '.kz']]).normalize();
        }
        tg[key] = { ank, fq, kw, hint, ankX: P[C[lk + '.ank']] };
      }
      // never ask a planted leg for more than it can reach: lower the pelvis
      const reach = (this.thigh + this.shin) * 0.995;
      let drop = 0;
      for (const key of ['left', 'right']) {
        const T = tg[key];
        if (T.kw > 0.5) continue;
        // a foot the gait has in the air (mid-step) is not a support
        if (loco[key].ank.y > this.ankleH + 0.035 && !(this.locks[key] && wK > 0.5)) continue;
        const hip = _v1.copy(S.legs[key].hip.position).applyMatrix4(pelvis.matrix);
        const dh = Math.hypot(hip.x - T.ank.x, hip.z - T.ank.z);
        drop = Math.max(drop, hip.y - T.ank.y - Math.sqrt(Math.max(0, reach * reach - dh * dh)));
      }
      if (drop > 0) { pelvis.position.y -= Math.min(drop, 0.06); pelvis.updateMatrix(); }   // past that the IK lets the heel rise
      _qP.copy(pelvis.quaternion);
      for (const key of ['left', 'right']) this._legIK(S.legs[key], tg[key], loco[key]);
    }

    // ---- torso / head (upper layer + additive springs) ----
    const torso = S.torso, head = S.head;
    if (wU > 0.001) {
      _q1.setFromEuler(_e.set(P[C.trx], P[C.try], P[C.trz], 'XYZ'));
      torso.quaternion.slerp(_q1, wU);
      // head stabilised toward the target against hips + torso
      const turn = P[C.pry] * wL + P[C.try];
      const hy = clamp(-turn * 0.85 + P[C.hry], -1.25, 1.25);
      const hx = -(P[C.prx] * wL + P[C.trx]) * 0.6 + P[C.hrx];
      const hz = -(P[C.prz] * wL + P[C.trz]) * 0.65 + P[C.hrz];
      _q1.setFromEuler(_e.set(hx, hy, hz, 'XYZ'));
      head.quaternion.slerp(_q1, wU);
    }
    const rec = sp.recoil.x, ring = sp.ring.x;
    // straining under a held power (charging, recoil): a fine tremor
    const tr = this.act?.holding ? (this.act.clip.shake || 0) * 0.011 : 0;
    const jx = tr ? (Math.random() - 0.5) * tr : 0, jz = tr ? (Math.random() - 0.5) * tr : 0;
    this.addT.setFromEuler(_e.set(sp.hitX.x * 0.12 + rec * 0.02 + ring * 0.0025 + jx, sp.hitY.x * 0.06, sp.hitZ.x * 0.1 + ring * 0.0015 + jz, 'XYZ'));
    this.addH.setFromEuler(_e.set(sp.headX.x * 0.08 - sp.hitX.x * 0.05, 0, sp.headZ.x * 0.07 - sp.hitZ.x * 0.04, 'XYZ'));
    torso.quaternion.multiply(this.addT);
    head.quaternion.multiply(this.addH);
    torso.updateMatrix();

    // ---- arms: two-bone IK toward the wrist targets ----
    _m1.multiplyMatrices(pelvis.matrix, torso.matrix);      // torso → root
    const toTorso = _m2.copy(_m1).invert();
    const qTorsoR = _q3.copy(pelvis.quaternion).multiply(torso.quaternion);
    for (const key of ['left', 'right']) {
      const w = this.wArm[key];
      if (w < 0.001) continue;
      const sd = key === 'left' ? -1 : 1, ak = key === 'left' ? 'L' : 'R';
      const o = C[ak + '.wx'];
      // sp 0: target in body space (aimed strikes); sp 1: chest space (the
      // guard and the hook ride the torso rotation, authored in the rest frame)
      const spc = clamp(P[o + 10], 0, 1);
      const tgt = _v1.set(sd * P[o], P[o + 1], P[o + 2]);
      // own-strike recoil: the fist gives a little on contact
      if (this.act?.side === key && !this.act.clip.kick) tgt.z += Math.max(0, rec) * 0.012;
      const tChest = _H.copy(tgt).sub(this.torsoOrigin);
      tgt.applyMatrix4(toTorso).lerp(tChest, spc);
      const pole = _v2.set(sd * P[o + 3], P[o + 4], P[o + 5]);
      const poleT = _v3.copy(pole).applyQuaternion(_q1.copy(qTorsoR).invert());
      pole.lerp(poleT, 1 - spc);
      const palm = _v4.set(sd * P[o + 6], P[o + 7], P[o + 8]);
      _X.copy(palm).applyQuaternion(qTorsoR);
      palm.lerp(_X, spc).normalize();
      this._armIK(S.arms[key], key, tgt, pole, palm, qTorsoR, w);
      handPose(S.arms[key], P[o + 9] > 1.5 ? 'repulsor' : P[o + 9] > 0.6 ? 'fist' : 'relaxed', w);
    }
  }

  // shoulder (3-DOF) + elbow hinge; target and pole in torso space
  _armIK(A, key, T, pole, palmB, qTorsoR, w) {
    const a = this.upper, b = this.fore;
    const Sp = A.shoulder.position;
    _D.subVectors(T, Sp);
    let d = _D.length();
    const dMax = Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(0.12));   // elbow never locks straight
    d = clamp(d, Math.abs(a - b) + 0.03, dMax);
    _D.normalize();
    // elbow position toward the pole
    _H.copy(pole).addScaledVector(_D, -pole.dot(_D));
    if (_H.lengthSq() < 1e-6) _H.set(0, -1, 0).addScaledVector(_D, _D.y);
    _H.normalize();
    const alpha = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
    const kappa = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
    const u = _v3.copy(_D).multiplyScalar(Math.cos(alpha)).addScaledVector(_H, Math.sin(alpha));   // upper-arm direction
    _Y.copy(u).negate();
    _Z.copy(_D).addScaledVector(u, -_D.dot(u));
    if (_Z.lengthSq() < 1e-8) _Z.copy(_H).negate();
    _Z.normalize().negate();                                 // bend goes toward -Z
    _X.crossVectors(_Y, _Z).normalize();
    _Z.crossVectors(_X, _Y);
    _basis.makeBasis(_X, _Y, _Z);
    _q1.setFromRotationMatrix(_basis);
    A.shoulder.quaternion.slerp(_q1, w);
    _q2.setFromAxisAngle(_v3.set(1, 0, 0), kappa);
    A.elbow.quaternion.slerp(_q2, w);
    // wrist straight (fist in line with the forearm); roll the palm toward palmB
    const qF = _q1.premultiply(qTorsoR).multiply(_q2);      // forearm in root space
    const n = palmB.clone().applyQuaternion(qF.invert());
    let roll = 0;
    if (n.x * n.x + n.z * n.z > 1e-4) roll = Math.atan2(-n.z, n.x) - this.palm0[key];
    roll = Math.atan2(Math.sin(roll), Math.cos(roll));
    _q2.setFromAxisAngle(_v3.set(0, 1, 0), roll);
    A.wristRoll.quaternion.slerp(_q2, w);
    A.wrist.quaternion.slerp(ID, w);
  }

  // two-bone leg IK (pelvis space), same construction as armor/gait.js
  _legIK(Lg, T, lo) {
    const a = this.thigh, b = this.shin;
    const pelvis = this.S.pelvis;
    const hip = Lg.hip.position;
    _m1.copy(pelvis.matrix).invert();
    _D.copy(T.ank).applyMatrix4(_m1).sub(hip);
    let d = _D.length();
    d = clamp(d, Math.abs(a - b) + 0.02, (a + b) * 0.9995);
    _D.normalize();
    // foot in pelvis space; the knee points where the foot points
    _q2.copy(_qP).invert().multiply(T.fq);
    _H.copy(FWD).applyQuaternion(_q2); _H.y = 0;
    if (_H.lengthSq() < 1e-4) _H.copy(FWD);
    _H.normalize();
    if (T.hint) {
      _v4.copy(T.hint).applyQuaternion(_q1.copy(_qP).invert());
      _H.lerp(_v4, T.kw).normalize();
    }
    _X.crossVectors(_D, _H);
    if (_X.lengthSq() < 1e-6) _X.set(1, 0, 0);
    _X.normalize();
    const alpha = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
    const kappa = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
    _Y.copy(_D).applyAxisAngle(_X, alpha).negate();
    _Z.crossVectors(_X, _Y).normalize();
    _basis.makeBasis(_X, _Y, _Z);
    _q3.setFromRotationMatrix(_basis);
    Lg.hip.quaternion.copy(_q3);
    _q1.setFromAxisAngle(_v3.set(1, 0, 0), -kappa);
    Lg.knee.quaternion.copy(_q1);
    // ankle: planted → match the foot; kicking → the clip's ankle angle
    _q1.copy(_q3).multiply(Lg.knee.quaternion).invert().multiply(_q2);
    _e.setFromQuaternion(_q1, 'XYZ');
    _e.set(clamp(_e.x, -0.95, 0.75), clamp(_e.y, -0.4, 0.4), clamp(_e.z, -0.3, 0.3), 'XYZ');
    _q1.setFromEuler(_e);
    if (T.kw > 0.001) _q1.slerp(_q2.setFromEuler(_e.set(T.ankX, 0, 0, 'XYZ')), T.kw);
    Lg.ankle.quaternion.copy(_q1);
  }
}

export { CLIPS, STANCE, POSES, C as CHANNELS };

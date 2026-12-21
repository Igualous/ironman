import * as THREE from 'three';
import { LANDMARKS } from './anatomy.js';

// ---------------------------------------------------------------------------
// Hulk animation: poses are flat float arrays (57 channels) so clips can be
// blended / cross-faded cheaply; bones are posed from them every frame:
//   * spine / neck / head / arms: forward kinematics (radians),
//   * legs: two-bone IK toward foot targets given in model space (offsets
//     from the rest ankle), knees bend toward a forward pole, feet stay level,
//   * fingers curl from one "fist" scalar per hand (negative = splayed claw),
//   * face: jaw open, brow frown, upper-lip snarl (bones), plus head look-at.
//
// Axis conventions of this rig (model faces +z, +x = character's left),
// measured in dev/hulk.html:
//   spine/chest/neck/head  +x = bend forward
//   arms (both sides)      -x = swing forward, +z = raise outward, y = twist
//   forearm                -x = flex the elbow
//   foot offsets           x outward, y up, z forward
// Right-side blocks use the same (mirrored) convention as the left.
// ---------------------------------------------------------------------------
const CH = {};
let n = 0;
const ch = (name, size) => { CH[name] = n; n += size; };
ch('hipsPos', 3); ch('hipsRot', 3);
for (const b of ['spine', 'chest', 'neck', 'head']) ch(b, 3);
for (const s of ['L', 'R']) { for (const b of ['clav', 'up', 'fore', 'hand']) ch(`${b}${s}`, 3); ch(`fist${s}`, 1); ch(`thumb${s}`, 1); }
for (const s of ['L', 'R']) { ch(`foot${s}`, 3); ch(`pitch${s}`, 1); ch(`toe${s}`, 1); }
ch('face', 3);
export const NCH = n;

// build a pose array from a readable object
export function P(o = {}) {
  const a = new Float32Array(NCH);
  const set = (k, v, size) => { if (v === undefined) return; if (size === 1) a[CH[k]] = v; else for (let i = 0; i < size; i++) a[CH[k] + i] = v[i] || 0; };
  if (o.hips) {
    const h = o.hips;
    set('hipsPos', [h.x || 0, h.y || 0, h.z || 0], 3);
    set('hipsRot', [h.rx || 0, h.ry || 0, h.rz || 0], 3);
  }
  for (const b of ['spine', 'chest', 'neck', 'head']) set(b, o[b], 3);
  for (const s of ['L', 'R']) {
    const A = o['arm' + s] || o.arms;
    if (A) {
      for (const b of ['clav', 'up', 'fore', 'hand']) set(`${b}${s}`, A[b], 3);
      set(`fist${s}`, A.fist ?? 0, 1);
      set(`thumb${s}`, A.thumb ?? A.fist ?? 0, 1);
    }
    const L = o['leg' + s] || o.legs;
    if (L) { set(`foot${s}`, L.foot, 3); set(`pitch${s}`, L.pitch ?? 0, 1); set(`toe${s}`, L.toe ?? 0, 1); }
  }
  if (o.face) set('face', [o.face.jaw || 0, o.face.brow || 0, o.face.snarl || 0], 3);
  return a;
}

// swap left/right (attacks are authored for the right arm)
export function mirror(a) {
  const b = new Float32Array(a);
  const swap = (k, size) => { for (let i = 0; i < size; i++) { b[CH[k + 'L'] + i] = a[CH[k + 'R'] + i]; b[CH[k + 'R'] + i] = a[CH[k + 'L'] + i]; } };
  for (const k of ['clav', 'up', 'fore', 'hand', 'foot']) swap(k, 3);
  for (const k of ['fist', 'thumb', 'pitch', 'toe']) swap(k, 1);
  b[CH.hipsPos] = -a[CH.hipsPos];
  for (const k of ['hipsRot', 'spine', 'chest', 'neck', 'head']) { b[CH[k] + 1] = -a[CH[k] + 1]; b[CH[k] + 2] = -a[CH[k] + 2]; }
  return b;
}

export function lerpPose(a, b, t, out) {
  for (let i = 0; i < NCH; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

const ease = (t) => t * t * (3 - 2 * t);

// keyframed clip: keys = [[time, pose, easing?], ...]
export class Clip {
  constructor(name, keys, { loop = false } = {}) {
    this.name = name;
    this.keys = keys;
    this.loop = loop;
    this.duration = keys[keys.length - 1][0];
  }
  sample(t, out) {
    const K = this.keys;
    if (this.loop) t = ((t % this.duration) + this.duration) % this.duration;
    if (t <= K[0][0]) return out.set(K[0][1]), out;
    for (let i = 1; i < K.length; i++) {
      if (t <= K[i][0]) {
        const a = K[i - 1], b = K[i];
        let u = (t - a[0]) / Math.max(1e-4, b[0] - a[0]);
        const e = b[2] || 'smooth';
        u = e === 'linear' ? u : e === 'in' ? u * u : e === 'out' ? 1 - (1 - u) * (1 - u) : e === 'snap' ? 1 - (1 - u) ** 4 : ease(u);
        return lerpPose(a[1], b[1], u, out);
      }
    }
    out.set(K[K.length - 1][1]);
    return out;
  }
}

// ------------------------------------------------------------------ poses
const G = { up: [-0.2, 0, 0.12], fore: [-0.55, 0, 0], fist: 0.8 };
export const POSES = {
  rest: P({}),
  idle: P({ hips: { y: -0.16, rx: 0.12 }, spine: [0.12, 0, 0], chest: [0.08, 0, 0], neck: [-0.02, 0, 0], head: [-0.12, 0, 0],
    arms: { ...G }, legL: { foot: [0.08, 0, 0.14] }, legR: { foot: [0.08, 0, -0.14] }, face: { brow: 0.6, snarl: 0.2, jaw: 0.04 } }),
  idle2: P({ hips: { y: -0.22, rx: 0.16, ry: 0.06 }, spine: [0.16, 0.04, 0], chest: [0.1, 0.05, 0], head: [-0.2, -0.08, 0],
    armL: { up: [-0.3, 0.1, 0.2], fore: [-0.75, 0, 0], fist: 1 }, armR: { up: [-0.12, 0, 0.18], fore: [-0.45, 0, 0], fist: 0.9 },
    legL: { foot: [0.1, 0, 0.12] }, legR: { foot: [0.1, 0, -0.16] }, face: { brow: 0.9, snarl: 0.45, jaw: 0.12 } }),
  crouch: P({ hips: { y: -0.78, z: -0.12, rx: 0.42 }, spine: [0.35, 0, 0], chest: [0.2, 0, 0], neck: [-0.1, 0, 0], head: [-0.45, 0, 0],
    arms: { up: [0.65, 0, 0.3], fore: [-0.35, 0, 0], fist: 1 }, legs: { foot: [0.13, 0, 0.06] }, face: { brow: 1, jaw: 0.12, snarl: 0.6 } }),
  launch: P({ hips: { y: 0.06, rx: 0.2 }, spine: [0.08, 0, 0], chest: [-0.12, 0, 0], head: [-0.25, 0, 0],
    arms: { up: [-2.3, 0, 0.35], fore: [-0.3, 0, 0], fist: 1 }, legs: { foot: [0.05, 0.02, -0.3], pitch: 0.7 }, face: { brow: 1, jaw: 0.75, snarl: 0.9 } }),
  airRise: P({ hips: { rx: 0.18 }, spine: [0.12, 0, 0], chest: [0.02, 0, 0], head: [-0.2, 0, 0],
    arms: { up: [-1.0, 0, 0.95], fore: [-0.65, 0, 0], fist: 0.6 }, legL: { foot: [0.06, 0.6, 0.25] }, legR: { foot: [0.06, 0.3, -0.35], pitch: 0.5 },
    face: { brow: 0.8, jaw: 0.25, snarl: 0.5 } }),
  airFall: P({ hips: { rx: 0.25 }, spine: [0.22, 0, 0], chest: [0.08, 0, 0], head: [-0.4, 0, 0],
    arms: { up: [-0.5, 0, 1.25], fore: [-0.9, 0, 0], fist: 0.85 }, legs: { foot: [0.12, 0.38, 0.18], pitch: -0.15 },
    face: { brow: 1, jaw: 0.3, snarl: 0.7 } }),
  land: P({ hips: { y: -1.02, z: -0.05, rx: 0.62 }, spine: [0.45, 0, 0], chest: [0.25, 0, 0], head: [-0.75, 0, 0],
    arms: { up: [-0.95, 0, 0.55], fore: [-0.3, 0, 0], fist: 0.45 }, legs: { foot: [0.2, 0, 0.1] }, face: { brow: 1, jaw: 0.55, snarl: 0.8 } }),
  landHeavy: P({ hips: { y: -1.3, z: -0.1, rx: 0.8 }, spine: [0.5, 0, 0], chest: [0.3, 0, 0], head: [-0.95, 0, 0],
    armR: { up: [-1.45, 0, 0.12], fore: [-0.08, 0, 0], fist: 1 }, armL: { up: [0.35, 0, 0.95], fore: [-0.6, 0, 0], fist: 0.9 },
    legL: { foot: [0.16, 0, 0.36] }, legR: { foot: [0.16, 0, -0.36], pitch: 0.4 }, face: { brow: 1, jaw: 0.6, snarl: 1 } }),
  roar: P({ hips: { y: -0.32, rx: -0.04 }, spine: [-0.12, 0, 0], chest: [-0.22, 0, 0], neck: [-0.1, 0, 0], head: [-0.38, 0, 0],
    arms: { up: [0.15, 0, 0.75], fore: [-1.45, 0.3, 0], fist: 1 }, legs: { foot: [0.2, 0, 0] }, face: { jaw: 1, brow: 1, snarl: 1 } }),
  hurt: P({ hips: { y: -0.3, z: -0.08, rx: -0.1, ry: 0.15 }, spine: [-0.15, 0.1, 0], chest: [-0.2, 0.15, 0], head: [-0.05, 0.3, 0.1],
    armL: { up: [-0.6, 0, 0.5], fore: [-1.6, 0, 0], fist: 0.9 }, armR: { up: [-0.2, 0, 0.6], fore: [-0.8, 0, 0], fist: 0.7 },
    legL: { foot: [0.12, 0, 0.1] }, legR: { foot: [0.12, 0, -0.2] }, face: { brow: 1, jaw: 0.5, snarl: 1 } }),
  nod: P({ hips: { y: -0.16, rx: 0.1 }, spine: [0.1, 0, 0], chest: [0.05, 0, 0], head: [0.25, 0, 0],
    armL: { up: [-0.25, 0, 0.75], fore: [-1.9, 0, 0], fist: 1 }, armR: { ...G }, legL: { foot: [0.08, 0, 0.1] }, legR: { foot: [0.08, 0, -0.12] },
    face: { brow: 0.5, snarl: 0.3, jaw: 0.1 } }),
};
const S = POSES;
// ---- attacks (authored for the RIGHT arm; mirror() for the left) ----
const lunge = { legL: { foot: [0.14, 0, 0.32] }, legR: { foot: [0.14, 0, -0.34], pitch: 0.35 } };
POSES.hookWind = P({ hips: { y: -0.35, rx: 0.15, ry: -0.35 }, spine: [0.15, -0.25, 0], chest: [0.05, -0.3, 0], head: [-0.2, 0.4, 0],
  armR: { up: [-0.25, 0, 1.45], fore: [-1.15, 0, 0], fist: 1 }, armL: { up: [-0.9, 0, 0.3], fore: [-1.7, 0, 0], fist: 1 },
  legL: { foot: [0.16, 0, 0.2] }, legR: { foot: [0.16, 0, -0.25] }, face: { brow: 1, snarl: 0.9, jaw: 0.15 } });
POSES.hookHit = P({ hips: { y: -0.45, rx: 0.25, ry: 0.45 }, spine: [0.2, 0.35, 0], chest: [0.1, 0.35, 0], head: [-0.25, -0.35, 0],
  armR: { up: [-1.55, -0.3, 0.75], fore: [-0.35, 0, 0], fist: 1 }, armL: { up: [0.3, 0, 0.6], fore: [-1.2, 0, 0], fist: 1 },
  ...lunge, face: { brow: 1, snarl: 1, jaw: 0.5 } });
POSES.hammerWind = P({ hips: { y: -0.2, rx: -0.05 }, spine: [-0.2, 0, 0], chest: [-0.22, 0, 0], head: [-0.15, 0, 0],
  arms: { up: [-2.85, 0, 0.22], fore: [-1.05, 0, 0], fist: 1 }, legs: { foot: [0.18, 0, 0.02] }, face: { brow: 1, snarl: 1, jaw: 0.7 } });
POSES.hammerHit = P({ hips: { y: -0.85, z: 0.05, rx: 0.6 }, spine: [0.55, 0, 0], chest: [0.3, 0, 0], head: [-0.7, 0, 0],
  arms: { up: [-0.85, 0, 0.12], fore: [-0.12, 0, 0], fist: 1 }, legs: { foot: [0.2, 0, 0.08] }, face: { brow: 1, snarl: 1, jaw: 0.9 } });
POSES.reach = P({ hips: { y: -0.3, rx: 0.2, ry: 0.2 }, spine: [0.2, 0.15, 0], chest: [0.05, 0.1, 0], head: [-0.3, -0.1, 0],
  armR: { up: [-1.95, 0, 0.3], fore: [-0.2, 0, 0], fist: -0.4, thumb: -0.2 }, armL: { up: [-0.4, 0, 0.5], fore: [-0.9, 0, 0], fist: 0.9 },
  ...lunge, face: { brow: 1, snarl: 0.8, jaw: 0.3 } });
POSES.liftHigh = P({ hips: { y: -0.1, rx: -0.08 }, spine: [-0.15, -0.1, 0], chest: [-0.2, -0.15, 0], head: [-0.4, 0.1, 0],
  armR: { up: [-2.95, 0, 0.2], fore: [-0.35, 0, 0], fist: 0.75 }, armL: { up: [-0.2, 0, 0.8], fore: [-1.0, 0, 0], fist: 1 },
  legs: { foot: [0.2, 0, 0] }, face: { brow: 1, snarl: 1, jaw: 0.6 } });
POSES.smash = P({ hips: { y: -0.95, z: 0.05, rx: 0.7 }, spine: [0.6, 0.1, 0], chest: [0.3, 0.1, 0], head: [-0.8, 0, 0],
  armR: { up: [-0.7, 0, 0.15], fore: [-0.08, 0, 0], fist: 0.75 }, armL: { up: [0.3, 0, 0.8], fore: [-0.8, 0, 0], fist: 1 },
  ...lunge, face: { brow: 1, snarl: 1, jaw: 1 } });
POSES.throwBack = P({ hips: { y: -0.35, rx: -0.05, ry: -0.5 }, spine: [-0.08, -0.35, 0], chest: [-0.15, -0.35, 0], head: [-0.25, 0.55, 0],
  armR: { up: [0.75, 0.2, 0.75], fore: [-1.2, 0, 0], fist: 0.75 }, armL: { up: [-1.3, 0, 0.35], fore: [-0.4, 0, 0], fist: 0.4 },
  legL: { foot: [0.16, 0, 0.28] }, legR: { foot: [0.16, 0, -0.3] }, face: { brow: 1, snarl: 1, jaw: 0.5 } });
POSES.throwRelease = P({ hips: { y: -0.45, rx: 0.3, ry: 0.5 }, spine: [0.3, 0.35, 0], chest: [0.15, 0.35, 0], head: [-0.4, -0.3, 0],
  armR: { up: [-2.2, -0.2, 0.35], fore: [-0.15, 0, 0], fist: -0.3, thumb: -0.2 }, armL: { up: [0.4, 0, 0.6], fore: [-1.0, 0, 0], fist: 1 },
  ...lunge, face: { brow: 1, snarl: 1, jaw: 1 } });
POSES.airPunchWind = P({ hips: { rx: 0.1, ry: -0.3 }, spine: [0.05, -0.25, 0], chest: [-0.05, -0.3, 0], head: [-0.4, 0.3, 0],
  armR: { up: [0.4, 0, 0.6], fore: [-1.9, 0, 0], fist: 1 }, armL: { up: [-1.5, 0, 0.5], fore: [-0.5, 0, 0], fist: 0.6 },
  legL: { foot: [0.06, 0.55, 0.25] }, legR: { foot: [0.06, 0.25, -0.35], pitch: 0.5 }, face: { brow: 1, snarl: 1, jaw: 0.3 } });
POSES.airPunchHit = P({ hips: { rx: 0.05, ry: 0.4 }, spine: [-0.05, 0.3, 0], chest: [-0.12, 0.35, 0], head: [-0.5, -0.25, 0],
  armR: { up: [-2.55, 0, 0.2], fore: [-0.05, 0, 0], fist: 1 }, armL: { up: [0.5, 0, 0.7], fore: [-1.2, 0, 0], fist: 1 },
  legL: { foot: [0.06, 0.2, -0.3], pitch: 0.4 }, legR: { foot: [0.06, 0.5, 0.2] }, face: { brow: 1, snarl: 1, jaw: 0.9 } });
POSES.slamWind = P({ hips: { y: -0.1, rx: -0.1 }, spine: [-0.15, 0, 0], chest: [-0.25, 0, 0], head: [-0.2, 0, 0],
  arms: { up: [-2.7, 0, 0.5], fore: [-0.9, 0, 0], fist: 1 }, legs: { foot: [0.1, 0.45, 0.1] }, face: { brow: 1, snarl: 1, jaw: 0.8 } });
POSES.groundPound = P({ hips: { y: -1.3, z: -0.05, rx: 0.85 }, spine: [0.6, 0, 0], chest: [0.35, 0, 0], head: [-0.95, 0, 0],
  arms: { up: [-1.45, 0, 0.32], fore: [-0.1, 0, 0], fist: 1 }, legs: { foot: [0.22, 0, 0.05] }, face: { brow: 1, snarl: 1, jaw: 1 } });

const C = (name, keys, o) => new Clip(name, keys.map(([t, p, e]) => [t, typeof p === 'string' ? S[p] : p, e]), o);
// impact time (seconds into the clip) is stored as clip.hit
function clip(name, keys, hit, o) { const c = C(name, keys, o); c.hit = hit; return c; }
export const CLIPS = {
  idle: C('idle', [[0, 'idle'], [1.6, 'idle2'], [3.2, 'idle']], { loop: true }),
  crouch: C('crouch', [[0, 'idle'], [0.42, 'crouch', 'out']]),
  launch: C('launch', [[0, 'crouch'], [0.14, 'launch', 'snap']]),
  land: clip('land', [[0, 'airFall'], [0.09, 'land', 'out'], [0.5, 'land'], [1.05, 'idle']], 0.05),
  landHeavy: clip('landHeavy', [[0, 'airFall'], [0.08, 'landHeavy', 'out'], [0.85, 'landHeavy'], [1.6, 'idle']], 0.05),
  roar: C('roar', [[0, 'idle'], [0.35, 'roar', 'out'], [2.1, 'roar'], [2.6, 'idle']]),
  hurt: C('hurt', [[0, 'idle'], [0.08, 'hurt', 'snap'], [0.45, 'hurt'], [0.9, 'idle']]),
  nod: C('nod', [[0, 'idle'], [0.3, 'nod'], [0.55, 'idle'], [0.8, 'nod'], [1.4, 'idle']]),
  // D: wide lateral hook
  hook: clip('hook', [[0, 'idle'], [0.32, 'hookWind', 'out'], [0.46, 'hookHit', 'snap'], [0.85, 'hookHit'], [1.35, 'idle']], 0.42),
  // C: two-handed hammer blow
  hammer: clip('hammer', [[0, 'idle'], [0.45, 'hammerWind', 'out'], [0.62, 'hammerHit', 'in'], [1.15, 'hammerHit'], [1.75, 'idle']], 0.6),
  // B: grab, lift and smash into the ground / roof
  smash: clip('smash', [[0, 'idle'], [0.3, 'reach', 'out'], [0.75, 'liftHigh'], [0.95, 'liftHigh'], [1.12, 'smash', 'in'], [1.6, 'smash'], [2.15, 'idle']], 1.1),
  // F: grab and throw
  throw: clip('throw', [[0, 'idle'], [0.3, 'reach', 'out'], [0.85, 'throwBack'], [1.05, 'throwRelease', 'snap'], [1.45, 'throwRelease'], [2.0, 'idle']], 1.0),
  // A: aerial punch (played while airborne)
  airPunch: clip('airPunch', [[0, 'airRise'], [0.25, 'airPunchWind', 'out'], [0.37, 'airPunchHit', 'snap'], [0.8, 'airPunchHit'], [1.2, 'airFall']], 0.34),
  // E: overhead dive into a group (played on the way down)
  slamAir: C('slamAir', [[0, 'airRise'], [0.4, 'slamWind', 'out']]),
  slamLand: clip('slamLand', [[0, 'slamWind'], [0.07, 'groundPound', 'snap'], [0.9, 'groundPound'], [1.7, 'idle']], 0.05),
};
CLIPS.grab = CLIPS.smash;

// ------------------------------------------------------------------ runtime
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const CURL = [1.35, 1.65, 1.15];

export class HulkAnimator {
  constructor(model) {
    this.m = model;
    this.B = model.bones;
    this.pose = new Float32Array(NCH);
    this.base = new Float32Array(NCH);
    this.snap = new Float32Array(NCH);
    this.tmp = new Float32Array(NCH);
    this.cur = null;
    this.t = 0;
    this.speed = 1;
    this.fade = 0; this.fadeT = 0;
    this.airMix = 0;           // 0 ground clip, 1 air pose (from vertical speed)
    this.airVy = 0;
    this.look = null;          // model-space target for the head
    this.lookW = 0;
    this.breath = 0;
    this.extra = { jaw: 0, brow: 0, snarl: 0, flinch: 0, lean: 0 };
    this.time = 0;
    // leg geometry (model space, rest)
    const L = LANDMARKS;
    this.leg = {
      hip: new THREE.Vector3(...L.hip), knee: new THREE.Vector3(...L.knee), ankle: new THREE.Vector3(...L.ankle),
    };
    this.L1 = this.leg.knee.distanceTo(this.leg.hip);
    this.L2 = this.leg.ankle.distanceTo(this.leg.knee);
    this.d0 = this.leg.knee.clone().sub(this.leg.hip).normalize();
    this.s0 = this.leg.ankle.clone().sub(this.leg.knee).normalize();
    this.play('idle', 0);
  }

  play(name, fade = 0.18, speed = 1, side = 1) {
    const c = typeof name === 'string' ? CLIPS[name] : name;
    this.snap.set(this.pose);
    this.cur = c;
    this.side = side;
    this.t = 0;
    this.speed = speed;
    this.fade = fade;
    this.fadeT = 0;
    return c;
  }

  get done() { return !this.cur.loop && this.t >= this.cur.duration; }

  update(dt) {
    this.time += dt;
    this.t += dt * this.speed;
    const c = this.cur;
    c.sample(this.t, this.base);
    if (this.side < 0) this.base.set(mirror(this.base));
    // airborne: blend toward rise / fall poses by vertical speed
    if (this.airMix > 0.001) {
      const k = THREE.MathUtils.clamp(0.5 - this.airVy / 30, 0, 1);
      lerpPose(POSES.airRise, POSES.airFall, ease(k), this.tmp);
      // limbs drift a little in the air (balance)
      const w = Math.sin(this.time * 3.1) * 0.12;
      this.tmp[CH.upL] += w; this.tmp[CH.upR] -= w;
      this.tmp[CH.upL + 2] += Math.sin(this.time * 2.3) * 0.08;
      this.tmp[CH.upR + 2] += Math.cos(this.time * 2.1) * 0.08;
      lerpPose(this.base, this.tmp, this.airMix, this.base);
    }
    if (this.fadeT < this.fade) {
      this.fadeT += dt;
      lerpPose(this.snap, this.base, ease(Math.min(1, this.fadeT / this.fade)), this.pose);
    } else this.pose.set(this.base);
    // breathing + flinch / lean overlays
    const P = this.pose;
    this.breath += dt * (1.1 + this.extra.lean * 0.8);
    const br = Math.sin(this.breath * 1.6);
    P[CH.chest] -= br * 0.025;
    P[CH.clavL + 2] += br * 0.02; P[CH.clavR + 2] += br * 0.02;
    P[CH.hipsPos + 1] += br * 0.008;
    const f = this.extra.flinch;
    if (f > 0) { P[CH.chest] -= f * 0.25; P[CH.head] -= f * 0.3; P[CH.hipsPos + 2] -= f * 0.12; }
    P[CH.face] = Math.max(P[CH.face], this.extra.jaw);
    P[CH.face + 1] = Math.max(P[CH.face + 1], this.extra.brow);
    P[CH.face + 2] = Math.max(P[CH.face + 2], this.extra.snarl);
    this.apply();
  }

  // pose bones from this.pose
  apply() {
    const P = this.pose, B = this.B;
    const rot = (bone, i, sx = 1) => {
      bone.quaternion.setFromEuler(_e.set(P[i], P[i + 1] * sx, P[i + 2] * sx, 'YXZ'));
    };
    const hips = B.hips;
    hips.position.copy(hips.userData.rest).add(_v.set(P[CH.hipsPos], P[CH.hipsPos + 1], P[CH.hipsPos + 2]));
    rot(hips, CH.hipsRot);
    rot(B.spine, CH.spine); rot(B.chest, CH.chest); rot(B.neck, CH.neck);
    // head with look-at on top
    _e.set(P[CH.head], P[CH.head + 1], P[CH.head + 2], 'YXZ');
    B.head.quaternion.setFromEuler(_e);
    if (this.look && this.lookW > 0.01) this._lookAt();
    for (const [s, sx] of [['L', 1], ['R', -1]]) {
      rot(B['clav_' + s], CH['clav' + s], sx);
      rot(B['upper_' + s], CH['up' + s], sx);
      rot(B['fore_' + s], CH['fore' + s], sx);
      rot(B['hand_' + s], CH['hand' + s], sx);
      // fingers: curl about the hinge (z), slight converge when clenched
      const fist = P[CH['fist' + s]];
      for (let f = 0; f < 4; f++) {
        for (let j = 0; j < 3; j++) {
          const a = fist * CURL[j] * (fist < 0 ? 0.25 : 1) * (1 + (f - 1.5) * 0.04);
          const spread = j === 0 ? (fist < 0 ? -fist * (f - 1.5) * 0.18 : 0) : 0;
          B[`${FINGERS[f]}${j}_${s}`].quaternion.setFromEuler(_e.set(spread, 0, -a * sx, 'XYZ'));
        }
      }
      const th = P[CH['thumb' + s]];
      B['thumb0_' + s].quaternion.setFromEuler(_e.set(-th * 0.4, -th * 0.5 * sx, -th * 0.3 * sx, 'XYZ'));
      B['thumb1_' + s].quaternion.setFromEuler(_e.set(0, -th * 0.6 * sx, -th * 0.5 * sx, 'XYZ'));
      B['thumb2_' + s].quaternion.setFromEuler(_e.set(0, -th * 0.7 * sx, -th * 0.4 * sx, 'XYZ'));
    }
    // face
    B.jaw.quaternion.setFromAxisAngle(_v.set(1, 0, 0), P[CH.face] * 0.42);
    B.brow.position.copy(B.brow.userData.rest).add(_v.set(0, -0.011 * P[CH.face + 1], 0.003 * P[CH.face + 1]));
    B.lip.position.copy(B.lip.userData.rest).add(_v.set(0, 0.009 * P[CH.face + 2], -0.002 * P[CH.face + 2]));
    // legs (IK in model space)
    hips.updateMatrix();
    for (const [s, sx] of [['L', 1], ['R', -1]]) this._leg(s, sx);
  }

  _leg(s, sx) {
    const P = this.pose, B = this.B;
    const hips = B.hips;
    // hip joint in model space
    const hj = _v.copy(B['thigh_' + s].position).applyMatrix4(hips.matrix);
    const rest = this.leg.ankle;
    const o = CH['foot' + s];
    const target = _v2.set(rest.x * sx + P[o] * sx, rest.y + P[o + 1], rest.z + P[o + 2]);
    const toT = _v3.copy(target).sub(hj);
    let D = toT.length();
    const maxD = (this.L1 + this.L2) * 0.999;
    if (D > maxD) { toT.multiplyScalar(maxD / D); D = maxD; }
    if (D < 0.2) { toT.setLength(0.2); D = 0.2; }
    const dir = toT.clone().divideScalar(D);
    const cosA = THREE.MathUtils.clamp((this.L1 * this.L1 + D * D - this.L2 * this.L2) / (2 * this.L1 * D), -1, 1);
    const sinA = Math.sqrt(1 - cosA * cosA);
    // pole: knees forward and a little outward, following the pelvis yaw
    const pole = _v4.set(0.18 * sx, 0, 1).applyQuaternion(hips.quaternion);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const knee = hj.clone().addScaledVector(dir, this.L1 * cosA).addScaledVector(pole, this.L1 * sinA);
    const thighDir = knee.clone().sub(hj).divideScalar(this.L1);
    const ankle = hj.clone().add(toT);
    const shinDir = ankle.sub(knee).divideScalar(this.L2);
    const d0 = _v.set(this.d0.x * sx, this.d0.y, this.d0.z);
    // world (model) thigh rotation -> local to hips
    _q.setFromUnitVectors(d0, thighDir);
    const Wt = _q2.copy(_q);
    B['thigh_' + s].quaternion.copy(hips.quaternion).invert().multiply(Wt);
    const s0 = _v.set(this.s0.x * sx, this.s0.y, this.s0.z);
    const local = shinDir.applyQuaternion(_q3.copy(Wt).invert());
    B['shin_' + s].quaternion.setFromUnitVectors(s0, local);
    // foot: level in model space (+ pitch), toes bend opposite
    const Ws = _q3.copy(Wt).multiply(B['shin_' + s].quaternion);
    _q.setFromAxisAngle(_v.set(1, 0, 0), P[CH['pitch' + s]]);
    B['foot_' + s].quaternion.copy(Ws).invert().multiply(_q);
    B['toe_' + s].quaternion.setFromAxisAngle(_v.set(1, 0, 0), -P[CH['pitch' + s]] * 0.8 + P[CH['toe' + s]]);
  }

  _lookAt() {
    // rotate neck + head toward this.look (model space), limited
    const B = this.B;
    this.m.root.updateMatrixWorld(true);
    const hp = B.head.getWorldPosition(_v);
    _m.copy(this.m.root.matrixWorld).invert();
    hp.applyMatrix4(_m);
    const d = _v2.copy(this.look).sub(hp);
    // current facing of the chest in model space
    const yaw = THREE.MathUtils.clamp(Math.atan2(d.x, d.z), -1.1, 1.1);
    const pitch = THREE.MathUtils.clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.6, 0.6);
    const w = this.lookW;
    _q.setFromEuler(_e.set(pitch * 0.5 * w, yaw * 0.45 * w, 0, 'YXZ'));
    B.neck.quaternion.multiply(_q);
    _q.setFromEuler(_e.set(pitch * 0.5 * w, yaw * 0.55 * w, 0, 'YXZ'));
    B.head.quaternion.premultiply(_q);
  }

  debugPose(name, t = 0, expr = null) {
    if (CLIPS[name]) { this.play(name, 0); this.update(t || 0.0001); } else { this.pose.set(POSES[name]); this.apply(); }
    if (expr) { this.pose[CH.face] = expr[0]; this.pose[CH.face + 1] = expr[1]; this.pose[CH.face + 2] = expr[2]; this.apply(); }
  }
}

// ---------------------------------------------------------------------------
// HULK anatomy: the body is described as a signed-distance field built from
// ~200 anatomical volumes (bone cores, muscle bellies, tendons, facial
// masses) that are smooth-blended into ONE continuous surface, plus carved
// grooves (linea alba, spine, mouth, sockets, nostrils). The mesher
// (mesher.js) polygonises it and derives skin weights, regions (skin, pants,
// hair, nails, eyes, teeth, mouth) and vein masks from the same primitives.
//
// Pure data + math (no three.js) so it also runs inside the build worker.
// Rest pose: ~3.85 m tall, facing +z, +x is the character's LEFT, feet on
// y = 0, arms in a relaxed A-pose. Every bone has an identity rest rotation,
// so a bone's local axes are the world axes of the rest pose.
// ---------------------------------------------------------------------------

export const REGION = { skin: 0, pants: 1, hair: 2, nail: 3, eye: 4, teeth: 5, mouth: 6, brow: 7, lip: 8 };

// ---- tiny vector helpers (arrays) ----
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));
const lerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const V = { add, sub, mul, dot, cross, len, norm, lerp3 };

// ---- value noise (deterministic, shared with the mesher) ----
function hash3(x, y, z) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise3(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux), l(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux), uy),
    l(l(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux), l(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux), uy),
    uz);
}
export const fbm3 = (x, y, z) => noise3(x, y, z) * 0.55 + noise3(x * 2.1 + 7.3, y * 2.1, z * 2.1) * 0.3 + noise3(x * 4.3, y * 4.3 + 3.1, z * 4.3) * 0.15;

// ---------------------------------------------------------------- skeleton
// [name, parent, restPosition]. Left side is +x; right side is mirrored.
const BONES_L = [];
const BONES = [
  ['root', null, [0, 0, 0]],
  ['hips', 'root', [0, 1.80, -0.02]],
  ['spine', 'hips', [0, 2.15, -0.02]],
  ['chest', 'spine', [0, 2.55, -0.03]],
  ['neck', 'chest', [0, 3.24, -0.06]],
  ['head', 'neck', [0, 3.46, 0.0]],
  ['jaw', 'head', [0, 3.53, 0.03]],
  ['brow', 'head', [0, 3.66, 0.12]],
  ['lip', 'head', [0, 3.52, 0.2]],
];

// arm landmarks (left)
const SH = [0.74, 3.0, -0.04];
const U1 = norm([0.375, -0.927, 0.03]);
const EL = add(SH, mul(U1, 0.78));
const U2 = norm([0.30, -0.951, 0.08]);
const WR = add(EL, mul(U2, 0.72));
const U3 = norm([0.251, -0.966, 0.06]);
const PALM_N = norm([-0.966, -0.251, 0]);          // palm faces the body
const BACK_N = mul(PALM_N, -1);
const FINGERS = [
  // name, knuckle offset along the hand, width offset (z), spread, lengths, base radius
  ['index', 0.21, 0.092, 0.13, [0.105, 0.07, 0.058], 0.041],
  ['middle', 0.218, 0.031, 0.04, [0.116, 0.076, 0.06], 0.043],
  ['ring', 0.21, -0.03, -0.05, [0.11, 0.071, 0.057], 0.04],
  ['pinky', 0.192, -0.086, -0.14, [0.088, 0.058, 0.05], 0.035],
];
const fingerDir = (spread) => norm(add(U3, [0, 0, spread]));
const knuckle = (f) => add(add(WR, mul(U3, f[1])), [0, 0, f[2]]);
const THUMB0 = add(add(WR, mul(U3, 0.05)), [-0.045, 0, 0.09]);
const THUMB_D = norm(add(mul(U3, 0.55), [-0.3, 0, 0.78]));
const THUMB_L = [0.105, 0.08, 0.066];

// leg landmarks (left)
const HIP = [0.30, 1.72, 0.0];
const KNEE = [0.35, 0.92, 0.05];
const ANK = [0.37, 0.17, -0.03];
const TOE = [0.385, 0.05, 0.29];

BONES_L.push(['clav', 'chest', [0.14, 3.12, 0.02]]);
BONES_L.push(['upper', 'clav', SH]);
BONES_L.push(['fore', 'upper', EL]);
BONES_L.push(['hand', 'fore', WR]);
for (const f of FINGERS) {
  const d = fingerDir(f[3]);
  let p = knuckle(f);
  for (let j = 0; j < 3; j++) {
    BONES_L.push([`${f[0]}${j}`, j === 0 ? 'hand' : `${f[0]}${j - 1}`, p]);
    p = add(p, mul(d, f[4][j]));
  }
}
{
  let p = THUMB0;
  for (let j = 0; j < 3; j++) {
    BONES_L.push([`thumb${j}`, j === 0 ? 'hand' : `thumb${j - 1}`, p]);
    p = add(p, mul(THUMB_D, THUMB_L[j]));
  }
}
BONES_L.push(['thigh', 'hips', HIP]);
BONES_L.push(['shin', 'thigh', KNEE]);
BONES_L.push(['foot', 'shin', ANK]);
BONES_L.push(['toe', 'foot', TOE]);

const MID = new Set(BONES.map((b) => b[0]));
for (const side of ['L', 'R']) {
  const s = side === 'L' ? 1 : -1;
  for (const [n, p, pos] of BONES_L) {
    BONES.push([`${n}_${side}`, MID.has(p) ? p : `${p}_${side}`, [pos[0] * s, pos[1], pos[2]]]);
  }
}
export const SKELETON = BONES.map(([name, parent, pos]) => ({ name, parent, pos }));
export const BONE_INDEX = Object.fromEntries(SKELETON.map((b, i) => [b.name, i]));

// extra landmarks the runtime needs (IK lengths, hand/fist points, head)
export const LANDMARKS = {
  hip: HIP, knee: KNEE, ankle: ANK, toe: TOE, shoulder: SH, elbow: EL, wrist: WR,
  palm: add(WR, mul(U3, 0.13)), knuckles: add(WR, mul(U3, 0.22)), headTop: [0, 3.83, 0.03],
  eye: [0.058, 3.635, 0.18], eyeR: 0.019, height: 3.85,
};

// ---------------------------------------------------------------- primitives
// Each primitive: { t: 'cap'|'ell'|'fn', op: 'add'|'sub', k: blend radius,
//   bone, region, vein, s: weight falloff, bb: [x0,y0,z0,x1,y1,z1], minH }
const PRIMS = [];
function bboxCap(a, b, r) {
  return [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r,
    Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r];
}
function cap(a, b, ra, rb, o = {}) {
  const ba = sub(b, a);
  PRIMS.push({ t: 'cap', a, b, ra, rb, ba, bb2: dot(ba, ba) || 1e-9, bb: bboxCap(a, b, Math.max(ra, rb)), ...defaults(o) });
}
// oriented ellipsoid: u = main axis, w hint; radii [ru, rv, rw]
function ell(c, r, u = [0, 1, 0], o = {}) {
  // with the default vertical axis, radii are given as plain (x, y, z)
  if (u[0] === 0 && u[1] === 1 && u[2] === 0 && !o.w) r = [r[1], r[0], r[2]];
  u = norm(u);
  let w = o.w ? norm(o.w) : (Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]);
  let v = norm(cross(w, u));
  w = norm(cross(u, v));
  const R = Math.max(r[0], r[1], r[2]);
  PRIMS.push({ t: 'ell', c, r, u, v, w, bb: [c[0] - R, c[1] - R, c[2] - R, c[0] + R, c[1] + R, c[2] + R], ...defaults(o) });
}
function fn(bb, f, o = {}) { PRIMS.push({ t: 'fn', f, bb, ...defaults(o) }); }
function defaults(o) {
  return { op: o.op || 'add', k: o.k ?? 0.04, bone: o.bone || 'chest', bone2: o.bone2 || null, region: o.region ?? REGION.skin,
    vein: o.vein || 0, s: o.s ?? 0.03, minH: o.minH || 0, side: o.side || 0, noW: !!o.noW, late: !!o.late };
}

// mirror helper: builds the left version (x as given) and the right (x negated)
function both(build) {
  for (const [S, sfx] of [[1, '_L'], [-1, '_R']]) {
    const X = (p) => [p[0] * S, p[1], p[2]];
    const B = (n) => n + sfx;
    build(X, B, S);
  }
}

// ======================= TORSO =======================
ell([0, 2.72, -0.03], [0.5, 0.5, 0.37], [0, 1, 0], { bone: 'chest', k: 0.06 });          // ribcage
ell([0, 2.95, 0.04], [0.42, 0.24, 0.3], [0, 1, 0], { bone: 'chest', k: 0.07 });           // upper chest
ell([0, 2.27, 0.0], [0.4, 0.4, 0.31], [0, 1, 0], { bone: 'spine', k: 0.08 });            // abdomen
ell([0, 1.88, -0.03], [0.45, 0.27, 0.32], [0, 1, 0], { bone: 'hips', k: 0.08 });          // pelvis
ell([0, 1.71, 0.14], [0.1, 0.1, 0.1], [0, 1, 0], { bone: 'hips', k: 0.06 });              // groin
// abdominal wall: four rows, flattened into the abdomen (a relief, not balls)
for (let j = 0; j < 4; j++) {
  const y = 2.5 - j * 0.155;
  const front = 0.31 * Math.sqrt(Math.max(0, 1 - ((y - 2.27) / 0.42) ** 2));
  both((X) => ell(X([0.088, y, front - 0.058]), [0.08, j === 3 ? 0.085 : 0.07, 0.068], [0, 1, 0], { bone: j < 1 ? 'chest' : 'spine', k: 0.05 }));
}
cap([0, 2.62, 0.36], [0, 1.95, 0.3], 0.011, 0.011, { op: 'sub', k: 0.03 });               // linea alba
cap([0, 2.05, -0.38], [0, 2.88, -0.41], 0.004, 0.004, { op: 'sub', k: 0.06 });           // spine furrow
ell([0, 2.97, -0.27], [0.34, 0.32, 0.14], [0, 1, 0], { bone: 'chest', k: 0.07 });          // mid traps / rhomboids
both((X, B) => {
  // chest
  ell(X([0.27, 2.89, 0.25]), [0.35, 0.2, 0.16], X([1, 0.32, -0.25]), { bone: 'chest', k: 0.06, vein: 0.25, w: [0, 0, 1] });
  ell(X([0.13, 2.76, 0.3]), [0.17, 0.12, 0.11], X([1, 0.15, 0]), { bone: 'chest', k: 0.05 });  // lower sternal pec
  // lats sweep from the waist to the armpit
  ell(X([0.38, 2.58, -0.15]), [0.43, 0.17, 0.22], X([0.34, 1, 0.02]), { bone: 'chest', k: 0.11 });
  ell(X([0.31, 2.2, 0.06]), [0.13, 0.22, 0.18], [0, 1, 0], { bone: 'spine', k: 0.08 });   // obliques
  if (false) for (let j = 0; j < 3; j++) ell(X([0.39 - j * 0.012, 2.63 - j * 0.09, 0.16 - j * 0.03]), [0.045, 0.028, 0.04], X([0.4, -0.3, 0.6]), { bone: 'chest', k: 0.045 }); // serratus
  cap(X([0.1, 2.0, -0.29]), X([0.1, 2.78, -0.31]), 0.1, 0.085, { bone: 'spine', k: 0.06 });  // erectors
  ell(X([0.19, 1.79, -0.24]), [0.21, 0.24, 0.17], [0, 1, 0], { bone: 'hips', k: 0.06 });     // glutes
  // trapezius: one sloped mass from the side of the neck down to the
  // deltoid and back over the shoulder blade (no ridge to the skull)
  ell(X([0.27, 3.16, -0.1]), [0.34, 0.15, 0.2], X([1, -0.42, -0.05]), { bone: 'chest', k: 0.11 });
  ell(X([0.2, 3.0, -0.24]), [0.26, 0.14, 0.12], X([0.6, -1, -0.15]), { bone: 'chest', k: 0.1 });
  // clavicle ridge
  ell(X([0.48, 3.04, -0.02]), [0.3, 0.17, 0.24], [1, 0, 0], { bone: B('clav'), k: 0.08, s: 0.03 });   // shoulder girdle
});

// ======================= NECK & HEAD =======================
cap([0, 3.1, -0.06], [0, 3.42, -0.055], 0.23, 0.125, { bone: 'neck', k: 0.07 });
both((X) => {
  cap(X([0.085, 3.4, -0.05]), X([0.04, 3.2, 0.14]), 0.04, 0.05, { bone: 'neck', k: 0.045, vein: 0.5 }); // sternocleidomastoid
});
const HEADO = { bone: 'head', k: 0.045, s: 0.012 };
ell([0, 3.64, 0.03], [0.146, 0.166, 0.176], [0, 1, 0], HEADO);                            // cranium
ell([0, 3.565, 0.09], [0.092, 0.125, 0.135], [0, 1, 0], { ...HEADO, k: 0.04 });            // face mass
ell([0, 3.525, 0.182], [0.064, 0.042, 0.056], [0, 1, 0], { ...HEADO, k: 0.035 });            // maxilla volume
ell([0, 3.508, 0.196], [0.04, 0.02, 0.026], [0, 1, 0], { ...HEADO, k: 0.025 });              // philtrum / upper-lip fill
ell([0, 3.372, 0.06], [0.09, 0.05, 0.09], [0, 1, 0], { bone: 'neck', k: 0.07, s: 0.012 });   // submandibular blend jaw -> neck
ell([0, 3.7, 0.115], [0.115, 0.06, 0.09], [0, 1, 0], { ...HEADO, k: 0.04 });                // broad forehead
const JAWO = { bone: 'jaw', k: 0.045, s: 0.01 };
ell([0, 3.46, 0.1], [0.082, 0.05, 0.108], [0, 1, 0], { ...JAWO, k: 0.04 });             // mandible body
ell([0, 3.405, 0.183], [0.066, 0.046, 0.042], [0, 1, 0], { ...JAWO, k: 0.04 });              // square chin
both((X) => {
  // jaw line: a firm bar from the angle under the ear to the chin
  cap(X([0.098, 3.49, 0.01]), X([0.05, 3.402, 0.177]), 0.027, 0.03, { ...JAWO, k: 0.04 });
});
ell([0, 3.425, 0.22], [0.038, 0.008, 0.014], [0, 1, 0], { op: 'sub', k: 0.025 });          // mentolabial groove
both((X) => {
  ell(X([0.1, 3.485, 0.0]), [0.022, 0.034, 0.034], X([0.2, 1, 0.5]), { ...JAWO, k: 0.02 }); // jaw angle (tight, under the ear)
  ell(X([0.094, 3.606, 0.15]), [0.046, 0.024, 0.036], X([1, 0.15, -0.35]), { ...HEADO, k: 0.03 });     // cheekbone (angular, high)
  ell(X([0.146, 3.6, 0.02]), [0.016, 0.043, 0.03], [0, 1, 0], { ...HEADO, k: 0.012 });  // ear
  ell(X([0.162, 3.598, 0.024]), [0.008, 0.024, 0.015], [0, 1, 0], { op: 'sub', k: 0.006 });  // concha
  ell(X([0.13, 3.67, 0.08]), [0.04, 0.05, 0.05], [0, 1, 0], { ...HEADO, vein: 0.5 });    // temple
  // eyes: carved sockets, eyeballs, heavy lids that narrow the eyes
  ell(X([0.058, 3.635, 0.208]), [0.033, 0.019, 0.03], [0, 1, 0], { op: 'sub', k: 0.012 });
  // (the eyeballs are real spheres added by the mesher: crisp lid edges)
  ell(X([0.058, 3.649, 0.188]), [0.037, 0.0145, 0.022], X([1, 0.18, 0]), { ...HEADO, k: 0.009, late: true });  // upper lid (heavy, narrows the eye)
  ell(X([0.058, 3.62, 0.189]), [0.034, 0.009, 0.02], [1, 0, 0], { ...HEADO, k: 0.009, late: true });      // lower lid
  // brow: heavy, slanting up and out (an angry set even at rest)
  ell(X([0.056, 3.68, 0.215]), [0.056, 0.026, 0.04], X([1, 0.12, -0.4]), { bone: 'brow', k: 0.035, s: 0.01 });
  ell(X([0.02, 3.668, 0.228]), [0.017, 0.02, 0.016], [0, 1, 0], { bone: 'brow', k: 0.02, s: 0.01 });   // procerus knot
  // nose wings + nostrils
  ell(X([0.036, 3.55, 0.228]), [0.024, 0.019, 0.02], [0, 1, 0], { ...HEADO, k: 0.012 });
  ell(X([0.02, 3.54, 0.24]), [0.009, 0.006, 0.01], [0, 1, 0], { op: 'sub', k: 0.006 });
  // nasolabial fold (soft, stops above the mouth corner)
  cap(X([0.046, 3.55, 0.232]), X([0.074, 3.478, 0.19]), 0.005, 0.005, { op: 'sub', k: 0.02 });
  ell(X([0.068, 3.482, 0.206]), [0.008, 0.01, 0.012], [0, 1, 0], { op: 'sub', k: 0.008 });   // mouth corner pit
});
// brow ridge: one heavy bar + glabella, driven by the brow bone (frown)
ell([0, 3.672, 0.206], [0.024, 0.022, 0.02], [0, 1, 0], { bone: 'brow', k: 0.03, s: 0.01 });
cap([0, 3.7, 0.218], [0, 3.656, 0.228], 0.004, 0.004, { op: 'sub', k: 0.012 });             // frown crease
both((X) => cap(X([0.03, 3.7, 0.214]), X([0.022, 3.662, 0.226]), 0.0025, 0.0025, { op: 'sub', k: 0.01 }));  // vertical frown lines
// nose: broad bridge and tip
cap([0, 3.655, 0.212], [0, 3.58, 0.242], 0.022, 0.03, { ...HEADO, k: 0.018 });
ell([0, 3.56, 0.243], [0.036, 0.022, 0.024], [0, 1, 0], { ...HEADO, k: 0.015 });
// lips + mouth: slit and an oral cavity (dark), upper lip on its own bone (snarl)
cap([-0.062, 3.486, 0.209], [0.062, 3.486, 0.209], 0.0095, 0.0095, { bone: 'lip', region: REGION.lip, k: 0.025, s: 0.008 });
cap([-0.056, 3.47, 0.207], [0.056, 3.47, 0.207], 0.0105, 0.0105, { bone: 'jaw', region: REGION.lip, k: 0.025, s: 0.008 });
ell([0, 3.478, 0.23], [0.066, 0.0032, 0.03], [0, 1, 0], { op: 'sub', k: 0.007 });
ell([0, 3.476, 0.152], [0.054, 0.011, 0.052], [0, 1, 0], { op: 'sub', k: 0.012 });
export const MOUTH_CAVITY = { c: [0, 3.476, 0.152], r: [0.054, 0.011, 0.052] };
// hair: a clumped cap above an irregular hairline
fn([-0.19, 3.48, -0.18, 0.19, 3.86, 0.25], (x, y, z) => {
  const dx = x / 0.168, dy = (y - 3.645) / 0.19, dz = (z - 0.025) / 0.196;
  const e = Math.sqrt(dx * dx + dy * dy + dz * dz);
  let d = (e - 1) * 0.17;
  d -= (noise3(x * 30, y * 30, z * 30) - 0.5) * 0.022 + (noise3(x * 70 + 3, y * 70, z * 70) - 0.5) * 0.008;
  // hairline: low on the back of the head, high and ragged on the forehead
  const sm = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const front = sm(0.08, 0.2, z);
  const line = 3.53 + sm(-0.13, -0.03, z) * 0.15 + front * 0.09 - Math.abs(x) * front * 0.12 + (noise3(x * 40, 0, z * 40) - 0.5) * 0.02;
  const cut = line - y;
  return Math.max(d, cut);
}, { bone: 'head', region: REGION.hair, k: 0.012, s: 0.01 });

// ======================= ARMS & HANDS =======================
both((X, B) => {
  const P = (p) => X(p);
  // deltoid cap: three heads wrapping the shoulder
  ell(P(add(SH, [0.11, -0.02, 0.0])), [0.27, 0.2, 0.22], X(U1), { bone: B('upper'), k: 0.06, vein: 0.25 });
  ell(P(add(SH, [0.05, -0.02, 0.15])), [0.21, 0.12, 0.12], X(U1), { bone: B('upper'), k: 0.05 });
  ell(P(add(SH, [0.06, -0.02, -0.17])), [0.21, 0.12, 0.13], X(U1), { bone: B('upper'), k: 0.05 });
  cap(P(SH), P(EL), 0.15, 0.105, { bone: B('upper'), k: 0.06 });                         // humerus core
  ell(P(add(add(SH, mul(U1, 0.43)), [0, 0, 0.1])), [0.26, 0.135, 0.14], X(U1), { bone: B('upper'), k: 0.045, vein: 0.85 }); // biceps
  ell(P(add(add(SH, mul(U1, 0.38)), [0.02, 0, -0.12])), [0.3, 0.14, 0.15], X(U1), { bone: B('upper'), k: 0.05, vein: 0.3 }); // triceps long
  ell(P(add(add(SH, mul(U1, 0.3)), [0.1, 0.0, -0.05])), [0.2, 0.1, 0.1], X(U1), { bone: B('upper'), k: 0.04 });            // triceps lateral
  ell(P(add(add(SH, mul(U1, 0.63)), [0.075, 0, 0.02])), [0.12, 0.075, 0.08], X(U1), { bone: B('upper'), k: 0.04, vein: 0.6 }); // brachialis
  ell(P(EL), [0.1, 0.1, 0.1], [0, 1, 0], { bone: B('fore'), bone2: B('upper'), k: 0.06 });                                  // elbow
  ell(P(add(EL, [0.01, 0, -0.1])), [0.05, 0.045, 0.04], [0, 1, 0], { bone: B('fore'), k: 0.04 });                         // olecranon
  cap(P(EL), P(WR), 0.12, 0.078, { bone: B('fore'), k: 0.06 });                                                         // forearm core
  ell(P(add(add(EL, mul(U2, 0.17)), [0.065, 0, 0.065])), [0.23, 0.11, 0.1], X(U2), { bone: B('fore'), k: 0.045, vein: 1 }); // brachioradialis
  ell(P(add(add(EL, mul(U2, 0.22)), [-0.07, 0, 0.03])), [0.25, 0.1, 0.1], X(U2), { bone: B('fore'), k: 0.045, vein: 1 });  // flexors
  ell(P(add(add(EL, mul(U2, 0.26)), [0.06, 0, -0.06])), [0.22, 0.085, 0.085], X(U2), { bone: B('fore'), k: 0.045, vein: 0.7 }); // extensors
  cap(P(sub(WR, mul(U2, 0.06))), P(add(WR, mul(U3, 0.03))), 0.082, 0.085, { bone: B('hand'), bone2: B('fore'), k: 0.03 }); // wrist
  // hand: broad palm + thenar pad, a knuckle ridge on the back
  ell(P(add(WR, mul(U3, 0.115))), [0.12, 0.128, 0.072], X(U3), { bone: B('hand'), k: 0.03, s: 0.015, w: X(PALM_N), vein: 0.6 });
  ell(P(add(add(WR, mul(U3, 0.085)), [-0.035, 0, 0.07])), [0.075, 0.055, 0.056], X(U3), { bone: B('hand'), k: 0.025, s: 0.015 });
  ell(P(add(add(WR, mul(U3, 0.15)), [-0.04, 0, -0.065])), [0.068, 0.05, 0.05], X(U3), { bone: B('hand'), k: 0.025, s: 0.015 }); // hypothenar
  cap(P(add(knuckle(FINGERS[0]), mul(BACK_N, 0.016))), P(add(knuckle(FINGERS[3]), mul(BACK_N, 0.016))), 0.046, 0.04, { bone: B('hand'), k: 0.02, s: 0.012 });
  for (const f of FINGERS) {
    const d = fingerDir(f[3]);
    let p = knuckle(f);
    const r0 = f[5];
    for (let j = 0; j < 3; j++) {
      const q = add(p, mul(d, f[4][j]));
      const ra = r0 * (1 - j * 0.1), rb = r0 * (0.92 - j * 0.1);
      cap(P(p), P(q), ra, rb, { bone: B(`${f[0]}${j}`), k: 0.012, s: 0.008 });
      if (j < 2) ell(P(q), [ra * 0.98, ra * 0.98, ra * 0.98], [0, 1, 0], { bone: B(`${f[0]}${j + 1}`), bone2: B(`${f[0]}${j}`), k: 0.01, s: 0.008 }); // knuckle
      if (j === 2) ell(P(add(add(q, mul(d, -0.022)), mul(BACK_N, rb * 0.78))), [0.028, 0.022, 0.008], X(d), { bone: B(`${f[0]}2`), region: REGION.nail, k: 0.004, s: 0.006, w: X(BACK_N) });
      p = q;
    }
  }
  {
    let p = THUMB0;
    const rs = [0.056, 0.045, 0.039];
    for (let j = 0; j < 3; j++) {
      const q = add(p, mul(THUMB_D, THUMB_L[j]));
      cap(P(p), P(q), rs[j], rs[j] * 0.9, { bone: B(`thumb${j}`), k: j === 0 ? 0.03 : 0.012, s: 0.01 });
      if (j === 2) ell(P(add(add(q, mul(THUMB_D, -0.022)), mul(norm(cross(THUMB_D, [0, 1, 0])), -rs[j] * 0.75))), [0.026, 0.022, 0.008], X(THUMB_D), { bone: B('thumb2'), region: REGION.nail, k: 0.004, s: 0.006 });
      p = q;
    }
  }
});

// ======================= LEGS & FEET =======================
both((X, B) => {
  const P = X;
  const TH = sub(KNEE, HIP), SN = sub(ANK, KNEE);
  const at = (a, d, t, o) => add(add(a, mul(d, t)), o);
  cap(P(HIP), P(KNEE), 0.25, 0.14, { bone: B('thigh'), k: 0.08 });
  ell(P(at(HIP, TH, 0.5, [0.125, 0, 0.03])), [0.34, 0.135, 0.15], X(TH), { bone: B('thigh'), k: 0.06, vein: 0.2 });   // vastus lateralis
  ell(P(at(HIP, TH, 0.42, [0, 0, 0.13])), [0.31, 0.12, 0.115], X(TH), { bone: B('thigh'), k: 0.06 });                 // rectus femoris
  ell(P(at(HIP, TH, 0.78, [-0.075, 0, 0.08])), [0.15, 0.105, 0.1], X(TH), { bone: B('thigh'), k: 0.05 });            // vastus medialis
  ell(P(at(HIP, TH, 0.3, [-0.12, 0, 0])), [0.3, 0.12, 0.13], X(TH), { bone: B('thigh'), bone2: 'hips', k: 0.07 });   // adductors
  ell(P(at(HIP, TH, 0.5, [0, 0, -0.13])), [0.33, 0.13, 0.12], X(TH), { bone: B('thigh'), k: 0.06 });                 // hamstrings
  ell(P(add(KNEE, [0, 0.02, 0.12])), [0.06, 0.07, 0.04], [0, 1, 0], { bone: B('shin'), k: 0.04 });                    // patella
  ell(P(KNEE), [0.13, 0.13, 0.13], [0, 1, 0], { bone: B('shin'), bone2: B('thigh'), k: 0.06 });                      // knee
  cap(P(KNEE), P(ANK), 0.17, 0.115, { bone: B('shin'), k: 0.06 });
  ell(P(at(KNEE, SN, 0.3, [0.1, 0, -0.04])), [0.2, 0.08, 0.09], X(SN), { bone: B('shin'), k: 0.06 });                   // peroneus / outer calf sweep
  ell(P(at(KNEE, SN, 0.28, [-0.06, 0, -0.11])), [0.23, 0.115, 0.125], X(SN), { bone: B('shin'), k: 0.06, vein: 0.35 });   // gastrocnemius medial
  ell(P(at(KNEE, SN, 0.24, [0.07, 0, -0.1])), [0.2, 0.1, 0.11], X(SN), { bone: B('shin'), k: 0.06, vein: 0.3 });        // gastrocnemius lateral
  ell(P(at(KNEE, SN, 0.52, [0, 0, -0.06])), [0.28, 0.125, 0.11], X(SN), { bone: B('shin'), k: 0.06 });                  // soleus
  ell(P(at(KNEE, SN, 0.36, [0.045, 0, 0.075])), [0.27, 0.065, 0.06], X(SN), { bone: B('shin'), k: 0.05 });              // tibialis
  cap(P(at(KNEE, SN, 0.68, [0, 0, -0.08])), P(add(ANK, [0, -0.02, -0.1])), 0.05, 0.042, { bone: B('shin'), bone2: B('foot'), k: 0.035 }); // achilles
  ell(P(add(ANK, [0.06, 0, 0])), [0.04, 0.04, 0.04], [0, 1, 0], { bone: B('foot'), bone2: B('shin'), k: 0.03 });       // malleoli
  ell(P(add(ANK, [-0.055, 0.012, 0])), [0.04, 0.04, 0.04], [0, 1, 0], { bone: B('foot'), bone2: B('shin'), k: 0.03 });
  // foot: big, flat and broad -- heel, arch, ball pad, five separated toes
  ell(P([0.37, 0.075, -0.15]), [0.09, 0.075, 0.1], [0, 1, 0], { bone: B('foot'), k: 0.035 });                // heel
  ell(P([0.38, 0.08, 0.06]), [0.12, 0.07, 0.21], [0, 1, 0], { bone: B('foot'), k: 0.045 });                  // arch / instep
  ell(P([0.385, 0.055, 0.25]), [0.135, 0.05, 0.08], [0, 1, 0], { bone: B('toe'), bone2: B('foot'), k: 0.035 }); // ball
  const toes = [[0.315, 0.05, 0.043, 0.13], [0.37, 0.042, 0.033, 0.11], [0.415, 0.038, 0.03, 0.1], [0.455, 0.034, 0.027, 0.088], [0.49, 0.03, 0.024, 0.072]];
  for (const [x, y, r, l] of toes) {
    const z0 = 0.3 - (x - 0.315) * 0.45;
    const tip = [x + (x - 0.39) * 0.08, y - 0.004, z0 + l];
    cap(P([x, y + 0.006, z0]), P(tip), r, r * 0.9, { bone: B('toe'), k: 0.008, s: 0.01 });
    ell(P(add(tip, [0, r * 0.62, -0.016])), [r * 0.72, r * 0.3, r * 0.6], [0, 1, 0], { bone: B('toe'), region: REGION.nail, k: 0.004, s: 0.006 });
  }
});
// flat soles
fn([-0.66, -0.3, -0.32, 0.66, 0.002, 0.62], (x, y) => y - 0.002, { op: 'sub', k: 0.012 });

export const PRIMITIVES = PRIMS;

// ---------------------------------------------------------------- pants
// Torn purple trousers: a field offset (thickness + folds) inside the pants
// region, ragged hems at different heights, rips that show the skin.
function legFrame(x, y, z) {
  const s = x >= 0 ? 1 : -1;
  // leg axis (rest pose) at this height
  const t = Math.max(0, Math.min(1, (HIP[1] - y) / (HIP[1] - ANK[1])));
  const ax = s * (HIP[0] + (ANK[0] - HIP[0]) * t);
  const az = HIP[2] + (ANK[2] - HIP[2]) * t;
  return { s, ang: Math.atan2(z - az, (x - ax) * s) };
}
// tears: side, angle around the leg (pi/2 = front), height, half-sizes (m)
const RIPS = [
  { s: 1, a: 1.45, y: 1.24, ru: 0.085, rv: 0.12 },      // left thigh, front
  { s: 1, a: -1.2, y: 1.42, ru: 0.06, rv: 0.08 },       // left thigh, back
  { s: -1, a: 1.7, y: 0.94, ru: 0.1, rv: 0.085 },       // right knee
  { s: -1, a: 0.35, y: 1.3, ru: 0.05, rv: 0.11 },       // right thigh, outer
];
export function pantsAt(x, y, z) {
  if (y > 2.15 || y < 0.3 || Math.abs(x) > 0.9) return 0;
  // waistband sits low, dipping at the front
  const waist = 2.0 - Math.max(0, z) * 0.12 + (noise3(x * 6, 0, z * 6) - 0.5) * 0.015;
  if (y > waist) return 0;
  const { s, ang } = legFrame(x, y, z);
  if (y < 1.6) {
    // torn hems: left leg mid-shin, right just below the knee, saw-tooth rips
    const base = s > 0 ? 0.6 : 0.74;
    const teeth = Math.abs(((ang * 2.2 + (s > 0 ? 0.3 : 1.7)) % 1 + 1) % 1 - 0.5) * 0.16;
    const hem = base + teeth + (noise3(ang * 2.5, s * 3, 1.7) - 0.5) * 0.14;
    if (y < hem) return 0;
  }
  // a few deliberate tears with ragged edges (skin shows through)
  for (const R of RIPS) {
    if (R.s !== s) continue;
    let da = ang - R.a;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    const u = da * 0.17 / R.ru, v = (y - R.y) / R.rv;
    const th = Math.atan2(v, u);
    const edge = 1 + (noise3(Math.cos(th) * 3 + R.y * 9, Math.sin(th) * 3, s * 5) - 0.5) * 0.7
      + Math.abs(((th * 7 / Math.PI) % 1 + 1) % 1 - 0.5) * 0.35;
    if (u * u + v * v < edge * edge) return -1;
  }
  // thickness + folds: horizontal creases, heavier behind the knees and at the crotch
  const fold = Math.sin(y * 52 + noise3(x * 5, y * 3, z * 5) * 7);
  const knee = Math.exp(-(((y - 0.95) / 0.16) ** 2)) * (z < 0.05 ? 1 : 0.4);
  const crotch = Math.exp(-(((y - 1.62) / 0.12) ** 2));
  const band = y > waist - 0.05 ? 0.009 : 0;
  return 0.017 + band + fold * (0.003 + knee * 0.006 + crotch * 0.004) + Math.max(0, fbm3(x * 4, y * 3, z * 4) - 0.45) * 0.03;
}

// ---------------------------------------------------------------- domains
// LOD0 uses fine patches for the head and hands; the body mesh is clipped
// where a patch takes over and the patch is shrunk slightly in the overlap
// so the two shells meet without z-fighting.
const ellipsoidDist = (c, r) => (x, y, z) => {
  const dx = (x - c[0]) / r[0], dy = (y - c[1]) / r[1], dz = (z - c[2]) / r[2];
  return (Math.sqrt(dx * dx + dy * dy + dz * dz) - 1) * Math.min(r[0], r[1], r[2]);
};
// the head patch ends along the jaw-neck crease (under the chin, behind the
// jaw angle) and climbs under the hair at the back, where the seam hides
const HEAD_ELL = ellipsoidDist([0, 3.6, 0.04], [0.27, 0.36, 0.27]);
const HEAD_PATCH = (x, y, z) => Math.max(HEAD_ELL(x, y, z), ((3.4 + (0.1 - z) * 1.4) - y) * 0.58);
function handPatch(S) {
  const c = [WR[0] * S, WR[1], WR[2]];
  const n = [-U2[0] * S, -U2[1], -U2[2]];          // toward the elbow
  const cut = add(c, mul(U2.map((v, i) => (i === 0 ? v * S : v)), -0.035));
  const hc = [(WR[0] + U3[0] * 0.18) * S, WR[1] + U3[1] * 0.18, WR[2] + U3[2] * 0.18];
  return (x, y, z) => Math.max(
    (x - cut[0]) * n[0] + (y - cut[1]) * n[1] + (z - cut[2]) * n[2],
    Math.hypot(x - hc[0], y - hc[1], z - hc[2]) - 0.42);
}
const HAND_L = handPatch(1), HAND_R = handPatch(-1);
const handBox = (S) => {
  const x0 = S > 0 ? 1.0 : -1.65, x1 = S > 0 ? 1.65 : -1.0;
  return [x0, 0.96, -0.3, x1, 1.86, 0.4];
};

export const LODS = [
  {
    name: 'lod0', teeth: true,
    domains: [
      { bb: [-1.65, -0.04, -0.56, 1.65, 3.88, 0.6], h: 0.021, clips: [HEAD_PATCH, HAND_L, HAND_R] },
      { bb: [-0.3, 3.2, -0.26, 0.3, 3.92, 0.33], h: 0.0078, patch: HEAD_PATCH },
      { bb: handBox(1), h: 0.0105, patch: HAND_L },
      { bb: handBox(-1), h: 0.0105, patch: HAND_R },
    ],
  },
  { name: 'lod1', teeth: true, domains: [{ bb: [-1.65, -0.04, -0.56, 1.65, 3.88, 0.6], h: 0.034 }] },
  { name: 'lod2', teeth: false, domains: [{ bb: [-1.65, -0.04, -0.56, 1.65, 3.88, 0.6], h: 0.075 }] },
];

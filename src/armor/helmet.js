import * as THREE from 'three';
import { profileSurface, profileMesh, mirrorX, lathe } from './geom.js';

// ---------------------------------------------------------------------------
// Articulated helmet.
//
// The head is one anatomical surface: an elliptic skull (stacked rings) plus
// a sculpted relief field for the face (brow ridge, recessed eye sockets,
// nose spine, cheekbones, hollow under the cheekbone, muzzle, squared chin,
// jaw-line edge). Plates are wrapped onto that surface, so the gold mask
// actually carries the nose and cheekbones instead of being a flat decal.
//
// The surface is partitioned (right half authored, left mirrored) into
// independent plates that share their seam lines; each plate is inset so
// neighbours leave a ~2.4 mm panel gap over the dark inner shell:
//
//   crown · rear · temple L/R · aural plate L/R + ear pod   (static shell)
//   faceplate (gold) + nose spine + eye frames + lenses      (face hinge)
//   cheek L/R                                                (cheek hinges)
//   jaw L/R                                                  (jaw hinges)
//   chin + mouth grille                                      (chin slide)
//
// Opening (rig.setHelmet, k 0..1): seams unlock, the chin drops, the jaw
// halves swing down/out on their ear pivots, the cheeks fan out, then the
// faceplate slides forward off its seat and rotates up over the crown on the
// temple hinge — revealing the inner shell, the HUD emitter and its ribs.
//
// Author space: plate outlines are [theta (rad), y (m), fillet] with theta = 0
// at the front, +theta toward +X (the suit faces -Z). x = theta * R0.
// ---------------------------------------------------------------------------
const R0 = 0.1;
const SEAM = 0.0012;

const g = (a, s) => Math.exp(-(a / s) * (a / s));
const g4 = (a, s) => { const q = (a / s) * (a / s); return Math.exp(-q * q); };
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// faceplate relief (metres along the outward normal): flat armour planes, not
// a human face. A low tent-shaped keel between the eyes (two inclined planes
// meeting on the centre line), a shallow optical recess, raised cheek planes,
// a projecting angular chin and a jaw-line edge. No nose tip, no mouth.
// soft |a| keeps the planes crisp but the normals continuous (no banding)
const sabs = (a, e = 0.035) => Math.sqrt(a * a + e * e) - e;
const tent = (a, w) => { const t = Math.max(0, 1 - sabs(a) / w); return t * t * (3 - 2 * t); };
// crisp tent: planar flanks meeting on a sharp (barely softened) crease
const crisp = (a, w) => Math.max(0, 1 - sabs(a, 0.008) / w);
function relief(th, y) {
  const a = Math.abs(th);
  if (a > 1.9) return 0;
  let r = 0;
  // brow ridge: a hard horizontal crease above the optics
  r += 0.0022 * crisp(y - 0.035, 0.018) * (1 - ss(0.5, 0.75, a)) * ss(0.0, 0.12, a);
  // nasal bridge: two flat planes meeting on the centre line, cut off square
  // ramps in below the brow and out above the seam: a low wedge, no bulb
  const keelBand = ss(0.026, -0.012, y) * (1 - ss(-0.04, -0.07, y));
  r += 0.0017 * crisp(th, 0.2) * keelBand;
  // cheek planes, inclined inward toward the keel
  const cheekBand = ss(0.03, 0.0, y) * (1 - ss(-0.05, -0.09, y));
  r += 0.0034 * tent(a - 0.55, 0.45) * cheekBand;
  // angular chin guard
  r += 0.0055 * crisp(y + 0.116, 0.03) * (1 - ss(0.35, 0.6, a));
  // jaw-line edge on the red jaw only
  r += 0.003 * g(y + 0.104, 0.011) * ss(0.8, 1.0, a) * (1 - ss(1.3, 1.5, a));
  r -= 0.0035 * g(y - 0.04, 0.03) * g(a - 1.25, 0.22);                 // temple flat
  return r;
}

export function headSurface() {
  const skull = profileSurface([
    { y: -0.14, rx: 0.03, rz: 0.044, cz: -0.044, sq: 2.6 },
    { y: -0.124, rx: 0.043, rz: 0.069, cz: -0.026, sq: 2.7 },
    { y: -0.097, rx: 0.062, rz: 0.088, cz: -0.013, sq: 2.6 },
    { y: -0.058, rx: 0.079, rz: 0.102, cz: -0.004, sq: 2.3 },
    { y: -0.012, rx: 0.091, rz: 0.11, cz: 0.003, sq: 2.1 },
    { y: 0.032, rx: 0.095, rz: 0.114, cz: 0.006, sq: 2.05 },
    { y: 0.07, rx: 0.093, rz: 0.112, cz: 0.009, sq: 2 },
    { y: 0.1, rx: 0.082, rz: 0.101, cz: 0.011, sq: 2 },
    { y: 0.122, rx: 0.062, rz: 0.081, cz: 0.012, sq: 2 },
    { y: 0.136, rx: 0.034, rz: 0.046, cz: 0.012, sq: 2 },
    { y: 0.1425, rx: 0.002, rz: 0.002, cz: 0.012, sq: 2 },
  ]);
  const surf = {
    yMin: skull.yMin, yMax: skull.yMax,
    ring: (y) => skull.ring(y),
    point(th, y, out) {
      skull.point(th, y, out);
      const rr = skull.ring(y);
      const nx = rr.rz * Math.sin(th), nz = -rr.rx * Math.cos(th);
      const l = Math.hypot(nx, nz) || 1;
      const h = relief(Math.atan2(Math.sin(th), Math.cos(th)), y);
      out.x += (nx / l) * h; out.z += (nz / l) * h;
      return out;
    },
  };
  return surf;
}

// plate-space (x = theta*R0, y) -> surface frame, like geom.wrapper but with
// a constant angular scale so outlines can be authored in (theta, y)
function arcWrap(surface, yaw = 0) {
  const eps = 0.0015;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const frame = (x, y, F) => {
    const th = yaw + x / R0;
    surface.point(th, y, F.p);
    surface.point(th + eps, y, a); surface.point(th - eps, y, b);
    surface.point(th, y + eps, c); surface.point(th, y - eps, d);
    F.t.subVectors(a, b).normalize();
    F.b.subVectors(c, d);
    if (F.b.lengthSq() < 1e-12) F.b.set(0, 1, 0); else F.b.normalize();
    F.n.crossVectors(F.b, F.t);
    if (F.n.lengthSq() < 1e-8) F.n.set(Math.sin(th), 0, -Math.cos(th));
    F.n.normalize();
    return F;
  };
  const F0 = { p: new THREE.Vector3(), n: new THREE.Vector3(), t: new THREE.Vector3(), b: new THREE.Vector3() };
  const wrap = (x, y, h, out) => { frame(x, y, F0); return out.copy(F0.p).addScaledVector(F0.n, h); };
  wrap.frame = frame;
  return wrap;
}

// Azimuthal-equidistant map around the crown pole: plate (px, py) with
// rho = meridian arc length from the pole, theta = atan2(px, -py). No pole
// singularity, so the crown is one seamless plate bounded by its seam loop.
export function polarWrap(surface) {
  const N = 400, ys = new Float32Array(N + 1), ss_ = new Float32Array(N + 1);
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  let acc = 0;
  for (let i = 0; i <= N; i++) {
    const y = surface.yMax - (surface.yMax - surface.yMin) * (i / N);
    const r = surface.ring(y);
    p.set((r.rx + r.rz) * 0.5, y, 0);
    if (i) acc += p.distanceTo(q);
    q.copy(p); ys[i] = y; ss_[i] = acc;
  }
  const yOf = (rho) => {
    if (rho <= 0) return ys[0];
    let lo = 0, hi = N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ss_[m] < rho) lo = m; else hi = m; }
    const t = (rho - ss_[lo]) / Math.max(1e-9, ss_[hi] - ss_[lo]);
    return ys[lo] + (ys[hi] - ys[lo]) * Math.min(1, t);
  };
  const rhoOf = (y) => {
    let lo = 0, hi = N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ys[m] > y) lo = m; else hi = m; }
    const t = (ys[lo] - y) / Math.max(1e-9, ys[lo] - ys[hi]);
    return ss_[lo] + (ss_[hi] - ss_[lo]) * Math.min(1, Math.max(0, t));
  };
  const at = (px, py, out) => surface.point(Math.atan2(px, -py), yOf(Math.hypot(px, py)), out);
  const eps = 0.0015;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const frame = (x, y, F) => {
    at(x, y, F.p);
    at(x + eps, y, a); at(x - eps, y, b); at(x, y + eps, c); at(x, y - eps, d);
    F.t.subVectors(a, b).normalize();
    F.b.subVectors(c, d).normalize();
    F.n.crossVectors(F.b, F.t).normalize();
    return F;
  };
  const F0 = { p: new THREE.Vector3(), n: new THREE.Vector3(), t: new THREE.Vector3(), b: new THREE.Vector3() };
  const wrap = (x, y, h, out) => { frame(x, y, F0); return out.copy(F0.p).addScaledVector(F0.n, h); };
  wrap.frame = frame;
  wrap.toPlate = ([t, y, r]) => { const rho = rhoOf(y); return [rho * Math.sin(t), -rho * Math.cos(t), r]; };
  return wrap;
}

// subdivide a closed (theta, y) outline so straight edges in another plate
// space still follow the shared seam
function densify(pts, step = 0.04, closed = true) {
  const out = [];
  for (let i = 0; i < pts.length - (closed ? 0 : 1); i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const n = Math.max(1, Math.ceil(Math.hypot((q[0] - p[0]) * R0, q[1] - p[1]) / (step * R0)));
    for (let k = 0; k < n; k++) out.push([p[0] + (q[0] - p[0]) * (k / n), p[1] + (q[1] - p[1]) * (k / n), k ? 0 : p[2]]);
  }
  return out;
}

// (theta, y, r) -> plate space
const T = (pts) => pts.map(([t, y, r]) => [t * R0, y, r]);
// mirror a right-half chain (top-centre .. bottom-centre) into a closed outline
const sym = (half) => [...half, ...mirrorX(half).slice(1, -1)];
const neg = (pts) => mirrorX(pts);

// miter inset of a closed outline in plate space (seam gap)
function inset(pts, d) {
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  const s = area > 0 ? 1 : -1;
  const nrm = (p, q) => { const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; return [(-dy / l) * s, (dx / l) * s]; };
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const n1 = nrm(a, p), n2 = nrm(p, b);
    let mx = n1[0] + n2[0], my = n1[1] + n2[1];
    const ml = Math.hypot(mx, my);
    if (ml < 1e-6) { mx = n1[0]; my = n1[1]; } else { mx /= ml; my /= ml; }
    const k = d / Math.max(0.4, mx * n1[0] + my * n1[1]);
    return [p[0] + mx * k, p[1] + my * k, p[2]];
  });
}


// --------------------------------------------------------------- outlines
// Faceplate (upper, hinged) right half, top-centre -> bottom-centre. The brow
// chain varies per Mark; from the temple junction J = (0.6, 0.078) down it is
// shared, because the red frame plates are cut against it. The gold reaches
// theta ~0.92 at the cheek: ~80 % of the visible frontal width.
const FACE_TOP = {
  shield: [[0, 0.09, 0.006], [0.32, 0.092, 0.012]],
  visor: [[0, 0.097, 0.006], [0.34, 0.097, 0.012]],
  facet: [[0, 0.086, 0.003], [0.12, 0.091, 0.003], [0.42, 0.09, 0.004]],
};
const FACE_SIDE = [[0.6, 0.078, 0.003], [0.8, 0.04, 0.002], [0.92, -0.03, 0.003], [0.86, -0.072, 0.002], [0.5, -0.086, 0.003], [0, -0.093, 0.002]];
// gold chin guard below the structural seam (top-centre -> bottom-centre)
// lower contour steps in small angular notches against the red jaw
const CHIN = (yBot) => [[0, -0.093], [0.5, -0.086], [0.86, -0.072], [0.72, -0.108], [0.62, -0.108], [0.6, -0.128], [0.5, -0.128], [0.47, -0.148], [0.36, -0.148], [0.32, yBot], [0, yBot]];
// eye apertures (right eye): narrow, horizontal, outer end raised, close-set
// almond eye slits (right eye): length, height, outer-end rise (metres)
const EYES = {
  blade: { L: 0.044, H: 0.0135, tilt: 0.34 },
  hex: { L: 0.043, H: 0.0145, tilt: 0.32 },
  wedge: { L: 0.046, H: 0.0115, tilt: 0.42 },
  round: { L: 0.04, H: 0.017, tilt: 0.28 },
  split: { L: 0.046, H: 0.0105, tilt: 0.38 },
};
// almond outline in (theta, y, fillet): pointed ends, rounder upper arch,
// outer end raised; k scales the slit about its centre (inner glow core)
function almond({ L, H, tilt }, k = 1, n = 9) {
  const cx = 0.034, cy = 0.011, up = [], lo = [];
  const pt = (t, h) => {
    const x = (t - 0.5) * L * k, y = h * k * Math.pow(Math.sin(Math.PI * t), 1.1);
    const c = Math.cos(tilt * 0.5), sn = Math.sin(tilt * 0.5);
    return [(cx + x * c - y * sn) / R0, cy + x * sn + y * c, 0.0004];
  };
  for (let i = 0; i <= n; i++) up.push(pt(i / n, H * 0.62));
  for (let i = n - 1; i >= 1; i--) lo.push(pt(i / n, -H * 0.38));
  return [...up, ...lo];
}

export function buildHelmet({ helm, M, matFor, P: P0, D, st }) {
  // per-armour helmet palette (style.helmet): side shell + face colours; the
  // red-forehead/side shell uses hSide, the gold mask + brow flaps hFace/hFlap
  const P = (parent, role, wrap, pts, opts = {}, holes) => P0(parent, role, wrap, pts,
    !opts.mat && M.hSide && (role === 'helmet' || role === 'cheek') ? { ...opts, mat: M.hSide } : opts, holes);
  const faceMat = M.hFace || matFor('faceplate');
  const flapMat = M.hFlap || faceMat;
  const sideMat = M.hSide || matFor('helmet');
  const S = headSurface();
  const front = arcWrap(S, 0);
  const back = arcWrap(S, Math.PI);
  const top = polarWrap(S);
  const face = [...(FACE_TOP[D.face] || FACE_TOP.shield), ...FACE_SIDE];
  const gap = st.gap;
  const dep = Math.max(0.0042, st.depth * 0.7);
  const plateOpts = (o = {}) => ({ depth: dep, bevel: 0.0013, lift: gap, maxEdge: 0.0072, r: 0.0025, ...o });
  const rig = { cheeks: [], jaws: [], open: 0 };
  const pivotGroup = (parent, p) => { const gr = new THREE.Group(); gr.position.copy(p); parent.add(gr); return gr; };
  // meshes are authored in helm space: shift them into the pivot's frame
  const onPivot = (m, origin) => { m.geometry.translate(-origin.x, -origin.y, -origin.z); return m; };
  const seam = (pts, d = SEAM) => inset(T(pts), d);

  // ---- inner shell: dark composite skull + face (visible in seams/open) ----
  const shell = new THREE.Mesh(profileMesh(S, { segments: 84, rings: 54, capTop: true }), M.dark);
  helm.add(shell);

  // ---- seam network (right half; every plate edge is a shared seam) ----
  const yTop = 0.16, yBot = -0.16;     // beyond the shell: collapses onto the pole / rim
  const xy = (p) => [p[0], p[1]];
  const iJ = face.findIndex((p) => p[0] === 0.6);
  const templeTop = [[0.7, 0.104], [1.1, 0.101], [1.24, 0.072]];
  const frameTop = [[1.0, 0.055], [1.17, 0.022]];                 // red cheek band | temple
  const frameLow = [[1.02, -0.065], [1.15, -0.02]];               // red cheek band | jaw
  const jawBack = [[1.36, -0.095], [1.32, -0.04]];                // bottom -> top
  const chin = CHIN(yBot);
  const mirrorSide = (sd, pts) => (sd > 0 ? pts : neg(pts));

  // ---- static shell plates ----
  {
    const rightEdge = [...face.slice(0, iJ + 1).map(xy), ...templeTop, [2.05, 0.066], [2.6, 0.08], [Math.PI, 0.086]];
    // closed seam loop around the crown, converted into the polar plate space
    // (open chain from theta = -pi round the front to +pi; both ends are the same point)
    const loop = densify([...neg(rightEdge), ...rightEdge.slice(1)].map(([t, y, r]) => [t, y, r ?? 0.004]), 0.05, false);
    P(helm, 'helmet', top, inset(loop.map(top.toPlate), SEAM), plateOpts({ maxEdge: 0.008, r: 0.003 }));
    const rearHalf = [[0, 0.086], [Math.PI - 2.6, 0.08], [Math.PI - 2.05, 0.066], [Math.PI - 2.08, -0.02], [Math.PI - 1.95, yBot], [0, yBot]];
    P(helm, 'helmet', back, seam(sym(rearHalf)), plateOpts({ maxEdge: 0.008 }));
    for (const sd of [-1, 1]) {
      const temple = [xy(face[iJ]), xy(face[iJ + 1]), ...frameTop, ...templeTop.slice().reverse()];
      P(helm, 'helmet', front, seam(mirrorSide(sd, temple)), plateOpts());
      const aural = [[1.24, 0.072], [2.05, 0.066], [2.08, -0.02], [1.95, yBot], [1.22, yBot], ...jawBack, [1.17, 0.022]];
      P(helm, 'cheek', front, seam(mirrorSide(sd, aural)), plateOpts({ maxEdge: 0.008 }));
      // ear pod: stepped trim drum with a glowing ring
      const ep = S.point(sd * 1.62, -0.012, new THREE.Vector3());
      const rr = S.ring(-0.012);
      const nrm = new THREE.Vector3(rr.rz * Math.sin(sd * 1.62), 0, -rr.rx * Math.cos(sd * 1.62)).normalize();
      const pod = new THREE.Group();
      pod.position.copy(ep).addScaledVector(nrm, gap + dep + 0.004);
      pod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nrm);
      helm.add(pod);
      // domed side disc in the shell colour, trim rim, dark hub + glow ring
      pod.add(new THREE.Mesh(lathe([[0, 0.031], [0.012, 0.0302], [0.024, 0.0265], [0.033, 0.0195], [0.0405, 0.0105], [0.0438, 0.0035], [0.0438, -0.012]], 32), M.hDisc));
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.0432, 0.0019, 6, 36), M.trim);
      rim.rotation.x = Math.PI / 2; rim.position.y = 0.0055;
      pod.add(rim);
      pod.add(new THREE.Mesh(lathe([[0.0, 0.0335], [0.009, 0.0335], [0.0118, 0.031], [0.0128, 0.0302]], 20), M.dark));
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0205, 0.0011, 6, 28), M.glowSoft);
      ring.rotation.x = Math.PI / 2; ring.position.y = 0.0292;
      pod.add(ring);
      // face-hinge hub on the temple (the faceplate's rotation axis)
      const hp = S.point(sd * 1.5, 0.05, new THREE.Vector3());
      const hub = new THREE.Group();
      hub.position.copy(hp);
      hub.lookAt(hp.clone().add(new THREE.Vector3(sd, 0, 0)));
      hub.rotateX(Math.PI / 2);
      helm.add(hub);
      hub.add(new THREE.Mesh(lathe([[0, 0.009], [0.009, 0.009], [0.012, 0.006], [0.013, 0.0]], 18), M.trim));
      if (D.vents) for (let i = 0; i < 3; i++) {
        const y = 0.068 - i * 0.01;
        P(helm, 'mouth', front, T(mirrorSide(sd, [[0.98, y, 0.001], [1.16, y - 0.004, 0.001], [1.16, y - 0.008, 0.001], [0.98, y - 0.004, 0.001]])), { mat: M.dark, depth: 0.0015, bevel: 0.0005, lift: gap + dep + 0.0026, maxEdge: 0.006, r: 0.001 });
      }
    }
    // crests ride the crown in its polar plate space (py < 0 is the front)
    const crest = (pts, o = {}) => P(helm, 'faceplate', top, pts, plateOpts({ lift: gap + dep + 0.0022, depth: 0.003, maxEdge: 0.006, r: 0.002, ...o }));
    if (D.crest === 'ridge') crest([[-0.006, -0.1, 0.002], [0.006, -0.1, 0.002], [0.004, -0.012, 0.002], [-0.004, -0.012, 0.002]], { depth: 0.004 });
    else if (D.crest === 'twin') for (const sd of [-1, 1]) crest([[sd * 0.024, -0.095], [sd * 0.034, -0.095], [sd * 0.028, -0.03], [sd * 0.02, -0.03]].map(([x, y]) => [x, y, 0.002]));
    else if (D.crest === 'brow') crest(sym([[0, 0.094, 0.004], [0.32, 0.091, 0.006], [0.46, 0.077, 0.003], [0.4, 0.073, 0.002], [0, 0.085, 0.004]]).map(top.toPlate), { depth: 0.0035 });
  }

  // ---- internal mechanism (revealed when open) ----
  {
    P(helm, 'eye', front, T(sym([[0, 0.022, 0.002], [0.48, 0.028, 0.003], [0.5, 0.0, 0.003], [0, 0.002, 0.002]])), { mat: M.glowSoft, depth: 0.0008, bevel: 0.0003, lift: 0.0006, maxEdge: 0.006, r: 0.002 });
    const rib = (pts) => P(helm, 'trim', front, T(pts.map(([t, y]) => [t, y, 0.001])), { mat: M.trim, depth: 0.0014, bevel: 0.0004, lift: 0.0008, maxEdge: 0.006, r: 0.0012 });
    for (const sd of [-1, 1]) {
      rib(mirrorSide(sd, [[0.5, 0.03], [0.55, 0.03], [0.5, -0.05], [0.45, -0.05]]));
      rib(mirrorSide(sd, [[0.1, -0.02], [0.14, -0.02], [0.21, -0.1], [0.17, -0.1]]));
      rib(mirrorSide(sd, [[0.62, -0.02], [0.66, -0.02], [0.62, -0.1], [0.58, -0.1]]));
    }
    rib([[-0.44, 0.04], [0.44, 0.04], [0.44, 0.048], [-0.44, 0.048]]);
  }

  // ---- faceplate assembly: hinge (temple axis) > slide > plates ----
  const facePivot = new THREE.Vector3(0, 0.05, 0.018);
  const faceHinge = pivotGroup(helm, facePivot);
  const faceSlide = pivotGroup(faceHinge, new THREE.Vector3());
  rig.face = faceHinge; rig.faceSlide = faceSlide;
  {
    const E = EYES[D.eyes] || EYES.blade;
    const eyeR = almond(E);
    const eyes = [neg(eyeR), eyeR].map(T);
    const cores = [neg(almond(E, 0.6)), almond(E, 0.6)].map(T);
    onPivot(P(faceSlide, 'faceplate', front, seam(sym(face)), plateOpts({ mat: faceMat }), eyes), facePivot);
    // sculpted overlay panels: their bevelled edges read as crisp panel lines
    const over = (pts, o = {}) => onPivot(P(faceSlide, 'faceplate', front, T(pts), plateOpts({ lift: gap + dep + 0.0028, depth: 0.0022, bevel: 0.0008, maxEdge: 0.005, r: 0.0012, mat: flapMat, ...o })), facePivot);
    // forehead: a shell-coloured trapezoid with chamfered lower corners drops
    // between two brow flaps that slope down and inward over the eyes
    over(sym([[0, 0.088, 0.001], [0.3, 0.088, 0.002], [0.3, 0.066, 0.001], [0.17, 0.043, 0.001], [0, 0.04, 0.001]]), { mat: sideMat, lift: gap + dep + 0.0032, depth: 0.0024 });
    for (const sd of [-1, 1]) {
      over(mirrorSide(sd, [[0.31, 0.066, 0.001], [0.62, 0.078, 0.002], [0.7, 0.052, 0.001], [0.5, 0.032, 0.001], [0.2, 0.026, 0.001], [0.17, 0.042, 0.001]]));
    }
    for (let i = 0; i < 2; i++) {
      const e = eyes[i];
      // gold bezel inside the aperture, blue rim lens, near-white core
      onPivot(P(faceSlide, 'faceplate', front, inset(e, -0.0016), { mat: faceMat, depth: 0.0035, bevel: 0.0007, lift: 0.0012, maxEdge: 0.005, r: 0.0008 }, [inset(e, 0.0009)]), facePivot);
      onPivot(P(faceSlide, 'eye', front, inset(e, 0.0006), { mat: M.eyeRim || M.glow, depth: 0.0016, bevel: 0.0006, lift: 0.0016, maxEdge: 0.005, r: 0.0006 }), facePivot);
      onPivot(P(faceSlide, 'eye', front, cores[i], { mat: M.eyeCore || M.glowSoft, depth: 0.0006, bevel: 0.0003, lift: 0.0026, maxEdge: 0.005, r: 0.0004 }), facePivot);
    }
  }

  // ---- red cheek band framing the gold: glides back around the skull ----
  for (const sd of [-1, 1]) {
    const band = [...face.slice(iJ + 1, iJ + 4).map(xy), ...frameLow, ...frameTop.slice().reverse()];
    const hp = new THREE.Vector3(0, -0.01, S.ring(-0.01).cz);
    const hinge = pivotGroup(helm, hp);
    hinge.userData.side = sd;
    onPivot(P(hinge, 'cheek', front, seam(mirrorSide(sd, band)), plateOpts()), hp);
    rig.cheeks.push(hinge);
  }

  // ---- red jaw halves: pivot under the ear ----
  for (const sd of [-1, 1]) {
    const jaw = [xy(face[iJ + 3]), ...chin.slice(3, -1), [1.22, yBot], ...jawBack, frameTop[1], frameLow[1], frameLow[0]];
    const hp = S.point(sd * 1.42, -0.035, new THREE.Vector3()).multiplyScalar(0.92);
    const hinge = pivotGroup(helm, hp);
    hinge.userData.side = sd;
    onPivot(P(hinge, 'cheek', front, seam(mirrorSide(sd, jaw)), plateOpts({ maxEdge: 0.007 })), hp);
    // jaw-hinge bolt
    const bp = S.point(sd * 1.38, -0.05, new THREE.Vector3());
    const o = new THREE.Object3D();
    o.position.copy(bp);
    o.lookAt(bp.clone().add(new THREE.Vector3(sd, 0, -0.25)));
    o.rotateX(Math.PI / 2);
    o.updateMatrix();
    const h0 = gap + dep + 0.0045;
    const bm = new THREE.Mesh(lathe([[0, h0], [0.006, h0], [0.0085, h0 - 0.002], [0.009, 0]], 16), M.trim);
    bm.geometry.applyMatrix4(o.matrix);
    hinge.add(onPivot(bm, hp));
    rig.jaws.push(hinge);
  }

  // ---- gold chin guard: continuous plate below a structural seam ----
  {
    const cp = new THREE.Vector3(0, -0.115, -0.07);
    const slide = pivotGroup(helm, cp);
    slide.userData.p0 = cp.clone();
    rig.chin = slide;
    // one continuous gold plane: no mouth cut-out, just the notched lower contour
    onPivot(P(slide, 'faceplate', front, seam(sym(chin)), plateOpts({ maxEdge: 0.006, mat: faceMat })), cp);
  }

  rig.surface = S;
  return rig;
}

// k: 0 closed .. 1 open. Sequenced so nothing passes through anything:
// unlock -> chin/jaw/cheeks clear -> faceplate slides forward -> rotates up.
export function poseHelmet(rig, k) {
  if (!rig) return;
  rig.open = k;
  const unlock = ss(0, 0.12, k);
  const jaw = ss(0.06, 0.5, k);
  const cheek = ss(0.1, 0.45, k);
  const slide = ss(0.14, 0.36, k);
  const lift = ss(0.3, 1, k);
  if (rig.chin) {
    const p0 = rig.chin.userData.p0;
    rig.chin.position.set(p0.x, p0.y - 0.02 * jaw - 0.002 * unlock, p0.z - 0.014 * jaw - 0.002 * unlock);
    rig.chin.rotation.x = -0.22 * jaw;
  }
  for (const j of rig.jaws) {
    const sd = j.userData.side;
    j.rotation.set(-0.34 * jaw, -sd * 0.12 * jaw, 0);
    j.scale.setScalar(1 + 0.03 * jaw);
  }
  for (const c of rig.cheeks) {
    const sd = c.userData.side;
    c.rotation.set(0, -sd * 0.42 * cheek, 0);
    c.scale.setScalar(1 + 0.045 * Math.min(1, unlock + cheek));
  }
  if (rig.faceSlide) {
    rig.faceSlide.position.set(0, 0.004 * slide, -0.02 * slide - 0.0015 * unlock);
    rig.face.rotation.x = 1.8 * lift;
  }
}

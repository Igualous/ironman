import * as THREE from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Armor geometry kit.
//
//  * profileSurface: a body segment described as stacked elliptical (or
//    super-elliptical) rings, e.g. a thigh or a helmet. It can be meshed as an
//    undersuit shell AND used as a surface to wrap armor plates onto, so the
//    plates hug the body exactly with a consistent gap.
//  * plate: a 2D outline (with holes) extruded with a bevel, tessellated, then
//    wrapped onto a surface. Result: curved, beveled, thick armor panels.
//  * superEllipsoid: rounded-box-to-sphere blobs for boots, hands, joints.
// ---------------------------------------------------------------------------

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();

function spow(x, p) {
  return Math.sign(x) * Math.pow(Math.abs(x), p);
}

// Catmull-Rom interpolate a sorted key list [{y, ...}] at y for a field.
function interpKeys(keys, y, field) {
  if (y <= keys[0].y) return keys[0][field];
  const n = keys.length;
  if (y >= keys[n - 1].y) return keys[n - 1][field];
  let i = 0;
  while (i < n - 2 && y > keys[i + 1].y) i++;
  const k1 = keys[i], k2 = keys[i + 1];
  const k0 = keys[Math.max(0, i - 1)], k3 = keys[Math.min(n - 1, i + 2)];
  const t = (y - k1.y) / (k2.y - k1.y);
  const p0 = k0[field], p1 = k1[field], p2 = k2[field], p3 = k3[field];
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

// keys: [{ y, rx, rz, cz=0, cx=0, sq=2 }] sorted by y (bottom to top).
// Front of the body is -Z; theta = 0 points to the front, +theta toward +X.
export function profileSurface(keys, { scaleX = 1, scaleZ = 1 } = {}) {
  const K = keys.map((k) => ({ cz: 0, cx: 0, sq: 2, ...k }));
  // ring lookup table: Catmull-Rom is evaluated once per sample, then every
  // surface query is a cheap linear blend (plates query it ~20k times)
  const N = 256;
  const y0 = K[0].y, y1 = K[K.length - 1].y;
  const lut = new Float32Array((N + 1) * 5);
  for (let i = 0; i <= N; i++) {
    const y = y0 + (y1 - y0) * (i / N);
    lut[i * 5] = Math.max(1e-4, interpKeys(K, y, 'rx')) * scaleX;
    lut[i * 5 + 1] = Math.max(1e-4, interpKeys(K, y, 'rz')) * scaleZ;
    lut[i * 5 + 2] = interpKeys(K, y, 'cz');
    lut[i * 5 + 3] = interpKeys(K, y, 'cx');
    lut[i * 5 + 4] = interpKeys(K, y, 'sq');
  }
  const ringOut = { rx: 0, rz: 0, cz: 0, cx: 0, sq: 2 };
  const surf = {
    keys: K,
    yMin: y0,
    yMax: y1,
    ring(y) {
      let f = ((y - y0) / (y1 - y0)) * N;
      f = Math.min(N, Math.max(0, f));
      const i = Math.min(N - 1, Math.floor(f)), t = f - i;
      const a = i * 5, b = a + 5;
      ringOut.rx = lut[a] + (lut[b] - lut[a]) * t;
      ringOut.rz = lut[a + 1] + (lut[b + 1] - lut[a + 1]) * t;
      ringOut.cz = lut[a + 2] + (lut[b + 2] - lut[a + 2]) * t;
      ringOut.cx = lut[a + 3] + (lut[b + 3] - lut[a + 3]) * t;
      ringOut.sq = lut[a + 4] + (lut[b + 4] - lut[a + 4]) * t;
      return ringOut;
    },
    // raw point on the surface for angle theta at height y
    point(theta, y, out) {
      const r = this.ring(y);
      const e = 2 / r.sq;
      out.set(
        r.cx + r.rx * spow(Math.sin(theta), e),
        y,
        r.cz - r.rz * spow(Math.cos(theta), e)
      );
      return out;
    },
    normal(theta, y, out) {
      const eps = 0.002;
      this.point(theta + eps, y, _a);
      this.point(theta - eps, y, _b);
      _a.sub(_b); // d/dtheta
      this.point(theta, y + eps, _c);
      this.point(theta, y - eps, _d);
      _c.sub(_d); // d/dy
      out.crossVectors(_c, _a).normalize();
      if (out.lengthSq() < 0.5) { // degenerate at caps
        out.set(Math.sin(theta), 0, -Math.cos(theta));
      }
      return out;
    },
    // local arc-length scale (m per radian) around theta at height y
    arcScale(theta, y) {
      const eps = 0.01;
      this.point(theta + eps, y, _a);
      this.point(theta - eps, y, _b);
      return _a.distanceTo(_b) / (2 * eps);
    },
  };
  return surf;
}

// A wrapper that maps plate-space (x along circumference in meters, y height,
// h height above surface) to 3D, centred on angle `yaw` at height `y0`.
// wrap.frame(x, y, F) fills F = { p, n, t, b } with one set of evaluations.
export function wrapper(surface, { yaw = 0, y0 = 0, tiltY = 0 } = {}) {
  const scale = surface.arcScale(yaw, y0);
  const eps = 0.002;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), d = new THREE.Vector3();
  const frame = (x, y, F) => {
    const yy = y0 + y;
    const theta = yaw + x / scale + tiltY * y;
    surface.point(theta, yy, F.p);
    surface.point(theta + eps, yy, a);
    surface.point(theta - eps, yy, b);
    surface.point(theta, yy + eps, c);
    surface.point(theta, yy - eps, d);
    F.t.subVectors(a, b).normalize();
    F.b.subVectors(c, d).normalize();
    F.n.crossVectors(F.b, F.t);
    if (F.n.lengthSq() < 1e-8) F.n.set(Math.sin(theta), 0, -Math.cos(theta));
    F.n.normalize();
    return F;
  };
  const F0 = { p: new THREE.Vector3(), n: new THREE.Vector3(), t: new THREE.Vector3(), b: new THREE.Vector3() };
  const wrap = (x, y, h, out) => {
    frame(x, y, F0);
    return out.copy(F0.p).addScaledVector(F0.n, h);
  };
  wrap.frame = frame;
  return wrap;
}

// Tessellation level of every armor primitive (quality preset; 1 = full).
// Segment counts scale with it and the plate edge length divides by it.
export const GEO = { detail: 1 };
const lod = (n, min) => (GEO.detail === 1 ? n : Math.max(min, Math.round(n * GEO.detail)));

// Mesh the surface itself: an elliptic lathe (undersuit / shells).
export function profileMesh(surface, { segments = 32, rings = 24, yMin, yMax, thetaStart = -Math.PI, thetaLength = Math.PI * 2, capTop = false, capBottom = false } = {}) {
  segments = lod(segments, 8); rings = lod(rings, 6);
  const y0 = yMin ?? surface.yMin, y1 = yMax ?? surface.yMax;
  const pos = [], uv = [], idx = [];
  const p = new THREE.Vector3();
  for (let j = 0; j <= rings; j++) {
    const y = y0 + (y1 - y0) * (j / rings);
    for (let i = 0; i <= segments; i++) {
      const th = thetaStart + thetaLength * (i / segments);
      surface.point(th, y, p);
      pos.push(p.x, p.y, p.z);
      uv.push(i / segments, j / rings);
    }
  }
  const row = segments + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, d, b, a, c, d); // theta grows toward +X: flip for outward faces
    }
  }
  const addCap = (y, top) => {
    surface.point(0, y, p);
    const r = surface.ring(y);
    const center = pos.length / 3;
    pos.push(r.cx, y, r.cz);
    uv.push(0.5, top ? 1 : 0);
    const base = top ? rings * row : 0;
    for (let i = 0; i < segments; i++) {
      if (top) idx.push(center, base + i + 1, base + i);
      else idx.push(center, base + i, base + i + 1);
    }
  };
  if (capTop) addCap(y1, true);
  if (capBottom) addCap(y0, false);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Rounded polygon outline. pts: [[x,y], ...] or [[x,y,r], ...] with per-corner
// fillet radius. Returns a THREE.Shape (or Path when asPath).
export function roundedPoly(pts, radius = 0.004, asPath = false) {
  const s = asPath ? new THREE.Path() : new THREE.Shape();
  // drop consecutive duplicates (clipping can emit them): zero-length edges
  // would make the fillet math divide by zero
  pts = pts.filter((p, i) => {
    const q = pts[(i + 1) % pts.length];
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-5;
  });
  const n = pts.length;
  const corner = (i) => {
    const p = pts[(i + n) % n];
    return { x: p[0], y: p[1], r: p[2] ?? radius };
  };
  for (let i = 0; i < n; i++) {
    const prev = corner(i - 1), cur = corner(i), next = corner(i + 1);
    const v1x = prev.x - cur.x, v1y = prev.y - cur.y;
    const v2x = next.x - cur.x, v2y = next.y - cur.y;
    const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
    const r = Math.min(cur.r, l1 * 0.45, l2 * 0.45);
    const ax = cur.x + (v1x / l1) * r, ay = cur.y + (v1y / l1) * r;
    const bx = cur.x + (v2x / l2) * r, by = cur.y + (v2y / l2) * r;
    if (i === 0) s.moveTo(ax, ay); else s.lineTo(ax, ay);
    s.quadraticCurveTo(cur.x, cur.y, bx, by);
  }
  s.closePath();
  return s;
}

// Sutherland-Hodgman clip of a polygon against a horizontal line.
export function clipY(pts, yCut, keepAbove) {
  const inside = (p) => (keepAbove ? p[1] >= yCut : p[1] <= yCut);
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ia = inside(a), ib = inside(b);
    if (ia) out.push(a);
    if (ia !== ib) {
      const t = (yCut - a[1]) / (b[1] - a[1]);
      out.push([a[0] + (b[0] - a[0]) * t, yCut, 0.003]);
    }
  }
  return out;
}

// Mirror a point list across x (for left/right plates) keeping winding valid.
export function mirrorX(pts) {
  return pts.map((p) => [-p[0], p[1], p[2]]).reverse();
}

const tess = new Map();
function tessellator(maxEdge) {
  if (!tess.has(maxEdge)) tess.set(maxEdge, new TessellateModifier(maxEdge, 7));
  return tess.get(maxEdge);
}

// Extrude + bevel + tessellate + wrap. `wrap(x, y, h, out)` maps plate space
// to 3D. Thickness grows outward (h from `lift` to lift + depth).
export function plate(shape, wrap, {
  depth = 0.007, bevel = 0.0028, lift = 0.004, maxEdge = 0.0165,
  curveSegments = 5, bevelSegments = 2,
} = {}) {
  if (GEO.detail !== 1) maxEdge /= GEO.detail;
  let geo = new THREE.ExtrudeGeometry(shape, {
    depth, steps: 1, curveSegments, bevelEnabled: bevel > 0,
    bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel * 0.5, bevelSegments,
  });
  geo.deleteAttribute('uv');
  geo = tessellator(maxEdge).modify(geo);
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const n = pos.count;
  const P = new Float32Array(n * 3), Nn = new Float32Array(n * 3), UV = new Float32Array(n * 2);
  const o = new THREE.Vector3();
  const cache = new Map();
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = Math.round(x * 2e5) * 1e7 + Math.round(y * 2e5);
    let F = cache.get(key);
    if (!F) {
      F = { p: new THREE.Vector3(), n: new THREE.Vector3(), t: new THREE.Vector3(), b: new THREE.Vector3() };
      if (wrap.frame) wrap.frame(x, y, F);
      else { wrap(x, y, 0, F.p); wrap(x, y, 1, F.n).sub(F.p); F.t.set(1, 0, 0); F.b.set(0, 1, 0); }
      cache.set(key, F);
    }
    const h = lift + bevel + z;
    o.set(0, 0, 0).addScaledVector(F.t, nrm.getX(i)).addScaledVector(F.b, nrm.getY(i)).addScaledVector(F.n, nrm.getZ(i)).normalize();
    P[i * 3] = F.p.x + F.n.x * h; P[i * 3 + 1] = F.p.y + F.n.y * h; P[i * 3 + 2] = F.p.z + F.n.z * h;
    Nn[i * 3] = o.x; Nn[i * 3 + 1] = o.y; Nn[i * 3 + 2] = o.z;
    UV[i * 2] = x * 18; UV[i * 2 + 1] = y * 18;
  }
  // swap two corners per triangle: the surface frame is left-handed
  for (let i = 0; i < n; i += 3) {
    for (const [arr, k] of [[P, 3], [Nn, 3], [UV, 2]]) {
      for (let c = 0; c < k; c++) {
        const a = (i + 1) * k + c, b = (i + 2) * k + c;
        const t = arr[a]; arr[a] = arr[b]; arr[b] = t;
      }
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(Nn, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(UV, 2));
  geo.dispose();
  return out;
}

// Curved armor shell: a patch of the body surface, described in (angle, height)
// instead of a flat outline, so it follows the limb exactly (compound curvature:
// the circumference arc AND the profile taper). Thickness rolls off to the
// surface at the borders (rounded bevel), an optional ridge lifts the middle
// (shin crest, thigh bulge), and the top/bottom borders can be curved (V /
// bowed lames). Normals are smooth over the whole patch.
//   th0..th1  angular span (rad, 0 = front, +theta toward +X)
//   y0..y1    height span (m); topCurve / botCurve: m the border bows at the
//             patch centre (positive = away from the patch interior)
//   topV / botV: border pointed at the centre by this many metres (V lame)
export function shell(surface, {
  th0, th1, y0, y1, lift = 0.004, depth = 0.0065, bevel = 0.004,
  ridge = 0, swell = 0, topCurve = 0, botCurve = 0, topV = 0, botV = 0,
  nu = 14, nv = 12,
} = {}) {
  nu = lod(nu, 6); nv = lod(nv, 5);
  const pos = [], uv = [], idx = [];
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const ymid = (y0 + y1) / 2;
  const arc = surface.arcScale((th0 + th1) / 2, ymid);
  const w = (th1 - th0) * arc;
  const sp = (t) => 0.5 - 0.5 * Math.cos(Math.PI * t);   // denser near borders
  for (let j = 0; j <= nv; j++) {
    const v = sp(j / nv);
    for (let i = 0; i <= nu; i++) {
      const s = i / nu;
      const u = sp(s);
      const c = 1 - (2 * u - 1) * (2 * u - 1);          // 0 at the sides, 1 at the centre
      const ab = Math.abs(2 * u - 1);
      const lo = y0 - botCurve * c - botV * c;
      const hi = y1 + topCurve * c + topV * c;
      const y = lo + (hi - lo) * v;
      const th = th0 + (th1 - th0) * u;
      const dEdge = Math.min((y - lo), (hi - y), (th - th0) * arc, (th1 - th) * arc);
      const e = Math.min(1, Math.max(0, dEdge / bevel));
      const roll = Math.sqrt(1 - (1 - e) * (1 - e));
      // crown lengthwise + centre ridge across
      const vv = (y - ymid) / ((hi - lo) / 2 + 1e-6);
      const h = lift + depth * roll + swell * Math.max(0, 1 - vv * vv) * c + ridge * c * c * c;
      surface.point(th, y, p);
      surface.normal(th, y, n);
      p.addScaledVector(n, h);
      pos.push(p.x, p.y, p.z);
      uv.push(u * w * 18, (y - ymid) * 18);
    }
  }
  const row = nu + 1;
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, d, b, a, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Super-ellipsoid: e1 controls the vertical squareness, e2 the horizontal.
// (1,1) is a sphere; (0.3,0.3) a rounded box.
export function superEllipsoid(rx, ry, rz, e1 = 0.6, e2 = 0.6, segU = 20, segV = 14) {
  segU = lod(segU, 6); segV = lod(segV, 4);
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= segV; j++) {
    const v = -Math.PI / 2 + Math.PI * (j / segV);
    const cv = Math.cos(v), sv = Math.sin(v);
    for (let i = 0; i <= segU; i++) {
      const u = -Math.PI + 2 * Math.PI * (i / segU);
      const cu = Math.cos(u), su = Math.sin(u);
      pos.push(
        rx * spow(cv, e1) * spow(su, e2),
        ry * spow(sv, e1),
        -rz * spow(cv, e1) * spow(cu, e2)
      );
      uv.push(i / segU, j / segV);
    }
  }
  const row = segU + 1;
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, d, b, a, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Lathe around Y from a [[r, y], ...] profile with optional sharp creases.
export function lathe(profile, segments = 32, phiStart = 0, phiLength = Math.PI * 2) {
  segments = lod(segments, 8);
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, segments, phiStart, phiLength);
  return toCreasedNormals(geo, THREE.MathUtils.degToRad(40));
}

// Extruded flat badge (for reactor housings, triangles, hex caps) facing -Z.
export function badge(shape, depth, bevel, curveSegments = 12) {
  curveSegments = lod(curveSegments, 4);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, steps: 1, curveSegments, bevelEnabled: bevel > 0,
    bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3,
  });
  geo.rotateY(Math.PI); // extrude toward -Z (outward from chest)
  return toCreasedNormals(geo, THREE.MathUtils.degToRad(35));
}

export function regularPoly(n, r, rot = 0, cornerR = 0) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    pts.push([Math.cos(a) * r, Math.sin(a) * r, cornerR]);
  }
  return pts;
}

export function circlePath(r, segments = 32, cx = 0, cy = 0) {
  const p = new THREE.Path();
  p.absarc(cx, cy, r, 0, Math.PI * 2, true);
  void segments;
  return p;
}

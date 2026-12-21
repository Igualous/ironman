// ---------------------------------------------------------------------------
// Road-network driver. Pure kinematics (no meshes): a vehicle follows a
// polyline built from the city's intersection graph (world.layout.nodes /
// node.edges), with rounded corners, a curvature-limited speed profile (it
// brakes before bends and accelerates out of them), lateral swerving around
// obstacles, and rerouting when it sees the hero. Skill 1..3 = clumsy..ace.
// Entities are synced by the caller; far away it can run with coarse dt.
// ---------------------------------------------------------------------------
export const SKILL = [
  null,
  { vmax: 21, alat: 6.5, brake: 11, accel: 5.5, react: 2.6, reroute: 0.45, block: 2.0, swerve: 3 },
  { vmax: 29, alat: 9.5, brake: 15, accel: 7.5, react: 1.3, reroute: 0.8, block: 2.8, swerve: 4 },
  { vmax: 37, alat: 13, brake: 19, accel: 10, react: 0.5, reroute: 1, block: 3.8, swerve: 5 },
];
const STEP = 3;           // resample spacing (m)
const TAU = Math.PI * 2;
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; return d; };

export function nodeOk(world, n, bridges) {
  if (!n || Math.abs(n.x) > 1650 || n.z > 1950 || n.z < (bridges ? -1900 : -1100)) return false;
  return !world.isWater?.(n.x, n.z);
}
export function neighbours(world, n, bridges) {
  const out = [];
  for (const s of n.edges || []) { const o = s.a === n ? s.b : s.a; if (o && nodeOk(world, o, bridges)) out.push(o); }
  return out;
}
export function nearestNode(world, x, z, bridges) {
  let best = null, bd = Infinity;
  for (const n of world.layout.nodes) {
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < bd && nodeOk(world, n, bridges)) { bd = d; best = n; }
  }
  return best;
}

export class Driver {
  constructor(world, { x, z, heading = null, skill = 2, vmax = 1, bridges = false, nodeIds = null, goal = null } = {}) {
    this.world = world; this.bridges = bridges;
    this.sk = SKILL[skill] || SKILL[2]; this.skill = skill; this.vk = vmax;
    this.goal = goal;
    if (goal && heading == null) heading = Math.atan2(-(goal.x - x), -(goal.z - z));
    this.x = x; this.z = z; this.h = heading ?? 0; this.speed = 0;
    this.nodes = []; this.prev = null;
    this.pts = []; this.vcap = []; this.d = 0; this.len = 0;
    this.off = 0; this.offT = 0; this.lat = 0; this.seen = 0; this.rerouted = 0; this.cd = 0; this.hold = false; this.goal = null; this.cap = Infinity; this.stopping = false; this.brakingHard = false;
    this._byId = null;
    const n0 = nearestNode(world, x, z, bridges);
    if (nodeIds?.length) { this.nodes = nodeIds.map((i) => this._node(i)).filter(Boolean); this.prev = this.nodes[0]; }
    if (!this.nodes.length) this.nodes = [n0];
    this.extend();
    this.rebuild(heading == null);
  }
  _node(id) { if (!this._byId) { this._byId = new Map(); for (const n of this.world.layout.nodes) this._byId.set(n.id, n); } return this._byId.get(id); }
  get nodeIds() { return this.nodes.map((n) => n.id); }

  // append nodes until ~380 m of route lies ahead
  extend(threat = null) {
    let guard = 8;
    while (guard-- > 0 && this._routeLen() < 380) {
      const last = this.nodes[this.nodes.length - 1], prev = this.nodes[this.nodes.length - 2] || this.prev;
      const nx = this.pick(last, prev, threat);
      if (!nx) break;
      this.nodes.push(nx);
    }
  }
  _routeLen() { let L = 0, px = this.x, pz = this.z; for (const n of this.nodes) { L += Math.hypot(n.x - px, n.z - pz); px = n.x; pz = n.z; } return L; }

  pick(from, prev, threat) {
    let opts = neighbours(this.world, from, this.bridges);
    if (prev) { const f = opts.filter((o) => o !== prev); if (f.length) opts = f; }
    if (!opts.length) return null;
    let best = null, bs = -1e9;
    const dx0 = prev ? from.x - prev.x : -Math.sin(this.h), dz0 = prev ? from.z - prev.z : -Math.cos(this.h);
    const l0 = Math.hypot(dx0, dz0) || 1;
    for (const o of opts) {
      const dx = o.x - from.x, dz = o.z - from.z, l = Math.hypot(dx, dz) || 1;
      let s = Math.random() * 1.2;
      s += (dx * dx0 + dz * dz0) / (l * l0) * (this.skill >= 3 ? 0.4 : 0.9);              // keeps going straight-ish
      s += Math.min(1, (o.ns?.width ?? 20) * (o.ew?.width ?? 20) / 900) * (this.skill >= 2 ? 0.7 : 0.2);   // big avenues for good drivers
      if (this.goal) s += Math.max(-3, Math.min(3, (Math.hypot(from.x - this.goal.x, from.z - this.goal.z) - Math.hypot(o.x - this.goal.x, o.z - this.goal.z)) / 60)) * 2.2;
      if (threat) s += Math.min(2.5, (Math.hypot(o.x - threat.x, o.z - threat.z) - Math.hypot(from.x - threat.x, from.z - threat.z)) / 80);
      if (s > bs) { bs = s; best = o; }
    }
    return best;
  }

  // Rebuild the dense path from the current position through this.nodes
  rebuild(initial = false) {
    const P = [];
    const hx = -Math.sin(this.h), hz = -Math.cos(this.h);
    P.push([this.x, this.z]);
    if (!initial) P.push([this.x + hx * 7, this.z + hz * 7]);
    for (const n of this.nodes) if (Math.hypot(n.x - P[P.length - 1][0], n.z - P[P.length - 1][1]) > 4) P.push([n.x, n.z]);
    if (P.length < 2) P.push([this.x + hx * 30, this.z + hz * 30]);
    // fillet the corners with quadratic curves
    const C = [P[0]];
    for (let i = 1; i < P.length - 1; i++) {
      const a = P[i - 1], b = P[i], c = P[i + 1];
      const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]), l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const r = Math.min(l1, l2) * 0.45, rr = Math.min(r, 21);
      const ax = b[0] - (b[0] - a[0]) / l1 * rr, az = b[1] - (b[1] - a[1]) / l1 * rr;
      const cx = b[0] + (c[0] - b[0]) / l2 * rr, cz = b[1] + (c[1] - b[1]) / l2 * rr;
      for (let k = 0; k <= 8; k++) { const t = k / 8, u = 1 - t; C.push([u * u * ax + 2 * u * t * b[0] + t * t * cx, u * u * az + 2 * u * t * b[1] + t * t * cz]); }
    }
    C.push(P[P.length - 1]);
    // uniform resample
    const pts = [C[0]];
    let carry = 0, cur = C[0];
    for (let i = 1; i < C.length; i++) {
      let seg = Math.hypot(C[i][0] - cur[0], C[i][1] - cur[1]);
      while (carry + seg >= STEP) {
        const t = (STEP - carry) / seg;
        cur = [cur[0] + (C[i][0] - cur[0]) * t, cur[1] + (C[i][1] - cur[1]) * t];
        pts.push(cur); seg = Math.hypot(C[i][0] - cur[0], C[i][1] - cur[1]); carry = 0;
      }
      carry += seg; cur = C[i];
    }
    this.pts = pts; this.len = (pts.length - 1) * STEP; this.d = 0;
    this.nodeD = []; let j = 0;
    for (const nd of this.nodes) {
      let bd = 1e9, bj = j;
      for (let i = j; i < pts.length; i++) { const dd = (pts[i][0] - nd.x) ** 2 + (pts[i][1] - nd.z) ** 2; if (dd < bd) { bd = dd; bj = i; } else if (dd > bd + 4000) break; }
      this.nodeD.push(bj * STEP); j = bj;
    }
    // speed profile: curvature cap, then a backward braking pass
    const n = pts.length, v = new Float32Array(n), vmax = this.sk.vmax * this.vk;
    const dir = (i) => Math.atan2(pts[Math.min(n - 1, i + 1)][0] - pts[i][0], pts[Math.min(n - 1, i + 1)][1] - pts[i][1]);
    for (let i = 0; i < n; i++) {
      const a = Math.abs(angDiff(dir(Math.max(0, i - 2)), dir(Math.min(n - 2, i + 1)))), k = a / (4 * STEP);
      v[i] = Math.min(vmax, Math.max(6.5, Math.sqrt(this.sk.alat / Math.max(k, 1e-4))));
    }
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * this.sk.brake * 0.8 * STEP));
    this.vcap = v;
  }
  at(d, out) {
    const f = Math.max(0, Math.min(this.pts.length - 1.001, d / STEP)), i = Math.floor(f), t = f - i;
    const a = this.pts[i], b = this.pts[i + 1] || a;
    out.x = a[0] + (b[0] - a[0]) * t; out.z = a[1] + (b[1] - a[1]) * t; out.h = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
    out.v = this.vcap[i] * (1 - t) + this.vcap[Math.min(this.vcap.length - 1, i + 1)] * t;
    return out;
  }

  // the hero was seen: after the reaction time, take a different way and push harder
  sight(threat) {
    if (this.cd > 0) return;
    this.cd = 7; this.rerouted++;
    // keep the corner we are about to take, then head away from the threat
    while (this.nodes.length > 1) this.nodes.pop();
    this.prev = this.nodes[0] === this.prev ? null : this.prev;
    this.extend(threat);
    this.rebuild();
  }

  // advance one step. sense: { threat:{x,z,dist,los}, obstacles:[{x,z,r}], throttle, cap }
  step(dt, sense) {
    const sk = this.sk;
    this.cd = Math.max(0, this.cd - dt);
    this.advanceNodes();
    if (this.d > this.len - 150) { this.extend(sense?.threat); this.rebuild(); }
    const o = _o; this.at(this.d, o);
    let target = Math.min(o.v, this.cap) * (this.stopping ? 0 : 1);
    this.brakingHard = false;
    if (sense) {
      const th = sense.threat;
      if (th && th.los && th.dist < 90) { this.seen += dt; if (this.seen > sk.react && Math.random() < sk.reroute * dt * 0.8) this.sight(th); } else this.seen = Math.max(0, this.seen - dt * 0.5);
      // obstacles in front: swerve around them, brake when too close
      const fx = -Math.sin(this.h), fz = -Math.cos(this.h), rx = Math.cos(this.h), rz = -Math.sin(this.h);
      let want = 0;
      for (const ob of sense.obstacles || []) {
        const dx = ob.x - this.x, dz = ob.z - this.z, ahead = dx * fx + dz * fz, lat = dx * rx + dz * rz - this.off;
        if (ahead < 1 || ahead > 30 + this.speed * 0.6 || Math.abs(lat) > ob.r + 2.4) continue;
        want += lat > 0 ? -sk.swerve : sk.swerve;
        if (ahead < 8 + this.speed * 0.5 && Math.abs(lat) < ob.r + 1.2) { target = Math.min(target, Math.max(4, ahead * 0.9)); this.brakingHard = true; }
        if (ahead < 5.5 && this.speed > 11 && Math.abs(lat) < ob.r + 0.6) this.hit = ob;
      }
      this.offT = Math.max(-6, Math.min(6, want || 0));
      if (sense.hold) target = 0;
    } else this.offT = 0;
    this.off += Math.max(-7 * dt, Math.min(7 * dt, this.offT - this.off));
    const prev = this.speed;
    if (this.speed > target) this.speed = Math.max(target, this.speed - sk.brake * (this.stopping ? 0.7 : 1) * dt);
    else this.speed = Math.min(target, this.speed + sk.accel * dt);
    this.d += this.speed * dt;
    this.at(this.d, o);
    const nx = Math.cos(o.h) , nz = -Math.sin(o.h);
    this.x = o.x + nx * this.off; this.z = o.z + nz * this.off;
    const dh = angDiff(this.h, o.h);
    this.h += dh * Math.min(1, dt * 7);
    this.lat = dh * this.speed * 3;            // lateral accel proxy (roll / tyre smoke)
    this.accel = (this.speed - prev) / Math.max(dt, 1e-3);
  }
  // drop nodes already passed (their arc position was recorded by rebuild)
  advanceNodes() {
    while (this.nodes.length > 1 && this.nodeD[0] != null && this.nodeD[0] < this.d - 8) { this.prev = this.nodes.shift(); this.nodeD.shift(); }
  }
}
const _o = { x: 0, z: 0, h: 0, v: 0 };

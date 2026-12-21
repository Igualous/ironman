import * as THREE from 'three';
import { canvas2d, tex } from '../../gfx.js';

// ---------------------------------------------------------------------------
// Chapter 2 shared kit
//
//  CH2_SUITS      story-only armor definitions (Mark IV, Mark V "suitcase")
//                 built by the regular armor builder from data only
//  ArcRenderer    every electric effect of the chapter (whips, arcs, ground
//                 crawl, discharges) in ONE dynamic additive mesh/draw call
//  Whip           verlet energy whip drawn through the ArcRenderer
//  Breakables     destructible props (cars, screens, barriers, consoles):
//                 plugs into WeaponSystem.havoc so repulsors / missiles /
//                 the unibeam damage them like Free Roam traffic
//  Crowd          instanced spectators / visitors, animated in the vertex
//                 shader (idle, cheer, walk, run, sit, down) — 1 draw call
//  signTexture    canvas signage for fictional sponsors / teams / pavilions
// ---------------------------------------------------------------------------

export const rng = (seed = 1) => { let s = seed >>> 0 || 1; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

// ===========================================================================
// Armor: story-only Marks of the chapter. Free Roam's catalogue is untouched.
// ===========================================================================
export const CH2_SUITS = {
  // the classic plated suit, refined: more segments, deeper panel lines
  mk4: {
    id: 'ch2-mk4', name: 'MARK IV', desc: 'Refined Mark III frame, segmented plating',
    primary: 0xa0121b, secondary: 0xd6a548, glow: 0xa8e2ff,
    stats: { maxSpeed: 95, boostSpeed: 255, accel: 88, maxHealth: 95, maxEnergy: 100, damage: 1.0, fireRate: 4.4, scale: 1.0, missiles: 4, energyRegen: 19 },
    style: {
      design: { face: 'shield', eyes: 'blade', mouth: 'slots', crest: 'brow', pauldron: 'layered', forearm: 'bracer', boot: 'standard', vents: true },
      reactor: 'round', absBands: 4, chestSplit: 2, depth: 0.0072,
      scheme: { upperArm: 'accent', forearm: 'paint', thigh: 'accent', thighSide: 'paint', shin: 'accent', calf: 'paint', cuff: 'accent' },
      extras: ['seams'],
    },
  },
  // the "suitcase" armor: light, silver-and-red, thin plates, quick deploy
  mk5: {
    id: 'ch2-mk5', name: 'MARK V', desc: 'Portable deployment armor — light plating',
    primary: 0xa81822, secondary: 0xb9c0c8, glow: 0xbfeaff,
    stats: { maxSpeed: 70, boostSpeed: 150, accel: 80, maxHealth: 80, maxEnergy: 90, damage: 0.9, fireRate: 4.8, scale: 0.98, missiles: 2, energyRegen: 16 },
    style: {
      design: { face: 'shield', eyes: 'round', mouth: 'slots', crest: 'none', pauldron: 'angular', forearm: 'plain', boot: 'sleek' },
      reactor: 'round', absBands: 4, chestSplit: 1, round: 0.75, gap: 0.0045, micro: 'brushed',
      paint: { metalness: 0.6, roughness: 0.34, clearcoat: 0.6 },
      scheme: { faceplate: 'accent', upperArm: 'accent', forearm: 'accent', thigh: 'paint', thighSide: 'accent', shin: 'paint', calf: 'accent', cuff: 'accent', codpiece: 'accent' },
      extras: ['rivets'],
    },
  },
};

// ===========================================================================
// ArcRenderer: camera-facing ribbons with a soft electric core. Bolts are
// re-jagged several times a second so they crackle; strips are immediate
// mode (rebuilt every frame by whoever owns them, e.g. a whip).
// ===========================================================================
const ARC_MAX_V = 12000;
export class ArcRenderer {
  constructor(scene) {
    this.pos = new Float32Array(ARC_MAX_V * 3);
    this.col = new Float32Array(ARC_MAX_V * 4);
    this.uvv = new Float32Array(ARC_MAX_V);
    this.idx = new Uint32Array(ARC_MAX_V * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aV', new THREE.BufferAttribute(this.uvv, 1).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = g;
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false,
      vertexShader: 'attribute vec4 aCol; attribute float aV; varying vec4 vC; varying float vV; void main(){ vC = aCol; vV = aV; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec4 vC; varying float vV; void main(){ float d = abs(vV); float core = pow(1.0 - d, 2.2); float hot = smoothstep(0.55, 0.0, d); gl_FragColor = vec4(mix(vC.rgb, vec3(1.0), hot * 0.55) * core * vC.a * 1.25, 1.0); }',
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.nv = 0; this.ni = 0;
    this.bolts = [];
    this.cam = new THREE.Vector3();
  }

  // immediate: a ribbon through `pts` (array of Vector3)
  strip(pts, width, color, alpha = 1, taper = 0) {
    const n = pts.length;
    if (n < 2 || this.nv + n * 2 >= ARC_MAX_V) return;
    const base = this.nv;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      _v.subVectors(b, a);
      _v2.subVectors(this.cam, p);
      _v3.crossVectors(_v, _v2);
      const L = _v3.length();
      if (L < 1e-6) _v3.set(width, 0, 0); else _v3.multiplyScalar((width * 0.5) / L);
      const k = taper ? 1 - taper * (i / (n - 1)) : 1;
      _v3.multiplyScalar(k);
      const o = (this.nv) * 3;
      this.pos[o] = p.x + _v3.x; this.pos[o + 1] = p.y + _v3.y; this.pos[o + 2] = p.z + _v3.z;
      this.pos[o + 3] = p.x - _v3.x; this.pos[o + 4] = p.y - _v3.y; this.pos[o + 5] = p.z - _v3.z;
      const c = this.nv * 4;
      this.col[c] = color.r; this.col[c + 1] = color.g; this.col[c + 2] = color.b; this.col[c + 3] = alpha;
      this.col[c + 4] = color.r; this.col[c + 5] = color.g; this.col[c + 6] = color.b; this.col[c + 7] = alpha;
      this.uvv[this.nv] = -1; this.uvv[this.nv + 1] = 1;
      this.nv += 2;
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      this.idx[this.ni++] = a; this.idx[this.ni++] = a + 1; this.idx[this.ni++] = a + 2;
      this.idx[this.ni++] = a + 1; this.idx[this.ni++] = a + 3; this.idx[this.ni++] = a + 2;
    }
  }

  // a jagged lightning path between a and b (fresh randomness each call)
  jag(a, b, { segs = 10, amp = 0.25, out = [] } = {}) {
    out.length = 0;
    _v.subVectors(b, a);
    const L = _v.length();
    const side1 = _v2.crossVectors(_v, Math.abs(_v.y) > 0.9 * L ? _v3.set(1, 0, 0) : UP).normalize();
    const side2 = new THREE.Vector3().crossVectors(_v, side1).normalize();
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const env = Math.sin(t * Math.PI) * amp * L;
      const p = new THREE.Vector3().lerpVectors(a, b, t);
      if (i > 0 && i < segs) p.addScaledVector(side1, (Math.random() - 0.5) * env).addScaledVector(side2, (Math.random() - 0.5) * env);
      out.push(p);
    }
    return out;
  }

  // persistent crackling bolt between two points (or functions returning points)
  bolt(a, b, { life = 0.2, width = 0.08, color = new THREE.Color(0.55, 0.75, 1), amp = 0.22, segs = 10, branches = 1, alpha = 1, rate = 0.05 } = {}) {
    if (this.bolts.length > 160) this.bolts.shift();
    const B = { a, b, life, max: life, width, color: color.clone ? color.clone() : new THREE.Color(color), amp, segs, branches, alpha, rate, t: 0, pts: [], br: [] };
    this.bolts.push(B);
    return B;
  }

  update(dt, camera) {
    this.cam.copy(camera.position);
    // bolts first (they share the buffer with this frame's strips, which
    // owners push *before* update via strip())
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const B = this.bolts[i];
      B.life -= dt; B.t -= dt;
      if (B.life <= 0) { this.bolts.splice(i, 1); continue; }
      const a = typeof B.a === 'function' ? B.a() : B.a, b = typeof B.b === 'function' ? B.b() : B.b;
      if (B.t <= 0 || !B.pts.length) {
        B.t = B.rate;
        this.jag(a, b, { segs: B.segs, amp: B.amp, out: B.pts });
        B.br.length = 0;
        for (let k = 0; k < B.branches; k++) {
          const from = B.pts[1 + Math.floor(Math.random() * (B.pts.length - 2))];
          const end = from.clone().add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(a.distanceTo(b) * 0.35));
          B.br.push(this.jag(from, end, { segs: 5, amp: 0.3, out: [] }));
        }
      }
      const fade = Math.min(1, B.life / Math.min(0.08, B.max)) * B.alpha * (0.75 + Math.random() * 0.25);
      this.strip(B.pts, B.width, B.color, fade);
      for (const br of B.br) this.strip(br, B.width * 0.55, B.color, fade * 0.7, 0.8);
    }
    this.geo.setDrawRange(0, this.ni);
    const P = this.geo.attributes.position, C = this.geo.attributes.aCol, V = this.geo.attributes.aV;
    P.clearUpdateRanges(); C.clearUpdateRanges(); V.clearUpdateRanges(); this.geo.index.clearUpdateRanges();
    P.addUpdateRange(0, this.nv * 3); C.addUpdateRange(0, this.nv * 4); V.addUpdateRange(0, this.nv); this.geo.index.addUpdateRange(0, this.ni);
    P.needsUpdate = C.needsUpdate = V.needsUpdate = this.geo.index.needsUpdate = true;
    this.nv = 0; this.ni = 0;
  }

  // electricity crawling over a surface from a point (ground / car / rail)
  crawl(center, radius, { n = 5, life = 0.5, color, y = 0.05, width = 0.06 } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = radius * (0.4 + Math.random() * 0.6);
      const end = new THREE.Vector3(center.x + Math.cos(a) * r, center.y + y, center.z + Math.sin(a) * r);
      this.bolt(center.clone().setY(center.y + y), end, { life: life * (0.5 + Math.random() * 0.8), width, color, amp: 0.3, segs: 8, branches: 1, rate: 0.04 });
    }
  }

  // electricity running along a polyline (barrier rail, fence, girder)
  along(points, { life = 0.6, color, width = 0.07 } = {}) {
    for (let i = 0; i < points.length - 1; i++) this.bolt(points[i], points[i + 1], { life: life * (0.6 + Math.random() * 0.6), width, color, amp: 0.12, segs: 8, branches: 0, rate: 0.03 });
  }

  clear() { this.bolts.length = 0; }
  dispose() { this.mesh.parent?.remove(this.mesh); this.geo.dispose(); this.mesh.material.dispose(); }
}

// ===========================================================================
// Whip: a verlet chain pinned at the emitter, its tip steered by the owner's
// attack choreography. Rendered as a white-hot core + jittering outer arcs.
// ===========================================================================
export class Whip {
  constructor(arcs, { length = 8, nodes = 22, color = new THREE.Color(0.45, 0.7, 1), ground = () => 0 } = {}) {
    this.arcs = arcs;
    this.n = nodes;
    this.seg = length / (nodes - 1);
    this.length = length;
    this.p = []; this.o = [];
    for (let i = 0; i < nodes; i++) { this.p.push(new THREE.Vector3(0, 0, -i * this.seg)); this.o.push(new THREE.Vector3(0, 0, -i * this.seg)); }
    this.hand = new THREE.Vector3();
    this.handDir = new THREE.Vector3(0, -0.3, -1);
    this.tip = null;          // Vector3 target the tip is pulled toward
    this.tipK = 0;            // 0..1 pull strength
    this.anchor = null;       // { point, node } a wrapped node pinned to a structure
    this.color = color.clone();
    this.energy = 1;          // visual intensity (phase overload > 1)
    this.on = true;
    this.ground = ground;
    this.extend = 1;          // fraction of length deployed (retract / ignite)
    this.tmp = [];
    this.outer = [];
    this.t = Math.random() * 10;
  }

  place(hand) {
    this.hand.copy(hand);
    for (let i = 0; i < this.n; i++) { this.p[i].copy(hand).y -= 0.01 * i; this.p[i].z += i * 0.02; this.o[i].copy(this.p[i]); }
  }

  update(dt) {
    this.t += dt;
    const n = this.n, P = this.p, O = this.o;
    const g = -18 * dt * dt;
    const damp = 0.965;
    for (let i = 1; i < n; i++) {
      const p = P[i], o = O[i];
      const vx = (p.x - o.x) * damp, vy = (p.y - o.y) * damp, vz = (p.z - o.z) * damp;
      o.copy(p);
      p.x += vx; p.y += vy + g; p.z += vz;
      // the energized cord stiffly extends out of the emitter
      const k = (1 - i / n) * 0.02;
      p.addScaledVector(this.handDir, k);
    }
    P[0].copy(this.hand);
    const seg = this.seg * this.extend;
    for (let it = 0; it < 10; it++) {
      if (this.tip && this.tipK > 0) P[n - 1].lerp(this.tip, this.tipK);
      if (this.anchor) P[this.anchor.node].copy(this.anchor.point);
      for (let i = 0; i < n - 1; i++) {
        const a = P[i], b = P[i + 1];
        _v.subVectors(b, a);
        const d = _v.length() || 1e-6;
        const diff = (d - seg) / d;
        if (i === 0) b.addScaledVector(_v, -diff);
        else { a.addScaledVector(_v, diff * 0.5); b.addScaledVector(_v, -diff * 0.5); }
      }
      P[0].copy(this.hand);
    }
    for (let i = 1; i < n; i++) {
      const gy = this.ground(P[i].x, P[i].z) + 0.04;
      if (P[i].y < gy) { P[i].y = gy; O[i].x += (P[i].x - O[i].x) * 0.3; O[i].z += (P[i].z - O[i].z) * 0.3; }
    }
  }

  render() {
    if (!this.on) return;
    const e = this.energy;
    const c = this.color;
    this.arcs.strip(this.p, 0.04 * (0.8 + 0.4 * e), _col.copy(c).lerp(WHITE, 0.4), 0.85);
    // jittering outer filaments
    for (let k = 0; k < (e > 1.2 ? 3 : 2); k++) {
      const out = this.outer[k] || (this.outer[k] = this.p.map(() => new THREE.Vector3()));
      const amp = 0.07 * e;
      for (let i = 0; i < this.n; i++) out[i].copy(this.p[i]).add(_v.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp));
      this.arcs.strip(out, 0.14 * e, c, 0.2 + 0.08 * e, 0.3);
    }
  }

  tipPos() { return this.p[this.n - 1]; }

  // segment/sphere test along the chain: returns the closest node hit or null
  hitSphere(center, r, from = 2) {
    for (let i = from; i < this.n - 1; i++) {
      const a = this.p[i], b = this.p[i + 1];
      _v.subVectors(b, a);
      const L2 = _v.lengthSq() || 1e-6;
      const t = THREE.MathUtils.clamp(_v2.subVectors(center, a).dot(_v) / L2, 0, 1);
      _v3.copy(a).addScaledVector(_v, t);
      if (_v3.distanceToSquared(center) < r * r) return _v3.clone();
    }
    return null;
  }
}
const WHITE = new THREE.Color(1, 1, 1);
const _col = new THREE.Color();

// ===========================================================================
// Breakables: destructible props registered with the WeaponSystem as its
// `havoc` hook (same interface the Free Roam traffic/crowd use).
// ===========================================================================
export class Breakables {
  constructor(mission) {
    this.m = mission;
    this.list = [];
    this.enabled = true;
  }
  // { center, r } sphere or { box: Box3 }; hp; onHit(dmg, at, dir, b); onBreak(at, b)
  add(o) {
    const b = { alive: true, hp: 100, max: o.hp ?? 100, kind: 'car', sparks: true, ...o };
    b.max = b.hp;
    this.list.push(b);
    return b;
  }
  remove(b) { const i = this.list.indexOf(b); if (i >= 0) this.list.splice(i, 1); }
  _rayB(b, origin, dir, maxT) {
    if (b.box) {
      const r = _ray.set(origin, dir);
      const hit = r.intersectBox(b.box, _v3);
      if (!hit) return null;
      const t = hit.distanceTo(origin);
      return t <= maxT ? t : null;
    }
    _v.subVectors(origin, b.center);
    const bq = _v.dot(dir), c = _v.lengthSq() - b.r * b.r;
    const h = bq * bq - c;
    if (h < 0) return null;
    const t = -bq - Math.sqrt(h);
    return t >= 0 && t <= maxT ? t : null;
  }
  raycast(origin, dir, maxT) {
    if (!this.enabled) return null;
    let best = null;
    for (const b of this.list) {
      if (!b.alive || b.noRay) continue;
      const t = this._rayB(b, origin, dir, best ? best.t : maxT);
      if (t !== null) best = { t, kind: b.kind, b };
    }
    return best;
  }
  segment(prev, cur, damage) {
    _v2.subVectors(cur, prev);
    const len = _v2.length();
    if (len < 1e-4) return null;
    _v2.divideScalar(len);
    const h = this.raycast(prev, _v2.clone(), len);
    if (!h) return null;
    const at = prev.clone().addScaledVector(_v2, h.t);
    this.damage(h.b, damage, at, _v2);
    return at;
  }
  hit(h, at, dir, damage) { this.damage(h.b, damage, at, dir); }
  beam(h, at, dir, dps, dt) { this.damage(h.b, dps * dt, at, dir); }
  shot(from, impact) { this.onShot?.(from, impact); }
  blast(pos, radius, damage) {
    for (const b of this.list) {
      if (!b.alive) continue;
      const c = b.center || b.box.getCenter(_v);
      const d = c.distanceTo(pos);
      if (d < radius + (b.r || 2)) this.damage(b, damage * (1 - Math.min(1, d / (radius + 2)) * 0.7), pos, _v2.subVectors(c, pos).normalize(), true);
    }
  }
  damage(b, dmg, at, dir, splash = false) {
    if (!b.alive) return;
    b.hp -= dmg * (b.armor ?? 1);
    b.onHit?.(dmg, at, dir, b, splash);
    if (b.sparks && at && Math.random() < 0.5) this.m.fx.sparks(at.clone(), new THREE.Color(1, 0.75, 0.4));
    if (b.hp <= 0) { b.alive = false; b.onBreak?.(at || b.center, b); }
  }
}
const _ray = new THREE.Ray();

// ===========================================================================
// Crowd: instanced low-poly people. Limbs are tagged per vertex and swung in
// the vertex shader, so thousands of spectators cost one draw call.
//   modes: 0 idle · 1 cheer · 2 walk · 3 run (panic) · 4 seated · 5 seated
//   cheering · 6 down (lying) · 7 work (arms busy)
// Agents with a `goal` walk/run toward it on the CPU (only those move).
// ===========================================================================
let crowdGeo = null;
function personGeometry() {
  if (crowdGeo) return crowdGeo;
  const parts = [];
  const add = (geo, part, tone, x, y, z, sx = 1, sy = 1, sz = 1) => {
    geo = geo.toNonIndexed();
    geo.scale(sx, sy, sz); geo.translate(x, y, z);
    const n = geo.attributes.position.count;
    geo.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(part), 1));
    geo.setAttribute('aTone', new THREE.BufferAttribute(new Float32Array(n).fill(tone), 1));
    geo.deleteAttribute('uv');
    parts.push(geo);
  };
  // torso (shirt), hips (pants), head (skin), hair cap
  add(new THREE.CylinderGeometry(0.17, 0.14, 0.56, 7, 1), 0, 1, 0, 1.2, 0, 1, 1, 0.7);
  add(new THREE.CylinderGeometry(0.15, 0.16, 0.16, 7, 1), 0, 2, 0, 0.88, 0, 1, 1, 0.75);
  add(new THREE.SphereGeometry(0.105, 7, 5), 0, 0, 0, 1.62, -0.005, 0.9, 1.1, 1);
  add(new THREE.SphereGeometry(0.11, 7, 4, 0, Math.PI * 2, 0, Math.PI * 0.5), 0, 3, 0, 1.64, 0.01, 0.92, 1.05, 1);
  // legs (pants) and shoes
  for (const [s, part] of [[-1, 1], [1, 2]]) {
    add(new THREE.CylinderGeometry(0.075, 0.055, 0.84, 5, 1), part, 2, s * 0.085, 0.42, 0);
    add(new THREE.BoxGeometry(0.1, 0.07, 0.22), part, 3, s * 0.085, 0.035, -0.04);
  }
  // arms (shirt sleeve + hand)
  for (const [s, part] of [[-1, 3], [1, 4]]) {
    add(new THREE.CylinderGeometry(0.055, 0.045, 0.6, 5, 1), part, 1, s * 0.22, 1.16, 0);
    add(new THREE.SphereGeometry(0.045, 5, 4), part, 0, s * 0.22, 0.84, 0);
  }
  crowdGeo = mergeSimple(parts);
  crowdGeo.computeBoundingSphere();
  crowdGeo.boundingSphere.radius = 2;
  return crowdGeo;
}
function mergeSimple(list) {
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['aPart', 1], ['aTone', 1]]) {
    const arr = new Float32Array(n * size);
    let o = 0;
    for (const g of list) { arr.set(g.attributes[name].array, o); o += g.attributes[name].array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  return out;
}

const SKIN = [0xe8b89a, 0xd09a78, 0xb07a58, 0x8a5a3e, 0x6a4430, 0xf0c8b0];
const SHIRTS = [0xd8d8d8, 0x2a3a5a, 0xa02020, 0x1a1a1a, 0xe0c040, 0x3a6a3a, 0x4060a0, 0xe07030, 0x806090, 0xf0f0f0, 0x205070, 0xc04060];
const PANTS = [0x2a2c34, 0x3a4a6a, 0x1a1a1a, 0xc8b898, 0x504840, 0x6a6a70];
const HAIR = [0x1a120c, 0x3a2818, 0x6a4a2a, 0xa88a5a, 0x2a2a2a, 0x8a8a8a];

export class Crowd {
  constructor(scene, cap = 600, { shadow = false, palette = null } = {}) {
    const geo = personGeometry().clone();
    const im = new THREE.InstancedMesh(geo, null, cap);
    this.aAnim = new Float32Array(cap * 4);
    this.aPal = new Float32Array(cap * 4);
    geo.setAttribute('aAnim', new THREE.InstancedBufferAttribute(this.aAnim, 4).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aPal', new THREE.InstancedBufferAttribute(this.aPal, 4));
    this.uTime = { value: 0 };
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime; attribute float aPart; attribute float aTone; attribute vec4 aAnim; attribute vec4 aPal;
          varying vec3 vTone;
          vec3 unpackC(float f){ float r = floor(f / 65536.0); float g = floor((f - r * 65536.0) / 256.0); float b = f - r * 65536.0 - g * 256.0; return vec3(r, g, b) / 255.0; }
          vec3 rotX(vec3 p, vec3 piv, float a){ p -= piv; float c = cos(a), s = sin(a); return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c) + piv; }
          vec3 rotZ(vec3 p, vec3 piv, float a){ p -= piv; float c = cos(a), s = sin(a); return vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z) + piv; }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            float ph = aAnim.x + uTime * aAnim.z; float mode = aAnim.y;
            float swing = 0.0, armA = 0.0, armZ = 0.0, bob = 0.0, legLift = 0.0, sit = 0.0;
            if (mode < 0.5) { armA = sin(ph * 0.7) * 0.05; bob = 0.0; }
            else if (mode < 1.5) { armA = -2.6 + sin(ph * 6.0) * 0.35; armZ = 0.35; bob = abs(sin(ph * 6.0)) * 0.08; }
            else if (mode < 2.5) { swing = sin(ph * 6.0) * 0.45; armA = -swing * 0.8; bob = abs(cos(ph * 6.0)) * 0.03; }
            else if (mode < 3.5) { swing = sin(ph * 9.0) * 0.8; armA = -2.2 + sin(ph * 9.0) * 0.5; armZ = 0.25; bob = abs(cos(ph * 9.0)) * 0.07; }
            else if (mode < 5.5) { sit = 1.0; if (mode > 4.5) { armA = -2.5 + sin(ph * 5.0) * 0.4; armZ = 0.3; bob = abs(sin(ph * 5.0)) * 0.05; } }
            else if (mode < 6.5) { armA = -2.8; armZ = 0.4; }
            else { armA = -0.9 + sin(ph * 4.0) * 0.25; }
            float side = (aPart < 1.5 || (aPart > 2.5 && aPart < 3.5)) ? -1.0 : 1.0;
            if (aPart > 0.5 && aPart < 2.5) {
              vec3 hip = vec3(side * 0.085, 0.86, 0.0);
              if (sit > 0.5) {
                if (position.y < 0.45) transformed = rotX(transformed, vec3(0.0, 0.45, 0.0), -1.5);
                transformed = rotX(transformed, hip, 1.5);
              } else transformed = rotX(transformed, hip, swing * side);
            } else if (aPart > 2.5) {
              vec3 sh = vec3(side * 0.22, 1.44, 0.0);
              transformed = rotX(transformed, sh, armA * (mode > 1.5 && mode < 2.5 ? side : 1.0));
              transformed = rotZ(transformed, sh, armZ * side);
            }
            transformed.y += bob - sit * 0.42;
            vTone = aTone < 0.5 ? unpackC(aPal.x) : aTone < 1.5 ? unpackC(aPal.y) : aTone < 2.5 ? unpackC(aPal.z) : unpackC(aPal.w);
          }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTone;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vTone, opacity );');
    };
    mat.customProgramCacheKey = () => 'ch2crowd';
    im.material = mat;
    im.count = 0;
    im.castShadow = shadow;
    im.receiveShadow = false;
    im.frustumCulled = false;
    scene.add(im);
    this.im = im;
    this.cap = cap;
    this.agents = [];
    this.palette = palette;
    this.r = rng(91);
  }

  _pack(c) { const col = new THREE.Color(c); return Math.round(col.r * 255) * 65536 + Math.round(col.g * 255) * 256 + Math.round(col.b * 255); }

  add(pos, yaw = 0, mode = 0, { shirt, pants, scale = 0.94 + Math.random() * 0.14 } = {}) {
    if (this.agents.length >= this.cap) return null;
    const i = this.agents.length;
    const R = this.r;
    const pick = (a) => a[Math.floor(R() * a.length)];
    const P = this.palette;
    this.aPal[i * 4] = this._pack(pick(SKIN));
    this.aPal[i * 4 + 1] = this._pack(shirt ?? pick(P?.shirts || SHIRTS));
    this.aPal[i * 4 + 2] = this._pack(pants ?? pick(P?.pants || PANTS));
    this.aPal[i * 4 + 3] = this._pack(pick(HAIR));
    const a = { i, pos: pos.clone(), yaw, mode, scale, goal: null, speed: 0, phase: R() * 20, rate: 0.85 + R() * 0.3, down: 0, home: pos.clone(), alive: true };
    this.agents.push(a);
    this.im.count = this.agents.length;
    this._write(a);
    this.im.geometry.attributes.aPal.needsUpdate = true;
    return a;
  }

  _write(a) {
    const i = a.i;
    this.aAnim[i * 4] = a.phase; this.aAnim[i * 4 + 1] = a.mode; this.aAnim[i * 4 + 2] = a.rate;
    _q.setFromAxisAngle(UP, a.yaw);
    if (a.mode === 6) _q.multiply(_qd.setFromAxisAngle(_ax.set(1, 0, 0), -Math.PI / 2));
    _s.setScalar(a.scale);
    _v.copy(a.pos); if (a.mode === 6) _v.y += 0.15;
    _m.compose(_v, _q, _s);
    this.im.setMatrixAt(i, _m);
    this._dirty = true;
  }

  set(a, mode) { if (a.mode !== mode) { a.mode = mode; this._write(a); } }

  // send agents within radius of `from` running away from it (to exits)
  panic(from, radius, exits = null) {
    for (const a of this.agents) {
      if (!a.alive || a.mode === 6 || a.mode === 4) continue;
      if (a.pos.distanceTo(from) > radius) continue;
      if (exits?.length) {
        let best = null, bd = Infinity;
        for (const e of exits) { const d = e.distanceTo(a.pos) - _v.subVectors(e, from).length() * 0.5; if (d < bd) { bd = d; best = e; } }
        a.goal = best.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, 0, (Math.random() - 0.5) * 6));
      } else {
        _v.subVectors(a.pos, from).setY(0).normalize().multiplyScalar(25 + Math.random() * 20);
        a.goal = a.pos.clone().add(_v);
      }
      a.speed = 4 + Math.random() * 2.5;
      this.set(a, 3);
    }
  }

  knock(at, radius) {
    let n = 0;
    for (const a of this.agents) {
      if (!a.alive || a.mode === 6) continue;
      if (a.pos.distanceTo(at) < radius) { a.down = 3 + Math.random() * 2; a.goal = null; this.set(a, 6); n++; }
    }
    return n;
  }

  update(dt, ground = null) {
    this.uTime.value += dt;
    for (const a of this.agents) {
      if (a.down > 0) {
        a.down -= dt;
        if (a.down <= 0) { this.set(a, 3); a.goal = a.goal || a.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 40, 0, (Math.random() - 0.5) * 40)); a.speed = 4; }
        continue;
      }
      if (!a.goal) continue;
      _v.subVectors(a.goal, a.pos).setY(0);
      const d = _v.length();
      if (d < 0.6) {
        a.goal = null;
        if (a.onArrive) a.onArrive(a); else this.set(a, a.mode === 3 ? 0 : a.mode);
        this._write(a);
        continue;
      }
      _v.divideScalar(d);
      a.pos.addScaledVector(_v, Math.min(d, a.speed * dt));
      if (ground) a.pos.y = ground(a.pos.x, a.pos.z);
      const want = Math.atan2(-_v.x, -_v.z);
      let dy = want - a.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      a.yaw += dy * Math.min(1, dt * 8);
      this._write(a);
    }
    if (this._dirty) {
      this.im.instanceMatrix.needsUpdate = true;
      this.im.geometry.attributes.aAnim.needsUpdate = true;
      this._dirty = false;
    }
  }

  hide(a) { a.alive = false; a.goal = null; a.scale = 0; this._write(a); }

  dispose() { this.im.parent?.remove(this.im); this.im.dispose(); }
}
const _qd = new THREE.Quaternion();
const _ax = new THREE.Vector3();

// ===========================================================================
// Signage
// ===========================================================================
// Fictional sponsors / teams (no real brands).
export const SPONSORS = ['VELTRA', 'NOVACELL', 'ORION WATCHES', 'KESTREL FUEL', 'MARENNE BANK', 'AXION TELECOM', 'SOLACE', 'HALCYON AIR', 'TERRANOVA', 'LUMEN TYRES', 'BRISA', 'ARGENT'];
export const TEAMS = [
  { name: 'SCUDERIA AURELIA', color: 0xb01818, accent: 0xf0f0f0 },
  { name: 'NORDWIND RACING', color: 0x1a3a8a, accent: 0xf0c020 },
  { name: 'VERITAS GP', color: 0x0a6a5a, accent: 0xe8e8e8 },
  { name: 'HALCYON MOTORSPORT', color: 0xe06a10, accent: 0x101010 },
  { name: 'KITE ENGINEERING', color: 0xd8d8d8, accent: 0x1a1a1a },
  { name: 'MERIDIAN F', color: 0x4a1a6a, accent: 0xf0d040 },
];

const signCache = new Map();
export function signTexture(text, { w = 512, h = 128, bg = '#101418', fg = '#f0f0f0', font = 'bold', size = 0.62, stripe = null, sub = null, border = null, italic = false } = {}) {
  const key = [text, w, h, bg, fg, font, size, stripe, sub, border, italic].join('|');
  if (signCache.has(key)) return signCache.get(key);
  const [c, g] = canvas2d(w, h);
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (stripe) { g.fillStyle = stripe; g.fillRect(0, h * 0.82, w, h * 0.18); g.fillRect(0, 0, w, h * 0.06); }
  if (border) { g.strokeStyle = border; g.lineWidth = h * 0.05; g.strokeRect(h * 0.03, h * 0.03, w - h * 0.06, h - h * 0.06); }
  g.fillStyle = fg;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = h * size * (sub ? 0.8 : 1);
  g.font = `${italic ? 'italic ' : ''}${font} ${fs}px Arial, Helvetica, sans-serif`;
  while (g.measureText(text).width > w * 0.92 && fs > 8) { fs *= 0.92; g.font = `${italic ? 'italic ' : ''}${font} ${fs}px Arial, Helvetica, sans-serif`; }
  g.fillText(text, w / 2, sub ? h * 0.4 : h * 0.52);
  if (sub) { g.font = `${h * 0.18}px Arial`; g.globalAlpha = 0.8; g.fillText(sub, w / 2, h * 0.75); g.globalAlpha = 1; }
  const t = tex(c, { repeat: false });
  signCache.set(key, t);
  return t;
}

// Instanced copies of one geometry/material from a list of Matrix4.
export function instances(geo, mat, matrices, { cast = true, receive = true } = {}) {
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, matrices.length));
  matrices.forEach((m, i) => im.setMatrixAt(i, m));
  im.count = matrices.length;
  im.castShadow = cast; im.receiveShadow = receive;
  im.instanceMatrix.needsUpdate = true;
  im.computeBoundingSphere?.();
  return im;
}

export const MX = (x = 0, y = 0, z = 0, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));

// small flat colour material cache (shared across the chapter)
const flatCache = new Map();
export function flat(color, { rough = 0.6, metal = 0, emissive = 0, ei = 1, side, transparent, opacity } = {}) {
  const key = [color, rough, metal, emissive, ei, side, transparent, opacity].join('|');
  if (flatCache.has(key)) return flatCache.get(key);
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive, emissiveIntensity: ei });
  if (side) m.side = side;
  if (transparent) { m.transparent = true; m.opacity = opacity ?? 0.5; m.depthWrite = false; }
  flatCache.set(key, m);
  return m;
}
export function glowMat(color, ei = 3) { return flat(0x111111, { emissive: color, ei, rough: 0.4 }); }

// HUD-ish world-space helper: is the player behind cover from `from`?
export function covered(world, from, to) { return !world.los(from, to); }

// ===========================================================================
// Shots: pooled enemy energy projectiles (drones, turrets, the boss core).
// One instanced draw call; trails come from the ArcRenderer.
// ===========================================================================
export class Shots {
  constructor(mission, { cap = 160, arcs = null } = {}) {
    this.m = mission;
    this.arcs = arcs;
    const geo = new THREE.SphereGeometry(1, 8, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.im = new THREE.InstancedMesh(geo, mat, cap);
    this.im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.im.frustumCulled = false;
    this.im.count = 0;
    mission.scene.add(this.im);
    this.list = [];
    this.cap = cap;
    this.tr = [new THREE.Vector3(), new THREE.Vector3()];
  }
  // opts: dmg, speed, color, size, life, splash, gravity, onImpact, homing
  fire(from, dir, { dmg = 6, speed = 60, color = 0xff5030, size = 0.18, life = 3, splash = 0, gravity = 0, onImpact = null, homing = 0 } = {}) {
    if (this.list.length >= this.cap) this.list.shift();
    const s = { p: from.clone(), v: dir.clone().normalize().multiplyScalar(speed), dmg, color: new THREE.Color(color), size, life, splash, gravity, onImpact, homing, speed };
    this.list.push(s);
    this.m.fx.flash?.(from, color, 0.3, 0.06);
    return s;
  }
  update(dt, ctl) {
    const W = this.m.world;
    const tp = ctl?.position ? _v.copy(ctl.position).setY(ctl.position.y + 1.0) : null;
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      s.life -= dt;
      if (s.homing && tp) {
        _v2.subVectors(tp, s.p).normalize().multiplyScalar(s.speed);
        s.v.lerp(_v2, Math.min(1, dt * s.homing));
      }
      s.v.y -= s.gravity * dt;
      const prev = _v3.copy(s.p);
      s.p.addScaledVector(s.v, dt);
      let hit = null;
      if (tp && ctl.alive !== false) {
        // segment vs player capsule-ish sphere
        _seg.subVectors(s.p, prev);
        const L2 = _seg.lengthSq() || 1e-6;
        const t = THREE.MathUtils.clamp(_tc.subVectors(tp, prev).dot(_seg) / L2, 0, 1);
        _tc.copy(prev).addScaledVector(_seg, t);
        if (_tc.distanceToSquared(tp) < (0.95 + s.size) ** 2) { hit = 'player'; ctl.takeDamage(s.dmg, prev.clone()); }
      }
      if (!hit && (s.p.y < W.groundHeight(s.p.x, s.p.z) || W.pointInSolid(s.p))) hit = 'world';
      if (!hit && this.m.props && Math.random() < 0.5) { const h = this.m.props.raycast(prev, _seg.subVectors(s.p, prev).normalize(), prev.distanceTo(s.p) + 0.01); if (h && h.b.enemyHits !== false) { hit = 'prop'; this.m.props.damage(h.b, s.dmg * 0.5, s.p, _seg); } }
      if (hit || s.life <= 0) {
        if (hit) {
          this.m.fx.burst(s.p, 8, { speed: 12, color: s.color, size: 1.4, lifetime: 0.3, gravity: 10 });
          if (s.splash) { this.m.fx.explosion(s.p.clone(), s.splash * 0.25); if (tp && hit !== 'player' && s.p.distanceTo(tp) < s.splash) ctl.takeDamage(s.dmg * 0.6 * (1 - s.p.distanceTo(tp) / s.splash), s.p.clone()); }
        }
        s.onImpact?.(s.p, hit);
        this.list.splice(i, 1);
        continue;
      }
      if (n < this.cap) {
        _m.compose(s.p, _q.identity(), _s.setScalar(s.size));
        this.im.setMatrixAt(n, _m);
        this.im.setColorAt(n, s.color);
        n++;
      }
      if (this.arcs) {
        this.tr[0].copy(s.p); this.tr[1].copy(s.p).addScaledVector(s.v, -0.04);
        this.arcs.strip(this.tr, s.size * 2.2, s.color, 0.8);
      }
    }
    this.im.count = n;
    this.im.instanceMatrix.needsUpdate = true;
    if (this.im.instanceColor) this.im.instanceColor.needsUpdate = true;
  }
  clear() { this.list.length = 0; }
}
const _seg = new THREE.Vector3();
const _tc = new THREE.Vector3();

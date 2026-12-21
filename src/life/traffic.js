import * as THREE from 'three';
import { ENV } from '../shared.js';
import { LANE_W } from '../city/layout.js';
import { buildVehicleGeometries, vehicleMaterial } from './vehicles.js';
import { audio } from '../audio.js';
import { MAX } from '../quality.js';
import { districtOf, DISTRICTS } from '../city/districts.js';
import { popOf, TYPE_AFFINITY, carTimeFactor } from './population.js';
import { suitRadius } from '../armor/build.js';

// ---------------------------------------------------------------------------
// Traffic: signal controller + lane-graph vehicle simulation + rendering.
// ---------------------------------------------------------------------------
const G = 17, Y = 3, AR = 2;
const CYCLE = 2 * (G + Y + AR);
const RENDER_DIST = 520;
const PARKED_BASE = 280;   // parked-car budget stays that of the old 280-car pool (heap / draw cost)
const ROAD_F = { mega: 1.5, grand: 1.35, avenue: 1.2, boulevard: 1.0 };

const PALETTE = [0x1a1c20, 0xd8d8d6, 0x8a9096, 0x2a3a5a, 0x7a1418, 0x2d4a32, 0x3c3e44, 0xb0a890, 0x14325c, 0x5a2a5c, 0xc8c2b4, 0x0e0e10];
// variants (wagon, suv2, compact2, pickup2) share the base type's weight; utility = urban maintenance truck
const TYPE_MIX = [['sedan', 0.11], ['wagon', 0.06], ['suv', 0.09], ['suv2', 0.06], ['compact', 0.06], ['compact2', 0.04], ['sports', 0.03], ['pickup', 0.035], ['pickup2', 0.025], ['utility', 0.012], ['taxi', 0.08], ['rideshare', 0.05], ['moto', 0.05], ['bus', 0.04], ['minibus', 0.02], ['van', 0.05], ['delivery', 0.05], ['truck', 0.06], ['garbage', 0.015], ['police', 0.025], ['ambulance', 0.01], ['fire', 0.01]];
// paint per category (instance colour); taxi / emergency stay fixed in _make
const PAL_BRIGHT = [0xd8402a, 0x2f6fb5, 0xf2f2ee, 0x6fa05a, 0xf0a830, 0x4a4a52, 0x9cc4dc, 0xc23a6a, 0x1a1c20];
const PAL_DARK = [0x1a1c20, 0x3c3e44, 0x8a9096, 0x2d4a32, 0x5a4a3a, 0xd8d8d6, 0x14325c, 0x0e0e10];
const PAL_WORK = [0xb8281e, 0x1e3a6a, 0xd8d8d6, 0x3a3d40, 0x6a5a3a, 0x2d4a32, 0xe0e0dc];
const PAL_UTIL = [0xe8a010, 0xf2f2ee, 0xe86a10];
const PAL_VAN = [0xd8d8d6, 0xeeeeea, 0x8a9096, 0x2a3a5a, 0xe0e0dc];
const PAL_BY = { compact: PAL_BRIGHT, compact2: PAL_BRIGHT, rideshare: PAL_BRIGHT, suv: PAL_DARK, suv2: PAL_DARK, pickup: PAL_WORK, pickup2: PAL_WORK, utility: PAL_UTIL, van: PAL_VAN, truck: PAL_VAN };

// durability and body height per type (damage stages: 0 intact · 1 dented
// ≥25% · 2 smoking ≥50% · 3 wrecked)
const HP = { wagon: 110, suv2: 140, compact2: 85, pickup2: 150, utility: 150, sedan: 100, suv: 130, taxi: 100, moto: 45, bus: 280, truck: 250, police: 150, ambulance: 160, compact: 85, rideshare: 85, sports: 95, pickup: 140, van: 150, delivery: 150, minibus: 200, garbage: 300, fire: 320 };
const BODY_H = { wagon: 1.55, suv2: 1.9, compact2: 1.4, pickup2: 1.95, utility: 3.9, sedan: 1.5, suv: 1.85, taxi: 1.55, moto: 1.7, bus: 3.3, truck: 3.4, police: 1.6, ambulance: 2.7, compact: 1.45, rideshare: 1.45, sports: 1.2, pickup: 1.95, van: 2.45, delivery: 2.45, minibus: 2.8, garbage: 3.2, fire: 3.3 };
const MASS = { wagon: 1.1, suv2: 1.35, compact2: 0.8, pickup2: 1.6, utility: 1.9, moto: 0.35, bus: 4, truck: 3.4, suv: 1.3, ambulance: 1.8, compact: 0.8, rideshare: 0.8, sports: 0.9, pickup: 1.5, van: 1.7, delivery: 1.7, minibus: 2.6, garbage: 4.2, fire: 4.4 };
const OFF = new Set(['phys', 'stalled', 'wreck']);   // out of the lane simulation
const _hv = new THREE.Vector3(), _hl = new THREE.Vector3(), _hd = new THREE.Vector3();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();
const _q2 = new THREE.Quaternion(), _yAxis = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color();
let segSeq = 0;
const _vs = new THREE.Sphere(undefined, 9);
const _frustum = new THREE.Frustum(), _pv = new THREE.Matrix4(), _sph = new THREE.Sphere(undefined, 16);   // covers the headlight beam ahead

export class Signals {
  constructor(layout, props) {
    this.props = props;
    this.offsets = new Map();
    for (const n of layout.nodes) {
      // green wave: offsets drift along the avenues
      this.offsets.set(n, ((n.x * 0.02 + n.z * 0.013) % CYCLE + CYCLE) % CYCLE);
    }
    this.time = 0;
    this.timer = 0;
  }
  state(node, axis) {
    if (node.type !== 'signal') return 'g';
    const t = (this.time + this.offsets.get(node)) % CYCLE;
    const half = G + Y + AR;
    const local = axis === 'ns' ? t : (t + half) % CYCLE;
    if (local < G) return 'g';
    if (local < G + Y) return 'y';
    return 'r';
  }
  update(dt) {
    this.time += dt;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 0.2;
    const { heads, lens, ped, pedHeads } = this.props.signals;
    const ON = { r: [6, 0.3, 0.15], y: [6, 3.6, 0.2], g: [0.3, 6, 2.4] };
    const OFF = [0.04, 0.04, 0.04];
    heads.forEach((h, i) => {
      const st = this.state(h.node, h.axis);
      lens.setColorAt(i * 3, _c.setRGB(...(st === 'r' ? ON.r : OFF)));
      lens.setColorAt(i * 3 + 1, _c.setRGB(...(st === 'y' ? ON.y : OFF)));
      lens.setColorAt(i * 3 + 2, _c.setRGB(...(st === 'g' ? ON.g : OFF)));
    });
    if (lens.instanceColor) lens.instanceColor.needsUpdate = true;
    pedHeads.forEach((h, i) => {
      const walk = this.state(h.node, h.axis) === 'g';
      ped.setColorAt(i, walk ? _c.setRGB(3, 3.4, 3.2) : _c.setRGB(4, 1.2, 0.2));
    });
    if (ped.instanceColor) ped.instanceColor.needsUpdate = true;
  }
}

function laneU(road, dir, k) {
  return dir * (road.median / 2 + LANE_W * (k + 0.5));
}
function laneXZ(seg, dir, k, s, out) {
  const u = laneU(seg.road, dir, k);
  if (seg.axis === 'ns') out.set(seg.x - u, 0, s);
  else out.set(s, 0, seg.z + u);
  return out;
}
function travelVec(seg, dir) {
  return seg.axis === 'ns' ? new THREE.Vector3(0, 0, dir) : new THREE.Vector3(dir, 0, 0);
}
const yawOf = (dx, dz) => Math.atan2(-dx, -dz);

export class Traffic {
  constructor(scene, world, signals, quality) {
    this.scene = scene;
    this.world = world;
    this.layout = world.layout;
    this.signals = signals;
    this.quality = quality;
    this.pop = popOf(quality);
    this.env = null;        // set by main (clock for time-of-day density)
    this.crowd = null;      // set by main (drivers bailing out, yielding to crossers)
    this._n = 0; this._cap = 0; this._tune = 0; this._fr = null; this._frame = 0;
    this.geos = buildVehicleGeometries();
    this.mat = vehicleMaterial();
    this.vehicles = [];
    this.parked = [];
    this.highway = [];
    this.danger = [];
    this.alarm = 0;
    this.player = null;
    this.honkCooldown = 0;
    this.buckets = new Map();
    this.rng = Math.random;

    // allocated for the largest preset; setDensity() trims the active lists
    const maxCars = Math.max(MAX.cars, quality.p.cars);
    const segs = this.layout.segments.filter((s) => s.length > 20);
    const weights = segs.map((s) => s.length * s.road.lanes);
    const totalW = weights.reduce((a, b) => a + b, 0);
    const pickSeg = () => {
      let r = Math.random() * totalW;
      for (let i = 0; i < segs.length; i++) { r -= weights[i]; if (r <= 0) return segs[i]; }
      return segs[0];
    };
    const pickType = () => {
      let r = Math.random();
      for (const [t, w] of TYPE_MIX) { r -= w; if (r <= 0) return t; }
      return 'sedan';
    };
    for (let i = 0; i < maxCars; i++) {
      const type = pickType();
      const seg = pickSeg();
      const dir = Math.random() < 0.5 ? 1 : -1;
      const v = this._make(type);
      this._enterSegment(v, seg, dir, Math.random() * (seg.length - 12));
      v.v = v.vmax * (0.5 + Math.random() * 0.5);
      this.vehicles.push(v);
    }

    // parked cars along parking lanes and in lots
    const nParked = Math.floor(PARKED_BASE * 0.9);
    for (const seg of this.layout.segments) {
      const r = seg.road;
      if (!r.parking || this.parked.length >= nParked) continue;
      const uMid = r.median / 2 + r.lanes * LANE_W + r.bike + r.parking / 2;
      for (let s = seg.s0 + 9; s < seg.s1 - 9; s += 6.2) {
        if (Math.random() < 0.45) continue;
        for (const side of [-1, 1]) {
          if (Math.random() < 0.5 || this.parked.length >= nParked) continue;
          const r0 = Math.random(), type = r0 < 0.4 ? 'sedan' : r0 < 0.62 ? 'suv' : r0 < 0.8 ? 'compact' : r0 < 0.88 ? 'pickup' : r0 < 0.94 ? 'van' : r0 < 0.97 ? 'sports' : 'taxi';
          const v = this._make(type);
          v.mode = 'parked';
          const u = side * uMid;
          if (seg.axis === 'ns') { v.x = seg.x - u; v.z = s; v.yaw = side > 0 ? Math.PI : 0; }
          else { v.x = s; v.z = seg.z + u; v.yaw = side > 0 ? -Math.PI / 2 : Math.PI / 2; }
          v.kind = 'parked'; v.home = { x: v.x, y: v.y, z: v.z, yaw: v.yaw };
          this.parked.push(v);
        }
      }
    }
    // lots: the expanded city has many more of them, so fill them to a
    // budget instead of a fixed ratio (keeps the parked count near the old city)
    let lotSlots = 0;
    for (const b of this.layout.blocks) if (b.zone === 'parking') lotSlots += ((b.x1 - b.x0 - 2 * b.sidewalk) / 2.7) * ((b.z1 - b.z0 - 2 * b.sidewalk) / 8);
    const lotFill = Math.min(0.65, (PARKED_BASE * 3.2) / Math.max(1, lotSlots));
    for (const b of this.layout.blocks) {
      if (b.zone !== 'parking') continue;
      const x0 = b.x0 + b.sidewalk, z0 = b.z0 + b.sidewalk, x1 = b.x1 - b.sidewalk, z1 = b.z1 - b.sidewalk;
      for (let x = x0 + 1.35; x < x1 - 1.3; x += 2.7) {
        for (let z = z0; z < z1 - 6; z += 16) {
          for (const off of [3.05, 12.95]) {
            if (Math.random() > lotFill || z + off > z1 - 1) continue;
            const v = this._make(Math.random() < 0.6 ? 'sedan' : 'suv');
            v.mode = 'parked';
            v.x = x; v.z = z + off; v.y = 0.16; v.yaw = off < 8 ? 0 : Math.PI;
            v.kind = 'parked'; v.home = { x: v.x, y: v.y, z: v.z, yaw: v.yaw };
            this.parked.push(v);
          }
        }
      }
    }

    // expressway traffic
    const hw = world.landmarks.highway;
    if (hw && hw.lanes.length) {
      for (const lane of hw.lanes) {
        const n = 7;
        for (let i = 0; i < n; i++) {
          const v = this._make(Math.random() < 0.15 ? 'truck' : Math.random() < 0.5 ? 'sedan' : 'suv');
          v.mode = 'highway';
          v.kind = 'highway';
          v.lane = lane;
          v.hz = lane.z0 + ((i + Math.random() * 0.5) / n) * (lane.z1 - lane.z0);
          v.v = v.vmax = lane.speed * (0.9 + Math.random() * 0.2);
          this.highway.push(v);
        }
      }
      this.deckY = hw.deckY;
    }

    this.all = [...this.vehicles, ...this.parked, ...this.highway];
    this.hurt = new Set();      // vehicles carrying damage, physics or alarms
    this.near = [];             // vehicles near the player (combat queries)
    this.alarms = [];
    this.fires = [];
    this.fx = null;
    this._buildRender(scene);
    this._allMoving = this.vehicles;
    this._allParked = this.parked;
    this._buildSegInfo();
    this.setDensity(quality.p.cars);
    this.engines = [];
    this.sirens = [];
    this.emitterTimer = 0;
  }

  _make(type) {
    const def = this.geos[type];
    const special = type === 'taxi' ? 0xe8b818 : type === 'police' ? 0x101418 : type === 'bus' ? [0x1a5aa8, 0xc8281e, 0xe0e0dc][Math.floor(Math.random() * 3)]
      : type === 'fire' ? 0xb01010 : type === 'garbage' ? 0x2a6a3a : type === 'delivery' ? 0xeeeeea : type === 'minibus' ? [0xe0e0dc, 0x2a7ab8][Math.floor(Math.random() * 2)]
      : type === 'sports' ? [0xc81010, 0xf2b31a, 0x1d4fb8, 0x101010, 0xe8e8e8][Math.floor(Math.random() * 5)] : null;
    const pal = PAL_BY[type] || PALETTE;
    const color = new THREE.Color(special ?? pal[Math.floor(Math.random() * pal.length)]);
    if (special == null || type === 'sports') color.offsetHSL((Math.random() - 0.5) * 0.02, (Math.random() - 0.5) * 0.1, (Math.random() - 0.5) * 0.05);
    return {
      type, def, len: def.len, color,
      x: 0, y: 0, z: 0, yaw: 0, pitch: 0, v: 0, vmax: 0, wheel: 0, brake: 0, siren: 0,
      // visual-only channels, rendered by _render (the driver AI may fill them):
      //   steer  front-wheel angle, rad, + = left (0 → derived from yaw rate)
      //   reverse 1 while reversing (0 → derived from v < 0) · turnSig -1 left / 0 / 1 right (0 → blinks while turning)
      //   brake  continuous 0..1 (already read as such)
      steer: 0, reverse: 0, turnSig: 0, vis: null,
      mode: 'lane', seg: null, dir: 1, k: 0, s: 0, path: null, waitStop: 0, honk: 0,
      emergency: type === 'police' || type === 'ambulance' || type === 'fire',
      kind: 'moving', hp: HP[type] || 100, maxHp: HP[type] || 100, dmg: 0, h: BODY_H[type] || 1.6, w: def.w || 1.9,
      mass: MASS[type] || 1, roll: 0, vx: 0, vy: 0, vz: 0, spin: 0, rollV: 0, pitchV: 0,
      burn: 0, alarm: 0, hitCd: 0, age: 0, blocked: 0, destroyed: false,
      // driver AI / contact state: lane offset (u-space, m) = lane-change + bump spring; perception result; honk cooldown
      off: 0, lcFrom: 0, lcT: 0, lcDur: 0, lcPrep: 0, lcK2: 0, lcDir: 0, lcOff: 0, bump: 0, bumpV: 0, yawOff: 0, yawV: 0,
      perc: null, stopT: 0, panic: 0, honkCd: 0, lcRetry: 0, waitAcc: 0, wantTry: 0, hitLx: 0, hitLz: 0, hitT: -99, ramCd: 0, lastDv: 0,
    };
  }

  _roadSpeed(road) {
    return road.type === 'mega' ? 19 : road.type === 'grand' ? 17 : road.type === 'avenue' ? 15 : road.type === 'boulevard' ? 12.5 : 9.5;
  }

  // choose where to go at the end of this segment, and the lane for it
  _enterSegment(v, seg, dir, prog = 0, k = null) {
    v.mode = 'lane';
    v.seg = seg; v.dir = dir;
    v.vmax = this._roadSpeed(seg.road) * v.def.speed * (0.85 + Math.random() * 0.3);
    const node = dir > 0 ? seg.b : seg.a;
    const cur = travelVec(seg, dir);
    const opts = [];
    for (const e of node.edges) {
      if (e === seg || e.length < 8) continue;
      const nd = e.a === node ? 1 : -1;
      const nv = travelVec(e, nd);
      const dot = cur.dot(nv);
      const cross = cur.x * nv.z - cur.z * nv.x;
      const kind = dot > 0.7 ? 'straight' : cross > 0 ? 'right' : 'left';
      opts.push({ seg: e, dir: nd, kind, w: kind === 'straight' ? 0.55 : kind === 'right' ? 0.27 : 0.18 });
    }
    let next = null;
    if (opts.length) {
      let r = Math.random() * opts.reduce((a, o) => a + o.w, 0);
      for (const o of opts) { r -= o.w; if (r <= 0) { next = o; break; } }
      next = next || opts[0];
    }
    v.next = next;
    const lanes = seg.road.lanes;
    if (k === null) {
      if (!next) k = Math.floor(Math.random() * lanes);
      else if (next.kind === 'right') k = lanes - 1;
      else if (next.kind === 'left') k = 0;
      else k = Math.floor(Math.random() * lanes);
    }
    v.k = Math.min(lanes - 1, k);
    if (v.type === 'bus' || v.type === 'truck' || v.type === 'garbage' || v.type === 'minibus' || v.type === 'delivery') v.k = lanes - 1;
    v.s = dir > 0 ? seg.s0 + prog : seg.s1 - prog;
    v.waitStop = 0;
    this._resetLane(v);
  }

  _resetLane(v) {
    v.off = v.lcFrom = v.lcT = v.lcDur = v.lcPrep = v.lcOff = v.bump = v.bumpV = v.yawOff = v.yawV = 0;
    v.turnSig = 0; v.steer = 0; v.perc = null; v.stopT = 0; v.panic = 0; v.wantTry = 0; v.lcRetry = 0; v.waitAcc = 0;
  }

  _prog(v) { return v.dir > 0 ? v.s - v.seg.s0 : v.seg.s1 - v.s; }

  _buildTurn(v) {
    const n = v.next;
    const node = v.dir > 0 ? v.seg.b : v.seg.a;
    const lanes2 = n.seg.road.lanes;
    const k2 = n.kind === 'right' ? lanes2 - 1 : n.kind === 'left' ? 0 : Math.min(v.k, lanes2 - 1);
    const p0 = laneXZ(v.seg, v.dir, v.k, v.dir > 0 ? v.seg.s1 : v.seg.s0, new THREE.Vector3());
    const s2 = n.dir > 0 ? n.seg.s0 : n.seg.s1;
    const p2 = laneXZ(n.seg, n.dir, k2, s2, new THREE.Vector3());
    const pts = [p0];
    if (node.type === 'roundabout') {
      const C = new THREE.Vector3(node.x, 0, node.z);
      const rr = node.radius + LANE_W * 0.9;
      const aE = Math.atan2(p0.z - C.z, p0.x - C.x), aX = Math.atan2(p2.z - C.z, p2.x - C.x);
      const cur = travelVec(v.seg, v.dir);
      const tanInc = new THREE.Vector3(-Math.sin(aE), 0, Math.cos(aE));
      const inc = (cur.x * tanInc.z - cur.z * tanInc.x) > 0;
      let span = aX - aE;
      if (inc) { while (span <= 0.2) span += Math.PI * 2; } else { while (span >= -0.2) span -= Math.PI * 2; }
      const steps = Math.max(6, Math.ceil(Math.abs(span) / 0.2));
      for (let i = 0; i <= steps; i++) {
        const a = aE + span * (i / steps);
        pts.push(new THREE.Vector3(C.x + Math.cos(a) * rr, 0, C.z + Math.sin(a) * rr));
      }
    } else {
      let p1;
      if (n.kind === 'straight') p1 = p0.clone().lerp(p2, 0.5);
      else p1 = v.seg.axis === 'ns' ? new THREE.Vector3(p0.x, 0, p2.z) : new THREE.Vector3(p2.x, 0, p0.z);
      for (let i = 1; i < 10; i++) {
        const t = i / 10;
        pts.push(new THREE.Vector3(
          (1 - t) * (1 - t) * p0.x + 2 * (1 - t) * t * p1.x + t * t * p2.x, 0,
          (1 - t) * (1 - t) * p0.z + 2 * (1 - t) * t * p1.z + t * t * p2.z
        ));
      }
    }
    pts.push(p2);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    v.path = { pts, cum, len: cum[cum.length - 1], d: 0, k2 };
    v.mode = 'turn';
  }

  _bucketKey(seg, dir, k) { return (seg._ix ?? (seg._ix = ++segSeq)) * 32 + (dir > 0 ? 16 : 0) + k; }

  update(dt, camera, elapsed) {
    void elapsed;
    this.signals.update(dt);
    this.honkCooldown -= dt;
    this.honkReact = (this.honkReact || 0) - dt; this.tireCd = (this.tireCd || 0) - dt;
    for (let i = this.danger.length - 1; i >= 0; i--) { this.danger[i].t -= dt; if (this.danger[i].t <= 0) this.danger.splice(i, 1); }
    this.alarm = Math.max(0, this.alarm - dt * 0.05);
    const player = this.player;
    const camPos = camera ? camera.position : null;
    this._camPos = camPos;
    this._fr = camera?.isCamera ? _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)) : null;
    if (camPos) { this._retune(dt, camPos); this._recycle(camPos); }
    const P = this.pop, far2 = P.carSimFull * P.carSimFull, dtF = dt, fr = ++this._frame;
    const crossers = this.crowd?.crossers;
    if (player && !player.traffic) player.traffic = this;
    // player snapshot for driver perception (null when dead / indoors)
    let PS = null;
    if (player && !player.dead && !player.indoors) {
      PS = this._ps || (this._ps = { x: 0, y: 0, z: 0, vx: 0, vz: 0, r: 0.7 });
      PS.x = player.position.x; PS.y = player.position.y; PS.z = player.position.z;
      PS.vx = player.velocity.x; PS.vz = player.velocity.z;
      PS.r = suitRadius(player.def);
    }

    // lane buckets sorted leader-first
    this.buckets.clear();
    for (const v of this.vehicles) {
      if (v.mode !== 'lane') continue;
      v.prog = this._prog(v);
      const key = this._bucketKey(v.seg, v.dir, v.k);
      let b = this.buckets.get(key);
      if (!b) { b = []; this.buckets.set(key, b); }
      b.push(v);
    }
    for (const b of this.buckets.values()) { b.sort((a, c) => c.prog - a.prog); for (let i = 0; i < b.length; i++) b[i]._bi = i; }

    for (let vi = 0; vi < this.vehicles.length; vi++) {
      const v = this.vehicles[vi];
      if (OFF.has(v.mode)) continue;
      // distant cars tick at a lower rate (dt accumulates)
      let dt = dtF;
      if (camPos) {
        const fx0 = v.x - camPos.x, fz0 = v.z - camPos.z;
        if (fx0 * fx0 + fz0 * fz0 > far2 && !this.danger.length) {
          v.acc = (v.acc || 0) + dtF;
          if (((fr + vi) % P.aiEvery) !== 0) continue;
          dt = v.acc; v.acc = 0;
        }
      }
      let target = v.vmax * (v.emergency && this.alarm > 0.2 ? 1.35 : 1);
      // stalled and wrecked cars in the road ahead: brake, honk, then go round
      if (this.hurt.size) {
        const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
        let blocked = false;
        for (const o of this.hurt) {
          if (!OFF.has(o.mode) || o === v) continue;
          const dx = o.x - v.x, dz = o.z - v.z;
          if (dx * dx + dz * dz > 900) continue;
          const ahead = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
          if (ahead > 0 && ahead < 9 + (v.len + o.len) / 2 && lat < 2.4) { blocked = true; target = Math.min(target, Math.max(0, (ahead - (v.len + o.len) / 2 - 2) * 0.6)); }
        }
        if (blocked) {
          v.blocked += dt;
          if (v.blocked > 1.2 && Math.random() < dt * 0.5) this._honk(v, camera);
          if (v.blocked > 4 && v.mode === 'lane') this._detour(v, camera);
        } else v.blocked = 0;
      }
      // danger zones: everyone slows and stops near combat/explosions
      for (const d of this.danger) {
        const dx = v.x - d.pos.x, dz = v.z - d.pos.z, dd = dx * dx + dz * dz;
        if (dd < d.r * d.r) {
          target = v.emergency ? target * 0.6 : 0; if (Math.random() < dt * 0.3) this._honk(v, camera);
          // right on top of it and stopped: the driver bails out and runs
          if (dd < 28 * 28 && !v.emergency && v.v < 1.5 && !v.bailed && this.crowd && Math.random() < dt * 0.25) {
            v.bailed = 1;
            if (this.crowd.emerge({ x: v.x - Math.cos(v.yaw) * 1.6, z: v.z + Math.sin(v.yaw) * 1.6 }, d.pos)) { v.mode = 'stalled'; v.age = 0; v.v = 0; this.hurt.add(v); }
          }
        }
      }
      // pedestrians on a crosswalk ahead: stop for them
      if (crossers && crossers.length) {
        const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
        for (let ci = 0; ci < crossers.length; ci++) {
          const c = crossers[ci].pos, dx = c.x - v.x, dz = c.z - v.z;
          if (dx > 16 || dx < -16 || dz > 16 || dz < -16) continue;
          const ahead = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
          if (ahead > 0 && ahead < 8 + v.len * 0.5 && lat < 2.6) { target = Math.min(target, Math.max(0, (ahead - v.len * 0.5 - 1.6) * 0.8)); break; }
        }
      }
      // the player on foot / flying low: predicted-path perception (replaces the old "ahead < 12" stop)
      if (PS && (v.mode === 'lane' || v.mode === 'turn')) {
        const ps = this._perceive(v, PS, dt, camera);
        if (ps < target) target = ps;
      } else if (v.perc) { v.perc = null; v.stopT = 0; v.panic = 0; }

      if (v.mode === 'lane') {
        const L = v.seg.length;
        const stopProg = L - 5.4;
        // a car re-seated this frame (recycle clash / lane change) may not be bucketed yet
        const bucket = this.buckets.get(this._bucketKey(v.seg, v.dir, v.k));
        const idx = !bucket ? -1 : bucket[v._bi] === v ? v._bi : bucket.indexOf(v);
        if (idx > 0) {
          const lead = bucket[idx - 1];
          const gap = lead.prog - v.prog - (lead.len + v.len) / 2;
          target = Math.min(target, Math.max(0, (gap - 2.5 - (lead.brake > 0.5 ? 2 + Math.max(0, v.v - lead.v) * 0.8 : 0)) * 0.9));
        }
        this._laneChange(v, dt, camera);
        // intersection control
        const node = v.dir > 0 ? v.seg.b : v.seg.a;
        if (v.prog < stopProg + 0.5) {
          let mustStop = false;
          const toStop = stopProg - v.prog - v.len / 2;
          if (node.type === 'signal') {
            const st = this.signals.state(node, v.seg.axis);
            if (st === 'r' || (st === 'y' && toStop > 6)) mustStop = true;
          } else if (node.type === 'stop') {
            if (v.waitStop < 1.2) mustStop = true;
            if (toStop < 1.5 && v.v < 0.5) v.waitStop += dt;
          }
          // is the exit lane jammed?
          if (!mustStop && v.next) {
            const lanes2 = v.next.seg.road.lanes;
            const k2 = v.next.kind === 'right' ? lanes2 - 1 : v.next.kind === 'left' ? 0 : Math.min(v.k, lanes2 - 1);
            const ob = this.buckets.get(this._bucketKey(v.next.seg, v.next.dir, k2));
            if (ob && ob.length && ob[ob.length - 1].prog < 7 + v.len) mustStop = true;
          }
          if (mustStop) target = Math.min(target, Math.max(0, toStop * 0.8));
          if (mustStop && v.v < 0.3 && toStop < 2 && Math.random() < dt * 0.004) this._honk(v, camera);
        }
        if (v.lcT > 0 && v.v < 1.2 && target > 0.3) target = Math.max(target, 1.2);   // creep while pulling out
        if (v.next && v.next.kind !== 'straight' && !v.lcT && !v.lcPrep && v.prog > L - 28) v.turnSig = v.next.kind === 'left' ? -1 : 1;
        this._accel(v, target, dt);
        v.s += v.dir * v.v * dt;
        const prog = this._prog(v);
        if (prog >= L) {
          if (v.next) this._buildTurn(v);
          else this._respawn(v, camera);
        }
        if (v.mode === 'lane') {
          laneXZ(v.seg, v.dir, v.k, v.s, _p);
          if (v.off !== 0) { if (v.seg.axis === 'ns') _p.x -= v.off; else _p.z += v.off; }
          v.x = _p.x; v.z = _p.z; v.y = 0;
          if (v.seg.yAt) {   // bridge deck: follow the road profile and pitch with it
            v.y = v.seg.yAt(v.s) + 0.06;
            v.pitch = Math.atan2(v.dir * (v.seg.yAt(v.s + 1.5) - v.seg.yAt(v.s - 1.5)), 3);
          } else if (v.pitch) v.pitch = 0;
          const tv = travelVec(v.seg, v.dir);
          v.yaw = yawOf(tv.x, tv.z) + v.yawOff - (v.lcSteer || 0);
        }
      } else if (v.mode === 'turn') {
        target = Math.min(target, v.next.kind === 'straight' ? v.vmax : 7);
        v.turnSig = v.next.kind === 'left' ? -1 : v.next.kind === 'right' ? 1 : 0;
        this._accel(v, target, dt);
        const P = v.path;
        P.d += v.v * dt;
        if (P.d >= P.len) {
          this._enterSegment(v, v.next.seg, v.next.dir, 0, P.k2);
        } else {
          let i = 1;
          while (i < P.cum.length - 1 && P.cum[i] < P.d) i++;
          const a = P.pts[i - 1], b = P.pts[i];
          const t = (P.d - P.cum[i - 1]) / Math.max(1e-4, P.cum[i] - P.cum[i - 1]);
          v.x = a.x + (b.x - a.x) * t; v.z = a.z + (b.z - a.z) * t; v.y = 0; if (v.pitch) v.pitch = 0;
          v.yaw = yawOf(b.x - a.x, b.z - a.z);
        }
      }
      v.wheel += v.v * dt / v.def.r;
      v.siren = v.emergency && this.alarm > 0.2 ? 1 : 0;
    }

    // expressway: simple lane following with wraparound at the portals
    if (this.highway.length) {
      const lanes = new Map();
      for (const v of this.highway) {
        if (v.mode !== 'highway') continue;
        if (!lanes.has(v.lane)) lanes.set(v.lane, []);
        lanes.get(v.lane).push(v);
      }
      for (const [lane, list] of lanes) {
        list.sort((a, b) => (b.hz - a.hz) * lane.dir);
        for (let i = 0; i < list.length; i++) {
          const v = list[i];
          let target = v.vmax;
          if (i > 0) {
            const gap = Math.abs(list[i - 1].hz - v.hz) - (v.len + list[i - 1].len) / 2;
            if (gap > 0) target = Math.min(target, (gap - 6) * 0.7);
          }
          this._accel(v, Math.max(0, target), dt);
          v.hz += lane.dir * v.v * dt;
          if (lane.dir > 0 && v.hz > lane.z1) v.hz = lane.z0;
          if (lane.dir < 0 && v.hz < lane.z0) v.hz = lane.z1;
          const y0 = this.deckY(v.hz), y1 = this.deckY(v.hz + lane.dir * 2);
          v.x = lane.x; v.z = v.hz; v.y = y0 + 0.05;
          v.yaw = lane.dir > 0 ? Math.PI : 0;
          v.pitch = Math.atan2(y1 - y0, 2) * (lane.dir > 0 ? -1 : 1) * -1;
          v.wheel += v.v * dt / v.def.r;
        }
      }
    }

    this._updateHurt(dt, camera);
    this._render(camera);
    this._emitters(dt, camera);
  }

  // v.brake is the continuous brake-light level (0..1) from the real deceleration, smoothed; panic stops may use up to 9 m/s²
  _accel(v, target, dt) {
    const a = target > v.v ? 3.2 : (v.panic > 0 ? 9 : 8);
    const v0 = v.v;
    v.v += Math.sign(target - v.v) * Math.min(Math.abs(target - v.v), a * dt);
    v.v = Math.max(0, v.v);
    const dec = dt > 1e-4 ? (v0 - v.v) / dt : 0;
    const bt = dec > 0.35 ? Math.min(1, 0.4 + dec / 8) : (v.v < 0.2 && target < 0.2 ? 0.6 : 0);
    v.brake += (bt - v.brake) * Math.min(1, dt * (bt > v.brake ? 14 : 6));
    if (v.brake < 0.02) v.brake = 0;
    v.lastDec = dec;
  }

  _respawn(v, camera) {
    // dead end: reappear on a free stretch of road out of view (a fresh car)
    if (camera && this._placeCar(v, camera.position)) return;
    this._heal(v);
    const segs = this.layout.segments;
    for (let tries = 0; tries < 8; tries++) {
      const seg = segs[Math.floor(Math.random() * segs.length)];
      if (seg.length < 20) continue;
      const mid = seg.axis === 'ns' ? new THREE.Vector3(seg.x, 0, (seg.s0 + seg.s1) / 2) : new THREE.Vector3((seg.s0 + seg.s1) / 2, 0, seg.z);
      if (camera && mid.distanceTo(camera.position) < 250) continue;
      this._enterSegment(v, seg, Math.random() < 0.5 ? 1 : -1, 2);
      return;
    }
    this._enterSegment(v, v.seg, -v.dir, 2);
  }

  _honk(v, camera) {
    if (this.honkCooldown > 0 || v.honk > 0) return;
    if (camera && Math.hypot(v.x - camera.position.x, v.z - camera.position.z) > 140) return;
    audio.horn(new THREE.Vector3(v.x, 1, v.z));
    this.honkCooldown = 0.8 + Math.random() * 1.5;
    v.honk = 2;
  }

  // rate-limited horn for reactions to the player: per car (9 s) and one at a time city-wide (3 s)
  _honkAt(v, camera, urgent = false) {
    if (v.honkCd > 0 || (this.honkReact > 0 && !urgent)) return;
    if (this.honkCooldown > 0 || v.honk > 0) return;
    v.honkCd = urgent ? 5 : 9;
    this.honkReact = urgent ? 1.5 : 3;
    this._honk(v, camera);
  }

  // ============================================== driver perception (player)
  // Predicts where the player will be over the next 2.5 s in the car's frame; any sample inside the lane
  // corridor ahead gives a safe speed  vp + sqrt(2·a·(D − margin))  (a ≈ 4 m/s² comfortable, 9 only when
  // the time-to-collision is below 1.2 s). Returns the speed cap (Infinity = nothing to react to).
  _perceive(v, S, dt, camera) {
    const dx = S.x - v.x, dz = S.z - v.z;
    if (dx * dx + dz * dz > 6400) { if (v.perc) { v.perc = null; v.stopT = 0; v.panic = 0; } return Infinity; }
    if (v.honkCd > 0) v.honkCd -= dt;
    if (v.panic > 0) v.panic -= dt;
    if (S.y > v.y + 3.2) { v.perc = null; v.stopT = Math.max(0, v.stopT - dt); return Infinity; }
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw), rx = -fz, rz = fx;
    const a0 = dx * fx + dz * fz, l0 = dx * rx + dz * rz;
    const pa = S.vx * fx + S.vz * fz, pl = S.vx * rx + S.vz * rz;
    const corr = v.w / 2 + S.r + 0.55 + Math.min(0.6, Math.abs(v.off) * 0.5);
    let bestD = Infinity, bestPa = 0;
    for (let t = 0; t <= 2.51; t += 0.25) {
      const la = l0 + pl * t, aa = a0 + pa * t;
      if (aa < -0.5 || Math.abs(la) > corr) continue;
      const D = aa - v.len / 2 - S.r;
      if (D < bestD) { bestD = D; bestPa = Math.max(0, pa); }
      if (aa > 80) break;
    }
    if (bestD === Infinity) { v.perc = null; if (v.v > 0.5) v.stopT = 0; else v.stopT = Math.max(0, v.stopT - dt * 2); return Infinity; }
    const closing = v.v - bestPa;
    const ttc = closing > 0.4 ? Math.max(0, bestD) / closing : Infinity;
    let a = 4, margin = 2.5;
    if (ttc < 1.2 && bestD < 28 && closing > 3 && closing * closing / (2 * Math.max(0.3, bestD - 1)) > 6) {   // truly late: needs > 6 m/s² to stop
      a = 9; margin = 0.8;
      if (v.panic <= 0) {
        v.panic = 1.2;
        this._honkAt(v, camera, true);
        if (this.tireCd <= 0 && audio.tireScreech) { this.tireCd = 2.5; audio.tireScreech(new THREE.Vector3(v.x, 0.3, v.z), 0.7, Math.min(1, closing / 14)); }
      }
    }
    const cap = bestPa + Math.sqrt(2 * a * Math.max(0, bestD - margin));
    const P = v.perc || (v.perc = { D: 0, ttc: 0, cap: 0 });
    P.D = bestD; P.ttc = ttc; P.cap = cap;
    // held up: honk now and then, go round after a few seconds if the next lane is clear
    if (v.v < 0.5) {
      v.stopT += dt;
      if (v.stopT > 2.5 && v.stopT < 40) this._honkAt(v, camera);
    } else v.stopT = Math.max(0, v.stopT - dt);
    return cap;
  }

  // ============================================== controlled lane changes
  _laneFree(v, k2) {
    const seg = v.seg;
    if (k2 < 0 || k2 >= seg.road.lanes || v.mode !== 'lane') return false;
    const prog = this._prog(v);
    if (prog < 4 || prog > seg.length - 32) return false;
    const b = this.buckets.get(this._bucketKey(seg, v.dir, k2));
    if (b) {
      for (const o of b) {
        if (o === v) continue;
        const gap = o.prog - prog;
        if (gap >= 0) { if (gap < 7 + (v.len + o.len) / 2 + Math.max(0, v.v - o.v) * 1.4) return false; }
        else if (-gap < 8 + (v.len + o.len) / 2 + Math.max(0, o.v - v.v) * 2) return false;
      }
    }
    // a follower right behind in my own lane must have room (I stay in its lane for the first half second)
    const own = this.buckets.get(this._bucketKey(seg, v.dir, v.k));
    if (own) for (const o of own) {
      if (o === v || o.prog >= prog) continue;
      if (prog - o.prog < 5 + (v.len + o.len) / 2 + Math.max(0, o.v - v.v) * 0.8) return false;
    }
    // the player inside the target lane's corridor next to / just ahead of me
    const PS = this._ps;
    if (PS && !this.player?.dead && PS.y < v.y + 3.2) {
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      const dx = PS.x - v.x, dz = PS.z - v.z;
      const a0 = dx * fx + dz * fz, l0 = dx * -fz + dz * fx - LANE_W * (k2 - v.k);
      if (Math.abs(l0) < v.w / 2 + PS.r + 0.6 && a0 > -v.len / 2 - 5 && a0 < v.len / 2 + 14) return false;
    }
    for (const sOff of [0, v.dir * 9]) {
      laneXZ(seg, v.dir, k2, v.s + sOff, _hl);
      for (const o of this.hurt) if (OFF.has(o.mode) && Math.hypot(o.x - _hl.x, o.z - _hl.z) < 8) return false;
    }
    return true;
  }

  // ask for a lane change (signal first, execute after 1 s if still free). dirs: preferred order
  requestLaneChange(v, prefer = 0) {
    if (v.mode !== 'lane' || v.lcT > 0 || v.lcPrep > 0 || !v.seg) return false;
    const lanes = v.seg.road.lanes;
    const opts = prefer ? [v.k + prefer, v.k - prefer] : (Math.random() < 0.5 ? [v.k - 1, v.k + 1] : [v.k + 1, v.k - 1]);
    for (const k2 of opts) {
      if (k2 < 0 || k2 >= lanes || !this._laneFree(v, k2)) continue;
      v.lcK2 = k2; v.lcDir = Math.sign(k2 - v.k); v.lcPrep = 1.0; v.turnSig = v.lcDir;
      return true;
    }
    return false;
  }

  _execLaneChange(v) {
    const k2 = v.lcK2;
    if (!this._laneFree(v, k2)) { v.lcPrep = 0; v.turnSig = 0; return false; }
    const road = v.seg.road;
    const old = this.buckets.get(this._bucketKey(v.seg, v.dir, v.k));
    v.lcFrom = laneU(road, v.dir, v.k) - laneU(road, v.dir, k2);
    v.k = k2; v.lcT = 1e-3; v.lcDur = v.v < 3 ? 2.6 : 1.6; v.lcPrep = 0;
    // re-bucket now so cars in the new lane see it this frame
    if (old) { const i = old.indexOf(v); if (i >= 0) old.splice(i, 1); }
    const key = this._bucketKey(v.seg, v.dir, k2);
    let nb = this.buckets.get(key);
    if (!nb) { nb = []; this.buckets.set(key, nb); }
    let j = 0; while (j < nb.length && nb[j].prog > v.prog) j++;
    nb.splice(j, 0, v);
    for (let q = j; q < nb.length; q++) nb[q]._bi = q;
    return true;
  }

  // per-frame lane state: signal → lane change interpolation (offset eases over 1.6 s) → bump spring
  _laneChange(v, dt, camera) {
    if (v.lcPrep > 0) {
      v.lcPrep -= dt; v.turnSig = v.lcDir;
      if (v.lcPrep <= 0) this._execLaneChange(v);
    }
    // stuck behind the player / a stalled car for a while: look for a free neighbour lane
    if (v.lcT <= 0 && v.lcPrep <= 0) {
      v.lcRetry -= dt;
      if (v.stopT > 4 && v.lcRetry <= 0) { v.lcRetry = 1.2; this.requestLaneChange(v); }
      else if (v.wantTry > 0) {
        v.wantTry -= dt;
        if (v.wantTry <= 0) {   // route after a detour: head back to the lane the next turn needs
          const lanes = v.seg.road.lanes;
          const want = !v.next ? v.k : v.next.kind === 'right' ? lanes - 1 : v.next.kind === 'left' ? 0 : v.k;
          if (want !== v.k && this._prog(v) < v.seg.length - 45) { v.wantTry = 1.5; this.requestLaneChange(v, Math.sign(want - v.k)); }
        }
      }
    }
    let heading = 0;
    if (v.lcT > 0) {
      v.lcT += dt;
      const u = Math.min(1, v.lcT / v.lcDur), e = u * u * (3 - 2 * u);
      v.lcOff = v.lcFrom * (1 - e);
      const du = -v.lcFrom * 6 * u * (1 - u) / v.lcDur;           // u-space lateral speed
      heading = Math.atan2(v.dir * du, Math.max(3, v.v));         // + = toward the right
      if (u >= 1) {
        v.lcT = 0; v.lcDur = 0; v.lcOff = 0; v.lcFrom = 0; v.turnSig = 0;
        v.wantTry = 1.0; v.stopT = 0;
      } else v.turnSig = Math.sign(v.lcK2 - v.k + (v.lcFrom ? 0 : 0)) || v.lcDir;
    }
    // collision shove: critically damped springs
    if (v.bump !== 0 || v.bumpV !== 0) {
      v.bumpV += (-16 * v.bump - 8 * v.bumpV) * dt;
      v.bump += v.bumpV * dt;
      if (Math.abs(v.bump) < 0.004 && Math.abs(v.bumpV) < 0.02) v.bump = v.bumpV = 0;
    }
    if (v.yawOff !== 0 || v.yawV !== 0) {
      v.yawV += (-20 * v.yawOff - 9 * v.yawV) * dt;
      v.yawOff += v.yawV * dt;
      if (Math.abs(v.yawOff) < 0.002 && Math.abs(v.yawV) < 0.01) v.yawOff = v.yawV = 0;
    }
    v.off = v.lcOff + v.bump;
    v.lcSteer = heading * 0.8;
    v.steer = heading ? Math.max(-0.45, Math.min(0.45, -heading * 1.3)) : 0;
    void camera;
  }

  // ============================================== player <-> car contact
  // Called by Player._collideVehicles for every penetration (any speed). n = unit horizontal normal from the car
  // to the player, into = closing speed along n (m/s). Masses decide the exchange: J = (1+e)·into·μ.
  playerContact(pl, v, nx, nz, into, px, pz) {
    const mp = pl.mass || 0.6, mc = Math.max(0.2, v.mass);
    const movable = v.mode === 'lane' || v.mode === 'turn' || v.mode === 'phys' || v.mode === 'highway';
    const mu = mp * mc / (mp + mc);
    if (into > 0.3) {
      // player side: bounce / carried away, capped
      const dvp = Math.min(22, 1.15 * into * mu / mp);
      pl.velocity.x += nx * dvp; pl.velocity.z += nz * dvp;
    }
    if (v.ramCd > 0 || into < 1.2) return;
    v.ramCd = 0.4;
    const P = pl.position;
    const point = _hv.set(P.x - nx * 0.5, Math.min(P.y + 1, v.y + v.h * 0.8), P.z - nz * 0.5).clone();
    const J = 1.15 * into * mu;
    const dv = Math.min(14, J / mc);
    v.lastDv = dv;
    const sn = Math.sin(v.yaw), cs = Math.cos(v.yaw);
    const fx = -sn, fz = -cs, rx = cs, rz = -sn;
    const dF = -(nx * fx + nz * fz) * dv, dL = -(nx * rx + nz * rz) * dv;   // car Δv, forward / right components
    v.hitLx = (point.x - v.x) * rx + (point.z - v.z) * rz; v.hitLz = (point.x - v.x) * fx + (point.z - v.z) * fz; v.hitT = this._frame;
    const dmg = into > 3.5 ? 0.09 * mu * into * into : 0;
    if (dmg > 0.8 || into > 4) this.damage(v, dmg, point, null, 'player');
    if (v.destroyed || v.mode === 'phys' && v.hp <= 0) { this.playerHit = { into, nx, nz, fresh: true }; return; }
    const strong = movable ? dv >= 3.5 : dv >= 7;   // parked / stalled cars are braked and heavy: only a real blow moves them
    if (strong && v.mode !== 'highway') {
      this._toPhys(v, _hd.set(-nx * dv * mc, Math.min(1.5, dv * 0.1) * mc, -nz * dv * mc));
    } else if (v.mode === 'lane') {
      // light / medium: nudge speed, slide sideways, swing the nose; the driver brakes and honks
      v.v = Math.max(0, v.v + dF);
      v.bumpV += v.dir * dL * 0.7;
      v.bump = Math.max(-1.2, Math.min(1.2, v.bump));
      v.yawV -= dL * Math.sign(v.hitLz || 1) * 0.1;
      v.panic = Math.max(v.panic, dv > 1.5 ? 0.6 : 0);
      if (dv > 0.8) this._honkAt(v, null, true);
    } else if (v.mode === 'turn') {
      v.v = Math.max(0, v.v + dF);
    } else if (v.mode === 'phys') {
      v.vx -= nx * dv; v.vz -= nz * dv;
    }
    this.playerHit = { into, nx, nz, fresh: true };
    // player reaction (stagger / loss of control scale with the closing speed)
    if (into >= 12) pl.impact?.('vehicle', _hl.set(nx, 0, nz), into);
    else if (into >= 4) { pl.shake = Math.min(1, pl.shake + into * 0.02); }
  }

  carsNear(pos, r, out) {
    out.length = 0;
    const r2 = r * r;
    for (const v of this.near) {
      const dx = v.x - pos.x, dz = v.z - pos.z;
      if (dx * dx + dz * dz < r2) out.push(v);
    }
    return out;
  }

  addDanger(pos, r = 110, t = 12) {
    this.danger.push({ pos: pos.clone(), r, t });
    this.alarm = 1;
  }


  // ======================================================== combat damage
  // Vehicles near a point, for weapon queries (rebuilt once per frame).
  refreshNear(center, r = 320) {
    const n = this.near;
    n.length = 0;
    const r2 = r * r;
    for (const v of this.all) {
      const dx = v.x - center.x, dz = v.z - center.z;
      if (dx * dx + dz * dz < r2) n.push(v);
    }
    return n;
  }

  // segment / ray against each vehicle's yaw-aligned body box: nearest hit
  // { v, t } along origin + dir * t, t in [0, maxT]
  raycast(origin, dir, maxT) {
    let best = null, bt = maxT;
    for (const v of this.near) {
      const hw = v.w / 2 + 0.1, hl = v.len / 2, hh = v.h / 2;
      const cy = v.y + (v.roll > 1.5 || v.roll < -1.5 ? -hh + 0.4 : hh);
      const c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
      // into vehicle space (yaw only)
      const ox = origin.x - v.x, oz = origin.z - v.z;
      const lox = ox * c - oz * sn, loz = ox * sn + oz * c, loy = origin.y - cy;
      const ldx = dir.x * c - dir.z * sn, ldz = dir.x * sn + dir.z * c, ldy = dir.y;
      let t0 = 0, t1 = bt;
      for (const [o, d, h] of [[lox, ldx, hw], [loy, ldy, hh], [loz, ldz, hl]]) {
        if (Math.abs(d) < 1e-6) { if (o < -h || o > h) { t0 = Infinity; break; } continue; }
        let ta = (-h - o) / d, tb = (h - o) / d;
        if (ta > tb) { const q = ta; ta = tb; tb = q; }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 > t1) break;
      }
      if (t0 <= t1 && t0 < bt) { bt = t0; best = v; }
    }
    return best ? { v: best, t: bt } : null;
  }

  // vehicles whose body is within r of a point
  sphere(pos, r, out = []) {
    out.length = 0;
    for (const v of this.near) {
      const dx = v.x - pos.x, dz = v.z - pos.z, dy = v.y + v.h / 2 - pos.y;
      const rr = r + v.len / 2;
      if (dx * dx + dz * dz + dy * dy < rr * rr) out.push(v);
    }
    return out;
  }

  center(v, out = _hv) { return out.set(v.x, v.y + v.h * 0.5, v.z); }

  // Apply damage (+ optional impulse, m/s for a 1-tonne car) to a vehicle.
  damage(v, amount, point, impulse = null, src = 'hit') {
    if (amount <= 0 && !impulse) return;
    const wasStage = v.hp <= 0 ? 3 : v.dmg >= 0.5 ? 2 : v.dmg >= 0.25 ? 1 : 0;
    if (!v.destroyed) {
      v.hp -= amount;
      v.dmg = Math.min(1, Math.max(0, 1 - v.hp / v.maxHp));
    }
    this.hurt.add(v);
    v.age = 0;
    const p = point || this.center(v);
    const stage = v.hp <= 0 ? 3 : v.dmg >= 0.5 ? 2 : v.dmg >= 0.25 ? 1 : 0;
    if (v.hitCd <= 0 && src !== 'beam') {
      v.hitCd = 0.12;
      audio.carCrunch?.(p, Math.min(1, 0.25 + amount / 60 + (stage > wasStage ? 0.25 : 0)));
      if (this.fx) {
        this.fx.sparks(p.clone(), new THREE.Color(1, 0.78, 0.4));
        if (amount > 12) this.fx.debris?.(p.clone(), 0.25 + Math.min(0.5, amount / 120));
      }
    } else if (src === 'beam' && v.hitCd <= 0) {
      v.hitCd = 0.3;
      audio.carCrunch?.(p, 0.2);
    }
    if (stage === 2 && wasStage < 2) audio.glassBreak?.(p, 0.7);
    // parked cars go off when struck
    if (v.kind === 'parked' && v.alarm <= 0 && !v.destroyed) v.alarm = 16 + Math.random() * 8;
    const J = impulse ? impulse.length() / v.mass : 0;
    if (v.hp <= 0 && !v.destroyed) { this._destroy(v, impulse); return; }
    const moving = !OFF.has(v.mode) && v.mode !== 'parked' && v.v > 3;
    if (J > 3.2 || (moving && amount >= 26) || (v.mode === 'phys' && impulse)) this._toPhys(v, impulse);
    else if (moving && stage >= 2) { this._toPhys(v, null); }   // engine dies: it rolls to a stop
  }

  _toPhys(v, impulse) {
    if (v.mode !== 'phys') {
      const sp = OFF.has(v.mode) || v.mode === 'parked' ? 0 : v.v;
      v.vx = -Math.sin(v.yaw) * sp; v.vz = -Math.cos(v.yaw) * sp; v.vy = 0;
      v.spin = (Math.random() - 0.5) * (0.6 + sp * 0.18);
      v.rollV = 0; v.pitchV = 0;
      if (sp > 6) audio.tireScreech?.(this.center(v).clone(), 0.6 + sp * 0.04, Math.min(1, sp / 15));
      v.mode = 'phys';
      v.v = 0;
      v.lcT = v.lcPrep = 0; v.turnSig = 0; v.steer = 0; v.brake = 0;
      this.hurt.add(v);
    }
    if (impulse) {
      const m = v.mass;
      v.vx += impulse.x / m; v.vz += impulse.z / m;
      v.vy += Math.max(0, impulse.y) / m;
      const J = impulse.length() / m;
      v.spin += (Math.random() - 0.5) * J * 0.35;
      if (J > 9) v.rollV += (Math.random() < 0.5 ? -1 : 1) * J * 0.25;
    }
  }

  _destroy(v, impulse) {
    v.destroyed = true;
    v.hp = 0; v.dmg = 1;
    v.burn = 35 + Math.random() * 25;
    v.alarm = 0;
    const c = this.center(v).clone();
    // the fuel tank goes: fireball, the body pops up and flips
    this.fx?.explosion(c, 1.05, true);
    audio.explosion(true, c);
    this._toPhys(v, impulse);
    v.vy += 6 + Math.random() * 4;
    v.rollV += (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 3);
    v.pitchV += (Math.random() - 0.5) * 2;
    v.spin += (Math.random() - 0.5) * 3;
    this.onDestroyed?.(v, c);
  }

  _heal(v) {
    v.hp = v.maxHp; v.dmg = 0; v.destroyed = false; v.burn = 0; v.alarm = 0;
    v.roll = 0; v.pitch = 0; v.vx = v.vy = v.vz = 0; v.spin = v.rollV = v.pitchV = 0;
    v.blocked = 0; v.sunk = false;
    this.hurt.delete(v);
  }

  // put a damaged vehicle back into circulation (only ever out of view)
  _restore(v, camera) {
    this._heal(v);
    if (v.kind === 'parked') { Object.assign(v, { x: v.home.x, y: v.home.y, z: v.home.z, yaw: v.home.yaw }); v.mode = 'parked'; }
    else if (v.kind === 'highway') { v.mode = 'highway'; v.v = v.vmax * 0.5; }
    else this._respawn(v, camera);
  }

  // blocked behind a wreck: controlled lane change when the next lane is clear; wait (retry) while it is busy;
  // turn around only when the lanes are blocked by wrecks too, or after a long wait
  _detour(v, camera) {
    v.blocked = 0;
    const lanes = v.seg.road.lanes;
    if (v.lcT > 0 || v.lcPrep > 0) return;
    let hard = true;
    for (const k of [v.k - 1, v.k + 1]) {
      if (k < 0 || k >= lanes) continue;
      laneXZ(v.seg, v.dir, k, v.s, _hl);
      let wreck = false;
      for (const o of this.hurt) if (OFF.has(o.mode) && Math.hypot(o.x - _hl.x, o.z - _hl.z) < 8) { wreck = true; break; }
      if (!wreck) hard = false;
    }
    v.waitAcc += 4;
    if (this.requestLaneChange(v)) { v.waitAcc = 0; return; }
    if (!hard && v.waitAcc < 40) { v.blocked = 2.6; return; }   // busy lane: wait and look again in ~1.4 s
    v.waitAcc = 0;
    const prog = this._prog(v);
    this._enterSegment(v, v.seg, -v.dir, Math.max(0, v.seg.length - prog - 2));
    void camera;
  }

  _updateHurt(dt, camera) {
    if (!this.hurt.size) {
      if (this._loud) { for (const em of [...this.alarms, ...this.fires]) em?.set(_hl.set(0, -1000, 0), 0); this._loud = false; }
      return;
    }
    this._loud = true;
    const cam = camera ? camera.position : _hd.set(0, 0, 0);
    const W = this.world;
    let fxBudget = 14;
    const alarms = [], fires = [];
    for (const v of this.hurt) {
      v.hitCd -= dt;
      v.age += dt;
      if (v.alarm > 0) { v.alarm -= dt; if (!v.destroyed) alarms.push(v); }
      if (v.mode === 'phys') {
        v.vy -= 24 * dt;
        const px = v.x, pz = v.z;
        v.x += v.vx * dt; v.y += v.vy * dt; v.z += v.vz * dt;
        v.yaw += v.spin * dt; v.roll += v.rollV * dt; v.pitch = (v.pitch || 0) + v.pitchV * dt;
        // buildings: bounce off the wall, crumple a little
        if (W.pointInSolid(_hl.set(v.x, v.y + 0.9, v.z))) {
          v.x = px; v.z = pz;
          const sp = Math.hypot(v.vx, v.vz);
          v.vx *= -0.3; v.vz *= -0.3; v.spin *= -0.5;
          if (sp > 7) this.damage(v, sp * 1.2, this.center(v).clone(), null, 'wall');
        }
        let floor = W.supportHeight(v.x, v.z, v.y + 0.6);
        const water = W.isWater(v.x, v.z) && floor <= W.groundHeight(v.x, v.z) + 0.01;
        if (water) floor -= 2.2;
        if (v.y <= floor) {
          const impact = -v.vy;
          v.y = floor;
          if (water && !v.sunk) { v.sunk = true; this.fx?.splash?.(this.center(v).clone(), 1.6); audio.splash?.(12); v.burn = 0; }
          if (impact > 7) {
            v.vy = impact * 0.28;
            this.damage(v, (impact - 7) * 2.2, this.center(v).clone(), null, 'land');
            this.fx?.dust?.(_hl.set(v.x, v.y, v.z).clone(), 0.8);
          } else v.vy = 0;
          const f = Math.exp(-dt * (water ? 4 : 2.4));
          v.vx *= f; v.vz *= f;
          v.spin *= Math.exp(-dt * 3.5);
          // settle onto the wheels or the roof, whichever is closer
          const r = Math.atan2(Math.sin(v.roll), Math.cos(v.roll));
          const tr = Math.abs(r) > Math.PI / 2 ? Math.sign(r) * Math.PI : 0;
          v.roll = r + (tr - r) * Math.min(1, dt * 6);
          v.rollV *= Math.exp(-dt * 8);
          v.pitch += (0 - v.pitch) * Math.min(1, dt * 6);
          v.pitchV *= Math.exp(-dt * 8);
          if (v.vy === 0 && Math.hypot(v.vx, v.vz) < 0.35 && Math.abs(v.spin) < 0.25) {
            v.mode = v.destroyed ? 'wreck' : 'stalled';
            v.age = 0;
          }
        }
      }
      // smoke and fire, nearest first within budget
      const dx = v.x - cam.x, dz = v.z - cam.z, d2 = dx * dx + dz * dz;
      if (v.burn > 0) { v.burn -= dt; if (d2 < 260 * 260) fires.push(v); }
      if (this.fx && d2 < 220 * 220 && fxBudget > 0 && !v.sunk) {
        const fx = this.fx;
        const hood = _hl.set(v.x - Math.sin(v.yaw) * v.len * 0.32, v.y + v.h * (Math.abs(v.roll) > 1.5 ? 0.2 : 0.85), v.z - Math.cos(v.yaw) * v.len * 0.32);
        if (v.burn > 0) {
          fxBudget -= 2;
          const k = Math.min(1, v.burn / 20);
          const c = this.center(v, _hd);
          for (let i = 0; i < 2; i++) if (Math.random() < dt * 30 * k) {
            fx.spawn(_hv.set(c.x + (Math.random() - 0.5) * v.w, c.y + 0.2, c.z + (Math.random() - 0.5) * v.len * 0.7).clone(),
              new THREE.Vector3((Math.random() - 0.5) * 1.2, 2.5 + Math.random() * 2.5, (Math.random() - 0.5) * 1.2),
              new THREE.Color(1, 0.42 + Math.random() * 0.25, 0.1), 1.6 + Math.random() * 1.4, 0.55 + Math.random() * 0.35, 0.96, -2);
          }
          if (Math.random() < dt * 9) fx.smoke(c.clone().add(_hv.set(0, 1, 0)), new THREE.Vector3((Math.random() - 0.5) * 1.5, 3 + Math.random() * 2, (Math.random() - 0.5) * 1.5), 1.6 + k, 0.4, 0.05);
          if (Math.random() < dt * 1.5) fx.flash?.(c.clone(), 0xff7a30, 0.5 + k * 0.4, 0.35);
        } else if (v.dmg >= 0.5) {
          fxBudget -= 1;
          if (Math.random() < dt * (4 + v.dmg * 6)) fx.smoke(hood.clone(), new THREE.Vector3((Math.random() - 0.5) * 0.8, 1.6 + Math.random(), (Math.random() - 0.5) * 0.8), 0.7 + v.dmg * 0.6, 0.3, v.destroyed ? 0.05 : 0.35);
          if (Math.random() < dt * 0.8) fx.sparks(hood.clone(), new THREE.Color(1, 0.7, 0.3));
        } else if (v.dmg >= 0.25 && Math.random() < dt * 1.2) {
          fx.smoke(hood.clone(), new THREE.Vector3(0, 1.2, 0), 0.4, 0.15, 0.5);
        }
      }
      // recycle once out of sight: wrecks don't vanish in front of you
      const far = d2 > 200 * 200;
      if (far && ((v.mode === 'wreck' && v.age > 60) || (v.mode === 'stalled' && v.age > 30) || (v.sunk && v.age > 20) || (!OFF.has(v.mode) && v.age > 40 && v.alarm <= 0))) {
        this._restore(v, camera);
      } else if (!OFF.has(v.mode) && v.dmg === 0 && v.alarm <= 0 && v.hitCd <= 0) {
        this.hurt.delete(v);
      }
    }
    // audio: the two nearest car alarms, the nearest fire
    alarms.sort((a, b) => ((a.x - cam.x) ** 2 + (a.z - cam.z) ** 2) - ((b.x - cam.x) ** 2 + (b.z - cam.z) ** 2));
    fires.sort((a, b) => ((a.x - cam.x) ** 2 + (a.z - cam.z) ** 2) - ((b.x - cam.x) ** 2 + (b.z - cam.z) ** 2));
    if (audio.ctx) {
      while (this.alarms.length < Math.min(2, alarms.length)) this.alarms.push(audio.createEmitter('alarm'));
      this.alarms.forEach((em, i) => { const v = alarms[i]; if (em) em.set(v ? _hl.set(v.x, 1, v.z) : _hl.set(0, -1000, 0), v ? 1 : 0); });
      if (!this.fires.length && fires.length) this.fires.push(audio.createEmitter('fire'));
      this.fires.forEach((em) => { const v = fires[0]; if (em) em.set(v ? _hl.set(v.x, v.y + 1, v.z) : _hl.set(0, -1000, 0), v ? Math.min(1, v.burn / 15) : 0); });
    }
  }

  // live density (quality preset): the first n moving cars stay active and
  // parked cars are thinned by the same ratio (a hash, so evenly everywhere)
  setDensity(n) {
    this._cap = Math.min(this._allMoving.length, n);
    this.pop = popOf(this.quality);
    this._applyN(this._n ? Math.min(this._n, this._cap) : this._cap, true);
    const ratio = Math.min(1, this._cap / Math.max(1, MAX.cars));
    this.parked = ratio >= 1 ? this._allParked : this._allParked.filter((v, i) => ((Math.imul(i + 1, 2654435761) >>> 0) / 4294967296) < ratio);
    this.all = [...this.vehicles, ...this.parked, ...this.highway];
    this._pnear = null;
  }

  // the first n pooled cars are on the road; newly woken ones are placed out of view
  _applyN(n, force = false) {
    n = Math.max(0, Math.min(n, this._cap));
    if (n === this._n && !force) return;
    const all = this._allMoving, old = this._n;
    this.vehicles = all.slice(0, n);
    this._n = n;
    for (let i = old; i < n; i++) if (!this._placeCar(all[i], this._camPos)) this._placeCar(all[i], null);
    this.all = [...this.vehicles, ...(this.parked || []), ...this.highway];
  }

  // ---- population manager: where cars live, by region and hour ----
  _buildSegInfo() {
    this._segInfo = [];
    for (const seg of this.layout.segments) {
      if (seg.length <= 20) continue;
      const mid = (seg.s0 + seg.s1) / 2, mx = seg.axis === 'ns' ? seg.x : mid, mz = seg.axis === 'ns' ? mid : seg.z;
      const district = districtOf(mx, mz), rf = ROAD_F[seg.road.type] ?? 0.75;
      this._segInfo.push({ seg, mx, mz, half: seg.length / 2, district, tw: (DISTRICTS[district]?.traffic ?? 0.5) * rf, area: seg.length * seg.road.lanes });
    }
  }
  _cands(cam) {
    const hb = Math.round((this.env ? this.env.hours : 12) * 2), C = this._cc;
    if (C && C.hb === hb && (C.x - cam.x) ** 2 + (C.z - cam.z) ** 2 < 40 * 40) return C;
    const R = this.pop.carSpawnMax * 1.15, tf = carTimeFactor(hb / 2);
    const list = [], cum = [];
    let acc = 0, sum = 0, area = 0;
    for (const e of this._segInfo) {
      if (Math.abs(e.mx - cam.x) > R + e.half || Math.abs(e.mz - cam.z) > R + e.half) continue;
      const w = e.area * e.tw * tf;
      acc += w; sum += w; area += e.area;
      list.push(e); cum.push(acc);
    }
    return (this._cc = { x: cam.x, z: cam.z, hb, list, cum, acc, avg: area ? sum / area : 0.3 });
  }
  _visible(x, y, z, cam) {
    if (!this._fr || !cam) return false;
    const dx = x - cam.x, dz = z - cam.z;
    if (dx * dx + dz * dz > 90000) return false;
    _vs.center.set(x, y + 1, z);
    return this._fr.intersectsSphere(_vs);
  }
  // put car v on a free stretch of road within the spawn ring, outside the view, matching the district's mix
  _placeCar(v, cam) {
    const P = this.pop, K = cam ? this._cands(cam) : null;
    if (!K || !K.list.length) return false;
    for (let tries = 0; tries < 14; tries++) {
      let lo = 0, hi = K.cum.length - 1;
      const r = Math.random() * K.acc;
      while (lo < hi) { const m = (lo + hi) >> 1; if (K.cum[m] < r) lo = m + 1; else hi = m; }
      const e = K.list[lo], seg = e.seg;
      const aff = TYPE_AFFINITY[e.district]?.[v.type] ?? 1;
      if (Math.random() > Math.min(1, aff * aff / 4)) continue;
      const dir = Math.random() < 0.5 ? 1 : -1, prog = 6 + Math.random() * Math.max(1, seg.length - 16);
      const s0 = dir > 0 ? seg.s0 + prog : seg.s1 - prog;
      const x = seg.axis === 'ns' ? seg.x : s0, z = seg.axis === 'ns' ? s0 : seg.z;
      const dx = x - cam.x, dz = z - cam.z, d2 = dx * dx + dz * dz;
      if (d2 < P.carSpawnMin * P.carSpawnMin || d2 > P.carSpawnMax * P.carSpawnMax * 1.2) continue;
      if (this._visible(x, seg.yAt ? seg.yAt(s0) : 0, z, cam)) continue;
      this._heal(v);
      this._enterSegment(v, seg, dir, prog);
      // not on top of another car in the same lane
      const key = this._bucketKey(seg, dir, v.k), bk = this.buckets.get(key);
      v.prog = prog;
      let clash = false;
      if (bk) for (const o of bk) if (o !== v && Math.abs(o.prog - prog) < (o.len + v.len) / 2 + 6) { clash = true; break; }
      if (clash) continue;
      if (bk) bk.push(v); else this.buckets.set(key, [v]);
      v.v = v.vmax * (0.55 + Math.random() * 0.4); v.acc = 0; v.blocked = 0; v.bailed = 0;
      laneXZ(seg, dir, v.k, s0, _p); v.x = _p.x; v.z = _p.z; v.y = seg.yAt ? seg.yAt(s0) + 0.06 : 0; v.pitch = 0;
      const tv = travelVec(seg, dir); v.yaw = yawOf(tv.x, tv.z);
      return true;
    }
    return false;
  }
  // cars far from the camera are moved to the ring around it (budgeted per frame)
  _recycle(cam) {
    const r2 = this.pop.carRecycle ** 2;
    let budget = 24;
    for (const v of this.vehicles) {
      if (budget <= 0) break;
      if ((v.mode !== 'lane' && v.mode !== 'turn') || this.hurt.has(v)) continue;
      const dx = v.x - cam.x, dz = v.z - cam.z;
      if (dx * dx + dz * dz > r2) budget -= this._placeCar(v, cam) ? 1 : 0.25;
    }
  }
  _retune(dt, cam) {
    this._tune -= dt;
    if (this._tune > 0 || !this._cap) return;
    this._tune = 0.5;
    const K = this._cands(cam);
    const want = Math.round(this._cap * Math.min(1, Math.max(0.2, K.avg / 0.8)));
    let n = this._n;
    if (want > n) n = Math.min(want, n + 40);
    else for (let k = 0; k < 40 && n > want; k++) {
      const v = this._allMoving[n - 1];
      if (OFF.has(v.mode) || this.hurt.has(v) || this._visible(v.x, v.y, v.z, cam)) break;
      n--;
    }
    this._applyN(n);
  }

  // ------------------------------------------------------------- rendering
  _buildRender(scene) {
    const all = [...this.vehicles, ...this.parked, ...this.highway];
    const counts = {};
    for (const v of all) counts[v.type] = (counts[v.type] || 0) + 1;
    this.meshes = {};
    for (const [type, n] of Object.entries(counts)) {
      const geo = this.geos[type].geo.clone();
      const flags = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      flags.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aFlags', flags);
      const mesh = new THREE.InstancedMesh(geo, this.mat, n);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color());
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      this.meshes[type] = { mesh, flags };
    }
    // one wheel InstancedMesh per rim style (0 alloy · 1 sport · 2 steel/hubcap)
    const wheels = [0, 0, 0];
    for (const v of all) wheels[v.def.wstyle || 0] += v.def.wheels.length;
    this.wheelMeshes = wheels.map((n, st) => {
      const geo = this.geos.wheels[st].clone();
      const wf = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 4), 4);
      wf.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aFlags', wf);
      const wm = new THREE.InstancedMesh(geo, this.mat, Math.max(1, n));
      wm.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      wm.frustumCulled = false;
      wm.castShadow = true;
      wm.count = 0;
      scene.add(wm);
      return { mesh: wm, flags: wf, n: 0 };
    });

    // headlight beams painted on the road at night
    const beamGeo = new THREE.PlaneGeometry(5, 16).rotateX(-Math.PI / 2).translate(0, 0.06, -10);
    this.beamMesh = new THREE.InstancedMesh(beamGeo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uOn: ENV.uCityLights, uWet: ENV.uWet },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform float uOn; uniform float uWet; varying vec2 vUv;
        void main(){
          // clamp: MSAA extrapolates varyings past the edge and pow(<0) is NaN
          float along = clamp(vUv.y, 0.0, 1.0);   // 1 at the car, 0 far ahead
          float w = 0.12 + (1.0 - along) * 0.38;
          float x = abs(vUv.x - 0.5);
          float a = (1.0 - smoothstep(w * 0.6, w, x)) * pow(along, 1.4) * (1.0 - smoothstep(0.85, 1.0, along));
          gl_FragColor = vec4(vec3(1.0, 0.9, 0.72) * a * uOn * (0.16 + uWet * 0.16), 1.0);
        }`,
    }), this.vehicles.length + this.highway.length);
    this.beamMesh.frustumCulled = false;
    this.beamMesh.count = 0;
    scene.add(this.beamMesh);
  }

  _render(camera) {
    const cam = camera ? camera.position : new THREE.Vector3();
    const r2 = RENDER_DIST * RENDER_DIST;
    for (const m of Object.values(this.meshes)) m.n = 0;
    let bn = 0;
    for (const W of this.wheelMeshes) W.n = 0;
    const now = performance.now() / 1000;
    // view-frustum culling per car (sphere padded for shadows and beams)
    const fr = camera?.isCamera ? _frustum.setFromProjectionMatrix(_pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)) : null;
    const draw = (v, moving) => {
      const dx = v.x - cam.x, dz = v.z - cam.z;
      if (dx * dx + dz * dz > r2) return;
      if (fr) { _sph.center.set(v.x, v.y + 1, v.z); if (!fr.intersectsSphere(_sph)) return; }
      const M = this.meshes[v.type];
      const i = M.n++;
      const def = v.def;
      // visual-only suspension / steering / lamp state, derived from the motion (no sim state touched)
      let vis = v.vis;
      if (!vis) vis = v.vis = { t: 0, pv: 0, yaw: 0, p: 0, r: 0, st: 0, sig: 0, sigT: 0 };
      const dt = now - vis.t;
      let dp = 0, dr = 0, st = 0, sig = v.turnSig || 0, rev = v.reverse || (v.v < -0.3 ? 1 : 0);
      if (moving && !OFF.has(v.mode)) {
        if (dt > 0.3 || vis.t === 0) { vis.pv = v.v; vis.yaw = v.yaw; vis.p = 0; vis.r = 0; vis.st = 0; }
        else if (dt > 0.004) {
          const acc = Math.max(-12, Math.min(8, (v.v - vis.pv) / dt));
          let dy = v.yaw - vis.yaw; dy -= Math.round(dy / (Math.PI * 2)) * Math.PI * 2;
          const yr = dy / dt;
          const k = 1 - Math.exp(-dt * 6);
          vis.p += (Math.max(-0.052, Math.min(0.04, acc * 0.0065)) - vis.p) * k;
          vis.r += (Math.max(-0.052, Math.min(0.052, -v.v * yr * 0.0045)) - vis.r) * k;
          const wb = Math.max(1.2, (def.wheels[def.wheels.length - 1][1] - def.wheels[0][1]) * 0.8);
          const stT = v.steer || Math.max(-0.55, Math.min(0.55, Math.atan2(yr * wb, Math.max(1.5, Math.abs(v.v))) * Math.sign(v.v || 1)));
          vis.st += (stT - vis.st) * (1 - Math.exp(-dt * 10));
          if (!sig && v.mode === 'turn' && Math.abs(yr) > 0.12) { vis.sigT = 1.4; vis.sig = Math.sign(yr); }
          vis.pv = v.v; vis.yaw = v.yaw;
          if (vis.sigT > 0) vis.sigT -= dt;
        }
        vis.t = now;
        dp = vis.p; dr = vis.r; st = vis.st;
        if (!sig && vis.sigT > 0) sig = -vis.sig;
      } else if (vis.t) { vis.t = 0; vis.p = 0; vis.r = 0; vis.st = 0; vis.sigT = 0; }
      _q.setFromEuler(_e.set((v.pitch || 0) + dp, v.yaw, (v.roll || 0) + dr, 'YXZ'));
      _m.compose(_p.set(v.x, v.y, v.z), _q, _s.set(1, 1, 1));
      M.mesh.setMatrixAt(i, _m);
      M.mesh.setColorAt(i, v.color);
      M.flags.setXYZW(i, v.alarm > 0 ? (Math.sin(v.alarm * 14) > 0 ? 1 : 0) : v.brake || 0, v.siren || 0, v.dmg + (v.burn > 0 ? Math.min(1, v.burn / 20) + 0.001 : 0), sig + (rev ? 4 : 0));
      // wheels: front axle steers, left side flipped so the rim detail faces out
      const def_ = def.wheels, W = this.wheelMeshes[def.wstyle || 0], sc = def.ww ?? 0.38;
      const fz = def_[0][1];
      const dmgW = v.dmg + (v.burn > 0 ? Math.min(1, v.burn / 20) + 0.001 : 0);
      for (let wi = 0; wi < def_.length; wi++) {
        const wx = def_[wi][0], wz = def_[wi][1];
        const left = wx < 0;
        const steer = wz < fz + 0.5 ? st : 0;
        _e.set(left ? v.wheel : -v.wheel, 0, 0, 'XYZ'); _q.setFromEuler(_e);
        _q2.setFromAxisAngle(_yAxis, steer + (left ? Math.PI : 0));
        _q2.multiply(_q);
        _m2.compose(_p.set(wx, def.r, wz), _q2, _s.set(sc, def.r, def.r));
        _m2.premultiply(_m);
        W.mesh.setMatrixAt(W.n, _m2);
        W.flags.setXYZW(W.n, 0, 0, dmgW, 0);
        W.n++;
      }
      if (moving && v.dmg < 0.7 && !OFF.has(v.mode) && ENV.uCityLights.value > 0.05 && dx * dx + dz * dz < 500 * 500) {
        this.beamMesh.setMatrixAt(bn++, _m);
      }
    };
    for (const v of this.vehicles) draw(v, true);
    for (const v of this.highway) draw(v, true);
    // parked cars: re-gather the nearby set only when the camera has moved
    if (!this._pnear || (cam.x - this._pnx) ** 2 + (cam.z - this._pnz) ** 2 > 20 * 20) {
      this._pnx = cam.x; this._pnz = cam.z;
      this._pnear = this.parked.filter((v) => (v.x - cam.x) ** 2 + (v.z - cam.z) ** 2 < 330 * 330);
    }
    for (const v of this._pnear) {
      if ((v.x - cam.x) ** 2 + (v.z - cam.z) ** 2 < 300 * 300) draw(v, false);
    }
    for (const M of Object.values(this.meshes)) {
      M.mesh.count = M.n;
      M.mesh.instanceMatrix.needsUpdate = true;
      if (M.mesh.instanceColor) M.mesh.instanceColor.needsUpdate = true;
      M.flags.needsUpdate = true;
    }
    for (const W of this.wheelMeshes) { W.mesh.count = W.n; W.mesh.instanceMatrix.needsUpdate = true; W.flags.needsUpdate = true; }
    this.beamMesh.count = bn;
    this.beamMesh.instanceMatrix.needsUpdate = true;
  }

  // nearby engines and sirens get spatial audio voices
  _emitters(dt, camera) {
    if (!audio.ctx || !camera) return;
    this.emitterTimer -= dt;
    for (const v of this.vehicles) if (v.honk > 0) v.honk -= dt;
    if (this.emitterTimer <= 0) {
      this.emitterTimer = 0.5;
      const cam = camera.position;
      const near = this.vehicles.filter((v) => (v.v > 0.5 || v.mode === 'lane') && !OFF.has(v.mode))
        .map((v) => ({ v, d: (v.x - cam.x) ** 2 + (v.z - cam.z) ** 2 + (cam.y ** 2) * 0.5 }))
        .sort((a, b) => a.d - b.d);
      const want = near.slice(0, 4).filter((n) => n.d < 90 * 90).map((n) => n.v);
      while (this.engines.length < want.length) this.engines.push({ em: audio.createEmitter('engine'), v: null });
      this.engines.forEach((e, i) => { e.v = want[i] || null; });
      const sirenWant = this.alarm > 0.2 ? near.filter((n) => n.v.emergency).slice(0, 2).map((n) => n.v) : [];
      while (this.sirens.length < sirenWant.length) this.sirens.push({ em: audio.createEmitter('siren'), v: null });
      this.sirens.forEach((e, i) => { e.v = sirenWant[i] || null; });
    }
    for (const e of this.engines) {
      if (!e.em) continue;
      if (e.v) e.em.set(_p.set(e.v.x, 1, e.v.z), 1, Math.min(1, e.v.v / 15));
      else e.em.set(_p.set(0, -1000, 0), 0, 0);
    }
    for (const e of this.sirens) {
      if (!e.em) continue;
      if (e.v) e.em.set(_p.set(e.v.x, 2, e.v.z), 1);
      else e.em.set(_p.set(0, -1000, 0), 0);
    }
  }

  // density of traffic near a point (for the ambience mix)
  densityNear(pos, r = 120) {
    let n = 0;
    for (let i = 0; i < this.vehicles.length; i += 3) {
      const v = this.vehicles[i];
      if (Math.abs(v.x - pos.x) < r && Math.abs(v.z - pos.z) < r) n++;
    }
    return Math.min(1, n / 8);
  }
}

// ---------------------------------------------------------------------------
// News helicopter circling downtown, spotlight at night.
// ---------------------------------------------------------------------------
export class Helicopter {
  constructor(scene) {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x1c3a6a, metalness: 0.6, roughness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.5, roughness: 0.5 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x223040, metalness: 0.9, roughness: 0.05 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(1.4, 20, 14), mat);
    body.scale.set(1, 0.9, 1.9);
    g.add(body);
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.15, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass);
    canopy.rotation.x = -Math.PI / 2.4;
    canopy.position.set(0, 0.25, -1.4);
    canopy.scale.set(1, 1, 0.9);
    g.add(canopy);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.4, 5.5, 10).rotateX(Math.PI / 2), mat);
    boom.position.set(0, 0.3, 4.2);
    g.add(boom);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.5, 0.9), mat);
    fin.position.set(0, 0.9, 6.8);
    g.add(fin);
    for (const s of [-1, 1]) {
      const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.6, 6).rotateX(Math.PI / 2), dark);
      skid.position.set(s * 1.0, -1.5, 0);
      g.add(skid);
    }
    this.rotor = new THREE.Group();
    this.rotor.position.y = 1.45;
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 5.4).translate(0, 0, 2.7), dark);
      b.rotation.y = (i / 4) * Math.PI * 2;
      this.rotor.add(b);
    }
    g.add(this.rotor);
    this.tail = new THREE.Group();
    this.tail.position.set(0.2, 0.9, 6.8);
    for (let i = 0; i < 2; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.3, 0.12), dark);
      b.rotation.x = i * Math.PI / 2;
      this.tail.add(b);
    }
    g.add(this.tail);
    const blink = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.3, 0.2) }));
    blink.position.set(0, -0.9, 1.6);
    g.add(blink);
    this.blink = blink;
    // searchlight cone
    const cone = new THREE.Mesh(new THREE.ConeGeometry(14, 180, 20, 1, true).translate(0, -90, 0),
      new THREE.MeshBasicMaterial({ color: 0xfff4dc, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    cone.position.set(0, -1.2, -1.6);
    cone.rotation.x = 0.35;
    g.add(cone);
    this.cone = cone;
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    scene.add(g);
    this.group = g;
    this.t = Math.random() * 100;
    this.em = null;
  }
  update(dt, camera) {
    this.t += dt;
    const a = this.t * 0.04;
    const r = 520 + Math.sin(this.t * 0.03) * 180;
    const x = Math.cos(a) * r, z = Math.sin(a) * r - 100;
    const y = 210 + Math.sin(this.t * 0.11) * 25;
    const g = this.group;
    const nx = Math.cos(a + 0.01) * r, nz = Math.sin(a + 0.01) * r - 100;
    g.position.set(x, y, z);
    g.rotation.set(0.08, Math.atan2(-(nx - x), -(nz - z)), -0.18);
    this.rotor.rotation.y += dt * 38;
    this.tail.rotation.x += dt * 60;
    this.blink.visible = Math.sin(this.t * 6) > 0.6;
    this.cone.material.opacity = 0.06 * ENV.uNight.value;
    if (audio.ctx) {
      if (!this.em) this.em = audio.createEmitter('heli');
      this.em?.set(g.position, 1);
    }
    void camera;
  }
}

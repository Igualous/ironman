import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { StoryWorld, pbr, fbm, ridged, vnoise, bakeEnv, practical, flickerLights, setFog, rockGeometry } from '../stage.js';
import { bulb as bulbProp, mats } from '../actors/props.js';
import { Batch, T, detail, lightPool, cable, lightShaft, driftField, softTexture } from './kit.js';

// ---------------------------------------------------------------------------
// The insurgent cave complex (Missions 2–4).
//
// The layout is a set of axis-aligned chambers/tunnels. The same rectangles
// drive everything: walkable space (anything outside them is rock), the
// generated walls (only where no neighbouring chamber continues, so openings
// appear automatically), vaulted noisy ceilings, floors, and collision/LOS
// for the player, cameras and the AI.
// ---------------------------------------------------------------------------
export const CAVE = [
  { id: 'cell', x0: -8, x1: 8, z0: -6, z1: 7, h: 4.4 },
  { id: 'corrA', x0: -1.6, x1: 1.6, z0: -30, z1: -6, h: 3.3 },
  { id: 'hall', x0: -13, x1: 11, z0: -43, z1: -30, h: 5.4 },
  { id: 'corrW', x0: -31, x1: -13, z0: -39.5, z1: -33.5, h: 3.4 },
  { id: 'store', x0: -44, x1: -31, z0: -48, z1: -27, h: 4.8 },
  { id: 'corrN', x0: -2.4, x1: 2.4, z0: -76, z1: -43, h: 3.8 },
  { id: 'mouth', x0: -11, x1: 11, z0: -92, z1: -76, h: 7.5, open: 'z0' },
];

export class CaveWorld extends StoryWorld {
  constructor(rooms, { exterior = null } = {}) {
    super({ height: (x, z) => this._floor(x, z) });
    this.rooms = rooms;
    this.exterior = exterior;   // { z: zLimit, height(x,z) } open ground beyond the mouth
  }
  room(x, z) {
    for (const r of this.rooms) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) return r;
    return null;
  }
  inside(x, z) { return !!this.room(x, z) || (this.exterior && z < this.exterior.z); }
  _floor(x, z) {
    if (this.exterior && z < this.exterior.z) return this.exterior.height(x, z);
    return 0;
  }
  ceiling(x, z) {
    const r = this.room(x, z);
    if (!r) return this.exterior && z < this.exterior.z ? 1e4 : -1;
    // vault: lower near the walls
    const u = Math.min(x - r.x0, r.x1 - x), v = Math.min(z - r.z0, r.z1 - z);
    const e = Math.min(u, v, 2.5) / 2.5;
    return r.h * (0.72 + 0.28 * Math.sqrt(e));
  }
  pointInSolid(p) {
    if (!this.inside(p.x, p.z)) return true;
    if (p.y > this.ceiling(p.x, p.z)) return true;
    return this.solid.pointInSolid(p);
  }
  pushOut(pos, radius, height, stepUp) {
    super.pushOut(pos, radius, height, stepUp);
    // keep the circle inside the union of chambers
    if (this._circleInside(pos, radius)) return;
    let best = null, bd = Infinity;
    const cands = this.rooms.slice();
    for (const r of cands) {
      const x = THREE.MathUtils.clamp(pos.x, r.x0 + radius, r.x1 - radius);
      const z = THREE.MathUtils.clamp(pos.z, r.z0 + radius, r.z1 - radius);
      const d = (x - pos.x) ** 2 + (z - pos.z) ** 2;
      if (d < bd) { bd = d; best = [x, z]; }
    }
    if (this.exterior && pos.z < this.exterior.z + radius) {
      const d = 0;
      if (d < bd) return;
    }
    if (best) { pos.x = best[0]; pos.z = best[1]; }
  }
  _circleInside(p, r) {
    const pts = [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]];
    return pts.every(([dx, dz]) => this.inside(p.x + dx, p.z + dz));
  }
}

// ---------------------------------------------------------------------------
// Geometry: walls are displaced columns (big bulges, wind-cut strata ledges,
// fine grain), welded so normals are smooth; ceilings vault and sag with
// drips; floors carry baked cavity shading (vertex colour) toward the walls.
// Dressing: mine-style timber sets in the tunnels, the bulb string with its
// cable, rock drips, rubble, a fissure letting a shaft of daylight (or
// moonlight) into the hall, drifting dust. Bulbs are virtual lights served by
// the preset's light pool; the cell keeps up to two real shadow casters.
// ---------------------------------------------------------------------------
export function buildCave(mission, { rooms = CAVE, exterior = null, bulbs = true, dim = 1, shaft = exterior ? 'night' : 'day' } = {}) {
  const scene = mission.scene;
  const Q = detail(mission);
  const world = new CaveWorld(rooms, { exterior });
  mission.world = world;
  const rockMat = pbr('cave', { scale: 3.5, color: 0xc8b090 });
  const floorMat = pbr('cave', { scale: 2.5, color: 0xd6bc9a, seed: 13 });
  const propRock = pbr('cave', { scale: 2.5, color: 0xb8a080 });
  rockMat.vertexColors = true;
  floorMat.vertexColors = true;

  const quad = (arr, uvArr, colArr, a, b, c, d, ua, ub, uc, ud, ca, cb, cc, cd) => {
    arr.push(...a, ...b, ...c, ...a, ...c, ...d);
    uvArr.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud);
    for (const k of [ca, cb, cc, ca, cc, cd]) colArr.push(k, k * 0.97, k * 0.94);
  };
  // wall relief: large bulges, strata ledges, grain
  const disp = (x, y, z) => {
    const big = (fbm(x * 0.3 + z * 0.21, y * 0.35 + (x - z) * 0.13, 4) - 0.5) * 1.5;
    const bulge = (ridged(x * 0.11 + z * 0.13 + 4, y * 0.18, 3) - 0.55) * 0.9;
    const band = Math.floor(y * 1.6 + vnoise(x * 0.2, z * 0.2) * 1.5);
    const ledge = (vnoise(band * 3.7, (x + z) * 0.08) - 0.5) * 0.18;
    const mid = (fbm(x * 0.75 + 11, z * 0.75 + y * 0.9, 3) - 0.5) * 0.55;
    const grain = (fbm(x * 1.7, z * 1.7 + y, 2) - 0.5) * 0.25;
    return big + bulge + ledge + mid + grain;
  };
  const step = Q.lo ? 0.75 : 0.5;
  rockMat.side = THREE.DoubleSide;
  const ceilMat = rockMat.clone(); ceilMat.side = THREE.DoubleSide;
  for (const r of rooms) {
    const wallPos = [], wallUv = [], wallCol = [];
    const ceilPos = [], ceilUv = [], ceilCol = [];
    const floorPos = [], floorUv = [], floorCol = [];
    const edges = [
      { ax: 'x', fixed: r.z0, a0: r.x0, a1: r.x1, n: [0, 1], key: 'z0' },
      { ax: 'x', fixed: r.z1, a0: r.x0, a1: r.x1, n: [0, -1], key: 'z1' },
      { ax: 'z', fixed: r.x0, a0: r.z0, a1: r.z1, n: [1, 0], key: 'x0' },
      { ax: 'z', fixed: r.x1, a0: r.z0, a1: r.z1, n: [-1, 0], key: 'x1' },
    ];
    for (const e of edges) {
      if (r.open === e.key) continue;
      const H = r.h;
      // walls rise past the ceiling's edge so the vault never shows a gap
      const top = H * 0.8 + 0.9;
      const rows = Math.ceil(top / (step * 0.9));
      for (let a = e.a0 - 0.6; a < e.a1 + 0.6; a += step) {
        const am = a + step / 2;
        const px = e.ax === 'x' ? am : e.fixed - e.n[0] * 0.3;
        const pz = e.ax === 'x' ? e.fixed - e.n[1] * 0.3 : am;
        if (rooms.some((o) => o !== r && px > o.x0 && px < o.x1 && pz > o.z0 && pz < o.z1)) continue;
        if (exterior && pz < exterior.z) continue;
        for (let j = 0; j < rows; j++) {
          const y0 = (j / rows) * top, y1 = ((j + 1) / rows) * top;
          const P = (aa, y) => {
            const bx = e.ax === 'x' ? aa : e.fixed, bz = e.ax === 'x' ? e.fixed : aa;
            const lean = Math.pow(Math.min(1, y / H), 2.2) * 1.15;
            const d = disp(bx, y, bz) * 0.85 - 0.3 + lean;
            return [bx + e.n[0] * d, y, bz + e.n[1] * d, d];
          };
          const A = P(a, y0), B = P(a + step, y0), C = P(a + step, y1), D = P(a, y1);
          // recesses and the wall foot are darker (cavity / soot)
          const ao = (p) => THREE.MathUtils.clamp(0.78 + p[3] * 0.25, 0.4, 1) * (0.62 + 0.38 * THREE.MathUtils.smoothstep(p[1], 0, 1.1));
          const flip = e.n[0] + e.n[1] > 0 ? e.ax === 'x' : e.ax === 'z';
          if (flip) quad(wallPos, wallUv, wallCol, A.slice(0, 3), B.slice(0, 3), C.slice(0, 3), D.slice(0, 3), [a, y0], [a + step, y0], [a + step, y1], [a, y1], ao(A), ao(B), ao(C), ao(D));
          else quad(wallPos, wallUv, wallCol, A.slice(0, 3), D.slice(0, 3), C.slice(0, 3), B.slice(0, 3), [a, y0], [a, y1], [a + step, y1], [a + step, y0], ao(A), ao(D), ao(C), ao(B));
        }
      }
    }
    // ---- ceiling + floor grids ----
    const sx = Math.max(2, Math.ceil((r.x1 - r.x0) / 0.9)), sz = Math.max(2, Math.ceil((r.z1 - r.z0) / 0.9));
    const cy = (x, z) => {
      const u = Math.min(x - r.x0, r.x1 - x), v = Math.min(z - r.z0, r.z1 - z);
      const e = THREE.MathUtils.clamp(Math.min(u, v) / 3, 0, 1);
      return r.h * (0.8 + 0.2 * Math.sqrt(e)) + (fbm(x * 0.4, z * 0.4, 3) - 0.5) * 1.1 + (ridged(x * 0.25 + 7, z * 0.25, 3) - 0.5) * 0.7 + 0.15;
    };
    const fy = (x, z) => (fbm(x * 0.6 + 3, z * 0.6, 2) - 0.5) * 0.08;
    const edgeAO = (x, z) => {
      const u = Math.min(x - r.x0, r.x1 - x), v = Math.min(z - r.z0, r.z1 - z);
      let m = Math.min(u, v);
      // openings into neighbouring rooms are not walls
      for (const o of rooms) if (o !== r && x > o.x0 - 0.5 && x < o.x1 + 0.5 && z > o.z0 - 0.5 && z < o.z1 + 0.5) m = 3;
      if (exterior && z < r.z0 + 2 && r.open === 'z0') m = Math.max(m, 3);
      return (0.55 + 0.45 * THREE.MathUtils.smoothstep(m, 0, 1.6)) * (0.9 + fbm(x * 0.5, z * 0.5, 2) * 0.2);
    };
    for (let i = 0; i < sx; i++) for (let k = 0; k < sz; k++) {
      const x0 = r.x0 - 0.4 + (i / sx) * (r.x1 - r.x0 + 0.8), x1 = r.x0 - 0.4 + ((i + 1) / sx) * (r.x1 - r.x0 + 0.8);
      const z0 = r.z0 - 0.4 + (k / sz) * (r.z1 - r.z0 + 0.8), z1 = r.z0 - 0.4 + ((k + 1) / sz) * (r.z1 - r.z0 + 0.8);
      const cc = (x, z) => 0.55 + 0.3 * THREE.MathUtils.clamp((cy(x, z) - r.h * 0.8) / 1.2, 0, 1);
      quad(ceilPos, ceilUv, ceilCol, [x0, cy(x0, z0), z0], [x1, cy(x1, z0), z0], [x1, cy(x1, z1), z1], [x0, cy(x0, z1), z1], [x0, z0], [x1, z0], [x1, z1], [x0, z1], cc(x0, z0), cc(x1, z0), cc(x1, z1), cc(x0, z1));
      quad(floorPos, floorUv, floorCol, [x0, fy(x0, z0), z0], [x0, fy(x0, z1), z1], [x1, fy(x1, z1), z1], [x1, fy(x1, z0), z0], [x0, z0], [x0, z1], [x1, z1], [x1, z0], edgeAO(x0, z0), edgeAO(x0, z1), edgeAO(x1, z1), edgeAO(x1, z0));
    }
    // one shell per chamber: point-light shadow faces and the camera cull
    // whole chambers instead of re-drawing the entire complex
    if (wallPos.length) mk(wallPos, wallUv, wallCol, rockMat, 'caveWalls', false, true);
    mk(ceilPos, ceilUv, ceilCol, ceilMat, 'caveCeiling', false, !!exterior);
    mk(floorPos, floorUv, floorCol, floorMat, 'caveFloor', false, true);
  }
  function mk(pos, uv, col, mat, name, crease, cast) {
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    // walls keep crisp rock edges (creased normals); vaults/floors weld smooth
    if (crease) g = toCreasedNormals(g, THREE.MathUtils.degToRad(28));
    else { g = mergeVertices(g, 1e-3); g.computeVertexNormals(); }
    const m = new THREE.Mesh(g, mat);
    m.castShadow = cast;
    m.receiveShadow = true;
    m.name = name;
    scene.add(m);
    return m;
  }
  // ---- dressing batch: rubble, drips, timber sets, bulbs + cable ----
  const B = new Batch({ cell: 24 });
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const rg = [0, 1, 2].map((i) => rockGeometry(1, { seed: 70 + i, detail: Q.lo ? 1 : 2, squash: 0.6 }));
  for (const r of rooms) {
    const n = Math.round(((r.x1 - r.x0) + (r.z1 - r.z0)) * (0.6 + Q.density * 0.5));
    for (let i = 0; i < n; i++) {
      const side = Math.floor(rnd() * 4);
      let x = r.x0 + rnd() * (r.x1 - r.x0), z = r.z0 + rnd() * (r.z1 - r.z0);
      if (side === 0) z = r.z0 + 0.3; else if (side === 1) z = r.z1 - 0.3; else if (side === 2) x = r.x0 + 0.3; else x = r.x1 - 0.3;
      if (!world._circleInside({ x: x + (side === 2 ? 0.5 : side === 3 ? -0.5 : 0), z: z + (side === 0 ? 0.5 : side === 1 ? -0.5 : 0) }, 0.1)) continue;
      const s = 0.12 + Math.pow(rnd(), 2) * 0.55;
      B.add(rg[i % 3], propRock, T(x, 0, z, rnd() * 6, 0, 0, s, s * (0.6 + rnd() * 0.5), s), { cast: s > 0.4 });
      // gravel spill around bigger stones
      if (s > 0.35) for (let k = 0; k < 3; k++) B.add(rg[(i + k) % 3], propRock, T(x + (rnd() - 0.5) * 1.2, 0, z + (rnd() - 0.5) * 1.2, rnd() * 6, 0, 0, 0.05 + rnd() * 0.08), { cast: false });
    }
    // drips / hanging rock knobs from the ceiling
    const nd = Math.round((r.x1 - r.x0) * (r.z1 - r.z0) * 0.05 * Q.density);
    for (let i = 0; i < nd; i++) {
      const x = r.x0 + 0.8 + rnd() * (r.x1 - r.x0 - 1.6), z = r.z0 + 0.8 + rnd() * (r.z1 - r.z0 - 1.6);
      const top = world.ceiling(x, z) + 0.35;
      const s = 0.15 + rnd() * 0.35;
      B.add(rg[i % 3], propRock, T(x, top, z, rnd() * 6, Math.PI, 0, s, s * (1.4 + rnd() * 1.2), s), { cast: false });
    }
  }
  // timber sets in the tunnels (every ~5 m), like a worked mine
  const wood = mats.wood();
  const iron = mats.iron();
  const post = new THREE.BoxGeometry(0.18, 1, 0.18), beam = new THREE.BoxGeometry(1, 0.2, 0.2);
  for (const r of rooms) {
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    if (Math.min(w, d) > 6.5) continue;
    const along = w > d;
    const L = along ? w : d;
    for (let t = 2.5; t < L - 1.5; t += 5) {
      const c = along ? r.x0 + t : r.z0 + t;
      const span = along ? d : w;
      const h = Math.min(world.ceiling(along ? c : r.x0 + 0.3, along ? r.z0 + 0.3 : c), world.ceiling(along ? c : r.x1 - 0.3, along ? r.z1 - 0.3 : c)) - 0.12;
      for (const sd of [-1, 1]) {
        const off = sd * (span / 2 - 0.12);
        const px = along ? c : (r.x0 + r.x1) / 2 + off, pz = along ? (r.z0 + r.z1) / 2 + off : c;
        B.add(post, wood, T(px, h / 2, pz, 0, 0, sd * 0.04, 1, h, 1));
      }
      const mx = along ? c : (r.x0 + r.x1) / 2, mz = along ? (r.z0 + r.z1) / 2 : c;
      B.add(beam, wood, T(mx, h - 0.1, mz, along ? Math.PI / 2 : 0, 0, 0, span - 0.05, 1, 1));
      // iron strap
      B.add(beam, iron, T(mx, h - 0.1, mz, along ? Math.PI / 2 : 0, 0, 0, 0.1, 1.05, 1.05), { cast: false });
    }
  }

  // ---- light: dim warm bulbs strung along ceilings, cool bounce ----
  scene.environment = bakeEnv(mission.renderer, { room: true, tint: 0x806850 });
  scene.environmentIntensity = 0.3 * dim;
  scene.add(new THREE.HemisphereLight(0x8a7458, 0x2a2018, 0.5 * dim));
  scene.fog = new THREE.FogExp2(0x241a12, 0.022);
  setFog({ heightK: 0.0, ground: 0, sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Color(0x302418) });
  const lights = [];
  const pool = lightPool(mission);
  const cableMat = mats.dark();
  if (bulbs) {
    const shadowBudget = Q.shadows ? 2 : 0;
    let shadows = 0;
    const bulbGeo = bulbProp(0.9);
    for (const r of rooms) {
      const len = Math.max(r.x1 - r.x0, r.z1 - r.z0);
      const n = Math.max(1, Math.round(len / 9));
      let prev = null;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        const along = r.x1 - r.x0 > r.z1 - r.z0;
        const x = along ? r.x0 + t * (r.x1 - r.x0) : (r.x0 + r.x1) / 2;
        const z = along ? (r.z0 + r.z1) / 2 : r.z0 + t * (r.z1 - r.z0);
        const top = world.ceiling(x, z) - 0.2;
        // bulb hanging 0.9 m under its ceiling hook (cable up, bulb down)
        B.addObject(bulbGeo, T(x, top - 0.05 - 0.9, z), { cast: false });
        const lp = new THREE.Vector3(x, top - 1.0, z);
        const opts = { color: 0xffb36a, intensity: 26 * dim, distance: 16, decay: 1.4, flicker: 0.25 };
        if (shadows < shadowBudget && r.id !== 'mouth') {
          shadows++;
          lights.push(practical(scene, lp, { ...opts, shadow: true }));
        } else lights.push(pool.add(lp, opts));
        // the cable runs bulb to bulb along the ceiling, then down the wall
        const hook = new THREE.Vector3(x, top + 0.05, z);
        if (prev) cable(B, cableMat, prev, hook, { sag: 0.25, r: 0.01 });
        prev = hook;
      }
      if (prev && r.id === 'cell') cable(B, cableMat, prev, new THREE.Vector3(r.x1 - 0.4, 0.3, r.z1 - 1.2), { sag: 0.6, r: 0.012 });
    }
  }
  const real = lights.filter((l) => l.isLight);
  // the bulbs' cube shadows are the most expensive pass in the cave: refresh
  // them in turn at a reduced rate, and only while the camera is close by
  const shadowed = real.filter((l) => l.castShadow);
  for (const l of shadowed) { l.shadow.autoUpdate = false; l.shadow.needsUpdate = true; }
  let sf = 0;
  mission.onUpdate(() => {
    flickerLights(real, mission.time);
    if (!shadowed.length) return;
    sf++;
    const l = shadowed[sf % shadowed.length];
    if (sf % 2 === 0 && l.position.distanceToSquared(mission.camera.position) < 900) l.shadow.needsUpdate = true;
  });
  B.build(scene, { name: 'caveDressing' });

  // ---- a fissure in the hall ceiling: daylight (or moonlight) shaft ----
  const hall = rooms.find((r) => r.id === 'hall');
  if (hall && shaft) {
    const day = shaft === 'day';
    const sx = hall.x0 + (hall.x1 - hall.x0) * 0.3, sz = (hall.z0 + hall.z1) / 2 + 1.5;
    const top = world.ceiling(sx, sz);
    const beam = lightShaft({ top: new THREE.Vector3(sx, top + 0.4, sz), bottom: new THREE.Vector3(sx + 1.4, 0, sz + 0.6), r0: 0.35, r1: 1.4, color: day ? 0xffe2b0 : 0x9ab4e0, opacity: day ? 0.35 : 0.18 });
    scene.add(beam);
    const crack = new THREE.Mesh(new THREE.CircleGeometry(0.5, 12).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: day ? 0xfff0d0 : 0x6a7fa8, toneMapped: false, fog: false }));
    crack.scale.set(1.6, 1, 0.7);
    crack.position.set(sx, top - 0.05, sz);
    scene.add(crack);
    const spot = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 3.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: softTexture(), color: day ? 0x705434 : 0x1a2434, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
    spot.position.set(sx + 1.4, 0.03, sz + 0.6);
    spot.scale.set(1.3, 1, 1);
    scene.add(spot);
    mission.onUpdate(() => { beam.material.uniforms.uTime.value = mission.time; });
  }
  // dust hanging in the bulb light
  const P = mission.story.quality.p.particles ?? 1;
  scene.add(driftField(mission, { count: Math.round(260 * P), box: [18, 4, 18], color: 0xffd8a0, size: 0.03, opacity: 0.4, wind: [0.08, 0.02, 0.05], ground: () => 0.1 }));
  return { world, rockMat, floorMat, lights };
}

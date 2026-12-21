import * as THREE from 'three';
import { StoryWorld, makeSky, bakeEnv, sunLight, setFog, rockGeometry, fbm, ridged, vnoise, pbr, texSet } from '../stage.js';
import { makeRng } from '../../gfx.js';
import {
  detail, scatter, instanceCuller, mountainRing, shrubGeometry, grassGeometry, treeGeometry, vegetationMaterial,
  gravelSet, driftField, T,
} from './kit.js';

// ---------------------------------------------------------------------------
// Afghan desert: a dirt road winding along a valley floor between eroded,
// stratified canyon walls, side gullies, dune fields, gravel flats and
// hollows, boulder fields, cliff outcrops, scrub, dry grass, gnarled trees,
// three layers of distant ranges fading into the haze, blowing sand.
// Used by the ambush (M1) and the village (M7); the cave exterior (M4) uses
// desertGround() from here for its terrain material and far ranges.
//   opts.road(z) -> x of the road centre (or null for no road)
//   opts.valley  half-width of the flat floor before the walls rise
//
// Performance: the terrain grid follows the road (dense across the floor,
// sparse toward the mountains), vertex count, rock/plant counts and particle
// counts scale with the preset; rocks/plants are chunked InstancedMeshes with
// draw distances; the road is painted by the terrain shader (no ribbon mesh).
// ---------------------------------------------------------------------------
export function buildDesert(mission, {
  seed = 3, size = 1600, seg = 260, road = (z) => Math.sin(z * 0.006) * 18, valley = 26, wallHeight = 55,
  center = new THREE.Vector3(), sunDir = new THREE.Vector3(0.55, 0.62, 0.35), timeOfDay = 'day', rocks = 260, flatAreas = [],
} = {}) {
  const scene = mission.scene;
  const Q = detail(mission);
  const rng = makeRng(seed * 977);
  void size; void seg;

  // ---------------- terrain ----------------
  const flat = (x, z) => {
    let k = 1;
    for (const f of flatAreas) {
      const d = Math.hypot(x - f.x, z - f.z);
      k = Math.min(k, THREE.MathUtils.smoothstep(d, f.r, f.r + (f.blend ?? 30)));
    }
    return k;
  };
  const S = THREE.MathUtils.smoothstep;
  const heightAt = (x, z) => {
    const rx = road ? road(z) : center.x;
    const dRoad = road ? Math.abs(x - rx) : Math.hypot(x - center.x, z - center.z);
    const d = road ? dRoad : dRoad * 0.4;
    let floor = fbm(x * 0.012 + seed, z * 0.012, 4) * 3.2 - 1.2 + fbm(x * 0.08, z * 0.08, 2) * 0.35;
    // dune field and hollows in the open floor (never on the road shoulders)
    const open = S(dRoad, 14, 48);
    const wdx = x * 0.82 + z * 0.57 + fbm(x * 0.006, z * 0.006 + seed, 3) * 70;
    const ph = ((wdx / 34) % 1 + 1) % 1;
    const prof = ph < 0.72 ? ph / 0.72 : (1 - ph) / 0.28;   // gentle windward, steep lee
    const duneMask = S(fbm(x * 0.004 + 9, z * 0.004 - seed, 3), 0.42, 0.62);
    floor += open * duneMask * Math.pow(prof, 1.6) * 3.2;
    floor -= open * S(fbm(x * 0.011 + 40, z * 0.011, 3), 0.6, 0.74) * 2.4;
    // canyon walls: domain-warped ridges, a sharper scarp, side gullies
    const wall = S(d, valley, valley + 120);
    const scarp = S(d, valley + 6, valley + 26);
    const wx = x + (fbm(x * 0.004, z * 0.004 + 5, 3) - 0.5) * 120, wz = z + (fbm(x * 0.004 + 3, z * 0.004, 3) - 0.5) * 120;
    let cliffs = (ridged(wx * 0.006 + seed, wz * 0.006, 5) * 0.8 + fbm(wx * 0.02, wz * 0.02, 3) * 0.4) * wallHeight;
    const gully = S(1 - Math.abs(fbm(wx * 0.009 + 21, wz * 0.009, 3) * 2 - 1), 0.86, 0.98);
    cliffs *= 1 - gully * 0.55;
    let h = floor + (wall * 0.6 + scarp * 0.4) * cliffs;
    // terraced erosion benches on the walls (sedimentary layers)
    const tm = ((h % 7) + 7) % 7;
    h -= wall * (tm > 5.2 ? (tm - 5.2) * 0.7 : 0);
    // far mountains: high, irregular ranges closing the valley in every direction
    const far = Math.max(
      road ? S(dRoad, 260, 1150) : S(Math.hypot(x - center.x, z - center.z), 420, 1100),
      S(Math.abs(z - center.z), 720, 1000),
    );
    if (far > 0) {
      const m = ridged(wx * 0.0021, wz * 0.0021 + seed, 6);
      h += far * (Math.pow(m, 1.5) * 330 + fbm(x * 0.001, z * 0.001 + seed, 2) * 120);
    }
    // road bed: slightly sunken and smoothed
    if (road) {
      const bed = 1 - S(dRoad, 3.2, 7);
      h = h * (1 - bed * 0.85) + bed * (floor * 0.25 - 0.15);
    }
    const fk = flat(x, z);
    return h * fk + (1 - fk) * (floor * 0.15);
  };

  const world = new StoryWorld({ height: heightAt });
  mission.world = world;

  // ---------------- terrain mesh: grid that follows the road ----------------
  const NX = Math.round(70 + 60 * Q.density);          // segments per side
  const NZ = Math.round(170 + 190 * Q.density);
  const W = 1450, L = 2050;
  const pos = new Float32Array((2 * NX + 1) * (NZ + 1) * 3);
  const uvs = new Float32Array((2 * NX + 1) * (NZ + 1) * 2);
  const ao = new Float32Array((2 * NX + 1) * (NZ + 1));
  const warp = (u) => Math.sign(u) * Math.pow(Math.abs(u), 1.85);
  let vi = 0;
  for (let j = 0; j <= NZ; j++) {
    const v = j / NZ * 2 - 1;
    const z = center.z + (road ? v * L / 2 : warp(v) * L / 2);
    const cx = road ? road(z) : center.x;
    for (let i = -NX; i <= NX; i++) {
      const x = cx + warp(i / NX) * W;
      const h = heightAt(x, z);
      pos[vi * 3] = x; pos[vi * 3 + 1] = h; pos[vi * 3 + 2] = z;
      uvs[vi * 2] = x; uvs[vi * 2 + 1] = z;
      // cavity term: hollows/creases darker, crests lighter
      const r = 5 + Math.abs(x - cx) * 0.02;
      const lap = (heightAt(x + r, z) + heightAt(x - r, z) + heightAt(x, z + r) + heightAt(x, z - r)) / 4 - h;
      ao[vi] = THREE.MathUtils.clamp(0.82 - lap * 0.09, 0.35, 1);
      vi++;
    }
  }
  const idx = [];
  const RW = 2 * NX + 1;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < 2 * NX; i++) {
    const a = j * RW + i, b = a + RW;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tg.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  tg.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  tg.setIndex(idx);
  tg.computeVertexNormals();
  tg.computeBoundingSphere();

  const night = timeOfDay === 'night';
  const dusk = timeOfDay === 'dusk';
  const groundMat = desertGroundMaterial({ road, center, L, color: 0xe8d4b0 });
  const ground = new THREE.Mesh(tg, groundMat);
  ground.receiveShadow = true;
  ground.name = 'desertTerrain';
  scene.add(ground);

  // ---------------- rocks ----------------
  const rockMat = pbr('rock', { scale: 3, color: 0xf6dcb6 });
  const outcropMat = pbr('rock', { scale: 7, color: 0xffe2bc, seed: 5 });
  const rockGeosS = [0, 1, 2, 3].map((i) => rockGeometry(1, { seed: i * 7 + seed, detail: 1, squash: 0.55 + i * 0.08, rough: 0.4 }));
  const rockGeosL = [0, 1, 2].map((i) => rockGeometry(1, { seed: i * 11 + seed + 3, detail: Q.lo ? 2 : 3, squash: 0.6 + i * 0.1, rough: 0.38 }));
  const slabGeo = [0, 1].map((i) => strataRock(seed + i * 5, Q.lo ? 2 : 3));
  const small = [[], [], [], []], large = [[], [], []], slabs = [[], []], pebbles = [];
  const inRoad = (x, z, m) => road && Math.abs(x - road(z)) < m;
  const span = 620;
  // boulders: big ones (with colliders) are the same on every preset
  for (let i = 0; i < rocks; i++) {
    const x = center.x + (rng() - 0.5) * span * 1.4, z = center.z + (rng() - 0.5) * span * 2;
    const rr = rng(), s = 0.4 + Math.pow(rng(), 3) * 4;
    if (inRoad(x, z, 8)) continue;
    const y = heightAt(x, z) - s * 0.18;
    if (s > 1.2) {
      large[i % 3].push(T(x, y, z, rr * 6, (rng() - 0.5) * 0.3, (rng() - 0.5) * 0.3, s, s * (0.7 + rng() * 0.4), s));
      world.addBox(x, y - 1, z, s * 1.4, s * 0.55 + 1, s * 1.4, 'rock');
    } else if (rng() < Q.density) small[i % 4].push(T(x, y, z, rr * 6, 0, 0, s));
  }
  // boulder clusters at the foot of the walls (talus)
  for (let i = 0; i < 260 * Q.density; i++) {
    const z = center.z + (rng() - 0.5) * span * 2.2;
    const side = rng() < 0.5 ? -1 : 1;
    const rx = road ? road(z) : center.x;
    const x = rx + side * (valley + 4 + rng() * 40);
    const s = 0.3 + Math.pow(rng(), 2.5) * 2.2;
    small[i % 4].push(T(x, heightAt(x, z) - s * 0.2, z, rng() * 6, 0, 0, s));
  }
  // cliff outcrops: stratified slabs leaning out of the steep walls
  const grad = (x, z) => {
    const e = 2;
    return [(heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e), (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e)];
  };
  let tries = 0, outN = 0;
  const outMax = Math.round(170 * (0.5 + Q.density * 0.5));
  while (outN < outMax && tries++ < 4000) {
    const z = center.z + (rng() - 0.5) * 1500;
    const rx = road ? road(z) : center.x;
    const x = rx + (rng() < 0.5 ? -1 : 1) * (valley + 22 + rng() * 260);
    if (flat(x, z) < 1) continue;
    const [gx, gz] = grad(x, z);
    const sl = Math.hypot(gx, gz);
    if (sl < 0.6) continue;
    const s = 5 + rng() * 14 * (0.6 + sl * 0.4);
    const yaw = Math.atan2(gx, gz);
    const y = heightAt(x, z) - s * 0.25;
    slabs[outN % 2].push(T(x, y, z, yaw + (rng() - 0.5) * 0.5, -Math.min(0.9, sl * 0.5), (rng() - 0.5) * 0.25, s * (1.2 + rng()), s * (0.5 + rng() * 0.4), s));
    if (s > 7 && Math.abs(x - rx) < valley + 80) world.addBox(x, y, z, s * 1.2, s * 0.6, s * 1.2, 'rock');
    outN++;
  }
  // pebbles near the action (short draw distance)
  const peb = rockGeometry(1, { seed: 77, detail: 0, squash: 0.6, rough: 0.5 });
  for (let i = 0; i < 2600 * Q.density; i++) {
    const z = center.z + (rng() - 0.5) * span * 2;
    const rx = road ? road(z) : center.x;
    const x = rx + (rng() - 0.5) * 2 * (6 + Math.pow(rng(), 1.5) * 90);
    if (inRoad(x, z, 3.4)) continue;
    const s = 0.05 + Math.pow(rng(), 3) * 0.3;
    pebbles.push(T(x, heightAt(x, z) - s * 0.2, z, rng() * 6, 0, 0, s));
  }
  const culls = [];
  const dd = Q.dist;
  small.forEach((l, i) => culls.push(...scatter(scene, rockGeosS[i], rockMat, l, { cell: 320, cast: Q.hi, maxDist: 520 * dd + 120, name: 'rocksS' })));
  large.forEach((l, i) => culls.push(...scatter(scene, rockGeosL[i], rockMat, l, { cell: 400, cast: Q.shadows, name: 'rocksL' })));
  slabs.forEach((l, i) => culls.push(...scatter(scene, slabGeo[i], outcropMat, l, { cell: 600, cast: Q.shadows, name: 'outcrops' })));
  culls.push(...scatter(scene, peb, rockMat, pebbles, { cell: 160, maxDist: 110 * dd + 40, name: 'pebbles' }));

  // ---------------- vegetation ----------------
  const vegMat = vegetationMaterial();
  const shrubG = [0, 1, 2, 3].map((i) => shrubGeometry(seed * 10 + i, { size: 0.8 + i * 0.25, leafy: [0.7, 0.4, 0.85, 0.15][i], leaf: [0x6f6a48, 0x7a7050, 0x5f6640, 0x8a7a58][i] }));
  const grassG = [0, 1].map((i) => grassGeometry(seed * 5 + i, { size: 0.9 + i * 0.4 }));
  const treeG = [treeGeometry(seed, { height: 4.2, leaf: 0x5c5e3a }), treeGeometry(seed + 1, { height: 5.5, leaf: 0x66663f }), treeGeometry(seed + 2, { height: 3.8, dead: true })];
  const shrubs = [[], [], [], []], grass = [[], []], trees = [[], [], []];
  const plantOk = (x, z, m) => {
    if (inRoad(x, z, m)) return false;
    const [gx, gz] = grad(x, z);
    return Math.hypot(gx, gz) < 0.35;
  };
  for (let i = 0; i < 1400 * Q.density; i++) {
    const z = center.z + (rng() - 0.5) * span * 2;
    const rx = road ? road(z) : center.x;
    const x = rx + (rng() - 0.5) * 2 * (5 + Math.pow(rng(), 1.3) * 200);
    // clustered along hollows and wall feet (where water would run)
    const m = fbm(x * 0.02 + 7, z * 0.02, 3);
    if (m < 0.48 + rng() * 0.1 || !plantOk(x, z, 4.5)) continue;
    const s = 0.5 + rng() * 0.9;
    shrubs[i % 4].push(T(x, heightAt(x, z) - 0.05, z, rng() * 6, (rng() - 0.5) * 0.2, (rng() - 0.5) * 0.2, s, s * (0.7 + rng() * 0.5), s));
    // grass around the shrub
    for (let k = 0; k < 3; k++) {
      if (rng() > Q.density + 0.1) continue;
      const gx = x + (rng() - 0.5) * 3, gz = z + (rng() - 0.5) * 3;
      if (inRoad(gx, gz, 3.5)) continue;
      grass[k % 2].push(T(gx, heightAt(gx, gz) - 0.03, gz, rng() * 6, 0, 0, 0.7 + rng() * 0.8));
    }
  }
  for (let i = 0; i < 60; i++) {
    const z = center.z + (rng() - 0.5) * span * 1.8;
    const rx = road ? road(z) : center.x;
    const x = rx + (rng() < 0.5 ? -1 : 1) * (12 + rng() * valley * 1.6);
    if (!plantOk(x, z, 10) || flat(x, z) < 1) continue;
    const k = i % 3;
    trees[k].push(T(x, heightAt(x, z) - 0.1, z, rng() * 6, 0, 0, 0.8 + rng() * 0.5));
    world.addBox(x, heightAt(x, z) - 0.2, z, 0.5, 2.5, 0.5, 'prop');
  }
  shrubs.forEach((l, i) => culls.push(...scatter(scene, shrubG[i], vegMat, l, { cell: 260, cast: Q.hi, maxDist: 360 * dd + 80, name: 'shrubs' })));
  grass.forEach((l, i) => culls.push(...scatter(scene, grassG[i], vegMat, l, { cell: 180, maxDist: 160 * dd + 40, name: 'grass' })));
  trees.forEach((l, i) => culls.push(...scatter(scene, treeG[i], vegMat, l, { cell: 600, cast: Q.shadows, name: 'trees' })));
  instanceCuller(mission, culls);

  // ---------------- sky + light ----------------
  const sun = sunDir.clone().normalize();
  const horizon = night ? 0x1a1a22 : dusk ? 0xf0a060 : 0xf0dcb8;
  const sky = makeSky({
    zenith: night ? 0x050812 : dusk ? 0x40507a : 0x3f78c0,
    horizon,
    ground: night ? 0x0a0806 : 0xb09878,
    sunDir: sun, sunColor: night ? 0x8090b0 : dusk ? 0xffb070 : 0xfff2d8,
    stars: night ? 1 : 0, haze: dusk ? 1.6 : 1,
  });
  scene.add(sky);
  scene.environment = bakeEnv(mission.renderer, { sky });
  scene.environmentIntensity = night ? 0.25 : dusk ? 0.5 : 0.6;
  scene.background = null;
  const sunL = sunLight(scene, {
    dir: sun, color: night ? 0x7080a0 : dusk ? 0xffb880 : 0xfff0d8, intensity: night ? 0.4 : dusk ? 0.9 : 1.75,
    range: 60, size: mission.story.quality.p.shadowSize, center,
  });
  const hemi = new THREE.HemisphereLight(night ? 0x203048 : 0xbfd4ff, night ? 0x100c08 : 0x9a7a58, night ? 0.25 : 0.55);
  scene.add(hemi);
  const fogCol = night ? 0x0c0e14 : dusk ? 0xd8a070 : 0xdcc6a0;
  scene.fog = new THREE.FogExp2(fogCol, night ? 0.003 : dusk ? 0.0011 : 0.00085);
  setFog({ heightK: 0.012, ground: 0.0, sunDir: sun, sunColor: new THREE.Color(night ? 0x223344 : 0xffd8a0) });

  // distant ranges: three layers, each further and hazier
  const haze = new THREE.Color(fogCol).lerp(new THREE.Color(horizon), 0.5);
  const sunCol = night ? 0x506080 : dusk ? 0xffb070 : 0xfff0d8;
  for (const [r, h, k, col, sd] of [[2000, 420, 0.38, 0x8a6648, 1], [2800, 600, 0.55, 0x7a6252, 2], [3800, 820, 0.72, 0x6c6070, 3]]) {
    scene.add(mountainRing({ center, radius: r, height: h, seed: seed + sd * 13, hazeK: night ? 0.2 + k * 0.3 : k, color: night ? 0x1a1a22 : col, haze, sunDir: sun, sunColor: sunCol, snow: sd === 3 && !dusk && !night ? 0.6 : 0 }));
  }

  // dust motes in the light + sand blowing low over the ground
  const P = mission.story.quality.p.particles ?? 1;
  const motes = driftField(mission, { count: Math.round(600 * P), box: [80, 14, 80], color: 0xf0dcb0, size: 0.07, opacity: night ? 0.15 : 0.45, wind: [1.2, 0.05, 0.4], ground: heightAt });
  const sand = driftField(mission, { count: Math.round(900 * P), box: [60, 1.6, 60], color: 0xe0c49a, size: 0.05, opacity: night ? 0.1 : 0.35, wind: [6, 0, 2], ground: heightAt });
  scene.add(motes, sand);
  mission.onUpdate(() => {
    const c = mission.camera.position;
    sunL.follow(_f.copy(c).setY(heightAt(c.x, c.z)));
  });

  return { world, heightAt, road, sun: sunL, hemi, sky, rockMat, ground };
}
const _f = new THREE.Vector3();

// stratified slab rock: an icosphere cut into ledges (sedimentary layers)
export function strataRock(seed = 1, det = 3) {
  const g = rockGeometry(1, { seed, detail: det, squash: 0.85, rough: 0.48 });
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const band = Math.floor((y + 1) * 5);
    const k = 1 + (vnoise(band * 3.1 + seed, 0.5) - 0.5) * 0.5;
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
    // flatten each ledge top a little
    const f = ((y + 1) * 5) % 1;
    p.setY(i, y - (f > 0.8 ? (f - 0.8) * 0.12 : 0));
  }
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// The desert ground shader: fine sand, ochre/red/brown regional tints,
// compacted sand in hollows, gravel flats, triplanar stratified rock on the
// slopes, the dirt road (ruts, tyre treads, berms) and stray off-road tracks
// painted from a road-centre lookup texture, cavity darkening.
// ---------------------------------------------------------------------------
let _noiseTex = null;
export function noiseTexture() {
  if (_noiseTex) return _noiseTex;
  const S = 128, data = new Uint8Array(S * S * 4);
  const tile = (fn, u, v) => fn(u, v) * (1 - u) * (1 - v) + fn(u - 1, v) * u * (1 - v) + fn(u, v - 1) * (1 - u) * v + fn(u - 1, v - 1) * u * v;
  const fs = [(u, v) => fbm(u * 4 + 1, v * 4 + 2, 4), (u, v) => fbm(u * 8 + 11, v * 8 + 5, 4), (u, v) => ridged(u * 6 + 3, v * 6 + 7, 4), (u, v) => fbm(u * 16 + 9, v * 16 + 1, 3)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    for (let c = 0; c < 4; c++) data[(y * S + x) * 4 + c] = Math.max(0, Math.min(255, tile(fs[c], u, v) * 255));
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  _noiseTex = t;
  return t;
}

export function desertGroundMaterial({ road = null, center = new THREE.Vector3(), L = 2000, color = 0xe8d4b0, roadWidth = 3.6, rockTint = 0xffffff } = {}) {
  const mat = pbr('sand', { scale: 6, color });
  const rockT = texSet('rock', 7);
  const gravel = gravelSet();
  const N = 2048;
  const rd = new Float32Array(N);
  const z0 = center.z - L / 2;
  for (let i = 0; i < N; i++) rd[i] = road ? road(z0 + (i / (N - 1)) * L) : 1e5;
  const roadTex = new THREE.DataTexture(rd, N, 1, THREE.RedFormat, THREE.FloatType);
  roadTex.needsUpdate = true;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uRockTint: { value: new THREE.Color(rockTint) }, tRock: { value: rockT.map }, tRockN: { value: rockT.normalMap }, tGravel: { value: gravel.map }, tNoise: { value: noiseTexture() },
      tRoad: { value: roadTex }, uRoad: { value: new THREE.Vector4(z0, 1 / L, N, road ? roadWidth : 0) },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAO; varying float vAO; varying vec3 vWN; varying vec3 vWP;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvAO = aAO; vWN = normalize(mat3(modelMatrix) * objectNormal); vWP = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D tRock, tRockN, tGravel, tNoise; uniform highp sampler2D tRoad; uniform vec4 uRoad;
        varying float vAO; varying vec3 vWN; varying vec3 vWP; uniform vec3 uRockTint;
        float roadX(float z){
          float u = clamp((z - uRoad.x) * uRoad.y, 0.0, 1.0) * (uRoad.z - 1.0);
          int i = int(floor(u)); int n = int(uRoad.z) - 1;
          return mix(texelFetch(tRoad, ivec2(i, 0), 0).r, texelFetch(tRoad, ivec2(min(i + 1, n), 0), 0).r, fract(u));
        }`)
      .replace('void main() {', 'void main() {\n  float tSteep = 0.0;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 wn = normalize(vWN);
        vec4 nz = texture2D(tNoise, vWP.xz * 0.0011);
        vec4 nz2 = texture2D(tNoise, vWP.xz * 0.0063 + 0.37);
        vec4 nz3 = texture2D(tNoise, vWP.xz * 0.05);
        float steep = smoothstep(0.95, 0.74, wn.y + (nz3.b - 0.5) * 0.12);
        // regional tints: beige, ochre, reddish, brown
        vec3 tint = mix(vec3(1.0, 0.94, 0.82), vec3(1.06, 0.84, 0.6), smoothstep(0.35, 0.7, nz.r));
        tint = mix(tint, vec3(1.0, 0.72, 0.55), smoothstep(0.55, 0.78, nz.g) * 0.7);
        tint = mix(tint, vec3(0.8, 0.7, 0.58), smoothstep(0.48, 0.72, nz2.b) * 0.45);
        diffuseColor.rgb *= tint;
        // compacted, darker sand in hollows; wind-bleached crests
        diffuseColor.rgb *= mix(vec3(0.86, 0.82, 0.78), vec3(1.04), smoothstep(0.55, 0.95, vAO));
        // gravel flats / stony soil
        float grav = smoothstep(0.52, 0.7, nz2.r * 0.6 + nz.b * 0.5 + (nz3.a - 0.5) * 0.25) * (1.0 - steep);
        vec3 gc = texture2D(tGravel, vWP.xz * 0.42).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, gc * vec3(1.0, 0.9, 0.78) * tint, grav * 0.8);
        // stratified rock on the slopes (triplanar)
        float bx = smoothstep(0.3, 0.7, abs(wn.x) / (abs(wn.x) + abs(wn.z) + 1e-4));
        vec3 rk = mix(texture2D(tRock, vWP.xy * 0.055).rgb, texture2D(tRock, vWP.zy * 0.055).rgb, bx);
        float band = 0.5 + 0.5 * sin(vWP.y * 0.75 + nz2.g * 6.0);
        vec3 rcol = mix(vec3(0.66, 0.5, 0.38), vec3(0.86, 0.68, 0.5), band) * mix(vec3(1.0), vec3(1.08, 0.84, 0.7), nz.g);
        diffuseColor.rgb = mix(diffuseColor.rgb, rk * rcol * uRockTint * 1.45, steep);
        tSteep = steep;
        // road
        if (uRoad.w > 0.0) {
          float rx = roadX(vWP.z);
          float dr = abs(vWP.x - rx);
          float wob = (nz3.r - 0.5) * 1.1;
          float roadM = 1.0 - smoothstep(uRoad.w - 0.6, uRoad.w + 0.9, dr + wob);
          vec3 dirt = vec3(0.33, 0.22, 0.125) * (0.86 + 0.28 * nz3.g);
          float rut = smoothstep(0.42, 0.0, abs(dr - 1.05));
          float tread = 0.5 + 0.5 * sin(vWP.z * 19.0 + step(vWP.x, rx) * 1.7);
          dirt *= 1.0 - rut * (0.16 + 0.07 * tread);
          dirt = mix(dirt, gc * vec3(0.62, 0.52, 0.42), smoothstep(0.5, 0.75, nz3.b) * 0.35 * (1.0 - rut));
          diffuseColor.rgb = mix(diffuseColor.rgb, dirt, roadM);
          float berm = smoothstep(uRoad.w, uRoad.w + 1.2, dr) * (1.0 - smoothstep(uRoad.w + 1.2, uRoad.w + 3.5, dr));
          diffuseColor.rgb *= 1.0 + berm * 0.06;
          // stray tyre tracks leaving the road
          float tk = vWP.x - (rx + 9.0 + sin(vWP.z * 0.013) * 6.0);
          float tracks = smoothstep(0.26, 0.04, abs(abs(tk) - 0.85)) * (1.0 - steep) * smoothstep(0.45, 0.6, nz.r);
          diffuseColor.rgb *= 1.0 - tracks * 0.14;
        }
        diffuseColor.rgb *= mix(0.6, 1.0, vAO);`)
      .replace('vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        'vec3 mapN = mix(texture2D( normalMap, vNormalMapUv ).xyz, texture2D(tRockN, vWP.xz * 0.05 + vec2(vWP.y * 0.04)).xyz, tSteep) * 2.0 - 1.0;');
  };
  mat.customProgramCacheKey = () => 'desertGround2';
  return mat;
}

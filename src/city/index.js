import * as THREE from 'three';
import { makeRng } from '../gfx.js';
import { generateLayout, CITY } from './layout.js';
import { Colliders } from './collide.js';
import { buildRoads } from './roads.js';
import { buildBuildings } from './buildings.js';
import { buildLandmarks } from './landmarks.js';
import { buildProps } from './props.js';
import { bakeLightMap } from './lightmap.js';
import { buildNightGlow } from './nightglow.js';
import { quality } from '../quality.js';
import { buildTerrain } from './terrain.js';
import { planParks, buildParks } from './parks.js';
import { createVegetation } from './vegetation.js';
import { createBoats } from './boats.js';
import { buildHorizon } from './horizon.js';
import { meshHeight } from './terrain.js';

// polyline walkways for the crowd: bridge sidewalks, footbridges, park trails and river promenades
function buildWalkways(layout, landmarks) {
  const out = [];
  for (const br of layout.bridges) {
    const seg = br.seg, sw = br.road.sidewalk, hw = br.road.width / 2;
    const pts = [];
    for (let s = seg.s0 + 2; s <= seg.s1 - 2; s += 12) pts.push([br.x, s]);
    // two sidewalks: pedestrians loop out along one and back along the other
    out.push({ pts, w: 2 * (hw + sw / 2), yFn: (x, z) => br.yAt(z) + 0.2, density: 0.8 });
  }
  for (const fb of layout.footbridges || []) {
    const pts = [];
    for (let z = fb.zN; z <= fb.zS; z += 6) pts.push([fb.x, z]);
    out.push({ pts, w: fb.hw * 1.2, yFn: (x, z) => fb.yAt(z) + 0.06, density: 0.9 });
  }
  const plan = layout.parkPlan;
  for (const w of plan?.walkLoops || []) {
    const closed = w.pts.length > 3 && Math.hypot(w.pts[0][0] - w.pts[w.pts.length - 1][0], w.pts[0][1] - w.pts[w.pts.length - 1][1]) < 1;
    out.push({ pts: w.pts, w: w.w, closed, yFn: (x, z) => Math.max(0, meshHeight(x, z)) + 0.06, density: w.river ? 0.35 : 0.7 });
  }
  return out;
}
import { CANAL } from './geo.js';

export { CITY };
export const CITY_EXTENT = CITY.half;

const frame = () => new Promise((r) => setTimeout(r, 0));
const _cam0 = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Builds the whole city progressively (yielding between stages so the
// loading screen stays alive) and returns the world API the gameplay systems
// use. `colliders` stays a plain array for backward compatibility; `solid`
// is the spatial index for fast queries.
// ---------------------------------------------------------------------------
export async function createWorld(scene, renderer, onProgress = () => {}) {
  const rng = makeRng(1337);
  const solid = new Colliders();
  const stage = async (label, p, fn) => {
    onProgress(p, label);
    await frame();
    const r = fn();
    return r;
  };

  const layout = await stage('Surveying street grid', 0.05, () => generateLayout(1337));
  const roads = await stage('Paving roads and sidewalks', 0.12, () => buildRoads(layout, scene));
  // raised sidewalk slabs are walkable surfaces
  for (const b of layout.blocks) {
    if (b.big || b.zone === 'river') continue;
    if (b.zone === 'canal') {   // paved promenades either side of the canal and the basin
      const half = CANAL.w / 2, br = CANAL.basinR, bz = CANAL.basinR * 0.8;
      solid.addBox((b.x0 + CANAL.x - half) / 2, 0, b.cz, CANAL.x - half - b.x0, 0.16, b.d, 'ground');
      solid.addBox((b.x1 + CANAL.x + half) / 2, 0, b.cz, b.x1 - CANAL.x - half, 0.16, b.d, 'ground');
      if (b.z0 < CANAL.z1 + bz && b.z1 > CANAL.z1 - bz) { /* basin water is open */ }
      continue;
    }
    solid.addBox(b.cx, 0, b.cz, b.w, 0.16, b.d, 'ground');
  }
  layout.parkPlan = planParks(layout);
  await stage('Shaping the river and parks', 0.2, () => buildTerrain(layout, scene));
  const buildings = await stage('Raising buildings', 0.25, () => buildBuildings(layout, scene, solid, rng));
  const landmarks = await stage('Building bridges and expressway', 0.55, () => buildLandmarks(layout, scene, solid));
  buildHorizon(scene);
  const props = await stage('Installing street furniture', 0.68, () => buildProps(layout, roads, buildings, landmarks, scene, rng, quality));
  const veg = createVegetation(scene);
  const parks = await stage('Planting the parks', 0.74, () => buildParks(layout, scene, solid, veg));
  landmarks.lights.push(...parks.lights);
  layout.walkways = buildWalkways(layout, landmarks);
  const boats = createBoats(scene, parks.plan.moored || []);
  await stage('Wiring street lights', 0.8, () => bakeLightMap(roads, buildings, landmarks));
  const nightGlow = buildNightGlow(scene, roads, [...landmarks.lights, ...(buildings.lights || [])]);
  await stage('Opening the shops', 0.86, () => buildings.stream.prime(new THREE.Vector3(0, 2, 40)));
  void renderer;

  const world = {
    layout,
    solid,
    colliders: solid.list,
    roads, buildings, landmarks, props, parks, veg,
    stark: buildings.stark,
    shops: buildings.shopUnits,   // walk-in shop units (src/world/interiors)
    beacons: buildings.beacons,
    cellSize: 92,
    gridSize: 15,
    groundHeight: (x, z) => solid.groundHeight(x, z),
    supportHeight: (x, z, fromY, step) => solid.supportHeight(x, z, fromY, step),
    pointInSolid: (p) => solid.pointInSolid(p),
    raycast: (o, d, max, step) => solid.raycast(o, d, max, step),
    isWater: (x, z) => solid.isWater(x, z),
    update(dt, elapsed, camera) {
      const cam = camera ? camera.position : _cam0;
      buildings.props.update(cam, quality.p.detailDist);
      buildings.lod.update(dt, cam, quality.p.detailDist, quality.p.viewDist < 1 ? 2000 * quality.p.viewDist + Math.max(0, cam.y) * 1.2 : Infinity);
      buildings.stream.update(cam, quality.p.detailDist / 760);
      props.update(dt, elapsed, cam, camera);
      parks.cull?.(cam, quality.p.detailDist);
      for (const m of landmarks.bridgeMeshes || []) {      // far bridges: skip entirely; mid-range: no shadow casting
        const b = m.geometry.boundingSphere || (m.geometry.computeBoundingSphere(), m.geometry.boundingSphere);
        const d = Math.hypot(b.center.x - cam.x, b.center.z - cam.z) - b.radius;
        m.visible = d < 1100 + Math.max(0, cam.y) * 2.5;
        m.castShadow = d < quality.p.detailDist * 1.1;
      }
      veg.update(cam, camera, quality.p.detailDist, quality.p.shadows);
      boats.update(dt, elapsed, cam);
      nightGlow.update();
    },
  };
  return world;
}

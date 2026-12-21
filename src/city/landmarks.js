import * as THREE from 'three';
import { DetailBuilder, linRGB } from './geobuf.js';
import { detailMaterial } from './facade.js';
import { QuadBuilder, roadMaterial, GroundBuilder, GROUND, groundMaterial } from './roads.js';
import { CITY, LANE_W } from './layout.js';
import { buildBridges } from './bridges.js';
import { isWaterGeo, terrainHeight } from './geo.js';

// ---------------------------------------------------------------------------
// Infrastructure landmarks: elevated expressway (with ramps into tunnel
// portals), suspension bridge, girder river crossing, cut-and-cover park
// tunnel, roundabout island, central plaza.
// ---------------------------------------------------------------------------
const C = {
  conc: linRGB(0.52, 0.52, 0.5), concDark: linRGB(0.36, 0.36, 0.35), steel: linRGB(0.32, 0.35, 0.38),
  red: linRGB(0.55, 0.12, 0.08), cable: linRGB(0.6, 0.62, 0.64), grass: linRGB(0.12, 0.22, 0.07),
  lamp: linRGB(1, 0.78, 0.45), white: linRGB(0.85, 0.85, 0.83), stripe: linRGB(0.95, 0.75, 0.15),
};
const MATTE = [0, 0.05, 0.85, 0], METAL = [0, 0.8, 0.4, 0];

export function buildLandmarks(layout, scene, colliders) {
  const D = new DetailBuilder();
  const roads = new QuadBuilder({ aRoad: 4, aLane: 4, aSeg: 4 });
  const ground = new GroundBuilder();
  const lights = [];      // extra light-map points {x,z,r,color}
  const highway = { lanes: [] };

  // ---------------- elevated expressway ----------------
  const V = layout.viaduct;
  if (V) {
    const hw = V.width / 2;
    const zS = V.z0, zN = V.z1;           // south end (positive z) -> north end (negative z)
    const rampS = zS - V.rampLen, rampN = zN + V.rampLen;
    const deckY = (z) => {
      if (z > rampS) return V.deckY * (1 - (z - rampS) / V.rampLen);       // south ramp
      if (z < rampN) return V.deckY * (1 - (rampN - z) / V.rampLen);       // north ramp
      return V.deckY;
    };
    V.deckYAt = deckY;
    // deck surface in 30 m pieces so ramps slope
    const step = 30;
    for (let z = zN; z < zS; z += step) {
      const z1 = Math.min(zS, z + step);
      const y0 = deckY(z) + 0.05, y1 = deckY(z1) + 0.05;
      const L = z1 - z;
      roads.quad(
        [[V.x - hw, y0, z], [V.x + hw, y0, z], [V.x + hw, y1, z1], [V.x - hw, y1, z1]],
        { aRoad: [[hw, z - zN, hw, 0], [-hw, z - zN, hw, 0], [-hw, z1 - zN, hw, 0], [hw, z1 - zN, hw, 0]], aLane: [V.lanes, 1.2, 0, 0.4], aSeg: [1e5, 0, 0, 0] }
      );
      const yMid = (y0 + y1) / 2, len = Math.hypot(L, y1 - y0);
      const pitch = Math.atan2(y1 - y0, L);
      // deck slab, box girder, barriers, central divider
      D.add('box', V.x, yMid - 0.75, (z + z1) / 2, V.width + 1.2, 1.4, len, C.conc, MATTE, 0, -pitch);
      D.add('box', V.x, yMid - 2.2, (z + z1) / 2, V.width * 0.55, 1.6, len, C.concDark, MATTE, 0, -pitch);
      for (const s of [-1, 1]) D.add('box', V.x + s * (hw + 0.35), yMid + 0.55, (z + z1) / 2, 0.5, 1.1, len, C.conc, MATTE, 0, -pitch);
      D.add('box', V.x, yMid + 0.45, (z + z1) / 2, 0.6, 0.9, len, C.conc, MATTE, 0, -pitch);
      // pillars (skip on ramp ends where the deck is low, skip over river)
      const zc = (z + z1) / 2;
      if (yMid > 4) {
        const base = isWaterGeo(V.x, zc) ? -10.8 : Math.min(0, terrainHeight(V.x, zc));
        const ph = yMid - 2.9;
        D.add('box', V.x, (ph + base) / 2, zc, 3.2, ph - base, 2.4, C.conc, MATTE);
        D.add('box', V.x, ph - 0.6, zc, V.width * 0.7, 1.2, 2.6, C.conc, MATTE);
        colliders.addBox(V.x, base, zc, 3.2, ph - base, 2.4, 'pillar');
      }
      // deck collider (walkable, solid from below)
      const top = Math.max(y0, y1);
      colliders.addBox(V.x, Math.min(y0, y1) - 1.6, zc, V.width + 1.2, top - Math.min(y0, y1) + 1.6, L, 'deck');
      // lamps on the barriers every 30 m
      for (const s of [-1, 1]) {
        D.add('box', V.x + s * (hw + 0.35), yMid + 5, zc, 0.2, 9, 0.2, C.steel, METAL);
        D.add('box', V.x + s * (hw - 0.5), yMid + 9.4, zc, 2.0, 0.25, 0.5, C.lamp, [4, 0, 0.5, 1]);
        lights.push({ x: V.x + s * (hw - 2), z: zc, r: 16, c: [1, 0.8, 0.55], y: yMid });
      }
    }
    // tunnel portals at both ramp ends: the expressway dives underground
    for (const zEnd of [zS, zN]) {
      const dir = zEnd === zS ? 1 : -1;
      const pz = zEnd + dir * 2;
      D.add('box', V.x, 4.2, pz + dir * 8, V.width + 6, 8.4, 16, C.concDark, MATTE);  // portal block
      D.add('box', V.x, 3.3, pz - dir * 0.2, V.width, 6.6, 0.4, linRGB(0.01, 0.01, 0.012), MATTE);  // dark mouth
      D.add('box', V.x, 7.2, pz - dir * 0.5, V.width + 2, 1.6, 1.2, C.stripe, [0.3, 0, 0.6, 0]);
      for (let i = 0; i < 6; i++) D.add('box', V.x - hw + 2 + i * (V.width - 4) / 5, 6.4, pz - dir * 0.4, 0.8, 0.25, 0.4, C.lamp, [5, 0, 0.5, 0]);
      colliders.addBox(V.x, 0, pz + dir * 8, V.width + 6, 8.4, 16, 'building');
    }
    // expressway lanes for traffic (right-hand: southbound lanes on -x side)
    for (let k = 0; k < V.lanes; k++) {
      const off = 0.6 + LANE_W * (k + 0.5);
      highway.lanes.push({ x: V.x - off, dir: 1, z0: zN - 4, z1: zS + 4, speed: 26 + k * 3 });
      highway.lanes.push({ x: V.x + off, dir: -1, z0: zN - 4, z1: zS + 4, speed: 26 + k * 3 });
    }
    highway.deckY = deckY;
  }

  // ---------------- river bridges (bridges.js) ----------------
  const bridgesOut = buildBridges(layout, scene, colliders);
  lights.push(...bridgesOut.lights);

  // ---------------- cut-and-cover park tunnel ----------------
  const T = layout.tunnel;
  if (T) {
    const zc = T.z, x0 = T.x0, x1 = T.x1, hw = T.halfW;
    const y = T.deckY, t = T.deckT;
    // deck slab with grass park on top, retaining walls along both sides
    D.add('box', (x0 + x1) / 2, y - t / 2, zc, x1 - x0, t, hw * 2 + 4, C.conc, MATTE);
    ground.rect(x0, zc - hw - 2, x1, zc + hw + 2, y + 0.01, GROUND.grass);
    for (const s of [-1, 1]) {
      D.add('box', (x0 + x1) / 2, (y - t) / 2, zc + s * (hw + 1), x1 - x0, y - t, 2, C.concDark, MATTE);
      colliders.addBox((x0 + x1) / 2, 0, zc + s * (hw + 1), x1 - x0, y - t, 2, 'building');
      // railings on top
      D.add('box', (x0 + x1) / 2, y + 0.55, zc + s * (hw + 1.9), x1 - x0, 0.08, 0.08, C.steel, METAL);
    }
    colliders.addBox((x0 + x1) / 2, y - t, zc, x1 - x0, t, hw * 2 + 4, 'deck');
    // portal facades with tunnel name band and lights
    for (const px of [x0, x1]) {
      D.add('box', px, y - t - 0.6, zc, 1.2, 1.6, hw * 2 + 4, C.concDark, MATTE);
      D.add('box', px + (px === x0 ? -0.65 : 0.65), y - t - 0.6, zc, 0.1, 0.8, hw * 1.2, C.stripe, [0.5, 0, 0.5, 0]);
    }
    // ceiling light strips inside (always on)
    for (let x = x0 + 4; x < x1 - 2; x += 6) {
      for (const s of [-0.5, 0.5]) D.add('box', x, y - t - 0.12, zc + s * hw * 0.8, 3.5, 0.15, 0.4, linRGB(1, 0.92, 0.75), [6, 0, 0.5, 0]);
      lights.push({ x, z: zc, r: 12, c: [1, 0.9, 0.7], always: true });
    }
    // trees on the deck (handled by props via T.trees)
    T.trees = [];
    for (let x = x0 + 6; x < x1 - 4; x += 9) for (const s of [-1, 1]) T.trees.push({ x: x + (Math.random() - 0.5) * 3, z: zc + s * (hw * 0.55), y });
  }

  // ---------------- roundabout island ----------------
  const R = layout.roundabout;
  if (R) {
    const r = R.radius;
    D.add('cyl20', R.x, 0.25, R.z, r * 2, 0.5, r * 2, C.conc, MATTE);
    D.add('cyl20', R.x, 0.52, R.z, r * 2 - 1.4, 0.06, r * 2 - 1.4, C.grass, [0, 0, 0.95, 0]);
    // fountain basin + jets + monument
    D.add('cyl20', R.x, 0.9, R.z, 11, 0.8, 11, C.white, MATTE);
    D.add('cyl20', R.x, 1.25, R.z, 10, 0.1, 10, linRGB(0.15, 0.3, 0.38), [0.2, 0.6, 0.05, 0]);
    D.add('cyl12', R.x, 5, R.z, 1.4, 9, 1.4, C.white, MATTE);
    D.add('cone12', R.x, 11, R.z, 1.4, 3, 1.4, linRGB(0.75, 0.6, 0.3), METAL);
    colliders.addBox(R.x, 0, R.z, r * 1.4, 0.5, r * 1.4, 'island');
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      lights.push({ x: R.x + Math.cos(a) * (r + 5), z: R.z + Math.sin(a) * (r + 5), r: 14, c: [1, 0.8, 0.55] });
    }
    lights.push({ x: R.x, z: R.z, r: 10, c: [0.6, 0.85, 1] });
  }

  // ---------------- central plaza ----------------
  const P = layout.plaza;
  if (P) {
    // helipad ring + Stark-blue inlay lights around the spawn point
    D.add('cyl20', 0, 0.2, 0, 26, 0.12, 26, linRGB(0.15, 0.17, 0.19), MATTE);
    D.add('torus', 0, 0.28, 0, 24, 24, 1, linRGB(0.95, 0.75, 0.25), [0.6, 0, 0.5, 0], 0, Math.PI / 2);
    D.add('box', -3.4, 0.28, 0, 1.4, 0.02, 9.6, C.white, [0.3, 0, 0.6, 0]);
    D.add('box', 3.4, 0.28, 0, 1.4, 0.02, 9.6, C.white, [0.3, 0, 0.6, 0]);
    D.add('box', 0, 0.28, 0, 6.8, 0.02, 1.4, C.white, [0.3, 0, 0.6, 0]);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      D.add('cyl6', Math.cos(a) * 12.4, 0.3, Math.sin(a) * 12.4, 0.5, 0.15, 0.5, linRGB(0.45, 0.9, 1), [6, 0, 0.5, 0]);
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      lights.push({ x: Math.cos(a) * 36, z: Math.sin(a) * 36, r: 12, c: [1, 0.85, 0.6] });
    }
  }

  const detMesh = new THREE.Mesh(D.build(), detailMaterial());
  detMesh.castShadow = true; detMesh.receiveShadow = true;
  scene.add(detMesh);
  if (roads.pos.length) {
    const rm = new THREE.Mesh(roads.build(), roadMaterial());
    rm.receiveShadow = true;
    scene.add(rm);
  }
  if (ground.pos.length) {
    const gm = new THREE.Mesh(ground.build(), groundMaterial());
    gm.receiveShadow = true;
    scene.add(gm);
  }
  return { lights, highway, bridges: bridgesOut.bridges, bridgeMeshes: bridgesOut.meshes };
}

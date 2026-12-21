import * as THREE from 'three';
import { StoryWorld, pbr, makeSky, bakeEnv, sunLight, setFog, fbm, terrainMesh } from '../../stage.js';
import { Batch, T, corrugatedSet, panelSet, kitMat, mountainRing } from '../../env/kit.js';
import { signTexture, flat, glowMat } from '../kit.js';

// ---------------------------------------------------------------------------
// STARK PROVING GROUNDS — high-desert test facility.
//   control bunker (defend), two hangars, radar mast, fuel farm (explosive),
//   blast walls and jersey barriers (cover), test towers (vertical play),
//   a runway along the east edge. Flat pad around (0,0); dunes outside.
// Returns handles; breakable fuel tanks / barriers are registered by the
// mission through `props` (they need mission FX hooks).
// ---------------------------------------------------------------------------
export const PAD_R = 170;
export function groundPG(x, z) {
  const r = Math.hypot(x, z);
  const k = THREE.MathUtils.smoothstep(r, PAD_R * 0.8, PAD_R * 1.6);
  return k * (fbm(x * 0.006 + 4, z * 0.006, 4) * 26 - 4) - 0.02;
}

export function buildProving(mission) {
  const S = mission.scene;
  const q = mission.story.quality.p;
  const world = new StoryWorld({ height: groundPG });
  mission.world = world;
  const B = new Batch({ cell: 120 });
  const H = { cover: [], tanks: [], barriers: [], perches: [] };

  // ---- sky / light ----
  const sunDir = new THREE.Vector3(0.5, 0.55, -0.35).normalize();
  const sky = makeSky({ zenith: 0x3a6cb4, horizon: 0xe8d8bc, ground: 0xa08a6a, sunDir, sunColor: 0xfff0d0, haze: 1.4 });
  S.add(sky);
  S.environment = bakeEnv(mission.renderer, { sky });
  S.environmentIntensity = 0.7;
  const sun = sunLight(S, { dir: sunDir, color: 0xfff0dc, intensity: 3.3, range: 90, size: q.shadowSize });
  S.add(new THREE.HemisphereLight(0xc8dcf0, 0xa08868, 0.6));
  S.fog = new THREE.FogExp2(0xdcd0b8, 0.0016);
  setFog({ heightK: 0.01, sunDir, sunColor: new THREE.Color(0xfff0d0) });
  const _f = new THREE.Vector3();
  mission.onUpdate(() => { const c = mission.camera.position; sun.follow(_f.set(c.x, 0, c.z)); });

  // ---- ground ----
  const sand = pbr('sand', { scale: 8, color: 0xd8c4a0 });
  S.add(terrainMesh(groundPG, { size: 1400, seg: 160, material: sand }));
  const conc = pbr('concrete', { scale: 6, color: 0xb8b2a6 });
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(220, 160).rotateX(-Math.PI / 2), conc);
  apron.position.set(0, 0.01, 0); apron.receiveShadow = true; S.add(apron);
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(40, 600).rotateX(-Math.PI / 2), pbr('concrete', { scale: 10, color: 0x6a6660, seed: 5 }));
  runway.position.set(140, 0.02, -60); runway.receiveShadow = true; S.add(runway);
  for (let z = -340; z < 220; z += 24) B.add(new THREE.PlaneGeometry(0.8, 10).rotateX(-Math.PI / 2), flat(0xf0f0e8), T(140, 0.04, z), { cast: false });
  if (S.children) S.add(mountainRing({ radius: 1700, height: 260, seed: 5 }));

  // ---- materials ----
  const corr = kitMat(corrugatedSet('white'), { scale: 2.5 });
  const panel = kitMat(panelSet('white'), { scale: 4 });
  const dark = flat(0x2a2c30, { metal: 0.6, rough: 0.5 });
  const steel = flat(0x8a9098, { metal: 0.8, rough: 0.4 });
  const red = flat(0xb01c1c, { rough: 0.5 });
  const concrete = pbr('concrete', { scale: 3, color: 0xc8c2b4 });

  const solid = (cx, y0, cz, w, h, d) => world.addBox(cx, y0, cz, w, h, d, 'building');

  // ---- control bunker (the thing to defend) ----
  H.bunker = new THREE.Vector3(-30, 0, 20);
  B.add(new THREE.BoxGeometry(22, 5, 14), concrete, T(H.bunker.x, 2.5, H.bunker.z));
  B.add(new THREE.BoxGeometry(23, 0.6, 15), concrete, T(H.bunker.x, 5.3, H.bunker.z));
  B.add(new THREE.BoxGeometry(14, 1.2, 0.2), glowMat(0x9ad8ff, 0.8), T(H.bunker.x, 3.6, H.bunker.z - 7.05));
  solid(H.bunker.x, 0, H.bunker.z, 22, 5.6, 14);
  H.perches.push(new THREE.Vector3(H.bunker.x, 5.6, H.bunker.z));
  // antenna on top
  B.add(new THREE.CylinderGeometry(0.15, 0.25, 9, 8), steel, T(H.bunker.x + 8, 10, H.bunker.z + 4));

  // ---- hangars ----
  const hangar = (x, z, ry) => {
    B.add(new THREE.CylinderGeometry(14, 14, 40, 24, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), corr, T(x, 0, z, ry));
    B.add(new THREE.BoxGeometry(28, 0.4, 0.4), red, T(x, 0.2, z - 20, ry));
    const w = Math.abs(Math.sin(ry)) > 0.5;
    solid(x, 0, z, w ? 40 : 28, 13, w ? 28 : 40);
    H.perches.push(new THREE.Vector3(x, 14, z));
  };
  hangar(55, 40, 0); hangar(-70, -45, Math.PI / 2);
  const sgn = new THREE.Mesh(new THREE.PlaneGeometry(18, 3), new THREE.MeshBasicMaterial({ map: signTexture('STARK INDUSTRIES · PROVING GROUND 4', { w: 1024, h: 160, bg: '#eeeeea', fg: '#b01c1c' }) }));
  sgn.position.set(55, 10, 19.8); sgn.rotation.y = Math.PI; S.add(sgn);

  // ---- radar mast + test towers (vertical play) ----
  H.radar = new THREE.Vector3(20, 0, -40);
  for (let i = 0; i < 4; i++) B.add(new THREE.CylinderGeometry(0.25, 0.25, 30, 6), steel, T(H.radar.x + (i % 2 ? 2 : -2), 15, H.radar.z + (i < 2 ? 2 : -2)));
  for (let y = 4; y < 30; y += 5) B.add(new THREE.BoxGeometry(4.4, 0.3, 4.4), steel, T(H.radar.x, y, H.radar.z));
  const dish = new THREE.Mesh(new THREE.SphereGeometry(5, 20, 10, 0, Math.PI * 2, 0, 0.9).rotateX(-Math.PI / 2), steel);
  dish.position.set(H.radar.x, 32, H.radar.z); dish.castShadow = true; S.add(dish);
  H.dish = dish;
  solid(H.radar.x, 0, H.radar.z, 5, 30, 5);
  for (const [x, z, hh] of [[-10, -80, 40], [70, -20, 32], [-80, 30, 28]]) {
    B.add(new THREE.BoxGeometry(6, hh, 6), panel, T(x, hh / 2, z));
    B.add(new THREE.BoxGeometry(8, 0.5, 8), dark, T(x, hh + 0.25, z));
    B.add(new THREE.BoxGeometry(1.2, 1.2, 0.1), glowMat(0xff3020, 2), T(x, hh + 1.2, z - 3));
    solid(x, 0, z, 6, hh + 0.5, 6);
    H.perches.push(new THREE.Vector3(x, hh + 0.5, z));
  }

  // ---- fuel farm (explosive, registered by the mission) ----
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Vector3(10 + i * 9, 0, 70);
    B.add(new THREE.CylinderGeometry(3.4, 3.4, 7, 20), flat(0xe8e8e2, { rough: 0.5, metal: 0.3 }), T(p.x, 3.5, p.z));
    B.add(new THREE.CylinderGeometry(3.5, 3.5, 0.5, 20), red, T(p.x, 5.2, p.z));
    H.tanks.push(p);
  }

  // ---- blast walls / jersey barriers (cover) ----
  const blast = (x, z, ry, len = 8) => {
    B.add(new THREE.BoxGeometry(len, 3, 1.2), concrete, T(x, 1.5, z, ry));
    const w = Math.abs(Math.sin(ry)) > 0.5;
    solid(x, 0, z, w ? 1.2 : len, 3, w ? len : 1.2);
    const n = new THREE.Vector3(Math.sin(ry), 0, Math.cos(ry));
    H.cover.push(new THREE.Vector3(x, 0, z).addScaledVector(n, 1.6), new THREE.Vector3(x, 0, z).addScaledVector(n, -1.6));
  };
  [[0, 0, 0], [-15, -20, 0.5], [25, 15, Math.PI / 2], [-45, -5, 0], [35, -10, 0.3], [-5, 45, Math.PI / 2], [10, -60, 0], [-40, 60, 0], [60, 0, Math.PI / 2], [-60, -15, Math.PI / 2]].forEach(([x, z, r]) => blast(x, z, r));
  // jersey barriers (smaller, breakable by the mission)
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * Math.PI * 2, r = 32 + (i % 3) * 14;
    H.barriers.push({ pos: new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r), ry: a + Math.PI / 2 });
  }
  // shipping containers
  const cont = (x, z, ry, col) => { B.add(new THREE.BoxGeometry(6, 2.6, 2.4), kitMat(corrugatedSet('blue'), { scale: 2, color: col }), T(x, 1.3, z, ry)); const w = Math.abs(Math.sin(ry)) > 0.5; solid(x, 0, z, w ? 2.4 : 6, 2.6, w ? 6 : 2.4); H.cover.push(new THREE.Vector3(x, 0, z + 2.2), new THREE.Vector3(x, 0, z - 2.2)); };
  cont(-20, -50, 0, 0xffffff); cont(-20, -47.4, 0, 0xc06040); cont(40, 55, Math.PI / 2, 0xa0b0c0); cont(80, -50, 0.2, 0xffffff);

  B.build(S, { name: 'proving' });
  return H;
}

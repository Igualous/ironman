import * as THREE from 'three';
import { StoryWorld, pbr, makeSky, bakeEnv, sunLight, setFog } from '../../stage.js';
import { Batch, T, corrugatedSet, panelSet, kitMat, glowSprite } from '../../env/kit.js';
import { signTexture, flat, glowMat } from '../../ch2/kit.js';
import { superEllipsoid } from '../../../armor/geom.js';
import { t } from '../../../i18n/index.js';

// ---------------------------------------------------------------------------
// CONTAINMENT BASE — an island platform off Long Island Sound at dusk.
//   helipad + two helicopters, hangar with a strike jet, control tower with a
//   glass cab, enclosed command room (briefing wall, holo table), a fenced
//   containment dome around the recovered energy cube, container yard,
//   watchtowers, floodlights, vehicles, perimeter sea.
// Dimensions: platform x in [-150,150], z in [-110,110]. y up, sea at -6.
// ---------------------------------------------------------------------------
export const PLAT = { x: 150, z: 110 };
const inPlat = (x, z) => Math.abs(x) < PLAT.x && Math.abs(z) < PLAT.z;
export const groundBase = (x, z) => (inPlat(x, z) ? 0 : -8);

export function buildBase(mission) {
  const S = mission.scene;
  const q = mission.story.quality.p;
  const world = new StoryWorld({ height: groundBase, water: (x, z) => !inPlat(x, z) });
  mission.world = world;
  const B = new Batch({ cell: 120 });
  const H = { perches: [], dummies: [], lamps: [] };
  const solid = (cx, y0, cz, w, h, d) => world.addBox(cx, y0, cz, w, h, d, 'building');

  // ---- sky / light (dusk, blue-violet) ----
  const sunDir = new THREE.Vector3(-0.6, 0.22, 0.5).normalize();
  const sky = makeSky({ zenith: 0x1c2e5c, horizon: 0xe89a6a, ground: 0x2a3040, sunDir, sunColor: 0xffb070, sunSize: 0.9996, stars: 0.4, haze: 1.2 });
  S.add(sky);
  S.environment = bakeEnv(mission.renderer, { sky });
  S.environmentIntensity = 1.1;
  const sun = sunLight(S, { dir: sunDir, color: 0xffb888, intensity: 3.4, range: 120, size: q.shadowSize });
  S.add(new THREE.HemisphereLight(0xa8bce8, 0x586070, 1.5));
  S.fog = new THREE.FogExp2(0x4a5a80, 0.0016);
  setFog({ heightK: 0.012, sunDir, sunColor: new THREE.Color(0xffb070) });
  const _f = new THREE.Vector3();
  mission.onUpdate(() => { const c = mission.camera.position; sun.follow(_f.set(c.x, 0, c.z)); });

  // ---- sea + platform ----
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x143650, roughness: 0.16, metalness: 0.55 }));
  sea.position.y = -5; S.add(sea);
  const conc = pbr('concrete', { scale: 7, color: 0xb0aca4 });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(PLAT.x * 2, 8, PLAT.z * 2), conc);
  slab.position.y = -4.02; slab.receiveShadow = true; slab.castShadow = true; S.add(slab);
  const apron = new THREE.Mesh(new THREE.PlaneGeometry(PLAT.x * 2 - 6, PLAT.z * 2 - 6).rotateX(-Math.PI / 2), pbr('concrete', { scale: 6, color: 0xb4b0a8, seed: 3 }));
  apron.position.y = 0.01; apron.receiveShadow = true; S.add(apron);
  // painted lines
  for (let z = -90; z <= 90; z += 30) B.add(new THREE.PlaneGeometry(260, 0.35).rotateX(-Math.PI / 2), flat(0xe8d040), T(0, 0.03, z), { cast: false });

  // ---- materials ----
  const corr = kitMat(corrugatedSet('white'), { scale: 2.5 });
  const panel = kitMat(panelSet('white'), { scale: 4 });
  const dark = flat(0x2a2c30, { metal: 0.6, rough: 0.5 });
  const steel = flat(0x8a9098, { metal: 0.8, rough: 0.4 });
  const grey = flat(0x5a5e66, { metal: 0.5, rough: 0.55 });
  const red = flat(0xb01c1c, { rough: 0.5 });
  const yellow = flat(0xe8c020, { rough: 0.5 });
  const olive = flat(0x4a5238, { rough: 0.7 });
  const glassM = flat(0x7aa8c8, { rough: 0.08, metal: 0.3, transparent: true, opacity: 0.35 });
  const concrete = pbr('concrete', { scale: 3, color: 0xb0aaa0 });

  // ---- helipad + two helicopters ----
  H.pad = new THREE.Vector3(-70, 0, 36);
  B.add(new THREE.CylinderGeometry(17, 17, 0.12, 40), flat(0x2e3036, { rough: 0.8 }), T(H.pad.x, 0.06, H.pad.z), { cast: false });
  B.add(new THREE.TorusGeometry(15.4, 0.35, 6, 48).rotateX(Math.PI / 2), yellow, T(H.pad.x, 0.14, H.pad.z), { cast: false });
  for (const [dx, w, d] of [[-3.6, 1.2, 9], [3.6, 1.2, 9], [0, 7, 1.2]]) B.add(new THREE.BoxGeometry(w, 0.05, d), flat(0xeeeeee), T(H.pad.x + dx, 0.16, H.pad.z), { cast: false });
  for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283; B.add(new THREE.SphereGeometry(0.3, 8, 6), glowMat(0x60e0ff, 2.5), T(H.pad.x + Math.cos(a) * 17.6, 0.3, H.pad.z + Math.sin(a) * 17.6), { cast: false }); }
  const helo = (x, z, ry) => {
    B.add(superEllipsoid(1.4, 1.35, 3.3, 0.7, 0.7, 14, 10), olive, T(x, 2.1, z, ry));
    B.add(new THREE.BoxGeometry(0.35, 0.35, 5.6), olive, T(x, 2.5, z, ry).multiply(new THREE.Matrix4().makeTranslation(0, 0, 5.4)));
    B.add(new THREE.BoxGeometry(0.1, 1.6, 0.9), olive, T(x, 3.3, z, ry).multiply(new THREE.Matrix4().makeTranslation(0, 0, 8)));
    B.add(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 8), dark, T(x, 3.5, z, ry));
    B.add(new THREE.BoxGeometry(14, 0.05, 0.35), dark, T(x, 3.8, z, ry + 0.3));
    B.add(new THREE.BoxGeometry(14, 0.05, 0.35), dark, T(x, 3.8, z, ry + 0.3 + Math.PI / 2));
    for (const s of [-1, 1]) B.add(new THREE.BoxGeometry(0.12, 0.12, 4.2), dark, T(x, 0.5, z, ry).multiply(new THREE.Matrix4().makeTranslation(s * 1.1, 0, 0)));
    B.add(superEllipsoid(0.9, 0.6, 0.5, 0.6, 0.6, 8, 6), glassM, T(x, 2.2, z, ry).multiply(new THREE.Matrix4().makeTranslation(0, 0, -2.6)));
    solid(x, 0, z, 3, 3.6, 7);
  };
  helo(-92, 36, 0.4);
  helo(-52, 56, -0.8);

  // ---- hangar + strike jet ----
  H.hangar = new THREE.Vector3(70, 0, -52);
  B.add(new THREE.BoxGeometry(31, 0.9, 46), corr, T(H.hangar.x, 16.2, H.hangar.z));
  B.add(new THREE.BoxGeometry(31, 0.5, 46), glowMat(0xdfe8ff, 0.6), T(H.hangar.x, 15.6, H.hangar.z), { cast: false });
  for (const s of [-1, 1]) B.add(new THREE.BoxGeometry(0.6, 16, 46), panel, T(H.hangar.x + s * 14.5, 8, H.hangar.z));
  B.add(new THREE.BoxGeometry(30, 15, 0.6), panel, T(H.hangar.x, 7.5, H.hangar.z - 23));
  B.add(new THREE.BoxGeometry(30, 0.5, 0.5), red, T(H.hangar.x, 15.3, H.hangar.z + 23));
  solid(H.hangar.x - 14.5, 0, H.hangar.z, 1, 16, 46); solid(H.hangar.x + 14.5, 0, H.hangar.z, 1, 16, 46); solid(H.hangar.x, 0, H.hangar.z - 23, 30, 15, 1);
  const jet = (x, z, ry, sc = 1) => {
    const M = (dx, dy, dz) => T(x, 0, z, ry, 0, 0, sc).multiply(new THREE.Matrix4().makeTranslation(dx, dy, dz));
    B.add(superEllipsoid(1.5, 1.4, 8.5, 0.55, 0.6, 16, 12), grey, M(0, 2.3, 0));
    B.add(superEllipsoid(1.1, 0.9, 2.6, 0.6, 0.6, 12, 8), glassM, M(0, 3.1, -4.2));
    for (const s of [-1, 1]) {
      B.add(new THREE.BoxGeometry(8, 0.18, 3.4), grey, M(s * 5.4, 2.1, 1.6).multiply(new THREE.Matrix4().makeRotationY(s * -0.4)));
      B.add(new THREE.CylinderGeometry(0.75, 0.9, 3.6, 12).rotateX(Math.PI / 2), dark, M(s * 2.6, 2.0, 3.4));
      B.add(new THREE.CircleGeometry(0.62, 12).translate(0, 0, 1.8).rotateX(0), glowMat(0x60c8ff, 2.5), M(s * 2.6, 2.0, 5.3));
      B.add(new THREE.BoxGeometry(0.12, 2.4, 2.2), grey, M(s * 1.4, 3.8, 7.2).multiply(new THREE.Matrix4().makeRotationZ(s * -0.2)));
    }
    solid(x, 0, z, 14, 4, 20);
  };
  jet(H.hangar.x, H.hangar.z + 4, Math.PI, 1.0);
  H.jet = new THREE.Vector3(H.hangar.x, 0, H.hangar.z + 4);

  // ---- control tower ----
  H.tower = new THREE.Vector3(-18, 0, -78);
  B.add(new THREE.BoxGeometry(9, 30, 9), concrete, T(H.tower.x, 15, H.tower.z));
  B.add(new THREE.BoxGeometry(16, 0.8, 16), dark, T(H.tower.x, 30.4, H.tower.z));
  B.add(new THREE.BoxGeometry(14, 5, 14), glassM, T(H.tower.x, 33.2, H.tower.z));
  B.add(new THREE.BoxGeometry(15.5, 0.8, 15.5), steel, T(H.tower.x, 36, H.tower.z));
  B.add(new THREE.BoxGeometry(14.2, 0.4, 14.2), glowMat(0x8fd8ff, 1.3), T(H.tower.x, 31, H.tower.z), { cast: false });
  B.add(new THREE.CylinderGeometry(0.15, 0.2, 10, 6), steel, T(H.tower.x + 4, 41, H.tower.z + 3));
  solid(H.tower.x, 0, H.tower.z, 9, 30, 9);
  solid(H.tower.x, 30, H.tower.z, 16, 1, 16);
  H.perches.push(new THREE.Vector3(H.tower.x + 4, 30.8, H.tower.z + 6));
  const tsign = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.6), new THREE.MeshBasicMaterial({ map: signTexture(t('SENTINEL · CONTROL'), { w: 1024, h: 180, bg: '#10141a', fg: '#8fd8ff', stripe: '#8fd8ff' }) }));
  tsign.position.set(H.tower.x, 24, H.tower.z + 4.6); S.add(tsign);

  // ---- command room (enclosed; doorway on the +z side) ----
  H.room = new THREE.Vector3(18, 0, 58);
  const rw = 30, rd = 18, rh = 6;
  B.add(new THREE.BoxGeometry(rw, 0.3, rd), flat(0x24282e, { rough: 0.35, metal: 0.4 }), T(H.room.x, 0.15, H.room.z), {});
  B.add(new THREE.BoxGeometry(rw + 1, 0.6, rd + 1), panel, T(H.room.x, rh + 0.3, H.room.z));
  B.add(new THREE.BoxGeometry(rw, 0.2, 0.2), glowMat(0xbfe8ff, 2.2), T(H.room.x, rh - 0.1, H.room.z - 3), { cast: false });
  B.add(new THREE.BoxGeometry(rw, 0.2, 0.2), glowMat(0xbfe8ff, 2.2), T(H.room.x, rh - 0.1, H.room.z + 3), { cast: false });
  const wallM = panel;
  B.add(new THREE.BoxGeometry(rw, rh, 0.5), wallM, T(H.room.x, rh / 2, H.room.z - rd / 2));
  for (const s of [-1, 1]) B.add(new THREE.BoxGeometry(0.5, rh, rd), wallM, T(H.room.x + s * rw / 2, rh / 2, H.room.z));
  for (const s of [-1, 1]) B.add(new THREE.BoxGeometry(rw / 2 - 3, rh, 0.5), wallM, T(H.room.x + s * (rw / 4 + 1.5), rh / 2, H.room.z + rd / 2));
  B.add(new THREE.BoxGeometry(6, rh - 3.6, 0.5), wallM, T(H.room.x, rh - (rh - 3.6) / 2, H.room.z + rd / 2));
  solid(H.room.x, 0, H.room.z - rd / 2, rw, rh, 0.6);
  for (const s of [-1, 1]) { solid(H.room.x + s * rw / 2, 0, H.room.z, 0.6, rh, rd); solid(H.room.x + s * (rw / 4 + 1.5), 0, H.room.z + rd / 2, rw / 2 - 3, rh, 0.6); }
  solid(H.room.x, 3.6, H.room.z + rd / 2, 6, rh - 3.6, 0.6);
  solid(H.room.x, rh, H.room.z, rw, 0.7, rd);
  // briefing wall screen, holo table, consoles
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(18, 4.2), new THREE.MeshBasicMaterial({ map: signTexture(t('PROJECT SENTINEL · ENERGY SIGNATURE · TESSERACT-CLASS'), { w: 1024, h: 240, bg: '#06121e', fg: '#6fd8ff', border: '#6fd8ff', size: 0.2 }), toneMapped: false }));
  screen.position.set(H.room.x, 3.1, H.room.z - rd / 2 + 0.3); S.add(screen);
  H.table = new THREE.Vector3(H.room.x, 0, H.room.z - 1);
  B.add(new THREE.CylinderGeometry(3.4, 3.2, 0.9, 28), dark, T(H.table.x, 0.45, H.table.z));
  B.add(new THREE.CylinderGeometry(3.0, 3.0, 0.08, 28), glowMat(0x58c8ff, 1.4), T(H.table.x, 0.95, H.table.z), { cast: false });
  for (const [dx, dz] of [[-10, -6], [-6, -6], [6, -6], [10, -6]]) { B.add(new THREE.BoxGeometry(3.2, 1.0, 1.4), dark, T(H.room.x + dx, 0.5, H.room.z + dz)); B.add(new THREE.BoxGeometry(2.8, 0.7, 0.05), glowMat(0x58c8ff, 1.6), T(H.room.x + dx, 1.5, H.room.z + dz - 0.2).multiply(new THREE.Matrix4().makeRotationX(-0.3)), { cast: false }); }
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), glowMat(0x58c8ff, 3));
  lamp.position.set(H.table.x, 1.7, H.table.z); S.add(lamp); H.holo = lamp;
  const halo = glowSprite(0x58c8ff, 5, 0.6); halo.position.copy(lamp.position); S.add(halo);
  const rsign = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.9), new THREE.MeshBasicMaterial({ map: signTexture(t('COMMAND'), { w: 512, h: 100, bg: '#10141a', fg: '#ffd070' }) }));
  rsign.position.set(H.room.x, 5.0, H.room.z + rd / 2 + 0.3); S.add(rsign);
  H.doorway = new THREE.Vector3(H.room.x, 0, H.room.z + rd / 2 + 4);
  // inside fill: soft hemi only (no PointLight), glow strips above carry the look

  // ---- containment dome + fence (the cube) ----
  H.dome = new THREE.Vector3(-85, 0, -55);
  B.add(new THREE.CylinderGeometry(11, 12, 0.5, 32), flat(0x303438, { rough: 0.5, metal: 0.4 }), T(H.dome.x, 0.25, H.dome.z), {});
  const dome = new THREE.Mesh(new THREE.SphereGeometry(8, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), flat(0x9ad0f0, { rough: 0.05, metal: 0.3, transparent: true, opacity: 0.22 }));
  dome.position.set(H.dome.x, 0.5, H.dome.z); S.add(dome);
  const cube = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), glowMat(0x4aa8ff, 5));
  cube.position.set(H.dome.x, 2.2, H.dome.z); S.add(cube); H.cube = cube;
  const chalo = glowSprite(0x58b4ff, 8, 0.8); chalo.position.copy(cube.position); S.add(chalo); H.cubeHalo = chalo;
  B.add(new THREE.CylinderGeometry(0.6, 0.9, 1.6, 10), dark, T(H.dome.x, 1.2, H.dome.z));
  solid(H.dome.x, 0, H.dome.z, 6, 4, 6);
  const post = new THREE.CylinderGeometry(0.1, 0.1, 3.6, 6);
  const fenceM = new THREE.MeshBasicMaterial({ color: 0x9aa4ae, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
  const FR = 22, FN = 28;
  for (let i = 0; i < FN; i++) {
    const a = i / FN * 6.283, a2 = (i + 1) / FN * 6.283;
    B.add(post, steel, T(H.dome.x + Math.cos(a) * FR, 1.8, H.dome.z + Math.sin(a) * FR));
    const seg = new THREE.Mesh(new THREE.PlaneGeometry(2 * FR * Math.sin(Math.PI / FN), 3.2), fenceM);
    seg.position.set(H.dome.x + Math.cos((a + a2) / 2) * FR, 1.8, H.dome.z + Math.sin((a + a2) / 2) * FR);
    seg.rotation.y = -(a + a2) / 2 + Math.PI / 2; S.add(seg);
  }
  // ---- container yard ----
  H.yard = new THREE.Vector3(95, 0, 62);
  const cols = [0xb83a2a, 0x2a5a9a, 0xd8a020, 0x3a7a4a, 0x8a8e96, 0xa8502a];
  H.crates = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    const n = 1 + ((r * 3 + c * 5) % 3);
    for (let k = 0; k < n; k++) {
      const x = H.yard.x + c * 7.2 - 10, z = H.yard.z + r * 3.6 - 6, y = 1.3 + k * 2.6;
      B.add(new THREE.BoxGeometry(6.1, 2.55, 2.45), flat(cols[(r * 4 + c + k) % cols.length], { rough: 0.55, metal: 0.3 }), T(x, y, z));
      if (k === n - 1) H.crates.push(new THREE.Vector3(x, y, z));
    }
    solid(H.yard.x + c * 7.2 - 10, 0, H.yard.z + r * 3.6 - 6, 6.2, 1 + n * 2.6, 2.5);
  }
  // ---- watchtowers, floodlights, vehicles ----
  for (const [x, z] of [[-135, -95], [135, -95], [-135, 95], [135, 95]]) {
    for (const [dx, dz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) B.add(new THREE.CylinderGeometry(0.14, 0.14, 9, 6), steel, T(x + dx, 4.5, z + dz));
    B.add(new THREE.BoxGeometry(4.4, 2.2, 4.4), grey, T(x, 10, z)); B.add(new THREE.BoxGeometry(5.2, 0.4, 5.2), dark, T(x, 11.3, z));
    B.add(new THREE.BoxGeometry(3.6, 0.6, 0.1), glowMat(0xffe0a0, 1.2), T(x, 10.4, z + 2.25), { cast: false });
    solid(x, 0, z, 4, 11, 4);
  }
  for (let i = 0; i < 12; i++) {
    const x = -120 + (i % 6) * 48, z = i < 6 ? -30 : 20;
    if (Math.hypot(x - H.pad.x, z - H.pad.z) < 24 || (x > 40 && z < -20)) continue;
    B.add(new THREE.CylinderGeometry(0.16, 0.2, 14, 8), steel, T(x, 7, z));
    B.add(new THREE.BoxGeometry(2.2, 0.5, 0.9), glowMat(0xfff0d0, 3), T(x, 14.2, z), { cast: false });
    const g = glowSprite(0xffe8c0, 12, 0.55); g.position.set(x, 14, z); S.add(g);
  }
  for (const [x, z, ry] of [[-30, 20, 0.3], [-24, 26, -0.2], [40, 20, 1.4], [-110, 70, 0.5]]) {
    B.add(new THREE.BoxGeometry(2.0, 1.1, 4.4), olive, T(x, 1.2, z, ry)); B.add(new THREE.BoxGeometry(1.9, 0.9, 1.8), glassM, T(x, 2.0, z, ry).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.4)));
    for (const [wx, wz] of [[-1, -1.5], [1, -1.5], [-1, 1.5], [1, 1.5]]) B.add(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 12).rotateZ(Math.PI / 2), dark, T(x, 0.45, z, ry).multiply(new THREE.Matrix4().makeTranslation(wx, 0, wz)));
    solid(x, 0, z, 3, 2.4, 5.4);
  }
  // perimeter railing
  for (let x = -148; x <= 148; x += 4) for (const z of [-108, 108]) B.add(new THREE.CylinderGeometry(0.06, 0.06, 1.1, 5), steel, T(x, 0.55, z), { cast: false });
  B.build(S, { name: 'base' });
  H.rotor = null;
  mission.onUpdate((dt) => { cube.rotation.y += dt * 0.8; cube.rotation.x += dt * 0.5; const k = 4 + Math.sin(mission.time * 3) * 0.8; chalo.scale.setScalar(k * 2); });
  return H;
}

import * as THREE from 'three';
import { StoryWorld, pbr, bakeEnv, practical, flickerLights, setFog } from '../../stage.js';
import { Batch, T, corrugatedSet, panelSet, kitMat, cable, lightShaft } from '../../env/kit.js';
import { workbench, crate, generator, toolbox, barrel, sheets } from '../../actors/props.js';
import { superEllipsoid, lathe } from '../../../armor/geom.js';
import { signTexture, flat, glowMat } from '../kit.js';
import { screenTexture } from '../../env/malibu.js';

// ---------------------------------------------------------------------------
// THE FOUNDRY — the antagonist's clandestine workshop: a derelict cable
// works in a riverside industrial park, rewired from the inside.
//
//   main hall   x -26..10, z -15..15   roll door (entry) on the west wall
//   drone bay   x  10..26, z -15..-1   half-built combat frames on racks
//   control     x  10..26, z   1..15  security servers, camera wall
//   gallery     a steel catwalk along the north wall of the hall (y 4.2)
//
// Everything is batched per material; 6 practical lights, 2 with shadows.
// Returns handles for scans, breakers, turrets spots, vents, doors.
// ---------------------------------------------------------------------------
export const HALL = { x0: -26, x1: 26, z0: -15, z1: 15, h: 9.5 };

export function buildFoundry(mission) {
  const S = mission.scene;
  const q = mission.story.quality.p;
  const world = new StoryWorld({ height: () => 0 });
  mission.world = world;
  const B = new Batch();
  const H = { scans: [], breakers: [], turretSpots: [], vents: [], cover: [], lights: [] };

  // ---------------- materials ----------------
  const floor = pbr('concrete', { scale: 4, color: 0x8a8680, roughness: 0.85 });
  const corr = kitMat(corrugatedSet('rust'), { scale: 2.2, color: 0x9a9088 });
  const corrBlue = kitMat(corrugatedSet('blue'), { scale: 2.2, color: 0x8090a0 });
  const panel = kitMat(panelSet('dark'), { scale: 3 });
  const steel = flat(0x4a4e54, { metal: 0.8, rough: 0.45 });
  const dark = flat(0x1c1d20, { metal: 0.6, rough: 0.5 });
  const yellow = flat(0xc89a18, { rough: 0.55 });
  const copper = new THREE.MeshStandardMaterial({ color: 0xb8683a, metalness: 1, roughness: 0.32 });
  const grime = flat(0x3a3630, { rough: 0.9 });

  // ---------------- shell ----------------
  const { x0, x1, z0, z1, h } = HALL;
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + 40, z1 - z0 + 40).rotateX(-Math.PI / 2), floor);
  fl.position.set((x0 + x1) / 2, 0, 0); fl.receiveShadow = true; S.add(fl);
  // walls (outer): box geometry per segment, west wall has the roll door gap z -4..4
  const wall = (cx, cz, w, d, mat = corr, hh = h, y0 = 0, solid = true) => {
    B.add(new THREE.BoxGeometry(w, hh, d), mat, T(cx, y0 + hh / 2, cz));
    if (solid) world.addBox(cx, y0, cz, Math.max(w, 1.2), hh, Math.max(d, 1.2), 'wall');   // thick collision: raycasts step ~1 m
  };
  wall((x0 + x1) / 2, z0 - 0.2, x1 - x0, 0.4);
  wall((x0 + x1) / 2, z1 + 0.2, x1 - x0, 0.4);
  wall(x1 + 0.2, 0, 0.4, z1 - z0);
  wall(x0 - 0.2, (z0 - 4) / 2, 0.4, -4 - z0);
  wall(x0 - 0.2, (z1 + 4) / 2, 0.4, z1 - 4);
  wall(x0 - 0.2, 0, 0.4, 8, corr, h - 5.5, 5.5, false);
  // roof: dark corrugated with skylight strips
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(Math.PI / 2), corrBlue);
  roof.position.set((x0 + x1) / 2, h, 0); S.add(roof);
  for (let x = x0 + 4; x < x1; x += 8) {
    B.add(new THREE.BoxGeometry(0.3, 0.6, z1 - z0), steel, T(x, h - 0.3, 0));   // trusses
    B.add(new THREE.BoxGeometry(0.12, 1.4, z1 - z0), steel, T(x, h - 1.1, 0));
  }
  // interior partition at x=10: doors to the drone bay (z -9..-5) and control room (z 6..10)
  const px = 10;
  wall(px, -13, 0.3, 4, panel, 5);
  wall(px, (-5 + -1) / 2 - 0.5, 0.3, 5, panel, 5);
  wall(px, 3.5, 0.3, 5, panel, 5);
  wall(px, 12.5, 0.3, 5, panel, 5);
  wall(18, 0, 16, 0.3, panel, 5);   // between bay and control
  B.add(new THREE.BoxGeometry(16.3, 0.25, 30), dark, T(18, 5.1, 0));          // mezzanine slab over both rooms
  // ---------------- gallery catwalk along the north wall ----------------
  for (let x = -24; x < 9; x += 3) {
    B.add(new THREE.BoxGeometry(3, 0.12, 2.2), steel, T(x + 1.5, 4.2, 13.8));
    B.add(new THREE.BoxGeometry(0.08, 1.0, 0.08), yellow, T(x, 4.75, 12.75));
  }
  B.add(new THREE.BoxGeometry(33, 0.06, 0.06), yellow, T(-7.5, 5.2, 12.75));
  world.addBox(-7.5, 4.05, 13.8, 33, 0.2, 2.2, 'deck');
  for (let x = -24; x < 9; x += 6) B.add(new THREE.CylinderGeometry(0.1, 0.1, 4.2, 8), steel, T(x, 2.1, 12.8));

  // ---------------- dressing ----------------
  const place = (obj, x, z, ry = 0, y = 0, solid = null) => {
    B.addObject(obj, T(x, y, z, ry));
    if (solid) world.addBox(x, y, z, solid[0], solid[1], solid[2], 'prop');
  };
  // workbenches with tools and coils (the harness was built here)
  const benches = [[-18, -11, 0], [-11, -11, 0], [-4, -11, 0], [-20, 9, Math.PI], [-13, 9, Math.PI], [2, 4, Math.PI / 2]];
  for (const [x, z, ry] of benches) {
    place(workbench(2.6, 1.0), x, z, ry, 0, [ry % Math.PI ? 1 : 2.6, 1.0, ry % Math.PI ? 2.6 : 1]);
    place(toolbox(), x - 0.6, z, ry + 0.2, 0.96);
    // coil prototypes on the bench
    for (let i = 0; i < 2; i++) B.add(new THREE.TorusGeometry(0.16, 0.06, 8, 16), copper, T(x + 0.4 + i * 0.45, 1.06, z, 0, Math.PI / 2));
    H.cover.push(new THREE.Vector3(x, 0, z + (ry ? -1.6 : 1.6)));
  }
  // crates & barrels as cover
  const stacks = [[-8, 0], [-16, -2], [-1, -6], [4, 10], [-22, 2.5], [6, -11]];
  for (const [x, z] of stacks) {
    place(crate(1.4, 1.0, 1.2, 'green'), x, z, 0.1, 0, [1.5, 1.0, 1.3]);
    place(crate(1.2, 0.9, 1.0, 'green'), x + 0.1, z + 0.05, -0.2, 1.0, [1.3, 1.9, 1.1]);
    place(barrel(0x3a4a5a), x + 1.4, z + 0.6, 0, 0, [0.8, 1.0, 0.8]);
    H.cover.push(new THREE.Vector3(x - 1.4, 0, z), new THREE.Vector3(x + 1.4, 0, z - 1.4));
  }
  place(sheets(5), -24, -8, Math.PI / 2, 0);
  place(generator(), -23.5, 11.5, 0, 0, [2.4, 1.6, 1.4]);
  // wire spools, scrap
  for (let i = 0; i < 6; i++) B.add(lathe([[0.7, -0.5], [0.7, 0.5], [0.35, 0.5], [0.35, -0.5]], 16), i % 2 ? copper : grime, T(-25 + i * 1.6, 0.7, -13.8, 0, Math.PI / 2));
  // hanging chains / cables
  for (let i = 0; i < 10; i++) cable(B, dark, new THREE.Vector3(-24 + i * 3.3, h - 1, -6 + (i % 3) * 4), new THREE.Vector3(-22 + i * 3.3, h - 1, -2 + (i % 3) * 4), { sag: 1.6 + (i % 4) * 0.6, r: 0.025 });

  // ---------------- the whip test rig (centre of the hall) ----------------
  const rig = new THREE.Vector3(-8, 0, 6);
  H.rig = rig;
  B.add(new THREE.CylinderGeometry(2.2, 2.4, 0.4, 24), dark, T(rig.x, 0.2, rig.z));
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2;
    B.add(new THREE.CylinderGeometry(0.12, 0.16, 3.4, 10), steel, T(rig.x + Math.cos(a) * 1.9, 2.1, rig.z + Math.sin(a) * 1.9));
    for (let k = 0; k < 4; k++) B.add(new THREE.TorusGeometry(0.22, 0.07, 8, 14), copper, T(rig.x + Math.cos(a) * 1.9, 1.2 + k * 0.6, rig.z + Math.sin(a) * 1.9, 0, Math.PI / 2));
  }
  world.addBox(rig.x, 0, rig.z, 4.4, 0.4, 4.4, 'deck');
  // harness prototype on a stand
  const harness = new THREE.Group();
  harness.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.4, 6), steel));
  harness.children[0].position.y = 0.7;
  const torso = new THREE.Mesh(superEllipsoid(0.22, 0.3, 0.14, 0.4, 0.5, 12, 8), dark); torso.position.y = 1.5; harness.add(torso);
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16).rotateX(Math.PI / 2), glowMat(0x8fd0ff, 2.5)); core.position.set(0, 1.55, -0.15); harness.add(core);
  harness.position.set(rig.x, 0.4, rig.z); harness.rotation.y = 0.6;
  S.add(harness);
  H.harness = harness; H.harnessCore = core;
  // ---------------- capacitor bank (east side of the hall) ----------------
  const cap = new THREE.Vector3(5, 0, -3);
  for (let i = 0; i < 5; i++) {
    B.add(new THREE.CylinderGeometry(0.42, 0.42, 2.4, 16), i % 2 ? steel : dark, T(cap.x, 1.2, cap.z - 4 + i * 1.0));
    B.add(new THREE.CylinderGeometry(0.46, 0.46, 0.12, 16), yellow, T(cap.x, 2.45, cap.z - 4 + i * 1.0));
  }
  world.addBox(cap.x, 0, cap.z - 2, 1, 2.5, 5.2, 'prop');
  H.capBank = cap.clone().setZ(cap.z - 2);
  // ---------------- blueprint wall (drone schematics) ----------------
  const bp = new THREE.Mesh(new THREE.PlaneGeometry(6, 3), new THREE.MeshStandardMaterial({ map: blueprintTexture(), roughness: 0.9, emissive: 0x112233, emissiveIntensity: 0.4 }));
  bp.position.set(-13, 2.4, -14.75); S.add(bp);
  H.blueprint = new THREE.Vector3(-13, 0, -13.2);

  // ---------------- drone bay ----------------
  H.bay = new THREE.Vector3(18, 0, -8);
  for (let i = 0; i < 4; i++) {
    const x = 13 + i * 3.6;
    B.add(new THREE.BoxGeometry(0.2, 4.6, 0.2), yellow, T(x - 1, 2.3, -13.8));
    B.add(new THREE.BoxGeometry(0.2, 4.6, 0.2), yellow, T(x + 1, 2.3, -13.8));
    B.add(new THREE.BoxGeometry(2.2, 0.2, 1.2), yellow, T(x, 4.5, -13.6));
  }
  H.rackSpots = [0, 1, 2, 3].map((i) => new THREE.Vector3(13 + i * 3.6, 0.15, -13.2));
  place(workbench(3, 1.1), 18, -4, 0, 0, [3, 1, 1.1]);
  H.droneTable = new THREE.Vector3(18, 0, -5.4);
  H.cover.push(new THREE.Vector3(18, 0, -2.6), new THREE.Vector3(14, 0, -6), new THREE.Vector3(22, 0, -6));

  // ---------------- control room ----------------
  H.control = new THREE.Vector3(18, 0, 8);
  for (let i = 0; i < 4; i++) {
    B.add(new THREE.BoxGeometry(0.8, 2.2, 1.0), dark, T(24.6, 1.1, 2.6 + i * 1.2));
    world.addBox(24.6, 0, 2.6 + i * 1.2, 0.8, 2.2, 1.0, 'prop');
  }
  const scr = new THREE.MeshBasicMaterial({ map: screenTexture('code', '#ff6a50'), toneMapped: true });
  for (let i = 0; i < 6; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.75), scr); m.position.set(14 + (i % 3) * 1.3, 2.2 + Math.floor(i / 3) * 0.85, 14.7); m.rotation.y = Math.PI; S.add(m); }
  place(workbench(3.4, 1.0), 18, 12.5, Math.PI, 0, [3.4, 1, 1]);
  H.server = new THREE.Vector3(24, 0, 6.5);
  H.terminal = new THREE.Vector3(18, 0, 11.3);
  H.cover.push(new THREE.Vector3(16, 0, 6), new THREE.Vector3(21, 0, 4));

  // ---------------- breakers (security power) ----------------
  const brk = [[-25.6, -10, Math.PI / 2], [22, -14.6, 0], [25.6, 12, -Math.PI / 2]];
  for (const [x, z, ry] of brk) {
    B.add(new THREE.BoxGeometry(1.0, 1.4, 0.3), panel, T(x, 1.6, z, ry));
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a20 }));
    lamp.position.set(x, 2.45, z).add(new THREE.Vector3(Math.sin(ry) * 0.18, 0, Math.cos(ry) * 0.18));
    S.add(lamp);
    H.breakers.push({ pos: new THREE.Vector3(x + Math.sin(ry) * 1.2, 0, z + Math.cos(ry) * 1.2), lamp, on: true });
  }
  // turret spots: on the gallery, on the partition, in the bay
  H.turretSpots = [
    { pos: new THREE.Vector3(-18, 4.26, 13.5), heading: Math.PI },
    { pos: new THREE.Vector3(2, 4.26, 13.5), heading: Math.PI },
    { pos: new THREE.Vector3(9.2, 5.25, -3), heading: -Math.PI / 2 },
    { pos: new THREE.Vector3(24, 0, -10), heading: -Math.PI / 2 },
    { pos: new THREE.Vector3(12.5, 0, 13.5), heading: Math.PI * 0.75 },
  ];
  // ventilation hatches the crawlers come out of
  for (const [x, z] of [[-20, -14.6], [-6, 14.6], [0, -14.6], [16, 0.6], [25.5, -4]]) {
    B.add(new THREE.BoxGeometry(1.2, 0.8, 0.1), dark, T(x, 0.5, z, Math.abs(x) > 25 ? Math.PI / 2 : 0));
    H.vents.push(new THREE.Vector3(x, 0, z + (z > 0 ? -0.8 : 0.8)));
  }
  // the roll door (entry / exit): a separate mesh so it can close and blow out
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5.5, 8), corrBlue);
  door.position.set(x0 - 0.2, 2.75 + 5.5, 0); door.castShadow = true; S.add(door);
  H.door = door;
  H.doorPos = new THREE.Vector3(x0 + 0.5, 0, 0);
  H.outside = new THREE.Vector3(x0 - 30, 0, 0);
  // signage
  const sgn = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), new THREE.MeshBasicMaterial({ map: signTexture('BRENNICK CABLE WORKS', { w: 512, h: 128, bg: '#2a2c2e', fg: '#c8c0a8' }) }));
  sgn.position.set(x0 - 0.45, 6.6, 0); sgn.rotation.y = -Math.PI / 2; S.add(sgn);
  const keep = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshBasicMaterial({ map: signTexture('NO ENTRY', { w: 256, h: 80, bg: '#c8a018', fg: '#111', stripe: ['#111'] }) }));
  keep.position.set(px - 0.2, 3.4, -7); keep.rotation.y = -Math.PI / 2; S.add(keep);

  // ---------------- outside: dock yard, river, skyline silhouettes ----------------
  const yard = new THREE.Mesh(new THREE.PlaneGeometry(200, 140).rotateX(-Math.PI / 2), pbr('concrete', { scale: 6, color: 0x5a5a5a }));
  yard.position.set(-80, -0.02, 0); yard.receiveShadow = true; S.add(yard);
  for (let i = 0; i < 14; i++) {
    const hh = 8 + (i * 37 % 11) * 3;
    B.add(new THREE.BoxGeometry(14, hh, 12), i % 2 ? corr : panel, T(-60 - (i % 4) * 26, hh / 2, -60 + Math.floor(i / 4) * 40 + (i % 3) * 6));
  }

  // ---------------- light ----------------
  S.background = new THREE.Color(0x0a0c10);
  S.environment = bakeEnv(mission.renderer, { room: true, tint: 0x5a6470 });
  S.environmentIntensity = 0.35;
  H.hemi = new THREE.HemisphereLight(0x6a7a90, 0x2a241e, 0.6); S.add(H.hemi);
  S.fog = new THREE.FogExp2(0x14181c, 0.012);
  setFog({ heightK: 0, ground: 0, sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Color(0x202830) });
  const shadows = q.shadows ? 2 : 0;
  const L = [
    [-16, 7.6, 0, 0xffc890, 60, 22, shadows > 0, 0.15],
    [-2, 7.6, 0, 0xffc890, 50, 20, shadows > 1, 0.4],
    [18, 4.4, -8, 0x9ab8ff, 40, 14, false, 0],
    [18, 4.4, 8, 0xff8a6a, 30, 14, false, 0],
    [rig.x, 3.6, rig.z, 0x8fd0ff, 20, 10, false, 0.6],
    [-24, 3, 11.5, 0xffa050, 14, 8, false, 0.3],
  ];
  for (const [x, y, z, c, i, d, sh, fl] of L) H.lights.push(practical(S, new THREE.Vector3(x, y, z), { color: c, intensity: i, distance: d, decay: 1.3, shadow: sh, flicker: fl }));
  H.rigLight = H.lights[4];
  mission.onUpdate(() => flickerLights(H.lights, mission.time));
  // moonlight shafts through the skylights
  for (const x of [-18, -6, 4]) S.add(lightShaft({ top: new THREE.Vector3(x, h, -3), bottom: new THREE.Vector3(x + 2, 0, 1), r0: 0.8, r1: 2.4, color: 0x9ab0d0, opacity: 0.06 }));
  // practical fixtures
  for (const [x, y, z] of L.slice(0, 2)) B.add(new THREE.CylinderGeometry(0.2, 0.6, 0.35, 12, 1, true), dark, T(x, y + 0.2, z));

  B.build(S, { name: 'foundry' });
  return H;
}

function blueprintTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#16304a'; g.fillRect(0, 0, 1024, 512);
  g.strokeStyle = 'rgba(160,200,240,0.18)';
  for (let x = 0; x < 1024; x += 32) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 512); g.stroke(); }
  for (let y = 0; y < 512; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(1024, y); g.stroke(); }
  g.strokeStyle = '#cfe4ff'; g.lineWidth = 3;
  // three drone silhouettes: humanoid, aerial, heavy (rough strokes)
  const fig = (cx, s) => { g.strokeRect(cx - 30 * s, 140, 60 * s, 90 * s); g.beginPath(); g.arc(cx, 120, 18 * s, 0, 7); g.stroke(); g.strokeRect(cx - 60 * s, 150, 22 * s, 90 * s); g.strokeRect(cx + 38 * s, 150, 22 * s, 90 * s); g.strokeRect(cx - 26 * s, 240 * s, 20 * s, 110 * s); g.strokeRect(cx + 6 * s, 240 * s, 20 * s, 110 * s); };
  fig(180, 1);
  g.beginPath(); g.ellipse(520, 220, 120, 34, 0, 0, 7); g.stroke(); g.beginPath(); g.arc(380, 220, 40, 0, 7); g.arc(660, 220, 40, 0, 7); g.stroke();
  g.strokeRect(780, 130, 150, 130); g.strokeRect(760, 150, 30, 160); g.strokeRect(920, 150, 34, 180); g.strokeRect(800, 260, 40, 150); g.strokeRect(870, 260, 40, 150);
  g.fillStyle = '#cfe4ff'; g.font = 'bold 26px monospace';
  g.fillText('FRAME A · INFANTRY', 80, 470); g.fillText('FRAME B · AIR', 430, 470); g.fillText('FRAME C · SIEGE', 760, 470);
  g.font = '18px monospace'; g.fillText('POWER: MINIATURE ARC CELL — REV 7', 380, 40);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

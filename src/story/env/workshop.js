import * as THREE from 'three';
import { practical, pbr, rockGeometry } from '../stage.js';
import { canvas2d, tex, makeRng } from '../../gfx.js';
import { Batch, T as TK, cable, glowSprite } from './kit.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import {
  workbench, crate, starkMissile, sheets, generator, toolbox, anvil, carBattery, barrel, weaponRack, jerrycan, assemble, mats,
} from '../actors/props.js';

// ---------------------------------------------------------------------------
// Dressing for the captives' cell / workshop (Missions 2–4): cots, benches,
// the stack of Stark crates and missiles they were ordered to use, scrap,
// forge, generator, the barred gate, surveillance cameras, the blueprint.
// Returns handles the missions animate or interact with.
// ---------------------------------------------------------------------------
const T = (x = 0, y = 0, z = 0, ry = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(1, 1, 1));

export function dressWorkshop(mission, { gateOpen = false, stockpile = true } = {}) {
  const S = mission.scene, W = mission.world;
  const place = (obj, x, z, ry = 0, y = 0, solid = null) => {
    obj.position.set(x, y, z);
    obj.rotation.y = ry;
    S.add(obj);
    if (solid) W.addBox(x, y, z, solid[0], solid[1], solid[2], 'prop');
    return obj;
  };
  const H = {};

  // cots
  const cot = () => assemble([
    [superEllipsoid(0.42, 0.06, 1.0, 0.3, 0.3, 10, 6), mats.canvas(), T(0, 0.45, 0)],
    ...[[-0.38, -0.9], [0.38, -0.9], [-0.38, 0.9], [0.38, 0.9]].map(([x, z]) => [lathe([[0.02, 0], [0.02, 0.45]], 6), mats.iron(), T(x, 0, z)]),
    [superEllipsoid(0.2, 0.06, 0.14, 0.6, 0.6, 8, 6), mats.canvas(), T(0, 0.55, -0.75)],
  ]);
  H.tonyCot = place(cot(), 6.4, 4.6, 0, 0, [0.9, 0.5, 2.1]);
  H.yinsenCot = place(cot(), 3.8, 5.6, Math.PI / 2, 0, [2.1, 0.5, 0.9]);

  // main forge bench (the build area) + side benches
  H.bench = place(workbench(2.6, 1.0), -4.2, 3.6, 0, 0, [2.6, 1.0, 1.0]);
  H.bench2 = place(workbench(2.0, 0.9), -6.6, -1.5, Math.PI / 2, 0, [0.9, 1.0, 2.0]);
  H.bench3 = place(workbench(2.2, 0.9), 5.6, -2.8, -Math.PI / 2, 0, [0.9, 1.0, 2.2]);
  place(toolbox(), -4.8, 3.5, 0.2, 0.96);
  place(toolbox(), 5.4, -3.2, -0.4, 0.96);
  // rack frame where the Mark I gets built
  H.rackPos = new THREE.Vector3(-1.6, 0, 4.4);
  const rack = assemble([
    [lathe([[0.04, 0], [0.04, 3.1]], 8), mats.iron(), T(-0.9, 0, 0)],
    [lathe([[0.04, 0], [0.04, 3.1]], 8), mats.iron(), T(0.9, 0, 0)],
    [lathe([[0.035, -1], [0.035, 1]], 8).rotateZ(Math.PI / 2), mats.iron(), T(0, 3.05, 0)],
    [lathe([[0.012, 0], [0.012, 0.7]], 6), mats.dark(), T(-0.25, 2.4, 0)],
    [lathe([[0.012, 0], [0.012, 0.7]], 6), mats.dark(), T(0.25, 2.4, 0)],
  ]);
  H.rack = place(rack, H.rackPos.x, H.rackPos.z, Math.PI, 0);
  // chain hoist
  H.hoist = place(assemble([[superEllipsoid(0.12, 0.16, 0.1, 0.5, 0.5, 8, 6), mats.iron(), T(0, 3.6, 0)]]), H.rackPos.x, H.rackPos.z, 0);

  // Stark crates + missiles (the "Jericho" parts they demand)
  if (stockpile) {
    for (let i = 0; i < 6; i++) {
      const c = crate(1.2, 0.8, 0.9, i % 3 === 0 ? 'stark' : 'green');
      place(c, 4.8 + (i % 3) * 1.25, -4.6 + Math.floor(i / 3) * 0.02, 0.05 * (i - 3), Math.floor(i / 3) * 0.8);
    }
    W.addBox(6.05, 0, -4.6, 3.8, 1.6, 1.0, 'prop');
    H.crates = new THREE.Vector3(6, 0, -4.0);
    H.missiles = [];
    for (let i = 0; i < 3; i++) {
      const m = starkMissile(2.8);
      m.rotation.y = Math.PI / 2;
      place(m, 1.2 + i * 0.05, 6.15 - i * 0.02, 0, 0.25 + i * 0.46);
      m.rotation.set(0, Math.PI / 2, 0);
      H.missiles.push(m);
    }
    W.addBox(1.2, 0, 6.15, 3, 1.2, 0.9, "prop");
    H.missilePos = new THREE.Vector3(1.2, 0, 5.4);
  }
  // scrap metal + barrels + jerrycans
  H.scrap = place(sheets(6), -6.4, 5.5, 0.4, 0, [1.3, 0.3, 1.0]);
  place(sheets(4), -0.4, -4.8, -0.3, 0);
  for (let i = 0; i < 4; i++) place(barrel(i % 2 ? 0x4a5a3a : 0x5a3a2a), -7.2 + (i % 2) * 0.65, -4.8 + Math.floor(i / 2) * 0.65, i, 0, [0.6, 0.9, 0.6]);
  place(jerrycan(), 2.2, -5.4, 0.3);
  place(jerrycan(), 2.6, -5.3, -0.2);
  place(weaponRack(), 7.6, 1.6, -Math.PI / 2, 0, [0.4, 1.4, 1.7]);
  // generator (humming) + cables
  H.generator = place(generator(), 7.2, 5.6, -Math.PI / 2, 0, [0.9, 1.0, 1.4]);
  // car battery next to Tony's cot (the electromagnet power)
  H.battery = place(carBattery(), 5.6, 4.0, 0.3, 0.0);
  // anvil + forge pit
  H.anvil = place(anvil(), -1.2, 1.2, 0.5, 0, [0.6, 0.8, 0.5]);
  const forge = assemble([
    [lathe([[0.0, 0], [0.55, 0], [0.62, 0.45], [0.5, 0.5], [0.0, 0.4]], 16), mats.iron(), T(0, 0, 0)],
  ]);
  H.forgePos = new THREE.Vector3(-4.6, 0, 0.4);
  place(forge, H.forgePos.x, H.forgePos.z, 0, 0, [1.2, 0.6, 1.2]);
  const coals = new THREE.Mesh(new THREE.CircleGeometry(0.48, 16).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x200800, emissive: 0xff4a10, emissiveIntensity: 2.5, roughness: 1 }));
  coals.position.set(H.forgePos.x, 0.42, H.forgePos.z);
  S.add(coals);
  H.coals = coals;
  H.forgeLight = practical(S, H.forgePos.clone().setY(1.0), { color: 0xff6a20, intensity: 24, distance: 10, flicker: 0.6 });
  mission.onUpdate(() => {
    coals.material.emissiveIntensity = 2.2 + Math.sin(mission.time * 7) * 0.4 + Math.sin(mission.time * 13) * 0.3;
    if (Math.random() < 0.15) mission.fx.spawn(H.forgePos.clone().setY(0.5).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, 0, (Math.random() - 0.5) * 0.6)), new THREE.Vector3(0, 1.5 + Math.random(), 0), new THREE.Color(1, 0.45, 0.1), 0.25, 1.2, 0.98, 0.5);
  });

  // work lamp over the main bench
  H.lamp = practical(S, new THREE.Vector3(-3.4, 2.4, 3.2), { color: 0xffd2a0, intensity: 30, distance: 9, decay: 1.3, shadow: false });

  // barred gate at the cell entrance (z = -6)
  const bars = [];
  for (let i = 0; i < 9; i++) bars.push([lathe([[0.025, 0], [0.025, 3.1]], 6), mats.iron(), T(-1.5 + i * 0.375, 0, 0)]);
  for (const y of [0.3, 1.6, 2.9]) bars.push([lathe([[0.03, -1.6], [0.03, 1.6]], 6).rotateZ(Math.PI / 2), mats.rust(), T(0, y, 0)]);
  const gate = assemble(bars);
  gate.position.set(0, 0, -6);
  S.add(gate);
  H.gate = gate;
  H.gateBox = W.addBox(0, 0, -6, 3.4, 3.2, 0.3, 'gate');
  H.setGate = (open) => {
    gate.position.x = open ? 3.2 : 0;
    if (open) W.remove(H.gateBox); else H.gateBox = W.addBox(0, 0, -6, 3.4, 3.2, 0.3, 'gate');
  };
  if (gateOpen) H.setGate(true);

  // surveillance cameras with blinking red LEDs
  H.cams = [];
  for (const [x, y, z, ry] of [[7.2, 3.3, -5.2, -2.4], [-7.3, 3.4, 6.2, 0.9]]) {
    const cam = new THREE.Group();
    cam.position.set(x, y, z);
    cam.rotation.y = ry;
    cam.add(assemble([
      [superEllipsoid(0.1, 0.09, 0.2, 0.3, 0.3, 8, 6), mats.dark(), T(0, 0, 0)],
      [lathe([[0.05, 0], [0.05, 0.05]], 10).rotateX(Math.PI / 2), mats.gun(), T(0, 0, -0.2)],
      [lathe([[0.015, 0], [0.015, 0.3]], 6), mats.dark(), T(0, 0, 0.1)],
    ]));
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 4), new THREE.MeshBasicMaterial({ color: 0xff2010 }));
    led.position.set(0.06, 0.06, -0.16);
    cam.add(led);
    S.add(cam);
    H.cams.push({ cam, led, pos: cam.position });
  }
  mission.onUpdate(() => { for (const c of H.cams) c.led.visible = Math.sin(mission.time * 4) > 0; });

  // blueprint sheet on the main bench (drawn schematic of the Mark I)
  H.blueprint = blueprintSheet();
  H.blueprint.position.set(-3.8, 0.97, 3.5);
  H.blueprint.rotation.set(-Math.PI / 2, 0, 0.12);
  H.blueprint.visible = false;
  S.add(H.blueprint);

  dressZones(mission, H);
  return H;
}

// ---------------------------------------------------------------------------
// The workshop's functional zones, all merged into one batch (a handful of
// draw calls): fabrication (forge hood + extraction duct, welding cart with
// gas cylinders, tool board, grinder, quench bucket), assembly (parts laid
// out on the bench, plate stock leaning on the wall, the rack's work lamp),
// storage (shelving, ammo boxes, sacks), power (fuel drums, junction box,
// floor cable runs), living corner (rug, tin plates, the backgammon board),
// plus oil stains and soot. Nothing here collides with mission positions.
// ---------------------------------------------------------------------------
function dressZones(mission, H) {
  const S = mission.scene, W = mission.world;
  const B = new Batch();
  // small clutter does not cast (point-light shadows render every caster 6x)
  const add = (g, m, t, o = {}) => B.add(g, m, t, { cast: false, ...o });
  const iron = mats.iron(), rust = mats.rust(), dark = mats.dark(), wood = mats.wood(), steel = mats.steel(), canvasM = mats.canvas();
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const cyl = (r, h, n = 12) => new THREE.CylinderGeometry(r, r, h, n);
  const ceil = (x, z) => (W.ceiling ? W.ceiling(x, z) : 4) - 0.25;
  const rng = makeRng(42);

  // ---- fabrication: forge hood + extraction duct to the corridor ----
  const F = H.forgePos;
  const hood = new THREE.CylinderGeometry(0.22, 0.95, 0.75, 4, 1, true);
  add(hood, rust, TK(F.x, 2.45, F.z, Math.PI / 4), { cast: true });
  add(cyl(0.16, 0.12, 4), iron, TK(F.x, 2.86, F.z, Math.PI / 4));
  const ductY = ceil(-4.6, -2) - 0.1;
  const duct = new THREE.CatmullRomCurve3([
    new THREE.Vector3(F.x, 2.85, F.z), new THREE.Vector3(F.x, ductY, F.z - 0.2), new THREE.Vector3(F.x + 0.3, ductY, -3.5),
    new THREE.Vector3(-2.2, ductY - 0.05, -5.2), new THREE.Vector3(-1.2, ceil(-1.2, -5.8) - 0.2, -5.8),
  ], false, 'catmullrom', 0.2);
  add(new THREE.TubeGeometry(duct, 40, 0.13, 8, false), iron, new THREE.Matrix4(), { cast: false });
  // duct straps
  for (let i = 1; i < 6; i++) { const p = duct.getPoint(i / 6); add(cyl(0.012, Math.max(0.1, ceil(p.x, p.z) + 0.2 - p.y), 4), dark, TK(p.x, (p.y + ceil(p.x, p.z) + 0.2) / 2, p.z), { cast: false }); }
  // improvised fan box where the duct leaves the cell
  add(box(0.55, 0.55, 0.3), rust, TK(-1.2, ceil(-1.2, -5.8) - 0.25, -5.75));
  // welding cart with two gas cylinders and hoses
  const wc = new THREE.Vector3(-7.15, 0, 2.3);
  add(box(0.55, 0.06, 0.4), iron, TK(wc.x, 0.25, wc.z));
  for (const [dx, dz] of [[-0.22, -0.16], [0.22, -0.16], [-0.22, 0.16], [0.22, 0.16]]) add(cyl(0.015, 0.25, 5), iron, TK(wc.x + dx, 0.125, wc.z + dz), { cast: false });
  for (const [dx, col] of [[-0.12, 0x1a3a6a], [0.13, 0x8a2a1a]]) {
    const m = gasMat(col);
    add(lathe([[0, 0], [0.11, 0], [0.11, 1.0], [0.08, 1.12], [0.03, 1.16], [0, 1.16]], 14), m, TK(wc.x + dx, 0.28, wc.z), { cast: true });
    add(cyl(0.025, 0.08, 6), steel, TK(wc.x + dx, 1.48, wc.z));
  }
  cable(B, mats.red(), new THREE.Vector3(wc.x - 0.12, 1.5, wc.z), new THREE.Vector3(-6.3, 0.98, -0.9), { sag: 0.7, r: 0.012 });
  cable(B, dark, new THREE.Vector3(wc.x + 0.13, 1.5, wc.z), new THREE.Vector3(-6.4, 0.98, -1.2), { sag: 0.8, r: 0.012 });
  // tool board on the west wall behind the side bench
  const tb = new THREE.Vector3(-7.75, 1.7, -1.5);
  add(box(0.04, 1.0, 1.8), wood, TK(tb.x, tb.y, tb.z));
  for (let i = 0; i < 9; i++) {
    const z = tb.z - 0.75 + i * 0.19, L = 0.22 + rng() * 0.22;
    add(box(0.03, L, 0.035), i % 3 ? iron : dark, TK(tb.x + 0.05, tb.y + 0.1 - (rng() * 0.2), z, 0, 0, 0), { cast: false });
    if (i % 3 === 0) add(box(0.05, 0.07, 0.12), iron, TK(tb.x + 0.06, tb.y + 0.1 + L / 2, z), { cast: false });
  }
  // bench grinder on the side bench
  add(box(0.18, 0.14, 0.14), dark, TK(-6.6, 1.03, -0.9));
  for (const s of [-1, 1]) add(cyl(0.09, 0.03, 16).rotateX(Math.PI / 2), steel, TK(-6.6, 1.06, -0.9 + s * 0.12));
  // quench bucket by the anvil
  add(lathe([[0, 0], [0.16, 0], [0.19, 0.32], [0.18, 0.33], [0, 0.31]], 12), rust, TK(-2.0, 0, 0.5));
  add(new THREE.CircleGeometry(0.17, 12).rotateX(-Math.PI / 2), waterMat(), TK(-2.0, 0.29, 0.5), { cast: false });

  // ---- assembly: parts on the bench, plate stock, the lamp fixture ----
  const shell = superEllipsoid(0.13, 0.15, 0.14, 0.4, 0.5, 14, 10);
  add(shell, iron, TK(-5.15, 1.08, 3.45, 0.4));
  for (let i = 0; i < 4; i++) add(box(0.28 + rng() * 0.1, 0.012, 0.18 + rng() * 0.08), i % 2 ? iron : rust, TK(-5.0 + rng() * 0.4, 0.975 + i * 0.012, 3.85 + rng() * 0.15, rng()), { cast: false });
  for (let i = 0; i < 14; i++) add(cyl(0.008, 0.02, 5), steel, TK(-4.8 + rng() * 0.5, 0.97, 3.2 + rng() * 0.25), { cast: false });
  for (let i = 0; i < 4; i++) add(box(1.1, 0.02, 0.85), i % 2 ? rust : iron, TK(-2.6 + i * 0.14, 0.5, 6.55, 0, -0.22 - i * 0.03, 0.05));
  // caged work lamp over the bench (fixture for the existing work light)
  const lp = new THREE.Vector3(-3.4, 2.45, 3.2);
  add(lathe([[0, 0.12], [0.1, 0.1], [0.16, -0.02], [0.17, -0.04]], 12), dark, TK(lp.x, lp.y, lp.z), { cast: false });
  for (let i = 0; i < 6; i++) add(box(0.008, 0.16, 0.008), iron, TK(lp.x + Math.cos(i) * 0.12, lp.y - 0.1, lp.z + Math.sin(i) * 0.12), { cast: false });
  add(new THREE.SphereGeometry(0.06, 8, 6), mats.bulb(), TK(lp.x, lp.y - 0.06, lp.z), { cast: false });
  cable(B, dark, new THREE.Vector3(lp.x, lp.y + 0.12, lp.z), new THREE.Vector3(lp.x, ceil(lp.x, lp.z), lp.z), { sag: 0.01, r: 0.008, seg: 2 });

  // ---- storage: shelving + boxes + sacks against the south wall ----
  const sh = new THREE.Vector3(-4.6, 0, -5.55);
  for (const dx of [-0.95, 0.95]) for (const dz of [-0.22, 0.22]) add(box(0.04, 2.0, 0.04), iron, TK(sh.x + dx, 1.0, sh.z + dz));
  for (let k = 0; k < 4; k++) {
    const y = 0.15 + k * 0.6;
    add(box(1.95, 0.03, 0.5), iron, TK(sh.x, y, sh.z), { cast: true });
    for (let i = 0; i < 4; i++) {
      if (rng() < 0.25) continue;
      const kind = rng();
      if (kind < 0.4) add(box(0.32, 0.22, 0.3), i % 2 ? mats.crateGreen() : wood, TK(sh.x - 0.7 + i * 0.45, y + 0.13, sh.z, (rng() - 0.5) * 0.2));
      else if (kind < 0.7) for (let c = 0; c < 3; c++) add(cyl(0.05, 0.12, 8), c % 2 ? steel : rust, TK(sh.x - 0.8 + i * 0.45 + c * 0.11, y + 0.075, sh.z + (rng() - 0.5) * 0.2), { cast: false });
      else add(superEllipsoid(0.15, 0.08, 0.12, 0.6, 0.6, 8, 6), canvasM, TK(sh.x - 0.7 + i * 0.45, y + 0.09, sh.z));
    }
  }
  W.addBox(sh.x, 0, sh.z, 2.0, 2.0, 0.55, 'prop');
  // ammo boxes beside the Stark crates + sacks
  for (let i = 0; i < 5; i++) add(box(0.45, 0.22, 0.2), mats.crateGreen(), TK(3.7 + (i % 2) * 0.5, 0.11 + Math.floor(i / 2) * 0.22, -5.4, (rng() - 0.5) * 0.15));
  for (let i = 0; i < 4; i++) add(superEllipsoid(0.3, 0.18, 0.22, 0.7, 0.6, 10, 8), canvasM, TK(-2.6 + i * 0.25, 0.17 + (i === 3 ? 0.3 : 0), -5.45 + (i % 2) * 0.1, rng()));

  // ---- power: fuel drums, junction box, floor cable runs ----
  for (const [x, z] of [[4.3, 6.55], [4.95, 6.6]]) { add(lathe([[0, 0], [0.29, 0], [0.3, 0.05], [0.3, 0.86], [0.29, 0.9], [0, 0.9]], 16), barrelMat(0x6a2a1a), TK(x, 0, z)); }
  W.addBox(4.6, 0, 6.6, 1.3, 0.9, 0.65, 'prop');
  const jb = new THREE.Vector3(7.7, 1.35, 3.6);
  add(box(0.12, 0.45, 0.35), dark, TK(jb.x, jb.y, jb.z));
  add(box(0.02, 0.06, 0.06), mats.red(), TK(jb.x - 0.07, jb.y + 0.1, jb.z));
  const floorRun = (pts, r = 0.016) => add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z))), pts.length * 8, r, 4, false), dark, new THREE.Matrix4(), { cast: false });
  floorRun([[7.0, 0.7, 5.3], [7.4, 0.03, 5.0], [7.6, 0.6, 4.2], [7.65, 1.2, 3.7]]);
  floorRun([[6.9, 0.03, 5.6], [5.0, 0.02, 7.0], [2.0, 0.02, 6.9], [-0.6, 0.02, 6.4], [-1.4, 0.02, 5.0], [-1.6, 0.1, 4.5]]);
  floorRun([[-0.6, 0.02, 6.4], [-2.8, 0.02, 5.2], [-4.4, 0.02, 4.4], [-4.4, 0.5, 4.05], [-4.3, 0.95, 4.0]]);
  floorRun([[7.6, 1.0, 3.5], [7.7, 0.02, 2.6], [5.8, 0.02, 3.9], [5.6, 0.2, 4.0]], 0.01);

  // ---- living corner: rug, tin plates and cups, backgammon board ----
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 1 }));
  rug.position.set(5.1, 0.012, 4.9); rug.rotation.y = 0.08; rug.receiveShadow = true;
  S.add(rug);
  const crateTop = new THREE.Vector3(4.6, 0, 3.4);
  add(box(0.6, 0.45, 0.45), wood, TK(crateTop.x, 0.225, crateTop.z, 0.3));
  add(box(0.42, 0.02, 0.3), wood, TK(crateTop.x, 0.46, crateTop.z, 0.3));
  add(lathe([[0, 0], [0.07, 0], [0.08, 0.015]], 12), steel, TK(crateTop.x + 0.18, 0.455, crateTop.z - 0.12), { cast: false });
  add(lathe([[0, 0], [0.035, 0], [0.035, 0.08], [0.032, 0.08]], 10), steel, TK(crateTop.x - 0.2, 0.45, crateTop.z + 0.1), { cast: false });
  const board = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.28).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: boardTexture(), roughness: 0.7 }));
  board.position.set(crateTop.x, 0.472, crateTop.z); board.rotation.y = 0.3;
  S.add(board);

  // ---- grime: oil stains and soot on the floor ----
  const stain = new THREE.MeshBasicMaterial({ map: stainTexture(), transparent: true, opacity: 0.75, depthWrite: false, color: 0x000000 });
  for (const [x, z, s] of [[7.0, 4.9, 1.6], [-4.6, 0.4, 2.4], [-6.6, -1.0, 1.3], [6.0, -3.8, 1.2], [-1.2, 1.4, 1.0], [0.8, 5.5, 1.1]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2), stain);
    m.position.set(x, 0.015, z); m.rotation.y = x * 3; m.renderOrder = 1;
    S.add(m);
  }
  // fist-sized rocks and scrap offcuts scattered underfoot
  const pebble = rockGeometry(1, { seed: 5, detail: 0, squash: 0.6 });
  const rockM = pbr('cave', { scale: 1.5, color: 0xa89070 });
  for (let i = 0; i < 40; i++) {
    const x = -7.5 + rng() * 15, z = -5.5 + rng() * 12;
    if (Math.abs(x) < 2 && z < -3) continue;
    if (rng() < 0.6) add(pebble, rockM, TK(x, 0, z, rng() * 6, 0, 0, 0.04 + rng() * 0.06), { cast: false });
    else add(box(0.08 + rng() * 0.12, 0.006, 0.05 + rng() * 0.08), rng() < 0.5 ? rust : iron, TK(x, 0.004, z, rng() * 6), { cast: false });
  }
  B.build(S, { name: 'workshopZones' });
  // glow on the forge hood interior (cheap)
  const g = glowSprite(0xff6a20, 1.6, 0.35);
  g.position.set(F.x, 1.2, F.z);
  S.add(g);
}
const _mc = {};
function gasMat(col) { return (_mc['g' + col] ||= new THREE.MeshStandardMaterial({ color: col, roughness: 0.45, metalness: 0.5 })); }
function barrelMat(col) { return (_mc['b' + col] ||= pbr('rust', { color: col, scale: 1 })); }
function waterMat() { return (_mc.w ||= new THREE.MeshStandardMaterial({ color: 0x14120e, roughness: 0.05, metalness: 0.4 })); }
function rugTexture() {
  const [c, g] = canvas2d(256, 384);
  g.fillStyle = '#6a1a14'; g.fillRect(0, 0, 256, 384);
  g.strokeStyle = '#c8a060'; g.lineWidth = 10; g.strokeRect(14, 14, 228, 356);
  g.strokeStyle = '#1a2a4a'; g.lineWidth = 6; g.strokeRect(32, 32, 192, 320);
  for (let y = 70; y < 330; y += 52) for (let x = 64; x < 210; x += 64) {
    g.fillStyle = (x + y) % 3 ? '#c8a060' : '#1a2a4a';
    g.beginPath(); g.moveTo(x, y - 20); g.lineTo(x + 18, y); g.lineTo(x, y + 20); g.lineTo(x - 18, y); g.fill();
  }
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; g.fillRect(Math.random() * 256, Math.random() * 384, 2, 2); }
  return tex(c, { repeat: false });
}
function boardTexture() {
  const [c, g] = canvas2d(256, 180);
  g.fillStyle = '#6a4424'; g.fillRect(0, 0, 256, 180);
  g.fillStyle = '#d8c090'; g.fillRect(10, 10, 112, 160); g.fillRect(134, 10, 112, 160);
  for (let i = 0; i < 12; i++) {
    const x = (i < 6 ? 10 : 134) + (i % 6) * 18.6;
    g.fillStyle = i % 2 ? '#8a2a1a' : '#2a2a2a';
    g.beginPath(); g.moveTo(x, 10); g.lineTo(x + 18.6, 10); g.lineTo(x + 9.3, 80); g.fill();
    g.beginPath(); g.moveTo(x, 170); g.lineTo(x + 18.6, 170); g.lineTo(x + 9.3, 100); g.fill();
  }
  for (let i = 0; i < 10; i++) { g.fillStyle = i % 2 ? '#f0f0f0' : '#1a1a1a'; g.beginPath(); g.arc(20 + i * 22, 20 + (i % 3) * 14, 7, 0, 7); g.fill(); }
  return tex(c, { repeat: false });
}
function stainTexture() {
  const [c, g] = canvas2d(128, 128);
  for (let i = 0; i < 6; i++) {
    const x = 40 + Math.random() * 48, y = 40 + Math.random() * 48, r = 14 + Math.random() * 30;
    const gg = g.createRadialGradient(x, y, 0, x, y, r);
    gg.addColorStop(0, 'rgba(255,255,255,0.55)'); gg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gg; g.fillRect(0, 0, 128, 128);
  }
  const t = tex(c, { repeat: false });
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

// pencil-on-paper schematic of the armor, drawn procedurally
export function blueprintSheet() {
  const [c, g] = canvas2d(1024, 768);
  g.fillStyle = '#d8ccb0'; g.fillRect(0, 0, 1024, 768);
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(90,70,40,${Math.random() * 0.05})`; g.fillRect(Math.random() * 1024, Math.random() * 768, 2, 2); }
  g.strokeStyle = 'rgba(30,30,40,0.85)'; g.lineWidth = 3; g.lineJoin = 'round';
  // front elevation
  const fig = (ox, s) => {
    g.save(); g.translate(ox, 80); g.scale(s, s);
    g.beginPath(); g.ellipse(0, 40, 46, 52, 0, 0, Math.PI * 2); g.stroke();                       // helmet
    g.strokeRect(-30, 30, 60, 8);                                                               // eye slit
    for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(i * 9, 62); g.lineTo(i * 9, 80); g.stroke(); }
    g.beginPath(); g.moveTo(-110, 110); g.quadraticCurveTo(0, 90, 110, 110); g.lineTo(95, 300); g.quadraticCurveTo(0, 330, -95, 300); g.closePath(); g.stroke(); // chest
    g.beginPath(); g.arc(0, 190, 26, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(0, 190, 12, 0, Math.PI * 2); g.stroke();
    for (const sx of [-1, 1]) {
      g.beginPath(); g.ellipse(sx * 135, 130, 40, 34, 0, 0, Math.PI * 2); g.stroke();               // pauldrons
      g.strokeRect(sx * 135 - 26, 160, 52, 120); g.strokeRect(sx * 140 - 28, 290, 56, 120);        // arms
      g.strokeRect(sx * 50 - 34, 340, 68, 150); g.strokeRect(sx * 50 - 30, 500, 60, 140);          // legs
      g.beginPath(); g.ellipse(sx * 50, 655, 40, 18, 0, 0, Math.PI * 2); g.stroke();
    }
    for (let i = 0; i < 3; i++) { g.beginPath(); g.moveTo(-80, 240 + i * 20); g.lineTo(80, 240 + i * 20); g.stroke(); }
    g.restore();
  };
  fig(300, 1.0);
  // annotations
  g.font = '22px "Courier New", monospace'; g.fillStyle = 'rgba(30,30,40,0.85)';
  const notes = [['ARC REACTOR · PALLADIUM CORE', 500, 260], ['3 GJ/s?', 520, 290], ['FLAME UNITS (FUEL: DIESEL+NAPALM)', 500, 380], ['STEEL 6mm — RIVETED', 500, 160], ['JETS: 2× BOOT, ROCKET TUBE L.', 500, 560], ['MK I', 820, 80]];
  for (const [t, x, y] of notes) g.fillText(t, x, y);
  g.beginPath(); g.moveTo(330, 270); g.lineTo(495, 255); g.moveTo(450, 380); g.lineTo(495, 375); g.stroke();
  const t = tex(c, { repeat: false });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.675), new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }));
  m.receiveShadow = true;
  return m;
}

import * as THREE from 'three';
import { StoryWorld, pbr, makeSky, bakeEnv, sunLight, setFog, practical } from '../../stage.js';
import { Batch, T, panelSet, kitMat, lightShaft } from '../../env/kit.js';
import { superEllipsoid, lathe } from '../../../armor/geom.js';
import { Crowd, rng, signTexture, flat, glowMat, SPONSORS } from '../kit.js';

// ---------------------------------------------------------------------------
// STARK EXPO — a world's-fair park at night, built for the Expo missions.
//
//   promenade     the long axis (z -150..170), 32 m wide, lit paving
//   orrery        centre (0,0): reflecting pool + a giant sculpture of nested
//                 rotating rings (perches / cover in the air)
//   pavilions     10 company pavilions on both sides (domes, fins, cantilever
//                 roofs, LED bands) with fictional exhibitors
//   arena         north end (z ≈ -200): the presentation bowl with tiered
//                 seats, a stage, two giant screens, a lighting truss
//   garden        south end (z ≈ 210): the Garden of Lights — lantern paths,
//                 a pond with bridges, pavilion-roof shelters (boss arena)
//   light towers  8 lattice towers along the promenade (breakable)
//
// Everything static is batched (one draw per material per 120 m cell).
// Emissive LED bands + bloom do the night lighting; real lights are few:
// moonlight (shadows) + a hemisphere + 4 practical spots near the action.
// ---------------------------------------------------------------------------
export const ARENA_C = new THREE.Vector3(0, 0, -215);
export const GARDEN_C = new THREE.Vector3(0, 0, 215);
export const ORRERY = new THREE.Vector3(0, 0, 0);
export const groundExpo = () => 0;

export function buildExpo(mission, { crowdCap = 900, arenaCrowd = true, night = true } = {}) {
  const S = mission.scene;
  const q = mission.story.quality.p;
  const world = new StoryWorld({ height: groundExpo });
  mission.world = world;
  const B = new Batch({ cell: 120 });
  const R = rng(91);
  const H = { cover: [], perches: [], pavilions: [], towers: [], screens: [], ledMats: [], exits: [], kiosks: [] };

  // ---------------- sky / light ----------------
  const moonDir = new THREE.Vector3(-0.35, 0.6, 0.45).normalize();
  const sky = makeSky({ zenith: 0x050a1c, horizon: 0x24304a, ground: 0x0a0c12, sunDir: moonDir, sunColor: 0x8090b0, haze: 0.6 });
  S.add(sky);
  S.environment = bakeEnv(mission.renderer, { sky });
  S.environmentIntensity = 1.1;
  const moon = sunLight(S, { dir: moonDir, color: 0x9ab0e0, intensity: 2.2, range: 90, size: q.shadowSize });
  S.add(new THREE.HemisphereLight(0x7a8ab8, 0x3a3630, 1.9));
  S.fog = new THREE.FogExp2(0x0e1424, 0.0022);
  setFog({ heightK: 0.01, sunDir: moonDir, sunColor: new THREE.Color(0x404a66) });
  const _f = new THREE.Vector3();
  mission.onUpdate(() => { const c = mission.camera.position; moon.follow(_f.set(c.x, 0, c.z)); });
  H.moon = moon;

  // ---------------- ground ----------------
  const pave = pbr('concrete', { scale: 3, color: 0xc8c4bc, roughness: 0.55 });
  const lawn = new THREE.MeshStandardMaterial({ color: 0x2c4226, roughness: 0.95 });
  const g = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600).rotateX(-Math.PI / 2), lawn);
  g.position.y = -0.03; g.receiveShadow = true; S.add(g);
  const prom = new THREE.Mesh(new THREE.PlaneGeometry(200, 520).rotateX(-Math.PI / 2), pave);
  prom.position.set(0, 0, 0); prom.receiveShadow = true; S.add(prom);
  // paving inlays: glowing lines down the promenade
  const lineMat = glowMat(0x4ad0ff, 1.0); H.ledMats.push(lineMat);
  for (const x of [-16, 16]) B.add(new THREE.BoxGeometry(0.25, 0.02, 480), lineMat, T(x, 0.02, -10), { cast: false });
  for (let z = -230; z < 250; z += 20) B.add(new THREE.BoxGeometry(32, 0.02, 0.18), flat(0x6a6a70), T(0, 0.015, z), { cast: false });

  // ---------------- materials ----------------
  const white = kitMat(panelSet('white'), { scale: 4 });
  const darkP = kitMat(panelSet('dark'), { scale: 4 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x1a2a3a, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.55, envMapIntensity: 1.5 });
  const steel = flat(0x8a9098, { metal: 0.85, rough: 0.35 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd8dce0, metalness: 1, roughness: 0.12 });
  const ledCols = [0xff3a6a, 0x3ad0ff, 0xffb030, 0x7aff8a, 0xb06aff, 0xffffff];
  const leds = ledCols.map((c) => { const m = glowMat(c, 1.3); H.ledMats.push(m); return m; });
  // thin glowing frame around a w×d rectangle (LED edge band)
  const frame = (cx, y, cz, w, d, mat, t = 0.22, ry = 0) => {
    const c = Math.cos(ry), s = Math.sin(ry);
    for (const [ox, oz, bw, bd] of [[0, d / 2, w, t], [0, -d / 2, w, t], [w / 2, 0, t, d], [-w / 2, 0, t, d]]) B.add(new THREE.BoxGeometry(bw, t, bd), mat, T(cx + ox * c + oz * s, y, cz - ox * s + oz * c, ry), { cast: false });
  };

  // ---------------- the orrery (centre) ----------------
  const pool = new THREE.Mesh(new THREE.CircleGeometry(30, 64).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0x0a1420, roughness: 0.04, metalness: 0.2, clearcoat: 1 }));
  pool.position.set(0, 0.06, 0); S.add(pool);
  B.add(new THREE.TorusGeometry(30.4, 0.6, 8, 64).rotateX(Math.PI / 2), white, T(0, 0.3, 0));
  B.add(lathe([[3.4, 0], [2.6, 3], [1.4, 8], [1.0, 14]], 24), chrome, T(0, 0, 0));
  world.addBox(0, 0, 0, 5, 14, 5, 'building');
  const orr = new THREE.Group(); orr.position.set(0, 18, 0); S.add(orr);
  H.rings = [];
  [[22, 0.7, 0.3], [17, 0.6, -0.5], [12, 0.5, 0.8]].forEach(([r, t, tilt], i) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, t, 10, 96), chrome);
    const band = new THREE.Mesh(new THREE.TorusGeometry(r, t * 0.3, 6, 96), leds[i % 3]);
    band.position.z = t * 0.9;
    const pivot = new THREE.Group(); pivot.rotation.set(tilt, i * 0.7, 0);
    ring.add(band); pivot.add(ring); orr.add(pivot);
    ring.castShadow = true;
    H.rings.push({ pivot, ring, r, speed: [0.12, -0.18, 0.26][i] });
  });
  const core = new THREE.Mesh(new THREE.SphereGeometry(4.2, 32, 20), new THREE.MeshPhysicalMaterial({ color: 0x0a1a2a, emissive: 0x2a8aff, emissiveIntensity: 1.4, roughness: 0.15, metalness: 0.6, clearcoat: 1 }));
  orr.add(core); H.orreryCore = core;
  mission.onUpdate((dt) => { for (const r of H.rings) r.ring.rotation.y += r.speed * dt; core.rotation.y += dt * 0.1; });
  H.orrery = orr;
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; H.perches.push(new THREE.Vector3(Math.cos(a) * 22, 18, Math.sin(a) * 22)); }

  // ---------------- pavilions ----------------
  const names = ['STARK INDUSTRIES', 'ORION SYSTEMS', 'NOVACELL ENERGY', 'HALCYON AEROSPACE', 'MARENNE BIOTECH', 'AXION COMMUNICATIONS', 'KESTREL MOTORS', 'SOLACE ROBOTICS', 'VELTRA MATERIALS', 'TERRAN AGRITECH'];
  const pavSpots = [];
  for (const side of [-1, 1]) for (let i = 0; i < 5; i++) pavSpots.push({ x: side * 62, z: -140 + i * 66, side });
  pavSpots.forEach((sp, k) => {
    const name = names[k];
    const kind = k % 4;
    const x = sp.x, z = sp.z, face = sp.side < 0 ? Math.PI / 2 : -Math.PI / 2;  // doors face the promenade
    const led = leds[k % leds.length];
    let hgt;
    if (kind === 0) {
      // dome on a ring wall
      B.add(new THREE.CylinderGeometry(18, 18, 6, 40, 1, true), darkP, T(x, 3, z));
      B.add(new THREE.SphereGeometry(18, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), glass, T(x, 6, z), { cast: false });
      for (let i = 0; i < 12; i++) B.add(new THREE.TorusGeometry(18, 0.12, 4, 40, Math.PI).rotateY(i / 12 * Math.PI), steel, T(x, 6, z), { cast: false });
      B.add(new THREE.TorusGeometry(18.1, 0.2, 6, 64).rotateX(Math.PI / 2), led, T(x, 6, z));
      world.addBox(x, 0, z, 30, 6, 30, 'building'); hgt = 24;
      H.perches.push(new THREE.Vector3(x, 24.2, z));
    } else if (kind === 1) {
      // stacked cantilever slabs
      for (let i = 0; i < 3; i++) {
        const w = 30 - i * 5, d = 26 - i * 3;
        B.add(new THREE.BoxGeometry(w, 4, d), i % 2 ? darkP : white, T(x + sp.side * i * 2, 2 + i * 4.4, z + (i - 1) * 3));
        frame(x + sp.side * i * 2, 4.1 + i * 4.4, z + (i - 1) * 3, w + 0.2, d + 0.2, led);
      }
      world.addBox(x, 0, z, 30, 13.2, 26, 'building'); hgt = 13.2;
      H.perches.push(new THREE.Vector3(x, 13.3, z));
    } else if (kind === 2) {
      // fins: a ring of tall blades around a glass drum
      B.add(new THREE.CylinderGeometry(11, 11, 12, 32), glass, T(x, 6, z), { cast: false });
      for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; B.add(new THREE.BoxGeometry(0.5, 18 + (i % 3) * 3, 3), white, T(x + Math.cos(a) * 13, 9, z + Math.sin(a) * 13, -a)); }
      B.add(new THREE.TorusGeometry(11.2, 0.18, 6, 48).rotateX(Math.PI / 2), led, T(x, 12.1, z));
      world.addBox(x, 0, z, 26, 12, 26, 'building'); hgt = 12;
      H.perches.push(new THREE.Vector3(x, 12.3, z));
    } else {
      // tilted box on stilts with a big screen face
      B.add(new THREE.BoxGeometry(28, 10, 20), darkP, T(x, 9, z, 0, 0, sp.side * 0.08));
      for (const dx of [-10, 10]) for (const dz of [-7, 7]) B.add(new THREE.CylinderGeometry(0.5, 0.5, 4, 10), steel, T(x + dx, 2, z + dz));
      frame(x, 4.1, z, 28.4, 20.4, led);
      world.addBox(x, 4, z, 28, 10, 20, 'building'); hgt = 14;
      H.perches.push(new THREE.Vector3(x, 14.2, z));
      H.cover.push(new THREE.Vector3(x, 0, z));
    }
    // name sign facing the promenade
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(16, 2.2), new THREE.MeshBasicMaterial({ map: signTexture(name, { w: 1024, h: 140, bg: '#0a0e14', fg: '#' + new THREE.Color(ledCols[k % ledCols.length]).getHexString() }), toneMapped: false }));
    sign.position.set(x - sp.side * 16, kind === 3 ? 15.5 : 8, z); sign.rotation.y = face; S.add(sign);
    H.pavilions.push({ name, pos: new THREE.Vector3(x, 0, z), door: new THREE.Vector3(x - sp.side * 17, 0, z), side: sp.side, height: hgt, kind });
    H.cover.push(new THREE.Vector3(x - sp.side * 17, 0, z - 8), new THREE.Vector3(x - sp.side * 17, 0, z + 8));
  });

  // ---------------- arena (north) ----------------
  const A = ARENA_C;
  // tiered bowl (3/4 ring of seat tiers facing the stage at the north)
  const tiers = 9;
  // stepped bowl: one lathe profile (riser + tread per tier), seen from inside
  const prof = [new THREE.Vector2(24, 0)];
  for (let i = 0; i < tiers; i++) { const y = 0.8 + i * 0.85; prof.push(new THREE.Vector2(24 + i * 2.2, y), new THREE.Vector2(26.2 + i * 2.2, y)); }
  prof.push(new THREE.Vector2(46, 0.8 + (tiers - 1) * 0.85));
  const bowlMat = white.clone(); bowlMat.side = THREE.DoubleSide;
  B.add(new THREE.LatheGeometry(prof, 48, Math.PI * 0.25, Math.PI * 1.5).rotateY(Math.PI), bowlMat, T(A.x, 0, A.z + 6));
  B.add(new THREE.CylinderGeometry(46, 46, 14, 64, 1, true, Math.PI * 0.25, Math.PI * 1.5).rotateY(Math.PI), white, T(A.x, 7, A.z + 6));
  B.add(new THREE.TorusGeometry(46, 0.3, 6, 64, Math.PI * 1.5).rotateX(Math.PI / 2).rotateY(Math.PI * 0.75), leds[1], T(A.x, 14, A.z + 6));
  // seat-tier collision ring approximated by boxes (left/right/back arcs)
  for (let i = 0; i < 16; i++) {
    const a = Math.PI * 0.25 + Math.PI + i / 16 * Math.PI * 1.5;
    const cx = A.x + Math.sin(a) * 36, cz = A.z + 6 + Math.cos(a) * 36;
    world.addBox(cx, 0, cz, 9, 4 + (i % 2), 9, 'building');
  }
  // stage
  H.stage = A.clone().add(new THREE.Vector3(0, 1.6, -18));
  B.add(new THREE.BoxGeometry(34, 1.6, 14), darkP, T(H.stage.x, 0.8, H.stage.z));
  frame(H.stage.x, 1.55, H.stage.z, 34.2, 14.2, leds[1], 0.14);
  world.addBox(H.stage.x, 0, H.stage.z, 34, 1.6, 14, 'deck');
  // back wall + screens
  B.add(new THREE.BoxGeometry(44, 16, 1), darkP, T(A.x, 8, A.z - 26));
  world.addBox(A.x, 0, A.z - 26, 44, 16, 1.5, 'building');
  const scrTex = signTexture('HAMMER DYNAMICS', { w: 1024, h: 512, bg: '#101826', fg: '#e8e0c8', sub: 'THE FUTURE OF DEFENCE' });
  for (const sx of [-12, 12]) {
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(18, 10), new THREE.MeshBasicMaterial({ map: scrTex, toneMapped: false, color: 0xbfbfbf }));
    scr.position.set(A.x + sx, 9, A.z - 25.4); S.add(scr); H.screens.push(scr);
  }
  // lighting truss
  B.add(new THREE.BoxGeometry(40, 0.8, 0.8), steel, T(A.x, 17, A.z - 14));
  for (const sx of [-20, 20]) B.add(new THREE.BoxGeometry(0.8, 17, 0.8), steel, T(A.x + sx, 8.5, A.z - 14));
  H.arenaEntrance = A.clone().add(new THREE.Vector3(0, 0, 42));
  H.exits.push(new THREE.Vector3(0, 0, -150), new THREE.Vector3(-60, 0, -200), new THREE.Vector3(60, 0, -200));
  H.cover.push(A.clone().add(new THREE.Vector3(-14, 0, -8)), A.clone().add(new THREE.Vector3(14, 0, -8)), A.clone().add(new THREE.Vector3(0, 0, 10)));
  H.stageLights = [practical(S, H.stage.clone().add(new THREE.Vector3(0, 12, 10)), { color: 0xe8f0ff, intensity: 90, distance: 45, decay: 1.2 }), practical(S, A.clone().add(new THREE.Vector3(0, 14, 20)), { color: 0xffd8b0, intensity: 50, distance: 50, decay: 1.2 })];
  // stage beams (fake volumetric)
  for (const sx of [-14, -5, 5, 14]) S.add(lightShaft({ top: new THREE.Vector3(A.x + sx, 16.6, A.z - 14), bottom: new THREE.Vector3(A.x + sx * 0.4, 1.6, A.z - 18), r0: 0.3, r1: 2.6, color: 0xbfd8ff, opacity: 0.07 }));

  // ---------------- garden of lights (south) ----------------
  const G = GARDEN_C;
  const pond = new THREE.Mesh(new THREE.CircleGeometry(26, 48).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0x061018, roughness: 0.05, clearcoat: 1 }));
  pond.position.set(G.x + 10, 0.05, G.z + 10); S.add(pond);
  H.pond = { c: new THREE.Vector3(G.x + 10, 0, G.z + 10), r: 26 };
  const lanternG = superEllipsoid(0.35, 0.5, 0.35, 0.5, 0.5, 10, 8);
  const lanternM = glowMat(0xffb060, 1.6); H.ledMats.push(lanternM);
  H.lanterns = [];
  for (let i = 0; i < 46; i++) {
    const a = i / 46 * Math.PI * 2, r = 30 + (i % 3) * 7;
    const p = new THREE.Vector3(G.x + Math.cos(a) * r, 0, G.z + Math.sin(a) * r * 0.9);
    B.add(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6), steel, T(p.x, 1.1, p.z), { cast: false });
    B.add(lanternG, lanternM, T(p.x, 2.4, p.z), { cast: false });
    H.lanterns.push(p);
  }
  // shelters (pagoda-like original roofs: stacked shallow pyramids) — boss cover
  H.shelters = [];
  for (const [dx, dz] of [[-28, -14], [26, -22], [-22, 26], [30, 28]]) {
    const p = new THREE.Vector3(G.x + dx, 0, G.z + dz);
    for (let i = 0; i < 3; i++) B.add(new THREE.ConeGeometry(7 - i * 1.6, 1.6, 4).rotateY(Math.PI / 4), darkP, T(p.x, 4.6 + i * 1.5, p.z));
    for (const [sx, sz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) { B.add(new THREE.CylinderGeometry(0.25, 0.25, 4.4, 8), white, T(p.x + sx, 2.2, p.z + sz)); world.addBox(p.x + sx, 0, p.z + sz, 0.6, 4.4, 0.6, 'prop'); }
    frame(p.x, 4.25, p.z, 9.6, 9.6, leds[2], 0.14);
    world.addBox(p.x, 4.3, p.z, 10, 1.2, 10, 'deck');
    H.shelters.push(p);
    H.cover.push(p.clone());
  }
  // bridges over the pond
  for (const a of [0.4, 2.2, 4.1]) {
    const c = H.pond.c.clone().add(new THREE.Vector3(Math.cos(a) * 14, 0, Math.sin(a) * 14));
    B.add(new THREE.BoxGeometry(3, 0.4, 16), white, T(c.x, 0.7, c.z, a + Math.PI / 2, 0.0));
  }
  // garden hedges + trees (instanced via batch)
  const treeT = new THREE.ConeGeometry(2.2, 7, 7), trunk = new THREE.CylinderGeometry(0.25, 0.3, 2, 6);
  const leaf = flat(0x1c3020, { rough: 0.9 }), bark = flat(0x2a2018);
  for (let i = 0; i < 60; i++) {
    const a = R() * Math.PI * 2, r = 48 + R() * 30;
    const x = G.x + Math.cos(a) * r, z = G.z + Math.sin(a) * r;
    B.add(trunk, bark, T(x, 1, z)); B.add(treeT, leaf, T(x, 5, z, R() * 3, 0, 0, 1, 0.8 + R() * 0.4, 1));
  }
  // promenade trees in planters
  for (let z = -120; z <= 140; z += 26) for (const x of [-24, 24]) {
    if (Math.abs(z) < 34) continue;
    B.add(new THREE.CylinderGeometry(2.2, 2.4, 0.9, 16), white, T(x, 0.45, z));
    B.add(trunk, bark, T(x, 1.8, z)); B.add(new THREE.SphereGeometry(2.6, 10, 8), leaf, T(x, 4.8, z));
    world.addBox(x, 0, z, 4.4, 0.9, 4.4, 'prop');
    H.cover.push(new THREE.Vector3(x + (x < 0 ? 3 : -3), 0, z));
  }

  // ---------------- light towers (breakable by the mission) ----------------
  for (let i = 0; i < 8; i++) {
    const z = -150 + i * 44, x = (i % 2 ? 1 : -1) * 34;
    H.towers.push({ pos: new THREE.Vector3(x, 0, z), h: 26 });
  }

  // ---------------- kiosks / flags / banners ----------------
  for (let i = 0; i < 12; i++) {
    const z = -130 + i * 23, x = (i % 2 ? 1 : -1) * 10;
    if (Math.abs(z) < 34) continue;
    const kmat = leds[i % leds.length];
    const kz = z;
    H.kiosks.push(new THREE.Vector3(x, 0, kz));
    H.cover.push(new THREE.Vector3(x + (x < 0 ? 2.4 : -2.4), 0, kz));
  }
  for (let i = 0; i < 24; i++) {
    const z = -150 + i * 14, x = (i % 2 ? 1 : -1) * 18;
    B.add(new THREE.CylinderGeometry(0.08, 0.1, 9, 6), steel, T(x, 4.5, z), { cast: false });
    B.add(new THREE.PlaneGeometry(1.4, 4), flat([0xb02040, 0x2080c0, 0xd09020, 0x40a050][i % 4], { rough: 0.8, side: THREE.DoubleSide, emissive: [0xb02040, 0x2080c0, 0xd09020, 0x40a050][i % 4], ei: 0.25 }), T(x + 0.75 * (x < 0 ? 1 : -1), 6.4, z, Math.PI / 2), { cast: false });
  }
  // entrance arch (south of the promenade, before the garden)
  B.add(new THREE.TorusGeometry(16, 1.0, 10, 48, Math.PI), white, T(0, 0, 175));
  B.add(new THREE.TorusGeometry(16.4, 0.25, 6, 48, Math.PI), leds[1], T(0, 0, 175.9));
  const arch = new THREE.Mesh(new THREE.PlaneGeometry(26, 3), new THREE.MeshBasicMaterial({ map: signTexture('STARK EXPO', { w: 1024, h: 120, bg: '#000000', fg: '#e8f4ff' }), toneMapped: false, transparent: true, blending: THREE.AdditiveBlending }));
  arch.position.set(0, 12.5, 175.6); S.add(arch);
  H.exits.push(new THREE.Vector3(0, 0, 180), new THREE.Vector3(-120, 0, 40), new THREE.Vector3(120, 0, -40));

  // distant skyline (silhouettes with lit windows)
  const winTex = windowTexture();
  const city = new THREE.MeshStandardMaterial({ color: 0x101420, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.6, roughness: 0.8 });
  for (let i = 0; i < 40; i++) {
    const a = -Math.PI * 0.2 + R() * Math.PI * 1.4, r = 520 + R() * 260;
    const w = 20 + R() * 40, h = 40 + R() * 160;
    B.add(new THREE.BoxGeometry(w, h, w), city, T(Math.cos(a) * r, h / 2, -Math.sin(a) * r - 100), { cast: false, receive: false });
  }

  B.build(S, { name: 'expo' });

  // towers + kiosks as separate merged meshes (breakable)
  const towerGeo = towerGeometry(26);
  const towerMat = steel;
  const lampMat = glowMat(0xfff4e0, 2.2); H.ledMats.push(lampMat);
  const lampGeo = new THREE.BoxGeometry(4.4, 1.2, 1.2);
  H.towers.forEach((t) => {
    const grp = new THREE.Group();
    const m = new THREE.Mesh(towerGeo, towerMat); m.castShadow = true; grp.add(m);
    const l = new THREE.Mesh(lampGeo, lampMat); l.position.y = 26; grp.add(l);
    grp.position.copy(t.pos); S.add(grp);
    t.obj = grp; t.box = world.addBox(t.pos.x, 0, t.pos.z, 2, 27, 2, 'prop');
    H.perches.push(t.pos.clone().setY(27));
  });
  const kioskGeo = superEllipsoid(2.2, 1.5, 1.6, 0.4, 0.5, 14, 10);
  const kioskMat = flat(0xe8e8ec, { rough: 0.4, metal: 0.2 });
  H.kioskObjs = H.kiosks.map((p, i) => {
    const grp = new THREE.Group();
    const body = new THREE.Mesh(kioskGeo, kioskMat); body.position.y = 1.5; body.castShadow = true; grp.add(body);
    const band = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.08, 4, 32).rotateX(Math.PI / 2), leds[i % leds.length]); band.position.y = 1.7; grp.add(band);
    grp.position.copy(p); S.add(grp);
    const box = world.addBox(p.x, 0, p.z, 4.2, 3, 3.2, 'prop');
    return { grp, box, pos: p };
  });

  // ---------------- crowd ----------------
  const crowd = new Crowd(S, crowdCap, { shadow: false });
  mission.crowd = crowd;
  H.crowd = crowd;
  // promenade wanderers
  const walkers = Math.floor(crowdCap * (arenaCrowd ? 0.45 : 0.8));
  const wander = (a) => { a.goal = new THREE.Vector3((R() - 0.5) * 28, 0, -140 + R() * 300); a.speed = 1.1 + R() * 0.5; crowd.set(a, 2); };
  for (let i = 0; i < walkers; i++) {
    const p = new THREE.Vector3((R() - 0.5) * 28, 0, -140 + R() * 300);
    if (p.length() < 34) p.z += 70;
    const idle = R() < 0.35;
    const a = crowd.add(p, R() * 6.28, idle ? 0 : 2);
    if (!a) break;
    a.onArrive = (ag) => { if (mission.expoPanic) { crowd.set(ag, 0); return; } if (R() < 0.3) { crowd.set(ag, R() < 0.3 ? 1 : 0); mission.sched.wait(3 + R() * 6).then(() => { if (!mission.expoPanic && ag.alive) wander(ag); }).catch(() => {}); } else wander(ag); };
    if (!idle) wander(a);
  }
  // pavilion door clusters
  for (const pv of H.pavilions) for (let i = 0; i < 6; i++) {
    const p = pv.door.clone().add(new THREE.Vector3((R() - 0.5) * 6, 0, (R() - 0.5) * 10));
    crowd.add(p, pv.side < 0 ? -Math.PI / 2 : Math.PI / 2, R() < 0.2 ? 1 : 0);
  }
  // arena audience (seated, facing the stage)
  H.audience = [];
  if (arenaCrowd) {
    for (let i = 0; i < tiers && crowd.agents.length < crowdCap; i++) {
      const r = 25 + i * 2.2, y = 0.8 + i * 0.85;
      const n = Math.floor(r * 1.5 * Math.PI / 0.9);
      for (let k = 0; k < n; k++) {
        if (R() < 0.18) continue;
        const a = Math.PI * 0.25 + Math.PI + k / n * Math.PI * 1.5;
        const p = new THREE.Vector3(A.x + Math.sin(a) * r, y, A.z + 6 + Math.cos(a) * r);
        const yaw = Math.atan2(-(H.stage.x - p.x), -(H.stage.z - p.z));
        const ag = crowd.add(p, yaw, 4);
        if (!ag) break;
        H.audience.push(ag);
      }
    }
  }
  mission.onUpdate((dt) => crowd.update(dt));
  return H;
}

function towerGeometry(h) {
  const parts = [];
  for (const [x, z] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) parts.push(new THREE.CylinderGeometry(0.1, 0.14, h, 5).translate(x, h / 2, z));
  for (let y = 2; y < h; y += 3) for (const r of [0, Math.PI / 2]) parts.push(new THREE.BoxGeometry(1.8, 0.08, 0.08).rotateZ(0.9).rotateY(r).translate(0, y, r ? 0.8 : -0.8));
  const geos = parts.map((p) => { const q = p.index ? p.toNonIndexed() : p; q.deleteAttribute('uv'); return q; });
  const out = mergeSimple(geos);
  return out;
}
function mergeSimple(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) { pos.set(g.attributes.position.array, o); nor.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
function windowTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, 128, 256);
  for (let y = 4; y < 256; y += 8) for (let x = 4; x < 128; x += 8) if (Math.random() < 0.3) { g.fillStyle = Math.random() < 0.7 ? '#ffd8a0' : '#a0c8ff'; g.fillRect(x, y, 4, 4); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 4); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export { SPONSORS };

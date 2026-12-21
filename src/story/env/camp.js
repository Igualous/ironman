import * as THREE from 'three';
import { makeSky, sunLight, setFog, rockGeometry, fbm, ridged, pbr } from '../stage.js';
import { makeRng } from '../../gfx.js';
import { FOG } from '../../shared.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import { humvee, technical, crate, barrel, sandbags, jerrycan, generator, weaponRack, camoNet, mats } from '../actors/props.js';
import {
  Batch, T, detail, lightPool, scatter, instanceCuller, mountainRing, shrubGeometry, grassGeometry, vegetationMaterial,
  corrugatedSet, kitMat, glowSprite, cable, driftField, signTexture,
} from './kit.js';
import { desertGroundMaterial, strataRock } from './desert.js';

// ---------------------------------------------------------------------------
// Outside the cave (Mission 4, night): the mountain the caves are dug into —
// a stratified cliff face with the mouth cut through it and a massif above —
// the dune valley, three moonlit ranges, and the insurgents' camp: tents,
// containers, corrugated shacks, a comms post (mast, dish, radio shack),
// light towers on generators, watchtowers, HESCO walls, a fenced perimeter
// with its gate, vehicles, campfires, weapons and supplies everywhere.
// The gameplay core in front of the mouth (arsenal stacks, sandbags, the
// technical, the insurgents' spawn points) is left to the mission.
// Lights: towers and fires are virtual lights in the preset's light pool.
// Fog: blends from the cave's dusty air to the open night as the camera
// leaves the mouth (only while the mission has not replaced the fog).
// ---------------------------------------------------------------------------
export function buildCaveExterior(mission, { mouthZ, ext }) {
  const S = mission.scene, W = mission.world;
  const Q = detail(mission);
  const rng = makeRng(4041);
  const sm = THREE.MathUtils.smoothstep;

  // ---------------- ground ----------------
  const NX = Math.round(60 + 50 * Q.density), NZ = Math.round(90 + 80 * Q.density);
  const Wd = 1300, Z0 = mouthZ + 1, Z1 = mouthZ - 1400;
  const warp = (u) => Math.sign(u) * Math.pow(Math.abs(u), 1.7);
  const pos = [], uv = [], ao = [], idx = [];
  for (let j = 0; j <= NZ; j++) {
    const t = Math.pow(j / NZ, 1.6);
    const z = Z0 + (Z1 - Z0) * t;
    for (let i = -NX; i <= NX; i++) {
      const x = warp(i / NX) * Wd;
      const h = ext(x, z);
      pos.push(x, h, z); uv.push(x, z);
      const r = 4 + Math.abs(x) * 0.02;
      const lap = (ext(x + r, z) + ext(x - r, z) + ext(x, z + r) + ext(x, z - r)) / 4 - h;
      ao.push(THREE.MathUtils.clamp(0.85 - lap * 0.1, 0.35, 1));
    }
  }
  const RW = 2 * NX + 1;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < 2 * NX; i++) { const a = j * RW + i, b = a + RW; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aAO', new THREE.Float32BufferAttribute(ao, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  const ground = new THREE.Mesh(g, desertGroundMaterial({ color: 0xc8b494 }));
  ground.receiveShadow = true;
  ground.name = 'campGround';
  S.add(ground);

  // ---------------- the mountain: cliff face with the mouth + massif ----------------
  const faceTop = (x) => 46 + ridged(x * 0.012 + 3, 1.7, 4) * 46 + Math.abs(x) * 0.08;
  const arch = (x, y) => Math.abs(x) < 10.8 && y < (Math.abs(x) < 8 ? 8.2 - (x * x) / 64 * 0.8 : 5 + (10.8 - Math.abs(x)) * 1.1);
  const fp = [], fuv = [], fi = [];
  const FX = Q.lo ? 120 : 200, FY = Q.lo ? 40 : 64;
  for (let j = 0; j <= FY; j++) for (let i = 0; i <= FX; i++) {
    const x = -340 + (i / FX) * 680;
    const top = faceTop(x);
    const t = j / FY;
    const y = -3 + t * (top + 3);
    // ledges + gullies, leaning back as it climbs; calm around the arch
    const nearArch = sm(Math.hypot(x / 13, Math.max(0, y - 4) / 8), 0.9, 1.8);
    const band = Math.floor(y / 4.5 + fbm(x * 0.02, 3, 2) * 1.5);
    const relief = (fbm(x * 0.05, y * 0.05, 4) - 0.5) * 11 + (ridged(x * 0.025 + 5, y * 0.035, 4) - 0.5) * 9
      + (fbm(x * 0.012 + band * 7.3, band * 1.7, 2) - 0.4) * 4.5 + (fbm(x * 0.25, y * 0.25, 2) - 0.5) * 1.2;
    const dz = -(relief * nearArch) + y * 0.32 + (1 - nearArch) * 0.4;
    fp.push(x, y, mouthZ - 0.4 + dz);
    fuv.push(x, y);
  }
  const FW = FX + 1;
  for (let j = 0; j < FY; j++) for (let i = 0; i < FX; i++) {
    const a = j * FW + i, b = a + FW;
    const cx = fp[(a) * 3] * 0.5 + fp[(a + 1) * 3] * 0.5, cy = fp[a * 3 + 1] * 0.5 + fp[b * 3 + 1] * 0.5;
    if (arch(cx, cy)) continue;
    fi.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
  fg.setAttribute('uv', new THREE.Float32BufferAttribute(fuv, 2));
  fg.setIndex(fi);
  fg.computeVertexNormals();
  const cliffMat = desertGroundMaterial({ color: 0xb0a088 });
  const face = new THREE.Mesh(fg, cliffMat);
  face.receiveShadow = true; face.castShadow = false;
  face.name = 'cliffFace';
  S.add(face);
  // massif above/behind the face (covers the cave complex)
  const massH = (x, z) => {
    const back = z - mouthZ;
    const edge = faceTop(x) + 0.32 * faceTop(x);
    return Math.max(edge - 4 + back * 0.18, edge) + ridged(x * 0.006, z * 0.006 + 2, 5) * 140 * sm(back, 20, 260) + (fbm(x * 0.03, z * 0.03, 3) - 0.5) * 10;
  };
  const mp = [], muv = [], mi = [];
  const MX = Q.lo ? 70 : 110, MZ = Q.lo ? 30 : 50;
  for (let j = 0; j <= MZ; j++) for (let i = 0; i <= MX; i++) {
    const x = -340 + (i / MX) * 680, z = mouthZ + faceTop(x) * 0.32 - 1 + Math.pow(j / MZ, 1.4) * 700;
    mp.push(x, massH(x, z), z); muv.push(x, z);
  }
  const MW = MX + 1;
  for (let j = 0; j < MZ; j++) for (let i = 0; i < MX; i++) { const a = j * MW + i, b = a + MW; mi.push(a, b, a + 1, a + 1, b, b + 1); }
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', new THREE.Float32BufferAttribute(mp, 3));
  mg.setAttribute('uv', new THREE.Float32BufferAttribute(muv, 2));
  mg.setIndex(mi);
  mg.computeVertexNormals();
  const massif = new THREE.Mesh(mg, cliffMat);
  massif.name = 'massif';
  S.add(massif);
  // heavy lintel blocks and talus around the mouth
  const outcrop = pbr('rock', { scale: 6, color: 0xc0aa90, seed: 5 });
  const slab = [strataRock(21, Q.lo ? 2 : 3), strataRock(22, Q.lo ? 2 : 3)];
  const slabs = [[], []];
  for (const [x, y, z, s, ry] of [[-17, 0.5, mouthZ - 4, 6, 0.3], [18, 0.6, mouthZ - 3.5, 7, -0.4], [-38, 0.8, mouthZ - 5, 10, 0.6], [44, 1, mouthZ - 5, 11, -0.5], [-70, 1, mouthZ - 6, 14, 0.2], [80, 1, mouthZ - 6, 15, 1.1]]) {
    slabs[slabs[0].length > slabs[1].length ? 1 : 0].push(T(x, y, z, ry, 0, 0, s * 1.3, s * 0.6, s * 0.8));
  }
  // cliff-foot talus beyond the camp edges
  const rg = [0, 1, 2].map((i) => rockGeometry(1, { seed: 90 + i, detail: Q.hi ? 2 : 1, squash: 0.7, rough: 0.45 }));
  const talus = [[], [], []];
  for (let i = 0; i < 220 * Q.density + 60; i++) {
    const x = (rng() - 0.5) * 360;
    const z = mouthZ - 3 - Math.pow(rng(), 2) * 26;
    if (Math.abs(x) < 16) continue;
    const s = 0.3 + Math.pow(rng(), 2.4) * 3.5;
    talus[i % 3].push(T(x, ext(x, z) - s * 0.2, z, rng() * 6, 0, 0, s));
    if (s > 1.6) W.addBox(x, ext(x, z) - 1, z, s * 1.3, s * 0.6 + 1, s * 1.3, 'rock');
  }
  // boulders across the valley + a dune field beyond the camp
  for (let i = 0; i < 90; i++) {
    const x = (rng() - 0.5) * 260, z = mouthZ - 30 - rng() * 260;
    if (Math.abs(x) < 34 && z > mouthZ - 70) continue;
    const s = 0.5 + Math.pow(rng(), 3) * 3;
    talus[i % 3].push(T(x, ext(x, z) - s * 0.2, z, rng() * 6, 0, 0, s));
    if (s > 1.4) W.addBox(x, ext(x, z) - 1, z, s * 1.3, s * 0.6 + 1, s * 1.3, 'rock');
  }
  const rockM = pbr('rock', { scale: 3, color: 0xc8b49a });
  const culls = [];
  talus.forEach((l, i) => culls.push(...scatter(S, rg[i], rockM, l, { cell: 70, cast: Q.hi, name: 'talus' })));
  slabs.forEach((l, i) => culls.push(...scatter(S, slab[i], outcrop, l, { cell: 400, cast: Q.shadows, name: 'lintels' })));
  // scrub
  const veg = vegetationMaterial();
  const sg = [shrubGeometry(51, { size: 0.9 }), shrubGeometry(52, { size: 1.2, leafy: 0.3 })], gg = grassGeometry(53);
  const shrubs = [[], []], grass = [];
  for (let i = 0; i < 500 * Q.density; i++) {
    const x = (rng() - 0.5) * 400, z = mouthZ - 8 - rng() * 400;
    if (Math.abs(x) < 30 && z > mouthZ - 160) continue;
    if (fbm(x * 0.03, z * 0.03, 2) < 0.5) continue;
    shrubs[i % 2].push(T(x, ext(x, z) - 0.05, z, rng() * 6, 0, 0, 0.6 + rng() * 0.7));
    if (rng() < 0.7) grass.push(T(x + rng() * 2 - 1, ext(x, z) - 0.03, z + rng() * 2 - 1, rng() * 6, 0, 0, 0.8 + rng() * 0.6));
  }
  shrubs.forEach((l, i) => culls.push(...scatter(S, sg[i], veg, l, { cell: 200, maxDist: 260 * Q.dist + 60, name: 'shrubs' })));
  culls.push(...scatter(S, gg, veg, grass, { cell: 200, maxDist: 140 * Q.dist + 40, name: 'grass' }));
  instanceCuller(mission, culls);

  // ---------------- night sky, moon, ranges, fog ----------------
  const moonDir = new THREE.Vector3(-0.3, 0.55, -0.75).normalize();
  const sky = makeSky({ zenith: 0x060a16, horizon: 0x1a2030, ground: 0x0a0806, sunDir: moonDir, sunColor: 0xa0b0d0, sunSize: 0.99985, stars: 1.2, haze: 0.4 });
  S.add(sky);
  const moon = sunLight(S, { dir: moonDir, color: 0x8896c0, intensity: 0.6, range: 70, center: new THREE.Vector3(0, 0, mouthZ - 30), size: mission.story.quality.p.shadowSize });
  // cool moon fill for the camp only: fades out as the camera enters the cave
  const nightFill = new THREE.HemisphereLight(0x4a5f86, 0x6a4a2e, 0.95);
  S.add(nightFill);
  const rings = [];
  const ctr = new THREE.Vector3(0, 0, mouthZ - 250);
  for (const [r, h, k, sd] of [[1500, 380, 0.28, 1], [2200, 520, 0.45, 2], [3100, 720, 0.6, 3]]) {
    const m = mountainRing({ center: ctr, radius: r, height: h, seed: 40 + sd * 7, hazeK: k, color: 0x3a3e4c, haze: 0x161c2a, sunDir: moonDir, sunColor: 0x9aa8d0, arc: [Math.PI * 0.05, Math.PI * 0.95] });
    rings.push(m); S.add(m);
  }
  // fog: dusty cave air near the mouth, clear night outside
  const caveFog = S.fog;
  const F = new THREE.FogExp2(caveFog ? caveFog.color.clone() : new THREE.Color(0x241a12), caveFog ? caveFog.density : 0.022);
  S.fog = F;
  const cIn = F.color.clone(), cOut = new THREE.Color(0x10141e), dIn = F.density, dOut = 0.0042;
  let morning = false;
  mission.onUpdate(() => {
    const cz = mission.camera.position.z;
    if (S.fog === F) {
      const t = 1 - sm(cz, mouthZ - 14, mouthZ + 12);
      nightFill.intensity = 0.95 * t;
      F.color.copy(cIn).lerp(cOut, t);
      F.density = dIn + (dOut - dIn) * t;
      // the fog's light tint follows too (warm bulbs inside, moon outside)
      _c.setRGB(0.19, 0.14, 0.09).lerp(_c2.setRGB(0.08, 0.1, 0.15), t);
      FOG.sunColor[0] = _c.r; FOG.sunColor[1] = _c.g; FOG.sunColor[2] = _c.b;
      FOG.params[0] = 0.008 * t;
      FOG.sun[0] = moonDir.x; FOG.sun[1] = moonDir.y; FOG.sun[2] = moonDir.z;
    } else if (!morning && S.fog) {
      // the mission switched to its morning look: follow it
      morning = true;
      for (const m of rings) { m.material.uniforms.uCol.value.set(0x9a7a5c); m.material.uniforms.uHaze.value.copy(S.fog.color); m.material.uniforms.uSunCol.value.set(0xfff0d0); }
      const u = sky.material.uniforms;
      u.uZen.value.set(0x6a9ad0); u.uHor.value.copy(S.fog.color); u.uGround.value.set(0xb09878); u.uStars.value = 0; u.uSunCol.value.set(0xfff0d8);
      u.uSun.value.set(0.5, 0.25, -0.6).normalize();
      setFog({ heightK: 0.012, sunDir: u.uSun.value, sunColor: new THREE.Color(0xffd8a0) });
      nightFill.intensity = 0;
      for (const l of pool.virt) l.on = false;
      for (const f of fires) f.visible = false;
    }
    const c = mission.camera.position;
    moon.follow(_f.set(c.x, ext(c.x, Math.min(c.z, mouthZ)), Math.min(c.z, mouthZ - 10)));
  });

  // ---------------- the camp ----------------
  const B = new Batch({ cell: 60 });
  const pool = lightPool(mission);
  const fires = [];
  const y0 = (x, z) => ext(x, z);
  const solid = (x, z, w, h, d, tag = 'prop') => W.addBox(x, y0(x, z) - 0.2, z, w, h + 0.2, d, tag);
  const canvasM = pbr('fabric', { color: 0x7a7652, scale: 1.2, side: THREE.DoubleSide });
  const canvas2 = pbr('fabric', { color: 0x9a8a68, scale: 1.2, side: THREE.DoubleSide });
  const corr = { rust: kitMat(corrugatedSet('rust'), { scale: 4.5 }), blue: kitMat(corrugatedSet('blue'), { scale: 4.5 }), red: kitMat(corrugatedSet('red'), { scale: 4.5 }), tan: kitMat(corrugatedSet('tan'), { scale: 4.5 }), paint: kitMat(corrugatedSet('paint'), { scale: 4.5 }) };
  const wood = mats.wood(), iron = mats.iron(), dark = mats.dark(), steel = mats.steel(), rust = mats.rust();
  const hescoM = pbr('fabric', { color: 0xb8a47c, scale: 0.5 });
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const cyl = (r, h, n = 10) => new THREE.CylinderGeometry(r, r, h, n);
  const local = (x, z, ry) => (dx, dy, dz) => {
    const c = Math.cos(ry), s = Math.sin(ry);
    return new THREE.Vector3(x + dx * c + dz * s, y0(x, z) + dy, z - dx * s + dz * c);
  };

  // military ridge tent: sagging roof panels, end walls, poles, guy ropes
  const tent = (x, z, ry, L = 6, Wt = 4.2, H = 2.6, mat = canvasM) => {
    const y = y0(x, z) - 0.05;
    const roof = new THREE.PlaneGeometry(L, Math.hypot(Wt / 2, H - 1.2), 10, 4);
    const p = roof.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, -Math.sin((p.getX(i) / L + 0.5) * Math.PI * 5) * 0.05 - Math.sin((p.getY(i) / roof.parameters.height + 0.5) * Math.PI) * 0.12);
    roof.computeVertexNormals();
    const ang = Math.atan2(H - 1.2, Wt / 2);
    for (const s of [-1, 1]) {
      const m = T(x, y, z, ry).multiply(T(0, (H + 1.2) / 2, s * Wt / 4)).multiply(T(0, 0, 0, 0, -s * (Math.PI / 2 - ang)));
      B.add(roof, mat, m);
      // side walls
      B.add(box(L, 1.2, 0.03), mat, T(x, y, z, ry).multiply(T(0, 0.6, s * Wt / 2)), { cast: false });
    }
    // gable ends (one with the flap tied open)
    const gable = new THREE.BufferGeometry();
    gable.setAttribute('position', new THREE.Float32BufferAttribute([-Wt / 2, 0, 0, Wt / 2, 0, 0, Wt / 2, 1.2, 0, -Wt / 2, 0, 0, Wt / 2, 1.2, 0, 0, H, 0, -Wt / 2, 0, 0, 0, H, 0, -Wt / 2, 1.2, 0], 3));
    gable.computeVertexNormals();
    B.add(gable, mat, T(x, y, z, ry).multiply(T(L / 2, 0, 0, Math.PI / 2)));
    const half = gable.clone();
    B.add(half, mat, T(x, y, z, ry).multiply(T(-L / 2, 0, 0, -Math.PI / 2 + 0.5, 0, 0, 0.5, 1, 1)), { cast: false });
    const P = local(x, z, ry);
    for (const dx of [-L / 2, 0, L / 2]) B.add(cyl(0.04, H, 6), wood, T(P(dx, H / 2, 0).x, y + H / 2, P(dx, H / 2, 0).z), { cast: false });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cable(B, mats.canvas(), P(sx * L * 0.35, 1.25, sz * Wt / 2), P(sx * L * 0.45, 0.02, sz * (Wt / 2 + 1.4)), { sag: 0.05, r: 0.008, seg: 3 });
    const ex = Math.abs(Math.cos(ry)) * L + Math.abs(Math.sin(ry)) * Wt, ez = Math.abs(Math.sin(ry)) * L + Math.abs(Math.cos(ry)) * Wt;
    solid(x, z, ex * 0.9, H, ez * 0.9);
  };
  // ISO container with doors, corrugated sides, corner castings
  const container = (x, z, ry, kind = 'rust', y = null, L = 6.06) => {
    const base = y ?? y0(x, z) - 0.05;
    const m = T(x, base, z, ry);
    B.add(box(L, 2.59, 2.44), corr[kind], m.clone().multiply(T(0, 1.295, 0)));
    for (const sx of [-1, 1]) for (const sy of [0, 1]) for (const sz of [-1, 1]) B.add(box(0.18, 0.16, 0.18), dark, m.clone().multiply(T(sx * (L / 2 - 0.05), 0.08 + sy * 2.43, sz * 1.18)), { cast: false });
    for (const s of [-0.55, -0.2, 0.2, 0.55]) B.add(box(0.05, 2.3, 0.05), iron, m.clone().multiply(T(L / 2 + 0.03, 1.3, s)), { cast: false });
    B.add(box(0.02, 2.4, 0.02), dark, m.clone().multiply(T(L / 2 + 0.03, 1.3, 0)), { cast: false });
    if (y === null) {
      const ex = Math.abs(Math.cos(ry)) * L + Math.abs(Math.sin(ry)) * 2.44, ez = Math.abs(Math.sin(ry)) * L + Math.abs(Math.cos(ry)) * 2.44;
      solid(x, z, ex, 2.6, ez, 'building');
    }
  };
  // corrugated shack: frame, walls with a doorway and window, lean-to roof
  const shack = (x, z, ry, w = 4.5, d = 3.6, h = 2.6, kind = 'rust') => {
    const yy = y0(x, z) - 0.05;
    const m = T(x, yy, z, ry);
    const wall = (lx, lz, len, rot, hgt = h) => B.add(box(len, hgt, 0.06), corr[kind], m.clone().multiply(T(lx, hgt / 2, lz, rot)));
    wall(0, d / 2, w, 0); wall(-w / 2, 0, d, Math.PI / 2); wall(w / 2, 0, d, Math.PI / 2, h - 0.3);
    wall(-w / 4 - 0.45, -d / 2, w / 2 - 0.9, 0); wall(w / 4 + 0.45, -d / 2, w / 2 - 0.9, 0);
    B.add(box(1.8, h - 2.05, 0.06), corr[kind], m.clone().multiply(T(0, 2.05 + (h - 2.05) / 2, -d / 2)));
    B.add(box(w + 0.8, 0.05, d + 0.8), corr.rust, m.clone().multiply(T(0, h + 0.05, 0, 0, 0.08)));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add(box(0.1, h, 0.1), wood, m.clone().multiply(T(sx * w / 2, h / 2, sz * d / 2)), { cast: false });
    // doorway darkness + window
    B.add(new THREE.PlaneGeometry(1.7, 2.0), dark, m.clone().multiply(T(0, 1.0, -d / 2 + 0.25, Math.PI)), { cast: false });
    const ex = Math.abs(Math.cos(ry)) * w + Math.abs(Math.sin(ry)) * d, ez = Math.abs(Math.sin(ry)) * w + Math.abs(Math.cos(ry)) * d;
    solid(x, z, ex, h, ez, 'building');
    return local(x, z, ry);
  };
  // light tower on a generator trailer
  const lightTower = (x, z, ry, aim = 0) => {
    const P = local(x, z, ry);
    const yy = y0(x, z);
    B.add(box(1.4, 0.9, 2.4), mats.olive(), T(x, yy + 0.75, z, ry));
    for (const s of [-1, 1]) B.add(new THREE.TorusGeometry(0.32, 0.12, 6, 12), mats.rubber(), T(P(s * 0.75, 0.32, 0).x, yy + 0.32, P(s * 0.75, 0.32, 0).z, ry + Math.PI / 2), { cast: false });
    B.add(cyl(0.08, 8.5, 8), steel, T(x, yy + 1.2 + 4.25, z));
    for (const s of [-1, 1]) B.add(box(0.08, 0.08, 2.2), steel, T(x, yy + 0.4, z, ry + s * 0.8), { cast: false });
    const head = new THREE.Vector3(x, yy + 9.6, z);
    B.add(box(1.8, 0.1, 0.1), steel, T(x, head.y, z, ry + aim), { cast: false });
    for (const s of [-0.65, -0.22, 0.22, 0.65]) {
      const hp = new THREE.Vector3(Math.cos(ry + aim) * s, 0, -Math.sin(ry + aim) * s).add(head);
      B.add(box(0.38, 0.32, 0.18), dark, T(hp.x, hp.y + 0.2, hp.z, ry + aim, -0.5), { cast: false });
      B.add(new THREE.PlaneGeometry(0.32, 0.26), lampMat(), T(hp.x, hp.y + 0.17, hp.z, ry + aim, -0.5).multiply(T(0, 0, -0.1, Math.PI)), { cast: false });
    }
    const glow = glowSprite(0xdfe8ff, 5, 0.55); glow.position.copy(head).y += 0.2; S.add(glow);
    pool.add(head.clone().add(new THREE.Vector3(-Math.sin(ry + aim) * 2, -1.5, -Math.cos(ry + aim) * 2)), { color: 0xdfe6ff, intensity: 70, distance: 34, decay: 1.3 });
    solid(x, z, 1.8, 2, 2.6);
    return head;
  };
  // wooden watchtower with sandbag parapet, roof and ladder
  const watchtower = (x, z, ry) => {
    const yy = y0(x, z) - 0.1, m = T(x, yy, z, ry);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add(box(0.22, 6.4, 0.22), wood, m.clone().multiply(T(sx * 1.3, 3.2, sz * 1.3, 0, sz * 0.05, -sx * 0.05)));
    for (const yb of [1.6, 3.6]) for (const r of [0, Math.PI / 2]) B.add(box(0.1, 0.1, 3.6), wood, m.clone().multiply(T(0, yb, 0, r, 0, 0.7)), { cast: false });
    B.add(box(3.4, 0.16, 3.4), wood, m.clone().multiply(T(0, 5.4, 0)));
    for (const [px, pz, r] of [[0, -1.5, 0], [0, 1.5, 0], [-1.5, 0, Math.PI / 2], [1.5, 0, Math.PI / 2]]) B.addObject(sandbags(5), m.clone().multiply(T(px, 5.48, pz, r, 0, 0, 1, 1.2, 1)));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.add(box(0.1, 1.9, 0.1), wood, m.clone().multiply(T(sx * 1.55, 6.4, sz * 1.55)), { cast: false });
    B.add(box(3.9, 0.06, 3.9), corr.rust, m.clone().multiply(T(0, 7.4, 0, 0, 0.1)));
    for (let k = 0; k < 9; k++) B.add(box(0.7, 0.05, 0.05), wood, m.clone().multiply(T(0, 0.4 + k * 0.6, -1.75, 0, 0.25)), { cast: false });
    solid(x, z, 3, 5.5, 3, 'building');
    W.addBox(x, yy + 5.32, z, 3.4, 0.2, 3.4, 'deck');
  };
  // HESCO bastion row
  const hesco = (x, z, ry, n = 4, stack = 1) => {
    const P = local(x, z, ry);
    for (let i = 0; i < n; i++) for (let k = 0; k < stack; k++) {
      const p = P((i - (n - 1) / 2) * 1.08, 0, 0);
      B.add(box(1.05, 1.3, 1.05), hescoM, T(p.x, y0(p.x, p.z) + 0.6 + k * 1.3, p.z, ry));
      B.add(box(1.07, 0.04, 1.07), iron, T(p.x, y0(p.x, p.z) + 1.27 + k * 1.3, p.z, ry), { cast: false });
    }
    const len = n * 1.08;
    const ex = Math.abs(Math.cos(ry)) * len + Math.abs(Math.sin(ry)) * 1.05, ez = Math.abs(Math.sin(ry)) * len + Math.abs(Math.cos(ry)) * 1.05;
    solid(x, z, ex, 1.3 * stack, ez);
  };
  // campfire: stones, logs, embers, flickering virtual light, sparks
  const campfire = (x, z) => {
    const yy = y0(x, z);
    const st = rockGeometry(1, { seed: 3, detail: 0, squash: 0.7 });
    for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; B.add(st, rockM, T(x + Math.cos(a) * 0.65, yy, z + Math.sin(a) * 0.65, a, 0, 0, 0.18), { cast: false }); }
    for (let i = 0; i < 4; i++) B.add(cyl(0.07, 1.0, 6), wood, T(x, yy + 0.18, z, i * 0.8, 0, 1.2), { cast: false });
    const ember = new THREE.Mesh(new THREE.CircleGeometry(0.5, 12).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x200800, emissive: 0xff5a18, emissiveIntensity: 2.5 }));
    ember.position.set(x, yy + 0.08, z); S.add(ember); fires.push(ember);
    const flame = glowSprite(0xff7a28, 2.6, 0.7); flame.position.set(x, yy + 0.7, z); S.add(flame); fires.push(flame);
    pool.add(new THREE.Vector3(x, yy + 1.2, z), { color: 0xff8a3a, intensity: 22, distance: 14, decay: 1.5, flicker: 0.6 });
    mission.onUpdate(() => {
      if (!ember.visible) return;
      flame.material.opacity = 0.55 + Math.sin(mission.time * 11 + x) * 0.12;
      if (Math.random() < 0.08 && mission.camera.position.distanceToSquared(ember.position) < 3600) mission.fx.spawn(ember.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.3, (Math.random() - 0.5) * 0.4)), new THREE.Vector3((Math.random() - 0.5) * 0.4, 1.8 + Math.random(), 0), new THREE.Color(1, 0.5, 0.15), 0.18, 1.4, 0.98, 0.3);
    });
    // seats: crates and a log around the fire
    B.addObject(crate(0.7, 0.45, 0.5), T(x + 1.6, yy, z + 0.4, 0.6));
    B.add(cyl(0.18, 1.6, 8), wood, T(x - 1.5, yy + 0.18, z - 0.6, 0.4, 0, Math.PI / 2));
  };
  // simple cargo truck (cab, bed, canvas hood)
  const truck = (x, z, ry) => {
    const yy = y0(x, z) - 0.05, m = T(x, yy, z, ry);
    const body = mats.olive();
    B.add(superEllipsoid(1.15, 0.95, 1.1, 0.25, 0.25, 12, 8), body, m.clone().multiply(T(0, 1.95, -2.6)));
    B.add(new THREE.PlaneGeometry(1.9, 0.6), mats.glass(), m.clone().multiply(T(0, 2.35, -3.72, Math.PI, -0.1)), { cast: false });
    B.add(box(2.3, 0.4, 7.6), dark, m.clone().multiply(T(0, 1.05, 0)));
    B.add(box(2.4, 0.9, 4.6), body, m.clone().multiply(T(0, 1.7, 1.3)));
    const hood = new THREE.CylinderGeometry(1.25, 1.25, 4.6, 12, 1, true, -Math.PI / 2, Math.PI);
    hood.rotateX(Math.PI / 2);
    B.add(hood, canvasM, m.clone().multiply(T(0, 2.15, 1.3, 0, 0, 0, 1, 0.8, 1)));
    for (const sx of [-1, 1]) for (const sz of [-2.7, 0.6, 2.1]) {
      B.add(new THREE.CylinderGeometry(0.55, 0.55, 0.38, 14).rotateZ(Math.PI / 2), mats.rubber(), m.clone().multiply(T(sx * 1.0, 0.55, sz)));
    }
    const ex = Math.abs(Math.cos(ry)) * 2.5 + Math.abs(Math.sin(ry)) * 7.6, ez = Math.abs(Math.sin(ry)) * 2.5 + Math.abs(Math.cos(ry)) * 7.6;
    solid(x, z, ex, 3, ez, 'car');
  };
  const vehicle = (obj, x, z, ry, w = 2.3, l = 4.8) => {
    B.addObject(obj, T(x, y0(x, z) - 0.05, z, ry));
    const ex = Math.abs(Math.cos(ry)) * w + Math.abs(Math.sin(ry)) * l, ez = Math.abs(Math.sin(ry)) * w + Math.abs(Math.cos(ry)) * l;
    solid(x, z, ex, 2.2, ez, 'car');
  };
  const pile = (x, z, n = 6) => {
    for (let i = 0; i < n; i++) {
      const k = rng();
      const px = x + (rng() - 0.5) * 3, pz = z + (rng() - 0.5) * 3, yy = y0(px, pz);
      if (k < 0.35) B.addObject(crate(1.0 + rng() * 0.4, 0.7, 0.8, rng() < 0.3 ? 'stark' : rng() < 0.6 ? 'green' : 'crate'), T(px, yy, pz, rng() * 3));
      else if (k < 0.6) B.addObject(barrel([0x4a5a3a, 0x5a3a2a, 0x3a4a5a, 0x6a2a1a][Math.floor(rng() * 4)]), T(px, yy, pz, rng() * 6));
      else if (k < 0.75) B.addObject(jerrycan(), T(px, yy, pz, rng() * 6));
      else if (k < 0.88) B.add(box(0.5, 0.25, 0.22), mats.crateGreen(), T(px, yy + 0.125, pz, rng() * 3), { cast: false });
      else B.add(new THREE.TorusGeometry(0.42, 0.16, 8, 16), mats.rubber(), T(px, yy + 0.16, pz, rng() * 3, Math.PI / 2), { cast: false });
    }
  };

  // --- west: tent lines + mess area ---
  for (let i = 0; i < 5; i++) tent(-58 + (i % 2) * 1.5, mouthZ - 22 - i * 11, Math.PI / 2 + (rng() - 0.5) * 0.15, 6, 4.2, 2.6, i % 2 ? canvasM : canvas2);
  for (let i = 0; i < 3; i++) tent(-74, mouthZ - 28 - i * 13, Math.PI / 2 + (rng() - 0.5) * 0.15, 5, 3.6, 2.3, canvas2);
  campfire(-46, mouthZ - 52);
  // tarp shelter with tables
  {
    const x = -44, z = mouthZ - 78, yy = y0(x, z);
    const net = camoNet(7, 5); net.position.set(x, yy + 2.5, z); net.material = canvasM; S.add(net);
    for (const [sx, sz] of [[-3.3, -2.3], [3.3, -2.3], [-3.3, 2.3], [3.3, 2.3]]) B.add(cyl(0.05, 2.5, 6), wood, T(x + sx, yy + 1.25, z + sz), { cast: false });
    for (const sx of [-1.5, 1.5]) { B.add(box(2.2, 0.06, 0.9), wood, T(x + sx, yy + 0.78, z)); for (const lx of [-1, 1]) for (const lz of [-0.4, 0.4]) B.add(box(0.06, 0.78, 0.06), wood, T(x + sx + lx, yy + 0.39, z + lz), { cast: false }); }
    solid(x, z, 5, 0.9, 1.2);
  }
  // --- east: container yard + shacks ---
  container(46, mouthZ - 22, 0.05, 'rust'); container(46.2, mouthZ - 22, 0.03, 'blue', y0(46, mouthZ - 22) + 2.55);
  container(46, mouthZ - 26, -0.02, 'tan'); container(54, mouthZ - 34, Math.PI / 2 + 0.1, 'red');
  container(62, mouthZ - 22, 0.4, 'paint'); container(40, mouthZ - 44, 0.15, 'rust'); container(40.5, mouthZ - 47, 0.12, 'blue');
  const shP = shack(64, mouthZ - 52, -0.3, 4.6, 3.8, 2.7, 'rust');
  pool.add(shP(0, 2.4, -2.3), { color: 0xffb46a, intensity: 10, distance: 9, decay: 1.5, flicker: 0.15 });
  B.addObject(generator(), T(shP(3.2, 0, 0).x, y0(shP(3.2, 0, 0).x, shP(3.2, 0, 0).z), shP(3.2, 0, 0).z, 0.2));
  shack(28, mouthZ - 70, 0.25, 4, 3.2, 2.5, 'paint');
  pile(36, mouthZ - 30, 8); pile(56, mouthZ - 64, 6); pile(-34, mouthZ - 34, 7); pile(-60, mouthZ - 92, 6);
  // --- south: motor pool ---
  truck(36, mouthZ - 96, 0.5); truck(48, mouthZ - 92, 0.35);
  vehicle(humvee({ turret: false, color: 'tan' }), 60, mouthZ - 104, -0.6);
  vehicle(technical({ gun: false, color: 'rustCar' }), 24, mouthZ - 108, 0.9, 2, 5);
  vehicle(technical({ gun: true }), -30, mouthZ - 104, -0.4, 2, 5);
  for (let i = 0; i < 6; i++) B.addObject(barrel(0x3a4a5a), T(44 + (i % 3) * 0.7, y0(44, mouthZ - 112), mouthZ - 112 + Math.floor(i / 3) * 0.7, i));
  // fuel bladder
  B.add(superEllipsoid(3.2, 0.55, 1.8, 0.3, 0.8, 16, 8), dark, T(66, y0(66, mouthZ - 82) + 0.5, mouthZ - 82, 0.3));
  // --- comms post: lattice mast, dish, radio shack ---
  {
    const x = -66, z = mouthZ - 118, yy = y0(x, z);
    const Hm = 22;
    for (let k = 0; k < 3; k++) { const a = k * 2.094; B.add(cyl(0.04, Hm, 5), steel, T(x + Math.cos(a) * 0.35, yy + Hm / 2, z + Math.sin(a) * 0.35), { cast: false }); }
    for (let yb = 1; yb < Hm; yb += 1.4) for (let k = 0; k < 3; k++) { const a = k * 2.094 + 1.047; B.add(box(0.6, 0.025, 0.025), steel, T(x + Math.cos(a) * 0.18, yy + yb, z + Math.sin(a) * 0.18, -a + Math.PI / 2, 0, 0.6), { cast: false }); }
    for (let k = 0; k < 3; k++) { const a = k * 2.094 + 0.4; cable(B, dark, new THREE.Vector3(x, yy + Hm * 0.85, z), new THREE.Vector3(x + Math.cos(a) * 12, y0(x + Math.cos(a) * 12, z + Math.sin(a) * 12) + 0.1, z + Math.sin(a) * 12), { sag: 0.2, r: 0.01, seg: 4 }); }
    const blink = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2010 }));
    blink.position.set(x, yy + Hm + 0.2, z); S.add(blink);
    mission.onUpdate(() => { blink.visible = Math.sin(mission.time * 3) > 0.3; });
    const dish = lathe([[0, 0], [0.5, 0.08], [1.0, 0.32], [1.08, 0.36]], 20);
    B.add(dish, mats.white(), T(x + 6, yy + 1.6, z + 2, 0.8, -1.0));
    B.add(cyl(0.05, 1.6, 6), steel, T(x + 6, yy + 0.8, z + 2), { cast: false });
    const rs = shack(x + 4, z - 7, 0.4, 3.6, 3, 2.5, 'tan');
    pool.add(rs(0, 1.8, -1.8), { color: 0x9fdcff, intensity: 6, distance: 7, decay: 1.5 });
    B.add(box(0.6, 0.35, 0.35), mats.olive(), T(rs(0.6, 0, 1).x, y0(x + 4, z - 7) + 0.9, rs(0.6, 0, 1).z, 0.4));
    solid(x, z, 1.2, Hm, 1.2, 'building');
  }
  // --- watch posts + light towers + HESCO walls ---
  watchtower(-80, mouthZ - 40, 0.2); watchtower(78, mouthZ - 128, -0.3); watchtower(-12, mouthZ - 146, 0);
  lightTower(-30, mouthZ - 14, 0.3, 0.6); lightTower(34, mouthZ - 58, -0.6, 0.4); lightTower(-20, mouthZ - 92, 2.6, 0); lightTower(60, mouthZ - 12, -0.2, -0.5);
  for (const [x, z, ry, n, st] of [[-26, mouthZ - 6, 0.05, 5, 1], [26, mouthZ - 6, -0.05, 5, 1], [-40, mouthZ - 126, 0.1, 8, 1], [30, mouthZ - 130, -0.1, 8, 1], [-84, mouthZ - 70, Math.PI / 2, 6, 2], [84, mouthZ - 70, Math.PI / 2, 6, 2]]) hesco(x, z, ry, n, st);
  // weapon racks and launchers by the tents/containers
  for (const [x, z, r] of [[-52, mouthZ - 40, 1.5], [38, mouthZ - 38, 0.1], [-50, mouthZ - 70, 1.6]]) { B.addObject(weaponRack(), T(x, y0(x, z), z, r)); solid(x, z, 1.6, 1.4, 1.6); }
  for (let i = 0; i < 3; i++) B.add(cyl(0.05, 1.1, 8), mats.olive(), T(39 + i * 0.3, y0(39, mouthZ - 36) + 0.2, mouthZ - 36, 0.2, 0, Math.PI / 2 - 0.12), { cast: false });
  // sign at the gate
  {
    const x = 6, z = mouthZ - 160, yy = y0(x, z);
    for (const s of [-1, 1]) B.add(box(0.25, 3.4, 0.25), wood, T(x + s * 5, yy + 1.7, z));
    B.add(box(10.4, 0.25, 0.25), wood, T(x, yy + 3.3, z));
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.8), new THREE.MeshStandardMaterial({ map: signTexture(['KEEP OUT', '— ARMED GUARDS —'], { w: 256, h: 96, bg: '#d8c8a0', fg: '#6a1a10', font: ['bold 34px Arial', 'bold 20px Arial'] }), roughness: 0.9 }));
    sign.position.set(x + 2.2, yy + 2.5, z - 0.2); sign.rotation.y = Math.PI; S.add(sign);
    // perimeter fence: posts + three wire strands, coil on top near the gate
    const fence = (x0, z0, x1, z1) => {
      const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 3.5));
      let prev = null;
      for (let i = 0; i <= n; i++) {
        const px = x0 + (x1 - x0) * i / n, pz = z0 + (z1 - z0) * i / n, py = y0(px, pz);
        B.add(box(0.08, 2.2, 0.08), iron, T(px, py + 1.1, pz, 0, 0, (rng() - 0.5) * 0.08), { cast: false });
        const cur = new THREE.Vector3(px, py, pz);
        if (prev) for (const hy of [0.6, 1.3, 2.0]) cable(B, iron, prev.clone().setY(prev.y + hy), cur.clone().setY(cur.y + hy), { sag: 0.08, r: 0.006, seg: 3 });
        prev = cur;
      }
    };
    fence(-88, z, x - 5, z); fence(x + 5, z, 88, z);
    fence(-88, z, -88, mouthZ - 8); fence(88, z, 88, mouthZ - 8);
    const coil = new THREE.TorusKnotGeometry(0.3, 0.012, 160, 3, 40, 1);
    for (let i = 0; i < 6; i++) B.add(coil, iron, T(x - 9 - i * 4, yy + 0.3, z - 0.6, Math.PI / 2, 0, 0, 1, 1, 6.6), { cast: false });
  }
  const meshes = B.build(S, { name: 'camp' });
  void meshes;

  // dust and moths around the lights
  const P = mission.story.quality.p.particles ?? 1;
  S.add(driftField(mission, { count: Math.round(400 * P), box: [70, 10, 70], color: 0xc8c0b0, size: 0.06, opacity: 0.25, wind: [1.4, 0.05, 0.6], ground: (x, z) => ext(x, Math.min(z, mouthZ)) }));
  return { moon, sky, ground, face, rings };
}
const _f = new THREE.Vector3(), _c = new THREE.Color(), _c2 = new THREE.Color();
let _lamp = null;
function lampMat() { return (_lamp ||= new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeef4ff, emissiveIntensity: 4, toneMapped: true })); }

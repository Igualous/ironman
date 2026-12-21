import * as THREE from 'three';
import { pbr, fbm, rockGeometry } from '../stage.js';
import { canvas2d, tex, makeRng } from '../../gfx.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import {
  Batch, T, scatter, instanceCuller, palmGeometry, bushGeometry, shrubGeometry, vegetationMaterial, stoneSet, tarmacSet, lawnSet,
  kitMat, glowSprite, signTexture, softTexture,
} from './kit.js';

// ---------------------------------------------------------------------------
// The Stark mansion, outside and in (Missions 5 & 6). The living room set
// (26 × 18 × 4.6 m, glass wall over the ocean, deck) is the anchor; around it:
//   · a deep cantilevered roof slab on slim steel columns, LED-lit soffit
//   · an upper master suite with a curved glass front and floating roof
//   · a travertine pylon/chimney that grounds the composition
//   · a lower glass level hanging over the bluff on concrete piers, its roof
//     a slate terrace with glass balustrades
//   · the infinity pool terrace (black granite spill edge, loungers,
//     umbrellas) on a stone retaining wall
//   · a three-bay garage, the driveway up the hill with its gate, bollards,
//     palms, hedges, lawn, retaining walls and steps down to a lookout
// Interiors: travertine floor and rugs, a fireplace wall, art, armchairs,
// lamps, plants, bookshelves, a glass-walled study with monitors; the lab
// gets workbenches with armor parts, a car lift, tool chests, server racks,
// holo panels, I-beams and cable trays, the hangar door.
// Every set piece is merged into a few batches; lights are virtual (pool).
// ---------------------------------------------------------------------------
export function mansionMaterials() {
  return {
    stone: kitMat(stoneSet('travertine'), { scale: 2.4, roughness: 0.75 }),
    slate: kitMat(stoneSet('slate'), { scale: 1.6, roughness: 0.85 }),
    white: pbr('plaster', { color: 0xf2eee6, scale: 3 }),
    concrete: pbr('concrete', { scale: 3, color: 0xcfcdc6 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x2a2e34, metalness: 0.85, roughness: 0.32 }),
    brushed: new THREE.MeshStandardMaterial({ color: 0xa8acb0, metalness: 0.9, roughness: 0.38 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x8fb0c4, metalness: 0.6, roughness: 0.04, transparent: true, opacity: 0.26, side: THREE.DoubleSide, envMapIntensity: 1.6, depthWrite: false }),
    led: new THREE.MeshBasicMaterial({ color: 0xffd9a8 }),
    granite: new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.18, metalness: 0.2 }),
    wood: pbr('wood', { scale: 2, color: 0xb08a68 }),
    lawn: kitMat(lawnSet(), { scale: 3 }),
    tarmac: kitMat(tarmacSet(), { scale: 6, color: 0x8a8a8a }),
    hedge: new THREE.MeshStandardMaterial({ color: 0x2f4a24, roughness: 1 }),
    fabric: pbr('fabric', { color: 0xe8e2d4, scale: 0.6 }),
    fabricDark: pbr('fabric', { color: 0x3a3c40, scale: 0.6 }),
    leather: pbr('fabric', { color: 0x8a5a3a, scale: 0.4, roughness: 0.6 }),
  };
}

// warm room behind glass (lit interior read from outside at dusk/night)
function roomCard(w, h, { warm = 0xffc890, seed = 1 } = {}) {
  const [c, g] = canvas2d(256, 128);
  const rng = makeRng(seed);
  const gr = g.createLinearGradient(0, 0, 0, 128);
  gr.addColorStop(0, '#5a4030'); gr.addColorStop(0.5, '#8a6a4a'); gr.addColorStop(1, '#3a2a20');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 128);
  // furniture silhouettes + lamp pools
  for (let i = 0; i < 5; i++) {
    const x = rng() * 256, r = 20 + rng() * 30;
    const gg = g.createRadialGradient(x, 30, 0, x, 30, r * 2);
    gg.addColorStop(0, 'rgba(255,220,170,0.9)'); gg.addColorStop(1, 'rgba(255,220,170,0)');
    g.fillStyle = gg; g.fillRect(0, 0, 256, 128);
  }
  g.fillStyle = 'rgba(20,14,10,0.8)';
  for (let i = 0; i < 6; i++) { const x = rng() * 230; g.fillRect(x, 80 + rng() * 15, 20 + rng() * 40, 48); }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex(c, { repeat: false }), color: warm, fog: true }));
  return m;
}

// ---------------------------------------------------------------------------
export function buildMansionExterior(mission, { S, world, height, Q, pool, M }) {
  const B = new Batch({ cell: 40 });
  const add = (g, m, t, o) => B.add(g, m, t, o);
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const wbox = (w, h, d) => { const g = new THREE.BoxGeometry(w, h, d); const uv = g.attributes.uv, n = g.attributes.normal; for (let i = 0; i < uv.count; i++) { const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)); const [a, b] = nx > 0.5 ? [d, h] : ny > 0.5 ? [w, d] : [w, h]; uv.setXY(i, uv.getX(i) * a, uv.getY(i) * b); } return g; };
  // solid block helper (visual + collider), y = bottom
  const block = (mat, x, y, z, w, h, d, solid = true, tag = 'wall', cast = true) => {
    add(wbox(w, h, d), mat, T(x, y + h / 2, z), { cast });
    if (solid) world.addBox(x, y, z, w, h, d, tag);
  };
  const glassPane = (x, y, z, w, h, ry = 0) => add(new THREE.PlaneGeometry(w, h), M.glass, T(x, y, z, ry), { cast: false });
  const rng = makeRng(77);
  const palms = [], trees = [], agaves = [], uplights = [];

  // ---- 1. main roof slab, fascia, LED soffit, columns ----
  block(M.white, 0, 4.9, -1, 31, 0.55, 23.2, true, 'roof');
  add(box(31.1, 0.2, 0.14), M.steel, T(0, 5.3, -12.62), { cast: false });
  add(box(0.14, 0.2, 23.3), M.steel, T(-15.55, 5.3, -1), { cast: false });
  add(box(0.14, 0.2, 23.3), M.steel, T(15.55, 5.3, -1), { cast: false });
  add(box(30, 0.03, 0.08), M.led, T(0, 4.88, -12.25), { cast: false });
  for (const x of [-11.5, -3.8, 3.8, 11.5]) {
    add(new THREE.CylinderGeometry(0.13, 0.13, 5.05, 14), M.steel, T(x, 2.37, -12.1));
    world.addBox(x, -0.2, -12.1, 0.3, 5.1, 0.3, 'wall');
  }
  // exterior cladding on the back wall + side returns (stone base, plaster above)
  block(M.stone, 0, -0.6, 9.35, 26.6, 1.2, 0.4, false);
  // ---- 2. upper master suite: curved glass front, floating roof ----
  {
    const y0 = 5.45, h = 3.6, xa = -5, xb = 14, zf = -0.5, bulge = 2.8;
    const front = (t) => { const x = xa + (xb - xa) * t; return [x, zf - Math.sin(Math.PI * t) * bulge]; };
    block(M.white, xa, y0, 5, 0.3, h, 11, false);
    block(M.white, xb, y0, 5, 0.3, h, 11, false);
    block(M.white, (xa + xb) / 2, y0, 10.4, xb - xa, h, 0.3, false);
    world.addBox((xa + xb) / 2, y0, 4, xb - xa, h + 0.4, 13, 'wall');
    const N = 14;
    for (let i = 0; i < N; i++) {
      const [x0, z0] = front(i / N), [x1, z1] = front((i + 1) / N);
      const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, L = Math.hypot(x1 - x0, z1 - z0);
      const ry = Math.atan2(-(z1 - z0), x1 - x0);
      glassPane(mx, y0 + h / 2, mz, L, h, ry);
      add(box(0.06, h, 0.08), M.steel, T(x0, y0 + h / 2, z0), { cast: false });
    }
    // interior read through the glass + floor
    const card = roomCard(xb - xa - 0.6, h - 0.3, { seed: 3 });
    card.position.set((xa + xb) / 2, y0 + h / 2, 6.5); S.add(card);
    add(box(xb - xa - 0.4, 0.05, 10), M.wood, T((xa + xb) / 2, y0 + 0.02, 4.8), { cast: false });
    // floating roof with a 1.4 m overhang that follows the curve
    const sh = new THREE.Shape();
    sh.moveTo(xa - 1.4, -(11.9));
    sh.lineTo(xb + 1.4, -(11.9));
    for (let i = 0; i <= 24; i++) { const [x, z] = front(1 - i / 24); sh.lineTo(x + (i === 0 ? 1.4 : i === 24 ? -1.4 : 0), -(z - 1.4)); }
    const roof = new THREE.ExtrudeGeometry(sh, { depth: 0.42, bevelEnabled: false, curveSegments: 4 });
    roof.rotateX(-Math.PI / 2);
    add(roof, M.white, T(0, y0 + h + 0.25, 0));
    add(box(xb - xa + 2.6, 0.04, 0.06), M.led, T((xa + xb) / 2, y0 + h + 0.22, zf - bulge - 1.2), { cast: false });
    for (const x of [xa - 1.2, xb + 1.2]) add(new THREE.CylinderGeometry(0.08, 0.08, h + 0.3, 10), M.steel, T(x, y0 + h / 2 + 0.1, -2.2), { cast: false });
    pool.add(new THREE.Vector3(4.5, y0 + 2.8, 3), { color: 0xffc890, intensity: 10, distance: 12, decay: 1.6 });
  }
  // ---- 3. roof terrace balustrade on the main slab ----
  const balustrade = (x0, z0, x1, z1, y) => {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 2.2)), ry = Math.atan2(-(z1 - z0), x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      glassPane(x0 + (x1 - x0) * t, y + 0.55, z0 + (z1 - z0) * t, L / n - 0.04, 1.05, ry);
    }
    add(box(L, 0.05, 0.07), M.brushed, T((x0 + x1) / 2, y + 1.1, (z0 + z1) / 2, ry), { cast: false });
    const minX = Math.min(x0, x1), maxX = Math.max(x0, x1), minZ = Math.min(z0, z1), maxZ = Math.max(z0, z1);
    world.addBox((minX + maxX) / 2, y, (minZ + maxZ) / 2, Math.max(0.15, maxX - minX), 1.1, Math.max(0.15, maxZ - minZ), 'rail');
  };
  balustrade(-15.3, -12.45, 15.3, -12.45, 5.45);
  balustrade(-15.3, -12.45, -15.3, -1, 5.45);
  balustrade(15.3, -12.45, 15.3, -1, 5.45);
  // ---- 4. travertine pylon / chimney ----
  block(M.stone, -15, -7, 1.5, 3.6, 17.2, 13);
  add(box(3.9, 0.25, 13.3), M.steel, T(-15, 10.3, 1.5), { cast: false });
  add(box(1.2, 1.6, 1.2), M.stone, T(-15, 11.1, 6.2));
  // ---- 5. lower glass level on piers, slate terrace on top ----
  {
    const x0 = -12, x1 = 6, z0 = -23.5, z1 = -17.1, yb = -4.2, yt = -0.6;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    add(wbox(x1 - x0 + 0.3, 0.45, z1 - z0 + 0.3), M.slate, T(cx, yt + 0.225, cz));
    world.addBox(cx, yb, cz, x1 - x0, yt + 0.45 - yb, z1 - z0, 'roof');
    add(wbox(x1 - x0 + 0.3, 0.4, z1 - z0 + 0.3), M.concrete, T(cx, yb - 0.2, cz));
    glassPane(cx, (yb + yt) / 2, z0 - 0.05, x1 - x0, yt - yb);
    glassPane(x0 - 0.05, (yb + yt) / 2, cz, z1 - z0, yt - yb, Math.PI / 2);
    for (let i = 0; i <= 8; i++) add(box(0.07, yt - yb, 0.1), M.steel, T(x0 + (x1 - x0) * i / 8, (yb + yt) / 2, z0 - 0.05), { cast: false });
    const card = roomCard(x1 - x0 - 0.5, yt - yb - 0.3, { seed: 5, warm: 0xffd0a0 });
    card.rotation.y = Math.PI;                       // face the sea: read from outside
    card.position.set(cx, (yb + yt) / 2, z0 + 3.5); S.add(card);
    // east elevation needs its own lit interior read, or it looks like a void
    const cardE = roomCard(z1 - z0 - 0.5, yt - yb - 0.3, { seed: 7, warm: 0xffd0a0 });
    cardE.rotation.y = Math.PI / 2;
    cardE.position.set(x1 - 0.15, (yb + yt) / 2, cz); S.add(cardE);
    add(box(x1 - x0, 0.03, 0.08), M.led, T(cx, yt - 0.02, z0 - 0.12), { cast: false });
    // board-formed concrete podium stepping down the bluff
    {
      const gmin = Math.min(height(x0, z0), height(x1, z0), height(cx, z0), -8) - 2;
      const L = yb - 0.4 - gmin;
      add(wbox(x1 - x0 - 1.6, L, z1 - z0 - 1.2), M.concrete, T(cx, gmin + L / 2, cz + 0.4));
      for (let k = 0; k < 4; k++) add(box(x1 - x0 - 1.5, 0.08, 0.06), M.steel, T(cx, yb - 1.4 - k * 2.6, z0 + 0.15), { cast: false });
    }
    balustrade(x0 - 0.1, z0 - 0.15, x1, z0 - 0.15, yt + 0.45);
    balustrade(x0 - 0.15, z0, x0 - 0.15, z1, yt + 0.45);
    balustrade(x1 + 0.15, z0, x1 + 0.15, z1, yt + 0.45);
    pool.add(new THREE.Vector3(cx, yb + 2.6, cz), { color: 0xffd0a0, intensity: 10, distance: 13, decay: 1.6 });
  }
  // ---- 6. infinity pool terrace ----
  {
    const x0 = -41, x1 = -17.2, z0 = -13, z1 = 4.5, top = -0.15;
    const px0 = -38.5, px1 = -21, pz0 = -10.6, pz1 = -2.6;
    // retaining wall + slab (four slabs around the basin)
    const gl = Math.min(height(x0, z0), height(x1, z0), height((x0 + x1) / 2, z0), -3);
    block(M.stone, (x0 + x1) / 2, gl - 2, z0 + 0.5, x1 - x0, top - 0.45 - gl + 2, 1.0, true, 'wall');
    block(M.stone, x0 + 0.5, gl - 2, (z0 + z1) / 2, 1.0, top - 0.45 - gl + 2, z1 - z0, true, 'wall');
    for (const [x, z, w, d] of [[(x0 + x1) / 2, (pz1 + z1) / 2, x1 - x0, z1 - pz1], [(x0 + x1) / 2, (z0 + pz0) / 2, x1 - x0, pz0 - z0], [(x0 + px0) / 2, (pz0 + pz1) / 2, px0 - x0, pz1 - pz0], [(px1 + x1) / 2, (pz0 + pz1) / 2, x1 - px1, pz1 - pz0]]) {
      add(wbox(w, 0.45, d), M.slate, T(x, top - 0.225, z));
      world.addBox(x, -40, z, w, 40 + top, d, 'ground');
    }
    world.addBox((px0 + px1) / 2, -40, (pz0 + pz1) / 2, px1 - px0, 40 - 0.75, pz1 - pz0, 'ground');
    // basin: tiled walls and floor, water, black granite spill edge
    const tile = new THREE.MeshStandardMaterial({ color: 0x2a7a90, roughness: 0.35 });
    add(box(px1 - px0, 0.1, pz1 - pz0), tile, T((px0 + px1) / 2, -1.55, (pz0 + pz1) / 2), { cast: false });
    add(box(px1 - px0, 1.4, 0.1), tile, T((px0 + px1) / 2, -0.85, pz1), { cast: false });
    add(box(0.1, 1.4, pz1 - pz0), tile, T(px0, -0.85, (pz0 + pz1) / 2), { cast: false });
    add(box(0.1, 1.4, pz1 - pz0), tile, T(px1, -0.85, (pz0 + pz1) / 2), { cast: false });
    add(box(px1 - px0 + 0.3, 0.12, 0.35), M.granite, T((px0 + px1) / 2, -0.42, pz0), { cast: false });
    add(box(px1 - px0 + 0.6, 0.5, 1.0), M.granite, T((px0 + px1) / 2, -1.05, pz0 - 0.7), { cast: false });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(px1 - px0, pz1 - pz0 + 0.2).rotateX(-Math.PI / 2), poolWater());
    water.position.set((px0 + px1) / 2, -0.36, (pz0 + pz1) / 2 - 0.1);
    water.renderOrder = 2;
    S.add(water);
    mission.onUpdate((dt) => { water.material.normalMap.offset.x += dt * 0.02; water.material.normalMap.offset.y += dt * 0.013; });
    pool.add(new THREE.Vector3((px0 + px1) / 2, -0.8, (pz0 + pz1) / 2), { color: 0x6fe0ff, intensity: 8, distance: 10, decay: 1.6 });
    // loungers + umbrellas + side tables + planters
    for (let i = 0; i < 4; i++) {
      const x = -36.5 + i * 3.6, z = 2.4;
      lounger(B, M, x, top, z, 0);
      if (i % 2 === 0) umbrella(B, M, x + 1.7, top, z + 0.4);
    }
    for (const [x, z] of [[-40, -12], [-40, 3.6], [-18.2, -12]]) {
      add(wbox(1.4, 0.7, 1.4), M.concrete, T(x, top + 0.35, z));
      world.addBox(x, top, z, 1.4, 0.7, 1.4, 'prop');
    }
  }
  // ---- 7. garage + driveway, gate, bollards ----
  const gx0 = 16, gx1 = 30, gz0 = 1.5, gz1 = 13;
  add(wbox(gx1 - gx0 + 3, 8, gz1 - gz0 + 1), M.concrete, T((gx0 + gx1) / 2 + 1.5, -4.3, (gz0 + gz1) / 2));
  add(wbox(4, 0.3, gz1 - gz0), M.concrete, T(gx1 + 2, -0.15, (gz0 + gz1) / 2), { cast: false });
  world.addBox(gx1 + 2, -8, (gz0 + gz1) / 2, 4, 8, gz1 - gz0, 'ground');
  block(M.concrete, (gx0 + gx1) / 2, -0.3, gz1 - 0.15, gx1 - gx0, 4.5, 0.3);
  block(M.stone, gx0 + 0.15, -0.3, (gz0 + gz1) / 2, 0.3, 4.5, gz1 - gz0);
  block(M.concrete, (gx0 + gx1) / 2, -0.3, gz0 + 0.15, gx1 - gx0, 4.5, 0.3);
  block(M.white, (gx0 + gx1) / 2 + 0.6, 4.2, (gz0 + gz1) / 2, gx1 - gx0 + 2.4, 0.45, gz1 - gz0 + 1.6, true, 'roof');
  add(box(gx1 - gx0 + 2.4, 0.03, 0.06), M.led, T((gx0 + gx1) / 2 + 0.6, 4.18, gz0 - 0.7), { cast: false });
  world.addBox(gx1 - 0.2, -0.3, (gz0 + gz1) / 2, 0.4, 4.5, gz1 - gz0, 'wall');
  for (let i = 0; i < 3; i++) {
    const z = gz0 + 2.1 + i * 3.6;
    const open = i === 1;
    add(box(0.12, 2.7, 3.2), open ? M.steel : M.brushed, T(gx1 + 0.02, open ? 3.3 : 1.35, z, 0, 0, 0, 1, open ? 0.25 : 1, 1), { cast: false });
    if (!open) for (let k = 1; k < 6; k++) add(box(0.04, 0.03, 3.2), M.steel, T(gx1 + 0.09, k * 0.45, z), { cast: false });
    add(box(0.2, 2.9, 0.25), M.stone, T(gx1 + 0.05, 1.45, z + 1.72), { cast: false });
  }
  const gCard = roomCard(3.0, 2.4, { seed: 9, warm: 0xe8f0ff });
  gCard.position.set(gx1 - 0.3, 1.3, gz0 + 5.7); gCard.rotation.y = Math.PI / 2; S.add(gCard);
  pool.add(new THREE.Vector3(gx1 + 1.5, 3.6, gz0 + 5.7), { color: 0xe8f0ff, intensity: 9, distance: 10, decay: 1.6 });
  // driveway ribbon (tarmac) with curbs, following the hill
  const drive = new THREE.CatmullRomCurve3([[gx1 + 3.4, 7.3], [36, 13], [38, 26], [36, 45], [30, 72], [24, 110], [20, 160]].map(([x, z]) => new THREE.Vector3(x, 0, z)));
  {
    const n = 140, pos = [], uv = [], idx = [];
    const hw = 3.4;
    let acc = 0, prev = null;
    for (let i = 0; i <= n; i++) {
      const p = drive.getPoint(i / n), tg = drive.getTangent(i / n);
      const nx = -tg.z, nz = tg.x;
      if (prev) acc += p.distanceTo(prev);
      prev = p;
      for (const s of [-1, 1]) {
        const x = p.x + nx * hw * s, z = p.z + nz * hw * s;
        const y = Math.max(height(x, z), height(p.x, p.z) - 0.3, i < 4 ? 0 : -9) + 0.06;
        pos.push(x, y, z); uv.push(s * hw, acc);
      }
      if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      // bollards
      if (i % 6 === 3) for (const s of [-1, 1]) {
        const x = p.x + nx * (hw + 0.6) * s, z = p.z + nz * (hw + 0.6) * s, y = height(x, z);
        add(box(0.18, 0.7, 0.18), M.steel, T(x, y + 0.35, z), { cast: false });
        add(box(0.19, 0.06, 0.19), M.led, T(x, y + 0.6, z), { cast: false });
      }
      if (i % 14 === 7) {
        const s = i % 28 === 7 ? 1 : -1;
        const x = p.x + nx * (hw + 2.5) * s, z = p.z + nz * (hw + 2.5) * s;
        palms.push(T(x, height(x, z) - 0.2, z, rng() * 6, 0, 0, 0.9 + rng() * 0.3));
        uplights.push(new THREE.Vector3(x, height(x, z) + 0.4, z));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, M.tarmac); m.receiveShadow = true; m.name = 'driveway';
    m.material.polygonOffset = true; m.material.polygonOffsetFactor = -2;
    S.add(m);
  }
  // gate with stone pillars
  {
    const p = drive.getPoint(0.66), tg = drive.getTangent(0.66), nx = -tg.z, nz = tg.x, y = height(p.x, p.z);
    for (const s of [-1, 1]) {
      const x = p.x + nx * 4.6 * s, z = p.z + nz * 4.6 * s;
      add(wbox(1.1, 2.8, 1.1), M.stone, T(x, y + 1.2, z));
      add(box(1.25, 0.15, 1.25), M.steel, T(x, y + 2.65, z), { cast: false });
      add(box(0.5, 0.06, 0.12), M.led, T(x - nz * 0.0, y + 2.4, z + 0.56), { cast: false });
      world.addBox(x, y - 0.5, z, 1.1, 3.3, 1.1, 'wall');
    }
    const ry = Math.atan2(-nz, nx);
    for (const s of [-1, 1]) {
      const cx = p.x + nx * 2.1 * s, cz = p.z + nz * 2.1 * s;
      add(box(3.9, 0.08, 0.08), M.steel, T(cx, y + 1.9, cz, ry), { cast: false });
      add(box(3.9, 0.08, 0.08), M.steel, T(cx, y + 0.3, cz, ry), { cast: false });
      for (let k = 0; k < 12; k++) add(box(0.04, 1.6, 0.04), M.steel, T(cx + nx * (k - 5.5) * 0.32 * (s), y + 1.1, cz + nz * (k - 5.5) * 0.32 * s), { cast: false });
    }
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.4), new THREE.MeshBasicMaterial({ map: signTexture('10880 MALIBU POINT', { w: 512, h: 128, bg: '#1a1c20', fg: '#d8dde4', font: 'bold 52px Arial' }) }));
    const sx = p.x + nx * 4.6, sz = p.z + nz * 4.6;
    sign.position.set(sx + tg.x * -0.57, y + 1.8, sz + tg.z * -0.57); sign.lookAt(sign.position.clone().sub(tg)); S.add(sign);
  }
  // parked car on the forecourt
  // (sportsCar is in malibu.js; the forecourt car is added there)

  // ---- 8. retaining walls, hedges, steps to the lookout ----
  const wall = (x0, z0, x1, z1, h = 1.2) => {
    const L = Math.hypot(x1 - x0, z1 - z0), ry = Math.atan2(-(z1 - z0), x1 - x0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const y = Math.min(height(x0, z0), height(x1, z1), height(cx, cz));
    add(wbox(L, h + 1, 0.6), M.stone, T(cx, y + (h - 1) / 2, cz, ry));
    add(box(L + 0.1, 0.1, 0.75), M.concrete, T(cx, y + h + 0.05, cz, ry), { cast: false });
  };
  wall(-44, -12, -44, 44, 0.8); wall(14.5, 14.5, 31, 14.5, 0.9);
  const hedge = (x0, z0, x1, z1) => {
    const L = Math.hypot(x1 - x0, z1 - z0), ry = Math.atan2(-(z1 - z0), x1 - x0), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    add(superEllipsoid(L / 2, 0.75, 0.55, 0.15, 0.5, 18, 8), M.hedge, T(cx, height(cx, cz) + 0.6, cz, ry), { cast: true });
  };
  hedge(-42, 46, 10, 46); hedge(-42.5, 8, -42.5, 44); hedge(16, 15.5, 30.5, 15.5);
  // ---- 9. landscape: palms, ornamental trees, agaves, boulders, lawn lamps ----
  for (const [x, z] of [[-43, -14], [-43, 6], [-15.5, -14], [-30, 9], [-28, 24], [12, 18], [42, 8], [43, 20], [-16, 40], [8, 44], [-12, 22], [2, 23]]) {
    palms.push(T(x, height(x, z) - 0.2, z, rng() * 6, 0, 0, 0.8 + rng() * 0.45));
    uplights.push(new THREE.Vector3(x, height(x, z) + 0.4, z));
    world.addBox(x, height(x, z), z, 0.5, 8, 0.5, 'prop');
  }
  for (const [x, z] of [[-24, 14], [-17, 18], [4, 15], [-26, 36], [20, 30], [27, 24]]) trees.push(T(x, height(x, z), z, rng() * 6, 0, 0, 1 + rng() * 0.3));
  for (let i = 0; i < 70; i++) {
    const x = -60 + rng() * 120, z = -34 + rng() * 22;
    const h = height(x, z);
    if (h < -27 || (x > -15 && x < 33 && z > -24)) continue;
    agaves.push(T(x, h - 0.05, z, rng() * 6, 0, 0, 0.6 + rng() * 0.8));
  }
  const pg = [palmGeometry(1, { height: 9 }), palmGeometry(2, { height: 11, lean: 0.9 }), palmGeometry(3, { height: 7.5, lean: 0.3 })];
  const veg = vegetationMaterial();
  const culls = [];
  [0, 1, 2].forEach((k) => culls.push(...scatter(S, pg[k], veg, palms.filter((_, i) => i % 3 === k), { cell: 120, cast: Q.shadows, name: 'palms' })));
  const tg = treeOrnamental(veg);
  culls.push(...scatter(S, tg, veg, trees, { cell: 120, cast: Q.shadows, name: 'trees' }));
  culls.push(...scatter(S, agaveGeometry(4), veg, agaves, { cell: 120, maxDist: 220, name: 'agave' }));
  instanceCuller(mission, culls);
  for (const p of uplights) { const g = glowSprite(0xffe2b0, 1.2, 0.5); g.position.copy(p); S.add(g); }
  // lawn lamps along the path to the pad
  for (let i = 0; i < 6; i++) {
    const x = -10 + (i % 2) * 6, z = 11 + Math.floor(i / 2) * 5.5, y = height(x, z);
    add(new THREE.CylinderGeometry(0.05, 0.07, 0.8, 8), M.steel, T(x, y + 0.4, z), { cast: false });
    add(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 10), M.led, T(x, y + 0.82, z), { cast: false });
  }
  // stepping stones across the lawn
  for (let i = 0; i < 11; i++) {
    const x = -7 + Math.sin(i * 0.5) * 1.2, z = 11.5 + i * 1.25;
    add(new THREE.CylinderGeometry(0.45, 0.45, 0.06, 10), M.stone, T(x, height(x, z) + 0.02, z, i), { cast: false });
  }
  const meshes = B.build(S, { name: 'mansionExt' });
  return { drive, meshes };
}

function lounger(B, M, x, y, z, ry) {
  const m = T(x, y, z, ry);
  B.add(new THREE.BoxGeometry(0.75, 0.08, 1.9), M.fabric, m.clone().multiply(T(0, 0.34, 0)));
  B.add(new THREE.BoxGeometry(0.75, 0.08, 0.7), M.fabric, m.clone().multiply(T(0, 0.55, 0.95, 0, -0.75)));
  for (const sx of [-0.33, 0.33]) for (const sz of [-0.85, 0.75]) B.add(new THREE.BoxGeometry(0.05, 0.3, 0.05), M.brushed, m.clone().multiply(T(sx, 0.15, sz)), { cast: false });
}
function umbrella(B, M, x, y, z) {
  B.add(new THREE.CylinderGeometry(0.03, 0.03, 2.6, 8), M.brushed, T(x, y + 1.3, z), { cast: false });
  B.add(new THREE.ConeGeometry(1.5, 0.45, 8, 1, true), M.fabric, T(x, y + 2.5, z));
  B.add(new THREE.CylinderGeometry(0.3, 0.3, 0.1, 12), M.granite, T(x, y + 0.05, z), { cast: false });
}
function treeOrnamental(veg) {
  void veg;
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.12, 0.18, 2.2, 7); trunk.translate(0, 1.1, 0);
  paintGeo(trunk, 0x5a4636); parts.push(trunk);
  const crown = bushGeometry(17, { size: 1.6, color: 0x3c5a2c });
  crown.translate(0, 1.7, 0);
  parts.push(crown);
  const out = mergeGeos(parts);
  return out;
}
function agaveGeometry(seed) {
  const rng = makeRng(seed);
  const pos = [], col = [];
  const c0 = new THREE.Color(0x5a7a6a), c1 = new THREE.Color(0x9ab0a0);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rng() * 0.2, up = 0.4 + rng() * 0.8, L = 0.5 + rng() * 0.3;
    const tip = new THREE.Vector3(Math.cos(a) * L * (1.2 - up * 0.6), up * L, Math.sin(a) * L * (1.2 - up * 0.6));
    const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.07);
    for (const v of [side.clone().negate(), side, tip]) { pos.push(v.x, v.y, v.z); }
    col.push(c0.r, c0.g, c0.b, c0.r, c0.g, c0.b, c1.r, c1.g, c1.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
function paintGeo(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function mergeGeos(list) {
  const geos = list.map((g) => { const x = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(x.attributes)) if (!['position', 'normal', 'color'].includes(k)) x.deleteAttribute(k); return x; });
  let n = 0; for (const g of geos) n += g.attributes.position.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3);
  let o = 0;
  for (const g of geos) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setAttribute('color', new THREE.BufferAttribute(C, 3));
  out.computeBoundingSphere();
  return out;
}
let _water = null;
function poolWater() {
  if (_water) return _water;
  const [c, g] = canvas2d(128, 128);
  g.fillStyle = '#8080ff'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 260; i++) { const x = Math.random() * 128, y = Math.random() * 128, r = 4 + Math.random() * 10; const gg = g.createRadialGradient(x, y, 0, x, y, r); gg.addColorStop(0, `rgba(${100 + Math.random() * 60},${100 + Math.random() * 60},255,0.5)`); gg.addColorStop(1, 'rgba(128,128,255,0)'); g.fillStyle = gg; g.fillRect(x - r, y - r, 2 * r, 2 * r); }
  const n = tex(c, { srgb: false }); n.repeat.set(3, 2);
  _water = new THREE.MeshStandardMaterial({ color: 0x1f9ab8, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.82, emissive: 0x0a6a88, emissiveIntensity: 0.55, normalMap: n, normalScale: new THREE.Vector2(0.35, 0.35), depthWrite: false });
  return _water;
}

// ---------------------------------------------------------------------------
// Living room + study dressing (the set's walls/glass/furniture stay in
// malibu.js; this adds the finishes and the rooms' character)
// ---------------------------------------------------------------------------
export function dressLiving(mission, { S, world, o, pool, M }) {
  const B = new Batch();
  const add = (g, m, t, op = {}) => B.add(g, m, t, { cast: false, ...op });
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const rng = makeRng(12);
  // travertine floor overlay + rugs
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(25.6, 17.6).rotateX(-Math.PI / 2), kitMat(stoneSet('travertine'), { scale: 1.6, roughness: 0.55, color: 0xb4ac9e, envMapIntensity: 0.4 }));
  floor.position.set(o.x, 0.005, o.z); floor.receiveShadow = true; S.add(floor);
  const rugA = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 4.4).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: rugTexture('#d8d0c0', '#8a7a68'), roughness: 1 }));
  rugA.position.set(o.x - 2.6, 0.012, o.z + 0.2); rugA.receiveShadow = true; S.add(rugA);
  // ceiling: recessed cove with indirect LED + wood slat field
  add(box(24, 0.12, 0.25), M.led, T(o.x, 4.52, o.z - 8.4));
  add(box(24, 0.12, 0.25), M.led, T(o.x, 4.52, o.z + 8.4));
  for (let i = 0; i < 40; i++) add(box(0.08, 0.1, 9), M.wood, T(o.x - 9.75 + i * 0.5, 4.5, o.z + 1.5));
  // fireplace wall on the back wall (stone panel, long fire slot)
  add(box(7, 4.6, 0.25), M.stone, T(o.x - 6, 2.3, o.z + 8.75), { cast: true });
  add(box(4.2, 0.45, 0.2), M.granite, T(o.x - 6, 0.9, o.z + 8.62));
  const fire = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 0.35), new THREE.MeshBasicMaterial({ map: fireTexture(), color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  fire.position.set(o.x - 6, 0.9, o.z + 8.5); fire.rotation.y = Math.PI; S.add(fire);
  mission.onUpdate(() => { fire.material.map.offset.x = (mission.time * 0.21) % 1; fire.material.opacity = 0.8 + Math.sin(mission.time * 9) * 0.1; });
  pool.add(new THREE.Vector3(o.x - 6, 1.2, o.z + 7.6), { color: 0xff8a40, intensity: 9, distance: 8, decay: 1.6, flicker: 0.35 });
  // art: two canvases + a sculpture on a plinth
  for (const [x, w, h, seed] of [[o.x + 1.5, 3.2, 2.0, 1], [o.x + 6.2, 1.6, 2.2, 2]]) {
    const art = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: artTexture(seed), roughness: 0.8 }));
    art.position.set(x, 2.3, o.z + 8.83); art.rotation.y = Math.PI; S.add(art);
    add(box(w + 0.08, h + 0.08, 0.04), M.steel, T(x, 2.3, o.z + 8.86));
  }
  add(box(0.6, 1.0, 0.6), M.white, T(o.x + 10.8, 0.5, o.z + 7.8), { cast: true });
  add(new THREE.TorusKnotGeometry(0.25, 0.07, 80, 10, 2, 3), M.brushed, T(o.x + 10.8, 1.38, o.z + 7.8), { cast: true });
  world.addBox(o.x + 10.8, 0, o.z + 7.8, 0.6, 1.0, 0.6, 'prop');
  // armchairs + side tables + arc lamp + plants
  for (const [x, z, r] of [[o.x - 6.2, o.z - 0.2, 1.3], [o.x + 1.6, o.z - 0.6, -1.1]]) {
    const m = T(x, 0, z, r);
    add(superEllipsoid(0.45, 0.2, 0.42, 0.3, 0.4, 12, 8), M.leather, m.clone().multiply(T(0, 0.38, 0)), { cast: true });
    add(superEllipsoid(0.45, 0.32, 0.12, 0.3, 0.4, 12, 8), M.leather, m.clone().multiply(T(0, 0.72, 0.34, 0, -0.15)), { cast: true });
    for (const s of [-1, 1]) add(superEllipsoid(0.08, 0.16, 0.38, 0.3, 0.4, 8, 6), M.leather, m.clone().multiply(T(s * 0.44, 0.56, 0)));
    world.addBox(x, 0, z, 1.0, 0.8, 1.0, 'prop');
  }
  for (const [x, z] of [[o.x - 5.2, o.z + 2.2], [o.x + 0.9, o.z + 2.2]]) {
    add(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 20), M.granite, T(x, 0.55, z));
    add(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 8), M.brushed, T(x, 0.275, z));
  }
  {
    const x = o.x - 4.8, z = o.z + 3.2;
    add(new THREE.CylinderGeometry(0.22, 0.25, 0.06, 16), M.granite, T(x, 0.03, z));
    const arc = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(x, 0.05, z), new THREE.Vector3(x, 1.6, z - 0.2), new THREE.Vector3(x + 0.6, 2.2, z - 1.2), new THREE.Vector3(x + 1.1, 2.0, z - 2.2)]), 24, 0.025, 6);
    add(arc, M.brushed, new THREE.Matrix4());
    add(new THREE.SphereGeometry(0.26, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.brushed, T(x + 1.1, 1.85, z - 2.2, 0, Math.PI));
    add(new THREE.CircleGeometry(0.22, 14).rotateX(Math.PI / 2), M.led, T(x + 1.1, 1.85, z - 2.2));
  }
  const veg = vegetationMaterial();
  const plantG = bushGeometry(31, { size: 0.55, color: 0x2f5a26 });
  for (const [x, z] of [[o.x - 12, o.z + 8], [o.x + 11, o.z - 8.2], [o.x - 7.5, o.z - 8.2], [o.x + 4, o.z + 8.2]]) {
    add(lathe([[0, 0], [0.32, 0], [0.38, 0.6], [0.36, 0.62], [0, 0.55]], 16), M.white, T(x, 0, z), { cast: true });
    B.add(plantG, veg, T(x, 0.55, z, rng() * 6, 0, 0, 1.3), { cast: true });
    world.addBox(x, 0, z, 0.8, 1.2, 0.8, 'prop');
  }
  // bookshelf wall unit on the east wall (between the glass and the bar)
  {
    const x = o.x + 12.75, z0 = o.z - 8.6, z1 = o.z - 6.0;
    add(box(0.4, 3.4, z1 - z0), M.wood, T(x - 0.05, 1.7, (z0 + z1) / 2), { cast: true });
    for (let k = 0; k < 6; k++) {
      add(box(0.36, 0.03, z1 - z0 - 0.1), M.steel, T(x - 0.25, 0.2 + k * 0.55, (z0 + z1) / 2));
      let zz = z0 + 0.1;
      while (zz < z1 - 0.2) {
        const w = 0.04 + rng() * 0.05, h = 0.22 + rng() * 0.18;
        add(box(0.22, h, w), bookMat(Math.floor(rng() * 6)), T(x - 0.3, 0.22 + k * 0.55 + h / 2, zz + w / 2, 0, 0, 0));
        zz += w + 0.005 + (rng() < 0.08 ? 0.25 : 0);
      }
    }
    world.addBox(x - 0.1, 0, (z0 + z1) / 2, 0.5, 3.4, z1 - z0, 'prop');
  }
  // the study: glass-walled corner office (west front corner)
  {
    const x0 = o.x - 12.85, x1 = o.x - 6.6, z0 = o.z - 8.85, z1 = o.z - 3.2;
    const gl = M.glass;
    const pane = (x, z, w, ry) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(w, 2.9), gl); p.position.set(x, 1.45, z); p.rotation.y = ry; S.add(p); };
    pane(x1, (z0 + z1) / 2 - 0.6, z1 - z0 - 1.2, Math.PI / 2);
    pane((x0 + x1) / 2, z1, x1 - x0, 0);
    add(box(0.05, 0.05, z1 - z0), M.steel, T(x1, 2.92, (z0 + z1) / 2));
    add(box(x1 - x0, 0.05, 0.05), M.steel, T((x0 + x1) / 2, 2.92, z1));
    world.addBox(x1, 0, (z0 + z1) / 2 - 0.6, 0.1, 2.9, z1 - z0 - 1.2, 'glass');
    world.addBox((x0 + x1) / 2, 0, z1, x1 - x0, 2.9, 0.1, 'glass');
    // desk, monitors, chair, shelves, lamp
    const dx = (x0 + x1) / 2 - 0.4, dz = z0 + 2.4;
    add(box(2.6, 0.07, 1.0), M.wood, T(dx, 0.76, dz), { cast: true });
    for (const s of [-1, 1]) add(box(0.06, 0.74, 0.9), M.steel, T(dx + s * 1.2, 0.37, dz));
    world.addBox(dx, 0, dz, 2.6, 0.8, 1.0, 'prop');
    for (const [k, kind] of [[-0.75, 'graph'], [0, 'code'], [0.75, 'reactor']]) {
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.4), new THREE.MeshBasicMaterial({ map: screenTex(kind), toneMapped: false }));
      scr.position.set(dx + k, 1.12, dz + 0.32 - Math.abs(k) * 0.12); scr.rotation.y = Math.PI - k * 0.35; S.add(scr);
      add(box(0.7, 0.44, 0.03), M.steel, T(dx + k, 1.12, dz + 0.34 - Math.abs(k) * 0.12, -k * 0.35));
      add(box(0.04, 0.3, 0.04), M.steel, T(dx + k, 0.93, dz + 0.38 - Math.abs(k) * 0.12));
    }
    add(box(0.5, 0.02, 0.18), M.steel, T(dx, 0.8, dz - 0.15));
    const cm = T(dx, 0, dz - 0.9, 0.2);
    add(superEllipsoid(0.28, 0.06, 0.28, 0.4, 0.4, 10, 6), M.fabricDark, cm.clone().multiply(T(0, 0.48, 0)), { cast: true });
    add(superEllipsoid(0.26, 0.34, 0.06, 0.4, 0.4, 10, 6), M.fabricDark, cm.clone().multiply(T(0, 0.88, -0.26, 0, 0.1)), { cast: true });
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8), M.brushed, cm.clone().multiply(T(0, 0.22, 0)));
    add(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 5), M.brushed, cm.clone().multiply(T(0, 0.03, 0)));
    for (let k = 0; k < 4; k++) {
      add(box(0.32, 0.03, 4.4), M.wood, T(x0 + 0.2, 0.6 + k * 0.6, (z0 + z1) / 2 + 0.3));
      for (let b = 0; b < 14; b++) if (rng() < 0.75) add(box(0.22, 0.24 + rng() * 0.12, 0.06), bookMat(Math.floor(rng() * 6)), T(x0 + 0.22, 0.75 + k * 0.6, (z0 + z1) / 2 - 1.8 + b * 0.32 + rng() * 0.05));
    }
    world.addBox(x0 + 0.2, 0, (z0 + z1) / 2 + 0.3, 0.4, 2.6, 4.4, 'prop');
    pool.add(new THREE.Vector3(dx, 2.2, dz - 0.4), { color: 0xffe2c0, intensity: 6, distance: 7, decay: 1.6 });
  }
  B.build(S, { name: 'livingDressing' });
}

// ---------------------------------------------------------------------------
// Lab: work zones, garage + lift, servers, holo panels, structure
// ---------------------------------------------------------------------------
export function dressLab(mission, { S, world, o, M, Q, holoMaterial, sportsCar }) {
  const B = new Batch();
  const add = (g, m, t, op = {}) => B.add(g, m, t, { cast: false, ...op });
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const rng = makeRng(31);
  const red = new THREE.MeshStandardMaterial({ color: 0xc03020 }), blue = new THREE.MeshStandardMaterial({ color: 0x2a5aa0, roughness: 0.5, metalness: 0.5 });
  const chestM = new THREE.MeshStandardMaterial({ color: 0xa01818, roughness: 0.4, metalness: 0.5 }), tire = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const bin = new THREE.MeshStandardMaterial({ color: 0x3a4048 }), amber = new THREE.MeshBasicMaterial({ color: 0xffb020 }), yellow = new THREE.MeshStandardMaterial({ color: 0xd8a020 }), cyan = new THREE.MeshBasicMaterial({ color: 0x8fe4ff });
  // floor markings: safety lines, bay grid, hazard ring around the test pad
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(29.6, 21.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: labFloorTexture(), transparent: true, depthWrite: false, opacity: 0.9 }));
  fl.position.set(o.x, 0.006, o.z); fl.renderOrder = 1; S.add(fl);
  // ceiling I-beams + cable tray
  for (let i = -3; i <= 3; i++) {
    const x = o.x + i * 4.6;
    add(box(0.3, 0.45, 22), M.steel, T(x, 4.95, o.z), { cast: true });
    add(box(0.05, 0.45, 22), M.brushed, T(x, 4.95, o.z));
  }
  add(box(29, 0.08, 0.5), M.brushed, T(o.x, 4.55, o.z - 9.6));
  for (let i = 0; i < 12; i++) add(new THREE.CylinderGeometry(0.03, 0.03, 29, 6).rotateZ(Math.PI / 2), i % 3 ? M.steel : red, T(o.x, 4.6, o.z - 9.8 + i * 0.04));
  // garage corner: two-post lift with a car up on it, tool chests, tire rack
  {
    const lx = o.x + 11, lz = o.z + 7.2;
    for (const s of [-1, 1]) {
      add(box(0.35, 4.0, 0.35), blue, T(lx + s * 1.7, 2.0, lz), { cast: true });
      add(box(0.9, 0.1, 0.18), M.steel, T(lx + s * 1.2, 1.75, lz - 0.6, 0, 0, 0));
      add(box(0.9, 0.1, 0.18), M.steel, T(lx + s * 1.2, 1.75, lz + 0.6));
      world.addBox(lx + s * 1.7, 0, lz, 0.4, 4, 0.4, 'prop');
    }
    add(box(3.8, 0.25, 0.25), M.steel, T(lx, 4.0, lz));
    const car = sportsCar(0x2a2c30);
    car.position.set(lx, 1.8, lz); car.rotation.y = Math.PI / 2;
    S.add(car);
    for (let i = 0; i < 3; i++) {
      const x = o.x + 14.3, z = o.z + 1 + i * 1.3;
      add(box(0.7, 1.05, 1.2), chestM, T(x, 0.55, z), { cast: true });
      for (let k = 0; k < 5; k++) add(box(0.02, 0.012, 1.0), M.brushed, T(x - 0.36, 0.25 + k * 0.17, z));
      world.addBox(x, 0, z, 0.7, 1.1, 1.2, 'prop');
    }
    for (let i = 0; i < 4; i++) add(new THREE.TorusGeometry(0.33, 0.12, 8, 18), tire, T(o.x + 14.3, 1.6, o.z - 0.2 + i * 0.32, Math.PI / 2));
    // hangar door on the east wall (sectional panels on rails)
    for (let k = 0; k < 7; k++) add(box(0.12, 0.62, 8.6), M.brushed, T(o.x + 14.8, 0.33 + k * 0.65, o.z + 5.2), { cast: false });
    for (const s of [-1, 1]) add(box(0.15, 4.8, 0.15), M.steel, T(o.x + 14.75, 2.4, o.z + 5.2 + s * 4.4));
    add(box(0.1, 0.2, 0.9), amber, T(o.x + 14.7, 4.9, o.z + 5.2));
  }
  // west wall: server racks with blinking LEDs, parts shelving
  const ledTex = ledTexture();
  for (let i = 0; i < 3; i++) {
    const x = o.x - 14.4, z = o.z - 10.2 + i * 0.75;
    add(box(1.0, 2.2, 0.7), M.steel, T(x + 0.35, 1.1, z), { cast: true });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 2.0), new THREE.MeshBasicMaterial({ map: ledTex, toneMapped: false }));
    face.position.set(x + 0.86, 1.1, z); face.rotation.y = Math.PI / 2; S.add(face);
    world.addBox(x + 0.35, 0, z, 1.0, 2.2, 0.7, 'prop');
  }
  mission.onUpdate(() => { ledTex.offset.y = Math.floor(mission.time * 3) * 0.13; });
  // back wall shelving between the cars and the hangar corner
  for (let k = 0; k < 4; k++) {
    add(box(4.4, 0.04, 0.55), M.brushed, T(o.x + 4.5, 0.3 + k * 0.6, o.z + 10.5));
    for (let b = 0; b < 8; b++) if (rng() < 0.8) {
      const kind = rng();
      if (kind < 0.5) add(box(0.4, 0.3, 0.4), kind < 0.25 ? M.steel : bin, T(o.x + 2.6 + b * 0.52, 0.47 + k * 0.6, o.z + 10.5));
      else add(superEllipsoid(0.14, 0.12, 0.14, 0.5, 0.5, 8, 6), armorMat(), T(o.x + 2.6 + b * 0.52, 0.45 + k * 0.6, o.z + 10.5));
    }
  }
  for (const s of [-1, 1]) add(box(0.05, 2.4, 0.55), M.steel, T(o.x + 4.5 + s * 2.2, 1.2, o.z + 10.5));
  world.addBox(o.x + 4.5, 0, o.z + 10.5, 4.4, 2.4, 0.55, 'prop');
  // workbenches with armor parts under construction
  for (const [bx, bz, r] of [[o.x - 6, o.z + 1.2, 0], [o.x + 2.5, o.z + 6.2, 0]]) {
    const m = T(bx, 0, bz, r);
    add(box(2.6, 0.08, 1.0), M.brushed, m.clone().multiply(T(0, 0.92, 0)), { cast: true });
    add(box(2.5, 0.6, 0.9), M.steel, m.clone().multiply(T(0, 0.45, 0)), { cast: true });
    add(superEllipsoid(0.14, 0.17, 0.15, 0.4, 0.5, 14, 10), armorMat(), m.clone().multiply(T(-0.7, 1.12, 0, 0.6)));
    add(superEllipsoid(0.08, 0.2, 0.08, 0.4, 0.5, 10, 8), armorMat(), m.clone().multiply(T(0.1, 1.04, 0.1, 0, 0, 1.5)));
    add(new THREE.TorusGeometry(0.09, 0.02, 8, 20), cyan, m.clone().multiply(T(0.7, 0.98, -0.1, 0, Math.PI / 2)));
    add(box(0.3, 0.25, 0.25), M.steel, m.clone().multiply(T(1.0, 1.08, 0.25)));
    for (let k = 0; k < 8; k++) add(box(0.12, 0.015, 0.03), M.brushed, m.clone().multiply(T(-0.2 + rng() * 0.8, 0.965, -0.3 + rng() * 0.6, rng() * 3)));
    world.addBox(bx, 0, bz, r ? 1.0 : 2.6, 1.0, r ? 2.6 : 1.0, 'prop');
  }
  // floating holo panels above the terminals
  const hm = holoMaterial(0x5fd4ff, 0.35);
  for (const z of [-6, -2, 2]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.8), hm);
    p.position.set(o.x - 11.2, 2.75, o.z + z); p.rotation.y = Math.PI / 2 - 0.25; S.add(p);
  }
  mission.onUpdate(() => { hm.uniforms.uTime.value = mission.time; });
  // third robot arm base (static, parked) and cable reels
  add(lathe([[0.32, 0], [0.34, 0.1], [0.22, 0.2], [0.18, 0.6]], 18), M.steel, T(o.x + 6.5, 0, o.z + 1.5), { cast: true });
  for (const [x, z] of [[o.x - 13, o.z + 6], [o.x + 9, o.z - 10]]) add(new THREE.CylinderGeometry(0.45, 0.45, 0.35, 18).rotateX(Math.PI / 2), yellow, T(x, 0.45, z));
  void Q;
  B.build(S, { name: 'labDressing' });
}

// ---------------------------------------------------------------------------
// small textures
// ---------------------------------------------------------------------------
const _tc = {};
function bookMat(i) { return (_tc['b' + i] ||= new THREE.MeshStandardMaterial({ color: [0x7a2a1a, 0x1a3a5a, 0x2a4a2a, 0xc8b890, 0x2a2a2a, 0x8a6a2a][i], roughness: 0.8 })); }
function armorMat() { return (_tc.armor ||= new THREE.MeshStandardMaterial({ color: 0x9a1a12, metalness: 0.7, roughness: 0.3 })); }
function rugTexture(a, b) {
  const [c, g] = canvas2d(256, 192);
  g.fillStyle = a; g.fillRect(0, 0, 256, 192);
  g.strokeStyle = b; g.lineWidth = 3;
  for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(0, i * 24); g.bezierCurveTo(80, i * 24 + 20, 170, i * 24 - 20, 256, i * 24 + 6); g.stroke(); }
  for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.05})`; g.fillRect(Math.random() * 256, Math.random() * 192, 2, 2); }
  return tex(c, { repeat: false });
}
function artTexture(seed) {
  const [c, g] = canvas2d(256, 256);
  const rng = makeRng(seed * 19);
  g.fillStyle = seed % 2 ? '#e8e0d0' : '#1a1c24'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9; i++) {
    g.fillStyle = ['#c83a20', '#1a5a8a', '#e8b030', '#2a2a2a', '#d8d0c0'][Math.floor(rng() * 5)];
    g.globalAlpha = 0.85;
    if (rng() < 0.5) g.fillRect(rng() * 200, rng() * 200, 30 + rng() * 120, 10 + rng() * 80);
    else { g.beginPath(); g.arc(rng() * 256, rng() * 256, 20 + rng() * 60, 0, 7); g.fill(); }
  }
  g.globalAlpha = 1;
  return tex(c, { repeat: false });
}
function fireTexture() {
  const [c, g] = canvas2d(256, 32);
  for (let x = 0; x < 256; x += 2) {
    const h = 10 + Math.random() * 20;
    const gg = g.createLinearGradient(0, 32, 0, 32 - h);
    gg.addColorStop(0, 'rgba(255,200,80,1)'); gg.addColorStop(0.5, 'rgba(255,110,30,0.8)'); gg.addColorStop(1, 'rgba(120,20,0,0)');
    g.fillStyle = gg; g.fillRect(x, 32 - h, 3, h);
  }
  const t = tex(c); t.wrapS = THREE.RepeatWrapping;
  return t;
}
function screenTex(kind) {
  const [c, g] = canvas2d(256, 160);
  g.fillStyle = '#04121a'; g.fillRect(0, 0, 256, 160);
  g.strokeStyle = g.fillStyle = '#6fe3ff'; g.font = '10px monospace';
  if (kind === 'graph') { g.beginPath(); for (let x = 0; x < 256; x += 3) g.lineTo(x, 80 + Math.sin(x * 0.05) * 40 * Math.exp(-x / 220)); g.stroke(); }
  else if (kind === 'reactor') { g.beginPath(); g.arc(128, 80, 50, 0, 7); g.stroke(); g.beginPath(); g.arc(128, 80, 26, 0, 7); g.stroke(); }
  else for (let i = 0; i < 12; i++) g.fillText(['stark.os 4.1', 'arc.out 3.0e9', 'flight.stab ok', 'repulsor 72%', 'HUD init', '> run diag'][i % 6], 10, 14 + i * 12);
  return tex(c, { repeat: false });
}
function labFloorTexture() {
  const [c, g] = canvas2d(1024, 768);
  g.clearRect(0, 0, 1024, 768);
  const sx = 1024 / 29.6, sz = 768 / 21.6;
  const X = (x) => (x + 14.8) * sx, Z = (z) => (z + 10.8) * sz;
  g.strokeStyle = 'rgba(230,190,40,0.85)'; g.lineWidth = 6;
  g.strokeRect(X(-13.5), Z(-10), (27) * sx, 20 * sz);
  g.strokeStyle = 'rgba(200,210,220,0.18)'; g.lineWidth = 2;
  for (let x = -12; x <= 12; x += 3) { g.beginPath(); g.moveTo(X(x), Z(-10)); g.lineTo(X(x), Z(10)); g.stroke(); }
  // hazard ring around the test pad (x +10, z -4) and gantry box
  for (let a = 0; a < 24; a++) {
    g.strokeStyle = a % 2 ? 'rgba(20,20,20,0.9)' : 'rgba(240,200,40,0.9)'; g.lineWidth = 10;
    g.beginPath(); g.arc(X(10), Z(-4), 2.6 * sx, (a / 24) * Math.PI * 2, ((a + 1) / 24) * Math.PI * 2); g.stroke();
  }
  g.strokeStyle = 'rgba(111,227,255,0.6)'; g.lineWidth = 4; g.setLineDash([16, 10]);
  g.strokeRect(X(0.4), Z(-5.6), 3.2 * sx, 3.2 * sz);
  g.setLineDash([]);
  g.fillStyle = 'rgba(230,190,40,0.8)'; g.font = 'bold 40px Arial';
  g.fillText('BAY 1', X(-12.5), Z(-8.6)); g.fillText('TEST', X(8.6), Z(-0.2));
  const t = tex(c, { repeat: false });
  return t;
}
function ledTexture() {
  const [c, g] = canvas2d(64, 256);
  g.fillStyle = '#0a0c10'; g.fillRect(0, 0, 64, 256);
  for (let y = 0; y < 256; y += 8) {
    g.fillStyle = '#1a1e24'; g.fillRect(4, y + 1, 56, 6);
    for (let x = 0; x < 5; x++) if (Math.random() < 0.6) { g.fillStyle = Math.random() < 0.7 ? '#4fe0ff' : Math.random() < 0.5 ? '#40ff80' : '#ffb020'; g.fillRect(8 + x * 6, y + 3, 3, 2); }
  }
  const t = tex(c); t.repeat.set(1, 0.8);
  return t;
}
void fbm; void rockGeometry; void shrubGeometry; void softTexture;

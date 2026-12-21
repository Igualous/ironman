import * as THREE from 'three';
import { StoryWorld, pbr, worldBox, makeSky, bakeEnv, sunLight, setFog, mergeInto, M4s, fbm, terrainMesh } from '../../stage.js';
import { canvas2d, tex } from '../../../gfx.js';
import { Crowd, SPONSORS, TEAMS, signTexture, instances, MX, flat, glowMat, rng } from '../kit.js';
import { raceCar, sedan, consolidate } from '../vehicles.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// MONACO-STYLE STREET CIRCUIT (fictional "Grand Prix de la Riviera")
//
//   z ↑ south: harbour (yachts), quay with palms, grandstands, catch fence
//   track along X (13 m wide) from a tunnel under a hotel block (west) to a
//   hairpin climbing behind the buildings (east)
//   north: pit wall, pit lane, team garages with hospitality floor, then
//   rows of belle-époque facades stacked up the hillside, mountain behind
//
// Everything static merges per material / instances; spectators are one
// instanced crowd; lamp posts and the start gantry are whip anchors; the
// armco rails are electrifiable polylines; parked cars are breakables.
// ---------------------------------------------------------------------------
export const TRACK = { x0: -300, x1: 232, half: 6.5 };
export const ARENA = new THREE.Vector3(10, 0, 0);
export const CASE_POS = new THREE.Vector3(78, 0, -14);

export function groundAt(x, z) {
  if (z > 39) return -2.6;                       // harbour basin
  if (z < -44) return Math.min(70, (-44 - z) * 0.42 + Math.max(0, fbm(x * 0.01, z * 0.01, 3) - 0.5) * 6);
  return 0;
}

// --------------------------- textures ---------------------------
function facadeTexture(variant) {
  const S = 512;
  const [c, g] = canvas2d(S, S);
  const wall = ['#efe6d4', '#f2ead8', '#ebe0c8'][variant % 3];
  g.fillStyle = wall; g.fillRect(0, 0, S, S);
  // subtle render noise
  for (let i = 0; i < 2500; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.04})`; g.fillRect(Math.random() * S, Math.random() * S, 2, 2); }
  const bays = 4, floors = 4;
  const bw = S / bays, fh = S / floors;
  for (let f = 0; f < floors; f++) {
    // string course / cornice line
    g.fillStyle = 'rgba(120,100,80,0.35)'; g.fillRect(0, f * fh + fh - 6, S, 6);
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(0, f * fh + fh - 9, S, 3);
    for (let b = 0; b < bays; b++) {
      const x = b * bw + bw * 0.28, y = f * fh + fh * 0.18, w = bw * 0.44, h = fh * 0.62;
      // window surround
      g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(x - 6, y - 8, w + 12, h + 12);
      if (variant === 1) { g.beginPath(); g.arc(x + w / 2, y, w / 2 + 6, Math.PI, 0); g.fill(); }
      // glass with reflection gradient
      const gr = g.createLinearGradient(x, y, x + w, y + h);
      gr.addColorStop(0, '#2c3a48'); gr.addColorStop(0.5, '#5a7088'); gr.addColorStop(1, '#1c2630');
      g.fillStyle = gr; g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(x + w / 2 - 1, y, 2, h); g.fillRect(x, y + h * 0.35, w, 2);
      // shutters (open, either side) in green / grey-blue
      const sh = variant === 2 ? '#5a6e7a' : '#4f6a48';
      if ((b + f + variant) % 5 !== 0) {
        g.fillStyle = sh; g.fillRect(x - 6 - w * 0.42, y - 2, w * 0.4, h + 4); g.fillRect(x + w + 6, y - 2, w * 0.4, h + 4);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        for (let k = 0; k < 10; k++) { g.fillRect(x - 6 - w * 0.42, y + k * h / 10, w * 0.4, 1.5); g.fillRect(x + w + 6, y + k * h / 10, w * 0.4, 1.5); }
      }
      // balcony railing silhouette on the lower half
      g.strokeStyle = 'rgba(30,30,30,0.85)'; g.lineWidth = 2;
      g.strokeRect(x - 10, y + h * 0.62, w + 20, h * 0.38);
      for (let k = 0; k < 9; k++) { g.beginPath(); g.moveTo(x - 10 + k * (w + 20) / 8, y + h * 0.62); g.lineTo(x - 10 + k * (w + 20) / 8, y + h); g.stroke(); }
    }
  }
  return tex(c);
}

function shopTexture() {
  const W = 1024, H = 128;
  const [c, g] = canvas2d(W, H);
  g.fillStyle = '#d8cdb6'; g.fillRect(0, 0, W, H);
  const names = ['BOUTIQUE LUNA', 'CAFÉ DU PORT', 'JOAILLERIE ARGENT', 'PÂTISSERIE', 'GALERIE NOVA', 'TRATTORIA', 'PARFUMS SOLEIL', 'BANQUE MARENNE'];
  for (let i = 0; i < 8; i++) {
    const x = i * 128;
    g.fillStyle = '#2a2420'; g.fillRect(x + 8, 30, 112, 98);
    const gr = g.createLinearGradient(x, 30, x + 128, 128); gr.addColorStop(0, '#f4e2b8'); gr.addColorStop(1, '#8a6a40');
    g.fillStyle = gr; g.fillRect(x + 14, 36, 100, 92);
    g.fillStyle = 'rgba(40,30,20,0.6)'; g.fillRect(x + 62, 36, 3, 92);
    g.fillStyle = '#1a1a1a'; g.fillRect(x + 8, 4, 112, 22);
    g.fillStyle = '#e8d090'; g.font = 'bold 12px Georgia'; g.textAlign = 'center'; g.fillText(names[i], x + 64, 19);
  }
  return tex(c);
}

function asphaltTexture() {
  const S = 512;
  const [c, g] = canvas2d(S, S);
  g.fillStyle = '#3a3b3d'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 26000; i++) { const v = 40 + Math.random() * 40; g.fillStyle = `rgb(${v},${v},${v + 2})`; g.fillRect(Math.random() * S, Math.random() * S, 1.5, 1.5); }
  // rubbered racing line
  g.fillStyle = 'rgba(10,10,10,0.25)'; g.fillRect(0, S * 0.42, S, S * 0.16);
  return tex(c);
}

function adAtlas() {
  const W = 1024, H = 1024;
  const [c, g] = canvas2d(W, H);
  const cols = [['#0a2a6a', '#ffffff'], ['#d8d8d8', '#b01010'], ['#101010', '#f0c020'], ['#0a6a4a', '#ffffff'], ['#c01818', '#ffffff'], ['#f0f0f0', '#1a3a8a'], ['#202a3a', '#8fd8ff'], ['#e07010', '#101010']];
  for (let i = 0; i < 8; i++) {
    g.fillStyle = cols[i][0]; g.fillRect(0, i * 128, W, 128);
    g.fillStyle = cols[i][1]; g.font = `bold ${i % 2 ? 'italic ' : ''}84px Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(SPONSORS[i] + '   ·   ' + SPONSORS[(i + 4) % SPONSORS.length], W / 2, i * 128 + 66);
  }
  return tex(c, { repeat: false });
}

function leafTexture() {
  const [c, g] = canvas2d(256, 64);
  g.clearRect(0, 0, 256, 64);
  g.strokeStyle = '#3a5a22'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 32); g.lineTo(256, 32); g.stroke();
  for (let i = 0; i < 40; i++) {
    const x = i * 6.4, L = 28 * Math.sin((i / 40) * Math.PI) + 4;
    g.strokeStyle = i % 2 ? '#4a7a2a' : '#2f5a1e'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 8, 32 - L); g.stroke();
    g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 8, 32 + L); g.stroke();
  }
  const t = tex(c, { repeat: false });
  return t;
}

function fenceTexture() {
  const [c, g] = canvas2d(128, 128);
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(190,195,200,1)'; g.lineWidth = 2;
  for (let i = -128; i < 256; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 128, 128); g.stroke(); g.beginPath(); g.moveTo(i + 128, 0); g.lineTo(i, 128); g.stroke(); }
  return tex(c);
}

function kerbTexture() {
  const [c, g] = canvas2d(256, 32);
  for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f0f0f0' : '#c81818'; g.fillRect(i * 32, 0, 32, 32); }
  return tex(c);
}

// ======================================================================
export function buildMonaco(mission, { crowdCap = 900 } = {}) {
  const S = mission.scene;
  const q = mission.story.quality.p;
  const world = new StoryWorld({ height: groundAt });
  mission.world = world;
  const R = rng(17);

  // ---------- sky / light ----------
  const sunDir = new THREE.Vector3(-0.45, 0.62, 0.55).normalize();
  const sky = makeSky({ zenith: 0x2f66b8, horizon: 0xcfe0f0, ground: 0x6a7a88, sunDir, sunColor: 0xfff2d8, haze: 1.2 });
  S.add(sky);
  S.environment = bakeEnv(mission.renderer, { sky });
  S.environmentIntensity = 0.75;
  const sun = sunLight(S, { dir: sunDir, color: 0xfff0dc, intensity: 3.0, range: 70, size: q.shadowSize });
  S.add(new THREE.HemisphereLight(0xbcd4f0, 0x8a7a66, 0.55));
  S.fog = new THREE.FogExp2(0xc8d8e8, 0.0016);
  setFog({ heightK: 0.012, sunDir, sunColor: new THREE.Color(0xfff0d0) });
  mission.onUpdate(() => { const cp = mission.camera.position; sun.follow(_f.set(cp.x, 0, cp.z)); });

  // ---------- ground: concrete run-off, quay, track ----------
  const concrete = pbr('concrete', { scale: 5, color: 0xb8b4ac });
  const pave = pbr('concrete', { scale: 2, color: 0xc8b8a0, seed: 3 });
  const ground = new THREE.Mesh(worldBox(640, 0.4, 84), concrete);
  ground.position.set(-30, -0.2, 0); ground.receiveShadow = true; S.add(ground);
  const quay = new THREE.Mesh(worldBox(640, 0.4, 10), pave); quay.position.set(-30, -0.18, 34); quay.receiveShadow = true; S.add(quay);
  const quayWall = new THREE.Mesh(worldBox(640, 3, 1), pbr('rock', { scale: 3, color: 0xb0a890 })); quayWall.position.set(-30, -1.5, 39.4); S.add(quayWall);
  const asp = asphaltTexture(); asp.repeat.set(1 / 12, 1 / 12);
  const asphalt = new THREE.MeshStandardMaterial({ map: asp, roughness: 0.82, metalness: 0 });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(TRACK.x1 - TRACK.x0, 13).rotateX(-Math.PI / 2), asphalt);
  { const uv = road.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (TRACK.x1 - TRACK.x0), uv.getY(i) * 13); }
  road.position.set((TRACK.x0 + TRACK.x1) / 2, 0.02, 0); road.receiveShadow = true; S.add(road);
  const pitLane = new THREE.Mesh(new THREE.PlaneGeometry(190, 11).rotateX(-Math.PI / 2), asphalt);
  { const uv = pitLane.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 190, uv.getY(i) * 11); }
  pitLane.position.set(10, 0.021, -14); pitLane.receiveShadow = true; S.add(pitLane);
  // hairpin climbing east behind the buildings
  const hp = new THREE.Mesh(new THREE.RingGeometry(14, 27, 24, 1, Math.PI * 0.5, Math.PI).rotateX(-Math.PI / 2), asphalt);
  hp.position.set(TRACK.x1, 0.02, -20.5); S.add(hp);
  // painted lines, grid boxes, pit lane line
  const white = flat(0xf2f2f2, { rough: 0.6 });
  const lines = [];
  for (const z of [-6.2, 6.2]) lines.push({ geo: new THREE.PlaneGeometry(TRACK.x1 - TRACK.x0, 0.18).rotateX(-Math.PI / 2), matrix: M4s((TRACK.x0 + TRACK.x1) / 2, 0.03, z, 0, 1, 1, 1) });
  for (let i = 0; i < 10; i++) { const x = -60 - i * 8, z = i % 2 ? -2.6 : 2.6; lines.push({ geo: new THREE.PlaneGeometry(0.15, 1.8).rotateX(-Math.PI / 2), matrix: M4s(x, 0.03, z, 0, 1, 1, 1) }); lines.push({ geo: new THREE.PlaneGeometry(1.8, 0.15).rotateX(-Math.PI / 2), matrix: M4s(x - 0.9, 0.03, z, 0, 1, 1, 1) }); }
  lines.push({ geo: new THREE.PlaneGeometry(1.2, 13).rotateX(-Math.PI / 2), matrix: M4s(-40, 0.031, 0, 0, 1, 1, 1) });
  lines.push({ geo: new THREE.PlaneGeometry(190, 0.2).rotateX(-Math.PI / 2), matrix: M4s(10, 0.03, -12.5, 0, 1, 1, 1) });
  S.add(mergeInto(lines, white, { cast: false }));
  // chequered start line
  const [cc, cg] = canvas2d(64, 256); for (let y = 0; y < 16; y++) for (let x = 0; x < 4; x++) { cg.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4'; cg.fillRect(x * 16, y * 16, 16, 16); }
  const chk = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 13).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex(cc, { repeat: false }), roughness: 0.6 })); chk.position.set(-40, 0.033, 0); S.add(chk);
  // kerbs at the chicane / hairpin entry
  const kt = kerbTexture(); kt.repeat.set(1 / 4, 1);
  const kerbM = new THREE.MeshStandardMaterial({ map: kt, roughness: 0.6 });
  const kerbs = [];
  for (const [x0, z, L] of [[150, -6.0, 40], [182, 6.0, 30], [214, -6.0, 18]]) { const g = new THREE.BoxGeometry(L, 0.08, 0.9); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * L); kerbs.push({ geo: g, matrix: M4s(x0 + L / 2, 0.04, z, 0, 1, 1, 1) }); }
  S.add(mergeInto(kerbs, kerbM, { cast: false }));

  // ---------- harbour ----------
  const water = new THREE.Mesh(new THREE.PlaneGeometry(900, 300).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1c4a6a, roughness: 0.08, metalness: 0.5 }));
  water.position.set(-30, -0.7, 190); S.add(water);
  const hullG = (() => { const g = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55); g.scale(2.4, 2.2, 9); return g; })();
  const cabG = new THREE.BoxGeometry(3, 1.6, 7);
  const yH = [], yC = [];
  for (let i = 0; i < 26; i++) {
    const x = -260 + i * 19 + R() * 6, z = 52 + (i % 3) * 22 + R() * 6, s = 0.8 + R() * 0.9, ry = (R() - 0.5) * 0.4;
    yH.push(MX(x, -0.2, z, ry, s, s, s)); yC.push(MX(x, 1.0 * s, z + 0.5 * s, ry, s, s, s));
  }
  S.add(instances(hullG, flat(0xf4f4f2, { rough: 0.3, metal: 0.1 }), yH, { cast: false }));
  S.add(instances(cabG, flat(0x2a3440, { rough: 0.15, metal: 0.4 }), yC, { cast: false }));

  // ---------- armco barriers, tyre walls, ad boards, catch fence ----------
  const railM = pbr('steel', { scale: 2, color: 0xc8ccd0, metalness: 0.9, roughness: 0.35 });
  const rails = [];
  const railParts = [], postParts = [];
  const addRail = (x0, x1, z) => {
    const L = x1 - x0;
    for (const y of [0.45, 0.85]) railParts.push({ geo: worldBox(L, 0.3, 0.08), matrix: M4s(x0 + L / 2, y, z, 0, 1, 1, 1) });
    for (let x = x0; x <= x1; x += 4) postParts.push({ geo: worldBox(0.12, 1.0, 0.12), matrix: M4s(x, 0.5, z + Math.sign(z) * 0.12, 0, 1, 1, 1) });
    world.addBox((x0 + x1) / 2, 0, z, L, 1.05, 0.4, 'barrier');
    const pts = []; for (let x = x0; x <= x1 + 0.01; x += 8) pts.push(new THREE.Vector3(Math.min(x, x1), 0.85, z));
    rails.push(pts);
  };
  addRail(-198, 232, 7.1);
  addRail(-198, 34, -7.4); addRail(46, 232, -7.4);   // gap = pit wall opening
  S.add(mergeInto(railParts, railM, { cast: false }));
  S.add(mergeInto(postParts, flat(0x6a6e72, { metal: 0.8, rough: 0.5 }), { cast: false }));
  // ad boards on the south rail (atlas rows)
  const atlas = adAtlas();
  const adM = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.5 });
  const ads = [];
  for (let x = -190; x < 228; x += 7) {
    const row = Math.floor(R() * 8);
    const g = new THREE.PlaneGeometry(6.8, 0.75);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / 8);
    ads.push({ geo: g, matrix: MX(x + 3.5, 0.62, 6.98, Math.PI) });
  }
  for (let x = -190; x < 228; x += 7) {
    if (x > 30 && x < 46) continue;
    const row = Math.floor(R() * 8);
    const g = new THREE.PlaneGeometry(6.8, 0.75);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - (row + 1 - uv.getY(i)) / 8);
    ads.push({ geo: g, matrix: MX(x + 3.5, 0.62, -7.28, 0) });
  }
  S.add(mergeInto(ads, adM, { cast: false }));
  // tyre walls (red/white bands) at the run-offs
  const tyreG = new THREE.TorusGeometry(0.32, 0.14, 6, 12).rotateX(Math.PI / 2);
  const tyres = [], tyresW = [];
  for (const [x0, z, n] of [[140, 7.6, 24], [205, -7.9, 18], [-196, 7.6, 10]]) {
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) (k % 2 ? tyresW : tyres).push(MX(x0 + i * 0.85, 0.14 + k * 0.27, z));
    world.addBox(x0 + n * 0.42, 0, z, n * 0.85, 1.1, 0.9, 'barrier');
  }
  S.add(instances(tyreG, flat(0x161616, { rough: 0.9 }), tyres, { cast: false }));
  S.add(instances(tyreG, flat(0xd8d8d8, { rough: 0.8 }), tyresW, { cast: false }));
  // catch fence (south) + posts
  const ft = fenceTexture(); ft.repeat.set(1 / 1.2, 1 / 1.2);
  const fenceM = new THREE.MeshStandardMaterial({ map: ft, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.4, metalness: 0.8 });
  const fence = new THREE.Mesh(new THREE.PlaneGeometry(430, 3.4), fenceM);
  { const uv = fence.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 430, uv.getY(i) * 3.4); }
  fence.position.set(17, 2.7, 7.6); S.add(fence);
  const fposts = [];
  for (let x = -195; x <= 230; x += 6) fposts.push(MX(x, 2.2, 7.6, 0, 1, 1, 1, 0.12, 0));
  S.add(instances(new THREE.BoxGeometry(0.12, 4.4, 0.12), flat(0x8a8e92, { metal: 0.8, rough: 0.4 }), fposts, { cast: false }));

  // ---------- grandstands with roof + crowd ----------
  const standM = pbr('concrete', { scale: 3, color: 0xa8aab0 });
  const seatM = flat(0x1e4e8a, { rough: 0.7 });
  const standParts = [], seatParts = [], roofParts = [], colParts = [];
  const crowd = new Crowd(S, crowdCap, { shadow: false });
  mission.crowd = crowd;
  const stands = [[-150, -30], [-10, 26], [58, 140]];
  let seats = [];
  for (const [xa, xb] of stands) {
    const L = xb - xa, cx = (xa + xb) / 2;
    for (let r = 0; r < 11; r++) {
      const y = 0.6 + r * 0.48, z = 10.4 + r * 0.82;
      standParts.push({ geo: worldBox(L, y, 0.82), matrix: M4s(cx, y / 2, z, 0, 1, 1, 1) });
      seatParts.push({ geo: worldBox(L, 0.12, 0.36), matrix: M4s(cx, y + 0.06, z + 0.12, 0, 1, 1, 1) });
      for (let x = xa + 0.4; x < xb - 0.3; x += 0.62) seats.push([x, y + 0.02, z + 0.1]);
    }
    standParts.push({ geo: worldBox(L, 8.5, 0.5), matrix: M4s(cx, 4.25, 19.7, 0, 1, 1, 1) });
    roofParts.push({ geo: worldBox(L + 2, 0.3, 11), matrix: MX(cx, 10.2, 15.2, 0, 1, 1, 1, -0.06) });
    for (let x = xa; x <= xb; x += 10) colParts.push({ geo: worldBox(0.3, 10, 0.3), matrix: M4s(x, 5, 19.4, 0, 1, 1, 1) });
    world.addBox(cx, 0, 15, L, 5.8, 9.5, 'building');
    // fascia banner
    const g = new THREE.PlaneGeometry(L, 1.2); const row = Math.floor(R() * 8);
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (L / 40), 1 - (row + 1 - uv.getY(i)) / 8);
    ads.length = 0;
    const fas = new THREE.Mesh(g, adM); fas.position.set(cx, 9.6, 9.6); fas.rotation.y = Math.PI; S.add(fas);
  }
  S.add(mergeInto(standParts, standM, { cast: false }));
  S.add(mergeInto(seatParts, seatM, { cast: false }));
  S.add(mergeInto(roofParts, flat(0xe8e8ea, { rough: 0.5, metal: 0.3 }), { cast: false }));
  S.add(mergeInto(colParts, flat(0x9a9ea4, { metal: 0.7, rough: 0.4 }), { cast: false }));
  // fill seats at random up to the crowd cap
  for (let i = seats.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [seats[i], seats[j]] = [seats[j], seats[i]]; }
  const standCrowd = [];
  for (const [x, y, z] of seats.slice(0, Math.floor(crowdCap * 0.8))) standCrowd.push(crowd.add(new THREE.Vector3(x, y, z), Math.PI, R() < 0.25 ? 5 : 4));
  // people on the quay / pit lane
  const quayCrowd = [];
  for (let i = 0; i < crowdCap * 0.2 && crowd.agents.length < crowdCap; i++) {
    const p = new THREE.Vector3(-180 + R() * 380, 0, 25 + R() * 12);
    quayCrowd.push(crowd.add(p, R() * 6.28, R() < 0.5 ? 0 : 2));
  }

  // ---------- pit wall, gantry, garages ----------
  const pitWall = []; const glassM = flat(0x88a0b0, { rough: 0.1, metal: 0.4, transparent: true, opacity: 0.35 });
  for (const [xa, xb] of [[-85, 34], [46, 105]]) { pitWall.push({ geo: worldBox(xb - xa, 1.1, 0.5), matrix: M4s((xa + xb) / 2, 0.55, -8.4, 0, 1, 1, 1) }); world.addBox((xa + xb) / 2, 0, -8.4, xb - xa, 1.1, 0.5, 'barrier'); }
  S.add(mergeInto(pitWall, pbr('concrete', { scale: 2, color: 0xe8e8e8 }), { cast: false }));
  // timing gantry over the pit straight (start lights) — whip anchor
  const gantryM = flat(0x2a2e34, { metal: 0.8, rough: 0.4 });
  const gant = [];
  for (const z of [-8.6, 8.2]) gant.push({ geo: worldBox(0.6, 9, 0.6), matrix: M4s(-40, 4.5, z, 0, 1, 1, 1) });
  gant.push({ geo: worldBox(1.2, 1.4, 17.4), matrix: M4s(-40, 9.4, -0.2, 0, 1, 1, 1) });
  S.add(mergeInto(gant, gantryM, { cast: false }));
  world.addBox(-40, 0, -8.6, 0.6, 9, 0.6, 'pole'); world.addBox(-40, 0, 8.2, 0.6, 9, 0.6, 'pole');
  const lightsBoard = new THREE.Mesh(new THREE.PlaneGeometry(4, 0.8), new THREE.MeshBasicMaterial({ map: signTexture('● ● ● ● ●', { w: 256, h: 64, bg: '#111', fg: '#ff2a20' }), toneMapped: false }));
  lightsBoard.position.set(-40.62, 9.4, 0); lightsBoard.rotation.y = -Math.PI / 2; S.add(lightsBoard);
  // garages
  const garM = pbr('concrete', { scale: 3, color: 0xdedcd8 });
  const garParts = [], darkParts = [];
  mission.parked = [];
  TEAMS.forEach((t, i) => {
    const x = -62 + i * 26;
    garParts.push({ geo: worldBox(26, 4.2, 0.5), matrix: M4s(x, 6.1 + 2.1, -20.2, 0, 1, 1, 1) });
    for (const s of [-1, 1]) garParts.push({ geo: worldBox(1.2, 4, 12), matrix: M4s(x + s * 12.4, 2, -26, 0, 1, 1, 1) });
    darkParts.push({ geo: worldBox(23.6, 4, 0.3), matrix: M4s(x, 2, -31.6, 0, 1, 1, 1) });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(23, 3.6), flat(t.color, { rough: 0.6 })); back.position.set(x, 2, -31.4); S.add(back);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(14, 1.4), new THREE.MeshBasicMaterial({ map: signTexture(t.name, { w: 1024, h: 102, bg: '#' + new THREE.Color(t.color).getHexString(), fg: '#' + new THREE.Color(t.accent).getHexString(), italic: true }), toneMapped: false }));
    sign.position.set(x, 4.9, -19.9); S.add(sign);
    // parked race car + tool trolleys inside
    const car = raceCar({ color: t.color, accent: t.accent, number: 3 + i * 2 });
    consolidate(car.root);   // never split: one mesh per material
    car.root.position.set(x - 4, 0, -26); car.root.rotation.y = Math.PI; S.add(car.root);
    mission.parked.push({ v: car, pos: car.root.position.clone() });
  });
  garParts.push({ geo: worldBox(160, 0.4, 12.5), matrix: M4s(16, 4.2, -26, 0, 1, 1, 1) });
  garParts.push({ geo: worldBox(160, 0.4, 12.5), matrix: M4s(16, 10.2, -26, 0, 1, 1, 1) });
  S.add(mergeInto(garParts, garM, { cast: false }));
  S.add(mergeInto(darkParts, flat(0x1a1c20, { rough: 0.8 }), { cast: false }));
  const hosp = new THREE.Mesh(worldBox(160, 5.6, 0.2), glassM); hosp.position.set(16, 7.2, -20.1); S.add(hosp);
  world.addBox(16, 4.0, -26, 160, 6.4, 12.5, 'building');
  for (let i = 0; i <= 6; i++) world.addBox(-75 + i * 26, 0, -26, 1.2, 4, 12, 'building');
  world.addBox(16, 0, -32, 160, 4, 0.6, 'building');
  // tool trolleys / tyre racks in front of the garages (instanced)
  const troll = [], trollT = [];
  for (let i = 0; i < 18; i++) { const x = -70 + i * 9 + R() * 3; troll.push(MX(x, 0.5, -21.5 - R() * 2)); trollT.push(MX(x + 1.2, 0.3, -22, 0, 1, 1, 1, Math.PI / 2)); }
  S.add(instances(new THREE.BoxGeometry(0.9, 1, 0.6), flat(0xb01818, { rough: 0.4, metal: 0.3 }), troll, { cast: false }));
  S.add(instances(new THREE.TorusGeometry(0.3, 0.14, 6, 12), flat(0x141414, { rough: 0.9 }), trollT, { cast: false }));

  // ---------- street lamps (whip anchors) ----------
  const anchors = [];
  const poleM = flat(0x1e2226, { metal: 0.7, rough: 0.45 });
  const lampGlow = glowMat(0xfff0c8, 1.2);
  const poles = [];
  for (let x = -110; x <= 140; x += 25) {
    for (const z of [8.9, -9.3]) {
      if (z < 0 && x > 30 && x < 50) continue;
      const g = new THREE.Group();
      // shaft + arm share one material: a single mesh (one draw, one shadow draw); the group still topples as one
      const pole = mergeGeometries([
        new THREE.CylinderGeometry(0.09, 0.14, 7, 8).translate(0, 3.5, 0),
        new THREE.BoxGeometry(0.08, 0.08, 1.6).translate(0, 6.9, -Math.sign(z) * 0.7),
      ]);
      const shaft = new THREE.Mesh(pole, poleM); shaft.castShadow = true; g.add(shaft);
      // glow head: decorative, no shadow pass
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 6), lampGlow); head.position.set(0, 6.75, -Math.sign(z) * 1.45); g.add(head);
      g.position.set(x, 0, z); S.add(g);
      const box = world.addBox(x, 0, z, 0.35, 7, 0.35, 'pole');
      const an = { point: new THREE.Vector3(x, 5.6, z), g, box, pullAfter: 1 };
      an.onPull = (a) => topple(mission, a);
      anchors.push(an);
      poles.push(g);
    }
  }
  anchors.push({ point: new THREE.Vector3(-40, 8.6, -8.6), rail: [new THREE.Vector3(-40, 9.4, -8.6), new THREE.Vector3(-40, 9.4, 8.2)] });
  anchors.push({ point: new THREE.Vector3(-40, 8.6, 8.2), rail: [new THREE.Vector3(-40, 9.4, -8.6), new THREE.Vector3(-40, 9.4, 8.2)] });

  // ---------- buildings: belle-époque rows up the hillside ----------
  const facTex = [facadeTexture(0), facadeTexture(1), facadeTexture(2)];
  for (const t of facTex) t.repeat.set(1 / 12, 1 / 12);
  const colors = [0xf0e2c4, 0xe8b878, 0xe8b0a0, 0xf4f0e8, 0xeedc9c];
  const facMats = colors.map((c, i) => new THREE.MeshStandardMaterial({ map: facTex[i % 3], color: c, roughness: 0.85 }));
  const facLists = facMats.map(() => []);
  const shopT = shopTexture(); shopT.repeat.set(1 / 32, 1 / 4.5);
  const shopM = new THREE.MeshStandardMaterial({ map: shopT, roughness: 0.6 });
  const shopList = [], roofList = [], corniceList = [], balc = [], awn = [];
  const roofM = flat(0xa85a3a, { rough: 0.85 });
  const corM = flat(0xf4eee2, { rough: 0.7 });
  const awnCols = [0x2a5a3a, 0xa01e1e, 0x1e3a6a, 0xd8c8a0];
  const awnLists = awnCols.map(() => []);
  const building = (x, z, w, d, floors, face = 1, opts = {}) => {
    const y0 = groundAt(x, z + d / 2 * face) - (opts.bury ?? 0);
    const gH = 4.5, H = floors * 3;
    const ci = Math.floor(R() * facMats.length);
    if (!opts.noShop) shopList.push({ geo: worldBox(w, gH, d), matrix: M4s(x, y0 + gH / 2, z, 0, 1, 1, 1) });
    facLists[ci].push({ geo: worldBox(w, H, d), matrix: M4s(x, y0 + (opts.noShop ? 0 : gH) + H / 2, z, 0, 1, 1, 1) });
    const top = y0 + (opts.noShop ? 0 : gH) + H;
    corniceList.push({ geo: worldBox(w + 0.6, 0.5, d + 0.6), matrix: M4s(x, top + 0.25, z, 0, 1, 1, 1) });
    const rg = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4);
    roofList.push({ geo: rg, matrix: M4s(x, top + 0.5 + 1.6, z, 0, w, 3.2, d) });
    // balconies across the street face
    const fz = z + face * (d / 2 + 0.45);
    for (let f = 1; f < floors; f += 1) for (let b = 0; b < Math.floor(w / 3); b++) {
      if ((b + f) % 2) continue;
      balc.push(MX(x - w / 2 + 1.5 + b * 3, y0 + (opts.noShop ? 0 : gH) + f * 3 - 1.1, fz, 0));
    }
    if (!opts.noShop) for (let b = 0; b < Math.floor(w / 4); b++) awnLists[Math.floor(R() * 4)].push(MX(x - w / 2 + 2 + b * 4, y0 + 3.4, z + face * (d / 2 + 0.8), 0, 1, 1, 1, face * -0.35));
    world.addBox(x, y0, z, w, top - y0 + 0.5, d, 'building');
    return top;
  };
  // street front behind the garages (face south, +z)
  for (let x = -260; x < 240; x += 0) { const w = 14 + R() * 10; if (x > -90 && x < 110) { x = 110; continue; } building(x + w / 2, -42, w, 14, 5 + Math.floor(R() * 3), 1); x += w + 1.5; }
  for (let x = -90; x < 110; x += 0) { const w = 16 + R() * 10; building(x + w / 2, -44, w, 12, 6 + Math.floor(R() * 3), 1, { noShop: true }); x += w + 1; }
  // hillside rows
  for (const [zr, n] of [[-62, 26], [-84, 24], [-108, 22], [-134, 20]]) {
    for (let x = -300, k = 0; k < n; k++) { const w = 12 + R() * 12; building(x + w / 2, zr - R() * 4, w, 12, 4 + Math.floor(R() * 4), 1, { noShop: true, bury: 8 }); x += w + 2 + R() * 6; }
  }
  // the hotel over the tunnel (west) + grand casino-style hall (east, by the hairpin)
  const hotelTop = building(-250, 0, 60, 36, 7, 1, { noShop: true });
  const hotelSign = new THREE.Mesh(new THREE.PlaneGeometry(26, 3), new THREE.MeshBasicMaterial({ map: signTexture('HÔTEL BELLARIVE', { w: 1024, h: 118, bg: '#1a1410', fg: '#f0d890', font: 'bold', size: 0.6 }), toneMapped: false }));
  hotelSign.position.set(-250, hotelTop - 2.5, 18.1); S.add(hotelSign);
  const casino = new THREE.Group();
  const cM = pbr('plaster', { scale: 4, color: 0xf2e8d4 });
  const cb = new THREE.Mesh(worldBox(40, 14, 26), cM); cb.position.y = 7; casino.add(cb);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(7, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), flat(0x5a8a7a, { metal: 0.6, rough: 0.4 })); dome.position.y = 14; casino.add(dome);
  for (const s of [-1, 1]) { const tw = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.4, 20, 12), cM); tw.position.set(s * 18, 10, 11); casino.add(tw); const cap = new THREE.Mesh(new THREE.ConeGeometry(3, 5, 12), flat(0x5a8a7a, { metal: 0.6, rough: 0.4 })); cap.position.set(s * 18, 22.5, 11); casino.add(cap); }
  for (let i = 0; i < 8; i++) { const col = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.55, 9, 10), corM); col.position.set(-14 + i * 4, 4.5, 13.6); casino.add(col); }
  casino.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  casino.position.set(200, 0, -66); S.add(casino);
  world.addBox(200, 0, -66, 40, 14, 26, 'building');
  // tunnel: the road runs under the hotel; arched concrete shell, light strips
  const tunM = pbr('concrete', { scale: 3, color: 0x8a8a88 });
  const tun = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 80, 20, 1, true, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2), tunM);
  tun.geometry.scale(1, 0.75, 1); tun.position.set(-250, 0, 0); tun.material.side = THREE.DoubleSide; S.add(tun);
  const strips = [];
  for (let x = -288; x < -212; x += 4) strips.push({ geo: new THREE.BoxGeometry(2.2, 0.08, 0.2), matrix: M4s(x, 6.6, 0, 0, 1, 1, 1) });
  S.add(mergeInto(strips, glowMat(0xf0f4ff, 2.2), { cast: false }));
  const portal = new THREE.Mesh(worldBox(60, 14, 2), pbr('plaster', { scale: 4, color: 0xe8dcc4 })); portal.position.set(-250, 14, 0); S.add(portal);
  S.add(mergeInto(shopList, shopM, { cast: false }));
  facLists.forEach((l, i) => { if (l.length) S.add(mergeInto(l, facMats[i], { cast: false })); });
  S.add(mergeInto(roofList, roofM, { cast: false }));
  S.add(mergeInto(corniceList, corM, { cast: false }));
  // balconies: slab + railing
  S.add(instances(new THREE.BoxGeometry(2.2, 0.12, 0.9), corM, balc, { cast: false }));
  // railing as a double-sided plane: same silhouette, 2 tris instead of 12
  S.add(instances(new THREE.PlaneGeometry(2.2, 0.9), flat(0x1a1a1a, { metal: 0.7, rough: 0.5, side: THREE.DoubleSide }), balc.map((mx) => mx.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0.44))), { cast: false }));
  awnLists.forEach((l, i) => { if (l.length) S.add(instances(new THREE.BoxGeometry(3.6, 0.06, 1.8), flat(awnCols[i], { rough: 0.9 }), l, { cast: false })); });
  // café terrace by the quay: parasols + tables
  const paras = [], tables = [];
  for (let i = 0; i < 16; i++) { const x = -150 + i * 6.5, z = 30 + (i % 2) * 3; paras.push(MX(x, 2.4, z)); tables.push(MX(x, 0.38, z)); }
  S.add(instances(new THREE.ConeGeometry(1.6, 0.6, 10), flat(0xf0ece0, { rough: 0.9 }), paras, { cast: false }));
  S.add(instances(new THREE.CylinderGeometry(0.5, 0.5, 0.76, 10), flat(0xd8d0c0, { rough: 0.5 }), tables, { cast: false }));
  S.add(instances(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6), flat(0x303030), paras.map((m) => m.clone().multiply(new THREE.Matrix4().makeTranslation(0, -1.2, 0))), { cast: false }));

  // ---------- palms along the quay and the pit lane ----------
  const trunks = [], fronds = [];
  const leafM = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.8 });
  const frondG = new THREE.PlaneGeometry(4, 1).translate(2, 0, 0);
  const palm = (x, z) => {
    const h = 7 + R() * 4;
    trunks.push(MX(x, h / 2, z, 0, 1, h / 9, 1, (R() - 0.5) * 0.1, (R() - 0.5) * 0.1));
    for (let k = 0; k < 9; k++) fronds.push(MX(x, h, z, (k / 9) * Math.PI * 2 + R(), 1, 1, 1, 0, -0.45 - R() * 0.3));
  };
  for (let x = -190; x < 220; x += 14) palm(x + R() * 4, 33 + R() * 3);
  for (let x = -100; x < 110; x += 30) palm(x, -36);
  S.add(instances(new THREE.CylinderGeometry(0.18, 0.3, 9, 8), pbr('wood', { scale: 0.6, color: 0x8a7a60 }), trunks, { cast: false }));
  S.add(instances(frondG, leafM, fronds, { cast: false }));

  // ---------- distant mountain ----------
  const mt = terrainMesh((x, z) => 40 + fbm(x * 0.006, z * 0.006, 5) * 220 * Math.min(1, (-z - 150) / 200), { size: 1400, seg: 70, cx: 0, cz: -520, material: pbr('rock', { scale: 30, color: 0x9a9a88 }) });
  mt.receiveShadow = false; S.add(mt);
  // far hillside houses (instanced, cheap)
  const far = [];
  for (let i = 0; i < 220; i++) { const x = -500 + R() * 1000, z = -170 - R() * 160; const y = 30 + (-z - 150) * 0.3; far.push(MX(x, y, z, R() * 0.5, 8 + R() * 10, 6 + R() * 12, 8 + R() * 6)); }
  S.add(instances(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: facTex[0], color: 0xf0e4cc, roughness: 0.9 }), far, { cast: false }));

  // ---------- TV helicopter + camera towers + marshal flags ----------
  const heli = new THREE.Group();
  const hb = new THREE.Mesh(new THREE.SphereGeometry(1.4, 14, 10), flat(0xf0f0f0, { metal: 0.3, rough: 0.3 })); hb.scale.set(1, 0.9, 1.8); heli.add(hb);
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.3, 5, 8), flat(0xf0f0f0)); tail.rotation.x = Math.PI / 2; tail.position.z = 3.6; heli.add(tail);
  const rotor = new THREE.Mesh(new THREE.BoxGeometry(10, 0.05, 0.3), flat(0x222222)); rotor.position.y = 1.3; heli.add(rotor);
  const cam = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 6), flat(0x222222)); cam.position.set(0, -1.2, -1.6); heli.add(cam);
  S.add(heli);
  const flags = [];
  for (let x = -170; x < 220; x += 55) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 1.4), flat(0xf0f0f0, { rough: 0.6 })); post.position.set(x, 1.2, 8.6 + 0.8); S.add(post);
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.6).translate(0.45, 0, 0), flat(0xf0d020, { side: THREE.DoubleSide })); fl.position.set(x, 3.2, 9.4); S.add(fl); flags.push(fl);
  }
  mission.onUpdate((dt) => {
    const t = mission.time;
    heli.position.set(Math.sin(t * 0.08) * 120, 55 + Math.sin(t * 0.3) * 3, -10 + Math.cos(t * 0.08) * 40);
    heli.rotation.y = -t * 0.08 + Math.PI / 2;
    rotor.rotation.y += dt * 30;
    for (let i = 0; i < flags.length; i++) flags[i].rotation.y = Math.sin(t * 6 + i) * 0.4 + 0.4;
    crowd.update(dt);
  });

  return { world, sun, anchors, rails, crowd, standCrowd, quayCrowd, poles, heli };
}
const _f = new THREE.Vector3();

// a lamp post yanked by a whip: it topples toward the track and sparks
export function topple(mission, a) {
  if (a.dead) return;
  a.dead = true;
  mission.world.remove(a.box);
  const g = a.g;
  const axis = new THREE.Vector3(1, 0, 0).multiplyScalar(-Math.sign(g.position.z) || 1);
  const q0 = g.quaternion.clone();
  mission.sfx.thud(g.position, 1.2);
  mission.sched.tween(1.1, (t) => g.quaternion.copy(q0).premultiply(new THREE.Quaternion().setFromAxisAngle(axis, t * t * Math.PI / 2))).then(() => {
    const tip = g.position.clone().add(new THREE.Vector3(0, 0.3, -Math.sign(g.position.z) * 6.5));
    mission.fx.sparks(tip, new THREE.Color(1, 0.85, 0.5));
    mission.fx.dust?.(tip, 1.2);
    mission.audio.explosion?.(false, tip);
    mission.arcs?.crawl(tip, 3, { n: 6, life: 0.6, color: new THREE.Color(1, 0.9, 0.6) });
  }).catch(() => {});
}

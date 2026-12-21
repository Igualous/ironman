import * as THREE from 'three';
import { StoryWorld, pbr, worldBox, makeSky, bakeEnv, sunLight, setFog, practical, fbm, ridged, terrainMesh } from '../stage.js';
import { canvas2d, tex } from '../../gfx.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import { assemble } from '../actors/props.js';
import { makeRng } from '../../gfx.js';
import { desertGroundMaterial } from './desert.js';
import { detail, lightPool, scatter, instanceCuller, shrubGeometry, grassGeometry, vegetationMaterial, T as TK } from './kit.js';
import { mansionMaterials, buildMansionExterior, dressLiving, dressLab } from './mansion.js';

// ---------------------------------------------------------------------------
// Malibu sets (Missions 5 & 6):
//   press room   x ≈ -120  Stark Industries briefing hall
//   mansion      x ≈ 0     cliff-top living room, glass wall over the ocean
//   lab          x ≈ 80    basement workshop: holo table, terminals, robot
//                          arms, cars, fabrication bay, test area
//   coast        the open flight range below the cliff (M6)
// All share one StoryWorld; scripts teleport between sets with fades.
// ---------------------------------------------------------------------------
export const SETS = {
  press: new THREE.Vector3(-120, 0, 0),
  mansion: new THREE.Vector3(0, 0, 0),
  lab: new THREE.Vector3(80, 0, 0),
};

const T = (x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));

// hologram: fresnel rim + scanlines + flicker, additive blue
export function holoMaterial(color = 0x5fd4ff, opacity = 0.75) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity }, uReveal: { value: 1 } },
    vertexShader: `varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform float uOpacity; uniform float uReveal; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main(){
        float fr = pow(1.0 - abs(dot(normalize(vN), vV)), 2.0);
        float scan = 0.55 + 0.45 * step(0.5, fract(vW.y * 40.0 - uTime * 2.0));
        float flick = 0.9 + 0.1 * sin(uTime * 37.0);
        float band = smoothstep(0.0, 0.02, uReveal - fract(vW.y * 0.4 + 0.5) );
        float a = (0.12 + fr * 0.9) * scan * flick * uOpacity;
        if (uReveal < 1.0 && fract(vW.y * 0.4) > uReveal) discard;
        gl_FragColor = vec4(uColor * (0.6 + fr), a);
      }`,
  });
}
// swap every material in a model for the hologram material
export function holoize(root, mat) {
  root.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = false; o.receiveShadow = false; } });
  root.traverse((o) => { if (o.isLight) o.visible = false; });
  return root;
}

// procedurally drawn screen contents
export function screenTexture(kind = 'code', hue = '#6fe3ff') {
  const [c, g] = canvas2d(512, 320);
  g.fillStyle = '#03121c'; g.fillRect(0, 0, 512, 320);
  g.strokeStyle = hue; g.fillStyle = hue; g.globalAlpha = 0.85;
  g.font = '14px monospace';
  if (kind === 'code') {
    for (let i = 0; i < 18; i++) g.fillText(['ARC.output = 3.0e9 // J/s', 'repulsor.focus(0.72)', 'flight.stab.gyro[3] = ok', 'pd_core.temp: 41.2C', 'thrust_vec = solve(m, g)', 'HUD.overlay.init()', '// TODO: ice at altitude?'][i % 7], 16, 22 + i * 16);
  } else if (kind === 'reactor') {
    g.beginPath(); g.arc(256, 160, 110, 0, 7); g.stroke(); g.beginPath(); g.arc(256, 160, 60, 0, 7); g.stroke();
    for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2; g.strokeRect(256 + Math.cos(a) * 85 - 10, 160 + Math.sin(a) * 85 - 6, 20, 12); }
    g.fillText('ARC REACTOR · MK II CORE', 16, 300);
  } else if (kind === 'suit') {
    g.lineWidth = 2;
    g.beginPath(); g.ellipse(256, 50, 26, 30, 0, 0, 7); g.stroke();
    g.strokeRect(206, 84, 100, 110); g.strokeRect(160, 90, 36, 110); g.strokeRect(316, 90, 36, 110); g.strokeRect(212, 200, 38, 110); g.strokeRect(262, 200, 38, 110);
    g.beginPath(); g.arc(256, 130, 12, 0, 7); g.stroke();
    g.fillText('MARK II · FLIGHT FRAME', 16, 300);
  } else if (kind === 'graph') {
    g.lineWidth = 2; g.beginPath();
    for (let x = 0; x < 512; x += 4) g.lineTo(x, 160 + Math.sin(x * 0.04) * 60 * Math.exp(-x / 400) + (Math.random() - 0.5) * 10);
    g.stroke(); g.fillText('THRUST STABILITY', 16, 300);
  } else if (kind === 'news') {
    g.fillStyle = '#0a1a2a'; g.fillRect(0, 0, 512, 320);
    g.fillStyle = '#d02020'; g.fillRect(0, 250, 512, 40);
    g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif'; g.fillText('STARK INDUSTRIES HALTS WEAPONS PRODUCTION', 12, 278);
  }
  const t = tex(c, { repeat: false });
  return t;
}

function screen(kind, w = 1.1, h = 0.68) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: screenTexture(kind), toneMapped: false, transparent: true, opacity: 0.92, side: THREE.DoubleSide }));
  return m;
}

export function sportsCar(color = 0xb01818) {
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.6, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x111418, roughness: 0.05, metalness: 0.5 });
  const rub = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 1, roughness: 0.2 });
  const P = [
    [superEllipsoid(0.95, 0.32, 2.2, 0.35, 0.5, 24, 12), paint, T(0, 0.55, 0)],
    [superEllipsoid(0.72, 0.28, 1.0, 0.5, 0.6, 20, 10), glass, T(0, 0.88, 0.15)],
  ];
  for (const sx of [-0.85, 0.85]) for (const sz of [-1.35, 1.35]) {
    const tire = lathe([[0.2, -0.13], [0.34, -0.13], [0.36, 0], [0.34, 0.13], [0.2, 0.13]], 20); tire.rotateZ(Math.PI / 2);
    const r = lathe([[0, -0.1], [0.22, -0.1], [0.22, 0.12], [0, 0.12]], 16); r.rotateZ(Math.PI / 2);
    P.push([tire, rub, T(sx, 0.36, sz)], [r, rim, T(sx, 0.36, sz)]);
  }
  return assemble(P);
}

// two-segment robot arm on a base ("Dummy"), returns { root, joints }
export function robotArm() {
  const metal = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 1, roughness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.8, roughness: 0.5 });
  const root = new THREE.Group();
  root.add(assemble([[lathe([[0.3, 0], [0.32, 0.08], [0.2, 0.18], [0.16, 0.5]], 18), dark, T()]]));
  const j1 = new THREE.Group(); j1.position.y = 0.55; root.add(j1);
  j1.add(assemble([[superEllipsoid(0.14, 0.14, 0.14, 1, 1, 12, 8), dark, T()], [lathe([[0.06, 0], [0.06, 0.9]], 10), metal, T()]]));
  const j2 = new THREE.Group(); j2.position.y = 0.9; j1.add(j2);
  j2.add(assemble([[superEllipsoid(0.1, 0.1, 0.1, 1, 1, 10, 8), dark, T()], [lathe([[0.045, 0], [0.045, 0.7]], 10), metal, T()], [superEllipsoid(0.08, 0.05, 0.08, 0.5, 0.5, 8, 6), dark, T(0, 0.72, 0)]]));
  const claw = new THREE.Group(); claw.position.y = 0.75; j2.add(claw);
  for (const s of [-1, 1]) claw.add(assemble([[superEllipsoid(0.015, 0.09, 0.03, 0.5, 0.5, 6, 4), metal, T(s * 0.04, 0.07, 0)]]));
  return { root, j1, j2, claw };
}

// ===========================================================================
export function buildMalibu(mission, { coast = false } = {}) {
  const S = mission.scene;
  // terrain: cliff top plateau around the mansion, falling into the sea
  const cliffH = 30;
  const height = (x, z) => {
    // set floors are flat (handled by boxes); natural terrain elsewhere
    const coastLine = -40 + Math.sin(x * 0.01) * 30 + fbm(x * 0.004, 3.1, 3) * 60;
    const land = THREE.MathUtils.smoothstep(z, coastLine - 30, coastLine + 10);
    const hills = ridged(x * 0.004, z * 0.004, 4) * 120 * THREE.MathUtils.smoothstep(z, 150, 600);
    let h = -cliffH + 2 + land * (cliffH - 2 + fbm(x * 0.02, z * 0.02, 3) * 4) + hills - (1 - land) * 6;
    // carve flat pads under the sets so the terrain never pokes through floors
    for (const c of [SETS.mansion, SETS.lab, SETS.press]) {
      const d = Math.max(Math.abs(x - c.x) - 16, Math.abs(z - c.z) - 14, 0);
      h = Math.min(h, -1.2 + d * 0.6);
    }
    // pool terrace + garage forecourt (mansion exterior) sit on flat ground too
    for (const [x0, x1, z0, z1] of [[-42, -16, -14, 6], [14, 36, 0, 15]]) {
      const d = Math.max(x0 - x, x - x1, z0 - z, z - z1, 0);
      h = Math.min(h, -0.7 + d * 0.5);
    }
    return h;
  };
  const world = new StoryWorld({ height: (x, z) => Math.max(height(x, z), -31.5), water: (x, z) => height(x, z) < -30 });
  mission.world = world;
  const H = {};

  // ---------------- sky, sea, light ----------------
  const sunDir = new THREE.Vector3(-0.2, 0.18, -0.95).normalize();   // sunset over the ocean (-Z)
  const sky = makeSky({ zenith: 0x2a4c8a, horizon: 0xffb07a, ground: 0x203040, sunDir, sunColor: 0xffc080, haze: 1.8, sunSize: 0.9993 });
  S.add(sky);
  S.environment = bakeEnv(mission.renderer, { sky });
  S.environmentIntensity = 0.6;
  const sun = sunLight(S, { dir: sunDir, color: 0xffc896, intensity: 1.55, range: 40, center: SETS.mansion.clone(), size: mission.story.quality.p.shadowSize });
  H.sun = sun;
  S.add(new THREE.HemisphereLight(0x9ab8e0, 0x40342c, 0.42));
  S.fog = new THREE.FogExp2(0xd8a888, 0.0009);
  setFog({ heightK: 0.01, sunDir, sunColor: new THREE.Color(0xffb070) });
  // ocean
  const seaN = pbr('steel', { scale: 1 }).normalMap;
  seaN.repeat.set(80, 80);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshPhysicalMaterial({ color: 0x0c2a40, roughness: 0.08, metalness: 0.2, normalMap: seaN, normalScale: new THREE.Vector2(0.4, 0.4), clearcoat: 1 }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -31;
  S.add(sea);
  mission.onUpdate((dt) => { seaN.offset.x += dt * 0.004; seaN.offset.y += dt * 0.002; });
  const Q = detail(mission);
  const pool = lightPool(mission);
  // coastal chaparral ground: sandy soil, rock on the steep bluffs (shared desert shader)
  const terrain = terrainMesh(height, { size: 1400, seg: 180, cx: 0, cz: 300, material: desertGroundMaterial({ color: 0x86866a, rockTint: 0xb8b4b0 }) });
  {
    const g = terrain.geometry, n = g.attributes.normal, ao = new Float32Array(n.count);
    for (let i = 0; i < n.count; i++) ao[i] = 0.55 + 0.45 * THREE.MathUtils.smoothstep(n.getY(i), 0.5, 0.95);
    g.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  }
  S.add(terrain);
  // chaparral: sage scrub + dry grass on the gentle slopes of the headland
  {
    const rng = makeRng(5), shrubs = [], grass = [];
    const N = Math.round(5200 * Q.density * Q.density);
    for (let i = 0; i < N; i++) {
      const x = -320 + rng() * 640, z = -60 + rng() * 420;
      if (Math.abs(x) < 46 && z > -28 && z < 50) continue;
      if (Math.abs(x - SETS.lab.x) < 22 && Math.abs(z) < 19) continue;
      if (Math.abs(x - SETS.press.x) < 17 && Math.abs(z) < 16) continue;
      const h = height(x, z);
      if (h < -28.5) continue;
      const sl = Math.abs(height(x + 1.5, z) - h) + Math.abs(height(x, z + 1.5) - h);
      if (sl > 1.6) continue;
      (rng() < 0.55 ? shrubs : grass).push(TK(x, h - 0.1, z, rng() * 6, 0, 0, 0.7 + rng() * 0.9));
    }
    const veg = vegetationMaterial();
    const culls = [
      ...scatter(S, shrubGeometry(8, { leaf: 0x4f6236, size: 1.5, leafy: 0.8 }), veg, shrubs, { cell: 120, maxDist: 520 * Q.dist, name: 'chaparral' }),
      ...scatter(S, grassGeometry(3), veg, grass, { cell: 120, maxDist: 260 * Q.dist, name: 'chapGrass' }),
    ];
    instanceCuller(mission, culls);
  }
  // distant city glow (LA) on the horizon to the east
  const cityG = new THREE.Mesh(new THREE.PlaneGeometry(1200, 40), new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0.25, fog: false }));
  cityG.position.set(1400, 0, 200); cityG.rotation.y = -Math.PI / 2;
  S.add(cityG);

  const white = pbr('plaster', { color: 0xf0ece4, scale: 3 });
  const floorMat = new THREE.MeshPhysicalMaterial({ color: 0xd8d2c8, roughness: 0.12, metalness: 0, clearcoat: 0.6 });
  const darkFloor = new THREE.MeshPhysicalMaterial({ color: 0x1a1c20, roughness: 0.18, metalness: 0.3, clearcoat: 0.8 });
  const concrete = pbr('concrete', { scale: 3, color: 0xb8b8b4 });
  // (no transmission: it costs a second render of the whole scene every frame)
  const glass = new THREE.MeshStandardMaterial({ color: 0x9cbccc, roughness: 0.03, metalness: 0.5, transparent: true, opacity: 0.2, side: THREE.DoubleSide, envMapIntensity: 1.4, depthWrite: false });
  const wood = pbr('wood', { scale: 2 });
  const leather = new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.6 });
  const box = (mat, x, y, z, w, h, d, solid = true, parent = S) => {
    const m = new THREE.Mesh(worldBox(w, h, d), mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    if (solid) world.addBox(x, y, z, w, h, d, 'wall');
    return m;
  };

  const M = mansionMaterials();
  // ---------------- MANSION living room ----------------
  {
    const o = SETS.mansion;
    box(floorMat, o.x, -0.4, o.z, 26, 0.4, 18, false);
    world.addBox(o.x, -40, o.z, 26, 40, 18, 'ground');
    box(white, o.x, 4.6, o.z, 26, 0.3, 18, false);
    box(white, o.x, 0, o.z + 9, 26, 4.6, 0.3);                // back wall
    box(white, o.x - 13, 0, o.z, 0.3, 4.6, 18);                // side walls
    box(white, o.x + 13, 0, o.z - 3, 0.3, 4.6, 12);
    box(white, o.x + 13, 0, o.z + 7.5, 0.3, 4.6, 3);
    // glass wall over the ocean (z = -9) with mullions
    const gw = new THREE.Mesh(new THREE.PlaneGeometry(26, 4.6), glass);
    gw.position.set(o.x, 2.3, o.z - 9);
    S.add(gw);
    world.addBox(o.x, 0, o.z - 9, 26, 4.6, 0.2, 'glass');
    for (let i = 0; i <= 6; i++) box(new THREE.MeshStandardMaterial({ color: 0x30343a, metalness: 0.8, roughness: 0.3 }), o.x - 13 + i * 26 / 6, 0, o.z - 9, 0.12, 4.6, 0.12, false);
    // deck outside the glass
    box(wood, o.x, -0.45, o.z - 13, 26, 0.3, 8, false);
    world.addBox(o.x, -40, o.z - 13, 26, 39.85, 8, 'ground');
    // furniture: sectional sofa, coffee table, piano, bar, art
    const sofa = assemble([
      [superEllipsoid(2.2, 0.22, 0.5, 0.3, 0.4, 16, 8), leather, T(0, 0.35, 0)],
      [superEllipsoid(2.2, 0.35, 0.18, 0.3, 0.4, 16, 8), leather, T(0, 0.7, 0.42)],
      [superEllipsoid(0.5, 0.22, 1.4, 0.3, 0.4, 12, 8), leather, T(-1.9, 0.35, -0.9)],
    ]);
    sofa.position.set(o.x - 2, 0, o.z + 1); S.add(sofa); world.addBox(o.x - 2.6, 0, o.z + 0.6, 5, 0.8, 2.8, 'prop');
    box(new THREE.MeshPhysicalMaterial({ color: 0x111111, roughness: 0.1, clearcoat: 1 }), o.x - 2, 0, o.z - 1.3, 2.2, 0.4, 1.0);
    const piano = assemble([
      [superEllipsoid(0.8, 0.18, 1.1, 0.4, 0.7, 18, 8), new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.05, clearcoat: 1 }), T(0, 1.0, 0)],
      ...[[-0.6, -0.8], [0.6, -0.8], [0, 0.9]].map(([x, z]) => [lathe([[0.05, 0], [0.05, 0.85]], 8), new THREE.MeshStandardMaterial({ color: 0x050505 }), T(x, 0, z)]),
    ]);
    piano.position.set(o.x + 7, 0, o.z + 4); piano.rotation.y = 0.6; S.add(piano); world.addBox(o.x + 7, 0, o.z + 4, 2, 1.2, 2.4, 'prop');
    box(wood, o.x + 9, 0, o.z - 4, 3.6, 1.1, 0.8);       // bar
    // TV wall showing the news
    const tv = screen('news', 3.2, 1.8); tv.position.set(o.x - 12.8, 2.2, o.z + 2); tv.rotation.y = Math.PI / 2; S.add(tv);
    // door to the workshop stairs (east wall opening)
    H.stairs = new THREE.Vector3(o.x + 12.2, 0, o.z + 5);
    const door = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.6), new THREE.MeshStandardMaterial({ color: 0x20242a, metalness: 0.8, roughness: 0.3 }));
    door.position.set(o.x + 12.84, 1.3, o.z + 5); door.rotation.y = -Math.PI / 2; S.add(door);
    // warm interior lights
    for (const [x, z] of [[-6, 2], [2, 4], [8, -2]]) pool.add(new THREE.Vector3(o.x + x, 4.1, o.z + z), { color: 0xffe0c0, intensity: 10, distance: 14 });
    dressLiving(mission, { S, world, o, pool, M });
  }

  // ---------------- LAB ----------------
  {
    const o = SETS.lab;
    box(darkFloor, o.x, -0.4, o.z, 30, 0.4, 22, false);
    world.addBox(o.x, -40, o.z, 30, 40, 22, 'ground');
    box(concrete, o.x, 5.2, o.z, 30, 0.3, 22, false);
    box(concrete, o.x, 0, o.z + 11, 30, 5.2, 0.3);
    box(concrete, o.x, 0, o.z - 11, 30, 5.2, 0.3);
    box(concrete, o.x - 15, 0, o.z, 0.3, 5.2, 22);
    box(concrete, o.x + 15, 0, o.z, 0.3, 5.2, 22);
    // glass partition separating the test area (x > o.x + 6)
    const gp = new THREE.Mesh(new THREE.PlaneGeometry(10, 5.2), glass);
    gp.position.set(o.x + 6, 2.6, o.z - 6); gp.rotation.y = Math.PI / 2;
    S.add(gp);
    // ceiling light strips
    const strip = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xdff2ff, emissiveIntensity: 2.2 });
    for (let i = -2; i <= 2; i++) box(strip, o.x + i * 5.5, 5.0, o.z, 0.25, 0.08, 18, false);
    for (const [x, z] of [[-9, -5], [-9, 5], [0, -5], [0, 5], [9, 0]]) pool.add(new THREE.Vector3(o.x + x, 4.6, o.z + z), { color: 0xe8f4ff, intensity: 26, distance: 16 });
    // cars along the back wall
    for (let i = 0; i < 3; i++) {
      const car = sportsCar([0xb01818, 0x1a1a1a, 0xc0c4c8][i]);
      car.position.set(o.x - 10 + i * 4.2, 0, o.z + 7.5); car.rotation.y = Math.PI + 0.2;
      S.add(car); world.addBox(car.position.x, 0, car.position.z, 2.2, 1.2, 4.6, 'car');
    }
    // workstations with screens
    H.terminals = [];
    for (const [x, z, kind, label] of [[-12, -6, 'reactor', 'ARC REACTOR'], [-12, -2, 'code', 'REPULSOR TECH'], [-12, 2, 'graph', 'FLIGHT STABILIZERS']]) {
      box(new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.6, roughness: 0.4 }), o.x + x, 0, o.z + z, 1.4, 0.95, 2.2);
      const sc = screen(kind, 1.6, 1.0); sc.position.set(o.x + x - 0.5, 1.75, o.z + z); sc.rotation.y = Math.PI / 2; S.add(sc);
      H.terminals.push({ pos: new THREE.Vector3(o.x + x + 1.3, 0, o.z + z), label, kind, screen: sc });
    }
    // holo table
    H.holoTable = new THREE.Vector3(o.x - 3, 0, o.z - 2);
    const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 0.08, 40), new THREE.MeshStandardMaterial({ color: 0x111418, metalness: 0.7, roughness: 0.2, emissive: 0x0a3a50, emissiveIntensity: 0.6 }));
    tableTop.position.copy(H.holoTable).setY(0.95); S.add(tableTop);
    box(new THREE.MeshStandardMaterial({ color: 0x2a2c30, metalness: 0.7, roughness: 0.3 }), H.holoTable.x, 0, H.holoTable.z, 1.2, 0.92, 1.2);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 2.4, 40, 1, true), holoMaterial(0x5fd4ff, 0.08));
    beam.position.copy(H.holoTable).setY(2.15); S.add(beam);
    H.holoBeam = beam;
    pool.add(H.holoTable.clone().setY(2.2), { color: 0x6fd8ff, intensity: 10, distance: 6 });
    // robot arms
    H.arms = [];
    for (const [x, z] of [[3, 3], [-6, 4]]) {
      const a = robotArm(); a.root.position.set(o.x + x, 0, o.z + z); S.add(a.root); H.arms.push(a);
      world.addBox(o.x + x, 0, o.z + z, 0.7, 1, 0.7, 'prop');
    }
    mission.onUpdate(() => {
      const t = mission.time;
      H.arms.forEach((a, i) => { a.j1.rotation.z = Math.sin(t * 0.5 + i) * 0.4; a.j2.rotation.z = Math.sin(t * 0.7 + i * 2) * 0.6 - 0.4; a.root.rotation.y = Math.sin(t * 0.2 + i) * 0.8; });
      beam.material.uniforms.uTime.value = t;
    });
    // fabrication bay (tool wall + gantry)
    H.fabricator = new THREE.Vector3(o.x + 2, 0, o.z - 8);
    box(new THREE.MeshStandardMaterial({ color: 0x3a3e44, metalness: 0.8, roughness: 0.35 }), H.fabricator.x, 0, H.fabricator.z - 2, 5, 3.6, 0.6);
    const fabScreen = screen('suit', 2.2, 1.4); fabScreen.position.set(H.fabricator.x, 2.0, H.fabricator.z - 1.65); S.add(fabScreen);
    // test pad in the glass area
    H.testPad = new THREE.Vector3(o.x + 10, 0, o.z - 4);
    const pad = new THREE.Mesh(new THREE.CircleGeometry(2, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1a1d22, emissive: 0x103040, emissiveIntensity: 1, metalness: 0.6, roughness: 0.3 }));
    pad.position.copy(H.testPad).setY(0.01); S.add(pad);
    // the stairs back up
    H.labStairs = new THREE.Vector3(o.x - 13.5, 0, o.z + 9);
    // gantry where armor is assembled
    H.gantry = new THREE.Vector3(o.x + 2, 0, o.z - 4);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.06, 8, 40), new THREE.MeshStandardMaterial({ color: 0x6a7078, metalness: 1, roughness: 0.25 }));
    ring.position.copy(H.gantry).setY(4.2); ring.rotation.x = Math.PI / 2; S.add(ring);
    dressLab(mission, { S, world, o, M, Q, holoMaterial, sportsCar });
  }

  // ---------------- PRESS ROOM ----------------
  {
    const o = SETS.press;
    box(new THREE.MeshStandardMaterial({ color: 0x2a3040, roughness: 0.9 }), o.x, -0.4, o.z, 20, 0.4, 18, false);
    world.addBox(o.x, -40, o.z, 20, 40, 18, 'ground');
    box(new THREE.MeshStandardMaterial({ color: 0x1a2030 }), o.x, 5, o.z, 20, 0.3, 18, false);
    const wallM = new THREE.MeshStandardMaterial({ color: 0x232a38, roughness: 0.8 });
    box(wallM, o.x - 10, 0, o.z, 0.3, 5, 18); box(wallM, o.x + 10, 0, o.z, 0.3, 5, 18); box(wallM, o.x, 0, o.z + 9, 20, 5, 0.3); box(wallM, o.x, 0, o.z - 9, 20, 5, 0.3);
    // backdrop with the logo
    const [c, g] = canvas2d(1024, 512);
    const grad = g.createLinearGradient(0, 0, 0, 512); grad.addColorStop(0, '#1c2a44'); grad.addColorStop(1, '#0a1220');
    g.fillStyle = grad; g.fillRect(0, 0, 1024, 512);
    g.fillStyle = '#e8eef8'; g.font = 'bold 86px Arial'; g.textAlign = 'center'; g.fillText('STARK', 512, 240); g.font = '40px Arial'; g.fillText('INDUSTRIES', 512, 300);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(14, 7), new THREE.MeshStandardMaterial({ map: tex(c, { repeat: false }), roughness: 0.7 }));
    back.position.set(o.x, 3.5, o.z - 8.5); S.add(back);
    // podium
    const podium = assemble([[superEllipsoid(0.55, 0.6, 0.35, 0.3, 0.4, 12, 8), new THREE.MeshStandardMaterial({ color: 0x20283a, metalness: 0.4, roughness: 0.4 }), T(0, 0.6, 0)], [lathe([[0.006, 0], [0.006, 0.35]], 6), new THREE.MeshStandardMaterial({ color: 0x111111 }), T(0.1, 1.2, -0.25, 0, -0.5)]]);
    podium.position.set(o.x, 0.3, o.z - 5); S.add(podium);
    H.podium = new THREE.Vector3(o.x, 0.3, o.z - 4.4);
    box(new THREE.MeshStandardMaterial({ color: 0x30384a }), o.x, 0, o.z - 6, 12, 0.3, 4, false);
    H.pressLights = [practical(S, new THREE.Vector3(o.x, 4.5, o.z - 2), { color: 0xffffff, intensity: 40, distance: 16 }), practical(S, new THREE.Vector3(o.x - 4, 4.2, o.z + 3), { color: 0xfff0e0, intensity: 20, distance: 16 })];
    H.pressCenter = new THREE.Vector3(o.x, 0, o.z);
  }

  // ---------------- MANSION exterior ----------------
  H.exterior = buildMansionExterior(mission, { S, world, height, Q, pool, M });
  // the lab and the press room are interior sets: bury them under grassy
  // berms so from outside they read as hillside, not as floating boxes
  {
    const berm = desertGroundMaterial({ color: 0x86866a, rockTint: 0xb8b4b0 });
    for (const [c, rx, rz, h] of [[SETS.lab, 24, 19, 7.5], [SETS.press, 17, 15, 7]]) {
      const g = superEllipsoid(rx, h, rz, 0.9, 0.3, 48, 16);
      const p = g.attributes.position, ao = new Float32Array(p.count), uv = new Float32Array(p.count * 2);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        p.setY(i, y < 0 ? -3 : y + (fbm((x + c.x) * 0.08, z * 0.08, 3) - 0.5) * 2.2 * Math.min(1, y / 2));
        uv[i * 2] = x + c.x; uv[i * 2 + 1] = z + c.z; ao[i] = 1;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, berm);
      m.position.set(c.x, -1.2, c.z); m.receiveShadow = true; m.name = 'berm';
      S.add(m);
    }
  }

  // The three Malibu sets share one scene, but only one is active at a time.
  // Three.js frustum culling cannot reliably discard every baked batch here:
  // some batches have world-space geometry with an origin-sized transform.
  // Cull static roots by their actual world-space centers. Actors are created
  // after buildMalibu(), so they are picked up separately in the same updater.
  {
    const maxDist = Q.min ? 80 : Q.lo ? 100 : 120;
    const roots = [];
    for (const o of S.children) {
      if (!o.isMesh || o.isLight || o === sea || o === terrain) continue;
      o.geometry.computeBoundingSphere();
      const local = o.geometry.boundingSphere;
      if (local.radius > 260) continue;
      const center = local.center.clone();
      o.updateMatrixWorld(true);
      o.localToWorld(center);
      const scale = Math.max(o.scale.x, o.scale.y, o.scale.z);
      roots.push({ o, center, visible: o.visible });
    }
    let tick = 0;
    mission.onUpdate(() => {
      if ((tick++ & 7) !== 0) return;
      const c = mission.camera.position;
      for (const r of roots) r.o.visible = r.visible && r.center.distanceTo(c) < maxDist;
      // Actors are attached after the environment is built. Their roots are
      // cheap to test and move between the press room, mansion and lab.
      for (const a of mission.actors || []) {
        const root = a.root;
        if (!root) continue;
        root.userData.malibuBaseVisible ??= root.visible;
        root.visible = root.userData.malibuBaseVisible && root.position.distanceTo(c) < maxDist;
      }
    });
  }

  // ---------------- COAST flight range (M6) ----------------
  if (coast) {
    H.rings = [];
  }

  // keep shadows following the camera
  mission.onUpdate(() => { const c = mission.camera.position; sun.follow(_f.set(c.x, Math.max(-31, world.groundHeight(c.x, c.z)), c.z)); });
  return H;
}
const _f = new THREE.Vector3();

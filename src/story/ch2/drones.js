import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { superEllipsoid, lathe } from '../../armor/geom.js';
import { texSet } from '../stage.js';

// ---------------------------------------------------------------------------
// HAMMER-VANKO COMBAT DRONES
//
// Original designs, not Iron Man copies: gunmetal hulls with black joints,
// yellow/black hazard stencils and red sensor optics.
//   trooper   2.1 m humanoid: slit-visor sensor dome, armoured trapezoid
//             torso over an exposed spine, piston legs, forearm cannons,
//             back-pack lift jets. Uses cover, flanks, burst-fires.
//   aerial    1.6 m attack craft: lifting-body hull, two tilting fan
//             nacelles, chin-mounted plasma gun. Strafing runs, evasive.
//   heavy     3.3 m siege unit: hunched slab torso, shoulder rocket pod,
//             gatling arm, ram fist, stomping legs. Slow, armoured front,
//             weak exhaust stack on the back.
//   turret    automated defence: armoured base, yaw ring, twin barrels.
//   crawler   0.9 m four-legged security bot: scuttles and discharges.
//   trainer   (aerial rig, white/orange tint, low damage) — Stark test lab
//
// Rendering: every (type, bone, material) is ONE InstancedMesh; a drone is a
// slot whose bone matrices are composed on the CPU each frame. Destroyed
// drones fall apart: each bone becomes a rigid debris body.
// ---------------------------------------------------------------------------

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);

let MATS = null;
function mats() {
  if (MATS) return MATS;
  const ir = texSet('iron', 51);
  const tile = (t, s) => { const c = t.clone(); c.needsUpdate = true; c.repeat.set(s, s); return c; };
  MATS = {
    body: new THREE.MeshStandardMaterial({ color: 0xa4a8ae, map: tile(ir.map, 1.5), normalMap: tile(ir.normalMap, 1.5), normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.4, metalness: 0.6 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.5, metalness: 0.8 }),
    accent: new THREE.MeshStandardMaterial({ color: 0xd8a818, roughness: 0.5, metalness: 0.4 }),
    glow: new THREE.MeshStandardMaterial({ color: 0x220404, emissive: 0xffffff, emissiveIntensity: 3.2, roughness: 0.3 }),
  };
  return MATS;
}
const ORDER = ['body', 'dark', 'accent', 'glow'];

// geometry helpers (all return [geo, matrix])
const T = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const bx = (w, h, d, r = 0.2) => superEllipsoid(w / 2, h / 2, d / 2, r, r, 8, 6);
const cy = (r0, r1, h, s = 10) => new THREE.CylinderGeometry(r0, r1, h, s, 1);
const sp = (r, ws = 10, hs = 8) => new THREE.SphereGeometry(r, ws, hs);

// ---------------------------------------------------------------------------
// Type definitions: bones { name, parent, pos, parts: { mat: [[geo, mx]] } }
// ---------------------------------------------------------------------------
function defTrooper() {
  const B = [];
  const bone = (name, parent, pos, parts) => B.push({ name, parent, pos, parts });
  bone('pelvis', -1, [0, 1.05, 0], {
    body: [[bx(0.42, 0.18, 0.28), T(0, 0, 0)], [bx(0.16, 0.2, 0.06), T(0, -0.08, -0.15)]],
    dark: [[cy(0.09, 0.11, 0.2), T(0, 0.14, 0)]],
    accent: [[bx(0.1, 0.05, 0.02), T(0.12, 0.02, -0.15)]],
  });
  bone('torso', 0, [0, 0.2, 0], {
    body: [[superEllipsoid(0.3, 0.24, 0.2, 0.3, 0.5, 14, 10), T(0, 0.3, 0)], [bx(0.5, 0.18, 0.24, 0.3), T(0, 0.48, -0.02)],
      [bx(0.16, 0.14, 0.12), T(-0.18, 0.5, 0.2)], [bx(0.16, 0.14, 0.12), T(0.18, 0.5, 0.2)]],
    dark: [[cy(0.05, 0.05, 0.36, 8), T(0, 0.12, 0.12)], [cy(0.05, 0.07, 0.14, 8), T(-0.14, 0.32, 0.26)], [cy(0.05, 0.07, 0.14, 8), T(0.14, 0.32, 0.26)],
      ...[0, 1, 2, 3].map((i) => [bx(0.22, 0.03, 0.18, 0.5), T(0, 0.02 + i * 0.06, -0.02)])],
    accent: [[bx(0.12, 0.04, 0.02, 0.5), T(-0.15, 0.4, -0.2, 0, 0, 0.6)], [bx(0.12, 0.04, 0.02, 0.5), T(0.15, 0.4, -0.2, 0, 0, -0.6)]],
    glow: [[cy(0.035, 0.035, 0.02, 10), T(0, 0.34, -0.2, Math.PI / 2)], [cy(0.04, 0.02, 0.04, 8), T(-0.14, 0.24, 0.27)], [cy(0.04, 0.02, 0.04, 8), T(0.14, 0.24, 0.27)]],
  });
  bone('head', 1, [0, 0.62, 0], {
    body: [[superEllipsoid(0.13, 0.12, 0.15, 0.5, 0.6, 12, 8), T(0, 0.1, 0)], [bx(0.05, 0.08, 0.2, 0.4), T(0, 0.22, 0.02)]],
    dark: [[cy(0.05, 0.06, 0.1, 8), T(0, -0.02, 0)], [bx(0.2, 0.05, 0.06), T(0, 0.08, -0.12)]],
    glow: [[bx(0.03, 0.1, 0.02, 0.5), T(0, 0.1, -0.15)], [sp(0.012, 6, 4), T(-0.05, 0.08, -0.145)], [sp(0.012, 6, 4), T(0.05, 0.08, -0.145)]],
  });
  for (const s of [-1, 1]) {
    const k = s < 0 ? 'L' : 'R';
    bone('arm' + k, 1, [s * 0.34, 0.48, 0], {
      body: [[superEllipsoid(0.13, 0.11, 0.14, 0.4, 0.5, 10, 8), T(s * 0.03, 0.04, 0)], [bx(0.1, 0.24, 0.11), T(0, -0.2, 0)]],
      dark: [[sp(0.07, 8, 6), T(0, -0.34, 0)], [cy(0.012, 0.012, 0.2, 5), T(s * 0.06, -0.2, 0.04)]],
      accent: [[bx(0.02, 0.1, 0.1, 0.5), T(s * 0.13, 0.04, 0)]],
    });
    bone('fore' + k, B.length - 1, [0, -0.36, 0], {
      body: [[bx(0.12, 0.3, 0.13), T(0, -0.15, 0)]],
      dark: [[cy(0.04, 0.045, 0.24, 8), T(0, -0.34, -0.02)], [bx(0.09, 0.06, 0.1), T(0, -0.33, 0.04)]],
      glow: [[cy(0.025, 0.025, 0.01, 8), T(0, -0.465, -0.02)]],
    });
  }
  for (const s of [-1, 1]) {
    const k = s < 0 ? 'L' : 'R';
    bone('thigh' + k, 0, [s * 0.14, -0.06, 0], {
      body: [[bx(0.15, 0.36, 0.16), T(0, -0.22, 0)]],
      dark: [[sp(0.075, 8, 6), T(0, 0, 0)], [cy(0.015, 0.015, 0.3, 5), T(s * 0.08, -0.2, 0.05)]],
      accent: [[bx(0.02, 0.12, 0.08, 0.5), T(s * 0.08, -0.15, -0.03)]],
    });
    bone('shin' + k, B.length - 1, [0, -0.44, 0], {
      body: [[bx(0.13, 0.36, 0.14), T(0, -0.2, 0.01)], [bx(0.16, 0.08, 0.3), T(0, -0.46, -0.06)]],
      dark: [[sp(0.07, 8, 6), T(0, 0, 0)], [cy(0.014, 0.014, 0.3, 5), T(0, -0.2, 0.09)], [bx(0.1, 0.06, 0.1), T(0, -0.46, 0.1)]],
    });
  }
  return B;
}

function defAerial() {
  const B = [];
  B.push({ name: 'hull', parent: -1, pos: [0, 0, 0], parts: {
    body: [[superEllipsoid(0.42, 0.16, 0.75, 0.4, 0.7, 14, 10), T(0, 0, 0)], [superEllipsoid(0.24, 0.12, 0.35, 0.5, 0.6, 10, 8), T(0, 0.14, 0.1)],
      [bx(1.5, 0.05, 0.3, 0.4), T(0, 0, 0.2)], [bx(0.05, 0.3, 0.3, 0.4), T(0, 0.18, 0.55, -0.3)]],
    dark: [[cy(0.12, 0.14, 0.12, 10), T(0, -0.12, -0.2)], [cy(0.08, 0.05, 0.2, 8), T(0, 0, 0.78, Math.PI / 2)]],
    accent: [[bx(0.6, 0.02, 0.06, 0.5), T(0, 0.17, -0.3)], [bx(0.3, 0.02, 0.2, 0.5), T(-0.6, 0.03, 0.2)], [bx(0.3, 0.02, 0.2, 0.5), T(0.6, 0.03, 0.2)]],
    glow: [[bx(0.34, 0.04, 0.04, 0.5), T(0, 0.02, -0.74)], [cy(0.07, 0.03, 0.05, 8), T(0, 0, 0.88, Math.PI / 2)]],
  } });
  for (const s of [-1, 1]) {
    B.push({ name: 'fan' + (s < 0 ? 'L' : 'R'), parent: 0, pos: [s * 0.82, 0, 0.2], parts: {
      body: [[lathe([[0.2, -0.08], [0.24, -0.04], [0.24, 0.06], [0.2, 0.1]], 16), T(0, 0, 0)]],
      dark: [[cy(0.05, 0.05, 0.12, 8), T(0, 0, 0)], ...[0, 1, 2, 3].map((i) => [bx(0.36, 0.01, 0.05, 0.5), T(0, 0.01, 0, 0, i * Math.PI / 4)])],
      glow: [[cy(0.19, 0.19, 0.01, 14), T(0, -0.08, 0)]],
    } });
  }
  B.push({ name: 'gun', parent: 0, pos: [0, -0.16, -0.25], parts: {
    dark: [[sp(0.09, 8, 6), T(0, 0, 0)], [cy(0.025, 0.03, 0.4, 8), T(-0.05, 0, -0.2, Math.PI / 2)], [cy(0.025, 0.03, 0.4, 8), T(0.05, 0, -0.2, Math.PI / 2)]],
    glow: [[cy(0.018, 0.018, 0.01, 6), T(-0.05, 0, -0.405, Math.PI / 2)], [cy(0.018, 0.018, 0.01, 6), T(0.05, 0, -0.405, Math.PI / 2)]],
  } });
  return B;
}

function defHeavy() {
  const B = [];
  const bone = (name, parent, pos, parts) => B.push({ name, parent, pos, parts });
  bone('pelvis', -1, [0, 1.45, 0], {
    body: [[bx(0.8, 0.3, 0.5), T(0, 0, 0)]],
    dark: [[cy(0.18, 0.22, 0.3, 10), T(0, 0.2, 0)]],
    accent: [[bx(0.5, 0.06, 0.02, 0.5), T(0, -0.05, -0.26)]],
  });
  bone('torso', 0, [0, 0.3, 0], {
    body: [[superEllipsoid(0.62, 0.42, 0.42, 0.25, 0.4, 14, 10), T(0, 0.45, -0.05)], [bx(1.1, 0.3, 0.5, 0.3), T(0, 0.78, 0)],
      [bx(0.5, 0.4, 0.12, 0.3), T(0, 0.42, -0.42)]],
    dark: [[cy(0.11, 0.13, 0.7, 10), T(0, 0.72, 0.42)], [cy(0.09, 0.11, 0.6, 10), T(-0.3, 0.6, 0.42)], [cy(0.09, 0.11, 0.6, 10), T(0.3, 0.6, 0.42)],
      ...[0, 1, 2].map((i) => [bx(0.6, 0.04, 0.02, 0.5), T(0, 0.28 + i * 0.09, -0.49)])],
    accent: [[bx(0.2, 0.05, 0.02, 0.5), T(-0.32, 0.6, -0.42, 0, 0, 0.6)], [bx(0.2, 0.05, 0.02, 0.5), T(0.32, 0.6, -0.42, 0, 0, -0.6)], [bx(0.2, 0.05, 0.02, 0.5), T(-0.22, 0.6, -0.43, 0, 0, 0.6)]],
    glow: [[cy(0.1, 0.1, 0.02, 12), T(0, 1.08, 0.42)], [cy(0.08, 0.08, 0.02, 10), T(-0.3, 0.91, 0.42)], [cy(0.08, 0.08, 0.02, 10), T(0.3, 0.91, 0.42)]],
  });
  bone('head', 1, [0, 0.9, -0.3], {
    body: [[superEllipsoid(0.2, 0.12, 0.18, 0.4, 0.5, 10, 8), T(0, 0.05, 0)]],
    glow: [[bx(0.3, 0.03, 0.02, 0.5), T(0, 0.05, -0.18)], [sp(0.02, 6, 4), T(-0.08, -0.02, -0.17)], [sp(0.02, 6, 4), T(0.08, -0.02, -0.17)]],
  });
  bone('pod', 1, [-0.55, 1.05, 0.05], {
    body: [[bx(0.4, 0.34, 0.6, 0.3), T(0, 0.1, 0)]],
    dark: [...[0, 1, 2, 3, 4, 5].map((i) => [cy(0.04, 0.04, 0.06, 8), T(-0.1 + (i % 3) * 0.1, 0.04 + Math.floor(i / 3) * 0.12, -0.3, Math.PI / 2)])],
    accent: [[bx(0.02, 0.3, 0.5, 0.5), T(-0.2, 0.1, 0)]],
  });
  for (const s of [-1, 1]) {
    const k = s < 0 ? 'L' : 'R';
    bone('arm' + k, 1, [s * 0.68, 0.72, 0], {
      body: [[superEllipsoid(0.24, 0.2, 0.26, 0.4, 0.5, 12, 8), T(s * 0.06, 0.06, 0)], [bx(0.22, 0.5, 0.24), T(0, -0.34, 0)]],
      dark: [[sp(0.13, 8, 6), T(0, -0.62, 0)], [cy(0.025, 0.025, 0.45, 6), T(s * 0.12, -0.32, 0.08)]],
    });
    bone('fore' + k, B.length - 1, [0, -0.64, 0], s < 0 ? {
      // ram fist
      body: [[bx(0.26, 0.48, 0.28), T(0, -0.24, 0)], [bx(0.34, 0.24, 0.34, 0.3), T(0, -0.56, -0.02)]],
      accent: [[bx(0.02, 0.2, 0.3, 0.5), T(-0.18, -0.24, 0)]],
    } : {
      // gatling
      body: [[bx(0.26, 0.4, 0.28), T(0, -0.2, 0)]],
      dark: [[cy(0.14, 0.14, 0.18, 12), T(0, -0.46, -0.05)], ...[0, 1, 2, 3, 4, 5].map((i) => { const a = i / 6 * Math.PI * 2; return [cy(0.025, 0.025, 0.4, 6), T(Math.cos(a) * 0.08, -0.7, -0.05 + Math.sin(a) * 0.08)]; })],
      glow: [[cy(0.1, 0.1, 0.01, 10), T(0, -0.905, -0.05)]],
    });
  }
  for (const s of [-1, 1]) {
    const k = s < 0 ? 'L' : 'R';
    bone('thigh' + k, 0, [s * 0.28, -0.1, 0], {
      body: [[bx(0.28, 0.6, 0.3), T(0, -0.32, 0)]],
      dark: [[sp(0.14, 8, 6), T(0, 0, 0)], [cy(0.03, 0.03, 0.5, 6), T(s * 0.16, -0.3, 0.06)]],
    });
    bone('shin' + k, B.length - 1, [0, -0.64, 0], {
      body: [[bx(0.26, 0.56, 0.28), T(0, -0.3, 0.02)], [bx(0.34, 0.14, 0.5, 0.3), T(0, -0.72, -0.08)]],
      dark: [[sp(0.13, 8, 6), T(0, 0, 0)], [cy(0.028, 0.028, 0.44, 6), T(0, -0.3, 0.16)]],
      accent: [[bx(0.27, 0.04, 0.02, 0.5), T(0, -0.1, -0.13)]],
    });
  }
  return B;
}

function defTurret() {
  return [
    { name: 'base', parent: -1, pos: [0, 0, 0], parts: {
      body: [[lathe([[0.62, 0], [0.6, 0.2], [0.45, 0.45], [0.36, 0.55]], 14), T(0, 0, 0)]],
      accent: [[cy(0.63, 0.63, 0.06, 14), T(0, 0.08, 0)]],
    } },
    { name: 'yaw', parent: 0, pos: [0, 0.55, 0], parts: {
      body: [[superEllipsoid(0.38, 0.24, 0.36, 0.3, 0.5, 12, 8), T(0, 0.2, 0)]],
      dark: [[cy(0.34, 0.36, 0.1, 12), T(0, 0, 0)]],
      glow: [[bx(0.12, 0.04, 0.02, 0.5), T(0, 0.32, -0.34)]],
    } },
    { name: 'pitch', parent: 1, pos: [0, 0.22, -0.1], parts: {
      dark: [[cy(0.05, 0.06, 0.8, 8), T(-0.13, 0, -0.4, Math.PI / 2)], [cy(0.05, 0.06, 0.8, 8), T(0.13, 0, -0.4, Math.PI / 2)], [bx(0.4, 0.16, 0.2), T(0, 0, 0)]],
      glow: [[cy(0.035, 0.035, 0.01, 8), T(-0.13, 0, -0.805, Math.PI / 2)], [cy(0.035, 0.035, 0.01, 8), T(0.13, 0, -0.805, Math.PI / 2)]],
    } },
  ];
}

function defCrawler() {
  const B = [{ name: 'body', parent: -1, pos: [0, 0.4, 0], parts: {
    body: [[superEllipsoid(0.3, 0.14, 0.38, 0.4, 0.5, 12, 8), T(0, 0, 0)]],
    dark: [[cy(0.12, 0.14, 0.1, 10), T(0, -0.12, 0)]],
    accent: [[bx(0.3, 0.02, 0.06, 0.5), T(0, 0.14, 0.1)]],
    glow: [[sp(0.04, 8, 6), T(-0.08, 0.03, -0.36)], [sp(0.04, 8, 6), T(0.08, 0.03, -0.36)], [cy(0.07, 0.07, 0.02, 10), T(0, 0.15, -0.05)]],
  } }];
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    B.push({ name: 'leg', parent: 0, pos: [sx * 0.26, 0, sz * 0.24], parts: {
      dark: [[bx(0.34, 0.05, 0.05, 0.5), T(sx * 0.16, 0.06, 0, 0, 0, sx * -0.4)], [bx(0.05, 0.42, 0.05, 0.5), T(sx * 0.33, -0.12, 0, 0, 0, sx * 0.25)]],
    } });
  }
  return B;
}

const DEFS = { trooper: defTrooper, aerial: defAerial, heavy: defHeavy, turret: defTurret, crawler: defCrawler };
const CAPS = { trooper: 28, aerial: 28, heavy: 6, turret: 14, crawler: 16 };
const STATS = {
  trooper: { hp: 120, radius: 0.9, center: 1.35, speed: 3.6, dmg: 5, range: 55, burst: 3, rof: 0.16, cool: 1.8, color: 0xff3020 },
  aerial: { hp: 70, radius: 0.9, center: 0, speed: 26, dmg: 4, range: 70, burst: 4, rof: 0.12, cool: 1.6, color: 0xff6030 },
  heavy: { hp: 900, radius: 1.6, center: 2.0, speed: 1.9, dmg: 6, range: 80, burst: 12, rof: 0.08, cool: 2.4, color: 0xffa040 },
  turret: { hp: 160, radius: 0.8, center: 0.8, speed: 0, dmg: 4, range: 45, burst: 5, rof: 0.12, cool: 1.6, color: 0xff2a20 },
  crawler: { hp: 40, radius: 0.6, center: 0.4, speed: 7, dmg: 18, range: 3, burst: 0, rof: 0, cool: 0, color: 0x80c0ff },
};

class RigType {
  constructor(scene, key) {
    this.key = key;
    this.bones = DEFS[key]();
    this.cap = CAPS[key];
    const M = mats();
    this.layers = [];
    this.bones.forEach((b, bi) => {
      for (const mk of ORDER) {
        const list = b.parts[mk];
        if (!list?.length) continue;
        const geos = list.map(([g, mx]) => {
          let q = g.index ? g.toNonIndexed() : g.clone();
          for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(k)) q.deleteAttribute(k);
          if (!q.attributes.uv) q.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2));
          q.applyMatrix4(mx);
          return q;
        });
        const im = new THREE.InstancedMesh(mergeGeometries(geos), M[mk], this.cap);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = mk !== 'glow';
        im.receiveShadow = mk === 'body';
        if (mk === 'body' || mk === 'glow') { im.setColorAt(0, new THREE.Color(1, 1, 1)); im.instanceColor.setUsage(THREE.DynamicDrawUsage); }
        scene.add(im);
        this.layers.push({ bi, mk, im });
      }
    });
    this.byName = {};
    this.bones.forEach((b, i) => { this.byName[b.name] = i; });
    this.slots = new Array(this.cap).fill(null);
    this.used = 0;
  }
  alloc(d) {
    const i = this.slots.indexOf(null);
    if (i < 0) return -1;
    this.slots[i] = d;
    this.used = Math.max(this.used, i + 1);
    for (const L of this.layers) L.im.count = this.used;
    return i;
  }
  free(i) {
    this.slots[i] = null;
    for (const L of this.layers) L.im.setMatrixAt(i, ZERO);
  }
  dispose() { for (const L of this.layers) { L.im.parent?.remove(L.im); L.im.geometry.dispose(); L.im.dispose(); } }
}

// ---------------------------------------------------------------------------
// One drone
// ---------------------------------------------------------------------------
export class Drone {
  constructor(fleet, type, pos, opts = {}) {
    this.fleet = fleet; this.type = type; this.key = type.key;
    this.st = { ...STATS[type.key], ...(opts.stats || {}) };
    this.hp = this.st.hp * (opts.hpMul || 1); this.max = this.hp;
    this.pos = pos.clone();
    this.vel = new THREE.Vector3();
    this.heading = opts.heading ?? 0;
    this.tilt = 0; this.roll = 0;
    this.rot = type.bones.map(() => new THREE.Euler());
    this.world = type.bones.map(() => new THREE.Matrix4());
    this.slot = type.alloc(this);
    this.alive = this.slot >= 0;
    this.state = opts.state || 'idle';
    this.t = Math.random() * 10; this.stT = 0;
    this.cool = 1 + Math.random() * 2;
    this.burstLeft = 0; this.burstT = 0;
    this.aimK = 0;
    this.flash = 0;
    this.tint = new THREE.Color(opts.tint ?? 0xffffff);
    this.eye = new THREE.Color(this.st.color);
    this.phase = Math.random() * 6;
    this.debris = null;
    this.detached = new Map();
    this.role = opts.role || 'assault';
    this.goal = null;
    this.thrust = 0;
    this.stagger = 0;
    this.lostArm = false;
    this.opts = opts;
    this.zones = [];
    this.label = opts.label || { trooper: 'DRONE', aerial: 'AIR DRONE', heavy: 'HEAVY DRONE', turret: 'TURRET', crawler: 'CRAWLER' }[type.key];
  }

  boneWorld(name, out) {
    const i = this.type.byName[name];
    return out.setFromMatrixPosition(this.world[i]);
  }

  compose() {
    const B = this.type.bones;
    _q.setFromEuler(_e.set(this.tilt, this.heading, this.roll, 'YXZ'));
    const rootM = _m2.compose(this.pos, _q, _s);
    for (let i = 0; i < B.length; i++) {
      if (this.detached.has(i)) continue;
      const b = B[i];
      _q.setFromEuler(this.rot[i]);
      _m.compose(_v.set(b.pos[0], b.pos[1], b.pos[2]), _q, _s);
      this.world[i].multiplyMatrices(b.parent < 0 ? rootM : this.world[b.parent], _m);
    }
  }

  write() {
    const T = this.type;
    const fl = this.flash > 0 ? 1 : 0;
    for (const L of T.layers) {
      L.im.setMatrixAt(this.slot, this.world[L.bi]);
      if (L.mk === 'body') L.im.setColorAt(this.slot, fl ? _c.setRGB(3, 2.2, 1.6) : this.tint);
      else if (L.mk === 'glow') L.im.setColorAt(this.slot, this.dead ? _c.setRGB(0.05, 0.02, 0.02) : _c.copy(this.eye).multiplyScalar(this.state === 'stagger' ? 0.3 : 1));
    }
  }

  // knock a bone off as debris (arm shot off, final break-up)
  detach(i, impulse) {
    if (this.detached.has(i)) return;
    const w = this.world[i];
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    w.decompose(p, q, s);
    const v = (impulse || new THREE.Vector3((Math.random() - 0.5) * 6, 4 + Math.random() * 4, (Math.random() - 0.5) * 6)).clone();
    const spin = new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    this.detached.set(i, { p, q, v, spin, life: 4 + Math.random() * 2 });
    // children follow their (now free) parent through compose()
  }

  updateDebris(dt) {
    const W = this.fleet.m.world;
    for (const [i, D] of this.detached) {
      D.life -= dt;
      D.v.y -= 20 * dt;
      D.p.addScaledVector(D.v, dt);
      const g = W.supportHeight ? W.supportHeight(D.p.x, D.p.z, D.p.y + 0.5) : W.groundHeight(D.p.x, D.p.z);
      if (D.p.y < g + 0.15) { D.p.y = g + 0.15; D.v.multiplyScalar(0.35); D.v.y = Math.abs(D.v.y) * 0.3; D.spin.multiplyScalar(0.5); }
      _q.setFromEuler(_e.set(D.spin.x * dt, D.spin.y * dt, D.spin.z * dt));
      D.q.multiply(_q);
      this.world[i].compose(D.p, D.q, D.life > 0.6 ? _s : _v3.setScalar(Math.max(0.001, D.life / 0.6)));
      if (Math.random() < dt * 3 && D.life > 1) this.fleet.m.fx.smoke(D.p.clone(), new THREE.Vector3(0, 1.5, 0), 0.5, 0.25, 0.08);
    }
  }
}
const _c = new THREE.Color();
const _rt = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Fleet: spawning, AI, weapons, damage, destruction
// ---------------------------------------------------------------------------
export class DroneFleet {
  constructor(mission, { targets, shots, arcs } = {}) {
    this.m = mission;
    this.targets = targets;
    this.shots = shots;
    this.arcs = arcs;
    this.types = {};
    this.list = [];
    this.cover = [];          // Vector3 cover spots (troopers)
    this.portals = [];        // doorway points for indoor routing
    this.perches = [];        // elevated spots (rooftops / walkways)
    this.civ = null;          // optional () => array of { pos, onHit } secondary targets
    this.tokens = 0;          // shooters allowed this frame (coordination)
    this.dmgMul = 1;
    this.accuracy = 1;
    this.onKill = null;
    this.groundFn = (x, z, y) => (mission.world.supportHeight ? mission.world.supportHeight(x, z, y ?? 1e9) : mission.world.groundHeight(x, z));
  }

  type(key) { return this.types[key] || (this.types[key] = new RigType(this.m.scene, key)); }

  // pre-create all instanced layers (so shaders compile behind the title card)
  warm(keys) { for (const k of keys) this.type(k); }

  spawn(key, pos, opts = {}) {
    const d = new Drone(this, this.type(key), pos, opts);
    if (!d.alive) return null;
    this.list.push(d);
    const st = d.st;
    const parts = key === 'trooper' ? [{ center: new THREE.Vector3(), r: 0.55 }, { center: new THREE.Vector3(), r: 0.45 }, { center: new THREE.Vector3(), r: 0.3 }]
      : key === 'heavy' ? [{ center: new THREE.Vector3(), r: 1.1 }, { center: new THREE.Vector3(), r: 0.8 }, { center: new THREE.Vector3(), r: 0.6, zone: 'back' }] : null;
    d.target = this.targets.add({
      position: new THREE.Vector3(), radius: st.radius, label: d.label, parts, kind: key,
      onDamage: (amt, hp, e, splash) => this.damage(d, amt, hp, splash),
    });
    if (key === 'trooper' && opts.drop) { d.state = 'drop'; d.pos.y += 40; d.thrust = 1; }
    if (key === 'aerial' && opts.enter) { d.state = 'enter'; }
    if (key === 'heavy' && opts.drop) { d.state = 'drop'; d.pos.y += 30; }
    this._sync(d);
    return d;
  }

  alive(key) { return this.list.filter((d) => !d.dead && (!key || d.key === key)).length; }
  get living() { return this.list.filter((d) => !d.dead); }

  _sync(d) {
    d.compose();
    const T = d.target;
    d.boneWorld(d.key === 'aerial' ? 'hull' : d.key === 'turret' ? 'yaw' : d.key === 'crawler' ? 'body' : 'torso', T.position);
    if (d.key === 'trooper') { T.position.y += 0.3; T.parts[0].center.copy(T.position); d.boneWorld('pelvis', T.parts[1].center); d.boneWorld('head', T.parts[2].center).y += 0.1; }
    if (d.key === 'heavy') { T.position.y += 0.5; T.parts[0].center.copy(T.position); d.boneWorld('pelvis', T.parts[1].center); T.parts[2].center.copy(T.position).add(_v.set(Math.sin(d.heading) * 0.6, 0.3, Math.cos(d.heading) * 0.6)); }
  }

  damage(d, amt, hitPos, splash = false) {
    if (d.dead) return;
    let mul = 1;
    if (d.key === 'heavy' && hitPos) {
      // armoured front, weak exhaust stack behind
      const back = _v.set(Math.sin(d.heading), 0, Math.cos(d.heading));
      const toHit = _v2.subVectors(hitPos, d.pos).setY(0).normalize();
      mul = toHit.dot(back) > 0.35 ? 2.6 : 0.45;
      const tn = this.m.time;
      if (!this._fbT || tn - this._fbT > 1.4) { this._fbT = tn; this.m.story?.hud?.alert(mul > 1 ? 'WEAK POINT · CRITICAL HIT' : 'ARMOR DEFLECT · HIT THE BACK STACK', mul > 1 ? 'info' : 'warn', 1.1); }
      if (mul > 1 && Math.random() < 0.3) this.m.fx.sparks(hitPos.clone(), new THREE.Color(1, 0.6, 0.2));
    }
    d.hp -= amt * mul;
    d.flash = 0.07;
    if (hitPos && Math.random() < 0.4) this.m.fx.sparks(hitPos.clone(), new THREE.Color(1, 0.75, 0.35));
    // reactions
    if (d.key === 'trooper') {
      if (amt > 25 || Math.random() < 0.25) { d.stagger = 0.35; d.state = d.state === 'drop' ? d.state : 'stagger'; d.stT = 0; d.hitDir = hitPos ? _v3.subVectors(d.pos, hitPos).setY(0).normalize().clone() : null; }
      if (!d.lostArm && d.hp < d.max * 0.4 && Math.random() < 0.5) { d.lostArm = true; d.detach(d.type.byName[Math.random() < 0.5 ? 'armL' : 'foreL'], null); this.m.fx.sparks(d.target.position.clone(), new THREE.Color(1, 0.7, 0.3)); }
    }
    if (d.key === 'aerial') { d.vel.add(_v.set((Math.random() - 0.5) * 10, 3, (Math.random() - 0.5) * 10)); d.roll += (Math.random() - 0.5) * 0.8; }
    if (d.key === 'heavy' && mul > 1 && Math.random() < 0.2) d.stagger = 0.4;
    if (d.hp <= 0) this.kill(d, hitPos);
  }

  kill(d, at) {
    if (d.dead) return;
    d.dead = true; d.alive = false;
    d.target.alive = false;
    this.targets.remove(d.target);
    const c = d.target.position.clone();
    const big = d.key === 'heavy';
    this.m.fx.explosion(c, big ? 2.2 : d.key === 'crawler' ? 0.8 : 1.1, big);
    this.m.audio.explosion(big, c);
    this.m.props?.blast?.(c, big ? 7 : 3.5, big ? 120 : 40);
    this.m.onDroneBlast?.(c, big);
    // fall apart
    d.type.bones.forEach((b, i) => {
      const dir = _v.subVectors(d.boneWorld(b.name, _v2), c).normalize().multiplyScalar((big ? 6 : 8) * (0.5 + Math.random())).setY(4 + Math.random() * 6);
      if (d.key === 'aerial') dir.add(d.vel.clone().multiplyScalar(0.5));
      d.detach(i, dir);
    });
    d.deadT = 5;
    this.onKill?.(d);
  }

  // ===================== per-frame =====================
  update(dt, ctl) {
    const P = ctl.position;
    const living = this.list.filter((d) => !d.dead);
    // shooting tokens: at most N units fire at once, spread around
    let tokens = Math.max(2, Math.ceil(living.length * 0.45));
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i];
      d.t += dt; d.stT += dt;
      d.flash = Math.max(0, d.flash - dt);
      if (d.dead) {
        d.deadT -= dt;
        d.updateDebris(dt);
        d.write();
        if (d.deadT <= 0) { d.type.free(d.slot); this.list.splice(i, 1); }
        continue;
      }
      d.cool -= dt;
      const canShoot = tokens > 0;
      const fired = this['_ai_' + d.key](d, dt, ctl, P, canShoot);
      if (fired) tokens--;
      d.updateDebris(dt);
      this._sync(d);
      d.write();
    }
    for (const T of Object.values(this.types)) for (const L of T.layers) { L.im.instanceMatrix.needsUpdate = true; if (L.im.instanceColor) L.im.instanceColor.needsUpdate = true; }
  }

  _face(d, target, dt, rate = 4) {
    const want = Math.atan2(-(target.x - d.pos.x), -(target.z - d.pos.z));
    let dh = want - d.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    d.heading += THREE.MathUtils.clamp(dh, -rate * dt, rate * dt);
    return Math.abs(dh);
  }

  _los(a, b) { return this.m.world.los(a, b); }

  // indoor routing: `roomOf(pos)` names the room a point is in; portals are
  // { a, b, pa, pb } doorways (pa on room a's side, pb on room b's side).
  // Units in a different room from their goal walk through the connecting
  // doorway (or any doorway that leads toward the hub room).
  _route(d, goal) {
    if (!this.roomOf || !this.portals.length) return goal;
    if (d.passing && d.passT > 0) { d.passT -= 1 / 60; return d.passFar; }
    d.passing = null;
    const ra = this.roomOf(d.pos), rb = this.roomOf(goal);
    if (ra === rb) return goal;
    const P = this.portals.find((p) => (p.a === ra && p.b === rb) || (p.b === ra && p.a === rb))
      || this.portals.find((p) => p.a === ra || p.b === ra);
    if (!P) return goal;
    const near = P.a === ra ? P.pa : P.pb, far = P.a === ra ? P.pb : P.pa;
    if (Math.hypot(d.pos.x - near.x, d.pos.z - near.z) < 1.2) { d.passing = P; d.passT = 0.9; d.passFar = far; return far; }
    return near;
  }

  // pick the target this unit shoots: the player, or (expo) civilians/props
  _pickAim(d, ctl, P) {
    if (this.civ && d.role === 'raider') {
      const list = this.civ();
      let best = null, bd = 45;
      for (const c of list) { const dd = c.pos.distanceTo(d.pos); if (dd < bd) { bd = dd; best = c; } }
      if (best && P.distanceTo(d.pos) > 25) return best;
    }
    return null;
  }

  _fire(d, from, at, { spread = 0.04, speed = 70, size = 0.16, splash = 0, homing = 0, dmg } = {}) {
    const dir = _v.subVectors(at, from).normalize();
    const sp = spread / this.accuracy;
    dir.x += (Math.random() - 0.5) * sp; dir.y += (Math.random() - 0.5) * sp; dir.z += (Math.random() - 0.5) * sp;
    this.shots.fire(from, dir, { dmg: (dmg ?? d.st.dmg) * this.dmgMul, speed, color: d.st.color, size, splash, homing });
    if (Math.random() < 0.5) this.m.sfx.gunshot(from, { dist: Math.max(1, from.distanceTo(this.m.camera.position) / 25) });
  }

  // ---------------- trooper ----------------
  _ai_trooper(d, dt, ctl, P, canShoot) {
    const R = d.rot, N = d.type.byName;
    const G = this.groundFn;
    const toP = _v2.subVectors(P, d.pos);
    const dist = toP.length();
    const gy = G(d.pos.x, d.pos.z, d.pos.y + 1);
    let speed = 0, fired = false;
    const playerHigh = P.y - G(P.x, P.z, P.y) > 6;
    const eye = _v3.copy(d.pos).setY(d.pos.y + 1.7);
    if (d.opts.dormant) {
      // hanging in a rack / powered down: slumped pose, dark optics
      const k = Math.min(1, dt * 4);
      R[N.head].x += (0.5 - R[N.head].x) * k; R[N.torso].x += (0.25 - R[N.torso].x) * k;
      R[N.armL].z += (0.12 - R[N.armL].z) * k; R[N.armR].z += (-0.12 - R[N.armR].z) * k;
      d.eye.setRGB(0.05, 0.01, 0.01);
      return false;
    }
    if (d.eye.r < 0.1) d.eye.set(d.st.color);
    const aimP = this._pickAim(d, ctl, P);
    const tgt = aimP ? aimP.pos : P;
    switch (d.state) {
      case 'drop': {
        // descends on back-pack jets, flares before landing
        d.vel.y = Math.max(-16, d.vel.y - 30 * dt);
        if (d.pos.y - gy < 6) d.vel.y = Math.min(-2, d.vel.y + 60 * dt);
        d.pos.addScaledVector(d.vel, dt);
        d.thrust = 1;
        if (d.pos.y <= gy) { d.pos.y = gy; d.vel.set(0, 0, 0); d.state = 'idle'; d.stT = 0; this.m.fx.dust?.(d.pos.clone(), 1); this.m.sfx.thud(d.pos, 0.6); }
        this._face(d, P, dt, 3);
        break;
      }
      case 'stagger': {
        if (d.hitDir) d.pos.addScaledVector(d.hitDir, dt * 2);
        if (d.stT > d.stagger) d.state = 'idle';
        break;
      }
      case 'jet': {
        // airborne pursuit when the player stays high
        const goal = _v.copy(P).add(_v3.set(Math.sin(d.phase + d.t * 0.5) * 14, -2, Math.cos(d.phase + d.t * 0.5) * 14));
        const dv = goal.sub(d.pos);
        d.vel.lerp(dv.clampLength(0, 16), Math.min(1, dt * 1.5));
        d.pos.addScaledVector(d.vel, dt);
        d.thrust = 1;
        this._face(d, P, dt, 5);
        if (!playerHigh && d.stT > 3) { d.state = 'fall'; d.stT = 0; }
        if (d.cool <= 0 && canShoot && dist < d.st.range) { d.burstLeft = d.st.burst; d.cool = d.st.cool + Math.random(); }
        break;
      }
      case 'fall': {
        d.vel.y -= 20 * dt; d.vel.x *= 0.98; d.vel.z *= 0.98;
        d.pos.addScaledVector(d.vel, dt);
        d.thrust = d.vel.y < -6 ? 0.8 : 0;
        if (d.pos.y <= gy) { d.pos.y = gy; d.vel.set(0, 0, 0); d.state = 'idle'; this.m.fx.dust?.(d.pos.clone(), 0.6); }
        break;
      }
      default: {
        d.thrust = Math.max(0, d.thrust - dt * 2);
        if (playerHigh && d.stT > 2 && Math.random() < dt * 0.5) { d.state = 'jet'; d.stT = 0; d.vel.set(0, 8, 0); break; }
        // pick a goal: cover with sight on the player at mid range, or flank
        d.reGoal = (d.reGoal ?? 0) - dt;
        if (!d.goal || d.reGoal <= 0 || d.goal.distanceTo(d.pos) < 0.8) {
          d.reGoal = 3 + Math.random() * 3;
          d.goal = this._chooseSpot(d, P);
        }
        if (d.goal) {
          const via = this._route(d, d.goal);
          const dv = _v.subVectors(via, d.pos).setY(0);
          const L = dv.length();
          if (L > 0.6) { speed = Math.min(d.st.speed * (d.role === 'flank' ? 1.3 : 1), L * 2); d.pos.addScaledVector(dv.normalize(), speed * dt); }
        }
        this.m.world.pushOut(d.pos, 0.45, 2);
        d.pos.y = G(d.pos.x, d.pos.z, d.pos.y + 0.6);
        this._face(d, speed > 0.5 && d.burstLeft <= 0 && d.aimK < 0.5 ? (d.via || d.goal) : tgt, dt, 5);
        if (d.cool <= 0 && canShoot && dist < d.st.range && this._los(eye, _v.copy(tgt).setY(tgt.y + 1))) { d.burstLeft = d.st.burst + (Math.random() < 0.3 ? 2 : 0); d.cool = d.st.cool + Math.random() * 1.5; }
      }
    }
    // weapon: raise arm, then burst
    const aiming = d.burstLeft > 0;
    d.aimK += ((aiming ? 1 : 0) - d.aimK) * Math.min(1, dt * 8);
    if (aiming && d.aimK > 0.85) {
      d.burstT -= dt;
      if (d.burstT <= 0) {
        d.burstT = d.st.rof;
        d.burstLeft--;
        const arm = d.detached.has(N.foreR) ? 'foreL' : 'foreR';
        if (!d.detached.has(N[arm])) {
          const from = d.boneWorld(arm, _v).clone();
          from.y -= 0.2;
          const at = tgt.clone().setY(tgt.y + 1).addScaledVector(ctl.velocity || _v3.set(0, 0, 0), aimP ? 0 : 0.18);
          this._fire(d, from, at, { spread: 0.05 });
          R[N[arm === 'foreR' ? 'armR' : 'armL']].x += 0.15;   // recoil
          if (aimP) aimP.onHit?.(at);
          fired = true;
        }
      }
    }
    // ---- animation ----
    d.phase += dt * speed * 2.2;
    const sw = Math.sin(d.phase) * Math.min(1, speed / 2), cw = Math.cos(d.phase);
    const air = d.state === 'drop' || d.state === 'jet' || d.state === 'fall';
    const k = Math.min(1, dt * 12);
    const L = (i, x, y = 0, z = 0) => { const r = R[i]; r.x += (x - r.x) * k; r.y += (y - r.y) * k; r.z += (z - r.z) * k; };
    const st = d.state === 'stagger' ? 1 : 0;
    L(N.thighL, air ? 0.5 : sw * 0.7 + 0.05, 0, 0.04); L(N.thighR, air ? 0.2 : -sw * 0.7 + 0.05, 0, -0.04);
    L(N.shinL, air ? -0.9 : -Math.max(0, -cw) * 1.1 * Math.min(1, speed / 2) - 0.1); L(N.shinR, air ? -0.5 : -Math.max(0, cw) * 1.1 * Math.min(1, speed / 2) - 0.1);
    L(N.pelvis, 0, 0, 0);
    // torso: aim twist toward target, lean on run, jolt on stagger
    const aimYaw = Math.atan2(-(tgt.x - d.pos.x), -(tgt.z - d.pos.z)) - d.heading;
    const ay = Math.atan2(Math.sin(aimYaw), Math.cos(aimYaw)) * d.aimK;
    L(N.torso, -0.15 * Math.min(1, speed / 3) + st * 0.4, THREE.MathUtils.clamp(ay, -0.7, 0.7), st * 0.2);
    const pitch = Math.atan2(tgt.y + 1 - (d.pos.y + 1.7), Math.hypot(tgt.x - d.pos.x, tgt.z - d.pos.z));
    L(N.head, -pitch * 0.6, THREE.MathUtils.clamp(ay * 0.5 + Math.sin(d.t * 1.3) * 0.15 * (1 - d.aimK), -0.6, 0.6));
    L(N.armR, d.aimK * (1.45 + pitch) + (1 - d.aimK) * (-sw * 0.5), 0, -0.1);
    L(N.foreR, d.aimK * 0.05 + (1 - d.aimK) * 0.4);
    L(N.armL, air ? -0.3 : d.aimK * 0.6 + sw * 0.5, 0, air ? 0.5 : 0.15);
    L(N.foreL, air ? 0.2 : 0.6);
    if (d.thrust > 0.1 && Math.random() < dt * 30) { const p = d.boneWorld('torso', _v).clone().add(_v3.set(Math.sin(d.heading) * 0.3, 0.25, Math.cos(d.heading) * 0.3)); this.m.fx.spawn(p, new THREE.Vector3(0, -6, 0), new THREE.Color(1, 0.55, 0.2), 1.4, 0.25); }
    return fired;
  }

  _chooseSpot(d, P) {
    if (d.role === 'sniper') return d.pos.clone();          // holds its perch
    // flankers circle out to the player's side; others take the nearest
    // cover spot that still sees the player at 12–35 m
    if (d.role === 'flank') {
      const a = Math.atan2(d.pos.x - P.x, d.pos.z - P.z) + (Math.random() < 0.5 ? 1 : -1) * (0.8 + Math.random() * 0.6);
      const r = 14 + Math.random() * 10;
      return new THREE.Vector3(P.x + Math.sin(a) * r, 0, P.z + Math.cos(a) * r);
    }
    let best = null, bs = Infinity;
    for (const c of this.cover) {
      if (c.taken && c.taken !== d && !c.taken.dead) continue;
      const dp = c.distanceTo(P);
      if (dp < 10 || dp > 40) continue;
      if (!this._los(_rt.copy(c).setY(c.y + 1.5), _v3.copy(P).setY(P.y + 1))) continue;
      const score = c.distanceTo(d.pos) + Math.abs(dp - 22) * 0.6;
      if (score < bs) { bs = score; best = c; }
    }
    if (best) { if (d.cover) d.cover.taken = null; best.taken = d; d.cover = best; return best.clone(); }
    const a = Math.atan2(d.pos.x - P.x, d.pos.z - P.z) + (Math.random() - 0.5) * 1.2;
    const r = 16 + Math.random() * 12;
    return new THREE.Vector3(P.x + Math.sin(a) * r, 0, P.z + Math.cos(a) * r);
  }

  // ---------------- aerial ----------------
  _ai_aerial(d, dt, ctl, P, canShoot) {
    const R = d.rot, N = d.type.byName;
    let fired = false;
    const aimP = this._pickAim(d, ctl, P);
    const tgt = aimP ? aimP.pos : P;
    // evade when the player's crosshair is on it
    const cam = this.m.camera;
    cam.getWorldDirection(_v);
    const toD = _v2.subVectors(d.pos, cam.position);
    const dd = toD.length();
    if (dd < 80 && _v.dot(toD.normalize()) > 0.985 && d.cool > 0.4 && Math.random() < dt * 2.2) {
      d.vel.add(_v3.crossVectors(_v, UP).normalize().multiplyScalar((Math.random() < 0.5 ? -1 : 1) * 14));
      d.roll = THREE.MathUtils.clamp(d.roll + (Math.random() - 0.5) * 1.2, -1, 1);
    }
    if (d.state === 'enter') {
      d.goal = d.goal || d.opts.enterTo || P.clone().add(_v3.set((Math.random() - 0.5) * 40, 18, (Math.random() - 0.5) * 40));
      if (d.pos.distanceTo(d.goal) < 6 || d.stT > 6) { d.state = 'orbit'; d.stT = 0; }
    }
    // orbit / strafe-run cycle
    if (d.state === 'orbit' && d.stT > 4 + Math.random() * 3) { d.state = 'run'; d.stT = 0; d.runFrom = d.pos.clone(); }
    if (d.state === 'run' && d.stT > 2.4) { d.state = 'orbit'; d.stT = 0; }
    let goal;
    if (d.state === 'enter') goal = d.goal;
    else if (d.state === 'run') {
      // dive through a line past the target while firing
      goal = _v3.copy(tgt).add(_v.set(-Math.sin(d.heading) * 25, 6, -Math.cos(d.heading) * 25));
    } else {
      const a = d.phase + d.t * (0.35 + (d.slot % 3) * 0.08) * (d.slot % 2 ? 1 : -1);
      const r = 22 + (d.slot % 4) * 5;
      goal = _v3.set(tgt.x + Math.cos(a) * r, tgt.y + 9 + (d.slot % 3) * 4, tgt.z + Math.sin(a) * r);
      const gyy = this.groundFn(goal.x, goal.z) + 5;
      if (goal.y < gyy) goal.y = gyy;
    }
    const want = _v.subVectors(goal, d.pos);
    const maxS = d.state === 'run' ? d.st.speed * 1.3 : d.st.speed;
    d.vel.lerp(want.clampLength(0, maxS), Math.min(1, dt * 1.6));
    d.pos.addScaledVector(d.vel, dt);
    const gy = this.groundFn(d.pos.x, d.pos.z) + 1.2;
    if (d.pos.y < gy) { d.pos.y = gy; d.vel.y = Math.abs(d.vel.y); }
    if (this.m.world.pointInSolid(d.pos)) { d.vel.y += 30 * dt; d.pos.y += 6 * dt; }
    // look at the target while orbiting / running, bank with lateral motion
    this._face(d, d.state === 'run' || d.state === 'orbit' ? tgt : goal, dt, 3);
    const fwd = _v.set(-Math.sin(d.heading), 0, -Math.cos(d.heading));
    const side = fwd.x * d.vel.z - fwd.z * d.vel.x;
    d.roll += (THREE.MathUtils.clamp(-side * 0.04, -0.7, 0.7) - d.roll) * Math.min(1, dt * 3);
    d.tilt += (THREE.MathUtils.clamp(-d.vel.dot(fwd) * 0.015, -0.4, 0.4) - d.tilt) * Math.min(1, dt * 3);
    R[N.fanL].x = R[N.fanR].x = -d.tilt * 1.5 + Math.sin(d.t * 3) * 0.05;
    R[N.fanL].z = -d.roll * 0.5; R[N.fanR].z = -d.roll * 0.5;
    // chin gun tracks
    const gp = d.boneWorld('gun', _v2).clone();
    const yawG = Math.atan2(-(tgt.x - gp.x), -(tgt.z - gp.z)) - d.heading;
    R[N.gun].y = THREE.MathUtils.clamp(Math.atan2(Math.sin(yawG), Math.cos(yawG)), -1, 1);
    R[N.gun].x = THREE.MathUtils.clamp(Math.atan2(tgt.y + 1 - gp.y, Math.hypot(tgt.x - gp.x, tgt.z - gp.z)), -1.2, 0.5);
    if ((d.state === 'run' || (d.state === 'orbit' && d.cool <= 0)) && canShoot && gp.distanceTo(tgt) < d.st.range) {
      if (d.burstLeft <= 0 && d.cool <= 0) { d.burstLeft = d.st.burst; d.cool = d.st.cool + Math.random() * 1.2; }
    }
    if (d.burstLeft > 0) {
      d.burstT -= dt;
      if (d.burstT <= 0) {
        d.burstT = d.st.rof; d.burstLeft--;
        this._fire(d, gp, tgt.clone().setY(tgt.y + 1), { spread: 0.06, speed: 80, size: 0.14 });
        if (aimP) aimP.onHit?.(tgt);
        fired = true;
      }
    }
    if (Math.random() < dt * 20) for (const f of ['fanL', 'fanR']) { const p = d.boneWorld(f, _v2); this.m.fx.spawn(p.clone().setY(p.y - 0.15), _v.set(0, -5, 0).clone(), new THREE.Color(1, 0.5, 0.2), 1.1, 0.18); }
    return fired;
  }

  // ---------------- heavy ----------------
  _ai_heavy(d, dt, ctl, P, canShoot) {
    const R = d.rot, N = d.type.byName;
    const G = this.groundFn;
    const toP = _v2.subVectors(P, d.pos); const dist = toP.length();
    let speed = 0, fired = false;
    const gy = G(d.pos.x, d.pos.z, d.pos.y + 1);
    if (d.state === 'drop') {
      d.vel.y -= 30 * dt; d.pos.addScaledVector(d.vel, dt);
      if (d.pos.y <= gy) {
        d.pos.y = gy; d.vel.set(0, 0, 0); d.state = 'idle'; d.stT = 0;
        this.m.fx.dust?.(d.pos.clone(), 3); this.m.fx.ring(d.pos.clone().setY(gy + 0.2), new THREE.Color(1, 0.8, 0.5), 10, 0.5);
        this.m.sfx.thud(d.pos, 3); this.m.audio.explosion(false, d.pos); this.m.cine?.shake?.(0.6);
        if (P.distanceTo(d.pos) < 6) ctl.takeDamage(15, d.pos.clone());
        this.m.props?.blast?.(d.pos, 6, 200);
      }
      return false;
    }
    if (d.stagger > 0) { d.stagger -= dt; }
    // attack pattern: gatling burst (spin-up telegraph) / rocket salvo / stomp
    d.mode = d.mode || 'walk';
    d.modeT = (d.modeT || 0) + dt;
    if (d.mode === 'walk') {
      if (dist > 14) { speed = d.st.speed; d.pos.addScaledVector(_v.set(toP.x, 0, toP.z).normalize(), speed * dt); }
      this.m.world.pushOut(d.pos, 1.0, 3);
      d.pos.y = G(d.pos.x, d.pos.z, d.pos.y + 0.8);
      this._face(d, P, dt, 1.4);
      // it walks through flimsy stuff
      if (speed > 0) this.m.props?.blast?.(d.pos.clone().add(_v.set(-Math.sin(d.heading) * 1.6, 1, -Math.cos(d.heading) * 1.6)), 1.6, 300 * dt);
      if (d.modeT > 2 && canShoot && dist < d.st.range) {
        d.modeT = 0;
        d.mode = dist < 7 ? 'stomp' : Math.random() < 0.55 ? 'gatling' : 'rockets';
        if (d.mode === 'gatling') this.m.story.hud.alert('HEAVY DRONE · GATLING SPINNING UP', 'warn', 1);
      }
    } else if (d.mode === 'gatling') {
      this._face(d, P, dt, 0.9);
      d.spin = (d.spin || 0) + dt * (d.modeT < 1 ? d.modeT * 30 : 30);
      if (d.modeT > 1 && d.modeT < 3.2) {
        d.burstT = (d.burstT || 0) - dt;
        if (d.burstT <= 0 && canShoot) {
          d.burstT = d.st.rof;
          const from = d.boneWorld('foreR', _v).clone().add(_v3.set(-Math.sin(d.heading) * 0.9, -0.6, -Math.cos(d.heading) * 0.9));
          this._fire(d, from, P.clone().setY(P.y + 1).addScaledVector(ctl.velocity || _v3.set(0, 0, 0), 0.1), { spread: 0.08, speed: 90, size: 0.12 });
          fired = true;
          R[N.foreR].x -= 0.03;
        }
      }
      if (d.modeT > 3.6) { d.mode = 'walk'; d.modeT = 0; }
    } else if (d.mode === 'rockets') {
      this._face(d, P, dt, 1.2);
      if (d.modeT > 0.6 && (d.salvo || 0) < 6 && d.modeT > 0.6 + (d.salvo || 0) * 0.18) {
        d.salvo = (d.salvo || 0) + 1;
        const from = d.boneWorld('pod', _v).clone().add(_v3.set(0, 0.2, 0));
        const dir = _v3.subVectors(P, from).normalize().add(new THREE.Vector3(0, 0.6, 0)).normalize();
        this.shots.fire(from, dir, { dmg: 9 * this.dmgMul, speed: 30, color: 0xffb050, size: 0.22, splash: 4, homing: 2.2, life: 4 });
        this.m.fx.smoke(from.clone(), new THREE.Vector3(0, 1, 0), 0.8, 0.3, 0.1);
        
        fired = true;
      }
      if (d.modeT > 2.4) { d.mode = 'walk'; d.modeT = 0; d.salvo = 0; }
    } else if (d.mode === 'stomp') {
      if (d.modeT > 0.7 && !d.stomped) {
        d.stomped = true;
        this.m.fx.ring(d.pos.clone().setY(gy + 0.2), new THREE.Color(1, 0.8, 0.5), 9, 0.4);
        this.m.fx.dust?.(d.pos.clone(), 2.5);
        this.m.sfx.thud(d.pos, 2.5); this.m.cine?.shake?.(0.4);
        if (dist < 7.5 && P.y - G(P.x, P.z) < 2.5) { ctl.takeDamage(16, d.pos.clone()); ctl.knock?.(_v.set(toP.x, 0, toP.z).normalize().multiplyScalar(18).setY(7)); }
      }
      if (d.modeT > 1.4) { d.mode = 'walk'; d.modeT = 0; d.stomped = false; }
    }
    // animation
    d.phase += dt * speed * 1.3;
    const sw = Math.sin(d.phase) * Math.min(1, speed), cw = Math.cos(d.phase);
    const k = Math.min(1, dt * 8);
    const L = (i, x, y = 0, z = 0) => { const r = R[i]; r.x += (x - r.x) * k; r.y += (y - r.y) * k; r.z += (z - r.z) * k; };
    const stomp = d.mode === 'stomp' ? Math.sin(Math.min(1, d.modeT / 0.7) * Math.PI) : 0;
    L(N.thighL, sw * 0.45 + stomp * 0.9, 0, 0.08); L(N.thighR, -sw * 0.45, 0, -0.08);
    L(N.shinL, -Math.max(0, -cw) * 0.7 * Math.min(1, speed) - 0.15 - stomp * 1.2); L(N.shinR, -Math.max(0, cw) * 0.7 * Math.min(1, speed) - 0.15);
    L(N.torso, 0.18 + (d.stagger > 0 ? 0.25 : 0), Math.sin(d.phase) * 0.06);
    const gat = d.mode === 'gatling' ? 1 : 0;
    L(N.armR, gat * 1.35 + (1 - gat) * (-sw * 0.3 + 0.1), 0, -0.1);
    L(N.foreR, gat * 0.1 + (1 - gat) * 0.5);
    L(N.armL, d.mode === 'stomp' ? 1.2 : sw * 0.3 + 0.1, 0, 0.12);
    L(N.foreL, 0.5);
    const pitch = Math.atan2(P.y + 1 - (d.pos.y + 2.6), Math.hypot(toP.x, toP.z));
    L(N.head, -pitch * 0.5, Math.sin(d.t * 0.9) * 0.2);
    L(N.pod, d.mode === 'rockets' ? -0.5 : 0);
    if (Math.random() < dt * 6) this.m.fx.smoke(d.boneWorld('torso', _v).clone().add(_v3.set(Math.sin(d.heading) * 0.5, 1.2, Math.cos(d.heading) * 0.5)), new THREE.Vector3(0, 2, 0), 0.6, 0.18, 0.12);
    if (speed > 0.2 && Math.abs(sw) > 0.95 && !d._step) { d._step = true; this.m.sfx.thud(d.pos, 0.9); this.m.cine?.shake?.(0.08); } else if (Math.abs(sw) < 0.5) d._step = false;
    return fired;
  }

  // ---------------- turret ----------------
  _ai_turret(d, dt, ctl, P, canShoot) {
    const R = d.rot, N = d.type.byName;
    if (d.opts.dormant) { R[N.pitch].x += (0.5 - R[N.pitch].x) * dt * 3; d.eye.setRGB(0.1, 0.02, 0.02); return false; }
    d.eye.set(d.st.color);
    const head = d.boneWorld('pitch', _v).clone();
    const yaw = Math.atan2(-(P.x - head.x), -(P.z - head.z)) - d.heading;
    const sees = head.distanceTo(P) < d.st.range && this._los(head, _v2.copy(P).setY(P.y + 1));
    const ry = R[N.yaw];
    let dy = yaw - ry.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    ry.y += THREE.MathUtils.clamp(dy, -dt * 2.2, dt * 2.2);
    const pt = THREE.MathUtils.clamp(Math.atan2(P.y + 1 - head.y, Math.hypot(P.x - head.x, P.z - head.z)), -0.8, 1.2);
    R[N.pitch].x += (pt - R[N.pitch].x) * Math.min(1, dt * 4);
    let fired = false;
    if (sees && Math.abs(dy) < 0.2) {
      d.lock = (d.lock || 0) + dt;
      // laser sight telegraph
      if (this.arcs) { const a = head.clone(); this.arcs.strip([a, _v2.copy(P).setY(P.y + 1).lerp(a, 0.02).clone()], 0.02, _c.setRGB(1, 0.1, 0.05), 0.5); }
      if (d.lock > 0.8 && d.cool <= 0 && canShoot) { d.burstLeft = d.st.burst; d.cool = d.st.cool; d.lock = 0; }
    } else d.lock = 0;
    if (d.burstLeft > 0) {
      d.burstT -= dt;
      if (d.burstT <= 0) {
        d.burstT = d.st.rof; d.burstLeft--;
        const side = d.burstLeft % 2 ? 0.13 : -0.13;
        const from = head.clone().add(_v3.set(Math.cos(d.heading + ry.y) * side, 0, -Math.sin(d.heading + ry.y) * side));
        this._fire(d, from, P.clone().setY(P.y + 1), { spread: 0.05 });
        fired = true;
      }
    }
    return fired;
  }

  // ---------------- crawler ----------------
  _ai_crawler(d, dt, ctl, P) {
    const R = d.rot;
    const G = this.groundFn;
    const toP = _v2.subVectors(P, d.pos);
    const flat = Math.hypot(toP.x, toP.z);
    if (d.state === 'leap') {
      d.vel.y -= 22 * dt; d.pos.addScaledVector(d.vel, dt);
      const gy = G(d.pos.x, d.pos.z, d.pos.y + 0.5);
      if (d.pos.distanceTo(_v.copy(P).setY(P.y + 0.8)) < 1.4 || d.pos.y <= gy) {
        // electro-discharge
        const c = d.pos.clone().setY(Math.max(gy, d.pos.y) + 0.3);
        this.arcs?.crawl(c, 3, { n: 8, life: 0.4, color: new THREE.Color(0.5, 0.75, 1) });
        if (c.distanceTo(_v.copy(P).setY(P.y + 0.8)) < 3) { ctl.takeDamage(d.st.dmg * this.dmgMul, c); this.m.sfx.zap(); }
        this.kill(d, c);
      }
      return false;
    }
    if (flat > 3.5) {
      const via = this._route(d, P);
      d.pos.addScaledVector(_v.set(via.x - d.pos.x, 0, via.z - d.pos.z).normalize(), d.st.speed * dt);
      this.m.world.pushOut(d.pos, 0.4, 1);
    } else if (P.y - d.pos.y < 3) {
      d.state = 'leap'; d.vel.set(toP.x * 1.6, 7, toP.z * 1.6);
      this.m.sfx.zap();
    }
    d.pos.y = G(d.pos.x, d.pos.z, d.pos.y + 0.6);
    this._face(d, P, dt, 8);
    d.phase += dt * 22;
    for (let i = 1; i < 5; i++) { R[i].y = Math.sin(d.phase + i * 1.7) * 0.4; R[i].z = Math.max(0, Math.sin(d.phase + i * 1.7)) * 0.3; }
    R[0].x = Math.sin(d.phase * 0.5) * 0.04;
    return false;
  }

  clear() {
    for (const d of this.list) { d.type.free(d.slot); this.targets.remove(d.target); }
    this.list.length = 0;
  }
  dispose() { this.clear(); for (const T of Object.values(this.types)) T.dispose(); }
}

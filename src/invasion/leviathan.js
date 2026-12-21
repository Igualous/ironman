import * as THREE from 'three';
import { INVASION } from './config.js';
import { CityDamage } from './damage.js';
import { sfx } from './sfx.js';
import { audio } from '../audio.js';
import { Bag, M } from './geo.js';

// ---------------------------------------------------------------------------
// The Leviathan: a ~330 m armoured sky-serpent that carries the Chitauri.
//
//  * Model: procedural head (skull, hinged jaw, teeth, horns, eyes) + 18
//    overlapping body segments (flesh core, dorsal carapace, belly plates,
//    pipes, glowing seams, deployment bays) + tail flukes, pectoral fins and
//    instanced dorsal spines. Forward is -Z, like the suit.
//  * Motion: the head is steered (turn-rate limited, banking into turns,
//    accel/decel); the body follows the head's recorded path (follow-the-
//    leader), plus travelling vertical/lateral swim waves that grow toward the
//    tail, so it bends through turns and never moves rigidly.
//  * Behaviour: a state machine (arrive, roar, highPass, dive, weave between
//    towers, circle a tower, inspect a facade, charge, climb, swerve) whose
//    states only change *targets*; steering is continuous, so transitions are
//    always smooth.
//  * Collision: head/jaw/segment spheres vs. the building AABB index, with
//    cooldowns and an impact budget; contacts carve craters (CityDamage) and
//    push back on the creature (speed loss, recoil, local shudder).
// ---------------------------------------------------------------------------

const GLOW = [1.0, 0.36, 0.13];
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _contact = { point: new THREE.Vector3(), normal: new THREE.Vector3(), depth: 0 };
const _near = [];
const _e = new THREE.Euler();
// world clip plane shared by the creature's materials: everything above
// `constant` is cut away while it emerges from the sky portal. Parked far away
// otherwise (keeping one plane always set avoids a shader recompile).
const NO_CLIP = 1e7;
const CLIP = new THREE.Plane(new THREE.Vector3(0, -1, 0), NO_CLIP);

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (w) => {
  let sum = 0;
  for (const k in w) sum += w[k];
  let r = Math.random() * sum;
  for (const k in w) { r -= w[k]; if (r <= 0) return k; }
  return Object.keys(w)[0];
};

const C = {
  armor: [0.15, 0.135, 0.12], armorDark: [0.07, 0.065, 0.062], armorLight: [0.24, 0.2, 0.16],
  flesh: [0.085, 0.06, 0.055], fleshRed: [0.26, 0.05, 0.04], bone: [0.62, 0.57, 0.48], metal: [0.11, 0.115, 0.125],
  belly: [0.12, 0.1, 0.09],
};

function armorMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.62, roughness: 0.52, envMapIntensity: 0.32 });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjP;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vObjP = position;
        #ifdef USE_INSTANCING
          vObjP = (instanceMatrix * vec4(position, 1.0)).xyz * 0.2;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vObjP;
        float lh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float ln(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(lh(i), lh(i + vec3(1, 0, 0)), f.x), mix(lh(i + vec3(0, 1, 0)), lh(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(lh(i + vec3(0, 0, 1)), lh(i + vec3(1, 0, 1)), f.x), mix(lh(i + vec3(0, 1, 1)), lh(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }
        float lPlate; float lGrime;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float n1 = ln(vObjP * 0.12), n2 = ln(vObjP * 0.6), n3 = ln(vObjP * 2.3);
          lGrime = n1 * 0.6 + n2 * 0.3 + n3 * 0.1;
          // plate seams: rings along the body and staggered lateral cuts
          float ring = abs(fract(vObjP.z / 4.6 + n1 * 0.15) - 0.5);
          float cut = abs(fract((vObjP.x * 0.8 + vObjP.y) / 6.5 + floor(vObjP.z / 4.6) * 0.37) - 0.5);
          lPlate = smoothstep(0.47, 0.495, max(ring, cut));
          diffuseColor.rgb *= (0.72 + 0.55 * lGrime) * (1.0 - lPlate * 0.6);
          // pitting and scratches catch light
          diffuseColor.rgb += vec3(0.05, 0.045, 0.04) * smoothstep(0.82, 0.95, n3);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + (lGrime - 0.5) * 0.35 + lPlate * 0.25, 0.18, 1.0);`);
  };
  m.customProgramCacheKey = () => 'leviathan-armor-v1';
  return m;
}

// partial open cylinder along +Z; arc centred on the top (+Y) when top=true
function shell(r0, r1, len, arc, top, radial = 20) {
  const start = top ? Math.PI - arc / 2 : -arc / 2;
  const g = new THREE.CylinderGeometry(r0, r1, len, radial, 2, true, start, arc);
  g.rotateX(Math.PI / 2);
  return g;
}

export function radiusAt(i, n = INVASION.bodySegments) {
  const u = i / (n - 1);
  const p = u < 0.2 ? 0.78 + 0.22 * (u / 0.2) : u < 0.45 ? 1 : 1 - 0.78 * Math.pow((u - 0.45) / 0.55, 1.3);
  return INVASION.maxRadius * p;
}

function buildSegment(i, n, S) {
  const R = radiusAt(i, n);
  const body = new Bag();
  const glow = new Bag();
  const tint = (c, k) => c.map((v) => v * k);
  const shade = 0.9 + ((i * 37) % 7) / 30;
  // flesh core (slightly flattened)
  body.add(new THREE.CylinderGeometry(R * 0.9, R * 0.84, S * 1.38, 18, 1, false).rotateX(Math.PI / 2), M(0, 0, 0, 1, 0.9, 1), C.flesh);
  // dorsal carapace, shifted forward so plates overlap like scales
  body.add(shell(R * 1.05, R * 0.97, S * 1.08, 3.7, true), M(0, R * 0.02, -S * 0.08, 1, 0.94, 1), tint(C.armor, shade));
  body.add(shell(R * 1.09, R * 1.07, S * 0.14, 3.75, true), M(0, R * 0.02, S * 0.42, 1, 0.94, 1), C.armorDark);
  // central keel ridge
  body.add(new THREE.BoxGeometry(R * 0.16, R * 0.12, S * 1.0), M(0, R * 0.99, -S * 0.08), C.armorLight);
  // belly plates + ribs
  body.add(shell(R * 0.98, R * 0.93, S * 1.04, 1.9, false, 12), M(0, -R * 0.02, -S * 0.05, 1, 0.92, 1), C.belly);
  for (const z of [-0.38, 0, 0.38]) body.add(new THREE.BoxGeometry(R * 0.95, R * 0.08, S * 0.1), M(0, -R * 0.9, z * S), C.armorDark);
  // side machinery: conduit pipes, armour blocks, vent grilles
  for (const side of [-1, 1]) {
    body.add(new THREE.CylinderGeometry(R * 0.055, R * 0.055, S * 1.2, 8).rotateX(Math.PI / 2), M(side * R * 0.93, -R * 0.12, 0), C.metal);
    body.add(new THREE.CylinderGeometry(R * 0.035, R * 0.035, S * 1.2, 6).rotateX(Math.PI / 2), M(side * R * 0.9, -R * 0.3, 0), C.metal);
    body.add(new THREE.BoxGeometry(R * 0.14, R * 0.22, S * 0.32), M(side * R * 0.96, R * 0.3, -S * 0.25, 1, 1, 1, 0, 0, side * 0.35), C.armorDark);
    body.add(new THREE.BoxGeometry(R * 0.12, R * 0.16, S * 0.22), M(side * R * 0.97, R * 0.3, S * 0.2, 1, 1, 1, 0, 0, side * 0.35), C.armor);
    // glowing seam under the plate rim
    glow.add(new THREE.BoxGeometry(R * 0.05, R * 0.05, S * 0.7), M(side * R * 0.83, R * 0.55, S * 0.38, 1, 1, 1, 0, 0, side * 0.6), tint(GLOW, 1.6));
    const bay = i >= 3 && i <= 13;
    if (bay) {
      // deployment bay: armoured frame + hot slit the soldiers drop out of
      body.add(new THREE.BoxGeometry(R * 0.12, R * 0.36, S * 0.6), M(side * R * 0.95, -R * 0.2, 0), C.armorDark);
      glow.add(new THREE.BoxGeometry(R * 0.05, R * 0.24, S * 0.48), M(side * R * 1.01, -R * 0.2, 0), tint(GLOW, 2.6));
      for (const z of [-0.2, 0, 0.2]) body.add(new THREE.BoxGeometry(R * 0.06, R * 0.3, S * 0.03), M(side * R * 1.03, -R * 0.2, z * S), C.metal);
    }
  }
  // tail flukes on the last segment
  if (i === n - 1) {
    for (const side of [-1, 1]) {
      const fl = new THREE.ConeGeometry(R * 1.1, R * 6.5, 4, 1);
      body.add(fl, M(side * R * 1.6, 0, S * 1.3, 1, 1, 0.12, Math.PI / 2, side * 0.62, 0), C.armor);
      body.add(fl, M(side * R * 1.6, R * 0.05, S * 1.3, 0.9, 0.9, 0.04, Math.PI / 2, side * 0.62, 0), C.armorLight);
    }
    body.add(new THREE.ConeGeometry(R * 0.9, R * 4.5, 6), M(0, 0, S * 1.6, 1, 1, 0.7, Math.PI / 2, 0, 0), C.armorDark);
    glow.add(new THREE.SphereGeometry(R * 0.3, 8, 6), M(0, 0, S * 0.55), tint(GLOW, 1.4));
  }
  return { body: body.build(), glow: glow.build(), R };
}

function buildHead() {
  const skull = new Bag(), jaw = new Bag(), glow = new Bag(), jawGlow = new Bag();
  const W = 19, H = 14, L = 30;
  // cranium + armoured cap
  skull.add(new THREE.SphereGeometry(1, 30, 18, 0, Math.PI * 2, 0, Math.PI * 0.58), M(0, 2, -24, W, H, L), C.armor);
  skull.add(new THREE.SphereGeometry(1, 30, 12, 0, Math.PI * 2, 0, Math.PI * 0.34), M(0, 4.5, -22, W * 1.06, H * 1.05, L * 0.94), C.armorLight);
  // palate (roof of the mouth)
  skull.add(new THREE.SphereGeometry(1, 20, 8), M(0, -2.2, -26, W * 0.86, 1.6, L * 0.86), C.fleshRed);
  // snout
  skull.add(new THREE.ConeGeometry(9, 16, 12), M(0, 0.5, -57, 1, 0.62, 1, -Math.PI / 2, 0, 0), C.armor);
  skull.add(new THREE.BoxGeometry(3, 3, 22), M(0, 7.5, -48, 1, 1, 1, 0.18, 0, 0), C.armorDark);
  // brow ridges and eye sockets
  for (const s of [-1, 1]) {
    skull.add(new THREE.BoxGeometry(6, 3.2, 20), M(s * 10.5, 9, -35, 1, 1, 1, 0.08, s * 0.22, s * 0.32), C.armorDark);
    skull.add(new THREE.BoxGeometry(2.5, 6, 13), M(s * 15.5, 4, -33, 1, 1, 1, 0, s * 0.18, 0), C.armorDark);
    for (const [y, z] of [[6, -40], [4.2, -33.5], [3, -27]]) glow.add(new THREE.SphereGeometry(1.5, 10, 8), M(s * (13.8 + (z + 40) * 0.04), y, z), [GLOW[0] * 3, GLOW[1] * 2.2, GLOW[2] * 1.5]);
    // horn crest sweeping back
    [[14, -16, 24, 2.6], [12, -6, 19, 2.2], [10, 3, 15, 1.9]].forEach(([y, z, len, r], k) => {
      skull.add(new THREE.ConeGeometry(r, len, 6), M(s * (6 + k * 1.5), y, z + len * 0.35, 1, 1, 1, Math.PI / 2 - 0.42, s * 0.25, 0), k ? C.armorDark : C.bone);
    });
    // cheek plates
    skull.add(new THREE.BoxGeometry(2, 9, 26), M(s * 17.5, -0.5, -20, 1, 1, 1, 0, s * 0.08, s * 0.12), C.armor);
    // upper teeth along the rim
    for (let k = 0; k < 9; k++) {
      const z = -61 + k * 3.6;
      const x = s * Math.min(15, 4 + (z + 61) * 0.42);
      skull.add(new THREE.ConeGeometry(0.9 + k * 0.06, 4.2 + (k % 3), 5), M(x, -3.2, z, 1, 1, 1, Math.PI, 0, 0), C.bone);
    }
  }
  skull.add(new THREE.ConeGeometry(1.4, 7, 5), M(0, -2.8, -63, 1, 1, 1, Math.PI + 0.3, 0, 0), C.bone);
  // neck collar bridging to the first segment
  skull.add(new THREE.CylinderGeometry(19, 22, 16, 18, 1, true).rotateX(Math.PI / 2), M(0, 1, 2, 1, 0.9, 1), C.flesh);
  skull.add(shell(23, 22, 12, 3.6, true), M(0, 1.5, 1, 1, 0.92, 1), C.armorDark);

  // lower jaw (pivot sits at the hinge, jaw extends to -Z)
  jaw.add(new THREE.SphereGeometry(1, 26, 10, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), M(0, 0, -26, 16.5, 8.5, 31), C.armor);
  jaw.add(new THREE.SphereGeometry(1, 18, 6), M(0, -0.8, -24, 13.5, 1.2, 26), C.fleshRed);   // tongue / floor
  jaw.add(new THREE.BoxGeometry(5, 3, 20), M(0, -8.6, -32, 1, 1, 1, -0.08, 0, 0), C.armorDark);  // chin keel
  for (const s of [-1, 1]) {
    for (let k = 0; k < 9; k++) {
      const z = -53 + k * 3.7;
      const x = s * Math.min(14, 3 + (z + 55) * 0.42);
      jaw.add(new THREE.ConeGeometry(0.85 + k * 0.05, 3.8 + (k % 2) * 1.5, 5), M(x, 1.2, z), C.bone);
    }
    // mandible tusks
    jaw.add(new THREE.ConeGeometry(1.8, 14, 6), M(s * 13, -4, -50, 1, 1, 1, -Math.PI / 2 - 0.35, s * -0.25, 0), C.bone);
    jaw.add(new THREE.BoxGeometry(2.4, 7, 30), M(s * 15.5, -3.5, -24, 1, 1, 1, 0, s * 0.06, s * -0.1), C.armorDark);
  }
  // furnace glow down the throat (seen when the jaw opens)
  jawGlow.add(new THREE.SphereGeometry(5.5, 12, 8), M(0, 0.5, -9, 1.4, 0.7, 1), [GLOW[0] * 2.4, GLOW[1] * 1.6, GLOW[2]]);
  glow.add(new THREE.SphereGeometry(4.5, 12, 8), M(0, -2.6, -10, 1.6, 0.4, 1.2), [GLOW[0] * 1.8, GLOW[1] * 1.2, GLOW[2]]);
  return { skull: skull.build(), jaw: jaw.build(), glow: glow.build(), jawGlow: jawGlow.build() };
}

function finGeometry() {
  // a swept blade: square pyramid flattened into a fin, base at y=0
  const g = new THREE.ConeGeometry(0.5, 1, 4, 1);
  g.translate(0, 0.5, 0);
  g.scale(0.16, 1, 1);
  g.translate(0, 0, 0.18);
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < g.attributes.position.count; i++) {
    const y = g.attributes.position.getY(i);
    const k = 0.35 + 0.25 * (1 - y);
    c[i * 3] = C.armor[0] * k * 2.2; c[i * 3 + 1] = C.armor[1] * k * 2.1; c[i * 3 + 2] = C.armor[2] * k * 2;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

function pectoralGeometry(R) {
  const span = R * 2.6, chord = R * 1.5;
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(span * 0.55, -chord * 0.05);
  s.lineTo(span, -chord * 0.38);
  s.lineTo(span * 0.9, -chord * 0.55);
  s.lineTo(span * 0.55, -chord * 0.62);
  s.lineTo(span * 0.3, -chord * 0.95);
  s.lineTo(0, -chord);
  const g = new THREE.ExtrudeGeometry(s, { depth: 1.6, bevelEnabled: true, bevelThickness: 0.6, bevelSize: 0.8, bevelSegments: 1 });
  g.rotateX(-Math.PI / 2);
  const bag = new Bag();
  bag.add(g, M(), C.armor);
  // ribs on the membrane
  for (let k = 0; k < 4; k++) {
    const a = -0.1 - k * 0.22;
    bag.add(new THREE.BoxGeometry(span * (0.9 - k * 0.15), 1.4, 1.2), M(span * (0.45 - k * 0.07), 1.4, chord * (0.12 + k * 0.2), 1, 1, 1, 0, a, 0), C.armorDark);
  }
  return bag.build();
}

// ---------------------------------------------------------------------------
let SHARED = null;  // geometry is built once and reused across invasions
function sharedAssets() {
  if (SHARED) return SHARED;
  const n = INVASION.bodySegments, S = INVASION.segmentSpacing;
  const segs = [];
  for (let i = 0; i < n; i++) segs.push(buildSegment(i, n, S));
  SHARED = {
    segs,
    head: buildHead(),
    fin: finGeometry(),
    pectoral: pectoralGeometry(radiusAt(2)),
    armor: armorMaterial(),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
  SHARED.armor.clippingPlanes = [CLIP];
  SHARED.glow.clippingPlanes = [CLIP];
  return SHARED;
}

const TRAIL_STEP = 1.0;
const TRAIL_CAP = 520;

export class Leviathan {
  constructor(scene, world, fx, damage, hooks = {}) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.damage = damage;
    this.hooks = hooks;   // { onImpact(point, strength), onDamaged(part), onStateChange(name) }
    const A = sharedAssets();
    this.A = A;
    const n = INVASION.bodySegments;
    this.n = n;
    this.S = INVASION.segmentSpacing;

    this.root = new THREE.Group();
    this.root.name = 'leviathan';
    scene.add(this.root);

    // head
    this.head = new THREE.Group();
    this.head.add(new THREE.Mesh(A.head.skull, A.armor));
    this.head.add(new THREE.Mesh(A.head.glow, A.glow));
    this.jaw = new THREE.Group();
    this.jaw.position.set(0, -2.5, -8);
    this.jaw.add(new THREE.Mesh(A.head.jaw, A.armor));
    this.jaw.add(new THREE.Mesh(A.head.jawGlow, A.glow));
    this.head.add(this.jaw);
    this.root.add(this.head);

    // body
    this.segs = [];
    for (let i = 0; i < n; i++) {
      const g = new THREE.Group();
      const sa = A.segs[i];
      g.add(new THREE.Mesh(sa.body, A.armor));
      if (sa.glow) g.add(new THREE.Mesh(sa.glow, A.glow));
      this.root.add(g);
      this.segs.push({
        group: g, R: sa.R, pos: new THREE.Vector3(), prev: new THREE.Vector3(),
        right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0), back: new THREE.Vector3(0, 0, 1),
        jolt: new THREE.Vector3(), joltV: new THREE.Vector3(), hitCd: 0, lastHit: new THREE.Vector3(1e9, 0, 0),
        speed: 0, fallV: new THREE.Vector3(), spin: new THREE.Vector3(), down: false, hidden: false,
      });
    }
    // pectoral fins on segment 2
    this.pecs = [];
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      const R2 = this.segs[2].R;
      pivot.position.set(side * R2 * 0.85, -R2 * 0.25, -this.S * 0.15);
      const mesh = new THREE.Mesh(A.pectoral, A.armor);
      mesh.scale.x = side;
      pivot.add(mesh);
      this.segs[2].group.add(pivot);
      this.pecs.push({ pivot, side });
    }
    // dorsal spines: one instanced draw for the whole ridge
    this.fins = [];
    for (let i = 0; i < n - 1; i++) {
      const R = this.segs[i].R;
      this.fins.push({ seg: i, x: 0, y: R * 0.98, z: -this.S * 0.1, h: R * (i < 4 ? 0.95 : 0.75), d: R * 0.7, lean: 0.55, phase: i * 0.55 });
      if (i % 2 === 0 && i < n - 3) {
        for (const s of [-1, 1]) this.fins.push({ seg: i, x: s * R * 0.62, y: R * 0.72, z: this.S * 0.15, h: R * 0.42, d: R * 0.35, lean: 0.7, roll: s * 0.6, phase: i * 0.55 + 1 });
      }
    }
    this.finMesh = new THREE.InstancedMesh(A.fin, A.armor, this.fins.length);
    this.finMesh.frustumCulled = false;
    this.finMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.finMesh);
    this.root.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });

    // spawn bays (segments 3..13, both flanks)
    this.bays = [];
    for (let i = 3; i <= 13; i++) for (const side of [-1, 1]) this.bays.push({ seg: i, side });

    // motion state
    this.p = new THREE.Vector3();
    this.fwd = new THREE.Vector3(0, 0, -1);
    this.speed = 60;
    this.vel = new THREE.Vector3();
    this.bank = 0;
    this.yawRate = 0;
    this.turnRate = 0.3;
    this.targetSpeed = 60;
    this.target = new THREE.Vector3();
    this.accel = 14;
    this.maxClimb = 0.55;
    this.maxDive = 0.6;
    this.jawOpen = 0;
    this.jawTarget = 0;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.lookAt = null;          // Vector3 the head turns toward
    this.bristle = 0;
    this.swimT = 0;
    this.time = 0;
    this.recoil = 0;
    this.flinch = 0;
    this.bayFlash = 0;
    this.impactTokens = 4;
    this.trail = new Float32Array(TRAIL_CAP * 3);
    this.trailBank = new Float32Array(TRAIL_CAP);
    this.trailHead = 0;
    this.trailCount = 0;
    this.last = new THREE.Vector3();
    this.parts = [];
    for (let i = 0; i < n + 2; i++) this.parts.push({ center: new THREE.Vector3(), r: 1, mult: 1, kind: 'body' });
    this.casters = [];
    for (let i = 0; i < 20; i++) this.casters.push(new THREE.Vector4());
    this.dead = false;
    this.finished = false;
    this.st = null;
    this.towers = this._findTowers();
  }

  // ---------------------------------------------------------------- setup
  _findTowers() {
    const out = [];
    const seen = new Set();
    for (const c of this.world.colliders) {
      if (c.tag !== 'building' || c.min.y > 1) continue;
      const x = (c.min.x + c.max.x) / 2, z = (c.min.z + c.max.z) / 2;
      const key = `${Math.round(x)},${Math.round(z)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const h = this.world.supportHeight(x, z);
      if (h < 105) continue;
      out.push({ x, z, h, w: c.max.x - c.min.x, d: c.max.z - c.min.z, c });
    }
    return out;
  }

  // world height above which the creature is cut away (null: none)
  setClip(y) {
    this.clipY = y;
    CLIP.constant = y === null ? NO_CLIP : y;
  }

  spawn(pos, facing, opts = {}) {
    this.setClip(opts.portal ? opts.portal.y : null);
    this.portal = opts.portal ? opts.portal.clone() : null;
    this.p.copy(pos);
    this.fwd.copy(facing).normalize();
    this.speed = 70;
    this.trailCount = 0;
    this.trailHead = 0;
    // pre-lay a straight trail behind the head
    const back = _v1.copy(this.fwd).negate();
    for (let k = Math.floor(INVASION.length / TRAIL_STEP) + 40; k >= 1; k--) {
      this._push(_v2.copy(this.p).addScaledVector(back, k * TRAIL_STEP), 0);
    }
    this.last.copy(this.p).addScaledVector(back, TRAIL_STEP);
    this._push(this.last, 0);
    this.dead = false;
    this.finished = false;
    this.root.visible = true;
    for (const s of this.segs) { s.down = false; s.hidden = false; s.group.visible = true; s.jolt.set(0, 0, 0); s.joltV.set(0, 0, 0); }
    this.A.glow.color.setScalar(1);
    this._enter(this.portal ? 'emerge' : 'arrive');
    this._pose(0);
    for (const s of this.segs) s.prev.copy(s.pos);
  }

  // the whole body has left the portal (tail below its plane)
  get emerged() {
    if (this.clipY == null) return true;
    const tail = this.segs[this.n - 1];
    return tail.pos.y < this.clipY - 45;   // flukes trail ~40 m behind the last segment
  }

  dispose() {
    this.setClip(null);
    this.scene.remove(this.root);
    this.finMesh.dispose();
  }

  _push(p, bank) {
    const i = this.trailHead;
    this.trail[i * 3] = p.x; this.trail[i * 3 + 1] = p.y; this.trail[i * 3 + 2] = p.z;
    this.trailBank[i] = bank;
    this.trailHead = (i + 1) % TRAIL_CAP;
    this.trailCount = Math.min(TRAIL_CAP, this.trailCount + 1);
  }

  // point on the travelled path, `d` metres behind the head
  _trailAt(d, out) {
    const newest = (this.trailHead - 1 + TRAIL_CAP) % TRAIL_CAP;
    const nx = this.trail[newest * 3], ny = this.trail[newest * 3 + 1], nz = this.trail[newest * 3 + 2];
    const h0 = Math.hypot(this.p.x - nx, this.p.y - ny, this.p.z - nz);
    if (d <= h0) {
      const t = h0 > 1e-4 ? d / h0 : 0;
      out.set(this.p.x + (nx - this.p.x) * t, this.p.y + (ny - this.p.y) * t, this.p.z + (nz - this.p.z) * t);
      return this.trailBank[newest];
    }
    const k = (d - h0) / TRAIL_STEP;
    const maxK = this.trailCount - 2;
    const kk = Math.min(k, maxK);
    const i0 = Math.floor(kk), f = kk - i0;
    const a = (newest - i0 + TRAIL_CAP * 2) % TRAIL_CAP, b = (a - 1 + TRAIL_CAP) % TRAIL_CAP;
    out.set(
      this.trail[a * 3] + (this.trail[b * 3] - this.trail[a * 3]) * f,
      this.trail[a * 3 + 1] + (this.trail[b * 3 + 1] - this.trail[a * 3 + 1]) * f,
      this.trail[a * 3 + 2] + (this.trail[b * 3 + 2] - this.trail[a * 3 + 2]) * f,
    );
    if (k > maxK) {
      // older than the buffer: extend straight back
      const c = (b - 1 + TRAIL_CAP) % TRAIL_CAP;
      _v3.set(this.trail[b * 3] - this.trail[c * 3], this.trail[b * 3 + 1] - this.trail[c * 3 + 1], this.trail[b * 3 + 2] - this.trail[c * 3 + 2]).normalize();
      out.addScaledVector(_v3, (k - maxK) * TRAIL_STEP);
    }
    return this.trailBank[a] + (this.trailBank[b] - this.trailBank[a]) * f;
  }

  // ------------------------------------------------------------ behaviour
  // the area the creature hunts in: around the player, inside the city
  _arena(player) {
    const c = _v3.copy(player ? player.position : this.p);
    c.x = THREE.MathUtils.clamp(c.x, -800, 800);
    c.z = THREE.MathUtils.clamp(c.z, -900, 800);
    return c;
  }

  _clampCity(v) {
    v.x = THREE.MathUtils.clamp(v.x, -1080, 1080);
    v.z = THREE.MathUtils.clamp(v.z, -1150, 1080);
    return v;
  }

  _pickTower(near, minD = 0, maxD = 800) {
    const cands = this.towers.filter((t) => {
      const d = Math.hypot(t.x - near.x, t.z - near.z);
      return d > minD && d < maxD;
    });
    if (!cands.length) return null;
    // prefer tall ones roughly ahead
    let best = null, score = -Infinity;
    for (let k = 0; k < 8; k++) {
      const t = cands[Math.floor(Math.random() * cands.length)];
      const ahead = _v1.set(t.x - this.p.x, 0, t.z - this.p.z).normalize().dot(_v2.set(this.fwd.x, 0, this.fwd.z).normalize());
      const s = t.h * 0.01 + ahead * 1.2 + Math.random();
      if (s > score) { score = s; best = t; }
    }
    return best;
  }

  _enter(name, data = {}) {
    const prevName = this.st ? this.st.name : null;
    const st = this.st = { name, t: 0, prev: prevName, ...data };
    const P = this.player;
    const arena = this._arena(P);
    this.lookAt = null;
    this.jawTarget = 0.05;
    this.bristle = 0;
    this.maxClimb = 0.55; this.maxDive = 0.6; this.accel = 14;
    switch (name) {
      case 'emerge':
        // straight down out of the portal, then pull out over the city
        this.turnRate = 0; this.targetSpeed = 62; this.accel = 8;
        this.speed = 48;
        this.target.copy(this.p).addScaledVector(this.fwd, 400);
        this.jawTarget = 0.6;
        st.roared = false;
        break;
      case 'arrive':
        this.turnRate = 0.3; this.targetSpeed = 75;
        this.target.copy(arena).setY(300);
        break;
      case 'roar':
        this.turnRate = 0.35; this.targetSpeed = 22; this.accel = 20;
        this.target.copy(this.p).addScaledVector(this.fwd, 300).setY(Math.max(this.p.y, 140));
        if (P) this.lookAt = P.position;
        st.dur = 3.4;
        st.roared = false;
        break;
      case 'highPass': {
        this.turnRate = 0.32; this.targetSpeed = rand(55, 75);
        const a = Math.atan2(this.fwd.x, this.fwd.z) + rand(-1.1, 1.1);
        const r = rand(350, 700);
        this.target.set(arena.x + Math.sin(a) * r, rand(290, 390), arena.z + Math.cos(a) * r);
        this._clampCity(this.target);
        st.dur = rand(14, 20);
        break;
      }
      case 'dive': {
        this.turnRate = 0.48; this.targetSpeed = 100; this.maxDive = 0.8; this.accel = 22;
        const dir = _v1.copy(arena).sub(this.p).setY(0);
        if (dir.lengthSq() < 1) dir.set(this.fwd.x, 0, this.fwd.z);
        dir.normalize();
        this.target.copy(this.p).addScaledVector(dir, rand(380, 520)).setY(rand(85, 130));
        this._clampCity(this.target);
        this.jawTarget = 0.35;
        st.dur = 11;
        break;
      }
      case 'weave': {
        // fly down a street canyon between the towers, slaloming
        this.turnRate = 0.55; this.targetSpeed = rand(52, 66);
        const L = this.world.layout;
        const roads = [];
        const hd = _v1.set(this.fwd.x, 0, this.fwd.z).normalize();
        for (const r of L.ns) if (Math.abs(r.pos) < 1000) roads.push({ axis: 'ns', pos: r.pos, w: r.width, align: Math.abs(hd.z) });
        for (const r of L.ew) if (Math.abs(r.pos) < 1000) roads.push({ axis: 'ew', pos: r.pos, w: r.width, align: Math.abs(hd.x) });
        let best = null, bs = -Infinity;
        for (const r of roads) {
          const off = r.axis === 'ns' ? Math.abs(this.p.x - r.pos) : Math.abs(this.p.z - r.pos);
          const s = r.align * 3 - off / 150 + (r.w > 20 ? 0.6 : 0) + Math.random() * 0.5;
          if (s > bs) { bs = s; best = r; }
        }
        st.road = best;
        st.dir = best.axis === 'ns' ? Math.sign(hd.z || 1) : Math.sign(hd.x || 1);
        st.alt = rand(70, 105);
        st.travel = 0;
        st.dur = 20;
        this.jawTarget = 0.2;
        break;
      }
      case 'circle': {
        const t = data.tower || this._pickTower(arena, 0, 700);
        if (!t) return this._enter('highPass');
        st.tower = t;
        st.rad = Math.max(t.w, t.d) / 2 + rand(42, 60);
        st.alt = Math.min(t.h * 0.65, 210);
        st.ang = Math.atan2(this.p.z - t.z, this.p.x - t.x);
        st.dir = Math.random() < 0.5 ? 1 : -1;
        st.swept = 0;
        this.turnRate = 0.65; this.targetSpeed = rand(48, 58);
        st.dur = 28;
        break;
      }
      case 'inspect': {
        const t = data.tower || this._pickTower(this.p, 120, 650);
        if (!t) return this._enter('highPass');
        st.tower = t;
        // approach the face that looks toward the creature
        const dx = this.p.x - t.x, dz = this.p.z - t.z;
        const n = Math.abs(dx) / t.w > Math.abs(dz) / t.d ? _v1.set(Math.sign(dx), 0, 0) : _v1.set(0, 0, Math.sign(dz));
        st.normal = n.clone();
        st.face = new THREE.Vector3(t.x + n.x * t.w / 2, Math.min(t.h * rand(0.45, 0.75), t.h - 20), t.z + n.z * t.d / 2);
        st.stand = st.face.clone().addScaledVector(n, 70);
        this.lookAt = st.face;
        this.turnRate = 0.5; this.targetSpeed = 45;
        st.dur = 22;
        st.hold = 0;
        break;
      }
      case 'charge': {
        const t = data.tower || this._pickTower(this.p, 160, 600);
        if (!t) return this._enter('climb');
        st.tower = t;
        const y = data.face ? data.face.y : Math.min(t.h * 0.6, t.h - 15);
        st.aim = new THREE.Vector3(t.x, y, t.z);
        st.windup = data.face ? 1.6 : 0.6;
        st.hit = false;
        this.lookAt = st.aim;
        this.turnRate = 0.75; this.targetSpeed = 12; this.accel = 30;
        this.target.copy(st.aim);
        st.dur = 11;
        break;
      }
      case 'climb':
        this.turnRate = 0.38; this.targetSpeed = 70; this.maxClimb = 0.7;
        this.target.copy(this.p).addScaledVector(_v1.set(this.fwd.x, 0, this.fwd.z).normalize(), 420).setY(rand(320, 400));
        this._clampCity(this.target);
        st.dur = 14;
        break;
      case 'swerve': {
        this.turnRate = 0.95; this.targetSpeed = 78; this.accel = 26;
        const a = Math.atan2(this.fwd.x, this.fwd.z) + (Math.random() < 0.5 ? -1 : 1) * rand(1.7, 2.6);
        this.target.set(this.p.x + Math.sin(a) * 520, THREE.MathUtils.clamp(this.p.y + rand(-80, 60), 120, 380), this.p.z + Math.cos(a) * 520);
        this._clampCity(this.target);
        this.jawTarget = 0.25;
        st.dur = 7;
        break;
      }
      default: break;
    }
    if (this.hooks.onStateChange) this.hooks.onStateChange(name, st);
  }

  _next(name) {
    const W = {
      emerge: { highPass: 1, dive: 1 },
      arrive: { roar: 1 },
      roar: { highPass: 2, dive: 2 },
      highPass: { dive: 4, circle: 2, swerve: 1.5, inspect: 1.5, highPass: 0.6 },
      dive: { weave: 5, charge: 3, circle: 2 },
      weave: { climb: 5, swerve: 2, circle: 2 },
      circle: { inspect: 4, climb: 3, weave: 2 },
      inspect: { charge: 7, climb: 3 },
      charge: { climb: 1 },
      climb: { highPass: 3, dive: 3, swerve: 2, circle: 1.2 },
      swerve: { dive: 3, highPass: 2, circle: 2, weave: 2 },
    }[name] || { highPass: 1 };
    // don't run the same move twice in a row
    if (W[name] && Object.keys(W).length > 1) delete W[name];
    return pick(W);
  }

  _think(dt) {
    const st = this.st;
    st.t += dt;
    let done = st.t > (st.dur || 30);
    const P = this.player;
    switch (st.name) {
      case 'emerge': {
        done = false;
        const drop = this.portal.y - this.p.y;
        if (!st.roared && drop > 40) {
          st.roared = true;
          this.bristle = 1;
          sfx.roar(this.headPos(_v1), 1);
          this.hooks.onRoar?.();
        }
        if (drop < 230) {
          this.target.copy(this.p).addScaledVector(this.fwd, 400);
        } else {
          // swing out level toward the hunting ground
          this.turnRate = Math.min(0.5, this.turnRate + dt * 0.25);
          this.maxDive = 1.2;
          this.jawTarget = 0.2; this.bristle = 0;
          const a = P ? this._arena(P) : _v2.set(0, 0, 0);
          this.target.set(a.x, 230, a.z);
          const fl = _v2.copy(this.target).sub(this.p).setY(0);
          if (fl.length() < 300) this.target.addScaledVector(fl.lengthSq() > 1 ? fl.normalize() : _v2.set(this.fwd.x, 0, this.fwd.z).normalize(), 500);
          if (this.fwd.y > -0.3) done = true;
        }
        if (st.t > 30) done = true;
        break;
      }
      case 'arrive': {
        const flat = Math.hypot(this.target.x - this.p.x, this.target.z - this.p.z);
        if (P) this.target.copy(this._arena(P)).setY(300);
        if (flat < 420) done = true;
        break;
      }
      case 'roar':
        if (!st.roared && st.t > 0.5) {
          st.roared = true;
          this.jawTarget = 0.75; this.bristle = 1;
          sfx.roar(this.headPos(_v1), 1);
          this.hooks.onRoar?.();
        }
        if (st.t > 2.8) { this.jawTarget = 0.1; this.bristle = 0; }
        break;
      case 'highPass':
        if (this.p.distanceTo(this.target) < 110) done = true;
        break;
      case 'dive':
        if (this.p.y < this.target.y + 25 || this.p.distanceTo(this.target) < 90) done = true;
        break;
      case 'weave': {
        const r = st.road;
        // carrot 160 m down the road, with a slalom
        const along = r.axis === 'ns' ? this.p.z : this.p.x;
        const ahead = along + st.dir * 160;
        const sl = Math.sin(st.t * 0.55) * Math.min(14, r.w * 0.45);
        if (r.axis === 'ns') this.target.set(r.pos + sl, st.alt, ahead);
        else this.target.set(ahead, st.alt, r.pos + sl);
        st.travel += this.speed * dt;
        // turn back at the city edge
        if (Math.abs(ahead) > 1050 || st.travel > 720) done = true;
        break;
      }
      case 'circle': {
        const t = st.tower;
        const cur = Math.atan2(this.p.z - t.z, this.p.x - t.x);
        let dA = cur - st.ang; dA = Math.atan2(Math.sin(dA), Math.cos(dA));
        st.swept += Math.abs(dA);
        st.ang = cur;
        const a = cur + st.dir * 0.65;
        this.target.set(t.x + Math.cos(a) * st.rad, st.alt + Math.sin(st.t * 0.4) * 20, t.z + Math.sin(a) * st.rad);
        this.lookAt = _v3.set(t.x, st.alt, t.z).clone();
        if (st.swept > Math.PI * 2.1) done = true;
        break;
      }
      case 'inspect': {
        const d = this.p.distanceTo(st.face);
        this.target.copy(d > 110 ? st.stand : st.face);
        // ease in: slow right down near the wall, head turned to it
        this.targetSpeed = THREE.MathUtils.clamp((d - 40) * 0.35, 9, 45);
        this.jawTarget = d < 160 ? 0.4 + 0.25 * Math.sin(st.t * 2) : 0.1;
        if (d < 75) {
          st.hold += dt;
          this.bristle = 1;
          if (!st.growled) { st.growled = true; sfx.roar(this.headPos(_v1), 0.7); }
          if (st.hold > 2.4) {
            this._enter(Math.random() < 0.75 ? 'charge' : 'climb', { tower: st.tower, face: st.face });
            return;
          }
        }
        break;
      }
      case 'charge': {
        if (st.t < st.windup) {
          // rear back: slow, nose up, jaw wide
          this.targetSpeed = 8;
          this.jawTarget = 0.85;
          this.bristle = 1;
          this.target.copy(st.aim).y += 60;
        } else if (st.hit) {
          // bounced off: shake it off and pull up and away
          this.targetSpeed = 40; this.accel = 20; this.turnRate = 0.6;
          this.target.copy(this.p).addScaledVector(this.fwd, -150).setY(this.p.y + 220);
          this.jawTarget = 0.3;
        } else {
          if (!st.launched) { st.launched = true; sfx.roar(this.headPos(_v1), 1); }
          this.targetSpeed = 125; this.accel = 45; this.turnRate = 0.42;
          this.target.copy(st.aim);
          this.jawTarget = 0.7;
        }
        if (st.hit && st.t - st.hitT > 1.4) done = true;
        break;
      }
      case 'climb':
        if (this.p.y > 300) done = true;
        break;
      case 'swerve':
        break;
      default: break;
    }
    if (done) this._enter(this._next(st.name));
  }

  // ------------------------------------------------------------- steering
  _steer(dt) {
    // optional leash (story missions): past the radius, turn back over the arena
    if (this.leash && !(this.st && this.st.name === 'emerge')) {
      const L = this.leash;
      if (Math.hypot(this.p.x - L.c.x, this.p.z - L.c.z) > L.r) {
        this.target.set(L.c.x, 170, L.c.z);
        this.turnRate = Math.max(this.turnRate, 0.7); this.targetSpeed = Math.min(this.targetSpeed, 60);
      }
    }
    const desired = _v1.copy(this.target).sub(this.p);
    const dist = desired.length();
    if (dist > 1e-3) desired.divideScalar(dist); else desired.copy(this.fwd);
    // pitch limits
    const maxUp = Math.sin(this.maxClimb), maxDown = -Math.sin(this.maxDive);
    desired.y = THREE.MathUtils.clamp(desired.y, maxDown, maxUp);
    // never into the street
    if (this.p.y < 70) desired.y = Math.max(desired.y, (70 - this.p.y) / 40);
    const emerging = this.st && this.st.name === 'emerge';
    desired.normalize();
    const prevYaw = Math.atan2(this.fwd.x, this.fwd.z);
    const ang = this.fwd.angleTo(desired);
    if (ang > 1e-4) {
      const axis = _v2.crossVectors(this.fwd, desired);
      if (axis.lengthSq() < 1e-8) axis.set(0, 1, 0);
      axis.normalize();
      this.fwd.applyAxisAngle(axis, Math.min(ang, this.turnRate * dt));
    }
    // recoil after impacts tips the nose up
    if (this.recoil > 0) {
      this.fwd.y += this.recoil * dt * 1.6;
      this.recoil = Math.max(0, this.recoil - dt * 0.8);
    }
    if (!emerging) this.fwd.y = THREE.MathUtils.clamp(this.fwd.y, -0.8, 0.8);
    this.fwd.normalize();
    let dy = Math.atan2(this.fwd.x, this.fwd.z) - prevYaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yawRate = THREE.MathUtils.lerp(this.yawRate, dy / Math.max(dt, 1e-3), Math.min(1, dt * 3));
    const bankT = THREE.MathUtils.clamp(this.yawRate * 1.5, -0.65, 0.65);
    this.bank = THREE.MathUtils.lerp(this.bank, bankT, Math.min(1, dt * 1.4));
    // accelerate / decelerate
    const ds = this.targetSpeed - this.speed;
    this.speed += THREE.MathUtils.clamp(ds, -this.accel * dt, this.accel * dt);
    this.vel.copy(this.fwd).multiplyScalar(this.speed);
    this.p.addScaledVector(this.vel, dt);
    if (this.p.y < 58) this.p.y = 58;
    // record the path at a fixed spacing
    let guard = 0;
    while (this.last.distanceTo(this.p) >= TRAIL_STEP && guard++ < 400) {
      const step = _v2.copy(this.p).sub(this.last).normalize().multiplyScalar(TRAIL_STEP);
      this.last.add(step);
      this._push(this.last, this.bank);
    }
  }

  // ----------------------------------------------------------------- pose
  _pose(dt) {
    const n = this.n, S = this.S;
    const w = 0.55 + this.speed / 110;
    this.swimT += dt * w;
    const t = this.swimT;
    const neck = 10;
    const P = _v1;
    // place segments along the path, then add swim waves
    for (let i = 0; i < n; i++) {
      const s = this.segs[i];
      const d = neck + i * S;
      const bank = this._trailAt(d, P);
      s.bankT = bank;
      s.pos.copy(P);
    }
    // frames from the raw path (stable), then offsets along them
    for (let i = 0; i < n; i++) {
      const s = this.segs[i];
      const ahead = i === 0 ? this.p : this.segs[i - 1].base || this.p;
      s.base = s.base || new THREE.Vector3();
      s.base.copy(s.pos);
      const f = _v2.copy(ahead).sub(s.pos);
      if (f.lengthSq() < 1e-6) f.copy(this.fwd); else f.normalize();
      s.back.copy(f).negate();
      s.right.crossVectors(_up, s.back);
      if (s.right.lengthSq() < 1e-6) s.right.set(1, 0, 0);
      s.right.normalize();
      s.up.crossVectors(s.back, s.right).normalize();
      // roll into the turn
      _q.setFromAxisAngle(s.back, -s.bankT);
      s.right.applyQuaternion(_q); s.up.applyQuaternion(_q);
      const u = i / (n - 1);
      const aV = 2 + 9 * Math.pow(u, 1.4);
      const aL = 1 + 8 * Math.pow(u, 2) + (u > 0.75 ? 4 * Math.sin(this.time * 1.2) * (u - 0.75) * 4 : 0);
      const ph = t * 2.2 - i * 0.42;
      s.pos.addScaledVector(s.up, Math.sin(ph) * aV);
      s.pos.addScaledVector(s.right, Math.sin(ph * 0.72 + 1.3) * aL);
      // shudder from impacts (damped spring)
      if (dt > 0) {
        s.joltV.addScaledVector(s.jolt, -38 * dt).multiplyScalar(Math.max(0, 1 - 5 * dt));
        s.jolt.addScaledVector(s.joltV, dt);
      }
      s.pos.add(s.jolt);
    }
    // orient each segment toward the one in front (after waves => it bends)
    for (let i = 0; i < n; i++) {
      const s = this.segs[i];
      if (s.down) continue;
      const ahead = i === 0 ? this.headNeck(_v3) : this.segs[i - 1].pos;
      const f = _v2.copy(ahead).sub(s.pos);
      if (f.lengthSq() < 1e-6) f.copy(this.fwd); else f.normalize();
      const back = f.negate();
      const right = _v1.crossVectors(s.up, back);
      if (right.lengthSq() < 1e-6) right.copy(s.right);
      right.normalize();
      const up = _v3.crossVectors(back, right).normalize();
      _m.makeBasis(right, up, back);
      s.group.quaternion.setFromRotationMatrix(_m);
      s.group.position.copy(s.pos);
      s.right.copy(right); s.up.copy(up); s.back.copy(back);
    }
    // head: path frame + look offsets + its own bob
    {
      const back = _v2.copy(this.fwd).negate();
      const right = _v1.crossVectors(_up, back);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize();
      const up = _v3.crossVectors(back, right).normalize();
      _m.makeBasis(right, up, back);
      this.head.quaternion.setFromRotationMatrix(_m);
      _q.setFromAxisAngle(back, -this.bank * 0.8);
      this.head.quaternion.premultiply(_q);
      // look toward a point of interest
      let ly = Math.sin(t * 0.9) * 0.08, lp = Math.sin(t * 1.3 + 0.4) * 0.05;
      if (this.lookAt) {
        const to = _v1.copy(this.lookAt).sub(this.p).normalize();
        _q2.copy(this.head.quaternion).invert();
        to.applyQuaternion(_q2);   // into head space (forward = -z)
        ly = THREE.MathUtils.clamp(Math.atan2(-to.x, -to.z), -0.5, 0.5);
        lp = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(to.y, -1, 1)), -0.4, 0.4);
      }
      lp += this.flinch * 0.35;
      this.lookYaw = THREE.MathUtils.lerp(this.lookYaw, ly, Math.min(1, dt * 1.5));
      this.lookPitch = THREE.MathUtils.lerp(this.lookPitch, lp, Math.min(1, dt * 1.5));
      _q.setFromEuler(_e.set(this.lookPitch, this.lookYaw, 0, 'YXZ'));
      this.head.quaternion.multiply(_q);
      this.head.position.copy(this.p);
      this.head.position.y += Math.sin(t * 2.2 + 0.42) * 1.5;
    }
    // jaw
    this.jawOpen = THREE.MathUtils.lerp(this.jawOpen, this.jawTarget + Math.sin(this.time * 0.8) * 0.03, Math.min(1, dt * 3));
    this.jaw.rotation.x = -Math.max(0, this.jawOpen) * 0.75;
    // pectoral fins flap and fold with the bank
    for (const pf of this.pecs) {
      pf.pivot.rotation.z = pf.side * (0.18 * Math.sin(t * 2.2 + 0.5) - 0.1) + this.bank * 0.4;
      pf.pivot.rotation.y = pf.side * (0.12 + 0.08 * Math.sin(t * 1.1));
    }
    // dorsal spines ripple (and bristle when angry)
    for (let k = 0; k < this.fins.length; k++) {
      const F = this.fins[k];
      const s = this.segs[F.seg];
      const lean = F.lean - this.bristle * 0.45 + Math.sin(t * 3 - F.phase) * 0.12;
      _q.setFromEuler(_e.set(lean, 0, F.roll || 0, 'XYZ'));
      _q2.copy(s.group.quaternion).multiply(_q);
      _v1.set(F.x, F.y, F.z).applyQuaternion(s.group.quaternion).add(s.group.position);
      _m.compose(_v1, _q2, _v2.set(F.d, F.h, F.d));
      this.finMesh.setMatrixAt(k, _m);
    }
    this.finMesh.instanceMatrix.needsUpdate = true;
    // glowing parts breathe; bays flare during launches
    if (!this.dead) this.A.glow.color.setScalar(0.85 + 0.25 * Math.sin(this.time * 2.4) + this.bayFlash * 0.6);
  }

  headNeck(out) { return out.copy(this.p); }

  headPos(out) {
    // middle of the skull
    return out.set(0, 2, -30).applyQuaternion(this.head.quaternion).add(this.head.position);
  }

  mouthPos(out) {
    return out.set(0, -4, -50).applyQuaternion(this.head.quaternion).add(this.head.position);
  }

  bayWorld(b, outPos, outDir) {
    const s = this.segs[b.seg];
    outPos.copy(s.pos).addScaledVector(s.right, b.side * s.R * 1.06).addScaledVector(s.up, -s.R * 0.2);
    outDir.copy(s.right).multiplyScalar(b.side).addScaledVector(s.up, -0.45).normalize();
    return outPos;
  }

  // ------------------------------------------------------- hit volumes
  _updateParts() {
    const parts = this.parts;
    const hp = parts[0];
    this.headPos(hp.center); hp.r = 22; hp.kind = 'head'; hp.mult = 1.5;
    const mp = parts[1];
    this.mouthPos(mp.center); mp.r = 13; mp.kind = 'mouth'; mp.mult = this.jawOpen > 0.3 ? 2.4 : 1.2;
    for (let i = 0; i < this.n; i++) {
      const p = parts[i + 2], s = this.segs[i];
      p.center.copy(s.pos); p.r = s.R * 1.08; p.seg = i;
      p.kind = i >= 3 && i <= 13 ? 'bay' : i > this.n - 5 ? 'tail' : 'body';
      p.mult = p.kind === 'bay' ? 1.15 : p.kind === 'tail' ? 0.85 : 0.75;
    }
    // shadow casters: head + every body segment
    this.casters[0].set(hp.center.x, hp.center.y, hp.center.z, 20);
    for (let i = 0; i < this.n; i++) {
      const s = this.segs[i];
      this.casters[i + 1].set(s.pos.x, s.pos.y, s.pos.z, s.R * (s.hidden ? 0 : 1));
    }
    this.casterCount = this.n + 1;
    if (this.clipY != null) {
      for (let i = 0; i < this.n + 2; i++) {
        const part = parts[i];
        if (part.center.y > this.clipY + part.r * 0.5) part.r = 0;
      }
      for (let i = 0; i < this.casterCount; i++) if (this.casters[i].y > this.clipY) this.casters[i].w = 0;
    }
  }

  nearestPart(p) {
    let best = this.parts[0], bd = Infinity;
    for (const part of this.parts) {
      const d = part.center.distanceTo(p) - part.r;
      if (d < bd) { bd = d; best = part; }
    }
    return best;
  }

  // ------------------------------------------------ building collisions
  _collide(dt, frame) {
    const solid = this.world.solid;
    this.impactTokens = Math.min(6, this.impactTokens + dt * 4.5);
    const check = (center, r, kind, s, speed, vel) => {
      if (center.y - r > 400) return;
      solid.near(center.x - r, center.z - r, center.x + r, center.z + r, _near);
      let best = null, depth = 0;
      for (const c of _near) {
        if (c.tag !== 'building') continue;
        const hit = CityDamage.contact(center, r, c, _contact);
        if (hit && hit.depth > depth) { depth = hit.depth; best = c; }
      }
      if (!best) return;
      CityDamage.contact(center, r, best, _contact);
      const cd = s ? s : this;
      if ((cd.hitCd || 0) > 0) return;
      const charging = this.st.name === 'charge' && this.st.launched && !this.st.hit && kind !== 'body' && kind !== 'tail';
      if (!charging) {
        if (cd.lastHit && cd.lastHit.distanceTo(_contact.point) < r * 0.3) return;
        if (this.impactTokens < 1) return;
        this.impactTokens -= 1;
      }
      const sp = THREE.MathUtils.clamp(speed / 55, 0.45, 1.8);
      let strength;
      if (kind === 'head') strength = (12 + speed * 0.12) * (charging ? 1.35 : 1);
      else if (kind === 'jaw') strength = 9 + speed * 0.08;
      else strength = r * (kind === 'tail' ? 0.6 : 0.48) * sp;
      const crater = this.damage.impact(_contact.point, _contact.normal, best, strength, vel);
      if (!crater) return;
      cd.hitCd = charging ? 0.6 : 0.22;
      cd.lastHit = cd.lastHit || new THREE.Vector3();
      cd.lastHit.copy(_contact.point);
      // the creature feels it
      if (kind === 'head' || kind === 'jaw') {
        this.speed *= charging ? 0.35 : 0.95;
        this.recoil = Math.max(this.recoil, charging ? 0.55 : 0.15);
        this.flinch = 1;
        if (charging) {
          this.st.hit = true; this.st.hitT = this.st.t;
          this.hooks.onCharge?.(_contact.point.clone());
        }
      } else if (s) {
        s.joltV.addScaledVector(_contact.normal, 6 + strength * 0.4);
        this.speed *= 0.996;
      }
      this.hooks.onImpact?.(_contact.point, strength, charging);
    };
    // head and jaw every frame; body segments alternate frames
    const hs = this.speed;
    check(this.parts[0].center, 20, 'head', null, hs, this.vel);
    check(this.parts[1].center, 12, 'jaw', this.jawHit || (this.jawHit = {}), hs, this.vel);
    for (let i = frame & 1; i < this.n; i += 2) {
      const s = this.segs[i];
      if (s.hidden) continue;
      s.hitCd = Math.max(0, (s.hitCd || 0) - dt * 2);
      check(s.pos, s.R * 0.98, i > this.n - 5 ? 'tail' : 'body', s, s.speed, s.vel || this.vel);
    }
    this.hitCd = Math.max(0, (this.hitCd || 0) - dt);
    if (this.jawHit) this.jawHit.hitCd = Math.max(0, (this.jawHit.hitCd || 0) - dt);
  }

  // ------------------------------------------------------------- death
  die() {
    if (this.dead) return;
    this.dead = true;
    this.deathT = 0;
    this.chain = 0;
    this.chainT = 0;
    this.jawTarget = 0.9;
    sfx.roar(this.headPos(_v1), 1);
    for (let i = 0; i < this.n; i++) {
      const s = this.segs[i];
      s.fallV.copy(this.vel).multiplyScalar(0.6).add(_v1.set(rand(-4, 4), rand(-2, 6), rand(-4, 4)));
      s.spin.set(rand(-0.15, 0.15), rand(-0.1, 0.1), rand(-0.25, 0.25));
      s.groundT = 0;
    }
    this.headFall = this.vel.clone().multiplyScalar(0.6);
  }

  _updateDeath(dt) {
    this.deathT += dt;
    this.chainT -= dt;
    // explosions ripple head -> tail
    if (this.chainT <= 0 && this.chain <= this.n) {
      this.chainT = 0.17;
      const pos = this.chain === 0 ? this.headPos(_v1).clone() : this.segs[this.chain - 1].pos.clone();
      const big = this.chain % 4 === 0;
      this.fx.explosion(pos, big ? 4 : 2.6, big);
      if (this.chain % 3 === 0) audio.explosion(true, pos);
      this.chain++;
    }
    this.A.glow.color.setScalar(Math.max(0.05, 1 - this.deathT * 0.25));
    // everything falls; parts that hit roofs smash them, the carcass settles
    const g = 16;
    this.headFall.y -= g * dt;
    this.p.addScaledVector(this.headFall, dt);
    this.head.position.copy(this.p);
    this.head.rotateX(-dt * 0.15);
    const groundY = 8;
    if (this.p.y < groundY + 14) { this.p.y = groundY + 14; this.headFall.multiplyScalar(0.2); }
    let allDown = true;
    for (let i = 0; i < this.n; i++) {
      const s = this.segs[i];
      if (s.hidden) continue;
      allDown = false;
      s.prev.copy(s.pos);
      if (this.deathT < 0.17 * (i + 1)) {
        // still attached: drift with momentum
        s.pos.addScaledVector(s.fallV, dt);
      } else {
        s.fallV.y -= g * dt;
        s.pos.addScaledVector(s.fallV, dt);
        s.group.rotateX(s.spin.x * dt); s.group.rotateZ(s.spin.z * dt);
      }
      const floor = s.R * 0.55;
      if (s.pos.y < floor) {
        if (!s.down) {
          s.down = true;
          this.fx.dust(_v1.set(s.pos.x, 1, s.pos.z), 4 + s.R / 8);
          if (i % 3 === 0) sfx.crash(_v1, 1);
          this.hooks.onImpact?.(_v1, s.R, true);
        }
        s.pos.y = floor;
        s.fallV.set(0, 0, 0);
        s.groundT += dt;
        // after a while the wreck sinks into the rubble
        if (s.groundT > 22) {
          s.pos.y = floor - (s.groundT - 22) * 1.4;
          if (Math.random() < dt * 3) this.fx.dust(_v1.set(s.pos.x + rand(-s.R, s.R), 1, s.pos.z + rand(-s.R, s.R)), 2);
          if (s.pos.y < -s.R * 1.2) { s.hidden = true; s.group.visible = false; }
        }
      }
      s.group.position.copy(s.pos);
      s.speed = s.fallV.length();
    }
    if (this.p.y <= 23 && this.deathT > 30) this.head.visible = false;
    // keep smashing buildings on the way down
    this._collideFalling(dt);
    this.finMesh.visible = this.deathT < 2.5;
    if (allDown && !this.head.visible) {
      this.finished = true;
      this.root.visible = false;
    }
  }

  _collideFalling(dt) {
    const solid = this.world.solid;
    this.impactTokens = Math.min(4, this.impactTokens + dt * 3);
    for (const s of this.segs) {
      if (s.hidden || s.down || s.fallV.y > -5) continue;
      const r = s.R;
      solid.near(s.pos.x - r, s.pos.z - r, s.pos.x + r, s.pos.z + r, _near);
      for (const c of _near) {
        if (c.tag !== 'building') continue;
        if (!CityDamage.contact(s.pos, r, c, _contact)) continue;
        if (this.impactTokens < 1) break;
        this.impactTokens -= 1;
        this.damage.impact(_contact.point, _contact.normal, c, r * 0.8, s.fallV);
        s.fallV.multiplyScalar(0.55);
        break;
      }
    }
  }

  // --------------------------------------------------------------- update
  update(dt, frame) {
    this.time += dt;
    this.bayFlash = Math.max(0, (this.bayFlash || 0) - dt * 2.5);
    if (this.dead) {
      this._updateDeath(dt);
      this._updateParts();
      return;
    }
    this.flinch = Math.max(0, this.flinch - dt * 1.5);
    this._think(dt);
    this._steer(dt);
    for (const s of this.segs) s.prev.copy(s.pos);
    this._pose(dt);
    for (const s of this.segs) {
      s.vel = s.vel || new THREE.Vector3();
      if (dt > 0) s.vel.copy(s.pos).sub(s.prev).divideScalar(dt);
      s.speed = s.vel.length();
    }
    this._updateParts();
    this._collide(dt, frame);
    // safety: never lose the creature to a NaN
    if (!Number.isFinite(this.p.x + this.p.y + this.p.z)) {
      this.p.set(0, 320, -600);
      this.fwd.set(0, 0, 1);
      this.spawn(this.p.clone(), this.fwd.clone());
    }
  }
}

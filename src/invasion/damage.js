import * as THREE from 'three';
import { ENV } from '../shared.js';
import { INVASION } from './config.js';
import { sfx } from './sfx.js';
import { quality } from '../quality.js';
import { refreshInstanceBounds } from '../instanceBounds.js';

// ---------------------------------------------------------------------------
// Localised building destruction.
//
// The city shells are merged per-chunk meshes, so a building can't simply
// lose a sub-mesh. Instead every hit becomes a *crater*: a ragged sphere the
// facade / detail / rooftop-prop shaders carve away (discard), with
//   * a cavity mesh behind it (an inverted, clipped, jagged shell showing
//     exposed floor slabs, charred concrete and embers),
//   * broken floor slabs and rebar hanging out of the hole (static instances),
//   * physics debris (concrete chunks + glass shards) and dust/smoke.
// Repeat hits near an existing crater grow it, so damage is progressive.
// The Leviathan's soft shadow is drawn by the same shader patch: its body
// spheres are ray-tested against the sun direction per fragment.
// ---------------------------------------------------------------------------

const GPU = INVASION.gpuCraters;
const GROUP = 12;                         // craters per culling group
const NGROUPS = Math.ceil(GPU / GROUP);
const MAX_CASTERS = 24;
const CRATER_MAX_R = 46;
const FLOOR_H = 3.8;

export const DMG = {
  uCraters: { value: Array.from({ length: GPU }, () => new THREE.Vector4(0, -1e5, 0, 0)) },
  uCraterHeat: { value: new Float32Array(GPU) },
  uCraterCount: { value: 0 },
  uCraterGroups: { value: Array.from({ length: NGROUPS }, () => new THREE.Vector4(0, -1e5, 0, 0)) },
  uCasterBox: { value: new THREE.Vector4(0, 0, 0, 0) },   // shadow footprint on the plane y = uCasterY
  uCasterY: { value: 0 },
  uCasters: { value: Array.from({ length: MAX_CASTERS }, () => new THREE.Vector4(0, -1e5, 0, 0)) },
  uCasterCount: { value: 0 },
  uKTime: { value: 0 },
};

const GLSL_DMG = /* glsl */`
uniform vec4 uCraters[${GPU}];
uniform float uCraterHeat[${GPU}];
uniform int uCraterCount;
uniform vec4 uCraterGroups[${NGROUPS}];
uniform vec4 uCasterBox;
uniform float uCasterY;
uniform vec4 uCasters[${MAX_CASTERS}];
uniform int uCasterCount;
uniform float uKTime;
uniform vec3 uSunDirK;
varying vec3 vKW;
float kHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float kNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(kHash(i), kHash(i + vec3(1, 0, 0)), f.x), mix(kHash(i + vec3(0, 1, 0)), kHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(kHash(i + vec3(0, 0, 1)), kHash(i + vec3(1, 0, 1)), f.x), mix(kHash(i + vec3(0, 1, 1)), kHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// < 0: inside a hole. 0..1: scorch near a rim. heat: ember glow at fresh rims.
float kCrater(vec3 p, out float heat) {
  heat = 0.0;
  float scorch = 0.0;
  for (int g = 0; g < ${NGROUPS}; g++) {
    if (g * ${GROUP} >= uCraterCount) break;
    // skip whole groups of craters far from this fragment
    vec4 gb = uCraterGroups[g];
    vec3 gd = p - gb.xyz;
    if (dot(gd, gd) > gb.w * gb.w) continue;
  for (int j = 0; j < ${GROUP}; j++) {
    int i = g * ${GROUP} + j;
    if (i >= uCraterCount) break;
    vec4 c = uCraters[i];
    vec3 d = p - c.xyz;
    float d2 = dot(d, d);
    if (d2 > c.w * c.w * 2.6) continue;
    // ragged outline: big lumps + floor-aligned tearing
    float n = kNoise(p * (2.6 / c.w)) * 0.55 + kNoise(vec3(p.x, floor(p.y / ${FLOOR_H.toFixed(1)}) * 7.0, p.z) * 0.35) * 0.25;
    float k = sqrt(d2) / (c.w * (0.72 + n * 0.5));
    if (k < 1.0) return -1.0;
    float s = 1.0 - smoothstep(1.0, 1.6, k);
    if (s > scorch) {
      scorch = s;
      // patchy embers in a narrow band at the torn edge
      float emb = smoothstep(0.35, 0.75, kNoise(p * 0.45 + 3.7));
      heat = uCraterHeat[i] * (1.0 - smoothstep(1.0, 1.09, k)) * emb;
    }
  }
  }
  return scorch;
}
// soft analytic shadow of the creature (sphere chain vs. sun ray)
float kShadow(vec3 p) {
  // cheap reject: slide the fragment along the sun ray to the creature's
  // altitude and test against the projected footprint of its body
  if (uSunDirK.y < 0.06) return 0.0;
  vec2 q = p.xz + uSunDirK.xz * ((uCasterY - p.y) / uSunDirK.y);
  if (q.x < uCasterBox.x || q.y < uCasterBox.y || q.x > uCasterBox.z || q.y > uCasterBox.w) return 0.0;
  float occ = 0.0;
  for (int i = 0; i < ${MAX_CASTERS}; i++) {
    if (i >= uCasterCount) break;
    vec4 c = uCasters[i];
    vec3 d = c.xyz - p;
    float t = dot(d, uSunDirK);
    if (t < 0.0) continue;
    float e = length(d - uSunDirK * t);
    occ = max(occ, 1.0 - smoothstep(c.w * 0.5, c.w * 1.35, e));
  }
  return occ;
}
`;

// Chain the damage patch onto a city material (keeps its own onBeforeCompile).
export function patchCityMaterial(mat, { carve = false, shadow = true } = {}) {
  if (!mat || mat.userData.kdmg) return;
  mat.userData.kdmg = true;
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey
    ? mat.customProgramCacheKey.bind(mat) : null;
  mat.onBeforeCompile = (shader, renderer) => {
    if (prev) prev.call(mat, shader, renderer);
    Object.assign(shader.uniforms, DMG, { uSunDirK: ENV.uSunDir });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vKW;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        {
          vec4 kw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            kw = instanceMatrix * kw;
          #endif
          vKW = (modelMatrix * kw).xyz;
        }`);
    let fs = shader.fragmentShader.replace('#include <common>', `#include <common>
      ${GLSL_DMG}
      float kScorch = 0.0; float kHeat = 0.0;`);
    if (carve) {
      fs = fs
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          kScorch = kCrater(vKW, kHeat);
          if (kScorch < 0.0) discard;`)
        .replace('#include <lights_physical_fragment>', `
          diffuseColor.rgb *= 1.0 - kScorch * 0.86;
          totalEmissiveRadiance *= 1.0 - kScorch;
          totalEmissiveRadiance += vec3(1.0, 0.3, 0.06) * kHeat * (0.3 + 1.0 * kNoise(vKW * 0.9 + vec3(0.0, uKTime * 0.8, 0.0))) * 1.5;
          #include <lights_physical_fragment>`);
    }
    if (shadow) {
      fs = fs.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (uCasterCount > 0) {
          float ks = kShadow(vKW);
          // a body this size blocks the sun and a good part of the sky
          reflectedLight.directDiffuse *= 1.0 - ks;
          reflectedLight.directSpecular *= 1.0 - ks;
          reflectedLight.indirectDiffuse *= 1.0 - ks * 0.72;
          reflectedLight.indirectSpecular *= 1.0 - ks * 0.75;
        }`);
    }
    shader.fragmentShader = fs;
  };
  mat.customProgramCacheKey = () => `${prevKey ? prevKey() : mat.type}|kdmg${carve ? 'c' : ''}${shadow ? 's' : ''}`;
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _t = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _col = new THREE.Color();
const _e = new THREE.Euler();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function cavityMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, side: THREE.BackSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uKTime = DMG.uKTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aBoxMin; attribute vec3 aBoxMax; attribute float aHeat;
        varying vec3 vCW; varying vec3 vBMin; varying vec3 vBMax; varying float vHeat;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vCW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        vBMin = aBoxMin; vBMax = aBoxMax; vHeat = aHeat;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCW; varying vec3 vBMin; varying vec3 vBMax; varying float vHeat;
        uniform float uKTime;
        float cH(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float cN(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(cH(i), cH(i + vec3(1, 0, 0)), f.x), mix(cH(i + vec3(0, 1, 0)), cH(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(cH(i + vec3(0, 0, 1)), cH(i + vec3(1, 0, 1)), f.x), mix(cH(i + vec3(0, 1, 1)), cH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        // only the part of the cavity inside the building is real
        if (any(lessThan(vCW, vBMin + 0.25)) || any(greaterThan(vCW, vBMax - 0.25))) discard;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float fy = fract(vCW.y / ${FLOOR_H.toFixed(1)});
          float slab = 1.0 - smoothstep(0.1, 0.16, fy);
          float n = cN(vCW * 0.7) * 0.6 + cN(vCW * 3.1) * 0.4;
          vec3 interior = mix(vec3(0.05, 0.048, 0.045), vec3(0.16, 0.15, 0.14), n);
          // a few surviving lit offices deep inside
          float room = step(0.9, cH(floor(vCW / vec3(5.0, ${FLOOR_H.toFixed(1)}, 5.0))));
          interior += vec3(0.25, 0.2, 0.14) * room * (1.0 - slab) * 0.4;
          vec3 conc = mix(vec3(0.36, 0.35, 0.33), vec3(0.55, 0.54, 0.5), n);
          diffuseColor.rgb = mix(interior, conc, slab);
          // soot streaks
          diffuseColor.rgb *= 0.55 + 0.45 * smoothstep(0.25, 0.7, cN(vCW * 0.35 + 4.0));
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float fy = fract(vCW.y / ${FLOOR_H.toFixed(1)});
          float edge = 1.0 - smoothstep(0.0, 0.2, fy);
          float flick = 0.5 + 0.5 * sin(uKTime * 7.0 + cH(floor(vCW * 0.5)) * 40.0);
          float fire = smoothstep(0.55, 0.9, cN(vCW * 0.45 + vec3(0.0, -uKTime * 0.6, 0.0)));
          totalEmissiveRadiance += vec3(1.0, 0.36, 0.08) * vHeat * (fire * 3.2 + edge * 0.8) * (0.6 + 0.4 * flick);
        }`);
  };
  m.customProgramCacheKey = () => 'kcavity-v1';
  return m;
}

function jaggedShell() {
  const g = new THREE.IcosahedronGeometry(1, 3);
  const p = g.attributes.position;
  // displace inward only so the shell always encloses the carved hole
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i);
    const key = `${_v.x.toFixed(3)},${_v.y.toFixed(3)},${_v.z.toFixed(3)}`;
    let k = seen.get(key);
    if (k === undefined) { k = 0.9 + Math.random() * 0.1; seen.set(key, k); }
    _v.multiplyScalar(k);
    p.setXYZ(i, _v.x, _v.y, _v.z);
  }
  g.computeVertexNormals();
  return g;
}

function rockGeometry() {
  const g = new THREE.DodecahedronGeometry(0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const s = 0.75 + ((i * 7919) % 13) / 30;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * (0.6 + ((i * 31) % 7) / 14), p.getZ(i) * s);
  }
  g.computeVertexNormals();
  return g;
}

export class CityDamage {
  constructor(scene, world, fx) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.U = DMG;          // shared shader uniforms (handy for debugging)
    this.craters = [];
    this.free = [];
    for (let i = INVASION.maxCraters - 1; i >= 0; i--) this.free.push(i);
    this.newThisFrame = 0;
    this.time = 0;
    this.gpuTimer = 0;
    this.camPos = new THREE.Vector3();
    this.total = 0;

    // ---- cavities ----
    const N = INVASION.maxCraters;
    const cg = jaggedShell();
    this.boxMin = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.boxMax = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
    this.heatAttr = new THREE.InstancedBufferAttribute(new Float32Array(N), 1);
    for (const a of [this.boxMin, this.boxMax, this.heatAttr]) a.setUsage(THREE.DynamicDrawUsage);
    cg.setAttribute('aBoxMin', this.boxMin);
    cg.setAttribute('aBoxMax', this.boxMax);
    cg.setAttribute('aHeat', this.heatAttr);
    this.cavity = new THREE.InstancedMesh(cg, cavityMaterial(), N);
    this.cavity.receiveShadow = true;
    for (let i = 0; i < N; i++) this.cavity.setMatrixAt(i, ZERO);
    this.cavity.count = N;
    scene.add(this.cavity);

    // ---- hanging slabs + rebar (persist with their crater) ----
    const concMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
    this.slabs = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), concMat, N * 3);
    this.rebar = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 5), new THREE.MeshStandardMaterial({ color: 0x3b2a20, roughness: 0.6, metalness: 0.7 }), N * 4);
    for (const im of [this.slabs, this.rebar]) {
      im.castShadow = quality.key === 'high';
      im.receiveShadow = true;
      for (let i = 0; i < im.count; i++) im.setMatrixAt(i, ZERO);
      scene.add(im);
    }
    this.slabMats = new Array(N * 3).fill(null);
    this.rebarMats = new Array(N * 4).fill(null);
    // static pools (cavity, slabs, rebar) get their culling sphere rebuilt
    // whenever a crater is placed or removed or the GPU carve set changes
    this._boundsDirty = true;

    // ---- physics debris ----
    this.chunks = this._debrisPool(INVASION.debrisChunks, rockGeometry(),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.05 }), quality.key === 'high');
    this.shards = this._debrisPool(INVASION.glassShards, new THREE.BoxGeometry(1, 0.06, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x9fc4d8, roughness: 0.08, metalness: 0.9, emissive: 0x1a2a33, transparent: true, opacity: 0.85 }), false);
    const syncDamageShadows = () => {
      const enabled = quality.key === 'high';
      this.slabs.castShadow = enabled;
      this.rebar.castShadow = enabled;
      this.chunks.mesh.castShadow = enabled;
    };
    quality.onChange(syncDamageShadows);
    syncDamageShadows();
  }

  _debrisPool(n, geo, mat, shadow) {
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.castShadow = shadow;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    this.scene.add(mesh);
    mesh.setColorAt(0, _col.setRGB(1, 1, 1));
    return {
      mesh, n, cursor: 0, live: 0,
      pos: new Float32Array(n * 3), vel: new Float32Array(n * 3), rot: new Float32Array(n * 4),
      spin: new Float32Array(n * 3), size: new Float32Array(n * 3), life: new Float32Array(n), max: new Float32Array(n),
      rest: new Uint8Array(n), col: new Float32Array(n * 3).fill(1),
    };
  }

  _spawnDebris(P, pos, vel, sx, sy, sz, life, color) {
    // particle budget of the preset: fewer chunks/shards on min/low (1 = all)
    const b = quality.p.particles ?? 1;
    if (b < 1 && Math.random() > b) return;
    const i = P.cursor;
    P.cursor = (P.cursor + 1) % P.n;
    P.pos[i * 3] = pos.x; P.pos[i * 3 + 1] = pos.y; P.pos[i * 3 + 2] = pos.z;
    P.vel[i * 3] = vel.x; P.vel[i * 3 + 1] = vel.y; P.vel[i * 3 + 2] = vel.z;
    _q.setFromEuler(_e.set(Math.random() * 6, Math.random() * 6, Math.random() * 6));
    P.rot[i * 4] = _q.x; P.rot[i * 4 + 1] = _q.y; P.rot[i * 4 + 2] = _q.z; P.rot[i * 4 + 3] = _q.w;
    P.spin[i * 3] = (Math.random() - 0.5) * 9; P.spin[i * 3 + 1] = (Math.random() - 0.5) * 9; P.spin[i * 3 + 2] = (Math.random() - 0.5) * 9;
    P.size[i * 3] = sx; P.size[i * 3 + 1] = sy; P.size[i * 3 + 2] = sz;
    P.life[i] = life; P.max[i] = life;
    P.rest[i] = 0;
    if (color) { P.col[i * 3] = color.r; P.col[i * 3 + 1] = color.g; P.col[i * 3 + 2] = color.b; }
  }

  // ------------------------------------------------------------------ hits
  // Resolve a body sphere against an AABB collider: returns { point, normal }
  // on the building surface, or null when they don't touch.
  static contact(center, radius, c, out) {
    const qx = Math.max(c.min.x, Math.min(center.x, c.max.x));
    const qy = Math.max(c.min.y, Math.min(center.y, c.max.y));
    const qz = Math.max(c.min.z, Math.min(center.z, c.max.z));
    const dx = center.x - qx, dy = center.y - qy, dz = center.z - qz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > radius * radius) return null;
    out.point.set(qx, qy, qz);
    if (d2 > 1e-4) {
      // dominant axis normal (facades are axis-aligned boxes)
      const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
      if (ay > ax && ay > az) out.normal.set(0, Math.sign(dy), 0);
      else if (ax > az) out.normal.set(Math.sign(dx), 0, 0);
      else out.normal.set(0, 0, Math.sign(dz));
    } else {
      // centre inside the box: push out through the nearest face
      const f = [center.x - c.min.x, c.max.x - center.x, c.max.y - center.y, center.z - c.min.z, c.max.z - center.z];
      const k = f.indexOf(Math.min(...f));
      out.normal.set(k === 0 ? -1 : k === 1 ? 1 : 0, k === 2 ? 1 : 0, k === 3 ? -1 : k === 4 ? 1 : 0);
      if (k === 0) out.point.x = c.min.x; else if (k === 1) out.point.x = c.max.x;
      else if (k === 2) out.point.y = c.max.y; else if (k === 3) out.point.z = c.min.z; else out.point.z = c.max.z;
    }
    out.depth = radius - Math.sqrt(d2);
    return out;
  }

  // point: on the facade; normal: out of the building; radius: crater size
  // (m); vel: velocity of whatever hit it (debris inherit some of it).
  impact(point, normal, collider, radius, vel = null, { quiet = false } = {}) {
    radius = Math.min(CRATER_MAX_R, radius);
    // grow an existing crater nearby instead of stacking a new one
    let best = null, bestD = Infinity;
    for (const c of this.craters) {
      const d = c.pos.distanceTo(point);
      if (d < c.r * 0.85 + radius * 0.35 && d < bestD) { best = c; bestD = d; }
    }
    let crater;
    if (best) {
      crater = best;
      const grow = radius * 0.32;
      if (crater.r >= CRATER_MAX_R - 0.5 && crater.heat > 0.6) return crater;  // saturated, nothing new to break
      crater.r = Math.min(CRATER_MAX_R, crater.r + grow);
      crater.pos.lerp(_v.copy(point).addScaledVector(normal, -radius * 0.25), 0.25);
      crater.heat = 1;
      this._unionBox(crater, collider);
      this._placeCrater(crater, true);
    } else {
      if (this.newThisFrame >= INVASION.maxNewCratersPerFrame) return null;
      this.newThisFrame++;
      if (!this.free.length) this._recycle();
      crater = {
        slot: this.free.pop(),
        pos: point.clone().addScaledVector(normal, -radius * 0.25),
        r: radius, heat: 1, born: this.time,
        normal: normal.clone(), wall: point.clone(),
        min: collider.min.clone(), max: collider.max.clone(),
        gpu: true,
      };
      this.craters.push(crater);
      this._placeCrater(crater, true);
      this.gpuTimer = 0;   // refresh carving now
    }
    this.total++;
    this._impactFx(point, normal, radius, vel, quiet);
    return crater;
  }

  _unionBox(crater, c) {
    crater.min.min(c.min);
    crater.max.max(c.max);
  }

  _recycle() {
    // forget the crater farthest from the camera (prefer old ones)
    let worst = null, score = -Infinity;
    for (const c of this.craters) {
      const s = c.pos.distanceTo(this.camPos) + (this.time - c.born) * 2;
      if (s > score) { score = s; worst = c; }
    }
    this._remove(worst);
  }

  _remove(c) {
    const i = this.craters.indexOf(c);
    if (i >= 0) this.craters.splice(i, 1);
    this.cavity.setMatrixAt(c.slot, ZERO);
    this.cavity.instanceMatrix.needsUpdate = true;
    for (let k = 0; k < 3; k++) { this.slabMats[c.slot * 3 + k] = null; this.slabs.setMatrixAt(c.slot * 3 + k, ZERO); }
    for (let k = 0; k < 4; k++) { this.rebarMats[c.slot * 4 + k] = null; this.rebar.setMatrixAt(c.slot * 4 + k, ZERO); }
    this.slabs.instanceMatrix.needsUpdate = true;
    this.rebar.instanceMatrix.needsUpdate = true;
    this.free.push(c.slot);
    this._boundsDirty = true;
  }

  _placeCrater(c, rebuildSlabs) {
    this._boundsDirty = true;
    const s = c.slot;
    _m.compose(c.pos, _q.identity(), _s.setScalar(c.r * 1.25));
    this.cavity.setMatrixAt(s, _m);
    this.cavity.instanceMatrix.needsUpdate = true;
    this.boxMin.setXYZ(s, c.min.x, c.min.y, c.min.z);
    this.boxMax.setXYZ(s, c.max.x, c.max.y, c.max.z);
    this.heatAttr.setX(s, c.heat);
    this.boxMin.needsUpdate = this.boxMax.needsUpdate = this.heatAttr.needsUpdate = true;
    if (rebuildSlabs) this._hangingDebris(c);
  }

  _hangingDebris(c) {
    const n = c.normal;
    const roof = n.y > 0.5;
    const tangent = _t.crossVectors(_up, n);
    if (tangent.lengthSq() < 1e-3) tangent.set(1, 0, 0);
    tangent.normalize();
    const R = c.r;
    // wall-plane centre of the hole
    const wc = _p.copy(c.pos).addScaledVector(n, R * 0.25);
    for (let k = 0; k < 3; k++) {
      const idx = c.slot * 3 + k;
      if (roof) { this.slabMats[idx] = null; this.slabs.setMatrixAt(idx, ZERO); continue; }
      const dy = -R * (0.15 + 0.4 * Math.random());
      const yy = Math.round((wc.y + dy) / FLOOR_H) * FLOOR_H;
      const span = Math.sqrt(Math.max(0, (R * 0.6) ** 2 - (yy - wc.y) ** 2));
      if (span < 2) { this.slabMats[idx] = null; this.slabs.setMatrixAt(idx, ZERO); continue; }
      const along = (Math.random() - 0.5) * span;
      const w = Math.min(span * 0.9, 4 + Math.random() * R * 0.4);
      const depth = 3 + Math.random() * 5;
      const tilt = 0.2 + Math.random() * 0.6;
      // basis: x = tangent, y = up, z = normal; then droop around the tangent
      _m.makeBasis(tangent, _up, n);
      _q.setFromRotationMatrix(_m);
      _q2.setFromAxisAngle(_v.set(1, 0, 0), tilt);
      _q.multiply(_q2);
      const anchor = _v.copy(wc).addScaledVector(tangent, along).setY(yy);
      anchor.addScaledVector(n, Math.cos(tilt) * depth * 0.5).y -= Math.sin(tilt) * depth * 0.5;
      const mat = new THREE.Matrix4().compose(anchor, _q, _s.set(w, 0.45, depth));
      this.slabMats[idx] = mat;
      this.slabs.setMatrixAt(idx, mat);
      const g = 0.4 + Math.random() * 0.15;
      this.slabs.setColorAt(idx, _col.setRGB(g, g * 0.98, g * 0.94));
    }
    for (let k = 0; k < 4; k++) {
      const idx = c.slot * 4 + k;
      const a = Math.random() * Math.PI * 2;
      const rr = R * (0.55 + Math.random() * 0.12);
      const base = _v.copy(wc).addScaledVector(tangent, Math.cos(a) * rr);
      if (roof) base.set(c.pos.x + Math.cos(a) * rr, c.wall.y, c.pos.z + Math.sin(a) * rr);
      else base.y += Math.sin(a) * rr;
      const len = 2 + Math.random() * 4;
      const dir = _n.copy(n).multiplyScalar(0.6).add(_s.set(Math.random() - 0.5, Math.random() - 0.7, Math.random() - 0.5)).normalize();
      _q.setFromUnitVectors(_up, dir);
      base.addScaledVector(dir, len * 0.4);
      const mat = new THREE.Matrix4().compose(base, _q, _s.set(0.22, len, 0.22));
      this.rebarMats[idx] = mat;
      this.rebar.setMatrixAt(idx, mat);
    }
    this.slabs.instanceMatrix.needsUpdate = true;
    this.rebar.instanceMatrix.needsUpdate = true;
    if (this.slabs.instanceColor) this.slabs.instanceColor.needsUpdate = true;
  }

  _impactFx(point, normal, radius, vel, quiet) {
    const fx = this.fx;
    const k = radius / 14;
    // concrete chunks, flung out of the wall and inheriting the hitter's motion
    const nChunks = Math.min(60, Math.round(10 + radius * 1.6));
    for (let i = 0; i < nChunks; i++) {
      _p.copy(point).addScaledVector(normal, 1.5).add(_v.set((Math.random() - 0.5) * radius, (Math.random() - 0.5) * radius, (Math.random() - 0.5) * radius).multiplyScalar(0.8));
      _v.copy(normal).multiplyScalar(6 + Math.random() * 18)
        .add(_n.set((Math.random() - 0.5) * 18, Math.random() * 12 - 2, (Math.random() - 0.5) * 18));
      if (vel) _v.addScaledVector(vel, 0.25 + Math.random() * 0.25);
      const s = (0.5 + Math.random() * 2.4) * Math.min(1.6, 0.6 + k * 0.5);
      const g = 0.3 + Math.random() * 0.3;
      this._spawnDebris(this.chunks, _p, _v, s, s * (0.5 + Math.random() * 0.6), s * (0.7 + Math.random() * 0.6), 7 + Math.random() * 6, _col.setRGB(g, g * 0.97, g * 0.92));
    }
    // glass: a glittering cascade
    const nGlass = Math.min(45, Math.round(8 + radius * 1.4));
    for (let i = 0; i < nGlass; i++) {
      _p.copy(point).addScaledVector(normal, 1).add(_v.set((Math.random() - 0.5) * radius, (Math.random() - 0.3) * radius, (Math.random() - 0.5) * radius));
      _v.copy(normal).multiplyScalar(3 + Math.random() * 12).add(_n.set((Math.random() - 0.5) * 10, Math.random() * 6, (Math.random() - 0.5) * 10));
      if (vel) _v.addScaledVector(vel, 0.15);
      const s = 0.3 + Math.random() * 1.1;
      this._spawnDebris(this.shards, _p, _v, s, 1, s * 0.8, 4 + Math.random() * 4, null);
    }
    // dust: a heavy cloud blown out of the hole, then a curtain falling down the facade
    const dustCol = _col.setRGB(0.46, 0.43, 0.39);
    const puffs = Math.min(46, Math.round(14 + radius * 1.2));
    for (let i = 0; i < puffs; i++) {
      _p.copy(point).add(_v.set((Math.random() - 0.5) * radius, (Math.random() - 0.5) * radius * 0.8, (Math.random() - 0.5) * radius));
      _v.copy(normal).multiplyScalar(4 + Math.random() * 10).add(_n.set((Math.random() - 0.5) * 6, Math.random() * 3 - 1, (Math.random() - 0.5) * 6));
      fx.smokeSpawn(_p, _v, dustCol, 0.42, 5 + radius * 0.35, 7 + radius * 0.3, 4 + Math.random() * 4, 0.8);
    }
    for (let i = 0; i < 10; i++) {
      _p.copy(point).addScaledVector(normal, 3).add(_v.set((Math.random() - 0.5) * radius, -Math.random() * radius, (Math.random() - 0.5) * radius));
      fx.smokeSpawn(_p, _v.set(0, -4 - Math.random() * 5, 0), dustCol, 0.3, 6, 10, 5 + Math.random() * 3, 1.5);
    }
    fx.sparks(point.clone(), new THREE.Color(1, 0.65, 0.3));
    fx.burst(point, Math.round(10 + radius), { speed: 20 + radius, color: new THREE.Color(1, 0.55, 0.2), size: 1.4, lifetime: 0.9, gravity: 20 });
    fx.flash(point, 0xffa860, 1.2 + k, 0.25);
    if (!quiet) sfx.crash(point, Math.min(1, 0.35 + radius / 40));
  }

  // armour chips knocked off something big (weapon hits on the Leviathan)
  chip(pos, normal, count = 4) {
    for (let i = 0; i < count; i++) {
      _v.copy(normal).multiplyScalar(8 + Math.random() * 10).add(_n.set((Math.random() - 0.5) * 12, Math.random() * 8, (Math.random() - 0.5) * 12));
      const s = 0.4 + Math.random() * 0.9;
      this._spawnDebris(this.chunks, pos, _v, s, s * 0.4, s, 4 + Math.random() * 3, _col.setRGB(0.22, 0.2, 0.18));
    }
  }

  reset() {
    for (const c of this.craters.slice()) this._remove(c);
    for (const P of [this.chunks, this.shards]) { P.life.fill(0); P.mesh.count = 0; }
    DMG.uCraterCount.value = 0;
    DMG.uCasterCount.value = 0;
  }

  // ---------------------------------------------------------------- update
  update(dt, camera) {
    this.time += dt;
    this.newThisFrame = 0;
    DMG.uKTime.value = this.time;
    if (camera) this.camPos.copy(camera.position);

    // cool down craters; feed heat to the shaders
    let heatDirty = false;
    for (const c of this.craters) {
      if (c.heat > 0) {
        c.heat = Math.max(0, c.heat - dt / 55);
        this.heatAttr.setX(c.slot, c.heat);
        heatDirty = true;
      }
    }
    if (heatDirty) this.heatAttr.needsUpdate = true;

    // nearest craters get carved by the GPU (refresh twice a second)
    this.gpuTimer -= dt;
    if (this.gpuTimer <= 0) {
      this.gpuTimer = 0.5;
      this._refreshGpu();
    } else {
      for (let i = 0; i < DMG.uCraterCount.value; i++) DMG.uCraterHeat.value[i] = this._gpuList[i].heat;
    }

    this._emitSmoke(dt);
    this._stepDebris(this.chunks, dt, true);
    this._stepDebris(this.shards, dt, false);
    if (this._boundsDirty) {
      this._boundsDirty = false;
      refreshInstanceBounds(this.cavity);
      refreshInstanceBounds(this.slabs);
      refreshInstanceBounds(this.rebar);
    }
  }

  _refreshGpu() {
    const cam = this.camPos;
    // nearest craters, then ordered by 250 m cell so each group is compact
    const cell = (c) => Math.floor(c.pos.x / 250) * 1000 + Math.floor(c.pos.z / 250);
    const list = this.craters.slice().sort((a, b) => a.pos.distanceToSquared(cam) - b.pos.distanceToSquared(cam)).slice(0, GPU)
      .sort((a, b) => cell(a) - cell(b));
    this._gpuList = list;
    for (let g = 0; g < NGROUPS; g++) {
      const part = list.slice(g * GROUP, (g + 1) * GROUP);
      if (!part.length) { DMG.uCraterGroups.value[g].set(0, -1e5, 0, 0); continue; }
      const ctr = _v.set(0, 0, 0);
      for (const c of part) ctr.add(c.pos);
      ctr.divideScalar(part.length);
      let rad = 0;
      for (const c of part) rad = Math.max(rad, ctr.distanceTo(c.pos) + c.r * 1.7);
      DMG.uCraterGroups.value[g].set(ctr.x, ctr.y, ctr.z, rad);
    }
    const set = new Set(list);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      DMG.uCraters.value[i].set(c.pos.x, c.pos.y, c.pos.z, c.r);
      DMG.uCraterHeat.value[i] = c.heat;
    }
    DMG.uCraterCount.value = list.length;
    // hanging slabs only where the wall is actually carved
    let dirty = false;
    for (const c of this.craters) {
      const on = set.has(c);
      if (on === c.gpu) continue;
      c.gpu = on;
      dirty = true;
      for (let k = 0; k < 3; k++) this.slabs.setMatrixAt(c.slot * 3 + k, on && this.slabMats[c.slot * 3 + k] ? this.slabMats[c.slot * 3 + k] : ZERO);
      for (let k = 0; k < 4; k++) this.rebar.setMatrixAt(c.slot * 4 + k, on && this.rebarMats[c.slot * 4 + k] ? this.rebarMats[c.slot * 4 + k] : ZERO);
    }
    if (dirty) { this.slabs.instanceMatrix.needsUpdate = true; this.rebar.instanceMatrix.needsUpdate = true; this._boundsDirty = true; }
  }

  _emitSmoke(dt) {
    // smoke columns and trickling rubble from the closest burning holes
    let budget = 16;
    const fx = this.fx;
    for (const c of this._gpuList || []) {
      if (budget-- <= 0) break;
      if (c.heat <= 0.01) continue;
      const rate = 0.5 + c.heat * 3.5;
      if (Math.random() < rate * dt) {
        _p.copy(c.pos).addScaledVector(c.normal, c.r * 0.6).add(_v.set((Math.random() - 0.5) * c.r * 0.6, c.r * 0.3, (Math.random() - 0.5) * c.r * 0.6));
        const d = 0.09 + Math.random() * 0.06;
        fx.smokeSpawn(_p, _v.set((Math.random() - 0.5) * 2, 5 + Math.random() * 4, (Math.random() - 0.5) * 2),
          _col.setRGB(d, d * 0.95, d * 0.9), 0.5 * Math.min(1, c.heat + 0.3), 6 + c.r * 0.3, 10 + c.r * 0.4, 7 + Math.random() * 5, -0.5);
      }
      if (c.heat > 0.4 && Math.random() < c.heat * 5 * dt) {
        _p.copy(c.wall).add(_v.set((Math.random() - 0.5) * c.r, -c.r * 0.3, (Math.random() - 0.5) * c.r)).addScaledVector(c.normal, 1.5);
        const s = 0.3 + Math.random() * 1.1;
        const g = 0.35 + Math.random() * 0.2;
        this._spawnDebris(this.chunks, _p, _v.copy(c.normal).multiplyScalar(1 + Math.random() * 3), s, s * 0.7, s, 5 + Math.random() * 3, _col.setRGB(g, g, g * 0.95));
        if (Math.random() < 0.5) fx.spawn(_p.clone(), new THREE.Vector3((Math.random() - 0.5) * 3, 2 + Math.random() * 4, (Math.random() - 0.5) * 3), new THREE.Color(1, 0.45, 0.12), 1.2, 0.8, 0.96, -2);
      }
    }
  }

  _stepDebris(P, dt, rocks) {
    let n = 0;
    const solid = this.world;
    const mesh = P.mesh;
    for (let i = 0; i < P.n; i++) {
      if (P.life[i] <= 0) continue;
      P.life[i] -= dt;
      if (P.life[i] <= 0) continue;
      const o = i * 3;
      if (!P.rest[i]) {
        P.vel[o + 1] -= (rocks ? 26 : 14) * dt;
        const drag = rocks ? 0.995 : 0.97;      // glass flutters
        P.vel[o] *= drag; P.vel[o + 2] *= drag;
        P.pos[o] += P.vel[o] * dt; P.pos[o + 1] += P.vel[o + 1] * dt; P.pos[o + 2] += P.vel[o + 2] * dt;
        // stagger the floor query: it only matters near surfaces
        if (((i + this._frame) & 1) === 0 || P.vel[o + 1] < -30) {
          const floor = solid.supportHeight(P.pos[o], P.pos[o + 2], P.pos[o + 1] + 1, 2);
          if (P.pos[o + 1] < floor + 0.3) {
            P.pos[o + 1] = floor + 0.3;
            if (P.vel[o + 1] < -6 && rocks) {
              P.vel[o + 1] *= -0.28; P.vel[o] *= 0.55; P.vel[o + 2] *= 0.55;
              P.spin[o] *= 0.5; P.spin[o + 1] *= 0.5; P.spin[o + 2] *= 0.5;
            } else {
              P.rest[i] = 1;
            }
          }
        }
        // integrate spin
        _q.set(P.rot[i * 4], P.rot[i * 4 + 1], P.rot[i * 4 + 2], P.rot[i * 4 + 3]);
        _q2.setFromEuler(_e.set(P.spin[o] * dt, P.spin[o + 1] * dt, P.spin[o + 2] * dt));
        _q.multiply(_q2);
        P.rot[i * 4] = _q.x; P.rot[i * 4 + 1] = _q.y; P.rot[i * 4 + 2] = _q.z; P.rot[i * 4 + 3] = _q.w;
      } else {
        _q.set(P.rot[i * 4], P.rot[i * 4 + 1], P.rot[i * 4 + 2], P.rot[i * 4 + 3]);
      }
      // shrink away at the end of life (no popping)
      const fade = Math.min(1, P.life[i] / 1.2);
      _s.set(P.size[o] * fade, P.size[o + 1] * fade, P.size[o + 2] * fade);
      _m.compose(_p.set(P.pos[o], P.pos[o + 1], P.pos[o + 2]), _q, _s);
      mesh.setMatrixAt(n, _m);
      // compacted draw list: each particle keeps its own colour in P.col
      mesh.instanceColor.array[n * 3] = P.col[o];
      mesh.instanceColor.array[n * 3 + 1] = P.col[o + 1];
      mesh.instanceColor.array[n * 3 + 2] = P.col[o + 2];
      n++;
    }
    this._frame = (this._frame || 0) + 1;
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    refreshInstanceBounds(mesh);
  }

  // the creature's body as shadow casters [{x,y,z,r}]
  setCasters(spheres) {
    const n = Math.min(MAX_CASTERS, spheres.length);
    const L = ENV.uSunDir.value;
    let y = 0;
    for (let i = 0; i < n; i++) { DMG.uCasters.value[i].copy(spheres[i]); y += spheres[i].y; }
    DMG.uCasterCount.value = n;
    if (!n || L.y < 0.06) return;
    // footprint of the body projected along the sun onto its mean altitude;
    // padded for the slant through the 0..400 m band where surfaces are
    y /= n;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const c = spheres[i];
      const k = (y - c.y) / L.y;
      const x = c.x + L.x * k, z = c.z + L.z * k, r = c.w * 1.4;
      x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); z0 = Math.min(z0, z - r); z1 = Math.max(z1, z + r);
    }
    DMG.uCasterBox.value.set(x0, z0, x1, z1);
    DMG.uCasterY.value = y;
  }
}

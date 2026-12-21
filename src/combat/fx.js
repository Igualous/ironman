import * as THREE from 'three';
import { glowTexture } from '../fx/thrusters.js';

// ---------------------------------------------------------------------------
// Pooled visual effects for the suit's powers. Everything is allocated once
// (first use) and recycled: no geometry/material is created per shot.
//
//  EnergyBeam   tube whose radius follows r(d) = r0 + (r1 - r0)(1 - e^(-d/grow))
//               along its length d: a needle at the emitter that widens as it
//               travels (unibeam: 2 layers — hot core + noisy halo). The
//               cross-section is shaded by the view angle (soft silhouette,
//               white-hot centre line) with energy noise flowing outward.
//  LaserPool    single-mesh constant-width beams (Mark L lasers, tracers,
//               streaks), same shader, acquire()/release().
//  FlarePool    additive camera-facing glow sprites (muzzles, impacts).
//  GroundWaves  flat expanding shock rings that hug the ground.
//  MissilePool  micro-missile bodies + exhaust glow.
// ---------------------------------------------------------------------------

const BEAM_VS = /* glsl */`
  uniform float uLen, uR0, uR1, uGrow, uTime, uWobble;
  attribute float aZ;
  varying float vD;
  varying float vAng;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float d = aZ * uLen;
    float g = max(uGrow, 0.001);
    float r = uR0 + (uR1 - uR0) * (1.0 - exp(-d / g));
    r *= 1.0 + uWobble * sin(d * 0.9 - uTime * 38.0 + position.x * 3.0 + position.y * 2.0);
    vec3 p = vec3(position.xy * r, d);
    vAng = atan(position.y, position.x);
    vD = d;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vN = normalize(normalMatrix * vec3(position.xy, 0.0));
    vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;
const BEAM_FS = /* glsl */`
  uniform vec3 uColor;
  uniform float uAlpha, uTime, uSharp, uCore, uLen, uFlow, uNoise, uFadeIn, uFar, uSolid;
  varying float vD;
  varying float vAng;
  varying vec3 vN;
  varying vec3 vV;
  float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float f = abs(dot(normalize(vN), normalize(vV)));        // 1 on the centre line
    // uSolid: 0 = soft glow falloff, 1 = opaque body with only a thin soft rim
    float a = mix(pow(f, uSharp), smoothstep(0.06, 0.32, f), uSolid);
    float n = n2(vec2(vAng * 1.6 + 7.0, vD * 0.22 - uTime * uFlow)) * 0.65 + n2(vec2(vAng * 3.3, vD * 0.6 - uTime * uFlow * 1.7)) * 0.35;
    a *= mix(1.0, 0.35 + 1.1 * n, uNoise);
    a *= smoothstep(0.0, uFadeIn, vD) * (1.0 - smoothstep(uLen * 0.985, uLen, vD));
    a *= mix(1.0, 0.6 + 0.7 * smoothstep(0.0, 45.0, vD), uFar);   // the far end burns brighter
    vec3 c = mix(uColor, vec3(1.0), clamp(pow(f, 5.0) * uCore, 0.0, 1.0));
    gl_FragColor = vec4(c, clamp(a * uAlpha, 0.0, 1.0));
  }`;

const SHIMMER_FS = /* glsl */`
  uniform vec3 uColor;
  uniform float uAlpha, uTime, uLen, uFlow, uFadeIn;
  varying float vD;
  varying float vAng;
  varying vec3 vN;
  varying vec3 vV;
  float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float n2(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float f = abs(dot(normalize(vN), normalize(vV)));
    float rim = pow(1.0 - f, 1.4);                // strongest near the silhouette
    vec2 uv = vec2(vAng * 2.2, vD * 0.18 - uTime * uFlow);
    float n = n2(uv) * 0.7 + n2(uv * 2.4 + vec2(0.0, uTime * 0.7)) * 0.3;
    float bands = 0.55 + 0.45 * sin(vD * 0.55 - uTime * (uFlow * 1.8) + n * 4.5);
    float a = rim * bands * (0.35 + 0.65 * n);
    a *= smoothstep(0.0, uFadeIn, vD) * (1.0 - smoothstep(uLen * 0.96, uLen, vD));
    gl_FragColor = vec4(uColor, clamp(a * uAlpha, 0.0, 1.0));
  }`;

// unit tube along +z (aZ = 0..1), rings packed toward the emitter where the
// radius changes fastest
function beamGeometry(radial = 18, rings = 44, power = 2.4) {
  const pos = [], az = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const z = Math.pow(i / rings, power);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      pos.push(Math.cos(a), Math.sin(a), 0);
      az.push(z);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j, b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aZ', new THREE.Float32BufferAttribute(az, 1));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);   // the shader moves vertices: never cull
  return g;
}

function beamMaterial(o = {}) {
  return new THREE.ShaderMaterial({
    // solid layers blend normally so the beam body reads as an opaque rod, not a see-through glow
    transparent: true, depthWrite: false, blending: o.solid ? THREE.NormalBlending : THREE.AdditiveBlending, toneMapped: false, fog: false,
    uniforms: {
      uLen: { value: 1 }, uR0: { value: 0.02 }, uR1: { value: 1 }, uGrow: { value: 20 }, uTime: { value: 0 }, uWobble: { value: o.wobble ?? 0.05 },
      uColor: { value: new THREE.Color(o.color ?? 0xbfeaff) }, uAlpha: { value: o.alpha ?? 1 }, uSharp: { value: o.sharp ?? 1.5 },
      uCore: { value: o.core ?? 1 }, uFlow: { value: o.flow ?? 30 }, uNoise: { value: o.noise ?? 0.3 }, uFadeIn: { value: o.fadeIn ?? 0.15 },
      uFar: { value: o.far ?? 1 }, uSolid: { value: o.solid ?? 0 },
    },
    vertexShader: BEAM_VS, fragmentShader: BEAM_FS,
  });
}

function shimmerMaterial(o = {}) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    uniforms: {
      uLen: { value: 1 }, uR0: { value: 0.02 }, uR1: { value: 1 }, uGrow: { value: 20 }, uTime: { value: 0 }, uWobble: { value: o.wobble ?? 0.02 },
      uColor: { value: new THREE.Color(o.color ?? 0xffd8a8) }, uAlpha: { value: o.alpha ?? 0.2 }, uFlow: { value: o.flow ?? 18 }, uFadeIn: { value: o.fadeIn ?? 0.2 },
    },
    vertexShader: BEAM_VS, fragmentShader: SHIMMER_FS,
  });
}

const _z = new THREE.Vector3();
const _w = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const NEG_Z = new THREE.Vector3(0, 0, -1);

// orient an object so local +z runs from `a` toward `b`
function aim(obj, a, b) {
  obj.position.copy(a);
  _z.copy(b).sub(a);
  const len = _z.length();
  if (len > 1e-5) obj.quaternion.setFromUnitVectors(Z, _z.divideScalar(len));
  return len;
}

export class EnergyBeam {
  // layers: [{ scale, color, alpha, sharp, core, noise, flow, wobble, shimmer }]
  constructor(scene, layers) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.frustumCulled = false;
    scene.add(this.group);
    const geo = beamGeometry(20, 48, 2.6);
    this.layers = layers.map((L, i) => {
      const m = new THREE.Mesh(geo, L.shimmer ? shimmerMaterial(L) : beamMaterial(L));
      m.frustumCulled = false;
      m.renderOrder = 5 + i;
      this.group.add(m);
      return { mesh: m, u: m.material.uniforms, scale: L.scale ?? 1, alpha: L.alpha ?? 1, shimmer: !!L.shimmer };
    });
  }
  set(a, b, { r0 = 0.02, r1 = 1, grow = 20, intensity = 1, time = 0, color = null } = {}) {
    const len = aim(this.group, a, b);
    for (const L of this.layers) {
      L.u.uLen.value = len;
      L.u.uR0.value = r0 * L.scale;
      L.u.uR1.value = r1 * L.scale;
      L.u.uGrow.value = grow;
      L.u.uTime.value = time;
      L.u.uAlpha.value = L.alpha * intensity;
      if (color != null && !L.shimmer) L.u.uColor.value.set(color);
    }
    this.group.visible = intensity > 0.002 && len > 0.01;
    return len;
  }
  hide() { this.group.visible = false; }
}

// constant-width beams (lasers, tracers, streaks)
export class LaserPool {
  constructor(scene, n = 24) {
    const geo = beamGeometry(10, 6, 1);
    this.items = [];
    for (let i = 0; i < n; i++) {
      const mesh = new THREE.Mesh(geo, beamMaterial({ sharp: 2.2, core: 1.6, noise: 0.25, flow: 60, wobble: 0.0, fadeIn: 0.05, far: 0 }));
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      scene.add(mesh);
      this.items.push({ mesh, u: mesh.material.uniforms, busy: false });
    }
  }
  acquire() {
    const it = this.items.find((x) => !x.busy);
    if (!it) return null;
    it.busy = true;
    return it;
  }
  release(it) { if (!it) return; it.busy = false; it.mesh.visible = false; }
  // draw `it` from a to b
  draw(it, a, b, width, color, alpha = 1, time = 0) {
    const len = aim(it.mesh, a, b);
    const u = it.u;
    u.uLen.value = len; u.uR0.value = width; u.uR1.value = width; u.uGrow.value = 1;
    u.uColor.value.set(color); u.uAlpha.value = alpha; u.uTime.value = time;
    it.mesh.visible = alpha > 0.003 && len > 0.01;
  }
  releaseAll() { for (const it of this.items) this.release(it); }
}

export class FlarePool {
  constructor(scene, n = 16) {
    const tex = glowTexture();
    this.items = [];
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
      s.visible = false;
      s.renderOrder = 7;
      scene.add(s);
      this.items.push({ s, t: 0, dur: 0, size: 1, held: false });
    }
    this.cursor = 0;
  }
  // a fading flash: pos, color, size (m), duration (s)
  pop(pos, color, size = 2, dur = 0.2) {
    const it = this.items[this.cursor++ % this.items.length];
    it.held = false; it.t = 0; it.dur = dur; it.size = size;
    it.s.position.copy(pos); it.s.material.color.set(color); it.s.scale.setScalar(size); it.s.material.opacity = 1; it.s.visible = true;
    return it;
  }
  // a flare driven every frame by its owner (muzzle charge, beam impact)
  hold(it, pos, color, size, opacity = 1) {
    it.held = true;
    it.s.position.copy(pos); it.s.material.color.set(color); it.s.scale.setScalar(size); it.s.material.opacity = opacity; it.s.visible = opacity > 0.01;
  }
  claim() { const it = this.items[this.cursor++ % this.items.length]; it.held = true; it.s.visible = false; return it; }
  free(it) { if (it) { it.held = false; it.s.visible = false; } }
  update(dt) {
    for (const it of this.items) {
      if (it.held || !it.s.visible) continue;
      it.t += dt;
      const k = it.t / it.dur;
      if (k >= 1) { it.s.visible = false; continue; }
      it.s.material.opacity = (1 - k) * (1 - k);
      it.s.scale.setScalar(it.size * (1 + k * 0.6));
    }
  }
}

// flat shockwave rings on the ground (slams, heavy blasts)
export class GroundWaves {
  constructor(scene, n = 4) {
    const geo = new THREE.RingGeometry(0.82, 1, 72, 1);
    geo.rotateX(-Math.PI / 2);
    this.items = [];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffe0b0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      m.visible = false;
      m.renderOrder = 4;
      scene.add(m);
      this.items.push({ m, t: 0, dur: 1, r: 10 });
    }
    this.cursor = 0;
  }
  spawn(pos, radius, color = 0xffe0b0, dur = 0.7) {
    const it = this.items[this.cursor++ % this.items.length];
    it.t = 0; it.dur = dur; it.r = radius;
    it.m.position.copy(pos); it.m.position.y += 0.08;
    it.m.material.color.set(color);
    it.m.visible = true;
  }
  update(dt) {
    for (const it of this.items) {
      if (!it.m.visible) continue;
      it.t += dt;
      const k = it.t / it.dur;
      if (k >= 1) { it.m.visible = false; continue; }
      const e = 1 - Math.pow(1 - k, 2.4);
      it.m.scale.set(Math.max(0.01, it.r * e), 1, Math.max(0.01, it.r * e));
      it.m.material.opacity = 0.9 * (1 - k);
    }
  }
}

// micro-missiles: a slim body + nose + fins, an exhaust glow sprite
export class MissilePool {
  constructor(scene, n = 32) {
    const body = new THREE.CylinderGeometry(0.045, 0.05, 0.42, 8);
    body.rotateX(Math.PI / 2);
    const nose = new THREE.ConeGeometry(0.045, 0.14, 8);
    nose.rotateX(-Math.PI / 2);
    nose.translate(0, 0, -0.28);
    const fin = new THREE.BoxGeometry(0.16, 0.012, 0.08);
    fin.translate(0, 0, 0.16);
    const fin2 = fin.clone().rotateZ(Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, metalness: 0.85, roughness: 0.35 });
    const tipMat = new THREE.MeshStandardMaterial({ color: 0xb0322a, metalness: 0.5, roughness: 0.4 });
    const tex = glowTexture();
    this.items = [];
    for (let i = 0; i < n; i++) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(body, mat), new THREE.Mesh(nose, tipMat), new THREE.Mesh(fin, mat), new THREE.Mesh(fin2, mat));
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: 0xffb860, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      flame.position.z = 0.28;
      flame.scale.setScalar(0.5);
      g.add(flame);
      g.visible = false;
      scene.add(g);
      this.items.push({ g, flame, busy: false, vel: new THREE.Vector3() });
    }
  }
  acquire() {
    const it = this.items.find((x) => !x.busy);
    if (!it) return null;
    it.busy = true;
    it.g.visible = true;
    return it;
  }
  release(it) { it.busy = false; it.g.visible = false; }
  // nose (-z of the group) along the velocity
  orient(it) {
    const v = it.vel;
    const l = v.length();
    if (l > 1e-4) it.g.quaternion.setFromUnitVectors(NEG_Z, _w.copy(v).divideScalar(l));
  }
}

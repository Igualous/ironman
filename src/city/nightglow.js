import * as THREE from 'three';
import { ENV } from '../shared.js';

// ---------------------------------------------------------------------------
// Night glow halos: ONE instanced, camera-facing additive quad per street lamp
// and per landmark/bridge light. Costs a single draw call and no dynamic
// lights; strength follows ENV.uCityLights so the halos fade in at dusk.
// Size is kept above ~a few pixels at distance and the alpha fades out past
// `uFar` so distant lamps merge into the light-map glow instead of aliasing.
// ---------------------------------------------------------------------------
const VERT = /* glsl */`
attribute vec4 aGlow;          // xyz = position offset (instance matrix has the world pos), w = size
attribute vec3 aCol;
varying vec2 vUv; varying vec3 vCol; varying float vA;
uniform float uFar;
void main() {
  vUv = uv * 2.0 - 1.0;
  vec4 mv = viewMatrix * vec4(aGlow.xyz, 1.0);
  float d = length(mv.xyz);
  float size = aGlow.w * (1.0 + d * 0.012);
  mv.xy += position.xy * size;
  vCol = aCol;
  vA = 1.0 - smoothstep(uFar * 0.6, uFar, d);
  vA *= smoothstep(1.5, 6.0, d);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
varying vec2 vUv; varying vec3 vCol; varying float vA;
uniform float uCityLights; uniform float uWet;
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  float core = exp(-r * r * 14.0);
  float halo = pow(1.0 - r, 2.6);
  float g = (core * 1.6 + halo * 0.55) * (1.0 + uWet * 0.5);
  gl_FragColor = vec4(vCol * g * uCityLights * vA, 1.0);
}`;

// Regional blackout for the lamp halos: sizes of the lamps inside the discs are zeroed (and restored from `base`).
let glow = null;
export function setGlowBlackout(circles) {
  if (!glow) return false;
  const { attr, base, n } = glow, a = attr.array;
  for (let i = 0; i < n; i++) {
    let on = true;
    if (circles) for (let j = 0; j < circles.length; j++) { const o = circles[j]; const dx = base[i * 4] - o.x, dz = base[i * 4 + 2] - o.z; if (dx * dx + dz * dz < o.r * o.r) { on = false; break; } }
    a[i * 4 + 3] = on ? base[i * 4 + 3] : 0;
  }
  attr.needsUpdate = true;
  return true;
}

export function buildNightGlow(scene, roads, extraLights = []) {
  const pts = [];
  const warm = [1.0, 0.72, 0.4];
  for (const l of roads.lamps) {
    const s = Math.sin(l.yaw), c = Math.cos(l.yaw);
    const h = l.kind === 'median' ? 8.55 : 8.4;
    pts.push([l.x - 2.5 * s, h, l.z - 2.5 * c, 1.5, warm]);
    if (l.kind === 'median') pts.push([l.x + 2.5 * s, h, l.z + 2.5 * c, 1.5, warm]);
  }
  for (const l of extraLights) {
    if (l.y === undefined || l.y < 3) continue;
    pts.push([l.x, l.y, l.z, Math.min(5, l.r * 0.22), l.c]);
  }
  const n = pts.length;
  const geo = new THREE.InstancedBufferGeometry();
  const q = new THREE.PlaneGeometry(1, 1);
  geo.index = q.index;
  geo.setAttribute('position', q.attributes.position);
  geo.setAttribute('uv', q.attributes.uv);
  const a = new Float32Array(n * 4), c = new Float32Array(n * 3);
  pts.forEach((p, i) => { a.set([p[0], p[1], p[2], p[3]], i * 4); c.set(p[4], i * 3); });
  const attrGlow = new THREE.InstancedBufferAttribute(a, 4);
  geo.setAttribute('aGlow', attrGlow);
  glow = { attr: attrGlow, base: a.slice(), n };
  geo.setAttribute('aCol', new THREE.InstancedBufferAttribute(c, 3));
  geo.instanceCount = n;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1e5);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG,
    uniforms: { uCityLights: ENV.uCityLights, uWet: ENV.uWet, uFar: { value: 650 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.name = 'nightGlow';
  scene.add(mesh);
  return { mesh, count: n, update() { mesh.visible = ENV.uCityLights.value > 0.01; } };
}

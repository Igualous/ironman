import * as THREE from 'three';
import { ENV } from '../shared.js';

// ---------------------------------------------------------------------------
// Repulsor/boot thruster plume: an open cone with a noise-scrolled shader —
// white-hot core fading to a coloured sheath, flicker, and Mach diamonds
// (shock rings) that appear at high throttle. Points along the anchor's -Y.
// ---------------------------------------------------------------------------
const flameGeo = (() => {
  // nozzle radius 0.5 → tail 0.62: the plume widens only slightly along its (long) length
  const g = new THREE.CylinderGeometry(0.5, 0.62, 1, 16, 24, true);
  g.translate(0, -0.5, 0);   // nozzle at origin, plume toward -Y
  return g;
})();

export function createFlame(color) {
  const uniforms = {
    uTime: ENV.uTime,
    uThrottle: { value: 0 },
    uColor: { value: new THREE.Color(color) },
    uSeed: { value: Math.random() * 10 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      uniform float uTime; uniform float uSeed; uniform float uThrottle;
      void main() {
        vUv = uv;
        vec3 p = position;
        // turbulent wobble increasing toward the tail
        float t = 1.0 - uv.y;
        p.x += sin(uTime * 37.0 + uSeed + t * 9.0) * 0.035 * t;
        p.z += cos(uTime * 41.0 + uSeed * 2.0 + t * 7.0) * 0.035 * t;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      uniform float uTime; uniform float uThrottle; uniform vec3 uColor; uniform float uSeed;
      float h(float n) { return fract(sin(n) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        float a = h(i.x + i.y * 57.0), b = h(i.x + 1.0 + i.y * 57.0), c = h(i.x + (i.y + 1.0) * 57.0), d = h(i.x + 1.0 + (i.y + 1.0) * 57.0);
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      void main() {
        float t = 1.0 - vUv.y;                 // 0 at nozzle, 1 at tail
        float rim = abs(dot(vN, vV));          // 1 facing camera = core of the plume
        float core = pow(rim, 2.5);
        float n = noise(vec2(vUv.x * 12.0, t * 6.0 - uTime * 18.0 + uSeed));
        float body = (1.0 - 0.55 * t) * (0.55 + 0.45 * n);   // stays bright far down the plume
        // shock diamonds at high throttle
        float diamonds = smoothstep(0.55, 1.0, uThrottle) * pow(max(0.0, sin(t * 60.0)), 6.0) * (1.0 - t) * core;
        vec3 hot = vec3(1.0, 0.97, 0.92);
        vec3 col = mix(uColor * 1.2, hot, core * (1.0 - t * 0.7));
        float a = body * (0.25 + 0.75 * core) * (1.0 - smoothstep(0.82, 1.0, t)) + diamonds * 1.5;
        gl_FragColor = vec4(col * (0.85 + diamonds * 1.8), a * 0.55 * clamp(uThrottle * 1.4, 0.0, 1.0));
      }`,
  });
  const mesh = new THREE.Mesh(flameGeo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;

  // nozzle glow sprite
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.4).multiplyScalar(1.3),
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0,
  }));
  glow.scale.setScalar(0.35);
  glow.position.y = -0.03;
  mesh.add(glow);

  return {
    mesh,
    set(throttle, width = 0.07, len = 1) {
      uniforms.uThrottle.value = throttle;
      const flick = 0.9 + Math.random() * 0.2;
      // long, narrow plumes: length ~3x the old short flame, width unchanged at the nozzle
      mesh.scale.set(width * (0.6 + throttle * 0.3), Math.max(0.001, len * (0.3 + throttle * 1.25) * flick), width * (0.6 + throttle * 0.3));
      mesh.visible = throttle > 0.01;
      glow.material.opacity = Math.min(0.6, throttle * 1.2);
      // sprite lives inside the scaled mesh: undo the stretch
      glow.scale.set(0.25 * (0.6 + throttle) / mesh.scale.x * 0.1, 0.25 * (0.6 + throttle) / mesh.scale.y * 0.1, 1);
    },
  };
}

let _glowTex = null;
export function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.6)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  return _glowTex;
}

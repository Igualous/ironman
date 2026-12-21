import * as THREE from 'three';
import { GLSL_NOISE } from '../shared.js';

// Procedural sky dome: gradient atmosphere, sun + moon discs, mie glow,
// twinkling stars, two-layer animated cloud deck lit by the sun with a silver
// lining, storm darkening and lightning flashes inside the clouds.
export function makeSkyMaterial({ stars = true } = {}) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uSunCol: { value: new THREE.Color(1, 0.9, 0.8) },
      uZenith: { value: new THREE.Color(0.1, 0.25, 0.6) },
      uHorizon: { value: new THREE.Color(0.6, 0.7, 0.85) },
      uGround: { value: new THREE.Color(0.1, 0.1, 0.1) },
      uCloudCol: { value: new THREE.Color(1, 1, 1) },
      uCloud: { value: 0.3 },
      uCloudDark: { value: 0 },
      uNight: { value: 0 },
      uTime: { value: 0 },
      uLightning: { value: 0 },
      uLightningPos: { value: new THREE.Vector2(0, 0) },
      uStars: { value: stars ? 1 : 0 },
      uCityGlow: { value: new THREE.Color(0, 0, 0) },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;   // always at the far plane
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      uniform vec3 uSunDir, uMoonDir, uSunCol, uZenith, uHorizon, uGround, uCloudCol, uCityGlow;
      uniform float uCloud, uCloudDark, uNight, uTime, uLightning, uStars;
      uniform vec2 uLightningPos;
      ${GLSL_NOISE}
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.5));
        if (h < 0.0) col = mix(uHorizon, uGround, clamp(-h * 5.0, 0.0, 1.0));
        // city light pollution glow at the horizon
        col += uCityGlow * exp(-max(h, 0.0) * 9.0);
        float sd = max(dot(d, uSunDir), 0.0);
        float sunUp = smoothstep(-0.12, 0.05, uSunDir.y);
        // mie forward scattering + sun disc
        col += uSunCol * (pow(sd, 5.0) * 0.22 + pow(sd, 48.0) * 0.6) * sunUp * (1.0 - uCloud * 0.6);
        float disc = smoothstep(0.99955, 0.9998, sd);
        // stars
        float clear = 1.0 - uCloud;
        if (uStars > 0.5 && uNight > 0.01 && h > 0.0) {
          vec3 sp = d * 420.0;
          vec3 cell = floor(sp);
          float r = hash13(cell);
          float st = step(0.9965, r) * (1.0 - smoothstep(0.0, 0.5, length(fract(sp) - 0.5)));
          float tw = 0.6 + 0.4 * sin(uTime * (2.0 + r * 6.0) + r * 50.0);
          col += vec3(0.85, 0.9, 1.0) * st * tw * uNight * clear * 2.5 * smoothstep(0.0, 0.25, h);
        }
        // moon
        float md = max(dot(d, uMoonDir), 0.0);
        float moonDisc = smoothstep(0.99935, 0.9996, md);
        float crater = 0.8 + 0.2 * vnoise(d.xy * 900.0);
        col += vec3(0.85, 0.9, 1.0) * (moonDisc * 3.0 * crater + pow(md, 120.0) * 0.12) * uNight * (1.0 - uCloud * 0.85);
        // clouds: two layers projected on a dome
        float cloudA = 0.0;
        vec3 cloudCol = vec3(0.0);
        if (h > -0.02) {
          vec2 uv = d.xz / (h + 0.12);
          float t = uTime * 0.008;
          float n1 = fbm(uv * 1.3 + vec2(t, t * 0.6));
          float n2 = fbm(uv * 3.2 - vec2(t * 1.6, -t));
          float dens = n1 * 0.7 + n2 * 0.35;
          float thr = mix(0.92, 0.35, uCloud);
          cloudA = smoothstep(thr, thr + 0.22, dens) * smoothstep(-0.02, 0.12, h);
          // light: sun-facing edges brighter, thick cores darker
          float thick = smoothstep(thr, thr + 0.5, dens);
          float lit = mix(1.0, 0.55, thick) * (1.0 - uCloudDark * 0.75);
          vec3 base = uCloudCol * lit;
          base += uSunCol * pow(sd, 6.0) * (1.0 - thick) * 1.4 * sunUp;   // silver lining
          // lightning flashes inside the clouds
          float lp = exp(-length(d.xz - uLightningPos) * 2.5);
          base += vec3(0.75, 0.8, 1.0) * uLightning * (0.35 + lp * 2.5) * (0.6 + thick);
          cloudCol = base;
        }
        col = mix(col, cloudCol, clamp(cloudA, 0.0, 1.0));
        col += uSunCol * disc * 25.0 * sunUp * (1.0 - cloudA) * (1.0 - uCloud * 0.7);
        col += vec3(0.6, 0.65, 0.8) * uLightning * 0.18;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

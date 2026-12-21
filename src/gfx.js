import * as THREE from 'three';
import { quality } from './quality.js';

// ---------------------------------------------------------------------------
// Shared graphics helpers: canvas texture utilities, normal-map generation,
// the environment (IBL) builder, and the cinematic grade shader.
// ---------------------------------------------------------------------------

export function canvas2d(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

export function tex(canvas, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = quality.p.aniso ?? 8;
  _anisoTex.push(t);
  return t;
}
// procedural textures follow the preset's anisotropic filtering live
const _anisoTex = [];
quality.onChange((p) => {
  for (const t of _anisoTex) if (t.anisotropy !== p.aniso) { t.anisotropy = p.aniso; t.needsUpdate = true; }
});

// Deterministic PRNG so the city looks the same every load.
export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Sobel a grayscale height canvas into a tangent-space normal map.
export function normalFromHeight(heightCanvas, strength = 1.5) {
  const w = heightCanvas.width, h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, w, h).data;
  const [out, ctx] = canvas2d(w, h);
  const img = ctx.createImageData(w, h);
  const height = (x, y) => {
    x = ((x % w) + w) % w;
    y = ((y % h) + h) % h;
    return src[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (height(x + 1, y) - height(x - 1, y)) * strength;
      const dy = (height(x, y + 1) - height(x, y - 1)) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * w + x) * 4;
      img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = inv * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

// Speckled noise pass for asphalt/concrete grain.
export function speckle(g, w, h, rng, count, alpha, light = '#ffffff', dark = '#000000') {
  for (let i = 0; i < count; i++) {
    g.fillStyle = rng() < 0.5 ? light : dark;
    g.globalAlpha = alpha * rng();
    const s = 1 + rng() * 2;
    g.fillRect(rng() * w, rng() * h, s, s);
  }
  g.globalAlpha = 1;
}

// Build a small environment scene (dusk sky + city glow) and bake it into a
// PMREM for image-based lighting. This is what makes metal look like metal.
export function buildEnvironment(renderer, skyMaterial) {
  const envScene = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMaterial);
  envScene.add(sky);
  // warm city-glow disc below the horizon so suits pick up uplight
  const glow = new THREE.Mesh(
    new THREE.CircleGeometry(60, 32),
    new THREE.MeshBasicMaterial({ color: 0x2a2218 })
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = -4;
  envScene.add(glow);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(envScene, 0.04).texture;
  pmrem.dispose();
  return envMap;
}

// Final display-referred grade: chromatic aberration, boost radial blur,
// split-tone contrast, saturation, vignette, animated grain.
export const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uBoost: { value: 0 },
    uRain: { value: 0 },
    uDamage: { value: 0 },
    uHud: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uBoost;
    uniform float uRain;
    uniform float uDamage;
    uniform float uHud;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    // raindrops on the visor: static beads + drops sliding down, each a tiny lens
    vec2 visorDrops(vec2 uv, float amount) {
      if (amount < 0.01) return vec2(0.0);
      vec2 off = vec2(0.0);
      for (int L = 0; L < 2; L++) {
        float sc = L == 0 ? 14.0 : 26.0;
        vec2 g = uv * vec2(sc * 1.6, sc);
        vec2 id = floor(g);
        float h = hash(id + float(L) * 17.0);
        float slide = L == 0 ? fract(uTime * (0.12 + h * 0.2) + h) : 0.0;
        vec2 c = vec2(0.2 + 0.6 * hash(id + 3.1), 1.0 - slide);
        vec2 f = fract(g) - c;
        f.x *= 1.6;
        float d = length(f);
        float rad = 0.12 + 0.12 * h;
        float drop = smoothstep(rad, rad * 0.5, d) * step(0.45, h) * step(hash(id * 1.3 + floor(uTime * 0.2 + h)), amount);
        off += f * drop * 0.9 / sc;
      }
      return off;
    }

    void main() {
      vec2 uvIn = vUv;
      // heat-shimmer distortion at speed, strongest toward the edges
      float rr = length(vUv - 0.5);
      uvIn += uBoost * 0.0025 * rr * vec2(sin(vUv.y * 60.0 + uTime * 30.0), cos(vUv.x * 50.0 + uTime * 27.0));
      // damaged visor: horizontal glitch tearing
      if (uDamage > 0.01) {
        float band = step(0.985 - uDamage * 0.03, hash(vec2(floor(vUv.y * 40.0), floor(uTime * 12.0))));
        uvIn.x += band * (hash(vec2(uTime, vUv.y)) - 0.5) * 0.03 * uDamage;
      }
      uvIn += visorDrops(vUv, uRain);
      vec2 toC = uvIn - 0.5;
      float r = length(toC);

      // chromatic aberration, stronger at edges and during boost
      float ca = (0.0012 + uBoost * 0.0045) * r * 2.0;
      vec2 dir = r > 0.0001 ? toC / r : vec2(0.0);
      vec3 col;
      col.r = texture2D(tDiffuse, uvIn - dir * ca).r;
      col.g = texture2D(tDiffuse, uvIn).g;
      col.b = texture2D(tDiffuse, uvIn + dir * ca).b;

      // radial speed blur while boosting
      if (uBoost > 0.01) {
        vec3 acc = col;
        float total = 1.0;
        for (int i = 1; i <= 5; i++) {
          float t = float(i) / 5.0;
          float w = 1.0 - t * 0.6;
          acc += texture2D(tDiffuse, uvIn - toC * t * 0.06 * uBoost * r * 2.0).rgb * w;
          total += w;
        }
        col = acc / total;
      }

      // gentle S-curve contrast with a small shadow lift
      vec3 curved = col * col * (3.0 - 2.0 * col);
      col = mix(col, curved, 0.18) + 0.012;

      // split tone: barely-cool shadows, warm highlights
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      col *= mix(vec3(0.99, 1.00, 1.03), vec3(1.07, 1.01, 0.94), smoothstep(0.1, 0.75, luma));

      // saturation lift
      col = mix(vec3(luma), col, 1.12);

      // vignette
      col *= 1.0 - smoothstep(0.6, 1.1, r) * 0.32;
      col += vec3(0.6, 0.05, 0.02) * uDamage * 0.08 * smoothstep(0.4, 0.9, r);
      // helmet visor: faint holographic scanlines and cool edge tint
      if (uHud > 0.0) {
        float scan = step(0.66, fract(gl_FragCoord.y / 3.0));
        col += vec3(0.02, 0.05, 0.065) * scan * uHud;
        col = mix(col, col * vec3(0.85, 0.95, 1.05), smoothstep(0.55, 0.95, r) * uHud);
      }

      // animated film grain, mostly in the shadows
      float g = (hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 7.13) - 0.5) * 0.05;
      col += g * (1.0 - luma * 0.8);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

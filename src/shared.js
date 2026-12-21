import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Global environment uniforms. Every custom shader in the game (facades,
// roads, sky, rain, crowds, vehicles) references these SAME uniform objects,
// so the weather / day-night system updates one place and the whole city
// reacts in the same frame.
// ---------------------------------------------------------------------------
export const ENV = {
  uTime: { value: 0 },
  uNight: { value: 0 },          // 0 = full day, 1 = full night
  uDusk: { value: 0 },           // peaks at sunrise/sunset
  uWet: { value: 0 },            // surface wetness 0..1
  uRain: { value: 0 },           // rain intensity 0..1
  uWind: { value: 0.3 },         // vegetation sway strength (weather)
  uLightning: { value: 0 },      // flash intensity
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uSkyColor: { value: new THREE.Color(0.5, 0.6, 0.8) },
  uFogColor: { value: new THREE.Color(0.5, 0.6, 0.7) },
  uFogDensity: { value: 0.0004 },
  uFogHeight: { value: 0.012 },  // vertical falloff of the height fog
  uFogGround: { value: 0.0 },    // extra ground-hugging fog (fog weather)
  uLightMap: { value: null },    // top-down street-light pool texture
  uLightMapRect: { value: new THREE.Vector4(-1500, -1500, 3000, 3000) },
  uCityLights: { value: 0 },     // street lights on/off ramp
};

// ---------------------------------------------------------------------------
// GLSL helpers shared by the procedural shaders.
// ---------------------------------------------------------------------------
export const GLSL_NOISE = /* glsl */`
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}
float fbm3(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { v += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}
`;

// Street light-pool lookup: a baked top-down map of every lamp, storefront and
// signal glow. Ground-level shaders multiply it into albedo at night so the
// city gets thousands of "lights" for the cost of one texture fetch.
export const GLSL_LIGHTMAP = /* glsl */`
uniform sampler2D uLightMap;
uniform vec4 uLightMapRect;
uniform float uCityLights;
vec3 cityLightAt(vec3 wp) {
  vec2 uv = (wp.xz - uLightMapRect.xy) / uLightMapRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  vec3 c = texture2D(uLightMap, uv).rgb;
  return c * c * 3.2 * uCityLights;
}
`;

// ---------------------------------------------------------------------------
// Height fog: replaces three's exponential fog for EVERY built-in material.
// Density thins with altitude (so flying high clears the haze), there is an
// extra ground-hugging layer for fog weather, and the fog colour picks up
// forward scattering toward the sun.
//
// Built-in materials get their uniforms CLONED from ShaderLib at compile
// time; plain numbers would be frozen copies. Float32Arrays are not cloned
// (UniformsUtils only deep-copies math objects and Arrays), so these shared
// buffers stay live across every material.
// ---------------------------------------------------------------------------
export const FOG = {
  params: new Float32Array([0.012, 0, 0, 0]),   // heightK, groundDensity
  sun: new Float32Array([0, 1, 0, 0]),           // sun dir xyz
  sunColor: new Float32Array([1, 1, 1]),
};

export function fogUniforms() {
  return {
    uFogParams: { value: FOG.params },
    uFogSun: { value: FOG.sun },
    uFogSunColor: { value: FOG.sunColor },
  };
}

let fogInstalled = false;
export function installHeightFog() {
  if (fogInstalled) return;
  fogInstalled = true;
  for (const key of Object.keys(THREE.ShaderLib)) {
    Object.assign(THREE.ShaderLib[key].uniforms, fogUniforms());
  }
  const C = THREE.ShaderChunk;
  C.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
#endif
`;
  C.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // works for every built-in shader (sprites have no 'transformed'), and
  // mvPosition already includes instancing/batching transforms
  vFogWorldPos = (inverse(viewMatrix) * mvPosition).xyz;
#endif
`;
  C.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogWorldPos;
  uniform float fogDensity;
  uniform vec4 uFogParams;
  uniform vec4 uFogSun;
  uniform vec3 uFogSunColor;
  float heightFogAmount(vec3 wp, vec3 cam) {
    vec3 d = wp - cam;
    float dist = length(d);
    float k = max(uFogParams.x, 1e-4);
    float h0 = max(cam.y, 0.0);
    float dy = d.y;
    // analytic integral of density * exp(-k*h) along the view ray
    float fall = abs(dy) > 0.05 ? (exp(-k * h0) - exp(-k * max(h0 + dy, 0.0))) / (k * dy) : exp(-k * h0);
    float optical = fogDensity * dist * fall * 1.6;
    // ground layer: dense below ~25 m
    float kg = 0.09;
    float fallG = abs(dy) > 0.05 ? (exp(-kg * h0) - exp(-kg * max(h0 + dy, 0.0))) / (kg * dy) : exp(-kg * h0);
    optical += uFogParams.y * dist * fallG;
    return 1.0 - exp(-optical);
  }
#endif
`;
  C.fog_fragment = /* glsl */`
#ifdef USE_FOG
  {
    float fogFactor = heightFogAmount(vFogWorldPos, cameraPosition);
    vec3 vdir = normalize(vFogWorldPos - cameraPosition);
    float sunAmt = pow(max(dot(vdir, uFogSun.xyz), 0.0), 8.0);
    vec3 fcol = fogColor + uFogSunColor * sunAmt * 0.35 * step(0.0, uFogSun.y + 0.08);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fcol, clamp(fogFactor, 0.0, 1.0));
  }
#endif
`;
}

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const smoothstep = (a, b, x) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const damp = (k, dt) => 1 - Math.exp(-k * dt);

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// One PBR material for the whole Hulk mesh (one draw call per LOD). Regions
// come from a flat per-vertex code; all texture detail is procedural in rest
// space (so it sticks to the skin while the skeleton deforms):
//   skin  : green with tonal mottling, darker olive creases, lighter crests,
//           pores + fine irregularities + raised veins (bump), oily T-zone
//   pants : dyed purple denim-like weave, worn / faded patches, grime
//   hair, brows, nails, eyes (iris + pupil), teeth, lips, oral cavity
// Baked SDF ambient occlusion + cavity darken folds and muscle separations.
// ---------------------------------------------------------------------------
const NOISE = /* glsl */`
float hH(vec3 p) { p = fract(p * 0.3183099 + vec3(0.11, 0.17, 0.13)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float hN(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hH(i), hH(i + vec3(1, 0, 0)), f.x), mix(hH(i + vec3(0, 1, 0)), hH(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hH(i + vec3(0, 0, 1)), hH(i + vec3(1, 0, 1)), f.x), mix(hH(i + vec3(0, 1, 1)), hH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float hF(vec3 p) { return hN(p) * 0.5 + hN(p * 2.03 + 3.1) * 0.3 + hN(p * 4.1 + 7.7) * 0.2; }
`;

export function hulkMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0, envMapIntensity: 0.55 });
  mat.name = 'hulkSkin';
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSkin;\nvarying vec3 vRest;\nvarying vec3 vRestN;\nvarying vec4 vSkin;\nflat varying int vRegion;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vRestN = normal; vSkin = aSkin; vRegion = int(aSkin.x + 0.5);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRest;\nvarying vec3 vRestN;\nvarying vec4 vSkin;\nflat varying int vRegion;\nfloat hBump;\nfloat hRough;\n${NOISE}`)
      .replace('#include <color_fragment>', /* glsl */`
#include <color_fragment>
{
  vec3 p = vRest;
  float fw = length(fwidth(p));
  float fine = 1.0 - smoothstep(0.0015, 0.006, fw);       // fade micro detail with distance
  float ao = vSkin.z, cav = vSkin.w;
  vec3 col; float rough = 0.55; hBump = 0.0;
  if (vRegion == 0 || vRegion == 8) {
    // ---- skin ----
    float mott = hF(p * 6.0);
    float blot = hF(p * 23.0 + 5.0);
    col = mix(vec3(0.052, 0.115, 0.026), vec3(0.095, 0.175, 0.04), mott);
    col = mix(col, col * vec3(1.12, 0.92, 0.95), smoothstep(0.55, 0.8, blot) * 0.5);     // flushed patches
    col = mix(col * vec3(0.62, 0.7, 0.55), col, smoothstep(0.35, 0.95, cav));              // olive creases
    col *= 0.92 + 0.16 * smoothstep(0.75, 1.0, ao);                                        // lighter crests
    // veins: ridged noise stretched along the limbs, masked to arms / neck / temples
    float vr = 1.0 - abs(hN(vec3(p.x * 16.0, p.y * 3.2, p.z * 16.0)) * 2.0 - 1.0);
    float vein = smoothstep(0.93, 0.985, vr) * smoothstep(0.35, 0.9, vSkin.y) * smoothstep(0.35, 0.6, hN(p * 5.0 + 9.0));
    col = mix(col, vec3(0.035, 0.09, 0.05), vein * 0.35);
    // pores + fine irregularity
    float pore = hN(p * 520.0);
    float grain = hN(p * 140.0);
    hBump = vein * 0.0013 + (grain - 0.5) * 0.0002 * fine + (smoothstep(0.62, 0.9, pore) * -0.0001) * fine + (hF(p * 40.0) - 0.5) * 0.0006;
    // oily forehead / nose / shoulders, drier elsewhere
    float oily = smoothstep(3.55, 3.7, p.y) * smoothstep(0.1, 0.2, p.z) + smoothstep(2.9, 3.1, p.y) * (1.0 - smoothstep(3.25, 3.35, p.y)) * 0.6;
    rough = mix(0.58, 0.4, oily) + (pore - 0.5) * 0.12 * fine;
    if (vRegion == 8) { col *= vec3(0.86, 0.8, 0.78); rough = 0.52; }
    // eyebrows: thick, dark, strand-streaked, slanting down toward the nose
    {
      float ax = abs(p.x);
      float by = 3.672 + (ax - 0.06) * 0.12;
      float strands = hN(vec3(ax * 260.0 - p.y * 120.0, p.y * 40.0, p.z * 30.0));
      float band = smoothstep(by - 0.002, by + 0.004, p.y) * (1.0 - smoothstep(by + 0.016 + strands * 0.008, by + 0.026 + strands * 0.008, p.y));
      float m = band * smoothstep(0.016, 0.03, ax) * (1.0 - smoothstep(0.105, 0.125, ax)) * smoothstep(0.17, 0.19, p.z);
      m *= 0.8 + 0.2 * strands;
      col = mix(col, vec3(0.008, 0.009, 0.007), m);
      rough = mix(rough, 0.92, m);
      hBump += m * (strands - 0.5) * 0.0006;
    }
  } else if (vRegion == 1) {
    // ---- trousers: purple twill, faded, grimy toward the hems ----
    float weave = sin((p.x + p.y * 0.7) * 1400.0) * sin((p.z - p.y * 0.7) * 1400.0);
    float wear = hF(p * vec3(5.0, 2.0, 5.0));
    col = mix(vec3(0.045, 0.014, 0.075), vec3(0.11, 0.05, 0.14), smoothstep(0.45, 0.85, wear));
    col *= 0.9 + 0.1 * weave * fine;
    col = mix(col, vec3(0.06, 0.05, 0.045), smoothstep(1.1, 0.6, p.y) * 0.45);           // grime / dust
    col *= mix(0.55, 1.0, cav);
    rough = 0.9;
    hBump = weave * 0.00012 * fine + (hF(p * 60.0) - 0.5) * 0.0005;
  } else if (vRegion == 2 || vRegion == 7) {
    // ---- hair / brows: dark, strand-streaked ----
    float strand = hN(vec3(p.x * 300.0, p.y * 60.0, p.z * 300.0));
    col = vec3(0.01, 0.012, 0.009) * (0.7 + strand * 0.6);
    rough = 0.62 + strand * 0.2;
    hBump = (strand - 0.5) * 0.0008 * fine + (hN(p * 45.0) - 0.5) * 0.002;
  } else if (vRegion == 3) {
    col = vec3(0.23, 0.26, 0.13); rough = 0.32;
    hBump = (hN(p * vec3(400.0, 60.0, 400.0)) - 0.5) * 0.0002;
  } else if (vRegion == 4) {
    // ---- eyes: wet sclera, green iris, pupil (looks along +z) ----
    vec3 c = vec3(sign(p.x) * 0.058, 3.635, 0.18);
    vec3 d = normalize(p - c);
    float iris = smoothstep(0.86, 0.885, d.z);
    float pupil = smoothstep(0.965, 0.975, d.z);
    // bloodshot, slightly yellow sclera darkening toward the corners; vivid iris
    vec3 scl = mix(vec3(0.2, 0.2, 0.13), vec3(0.4, 0.39, 0.3), smoothstep(0.3, 0.85, d.z));
    col = mix(scl, vec3(0.06, 0.32, 0.05) * (0.7 + 0.6 * hN(p * 900.0)), iris);
    col = mix(col, vec3(0.01), pupil);
    rough = 0.06;
  } else if (vRegion == 5) {
    col = vec3(0.56, 0.52, 0.4) * (0.85 + 0.15 * hN(p * 300.0)); rough = 0.28;
  } else {
    col = vec3(0.12, 0.025, 0.03); rough = 0.35;
  }
  diffuseColor.rgb = col;
  hRough = rough;
}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = hRough;')
      .replace('#include <normal_fragment_maps>', /* glsl */`
#include <normal_fragment_maps>
{
  // procedural bump in view space (height derivative trick)
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  float rg = float(vRegion);
  float hx = dFdx(hBump), hy = dFdy(hBump);
  if (fwidth(rg) > 0.0) { hx = 0.0; hy = 0.0; }   // no spikes across region borders
  vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (hx * r1 + hy * r2);
  vec3 nb = abs(det) * normal - g;
  // degenerate derivatives (2x2 quads straddling a sliver) gave NaN -> black specks
  if (abs(det) > 1e-14 && dot(nb, nb) > 1e-28 && dot(nb, normal) > 0.0) normal = normalize(nb);
}`)
      .replace('#include <aomap_fragment>', /* glsl */`
{
  float occ = vSkin.z * mix(1.0, vSkin.w, 0.6);
  reflectedLight.indirectDiffuse *= occ;
  reflectedLight.indirectSpecular *= occ * occ;
  reflectedLight.directDiffuse *= mix(0.55, 1.0, vSkin.w);
  reflectedLight.directSpecular *= mix(0.3, 1.0, vSkin.w);
  // a little light bleeding through thin, fleshy skin (cheap subsurface)
  if (vRegion == 0) reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.5, 0.35, 0.2) * 0.05 * occ;
}`);
  };
  mat.customProgramCacheKey = () => 'hulkSkin5';
  return mat;
}

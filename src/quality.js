// ---------------------------------------------------------------------------
// Graphics quality presets, lightest first. Values were picked from measured
// costs (scripts/dev/costs.mjs, scripts/dev/bench.mjs): on the reference iGPU
// the expensive features are, in order, the shadow pass, the dynamic fx point
// lights (they sit in every lit shader even when dark), MSAA, the instanced
// crowd/props, the reflection env map and bloom.
//
//   pixelRatio   render scale cap (× devicePixelRatio)
//   msaa         samples of the HDR render target (0 = off)
//   shadows      sun shadow map; shadowSize its resolution, shadowRange the
//                half-size of the shadow frustum around the player (m)
//   crowdShadow  pedestrians cast sun shadows
//   peds / cars  active pedestrians / moving cars (pools are allocated for
//                the largest preset and trimmed, so presets switch live)
//   rain         rain streak count
//   detailDist   facade-detail / props / trees draw radius (m)
//   viewDist     fog density divisor: < 1 = thicker fog, shorter view (the
//                camera far plane follows it)
//   bloom        bloom pass on/off (its resolution was measured: no gain)
//   fxLights     dynamic point lights for explosions/muzzle flashes
//   envMap       image-based reflections (sky/city env map); envRes its size
//   clearcoat    clear-coat layer on the armor paint
//   aniso        max anisotropic filtering of the procedural textures
//   hudHz        refresh rate of the holographic HUD canvas and markers
//   particles    particle budget multiplier (explosions, smoke, debris)
//   armorDetail  armor tessellation (1 = full; plates, shells, helmet)
// ---------------------------------------------------------------------------
export const PRESETS = {
  min: {
    label: 'MINIMUM', pixelRatio: 0.6, msaa: 0, shadows: false, shadowSize: 512, shadowRange: 120, crowdShadow: false,
    peds: 150, cars: 100, rain: 1200, detailDist: 240, viewDist: 0.6, bloom: false, fxLights: 0,
    envMap: false, envRes: 32, clearcoat: false, aniso: 1, hudHz: 15, particles: 0.35, armorDetail: 0.45,
  },
  low: {
    label: 'LOW', pixelRatio: 0.75, msaa: 0, shadows: false, shadowSize: 1024, shadowRange: 150, crowdShadow: false,
    peds: 450, cars: 220, rain: 2500, detailDist: 360, viewDist: 0.8, bloom: true, fxLights: 1,
    envMap: true, envRes: 64, clearcoat: false, aniso: 2, hudHz: 20, particles: 0.6, armorDetail: 0.6,
  },
  medium: {
    label: 'MEDIUM', pixelRatio: 1.0, msaa: 0, shadows: true, shadowSize: 1024, shadowRange: 160, crowdShadow: false,
    peds: 900, cars: 380, rain: 5500, detailDist: 520, viewDist: 1, bloom: true, fxLights: 2,
    envMap: true, envRes: 128, clearcoat: true, aniso: 4, hudHz: 20, particles: 0.8, armorDetail: 0.8,
  },
  high: {
    label: 'HIGH', pixelRatio: 1.0, msaa: 2, shadows: true, shadowSize: 2048, shadowRange: 220, crowdShadow: true,
    peds: 1500, cars: 560, rain: 9000, detailDist: 700, viewDist: 1, bloom: true, fxLights: 4,
    envMap: true, envRes: 256, clearcoat: true, aniso: 8, hudHz: 30, particles: 1, armorDetail: 1,
  },
};
export const ORDER = ['min', 'low', 'medium', 'high'];
export const MAX = PRESETS.high;
// presets that no longer exist map to the closest one
const MIGRATE = { ultra: 'high', minimum: 'min', potato: 'min' };

// first run: pick from the GPU (integrated GPUs start on LOW, unknown on
// MEDIUM); the player can always change it in the menu
function guess() {
  const mobile = /Mobi|Android/i.test(navigator.userAgent);
  if (mobile) return 'min';
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    gpu = String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl?.getParameter(gl.RENDERER) || '').toLowerCase();
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* no webgl2: the game will fail anyway */ }
  if (/swiftshader|llvmpipe|software|microsoft basic/.test(gpu)) return 'min';
  if (/rtx|radeon rx|rx \d{3,4}|arc\(tm\) a|arc a\d|geforce gtx 1[06-9]|apple m[2-9] (pro|max)/.test(gpu)) return 'high';
  if (/intel|uhd|iris|renoir|vega|radeon\(tm\) graphics|radeon graphics|apple m1|mali|adreno|powervr/.test(gpu)) return 'low';
  return 'medium';
}

function load() {
  // ?quality=min|low|medium|high overrides the saved preset for this session
  try {
    const u = new URLSearchParams(location.search).get('quality');
    if (u && PRESETS[MIGRATE[u] || u]) return MIGRATE[u] || u;
  } catch { /* ignore */ }
  try {
    let v = localStorage.getItem('ironman.quality');
    if (v && MIGRATE[v]) { v = MIGRATE[v]; localStorage.setItem('ironman.quality', v); }
    if (v && PRESETS[v]) return v;
  } catch { /* storage unavailable */ }
  return guess();
}

export const quality = {
  key: load(),
  listeners: [],
  get p() { return PRESETS[this.key]; },
  set(key) {
    key = MIGRATE[key] || key;
    if (!PRESETS[key]) return;
    this.key = key;
    try { localStorage.setItem('ironman.quality', key); } catch { /* ignore */ }
    for (const fn of this.listeners) fn(this.p, key);
  },
  cycle() {
    const i = ORDER.indexOf(this.key);
    this.set(ORDER[(i + 1) % ORDER.length]);
  },
  onChange(fn) { this.listeners.push(fn); },
};

import * as THREE from 'three';
import { ENV } from '../shared.js';
import { canvas2d } from '../gfx.js';

// ---------------------------------------------------------------------------
// Top-down street-light map. Every lamp, storefront strip, tunnel light and
// plaza light is painted once as a soft pool; ground, road, facade and water
// shaders sample it at night. Thousands of lights for one texture fetch.
// ---------------------------------------------------------------------------
// Regional blackout (reversible): the baked canvas is kept pristine in `clean` and repainted with soft black
// discs on top. Ground, roads and the low facade wash all read this map; the global window emissive does not.
let live = null, clean = null;
// up to 4 blackout discs (x, z, radius, 1) for the facade shader: zeroes window/sign emission inside them. r = 0 -> unused.
export const BLACKOUT_DISCS = { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] };
function setDiscs(circles) { for (let i = 0; i < 4; i++) { const o = circles && circles[i]; BLACKOUT_DISCS.value[i].set(o ? o.x : 0, o ? o.z : 0, o ? o.r : 0, 0); } }
export function setBlackout(circles) {
  setDiscs(circles && circles.length ? circles : null);
  if (!live) return false;
  const { c, g, t, rect, SX, SZ } = live;
  if (!circles || !circles.length) {
    if (!clean) return true;
    g.globalCompositeOperation = 'copy'; g.drawImage(clean, 0, 0); g.globalCompositeOperation = 'lighter';
    t.needsUpdate = true; clean = null; return true;
  }
  if (!clean) { [clean] = canvas2d(SX, SZ); clean.getContext('2d').drawImage(c, 0, 0); }
  g.globalCompositeOperation = 'copy'; g.drawImage(clean, 0, 0);
  g.globalCompositeOperation = 'source-over';
  const k = SX / rect.z;
  for (const o of circles) {
    const cx = (o.x - rect.x) * k, cz = (o.z - rect.y) / rect.w * SZ, rr = o.r * k;
    const grad = g.createRadialGradient(cx, cz, 0, cx, cz, rr);
    grad.addColorStop(0, 'rgba(0,0,0,0.97)'); grad.addColorStop(0.8, 'rgba(0,0,0,0.95)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad; g.fillRect(cx - rr, cz - rr, rr * 2, rr * 2);
  }
  g.globalCompositeOperation = 'lighter';
  t.needsUpdate = true;
  return true;
}
export const blackoutActive = () => !!clean;

export function bakeLightMap(roads, buildings, landmarks) {
  const rect = ENV.uLightMapRect.value;   // x, z, width, depth
  // covers the metropolitan extent (core + expansion + north bank)
  rect.set(-1830, -2630, 3660, 4660);
  const SX = 2048, SZ = 2608;
  const [c, g] = canvas2d(SX, SZ);
  g.fillStyle = '#000';
  g.fillRect(0, 0, SX, SZ);
  g.globalCompositeOperation = 'lighter';
  const px = (x) => ((x - rect.x) / rect.z) * SX;
  const pz = (z) => ((z - rect.y) / rect.w) * SZ;
  const k = SX / rect.z;

  const pool = (x, z, r, col, a) => {
    const cx = px(x), cz = pz(z), rr = r * k;
    const grad = g.createRadialGradient(cx, cz, 0, cx, cz, rr);
    grad.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${a})`);
    grad.addColorStop(0.45, `rgba(${col[0]},${col[1]},${col[2]},${a * 0.45})`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(cx - rr, cz - rr, rr * 2, rr * 2);
  };

  for (const l of roads.lamps) {
    pool(l.x, l.z, 19, [255, 190, 120], 0.8);
    if (l.kind === 'median') pool(l.x, l.z, 22, [255, 200, 140], 0.5);
  }
  for (const [x0, z0, x1, z1] of buildings.storefronts) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.floor(len / 5));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const warm = (i * 7) % 3;
      pool(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, 9, warm === 0 ? [255, 220, 170] : warm === 1 ? [200, 220, 255] : [255, 200, 220], 0.32);
    }
  }
  for (const l of [...landmarks.lights, ...(buildings.lights || [])]) {
    pool(l.x, l.z, l.r, l.c.map((v) => Math.round(v * 255)), 0.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  ENV.uLightMap.value = t;
  live = { c, g, t, rect, SX, SZ }; clean = null;
  return t;
}

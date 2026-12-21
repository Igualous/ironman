import * as THREE from 'three';
import { ENV } from '../shared.js';
import { canvas2d, tex } from '../gfx.js';

// ---------------------------------------------------------------------------
// Signage: every named building, shop and landmark gets its own lettering in
// one shared atlas (one texture, one material, a handful of draw calls), and
// digital screens cycle through an ad atlas in the shader (no CPU work).
//
// All names and ads are fictional brands invented for this city.
// ---------------------------------------------------------------------------
const COLS = 4, ROWS = 32, TW = 512, TH = 64;

export class SignAtlas {
  constructor() {
    this.tiles = [];
    this.map = new Map();
  }
  // style: { bg: css|null (transparent letters), fg, glow, font, weight, italic, border }
  tile(text, style = {}) {
    const key = text + '|' + JSON.stringify(style);
    if (this.map.has(key)) return this.map.get(key);
    if (this.tiles.length >= COLS * ROWS) return 0;
    const i = this.tiles.length;
    this.tiles.push({ text, style });
    this.map.set(key, i);
    return i;
  }
  uv(i) {
    const c = i % COLS, r = Math.floor(i / COLS);
    return [c / COLS, 1 - (r + 1) / ROWS, (c + 1) / COLS, 1 - r / ROWS];
  }
  aspect(i) {
    // how wide the lettering reads relative to its height (for sizing quads)
    const t = this.tiles[i];
    return t ? t.aspect || 8 : 8;
  }
  measure() {
    const [, g] = canvas2d(8, 8);
    for (const t of this.tiles) {
      const s = t.style;
      g.font = `${s.italic ? 'italic ' : ''}${s.weight || 800} ${Math.round(TH * 0.62)}px ${s.font || 'Arial'}`;
      const w = g.measureText(t.text).width + TH * 0.6;
      t.scaleX = Math.min(1, (TW - 8) / w);
      t.aspect = Math.max(2, Math.min(TW / TH, (w * t.scaleX) / TH));
    }
  }
  texture() {
    const [c, g] = canvas2d(TW * COLS, TH * ROWS);
    g.clearRect(0, 0, c.width, c.height);
    this.tiles.forEach((t, i) => {
      const s = t.style;
      const x = (i % COLS) * TW, y = Math.floor(i / COLS) * TH;
      g.save();
      g.beginPath(); g.rect(x, y, TW, TH); g.clip();
      if (s.bg) {
        g.fillStyle = s.bg; g.fillRect(x, y, TW, TH);
        if (s.border) { g.strokeStyle = s.border; g.lineWidth = 4; g.strokeRect(x + 3, y + 3, TW - 6, TH - 6); }
      }
      g.translate(x + TW / 2, y + TH / 2 + 2);
      g.scale(t.scaleX || 1, 1);
      g.font = `${s.italic ? 'italic ' : ''}${s.weight || 800} ${Math.round(TH * 0.62)}px ${s.font || 'Arial'}`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      if (s.glow) { g.shadowColor = s.glow; g.shadowBlur = 10; }
      g.fillStyle = s.fg || '#fff';
      g.fillText(t.text, 0, 0);
      g.restore();
    });
    const t = tex(c, { repeat: false });
    t.anisotropy = 4;
    return t;
  }
}

// Quads that carry atlas UVs and a glow factor: aGlow = (emissive, nightOnly)
export class SignBuilder {
  constructor() { this.pos = []; this.nrm = []; this.uv = []; this.glow = []; this.idx = []; }
  // centre (x,y,z), width w, height h, facing yaw (normal = (sin yaw, 0, cos yaw)), uv rect
  quad(x, y, z, w, h, yaw, uvr, glow = 1.5, night = 0.85) {
    const nx = Math.sin(yaw), nz = Math.cos(yaw);
    const tx = Math.cos(yaw), tz = -Math.sin(yaw);   // right vector when looking at the face
    const b = this.pos.length / 3;
    const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [sx, sy] of pts) {
      this.pos.push(x + tx * sx * w / 2, y + sy * h / 2, z + tz * sx * w / 2);
      this.nrm.push(nx, 0, nz);
      this.glow.push(glow, night);
    }
    const [u0, v0, u1, v1] = uvr;
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  // horizontal quad (roof lettering / helipad names) facing up
  flat(x, y, z, w, h, yaw, uvr, glow = 0.6) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const b = this.pos.length / 3;
    for (const [sx, sz] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
      const lx = sx * w / 2, lz = sz * h / 2;
      this.pos.push(x + lx * c + lz * s, y, z - lx * s + lz * c);
      this.nrm.push(0, 1, 0);
      this.glow.push(glow, 0.9);
    }
    const [u0, v0, u1, v1] = uvr;
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  build() {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aGlow', new THREE.Float32BufferAttribute(this.glow, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export function signMaterial(map) {
  const m = new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 1, roughness: 0.45, metalness: 0.1,
    transparent: false, alphaTest: 0.35, side: THREE.DoubleSide,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNight = ENV.uNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aGlow; varying vec2 vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight; varying vec2 vGlow;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance *= vGlow.x * mix(1.0, mix(0.12, 1.0, uNight), vGlow.y);`);
  };
  m.customProgramCacheKey = () => 'sign-v1';
  return m;
}

// ---------------------------------------------------------------------------
// Digital screens / jumbotrons: ad atlas 4x4, the shader rotates ads with a
// wipe transition and adds pixel grid + scan shimmer.
// ---------------------------------------------------------------------------
const ADS = [
  // headline, tagline, bg, accent, text  (all invented brands)
  ['NOVATECH', 'THE FUTURE, ASSEMBLED', '#04121e', '#39d2ff', '#e8fbff'],
  ['ORBIT COLA', 'ICE COLD SINCE NOW', '#2a0508', '#ff3b3b', '#fff2e0'],
  ['APEX', 'FINANCIAL CENTER', '#0d0d12', '#d8b45a', '#ffffff'],
  ['STRIDE', 'RUN THE CITY', '#120a02', '#ff8a1f', '#ffffff'],
  ['LUMEN X', 'SEE MORE. CARRY LESS.', '#f2f2f0', '#222222', '#111111'],
  ['METRO ARENA', 'FINALS TONIGHT 8PM', '#04102a', '#ffd23f', '#ffffff'],
  ['SKYNEEDLE', 'OBSERVATION DECK', '#140826', '#b46bff', '#f6eaff'],
  ['BIG STACK', 'DOUBLE TROUBLE BURGER', '#300c00', '#ffb000', '#fff5d6'],
  ['HALCYON U', 'ENROLL FOR SPRING', '#0a1f14', '#56e39f', '#eafff4'],
  ['VERTEX', 'RESEARCH THAT MATTERS', '#071a24', '#4ff0d8', '#e0fffb'],
  ['AURORA AIR', 'FLY BEYOND', '#05132b', '#7fb8ff', '#ffffff'],
  ['NOVA MODA', 'SPRING COLLECTION', '#26061a', '#ff5fb0', '#ffe6f3'],
  ['CHANNEL 9', 'NEWS AT ELEVEN', '#1a0303', '#ff4040', '#ffffff'],
  ['PIXEL PALACE', 'INSERT COIN', '#0b0420', '#9b5cff', '#5cf2ff'],
  ['GRAND METRO', 'HOTEL & SPA', '#100c06', '#e6c27a', '#fff8e8'],
  ['ZEPHYR EV', 'ZERO TO SILENT', '#06140f', '#6cffb4', '#ffffff'],
];

let _adTex = null;
export function adAtlasTexture() {
  if (_adTex) return _adTex;
  const W = 512, H = 256;
  const [c, g] = canvas2d(W * 4, H * 4);
  ADS.forEach(([t1, t2, bg, ac, fg], i) => {
    g.save();
    g.translate((i % 4) * W, Math.floor(i / 4) * H);
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, bg); grad.addColorStop(1, '#000');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    // abstract graphic: rings / bars / sweep, varied per ad
    g.globalAlpha = 0.55;
    g.strokeStyle = ac; g.fillStyle = ac;
    if (i % 3 === 0) { for (let k = 0; k < 5; k++) { g.lineWidth = 6 - k; g.beginPath(); g.arc(W * 0.82, H * 0.5, 30 + k * 26, 0, Math.PI * 2); g.stroke(); } }
    else if (i % 3 === 1) { for (let k = 0; k < 9; k++) g.fillRect(W * 0.62 + k * 20, H * (0.85 - 0.07 * k), 12, H * 0.07 * k + 10); }
    else { g.lineWidth = 18; g.beginPath(); g.moveTo(-20, H * 0.9); g.quadraticCurveTo(W * 0.5, H * 0.2, W + 20, H * 0.55); g.stroke(); }
    g.globalAlpha = 1;
    g.shadowColor = ac; g.shadowBlur = 18;
    g.fillStyle = fg;
    g.font = `900 ${t1.length > 9 ? 62 : 78}px Arial`; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(t1, 28, H * 0.42);
    g.shadowBlur = 6; g.fillStyle = ac; g.font = '700 28px Arial';
    g.fillText(t2, 30, H * 0.74);
    g.restore();
  });
  _adTex = tex(c, { repeat: false });
  _adTex.anisotropy = 4;
  return _adTex;
}

export class ScreenBuilder {
  constructor() { this.pos = []; this.nrm = []; this.uv = []; this.seed = []; this.idx = []; }
  quad(x, y, z, w, h, yaw, seed = Math.random()) {
    const nx = Math.sin(yaw), nz = Math.cos(yaw), tx = Math.cos(yaw), tz = -Math.sin(yaw);
    const b = this.pos.length / 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.pos.push(x + tx * sx * w / 2, y + sy * h / 2, z + tz * sx * w / 2);
      this.nrm.push(nx, 0, nz);
      this.seed.push(seed, w / h);
    }
    this.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  // cylindrical band screen (wraps a round tower / arena)
  band(cx, cz, r, y0, y1, a0, a1, seed = Math.random(), seg = 24) {
    const b = this.pos.length / 3;
    for (let i = 0; i <= seg; i++) {
      const a = a0 + (a1 - a0) * (i / seg);
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      this.pos.push(x, y0, z, x, y1, z);
      this.nrm.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 0, Math.sin(a));
      const u = (i / seg) * Math.max(1, Math.round(((a1 - a0) * r) / ((y1 - y0) * 2)));
      this.uv.push(u, 0, u, 1);
      this.seed.push(seed, 2, seed, 2);
    }
    for (let i = 0; i < seg; i++) {
      const k = b + i * 2;
      this.idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  build() {
    if (!this.pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(this.seed, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

export function screenMaterial() {
  const m = new THREE.MeshBasicMaterial({ map: adAtlasTexture(), side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = ENV.uTime;
    sh.uniforms.uNight = ENV.uNight;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aSeed; varying vec2 vSeed; varying vec2 vUv2;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeed = aSeed; vUv2 = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uNight; varying vec2 vSeed; varying vec2 vUv2;`)
      .replace('#include <map_fragment>', `
        {
          // which ad: each screen cycles on its own clock, wipe transition
          float t = uTime / 7.0 + vSeed.x * 37.0;
          float k = floor(t), ph = fract(t);
          vec2 uv = fract(vUv2);
          float wipe = step(uv.x, smoothstep(0.0, 0.12, ph));
          float idA = mod(floor(hash1(k - 1.0 + vSeed.x * 13.0) * 16.0), 16.0);
          float idB = mod(floor(hash1(k + vSeed.x * 13.0) * 16.0), 16.0);
          float id = mix(idA, idB, wipe);
          vec2 tuv = vec2((mod(id, 4.0) + uv.x) / 4.0, 1.0 - (floor(id / 4.0) + 1.0 - uv.y) / 4.0);
          vec3 c = texture2D(map, tuv).rgb;
          // pixel grid + gentle shimmer
          vec2 px = fract(vUv2 * vec2(160.0 * vSeed.y, 90.0));
          c *= 0.82 + 0.18 * step(0.18, px.x) * step(0.18, px.y);
          c *= 0.94 + 0.06 * sin(uTime * 3.0 + vUv2.y * 40.0);
          diffuseColor.rgb = c * mix(1.6, 3.2, uNight);
        }`)
      .replace('void main() {', 'float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }\nvoid main() {');
  };
  m.customProgramCacheKey = () => 'screen-v1';
  return m;
}

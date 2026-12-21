import * as THREE from 'three';
import { canvas2d, tex, makeRng, normalFromHeight } from '../gfx.js';

// Micro-detail normal maps for the armor. Plate UVs are metric (~18 units per
// meter), so these tile at a few centimeters: paint flake, undersuit ribbing,
// nanotech hex cells, brushed metal.
let cache = null;

function heightCanvas(S, draw) {
  const [c, g] = canvas2d(S, S);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, S, S);
  draw(g, S);
  return c;
}

export function armorTextures() {
  if (cache) return cache;
  const rng = makeRng(4242);

  // metallic paint: fine flake noise + faint orange peel
  const flake = heightCanvas(256, (g, S) => {
    for (let i = 0; i < 9000; i++) {
      const v = 110 + rng() * 40;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(rng() * S, rng() * S, 1 + rng(), 1 + rng());
    }
  });

  // undersuit: horizontal ribs crossed by a fine mesh weave
  const rib = heightCanvas(256, (g, S) => {
    for (let y = 0; y < S; y += 16) {
      const grad = g.createLinearGradient(0, y, 0, y + 16);
      grad.addColorStop(0, '#404040');
      grad.addColorStop(0.35, '#d0d0d0');
      grad.addColorStop(0.7, '#a0a0a0');
      grad.addColorStop(1, '#404040');
      g.fillStyle = grad;
      g.fillRect(0, y, S, 16);
    }
    g.globalAlpha = 0.25;
    for (let x = 0; x < S; x += 4) {
      g.fillStyle = x % 8 ? '#606060' : '#a0a0a0';
      g.fillRect(x, 0, 2, S);
    }
    g.globalAlpha = 1;
  });

  // nanotech: hexagonal cells with soft raised centers
  const hex = heightCanvas(256, (g, S) => {
    const r = 16;
    const h = Math.sqrt(3) * r;
    g.strokeStyle = '#3a3a3a';
    g.lineWidth = 2.2;
    for (let row = -1; row < S / h + 2; row++) {
      for (let col = -1; col < S / (r * 1.5) + 2; col++) {
        const cx = col * r * 1.5;
        const cy = row * h + (col % 2 ? h / 2 : 0);
        const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        grad.addColorStop(0, '#9a9a9a');
        grad.addColorStop(1, '#787878');
        g.fillStyle = grad;
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          const px = cx + Math.cos(a) * (r - 1), py = cy + Math.sin(a) * (r - 1);
          if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.closePath();
        g.fill();
        g.stroke();
      }
    }
  });

  // brushed metal: long streaks
  const brushed = heightCanvas(256, (g, S) => {
    for (let i = 0; i < 1400; i++) {
      const v = 100 + rng() * 60;
      g.fillStyle = `rgba(${v},${v},${v},0.5)`;
      g.fillRect(rng() * S, rng() * S, 20 + rng() * 90, 1);
    }
  });

  // plated panel: recessed panel seams on an irregular grid, rivet heads at the
  // seam crossings, soft chamfer along every seam, plus fine flake + micro
  // scratches. One 512 tile shared by every painted/anodised plate.
  const panel = heightCanvas(512, (g, S) => {
    const cols = [0, 300, 512], rows = [0, 210, 512];
    g.fillStyle = '#8c8c8c';
    for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < cols.length - 1; i++) {
      // each panel a hair different in height: plates overlap
      const v = 124 + rng() * 22;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(cols[i] + 3, rows[j] + 3, cols[i + 1] - cols[i] - 6, rows[j + 1] - rows[j] - 6);
      // chamfer: light lip inside the seam
      g.strokeStyle = 'rgba(170,170,170,0.35)'; g.lineWidth = 2;
      g.strokeRect(cols[i] + 5, rows[j] + 5, cols[i + 1] - cols[i] - 10, rows[j + 1] - rows[j] - 10);
    }
    // seams (dark grooves)
    g.fillStyle = '#4a4a4a';
    for (const x of cols) g.fillRect(x - 1.5, 0, 3, S);
    for (const y of rows) g.fillRect(0, y - 1.5, S, 3);
    // rivets
    for (const x of cols) for (const y of rows) {
      for (const [ox, oy] of [[11, 11], [-11, 11], [11, -11], [-11, -11]]) {
        const grad = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, 4);
        grad.addColorStop(0, '#f2f2f2'); grad.addColorStop(1, '#808080');
        g.fillStyle = grad; g.beginPath(); g.arc(x + ox, y + oy, 3.6, 0, 7); g.fill();
      }
    }
    // flake + scratches
    for (let i = 0; i < 12000; i++) {
      const v = 112 + rng() * 34;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(rng() * S, rng() * S, 1 + rng(), 1 + rng());
    }
    g.lineWidth = 0.7;
    for (let i = 0; i < 160; i++) {
      const v = rng() < 0.5 ? 70 : 200; g.strokeStyle = `rgba(${v},${v},${v},0.35)`;
      const x = rng() * S, y = rng() * S, a = rng() * Math.PI, L = 6 + rng() * 26;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); g.stroke();
    }
  });

  // finish map (G = roughness mult, B = metalness mult): polished plate
  // centres, satin brushed bands, dull worn seams/edges. 256 tile, same UVs.
  const [fc, fg] = canvas2d(256, 256);
  fg.fillStyle = 'rgb(255,190,255)'; fg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 40; i++) {            // satin/brushed bands
    fg.fillStyle = `rgba(255,${215 + rng() * 40},${225 + rng() * 30},${0.25 + rng() * 0.3})`;
    fg.fillRect(0, rng() * 256, 256, 2 + rng() * 10);
  }
  for (let i = 0; i < 14; i++) {            // matte worn patches
    const x = rng() * 256, y = rng() * 256, r = 6 + rng() * 22;
    const gr = fg.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(255,255,170,0.5)'); gr.addColorStop(1, 'rgba(255,255,170,0)');
    fg.fillStyle = gr; fg.fillRect(x - r, y - r, r * 2, r * 2);
  }
  fg.fillStyle = 'rgba(255,255,140,0.85)';   // seams: rough, less metallic
  fg.fillRect(0, 0, 256, 2); fg.fillRect(0, 0, 2, 256);

  const mk = (c, strength, rep) => {
    const t = tex(normalFromHeight(c, strength), { srgb: false });
    t.repeat.set(rep, rep);
    return t;
  };
  cache = {
    flake: mk(flake, 0.6, 1.5),
    rib: mk(rib, 2.0, 2.2),
    hex: mk(hex, 1.8, 1),
    brushed: mk(brushed, 0.9, 1),
    panel: mk(panel, 1.3, 0.4),
    finish: (() => { const t = tex(fc, { srgb: false }); t.repeat.set(0.9, 0.9); return t; })(),
  };
  return cache;
}

// Emissive hex trace map for nanotech suits (thin glowing cell borders).
let hexGlow = null;
export function hexGlowTexture() {
  if (hexGlow) return hexGlow;
  const S = 256;
  const [c, g] = canvas2d(S, S);
  g.fillStyle = '#000';
  g.fillRect(0, 0, S, S);
  const r = 16, h = Math.sqrt(3) * r;
  const rng = makeRng(77);
  g.lineWidth = 1.2;
  for (let row = -1; row < S / h + 2; row++) {
    for (let col = -1; col < S / (r * 1.5) + 2; col++) {
      if (rng() > 0.18) continue;
      const cx = col * r * 1.5, cy = row * h + (col % 2 ? h / 2 : 0);
      g.strokeStyle = `rgba(255,255,255,${0.4 + rng() * 0.6})`;
      g.beginPath();
      for (let k = 0; k <= 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const px = cx + Math.cos(a) * (r - 1), py = cy + Math.sin(a) * (r - 1);
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.stroke();
    }
  }
  hexGlow = tex(c);
  void THREE;
  return hexGlow;
}

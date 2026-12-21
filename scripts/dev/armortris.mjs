// Triangles / vertices / build time per suit and LOD (run with vite on PORT, default 5720)
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.goto(`http://localhost:${process.env.PORT || 5720}/dev/armor.html?suits=mk3`);
await page.waitForFunction(() => window.done === true, null, { timeout: 120000 });
const res = await page.evaluate(async () => {
  const { SUITS, buildSuit } = await import('/src/suits.js');
  const { GEO } = await import('/src/armor/geom.js');
  const out = {};
  for (const def of SUITS) {
    const row = {};
    for (const lod of [1, 0.6, 0.3]) {
      const d0 = GEO.detail; GEO.detail = lod;
      const t0 = performance.now();
      const p = buildSuit(def, { unmerged: false, lodScale: 1 });
      const ms = performance.now() - t0;
      GEO.detail = d0;
      let tris = 0, verts = 0;
      p.root.traverse((o) => { if (o.isSkinnedMesh) { const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3; verts += g.attributes.position.count; } });
      row[lod] = { tris: Math.round(tris), verts, ms: Math.round(ms) };
      break;
    }
    out[def.id] = row[1];
  }
  return out;
});
console.log('suit tris verts buildMs');
for (const [k, v] of Object.entries(res)) console.log(k.padEnd(11), String(v.tris).padStart(8), String(v.verts).padStart(8), String(v.ms).padStart(6));
await browser.close();

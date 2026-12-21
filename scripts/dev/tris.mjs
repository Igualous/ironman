import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://localhost:5199/');
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#launchBtn');
await page.waitForTimeout(3500);
const r = await page.evaluate(() => {
  const G = window.__GAME__;
  const rows = [];
  G.scene.traverse((o) => {
    if (!(o.isMesh || o.isPoints) || !o.visible) return;
    let p = o; let vis = true; while (p) { if (!p.visible) vis = false; p = p.parent; }
    if (!vis) return;
    const g = o.geometry;
    const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
    const n = o.isInstancedMesh ? o.count : (g.isInstancedBufferGeometry ? g.instanceCount : 1);
    const key = (o.material.customProgramCacheKey?.() || o.material.type) + (o.isInstancedMesh ? ' [inst]' : '');
    rows.push({ key, tris: tris * n, n, per: tris, shadow: o.castShadow });
  });
  const agg = {};
  for (const r of rows) { const a = agg[r.key] ||= { tris: 0, objs: 0, shadowTris: 0 }; a.tris += r.tris; a.objs++; if (r.shadow) a.shadowTris += r.tris; }
  return Object.entries(agg).sort((a, b) => b[1].tris - a[1].tris).slice(0, 18).map(([k, v]) => `${k.padEnd(34)} ${(v.tris / 1e6).toFixed(2)}M tris (${v.objs} objs, shadow ${(v.shadowTris / 1e6).toFixed(2)}M)`);
});
console.log(r.join('\n'));
await browser.close();

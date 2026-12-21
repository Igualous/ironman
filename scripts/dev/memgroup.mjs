// Group scene geometry bytes by owner (top-level ancestor name / material key).
import { chromium } from 'playwright';
const Q = process.argv[2] || 'high', WAIT = +(process.argv[3] || 8);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript((q) => { localStorage.setItem('ironman.quality', q); }, Q);
const page = await ctx.newPage();
await page.goto((process.env.MEM_URL || 'http://localhost:5411/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(WAIT * 1000);
const r = await page.evaluate(() => {
  const G = window.__GAME__, S = G.scene; const seen = new Set(); const groups = {};
  const top = (o) => { let p = o; const chain = []; while (p && p !== S) { chain.push(p); p = p.parent; } const t = chain[chain.length - 1]; const t2 = chain[chain.length - 2]; return (t?.name || t?.type || '?') + '/' + (t2?.name || t2?.type || ''); };
  S.traverse((o) => { if (!o.geometry || seen.has(o.geometry)) return; seen.add(o.geometry); const g = o.geometry; let b = 0; for (const k in g.attributes) { const a = g.attributes[k]; b += (a.isInterleavedBufferAttribute ? 0 : a.array.byteLength); } if (g.index) b += g.index.array.byteLength; const k = top(o) + (o.isInstancedMesh ? ' [inst]' : o.isSkinnedMesh ? ' [skin]' : ''); const e = groups[k] || (groups[k] = { n: 0, mb: 0, verts: 0, attrs: new Set() }); e.n++; e.mb += b / 1048576; e.verts += g.attributes.position?.count || 0; Object.keys(g.attributes).forEach((a) => e.attrs.add(a + ':' + g.attributes[a].array.constructor.name.replace('Array', ''))); });
  return Object.entries(groups).map(([k, e]) => [k, e.n, +e.mb.toFixed(1), e.verts, [...e.attrs].join(',')]).sort((a, b) => b[2] - a[2]).slice(0, 25);
});
for (const x of r) console.log(x.join(' | '));
await browser.close();

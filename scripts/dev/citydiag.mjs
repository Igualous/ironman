// Dev: per-category render cost at a viewpoint (hide one category at a time).
// node scripts/dev/citydiag.mjs x y z yaw pitch   (ROAM_URL as city.mjs)
import { chromium } from 'playwright';
const [x = 0, y = 2, z = 40, yaw = 0, pitch = -0.05] = process.argv.slice(2).map(Number);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto((process.env.ROAM_URL || 'http://localhost:5199/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 300000, state: 'attached' });
await page.click('#modeFree', { timeout: 15000 }).catch(() => {});
await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(2000);
const r = await page.evaluate(async ([x, y, z, yaw, pitch]) => {
  const G = window.__GAME__, P = G.player, R = G.renderer;
  P.position.set(x, y, z); P.grounded = y < 5; P.yaw = yaw; P.pitch = pitch; G.env.hours = 13; G.env.timeScale = 0; G.env.advanceTime(0);
  await new Promise((r) => setTimeout(r, 2500));
  const sample = async () => {
    await new Promise((r) => setTimeout(r, 300));
    const t0 = performance.now(); let n = 0;
    await new Promise((res) => { const f = () => { n++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    R.info.autoReset = false; R.info.reset();
    await new Promise((r) => requestAnimationFrame(r));
    const s = `${(n / 2).toFixed(1)} fps calls ${R.info.render.calls} tris ${(R.info.render.triangles / 1e6).toFixed(2)}M`;
    R.info.autoReset = true;
    return s;
  };
  const key = (o) => o.material?.customProgramCacheKey?.() || o.material?.type || '?';
  // census
  const cen = {};
  G.scene.traverse((o) => { if (!o.isMesh || !o.visible) return; const k = key(o); const c = cen[k] || (cen[k] = { n: 0, tris: 0 }); c.n++; const g = o.geometry; const t = (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); c.tris += t; });
  const out = ['base ' + await sample()];
  const cats = Object.keys(cen).sort((a, b) => cen[b].tris - cen[a].tris).slice(0, 12);
  for (const c of cats) {
    const hidden = [];
    G.scene.traverse((o) => { if (o.isMesh && o.visible && key(o) === c) { o.visible = false; hidden.push(o); } });
    out.push(`-${c} (${cen[c].n} meshes, ${(cen[c].tris / 1e6).toFixed(2)}M tris): ` + await sample());
    hidden.forEach((o) => (o.visible = true));
  }
  const sh = R.shadowMap.enabled; R.shadowMap.enabled = false; G.scene.traverse((o) => o.material && (o.material.needsUpdate = true));
  out.push('-shadows ' + await sample()); R.shadowMap.enabled = sh; G.scene.traverse((o) => o.material && (o.material.needsUpdate = true));
  return out;
}, [x, y, z, yaw, pitch]);
console.log(r.join('\n'));
await browser.close();

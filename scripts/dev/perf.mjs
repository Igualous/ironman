// Quick feature-cost probe (A/B toggles inside ONE page, so treat the numbers
// as indicative only — the regression ruler is scripts/dev/bench.mjs).
//   PERF_URL=http://localhost:5311/ node scripts/dev/perf.mjs
// Launches Free Roam, then samples fps / draw calls / triangles at altitude,
// on the street, and with crowd, vehicles, shadows or facades hidden.
// Materials are matched by cache-key prefix (crowd-*, vehicle-*, facade-*) so
// version bumps (crowd-v2, vehicle-v2, facade-v2…) do not silently break it.
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto((process.env.PERF_URL || 'http://localhost:5199/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree');
await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(1500);
const r = await page.evaluate(async () => {
  const G = window.__GAME__;
  const R = G.renderer;
  const sample = async (label) => {
    await new Promise((r) => setTimeout(r, 400));
    const ft = [];
    let last = performance.now();
    await new Promise((res) => { const f = (t) => { ft.push(t - last); last = t; if (ft.length < 120) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    // renderer.info for the whole frame (shadow + scene + post passes)
    R.info.autoReset = false; R.info.reset();
    await new Promise((r) => requestAnimationFrame(() => r()));
    R.info.reset();
    await new Promise((r) => requestAnimationFrame(() => r()));
    const info = { calls: R.info.render.calls, tris: R.info.render.triangles };
    R.info.autoReset = true;
    ft.sort((a, b) => a - b);
    return `${label.padEnd(20)} p50 ${ft[60].toFixed(1)} ms  p95 ${ft[114].toFixed(1)} ms  calls ${info.calls}  tris ${(info.tris / 1e6).toFixed(2)}M`;
  };
  const key = (o) => o.material?.customProgramCacheKey?.() || '';
  const hold = (x, y, z) => { G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); };
  const out = [];
  hold(0, 120, 300); G.player.grounded = false;
  out.push(await sample('baseline (alt 120)'));
  hold(85.5, G.world.groundHeight(85.5, 262), 262); G.player.grounded = true;
  out.push(await sample('baseline (street)'));
  const hide = (pred) => { const list = []; G.scene.traverse((o) => { if (pred(o) && o.visible) { o.visible = false; list.push(o); } }); return () => list.forEach((o) => (o.visible = true)); };
  let undo = hide((o) => o.isInstancedMesh && key(o).startsWith('crowd-'));
  out.push(await sample('no crowd')); undo();
  undo = hide((o) => o.isInstancedMesh && key(o).startsWith('vehicle-'));
  out.push(await sample('no vehicles')); undo();
  const sh = R.shadowMap.enabled; R.shadowMap.enabled = false; G.scene.traverse((o) => o.material && (o.material.needsUpdate = true));
  out.push(await sample('no shadows')); R.shadowMap.enabled = sh; G.scene.traverse((o) => o.material && (o.material.needsUpdate = true));
  undo = hide((o) => o.isMesh && key(o).startsWith('facade-'));
  out.push(await sample('no facades')); undo();
  return out;
});
console.log(r.join('\n'));
await browser.close();

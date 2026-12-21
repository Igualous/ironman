import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://localhost:5199/');
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#launchBtn');
await page.waitForTimeout(3500);
const r = await page.evaluate(async () => {
  const G = window.__GAME__;
  const T = {};
  const wrap = (obj, name, label) => {
    const f = obj[name].bind(obj);
    obj[name] = (...a) => { const t = performance.now(); const r = f(...a); T[label] = (T[label] || 0) + performance.now() - t; return r; };
  };
  wrap(G.traffic, 'update', 'traffic'); wrap(G.crowd, 'update', 'crowd'); wrap(G.world, 'update', 'world');
  wrap(G.env, 'update', 'env'); wrap(G.fx, 'update', 'fx'); wrap(G.player, 'update', 'player');
  wrap(G.hud, 'drawHolo', 'hud'); wrap(G.enemies, 'update', 'enemies'); wrap(G.heli, 'update', 'heli');
  const comp = G.composer; wrap(comp, 'render', 'render');
  let frames = 0; const t0 = performance.now();
  await new Promise((res) => { const f = () => { frames++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
  return Object.entries(T).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.padEnd(10)} ${(v / frames).toFixed(2)} ms/frame`).concat([`frames ${frames} in 3s`]);
});
console.log(r.join('\n'));
await browser.close();

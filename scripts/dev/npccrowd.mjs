// NPC crowd bench: spawns many civilians + criminals (many distinct looks) near the player, reports
// shared-geometry bytes, frame time, draw calls and triangles.
//   URL=http://localhost:5651/ N=80 node scripts/dev/npccrowd.mjs
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5651/', N = +(process.env.N || 80);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 560 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL + '?unlockall&quality=high');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
const r = await page.evaluate(async (N) => {
  const G = window.__GAME__, L = G.living, A = L.ctx.actors, w = G.world;
  L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false;
  const gm = await import('/src/world/events/crime/ground.js');
  let best = null;
  for (let x = -200; x <= 200 && !best; x += 20) for (let z = -100; z <= 300 && !best; z += 20) { const o = gm.findOpenGround(w, x, z, 9, 1); if (o.moved === 0) best = { x, z }; }
  const gy = w.groundHeight(best.x, best.z);
  G.player.position.set(best.x, gy + 1.8, best.z + 14); G.player.velocity.set(0, 0, 0);
  const ks = ['common', 'robber', 'merc', 'gang', 'security', 'tech', 'armored', 'specialist'], items = [];
  const styles = ['any', 'worker', 'office', 'shop', 'tech', 'victim'];
  for (let i = 0; i < N; i++) {
    const a = i % 2 ? A.thug({ look: ks[i % 8], tint: i % 8 === 3 ? 0x3fa0d8 : null, n: i }) : A.civilian({ style: styles[i % 6], n: i });
    const x = best.x + ((i % 10) - 4.5) * 1.6, z = best.z - Math.floor(i / 10) * 1.8;
    a.position.set(x, w.groundHeight(x, z) + 1.1, z); a.group.rotation.y = Math.PI; a._tx = x; a._tz = z; items.push(a);
  }
  const frame = () => new Promise((res) => requestAnimationFrame(res));
  for (let i = 0; i < 20; i++) { for (const a of items) { a.position.x = a._tx; a.position.z = a._tz; } L.update(0.05); await frame(); }
  const ts = []; let t0 = performance.now();
  for (let i = 0; i < 120; i++) { for (const a of items) { a.position.x = a._tx; a.position.z = a._tz; } G.player.health = 9999; L.update(0.016); await frame(); const t = performance.now(); ts.push(t - t0); t0 = t; }
  ts.sort((a, b) => a - b);
  const i = G.renderer.info;
  return { N, cache: { MB: +(globalThis.__NPC_STAT.bytes / 1048576).toFixed(2), verts: globalThis.__NPC_STAT.verts, geos: globalThis.__NPC_STAT.geos }, p50: ts[60].toFixed(1), p95: ts[114].toFixed(1), calls: i.render.calls, tris: i.render.triangles, geos: i.memory.geometries };
}, N);
console.log(JSON.stringify(r, null, 1)); console.log(errs.length ? 'ERR ' + errs.slice(0, 3) : 'no errors');
await browser.close();

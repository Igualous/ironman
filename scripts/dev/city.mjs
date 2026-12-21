// Dev: city benchmark + screenshot tour (Free Roam).
// node scripts/dev/city.mjs <outPrefix> [tour]
//   ROAM_URL  base url (default http://localhost:5199/)
// Prints build time, per-viewpoint fps / draw calls / triangles, CPU ms of
// traffic + crowd + world updates, and saves one screenshot per viewpoint.
import { chromium } from 'playwright';
const [, , out = '/tmp/city', tourName = 'default'] = process.argv;
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
const t0 = Date.now();
await page.goto((process.env.ROAM_URL || 'http://localhost:5199/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 300000, state: 'attached' });
const loadMs = Date.now() - t0;
await page.click('#modeFree', { timeout: 15000 }).catch(() => {});
await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(2500);
console.log(`load ${loadMs} ms`);

// viewpoints: [label, x, y, z, yaw, pitch, hours]
const TOURS = {
  default: [
    ['plaza-street', 0, 2, 40, 0, -0.05, 13],
    ['downtown-alt120', 0, 120, 300, 0, 0.25, 13],
    ['overview-alt450', 0, 450, 900, 0, 0.45, 15],
    ['east-tech', 1450, 60, 200, 1.2, 0.15, 13],
    ['west-industrial', -1450, 50, 500, -1.2, 0.2, 13],
    ['south-res', 300, 30, 1600, 0.4, 0.15, 13],
    ['night-alt200', 0, 200, 600, 0, 0.3, 22],
  ],
};
const tour = TOURS[tourName] || TOURS.default;
for (const [label, x, y, z, yaw, pitch, hours] of tour) {
  const r = await page.evaluate(async ([x, y, z, yaw, pitch, hours]) => {
    const G = window.__GAME__;
    const P = G.player;
    G.env.hours = hours; G.env.timeScale = 0; G.env.advanceTime(0);
    P.position.set(x, y, z);
    P.velocity?.set(0, 0, 0);
    P.grounded = y < 5; P.jumping = false;
    if (P.yaw !== undefined) P.yaw = yaw;
    if (P.pitch !== undefined) P.pitch = pitch;
    await new Promise((r) => setTimeout(r, 1500));
    // per-system CPU timing
    const wrap = (obj, name) => {
      const f = obj[name]; let acc = 0, n = 0;
      obj[name] = function (...a) { const t = performance.now(); const r = f.apply(this, a); acc += performance.now() - t; n++; return r; };
      return () => { obj[name] = f; return n ? acc / n : 0; };
    };
    const un = [wrap(G.traffic, 'update'), wrap(G.crowd, 'update'), wrap(G.world, 'update')];
    const R = G.renderer;
    const t0 = performance.now(); let n = 0;
    await new Promise((res) => { const f = () => { n++; if (performance.now() - t0 < 2500) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
    const ms = un.map((u) => u().toFixed(2));
    R.info.autoReset = false; R.info.reset();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const info = { calls: R.info.render.calls / 2, tris: R.info.render.triangles / 2 };
    R.info.autoReset = true;
    return `fps ${(n / 2.5).toFixed(1)} calls ${info.calls.toFixed(0)} tris ${(info.tris / 1e6).toFixed(2)}M  cpu traffic ${ms[0]} crowd ${ms[1]} world ${ms[2]} ms  geos ${R.info.memory.geometries} tex ${R.info.memory.textures} progs ${R.info.programs?.length}`;
  }, [x, y, z, yaw, pitch, hours]).catch((e) => 'ERR ' + e.message);
  await page.screenshot({ path: `${out}-${label}.png` });
  console.log(label.padEnd(18), r);
}
const extra = await page.evaluate(() => {
  const G = window.__GAME__;
  const L = G.world.layout;
  return { blocks: L.blocks.length, segs: L.segments.length, nodes: L.nodes.length, colliders: G.world.colliders.length, cars: G.traffic.vehicles.length, parked: G.traffic.parked.length, peds: G.crowd.peds.length, bounds: L.bounds };
}).catch((e) => 'ERR ' + e.message);
console.log('world', JSON.stringify(extra));
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 20).join('\n'));
await browser.close();

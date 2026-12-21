// Dev: Hulkbuster scale checks + side-by-side shots on the combat bench.
//   HB_URL=http://localhost:5471/ OUT=/path/prefix node scripts/dev/hulkbuster.mjs [measure|shots]
import { chromium } from 'playwright';
const url = process.env.HB_URL || 'http://localhost:5471/';
const out = process.env.OUT || '/tmp/hb';
const which = process.argv[2] || 'measure';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const errs = [];
async function open(suit, w = 700, h = 560) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(url + `dev/abilities.html?suit=${suit}&q=min`);
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  return page;
}
if (which === 'measure') {
  for (const s of ['mk7', 'hulkbuster']) {
    const page = await open(s);
    const r = await page.evaluate(async () => {
      const { P } = window.B; window.B.step(0.5);
      P.suit.root.updateMatrixWorld(true);
      const T = P.position.constructor;
      const v = new T(); let min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
      P.suit.root.traverse((o) => { const g = o.geometry; if (!g || o.visible === false) return; if (!g.boundingBox) g.computeBoundingBox(); const b = g.boundingBox; if (!b || !isFinite(b.min.x)) return;
        for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) { v.set(x, y, z).applyMatrix4(o.matrixWorld); min = [Math.min(min[0], v.x), Math.min(min[1], v.y), Math.min(min[2], v.z)]; max = [Math.max(max[0], v.x), Math.max(max[1], v.y), Math.max(max[2], v.z)]; } });
      return { scale: P.def.stats.scale, h: +(max[1] - min[1]).toFixed(2), w: +(max[0] - min[0]).toFixed(2), d: +(max[2] - min[2]).toFixed(2), minY: +(min[1] - P.position.y).toFixed(2), radius: 0.7 * P.def.stats.scale };
    });
    console.log(s, JSON.stringify(r)); await page.close();
  }
}
if (which === 'shots') {
  const poses = {
    idle: async () => {},
    walk: async (page) => { await page.evaluate(() => { window.B.hold('KeyW', true); window.B.step(1.6); }); },
    run: async (page) => { await page.evaluate(() => { window.B.hold('ShiftLeft', true); window.B.hold('KeyW', true); window.B.step(2.2); }); },
    fly: async (page) => { await page.evaluate(() => { window.B.fly(30); window.B.step(0.2); window.B.hold('KeyW', true); window.B.step(2.5); }); },
    rmb: async (page) => { await page.evaluate(() => { window.B.fly(30); window.B.step(0.3); window.B.hold(2, true); window.B.step(1.4); }); },
  };
  for (const s of ['mk7', 'hulkbuster']) {
    for (const [name, f] of Object.entries(poses)) {
      const page = await open(s, 520, 520);
      await page.evaluate(() => { window.B.P.energy = window.B.P.def.stats.maxEnergy = 9999; });
      await f(page);
      await page.evaluate(() => { const { P } = window.B; const k = P.def.stats.scale > 1.6 ? 3.3 : 1; const p = P.position, d = 4 * k;
        window.B.render([{ pos: [p.x + d, p.y + 1.1 * k + 0.4, p.z - d * 0.6], at: [p.x, p.y + 1.0 * k, p.z], fov: 38 }], {}); });
      await page.screenshot({ path: `${out}-${s}-${name}.png` });
      await page.close();
    }
  }
}
if (errs.length) console.log('ERRORS', [...new Set(errs)].slice(0, 5));
await browser.close();

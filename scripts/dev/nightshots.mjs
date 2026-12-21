// Night/day city screenshot tour + FX shots.  node scripts/dev/nightshots.mjs <url> <outPrefix> [views]
//   url = base url of a (dev) build; saves <outPrefix>-<view>.png
import { chromium } from 'playwright';
const [, , URL_ = 'http://localhost:5611/', out = '/tmp/ns', only] = process.argv;
const Q = process.env.Q || 'high';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript((q) => { try { localStorage.setItem('ironman.quality', q); } catch {} }, Q);
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
await page.goto(URL_ + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 300000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(2500);
if (process.env.PROBE) { console.log(await page.evaluate(process.env.PROBE)); await browser.close(); process.exit(0); }
// label, x, y, z, yaw, pitch, hours
const VIEWS = JSON.parse(process.env.VIEWS || 'null') || [
  ['noite-rua', 0, 2, 40, 0, -0.03, 22],
  ['noite-avenida', 0, 6, 300, 0, 0.02, 22],
  ['noite-aerea', 0, 220, 700, 0, 0.35, 22],
  ['cidade-dia-rua', 0, 2, 40, 0, -0.05, 13],
  ['cidade-dia-aerea', 0, 220, 700, 0, 0.35, 13],
];
for (const [label, x, y, z, yaw, pitch, hours] of VIEWS) {
  if (only && !only.split(',').includes(label)) continue;
  await page.evaluate(async ([x, y, z, yaw, pitch, hours]) => {
    const G = window.__GAME__, P = G.player;
    G.env.autoWeather = false; G.env.setWeather('clear'); for (const k in G.env.cur) G.env.cur[k] = G.env.weather[k] ?? G.env.cur[k];
    G.env.hours = hours; G.env.timeScale = 0; G.env.advanceTime(0);
    P.position.set(x, y, z); P.velocity?.set(0, 0, 0);
    P.grounded = y < 5; P.jumping = false;
    if (P.yaw !== undefined) P.yaw = yaw;
    if (P.pitch !== undefined) P.pitch = pitch;
    await new Promise((r) => setTimeout(r, 3500));
  }, [x, y, z, yaw, pitch, hours]);
  await page.screenshot({ path: `${out}-${label}.png` });
  console.log('shot', label);
}
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
await browser.close();

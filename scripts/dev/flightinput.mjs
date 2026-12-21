// Dev: flight input regression in the REAL game (full city). W held 20 s in normal flight, then TAB with A/D
// alternating every 1.5 s and LMB firing: speed vs target, heading change per A/D, rolls per press, impacts.
//   FI_URL=http://localhost:5461/ node scripts/dev/flightinput.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto((process.env.FI_URL || 'http://localhost:5461/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(1500);
const hist = [];
await page.evaluate(({ alt }) => {
  const P = window.__GAME__.player;
  // log every impact + sample speed each frame
  window.__imp = []; let last = P.collisionState.count;
  const orig = P.update.bind(P);
  P.update = function (dt, input) {
    orig(dt, input);
    if (P.collisionState.count !== last) { last = P.collisionState.count; window.__imp.push({ kind: P.collisionState.kind, into: P.collisionState.speed, dir: P.collisionState.direction, y: +P.position.y.toFixed(1) }); }
  };
  P.energy = P.def.stats.maxEnergy = 99999;
  P.grounded = false; P.jumping = false; P.position.set(0, alt, 40); P.velocity.set(0, 0, 0); P.yaw = 0; P.pitch = 0;
}, { alt: Number(process.env.ALT || 450) });
const snap = () => page.evaluate(() => { const P = window.__GAME__.player; return { sp: +P.speed.toFixed(1), hx: +Math.atan2(-P.velocity.x, -P.velocity.z).toFixed(2), y: +P.position.y.toFixed(0), boost: P.boosting, rolls: P.rollState.count, imp: window.__imp.length, cruise: P.flight.cruise, turbo: P.flight.turbo }; });
await page.keyboard.down('KeyW');
let worst = 1e9; const f = await snap();
for (let i = 0; i < 20; i++) { await page.waitForTimeout(1000); const s = await snap(); if (i > 3) worst = Math.min(worst, s.sp / s.cruise); }
console.log('NORMAL 20 s: worst speed/cruise after 4 s =', worst.toFixed(2), JSON.stringify(await snap()));
// turbo with A/D alternating; LMB held
await page.evaluate(() => { const P = window.__GAME__.player; P.position.y = 600; P.rollState.cd = 0; });
await page.keyboard.down('Tab'); if (!process.env.NOLMB) await page.mouse.down();
await page.waitForTimeout(3000);
const rows = [];
for (let i = 0; i < 8; i++) {
  const k = i % 2 ? 'KeyD' : 'KeyA';
  const a = await snap();
  await page.keyboard.down(k); await page.waitForTimeout(1500); await page.keyboard.up(k);
  const b = await snap();
  rows.push({ key: k, headingDelta: +(b.hx - a.hx).toFixed(2), rollsAdded: b.rolls - a.rolls, speedRatio: +(b.sp / b.turbo).toFixed(2), boost: b.boost, imp: b.imp });
}
console.log('TURBO A/D (hold each 1.5 s)'); for (const r of rows) console.log(JSON.stringify(r));
console.log('IMPACTS', JSON.stringify(await page.evaluate(() => window.__imp)));
if (errs.length) console.log('ERRORS', [...new Set(errs)].slice(0, 5));
await browser.close();

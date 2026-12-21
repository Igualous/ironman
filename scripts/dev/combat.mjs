// Dev: melee animation bench (dev/combat.html — the real Player + armor/combat.js
// on a flat stub world, fixed 60 Hz steps, a training dummy 1.25 m ahead).
//   node scripts/dev/combat.mjs <outPrefix> '<plan json>'
// plan steps: {act:'punch'|'dodge'|'hit'|'kick'|'strike', arg}, {press:'KeyZ'},
//   {hold:'KeyR', on:true}, {step:sec}, {shot:'name', views:['front','side','q34']},
//   {report:'label'}, {reset:true}, {eval:'js'}
// Uses COMBAT_URL (default http://localhost:5377/) — any vite dev server of the repo.
import { chromium } from 'playwright';
const out = process.argv[2] || '/tmp/combat';
const plan = JSON.parse(process.argv[3] || '[]');
const suit = process.env.SUIT || 'mk3';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: Number(process.env.W || 1500), height: Number(process.env.H || 620) } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await page.goto((process.env.COMBAT_URL || 'http://localhost:5377/') + 'dev/combat.html?suit=' + suit);
await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
for (const s of plan) {
  if (s.reset) await page.evaluate(() => window.B.reset());
  if (s.act) await page.evaluate(([n, a]) => window.B.act(n, a), [s.act, s.arg]);
  if (s.press) await page.evaluate((c) => window.B.press(c), s.press);
  if (s.hold) await page.evaluate(([c, on]) => window.B.hold(c, on), [s.hold, s.on !== false]);
  if (s.eval) console.log('eval', JSON.stringify(await page.evaluate(s.eval)));
  if (s.step) await page.evaluate((t) => window.B.step(t), s.step);
  if (s.state) console.log('STATE', s.state, JSON.stringify(await page.evaluate(() => window.B.state())));
  if (s.shot) {
    await page.evaluate((v) => window.B.render(v), s.views || ['front', 'side', 'q34']);
    await page.screenshot({ path: `${out}-${s.shot}.png` });
  }
  if (s.report) console.log('REPORT', s.report, JSON.stringify(await page.evaluate(() => window.B.report())));
}
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 10).join('\n'));
await browser.close();

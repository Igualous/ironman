// Dev: combat powers bench (dev/abilities.html — the real Player +
// WeaponSystem + FX with dummy enemies on a stub world).
//   SUIT=mk50 node scripts/dev/abilities.mjs <outPrefix> '<plan json>'
// plan steps:
//   {eval:'js'}                 evaluate in the page, print the result
//   {dummy:[x,y,z,'ground'|'drone']}
//   {press:0|2}                 one LMB / RMB press (one frame)
//   {hold:0|2|'KeyE', on:true}  hold / release a button or key
//   {key:'KeyE'}                tap a key for one frame
//   {fly:12}                    put the suit in flight at y
//   {step:sec}                  advance the simulation (60 Hz)
//   {shot:'name', views:['game','front','side','q34', {pos,at,fov}], dist, h, look}
//   {state:'label'}             print B.state()
// Env: ABIL_URL (default http://localhost:5341/), Q=high|medium|low|min, WALL=1
import { chromium } from 'playwright';
const out = process.argv[2] || '/tmp/abil';
const plan = JSON.parse(process.argv[3] || '[]');
const suit = process.env.SUIT || 'mk3';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: Number(process.env.W || 1500), height: Number(process.env.H || 620) } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
const qs = new URLSearchParams({ suit, q: process.env.Q || 'high', ...(process.env.WALL ? { wall: 1 } : {}), ...(process.env.AUDIO ? { audio: 1 } : {}) });
await page.goto((process.env.ABIL_URL || 'http://localhost:5341/') + 'dev/abilities.html?' + qs);
await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
for (const s of plan) {
  if (s.dummy) await page.evaluate((d) => { window.B.dummy(...d); }, s.dummy);
  if (s.fly !== undefined) await page.evaluate((y) => window.B.fly(y), s.fly);
  if (s.press !== undefined) await page.evaluate((b) => window.B.press(b), s.press);
  if (s.hold !== undefined) await page.evaluate(([b, on]) => window.B.hold(b, on), [s.hold, s.on !== false]);
  if (s.key) await page.evaluate((c) => window.B.key(c), s.key);
  if (s.eval) console.log('eval', JSON.stringify(await page.evaluate(s.eval)));
  if (s.step) await page.evaluate((t) => window.B.step(t), s.step);
  if (s.state) console.log('STATE', s.state, JSON.stringify(await page.evaluate(() => window.B.state())));
  if (s.shot) {
    await page.evaluate(([v, o]) => window.B.render(v, o), [s.views || ['game', 'front', 'q34'], { dist: s.dist, h: s.h, look: s.look }]);
    await page.screenshot({ path: `${out}-${s.shot}.png` });
  }
}
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n'));
await browser.close();

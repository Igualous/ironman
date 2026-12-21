// Dev: launch Free Roam and run scripted steps (Stark Tower, city havoc).
// node scripts/dev/roam.mjs <outPrefix> '<steps json>'
// steps: {"wait":s} {"eval":"js"} {"key":"KeyE"} {"hold":"KeyW","for":s} {"shot":"name"} {"click":"selector"}
// window.__GAME__ exposes player, tower, traffic, crowd, havoc, towerApi …
import { chromium } from 'playwright';
const [, , out, stepsJson] = process.argv;
const steps = JSON.parse(stepsJson || '[]');
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
await page.goto((process.env.ROAM_URL || 'http://localhost:5199/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree', { timeout: 15000 }).catch(async (e) => { console.log('BOOT FAIL', await page.evaluate(() => document.getElementById('loadLabel')?.textContent), errs.join('\n')); process.exit(1); });
await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 30000 });
const st = () => page.evaluate(() => {
  const G = window.__GAME__, p = G.player.position;
  return `${G.state} pos=${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)} room=${G.tower.room} near=${G.tower.near?.kind || '-'} suit=${G.player.def.name} fps=${(G.renderer.info.render.calls)}calls`;
});
for (const s of steps) {
  if (s.wait) await page.waitForTimeout(s.wait * 1000);
  if (s.eval) { const r = await page.evaluate(s.eval).catch((e) => 'EVAL ERR ' + e.message); if (r !== undefined) console.log('eval ->', JSON.stringify(r)); }
  if (s.key) await page.keyboard.press(s.key);
  if (s.hold) { await page.keyboard.down(s.hold); await page.waitForTimeout((s.for || 1) * 1000); await page.keyboard.up(s.hold); }
  if (s.click) await page.click(s.click).catch((e) => console.log('click fail', e.message));
  if (s.shot) { await page.screenshot({ path: `${out}-${s.shot}.png` }); console.log('shot', s.shot, await st()); }
}
console.log('final', await st());
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 20).join('\n'));
await browser.close();

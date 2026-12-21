// Dev: open Free Roam, run the suit-up bay and screenshot it.
// node scripts/dev/bay.mjs <outPrefix> '<steps json>'   steps: {"wait":s} {"eval":"js"} {"click":"sel"} {"shot":"name"}
import { chromium } from 'playwright';
const [, , out, stepsJson] = process.argv;
const steps = JSON.parse(stepsJson || '[]');
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
await page.goto('http://localhost:5199/?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
const st = () => page.evaluate(() => { const b = window.__GAME__.bay; return b ? `${b.state} st=${b.stage}.${b.step} ${b.installed}/${b.total} t=${b.time.toFixed(1)} | ${document.getElementById('bayStage').textContent} · ${document.getElementById('bayStep').textContent}` : 'nobay'; });
for (const s of steps) {
  if (s.wait) await page.waitForTimeout(s.wait * 1000);
  if (s.eval) { const r = await page.evaluate(s.eval).catch((e) => 'EVAL ERR ' + e.message); if (r !== undefined) console.log('eval ->', JSON.stringify(r)); }
  if (s.click) await page.click(s.click).catch((e) => console.log('click fail', e.message));
  if (s.shot) { await page.screenshot({ path: `${out}-${s.shot}.png` }); console.log('shot', s.shot, await st()); }
}
console.log('final', await st());
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 20).join('\n'));
await browser.close();

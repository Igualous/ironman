// Dev: boot a story mission and run scripted steps.
// node scripts/dev/drive.mjs <mission> <cp|-> <outPrefix> '<steps json>'
// steps: {"wait":s} {"eval":"js"} {"key":"KeyF"} {"hold":"Enter","for":s} {"shot":"name"} {"click":"selector"}
import { chromium } from 'playwright';
const [, , id, cp, out, stepsJson] = process.argv;
const steps = JSON.parse(stepsJson);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n')[1]));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 300)); });
await page.goto(`http://localhost:5199/?story=${id}${cp && cp !== '-' ? '&cp=' + cp : ''}&unlockall`);
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.waitForFunction(() => window.__GAME__?.story?.state === 'playing', null, { timeout: 120000 });
const st = () => page.evaluate(() => { const s = window.__GAME__.story; return `${s.state} t=${s.mission?.time?.toFixed(1)} obj=[${[...document.querySelectorAll('#sObj .o')].map((e) => e.textContent).slice(-1)}] fail=${document.querySelector('#storyFail .s')?.textContent || ''}`; });
for (const s of steps) {
  if (s.wait) await page.waitForTimeout(s.wait * 1000);
  if (s.eval) { const r = await page.evaluate(s.eval).catch((e) => 'EVAL ERR ' + e.message); if (r !== undefined) console.log('eval ->', JSON.stringify(r)); }
  if (s.key) await page.keyboard.press(s.key);
  if (s.hold) { await page.keyboard.down(s.hold); await page.waitForTimeout((s.for || 1) * 1000); await page.keyboard.up(s.hold); }
  if (s.click) await page.click(s.click).catch((e) => console.log('click fail', e.message));
  if (s.shot) { await page.screenshot({ path: `${out}-${s.shot}.png` }); console.log('shot', s.shot, await st()); }
}
console.log('final', await st());
if (errs.length) console.log('ERRORS:\n' + errs.slice(0, 15).join('\n'));
await browser.close();

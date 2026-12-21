// Dev: boot a story mission headless, drive a few inputs, screenshot.
// node scripts/dev/story.mjs <missionId> <outPrefix> [cp] [secondsBetweenShots] [shots]
import { chromium } from 'playwright';
const [, , id = 'im1-m1', out = '/tmp/story', cp = '', gap = '4', n = '6'] = process.argv;
const browser = await chromium.launch({ headless: true, channel: 'chrome',
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 4).join('\n')));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 400)); });
await page.goto(`http://localhost:5199/?story=${id}${cp ? '&cp=' + cp : ''}&unlockall`);
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' }).catch(async () => { console.log('LOAD TIMEOUT', await page.evaluate(() => document.getElementById('loadLabel')?.textContent), errs.join('\n')); process.exit(1); });
await page.waitForFunction(() => window.__GAME__?.story?.state === 'playing', null, { timeout: 120000 }).catch(() => errs.push('never reached playing'));
const t0 = Date.now();
for (let i = 0; i < +n; i++) {
  await page.waitForTimeout(+gap * 1000);
  if (process.env.HOLD) await page.keyboard.down(process.env.HOLD);
  const info = await page.evaluate(() => {
    const s = window.__GAME__.story; const m = s.mission;
    return { state: s.state, t: m?.time?.toFixed(1), obj: [...document.querySelectorAll('#sObj .o')].map((e) => e.textContent).join(' | '), sub: document.querySelector('#sSub')?.textContent, prompt: document.querySelector('#sPrompt')?.style.display !== 'none' ? document.querySelector('#sPrompt')?.textContent : '' };
  });
  console.log(i, ((Date.now() - t0) / 1000).toFixed(0) + 's', JSON.stringify(info));
  await page.screenshot({ path: `${out}-${i}.png` });
}
if (errs.length) console.log('ERRORS:\n' + errs.slice(0, 20).join('\n'));
await browser.close();

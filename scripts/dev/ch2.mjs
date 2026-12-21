// Dev: drive a Chapter 2 story mission headless with a scripted plan.
//   URL=http://localhost:5321/ node scripts/dev/ch2.mjs <missionId> <outPrefix> [cp] [plan.json]
// plan.json: [{ "wait": 3, "js": "M.fighter.hp = 1", "shot": true, "hold": "KeyW", "holdFor": 1, "press": "KeyE" }]
// In `js`, M = current mission, S = story, G = window.__GAME__.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const [, , id = 'im2-m1', out = '/tmp/ch2', cp = '', planFile = ''] = process.argv;
const base = process.env.URL || 'http://localhost:5321/';
const plan = planFile ? JSON.parse(readFileSync(planFile, 'utf8')) : Array.from({ length: 6 }, () => ({ wait: 4, shot: true }));
const browser = await chromium.launch({ headless: true, channel: 'chrome',
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: +(process.env.VW || 1280), height: +(process.env.VH || 720) } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + '\n' + (e.stack || '').split('\n').slice(0, 5).join('\n')));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 500)); });
if (process.env.LANG_PT) await page.addInitScript(() => localStorage.setItem('ironman.lang', 'pt'));
const q = process.env.Q ? `&quality=${process.env.Q}` : '';
await page.goto(`${base}?story=${id}${cp ? '&cp=' + cp : ''}&unlockall${q}`);
await page.waitForSelector('#loadScreen.done', { timeout: 300000, state: 'attached' }).catch(async () => { console.log('LOAD TIMEOUT', errs.join('\n')); process.exit(1); });
await page.waitForFunction(() => window.__GAME__?.story?.state === 'playing', null, { timeout: 180000 }).catch(() => errs.push('never reached playing'));
const t0 = Date.now();
let i = 0;
for (const step of plan) {
  if (step.wait) await page.waitForTimeout(step.wait * 1000);
  if (step.hold) { await page.keyboard.down(step.hold); await page.waitForTimeout((step.holdFor || 0.5) * 1000); await page.keyboard.up(step.hold); }
  if (step.press) { await page.keyboard.down(step.press); await page.waitForTimeout(160); await page.keyboard.up(step.press); }
  if (step.js) {
    const r = await page.evaluate((code) => { try { const G = window.__GAME__, S = G.story, M = S.mission; return Promise.resolve(eval(code)).then(String, (e) => 'ERR ' + e.message); } catch (e) { return 'ERR ' + e.message; } }, step.js);
    if (step.log !== false) console.log('  js>', r.slice(0, 300));
  }
  const info = await page.evaluate(() => {
    const s = window.__GAME__.story; const m = s.mission;
    const r = window.__GAME__.renderer.info.render;
    return { state: s.state, t: m?.time?.toFixed(1), calls: r.calls, tris: r.triangles, obj: [...document.querySelectorAll('#sObj .o')].map((e) => e.textContent).join(' | ').slice(0, 120), sub: document.querySelector('#sSub')?.textContent?.slice(0, 100) };
  });
  console.log(i, ((Date.now() - t0) / 1000).toFixed(0) + 's', JSON.stringify(info));
  if (step.shot) await page.screenshot({ path: `${out}-${i}.png` });
  i++;
}
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 20).join('\n'));
await browser.close();

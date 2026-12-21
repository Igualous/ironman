// Functional walk through every game state (real time, no bench shims):
// menu → Free Roam bay → Armory bay → Story select → Free Roam → pause/resume
// → Stark Tower hangar → armory → suit-up gantry → back in play → perf overlay
// → Leviathan event; then a Story Mode deep link. Fails on page errors.
//   STATES_URL=http://localhost:5311/ node scripts/dev/states.mjs [shotDir]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
const URL_ = process.env.STATES_URL || 'http://localhost:5199/';
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const errs = [];
let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fail++; };
const open = async (q = '') => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 300)); });
  await page.goto(URL_ + '?unlockall' + q);
  await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
  return page;
};
const G = (page, fn, arg) => page.evaluate(fn, arg);
const state = (page) => G(page, () => window.__GAME__.state);
const shot = (page, n) => out && page.screenshot({ path: `${out}/${n}.png` });
// frames actually rendered: count composer renders over a period
const renders = (page, ms = 1000) => G(page, (ms) => new Promise((res) => {
  const c = window.__GAME__.composer; const o = c.render; let n = 0;
  c.render = function (...a) { n++; return o.apply(this, a); };
  setTimeout(() => { c.render = o; res(n); }, ms);
}), ms);

const page = await open();
check(await state(page) === 'menu', 'boot → menu');
check(await renders(page) > 3, 'menu renders the showcase');
await page.click('#modeFree'); await page.waitForTimeout(800);
check(await G(page, () => window.__GAME__.bay?.scene != null), 'Free Roam panel opens the suit-up bay');
await shot(page, '01-free-bay');
await page.click('#menuScreen [data-back]').catch(() => G(page, () => document.querySelector('[data-back]').click()));
await page.click('#modeArmory'); await page.waitForTimeout(800);
await shot(page, '02-armory-bay');
await G(page, () => document.querySelector('[data-back]').click());
await page.click('#modeStory'); await page.waitForTimeout(800);
check(await state(page) === 'story', 'Story select opens');
await shot(page, '03-story-select');
await G(page, () => window.__GAME__.story.exit());
check(await state(page) === 'menu', 'Story select → back to menu');
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__.state === 'playing', null, { timeout: 30000 });
check(true, 'Free Roam launched');
await page.waitForTimeout(1500);
await shot(page, '04-playing');
await page.keyboard.press('KeyP'); await page.waitForTimeout(300);
check(await state(page) === 'paused', 'pause');
const pr = await renders(page, 1000);
check(pr <= 2, `paused: static frame not re-rendered (${pr} renders/s)`);
await shot(page, '05-paused');
await page.setViewportSize({ width: 1100, height: 650 }); await page.waitForTimeout(400);
await shot(page, '05b-paused-resized');
await page.setViewportSize({ width: 1280, height: 720 }); await page.waitForTimeout(400);
await page.click('#resumeBtn'); await page.waitForTimeout(500);
check(await state(page) === 'playing', 'resume');
check(await renders(page) > 3, 'playing renders');
// Stark Tower hangar → armory → suit-up
await G(page, () => { const g = window.__GAME__, T = g.tower, pod = T.podWorld(0); g.player.position.set(T.cx, pod.y + 0.3, T.cz + 0.5); g.player.velocity.set(0, 0, 0); });
await page.waitForTimeout(2500);
check(await G(page, () => window.__GAME__.tower.room) === 'hangar', 'teleported into the hangar');
await shot(page, '06-hangar');
await G(page, () => window.__GAME__.towerApi.openArmory());
check(await state(page) === 'armory', 'armory open');
await page.waitForTimeout(800);
await shot(page, '07-armory');
const before = await G(page, () => window.__GAME__.player.suitIndex);
await G(page, () => { window.__GAME__.towerApi.armoryStep(1); window.__GAME__.towerApi.confirmArmory(); });
await page.waitForTimeout(2500);
check(await state(page) === 'suitup', 'suit-up gantry');
await shot(page, '08-suitup');
await page.keyboard.press('Space');
await page.waitForFunction(() => window.__GAME__.state === 'playing' || window.__GAME__.state === 'paused', null, { timeout: 60000 }).catch(() => {});
const after = await G(page, () => window.__GAME__.player.suitIndex);
check(after !== before && ['playing', 'paused'].includes(await state(page)), `suit changed ${before} → ${after}, back in play`);
if (await state(page) === 'paused') await page.click('#resumeBtn');
await page.waitForTimeout(1500);
await shot(page, '09-after-suitup');
// perf overlay
await page.keyboard.press('Backquote'); await page.waitForTimeout(1500);
const ov = await G(page, () => [...document.querySelectorAll('pre')].map((e) => e.textContent).find((t) => t.includes('frame p50')) || '');
check(ov.includes('calls'), 'perf overlay (` key) shows stats:\n' + ov.split('\n').slice(0, 4).map((l) => '       ' + l).join('\n'));
await shot(page, '10-overlay');
await page.keyboard.press('Backquote');
// Leviathan
await G(page, () => { const g = window.__GAME__, M = g.missions; g.player.position.set(0, 300, 400); const i = M.missions.findIndex((m) => /levia/i.test(`${m.title} ${m.brief}`)); M.index = i - 1; M.startNext(); });
await page.waitForTimeout(8000);
check(await G(page, () => !!window.__GAME__.enemies.invasion?.lev), 'Leviathan event running');
await shot(page, '11-leviathan');
await page.close();

// Story Mode mission deep link
const sp = await open('&story=im1-m1');
await sp.waitForTimeout(6000);
check(await G(sp, () => window.__GAME__.story.rendering), 'Story mission im1-m1 renders');
check(await renders(sp) > 3, 'story frames rendered');
await shot(sp, '12-story');
await sp.close();

// adaptive resolution (on by default; the ?dynres param is ignored): resizes render targets in place
const dp = await open('&dynres');
await dp.click('#modeFree'); await dp.click('#launchBtn');
await dp.waitForFunction(() => window.__GAME__.state === 'playing', null, { timeout: 30000 });
await G(dp, () => { window.__c0 = window.__GAME__.composer; });
await dp.waitForTimeout(8000);
const r = await G(dp, () => ({ same: window.__GAME__.composer === window.__c0, pr: window.__GAME__.renderer.getPixelRatio() }));
check(r.same, `dynres: composer kept (not rebuilt), pixel ratio after 8 s = ${r.pr.toFixed(2)}`);
await dp.close();

console.log(errs.length ? 'PAGE ERRORS:\n' + [...new Set(errs)].slice(0, 20).join('\n') : 'no page errors');
await browser.close();
process.exit(fail || errs.some((e) => e.startsWith('pageerror')) ? 1 : 0);

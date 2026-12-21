// Dev: hangar armory E/Q loadout picker persists like the menu armory.
//   STATES_URL=http://localhost:5199/ node scripts/dev/hangarloadout.mjs [shotPath]
import { chromium } from 'playwright';
const URL_ = process.env.STATES_URL || 'http://localhost:5199/';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL_ + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.waitForTimeout(1000);
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__.state === 'playing', null, { timeout: 30000 });
await page.waitForTimeout(1500);
await page.evaluate(() => { const g = window.__GAME__, T = g.tower, pod = T.podWorld(0); g.player.position.set(T.cx, pod.y + 0.3, T.cz + 0.5); g.player.velocity.set(0, 0, 0); });
await page.waitForTimeout(2500);
await page.evaluate(() => window.__GAME__.towerApi.openArmory(6));
await page.waitForTimeout(800);
const info = () => page.evaluate(() => ({ chips: document.querySelectorAll('#hangarLoadout .loChip').length, sel: [...document.querySelectorAll('#hangarLoadout .loChip.selected')].map((c) => c.textContent), ls: localStorage.getItem('ironman.loadout.v1') }));
console.log('hit', await page.evaluate(() => { const c = document.querySelectorAll('#hangarLoadout .loChip')[2].getBoundingClientRect(); const e = document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2); return e.className + ' ' + e.id + ' ' + e.parentElement.id; }));
console.log('cls', await page.evaluate(() => [...document.querySelectorAll('#hangarLoadout .loChip')].map((c) => c.className).join('|') + ' state=' + window.__GAME__.state));
console.log('before', JSON.stringify(await info()));
if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
const chips = page.locator('#hangarLoadout .loChip');
const n = await chips.count();
{ const b = await chips.nth(4).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(100); await page.mouse.down(); await page.mouse.up(); }
await page.waitForTimeout(200);
{ const c = await page.locator('#hangarSuitRow .suitCard').nth(1).boundingBox(); await page.mouse.click(c.x + 30, c.y + 30); await page.waitForTimeout(200); console.log('card click ->', await page.textContent('#hangarSuitInfo')); }
console.log('after mouse', JSON.stringify(await info()));
await page.evaluate(() => document.querySelectorAll('#hangarLoadout .loChip')[1].click()); await page.waitForTimeout(200);
console.log('after el.click', JSON.stringify(await info()));
console.log('after click', JSON.stringify(await info()));
if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
console.log('errors', errs);
await browser.close();

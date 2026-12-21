// Dev: screenshot the Story Mode chapter select, Armory and end screens.
import { chromium } from 'playwright';
const out = process.argv[2] || '/tmp/storyui';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto('http://localhost:5199/');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.waitForTimeout(800);
await page.click('#modeStory');
await page.waitForTimeout(600);
await page.screenshot({ path: `${out}-select.png` });
await page.click('#storyBack');
await page.waitForTimeout(300);
await page.click('#modeArmory');
await page.waitForTimeout(400);
await page.click('#armoryRow .suitCard:nth-child(1)');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}-armory.png` });
// end screens
const r = await page.evaluate(async () => {
  const G = window.__GAME__;
  const { findMission } = await import('/src/story/campaign.js');
  const f = findMission('im1-m6');
  G.story.state = 'playing';
  G.story._complete(f.mission, f.arc);
  return { suits: G.storySave.data.suits, completed: G.storySave.data.completed };
});
console.log(JSON.stringify(r));
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}-end.png` });
await page.evaluate(async () => {
  const G = window.__GAME__;
  const { findMission } = await import('/src/story/campaign.js');
  const f = findMission('im1-m8');
  G.story.state = 'playing';
  G.story._complete(f.mission, f.arc);
});
await page.waitForTimeout(4000);
await page.screenshot({ path: `${out}-credits.png` });
const suits = await page.evaluate(() => window.__GAME__.storySave.data.suits);
console.log('suits after finale', suits);
await page.evaluate(() => { localStorage.removeItem('ironman.story.v1'); });
if (errs.length) console.log('ERRORS', errs);
await browser.close();

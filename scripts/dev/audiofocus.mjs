// Audio focus check: Leviathan proximity ducks the mix, the Hulk entrance keeps only his sounds.
//   node scripts/dev/audiofocus.mjs   (dev server on :5199)
import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto('http://localhost:5199/?noacts', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
await page.evaluate(() => { const G = window.__GAME__; G.player.takeDamage = () => {}; G.missions.index = 2; G.missions.startNext(); });
await page.waitForTimeout(8000);
const st = () => page.evaluate(() => { const a = window.__GAME__.audio, now = a.ctx.currentTime, F = a.focus && a.focus.until > now ? a.focus : null;
  const g = (n) => n.gain.value.toFixed(2);
  return { focus: F ? F.tag : '-', dry: g(a.dry), amb: g(a.ambDuck), buses: Object.fromEntries(Object.entries(a.tagBuses).map(([k, b]) => [k, g(b)])), stats: { ...a.stats } }; });
console.log('idle', JSON.stringify(await st()));
// fly next to the Leviathan body
await page.evaluate(() => { const G = window.__GAME__, lev = G.enemies.invasion.lev, p = lev.parts[Math.floor(lev.parts.length / 2)]; G.player.position.copy(p.center).add({ x: p.r + 60, y: 0, z: 0 }); });
await page.waitForTimeout(1500);
console.log('near lev', JSON.stringify(await st()));
await page.evaluate(() => { const G = window.__GAME__; G.player.position.set(0, 60, 900); });
await page.waitForTimeout(2500);
console.log('away', JSON.stringify(await st()));
await page.evaluate(() => window.__GAME__.enemies.invasion.hulk?.summon?.());
for (let i = 0; i < 8; i++) { await page.waitForTimeout(2000); console.log('hulk t+' + (i * 2 + 2), JSON.stringify(await st())); }
console.log(errs.length ? errs.slice(0, 4) : 'no errors');
await browser.close();

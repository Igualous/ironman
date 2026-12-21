// Headed gameplay screenshots: node scripts/dev/play.mjs <out> <hour> <weather> <x,y,z> <yaw> <pitch> [fp]
import { chromium } from 'playwright';
const [, , out, hour, weather, pos, yaw = '0', pitch = '0.1', extra = ''] = process.argv;
const browser = await chromium.launch({ headless: false, channel: 'chrome', args: ['--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://localhost:5199/');
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#launchBtn');
await page.waitForTimeout(3200);
await page.evaluate(([h, w, p, yw, pt, ex]) => {
  const G = window.__GAME__;
  G.env.hours = +h; if (w) { G.env.setWeather(w); G.env.cur = { ...G.env.weather }; G.env.autoWeather = false; }
  G.env._refreshEnv(true);
  const [x, y, z] = p.split(',').map(Number);
  G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0);
  G.player.grounded = y < 1; G.player.yaw = +yw; G.player.pitch = +pt;
  if (ex === 'fp') G.player.firstPerson = true;
  G.enemies.clearAll();
}, [hour, weather, pos, yaw, pitch, extra]);
await page.waitForTimeout(2500);
if (extra === 'fire') { await page.evaluate(() => { const G = window.__GAME__; G.weapons.fireRepulsor(); setTimeout(() => G.weapons.fireRepulsor(), 200); }); await page.waitForTimeout(180); }
await page.screenshot({ path: out });
await browser.close();

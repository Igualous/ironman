// Dev helper: screenshot any page of the dev server. node scripts/shot.mjs <path> <out.png> [w h]
import { chromium } from 'playwright';
const [, , path, out, w = 1600, h = 900] = process.argv;
const browser = await chromium.launch({ headless: true, channel: 'chrome',
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text().slice(0, 300)); });
await page.goto(`http://localhost:5199${path}`);
await page.waitForFunction(() => window.done === true, null, { timeout: 120000 }).catch(() => errs.push('timeout'));
await page.waitForTimeout(+process.env.WAIT || 300);
console.log('buildMs', await page.evaluate(() => window.buildMs), await page.evaluate(() => JSON.stringify(window.info||{})), 'renderMs', await page.evaluate(() => window.renderMs));
await page.screenshot({ path: out });
if (errs.length) console.log('ERRORS:\n' + errs.join('\n'));
await browser.close();

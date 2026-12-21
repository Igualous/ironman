import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true, channel: 'chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 2560, height: 1440 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto('http://localhost:5199/', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
await page.evaluate(() => { document.getElementById('menuScreen').style.display = 'none'; });
await page.waitForTimeout(300);
await page.screenshot({ path: '/tmp/ironman-shots/dbg-menu3d.png' });
await browser.close();

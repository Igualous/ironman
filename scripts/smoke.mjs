// Headless smoke test: boots the game, flies around, fires weapons, starts a
// mission, and screenshots each stage. Fails on any page error.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:5199/';
const shots = process.env.SHOTS || '/tmp/ironman-shots';
import { mkdirSync } from 'fs';
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: process.env.SWIFTSHADER
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
});

await page.goto(URL, { waitUntil: 'load' });
// the city is generated progressively behind a loading screen
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${shots}/1-menu.png` });

// open Free Roam from the mode hub, pick a suit and launch
await page.click('#modeFree');
await page.click('#suitRow .suitCard:nth-child(1)');
await page.click('#launchBtn');
await page.waitForTimeout(2600); // boot sequence
await page.screenshot({ path: `${shots}/2-boot.png` });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${shots}/3-spawn.png` });

// take off and fly
await page.keyboard.down('Space');
await page.waitForTimeout(900);
await page.keyboard.up('Space');
await page.keyboard.down('w');
await page.keyboard.down('Shift');
await page.waitForTimeout(2500);
await page.screenshot({ path: `${shots}/4-boost.png` });
await page.keyboard.up('Shift');
await page.waitForTimeout(1200);
await page.screenshot({ path: `${shots}/5-flight.png` });
await page.keyboard.up('w');

// missiles (works without pointer lock)
await page.keyboard.press('e');
await page.waitForTimeout(800);
await page.screenshot({ path: `${shots}/6-missiles.png` });

// start mission 1
await page.keyboard.press('m');
await page.waitForTimeout(1000);
await page.screenshot({ path: `${shots}/7-mission.png` });

// weather + time controls
await page.keyboard.press('y');
await page.keyboard.press('t');
await page.waitForTimeout(400);

// suit switch (Hulkbuster is key 9)
await page.keyboard.press('9');
await page.waitForTimeout(600);
await page.screenshot({ path: `${shots}/8-hulkbuster.png` });

// pause menu
await page.keyboard.press('p');
await page.waitForTimeout(400);
await page.screenshot({ path: `${shots}/9-pause.png` });

const hudState = await page.evaluate(() => ({
  speed: document.getElementById('speedVal')?.textContent,
  alt: document.getElementById('altVal')?.textContent,
  health: document.getElementById('healthNum')?.textContent,
  energy: document.getElementById('energyNum')?.textContent,
  mode: document.getElementById('flightMode')?.textContent,
  mission: document.getElementById('missionTitle')?.textContent,
  suit: document.getElementById('suitName')?.textContent,
}));
console.log('HUD state:', JSON.stringify(hudState, null, 2));

await browser.close();

if (errors.length) {
  console.error('ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('Smoke test passed, no page errors.');

// Verifies turret placement: every spawned turret must sit on an EXPOSED roof
// (nothing taller above its center), so the player can see and shoot it.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:5199/';
const browser = await chromium.launch({
  headless: true, channel: 'chrome',
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => { console.error('PAGEERROR:', e.message); });

await page.goto(URL, { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('.suitCard:nth-child(1)');
await page.click('#launchBtn');
await page.waitForTimeout(2800);

const result = await page.evaluate(() => {
  const g = window.__GAME__;
  g.enemies.clearAll();
  g.missions._spawnTurrets(6);
  const turrets = g.enemies.list.filter((e) => e.kind === 'turret');
  return turrets.map((t) => {
    const support = g.enemies.supportHeight(t.position.x, t.position.z);
    return {
      x: Math.round(t.position.x), y: Math.round(t.position.y), z: Math.round(t.position.z),
      support: Math.round(support),
      buriedBy: Math.round(support - t.position.y), // >2 means stuck inside a tower
    };
  });
});

await browser.close();

console.log('Spawned turrets:', result.length);
let bad = 0;
for (const t of result) {
  const ok = t.buriedBy <= 2;
  if (!ok) bad++;
  console.log(`  (${t.x}, ${t.y}, ${t.z})  roofTop=${t.support}  buriedBy=${t.buriedBy}m  ${ok ? 'OK' : 'BURIED'}`);
}
if (result.length === 0) { console.error('FAIL: no turrets spawned'); process.exit(1); }
if (bad > 0) { console.error(`FAIL: ${bad} turret(s) buried inside buildings`); process.exit(1); }
console.log('PASS: all turrets on exposed rooftops.');

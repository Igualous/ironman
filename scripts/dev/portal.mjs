// Headless check of (1) Space: tap = jump, double tap = flight and (2) the
// Leviathan sky-portal entrance.  node scripts/dev/portal.mjs [outDir]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const out = process.argv[2] || '/tmp/portal-shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  headless: true, channel: 'chrome',
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${e.stack}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
await page.goto(process.env.URL || 'http://localhost:5199/', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#modeFree');
await page.click('.suitCard:nth-child(1)');
await page.click('#launchBtn');
await page.waitForTimeout(4000);

const pl = () => page.evaluate(() => { const P = window.__GAME__.player; return { y: +P.position.y.toFixed(2), g: P.grounded, j: P.jumping, vy: +P.velocity.y.toFixed(1) }; });
// ---- single tap: hop, back on the ground without flying
console.log('start', await pl());
await page.keyboard.down('Space'); await page.waitForTimeout(60); await page.keyboard.up('Space');
for (let i = 0; i < 4; i++) { await page.waitForTimeout(200); console.log('tap', await pl()); }
await page.waitForTimeout(800);
console.log('after tap', await pl());
// ---- double tap: flight
await page.keyboard.down('Space'); await page.waitForTimeout(50); await page.keyboard.up('Space');
await page.waitForTimeout(120);
await page.keyboard.down('Space'); await page.waitForTimeout(50); await page.keyboard.up('Space');
for (let i = 0; i < 4; i++) { await page.waitForTimeout(400); console.log('dbl', await pl()); }

// ---- portal: put the player on the ground looking up-ish, start the mission
await page.evaluate(() => {
  const G = window.__GAME__;
  G.env.hours = 15; G.env._refreshEnv?.(true);
  G.player.def.stats.maxHealth = 1e6; G.player.health = 1e6;
  G.player.position.set(0, 120, 300); G.player.velocity.set(0, 0, 0); G.player.grounded = false; G.player.jumping = false;
  G.player.yaw = 0;
  G.missions.index = 2;
  G.missions.startNext();
});
const t0 = Date.now();
for (const t of [1, 2.5, 4, 6, 8, 11, 14, 18, 24]) {
  while ((Date.now() - t0) / 1000 < t) await page.waitForTimeout(100);
  const s = await page.evaluate(() => {
    const G = window.__GAME__, inv = G.enemies.invasion, lev = inv.lev, P = G.player;
    // keep the camera on the portal / head
    const tgt = inv.portal ? inv.portal.center.clone().setY(inv.portal.center.y - 120) : lev.p.clone();
    if (inv.portal) P.position.set(inv.portal.center.x + 60, 90, inv.portal.center.z + 380);
    P.position.y = 90; P.velocity.set(0, 0, 0);
    const d = tgt.clone().sub(P.position);
    P.yaw = Math.atan2(-d.x, -d.z);
    P.pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z)) * 0.75;
    return { st: lev?.st?.name, p: lev?.p.toArray().map(Math.round), fy: lev && +lev.fwd.y.toFixed(2), clip: lev?.clipY, portal: inv.portal?.state, open: inv.portal && +inv.portal.open.toFixed(2) };
  });
  await page.waitForTimeout(250);
  await page.evaluate(() => { for (const id of ['hud', 'hudRoot']) { const e = document.getElementById(id); if (e) e.style.visibility = 'hidden'; } });
  await page.screenshot({ path: `${out}/p-${String(t).replace('.', '_')}.png` });
  console.log(t, JSON.stringify(s));
}
console.log(errors.length ? errors.join('\n') : 'no errors');
await browser.close();

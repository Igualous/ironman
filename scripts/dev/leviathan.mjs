// Drives the Free Roam Leviathan event headlessly: starts the mission, forces
// behaviours, frames the creature, and logs state + frame times.
//   node scripts/dev/leviathan.mjs [outDir] [seconds]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const out = process.argv[2] || '/tmp/leviathan-shots';
const seconds = +(process.argv[3] || 40);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  headless: true, channel: 'chrome',
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${e.stack}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });

await page.goto((process.env.GAME_URL || 'http://localhost:5199/'), { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#modeFree');
await page.click('.suitCard:nth-child(1)');
await page.click('#launchBtn');
await page.waitForTimeout(4000);

await page.evaluate(() => {
  const G = window.__GAME__;
  G.env.hours = 15; G.env._refreshEnv?.(true);
  G.player.def.stats.maxHealth = 1e6; G.player.health = 1e6;
  G.missions.index = 2;
  G.missions.startNext();
  window.G_force = (n) => G.enemies.invasion.lev && G.enemies.invasion.lev._enter(n);
  // frame-time probe
  window.__ft = [];
  let last = performance.now();
  const tick = (t) => { window.__ft.push(t - last); last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});

const snap = () => page.evaluate(() => {
  const G = window.__GAME__;
  const inv = G.enemies.invasion, lev = inv.lev;
  const ft = window.__ft.splice(0);
  ft.sort((a, b) => a - b);
  return {
    state: lev?.st?.name, dead: lev?.dead, p: lev ? lev.p.toArray().map(Math.round) : null, speed: lev ? Math.round(lev.speed) : 0,
    health: G.enemies.boss ? Math.round(G.enemies.boss.health) : 0,
    chitauri: inv.swarm.activeCount, kills: inv.swarm.kills, craters: inv.damage.craters.length, total: inv.damage.total,
    fpsMed: ft.length ? Math.round(1000 / ft[Math.floor(ft.length / 2)]) : 0, ftP95: ft.length ? Math.round(ft[Math.floor(ft.length * 0.95)]) : 0,
    calls: G.renderer.info.render.calls, tris: G.renderer.info.render.triangles,
  };
});

// put the camera 300 m off the creature's flank, looking at it
const frame = (dist = 320, up = 60, side = 1) => page.evaluate(([dist, up, side]) => {
  const G = window.__GAME__;
  const lev = G.enemies.invasion.lev;
  const s = lev.segs[6];
  const P = s.pos.clone().addScaledVector(s.right, side * dist).setY(s.pos.y + up);
  G.player.position.copy(P); G.player.velocity.set(0, 0, 0); G.player.grounded = false;
  const d = s.pos.clone().sub(P);
  G.player.yaw = Math.atan2(-d.x, -d.z);
  G.player.pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z)) * 0.8;
}, [dist, up, side]);

const t0 = Date.now();
let k = 0;
while ((Date.now() - t0) / 1000 < seconds) {
  await page.waitForTimeout(2000);
  const s = await snap();
  console.log(JSON.stringify(s));
  k++;
  if (k === 2) { await frame(380, 80); await page.waitForTimeout(600); await page.screenshot({ path: `${out}/a-arrive.png` }); }
  if (k === 4) {
    await page.evaluate(() => G_force('weave'));
  }
  if (k === 6) { await frame(260, 40); await page.waitForTimeout(500); await page.screenshot({ path: `${out}/b-weave.png` }); }
  if (k === 8) await page.evaluate(() => G_force('inspect'));
  if (k === 11) { await frame(300, 30, -1); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/c-charge.png` }); }
  if (k === 12) {
    await page.evaluate(() => {
      const G = window.__GAME__;
      const u = G.enemies.invasion.swarm.units.find((x) => x.alive && x.state === 'ai');
      if (!u) return;
      window.__pin = u;
      const P = u.position.clone().add(u.vel.clone().setY(0).normalize().multiplyScalar(-14)).setY(u.position.y + 4);
      G.player.position.copy(P); G.player.velocity.copy(u.vel);
      const d = u.position.clone().sub(P);
      G.player.yaw = Math.atan2(-d.x, -d.z); G.player.pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z));
    });
    await page.waitForTimeout(120);
    await page.screenshot({ path: `${out}/g-chitauri.png` });
  }
  if (k === 14) { await frame(500, 120); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/d-wide.png` }); }
  if (k === 16) {
    // look at the most recent crater from 90 m away
    await page.evaluate(() => {
      const G = window.__GAME__;
      const inv = G.enemies.invasion;
      const c = inv.damage.craters.slice().sort((a, b) => b.r - a.r).find((c) => c.pos.distanceTo(inv.lev.p) > 250) || inv.damage.craters[0];
      if (!c) return;
      const P = c.wall.clone().addScaledVector(c.normal, 90).setY(c.wall.y + 15);
      G.player.position.copy(P); G.player.velocity.set(0, 0, 0);
      const d = c.wall.clone().sub(P);
      G.player.yaw = Math.atan2(-d.x, -d.z);
      G.player.pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z));
    });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/e-crater.png` });
  }
}
// kill it and watch the death sequence
await page.evaluate(() => { const G = window.__GAME__; G.enemies.boss && G.enemies._damage(G.enemies.boss, 1e9, G.enemies.boss.position.clone()); });
await page.waitForTimeout(1500);
await frame(450, 100);
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/f-death.png` });
await page.waitForTimeout(5000);
console.log('after death', JSON.stringify(await snap()));
console.log('errors', errors.length ? errors.join('\n') : 'none');
await browser.close();

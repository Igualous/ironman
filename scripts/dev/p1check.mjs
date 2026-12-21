// Dev: flight-cancel (double-tap Space) + roll base-yaw checks on the combat bench.
//   POSE_URL=http://localhost:5471/ node scripts/dev/p1check.mjs
import { chromium } from 'playwright';
const url = process.env.POSE_URL || 'http://localhost:5341/';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 800, height: 400 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(url + 'dev/abilities.html?suit=mk7&q=min');
await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
const st = (s) => page.evaluate((s) => window.B.step(s), s);
const S = () => page.evaluate(() => { const P = window.B.P; return { y: +P.position.y.toFixed(1), vy: +P.velocity.y.toFixed(1), v: +Math.hypot(P.velocity.x, P.velocity.z).toFixed(1), flying: !P.grounded && !P.jumping, jumping: P.jumping, thr: +P.throttle.toFixed(2) }; });
const tap = async () => { await page.evaluate(() => window.B.keys.add('Space')); await st(0.04); await page.evaluate(() => window.B.keys.delete('Space')); await st(0.06); };
await page.evaluate(() => { window.B.P.def.stats.maxEnergy = 9999; window.B.P.energy = 9999; window.B.fly(40); });
await page.evaluate(() => window.B.hold('KeyW', true)); await st(1.5);
console.log('cruise', JSON.stringify(await S()));
await tap(); await st(0.0); console.log('after tap1', JSON.stringify(await S()));
await tap(); await st(0.05); console.log('after double', JSON.stringify(await S()));
await st(0.3); console.log('+0.3s', JSON.stringify(await S()));
await tap(); console.log('single tap while falling (must not relight)', JSON.stringify(await S()));
await st(0.5);
await tap(); await tap(); await st(0.3); console.log('re-double', JSON.stringify(await S()));
await st(1); console.log('after relight 1s', JSON.stringify(await S()));
await page.evaluate(() => window.B.hold('Space', true)); await st(1.0); console.log('hold Space 1s', JSON.stringify(await S())); await page.evaluate(() => window.B.hold('Space', false));
// roll yaw log
await page.evaluate(() => { window.B.hold('KeyW', true); window.B.fly(60); });
await st(1.0);
const rows = [];
await page.evaluate(() => { window.B.hold('Tab', true); }); await st(1.0);
await page.evaluate(() => window.B.keys.add('KeyD'));
for (let i = 0; i < 30; i++) { await st(0.03); rows.push(await page.evaluate(() => { const P = window.B.P; return [+P._poseY.toFixed(3), +P.bodyYaw.toFixed(3), +P.suit.root.rotation.y.toFixed(3), P.rollState.active]; })); }
await page.evaluate(() => window.B.keys.delete('KeyD'));
console.log('ROLL [poseY, bodyYaw, root.rotation.y, active]', JSON.stringify(rows.filter((_, i) => i % 3 === 0)));
const py = rows.map((r) => r[0]); console.log('poseY range', Math.min(...py), Math.max(...py), 'rolled', rows.some((r) => r[3]));
console.log('errors', errs);
await browser.close();

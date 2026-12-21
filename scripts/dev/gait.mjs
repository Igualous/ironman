// Dev: walk/run/stop probe for the procedural gait (armor/gait.js): side camera,
// per-foot stance slip, step count. node scripts/dev/gait.mjs <outPrefix> '<plan json>'
// Uses GAIT_URL (default http://localhost:5299/ — a vite preview of a snapshot build).
import { chromium } from 'playwright';
const out = process.argv[2];
const plan = JSON.parse(process.argv[3] || '[]');
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
await page.goto((process.env.GAIT_URL || 'http://localhost:5299/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 30000 });
await page.waitForTimeout(1500);
// side camera + per-frame foot slip probe
await page.evaluate(() => {
  const G = window.__GAME__, P = G.player, V = P.position.constructor;
  window.__cam = { side: 1, dist: 4.2, h: 1.0 };
  const orig = P._updateCamera.bind(P);
  P._updateCamera = function (dt) {
    orig(dt);
    const c = window.__cam; if (!c.on) return;
    const yaw = P.suit.root.rotation.y, p = P.position;
    const rx = Math.cos(yaw) * c.side, rz = -Math.sin(yaw) * c.side;
    const fx = -Math.sin(yaw) * (c.front || 0), fz = -Math.cos(yaw) * (c.front || 0);
    G.camera.position.set(p.x + rx * c.dist + fx, p.y + c.h, p.z + rz * c.dist + fz);
    G.camera.lookAt(p.x, p.y + 0.9, p.z);
  };
  const stats = window.__slip = { left: 0, right: 0, n: 0, steps: 0, maxSpeed: 0, minKnee: 0, track: [] };
  const last = {};
  const origUpd = P.update.bind(P);
  P.update = function (dt, input) {
    origUpd(dt, input);
    if (!P.grounded) return;
    P.suit.root.updateMatrixWorld(true);
    for (const k of ['left', 'right']) {
      const F = P.gait.feet[k];
      const w = P.suit.legs[k].sole.getWorldPosition(new V());
      // contact point on the rocker pivot: during flat stance the sole must not move
      if (!F.swing && Math.abs(F.pitch) < 0.02 && last[k] && !last[k].swing && Math.abs(last[k].pitch) < 0.02) {
        const d = Math.hypot(w.x - last[k].x, w.z - last[k].z);
        stats[k] = Math.max(stats[k], d);
      }
      last[k] = { x: w.x, z: w.z, swing: F.swing, pitch: F.pitch };
      const kn = P.suit.legs[k].knee.rotation.x; stats.minKnee = Math.min(stats.minKnee, kn);
      if (!F.swing) { stats.kSum = (stats.kSum || 0) - kn; stats.kN = (stats.kN || 0) + 1; stats.kMax = Math.max(stats.kMax || 0, -kn); }
    }
    stats.steps += P.gait.out.steps; stats.n++;
    stats.maxSpeed = Math.max(stats.maxSpeed, Math.hypot(P.velocity.x, P.velocity.z));
    if (stats.n % 6 === 0) stats.track.push(+P.suit.pelvis.position.y.toFixed(3));
    // body height stability (world, relative to the ground) and knee flex over every frame
    const gy = P.position.y;
    const hy = P.suit.pelvis.getWorldPosition(new V()).y - gy, ey = P.suit.head.getWorldPosition(new V()).y - gy;
    const rest = window.__rest || (window.__rest = { hip: hy, head: ey });
    if (Math.hypot(P.velocity.x, P.velocity.z) > 0.5) {
      stats.hipMin = Math.min(stats.hipMin ?? 9, hy); stats.hipMax = Math.max(stats.hipMax ?? -9, hy);
      stats.headMin = Math.min(stats.headMin ?? 9, ey); stats.headMax = Math.max(stats.headMax ?? -9, ey);
      for (const k of ['left', 'right']) stats.kAll = Math.max(stats.kAll || 0, -P.suit.legs[k].knee.rotation.x);
    }
    if (!window.__restSet && stats.n > 5 && Math.hypot(P.velocity.x, P.velocity.z) < 0.01) { window.__rest = { hip: hy, head: ey }; }
  };
});
for (const s of plan) {
  if (s.cam) await page.evaluate((c) => Object.assign(window.__cam, c, { on: true }), s.cam);
  if (s.down) await page.keyboard.down(s.down);
  if (s.up) await page.keyboard.up(s.up);
  if (s.wait) await page.waitForTimeout(s.wait * 1000);
  if (s.eval) console.log('eval', JSON.stringify(await page.evaluate(s.eval)));
  if (s.reset) await page.evaluate(() => { const S = window.__slip; S.left = S.right = 0; S.steps = 0; S.maxSpeed = 0; S.track = []; S.minKnee = 0; S.kSum = 0; S.kN = 0; S.kMax = 0; S.kAll = 0; S.hipMin = S.hipMax = S.headMin = S.headMax = undefined; });
  if (s.stat) console.log('STAT', s.stat, JSON.stringify(await page.evaluate(() => { const S = window.__slip; return { slipL: S.left.toFixed(4), slipR: S.right.toFixed(4), steps: S.steps, vmax: S.maxSpeed.toFixed(2), minKnee: S.minKnee.toFixed(2), stanceKneeAvgDeg: (S.kSum / Math.max(1, S.kN) * 57.3).toFixed(1), stanceKneeMaxDeg: ((S.kMax || 0) * 57.3).toFixed(1), yawOff: (window.__GAME__.player.moveYawOff || 0).toFixed(2), kneeMaxAllDeg: ((S.kAll || 0) * 57.3).toFixed(1),
    hipRangeCm: ((S.hipMax - S.hipMin) * 100).toFixed(1), hipSagCm: ((window.__rest.hip - S.hipMin) * 100).toFixed(1),
    headRangeCm: ((S.headMax - S.headMin) * 100).toFixed(1), headSagCm: ((window.__rest.head - S.headMin) * 100).toFixed(1) }; })));
  if (s.shot) await page.screenshot({ path: `${out}-${s.shot}.png` });
}
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 10).join('\n'));
await browser.close();

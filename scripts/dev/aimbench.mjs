// Dev: end-to-end aim-assist check through the real Player + WeaponSystem (dev/abilities.html).
//   node scripts/dev/aimbench.mjs      (ABIL_URL default http://localhost:5341/)
// Fires LMB repulsor shots in flight at stationary / moving / aerial / walled-off targets,
// with the assist on and off, and prints hit rates.
import { chromium } from 'playwright';
const url = process.env.ABIL_URL || 'http://localhost:5341/';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(url + 'dev/abilities.html?suit=' + (process.env.SUIT || 'mk7') + '&q=min&wall=1');
await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
const res = await page.evaluate(() => {
  const { P, W, enemies, step } = window.B;
  const out = {};
  const clear = () => { for (const e of enemies.list) { e.alive = false; e.group.visible = false; } enemies.list.length = 0; for (const b of W.bolts) { b.life = 0; b.mesh.visible = false; } };
  let cur = null;   // { e, vel }: the target keeps moving during every step
  const S = (sec) => { const n = Math.max(1, Math.round(sec * 60)); for (let i = 0; i < n; i++) { if (cur?.vel) { cur.e.position.x += cur.vel[0] / 60; cur.e.position.y += cur.vel[1] / 60; if (cur.e.feet) cur.e.feet.set(cur.e.position.x, 0, cur.e.position.z); } P.group.position.y = Math.max(P.group.position.y, cur?.hold ?? 0); step(1 / 60); } };
  const look = (target, dyaw, dpitch) => {
    // the third-person camera lags the yaw: iterate until the crosshair sits where we want
    for (let k = 0; k < 6; k++) {
      S(8 / 60);
      const c = P.camera.position;
      const d = (cur?.e ? cur.e.position : target).clone().sub(c);
      P.yaw = Math.atan2(-d.x, -d.z) + dyaw;
      P.pitch = -Math.asin(d.y / d.length()) + dpitch;
    }
    S(1 / 60);
  };
  const trial = ({ kind, y, pos, vel, offDeg, assist, seed }) => {
    clear();
    P.group.position.set(0, y, 0); P.velocity.set(0, 0, 0); P.grounded = false; P.jumping = false;
    W.aimAssist.enabled = assist;
    const e = window.B.dummy(pos[0], pos[1], pos[2], kind);
    cur = { e, vel, hold: y };
    S(0.5);
    const a = (offDeg * Math.PI) / 180;
    look(e.position.clone(), a * Math.cos(seed), a * Math.sin(seed));
    W.fireTimer = 0;
    window.B.press(0);
    S(1.5);
    cur = null;
    return { hit: e.dmg > 0, assisted: !!W.lastShot?.assisted };
  };
  const run = (name, cfg, n = 16) => {
    const r = {};
    for (const assist of [false, true]) {
      let hits = 0, assisted = 0;
      for (let i = 0; i < n; i++) {
        const t = trial({ ...cfg, assist, offDeg: cfg.offDeg * (0.4 + 0.6 * ((i % 4) / 3)), seed: (i / n) * Math.PI * 2 });
        hits += t.hit; assisted += t.assisted;
      }
      r[assist ? 'assistOn' : 'assistOff'] = `${hits}/${n} hits (assisted shots ${assisted})`;
    }
    out[name] = r;
  };
  // wall of the bench sits at z -9..-8; use targets well to the side of it or beyond
  run('stationary ground (45 m, 3 deg off)', { kind: 'ground', y: 14, pos: [30, 0, -45], offDeg: 3 });
  run('moving ground (25 m/s lateral, 60 m, 3 deg)', { kind: 'ground', y: 14, pos: [-10, 0, -60], vel: [25, 0], offDeg: 2.5 });
  run('aerial stationary (55 m, 3.5 deg)', { kind: 'drone', y: 8, pos: [12, 38, -70], offDeg: 3.5 });
  run('aerial moving (20 m/s, climbing 5 m/s)', { kind: 'drone', y: 8, pos: [-30, 30, -90], vel: [20, 5], offDeg: 3 });
  // behind the building: crosshair on the wall, the target hidden behind it
  clear();
  P.group.position.set(0, 3, 0); P.velocity.set(0, 0, 0); P.grounded = false; P.jumping = false; W.aimAssist.enabled = true;
  const hid = window.B.dummy(0, 3, -22, 'drone');
  look(new window.B.P.position.constructor(0, 3, -8.5), 0, 0.01);
  W.fireTimer = 0; window.B.press(0);
  for (let i = 0; i < 60; i++) step(1 / 60);
  out['behind wall (target hidden at z -22, wall z -9..-8, y 0-6)'] = { assistedShot: !!W.lastShot?.assisted, targetDamaged: hid.dmg > 0, lastTarget: !!W.lastShot?.target };
  // same target, above the wall: visible
  clear();
  P.group.position.set(0, 3, 0); W.aimAssist.enabled = true;
  const vis = window.B.dummy(0, 14, -22, 'drone');
  look(vis.position.clone(), 0.03, 0);
  W.fireTimer = 0; window.B.press(0);
  for (let i = 0; i < 60; i++) step(1 / 60);
  out['same target above the wall'] = { assistedShot: !!W.lastShot?.assisted, targetDamaged: vis.dmg > 0 };
  return out;
});
console.log(JSON.stringify(res, null, 1));
if (errs.length) console.log('ERRORS', errs.slice(0, 5));
await browser.close();

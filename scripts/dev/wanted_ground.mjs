// Wanted system - ground force test (W2).  node scripts/dev/wanted_ground.mjs [outDir]
// GAME_URL=http://localhost:5722/ (default). Headless runs at low FPS: waits are wall-clock, measurements by game state.
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const out = process.argv[2] || '/tmp/claude-1000/s/990728428831/scratchpad/wanted';
mkdirSync(out, { recursive: true });
const base = process.env.GAME_URL || 'http://localhost:5722/';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
await page.goto(base + '?quality=low', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 240000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
const G = (f, a) => page.evaluate(f, a);
const res = []; const check = (n, c, extra = '') => { res.push([n, !!c]); console.log(c ? 'OK  ' : 'FAIL', n, extra); };
const sleep = (ms) => page.waitForTimeout(ms);

const snap = () => G(() => {
  const g = window.__GAME__, w = g.wanted, gr = w.ground, P = g.player;
  return { lvl: w.level, state: w.state, hp: Math.round(P.health), st: gr.stats(), list: g.enemies.list.length, dbg: gr.debug(), fps: g.fps };
});
const until = async (fn, ms = 60000, step = 1000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const r = await G(fn); if (r) return r; await sleep(step); } return false; };

// baseline
await G(() => { const g = window.__GAME__; g.wanted.dev.setLevel(0); });
await sleep(1500);
const base0 = await G(() => window.__GAME__.enemies.list.length);
console.log('baseline enemies.list', base0);

// put the player on open ground, grounded, at a road
await G(() => { const g = window.__GAME__, P = g.player; const n = g.world.layout.nodes.filter((q) => Math.hypot(q.x, q.z - 250) < 300).sort((a, b) => Math.hypot(a.x, a.z - 250) - Math.hypot(b.x, b.z - 250))[0]; const x = n.x + (n.ns?.width || 20) * 0.9, z = n.z + (n.ew?.width || 20) * 0.9; P.position.set(x, g.world.groundHeight(x, z) + 2, z); P.velocity?.set(0, 0, 0); });
await sleep(2500);
console.log('player grounded', await G(() => window.__GAME__.player.grounded), 'flying', await G(() => window.__GAME__.wanted.playerFlying()));

// ---- L1
await G(() => window.__GAME__.wanted.dev.setLevel(1));
const t0 = Date.now(); const seq = [];
let sawCar = false, dismounted = false, hpDrop = false, hp0 = (await snap()).hp, minD = 1e9, firstD = null;
for (let i = 0; i < 45; i++) {
  await sleep(2000);
  const s = await snap(); seq.push(s);
  const cars = s.dbg.cars.filter((c) => c.role === 'patrol' && c.alive);
  if (cars.length) { sawCar = true; const d = Math.min(...cars.map((c) => c.d)); if (firstD == null) firstD = d; minD = Math.min(minD, d); }
  if (s.st.cops > 0) dismounted = true;
  if (s.hp < hp0) hpDrop = true;
  if (i % 3 === 0) console.log(`t=${((Date.now() - t0) / 1000) | 0}s lvl${s.lvl} ${s.state} hp${s.hp} cars=${s.dbg.cars.map((c) => c.st + ':' + c.d).join(',')} foot=${s.dbg.foot.map((f) => f.st + ':' + f.d).join(',')} shots=${s.dbg.stat.shots} fps=${s.fps}`);
  if (dismounted && hpDrop && s.dbg.stat.shots > 6) break;
}
check('L1 patrol cars spawn', sawCar, `first d=${firstD}`);
check('L1 cars close in', minD < 60, `min d=${minD}`);
check('L1 cops dismount', dismounted);
await page.screenshot({ path: `${out}/cops.png` });
check('L1 cops fire (player hp drops or shots fired)', hpDrop || (await snap()).dbg.stat.shots > 0, `shots=${(await snap()).dbg.stat.shots}`);

// keep the player alive for the rest (dead player = units stand down)
await G(() => { window.__keep = setInterval(() => { window.__GAME__.player.health = 9999; }, 200); });
// ---- L2 roadblock
await G(() => window.__GAME__.wanted.dev.setLevel(2));
let blk = false;
for (let i = 0; i < 40 && !blk; i++) { await sleep(2000); const s = await snap(); blk = s.dbg.blocks.length > 0; if (i % 5 === 0) console.log('L2', s.st.policeCars, 'blocks', JSON.stringify(s.dbg.blocks)); }
check('L2 roadblock spawned', blk);
if (blk) {
  await G(() => { const g = window.__GAME__, b = g.wanted.ground.blocks[0], P = g.player; const toward = b.toward, l = Math.hypot(toward.x, toward.z) || 1; P.position.set(b.cx + toward.x / l * 45, g.world.groundHeight(b.cx, b.cz) + 3, b.cz + toward.z / l * 45); P.velocity?.set(0, 0, 0); P.yaw = Math.atan2(toward.x, toward.z) + Math.PI; });
  await sleep(4000);
  const bs = (await snap()).dbg.blocks[0];
  check('roadblock armed with crew', bs && bs.armed && bs.crew > 0, JSON.stringify(bs));
  await page.screenshot({ path: `${out}/roadblock.png` });
}

// ---- L3
await G(() => window.__GAME__.wanted.dev.setLevel(3));
let l3 = null;
for (let i = 0; i < 50; i++) { await sleep(2000); const s = await snap(); l3 = s; if ((s.st.soldiers > 0 || s.dbg.cars.some((c) => c.role === 'truck')) && s.dbg.cars.some((c) => c.role === 'armored') && s.dbg.cars.some((c) => c.role === 'swat')) break; }
console.log('L3', JSON.stringify(l3.st));
check('L3 swat van + armored + military truck present', l3.dbg.cars.some((c) => c.role === 'swat') && l3.dbg.cars.some((c) => c.role === 'armored') && l3.dbg.cars.some((c) => c.role === 'truck'));
// ---- L4
await G(() => window.__GAME__.wanted.dev.setLevel(4));
let l4 = null;
for (let i = 0; i < 40; i++) { await sleep(2000); l4 = await snap(); if (l4.st.agents > 0) break; }
console.log('L4', JSON.stringify(l4.st));
check('L4 shield agents', l4.st.agents > 0);
await page.screenshot({ path: `${out}/l4.png` });
check('shooters capped', l4.st.shooters <= 4);

// ---- search + demob
await G(() => window.__GAME__.wanted.dev.hide(true));
let searching = false;
for (let i = 0; i < 40 && !searching; i++) { await sleep(2000); const s = await snap(); searching = ['lost', 'search', 'wide'].includes(s.state); }
check('lost contact -> search state', searching);
await sleep(8000);
const sr = await snap(); console.log('search', sr.state, JSON.stringify(sr.dbg.foot.map((f) => f.st)), JSON.stringify(sr.dbg.cars.map((c) => c.st)));
await G(() => { window.__GAME__.wanted.dev.hide(false); window.__GAME__.wanted.dev.setLevel(0); });
let gone = false;
for (let i = 0; i < 60 && !gone; i++) { await sleep(2000); const s = await snap(); gone = s.dbg.cars.length === 0 && s.dbg.foot.length === 0 && s.dbg.blocks.length === 0; if (i % 6 === 0) console.log('demob', s.state, s.dbg.cars.length, s.dbg.foot.length, s.dbg.blocks.length); }
check('setLevel(0) releases all units (demob)', gone);
await G(() => window.__GAME__.wanted.reset?.());
await sleep(1500);
const end = await G(() => window.__GAME__.enemies.list.length);
check('enemies.list back to baseline', end <= base0 + 3, `${end} vs ${base0}`);
check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(res.filter((r) => !r[1]).length ? 'SOME FAILED' : 'ALL OK');
await browser.close();

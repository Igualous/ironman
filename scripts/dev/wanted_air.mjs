// Wanted AirForce test: police heli (L2), jets/attack/troop heli/recon (L3, player flying), crash, demob.
//   node scripts/dev/wanted_air.mjs [outDir]    (GAME_URL default http://localhost:5723/)
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
const out = process.argv[2] || '/tmp/claude-1000/s/990728428831/scratchpad/wanted';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
await page.goto((process.env.GAME_URL || 'http://localhost:5723/') + '?quality=low', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 240000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
const G = (f, a) => page.evaluate(f, a);
const ok = []; const check = (name, cond, extra = '') => { ok.push([name, !!cond]); console.log(cond ? 'OK  ' : 'FAIL', name, extra); };
const wait = async (fn, ms, step = 500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await G(fn)) return true; await page.waitForTimeout(step); } return false; };

// instrumentation: god mode (count damage), counters for shots/missiles, per-jet min distance
await G(() => {
  const g = window.__GAME__, w = g.wanted, P = g.player, af = w.air;
  window.T = { dmg: 0, hits: 0, msl: 0, shots: 0, jetMin: 1e9, passes: 0, lock: 0, drops: 0, kinds: {}, minPolice: 1e9 };
  P.takeDamage = (n) => { window.T.dmg += n; window.T.hits++; };
  const fm = af.fireMissile.bind(af); af.fireMissile = (u, ...r) => { window.T.msl++; window.T.kinds[u.type + 'M'] = (window.T.kinds[u.type + 'M'] || 0) + 1; return fm(u, ...r); };
  const sh = w.shoot.bind(w); w.shoot = (...r) => { window.T.shots++; return sh(...r); };
  const al = w.alert.bind(w); w.alert = (t, l) => { if (/LOCK/.test(t)) window.T.lock++; return al(t, l); };
  if (w.ground) { const d = w.ground.dropTroops?.bind(w.ground); if (d) w.ground.dropTroops = (...r) => { window.T.drops++; return d(...r); }; else w.ground.dropTroops = () => { window.T.drops++; }; }
  else w.ground = { dropTroops: () => { window.T.drops++; }, stats: () => ({}), units() {}, update() {}, clear() {}, dispose() {} };
  setInterval(() => { for (const u of af.list) { if (!u.alive) continue; const d = u.pos.distanceTo(P.position); if (u.type === 'jet') window.T.jetMin = Math.min(window.T.jetMin, d); if (u.type === 'police') window.T.minPolice = Math.min(window.T.minPolice, d); window.T.passes = Math.max(window.T.passes, ...af.list.filter((x) => x.type === 'jet').map((x) => x.runs || 0), 0); } }, 100);
  window.aim = (u) => { const d = u.pos.clone().sub(P.position); P.yaw = Math.atan2(-d.x, -d.z); P.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); };
});
const gtime = () => G(() => window.__GAME__.wanted.time);
const info = () => G(() => { const w = window.__GAME__.wanted; return { lvl: w.level, st: w.state, air: w.air.stats(), units: w.air.list.map((u) => `${u.type}:${u.st}:${Math.round(u.dist)}`) }; });
const shot = (n) => page.screenshot({ path: `${out}/${n}.png` });

// ---------------- L2: police heli
await G(() => { const P = __GAME__.player; P.position.y = __GAME__.world.groundHeight(P.position.x, P.position.z) + 1; });
await G(() => window.__GAME__.wanted.dev.setLevel(2));
check('L2 police heli spawns', await wait(() => window.__GAME__.wanted.air.stats().policeHeli >= 1, 40000), JSON.stringify(await info()));
await wait(() => window.__GAME__.wanted.air.list.some((u) => u.type === 'police' && u.dist < 160), 90000);
console.log('police', JSON.stringify(await info()), 'minDist', await G(() => window.T.minPolice));
check('police heli approaches (<160 m)', await G(() => window.T.minPolice < 160));
await G(() => window.aim(window.__GAME__.wanted.air.list.find((u) => u.type === 'police')));
await page.waitForTimeout(800); await shot('heli_police');
console.log('shots', await G(() => window.T.shots), 'lightOn', await G(() => window.__GAME__.wanted.air.list.filter((u) => u.m.cone?.visible).length), 'night', await G(() => window.__GAME__.wanted.air.night));
await page.waitForTimeout(8000);
check('police heli fires (sys.shoot)', await G(() => window.T.shots > 0), 'shots=' + await G(() => window.T.shots));

// ---------------- L3 with player flying
await G(() => { const P = __GAME__.player; const g = __GAME__.world.groundHeight(P.position.x, P.position.z); P.grounded = false; P.position.y = g + 110; P.velocity.set(0, 0, 0); });
await G(() => window.__GAME__.wanted.dev.setLevel(3));
await wait(() => window.__GAME__.wanted.playerFlying(), 5000);
console.log('flying', await G(() => window.__GAME__.wanted.playerFlying()), await G(() => __GAME__.player.position.y));
check('L3 jets spawn (flying)', await wait(() => window.__GAME__.wanted.air.stats().jets >= 1, 60000, 800), JSON.stringify(await info()));
let shotTaken = false;
const t0 = Date.now();
while (Date.now() - t0 < 150000) {
  // keep the player aloft and invulnerable-ish
  await G(() => { const P = __GAME__.player; P.grounded = false; if (P.position.y < 60) P.position.y = 120; });
  const near = await G(() => { const j = window.__GAME__.wanted.air.list.find((u) => u.type === 'jet' && u.alive && u.dist3 < 260); if (j) window.aim(j); return !!j; });
  if (near && !shotTaken) { await page.waitForTimeout(250); await shot('jet_pass'); shotTaken = true; }
  const T = await G(() => ({ ...window.T }));
  if (T.passes >= 2 && T.msl >= 1 && T.shots > 20 && shotTaken) break;
  await page.waitForTimeout(700);
}
console.log('T', JSON.stringify(await G(() => window.T)), JSON.stringify(await info()));
check('jets intercept (min dist < 150)', await G(() => window.T.jetMin < 150), 'min=' + Math.round(await G(() => window.T.jetMin)));
check('jet passes >= 1', await G(() => window.T.passes >= 1), 'runs=' + await G(() => window.T.passes));
check('jet missile launched with lock warning', await G(() => window.T.lock > 0 && (window.T.kinds.jetM || 0) > 0), JSON.stringify(await G(() => ({ lock: window.T.lock, k: window.T.kinds }))));
check('missiles+guns hurt player (god-mode count)', await G(() => window.T.hits > 0), 'hits=' + await G(() => window.T.hits));
// other aircraft
await wait(() => { const s = window.__GAME__.wanted.air.stats(); return s.attackHeli >= 1 && s.troopHeli >= 1 && s.recon >= 1; }, 90000, 1000);
console.log('fleet', JSON.stringify(await info()));
check('attack heli present', await G(() => window.__GAME__.wanted.air.stats().attackHeli >= 1));
check('recon plane present', await G(() => window.__GAME__.wanted.air.stats().recon >= 1));
check('troop heli present', await G(() => window.__GAME__.wanted.air.stats().troopHeli >= 1));
await wait(() => window.T.drops > 0, 90000, 1000);
check('troop heli drops troops', await G(() => window.T.drops > 0), 'drops=' + await G(() => window.T.drops));
await wait(() => (window.T.kinds.attackM || 0) > 0, 60000, 1000);
check('attack heli rockets', await G(() => (window.T.kinds.attackM || 0) > 0), JSON.stringify(await G(() => window.T.kinds)));

// ---------------- shoot a jet down
const jetDown = await G(() => { const j = window.__GAME__.wanted.air.list.find((u) => u.type === 'jet' && u.alive); if (!j) return false; window.__jet = j; j.e.takeDamage(999, j.pos.clone()); return true; });
check('jet shot down', jetDown && await G(() => window.__jet.st === 'crash'));
await page.waitForTimeout(1500); await shot('jet_crash');
check('wreck falls and is released', await wait(() => !window.__GAME__.wanted.air.list.includes(window.__jet), 20000, 500));
check('shot-down jet unregistered from enemies.list', await G(() => !window.__GAME__.enemies.list.includes(window.__jet.e)));

// ---------------- demob
await G(() => window.__GAME__.wanted.dev.setLevel(0));
check('setLevel(0) → all aircraft leave/release', await wait(() => window.__GAME__.wanted.air.list.length === 0, 120000, 1000), JSON.stringify(await info()));
check('no leftover registered units', await G(() => window.__GAME__.enemies.list.filter((e) => e.u).length === 0));
await G(() => window.__GAME__.wanted.air.clear(true));
check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(`${ok.filter((o) => o[1]).length}/${ok.length} OK`);
await browser.close();
process.exit(ok.every((o) => o[1]) ? 0 : 1);

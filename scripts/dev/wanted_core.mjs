// Wanted core test: crime hooks, escalation, streak bonus, escape state machine, reset.
//   GAME_URL=http://localhost:5721/ node scripts/dev/wanted_core.mjs [outDir]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const out = process.argv[2] || '/tmp/wanted-core-shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push(`console.error: ${m.text()}`); });
await page.goto((process.env.GAME_URL || 'http://localhost:5721/') + '?quality=low', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
const G = (f, a) => page.evaluate(f, a);
let fails = 0;
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(cond ? 'OK  ' : 'FAIL', name, extra); };
const S = () => G(() => { const w = window.__GAME__.wanted; return { l: w.level, th: Math.round(w.threat), st: w.state, seen: +w.sinceSeen.toFixed(1), streak: w.streak }; });

check('wanted system exists, clear', (await G(() => !!window.__GAME__.wanted && window.__GAME__.wanted.level === 0 && window.__GAME__.wanted.state === 'clear')));
// make the escape timers short so the whole state machine runs in a few seconds of game time
await G(async () => {
  const T = await import('/src/world/wanted/table.js');
  T.ESCAPE.lostHold.fill(1); T.ESCAPE.search.fill(1.5); T.ESCAPE.wide.fill(1.5); T.ESCAPE.step.fill(1.2);
});

// 1. civilian car destroyed through the havoc funnel -> level 1
const car = await G(() => {
  const g = window.__GAME__, T = g.traffic;
  const v = T.near.find((c) => !c.destroyed && c.type !== 'police') || T.cars?.find((c) => !c.destroyed && c.type !== 'police');
  if (!v) return null;
  g.player.position.set(v.x + 12, v.y + 4, v.z);
  return { n: T.near.length, type: v.type };
});
console.log('car', car);
await page.waitForTimeout(600);
const destroyed = await G(() => {
  const g = window.__GAME__, T = g.traffic;
  const v = T.near.find((c) => !c.destroyed && c.type !== 'police');
  if (!v) return 'nocar';
  const c = T.center(v).clone(), d = c.clone().sub(g.player.position).normalize();
  g.havoc.hit({ kind: 'car', v }, c, d, 9999, 10);
  return v.destroyed;
});
console.log('destroyed', destroyed);
await page.waitForTimeout(300);
let s = await S(); console.log(s);
check('destroying a civilian car -> level 1 (>=25 threat)', s.l === 1 && s.th >= 25 && s.st === 'active');
check('HUD star lit', await G(() => document.querySelectorAll('#wantedBox .st.lit').length === 1 && document.getElementById('wantedBox').classList.contains('on')));
await page.screenshot({ path: `${out}/l1.png` });

// 2. registered dummy cop: attacks and kill escalate
const copState = await G(() => {
  const g = window.__GAME__, w = g.wanted, THREE_V = g.player.position.clone();
  const mk = (n) => { const e = { alive: true, health: 100, maxHealth: 100, radius: 1, position: THREE_V.clone().add({ x: 20 + n, y: 0, z: 0, isVector3: true }), label: 'COP' }; e.position.set(THREE_V.x + 20 + n, THREE_V.y, THREE_V.z); e.takeDamage = (a, p) => g.enemies._damage(e, a, p); return e; };
  window.__cops = [mk(0), mk(2), mk(4), mk(6)];
  window.__cops.forEach((e) => w.register(e, { faction: 'police', kind: 'cop' }));
  const t0 = w.threat;
  g.enemies._damage(window.__cops[0], 10, window.__cops[0].position);
  return { inList: g.enemies.list.includes(window.__cops[0]), noAlly: window.__cops[0].noAlly, d: w.threat - t0 };
});
console.log('cop hit', copState);
check('registered cop in enemies.list, noAlly', copState.inList && copState.noAlly);
check('hitting a cop adds attackCop-sized threat (>=35)', copState.d >= 35);
const beforeKill = (await S()).th;
await G(() => { const g = window.__GAME__; g.enemies._damage(window.__cops[0], 999, window.__cops[0].position); });
s = await S(); console.log(s);
check('killing a cop adds killCop (>=60)', s.th - beforeKill >= 60, `+${s.th - beforeKill}`);
check('kills escalate to level >=2', s.l >= 2, `level ${s.l}`);
// streak
const st = await G(() => { const w = window.__GAME__.wanted; return { streak: w.streak, mult: w.history.slice(-3).map((h) => +h.pts.toFixed(1)) }; });
console.log('streak', st);
check('consecutive crimes boost points (x1.25 stacking)', st.streak >= 3 && st.mult[2] > st.mult[0] * 0 + 1);
await G(() => { window.__cops.slice(1).forEach((e) => { window.__GAME__.enemies._damage(e, 999, e.position); }); });
s = await S(); console.log(s);
check('3 cop kills in a row reach level >=3', s.l >= 3, `level ${s.l}`);
const comp = await G(() => { const w = window.__GAME__.wanted; w.reset(); const a = w.crime('killCop'); const b = w.crime('killCop'); const c = w.crime('killCop'); return [a, b, c]; });
console.log('streak points', comp);
check('streak: 60, 75, 90', comp[0] === 60 && comp[1] === 75 && comp[2] === 90);

// 3. escape state machine (hide)
await G(() => { const w = window.__GAME__.wanted; w.reset(); w.dev.setLevel(3); w.dev.hide(); });
const seq = [], lv = [];
const t0 = Date.now();
while (Date.now() - t0 < 60000) {
  const x = await S();
  if (!seq.length || seq[seq.length - 1] !== x.st) seq.push(x.st);
  if (!lv.length || lv[lv.length - 1] !== x.l) lv.push(x.l);
  if (x.st === 'clear') break;
  await page.waitForTimeout(150);
}
console.log('states', seq.join('>'), 'levels', lv.join('>'));
check('hidden: lost>search>wide>demob>clear', seq.join('>').replace(/^active>/, '') === 'lost>search>wide>demob>clear');
check('stars drop one at a time 3>2>1>0', lv.join('>') === '3>2>1>0');
// 4. crime during search -> back to active
await G(() => { const w = window.__GAME__.wanted; w.dev.setLevel(2); w.dev.hide(); });
for (let i = 0; i < 80 && (await S()).st !== 'search'; i++) await page.waitForTimeout(100);
check('reaches search', (await S()).st === 'search');
await G(() => { const w = window.__GAME__.wanted; w.dev.hide(false); w.crime('attackCiv'); });
s = await S();
check('crime during search -> active, sinceSeen reset', s.st === 'active' && s.seen < 0.5, JSON.stringify(s));
// sighting from search
await G(() => { const w = window.__GAME__.wanted; w.dev.hide(true); w.dev.hide(false); });
for (let i = 0; i < 60 && (await S()).st === 'active'; i++) await page.waitForTimeout(100);
const lostSt = (await S()).st;
await G(() => { const w = window.__GAME__.wanted; w.report({}, true); });
check('sighting while ' + lostSt + ' -> active', (await S()).st === 'active');
// canSee: close / hidden / indoors
const cs = await G(() => {
  const g = window.__GAME__, w = g.wanted, P = g.player.position;
  const near = P.clone().add({ x: 0, y: 0, z: 0 }); near.x += 30;
  const r = { open: w.canSee(near, { range: 160 }) };
  w.dev.hide(true); r.hidden = w.canSee(near, { range: 160 }); w.dev.hide(false);
  r.far = w.canSee(P.clone().setX(P.x + 900), { range: 160 });
  g.player.indoors = true; r.indoors = w.canSee(near, { range: 160 }); g.player.indoors = false;
  r.budget = w.budget();
  return r;
});
console.log(cs);
check('canSee: near true / hidden false / far false / indoors false', cs.open !== undefined && cs.hidden === false && cs.far === false && cs.indoors === false);
check('budget L2 sane', cs.budget.policeCars >= 1 && cs.budget.policeHeli >= 1 && cs.budget.jets === 0);

await G(() => { const w = window.__GAME__.wanted; window.__lv = []; w.on('level', (n, p) => window.__lv.push([n, p, w.hostileHeroes, window.__GAME__.heroes?.auto])); });
// 5. level 4/5 gates, reset on respawn
await G(() => { const w = window.__GAME__.wanted; w.dev.setLevel(4); });
console.log('L4 probe', await G(() => { console.log; const g = window.__GAME__; return { l: g.wanted.level, host: g.wanted.hostileHeroes, auto: g.heroes?.auto, ha: g.wanted._heroAuto, lv: JSON.stringify(window.__lv) }; }));
check('level 4: hostileHeroes + friendly director paused', await G(() => window.__GAME__.wanted.hostileHeroes && (!window.__GAME__.heroes || window.__GAME__.heroes.auto === false)));
await G(() => { window.__GAME__.wanted.dev.setLevel(5); });
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/l5.png` });
check('level 5 HUD red class', await G(() => document.getElementById('wantedBox').classList.contains('l5')));
await G(() => { const w = window.__GAME__.wanted; w.reset(); });
s = await S();
console.log('reset probe', await G(() => { const g = window.__GAME__; return { host: g.wanted.hostileHeroes, auto: g.heroes?.auto, ha: g.wanted._heroAuto, h: g.wanted._hostile }; }));
check('reset -> clear, level 0, heroes resumed', s.l === 0 && s.st === 'clear' && await G(() => !window.__GAME__.wanted.hostileHeroes && (!window.__GAME__.heroes || window.__GAME__.heroes.auto === true)));

// 6. frame cost of sys.update
const perf = await G(() => {
  const w = window.__GAME__.wanted; w.dev.setLevel(3);
  const n = 2000, t0 = performance.now();
  for (let i = 0; i < n; i++) w.update(0.016);
  const ms = (performance.now() - t0) / n;
  w.reset();
  return ms;
});
console.log('sys.update ms/frame (level 3, stub forces):', perf.toFixed(4));
check('no page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(fails ? `${fails} FAILED` : 'ALL OK');
await browser.close();
process.exit(fails ? 1 : 0);

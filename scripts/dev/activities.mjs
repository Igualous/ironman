// Activities test: complete a race via the debug API, collect an item, unlock an
// achievement, reload and check persistence, open the Stark Database (EN + PT),
// measure Free Roam FPS. Usage: URL=http://localhost:5651/ node scripts/dev/activities.mjs
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5651/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/atividades/shots';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; let fails = 0;
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join('|')));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 300)); });
const ok = (c, msg, extra = '') => { console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const boot = async (q) => {
  await page.goto(URL + '?unlockall&quality=min' + (q || ''));
  await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
  await page.click('#modeFree'); await page.click('#launchBtn');
  await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
};
const fps = (sec = 6) => page.evaluate((s) => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < s * 1000) requestAnimationFrame(f); else res(Math.round(n / ((performance.now() - t0) / 1000))); }; requestAnimationFrame(f); }), sec);

// baseline FPS without the activities module
await boot('&noacts');
await page.evaluate(() => { const P = __GAME__.player; P.position.set(0, 90, 40); });
await page.waitForTimeout(1500);
const fBefore = await fps(); console.log('FPS before (noacts):', fBefore);
await page.goto(URL + '?unlockall&quality=min');
await page.evaluate(() => localStorage.removeItem('ironman.activities.v1'));
await boot();
await page.evaluate(() => { const P = __GAME__.player; P.position.set(0, 90, 40); });
await page.waitForTimeout(1500);
const fAfter = await fps(); console.log('FPS after (acts):', fAfter);
ok(fAfter > fBefore * 0.85, 'activities do not weigh on FPS', `${fBefore} -> ${fAfter}`);

const ids = await page.evaluate(() => __GAME__.acts.debug.list());
ok(ids.length >= 20, 'activities defined', ids.length + ' ids');
const races = ids.filter((i) => i.startsWith('r_'));
ok(races.length >= 6, '>= 6 race circuits', races.join(','));
// real trigger: fly to a start ring and see the run begin
await page.evaluate(() => __GAME__.acts.debug.tp('r_canyon'));
await page.evaluate(() => { const d = __GAME__.acts.engine.byId.get('r_canyon'); __GAME__.player.position.set(d.start.x, d.start.y, d.start.z); });
await page.waitForTimeout(800);
ok(await page.evaluate(() => !!__GAME__.acts.engine.run), 'flying through the start ring starts the race');
await page.screenshot({ path: OUT + '/race-run.png' });
await page.evaluate(() => __GAME__.acts.engine.abort('RESET'));
const res = await page.evaluate(() => { const r = __GAME__.acts.debug.complete('r_canyon', 20); return r; });
ok(res && res.medal, 'race completed with a medal', JSON.stringify(res));
const res2 = await page.evaluate(() => __GAME__.acts.debug.complete('r_canyon', 18));
ok(res2.isRec && res2.prev === 20, 'new record vs previous time', JSON.stringify(res2));
await page.waitForTimeout(500);
await page.screenshot({ path: OUT + '/race-result.png' });
for (const id of ['g_stunt', 'g_landing', 't_repulsor', 'a_yard', 't_speed']) {
  const r = await page.evaluate((i) => __GAME__.acts.debug.complete(i), id);
  ok(r && r.id === id, 'completes ' + id, r ? `${r.value} ${r.medal}` : 'null');
}
// collectible
const c = await page.evaluate(() => { const it = __GAME__.acts.debug.nearestCollectible(); const P = __GAME__.player; P.position.set(it.x, it.y + 0.5, it.z); return it.id; });
await page.waitForTimeout(900);
ok(await page.evaluate((id) => !!__GAME__.acts.debug.data().collected[id], c), 'collectible picked up by proximity', c);
await page.screenshot({ path: OUT + '/collect.png' });
// secret
ok(await page.evaluate(() => { const s = __GAME__.acts.collect.secrets[0]; __GAME__.player.position.set(s.x, s.y, s.z); return true; }), 'teleport to secret');
await page.waitForTimeout(900);
ok(await page.evaluate(() => !!__GAME__.acts.debug.data().secrets.s_pumps), 'secret discovered by entering the entrance');
// achievement
await page.evaluate(() => __GAME__.acts.debug.checkAch());
const ach = await page.evaluate(() => __GAME__.acts.debug.data().ach);
ok(ach.fl_race && ach.ar_tests, 'achievements unlocked', Object.keys(ach).join(','));
await page.screenshot({ path: OUT + '/achievement.png' });
// persistence
await page.evaluate(() => __GAME__.acts.flush());
const before = await page.evaluate(() => JSON.stringify({ r: __GAME__.acts.debug.data().records.r_canyon.best, c: Object.keys(__GAME__.acts.debug.data().collected).length, a: Object.keys(__GAME__.acts.debug.data().ach).length }));
await boot();
const after = await page.evaluate(() => JSON.stringify({ r: __GAME__.acts.debug.data().records.r_canyon.best, c: Object.keys(__GAME__.acts.debug.data().collected).length, a: Object.keys(__GAME__.acts.debug.data().ach).length }));
ok(before === after && JSON.parse(after).r === 18, 'progress persists after reload', after);
// suit swap keeps it
await page.keyboard.press('Digit2'); await page.waitForTimeout(500);
ok(await page.evaluate(() => __GAME__.acts.debug.data().records.r_canyon.best === 18), 'progress survives suit swap');
// database
await page.keyboard.press('F2'); await page.waitForTimeout(600);
ok(await page.evaluate(() => __GAME__.acts.db.open), 'F2 opens the Stark Database');
const tabs = ['activities', 'characters', 'armors', 'exploration', 'achievements', 'stats'];
for (let i = 0; i < tabs.length; i++) { await page.screenshot({ path: `${OUT}/db-en-${tabs[i]}.png` }); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(250); }
await page.keyboard.press('Escape'); await page.waitForTimeout(300);
ok(await page.evaluate(() => !__GAME__.acts.db.open), 'Esc closes the Database');
await page.evaluate(() => localStorage.setItem('ironman.lang', 'pt'));
await boot();
await page.keyboard.press('F2'); await page.waitForTimeout(800);
for (let i = 0; i < tabs.length; i++) { await page.screenshot({ path: `${OUT}/db-pt-${tabs[i]}.png` }); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(300); }
const ptText = await page.evaluate(() => document.getElementById('sdb').innerText.slice(0, 200));
ok(/ATIVIDADES|CONQUISTAS/.test(ptText), 'Database translated to PT', ptText.replace(/\n/g, ' | ').slice(0, 80));
await page.evaluate(() => localStorage.setItem('ironman.lang', 'en'));
console.log(fails ? `FAILED ${fails}` : 'ALL PASS'); if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 15).join('\n'));
await browser.close();
process.exit(fails ? 1 : 0);

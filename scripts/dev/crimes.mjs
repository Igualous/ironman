// Crimes / emergencies / gangs test: forces each occurrence type via the manager's debug API,
// checks state + objectives, takes screenshots. Usage: URL=http://localhost:5641/ node scripts/dev/crimes.mjs [section...]
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5641/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/crimes/shots';
const only = process.argv.slice(2);
const want = (s) => !only.length || only.includes(s);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });

if (process.env.NOSAFE) await page.addInitScript(() => { globalThis.__NOSAFE = true; });
await page.goto(URL + '?unlockall&quality=min');
await page.evaluate(() => localStorage.removeItem('ironman.living.v1'));
await page.goto(URL + '?unlockall&quality=min');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.evaluate(() => {
  const G = window.__GAME__;
  window.T = {
    G, L: G.living,
    tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
    step(sec, dt = 0.1) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; G.living.update(dt); } },
    look(x, y, z, from) { const P = G.player.position; if (from) P.set(...from); const dx = x - P.x, dz = z - P.z; G.player.yaw = Math.atan2(-dx, -dz); G.player.pitch = -Math.atan2(y - P.y, Math.hypot(dx, dz)) * -1; },
    clear() { const L = G.living; for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } L.events.splice(0); L.near.length = 0; for (const x of L.dying) x.ev.def.despawn?.(x.ev, L.ctx); L.dying.splice(0); },
    snap(ev) { return { id: ev.id, type: ev.type, state: ev.state, outcome: ev.outcome, obj: ev.objectives.map((o) => `${o.done ? '[x]' : '[ ]'}${o.optional ? '*' : ''}${o.id}${o.progress ? ':' + o.progress : ''}`).join(' ') }; },
  };
  G.living.spawner.next = 1e9; G.living.calls.next = 1e9; G.living.largeDir.enabled = false;
});
const E = (fn, arg) => page.evaluate(fn, arg);
const results = { shot, ok, E, page, want, errs, OUT };
globalThis.CR = results;
for (const f of (process.env.SECTIONS || 'chase,holdup,rescue,emergency,gangs,geo,spawn,spawnsafe,i18n,perf').split(',')) {
  if (!want(f)) continue;
  try { await (await import(`./crimes/${f}.mjs`)).default(results); } catch (e) { ok(false, `section ${f} crashed`, e.message.slice(0, 300)); }
}
console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);

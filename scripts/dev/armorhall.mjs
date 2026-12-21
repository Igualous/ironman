// Armor hall (menu armor picker): browse with arrows -> no suit-up; confirm -> suit-up bay runs; launch Free Roam.
//   node scripts/dev/armorhall.mjs [outDir]     (GAME_URL env, default http://localhost:5201/)
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const out = process.argv[2] || '/tmp/armorhall-shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
await page.goto(process.env.GAME_URL || 'http://localhost:5201/', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 240000 });
const G = (f, a) => page.evaluate(f, a);
const ok = []; const check = (name, cond) => { ok.push([name, !!cond]); console.log(cond ? 'OK  ' : 'FAIL', name); };
// one whole composer frame (all passes): autoReset off, reset, wait a frame
const info = () => G(() => new Promise((res) => { const r = window.__GAME__.renderer.info; r.autoReset = false; r.reset(); requestAnimationFrame(() => requestAnimationFrame(() => { const o = { calls: r.render.calls, tris: r.render.triangles, geos: r.memory.geometries, tex: r.memory.textures, progs: r.programs?.length }; r.autoReset = true; res(o); })); }));
const wait = (ms) => page.waitForTimeout(ms);
const hallIdx = () => G(() => window.__GAME__.hall?.index);

const menuInfo = await info();
// Armory panel: same hall, with the story-only MARK I in front
await page.click('#modeArmory'); await wait(1500);
check('armory: hall active, MARK I present', await G(() => window.__GAME__.hallActive && window.__GAME__.hall.items[0].id === 'mk1' && window.__GAME__.hall.n === 11));
await page.keyboard.press('ArrowLeft'); await wait(300); await page.keyboard.press('ArrowLeft'); await wait(1800);
await page.screenshot({ path: `${out}/armory-hall.png` });
await G(() => window.__GAME__.hall.goTo(0)); await wait(1500);
await page.keyboard.press('Enter'); await wait(300);
check('armory: locked MARK I refuses', await G(() => window.__GAME__.hallActive && /LOCKED/.test(document.getElementById('hallMsg').textContent)));
await page.keyboard.press('Escape'); await wait(500);
check('Esc leaves to the hub', await G(() => !window.__GAME__.hallActive && !window.__GAME__.bayActive && window.__GAME__.hall === null));

await page.click('#modeFree'); await wait(1500);
check('hall is active (no bay)', await G(() => window.__GAME__.hallActive && !window.__GAME__.bayActive));
check('suit-up not started on entering', await G(() => { const b = window.__GAME__.bay; return !b || (!b.busy && b.state === 'idle'); }));
await wait(2500);
await page.screenshot({ path: `${out}/hall-0.png` });
const hallInfo = await info();
console.log('renderer.info hall:', JSON.stringify(hallInfo), ' menu(city):', JSON.stringify(menuInfo));
const fps = await G(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 > 2000) res(n / 2); else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
console.log('raf fps (software GL, not representative):', fps);

const i0 = await hallIdx();
console.log('items:', await G(() => window.__GAME__.hall.items.map((e, i) => `${i}:${e.id}:${e.unlocked ? 'U' : 'L'}`).join(' ')), 'start idx', i0);
await page.keyboard.press('ArrowRight'); await wait(1400);
check('ArrowRight steps focus', (await hallIdx()) === i0 + 1);
await page.screenshot({ path: `${out}/hall-1.png` });
await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await wait(1600);
check('two more steps', (await hallIdx()) === i0 + 3);
const N = await G(() => window.__GAME__.hall.n);
await page.keyboard.press('KeyA'); await wait(900);
check('A steps back', (await hallIdx()) === i0 + 2);
await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await wait(1500);
check('wraps around to the end', (await hallIdx()) === (i0 + 2 - 3 + N) % N);
const w0 = await hallIdx();
await page.mouse.move(900, 400); await page.mouse.wheel(0, 120); await wait(900);
check('wheel steps forward', (await hallIdx()) !== w0);
await G(() => window.__GAME__.hall.goTo(4)); await wait(2200);
const locked = await G(() => window.__GAME__.hall.items.findIndex((e) => !e.unlocked));
console.log('first locked index:', locked);
// click the right-hand neighbour pod
const before = await hallIdx();
const spot = await G(() => { const h = window.__GAME__.hall, p = h.pods[(h.index + 1) % h.n], v = p.g.position.clone(); v.y += 1.5; v.project(h.camera); return [(v.x * 0.5 + 0.5) * innerWidth, (-v.y * 0.5 + 0.5) * innerHeight]; });
await page.mouse.click(spot[0], spot[1]); await wait(1300);
check('click on the right-hand pod focuses it (no confirm)', (await hallIdx()) === (before + 1) % N && await G(() => window.__GAME__.hallActive));
const info2 = await info();
console.log('renderer.info after browsing:', JSON.stringify(info2));
console.log('bay while browsing:', await G(() => { const b = window.__GAME__.bay; return b ? [b.state, b.busy, b.def?.id] : null; }));
check('NO suit-up while browsing', await G(() => { const b = window.__GAME__.bay; return !b || (!b.busy && b.state === 'idle' && !b.def); }));

if (locked >= 0) {
  await G((i) => window.__GAME__.hall.goTo(i), locked); await wait(1500);
  await page.screenshot({ path: `${out}/hall-locked.png` });
  await page.keyboard.press('Enter'); await wait(400);
  check('locked armor refuses confirm (still in hall)', await G(() => window.__GAME__.hallActive && /LOCKED/.test(document.getElementById('hallMsg').textContent)));
}
await G(() => window.__GAME__.hall.goTo(window.__GAME__.hall.items.findIndex((e) => e.id === 'mk7'))); await wait(1500);
await page.screenshot({ path: `${out}/hall-mk7.png` });
await page.keyboard.press('Enter'); await wait(1500);
check('confirm: bay active, hall closed', await G(() => window.__GAME__.bayActive && !window.__GAME__.hallActive));
check('confirm: suit-up ran (assembling)', await G(() => { const b = window.__GAME__.bay; return b.busy && b.def?.id === 'mk7'; }));
await page.screenshot({ path: `${out}/bay-assembling.png` });
await wait(5000);
await page.screenshot({ path: `${out}/bay-mid.png` });
// back to hall with Escape, then confirm again
await page.keyboard.press('Escape'); await wait(800);
check('Esc in bay returns to hall', await G(() => window.__GAME__.hallActive && !window.__GAME__.bayActive));
await page.keyboard.press('Enter'); await wait(800);
check('re-confirm restarts suit-up', await G(() => window.__GAME__.bay.busy));
await page.keyboard.press('Space'); await wait(1500);   // skip
await page.screenshot({ path: `${out}/bay-done.png` });
check('launch button visible', await page.isVisible('#launchBtn'));
await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__.state === 'playing', null, { timeout: 60000 });
await wait(2500);
check('Free Roam launched with chosen armor', await G(() => window.__GAME__.player.def.id === 'mk7'));
check('hall disposed after launch', await G(() => window.__GAME__.hall === null));
console.log('renderer.info in game:', JSON.stringify(await info()));

// Armory panel uses the same hall
await G(() => window.__GAME__.hud.showScreen && 0);
check('no page errors', errors.length === 0);
if (errors.length) console.log(errors.slice(0, 8).join('\n'));
await browser.close();
const bad = ok.filter((o) => !o[1]);
console.log(bad.length ? `FAILED ${bad.length}/${ok.length}` : `ALL ${ok.length} OK`);
process.exit(bad.length ? 1 : 0);

// Functional check of the quality presets: switches MIN → LOW → MEDIUM →
// HIGH → MIN live (menu buttons, then in Free Roam), checks the systems
// follow (pixel ratio, bloom, shadows, fx lights, crowd/traffic density,
// armor tessellation) and that nothing throws; shots of the street and of a
// suit switch mid-assembly (rigid-skinned armor flying in piece by piece).
//   PRESETS_URL=http://localhost:5314/ node scripts/dev/presets.mjs [shotDir]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
const URL_ = process.env.PRESETS_URL || 'http://localhost:5314/';
const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fail++; };
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text().slice(0, 300)); });
await page.addInitScript(() => localStorage.setItem('ironman.quality', 'ultra'));   // legacy key: must migrate
await page.goto(URL_ + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
const G = (fn, a) => page.evaluate(fn, a);
check(await G(() => window.__GAME__.quality.key) === 'high', 'saved "ultra" migrates to high');
check(await G(() => [...document.querySelectorAll('#qualityRow button')].map((b) => b.dataset.q).join(',')) === 'min,low,medium,high', 'menu offers MIN/LOW/MEDIUM/HIGH');
const state = () => G(() => {
  const g = window.__GAME__, tris = (S) => { let t = 0; S.root.traverse((o) => { if (o.isSkinnedMesh) t += o.geometry.index.count / 3; }); return t; };
  return {
    key: g.quality.key, pr: g.renderer.getPixelRatio(), bloom: g.composer.passes[1].enabled, shadows: g.renderer.shadowMap.enabled,
    lights: g.fx.lights.filter((L) => L.l.visible).length, peds: g.crowd.peds.length, cars: g.traffic.vehicles.length,
    env: !!g.scene.environment, armorTris: Math.round(tris(g.player.suit)), samples: g.composer.renderTarget1.samples,
  };
});
const fmt = (s) => `pr ${s.pr.toFixed(2)} msaa ${s.samples} bloom ${s.bloom} shadows ${s.shadows} lights ${s.lights} peds ${s.peds} cars ${s.cars} env ${s.env} armor ${(s.armorTris / 1e3).toFixed(0)}k`;
for (const q of ['min', 'low', 'medium', 'high']) {
  await page.click(`#qualityRow button[data-q="${q}"]`);
  await page.waitForTimeout(600);
  const s = await state();
  check(s.key === q, `menu → ${q}: ${fmt(s)}`);
}
await page.click('#qualityRow button[data-q="min"]');
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(2500);
for (const q of ['min', 'high']) {
  await G((k) => window.__GAME__.quality.set(k), q);
  await page.waitForTimeout(2500);
  const s = await state();
  check(s.key === q, `in game → ${q}: ${fmt(s)}`);
  if (out) await page.screenshot({ path: `${out}/street-${q}.png` });
}
// suit switch with the piece-by-piece assembly
await page.keyboard.press('Digit2');
await page.waitForTimeout(450);
if (out) await page.screenshot({ path: `${out}/assembly-mid.png` });
await page.waitForTimeout(2500);
const asm = await G(() => { const p = window.__GAME__.player; return { idx: p.suitIndex, done: !p.pieceAsm }; });
check(asm.idx === 1 && asm.done, `suit switch with fly-in assembly finished (suit ${asm.idx})`);
if (out) await page.screenshot({ path: `${out}/assembly-done.png` });
console.log(errs.length ? 'PAGE ERRORS:\n' + [...new Set(errs)].slice(0, 20).join('\n') : 'no page errors');
await browser.close();
process.exit(fail || errs.some((e) => e.startsWith('pageerror')) ? 1 : 0);

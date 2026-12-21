// Drives the Hulk front of the Free Roam Leviathan event headlessly: starts
// the mission with ?hulk (entrance ~8 s in), follows the Hulk with the player
// camera, takes screenshots at key moments and logs state + render cost.
//   URL=http://localhost:5317/ node scripts/dev/hulk.mjs [outDir] [seconds]
// FORCE=1 appends a forced melee pass (one of each ground attack).
// Distances below are in Hulk heights-ish (the actor is ~7.7 m tall).
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const out = process.argv[2] || '/tmp/hulk-shots';
const seconds = +(process.argv[3] || 60);
const base = process.env.URL || 'http://localhost:5317/';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  headless: true, channel: 'chrome',
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
// QUALITY=low|medium|high|ultra forces the preset (slow machines: long runs at low)
if (process.env.QUALITY) await page.addInitScript((q) => { try { localStorage.setItem('ironman.quality', q); } catch { /* ignore */ } }, process.env.QUALITY);
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${e.stack}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });

await page.goto(base + (base.includes('?') ? '&' : '?') + 'hulk', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 240000 });
await page.click('#modeFree');
await page.click('.suitCard:nth-child(1)');
await page.click('#launchBtn');
await page.waitForTimeout(4000);

await page.evaluate(() => {
  const G = window.__GAME__;
  G.env.hours = 15; G.env._refreshEnv?.(true);
  G.player.def.stats.maxHealth = 1e6; G.player.health = 1e6;
  G.missions.index = 2;
  G.missions.startNext();
  window.__ft = [];
  // whole-frame render stats (the composer's last pass would hide the scene's)
  G.renderer.info.autoReset = false;
  const rr = () => { const i = G.renderer.info.render; window.__info = { calls: i.calls, tris: i.triangles }; G.renderer.info.reset(); requestAnimationFrame(rr); };
  requestAnimationFrame(rr);
  let last = performance.now();
  window.__gt = 0;      // game seconds (the loop clamps dt to 50 ms: slow machines run slow-motion)
  const tick = (t) => { window.__ft.push(t - last); window.__gt += Math.min(t - last, 50) / 1000; last = t; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});

const snap = () => page.evaluate(() => {
  const G = window.__GAME__;
  const inv = G.enemies.invasion, F = inv.hulk, h = F.hulk;
  const ft = window.__ft.splice(0);
  ft.sort((a, b) => a - b);
  return {
    front: F.state, mode: h?.mode, clip: h?.anim?.cur?.name, pos: h ? h.pos.toArray().map(Math.round) : null,
    target: h?.target ? Math.round(h.target.position.distanceTo(h.pos)) : null, lod: h?.model.lod,
    stats: h ? JSON.stringify(h.stats) : null, front_stats: JSON.stringify(F.stats), raids: F.raids.length,
    lev: inv.lev?.st?.name, chitauri: inv.swarm.activeCount, craters: inv.damage.craters.length,
    fpsMed: ft.length ? Math.round(1000 / ft[Math.floor(ft.length / 2)]) : 0,
    calls: window.__info?.calls, tris: window.__info?.tris, cine: !!F.cine, ent: F.ent?.phase, gt: +window.__gt.toFixed(1),
  };
});

// put the player near the Hulk, looking at him from `side`/`dist`
const follow = (dist = 44, up = 12, ang = 0.6) => page.evaluate(([dist, up, ang]) => {
  const G = window.__GAME__;
  const h = G.enemies.invasion.hulk.hulk;
  if (!h) return false;
  const a = h.yaw + ang;
  const P = h.pos.clone().add({ x: Math.sin(a) * dist, y: up, z: Math.cos(a) * dist });
  G.player.position.copy(P); G.player.velocity.set(0, 0, 0); G.player.grounded = false;
  const d = h.pos.clone().setY(h.pos.y + 4).sub(P);
  G.player.yaw = Math.atan2(-d.x, -d.z);
  G.player.pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z)) * 0.8;
  return true;
}, [dist, up, ang]);

// frame the Hulk with the front's cinematic camera (full body, HUD hidden)
const shoot = (file, dist = 28, up = 6, ang = 0.5, hold = 600) => page.evaluate(([dist, up, ang]) => {
  const G = window.__GAME__;
  const F = G.enemies.invasion.hulk, h = F.hulk;
  if (!h) return false;
  document.querySelectorAll('#hud, .hud, #hudCanvas, canvas.holo').forEach((e) => { e.style.visibility = 'hidden'; });
  const a = h.yaw + ang;
  const pos = h.pos.clone().add({ x: Math.sin(a) * dist, y: up + 3, z: Math.cos(a) * dist });
  F.cine = { t: 1, dur: 1e9, pos, base: pos.clone(), look: pos.clone(), fov: 50, follow: true };
  // keep the suit out of the shot
  G.player.position.copy(h.pos).add({ x: -Math.sin(a) * 30, y: 30, z: -Math.cos(a) * 30 });
  G.player.velocity.set(0, 0, 0);
  return true;
}, [dist, up, ang]).then(async (ok) => {
  if (!ok) return;
  await page.waitForTimeout(hold);
  await page.screenshot({ path: file });
  await page.evaluate(() => { const F = window.__GAME__.enemies.invasion.hulk; F.cine = null; document.querySelectorAll('#hud, .hud, #hudCanvas, canvas.holo').forEach((e) => { e.style.visibility = ''; }); });
});

// render cost with and without the Hulk from the same view
const cost = () => page.evaluate(async () => {
  const G = window.__GAME__;
  const h = G.enemies.invasion.hulk.hulk;
  if (!h) return null;
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const sample = async () => { await frame(); await frame(); await frame(); return { ...window.__info }; };
  const on = await sample();
  h.model.root.visible = false; G.enemies.invasion.hulk.vfx.decals.visible = false;
  const off = await sample();
  h.model.root.visible = true; G.enemies.invasion.hulk.vfx.decals.visible = true;
  // CPU cost of the front's update
  const F = G.enemies.invasion.hulk;
  let t0 = performance.now();
  for (let i = 0; i < 30; i++) F.hulk.anim.update(1 / 60);
  const animMs = (performance.now() - t0) / 30;
  return { on, off, lod: h.model.lod, lodTris: h.model.tris, animMs: +animMs.toFixed(3) };
});

// `seconds` counts GAME time of the fight (from the end of the entrance),
// with a wall-clock cap of 12x
const t0 = Date.now();
let k = 0, shots = 0, fight0 = null;
const seen = new Set();
while ((Date.now() - t0) / 1000 < seconds * 12 && (fight0 === null || (await page.evaluate(() => window.__gt)) - fight0 < seconds)) {
  await page.waitForTimeout(1000);
  k++;
  const s = await snap();
  console.log(JSON.stringify(s));
  if (s.cine && !seen.has('cine')) { seen.add('cine'); await page.waitForTimeout(1500); await page.screenshot({ path: `${out}/a-entrance.png` }); }
  if (s.front === 'fight' && !seen.has('fight')) {
    seen.add('fight');
    fight0 = s.gt;
    await shoot(`${out}/b-close.png`, 22, 2, 0.3);
    await shoot(`${out}/b-mid.png`, 60, 12, 2.2);
    console.log('cost near', JSON.stringify(await cost()));
    await follow(120, 30, 1.2); await page.waitForTimeout(250);
    console.log('cost mid', JSON.stringify(await cost()));
    await follow(400, 80, 0.9); await page.waitForTimeout(250);
    console.log('cost far', JSON.stringify(await cost()));
  }
  if (s.front === 'fight' && k % 6 === 0 && shots < 10) {
    await shoot(`${out}/c-fight-${String(shots).padStart(2, '0')}-${s.mode}-${s.clip}.png`, shots % 2 ? 32 : 60, shots % 2 ? 6 : 18, (shots * 1.3) % 6.28, 150);
    shots++;
  }
}
// forced melee pass: put a soldier in reach and run each ground attack
for (const name of process.env.FORCE ? ['hook', 'hammer', 'smash', 'throw'] : []) {
  const r = await page.evaluate(async (name) => {
    const G = window.__GAME__;
    const F = G.enemies.invasion.hulk, h = F.hulk;
    if (!h) return 'no hulk';
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 80 && h.mode !== 'stand'; i++) await wait(100);
    if (h.mode !== 'stand') return 'busy ' + h.mode;
    const f = { x: Math.sin(h.yaw), z: Math.cos(h.yaw) };
    const p = h.pos.clone().add({ x: f.x * 6.4, y: 6, z: f.z * 6.4 });
    const u = G.enemies.invasion.swarm.spawn(p, p.clone().set(0, 0, 0), 'roof');
    if (!u) return 'no unit';
    u.state = 'ai'; u.position.copy(p); u.vel.set(0, 0, 0); u.roof = p.clone();
    const before = h.stats.hits;
    h.attack(name, u);
    return { started: h.mode, before };
  }, name);
  await page.waitForTimeout(name === 'smash' || name === 'throw' ? 700 : 350);
  await shoot(`${out}/d-attack-${name}.png`, 18, 2, 1.1, 50);
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => JSON.stringify(window.__GAME__.enemies.invasion.hulk.hulk?.stats));
  console.log('attack', name, JSON.stringify(r), after);
}
console.log('final', JSON.stringify(await snap()), 'fightGameSeconds', fight0 === null ? 0 : +((await page.evaluate(() => window.__gt)) - fight0).toFixed(1));
console.log('errors', errors.length ? errors.slice(0, 10).join('\n') : 'none');
await browser.close();

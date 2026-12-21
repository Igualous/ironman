// Population probe (P4): counts per region / hour, nothing inside buildings, spawn out of view, overlap.
//   URL=http://localhost:5651/ [QUALITY=high] node scripts/dev/population.mjs
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5651/', Q = process.env.QUALITY || 'high';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 560 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto(URL + `?unlockall&quality=${Q}`);
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(2500);
const r = await page.evaluate(async () => {
  const G = window.__GAME__, C = G.crowd, T = G.traffic, w = G.world;
  const gm = await import('/src/world/events/crime/ground.js');
  const dm = await import('/src/city/districts.js');
  G.player.def.stats.maxHealth = 1e6; G.player.health = 1e6;
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  const stat = { pedSpawns: 0, pedSpawnVisible: 0, pedSpawnInBuilding: 0, carPlaces: 0, carPlaceVisible: 0, carPlaceInBuilding: 0 };
  const sp = C._spawn.bind(C);
  C._spawn = (p, c, r, hidden, g) => { const o = sp(p, c, r, hidden, g); if (hidden && C.cam) { stat.pedSpawns++; if (C._visible(p.pos.x, p.pos.y, p.pos.z, C.cam) && p.fade >= 1) stat.pedSpawnVisible++; if (gm.isInsideBuilding(w, p.pos.x, p.pos.z, 0.3)) stat.pedSpawnInBuilding++; } return o; };
  const pc = T._placeCar.bind(T);
  T._placeCar = (v, cam) => { const ok = pc(v, cam); if (cam) { stat.carPlaces++; if (ok && T._visible(v.x, v.y, v.z, cam)) stat.carPlaceVisible++; if (ok && gm.isInsideBuilding(w, v.x, v.z, 1.0)) stat.carPlaceInBuilding++; } return ok; };
  const at = async (x, z, hours, secs = 7) => {
    const y = w.groundHeight(x, z) + 45;
    const t0 = performance.now();
    while (performance.now() - t0 < secs * 1000) {
      G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.env.hours = hours;
      await frame();
    }
    const cam = G.camera.position, near = (e, d) => (e.x - cam.x) ** 2 + (e.z - cam.z) ** 2 < d * d;
    const peds = C.peds.filter((p) => near(p.pos, 200)), cars = T.vehicles.filter((v) => near(v, 300));
    // buildings: peds r=0.3, moving cars r=1.0
    let pedIn = 0, carIn = 0, pedPairs = 0, carPairs = 0;
    for (const p of C.peds) if (p.pos.y > -100 && gm.isInsideBuilding(w, p.pos.x, p.pos.z, 0.3)) pedIn++;
    for (const v of T.vehicles) if ((v.mode === 'lane' || v.mode === 'turn') && gm.isInsideBuilding(w, v.x, v.z, 1.0)) carIn++;
    for (let i = 0; i < peds.length; i++) for (let j = i + 1; j < peds.length; j++) if (!peds[i].buddy && !peds[j].buddy && Math.hypot(peds[i].pos.x - peds[j].pos.x, peds[i].pos.z - peds[j].pos.z) < 0.25) pedPairs++;
    const lanes = cars.filter((v) => v.mode === 'lane');
    for (let i = 0; i < lanes.length; i++) for (let j = i + 1; j < lanes.length; j++) { const a = lanes[i], b = lanes[j]; if (a.seg === b.seg && a.dir === b.dir && a.k === b.k && Math.abs(a.s - b.s) < (a.len + b.len) / 2 - 0.3) carPairs++; }
    const types = {}; for (const v of cars) types[v.type] = (types[v.type] || 0) + 1;
    const kids = peds.filter((p) => p.child).length, groups = peds.filter((p) => p.buddy).length;
    return { district: dm.districtOf(x, z), hours, pedsNear200: peds.length, activePeds: C._n, carsNear300: cars.length, activeCars: T._n, pedInBuilding: pedIn, carInBuilding: carIn, pedOverlap: pedPairs, carOverlap: carPairs, kids, inGroup: groups, topTypes: Object.entries(types).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => k + v).join(',') };
  };
  const out = { regions: [], hours: [] };
  for (const [name, x, z] of [['downtown', 0, 0], ['commercial', 600, 100], ['residential', -1500, 900], ['suburb', 1500, 1300], ['industrial', -1500, 200], ['tech', 1500, 400], ['leisure/park', 0, 1400]]) out.regions.push({ name, ...(await at(x, z, 14)) });
  for (const h of [3, 8, 13, 18, 22]) out.hours.push(await at(0, 0, h, 5));
  for (const h of [3, 13, 22]) out.hours.push({ commercial: true, ...(await at(600, 100, h, 5)) });
  out.stat = stat;
  return out;
});
const row = (o) => Object.entries(o).map(([k, v]) => `${k}=${v}`).join(' ');
console.log('REGIONS (14:00)'); r.regions.forEach((o) => console.log(' ', row(o)));
console.log('HOURS (downtown, then commercial)'); r.hours.forEach((o) => console.log(' ', row(o)));
console.log('SPAWN', JSON.stringify(r.stat));
console.log(errs.length ? 'ERR ' + errs.slice(0, 3) : 'no errors');
await browser.close();

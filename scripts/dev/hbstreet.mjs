// Dev: Hulkbuster street traversal + 3rd-person shots in the REAL game.
//   HB_URL=http://localhost:5471/ OUT=/path/prefix SUIT=8 node scripts/dev/hbstreet.mjs
import { chromium } from 'playwright';
const out = process.env.OUT || '/tmp/hbs';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.goto((process.env.HB_URL || 'http://localhost:5471/') + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(1500);
const suit = Number(process.env.SUIT ?? 8);
await page.evaluate((i) => { const P = window.__GAME__.player; P.switchSuit(i, true); P.energy = P.def.stats.maxEnergy = 99999; }, suit);
console.log(await page.evaluate(() => { const G = window.__GAME__; return { suit: G.player.def.id, keys: Object.keys(G.world).slice(0, 40) }; }));
// find streets: sample ground-level solid occupancy along a line to measure free corridor width
const probe = await page.evaluate(() => {
  const W = window.__GAME__.world; const res = [];
  const free = (x, z) => !W.pointInSolid({ x, y: 3, z, isVector3: true }) ;
  // scan x lines (running along z) around the origin for clear 200 m corridors, record narrowest clear width
  for (let x = -400; x <= 400; x += 2) {
    let ok = true; for (let z = 100; z <= 300 && ok; z += 4) if (!free(x, z)) ok = false;
    if (ok) res.push(x);
  }
  return res;
});
console.log('free x-lines (z 100..300):', probe.length, probe.slice(0, 5), probe.slice(-5));
// group into corridors
const groups = []; for (const x of probe) { const g = groups[groups.length - 1]; if (g && x - g.b <= 2) g.b = x; else groups.push({ a: x, b: x }); }
console.log('corridors', JSON.stringify(groups.map((g) => ({ a: g.a, b: g.b, w: g.b - g.a + 2 }))));
const narrow = groups.filter((g) => g.b - g.a + 2 >= 8).sort((a, b) => (a.b - a.a) - (b.b - b.a));
const wide = groups.sort((a, b) => (b.b - b.a) - (a.b - a.a));
async function walk(label, x) {
  await page.evaluate((x) => { const P = window.__GAME__.player; P.position.set(x, window.__GAME__.world.supportHeight(x, 100) + 0.1, 100); P.velocity.set(0, 0, 0); P.yaw = Math.PI; P.grounded = true; P.jumping = false; P.energy = 99999; }, x);
  await page.waitForTimeout(500);
  const z0 = await page.evaluate(() => window.__GAME__.player.position.z);
  await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW');
  let stuck = 0, last = z0;
  for (let i = 0; i < 40; i++) { await page.waitForTimeout(500);
    const z = await page.evaluate(() => window.__GAME__.player.position.z);
    if (z >= 300) break; if (Math.abs(z - last) < 0.5) stuck++; last = z; }
  await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
  const r = await page.evaluate(() => { const P = window.__GAME__.player; return { x: +P.position.x.toFixed(1), z: +P.position.z.toFixed(1), sp: +P.speed.toFixed(1), imp: P.collisionState.count }; });
  console.log(label, 'x0=', x, 'moved z', (r.z - z0).toFixed(1), 'stuckTicks', stuck, JSON.stringify(r));
}
if (!process.env.NOWALK) {
  if (narrow[0]) await walk('narrow', (narrow[0].a + narrow[0].b) / 2);
  if (wide[0]) await walk('wide', (wide[0].a + wide[0].b) / 2);
}
if (process.env.SHOTS) {
  const x = wide[0] ? (wide[0].a + wide[0].b) / 2 : 0;
  const sh = (n) => page.screenshot({ path: `${out}-${n}.png` });
  const cam = () => page.evaluate(() => { const P = window.__GAME__.player; return { d: +P.camDistance.toFixed(1), fov: +window.__GAME__.camera.fov.toFixed(0), y: +P.position.y.toFixed(1) }; });
  await page.evaluate((x) => { const P = window.__GAME__.player; P.position.set(x, window.__GAME__.world.supportHeight(x, 100) + 0.1, 100); P.velocity.set(0, 0, 0); P.yaw = Math.PI; P.grounded = true; P.jumping = false; }, x);
  await page.waitForTimeout(2500); await sh('idle'); console.log('idle', JSON.stringify(await cam()));
  await page.keyboard.down('KeyW'); await page.waitForTimeout(2500); await sh('walk'); await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyW'); await page.keyboard.down('Space'); await page.waitForTimeout(80); await page.keyboard.up('Space'); await page.keyboard.down('Space'); await page.waitForTimeout(60); await page.keyboard.up('Space');
  await page.waitForTimeout(3500); await sh('fly'); console.log('fly', JSON.stringify(await cam()));
  await page.keyboard.up('KeyW');
  await page.mouse.down({ button: 'right' }); await page.waitForTimeout(1800); await sh('rmb'); console.log('rmb', JSON.stringify(await cam())); await page.mouse.up({ button: 'right' });
}
if (process.env.FLY) {
  const x = wide[0] ? (wide[0].a + wide[0].b) / 2 : 0;
  const q = () => page.evaluate(() => { const P = window.__GAME__.player; return { x: +P.position.x.toFixed(1), y: +P.position.y.toFixed(1), z: +P.position.z.toFixed(1), sp: +P.speed.toFixed(1), g: P.grounded, imp: P.collisionState.count }; });
  // fly low (y 25) down the narrowest 24 m corridor then random heading through blocks
  const nx = narrow[0] ? (narrow[0].a + narrow[0].b) / 2 : x;
  await page.evaluate((x) => { const P = window.__GAME__.player; P.grounded = false; P.jumping = false; P.position.set(x, 25, 100); P.velocity.set(0, 0, -20); P.yaw = Math.PI; P.pitch = 0; }, nx);
  await page.keyboard.down('KeyW');
  for (let i = 0; i < 12; i++) { await page.waitForTimeout(1000); if (i % 3 === 2) console.log('fly', JSON.stringify(await q())); }
  // turn into the buildings: heading 90 deg, 8 s, count impacts, then land on a roof
  await page.evaluate(() => { window.__GAME__.player.yaw += Math.PI / 2; });
  for (let i = 0; i < 8; i++) await page.waitForTimeout(1000);
  console.log('into blocks', JSON.stringify(await q())); await page.keyboard.up('KeyW');
  // roof landing: place above a building roof, descend with S
  const roof = await page.evaluate(() => { const P = window.__GAME__.player, W = window.__GAME__.world; for (let r = 5; r < 120; r += 5) for (let a = 0; a < 6.28; a += 0.4) { const x = P.position.x + Math.cos(a) * r, z = P.position.z + Math.sin(a) * r, h = W.supportHeight(x, z); if (h > 30 && h < 90 && [[4,0],[-4,0],[0,4],[0,-4],[4,4],[-4,-4]].every(([dx, dz]) => Math.abs(W.supportHeight(x + dx, z + dz) - h) < 0.5)) { P.position.set(x, h + 25, z); P.velocity.set(0, 0, 0); return { x, z, h }; } } return null; });
  console.log('roof target', JSON.stringify(roof));
  await page.keyboard.down('KeyC');
  await page.waitForTimeout(11000); await page.keyboard.up('KeyC');
  console.log('after landing', JSON.stringify(await q()), 'roofH', roof && roof.h);
}
if (process.env.HANGAR) {
  await page.evaluate(() => { const G = window.__GAME__, P = G.player; G.tower.W(0, 232.8 + 0.3, 0.5, P.position); P.velocity.set(0, 0, 0); P.grounded = true; P.yaw = Number(window.__yaw ?? 0); });
  await page.waitForTimeout(1500);
  console.log('hangar', await page.evaluate(() => { const G = window.__GAME__; return { room: G.tower.room, pos: G.player.position.toArray().map((v) => +v.toFixed(1)) }; }));
  await page.keyboard.down('KeyW'); await page.waitForTimeout(3000); await page.keyboard.up('KeyW');
  console.log('hangar walked', await page.evaluate(() => { const G = window.__GAME__; return { room: G.tower.room, pos: G.player.position.toArray().map((v) => +v.toFixed(1)) }; }));
  await page.screenshot({ path: `${out}-hangar.png` });
}
if (errs.length) console.log('ERRORS', [...new Set(errs)].slice(0, 5));
await browser.close();

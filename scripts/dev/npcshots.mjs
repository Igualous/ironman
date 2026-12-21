// NPC look / animation screenshots (civilians per style, criminals per category, one per criminal animation state).
//   URL=http://localhost:5642/ OUT=/path node scripts/dev/npcshots.mjs
import { chromium } from '../../node_modules/playwright/index.mjs';
import fs from 'node:fs';
const URL = process.env.URL || 'http://localhost:5642/';
const OUT = process.env.OUT || '/tmp/npcshots';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 560 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join('|')));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 200)); });
await page.goto(URL + '?unlockall&quality=high');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.evaluate(async () => {
  const G = window.__GAME__, L = G.living, A = L.ctx.actors, w = G.world;
  L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false;
  const gm = await import('/src/world/events/crime/ground.js');
  const THREE = L.ctx.THREE;
  // an open, flat spot
  let best = null;
  for (let x = -200; x <= 200 && !best; x += 20) for (let z = -100; z <= 300 && !best; z += 20) { const o = gm.findOpenGround(w, x, z, 9, 1); if (o.moved === 0 && Math.abs(w.groundHeight(x, z) - w.groundHeight(x + 8, z)) < 0.3) best = { x, z }; }
  window.S = { G, L, A, w, THREE, spot: best, items: [], cam: new THREE.PerspectiveCamera(32, 1000 / 560, 0.1, 400) };
  G.player.position.set(best.x, w.groundHeight(best.x, best.z) + 30, best.z + 40);
  G.player.velocity.set(0, 0, 0);
  window.S.clear = () => { for (const a of window.S.items) { A.release(a); } window.S.items = []; };
  window.S.add = (a, i, n, o = {}) => { const x = best.x + (i - (n - 1) / 2) * (o.gap ?? 1.5), z = best.z + (o.z || 0); a.position.set(x, w.groundHeight(x, z) + 1.1, z); a.group.rotation.y = o.yaw ?? 0.3; a._tx = x; a._tz = z; a._pin = !o.free; window.S.items.push(a); return a; };
  window.S.step = (sec, dt = 0.05, cb) => { for (let t = 0; t < sec; t += dt) { cb?.(dt); G.player.velocity.set(0, 0, 0); G.player.health = 9999; L.update(dt); for (const a of window.S.items) if (a._pin) { a.position.x = a._tx; a.position.z = a._tz; a.position.y = w.groundHeight(a._tx, a._tz) + 1.1; } } };
  window.S.shot = (d = 6.5, h = 1.0, yaw = 0, fov = 32, lookAt = null) => {
    const c = window.S.cam; c.fov = fov; c.aspect = 1000 / 560; c.updateProjectionMatrix();
    const gx = best.x, gz = best.z, gy = w.groundHeight(gx, gz);
    c.position.set(gx + Math.sin(yaw) * d, gy + h + 0.4, gz - Math.cos(yaw) * d); c.lookAt(gx, gy + h, gz); c.updateMatrixWorld();
    G.renderer.render(G.scene, c);
    return G.renderer.domElement.toDataURL('image/png');
  };
});
const save = async (name, args) => { const d = await page.evaluate((a) => window.S.shot(...a), args || []); fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(d.split(',')[1], 'base64')); console.log('shot', name); };
const E = (f, a) => page.evaluate(f, a);
const CIV = [['worker', 0], ['office', 0], ['shop', 1], ['tech', 0], ['victim', 2], ['any', 1], ['any', 4], ['any', 9], ['any', 13], ['any', 18], ['any', 21], ['any', 25]];
for (let r = 0; r < 3; r++) {
  await E(([list]) => { const S = window.S; S.clear(); list.forEach(([st, n], i) => { const c = S.A.civilian({ style: st, n }); S.add(c, i, list.length, { gap: 1.25 }); }); S.step(0.6); }, [CIV.slice(r * 4, r * 4 + 4)]);
  await save(`npc-civ-row${r + 1}`, [5.6, 0.95, 0, 30]);
}
// civilians in reaction modes
await E(() => { const S = window.S; S.clear(); ['flee', 'hide', 'plead', 'wave', 'photo', 'cheer', 'hostage', 'watch'].forEach((m, i) => { const c = S.A.civilian({ style: 'any', n: i * 3 }); S.add(c, i, 8, { gap: 1.2 }); c.mode = m; }); S.step(1.0, 0.05, () => {}); });
await save('npc-civ-modes', [8, 0.9, 0, 30]);
// criminals by category
const KINDS = ['common', 'robber', 'merc', 'gang', 'security', 'tech', 'armored', 'specialist'];
for (let r = 0; r < 2; r++) {
  await E(([ks]) => { const S = window.S; S.clear(); ks.forEach((k, i) => { const t = S.A.thug({ look: k, tint: k === 'gang' ? 0x3fa0d8 : null, leader: false }); t.bhv = 'idle'; S.add(t, i, ks.length, { gap: 1.45 }); }); S.step(0.6); }, [KINDS.slice(r * 4, r * 4 + 4)]);
  await save(`npc-crim-row${r + 1}`, [5.6, 0.95, 0, 30]);
}
// each kind close up (criminal category sheet)
for (const k of KINDS) {
  await E(([k]) => { const S = window.S; S.clear(); const t = S.A.thug({ look: k, tint: k === 'gang' ? 0xd84a3a : null }); t.bhv = 'fight'; S.add(t, 0, 1, { yaw: 0.5 }); S.step(0.8); }, [k]);
  await save(`npc-crim-${k}`, [3.4, 0.9, 0, 34]);
}
// animation states, three bodies each
const STATES = {
  idle: (t) => { t.bhv = 'idle'; }, aim: (t) => { t.bhv = 'fight'; }, shoot: (t) => { t.bhv = 'fight'; },
  combat: (t) => { t.bhv = 'fight'; t.rig.S.role !== 'specialist' && (t.an.forceCombat = true); },
  dodge: (t) => { t.bhv = 'fight'; }, hit: (t) => { t.bhv = 'fight'; }, surrender: (t) => { t.bhv = 'surrender'; }, arrested: (t) => { t.bhv = 'arrested'; t.arrested = true; t.alive = false; },
  defeat: (t) => { t.bhv = 'fight'; }, hide: (t) => { t.bhv = 'hide'; }, call: (t) => { t.bhv = 'call'; },
};
for (const st of ['idle', 'walk', 'run', 'flee', 'aim', 'shoot', 'combat', 'dodge', 'hit', 'surrender', 'arrested', 'hide', 'defeat']) {
  await E(([st]) => {
    const S = window.S; S.clear();
    const ks = st === 'combat' ? ['specialist', 'specialist', 'specialist'] : ['merc', 'gang', 'robber'];
    const ts = ks.map((k, i) => { const t = S.A.thug({ look: k, tint: k === 'gang' ? 0xd84a3a : null }); S.add(t, i, 3, { gap: 1.7, yaw: 0.45, free: ['walk', 'run', 'flee'].includes(st) }); t.bhv = ['walk', 'run', 'flee'].includes(st) ? 'idle' : st === 'arrested' ? 'idle' : st === 'surrender' ? 'surrender' : st === 'hide' ? 'hide' : 'fight'; return t; });
    S._ts = ts; S._st = st;
    const mv = ['walk', 'run', 'flee'].includes(st) ? { walk: 1.6, run: 7, flee: 8.5 }[st] : 0;
    if (st === 'flee') ts.forEach((t) => { t.bhv = 'flee'; });
    if (st === 'arrested') ts.forEach((t) => { t.arrested = true; t.alive = false; t.bhv = 'arrested'; });
    S.step(0.5);
    // moving states: slide the actors along x (keeps them in frame by sliding back)
    let ph = 0;
    S.step(st === 'defeat' ? 0.1 : 0.7, 0.05, (dt) => { if (mv) { ph += dt; ts.forEach((t, i) => { const x0 = S.spot.x + (i - 1) * 1.7; t.position.z += Math.cos(0.45) * 0; t.position.x = x0 + ((ph * mv) % 4) - 2; }); } if (st === 'shoot') ts.forEach((t) => { t.shotT = 1; }); });
    if (st === 'shoot') { ts.forEach((t) => { t.shotT = 0.1; }); S.step(0.05); ts.forEach((t) => { t.shotT = 3; }); S.step(0.06); }
    if (st === 'dodge') { ts.forEach((t) => { t.an.dodge = 0.3; t.an.dside = 1; }); S.step(0.05); }
    if (st === 'hit') { ts.forEach((t) => { t.health -= 5; }); S.step(0.07); }
    if (st === 'defeat') { ts.forEach((t) => { t.alive = false; t.an.death = 0; }); S.step(0.55); }
  }, [st]);
  await save(`npc-state-${st}`, [5.8, 0.85, 0, 30]);
}
console.log(errs.length ? 'ERRORS: ' + [...new Set(errs)].slice(0, 6).join('\n') : 'no page errors');
await browser.close();

// Health units + ambulance-bay delivery test (src/city/health.js, crime/carry.js).
//   node scripts/dev/health.mjs [outDir]        (starts its own vite on PORT, default 5691, and kills it at the end)
// Checks: unit list / no overlap with buildings or streets, trapped rescue delivers ONLY inside the bay,
// the paramedic crew runs and returns to the pool, screenshots of two units + the crew.
import { chromium } from '../../node_modules/playwright/index.mjs';
import { spawn } from 'child_process';
import { mkdirSync } from 'fs';

const PORT = +(process.env.PORT || 5691);
const OUT = process.argv[2] || '/tmp/claude-1000/ironman-work/h1';
mkdirSync(OUT, { recursive: true });
let BASE = process.env.URL;
let vite = null;
if (!BASE) {
  vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { cwd: new URL('../../', import.meta.url).pathname, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('vite timeout')), 60000); vite.stdout.on('data', (d) => { if (/Local:/.test(String(d))) { clearTimeout(t); res(); } }); vite.on('exit', () => rej(new Error('vite exited'))); });
  BASE = `http://localhost:${PORT}/`;
}
const done = (code) => { try { if (vite) process.kill(-vite.pid, 'SIGTERM'); } catch { /* */ } process.exit(code); };

const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const E = (fn, arg) => page.evaluate(fn, arg);

try {
  await page.goto(BASE + '?unlockall&quality=high');
  await page.evaluate(() => localStorage.removeItem('ironman.living.v1'));
  await page.goto(BASE + '?unlockall&quality=high');
  await page.waitForSelector('#loadScreen.done', { timeout: 300000, state: 'attached' });
  await page.click('#modeFree'); await page.click('#launchBtn');
  await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 90000 });
  await E(async () => {
    const G = window.__GAME__, H = await import('/src/city/health.js');
    window.H = H;
    window.T = {
      G, L: G.living,
      tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
      step(sec, dt = 0.1) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; G.living.update(dt); } },
      clear() { const L = G.living; for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } L.events.splice(0); L.near.length = 0; for (const x of L.dying) x.ev.def.despawn?.(x.ev, L.ctx); L.dying.splice(0); },
    };
    G.living.spawner.next = 1e9; G.living.calls.next = 1e9; G.living.largeDir.enabled = false;
  });

  // ---- 1. units: list, overlap with buildings / streets
  const units = await E(() => window.H.healthUnits().map((u) => ({ id: u.id, name: u.name, type: u.type, district: u.district, x: Math.round(u.x), z: Math.round(u.z), bay: u.bay, verts: u.verts })));
  console.log(units.map((u) => `  #${u.id} ${u.name} | ${u.type} | ${u.district} | (${u.x},${u.z}) bay(${u.bay.x.toFixed(1)},${u.bay.z.toFixed(1)}) ~${Math.round(u.verts / 3)} tris`).join('\n'));
  ok(units.length >= 5 && units.length <= 14, `5+ health units registered`, `n=${units.length}`);
  ok(new Set(units.map((u) => u.type)).size >= 4, 'four variations present', [...new Set(units.map((u) => u.type))].join(', '));
  const ov = await E(() => {
    const { G } = window.T, W = G.world, out = [];
    for (const u of window.H.healthUnits()) {
      const b = W.layout.blocks.find((q) => u.bay.x >= q.x0 && u.bay.x <= q.x1 && u.bay.z >= q.z0 && u.bay.z <= q.z1);
      const inner = b && u.bay.x > b.x0 + b.sidewalk && u.bay.x < b.x1 - b.sidewalk && u.bay.z > b.z0 + b.sidewalk && u.bay.z < b.z1 - b.sidewalk;
      let solid = 0, road = 0;
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * 6.283, r = i % 2 ? 6 : 3, x = u.bay.x + Math.cos(a) * r, z = u.bay.z + Math.sin(a) * r;
        if (W.pointInSolid({ x, y: 1.5, z })) solid++;
        const bb = W.layout.blocks.find((q) => x >= q.x0 + q.sidewalk && x <= q.x1 - q.sidewalk && z >= q.z0 + q.sidewalk && z <= q.z1 - q.sidewalk);
        if (!bb) road++;
      }
      if (u.bay.x === 0 && u.bay.z === 0) solid = 99;
      // no building collider inside the 6 m ring at flying height 1-4 m
      out.push({ name: u.name, block: b ? b.zone : 'none', inner: !!inner, solid, road });
    }
    return out;
  });
  for (const o of ov) ok(o.inner && o.solid === 0 && o.road === 0, `bay of ${o.name} clear of buildings/streets`, JSON.stringify(o));
  const poiOnly = await E(() => window.H.healthUnits().filter((u) => u.key !== 'hospital').every((u) => window.T.G.world.layout.blocks.some((b) => b.zone === 'poi' && b.poi?.name === u.name)));
  ok(poiOnly, 'new units each own an exclusive POI block (no overlap with other lots)');

  // ---- 2. rescue delivery: trapped event, delivery only in the bay
  const near = units.find((u) => u.type === 'Urgent Care') || units[0];
  const r = await E(async (uid) => {
    const { G, L } = window.T, H = window.H, U0 = H.healthUnits()[uid], out = {}; let U = U0;
    window.T.clear(); window.T.tp(U.x + 90, 140, U.z + 90); window.T.step(1);
    const ev = L.force('trapped', null, { v: 'collapse', n: 2 });
    const base = ev.pos, A = ev.data.anchor;
    window.T.tp(base.x + 40, (A ? A.y : base.y) + 5, base.z + 40); window.T.step(1.5);
    window.T.tp(base.x + 8, (A ? A.y : base.y) + 3, base.z + 8); window.T.step(1.2);
    if (ev.ent.obs) { ev.ent.obs.takeDamage(1e4, ev.ent.obs.position.clone()); window.T.step(0.6); }
    out.bayZone = !!ev.ent.zone?.bay; out.zoneName = ev.ent.zone?.bay?.name; out.d = Math.round(Math.hypot(ev.pos.x - U.x, ev.pos.z - U.z));
    U = ev.ent.zone.bay; out.unit = U.id;
    const Z = ev.ent.zone, vs = ev.ent.vict.filter((c) => !c.bystander);
    // lift the first victim
    const c0 = vs[0]; window.T.tp(c0.position.x + 1, c0.position.y + 0.5, c0.position.z + 1); window.T.step(2.6);
    out.lifted = !!ev.ent.carrying;
    // 1) against the hospital wall, outside the bay: must NOT deliver
    const nx = U.bay.normal.x, nz = U.bay.normal.z;
    window.T.tp(U.bay.x - nx * 7.5, 1.5, U.bay.z - nz * 7.5); window.T.step(0.6);
    out.wallDelivered = c0.delivered; out.stillCarrying = !!ev.ent.carrying;
    // 2) above the bay, high: must NOT deliver
    window.T.tp(U.bay.x, 40, U.bay.z); window.T.step(0.6);
    out.highDelivered = c0.delivered;
    // 3) just outside the ring on the street side
    window.T.tp(U.bay.x + nx * 14, 1.5, U.bay.z + nz * 14); window.T.step(0.6);
    out.farDelivered = c0.delivered;
    // 4) inside the bay: delivers
    window.T.tp(U.bay.x, U.bay.y + 1.5, U.bay.z); window.T.step(0.5);
    out.bayDelivered = c0.delivered; out.crew = H.crewBusy(); out.saved = ev.data.saved;
    return out;
  }, near.id);
  ok(r.bayZone, 'trapped zone is the ambulance bay', JSON.stringify(r));
  ok(r.lifted, 'victim lifted');
  ok(r.stillCarrying && !r.wallDelivered, 'touching the building wall outside the bay does NOT deliver');
  ok(!r.highDelivered && !r.farDelivered, 'too high / outside the ring does NOT deliver');
  ok(r.bayDelivered && r.saved === 1, 'inside the bay delivers + counts as saved');
  ok(r.crew, 'paramedic crew started');
  // crew mid-way screenshot (stretcher + medics at the bay), then run to the end
  const cam = (u, back, up, side = 0) => E(({ u, back, up, side }) => {
    const { G } = window.T, nx = u.bay.normal.x, nz = u.bay.normal.z;
    const px = u.bay.x + nx * back + nz * side, pz = u.bay.z + nz * back - nx * side;
    window.T.tp(px, up, pz);
    const dx = u.bay.x - px, dz = u.bay.z - pz; G.player.yaw = Math.atan2(-dx, -dz); G.player.pitch = -Math.atan2(up - 2, Math.hypot(dx, dz)) * -1;
  }, { u, back, up, side });
  // crew screenshot on a fresh delivery at the medical centre: medics + stretcher with the patient at the bay
  const U1 = units.find((u) => u.type === 'Medical Center') || near;
  await E((id) => { const L = window.T.L, u = window.H.healthUnits()[id]; window.T.clear(); window.H.crewStep(100); const v = L.actors.civilian(); window.H.crewDeliver(L.ctx, u, v); window.H.crewStep(2.3); }, U1.id);
  await cam(U1, 9, 4, 4); await page.waitForTimeout(250);
  await page.screenshot({ path: `${OUT}/crew_${U1.id}.png` });
  await E(() => window.H.crewStep(60));
  const fin = await E(() => { window.T.step(0.3); return { busy: window.H.crewBusy(), actors: window.T.G.living.actors.all.size }; });
  ok(!fin.busy, 'crew finished and returned to the pool', JSON.stringify(fin));
  // second delivery reuses the pool (no new actors)
  const reuse = await E(() => {
    const { G, L } = window.T, A = L.actors, n0 = A.all.size, U = window.H.healthUnits()[0];
    const v = A.civilian(); const n1 = A.all.size;
    window.H.crewDeliver(L.ctx, U, v); window.H.crewStep(100); window.H.crewDeliver(L.ctx, U, v); window.H.crewStep(100);
    return { grew: A.all.size - n1, n0, n1 };
  });
  ok(reuse.grew === 0, 'crew/stretcher pool is reused (no new actors on repeat deliveries)', JSON.stringify(reuse));
  // rescue completes
  await E(async () => { window.T.clear(); });

  // ---- 3. screenshots of two units (front view + bay)
  const shots = [units.find((u) => u.type === 'Health Post'), units.find((u) => u.type === 'Medical Center'), units.find((u) => u.type === 'Hospital')].filter(Boolean);
  for (const u of shots) {
    const uu = await E((id) => { const x = window.H.healthUnits()[id]; return { name: x.name, bay: x.bay, x: x.x, z: x.z, front: x.front }; }, u.id);
    await E(({ x, z }) => { window.T.tp(x, 30, z); window.T.step(1.5); }, uu);
    await cam(uu, 40, 14, 20); await E(() => window.T.step(0.5)); await page.waitForTimeout(3500);
    await page.screenshot({ path: `${OUT}/unit_${u.id}_front.png` });
    await cam(uu, 14, 8, 5); await E(() => window.T.step(0.5)); await page.waitForTimeout(2000);
    await page.screenshot({ path: `${OUT}/unit_${u.id}_bay.png` });
  }
  // draw-call / triangle snapshot next to a unit
  const info = await E(async () => { const i = window.T.G.renderer.info; i.autoReset = false; i.reset(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const o = { calls: i.render.calls, tris: i.render.triangles }; i.autoReset = true; return o; });
  console.log('render info at the last unit:', JSON.stringify(info));
  console.log('screenshots in', OUT);
} catch (e) {
  ok(false, 'script crashed', String(e.stack || e).slice(0, 600));
}
console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
done(fails ? 1 : 0);

// Player↔car collision + driver AI probe (Free Roam).
//   [PORT=5701] node scripts/dev/traffic.mjs      (starts its own vite on a free port unless URL is given)
//   DIST=/path/to/build serves a `vite build --outDir` snapshot instead (immune to HMR reloads while others edit src/)
//   FAST=1 skips the 60 s integrity run and the perf A/B
// a: player stands in the lane, car at 12 m/s → stops ≥1.5 m short, brake>0.5, decel ≤ 9
// b: player leaves → car resumes · c: walking into a car side → penetration ≤ 0.1 m
// d: flying 30 m/s into a car → damage, bounded Δv, no launch · e: persistent obstacle → controlled lane change
//    (free lane) / waits (occupied) · f: nothing inside buildings / other cars after a 60 s run · g: perf A/B
import { chromium } from '../../node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
const PORT = process.env.PORT || '5701';
let URL = process.env.URL, vite = null;
if (!URL) {
  vite = spawn('npx', process.env.DIST ? ['vite', 'preview', '--outDir', process.env.DIST, '--port', PORT, '--strictPort'] : ['vite', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: false });
  URL = `http://localhost:${PORT}/`;
  for (let i = 0; i < 60; i++) { try { await fetch(URL); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
}
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
let code = 0;
try {
  await page.goto(URL + '?unlockall&quality=high');
  await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
  await page.click('#modeFree'); await page.click('#launchBtn');
  await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  const R = await page.evaluate(async (FAST) => {
    const G = window.__GAME__, T = G.traffic, P = G.player, W = G.world;
    const gm = await import('/src/world/events/crime/ground.js');
    P.def.stats.maxHealth = 1e7; P.health = 1e7;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const sleep = async (s) => { const t0 = performance.now(); while (performance.now() - t0 < s * 1000) await frame(); };
    const out = {}; const ok = (k, pass, info) => { out[k] = { pass: !!pass, ...info }; };
    // a long straight multi-lane segment with room, away from the origin crowd
    const segs = W.layout.segments.filter((s) => s.length > 260 && s.road.lanes >= 2 && s.road.type !== 'mega');
    segs.sort((a, b) => Math.hypot(a.x ?? a.z, 0) - Math.hypot(b.x ?? b.z, 0));
    const empty = (seg) => { for (const v of T.vehicles) if (v.seg === seg) return false; return true; };
    const hold = (v) => { v.vmax = 1e9; };
    const far = segs[segs.length - 1];
    const origSetD = T.setDensity, setD = T.setDensity.bind(T); T.setDensity = () => {};   // the quality governor must not undo the hand-set density
    const origRetune = T._retune; T._retune = () => {};   // keep the hand-set density
    // each scenario re-seats the single test car; density is cut to 1 so nothing else wanders onto the lane
    const scene = (seg, dir, k, prog, speed) => {
      setD(1);
      const v = T.vehicles[0];
      T._enterSegment(v, seg, dir, prog, k);
      v.x = P.position.x; v.z = P.position.z;   // stale pose would make the recycler move it away
      v.v = speed; v.vmax = 13; v.mode = 'lane'; v.hp = v.maxHp; v.dmg = 0; v.destroyed = false; v.hurt = null; T.hurt.delete(v);
      return v;
    };
    const park = () => {};
    const place = (v, ahead, lat = 0, y = null) => {
      const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
      const x = v.x + fx * ahead + fz * -lat, z = v.z + fz * ahead + fx * lat;
      P.position.set(x, y ?? W.groundHeight(x, z), z); P.velocity.set(0, 0, 0); P.grounded = y === null;
    };
    const seg = segs.find((s) => s.road.lanes >= 2) || segs[0];
    const dir = 1;
    const L = seg.length;
    const goNear = async () => {
      const mx = seg.axis === 'ns' ? seg.x : (seg.s0 + seg.s1) / 2, mz = seg.axis === 'ns' ? (seg.s0 + seg.s1) / 2 : seg.z;
      P.position.set(mx, W.groundHeight(mx, mz), mz); P.grounded = true; P.velocity.set(0, 0, 0);
      await frame(); await frame();
    };
    // ---------------- a + b
    await goNear();
    let v = scene(seg, dir, 0, 12, 12);
    await frame(); await frame();
    place(v, 70);
    const aLog = { minGap: 1e9, maxBrake: 0, maxDec: 0, stopped: false, t: 0, pen: 0 };
    let t0 = performance.now(), still = 0;
    const gapOf = () => { const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw); const a = (P.position.x - v.x) * fx + (P.position.z - v.z) * fz; return a - v.len / 2 - 0.7; };
    while (performance.now() - t0 < 14000) {
      await frame();
      if (v.mode !== 'lane') break;
      if (P.position.y > W.groundHeight(P.position.x, P.position.z) + 0.3) P.position.y = W.groundHeight(P.position.x, P.position.z);
      P.velocity.set(0, 0, 0);
      aLog.minGap = Math.min(aLog.minGap, gapOf());
      if (v.v > 0.2) aLog.maxBrake = Math.max(aLog.maxBrake, v.brake);
      aLog.maxDec = Math.max(aLog.maxDec, v.lastDec || 0);
      if (v.v < 0.05) { if (++still > 30) { aLog.stopped = true; break; } } else still = 0;
    }
    aLog.finalGap = +gapOf().toFixed(2); aLog.hp = v.hp;
    ok('a_stop', aLog.stopped && aLog.finalGap >= 1.5 && aLog.maxBrake > 0.5 && aLog.maxDec <= 9.01 && v.hp === v.maxHp,
      { gap: +aLog.finalGap.toFixed(2), minGap: +aLog.minGap.toFixed(2), maxBrake: +aLog.maxBrake.toFixed(2), maxDec: +aLog.maxDec.toFixed(2) });
    // b: step aside → resumes
    place(v, 70, 14, null);
    P.position.set(v.x + 40, W.groundHeight(v.x + 40, v.z), v.z + 40);
    t0 = performance.now(); let vmax = 0;
    while (performance.now() - t0 < 8000) { await frame(); vmax = Math.max(vmax, v.v); if (v.v > 5) break; }
    ok('b_resume', vmax > 5, { vmax: +vmax.toFixed(2) });
    // ---------------- c: walking into the side of a parked car
    setD(150);   // brings the parked cars back (density thins them with the same ratio)
    await frame();
    const clear = (c) => {
      const fx = Math.cos(c.yaw), fz = -Math.sin(c.yaw);
      for (const o of T.all) { if (o === c) continue; for (let t = 0; t <= 30; t += 2) if (Math.hypot(o.x - (c.x + fx * t), o.z - (c.z + fz * t)) < 3.8 + (t < 3 ? 0 : 0)) return false; }
      for (let t = 2; t <= 30; t += 2) if (W.pointInSolid?.({ x: c.x + fx * t, y: 1, z: c.z + fz * t, isVector3: true })) return false;
      return true;
    };
    let pk = T.parked.find((c) => (c.type === 'sedan' || c.type === 'suv') && clear(c)) || T.parked[0];
    const cs = Math.cos(pk.yaw), sn = Math.sin(pk.yaw);
    const sideX = cs, sideZ = -sn;   // car-right
    P.position.set(pk.x + sideX * 4, W.groundHeight(pk.x, pk.z), pk.z + sideZ * 4); P.grounded = true;
    let maxPen = 0, minD = 1e9;
    const R0 = 0.7 * Math.min(P.def.stats.scale, 1.45);
    for (let i = 0; i < 150; i++) {
      P.velocity.set(-sideX * 7, 0, -sideZ * 7);
      await frame();
      const ox = P.position.x - pk.x, oz = P.position.z - pk.z;
      const lx = ox * cs - oz * sn, lz = ox * sn + oz * cs;
      const cx = Math.max(-pk.w / 2, Math.min(pk.w / 2, lx)), cz = Math.max(-pk.len / 2, Math.min(pk.len / 2, lz));
      const d = Math.hypot(lx - cx, lz - cz);
      minD = Math.min(minD, d);
      maxPen = Math.max(maxPen, R0 - d);
    }
    ok('c_walk_block', maxPen <= 0.1 && minD > 0.1, { maxPen: +maxPen.toFixed(3), minDist: +minD.toFixed(2) });
    // c2: hop on the bonnet/roof: land from above on a car
    P.velocity.set(0, 0, 0);
    P.position.set(pk.x, pk.y + pk.h + 1.5, pk.z); P.grounded = false; P.jumping = true;
    await sleep(1.2);
    ok('c2_stand_on_roof', Math.abs(P.position.y - (pk.y + pk.h)) < 0.3 && P.grounded, { y: +P.position.y.toFixed(2), roof: +(pk.y + pk.h).toFixed(2), grounded: P.grounded });
    // ---------------- d: flying 30 m/s into a parked car
    pk = T.parked.find((c) => c !== pk && (c.type === 'sedan' || c.type === 'suv') && c.dmg === 0 && clear(c)) || T.parked[3];
    pk.hp = pk.maxHp; pk.dmg = 0; pk.mode = 'parked';
    const fwd = { x: Math.cos(pk.yaw), z: -Math.sin(pk.yaw) };   // approach the side
    P.position.set(pk.x + fwd.x * 24, pk.y + 0.6, pk.z + fwd.z * 24); P.grounded = false; P.jumping = false;
    const hp0 = pk.hp; let dvMax = 0, vyMax = 0, hit = false; const cnt0 = P.collisionState.count;
    for (let i = 0; i < 90; i++) {
      if (!hit) P.velocity.set(-fwd.x * 30, 0, -fwd.z * 30);
      await frame();
      if (pk.mode === 'phys') { hit = true; dvMax = Math.max(dvMax, Math.hypot(pk.vx, pk.vz)); vyMax = Math.max(vyMax, pk.vy); }
      if (P.collisionState.count > cnt0) hit = true;
    }
    ok('d_fly_hit', hit && pk.hp < hp0 && dvMax < 15.5 && vyMax < 4, { dmg: +(hp0 - pk.hp).toFixed(1), dvMax: +dvMax.toFixed(1), vyMax: +vyMax.toFixed(1), mode: pk.mode, stagger: P.collisionState.count - cnt0 });
    // ---------------- e: persistent obstacle → lane change
    const lanesN = seg.road.lanes;
    const runE = async (occupied) => {
      // camera must be close to the segment or the car is recycled out from under the test
      const mx = seg.axis === 'ns' ? seg.x : (seg.s0 + seg.s1) / 2, mz = seg.axis === 'ns' ? (seg.s0 + seg.s1) / 2 : seg.z;
      P.position.set(mx, W.groundHeight(mx, mz), mz); P.grounded = true; P.velocity.set(0, 0, 0);
      await frame(); await frame();
      v = scene(seg, dir, 0, 12, 10);
      const kc = v.k;   // heavy types insist on the kerb lane
      await frame(); await frame();
      const blockers = [];
      place(v, 75);
      const px = P.position.x, pz = P.position.z, py = P.position.y;
      if (occupied) {
        setD(lanesN); T._applyN(lanesN, true);
        for (let k = 0, bi = 1; k < lanesN; k++) if (k !== kc) {
          const b = T.vehicles[bi++];
          T._enterSegment(b, seg, dir, 75 + 12 - 5.8 - v.len / 2, k); b.x = P.position.x; b.z = P.position.z; b.vmax = 0; b.v = 0; b.mode = 'lane'; blockers.push(b);
        }
      }
      const log = { k0: v.k, changed: false, sigBefore: false, maxStep: 0, passed: false, minOff: 0, maxOff: 0, waited: 0, hits: 0 };
      let prevOff = null; const t1 = performance.now();
      while (performance.now() - t1 < (occupied ? 16000 : 22000)) {
        P.position.set(px, py, pz); P.velocity.set(0, 0, 0);
        await frame();
        if (v.mode !== 'lane') break;
        if (occupied) for (const b of blockers) { b.v = 0; b.vmax = 0; }
        if (!log.changed && v.turnSig !== 0) log.sigBefore = true;
        if (v.k !== log.k0) log.changed = true;
        const latNow = seg.axis === 'ns' ? v.x : v.z;   // physical lateral position: must glide, never jump
        if (prevOff !== null && (log.changed || v.lcT > 0)) log.maxStep = Math.max(log.maxStep, Math.abs(latNow - prevOff)); prevOff = latNow;
        log.minOff = Math.min(log.minOff, v.off); log.maxOff = Math.max(log.maxOff, v.off);
        const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
        if ((px - v.x) * fx + (pz - v.z) * fz < -3) { log.passed = true; break; }
        if (v.hp < v.maxHp) log.hits++;
      }
      log.finalK = v.k; log.t = +((performance.now() - t1) / 1000).toFixed(1);
      return log;
    };
    const free = await runE(false);
    ok('e_lane_change_free', free.changed && free.sigBefore && free.maxStep < 0.4 && free.passed && free.hits === 0, free);
    const busy = await runE(true);
    ok('e_waits_when_busy', !busy.changed && busy.finalK === busy.k0 && !busy.passed && busy.hits === 0, busy);
    // ---------------- f: 60 s run, nobody inside buildings / other cars
    if (FAST) return out;
    T._retune = origRetune; T.setDensity = origSetD; setD(T.quality.p.cars);
    P.grounded = false; P.jumping = false;
    const sx = 0, sz = 0;
    const t2 = performance.now(), sim0 = T.signals.time;
    while (performance.now() - t2 < 60000) { P.position.set(sx, W.groundHeight(sx, sz) + 60, sz); P.velocity.set(0, 0, 0); await frame(); }
    let carIn = 0, pairs = 0, n = 0;
    const lanes = [];
    for (const c of T.vehicles) if (c.mode === 'lane' || c.mode === 'turn') { n++; if (gm.isInsideBuilding(W, c.x, c.z, 1.0)) carIn++; if (c.mode === 'lane') lanes.push(c); }
    const lat = (c) => (c.seg.axis === 'ns' ? c.x : c.z), ovl = [];
    // physical overlap: same segment + direction, within a body width laterally (a car mid lane-change counts where it IS)
    for (let i = 0; i < lanes.length; i++) for (let j = i + 1; j < lanes.length; j++) { const a = lanes[i], b = lanes[j]; if (a.seg === b.seg && a.dir === b.dir && Math.abs(lat(a) - lat(b)) < 1.5 && Math.abs(a.s - b.s) < (a.len + b.len) / 2 - 0.3) { pairs++; ovl.push([a.type, b.type, a.k, b.k, +a.off.toFixed(2), +b.off.toFixed(2), +a.s.toFixed(1), +b.s.toFixed(1), a.lcT > 0, b.lcT > 0]); } }
    // queue-end overlaps at intersections exist with the driver AI switched off too (~20-40 transient pairs / 30 s) — tolerate ≤2 %
    ok('f_integrity', carIn === 0 && pairs <= Math.ceil(n * 0.02), { cars: n, inBuilding: carIn, overlaps: pairs, ovl, simSeconds: +(T.signals.time - sim0).toFixed(0) });
    // ---------------- g: A/B cost of the new logic
    P.position.set(85.5, W.groundHeight(85.5, 262), 262); P.grounded = true; P.velocity.set(0, 0, 0);
    const samp = async () => { await sleep(0.5); const ft = []; let last = performance.now(); for (let i = 0; i < 150; i++) { await frame(); const t = performance.now(); ft.push(t - last); last = t; } ft.sort((a, b) => a - b); return +ft[75].toFixed(2); };
    const per = T._perceive, col = P._collideVehicles, lc = T._laneChange;
    const on1 = await samp();
    T._perceive = () => Infinity; P._collideVehicles = function () { this._cars.length = 0; }; T._laneChange = () => {};
    const off1 = await samp();
    T._perceive = per; P._collideVehicles = col; T._laneChange = lc;
    const on2 = await samp();
    out.perfAB = { on_ms: [on1, on2], off_ms: [off1] };
    return out;
  }, !!process.env.FAST);
  console.log(JSON.stringify(R, null, 1));
  const fails = Object.entries(R).filter(([k, x]) => x && x.pass === false).map(([k]) => k);
  console.log('PAGEERRORS', errs.length ? errs.slice(0, 5) : 'none');
  console.log(fails.length ? 'FAIL: ' + fails.join(',') : 'ALL PASS');
  if (fails.length || errs.length) code = 1;
} catch (e) { console.log('ERROR', e.message); code = 1; }
await browser.close();
if (vite) vite.kill();
process.exit(code);

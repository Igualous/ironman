// perf_stream.mjs — chunk-streaming A/B harness (frametime + generation cost on a fixed flight).
//   PERF_URL=http://localhost:5685/ RUNS=3 FLAGS='?nowasm' LABEL=after node scripts/dev/perf_stream.mjs
// Env: PERF_URL (dev server, window.__GAME__ is DEV-only), FLAGS (query string appended; e.g.
//   '?nowasm', '?noworker', '?legacygeo'), RUNS (default 3), FRAMES (default 900), STEP (m/frame, 3),
//   ALT (30), NORENDER=1 (stub composer.render: frame time = game CPU + streaming only, no SwiftShader noise), VW/VH (viewport, 320x180), SHOT (png path for a still of a fixed view taken before the flight), TIMEOUT_S (420).
// The flight is a fixed polyline sampled by frame count (not wall time) so every run streams the same
// cells in the same order. Reported per run: rAF frame time p50/p95/p99/max, CityStreamer.update
// ms/frame (p95/max), the largest single cell build (_build) and DetailBuilder.build() ms, JS heap.
// Absolute fps is meaningless under SwiftShader; compare the CPU ms columns and relative p99.
import { chromium } from 'playwright';
const URL = (process.env.PERF_URL || 'http://localhost:5685/');
const FLAGS = process.env.FLAGS || '';
const RUNS = +(process.env.RUNS || 3), FRAMES = +(process.env.FRAMES || 900);
const STEP = +(process.env.STEP || 3), ALT = +(process.env.ALT || 30);
const TIMEOUT = +(process.env.TIMEOUT_S || 420) * 1000;
const LABEL = process.env.LABEL || 'run';
const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;
const f1 = (x) => x.toFixed(1);

async function once(i) {
  const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
  const timer = setTimeout(() => { console.error('TIMEOUT'); browser.close().catch(() => {}); }, TIMEOUT);
  try {
    const page = await browser.newPage({ viewport: { width: +(process.env.VW || 320), height: +(process.env.VH || 180) } });
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    page.on('console', (m) => { if (/wasm|worker|geo/i.test(m.text()) && m.type() !== 'debug') console.log('  [page]', m.text().slice(0, 200)); });
    await page.goto(URL + (FLAGS || '?') + (FLAGS.includes('?') ? '&' : '') + 'unlockall');
    await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
    await page.evaluate(() => { document.getElementById('modeFree').click(); document.getElementById('launchBtn').click(); });
    await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 90000 });
    await page.waitForTimeout(1500);
    if (process.env.SHOT && i === 0) {
      await page.evaluate(async () => {
        const G = window.__GAME__; G.player.position.set(85.5, 40, 262); G.player.velocity.set(0, 0, 0); G.world.buildings.stream.prime(G.player.position);
        await new Promise((r) => setTimeout(r, 2500));
      });
      await page.addStyleTag({ content: '#hud,#hudRoot,.hud,#missionPanel,#abilityBar{display:none!important}' });
      await page.waitForTimeout(500);
      await page.screenshot({ path: process.env.SHOT });
    }
    const r = await page.evaluate(async ({ FRAMES, STEP, ALT, NORENDER }) => {
      const G = window.__GAME__, S = G.world.buildings.stream;
      if (NORENDER) G.composer.render = () => {};
      const geo = await import('/src/city/geobuf.js');
      const rec = { upd: [], bld: [], dbuild: [], ft: [], fn: [], fl: [], ex: [] };
      const wrap = (o, k, sink, name) => { const f = o[k]; o[k] = function (...a) { const t = performance.now(); const r = f.apply(this, a); const d = performance.now() - t; if (d > 0.05) sink.push(d); return r; }; };
      wrap(S, 'update', rec.upd); wrap(S, '_build', rec.bld); wrap(S, '_flush', rec.fl); wrap(S, '_expandAsync', rec.ex);
      for (const c of S.cells.values()) c.fns = c.fns.map((f) => function (...a) { const t = performance.now(); const r = f.apply(this, a); rec.fn.push(performance.now() - t); return r; });
      wrap(geo.DetailBuilder.prototype, 'build', rec.dbuild);
      // fixed polyline through the city (x,z), sampled by frame index
      const W = [[-420, -520], [-420, 420], [0, 520], [420, 0], [380, -480], [0, -300], [-200, 100]];
      const len = []; let tot = 0;
      for (let k = 1; k < W.length; k++) { const l = Math.hypot(W[k][0] - W[k - 1][0], W[k][1] - W[k - 1][1]); len.push(l); tot += l; }
      const at = (s) => { s = s % tot; for (let k = 0; k < len.length; k++) { if (s <= len[k]) { const t = s / len[k]; return [W[k][0] + (W[k + 1][0] - W[k][0]) * t, W[k][1] + (W[k + 1][1] - W[k][1]) * t]; } s -= len[k]; } return W[0]; };
      const p0 = at(0); G.player.position.set(p0[0], ALT, p0[1]); G.player.velocity.set(0, 0, 0);
      S.prime(G.player.position);
      for (let k = 0; k < 120; k++) await new Promise((r) => requestAnimationFrame(r));   // settle
      rec.upd.length = rec.bld.length = rec.dbuild.length = rec.fn.length = rec.fl.length = rec.ex.length = 0;
      const gc = window.gc; gc?.(); const heap0 = performance.memory.usedJSHeapSize;
      const builtBefore = S.loaded;
      let last = performance.now(), n = 0, heapMax = 0;
      await new Promise((res) => {
        const f = (t) => {
          rec.ft.push(t - last); last = t;
          const p = at(n * STEP); G.player.position.set(p[0], ALT, p[1]); G.player.velocity.set(0, 0, 0);
          heapMax = Math.max(heapMax, performance.memory.usedJSHeapSize);
          if (++n < FRAMES) requestAnimationFrame(f); else res();
        };
        requestAnimationFrame(f);
      });
      gc?.(); const heap1 = performance.memory.usedJSHeapSize;
      const info = G.renderer.info.memory;
      return { ...rec, heap0, heap1, heapMax, loaded: S.loaded, built: S.loaded - builtBefore, queue: S.queue.length, geoms: info.geometries };
    }, { FRAMES, STEP, ALT, NORENDER: !!process.env.NORENDER });
    const s = (a) => a.slice().sort((x, y) => x - y);
    const fn = s(r.fn), fl = s(r.fl), ex = s(r.ex); if (process.env.TOPFN) console.log("topfn", fn.slice(-15).map(f1).join(" "), "n>0.5:", fn.filter((x) => x > 0.5).length, "sum>0.5:", f1(fn.filter((x) => x > 0.5).reduce((a, b) => a + b, 0)), "sum", f1(fn.reduce((a, b) => a + b, 0)));
    const ft = s(r.ft), upd = s(r.upd), bld = s(r.bld), db = s(r.dbuild);
    const out = {
      p50: pct(ft, .5), p95: pct(ft, .95), p99: pct(ft, .99), max: ft[ft.length - 1],
      updP95: pct(upd, .95), updP99: pct(upd, .99), fnMax: fn[fn.length - 1] || 0, fnP95: pct(fn, .95), nFn: fn.length, flMax: fl[fl.length - 1] || 0, exMax: ex[ex.length - 1] || 0, exSum: ex.reduce((a, b) => a + b, 0), updMax: upd[upd.length - 1] || 0, updSum: upd.reduce((a, b) => a + b, 0),
      bldMax: bld[bld.length - 1] || 0, bldSum: bld.reduce((a, b) => a + b, 0), nBld: bld.length,
      dbMax: db[db.length - 1] || 0, dbSum: db.reduce((a, b) => a + b, 0),
      heapMB: r.heap1 / 1048576, heapMaxMB: r.heapMax / 1048576, geoms: r.geoms, queue: r.queue,
    };
    console.log(`${LABEL}#${i} ft p50 ${f1(out.p50)} p95 ${f1(out.p95)} p99 ${f1(out.p99)} max ${f1(out.max)} | stream.update p95 ${f1(out.updP95)} p99 ${f1(out.updP99)} max ${f1(out.updMax)} sum ${f1(out.updSum)} | unitfn max ${f1(out.fnMax)} p95 ${f1(out.fnP95)} n ${out.nFn} | _flush max ${f1(out.flMax)} | expandAsync max ${f1(out.exMax)} sum ${f1(out.exSum)} | _build max ${f1(out.bldMax)} sum ${f1(out.bldSum)} n ${out.nBld} | Detail.build max ${f1(out.dbMax)} sum ${f1(out.dbSum)} | heap ${f1(out.heapMB)}MB (peak ${f1(out.heapMaxMB)}) geoms ${out.geoms} queue ${out.queue}`);
    return out;
  } finally { clearTimeout(timer); await browser.close().catch(() => {}); }
}
const all = [];
for (let i = 0; i < RUNS; i++) { try { all.push(await once(i)); } catch (e) { console.log('RUN FAIL', e.message); } }
if (all.length) {
  const med = (k) => { const a = all.map((o) => o[k]).sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
  console.log(`${LABEL} MEDIAN of ${all.length}: ft p50 ${f1(med('p50'))} p95 ${f1(med('p95'))} p99 ${f1(med('p99'))} max ${f1(med('max'))} | upd p95 ${f1(med('updP95'))} p99 ${f1(med('updP99'))} max ${f1(med('updMax'))} sum ${f1(med('updSum'))} | _build max ${f1(med('bldMax'))} sum ${f1(med('bldSum'))} | Detail.build max ${f1(med('dbMax'))} | heap ${f1(med('heapMB'))}MB`);
}

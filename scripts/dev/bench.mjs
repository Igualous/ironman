// ---------------------------------------------------------------------------
// bench.mjs — deterministic performance + visual regression harness.
//
// Every run opens fresh headless Chrome pages (real GPU through ANGLE/Vulkan),
// makes the game deterministic and walks a fixed list of scenes. Per scene it
// records frame-time p50/p95, CPU time of the frame callback, GPU time
// (EXT_disjoint_timer_query_webgl2), renderer.info (draw calls, triangles,
// programs, geometries, textures) and the ms spent in each subsystem, and it
// takes a screenshot that is compared pixel by pixel against a baseline
// (% of pixels changed, PSNR, SSIM, plus a diff image).
//
// How it stays deterministic (and robust to the city being rewritten):
//   * Math.random is seeded; performance.now is a virtual clock that advances
//     exactly 1/60 s per game frame, so the simulation (traffic, crowd,
//     weather, time of day, Leviathan AI…) is identical on every run.
//   * requestAnimationFrame is intercepted: the harness steps the game loop
//     itself. Warm-up/screenshot frames are stepped synchronously; measured
//     frames are pumped by the real rAF (frame times are real wall time, the
//     game still sees a fixed dt, so adaptive resolution never kicks in).
//   * Scenes are camera poses (player position/yaw/pitch, time, weather), not
//     references to specific objects. The player is held at the pose and kept
//     at full health; JARVIS text (real-time setTimeout) is hidden in shots.
//   * Scenes run in a fixed order inside one page per repetition, so their
//     simulation history is fixed too. Each repetition is a new browser
//     (relaunched on a crash); screenshots are diffed in a separate one.
//
// Requirements: a server with the DEV build (window.__GAME__ is DEV-only).
// Other sessions editing the repo reload a Vite dev server mid-run, so bench
// a frozen copy instead:
//   rsync -a --exclude node_modules --exclude dist --exclude .git ./ $SNAP/
//   ln -s $PWD/node_modules $SNAP/node_modules
//   (cd $SNAP && NODE_ENV=development npx vite build --mode development --outDir $SNAP-dist \
//     && npx vite preview --outDir $SNAP-dist --port 5311 --strictPort &)
// For an A/B of a change, build two snapshots (before / after) on two ports.
//
// Usage (from the repo root, so playwright resolves):
//   node scripts/dev/bench.mjs save <name>       [opts]   run + store as baseline <name>
//   node scripts/dev/bench.mjs compare <name>    [opts]   run + compare against baseline <name>
//   node scripts/dev/bench.mjs diff <runA> <runB>         compare two stored runs (no browser run)
//   node scripts/dev/bench.mjs merge <name> <run1> <run2>…  pool reps of several runs of one build
//     (busy machine: interleave `save a1 --reps 1`, `save b1 --reps 1`, `save b2`, `save a2`…
//      on two servers, merge each side, then `diff A B` — load drift hits both sides equally)
// Options:
//   --url <url>       game URL (default $BENCH_URL or http://localhost:5311/)
//   --dir <dir>       where runs live (default $BENCH_DIR or <os tmp>/ironman-bench)
//   --out <name>      name of this run for `compare` (default <name>-cmp-<timestamp>)
//   --reps <n>        repetitions, each in a new page (default 5)
//   --scenes a,b,…    subset of scenes (default all; order is always the built-in one)
//   --frames <n>      measured frames per scene (default 180; compare reuses the
//                     baseline's frames/warm/quality/size — they change the images)
//   --warm <n>        warm-up frames stepped before the shot (default 120)
//   --quality <key>   preset forced through localStorage (default high)
//   --size WxH        viewport (default 1280x720)
// Output: <dir>/<run>/summary.json, summary.txt, shots/<scene>.png (rep 1),
//   and for compare/diff: <dir>/<run>/compare.txt and diff/<scene>.png.
// The summary includes a determinism check: the screenshot of every rep is
// diffed against rep 1 (should be ~0 % — if not, a diff vs baseline below that
// noise floor means nothing).
// ---------------------------------------------------------------------------
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const URL_ = opt('url', process.env.BENCH_URL || 'http://localhost:5311/');
const DIR = opt('dir', process.env.BENCH_DIR || join(tmpdir(), 'ironman-bench'));
const REPS = +opt('reps', 5);
// `compare` reuses the baseline's frames/warm/quality/size: measured frames
// advance the simulation, so they shape every later scene's image
const BASE = cmd === 'compare' && argv[1] && existsSync(join(DIR, argv[1], 'summary.json')) ? JSON.parse(readFileSync(join(DIR, argv[1], 'summary.json'), 'utf8')).run : {};
const FRAMES = +opt('frames', BASE.frames ?? 180);
const WARM = +opt('warm', BASE.warm ?? 120);
const QUALITY = opt('quality', BASE.quality ?? 'high');
const [VW, VH] = opt('size', BASE.size ?? '1280x720').split('x').map(Number);

// ---------------------------------------------------------------------------
// Scenes. `pose` holds the player there every frame (yaw 0 looks toward -z,
// positive pitch looks down). y is relative to the ground when `ground` is set.
// ---------------------------------------------------------------------------
const SCENES = [
  { id: 'menu', label: 'Menu (showcase no heliponto)', menu: true },
  { id: 'street', label: 'Rua, nível do chão, 15h', hours: 15, weather: 'clear', pose: { x: 85.5, y: 0, z: 262, yaw: 0, pitch: 0.06, ground: true } },
  { id: 'pause', label: 'Pausa (sobre a rua)', pause: true },
  { id: 'flight', label: 'Voo alto sobre a cidade, 15h', hours: 15, weather: 'clear', pose: { x: 300, y: 340, z: 620, yaw: 0.42, pitch: 0.38 } },
  { id: 'tower', label: 'Stark Tower (exterior), 16h', hours: 16, weather: 'clear', pose: { tower: 'ext' } },
  { id: 'tower-int', label: 'Stark Tower (hangar interno)', hours: 16, weather: 'clear', pose: { tower: 'int' } },
  { id: 'night', label: 'Noite, rua, 23h', hours: 23, weather: 'clear', pose: { x: 85.5, y: 0, z: 262, yaw: 0, pitch: 0.06, ground: true } },
  { id: 'rain', label: 'Chuva, voo baixo, 14h', hours: 14, weather: 'rain', pose: { x: 78, y: 45, z: 330, yaw: 0, pitch: 0.12 } },
  { id: 'leviathan', label: 'Evento do Leviatã', hours: 15, weather: 'clear', leviathan: true },
];

// ---------------------------------------------------------------------------
// In-page shim: seeded random, virtual clock, stepped rAF, instrumentation.
// ---------------------------------------------------------------------------
const SHIM = (quality) => {
  try { localStorage.setItem('ironman.quality', quality); } catch { /* */ }
  let seed = 0x1badb002;
  Math.random = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const realNow = performance.now.bind(performance);
  const realRaf = window.requestAnimationFrame.bind(window);
  const B = window.__bench = { realNow, realRaf, frozen: false, vt: 0, queue: [], nextId: 1, rec: null, gpu: null };
  performance.now = () => (B.frozen ? B.vt : realNow());
  window.requestAnimationFrame = (cb) => { const id = B.nextId++; B.queue.push({ id, cb }); return id; };
  window.cancelAnimationFrame = (id) => { B.queue = B.queue.filter((e) => e.id !== id); };
  // the virtual clock starts at a fixed instant (not the load time), so the
  // first stepped frame and every performance.now()-driven animation (radar
  // sweep, lock ring, alerts) are identical on every run
  B.freeze = () => { if (!B.frozen) { B.vt = 1e7; B.frozen = true; } };

  // subsystem timers: wrap obj[fn] once, accumulate into the current frame
  B.sub = {};
  B.wrap = (obj, fn, name) => {
    if (!obj || typeof obj[fn] !== 'function' || obj[fn].__bench) return;
    const orig = obj[fn];
    const w = function (...a) { const t = realNow(); try { return orig.apply(this, a); } finally { B.sub[name] = (B.sub[name] || 0) + realNow() - t; } };
    w.__bench = true;
    obj[fn] = w;
  };
  B.instrument = () => {
    const G = window.__GAME__;
    const W = B.wrap;
    W(G.world, 'update', 'world'); W(G.traffic, 'update', 'traffic'); W(G.crowd, 'update', 'crowd'); W(G.heli, 'update', 'heli');
    W(G.env, 'update', 'env'); W(G.player, 'update', 'player'); W(G.weapons, 'update', 'weapons'); W(G.enemies, 'update', 'enemies');
    W(G.missions, 'update', 'missions'); W(G.havoc, 'update', 'havoc'); W(G.tower, 'update', 'tower'); W(G.fx, 'update', 'fx');
    W(G.hud, 'drawHolo', 'hud.holo'); W(G.hud, 'updateMarkers', 'hud.markers'); W(G.hud, 'setVitals', 'hud.dom'); W(G.hud, 'setFlight', 'hud.dom');
    W(G.bay, 'update', 'bay');
    W(G.composer, 'render', 'render');   // the composer is rebuilt on quality changes: re-wrapped every frame
    const gl = G.renderer.getContext();
    if (!B.gpu) {
      const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      B.gpu = { gl, ext, pending: [], active: null };
    }
  };

  // one game frame at virtual t += 1/60 s
  B.frame = () => {
    const G = window.__GAME__;
    B.vt += 1000 / 60;
    if (G) { B.instrument(); G.renderer.info.autoReset = false; G.renderer.info.reset(); }
    B.sub = {};
    const g = B.gpu;
    let q = null;
    if (B.rec && g?.ext && !g.active) { q = g.gl.createQuery(); g.gl.beginQuery(g.ext.TIME_ELAPSED_EXT, q); g.active = q; }
    const t0 = realNow();
    const list = B.queue; B.queue = [];
    for (const e of list) e.cb(B.vt);
    const cpu = realNow() - t0;
    if (q) { g.gl.endQuery(g.ext.TIME_ELAPSED_EXT); g.active = null; g.pending.push(q); }
    if (B.rec && G) {
      const i = G.renderer.info;
      B.rec.cpu.push(cpu);
      B.rec.calls.push(i.render.calls); B.rec.tris.push(i.render.triangles);
      for (const k in B.sub) B.rec.sub[k] = (B.rec.sub[k] || 0) + B.sub[k];
    }
    B.pollGpu();
  };
  B.pollGpu = () => {
    const g = B.gpu;
    if (!g?.ext) return;
    const gl = g.gl;
    while (g.pending.length) {
      const q = g.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(g.ext.GPU_DISJOINT_EXT);
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      if (!disjoint && B.rec) B.rec.gpu.push(ns / 1e6);
      gl.deleteQuery(q);
      g.pending.shift();
    }
  };
  B.step = (n) => { for (let i = 0; i < n; i++) B.frame(); };
  // n frames pumped by the real rAF; resolves with the recording
  B.measure = (n) => new Promise((res) => {
    B.rec = { cpu: [], gpu: [], calls: [], tris: [], sub: {}, ivals: [] };
    let k = 0, last = 0;
    const tick = () => {
      const t = realNow();
      if (k > 0) B.rec.ivals.push(t - last);
      last = t;
      if (k++ >= n) {
        // drain outstanding GPU queries
        let tries = 0;
        const drain = () => { B.pollGpu(); if (B.gpu?.pending.length && tries++ < 30) realRaf(drain); else { const r = B.rec; B.rec = null; res(r); } };
        return drain();
      }
      B.frame();
      realRaf(tick);
    };
    realRaf(tick);
  });
};

// held pose: applied before every player.update
const POSE = () => {
  const G = window.__GAME__;
  const p = G.player;
  if (p.update.__hold) return;
  const orig = p.update;
  const h = function (dt, input) {
    const P = window.__benchPose;
    if (P) {
      this.position.set(P.x, P.y, P.z);
      this.velocity.set(0, 0, 0);
      this.yaw = P.yaw; this.pitch = P.pitch;
      if (P.grounded != null) this.grounded = P.grounded;
      this.health = this.def.stats.maxHealth;
      this.energy = this.def.stats.maxEnergy;
    }
    return orig.call(this, dt, input);
  };
  h.__hold = true;
  p.update = h;
};

async function setScene(page, sc) {
  await page.evaluate((sc) => {
    const G = window.__GAME__, env = G.env;
    if (sc.hours != null) {
      env.autoWeather = false;
      env.hours = sc.hours;
      env.setWeather(sc.weather);
      Object.assign(env.cur, env.weather);       // no blend: the scene starts settled
      env._refreshEnv(true);
    }
    const look = (from, to) => {
      const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
      return { yaw: Math.atan2(-dx, -dz), pitch: -Math.atan2(dy, Math.hypot(dx, dz)) };
    };
    const P = sc.pose;
    if (!P) return;
    if (P.tower === 'ext') {
      const st = G.world.stark;
      const from = { x: st.cx + 70, y: st.y - 40, z: st.cz + 210 };
      window.__benchPose = { ...from, ...look(from, { x: st.cx, y: st.y - 60, z: st.cz }), grounded: false };
    } else if (P.tower === 'int') {
      const T = G.tower;
      const pod = T.podWorld(0);
      const from = { x: T.cx, y: pod.y + 0.22, z: T.cz + 0.5 };
      window.__benchPose = { ...from, ...look(from, { x: pod.x, y: pod.y + 1, z: pod.z }), pitch: 0.08, grounded: true };
    } else {
      const y = P.ground ? G.world.groundHeight(P.x, P.z) + P.y : P.y;
      window.__benchPose = { x: P.x, y, z: P.z, yaw: P.yaw, pitch: P.pitch, grounded: !!P.ground };
    }
  }, sc);
}

const shot = async (page, file) => {
  await page.evaluate(() => new Promise((r) => window.__bench.realRaf(() => window.__bench.realRaf(r))));
  await page.screenshot({ path: file, animations: 'disabled' });
};

const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const median = (a) => pct(a.filter((v) => v != null), 0.5);

async function runOnce(browser, rep, scenes, shotDir) {
  const page = await browser.newPage({ viewport: { width: VW, height: VH } });
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await page.addInitScript(SHIM, QUALITY);
  await page.addInitScript(() => {
    const st = document.createElement('style');
    st.textContent = '#jarvisLog{visibility:hidden!important} *{caret-color:transparent!important}';
    document.addEventListener('DOMContentLoaded', () => document.head.appendChild(st));
  });
  const dbg = (m) => process.env.BENCH_DEBUG && console.log(`  [${new Date().toISOString().slice(11, 19)}] ${m}`);
  page.on('console', (m) => process.env.BENCH_DEBUG && console.log('  console:', m.text().slice(0, 200)));
  await page.goto(URL_ + (URL_.includes('?') ? '&' : '?') + 'unlockall');
  dbg('loading');
  await page.waitForFunction(() => window.__GAME__ && document.getElementById('loadScreen')?.classList.contains('done'), null, { timeout: 300000, polling: 250 });
  await page.evaluate(() => window.__bench.freeze());
  dbg('loaded');
  const out = {};
  let launched = false, paused = false;
  const ensureLaunched = async () => {
    if (launched) return;
    await page.click('#modeFree');
    await page.click('#launchBtn');
    // the boot text runs on real timers; no game frames are stepped meanwhile
    await page.waitForFunction(() => window.__GAME__.state === 'playing', null, { timeout: 60000, polling: 100 });
    await page.evaluate(POSE);
    launched = true;
  };
  for (const sc of scenes) {
    const t0 = Date.now();
    dbg('scene ' + sc.id);
    if (sc.menu) {
      await page.evaluate((w) => window.__bench.step(w), WARM);
    } else if (sc.pause) {
      await ensureLaunched();
      if (!out.street) { await setScene(page, SCENES.find((s) => s.id === 'street')); await page.evaluate((w) => window.__bench.step(w), WARM); }
      await page.keyboard.press('KeyP');
      paused = true;
      await page.evaluate(() => window.__bench.step(30));
    } else {
      await ensureLaunched();
      if (paused) { await page.click('#resumeBtn'); paused = false; }
      if (sc.leviathan) {
        await page.evaluate(() => {
          const G = window.__GAME__, M = G.missions;
          window.__benchPose = { x: 0, y: 320, z: 420, yaw: 0, pitch: -0.45, grounded: false };
          const i = M.missions.findIndex((m) => /levia/i.test(`${m.title} ${m.brief}`));
          if (M.active) M.active = null;
          M.index = (i >= 0 ? i : 3) - 1;
          M.startNext();
        });
        await setScene(page, sc);
        await page.evaluate(() => window.__bench.step(420));
        // frame the creature from its flank
        await page.evaluate(() => {
          const G = window.__GAME__, lev = G.enemies.invasion?.lev;
          if (!lev) return;
          const s = lev.segs[Math.min(6, lev.segs.length - 1)];
          const from = { x: s.pos.x + 260, y: s.pos.y + 50, z: s.pos.z + 260 };
          const dx = s.pos.x - from.x, dy = s.pos.y - from.y, dz = s.pos.z - from.z;
          window.__benchPose = { ...from, yaw: Math.atan2(-dx, -dz), pitch: -Math.atan2(dy, Math.hypot(dx, dz)), grounded: false };
        });
        await page.evaluate(() => window.__bench.step(40));
      } else {
        await setScene(page, sc);
        await page.evaluate((w) => window.__bench.step(w), WARM);
      }
    }
    const state = await page.evaluate(() => window.__GAME__.state);
    if (shotDir) await shot(page, join(shotDir, `${sc.id}.png`));
    else await shot(page, join(TMP, `rep${rep}-${sc.id}.png`));
    const r = await page.evaluate((n) => window.__bench.measure(n), FRAMES);
    const info = await page.evaluate(() => { const i = window.__GAME__.renderer.info; return { programs: i.programs.length, geometries: i.memory.geometries, textures: i.memory.textures }; });
    const n = r.cpu.length || 1;
    const sub = {}; for (const k in r.sub) sub[k] = r.sub[k] / n;
    out[sc.id] = {
      state, frames: r.ivals.length,
      p50: pct(r.ivals, 0.5), p95: pct(r.ivals, 0.95), mean: mean(r.ivals),
      cpu50: pct(r.cpu, 0.5), cpu95: pct(r.cpu, 0.95),
      gpu50: pct(r.gpu, 0.5), gpu95: pct(r.gpu, 0.95), gpuSamples: r.gpu.length,
      calls: mean(r.calls), tris: mean(r.tris), ...info, sub,
    };
    process.stdout.write(`  rep ${rep} ${sc.id.padEnd(10)} p50 ${out[sc.id].p50?.toFixed(1)} p95 ${out[sc.id].p95?.toFixed(1)} gpu ${out[sc.id].gpu50?.toFixed(1) ?? '-'} calls ${Math.round(out[sc.id].calls)} (${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);
  }
  await page.close();
  return { out, errs };
}

// ---------------------------------------------------------------------------
// Image comparison (in the browser: no PNG dependency needed)
// ---------------------------------------------------------------------------
// A plain (no GPU flags) browser just for the pixel math. Under heavy load the
// game browser can crash ("Target page, context or browser has been closed"),
// so image work never reuses it, and a dead image browser is relaunched.
let imgBrowser = null;
async function imgPage() {
  if (!imgBrowser || !imgBrowser.isConnected()) imgBrowser = await chromium.launch({ headless: true, channel: 'chrome' });
  return imgBrowser.newPage();
}
async function closeImgBrowser() { try { await imgBrowser?.close(); } catch { /* already gone */ } imgBrowser = null; }

async function compareImages(_unused, a, b, diffFile) {
  for (let attempt = 0; ; attempt++) {
    try { return await compareImagesOnce(a, b, diffFile); } catch (e) {
      if (attempt >= 2) throw e;
      console.log(`  image compare failed (${e.message.split('\n')[0]}) — relaunching`);
      await closeImgBrowser();
    }
  }
}

async function compareImagesOnce(a, b, diffFile) {
  const page = await imgPage();
  const res = await page.evaluate(async ([A, Bb]) => {
    const load = (src) => new Promise((r, j) => { const im = new Image(); im.onload = () => r(im); im.onerror = j; im.src = src; });
    const [ia, ib] = await Promise.all([load(A), load(Bb)]);
    if (ia.width !== ib.width || ia.height !== ib.height) return { error: 'size mismatch' };
    const w = ia.width, h = ia.height;
    const px = (im) => { const c = new OffscreenCanvas(w, h); const g = c.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, w, h).data; };
    const da = px(ia), db = px(ib);
    const out = new ImageData(w, h);
    let changed = 0, changed8 = 0, se = 0, maxd = 0;
    const la = new Float32Array(w * h), lb = new Float32Array(w * h);
    for (let i = 0, p = 0; i < da.length; i += 4, p++) {
      const dr = Math.abs(da[i] - db[i]), dg = Math.abs(da[i + 1] - db[i + 1]), dbb = Math.abs(da[i + 2] - db[i + 2]);
      const d = Math.max(dr, dg, dbb);
      if (d > 0) changed++;
      if (d > 8) changed8++;
      if (d > maxd) maxd = d;
      se += dr * dr + dg * dg + dbb * dbb;
      la[p] = 0.299 * da[i] + 0.587 * da[i + 1] + 0.114 * da[i + 2];
      lb[p] = 0.299 * db[i] + 0.587 * db[i + 1] + 0.114 * db[i + 2];
      const base = lb[p] * 0.3;
      const k = Math.min(1, d / 32);
      out.data[i] = base * (1 - k) + 255 * k; out.data[i + 1] = base * (1 - k); out.data[i + 2] = base * (1 - k); out.data[i + 3] = 255;
    }
    const mse = se / (w * h * 3);
    const psnr = mse === 0 ? Infinity : 10 * Math.log10(255 * 255 / mse);
    // SSIM on luminance, 8x8 windows, stride 4
    const C1 = (0.01 * 255) ** 2, C2 = (0.03 * 255) ** 2;
    let ss = 0, nw = 0;
    for (let y = 0; y + 8 <= h; y += 4) for (let x = 0; x + 8 <= w; x += 4) {
      let ma = 0, mb = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const p = (y + j) * w + x + i; ma += la[p]; mb += lb[p]; }
      ma /= 64; mb /= 64;
      let va = 0, vb = 0, cv = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { const p = (y + j) * w + x + i; const a = la[p] - ma, b = lb[p] - mb; va += a * a; vb += b * b; cv += a * b; }
      va /= 63; vb /= 63; cv /= 63;
      ss += ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      nw++;
    }
    const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(out, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { changedPct: changed / (w * h) * 100, changed8Pct: changed8 / (w * h) * 100, maxDiff: maxd, psnr, ssim: ss / nw, png: btoa(bin) };
  }, [`data:image/png;base64,${readFileSync(a).toString('base64')}`, `data:image/png;base64,${readFileSync(b).toString('base64')}`]);
  await page.close();
  if (res.png && diffFile) writeFileSync(diffFile, Buffer.from(res.png, 'base64'));
  delete res.png;
  return res;
}

// ---------------------------------------------------------------------------
const f1 = (v, d = 1) => (v == null ? '—' : (+v).toFixed(d));
const fmtImg = (d) => (d.error ? d.error : `changed ${f1(d.changedPct, 3)}% (>8: ${f1(d.changed8Pct, 3)}%) max ${d.maxDiff} PSNR ${d.psnr === Infinity || d.psnr === null ? '∞' : f1(d.psnr, 1)} dB SSIM ${f1(d.ssim, 5)}`);

function aggregate(reps, scenes) {
  const agg = {};
  for (const sc of scenes) {
    const rs = reps.map((r) => r.out[sc.id]).filter(Boolean);
    if (!rs.length) continue;
    const m = (k) => median(rs.map((r) => r[k]));
    const subKeys = [...new Set(rs.flatMap((r) => Object.keys(r.sub)))];
    agg[sc.id] = {
      label: sc.label, state: rs[0].state, reps: rs.length,
      p50: m('p50'), p95: m('p95'), mean: m('mean'), p50Range: [Math.min(...rs.map((r) => r.p50)), Math.max(...rs.map((r) => r.p50))],
      cpu50: m('cpu50'), cpu95: m('cpu95'), gpu50: m('gpu50'), gpu95: m('gpu95'),
      calls: m('calls'), tris: m('tris'), programs: m('programs'), geometries: m('geometries'), textures: m('textures'),
      sub: Object.fromEntries(subKeys.map((k) => [k, median(rs.map((r) => r.sub[k] ?? 0))])),
    };
  }
  return agg;
}

function summaryText(run, agg) {
  const L = [`run ${run.name}  ${run.date}  url ${run.url}  quality ${run.quality}  ${run.size}  reps ${run.reps}  frames ${run.frames}`, ''];
  L.push('scene        p50ms  p95ms  cpu50  gpu50  gpu95   calls    tris(M)  prog  geo   tex');
  for (const [id, a] of Object.entries(agg)) {
    L.push(`${id.padEnd(12)} ${f1(a.p50).padStart(5)}  ${f1(a.p95).padStart(5)}  ${f1(a.cpu50).padStart(5)}  ${f1(a.gpu50).padStart(5)}  ${f1(a.gpu95).padStart(5)}  ${f1(a.calls, 0).padStart(6)}  ${f1(a.tris / 1e6, 2).padStart(8)}  ${f1(a.programs, 0).padStart(4)}  ${f1(a.geometries, 0).padStart(4)}  ${f1(a.textures, 0).padStart(4)}   p50 range ${f1(a.p50Range[0])}–${f1(a.p50Range[1])}`);
  }
  L.push('', 'ms/frame per subsystem (median of reps):');
  for (const [id, a] of Object.entries(agg)) L.push(`${id.padEnd(12)} ` + Object.entries(a.sub).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v.toFixed(2)}`).join('  '));
  if (run.determinism) { L.push('', 'determinism (rep N vs rep 1 screenshot):'); for (const [id, d] of Object.entries(run.determinism)) L.push(`${id.padEnd(12)} ${d}`); }
  if (run.errors?.length) L.push('', 'page errors:', ...run.errors.slice(0, 20));
  return L.join('\n');
}

async function compareRuns(browser, baseDir, curDir) {
  const A = JSON.parse(readFileSync(join(baseDir, 'summary.json'), 'utf8'));
  const B = JSON.parse(readFileSync(join(curDir, 'summary.json'), 'utf8'));
  mkdirSync(join(curDir, 'diff'), { recursive: true });
  const L = [`compare  baseline ${A.run.name} (${A.run.date})  vs  ${B.run.name} (${B.run.date})`, ''];
  L.push('scene        p50 base→cur      p95 base→cur      gpu50 base→cur    calls base→cur   tris(M) base→cur  prog');
  const d = (a, b, k = 1) => `${f1(a, k)}→${f1(b, k)}`.padEnd(17);
  const images = {};
  for (const id of Object.keys(B.agg)) {
    const a = A.agg[id], b = B.agg[id];
    if (!a) { L.push(`${id.padEnd(12)} (not in baseline)`); continue; }
    L.push(`${id.padEnd(12)} ${d(a.p50, b.p50)} ${d(a.p95, b.p95)} ${d(a.gpu50, b.gpu50)} ${d(a.calls, b.calls, 0)}${d(a.tris / 1e6, b.tris / 1e6, 2)} ${f1(a.programs, 0)}→${f1(b.programs, 0)}`);
    const sa = join(baseDir, 'shots', `${id}.png`), sb = join(curDir, 'shots', `${id}.png`);
    if (existsSync(sa) && existsSync(sb)) images[id] = await compareImages(browser, sa, sb, join(curDir, 'diff', `${id}.png`));
  }
  L.push('', 'subsystems ms/frame base→cur:');
  for (const id of Object.keys(B.agg)) {
    const a = A.agg[id], b = B.agg[id];
    if (!a) continue;
    const keys = [...new Set([...Object.keys(a.sub), ...Object.keys(b.sub)])].sort((x, y) => (b.sub[y] ?? 0) - (b.sub[x] ?? 0));
    L.push(`${id.padEnd(12)} ` + keys.map((k) => `${k} ${f1(a.sub[k], 2)}→${f1(b.sub[k], 2)}`).join('  '));
  }
  L.push('', `visual diff vs baseline (diff images in ${join(curDir, 'diff')}):`);
  for (const [id, r] of Object.entries(images)) L.push(`${id.padEnd(12)} ${fmtImg(r)}`);
  L.push('', 'noise floor (rep N vs rep 1 of each run):', `  baseline: ${JSON.stringify(A.run.determinism || {})}`, `  current:  ${JSON.stringify(B.run.determinism || {})}`);
  const txt = L.join('\n');
  writeFileSync(join(curDir, 'compare.txt'), txt);
  writeFileSync(join(curDir, 'compare.json'), JSON.stringify(images, null, 1));
  return txt;
}

// ---------------------------------------------------------------------------
let TMP;
async function bench(name) {
  const runDir = join(DIR, name);
  const shotDir = join(runDir, 'shots');
  TMP = join(runDir, 'reps');
  mkdirSync(shotDir, { recursive: true }); mkdirSync(TMP, { recursive: true });
  const want = opt('scenes', '');
  const scenes = want ? SCENES.filter((s) => want.split(',').includes(s.id)) : SCENES;
  // a fresh game browser per attempt: a crashed one (GPU process lost under
  // load) must not take the remaining repetitions down with it
  const launchGame = () => chromium.launch({
    headless: true, channel: 'chrome',
    args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--mute-audio', '--disable-frame-rate-limit', '--autoplay-policy=no-user-gesture-required'],
  });
  const reps = [], errors = [];
  for (let r = 1; r <= REPS; r++) {
    let res;
    for (let attempt = 0; attempt < 3 && !res; attempt++) {
      let browser = null;
      try { browser = await launchGame(); res = await runOnce(browser, r, scenes, r === 1 ? shotDir : null); } catch (e) { console.log(`  rep ${r} failed: ${e.message.split('\n')[0]}${attempt < 2 ? ' — retrying in a new browser' : ''}`); }
      try { await browser?.close(); } catch { /* crashed */ }
    }
    if (!res) continue;
    reps.push(res); errors.push(...res.errs);
  }
  const determinism = {};
  for (const sc of scenes) {
    const worst = [];
    for (let r = 2; r <= reps.length; r++) {
      const f = join(TMP, `rep${r}-${sc.id}.png`);
      if (existsSync(f) && existsSync(join(shotDir, `${sc.id}.png`))) worst.push(await compareImages(null, join(shotDir, `${sc.id}.png`), f, null));
    }
    if (worst.length) { const w = worst.sort((x, y) => y.changedPct - x.changedPct)[0]; determinism[sc.id] = fmtImg(w); }
  }
  const run = { name, date: new Date().toISOString(), url: URL_, quality: QUALITY, size: `${VW}x${VH}`, reps: reps.length, frames: FRAMES, warm: WARM, determinism, errors: [...new Set(errors)] };
  const agg = aggregate(reps, scenes);
  writeFileSync(join(runDir, 'summary.json'), JSON.stringify({ run, agg, raw: reps.map((r) => r.out) }, null, 1));
  const txt = summaryText(run, agg);
  writeFileSync(join(runDir, 'summary.txt'), txt);
  console.log('\n' + txt);
  return { browser: null, runDir };
}

if (cmd === 'save') {
  const name = argv[1];
  if (!name) throw new Error('usage: bench.mjs save <name>');
  const { browser, runDir } = await bench(name);
  console.log(`\nsaved baseline → ${runDir}`);
  await closeImgBrowser();
} else if (cmd === 'compare') {
  const base = argv[1];
  if (!base || !existsSync(join(DIR, base, 'summary.json'))) throw new Error(`no baseline "${base}" in ${DIR}`);
  const out = opt('out', `${base}-cmp-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const { browser, runDir } = await bench(out);
  console.log('\n' + await compareRuns(browser, join(DIR, base), runDir));
  await closeImgBrowser();
} else if (cmd === 'merge') {
  // merge <name> <run1> <run2> …: pool the repetitions of several runs of the
  // same build into one run (shots from <run1>). For a fair A/B on a busy
  // machine, interleave short runs of both builds (A B B A …, --reps 1 each)
  // and merge each side: load drift then hits both sides equally.
  const [name, ...parts] = argv.slice(1).filter((a) => !a.startsWith('--'));
  if (!name || !parts.length) throw new Error('usage: bench.mjs merge <name> <run1> <run2> …');
  const runs = parts.map((r) => JSON.parse(readFileSync(join(DIR, r, 'summary.json'), 'utf8')));
  const raw = runs.flatMap((r) => r.raw);
  const scenes = SCENES.filter((s) => raw.some((o) => o[s.id]));
  const agg = aggregate(raw.map((out) => ({ out })), scenes);
  const runDir = join(DIR, name);
  mkdirSync(join(runDir, 'shots'), { recursive: true });
  const determinism = {};
  for (const sc of scenes) {
    const ref = join(DIR, parts[0], 'shots', `${sc.id}.png`);
    if (!existsSync(ref)) continue;
    writeFileSync(join(runDir, 'shots', `${sc.id}.png`), readFileSync(ref));
    const worst = [];
    for (const r of parts.slice(1)) { const f = join(DIR, r, 'shots', `${sc.id}.png`); if (existsSync(f)) worst.push(await compareImages(null, ref, f, null)); }
    if (worst.length) determinism[sc.id] = fmtImg(worst.sort((x, y) => y.changedPct - x.changedPct)[0]);
  }
  const run = { ...runs[0].run, name, date: new Date().toISOString(), reps: raw.length, mergedFrom: parts, determinism, errors: [...new Set(runs.flatMap((r) => r.run.errors || []))] };
  writeFileSync(join(runDir, 'summary.json'), JSON.stringify({ run, agg, raw }, null, 1));
  const txt = summaryText(run, agg);
  writeFileSync(join(runDir, 'summary.txt'), txt);
  console.log(txt);
  await closeImgBrowser();
} else if (cmd === 'diff') {
  console.log(await compareRuns(null, join(DIR, argv[1]), join(DIR, argv[2])));
  await closeImgBrowser();
} else {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(0, 60).join('\n'));
}

// stream_checksum.mjs — proves CityStreamer._build produces identical output however it is sliced.
//   PERF_URL=http://localhost:5685/ FLAGS='?noworker' node scripts/dev/stream_checksum.mjs
// Takes the first N (60) unloaded real cells (sorted by key), drives _build with a tiny deadline until it
// reports done, and hashes the recorded command buffers (or, on the inline path, the built vertex arrays)
// per cell in order. Prints the combined FNV-1a hash; compare before/after a change (exit 1 if CHECK=<hash> differs).
import { chromium } from 'playwright';
const URL = process.env.PERF_URL || 'http://localhost:5685/', FLAGS = process.env.FLAGS || '', N = +(process.env.N || 60);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const timer = setTimeout(() => { console.error('TIMEOUT'); browser.close().catch(() => {}); process.exit(2); }, 300000);
let code = 0;
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(URL + (FLAGS || '?') + (FLAGS.includes('?') ? '&' : '') + 'unlockall');
  await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
  await page.evaluate(() => { document.getElementById('modeFree').click(); document.getElementById('launchBtn').click(); });
  await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 90000 });
  await page.waitForTimeout(2500);
  const r = await page.evaluate(async ({ N }) => {
    const G = window.__GAME__, S = G.world.buildings.stream;
    const geo = await import('/src/city/geobuf.js');
    let h = 2166136261 >>> 0; const mix = (u32) => { for (let i = 0; i < u32.length; i++) { h ^= u32[i]; h = Math.imul(h, 16777619) >>> 0; } };
    const proto = geo.DetailRecorder.prototype, fin = proto.finish;
    proto.finish = function () { const o = fin.call(this); mix(new Uint32Array(o.cmds.buffer, o.cmds.byteOffset, o.cmds.byteLength >> 2)); mix(Uint32Array.of(o.n)); return o; };
    const bp = geo.DetailBuilder.prototype, bb = bp.build;
    bp.build = function () { const g = bb.call(this); if (g) for (const k of ['position', 'normal', 'color']) { const a = g.attributes[k]?.array; if (a) mix(new Uint32Array(a.buffer, a.byteOffset, a.byteLength >> 2)); } return g; };
    for (let k = 0; k < 600 && (S.queue.length || S.inflight || S.ready.length); k++) await new Promise((res) => setTimeout(res, 50));   // let the spawn-area streaming settle so the cell set is timing-independent
    const cells = [...S.cells.values()].filter((c) => !c.meshes && !c.queued && !c.busy && c.fns.length).sort((a, b) => (a.ix - b.ix) || (a.iz - b.iz)).slice(0, N);
    let calls = 0, units = 0;
    for (const c of cells) { c.work = null; let g = 0; while (!(S._did = false, S._build(c, performance.now() + 0.05))) { calls++; if (++g > 1e5) throw new Error('stuck'); } calls++; units += c.fns.length; }
    await new Promise((res) => setTimeout(res, 1500));
    return { hash: h.toString(16), cells: cells.length, units, calls };
  }, { N });
  console.log(`checksum ${FLAGS || '(default)'}`, JSON.stringify(r));
  if (process.env.CHECK && process.env.CHECK !== r.hash) { console.log('MISMATCH vs', process.env.CHECK); code = 1; }
} finally { clearTimeout(timer); await browser.close().catch(() => {}); }
process.exit(code);

// Memory probe for Free Roam: process RSS (ps), JS heap (CDP), renderer.info,
// geometry/texture byte estimate, duplicate detection, growth over time.
//   MEM_URL=http://localhost:5411/ node scripts/dev/mem.mjs <quality> [minutes] [outJson]
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
const TAG = '--mem-probe=' + process.pid;
const [, , Q = 'high', MIN = '0', OUT] = process.argv;
const URL_ = process.env.MEM_URL || 'http://localhost:5411/';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--js-flags=--expose-gc', TAG] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript((q) => { try { localStorage.setItem('ironman.quality', q); } catch {} }, Q);
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
const cdp = await ctx.newCDPSession(page);
await cdp.send('Performance.enable');
const bpid = browser.process?.()?.pid;
function procs() {
  // descendants of THIS run's browser (other sessions may run Chrome too)
  const out = execSync('ps -eo pid,ppid,rss,args --no-headers').toString().split('\n').filter(Boolean).map((l) => { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/); return m && { pid: +m[1], ppid: +m[2], rss: +m[3], args: m[4] }; }).filter(Boolean);
  const all = []; const walk = (p) => { all.push(p); out.filter((q) => q.ppid === p.pid).forEach(walk); };
  out.filter((p) => p.args.includes(TAG) && !p.args.includes('--type=')).forEach(walk);
  const by = { browser: 0, renderer: 0, gpu: 0, other: 0 };
  for (const p of all) { const t = (p.args.match(/--type=([\w-]+)/) || [])[1]; const k = !t ? 'browser' : t === 'renderer' ? 'renderer' : t === 'gpu-process' ? 'gpu' : 'other'; by[k] += p.rss / 1024; }
  by.total = by.browser + by.renderer + by.gpu + by.other;
  return by;
}
await page.goto(URL_ + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(3000);

const census = () => page.evaluate(() => {
  const G = window.__GAME__, R = G.renderer, S = G.scene;
  const MB = 1 / 1048576;
  const geos = new Set(), mats = new Set(), texs = new Set();
  let meshes = 0, inst = 0, instCount = 0, lights = 0, skinned = 0, objs = 0;
  S.traverse((o) => { objs++; if (o.isLight) lights++; if (o.isSkinnedMesh) skinned++;
    if (o.isMesh || o.isPoints || o.isLine) { meshes++; if (o.geometry) geos.add(o.geometry); const m = o.material; (Array.isArray(m) ? m : [m]).forEach((x) => x && mats.add(x)); if (o.isInstancedMesh) { inst++; instCount += o.count; } } });
  const geoBytes = (g) => { let b = 0; for (const k in g.attributes) { const a = g.attributes[k]; b += (a.array?.byteLength || 0) * (a.isInterleavedBufferAttribute ? 0 : 1); if (a.isInterleavedBufferAttribute) {} } if (g.index) b += g.index.array.byteLength; return b; };
  const ibSeen = new Set(); let cpuB = 0, gpuB = 0;
  const geoB2 = (g) => { let b = 0; const one = (arr) => { if (ibSeen.has(arr)) return 0; ibSeen.add(arr); const c = arr.array?.byteLength; if (c) { cpuB += c; return c; } const r = arr.gpuBytes || 0; gpuB += r; return r; }; for (const k in g.attributes) { const a = g.attributes[k]; b += one(a.isInterleavedBufferAttribute ? a.data : a); } if (g.index) b += one(g.index); return b; };
  let geoTotal = 0; const geoList = [];
  geos.forEach((g) => { const b = geoB2(g); geoTotal += b; geoList.push([g.name || g.type, b, g.attributes.position?.count || 0]); });
  // textures: from materials in scene + renderer.info count
  const texKeys = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'envMap', 'lightMap', 'clearcoatMap', 'displacementMap'];
  mats.forEach((m) => texKeys.forEach((k) => m[k]?.isTexture && texs.add(m[k])));
  if (S.environment) texs.add(S.environment); if (S.background?.isTexture) texs.add(S.background);
  const texB = (t) => { const im = t.image; let w = im?.width || im?.videoWidth || 0, h = im?.height || 0; if (t.isCubeTexture) { w = im?.[0]?.width || 0; h = w; } if (t.isRenderTargetTexture && t.image) { w = t.image.width; h = t.image.height; } const bytes = w * h * 4 * (t.generateMipmaps && !t.isRenderTargetTexture ? 1.333 : 1) * (t.isCubeTexture ? 6 : 1); return [w, h, bytes]; };
  let texTotal = 0; const texList = [];
  texs.forEach((t) => { const [w, h, b] = texB(t); texTotal += b; texList.push([t.name || t.constructor.name + ':' + t.uuid.slice(0, 6), w, h, Math.round(b)]); });
  // duplicates: geometries with identical signature
  const sig = new Map(); geos.forEach((g) => { const p = g.attributes.position; if (!p || !p.array) return; const a = p.array; const s = p.count + ':' + (g.index?.count || 0) + ':' + [0, 1, 2, a.length >> 1, a.length - 1].map((i) => a[i]?.toFixed?.(3)).join(','); const e = sig.get(s) || { n: 0, b: geoB2(g) }; e.n++; sig.set(s, e); });
  let dupGeoBytes = 0, dupGeoN = 0; sig.forEach((e) => { if (e.n > 1) { dupGeoBytes += e.b * (e.n - 1); dupGeoN += e.n - 1; } });
  const msig = new Map(); mats.forEach((m) => { const s = m.type + ':' + (m.color?.getHex?.() ?? '') + ':' + (m.map?.uuid || '') + ':' + m.roughness + ':' + m.metalness + ':' + (m.emissive?.getHex?.() ?? '') + ':' + m.transparent + m.opacity + ':' + (m.customProgramCacheKey?.() || '') + m.side; msig.set(s, (msig.get(s) || 0) + 1); });
  let dupMat = 0; msig.forEach((n) => { if (n > 1) dupMat += n - 1; });
  // texture dedupe by image identity / size+name
  const canv = [...texs].filter((t) => t.image instanceof HTMLCanvasElement || (t.image && t.image.constructor?.name === 'OffscreenCanvas'));
  const imgDup = new Map(); texs.forEach((t) => { if (t.image) imgDup.set(t.image, (imgDup.get(t.image) || 0) + 1); });
  geoList.sort((a, b) => b[1] - a[1]); texList.sort((a, b) => b[3] - a[3]);
  const info = R.info;
  // render target memory
  return {
    info: { geometries: info.memory.geometries, textures: info.memory.textures, programs: info.programs?.length, calls: info.render.calls, tris: info.render.triangles },
    scene: { objs, meshes, instanced: inst, instCount, lights, skinned, uniqueGeos: geos.size, uniqueMats: mats.size, uniqueTexs: texs.size, canvasTexs: canv.length },
    geoMB: +(geoTotal * MB).toFixed(1), geoCpuMB: +(cpuB * MB).toFixed(1), geoReleasedMB: +(gpuB * MB).toFixed(1), texMB: +(texTotal * MB).toFixed(1),
    dup: { geoN: dupGeoN, geoMB: +(dupGeoBytes * MB).toFixed(1), matN: dupMat },
    topGeo: geoList.slice(0, 12).map((x) => [x[0], +(x[1] * MB).toFixed(2), x[2]]),
    topTex: texList.slice(0, 12).map((x) => [x[0], x[1] + 'x' + x[2], +(x[3] * MB).toFixed(2)]),
    pool: (() => { const a = window.__ARMOR__?.() || {}; let b = 0, n = 0, v = 0; for (const e of Object.values(a)) { b += e.bytes; n += e.n; v += e.verts; } return { suits: n, MB: +(b * MB).toFixed(0), Mverts: +(v / 1e6).toFixed(2), per: Object.fromEntries(Object.entries(a).map(([k, e]) => [k, Math.round(e.bytes * MB)])) }; })(),
    pr: R.getPixelRatio(), size: R.getSize(new (G.camera.position.constructor)()).toArray?.()
  };
});
const snap = async (label) => {
  await page.evaluate(() => window.gc && window.gc());
  await page.waitForTimeout(300);
  const m = await cdp.send('Performance.getMetrics'); const g = (n) => m.metrics.find((x) => x.name === n)?.value;
  const hu = await cdp.send('Runtime.getHeapUsage');
  const ps = procs();
  const c = await census();
  const o = { label, t: Date.now(), heapUsedMB: +(g('JSHeapUsedSize') / 1048576).toFixed(1), heapTotalMB: +(g('JSHeapTotalSize') / 1048576).toFixed(1), abMB: +(hu.backingStorageSize / 1048576).toFixed(1), embedderMB: +(hu.embedderHeapUsedSize / 1048576).toFixed(1), nodes: g('Nodes'), listeners: g('JSEventListeners'), ps: Object.fromEntries(Object.entries(ps).map(([k, v]) => [k, Math.round(v)])), ...c };
  return o;
};
// fly: teleport loop along streets + hold forward
const fly = (secs) => page.evaluate(async (secs) => {
  const G = window.__GAME__; const t0 = performance.now(); let i = 0;
  while (performance.now() - t0 < secs * 1000) {
    const a = i * 0.35, r = 150 + (i % 17) * 40; i++;
    G.player.position.set(Math.cos(a) * r * 3, 90 + (i % 5) * 30, Math.sin(a) * r * 3 - 200);
    G.player.velocity.set(0, 0, 0);
    await new Promise((r) => setTimeout(r, 1200));
  }
}, secs);
const res = { quality: Q, snaps: [] };
res.snaps.push(await snap('spawn'));
if (process.env.MEM_EVAL) { await page.evaluate(process.env.MEM_EVAL); await page.waitForTimeout(2000); res.snaps.push(await snap('evaled')); }
await fly(20); res.snaps.push(await snap('after20s'));
const mins = +MIN;
for (let m = 1; m <= mins; m++) { await fly(60); res.snaps.push(await snap('t+' + m + 'min')); }
res.errors = [...new Set(errs)].slice(0, 5);
if (OUT) fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
for (const s of res.snaps) console.log(s.label.padEnd(9), 'PS', JSON.stringify(s.ps), 'heap', s.heapUsedMB, '/', s.heapTotalMB, 'AB', s.abMB, 'geo', s.geoMB, 'cpu', s.geoCpuMB, 'rel', s.geoReleasedMB, 'tex', s.texMB, 'calls', s.info.calls, 'geoms', s.info.geometries, 'texs', s.info.textures, 'prog', s.info.programs, 'objs', s.scene.objs, 'poolMB', s.pool.MB, s.pool.suits);
console.log(JSON.stringify(res.snaps[res.snaps.length - 1], null, 1));
await browser.close();

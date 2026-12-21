// ---------------------------------------------------------------------------
// costs.mjs — attributes GPU/CPU frame cost to features. Loads the game (DEV
// build), launches Free Roam, holds the player at a pose and, for every
// feature toggle, alternates OFF/ON windows several times in the same page,
// measuring GPU time (EXT_disjoint_timer_query_webgl2 around the composer),
// CPU frame time, draw calls and triangles. The delta OFF−ON is the cost.
//   node scripts/dev/costs.mjs --url http://localhost:5311/ [--scene street|flight|tower-int]
//        [--quality high] [--toggles shadows,bloom,…] [--dump]
// --dump prints the scene's visible draw composition (by object name/type).
// ---------------------------------------------------------------------------
import { chromium } from 'playwright';
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const URL_ = opt('url', 'http://localhost:5311/');
const SCENE = opt('scene', 'street');
const Q = opt('quality', 'high');
const POSES = {
  street: { x: 85.5, y: 1.8, z: 262, yaw: 0, pitch: 0.06, ground: true, hours: 15 },
  flight: { x: 300, y: 340, z: 620, yaw: 0.42, pitch: 0.38, hours: 15 },
  night: { x: 85.5, y: 1.8, z: 262, yaw: 0, pitch: 0.06, ground: true, hours: 23 },
  'tower-int': { tower: true, hours: 16 },
};
// each toggle: [off, on] page-side source (G = window.__GAME__)
const TOGGLES = {
  shadows: ['G.renderer.shadowMap.enabled=false; G.scene.traverse(o=>{if(o.material)[].concat(o.material).forEach(m=>m.needsUpdate=true)})', 'G.renderer.shadowMap.enabled=true; G.scene.traverse(o=>{if(o.material)[].concat(o.material).forEach(m=>m.needsUpdate=true)})'],
  shadowPass: ['G.renderer.shadowMap.autoUpdate=false', 'G.renderer.shadowMap.autoUpdate=true'],
  bloom: ['G.composer.passes[1].enabled=false', 'G.composer.passes[1].enabled=true'],
  msaa: ['for(const t of [G.composer.renderTarget1,G.composer.renderTarget2]){t.samples=0;t.dispose()}', 'for(const t of [G.composer.renderTarget1,G.composer.renderTarget2]){t.samples=4;t.dispose()}'],
  pr1: ['G.renderer.setPixelRatio(1);G.composer.setPixelRatio(1)', 'G.renderer.setPixelRatio(1.25);G.composer.setPixelRatio(1.25)'],
  pr075: ['G.renderer.setPixelRatio(0.75);G.composer.setPixelRatio(0.75)', 'G.renderer.setPixelRatio(1.25);G.composer.setPixelRatio(1.25)'],
  envmap: ['window.__env=G.scene.environment;G.scene.environment=null', 'G.scene.environment=window.__env'],
  player: ['G.player.group.visible=false', 'G.player.group.visible=true'],
  msaa2: ['for(const t of [G.composer.renderTarget1,G.composer.renderTarget2]){t.samples=2;t.dispose()}', 'for(const t of [G.composer.renderTarget1,G.composer.renderTarget2]){t.samples=4;t.dispose()}'],
  bloomHalf: ['const b=G.composer.passes[1];b.setSize(innerWidth/2,innerHeight/2)', 'const b=G.composer.passes[1];b.setSize(innerWidth,innerHeight)'],
  fxlights: ['G.fx.lights.forEach(L=>L.l.visible=false)', 'G.fx.lights.forEach(L=>L.l.visible=true)'],
  crowd: ['G.crowd.meshes.forEach(m=>m.mesh.visible=false)', 'G.crowd.meshes.forEach(m=>m.mesh.visible=true)'],
  crowdShadow: ['G.crowd.meshes.forEach(m=>m.mesh.castShadow=false)', 'G.crowd.meshes.forEach(m=>m.mesh.castShadow=true)'],
  traffic: ['window.__tv=[];G.scene.traverse(o=>{if(o.isInstancedMesh&&o.visible&&Object.values(G.traffic.meshes).concat([G.traffic.wheelMesh,G.traffic.beamMesh]).includes(o)){o.visible=false;window.__tv.push(o)}})', 'window.__tv.forEach(o=>o.visible=true)'],
  instanced: ['window.__iv=[];G.scene.traverse(o=>{if(o.isInstancedMesh&&o.visible){o.visible=false;window.__iv.push(o)}})', 'window.__iv.forEach(o=>o.visible=true)'],
  instShadow: ['window.__is=[];G.scene.traverse(o=>{if(o.isInstancedMesh&&o.castShadow){o.castShadow=false;window.__is.push(o)}})', 'window.__is.forEach(o=>o.castShadow=true)'],
  chunks: ['window.__cv=[];for(const e of G.world.buildings.lod.list){if(e.mesh.visible){e.mesh.visible=false;window.__cv.push(e.mesh)}}', 'window.__cv.forEach(o=>o.visible=true)'],
  chunkShadow: ['window.__cs=[];G.scene.traverse(o=>{if(o.isMesh&&!o.isInstancedMesh&&o.castShadow&&!o.isSkinnedMesh){o.castShadow=false;window.__cs.push(o)}})', 'window.__cs.forEach(o=>o.castShadow=true)'],
  pods: ['G.tower.pods().forEach(p=>p.suit&&(p.suit.root.visible=false));G.tower.interior?.repair&&(G.tower.interior.repair.S.root.visible=false)', 'G.tower.pods().forEach(p=>p.suit&&(p.suit.root.visible=!p.empty));G.tower.interior?.repair&&(G.tower.interior.repair.S.root.visible=true)'],
  podShadowRecv: ['G.tower.pods().forEach(p=>p.suit&&p.suit.root.traverse(o=>{if(o.isSkinnedMesh)o.receiveShadow=false}))', 'G.tower.pods().forEach(p=>p.suit&&p.suit.root.traverse(o=>{if(o.isSkinnedMesh)o.receiveShadow=true}))'],
};
// hide-by-name groups (from --dump): toggled by name prefix
const byName = (pfx) => [`window.__h_${pfx.replace(/\W/g, '_')}=[];G.scene.traverse(o=>{if(o.isMesh&&o.visible&&(o.name||o.constructor.name+':'+(o.material?.type||'')).startsWith(${JSON.stringify(pfx)})){o.visible=false;window.__h_${pfx.replace(/\W/g, '_')}.push(o)}})`, `for(const o of window.__h_${pfx.replace(/\W/g, '_')})o.visible=true`];
const want = (opt('toggles', 'shadows,shadowPass,bloom,msaa,pr1,envmap,player')).split(',');

const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.addInitScript((q) => { localStorage.setItem('ironman.quality', q); }, Q);
await page.goto(URL_ + '?unlockall');
await page.waitForFunction(() => window.__GAME__ && document.getElementById('loadScreen')?.classList.contains('done'), null, { timeout: 300000, polling: 250 });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__.state === 'playing', null, { timeout: 60000 });
await page.evaluate((P) => {
  const G = window.__GAME__, p = G.player, env = G.env;
  env.autoWeather = false; env.hours = P.hours; env.setWeather('clear'); Object.assign(env.cur, env.weather); env._refreshEnv(true);
  let pose;
  if (P.tower) {
    const T = G.tower, pod = T.podWorld(0);
    const from = { x: T.cx, y: pod.y + 0.22, z: T.cz + 0.5 };
    const dx = pod.x - from.x, dz = pod.z - from.z;
    pose = { ...from, yaw: Math.atan2(-dx, -dz), pitch: 0.08, g: true };
  } else pose = { x: P.x, y: P.ground ? G.world.groundHeight(P.x, P.z) + 0.0 : P.y, z: P.z, yaw: P.yaw, pitch: P.pitch, g: !!P.ground };
  const orig = p.update;
  p.update = function (dt, i) { this.position.set(pose.x, pose.y, pose.z); this.velocity.set(0, 0, 0); this.yaw = pose.yaw; this.pitch = pose.pitch; this.grounded = pose.g; this.health = this.def.stats.maxHealth; return orig.call(this, dt, i); };
  window.__gpu = { ext: G.renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2'), gl: G.renderer.getContext(), pend: [], vals: [], cpu: [], calls: [], tris: [] };
  const c = G.composer, o = c.render, R = window.__gpu;
  c.render = function (...a) {
    const gl = R.gl; let q = null;
    if (R.ext && R.pend.length < 6) { q = gl.createQuery(); gl.beginQuery(R.ext.TIME_ELAPSED_EXT, q); }
    G.renderer.info.autoReset = false; G.renderer.info.reset();
    const t = performance.now();
    const r = o.apply(this, a);
    R.cpu.push(performance.now() - t);
    R.calls.push(G.renderer.info.render.calls); R.tris.push(G.renderer.info.render.triangles);
    if (q) { gl.endQuery(R.ext.TIME_ELAPSED_EXT); R.pend.push(q); }
    while (R.pend.length && gl.getQueryParameter(R.pend[0], gl.QUERY_RESULT_AVAILABLE)) { const qq = R.pend.shift(); if (!gl.getParameter(R.ext.GPU_DISJOINT_EXT)) R.vals.push(gl.getQueryParameter(qq, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(qq); }
    return r;
  };
}, POSES[SCENE]);
const wait = (ms) => page.waitForTimeout(ms);
await wait(4000);
const sample = async (ms) => {
  await page.evaluate(() => { const R = window.__gpu; R.vals = []; R.cpu = []; R.calls = []; R.tris = []; });
  await wait(ms);
  return page.evaluate(() => { const R = window.__gpu; const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; }; const p95 = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length * 0.95)] ?? 0; }; return { gpu: med(R.vals), cpu: med(R.cpu), cpu95: p95(R.cpu), calls: med(R.calls), tris: med(R.tris), n: R.vals.length }; });
};
if (argv.includes('--dump')) {
  const d = await page.evaluate(() => {
    const G = window.__GAME__, cam = G.camera, fr = new (G.camera.constructor.prototype.constructor === undefined ? Object : Object)();
    const T = {}; const THREEm = G.camera.projectionMatrix.clone().multiply(G.camera.matrixWorldInverse);
    const fru = new (Object.getPrototypeOf(G.camera).constructor)(); void fru;
    G.scene.updateMatrixWorld();
    G.scene.traverseVisible((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine)) return;
      const g = o.geometry; if (!g) return;
      const idx = g.index ? g.index.count : (g.attributes.position?.count || 0);
      const inst = o.isInstancedMesh ? o.count : 1;
      const k = (o.name || o.constructor.name + ':' + ([].concat(o.material)[0]?.type || '')) + (o.castShadow ? ' [S]' : '');
      const e = T[k] || (T[k] = { n: 0, tris: 0 });
      e.n++; e.tris += (idx / 3) * inst;
    });
    return Object.entries(T).sort((a, b) => b[1].tris - a[1].tris).slice(0, 40).map(([k, v]) => `${k.padEnd(50)} ${String(v.n).padStart(5)} ${(v.tris / 1e3).toFixed(0).padStart(7)}k`).join('\n');
  });
  console.log(d);
}
if (argv.includes('--inst')) {
  // drawn instanced meshes by triangles (instances x tris), with shadow flag
  console.log(await page.evaluate(() => {
    const G = window.__GAME__, L = [];
    G.scene.traverseVisible((o) => {
      if (!o.isInstancedMesh) return;
      const g = o.geometry, t = (g.index ? g.index.count : g.attributes.position.count) / 3;
      const key = o.material.customProgramCacheKey?.() || o.material.type;
      L.push([`${key}${o.castShadow ? ' [S]' : ''} x${o.count} @${t | 0}`, t * o.count]);
    });
    return L.sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${(v / 1e3).toFixed(0).padStart(7)}k  ${k}`).join('\n');
  }));
}
if (argv.includes('--series')) {
  // per-render CPU ms over 4 s: shows whether hitches are periodic
  await page.evaluate(() => { window.__gpu.cpu = []; });
  await wait(4000);
  console.log(await page.evaluate(() => window.__gpu.cpu.map((v) => v.toFixed(0)).join(' ')));
}
const base = await sample(2000);
console.log(`${SCENE} ${Q}: base gpu ${base.gpu.toFixed(1)} ms cpu ${base.cpu.toFixed(1)} calls ${base.calls} tris ${(base.tris / 1e6).toFixed(2)}M (n=${base.n})`);
for (const t of want) {
  const [off, on] = TOGGLES[t] || byName(t);
  const offs = [], ons = [];
  for (let i = 0; i < 4; i++) {
    await page.evaluate(`(()=>{const G=window.__GAME__;${off}})()`); await wait(500); offs.push(await sample(1200));
    await page.evaluate(`(()=>{const G=window.__GAME__;${on}})()`); await wait(500); ons.push(await sample(1200));
  }
  const med = (a, k) => { const s = a.map((x) => x[k]).sort((x, y) => x - y); return (s[1] + s[2]) / 2; };
  const g0 = med(ons, 'gpu'), g1 = med(offs, 'gpu');
  console.log(`${t.padEnd(22)} cpu95 on ${med(ons, 'cpu95').toFixed(0)} off ${med(offs, 'cpu95').toFixed(0)}  gpu on ${g0.toFixed(1)} off ${g1.toFixed(1)}  Δ ${(g1 - g0).toFixed(1)} ms (${((g1 - g0) / g0 * 100).toFixed(0)}%)  cpu Δ ${(med(offs, 'cpu') - med(ons, 'cpu')).toFixed(1)}  calls ${med(ons, 'calls')}→${med(offs, 'calls')}  tris ${(med(ons, 'tris') / 1e6).toFixed(2)}→${(med(offs, 'tris') / 1e6).toFixed(2)}M`);
}
await browser.close();

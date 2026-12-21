// Holds LMB / RMB / E / Q for every armor (on foot + flying) with a drone swarm
// (or the Leviathan) up, and reports frame stalls, page errors and WebAudio
// node churn. Catches "freezes while the button is held" + "sound disappears".
//   node scripts/dev/holdfreeze.mjs [swarm|leviathan] [holdSeconds]
import { chromium } from 'playwright';
const scenario = process.argv[2] || 'swarm';
const HOLD = +(process.argv[3] || 2.5);
const HEADED = !!process.env.HEADED;   // HEADED=1: real GPU + real audio device on the local display
const browser = await chromium.launch(HEADED
  ? { headless: false, channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required', '--ignore-gpu-blocklist'] }
  : { headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
let errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 4).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text()); });
await page.addInitScript(() => {
  // count WebAudio node creation + live scheduled sources
  const P = (window.AudioContext || window.webkitAudioContext).prototype;
  window.__au = { made: 0, panners: 0, started: 0, ended: 0 };
  for (const k of Object.getOwnPropertyNames(BaseAudioContext.prototype)) {
    if (!k.startsWith('create')) continue;
    const f = BaseAudioContext.prototype[k];
    BaseAudioContext.prototype[k] = function (...a) {
      const n = f.apply(this, a); window.__au.made++;
      if (k === 'createPanner') window.__au.panners++;
      if (n && typeof n.start === 'function') {
        const st = n.start.bind(n);
        n.start = (...b) => { window.__au.started++; n.addEventListener('ended', () => window.__au.ended++); return st(...b); };
      }
      return n;
    };
  }
  void P;
  window.__aums = 0; window.__aumax = 0;
  const timeit = (obj, k) => { const f = obj[k]; obj[k] = function (...a) { const t = performance.now(); try { return f.apply(this, a); } finally { const d = performance.now() - t; window.__aums += d; if (d > window.__aumax) window.__aumax = d; } }; };
  timeit(AudioNode.prototype, 'connect'); timeit(AudioNode.prototype, 'disconnect');
  const pm = Object.getOwnPropertyDescriptor(PannerNode.prototype, 'panningModel');
  Object.defineProperty(PannerNode.prototype, 'panningModel', { get: pm.get, set(v) { const t = performance.now(); pm.set.call(this, v); const d = performance.now() - t; window.__aums += d; if (d > window.__aumax) window.__aumax = d; } });
  window.__gl = { link: 0, ms: 0, keys: [] };
  for (const C of [WebGL2RenderingContext, WebGLRenderingContext]) {
    const lp = C.prototype.linkProgram, gp = C.prototype.getProgramParameter;
    C.prototype.linkProgram = function (p) { window.__gl.link++; window.__gl._t = performance.now(); return lp.call(this, p); };
    C.prototype.getProgramParameter = function (p, k) { const r = gp.call(this, p, k); if (window.__gl._t) { window.__gl.ms += performance.now() - window.__gl._t; window.__gl._t = 0; } return r; };
  }
  window.__ft = []; let last = performance.now();
  const tick = (t) => { window.__ft.push(t - last); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  window.__errFrames = 0;
  window.__loaf = [];
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 120) window.__loaf.push({ d: Math.round(e.duration), block: Math.round(e.blockingDuration || 0), render: Math.round((e.renderStart && e.styleAndLayoutStart) ? e.styleAndLayoutStart - e.renderStart : 0), scripts: [...(e.scripts || [])].sort((a, b) => b.duration - a.duration).slice(0, 3).map((x) => `${Math.round(x.duration)}ms ${x.invoker || ''} ${x.sourceFunctionName || ''}@${(x.sourceURL || '').split('/').pop()}:${x.sourceCharPosition}`) }); }).observe({ type: 'long-animation-frame', buffered: false });
  } catch { /* no LoAF */ }
  addEventListener('error', () => window.__errFrames++);
});
await page.goto(process.env.GAME_URL || 'http://localhost:5199/?noacts', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
await page.evaluate((sc) => {
  const G = window.__GAME__;
  G.player.takeDamage = () => {};   // invulnerable: the run must reach every armor
  G.player.position.set(0, 2, 300);
  if (sc === 'leviathan') { G.missions.index = 2; G.missions.startNext(); }
  else { G.missions.index = 0; G.missions.startNext(); G.missions._spawnDrones(14); }
}, scenario);
if (HEADED && process.env.MUTE !== '0') await page.evaluate(() => { window.__GAME__.audio.setMasterVolume?.(0); });   // processing still runs, speakers stay quiet
await page.waitForTimeout(3000);
const suits = (process.env.SUITS || '0,1,2,3,4,5,6,7,8,9').split(',').map(Number);
const actions = [['LMB-foot', 'lmb', false], ['LMB-fly', 'lmb', true], ['RMB', 'rmb', true], ['E', 'KeyE', true], ['Q', 'KeyQ', true], ['E-foot', 'KeyE', false]];
const rows = [];
for (const si of suits) {
  await page.evaluate((i) => { const G = window.__GAME__; G.player.switchSuit(i); G.player.health = 1e6; G.player.energy = 1e6; }, si);
  await page.waitForTimeout(600);
  for (const [name, btn, fly] of actions) {
    await page.evaluate(([b, fly]) => {
      const G = window.__GAME__, I = G.input, p = G.player;
      const air = !p.grounded && !p.jumping;
      if (fly && !air) { p.position.y += 40; p._takeOff(); }
      if (!fly && air) { p.position.y = 0.5; p.velocity.set(0, -5, 0); }
      p.energy = p.def.stats.maxEnergy;
      window.__ft.length = 0; window.__errFrames = 0; window.__gl0 = { ...window.__gl }; window.__loaf.length = 0; const au = window.__GAME__.audio; window.__ps0 = au?.ctx?.playoutStats ? { f: au.ctx.playoutStats.fallbackFramesEvents, d: au.ctx.playoutStats.fallbackDuration } : null; window.__aums = 0; window.__aumax = 0; { const r = G.renderer.info; window.__ri0 = [r.programs.length, r.memory.geometries, r.memory.textures]; window.__progs0 = new Set(r.programs.map((x) => x.cacheKey)); } window.__au0 = { ...window.__au };
      if (b === 'lmb') { I.firePrimary = true; I.presses[0] = performance.now(); }
      else if (b === 'rmb') { I.fireSecondary = true; I.presses[2] = performance.now(); }
      else { I.keys.add(b); I.presses[b] = performance.now(); }
    }, [btn, fly]);
    const errBefore = errs.length;
    const t0 = Date.now();
    await page.waitForTimeout(HOLD * 1000);
    const wall = Date.now() - t0;
    const r = await page.evaluate((b) => {
      const G = window.__GAME__, I = G.input;
      if (b === 'lmb') I.firePrimary = false; else if (b === 'rmb') I.fireSecondary = false; else I.keys.delete(b);
      const ft = window.__ft.slice(), a = window.__au, a0 = window.__au0;
      const au = G.audio, tap = au?._tapBuf; let nan = 0, peak = 0;
      if (au?.tap) { au.tap.getFloatTimeDomainData(tap); for (const v of tap) { if (!Number.isFinite(v)) nan++; else peak = Math.max(peak, Math.abs(v)); } }
      const ri = G.renderer.info; const old = [...window.__progs0].map((k) => k.split(',')); const newProgs = ri.programs.filter((x) => !window.__progs0.has(x.cacheKey)).map((x) => {
        const a = x.cacheKey.split(','); let best = null, bd = 1e9;
        for (const b of old) { if (b[0] !== a[0] || b.length !== a.length) continue; let d = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++; if (d < bd) { bd = d; best = b; } }
        const diff = best ? a.map((v, i) => (v !== best[i] ? `#${i}:${best[i]}->${v}` : null)).filter(Boolean).join(' ') : 'no-match';
        return a[0] + ' ' + diff; }); const gpu = `prog+${ri.programs.length - window.__ri0[0]}(${ri.programs.length}) geo+${ri.memory.geometries - window.__ri0[1]} tex+${ri.memory.textures - window.__ri0[2]}`;
      const gl = window.__gl, gl0 = window.__gl0; const links = `link+${gl.link - gl0.link}/${Math.round(gl.ms - gl0.ms)}ms`;
      const cr = au?.comp ? `${au.comp.reduction.toFixed(1)}/${au.limiter.reduction.toFixed(1)}dB` : '';
      const auE = G.audio, ps = auE?.ctx?.playoutStats, ps0 = window.__ps0;
      const under = ps && ps0 ? `fb+${ps.fallbackFramesEvents - ps0.f}/${Math.round(ps.fallbackDuration - ps0.d)}ms lat${Math.round(ps.averageLatency)}` : 'n/a';
      return { newProgs, under, loaf: window.__loaf.slice(0, 3), auMain: `${Math.round(window.__aums)}ms/max${window.__aumax.toFixed(1)}`, links, gpu, cr, aud: au?.ctx ? `${au.ctx.state}/nan${nan}/pk${peak.toFixed(3)}/heal${au.healed || 0}/v${au.voices}` : 'noctx', frames: ft.length, max: Math.round(Math.max(0, ...ft)), avg: +(ft.reduce((x, y) => x + y, 0) / Math.max(1, ft.length)).toFixed(1),
        made: a.made - a0.made, pan: a.panners - a0.panners, live: a.started - a.ended, errFrames: window.__errFrames, air: !G.player.grounded && !G.player.jumping, st: [G.state, G.weapons.beam.state, G.player.combat.owner ? (G.player.combat.owner.id || G.player.combat.owner.constructor?.name || 'own') : '-', G.weapons.abilities.active ? (G.weapons.abilities.active.id || 'act') : '-', Math.round(G.player.energy), G.player.dead ? 'DEAD' : ''].join('/'),
        ctx: window.__GAME__.audioState?.() };
    }, btn);
    await page.waitForTimeout(1500);
    const newErr = errs.slice(errBefore);
    rows.push({ suit: si, act: name, ...r, wall, err: newErr.length ? newErr[0].slice(0, 220) : '' });
    console.log(JSON.stringify(rows[rows.length - 1]));
  }
}
const audio = await page.evaluate(() => ({ au: window.__au }));
console.log('AUDIO TOTAL', JSON.stringify(audio));
const uniq = [...new Set(errs.map((e) => e.slice(0, 300)))];
console.log('UNIQUE ERRORS', uniq.length); for (const e of uniq.slice(0, 15)) console.log(' -', e);
await browser.close();

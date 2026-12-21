// JARVIS neural voice: downloads the Piper models (needs network, ~60 MB per
// voice, cached afterwards), speaks one line per language through the game's
// hud.jarvis and checks synthesis time, length and that the voice is male
// (median F0 by autocorrelation, adult male ~85–155 Hz).
//   node scripts/dev/jarvisneural.mjs
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (/jarvis voice|error|\[tts\]/i.test(m.text())) console.log('console:', m.text()); });
await page.goto(process.env.GAME_URL || 'http://localhost:5199/', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
const G = (f, a) => page.evaluate(f, a);
const ok = []; const check = (name, cond) => { ok.push(!!cond); console.log(cond ? 'OK  ' : 'FAIL', name); };

const f0 = (pcm, rate) => {   // median F0 over voiced 40 ms frames
  const N = Math.round(rate * 0.04), out = [];
  for (let s = 0; s + N < pcm.length; s += N) {
    let e = 0; for (let i = 0; i < N; i++) e += pcm[s + i] ** 2;
    if (e / N < 1e-3) continue;
    let best = 0, lag = 0;
    for (let L = Math.round(rate / 400); L <= Math.round(rate / 60); L++) {
      let c = 0, n1 = 0, n2 = 0;
      for (let i = 0; i < N - L; i++) { c += pcm[s + i] * pcm[s + i + L]; n1 += pcm[s + i] ** 2; n2 += pcm[s + i + L] ** 2; }
      c /= Math.sqrt(n1 * n2) || 1;
      if (c > best) { best = c; lag = L; }
    }
    if (best > 0.6) out.push(rate / lag);
  }
  out.sort((a, b) => a - b);
  return out.length ? out[out.length >> 1] : 0;
};

for (const [lang, voice, line] of [['pt', 'pt_BR-faber-medium', 'Reactor power critical, sir.'], ['en', 'en_GB-vctk-medium#p243', 'All systems online. Welcome back, sir.']]) {
  await G(async (l) => { (await import('/src/i18n/index.js')).setLang(l); }, lang);
  const t0 = Date.now();
  await G(async () => (await import('/src/jarvisVoice.js')).jarvisVoice.prepare());
  for (let i = 0; i < 240; i++) {
    const r = await G(async (v) => { const j = (await import('/src/jarvisVoice.js')).jarvisVoice; return { ready: !!j.ready[v], p: j.progress[v] || 0 }; }, voice);
    if (r.ready) break;
    if (i % 10 === 0) console.log(`  ${voice} download ${Math.round(r.p * 100)}%`);
    await page.waitForTimeout(1000);
  }
  console.log(`  ${voice} ready after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await G(async (l) => { const j = (await import('/src/jarvisVoice.js')).jarvisVoice; j.last = null; j.recent.clear(); window.__GAME__.hud.jarvis(l); }, line);
  let last = null;
  for (let i = 0; i < 30 && !last; i++) { await page.waitForTimeout(500); last = await G(async () => { const l = (await import('/src/jarvisVoice.js')).jarvisVoice.last; return l && { text: l.text, voice: l.voice, rate: l.rate, synthMs: Math.round(l.synthMs), pcm: Array.from(l.pcm) }; }); }
  if (!last) { check(`${lang}: neural line synthesized`, false); continue; }
  const dur = last.pcm.length / last.rate, hz = f0(Float32Array.from(last.pcm), last.rate);
  console.log(`  ${lang}: "${last.text}" voice=${last.voice} ${dur.toFixed(2)} s audio, synth ${last.synthMs} ms, F0 ≈ ${hz.toFixed(0)} Hz`);
  check(`${lang}: spoken in the game language`, lang === 'pt' ? /senhor/.test(last.text) : /sir/.test(last.text));
  check(`${lang}: neural voice ${voice}`, last.voice === voice);
  check(`${lang}: male register (raw model output, F0 80–160 Hz)`, hz > 80 && hz < 160);
  check(`${lang}: first sentence ready in under 1.5 s`, last.synthMs < 1500 && dur > 0.8);
}
await G(async () => (await import('/src/i18n/index.js')).setLang('en'));
console.log(errors.length ? errors.join('\n') : 'no page errors');
console.log(`${ok.filter(Boolean).length}/${ok.length} passed`);
await browser.close();
process.exit(ok.every(Boolean) ? 0 : 1);

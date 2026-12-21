// Fits the per-voice EQ of the JARVIS voices (src/jarvisVoice.js VOICE_PROFILES
// .eq) so the rendered output of every language has the same long-term
// spectrum: the TARGET bands below (dB re. total 50–9000 Hz, speech frames),
// measured on the reference recording's speech with a 95 Hz high-pass.
// Prints the fitted gains to paste into VOICE_PROFILES.
//   node scripts/dev/jarvisfit.mjs [iterations=4]
import { chromium } from 'playwright';

const ITER = +(process.argv[2] || 4);
const EDGES = [[50, 150], [150, 300], [300, 600], [600, 1200], [1200, 2500], [2500, 4000], [4000, 6000], [6000, 9000]];
const TARGET = [-15.2, -6.7, -4.3, -6.3, -12.6, -16.9, -13.0, -15.4];
const LINE = { en: 'Good evening, sir. All systems are online and the reactor is stable. I have taken the liberty of marking the targets on your display. Shall I prepare the suit?',
  pt: 'Boa noite, senhor. Todos os sistemas estão online e o reator está estável. Tomei a liberdade de marcar os alvos no seu visor. Devo preparar a armadura?' };

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } }
  }
}
function ltas(pcm, sr) {
  // 95 Hz 2nd-order high-pass twice, like the reference analysis
  let x = Float32Array.from(pcm);
  for (let pass = 0; pass < 2; pass++) {
    const w0 = 2 * Math.PI * 95 / sr, al = Math.sin(w0) / (2 * Math.SQRT1_2), c = Math.cos(w0);
    const b0 = (1 + c) / 2, b1 = -(1 + c), b2 = (1 + c) / 2, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
    x = y;
  }
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  const N = 4096, spec = new Float64Array(N / 2 + 1); let frames = 0;
  for (let s = 0; s + N < x.length; s += N / 4) {
    let e = 0; for (let i = 0; i < N; i++) e += (x[s + i] / pk) ** 2;
    if (Math.sqrt(e / N) < 0.03) continue;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) re[i] = x[s + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
    fft(re, im); for (let k = 0; k <= N / 2; k++) spec[k] += re[k] ** 2 + im[k] ** 2; frames++;
  }
  const hz = (k) => k * sr / N; let tot = 0;
  for (let k = 0; k <= N / 2; k++) if (hz(k) > 50 && hz(k) < 9000) tot += spec[k];
  return EDGES.map(([a, b]) => { let s = 0; for (let k = 0; k <= N / 2; k++) if (hz(k) >= a && hz(k) < b) s += spec[k]; return 10 * Math.log10(s / tot); });
}

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage();
if (process.env.EN) await page.addInitScript((k) => localStorage.setItem('ironman.jarvisVoice.en', k), process.env.EN);
await page.goto(process.env.GAME_URL || 'http://localhost:5199/', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
for (const lang of process.env.EN ? ['en'] : ['en', 'pt']) {
  let eq = await page.evaluate(async (l) => { const m = await import('/src/jarvisVoice.js'); return m.jarvisVoice.profile(l).eq; }, lang);
  for (let it = 0; it <= ITER; it++) {
    const r = await page.evaluate(async ({ l, text, eq }) => { const { jarvisVoice } = await import('/src/jarvisVoice.js'); const o = await jarvisVoice.renderOffline(text, l, eq); return { rate: o.rate, pcm: Array.from(o.pcm) }; }, { l: lang, text: LINE[lang], eq });
    const L = ltas(r.pcm, r.rate), err = L.map((v, i) => TARGET[i] - v);
    const rms = Math.sqrt(err.reduce((a, b) => a + b * b, 0) / err.length);
    console.log(`${lang} it${it}  err ${rms.toFixed(2)} dB  bands [${L.map((v) => v.toFixed(1)).join(', ')}]`);
    if (it === ITER) break;
    eq = eq.map((g, i) => Math.max(-12, Math.min(12, g + 0.8 * err[i])));
    const mean = eq.slice(1, 6).reduce((a, b) => a + b, 0) / 5;   // keep the speech band level
    eq = eq.map((g) => +(g - mean).toFixed(1));
  }
  console.log(`${lang} fitted eq: [${eq.join(', ')}]`);
}
await browser.close();

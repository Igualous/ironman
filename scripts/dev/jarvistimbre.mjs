// JARVIS timbre match: renders the same line in English and Portuguese through
// the full voice chain (synthesis + per-voice pitch/EQ + shared processing,
// OfflineAudioContext) and writes WAVs to compare: pitch and tonal balance of
// both languages should line up (and with a reference recording, if given to
// an analysis script). Needs network the first time (voice models).
//   node scripts/dev/jarvistimbre.mjs [outDir]
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'fs';

const out = process.argv[2] || '/tmp/jarvis-timbre';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(process.env.GAME_URL || 'http://localhost:5199/', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
const LINE = { en: 'Good evening, sir. All systems are online and the reactor is stable. I have taken the liberty of marking the targets on your display. Shall I prepare the suit?',
  pt: 'Boa noite, senhor. Todos os sistemas estão online e o reator está estável. Tomei a liberdade de marcar os alvos no seu visor. Devo preparar a armadura?' };
const wav = (pcm, rate) => {
  const n = pcm.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  let pk = 0; for (const v of pcm) pk = Math.max(pk, Math.abs(v));
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round((pcm[i] / (pk || 1)) * 0.9 * 32767), 44 + i * 2);
  return b;
};
for (const lang of ['en', 'pt']) {
  const r = await page.evaluate(async ({ lang, text }) => {
    const { jarvisVoice } = await import('/src/jarvisVoice.js');
    const o = await jarvisVoice.renderOffline(text, lang);
    return { rate: o.rate, pcm: Array.from(o.pcm) };
  }, { lang, text: LINE[lang] });
  writeFileSync(`${out}/jarvis-${lang}.wav`, wav(r.pcm, r.rate));
  console.log(`${out}/jarvis-${lang}.wav  ${(r.pcm.length / r.rate).toFixed(1)} s`);
}
await browser.close();

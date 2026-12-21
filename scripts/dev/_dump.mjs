import { chromium } from 'playwright';
import { writeFileSync } from 'fs';
const [out, ...voices] = process.argv.slice(2);
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const page = await browser.newPage();
await page.goto('http://localhost:5199/', { waitUntil: 'domcontentloaded' });
const EN = 'Good evening, sir. All systems are online and the reactor is stable. I have taken the liberty of marking the targets on your display. Shall I prepare the suit?';
const PT = 'Boa noite, senhor. Todos os sistemas estão online e o reator está estável. Tomei a liberdade de marcar os alvos no seu visor. Devo preparar a armadura?';
for (const voice of voices) {
  const text = voice.startsWith('pt') ? PT : EN;
  const r = await page.evaluate(async ({ voice, text }) => {
    window.__w ||= new Worker('/src/voice/tts.worker.js', { type: 'module' });
    const w = window.__w;
    return await new Promise((res) => {
      const parts = []; let rate = 0;
      w.onmessage = (e) => { const m = e.data;
        if (m.type === 'ready') w.postMessage({ type: 'speak', id: 1, voice, text, speed: 1 });
        if (m.type === 'audio') { parts.push(Array.from(m.pcm)); rate = m.rate; if (m.last) res({ rate, pcm: parts.flat() }); }
        if (m.type === 'error') res({ err: m.msg }); };
      w.postMessage({ type: 'load', voice });
    });
  }, { voice, text });
  if (r.err) { console.log(voice, r.err); continue; }
  const n = r.pcm.length, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(r.rate, 24); buf.writeUInt32LE(r.rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(r.pcm[i] * 32767))), 44 + i * 2);
  writeFileSync(`${out}/${voice.replace('#', '_')}.wav`, buf); console.log(voice, (n / r.rate).toFixed(1), 's');
}
await browser.close();

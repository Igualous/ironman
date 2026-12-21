// JARVIS voice in Free Roam: speechSynthesis is stubbed to record utterances;
// checks the language follows the game setting, the voice choice, the text
// normalization, the queue/dedupe and the voice toggle.
//   node scripts/dev/jarvisvoice.mjs
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.addInitScript(() => {
  delete window.Worker;   // system-voice fallback path (the neural voice is scripts/dev/jarvisneural.mjs)
  const V = (name, lang, localService = true) => ({ name, lang, localService, voiceURI: name, default: false });
  const voices = [
    V('Google US English', 'en-US', false), V('Google UK English Female', 'en-GB', false), V('Google UK English Male', 'en-GB', false),
    V('Microsoft Zira - English (United States)', 'en-US'), V('Google português do Brasil', 'pt-BR', false),
    V('Microsoft Maria - Portuguese (Brazil)', 'pt-BR'), V('Microsoft Daniel - Portuguese (Brazil)', 'pt-BR'),
  ];
  window.__said = [];
  const synth = { speaking: false, pending: false, getVoices: () => voices, addEventListener() {}, cancel() { synth.speaking = false; }, pause() {}, resume() {},
    speak(u) { window.__said.push({ text: u.text, voice: u.voice?.name, lang: u.lang, pitch: u.pitch, rate: u.rate }); synth.speaking = true;
      setTimeout(() => u.onstart?.(), 10); setTimeout(() => { synth.speaking = false; u.onend?.(); }, 300); } };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
});
await page.goto(process.env.GAME_URL || 'http://localhost:5199/', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(9000);
const G = (f, a) => page.evaluate(f, a);
const ok = []; const check = (name, cond) => { ok.push(!!cond); console.log(cond ? 'OK  ' : 'FAIL', name); };

let said = await G(() => window.__said);
console.log('boot lines:', JSON.stringify(said, null, 0));
check('boot JARVIS lines spoken in English', said.some((s) => /welcome back, sir/i.test(s.text)));
check('English uses the British male voice', said.every((s) => s.voice === 'Google UK English Male' && s.lang === 'en-GB'));
check('low, measured delivery', said.every((s) => s.pitch < 1 && s.rate <= 1.05));

await G(() => { window.__said.length = 0; const h = window.__GAME__.hud; h.jarvis('Checkpoint 3 of 8.'); h.jarvis('Checkpoint 3 of 8.'); h.jarvis('Reactor at 40% — distance 120m'); h.jarvis('Hello', 'BASTION'); });
await page.waitForTimeout(2500);
said = await G(() => window.__said.map((s) => s.text));
console.log('said:', said);
check('duplicate line spoken once', said.filter((s) => /Checkpoint 3/.test(s)).length === 1);
check('units read in full words', said.some((s) => /40 percent, distance 120 metres\./.test(s)));
check('non-JARVIS senders stay silent', !said.some((s) => /Hello/.test(s)));

await G(async () => { window.__said.length = 0; const i18n = await import('/src/i18n/index.js'); i18n.setLang('pt'); window.__GAME__.hud.jarvis('Weapons are locked inside the tower, sir.'); window.__GAME__.hud.jarvis('Reactor power critical, sir.'); });
await page.waitForTimeout(2000);
said = await G(() => window.__said);
console.log('pt:', JSON.stringify(said));
check('Portuguese speech follows the language setting', said.length >= 1 && said.every((s) => /^pt/.test(s.lang)) && !said.some((s) => /sir\b/.test(s.text)));
check('Portuguese uses a male voice', said.every((s) => s.voice === 'Microsoft Daniel - Portuguese (Brazil)'));

await G(() => { window.__said.length = 0; localStorage.setItem('ironman.voice', 'off'); window.__GAME__.hud.jarvis('Mission complete. Armor and reactor restored.'); });
await page.waitForTimeout(800);
check('voice toggle off silences it', (await G(() => window.__said.length)) === 0);
await G(async () => { localStorage.removeItem('ironman.voice'); (await import('/src/i18n/index.js')).setLang('en'); });

console.log(errors.length ? errors.join('\n') : 'no page errors');
console.log(`${ok.filter(Boolean).length}/${ok.length} passed`);
await browser.close();
process.exit(ok.every(Boolean) && !errors.length ? 0 : 1);

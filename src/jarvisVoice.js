// ---------------------------------------------------------------------------
// JARVIS voice for Free Roam: every HUD feed line from JARVIS is also spoken,
// in the language the game is set to (t() translates the English source line).
//   - voice: a neural male voice (Piper VITS, run in src/voice/tts.worker.js):
//     British English (alan) or Brazilian Portuguese (faber). Browsers rarely
//     ship a male pt-BR system voice, so this does not rely on them; the model
//     downloads once (~60 MB, cached) and prepare() starts it from the menu.
//     Until it is ready, English uses a male en-GB system voice when there is
//     one; Portuguese stays text-only rather than use a female voice.
//   - delivery: slower length scale, low noise (steady, flat), playback a touch
//     low — the formal, measured diction of the films;
//   - robotic colour: the neural audio goes through WebAudio (EQ, a short
//     metallic comb, compression), framed by a digital comm chirp, a faint
//     carrier hum and a close tick; game audio ducks a little meanwhile.
// Text is normalized for speech (units, percentages, dashes, markup) so it is
// read out in full words.
//
// Queue: one line at a time, at most 3 waiting; waiting lines older than 7 s
// are dropped (they describe a moment that has passed) and the same line is
// not repeated within 12 s. It never talks over the Story dialogue.
// Off with the same voice toggle as the Story (localStorage 'ironman.voice').
// ---------------------------------------------------------------------------
import { audio } from './audio.js';
import { t, getLang, onLang } from './i18n/index.js';
import { settings } from './settings.js';

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
const VOICE_KEY = 'ironman.voice';
const MAX_WAIT = 3;
const STALE = 7;        // s
const REPEAT = 12;      // s

// higher = better. Known male voices of each platform (Chrome/Google, Edge
// natural voices, Windows, macOS, espeak) — female names are rejected
const FEMALE = /female|woman|zira|samantha|victoria|karen|susan|hazel|libby|sonia|maisie|jenny|aria|fiona|moira|tessa|serena|kate|stephanie|amy|emma|francisca|maria|luciana|joana|leila|thalita|brenda|elza|giovanna|leticia|manuela|yara|camila|vitoria|helena|raquel|fernanda/i;
const PREFER = {
  en: [
    [/ryan|thomas|george|oliver|arthur|daniel|alfie|elliot|ethan|noah|guy/i, 6],
    [/uk english male|english \(united kingdom\)|en-gb/i, 3],
    [/natural|neural|online|premium|enhanced/i, 2],
    [/male/i, 1],
  ],
  pt: [
    [/antonio|ant[oô]nio|donato|fabio|f[aá]bio|julio|j[uú]lio|nicolau|valerio|val[eé]rio|humberto|daniel|felipe|duarte|cristiano/i, 6],
    [/natural|neural|online|premium|enhanced/i, 2],
    [/male|masculino/i, 1],
  ],
};

function pickVoice(lang) {
  if (!synth) return null;
  const all = synth.getVoices();
  const pool = all.filter((v) => (lang === 'pt' ? /^pt/i.test(v.lang) : /^en/i.test(v.lang)));
  if (!pool.length) return null;
  // male only when the name says so (a known male voice or "male"): a voice
  // like "Google português do Brasil" is female without saying it
  const MALE_NAME = PREFER[lang][0][0];
  const isMale = (v) => !FEMALE.test(v.name) && (MALE_NAME.test(v.name) || /\bmale\b|masculino/i.test(v.name));
  let best = null, bestScore = -1e9;
  for (const v of pool) {
    let s = 0;
    const id = `${v.name} ${v.lang}`;
    for (const [re, w] of PREFER[lang]) if (re.test(id)) s += w;
    if (FEMALE.test(v.name)) s -= 20;
    if (isMale(v)) s += 10;
    if (lang === 'en' && /en[-_]GB/i.test(v.lang)) s += 4;
    if (lang === 'pt' && /pt[-_]BR/i.test(v.lang)) s += 3;
    if (lang === 'pt' && /pt[-_]PT/i.test(v.lang)) s += 1;
    if (v.localService === false) s += 0.5;   // network voices are the cleaner ones
    if (s > bestScore) { bestScore = s; best = v; }
  }
  // a known male voice keeps its natural register; anything else (only a
  // female voice installed) is pulled down to read as a male, synthetic voice
  return { voice: best, male: isMale(best) };
}

const COMPASS_EN = { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };
const COMPASS_PT = { N: 'norte', NE: 'nordeste', E: 'leste', SE: 'sudeste', S: 'sul', SW: 'sudoeste', W: 'oeste', NW: 'noroeste' };

// read units, numbers and symbols out in full, formal words
function normalize(text, lang) {
  const pt = lang === 'pt';
  let s = String(text)
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/\.{3}/g, '.')
    .replace(/(\d)\s?%/g, pt ? '$1 por cento' : '$1 percent')
    .replace(/(\d)\s?km\b/gi, pt ? '$1 quilômetros' : '$1 kilometres')
    .replace(/(\d)\s?m\b/g, pt ? '$1 metros' : '$1 metres')
    .replace(/(\d)\s?s\b/g, pt ? '$1 segundos' : '$1 seconds')
    .replace(/\bHP\b/g, pt ? 'integridade' : 'integrity')
    // compass abbreviations ("to the NE", "a SW") read as words
    .replace(/\b(to the|a) (N|NE|E|SE|S|SW|W|NW)\b/g, (_, pre, d) => `${pre} ${(pt ? COMPASS_PT : COMPASS_EN)[d]}`)
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (s && !/[.!?]$/.test(s)) s += '.';
  return s;
}

// neural voices (src/voice/tts.worker.js), one character in both languages.
// Each voice is brought to the same pitch (TARGET_F0) by its playback rate —
// the model's own speed is compensated, so the tempo stays `speed` — and to
// the same tonal balance by an EQ per voice (gains at EQ_HZ, dB). Pitch and EQ
// were measured against a reference recording of the character's delivery
// (median F0 ~134 Hz, bright, forward mids): its broad character, not a copy of
// anyone's voice. Shared processing on top (_chain) is identical for all.
// EQ fitted by scripts/dev/jarvisfit.mjs (render, measure, correct; EN=p232 for
// another English voice); scripts/dev/jarvistimbre.mjs writes WAVs to listen to.
// Try another English voice: localStorage['ironman.jarvisVoice.en'] = 'p232' | 'p258' | 'alan'
const TARGET_F0 = 130;
const EQ_HZ = [110, 225, 450, 900, 1800, 3200, 5000, 7500];
const VOICE_PROFILES = {
  p243: { voice: 'en_GB-vctk-medium#p243', f0: 118, speed: 0.92, eq: [-10.2, 1.7, -0.7, 2.4, -0.2, -3.2, 5.5, 9.7] },
  p232: { voice: 'en_GB-vctk-medium#p232', f0: 110, speed: 0.86, eq: [-9.3, -1, 2.6, -3.6, -1, 2.9, -0.1, 8.9] },
  p258: { voice: 'en_GB-vctk-medium#p258', f0: 115, speed: 0.92, eq: [-11.9, 1.4, -0.3, 6.1, -0.2, -7, 3.5, 8.1] },
  alan: { voice: 'en_GB-alan-medium', f0: 95, speed: 0.9, eq: [0, 0, 0, 0, 0, 0, 0, 0] },   // not fitted (previous voice)
  faber: { voice: 'pt_BR-faber-medium', f0: 153, speed: 0.94, eq: [-12.2, -0.4, 1.7, 4, -0.9, -4.4, 6.9, 1.2] },
};
function profileFor(lang) {
  if (lang === 'pt') return VOICE_PROFILES.faber;
  let k = 'p243';
  try { k = localStorage.getItem('ironman.jarvisVoice.en') || k; } catch { /* ignore */ }
  return VOICE_PROFILES[k] && k !== 'faber' ? VOICE_PROFILES[k] : VOICE_PROFILES.p243;
}

class JarvisVoice {
  constructor() {
    this.queue = [];
    this.current = null;
    this.recent = new Map();   // text -> time spoken
    this.sel = null;
    this.hum = null;
    this.worker = null;
    this.ready = {};           // neural voice id -> true once loaded
    this.progress = {};        // neural voice id -> download 0..1
    this.failed = {};
    this.jobs = new Map();     // synthesis id -> callback
    this.seq = 0;
    if (synth) {
      const refresh = () => { this.sel = pickVoice(getLang()); };
      refresh();
      synth.addEventListener?.('voiceschanged', refresh);
    }
    onLang(() => { this.stop(); if (synth) this.sel = pickVoice(getLang()); if (this.worker) this.prepare(); });
  }

  get speaking() { return !!this.current; }

  profile(lang = getLang()) { return profileFor(lang); }

  get enabled() {
    try { return localStorage.getItem(VOICE_KEY) !== 'off'; } catch { return true; }
  }

  // start the neural voice download for the current language (call early, e.g.
  // in the menu, so it is ready by the time Free Roam starts)
  prepare(v = null) {
    if (typeof Worker === 'undefined') return;
    if (!this.worker) {
      try {
        this.worker = new Worker(new URL('./voice/tts.worker.js', import.meta.url), { type: 'module' });
      } catch { this.worker = null; return; }
      this.worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') { this.ready[m.voice] = true; this.progress[m.voice] = 1; }
        else if (m.type === 'progress') this.progress[m.voice] = m.frac;
        else if (m.type === 'audio') this.jobs.get(m.id)?.(m);
        else if (m.type === 'error') {
          if (m.id != null) { const cb = this.jobs.get(m.id); this.jobs.delete(m.id); cb?.(null); }
          else { this.failed[m.voice] = (this.failed[m.voice] || 0) + 1; console.warn('[jarvis voice]', m.voice, m.msg); }
        }
      };
    }
    v ||= profileFor(getLang()).voice;
    if (!this.ready[v] && !this._loading?.[v] && (this.failed[v] || 0) < 3) {
      (this._loading ||= {})[v] = true;
      this.worker.postMessage({ type: 'load', voice: v });
      // a failed load clears the flag so a later prepare() retries
      setTimeout(() => { if (!this.ready[v]) this._loading[v] = false; }, 120000);
    }
  }

  say(text) {
    if (!this.enabled || !text) return;
    this.prepare();
    const lang = getLang();
    const src = t(text);
    if (lang === 'pt' && src === text && /\b(the|sir|is|are|you|your)\b/i.test(text)) {
      // dev aid: a JARVIS line with no Portuguese entry (it would be read in English)
      (window.__jarvisMiss ||= new Set()).add(text);
    }
    const line = normalize(src, lang);
    if (!line) return;
    const now = performance.now() / 1000;
    for (const [k, at] of this.recent) if (now - at > REPEAT) this.recent.delete(k);
    if (this.recent.has(line) || this.queue.some((q) => q.text === line) || this.current?.text === line) return;
    this.queue.push({ text: line, at: now, lang });
    while (this.queue.length > MAX_WAIT) this.queue.shift();
    this._next();
  }

  stop() {
    this.queue.length = 0;
    if (this.current) {
      const c = this.current;
      this.current = null;
      if (c.stopAll) c.stopAll();
      else synth?.cancel();
    }
    this._humOff();
  }

  _next() {
    if (this.current || !this.queue.length) return;
    const now = performance.now() / 1000;
    while (this.queue.length && now - this.queue[0].at > STALE) this.queue.shift();
    const item = this.queue.shift();
    if (!item) return;
    // the Story dialogue (or anything else) is speaking: wait for it
    if (synth && (synth.speaking || synth.pending)) {
      this.queue.unshift(item);
      clearTimeout(this._retry);
      this._retry = setTimeout(() => this._next(), 400);
      return;
    }
    const v = profileFor(item.lang).voice;
    if (this.ready[v] && this._ctx()) return this._neural(item, v);
    // neural voice not there yet: a male system voice of the language if the
    // browser has one (Chrome has en-GB male; pt-BR is usually only female,
    // so Portuguese then waits instead — the line still shows on the HUD)
    if (synth && this.sel?.voice && this.sel.male) return this._system(item);
    if (this.worker && (this.failed[v] || 0) < 3 && this.queue.length < MAX_WAIT) {
      // keep it a little in case the model is about to finish loading
      if (now - item.at < 4) { this.queue.unshift(item); clearTimeout(this._retry); this._retry = setTimeout(() => this._next(), 500); }
    }
  }

  _finish(item) {
    if (item.finished) return;
    item.finished = true;
    clearTimeout(this._guard);
    if (this.current === item) this.current = null;
    this.recent.set(item.text, performance.now() / 1000);
    this._humOff(true);
    setTimeout(() => this._next(), 260);   // a breath between lines
  }

  // the worker sends one sentence at a time: the first plays as soon as it is
  // ready, the next ones are queued on the audio clock right behind it
  _neural(item, voice) {
    this.current = item;
    const P = profileFor(item.lang), prof = { ...P, rate: TARGET_F0 / P.f0 };
    const id = ++this.seq, t0 = performance.now();
    let at = 0, srcs = [], gotLast = false, pending = 0, totalDur = 0;
    const arm = (secs) => { clearTimeout(this._guard); this._guard = setTimeout(() => { this.jobs.delete(id); this._finish(item); }, secs * 1000); };
    arm(9);   // synthesis stalled
    this._chirp();
    item.stopAll = () => { for (const s of srcs) { try { s.onended = null; s.stop(); } catch { /* done */ } } };
    const onPart = (m) => {
      const ctx = this._ctx();
      if (!m || !ctx || this.current !== item) { this.jobs.delete(id); item.stopAll(); if (this.current === item) this._finish(item); return; }
      if (m.part === 0) this.last = { text: item.text, voice, rate: m.rate, pcm: m.pcm, synthMs: performance.now() - t0 };   // dev/test aid
      const buf = ctx.createBuffer(1, m.pcm.length, m.rate);
      buf.copyToChannel(m.pcm, 0);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = prof.rate;     // to the shared pitch
      const dur = buf.duration / prof.rate;
      src.connect(this._chain(ctx, prof));
      const now = ctx.currentTime;
      at = Math.max(at ? at + 0.14 : 0, now + 0.03);   // a short pause between sentences
      if (!srcs.length) this._humOn(dur + 0.5);
      else if (this.hum) this._humExtend(at + dur - now + 0.3);
      src.start(at);
      at += dur;
      totalDur += dur;
      srcs.push(src);
      pending++;
      gotLast ||= m.last;
      src.onended = () => { pending--; if (gotLast && pending === 0) { this.jobs.delete(id); this._finish(item); } };
      // still waiting for more sentences: allow their synthesis time
      arm(at - now + (gotLast ? 2 : 9));
      if (m.last) this.jobs.delete(id);
    };
    this.jobs.set(id, onPart);
    this.worker.postMessage({ type: 'speak', id, voice, text: item.text, speed: prof.speed / prof.rate });
  }

  // processing chain for the neural voice: the voice's own EQ (to the shared
  // timbre), then the same "AI on a comm channel" colour for every voice —
  // rumble cut, a short metallic comb (the faint ring of the films' JARVIS),
  // gentle compression, the voice fader. One chain per (context, voice); also
  // used on an OfflineAudioContext by renderOffline() for measurements.
  _chain(ctx, prof, dest = audio.guard || ctx.destination) {
    this._fx ||= new Map();
    const key = prof.voice, c = this._fx.get(key);
    const level = 0.3 * (settings.get('voice') ?? 0.95);   // lowered twice (user request)
    if (c && c.ctx === ctx) { c.out.gain.value = level; return c.in; }
    const inp = ctx.createGain();
    let node = inp;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 95;
    node = node.connect(hp);
    EQ_HZ.forEach((hz, i) => {
      const f = ctx.createBiquadFilter();
      f.type = i === EQ_HZ.length - 1 ? 'highshelf' : 'peaking';
      f.frequency.value = i === EQ_HZ.length - 1 ? 6000 : hz;
      f.Q.value = 1.1;
      f.gain.value = prof.eq[i] || 0;
      node = node.connect(f);
    });
    const air = ctx.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 10500;
    node = node.connect(air);
    const dly = ctx.createDelay(0.05); dly.delayTime.value = 0.0065;
    const fb = ctx.createGain(); fb.gain.value = 0.3;
    const wet = ctx.createGain(); wet.gain.value = 0.2;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -22; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.12; comp.knee.value = 8;
    const out = ctx.createGain(); out.gain.value = level;
    node.connect(comp);                                  // dry
    node.connect(dly); dly.connect(fb).connect(dly);     // comb
    dly.connect(wet).connect(comp);
    comp.connect(out).connect(dest);
    if (dest === (audio.guard || ctx.destination)) this._fx.set(key, { ctx, in: inp, out });
    return inp;
  }

  // dev/test: synthesize `text` and render it through the full chain offline;
  // resolves { pcm, rate } of what the player would hear
  async renderOffline(text, lang = getLang(), eq = null) {
    const P = profileFor(lang), prof = { ...P, rate: TARGET_F0 / P.f0, ...(eq ? { eq, voice: P.voice + '~' } : {}) };
    this.prepare(P.voice);
    for (let i = 0; !this.ready[P.voice]; i++) {
      if (i > 600) throw new Error(`voice ${P.voice} did not load`);
      await new Promise((r) => setTimeout(r, 300));
    }
    const parts = await new Promise((res) => {
      const id = ++this.seq, got = [];
      this.jobs.set(id, (m) => { if (!m) return res(got); got.push(m); if (m.last) { this.jobs.delete(id); res(got); } });
      this.worker.postMessage({ type: 'speak', id, voice: P.voice, text: normalize(t(text, lang), lang), speed: prof.speed / prof.rate });
    });
    const rate = 44100, len = parts.reduce((n, m) => n + m.pcm.length / m.rate / prof.rate + 0.14, 0.5);
    const octx = new OfflineAudioContext(1, Math.ceil(len * rate), rate);
    const inp = this._chain(octx, prof, octx.destination);
    let at = 0.05;
    for (const m of parts) {
      const b = octx.createBuffer(1, m.pcm.length, m.rate); b.copyToChannel(m.pcm, 0);
      const s = octx.createBufferSource(); s.buffer = b; s.playbackRate.value = prof.rate; s.connect(inp); s.start(at);
      at += b.duration / prof.rate + 0.14;
    }
    const out = await octx.startRendering();
    return { pcm: out.getChannelData(0), rate };
  }

  _system(item) {
    const sel = this.sel;
    const u = new SpeechSynthesisUtterance(item.text);
    u.voice = sel.voice;
    u.lang = sel.voice.lang;
    u.pitch = 0.84;
    u.rate = 0.97;
    u.volume = Math.min(1, (settings.get('voice') ?? 0.95) * Math.max(0.35, settings.get('master') ?? 0.8) * 0.26);   // lowered twice (user request)
    this.current = item;
    const done = () => this._finish(item);
    u.onstart = () => this._humOn(1.5 + item.text.length * 0.075);
    u.onend = done;
    u.onerror = done;
    // Chrome can drop an utterance without onend: never let the queue stall
    this._guard = setTimeout(done, 2500 + item.text.length * 110);
    this._chirp();
    setTimeout(() => {
      if (this.current !== item) return;
      try { synth.speak(u); } catch { done(); }
    }, 140);
  }

  // ---------------------------------------------------- synthetic colour
  _ctx() { return audio.ctx && audio.ctx.state === 'running' ? audio.ctx : null; }

  _chirp() {
    const ctx = this._ctx();
    if (!ctx) return;
    const v = 0.05 * (settings.get('voice') ?? 0.95);
    const t0 = ctx.currentTime;
    // two quick rising digital tones: the "channel open" of a suit AI
    [[1320, 0], [1980, 0.055]].forEach(([f, d]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, t0 + d);
      o.frequency.exponentialRampToValueAtTime(f * 1.12, t0 + d + 0.05);
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(v, t0 + d + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.07);
      o.connect(g).connect(audio.guard || ctx.destination);
      o.start(t0 + d); o.stop(t0 + d + 0.08);
    });
  }

  _humOn(secs) {
    const ctx = this._ctx();
    if (!ctx || this.hum) return;
    audio.setFocus?.('jarvis', secs, { duck: 0.55 });
    const v = 0.012 * (settings.get('voice') ?? 0.95);
    const t0 = ctx.currentTime;
    // a faint band-passed carrier (two detuned saws) with a slow flutter:
    // the voice sits on a synthetic channel rather than in the room
    const a = ctx.createOscillator(), b = ctx.createOscillator(), lfo = ctx.createOscillator();
    const lg = ctx.createGain(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    a.type = 'sawtooth'; a.frequency.value = 110;
    b.type = 'sawtooth'; b.frequency.value = 110.7;
    lfo.frequency.value = 5.5; lg.gain.value = v * 0.35;
    bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 6;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(v, t0 + 0.12);
    lfo.connect(lg).connect(g.gain);
    a.connect(bp); b.connect(bp); bp.connect(g).connect(audio.guard || ctx.destination);
    a.start(t0); b.start(t0); lfo.start(t0);
    this.hum = { a, b, lfo, g };
  }

  _humExtend(secs) {
    audio.setFocus?.('jarvis', secs, { duck: 0.55 });
  }

  _humOff(tick = false) {
    const ctx = this._ctx();
    const h = this.hum;
    this.hum = null;
    if (!ctx) return;
    const t0 = ctx.currentTime;
    if (h) {
      h.g.gain.cancelScheduledValues(t0);
      h.g.gain.setValueAtTime(Math.max(1e-4, h.g.gain.value), t0);
      h.g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
      for (const o of [h.a, h.b, h.lfo]) o.stop(t0 + 0.2);
    }
    if (tick) {
      // soft "channel closed" tick
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(1650, t0);
      o.frequency.exponentialRampToValueAtTime(900, t0 + 0.05);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.03 * (settings.get('voice') ?? 0.95), t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.06);
      o.connect(g).connect(audio.guard || ctx.destination);
      o.start(t0); o.stop(t0 + 0.07);
    }
  }
}

export const jarvisVoice = new JarvisVoice();

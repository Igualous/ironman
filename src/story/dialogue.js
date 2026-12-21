// ---------------------------------------------------------------------------
// Dialogue: subtitles + synthesized voice + lip-sync.
//
// Each speaker has a voice profile. Lines are spoken with the Web Speech API
// when available; the subtitle stays up until the utterance ends (so text and
// audio stay in sync), word-boundary events pulse the speaking actor's jaw,
// and the actor plays a talk gesture. Without speech synthesis (or with voice
// turned off) the line is timed from its length and the jaw flaps on its own.
//
// play(lines)  blocking conversation (awaitable from mission scripts)
// say(who, t)  non-blocking bark during gameplay (queued)
// ---------------------------------------------------------------------------
import { audio } from '../audio.js';
import { t, getLang, onLang } from '../i18n/index.js';
import { settings } from '../settings.js';

export const CAST = {
  tony: { name: 'Tony Stark', color: '#ffb648', pitch: 0.52, rate: 0.96, voice: 'm' },
  yinsen: { name: 'Yinsen', color: '#a6dca0', pitch: 0.82, rate: 0.9, voice: 'm2' },
  pepper: { name: 'Pepper Potts', color: '#ff9fb2', pitch: 1.2, rate: 1.06, voice: 'f' },
  rhodey: { name: 'Rhodey', color: '#8fbcff', pitch: 0.78, rate: 1.0, voice: 'm3' },
  jarvis: { name: 'J.A.R.V.I.S.', color: '#6fe3ff', pitch: 1.0, rate: 1.04, voice: 'gb' },
  stane: { name: 'Obadiah Stane', color: '#e0956a', pitch: 0.55, rate: 0.9, voice: 'm3' },
  raza: { name: 'Raza', color: '#d6c28a', pitch: 0.7, rate: 0.92, voice: 'm2' },
  guard: { name: 'Guard', color: '#c9b98f', pitch: 0.75, rate: 1.05, voice: 'm2' },
  soldier: { name: 'Pvt. Ramirez', color: '#9fc4a0', pitch: 1.05, rate: 1.12, voice: 'm' },
  jimmy: { name: 'Pvt. Jimmy', color: '#b0d0e0', pitch: 1.15, rate: 1.12, voice: 'm' },
  driver: { name: 'Sgt. Pratt', color: '#c0b0a0', pitch: 0.85, rate: 1.05, voice: 'm3' },
  reporter: { name: 'Reporter', color: '#d0d0d0', pitch: 1.25, rate: 1.1, voice: 'f' },
  christine: { name: 'Christine', color: '#d8b8e8', pitch: 1.3, rate: 1.1, voice: 'f' },
  agent: { name: 'Agent Coulson', color: '#b8c8d8', pitch: 0.9, rate: 1.0, voice: 'm' },
  pilot: { name: 'Pilot', color: '#b0c8b0', pitch: 0.9, rate: 1.15, voice: 'm' },
  villager: { name: 'Villager', color: '#e0d0b0', pitch: 0.9, rate: 1.0, voice: 'm2' },
};

const VOICE_KEY = 'ironman.voice';
// pacing: spoken lines run SPEECH_BOOST x faster, and the on-screen reading time
// (used when there is no voice, or as the floor) is short; Space skips a line
const SPEECH_BOOST = 1.28;
const readTime = (text) => Math.max(1.0, 0.45 + text.split(/\s+/).length * 0.19);
const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

function pickVoices() {
  if (!synth) return {};
  const all = synth.getVoices().filter((v) => (getLang() === 'pt' ? /^pt/i.test(v.lang) : /^en/i.test(v.lang)));
  if (!all.length) return {};
  const by = (re) => all.filter((v) => re.test(v.name));
  const female = by(/female|zira|samantha|victoria|karen|susan|hazel|libby|sonia|jenny|aria|fiona|moira|tessa|serena/i);
  const gb = all.filter((v) => /en[-_]GB/i.test(v.lang));
  const male = all.filter((v) => !female.includes(v));
  const masculine = by(/david|alex|daniel|guy|mark|james|fred|thomas|oliver|aaron|male/i);
  const pick = (list, i = 0) => (list.length ? list[i % list.length] : all[i % all.length]);
  return {
    m: masculine[0] || pick(male, 0),
    m2: pick(male, 1),
    m3: pick(male, 2),
    f: pick(female, 0),
    gb: pick(gb.filter((v) => !female.includes(v)), 0) || pick(gb, 0) || pick(male, 0),
  };
}

export class Dialogue {
  constructor(ui) {
    this.ui = ui;
    this.sched = null;       // mission scheduler (game time)
    this.actors = {};        // who -> actor with .talk(on) / .mouthPulse()
    this.voices = {};
    this.enabled = (() => { try { return localStorage.getItem(VOICE_KEY) !== 'off'; } catch { return true; } })();
    this.skipFlag = false;
    this.fast = false;
    this.active = false;
    this.barks = [];
    this.barkLine = null;
    this.current = null;
    if (synth) {
      this.voices = pickVoices();
      synth.onvoiceschanged = () => { this.voices = pickVoices(); };
      onLang(() => { this.voices = pickVoices(); });
    }
  }

  setVoice(on) {
    this.enabled = on;
    try { localStorage.setItem(VOICE_KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
    if (!on) synth?.cancel();
  }

  bind(sched, actors = {}) {
    this.sched = sched;
    this.actors = actors;
  }

  register(who, actor) { this.actors[who] = actor; }

  skip() { this.skipFlag = true; synth?.cancel(); }

  pause(on) {
    if (!synth) return;
    if (on) synth.pause(); else synth.resume();
  }

  stop() {
    synth?.cancel();
    this.ui.subtitle();
    this.barks = [];
    this.barkLine = null;
    this.active = false;
    for (const a of Object.values(this.actors)) a?.talk?.(false);
  }

  _speak(who, text, done) {
    const prof = CAST[who] || CAST.tony;
    const state = { ended: !this.enabled || !synth || this.fast || !synth.getVoices().length, started: false };
    if (!state.ended) {
      const u = new SpeechSynthesisUtterance(t(text).replace(/<[^>]+>/g, '').replace(/—/g, ', '));
      const v = this.voices[prof.voice];
      if (v) u.voice = v;
      u.lang = v?.lang || (getLang() === 'pt' ? 'pt-BR' : 'en-US');
      u.pitch = prof.pitch;
      u.rate = Math.min(2, prof.rate * SPEECH_BOOST);
      u.volume = settings.get('voice');
      u.onstart = () => { state.started = true; };
      u.onboundary = () => { this.actors[who]?.mouthPulse?.(); };
      u.onend = u.onerror = () => { state.ended = true; done?.(); };
      try { synth.speak(u); } catch { state.ended = true; }
    }
    return state;
  }

  // lines: [{ who, text, dur?, shot?: async fn | fn, gesture?, wait? }]
  async play(lines, { radio = false } = {}) {
    this.active = true;
    try {
      for (const line of lines) {
        if (typeof line === 'function') { await line(); continue; }
        await this.line(line, radio);
      }
    } finally {
      this.active = false;
      this.ui.subtitle();
    }
  }

  async line(line, radio = false) {
    const { who, text } = line;
    const prof = CAST[who] || { name: who, color: '#fff' };
    if (line.shot) line.shot();
    const actor = this.actors[who];
    actor?.talk?.(true, line.gesture);
    if (radio || line.radio) audio.ui?.(1400, 0.04);
    this.ui.subtitle(prof.name, prof.color, text);
    this.skipFlag = false;
    const minDur = line.dur ? line.dur * 0.7 : readTime(t(text));
    const start = this.sched.time;
    const sp = this._speak(who, text);
    // wait for the speech to end, but never shorter than the reading time
    // (scaled down when the voice actually finished) and never forever
    await this.sched.until(() => {
      const t = this.sched.time - start;
      if (this.skipFlag) return true;
      if (this.fast) return t > Math.min(0.5, minDur * 0.25);
      // voice never started (no voices installed, autoplay policy): read time
      if (!sp.ended && !sp.started && t > 1.2) return t > minDur;
      if (!sp.ended) return t > minDur * 2.5 + 3;
      return t > (sp.started ? Math.min(minDur, 0.55) : minDur);
    });
    if (!sp.ended) synth?.cancel();
    actor?.talk?.(false);
    if (line.wait) await this.sched.wait(line.wait);
  }

  // non-blocking line during gameplay
  say(who, text, opts = {}) {
    if (opts.priority) this.barks.unshift({ who, text });
    else this.barks.push({ who, text });
  }

  update() {
    if (!this.sched) return;
    if (this.active) return;
    if (this.barkLine) {
      const b = this.barkLine;
      if ((b.sp.ended && this.sched.time - b.start > Math.min(b.dur, 0.7)) || this.sched.time - b.start > b.dur * 2.5 + 2) {
        this.actors[b.who]?.talk?.(false);
        this.ui.subtitle();
        this.barkLine = null;
      }
      return;
    }
    const next = this.barks.shift();
    if (!next) return;
    const prof = CAST[next.who] || { name: next.who, color: '#fff' };
    this.ui.subtitle(prof.name, prof.color, next.text);
    this.actors[next.who]?.talk?.(true);
    const dur = readTime(t(next.text));
    this.barkLine = { ...next, start: this.sched.time, dur, sp: this._speak(next.who, next.text) };
  }

  get busy() { return this.active || !!this.barkLine || this.barks.length > 0; }
}

import { audio } from '../audio.js';

// ---------------------------------------------------------------------------
// Story sound design on top of the shared Web Audio engine: gunfire,
// ricochets, flamethrower, forge tools, vehicle engines, location ambience
// beds and a small procedural score (drones, pulses, chord swells) whose mood
// the mission scripts switch between.
// ---------------------------------------------------------------------------
const A = audio;
const ok = () => !!A.ctx;

export const sfx = {
  gunshot(pos, { heavy = false, dist = 1 } = {}) {
    if (!ok() || !A._budget()) return;
    const t = A.ctx.currentTime;
    const s = A._src(A.noise), f = A._filter('lowpass', heavy ? 2200 : 4200), g = A._gain();
    f.frequency.exponentialRampToValueAtTime(500, t + 0.12);
    A._env(g.gain, t, 0.001, (heavy ? 0.9 : 0.6) / Math.max(1, dist * 0.3), heavy ? 0.22 : 0.14);
    s.connect(f).connect(g); A._out(g, { pos, wet: 0.35, refDist: 10 });
    s.start(t); s.stop(t + 0.3);
    const o = A._osc('sine', heavy ? 90 : 140), og = A._gain();
    o.frequency.exponentialRampToValueAtTime(40, t + 0.1);
    A._env(og.gain, t, 0.001, heavy ? 0.6 : 0.35, 0.12);
    o.connect(og); A._out(og, { pos, wet: 0.2, refDist: 10 });
    o.start(t); o.stop(t + 0.16);
  },

  ricochet(pos) {
    if (!ok() || !A._budget()) return;
    const t = A.ctx.currentTime;
    const o = A._osc('sine', 2400 + Math.random() * 1600), g = A._gain();
    o.frequency.exponentialRampToValueAtTime(700 + Math.random() * 400, t + 0.25);
    A._env(g.gain, t, 0.002, 0.06, 0.25);
    o.connect(g); A._out(g, { pos, wet: 0.3 });
    o.start(t); o.stop(t + 0.3);
  },

  // bullet striking armor: bright metallic ping
  ping(pos) {
    if (!ok() || !A._budget()) return;
    const t = A.ctx.currentTime;
    for (const fr of [1900, 3100, 4700]) {
      const o = A._osc('sine', fr * (0.9 + Math.random() * 0.2)), g = A._gain();
      A._env(g.gain, t, 0.001, 0.07, 0.18);
      o.connect(g); A._out(g, { pos, wet: 0.15 });
      o.start(t); o.stop(t + 0.22);
    }
  },

  thud(pos, amt = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const o = A._osc('sine', 70), g = A._gain();
    o.frequency.exponentialRampToValueAtTime(30, t + 0.25);
    A._env(g.gain, t, 0.003, 0.6 * amt, 0.3);
    o.connect(g); A._out(g, { pos, wet: 0.25 });
    o.start(t); o.stop(t + 0.35);
    A.clank(0.4 * amt);
  },

  hammer() { if (ok()) { A.clank(0.9); this.thud(null, 0.3); } },

  weldTick() {
    if (!ok() || !A._budget()) return;
    const t = A.ctx.currentTime;
    const s = A._src(A.noise), f = A._filter('bandpass', 3500 + Math.random() * 2000, 2), g = A._gain();
    A._env(g.gain, t, 0.002, 0.08, 0.06);
    s.connect(f).connect(g); A._out(g, { wet: 0.05 });
    s.start(t); s.stop(t + 0.1);
  },

  success() { if (ok()) { A.ui(660, 0.08); setTimeout(() => A.ui(990, 0.08), 80); } },
  error() { if (ok()) { A.ui(220, 0.12); setTimeout(() => A.ui(180, 0.12), 90); } },
  zap() {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const o = A._osc('sawtooth', 120), f = A._filter('bandpass', 900, 3), g = A._gain();
    o.frequency.setValueAtTime(120, t);
    for (let i = 0; i < 6; i++) o.frequency.setValueAtTime(80 + Math.random() * 300, t + i * 0.03);
    A._env(g.gain, t, 0.002, 0.2, 0.25);
    o.connect(f).connect(g); A._out(g, { wet: 0.1 });
    o.start(t); o.stop(t + 0.3);
  },

  // ---------------- loops ----------------
  // returns { set(level, pitch), stop() }
  loop(kind) {
    if (!ok()) return { set() {}, stop() {} };
    const t = A.ctx.currentTime;
    const g = A._gain(0);
    let nodes = [];
    let pitchParam = null;
    if (kind === 'flame') {
      const s = A._src(A.brown || A.noise, true, 1), f = A._filter('lowpass', 900, 0.8), s2 = A._src(A.noise, true), f2 = A._filter('bandpass', 2500, 1.2), g2 = A._gain(0.25);
      s.connect(f).connect(g); s2.connect(f2).connect(g2).connect(g);
      s.start(t); s2.start(t); nodes = [s, s2]; pitchParam = f.frequency;
    } else if (kind === 'engine') {
      const o = A._osc('sawtooth', 48), o2 = A._osc('square', 24), f = A._filter('lowpass', 260, 2), g2 = A._gain(0.4);
      o.connect(f); o2.connect(g2).connect(f); f.connect(g);
      o.start(t); o2.start(t); nodes = [o, o2]; pitchParam = o.frequency;
      g.userData = { o2 };
    } else if (kind === 'wind') {
      const s = A._src(A.noise, true, 0.5), f = A._filter('bandpass', 500, 0.5);
      s.connect(f).connect(g); s.start(t); nodes = [s]; pitchParam = f.frequency;
    } else if (kind === 'cave') {
      const s = A._src(A.brown || A.noise, true, 0.4), f = A._filter('lowpass', 180, 0.7);
      const o = A._osc('sine', 55), og = A._gain(0.15);
      s.connect(f).connect(g); o.connect(og).connect(g);
      s.start(t); o.start(t); nodes = [s, o]; pitchParam = f.frequency;
    } else if (kind === 'hum') {
      const o = A._osc('sine', 120), o2 = A._osc('sine', 180), g2 = A._gain(0.5);
      o.connect(g); o2.connect(g2).connect(g); o.start(t); o2.start(t); nodes = [o, o2];
    } else if (kind === 'ocean') {
      const s = A._src(A.brown || A.noise, true, 0.6), f = A._filter('lowpass', 600, 0.5), lfo = A._osc('sine', 0.12), lg = A._gain(300);
      lfo.connect(lg).connect(f.frequency);
      s.connect(f).connect(g); s.start(t); lfo.start(t); nodes = [s, lfo];
    } else if (kind === 'weld') {
      const s = A._src(A.noise, true, 1), f = A._filter('bandpass', 4200, 3);
      s.connect(f).connect(g); s.start(t); nodes = [s];
    } else if (kind === 'rotor') {
      const s = A._src(A.noise, true, 1), f = A._filter('lowpass', 300, 1), lfo = A._osc('square', 11), lg = A._gain(0.5);
      const amp = A._gain(0.5);
      lfo.connect(lg).connect(amp.gain);
      s.connect(f).connect(amp).connect(g); s.start(t); lfo.start(t); nodes = [s, lfo];
    }
    A._out(g, { wet: kind === 'cave' ? 0.4 : 0.1, bus: A.amb || A.sfx });
    return {
      set(level, pitch) {
        const now = A.ctx.currentTime;
        g.gain.setTargetAtTime(Math.max(0, level), now, 0.15);
        if (pitch && pitchParam) pitchParam.setTargetAtTime(pitch, now, 0.2);
        if (kind === 'engine' && pitch) g.userData.o2.frequency.setTargetAtTime(pitch / 2, now, 0.2);
      },
      stop() {
        const now = A.ctx.currentTime;
        g.gain.setTargetAtTime(0, now, 0.2);
        setTimeout(() => { for (const n of nodes) { try { n.stop(); } catch { /* already stopped */ } } g.disconnect(); }, 1200);
      },
    };
  },
};

// ---------------------------------------------------------------------------
// Procedural score. Moods crossfade; each is a few detuned oscillator voices
// through a lowpass into the reverb, plus an optional pulse.
// ---------------------------------------------------------------------------
const MOODS = {
  silence: null,
  tension: { root: 55, chord: [0, 3, 7, 10], wave: 'sawtooth', cutoff: 380, pulse: 0, vol: 0.05 },
  somber: { root: 65.4, chord: [0, 3, 7, 12], wave: 'triangle', cutoff: 900, pulse: 0, vol: 0.06 },
  action: { root: 55, chord: [0, 7, 12, 15], wave: 'sawtooth', cutoff: 900, pulse: 2.4, vol: 0.055 },
  heroic: { root: 65.4, chord: [0, 4, 7, 12, 16], wave: 'sawtooth', cutoff: 1500, pulse: 0, vol: 0.05 },
  wonder: { root: 73.4, chord: [0, 4, 7, 11, 14], wave: 'triangle', cutoff: 2200, pulse: 0, vol: 0.05 },
  boss: { root: 49, chord: [0, 1, 7, 12], wave: 'sawtooth', cutoff: 700, pulse: 3.2, vol: 0.06 },
  invasion: { root: 51.9, chord: [0, 5, 7, 12, 15], wave: 'sawtooth', cutoff: 1100, pulse: 3.6, vol: 0.058 },
  assemble: { root: 58.3, chord: [0, 4, 7, 12, 19], wave: 'sawtooth', cutoff: 1900, pulse: 2.0, vol: 0.058 },
};

export const music = {
  cur: null, key: 'silence',
  play(key) {
    if (!ok() || key === this.key) return;
    this.key = key;
    const t = A.ctx.currentTime;
    if (this.cur) {
      const old = this.cur;
      old.g.gain.setTargetAtTime(0, t, 1.2);
      setTimeout(() => { for (const n of old.nodes) { try { n.stop(); } catch { /* */ } } old.g.disconnect(); }, 5000);
      this.cur = null;
    }
    const m = MOODS[key];
    if (!m) return;
    const g = A._gain(0), f = A._filter('lowpass', m.cutoff, 0.6);
    const nodes = [];
    for (const semi of m.chord) {
      for (const det of [-6, 6]) {
        const o = A._osc(m.wave, m.root * Math.pow(2, semi / 12));
        o.detune.value = det + (Math.random() - 0.5) * 4;
        const og = A._gain(1 / m.chord.length);
        o.connect(og).connect(f);
        o.start(t);
        nodes.push(o);
      }
    }
    // slow filter breathing
    const lfo = A._osc('sine', 0.07), lg = A._gain(m.cutoff * 0.35);
    lfo.connect(lg).connect(f.frequency); lfo.start(t); nodes.push(lfo);
    f.connect(g);
    if (m.pulse) {
      // pulsing low ostinato (gated by an LFO)
      const po = A._osc('square', m.root / 2), pf = A._filter('lowpass', 220, 4), pg = A._gain(0), plfo = A._osc('square', m.pulse), pl = A._gain(0.5);
      const bias = A.ctx.createConstantSource(); bias.offset.value = 0.5;
      plfo.connect(pl).connect(pg.gain); bias.connect(pg.gain);
      po.connect(pf).connect(pg).connect(g);
      po.start(t); plfo.start(t); bias.start(t);
      nodes.push(po, plfo, bias);
    }
    A._out(g, { wet: 0.6, bus: A.music || A.sfx });
    g.gain.setTargetAtTime(m.vol, t, 1.5);
    this.cur = { g, nodes };
  },
  stop() { this.play('silence'); },
};

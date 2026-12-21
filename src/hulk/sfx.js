import { audio, gateSounds } from '../audio.js';

// ---------------------------------------------------------------------------
// Hulk sounds, synthesised on the shared WebAudio engine (no assets). Every
// call randomises pitch / filters / layer mix so repeats never sound the same:
//   roar, grunt (effort), leap (push-off), whoosh (air), land (by force),
//   punch (flesh + Chitauri armour), crack (concrete), bodyHit (thrown
//   soldier smacking a wall / car), boom (distant impact for the entrance).
// ---------------------------------------------------------------------------
const A = audio;
const R = (a, b) => a + Math.random() * (b - a);
const ok = () => !!A.ctx && A.ctx.state !== 'closed';
let lastPunch = 0;

function noiseBurst(t, pos, { type = 'lowpass', f = 800, q = 0.7, peak = 0.5, a = 0.004, d = 0.3, rate = 1, sweep = null, wet = 0.3, ref = 30, roll = 0.8, brown = false }) {
  const s = A._src(brown && A.brown ? A.brown : A.noise, false, rate);
  const fl = A._filter(type, f, q), g = A._gain();
  if (sweep) { fl.frequency.setValueAtTime(sweep[0], t); fl.frequency.exponentialRampToValueAtTime(sweep[1], t + a + d); }
  A._env(g.gain, t, a, peak, d);
  s.connect(fl).connect(g);
  A._out(g, { pos, wet, refDist: ref, rolloff: roll });
  s.start(t, Math.random() * 1.5); s.stop(t + a + d + 0.1);
}
function thump(t, pos, { f0 = 60, f1 = 30, peak = 0.7, d = 0.4, wet = 0.25, ref = 30, roll = 0.8, type = 'sine' }) {
  const o = A._osc(type, f0), g = A._gain();
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + d);
  A._env(g.gain, t, 0.004, peak, d);
  o.connect(g);
  A._out(g, { pos, wet, refDist: ref, rolloff: roll });
  o.start(t); o.stop(t + d + 0.1);
}

export const hsfx = {
  // throaty, formant-shaped bellow; intensity 0..1, dur seconds
  roar(pos, intensity = 1, dur = null) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    dur = dur || R(1.6, 2.4);
    const f0 = R(78, 104);
    for (const det of [1, R(1.008, 1.02), 0.5]) {
      const o = A._osc('sawtooth', f0 * det), g = A._gain();
      o.frequency.setValueAtTime(f0 * det * 0.8, t);
      o.frequency.linearRampToValueAtTime(f0 * det * R(1.15, 1.35), t + 0.35);
      o.frequency.linearRampToValueAtTime(f0 * det * R(0.75, 0.9), t + dur);
      const vib = A._osc('sine', R(5, 9)), vg = A._gain(f0 * 0.04);
      vib.connect(vg).connect(o.frequency);
      // two formants: an open "aah" moving to "ohh"
      const f1 = A._filter('bandpass', R(600, 750), 3), f2 = A._filter('bandpass', R(1100, 1300), 5);
      f1.frequency.linearRampToValueAtTime(R(420, 520), t + dur);
      f2.frequency.linearRampToValueAtTime(R(800, 950), t + dur);
      const m = A._gain(1);
      o.connect(f1).connect(m); o.connect(f2).connect(m);
      A._env(g.gain, t, 0.12, 0.55 * intensity, dur);
      m.connect(g);
      A._out(g, { pos, wet: 0.45, refDist: 60, rolloff: 0.7 });
      o.start(t); vib.start(t); o.stop(t + dur + 0.2); vib.stop(t + dur + 0.2);
    }
    // rasp: noise gated by a growl LFO
    const n = A._src(A.noise), nf = A._filter('bandpass', R(900, 1400), 1.2), ng = A._gain(), am = A._gain(0);
    const gr = A._osc('square', R(28, 40)), grg = A._gain(0.7);
    gr.connect(grg).connect(am.gain);
    A._env(ng.gain, t, 0.1, 0.4 * intensity, dur);
    n.connect(nf).connect(am).connect(ng);
    A._out(ng, { pos, wet: 0.45, refDist: 60, rolloff: 0.7 });
    n.start(t); gr.start(t); n.stop(t + dur + 0.2); gr.stop(t + dur + 0.2);
    thump(t, pos, { f0: 48, f1: 36, peak: 0.45 * intensity, d: dur, ref: 80, roll: 0.5 });
  },

  // short effort grunt (jump push-off, throws, big swings)
  grunt(pos, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const f0 = R(85, 120), d = R(0.18, 0.32);
    const o = A._osc('sawtooth', f0), g = A._gain(), f = A._filter('bandpass', R(500, 700), 2.5);
    o.frequency.setValueAtTime(f0 * 1.2, t);
    o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + d);
    A._env(g.gain, t, 0.02, 0.4 * k, d);
    o.connect(f).connect(g);
    A._out(g, { pos, wet: 0.3, refDist: 30, rolloff: 0.9 });
    o.start(t); o.stop(t + d + 0.1);
    noiseBurst(t, pos, { type: 'bandpass', f: R(700, 1100), q: 1.5, peak: 0.25 * k, a: 0.02, d, ref: 30 });
  },

  // push-off: deep thud + concrete crunch + rising rush
  leap(pos, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    thump(t, pos, { f0: R(70, 90), f1: 28, peak: 0.9 * k, d: 0.5, ref: 40, roll: 0.6 });
    noiseBurst(t, pos, { f: R(1800, 2600), peak: 0.5 * k, d: R(0.25, 0.4), ref: 35, rate: R(0.8, 1.2) });
    noiseBurst(t + 0.02, pos, { type: 'bandpass', f: 300, q: 0.6, peak: 0.35 * k, a: 0.05, d: 0.6, sweep: [250, 1400], ref: 30 });
  },

  // wind past a body in flight; returns a handle to fade it out
  whoosh(pos, dur = 1.5, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    noiseBurst(t, pos, { type: 'bandpass', f: 500, q: R(0.8, 1.4), peak: 0.22 * k, a: dur * 0.35, d: dur * 0.65, sweep: [R(250, 400), R(900, 1500)], ref: 25, roll: 1 });
  },

  // landing: sub boom scaled by force, rubble rattle, glass tinkle when strong
  land(pos, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    thump(t, pos, { f0: R(55, 75), f1: 22, peak: Math.min(1.2, 0.6 + k * 0.6), d: 0.9 + k * 0.6, ref: 60, roll: 0.5 });
    thump(t, pos, { f0: R(140, 190), f1: 60, peak: 0.4 * k, d: 0.25, type: 'triangle', ref: 40 });
    noiseBurst(t, pos, { f: R(2500, 4000), peak: 0.7 * k, d: R(0.35, 0.55), ref: 45 });
    noiseBurst(t + 0.05, pos, { type: 'bandpass', f: R(900, 1500), q: 0.8, peak: 0.35 * k, a: 0.03, d: 1.2 + k, ref: 40, rate: R(0.7, 1) });   // rubble
    if (k > 0.6 && Math.random() < 0.7) A.glassBreak?.(pos, 0.4 + k * 0.3);
  },

  // fist meets Chitauri armour
  punch(pos, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    if (t - lastPunch < 0.04) return;
    lastPunch = t;
    thump(t, pos, { f0: R(90, 130), f1: 40, peak: 0.8 * k, d: 0.22, ref: 30 });
    noiseBurst(t, pos, { f: R(3000, 5000), peak: 0.6 * k, d: 0.12, ref: 30 });
    // metallic clang of the sled / armour
    const o = A._osc('square', R(420, 700)), g = A._gain(), bp = A._filter('bandpass', R(1500, 2600), 6);
    o.frequency.exponentialRampToValueAtTime(R(180, 260), t + 0.3);
    A._env(g.gain, t, 0.002, 0.2 * k, 0.3);
    o.connect(bp).connect(g);
    A._out(g, { pos, wet: 0.35, refDist: 30, rolloff: 0.9 });
    o.start(t); o.stop(t + 0.4);
  },

  // concrete cracking / roof breaking
  crack(pos, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    for (let i = 0; i < 3 + Math.floor(k * 3); i++) {
      noiseBurst(t + i * R(0.03, 0.09), pos, { type: 'highpass', f: R(1200, 3000), peak: R(0.2, 0.45) * k, a: 0.002, d: R(0.05, 0.12), ref: 35 });
    }
    noiseBurst(t, pos, { f: 700, peak: 0.4 * k, a: 0.01, d: 0.8, ref: 40, rate: 0.6 });
  },

  // a thrown soldier smacking into something
  bodyHit(pos, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    thump(t, pos, { f0: R(70, 100), f1: 35, peak: 0.6 * k, d: 0.3, ref: 35 });
    noiseBurst(t, pos, { type: 'bandpass', f: R(1500, 2500), q: 1, peak: 0.4 * k, d: 0.25, ref: 35 });
  },

  // far-off impact (entrance): heavy, reverberant
  boom(pos, k = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    thump(t, pos, { f0: 50, f1: 20, peak: 1.0 * k, d: 1.8, wet: 0.7, ref: 200, roll: 0.35 });
    noiseBurst(t, pos, { f: 600, peak: 0.6 * k, a: 0.01, d: 1.6, wet: 0.7, ref: 200, roll: 0.35 });
  },
};

// through the voice governor, on the 'hulk.' bus (front.js focuses it during the entrance)
gateSounds(hsfx, 'hulk.', {
  roar: { dur: 2.5, max: 2, gap: 0.4, cull: 2500, arg: 0 }, grunt: { dur: 0.8, max: 2, gap: 0.2, cull: 600, arg: 0 },
  leap: { dur: 0.8, max: 2, gap: 0.2, cull: 900, arg: 0 }, whoosh: { dur: 1.5, max: 2, gap: 0.2, cull: 700, arg: 0 },
  land: { dur: 1, max: 3, gap: 0.1, cull: 1200, arg: 0 }, punch: { dur: 0.3, max: 4, gap: 0.05, cull: 500, arg: 0 },
  crack: { dur: 0.8, max: 2, gap: 0.1, cull: 900, arg: 0 }, bodyHit: { dur: 0.3, max: 4, gap: 0.05, cull: 400, arg: 0 },
  boom: { dur: 2, max: 2, gap: 0.3, cull: 4000, arg: 0 },
});

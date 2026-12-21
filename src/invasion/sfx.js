import { audio, gateSounds } from '../audio.js';

// ---------------------------------------------------------------------------
// Invasion sounds, synthesized on the shared WebAudio engine (no assets):
// the Leviathan's roar / groans / body rumble, structures breaking (concrete
// crumble + metal groan + glass), Chitauri launches and close fly-bys.
// ---------------------------------------------------------------------------
const A = audio;
let lastCrash = 0;
let lastDeploy = 0;

function ok() { return !!A.ctx; }

// world-scale invasion sounds go through the same voice governor as audio.js
const GATES = {
  roar: { dur: 3, max: 2, gap: 0.5, cull: 3000, arg: 0 }, groan: { dur: 3, max: 2, gap: 0.5, cull: 2500, arg: 0 },
  crash: { dur: 1.5, max: 3, gap: 0.12, cull: 500, arg: 0 }, deploy: { dur: 0.8, max: 2, gap: 0.1, cull: 350, arg: 0 },
  portal: { dur: 2, max: 2, gap: 0.3, cull: 4000, arg: 0 }, passBy: { dur: 1.5, max: 2, gap: 0.3, cull: 250, arg: 0 },
};
export const sfx = {
  roar(pos, intensity = 1) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const dur = 2.6 + intensity * 1.2;
    // vocal body: detuned saws through moving formants
    const f0 = 62 + Math.random() * 14;
    for (const det of [1, 1.013, 0.497]) {
      const o = A._osc('sawtooth', f0 * det), g = A._gain();
      o.frequency.setValueAtTime(f0 * det * 1.35, t);
      o.frequency.linearRampToValueAtTime(f0 * det, t + 0.6);
      o.frequency.exponentialRampToValueAtTime(f0 * det * 0.62, t + dur);
      const vib = A._osc('sine', 7 + Math.random() * 3), vg = A._gain(f0 * 0.05);
      vib.connect(vg).connect(o.frequency);
      const fm = A._filter('bandpass', 380, 2.2);
      fm.frequency.setValueAtTime(260, t);
      fm.frequency.linearRampToValueAtTime(720, t + 0.7);
      fm.frequency.exponentialRampToValueAtTime(180, t + dur);
      A._env(g.gain, t, 0.35, 0.42 * intensity, dur);
      o.connect(fm).connect(g);
      A._out(g, { pos, wet: 0.7, refDist: 260, rolloff: 0.6 });
      o.start(t); vib.start(t); o.stop(t + dur + 0.2); vib.stop(t + dur + 0.2);
    }
    // breath / growl texture
    const n = A._src(A.noise), nf = A._filter('bandpass', 420, 1.3), ng = A._gain(), am = A._gain(0);
    const gr = A._osc('square', 31), grg = A._gain(0.6);
    gr.connect(grg).connect(am.gain);
    A._env(ng.gain, t, 0.3, 0.35 * intensity, dur);
    n.connect(nf).connect(am).connect(ng);
    A._out(ng, { pos, wet: 0.6, refDist: 260, rolloff: 0.6 });
    n.start(t); gr.start(t); n.stop(t + dur + 0.2); gr.stop(t + dur + 0.2);
    // sub swell felt more than heard
    const sub = A._osc('sine', 34), sg = A._gain();
    A._env(sg.gain, t, 0.5, 0.6 * intensity, dur);
    sub.connect(sg); A._out(sg, { pos, wet: 0.3, refDist: 400, rolloff: 0.4 });
    sub.start(t); sub.stop(t + dur + 0.3);
  },

  // long whale-like groan of the hull flexing
  groan(pos) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const dur = 3 + Math.random() * 2;
    const f = 45 + Math.random() * 30;
    const o = A._osc('triangle', f), g = A._gain(), bp = A._filter('bandpass', f * 3, 4);
    o.frequency.setValueAtTime(f, t);
    o.frequency.linearRampToValueAtTime(f * (1.4 + Math.random() * 0.5), t + dur * 0.5);
    o.frequency.linearRampToValueAtTime(f * 0.8, t + dur);
    A._env(g.gain, t, dur * 0.35, 0.32, dur * 0.65);
    o.connect(bp).connect(g);
    A._out(g, { pos, wet: 0.8, refDist: 300, rolloff: 0.5 });
    o.start(t); o.stop(t + dur + 0.2);
    // metallic creak on top
    const c = A._osc('sawtooth', 160 + Math.random() * 90), cg = A._gain(), cf = A._filter('bandpass', 900, 12);
    c.frequency.linearRampToValueAtTime(110, t + dur);
    A._env(cg.gain, t + 0.4, 0.6, 0.05, dur * 0.6);
    c.connect(cf).connect(cg); A._out(cg, { pos, wet: 0.5, refDist: 200, rolloff: 0.6 });
    c.start(t); c.stop(t + dur + 0.2);
  },

  // concrete + steel + glass giving way
  crash(pos, intensity = 0.7) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    if (t - lastCrash < 0.12) return;
    lastCrash = t;
    const dur = 1.6 + intensity * 2.2;
    // deep thump
    const o = A._osc('sine', 58), og = A._gain();
    o.frequency.exponentialRampToValueAtTime(22, t + 0.8);
    A._env(og.gain, t, 0.008, 0.9 * intensity, 0.9);
    o.connect(og); A._out(og, { pos, wet: 0.5, refDist: 120, rolloff: 0.6 });
    o.start(t); o.stop(t + 1.2);
    // crumble: low noise with grainy amplitude
    const n = A._src(A.brown, false, 0.8 + Math.random() * 0.3), nf = A._filter('lowpass', 900, 0.8), ng = A._gain(), am = A._gain(0);
    const grain = A._osc('square', 17 + Math.random() * 9), gg = A._gain(0.7);
    grain.connect(gg).connect(am.gain);
    nf.frequency.setValueAtTime(1600, t);
    nf.frequency.exponentialRampToValueAtTime(180, t + dur);
    A._env(ng.gain, t, 0.02, 1.0 * intensity, dur);
    n.connect(nf).connect(am).connect(ng);
    A._out(ng, { pos, wet: 0.6, refDist: 120, rolloff: 0.6 });
    n.start(t); grain.start(t); n.stop(t + dur + 0.1); grain.stop(t + dur + 0.1);
    // steel groan / shear
    const s = A._osc('sawtooth', 120 + Math.random() * 60), sf = A._filter('bandpass', 600, 9), sg = A._gain();
    s.frequency.exponentialRampToValueAtTime(48, t + dur * 0.8);
    A._env(sg.gain, t + 0.05, 0.12, 0.12 * intensity, dur * 0.8);
    s.connect(sf).connect(sg); A._out(sg, { pos, wet: 0.5, refDist: 100, rolloff: 0.7 });
    s.start(t); s.stop(t + dur);
    // glass: bright noise burst + scattered tinkles
    const gl = A._src(A.noise), gf = A._filter('highpass', 4200), gg2 = A._gain();
    A._env(gg2.gain, t + 0.03, 0.005, 0.22 * intensity, 0.7);
    gl.connect(gf).connect(gg2); A._out(gg2, { pos, wet: 0.4, refDist: 80, rolloff: 0.8 });
    gl.start(t); gl.stop(t + 0.9);
    for (let i = 0; i < 6; i++) {
      const tt = t + 0.1 + Math.random() * 1.4;
      const p = A._osc('sine', 2800 + Math.random() * 3500), pg = A._gain();
      A._env(pg.gain, tt, 0.002, 0.025 * intensity, 0.18);
      p.connect(pg); A._out(pg, { pos, wet: 0.5, refDist: 60, rolloff: 0.9 });
      p.start(tt); p.stop(tt + 0.25);
    }
  },

  // a pod of soldiers dropping out of a bay
  deploy(pos) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    if (t - lastDeploy < 0.25) return;
    lastDeploy = t;
    const n = A._src(A.noise), f = A._filter('bandpass', 700, 1.5), g = A._gain();
    f.frequency.setValueAtTime(1800, t);
    f.frequency.exponentialRampToValueAtTime(300, t + 0.7);
    A._env(g.gain, t, 0.03, 0.3, 0.7);
    n.connect(f).connect(g); A._out(g, { pos, wet: 0.4, refDist: 90, rolloff: 0.8 });
    n.start(t); n.stop(t + 0.8);
    // insectile chitter
    const c = A._osc('square', 1100 + Math.random() * 500), cg = A._gain(), am = A._gain(0), lfo = A._osc('square', 34), lg = A._gain(0.5);
    lfo.connect(lg).connect(am.gain);
    const cf = A._filter('bandpass', 2200, 5);
    A._env(cg.gain, t + 0.1, 0.02, 0.06, 0.45);
    c.connect(cf).connect(am).connect(cg); A._out(cg, { pos, wet: 0.3, refDist: 50, rolloff: 1 });
    c.start(t); lfo.start(t); c.stop(t + 0.7); lfo.stop(t + 0.7);
    // hatch clunk
    const k = A._osc('square', 90), kg = A._gain(), kf = A._filter('lowpass', 400);
    A._env(kg.gain, t, 0.004, 0.25, 0.25);
    k.connect(kf).connect(kg); A._out(kg, { pos, wet: 0.4, refDist: 120, rolloff: 0.7 });
    k.start(t); k.stop(t + 0.35);
  },

  // the sky portal tearing open (or slamming shut): sub boom, rising
  // electric whine and crackle
  portal(pos, closing = false) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const o = { pos, wet: 0.7, refDist: 400, rolloff: 0.35 };
    const n = A._src(A.brown), f = A._filter('lowpass', 120, 0.8), g = A._gain();
    f.frequency.setValueAtTime(closing ? 400 : 60, t);
    f.frequency.exponentialRampToValueAtTime(closing ? 50 : 380, t + (closing ? 2.4 : 3));
    A._env(g.gain, t, closing ? 0.2 : 1.2, 1.1, closing ? 2.6 : 3.2);
    n.connect(f).connect(g); A._out(g, o);
    n.start(t); n.stop(t + 6);
    const w = A._osc('sawtooth', closing ? 520 : 70), wf = A._filter('bandpass', 600, 3), wg = A._gain();
    w.frequency.exponentialRampToValueAtTime(closing ? 60 : 640, t + (closing ? 2.4 : 3.2));
    wf.frequency.exponentialRampToValueAtTime(closing ? 200 : 1600, t + 3);
    A._env(wg.gain, t, closing ? 0.1 : 1.6, 0.16, 1.8);
    w.connect(wf).connect(wg); A._out(wg, o);
    w.start(t); w.stop(t + 5);
    const c = A._src(A.noise), cf = A._filter('highpass', 2500, 0.7), cg = A._gain(0), lfo = A._osc('square', 23), lg = A._gain(0.12);
    lfo.connect(lg).connect(cg.gain);
    c.connect(cf).connect(cg); A._out(cg, o);
    c.start(t); lfo.start(t); c.stop(t + 4); lfo.stop(t + 4);
  },

  // the body thundering past the player
  passBy(pos) {
    if (!ok()) return;
    const t = A.ctx.currentTime;
    const n = A._src(A.brown), f = A._filter('lowpass', 300, 0.7), g = A._gain();
    f.frequency.setValueAtTime(140, t);
    f.frequency.linearRampToValueAtTime(700, t + 1.2);
    f.frequency.exponentialRampToValueAtTime(90, t + 3.2);
    A._env(g.gain, t, 1.0, 0.9, 2.4);
    n.connect(f).connect(g); A._out(g, { pos, wet: 0.5, refDist: 150, rolloff: 0.5 });
    n.start(t); n.stop(t + 3.6);
  },

  // continuous low rumble that follows the nearest part of the body
  rumble() {
    if (!ok()) return null;
    const ctx = A.ctx;
    const panner = ctx.createPanner();
    panner.panningModel = 'equalpower';
    panner.distanceModel = 'inverse';
    panner.refDistance = 220;
    panner.rolloffFactor = 0.55;
    panner.maxDistance = 6000;
    const out = A._gain(0);
    out.connect(panner).connect(A.tagBus('lev.'));   // stays loud when the Leviathan has the focus
    const send = A._gain(0.3);
    panner.connect(send).connect(A.reverbIn);
    const n = A._src(A.brown, true), f = A._filter('lowpass', 160, 0.9);
    const throb = A._osc('sine', 0.35), tg = A._gain(0.35), am = A._gain(0.65);
    throb.connect(tg).connect(am.gain);
    n.connect(f).connect(am).connect(out);
    const sub = A._osc('sine', 29), subg = A._gain(0.5);
    sub.connect(subg).connect(am);
    n.start(); throb.start(); sub.start();
    let alive = true;
    return {
      set(pos, gain, speed) {
        if (!alive) return;
        const t = ctx.currentTime;
        panner.positionX.setTargetAtTime(pos.x, t, 0.08);
        panner.positionY.setTargetAtTime(pos.y, t, 0.08);
        panner.positionZ.setTargetAtTime(pos.z, t, 0.08);
        out.gain.setTargetAtTime(0.9 * gain, t, 0.3);
        f.frequency.setTargetAtTime(110 + speed * 2.2, t, 0.4);
        throb.frequency.setTargetAtTime(0.25 + speed / 200, t, 0.5);
      },
      stop() {
        if (!alive) return;
        alive = false;
        out.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
        setTimeout(() => { for (const x of [n, throb, sub]) { try { x.stop(); } catch { /* */ } } out.disconnect(); panner.disconnect(); }, 2000);
      },
    };
  },
};
gateSounds(sfx, 'lev.', GATES);

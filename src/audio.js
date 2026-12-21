import * as THREE from 'three';
import repulsorUrl from './assets/sfx/repulsor.mp3?url';
import { settings } from './settings.js';

// A single non-finite value in a param (NaN position, 0/0 volume...) throws or,
// worse, poisons filter/compressor state so the whole graph stays silent. Drop
// such writes globally, once.
if (typeof AudioParam !== 'undefined' && !AudioParam.prototype.__finiteGuard) {
  AudioParam.prototype.__finiteGuard = true;
  for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime']) {
    const orig = AudioParam.prototype[m];
    AudioParam.prototype[m] = function (v, t, ...r) { return Number.isFinite(v) && Number.isFinite(t) ? orig.call(this, v, t, ...r) : this; };
  }
  const vd = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
  Object.defineProperty(AudioParam.prototype, 'value', { get: vd.get, set(v) { if (Number.isFinite(v)) vd.set.call(this, v); }, configurable: true });
}

// ---------------------------------------------------------------------------
// Synthesized WebAudio engine. The one recorded asset is the repulsor shot
// (assets/sfx/repulsor.mp3: trimmed to 0.88 s, faded, -2.5 dB), decoded once
// at init and played through a small voice manager.
//
// Bus layout:   voices -> (dry) -> sfx bus ----\
//                        -> (send) -> reverb ---+-> compressor -> master -> out
//               ambience beds -> amb bus ------/
//
// Spatial one-shots and loops use HRTF PannerNodes positioned in world space;
// the listener follows the camera every frame.
// ---------------------------------------------------------------------------
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.unibeam = null;
    this.thr = null;
    this.level = 0;
    this.prevGrounded = true;
    this.voices = 0;
    this.lastRepulsor = 0;
    this.repulsorAlt = 0;
    this.emitters = new Set();
    this.samples = {};
    this.repVoices = [];
    this.lp = new THREE.Vector3(0, 1e6, 0);   // listener position (culling); far away until the first frame
    this.live = [];                           // admitted one-shot voices: { name, end }
    this.stats = { admitted: 0, dropped: 0 };
  }

  // ------------------------------------------------------------- focus
  // a bus per tagged source ('hulk.', 'lev.'): its sounds bypass the ducking
  tagBus(tag) {
    if (!this.ctx) return null;
    let b = this.tagBuses[tag];
    if (!b) { b = this.tagBuses[tag] = this.ctx.createGain(); b.connect(this.sfx); }
    return b;
  }
  // Put one source in front for `secs` (call again to extend): every other bus
  // is lowered to `duck`; with drop, other one-shots are not even started.
  // A higher prio focus is not replaced by a lower one while it lasts.
  setFocus(tag, secs, { duck = 0.3, drop = false, prio = 0 } = {}) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime, F = this.focus;
    if (F && F.until > now && F.prio > prio && F.tag !== tag) return;
    this.focus = { tag, until: Math.max(now + secs, F && F.tag === tag ? F.until : 0), duck, drop, prio };
    this._applyFocus();
  }
  _applyFocus() {
    const now = this.ctx.currentTime, F = this.focus && this.focus.until > now ? this.focus : null;
    const key = F ? F.tag + F.duck : '';
    if (key === this._focusKey) return;
    this._focusKey = key;
    const set = (node, v, tc) => node.gain.setTargetAtTime(v, now, tc);
    const d = F ? F.duck : 1, tc = F ? 0.15 : 0.6;   // duck fast, recover gently
    set(this.dry, d, tc); set(this.ambDuck, d, tc);
    for (const [tag, b] of Object.entries(this.tagBuses)) set(b, !F || tag === F.tag ? 1 : d, tc);
    if (!F) this.focus = null;
  }

  // ------------------------------------------------------- voice governor
  // Every one-shot effect passes through here (see GATED below). The audio
  // thread has a fixed budget per 128-sample quantum: when the Leviathan, a
  // drone swarm and the weapons all fire at once, an ungated graph of
  // hundreds of nodes underruns the device and the whole mix drops out.
  admit(name, pos) {
    if (!this.ctx) return false;
    const now = this.ctx.currentTime, G = GATED[name] || DEF_GATE;
    const L = this.live;
    for (let i = L.length - 1; i >= 0; i--) if (L[i].end <= now) L.splice(i, 1);
    if (pos && Number.isFinite(pos.x)) {
      const d = Math.hypot(pos.x - this.lp.x, pos.y - this.lp.y, pos.z - this.lp.z);
      if (d > G.cull) { this.stats.dropped++; return false; }
    }
    let same = 0, last = -1;
    for (const v of L) if (v.name === name) { same++; if (v.t0 > last) last = v.t0; }
    const own = !pos;   // the suit's own sounds keep priority over the world's
    const dot = name.indexOf('.'), tag = dot > 0 ? name.slice(0, dot + 1) : '';
    const F = this.focus && this.focus.until > now ? this.focus : null;
    if (F && F.drop && tag !== F.tag) { this.stats.dropped++; return false; }
    if (F && tag === F.tag) {   // the focused source skips the global cap
      if (same >= G.max || (last >= 0 && now - last < G.gap)) { this.stats.dropped++; return false; }
      L.push({ name, t0: now, end: now + G.dur }); this.stats.admitted++; return true;
    }
    if (same >= G.max || (last >= 0 && now - last < G.gap) || L.length >= (own ? MAX_VOICES + 8 : MAX_VOICES)) { this.stats.dropped++; return false; }
    L.push({ name, t0: now, end: now + G.dur });
    this.stats.admitted++;
    return true;
  }

  // Must be called from a user gesture.
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain();
    this.master.gain.value = settings.get('master');
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -16;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.2;
    this.limiter = this._mkLimiter();
    this.comp.connect(this.master).connect(this.limiter).connect(ctx.destination);
    // every bus feeds `guard`, so the dynamics chain behind it can be rebuilt
    this.guard = ctx.createGain();
    this.guard.connect(this.comp);
    // watchdog tap: NaN/Inf latches inside a DynamicsCompressor for good
    this.tap = ctx.createAnalyser(); this.tap.fftSize = 256;
    this._tapBuf = new Float32Array(256); this._tapT = 0;
    this.limiter.connect(this.tap);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = settings.get('sfx');
    this.sfx.connect(this.guard);
    // duck stages sit before the user's volume faders: focus() lowers them
    this.dry = ctx.createGain();             // untagged effects + the suit's loops
    this.dry.connect(this.sfx);
    this.amb = ctx.createGain();
    this.amb.gain.value = settings.get('amb');
    this.ambDuck = ctx.createGain();
    this.amb.connect(this.ambDuck).connect(this.guard);
    this.tagBuses = {};
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(2.0, 2.6);   // convolution cost grows with the tail: 2.8 s was a constant audio-thread load
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = 0.55;
    this.reverbIn.connect(this.reverb).connect(this.guard);
    this.noise = this._noiseBuffer(3);
    this.brown = this._brownBuffer(3);
    this._buildThruster();
    this._buildWind();
    this._buildAmbience();
    this._loadSample('repulsor', repulsorUrl);
  }

  _mkLimiter() {
    // final brick-wall limiter after the master fader
    const l = this.ctx.createDynamicsCompressor();
    l.threshold.value = -3; l.knee.value = 0; l.ratio.value = 20; l.attack.value = 0.001; l.release.value = 0.1;
    return l;
  }
  // Called every frame (throttled): if the output went non-finite, replace the
  // compressor + limiter (fresh state) and the reverb tail so sound returns.
  _watchdog() {
    const ctx = this.ctx, now = ctx.currentTime;
    if (now - this._tapT < 0.25) return;
    this._tapT = now;
    if (ctx.state === 'suspended') ctx.resume();
    this.tap.getFloatTimeDomainData(this._tapBuf);
    let bad = false;
    for (let i = 0; i < this._tapBuf.length; i++) if (!Number.isFinite(this._tapBuf[i])) { bad = true; break; }
    if (!bad) return;
    this.healed = (this.healed || 0) + 1;
    try {
      this.guard.disconnect(); this.master.disconnect(); this.limiter.disconnect(); this.reverb.disconnect();
      this.comp.disconnect();
    } catch { /* */ }
    const c = this.comp = ctx.createDynamicsCompressor();
    c.threshold.value = -16; c.knee.value = 12; c.ratio.value = 4; c.attack.value = 0.004; c.release.value = 0.2;
    this.limiter = this._mkLimiter();
    this.guard.connect(c); c.connect(this.master); this.master.connect(this.limiter);
    this.limiter.connect(ctx.destination); this.limiter.connect(this.tap);
    const rv = ctx.createConvolver(); rv.buffer = this.reverb.buffer;
    this.reverbIn.disconnect(); this.reverbIn.connect(rv).connect(this.guard); this.reverb = rv;
  }

  async _loadSample(name, url) {
    try {
      const res = await fetch(url);
      const buf = await res.arrayBuffer();
      this.samples[name] = await this.ctx.decodeAudioData(buf);
    } catch (e) { console.warn('audio: sample', name, 'unavailable', e); }
  }

  // ---------------------------------------------------------------- helpers
  _noiseBuffer(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  _brownBuffer(seconds) {
    const len = Math.floor(this.ctx.sampleRate * seconds);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      d[i] = last * 3.5;
    }
    return buf;
  }
  // stereo exponential-decay noise impulse: a big city "space"
  _impulse(seconds, decay) {
    const rate = this.ctx.sampleRate, len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // sparse early reflections then a smooth tail
        const early = i < rate * 0.08 && Math.random() < 0.02 ? 2 : 1;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * early;
      }
    }
    return buf;
  }
  _src(buffer, loop = false, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = loop;
    s.playbackRate.value = rate;
    if (loop) s.loopStart = Math.random() * (buffer.duration - 1);
    return s;
  }
  // a looping buffer source that is already playing (continuous beds: thruster, wind)
  _loopSrc(buffer, rate = 1) {
    const s = this._src(buffer, true, rate);
    s.start();
    return s;
  }
  _filter(type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    return f;
  }
  _gain(v = 0) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }
  _osc(type, freq) {
    const o = this.ctx.createOscillator();
    o.type = type; o.frequency.value = freq;
    return o;
  }
  // envelope helper on a gain param
  _env(param, t, a, peak, d, end = 0.0001) {
    param.cancelScheduledValues(t);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + a);
    param.exponentialRampToValueAtTime(end, t + a + d);
  }
  // output: dry to bus + optional reverb send + optional spatial position
  _out(node, { pos = null, wet = 0.15, bus = null, refDist = 12, rolloff = 1.2 } = {}) {
    let last = node;
    if (pos && !Number.isFinite(pos.x + pos.y + pos.z)) pos = null;
    if (pos) {
      // HRTF panners are the expensive part: boss-scale sounds (refDist >= 250)
      // always get one; a swarm of small ones degrades to cheap equal-power,
      // then drops (the source runs, unheard).
      const now = this.ctx.currentTime, big = refDist >= 250;
      const L = this._pan || (this._pan = []);
      while (L.length && L[0] < now) L.shift();
      if (!big && L.length >= 40) return last;
      L.push(now + 3);
      const p = this.ctx.createPanner();
      p.panningModel = 'equalpower';   // HRTF runs 2 convolutions per panner on the audio thread: dozens of them underran the device
      p.distanceModel = 'inverse';
      p.refDistance = refDist;
      p.rolloffFactor = rolloff;
      p.maxDistance = 6000;
      p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
      node.connect(p);
      last = p;
    }
    last.connect(this._route || bus || this.dry);
    if (wet > 0) {
      const s = this._gain(wet);
      last.connect(s).connect(this.reverbIn);
    }
    return last;
  }
  _budget() {
    // cap concurrent one-shots so rapid fire never turns to mush
    if (this.voices > 28) return false;
    this.voices++;
    setTimeout(() => this.voices--, 900);
    return true;
  }

  // ------------------------------------------------------------- listener
  updateListener(camera) {
    if (!this.ctx) return;
    this._watchdog();
    const L = this.ctx.listener;
    const p = camera.position;
    this.lp.copy(p);
    if (this.focus) this._applyFocus();
    camera.getWorldDirection(_f);
    _u.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const t = this.ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(p.x, t, 0.02); L.positionY.setTargetAtTime(p.y, t, 0.02); L.positionZ.setTargetAtTime(p.z, t, 0.02);
      L.forwardX.setTargetAtTime(_f.x, t, 0.02); L.forwardY.setTargetAtTime(_f.y, t, 0.02); L.forwardZ.setTargetAtTime(_f.z, t, 0.02);
      L.upX.setTargetAtTime(_u.x, t, 0.02); L.upY.setTargetAtTime(_u.y, t, 0.02); L.upZ.setTargetAtTime(_u.z, t, 0.02);
    } else {
      L.setPosition(p.x, p.y, p.z);
      L.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z);
    }
  }

  // ------------------------------------------------------------- thrusters
  _buildThruster() {
    const ctx = this.ctx;
    const T = this.thr = {};
    T.out = this._gain(0);
    T.out.connect(this.dry);
    const send = this._gain(0.08);
    T.out.connect(send).connect(this.reverbIn);
    // rumble: brown noise, low-passed
    T.rumbleF = this._filter('lowpass', 140, 0.8);
    T.rumble = this._gain(0);
    this._loopSrc(this.brown).connect(T.rumbleF).connect(T.rumble).connect(T.out);
    // roar: white noise through a moving band-pass
    T.roarF = this._filter('bandpass', 500, 0.9);
    T.roar = this._gain(0);
    // flutter: jet instability modulating the roar
    T.flutter = this._gain(1);
    const lfo = this._osc('sine', 7.3), lfoG = this._gain(0.18);
    lfo.connect(lfoG).connect(T.flutter.gain);
    const lfo2 = this._osc('sine', 11.7), lfo2G = this._gain(0.1);
    lfo2.connect(lfo2G).connect(T.flutter.gain);
    lfo.start(); lfo2.start();
    this._loopSrc(this.noise).connect(T.roarF).connect(T.flutter).connect(T.roar).connect(T.out);
    // air rush (replaces the old pitched turbine whine): broad band-passed noise
    // whose centre and level drift with slow, uneven gust LFOs — reads as wind
    T.gustF = this._filter('bandpass', 450, 0.5);
    T.gustAmp = this._gain(1);
    T.gust = this._gain(0);
    const gLfo = this._osc('sine', 0.37), gLfoG = this._gain(110);
    const gLfo2 = this._osc('sine', 0.91), gLfo2G = this._gain(50);
    gLfo.connect(gLfoG).connect(T.gustF.frequency);
    gLfo2.connect(gLfo2G).connect(T.gustF.frequency);
    const aLfo = this._osc('sine', 0.53), aLfoG = this._gain(0.3);
    aLfo.connect(aLfoG).connect(T.gustAmp.gain);
    gLfo.start(); gLfo2.start(); aLfo.start();
    this._loopSrc(this.noise, 0.8).connect(T.gustF).connect(T.gustAmp).connect(T.gust).connect(T.out);
    // hiss: gentle, mid-high air (no piercing top end), rises with throttle^2
    T.hissF = this._filter('lowpass', 2200, 0.5);
    T.hissHP = this._filter('highpass', 1400, 0.5);
    T.hiss = this._gain(0);
    this._loopSrc(this.noise).connect(T.hissHP).connect(T.hissF).connect(T.hiss).connect(T.out);
    void ctx;
  }

  // level 0..1 (idle hover -> full boost); info: { speed, boost, grounded, altitude }
  setThruster(level, info = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, T = this.thr;
    const L = Math.max(0, Math.min(1, level));
    const tc = 0.12;
    T.out.gain.setTargetAtTime(L > 0.005 ? 0.4 : 0, t, L > 0.005 ? 0.15 : 0.35);   // soft fade in/out
    T.rumble.gain.setTargetAtTime(0.16 * L + 0.04 * (L > 0), t, 0.25);
    T.rumbleF.frequency.setTargetAtTime(80 + L * 120, t, 0.25);
    // wind/air layers only in boosted flight (user: no wind in normal flight)
    const B = info.boost ? 1 : 0;
    T.roar.gain.setTargetAtTime(B * 0.05 * Math.pow(L, 1.4), t, 0.25);
    T.roarF.frequency.setTargetAtTime(300 + L * 600, t, 0.25);
    T.gust.gain.setTargetAtTime(B * (0.05 + 0.13 * L + 0.05), t, 0.4);
    T.gustF.frequency.setTargetAtTime(280 + L * 320 + (info.boost ? 100 : 0), t, 0.5);
    T.hiss.gain.setTargetAtTime(B * 0.025 * L * L, t, 0.25);
    this.level = L;
    this._windUpdate(info);
  }

  _buildWind() {
    const W = this.wind = {};
    W.f = this._filter('bandpass', 700, 0.6);
    W.f2 = this._filter('bandpass', 900, 1.1);
    W.g = this._gain(0);
    W.whistle = this._gain(0);
    this._loopSrc(this.noise, 0.7).connect(W.f).connect(W.g).connect(this.dry);
    this._loopSrc(this.noise, 0.9).connect(W.f2).connect(W.whistle).connect(this.dry);
    // gusts
    const lfo = this._osc('sine', 0.23), lg = this._gain(250);
    lfo.connect(lg).connect(W.f.frequency);
    lfo.start();
  }
  _windUpdate(info) {
    if (!info) return;
    const t = this.ctx.currentTime, W = this.wind;
    const sp = Math.min(1, (info.speed || 0) / 300);
    const alt = Math.min(1, Math.max(0, ((info.altitude || 0) - 60) / 600));
    // speed wind bed only while boosting (user: no wind in normal flight)
    const B = info.boost ? 1 : 0;
    W.g.gain.setTargetAtTime(B * (0.15 * Math.pow(sp, 1.4) + alt * 0.025), t, 0.35);
    W.f.frequency.setTargetAtTime(400 + sp * 600, t, 0.4);
    W.whistle.gain.setTargetAtTime(B * (0.003 * Math.pow(sp, 2.5) + alt * 0.002), t, 0.4);
  }

  takeoff() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // ignition "fwoomp": a low-passed noise swell
    const s = this._src(this.noise), f = this._filter('lowpass', 200, 1.2), g = this._gain();
    f.frequency.setValueAtTime(150, t);
    f.frequency.exponentialRampToValueAtTime(2200, t + 0.25);
    f.frequency.exponentialRampToValueAtTime(400, t + 0.7);
    this._env(g.gain, t, 0.04, 0.7, 0.7);
    s.connect(f).connect(g);
    this._out(g, { wet: 0.25 });
    s.start(t); s.stop(t + 1);
    // spin-up chirp
    const o = this._osc('sawtooth', 120), of = this._filter('bandpass', 800, 4), og = this._gain();
    o.frequency.exponentialRampToValueAtTime(900, t + 0.6);
    this._env(og.gain, t, 0.05, 0.08, 0.6);
    o.connect(of).connect(og);
    this._out(og, { wet: 0.1 });
    o.start(t); o.stop(t + 0.7);
    this.servo(0.6);
  }

  land(impact = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const k = Math.min(1, 0.25 + impact / 30);
    // heavy metallic thump synchronized with touchdown
    const o = this._osc('sine', 90), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    this._env(g.gain, t, 0.005, 0.9 * k, 0.35);
    o.connect(g);
    this._out(g, { wet: 0.2 });
    o.start(t); o.stop(t + 0.45);
    const s = this._src(this.noise), f = this._filter('lowpass', 900), ng = this._gain();
    this._env(ng.gain, t, 0.003, 0.5 * k, 0.25);
    s.connect(f).connect(ng);
    this._out(ng, { wet: 0.25 });
    s.start(t); s.stop(t + 0.35);
    this.clank(0.5 * k + 0.2);
    // turbine spin-down
    const w = this._osc('sawtooth', 700), wf = this._filter('bandpass', 1400, 5), wg = this._gain();
    w.frequency.exponentialRampToValueAtTime(90, t + 0.9);
    this._env(wg.gain, t, 0.01, 0.05, 0.9);
    w.connect(wf).connect(wg);
    this._out(wg, { wet: 0.1 });
    w.start(t); w.stop(t + 1);
  }

  boostStart() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // sonic boom: an N-wave double thump + tearing whoosh
    for (const [dt, amp] of [[0, 1], [0.11, 0.75]]) {
      const o = this._osc('sine', 70), g = this._gain();
      o.frequency.setValueAtTime(110, t + dt);
      o.frequency.exponentialRampToValueAtTime(28, t + dt + 0.4);
      this._env(g.gain, t + dt, 0.004, amp, 0.45);
      o.connect(g);
      this._out(g, { wet: 0.5 });
      o.start(t + dt); o.stop(t + dt + 0.5);
    }
    const s = this._src(this.noise), f = this._filter('bandpass', 400, 0.8), g = this._gain();
    f.frequency.setValueAtTime(3000, t);
    f.frequency.exponentialRampToValueAtTime(200, t + 1.2);
    this._env(g.gain, t, 0.02, 0.55, 1.2);
    s.connect(f).connect(g);
    this._out(g, { wet: 0.4 });
    s.start(t); s.stop(t + 1.4);
  }

  // --------------------------------------------------------------- weapons
  // Repulsor shot from the recorded sample, started in the same frame as the
  // bolt. Voice manager: at most two shots ring at once — a new shot ducks
  // the previous one and cuts anything older with a short fade, and the
  // playback rate rotates slightly so repeats don't phase into a buzz.
  repulsor(pos = null) {
    if (!this.ctx) return;
    const buf = this.samples.repulsor;
    if (!buf) return this._repulsorSynth(pos);
    const t = this.ctx.currentTime;
    const live = this.repVoices = this.repVoices.filter((v) => v.end > t);
    for (let i = 0; i < live.length; i++) {
      const v = live[i];
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setValueAtTime(v.g.gain.value, t);
      if (i < live.length - 1) { v.g.gain.linearRampToValueAtTime(0.0001, t + 0.04); try { v.src.stop(t + 0.05); } catch { /* */ } v.end = t + 0.05; }
      else v.g.gain.linearRampToValueAtTime(v.level * 0.38, t + 0.03);
    }
    this.repulsorAlt = (this.repulsorAlt + 1) % 3;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = [1, 1.04, 0.965][this.repulsorAlt];
    const level = 0.62;
    const g = this._gain(level);
    src.connect(g);
    this._out(g, { wet: 0.14 });
    src.start(t);
    this.repVoices.push({ src, g, level, end: t + buf.duration / src.playbackRate.value });
    void pos;
  }

  _repulsorSynth(pos = null) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    // alternate slight pitch so consecutive shots don't machine-gun
    this.repulsorAlt = (this.repulsorAlt + 1) % 3;
    const p = [1, 1.06, 0.95][this.repulsorAlt];
    // 1) charge chirp
    const c = this._osc('sine', 1800 * p), cg = this._gain();
    c.frequency.exponentialRampToValueAtTime(4200 * p, t + 0.035);
    this._env(cg.gain, t, 0.004, 0.06, 0.04);
    c.connect(cg); this._out(cg, { wet: 0 });
    c.start(t); c.stop(t + 0.06);
    const t2 = t + 0.03;
    // 2) sub thump
    const sub = this._osc('sine', 150 * p), sg = this._gain();
    sub.frequency.exponentialRampToValueAtTime(42, t2 + 0.22);
    this._env(sg.gain, t2, 0.003, 0.7, 0.24);
    sub.connect(sg); this._out(sg, { wet: 0.1 });
    sub.start(t2); sub.stop(t2 + 0.3);
    // 3) FM electronic zap
    const car = this._osc('sawtooth', 900 * p), mod = this._osc('sine', 310 * p), mg = this._gain(600);
    mod.connect(mg).connect(car.frequency);
    car.frequency.exponentialRampToValueAtTime(140, t2 + 0.2);
    const zf = this._filter('lowpass', 5000, 2), zg = this._gain();
    zf.frequency.exponentialRampToValueAtTime(600, t2 + 0.2);
    this._env(zg.gain, t2, 0.003, 0.22, 0.2);
    car.connect(zf).connect(zg); this._out(zg, { wet: 0.25 });
    car.start(t2); mod.start(t2); car.stop(t2 + 0.25); mod.stop(t2 + 0.25);
    // 4) crack transient
    const s = this._src(this.noise), hf = this._filter('highpass', 1500), ng = this._gain();
    this._env(ng.gain, t2, 0.001, 0.4, 0.05);
    s.connect(hf).connect(ng); this._out(ng, { wet: 0.2 });
    s.start(t2); s.stop(t2 + 0.08);
    // 5) sizzle tail with mains-hum buzz
    const s2 = this._src(this.noise), bf = this._filter('bandpass', 4200, 2), buzz = this._gain(0.5), bg = this._gain();
    const hum = this._osc('square', 60), hg = this._gain(0.5);
    hum.connect(hg).connect(buzz.gain);
    this._env(bg.gain, t2 + 0.03, 0.02, 0.07, 0.3);
    s2.connect(bf).connect(buzz).connect(bg); this._out(bg, { wet: 0.4 });
    s2.start(t2); hum.start(t2); s2.stop(t2 + 0.4); hum.stop(t2 + 0.4);
    void pos;
  }

  impact(pos) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), f = this._filter('bandpass', 1800, 1.5), g = this._gain();
    f.frequency.exponentialRampToValueAtTime(300, t + 0.2);
    this._env(g.gain, t, 0.002, 0.6, 0.22);
    s.connect(f).connect(g); this._out(g, { pos, wet: 0.3, refDist: 18 });
    s.start(t); s.stop(t + 0.3);
    const o = this._osc('sine', 220), og = this._gain();
    o.frequency.exponentialRampToValueAtTime(60, t + 0.15);
    this._env(og.gain, t, 0.002, 0.4, 0.16);
    o.connect(og); this._out(og, { pos, wet: 0.2, refDist: 18 });
    o.start(t); o.stop(t + 0.2);
  }

  unibeamStart() {
    if (!this.ctx || this.unibeam) return;
    const t = this.ctx.currentTime;
    const U = this.unibeam = {};
    U.g = this._gain();
    U.g.gain.setValueAtTime(0.0001, t);
    U.g.gain.exponentialRampToValueAtTime(0.4, t + 0.25);
    U.o1 = this._osc('sawtooth', 55); U.o2 = this._osc('sawtooth', 110.6); U.o3 = this._osc('square', 220);
    U.o1.frequency.exponentialRampToValueAtTime(70, t + 0.4);
    U.f = this._filter('lowpass', 300, 4);
    U.f.frequency.exponentialRampToValueAtTime(1800, t + 0.35);
    const lfo = this._osc('sine', 9), lg = this._gain(300);
    lfo.connect(lg).connect(U.f.frequency);
    const hiss = this._src(this.noise, true), hf = this._filter('bandpass', 3000, 1.2), hg = this._gain(0.25);
    hiss.connect(hf).connect(hg).connect(U.g);
    U.o3g = this._gain(0.15);
    U.o1.connect(U.f); U.o2.connect(U.f); U.o3.connect(U.o3g).connect(U.f);
    U.f.connect(U.g);
    this._out(U.g, { wet: 0.3 });
    U.nodes = [U.o1, U.o2, U.o3, lfo, hiss];
    for (const n of U.nodes) n.start(t);
    // charge-up swell
    const sw = this._osc('sine', 200), sg = this._gain();
    sw.frequency.exponentialRampToValueAtTime(1400, t + 0.3);
    this._env(sg.gain, t, 0.05, 0.12, 0.3);
    sw.connect(sg); this._out(sg, { wet: 0.2 });
    sw.start(t); sw.stop(t + 0.4);
  }

  unibeamStop() {
    if (!this.ctx || !this.unibeam) return;
    const t = this.ctx.currentTime;
    const U = this.unibeam;
    U.g.gain.cancelScheduledValues(t);
    U.g.gain.setTargetAtTime(0.0001, t, 0.08);
    U.f.frequency.setTargetAtTime(200, t, 0.1);
    for (const n of U.nodes) { try { n.stop(t + 0.5); } catch { /* stopped */ } }
    this.unibeam = null;
  }

  explosion(big = false, pos = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const dur = big ? 2.8 : 1.4;
    // sub boom
    const o = this._osc('sine', big ? 70 : 95), og = this._gain();
    o.frequency.exponentialRampToValueAtTime(24, t + dur * 0.6);
    this._env(og.gain, t, 0.005, big ? 1 : 0.75, dur * 0.6);
    o.connect(og); this._out(og, { pos, wet: 0.5, refDist: 40, rolloff: 0.8 });
    o.start(t); o.stop(t + dur);
    // body: low-passed noise closing down
    const s = this._src(this.noise), f = this._filter('lowpass', big ? 2600 : 3200, 0.9), g = this._gain();
    f.frequency.setValueAtTime(big ? 2600 : 3200, t);
    f.frequency.exponentialRampToValueAtTime(70, t + dur);
    this._env(g.gain, t, 0.004, big ? 0.85 : 0.55, dur);
    s.connect(f).connect(g); this._out(g, { pos, wet: 0.6, refDist: 40, rolloff: 0.8 });
    s.start(t); s.stop(t + dur + 0.1);
    // debris crackle
    const c = this._src(this.noise, false, 0.5), cf = this._filter('highpass', 2500), cg = this._gain(), am = this._gain(0);
    const crackle = this._osc('square', 23), crg = this._gain(0.5);
    crackle.connect(crg).connect(am.gain);
    this._env(cg.gain, t + 0.08, 0.05, 0.15, dur * 0.8);
    c.connect(cf).connect(am).connect(cg); this._out(cg, { pos, wet: 0.4, refDist: 30 });
    c.start(t); crackle.start(t); c.stop(t + dur); crackle.stop(t + dur);
  }

  missile() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      const tt = t + i * 0.07;
      const s = this._src(this.noise), f = this._filter('bandpass', 600, 2), g = this._gain();
      f.frequency.setValueAtTime(500, tt);
      f.frequency.exponentialRampToValueAtTime(2600, tt + 0.45);
      this._env(g.gain, tt, 0.01, 0.2, 0.5);
      s.connect(f).connect(g); this._out(g, { wet: 0.3 });
      s.start(tt); s.stop(tt + 0.6);
    }
    this.clank(0.3);
    this.servo(0.4);
  }

  // ---------------------------------------------------------- mechanical
  servo(amount = 0.5) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const f0 = 380 + Math.random() * 200;
    const o = this._osc('sawtooth', f0), f = this._filter('bandpass', f0 * 2, 8), g = this._gain();
    o.frequency.linearRampToValueAtTime(f0 * (1.4 + Math.random() * 0.4), t + 0.18);
    this._env(g.gain, t, 0.02, 0.05 * amount, 0.2);
    o.connect(f).connect(g); this._out(g, { wet: 0.05 });
    o.start(t); o.stop(t + 0.26);
  }

  clank(amount = 0.5) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    // inharmonic partials = struck metal plate
    for (const [fr, a, d] of [[523, 1, 0.25], [1307, 0.6, 0.18], [2213, 0.4, 0.12], [3301, 0.25, 0.08]]) {
      const o = this._osc('sine', fr * (0.92 + Math.random() * 0.16)), g = this._gain();
      this._env(g.gain, t, 0.001, 0.12 * a * amount, d);
      o.connect(g); this._out(g, { wet: 0.15 });
      o.start(t); o.stop(t + d + 0.05);
    }
    const s = this._src(this.noise), f = this._filter('highpass', 3000), g = this._gain();
    this._env(g.gain, t, 0.001, 0.15 * amount, 0.03);
    s.connect(f).connect(g); this._out(g, { wet: 0 });
    s.start(t); s.stop(t + 0.05);
  }

  footstep() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this._osc('sine', 75), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(40, t + 0.1);
    this._env(g.gain, t, 0.002, 0.35, 0.12);
    o.connect(g); this._out(g, { wet: 0.08 });
    o.start(t); o.stop(t + 0.15);
    this.clank(0.18);
    if (Math.random() < 0.3) this.servo(0.25);
  }

  // armor assembly: a cascade of plate clanks over a rising reactor hum
  suitUp() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 9; i++) setTimeout(() => { this.clank(0.35 + Math.random() * 0.3); if (i % 2) this.servo(0.5); }, i * 95 + Math.random() * 40);
    this.reactorBoot(0.6);
    void t;
  }

  reactorBoot(amt = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this._osc('sine', 55), o2 = this._osc('triangle', 110), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(220, t + 1.1);
    o2.frequency.exponentialRampToValueAtTime(440, t + 1.1);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16 * amt, t + 0.9);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    o.connect(g); o2.connect(g); this._out(g, { wet: 0.3 });
    o.start(t); o2.start(t); o.stop(t + 1.7); o2.stop(t + 1.7);
  }

  hudOn() {
    if (!this.ctx) return;
    [880, 1320, 1760].forEach((f, i) => setTimeout(() => this.ui(f, 0.07), i * 70));
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), bf = this._filter('bandpass', 6000, 3), g = this._gain();
    this._env(g.gain, t, 0.05, 0.05, 0.4);
    s.connect(bf).connect(g); this._out(g, { wet: 0.2 });
    s.start(t); s.stop(t + 0.5);
  }

  // ------------------------------------------------- suit-up bay (spatial)
  // every call takes a world position in the bay scene; the listener
  // follows the bay camera, so arms are heard where they are
  _bayOut(node, pos, wet = 0.12) { return this._out(node, { pos, wet, refDist: 2.2, rolloff: 1.1 }); }

  // servo motor run: pitch climbs while the joint accelerates, settles at the end
  armMotor(pos, dur = 0.8, heavy = false) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime, f0 = (heavy ? 140 : 230) + Math.random() * 60;
    const o = this._osc('sawtooth', f0), o2 = this._osc('square', f0 * 0.5), f = this._filter('bandpass', f0 * 3, 4), g = this._gain();
    o.frequency.linearRampToValueAtTime(f0 * 1.6, t + dur * 0.35);
    o.frequency.linearRampToValueAtTime(f0 * 1.1, t + dur);
    o2.frequency.linearRampToValueAtTime(f0 * 0.8, t + dur * 0.35);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(heavy ? 0.05 : 0.035, t + 0.08);
    g.gain.setValueAtTime(heavy ? 0.05 : 0.035, t + dur - 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f); o2.connect(f); f.connect(g); this._bayOut(g, pos, 0.06);
    o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }

  // hydraulic ram: pressurised hiss with a low pump thump
  hydraulic(pos, amt = 1) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise, false, 0.6), f = this._filter('bandpass', 1800, 1.2), g = this._gain();
    f.frequency.exponentialRampToValueAtTime(700, t + 0.5);
    this._env(g.gain, t, 0.04, 0.09 * amt, 0.5);
    s.connect(f).connect(g); this._bayOut(g, pos, 0.15);
    s.start(t); s.stop(t + 0.6);
    const o = this._osc('sine', 62), og = this._gain();
    o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    this._env(og.gain, t, 0.01, 0.22 * amt, 0.28);
    o.connect(og); this._bayOut(og, pos, 0.1);
    o.start(t); o.stop(t + 0.32);
  }

  // trolley running along the overhead rail
  railRun(pos, dur = 1) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.brown, false, 1.4), f = this._filter('lowpass', 420, 2), g = this._gain();
    const o = this._osc('triangle', 95), og = this._gain(0.015);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.15);
    g.gain.setValueAtTime(0.16, t + Math.max(0.16, dur - 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g); o.connect(og).connect(g); this._bayOut(g, pos, 0.2);
    s.start(t); o.start(t); s.stop(t + dur + 0.05); o.stop(t + dur + 0.05);
  }

  // gripper fingers closing on a part
  gripClamp(pos) {
    if (!this.ctx) return;
    this.armMotor(pos, 0.22);
    setTimeout(() => {
      if (!this.ctx || !this._budget()) return;
      const t = this.ctx.currentTime;
      for (const [fr, a] of [[1900, 1], [3100, 0.5]]) {
        const o = this._osc('square', fr), g = this._gain();
        this._env(g.gain, t, 0.001, 0.04 * a, 0.04);
        o.connect(g); this._bayOut(g, pos, 0.05);
        o.start(t); o.stop(t + 0.06);
      }
    }, 190);
  }

  // a plate seating into its socket
  plateSeat(pos, heavy = false) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const o = this._osc('sine', heavy ? 90 : 140), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(heavy ? 45 : 70, t + 0.12);
    this._env(g.gain, t, 0.002, heavy ? 0.4 : 0.25, 0.16);
    o.connect(g); this._bayOut(g, pos, 0.2);
    o.start(t); o.stop(t + 0.2);
    for (const [fr, a, d] of [[610, 1, 0.22], [1480, 0.55, 0.15], [2650, 0.3, 0.1]]) {
      const p = this._osc('sine', fr * (heavy ? 0.7 : 1) * (0.94 + Math.random() * 0.12)), pg = this._gain();
      this._env(pg.gain, t, 0.001, 0.09 * a, d);
      p.connect(pg); this._bayOut(pg, pos, 0.18);
      p.start(t); p.stop(t + d + 0.05);
    }
  }

  // locking bolts: two sharp clicks then a pneumatic release
  lockBolt(pos) {
    if (!this.ctx) return;
    const click = (dt, fr) => setTimeout(() => {
      if (!this.ctx || !this._budget()) return;
      const t = this.ctx.currentTime;
      const s = this._src(this.noise), f = this._filter('bandpass', fr, 6), g = this._gain();
      this._env(g.gain, t, 0.0005, 0.22, 0.03);
      s.connect(f).connect(g); this._bayOut(g, pos, 0.08);
      s.start(t); s.stop(t + 0.05);
    }, dt);
    click(0, 2600); click(70, 3400);
    setTimeout(() => {
      if (!this.ctx || !this._budget()) return;
      const t = this.ctx.currentTime;
      const s = this._src(this.noise), f = this._filter('highpass', 3500), g = this._gain();
      this._env(g.gain, t, 0.01, 0.05, 0.25);
      s.connect(f).connect(g); this._bayOut(g, pos, 0.12);
      s.start(t); s.stop(t + 0.3);
    }, 140);
  }

  // storage shutters rolling up
  shutter(pos, dur = 1.2) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise, false, 0.5), f = this._filter('bandpass', 900, 3), am = this._gain(0), g = this._gain();
    const lfo = this._osc('square', 22), lg = this._gain(0.5);
    lfo.connect(lg).connect(am.gain);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.07, t + 0.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(am).connect(g); this._bayOut(g, pos, 0.2);
    s.start(t); lfo.start(t); s.stop(t + dur); lfo.stop(t + dur);
  }

  // welding / torque-check crackle at a seam
  weld(pos, dur = 0.45) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise, false, 1.8), f = this._filter('bandpass', 4200, 0.8), am = this._gain(0), g = this._gain();
    const z = this._osc('square', 60 + Math.random() * 40), zg = this._gain(0.6);
    z.connect(zg).connect(am.gain);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
    g.gain.setValueAtTime(0.09, t + dur * 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(am).connect(g); this._bayOut(g, pos, 0.1);
    s.start(t); z.start(t); s.stop(t + dur); z.stop(t + dur);
  }

  // ARC reactor ignition: twist-lock clunk, rising core whine, shimmer
  reactorIgnite(pos) {
    if (!this.ctx) return;
    this.reactorBoot(1.1);
    const t = this.ctx.currentTime;
    const o = this._osc('sine', 320), o2 = this._osc('sine', 323), f = this._filter('bandpass', 1400, 3), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(2200, t + 1.6);
    o2.frequency.exponentialRampToValueAtTime(2215, t + 1.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 1.2);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    o.connect(f); o2.connect(f); f.connect(g); this._bayOut(g, pos, 0.35);
    o.start(t); o2.start(t); o.stop(t + 2.5); o2.stop(t + 2.5);
    [1320, 1760, 2640].forEach((fr, i) => setTimeout(() => this.ui(fr, 0.05), 1300 + i * 90));
  }

  // helmet closing: servo sweep, heavy seal thunk, pressure equalising
  helmetSeal(pos) {
    if (!this.ctx) return;
    this.armMotor(pos, 0.5);
    setTimeout(() => { this.plateSeat(pos, true); this.lockBolt(pos); }, 420);
    setTimeout(() => {
      if (!this.ctx || !this._budget()) return;
      const t = this.ctx.currentTime;
      const s = this._src(this.noise), f = this._filter('bandpass', 2400, 0.9), g = this._gain();
      f.frequency.exponentialRampToValueAtTime(600, t + 0.7);
      this._env(g.gain, t, 0.02, 0.1, 0.7);
      s.connect(f).connect(g); this._bayOut(g, pos, 0.2);
      s.start(t); s.stop(t + 0.8);
    }, 620);
  }

  // short thruster test burst at the boots
  thrusterTest(pos, dur = 1.2) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), f = this._filter('lowpass', 900, 0.7), g = this._gain();
    f.frequency.exponentialRampToValueAtTime(2600, t + 0.3);
    f.frequency.exponentialRampToValueAtTime(700, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g); this._bayOut(g, pos, 0.3);
    s.start(t); s.stop(t + dur + 0.05);
    const r = this._src(this.brown), rg = this._gain();
    this._env(rg.gain, t, 0.08, 0.5, dur);
    r.connect(rg); this._bayOut(rg, pos, 0.2);
    r.start(t); r.stop(t + dur + 0.1);
  }

  // workshop hum (loop) — level 0 stops it
  bayHum(level) {
    if (!this.ctx) return;
    if (!this._hum) {
      const g = this._gain(0), f = this._filter('lowpass', 240, 0.7);
      const o = this._osc('sawtooth', 50), o2 = this._osc('sine', 100), og = this._gain(0.25);
      o.connect(f); o2.connect(og).connect(f); f.connect(g);
      const s = this._src(this.brown, true), sg = this._gain(0.5);
      s.connect(sg).connect(g);
      g.connect(this.amb);
      o.start(); o2.start(); s.start();
      this._hum = g;
    }
    this._hum.gain.setTargetAtTime(level * 0.05, this.ctx.currentTime, 0.4);
  }

  // ------------------------------------------------------------ Stark Tower
  // interior air: HVAC hush + a soft harmonic pad (level 0 fades it out)
  towerHum(level) {
    if (!this.ctx) return;
    if (!this._tower) {
      const g = this._gain(0);
      const s = this._src(this.brown, true, 0.7), f = this._filter('lowpass', 520, 0.6);
      s.connect(f).connect(g);
      const pad = this._gain(0.06), pf = this._filter('lowpass', 900, 0.7);
      for (const fr of [110, 164.8, 220.5]) { const o = this._osc('sine', fr), lfo = this._osc('sine', 0.07 + Math.random() * 0.05), lg = this._gain(0.4); lfo.connect(lg).connect(pad.gain); o.connect(pf); o.start(); lfo.start(); }
      pf.connect(pad).connect(g);
      g.connect(this.amb);
      s.start();
      this._tower = g;
    }
    this._tower.gain.setTargetAtTime(level * 0.16, this.ctx.currentTime, level ? 0.6 : 0.3);
  }

  // pneumatic glass door: air hiss + rail rumble, a soft thunk when it closes
  doorSlide(pos, open = true) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), f = this._filter('bandpass', open ? 2400 : 1600, 0.9), g = this._gain();
    f.frequency.exponentialRampToValueAtTime(open ? 900 : 600, t + 0.5);
    this._env(g.gain, t, 0.05, 0.08, 0.5);
    s.connect(f).connect(g); this._out(g, { pos, wet: 0.2, refDist: 4 });
    s.start(t); s.stop(t + 0.7);
    const r = this._src(this.brown), rf = this._filter('lowpass', 220), rg = this._gain();
    this._env(rg.gain, t, 0.08, 0.12, 0.5);
    r.connect(rf).connect(rg); this._out(rg, { pos, wet: 0.1, refDist: 4 });
    r.start(t); r.stop(t + 0.7);
    if (!open) this.clank?.(0.12);
  }

  // elevator: motor spool-up on departure, two-tone chime on arrival
  elevator(pos, kind = 'start') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (kind === 'ding') {
      [[1318.5, 0], [1046.5, 0.18]].forEach(([fr, d]) => {
        const o = this._osc('sine', fr), o2 = this._osc('sine', fr * 2.01), g = this._gain(), g2 = this._gain(0.25);
        this._env(g.gain, t + d, 0.004, 0.12, 1.1);
        o.connect(g); o2.connect(g2).connect(g); this._out(g, { pos, wet: 0.35, refDist: 5 });
        o.start(t + d); o2.start(t + d); o.stop(t + d + 1.3); o2.stop(t + d + 1.3);
      });
      return;
    }
    const o = this._osc('sawtooth', 48), f = this._filter('lowpass', 160, 1), g = this._gain();
    o.frequency.linearRampToValueAtTime(70, t + 1.6);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
    o.connect(f).connect(g); this._out(g, { wet: 0.15 });
    o.start(t); o.stop(t + 2);
    this.doorSlide(pos, false);
  }

  // ------------------------------------------------------------ city havoc
  // sheet-metal crunch: k 0..1 scales from a dent to a wreck
  carCrunch(pos, k = 0.5) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const dur = 0.25 + k * 0.5;
    const s = this._src(this.noise, false, 0.6 + Math.random() * 0.3), f = this._filter('bandpass', 900 + Math.random() * 500, 1.4), g = this._gain(), am = this._gain(0);
    const rat = this._osc('square', 35 + Math.random() * 30), rg = this._gain(0.5);
    rat.connect(rg).connect(am.gain);
    f.frequency.exponentialRampToValueAtTime(260, t + dur);
    this._env(g.gain, t, 0.003, 0.35 + k * 0.4, dur);
    s.connect(f).connect(am).connect(g); this._out(g, { pos, wet: 0.3, refDist: 14 });
    s.start(t); rat.start(t); s.stop(t + dur + 0.05); rat.stop(t + dur + 0.05);
    // ringing panel
    for (const fr of [310, 487, 733]) {
      const o = this._osc('triangle', fr * (0.9 + Math.random() * 0.2)), og = this._gain();
      this._env(og.gain, t, 0.002, 0.05 + k * 0.04, 0.3 + k * 0.3);
      o.connect(og); this._out(og, { pos, wet: 0.2, refDist: 14 });
      o.start(t); o.stop(t + 0.7 + k * 0.3);
    }
    // low body thud
    const th = this._osc('sine', 90), tg = this._gain();
    th.frequency.exponentialRampToValueAtTime(40, t + 0.18);
    this._env(tg.gain, t, 0.002, 0.3 + k * 0.4, 0.2);
    th.connect(tg); this._out(tg, { pos, wet: 0.1, refDist: 14 });
    th.start(t); th.stop(t + 0.3);
    if (k > 0.45) this.glassBreak(pos, k);
  }

  glassBreak(pos, k = 0.6) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 7; i++) {
      const d = Math.random() * 0.18;
      const o = this._osc('sine', 2800 + Math.random() * 4200), g = this._gain();
      this._env(g.gain, t + d, 0.001, 0.04 * k, 0.08 + Math.random() * 0.15);
      o.connect(g); this._out(g, { pos, wet: 0.25, refDist: 10 });
      o.start(t + d); o.stop(t + d + 0.3);
    }
    const s = this._src(this.noise), f = this._filter('highpass', 4000), g = this._gain();
    this._env(g.gain, t, 0.002, 0.18 * k, 0.25);
    s.connect(f).connect(g); this._out(g, { pos, wet: 0.2, refDist: 10 });
    s.start(t); s.stop(t + 0.35);
  }

  // tyres losing grip: narrow-band noise with a wobbling pitch
  tireScreech(pos, dur = 0.9, k = 0.6) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise, false, 1), f = this._filter('bandpass', 1700 + Math.random() * 400, 12), g = this._gain();
    const w = this._osc('sine', 7 + Math.random() * 4), wg = this._gain(180);
    w.connect(wg).connect(f.frequency);
    f.frequency.linearRampToValueAtTime(1300, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25 * k, t + 0.06);
    g.gain.setValueAtTime(0.25 * k, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g); this._out(g, { pos, wet: 0.2, refDist: 16 });
    s.start(t); w.start(t); s.stop(t + dur + 0.05); w.stop(t + dur + 0.05);
  }

  // short frightened vocalisation: glottal pulse train through vowel formants
  scream(pos, k = 1) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const dur = 0.35 + Math.random() * 0.4;
    const f0 = (Math.random() < 0.5 ? 220 : 330) * (0.9 + Math.random() * 0.25);
    const o = this._osc('sawtooth', f0), vib = this._osc('sine', 6), vg = this._gain(f0 * 0.03);
    vib.connect(vg).connect(o.frequency);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.linearRampToValueAtTime(f0 * 1.35, t + dur * 0.25);
    o.frequency.linearRampToValueAtTime(f0 * 0.8, t + dur);
    const g = this._gain(), mix = this._gain(1);
    const vowel = Math.random() < 0.5 ? [800, 1150, 2900] : [650, 1700, 2700];   // "ah" / "eh"
    for (const [i, fr] of vowel.entries()) {
      const bp = this._filter('bandpass', fr, 8), bg = this._gain([1, 0.6, 0.25][i]);
      o.connect(bp).connect(bg).connect(mix);
    }
    const br = this._src(this.noise), bf = this._filter('bandpass', 2500, 1), bgn = this._gain(0.15);
    br.connect(bf).connect(bgn).connect(mix);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.11 * k, t + 0.04);
    g.gain.setValueAtTime(0.11 * k, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    mix.connect(g); this._out(g, { pos, wet: 0.3, refDist: 10 });
    o.start(t); vib.start(t); br.start(t); o.stop(t + dur + 0.05); vib.stop(t + dur + 0.05); br.stop(t + dur + 0.05);
  }

  hit() { this.damage(8); }

  damage(amount = 8) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const k = Math.min(1, 0.3 + amount / 25);
    const o = this._osc('square', 180), f = this._filter('lowpass', 1200), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(60, t + 0.14);
    this._env(g.gain, t, 0.002, 0.25 * k, 0.16);
    o.connect(f).connect(g); this._out(g, { wet: 0.15 });
    o.start(t); o.stop(t + 0.2);
    this.clank(0.6 * k);
    if (amount > 12) this.spark();
  }

  spark() {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise, false, 1.5), f = this._filter('bandpass', 5000, 1), g = this._gain(), am = this._gain(0);
    const z = this._osc('square', 90), zg = this._gain(0.5);
    z.connect(zg).connect(am.gain);
    this._env(g.gain, t, 0.002, 0.12, 0.2);
    s.connect(f).connect(am).connect(g); this._out(g, { wet: 0.1 });
    s.start(t); z.start(t); s.stop(t + 0.25); z.stop(t + 0.25);
  }

  splash(impact = 5) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), f = this._filter('lowpass', 1400, 0.8), g = this._gain();
    f.frequency.exponentialRampToValueAtTime(300, t + 0.6);
    this._env(g.gain, t, 0.01, Math.min(0.6, 0.2 + impact / 40), 0.7);
    s.connect(f).connect(g); this._out(g, { wet: 0.3 });
    s.start(t); s.stop(t + 0.8);
  }

  ui(freq = 880, vol = 0.1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this._osc('sine', freq), g = this._gain();
    this._env(g.gain, t, 0.004, vol, 0.12);
    o.connect(g); this._out(g, { wet: 0.12 });
    o.start(t); o.stop(t + 0.16);
  }

  checkpoint() {
    if (!this.ctx) return;
    this.ui(740);
    setTimeout(() => this.ui(1100), 90);
  }

  missionComplete() {
    if (!this.ctx) return;
    [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => this.ui(f), i * 130));
  }

  warning() {
    if (!this.ctx) return;
    // two-tone system alert
    [0, 0.22].forEach((d) => {
      const t = this.ctx.currentTime + d;
      const o = this._osc('square', 660), o2 = this._osc('square', 495), f = this._filter('lowpass', 2000), g = this._gain();
      o2.frequency.setValueAtTime(495, t);
      this._env(g.gain, t, 0.005, 0.07, 0.17);
      o.connect(f); o2.connect(f); f.connect(g); this._out(g, { wet: 0.1 });
      o.start(t); o2.start(t); o.stop(t + 0.2); o2.stop(t + 0.2);
    });
  }

  // --------------------------------------------------------------- ambience
  _buildAmbience() {
    const A = this.ambi = {};
    // traffic bed: low road rumble + mid "whoosh" swells
    A.traffic = this._gain(0);
    const tr = this._src(this.brown, true, 0.8), trf = this._filter('lowpass', 400);
    tr.connect(trf).connect(A.traffic);
    const wh = this._src(this.noise, true, 0.6), whf = this._filter('bandpass', 700, 0.6), whg = this._gain(0.35);
    const swell = this._osc('sine', 0.18), sg = this._gain(0.3);
    swell.connect(sg).connect(whg.gain);
    swell.start();
    wh.connect(whf).connect(whg).connect(A.traffic);
    A.traffic.connect(this.amb);
    // crowd babble: formant-filtered noise "voices" with syllabic AM
    A.crowd = this._gain(0);
    for (let i = 0; i < 6; i++) {
      const v = this._src(this.noise, true, 0.9 + Math.random() * 0.2);
      const f1 = this._filter('bandpass', 400 + Math.random() * 500, 4);
      const f2 = this._filter('bandpass', 1200 + Math.random() * 1200, 5);
      const g = this._gain(0), am = this._osc('sine', 3 + Math.random() * 4), amg = this._gain(0.5);
      am.connect(amg).connect(g.gain);
      am.start();
      const mix = this._gain(0.5);
      v.connect(f1).connect(mix); v.connect(f2).connect(mix);
      mix.connect(g).connect(A.crowd);
      v.start();
    }
    A.crowd.connect(this.amb);
    // rain bed
    A.rain = this._gain(0);
    const r1 = this._src(this.noise, true), r1f = this._filter('highpass', 1200), r2 = this._src(this.brown, true), r2f = this._filter('lowpass', 500);
    r1.connect(r1f).connect(A.rain);
    r2.connect(r2f).connect(A.rain);
    A.rain.connect(this.amb);
    // high-altitude city hum
    A.hum = this._gain(0);
    const h = this._src(this.brown, true, 0.5), hf = this._filter('lowpass', 180);
    h.connect(hf).connect(A.hum).connect(this.amb);
    for (const s of [tr, wh, r1, r2, h]) s.start();
    this.hornTimer = 3;
  }

  // per-frame ambience mix: altitude, local crowd/traffic density, weather
  updateAmbience(dt, { altitude = 0, traffic = 0.5, crowd = 0.5, rain = 0, combat = 0 } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, A = this.ambi;
    const low = Math.max(0, 1 - altitude / 160);
    A.traffic.gain.setTargetAtTime(0.18 * low * (0.3 + traffic) * (1 - combat * 0.5), t, 0.5);
    A.crowd.gain.setTargetAtTime(0.12 * Math.max(0, 1 - altitude / 45) * crowd, t, 0.5);
    A.rain.gain.setTargetAtTime(0.22 * rain * (0.6 + 0.4 * low), t, 0.8);
    A.hum.gain.setTargetAtTime(0.1 * (1 - low) * Math.max(0, 1 - altitude / 1200), t, 1);
  }

  horn(pos) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const dur = 0.25 + Math.random() * 0.4;
    const g = this._gain(), f = this._filter('lowpass', 1800, 1);
    const base = 380 + Math.random() * 120;
    for (const m of [1, 1.26]) {
      const o = this._osc('sawtooth', base * m);
      o.connect(f);
      o.start(t); o.stop(t + dur + 0.05);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
    g.gain.setValueAtTime(0.18, t + dur);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
    f.connect(g); this._out(g, { pos, wet: 0.3, refDist: 15 });
  }

  thunder(dist = 800, intensity = 0.7) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const k = Math.max(0.15, Math.min(1, intensity));
    const dur = 3 + Math.random() * 2.5;
    // close strikes start with a sharp crack
    if (dist < 600) {
      const c = this._src(this.noise), cf = this._filter('highpass', 800), cg = this._gain();
      this._env(cg.gain, t, 0.002, 0.6 * k, 0.4);
      c.connect(cf).connect(cg); this._out(cg, { wet: 0.5 });
      c.start(t); c.stop(t + 0.5);
    }
    const s = this._src(this.brown, false, 0.7), f = this._filter('lowpass', 420, 0.7), g = this._gain();
    f.frequency.setValueAtTime(dist < 600 ? 900 : 380, t);
    f.frequency.exponentialRampToValueAtTime(80, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9 * k, t + 0.15);
    // rolling rumble: a few re-swells
    for (let i = 1; i < 4; i++) g.gain.exponentialRampToValueAtTime(0.9 * k * (0.4 + Math.random() * 0.5) / i, t + i * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g); this._out(g, { wet: 0.7, bus: this.amb });
    s.start(t); s.stop(t + dur + 0.1);
  }

  // ---------------------------------------------------------------- emitters
  // Looping spatial sources (sirens, helicopter, nearby engines).
  createEmitter(type) {
    if (!this.ctx) return null;
    const ctx = this.ctx;
    const panner = ctx.createPanner();
    panner.panningModel = 'equalpower';
    panner.distanceModel = 'inverse';
    panner.refDistance = type === 'heli' ? 40 : type === 'siren' ? 25 : 8;
    panner.rolloffFactor = 1.1;
    panner.maxDistance = 5000;
    const out = this._gain(0);
    out.connect(panner).connect(this.amb);
    const send = this._gain(0.15);
    panner.connect(send).connect(this.reverbIn);
    const nodes = [];
    const em = { type, out, panner, nodes, alive: true };
    if (type === 'siren') {
      const o = this._osc('sine', 700), lfo = this._osc('sine', 0.25), lg = this._gain(320);
      const o2 = this._osc('square', 700), o2g = this._gain(0.08);
      lfo.connect(lg); lg.connect(o.frequency); lg.connect(o2.frequency);
      const f = this._filter('lowpass', 2500);
      o.connect(f); o2.connect(o2g).connect(f); f.connect(out);
      nodes.push(o, lfo, o2);
      em.level = 0.22;
    } else if (type === 'heli') {
      // blade slap: amplitude-modulated low noise + tail-rotor whine
      const n = this._src(this.brown, true), f = this._filter('lowpass', 500), am = this._gain(0);
      const chop = this._osc('square', 11.5), cg = this._gain(0.5);
      chop.connect(cg).connect(am.gain);
      n.connect(f).connect(am).connect(out);
      const n2 = this._src(this.noise, true), f2 = this._filter('bandpass', 180, 3), am2 = this._gain(0);
      cg.connect(am2.gain);
      n2.connect(f2).connect(am2).connect(out);
      const tail = this._osc('sawtooth', 1150), tf = this._filter('bandpass', 1150, 10), tg = this._gain(0.04);
      tail.connect(tf).connect(tg).connect(out);
      nodes.push(n, chop, n2, tail);
      em.level = 0.9;
    } else if (type === 'jet') {
      // turbofan: filtered-noise roar + rising turbine whine; em.set(pos, gain, rpm) with rpm 0..1 spools it,
      // the whine glides with the closing speed (doppler-ish) via em.pitch
      const n = this._src(this.noise, true), f = this._filter('bandpass', 700, 0.8), ng = this._gain(0.9);
      n.connect(f).connect(ng).connect(out);
      const b = this._src(this.brown, true), bf = this._filter('lowpass', 260), bg = this._gain(0.9);
      b.connect(bf).connect(bg).connect(out);
      const w = this._osc('sawtooth', 1500), wf = this._filter('bandpass', 1500, 8), wg = this._gain(0.05);
      w.connect(wf).connect(wg).connect(out);
      nodes.push(n, b, w);
      em.jet = { f, w, wf };
      em.level = 0.8;
      panner.refDistance = 70;
    } else if (type === 'alarm') {
      // car alarm: alternating two-tone square wail
      const o = this._osc('square', 900), lfo = this._osc('square', 2.2), lg = this._gain(260);
      lfo.connect(lg).connect(o.frequency);
      const f = this._filter('bandpass', 1100, 1.2);
      o.connect(f).connect(out);
      nodes.push(o, lfo);
      em.level = 0.08;
    } else if (type === 'fire') {
      // burning wreck: low roar + crackle
      const n = this._src(this.brown, true), f = this._filter('lowpass', 380), ng = this._gain(0.8);
      n.connect(f).connect(ng).connect(out);
      const c = this._src(this.noise, true, 0.7), cf = this._filter('highpass', 2200), am = this._gain(0);
      const pop = this._osc('square', 17), pg = this._gain(0.5);
      pop.connect(pg).connect(am.gain);
      c.connect(cf).connect(am).connect(out);
      nodes.push(n, c, pop);
      em.level = 0.35;
      panner.refDistance = 10;
    } else if (type === 'engine') {
      const o = this._osc('sawtooth', 55), f = this._filter('lowpass', 300, 2);
      const n = this._src(this.brown, true), ng = this._gain(0.4);
      o.connect(f); n.connect(ng).connect(f); f.connect(out);
      nodes.push(o, n);
      em.osc = o; em.filter = f;
      em.level = 0.12;
    }
    for (const n of nodes) n.start();
    em.set = (pos, gain = 1, rpm = 0) => {
      const t = ctx.currentTime;
      panner.positionX.setTargetAtTime(pos.x, t, 0.05);
      panner.positionY.setTargetAtTime(pos.y, t, 0.05);
      panner.positionZ.setTargetAtTime(pos.z, t, 0.05);
      out.gain.setTargetAtTime(em.level * gain, t, 0.2);
      if (em.jet) { const k = 1 + (em.pitch || 0); em.jet.f.frequency.setTargetAtTime((500 + rpm * 900) * k, t, 0.15); em.jet.w.frequency.setTargetAtTime((1100 + rpm * 1500) * k, t, 0.15); em.jet.wf.frequency.setTargetAtTime((1100 + rpm * 1500) * k, t, 0.15); }
      if (em.osc) { em.osc.frequency.setTargetAtTime(45 + rpm * 90, t, 0.2); em.filter.frequency.setTargetAtTime(200 + rpm * 600, t, 0.2); }
    };
    em.stop = () => {
      if (!em.alive) return;
      em.alive = false;
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.2);
      setTimeout(() => { for (const n of nodes) { try { n.stop(); } catch { /* */ } } out.disconnect(); panner.disconnect(); }, 1200);
      this.emitters.delete(em);
    };
    this.emitters.add(em);
    return em;
  }

  // ------------------------------------------------------ wanted system
  // gunshot report for police / military fire: pistol crack, rifle burst crack, heavy thump
  gunshot(pos = null, kind = 'pistol') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const heavy = kind === 'heavy', rifle = kind === 'rifle';
    const s = this._src(this.noise), f = this._filter('bandpass', heavy ? 700 : rifle ? 1500 : 2100, 0.9), g = this._gain();
    f.frequency.exponentialRampToValueAtTime(heavy ? 160 : 380, t + (heavy ? 0.28 : 0.12));
    this._env(g.gain, t, 0.001, heavy ? 0.7 : rifle ? 0.5 : 0.42, heavy ? 0.3 : rifle ? 0.16 : 0.12);
    s.connect(f).connect(g); this._out(g, { pos, wet: heavy ? 0.45 : 0.3, refDist: heavy ? 30 : 20 });
    s.start(t); s.stop(t + (heavy ? 0.4 : 0.2));
    const o = this._osc('sine', heavy ? 120 : 190), og = this._gain();
    o.frequency.exponentialRampToValueAtTime(heavy ? 34 : 55, t + 0.14);
    this._env(og.gain, t, 0.001, heavy ? 0.6 : 0.3, 0.15);
    o.connect(og); this._out(og, { pos, wet: 0.2, refDist: 20 });
    o.start(t); o.stop(t + 0.22);
  }

  // police radio: key-up squelch, static burst, tail click (own suit-side sound, no position)
  radio() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const click = this._osc('square', 1500), cg = this._gain();
    this._env(cg.gain, t, 0.002, 0.07, 0.04);
    click.connect(cg); this._out(cg, { wet: 0 }); click.start(t); click.stop(t + 0.06);
    const s = this._src(this.noise), f = this._filter('bandpass', 2600, 1.4), g = this._gain();
    g.gain.setValueAtTime(0.0001, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.08);
    g.gain.setValueAtTime(0.11, t + 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    s.connect(f).connect(g); this._out(g, { wet: 0 }); s.start(t + 0.05); s.stop(t + 0.46);
    const tail = this._osc('square', 900), tg = this._gain();
    this._env(tg.gain, t + 0.4, 0.002, 0.05, 0.05);
    tail.connect(tg); this._out(tg, { wet: 0 }); tail.start(t + 0.4); tail.stop(t + 0.5);
  }

  // rising sting when the wanted level goes up (pitch and weight grow with the level)
  wantedUp(level = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, L = Math.max(1, Math.min(5, level));
    for (let i = 0; i < Math.min(3, 1 + (L >> 1)); i++) {
      const d = i * 0.13, f0 = 440 + L * 40 + i * 60;
      const o = this._osc('sawtooth', f0), f = this._filter('lowpass', 1800), g = this._gain();
      o.frequency.setValueAtTime(f0, t + d);
      o.frequency.exponentialRampToValueAtTime(f0 * 1.5, t + d + 0.16);
      this._env(g.gain, t + d, 0.004, 0.13, 0.2);
      o.connect(f).connect(g); this._out(g, { wet: 0.3 });
      o.start(t + d); o.stop(t + d + 0.28);
    }
    if (L >= 4) {
      const o = this._osc('sine', 70), g = this._gain();
      o.frequency.exponentialRampToValueAtTime(34, t + 0.9);
      this._env(g.gain, t, 0.01, 0.5, 0.9);
      o.connect(g); this._out(g, { wet: 0.5 }); o.start(t); o.stop(t + 1);
    }
  }

  // ------------------------------------------------------ combat powers
  // a short one-shot loop handle for sustained effects
  _loopHandle(nodes, g, release = 0.12) {
    return {
      stop: () => {
        const t = this.ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + release);
        for (const n of nodes) { try { n.stop(t + release + 0.05); } catch { /* */ } }
      },
    };
  }

  // unibeam activation, separate from the beam loop: a capacitor whine that
  // climbs for `charge` seconds, then the release — sub drop + crack
  unibeamCharge(charge = 0.38) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this._osc('sine', 180), og = this._gain();
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(1900, t + charge);
    const trem = this._osc('sine', 22), tg = this._gain(0.4);
    trem.connect(tg).connect(og.gain);
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.16, t + charge * 0.9);
    og.gain.exponentialRampToValueAtTime(0.0001, t + charge + 0.06);
    o.connect(og); this._out(og, { wet: 0.2 });
    o.start(t); trem.start(t); o.stop(t + charge + 0.1); trem.stop(t + charge + 0.1);
    const n = this._src(this.noise), nf = this._filter('bandpass', 800, 3), ng = this._gain();
    nf.frequency.setValueAtTime(600, t);
    nf.frequency.exponentialRampToValueAtTime(5200, t + charge);
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.12, t + charge);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + charge + 0.05);
    n.connect(nf).connect(ng); this._out(ng, { wet: 0.3 });
    n.start(t); n.stop(t + charge + 0.1);
    // release
    const r = t + charge;
    const sub = this._osc('sine', 130), sg = this._gain();
    sub.frequency.setValueAtTime(130, r);
    sub.frequency.exponentialRampToValueAtTime(34, r + 0.45);
    this._env(sg.gain, r, 0.004, 0.9, 0.5);
    sub.connect(sg); this._out(sg, { wet: 0.35 });
    sub.start(r); sub.stop(r + 0.6);
    const c = this._src(this.noise), cf = this._filter('highpass', 900), cg = this._gain();
    this._env(cg.gain, r, 0.002, 0.5, 0.18);
    c.connect(cf).connect(cg); this._out(cg, { wet: 0.4 });
    c.start(r); c.stop(r + 0.25);
  }

  // boot / elbow thruster burst (approach dash, finisher drive)
  dashBurst(pos = null, k = 1) {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), f = this._filter('bandpass', 700, 1.4), g = this._gain();
    f.frequency.setValueAtTime(500, t);
    f.frequency.exponentialRampToValueAtTime(2600, t + 0.18);
    f.frequency.exponentialRampToValueAtTime(900, t + 0.4);
    this._env(g.gain, t, 0.01, 0.42 * k, 0.38);
    s.connect(f).connect(g); this._out(g, { wet: 0.2 });
    s.start(t); s.stop(t + 0.45);
    const o = this._osc('sine', 90), og = this._gain();
    o.frequency.exponentialRampToValueAtTime(45, t + 0.2);
    this._env(og.gain, t, 0.003, 0.35 * k, 0.2);
    o.connect(og); this._out(og, { wet: 0.1 });
    o.start(t); o.stop(t + 0.25);
    void pos;
  }

  // a hatch / compartment opening (servo + latch)
  hatch(k = 0.6) { this.servo(k); this.clank(k * 0.5); }

  // one micro-missile leaving its tube
  missileWhoosh() {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), f = this._filter('bandpass', 500, 2.2), g = this._gain();
    f.frequency.setValueAtTime(420 + Math.random() * 200, t);
    f.frequency.exponentialRampToValueAtTime(2800, t + 0.35);
    this._env(g.gain, t, 0.008, 0.22, 0.42);
    s.connect(f).connect(g); this._out(g, { wet: 0.3 });
    s.start(t); s.stop(t + 0.5);
  }

  // nanotech shimmer: particles flowing into a new shape
  nanoForm(dur = 0.5) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = this._osc('sine', 900 + i * 370), m = this._osc('sine', 47 + i * 13), mg = this._gain(260), g = this._gain();
      m.connect(mg).connect(o.frequency);
      o.frequency.setValueAtTime(700 + i * 300, t);
      o.frequency.exponentialRampToValueAtTime(2400 + i * 500, t + dur);
      this._env(g.gain, t + i * 0.04, 0.05, 0.05, dur);
      o.connect(g); this._out(g, { wet: 0.35 });
      o.start(t); m.start(t); o.stop(t + dur + 0.2); m.stop(t + dur + 0.2);
    }
    const s = this._src(this.noise), f = this._filter('highpass', 5000), g = this._gain();
    this._env(g.gain, t, 0.1, 0.08, dur);
    s.connect(f).connect(g); this._out(g, { wet: 0.3 });
    s.start(t); s.stop(t + dur + 0.2);
  }

  // Mark L laser array: a hard electric buzz while it fires
  laserLoop() {
    if (!this.ctx) return { stop() {} };
    const t = this.ctx.currentTime;
    const g = this._gain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.05);
    const a = this._osc('sawtooth', 220), b = this._osc('sawtooth', 331), f = this._filter('bandpass', 2400, 1.2);
    const lfo = this._osc('square', 31), lg = this._gain(0.35), am = this._gain(0.7);
    lfo.connect(lg).connect(am.gain);
    a.connect(f); b.connect(f); f.connect(am).connect(g);
    const s = this._src(this.noise, true), sf = this._filter('highpass', 4000), sg = this._gain(0.4);
    s.connect(sf).connect(sg).connect(g);
    this._out(g, { wet: 0.3 });
    const nodes = [a, b, lfo, s];
    for (const n of nodes) n.start(t);
    return this._loopHandle(nodes, g, 0.15);
  }

  // charge hum that climbs for `dur` seconds (nano cannon, slam wind-up)
  chargeHum(dur = 0.6, base = 70) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this._osc('sawtooth', base), f = this._filter('lowpass', 300, 6), g = this._gain();
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * 4, t + dur);
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(3000, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + dur);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
    o.connect(f).connect(g); this._out(g, { wet: 0.3 });
    o.start(t); o.stop(t + dur + 0.12);
    const w = this._osc('sine', 600), wg = this._gain();
    w.frequency.exponentialRampToValueAtTime(3200, t + dur);
    this._env(wg.gain, t, dur * 0.8, 0.05, 0.1);
    w.connect(wg); this._out(wg, { wet: 0.2 });
    w.start(t); w.stop(t + dur + 0.15);
  }

  // heavy energy discharge (nano cannon shot)
  cannonFire() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this._osc('sine', 160), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(30, t + 0.6);
    this._env(g.gain, t, 0.003, 1, 0.65);
    o.connect(g); this._out(g, { wet: 0.5 });
    o.start(t); o.stop(t + 0.7);
    const car = this._osc('sawtooth', 1200), cg = this._gain(), cf = this._filter('lowpass', 6000, 1);
    car.frequency.exponentialRampToValueAtTime(90, t + 0.35);
    cf.frequency.exponentialRampToValueAtTime(400, t + 0.35);
    this._env(cg.gain, t, 0.002, 0.3, 0.35);
    car.connect(cf).connect(cg); this._out(cg, { wet: 0.4 });
    car.start(t); car.stop(t + 0.4);
    const s = this._src(this.noise), sf = this._filter('highpass', 1200), sg = this._gain();
    this._env(sg.gain, t, 0.001, 0.6, 0.15);
    s.connect(sf).connect(sg); this._out(sg, { wet: 0.4 });
    s.start(t); s.stop(t + 0.2);
  }

  // War Machine shoulder gun: spin-up whine + rapid report, as one loop
  minigunLoop() {
    if (!this.ctx) return { stop() {} };
    const t = this.ctx.currentTime;
    const g = this._gain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.45, t + 0.08);
    const s = this._src(this.noise, true), f = this._filter('bandpass', 1500, 0.9), am = this._gain(0);
    const lfo = this._osc('square', 24), lg = this._gain(0.5);
    lfo.connect(lg).connect(am.gain);
    s.connect(f).connect(am).connect(g);
    const thump = this._osc('square', 24), tf = this._filter('lowpass', 140, 2), tg = this._gain(0.5);
    thump.connect(tf).connect(tg).connect(g);
    const whine = this._osc('sawtooth', 300), wf = this._filter('bandpass', 900, 6), wg = this._gain(0.06);
    whine.frequency.setValueAtTime(200, t);
    whine.frequency.exponentialRampToValueAtTime(900, t + 0.4);
    whine.connect(wf).connect(wg).connect(g);
    this._out(g, { wet: 0.25 });
    const nodes = [s, lfo, thump, whine];
    for (const n of nodes) n.start(t);
    return this._loopHandle(nodes, g, 0.25);
  }

  // ground slam: the explosion body plus a long sub rumble and grit
  slam() {
    if (!this.ctx) return;
    this.explosion(true);
    const t = this.ctx.currentTime;
    const o = this._osc('sine', 48), g = this._gain();
    o.frequency.exponentialRampToValueAtTime(22, t + 1.6);
    this._env(g.gain, t, 0.01, 0.9, 1.6);
    o.connect(g); this._out(g, { wet: 0.4 });
    o.start(t); o.stop(t + 1.8);
    this.clank(1);
  }

  // fast air-tearing whoosh with a phase zap (stealth blitz legs)
  blitz() {
    if (!this.ctx || !this._budget()) return;
    const t = this.ctx.currentTime;
    const s = this._src(this.noise), f = this._filter('bandpass', 3000, 1.5), g = this._gain();
    f.frequency.setValueAtTime(4200, t);
    f.frequency.exponentialRampToValueAtTime(380, t + 0.3);
    this._env(g.gain, t, 0.005, 0.4, 0.3);
    s.connect(f).connect(g); this._out(g, { wet: 0.25 });
    s.start(t); s.stop(t + 0.35);
    const o = this._osc('square', 1600), og = this._gain(), of = this._filter('lowpass', 3000);
    o.frequency.exponentialRampToValueAtTime(120, t + 0.12);
    this._env(og.gain, t, 0.002, 0.08, 0.12);
    o.connect(of).connect(og); this._out(og, { wet: 0.2 });
    o.start(t); o.stop(t + 0.15);
  }

  setMasterVolume(v) {
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1);
  }
}

// one-shot gates: dur = how long the voice holds a slot (s), max = concurrent of
// that kind, gap = min spacing (s), cull = inaudible beyond (m), arg = index of the pos argument
const MAX_VOICES = 22;
const DEF_GATE = { dur: 0.6, max: 4, gap: 0.03, cull: 450, arg: -1 };
export const GATED = {
  explosion: { dur: 1.8, max: 4, gap: 0.07, cull: 380, arg: 1 },   // only nearby blasts are heard (user request)
  impact: { dur: 0.3, max: 4, gap: 0.04, cull: 160, arg: 0 },
  _repulsorSynth: { dur: 0.4, max: 4, gap: 0.05, cull: 1e9, arg: -1 },
  missile: { dur: 0.8, max: 3, gap: 0.08, cull: 1e9, arg: -1 },
  carCrunch: { dur: 0.8, max: 3, gap: 0.08, cull: 300, arg: 0 },
  glassBreak: { dur: 0.8, max: 3, gap: 0.08, cull: 250, arg: 0 },
  tireScreech: { dur: 0.9, max: 2, gap: 0.2, cull: 250, arg: 0 },
  scream: { dur: 1.2, max: 2, gap: 0.3, cull: 160, arg: 0 },
  horn: { dur: 0.6, max: 2, gap: 0.2, cull: 250, arg: 0 },
  spark: { dur: 0.2, max: 3, gap: 0.05, cull: 1e9, arg: -1 },
  damage: { dur: 0.3, max: 2, gap: 0.08, cull: 1e9, arg: -1 },
  footstep: { dur: 0.2, max: 2, gap: 0.08, cull: 1e9, arg: -1 },
  servo: { dur: 0.3, max: 2, gap: 0.06, cull: 1e9, arg: -1 },
  clank: { dur: 0.3, max: 2, gap: 0.06, cull: 1e9, arg: -1 },
  dashBurst: { dur: 0.5, max: 2, gap: 0.08, cull: 250, arg: 0 },
  missileWhoosh: { dur: 0.6, max: 3, gap: 0.06, cull: 1e9, arg: -1 },
  chargeHum: { dur: 0.6, max: 2, gap: 0.1, cull: 1e9, arg: -1 },
  cannonFire: { dur: 0.6, max: 2, gap: 0.06, cull: 1e9, arg: -1 },
  slam: { dur: 0.8, max: 2, gap: 0.1, cull: 1e9, arg: -1 },
  blitz: { dur: 0.8, max: 2, gap: 0.1, cull: 1e9, arg: -1 },
  splash: { dur: 0.6, max: 2, gap: 0.1, cull: 1e9, arg: -1 },
  gunshot: { dur: 0.4, max: 6, gap: 0.035, cull: 420, arg: 0 },
  radio: { dur: 0.6, max: 1, gap: 1.2, cull: 1e9, arg: -1 },
  wantedUp: { dur: 1.2, max: 1, gap: 0.5, cull: 1e9, arg: -1 },
};
for (const name of Object.keys(GATED)) {
  const f = AudioEngine.prototype[name];
  if (typeof f !== 'function') continue;
  const arg = GATED[name].arg;
  AudioEngine.prototype[name] = function (...a) { return this.admit(name, arg >= 0 ? a[arg] : null) ? f.apply(this, a) : undefined; };
}
// gate an external sound table (invasion, Hulk...) through the governor and
// route it to its own tag bus, so a focus() on that tag keeps it in front
export function gateSounds(table, prefix, gates) {
  for (const [name, g] of Object.entries(gates)) {
    const f = table[name];
    if (typeof f !== 'function') continue;
    GATED[prefix + name] = g;
    table[name] = (...a) => {
      if (!audio.admit(prefix + name, g.arg >= 0 ? a[g.arg] : null)) return undefined;
      audio._route = audio.tagBus(prefix);
      try { return f(...a); } finally { audio._route = null; }
    };
  }
}
// the synth path already had its own coarse budget; the governor replaces it
AudioEngine.prototype._budget = function () { return true; };

export const audio = new AudioEngine();
if (typeof window !== 'undefined') window.__audio = audio; // debug: __audio.ctx.state, __audio.healed

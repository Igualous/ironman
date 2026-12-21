// ---------------------------------------------------------------------------
// Game-time scheduler for mission scripts. Missions are written as async
// functions (`await this.wait(2)`, `await this.until(() => door.open)`), and
// every pending await is resolved from the frame loop, so pausing the game
// pauses the script, fast-forward speeds it up, and aborting a mission
// (retry, quit) rejects every pending await with ABORT so the script unwinds.
// ---------------------------------------------------------------------------
export const ABORT = Symbol('mission-abort');

export class Scheduler {
  constructor() {
    this.time = 0;
    this.waits = [];
    this.tickers = [];
    this.aborted = false;
  }

  update(dt) {
    if (this.aborted) return;
    this.time += dt;
    // tickers first so tweens land on their final value before awaiters resume
    for (let i = this.tickers.length - 1; i >= 0; i--) {
      const t = this.tickers[i];
      let done = false;
      try { done = t.fn(dt); } catch (e) { console.error(e); done = true; }
      if (done) { this.tickers.splice(i, 1); t.res?.(); }
    }
    for (let i = this.waits.length - 1; i >= 0; i--) {
      const w = this.waits[i];
      let ok = false;
      try { ok = w.test(); } catch (e) { console.error(e); ok = true; }
      if (ok) { this.waits.splice(i, 1); w.res(); }
    }
  }

  _push(test) {
    return new Promise((res, rej) => {
      if (this.aborted) { rej(ABORT); return; }
      this.waits.push({ test, res, rej });
    });
  }

  wait(sec) {
    const end = this.time + sec;
    return this._push(() => this.time >= end);
  }

  until(fn, timeout = Infinity) {
    const end = this.time + timeout;
    return this._push(() => fn() || this.time >= end);
  }

  // per-frame callback; resolves when fn returns true
  every(fn) {
    return new Promise((res, rej) => {
      if (this.aborted) { rej(ABORT); return; }
      this.tickers.push({ fn, res, rej });
    });
  }

  // tween 0..1 over dur seconds (fn receives eased t)
  tween(dur, fn, ease = easeInOut) {
    const start = this.time;
    fn(0);
    return this.every(() => {
      const t = Math.min(1, (this.time - start) / Math.max(1e-3, dur));
      fn(ease(t));
      return t >= 1;
    });
  }

  // fire-and-forget per-frame job that lives until the mission ends
  loop(fn) {
    this.tickers.push({ fn: (dt) => { fn(dt); return false; } });
  }

  abort() {
    this.aborted = true;
    for (const w of this.waits) w.rej(ABORT);
    for (const t of this.tickers) t.rej?.(ABORT);
    this.waits = [];
    this.tickers = [];
  }
}

export const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);
export const easeIn = (t) => t * t * t;
export const linear = (t) => t;

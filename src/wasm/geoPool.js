// Main-thread side of the geometry worker. Transferables only (no SharedArrayBuffer, no COOP/COEP).
// Disabled by ?noworker, ?legacygeo or when Worker is unavailable; any worker failure flips the pool
// to `dead` and callers fall back to expanding on the main thread (kernels.expand) — see CityStreamer.
// The WASM backend inside the worker is opt-in (?wasm): at realistic cell sizes it was not faster
// than the optimised JS kernel once the copy-out is counted (docs: scripts/dev/bench_geobuf.mjs).
import { FLAGS, status } from './index.js';
import { primTable } from '../city/geobuf.js';
// public/wasm/geo.wasm is optional (scripts/build-wasm.sh): resolved at runtime so the build never needs it
const wasmUrl = (import.meta.env?.BASE_URL || '/') + 'wasm/geo.wasm';

const wantWasm = typeof location !== 'undefined' && /[?&]wasm\b/.test(location.search) && !FLAGS.nowasm;
const legacy = typeof location !== 'undefined' && /[?&]legacygeo\b/.test(location.search);

class GeoPool {
  constructor() {
    this.worker = null; this.ready = false; this.dead = false; this.jobs = new Map(); this.id = 0; this.backend = 'js';
    if (FLAGS.noworker || legacy || typeof Worker === 'undefined') { this.dead = true; return; }
    try {
      const w = new Worker(new URL('./geo.worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (ev) => {
        const m = ev.data;
        if (m.t === 'ready') { this.ready = true; this.backend = m.backend; status.backend = m.backend; if (m.error) status.error = m.error; return; }
        const j = this.jobs.get(m.id);
        if (!j) return;
        this.jobs.delete(m.id);
        if (m.t === 'done') j.resolve(m.res); else j.reject(new Error(m.error));
      };
      w.onerror = (e) => this._die(e.message || 'worker error');
      w.postMessageerror = () => this._die('messageerror');
      const T = primTable();
      w.postMessage({ t: 'init', T: { n: T.n, off: T.off, pos: T.pos, nrm: T.nrm }, wasm: wantWasm, url: wasmUrl });
      this.worker = w;
    } catch (e) { this._die(String(e && e.message || e)); }
  }
  _die(msg) {
    if (this.dead) return;
    this.dead = true; this.ready = false; status.error = msg;
    console.warn('[geo worker] disabled, using main thread:', msg);
    for (const j of this.jobs.values()) j.reject(new Error(msg));
    this.jobs.clear();
    try { this.worker?.terminate(); } catch { /* ignore */ }
  }
  get usable() { return this.ready && !this.dead; }
  // cmds is transferred (zero-copy hand-off); the caller rebuilds the cell inline if the job fails
  expand(cmds, n) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.jobs.set(id, { resolve, reject });
      try { this.worker.postMessage({ t: 'job', id, cmds, n }, [cmds.buffer]); } catch (e) { this.jobs.delete(id); reject(e); }
    });
  }
}

let pool = null;
export function geoPool() { return pool || (pool = new GeoPool()); }

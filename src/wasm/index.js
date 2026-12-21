// Geometry kernel loader: WASM when available, otherwise the JS reference kernels.
// Flags (query string): ?nowasm  -> never load the .wasm (pure JS kernels)
//                       ?noworker -> expand on the main thread (see src/wasm/geoPool.js)
// Everything here is failure-tolerant: any error while fetching/compiling/instantiating the module
// is captured in `status.error` and the JS kernels are used instead; the game never depends on it.
import { expand as expandJS } from './kernels.js';

const search = typeof location !== 'undefined' ? location.search : '';
export const FLAGS = { nowasm: /[?&]nowasm\b/.test(search), noworker: /[?&]noworker\b/.test(search) };
export const status = { backend: 'js', error: null, wasmBytes: 0 };

// Instantiate geo.wasm and bind the primitive table T (see primTable()). Resolves to an
// expand(cmds, n) function with the same contract as kernels.expand, or null on any failure.
export async function createWasmExpand(T, url) {
  if (FLAGS.nowasm) return null;
  try {
    if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly unavailable');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`geo.wasm HTTP ${res.status}`);
    const bytes = await res.arrayBuffer();
    // a dev server answering 200 with index.html (missing file) must not crash instantiate
    if (bytes.byteLength < 8 || new Uint8Array(bytes, 0, 4).join() !== '0,97,115,109') throw new Error('geo.wasm missing (not a wasm binary)');
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const x = instance.exports;
    x._initialize?.();
    status.wasmBytes = bytes.byteLength;
    const put = (arr) => { const p = x.geo_alloc(arr.byteLength); new Uint8Array(x.memory.buffer, p, arr.byteLength).set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength)); return p; };
    const pPos = put(T.pos), pNrm = put(T.nrm), pOff = put(T.off);
    x.geo_table(pPos, pNrm, pOff);
    x.geo_mark();
    const expand = (cmds, n) => {
      x.geo_reset();
      const pc = x.geo_alloc(n * 24 * 8);
      const total = (new Float64Array(x.memory.buffer, pc, n * 24).set(cmds.subarray(0, n * 24)), x.geo_count(pc, n));
      if (!total) return { count: 0, pos: null, nrm: null, col: null, det: null, bounds: null };
      const pP = x.geo_alloc(total * 12), pN = x.geo_alloc(total * 12), pC = x.geo_alloc(total * 12), pD = x.geo_alloc(total * 16), pB = x.geo_alloc(80);
      if (!pP || !pN || !pC || !pD || !pB) throw new Error('wasm out of memory');
      x.geo_expand(pc, n, pP, pN, pC, pD, pB);
      const buf = x.memory.buffer;           // (re)taken after the last possible grow()
      const out = {
        count: total,
        pos: new Float32Array(buf, pP, total * 3).slice(), nrm: new Float32Array(buf, pN, total * 3).slice(),
        col: new Float32Array(buf, pC, total * 3).slice(), det: new Float32Array(buf, pD, total * 4).slice(),
        bounds: Array.from(new Float64Array(buf, pB, 10)),
      };
      return out;
    };
    // self-test against the JS kernel on a unit box before trusting the module
    const probe = new Float64Array(24); probe[0] = 0; probe[1] = probe[2] = probe[3] = 0.5; probe[4 + 3] = 1;
    probe[8] = 2; probe[13] = 3; probe[18] = 4; probe[23] = 1;     // scale (2,3,4)
    const a = expand(probe, 1), b = expandJS(T, probe, 1);
    for (let i = 0; i < a.pos.length; i++) if (a.pos[i] !== b.pos[i] || a.nrm[i] !== b.nrm[i]) throw new Error('wasm self-test mismatch');
    status.backend = 'wasm';
    return expand;
  } catch (e) {
    status.error = String(e && e.message || e);
    console.warn('[wasm] geometry kernel unavailable, using JS:', status.error);
    return null;
  }
}

// Geometry worker: expands primitive command buffers into vertex arrays off the main thread.
// Protocol: main -> {t:'init', T, wasm:boolean, url}  |  {t:'job', id, cmds, n}
//           worker -> {t:'ready', backend, error}      |  {t:'done', id, res} (arrays transferred) | {t:'fail', id, error}
import { expand as expandJS } from './kernels.js';
import { createWasmExpand, status } from './index.js';

let T = null, expand = null;
self.onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.t === 'init') {
      T = m.T; expand = (c, n) => expandJS(T, c, n);
      if (m.wasm) { const w = await createWasmExpand(T, m.url); if (w) expand = w; }
      self.postMessage({ t: 'ready', backend: status.backend, error: status.error });
    } else if (m.t === 'job') {
      const res = expand(m.cmds, m.n);
      const tr = res.count ? [res.pos.buffer, res.nrm.buffer, res.col.buffer, res.det.buffer] : [];
      self.postMessage({ t: 'done', id: m.id, res }, tr);
    }
  } catch (e) {
    self.postMessage({ t: 'fail', id: m.id, error: String(e && e.message || e) });
  }
};

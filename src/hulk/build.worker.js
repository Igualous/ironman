// Builds one Hulk LOD off the main thread (the SDF mesher takes 0.3-3 s).
import { buildLod } from './mesher.js';

self.onmessage = (e) => {
  const r = buildLod(e.data.level);
  self.postMessage({ level: e.data.level, r }, [r.position.buffer, r.normal.buffer, r.index.buffer, r.skinIndex.buffer, r.skinWeight.buffer, r.skin.buffer]);
};

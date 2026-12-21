// ---------------------------------------------------------------------------
// Neural TTS worker (Piper VITS voices, onnxruntime-web, off the main thread).
//
// Messages in:   { type: 'load', voice }                  fetch + open a voice
//                { type: 'speak', id, voice, text, speed } synthesize one line
// Messages out:  { type: 'ready', voice } | { type: 'progress', voice, frac }
//                { type: 'audio', id, pcm: Float32Array, rate, part, last }  one sentence
//                { type: 'error', id?, voice?, msg }
//
// Models come from the Piper voice mirror on Hugging Face and are kept in the
// Cache Storage ('jarvis-tts-v1'), so they download once (~60 MB per voice).
// The phonemizer is espeak-ng compiled to WASM (piper-phonemize); its loader
// ships inside @diffusionstudio/vits-web (pinned 1.0.3: the chunk name below
// is that build's), the .wasm/.data load from the same CDN the package uses.
// One InferenceSession per voice stays open, single-threaded (the page is not
// cross-origin isolated, and the game owns the other cores anyway).
// ---------------------------------------------------------------------------
import * as ort from 'onnxruntime-web';
import { createPiperPhonemize } from '../../node_modules/@diffusionstudio/vits-web/dist/piper-DeOu3H9E.js';

const HF = 'https://huggingface.co/diffusionstudio/piper-voices/resolve/main';
const ORT = 'https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.18.0/';
const PHON = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize';
const VOICES = {
  'en_GB-alan-medium': 'en/en_GB/alan/medium/en_GB-alan-medium.onnx',
  'pt_BR-faber-medium': 'pt/pt_BR/faber/medium/pt_BR-faber-medium.onnx',
  'en_GB-vctk-medium': 'en/en_GB/vctk/medium/en_GB-vctk-medium.onnx',
  'en_GB-semaine-medium': 'en/en_GB/semaine/medium/en_GB-semaine-medium.onnx',
  'en_GB-northern_english_male-medium': 'en/en_GB/northern_english_male/medium/en_GB-northern_english_male-medium.onnx',
};
// a voice id may name one speaker of a multi-speaker model: 'en_GB-vctk-medium#p232'
const baseOf = (voice) => voice.split('#')[0];
const CACHE = 'jarvis-tts-v1';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = ORT;

const loaded = new Map();   // voice -> Promise<{ session, cfg }>

async function fetchCached(url, onProgress) {
  let cache = null;
  try { cache = await caches.open(CACHE); } catch { /* no Cache Storage */ }
  const hit = cache && await cache.match(url);
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const total = +res.headers.get('content-length') || 0;
  let buf;
  if (onProgress && total && res.body) {
    const reader = res.body.getReader(), parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      onProgress(got / total);
    }
    const out = new Uint8Array(got);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    buf = out.buffer;
  } else buf = await res.arrayBuffer();
  try { await cache?.put(url, new Response(buf.slice(0))); } catch { /* quota: just not cached */ }
  return buf;
}

function load(id) {
  const voice = baseOf(id);
  if (!loaded.has(voice)) {
    const p = (async () => {
      const path = VOICES[voice];   // keyed by the model (no #speaker)
      if (!path) throw new Error(`unknown voice ${voice}`);
      const cfg = JSON.parse(new TextDecoder().decode(await fetchCached(`${HF}/${path}.json`)));
      let last = 0;
      const model = await fetchCached(`${HF}/${path}`, (f) => {
        if (f - last > 0.05 || f === 1) { last = f; postMessage({ type: 'progress', voice: id, frac: f }); }
      });
      const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return { session, cfg };
    })();
    p.catch(() => loaded.delete(voice));   // allow a retry later
    loaded.set(voice, p);
  }
  return loaded.get(voice);
}

// espeak phonemes -> Piper ids. piper-phonemize runs main() once per module
// instance, so each call makes a new instance — but from a WebAssembly.Module
// compiled once and the espeak-ng data fetched once (instantiateWasm /
// getPreloadedPackage), which takes it from ~1.2 s to a few ms.
let phonAssets = null;
function phonemizerAssets() {
  phonAssets ||= Promise.all([
    WebAssembly.compileStreaming ? WebAssembly.compileStreaming(fetch(`${PHON}.wasm`)) : fetch(`${PHON}.wasm`).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b)),
    fetch(`${PHON}.data`).then((r) => { if (!r.ok) throw new Error(`${r.status} phonemizer data`); return r.arrayBuffer(); }),
  ]).catch((e) => { phonAssets = null; throw e; });
  return phonAssets;
}

async function phonemize(text, espeakVoice) {
  const [wasm, data] = await phonemizerAssets();
  return new Promise((resolve, reject) => {
    let done = false;
    createPiperPhonemize({
      print: (line) => {
        if (done) return;
        try { done = true; resolve(JSON.parse(line).phoneme_ids); } catch (e) { reject(e); }
      },
      printErr: (line) => { if (!done && /error/i.test(line)) { done = true; reject(new Error(line)); } },
      locateFile: (f) => (f.endsWith('.wasm') ? `${PHON}.wasm` : f.endsWith('.data') ? `${PHON}.data` : f),
      instantiateWasm: (imports, receive) => { WebAssembly.instantiate(wasm, imports).then((inst) => receive(inst, wasm), reject); return {}; },
      getPreloadedPackage: () => data.slice(0),
    }).then((mod) => {
      mod.callMain(['-l', espeakVoice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
    }).catch(reject);
  });
}

async function synth(voice, text, speed) {
  const { session, cfg } = await load(voice);
  const ids = await phonemize(text, cfg.espeak.voice);
  const inf = cfg.inference;
  const feeds = {
    input: new ort.Tensor('int64', BigInt64Array.from(ids, (n) => BigInt(n)), [1, ids.length]),
    input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
    // length_scale > 1 = slower, more deliberate; lower noise = steadier, flatter delivery
    scales: new ort.Tensor('float32', Float32Array.from([inf.noise_scale * 0.75, inf.length_scale / speed, inf.noise_w * 0.6]), [3]),
  };
  const map = cfg.speaker_id_map || {};
  if (Object.keys(map).length) feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(map[voice.split('#')[1]] ?? 0)]), [1]);
  const { output } = await session.run(feeds);
  return { pcm: new Float32Array(output.data), rate: cfg.audio.sample_rate };
}

// sentences, short ones merged into the next, so playback starts after the
// first sentence while the rest is synthesized
function sentences(text) {
  const parts = text.trim().split(/(?<=[.!?;])\s+/).filter(Boolean), out = [];
  let acc = '';
  for (const p of parts) {
    acc = acc ? `${acc} ${p}` : p;
    if (acc.length >= 24) { out.push(acc); acc = ''; }
  }
  if (acc) { if (out.length && acc.length < 24) out[out.length - 1] += ` ${acc}`; else out.push(acc); }
  return out.length ? out : [text];
}

async function speak({ id, voice, text, speed = 1 }) {
  const parts = sentences(text);
  for (let i = 0; i < parts.length; i++) {
    const { pcm, rate } = await synth(voice, parts[i], speed);
    postMessage({ type: 'audio', id, pcm, rate, part: i, last: i === parts.length - 1 }, [pcm.buffer]);
  }
}

let chain = Promise.resolve();   // one synthesis at a time
onmessage = (e) => {
  const m = e.data;
  if (m.type === 'load') {
    load(m.voice).then(() => synth(m.voice, 'Ready.', 1)).then(() => postMessage({ type: 'ready', voice: m.voice }))
      .catch((err) => postMessage({ type: 'error', voice: m.voice, msg: String(err?.message || err) }));
  } else if (m.type === 'speak') {
    chain = chain.then(() => speak(m)).catch((err) => postMessage({ type: 'error', id: m.id, msg: String(err?.message || err) }));
  }
};

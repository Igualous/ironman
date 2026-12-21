import * as THREE from 'three';
import { DetailBuilder, DetailRecorder, detailGeometry } from './geobuf.js';
import { geoPool } from '../wasm/geoPool.js';
import { releaseAfterUpload } from '../gpuFree.js';

// ---------------------------------------------------------------------------
// Region streaming for close-range detail (shop interiors, storefronts,
// house gardens, sidewalk clutter). Items register a deterministic build
// function at a position; the city is cut into square cells and a cell's
// geometry only exists while the camera is near it. Cells are built in a
// time-sliced queue (nearest first) and disposed when the camera leaves,
// so memory and draw calls stay flat no matter how big the city gets.
// ---------------------------------------------------------------------------
export class CityStreamer {
  constructor(scene, { detailMat, glassMat }, { cell = 120, load = 250, unload = 360, budgetMs = 2 } = {}) {
    this.scene = scene;
    this.detailMat = detailMat;
    this.glassMat = glassMat;
    this.cell = cell;
    this.load = load;
    this.unload = unload;
    this.budgetMs = budgetMs;
    this.cells = new Map();
    this.queue = [];
    this.last = new THREE.Vector3(1e9, 0, 0);
    this.loaded = 0;
    this.items = 0;
    this.ready = [];          // cells whose worker-expanded geometry has arrived
    this.inflight = 0;
    this.sync = false;        // true while prime() runs: build everything inline
    this._did = false;        // some work already done this frame (the first unit is never skipped)
    this._unitEst = 0.3;      // ms, decaying max of recent unit costs
    this._handEst = 0.5;      // ms, decaying max of the worker hand-off cost
    geoPool();                // start the geometry worker now so it is warm by the time cells stream
  }
  key(ix, iz) { return ix * 4096 + iz; }
  add(x, z, fn) {
    const ix = Math.floor(x / this.cell), iz = Math.floor(z / this.cell);
    const k = this.key(ix, iz);
    let c = this.cells.get(k);
    if (!c) {
      c = { ix, iz, cx: (ix + 0.5) * this.cell, cz: (iz + 0.5) * this.cell, fns: [], meshes: null, queued: false, work: null };
      this.cells.set(k, c);
    }
    c.fns.push(fn);
    this.items++;
  }
  // run the cell's build functions; returns true once finished. Building is resumable at unit
  // (build function) granularity and *predictive*: a unit is only started when the running cost
  // estimate still fits the frame's deadline, so a frame ends at ~budget instead of budget + one
  // unit (+ the command hand-off). The first piece of work each frame is always taken, so the queue
  // keeps moving even if a single unit were slower than the whole budget.
  _build(c, deadline = Infinity) {
    if (!c.work) {
      // command-recording builders hand the vertex expansion to the geometry worker (src/wasm);
      // until it is ready (or if it failed / ?noworker) cells are built inline as before
      const rec = !this.sync && !c.inline && geoPool().usable;
      c.work = { rec, B: rec ? { D: new DetailRecorder(), G: new DetailRecorder() } : { D: new DetailBuilder(), G: new DetailBuilder() }, i: 0 };
    }
    const W = c.work;
    const limited = deadline !== Infinity;
    while (W.i < c.fns.length) {
      if (limited && this._did && performance.now() + this._unitEst > deadline) return false;
      const t = performance.now();
      c.fns[W.i++](W.B);
      const d = performance.now() - t;
      this._unitEst = Math.max(this._unitEst * 0.97, d);   // decaying max: tracks the heavy units
      this._did = true;
      if (limited && t + d > deadline && W.i < c.fns.length) return false;
    }
    if (W.rec) {
      // hand-off (finish + postMessage) costs ~0.1-0.4 ms: do it only if it still fits
      if (limited && this._did && performance.now() + this._handEst > deadline) return false;
      const t = performance.now();
      c.work = null;
      this._expandAsync(c, W.B);
      this._handEst = Math.max(this._handEst * 0.97, performance.now() - t);
      this._did = true;
      return true;
    }
    c.work = null;
    const B = W.B;
    c.meshes = [];
    this._addMesh(c, B.D.build(), false);
    this._addMesh(c, B.G.build(), true);
    this.loaded++;
    return true;
  }
  _addMesh(c, g, glass) {
    if (!g) return;
    const m = new THREE.Mesh(releaseAfterUpload(g), glass ? this.glassMat : this.detailMat);
    if (glass) m.renderOrder = 2; else { m.receiveShadow = true; m.castShadow = false; }
    this.scene.add(m);
    c.meshes.push(m);
  }
  _expandAsync(c, B) {
    const pool = geoPool();
    // buffers are *transferred* (no structured-clone copy on the main thread); if the worker dies
    // mid-flight the cell is simply rebuilt inline (the pool is dead, so _build takes the inline path)
    const jobs = [B.D.finish(), B.G.finish()].map((f) => (f.n ? pool.expand(f.cmds, f.n) : Promise.resolve(null)));
    c.busy = true; this.inflight++;
    Promise.all(jobs).then((res) => { this.ready.push({ c, res }); }, () => {
      c.busy = false; this.inflight--;
      c.work = null; c.inline = true;
      if (!c.meshes && !c.queued) { c.queued = true; this.queue.push(c); }
    });
  }
  // turn arrived worker results into meshes, at most `max` cells per frame (spreads the GPU uploads)
  _flush(max) {
    for (let k = 0; k < max && this.ready.length; k++) {
      const { c, res } = this.ready.shift();
      this.inflight--; c.busy = false;
      if (c.meshes) continue;
      c.meshes = [];
      this._addMesh(c, detailGeometry(res[0]), false);
      this._addMesh(c, detailGeometry(res[1]), true);
      this.loaded++;
    }
  }
  _drop(c) {
    for (const m of c.meshes) { this.scene.remove(m); m.geometry.dispose(); }
    c.meshes = null;
    this.loaded--;
  }
  update(cam, scale = 1) {
    const L = this.load * scale, U = this.unload * scale;
    // flying high: only the closest storefronts matter
    const alt = Math.max(0, cam.y - 40);
    const Lh = Math.max(0, L - alt * 1.2), Uh = Math.max(L * 0.5, U - alt);
    if (cam.distanceToSquared(this.last) > 12 * 12) {
      this.last.copy(cam);
      for (const c of this.cells.values()) {
        const d = Math.hypot(c.cx - cam.x, c.cz - cam.z) - this.cell * 0.7;
        if (c.meshes && d > Uh) this._drop(c);
        else if (!c.meshes && !c.queued && !c.busy && d < Lh) { c.queued = true; this.queue.push(c); }
      }
      this.queue.sort((a, b) => ((a.cx - cam.x) ** 2 + (a.cz - cam.z) ** 2) - ((b.cx - cam.x) ** 2 + (b.cz - cam.z) ** 2));
    }
    const deadline = performance.now() + this.budgetMs;
    this._did = false;
    if (this.ready.length) this._flush(this.sync ? 1e9 : 1);
    while (this.queue.length) {
      const c = this.queue[0];
      const d = Math.hypot(c.cx - cam.x, c.cz - cam.z) - this.cell * 0.7;
      if (c.meshes || d > Uh) { this.queue.shift(); c.queued = false; c.work = null; continue; }
      if (!this._build(c, deadline)) break;      // resume next frame
      this.queue.shift();
      c.queued = false;
      if (performance.now() > deadline) break;
    }
  }
  // build everything around a point immediately (spawn / teleports)
  prime(cam) {
    this.last.set(1e9, 0, 0);
    this.update(cam);
    const b = this.budgetMs;
    this.budgetMs = 1e9;
    this.sync = true;
    this.update(cam);
    this.sync = false;
    this.budgetMs = b;
  }
}

// Static chunk meshes: hide far detail, and only let nearby chunks cast
// shadows (the sun's shadow frustum only covers ~220 m around the player).
export class ChunkLod {
  constructor() { this.list = []; this.t = 0; }
  add(mesh, kind) {
    const g = mesh.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    releaseAfterUpload(g);   // static chunk: the CPU copy is never read again
    this.list.push({ mesh, kind, c: g.boundingSphere.center.clone(), r: g.boundingSphere.radius });
  }
  update(dt, cam, detailDist, shellCull = Infinity) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.25;
    const far = detailDist * 2.0 + Math.max(0, cam.y) * 0.8;
    for (const e of this.list) {
      const d = Math.max(0, Math.hypot(e.c.x - cam.x, e.c.z - cam.z) - e.r);
      if (e.kind === 'detail') {
        e.mesh.visible = d < far;
        // the sun's shadow frustum only covers ~220 m: stop casting well
        // before that so the shadow pass sheds far chunks
        e.mesh.castShadow = d < 180;
      } else if (e.kind === 'shell') {
        e.mesh.visible = d < shellCull;
        e.mesh.castShadow = d < 240;
      } else if (e.kind === 'sign') {
        e.mesh.visible = d < far * 1.4;
      }
    }
  }
}

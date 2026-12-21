import * as THREE from 'three';
import { Scheduler, ABORT } from './sched.js';
import { FX } from '../particles.js';
import { audio } from '../audio.js';
import { ENV } from '../shared.js';
import { sfx, music } from './sfx.js';

// ---------------------------------------------------------------------------
// Mission base class. A mission owns its own THREE.Scene, collision world,
// FX pool, actors and an async script. Subclasses implement:
//
//   checkpoints  ordered ids; retry resumes from the last one reached
//   build()      construct the stage (await this.yield() between big steps)
//   run(cp)      the mission script, awaited; return = mission complete
//   tick(dt)     optional per-frame gameplay
//
// Helpers cover waiting, objectives, markers, interactions, checkpoints,
// failure and fading between beats. Everything time-based goes through the
// scheduler so pause/fast-forward/abort work everywhere.
// ---------------------------------------------------------------------------
export class Mission {
  constructor(story, def) {
    this.story = story;
    this.def = def;
    // city missions (Chapter 3) run inside the Free Roam city scene + FX pool
    this.city = !!(def.city && story.free);
    this.scene = this.city ? story.free.scene : new THREE.Scene();
    this.camera = story.camera;
    this.ui = story.ui;
    this.dlg = story.dialogue;
    this.cine = story.cine;
    this.input = story.input;
    this.save = story.save;
    this.renderer = story.renderer;
    this.audio = audio;
    this.sfx = sfx;
    this.music = music;
    this.sched = new Scheduler();
    if (this.city) this.fx = story.free.fx;
    else { this.fx = new FX(this.scene); this.fx.setMaxLights(story.quality.p.fxLights); }
    this.actors = [];
    this.updaters = [];
    this.interactables = [];
    this.markerList = [];
    this.loops = [];
    this.player = null;        // active controller (on foot / Mark I / suit)
    this.wantsLock = false;    // gameplay needs pointer lock
    this.checkpoints = ['start'];
    this.failed = false;
    this.time = 0;
    this.dlg.bind(this.sched, {});
    this.cine.bind(this.sched);
  }

  // ---------------- lifecycle (overridden) ----------------
  async build() {}
  async run() {}
  tick() {}

  // ---------------- script helpers ----------------
  wait(s) { return this.sched.wait(s); }
  until(fn, timeout) { return this.sched.until(fn, timeout); }
  tween(d, fn, ease) { return this.sched.tween(d, fn, ease); }
  every(fn) { return this.sched.every(fn); }
  loop(fn) { this.sched.loop(fn); }
  yield() { return new Promise((r) => setTimeout(r, 0)); }
  say(lines, opts) { return this.dlg.play(lines, opts); }
  bark(who, text, opts) { this.dlg.say(who, text, opts); }

  // run several script branches; resolves when the first finishes
  race(...ps) { return Promise.race(ps); }

  objective(text, count) { this.ui.objective(text, count); this.audio.ui?.(900, 0.05); }
  objectiveCount(c) { this.ui.objectiveCount(c); }
  objectiveDone() { this.ui.objectiveDone(); sfx.success(); }

  checkpoint(id, silent = false) {
    this.save.setCheckpoint(this.def.id, id);
    if (!silent) { this.ui.toast('CHECKPOINT · PROGRESS SAVED'); this.audio.checkpoint?.(); }
  }

  // reached checkpoint index (for `if (cpAt(cp) <= 1) {...}` style scripts)
  cpIndex(cp) { return Math.max(0, this.checkpoints.indexOf(cp)); }

  fail(reason) {
    if (this.failed) return;
    this.failed = true;
    this.story.missionFailed(reason);
  }

  // ---------------- actors / world ----------------
  add(obj) { this.scene.add(obj); return obj; }
  actor(h, who) {
    this.scene.add(h.root);
    this.actors.push(h);
    if (who) this.dlg.register(who, h);
    return h;
  }
  removeActor(h) {
    this.scene.remove(h.root);
    const i = this.actors.indexOf(h);
    if (i >= 0) this.actors.splice(i, 1);
  }
  onUpdate(fn) { this.updaters.push(fn); return fn; }
  sound(kind) { const l = sfx.loop(kind); this.loops.push(l); return l; }

  // markers shown on the story HUD: returns a handle with .remove()
  marker(position, label = '', type = 'obj') {
    const m = { position, label, type, showDist: type === 'obj' };
    this.markerList.push(m);
    m.remove = () => { const i = this.markerList.indexOf(m); if (i >= 0) this.markerList.splice(i, 1); };
    return m;
  }

  // interaction points: [E] prompt when the player is within radius
  interact({ pos, radius = 1.6, text, key = 'E', once = true, enabled = () => true, onUse }) {
    const it = { pos, radius, text, key, once, enabled, onUse, used: false };
    this.interactables.push(it);
    it.remove = () => { const i = this.interactables.indexOf(it); if (i >= 0) this.interactables.splice(i, 1); };
    return it;
  }
  // await a single interaction
  async waitInteract(opts) {
    let done = false;
    const it = this.interact({ ...opts, onUse: () => { done = true; opts.onUse?.(); } });
    await this.until(() => done);
    it.remove();
  }

  // ---------------- cinematic helpers ----------------
  async cutscene(fn, { letterbox = true } = {}) {
    const ctl = this.player;
    if (ctl) { ctl.enabled = false; ctl.cineInvuln = (ctl.cineInvuln || 0) + 1; }
    this.ui.prompt();
    this.cine.begin({ letterbox });
    try { await fn(); } finally {
      this.cine.end();
      if (ctl) { ctl.enabled = true; ctl.cineInvuln = Math.max(0, (ctl.cineInvuln || 1) - 1); }
      if (this.player && this.player !== ctl) this.player.enabled = true;
    }
  }
  fadeOut(d = 1, color) { return this.cine.fade(1, d, color); }
  fadeIn(d = 1, color) { return this.cine.fade(0, d, color); }
  async card(kicker, title, where, hold = 3.2) {
    this.ui.titleCard(kicker, title, where);
    await this.wait(hold);
    this.ui.hideCard();
    await this.wait(0.8);
  }

  // ---------------- frame ----------------
  update(dt) {
    this.time += dt;
    ENV.uTime.value += dt;
    this.sched.update(dt);
    if (this.player?.update && !this.failed) this.player.update(dt);
    for (const a of this.actors) a.update(dt);
    for (const fn of this.updaters) fn(dt);
    this.tick(dt);
    this.dlg.update();
    this.cine.update(dt);
    this.fx.update(dt, this.camera);

    // interaction prompts
    let best = null, bestD = Infinity;
    const pp = this.player?.position;
    if (pp && this.player.enabled !== false && !this.cine.active) {
      for (const it of this.interactables) {
        if (it.used || !it.enabled()) continue;
        const d = Math.hypot(it.pos.x - pp.x, it.pos.z - pp.z);
        if (d < it.radius && Math.abs(it.pos.y - pp.y) < 2.5 && d < bestD) { best = it; bestD = d; }
      }
    }
    this.focus = best;
    // central input claim: while a prompt is live its key never reaches the suit
    if (this.input?.claim) { this.input.claim.clear(); if (best) this.input.claim.add('Key' + best.key); }
    if (best) this.ui.prompt(best.key, best.text);
    else if (this.wantsLock && !this.input.locked && !this.cine.active && !this.ui.game.classList.contains('active')) this.ui.prompt('', 'CLICK TO TAKE CONTROL');
    else this.ui.prompt();

    // markers
    if (!this.cine.active) {
      const list = this.markerList.map((m) => ({ ...m, dist: m.showDist && pp ? m.position.distanceTo(pp) : null }));
      this.ui.markers(this.camera, list);
    } else this.ui.markers(this.camera, []);
  }

  key(code) {
    if (this.cine.active) return;
    // Mission prompts can claim a key before nearby interactables do. This is
    // needed for scripted emergency actions such as the Evolution icing event.
    if (this.onKey?.(code) === true) return;
    if (this.focus && code === 'Key' + this.focus.key) {
      const it = this.focus;
      if (it.once) it.used = true;
      this.audio.ui?.(1200, 0.06);
      this.input.swallowed?.add(code);
      this.input.takePress?.(code);   // drop the buffered press so no ability fires next frame
      it.onUse?.();
      return;
    }
    this.player?.key?.(code);
  }

  dispose() {
    this.input?.claim?.clear();
    this.sched.abort();
    for (const l of this.loops) l.stop();
    this.player?.dispose?.();
    if (this.city) return;   // the shared city scene outlives the mission
    this.scene.traverse((o) => {
      if (o.geometry && !o.geometry.userData?.shared) o.geometry.dispose?.();
    });
    this.scene.environment?.dispose?.();
    this.scene.clear();
  }
}

export { ABORT };

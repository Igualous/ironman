// ---------------------------------------------------------------------------
// Free Roam routine of the HULK (the existing src/hulk actor in `roam` mode,
// src/hulk/roam.js). Not an Ally: he has no hero rig, he leaps. One pooled
// RoamHulk (model built once, reused across spawns; NEVER alongside the
// Leviathan front's own Hulk: the director drops this one the moment a large
// event / the invasion / the front's Hulk is alive, and frees its model).
//   patrol       jump from street to street (ballistic arcs) around the player
//   investigate  head for a live crime / pursuit / accident event and stay on scene
//   fight        automatic: the actor's own brain engages the event's criminals
//                (punches, smash, hammer, throw, ground pound), gated by the hero
//                kill gate (host.js): criminals never drop under 30% health
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { RoamFront, RoamHulk } from '../../hulk/roam.js';
import { foeOk } from './host.js';
import { pickCorner, flat } from './spots.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const CATS = new Set(['crime', 'pursuit', 'accident', 'rescue']);

// mutual exclusion with the large-event Hulk: true while anything of the Leviathan / Hulk front is alive
export function largeHulkBusy(D) {
  const inv = D.enemies?.invasion;
  return !!(D.living?.largeDir?.live || inv?.active || (inv?.hulk && inv.hulk.state !== 'off'));
}

export class HulkRoam {
  constructor(D, { scene, enemies, fx, host, group }) {
    this.D = D; this.scene = scene; this.enemies = enemies; this.fx = fx; this.host = host; this.group = group;
    this.front = null; this.hulk = null; this.loading = null; this.gen = 0;
    this.st = 'patrol'; this.stT = 0; this.goal = null; this.hold = 0; this.ev = null; this.visited = new Set(); this.evT = 0;
    this.active = false;
    // proxies so the director can treat the Hulk like any hero entry
    const self = this;
    this.ally = { get position() { return self.hulk ? self.hulk.pos : _away; }, get target() { return self.hulk?.target; }, hero: { root: { visible: true } }, hp: 1, id: 'hulk' };
    this.routine = { get state() { return self.state; }, get st() { return self.st; } };
  }
  get state() { return this.active && this.hulk?.target?.alive ? 'fight' : this.st; }
  get ready() { return !!this.hulk?.ready; }

  // build once (async: the mesher runs in a worker); resolves with the RoamHulk
  ensure() {
    if (this.hulk) return Promise.resolve(this.hulk);
    if (this.loading) return this.loading;
    const gen = this.gen;
    const front = new RoamFront({ scene: this.scene, world: this.D.world, fx: this.fx, enemies: this.enemies, havoc: this.enemies.invasion.havoc, gate: this.host.gate, foeOk, brain: this });
    const h = new RoamHulk(front);
    this.loading = h.load().then(() => {
      if (gen !== this.gen) { h.dispose(); front.dispose(); return null; }      // freed while loading (a large event started)
      this.front = front; this.hulk = h; this.loading = null;
      h.model.root.removeFromParent(); this.group.add(h.model.root);
      return h;
    });
    return this.loading;
  }
  // free the model (large event / dispose); a later spawn rebuilds it from the cached mesh data
  free() {
    this.gen++; this.loading = null;
    this.active = false;
    if (this.hulk) { const f = this.front; this.hulk.dispose(); f.dispose(); this.hulk = null; this.front = null; }
  }

  appear(pos, yaw) {
    this.st = 'patrol'; this.stT = 0; this.goal = null; this.hold = rnd(0.5, 2); this.ev = null; this.evT = 0;
    this.hulk.appear(pos, yaw);
    this.active = true;
  }
  vanish() {
    this.active = false;
    this.hulk?.vanish();
  }

  // ------------------------------------------------------------ routine
  set(st) { if (st !== this.st) this.D.hooks?.onState?.(this, this.st, st); this.st = st; this.stT = 0; this.goal = null; this.hold = 0; }
  nearEvent() {
    const L = this.D.living; if (!L || !this.hulk) return null;
    let best = null, bd = 340;
    for (const ev of L.events) {
      if (!ev.spawned || this.visited.has(ev.id) || ev.type === 'villain' || !CATS.has(ev.category)) continue;
      const d = flat(ev.pos, this.hulk.pos);
      if (d < bd) { bd = d; best = ev; }
    }
    return best;
  }
  claimPenalty(e) { return this.D.coop?.claimPenalty(e, 'hulk') || 0; }
  // co-op: head for a big event / villain / rescue
  assist(pos, stay = 60) { this.as = { pos: { x: pos.x, y: pos.y || 0, z: pos.z }, stay }; this.set('assist'); }
  // called by the actor's brain (hulk.js _decide) when it has no foe: where to leap next, or null to stand and look
  goalFor() {
    const h = this.hulk, W = this.D.world, P = this.D.player.position;
    if (this.st === 'assist') {
      const A = this.as;
      if (!A || this.stT > A.stay) { this.as = null; this.set('patrol'); return null; }
      return flat(A.pos, h.pos) > 28 ? A.pos : null;
    }
    if (this.st === 'investigate') {
      const L = this.D.living, ev = this.ev;
      if (!ev || !L || !L.events.includes(ev) || !ev.spawned || this.stT > 90) { if (ev) this.visited.add(ev.id); this.ev = null; this.set('patrol'); return null; }
      return flat(ev.pos, h.pos) > 28 ? ev.pos : null;
    }
    if (this.hold > 0) return null;
    if (!this.goal || flat(this.goal, h.pos) < 26) {
      if (this.goal) { this.goal = null; this.hold = rnd(2.5, 6); return null; }   // arrived: stand a while
      const c = flat(h.pos, P) > 260 ? P : h.pos;
      this.goal = pickCorner(W, c, 70, 230, 10);
      if (!this.goal) { this.hold = 2; return null; }
    }
    return this.goal;
  }
  tick(dt) {
    if (!this.hulk || !this.active) return;
    this.stT += dt;
    if (this.hold > 0) this.hold -= dt;
    this.evT -= dt;
    if (this.evT <= 0) {
      this.evT = 2;
      if (this.st === 'patrol') { const ev = this.nearEvent(); if (ev) { this.ev = ev; this.set('investigate'); } }
      else if (this.st === 'patrol' && this.stT > 70) this.goal = null;
    }
    if (this.st === 'patrol' && this.stT > 120) { this.goal = null; this.stT = 0; }
  }
  update(dt, camera) {
    if (!this.hulk || !this.active) return;
    this.tick(dt);
    this.hulk.update(dt, camera);
    this.front.vfx.update(dt);
  }
}
const _away = new THREE.Vector3(0, -500, 0);

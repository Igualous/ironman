import * as THREE from 'three';
import { easeInOut } from './sched.js';

// ---------------------------------------------------------------------------
// Cinematic camera director. While `active`, it owns the camera: cuts,
// dolly/crane moves between framed shots, orbits, tracking shots that follow
// an actor, and a subtle handheld drift so nothing feels locked-off. Gameplay
// controllers check `cine.active` and leave the camera alone.
// ---------------------------------------------------------------------------
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _look = new THREE.Vector3();

export class Cinema {
  constructor(camera, ui) {
    this.camera = camera;
    this.ui = ui;
    this.sched = null;
    this.active = false;
    this.pos = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.fov = 50;
    this.roll = 0;
    this.handheld = 0.6;
    this.shakeAmt = 0;
    this.track = null;     // per-frame (dt) => void that may modify pos/look
    this.t = 0;
  }

  bind(sched) { this.sched = sched; }

  begin({ letterbox = true } = {}) {
    this.active = true;
    this.track = null;
    if (letterbox) this.ui.letterbox(true);
  }

  end() {
    this.active = false;
    this.track = null;
    this.ui.letterbox(false);
  }

  cut(pos, look, fov = this.fov) {
    this.track = null;
    this.pos.copy(pos);
    this.look.copy(look);
    this.fov = fov;
  }

  // dolly from the current framing (or `from`) to a new one
  move({ from, lookFrom, to, look, dur = 3, fov, fovFrom, ease = easeInOut }) {
    this.track = null;
    const p0 = (from || this.pos).clone(), l0 = (lookFrom || this.look).clone();
    const f0 = fovFrom ?? this.fov, f1 = fov ?? this.fov;
    const p1 = to.clone(), l1 = (look || l0).clone();
    return this.sched.tween(dur, (t) => {
      this.pos.lerpVectors(p0, p1, t);
      this.look.lerpVectors(l0, l1, t);
      this.fov = f0 + (f1 - f0) * t;
    }, ease);
  }

  // orbit around a point from angle a0 to a1 (radians, 0 = +Z side)
  orbit({ center, radius, height, a0, a1, dur = 4, fov, lookY = 0, ease = easeInOut }) {
    this.track = null;
    if (fov) this.fov = fov;
    return this.sched.tween(dur, (t) => {
      const a = a0 + (a1 - a0) * t;
      this.pos.set(center.x + Math.sin(a) * radius, center.y + height, center.z + Math.cos(a) * radius);
      this.look.set(center.x, center.y + lookY, center.z);
    }, ease);
  }

  // follow a moving target with a fixed world offset (or a function)
  follow(target, offset, lookOffset = new THREE.Vector3(0, 1.4, 0), stiffness = 4) {
    this.track = (dt) => {
      const tp = typeof target === 'function' ? target() : target;
      const off = typeof offset === 'function' ? offset() : offset;
      _a.copy(tp).add(off);
      this.pos.lerp(_a, 1 - Math.exp(-stiffness * dt));
      _b.copy(tp).add(lookOffset);
      this.look.lerp(_b, 1 - Math.exp(-stiffness * 1.5 * dt));
    };
  }

  shake(a) { this.shakeAmt = Math.min(2, this.shakeAmt + a); }

  update(dt) {
    this.t += dt;
    if (!this.active) return;
    if (this.track) this.track(dt);
    const cam = this.camera;
    cam.position.copy(this.pos);
    // handheld drift: two slow sines per axis
    const hh = this.handheld * 0.025;
    const s = this.shakeAmt;
    cam.position.x += (Math.sin(this.t * 0.9) * 0.6 + Math.sin(this.t * 2.3) * 0.25) * hh + (Math.random() - 0.5) * s * 0.3;
    cam.position.y += (Math.sin(this.t * 1.1 + 1) * 0.5 + Math.sin(this.t * 2.9) * 0.2) * hh + (Math.random() - 0.5) * s * 0.3;
    _look.copy(this.look);
    _look.x += Math.sin(this.t * 0.7 + 2) * hh * 0.6;
    _look.y += Math.sin(this.t * 0.8 + 4) * hh * 0.4;
    cam.up.set(0, 1, 0);
    cam.lookAt(_look);
    if (this.roll) cam.rotateZ(this.roll);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 2.5);
  }

  // DOM fades (game-time driven)
  fade(to, dur = 1, color = '#000') {
    const from = this.ui._fade;
    return this.sched.tween(dur, (t) => this.ui.setFade(from + (to - from) * t, color));
  }
}

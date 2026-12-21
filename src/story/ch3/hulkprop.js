import * as THREE from 'three';
import { HulkModel } from '../../hulk/model.js';
import { HulkAnimator } from '../../hulk/anim.js';

// ---------------------------------------------------------------------------
// HulkProp: the Free Roam Hulk model + animator (src/hulk) as a scripted
// actor for story scenes that are not the invasion city (base, formation).
// Authored 3.85 m tall; story scale defaults to 1 (HULK_SCALE is the Free
// Roam 2x). Faces +Z at yaw 0. `leapTo` flies a ballistic arc with the real
// air poses and lands with the heavy-landing clip.
// ---------------------------------------------------------------------------
const GRAV = 34;
export class HulkProp {
  constructor(scene, { scale = 1 } = {}) {
    this.scene = scene;
    this.model = new HulkModel();
    this.model.root.scale.setScalar(scale);
    this.scale = scale;
    this.pos = this.model.root.position;
    this.yaw = 0;
    this.vel = new THREE.Vector3();
    this.air = false;
    this.ready = false;
    this.ground = () => 0;
    this.onLand = null;
    this.lookAt = null;
    this.anim = null;
  }

  async load() {
    await this.model.load();
    this.anim = new HulkAnimator(this.model);
    this.scene.add(this.model.root);
    this.ready = true;
    return this;
  }

  get root() { return this.model.root; }
  get chest() { return new THREE.Vector3(this.pos.x, this.pos.y + 2.7 * this.scale, this.pos.z); }

  place(pos, yaw = 0) { this.pos.copy(pos); this.yaw = yaw; this.root.rotation.y = yaw; this.anim.play('idle', 0); }
  face(p) { this.yaw = Math.atan2(p.x - this.pos.x, p.z - this.pos.z); }
  play(name, fade = 0.18, speed = 1) { return this.anim.play(name, fade, speed); }

  leapTo(to, T = 1.5) {
    const d = to.clone().sub(this.pos);
    this.vel.set(d.x / T, d.y / T + 0.5 * GRAV * T, d.z / T);
    this.air = true;
    this.face(to);
    this.anim.play('launch', 0.05);
    this.anim.airMix = 1;
    this.target = to.clone();
  }

  update(dt, camera) {
    if (!this.ready) return;
    if (this.air) {
      this.vel.y -= GRAV * dt;
      this.pos.addScaledVector(this.vel, dt);
      this.anim.airVy = this.vel.y;
      const gy = this.ground(this.pos.x, this.pos.z);
      if (this.vel.y < 0 && this.pos.y <= gy) {
        this.pos.y = gy; this.air = false; this.anim.airMix = 0;
        this.anim.play('landHeavy', 0.04);
        this.onLand?.(this.pos);
      }
    }
    this.root.rotation.y = this.yaw;
    if (this.lookAt) {
      this.root.updateMatrixWorld();
      const inv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
      this.anim.look = (this.anim.look || new THREE.Vector3()).copy(this.lookAt).applyMatrix4(inv);
      this.anim.lookW = Math.min(1, this.anim.lookW + dt * 3);
    } else this.anim.lookW = Math.max(0, this.anim.lookW - dt * 3);
    this.anim.update(dt);
    this.model.updateLod(camera ? camera.position.distanceTo(this.pos) : 10);
  }

  dispose() { this.model.dispose(); }
}

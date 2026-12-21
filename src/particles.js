import * as THREE from 'three';
import { glowTexture } from './fx/thrusters.js';

const MAX_PARTICLES = 4000;
const MAX_SMOKE = 1500;
const TRAIL_LEN = 14;
const TRAIL_MAX_M = 5;   // short ribbons: long ones streak past the camera and hide the suit

// Single-draw-call particle pool with per-particle color/size/life, plus a
// small pool of expanding shockwave rings for explosions.
export class FX {
  constructor(scene) {
    this.scene = scene;
    this.capacity = MAX_PARTICLES;
    this.cursor = 0;
    this.budget = 1;
    this._smokeAcc = 0;

    this.positions = new Float32Array(this.capacity * 3);
    this.velocities = new Float32Array(this.capacity * 3);
    this.colors = new Float32Array(this.capacity * 3);
    this.sizes = new Float32Array(this.capacity);
    this.life = new Float32Array(this.capacity);     // seconds remaining
    this.maxLife = new Float32Array(this.capacity);
    this.alphas = new Float32Array(this.capacity);   // life fraction fed to the shader
    this.drag = new Float32Array(this.capacity);
    this.gravity = new Float32Array(this.capacity);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geo.setAttribute('aLife', new THREE.BufferAttribute(this.alphas, 1));
    this.geo = geo;

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aLife;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = clamp(aLife, 0.0, 1.0);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (280.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float soft = (1.0 - smoothstep(0.15, 1.0, d));
          gl_FragColor = vec4(vColor, soft * vAlpha);
        }
      `,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);

    // shockwave rings
    this.rings = [];
    this.ringGeo = new THREE.RingGeometry(0.85, 1, 48);

    this._initSmoke(scene);
    this._initLights(scene);
    this._initTrails(scene);
    this.cones = [];
  }

  // ---- smoke / dust / debris: normal-blended soft particles ----
  _initSmoke(scene) {
    const n = MAX_SMOKE;
    this.sm = {
      pos: new Float32Array(n * 3), vel: new Float32Array(n * 3), col: new Float32Array(n * 4),
      size: new Float32Array(n), grow: new Float32Array(n), life: new Float32Array(n), max: new Float32Array(n),
      alpha: new Float32Array(n), grav: new Float32Array(n), cursor: 0,
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.sm.pos, 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.sm.col, 4));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.sm.size, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.sm.alpha, 1));
    this.smGeo = g;
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `
        attribute vec4 aCol; attribute float aSize; attribute float aAlpha;
        varying vec4 vCol; varying float vA; varying float vRot;
        void main() {
          vCol = aCol; vA = aAlpha;
          vRot = position.x * 3.1 + position.z * 1.7;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = min(aSize * (300.0 / max(1.0, -mv.z)), 600.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec4 vCol; varying float vA; varying float vRot;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c) * 2.0;
          float puff = n(c * 5.0 + vRot) * 0.5 + n(c * 11.0 - vRot) * 0.3;
          float a = (1.0 - smoothstep(0.35, 1.0, r + puff * 0.35)) * vA * vCol.a;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vCol.rgb * (0.85 + puff * 0.3), a);
        }`,
    });
    this.smokePoints = new THREE.Points(g, m);
    this.smokePoints.frustumCulled = false;
    this.smokePoints.renderOrder = 2;
    scene.add(this.smokePoints);
  }

  // particle budget (quality preset): bursts scale their count, smoke puffs
  // are thinned out deterministically
  setBudget(b) { this.budget = Math.max(0.1, Math.min(1, b)); this._smokeAcc = 0; }

  smokeSpawn(pos, vel, color, alpha, size, grow, life, grav = 0) {
    if (this.budget < 1) { this._smokeAcc += this.budget; if (this._smokeAcc < 1) return; this._smokeAcc -= 1; }
    const S = this.sm, i = S.cursor;
    S.cursor = (S.cursor + 1) % MAX_SMOKE;
    S.pos.set([pos.x, pos.y, pos.z], i * 3);
    S.vel.set([vel.x, vel.y, vel.z], i * 3);
    S.col.set([color.r, color.g, color.b, alpha], i * 4);
    S.size[i] = size; S.grow[i] = grow; S.life[i] = life; S.max[i] = life; S.grav[i] = grav;
  }

  smoke(pos, vel = new THREE.Vector3(0, 2, 0), size = 1, alpha = 0.3, dark = 0.12) {
    const c = new THREE.Color(dark, dark, dark * 1.05);
    this.smokeSpawn(pos, vel, c, alpha, size * 2, size * 2.5, 2.5 + Math.random() * 1.5, -0.4);
  }

  dust(pos, scale = 1) {
    const c = new THREE.Color(0.42, 0.38, 0.33);
    for (let i = 0; i < 26 * scale; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (6 + Math.random() * 8) * scale;
      this.smokeSpawn(
        _p.set(pos.x + Math.cos(a) * 0.8, pos.y + 0.3, pos.z + Math.sin(a) * 0.8),
        _vv.set(Math.cos(a) * sp, Math.random() * 1.5, Math.sin(a) * sp),
        c, 0.35, 1.5 * scale, 3 * scale, 1.2 + Math.random(), 0
      );
    }
  }

  debris(pos, scale = 1) {
    const c = new THREE.Color(0.08, 0.08, 0.09);
    for (let i = 0; i < 14 * scale; i++) {
      this.smokeSpawn(pos, _vv.set((Math.random() - 0.5) * 30, Math.random() * 22, (Math.random() - 0.5) * 30).multiplyScalar(scale), c, 1, 0.25 + Math.random() * 0.3, 0, 1.6, 30);
    }
  }

  splash(pos, scale = 1) {
    const c = new THREE.Color(0.75, 0.82, 0.88);
    for (let i = 0; i < 40 * scale; i++) {
      const a = Math.random() * Math.PI * 2, sp = Math.random() * 6;
      this.smokeSpawn(pos, _vv.set(Math.cos(a) * sp, 6 + Math.random() * 10, Math.sin(a) * sp).multiplyScalar(scale), c, 0.6, 0.5, 0.6, 1.0, 22);
    }
    this.ring(pos.clone().add(new THREE.Vector3(0, 0.1, 0)), new THREE.Color(0.7, 0.8, 0.9), 5 * scale, 0.8, _UP);
  }

  // ---- dynamic light pool (fixed size: no shader recompiles) ----
  _initLights(scene) {
    this.lights = [];
    for (let i = 0; i < 6; i++) {
      const l = new THREE.PointLight(0xffaa55, 0, 60, 2);
      scene.add(l);
      this.lights.push({ l, t: 0, dur: 0, peak: 0 });
    }
    this.lightCursor = 0;
    this.maxLights = 6;
  }

  setMaxLights(n) {
    this.maxLights = Math.max(0, Math.min(6, n));
    this.lights.forEach((L, i) => { L.l.visible = i < this.maxLights; });
  }

  flash(pos, color, scale = 1, dur = 0.12) {
    if (!this.maxLights) return;   // MIN preset: no dynamic lights
    const L = this.lights[this.lightCursor % this.maxLights];
    this.lightCursor++;
    L.l.position.copy(pos);
    L.l.color.set(color);
    L.l.distance = 25 * scale + 10;
    L.peak = 40 * scale;
    L.t = 0; L.dur = dur;
  }

  // ---- boot light trails (ribbons) ----
  _initTrails(scene) {
    this.trails = {};
    for (const side of ['left', 'right']) {
      const pos = new Float32Array(TRAIL_LEN * 2 * 3);
      const alpha = new Float32Array(TRAIL_LEN * 2);
      const idx = [];
      for (let i = 0; i < TRAIL_LEN - 1; i++) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aA', new THREE.BufferAttribute(alpha, 1));
      g.setIndex(idx);
      const m = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color(0.6, 0.85, 1) } },
        vertexShader: 'attribute float aA; varying float vA; void main(){ vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: 'uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor * 1.0, vA); }',
      });
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.trails[side] = { mesh, pts: [], strength: 0 };
    }
  }

  trail(side, pos, strength, color) {
    const T = this.trails[side];
    if (!T) return;
    T.strength = Math.max(0, Math.min(1, strength));
    if (color !== undefined) T.mesh.material.uniforms.uColor.value.set(color).lerp(new THREE.Color(1, 1, 1), 0.3);
    if (pos && T.strength > 0) T.pts.unshift(pos.clone());
    if (T.pts.length > TRAIL_LEN || (!pos && T.pts.length)) T.pts.pop();
    // cap the ribbon's length in metres so fast flight doesn't stretch it past the camera
    while (T.pts.length > 1 && T.pts[T.pts.length - 1].distanceToSquared(T.pts[0]) > TRAIL_MAX_M * TRAIL_MAX_M) T.pts.pop();
  }

  // ---- transonic vapor cone ----
  vaporCone(pos, dir) {
    const geo = new THREE.ConeGeometry(2.6, 4.5, 28, 1, true);
    geo.translate(0, -2.25, 0);
    const m = new THREE.MeshBasicMaterial({ color: 0xe8f2ff, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, map: glowTexture() });
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.copy(pos);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().negate());
    this.scene.add(mesh);
    this.cones.push({ mesh, t: 0 });
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * Math.PI * 2;
      this.smokeSpawn(pos, _vv.set(Math.cos(a), Math.random() - 0.5, Math.sin(a)).multiplyScalar(14).addScaledVector(dir, -20), new THREE.Color(0.85, 0.9, 0.95), 0.25, 1.4, 4, 0.7, 0);
    }
  }

  spawn(pos, vel, color, size, lifetime, drag = 0.98, gravity = 0) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    pos.toArray(this.positions, i * 3);
    vel.toArray(this.velocities, i * 3);
    this.colors[i * 3] = color.r;
    this.colors[i * 3 + 1] = color.g;
    this.colors[i * 3 + 2] = color.b;
    this.sizes[i] = size;
    this.life[i] = lifetime;
    this.maxLife[i] = lifetime;
    this.drag[i] = drag;
    this.gravity[i] = gravity;
  }

  burst(pos, count, { speed = 20, color = new THREE.Color(1, 0.6, 0.2), size = 3, lifetime = 0.8, spread = 1, gravity = 0, colorJitter = 0.15 } = {}) {
    const v = new THREE.Vector3();
    const c = new THREE.Color();
    if (this.budget < 1) count = Math.max(1, Math.round(count * this.budget));
    for (let i = 0; i < count; i++) {
      v.set(
        (Math.random() - 0.5) * 2,
        (Math.random() - 0.5) * 2 * spread,
        (Math.random() - 0.5) * 2
      ).normalize().multiplyScalar(speed * (0.35 + Math.random() * 0.65));
      c.copy(color);
      c.r = Math.min(1, c.r + (Math.random() - 0.5) * colorJitter);
      c.g = Math.min(1, c.g + (Math.random() - 0.5) * colorJitter);
      this.spawn(pos, v, c, size * (0.6 + Math.random() * 0.8), lifetime * (0.6 + Math.random() * 0.8), 0.96, gravity);
    }
  }

  explosion(pos, scale = 1, big = false) {
    // hot core
    this.burst(pos, big ? 90 : 40, {
      speed: 32 * scale, color: new THREE.Color(1, 0.85, 0.45), size: 5 * scale, lifetime: 0.5,
    });
    // fireball
    this.burst(pos, big ? 70 : 30, {
      speed: 20 * scale, color: new THREE.Color(1, 0.45, 0.12), size: 7 * scale, lifetime: 0.9,
    });
    // embers with gravity
    this.burst(pos, big ? 50 : 20, {
      speed: 45 * scale, color: new THREE.Color(1, 0.6, 0.2), size: 2.2 * scale, lifetime: 1.6, gravity: 25,
    });
    this.ring(pos, new THREE.Color(1, 0.7, 0.35), 30 * scale, 0.55, _UP);
    // layered volume: white-hot core flash, a second slower shockwave, fire-lit
    // smoke puffs (normal blended, so they read as mass, not just glow), sparks
    this.burst(pos, big ? 18 : 8, { speed: 6 * scale, color: new THREE.Color(1, 0.97, 0.85), size: 6 * scale, lifetime: 0.2, colorJitter: 0.05 });
    this.ring(pos, new THREE.Color(0.55, 0.4, 0.28), 46 * scale, 0.9, _UP);
    this.ring(pos, new THREE.Color(1, 0.85, 0.6), 18 * scale, 0.35);
    for (let i = 0; i < (big ? 14 : 6); i++) {
      this.smokeSpawn(
        _p.copy(pos).add(_vv.set((Math.random() - 0.5) * 2, (Math.random() - 0.2) * 2, (Math.random() - 0.5) * 2).multiplyScalar(scale)),
        _vv.set((Math.random() - 0.5) * 14, 2 + Math.random() * 7, (Math.random() - 0.5) * 14).multiplyScalar(scale),
        new THREE.Color(1.0, 0.5, 0.16), 0.7, 3.2 * scale, 7 * scale, 0.55 + Math.random() * 0.4, -0.8
      );
    }
    this.burst(pos, big ? 36 : 14, { speed: 70 * scale, color: new THREE.Color(1, 0.8, 0.45), size: 0.9 * scale, lifetime: 0.9, gravity: 35, colorJitter: 0.2 });
    this.flash(pos, 0xff9a44, 2.5 * scale + (big ? 3 : 0), 0.6 + scale * 0.2);
    for (let i = 0; i < (big ? 40 : 16); i++) {
      this.smokeSpawn(
        _p.copy(pos).add(_vv.set((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3).multiplyScalar(scale)),
        _vv.set((Math.random() - 0.5) * 8, 3 + Math.random() * 6, (Math.random() - 0.5) * 8).multiplyScalar(scale),
        new THREE.Color(0.1, 0.09, 0.085), 0.55, 4 * scale, 9 * scale, 3 + Math.random() * 2.5, -0.6
      );
    }
    this.debris(pos, Math.min(2, scale * 0.8));
  }

  _updateExtras(dt, camera) {
    // smoke
    const S = this.sm;
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (S.life[i] <= 0) { S.alpha[i] = 0; continue; }
      S.life[i] -= dt;
      const i3 = i * 3;
      const drag = Math.pow(0.9, dt * 10);
      S.vel[i3] *= drag; S.vel[i3 + 2] *= drag;
      S.vel[i3 + 1] = S.vel[i3 + 1] * drag - S.grav[i] * dt;
      S.pos[i3] += S.vel[i3] * dt; S.pos[i3 + 1] += S.vel[i3 + 1] * dt; S.pos[i3 + 2] += S.vel[i3 + 2] * dt;
      S.size[i] += S.grow[i] * dt;
      const k = S.life[i] / S.max[i];
      S.alpha[i] = Math.min(1, (1 - k) * 8) * k;
    }
    for (const n of ['position', 'aSize', 'aAlpha', 'aCol']) this.smGeo.attributes[n].needsUpdate = true;
    // lights
    for (const L of this.lights) {
      if (L.t >= L.dur) { L.l.intensity = 0; continue; }
      L.t += dt;
      const k = Math.max(0, 1 - L.t / L.dur);
      L.l.intensity = L.peak * k * k;
    }
    // trails
    for (const side of Object.keys(this.trails)) {
      const T = this.trails[side];
      const pos = T.mesh.geometry.attributes.position, al = T.mesh.geometry.attributes.aA;
      const n = T.pts.length;
      for (let i = 0; i < TRAIL_LEN; i++) {
        const P = T.pts[Math.min(i, n - 1)];
        if (!P) { al.setX(i * 2, 0); al.setX(i * 2 + 1, 0); continue; }
        const w = 0.04 * (1 - i / TRAIL_LEN);
        const up = camera ? _vv.copy(camera.position).sub(P).cross(_p.set(0, 1, 0)).normalize().multiplyScalar(w) : _vv.set(w, 0, 0);
        if (up.lengthSq() < 1e-6) up.set(w, 0, 0);
        pos.setXYZ(i * 2, P.x + up.x, P.y + w, P.z + up.z);
        pos.setXYZ(i * 2 + 1, P.x - up.x, P.y - w, P.z - up.z);
        const a = (1 - i / TRAIL_LEN) * 0.18 * T.strength * (i < n ? 1 : 0);
        al.setX(i * 2, a); al.setX(i * 2 + 1, a);
      }
      pos.needsUpdate = true; al.needsUpdate = true;
    }
    // vapor cones
    for (let i = this.cones.length - 1; i >= 0; i--) {
      const c = this.cones[i];
      c.t += dt;
      c.mesh.material.opacity = 0.5 * Math.max(0, 1 - c.t / 0.6);
      c.mesh.scale.setScalar(1 + c.t * 1.5);
      if (c.t > 0.6) { this.scene.remove(c.mesh); c.mesh.geometry.dispose(); c.mesh.material.dispose(); this.cones.splice(i, 1); }
    }
  }

  sparks(pos, color = new THREE.Color(0.6, 0.85, 1)) {
    this.burst(pos, 12, { speed: 28, color, size: 1.8, lifetime: 0.45, gravity: 30 });
    this.burst(pos, 3, { speed: 2, color: new THREE.Color(1, 1, 1), size: 4.5, lifetime: 0.1, colorJitter: 0 });   // hot flash core
    this.burst(pos, 6, { speed: 48, color, size: 0.7, lifetime: 0.6, gravity: 45 });                             // fine streaks
    this.smokeSpawn(pos, _vv.set(0, 1.5, 0), new THREE.Color(0.35, 0.33, 0.32), 0.22, 0.8, 2.2, 0.7, -0.3);   // puff
  }

  ring(pos, color, maxRadius, duration, normal = null) {
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.copy(pos);
    // align to impact/surface normal when provided; otherwise horizontal (XZ, normal +Y)
    const n = normal ? _vv.copy(normal) : _vv.set(0, 1, 0);
    if (n.lengthSq() < 1e-6) n.set(0, 1, 0);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n.normalize());
    this.scene.add(mesh);
    this.rings.push({ mesh, t: 0, maxRadius, duration });
  }

  update(dt, camera) {
    this._updateExtras(dt, camera);
    const p = this.positions, v = this.velocities;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const i3 = i * 3;
      const drag = Math.pow(this.drag[i], dt * 60);
      v[i3] *= drag;
      v[i3 + 1] = v[i3 + 1] * drag - this.gravity[i] * dt;
      v[i3 + 2] *= drag;
      p[i3] += v[i3] * dt;
      p[i3 + 1] += v[i3 + 1] * dt;
      p[i3 + 2] += v[i3 + 2] * dt;
      if (this.life[i] <= 0) this.sizes[i] = 0;
    }
    // life attr drives alpha: normalize to 0..1
    for (let i = 0; i < this.capacity; i++) {
      this.alphas[i] = this.maxLife[i] > 0 ? Math.max(0, this.life[i] / this.maxLife[i]) : 0;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aLife.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = r.t / r.duration;
      if (k >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.material.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      if (r.bb && camera) r.mesh.quaternion.copy(camera.quaternion);
      const radius = r.maxRadius * (1 - Math.pow(1 - k, 2));
      r.mesh.scale.setScalar(Math.max(0.001, radius));
      r.mesh.material.opacity = 0.9 * (1 - k);
    }
  }
}

const _p = new THREE.Vector3();
const _vv = new THREE.Vector3();
const _UP = new THREE.Vector3(0, 1, 0);

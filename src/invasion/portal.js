import * as THREE from 'three';

// ---------------------------------------------------------------------------
// The sky portal the Leviathan comes through: a huge blue rift hanging high
// over the city, its face turned to the ground. Pure shader work (no lights:
// adding one would change the light count and recompile every material):
//   * the disc: a swirling vortex, dark at the eye, electric blue bands, a
//     white-hot crackling rim; plus a churning ring of storm vapour around it,
//   * a torus rim the bloom pass picks up, and a soft additive halo,
//   * lifecycle: open (iris grows out of a flash) -> hold -> close (collapses
//     to a point with a last flare), then it removes itself.
// The creature is cut at the portal plane with a world clipping plane (see
// Leviathan.setClip) so it really emerges *through* it.
// ---------------------------------------------------------------------------

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */`
uniform float uTime;
uniform float uOpen;     // 0..1 iris radius
uniform float uFlare;    // extra brightness during open / close
uniform float uOuter;    // disc radius / portal radius (vapour ring size)
varying vec2 vUv;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}

void main() {
  vec2 p = (vUv - 0.5) * 2.0 * uOuter;           // portal radius = 1
  float r = length(p);
  float a = atan(p.y, p.x);
  float open = max(uOpen, 1e-3);
  float rr = r / open;                           // radius inside the iris

  // ---- vortex: spiral coordinates, faster toward the eye
  float sw = a + 2.6 / (rr + 0.25) - uTime * 0.9;
  vec2 sp = vec2(cos(sw), sin(sw)) * (rr * 2.2) + vec2(uTime * 0.05, 0.0);
  float bands = fbm(sp * 1.6 + vec2(0.0, uTime * 0.25));
  float arms = 0.5 + 0.5 * sin(sw * 3.0 + bands * 5.0);
  vec3 deep = vec3(0.0, 0.015, 0.12);
  vec3 blue = vec3(0.0, 0.16, 0.95);
  vec3 cyan = vec3(0.15, 0.6, 1.3);
  vec3 col = mix(deep, blue, smoothstep(0.1, 1.0, rr) * (0.15 + 1.1 * arms * bands));
  col += cyan * pow(arms * bands, 3.0) * 1.1 * smoothstep(0.2, 0.95, rr);
  // the eye: a far, starry, deep-blue tunnel
  float eye = 1.0 - smoothstep(0.0, 0.32, rr);
  float stars = step(0.985, hash(floor(sp * 22.0))) * eye;
  col = mix(col, vec3(0.0, 0.02, 0.1), eye * 0.85) + stars * vec3(0.6, 0.8, 1.0);

  // ---- rim: white-hot, crackling
  float crackle = fbm(vec2(a * 6.0, uTime * 3.0)) * 0.18;
  float rim = exp(-pow((rr - 1.0 + crackle * 0.4) * 9.0, 2.0));
  col += mix(blue, cyan, 0.7) * rim * (1.4 + uFlare * 2.5);
  float inside = 1.0 - smoothstep(0.97, 1.03, rr);
  float alpha = inside;

  // ---- storm vapour churning around the rift (outside the iris)
  float o = (r - open) / max(uOuter - open, 1e-3);   // 0 at the rim -> 1 at the disc edge
  if (o > 0.0) {
    float cw = a + 0.9 / (r + 0.3) - uTime * 0.25;
    float cloud = fbm(vec2(cos(cw), sin(cw)) * r * 2.4 + vec2(uTime * 0.04, r * 1.3));
    float fall = (1.0 - smoothstep(0.0, 1.0, o)) * uOpen;
    vec3 vap = mix(vec3(0.025, 0.035, 0.07), vec3(0.02, 0.2, 0.85), exp(-o * 5.0));
    col = vap * (0.45 + cloud * 0.8);
    col += blue * exp(-o * 16.0) * (0.9 + uFlare * 2.0);         // glow bleeding off the rim
    // lightning forking through the vapour
    float bolt = smoothstep(0.985, 1.0, noise(vec2(a * 18.0, floor(uTime * 9.0)))) * exp(-o * 3.0);
    col += vec3(0.7, 0.9, 1.0) * bolt * 4.0;
    alpha = clamp(smoothstep(0.3, 0.7, cloud) * fall * 0.9 + exp(-o * 6.0) * uOpen, 0.0, 1.0);
  }
  col *= 1.0 + uFlare * 0.6;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}`;

const HALO_FRAG = /* glsl */`
uniform float uOpen;
uniform float uFlare;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float g = exp(-r * r * 4.0) * (1.0 - smoothstep(0.85, 1.0, r));
  gl_FragColor = vec4(vec3(0.02, 0.12, 0.6) * g * (0.15 + uFlare * 1.2) * uOpen, 1.0);
}`;

export class SkyPortal {
  constructor(scene, center, radius) {
    this.scene = scene;
    this.center = center.clone();
    this.radius = radius;
    this.t = 0;
    this.state = 'opening';   // opening -> open -> closing -> closed
    this.open = 0;
    this.flare = 1;
    this.done = false;

    const g = this.group = new THREE.Group();
    g.position.copy(center);
    g.name = 'skyPortal';

    const outer = 2.4;
    this.uniforms = {
      uTime: { value: 0 }, uOpen: { value: 0 }, uFlare: { value: 1 }, uOuter: { value: outer },
    };
    const discMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    });
    const disc = this.disc = new THREE.Mesh(new THREE.PlaneGeometry(radius * outer * 2, radius * outer * 2), discMat);
    disc.rotation.x = Math.PI / 2;   // face the ground
    disc.renderOrder = 2;
    disc.frustumCulled = false;
    g.add(disc);

    // glowing torus rim: what the bloom pass turns into a blinding ring
    this.rimMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.15, 0.5, 1.0).multiplyScalar(1.8), toneMapped: false, transparent: true });
    const rim = this.rim = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.035, 10, 128), this.rimMat);
    rim.rotation.x = Math.PI / 2;
    g.add(rim);

    // soft additive halo lighting up the sky around it
    const haloMat = new THREE.ShaderMaterial({
      uniforms: { uOpen: this.uniforms.uOpen, uFlare: this.uniforms.uFlare }, vertexShader: VERT, fragmentShader: HALO_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    });
    const halo = this.halo = new THREE.Mesh(new THREE.PlaneGeometry(radius * 7, radius * 7), haloMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 2;
    halo.renderOrder = 1;
    g.add(halo);

    this._setOpen(0);
    scene.add(g);
  }

  _setOpen(k) {
    this.open = k;
    this.uniforms.uOpen.value = k;
    this.rim.scale.setScalar(Math.max(1e-3, k));
    this.rim.visible = k > 0.01;
    this.rimMat.opacity = Math.min(1, k * 3);
  }

  close() {
    if (this.state === 'closing' || this.state === 'closed') return;
    this.state = 'closing';
    this.t = 0;
  }

  update(dt) {
    this.t += dt;
    this.uniforms.uTime.value += dt;
    if (this.state === 'opening') {
      // a pinpoint flash, then the iris tears open with an overshoot
      const k = Math.min(1, this.t / 3.2);
      const e = 1 - Math.pow(1 - k, 3);
      this._setOpen(e * (1 + 0.06 * Math.sin(k * Math.PI)));
      this.flare = Math.max(0, 1.2 - this.t * 0.35);
      if (k >= 1) { this.state = 'open'; this.t = 0; }
    } else if (this.state === 'open') {
      this._setOpen(1 + Math.sin(this.t * 1.7) * 0.012);
      this.flare = Math.max(0, this.flare - dt * 0.5);
    } else if (this.state === 'closing') {
      const k = Math.min(1, this.t / 2.6);
      this._setOpen(Math.pow(1 - k, 2));
      this.flare = Math.sin(k * Math.PI) * 1.4 + (k > 0.92 ? 3 : 0);
      if (k >= 1) { this.state = 'closed'; this.done = true; }
    }
    this.uniforms.uFlare.value = this.flare;
    this.rim.rotation.z += dt * 0.6;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  }
}

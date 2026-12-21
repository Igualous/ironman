import * as THREE from 'three';
import { ENV } from '../shared.js';

// ---------------------------------------------------------------------------
// 3D rain: instanced streak quads in a box that follows the camera. Streaks
// are stretched along (rain velocity - camera velocity), so flying through a
// storm visibly slants the rain. Plus ground splash rings near the camera and
// low drifting fog banks for fog weather.
// ---------------------------------------------------------------------------
const BOX = new THREE.Vector3(90, 60, 90);

export class Rain {
  constructor(scene, maxDrops) {
    this.max = maxDrops;
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.attributes.position);
    g.setAttribute('uv', base.attributes.uv);
    const seeds = new Float32Array(maxDrops * 4);
    for (let i = 0; i < maxDrops; i++) {
      seeds[i * 4] = Math.random(); seeds[i * 4 + 1] = Math.random(); seeds[i * 4 + 2] = Math.random(); seeds[i * 4 + 3] = Math.random();
    }
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = 0;
    this.uniforms = {
      uTime: ENV.uTime, uRain: ENV.uRain, uLightning: ENV.uLightning, uNight: ENV.uNight,
      uCam: { value: new THREE.Vector3() },
      uVel: { value: new THREE.Vector3(0, -24, 0) },   // relative to the camera
      uBox: { value: BOX },
      uWind: { value: new THREE.Vector2(2, 1) },
    };
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.NormalBlending,
      uniforms: this.uniforms,
      vertexShader: /* glsl */`
        attribute vec4 aSeed;
        uniform vec3 uCam; uniform vec3 uVel; uniform vec3 uBox; uniform float uTime; uniform vec2 uWind;
        varying float vA; varying vec2 vUv;
        void main() {
          vec3 fall = vec3(uWind.x, -24.0 - aSeed.w * 6.0, uWind.y);
          vec3 p = aSeed.xyz * uBox + fall * uTime;
          // wrap into a box centred on the camera
          vec3 origin = uCam - uBox * 0.5;
          p = origin + mod(p - origin, uBox);
          vec3 axis = normalize(fall - uVel * 0.04 + vec3(0.0, -0.001, 0.0));
          float len = clamp(length(fall - uVel * 0.04) * 0.045, 0.5, 3.5);
          vec3 view = normalize(p - cameraPosition);
          vec3 side = normalize(cross(axis, view));
          vec3 wp = p + side * position.x * 0.03 + axis * position.y * len;
          float dist = length(p - uCam);
          vA = (1.0 - smoothstep(20.0, 45.0, dist)) * smoothstep(2.5, 7.0, dist);
          vUv = uv;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform float uRain; uniform float uLightning; uniform float uNight;
        varying float vA; varying vec2 vUv;
        void main() {
          float edge = 1.0 - abs(vUv.x - 0.5) * 2.0;
          float tail = smoothstep(0.0, 0.6, vUv.y);
          vec3 c = mix(vec3(0.75, 0.8, 0.85), vec3(0.45, 0.5, 0.6), uNight) + vec3(0.8, 0.85, 1.0) * uLightning;
          gl_FragColor = vec4(c, vA * edge * tail * 0.55 * uRain);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.geo = g;

    // ground splashes
    const SP = 600;
    const sg = new THREE.InstancedBufferGeometry();
    const sb = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    sg.index = sb.index;
    sg.setAttribute('position', sb.attributes.position);
    sg.setAttribute('uv', sb.attributes.uv);
    const ss = new Float32Array(SP * 3);
    for (let i = 0; i < SP * 3; i++) ss[i] = Math.random();
    sg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(ss, 3));
    sg.instanceCount = SP;
    this.splashU = { uTime: ENV.uTime, uRain: ENV.uRain, uCam: this.uniforms.uCam, uGroundY: { value: 0.17 } };
    this.splash = new THREE.Mesh(sg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: this.splashU,
      vertexShader: /* glsl */`
        attribute vec3 aSeed; uniform vec3 uCam; uniform float uTime; uniform float uGroundY;
        varying vec2 vUv; varying float vT;
        void main() {
          float period = 0.55 + aSeed.z * 0.4;
          float cyc = floor((uTime + aSeed.z * 10.0) / period);
          float t = fract((uTime + aSeed.z * 10.0) / period);
          vec2 off = (fract(aSeed.xy + vec2(cyc * 0.618, cyc * 0.382)) - 0.5) * 50.0;
          vec3 c = vec3(floor(uCam.x) + off.x, uGroundY + 0.02, floor(uCam.z) + off.y);
          float s = 0.05 + t * 0.28;
          vUv = uv; vT = t;
          gl_Position = projectionMatrix * viewMatrix * vec4(c + position * s, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform float uRain; varying vec2 vUv; varying float vT;
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          float ring = smoothstep(0.75, 0.9, r) * (1.0 - smoothstep(0.9, 1.0, r));
          gl_FragColor = vec4(vec3(0.75, 0.8, 0.85), ring * (1.0 - vT) * 0.16 * uRain);
        }`,
    }));
    this.splash.frustumCulled = false;
    scene.add(this.splash);

    // drifting fog banks
    const FB = 140;
    const fpos = new Float32Array(FB * 3);
    const fseed = new Float32Array(FB);
    for (let i = 0; i < FB; i++) { fpos[i * 3] = Math.random(); fpos[i * 3 + 1] = Math.random(); fpos[i * 3 + 2] = Math.random(); fseed[i] = Math.random(); }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.BufferAttribute(fpos, 3));
    fg.setAttribute('aSeed', new THREE.BufferAttribute(fseed, 1));
    this.fogU = { uCam: this.uniforms.uCam, uTime: ENV.uTime, uFog: { value: 0 }, uFogCol: ENV.uFogColor, uScale: { value: 600 } };
    this.fogBanks = new THREE.Points(fg, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: this.fogU,
      vertexShader: /* glsl */`
        attribute float aSeed; uniform vec3 uCam; uniform float uTime; uniform float uScale; varying float vA; varying float vS;
        void main() {
          vec3 box = vec3(700.0, 40.0, 700.0);
          vec3 p = position * box + vec3(uTime * 1.5, 0.0, uTime * 0.8);
          vec3 o = uCam - box * 0.5; o.y = 2.0;
          p = o + mod(p - o, box);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          gl_PointSize = clamp(uScale * (40.0 + aSeed * 40.0) / max(d, 1.0), 2.0, 900.0);
          vA = smoothstep(5.0, 40.0, d) * (1.0 - smoothstep(250.0, 350.0, d));
          vS = aSeed;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform float uFog; uniform vec3 uFogCol; varying float vA; varying float vS;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c) * 2.0;
          float a = (1.0 - smoothstep(0.2, 1.0, r)) * vA * uFog * 0.16;
          gl_FragColor = vec4(uFogCol * 1.05, a);
        }`,
    }));
    this.fogBanks.frustumCulled = false;
    scene.add(this.fogBanks);
  }

  setQuality(count) { this.count = Math.min(this.max, count); }

  update(camera, camVel, intensity, fog, groundY) {
    this.uniforms.uCam.value.copy(camera.position);
    this.uniforms.uVel.value.copy(camVel);
    const n = Math.floor((this.count ?? this.max) * Math.min(1, intensity * 1.2));
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    this.splash.visible = intensity > 0.05 && camera.position.y < 80;
    this.splashU.uGroundY.value = groundY;
    this.fogU.uFog.value = fog;
    this.fogBanks.visible = fog > 0.02;
  }
}

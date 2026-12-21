import * as THREE from 'three';
import { ENV } from '../shared.js';

// ---------------------------------------------------------------------------
// Small animated city life that is not tied to a chunk: flags and facade
// banners waving in the wind (stronger in rain), rotating rooftop / lobby
// holograms, refinery flare flames and rising stack smoke. Everything is
// instanced or a single Points cloud, so the whole module is ~6 draw calls.
// Wind strength follows the weather (ENV.uRain) since the game has no wind
// uniform of its own.
// ---------------------------------------------------------------------------
const FLAG_COLORS = [0xc8202a, 0x1d4fb8, 0xf2f2ee, 0x1f8a4c, 0xf2b31a, 0x23262e, 0x7a2bb8, 0x0fa3b1];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

function waveMaterial(kind) {
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = ENV.uTime;
    sh.uniforms.uRain = ENV.uRain;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uRain;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float wind = 0.55 + uRain * 0.9;
        float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.21;
        ${kind === 'flag'
          ? 'float amp = uv.x; transformed.z += sin(uv.x * 7.0 - uTime * 5.5 * wind + ph) * 0.22 * amp * wind; transformed.y -= amp * amp * 0.25 * (1.2 - wind);'
          : 'float amp = 1.0 - uv.y; transformed.z += sin(uv.y * 4.0 - uTime * 2.6 * wind + ph) * 0.12 * amp * wind;'}
      `);
  };
  mat.customProgramCacheKey = () => 'wave-' + kind;
  return mat;
}

export function buildAmbient(buildings, scene) {
  const flags = buildings.flags || [], holos = buildings.holos || [], flares = buildings.flares || [], stacks = buildings.smokeStacks || [];
  const meshes = [];
  const add = (m) => { scene.add(m); meshes.push(m); return m; };

  // ---------------- flags on poles + facade banners ----------------
  const poleFlags = flags.filter((f) => f.pole), banners = flags.filter((f) => !f.pole);
  if (poleFlags.length) {
    const POLE_H = 9;
    const poleGeo = new THREE.CylinderGeometry(0.06, 0.08, POLE_H, 6).translate(0, POLE_H / 2, 0);
    const poles = add(new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0xb8bcc2, metalness: 0.8, roughness: 0.35 }), poleFlags.length));
    const flagGeo = new THREE.PlaneGeometry(1.9, 1.15, 8, 2).translate(0.95, POLE_H - 0.7, 0);
    const fl = add(new THREE.InstancedMesh(flagGeo, waveMaterial('flag'), poleFlags.length));
    poleFlags.forEach((f, i) => {
      _q.setFromAxisAngle(UP, f.rot);
      _m.compose(_p.set(f.x, f.y || 0, f.z), _q, _s.set(1, 1, 1));
      poles.setMatrixAt(i, _m);
      fl.setMatrixAt(i, _m);
      fl.setColorAt(i, _c.setHex(FLAG_COLORS[(i * 7 + Math.floor(Math.abs(f.x))) % FLAG_COLORS.length]));
    });
    poles.castShadow = fl.castShadow = true;
  }
  if (banners.length) {
    const bGeo = new THREE.PlaneGeometry(1.1, 3.4, 2, 8).translate(0, -1.7, 0);
    const bm = add(new THREE.InstancedMesh(bGeo, waveMaterial('banner'), banners.length));
    banners.forEach((f, i) => {
      _q.setFromAxisAngle(UP, f.rot);
      bm.setMatrixAt(i, _m.compose(_p.set(f.x, f.y, f.z), _q, _s.set(1, 1, 1)));
      bm.setColorAt(i, _c.setHex(FLAG_COLORS[(i * 3) % FLAG_COLORS.length]));
    });
  }

  // ---------------- holograms ----------------
  let holo = null;
  if (holos.length) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({ color: 0x5fe0ff, wireframe: true, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    holo = add(new THREE.InstancedMesh(g, mat, holos.length * 2));
    holo.frustumCulled = false;
    holo.userData.mat = mat;
  }

  // ---------------- refinery flares ----------------
  let flare = null;
  if (flares.length) {
    const g = new THREE.ConeGeometry(1.1, 6, 10, 1, true).translate(0, 3, 0);
    const mat = new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    flare = add(new THREE.InstancedMesh(g, mat, flares.length));
    flare.frustumCulled = false;
  }

  // ---------------- stack smoke (recycled point particles) ----------------
  let smoke = null;
  const PER = 28;
  if (stacks.length) {
    const n = stacks.length * PER;
    const pos = new Float32Array(n * 3), age = new Float32Array(n);
    for (let i = 0; i < n; i++) age[i] = (i % PER) / PER;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAge', new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uNight: ENV.uNight },
      vertexShader: `attribute float aAge; varying float vA;
        void main() { vA = aAge; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp((6.0 + aAge * 22.0) * 300.0 / -mv.z, 1.0, 256.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uNight; varying float vA;
        void main() { float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard;
          float a = (1.0 - smoothstep(0.15, 0.5, d)) * (1.0 - vA) * smoothstep(0.0, 0.08, vA) * 0.35;
          gl_FragColor = vec4(mix(vec3(0.62, 0.62, 0.6), vec3(0.16, 0.15, 0.15), uNight), a); }`,
    });
    smoke = add(new THREE.Points(geo, mat));
    smoke.frustumCulled = false;
    smoke.userData = { pos, age, n };
  }

  return {
    meshes,
    update(dt, t, cam) {
      const wind = 0.55 + ENV.uRain.value * 0.9;
      if (holo) {
        let k = 0;
        for (const h of holos) {
          const near = (h.x - cam.x) ** 2 + (h.z - cam.z) ** 2 < 900 * 900;
          const s = near ? h.s : 0;
          _q.setFromAxisAngle(UP, t * 0.6 + h.x);
          holo.setMatrixAt(k++, _m.compose(_p.set(h.x, h.y + s * 1.2 + Math.sin(t * 1.3 + h.z) * 0.3, h.z), _q, _s.set(s, s, s)));
          _q.setFromAxisAngle(UP, -t * 0.9);
          holo.setMatrixAt(k++, _m.compose(_p, _q, _s.set(s * 1.45, s * 0.12, s * 1.45)));
        }
        holo.instanceMatrix.needsUpdate = true;
        holo.userData.mat.opacity = 0.32 + 0.3 * ENV.uNight.value + Math.sin(t * 9) * 0.04;
      }
      if (flare) {
        flares.forEach((f, i) => {
          const fl = 0.8 + Math.sin(t * 11 + i) * 0.12 + Math.sin(t * 23.7 + i * 3) * 0.08;
          _q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.sin(t * 2 + i) * 0.12 * wind);
          flare.setMatrixAt(i, _m.compose(f, _q, _s.set(fl, fl * (1 + 0.2 * Math.sin(t * 7 + i)), fl)));
        });
        flare.instanceMatrix.needsUpdate = true;
      }
      if (smoke) {
        const { pos, age, n } = smoke.userData;
        const g = smoke.geometry;
        for (let i = 0; i < n; i++) {
          const st = stacks[(i / PER) | 0];
          let a = age[i] + dt / 14;
          if (a >= 1) a -= 1;
          age[i] = a;
          const j = i * 3, r = Math.sin(i * 12.9898) * 0.5;
          pos[j] = st.x + a * 55 * wind + r * 3 * a;
          pos[j + 1] = st.y + a * 38 + r * 2;
          pos[j + 2] = st.z + a * 18 * wind + Math.cos(i * 7.1) * 3 * a;
        }
        g.attributes.position.needsUpdate = true;
        g.attributes.aAge.needsUpdate = true;
      }
    },
  };
}

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Colliders } from '../city/collide.js';
import { canvas2d, tex, makeRng, normalFromHeight } from '../gfx.js';
import { ENV, FOG } from '../shared.js';

// ---------------------------------------------------------------------------
// Stage kit shared by every story location: a collision world compatible with
// the Free Roam Player/Weapon systems, terrain, sky, light rigs, image-based
// lighting and procedural PBR texture sets (sand, rock, concrete, steel...).
// ---------------------------------------------------------------------------

// ---------- noise ----------
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
export function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
export function fbm(x, y, oct = 5) {
  let v = 0, a = 0.5;
  for (let i = 0; i < oct; i++) { v += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 7.7; a *= 0.5; }
  return v;
}
export function ridged(x, y, oct = 5) {
  let v = 0, a = 0.5;
  for (let i = 0; i < oct; i++) { v += a * (1 - Math.abs(vnoise(x, y) * 2 - 1)); x = x * 2.1 + 3.3; y = y * 2.1 + 9.1; a *= 0.5; }
  return v;
}

// ---------------------------------------------------------------------------
// Collision world. Same API surface the Player / WeaponSystem use in the city.
// ---------------------------------------------------------------------------
export class StoryWorld {
  constructor({ height = () => 0, water = null } = {}) {
    this.solid = new Colliders();
    this.colliders = this.solid.list;
    this.heightFn = height;
    this.waterFn = water;
    this.dynamic = [];   // movable boxes (doors) checked by pointInSolid too
  }
  groundHeight(x, z) { return this.heightFn(x, z); }
  isWater(x, z) { return this.waterFn ? this.waterFn(x, z) : false; }
  addBox(cx, y0, cz, w, h, d, tag = 'building') { return this.solid.addBox(cx, y0, cz, w, h, d, tag); }
  // rotated footprint: approximate with its AABB (props are placed axis-aligned)
  remove(c) {
    c.min.set(1e9, 1e9, 1e9);
    c.max.set(1e9, 1e9, 1e9);
  }
  supportHeight(x, z, fromY = Infinity, step = 0.8) {
    let h = this.groundHeight(x, z);
    for (const c of this.solid.at(x, z)) {
      if (x >= c.min.x && x <= c.max.x && z >= c.min.z && z <= c.max.z) {
        if (c.max.y > h && c.max.y <= fromY + step) h = c.max.y;
      }
    }
    return h;
  }
  pointInSolid(p) { return this.solid.pointInSolid(p); }
  raycast(origin, dir, maxT, step = 2) {
    const p = _rp;
    for (let t = step; t < maxT; t += step) {
      p.copy(origin).addScaledVector(dir, t);
      if (p.y < this.groundHeight(p.x, p.z) || this.solid.pointInSolid(p)) {
        let lo = t - step, hi = t;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) / 2;
          p.copy(origin).addScaledVector(dir, mid);
          if (p.y < this.groundHeight(p.x, p.z) || this.solid.pointInSolid(p)) hi = mid; else lo = mid;
        }
        return hi;
      }
    }
    return null;
  }
  // circle-vs-AABB push out for characters (y range aware)
  pushOut(pos, radius, height = 1.8, stepUp = 0.45) {
    for (const c of this.solid.near(pos.x - radius, pos.z - radius, pos.x + radius, pos.z + radius, _near)) {
      if (pos.y >= c.max.y - stepUp || pos.y + height <= c.min.y) continue;
      const cx = Math.max(c.min.x, Math.min(pos.x, c.max.x));
      const cz = Math.max(c.min.z, Math.min(pos.z, c.max.z));
      let dx = pos.x - cx, dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 < 1e-8) {
        // centre inside the box: push along the smallest axis
        const l = pos.x - c.min.x, r = c.max.x - pos.x, b = pos.z - c.min.z, f = c.max.z - pos.z;
        const m = Math.min(l, r, b, f);
        if (m === l) pos.x = c.min.x - radius; else if (m === r) pos.x = c.max.x + radius;
        else if (m === b) pos.z = c.min.z - radius; else pos.z = c.max.z + radius;
        continue;
      }
      const d = Math.sqrt(d2);
      dx /= d; dz /= d;
      pos.x = cx + dx * radius;
      pos.z = cz + dz * radius;
    }
  }
  // line of sight between two points (ignores ground beyond small steps)
  los(a, b) {
    _d.subVectors(b, a);
    const L = _d.length();
    _d.divideScalar(L);
    const t = this.raycast(a, _d, L - 0.5, 0.7);
    return t === null;
  }
  update() {}
}
const _rp = new THREE.Vector3();
const _d = new THREE.Vector3();
const _near = [];

// ---------------------------------------------------------------------------
// Global uniform snapshot: story stages set fog/sun uniforms; the city's
// values come back when the player returns to the hub.
// ---------------------------------------------------------------------------
export function snapshotEnv() {
  return {
    params: FOG.params.slice(), sun: FOG.sun.slice(), sunColor: FOG.sunColor.slice(),
    night: ENV.uNight.value, wet: ENV.uWet.value, rain: ENV.uRain.value, cityLights: ENV.uCityLights.value,
  };
}
export function restoreEnv(s) {
  FOG.params.set(s.params); FOG.sun.set(s.sun); FOG.sunColor.set(s.sunColor);
  ENV.uNight.value = s.night; ENV.uWet.value = s.wet; ENV.uRain.value = s.rain; ENV.uCityLights.value = s.cityLights;
}
export function setFog({ heightK = 0.02, ground = 0, sunDir = new THREE.Vector3(0, 1, 0), sunColor = new THREE.Color(1, 1, 1) }) {
  FOG.params[0] = heightK;
  FOG.params[1] = ground;
  FOG.sun[0] = sunDir.x; FOG.sun[1] = sunDir.y; FOG.sun[2] = sunDir.z;
  FOG.sunColor[0] = sunColor.r; FOG.sunColor[1] = sunColor.g; FOG.sunColor[2] = sunColor.b;
  ENV.uWet.value = 0; ENV.uRain.value = 0;
}

// ---------------------------------------------------------------------------
// Sky dome with sun disc, horizon haze and optional stars.
// ---------------------------------------------------------------------------
export function makeSky({ zenith = 0x3d6fb0, horizon = 0xd9c9a8, ground = 0x9a8466, sunDir = new THREE.Vector3(0.4, 0.6, -0.3), sunColor = 0xfff1d0, sunSize = 0.9995, stars = 0, haze = 1 } = {}) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uZen: { value: new THREE.Color(zenith) }, uHor: { value: new THREE.Color(horizon) }, uGround: { value: new THREE.Color(ground) },
      uSun: { value: sunDir.clone().normalize() }, uSunCol: { value: new THREE.Color(sunColor) }, uSunSize: { value: sunSize },
      uStars: { value: stars }, uHaze: { value: haze },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 uZen, uHor, uGround, uSun, uSunCol; uniform float uSunSize, uStars, uHaze;
      float h3(vec3 p){ p = fract(p*0.3183+0.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      void main(){
        vec3 d = normalize(vDir);
        float y = d.y;
        vec3 col = mix(uHor, uZen, pow(clamp(y, 0.0, 1.0), 0.55));
        col = mix(col, uGround, smoothstep(0.0, -0.12, y));
        float sd = max(dot(d, uSun), 0.0);
        col += uSunCol * pow(sd, 8.0) * 0.08 * uHaze + uSunCol * pow(sd, 64.0) * 0.18;
        col += uSunCol * smoothstep(uSunSize, uSunSize + 0.0003, sd) * 2.5;
        if (uStars > 0.0 && y > 0.0) {
          vec3 q = floor(d * 420.0);
          float s = step(0.9965, h3(q));
          col += vec3(s) * uStars * (0.5 + 0.5 * h3(q + 3.0)) * smoothstep(0.0, 0.3, y);
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(5000, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

// Bake image-based lighting from a sky mesh (outdoor) or a room (indoor).
export function bakeEnv(renderer, { sky = null, room = false, tint = null, intensity = 1 } = {}) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  let rt;
  if (room) {
    const env = new RoomEnvironment();
    if (tint) env.traverse((o) => { if (o.material?.color) o.material.color.multiply(new THREE.Color(tint)); });
    rt = pmrem.fromScene(env, 0.04);
  } else {
    const s = new THREE.Scene();
    const sk = sky.clone();
    sk.geometry = new THREE.SphereGeometry(100, 32, 16);
    s.add(sk);
    rt = pmrem.fromScene(s, 0.03, 0.1, 400);
  }
  pmrem.dispose();
  void intensity;
  return rt.texture;
}

// ---------------------------------------------------------------------------
// Light rigs
// ---------------------------------------------------------------------------
export function sunLight(scene, { dir = new THREE.Vector3(0.5, 0.7, -0.4), color = 0xfff0d8, intensity = 3.2, range = 70, size = 2048, center = new THREE.Vector3() } = {}) {
  const sun = new THREE.DirectionalLight(color, intensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(size, size);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.05;
  const sc = sun.shadow.camera;
  sc.left = -range; sc.right = range; sc.top = range; sc.bottom = -range; sc.near = 1; sc.far = 800;
  sc.updateProjectionMatrix();
  sun.position.copy(center).addScaledVector(dir.clone().normalize(), 300);
  sun.target.position.copy(center);
  scene.add(sun, sun.target);
  sun.userData.dir = dir.clone().normalize();
  // keep the shadow frustum centred on whatever the camera looks at
  sun.follow = (p) => {
    sun.target.position.copy(p);
    sun.position.copy(p).addScaledVector(sun.userData.dir, 300);
  };
  return sun;
}

// warm practical light (bulb / fire / work lamp) with optional flicker
export function practical(scene, pos, { color = 0xffb070, intensity = 20, distance = 14, decay = 1.6, shadow = false, flicker = 0 } = {}) {
  const l = new THREE.PointLight(color, intensity, distance, decay);
  l.position.copy(pos);
  if (shadow) {
    l.castShadow = true;
    l.shadow.mapSize.set(512, 512);
    l.shadow.bias = -0.002;
    l.shadow.radius = 3;
  }
  l.userData.base = intensity;
  l.userData.flicker = flicker;
  scene.add(l);
  return l;
}
export function flickerLights(lights, t) {
  for (const l of lights) {
    const f = l.userData.flicker;
    if (!f) continue;
    const n = Math.sin(t * 13.1 + l.id) * 0.5 + Math.sin(t * 7.3 + l.id * 3) * 0.3 + Math.sin(t * 31 + l.id) * 0.2;
    l.intensity = l.userData.base * (1 - f * 0.5 + n * f * 0.5);
  }
}

// ---------------------------------------------------------------------------
// Procedural texture sets (albedo + normal + roughness), cached per kind.
// ---------------------------------------------------------------------------
const texCache = new Map();
export function texSet(kind, seed = 7) {
  const key = kind + seed;
  if (texCache.has(key)) return texCache.get(key);
  const rng = makeRng(seed);
  const S = 512;
  const [ca, ga] = canvas2d(S, S);     // albedo
  const [ch, gh] = canvas2d(S, S);     // height
  const [cr, gr] = canvas2d(S, S);     // roughness (G channel used by three)
  const noiseFill = (g, base, amp, scale, oct = 4, colorize = null) => {
    const img = g.createImageData(S, S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        // tileable fbm: blend 4 offset samples
        const u = x / S, v = y / S;
        const f = (a, b) => fbm(a * scale + seed, b * scale + seed * 0.7, oct);
        const n = f(u, v) * (1 - u) * (1 - v) + f(u - 1, v) * u * (1 - v) + f(u, v - 1) * (1 - u) * v + f(u - 1, v - 1) * u * v;
        const i = (y * S + x) * 4;
        const c = colorize ? colorize(n, x, y) : [base + (n - 0.5) * amp, base + (n - 0.5) * amp, base + (n - 0.5) * amp];
        img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  };
  let rough = 0.9, metal = 0, normalStrength = 2, repeat = 1;
  const lerpC = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  if (kind === 'sand') {
    noiseFill(ga, 0, 0, 6, 5, (n) => lerpC([176, 146, 106], [214, 184, 140], n));
    noiseFill(gh, 128, 160, 22, 3);
    // wind ripples
    gh.globalAlpha = 0.25;
    for (let i = 0; i < 90; i++) {
      gh.strokeStyle = rng() < 0.5 ? '#fff' : '#000';
      gh.lineWidth = 1 + rng() * 2;
      const y = rng() * S;
      gh.beginPath();
      for (let x = 0; x <= S; x += 16) gh.lineTo(x, y + Math.sin(x * 0.03 + i) * 6);
      gh.stroke();
    }
    gh.globalAlpha = 1;
    gr.fillStyle = '#f0f0f0'; gr.fillRect(0, 0, S, S);
    rough = 1; normalStrength = 1.4;
  } else if (kind === 'rock') {
    noiseFill(ga, 0, 0, 5, 5, (n) => lerpC([112, 92, 72], [176, 150, 118], n));
    noiseFill(gh, 128, 240, 10, 6);
    // strata
    ga.globalAlpha = 0.18;
    for (let i = 0; i < 40; i++) { ga.fillStyle = rng() < 0.5 ? '#5a4632' : '#d8c09a'; ga.fillRect(0, rng() * S, S, 2 + rng() * 8); }
    ga.globalAlpha = 1;
    gr.fillStyle = '#e4e4e4'; gr.fillRect(0, 0, S, S);
    normalStrength = 3.2;
  } else if (kind === 'cave') {
    noiseFill(ga, 0, 0, 4, 5, (n) => lerpC([62, 52, 44], [128, 108, 86], n));
    noiseFill(gh, 128, 255, 8, 6);
    gr.fillStyle = '#e8e8e8'; gr.fillRect(0, 0, S, S);
    normalStrength = 4;
  } else if (kind === 'concrete') {
    noiseFill(ga, 0, 0, 8, 5, (n) => lerpC([128, 126, 120], [170, 168, 160], n));
    noiseFill(gh, 128, 60, 30, 3);
    ga.globalAlpha = 0.05;
    for (let i = 0; i < 30; i++) { ga.fillStyle = '#4a4844'; ga.beginPath(); ga.arc(rng() * S, rng() * S, 4 + rng() * 18, 0, 7); ga.fill(); }
    ga.globalAlpha = 1;
    noiseFill(gr, 0, 0, 10, 3, (n) => { const v = 190 + n * 60; return [v, v, v]; });
    normalStrength = 1.2;
  } else if (kind === 'steel' || kind === 'rust' || kind === 'iron') {
    const base = kind === 'steel' ? [[120, 124, 130], [160, 164, 170]] : kind === 'iron' ? [[62, 60, 58], [104, 100, 96]] : [[88, 60, 42], [150, 98, 60]];
    noiseFill(ga, 0, 0, 7, 5, (n) => lerpC(base[0], base[1], n));
    if (kind !== 'steel') {
      // rust blooms and grime streaks
      for (let i = 0; i < 70; i++) {
        const x = rng() * S, y = rng() * S, r = 4 + rng() * 40;
        const gg = ga.createRadialGradient(x, y, 0, x, y, r);
        gg.addColorStop(0, `rgba(${110 + rng() * 40},${54 + rng() * 20},${24},${0.35 + rng() * 0.3})`);
        gg.addColorStop(1, 'rgba(90,50,20,0)');
        ga.fillStyle = gg; ga.fillRect(x - r, y - r, r * 2, r * 2);
      }
      ga.globalAlpha = 0.12;
      for (let i = 0; i < 60; i++) { ga.fillStyle = '#1a1410'; ga.fillRect(rng() * S, rng() * S, 1 + rng() * 3, 20 + rng() * 120); }
      ga.globalAlpha = 1;
    }
    noiseFill(gh, 128, kind === 'steel' ? 40 : 140, 16, 4);
    // hammer dents
    if (kind === 'iron') for (let i = 0; i < 120; i++) {
      const x = rng() * S, y = rng() * S, r = 6 + rng() * 16;
      const gg = gh.createRadialGradient(x, y, 0, x, y, r);
      gg.addColorStop(0, 'rgba(0,0,0,0.35)'); gg.addColorStop(1, 'rgba(0,0,0,0)');
      gh.fillStyle = gg; gh.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    noiseFill(gr, 0, 0, 9, 4, (n) => { const v = kind === 'steel' ? 90 + n * 80 : 150 + n * 100; return [v, v, v]; });
    metal = kind === 'rust' ? 0.5 : 1;
    normalStrength = kind === 'iron' ? 3 : 1.5;
  } else if (kind === 'fabric') {
    noiseFill(ga, 0, 0, 12, 3, (n) => { const v = 200 + n * 40; return [v, v, v]; });
    gh.fillStyle = '#808080'; gh.fillRect(0, 0, S, S);
    gh.globalAlpha = 0.5;
    for (let i = 0; i < S; i += 3) { gh.fillStyle = i % 6 ? '#fff' : '#000'; gh.fillRect(0, i, S, 1); gh.fillRect(i, 0, 1, S); }
    gh.globalAlpha = 1;
    gr.fillStyle = '#f8f8f8'; gr.fillRect(0, 0, S, S);
    normalStrength = 1;
  } else if (kind === 'wood') {
    noiseFill(ga, 0, 0, 3, 3, (n) => lerpC([96, 68, 42], [150, 110, 70], n));
    ga.globalAlpha = 0.25;
    for (let i = 0; i < 200; i++) { ga.fillStyle = rng() < 0.5 ? '#3a2614' : '#c09060'; ga.fillRect(0, rng() * S, S, 1 + rng() * 2); }
    ga.globalAlpha = 1;
    gh.drawImage(ca, 0, 0);
    gr.fillStyle = '#d0d0d0'; gr.fillRect(0, 0, S, S);
  } else if (kind === 'plaster') {
    noiseFill(ga, 0, 0, 5, 5, (n) => lerpC([168, 146, 116], [210, 190, 158], n));
    noiseFill(gh, 128, 120, 14, 5);
    gr.fillStyle = '#f0f0f0'; gr.fillRect(0, 0, S, S);
    normalStrength = 2.2;
  } else if (kind === 'skin') {
    noiseFill(ga, 0, 0, 24, 3, (n) => { const v = 225 + n * 30; return [v, v, v]; });
    noiseFill(gh, 128, 50, 60, 2);
    gr.fillStyle = '#b8b8b8'; gr.fillRect(0, 0, S, S);
    normalStrength = 0.6;
  } else {
    ga.fillStyle = '#888'; ga.fillRect(0, 0, S, S);
    gh.fillStyle = '#808080'; gh.fillRect(0, 0, S, S);
    gr.fillStyle = '#c0c0c0'; gr.fillRect(0, 0, S, S);
  }
  const set = {
    map: tex(ca),
    normalMap: tex(normalFromHeight(ch, normalStrength), { srgb: false }),
    roughnessMap: tex(cr, { srgb: false }),
    roughness: rough, metalness: metal, repeat,
  };
  texCache.set(key, set);
  return set;
}

// PBR material from a texture set; `scale` = metres per texture tile
export function pbr(kind, { color = 0xffffff, roughness, metalness, scale = 4, seed = 7, ...rest } = {}) {
  const T = texSet(kind, seed);
  const clone = (t) => { const c = t.clone(); c.needsUpdate = true; c.repeat.set(1 / scale, 1 / scale); return c; };
  return new THREE.MeshStandardMaterial({
    color,
    map: clone(T.map), normalMap: clone(T.normalMap), roughnessMap: clone(T.roughnessMap),
    roughness: roughness ?? T.roughness, metalness: metalness ?? T.metalness,
    ...rest,
  });
}

// Box geometry with world-scaled UVs (so tiling materials keep texel density)
export function worldBox(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    const [a, b] = nx > 0.5 ? [d, h] : ny > 0.5 ? [w, d] : [w, h];
    uv.setXY(i, uv.getX(i) * a, uv.getY(i) * b);
  }
  return g;
}

// Displaced rock / boulder: noise-sculpted icosphere, flattened base.
export function rockGeometry(radius = 1, { seed = 1, detail = 3, squash = 0.7, rough = 0.35 } = {}) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    const f = fbm(n.x * 2.2 + seed, n.y * 2.2 + n.z * 1.7 + seed * 3, 4);
    const r = ridged(n.x * 4 + seed, n.z * 4 - n.y * 2, 3);
    const k = 1 + (f - 0.5) * rough * 2 + (r - 0.5) * rough * 0.6;
    v.multiplyScalar(k);
    v.y *= squash;
    if (v.y < -radius * 0.25) v.y = -radius * 0.25 + (v.y + radius * 0.25) * 0.15;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  // planar-ish UVs for the tiling rock texture
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + p.getZ(i) * 0.5) * 0.5, p.getY(i) * 0.5);
  return g;
}

// Heightfield terrain mesh (world-space UVs, vertex AO-ish darkening in creases)
export function terrainMesh(heightFn, { size = 800, seg = 200, cx = 0, cz = 0, material }) {
  const g = new THREE.PlaneGeometry(size, size, seg, seg);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + cx, z = p.getZ(i) + cz;
    p.setXYZ(i, x, heightFn(x, z), z);
    uv.setXY(i, x, z);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.receiveShadow = true;
  return m;
}

// Merge many transformed copies of geometries that share one material.
export function mergeInto(list, material, { cast = true, receive = true } = {}) {
  const geos = list.map(({ geo, matrix }) => {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(matrix);
    return g;
  });
  const m = new THREE.Mesh(mergeGeometries(geos), material);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

export const M4 = (x = 0, y = 0, z = 0, ry = 0, s = 1, rx = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3().setScalar(s));
export const M4s = (x, y, z, ry, sx, sy, sz) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));

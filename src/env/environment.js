import * as THREE from 'three';
import { ENV, FOG, installHeightFog, smoothstep, clamp01, lerp, damp } from '../shared.js';
import { canvas2d } from '../gfx.js';
import { makeSkyMaterial } from './sky.js';
import { Rain } from './rain.js';

// ---------------------------------------------------------------------------
// Time of day + weather. Drives every global uniform (ENV), the sun/moon
// light and its shadow frustum, hemisphere/ambient fill, fog, exposure, the
// sky dome, the reflection environment and the rain/lightning effects.
// ---------------------------------------------------------------------------
export const WEATHER = {
  clear: { label: 'CLEAR', cloud: 0.18, dark: 0, rain: 0, wet: 0, fog: 0.00028, ground: 0, sun: 1, lightning: 0, wind: 0.3 },
  cloudy: { label: 'OVERCAST', cloud: 0.82, dark: 0.35, rain: 0, wet: 0, fog: 0.00045, ground: 0, sun: 0.35, lightning: 0, wind: 0.6 },
  rain: { label: 'RAIN', cloud: 0.95, dark: 0.55, rain: 0.75, wet: 1, fog: 0.0009, ground: 0.0006, sun: 0.18, lightning: 0, wind: 1 },
  storm: { label: 'THUNDERSTORM', cloud: 1, dark: 0.85, rain: 1, wet: 1, fog: 0.0012, ground: 0.0009, sun: 0.08, lightning: 1, wind: 1.6 },
  fog: { label: 'FOG', cloud: 0.7, dark: 0.2, rain: 0, wet: 0.35, fog: 0.0016, ground: 0.0075, sun: 0.3, lightning: 0, wind: 0.2 },
};
const ORDER = ['clear', 'cloudy', 'rain', 'storm', 'fog'];

// sky palette keyed by sun elevation (sin)
const KEYS = [
  { e: -0.35, zen: [0.014, 0.026, 0.075], hor: [0.13, 0.115, 0.17], sun: [0.4, 0.45, 0.6], hemiSky: [0.2, 0.25, 0.42], hemiG: [0.15, 0.12, 0.11] },
  { e: -0.08, zen: [0.03, 0.05, 0.13], hor: [0.3, 0.17, 0.18], sun: [0.8, 0.35, 0.2], hemiSky: [0.22, 0.24, 0.38], hemiG: [0.14, 0.11, 0.1] },
  { e: 0.03, zen: [0.09, 0.15, 0.36], hor: [1.0, 0.45, 0.2], sun: [1.0, 0.45, 0.2], hemiSky: [0.35, 0.3, 0.35], hemiG: [0.2, 0.13, 0.08] },
  { e: 0.18, zen: [0.16, 0.3, 0.65], hor: [0.85, 0.7, 0.55], sun: [1.0, 0.8, 0.6], hemiSky: [0.45, 0.55, 0.75], hemiG: [0.22, 0.18, 0.14] },
  { e: 0.6, zen: [0.14, 0.32, 0.78], hor: [0.62, 0.76, 0.95], sun: [1.0, 0.96, 0.9], hemiSky: [0.5, 0.62, 0.85], hemiG: [0.25, 0.22, 0.18] },
];
const PAL_KEYS = ['zen', 'hor', 'sun', 'hemiSky', 'hemiG'];
// written in place every frame (no per-frame arrays)
const _pal = { zen: [0, 0, 0], hor: [0, 0, 0], sun: [0, 0, 0], hemiSky: [0, 0, 0], hemiG: [0, 0, 0] };
function palette(e, out = _pal) {
  let i = 0;
  while (i < KEYS.length - 2 && e > KEYS[i + 1].e) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = clamp01((e - a.e) / (b.e - a.e));
  for (const k of PAL_KEYS) for (let j = 0; j < 3; j++) out[k][j] = lerp(a[k][j], b[k][j], t);
  return out;
}
// desaturate toward the mean (amt) at level lvl, then scale by mul
function grey(c, amt, lvl, mul, out) {
  const l = (c[0] + c[1] + c[2]) / 3 * lvl;
  for (let j = 0; j < 3; j++) out[j] = lerp(c[j], l, amt) * mul;
  return out;
}
const BLEND_KEYS = ['cloud', 'dark', 'rain', 'fog', 'ground', 'sun', 'lightning', 'wind'];
const _zen = [0, 0, 0], _hor = [0, 0, 0], _hemi = [0, 0, 0];
const _fogCol = new THREE.Color(), _tmpCol = new THREE.Color();
const NIGHT_FOG = new THREE.Color(0.1, 0.09, 0.12);
const NIGHT_CLOUD = new THREE.Color(0.1, 0.085, 0.09);

export class Environment {
  constructor(scene, renderer, quality) {
    installHeightFog();
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
    this.hours = 17.2;             // start in late afternoon, golden hour soon
    this.timeScale = 1 / 60;       // game hours per real second (24 min day)
    this.weatherKey = 'clear';
    this.cur = { ...WEATHER.clear };
    this.weatherTimer = 200 + Math.random() * 160;
    this.autoWeather = true;
    this.lightning = { t: 99, next: 6, flash: 0, bolt: null };
    this.onThunder = null;     // (distance, intensity) => void
    this.onLightning = null;

    // ---- sky ----
    this.skyMat = makeSkyMaterial({ stars: true });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 48, 24), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    // ---- lights ----
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.shadowRange = 220;
    const sc = this.sun.shadow.camera;
    sc.left = -this.shadowRange; sc.right = this.shadowRange; sc.top = this.shadowRange; sc.bottom = -this.shadowRange;
    sc.near = 10; sc.far = 2400;
    sc.updateProjectionMatrix();
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0x8899bb, 0x443322, 0.8);
    scene.add(this.hemi);
    this.flashLight = new THREE.DirectionalLight(0xc8d4ff, 0);
    scene.add(this.flashLight, this.flashLight.target);
    this.applyQuality(quality.p);

    scene.fog = new THREE.FogExp2(0x8899aa, 0.0004);

    // ---- reflection environment ----
    this.envScene = new THREE.Scene();
    this.envSkyMat = makeSkyMaterial({ stars: false });
    this.envSkyMat.uniforms = this.skyMat.uniforms;  // share live values
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), this.envSkyMat));
    this.envGround = new THREE.Mesh(new THREE.CircleGeometry(90, 32), new THREE.MeshBasicMaterial({ color: 0x222222 }));
    this.envGround.rotation.x = -Math.PI / 2;
    this.envGround.position.y = -6;
    this.envScene.add(this.envGround);
    this.envCity = this._cityRing();
    this.envScene.add(this.envCity);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envTarget = null;
    this.envTimer = 0;
    this.lastEnvKey = '';

    // ---- rain/fog fx ----
    this.rain = new Rain(scene, 16000);
    this.rain.setQuality(quality.p.rain);

    // ---- lightning bolt mesh ----
    this.boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3.4, 5), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
    this.update(0, null, new THREE.Vector3());
    this._refreshEnv(true);
  }

  applyQuality(p) {
    this.sun.castShadow = p.shadows;
    if (this.sun.shadow.mapSize.x !== p.shadowSize) {
      this.sun.shadow.mapSize.set(p.shadowSize, p.shadowSize);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    // a tighter shadow frustum: fewer casters, sharper texels per meter
    if (p.shadowRange && p.shadowRange !== this.shadowRange) {
      this.shadowRange = p.shadowRange;
      const sc = this.sun.shadow.camera;
      sc.left = -this.shadowRange; sc.right = this.shadowRange; sc.top = this.shadowRange; sc.bottom = -this.shadowRange;
      sc.updateProjectionMatrix();
    }
    this.viewDist = p.viewDist ?? 1;      // fog density divisor
    this.envRes = p.envRes || 128;
    const envOn = p.envMap !== false;
    if (envOn !== this.envMapOn) {
      this.envMapOn = envOn;
      if (!envOn) { this.scene.environment = null; this.envTarget?.dispose(); this.envTarget = null; }
      else if (this.pmrem) this._refreshEnv(true);
    }
    this.rain?.setQuality(p.rain);
  }

  // A band of window lights around the horizon so chrome reflects a skyline.
  _cityRing() {
    const [c, g] = canvas2d(1024, 128);
    g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 128);
    for (let x = 0; x < 1024; x += 6 + Math.random() * 14) {
      const h = 20 + Math.random() * 100;
      g.fillStyle = '#05070a';
      g.fillRect(x, 128 - h, 8 + Math.random() * 16, h);
      for (let k = 0; k < h / 4; k++) {
        if (Math.random() < 0.35) {
          g.fillStyle = Math.random() < 0.7 ? '#ffcf8a' : '#bfe0ff';
          g.fillRect(x + 1 + Math.random() * 10, 128 - Math.random() * h, 1.5, 1.5);
        }
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.x = 3;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(80, 80, 18, 64, 1, true), new THREE.MeshBasicMaterial({ map: t, side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.position.y = 3;
    return m;
  }

  get weather() { return WEATHER[this.weatherKey]; }

  setWeather(key) {
    if (!WEATHER[key]) return;
    this.weatherKey = key;
    this.weatherTimer = 220 + Math.random() * 200;
  }

  // big-event hooks: hold a weather (storm) and give the auto cycle back afterwards. cur.* eases
  // toward the target (damp 0.12) so both directions are gradual; the previous weather is restored.
  forceWeather(key) {
    if (!WEATHER[key]) return false;
    if (!this._forced) this._forced = { key: this.weatherKey, auto: this.autoWeather };
    this.autoWeather = false; this.weatherKey = key; this.weatherTimer = 1e9;
    return true;
  }
  releaseWeather() {
    const f = this._forced; if (!f) return false;
    this._forced = null;
    this.weatherKey = f.key; this.autoWeather = f.auto; this.weatherTimer = 220 + Math.random() * 200;
    return true;
  }
  get weatherForced() { return !!this._forced; }

  // a telegraphed lightning strike at a chosen ground point (same bolt/flash/thunder chain as the ambient ones)
  strike(pos) {
    const L = this.lightning;
    L.t = 0; L.next = Math.max(L.next, 3);
    L.pos = (L.pos || new THREE.Vector3()).copy(pos); L.dist = 0;
    this._makeBolt(L.pos);
    this.flashLight.position.copy(pos).setY(900);
    this.flashLight.target.position.copy(pos); this.flashLight.target.updateMatrixWorld();
    this.onLightning?.(L.pos, 0);
    this.onThunder?.(60, 1);
  }

  nextWeather() {
    this.setWeather(ORDER[(ORDER.indexOf(this.weatherKey) + 1) % ORDER.length]);
    return this.weather.label;
  }

  advanceTime(h) { this.hours = (this.hours + h + 24) % 24; this._refreshEnv(true); }

  get timeLabel() {
    const h = Math.floor(this.hours), m = Math.floor((this.hours - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  get periodLabel() {
    const h = this.hours;
    if (h >= 5 && h < 11) return 'MORNING';
    if (h >= 11 && h < 17) return 'AFTERNOON';
    if (h >= 17 && h < 19.5) return 'SUNSET';
    if (h >= 19.5 || h < 5) return 'NIGHT';
    return '';
  }

  update(dt, camera, camVel) {
    this.hours = (this.hours + dt * this.timeScale) % 24;
    ENV.uTime.value += dt;

    // ---- weather auto-cycle + smooth blend toward the target state ----
    if (this.autoWeather) {
      this.weatherTimer -= dt;
      if (this.weatherTimer <= 0) {
        const r = Math.random();
        this.setWeather(r < 0.38 ? 'clear' : r < 0.6 ? 'cloudy' : r < 0.78 ? 'rain' : r < 0.9 ? 'storm' : 'fog');
      }
    }
    const tgt = this.weather;
    const k = damp(0.12, dt || 1);
    for (const key of BLEND_KEYS) this.cur[key] = lerp(this.cur[key], tgt[key], k);
    // surfaces dry slower than they wet
    this.cur.wet = lerp(this.cur.wet, tgt.wet, damp(tgt.wet > this.cur.wet ? 0.18 : 0.03, dt || 1));
    const W = this.cur;

    // ---- sun path ----
    const dayT = ((this.hours - 6) / 24) * Math.PI * 2;  // 0 at 6:00
    const elev = Math.sin(dayT) * 0.92;
    const az = dayT * 0.9 + 0.6;
    const sunDir = ENV.uSunDir.value.set(Math.cos(az) * Math.cos(Math.asin(elev)), elev, Math.sin(az) * Math.cos(Math.asin(elev))).normalize();
    const moonDir = this.skyMat.uniforms.uMoonDir.value.set(-sunDir.x * 0.8 + 0.2, Math.max(0.25, -sunDir.y), -sunDir.z * 0.8 - 0.3).normalize();
    const night = smoothstep(0.06, -0.14, elev);
    const dusk = Math.exp(-Math.pow((elev - 0.02) / 0.12, 2));
    ENV.uNight.value = night;
    ENV.uDusk.value = dusk;
    const darkness = Math.max(night, W.dark * 0.75, W.ground > 0.003 ? 0.4 : 0);
    ENV.uCityLights.value = smoothstep(0.25, 0.75, darkness + (W.cloud > 0.9 ? 0.15 : 0));
    ENV.uWet.value = W.wet;
    ENV.uRain.value = W.rain;
    ENV.uWind.value = W.wind ?? 0.3;

    // ---- palette, overcast desaturation ----
    const P = palette(elev);
    const oc = W.cloud * 0.8 + W.dark * 0.2;
    const dim = 1 - W.dark * 0.65;
    const zen = grey(P.zen, oc, 1.1, dim, _zen);
    const hor = grey(P.hor, oc * 0.9, 1.0, dim, _hor);
    const su = this.skyMat.uniforms;
    su.uZenith.value.setRGB(zen[0], zen[1], zen[2]);
    su.uHorizon.value.setRGB(hor[0], hor[1], hor[2]);
    su.uGround.value.setRGB(hor[0] * 0.3, hor[1] * 0.3, hor[2] * 0.3);
    su.uSunCol.value.setRGB(P.sun[0], P.sun[1], P.sun[2]);
    su.uCloud.value = W.cloud;
    su.uCloudDark.value = W.dark;
    su.uNight.value = night;
    su.uTime.value = ENV.uTime.value;
    const cl = (1 - night) * (0.9 - W.dark * 0.6) + night * 0.05;
    su.uCloudCol.value.setRGB(cl * (0.9 + P.sun[0] * 0.15), cl * (0.92 + P.sun[1] * 0.08), cl).multiplyScalar(1);
    if (night > 0.3) su.uCloudCol.value.lerp(NIGHT_CLOUD, night * 0.8);  // city-lit undersides
    su.uCityGlow.value.setRGB(0.1, 0.09, 0.1).multiplyScalar(night * (1 + W.cloud));
    su.uLightning.value = this.lightning.flash;
    ENV.uSkyColor.value.setRGB(zen[0], zen[1], zen[2]);
    ENV.uSunColor.value.setRGB(P.sun[0], P.sun[1], P.sun[2]);

    // ---- lights ----
    const sunUp = smoothstep(-0.06, 0.08, elev);
    const moonLight = night * 1.15 * (1 - W.cloud * 0.55);
    const keyDir = sunUp > 0.02 ? sunDir : moonDir;
    const keyIntensity = sunUp > 0.02 ? 3.1 * sunUp * (0.25 + 0.75 * W.sun) : moonLight;
    this.sun.intensity = keyIntensity;
    if (sunUp > 0.02) this.sun.color.setRGB(P.sun[0], P.sun[1], P.sun[2]); else this.sun.color.setRGB(0.6, 0.72, 1.0);
    const hs = grey(P.hemiSky, oc, 1, 1 - W.dark * 0.4, _hemi);
    this.hemi.color.setRGB(hs[0], hs[1], hs[2]);
    this.hemi.groundColor.setRGB(P.hemiG[0], P.hemiG[1], P.hemiG[2]);
    this.hemi.groundColor.r += 0.1 * night; this.hemi.groundColor.g += 0.065 * night; this.hemi.groundColor.b += 0.04 * night;  // city bounce
    this.hemi.intensity = (0.6 + W.cloud * 0.45) * (1 + night * 0.35) * (this.envMapOn === false ? 1.6 : 1);   // no IBL (MIN): more sky fill
    if (camera) {
      // shadow frustum follows the camera, snapped to texels to avoid swim
      const focus = camera.position;
      const t = this.sun.target.position;
      const texel = (this.shadowRange * 2) / this.sun.shadow.mapSize.x;
      t.set(Math.round(focus.x / texel) * texel, 0, Math.round(focus.z / texel) * texel);
      this.sun.position.copy(t).addScaledVector(keyDir, 1200);
      this.sun.target.updateMatrixWorld();
    }

    // ---- fog ----
    const fogCol = _fogCol.setRGB(hor[0] * 0.75 + zen[0] * 0.25, hor[1] * 0.75 + zen[1] * 0.25, hor[2] * 0.75 + zen[2] * 0.25);
    if (night > 0.4) fogCol.lerp(NIGHT_FOG, night * 0.6);
    if (W.ground > 0.003) fogCol.lerp(_tmpCol.setRGB(0.55, 0.58, 0.6).multiplyScalar(1 - night * 0.85), 0.6);
    this.scene.fog.color.copy(fogCol);
    this.scene.fog.density = W.fog / (this.viewDist || 1);
    ENV.uFogColor.value.copy(fogCol);
    FOG.params[0] = 0.0055;
    FOG.params[1] = W.ground;
    FOG.sun[0] = sunDir.x; FOG.sun[1] = sunDir.y; FOG.sun[2] = sunDir.z;
    FOG.sunColor[0] = P.sun[0] * sunUp * W.sun; FOG.sunColor[1] = P.sun[1] * sunUp * W.sun; FOG.sunColor[2] = P.sun[2] * sunUp * W.sun;

    // ---- exposure: open up at night ----
    const targetExp = lerp(0.62, 1.3, night) * (1 + W.dark * 0.2);
    this.renderer.toneMappingExposure = lerp(this.renderer.toneMappingExposure, targetExp, damp(1.5, dt || 1));
    this.scene.environmentIntensity = lerp(1.0, 0.7, night) * (1 - W.dark * 0.3);

    // ---- lightning ----
    this._lightning(dt, camera);

    // ---- sky/rain follow the camera ----
    if (camera) {
      this.sky.position.copy(camera.position);
      const groundY = 0.17;
      this.rain.update(camera, camVel, W.rain, smoothstep(0.002, 0.007, W.ground), groundY);
    }

    // ---- reflection environment refresh ----
    this.envTimer -= dt;
    this.envGround.material.color.setRGB(0.12 * (1 - night) + 0.05 * night, 0.12 * (1 - night) + 0.035 * night, 0.13 * (1 - night) + 0.02 * night);
    this.envCity.material.opacity = 1;
    this.envCity.material.color.setScalar(ENV.uCityLights.value * 1.6);
    if (this.envTimer <= 0) {
      const key = `${Math.round(this.hours * 4)}|${this.weatherKey}|${Math.round(W.cloud * 10)}`;
      if (key !== this.lastEnvKey) this._refreshEnv();
      this.envTimer = 1.5;
    }
  }

  _refreshEnv(force = false) {
    const key = `${Math.round(this.hours * 4)}|${this.weatherKey}|${Math.round(this.cur.cloud * 10)}`;
    if (!force && key === this.lastEnvKey) return;
    this.lastEnvKey = key;
    if (this.envMapOn === false) return;   // MIN preset: no image-based reflections
    const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 400, { size: this.envRes || 128 });
    if (this.envTarget) this.envTarget.dispose();
    this.envTarget = rt;
    this.scene.environment = rt.texture;
  }

  _lightning(dt, camera) {
    const L = this.lightning;
    L.t += dt;
    if (this.cur.lightning > 0.5) {
      L.next -= dt;
      if (L.next <= 0) {
        L.next = 4 + Math.random() * 9;
        L.t = 0;
        const a = Math.random() * Math.PI * 2;
        const dist = 350 + Math.random() * 1300;
        const base = camera ? camera.position : new THREE.Vector3();
        L.pos = new THREE.Vector3(base.x + Math.cos(a) * dist, 0, base.z + Math.sin(a) * dist);
        L.dist = dist;
        this.skyMat.uniforms.uLightningPos.value.set(Math.cos(a) * 0.6, Math.sin(a) * 0.6);
        this._makeBolt(L.pos);
        this.flashLight.position.copy(L.pos).setY(900);
        this.flashLight.target.position.copy(base);
        this.flashLight.target.updateMatrixWorld();
        this.onLightning?.(L.pos, dist);
        const delay = Math.min(5, dist / 343);
        setTimeout(() => this.onThunder?.(dist, 1 - dist / 1800), delay * 1000);
      }
    }
    // multi-pulse flash envelope
    const t = L.t;
    let f = 0;
    if (t < 0.9) f = Math.max(0, Math.sin(t * 40) * Math.exp(-t * 5)) + (t < 0.08 ? 1 : 0) + (t > 0.22 && t < 0.28 ? 0.8 : 0);
    L.flash = Math.min(1.5, f);
    ENV.uLightning.value = L.flash;
    this.flashLight.intensity = L.flash * 4;
    if (L.bolt) {
      L.bolt.visible = t < 0.35 && (t < 0.08 || (t > 0.2 && t < 0.3));
      if (t > 0.5) { this.scene.remove(L.bolt); L.bolt.geometry.dispose(); L.bolt = null; }
    }
  }

  _makeBolt(ground) {
    if (this.lightning.bolt) { this.scene.remove(this.lightning.bolt); this.lightning.bolt.geometry.dispose(); }
    const pts = [];
    const segs = [];
    const walk = (from, to, width, depth) => {
      let p = from.clone();
      const n = 14;
      for (let i = 1; i <= n; i++) {
        const q = from.clone().lerp(to, i / n).add(new THREE.Vector3((Math.random() - 0.5) * 60, 0, (Math.random() - 0.5) * 60).multiplyScalar(1 - i / n + 0.2));
        segs.push([p.clone(), q.clone(), width]);
        if (depth < 2 && Math.random() < 0.18) {
          const br = q.clone().add(new THREE.Vector3((Math.random() - 0.5) * 220, -120 - Math.random() * 160, (Math.random() - 0.5) * 220));
          walk(q, br, width * 0.45, depth + 1);
        }
        p = q;
      }
    };
    walk(ground.clone().setY(950), ground.clone(), 4, 0);
    for (const [a, b, w] of segs) {
      const dir = b.clone().sub(a);
      const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize().multiplyScalar(w);
      pts.push(a.clone().add(side), a.clone().sub(side), b.clone().add(side), a.clone().sub(side), b.clone().sub(side), b.clone().add(side));
      const side2 = new THREE.Vector3(0, 0, 0).crossVectors(dir, side).normalize().multiplyScalar(w);
      pts.push(a.clone().add(side2), a.clone().sub(side2), b.clone().add(side2), a.clone().sub(side2), b.clone().sub(side2), b.clone().add(side2));
    }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = new THREE.Mesh(g, this.boltMat);
    m.frustumCulled = false;
    this.scene.add(m);
    this.lightning.bolt = m;
  }
}

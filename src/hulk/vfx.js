import * as THREE from 'three';
import { refreshInstanceBounds } from '../instanceBounds.js';

// ---------------------------------------------------------------------------
// Hulk-specific effects, all pooled / instanced (a handful of draw calls):
//   * shockwave rings: flat dust rings racing out from impacts,
//   * crack decals: persistent radial cracks on roofs / streets (instanced,
//     capped, the oldest one is recycled),
//   * target marker: discreet green chevron over what the Hulk is going for,
//   * ally marker: small green chevron over the Hulk himself when far.
// Particles (dust, smoke, sparks) go through the shared FX pools.
// ---------------------------------------------------------------------------
const MAX_DECALS = 40;
const MAX_RINGS = 8;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

function crackTexture() {
  const S = 512, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, S, S);
  const C = S / 2;
  // scorched, pulverised ring (soft)
  const grd = g.createRadialGradient(C, C, S * 0.12, C, C, S * 0.5);
  grd.addColorStop(0, 'rgba(20,18,16,0.85)');
  grd.addColorStop(0.35, 'rgba(40,36,32,0.55)');
  grd.addColorStop(1, 'rgba(60,55,50,0)');
  g.fillStyle = grd;
  g.beginPath(); g.arc(C, C, S * 0.5, 0, Math.PI * 2); g.fill();
  // radial fractures that fork as they run out
  g.strokeStyle = 'rgba(8,7,6,0.95)';
  g.lineCap = 'round';
  const branch = (x, y, a, len, w, depth) => {
    let px = x, py = y;
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      a += (Math.random() - 0.5) * 0.6;
      const nx = px + Math.cos(a) * len / steps, ny = py + Math.sin(a) * len / steps;
      g.lineWidth = w * (1 - i / steps * 0.7);
      g.beginPath(); g.moveTo(px, py); g.lineTo(nx, ny); g.stroke();
      px = nx; py = ny;
      if (depth < 2 && Math.random() < 0.25) branch(px, py, a + (Math.random() < 0.5 ? -0.7 : 0.7), len * 0.45, w * 0.6, depth + 1);
    }
  };
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
    const r0 = S * (0.08 + Math.random() * 0.06);
    branch(C + Math.cos(a) * r0, C + Math.sin(a) * r0, a, S * (0.22 + Math.random() * 0.2), 4 + Math.random() * 4, 0);
  }
  // concentric breaks
  for (let k = 0; k < 3; k++) {
    g.lineWidth = 2;
    g.beginPath();
    const r = S * (0.16 + k * 0.08);
    for (let a = 0; a < Math.PI * 2; a += 0.15) {
      const rr = r * (0.9 + Math.random() * 0.2);
      if (Math.random() < 0.35) { g.moveTo(C + Math.cos(a) * rr, C + Math.sin(a) * rr); continue; }
      g.lineTo(C + Math.cos(a) * rr, C + Math.sin(a) * rr);
    }
    g.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function chevronTexture(color) {
  const S = 64, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  g.strokeStyle = color; g.lineWidth = 7; g.lineJoin = 'round';
  g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 4;
  g.beginPath(); g.moveTo(12, 18); g.lineTo(32, 42); g.lineTo(52, 18); g.stroke();
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class HulkVFX {
  constructor(scene, fx) {
    this.scene = scene;
    this.fx = fx;
    // decals
    const dg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const dm = new THREE.MeshStandardMaterial({ map: crackTexture(), transparent: true, depthWrite: false, roughness: 0.95,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.decals = new THREE.InstancedMesh(dg, dm, MAX_DECALS);
    this.decals.count = 0;
    this.decals.receiveShadow = true;
    this.decals.renderOrder = 1;
    scene.add(this.decals);
    this.decalCursor = 0;
    this.decalN = 0;
    // shockwave rings
    const rg = new THREE.RingGeometry(0.82, 1, 48, 1).rotateX(-Math.PI / 2);
    this.rings = [];
    for (let i = 0; i < MAX_RINGS; i++) {
      const m = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xb8a990, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      this.rings.push({ m, t: 1, dur: 1, r: 1 });
    }
    // markers
    const mk = (color, size) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: chevronTexture(color), depthTest: false, depthWrite: false, transparent: true, opacity: 0.85 }));
      s.renderOrder = 999;
      s.visible = false;
      s.userData.size = size;
      scene.add(s);
      return s;
    };
    this.target = mk('#7dff6a', 0.022);
    this.ally = mk('#4fd848', 0.018);
    // ally locator in the HUD layer: a small label under the chevron when he
    // is far, an arrow pinned to the screen edge when he is out of view
    this.tag = null;
    if (typeof document !== 'undefined') {
      const t = document.createElement('div');
      t.id = 'hulkLocator';
      t.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;display:none;font:600 11px/1 system-ui,sans-serif;letter-spacing:.08em;color:#7dff6a;text-shadow:0 0 3px #000,0 0 6px #000;white-space:nowrap;opacity:.85;will-change:transform';
      t.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" style="display:block;margin:0 auto 2px;filter:drop-shadow(0 0 2px #000)"><path d="M9 1 L16 15 L9 11 L2 15 Z" fill="#5cf04a"/></svg><span></span>';
      (document.getElementById('hud') || document.body).appendChild(t);
      this.tag = t;
      this.tagArrow = t.firstChild;
      this.tagText = t.lastChild;
      this.tagLast = '';
    }
  }

  // persistent cracks on a flat surface (roof / street)
  crack(pos, radius) {
    const i = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    this.decalN = Math.min(MAX_DECALS, this.decalN + 1);
    _q.setFromAxisAngle(UP, Math.random() * Math.PI * 2);
    _m.compose(_p.copy(pos).setY(pos.y + 0.06), _q, _s.set(radius * 2, 1, radius * 2));
    this.decals.setMatrixAt(i, _m);
    this.decals.count = this.decalN;
    this.decals.instanceMatrix.needsUpdate = true;
    refreshInstanceBounds(this.decals);
  }

  shockwave(pos, radius, dur = 0.6) {
    const r = this.rings.find((x) => x.t >= x.dur) || this.rings[0];
    r.t = 0; r.dur = dur; r.r = radius;
    r.m.position.copy(pos).setY(pos.y + 0.25);
    r.m.visible = true;
  }

  // the dust that rolls out of a heavy impact (shared smoke pool): a low,
  // fast ring that starts a little out from the feet and thins out quickly,
  // plus a couple of short puffs off to the sides -- never a wall over him
  dustBurst(pos, radius, k = 1) {
    const fx = this.fx;
    const col = _c.setRGB(0.5, 0.46, 0.4);
    const n = Math.round(7 + 7 * k);
    const r0 = Math.min(6, radius * 0.18);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.3;
      const sp = (10 + Math.random() * 10) * (0.6 + k * 0.5);
      _p.set(pos.x + Math.cos(a) * r0, pos.y + 0.3, pos.z + Math.sin(a) * r0);
      fx.smokeSpawn(_p, _s.set(Math.cos(a) * sp, 0.5 + Math.random() * 1.2, Math.sin(a) * sp), col, 0.2, 1.2 + k * 0.8, 1.5 + radius * 0.12, 0.5 + Math.random() * 0.45, 0);
    }
    for (let i = 0; i < 1 + Math.round(k); i++) {
      const a = Math.random() * Math.PI * 2, rr = radius * (0.35 + Math.random() * 0.2);
      _p.set(pos.x + Math.cos(a) * rr, pos.y + 0.5, pos.z + Math.sin(a) * rr);
      fx.smokeSpawn(_p, _s.set(Math.cos(a) * 3, 2 + Math.random() * 2, Math.sin(a) * 3), col, 0.12, 1.5 + k, 2 + k, 0.8 + Math.random() * 0.6, -0.2);
    }
  }

  setTarget(pos, cam) {
    const s = this.target;
    if (!pos) { s.visible = false; return; }
    s.visible = true;
    s.position.copy(pos);
    const d = cam.position.distanceTo(pos);
    const k = Math.max(0.6, d * s.userData.size);
    s.scale.set(k, k, 1);
    s.material.opacity = 0.55 + 0.35 * (0.5 + 0.5 * Math.sin(performance.now() * 0.008));
  }

  // chevron over his head (from mid range), plus the HUD locator: a label
  // with the distance under it when he is small on screen, an edge arrow
  // pointing at him when he is out of view
  setAlly(pos, cam, show) {
    const s = this.ally;
    const d = show ? cam.position.distanceTo(pos) : 0;
    s.visible = !!show && d > 70;
    if (s.visible) {
      s.position.copy(pos);
      const k = d * s.userData.size;
      s.scale.set(k, k, 1);
    }
    const T = this.tag;
    if (!T) return;
    if (!show || d < 90) { if (T.style.display !== 'none') T.style.display = 'none'; return; }
    const W = innerWidth, H = innerHeight;
    _p.copy(pos).applyMatrix4(cam.matrixWorldInverse);
    const behind = _p.z > 0;
    _p.applyMatrix4(cam.projectionMatrix);
    let x = _p.x, y = _p.y;
    if (behind) { x = -x; y = -y; }
    const on = !behind && Math.abs(x) < 0.96 && Math.abs(y) < 0.94;
    let px, py, ang = 0;
    if (on) {
      px = (x * 0.5 + 0.5) * W; py = (0.5 - y * 0.5) * H + 14;
    } else {
      // push the direction out to an inset screen rectangle
      if (behind && Math.abs(x) < 1e-3 && Math.abs(y) < 1e-3) y = -1;
      const m = Math.max(Math.abs(x) / 0.9, Math.abs(y) / 0.82) || 1;
      x /= m; y /= m;
      px = (x * 0.5 + 0.5) * W; py = (0.5 - y * 0.5) * H;
      ang = Math.atan2(x * W, y * H);
    }
    T.style.display = 'block';
    T.style.transform = `translate(${(px - 24).toFixed(1)}px, ${(py - 9).toFixed(1)}px)`;
    T.style.width = '48px'; T.style.textAlign = 'center';
    this.tagArrow.style.visibility = on ? 'hidden' : 'visible';
    this.tagArrow.style.transform = `rotate(${ang.toFixed(2)}rad)`;
    const txt = `HULK ${d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d / 10) * 10 + ' m'}`;
    if (txt !== this.tagLast) { this.tagText.textContent = txt; this.tagLast = txt; }
  }

  update(dt) {
    for (const r of this.rings) {
      if (r.t >= r.dur) continue;
      r.t += dt;
      const u = Math.min(1, r.t / r.dur);
      const s = r.r * (0.15 + 0.85 * (1 - (1 - u) ** 3));
      r.m.scale.set(s, 1 + s * 0.02, s);
      r.m.material.opacity = 0.55 * (1 - u);
      if (u >= 1) r.m.visible = false;
    }
  }

  dispose() {
    this.decals.removeFromParent();
    for (const r of this.rings) r.m.removeFromParent();
    this.target.removeFromParent();
    this.ally.removeFromParent();
    this.tag?.remove();
  }
}

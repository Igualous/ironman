import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildSuit } from './suits.js';
import { heroStance } from './armor/rig.js';
import { t } from './i18n/index.js';

// ---------------------------------------------------------------------------
// ARMOR HALL — the menu's armor picker.
//
// A dark circular vault. The wearer stands on a glowing platform at the centre
// of a ring; the armors stand in glass display pods around that ring, each in
// its own cool back-light. The ring turns (eased) so the chosen pod is always
// dead ahead. Browsing never starts the suit-up: main.js plays the assembly
// bay only after confirm().
//
// Cost control (the target is a Vega-8 iGPU):
//  - suits are the pooled display builds (lodScale 0.4, shared with the tower)
//    and only the SUIT_RANGE pods around the focus hold one; the rest are bare
//    pods, built one suit per frame (nearest first)
//  - three real lights in total, no shadows; the pods' glow is unlit geometry
//  - one geometry / material set shared by every pod (only the glow panels and
//    plates are per pod)
//  - dispose() releases everything this scene owns; pooled suits are detached
//    (never disposed: their CPU buffers are gone after upload, see gpuFree.js)
// ---------------------------------------------------------------------------

const LOD = 0.4;
const STEP = 0.46;        // radians between neighbouring pods
const RING = 5.2;         // radius of the pod ring
const CENTER_Z = 3.0;     // ring / platform centre
const LIFT = 1.15;        // how far the focused pod steps toward the viewer
const SUIT_RANGE = 3;     // pods holding a suit (|steps from focus|)
const POD_RANGE = 4;      // pods drawn at all
const SIL = 0.55;         // locked suits are silhouettes (black against the glow)

const mod = (a, n) => ((a % n) + n) % n;
const ease = (k) => k * k * (3 - 2 * k);

function canvasTex(w, h, draw, { repeat, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(...repeat); }
  return tex;
}

export class ArmorHall {
  constructor({ renderer }) {
    this.renderer = renderer;
    this.items = [];
    this.pods = [];
    this.target = 0;       // focus, in pod steps (float while dragging)
    this.pos = 0;          // eased
    this.focus = -1;
    this.time = 0;
    this.queue = [];
    this.disposables = [];
    this.onFocus = null; this.onConfirm = null; this.onStep = null;
    this.vw = innerWidth; this.vh = innerHeight;
    this._build();
  }

  // ------------------------------------------------------------------ scene
  _own(o) { this.disposables.push(o); return o; }

  _build() {
    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x03060a);
    scene.fog = new THREE.Fog(0x03070c, 15, 40);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const envRT = pm.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.3;
    this._own(envRT); pm.dispose();

    this.camera = new THREE.PerspectiveCamera(46, this.vw / this.vh, 0.1, 80);
    this.camera.position.set(0, 2.6, 7.4);
    this.camera.lookAt(0, 1.3, -3);

    // ---- vault shell: ribbed wall, ceiling ring, floor
    const wallTex = this._own(canvasTex(512, 256, (g, w, h) => {
      g.fillStyle = '#0a1219'; g.fillRect(0, 0, w, h);
      for (let x = 0; x < w; x += 64) {
        g.fillStyle = '#101c27'; g.fillRect(x + 3, 0, 58, h);
        g.fillStyle = '#05090d'; g.fillRect(x, 0, 3, h);
      }
      g.fillStyle = 'rgba(111,227,255,0.22)';
      for (let x = 32; x < w; x += 64) g.fillRect(x - 1, 20, 2, h - 40);
      g.fillStyle = '#05090d'; g.fillRect(0, h * 0.5, w, 3);
    }, { repeat: [10, 1] }));
    const wall = new THREE.Mesh(
      this._own(new THREE.CylinderGeometry(21, 21, 11, 64, 1, true)),
      this._own(new THREE.MeshStandardMaterial({ map: wallTex, metalness: 0.7, roughness: 0.55, side: THREE.BackSide })));
    wall.position.set(0, 5.5, CENTER_Z);
    scene.add(wall);

    const floorMat = this._own(new THREE.MeshStandardMaterial({ color: 0x0a1118, metalness: 0.85, roughness: 0.34 }));
    const floor = new THREE.Mesh(this._own(new THREE.CircleGeometry(21, 64)), floorMat);
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0, CENTER_Z);
    scene.add(floor);

    const glow = (c, o = 1) => this._own(new THREE.MeshBasicMaterial({ color: c, transparent: o < 1, opacity: o, fog: false }));
    const cyan = glow(0x7fdcff), cyanDim = glow(0x2a7fa8, 0.85);
    const ring = (r0, r1, mat, y = 0.006) => {
      const m = new THREE.Mesh(this._own(new THREE.RingGeometry(r0, r1, 96)), mat);
      m.rotation.x = -Math.PI / 2; m.position.set(0, y, CENTER_Z); scene.add(m); return m;
    };
    // the pod track: a lighter annulus with glowing edges
    const track = ring(RING - 1.35, RING + 1.35, this._own(new THREE.MeshStandardMaterial({ color: 0x111d28, metalness: 0.9, roughness: 0.28 })), 0.004);
    track.receiveShadow = false;
    ring(RING - 1.38, RING - 1.32, cyanDim, 0.008);
    ring(RING + 1.32, RING + 1.38, cyanDim, 0.008);
    ring(RING + 5.4, RING + 5.45, cyanDim, 0.008);
    // ceiling halo
    const halo = new THREE.Mesh(this._own(new THREE.TorusGeometry(9.5, 0.07, 8, 96)), glow(0x9fdcff, 0.9));
    halo.rotation.x = Math.PI / 2; halo.position.set(0, 10.2, CENTER_Z); scene.add(halo);
    const halo2 = new THREE.Mesh(halo.geometry, glow(0x9fdcff, 0.5));
    halo2.scale.setScalar(0.62); halo2.rotation.x = Math.PI / 2; halo2.position.set(0, 10.2, CENTER_Z); scene.add(halo2);

    // ---- the wearer's platform at the ring centre
    const plat = this.platform = new THREE.Group();
    plat.position.set(0, 0, CENTER_Z);
    const disc = new THREE.Mesh(this._own(new THREE.CylinderGeometry(2.1, 2.2, 0.16, 64)), this._own(new THREE.MeshStandardMaterial({ color: 0x0d151d, metalness: 0.95, roughness: 0.25 })));
    disc.position.y = 0.08; plat.add(disc);
    const edge = new THREE.Mesh(this._own(new THREE.TorusGeometry(2.08, 0.035, 8, 96)), cyan);
    edge.rotation.x = Math.PI / 2; edge.position.y = 0.165; plat.add(edge);
    const inner = new THREE.Mesh(this._own(new THREE.TorusGeometry(1.35, 0.02, 8, 96)), cyanDim);
    inner.rotation.x = Math.PI / 2; inner.position.y = 0.165; plat.add(inner);
    const ticks = new THREE.Group();
    const tickG = this._own(new THREE.BoxGeometry(0.05, 0.012, 0.28));
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2, m = new THREE.Mesh(tickG, i % 4 === 0 ? cyan : cyanDim);
      m.position.set(Math.sin(a) * 1.72, 0.168, Math.cos(a) * 1.72); m.rotation.y = a; ticks.add(m);
    }
    plat.add(ticks); this.ticks = ticks;
    const padTex = this._own(canvasTex(256, 256, (g, w, h) => {
      const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
      gr.addColorStop(0, 'rgba(180,235,255,0.95)'); gr.addColorStop(0.35, 'rgba(90,190,255,0.35)'); gr.addColorStop(1, 'rgba(40,120,200,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }));
    this.padGlow = new THREE.Mesh(this._own(new THREE.CircleGeometry(2.0, 48)), this._own(new THREE.MeshBasicMaterial({ map: padTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })));
    this.padGlow.rotation.x = -Math.PI / 2; this.padGlow.position.y = 0.172; plat.add(this.padGlow);
    scene.add(plat);

    // ---- lights: hemisphere + one spot on the focused pod + a cool rim
    scene.add(new THREE.HemisphereLight(0x9fb8d0, 0x0a0c10, 0.4));
    const key = this.key = new THREE.SpotLight(0xffe6cc, 330, 20, 0.5, 0.6, 1.6);
    key.position.set(1.6, 6.2, CENTER_Z - RING + LIFT + 3.4);
    key.target.position.set(0, 1.2, CENTER_Z - RING + LIFT);
    scene.add(key, key.target);
    const rim = this.rim = new THREE.DirectionalLight(0x7fc8ff, 1.1);
    rim.position.set(-3, 3, CENTER_Z - RING - 6); rim.target.position.set(0, 1.2, CENTER_Z - RING + LIFT);
    scene.add(rim, rim.target);

    // ---- shared pod parts
    // one draw call for the pod's whole metal frame, one for both glow rings
    const frame = [];
    const put = (g, x, y, z) => { const c = g.clone(); c.translate(x, y, z); frame.push(c); };
    put(new THREE.CylinderGeometry(1.02, 1.1, 0.3, 40), 0, 0.15, 0);
    put(new THREE.CylinderGeometry(1.0, 1.06, 0.16, 40), 0, 2.95, 0);
    put(new THREE.CylinderGeometry(1.05, 1.05, 2.9, 24, 1, true, Math.PI * 0.62, Math.PI * 0.76), 0, 1.62, 0);
    for (const a of [0.34, 0.66, -0.34, -0.66]) put(new THREE.BoxGeometry(0.07, 2.85, 0.07), Math.sin(a * Math.PI) * 0.97, 1.65, Math.cos(a * Math.PI) * 0.97);
    const rings = [];
    for (const y of [0.32, 2.86]) { const c = new THREE.TorusGeometry(0.98, 0.022, 6, 48); c.rotateX(Math.PI / 2); c.translate(0, y, 0); rings.push(c); }
    const P = this.P = {
      frame: this._own(mergeGeometries(frame)), rings: this._own(mergeGeometries(rings)),
      glass: this._own(new THREE.CylinderGeometry(0.95, 0.95, 2.75, 40, 1, true)),
      panel: this._own(new THREE.PlaneGeometry(2.0, 3.0)),
      plate: this._own(new THREE.PlaneGeometry(1.5, 0.375)),
      hit: this._own(new THREE.CylinderGeometry(1.0, 1.0, 3.0, 10)),
      metal: this._own(new THREE.MeshStandardMaterial({ color: 0x0f1923, metalness: 0.95, roughness: 0.3 })),
      shellMat: this._own(new THREE.MeshStandardMaterial({ color: 0x0a1118, metalness: 0.8, roughness: 0.5, side: THREE.DoubleSide })),
      hitMat: this._own(new THREE.MeshBasicMaterial({ visible: false })),
      sil: this._own(new THREE.MeshBasicMaterial({ color: 0x03070b, fog: true })),
      panelTex: this._own(canvasTex(128, 256, (g, w, h) => {
        // vertical beam of cool white light, soft at the edges
        const gr = g.createLinearGradient(0, 0, w, 0);
        gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.28, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(0.72, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, w, h);
        g.globalCompositeOperation = 'destination-in';
        const vg = g.createLinearGradient(0, 0, 0, h);
        vg.addColorStop(0, 'rgba(0,0,0,0.15)'); vg.addColorStop(0.25, 'rgba(0,0,0,0.9)'); vg.addColorStop(0.7, 'rgba(0,0,0,1)'); vg.addColorStop(1, 'rgba(0,0,0,0.35)');
        g.fillStyle = vg; g.fillRect(0, 0, w, h);
      })),
    };
    // a scene-wide rim light on the floor under every pod comes from the pod's own ring
    this._tmp = new THREE.Vector3();
    this._ray = new THREE.Raycaster();
  }

  // ------------------------------------------------------------------ items
  // items: [{ id, name, def?, extra?, unlocked, make?: () => Promise<Object3D> }]
  setItems(items, index = 0) {
    this._clearPods();
    this.items = items;
    const P = this.P, n = items.length;
    items.forEach((it, i) => {
      const g = new THREE.Group();
      const body = new THREE.Group(); g.add(body);   // faces the ring centre
      body.add(new THREE.Mesh(P.frame, P.shellMat));
      const glassMat = new THREE.MeshBasicMaterial({ color: 0xaee4ff, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false, fog: false });
      const glass = new THREE.Mesh(P.glass, glassMat); glass.position.y = 1.68; glass.renderOrder = 3; body.add(glass);
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x6fd8ff, fog: false });
      body.add(new THREE.Mesh(P.rings, ringMat));
      const panelMat = new THREE.MeshBasicMaterial({ map: P.panelTex, color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      const panel = new THREE.Mesh(P.panel, panelMat); panel.position.set(0, 1.7, -0.78); panel.renderOrder = 1; body.add(panel);
      const stage = new THREE.Group(); stage.position.y = 0.3; body.add(stage);   // the armor stands here
      const plateTex = canvasTex(512, 128, (c, w, h) => {
        c.fillStyle = '#071018'; c.fillRect(0, 0, w, h);
        c.strokeStyle = it.unlocked ? '#4fb9e6' : '#6a7480'; c.lineWidth = 3; c.strokeRect(3, 3, w - 6, h - 6);
        c.textAlign = 'center'; c.fillStyle = it.unlocked ? '#e8f8ff' : '#8e99a6';
        c.font = '600 46px Orbitron, "Segoe UI", sans-serif';
        c.fillText(it.name, w / 2, it.unlocked ? 78 : 62);
        if (!it.unlocked) { c.font = '500 26px "Segoe UI", sans-serif'; c.fillStyle = '#ffc857'; c.fillText('🔒 ' + t('LOCKED'), w / 2, 104); }
      });
      const plate = new THREE.Mesh(P.plate, new THREE.MeshBasicMaterial({ map: plateTex, fog: false }));
      plate.position.set(0, 0.2, 1.1); plate.rotation.x = -0.18; body.add(plate);
      const hit = new THREE.Mesh(P.hit, P.hitMat); hit.position.y = 1.5; hit.userData.pod = i; body.add(hit);
      g.visible = false;
      this.scene.add(g);
      this.pods.push({ i, it, g, body, stage, panelMat, glassMat, ringMat, plate, plateTex, suit: null, hit, k: 0, ang: 0 });
    });
    this.target = this.pos = index;
    this.focus = -1;
    this.time = 0;
    this._layout(0);
    this._sync(true);
  }

  _clearPods() {
    for (const p of this.pods) {
      this._detach(p);
      this.scene.remove(p.g);
      p.panelMat.dispose(); p.glassMat.dispose(); p.ringMat.dispose();
      p.plate.material.dispose(); p.plateTex.dispose();
    }
    this.pods = []; this.queue = [];
  }

  get n() { return this.items.length; }
  get index() { return mod(Math.round(this.target), this.n || 1); }
  get current() { return this.items[this.index]; }

  // shortest signed pod distance of item i from a (float) focus position
  _dist(i, from) { const n = this.n; let d = mod(i - from, n); if (d > n / 2) d -= n; return d; }

  // ------------------------------------------------------------------ input
  step(d) { this.target = Math.round(this.target) + d; this.onStep?.(d); }
  goTo(i) { const d = this._dist(i, Math.round(this.target)); if (d) this.step(d); }
  drag(dxSteps) { this.target -= dxSteps; this.dragging = true; }
  release() { if (this.dragging) { this.dragging = false; this.target = Math.round(this.target); } }
  confirm() { this.onConfirm?.(this.index, this.current); }

  // the pod under a screen point -> item index, or -1
  pick(clientX, clientY) {
    const nx = (clientX / this.vw) * 2 - 1, ny = -(clientY / this.vh) * 2 + 1;
    this._ray.setFromCamera({ x: nx, y: ny }, this.camera);
    const hits = this._ray.intersectObjects(this.pods.filter((p) => p.g.visible).map((p) => p.hit), false);
    return hits.length ? hits[0].object.userData.pod : -1;
  }

  resize(w, h) {
    this.vw = w; this.vh = h;
    this.camera.aspect = w / h;
    // the menu column covers the left: slide the picture to the right
    this.camera.setViewOffset(w, h, -w * 0.15, 0, w, h);
    this.camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------------ suits
  _attach(p) {
    const it = p.it;
    if (p.suit || p.pending) return;
    if (it.def) {
      const S = buildSuit(it.def, { lodScale: LOD });
      heroStance(S);
      S.assemble.uAsm.value = 1;
      S.root.rotation.set(0, Math.PI, 0);
      S.root.position.set(0, 0, 0.05);
      p.stage.add(S.root);
      p.suit = { S, root: S.root, mats: null };
      if (!it.unlocked) this._silhouette(p.suit);
    } else if (it.make) {
      p.pending = true;
      it.make().then((root) => {
        p.pending = false;
        if (!this.pods.includes(p) || !root) return;
        root.position.set(0, 0, 0.05); root.rotation.set(0, Math.PI, 0);
        p.stage.add(root);
        p.suit = { S: null, root, own: true, mats: null };
        if (!it.unlocked) this._silhouette(p.suit);
      }).catch(() => { p.pending = false; });
    }
  }

  _silhouette(s) {
    s.mats = [];
    s.root.traverse((o) => {
      if (!o.isMesh) return;
      s.mats.push([o, o.material]);
      o.material = Array.isArray(o.material) ? o.material.map(() => this.P.sil) : this.P.sil;
    });
  }

  _detach(p) {
    const s = p.suit;
    if (!s) return;
    if (s.mats) for (const [o, m] of s.mats) o.material = m;
    s.root.removeFromParent();
    if (s.own) s.root.traverse((o) => { o.geometry?.dispose(); });   // hand-built models are not pooled
    p.suit = null;
  }

  // ------------------------------------------------------------------ frame
  _layout(dt) {
    const n = this.n;
    this.time += dt;
    const tgtIdx = Math.round(this.target);
    for (const p of this.pods) {
      const d = this._dist(p.i, this.pos);
      const k = Math.max(0, 1 - Math.abs(d));
      p.k = ease(k);
      const vis = Math.abs(d) <= POD_RANGE + 0.01 && n > 0;
      p.g.visible = vis;
      if (!vis) continue;
      const a = d * STEP;
      const r = RING - LIFT * p.k;
      p.g.position.set(Math.sin(a) * r, 0, CENTER_Z - Math.cos(a) * r);
      p.g.rotation.y = -a;
      p.g.scale.setScalar(1 + 0.1 * p.k);
      // back-light: dim on the sides, full on the focus; locked pods stay cold
      const lit = p.it.unlocked ? 1 : 0.62;
      const fade = Math.max(0, 1 - Math.max(0, Math.abs(d) - 2.2) / 1.8);
      const b = (0.28 + 0.9 * p.k) * lit * fade;
      p.panelMat.color.setRGB(b * 0.82, b * 0.95, b * 1.05);
      p.glassMat.opacity = 0.05 + 0.07 * p.k;
      p.ringMat.color.setRGB((0.25 + 0.55 * p.k) * (p.it.unlocked ? 0.45 : 0.4) * 1.5, (0.25 + 0.75 * p.k) * 1.1 * (p.it.unlocked ? 1 : 0.55), (0.3 + 0.7 * p.k) * 1.2 * (p.it.unlocked ? 1 : 0.6));
      p.plate.visible = Math.abs(d) < 3.2;
      if (p.suit) p.suit.root.rotation.y = Math.PI + (p.k > 0.01 ? Math.sin(this.time * 0.6 + p.i) * 0.32 * p.k : 0) + (d * 0.12);
      // suits only where they can be seen
      const want = Math.abs(this._dist(p.i, tgtIdx)) <= SUIT_RANGE;
      if (want && !p.suit && !p.pending && !this.queue.includes(p)) this.queue.push(p);
      if (!want && p.suit) this._detach(p);
    }
  }

  // drop queue entries that went out of range and build the nearest missing suit
  _pump() {
    const tgt = Math.round(this.target);
    this.queue = this.queue.filter((p) => !p.suit && Math.abs(this._dist(p.i, tgt)) <= SUIT_RANGE);
    if (!this.queue.length) return;
    this.queue.sort((a, b) => Math.abs(this._dist(a.i, tgt)) - Math.abs(this._dist(b.i, tgt)));
    this._attach(this.queue.shift());
  }

  _sync(force) {
    const idx = this.index;
    if (force || idx !== this.focus) { this.focus = idx; this.onFocus?.(idx, this.items[idx]); }
  }

  // main loop: nothing here allocates
  update(dt) {
    dt = Math.min(dt, 0.05);
    const k = this.dragging ? 1 - Math.exp(-dt * 16) : 1 - Math.exp(-dt * 6.5);
    this.pos += (this.target - this.pos) * k;
    if (Math.abs(this.target - this.pos) < 0.0005) this.pos = this.target;
    this._layout(dt);
    this._pump();
    this._sync(false);
    // idle life: platform scan ticks turn, pad breathes, camera drifts a touch
    this.ticks.rotation.y += dt * 0.25;
    this.padGlow.material.opacity = 0.75 + Math.sin(this.time * 1.6) * 0.15;
    const cx = Math.sin(this.time * 0.17) * 0.35;
    this.camera.position.set(cx, 2.6 + Math.sin(this.time * 0.23) * 0.06, 7.4);
    this.camera.lookAt(cx * 0.4, 1.3, -3);
  }

  // leave the scene empty of suits (they go back to the pool)
  hide() { for (const p of this.pods) this._detach(p); this.queue = []; }

  dispose() {
    this._clearPods();
    for (const o of this.disposables) o.dispose?.();
    this.disposables = [];
    this.scene.traverse((o) => { if (o.material && !o.material._shared) o.material.dispose?.(); });
    this.scene.environment = null;
    this.scene.clear();
  }
}

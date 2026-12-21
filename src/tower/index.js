import * as THREE from 'three';
import { DetailBuilder, linRGB } from '../city/geobuf.js';
import { detailMaterial } from '../city/facade.js';
import { ENV } from '../shared.js';
import { SUITS } from '../suits.js';
import { audio } from '../audio.js';
import { ROOMS, ELEVATOR, CAB, FLOOR_ORDER, GANTRY, OBSTACLES } from './plan.js';
import { setPodBody } from './shell.js';
import { TowerInterior } from './interior.js';

const LOAD_R = 300, UNLOAD_R = 480;     // interior streaming radii (m, horizontal)
const _v = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Stark Tower controller: the permanent glass fronts and signage, interior
// streaming, which room the player is in, automatic doors, the elevators and
// the armory interaction points. The suit-change flow itself (selection
// menu + assembly) lives in main.js, which owns the menus and the bay.
// ---------------------------------------------------------------------------
export class StarkTower {
  constructor({ scene, world, fx, renderer }) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.renderer = renderer;
    const st = world.stark;
    this.cx = st.cx; this.cz = st.cz;
    this.podBodies = st.podBodies || [];
    this.interior = null;
    this.room = null;
    this.cab = null;
    this.busy = false;        // elevator ride in progress
    this.lend = null;         // { key, fill } light setup borrowed by a walk-in shop
    this.near = null;         // current interaction candidate
    this.worn = -1;
    this.unlocked = () => true;
    this.doors = [];
    this._buildFronts();
    this._buildSign();
    this._buildLights();
    this.fade = document.getElementById('towerFade');
  }

  // world position of a tower-local point
  W(x, y, z, out = new THREE.Vector3()) { return out.set(this.cx + x, y, this.cz + z); }

  // ---------------------------------------------------------------- permanent
  _buildFronts() {
    const glass = new THREE.MeshStandardMaterial({ color: 0x9cc6dc, metalness: 0.3, roughness: 0.06, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
    const doorGlass = glass.clone();
    doorGlass.opacity = 0.3;
    const D = new DetailBuilder();
    const steel = [linRGB(0.6, 0.63, 0.67), [0, 0.9, 0.3, 0]];
    const glow = [linRGB(0.6, 0.92, 1), [3, 0, 0.4, 0]];
    this.glass = new THREE.Group();
    for (const key of ['lobby', 'hangar']) {
      const R = ROOMS[key], F = R.front, y0 = R.y0, H = R.y1 - R.y0;
      const zf = F.z;
      const pane = (x0, x1, ya, yb) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, yb - ya), glass);
        this.W((x0 + x1) / 2, (ya + yb) / 2, zf, m.position);
        this.glass.add(m);
      };
      pane(F.x0, F.door[0], y0, R.y1);
      pane(F.door[1], F.x1, y0, R.y1);
      pane(F.door[0], F.door[1], y0 + 3.4, R.y1);
      // mullions + transoms
      for (let x = F.x0; x <= F.x1 + 0.01; x += (F.x1 - F.x0) / 8) D.add('box', this.cx + x, y0 + H / 2, this.cz + zf, 0.16, H, 0.25, ...steel);
      for (const y of [y0 + 3.4, y0 + H * 0.66, R.y1 - 0.1]) D.add('box', this.cx + (F.x0 + F.x1) / 2, y, this.cz + zf, F.x1 - F.x0, 0.14, 0.28, ...steel);
      // door frame with a light bar
      for (const s of [-1, 1]) D.add('box', this.cx + F.door[s < 0 ? 0 : 1], y0 + 1.7, this.cz + zf, 0.22, 3.4, 0.32, ...steel);
      D.add('box', this.cx, y0 + 3.5, this.cz + zf + (F.side === 'south' ? 0.18 : -0.18), F.door[1] - F.door[0], 0.08, 0.08, ...glow);
      // sliding door leaves
      const w = (F.door[1] - F.door[0]) / 2;
      const leaves = [-1, 1].map((s) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, 3.36, 0.06), doorGlass);
        const x = s * w / 2;
        this.W(x, y0 + 1.7, zf + (F.side === 'south' ? -0.12 : 0.12), m.position);
        this.glass.add(m);
        return { m, s, x: m.position.x, w };
      });
      this.doors.push({ key, leaves, open: 0, at: this.W(0, y0 + 1.6, zf), wasOpen: false });
    }
    const frame = new THREE.Mesh(D.build(), detailMaterial());
    frame.receiveShadow = true;
    this.glass.add(frame);
    this.scene.add(this.glass);
  }

  // Vertical STARK lettering on the plaza face: the tower reads from miles away
  _buildSign() {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 1280;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 256, 1280);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 230px "Arial Black", Arial, sans-serif';
    g.shadowColor = '#bfefff'; g.shadowBlur = 18;
    g.fillStyle = '#f2fbff';
    'STARK'.split('').forEach((ch, i) => g.fillText(ch, 128, 128 + i * 256));
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.signMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: true });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 45), this.signMat);
    this.W(9.5, 112, 23.15, sign.position);
    this.scene.add(sign);
    const back = sign.clone();
    back.rotation.y = Math.PI;
    this.W(-9.5, 112, -23.15, back.position);
    this.scene.add(back);
  }

  // Two spot lights light whichever room the player is in. While they are on
  // the suit's own glow light is off, so the scene keeps the exact light
  // counts the menu already compiled shaders for (no hitch on entering).
  _buildLights() {
    this.key = new THREE.SpotLight(0xfff1de, 0, 46, 1.25, 0.85, 1.1);
    this.fill = new THREE.SpotLight(0x9fd8ff, 0, 40, 1.1, 0.9, 1.2);
    for (const l of [this.key, this.fill]) { l.visible = false; this.scene.add(l, l.target); }
  }

  // ---------------------------------------------------------------- queries
  roomAt(p) {
    for (const key of FLOOR_ORDER) {
      const R = ROOMS[key];
      if (p.y < R.y0 - 0.8 || p.y > R.y1) continue;
      const x = p.x - this.cx, z = p.z - this.cz;
      if (x > R.x0 - 0.3 && x < R.x1 + 0.3 && z > R.z0 - 0.3 && z < R.z1 + 0.3) return key;
      const V = R.vest;
      if (V && x > V.x0 && x < V.x1 && z > V.z0 - 0.3 && z < V.z1) return key;
    }
    return null;
  }

  cabAt(p, key = this.roomAt(p)) {
    if (!key) return null;
    const E = ELEVATOR[key];
    const x = p.x - this.cx - E.x, z = p.z - this.cz - E.z;
    return Math.abs(x) < CAB.w / 2 && Math.abs(z) < CAB.d / 2 ? key : null;
  }

  // ---------------------------------------------------------------- streaming
  _load(player) {
    this.interior = new TowerInterior({ cx: this.cx, cz: this.cz, fx: this.fx });
    this.scene.add(this.interior.group);
    this.refreshArmory();
    // compile the new materials under the indoor light set
    try {
      this._rig(true, player);
      // the poll inside compileAsync throws if the materials are disposed meanwhile: hold the unload until it settles
      const pr = this.renderer.compileAsync?.(this.interior.group, this.camera, this.scene);
      if (pr) { this._compiling = true; const done = () => { this._compiling = false; }; pr.then(done, done); }
    } catch { /* compiles on first sight instead */ }
    this._rig(!!this.room, player);
  }

  _unload() {
    this.interior.dispose();
    this.interior = null;
  }

  // armory pods mirror the wardrobe: worn suit out of its pod, locks shown
  setWardrobe(worn, unlocked) {
    this.worn = worn;
    this.unlocked = unlocked;
    this.refreshArmory();
  }

  refreshArmory() {
    this.podBodies.forEach((c, i) => setPodBody(c, i !== this.worn));
    this.interior?.setSuits({ worn: this.worn, unlocked: this.unlocked });
  }

  pods() { return this.interior?.pods || []; }

  podWorld(i, out = new THREE.Vector3()) {
    const p = this.interior?.pods[i];
    return p ? this.W(p.x, ROOMS.hangar.y0, p.z, out) : null;
  }

  // ---------------------------------------------------------------- lights
  _rig(on, player) {
    // outside the tower the pair can be lent to another interior (walk-in shops,
    // src/world/interiors): same light set, so no shader recompiles either way
    const lend = !on && this.lend;
    for (const l of [this.key, this.fill]) l.visible = on || !!lend;
    if (player) player.glowLight.visible = !on && !lend;
    if (lend) {
      for (const [l, L] of [[this.key, lend.key], [this.fill, lend.fill]]) {
        l.position.copy(L.pos); l.target.position.copy(L.target); l.intensity = L.intensity; l.color.copy(L.color); l.angle = L.angle ?? 1.25; l.distance = L.distance ?? 46;
      }
      return;
    }
    if (!on || !this.room) return;
    this.key.color.setHex(0xfff1de); this.fill.color.setHex(0x9fd8ff); this.key.angle = 1.25; this.fill.angle = 1.1; this.key.distance = 46; this.fill.distance = 40;
    const R = ROOMS[this.room];
    const mx = (R.x0 + R.x1) / 2, mz = (R.z0 + R.z1) / 2, top = R.y1 - 0.4;
    const night = ENV.uNight.value;
    if (this.room === 'hangar') {
      this.W(0, top, 1, this.key.position); this.W(0, R.y0, 1, this.key.target.position);
      this.W(0, top - 2, -11, this.fill.position); this.W(0, R.y0 + 1, 8, this.fill.target.position);
      this.key.intensity = 100; this.fill.intensity = 48;
    } else if (this.room === 'lab') {
      this.W(-4, top, 0, this.key.position); this.W(-4, R.y0, 0, this.key.target.position);
      this.W(9, top, -3, this.fill.position); this.W(11, R.y0, -5, this.fill.target.position);
      this.key.intensity = 55; this.fill.intensity = 42;
    } else {
      this.W(mx, top, 6, this.key.position); this.W(mx, R.y0, 6, this.key.target.position);
      this.W(mx, top, -8, this.fill.position); this.W(mx, R.y0, -10, this.fill.target.position);
      this.key.intensity = 44 + night * 16; this.fill.intensity = 28;
    }
    void mz;
  }

  // leaving Free Roam: lights back to the outdoor set
  reset(player) {
    this.room = null;
    this.cab = null;
    this.near = null;
    this._rig(false, player);
    if (player) player.indoors = false;
    audio.towerHum?.(0);
    this._fade(0);
  }

  // ---------------------------------------------------------------- frame
  update(dt, player, camera) {
    this.camera = camera;
    const P = player.position;
    const d = Math.hypot(P.x - this.cx, P.z - this.cz);
    const dc = Math.hypot(camera.position.x - this.cx, camera.position.z - this.cz);
    const near = Math.min(d, dc);
    if (!this.interior && near < LOAD_R) this._load(player);
    else if (this.interior && near > UNLOAD_R && !this._compiling) this._unload();

    const room = player.group.visible ? this.roomAt(P) : null;
    if (room !== this.room) {
      const prev = this.room;
      this.room = room;
      player.indoors = !!room;
      audio.towerHum?.(room ? 1 : 0);
      if (room && !prev) this.onEnter?.(room);
      if (!room && prev) this.onExit?.(prev);
    }
    this._rig(!!room, player);
    this.cab = room ? this.cabAt(P, room) : null;

    // automatic glass doors: open for the suit (walking or flying through)
    for (const D of this.doors) {
      const dist = _v.copy(P).sub(D.at).length();
      const want = !this.busy && dist < 7.5 ? 1 : 0;
      D.open += Math.sign(want - D.open) * Math.min(Math.abs(want - D.open), dt * 2.2);
      const k = D.open * D.open * (3 - 2 * D.open);
      for (const L of D.leaves) L.m.position.x = L.x + L.s * k * (L.w + 0.05);
      if (want && !D.wasOpen) audio.doorSlide?.(D.at, true);
      if (!want && D.wasOpen && D.open > 0.5) audio.doorSlide?.(D.at, false);
      D.wasOpen = !!want;
    }
    this.signMat.color.setScalar(0.85 + ENV.uNight.value * 1.8);

    if (!this.interior) { this.near = null; return; }
    // which rooms need drawing: the one we're in, plus any seen through glass
    const vis = new Set();
    if (room) vis.add(room);
    const camRoom = this.roomAt(camera.position);
    if (camRoom) vis.add(camRoom);
    const cl = camera.position.clone().sub(_v.set(this.cx, 0, this.cz));
    if (cl.y < 60 && cl.z > ROOMS.lobby.z0 && Math.hypot(cl.x, cl.z - 23) < 160) vis.add('lobby');
    if (cl.y > 200 && cl.y < 290 && cl.z < -8 && Math.hypot(cl.x, cl.z + 15) < 170) vis.add('hangar');
    const cabWant = {};
    for (const key of FLOOR_ORDER) {
      const E = ELEVATOR[key];
      cabWant[key] = !this.busy && room === key && Math.hypot(P.x - this.cx - E.x, P.z - this.cz - (E.z + E.face * 1.5)) < 4.2;
    }
    this.interior.update(dt, vis, cabWant);
    this.near = room && !this.busy ? this._interaction(P, room, player) : null;
  }

  _interaction(P, room, player) {
    if (!player.grounded) return null;
    const x = P.x - this.cx, z = P.z - this.cz;
    if (this.cab) return { kind: 'elevator', room };
    if (room === 'lab') return Math.hypot(x, z) < 3.7 ? { kind: 'database' } : null;   // holotable: Stark Database
    if (room !== 'hangar') return null;
    const T = OBSTACLES.hangar.find((o) => o.id === 'terminal');
    if (Math.hypot(x - (T.x0 + T.x1) / 2, z - (T.z0 + T.z1) / 2 + 1.1) < 1.8) return { kind: 'terminal' };
    let best = null, bd = 2.9;
    for (const p of this.interior.pods) {
      if (!p.def) continue;
      const fx = -Math.sin(p.rot), fz = -Math.cos(p.rot);
      // stand in front of the pod
      const dd = Math.hypot(x - (p.x + fx * 1.6), z - (p.z + fz * 1.6));
      if (dd < bd) { bd = dd; best = p; }
    }
    if (best) return { kind: 'pod', pod: best };
    if (Math.hypot(x - GANTRY.x, z - GANTRY.z) < 1.4) return { kind: 'gantry' };
    return null;
  }

  // ---------------------------------------------------------------- elevator
  // Doors close, the cab "rides" behind a short fade, doors open on the new
  // floor. The world keeps simulating throughout.
  async ride(to, player) {
    if (this.busy || !this.room || to === this.room) return;
    const from = this.room;
    this.busy = true;
    const iFrom = FLOOR_ORDER.indexOf(from), iTo = FLOOR_ORDER.indexOf(to);
    const arrow = iTo > iFrom ? '▲' : '▼';
    audio.elevator?.(this.W(ELEVATOR[from].x, ROOMS[from].y0 + 2, ELEVATOR[from].z), 'start');
    this.interior?.setIndicator(from, ROOMS[to].floor, arrow);
    await wait(650);
    this._fade(1, `${arrow} ${ROOMS[to].floor} · ${ROOMS[to].label}`);
    await wait(500);
    // carry the suit to the same spot of the destination cab, facing the doors
    const E0 = ELEVATOR[from], E1 = ELEVATOR[to];
    const lx = P(player).x - this.cx - E0.x, lz = (P(player).z - this.cz - E0.z) * E0.face * E1.face;
    this.W(E1.x + lx, ROOMS[to].y0 + 0.02, E1.z + lz, player.position);
    player.velocity.set(0, 0, 0);
    player.grounded = true;
    player.yaw = E1.face > 0 ? Math.PI : 0;
    player.suit.root.rotation.y = player.yaw;
    player.pitch = 0.12;
    this.room = to;
    this.interior?.setIndicator(to, ROOMS[to].floor, '');
    this.interior?.setIndicator(from, ROOMS[from].floor, '');
    player._updateCamera?.(1);
    await wait(700);
    audio.elevator?.(this.W(E1.x, ROOMS[to].y0 + 2, E1.z), 'ding');
    this._fade(0);
    this.busy = false;
    this.onArrive?.(to);
  }

  _fade(on, label = '') {
    if (!this.fade) return;
    this.fade.classList.toggle('on', !!on);
    if (label) this.fade.querySelector('.lbl').textContent = label;
  }
}

const P = (player) => player.position;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export { ROOMS, FLOOR_ORDER, SUITS };

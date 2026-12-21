import * as THREE from 'three';
import { buildBay, drawPanel, RAIL, PLATFORM_H } from './bay.js';
import { RobotArm } from './robotarm.js';
import { decomposeModules, poseForAssembly, applyPose, seat, STANCE } from './components.js';
import { buildSuit } from '../armor/build.js';
import { handPose, articulate } from '../armor/rig.js';
import { createFlame } from '../fx/thrusters.js';
import { FX } from '../particles.js';
import { makeCharacter } from '../story/actors/human.js';
import { audio } from '../audio.js';

// ---------------------------------------------------------------------------
// SuitUpBay — the cinematic armor assembly that runs in the armor menus.
//
// The armor arrives as six pre-built modules hanging in front of the storage
// bays (two legs, two arms, the torso, the helmet). Each robot arm reaches its
// module, lifts it off the rack, swings it around the wearer and slides it on
// in one motion. The whole build fits in ~7 s at ×1; a teardown in ~1.5 s.
//   0.0  arms to station, ankle supports rise
//   0.5  both legs
//   1.9  torso from behind + both arms, ARC reactor ignites
//   3.8  helmet lowered from above, faceplate seals, eyes on
//   5.5  supports drop, arms retract, thruster puff, hero shot
// Nanotech Marks skip the modules: the surface grows out of the reactor.
// ---------------------------------------------------------------------------

const E = {
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  lin: (t) => t,
  soft: (t) => t * t * (3 - 2 * t),
};
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = v3(0, 1, 0);
const _v = v3();
const FLIP = new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0), Math.PI);

// HUD stages of the build
export const STAGES = [
  { key: 'prep', label: 'PREPARATION', steps: ['Arms to station', 'Ankle supports'] },
  { key: 'legs', label: 'LEGS', steps: ['Leg modules'] },
  { key: 'torso', label: 'TORSO & ARMS', steps: ['Chest & back module', 'Arm modules', 'ARC reactor'] },
  { key: 'helmet', label: 'HELMET', steps: ['Helmet', 'Faceplate', 'HUD link'] },
  { key: 'final', label: 'FINALIZATION', steps: ['Release supports', 'Thruster test'] },
];

// per-Mark character: tempo scales every motion (1 = the 7 s build)
const PROFILES = {
  mk3: { tempo: 1.0, note: 'Automated assembly · round ARC reactor', twist: Math.PI / 2 },
  mk6: { tempo: 1.0, note: 'Triangular reactor · Mark VI plate geometry', twist: (Math.PI * 2) / 3 },
  mk7: { tempo: 0.85, note: 'Rapid deployment · integrated ordnance', twist: Math.PI / 2 },
  mk42: { tempo: 0.9, note: 'Segmented prehensile modules', twist: Math.PI / 2, segmented: true },
  mk50: { tempo: 1.0, note: 'Nanotech · nanite flow from the reactor', nano: true },
  mk85: { tempo: 0.95, note: 'Refined nanotech · surface forms from the core', nano: true },
  mk2: { tempo: 1.0, note: 'Prototype plating · spot-welded seams', twist: Math.PI / 2, weld: true },
  warmachine: { tempo: 1.1, note: 'Heavy plating · ordnance platform', twist: Math.PI / 2, heavy: true },
  hulkbuster: { tempo: 1.15, note: 'Heavy-lift modules · reinforced bulkheads', twist: Math.PI / 2, heavy: true },
  stealth: { tempo: 0.9, note: 'Low-signature plates · silent actuators', twist: Math.PI / 2 },
};

// where each module hangs while it waits (in front of its storage bay)
const STORE = {
  'leg:left': [-2.35, 0.95], 'arm:left': [-2.35, 0.05],
  'leg:right': [2.35, 0.95], 'arm:right': [2.35, 0.05],
  torso: [0.45, 2.45], helmet: [-0.45, 2.45],
};

export class SuitUpBay {
  constructor({ renderer, onUi = () => {} }) {
    this.B = buildBay(renderer);
    this.scene = this.B.scene;
    this.camera = this.B.camera;
    this.fx = new FX(this.scene);
    this.fx.setMaxLights?.(3);
    this.onUi = onUi;
    this.time = 0; this.timeScale = 1;
    this.tweens = []; this.timers = [];
    this.run = 0;
    this.state = 'idle';
    this.suitCache = new Map();

    // ---------------- arms ----------------
    const A = this.arms = {
      lowL: new RobotArm({ name: 'lowL', pedestal: 0.32, L1: 1.2, L2: 1.15, Lg: 0.26 }),
      lowR: new RobotArm({ name: 'lowR', pedestal: 0.32, L1: 1.2, L2: 1.15, Lg: 0.26 }),
      latL: new RobotArm({ name: 'latL', pedestal: 0.8, L1: 1.35, L2: 1.3, Lg: 0.26 }),
      latR: new RobotArm({ name: 'latR', pedestal: 0.8, L1: 1.35, L2: 1.3, Lg: 0.26 }),
      overL: new RobotArm({ name: 'overL', mount: 'ceiling', pedestal: 0.3, L1: 1.3, L2: 1.25, Lg: 0.28, w: 0.14 }),
      overR: new RobotArm({ name: 'overR', mount: 'ceiling', pedestal: 0.3, L1: 1.3, L2: 1.25, Lg: 0.28, w: 0.14 }),
      auxL: new RobotArm({ name: 'auxL', pedestal: 0.5, L1: 0.85, L2: 0.8, Lg: 0.3, w: 0.11, kind: 'tool', accent: false }),
      auxR: new RobotArm({ name: 'auxR', pedestal: 0.5, L1: 0.85, L2: 0.8, Lg: 0.3, w: 0.11, kind: 'tool', accent: false }),
    };
    const place = { lowL: [-1.3, 0.95], lowR: [1.3, 0.95], latL: [-1.85, -0.25], latR: [1.85, -0.25], auxL: [-1.55, 0.35], auxR: [1.55, 0.35] };
    for (const [k, [x, z]] of Object.entries(place)) { A[k].root.position.set(x, 0, z); A[k].root.rotation.y = Math.atan2(-x, -z); }
    this.trolley = { overL: { az: -2.3 }, overR: { az: 2.3 } };
    for (const a of Object.values(A)) { this.scene.add(a.root); a.park(1); }
    this._placeTrolleys();
    this.scene.updateMatrixWorld(true);
    for (const a of Object.values(A)) { a.update(0, 0); a.homeTip = a.tipWorld(); }

    // ---------------- wearer ----------------
    this.tony = makeCharacter('tonyCasual');
    this.tony.pose = 'suitup';
    this.tony.suitStance = { arm: STANCE.arm, leg: STANCE.leg, elbow: STANCE.elbow };
    this.tony.heading = 0;
    this.tony.position.set(0, PLATFORM_H, 0);
    this.scene.add(this.tony.root);
    this.tonyRegions = this._mapTony(this.tony);

    // ankle support clamps (floor hatches)
    this.B.mkLift('footL', -0.13, 0, 0.12);
    this.B.mkLift('footR', 0.13, 0, 0.12);

    this.cam = new CameraRig(this.camera);
    this.cam.set('idle', this._shot('establish'), 0);
    this.reactorLight = new THREE.PointLight(0x9fdcff, 0, 2.5, 2);
    this.scene.add(this.reactorLight);
    this.beams = [];
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.012, 1, 6, 1, true), new THREE.MeshBasicMaterial({ color: 0x8fe3ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false }));
      b.visible = false;
      this.scene.add(b);
      this.beams.push(b);
    }
    this.comps = [];
    this._ui({ state: 'idle' });
    this._drawPanels();
  }

  // ======================================================== public API
  get busy() { return this.state === 'assembling' || this.state === 'disassembling'; }

  setSpeed(s) { this.timeScale = s; this._ui({}); }

  // select a Mark: tear down what's on, assemble the new one
  async select(def) {
    audio.init?.();
    const tok = this._newRun();
    if (this.comps.some((c) => c.state !== 'rack')) {
      this.state = 'disassembling';
      this._ui({ state: this.state });
      await this._disassemble(tok);
      if (tok !== this.run) return;
    }
    this._unload();
    this._load(def);
    this.state = 'assembling';
    this._ui({ state: this.state });
    await this._assemble(tok);
  }

  replay() { if (this.def?.id) this.select(this.def); }

  // finish immediately with the armor fully installed
  skip() {
    if (!this.S) return;
    this._newRun();
    for (const c of this.comps) { c.state = 'seated'; seat(c); this._show(c, true); }
    this._tonyAll(false);
    this.S.assemble.uAsm.value = 1;
    this._setGlow(1, true);
    this.reactorLight.intensity = 0.6;
    this._faceHinge(0);
    for (const L of Object.values(this.B.lifts)) { L.y = -0.4; L.open = 0; }
    for (const a of Object.values(this.arms)) { a.park(1); a.grip = 0; a.light = 'off'; }
    for (const b of this.beams) b.visible = false;
    this.S.root.position.y = PLATFORM_H;
    this._done();
    this.cam.set('hero', this._shot('hero'), 0.6);
  }

  // a model without modules (the cave-built Mark I): shown as-is
  showStatic(obj, name) {
    this._newRun();
    this._unload();
    for (const a of Object.values(this.arms)) { a.park(1); a.grip = 0; a.light = 'idle'; }
    for (const L of Object.values(this.B.lifts)) { L.y = -0.4; L.open = 0; }
    this._spawnCanisters(false);
    this.tony.root.visible = false;
    obj.position.set(0, PLATFORM_H, 0);
    obj.rotation.set(0, 0, 0);
    this.scene.add(obj);
    this.staticObj = obj;
    this.def = { name, stats: {} };
    this.state = 'done';
    this.stage = 0; this.step = 0;
    this._ui({ state: 'static', label: `${name} — HAND-BUILT, NO AUTOMATED ASSEMBLY` });
    this._drawPanels();
    this.cam.set('hero', this._shot('hero'), 1);
    this.cam.done();
  }

  orbit(dx, dy) { this.cam.user(dx, dy); }
  zoom(d) { this.cam.zoom(d); }
  cycleView() { this.cam.cycle(this._shot.bind(this)); }

  // ======================================================== loading
  _load(def) {
    this.def = def;
    this.prof = PROFILES[def.id] || PROFILES.mk3;
    let S = this.suitCache.get(def.id);
    if (!S) {
      S = buildSuit(def, { unmerged: true });
      // eyes get their own emissive so they light last
      S.eyeMat = S.mats.glow.clone();
      S.head.traverse((o) => { if (o.isMesh && o.material === S.mats.glow) o.material = S.eyeMat; });
      this.suitCache.set(def.id, S);
    }
    S.root.traverse((o) => { const r = o.userData.rest; if (r) { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); } o.visible = true; });
    S.root.position.set(0, PLATFORM_H, 0);
    S.root.rotation.set(0, 0, 0);
    poseForAssembly(S);
    this._handsOpen(S);
    this.S = S;
    this.scene.add(S.root);
    this.comps = decomposeModules(S);
    this.sc = def.stats.scale;
    this.tony.root.scale.setScalar(Math.min(1.25, 0.97 * this.sc));
    this.tony.root.visible = true;
    this._tonyAll(true);
    // floor hatches under the feet
    for (const [k, side] of [['footL', 'left'], ['footR', 'right']]) {
      const p = S.legs[side].ankle.getWorldPosition(v3());
      this.B.lifts[k].group.position.set(p.x, PLATFORM_H, p.z);
    }
    for (const L of Object.values(this.B.lifts)) { L.y = -0.4; L.open = 0; }
    // modules hang in front of their bays, turned toward the platform
    for (const c of this.comps) {
      c.state = 'rack';
      const st = STORE[c.key] || STORE.helmet;
      c.storeP = v3(st[0] * Math.max(1, this.sc * 0.95), c.restPos.y, st[1]);
      c.storeQ = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(c.storeP.x, c.storeP.z)).multiply(c.restQuat);
      c.pose.p.copy(c.storeP); c.pose.q.copy(c.storeQ);
      if (c.kind !== 'faceplate') applyPose(c);
    }
    S.assemble.uAsm.value = 1;
    this._spawnCanisters(!!this.prof.nano);
    for (const c of this.comps) this._show(c, !this.prof.nano);
    this._setGlow(0, true);
    this.reactorLight.intensity = 0;
    this._faceHinge(1);
    this.stage = 0; this.step = 0;
    this.installed = 0;
    this.total = this.comps.filter((c) => !c.parentComp).length;
    this._drawPanels();
  }

  _unload() {
    if (this.staticObj) { this.staticObj.removeFromParent(); this.staticObj = null; }
    if (!this.S) return;
    this.S.root.removeFromParent();
    this.S = null; this.comps = [];
  }

  // ======================================================== assembly (~7 s)
  async _assemble(tok) {
    const live = () => tok === this.run;
    const T = this.prof.tempo;
    const C = (k) => this.comps.find((c) => c.key === k);
    this.B.setMode('run');
    audio.bayHum?.(1);
    // ---- prep ----
    this._stage('prep', 0);
    this.cam.set('establish', this._shot('establish'), 0.4);
    audio.shutter?.(v3(-3, 1.4, 0.6), 0.5); audio.shutter?.(v3(3, 1.4, 0.6), 0.5); audio.shutter?.(v3(0, 1.4, 3.3), 0.5);
    const ready = Object.values(this.arms).map((a) => this._armTo(a, this._readyTip(a), 0.35 * T));
    ready.push(this._trolleyTo('overL', -1.2, 0.35 * T), this._trolleyTo('overR', 0.4, 0.35 * T));
    this._stage('prep', 1);
    ready.push(this._supports(true, 0.35 * T));
    await Promise.all(ready); if (!live()) return;

    if (this.prof.nano) { await this._nanoAssemble(tok); return; }

    // ---- legs ----
    this._stage('legs', 0);
    this.cam.set('legs', this._shot('legsSide'), 0.6);
    await Promise.all([this._install(C('leg:left'), tok), this._install(C('leg:right'), tok)]); if (!live()) return;
    // ---- torso + arms ----
    this._stage('torso', 0);
    this.cam.set('torso', this._shot('front'), 0.7);
    const torsoJob = this._install(C('torso'), tok);
    await this.sleep(0.25 * T); if (!live()) return;
    this._stage('torso', 1);
    await Promise.all([torsoJob, this._install(C('arm:left'), tok), this._install(C('arm:right'), tok)]); if (!live()) return;
    this._stage('torso', 2);
    await this._ignite(tok); if (!live()) return;
    // ---- helmet ----
    this._stage('helmet', 0);
    await this._helmetIn(C('helmet'), tok); if (!live()) return;
    // ---- final ----
    await this._finalize(tok);
  }

  // one module: reach → grip → lift off the rack → swing around → slide on → lock
  async _install(c, tok) {
    if (!c) return;
    const live = () => tok === this.run;
    const T = this.prof.tempo;
    const arm = this.arms[c.owner];
    const p0 = c.pose.p.clone(), q0 = c.pose.q.clone();
    arm.light = 'move';
    audio.armMotor?.(arm.tipWorld(), 0.3 * T, this.prof.heavy);
    if (arm.mount === 'ceiling') {
      await Promise.all([this._trolleyTo(arm.name, this._azFor(arm.name, p0), 0.3 * T), this._armTo(arm, this._tipFor(arm, p0, c), 0.3 * T)]);
    } else await this._armTo(arm, this._tipFor(arm, p0, c), 0.3 * T);
    if (!live()) return;
    audio.gripClamp?.(p0);
    await this.tween(0.08 * T, (k) => { arm.grip = k; }); if (!live()) return;
    arm.light = 'carry'; c.state = 'moving';
    // swing to the line-up point beside the wearer, then slide straight on
    const pre = this._preSocket(c);
    audio.armMotor?.(p0, 0.6 * T, this.prof.heavy);
    const az = arm.mount === 'ceiling' ? [this.trolley[arm.name].az, this._azFor(arm.name, pre)] : null;
    await this._moveComp(c, arm, p0, q0, pre, c.restQuat, 0.6 * T, E.inOut, { arc: true, lift: 0.18 * this.sc, az }); if (!live()) return;
    audio.hydraulic?.(pre, 0.6);
    this._tonyHide(c);
    await this._moveComp(c, arm, pre, c.restQuat, c.restPos, c.restQuat, 0.25 * T, E.out, { segmented: this.prof.segmented }); if (!live()) return;
    this._lock(c, arm);
    await this.tween(0.08 * T, (k) => { arm.grip = 1 - k; }); if (!live()) return;
    arm.light = 'move';
    const tip = arm.tipWorld();
    this._armTo(arm, tip.clone().addScaledVector(_v.copy(tip).sub(arm.shoulderWorld()).normalize(), -0.3), 0.3 * T).then(() => { arm.light = 'idle'; });
  }

  async _ignite(tok) {
    const live = () => tok === this.run;
    const rp = this.S.reactor.getWorldPosition(v3());
    audio.reactorIgnite?.(rp);
    this.reactorLight.position.copy(rp).addScaledVector(this._fwd(), 0.15);
    this.cam.shake = 0.25;
    await this.tween(0.45, (k) => {
      // stutter, catch, then a clean rise
      const g = k < 0.4 ? (Math.random() < 0.5 ? 0.15 : 0.6) * k * 2.5 : 0.6 + (k - 0.4) / 0.6 * 0.4;
      this._setGlow(g, false);
      this.reactorLight.intensity = g * 1.2;
    }); if (!live()) return;
    this.fx.flash?.(rp, new THREE.Color(0.7, 0.9, 1), 0.08, 0.25);
    this.fx.burst(rp, 24, { speed: 3, color: new THREE.Color(0.6, 0.9, 1), size: 1.0, lifetime: 0.5 });
    this._setGlow(1, false);
    this.reactorLight.intensity = 0.6;
  }

  // helmet: lifted over the head, lowered on, faceplate seals, eyes light
  async _helmetIn(c, tok) {
    if (!c) return;
    const live = () => tok === this.run;
    const T = this.prof.tempo, sc = this.sc;
    const arm = this.arms[c.owner];
    const p0 = c.pose.p.clone(), q0 = c.pose.q.clone();
    this.cam.set('helmet', this._shot('helmet'), 0.7);
    arm.light = 'move';
    await Promise.all([this._trolleyTo(arm.name, this._azFor(arm.name, p0), 0.3 * T), this._armTo(arm, this._tipFor(arm, p0, c), 0.3 * T)]); if (!live()) return;
    audio.gripClamp?.(p0);
    await this.tween(0.08 * T, (k) => { arm.grip = k; }); if (!live()) return;
    arm.light = 'carry'; c.state = 'moving';
    const above = c.restPos.clone().add(v3(0, 0.32 * sc, 0)).addScaledVector(this._fwd(), 0.05 * sc);
    audio.armMotor?.(p0, 0.6 * T);
    await this._moveComp(c, arm, p0, q0, above, c.restQuat, 0.6 * T, E.inOut, { arc: true, lift: 0.2, az: [this.trolley[arm.name].az, this._azFor(arm.name, above)] }); if (!live()) return;
    await this._moveComp(c, arm, above, c.restQuat, c.restPos, c.restQuat, 0.35 * T, E.out); if (!live()) return;
    this._lock(c, arm);
    await this.tween(0.08 * T, (k) => { arm.grip = 1 - k; }); if (!live()) return;
    arm.light = 'idle';
    this._armTo(arm, this._readyTip(arm), 0.35 * T);
    // faceplate
    if (c.face) {
      this._stage('helmet', 1);
      audio.helmetSeal?.(this.S.head.getWorldPosition(v3()));
      await this.tween(0.25 * T, (k) => this._faceHinge(1 - k), E.out); if (!live()) return;
      c.face.state = 'seated'; seat(c.face);
      this._tonyHide(c.face);
      this.cam.shake = 0.35;
    }
    this._stage('helmet', 2);
    await this.tween(0.25, (k) => { this.S.eyeMat.emissiveIntensity = (k < 0.5 ? (Math.random() < 0.5 ? 0.3 : 2) : 4.2) * k; }); if (!live()) return;
    this.S.eyeMat.emissiveIntensity = 4.2;
    audio.hudOn?.();
  }

  async _finalize(tok) {
    const live = () => tok === this.run;
    const S = this.S, T = this.prof.tempo;
    this._stage('final', 0);
    this.cam.set('final', this._shot('hero'), 0.9);
    this._tonyAll(false);
    this.tony.root.visible = false;
    const back = Object.values(this.arms).map((a) => this._armTo(a, a.homeTip, 0.5 * T, true));
    back.push(this._supports(false, 0.45 * T));
    await Promise.all(back); if (!live()) return;
    for (const a of Object.values(this.arms)) a.light = 'off';
    // thruster puff: a hand-width lift off the platform
    this._stage('final', 1);
    const flames = [S.legs.left.sole, S.legs.right.sole, S.arms.left.palm, S.arms.right.palm].map((p) => { const f = createFlame(new THREE.Color(this.def.glow)); p.add(f.mesh); return f; });
    audio.thrusterTest?.(S.root.getWorldPosition(v3()).add(v3(0, 0.2, 0)), 0.55);
    handPose(S.arms.left, 'open', 1); handPose(S.arms.right, 'open', 1);
    await this.tween(0.55 * T, (k) => {
      const th = Math.sin(k * Math.PI);
      flames.forEach((f, i) => f.set(th * (i < 2 ? 0.55 : 0.3), i < 2 ? 0.085 : 0.06, i < 2 ? 1.15 : 0.7));
      S.root.position.y = PLATFORM_H + th * 0.07 * this.sc;
      this._setGlow(1 + th * 0.5, true);
      if (Math.random() < 0.5) this.fx.spawn(v3((Math.random() - 0.5) * 0.4, PLATFORM_H + 0.02, (Math.random() - 0.5) * 0.4), v3((Math.random() - 0.5) * 3, 0.3, (Math.random() - 0.5) * 3), new THREE.Color(0.5, 0.6, 0.7), 1.5, 0.6, 0.9);
    });
    for (const f of flames) f.mesh.removeFromParent();
    S.root.position.y = PLATFORM_H;
    this._setGlow(1, true);
    if (!live()) return;
    audio.plateSeat?.(S.root.getWorldPosition(v3()), true);
    this._handsRelaxed(S);
    this._done();
  }

  _done() {
    this.state = 'done';
    this.B.setMode('done');
    audio.bayHum?.(0.4);
    this.stage = STAGES.length - 1; this.step = STAGES[this.stage].steps.length;
    this.installed = this.total;
    this._ui({ state: 'done', progress: 1, label: `${this.def.name} — ONLINE` });
    this._drawPanels();
    this.cam.done();
  }

  // ======================================================== nanotech (~4 s)
  async _nanoAssemble(tok) {
    const live = () => tok === this.run;
    const S = this.S;
    this._stage('torso', 2);
    this.cam.set('nano', this._shot('orbitClose'), 0.7);
    const center = S.reactor.getWorldPosition(v3());
    S.assemble.uAsmCenter.value.copy(center);
    S.assemble.uAsm.value = 0.03;
    for (const c of this.comps) { c.state = 'seated'; seat(c); this._show(c, true); }
    this._faceHinge(0);
    this._setGlow(1, false);
    this.reactorLight.position.copy(center).addScaledVector(this._fwd(), 0.15);
    this.reactorLight.intensity = 0.6;
    const pts = [];
    S.root.traverse((o) => {
      if (!o.isMesh || Math.random() < 0.4) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < 6; i++) pts.push(v3().fromBufferAttribute(pos, Math.floor(Math.random() * pos.count)).applyMatrix4(o.matrixWorld));
    });
    const radius = S.assemble.uAsmRadius.value;
    const regions = Object.entries(this.tonyRegions).map(([k, ms]) => {
      const b = new THREE.Box3(); for (const m of ms) b.expandByObject(m);
      return { k, d: b.getCenter(v3()).distanceTo(center), hidden: false };
    });
    audio.reactorBoot?.(1);
    audio.reactorIgnite?.(center);
    const fieldArms = [this.arms.auxL, this.arms.auxR, this.arms.latL, this.arms.latR];
    await this.tween(2.8 * this.prof.tempo, (k) => {
      S.assemble.uAsm.value = Math.max(0.03, k);
      const front = k * radius;
      for (const r of regions) if (!r.hidden && front > r.d + 0.05) { r.hidden = true; this._tonyShow(r.k, false); }
      for (let i = 0; i < 26; i++) {
        const p = pts[(Math.random() * pts.length) | 0];
        if (Math.abs(p.distanceTo(center) - front) > 0.07) continue;
        this.fx.spawn(p.clone(), v3((Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3), new THREE.Color(0.55, 0.85, 1), 0.9, 0.35, 0.9);
      }
      fieldArms.forEach((a, i) => {
        const p = pts[(i * 977 + Math.floor(k * 40)) % pts.length];
        a.reach(_v.copy(a.tipWorld()).lerp(p.clone().add(p.clone().sub(center).setY(0).normalize().multiplyScalar(0.45)), 0.1));
        this._beam(i, a.tipWorld(), p, 0.6);
      });
      const st = k < 0.3 ? ['legs', 0] : k < 0.75 ? ['torso', 1] : ['helmet', 0];
      if (this.stage !== STAGES.findIndex((s) => s.key === st[0])) this._stage(...st);
      this.installed = Math.floor(k * this.total);
    }, E.inOut); if (!live()) return;
    for (const b of this.beams) b.visible = false;
    S.assemble.uAsm.value = 1;
    this._stage('helmet', 2);
    this.S.eyeMat.emissiveIntensity = 4.2;
    audio.hudOn?.();
    await this._finalize(tok);
  }

  // ======================================================== teardown (~1.5 s)
  async _disassemble(tok) {
    const live = () => tok === this.run;
    const S = this.S;
    this.B.setMode('run');
    this.cam.set('strip', this._shot('front'), 0.5);
    for (const a of Object.values(this.arms)) if (a.light === 'off') a.light = 'idle';
    this.S.eyeMat.emissiveIntensity = 0;
    this._setGlow(0, true);
    this.reactorLight.intensity = 0;
    this.tony.root.visible = true;
    this._tonyAll(true);
    // joints may have moved (hands, head): re-read the seated transforms
    S.root.updateMatrixWorld(true);
    for (const c of this.comps) if (c.state === 'seated') applyPose(c, true);
    if (this.prof.nano) {
      S.assemble.uAsmCenter.value.copy(S.reactor.getWorldPosition(v3()));
      audio.reactorBoot?.(0.6);
      await this.tween(0.8, (k) => { S.assemble.uAsm.value = Math.max(0.03, 1 - k); }); if (!live()) return;
      for (const c of this.comps) { c.state = 'rack'; this._show(c, false); }
      S.assemble.uAsm.value = 1;
      return;
    }
    audio.helmetSeal?.(S.head.getWorldPosition(v3()));
    await this.tween(0.15, (k) => this._faceHinge(k)); if (!live()) return;
    // every module slides off and flies back to its rack at once
    await Promise.all(this.comps.filter((c) => !c.parentComp && c.state !== 'rack').map((c) => this._remove(c, tok))); if (!live()) return;
    this._supports(false, 0.25);
  }

  async _remove(c, tok) {
    const live = () => tok === this.run;
    const arm = this.arms[c.owner];
    const pre = c.kind === 'helmet' ? c.restPos.clone().add(v3(0, 0.3 * this.sc, 0)) : this._preSocket(c);
    audio.lockBolt?.(c.restPos);
    c.state = 'moving';
    await this._moveComp(c, null, c.restPos, c.restQuat, pre, c.restQuat, 0.18, E.soft); if (!live()) return;
    await this._moveComp(c, null, pre, c.restQuat, c.storeP, c.storeQ, 0.45, E.inOut, { arc: true, lift: 0.15 }); if (!live()) return;
    c.state = 'rack';
    audio.plateSeat?.(c.storeP, false);
    if (arm) { arm.light = 'idle'; arm.grip = 0; }
  }

  // ======================================================== mechanics helpers
  _newRun() {
    this.run++;
    this.tweens = []; this.timers = [];
    this.cam.release();
    return this.run;
  }
  sleep(s) { return new Promise((res) => this.timers.push({ t: this.time + s, res })); }
  tween(dur, fn, ease = E.lin) {
    return new Promise((res) => this.tweens.push({ t0: this.time, dur: Math.max(1e-3, dur), fn, ease, res }));
  }

  // grip point on a module: a little short of its centre, toward the arm
  _tipFor(arm, p, c) {
    const s = arm.shoulderWorld(v3());
    const d = p.clone().sub(s).normalize();
    return p.clone().addScaledVector(d, -(c ? Math.min(0.16, c.radius * 0.3) * (this.sc || 1) : 0));
  }
  _readyTip(a) {
    const s = a.shoulderWorld(v3());
    const toC = v3(0, 1.0 * (this.sc || 1), 0).sub(s).setY(0).normalize();
    if (a.mount === 'ceiling') return s.clone().addScaledVector(toC, 0.7).add(v3(0, -1.2, 0));
    if (a.kind === 'tool') return s.clone().addScaledVector(toC, 0.6).add(v3(0, 0.35, 0));
    return s.clone().addScaledVector(toC, 0.75).add(v3(0, 0.45, 0));
  }
  // line-up point: limbs come in from the side, the torso from behind
  _preSocket(c) {
    const sc = this.sc || 1;
    if (c.key === 'torso') return c.restPos.clone().add(v3(0, 0.05, 0.55 * sc));
    if (c.side === 'left' || c.side === 'right') return c.restPos.clone().add(v3((c.side === 'left' ? -1 : 1) * 0.42 * sc, 0.06, 0));
    return c.restPos.clone().addScaledVector(c.outward, 0.4 * sc);
  }
  _azFor(name, p) {
    let az = Math.atan2(p.x, p.z);
    if (Math.hypot(p.x, p.z) < 0.35) az = name === 'overL' ? -2.6 : 2.6;
    return name === 'overL' ? THREE.MathUtils.clamp(az > 0 ? (az > Math.PI / 2 ? -Math.PI + 0.15 : -0.15) : az, -Math.PI + 0.15, -0.15)
      : THREE.MathUtils.clamp(az < 0 ? (az < -Math.PI / 2 ? Math.PI - 0.15 : 0.15) : az, 0.15, Math.PI - 0.15);
  }
  _fwd() { return v3(0, 0, -1); }

  // path around the wearer (cylindrical about the platform axis)
  _arc(a, b, k, lift = 0) {
    const ra = Math.hypot(a.x, a.z), rb = Math.hypot(b.x, b.z);
    const out = v3();
    if (ra < 0.2 || rb < 0.2) return out.lerpVectors(a, b, k).add(v3(0, lift * Math.sin(k * Math.PI), 0));
    const ta = Math.atan2(a.x, a.z), tb = Math.atan2(b.x, b.z);
    let dt = tb - ta; while (dt > Math.PI) dt -= Math.PI * 2; while (dt < -Math.PI) dt += Math.PI * 2;
    const th = ta + dt * k;
    let r = THREE.MathUtils.lerp(ra, rb, k);
    const minR = 0.62 * (this.sc || 1);
    if (r < minR) r += (minR - r) * Math.sin(k * Math.PI);
    return out.set(Math.sin(th) * r, THREE.MathUtils.lerp(a.y, b.y, k) + lift * Math.sin(k * Math.PI), Math.cos(th) * r);
  }

  async _moveComp(c, arm, pA, qA, pB, qB, dur, ease, { arc = false, lift = 0, az = null, segmented = false } = {}) {
    await this.tween(dur, (k) => {
      if (az && arm) { this.trolley[arm.name].az = THREE.MathUtils.lerp(az[0], az[1], k); this._placeTrolleys(); }
      c.pose.p.copy(arc ? this._arc(pA, pB, k, lift) : _v.lerpVectors(pA, pB, k));
      c.pose.q.slerpQuaternions(qA, qB, k);
      applyPose(c);
      if (segmented && k < 1) this._segmentSpread(c, 1 - k);
      if (c.face) this._syncFace();
      if (arm) arm.reach(this._tipFor(arm, c.pose.p, c));
    }, ease);
  }

  // Mark XLII: the plates of a module fan out and close in on the way in
  _segmentSpread(c, k) {
    c.meshes.forEach((r, i) => {
      const kk = THREE.MathUtils.clamp(k * 1.6 - ((i % 5) * 0.2 + 0.2) * 0.4, 0, 1);
      if (kk <= 0) return;
      r.m.geometry.computeBoundingSphere();
      _v.copy(r.m.geometry.boundingSphere.center).applyMatrix4(r.m.matrix).sub(r.m.position).normalize();
      r.m.position.addScaledVector(_v.lengthSq() > 0 ? _v : UP, kk * 0.05);
    });
  }

  async _armTo(arm, target, dur, park = false) {
    if (park) {
      const a0 = { ...arm.angles };
      const P = arm.mount === 'floor' ? [0.25, 2.3, 0.9] : [0.35, 2.2, 0.8];
      await this.tween(dur, (k) => arm.setAngles(a0.yaw * (1 - k), THREE.MathUtils.lerp(a0.a1, P[0], k), THREE.MathUtils.lerp(a0.a2, P[1], k), THREE.MathUtils.lerp(a0.a3, P[2], k)), E.inOut);
      return;
    }
    const from = arm.tipWorld();
    if (from.distanceTo(target) < 0.01) return;
    await this.tween(dur, (k) => arm.reach(this._arc(from, target, k, 0.12)), E.inOut);
  }

  async _trolleyTo(name, az, dur) {
    const T = this.trolley[name];
    const a0 = T.az;
    if (Math.abs(az - a0) < 0.02) return;
    audio.railRun?.(this.arms[name].root.position.clone(), dur);
    await this.tween(dur, (k) => { T.az = THREE.MathUtils.lerp(a0, az, k); this._placeTrolleys(); }, E.inOut);
  }
  _placeTrolleys() {
    for (const [name, T] of Object.entries(this.trolley)) {
      const r = this.arms[name].root;
      r.position.set(Math.sin(T.az) * RAIL.r, RAIL.y, Math.cos(T.az) * RAIL.r);
      r.quaternion.setFromAxisAngle(UP, T.az + Math.PI).multiply(FLIP);
    }
  }

  async _supports(up, dur) {
    const lifts = [this.B.lifts.footL, this.B.lifts.footR];
    audio.hydraulic?.(v3(0, 0.2, 0), 0.9);
    const y0 = lifts[0].y;
    await this.tween(dur, (k) => lifts.forEach((L) => {
      L.open = up ? Math.min(1, k * 2) : Math.min(1, 2 - k * 2);
      L.y = THREE.MathUtils.lerp(y0, up ? 0.06 : -0.4, E.soft(k));
    }));
  }

  // ------------------------------------------------------------ seating
  _lock(c, arm) {
    c.state = 'seated';
    seat(c);
    if (c.face) this._syncFace();
    const p = c.restPos;
    audio.plateSeat?.(p, this.prof.heavy);
    audio.lockBolt?.(p);
    if (arm) { arm.flash = 1; arm.light = 'lock'; }
    this.fx.flash?.(p, new THREE.Color(0.8, 0.95, 1), 0.02, 0.08);
    this.fx.burst(p, this.prof.weld ? 16 : 8, { speed: this.prof.weld ? 5 : 2.5, color: this.prof.weld ? new THREE.Color(1, 0.7, 0.3) : new THREE.Color(0.7, 0.9, 1), size: 0.8, lifetime: 0.35, gravity: this.prof.weld ? 9 : 0 });
    this._tonyHide(c);
    this.installed++;
    this._ui({ comp: c.label });
    this._drawPanels();
    this._checkAt(c);
  }

  // an aux arm touches the seam right after a lock (weld / torque check)
  _checkAt(c) {
    const aux = c.restPos.x < 0 || c.side === 'left' ? this.arms.auxL : this.arms.auxR;
    if (aux.busy || c.kind === 'helmet') return;
    aux.busy = true;
    const tok = this.run;
    const target = c.restPos.clone().addScaledVector(c.key === 'torso' ? this._fwd() : c.outward, 0.12 * this.sc);
    (async () => {
      aux.light = 'move';
      await this._armTo(aux, target, 0.22);
      if (tok !== this.run) { aux.busy = false; return; }
      aux.light = 'carry';
      audio.weld?.(target, 0.25);
      for (let i = 0; i < 6; i++) this.fx.spawn(target.clone(), v3((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2), this.prof.weld ? new THREE.Color(1, 0.75, 0.35) : new THREE.Color(0.6, 0.9, 1), 0.6, 0.3, 0.95, 6);
      this._beam(3, aux.tipWorld(), target, 0.9);
      await this.sleep(0.2);
      this.beams[3].visible = false;
      if (tok === this.run) await this._armTo(aux, this._readyTip(aux), 0.22);
      aux.light = 'idle';
      aux.busy = false;
    })();
  }

  _show(c, on) { for (const r of c.meshes) r.m.visible = on; }

  // faceplate hinge: 1 = open (flipped up), 0 = closed; rides the helmet
  _faceHinge(open) { this.faceOpen = open; this._syncFace(); }
  _syncFace() {
    const face = this.comps.find((c) => c.kind === 'faceplate');
    if (!face) return;
    const helm = face.parentComp;
    const hq = this.S.head.getWorldQuaternion(new THREE.Quaternion());
    const right = v3(1, 0, 0).applyQuaternion(hq);
    const pivot = this.S.head.getWorldPosition(v3()).add(v3(0, 0.17 * this.sc, 0.02 * this.sc).applyQuaternion(hq));
    const R = new THREE.Quaternion().setFromAxisAngle(right, -1.75 * (this.faceOpen || 0));
    const p = face.restPos.clone().sub(pivot).applyQuaternion(R).add(pivot);
    const q = R.clone().multiply(face.restQuat);
    const Dh = new THREE.Matrix4().compose(helm.pose.p, helm.pose.q, v3(1, 1, 1)).multiply(helm.restInv);
    const M = new THREE.Matrix4().compose(p, q, v3(1, 1, 1)).premultiply(Dh);
    M.decompose(face.pose.p, face.pose.q, _v);
    applyPose(face);
  }

  _setGlow(k, all) {
    const S = this.S;
    S.mats.glow.emissiveIntensity = 4.2 * k;
    S.mats.glowSoft.emissiveIntensity = 1.6 * k;
    S.mats.glow.color.setHex(this.def.glow).multiplyScalar(0.2 + 0.8 * Math.min(1, k));
    if (all) S.eyeMat.emissiveIntensity = 4.2 * k;
  }

  _handsOpen(S = this.S) { for (const A of [S.arms.left, S.arms.right]) if (A.fingers) handPose(A, 'open', 1); }
  _handsRelaxed(S = this.S) { for (const A of [S.arms.left, S.arms.right]) if (A.fingers) handPose(A, 'relaxed', 1); articulate(S); }

  _spawnCanisters(on) {
    if (!this.canisters) {
      this.canisters = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: 0x111418, metalness: 0.9, roughness: 0.25, emissive: 0x2a8fd0, emissiveIntensity: 0.9 });
      const glass = new THREE.MeshStandardMaterial({ color: 0x9fe3ff, emissive: 0x4fb8ff, emissiveIntensity: 1.6, transparent: true, opacity: 0.55 });
      for (const s of this.B.slots) {
        if (s.shelf % 2) continue;
        const g = new THREE.Group();
        g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.04, 16), mat));
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.22, 16), glass);
        tube.position.y = 0.13;
        g.add(tube);
        g.position.copy(s.pos);
        this.canisters.add(g);
      }
      this.scene.add(this.canisters);
    }
    this.canisters.visible = on;
  }

  // ------------------------------------------------------------ wearer
  _mapTony(T) {
    const reg = {};
    const add = (k, m) => (reg[k] ||= []).push(m);
    const under = (o, root) => { for (let p = o; p; p = p.parent) if (p === root) return true; return false; };
    T.root.traverse((m) => {
      if (!m.isMesh) return;
      for (const key of ['left', 'right']) {
        if (under(m, T.arms[key].wrist)) return add(`hand:${key}`, m);
        if (under(m, T.arms[key].shoulder)) return add(`arm:${key}`, m);
        if (under(m, T.legs[key].hip)) return add(`leg:${key}`, m);
      }
      if (under(m, T.j.neck)) return add('head', m);
      if (m.parent === T.j.hips) return add('pelvis', m);
      add('torso', m);
    });
    return reg;
  }
  _tonyHide(c) { for (const r of c.tony || []) this._tonyShow(r, false); }
  _tonyShow(k, on) { for (const m of this.tonyRegions[k] || []) m.visible = on; }
  _tonyAll(on) { for (const k of Object.keys(this.tonyRegions)) this._tonyShow(k, on); }

  // ------------------------------------------------------------ UI / panels
  _stage(key, step) {
    this.stage = STAGES.findIndex((s) => s.key === key);
    this.step = step;
    this._ui({});
    this._drawPanels();
  }
  _ui(extra) {
    const st = STAGES[this.stage || 0];
    this.onUi({
      state: this.state,
      suit: this.def?.name || '',
      stage: this.stage || 0, stages: STAGES.length,
      stageLabel: st.label, stepLabel: st.steps[Math.min(this.step || 0, st.steps.length - 1)],
      progress: this.total ? Math.min(1, this.installed / this.total) : 0,
      speed: this.timeScale,
      ...extra,
    });
  }
  _drawPanels() {
    const B = this.B, d = this.def;
    if (d) {
      const st = d.stats || {};
      drawPanel(B.panelInfo, {
        title: d.name, sub: this.prof?.note || '',
        lines: [
          `TOP SPEED   ${st.boostSpeed ? Math.round(st.boostSpeed * 3.6) + ' km/h' : 'N/A'}`,
          `ARMOR       ${st.maxHealth ?? '—'}`,
          `FIREPOWER   x${st.damage ?? '—'}`,
          `REACTOR     ${st.maxEnergy ?? '—'}`,
          `MODULES     ${Math.min(this.total || 0, this.installed || 0)}/${this.total || 0}`,
        ],
        progress: this.total ? Math.min(1, this.installed / this.total) : 0,
      });
      const s = STAGES[this.stage || 0];
      drawPanel(B.panelSteps, {
        title: `STAGE ${(this.stage || 0) + 1}/${STAGES.length}`, sub: s.label,
        lines: s.steps, active: this.step ?? 0,
        progress: (this.stage || 0) / (STAGES.length - 1),
      });
    } else {
      drawPanel(B.panelInfo, { title: 'ASSEMBLY BAY', sub: 'Select an armor', lines: ['Platform ready', 'Arms parked', 'Storage sealed'] });
      drawPanel(B.panelSteps, { title: 'STANDBY', sub: 'Awaiting selection', lines: STAGES.map((s) => s.label), active: -1 });
    }
  }

  _beam(i, a, b, op) {
    const m = this.beams[i];
    m.visible = true;
    m.position.lerpVectors(a, b, 0.5);
    m.quaternion.setFromUnitVectors(UP, _v.copy(b).sub(a).normalize());
    m.scale.set(1, a.distanceTo(b), 1);
    m.material.opacity = op * (0.6 + Math.random() * 0.4);
  }

  // ------------------------------------------------------------ cameras
  // every shot stays in the open front arc (-Z) of the bay
  _shot(name) {
    const sc = () => this.sc || 1;
    const P = (x, y, z) => v3(x, y, z);
    switch (name) {
      case 'establish': return (t) => ({ pos: P(-4.6 + t * 0.12, 3.6 - t * 0.08, -7.2 + t * 0.2), look: P(0, 1.1 * sc(), 0.3), fov: 40 });
      case 'top': return (t) => ({ pos: P(1.3 + Math.sin(t * 0.2) * 0.4, 5.6, -2.6), look: P(0, 0.9, 0.4), fov: 52 });
      case 'legsSide': return (t) => ({ pos: P(2.5 - t * 0.03, 0.95, -3.5 + t * 0.02), look: P(0, 0.62 * sc(), 0), fov: 38 });
      case 'front': return (t) => ({ pos: P(0.6, 1.5 * sc(), -4.3 + t * 0.04), look: P(0, 1.2 * sc(), 0), fov: 34 });
      case 'reactor': return (t) => ({ pos: P(0.45, 1.45 * sc(), -2.5 + t * 0.04), look: P(0, 1.36 * sc(), 0), fov: 28 });
      case 'armsWide': return (t) => ({ pos: P(-0.6 + t * 0.05, 1.7 * sc(), -4.4), look: P(0, 1.35 * sc(), 0), fov: 44 });
      case 'hands': return () => ({ pos: P(1.3, 1.3 * sc(), -2.7), look: P(0.4 * sc(), 0.95 * sc(), 0), fov: 32 });
      case 'helmetShow': return (t) => ({ pos: P(0.8, 1.8 * sc(), -2.8 + t * 0.05), look: P(0, 1.7 * sc(), -0.3), fov: 30 });
      case 'helmet': return (t) => ({ pos: P(0.45, 1.85 * sc(), -2.5 + t * 0.03), look: P(0, 1.68 * sc(), 0), fov: 28 });
      case 'final': return (t) => { const a = Math.PI + 0.9 - t * 0.12; return { pos: P(Math.sin(a) * 3.8, 1.5 * sc(), Math.cos(a) * 3.8), look: P(0, 1.1 * sc(), 0), fov: 34 }; };
      case 'orbitClose': return (t) => { const a = Math.PI + 0.6 - t * 0.12; return { pos: P(Math.sin(a) * 2.6, 1.4 * sc(), Math.cos(a) * 2.6), look: P(0, 1.1 * sc(), 0), fov: 34 }; };
      case 'hero': return (t) => ({ pos: P(1.1 - Math.min(t, 20) * 0.02, 0.85 * sc(), -4.2 + Math.min(t, 20) * 0.02), look: P(0, 1.1 * sc(), 0), fov: 34 });
      default: return () => ({ pos: P(0, 1.6, -4), look: P(0, 1.1, 0), fov: 36 });
    }
  }

  // ======================================================== frame
  update(dt) {
    const sdt = dt * this.timeScale;
    this.time += sdt;
    for (const tw of [...this.tweens]) {
      const raw = THREE.MathUtils.clamp((this.time - tw.t0) / tw.dur, 0, 1);
      tw.fn(tw.ease(raw), raw);
      if (raw >= 1) { this.tweens.splice(this.tweens.indexOf(tw), 1); tw.res(); }
    }
    for (const tm of [...this.timers]) if (this.time >= tm.t) { this.timers.splice(this.timers.indexOf(tm), 1); tm.res(); }
    this._placeTrolleys();
    for (const a of Object.values(this.arms)) a.update(sdt, this.time);
    if (this.tony.root.visible) this.tony.update(sdt);
    this.B.update(sdt, this.time);
    this.fx.update(sdt, this.camera);
    this.cam.update(dt);
    audio.updateListener?.(this.camera);
  }

  resize(w, h) { this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
}

// ---------------------------------------------------------------------------
// Camera rig: eased blends between shot functions, a little shake, a film
// offset that keeps the subject on the right of the menu, free orbit when done.
class CameraRig {
  constructor(camera) {
    this.c = camera;
    this.from = null; this.shot = null; this.k = 1; this.dur = 1; this.t = 0;
    this.free = false; this.orb = { yaw: Math.PI + 0.35, pitch: 0.12, dist: 3.8 };
    this.shake = 0;
    this.look = v3(0, 1.1, 0);
    this.views = ['hero', 'front', 'final', 'top', 'helmet'];
    this.vi = 0;
  }
  set(name, fn, dur = 1.4) {
    if (this.name === name) return;
    this.name = name;
    this.from = { pos: this.c.position.clone(), look: this.look.clone(), fov: this.c.fov };
    this.shot = fn; this.t = 0; this.k = dur <= 0 ? 1 : 0; this.dur = Math.max(0.01, dur);
    this.stay = false;
  }
  release() { this.free = false; this.stay = false; this.hold = 0; }
  done() { this.stay = true; }
  user(dx, dy) {
    if (!this.free) {
      // start the orbit from wherever the camera is
      const p = this.c.position.clone().sub(this.look);
      this.orb.dist = p.length(); this.orb.yaw = Math.atan2(p.x, p.z); this.orb.pitch = Math.asin(THREE.MathUtils.clamp(p.y / this.orb.dist, -1, 1));
      this.free = true;
    }
    this.hold = 4;
    this.orb.yaw -= dx * 0.006;
    this.orb.pitch = THREE.MathUtils.clamp(this.orb.pitch + dy * 0.004, -0.15, 1.1);
  }
  zoom(d) { this.orb.dist = THREE.MathUtils.clamp(this.orb.dist * (1 + d * 0.001), 1.6, 7); if (!this.free) this.user(0, 0); }
  cycle(shotOf) { this.vi = (this.vi + 1) % this.views.length; this.set(`view${this.vi}`, shotOf(this.views[this.vi]), 1.2); }
  update(dt) {
    const c = this.c;
    // a user orbit during the sequence hands back to the director after a pause
    if (this.free && !this.stay && (this.hold -= dt) <= 0) {
      this.free = false;
      this.from = { pos: c.position.clone(), look: this.look.clone(), fov: c.fov };
      this.k = 0; this.dur = 1.4;
    }
    if (this.free) {
      const o = this.orb;
      const tgt = v3(Math.sin(o.yaw) * Math.cos(o.pitch), Math.sin(o.pitch), Math.cos(o.yaw) * Math.cos(o.pitch)).multiplyScalar(o.dist).add(this.look);
      // stay inside the bay
      tgt.y = Math.max(0.3, tgt.y);
      c.position.lerp(tgt, Math.min(1, dt * 8));
      c.lookAt(this.look);
    } else if (this.shot) {
      this.t += dt;
      const s = this.shot(this.t);
      if (this.k < 1) this.k = Math.min(1, this.k + dt / this.dur);
      const e = this.k * this.k * (3 - 2 * this.k);
      const f = this.from || s;
      c.position.lerpVectors(f.pos, s.pos, e);
      this.look.lerpVectors(f.look, s.look, e);
      c.fov = THREE.MathUtils.lerp(f.fov, s.fov, e);
      c.lookAt(this.look);
    }
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 1.5);
      c.position.add(v3((Math.random() - 0.5), (Math.random() - 0.5), 0).multiplyScalar(this.shake * 0.012));
    }
    // subject on the right of the menu column
    c.filmOffset = -(this.offset ?? 7);
    c.updateProjectionMatrix();
  }
}

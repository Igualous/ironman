import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildCave } from '../env/cave.js';
import { dressWorkshop } from '../env/workshop.js';
import { makeCharacter } from '../actors/human.js';
import { buildMark1, setMark1Stages, MK1_STAGES } from '../actors/mark1.js';
import { WalkerController } from '../ctl/walker.js';
import { easeOut } from '../sched.js';

// ---------------------------------------------------------------------------
// MISSION 3 — FORGING THE MARK I
// The player builds the armor stage by stage on the rack, each stage a
// different hands-on task, and watches it grow:
//   1 frame      pick the right components          (selection)
//   2 legs       seat the leg plates                (timing)
//   3 arms       weld the seams                     (hold-to-weld on 3D points)
//   4 chest      hammer the rivets                  (rhythm rings)
//   5 power      wire + install the arc reactor     (wiring puzzle) + cutscene
//   6 helmet     shape the hot helmet               (strike the glowing spots)
//   7 thrusters  calibrate fuel pressure            (balance needle) + fit jets
//   8 tests      systems check                      (prompted inputs)
// Mistakes make noise; the captors' attention meter fails the mission at 100.
// ---------------------------------------------------------------------------
const STAGE_INFO = [
  { title: 'SUPPORT FRAME', desc: 'Pick the three components strong enough to carry 40 kg of iron per limb.' },
  { title: 'LEGS', desc: 'Seat each leg plate while the hoist swings it over the joint. Click or press SPACE in the green window.' },
  { title: 'ARMS', desc: 'Weld the arm seams: hold the left mouse button on each glowing seam point until it fuses.' },
  { title: 'CHEST', desc: 'Rivet the chest plates: click as each closing ring meets its rivet.' },
  { title: 'POWER SYSTEM', desc: 'Wire the miniature arc reactor: drag each terminal to the coil of the same colour.' },
  { title: 'HELMET', desc: 'Shape the hot helmet shell: strike each glowing spot before it cools.' },
  { title: 'PROPULSION', desc: 'Hold the fuel pressure in the green band with A / D while the jets are fitted.' },
  { title: 'SYSTEMS TEST', desc: 'Run the motion check: press each key as it lights up.' },
];

export default class ForgeMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'power', 'helmet'];
    this.summary = 'The Mark I stands finished in the dark. Tomorrow, they come for the missile.';
    this.attention = 0;
    this.mouse = { x: 0, y: 0, down: false, click: false };
    this.camOrbit = { a: 0.5, h: 1.6, r: 3.4, ta: 0.5, th: 1.6, tr: 3.4, look: new THREE.Vector3() };
  }

  async build() {
    buildCave(this, {});
    await this.yield();
    this.W = dressWorkshop(this, {});
    this.mk = buildMark1();
    this.mk.root.position.copy(this.W.rackPos).setY(0.02);
    this.mk.root.rotation.y = 0;
    this.add(this.mk.root);
    setMark1Stages(this.mk, -1);
    this.tony = this.actor(makeCharacter('tonyCaptive'), 'tony');
    this.yinsen = this.actor(makeCharacter('yinsen'), 'yinsen');
    this.raza = this.actor(makeCharacter('raza'), 'raza');
    this.raza.position.set(0, 0, -38);
    this.guards = [0, 1].map((i) => {
      const g = this.actor(makeCharacter('insurgent'), i === 0 ? 'guard' : null);
      g.giveRifle(); g.state = 'hold';
      g.position.set(i ? 0.9 : -0.9, 0, -9.5); g.heading = Math.PI;
      return g;
    });
    this.hum = this.sound('cave');
    // pointer for the bench minigames (cursor stays free here)
    const el = this.renderer.domElement;
    this._mm = (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; };
    this._md = (e) => { if (e.button === 0) { this.mouse.down = true; this.mouse.click = true; } };
    this._mu = (e) => { if (e.button === 0) this.mouse.down = false; };
    el.addEventListener('mousemove', this._mm);
    el.addEventListener('mousedown', this._md);
    window.addEventListener('mouseup', this._mu);
  }

  dispose() {
    const el = this.renderer.domElement;
    el.removeEventListener('mousemove', this._mm);
    el.removeEventListener('mousedown', this._md);
    window.removeEventListener('mouseup', this._mu);
    super.dispose();
  }

  tick(dt) {
    this.hum.set(0.25, 160);
    if (this.building && !this.cine.active) {
      const o = this.camOrbit;
      o.a += (o.ta - o.a) * Math.min(1, dt * 2.5);
      o.h += (o.th - o.h) * Math.min(1, dt * 2.5);
      o.r += (o.tr - o.r) * Math.min(1, dt * 2.5);
      const c = this.W.rackPos;
      this.camera.position.set(c.x + Math.sin(o.a) * o.r, o.h, c.z - Math.cos(o.a) * o.r);
      this.camera.lookAt(c.x, o.lookY ?? 1.3, c.z);
      if (this.camera.fov !== 50) { this.camera.fov = 50; this.camera.updateProjectionMatrix(); }
      // drag with right mouse / A,D to orbit
      if (this.input.down('KeyQ')) o.ta += dt * 1.2;
      if (this.input.down('KeyE')) o.ta -= dt * 1.2;
      this.attention = Math.max(0, this.attention - dt * 1.2);
      this.ui.meter('att', 'CAPTORS\' ATTENTION', this.attention / 100, this.attention > 60 ? '#ff5340' : '#ffb648', null, this.attention > 75);
      if (this.attention >= 100) this.fail('The noise drew Raza\'s men. They found the armor before it was finished. Fewer mistakes — every failed step makes noise.');
    }
    this.mouse.click = false;
  }

  noise(n = 18, why = '') {
    this.attention = Math.min(100, this.attention + n);
    this.sfx.error();
    if (why) this.ui.toast(why);
    if (this.attention > 55 && !this._shout) {
      this._shout = true;
      this.bark('guard', 'What is that noise? Keep it down in there!', { priority: true });
      setTimeout(() => { this._shout = false; }, 9000);
    }
  }

  // reveal a stage with sparks and a settle-in animation
  async revealStage(i) {
    // stage 8 (systems test) adds no new parts: the finished suit just powers up
    const idx = Math.min(i, MK1_STAGES.length - 1);
    setMark1Stages(this.mk, idx);
    const meshes = i < MK1_STAGES.length ? this.mk.stages[MK1_STAGES[i]] : [];
    for (const m of meshes) m.scale.setScalar(0.001);
    const c = this.W.rackPos.clone().setY(1.3);
    for (let k = 0; k < 4; k++) this.fx.sparks(c.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.3) * 1.6, (Math.random() - 0.5) * 0.6)), new THREE.Color(1, 0.7, 0.3));
    this.audio.clank?.(1);
    this.sfx.hammer();
    await this.tween(0.9, (t) => { for (const m of meshes) m.scale.setScalar(0.6 + 0.4 * t); }, easeOut);
    for (const m of meshes) m.scale.setScalar(1);
    this.sfx.success();
  }

  _stagePanel(i, inner = '') {
    const s = STAGE_INFO[i];
    return this.ui.gameOpen(`<div class="gt">FABRICATION · STAGE ${i + 1}/8</div><div class="gh">${s.title}</div><div class="gd">${s.desc}</div>${inner}`);
  }
  _panelAt(el, left, top) { el.style.left = left; el.style.top = top; }

  async run(cp) {
    this.music.play('somber');
    const T = this.tony, Y = this.yinsen;
    const startStage = cp === 'helmet' ? 5 : cp === 'power' ? 4 : 0;
    // place the crew at the rack
    T.position.set(-0.2, 0, 4.0); Y.position.set(-3.0, 0, 4.0);
    T.face(this.W.rackPos); Y.face(this.W.rackPos);
    T.state = 'work'; Y.state = 'work';
    if (startStage > 0) {
      setMark1Stages(this.mk, startStage - 1);
      if (startStage > 4) { T.reactorLight.color.set(0xbfefff); T.reactorLight.intensity = 0.7; this.W.battery.visible = false; }
    }
    if (cp === 'start') {
      await this.cutscene(async () => {
        this.ui.setFade(1);
        this.cine.cut(new THREE.Vector3(1.5, 2.8, 0), this.W.rackPos.clone().setY(1.2), 45);
        await this.fadeIn(1.5);
        this.cine.move({ to: new THREE.Vector3(0.4, 1.9, 2.0), look: this.W.rackPos.clone().setY(1.4), dur: 6, fov: 40 });
        await this.say([
          { who: 'tony', text: 'From the bones out. Frame, legs, arms, chest. Then the heart.' },
        ]);
      });
    } else {
      this.ui.setFade(1);
      this.fadeIn(1);
    }
    this.building = true;
    this.story.setWantsLock(false);
    this.ui.toast('Q / E ORBIT THE RACK');

    const stages = [
      () => this._frame(), () => this._legs(), () => this._arms(), () => this._chest(),
      () => this._power(), () => this._helmet(), () => this._thrusters(), () => this._tests(),
    ];
    for (let i = startStage; i < 8; i++) {
      this.objective(`Stage ${i + 1}/8 — ${STAGE_INFO[i].title}`);
      await stages[i]();
      this.ui.gameClose();
      await this.revealStage(i);
      this.objectiveDone();
      if (i === 2) await this._razaVisit();
      if (i === 4) this.checkpoint('helmet');
      if (i === 3) this.checkpoint('power');
      await this.wait(0.6);
    }
    this.building = false;
    this.ui.meter('att', '', null);
    // finale: the suit stands
    await this.cutscene(async () => {
      this.music.play('heroic');
      const c = this.W.rackPos;
      this.cine.cut(new THREE.Vector3(c.x + 0.2, 0.4, c.z - 2.6), c.clone().setY(1.6), 30);
      this.mk.reactorLight.intensity = 0;
      await this.tween(2, (t) => { this.mk.reactorLight.intensity = t * 4; });
      this.cine.move({ to: new THREE.Vector3(c.x + 1.8, 1.4, c.z - 3.2), look: c.clone().setY(1.5), dur: 6, fov: 38 });
      await this.say([
        { who: 'yinsen', text: 'It is... formidable.' },
        { who: 'tony', text: 'It\'s ugly. Heavy, loud, and ugly. I love it.' },
        { who: 'yinsen', text: 'It needs time to power up. Minutes, not seconds.' },
        { who: 'tony', text: 'Then we\'ll need someone to buy us minutes.' },
      ]);
      await this.fadeOut(2);
    });
  }

  // ---------------- 1 frame: component selection ----------------
  async _frame() {
    const parts = [
      { n: 'Steel pipe', d: 'Schedule-40, from the plumbing', ok: true }, { n: 'Copper coil', d: 'Soft, conducts well', ok: false },
      { n: 'Rebar struts', d: 'Ribbed, welds clean', ok: true }, { n: 'Rifle stocks', d: 'Wood, splinters', ok: false },
      { n: 'Leather harness', d: 'Truck seat straps', ok: true }, { n: 'Ration tins', d: 'Thin tin plate', ok: false },
    ];
    const el = this._stagePanel(0, `<div class="parts">${parts.map((p, i) => `<div class="part" data-i="${i}">${p.n}<small>${p.d}</small></div>`).join('')}</div><div class="pips">0/3</div>`);
    this._panelAt(el, '440px', '26px');
    let got = 0;
    this.camOrbit.ta = 0.6; this.camOrbit.th = 1.8;
    await new Promise((res) => {
      el.querySelectorAll('.part').forEach((d) => d.addEventListener('click', () => {
        const p = parts[+d.dataset.i];
        if (d.classList.contains('ok')) return;
        if (p.ok) { d.classList.add('ok'); got++; this.sfx.hammer(); el.querySelector('.pips').textContent = `${got}/3`; if (got === 3) res(); }
        else { d.classList.add('bad'); setTimeout(() => d.classList.remove('bad'), 400); this.noise(16, `${p.n.toUpperCase()} WON'T HOLD THE WEIGHT`); }
      }));
      this.sched.until(() => false).catch(() => res());
    });
    this.bark('tony', 'Pipe for the bones, rebar for the joints, straps to hold it on me. Good.');
  }

  // ---------------- 2 legs: timing ----------------
  async _legs() {
    this.camOrbit.ta = -0.5; this.camOrbit.th = 0.9; this.camOrbit.lookY = 0.7;
    const el = this._stagePanel(1, `<div class="track"><div class="zone"></div><div class="needle"></div></div><div class="pips">○ ○ ○ ○</div>`);
    this._panelAt(el, '440px', '26px');
    const zone = el.querySelector('.zone'), needle = el.querySelector('.needle'), pips = el.querySelector('.pips');
    let hits = 0, t = 0, z0 = 0.4, zw = 0.18;
    const setZone = () => { z0 = 0.15 + Math.random() * 0.6; zw = 0.16 - hits * 0.02; zone.style.left = `${z0 * 100}%`; zone.style.width = `${zw * 100}%`; };
    setZone();
    let press = false;
    const onKey = this.onKey = (code) => { if (code === 'Space') press = true; };
    await this.every((dt) => {
      t += dt * (1.1 + hits * 0.25);
      const x = 0.5 + Math.sin(t * 2.2) * 0.48;
      needle.style.left = `${x * 100}%`;
      if (press || this.mouse.click) {
        press = false;
        if (x >= z0 && x <= z0 + zw) { hits++; this.sfx.hammer(); this.fx.sparks(this.W.rackPos.clone().setY(0.6), new THREE.Color(1, 0.7, 0.3)); setZone(); }
        else this.noise(14, 'THE PLATE SLIPPED AND CLANGED');
        pips.textContent = '● '.repeat(hits) + '○ '.repeat(4 - hits);
      }
      return hits >= 4;
    });
    if (this.onKey === onKey) this.onKey = null;
    this.camOrbit.lookY = 1.3;
  }

  // ---------------- 3 arms: hold-to-weld on 3D points ----------------
  async _arms() {
    this._stagePanel(2, '<div class="pips" id="weldPips"></div>');
    this._panelAt(this.ui.game.firstChild, '440px', '26px');
    this.camOrbit.ta = 0.2; this.camOrbit.th = 1.5; this.camOrbit.tr = 2.6;
    const c = this.W.rackPos;
    const pts = [[-0.42, 1.55], [-0.45, 1.3], [-0.48, 1.05], [0.42, 1.55], [0.45, 1.3], [0.48, 1.05]].map(([x, y]) => new THREE.Vector3(c.x - x, y, c.z - 0.12));
    const dots = pts.map((p) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
      m.position.copy(p);
      this.add(m);
      return { m, p, prog: 0, done: false };
    });
    const weld = this.sound('weld');
    const pips = this.ui.game.querySelector('#weldPips');
    const proj = new THREE.Vector3();
    this.ui.crosshair(null);
    await this.every((dt) => {
      let active = null;
      for (const d of dots) {
        if (d.done) continue;
        proj.copy(d.p).project(this.camera);
        const sx = (proj.x * 0.5 + 0.5) * window.innerWidth, sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
        const dist = Math.hypot(sx - this.mouse.x, sy - this.mouse.y);
        d.m.scale.setScalar(1 + Math.sin(this.time * 6) * 0.2);
        if (dist < 34 && this.mouse.down) active = d;
      }
      weld.set(active ? 0.25 : 0, 4000 + Math.random() * 1500);
      if (active) {
        active.prog += dt / 1.1;
        if (Math.random() < 0.6) this.fx.burst(active.p.clone(), 3, { speed: 3, color: new THREE.Color(1, 0.85, 0.5), size: 0.25, lifetime: 0.3, gravity: -6 });
        this.fx.flash?.(active.p, 0x9fd8ff, 0.3, 0.05);
        if (active.prog >= 1) { active.done = true; active.m.material.color.set(0x5a4a40); this.sfx.success(); }
      } else if (this.mouse.click) this.noise(6, 'THE WELDER SPAT — AIM AT THE GLOWING SEAMS');
      const n = dots.filter((d) => d.done).length;
      pips.textContent = `SEAMS ${n}/6`;
      return n >= 6;
    });
    weld.stop();
    for (const d of dots) this.scene.remove(d.m);
    this.camOrbit.tr = 3.4;
  }

  // ---------------- 4 chest: rivet rhythm rings ----------------
  async _chest() {
    this._stagePanel(3, '<div class="pips" id="rivPips">0/6</div>');
    this._panelAt(this.ui.game.firstChild, '440px', '26px');
    this.camOrbit.ta = 0.0; this.camOrbit.th = 1.6; this.camOrbit.tr = 2.4;
    const c = this.W.rackPos;
    const ring = document.createElement('div');
    ring.style.cssText = 'position:fixed;border:3px solid #ffb648;border-radius:50%;pointer-events:none;box-shadow:0 0 12px #ffb648;z-index:7';
    const core = document.createElement('div');
    core.style.cssText = 'position:fixed;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:#ffe0a0;pointer-events:none;z-index:7';
    document.body.append(ring, core);
    let done = 0, t = 0, pos = new THREE.Vector3();
    const next = () => { pos.set(c.x + (Math.random() - 0.5) * 0.4, 1.35 + Math.random() * 0.35, c.z - 0.26); t = 0; };
    next();
    const proj = new THREE.Vector3();
    try {
      await this.every((dt) => {
        t += dt;
        const R = Math.max(0, 70 * (1 - t / 1.6));
        proj.copy(pos).project(this.camera);
        const sx = (proj.x * 0.5 + 0.5) * window.innerWidth, sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
        ring.style.left = `${sx - R}px`; ring.style.top = `${sy - R}px`; ring.style.width = ring.style.height = `${R * 2}px`;
        core.style.left = `${sx}px`; core.style.top = `${sy}px`;
        if (this.mouse.click) {
          if (R < 20 && R > 4) { done++; this.sfx.hammer(); this.fx.sparks(pos.clone(), new THREE.Color(1, 0.7, 0.3)); this.tony.state = 'hammer'; next(); }
          else { this.noise(9, 'MISSED THE RIVET'); next(); }
          this.ui.game.querySelector('#rivPips').textContent = `${done}/6`;
        } else if (t > 1.7) { this.noise(6, 'TOO SLOW — THE RIVET COOLED'); next(); }
        return done >= 6;
      });
    } finally { ring.remove(); core.remove(); this.tony.state = 'work'; }
    this.camOrbit.tr = 3.4;
  }

  // ---------------- 5 power: wiring puzzle + reactor ----------------
  async _power() {
    const cols = ['#ff5340', '#ffd24a', '#5ad1ff', '#7dffa8'];
    const right = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
    const el = this._stagePanel(4, '<canvas class="wires" width="360" height="230"></canvas><div class="pips" id="wPips">0/4</div>');
    this._panelAt(el, 'calc(50% - 200px)', 'calc(50% - 170px)');
    this.camOrbit.ta = 0.9; this.camOrbit.th = 1.3;
    const cv = el.querySelector('canvas'), g = cv.getContext('2d');
    const L = (i) => [40, 35 + i * 52], Rt = (i) => [320, 35 + right.indexOf(i) * 52];
    const links = new Map();
    let drag = null, mx = 0, my = 0;
    const draw = () => {
      g.clearRect(0, 0, 360, 230);
      g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(0, 0, 360, 230);
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = L(i), [bx, by] = Rt(i);
        g.fillStyle = cols[i]; g.beginPath(); g.arc(ax, ay, 12, 0, 7); g.fill(); g.beginPath(); g.arc(bx, by, 12, 0, 7); g.fill();
      }
      g.lineWidth = 6; g.lineCap = 'round';
      for (const [i, j] of links) { const [ax, ay] = L(i), [bx, by] = Rt(j); g.strokeStyle = cols[i]; g.beginPath(); g.moveTo(ax, ay); g.bezierCurveTo(180, ay, 180, by, bx, by); g.stroke(); }
      if (drag !== null) { const [ax, ay] = L(drag); g.strokeStyle = cols[drag]; g.beginPath(); g.moveTo(ax, ay); g.lineTo(mx, my); g.stroke(); }
    };
    draw();
    const pos = (e) => { const r = cv.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top; };
    await new Promise((res) => {
      cv.addEventListener('mousedown', (e) => { pos(e); for (let i = 0; i < 4; i++) { const [x, y] = L(i); if (Math.hypot(mx - x, my - y) < 18 && !links.has(i)) drag = i; } draw(); });
      cv.addEventListener('mousemove', (e) => { pos(e); if (drag !== null) draw(); });
      cv.addEventListener('mouseup', (e) => {
        pos(e);
        if (drag !== null) {
          for (let j = 0; j < 4; j++) {
            const [x, y] = Rt(j);
            if (Math.hypot(mx - x, my - y) < 20) {
              if (j === drag) { links.set(drag, j); this.sfx.success(); }
              else { this.sfx.zap(); this.noise(14, 'SHORT CIRCUIT!'); this.fx.sparks(this.W.rackPos.clone().setY(1.4)); }
            }
          }
          drag = null;
          draw();
          el.querySelector('#wPips').textContent = `${links.size}/4`;
          if (links.size === 4) res();
        }
      });
      this.sched.until(() => false).catch(() => res());
    });
    this.ui.gameClose();
    // the reactor swap: battery out, arc reactor in
    await this.cutscene(async () => {
      const T = this.tony, Y = this.yinsen;
      T.state = 'idle'; T.position.set(-3.6, 0, 2.2); T.face(new THREE.Vector3(-3.6, 0, 3.6));
      Y.state = 'work'; Y.position.set(-4.4, 0, 2.6); Y.face(T.position);
      const head = T.headWorld(new THREE.Vector3());
      this.cine.cut(head.clone().add(new THREE.Vector3(0.9, -0.3, -0.9)), head.clone().add(new THREE.Vector3(0, -0.35, 0)), 32);
      this.music.play('wonder');
      await this.say([
        { who: 'yinsen', text: 'What is it?' },
        { who: 'tony', text: 'A miniature arc reactor. The palladium from their missiles. No more car battery.' },
      ]);
      this.sfx.zap();
      await this.fadeOut(0.25, '#bfefff');
      // swap the chest glow from the magnet to the arc reactor
      T.reactorLight.intensity = 0.7;
      T.reactorLight.color.set(0xbfefff);
      this.W.battery.visible = false;
      await this.fadeIn(0.8);
      await this.say([
      ]);
      this.music.play('somber');
    });
  }

  // ---------------- 6 helmet: strike hot spots ----------------
  async _helmet() {
    this._stagePanel(5, '<div class="pips" id="hPips">0/6</div>');
    this._panelAt(this.ui.game.firstChild, '440px', '26px');
    const anv = this.W.anvil.position.clone().setY(0.82);
    // hot helmet shell on the anvil
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.6), new THREE.MeshStandardMaterial({ color: 0x3a2a20, roughness: 0.6, metalness: 0.8, emissive: 0xff5010, emissiveIntensity: 0.8 }));
    shell.position.copy(anv);
    this.add(shell);
    this.building = false;
    // camera over the anvil
    this.camera.position.copy(anv).add(new THREE.Vector3(0.6, 0.75, 0.55));
    this.camera.lookAt(anv);
    this.tony.position.copy(anv).add(new THREE.Vector3(0.1, -0.82, -0.7)); this.tony.face(anv); this.tony.state = 'hammer';
    const spot = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffe080 }));
    this.add(spot);
    let done = 0, t = 0;
    const place = () => {
      const a = Math.random() * Math.PI * 2, b = Math.random() * 0.9;
      spot.position.copy(anv).add(new THREE.Vector3(Math.cos(a) * Math.sin(b) * 0.17, Math.cos(b) * 0.17, Math.sin(a) * Math.sin(b) * 0.17));
      t = 0;
    };
    place();
    const proj = new THREE.Vector3();
    await this.every((dt) => {
      t += dt;
      const heat = Math.max(0, 1 - t / 1.8);
      spot.material.color.setRGB(1, 0.5 + heat * 0.4, heat * 0.5);
      spot.scale.setScalar(0.6 + heat * 0.8);
      shell.material.emissiveIntensity = 0.3 + heat * 1.2;
      if (this.mouse.click) {
        proj.copy(spot.position).project(this.camera);
        const sx = (proj.x * 0.5 + 0.5) * window.innerWidth, sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
        if (Math.hypot(sx - this.mouse.x, sy - this.mouse.y) < 40 && heat > 0) {
          done++; this.sfx.hammer(); this.fx.sparks(spot.position.clone(), new THREE.Color(1, 0.6, 0.2)); place();
        } else this.noise(8, 'A WILD SWING RINGS OFF THE ANVIL');
        this.ui.game.querySelector('#hPips').textContent = `${done}/6`;
      } else if (heat <= 0) { this.noise(5, 'IT COOLED — REHEATED'); place(); }
      return done >= 6;
    });
    this.scene.remove(shell); this.scene.remove(spot);
    this.tony.state = 'work';
    this.tony.position.set(-0.2, 0, 4.0); this.tony.face(this.W.rackPos);
    this.building = true;
  }

  // ---------------- 7 thrusters: pressure balancing ----------------
  async _thrusters() {
    const el = this._stagePanel(6, `<div class="track"><div class="zone" style="left:40%;width:20%"></div><div class="needle"></div></div><div class="pips" id="pPips">CALIBRATED 0%</div>`);
    this._panelAt(el, '440px', '26px');
    this.camOrbit.ta = 2.6; this.camOrbit.th = 1.4;
    const needle = el.querySelector('.needle');
    let x = 0.5, v = 0, held = 0;
    const steam = this.sound('flame');
    await this.every((dt) => {
      v += (Math.random() - 0.5) * dt * 3.2 + Math.sin(this.time * 1.7) * dt * 0.5;
      if (this.input.down('KeyA')) v -= dt * 1.6;
      if (this.input.down('KeyD')) v += dt * 1.6;
      v *= Math.exp(-dt * 1.2);
      x = THREE.MathUtils.clamp(x + v * dt, 0, 1);
      needle.style.left = `${x * 100}%`;
      const ok = x > 0.4 && x < 0.6;
      if (ok) held += dt; else if (x < 0.08 || x > 0.92) { this.noise(dt * 25); this.sfx.zap(); }
      steam.set(ok ? 0.05 : 0.18, ok ? 500 : 1400);
      el.querySelector('#pPips').textContent = `CALIBRATED ${Math.min(100, Math.round(held / 7 * 100))}%`;
      return held >= 7;
    });
    steam.stop();
    this.bark('tony', 'Pressure\'s holding. Flame units on the forearms, jets in the boots.');
  }

  // ---------------- 8 tests: prompted inputs ----------------
  async _tests() {
    const seq = ['W', 'A', 'D', 'SPACE', 'F', 'W', 'D', 'SPACE'];
    const codes = { W: 'KeyW', A: 'KeyA', D: 'KeyD', SPACE: 'Space', F: 'KeyF' };
    const el = this._stagePanel(7, `<div class="keyq">${seq.map((k) => `<span>${k}</span>`).join('')}</div><div class="pips" id="tPips"></div>`);
    this._panelAt(el, 'calc(50% - 220px)', '64%');
    this.camOrbit.ta = 0.4; this.camOrbit.th = 1.7; this.camOrbit.tr = 4.2;
    setMark1Stages(this.mk, 6);
    const spans = el.querySelectorAll('.keyq span');
    let i = 0, t = 0;
    const A = this.mk.arms, Lg = this.mk.legs;
    spans[0].classList.add('cur');
    const press = (code) => {
      if (i >= seq.length) return;
      if (code === codes[seq[i]]) {
        spans[i].classList.remove('cur'); spans[i].classList.add('done');
        this.audio.servo?.(1);
        // the suit twitches in response
        const k = seq[i];
        if (k === 'W') Lg.left.hip.rotation.x = -0.4;
        if (k === 'A') A.left.shoulder.rotation.x = -1.2;
        if (k === 'D') A.right.shoulder.rotation.x = -1.2;
        if (k === 'F') { A.right.shoulder.rotation.x = -1.4; for (let n = 0; n < 20; n++) this.fx.spawn(A.right.nozzle.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0, 0, -10).applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI).add(new THREE.Vector3(Math.random() - 0.5, Math.random(), Math.random() - 0.5)), new THREE.Color(1, 0.5, 0.1), 1.2, 0.4); this.sfx.thud(null, 0.5); }
        if (k === 'SPACE') { for (const L of [Lg.left, Lg.right]) this.fx.burst(L.jet.getWorldPosition(new THREE.Vector3()), 14, { speed: 4, color: new THREE.Color(1, 0.6, 0.2), size: 0.6, lifetime: 0.4, gravity: -3 }); this.sfx.thud(null, 0.6); }
        i++; t = 0;
        if (i < seq.length) spans[i].classList.add('cur');
      } else { this.noise(10, 'WRONG SUBSYSTEM'); }
    };
    this.onKey = press;
    await this.every((dt) => {
      t += dt;
      // relax the twitches
      for (const o of [Lg.left.hip, A.left.shoulder, A.right.shoulder]) o.rotation.x *= Math.exp(-dt * 3);
      if (t > 3) { t = 0; this.noise(6, 'TOO SLOW'); }
      return i >= seq.length;
    });
    this.onKey = null;
  }

  async _razaVisit() {
    this.ui.gameClose();
    this.building = false;
    await this.cutscene(async () => {
      const R = this.raza, T = this.tony, Y = this.yinsen;
      // hide the half-built suit under a tarp (cut away from it)
      R.position.set(0, 0, -8); R.state = 'idle';
      this.W.setGate(true);
      this.music.play('tension');
      this.cine.cut(new THREE.Vector3(2.2, 1.7, 1.5), new THREE.Vector3(0, 1.5, -4), 40);
      await this._walk(R, new THREE.Vector3(-0.8, 0, 0.6), 1.3);
      T.state = 'idle'; T.position.set(-1.6, 0, 2.0); T.face(R.position);
      Y.state = 'idle'; Y.position.set(-2.6, 0, 2.2); Y.face(R.position);
      R.face(Y.position);
      await this.say([
        { who: 'raza', text: 'Every day I hear hammering. Every day I see no missile.', gesture: 1 },
        () => { this.cine.cut(R.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0.6, 0, 0.8)), Y.headWorld(new THREE.Vector3()), 35); R.state = 'point'; },
        { who: 'raza', text: 'Then work faster. Or the old man pays for your precision.' },
        { who: 'yinsen', text: '...We will have it soon.' },
      ]);
      R.state = 'idle';
      await this._walk(R, new THREE.Vector3(0, 0, -9), 1.6);
      this.W.setGate(false);
      R.position.set(0, 0, -38);
      this.music.play('somber');
    });
    this.tony.position.set(-0.2, 0, 4.0); this.yinsen.position.set(-3.0, 0, 4.0);
    this.tony.face(this.W.rackPos); this.yinsen.face(this.W.rackPos);
    this.tony.state = 'work'; this.yinsen.state = 'work';
    this.attention = Math.max(0, this.attention - 30);
    this.building = true;
    this.story.setWantsLock(false);
  }

  async _walk(h, goal, speed) {
    await this.every((dt) => {
      const d = goal.clone().sub(h.position).setY(0);
      const L = d.length();
      if (L < 0.2) { h.speed = 0; return true; }
      d.normalize();
      h.heading = Math.atan2(-d.x, -d.z);
      h.speed = speed;
      h.position.addScaledVector(d, Math.min(L, speed * dt));
      return false;
    });
  }
}
void WalkerController;

import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildMalibu, holoMaterial, holoize } from '../env/malibu.js';
import { makeCharacter } from '../actors/human.js';
import { buildSuit } from '../../suits.js';
import { WalkerController } from '../ctl/walker.js';
import { Ch2Suit } from '../ch2/suitctl.js';
import { ArcRenderer, Breakables, Shots, CH2_SUITS } from '../ch2/kit.js';
import { DroneFleet } from '../ch2/drones.js';
import { easeInOut } from '../sched.js';
import '../ch2/cast.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 3 — NEW GENERATION
// Back home, Tony refits the lab for the next suits. On foot: review the new
// designs (holo table, the portable Mark V spec, the reactor core readout),
// then the gantry arms build the refined Mark IV around him. Outside on the
// cliff range, a test card:
//   1 acceleration   ring course along the coast against the clock
//   2 repulsors      pop-up target boards over the water
//   3 targeting      fast evasive practice drones
//   4 stabilization  hold station in a gust field
//   5 impact         dive onto the impact plate at speed
//   6 sparring       training drones that shoot back (low-power rounds)
// ---------------------------------------------------------------------------
export default class NextGenMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'tests', 'spar'];
    this.summary = 'Mark IV signed off. The reactor core readout is another matter — Tony kept that page to himself.';
  }

  async build() {
    this.H = buildMalibu(this, { coast: true });
    await this.yield();
    this.arcs = new ArcRenderer(this.scene);
    this.props = new Breakables(this);
    this.shots = new Shots(this, { arcs: this.arcs });
    this.tony = this.actor(makeCharacter('tonyCasual'), 'tony');
    this.timeLabel = '16:30';
    this.weatherLabel = 'CLEAR · 22°C';
    // test plate on the cliff (the impact target + launch pad)
    const px = -6, pz = 30;
    this.pad = new THREE.Vector3(px, this.world.groundHeight(px, pz), pz);
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(6, 6.4, 0.5, 40), new THREE.MeshStandardMaterial({ color: 0x30343a, metalness: 0.7, roughness: 0.35 }));
    plate.position.copy(this.pad).setY(this.pad.y + 0.0); plate.receiveShadow = true; this.add(plate);
    const ring = new THREE.Mesh(new THREE.RingGeometry(5.2, 5.6, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffb648, toneMapped: false }));
    ring.position.copy(this.pad).setY(this.pad.y + 0.27); this.add(ring);
    this.plateRing = ring;
    this.world.addBox(px, this.pad.y - 2, pz, 12, 2.25, 12, 'ground');
    this.pad.y += 0.25;
    this.hum = this.sound('hum');
    this.ocean = this.sound('ocean');
  }

  tick(dt) {
    const inLab = this.camera.position.x > 60;
    this.hum.set(inLab ? 0.04 : 0);
    this.ocean.set(inLab ? 0 : 0.14);
    // lab fill without new point lights: lift the scene's hemisphere + environment while inside
    if (this._labFill === undefined) { this._hemi = this.scene.children.find((o) => o.isHemisphereLight); this._hemi0 = this._hemi?.intensity ?? 0; this._env0 = this.scene.environmentIntensity; this._labFill = 0; }
    const want = inLab ? 1 : 0;
    this._labFill += (want - this._labFill) * Math.min(1, dt * 3);
    if (this._hemi) this._hemi.intensity = this._hemi0 + 1.1 * this._labFill;
    this.scene.environmentIntensity = this._env0 + 0.6 * this._labFill;
    if (this.fleet && this.ctl) this.fleet.update(dt, this.ctl);
    this.shots.update(dt, this.player);
    this.arcs.update(dt, this.camera);
  }

  _walker() {
    const c = new WalkerController(this, this.tony, { walk: 1.8, run: 4.2 });
    c.onStep = () => this.sfx.thud(null, 0.03);
    this.player = c;
    this.story.setWantsLock(true);
    return c;
  }

  _suit(pos) {
    const ctl = new Ch2Suit(this, CH2_SUITS.mk4, { healthMul: 1.6 });
    ctl.place(pos, 0);
    ctl.onDeath = () => this.fail('The Mark IV was knocked out of the sky during testing. Dodge (Q) the training rounds and keep moving.');
    this.ctl = ctl; this.player = ctl;
    this.tony.root.visible = false;
    this.fleet = new DroneFleet(this, { targets: ctl.targets, shots: this.shots, arcs: this.arcs });
    this.fleet.warm(['aerial', 'trooper']);
    this.fleet.dmgMul = 0.35;
    this.story.setWantsLock(true);
    return ctl;
  }

  async run(cp) {
    const ci = this.cpIndex(cp);
    this.music.play('wonder');
    if (ci === 0) {
      await this._lab();
      await this._assemble();
      this.checkpoint('tests');
    }
    if (!this.ctl) this._suit(this.pad.clone().setY(this.pad.y + 0.1));
    this.ui.setFade(1); this.fadeIn(1.2);
    if (ci <= 1) {
      this.music.play('heroic');
      this.ui.toast('SPACE×2 TAKE OFF · W/S/A/D FLY · SHIFT BOOST · C DESCEND · Q DODGE');
      if (!await this._rings()) return;
      if (!await this._boards()) return;
      if (!await this._targeting()) return;
      if (!await this._stabilize()) return;
      if (!await this._impact()) return;
      this.checkpoint('spar');
    }
    if (!await this._spar()) return;
    await this._wrap();
  }

  // ---------------- lab, on foot ----------------
  async _lab() {
    const H = this.H, T = this.tony;
    T.position.copy(H.labStairs).add(new THREE.Vector3(1.5, 0, -1)); T.heading = -Math.PI / 2;
    const ctl = this._walker();
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.cine.cut(H.holoTable.clone().add(new THREE.Vector3(-5, 2.6, 5)), H.holoTable.clone().setY(1.2), 46);
      await this.fadeIn(1.2);
      this.ui.titleCard('CHAPTER 2 · MISSION 3', 'NEW GENERATION', 'Stark residence · workshop level · Malibu');
      await this.wait(3);
      this.ui.hideCard();
      await this.say([
        { who: 'jarvis', text: 'Welcome back, sir. The new frames are queued. Shall I bring the designs up?' },
        { who: 'tony', text: 'Everything. And kill the music, I want to hear the servos.' },
      ]);
    });
    void ctl;
    // three stations
    const mat = holoMaterial(0x5fd4ff, 0.85);
    this.onUpdate(() => { mat.uniforms.uTime.value = this.time; });
    const preview = holoize(buildSuit(CH2_SUITS.mk4, { unmerged: true }).root, mat);
    preview.position.copy(H.holoTable).setY(1.0); preview.scale.setScalar(0.55); preview.visible = false;
    this.add(preview);
    this.onUpdate((dt) => { preview.rotation.y += dt * 0.6; });
    const term = H.terminals[0] || { pos: H.fabricator.clone().add(new THREE.Vector3(3, 0, 0)) };
    const stations = [
      { pos: H.holoTable.clone().add(new THREE.Vector3(0, 0, 1.4)), label: 'HOLO TABLE', run: async () => {
        preview.visible = true;
        await this.say([
          { who: 'jarvis', text: 'Mark IV. Same silhouette, forty percent more segments, the plating now flexes instead of cracking.' },
        ]);
      } },
      { pos: term.pos.clone(), label: 'PORTABLE UNIT', run: async () => {
        await this.say([
          { who: 'jarvis', text: 'The Mark V folds into a case under fourteen kilograms. Thinner plates, limited thrust. A suit for emergencies.' },
        ]);
      } },
      { pos: H.fabricator.clone().add(new THREE.Vector3(0, 0, 1.6)), label: 'REACTOR CORE', run: async () => {
        this.story.hud.alert('CORE READOUT · BLOOD TOXICITY 19%', 'warn', 3);
        await this.say([
          { who: 'jarvis', text: 'Core readout, as requested. The cartridges are burning faster with every suit cycle, and the byproduct—' },
        ]);
      } },
    ];
    this.objective('Review the new designs', '0/3');
    let n = 0;
    for (const s of stations) {
      const mk = this.marker(s.pos.clone().setY(1.5), s.label);
      this.interact({ pos: s.pos, radius: 1.8, text: 'REVIEW ' + s.label, onUse: async () => { mk.remove(); await s.run(); n++; this.objectiveCount(`${n}/3`); } });
    }
    await this.until(() => n >= 3);
    this.objectiveDone();
    this.objective('Step into the assembly gantry');
    const gm = this.marker(H.gantry.clone().setY(1.6), 'GANTRY');
    await this.until(() => Math.hypot(this.tony.position.x - H.gantry.x, this.tony.position.z - H.gantry.z) < 1.6);
    gm.remove();
    this.objectiveDone();
    preview.visible = false;
  }

  // the robotic suit-up (gantry arms + plate assembly sweep)
  async _assemble() {
    const g = this.H.gantry, T = this.tony;
    const suit = buildSuit(CH2_SUITS.mk4);
    suit.root.position.copy(g); suit.root.rotation.y = Math.PI;
    this.add(suit.root);
    suit.assemble.uAsm.value = 0;
    T.position.copy(g); T.heading = Math.PI / 2; T.state = 'handsUp';
    this.player = null;
    await this.cutscene(async () => {
      this.cine.cut(g.clone().add(new THREE.Vector3(-4, 1.6, 3)), g.clone().setY(1.2), 40);
      this.bark('jarvis', 'Mark IV: commencing assembly.');
      const arms = this.H.arms;
      this.cine.orbit({ center: g, radius: 3.6, height: 1.4, a0: -0.9, a1: 0.9, dur: 6.5, fov: 36, lookY: 1.2 });
      this.audio.suitUp?.();
      await this.tween(6, (t) => {
        suit.assemble.uAsm.value = t;
        suit.reactor.getWorldPosition(suit.assemble.uAsmCenter.value);
        if (t > 0.05) T.root.visible = false;
        if (Math.random() < 0.25) { this.audio.clank?.(0.6); this.fx.sparks(g.clone().add(new THREE.Vector3((Math.random() - 0.5), 0.4 + Math.random() * 1.5, (Math.random() - 0.5))), new THREE.Color(0.7, 0.9, 1)); }
        arms.forEach((a, i) => { a.root.rotation.y = Math.sin(this.time * 3 + i) * 1.2; a.j1.rotation.z = -0.6 + Math.sin(this.time * 4 + i) * 0.3; });
      }, easeInOut);
      suit.assemble.uAsm.value = 1;
      this.sfx.thud(null, 0.8);
      this.audio.hudOn?.();
      await this.say([
        { who: 'jarvis', text: 'Mark IV online. The test range on the cliff is clear.' },
      ]);
      await this.fadeOut(1);
    });
    this.scene.remove(suit.root);
    this._suit(this.pad.clone().setY(this.pad.y + 0.1));
  }

  // ---------------- 1: acceleration rings ----------------
  async _rings() {
    const ctl = this.ctl;
    const pts = [[-30, 30, -50], [-90, 42, -120], [-180, 36, -170], [-270, 55, -130], [-320, 70, -40], [-250, 45, 40], [-130, 30, 60]].map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const rings = pts.map((p, i) => {
      const dir = pts[Math.min(i + 1, pts.length - 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
      const m = new THREE.Mesh(new THREE.TorusGeometry(8, 0.4, 10, 40), new THREE.MeshBasicMaterial({ color: 0xffb648, toneMapped: false }));
      m.position.copy(p); m.lookAt(p.clone().add(dir)); this.add(m);
      return { m, p };
    });
    this.objective('Test 1 · Acceleration: fly the ring course', `0/${rings.length}`);
    this.bark('jarvis', 'Flight test first. Seven gates along the coast, ninety seconds.');
    let idx = 0, left = 90;
    let mk = this.marker(rings[0].p, 'GATE');
    await this.every((dt) => {
      left -= dt;
      this.ui.meter('time', 'COURSE TIME', left / 90, left < 20 ? '#ff5340' : '#ffb648', `${Math.ceil(left)} s`);
      const r = rings[idx];
      r.m.material.color.setRGB(1, 0.75 + Math.sin(this.time * 6) * 0.2, 0.3);
      if (ctl.position.distanceTo(r.p) < 9) {
        r.m.material.color.set(0x7dffa8); this.sfx.success();
        idx++; this.objectiveCount(`${idx}/${rings.length}`); mk.remove();
        if (idx < rings.length) mk = this.marker(rings[idx].p, 'GATE');
      }
      if (left <= 0) { this.fail('Out of time on the gate course. Hold SHIFT to boost on the straights.'); return true; }
      return idx >= rings.length;
    });
    mk.remove();
    this.ui.meter('time', '', null);
    for (const r of rings) this.scene.remove(r.m);
    if (this.failed) return false;
    this.objectiveDone();
    return true;
  }

  // ---------------- 2: repulsor boards ----------------
  async _boards() {
    const ctl = this.ctl;
    const center = new THREE.Vector3(-120, 30, -90);
    this.objective('Test 2 · Repulsors: hit the target boards', '0/8');
    this.bark('jarvis', 'Target boards over the water. Repulsors only, if you please.');
    const geo = new THREE.CylinderGeometry(1.4, 1.4, 0.2, 24).rotateX(Math.PI / 2);
    let hits = 0;
    const boards = [];
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      const p = center.clone().add(new THREE.Vector3(Math.cos(a) * 30, (i % 3) * 8 - 6, Math.sin(a) * 30));
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf0f0f0, emissive: 0xff4020, emissiveIntensity: 0.8 }));
      m.position.copy(p); m.lookAt(center); this.add(m);
      const t = ctl.targets.add({ position: p, radius: 1.6, label: 'BOARD', onDamage: () => {
        if (!t.alive) return; t.alive = false; ctl.targets.remove(t);
        this.fx.burst(p, 20, { speed: 14, color: new THREE.Color(1, 0.6, 0.3), size: 2, lifetime: 0.5, gravity: 8 });
        this.scene.remove(m); hits++; this.objectiveCount(`${hits}/8`); this.sfx.ping?.(p);
      } });
      boards.push(t);
    }
    const mk = this.marker(center, 'RANGE');
    await this.until(() => hits >= 8 || this.failed);
    mk.remove();
    if (this.failed) return false;
    this.objectiveDone();
    return true;
  }

  // ---------------- 3: targeting (evasive drones) ----------------
  async _targeting() {
    const ctl = this.ctl, F = this.fleet;
    this.objective('Test 3 · Targeting: down the evasive practice drones', '0/5');
    this.bark('jarvis', 'Practice drones. They will try to stay out of your sights — lead them, or let the micro-missiles (E) do the thinking.');
    F.dmgMul = 0;
    const base = new THREE.Vector3(-80, 45, -40);
    let down = 0;
    F.onKill = () => { down++; this.objectiveCount(`${down}/5`); };
    for (let i = 0; i < 5; i++) {
      const d = F.spawn('aerial', base.clone().add(new THREE.Vector3(i * 8 - 16, i % 2 * 6, 0)), { tint: 0xfff2e8, stats: { color: 0x40c8ff, speed: 34, hp: 45 }, label: 'PRACTICE DRONE', state: 'orbit' });
      if (d) d.state = 'orbit';
    }
    const mk = this.marker(base, 'DRONES');
    let left = 75;
    await this.every((dt) => {
      left -= dt;
      this.ui.meter('time', 'TEST TIME', left / 75, left < 15 ? '#ff5340' : '#ffb648', `${Math.ceil(left)} s`);
      if (left <= 0) { this.fail('The practice drones outran the targeting test. Boost to close in and use micro-missiles (E).'); return true; }
      return down >= 5;
    });
    mk.remove(); this.ui.meter('time', '', null);
    F.onKill = null;
    if (this.failed) return false;
    this.objectiveDone();
    return true;
  }

  // ---------------- 4: stabilization in gusts ----------------
  async _stabilize() {
    const ctl = this.ctl;
    const beacon = new THREE.Vector3(-40, 60, 0);
    const ringM = new THREE.Mesh(new THREE.TorusGeometry(5, 0.15, 8, 40), new THREE.MeshBasicMaterial({ color: 0x6fe3ff, toneMapped: false }));
    ringM.position.copy(beacon); ringM.rotation.x = Math.PI / 2; this.add(ringM);
    this.objective('Test 4 · Stabilization: hold station inside the ring through the gusts');
    this.bark('jarvis', 'Gust generator on. Compensate with small inputs — the flaps do the rest.');
    const mk = this.marker(beacon, 'HOLD');
    let held = 0, gustT = 1;
    const p = ctl.player;
    await this.every((dt) => {
      const d = p.position.distanceTo(beacon);
      const inside = d < 5;
      if (inside) held += dt; else held = Math.max(0, held - dt * 0.5);
      ringM.material.color.set(inside ? 0x7dffa8 : 0x6fe3ff);
      gustT -= dt;
      if (gustT <= 0 && d < 30) {
        gustT = 1 + Math.random();
        const a = Math.random() * Math.PI * 2;
        p.velocity.add(new THREE.Vector3(Math.cos(a) * 9, (Math.random() - 0.4) * 5, Math.sin(a) * 9));
        p.grounded = false;
        this.story.hud.alert('GUST', 'warn', 0.6);
        this.fx.smoke(p.position.clone(), new THREE.Vector3(Math.cos(a) * 8, 0, Math.sin(a) * 8), 2, 0.12, 0.85);
      }
      this.ui.meter('hold', 'STABILITY', held / 8, '#7dffa8', `${held.toFixed(1)} / 8 s`);
      return held >= 8;
    });
    mk.remove(); this.ui.meter('hold', '', null); this.scene.remove(ringM);
    this.objectiveDone();
    return true;
  }

  // ---------------- 5: impact plate ----------------
  async _impact() {
    const ctl = this.ctl, p = ctl.player;
    this.objective('Test 5 · Impact: climb above 80 m and dive onto the plate (over 150 km/h)');
    this.bark('tony', 'Shock absorbers. Let\'s find out the fun way.');
    const mk = this.marker(this.pad.clone().setY(this.pad.y + 1), 'PLATE');
    let peak = 0, highEnough = false, ok = false, wasAir = !p.grounded;
    await this.every(() => {
      const alt = p.position.y - this.pad.y;
      if (alt > 80 && !highEnough) { highEnough = true; this.story.hud.alert('ALTITUDE REACHED · NOW DIVE AT THE PLATE', 'info', 2); }
      if (highEnough && peak > 150 && !this._fast) { this._fast = true; this.story.hud.alert('SPEED OK · AIM AT THE PLATE', 'info', 1.5); }
      const onPlate = Math.hypot(p.position.x - this.pad.x, p.position.z - this.pad.z) < 6.5;
      // landing (or skimming the plate in flight mode) at speed counts
      const touch = (wasAir && p.grounded) || (onPlate && alt < 2.5 && peak > 60);
      if (touch) {
        if (onPlate && highEnough && peak > 150) { ok = true; return true; }
        if (!ok && (peak > 40 || onPlate)) {
          this.ui.toast(!onPlate ? (highEnough ? 'MISSED THE PLATE — CLIMB ABOVE 80 M AND TRY AGAIN' : 'NOT HIGH ENOUGH — CLIMB ABOVE 80 M') : highEnough ? 'TOO SLOW — DIVE HARDER (150 KM/H+)' : 'NOT HIGH ENOUGH — CLIMB ABOVE 80 M');
          this.story.hud.alert('IMPACT TEST FAILED · RETRY', 'warn', 2);
          highEnough = false; peak = 0; this._fast = false;
        }
      }
      peak = p.grounded ? 0 : Math.max(peak * 0.995, p.speed * 3.6);
      wasAir = !p.grounded;
      this.plateRing.material.color.setRGB(1, highEnough ? 0.9 : 0.7, highEnough ? 0.4 : 0.3);
      return ok;
    });
    mk.remove();
    this.fx.ring(this.pad.clone(), new THREE.Color(1, 0.85, 0.5), 14, 0.6);
    this.fx.dust?.(this.pad.clone(), 3);
    this.cine.shake?.(0.6);
    this.sfx.thud(this.pad, 3);
    this.story.hud.alert(`IMPACT ${Math.round(peak)} KM/H · FRAME INTACT`, 'info', 2.5);
    this.objectiveDone();
    return true;
  }

  // ---------------- 6: sparring ----------------
  async _spar() {
    const F = this.fleet, ctl = this.ctl;
    F.clear();
    F.dmgMul = 0.35;
    this.music.play('action');
    this.objective('Test 6 · Sparring: defeat the training drones (they shoot back)', '0/8');
    this.bark('jarvis', 'Training drones, live but low-power rounds. Do try not to let them win.');
    let down = 0;
    F.onKill = () => { down++; this.objectiveCount(`${down}/8`); };
    const c = this.pad.clone().add(new THREE.Vector3(-30, 0, -30));
    const T = { tint: 0xfff2e8, label: 'TRAINING DRONE' };
    for (let i = 0; i < 5; i++) F.spawn('aerial', c.clone().add(new THREE.Vector3(i * 10 - 20, 30 + i * 3, -20)), { ...T, stats: { color: 0x40c8ff, hp: 80 }, enter: true });
    await this.wait(8);
    for (let i = 0; i < 3; i++) F.spawn('trooper', c.clone().add(new THREE.Vector3(i * 6 - 6, 0, 10)).setY(this.world.groundHeight(c.x + i * 6 - 6, c.z + 10)), { ...T, stats: { color: 0x40c8ff, hp: 140 }, drop: true });
    F.cover = [];
    const mk = this.marker(c.clone().setY(c.y + 10), 'SPARRING');
    await this.until(() => down >= 8 || this.failed);
    mk.remove();
    F.onKill = null;
    if (this.failed) return false;
    this.objectiveDone();
    return true;
  }

  async _wrap() {
    const ctl = this.ctl;
    this.music.play('somber');
    await this.cutscene(async () => {
      const p = ctl.position.clone();
      this.cine.cut(p.clone().add(new THREE.Vector3(-4, 2.2, 4)), p.clone().setY(p.y + 1.4), 42);
      await this.say([
        { who: 'jarvis', text: 'Test card complete. Mark IV is cleared for service.' },
        { who: 'tony', text: 'And the core readout?' },
        { who: 'jarvis', text: 'Unchanged. Nineteen percent and climbing.' },
        { who: 'tony', text: 'Then we build faster. Get the Expo crew on the line — I\'m opening it in person.' },
      ]);
      await this.fadeOut(1.4);
    });
  }

  dispose() {
    this.fleet?.dispose();
    this.arcs?.dispose();
    super.dispose();
  }
}

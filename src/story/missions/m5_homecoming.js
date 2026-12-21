import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildMalibu, SETS, holoMaterial, holoize } from '../env/malibu.js';
import { makeCharacter } from '../actors/human.js';
import { buildMark1 } from '../actors/mark1.js';
import { buildSuit, SUITS } from '../../suits.js';
import { WalkerController } from '../ctl/walker.js';
import { openFabrication } from '../fab.js';
import { easeOut } from '../sched.js';

// ---------------------------------------------------------------------------
// MISSION 5 — HOMECOMING
// The press conference where Tony shuts down weapons manufacturing, then
// an evening at the Malibu house: Pepper, the basement workshop, J.A.R.V.I.S.,
// the project files, a holographic reconstruction of the Mark I becoming the
// first sketch of the Mark II, and the fabrication bay.
// ---------------------------------------------------------------------------
export default class HomecomingMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'mansion', 'lab'];
    this.summary = 'Stark Industries is out of the weapons business. Down in the basement, something new is taking shape.';
  }

  async build() {
    this.H = buildMalibu(this);
    await this.yield();
    this.tony = this.actor(makeCharacter('tonyCasual'), 'tony');
    this.pepper = this.actor(makeCharacter('pepper'), 'pepper');
    this.stane = this.actor(makeCharacter('stane'), 'stane');
    this.timeLabel = '19:40';
    // reporters in rows
    const o = SETS.press;
    this.reporters = [];
    for (let r = 0; r < 3; r++) for (let i = 0; i < 6; i++) {
      const h = makeCharacter('reporter');
      h.position.set(o.x - 5 + i * 2 + (r % 2) * 0.6, 0, o.z + 1 + r * 2.2);
      h.heading = 0; h.state = r === 0 ? 'sit' : 'idle';
      this.actor(h);
      this.reporters.push(h);
    }
    // hologram models (built once, shown at the holo table)
    this.holoMat = holoMaterial(0x5fd4ff, 0.9);
    this.holoMk1 = holoize(buildMark1().root, this.holoMat);
    // Hologram materials must not be applied to a pooled gameplay suit.
    this.holoMk2 = holoize(buildSuit(SUITS.find((s) => s.id === 'mk2'), { unmerged: true }).root, this.holoMat);
    for (const m of [this.holoMk1, this.holoMk2]) { m.visible = false; m.position.copy(this.H.holoTable).setY(1.0); m.scale.setScalar(0.55); this.add(m); }
    this.onUpdate((dt) => { this.holoMat.uniforms.uTime.value = this.time; this.holoMk1.rotation.y += dt * 0.5; this.holoMk2.rotation.y += dt * 0.5; });
    this.ocean = this.sound('ocean');
    this.ocean.set(0.12);
    // a small R&D grant so the bay can be tried right away
    if (!this.save.data.flags.m5grant) { this.save.data.rnd += 3; this.save.setFlag('m5grant'); }
  }

  _ctl() {
    if (!this.player) {
      const c = new WalkerController(this, this.tony, { walk: 1.8, run: 4.2 });
      c.onStep = () => this.sfx.thud(null, 0.03);
      this.player = c;
    }
    this.story.setWantsLock(true);
    return this.player;
  }

  async run(cp) {
    const T = this.tony, P = this.pepper, S = this.stane;
    const ci = this.cpIndex(cp);
    if (ci === 0) await this._press();
    // ---------------- mansion ----------------
    if (ci <= 1) {
      this.music.play('wonder');
      const o = SETS.mansion;
      T.position.set(o.x + 4, 0, o.z + 6); T.state = 'idle';
      P.position.set(o.x - 4, 0, o.z - 5); P.face(new THREE.Vector3(o.x - 4, 0, o.z - 12)); P.state = 'crossed';
      S.position.set(1000, 0, 0);
      const c = this._ctl();
      c.setYaw(0.5);
      this.ui.setFade(1);
      this.fadeIn(1.5);
      this.objective('Talk to Pepper');
      this.ui.toast('MALIBU · EVENING');
      await this.waitInteract({ pos: P.position, radius: 2.2, text: 'Talk to Pepper' });
      await this.cutscene(async () => {
        P.state = 'idle'; T.face(P.position); P.face(T.position);
        T.lookAt(P.headWorld(new THREE.Vector3())); P.lookAt(T.headWorld(new THREE.Vector3()));
        this._two(T, P);
        await this.say([
          { who: 'pepper', text: 'The stock dropped fifty-six points while you were talking. Fifty-six, Tony.' },
          () => this._two(P, T),
          { who: 'tony', text: 'I watched my own weapons used on the people they were supposed to protect. I\'m not crazy, Pepper. I just can\'t unsee it.' },
          { who: 'pepper', text: '...Okay. Then what do you need from me?' },
          { who: 'tony', text: 'Nothing tonight. Go home. I\'ll be downstairs.' },
        ]);
        T.lookAt(null); P.lookAt(null);
      });
      this.objectiveDone();
      this.objective('Head down to the workshop');
      const mk = this.marker(this.H.stairs.clone().setY(1.4), 'WORKSHOP');
      await this.waitInteract({ pos: this.H.stairs, radius: 1.8, text: 'Take the stairs down' });
      mk.remove();
      this.objectiveDone();
      await this.fadeOut(0.8);
      this.checkpoint('lab', true);
    }

    // ---------------- lab ----------------
    this.music.play('wonder');
    const L = SETS.lab;
    T.position.set(L.x - 12, 0, L.z + 8); T.state = 'idle';
    P.position.set(2000, 0, 0);
    const c = this._ctl();
    c.setYaw(-Math.PI * 0.6);
    this.ocean.set(0);
    const hum = this.sound('hum'); hum.set(0.04);
    this.fadeIn(1);
    this.objective('Wake up J.A.R.V.I.S.');
    const term0 = this.H.terminals[1];
    await this.waitInteract({ pos: term0.pos, radius: 1.8, text: 'Talk to J.A.R.V.I.S.' });
    this.objectiveDone();
    await this.say([
      { who: 'jarvis', text: 'Good evening, sir. Welcome home. The house has been very quiet without you.' },
      { who: 'tony', text: 'Missed you too, J. Fire up everything. We\'ve got work to do.' },
    ]);
    // project files
    this.objective('Review the project files', '0/3');
    const seen = new Set();
    const lines = {
      'ARC REACTOR': [{ who: 'jarvis', text: 'The reactor in your chest outputs three gigajoules per second, sir. The house uses a fraction of that.' },],
      'REPULSOR TECH': [{ who: 'jarvis', text: 'Repulsor prototypes: stable at forty percent output. Previous attempts relocated a workbench through the far wall.' },],
      'FLIGHT STABILIZERS': [{ who: 'jarvis', text: 'Flight stabilizers in the palms and the boots, sir. Theoretically controllable. Practically... we shall see.' }],
    };
    const its = this.H.terminals.map((t) => this.interact({
      pos: t.pos, radius: 1.6, text: `Open: ${t.label}`,
      onUse: () => { seen.add(t.label); this.objectiveCount(`${seen.size}/3`); for (const l of lines[t.label]) this.bark(l.who, l.text); t.screen.scale.setScalar(1.15); },
    }));
    await this.until(() => seen.size >= 3 && !this.dlg.busy);
    its.forEach((i) => i.remove());
    this.objectiveDone();
    // the Mark I reconstruction
    this.objective('Examine the Mark I reconstruction at the holo table');
    const mk2 = this.marker(this.H.holoTable.clone().setY(1.6), 'HOLO TABLE');
    await this.waitInteract({ pos: this.H.holoTable, radius: 2.4, text: 'Reconstruct the Mark I' });
    mk2.remove();
    await this.cutscene(async () => {
      const h = this.H.holoTable;
      T.position.copy(h).add(new THREE.Vector3(0, 0, 2)); T.face(h);
      this.holoMk1.visible = true;
      this.holoMat.uniforms.uReveal.value = 0;
      this.cine.cut(h.clone().add(new THREE.Vector3(2.4, 1.8, 2.4)), h.clone().setY(1.6), 40);
      this.sfx.success();
      await this.tween(2.5, (t) => { this.holoMat.uniforms.uReveal.value = t; });
      this.cine.orbit({ center: h, radius: 3, height: 1.7, a0: 0.8, a1: 2.2, dur: 9, fov: 38, lookY: 1.5 });
      await this.say([
        { who: 'jarvis', text: 'Reconstruction of the cave prototype, from your description and the satellite imagery of the crash site.' },
        { who: 'tony', text: 'Strip it. Lose the iron, lose the flamethrowers. Keep the reactor in the chest. Give it real flight.' },
      ]);
      // morph to the Mark II concept
      await this.tween(1.2, (t) => { this.holoMk1.scale.setScalar(0.55 * (1 - t) + 0.001); });
      this.holoMk1.visible = false;
      this.holoMk2.visible = true;
      this.holoMat.uniforms.uReveal.value = 0;
      await this.tween(2, (t) => { this.holoMat.uniforms.uReveal.value = t; }, easeOut);
      await this.say([
        { who: 'jarvis', text: 'Proposed Mark II: chromium-titanium shell, flight stabilizers, integrated heads-up display. Shall I prepare the fabrication bay?' },
        { who: 'tony', text: 'Yeah. Let\'s start building.' },
      ]);
    });
    this.objectiveDone();
    // fabrication
    this.objective('Open the fabrication bay');
    const mk3 = this.marker(this.H.fabricator.clone().setY(1.8), 'FABRICATION');
    await this.waitInteract({ pos: this.H.fabricator, radius: 2.4, text: 'Use the fabrication bay' });
    mk3.remove();
    this.bark('jarvis', 'Fabrication bay online. Each mission you complete earns research and development points, sir. Spend them wisely.');
    await openFabrication(this, { requireOne: true, note: 'Choose at least one upgrade. Upgrades apply to the Mark II and Mark III in the missions ahead, and show up in the Armory.' });
    this.objectiveDone();
    await this.cutscene(async () => {
      this.cine.cut(this.H.gantry.clone().add(new THREE.Vector3(3, 2, 4)), this.H.gantry.clone().setY(2), 42);
      await this.say([
        { who: 'jarvis', text: 'Fabrication of the Mark II will take several hours, sir. Shall I notify Miss Potts you will be... unavailable?' },
      ]);
      await this.fadeOut(2);
    });
    hum.stop();
  }

  async _press() {
    const T = this.tony, P = this.pepper, S = this.stane, H = this.H;
    const o = SETS.press;
    T.position.copy(H.podium); T.face(new THREE.Vector3(o.x, 0, o.z + 6)); T.state = 'podium';
    S.position.set(o.x - 2.6, 0.3, o.z - 5.6); S.face(new THREE.Vector3(o.x, 0, o.z + 4)); S.state = 'crossed';
    P.position.set(o.x + 6, 0, o.z - 3); P.face(T.position);
    this.music.play('tension');
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.cine.cut(new THREE.Vector3(o.x + 5, 2.2, o.z + 7), T.headWorld(new THREE.Vector3()), 40);
      await this.fadeIn(1.5);
      // camera flashes
      const flashes = setInterval(() => { const r = this.reporters[Math.floor(Math.random() * this.reporters.length)]; this.fx.flash?.(r.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, -0.3)), 0xffffff, 2.5, 0.06); }, 350);
      this.cine.move({ to: new THREE.Vector3(o.x + 1.2, 1.9, o.z - 1.5), look: T.headWorld(new THREE.Vector3()), dur: 8, fov: 30 });
      await this.say([
        { who: 'tony', text: 'I\'ve spent my whole life building things that explode. Over there, I got a very close look at where they land.' },
        { who: 'tony', text: 'Kids in uniform, cut down by hardware with my name on it, hardware that walked out our back door.' },
        () => { this.cine.cut(new THREE.Vector3(o.x - 3, 1.6, o.z - 2), S.headWorld(new THREE.Vector3()), 35); },
        { who: 'tony', text: 'So as of today, Stark Industries is out of the weapons business. All of it. Effective now.' },
        () => { clearInterval(flashes); this.cine.cut(new THREE.Vector3(o.x + 2, 1.4, o.z + 2.5), T.headWorld(new THREE.Vector3()), 50); },
        () => { S.state = 'idle'; S.position.set(o.x - 0.8, 0.3, o.z - 4.6); this.cine.cut(new THREE.Vector3(o.x - 0.5, 1.9, o.z - 2), S.headWorld(new THREE.Vector3()), 35); },
        { who: 'stane', text: 'Folks, Tony is home and he\'s safe. The board will meet, and we\'ll have more then. Thank you.' },
      ]);
      clearInterval(flashes);
      await this.fadeOut(1.4);
    });
    this.checkpoint('mansion');
  }

  _two(a, b) {
    const pa = a.headWorld(new THREE.Vector3()), pb = b.headWorld(new THREE.Vector3());
    const d = pb.clone().sub(pa).setY(0).normalize();
    const side = new THREE.Vector3(-d.z, 0, d.x);
    this.cine.cut(pa.clone().addScaledVector(d, -1).addScaledVector(side, 0.5).setY(pa.y + 0.1), pb, 40);
  }
}

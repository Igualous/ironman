import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildMalibu, holoMaterial, holoize } from '../env/malibu.js';
import { makeCharacter } from '../actors/human.js';
import { WalkerController } from '../ctl/walker.js';
import { buildSuit, SUITS } from '../../suits.js';
import { CH2_SUITS } from '../ch2/kit.js';
import '../ch2/cast.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 8 — AFTERMATH (epilogue)
// Back in the lab after the Expo. Short and quiet:
//   1 repairs        walk the bay: patch the Mark VI (hold E at three damaged
//                    sections), check the Mark IV and the scorched Mark V case
//   2 new projects   the holo table: a new reactor element, then a sketch of
//                    a heavier frame
//   3 teaser         an encrypted call — someone knows about the suits and
//                    wants to talk about "a team"
// ---------------------------------------------------------------------------
export default class AftermathMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start'];
    this.summary = 'Repairs logged, a new core on the bench, and a visitor\'s card on the table. Chapter 2 complete.';
  }

  async build() {
    this.H = buildMalibu(this, { coast: false });
    await this.yield();
    this.tony = this.actor(makeCharacter('tonyCasual'), 'tony');
    this.timeLabel = '03:20';
    this.hum = this.sound('hum');
    this.hum.set(0.04);
    const H = this.H;
    // the damaged Mark VI on the gantry (scorched, plates missing)
    const mk6 = buildSuit(SUITS.find((s) => s.id === 'mk6'));
    mk6.root.position.copy(H.gantry); mk6.root.rotation.y = Math.PI;
    this.add(mk6.root);
    mk6.root.traverse((o) => { if (o.isMesh && o.material?.color) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.55); } });
    this.mk6 = mk6;
    // Mark IV on display + the scorched suitcase
    const mk4 = buildSuit(CH2_SUITS.mk4);
    mk4.root.position.copy(H.testPad); mk4.root.rotation.y = Math.PI * 0.8; this.add(mk4.root);
    const caseM = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.18), new THREE.MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.8, roughness: 0.6 }));
    caseM.position.copy(H.fabricator).add(new THREE.Vector3(-1.4, 0.98, 0.6)); this.add(caseM);
    this.caseM = caseM;
  }

  async run() {
    const H = this.H, T = this.tony;
    T.position.copy(H.labStairs).add(new THREE.Vector3(1.5, 0, -1)); T.heading = -Math.PI / 2;
    const ctl = new WalkerController(this, T, { walk: 1.7, run: 4 });
    ctl.onStep = () => this.sfx.thud(null, 0.03);
    this.player = ctl;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.music.play('somber');
      this.cine.cut(H.gantry.clone().add(new THREE.Vector3(-4, 2.2, 4)), H.gantry.clone().setY(1.3), 42);
      await this.fadeIn(1.6);
      this.ui.titleCard('CHAPTER 2 · MISSION 8', 'AFTERMATH', 'Stark residence · workshop level · 03:20');
      await this.wait(3.2);
      this.ui.hideCard();
      await this.say([
        { who: 'jarvis', text: 'Damage report on the Mark VI: three sections with structural burns. You might consider sleeping first.' },
      ]);
    });
    this.story.setWantsLock(true);
    // ---- 1: repairs (hold E) ----
    this.objective('Patch the Mark VI — hold E at each damaged section', '0/3');
    const g = H.gantry;
    const spots = [new THREE.Vector3(1.9, 0, 0.5), new THREE.Vector3(-1.9, 0, 0.5), new THREE.Vector3(0, 0, 2.3)].map((o) => g.clone().add(o));
    let fixed = 0;
    const meters = spots.map(() => 0);
    const marks = spots.map((p, i) => this.marker(p.clone().setY(1.3 + i * 0.35), 'REPAIR ' + (i + 1)));
    await this.every((dt) => {
      const pp = T.position;
      let near = -1;
      let best = 1.4;
      spots.forEach((p, i) => { const d = Math.hypot(pp.x - p.x, pp.z - p.z); if (meters[i] < 1 && d < best) { best = d; near = i; } });
      if (near >= 0) {
        this.ui.prompt('E', 'HOLD TO WELD');
        if (this.input.down('KeyE')) {
          meters[near] = Math.min(1, meters[near] + dt / 2.5);
          T.state = 'work';
          if (Math.random() < dt * 14) this.fx.sparks(spots[near].clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.6 + Math.random() * 1.2, 0.3)), new THREE.Color(1, 0.8, 0.5));
          if (Math.random() < dt * 6) this.sfx.weldTick?.();
          this.ui.meter('weld', 'WELD', meters[near], '#ffb648');
          if (meters[near] >= 1) { fixed++; marks[near].remove(); this.objectiveCount(`${fixed}/3`); this.sfx.success(); this.ui.meter('weld', '', null); }
        } else T.state = 'idle';
      } else T.state = 'idle';
      return fixed >= 3;
    });
    T.state = 'idle';
    this.objectiveDone();
    this.mk6.root.traverse((o) => { if (o.isMesh && o.material?.color) o.material.color.multiplyScalar(1.6); });
    this.bark('jarvis', 'Structure restored. The paint will have to wait for daylight.');
    // optional looks: Mark IV, the case
    this.interact({ pos: H.testPad.clone().add(new THREE.Vector3(0, 0, 1.6)), radius: 1.8, text: 'CHECK MARK IV', onUse: () => this.say([{ who: 'tony', text: 'Still standing. Good. One of us should be.' }]) });
    this.interact({ pos: this.caseM.position.clone().setY(0), radius: 1.8, text: 'OPEN THE CASE', onUse: () => this.say([{ who: 'jarvis', text: 'The Mark V case. The hinge melted at the circuit. Shall I recycle it?' }, { who: 'tony', text: 'Frame it. It saved my life on a race track.' }]) });
    // ---- 2: new projects ----
    this.objective('Start the next project at the holo table');
    const hm = this.marker(H.holoTable.clone().setY(1.5), 'HOLO TABLE');
    await this.waitInteract({ pos: H.holoTable.clone().add(new THREE.Vector3(0, 0, 1.4)), radius: 1.8, text: 'OPEN PROJECTS' });
    hm.remove();
    const mat = holoMaterial(0x5fd4ff, 0.9);
    this.onUpdate(() => { mat.uniforms.uTime.value = this.time; });
    await this.cutscene(async () => {
      const h = H.holoTable;
      this.cine.cut(h.clone().add(new THREE.Vector3(2.2, 2.0, 2.6)), h.clone().setY(1.5), 44);
      // a lattice "element" model
      const lat = new THREE.Group();
      for (let i = 0; i < 20; i++) { const s = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), mat); s.position.set(Math.cos(i * 2.4) * 0.3, (i % 5) * 0.1 - 0.2, Math.sin(i * 2.4) * 0.3); lat.add(s); }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.012, 6, 48), mat); ring.rotation.x = Math.PI / 2; lat.add(ring);
      lat.position.copy(h).setY(1.55); this.add(lat);
      this.onUpdate((dt) => { lat.rotation.y += dt * 0.8; });
      await this.say([
        { who: 'jarvis', text: 'The lattice you sketched would replace the reactor\'s current core entirely. No toxic byproduct.' },
        { who: 'tony', text: 'Then that\'s project one. Project two—' },
      ]);
      lat.visible = false;
      const heavy = holoize(buildSuit(SUITS.find((s) => s.id === 'mk7') || SUITS[0], { unmerged: true }).root, mat);
      heavy.position.copy(h).setY(1.0); heavy.scale.setScalar(0.6); this.add(heavy);
      this.onUpdate((dt) => { heavy.rotation.y += dt * 0.5; });
      await this.say([
        { who: 'tony', text: 'Heavier frame. Deploys itself. I\'m done being caught without a suit.' },
        { who: 'jarvis', text: 'Logged as project two. Sir, there is a call on an encrypted line. It is coming from inside the house.' },
      ]);
    });
    // ---- 3: teaser ----
    this.objective('Answer the call');
    const term = H.terminals[0]?.pos || H.holoTable.clone().add(new THREE.Vector3(3, 0, 0));
    const tm = this.marker(term.clone().setY(1.5), 'CALL');
    await this.waitInteract({ pos: term, radius: 1.8, text: 'ANSWER' });
    tm.remove();
    this.objectiveDone();
    await this.cutscene(async () => {
      this.music.play('tension');
      this.cine.cut(T.position.clone().add(new THREE.Vector3(-1.6, 1.7, 2.2)), T.position.clone().setY(1.6), 38);
      await this.say([
        { who: 'tony', text: 'Whoever you are, you have five seconds before my house sets you on fire.' },
        { who: 'caller', text: '(distorted) Relax. We\'ve been watching the Expo. You did well — for one man.' },
        { who: 'caller', text: 'A recruiting one. There are others like you, Mister Stark. We\'re putting together a team.' },
        { who: 'tony', text: 'I don\'t do teams.' },
        { who: 'caller', text: 'You will. Talk soon.' },
      ]);
      this.cine.cut(H.holoTable.clone().add(new THREE.Vector3(-3, 3, 3)), H.holoTable.clone().setY(1), 50);
      await this.wait(1.4);
      this.ui.titleCard('TO BE CONTINUED', 'CHAPTER 3 · THE AVENGERS', 'In development');
      await this.wait(3.6);
      this.ui.hideCard();
      await this.fadeOut(1.6);
    });
  }
}

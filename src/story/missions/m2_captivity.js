import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildCave } from '../env/cave.js';
import { dressWorkshop } from '../env/workshop.js';
import { makeCharacter } from '../actors/human.js';
import { WalkerController } from '../ctl/walker.js';
import { crate, starkMissile } from '../actors/props.js';
import { easeOut } from '../sched.js';

// ---------------------------------------------------------------------------
// MISSION 2 — CAPTIVITY
// Tony wakes in the cave with an electromagnet in his chest. He meets Yinsen,
// is shown the stolen Stark arsenal and ordered to build the missile. Then
// he explores the cell under camera surveillance, finds what he can actually
// use, and lays out a different plan.
// Fail: suspicion maxes out (loitering at the gate / staring down cameras).
// ---------------------------------------------------------------------------
export default class CaptivityMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'explore'];
    this.summary = 'Tony and Yinsen have a plan — and it isn\'t a missile.';
    this.suspicion = 0;
  }

  async build() {
    const C = buildCave(this, {});
    this.C = C;
    await this.yield();
    this.W = dressWorkshop(this, { gateOpen: false });
    // the stockpile out by the cave mouth (seen during Raza's tour)
    for (let i = 0; i < 14; i++) {
      const c = crate(1.3, 0.85, 1.0, i % 4 === 0 ? 'stark' : 'green');
      c.position.set(-7 + (i % 5) * 1.5, Math.floor(i / 5) * 0.86, -84 + Math.floor(i / 5) * 0.2);
      c.rotation.y = (i % 3) * 0.05;
      this.add(c);
    }
    for (let i = 0; i < 4; i++) {
      const m = starkMissile(3.2);
      m.position.set(4 + i * 0.9, 0.3, -83);
      this.add(m);
    }
    // daylight spilling in at the mouth
    const sunIn = new THREE.SpotLight(0xffe2b0, 400, 40, 0.7, 0.6, 1.2);
    sunIn.position.set(0, 8, -96);
    sunIn.target.position.set(0, 0, -80);
    this.add(sunIn); this.add(sunIn.target);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(24, 9), new THREE.MeshBasicMaterial({ color: 0xfff2d8 }));
    glow.position.set(0, 4.5, -92.2);
    this.add(glow);

    // cast
    this.tony = this.actor(makeCharacter('tonyCaptive'), 'tony');
    this.yinsen = this.actor(makeCharacter('yinsen'), 'yinsen');
    this.raza = this.actor(makeCharacter('raza'), 'raza');
    this.raza.position.set(0, 0, -40);
    this.guards = [0, 1, 2, 3].map((i) => {
      const g = this.actor(makeCharacter('insurgent'), i === 0 ? 'guard' : null);
      g.giveRifle();
      g.state = 'hold';
      return g;
    });
    this.guards[0].position.set(-0.9, 0, -9); this.guards[0].heading = Math.PI;
    this.guards[1].position.set(0.9, 0, -10); this.guards[1].heading = Math.PI;
    this.guards[2].position.set(-4, 0, -36); this.guards[3].position.set(5, 0, -38);
    this.hum = this.sound('cave');
    this.gen = this.sound('engine');
  }

  tick(dt) {
    this.hum.set(0.25, 160);
    this.gen.set(0.05, 30);
    // suspicion: gate area and cameras
    if (this.exploring) {
      const p = this.tony.position;
      let rate = -6;
      if (p.z < -3.6) rate = 22;            // pressing against the gate
      for (const c of this.W.cams) {
        // standing right under a camera and staring into it
        const d = Math.hypot(c.pos.x - p.x, c.pos.z - p.z);
        if (d < 3) {
          const dir = new THREE.Vector3(); this.camera.getWorldDirection(dir);
          const to = c.pos.clone().sub(this.camera.position).normalize();
          if (dir.dot(to) > 0.95) rate = Math.max(rate, 16);
        }
      }
      this.suspicion = THREE.MathUtils.clamp(this.suspicion + rate * dt, 0, 100);
      this.ui.meter('sus', 'GUARD SUSPICION', this.suspicion / 100, this.suspicion > 60 ? '#ff5340' : '#ffb648', null, this.suspicion > 75);
      if (rate > 0 && !this._warned && this.suspicion > 35) {
        this._warned = true;
        this.bark('guard', 'Hey! Back to work! Away from the gate!', { priority: true });
        this.guards[0].state = 'aim';
        setTimeout(() => { this._warned = false; this.guards[0].state = 'hold'; }, 6000);
      }
      if (this.suspicion >= 100) this.fail('The guards grew suspicious and dragged Yinsen away. Stay away from the gate and don\'t stare down the cameras.');
    }
  }

  async run(cp) {
    this.music.play('somber');
    const T = this.tony, Y = this.yinsen;
    if (cp === 'start') {
      // ---------------- wake up ----------------
      await this.cutscene(async () => {
        // lying on his back on the cot (body pivots at the feet)
        T.position.set(6.4, 0.5, 4.6);
        T.pose = 'unconscious';
        T.heading = 0;
        T.body.rotation.x = Math.PI / 2;
        T.body.position.set(0, 0.12, -0.95);
        Y.position.set(5.4, 0, 4.9);
        Y.state = 'work';
        Y.face(new THREE.Vector3(6.4, 0, 4.9));
        const eye = T.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0, 0.18, 0));
        this.cine.cut(eye, Y.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0, 0.3, 0)), 75);
        this.cine.handheld = 2.5;
        this.cine.roll = 0.15;
        this.ui.setFade(1);
        // blurry heartbeat fade-in
        for (let i = 0; i < 3; i++) { await this.fadeIn(0.5); await this.fadeOut(0.4); }
        await this.fadeIn(1.6);
        this.sfx.zap();
        await this.say([
          { who: 'tony', text: '...Where — what is this? What\'s in my chest?' },
          { who: 'yinsen', text: 'Easy. Don\'t pull at the wires. That is the only thing keeping you alive.' },
        ]);
        this.cine.roll = 0;
        // sit up
        T.pose = null; T.body.rotation.x = 0; T.body.position.set(0, 0, 0);
        T.state = 'sit';
        T.position.set(6.4, 0.0, 4.6);
        T.heading = -Math.PI / 2;
        this.cine.cut(new THREE.Vector3(4.3, 1.5, 2.6), new THREE.Vector3(5.9, 1.1, 4.4), 45);
        this.cine.handheld = 0.8;
        await this.say([
          { who: 'yinsen', text: 'There are shell fragments in your chest. I took out what I could. The rest are drifting toward your heart.' },
          { who: 'yinsen', text: 'So I gave you a magnet — an electromagnet, wired to a car battery. It holds them in place. For now.' },
          () => this.cine.move({ to: new THREE.Vector3(7.5, 2.6, 0.5), look: this.W.cams[0].pos, dur: 2.5, fov: 40 }),
        ]);
      });

      // ---------------- talk to Yinsen ----------------
      this._enablePlayer();
      T.position.set(6.0, 0, 3.6);
      this.player.setYaw(Math.PI * 0.8);
      Y.position.set(4.2, 0, 2.2); Y.state = 'idle'; Y.face(T.position);
      this.objective('Talk to Yinsen');
      await this.waitInteract({ pos: Y.position, radius: 2, text: 'Talk to Yinsen' });
      await this.cutscene(async () => {
        T.face(Y.position); Y.face(T.position); T.lookAt(Y.headWorld(new THREE.Vector3())); Y.lookAt(T.headWorld(new THREE.Vector3()));
        this._overShoulder(T, Y);
        await this.say([
          { who: 'tony', text: 'Where are we? Who are these people?' },
          { who: 'yinsen', text: 'Mountains. Caves. The men outside have many names and one business — they buy your weapons. All of them.' },
          { who: 'yinsen', text: 'And now they have bought you.' },
        ]);
        this.objectiveDone();
        // guards bang on the gate
        this.sfx.hammer(); this.sfx.hammer();
        this.bark('guard', 'Stand up! Both of you!', { priority: true });
        this.W.setGate(true);
        await this.wait(1.4);
      });

      // ---------------- Raza's tour ----------------
      this.objective('Follow the guards');
      await this.cutscene(async () => {
        const g0 = this.guards[0], g1 = this.guards[1];
        T.state = 'idle'; Y.state = 'idle';
        T.lookAt(null); Y.lookAt(null);
        // walk out together: escorted down the corridor
        this.cine.follow(() => T.position, new THREE.Vector3(2.2, 2.1, 4.2), new THREE.Vector3(0, 1.3, -2), 2.5);
        await this._walkGroup([[T, 0, -1], [Y, 0.9, 0.4], [g0, -0.8, -3], [g1, 0.8, -3.2]], [new THREE.Vector3(0, 0, -4), new THREE.Vector3(0, 0, -30), new THREE.Vector3(-1, 0, -60), new THREE.Vector3(0, 0, -80)], 2.2);
        this.raza.position.set(-2.5, 0, -82.5); this.raza.state = 'idle'; this.raza.face(T.position);
        T.face(new THREE.Vector3(0, 0, -86));
        this.cine.cut(new THREE.Vector3(5, 2.2, -78), new THREE.Vector3(-1, 1.5, -84), 42);
        this.music.play('tension');
        await this.say([
          { who: 'raza', text: 'Mr. Stark. The most famous weapons maker in the world. Look — your work. All of it, ours.', gesture: 1 },
          () => this.cine.move({ to: new THREE.Vector3(-3, 3.5, -76), look: new THREE.Vector3(0, 0.6, -84), dur: 4, fov: 50 }),
          { who: 'raza', text: 'You will build us the missile you showed the Americans. The Jericho. Everything you need is here.' },
          { who: 'tony', text: 'And when it\'s done, you\'ll let me go. That\'s the deal?' },
          () => { this.cine.cut(new THREE.Vector3(-3.6, 1.7, -80.5), this.raza.headWorld(new THREE.Vector3()), 35); },
          { who: 'raza', text: 'Build it, and we will talk about freedom. Refuse, and the magnet in your chest is the least of your problems.' },
        ]);
        await this.fadeOut(1.2);
        // back in the cell
        T.position.set(-2, 0, 1.8); Y.position.set(-3.6, 0, 2.6);
        for (const [g, p] of [[g0, [-0.9, -9]], [g1, [0.9, -10]]]) { g.position.set(p[0], 0, p[1]); g.heading = Math.PI; g.speed = 0; g.state = 'hold'; }
        this.raza.position.set(-4, 0, -38);
        this.W.setGate(false);
        this.cine.cut(new THREE.Vector3(1.5, 2.2, 5.5), new THREE.Vector3(-2.6, 1.1, 2), 45);
        await this.fadeIn(1.2);
        T.face(Y.position); Y.face(T.position); Y.state = 'crossed';
        await this.say([
          { who: 'yinsen', text: 'He will not let you go. He will not let me go either. You know this.' },
          { who: 'tony', text: 'Yeah. So let\'s see what they gave us to work with.' },
        ]);
      });
      this.checkpoint('explore');
    } else {
      this.ui.setFade(1);
      T.position.set(-2, 0, 1.8); Y.position.set(-3.6, 0, 2.6); Y.state = 'crossed';
      this.fadeIn(1);
    }

    // ---------------- exploration ----------------
    this.music.play('somber');
    this._enablePlayer();
    this.player.setYaw(0.3);
    this.exploring = true;
    this.objective('Investigate the cell for anything useful', '0/4');
    this.ui.toast('STAY AWAY FROM THE GATE · THE CAMERAS ARE WATCHING');
    const found = new Set();
    const inspect = (id, pos, text, lines) => this.interact({
      pos, radius: 1.8, text,
      onUse: async () => {
        T.lookAt(pos.clone().setY(1));
        for (const l of lines) this.bark(l.who, l.text, { priority: false });
        found.add(id);
        this.objectiveCount(`${found.size}/4`);
        this.ui.toast(`FOUND: ${id.toUpperCase()}`);
        setTimeout(() => T.lookAt(null), 2500);
      },
    });
    const its = [
      inspect('Stark arsenal', this.W.crates, 'Inspect the weapon crates', [
        { who: 'tony', text: 'Mortars, rifles, launchers... all mine. Serial numbers filed off — sloppy job.' },
]),
      inspect('palladium', this.W.missilePos, 'Inspect the missiles', [
        { who: 'tony', text: 'Each of these has a few grams of palladium in the warhead.' },
]),
      inspect('scrap & tools', new THREE.Vector3(-6.2, 0, 4.8), 'Inspect the scrap metal', [
        { who: 'tony', text: 'Steel sheet, rebar, a forge, a welder that\'s older than me. Workable.' }]),
      inspect('generator', new THREE.Vector3(6.6, 0, 5.2), 'Inspect the generator', [
        { who: 'tony', text: 'Diesel generator, pumps, hoses. Fuel, pressure... and fire.' }]),
    ];
    await this.until(() => found.size >= 4);
    its.forEach((i) => i.remove());
    this.objectiveDone();
    // cameras hint (bonus, not required)
    this.bark('yinsen', 'Whatever you are planning — do it at the bench. Where they expect you to work.');

    // ---------------- the plan ----------------
    this.objective('Go to the workbench and plan with Yinsen');
    const mk = this.marker(new THREE.Vector3(-4.2, 1.2, 3.6), 'BENCH');
    Y.state = 'idle';
    Y.position.set(-5.2, 0, 2.4);
    await this.waitInteract({ pos: new THREE.Vector3(-4.2, 0, 2.9), radius: 1.6, text: 'Sketch the plan' });
    mk.remove();
    this.exploring = false;
    this.ui.meter('sus', '', null);
    await this.cutscene(async () => {
      T.position.set(-4.2, 0, 2.8); T.face(new THREE.Vector3(-4.2, 0, 3.6)); T.state = 'work';
      Y.position.set(-5.3, 0, 2.6); Y.face(new THREE.Vector3(-4, 0, 3.5)); Y.state = 'idle';
      this.W.blueprint.visible = true;
      this.cine.cut(new THREE.Vector3(-3.6, 2.1, 2.5), this.W.blueprint.position.clone(), 50);
      this.cine.move({ to: new THREE.Vector3(-3.8, 1.7, 3.0), look: this.W.blueprint.position.clone(), dur: 5, fov: 38, ease: easeOut });
      this.music.play('wonder');
      await this.say([
        { who: 'yinsen', text: 'That is not a missile.' },
        { who: 'tony', text: 'No. It\'s a suit. Iron plate, a power source in the chest, flame units, and a way out of here.' },
        { who: 'tony', text: 'First I build a better reactor. Then the rest of me.' },
        () => { T.state = 'idle'; T.face(Y.position); Y.face(T.position); this._overShoulder(Y, T); },
        { who: 'tony', text: 'Then we make it look like a missile. Hand me that hammer.' },
      ]);
      await this.fadeOut(1.5);
    });
  }

  _enablePlayer() {
    if (!this.player) {
      const c = new WalkerController(this, this.tony, { walk: 1.5, run: 3.2, health: 100 });
      c.onStep = () => this.sfx.thud(null, 0.05);
      this.player = c;
    }
    this.tony.state = 'idle';
    this.tony.pose = null;
    this.story.setWantsLock(true);
  }

  _overShoulder(a, b) {
    const pa = a.headWorld(new THREE.Vector3()), pb = b.headWorld(new THREE.Vector3());
    const dir = pb.clone().sub(pa).setY(0).normalize();
    const side = new THREE.Vector3(-dir.z, 0, dir.x);
    this.cine.cut(pa.clone().addScaledVector(dir, -0.9).addScaledVector(side, 0.45).setY(pa.y + 0.1), pb.clone().setY(pb.y - 0.05), 40);
  }

  // move several actors along a path keeping a formation offset
  async _walkGroup(members, path, speed) {
    for (const goal of path) {
      await this.every((dt) => {
        let done = true;
        for (const [h, ox, oz] of members) {
          const tgt = goal.clone().add(new THREE.Vector3(ox, 0, oz));
          const d = tgt.clone().sub(h.position).setY(0);
          const L = d.length();
          if (L > 0.3) {
            done = false;
            d.normalize();
            h.position.addScaledVector(d, Math.min(L, speed * dt));
            h.heading = Math.atan2(-d.x, -d.z);
            h.speed = speed;
          } else h.speed = 0;
        }
        return done;
      });
    }
    for (const [h] of members) h.speed = 0;
  }
}

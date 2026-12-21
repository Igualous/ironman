import * as THREE from 'three';
import { Human } from '../actors/human.js';
import { WalkerController } from '../ctl/walker.js';
import { wearDef } from '../ctl/suit.js';
import { ExpoMission, MK6 } from '../ch2/expobase.js';
import { ARENA_C } from '../ch2/sets/expo.js';
import { easeInOut } from '../sched.js';
import '../ch2/whiplash.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 5 — EXPO NIGHT
// The Expo at full swing. Tony walks the promenade (crowds, pavilions, the
// orrery), then takes a seat at the Dynamics presentation, where a rival
// contractor unveils his drone army. Mid-show the frames are overridden by
// the whip-wielder (alive after all): screens go red, the frames turn on the
// audience, and the Expo starts coming apart around them.
//   A  walk the Expo, visit two pavilions
//   B  the presentation (cutscene) → the override
//   C  the Mark VI drops in; draw the frames off the panicking audience
// ---------------------------------------------------------------------------
export default class ExpoNightMission extends ExpoMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'attack'];
    this.summary = 'The arena emptied without a single fatality. Then every frame in the Expo woke up at once.';
    this.deathHint = 'The Mark VI went down in the arena. Stay between the frames and the crowd, and keep moving.';
  }

  async build() {
    await this.buildExpo({ arenaCrowd: true });
    this.tony = this.actor(new Human({ outfit: 'tonyTux', look: 'tony', name: 'tony' }), 'tony');
    this.hammer = this.actor(new Human({ outfit: 'hammer', look: 'hammer', name: 'hammer' }), 'hammer');
    this.hammer.position.copy(this.H.stage).add(new THREE.Vector3(0, 0, 4)); this.hammer.position.y = 1.6; this.hammer.heading = Math.PI;
    this.crowdHum = this.sound('wind');
  }

  missionTick() {
    this.crowdHum?.set?.(this.expoPanic ? 0.12 : 0.05);
    if (this.attack && this.ctl) {
      const lost = Math.min(1, this.civHits / 45);
      this.ui.meter('civ', 'AUDIENCE SAFETY', 1 - lost, lost > 0.7 ? '#ff5340' : '#7dffa8', Math.round((1 - lost) * 100) + '%', lost > 0.7);
      if (lost >= 1 && !this.failed) this.fail('Too many people were hurt in the arena. Engage the frames that break off toward the crowd first.');
    }
  }

  async run(cp) {
    const ci = this.cpIndex(cp);
    if (ci === 0) {
      await this._intro();
      await this._walk();
      await this._presentation();
      this.checkpoint('attack');
    } else {
      this._stageDrones();
      this._override(true);
      this._panic();
      this.ui.setFade(1);
    }
    await this._suitDrop(ci > 0);
    await this._arenaFight();
    if (this.failed) return;
    await this._outro();
  }

  async _intro() {
    const H = this.H;
    this.tony.position.set(4, 0, 150); this.tony.heading = 0;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.music.play('wonder');
      this.cine.cut(new THREE.Vector3(70, 60, 220), new THREE.Vector3(0, 10, 40), 50);
      await this.fadeIn(1.6);
      this.ui.titleCard('CHAPTER 2 · MISSION 5', 'EXPO NIGHT', 'Stark Expo · opening week');
      this.cine.move({ to: new THREE.Vector3(30, 30, 90), look: new THREE.Vector3(0, 16, 0), dur: 6, fov: 46 });
      this._fireworks(6);
      await this.wait(4);
      this.ui.hideCard();
      this.cine.cut(this.tony.position.clone().add(new THREE.Vector3(-2.4, 1.7, -3.2)), this.tony.position.clone().setY(1.6), 40);
      await this.say([
        { who: 'jarvis', text: 'Attendance is at record levels, sir. And the Dynamics presentation begins in twenty minutes.' },
        { who: 'tony', text: 'My competitor, at my Expo, selling robots built from parts I found in a dead man\'s garage. Wouldn\'t miss it.' },
      ]);
    });
    void H;
  }

  _fireworks(n) {
    for (let i = 0; i < n; i++) {
      this.sched.wait(i * 0.5 + Math.random() * 0.4).then(() => {
        const p = new THREE.Vector3((Math.random() - 0.5) * 120, 70 + Math.random() * 40, -40 + Math.random() * 120);
        const c = new THREE.Color().setHSL(Math.random(), 0.9, 0.6);
        this.fx.burst(p, 60, { speed: 22, color: c, size: 3, lifetime: 1.4, gravity: 6, spread: 1 });
        this.audio.explosion?.(false, p);
      }).catch(() => {});
    }
  }

  async _walk() {
    const H = this.H;
    const ctl = new WalkerController(this, this.tony, { walk: 1.8, run: 4.4 });
    ctl.onStep = () => this.sfx.thud(null, 0.02);
    this.player = ctl;
    this.story.setWantsLock(true);
    this.music.play('wonder');
    const picks = [H.pavilions[5], H.pavilions[3], H.pavilions[7]].filter(Boolean);
    const lines = {
      'STARK INDUSTRIES': [{ who: 'jarvis', text: 'Your own pavilion, sir. The clean-energy model is drawing the largest crowd of the week.' }, { who: 'tony', text: 'As it should.' }],
      'HALCYON AEROSPACE': [{ who: 'jarvis', text: 'Halcyon\'s orbital tug. Their thrust numbers are optimistic by roughly thirty percent.' },],
      'SOLACE ROBOTICS': [{ who: 'jarvis', text: 'Solace sold its actuator line last quarter. The buyer was a Dynamics subsidiary.' },],
      'AXION COMMUNICATIONS': [{ who: 'jarvis', text: 'Axion\'s satellite relay. They are bidding on the frames\' encrypted command links.' },],
      'ORION SYSTEMS': [{ who: 'jarvis', text: 'Orion\'s holographic theatre. They borrowed rather freely from your Expo keynote.' },],
      'TERRAN AGRITECH': [{ who: 'jarvis', text: 'Vertical farming. Unusually, nobody here wants to weaponise it.' },],
    };
    this.objective('Walk the Expo — visit two pavilions', '0/2');
    this.ui.toast('WASD WALK · SHIFT RUN · E INTERACT');
    let n = 0;
    const its = [], mks = [];
    for (const pv of [H.pavilions[0], ...picks]) {
      const mk = this.marker(pv.door.clone().setY(2 + mks.length * 1.3), pv.name);
      mks.push(mk);
      its.push(this.interact({ pos: pv.door, radius: 4, text: 'VISIT ' + pv.name, onUse: async () => { mk.remove(); await this.say(lines[pv.name] || [{ who: 'jarvis', text: 'A fine pavilion, sir.' }]); n++; this.objectiveCount(`${n}/2`); } }));
    }
    await this.until(() => n >= 2);
    its.forEach((i) => i.remove()); mks.forEach((m) => m.remove());
    this.objectiveDone();
    this.objective('Head to the Dynamics presentation in the arena');
    const mk = this.marker(H.arenaEntrance.clone().setY(2), 'ARENA');
    await this.until(() => this.tony.position.distanceTo(H.arenaEntrance) < 8);
    mk.remove();
    this.objectiveDone();
  }

  _stageDrones() {
    const H = this.H;
    // the fleet needs a suit for targets: create it hidden, give control later
    if (!this.ctl) {
      this.makeSuit(H.arenaEntrance.clone().setY(60), Math.PI);
      this.ctl.player.group.visible = false;
      this.player = this.walker || this.player;
    }
    this.onStage = [];
    for (let row = 0; row < 2; row++) for (let i = 0; i < 5; i++) {
      const p = H.stage.clone().add(new THREE.Vector3(-12 + i * 6, 0, -2 - row * 4));
      const d = this.fleet.spawn('trooper', p, { heading: Math.PI, dormant: true, label: 'DYNAMICS FRAME' });
      if (d) this.onStage.push(d);
    }
  }

  async _presentation() {
    const H = this.H, T = this.tony;
    this.walker = this.player;
    this._stageDrones();
    await this.cutscene(async () => {
      this.music.play('tension');
      T.position.copy(ARENA_C).add(new THREE.Vector3(0, 0.8, 31.2)); T.heading = Math.PI; T.state = 'sit';
      for (const a of H.audience) this.crowd.set(a, 4);
      this.cine.cut(ARENA_C.clone().add(new THREE.Vector3(14, 11, 36)), H.stage.clone().setY(3), 44);
      await this.fadeIn(0.8);
      this.cine.move({ to: H.stage.clone().add(new THREE.Vector3(6, 2.2, 12)), look: this.hammer.position.clone().setY(3), dur: 6, fov: 38 });
      for (const a of H.audience) if (Math.random() < 0.6) this.crowd.set(a, 5);
      await this.say([
        { who: 'hammer', text: 'Ladies and gentlemen, you were promised the future of defence tonight. I don\'t do promises. I do deliveries.' },
        { who: 'hammer', text: 'Unmanned. Untiring. Unbelievably affordable. The Dynamics Sentinel line!' },
      ]);
      // the frames power up on cue
      for (const d of this.onStage) { d.opts.dormant = false; d.state = 'stagger'; d.stT = 0; d.stagger = 99; }
      this.cine.cut(H.stage.clone().add(new THREE.Vector3(0, 2.2, 10)), H.stage.clone().setY(3), 36);
      for (const a of H.audience) this.crowd.set(a, 5);
      this._fireworks(3);
      await this.wait(1.8);
      this.cine.cut(T.position.clone().add(new THREE.Vector3(1.2, 1.4, -1.8)), T.position.clone().setY(T.position.y + 1.3), 34);
      await this.say([{ who: 'jarvis', text: 'Sir. The frames are receiving a second command stream. It is not coming from the stage.' }]);
      this._override(false);
      this.cine.cut(H.stage.clone().add(new THREE.Vector3(-8, 3, 14)), H.stage.clone().setY(4), 44);
      this.cine.shake?.(0.3);
      await this.say([{ who: 'vanko', text: '(over the speakers) Your future, Mister Stark. I built it for you.' }]);
      await this.wait(0.6);
      // panic
      this._panic();
      T.state = 'idle';
      await this.wait(1.4);
      await this.fadeOut(0.6);
    });
  }

  _panic() {
    const H = this.H;
    this.expoPanic = true;
    for (const a of H.audience) { this.crowd.set(a, 3); a.goal = H.exits[Math.floor(Math.random() * 3)].clone().add(new THREE.Vector3((Math.random() - 0.5) * 20, 0, (Math.random() - 0.5) * 20)); a.speed = 3.5 + Math.random() * 2; a.pos.y = 0; }
    this.crowd.panic(H.stage, 200, H.exits);
  }

  _override(instant) {
    const H = this.H;
    for (const s of H.screens) s.material.color.setRGB(1, 0.2, 0.15);
    this.setDamage(0.4);
    this.sfx.zap();
    if (!instant) this.story.hud.alert?.('OVERRIDE', 'crit', 2);
    for (const d of this.onStage || []) { d.stagger = 99; d.role = Math.random() < 0.4 ? 'raider' : 'assault'; d.eye.setRGB(1, 0.05, 0.02); }
  }

  async _suitDrop(fromCp) {
    const H = this.H;
    const pos = ARENA_C.clone().add(new THREE.Vector3(4, 0, 22));
    this.tony.root.visible = false;
    if (this.ctl) { this.ctl.player.group.visible = true; this.ctl.place(pos, 0); }
    else this.makeSuit(pos, 0);
    const ctl = this.ctl;
    this.player = ctl;
    ctl.enabled = false;
    await this.cutscene(async () => {
      this.cine.cut(pos.clone().add(new THREE.Vector3(3.5, 1.6, 3.5)), pos.clone().setY(1.2), 38);
      await this.fadeIn(fromCp ? 1 : 0.5);
      wearDef(ctl.player, MK6(), { animate: true });
      this.fx.ring(pos.clone().setY(1), new THREE.Color(0.8, 0.9, 1), 4, 0.6);
      this.cine.orbit({ center: pos, radius: 3.4, height: 1.5, a0: 0.4, a1: 2.2, dur: 2.6, fov: 36, lookY: 1.2 });
      this.bark('jarvis', 'Mark VI deployed. Triangular core, full thrust envelope.', { priority: true });
      await this.wait(2.8);
      this.cine.cut(pos.clone().add(new THREE.Vector3(-2, 1.2, 4)), H.stage.clone().setY(3), 40);
      await this.say([{ who: 'tony', text: 'Show\'s over, folks. Exits are that way. Robots — this way.' }]);
    });
    this.story.setWantsLock(true);
  }

  async _arenaFight() {
    const H = this.H, F = this.fleet;
    this.attack = true;
    this.music.play('action');
    this.objective('Draw the frames off the audience — destroy them', null);
    this.ui.toast('LMB REPULSOR (PUNCH ON GROUND) · RMB UNIBEAM · E MICRO-MISSILES · Q DODGE · R GUARD');
    for (const d of this.onStage || []) { d.stagger = 0.2; d.stT = 0; }
    await this.wait(5);
    this.bark('jarvis', 'Air units incoming over the bowl. Some of them are tracking the crowd.');
    this.flyIn(5, ARENA_C, { raid: 0.5, alt: 18 });
    await this.until(() => F.living.length <= 3 || this.failed);
    if (this.failed) return;
    this.dropTroopers(4, ARENA_C.clone().add(new THREE.Vector3(0, 0, 50)), 20, { raid: 0.5 });
    this.setDamage(0.6);
    await this.until(() => F.living.length === 0 || this.failed);
    if (this.failed) return;
    this.objectiveDone();
    this.attack = false;
    this.ui.hideMeters?.();
  }

  async _outro() {
    const H = this.H;
    this.music.play('tension');
    await this.cutscene(async () => {
      const p = this.ctl.position.clone();
      this.cine.cut(new THREE.Vector3(40, 50, -120), new THREE.Vector3(0, 10, -20), 50);
      for (let i = 0; i < 8; i++) {
        const q = new THREE.Vector3((Math.random() - 0.5) * 100, 0, -120 + Math.random() * 220);
        this.sched.wait(i * 0.35).then(() => { this.fx.explosion(q.clone().setY(3), 1.6, true); this.audio.explosion(true, q); }).catch(() => {});
      }
      this.setDamage(0.8);
      await this.say([
        { who: 'jarvis', text: 'Every frame on the Expo grounds just activated. Forty-plus units, and a heavy contingent in the cargo halls.' },
        { who: 'tony', text: 'Where\'s he running them from?' },
        { who: 'jarvis', text: 'Triangulating. Somewhere south — the Garden of Lights.' },
        { who: 'tony', text: 'Then we go through the Expo to get there. Start the evacuation broadcast.' },
      ]);
      void p; void H;
      await this.fadeOut(1.2);
    });
  }
}

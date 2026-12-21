import * as THREE from 'three';
import { Mission } from '../mission.js';
import { Ch2Suit } from '../ch2/suitctl.js';
import { ArcRenderer, Breakables, Shots, CH2_SUITS } from '../ch2/kit.js';
import { DroneFleet } from '../ch2/drones.js';
import { buildProving, groundPG } from '../ch2/sets/proving.js';
import '../ch2/cast.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 4 — PROVING GROUND
// A demonstration day at a Stark test range turns into the first field test
// of the stolen combat frames. Five stages:
//   1 drop      infantry frames rappel in on jets and rush the control bunker
//   2 swarm     aerial frames go for the radar mast and the fuel farm
//   3 flank     a larger infantry wave that uses the blast walls, flanks,
//               and leapfrogs between cover
//   4 siege     a heavy siege frame (armoured front, exposed exhaust stack)
//   5 all in    two heavies with air cover and infantry
// The bunker has a health bar; fuel tanks and barriers are destructible.
// ---------------------------------------------------------------------------
export default class ProvingMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'stage3', 'stage5'];
    this.summary = 'The range is scorched but the bunker held. The frames carried no markings — and the same reactor cell as the ones in the foundry.';
    this.tickers = [];
  }

  async build() {
    this.arcs = new ArcRenderer(this.scene);
    this.props = new Breakables(this);
    this.shots = new Shots(this, { arcs: this.arcs, cap: 200 });
    this.H = buildProving(this);
    await this.yield();
    this._props();
    this.timeLabel = '11:05';
    this.weatherLabel = 'CLEAR · 31°C';
    this.wind = this.sound('wind');
    this.wind.set?.(0.08);
  }

  _props() {
    const H = this.H;
    // fuel tanks: chain explosions that hurt drones (and the player)
    H.tanks.forEach((p) => {
      this.props.add({ center: p.clone().setY(3.5), r: 3.6, hp: 180, kind: 'tank', enemyHits: true, onBreak: () => {
        this.fx.explosion(p.clone().setY(4), 3, true); this.audio.explosion(true, p); this.cine.shake?.(0.7);
        this.ctl?.targets.splash(p, 12, 220);
        if (this.ctl && this.ctl.position.distanceTo(p) < 12) this.ctl.takeDamage(20, p.clone());
        this.props.blast(p, 11, 400);
        let t = 0; const fire = p.clone().setY(5);
        this.sched.every((dt) => { t += dt; if (Math.random() < dt * 12) this.fx.smoke(fire.clone(), new THREE.Vector3(0, 5, 0), 3, 0.4, 0.05); if (Math.random() < dt * 14) this.fx.spawn(fire.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 0, (Math.random() - 0.5) * 4)), new THREE.Vector3(0, 4, 0), new THREE.Color(1, 0.5, 0.15), 4, 0.7); return t > 40; }).catch(() => {});
        this.tankLost = (this.tankLost || 0) + 1;
      } });
    });
    // jersey barriers: small cover that crumbles
    const geo = new THREE.BoxGeometry(3.2, 1.1, 0.7);
    const mat = new THREE.MeshStandardMaterial({ color: 0xd4d0c6, roughness: 0.9 });
    H.barriers.forEach((b) => {
      const m = new THREE.Mesh(geo, mat); m.position.copy(b.pos).setY(0.55); m.rotation.y = b.ry; m.castShadow = true; m.receiveShadow = true; this.add(m);
      const box = this.world.addBox(b.pos.x, 0, b.pos.z, 2.4, 1.1, 2.4, 'prop');
      H.cover.push(b.pos.clone().add(new THREE.Vector3(Math.cos(b.ry), 0, -Math.sin(b.ry)).multiplyScalar(1.2)));
      this.props.add({ center: b.pos.clone().setY(0.6), r: 1.5, hp: 120, kind: 'barrier', onBreak: () => {
        this.world.remove(box); this.scene.remove(m);
        this.fx.debris?.(b.pos.clone().setY(0.6), 1.2); this.fx.dust?.(b.pos.clone(), 1.2);
      } });
    });
  }

  _makeSuit(pos) {
    const ctl = new Ch2Suit(this, CH2_SUITS.mk4, { healthMul: 2.2 });
    ctl.place(pos, Math.PI);
    ctl.onDeath = () => this.fail('The Mark IV went down. Stay mobile, use the blast walls, and hit heavy frames in the exhaust stack on their backs.');
    this.ctl = ctl; this.player = ctl;
    const F = this.fleet = new DroneFleet(this, { targets: ctl.targets, shots: this.shots, arcs: this.arcs });
    F.cover = this.H.cover;
    F.warm(['trooper', 'aerial', 'heavy']);
    F.dmgMul = 0.7;
    // raiders go for the bunker when the suit is far away
    const bunker = this.H.bunker;
    this.bunkerHp = this.bunkerHp ?? 1;
    F.civ = () => [{ pos: bunker, onHit: () => { this.bunkerHp = Math.max(0, this.bunkerHp - 0.0035); if (Math.random() < 0.3) this.fx.sparks(bunker.clone().add(new THREE.Vector3((Math.random() - 0.5) * 18, 2 + Math.random() * 3, -7))); } }];
    return ctl;
  }

  tick(dt) {
    for (let i = this.tickers.length - 1; i >= 0; i--) if (this.tickers[i](dt)) this.tickers.splice(i, 1);
    if (this.fleet && this.player) this.fleet.update(dt, this.player);
    if (this.H.dish) this.H.dish.rotation.y += dt * 0.4;
    if (this.defend) {
      this.ui.meter('bunker', 'CONTROL BUNKER', this.bunkerHp, this.bunkerHp < 0.3 ? '#ff5340' : '#6fe3ff', Math.round(this.bunkerHp * 100) + '%', this.bunkerHp < 0.3);
      if (this.bunkerHp <= 0 && !this.failed) this.fail('The control bunker fell. Thin out the frames that break off toward it — they target it whenever you stray far.');
    }
    this.shots.update(dt, this.player);
    this.arcs.update(dt, this.camera);
  }

  // spawns ------------------------------------------------------------
  _ring(n, r, y = 0, a0 = Math.random() * 6) { return Array.from({ length: n }, (_, i) => { const a = a0 + i / n * Math.PI * 2 * 0.5; return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r); }); }
  _troopers(n, { flank = 0.3, raid = 0.3, center = new THREE.Vector3(0, 0, -20), r = 45 } = {}) {
    const a0 = Math.random() * Math.PI * 2;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * Math.PI * 0.9;
      const p = center.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)); p.y = groundPG(p.x, p.z);
      const d = this.fleet.spawn('trooper', p, { drop: true, heading: a });
      if (!d) continue;
      d.role = Math.random() < flank ? 'flank' : Math.random() < raid ? 'raider' : 'assault';
    }
  }
  _aerials(n, { raid = 0.3 } = {}) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const p = new THREE.Vector3(Math.cos(a) * 260, 60 + Math.random() * 30, Math.sin(a) * 260);
      const d = this.fleet.spawn('aerial', p, { enter: true, enterTo: new THREE.Vector3(Math.cos(a) * 40, 25 + Math.random() * 15, Math.sin(a) * 40) });
      if (d && Math.random() < raid) d.role = 'raider';
    }
  }
  _heavy(p) {
    p.y = groundPG(p.x, p.z);
    return this.fleet.spawn('heavy', p, { drop: true, heading: Math.atan2(-(0 - p.x), -(0 - p.z)) });
  }
  async _clear(min = 0) { await this.until(() => this.fleet.living.length <= min || this.failed); }

  // ===================== script =====================
  async run(cp) {
    const ci = this.cpIndex(cp);
    if (ci === 0) await this._intro();
    else { this._makeSuit(new THREE.Vector3(-20, 0, 0)); this.ui.setFade(1); this.fadeIn(1); }
    this.defend = true;
    this.music.play('action');
    const F = this.fleet;
    let total = 0, killed = 0;
    F.onKill = () => { killed++; };
    if (ci === 0) {
      // ---- stage 1: the drop ----
      this.objective('Stage 1 · Stop the infantry frames dropping on the range', null);
      this.ui.toast('LMB REPULSOR (PUNCH ON GROUND) · RMB UNIBEAM · E MICRO-MISSILES · Q DODGE · R GUARD');
      this._troopers(6, { flank: 0.2, raid: 0.4 });
      await this.wait(2);
      this.bark('jarvis', 'Six frames on jets. Two of them are heading straight for the bunker.');
      await this._clear(); if (this.failed) return;
      this.objectiveDone();
      // ---- stage 2: the swarm ----
      this.bark('rhodey', 'Tony, radar\'s painting a swarm coming in from the north. Fast movers.');
      this.objective('Stage 2 · Clear the aerial swarm before it hits the radar and fuel farm');
      this._aerials(9, { raid: 0.35 });
      await this.wait(3);
      this.bark('jarvis', 'They bank hard when you line them up. Lead the shot or use the missiles.');
      await this._clear(); if (this.failed) return;
      this.objectiveDone();
      this.checkpoint('stage3');
    }
    if (ci <= 1) {
      // ---- stage 3: flanking infantry ----
      this.objective('Stage 3 · Break the flanking assault');
      this.bark('jarvis', 'Ten infantry frames. They are coordinating — two groups circling wide.');
      this._troopers(5, { flank: 0.6, raid: 0.2, r: 60 });
      await this.wait(3);
      this._troopers(5, { flank: 0.5, raid: 0.3, r: 55, center: new THREE.Vector3(-20, 0, 30) });
      await this.wait(4);
      await this._clear(); if (this.failed) return;
      this.objectiveDone();
      // ---- stage 4: siege ----
      this.music.play('boss');
      this.objective('Stage 4 · Take down the siege frame — hit the exhaust stack on its back');
      const h = this._heavy(new THREE.Vector3(40, 0, -60));
      await this.wait(1.5);
      this.bark('jarvis', 'Heavy frame. The front plating shrugs off repulsors. Its exhaust stack, however, does not.');
      this._troopers(3, { flank: 0.4, raid: 0.2 });
      await this.until(() => (h?.dead) || this.failed);
      if (this.failed) return;
      await this._clear();
      this.objectiveDone();
      this.checkpoint('stage5');
    }
    // ---- stage 5: all in ----
    this.music.play('action');
    this.objective('Stage 5 · Hold the range: two siege frames with air cover');
    this.bark('rhodey', 'Two more heavies on the runway! And air cover. Tony, this is a whole army!');
    const h1 = this._heavy(new THREE.Vector3(120, 0, -30));
    const h2 = this._heavy(new THREE.Vector3(-90, 0, -70));
    this._aerials(6, { raid: 0.3 });
    await this.wait(6);
    this._troopers(4, { flank: 0.5, raid: 0.3 });
    await this.until(() => (h1?.dead && h2?.dead && F.living.length <= 3) || this.failed);
    if (this.failed) return;
    await this._clear();
    this.objectiveDone();
    this.defend = false;
    this.ui.hideMeters?.();
    total = killed;
    await this._outro(total);
  }

  async _intro() {
    const H = this.H;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.music.play('tension');
      const ctl = this._makeSuit(H.bunker.clone().add(new THREE.Vector3(14, 0, -14)));
      this.cine.cut(new THREE.Vector3(-90, 30, 90), new THREE.Vector3(0, 6, 0), 46);
      await this.fadeIn(1.4);
      this.ui.titleCard('CHAPTER 2 · MISSION 4', 'PROVING GROUND', 'Stark Industries test range · high desert');
      this.cine.move({ to: new THREE.Vector3(-50, 12, 40), look: H.bunker.clone().setY(3), dur: 5, fov: 40 });
      await this.wait(3.2);
      this.ui.hideCard();
      await this.say([
        { who: 'rhodey', text: 'Range is green. The observers want to see the Mark IV fly the course, not hear you talk about it.' },
        { who: 'jarvis', text: 'Sir — eleven unregistered contacts dropping from high altitude. Same reactor signature as the foundry frames.' },
      ]);
      // the frames come down on their jets (seen from the bunker roof)
      this._troopers(0);
      this.cine.cut(H.bunker.clone().add(new THREE.Vector3(6, 9, 4)), new THREE.Vector3(0, 30, -40), 50);
      await this.wait(1.6);
      this.bark('rhodey', 'Everybody inside the bunker! Tony—');
      this.bark('tony', 'On it.', { delay: 1.2 });
      await this.wait(2);
      void ctl;
    });
  }

  async _outro(n) {
    this.music.play('somber');
    await this.cutscene(async () => {
      const p = this.ctl.position.clone();
      this.cine.cut(p.clone().add(new THREE.Vector3(-5, 2.4, 5)), p.clone().setY(p.y + 1.3), 42);
      await this.say([
        { who: 'jarvis', text: `${n} frames down. No identifiers, no serial plates — but the reactor cells match the foundry schematics exactly.` },
        { who: 'rhodey', text: 'Somebody just tested an army on your range, in front of a room full of generals.' },
        { who: 'tony', text: 'And they all watched it lose. That was the point — this was a sales demo.' },
        { who: 'jarvis', text: 'The Expo opens in three days, sir. Every defence contractor in the country will be there.' },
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

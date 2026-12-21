import * as THREE from 'three';
import { Mission } from '../mission.js';
import { Human } from '../actors/human.js';
import { makeCharacter } from '../actors/human.js';
import { WalkerController } from '../ctl/walker.js';
import { wearDef } from '../ctl/suit.js';
import { Ch2Suit } from '../ch2/suitctl.js';
import { ArcRenderer, Breakables, Shots, CH2_SUITS, TEAMS, flat } from '../ch2/kit.js';
import { Vanko, WhipFighter } from '../ch2/whiplash.js';
import { raceCar, sedan, splitVehicle } from '../ch2/vehicles.js';
import { buildMonaco, ARENA, CASE_POS, groundAt } from '../ch2/sets/monaco.js';
import { easeInOut, easeOut, easeIn } from '../sched.js';
import '../ch2/cast.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 1 — THE RIVIERA CIRCUIT
// A historic street race. A man in work clothes walks onto the track wearing
// a home-made power harness and cuts the leading car in half with an energy
// whip. Tony is out of his car and on foot:
//   A  reach Happy's car at the pit exit (the portable Mark V case) while
//      the whips cut cars and barriers around you — use cover
//   B  fight him in the Mark V (portable unit: low-altitude thrust only)
//      dodge lashes, jump sweeps, stay off electrified ground/rails, punish
//      the recharge after a ground slam, watch out for anchored lamp posts
//   C  he snares the suit with both whips: break free (A/D, timed SPACE,
//      F to yank him in), then finish the fight against overcharged whips
// Fail: Tony killed on foot / the Mark V destroyed.
// ---------------------------------------------------------------------------
export default class MonacoMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'suit', 'snare'];
    this.summary = 'The harness is scrap and its builder is in custody. Whoever he is, he knew exactly how an arc reactor works.';
    this.tickers = [];
  }

  async build() {
    const q = this.story.quality.p;
    this.arcs = new ArcRenderer(this.scene);
    this.props = new Breakables(this);
    this.shots = new Shots(this, { arcs: this.arcs });
    const set = buildMonaco(this, { crowdCap: q.peds });
    this.set = set;
    this.rails = set.rails;
    await this.yield();
    // ---- the race: five cars, Tony's white/red #9 in second ----
    this.racers = [];
    const liv = [TEAMS[1], { color: 0xe8e8ea, accent: 0xb01818 }, TEAMS[0], TEAMS[3], TEAMS[2]];
    liv.forEach((t, i) => {
      const c = raceCar({ color: t.color, accent: t.accent, number: i === 1 ? 9 : 20 + i });
      for (const mesh of c.shadowMeshes) mesh.castShadow = true;
      c.root.rotation.y = -Math.PI / 2;  // facing +X
      c.root.position.set(-400, 0, 0);
      this.add(c.root);
      this.racers.push(c);
    });
    this.tonyCar = this.racers[1];
    // Happy's sedan with the case, at the pit exit
    this.happyCar = sedan({ color: 0x14161a });
    this.happyCar.root.position.copy(CASE_POS).add(new THREE.Vector3(3, 0, -1.5)); this.happyCar.root.rotation.y = -Math.PI / 2;
    this.add(this.happyCar.root);
    this.world.addBox(CASE_POS.x + 3, 0, CASE_POS.z - 1.5, 4.8, 1.5, 2.2, 'car');
    const caseG = new THREE.Group();
    const cb = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.18), new THREE.MeshPhysicalMaterial({ color: 0x8a8e94, metalness: 1, roughness: 0.25, clearcoat: 0.5 }));
    cb.castShadow = true; caseG.add(cb);
    const hd = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.015, 6, 12, Math.PI), flat(0x222222)); hd.position.y = 0.26; caseG.add(hd);
    caseG.position.copy(CASE_POS).setY(0.24); caseG.rotation.y = 0.4;
    this.add(caseG); this.caseObj = caseG;
    // safety car + medical car on the track side (cover / breakables)
    this.breakCar(sedan({ color: 0xd8d8d8, lights: true, roof: 'SAFETY' }), new THREE.Vector3(58, 0, 3.5), -Math.PI / 2);
    this.breakCar(sedan({ color: 0xf4f4f4, lights: true, roof: 'MEDICAL' }), new THREE.Vector3(-14, 0, -3.8), Math.PI / 2 + 0.3);
    // people
    this.tony = new Human({ outfit: 'tonyRace', look: 'tony', name: 'tony' });
    this.actor(this.tony, 'tony');
    this.tony.position.set(-400, 0, 20);
    this.pepper = this.actor(makeCharacter('pepper'), 'pepper'); this.pepper.position.set(CASE_POS.x + 5.5, 0, CASE_POS.z - 4); this.pepper.face(CASE_POS);
    this.happy = this.actor(new Human({ outfit: 'agent', look: 'bald', name: 'happy', build: 1.15 }), 'happy'); this.happy.position.set(CASE_POS.x + 1.5, 0, CASE_POS.z + 1); this.happy.face(ARENA);
    // Vanko
    this.vanko = new Vanko();
    this.add(this.vanko.root);
    this.vanko.attachCables(this.scene);
    this.vanko.position.set(22, 0, 9.4);
    this.vanko.heading = 0;
    this.dlg.register('vanko', this.vanko);
    this.fighter = new WhipFighter(this, this.vanko, { hp: 1700, reach: 8.2, tempo: 1, walk: 2.3, ground: groundAt });
    this.fighter.anchors = set.anchors;
    this.fighter.allow = new Set(['lash', 'anchor', 'slice']);
    this.fighter.onRecharge = () => { if (!this._rcTold) { this._rcTold = true; this.ui.toast('HIS WHIPS ARE RECHARGING — HIT HIM NOW'); } this.story.hud.alert('WHIPS RECHARGING · WINDOW OPEN', 'warn', 1.6); };
    this.fighter.onTelegraph = (k) => { if (k === 'sweep' && this.ctl && this.player === this.ctl) this.story.hud.alert('SWEEP INCOMING · JUMP / DODGE (Q)', 'crit', 0.9); if (k === 'nova') this.story.hud.alert('DISCHARGE · BACK OFF', 'crit', 0.8); };
    this.fighter.onAnchor = () => this.bark('jarvis', ['He is using the lamp posts as relays, sir.', 'Current through the structure — keep clear of the post.'][Math.floor(Math.random() * 2)]);
    this.timeLabel = '14:20';
    this.weatherLabel = 'CLEAR · 24°C';
    this.engine = this.sound('engine');
    this.wind = this.sound('wind');
  }

  // a parked/crashed vehicle that cover-hides, takes damage and splits
  breakCar(v, pos, ry) {
    v.root.position.copy(pos); v.root.rotation.y = ry;
    this.add(v.root);
    const box = this.world.addBox(pos.x, 0, pos.z, Math.abs(Math.sin(ry)) * 4.6 + 2, 1.4, Math.abs(Math.cos(ry)) * 4.6 + 2, 'car');
    const b = this.props.add({
      center: pos.clone().setY(0.7), r: 2.0, hp: 260, car: true, kind: 'car',
      onBreak: (at) => {
        this.world.remove(box);
        const dir = at ? new THREE.Vector3().subVectors(pos, at).setY(0).normalize() : new THREE.Vector3(1, 0, 0);
        this.tickers.push(splitVehicle(v, dir, this.fx, { power: 7, ground: groundAt, scene: this.scene }));
        this.fx.explosion(pos.clone().setY(1), 1.4, true);
        this.audio.explosion(true, pos);
        this.cine.shake?.(0.6);
        this.crowd?.panic(pos, 30);
        // burning wreck for a while
        let t = 0; const fire = pos.clone().setY(0.8);
        this.sched.every((dt) => { t += dt; if (Math.random() < dt * 14) this.fx.smoke(fire.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2)), new THREE.Vector3(0, 3, 0), 1.6, 0.35, 0.06); if (Math.random() < dt * 20) this.fx.spawn(fire.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.5, 0, (Math.random() - 0.5) * 1.5)), new THREE.Vector3(0, 3, 0), new THREE.Color(1, 0.5, 0.15), 2.5, 0.6); return t > 25; }).catch(() => {});
      },
    });
    return b;
  }

  tick(dt) {
    for (let i = this.tickers.length - 1; i >= 0; i--) if (this.tickers[i](dt)) this.tickers.splice(i, 1);
    if (this.fightOn) {
      this.fighter.update(dt, this.player);
      if (this.vTarget) {
        this.vanko.j.spine.getWorldPosition(this.vTarget.position);
        this.vTarget.position.y += 0.2;
      }
      if (this.ctl && this.player === this.ctl) this.story.hud.setBoss(this.fighter.hp / this.fighter.max);
    } else this.fighter.update(dt, this.player || { position: new THREE.Vector3(), takeDamage() {} });
    // the harness core breathes with the whips
    const v = this.vanko;
    if (v.coreMat) {
      const e = this.fighter.energy * (this.fighter.recharge > 0 ? 0.35 : 1) * (v.gearOn ? 1 : 0.05);
      v.coreMat.emissiveIntensity = (3 + Math.sin(this.time * 9) * 0.8) * e * (this.flicker ? (Math.random() < 0.4 ? 0.1 : 1) : 1);
      v.coreLight.intensity = 1.2 * e;
    }
    this.shots.update(dt, this.player);
    this.arcs.update(dt, this.camera);
  }

  // ===================== script =====================
  async run(cp) {
    const ci = this.cpIndex(cp);
    if (ci === 0) {
      await this._intro();
      this.checkpoint('start', true);
      const ok = await this._onFoot();
      if (!ok) return;
      await this._suitUp();
      this.checkpoint('suit');
    } else {
      this._wreckTrack();
      this._makeSuit(new THREE.Vector3(60, 0, -4));
      this.ui.setFade(1); this.fadeIn(1);
    }
    const F = this.fighter;
    if (ci <= 1) {
      this._startFight(1);
      this.objective('Stop the whip-wielder — dodge, fly low, strike after his slams');
      this.ui.toast('SPACE×2 FLY LOW & KEEP DISTANCE · LMB REPULSOR (PUNCH ON GROUND) · RMB UNIBEAM · E MISSILE · Q DODGE · R GUARD');
      F.floor = F.max * 0.55;
      await this.until(() => F.hp <= F.max * 0.555);
      await this._snare();
      if (this.failed) return;
      this.checkpoint('snare');
    } else {
      this._startFight(2);
      F.hp = F.max * 0.5;
    }
    // ---- phase 2: overcharged whips ----
    this._startFight(2);
    this.objective('Finish it — his harness is overloading');
    F.floor = 0;
    await this.until(() => F.hp <= 1);
    await this._finale();
  }

  // ------------------------------------------------------------------ intro
  async _intro() {
    const cars = this.racers;
    const v = this.vanko;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.music.play('tension');
      // cars spread on the straight, rushing +X out of the tunnel
      const lane = [0.5, -1.6, 2.0, -2.4, 1.2];
      const start = [-205, -222, -238, -255, -270];
      cars.forEach((c, i) => c.root.position.set(start[i], 0, lane[i]));
      this.engine.set(0.5, 90);
      let speed = 55;
      const drive = (dt) => { for (const c of cars) if (!c.stopped) c.root.position.x += speed * dt; };
      const driver = this.onUpdate(drive);
      this.cine.cut(new THREE.Vector3(-150, 26, 60), new THREE.Vector3(-210, 2, 0), 40);
      await this.fadeIn(1.2);
      this.ui.titleCard('CHAPTER 2 · IRON MAN 2', 'GRAND PRIX DE LA RIVIERA', 'Historic street circuit · Côte d\'Azur');
      this.cine.move({ to: new THREE.Vector3(-90, 9, 22), look: new THREE.Vector3(-140, 1, 0), dur: 4, fov: 34 });
      this.bark('announcer', 'Out of the tunnel, and the Stark car is right on the leader\'s gearbox!');
      await this.wait(3.5);
      this.ui.hideCard();
      // the man at the fence
      this.cine.cut(new THREE.Vector3(26, 1.7, 13.5), v.position.clone().setY(1.6), 30);
      v.setAct('ready', 0.5);
      await this.wait(1.4);
      v.position.set(22, 0, 6.2);
      this.cine.move({ to: new THREE.Vector3(18, 1.2, 10), look: v.position.clone().setY(1.5), dur: 2.5, fov: 26 });
      this.fighter.ignite(true);
      this.sfx.zap(); this.audio.explosion?.(false, v.position);
      await this.wait(1.2);
      this.fighter.enabled = false;
      // the leader arrives: lash and cut (pack re-staged just out of shot)
      const lead = cars[0];
      const strikeX = 14;
      cars.forEach((c, i) => c.root.position.set(strikeX - 70 - i * 13, 0, lane[i]));
      speed = 52;
      await this.until(() => lead.root.position.x > strikeX - 30);
      this.cine.cut(new THREE.Vector3(30, 2.6, 12), new THREE.Vector3(10, 1, 0), 42);
      v.setAct('windR', 1);
      const w = this.fighter.whips.right;
      w.tip = w.hand.clone().add(new THREE.Vector3(0, 3, 2)); w.tipK = 0.15;
      await this.until(() => lead.root.position.x > strikeX - 3);
      v.setAct('strikeR', 1);
      w.tip = lead.root.position.clone().add(new THREE.Vector3(4, 0.3, -3)); w.tipK = 0.5;
      await this.wait(0.12);
      lead.stopped = true;
      this.tickers.push(splitVehicle(lead, new THREE.Vector3(1, 0, 0), this.fx, { power: 11, ground: groundAt, scene: this.scene }));
      this.fx.explosion(lead.root.position.clone().setY(1), 1.6, true);
      this.audio.explosion(true, lead.root.position);
      this.arcs.crawl(lead.root.position.clone(), 3, { n: 8, life: 0.6, color: new THREE.Color(0.5, 0.75, 1) });
      this.cine.shake?.(1);
      this.set.crowd.panic(new THREE.Vector3(20, 0, 12), 60);
      w.tip = null; w.tipK = 0;
      // Tony swerves and spins into the pit wall
      const tc = this.tonyCar.root;
      this.tonyCar.stopped = true;
      const p0 = tc.position.clone(), r0 = tc.rotation.y;
      this.cine.cut(new THREE.Vector3(2, 1.4, 6.5), new THREE.Vector3(12, 0.6, -3), 38);
      this.tween(1.3, (t) => { tc.position.set(p0.x + t * 34, 0, p0.z + (-4.2 - p0.z) * easeOut(t)); tc.rotation.y = r0 + t * 2.8; }, easeOut).catch(() => {});
      speed = 30;
      await this.wait(1.3);
      this.fx.dust?.(tc.position.clone(), 2); this.sfx.thud(tc.position, 2);
      for (const c of cars.slice(2)) c.stopped = true;
      // the others pile into the barriers
      cars.slice(2).forEach((c, i) => { const q0 = c.root.position.clone(); this.tween(0.9, (t) => { c.root.position.x = q0.x + t * 20; c.root.position.z = q0.z + t * (i % 2 ? -3 : 3); c.root.rotation.y = -Math.PI / 2 + t * (i % 2 ? 1.2 : -1.2); }, easeOut).catch(() => {}); });
      this.engine.set(0, 60);
      this.driverOff = driver;
      await this.wait(1.0);
      // Tony climbs out
      this.tony.position.copy(tc.position).add(new THREE.Vector3(0, 0, 2.2)).setY(0);
      this.tony.face(v.position);
      this.cine.cut(this.tony.position.clone().add(new THREE.Vector3(-2.6, 1.6, 2.2)), this.tony.position.clone().setY(1.4), 40);
      await this.say([
        { who: 'tony', text: 'That... was not a racing incident.' },
        { who: 'vanko', text: 'Stark! You built your house on my family\'s work. Today the house falls.' },
      ]);
      this.cine.cut(this.tony.position.clone().add(new THREE.Vector3(1.5, 1.7, -3)), v.position.clone().setY(1.5), 34);
      await this.say([
        { who: 'happy', text: '(radio) Boss! Pit exit — I\'ve got the case! Run!' },
      ], { radio: true });
      this.updaters.splice(this.updaters.indexOf(driver), 1);
      // crashed cars become cover / breakables
      for (const c of cars.slice(1)) this._adoptWreck(c);
    });
  }

  _adoptWreck(c) {
    const pos = c.root.position.clone();
    this.props.add({
      center: pos.clone().setY(0.5), r: 1.8, hp: 200, car: true, kind: 'car',
      onBreak: (at) => {
        this.world.remove(box);
        this.tickers.push(splitVehicle(c, at ? new THREE.Vector3().subVectors(pos, at).setY(0).normalize() : new THREE.Vector3(1, 0, 0), this.fx, { power: 6, ground: groundAt, scene: this.scene }));
        this.fx.explosion(pos.clone().setY(0.8), 1.1);
        this.audio.explosion(false, pos);
      },
    });
    const box = this.world.addBox(pos.x, 0, pos.z, 3.4, 1.1, 3.4, 'car');
  }

  // checkpoint restart: put the wrecks where the intro left them
  _wreckTrack() {
    const spots = [[30, -4.2, 1.2], [6, 3.4, -0.6], [-6, -3.1, -2.1], [-20, 2.8, -1.1]];
    this.racers.forEach((c, i) => {
      if (i === 0) { c.root.visible = false; return; }
      const s = spots[i - 1];
      c.root.position.set(s[0], 0, s[1]); c.root.rotation.y = s[2]; c.stopped = true;
      this._adoptWreck(c);
    });
    this.set.crowd.panic(new THREE.Vector3(20, 0, 12), 80);
    this.fighter.ignite(true);
    this.vanko.position.set(20, 0, 0);
    this.caseObj.visible = false;
  }

  // ------------------------------------------------------------------ on foot
  async _onFoot() {
    const F = this.fighter;
    const ctl = new WalkerController(this, this.tony, { walk: 2.0, run: 5.2, health: 100, regen: 8, regenDelay: 4 });
    ctl.setYaw(Math.atan2(-(CASE_POS.x - this.tony.position.x), -(CASE_POS.z - this.tony.position.z)));
    ctl.onStep = () => this.sfx.thud(null, 0.06);
    this.player = ctl;
    this.story.setWantsLock(true);
    let dead = false;
    ctl.onDeath = () => { dead = true; };
    this.fightOn = true;
    F.enabled = true;
    F.cfg.dmg = 1.5;
    F.cfg.tempo = 0.85;
    F.allow = new Set(['lash', 'anchor', 'slice', 'slam']);
    F.weights = { lash: 3, slam: 1, sweep: 0, anchor: 2, blast: 0, hop: 0, smash: 0 };
    F.gap = 1.5;
    this.music.play('action');
    this.objective('Reach Happy at the pit exit — use the wrecks and barriers as cover');
    this.ui.toast('SHIFT SPRINT · C CROUCH · CROSS THE PIT WALL AT THE GAP');
    const gap = this.marker(new THREE.Vector3(36, 1, -8.4), 'PIT WALL GAP', 'way');
    const mk = this.marker(CASE_POS.clone().setY(1.2), 'THE CASE');
    this.bark('jarvis', 'Sir, the case is past the gap in the pit wall, north-east. The whips cannot cut through solid cover — use it.');
    let reached = false;
    this.interact({ pos: CASE_POS, radius: 2.2, text: 'Grab the case', onUse: () => { reached = true; } });
    let nag = 6;
    await this.every((dt) => {
      nag -= dt;
      if (nag < 0) { nag = 9; { const L = ['Tony, move!', 'Keep low, Boss, he\'s right behind you!', 'Behind the cars, Tony!']; const i = Math.floor(Math.random() * 3); this.bark(i === 1 ? 'happy' : (Math.random() < 0.5 ? 'happy' : 'pepper'), L[i]); } }
      if (ctl.position.z < -9 && gap) gap.remove();
      return dead || reached;
    });
    mk.remove(); gap.remove?.();
    if (dead) { this.fail('Tony was cut down on foot. Keep cars and barriers between you and the whips, and keep sprinting.'); return false; }
    this.objectiveDone();
    F.enabled = false;
    F.mode = 'idle'; F.atk = null;
    for (const k of ['left', 'right']) { F.whips[k].tip = null; F.whips[k].anchor = null; }
    return true;
  }

  // ------------------------------------------------------------------ suit up
  _makeSuit(pos) {
    const ctl = new Ch2Suit(this, CH2_SUITS.mk5, { ceiling: 9, healthMul: 2.8, bounds: { center: ARENA, radius: 110 } });
    ctl.place(pos, Math.PI / 2);
    ctl.onDeath = () => this.fail('The Mark V was torn apart. Jump or dodge his sweeps, keep off electrified ground, and strike right after he slams both whips down.');
    this.ctl = ctl;
    this.player = ctl;
    this.tony.root.visible = false;
    this.vTarget = ctl.targets.add({ position: new THREE.Vector3(), radius: 0.75, label: 'VANKO', onDamage: (a, hp) => this.fighter.damage(a, hp) });
    return ctl;
  }

  async _suitUp() {
    const F = this.fighter;
    await this.cutscene(async () => {
      this.music.play('heroic');
      const tp = this.tony.position.clone();
      this.tony.face(F.pos);
      this.cine.cut(tp.clone().add(new THREE.Vector3(3, 1.4, 2.5)), tp.clone().setY(1.1), 38);
      this.caseObj.position.copy(tp).add(new THREE.Vector3(0, 0.3, -0.6));
      await this.say([]);
      await this.wait(0.3);
      // the case unfolds around him: plate-by-plate assembly
      this.caseObj.visible = false;
      const ctl = this._makeSuit(tp.clone());
      ctl.enabled = false;
      ctl.player.yaw = this.tony.heading;
      ctl.player.group.rotation.y = this.tony.heading;
      wearDef(ctl.player, CH2_SUITS.mk5, { animate: true });
      this.fx.ring(tp.clone().setY(1), new THREE.Color(0.8, 0.9, 1), 4, 0.6);
      this.cine.orbit({ center: tp, radius: 3.6, height: 1.5, a0: this.tony.heading + 0.4, a1: this.tony.heading + 2.4, dur: 2.6, fov: 36, lookY: 1.2 });
      await this.wait(2.0);
      this.bark('jarvis', 'Mark V online. Portable unit — thrust is limited to low altitude.', { priority: true });
      await this.wait(0.8);
      this.cine.cut(tp.clone().add(new THREE.Vector3(-2, 1.0, 4)), F.pos.clone().setY(1.5), 40);
      await this.say([{ who: 'tony', text: 'You came all this way to ruin my race? Let\'s talk about that.' }]);
      ctl.player.group.rotation.y = ctl.player.yaw;
    });
    this.happy.state = 'idle'; this.pepper.state = 'idle';
    this.happy.position.set(CASE_POS.x + 30, 0, CASE_POS.z - 2); this.pepper.position.set(CASE_POS.x + 32, 0, CASE_POS.z - 3);
  }

  _startFight(phase) {
    const F = this.fighter;
    this.fightOn = true;
    F.enabled = true;
    F.cfg.dmg = phase === 1 ? 0.8 : 1;
    this.story.setWantsLock(true);
    this.story.hud.showBoss('WHIPLASH');
    this.music.play('boss');
    if (phase === 1) {
      F.cfg.tempo = 1;
      F.allow = new Set(['lash', 'slam', 'sweep', 'anchor', 'nova', 'slice']);
      F.weights = { lash: 3, slam: 2, sweep: 2, anchor: 1.5, blast: 0, hop: 0, smash: 0 };
      F.energy = 1;
    } else {
      F.cfg.tempo = 1.25;
      F.cfg.reach = 9;
      F.cfg.dmg = 1.1;
      F.energy = 1.5;
      F.allow = new Set(['lash', 'slam', 'sweep', 'anchor', 'nova', 'slice']);
      F.weights = { lash: 3, slam: 2.5, sweep: 2.5, anchor: 1.5, blast: 0, hop: 0, smash: 0 };
    }
  }

  // ------------------------------------------------------------------ snare
  async _snare() {
    const F = this.fighter, ctl = this.ctl;
    // wait for a clean moment (not mid-attack), then the double lash
    await this.until(() => F.mode !== 'atk', 4);
    F.mode = 'idle'; F.atk = null;
    await this.cutscene(async () => {
      const P = ctl.position;
      ctl.player.velocity.set(0, 0, 0);
      if (P.y - groundAt(P.x, P.z) > 1) ctl.player.position.y = groundAt(P.x, P.z);
      // he stands off at whip range
      const away = new THREE.Vector3().subVectors(F.pos, P).setY(0).normalize();
      F.pos.copy(P).addScaledVector(away, 6.5).setY(0);
      F.startGrab(ctl);
      this.sfx.zap(); this.audio.explosion?.(false, P);
      this.cine.cut(P.clone().add(new THREE.Vector3(-away.z * 4, 2, away.x * 4)).addScaledVector(away, -2), P.clone().lerp(F.pos, 0.5).setY(1.3), 40);
      await this.say([{ who: 'jarvis', text: 'Both whips are wrapped around the suit. Power is draining, sir!' }, { who: 'vanko', text: 'You feel it? Every drop of your power... I take back.' }]);
    }, { letterbox: false });
    // ---- the escape sequence ----
    const ui = this.ui;
    let stage = 0, loosen = 0, lastKey = '', windowOk = 0, tries = 0, done = false;
    const drain = () => ctl.takeDamage(4, F.pos.clone().setY(1.2));
    this.onKey = (code) => {
      if (stage === 0 && (code === 'KeyA' || code === 'KeyD')) {
        if (code !== lastKey) { loosen += 0.075; lastKey = code; this.sfx.weldTick(); ctl.player.shake = 0.3; }
        return true;
      }
      if (stage === 1 && code === 'Space') {
        if (windowOk) { stage = 2; this.sfx.success(); } else { tries++; this.sfx.error(); drain(); drain(); }
        return true;
      }
      if (stage === 2 && code === 'KeyF') { done = true; return true; }
      return code === 'KeyQ' || code === 'Space';
    };
    let ph = 0, dtick = 0;
    await this.every((dt) => {
      dtick += dt;
      if (dtick > 0.5) { dtick = 0; drain(); }
      if (!ctl.alive) return true;
      if (stage === 0) {
        loosen = Math.max(0, loosen - dt * 0.12);
        ui.meter('snare', 'LOOSEN THE WHIPS', loosen, '#8fd0ff', 'ALTERNATE A / D');
        ui.prompt('A D', 'Twist against the coils');
        if (loosen >= 1) { stage = 1; ui.toast('WAIT FOR THE CURRENT TO DIP — THEN SPACE'); }
      } else if (stage === 1) {
        ph += dt * 2.2;
        const v = 0.5 + 0.5 * Math.sin(ph);
        windowOk = v < 0.16 ? 1 : 0;
        F.energy = 0.4 + v * 1.4;
        ui.meter('snare', windowOk ? 'NOW!' : 'CURRENT', v, windowOk ? '#7dffa8' : '#ff8a50', windowOk ? 'PRESS SPACE' : 'WAIT FOR THE DIP', !windowOk);
        ui.prompt('SPACE', windowOk ? 'Thrusters — NOW!' : 'Wait for the dip...');
      } else if (stage === 2) {
        F.energy = 0.5;
        ui.meter('snare', 'GRIP', 1, '#ffb648', 'F — PULL HIM IN');
        ui.prompt('F', 'Grab the whips and pull!');
      }
      return done;
    });
    this.onKey = null;
    ui.hideMeters(); ui.prompt();
    if (!ctl.alive) return;
    // ---- yank & counter ----
    await this.cutscene(async () => {
      const P = ctl.position.clone();
      this.cine.cut(P.clone().add(new THREE.Vector3(3, 1.6, 3)), P.clone().lerp(F.pos, 0.5).setY(1.2), 44);
      ctl.player.punch();
      const from = F.pos.clone();
      const to = P.clone().add(new THREE.Vector3().subVectors(from, P).setY(0).normalize().multiplyScalar(1.4));
      this.vanko.setAct('hurt', 1);
      await this.tween(0.35, (t) => { F.pos.lerpVectors(from, to, t); F.pos.y = Math.sin(t * Math.PI) * 0.8; }, easeIn);
      this.fx.sparks(to.clone().setY(1.4), new THREE.Color(1, 0.8, 0.5));
      this.sfx.thud(to, 1.6); this.cine.shake(0.6);
      const fly = to.clone().add(new THREE.Vector3().subVectors(to, P).setY(0).normalize().multiplyScalar(6));
      await this.tween(0.6, (t) => { F.pos.lerpVectors(to, fly, t); F.pos.y = Math.sin(t * Math.PI) * 1.2; }, easeOut);
      F.pos.y = 0;
      F.endGrab(ctl);
      this.fx.dust?.(F.pos.clone(), 1.5);
      F.hp = Math.min(F.hp, F.max * 0.5);
      await this.say([{ who: 'vanko', text: '(laughing, rising) Good. Now I go full power.' }]);
    }, { letterbox: false });
    F.stun = 2.5;
    this.bark('jarvis', 'His harness output is spiking. The whips will be faster now.', { priority: true });
  }

  // ------------------------------------------------------------------ finale
  async _finale() {
    const F = this.fighter, ctl = this.ctl, v = this.vanko;
    this.fightOn = false;
    F.enabled = false;
    this.story.hud.hideBoss();
    await this.cutscene(async () => {
      F.mode = 'idle'; F.atk = null;
      const P = ctl.position.clone().setY(0);
      const dir = new THREE.Vector3().subVectors(F.pos, P).setY(0).normalize();
      F.pos.copy(P).addScaledVector(dir, 3.2).setY(0);
      v.heading = Math.atan2(dir.x, dir.z);
      ctl.player.position.copy(P);
      ctl.player.yaw = Math.atan2(-dir.x, -dir.z);
      ctl.player.group.rotation.y = ctl.player.yaw;
      // the Mark V catches both whips and tears them from the gauntlets
      const side = new THREE.Vector3(-dir.z, 0, dir.x);
      this.cine.cut(P.clone().addScaledVector(side, 5).add(new THREE.Vector3(0, 1.8, 0)).addScaledVector(dir, 1.6), P.clone().addScaledVector(dir, 1.6).setY(1.3), 38);
      v.setAct('windBoth', 1);
      for (const k of ['left', 'right']) { const w = F.whips[k]; w.anchor = { point: ctl.position.clone().setY(1.3).addScaledVector(side, k === 'left' ? 0.35 : -0.35), node: w.n - 1 }; }
      this.sfx.zap();
      await this.wait(0.9);
      v.setAct('pull', 1);
      await this.say([]);
      ctl.player.punch();
      await this.wait(0.25);
      // overload: the harness core cracks, sparks, pieces fly
      this.flicker = true;
      F.energy = 2.2;
      const core = v.core.getWorldPosition(new THREE.Vector3());
      for (let i = 0; i < 10; i++) this.arcs.bolt(core.clone(), core.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2 - 0.5, (Math.random() - 0.5) * 3)), { life: 0.6, width: 0.07, branches: 2 });
      this.fx.burst(core, 60, { speed: 18, color: new THREE.Color(0.7, 0.85, 1), size: 2, lifetime: 0.7, gravity: 18 });
      this.fx.flash?.(core, 0x9fd0ff, 2, 0.4);
      this.audio.explosion(false, core);
      this.cine.shake(1);
      this.cine.cut(core.clone().addScaledVector(dir, -1.2).add(new THREE.Vector3(0, 0.3, 0)).addScaledVector(side, 1.2), core, 30);
      await this.wait(0.6);
      F.ignite(false);
      for (const k of ['left', 'right']) F.whips[k].anchor = null;
      v.gearOn = false;
      // pieces off the gauntlets and pack
      for (const part of [v.pack, v.emit.left, v.emit.right]) this._throwPart(part);
      this.fx.smoke(core.clone(), new THREE.Vector3(0, 2, 0), 1.2, 0.4, 0.1);
      v.setAct('kneel', 1);
      await this.wait(1.2);
      this.flicker = false;
      this.cine.cut(F.pos.clone().add(new THREE.Vector3(2.2, 1.0, 2.2)), F.pos.clone().setY(1.0), 36);
      await this.say([
        { who: 'vanko', text: '(coughing, smiling) You think this is the end? You only beat the prototype.' },
        { who: 'tony', text: 'Prototype of what?' },
        { who: 'vanko', text: 'Ask your father.' },
      ]);
      this.music.play('somber');
      await this.fadeOut(1.6);
    });
  }

  _throwPart(part) {
    const wp = part.getWorldPosition(new THREE.Vector3());
    this.scene.attach(part);
    part.position.copy(wp);
    const vel = new THREE.Vector3((Math.random() - 0.5) * 6, 5 + Math.random() * 3, (Math.random() - 0.5) * 6);
    let t = 0;
    this.sched.every((dt) => { t += dt; vel.y -= 20 * dt; part.position.addScaledVector(vel, dt); part.rotation.x += dt * 6; part.rotation.z += dt * 4; if (part.position.y < 0.1) { part.position.y = 0.1; vel.multiplyScalar(0.3); } return t > 3; }).catch(() => {});
    this.fx.sparks(wp, new THREE.Color(0.7, 0.85, 1));
  }

  dispose() {
    this.set?.crowd?.dispose();
    this.arcs?.dispose();
    super.dispose();
  }
}

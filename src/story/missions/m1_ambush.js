import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildDesert } from '../env/desert.js';
import { makeCharacter } from '../actors/human.js';
import { humvee, starkMissile, crate, technical } from '../actors/props.js';
import { WalkerController } from '../ctl/walker.js';
import { Squad } from '../ai/squad.js';
import { rockGeometry, mergeInto, M4 } from '../stage.js';
import { easeOut, easeIn } from '../sched.js';

// ---------------------------------------------------------------------------
// MISSION 1 — DESERT AMBUSH
// Tony rides in the middle humvee of a convoy after the weapons demo. The
// player looks around (points of interest trigger conversation), the convoy
// is hit by an IED and ridge fire, Tony climbs out and runs between boulders
// under fire until a Stark Industries shell lands beside him.
// Fail: Tony is killed during the run.
// ---------------------------------------------------------------------------
const ROAD = (z) => Math.sin(z * 0.006) * 18 + Math.sin(z * 0.017) * 4;
const SPEED = 9.5;
const START_Z = 640;
const AMBUSH_Z = 0;

export default class AmbushMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'onfoot'];
    this.summary = 'The convoy was destroyed. Tony Stark — wounded by his own company\'s weapon — has been taken.';
  }

  async build() {
    const D = buildDesert(this, { seed: 3, road: ROAD, valley: 34, wallHeight: 42, sunDir: new THREE.Vector3(-0.5, 0.75, 0.3) });
    this.D = D;
    this.timeLabel = '14:20';
    await this.yield();

    // convoy
    this.convoy = [0, 1, 2].map((i) => {
      const v = humvee({ turret: i !== 1 });
      this.add(v);
      return { v, s: START_Z - 18 + i * 18, gun: v.userData.gun, dead: false };
    });
    this.tonyCar = this.convoy[1];
    this.engine = this.sound('engine');
    this.wind = this.sound('wind');

    // passengers in Tony's humvee (local seat positions; humvee faces -Z)
    const car = this.tonyCar.v;
    const seat = (h, x, z) => { h.state = 'sit'; h.root.position.set(x, 0.93, z); h.heading = 0; car.add(h.root); this.actors.push(h); return h; };
    this.tony = seat(makeCharacter('tonySuit'), 0.45, 0.85);
    this.dlg.register('tony', this.tony);
    this.driver = seat(makeCharacter('soldier'), -0.45, -0.15);
    this.dlg.register('driver', this.driver);
    this.ramirez = seat(makeCharacter('soldier', { look: 'generic' }), 0.45, -0.15);
    this.dlg.register('soldier', this.ramirez);
    this.jimmy = seat(makeCharacter('soldier', { look: 'generic', height: 0.97 }), -0.45, 0.85);
    this.dlg.register('jimmy', this.jimmy);
    // gunners in the other vehicles' turrets
    for (const c of [this.convoy[0], this.convoy[2]]) {
      const g = makeCharacter('soldier');
      g.root.position.set(0, 1.45, 0.4);
      g.state = 'aim';
      c.v.add(g.root);
      this.actors.push(g);
      c.gunner = g;
    }

    // ambush site: boulder field on the right, insurgent ridge on the left
    const rx = ROAD(AMBUSH_Z);
    const coverRocks = [[5, -2, 1.6], [9, -12, 2.0], [14, -20, 1.8], [12, -30, 2.2], [19, -36, 2.0], [26, -46, 3.4], [30, -42, 3]];
    const rg = [0, 1, 2].map((i) => rockGeometry(1, { seed: 40 + i, detail: 3, squash: 0.75 }));
    const list = [];
    for (const [dx, dz, s] of coverRocks) {
      const x = rx + dx, z = AMBUSH_Z + dz, y = D.heightAt(x, z) - 0.25 * s;
      list.push({ geo: rg[list.length % 3], matrix: M4(x, y, z, dx, s * 0.9) });
      this.world.addBox(x, y, z, s * 1.35, s * 0.75 + 0.25 * s, s * 1.35, 'rock');
    }
    this.add(mergeInto(list, D.rockMat));
    this.goal = new THREE.Vector3(rx + 24, D.heightAt(rx + 24, AMBUSH_Z - 41), AMBUSH_Z - 41);
    // abandoned truck near the start (point of interest)
    const wreck = technical({ gun: false, color: 'rustCar' });
    const wz = START_Z - 230;
    wreck.position.set(ROAD(wz) - 11, D.heightAt(ROAD(wz) - 11, wz) - 0.3, wz);
    wreck.rotation.set(0.08, 1.9, 0.18);
    this.add(wreck);
    this.wreck = wreck;
    // signal glint on the ridge (point of interest / the ambushers' spotter)
    this.glint = new THREE.Mesh(new THREE.SphereGeometry(0.25, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    const gz = AMBUSH_Z - 120;
    this.glint.position.set(ROAD(gz) - 55, D.heightAt(ROAD(gz) - 55, gz) + 1.5, gz);
    this.add(this.glint);
    for (let i = 0; i < 4; i++) {
      const c = crate(1.1, 0.7, 0.8, i % 2 ? 'green' : 'stark');
      c.position.set(rx - 9 - i * 1.2, D.heightAt(rx - 9, AMBUSH_Z + 30), AMBUSH_Z + 30 + i * 0.4);
      c.rotation.y = i * 0.4;
      this.add(c);
    }

    // squad (ridge shooters spawn at the ambush)
    this.squad = new Squad(this);
    // while Tony is still in the humvee the ridge rakes the convoy itself
    this.carTarget = { position: new THREE.Vector3(), alive: true, isArmored: true, moving: false, takeDamage: () => this.sfx.ping(this.carTarget.position) };
    this.onUpdate((dt) => {
      const seated = !this.player || this.player === this.seatCtl;
      if (seated) this.carTarget.position.copy(this.tonyCar.v.position).add(_t2.set(0, -0.5, 0));
      this.squad.update(dt, seated ? this.carTarget : this.player);
    });
  }

  // convoy kinematics along the road
  _placeCar(c) {
    const z = c.s, x = ROAD(z);
    const h = this.D.heightAt(x, z);
    const ahead = ROAD(z - 2);
    c.v.position.set(x, h, z);
    c.v.rotation.set(0, Math.atan2(ahead - x, -2) + Math.PI, 0);
    // pitch with the road
    const hb = this.D.heightAt(x, z + 2), hf = this.D.heightAt(ahead, z - 2);
    c.v.rotation.x = Math.atan2(hf - hb, 4);
  }

  tick(dt) {
    for (const c of this.convoy) {
      if (!c.stopped) c.s -= SPEED * dt * (c.speedMul ?? 1);
      this._placeCar(c);
      // body roll on the bumps
      if (!c.stopped) { c.v.position.y += Math.sin(this.time * 9 + c.s) * 0.03; c.v.rotation.z = Math.sin(this.time * 4.3 + c.s) * 0.012; }
    }
    this.engine.set(this.convoy.some((c) => !c.stopped) ? 0.12 : 0, 46 + Math.sin(this.time * 2) * 4);
    this.wind.set(0.08, 420);
    this.glint.material.color.setScalar(0.6 + Math.max(0, Math.sin(this.time * 3.1)) * 6);
  }

  async run(cp) {
    this.music.play('tension');
    if (cp === 'onfoot') return this._runOnFoot(true);

    // -------- establishing shot --------
    for (const c of this.convoy) this._placeCar(c);
    await this.cutscene(async () => {
      const car = this.tonyCar.v;
      this.cine.cut(new THREE.Vector3(ROAD(START_Z - 150) + 30, 40, START_Z - 150), car.position.clone(), 40);
      await this.fadeIn(2);
      await this.card('IRON MAN: GENESIS', 'MISSION 1 · DESERT AMBUSH', 'KUNAR PROVINCE, AFGHANISTAN', 2.6);
      this.cine.follow(() => car.position, () => new THREE.Vector3(-14, 6, -16).applyAxisAngle(_UP, car.rotation.y), new THREE.Vector3(0, 1.2, 0), 1.5);
      await this.wait(3.5);
      // inside the cabin
      this.cine.track = null;
      // through the open side window, riding along with the humvee
      this.cine.track = () => {
        car.localToWorld(this.cine.pos.set(-0.05, 1.95, -0.2));
        this.tony.headWorld(this.cine.look).add(_t2.set(0, -0.08, 0));
      };
      this.cine.fov = 42;
      this.cine.handheld = 1.6;
      await this.say([
        { who: 'jimmy', text: 'Sir... permission to ask a question?' },
        { who: 'tony', text: 'You\'re driving me through a war zone, Private. Permission granted.' },
        { who: 'soldier', text: 'We were told not to bother you, Mr. Stark.' },
        { who: 'tony', text: 'Bother away. The demo\'s over, the missile went boom, I\'m in a great mood.' },
      ]);
    });

    // -------- look around (seated) --------
    this.seatCtl = new WalkerController(this, this.tony, {});
    this.seatCtl.lookOnly = true;
    this.seatCtl.externalMove = true;
    this.seatCtl.poseLock = true;
    this.seatCtl.update = (dt) => this._seatLook(dt);
    this.player = this.seatCtl;
    this.tony.j.head.visible = false;
    this.story.setWantsLock(true);
    this.objective('Look around while the convoy drives', '0/3');
    this.ui.toast('CLICK TO LOOK AROUND · MOUSE');
    const pois = [
      { obj: this.convoy[0].v, label: 'LEAD VEHICLE', line: [] },
      { obj: this.wreck, label: 'BURNED TRUCK', line: [] },
      { obj: this.glint, label: 'RIDGE', line: [{ who: 'tony', text: 'Something flashed up on that ridge. Mirror? Binoculars?' }, { who: 'driver', text: 'Probably a goat herder\'s tin can, sir. We\'ve got eyes on it.' }] },
    ];
    let seen = 0;
    const markers = pois.map((p) => this.marker(p.obj.position, p.label));
    const look = new THREE.Vector3(), to = new THREE.Vector3();
    const banter = [
    ];
    let banterDone = false;
    const done = new Set();
    let gaze = 0, gazeIdx = -1;
    await this.every((dt) => {
      // banter while looking around
      if (!banterDone && !this.dlg.busy && this.time > 8) { banterDone = true; for (const b of banter) this.bark(b.who, b.text); }
      this.camera.getWorldDirection(look);
      let best = -1;
      pois.forEach((p, i) => {
        if (done.has(i)) return;
        to.copy(p.obj.position).setY(p.obj.position.y + 1).sub(this.camera.position).normalize();
        if (to.dot(look) > 0.985) best = i;
      });
      if (best >= 0 && best === gazeIdx) gaze += dt; else { gaze = 0; gazeIdx = best; }
      if (gaze > 0.7 && best >= 0) {
        done.add(best);
        seen++;
        markers[best].remove();
        this.objectiveCount(`${seen}/3`);
        for (const l of pois[best].line) this.bark(l.who, l.text, { priority: true });
      }
      return (seen >= 3 && this.tonyCar.s < AMBUSH_Z + 120) || this.tonyCar.s < AMBUSH_Z + 14;
    });
    markers.forEach((m) => m.remove());
    this.objectiveDone();
    await this.until(() => this.tonyCar.s < AMBUSH_Z + 14);
    this.dlg.stop();

    // -------- AMBUSH --------
    const lead = this.convoy[0];
    this.fx.explosion(lead.v.position.clone().add(new THREE.Vector3(0, 1, 0)), 3, true);
    this.audio.explosion(true, lead.v.position);
    lead.dead = true;
    lead.v.rotation.z = 0.35;
    lead.gunner.kill(1);
    this.cine.shake(1.5);
    this.seatCtl.shake = 1.5;
    for (const c of this.convoy) { c.stopped = true; }
    this.music.play('action');
    this._smokePillar(lead.v.position.clone());
    this._spawnRidge();
    await this.wait(0.4);
    this.bark('driver', 'CONTACT LEFT! CONTACT LEFT!', { priority: true });
    await this.wait(1.2);
    this.bark('soldier', 'Stay in the vehicle, sir! Stay down!', { priority: true });
    await this.wait(1.5);
    // Ramirez gets out and is cut down; Jimmy follows
    await this.cutscene(async () => {
      const car = this.tonyCar.v;
      const wp = car.localToWorld(new THREE.Vector3(2.2, 0, -0.2));
      this.ramirez.root.removeFromParent();
      this.scene.add(this.ramirez.root);
      this.ramirez.position.copy(wp);
      this.ramirez.heading = car.rotation.y + Math.PI / 2;
      this.ramirez.state = 'aim';
      this.ramirez.giveRifle();
      this.cine.cut(car.localToWorld(new THREE.Vector3(6, 1.6, -5)), wp.clone().setY(wp.y + 1.2), 50);
      await this.wait(1.2);
      this.squad.alert();
      await this.wait(0.8);
      this.ramirez.kill(-1);
      this.fx.burst(wp.clone().setY(wp.y + 1.3), 8, { speed: 3, color: new THREE.Color(0.5, 0.05, 0.03), size: 0.4, lifetime: 0.4, gravity: -8 });
      await this.wait(1.2);
      this.cine.cut(this.tony.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0.6, 0.1, -0.9).applyAxisAngle(_UP, car.rotation.y)), this.tony.headWorld(new THREE.Vector3()), 45);
      this.tony.j.head.visible = true;
      await this.say([{ who: 'jimmy', text: 'Mr. Stark, get down! I\'ll — I\'ll cover you!' }, { who: 'tony', text: 'Jimmy, no — JIMMY!' }]);
      this.jimmy.root.visible = false;
      await this.wait(0.6);
      this.fx.explosion(car.localToWorld(new THREE.Vector3(-4, 0.5, 4)), 1.4);
      this.audio.explosion(false);
      this.cine.shake(1);
      await this.wait(1);
    });
    this.tony.j.head.visible = false;
    // -------- climb out --------
    this.objective('Get out of the vehicle');
    await this.waitInteract({ pos: this.seatCtl.position, radius: 3, text: 'Open the door and get out' });
    this.tony.j.head.visible = true;
    this.checkpoint('onfoot');
    return this._runOnFoot(false);
  }

  _seatLook(dt) {
    const c = this.seatCtl;
    const mouse = this.input.consumeMouse();
    if (!this.cine.active) {
      c.yaw -= mouse.x * 0.0022;
      c.pitch = THREE.MathUtils.clamp(c.pitch + mouse.y * 0.0022, -0.5, 0.6);
      c.yaw = THREE.MathUtils.clamp(c.yaw, -2.2, 2.2);
      const car = this.tonyCar.v;
      const head = this.tony.headWorld(_t).add(_t2.set(0, 0.02, 0));
      this.camera.position.copy(head);
      const yaw = car.rotation.y + c.yaw;
      this.camera.lookAt(head.x - Math.sin(yaw) * Math.cos(c.pitch), head.y - Math.sin(c.pitch), head.z - Math.cos(yaw) * Math.cos(c.pitch));
      if (c.shake > 0) { this.camera.position.x += (Math.random() - 0.5) * c.shake * 0.05; c.shake -= dt * 2; }
      if (this.camera.fov !== 70) { this.camera.fov = 70; this.camera.updateProjectionMatrix(); }
    }
  }

  _spawnRidge() {
    const rx = ROAD(AMBUSH_Z);
    const spots = [[-42, 10], [-48, -6], [-38, -22], [-52, -36], [-20, -78], [8, -88]];
    for (const [dx, dz] of spots) {
      const x = rx + dx, z = AMBUSH_Z + dz;
      const p = new THREE.Vector3(x, this.D.heightAt(x, z), z);
      this.squad.spawn(p, { static: true, state: 'combat', accuracy: 0.11, damage: 7, range: 95, sight: 200, heading: -Math.PI / 2, noRetreat: true });
    }
    // a technical blocking the road ahead
    const t = technical({ gun: true });
    const tz = AMBUSH_Z - 70;
    t.position.set(ROAD(tz), this.D.heightAt(ROAD(tz), tz), tz);
    t.rotation.y = 0.9;
    this.add(t);
    this.ridgeSpots = spots;
  }

  _smokePillar(pos) {
    const fx = this.fx;
    this.loop((dt) => {
      if (Math.random() < dt * 12) fx.smoke?.(pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 1.5, (Math.random() - 0.5) * 2)), new THREE.Vector3(0.6, 3 + Math.random() * 2, 0), 2.5, 0.4, 0.06);
      if (Math.random() < dt * 8) fx.spawn(pos.clone().add(new THREE.Vector3((Math.random() - 0.5), 1.2, (Math.random() - 0.5))), new THREE.Vector3(0, 3, 0), new THREE.Color(1, 0.5, 0.15), 1.5, 0.5, 0.95, -1);
    });
  }

  async _runOnFoot(fromCheckpoint) {
    const car = this.tonyCar;
    if (fromCheckpoint) {
      // rebuild the aftermath state directly
      car.s = AMBUSH_Z + 14;
      this.convoy[0].s = AMBUSH_Z - 4; this.convoy[2].s = AMBUSH_Z + 32;
      for (const c of this.convoy) { c.stopped = true; this._placeCar(c); }
      this.convoy[0].v.rotation.z = 0.35;
      this.convoy[0].gunner.kill(1);
      this._smokePillar(this.convoy[0].v.position.clone());
      this._spawnRidge();
      this.squad.alert();
      this.music.play('action');
      for (const h of [this.ramirez, this.jimmy]) h.root.visible = false;
      this.ui.setFade(1);
      this.fadeIn(1);
    }
    // Tony steps out beside the humvee
    this.tony.root.removeFromParent();
    this.scene.add(this.tony.root);
    const out = car.v.localToWorld(new THREE.Vector3(2.0, 0, 0.9));
    out.y = this.world.groundHeight(out.x, out.z);
    this.tony.position.copy(out);
    this.tony.state = 'idle';
    this.tony.j.head.visible = true;
    // the humvee is solid now
    this.world.addBox(car.v.position.x, car.v.position.y, car.v.position.z, 2.6, 2.2, 4.8, 'car');
    const ctl = new WalkerController(this, this.tony, { walk: 1.9, run: 4.8, health: 100, regen: 10, regenDelay: 3.5 });
    ctl.setYaw(Math.atan2(-(this.goal.x - out.x), -(this.goal.z - out.z)));
    ctl.onStep = () => this.audio.footstep && this.sfx.thud(null, 0.08);
    this.player = ctl;
    this.story.setWantsLock(true);
    this.objective('Run for the rocks — stay in cover');
    const mk = this.marker(this.goal, 'COVER');
    this.ui.toast('SHIFT SPRINT · C CROUCH · HUG THE BOULDERS');
    // occasional mortar bursts that chase the player (cinematic pressure)
    let mortar = 3;
    let dead = false;
    ctl.onDeath = () => { dead = true; };
    await this.every((dt) => {
      mortar -= dt;
      if (mortar <= 0) {
        mortar = 3.5 + Math.random() * 2.5;
        const p = ctl.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 16, 0, (Math.random() - 0.3) * 14));
        p.y = this.world.groundHeight(p.x, p.z);
        this.fx.explosion(p, 0.9);
        this.fx.dust?.(p, 2.5);
        this.audio.explosion(false, p);
        const d = p.distanceTo(ctl.position);
        if (d < 4) ctl.takeDamage(30 * (1 - d / 4), p);
        ctl.shake = Math.max(ctl.shake, 1.2 - d / 15);
      }
      return dead || ctl.position.distanceTo(this.goal) < 3.2;
    });
    mk.remove();
    if (dead) { this.fail('Tony Stark was killed in the ambush. Use the boulders for cover and keep moving.'); return; }
    this.objectiveDone();

    // -------- the Stark shell --------
    ctl.enabled = false;
    ctl.invuln = true;
    ctl.poseLock = true;
    await this.cutscene(async () => {
      this.tony.state = 'crouch';
      this.tony.speed = 0;
      const tp = this.tony.position.clone();
      const toward = new THREE.Vector3(-1, 0, 0.3).normalize();
      this.tony.face(tp.clone().add(toward));
      const shellPos = tp.clone().addScaledVector(toward, 2.4);
      shellPos.y = this.world.groundHeight(shellPos.x, shellPos.z);
      const shell = starkMissile(1.6);
      shell.position.copy(shellPos).add(new THREE.Vector3(0, 30, 0));
      shell.rotation.x = Math.PI / 2;
      this.add(shell);
      this.cine.cut(tp.clone().add(new THREE.Vector3(2.5, 1.2, 2.5)), tp.clone().setY(tp.y + 0.9), 45);
      await this.say([{ who: 'tony', text: 'Where\'s my ride? Where\'s the —' }]);
      // shell drops in
      await this.tween(0.8, (t) => shell.position.y = shellPos.y + 30 * (1 - t) + 0.4, easeIn);
      this.fx.dust?.(shellPos, 1.5);
      this.sfx.thud(shellPos, 1);
      shell.rotation.z = 0.4;
      shell.position.y = shellPos.y + 0.25;
      // beeping + push in on the logo
      this.tony.state = 'idle';
      this.tony.lookAt(shellPos);
      const beep = setInterval(() => this.audio.ui?.(1800, 0.08), 380);
      this.cine.move({ to: shellPos.clone().add(new THREE.Vector3(0.5, 0.9, 1.4)), look: shellPos.clone().setY(shellPos.y + 0.3), dur: 2.6, fov: 30, ease: easeOut });
      this.ui.subtitle('', '', '<span style="letter-spacing:0.4em;opacity:0.8">STARK INDUSTRIES</span>');
      await this.wait(2.4);
      this.ui.subtitle();
      this.cine.cut(tp.clone().add(toward.clone().multiplyScalar(-1.6)).setY(tp.y + 1.5), tp.clone().setY(tp.y + 1.6), 38);
      await this.wait(1.0);
      clearInterval(beep);
      this.fx.explosion(shellPos.clone(), 2.5, true);
      this.audio.explosion(true, shellPos);
      this.cine.shake(2);
      await this.fadeOut(0.15, '#fff');
      this.tony.root.visible = false;
      // ringing silence
      this.music.play('silence');
      this.audio.ui?.(3800, 0.03);
      await this.wait(0.6);
      await this.fadeOut(1.6, '#000');
      // blurred wake-up glimpse: figures over him
      this.tony.root.visible = true;
      this.tony.pose = 'unconscious';
      this.tony.body.rotation.x = Math.PI / 2;
      this.tony.body.position.set(0, 0.12, -0.9);
      const looming = [0, 1, 2].map((i) => {
        const h = makeCharacter('insurgent');
        h.position.copy(tp).add(new THREE.Vector3(Math.cos(i * 2.1) * 1.4, 0, Math.sin(i * 2.1) * 1.4 + 0.9));
        h.position.y = this.world.groundHeight(h.position.x, h.position.z);
        h.face(tp);
        h.state = 'aim';
        return this.actor(h);
      });
      void looming;
      this.cine.cut(tp.clone().setY(tp.y + 0.35).add(new THREE.Vector3(0, 0, 0.9)), tp.clone().setY(tp.y + 2.6).add(new THREE.Vector3(0.3, 0, 1)), 70);
      this.cine.roll = 0.3;
      this.cine.handheld = 3;
      await this.fadeIn(1.8);
      await this.say([{ who: 'raza', text: 'This one. Take him. Alive.', dur: 2.4 }]);
      await this.fadeOut(2.2);
      this.cine.roll = 0;
      this.ui.subtitle('', '', '<i>Three days later.</i>');
      await this.wait(2.5);
      this.ui.subtitle();
    });
  }
}
const _UP = new THREE.Vector3(0, 1, 0);
const _t = new THREE.Vector3();
const _t2 = new THREE.Vector3();
void crate;

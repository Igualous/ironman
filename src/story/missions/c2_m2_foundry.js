import * as THREE from 'three';
import { Mission } from '../mission.js';
import { Ch2Suit } from '../ch2/suitctl.js';
import { ArcRenderer, Breakables, Shots, CH2_SUITS } from '../ch2/kit.js';
import { DroneFleet } from '../ch2/drones.js';
import { buildFoundry, HALL } from '../ch2/sets/foundry.js';
import { easeInOut, easeOut } from '../sched.js';
import '../ch2/cast.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 2 — THE FOUNDRY
// The whip-wielder "died" in a prison-transfer fire two days after the race.
// The parts of his harness lead to a derelict cable works by the river.
// Tony goes in at night in the Mark IV:
//   A  explore the hall: scan the harness test rig, the capacitor bank and
//      the schematic wall while automated turrets sweep the floor
//   B  cut the security grid: three breakers (or shoot the turrets out)
//   C  the drone bay: scan a dormant combat frame on its rack
//   D  pull the data from the security server — it trips a failsafe: the
//      roll door seals, vents spill crawler bots, the racked frames wake up
//   E  tight-quarters fight under the roof, then blow the door and get out
//      before the capacitor bank cooks the building
// ---------------------------------------------------------------------------
export default class FoundryMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'alarm'];
    this.summary = 'The workshop is a crater, but the server data made it out: combat frames, three classes, built to order. Someone is paying for an army.';
    this.tickers = [];
  }

  async build() {
    this.arcs = new ArcRenderer(this.scene);
    this.props = new Breakables(this);
    this.shots = new Shots(this, { arcs: this.arcs });
    this.H = buildFoundry(this);
    await this.yield();
    this.timeLabel = '02:40';
    this.weatherLabel = 'OVERCAST · 9°C';
    this.hum = this.sound('hum');
    this.wind = this.sound('wind');
  }

  _makeSuit(pos, yaw) {
    const ctl = new Ch2Suit(this, CH2_SUITS.mk4, { ceiling: 7.2, healthMul: 1.6 });
    ctl.place(pos, yaw);
    ctl.onDeath = () => this.fail('The Mark IV went down inside the foundry. Use the crates and benches as cover, and cut the turret power first.');
    this.ctl = ctl; this.player = ctl;
    this.fleet = new DroneFleet(this, { targets: ctl.targets, shots: this.shots, arcs: this.arcs });
    this.fleet.cover = this.H.cover;
    const V = (x, z) => new THREE.Vector3(x, 0, z);
    this.fleet.roomOf = (p) => (p.x < 10 ? 'hall' : p.z < 0 ? 'bay' : 'ctl');
    this.fleet.portals = [{ a: 'bay', b: 'hall', pa: V(12, -7), pb: V(7.5, -7) }, { a: 'ctl', b: 'hall', pa: V(12, 8), pb: V(7.5, 8) }];
    this.fleet.warm(['turret', 'crawler', 'trooper']);
    this.fleet.dmgMul = 0.85;
    return ctl;
  }

  tick(dt) {
    for (let i = this.tickers.length - 1; i >= 0; i--) if (this.tickers[i](dt)) this.tickers.splice(i, 1);
    if (this.fleet && this.player) this.fleet.update(dt, this.player);
    // the test rig hums with stray current
    const H = this.H;
    if (H && Math.random() < dt * (this.alarm ? 8 : 2.5)) {
      const a = Math.random() * Math.PI * 2;
      const p0 = H.rig.clone().add(new THREE.Vector3(Math.cos(a) * 1.9, 1 + Math.random() * 2.4, Math.sin(a) * 1.9));
      const a2 = a + (Math.random() < 0.5 ? 1 : -1) * Math.PI / 3;
      const p1 = H.rig.clone().add(new THREE.Vector3(Math.cos(a2) * 1.9, 1 + Math.random() * 2.4, Math.sin(a2) * 1.9));
      this.arcs.bolt(p0, p1, { life: 0.12 + Math.random() * 0.1, color: new THREE.Color(0.55, 0.8, 1), width: 0.05 });
    }
    if (H) { H.harnessCore.material.emissiveIntensity = 2 + Math.sin(this.time * 7) * 0.6; H.rigLight.intensity = 14 + Math.random() * 10; }
    if (this.alarm) {
      const k = (Math.sin(this.time * 6) * 0.5 + 0.5);
      for (const l of H.lights.slice(0, 4)) { l.color.setRGB(1, 0.15 + 0.1 * k, 0.1); l.intensity = Math.max(l.intensity, l.userData.base * (1.5 + 0.8 * k)); }
      // emergency fill: keeps silhouettes, cover and the suit readable (no extra point lights)
      if (H.hemi) { H.hemi.color.setRGB(0.9, 0.35 + 0.1 * k, 0.3); H.hemi.groundColor.setRGB(0.35, 0.12, 0.1); H.hemi.intensity = 1.5 + 0.5 * k; }
      this.scene.environmentIntensity = 0.9;
    }
    this.shots.update(dt, this.player);
    this.arcs.update(dt, this.camera);
  }

  // ===================== script =====================
  async run(cp) {
    const ci = this.cpIndex(cp);
    const H = this.H;
    if (ci === 0) {
      await this._intro();
      this.checkpoint('start', true);
      await this._explore();
      if (this.failed) return;
      await this._security();
      await this._bay();
      this.checkpoint('alarm');
    } else {
      this._makeSuit(H.control.clone().add(new THREE.Vector3(-4, 0, -2)), Math.PI / 2);
      this._spawnTurrets(true);
      for (const b of H.breakers) { b.on = false; b.lamp.material.color.set(0x30ff60); }
      for (const t of this.turrets) if (t.idx < 3) { t.d.opts.dormant = true; }
      this._rackFrames();
      this.ui.setFade(1); this.fadeIn(1);
    }
    await this._alarm();
    if (this.failed) return;
    await this._escape();
  }

  async _intro() {
    const H = this.H;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.music.play('tension');
      const out = H.outside.clone().add(new THREE.Vector3(18, 0, 2));
      // the suit glides in low over the yard and lands at the door
      const suit = this._makeSuit(out.clone().setY(14), -Math.PI / 2);
      suit.enabled = false;
      this.cine.cut(new THREE.Vector3(HALL.x0 - 14, 3, 12), new THREE.Vector3(HALL.x0 - 12, 4, 0), 42);
      await this.fadeIn(1.4);
      this.ui.titleCard('CHAPTER 2 · MISSION 2', 'THE FOUNDRY', 'Brennick Cable Works · riverside industrial park · 02:40');
      const p = suit.player;
      const from = out.clone().setY(14), to = H.doorPos.clone().add(new THREE.Vector3(-3, 0, 0));
      await this.tween(3.6, (t) => {
        p.position.lerpVectors(from, to, t).setY(14 * (1 - t) * (1 - t) + 0.02);
        p.velocity.set(0, 0, 0);
        this.camera.lookAt(p.position.clone().setY(p.position.y + 1));
      }, easeOut);
      this.ui.hideCard();
      this.sfx.thud(p.position, 1.2);
      this.fx.dust?.(p.position.clone(), 1.5);
      this.cine.cut(H.doorPos.clone().add(new THREE.Vector3(-9, 2.2, 5)), H.doorPos.clone().add(new THREE.Vector3(-2, 1.6, 0)), 44);
      await this.say([
        { who: 'jarvis', text: 'The harness parts came through a shell company at this address. Power draw is considerable for a building closed eleven years.' },
        { who: 'tony', text: 'Dead man\'s workshop with the lights still on. Love it.' },
        { who: 'jarvis', text: 'I am reading an active security grid inside. Automated, not manned.' },
      ]);
    });
    this.H.door.position.y = 8.25 + 0.0;
  }

  _spawnTurrets(all = false) {
    const H = this.H;
    this.turrets = [];
    H.turretSpots.forEach((s, i) => {
      const d = this.fleet.spawn('turret', s.pos.clone(), { heading: s.heading, dormant: i >= 3 && !all ? true : i >= 3, stats: { range: 38, dmg: 2.6, hp: 120 } });
      if (d) this.turrets.push({ d, idx: i });
    });
  }

  _rackFrames() {
    this.frames = this.H.rackSpots.slice(0, 3).map((p) => this.fleet.spawn('trooper', p.clone(), { heading: Math.PI, dormant: true, label: 'PROTOTYPE FRAME', hpMul: 0.8 }));
  }

  // ---------------- A: explore ----------------
  async _explore() {
    const H = this.H;
    this._spawnTurrets();
    this._rackFrames();
    this.music.play('tension');
    this.objective('Search the workshop — scan the equipment', '0/3');
    this.ui.toast('WASD MOVE · E SCAN · LMB/RMB REPULSORS · SPACE×2 HOVER (LOW ROOF)');
    this.bark('jarvis', 'Turrets on the gallery and the partition. They sweep on a cycle — keep cover between you and the lasers.', { delay: 2 });
    const scans = [
      { pos: H.rig.clone().add(new THREE.Vector3(-3.2, 0, 0)), label: 'TEST RIG', lines: [
        { who: 'jarvis', text: 'A test rig for the whips, hand-wound, powered by a miniature arc reactor of his own design.' },
        { who: 'tony', text: 'Built in a shed. With a box of scraps. ...Okay, that one stings.' }] },
      { pos: H.capBank.clone().add(new THREE.Vector3(-1.8, 0, 0)), label: 'CAPACITOR BANK', lines: [
        { who: 'jarvis', text: 'Capacitor bank, still charged. Enough to run this building for a month — or level it in a second.' },
] },
      { pos: H.blueprint.clone(), label: 'SCHEMATICS', lines: [
        { who: 'jarvis', text: 'Schematics for three unmanned combat frames: infantry, aerial, and a heavy siege unit. All powered by his reactor cell.' },
        { who: 'tony', text: 'He wasn\'t building a suit. He was building a product line.' }] },
    ];
    let done = 0;
    const marks = scans.map((s) => {
      const m = this.marker(s.pos.clone().setY(1.4), s.label);
      this.interact({ pos: s.pos, radius: 2.4, text: 'SCAN ' + s.label, onUse: async () => {
        m.remove();
        this._scanFx(s.pos);
        // non-blocking: the scan readout plays while the player keeps moving
        s.lines.forEach((l, i) => this.bark(l.who, l.text, { delay: i * 4.5 }));
        done++;
        this.objectiveCount(`${done}/3`);
      } });
      return m;
    });
    await this.until(() => done >= 3 || this.failed);
    marks.forEach((m) => m.remove());
    if (this.failed) return;
    this.objectiveDone();
  }

  _scanFx(pos) {
    this.audio.ui?.(1400, 0.08);
    this.fx.ring(pos.clone().setY(0.1), new THREE.Color(0.45, 0.85, 1), 3, 0.6);
    this.story.hud.alert('SCANNING · ANALYSIS COMPLETE', 'info', 1.4);
  }

  // ---------------- B: cut the security grid ----------------
  async _security() {
    const H = this.H;
    const alive = () => this.turrets.filter((t) => t.idx < 3 && !t.d.dead && !t.d.opts.dormant).length;
    if (!alive()) return;
    this.objective('Cut the security grid — throw the breakers (or destroy the turrets)', `${3 - alive()}/3`);
    const marks = [];
    H.breakers.forEach((b, i) => {
      if (!b.on) return;
      const m = this.marker(b.pos.clone().setY(1.6), 'BREAKER');
      marks.push(m);
      this.interact({ pos: b.pos, radius: 2.2, text: 'CUT POWER', onUse: () => {
        b.on = false; m.remove();
        b.lamp.material.color.set(0x30ff60);
        this.fx.sparks(b.pos.clone().setY(1.6), new THREE.Color(1, 0.8, 0.4));
        this.sfx.zap();
        const t = this.turrets.find((x) => x.idx === i);
        if (t && !t.d.dead) { t.d.opts.dormant = true; this.story.hud.alert('TURRET OFFLINE', 'info', 1.2); }
      } });
    });
    // a breaker inside the drone bay: point the way through the partition door (x=10, z -9..-5)
    const bayB = H.breakers.find((b) => b.on && b.pos.x > 11);
    let door = null;
    if (bayB) { door = this.marker(new THREE.Vector3(10, 1.6, -7), 'BAY DOOR · BREAKER INSIDE', 'way'); this.bark('jarvis', 'The third breaker is inside the drone bay. Use the partition door on the south side.', { delay: 4 }); }
    let last = alive();
    await this.until(() => {
      if (door && (bayB.pos.x > 11 && (!bayB.on || this.ctl.position.x > 11))) { door.remove(); door = null; }
      const a = alive();
      if (a !== last) { last = a; this.objectiveCount(`${3 - a}/3`); }
      return a === 0 || this.failed;
    });
    marks.forEach((m) => m.remove()); door?.remove();
    if (this.failed) return;
    this.objectiveDone();
    this.bark('jarvis', 'Grid is down. The partition doors are open.');
  }

  // ---------------- C: drone bay + D: the server ----------------
  async _bay() {
    const H = this.H;
    this.objective('Examine the combat frames in the drone bay');
    const m = this.marker(H.droneTable.clone().setY(1.6), 'DRONE BAY');
    await this.waitInteract({ pos: H.droneTable, radius: 2.6, text: 'SCAN FRAME' });
    m.remove();
    this._scanFx(H.droneTable);
    await this.cutscene(async () => {
      const f = this.frames[1];
      this.cine.cut(f.pos.clone().add(new THREE.Vector3(1.4, 1.9, 3.0)), f.pos.clone().setY(1.5), 42);
      await this.say([
        { who: 'jarvis', text: 'Infantry frame, model A. Articulated hands, forearm projectors, a flight pack for short hops. Reactor cell is inert.' },
        { who: 'jarvis', text: 'The control software is not on board. It is on the security server next door.' },
      ]);
    });
    this.objectiveDone();
    this.objective('Pull the data from the security server');
    const m2 = this.marker(H.server.clone().setY(1.6), 'SERVER');
    await this.waitInteract({ pos: H.server, radius: 2.4, text: 'CONNECT' });
    m2.remove();
  }

  // ---------------- E: failsafe ----------------
  async _alarm() {
    const H = this.H, F = this.fleet;
    this.alarm = true;
    this.music.play('action');
    this.story.hud.alert('FAILSAFE TRIGGERED · LOCKDOWN', 'crit', 3);
    this.sfx.thud(H.doorPos, 2);
    // the door slams down
    const door = H.door;
    this.tween(0.6, (t) => { door.position.y = 8.25 - 5.5 * t; }, easeInOut).catch(() => {});
    this.doorBox = this.world.addBox(HALL.x0 - 0.2, 0, 0, 0.6, 5.5, 8, 'wall');
    this.bark('jarvis', 'Lockdown. The download is running — ninety seconds. I suggest you keep busy.');
    // turrets 3 and 4 + any not shot come back on the backup line
    this.sched.wait(35).then(() => { if (!this.failed) for (const t of this.turrets) if (t.idx >= 3 && !t.d.dead) { t.d.st.dmg = 1.3; t.d.opts.dormant = false; } }).catch(() => {});
    for (const t of this.turrets) t.d.st.dmg = 1.3;
    this.objective('Survive the lockdown while the data downloads');
    let prog = 0;
    const meter = (this.onUpdate((dt) => { if (prog < 1) { prog = Math.min(1, prog + dt / 90); this.ui.meter('dl', 'DOWNLOAD', prog, '#6fe3ff', Math.round(prog * 100) + '%'); } }));
    // wave 1: crawlers out of the vents
    const crawlers = (n) => { for (let i = 0; i < n; i++) { const v = H.vents[i % H.vents.length]; this.sched.wait(i * 1.4).then(() => { if (!this.failed) { F.spawn('crawler', v.clone().add(new THREE.Vector3((Math.random() - 0.5), 0, (Math.random() - 0.5))), { stats: { dmg: 11, hp: 30 } }); this.fx.sparks(v.clone().setY(0.5)); } }).catch(() => {}); } };
    crawlers(4);
    this.bark('jarvis', 'Crawler units in the vents. They discharge on contact — shoot them before they reach you.', { delay: 2 });
    await this.wait(4);
    await this.until(() => F.alive('crawler') === 0 || prog > 0.35);
    // wave 2: the racked frames wake one by one
    for (const f of this.frames) {
      if (!f || f.dead) continue;
      await this.wait(1.4);
      f.opts.dormant = false; f.state = 'stagger'; f.stT = 0; f.stagger = 0.8;
      this.fx.sparks(f.pos.clone().setY(1.8), new THREE.Color(1, 0.4, 0.2));
      this.sfx.zap();
      this.story.hud.alert('COMBAT FRAME ONLINE', 'warn', 1.2);
    }
    crawlers(3);
    await this.until(() => (F.alive('trooper') === 0 && F.alive('crawler') === 0) || this.failed);
    if (this.failed) return;
    // wave 3: the last frame drops off the mezzanine + crawlers
    if (prog < 1) {
      const f = F.spawn('trooper', new THREE.Vector3(12.5, 0, -11), { heading: Math.PI / 2, hpMul: 0.9, label: 'PROTOTYPE FRAME' });
      if (f) f.role = 'flank';
      crawlers(5);
      await this.until(() => (F.alive('trooper') === 0 && F.alive('crawler') === 0 && prog >= 1) || this.failed);
    }
    if (this.failed) return;
    prog = 1;
    this.ui.meter('dl', 'DOWNLOAD', 1, '#6fe3ff', 'COMPLETE');
    await this.wait(0.6);
    this.ui.hideMeters?.();
    this.objectiveDone();
    this.bark('jarvis', 'Download complete.');
    this.checkpoint('alarm');
    void meter;
  }

  async _escape() {
    const H = this.H;
    this.alarm = true;
    this.story.hud.alert('CAPACITOR BANK OVERLOAD', 'crit', 3);
    await this.say([
      { who: 'jarvis', text: 'Sir, the failsafe has started dumping the capacitor bank into the building\'s frame. Thirty seconds, give or take.' },
      { who: 'tony', text: 'Give or take what?' },
      { who: 'jarvis', text: 'The building.' },
    ]);
    // the door is now a breakable target
    const door = H.door;
    let hp = 260, open = false;
    const tgt = this.ctl.targets.add({ position: H.doorPos.clone().setY(2.5), radius: 2.6, label: 'ROLL DOOR', kind: 'door', onDamage: (a) => {
      hp -= a; this.fx.sparks(H.doorPos.clone().add(new THREE.Vector3(0, 1 + Math.random() * 3, (Math.random() - 0.5) * 6)), new THREE.Color(1, 0.7, 0.3));
      if (hp <= 0 && !open) {
        open = true; tgt.alive = false; this.ctl.targets.remove(tgt);
        this.world.remove(this.doorBox);
        this.fx.explosion(H.doorPos.clone().setY(2.5), 1.6, true); this.audio.explosion(true, H.doorPos);
        const v = new THREE.Vector3(-14, 6, 0), sp = new THREE.Vector3(1.5, 0.4, 2);
        this.tickers.push((dt) => { v.y -= 20 * dt; door.position.addScaledVector(v, dt); door.rotation.z += sp.z * dt; door.rotation.x += sp.x * dt; if (door.position.y < 0.3) { door.position.y = 0.3; v.multiplyScalar(0.3); } return v.length() < 0.5; });
      }
    } });
    const dm = this.marker(H.doorPos.clone().setY(2.5), 'BLOW THE DOOR', 'enemy');
    this.objective('Blow the roll door and get out', null);
    let left = 30;
    this.ctl.ceiling = 7.2;
    const timer = this.onUpdate((dt) => {
      if (this._boomDone) return;
      left = Math.max(0, left - dt);
      this.ui.meter('boom', 'OVERLOAD', left / 30, '#ff5a3a', left.toFixed(1) + ' s', left < 10);
      if (Math.random() < dt * 4) { const p = H.capBank.clone().add(new THREE.Vector3(0, 2.5, (Math.random() - 0.5) * 5)); this.arcs.crawl(p, 2.2, { n: 5, life: 0.3, color: new THREE.Color(0.6, 0.8, 1) }); this.fx.sparks(p); }
      if (Math.random() < dt * 0.8) this.cine.shake?.(0.15);
    });
    void timer;
    await this.until(() => open || left <= 0);
    dm.remove();
    if (!open) { this.fail('The capacitor bank went up with you inside. Focus fire on the roll door.'); return; }
    this.objectiveDone();
    this.ctl.ceiling = null;
    this.objective('Get clear of the building');
    const mOut = this.marker(H.outside.clone().setY(2), 'CLEAR');
    await this.until(() => this.ctl.position.x < HALL.x0 - 22 || left <= 0);
    mOut.remove();
    if (left <= 0 && this.ctl.position.x > HALL.x0 - 22) {
      // caught in the blast edge: survive with heavy damage if outside the walls
      if (this.ctl.position.x > HALL.x0) { this.fail('The foundry went up with you inside. Blow the door faster.'); return; }
    }
    this.objectiveDone();
    await this.cutscene(async () => {
      this._boomDone = true;
      this.ui.hideMeters?.();
      const c = new THREE.Vector3(0, 4, 0);
      this.cine.cut(H.outside.clone().add(new THREE.Vector3(-10, 6, 26)), c, 50);
      this.ctl.player.position.copy(H.outside).setY(0.02);
      for (let i = 0; i < 9; i++) {
        const p = new THREE.Vector3(-20 + i * 5, 3 + Math.random() * 5, (Math.random() - 0.5) * 20);
        this.sched.wait(i * 0.16).then(() => { this.fx.explosion(p, 2.4, true); this.audio.explosion(true, p); this.cine.shake?.(0.5); }).catch(() => {});
      }
      await this.wait(2.2);
      this.music.play('somber');
      this.cine.cut(this.ctl.position.clone().add(new THREE.Vector3(-3, 1.8, 3)), this.ctl.position.clone().setY(1.5), 40);
      await this.say([
        { who: 'jarvis', text: 'The data survived. Purchase orders for the frames — routed through four subsidiaries and a defence contractor\'s research budget.' },
        { who: 'jarvis', text: 'The one whose chief executive has been calling your office every day this week.' },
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

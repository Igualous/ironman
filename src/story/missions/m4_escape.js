import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildCave } from '../env/cave.js';
import { dressWorkshop } from '../env/workshop.js';
import { makeCharacter } from '../actors/human.js';
import { buildMark1, setMark1Stages } from '../actors/mark1.js';
import { Mark1Controller, Mark1Actor } from '../ctl/walker.js';
import { Squad } from '../ai/squad.js';
import { crate, starkMissile, technical, sandbags } from '../actors/props.js';
import { fbm, ridged, practical } from '../stage.js';
import { buildCaveExterior } from '../env/camp.js';
import { easeInOut, easeOut, easeIn } from '../sched.js';

// ---------------------------------------------------------------------------
// MISSION 4 — BREAKOUT
// Power up the Mark I while Yinsen buys time, smash out of the cell, fight
// through the tunnels (insurgents take cover, flank, and fall back from the
// armor), break barricades, find Yinsen, burn the arsenal outside and fire
// the jets. The flight fails; Tony crashes into the dunes and is rescued.
// Fail: armor integrity reaches zero.
// ---------------------------------------------------------------------------
const MOUTH_Z = -92;

export default class EscapeMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'hall', 'mouth'];
    this.summary = 'Yinsen gave his life so Tony could live it. Three days in the sand later, Rhodey found him.';
  }

  async build() {
    // exterior beyond the mouth: dunes under the moon
    const ext = (x, z) => {
      const sm = THREE.MathUtils.smoothstep;
      const k = sm(-z, 98, 150);
      let h = (fbm(x * 0.02, z * 0.02, 4) - 0.5) * 6 * k + Math.max(0, Math.abs(x) - 60) * 0.4 * k;
      // dunes beyond the camp (where the Mark I comes down), ranges around
      const dk = sm(-z, 250, 330) * sm(fbm(x * 0.005 + 4, z * 0.005, 3), 0.38, 0.6);
      const ph = (((x * 0.6 + z * 0.8 + fbm(x * 0.008, z * 0.008, 2) * 60) / 40) % 1 + 1) % 1;
      h += dk * Math.pow(ph < 0.72 ? ph / 0.72 : (1 - ph) / 0.28, 1.5) * 5;
      const far = Math.max(sm(Math.abs(x), 110, 520), sm(-z, 620, 1100));
      if (far > 0) h += far * (Math.pow(ridged(x * 0.004, z * 0.004 + 3, 5), 1.4) * 230 + fbm(x * 0.002, z * 0.002, 2) * 60);
      return h;
    };
    const C = buildCave(this, { exterior: { z: MOUTH_Z, height: ext }, dim: 1 });
    this.C = C;
    this.ext = ext;
    await this.yield();
    this.W = dressWorkshop(this, { stockpile: true });
    this._exterior(ext);
    await this.yield();

    // the suit: on the rack, Tony climbs in
    this.mk = buildMark1();
    setMark1Stages(this.mk, 6);
    this.suit = new Mark1Actor(this.mk);
    this.suit.position.copy(this.W.rackPos).setY(0);
    this.suit.heading = 0;
    this.add(this.mk.root);
    this.actors.push(this.suit);
    this.yinsen = this.actor(makeCharacter('yinsen'), 'yinsen');
    this.tony = this.actor(makeCharacter('tonyCaptive'), 'tony');
    this.tony.reactorLight.color.set(0xbfefff);
    this.raza = this.actor(makeCharacter('raza'), 'raza');
    this.raza.position.set(0, 0, -86);

    // barricades (punch / rocket them)
    this.barricades = [];
    this._barricade(new THREE.Vector3(0, 0, -21), 3.4);
    this._barricade(new THREE.Vector3(0, 0, -60), 4.6);
    // squad + cover
    this.squad = new Squad(this);
    for (const [x, z] of [[-6, -34], [5, -35], [-9, -40], [8, -41], [-2, -38], [3, -32], [-11, -32], [-1, -66], [1.5, -52], [-6, -80], [6, -82], [-8, -88], [8, -87], [0, -84]]) this.squad.addCover(x, 0, z);
    this._hallProps();
    this.hum = this.sound('cave');
    this.squad.onKill = () => { this.kills = (this.kills || 0) + 1; };
  }

  _exterior(ext) {
    const S = this.scene;
    // terrain, cliff face + massif, night ranges, the insurgent camp, fog/moon
    const E = buildCaveExterior(this, { mouthZ: MOUTH_Z, ext });
    this.moon = E.moon;
    // the arsenal outside: three stacks to burn
    this.stacks = [];
    for (const [sx, sz] of [[-14, MOUTH_Z - 26], [0, MOUTH_Z - 34], [15, MOUTH_Z - 24]]) {
      const grp = new THREE.Group();
      for (let i = 0; i < 6; i++) {
        const c = crate(1.3, 0.85, 1.0, i % 3 === 0 ? 'stark' : 'green');
        c.position.set((i % 3) * 1.35 - 1.35, Math.floor(i / 3) * 0.86, 0);
        grp.add(c);
      }
      const m = starkMissile(3.0); m.position.set(0, 0.25, 1.3); m.rotation.y = Math.PI / 2; grp.add(m);
      grp.position.set(sx, ext(sx, sz), sz);
      S.add(grp);
      this.world.addBox(sx, grp.position.y, sz + 0.3, 4.2, 1.8, 2.6, 'prop');
      const light = practical(S, grp.position.clone().setY(grp.position.y + 2), { color: 0xff7020, intensity: 0, distance: 30, flicker: 0.8 });
      this.stacks.push({ grp, pos: grp.position.clone(), heat: 0, burning: false, light });
      this.squad?.addCover(sx + 2.6, 0, sz + 2.5);
    }
    for (const [x, z, r] of [[-6, MOUTH_Z - 14, 0.4], [7, MOUTH_Z - 16, -0.3], [0, MOUTH_Z - 45, 0]]) {
      const sb = sandbags(5); sb.position.set(x, ext(x, z), z); sb.rotation.y = r; S.add(sb);
      this.world.addBox(x, ext(x, z), z, 3, 0.6, 0.6, 'prop');
    }
    const tech = technical({ gun: true });
    tech.position.set(-22, ext(-22, MOUTH_Z - 40), MOUTH_Z - 40); tech.rotation.y = 0.7;
    S.add(tech);
    this.world.addBox(-22, tech.position.y, MOUTH_Z - 40, 3, 2, 5, 'car');
  }

  _hallProps() {
    for (const [x, z, k] of [[-5, -35.2, 'green'], [4, -36.3, 'stark'], [-8, -41.2, 'green'], [7, -42.2, 'green'], [-1, -39.3, 'stark'], [2, -31.4, 'green']]) {
      const c = crate(1.6, 1.1, 1.0, k);
      c.position.set(x, 0, z);
      this.add(c);
      this.world.addBox(x, 0, z, 1.6, 1.1, 1.0, 'prop');
    }
  }

  _barricade(pos, w) {
    const grp = new THREE.Group();
    for (let i = 0; i < 8; i++) {
      const c = crate(1.0, 0.75, 0.8, i % 2 ? 'green' : 'crate');
      c.position.set(-w / 2 + 0.5 + (i % 4) * (w - 1) / 3, Math.floor(i / 4) * 0.76, (Math.random() - 0.5) * 0.2);
      c.rotation.y = (Math.random() - 0.5) * 0.3;
      grp.add(c);
    }
    grp.position.copy(pos);
    this.add(grp);
    const box = this.world.addBox(pos.x, 0, pos.z, w, 1.6, 1.0, 'barricade');
    this.barricades.push({ grp, box, pos: pos.clone(), hp: 100, broken: false });
  }

  _breakBarricade(b, dir) {
    if (b.broken) return;
    b.broken = true;
    this.world.remove(b.box);
    this.sfx.thud(b.pos, 1.6);
    this.audio.explosion(false, b.pos);
    this.fx.debris?.(b.pos.clone().setY(1), 2);
    this.fx.dust?.(b.pos.clone(), 2.5);
    // crates tumble away
    const parts = [...b.grp.children];
    const vel = parts.map(() => new THREE.Vector3((Math.random() - 0.5) * 4, 3 + Math.random() * 3, 0).addScaledVector(dir, 5 + Math.random() * 4));
    const spin = parts.map(() => new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6));
    let t = 0;
    this.sched.every((dt) => {
      t += dt;
      parts.forEach((p, i) => {
        if (p.position.y <= 0 && t > 0.2) return;
        vel[i].y -= 18 * dt;
        p.position.addScaledVector(vel[i], dt);
        p.rotation.x += spin[i].x * dt; p.rotation.z += spin[i].z * dt;
        if (p.position.y < 0) { p.position.y = 0; vel[i].multiplyScalar(0.3); }
      });
      return t > 2.5;
    }).catch(() => {});
  }

  _repair(frac) { const c = this.player; if (c && c.alive !== false) c.health = Math.max(c.health, c.maxHealth * frac); }

  _spawnWave(name) {
    const S = this.squad;
    const ins = (x, z, o = {}) => S.spawn(new THREE.Vector3(x, this.world.groundHeight(x, z), z), { state: 'combat', accuracy: 0.35, damage: 7, hp: 40, leash: 30, heading: 0, ...o });
    if (name === 'corridor') { ins(-0.5, -14, { heading: Math.PI }); ins(0.8, -17, { heading: Math.PI }); }
    if (name === 'hall') { for (const [x, z] of [[-6, -37], [5, -38], [-9, -42], [8, -40], [0, -42], [3, -33]]) ins(x, z, { state: 'idle', heading: Math.PI }); }
    if (name === 'north') { for (const [x, z] of [[0, -64], [1, -70], [-1, -74]]) ins(x, z, { heading: Math.PI }); }
    if (name === 'mouth') { for (const [x, z] of [[-6, -84], [6, -85], [-8, -89], [8, -89], [0, -88]]) ins(x, z, { state: 'idle', heading: Math.PI, accuracy: 0.4 }); }
    // outside: two staggered groups that close to flamethrower distance (no cover out there), weaker at range
    const out = { accuracy: 0.3, damage: 6, leash: 60, standoff: 8, fleeFromArmor: false };
    if (name === 'outside1') { for (const [x, z] of [[-10, MOUTH_Z - 22], [10, MOUTH_Z - 20], [-4, MOUTH_Z - 32]]) ins(x, z, out); }
    if (name === 'outside2') { for (const [x, z] of [[6, MOUTH_Z - 38], [-18, MOUTH_Z - 34], [18, MOUTH_Z - 30], [0, MOUTH_Z - 50]]) ins(x, z, out); }
  }

  _makeController() {
    const ctl = new Mark1Controller(this, this.suit, { rockets: 2 });
    ctl.bounds = (p) => { p.x = THREE.MathUtils.clamp(p.x, -90, 90); p.z = Math.max(p.z, MOUTH_Z - 150); };
    ctl.onFlame = (o, dir, range, ang, dt) => {
      this.squad.cone(o, dir, range, ang, 70, dt);
      for (const s of this.stacks) {
        if (s.burning) continue;
        const to = s.pos.clone().setY(s.pos.y + 0.8).sub(o);
        if (to.length() < range + 2 && to.normalize().dot(dir) > 0.75) { s.heat += dt; if (s.heat > 1.6) this._ignite(s); }
      }
    };
    ctl.onExplosion = (p, r, dmg) => {
      this.squad.explosion(p, r, dmg);
      for (const b of this.barricades) if (!b.broken && b.pos.distanceTo(p) < r + 1.5) this._breakBarricade(b, p.clone().sub(this.suit.position).setY(0).normalize());
      for (const s of this.stacks) if (!s.burning && s.pos.distanceTo(p) < r + 2) this._ignite(s);
    };
    ctl.onRocketProbe = (p) => this.squad.units.some((u) => !u.dead && u.h.position.distanceTo(p) < 1.2 && Math.abs(u.h.position.y + 1 - p.y) < 1.2);
    ctl.onPunch = (hit, fwd) => {
      let n = this.squad.sphere(hit, 1.9, 120, fwd);
      for (const b of this.barricades) {
        if (b.broken) continue;
        if (Math.abs(hit.z - b.pos.z) < 1.8 && Math.abs(hit.x - b.pos.x) < 3) { this._breakBarricade(b, fwd); n++; }
      }
      if (this.gateClosed && hit.z < -4 && Math.abs(hit.x) < 2.5) { this._blowGate(fwd); n++; }
      return n;
    };
    ctl.onDeath = () => this.fail('The Mark I was torn apart. Let the insurgents come to you, use the flamethrowers at close range and punch through cover.');
    ctl.onStep = null;
    this.player = ctl;
    this.story.setWantsLock(true);
    return ctl;
  }

  _blowGate(fwd) {
    this.gateClosed = false;
    this.world.remove(this.W.gateBox);
    const g = this.W.gate;
    const v = fwd.clone().multiplyScalar(9).setY(4);
    this.sfx.thud(g.position, 2);
    this.audio.clank?.(1);
    this.fx.sparks(g.position.clone().setY(1.5), new THREE.Color(1, 0.7, 0.3));
    let t = 0;
    this.sched.every((dt) => {
      t += dt; v.y -= 20 * dt; g.position.addScaledVector(v, dt); g.rotation.x -= dt * 3;
      if (g.position.y < 0) { g.position.y = 0; v.set(0, 0, 0); }
      return t > 2;
    }).catch(() => {});
  }

  _ignite(s) {
    s.burning = true;
    this.fx.explosion(s.pos.clone().setY(s.pos.y + 1), 1.6);
    this.audio.explosion(false, s.pos);
    s.light.intensity = 0;
    s.light.userData.base = 60;
    this.squad.explosion(s.pos, 7, 80);
    this.loop((dt) => {
      if (Math.random() < dt * 30) this.fx.spawn(s.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 1 + Math.random(), (Math.random() - 0.5) * 2)), new THREE.Vector3(0, 3 + Math.random() * 3, 0), new THREE.Color(1, 0.4 + Math.random() * 0.2, 0.1), 2.5, 0.7, 0.96, -2);
      if (Math.random() < dt * 6) this.fx.smoke?.(s.pos.clone().setY(s.pos.y + 3), new THREE.Vector3(0.5, 4, 0), 3, 0.35, 0.05);
      s.light.intensity = 50 + Math.sin(this.time * 17) * 15;
    });
  }

  tick(dt) {
    this.hum.set(this.suit.position.z < MOUTH_Z ? 0.05 : 0.25, 160);
    if (this.player && this.squad) this.squad.update(dt, this.player);
    else this.squad.update(dt, null);
  }

  async run(cp) {
    const ci = this.cpIndex(cp);
    this.gateClosed = ci === 0;
    if (ci > 0) {
      this.W.gate.visible = false; this.world.remove(this.W.gateBox);
      for (const b of this.barricades) if (ci >= 1 && b.pos.z > -30) this._breakBarricade(b, new THREE.Vector3(0, 0, -1));
      for (const b of this.barricades) if (ci >= 2) this._breakBarricade(b, new THREE.Vector3(0, 0, -1));
      this.tony.root.visible = false;
      this.yinsen.position.set(-3, 0, -36); this.yinsen.kill(1); this.yinsen.deadT = 5;
    }
    if (ci === 0) await this._bootUp();
    const ctl = this.player || this._makeController();
    this.tony.root.visible = false;
    if (ci === 1) { this.suit.position.set(0, 0, -30); this.suit.heading = 0; ctl.setYaw(0); }
    if (ci === 2) { this.suit.position.set(0, 0, -74); this.suit.heading = 0; ctl.setYaw(0); }
    if (ci > 0) { this.ui.setFade(1); this.fadeIn(1); }
    this.music.play('action');

    if (ci === 0) {
      // ---- out of the cell ----
      this.objective('Smash through the gate (F)');
      this.ui.toast('LMB FLAMETHROWERS · RMB ROCKET · F PUNCH · C CROUCH');
      this._spawnWave('corridor');
      await this.until(() => !this.gateClosed);
      this.objectiveDone();
      this.objective('Fight through the corridor — break the barricade');
      await this.until(() => this.barricades[0].broken);
      this.objectiveDone();
      this._spawnWave('hall');
      this.objective('Clear the hall');
      await this.until(() => this.suit.position.z < -29);
      this.squad.alert();
      let _left = 0;
      await this.every((dt) => {
        const n = this.squad.aliveCount();
        if (n === 0) return true;
        // safety valve: <=2 stragglers for 8 s (stuck/unreachable) are put down
        _left = n <= 2 ? _left + dt : 0;
        if (_left > 8) { for (const u of this.squad.alive) this.squad.kill(u, null); return true; }
        return false;
      });
      this.objectiveDone();
      await this._yinsenScene();
      this.checkpoint('hall');
    }
    if (ci <= 1) {
      this.objective('Push north toward the exit');
      this._spawnWave('north');
      const mk = this.marker(new THREE.Vector3(0, 1.5, -76), 'EXIT');
      await this.until(() => this.barricades[1].broken || this.suit.position.z < -61);
      if (!this.barricades[1].broken) await this.until(() => this.barricades[1].broken);
      await this.until(() => this.suit.position.z < -74);
      mk.remove();
      this.objectiveDone();
      this.checkpoint('mouth');
    }
    this._repair(0.6);
    // ---- the mouth + outside ----
    this._spawnWave('mouth');
    this.squad.alert();
    this.bark('raza', 'Kill it! Kill the machine!', { priority: true });
    this.objective('Get out of the caves');
    await this.until(() => this.suit.position.z < MOUTH_Z - 4);
    this.objectiveDone();
    this._repair(0.6);
    this.bark('tony', 'Armor patched. Stay on the move.');
    this._spawnWave('outside1');
    this._wave2 = false;
    const g2 = this.time;
    this.every(() => {
      if (this._wave2) return true;
      if (this.squad.aliveCount() <= 1 || this.time - g2 > 25) { this._wave2 = true; this._spawnWave('outside2'); this.squad.alert(); return true; }
      return false;
    });
    this.music.play('action');
    this.objective('Burn the weapons stockpile', '0/3');
    const marks = this.stacks.map((s) => this.marker(s.pos.clone().setY(s.pos.y + 2), 'ARSENAL'));
    await this.every(() => {
      const n = this.stacks.filter((s) => s.burning).length;
      this.objectiveCount(`${n}/3`);
      this.stacks.forEach((s, i) => { if (s.burning) marks[i].remove(); });
      return n >= 3;
    });
    this.objectiveDone();
    this.player.jets = true;
    this.objective('Initiate flight — hold SPACE');
    this.bark('tony', 'Time to go. Initiate flight.');
    await this.until(() => this.input.down('Space') && this.player.jetFuel < 0.9);
    this.objectiveDone();
    await this._flight();
  }

  async _bootUp() {
    const T = this.tony, Y = this.yinsen;
    this.music.play('tension');
    T.position.set(-0.4, 0, 3.4); Y.position.set(-2.6, 0, 3.2);
    T.face(this.W.rackPos); Y.face(this.W.rackPos);
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.cine.cut(new THREE.Vector3(0.6, 1.8, 1.8), this.W.rackPos.clone().setY(1.5), 45);
      await this.fadeIn(1.2);
      await this.say([
        { who: 'yinsen', text: 'They are coming. Someone saw the camera feed.' },
        { who: 'tony', text: 'Bolt me in. Chest first, then the arms.' },
      ]);
      // Tony steps into the suit: hide him, the suit comes alive
      await this.fadeOut(0.6);
      T.root.visible = false;
      this.suit.power = 0;
      await this.fadeIn(0.6);
      this.cine.cut(new THREE.Vector3(-0.2, 1.6, 2.4), this.W.rackPos.clone().setY(1.7), 40);
      await this.say([{ who: 'yinsen', text: 'The system needs time to power up. I will get you that time.' }]);
    });
    // interactive power-up: route power while the guards come
    this.objective('Route power to the suit — hold E');
    this.ui.toast('HOLD E TO CHARGE · THE GUARDS ARE COMING');
    let charge = 0, guard = 0;
    Y.state = 'idle';
    const g1 = makeCharacter('insurgent'); g1.giveRifle(); g1.position.set(0.4, 0, -12); g1.heading = 0; this.actor(g1, 'guard');
    const g2 = makeCharacter('insurgent'); g2.giveRifle(); g2.position.set(-0.6, 0, -14); g2.heading = 0; this.actor(g2);
    this.camera.position.set(-0.2, 2.2, 0.8);
    this.camera.lookAt(0, 1.2, -6);
    let yRan = false;
    await this.every((dt) => {
      if (this.input.down('KeyE')) { charge += dt / 9; this.mk.reactorLight.intensity = 1 + charge * 3; if (Math.random() < dt * 4) this.audio.servo?.(0.6); }
      guard += dt;
      this.ui.meter('pw', 'SUIT POWER', charge, '#8fdcff');
      // guards approach, Yinsen grabs a rifle and runs out at ~40%
      if (!yRan && charge > 0.35) {
        yRan = true;
        this.bark('yinsen', 'Stay quiet. Finish it!', { priority: true });
        Y.giveRifle();
        this.W.setGate(true);
      }
      if (yRan) {
        Y.speed = 4; Y.heading = 0; Y.position.z -= dt * 4; Y.position.x *= 0.98;
        if (Y.position.z < -10 && !this._shots) { this._shots = true; this.bark('guard', 'Stop! Stop him!'); }
        if (this._shots && Math.random() < dt * 8) this.sfx.gunshot(new THREE.Vector3(0, 1.5, -18));
        if (Y.position.z < -22) { Y.position.set(-3, 0, -36); Y.kill(1); Y.deadT = 5; }
      }
      g1.position.z = Math.min(-7, g1.position.z + dt * (yRan ? 0 : 0.25)); g1.speed = yRan ? 0 : 0.25;
      return charge >= 1;
    });
    this.ui.meter('pw', '', null);
    this.W.setGate(false);
    this.gateClosed = true;
    this.removeActor(g1); this.removeActor(g2);
    this.objectiveDone();
    await this.cutscene(async () => {
      const c = this.W.rackPos;
      this.cine.cut(new THREE.Vector3(c.x + 0.1, 2.0, c.z - 1.4), c.clone().setY(1.9), 32);
      this.suit.power = 0;
      this.mk.head.children.forEach((m) => { if (m.material?.opacity === 0) m.material.opacity = 0.9; });
      await this.tween(1.6, (t) => { this.suit.power = t; });
      this.sfx.thud(null, 1.2);
      this.music.play('action');
      this.cine.move({ to: new THREE.Vector3(c.x + 0.8, 1.2, c.z - 3.4), look: c.clone().setY(1.7), dur: 2.5, fov: 40, ease: easeOut });
      await this.say([]);
    });
    this.suit.heading = 0;
    this._makeController();
    this.player.setYaw(0);
    this.suit.position.z = 0.6; // keeps the chase camera inside the cell, in front of the back wall
    this.player.graceUntil = performance.now() + 2500;
  }

  async _yinsenScene() {
    const Y = this.yinsen;
    if (!Y.alive && Y.position.z > -30) Y.position.set(-3, 0, -36);
    await this.cutscene(async () => {
      this.music.play('somber');
      // he is lying against a crate, wounded
      Y.alive = true; Y.state = 'sit'; Y.deadT = 0; Y.body.rotation.set(0, 0, 0); Y.body.position.set(0, 0, 0);
      Y.position.set(-3.6, 0, -36.2); Y.heading = -Math.PI / 2; Y.dropRifle();
      Y.pose = null;
      this.suit.position.set(-1.8, 0, -36.4); this.suit.heading = Math.PI / 2;
      const head = Y.headWorld(new THREE.Vector3());
      this.cine.cut(head.clone().add(new THREE.Vector3(1.4, 0.4, 1.2)), head.clone().add(new THREE.Vector3(0.6, 0.2, 0)), 38);
      await this.say([
        { who: 'tony', text: 'Yinsen. Come on — we\'ve got a plan. Stick to the plan.' },
        { who: 'yinsen', text: 'I chose this, Stark. Long before tonight.' },
        { who: 'yinsen', text: 'My wife... my children. I will be with them soon.' },
        () => this.cine.move({ to: head.clone().add(new THREE.Vector3(0.7, 0.05, 0.5)), look: head, dur: 5, fov: 30 }),
        { who: 'tony', text: 'Thank you. For saving me.' },
        { who: 'yinsen', text: 'Then live, Stark. Make it count for something.' },
      ]);
      Y.pose = 'unconscious';
      await this.wait(1.5);
      this.suit.heading = 0;
      this.music.play('action');
    });
    this.player.setYaw(0);
  }

  async _flight() {
    const ctl = this.player;
    ctl.enabled = false;
    await this.cutscene(async () => {
      const S = this.suit;
      const start = S.position.clone();
      this.cine.cut(start.clone().add(new THREE.Vector3(8, 2, 6)), start.clone().setY(start.y + 1.5), 45);
      this.sfx.thud(start, 2);
      this.music.play('heroic');
      // jets roar, the stockpile goes up behind him
      const flame = this.sound('flame');
      flame.set(0.7, 1800);
      for (const s of this.stacks) { this.fx.explosion(s.pos.clone().setY(s.pos.y + 2), 3, true); }
      this.audio.explosion(true, start);
      const apex = start.clone().add(new THREE.Vector3(0, 60, -120));
      const land = start.clone().add(new THREE.Vector3(30, 0, -320));
      land.y = this.ext(land.x, land.z);
      this.cine.follow(() => S.position, new THREE.Vector3(10, 4, 12), new THREE.Vector3(0, 1, 0), 3);
      await this.tween(4.2, (t) => {
        const a = start.clone().lerp(apex, t);
        S.position.copy(a);
        S.position.y = start.y + Math.sin(t * Math.PI * 0.5) * 60;
        S.heading = 0;
        this.mk.root.rotation.x = -0.6 * t;
        for (const L of [this.mk.legs.left, this.mk.legs.right]) this.fx.spawn(L.jet.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0, -12, 4), new THREE.Color(1, 0.55, 0.15), 2.2, 0.35, 0.94);
        if (t > 0.7 && Math.random() < 0.2) { this.fx.sparks(S.position.clone().setY(S.position.y + 1)); this.fx.smoke?.(S.position.clone(), new THREE.Vector3(0, -2, 3), 1.5, 0.4, 0.1); }
      }, easeOut);
      flame.set(0.2, 600);
      // falling apart
      await this.tween(3.2, (t) => {
        S.position.copy(apex).lerp(land, t);
        S.position.y = apex.y * (1 - t * t) + land.y * t * t;
        this.mk.root.rotation.x = -0.6 - t * 1.4;
        this.mk.root.rotation.z = t * 0.8;
        if (Math.random() < 0.3) { this.fx.smoke?.(S.position.clone().setY(S.position.y + 1), new THREE.Vector3(0, 2, 6), 2, 0.5, 0.08); }
        if (Math.random() < 0.08) this.fx.debris?.(S.position.clone().setY(S.position.y + 1), 1);
      }, easeIn);
      flame.stop();
      this.fx.dust?.(land.clone(), 6);
      this.fx.explosion(land.clone(), 1.2);
      this.audio.explosion(true, land);
      this.cine.shake(2);
      await this.fadeOut(0.4, '#c8b088');
      // morning: Tony walking in the dunes, the armor scattered behind him
      this.mk.root.visible = false;
      const T = this.tony;
      T.root.visible = true;
      T.position.copy(land).add(new THREE.Vector3(6, 0, -10));
      T.position.y = this.ext(T.position.x, T.position.z);
      T.heading = 0.3;
      T.state = 'injured';
      this.scene.background = new THREE.Color(0xe0c8a0);
      this.moon.intensity = 3.2; this.moon.color.set(0xfff0d0);
      this.scene.fog = new THREE.FogExp2(0xe0c8a0, 0.006);
      this.scene.environmentIntensity = 1.2;
      this.cine.track = null;
      this.cine.cut(T.position.clone().add(new THREE.Vector3(-14, 3, -18)), T.position.clone().setY(T.position.y + 1), 32);
      await this.fadeIn(2);
      await this.every((dt) => { T.speed = 0.9; T.position.addScaledVector(new THREE.Vector3(-Math.sin(T.heading), 0, -Math.cos(T.heading)), dt * 0.9); T.position.y = this.ext(T.position.x, T.position.z); return this.sched.time > (this._walkT ??= this.sched.time + 5); });
      T.speed = 0;
      // rotor noise, helicopters crest the dune
      const rotor = this.sound('rotor');
      rotor.set(0.4);
      T.state = 'wave';
      this.cine.cut(T.position.clone().add(new THREE.Vector3(2, 1.4, 3)), T.position.clone().add(new THREE.Vector3(-4, 4, -20)), 40);
      await this.say([
        { who: 'tony', text: '...Rhodey?' },
        { who: 'rhodey', text: '(over the rotors) Tony! TONY! Medic — get a medic over here!', radio: true },
        { who: 'rhodey', text: 'Next time you ride with me. Understand? With me.' },
      ]);
      rotor.stop();
      await this.fadeOut(2);
    });
  }
}
void easeInOut;

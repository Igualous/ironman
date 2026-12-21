import * as THREE from 'three';
import { Mission } from '../mission.js';
import { StoryWorld, pbr, worldBox, makeSky, bakeEnv, sunLight, setFog, practical, mergeInto, M4s } from '../stage.js';
import { canvas2d, tex } from '../../gfx.js';
import { makeCharacter } from '../actors/human.js';
import { buildMonger } from '../actors/monger.js';
import { SuitController } from '../ctl/suit.js';
import { SETS, buildMalibu } from '../env/malibu.js';
import { buildIndustries } from '../env/industries.js';
import { lightPool } from '../env/kit.js';
import { easeOut, easeIn, easeInOut } from '../sched.js';

// ---------------------------------------------------------------------------
// MISSION 8 — IRON MONGER (chapter finale)
// Stark Industries at night. Obadiah Stane in a 4.6 m war suit.
//   Phase 1 brawler: punches, rotary cannon, charges, grabs (break free!)
//   Phase 2 airborne: thruster dashes, missile volleys — lure him high
//           enough and his armor ices up (the Mark II lesson)
//   Phase 3 crippled on the reactor roof: lure him onto the skylight and
//           have Pepper overload the arc reactor
// Damage shows: plates blow off, the chest reactor is exposed (weak point),
// smoke, sparks, sputtering thrusters, reduced mobility.
// Charging him into cranes/buildings stuns and hurts him.
// Fail: the Mark III is destroyed.
// ---------------------------------------------------------------------------
const REACTOR = new THREE.Vector3(0, 18, -60);
const SKY_R = 10;

export default class MongerMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'air', 'roof'];
    this.summary = '';
  }

  async build() {
    this._complex();
    await this.yield();
    this.parts = buildMonger();
    this.add(this.parts.root);
    this.boss = new Monger(this, this.parts);
    this.boss.pos.set(0, 0, -30);
    this.pepper = this.actor(makeCharacter('pepper'), 'pepper');
    this.pepper.position.set(22, 0, -33);
    this.stane = null;
    this.ctl = new SuitController(this, 'mk3', { energyCap: 0.75, healthMul: 2.4 });
    this.ctl.onDeath = () => this.fail('The Mark III was destroyed. Dodge his charges sideways, break his grabs fast (A/D), and shoot the exposed chest reactor.');
    this.boss.registerTargets(this.ctl.targets);
    this.dlg.register('stane', { talk() {}, mouthPulse() {} });
    this.timeLabel = '23:40';
    this.weatherLabel = 'CLEAR · NIGHT';
    this.hum = this.sound('hum');
  }

  // ===================== the Stark Industries complex =====================
  _complex() {
    const S = this.scene;
    const world = new StoryWorld({ height: () => 0 });
    this.world = world;
    const moonDir = new THREE.Vector3(0.4, 0.5, 0.6).normalize();
    const sky = makeSky({ zenith: 0x07101e, horizon: 0x3c4256, ground: 0x121820, sunDir: moonDir, sunColor: 0x9aaad0, sunSize: 0.99988, stars: 0.8, haze: 0.5 });
    S.add(sky);
    S.environment = bakeEnv(this.renderer, { sky });
    S.environmentIntensity = 1.35;
    this.moon = sunLight(S, { dir: moonDir, color: 0x9aa8d0, intensity: 1.0, range: 90, size: this.story.quality.p.shadowSize });
    S.add(new THREE.HemisphereLight(0x7894c8, 0x57453a, 1.35));
    S.fog = new THREE.FogExp2(0x1d2638, 0.0035);
    setFog({ heightK: 0.012, sunDir: moonDir, sunColor: new THREE.Color(0x425a82) });

    const ground = new THREE.Mesh(worldBox(800, 0.2, 800), pbr('concrete', { scale: 6, color: 0x8c8e92 }));
    ground.position.y = -0.1; ground.receiveShadow = true; S.add(ground);
    // painted road lines
    const lineM = new THREE.MeshBasicMaterial({ color: 0xc0a040 });
    void lineM;   // road markings now come with the roads (env/industries.js)

    // facade texture: lit window grid
    const [c, g] = canvas2d(256, 256);
    g.fillStyle = '#2a2c30'; g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = Math.random() < 0.35 ? '#ffd890' : '#111418'; g.fillRect(x * 32 + 6, y * 32 + 8, 20, 14); }
    const fTex = tex(c); fTex.repeat.set(1 / 8, 1 / 8);
    const facade = new THREE.MeshStandardMaterial({ map: fTex, emissiveMap: fTex, emissive: 0xffffff, emissiveIntensity: 0.6, roughness: 0.6, metalness: 0.3 });
    const metal = pbr('steel', { scale: 4, color: 0x8a9098 });
    const blds = [], bm = [], specs = [];
    const building = (x, z, w, h, d, mat = facade) => {
      if (mat === facade) specs.push({ x, z, w, h, d });
      else bm.push({ geo: worldBox(w, h, d), matrix: M4s(x, h / 2, z, 0, 1, 1, 1) });
      world.addBox(x, 0, z, w, h, d, 'building');
    };
    // the arc reactor building: walkable roof at y=18 with a skylight ring
    const rb = { x: REACTOR.x, z: REACTOR.z, w: 70, d: 50, h: 18 };
    for (const [x, z, w, d] of [[rb.x, rb.z - 17.5, 70, 15], [rb.x, rb.z + 17.5, 70, 15], [rb.x - 22.5, rb.z, 25, 20], [rb.x + 22.5, rb.z, 25, 20]]) building(x, z, w, rb.h, d, metal);
    world.addBox(rb.x, 0, rb.z, 20, rb.h - 0.4, 20, 'building');   // reactor core volume under the skylight
    // skylight glass + the giant reactor glow beneath it
    const glass = new THREE.Mesh(new THREE.CircleGeometry(SKY_R, 48).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.35, roughness: 0.05, metalness: 0.2, emissive: 0x4fb8ff, emissiveIntensity: 0.6 }));
    glass.position.set(rb.x, rb.h + 0.05, rb.z); S.add(glass);
    this.skylight = glass;
    const frame = new THREE.Mesh(new THREE.TorusGeometry(SKY_R, 0.35, 8, 48), metal);
    frame.rotation.x = Math.PI / 2; frame.position.set(rb.x, rb.h + 0.2, rb.z); S.add(frame);
    for (let i = 0; i < 8; i++) { const b = new THREE.Mesh(worldBox(SKY_R * 2, 0.25, 0.25), metal); b.position.set(rb.x, rb.h + 0.15, rb.z); b.rotation.y = i * Math.PI / 8; S.add(b); }
    this.coreLight = practical(S, new THREE.Vector3(rb.x, rb.h + 4, rb.z), { color: 0x8fdcff, intensity: 120, distance: 60, decay: 1.4 });
    const beamM = new THREE.MeshBasicMaterial({ color: 0x9fe4ff, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.beam = new THREE.Mesh(new THREE.CylinderGeometry(SKY_R * 0.9, SKY_R, 400, 32, 1, true), beamM);
    this.beam.position.set(rb.x, rb.h + 200, rb.z); S.add(this.beam);
    // other halls, office tower, tanks
    building(-90, 40, 60, 24, 40); building(95, 30, 50, 20, 60); building(60, -140, 40, 14, 40); building(-110, -100, 30, 62, 30);
    building(-40, -150, 50, 16, 30); building(140, -60, 30, 28, 30);
    void blds;
    S.add(mergeInto(bm, metal));
    // architecture, grounds, signage and street lighting (env/industries.js)
    buildIndustries(this, { S, world, specs, rb, metal });
    // signage
    const [sc, sg] = canvas2d(1024, 256);
    sg.fillStyle = '#000'; sg.fillRect(0, 0, 1024, 256); sg.fillStyle = '#e8f0ff'; sg.font = 'bold 150px Arial'; sg.textAlign = 'center'; sg.fillText('STARK', 512, 190);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(30, 7.5), new THREE.MeshBasicMaterial({ map: tex(sc, { repeat: false }), transparent: true, blending: THREE.AdditiveBlending, toneMapped: false }));
    sign.position.set(-110, 52, -84.2); S.add(sign);
    const tankM = pbr('steel', { scale: 3, color: 0xb0b4b8 });
    const tanks = [];
    for (let i = 0; i < 5; i++) { tanks.push({ geo: new THREE.CylinderGeometry(4, 4, 12, 24), matrix: M4s(-60 + i * 10, 6, 70, 0, 1, 1, 1) }); world.addBox(-60 + i * 10, 0, 70, 8, 12, 8, 'building'); }
    S.add(mergeInto(tanks, tankM));
    // gantry cranes (collapsible when the Monger charges into them)
    this.cranes = [];
    for (const [x, z, ry] of [[-35, 25, 0.3], [45, 0, -0.4], [-50, -40, 1.2]]) {
      const grp = new THREE.Group();
      const parts = [];
      for (const s of [-1, 1]) parts.push({ geo: worldBox(1.2, 32, 1.2), matrix: M4s(s * 5, 16, 0, 0, 1, 1, 1) });
      parts.push({ geo: worldBox(30, 1.6, 1.6), matrix: M4s(8, 32, 0, 0, 1, 1, 1) });
      for (let k = 0; k < 6; k++) parts.push({ geo: worldBox(10, 0.4, 0.4), matrix: M4s(0, 4 + k * 5, 0, 0, 1, 1, 1) });
      grp.add(mergeInto(parts, new THREE.MeshStandardMaterial({ color: 0xc8a020, metalness: 0.6, roughness: 0.5 })));
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff3020 }));
      lamp.position.set(22, 33, 0); grp.add(lamp);
      grp.position.set(x, 0, z); grp.rotation.y = ry;
      S.add(grp);
      const box = world.addBox(x, 0, z, 12, 32, 3, 'crane');
      this.cranes.push({ grp, box, pos: new THREE.Vector3(x, 0, z), down: false });
    }
    // flood lights on poles
    for (const [x, z] of [[-20, 0], [25, 15], [-5, 40], [60, -40], [-70, -20], [10, -100]]) {
      const pole = new THREE.Mesh(worldBox(0.4, 14, 0.4), metal); pole.position.set(x, 7, z); S.add(pole);
      const head = new THREE.Mesh(worldBox(1.6, 0.5, 0.8), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0d0, emissiveIntensity: 3 })); head.position.set(x, 14, z); S.add(head);
      lightPool(this).add(new THREE.Vector3(x, 13.5, z), { color: 0xfff0d8, intensity: 70, distance: 45, decay: 1.4 });
    }
    // distant city
    const cityM = new THREE.MeshBasicMaterial({ color: 0xffc070, transparent: true, opacity: 0.18, fog: false });
    // (the city itself is a field of lights now: env/industries.js)
    for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(3000, 30 + i * 30), cityM); m.position.set(0, 5, -1700 - i * 60); cityM.opacity = 0.07; S.add(m); }
    this.onUpdate(() => {
      const cp = this.camera.position;
      this.moon.follow(_f.set(cp.x, 0, cp.z));
      glass.material.emissiveIntensity = 0.5 + Math.sin(this.time * 2) * 0.15 + (this.overload || 0) * 4;
    });
    void SETS; void buildMalibu;
  }

  craneHit(pos) {
    for (const c of this.cranes) {
      if (c.down) continue;
      if (Math.hypot(pos.x - c.pos.x, pos.z - c.pos.z) < 9) {
        c.down = true;
        this.world.remove(c.box);
        this.sfx.thud(c.pos, 2); this.audio.explosion(true, c.pos);
        const axis = new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
        const q0 = c.grp.quaternion.clone();
        this.sched.tween(2.2, (t) => { c.grp.quaternion.copy(q0).premultiply(new THREE.Quaternion().setFromAxisAngle(axis, t * Math.PI / 2.05)); }, easeIn).then(() => {
          this.fx.dust?.(c.pos.clone(), 5); this.fx.explosion(c.pos.clone().addScaledVector(new THREE.Vector3(-axis.z, 0, axis.x), 14), 1.5);
          this.sfx.thud(c.pos, 2.5);
        }).catch(() => {});
        return true;
      }
    }
    return false;
  }

  tick(dt) {
    this.hum.set(0.06 + (this.overload || 0) * 0.3, 120 + (this.overload || 0) * 200);
    if (this.fight) this.boss.update(dt, this.ctl);
    else this.boss.animate(dt);
    if (this.boss.hp !== this._bossBarHp) { this._bossBarHp = this.boss.hp; this.story.hud.setBoss(this.boss.hp / this.boss.max); }
  }

  // ===================== script =====================
  async run(cp) {
    const ci = this.cpIndex(cp);
    const ctl = this.ctl, B = this.boss;
    this.player = ctl;
    if (ci === 0) {
      ctl.place(new THREE.Vector3(30, 60, 120), Math.PI * 0.95);
      ctl.player.grounded = false;
      await this._intro();
      this.checkpoint('start', true);
    } else {
      // resume: start airborne, away from the boss, with a short grace period
      ctl.place(new THREE.Vector3(10, ci === 1 ? 45 : 0, 20), 0);
      if (ci === 1) { ctl.player.grounded = false; this.boss.pos.set(0, 0, -60); }
      ctl.graceUntil = performance.now() + 3500;
      this.ui.setFade(1); this.fadeIn(1);
    }
    this.story.setWantsLock(true);
    this.story.hud.showBoss('IRON MONGER');
    this.fight = true;
    this.music.play('boss');
    if (ci === 0) {
      B.phase = 1;
      B.floor = B.max * 0.6;
      this.objective('Defeat Iron Monger — dodge his charges, break his grabs');
      this.ui.toast('SHOOT THE BACK THRUSTERS · LURE HIS CHARGES INTO CRANES');
      await this.until(() => B.hp <= B.max * 0.65);
      await this._toAir();
      this.checkpoint('air');
    }
    if (ci === 1) { B.hp = B.max * 0.64; B.applyDamageState(true); }
    if (ci <= 1) {
      B.phase = 2;
      B.flying = true;
      B.floor = B.max * 0.28;
      this.objective('He can fly now. Lure him up — climb above 800 m');
      this.bark('jarvis', 'Sir, his suit uses the same alloy as the Mark II. Recall the icing problem?', { priority: true });
      await this.until(() => B.hp <= B.max * 0.3 || B.frozenDone);
      if (!B.frozenDone && B.hp > B.max * 0.3) await this.until(() => B.hp <= B.max * 0.3);
      if (B.hp > B.max * 0.3) B.hp = B.max * 0.3;
      await this._toRoof();
      this.checkpoint('roof');
    }
    if (ci === 2) { B.hp = B.max * 0.3; B.applyDamageState(true); B.pos.set(0, 18, -78); ctl.place(new THREE.Vector3(0, 18.2, -42), 0); }
    B.phase = 3;
    B.flying = false;
    B.floor = B.max * 0.2;
    this.objective('Lure Iron Monger onto the skylight');
    this.ui.toast('STAY CLOSE TO THE GLASS — LET HIM COME TO YOU');
    const mk = this.marker(REACTOR.clone().setY(19), 'SKYLIGHT');
    let ready = false;
    this.onKey = (code) => { if (code === 'KeyF' && B.onSkylight()) ready = true; };
    await this.every(() => {
      const on = B.onSkylight();
      this.ui.prompt(on ? 'F' : null, on ? 'Tell Pepper: overload the reactor!' : null);
      return ready;
    });
    this.onKey = null;
    mk.remove();
    this.objectiveDone();
    await this._finale();
  }

  async _intro() {
    const B = this.boss, ctl = this.ctl;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.music.play('tension');
      B.pos.set(0, 0, -32);
      B.heading = 0;
      this.cine.cut(new THREE.Vector3(18, 2, -10), B.pos.clone().setY(5), 35);
      await this.fadeIn(1.5);
      await this.say([
        { who: 'pepper', text: '(on the phone) Tony, it\'s Obadiah. He built his own suit from your designs. He\'s here — at the reactor building!' },
      ]);
      // the Monger rises
      B.eyeFlare = 1;
      this.cine.move({ to: new THREE.Vector3(6, 1, -18), look: B.pos.clone().setY(7), dur: 4, fov: 30, ease: easeOut });
      this.sfx.thud(B.pos, 2);
      await this.say([
        { who: 'stane', text: 'Tony. You never could leave well enough alone. You always thought too small.' },
        { who: 'stane', text: 'I took your little toy and made it bigger. Better. Mine.' },
      ]);
      ctl.place(new THREE.Vector3(6, 0, -6), Math.PI);
      ctl.player.yaw = 0;
      this.cine.cut(new THREE.Vector3(14, 2.5, 4), new THREE.Vector3(3, 3, -20), 42);
      this.audio.land?.(30);
      this.fx.dust?.(ctl.position.clone(), 2.5);
      await this.say([{ who: 'tony', text: 'Obie. You\'re a big man. But you\'re in a big suit. Let\'s see how you move.' }]);
      // Face the arena when control returns; the landing shot faces the camera.
      ctl.player.group.rotation.y = ctl.player.yaw;
    });
  }

  async _toAir() {
    const B = this.boss;
    this.fight = false;
    await this.cutscene(async () => {
      B.blowChest();
      this.cine.cut(B.pos.clone().add(new THREE.Vector3(9, 6, 10)), B.pos.clone().setY(6), 38);
      await this.say([
        { who: 'stane', text: 'You\'re going to make me use the flight systems, Tony? Fine. Let\'s see who goes higher.' },
      ]);
      B.flying = true;
      await this.tween(1.5, (t) => { B.pos.y = t * 25; B.thrust = 1; }, easeIn);
    });
    this.fight = true;
  }

  async _toRoof() {
    const B = this.boss, ctl = this.ctl;
    this.fight = false;
    B.hp = Math.max(B.hp, B.max * 0.3);
    await this.cutscene(async () => {
      B.flying = false;
      B.pos.set(0, 18, -80); B.heading = 0;
      ctl.place(new THREE.Vector3(0, 18.2, -40), 0);
      this.cine.cut(new THREE.Vector3(14, 22, -48), new THREE.Vector3(0, 19, -62), 45);
      this.fx.dust?.(B.pos.clone(), 4);
      this.sfx.thud(B.pos, 2.5);
      ctl.player.energy = ctl.player.def.stats.maxEnergy * 0.3;
      await this.say([
        { who: 'jarvis', text: 'Sir, power is critical. The suit cannot sustain flight much longer.' },
        { who: 'tony', text: 'Pepper — the big reactor. Overload it. Blow the roof.' },
      ]);
    });
    this.fight = true;
  }

  async _finale() {
    const B = this.boss, ctl = this.ctl;
    this.fight = false;
    this.story.hud.hideBoss();
    ctl.enabled = false;
    await this.cutscene(async () => {
      this.music.play('heroic');
      this.cine.cut(REACTOR.clone().add(new THREE.Vector3(24, 10, 24)), REACTOR.clone().setY(22), 40);
      await this.say([{ who: 'tony', text: 'Pepper! NOW!' }]);
      // overload: the skylight blazes, a pillar of light swallows the Monger
      this.audio.warning?.();
      await this.tween(1.6, (t) => { this.overload = t; this.coreLight.intensity = 120 + t * 2000; this.beam.material.opacity = t * 0.8; }, easeIn);
      this.fx.explosion(REACTOR.clone(), 6, true);
      this.audio.explosion(true, REACTOR);
      this.cine.shake(2.5);
      await this.fadeOut(0.3, '#dff6ff');
      B.dead = true;
      this.parts.root.visible = false;
      ctl.player.group.position.set(REACTOR.x + 16, 18.1, REACTOR.z + 10);
      await this.wait(0.6);
      this.beam.material.opacity = 0.2;
      this.coreLight.intensity = 30;
      this.overload = 0;
      await this.fadeIn(1.6, '#dff6ff');
      for (let i = 0; i < 6; i++) this.fx.explosion(REACTOR.clone().add(new THREE.Vector3((Math.random() - 0.5) * 20, Math.random() * 4, (Math.random() - 0.5) * 20)), 2);
      this.cine.cut(ctl.position.clone().add(new THREE.Vector3(-4, 2, 5)), ctl.position.clone().setY(ctl.position.y + 0.5), 40);
      await this.say([{ who: 'jarvis', text: 'Sir... sir? Power at two percent. Remarkably, you are alive.' }, { who: 'tony', text: '...Ow.' }]);
      await this.fadeOut(2);
      this.beam.material.opacity = 0;
    });
    // ---------------- epilogue: the press conference ----------------
    await this._epilogue();
  }

  async _epilogue() {
    // rebuild a press room on the spot (separate set far away)
    const o = new THREE.Vector3(600, 0, 0);
    const S = this.scene;
    const floor = new THREE.Mesh(worldBox(20, 0.4, 18), new THREE.MeshStandardMaterial({ color: 0x2a3040 })); floor.position.set(o.x, -0.2, o.z); S.add(floor);
    const wallM = new THREE.MeshStandardMaterial({ color: 0x1c2232, roughness: 0.85 });
    for (const [x, z, w, d] of [[o.x - 10, o.z, 0.3, 18], [o.x + 10, o.z, 0.3, 18], [o.x, o.z + 9, 20, 0.3], [o.x, o.z - 9, 20, 0.3]]) { const wm = new THREE.Mesh(worldBox(w, 6, d), wallM); wm.position.set(x, 3, z); S.add(wm); }
    const ceil = new THREE.Mesh(worldBox(20, 0.3, 18), wallM); ceil.position.set(o.x, 6, o.z); S.add(ceil);
    const [c, g] = canvas2d(1024, 512);
    g.fillStyle = '#121c30'; g.fillRect(0, 0, 1024, 512); g.fillStyle = '#e8eef8'; g.font = 'bold 86px Arial'; g.textAlign = 'center'; g.fillText('STARK', 512, 240); g.font = '40px Arial'; g.fillText('INDUSTRIES', 512, 300);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(14, 7), new THREE.MeshStandardMaterial({ map: tex(c, { repeat: false }), emissiveMap: tex(c, { repeat: false }), emissive: 0xffffff, emissiveIntensity: 0.3 }));
    back.position.set(o.x, 3.5, o.z - 8); S.add(back);
    // press-room lighting: key, fill, rim on the podium + soft ambient
    practical(S, new THREE.Vector3(o.x + 2, 4.5, o.z - 1), { color: 0xfff4e8, intensity: 90, distance: 22, decay: 1.3 });
    practical(S, new THREE.Vector3(o.x - 4, 3.5, o.z + 3), { color: 0xd8e4ff, intensity: 45, distance: 20, decay: 1.3 });
    practical(S, new THREE.Vector3(o.x, 4.2, o.z - 7), { color: 0xffe0c0, intensity: 40, distance: 10, decay: 1.4 });
    const amb = new THREE.HemisphereLight(0xc8d0e0, 0x302820, 0.9);
    amb.position.set(o.x, 5, o.z);
    S.add(amb);
    const podium = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.15, 0.6), new THREE.MeshStandardMaterial({ color: 0x20283a, metalness: 0.4, roughness: 0.4 }));
    podium.position.set(o.x, 0.575, o.z - 4.45); S.add(podium);
    const tony = this.actor(makeCharacter('tonyTux'), 'tony');
    tony.position.set(o.x, 0, o.z - 5); tony.face(new THREE.Vector3(o.x, 0, o.z + 5)); tony.state = 'podium';
    const reps = [];
    for (let i = 0; i < 10; i++) { const r = makeCharacter('reporter'); r.position.set(o.x - 5 + (i % 5) * 2.4, 0, o.z + 1 + Math.floor(i / 5) * 2); r.heading = 0; r.state = i < 5 ? 'sit' : 'idle'; this.actor(r); reps.push(r); }
    this.pepper.position.set(o.x + 5, 0, o.z - 4); this.pepper.face(tony.position);
    const agent = this.actor(makeCharacter('agent'), 'agent'); agent.position.set(o.x - 5, 0, o.z - 4.5); agent.face(tony.position); agent.state = 'crossed';
    this.ctl.player.group.visible = false;
    this.story.hud.setActive(false);
    this.ctl.hudOn = false;
    await this.cutscene(async () => {
      this.music.play('somber');
      this.cine.cut(new THREE.Vector3(o.x + 2.2, 2.3, o.z - 0.5), tony.headWorld(new THREE.Vector3()), 38);
      await this.fadeIn(1.5);
      const flashes = setInterval(() => { const r = reps[Math.floor(Math.random() * reps.length)]; this.fx.flash?.(r.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0, 0.1, -0.3)), 0xffffff, 2.5, 0.06); }, 400);
      await this.say([
        { who: 'agent', text: 'Read the statement as written, Mr. Stark. You were offshore all weekend. The armor is a prototype. That is all they need.' },
        { who: 'reporter', text: 'Mr. Stark — witnesses put you at the plant last night. People are saying the man in the armor... is you.' },
        { who: 'tony', text: 'People say a lot of things. A billionaire in a flying suit, fighting giant robots? That would be absurd. Honestly.' },
        { who: 'reporter', text: 'So you\'re denying it?' },
        { who: 'tony', text: 'I was going to read the card. I\'m not great with cards. The truth is...' },
        () => { this.music.play('silence'); this.cine.move({ to: tony.headWorld(new THREE.Vector3()).add(new THREE.Vector3(0.25, 0, 1.6)), look: tony.headWorld(new THREE.Vector3()), dur: 3.5, fov: 28, ease: easeInOut }); },
        { who: 'tony', text: '...', dur: 2.2 },
      ]);
      clearInterval(flashes);
      // the line
      this.music.play('heroic');
      this.ui.subtitle('Tony Stark', '#ffb648', '<span style="font-size:1.6em;letter-spacing:0.08em">I am Iron Man.</span>');
      this.dlg.actors.tony?.talk(true);
      this.dlg._speak('tony', 'I am Iron Man.');
      await this.wait(3.2);
      this.dlg.actors.tony?.talk(false);
      for (let i = 0; i < 30; i++) setTimeout(() => this.fx.flash?.(reps[i % reps.length].headWorld(new THREE.Vector3()), 0xffffff, 3, 0.06), i * 60);
      this.ui.subtitle();
      await this.wait(1.4);
      await this.fadeOut(1.5);
    });
  }
}
const _f = new THREE.Vector3();

// ===========================================================================
// Iron Monger AI + animation
// ===========================================================================
class Monger {
  constructor(m, parts) {
    this.m = m;
    this.p = parts;
    this.pos = parts.root.position;
    this.vel = new THREE.Vector3();
    this.heading = 0;
    this.max = 4200;
    this.hp = this.max;
    this.floor = 0;
    this.phase = 1;
    this.mode = 'stalk';
    this.mt = 0;           // time in mode
    this.cd = { punch: 2, fire: 3, charge: 6, grab: 8, missile: 6, dash: 5 };
    this.stun = 0;
    this.mob = 1;
    this.flying = false;
    this.thrust = 0;
    this.phaseT = 0;
    this.walkPh = 0;
    this.eyeFlare = 0;
    this.exposed = false;
    this.platesLost = 0;
    this.smokers = 0;
    this.gunSpin = 0;
    this.dead = false;
    this.missiles = [];
    this.frozen = 0;
    this.frozenDone = false;
    // thruster flames
    this.flames = parts.thrusters.map((n) => {
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.9, 10, 1, true).rotateX(Math.PI).translate(0, -0.45, 0), new THREE.MeshBasicMaterial({ color: 0x9fe4ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      n.add(f);
      return f;
    });
  }

  registerTargets(T) {
    const P = this.p;
    this.zReactor = new THREE.Vector3(); this.zBack = new THREE.Vector3(); this.zBody = new THREE.Vector3();
    // order matters: bolts hit the first sphere they cross
    this.tReactor = T.add({ position: this.zReactor, radius: 0.9, label: 'REACTOR', onDamage: (a, hp) => this.damage(a * (this.exposed ? 2.6 : 0.35), hp, 'reactor') });
    this.tBack = T.add({ position: this.zBack, radius: 1.1, label: 'THRUSTERS', onDamage: (a, hp) => this.damage(a * 1.5, hp, 'back') });
    this.tBody = T.add({ position: this.zBody, radius: 2.8, label: 'IRON MONGER', onDamage: (a, hp) => this.damage(a * 0.6, hp, 'body') });
    void P;
  }

  onSkylight() { return Math.hypot(this.pos.x - REACTOR.x, this.pos.z - REACTOR.z) < SKY_R - 1.5 && Math.abs(this.pos.y - REACTOR.y) < 2; }

  damage(amt, hitPos, zone) {
    if (this.dead) return;
    this.hp = Math.max(this.floor, this.hp - amt);
    if (hitPos && Math.random() < 0.5) this.m.fx.sparks(hitPos.clone(), new THREE.Color(1, 0.7, 0.3));
    if (zone === 'back' && Math.random() < 0.15) this.mob = Math.max(0.5, this.mob - 0.02);
    this.applyDamageState();
  }

  // progressive visible damage
  applyDamageState(instant = false) {
    const f = this.hp / this.max;
    const want = f < 0.85 ? (f < 0.65 ? (f < 0.45 ? (f < 0.25 ? 4 : 3) : 2) : 1) : 0;
    while (this.platesLost < want) {
      this.platesLost++;
      const idx = { 1: [0, 5], 2: [1, 2, 3], 3: [6, 8, 10], 4: [4, 7, 9, 11] }[this.platesLost] || [];
      for (const i of idx) this._blowPlate(this.p.plates[i], instant);
      this.smokers = Math.min(this.p.damagePoints.length, this.platesLost * 2);
      this.mob = Math.min(this.mob, 1 - this.platesLost * 0.1);
      if (this.platesLost >= 2) this.exposed = true;
      if (!instant) { this.m.audio.explosion(false, this.pos); this.m.bark('jarvis', ['Armor breach on the left flank.', 'His chest plating is gone — the reactor is exposed, sir!', 'He\'s losing hydraulic pressure.', 'Thruster integrity failing.'][this.platesLost - 1] || '', { priority: true }); }
    }
  }
  blowChest() { this.hp = Math.min(this.hp, this.max * 0.64); this.applyDamageState(); this.exposed = true; }

  _blowPlate(pl, instant) {
    if (!pl || !pl.parent) return;
    const wp = pl.getWorldPosition(new THREE.Vector3());
    if (instant) { pl.visible = false; return; }
    // detach into the world and tumble away
    const q = pl.getWorldQuaternion(new THREE.Quaternion());
    const sc = pl.getWorldScale(new THREE.Vector3());
    this.m.scene.attach(pl);
    pl.position.copy(wp); pl.quaternion.copy(q); pl.scale.copy(sc);
    const v = wp.clone().sub(this.pos.clone().setY(wp.y)).setY(0).normalize().multiplyScalar(8).setY(8);
    const spin = new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    this.m.fx.explosion(wp.clone(), 0.8);
    let t = 0;
    this.m.sched.every((dt) => {
      t += dt; v.y -= 20 * dt; pl.position.addScaledVector(v, dt); pl.rotation.x += spin.x * dt; pl.rotation.z += spin.z * dt;
      if (pl.position.y < 0.2) { pl.position.y = 0.2; v.multiplyScalar(0.3); }
      return t > 4;
    }).catch(() => {});
  }

  _face(target, dt, rate = 3) {
    const want = Math.atan2(-(target.x - this.pos.x), -(target.z - this.pos.z));
    let d = want - this.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
    this.heading += THREE.MathUtils.clamp(d, -rate * dt, rate * dt);
    return Math.abs(d);
  }

  _setMode(m) { this.mode = m; this.mt = 0; }

  update(dt, ctl) {
    if (this.dead) return;
    const p = ctl.position;
    this.mt += dt;
    for (const k in this.cd) this.cd[k] -= dt;
    const S = this.m.world;
    const toP = p.clone().sub(this.pos);
    const dist = toP.length();
    const flatD = Math.hypot(toP.x, toP.z);
    const playerLow = p.y - S.groundHeight(p.x, p.z) < 6 || (ctl.player.grounded);

    // ---- icing at altitude (phase 2): the lesson from the Mark II ----
    if (this.flying && this.pos.y > 780 && !this.frozenDone) {
      this.frozen = 1; this.frozenDone = true;
      this._setMode('frozen');
      this.m.bark('stane', 'What — my systems — the ice! TONY!', { priority: true });
      this.m.bark('tony', 'How\'d you solve the icing problem, Obie? Oh right. You didn\'t.', { priority: false });
      this.m.story.hud.alert('TARGET ICED — SYSTEMS FROZEN', 'warn', 3);
    }

    if (this.stun > 0) {
      this.stun -= dt;
      this.thrust = 0;
      this._anim(dt, 'stunned');
      this._updateMissiles(dt, ctl);
      this._fx(dt);
      return;
    }

    switch (this.mode) {
      case 'frozen': {
        // falls out of the sky like a statue, takes a huge hit on impact
        this.vel.y -= 25 * dt;
        this.pos.addScaledVector(this.vel, dt);
        this.p.root.rotation.z += dt * 0.8;
        const g = S.supportHeight(this.pos.x, this.pos.z);
        if (this.pos.y <= g) {
          this.pos.y = g; this.vel.set(0, 0, 0); this.p.root.rotation.z = 0;
          this.m.fx.explosion(this.pos.clone(), 3, true); this.m.audio.explosion(true, this.pos); this.m.fx.dust?.(this.pos.clone(), 6);
          this.hp = Math.max(this.floor, this.hp - this.max * 0.2);
          this.applyDamageState();
          this.stun = 4;
          this.flying = false;
          this.phase = 2;
          this._setMode('stalk');
          setTimeout(() => { if (!this.dead) this.flying = true; }, 6000);
        }
        this._anim(dt, 'frozen');
        this._fx(dt);
        return;
      }
      case 'stalk': {
        this._face(p, dt, 2.2);
        if (this.flying) {
          // airborne pursuit: hold an offset from the player, climbing with him
          const goal = p.clone().add(new THREE.Vector3(Math.sin(this.m.time * 0.4) * 30, 6, Math.cos(this.m.time * 0.4) * 30));
          const d = goal.sub(this.pos);
          this.vel.lerp(d.clampLength(0, 45 * this.mob), Math.min(1, dt * 1.2));
          this.thrust = 1;
        } else {
          const spd = (this.phase === 3 ? 3 : 4.6) * this.mob;
          if (flatD > 5) this.vel.set(-Math.sin(this.heading) * spd, 0, -Math.cos(this.heading) * spd); else this.vel.set(0, 0, 0);
          this.thrust = 0;
        }
        // choose an attack
        if (flatD < 5.5 && playerLow && this.cd.grab <= 0 && Math.random() < 0.4) { this.cd.grab = 9; this._setMode('grabWind'); }
        else if (flatD < 6 && playerLow && this.cd.punch <= 0) { this.cd.punch = 2.4; this._setMode('punch'); }
        else if (!this.flying && playerLow && flatD > 12 && flatD < 45 && this.cd.charge <= 0 && this.phase !== 3) { this.cd.charge = 7; this._setMode('chargeWind'); }
        else if (this.flying && dist > 12 && dist < 90 && this.cd.dash <= 0) { this.cd.dash = 5; this._setMode('dashWind'); }
        else if (dist > 9 && dist < 140 && this.cd.fire <= 0) { this.cd.fire = this.phase === 3 ? 5 : 4; this._setMode('fire'); }
        else if (this.phase >= 2 && dist > 20 && this.cd.missile <= 0) { this.cd.missile = 9; this._fireMissiles(ctl); }
        break;
      }
      case 'punch': {
        this.vel.multiplyScalar(0.8);
        this._face(p, dt, 4);
        if (this.mt > 0.65 && !this.hitDone) {
          this.hitDone = true;
          const fist = this.p.arms.right.hand.getWorldPosition(new THREE.Vector3());
          this.m.sfx.thud(fist, 1.4);
          if (fist.distanceTo(p.clone().setY(p.y + 1)) < 3.6) {
            ctl.takeDamage(32);
            ctl.player.velocity.add(toP.clone().setY(0).normalize().multiplyScalar(28).setY(10));
            ctl.player.grounded = false;
            this.m.cine.shake?.(0.6);
            this.m.fx.sparks(fist.clone(), new THREE.Color(1, 0.8, 0.4));
          }
        }
        if (this.mt > 1.2) { this.hitDone = false; this._setMode('stalk'); }
        break;
      }
      case 'fire': {
        this.vel.multiplyScalar(0.85);
        this._face(p, dt, 3);
        this.gunSpin += dt * 30;
        if (this.mt > 0.4 && this.mt < 2.4) {
          this.fireAcc = (this.fireAcc || 0) + dt;
          while (this.fireAcc > 0.08) {
            this.fireAcc -= 0.08;
            const gun = this.p.gun;
            const muzzle = gun.localToWorld(gun.userData.muzzle.clone());
            const hit = Math.random() < (this.phase === 3 ? 0.2 : 0.26) && this.m.world.los(muzzle, p.clone().setY(p.y + 1));
            const end = p.clone().add(new THREE.Vector3((Math.random() - 0.5) * (hit ? 0.6 : 6), 1 + (Math.random() - 0.5) * (hit ? 0.5 : 4), (Math.random() - 0.5) * (hit ? 0.6 : 6)));
            this._tracer(muzzle, end);
            this.m.fx.flash?.(muzzle, 0xffc070, 0.6, 0.05);
            this.m.sfx.gunshot(muzzle, { heavy: true, dist: dist / 40 });
            if (hit) ctl.takeDamage(2.2);
          }
        }
        if (this.mt > 2.6) this._setMode('stalk');
        break;
      }
      case 'chargeWind': {
        this.vel.set(0, 0, 0);
        this._face(p, dt, 5);
        this.thrust = this.mt / 0.9;
        if (this.mt > 0.9) { this.chargeDir = p.clone().sub(this.pos).setY(0).normalize(); this._setMode('charge'); this.m.sfx.thud(this.pos, 1.5); }
        break;
      }
      case 'charge': {
        this.thrust = 1;
        this.vel.copy(this.chargeDir).multiplyScalar(30 * Math.max(0.6, this.mob));
        // hit the player?
        if (!this.hitDone && this.pos.distanceTo(p) < 4) {
          this.hitDone = true;
          ctl.takeDamage(28);
          ctl.player.velocity.add(this.chargeDir.clone().multiplyScalar(34).setY(12));
          ctl.player.grounded = false;
          this.m.cine.shake?.(0.8);
        }
        // slam into structures: stunned and hurt
        const ahead = this.pos.clone().addScaledVector(this.chargeDir, 3).setY(this.pos.y + 3);
        const crane = this.m.craneHit(ahead);
        if (crane || S.pointInSolid(ahead)) {
          this.stun = crane ? 3.5 : 2.5;
          this.hp = Math.max(this.floor, this.hp - (crane ? 260 : 160));
          this.applyDamageState();
          this.m.fx.explosion(ahead, 1.4); this.m.audio.explosion(false, ahead);
          this.m.bark('jarvis', crane ? 'He hit the crane, sir! He\'s stunned!' : 'Direct impact — he\'s dazed.', { priority: true });
          this.vel.set(0, 0, 0);
          this.hitDone = false;
          this._setMode('stalk');
        }
        if (this.mt > 1.3) { this.hitDone = false; this._setMode('stalk'); }
        break;
      }
      case 'grabWind': {
        this.vel.multiplyScalar(0.7);
        this._face(p, dt, 5);
        if (this.mt > 0.55) {
          if (this.pos.distanceTo(p) < 5 && playerLow) { this._setMode('grab'); this.grabFill = 0; this.m.bark('stane', 'Got you!', { priority: true }); }
          else this._setMode('stalk');
        }
        break;
      }
      case 'grab': {
        // Tony is held in the right fist: mash A / D to break free
        ctl.enabled = false;
        const fist = this.p.arms.right.hand.getWorldPosition(new THREE.Vector3());
        ctl.player.group.position.copy(fist).add(new THREE.Vector3(0, -1.2, 0));
        ctl.player.velocity.set(0, 0, 0);
        const I = this.m.input;
        const k = I.down('KeyA') ? 'a' : I.down('KeyD') ? 'd' : null;
        if (k && k !== this.lastMash) { this.grabFill += 0.11; this.lastMash = k; this.m.audio.servo?.(0.5); }
        this.grabFill -= dt * 0.12;
        this.m.ui.meter('grab', 'BREAK FREE — ALTERNATE A / D', this.grabFill, '#ff9a30', null, true);
        ctl.takeDamage(dt * 4);
        if (this.grabFill >= 1) {
          // repulsor point-blank to the face
          ctl.enabled = true;
          this.m.ui.meter('grab', '', null);
          this.m.fx.explosion(this.p.head.getWorldPosition(new THREE.Vector3()), 1);
          this.m.audio.repulsor?.(fist);
          this.hp = Math.max(this.floor, this.hp - 120);
          this.applyDamageState();
          this.stun = 1.8;
          ctl.player.velocity.set(Math.sin(this.heading) * 10, 12, Math.cos(this.heading) * 10);
          this._setMode('stalk');
        } else if (this.mt > 3.2) {
          // thrown
          ctl.enabled = true;
          this.m.ui.meter('grab', '', null);
          ctl.takeDamage(38);
          ctl.player.velocity.set(-Math.sin(this.heading) * 40, 18, -Math.cos(this.heading) * 40);
          ctl.player.grounded = false;
          this.m.sfx.thud(this.pos, 2);
          this._setMode('stalk');
        }
        break;
      }
      case 'dashWind': {
        this.vel.multiplyScalar(0.9);
        this._face(p, dt, 4);
        this.thrust = 1.4;
        if (this.mt > 0.7) { this.chargeDir = p.clone().addScaledVector(ctl.velocity, 0.4).sub(this.pos).normalize(); this._setMode('dash'); }
        break;
      }
      case 'dash': {
        this.thrust = 2;
        this.vel.copy(this.chargeDir).multiplyScalar(52 * Math.max(0.6, this.mob));
        if (!this.hitDone && this.pos.distanceTo(p) < 4.5) {
          this.hitDone = true;
          ctl.takeDamage(26);
          ctl.player.velocity.add(this.chargeDir.clone().multiplyScalar(30));
          this.m.cine.shake?.(0.7);
        }
        if (this.mt > 1.2) { this.hitDone = false; this._setMode('stalk'); }
        break;
      }
      default: this._setMode('stalk');
    }

    // integrate
    this.pos.addScaledVector(this.vel, dt);
    const g = S.supportHeight(this.pos.x, this.pos.z, this.pos.y + 1.5, 1.5);
    if (!this.flying) {
      if (this.pos.y > g + 0.1) { this.vel.y -= 25 * dt; } else { this.pos.y = g; this.vel.y = 0; }
      // ground monger is blocked by buildings (except when charging, handled above)
      if (this.mode !== 'charge') S.pushOut(this.pos, 1.6, 4.5, 1.5);
    } else if (this.pos.y < g + 2) this.pos.y = g + 2;
    if (this.phase === 3) {
      // stays on the roof
      this.pos.x = THREE.MathUtils.clamp(this.pos.x, REACTOR.x - 33, REACTOR.x + 33);
      this.pos.z = THREE.MathUtils.clamp(this.pos.z, REACTOR.z - 23, REACTOR.z + 23);
      this.pos.y = Math.max(this.pos.y, 18);
    }
    this._anim(dt, this.mode);
    this._updateMissiles(dt, ctl);
    this._fx(dt);
    this.m.story.hud.setBoss(this.hp / this.max);
  }

  _tracer(a, b) {
    const g = new THREE.BufferGeometry().setFromPoints([a, a.clone().lerp(b, 0.4)]);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xffd080, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending }));
    this.m.scene.add(l);
    setTimeout(() => { this.m.scene.remove(l); g.dispose(); }, 70);
  }

  _fireMissiles(ctl) {
    const rack = this.p.rack;
    this.m.audio.missile?.();
    for (let i = 0; i < 6; i++) {
      const start = rack.localToWorld(this.p.rackTubes[i].clone());
      const mesh = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x5a5e66, emissive: 0xff6020, emissiveIntensity: 0.5 }));
      mesh.position.copy(start);
      this.m.scene.add(mesh);
      this.missiles.push({ mesh, vel: new THREE.Vector3((Math.random() - 0.5) * 8, 14, (Math.random() - 0.5) * 8), life: 7, arm: 0.4 + i * 0.12 });
    }
    void ctl;
  }

  _updateMissiles(dt, ctl) {
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.life -= dt; m.arm -= dt;
      if (m.arm <= 0) {
        const want = ctl.position.clone().setY(ctl.position.y + 1).sub(m.mesh.position).normalize().multiplyScalar(48);
        m.vel.lerp(want, Math.min(1, dt * 1.6));
      } else m.vel.y -= 6 * dt;
      m.mesh.position.addScaledVector(m.vel, dt);
      m.mesh.lookAt(m.mesh.position.clone().add(m.vel));
      if (Math.random() < 0.7) this.m.fx.smoke?.(m.mesh.position.clone(), new THREE.Vector3(), 0.7, 0.3, 0.2);
      const hit = m.mesh.position.distanceTo(ctl.position.clone().setY(ctl.position.y + 1)) < 2.2;
      if (hit || m.life <= 0 || m.mesh.position.y < this.m.world.groundHeight(0, 0) || this.m.world.pointInSolid(m.mesh.position)) {
        this.m.fx.explosion(m.mesh.position.clone(), 0.9);
        this.m.audio.explosion(false, m.mesh.position);
        if (hit) ctl.takeDamage(10);
        this.m.scene.remove(m.mesh);
        this.missiles.splice(i, 1);
      }
    }
  }

  _fx(dt) {
    const P = this.p;
    // hit zones follow the rig
    P.reactor.getWorldPosition(this.zReactor);
    P.torso.localToWorld(this.zBack.set(0, 0.4, 0.45));
    P.torso.getWorldPosition(this.zBody); this.zBody.y += 1.2;
    // smoke + sparks from damage points; sputtering thrusters
    for (let i = 0; i < this.smokers; i++) {
      const dp = P.damagePoints[i].getWorldPosition(_f);
      if (Math.random() < dt * 6) this.m.fx.smoke?.(dp.clone(), new THREE.Vector3(0, 2, 0), 1.4, 0.35, 0.06);
      if (Math.random() < dt * 3) { this.m.fx.sparks(dp.clone(), new THREE.Color(1, 0.75, 0.3)); if (Math.random() < 0.3) this.m.sfx.weldTick(); }
    }
    const sputter = this.platesLost >= 3 ? (Math.random() < 0.3 ? 0.2 : 1) : 1;
    const th = Math.min(1.5, this.thrust) * sputter;
    for (const f of this.flames) { f.visible = th > 0.05; f.scale.set(1 + th, 1 + th * 3, 1 + th); f.material.opacity = 0.5 + Math.random() * 0.4; }
    P.eyes.forEach((e) => { e.material.emissiveIntensity = 5 + this.eyeFlare * 10 + (this.mode === 'chargeWind' || this.mode === 'grabWind' || this.mode === 'punch' ? 8 : 0); });
    this.eyeFlare = Math.max(0, this.eyeFlare - dt);
    P.reactorLight.intensity = (this.exposed ? 14 : 8) * (0.8 + Math.random() * 0.2);
  }

  // non-fight animation (cutscenes)
  animate(dt) { this._anim(dt, this.flying ? 'hover' : 'idle'); this._fx(dt); }

  _anim(dt, mode) {
    const P = this.p, k = Math.min(1, dt * 8);
    const set = (o, x, y, z) => { o.rotation.x += (x - o.rotation.x) * k; o.rotation.y += (y - o.rotation.y) * k; o.rotation.z += (z - o.rotation.z) * k; };
    this.p.root.rotation.y = this.heading;
    const s = Math.hypot(this.vel.x, this.vel.z);
    let lh = 0, rh = 0, lk = 0, rk = 0, sway = 0;
    if (!this.flying && s > 0.3 && mode !== 'charge') {
      this.walkPh += dt * s * 0.9;
      const sw = Math.sin(this.walkPh), cw = Math.cos(this.walkPh);
      lh = sw * 0.45; rh = -sw * 0.45; lk = Math.max(0, -cw) * 0.7; rk = Math.max(0, cw) * 0.7; sway = sw * 0.06;
      const foot = Math.sign(cw);
      if (foot !== this._foot) { this._foot = foot; this.m.sfx.thud(this.pos, 1.1); if (this.m.ctl.position.distanceTo(this.pos) < 30) this.m.cine.shake?.(0.15); }
    }
    let lean = 0.18, ls = 0.1, rs = 0.1, le = -0.4, re = -0.4, lz = 0.25, rz = -0.25, tz = 0, ty = 0;
    if (mode === 'punch') { const ph = this.mt; if (ph < 0.6) { rs = 0.8; re = -1.8; ty = 0.5; } else { rs = -1.7; re = -0.1; ty = -0.5; lean = 0.35; } }
    if (mode === 'fire') { rs = -1.45; re = -0.15; rz = -0.05; }
    if (mode === 'chargeWind') { lean = 0.6; ls = 0.6; rs = 0.6; }
    if (mode === 'charge') { lean = 0.7; ls = -0.6; rs = -0.6; lh = -0.6; rh = 0.4; lk = 0.6; }
    if (mode === 'grabWind') { rs = -1.2; re = -0.6; rz = -0.6; }
    if (mode === 'grab') { rs = -1.6; re = -0.9; rz = -0.3; }
    if (mode === 'stunned') { lean = -0.25 + Math.sin(this.m.time * 3) * 0.1; ls = 0.3; rs = 0.3; tz = Math.sin(this.m.time * 2) * 0.15; }
    if (mode === 'frozen') { lean = 0.1; ls = -0.2; rs = -0.2; }
    if (this.flying || mode === 'hover' || mode === 'dash' || mode === 'dashWind') { lean = mode === 'dash' ? 1.1 : 0.4; lh = -0.2; rh = -0.1; lk = 0.4; rk = 0.5; ls = 0.4; rs = 0.4; lz = 0.5; rz = -0.5; }
    // damage limp
    if (this.mob < 0.7) { rk += 0.2; sway += 0.05; }
    set(P.hips, 0, 0, sway); set(P.torso, lean, ty, tz - sway * 0.5);
    set(P.legs.left.hip, -lh, 0, 0.05); set(P.legs.right.hip, -rh, 0, -0.05);
    set(P.legs.left.knee, lk, 0, 0); set(P.legs.right.knee, rk, 0, 0);
    set(P.arms.left.shoulder, -ls, 0, lz); set(P.arms.right.shoulder, -rs, 0, rz);
    set(P.arms.left.elbow, le, 0, 0); set(P.arms.right.elbow, re, 0, 0);
    if (P.gun) P.gun.userData.barrels.rotation.y = this.gunSpin;
  }
}

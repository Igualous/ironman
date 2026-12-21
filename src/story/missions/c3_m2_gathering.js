import * as THREE from 'three';
import { Mission } from '../mission.js';
import { Ch2Suit } from '../ch2/suitctl.js';
import { SUITS } from '../../suits.js';
import { buildBase, groundBase } from '../ch3/sets/base.js';
import { makeHero } from '../ch3/heroes.js';
import { Battle } from '../ch3/battle.js';
import { Ally } from '../ch3/ally.js';
import { HulkProp } from '../ch3/hulkprop.js';
import '../ch3/cast.js';

// ---------------------------------------------------------------------------
// CHAPTER 3 · MISSION 2 — THE GATHERING
// A containment base on the Sound at dusk. Iron Man lands, then meets the team
// through short interactive beats instead of long scenes:
//   drill     Captain Rogers' shield ricochet demo; help him down 3 drones
//   thor      a lightning strike on the apron; the Mjolnir show
//   banner    talk to Banner — and the Hulk crashes in and smashes a stack
//   tactics   Hawkeye on the tower, Black Widow at the command room
//   briefing  all six gather around the holo table
//   cps: start · drill · thor · banner · tactics · briefing
// ---------------------------------------------------------------------------
const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export default class GatheringMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'drill', 'thor', 'banner', 'tactics', 'briefing'];
    this.timeLabel = '19:10';
    this.cityT = 0;
    this.enemies = { list: [], player: null, blast() {} };
    this.summary = 'Six people who would not choose each other are in one room. The sky over Manhattan has other plans.';
  }

  async build() {
    this.H = buildBase(this);
    await this.yield();
    const H = this.H;
    this.hulk = new HulkProp(this.scene);
    this.hulk.ground = groundBase;
    this._hulkLoad = this.hulk.load().then(() => { this.hulk.root.visible = false; });
    this.onUpdate((dt) => { this.cityT += dt; this.hulk.update(dt, this.camera); this.battle?.update(dt); });
    // heroes
    this.cap = this.actor(makeHero('cap'), 'cap');
    this.cap.position.copy(H.pad).add(v3(9, 0, -6)); this.cap.heading = Math.PI * 0.6;
    this.banner = this.actor(makeHero('banner'), 'banner');
    this.banner.position.copy(H.hangar).add(v3(-8, 0, 32)); this.banner.heading = Math.PI;
    this.widow = this.actor(makeHero('widow'), 'widow');
    this.widow.position.copy(H.doorway).add(v3(3, 0, 2)); this.widow.heading = Math.PI * 0.3;
    this.hawk = this.actor(makeHero('hawk'), 'hawk');
    this.hawk.position.copy(H.perches[0]); this.hawk.heading = Math.PI * 0.8; this.hawk.state = 'ready';
    this.thorH = null;
    this.battle = new Battle(this);
    this.battle.ground = null;
    await this._hulkLoad;
  }

  // ---------------------------------------------------------------- helpers
  async walk(h, to, speed = 2.4, stop = 0.4) {
    await this.every((dt) => {
      const dx = to.x - h.position.x, dz = to.z - h.position.z, d = Math.hypot(dx, dz);
      if (d < stop) { h.speed = 0; return true; }
      const want = Math.atan2(-dx, -dz);
      let dy = want - h.heading; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      h.heading += Math.max(-dt * 6, Math.min(dt * 6, dy));
      h.position.x -= Math.sin(h.heading) * speed * dt; h.position.z -= Math.cos(h.heading) * speed * dt;
      h.speed = speed; h.state = 'idle';
      return false;
    });
    h.speed = 0;
  }
  face(h, p) { h.heading = Math.atan2(-(p.x - h.position.x), -(p.z - h.position.z)); }

  drone(pos) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.7, 1), new THREE.MeshStandardMaterial({ color: 0xb8bcc4, metalness: 0.85, roughness: 0.3 }));
    body.scale.set(1, 0.6, 1.2); g.add(body);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshStandardMaterial({ color: 0xff8a40, emissive: 0xff6a20, emissiveIntensity: 3 }));
    eye.position.z = -0.7; g.add(eye);
    g.position.copy(pos); this.scene.add(g);
    const d = { kind: 'drone', label: 'TRAINING DRONE', alive: true, health: 90, maxHealth: 90, radius: 1.3, position: g.position, base: pos.clone(), g, phase: Math.random() * 6 };
    d.takeDamage = (a, p) => { if (!d.alive) return; d.health -= a; this.fx.sparks(p ? p.clone() : d.position.clone(), new THREE.Color(1, 0.7, 0.3)); if (d.health <= 0) { d.alive = false; this.fx.explosion(d.position.clone(), 0.8, false); g.visible = false; this.drones.done++; this.objectiveCount(`${this.drones.done}/3`); this.sfx.success(); } };
    d.knock = () => {};
    this.enemies.list.push(d);
    return d;
  }

  async run(cp) {
    const H = this.H;
    const at = (c) => this.cpIndex(cp) <= this.cpIndex(c);
    const ctl = this.ctl = new Ch2Suit(this, SUITS.find((s) => s.id === 'mk7'));
    ctl.onDeath = () => this.fail('ARMOR OFFLINE');
    ctl.targets.list = this.enemies.list;
    ctl.targets.blastSplash = true;
    this.enemies.player = ctl;
    this.suit = ctl;
    this.player = ctl;
    this.tick = (dt) => {
      for (const d of this.enemies.list) if (d.kind === 'drone' && d.alive) { d.phase += dt; d.position.y = d.base.y + Math.sin(d.phase * 1.4) * 0.8; d.position.x = d.base.x + Math.cos(d.phase * 0.7) * 2; d.g.rotation.y += dt; }
      for (const c of this.crates || []) c.update(dt);
    };
    const capAlly = new Ally(this, 'cap', v3(0, 0, 0));
    // reuse the same Hero instance for the AI (so the model is the one posed in cutscenes)
    capAlly.hero.root.removeFromParent(); this.actors.splice(this.actors.indexOf(capAlly.hero), 1);
    capAlly.hero = this.cap; capAlly.position = this.cap.position; capAlly.mode = 'script';
    this.battle.allies.push(capAlly);
    this.capAI = capAlly;

    // ---- start: arrival ----
    if (at('start')) {
      const from = v3(-260, 80, 150);
      ctl.place(from, 0);
      this.pointFly(ctl, from, H.pad.clone().setY(12), 60);
      await this.cutscene(async () => {
        this.ui.setFade(1);
        this.music.play('heroic');
        this.cine.cut(from.clone().add(v3(12, 3, 16)), from.clone(), 52);
        this.cine.follow(() => ctl.position, v3(-12, 4, 14), v3(0, 0.5, 0), 3);
        await this.fadeIn(1.4);
        this.ui.titleCard('CHAPTER 3 · MISSION 2', 'THE GATHERING', 'Containment base, Long Island Sound · 19:10');
        await this.wait(3.4);
        this.ui.hideCard();
        await this.say([
          { who: 'jarvis', text: 'Approach cleared, sir. The pad is marked.' },
        ]);
      });
      this.pointFly(ctl, ctl.position.clone(), H.pad.clone().setY(10), 40);
      this.story.setWantsLock(true);
      this.ui.toast('WASD fly · SHIFT/TAB boost · S brake · C descend/land · LMB repulsor · RMB unibeam · E ability · Q ability 2', 6);
      this.objective('Land on the helipad');
      const m = this.marker(H.pad.clone().setY(4), 'HELIPAD');
      await this.until(() => ctl.player.grounded && Math.hypot(ctl.position.x - H.pad.x, ctl.position.z - H.pad.z) < 20);
      m.remove(); this.objectiveDone();
      this.checkpoint('start', true);
    } else { ctl.place(H.pad.clone().add(v3(3, 0, 8)), 0); this.ui.setFade(0); this.story.setWantsLock(true); }

    // ---- drill: Captain Rogers ----
    if (at('drill')) {
      const cap = this.cap;
      await this.cutscene(async () => {
        this.cine.cut(cap.position.clone().add(v3(-3, 1.7, 5)), cap.position.clone().setY(1.5), 40);
        this.walk(cap, ctl.position.clone().add(v3(3, 0, 1)), 2.6, 3.2);
        await this.say([
          { who: 'cap', text: 'You are the engineer. I am told you are the reason half our equipment is obsolete.' },
          { who: 'cap', text: 'Let us see if the suit is as quick as the mouth. Three drones — I will start, you finish.' },
        ]);
      });
      this.drones = { done: 0 };
      const ds = [v3(-52, 9, 8), v3(-40, 12, 20), v3(-58, 7, 24)].map((p) => this.drone(p));
      this.capAI.mode = 'fight'; this.capAI.cd.b = 0;
      this.objective('Down the three training drones — the Captain is already throwing', '0/3');
      this.bark('cap', 'Left one is mine. Keep up!');
      await this.until(() => this.drones.done >= 3);
      this.objectiveDone();
      this.capAI.mode = 'script'; this.capAI.hero.shieldBack?.();
      this.enemies.list = this.enemies.list.filter((e) => e.kind !== 'drone'); ctl.targets.list = this.enemies.list;
      await this.cutscene(async () => {
        this.cine.cut(cap.position.clone().add(v3(2, 1.6, -4)), cap.position.clone().setY(1.5), 38);
        await this.say([
          { who: 'cap', text: 'Not bad. Come on — there are two more you will want to meet.' },
          { who: 'jarvis', text: 'Sir, I am detecting a localized electrical discharge. Over the apron. It is rather rude of it.' },
        ]);
      });
      this.checkpoint('drill');
    }

    // ---- thor ----
    if (at('thor')) {
      await this._thor(ctl);
      this.checkpoint('thor');
    } else this._ensureThor();

    // ---- banner / hulk ----
    if (at('banner')) {
      await this._banner(ctl);
      this.checkpoint('banner');
    } else { this.banner.root.visible = false; }

    // ---- tactics: Hawkeye + Black Widow ----
    if (at('tactics')) {
      await this._tactics(ctl);
      this.checkpoint('tactics');
    }

    // ---- briefing ----
    await this._briefing(ctl);
  }

  pointFly(ctl, pos, look, speed) { this.flyAt(ctl, pos, look, speed); }
  flyAt(ctl, pos, look, speed = 60) {
    const d = new THREE.Vector3().subVectors(look, pos);
    ctl.place(pos, Math.atan2(-d.x, -d.z));
    const p = ctl.player; p.grounded = false; p.jumping = false; p.pitch = Math.atan2(-d.y, Math.hypot(d.x, d.z));
    p.velocity.copy(d).normalize().multiplyScalar(speed);
  }

  _ensureThor() {
    if (this.thorH) return;
    this.thorH = this.actor(makeHero('thor'), 'thor');
    this.thorH.position.copy(this.H.pad).add(v3(-8, 0, 10)); this.thorH.heading = 0.6;
  }

  async _thor(ctl) {
    const H = this.H, B = this.battle;
    await this.cutscene(async () => {
      const at = H.pad.clone().add(v3(-9, 0, 12));
      this.cine.cut(at.clone().add(v3(14, 3, 18)), at.clone().setY(4), 48);
      await this.wait(0.8);
      B.zap(at.clone().setY(170), at, 0xcfeaff, 0.5, 9); B.zap(at.clone().setY(150).add(v3(8, 0, 4)), at, 0x9fd8ff, 0.4, 7);
      this.fx.flash(at.clone().setY(6), 0xcfeaff, 9, 0.6); this.cine.shake(0.9);
      this.sfx.thud?.(null, 0.8);
      this.fx.explosion(at.clone().setY(0.5), 1.2, false);
      B.ring(at, 16, 0xbfe4ff, 0.8);
      this._ensureThor();
      const t = this.thorH; t.position.copy(at); t.root.visible = true; t.state = 'stand'; t.heading = Math.PI;
      t.airborne = true; await this.wait(0.4); t.airborne = false;
      await this.wait(1.0);
      this.cine.move({ to: at.clone().add(v3(4, 1.8, 7)), look: at.clone().setY(2), dur: 2.8, fov: 36 });
      await this.say([
        { who: 'thor', text: 'You are the man of iron. They say you fly on borrowed thunder. Show me.' },
      ]);
      t.state = 'call'; t.act = 0.5; t.pose = 'call';
      this.cine.move({ to: at.clone().add(v3(-9, 4, 9)), look: at.clone().setY(3), dur: 2.4, fov: 46 });
      await this.wait(1.0);
      for (let i = 0; i < 5; i++) {
        const p = H.pad.clone().add(v3(Math.cos(i * 1.4) * 10, 0, Math.sin(i * 1.4) * 10));
        B.zap(p.clone().setY(120), p, 0xcfeaff, 0.35, 7); this.fx.explosion(p.clone().setY(0.4), 0.6, false); B.ring(p, 6, 0x9fd8ff, 0.5); this.cine.shake(0.4);
        await this.wait(0.35);
      }
      t.pose = null; t.state = 'idle';
      await this.say([{ who: 'thor', text: 'That is how a storm greets a guest. Come — my friend the Doctor is nervous about thunder.' }]);
    });
  }

  async _banner(ctl) {
    const H = this.H, B = this.battle, bn = this.banner;
    this.objective('Meet Dr. Banner at the hangar and press E');
    const m = this.marker(bn.position.clone().setY(2.4), 'DR. BANNER');
    await this.waitInteract({ pos: bn.position.clone(), radius: 7, text: 'TALK TO BANNER' });
    m.remove(); this.objectiveDone();
    await this.cutscene(async () => {
      this.cine.cut(bn.position.clone().add(v3(3.5, 1.7, 5)), bn.position.clone().setY(1.5), 36);
      this.face(bn, ctl.position);
      await this.say([
        { who: 'banner', text: 'Doctor Banner. I am told to say that I am calm. I am also told not to say it too often.' },
        { who: 'banner', text: 'You would be amazed how long I have kept to it. Just — if something loud happens, please stand behind something heavy.' },
      ]);
      // an alarm: a drone-like thud from the yard; Banner winces
      this.music.play('tension');
      this.sfx.thud?.(null, 0.8);
      this.cine.shake(0.5);
      await this.say([{ who: 'command', text: 'Perimeter alert, yard four! Unscheduled movement — repeat, a loader just launched itself.' }]);
      bn.state = 'injured'; bn.pose = 'injured';
      await this.wait(1.4);
      this.cine.cut(bn.position.clone().add(v3(5, 2, 8)), bn.position.clone().setY(1.6), 40);
      await this.wait(0.6);
      // the transformation: flash, Banner out, Hulk leaps in from the sea side
      this.fx.flash(bn.position.clone().setY(1.5), 0x9aff8a, 8, 0.7); this.cine.shake(1);
      bn.root.visible = false;
      this.hulk.root.visible = true;
      this.hulk.place(bn.position.clone().add(v3(-10, 8, -18)), Math.PI);
      const land = H.yard.clone().add(v3(-18, 0, -6));
      this.hulk.leapTo(land, 1.8);
      this.hulk.onLand = (p) => {
        this.fx.explosion(p.clone().setY(0.4), 1.4, false); B.shock(p, 18, 0, 0, { color: 0xffe0a0 }); this.cine.shake(1.2); this.sfx.thud?.(null, 1);
        for (let i = 0; i < 12; i++) this.fx.debris?.(p.clone().add(v3((Math.random() - 0.5) * 6, 0.5, (Math.random() - 0.5) * 6)), 1);
        this.hulk.onLand = null;
      };
      this.cine.cut(land.clone().add(v3(14, 5, 22)), land.clone().setY(4), 44);
      await this.wait(2.4);
      this.hulk.play('roar'); this.cine.move({ to: land.clone().add(v3(6, 3, 12)), look: land.clone().setY(3.2), dur: 2.6, fov: 38 });
      await this.wait(0.7);
      this.sfx.thud?.(null, 1);
      await this.wait(1.8);
      // smash the crate stack
      const stack = this._crateStack(land.clone().add(v3(5, 0, 6)));
      this.hulk.face(stack[0].mesh.position);
      this.hulk.play('smash');
      await this.wait(1.2);
      for (const c of stack) c.fling(v3((Math.random() - 0.5) * 20, 12 + Math.random() * 8, 14 + Math.random() * 10));
      this.fx.explosion(land.clone().add(v3(5, 2, 6)), 1.0, false); this.cine.shake(1.2); B.ring(land.clone().add(v3(5, 0, 6)), 14, 0xffe0a0, 0.7);
      await this.wait(1.6);
      await this.say([
        { who: 'hulk', text: 'HULK... not... bad guy. Hulk want... quiet.' },
        { who: 'cap', text: 'Big fella! At ease. The hard part comes later.' },
      ]);
      this.hulk.play('idle');
      // Banner returns (clothes optional) — keep the hulk as a presence for the briefing
    });
  }

  _crateStack(at) {
    const cols = [0xb83a2a, 0x2a5a9a, 0xd8a020];
    const out = [];
    this.crates ||= [];
    for (let i = 0; i < 3; i++) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.4, 2.4), new THREE.MeshStandardMaterial({ color: cols[i], roughness: 0.55, metalness: 0.3 }));
      mesh.position.set(at.x, 1.2 + i * 2.4, at.z); mesh.castShadow = true; this.scene.add(mesh);
      const c = { mesh, vel: v3(), spin: v3(), live: false,
        fling(v) { this.live = true; this.vel.copy(v); this.spin.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); },
        update(dt) { if (!this.live) return; this.vel.y -= 28 * dt; mesh.position.addScaledVector(this.vel, dt); mesh.rotation.x += this.spin.x * dt; mesh.rotation.z += this.spin.z * dt;
          if (mesh.position.y < 1.2) { mesh.position.y = 1.2; this.vel.y *= -0.3; this.vel.x *= 0.6; this.vel.z *= 0.6; this.spin.multiplyScalar(0.6); } } };
      this.crates.push(c); out.push(c);
    }
    return out;
  }

  async _tactics(ctl) {
    const H = this.H, B = this.battle;
    // Hawkeye on the tower
    this.objective('Visit Hawkeye on the control tower — fly up and press E', '0/2');
    const hm = this.marker(this.hawk.position.clone().setY(this.hawk.position.y + 2.4), 'HAWKEYE');
    const wm = this.marker(this.widow.position.clone().setY(2.4), 'BLACK WIDOW');
    let done = 0;
    const hawkIt = this.interact({ pos: this.hawk.position.clone(), radius: 9, text: 'TALK TO HAWKEYE', onUse: async () => {
      hm.remove();
      await this.cutscene(async () => {
        const hk = this.hawk;
        this.cine.cut(hk.position.clone().add(v3(4, 2.2, 6)), hk.position.clone().setY(hk.position.y + 1.4), 38);
        this.face(hk, H.dome);
        await this.say([
          { who: 'hawk', text: 'Watch the dome fence — the third post from the gate.' },
        ]);
        hk.state = 'draw'; hk.pose = 'draw'; hk.act = 0;
        await this.tween(0.8, (t) => { hk.act = t * 0.8; });
        const post = v3(H.dome.x + Math.cos(2.2) * 22, 1.8, H.dome.z + Math.sin(2.2) * 22);
        hk.weaponPoint(this._p ||= v3());
        B.bolt(this._p, post.clone().sub(this._p), 140, 0, 'ally', 0xc79bff, { size: 1.2, boom: 1.2, life: 2 });
        await this.wait(0.9);
        hk.pose = null; hk.state = 'ready';
        this.cine.cut(post.clone().add(v3(8, 4, 8)), post, 40);
        await this.wait(1.2);
        await this.say([
        ]);
      });
      done++; this.objectiveCount(`${done}/2`);
    } });
    const wdIt = this.interact({ pos: this.widow.position.clone(), radius: 8, text: 'TALK TO BLACK WIDOW', onUse: async () => {
      wm.remove();
      await this.cutscene(async () => {
        const w = this.widow;
        this.cine.cut(w.position.clone().add(v3(-2.6, 1.6, 4)), w.position.clone().setY(1.2), 38);
        this.face(w, ctl.position);
        await this.say([
          { who: 'widow', text: 'You are louder in person than on the files. I like the suit. Does it cope with a knife in the joint?' },
        ]);
        // quick demo: two shots, a dodge and a shock on a dummy
        w.state = 'aim2'; w.pose = 'aim2'; w.holdGuns = true;
        const dm = v3(w.position.x + 8, 1.4, w.position.z + 6);
        w.heading = Math.atan2(-(dm.x - w.position.x), -(dm.z - w.position.z));
        for (let i = 0; i < 6; i++) { w.weaponPoint(this._p ||= v3(), i); B.bolt(this._p, dm.clone().sub(this._p), 150, 0, 'ally', 0xff9a50); this.fx.flash(this._p, 0xff9a50, 1.5, 0.05); await this.wait(0.18); }
        w.pose = 'dodge'; await this.wait(0.7); w.pose = 'shock'; w.act = 0.6; this.fx.sparks(dm, new THREE.Color(0.5, 0.8, 1)); await this.wait(0.7);
        w.pose = null; w.state = 'idle'; w.holdGuns = false;
        await this.say([
          { who: 'widow', text: 'Good enough. Do not fly past me in a fight.' },
        ]);
      });
      done++; this.objectiveCount(`${done}/2`);
    } });
    await this.until(() => done >= 2);
    hawkIt.remove(); wdIt.remove();
    this.objectiveDone();
  }

  async _briefing(ctl) {
    const H = this.H;
    this.objective('Enter the command room and join the others at the table');
    const tm = this.marker(H.table.clone().setY(2), 'BRIEFING');
    // everyone walks to the table
    const slots = [['cap', -6, 3], ['thor', 6, 3], ['widow', -4, -6], ['hawk', 4, -6]];
    for (const [id, dx, dz] of slots) {
      const h = id === 'cap' ? this.cap : id === 'thor' ? this.thorH : id === 'widow' ? this.widow : this.hawk;
      h.position.copy(H.doorway).add(v3(dx * 0.4, 0, 4 + dz * 0.2));
    }
    await this.until(() => Math.hypot(ctl.position.x - H.table.x, ctl.position.z - H.table.z) < 9 && ctl.position.y < 8);
    tm.remove(); this.objectiveDone();
    await this.cutscene(async () => {
      this.music.play('somber');
      // arrange the circle
      const place = (h, a, pose) => { h.position.set(H.table.x + Math.cos(a) * 5.4, 0, H.table.z + Math.sin(a) * 5.4); h.heading = Math.atan2(-(H.table.x - h.position.x), -(H.table.z - h.position.z)); h.pose = pose; h.state = pose; h.speed = 0; h.root.visible = true; };
      place(this.cap, 0.2, 'crossed'); place(this.thorH, 1.4, 'crossed'); place(this.widow, 2.6, 'crossed'); place(this.hawk, 3.8, 'crossed');
      this.hulk.root.visible = true; this.hulk.place(H.room.clone().add(v3(11.5, 0, 4)), -Math.PI / 2);
      ctl.place(H.table.clone().add(v3(0, 0.2, 6)), 0);
      this.cine.cut(H.table.clone().add(v3(0, 5.5, 13)), H.table.clone().setY(1.5), 56);
      this.cine.move({ to: H.table.clone().add(v3(-9, 3, 9)), look: H.table.clone().setY(1.6), dur: 8, fov: 46 });
      await this.say([
        { who: 'director', text: 'The one thing nobody prepared for walked out of our vault in a stranger\'s hands.' },
        { who: 'director', text: 'The cube is the key to something the size of a city door. The man who took it is not here to buy time — he is here to open it.' },
        { who: 'director', text: 'Manhattan. Midtown. The one thing standing between him and the sky is a building with your name on it, Stark.' },
        { who: 'cap', text: 'We have never worked together. We do not have the luxury of practice.' },
      ]);
      this.ui.titleCard('CHAPTER 3', 'TO MANHATTAN', 'Go. Now.');
      await this.wait(2.6);
      this.ui.hideCard();
      await this.fadeOut(1.4);
    });
  }

  dispose() { this.battle?.dispose(); this.hulk?.dispose?.(); super.dispose(); }
}

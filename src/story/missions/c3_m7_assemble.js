import * as THREE from 'three';
import { CityMission, v3 } from '../ch3/citybase.js';
import { Skies } from '../ch3/skies.js';
import { HulkProp } from '../ch3/hulkprop.js';
import { countKills, feedGround } from '../ch3/common.js';

// CHAPTER 3 · MISSION 7 — ASSEMBLE
// Park Avenue. The six gather back to back in a circle with a slow orbiting
// camera (cinematic), then the last Chitauri surge hits the formation.
//   cps: start · battle
const PORTAL = v3(0, 520, -121);
export default class AssembleMission extends CityMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'battle'];
    this.hours = 21; this.timeLabel = '21:15';
    this.summary = 'Six against the sky. The rift is still open — and there is one way to close it.';
  }
  async build() {
    await super.build(); this.C = this.freeSpot(40, 120, 30); await this.primeAt(this.C.clone().setY(80));
    this.hulk = new HulkProp(this.scene);
    this.hulk.ground = (x, z) => this.world.groundHeight(x, z);
    await this.hulk.load();
    this.owned.push(this.hulk.root);
    this.onUpdate((dt) => this.hulk.update(dt, this.camera));
  }
  async run(cp) {
    const C = this.C, at = (c) => this.cpIndex(cp) <= this.cpIndex(c);
    const ctl = this.wearSuit('mk7', C.clone().add(v3(0, 60, 100)), 0);
    this.initBattle({ ground: 12 });
    const B = this.battle;
    const sk = this.skies = new Skies(this);
    sk.open(PORTAL, 150, { quick: true });
    this.onUpdate((dt) => sk.update(dt));
    const ring = (i, r = 7) => { const a = i * Math.PI * 2 / 6; return C.clone().add(v3(Math.cos(a) * r, 0, Math.sin(a) * r)); };
    const ids = ['cap', 'thor', 'widow', 'hawk'];
    ids.forEach((id, i) => { const a = this.addAlly(id, ring(i + 1)); a.mode = 'script'; });
    this.hulk.place(ring(5).setY(this.world.groundHeight(ring(5).x, ring(5).z)), 0);
    this.hulk.face(C.clone().add(v3(0, 0, -50)));
    const gs = {};
    this.cityTick = null;
    if (at('start')) {
      this.flyAt(ctl, C.clone().add(v3(0, 40, 80)), C, 30);
      await this.cutscene(async () => {
        this.ui.setFade(1); this.music.play('assemble');
        this.cine.cut(C.clone().add(v3(18, 4, 20)), C.clone().setY(C.y + 3), 50);
        await this.fadeIn(1.3);
        this.ui.titleCard('CHAPTER 3 · MISSION 7', 'ASSEMBLE', 'Park Avenue · 21:15');
        await this.wait(3); this.ui.hideCard();
        // the ring turns outward as the hero lands in the middle
        ctl.place(C.clone().add(v3(0, 0.1, 0)), 0);
        B.allies.forEach((a, i) => { a.hero.heading = Math.atan2(-(a.hero.position.x - C.x), -(a.hero.position.z - C.z)); });
        this.hulk.yaw = Math.atan2(this.hulk.pos.x - C.x, this.hulk.pos.z - C.z); this.hulk.root.rotation.y = this.hulk.yaw;
        let t = 0;
        await this.every((dt) => {
          t += dt; const a = t * 0.28;
          this.cine.cut(C.clone().add(v3(Math.cos(a) * 17, 3.2 + t * 0.2, Math.sin(a) * 17)), C.clone().setY(C.y + 2.6), 54);
          return t > 7;
        });
        await this.say([
          { who: 'cap', text: 'Alright. Stark, you take the sky. Thor, hold the line. Widow, Hawkeye — high ground and cover. Hulk...' },
          { who: 'hulk', text: 'Hulk smash.' },
        ]);
        this.hulk.play('roar'); this.cine.shake(0.8);
        await this.wait(2);
      });
      this.flyAt(ctl, C.clone().add(v3(0, 30, 24)), C, 10);
      this.checkpoint('start', true);
    } else { this.flyAt(ctl, C.clone().add(v3(0, 30, 24)), C, 10); this.ui.setFade(0); }
    this.story.setWantsLock(true);
    B.allies.forEach((a) => { a.mode = 'fight'; });
    this.music.play('assemble');
    // the Hulk smashes the nearest ground trooper by teleporting a heavy hit on a timer
    let smashT = 3, heals = 0;
    const kc = countKills(this);
    const base = kc();
    const need = 40;
    this.objective('Hold the circle — defeat the Chitauri surge', `0/${need}`);
    sk.trickle = 1.4; sk.maxFliers = 12; sk.strikeRate = 8;
    this.cityTick = (dt) => {
      feedGround(this, C, gs, dt, 8, 2.8);
      this.objectiveCount(`${Math.min(need, kc() - base)}/${need}`);
      if (heals < 3 && kc() - base >= need * (heals + 1) / 4) { heals++; this.heal(0.4); }
      smashT -= dt;
      const G = B.ground;
      if (G && smashT <= 0) {
        const near = G.units.filter((u) => u.alive && u.position.distanceTo(this.hulk.pos) < 12)[0];
        if (near) {
          smashT = 2.2; this.hulk.face(near.position); this.hulk.play('smash', 0.1);
          setTimeout(() => { if (near.alive) G.kill?.(near); this.cine?.shake?.(0.4); this.fx.explosion?.(near.position.clone(), 0.8, false); }, 450);
        }
      }
    };
    this.checkpoint('battle');
    await this.until(() => kc() - base >= need);
    this.objectiveDone(); sk.trickle = 0; sk.strikeRate = 0;
    this.cityTick = null; this.heal(1);
    B.ground?.units.forEach((u) => u.alive && B.ground.kill(u));
    await this.cutscene(async () => {
      this.cine.cut(C.clone().add(v3(10, 3, 12)), C.clone().setY(C.y + 3), 48);
      await this.say([
        { who: 'director', text: 'The council has authorised a strike. A missile — it will reach the rift in minutes. Nothing here can stop it.' },
        { who: 'tony', text: 'Nothing here can stop it. But the missile can go through the portal. Someone has to take it up.' },
        { who: 'tony', text: 'Then keep the door unlocked for me.' },
      ]);
      await this.fadeOut(1.4);
    });
  }
}

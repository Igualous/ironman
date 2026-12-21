import * as THREE from 'three';
import { CityMission, v3 } from '../ch3/citybase.js';
import { Loki } from '../ch3/loki.js';

// ---------------------------------------------------------------------------
// CHAPTER 3 · MISSION 3 — THE GOD IN THE PLAZA
// Midtown plaza at dusk. Loki stands in the open and dares the city to
// kneel. Four-phase boss while Captain, Black Widow and Hawkeye hold off his
// Chitauri escorts; Thor drops in during the illusion phase.
//   cps: start · p2 · p3 · finish
// ---------------------------------------------------------------------------
export default class LokiMission extends CityMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'p2', 'p3', 'finish'];
    this.hours = 18.7;
    this.timeLabel = '18:42';
    this.summary = 'Loki yields in the middle of the plaza — and smiles about it. Whatever he came to start, it has not started yet.';
  }

  async build() {
    await super.build();
    this.center = this.freeSpot(0, 4, 40);
    await this.primeAt(this.center.clone().setY(80));
  }

  async run(cp) {
    const C = this.center;
    const at = (c) => this.cpIndex(cp) <= this.cpIndex(c);
    const ctl = this.wearSuit('mk7', v3(0, 130, -260), 0);
    this.initBattle({ ground: 10 });
    const B = this.battle;
    // allies
    const cap = this.addAlly('cap', C.clone().add(v3(-14, 0, 24)), 0);
    const widow = this.addAlly('widow', C.clone().add(v3(16, 0, 26)), 0);
    const hawk = this.addAlly('hawk', C.clone().add(v3(2, 0, 46)), 0);
    let thor = null;
    for (const a of B.allies) a.mode = 'script';
    B.ground.paused = true;
    const loki = this.loki = new Loki(this, C.clone());
    this.onUpdate((dt) => loki.update(dt));
    loki.onPhase = (ph) => this._phase(ph);
    // escorts keep the other heroes busy
    let escortT = 6;
    this.cityTick = (dt) => {
      if (!B.ground || loki.yielded) return;
      escortT -= dt;
      if (escortT <= 0 && B.ground.count < 4) {
        escortT = 11;
        const s = B.ground.spotAround(C, 36, 70);
        if (s) B.ground.spawn(s, false);
      }
      if (loki.alive) this.bossBar('LOKI · PHASE ' + Math.min(3, loki.phase), loki.frac);
    };

    const phase0 = at('start') ? 1 : at('p2') ? 2 : at('p3') ? 3 : 4;
    if (phase0 > 1) { loki.phase = phase0; loki.hp = [0, 420, 520, 520][phase0] || 1; }
    if (phase0 === 4) { loki._yield(); }

    // ---- intro ----
    if (at('start')) {
      this.flyAt(ctl, v3(0, 130, -260), C.clone().setY(40), 80);
      await this.cutscene(async () => {
        this.ui.setFade(1);
        this.music.play('tension');
        loki.hero.state = 'taunt'; loki.hero.pose = 'taunt';
        const lp = loki.position;
        this.cine.cut(lp.clone().add(v3(7, 1.2, 10)), lp.clone().setY(lp.y + 1.9), 38);
        await this.fadeIn(1.3);
        this.ui.titleCard('CHAPTER 3 · MISSION 3', 'THE GOD IN THE PLAZA', 'Midtown · 18:42');
        await this.wait(3.2);
        this.ui.hideCard();
        this.cine.move({ to: lp.clone().add(v3(4, 1.6, 6)), look: lp.clone().setY(lp.y + 2.1), dur: 3.5, fov: 34 });
        await this.say([
          { who: 'loki', text: 'People of this shining island. You were made to look up. Do not be ashamed — look up and kneel.' },
          { who: 'cap', text: 'Stand down, mister. The only crown here is the one on your head, and it is crooked.' },
        ]);
        this.cine.cut(C.clone().add(v3(0, 60, -30)), C.clone().setY(20), 60);
        this.cine.follow(() => ctl.position, v3(-10, 4, 14), v3(0, 0.5, 0), 4);
        await this.say([
          { who: 'jarvis', text: 'Sir, the scepter reads as a power source I cannot classify. Strongly advise staying out of its line.' },
          { who: 'tony', text: 'Staying out of the line. Hey, reindeer games!' },
        ]);
      });
      this.flyAt(ctl, C.clone().add(v3(-6, 22, 34)), C.clone().setY(8), 20);
      this.ui.toast('LMB repulsor · RMB unibeam · E ability · Q ability 2 · R guard · keep moving', 5);
      this.checkpoint('start', true);
    } else {
      this.flyAt(ctl, C.clone().add(v3(0, 18, -34)), C, 40);
      this.ui.setFade(0);
      if (phase0 >= 3) thor = this.addAlly('thor', C.clone().add(v3(-10, 0, -12)), Math.PI);
    }

    this.story.setWantsLock(true);
    for (const a of B.allies) a.mode = 'fight';
    B.ground.paused = false;
    loki.active = true;
    // ---- phase 1: range ----
    if (loki.phase === 1) {
      this.objective('Phase 1 — Break Loki\'s guard from a distance (dodge the scepter bolts)');
      this.bark('jarvis', 'He teleports short range. Predict, do not chase.');
      await this.until(() => loki.phase >= 2);
      this.objectiveDone();
      this.heal(0.6);
      this.checkpoint('p2');
    }
    // ---- phase 2: close ----
    if (loki.phase === 2) {
      this.objective('Phase 2 — He is closing in. Punish him when he side-steps');
      this.bark('cap', 'Keep him busy, Stark! We have got the rest.');
      await this.until(() => loki.phase >= 3);
      this.objectiveDone();
      this.heal(0.6);
      this.checkpoint('p3');
    }
    // ---- phase 3: illusions ----
    if (loki.phase === 3) {
      if (!thor) {
        thor = await this._thorArrives(C, loki, ctl);
      }
      this.objective('Phase 3 — Which one is real? Only the real Loki casts a shadow');
      this.bark('jarvis', 'Four signatures. Three of them cast no shadow, sir.');
      this.onIllusion = () => { this.bark('widow', 'Copies! Look at the ground — the shadow!'); };
      await this.until(() => loki.phase >= 4);
      this.objectiveDone();
      this.checkpoint('finish');
    }
    // ---- phase 4: the finish ----
    this.bossBar(null);
    B.ground?.units.forEach((u) => u.alive && B.ground.kill(u));
    await this._finish(C, loki, ctl, { cap, widow, hawk, thor: thor || this.ally('thor') });
  }

  _phase(ph) {
    if (ph === 2) this.bark('loki', 'Enough of the long-distance courtesy.');
  }

  async _thorArrives(C, loki, ctl) {
    const B = this.battle;
    let thor;
    await this.cutscene(async () => {
      const at = C.clone().add(v3(-6, 0, -14));
      this.cine.cut(at.clone().add(v3(18, 4, 22)), at.clone().setY(3), 50);
      this.fx.flash?.(at.clone().setY(30), 0xcfeaff, 8, 0.5);
      B.zap(at.clone().setY(150), at, 0xcfeaff, 0.5, 8);
      B.zap(at.clone().setY(160).add(v3(6, 0, 0)), at, 0x9fd8ff, 0.4, 8);
      this.cine.shake(0.8);
      this.fx.explosion?.(at.clone().setY(1), 1.2, false);
      thor = this.addAlly('thor', at, Math.PI);
      B.shock(at, 12, 40, 14, { color: 0xbfe4ff });
      await this.wait(1.4);
      this.cine.move({ to: at.clone().add(v3(5, 2, 8)), look: at.clone().setY(2), dur: 2.4, fov: 36 });
      await this.say([
        { who: 'thor', text: 'Brother. You always did love an audience. Let us see how long you keep this one.' },
        { who: 'loki', text: 'I would say you are late. But you never were fast, only loud.' },
      ]);
    });
    return thor;
  }

  async _finish(C, loki, ctl, A) {
    const B = this.battle;
    loki.hero.pose = 'down';
    await this.cutscene(async () => {
      this.music.play('somber');
      const lp = loki.position;
      // heroes close in and take their ground around him (circle)
      const ring = [['cap', 0.3], ['thor', 1.4], ['widow', 2.6], ['hawk', 4.0]];
      for (const [id, a] of ring) {
        const ally = A[id] || this.ally(id);
        if (!ally) continue;
        const p = lp.clone().add(v3(Math.cos(a) * 6, 0, Math.sin(a) * 6));
        ally.holdAt(this.freeSpot(p.x, p.z, 8), Math.atan2(-(lp.x - p.x), -(lp.z - p.z)), id === 'hawk' ? 'draw' : id === 'widow' ? 'aim2' : id === 'thor' ? 'swing' : 'block');
      }
      ctl.place(lp.clone().add(v3(0, 7, 9)), 0);
      ctl.player.grounded = false; ctl.player.jumping = false; ctl.player.velocity.set(0, 0, 0);
      this.cine.cut(lp.clone().add(v3(9, 1.4, 11)), lp.clone().setY(lp.y + 1.2), 40);
      await this.wait(2.4);
      this.cine.orbit({ center: lp.clone(), radius: 11, height: 2.4, a0: 0.4, a1: 2.6, dur: 6, fov: 42, lookY: 1.3 });
      await this.say([
        { who: 'cap', text: 'It is over. Hands where we can see them.' },
        { who: 'loki', text: '(on one knee, almost amused) Over? The best part of the story has not even begun.' },
        { who: 'widow', text: 'He surrendered too easily. That is not a man who has lost.' },
        { who: 'tony', text: 'Agreed. Take him in. And somebody keep an eye on the sky while we do it.' },
      ]);
      this.cine.cut(lp.clone().add(v3(0, 80, 20)), lp.clone().setY(lp.y + 140), 55);
      await this.wait(1.6);
    });
    this.objective('Secure Loki — stand beside him and press E');
    const m = this.marker(loki.position.clone().setY(loki.position.y + 2.6), 'LOKI');
    await this.waitInteract({ pos: loki.position.clone(), radius: 9, text: 'SECURE LOKI', onUse: () => {} });
    m.remove();
    this.objectiveDone();
    await this.cutscene(async () => {
      this.cine.cut(loki.position.clone().add(v3(3, 1.8, 5)), loki.position.clone().setY(loki.position.y + 1.4), 34);
      await this.say([
        { who: 'loki', text: 'You have no idea what you have just invited.' },
        { who: 'jarvis', text: 'Sir, my sensors on the tower are reading something that was not there a minute ago.' },
      ]);
      this.fx.flash?.(loki.position.clone().setY(60), 0x58b4ff, 5, 0.6);
      this.cine.shake(0.5);
      await this.fadeOut(1.4);
    });
  }
}

import { CityMission, v3 } from '../ch3/citybase.js';
import { Skies } from '../ch3/skies.js';
import { countKills, feedGround } from '../ch3/common.js';

// CHAPTER 3 · MISSION 5 — THE INVASION
// Midtown streets under the rift. Allies fight beside you; three waves of
// fliers and ground troops, facade strikes, regeneration between waves.
//   cps: start · w2 · w3
const PORTAL = v3(0, 520, -121);
export default class InvasionMission extends CityMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'w2', 'w3'];
    this.hours = 20.2; this.timeLabel = '20:30';
    this.summary = 'The avenue holds, for now. Something much larger is coming through the rift.';
  }
  async build() { await super.build(); this.C = this.freeSpot(0, 120, 40); await this.primeAt(this.C.clone().setY(80)); }

  async run(cp) {
    const C = this.C, at = (c) => this.cpIndex(cp) <= this.cpIndex(c);
    const ctl = this.wearSuit('mk7', C.clone().add(v3(0, 90, -160)), 0);
    this.initBattle({ ground: 10 });
    const B = this.battle;
    const sk = this.skies = new Skies(this);
    sk.open(PORTAL, 150, { quick: true });
    this.onUpdate((dt) => sk.update(dt));
    this.addAlly('cap', C.clone().add(v3(-10, 0, 20)));
    this.addAlly('widow', C.clone().add(v3(12, 0, 24)));
    this.addAlly('hawk', C.clone().add(v3(0, 0, 36)));
    if (this.cpIndex(cp) >= 1) this.addAlly('thor', C.clone().add(v3(-4, 0, 10)));
    for (const a of B.allies) a.mode = 'script';
    const gs = {};
    let kills = 0, goal = 12;
    const kc = countKills(this, (n) => { kills = n; });
    this.cityTick = (dt) => { kc(); feedGround(this, C, gs, dt, 6, 3.5); };

    if (at('start')) {
      this.flyAt(ctl, C.clone().add(v3(0, 90, -160)), C.clone().setY(30), 70);
      await this.cutscene(async () => {
        this.ui.setFade(1); this.music.play('invasion');
        this.cine.cut(C.clone().add(v3(-30, 30, 90)), v3(0, 400, -121), 62);
        await this.fadeIn(1.3);
        this.ui.titleCard('CHAPTER 3 · MISSION 5', 'THE INVASION', 'Midtown · 20:30');
        await this.wait(3.2); this.ui.hideCard();
        await this.say([
          { who: 'cap', text: 'Civilians to the cross streets — we hold the avenue! Stark, the air is yours.' },
          { who: 'widow', text: 'Heavy ones on the ground. Do not leave them for the end.' },
        ]);
      });
      this.flyAt(ctl, C.clone().add(v3(0, 60, 90)), C.clone().setY(60), 12);
      this.ui.toast('LMB repulsor · RMB unibeam · E ability · Q ability 2 · R guard', 5);
      this.checkpoint('start', true);
    } else { this.flyAt(ctl, C.clone().add(v3(0, 60, 90)), C.clone().setY(60), 12); this.ui.setFade(0); }
    this.story.setWantsLock(true);
    for (const a of B.allies) a.mode = 'fight';

    const wave = async (n, count, rate, strike, c) => {
      kills = 0; goal = count; kc.reset?.();
      this.objective(`Wave ${n}/3 — Defeat the Chitauri`, `0/${count}`);
      sk.trickle = rate; sk.strikeRate = strike; sk.maxFliers = 5 + n * 2;
      const base = kc();
      let mid = 0;   // mid-wave field repairs so a mid-skill pilot is never ground down
      await this.until(() => {
        const k = kc() - base; this.objectiveCount(`${Math.min(count, k)}/${count}`);
        if (mid < 2 && k >= count * (mid + 1) / 3) { mid++; this.heal(0.3); }
        return k >= count;
      });
      this.objectiveDone(); sk.trickle = 0; sk.strikeRate = 0;
      this.heal(0.6);
      if (c) this.checkpoint(c);
    };
    if (at('start')) { await wave(1, 12, 0.55, 14, 'w2'); }
    if (at('w2')) {
      if (!this.ally('thor')) this.addAlly('thor', C.clone().add(v3(-4, 0, 10))).mode = 'fight';
      await wave(2, 18, 0.75, 10, 'w3');
    }
    this.bark('director', 'Something big is coming through the rift. Stark — brace.');
    await wave(3, 24, 0.95, 8, null);
    this.cityTick = null; sk.glowTarget = 1;
    await this.cutscene(async () => {
      this.music.play('boss');
      this.cine.cut(C.clone().add(v3(0, 6, 40)), v3(0, 480, -121), 70);
      this.cine.shake(1);
      await this.say([
        { who: 'jarvis', text: 'Sir. Mass reading at the rift. It is very, very large.' },
      ]);
      await this.fadeOut(1.2);
    });
  }
}

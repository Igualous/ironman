import * as THREE from 'three';
import { CityMission, v3 } from '../ch3/citybase.js';

// ---------------------------------------------------------------------------
// CHAPTER 3 · MISSION 1 — RETURN TO NEW YORK
// A calm afternoon over Manhattan. The city is intact and alive (traffic,
// crowds, signage). Free flight over three vantage points, a landing among
// the crowd, then the Stark Tower deck — where a call changes the day.
//   cps: start · survey · street · tower
// ---------------------------------------------------------------------------
const TOWER = v3(0, 233, -143);
const STREET = v3(70, 0, 70);          // avenue crossing south of the tower
const SPOTS = [
  { at: v3(388, 160, 582), label: 'EAST GARAGE DISTRICT' },
  { at: v3(-481, 230, 137), label: 'LUX HOTEL' },
  { at: v3(0, 330, 0), label: 'MIDTOWN PLAZA' },
];

export default class ReturnMission extends CityMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'survey', 'street', 'tower'];
    this.hours = 17.0;
    this.summary = 'Manhattan is calm — for now. A recovered power source has gone missing and the Director is calling in everyone he can.';
    this.timeLabel = '17:00';
  }

  async build() {
    await super.build();
    await this.primeAt(v3(0, 100, 0));
  }

  async run(cp) {
    const at = (c) => this.cpIndex(cp) <= this.cpIndex(c);
    const ctl = this.wearSuit('mk7', v3(0, 300, 0), 0);
    ctl.targets.blastSplash = true;
    if (at('start')) {
      const from = v3(1050, 300, 820);
      this.flyAt(ctl, from, v3(60, 260, -60), 70);
      await this.cutscene(async () => {
        this.ui.setFade(1);
        this.music.play('heroic');
        this.cine.cut(from.clone().add(v3(-18, 6, 20)), from.clone(), 52);
        this.cine.follow(() => ctl.position, v3(-14, 5, 16), v3(0, 0.5, 0), 3);
        await this.fadeIn(1.5);
        this.ui.titleCard('CHAPTER 3 · MISSION 1', 'RETURN TO NEW YORK', 'Manhattan · 17:00');
        await this.wait(3.4);
        this.ui.hideCard();
        await this.say([
          { who: 'jarvis', text: 'Welcome back, sir. Eleven thousand open windows, no hostile contacts.' },
          { who: 'tony', text: 'A restful afternoon. I hate it already.' },
        ]);
        this.cine.move({ to: ctl.position.clone().add(v3(-9, 2.5, 10)), look: ctl.position.clone(), dur: 2.2, fov: 62 });
        await this.wait(1.6);
      });
      this.toast = () => this.ui.toast('WASD fly · SHIFT/TAB boost · S brake · C descend/land · SPACE x2 take off · LMB repulsor · RMB unibeam · E ability · Q ability 2', 6);
      this.toast();
      this.checkpoint('start', true);
    } else {
      this.flyAt(ctl, v3(300, 300, 300), v3(0, 240, 0), 60);
    }

    // ---- 1: survey ----
    if (at('start') || at('survey')) {
      this.objective('Survey the city — fly through the three marked points', '0/3');
      let done = 0;
      const marks = SPOTS.map((s) => this.marker(s.at, s.label));
      const left = new Set(SPOTS);
      this.bark('jarvis', 'Marking three vantage points. Altitude is optional, style is not.');
      await this.every(() => {
        for (const s of left) {
          if (ctl.position.distanceTo(s.at) < 70) {
            left.delete(s); done++;
            marks[SPOTS.indexOf(s)].remove();
            this.objectiveCount(`${done}/3`); this.sfx.success();
            if (done === 2) this.bark('jarvis', 'The lobby cameras downtown report an unusual number of agents, sir. All in dark suits.');
          }
        }
        return left.size === 0;
      });
      this.objectiveDone();
      this.checkpoint('survey');
    }

    // ---- 2: street ----
    if (!at('tower')) {
      this.objective('Land at the avenue crossing and look around');
      const m = this.marker(STREET.clone().setY(3), 'LANDING ZONE');
      this.bark('jarvis', 'Avenue crossing marked. Pedestrians are filming, sir. Wave.');
      await this.until(() => ctl.player.grounded && Math.hypot(ctl.position.x - STREET.x, ctl.position.z - STREET.z) < 38);
      m.remove();
      this.objectiveDone();
      await this.cutscene(async () => {
        const c = ctl.position;
        this.cine.cut(c.clone().add(v3(3.4, 1.7, 5.2)), c.clone().add(v3(0, 1.5, 0)), 42);
        await this.say([
        ]);
        this.cine.move({ to: c.clone().add(v3(-6, 3, 8)), look: c.clone().add(v3(0, 6, -6)), dur: 3, fov: 56 });
        await this.wait(2.2);
        this.music.play('tension');
        await this.say([
          { who: 'director', text: 'Stark. Are you on the ground in Manhattan right now?' },
          { who: 'director', text: 'Something went missing from one of our sites this morning. Come to your tower — I will explain there.' },
        ]);
      });
      this.checkpoint('street');
    }

    // ---- 3: tower ----
    this.objective('Fly to Stark Tower and land on the deck');
    const tm = this.marker(TOWER.clone().setY(TOWER.y + 5), 'STARK TOWER');
    await this.until(() => ctl.player.grounded && ctl.position.distanceTo(TOWER) < 40);
    tm.remove();
    this.objectiveDone();
    await this.cutscene(async () => {
      this.cine.cut(TOWER.clone().add(v3(24, 12, 30)), TOWER.clone().setY(TOWER.y + 3), 46);
      this.cine.move({ to: TOWER.clone().add(v3(14, 6, 18)), look: TOWER.clone().setY(TOWER.y + 2), dur: 5, fov: 40 });
      await this.say([
        { who: 'director', text: 'A cube of unknown energy was taken from a facility upstate by a man who should not be able to walk through our doors.' },
        { who: 'jarvis', text: 'Sir, there is an active alert for a disturbance in Stuttgart. A man in green and gold has just been seen kneeling a crowd.' },
        { who: 'director', text: 'That is the one. Get to the carrier base on the sound. Bring your best suit and your worst manners.' },
      ]);
      await this.fadeOut(1.2);
    });
  }
}

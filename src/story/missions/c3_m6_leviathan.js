import { CityMission, v3 } from '../ch3/citybase.js';
import { Skies } from '../ch3/skies.js';
import { countKills, feedGround } from '../ch3/common.js';

// CHAPTER 3 · MISSION 6 — THE LEVIATHAN
// The Free Roam Leviathan pours out of the rift and plows down the avenues;
// the Free Roam Hulk joins. Destroy it. cps: start · p75 · p50 · p25
// checkpoint -> boss health fraction kept on retry
const RESUME = { p75: 0.75, p50: 0.5, p25: 0.25 };
const PORTAL = v3(0, 520, -121);
export default class LeviathanMission extends CityMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'p75', 'p50', 'p25'];
    this.hours = 20.6; this.timeLabel = '20:50';
    this.summary = 'The beast is down — but the rift is still open, and the six of you are scattered.';
  }
  async build() { await super.build(); this.C = this.freeSpot(0, 60, 40); await this.primeAt(this.C.clone().setY(80)); }

  async run(cp) {
    const C = this.C;
    const ctl = this.wearSuit('mk7', C.clone().add(v3(0, 80, 150)), 0);
    this.initBattle({ ground: 6 });
    const B = this.battle;
    this.addAlly('cap', C.clone().add(v3(-10, 0, 40)));
    this.addAlly('widow', C.clone().add(v3(12, 0, 44)));
    this.addAlly('hawk', C.clone().add(v3(0, 0, 56)));
    this.addAlly('thor', C.clone().add(v3(-4, 0, 30)));
    const sk = this.skies = new Skies(this);
    this.onUpdate((dt) => sk.update(dt));
    const gs = {};
    this.cityTick = (dt) => feedGround(this, C, gs, dt, 4, 6);
    this.flyAt(ctl, C.clone().add(v3(0, 80, 150)), PORTAL, 40);
    await this.cutscene(async () => {
      this.ui.setFade(1); this.music.play('boss');
      this.cine.cut(C.clone().add(v3(30, 25, 70)), v3(0, 450, -121), 60);
      await this.fadeIn(1.3);
      this.ui.titleCard('CHAPTER 3 · MISSION 6', 'THE LEVIATHAN', 'The avenues · 20:50');
      await this.wait(3); this.ui.hideCard();
      // spawnBoss registers the boss entry in enemies.list (so player weapons see its parts)
      this.enemies.spawnBoss(PORTAL.clone(), { portal: true, radius: 170 });
      // campaign tuning: ~3-4 min for a human (Free Roam keeps 4800)
      { const en = this.inv.entry; if (en) en.maxHealth = 8000; en.health = 8000 * (RESUME[cp] ?? 1); }
      if (this.inv.lev) this.inv.lev.leash = { c: C.clone(), r: 340 };
      await this.wait(1);
      this.cine.shake(1);
      await this.say([
        { who: 'jarvis', text: 'It is coming through the rift. Estimated length: not a number I like.' },
      ]);
      this.cine.move({ to: C.clone().add(v3(25, 18, 55)), look: v3(0, 380, -121), dur: 5, fov: 64 });
      await this.wait(4);
    });
    this.flyAt(ctl, C.clone().add(v3(0, 80, 150)), PORTAL, 20);
    this.inv.hulk?.summon?.();
    this.story.setWantsLock(true);
    this.objective('Destroy the Leviathan — hit the glowing weak points');
    this.ui.toast('Leviathan: unibeam and missiles on the segments. The Hulk is on your side.', 6);
    const reached = {};
    for (const [id, f] of Object.entries(RESUME)) if ((RESUME[cp] ?? 1) <= f) reached[id] = true;
    const bm = this.marker(this.inv.entry.position, 'LEVIATHAN', 'enemy'); bm.showDist = true;
    this.cityTick = (dt) => {
      feedGround(this, C, gs, dt, 4, 6);
      // campaign scale: Free Roam runs the Hulk at 2x (7.7 m); the story keeps him ~3.85 m
      const hm = this.inv.hulk?.hulk?.model; if (hm && hm.root.scale.x !== 1) hm.root.scale.setScalar(1);
      const e = this.inv.entry;
      if (e && e.alive) this.bossBar('LEVIATHAN', e.health / e.maxHealth);
      if (e && e.alive) for (const [id, f] of [['p75', 0.75], ['p50', 0.5], ['p25', 0.25]]) {
        if (!reached[id] && e.health < e.maxHealth * f) {
          reached[id] = true;
          this.checkpoint(id); this.heal(f === 0.75 ? 0.3 : 0.5);
          if (f === 0.5) this.bark('thor', 'It weakens! Strike!');
        }
      }
    };
    this.checkpoint('start', true);
    await this.until(() => this.inv.entry && !this.inv.entry.alive || (this.inv.lev && this.inv.lev.dead) || !this.inv.lev);
    bm.remove(); this.bossBar(null); this.objectiveDone(); this.heal(1);
    await this.wait(3);
    await this.cutscene(async () => {
      this.cine.cut(C.clone().add(v3(0, 14, 70)), v3(0, 300, -121), 60);
      await this.say([
        { who: 'cap', text: 'It is down. Everyone — regroup on Park Avenue. Now!' },
      ]);
      await this.fadeOut(1.2);
    });
  }
  dispose() { try { this.inv.stop(); } catch { /* */ } super.dispose(); }
}

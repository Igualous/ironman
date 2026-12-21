import * as THREE from 'three';
import { CityMission, v3 } from '../ch3/citybase.js';
import { Skies } from '../ch3/skies.js';
import { HulkProp } from '../ch3/hulkprop.js';
import { makeHero } from '../ch3/heroes.js';
import { countKills } from '../ch3/common.js';

// CHAPTER 3 · MISSION 8 — THE LONG WAY UP
// Escort the missile up, grab it, push through the rift, detonate the
// mothership, fall back through the closing portal, get caught.
//   cps: start · carry · fall
const PORTAL = v3(0, 520, -121);
export default class MissileMission extends CityMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'carry', 'fall'];
    this.hours = 21.4; this.timeLabel = '21:40';
    this.summary = 'The rift is closed. New York is standing. The team is whole.';
  }
  async build() {
    await super.build(); await this.primeAt(v3(0, 150, 0));
    this.hulk = new HulkProp(this.scene); this.hulk.ground = (x, z) => this.world.groundHeight(x, z);
    await this.hulk.load(); this.owned.push(this.hulk.root);
    this.onUpdate((dt) => this.hulk.update(dt, this.camera));
  }
  _missile() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 9, 16), new THREE.MeshStandardMaterial({ color: 0xcfd3da, metalness: 0.6, roughness: 0.4 }));
    const nose = new THREE.Mesh(new THREE.ConeGeometry(1.1, 3, 16), new THREE.MeshStandardMaterial({ color: 0xb02a2a, metalness: 0.4, roughness: 0.5 })); nose.position.y = 6;
    const fl = new THREE.Mesh(new THREE.ConeGeometry(0.9, 6, 12), new THREE.MeshBasicMaterial({ color: 0xffa040, toneMapped: false, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending })); fl.position.y = -7; fl.rotation.x = Math.PI;
    g.add(body, nose, fl); this.add(g); return g;
  }
  async run(cp) {
    const at = (c) => this.cpIndex(cp) <= this.cpIndex(c);
    const sp = v3(60, 0, 60);
    const ctl = this.wearSuit('mk7', sp.clone().setY(120), 0);
    this.initBattle({ ground: 0 });
    const sk = this.skies = new Skies(this);
    sk.open(PORTAL, 150, { quick: true });
    this.onUpdate((dt) => sk.update(dt));
    const msl = this._missile();
    const start = v3(0, 20, 60);
    msl.position.copy(start);
    const mHealth = { v: 100 };
    this.cityTick = null;
    if (at('start')) {
      this.flyAt(ctl, v3(0, 90, 150), start, 40);
      await this.cutscene(async () => {
        this.ui.setFade(1); this.music.play('tension');
        this.cine.cut(v3(30, 30, 110), start.clone().setY(60), 50);
        await this.fadeIn(1.3);
        this.ui.titleCard('CHAPTER 3 · MISSION 8', 'THE LONG WAY UP', 'Above Manhattan · 21:40');
        await this.wait(3); this.ui.hideCard();
        await this.say([
          { who: 'director', text: 'Missile is airborne. It will not survive the escorts on its own — Stark, clear its path to the rift.' },
        ]);
      });
      this.story.setWantsLock(true);
      this.music.play('invasion');
      this.objective('Escort the missile — keep the fliers off it', '100%');
      sk.trickle = 1.3; sk.maxFliers = 10;
      let t = 0;
      this.cityTick = (dt) => {
        t += dt;
        const k = Math.min(1, t / 48);
        msl.position.lerpVectors(start, PORTAL.clone().setY(PORTAL.y - 40), k);
        msl.rotation.set(Math.PI / 2 * 0 + 0.0, 0, 0); msl.lookAt(PORTAL); msl.rotateX(Math.PI / 2);
        for (const u of this.inv.swarm.units) if (u.alive && u.position.distanceTo(msl.position) < 22) { mHealth.v -= dt * 1.4; }
        this.objectiveCount(Math.max(0, Math.round(mHealth.v)) + '%');
        if (mHealth.v <= 0) this.fail('MISSILE DESTROYED');
        ctl.player.energy = ctl.player.def.stats.maxEnergy;
      };
      this.checkpoint('start', true);
      await this.until(() => msl.position.distanceTo(PORTAL) < 70);
      this.objectiveDone(); this.cityTick = null;
    } else { this.flyAt(ctl, PORTAL.clone().add(v3(0, -70, 90)), PORTAL, 30); this.ui.setFade(0); msl.position.copy(PORTAL).add(v3(0, -40, 0)); }

    // ---- carry it through ----
    if (at('carry')) {
      sk.trickle = 0.6;
      await this.cutscene(async () => {
        this.cine.cut(msl.position.clone().add(v3(14, 6, 18)), msl.position, 56);
        await this.say([
          { who: 'jarvis', text: 'The missile has lost guidance, sir. It will not make the last stretch.' },
          { who: 'tony', text: 'Then I make it. Everyone — give me a straight line.' },
        ]);
      });
      this.heal(1);
      this.objective('Grab the missile and fly it through the rift (boost — SHIFT/TAB)');
      this.checkpoint('carry');
      const mm = this.marker(PORTAL.clone(), 'THE RIFT');
      msl.visible = true;
      this.cityTick = () => { msl.position.lerp(ctl.position.clone().add(v3(0, 3, 0)), 0.2); msl.lookAt(PORTAL); msl.rotateX(Math.PI / 2); };
      await this.until(() => ctl.position.distanceTo(PORTAL) < 60);
      mm.remove(); this.objectiveDone(); this.cityTick = null;
      // beyond: the carrier ship
      await this.cutscene(async () => {
        this.music.play('boss');
        const g = new THREE.Group(); const ship = new THREE.Mesh(new THREE.TorusKnotGeometry(80, 22, 120, 12), new THREE.MeshStandardMaterial({ color: 0x2a3050, metalness: 0.8, roughness: 0.4, emissive: 0x0a1a55, emissiveIntensity: 0.5 }));
        g.add(ship); g.position.copy(PORTAL).add(v3(0, 420, 0)); this.add(g);
        this.cine.cut(PORTAL.clone().add(v3(30, 200, 90)), g.position.clone(), 64);
        this.cine.move({ to: g.position.clone().add(v3(0, 40, 190)), look: g.position.clone(), dur: 5, fov: 68 });
        await this.say([
          { who: 'jarvis', text: 'The reactor is directly ahead, sir. Missile armed. You have eight seconds to release and leave.' },
        ]);
        this.fx.explosion?.(g.position.clone(), 6, true); this.fx.flash?.(g.position.clone(), 0xffffff, 20, 1.2);
        this.cine.shake(1.5); msl.visible = false; g.visible = false;
        await this.wait(2.5);
      });
      this.checkpoint('fall');
    }
    // ---- the fall ----
    sk.close();
    const hk = this.hulk, thor = this.actor(makeHero('thor'), 'thor');
    await this.cutscene(async () => {
      this.music.play('somber');
      const top = v3(0, PORTAL.y - 20, 55); ctl.place(top, 0);   // over the open plaza, clear of the tower
      const a = ctl.player; a.velocity.set(0, -30, 0); a.grounded = false;
      this.cine.cut(top.clone().add(v3(12, 10, 24)), top, 52);
      await this.say([
        { who: 'jarvis', text: 'Sir, the rift is closing. Power at six percent. I... am losing the suit.' },
        { who: 'tony', text: 'Fine. Just... tell Pepper I... never mind. Tell her I tried.' },
      ]);
      this.cine.cut(top.clone().add(v3(18, -80, 30)), top.clone().setY(top.y - 140), 60);
      await this.wait(2.5);
      this.ui.setFade(0);
      await this.wait(1);
    });
    // freefall with no thrusters: the suit is dead weight (control lost, only
    // gravity), the Hulk catches him a few seconds above the street
    this.objective('Free fall — the suit is out of power…');
    this.hulkCatch = true;
    const fp = ctl.player;
    ctl.enabled = false; ctl.weaponsEnabled = false;
    fp.jumping = true; fp.grounded = false; fp.velocity.set(2, -22, 3);
    this.story.hud.alert?.('SUIT OFFLINE · NO THRUST', 'crit', 3);
    this.music.play('somber');
    hk.place(v3(10, 0, 20).setY(this.world.groundHeight(10, 20)), 0);
    this.cityTick = () => {
      ctl.enabled = false; fp.jumping = true; fp.grounded = false;
      fp.velocity.y = Math.max(fp.velocity.y, -65);   // terminal speed
      fp.velocity.x *= 0.99; fp.velocity.z *= 0.99;
    };
    await this.until(() => ctl.position.y < 120);
    this.cityTick = null;
    await this.cutscene(async () => {
      const here = ctl.position.clone();
      this.cine.cut(v3(30, 100, 30), here, 56);
      hk.root.visible = true; hk.place(v3(0, 150, 30).setY(Math.max(110, here.y - 10)), 0);
      hk.leapTo(here.clone().add(v3(0, -20, 0)), 1.0);
      await this.wait(1.6);
      this.cine.shake(1);
      this.fx.flash?.(here, 0x9aff8a, 10, 0.6);
      await this.fadeOut(0.8);
      this.fadeIn?.(0.5);
      ctl.place(v3(0, 4, 40).setY(this.world.groundHeight(0, 40) + 1), 0); fp.jumping = false; ctl.weaponsEnabled = true;
      this.heal(1);
      this.cine.cut(v3(12, 4, 55).setY(this.world.groundHeight(12, 55) + 3), v3(0, 3, 40), 44);
      hk.place(v3(2, 0, 38).setY(this.world.groundHeight(2, 38)), Math.PI);
      thor.position.set(-5, this.world.groundHeight(-5, 36), 36); thor.heading = 0.4;
      await this.fadeIn(1);
      await this.say([
        { who: 'tony', text: 'Did... did we win?' },
        { who: 'cap', text: 'We won. Nobody will remember it was this close. Stark — your coat is on fire.' },
        { who: 'tony', text: 'I will take the shawarma now.' },
      ]);
      this.ui.titleCard('CHAPTER 3', 'AVENGERS, ASSEMBLED', 'The city stands.');
      await this.wait(3.5); this.ui.hideCard();
      await this.fadeOut(1.5);
    });
  }
  dispose() { try { this.inv.stop(); } catch { /* */ } super.dispose(); }
}

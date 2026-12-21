import * as THREE from 'three';
import { ExpoMission } from '../ch2/expobase.js';
import { ARENA_C, GARDEN_C, ORRERY } from '../ch2/sets/expo.js';
import '../ch2/whiplash.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 6 — THE EXPO WAR
// Every frame on the grounds is hostile. Tony fights down the length of the
// Expo toward the signal in the Garden of Lights:
//   1 promenade      infantry on the ground AND on pavilion roofs, air cover;
//                    light towers and kiosks come down around you
//   2 the orrery     civilians shelter under the sculpture; three heavy frames
//                    converge on the pool — protect the shelter
//   3 the swarm      sixteen air frames chase you through the rings and towers
//   4 overload       the surviving frames' cells go critical and they march on
//                    the crowds — stop each one before it reaches people
// ---------------------------------------------------------------------------
export default class ExpoWarMission extends ExpoMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'orrery', 'swarm'];
    this.summary = 'The Expo is wrecked but standing, and the evacuation got everyone out. The signal led to the garden — and the man with the whips was waiting there.';
    this.deathHint = 'The Mark VI went down over the Expo. Use the pavilion roofs and the orrery rings as cover, keep moving, and dodge rocket salvos.';
  }

  async build() {
    await this.buildExpo({ arenaCrowd: false });
    this.setDamage(0.6);
    // the Expo is mid-evacuation: wanderers become fleeing groups, some fires
    this.expoPanic = true;
    for (const a of this.crowd.agents) { a.goal = null; this.crowd.set(a, 0); }
    for (let i = 0; i < 6; i++) this._fire(new THREE.Vector3((Math.random() - 0.5) * 120, 0.5, -150 + Math.random() * 300));
    this.timeLabel = '22:15';
  }

  _fire(p) {
    let t = 0;
    this.sched.every((dt) => { t += dt; if (Math.random() < dt * 8) this.fx.smoke(p.clone(), new THREE.Vector3(0, 4, 0), 2.5, 0.35, 0.05); if (Math.random() < dt * 10) this.fx.spawn(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, 0, (Math.random() - 0.5) * 3)), new THREE.Vector3(0, 3.5, 0), new THREE.Color(1, 0.5, 0.15), 3, 0.7); return t > 600; }).catch(() => {});
  }

  missionTick(dt) {
    if (this.shelter != null) {
      this.ui.meter('shelter', 'ORRERY SHELTER', this.shelter, this.shelter < 0.3 ? '#ff5340' : '#6fe3ff', Math.round(this.shelter * 100) + '%', this.shelter < 0.3);
      if (this.shelter <= 0 && !this.failed) this.fail('The heavy frames broke the shelter at the orrery. Hit their exhaust stacks — and stop them before they reach the pool.');
    }
    if (this.marchers) {
      for (const m of this.marchers) {
        if (m.d.dead || m.done) continue;
        const k = Math.max(0, 1 - m.d.pos.distanceTo(m.goal) / 75);
        const blink = Math.sin(this.time * (5 + k * 20)) > 0;
        m.d.eye.setRGB(blink ? 1 : 0.3, blink ? 0.85 : 0.1, 0.2);
        if (m.d.pos.distanceTo(m.goal) < 4) {
          m.done = true;
          this.fleet.kill(m.d);
          this.fx.explosion(m.d.pos.clone().setY(1.5), 2.6, true);
          this.crowd.knock(m.d.pos, 9);
          this.marchLost++;
        }
      }
    }
  }

  async run(cp) {
    const ci = this.cpIndex(cp);
    const start = ci === 0 ? ARENA_C.clone().add(new THREE.Vector3(0, 8, 60)) : ci === 1 ? new THREE.Vector3(0, 6, -60) : new THREE.Vector3(0, 30, 40);
    this.makeSuit(start, 0);
    this.ctl.player.grounded = false;
    this.F = this.fleet;
    this.F.perches = this.H.perches;
    if (ci === 0) await this._intro(); else { this.ui.setFade(1); this.fadeIn(1); }
    this.music.play('action');
    if (ci === 0) { if (!await this._promenade()) return; this.checkpoint('orrery'); }
    if (ci <= 1) { if (!await this._orrery()) return; this.checkpoint('swarm'); }
    if (!await this._swarm()) return;
    if (!await this._overload()) return;
    await this._outro();
  }

  async _intro() {
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.cine.cut(new THREE.Vector3(-60, 45, -120), new THREE.Vector3(0, 8, -40), 50);
      await this.fadeIn(1.2);
      this.ui.titleCard('CHAPTER 2 · MISSION 6', 'THE EXPO WAR', 'Stark Expo · 22:15');
      for (let i = 0; i < 6; i++) { const q = new THREE.Vector3((Math.random() - 0.5) * 120, 4, -100 + Math.random() * 160); this.sched.wait(i * 0.4).then(() => { this.fx.explosion(q, 1.8, true); this.audio.explosion(true, q); }).catch(() => {}); }
      this.cine.move({ to: new THREE.Vector3(-20, 20, -150), look: new THREE.Vector3(0, 6, -60), dur: 5, fov: 46 });
      await this.wait(3.4);
      this.ui.hideCard();
      await this.say([
        { who: 'jarvis', text: 'Evacuation broadcast is running. The frames are spreading along the promenade, and they are using the rooftops.' },
      ]);
    });
  }

  // ---------------- 1: the promenade ----------------
  async _promenade() {
    const H = this.H, F = this.F;
    this.objective('Fight down the promenade — clear the frames on the ground and roofs');
    this.ui.toast('LMB/RMB REPULSORS · E MICRO-MISSILES · Q DODGE · SHIFT BOOST · SHOOT LIGHT TOWERS ONTO GROUPS');
    // fleeing groups
    for (let i = 0; i < this.crowd.agents.length; i += 2) { const a = this.crowd.agents[i]; a.goal = H.exits[i % H.exits.length].clone().add(new THREE.Vector3((Math.random() - 0.5) * 30, 0, (Math.random() - 0.5) * 30)); a.speed = 3 + Math.random() * 2; this.crowd.set(a, 3); }
    // roof snipers + ground squads
    const roofs = H.pavilions.filter((p, i) => i % 5 < 3).slice(0, 5);
    for (const pv of roofs) { const p = pv.pos.clone().setY(pv.height + 0.2); const d = F.spawn('trooper', p, { heading: pv.side < 0 ? -Math.PI / 2 : Math.PI / 2, stats: { range: 70 } }); if (d) { d.role = 'sniper'; d.goal = p.clone(); } }
    this.dropTroopers(6, new THREE.Vector3(0, 0, -110), 30, { flank: 0.4, raid: 0.3 });
    this.flyIn(4, new THREE.Vector3(0, 0, -90), { raid: 0.4 });
    await this.wait(6);
    this.bark('jarvis', 'Roof units have elevation on you. The towers would make a respectable hammer, sir.');
    await this.until(() => F.living.length <= 4 || this.failed);
    if (this.failed) return false;
    this.dropTroopers(6, new THREE.Vector3(0, 0, -40), 28, { flank: 0.5, raid: 0.3 });
    this.flyIn(4, new THREE.Vector3(0, 0, -50), { raid: 0.3 });
    await this.until(() => F.living.length === 0 || this.failed);
    if (this.failed) return false;
    this.objectiveDone();
    return true;
  }

  // ---------------- 2: the orrery shelter ----------------
  async _orrery() {
    const H = this.H, F = this.F;
    this.music.play('boss');
    // civilians huddle under the sculpture
    const huddle = [];
    for (let i = 0; i < Math.min(90, this.crowd.agents.length); i++) {
      const a = this.crowd.agents[i];
      const ang = Math.random() * Math.PI * 2, r = 6 + Math.random() * 14;
      a.pos.set(Math.cos(ang) * r, 0, Math.sin(ang) * r); a.goal = null; this.crowd.set(a, Math.random() < 0.5 ? 0 : 6); a.down = 0;
      this.crowd._write(a);
      huddle.push(a);
    }
    this.shelter = 1;
    this.objective('Protect the civilians sheltering at the orrery — stop the three siege frames');
    const hs = [this.dropHeavy(new THREE.Vector3(-70, 0, -90)), this.dropHeavy(new THREE.Vector3(75, 0, 40)), this.dropHeavy(new THREE.Vector3(-40, 0, 110))].filter(Boolean);
    // glowing weak-point markers that follow each frame's back stack
    const wp = hs.map((h) => ({ h, p: new THREE.Vector3(), m: null }));
    for (const w of wp) w.m = this.marker(w.p, 'EXHAUST STACK', 'enemy');
    this.onUpdate(() => { for (const w of wp) { if (w.h.dead) { w.m?.remove(); w.m = null; continue; } w.p.set(w.h.pos.x + Math.sin(w.h.heading) * 0.9, w.h.pos.y + 2.4, w.h.pos.z + Math.cos(w.h.heading) * 0.9); } });
    this.ui.toast('FLY BEHIND THE FRAMES · LMB REPULSOR · E MISSILES · RMB UNIBEAM — ONLY THE BACK STACK TAKES FULL DAMAGE');
    // heavies march on the pool; damage the shelter when close
    const march = this.onUpdate((dt) => {
      if (this.shelter == null) return;
      for (const h of hs) {
        if (h.dead) continue;
        const d = h.pos.distanceTo(ORRERY);
        if (h.mode === 'walk' && d > 26 && this.ctl.position.distanceTo(h.pos) > 30) {
          const dir = new THREE.Vector3().subVectors(ORRERY, h.pos).setY(0).normalize();
          h.pos.addScaledVector(dir, h.st.speed * dt * 0.8);
        }
        if (d < 34) { this.shelter = Math.max(0, this.shelter - dt * 0.005); if (Math.random() < dt * 3) { const p = ORRERY.clone().add(new THREE.Vector3((Math.random() - 0.5) * 30, 0.5, (Math.random() - 0.5) * 30)); this.fx.explosion(p, 0.8, false); this.crowd.knock(p, 2); } }
      }
    });
    void march;
    this.bark('jarvis', 'Three siege frames converging on the pool. Their armour faces forward — get behind them.');
    this.flyIn(3, ORRERY, { raid: 0.6, alt: 20 });
    await this.until(() => hs.every((h) => h.dead) || this.failed);
    if (this.failed) return false;
    await this.until(() => F.living.length === 0 || this.failed);
    if (this.failed) return false;
    this.shelter = null;
    this.ui.hideMeters?.();
    this.objectiveDone();
    // the shelter clears out toward the arch
    for (const a of huddle) { if (a.mode === 6) a.down = 1 + Math.random() * 2; a.goal = new THREE.Vector3((Math.random() - 0.5) * 20, 0, 185); a.speed = 3 + Math.random() * 2; this.crowd.set(a, 3); }
    return true;
  }

  // ---------------- 3: the swarm ----------------
  async _swarm() {
    const F = this.F;
    this.music.play('action');
    this.objective('Break the air swarm — use the rings and towers to split them up', '0/16');
    this.bark('jarvis', 'Sixteen air frames, closing as a pack. They are fast — and they hate tight spaces.');
    let down = 0;
    F.onKill = (d) => { if (d.key === 'aerial') { down++; this.objectiveCount(`${down}/16`); } };
    // pack AI: they chase harder, but crash into the orrery rings / towers
    const swarm = this.flyIn(10, new THREE.Vector3(0, 0, 40), { raid: 0.1, alt: 25 });
    this.sched.wait(12).then(() => { if (!this.failed) swarm.push(...this.flyIn(6, new THREE.Vector3(0, 0, -20), { raid: 0.1, alt: 25 })); }).catch(() => {});
    const crash = this.onUpdate(() => {
      for (const d of swarm) {
        if (d.dead) continue;
        // through the orrery: rings at y≈18, radii 12..22 around the core
        const r = Math.hypot(d.pos.x, d.pos.z), y = d.pos.y - 18;
        for (const ring of this.H.rings) if (Math.abs(r - ring.r) < 1.2 && Math.abs(y) < 3 && Math.random() < 0.06) { this.fleet.kill(d); this.fx.sparks(d.pos.clone()); break; }
      }
    });
    void crash;
    await this.until(() => (down >= 16) || this.failed);
    F.onKill = null;
    if (this.failed) return false;
    this.objectiveDone();
    return true;
  }

  // ---------------- 4: overload march ----------------
  async _overload() {
    const H = this.H;
    this.music.play('boss');
    await this.cutscene(async () => {
      this.cine.cut(new THREE.Vector3(30, 14, 120), new THREE.Vector3(0, 2, 150), 44);
      await this.say([
        { who: 'jarvis', text: 'Sir — the remaining frames just dropped their safeties. Their reactor cells are going critical.' },
        { who: 'jarvis', text: 'The crowds at the exits. Five of them.' },
      ]);
    });
    this.objective('Stop the overloading frames before they reach the crowds', '0/5');
    // crowds at the arch + two side exits
    const targets = [new THREE.Vector3(0, 0, 182), new THREE.Vector3(-110, 0, 40), new THREE.Vector3(110, 0, -40)];
    for (let i = 0; i < Math.min(150, this.crowd.agents.length); i++) {
      const a = this.crowd.agents[i]; const t = targets[i % 3];
      a.pos.copy(t).add(new THREE.Vector3((Math.random() - 0.5) * 16, 0, (Math.random() - 0.5) * 10)); a.goal = null; a.down = 0; this.crowd.set(a, Math.random() < 0.3 ? 1 : 0); this.crowd._write(a);
    }
    this.marchers = []; this.marchLost = 0;
    let stopped = 0;
    // each starts ~75 m from its crowd, on the Expo side
    const starts = [0, 1, 2, 3, 4].map((i) => { const g = targets[i % 3]; const dir = new THREE.Vector3(-g.x, 0, -g.z).normalize(); return g.clone().addScaledVector(dir, 70 + i * 6).add(new THREE.Vector3((i - 2) * 8, 0, 0)); });
    starts.forEach((p, i) => {
      const d = this.fleet.spawn('trooper', p, { heading: 0, label: 'CRITICAL FRAME', hpMul: 1.4 });
      if (!d) return;
      const goal = targets[i % 3];
      const m = { d, goal, t: 99, done: false };
      d.role = 'assault';
      d.st.speed = 3.2; d.st.cool = 99;
      // they walk straight at the crowd, ignoring cover
      d.goal = goal.clone(); d.reGoal = 999;
      this.marchers.push(m);
      this.marker(d.target.position, 'CRITICAL', 'enemy');
    });
    this.fleet.onKill = (d) => { const m = this.marchers.find((x) => x.d === d); if (m && !m.done) { m.done = true; stopped++; this.objectiveCount(`${stopped}/5`); this.fx.explosion(d.pos.clone().setY(1.5), 2.2, true); } };
    await this.until(() => this.marchers.every((m) => m.done) || this.failed);
    this.markerList.length = 0;
    if (this.failed) return false;
    if (this.marchLost >= 2) { this.fail('Overloading frames reached the crowds. Burst them down early — they ignore cover and walk straight at people.'); return false; }
    this.objectiveDone();
    return true;
  }

  async _outro() {
    this.music.play('tension');
    await this.cutscene(async () => {
      const g = GARDEN_C;
      this.cine.cut(g.clone().add(new THREE.Vector3(-30, 12, -60)), g.clone().setY(4), 40);
      this.arcs.crawl(g.clone().setY(0.5), 8, { n: 10, life: 0.8, color: new THREE.Color(0.6, 0.85, 1) });
      await this.say([
        { who: 'jarvis', text: 'The command signal is coming from the garden. Something is powering up there — a large reactor signature.' },
        { who: 'vanko', text: '(over the speakers) You broke my soldiers. Good. Now come and break me.' },
        { who: 'tony', text: 'He\'s been waiting this whole time.' },
      ]);
      await this.fadeOut(1.2);
    });
  }
}

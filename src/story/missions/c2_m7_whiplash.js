import * as THREE from 'three';
import { ExpoMission } from '../ch2/expobase.js';
import { GARDEN_C } from '../ch2/sets/expo.js';
import { buildWhiplashArmor, WhiplashBody, WhipFighter } from '../ch2/whiplash.js';
import { easeInOut } from '../sched.js';
import { practical } from '../stage.js';

// ---------------------------------------------------------------------------
// CHAPTER 2 · MISSION 7 — LIVE WIRE
// The Garden of Lights. The whip-wielder waits in a war-frame of his own
// design: riveted gunmetal, a furnace-core chest, three capacitor cells on
// the back. Four phases:
//   1 ranged     he holds distance: core volleys, thruster hops, long lashes
//   2 close      he closes in: slams, sweeps, gauntlet smashes, discharges
//   3 overload   the whips run violet; he drives current into the pond and
//                through the lantern posts — the water is a death trap
//   4 exposed    the chest plating is blown off; only the capacitor cells on
//                his back take damage — get behind him and break all three
// Then a short finale: the frame goes critical.
// ---------------------------------------------------------------------------
export default class LiveWireMission extends ExpoMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'overload'];
    this.summary = 'The war-frame burned out in the garden, and the man inside it with it. The Expo will open again. Tony is not sure he will be there to see it.';
    this.deathHint = 'The Mark VI went down in the garden. Stay off the pond in the overload phase, dodge the sweeps, and punish him while his whips recharge.';
  }

  async build() {
    await this.buildExpo({ arenaCrowd: false, crowdCap: 60 });
    this.setDamage(0.85);
    for (const a of this.crowd.agents) this.crowd.hide(a);
    const parts = buildWhiplashArmor();
    parts.root.scale.setScalar(1.4);
    this.wb = new WhiplashBody(parts);
    this.add(parts.root);
    this.wb.position.copy(GARDEN_C).add(new THREE.Vector3(0, 0, 10));
    this.wb.heading = 0;
    this.dlg.register('vanko', { root: parts.root, talk() {}, update() {}, get position() { return parts.root.position; } });
    this.parts = parts;
    // garden floodlights (warm, high) so the frame reads against the night
    for (const [x, z] of [[-20, -10], [22, 18]]) practical(this.scene, GARDEN_C.clone().add(new THREE.Vector3(x, 14, z)), { color: 0xffd8a8, intensity: 70, distance: 55, decay: 1.2 });
    this.timeLabel = '23:05';
  }

  _fighter() {
    const H = this.H;
    const F = new WhipFighter(this, this.wb, { hp: 3400, reach: 9.5, tempo: 1, walk: 2.6, prefer: [7, 11], armored: true, chestY: 2.6, radius: 1.2, height: 3.4, dmgTaken: 0.55, ground: () => 0 });
    F.anchors = H.lanterns.filter((_, i) => i % 3 === 0).map((p) => ({ point: p.clone().setY(2.4), uses: 2 }));
    F.onRecharge = () => this.story.hud.alert('WHIPS RECHARGING · WINDOW OPEN', 'warn', 1.4);
    F.onTelegraph = (k) => { if (k === 'sweep') this.story.hud.alert('SWEEP INCOMING · JUMP / DODGE (Q)', 'crit', 0.9); if (k === 'nova') this.story.hud.alert('DISCHARGE · BACK OFF', 'crit', 0.8); };
    F.onAnchor = () => this.bark('jarvis', 'He is routing current through the lantern posts.');
    this.fighter = F;
    const ctl = this.ctl;
    this.vTarget = ctl.targets.add({ position: new THREE.Vector3(), radius: 1.3, label: 'WAR-FRAME', onDamage: (a, hp) => this.fighter.damage(a, hp, 'body') });
    return F;
  }

  missionTick(dt) {
    const F = this.fighter;
    if (!F) return;
    F.update(dt, this.player);
    this.wb.update(dt);
    this.parts.j.chest.getWorldPosition(this.vTarget.position);
    // core glow follows the whips' energy
    const e = F.energy * (F.recharge > 0 ? 0.4 : 1);
    this.parts.coreMat.emissiveIntensity = (3 + Math.sin(this.time * 9) * 0.8) * e;
    this.parts.coreLight.intensity = 6 * e;
    for (const t of this.parts.thrusters) if (F.air && Math.random() < dt * 30) this.fx.spawn(t.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0, -8, 0), new THREE.Color(1, 0.6, 0.25), 2, 0.25);
    if (this.cellTargets) for (const c of this.cellTargets) if (c.t.alive) c.cell.g.getWorldPosition(c.t.position);
    if (this.fightOn) this.story.hud.setBoss(this.phase === 4 ? this.cellsLeft / 3 : F.hp / F.max);
    // overload: the pond is live
    if (this.pondLive) {
      const p = this.ctl.position, P = this.H.pond;
      if (Math.hypot(p.x - P.c.x, p.z - P.c.z) < P.r && p.y < 2.2) {
        this.ctl.takeDamage(22 * dt, p.clone());
        if (Math.random() < dt * 10) this.arcs.bolt(p.clone().setY(0.1), p.clone().setY(p.y + 1), { life: 0.1, color: new THREE.Color(0.85, 0.55, 1) });
        if (!this._pondWarn || this.time - this._pondWarn > 4) { this._pondWarn = this.time; this.story.hud.alert('ELECTRIFIED WATER', 'crit', 1); }
      }
      if (Math.random() < dt * 6) { const a = Math.random() * 6.28, r = Math.random() * P.r; const c = P.c.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.08, Math.sin(a) * r)); this.arcs.crawl(c, 2.5, { n: 3, life: 0.3, color: new THREE.Color(0.85, 0.55, 1) }); }
    }
  }

  async run(cp) {
    const ci = this.cpIndex(cp);
    const start = GARDEN_C.clone().add(new THREE.Vector3(0, 0, -45));
    this.makeSuit(start, Math.PI, { healthMul: 3.0 });
    this.fleet.civ = null;
    const F = this._fighter();
    if (ci === 0) await this._intro(); else { this.ui.setFade(1); this.fadeIn(1); }
    this.fightOn = true;
    F.enabled = true;
    F.ignite(true);
    this.story.hud.showBoss('WHIPLASH · WAR-FRAME');
    this.music.play('boss');
    this.story.setWantsLock(true);
    if (ci === 0) {
      // ---- phase 1: ranged ----
      this.phase = 1;
      this.objective('Phase 1 · He keeps his distance — close in between volleys');
      this.ui.toast('LMB REPULSOR (PUNCH ON GROUND) · RMB UNIBEAM · E MISSILES · Q DODGE · R GUARD');
      F.allow = new Set(['lash', 'blast', 'hop', 'anchor']);
      F.weights = { lash: 2, slam: 0, sweep: 0, anchor: 1.5, blast: 3, hop: 2, smash: 0 };
      F.cfg.prefer = [10, 16];
      F.floor = F.max * 0.75;
      await this.until(() => F.hp <= F.max * 0.755 || this.failed);
      if (this.failed) return;
      this.objectiveDone();
      // ---- phase 2: close ----
      this.phase = 2;
      this.bark('vanko', 'Enough running. Come here.');
      this.objective('Phase 2 · Up close — watch the slams and the gauntlets');
      F.allow = new Set(['lash', 'slam', 'sweep', 'smash', 'nova', 'anchor']);
      F.weights = { lash: 3, slam: 2.5, sweep: 2, anchor: 1, blast: 0, hop: 0, smash: 2 };
      F.cfg.prefer = [3, 7]; F.cfg.tempo = 1.1;
      F.floor = F.max * 0.5;
      await this.until(() => F.hp <= F.max * 0.505 || this.failed);
      if (this.failed) return;
      this.objectiveDone();
      this.checkpoint('overload');
    } else {
      F.hp = F.max * 0.5;
    }
    // ---- phase 3: overload ----
    this.phase = 3;
    await this._overloadCut();
    this.objective('Phase 3 · Overload — stay off the water, keep him off balance');
    F.energy = 1.6; F.cfg.tempo = 1.3; F.cfg.dmg = 1.25; F.cfg.reach = 11;
    F.allow = new Set(['lash', 'slam', 'sweep', 'smash', 'nova', 'anchor', 'blast']);
    F.weights = { lash: 3, slam: 2.5, sweep: 2.5, anchor: 2, blast: 1.5, hop: 0, smash: 1.5 };
    F.cfg.prefer = [5, 9];
    F.anchors.forEach((a) => { a.uses = 3; });
    this.pondLive = true;
    F.floor = F.max * 0.25;
    await this.until(() => F.hp <= F.max * 0.255 || this.failed);
    if (this.failed) return;
    this.objectiveDone();
    // ---- phase 4: exposed cells ----
    this.phase = 4;
    this.pondLive = false;
    await this._exposeCut();
    this.objective('Phase 4 · His armour is gone — break the three cells on his back', '0/3');
    F.cellsOnly = true;
    F.energy = 1.2; F.cfg.tempo = 1.15;
    this.cellsLeft = 3;
    this.vTarget.label = 'ARMOUR (NO EFFECT)';
    this.cellTargets = this.parts.cells.map((cell, i) => {
      let hp = 160;
      let mk = null;
      const t = this.ctl.targets.add({ position: new THREE.Vector3(), radius: 0.45, label: 'CAPACITOR CELL ' + (i + 1), onDamage: (a, at) => {
        if (!t.alive) return;
        // only from behind: the cage blocks shots from the front
        const back = new THREE.Vector3(Math.sin(this.wb.heading), 0, Math.cos(this.wb.heading));
        const from = new THREE.Vector3().subVectors(this.ctl.position, this.wb.position).setY(0).normalize();
        const mul = from.dot(back) > -0.1 ? 1 : 0.15;
        hp -= a * mul;
        if (!this._cellFb || this.time - this._cellFb > 1.2) { this._cellFb = this.time; this.story.hud.alert(mul > 0.5 ? 'CAPACITOR CELL · HIT' : 'CAGE BLOCKS THE FRONT · GET BEHIND HIM', mul > 0.5 ? 'info' : 'warn', 1.1); }
        F.damage(a * 0.2, at, 'cell');
        if (hp <= 0) {
          t.alive = false; this.ctl.targets.remove(t);
          cell.alive = false; cell.g.visible = false; mk.remove();
          this.fx.explosion(t.position.clone(), 1.2, false); this.audio.explosion(false, t.position);
          F.stun = 1.6; this.wb.setAct('hurt', 1);
          this.cellsLeft--; this.objectiveCount(`${3 - this.cellsLeft}/3`);
        }
      } });
      mk = this.marker(t.position, 'CELL ' + (i + 1), 'enemy');
      return { t, cell };
    });
    this.bark('jarvis', 'The cells are caged on the front. Get behind him.');
    await this.until(() => this.cellsLeft <= 0 || this.failed);
    if (this.failed) return;
    this.objectiveDone();
    await this._finale();
  }

  async _intro() {
    const G = GARDEN_C, wb = this.wb;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.music.play('tension');
      this.cine.cut(G.clone().add(new THREE.Vector3(-36, 16, -50)), G.clone().setY(3), 44);
      await this.fadeIn(1.4);
      this.ui.titleCard('CHAPTER 2 · MISSION 7', 'LIVE WIRE', 'Stark Expo · Garden of Lights');
      this.cine.move({ to: wb.position.clone().add(new THREE.Vector3(-6, 3.5, -12)), look: wb.position.clone().setY(3.4), dur: 5, fov: 38 });
      await this.wait(3.5);
      this.ui.hideCard();
      wb.setAct('windBoth', 1);
      this.fighter.ignite(true);
      this.sfx.zap();
      this.cine.cut(wb.position.clone().add(new THREE.Vector3(2.5, 3.2, -6)), wb.position.clone().setY(3.6), 34);
      await this.say([
        { who: 'vanko', text: 'Your father made a machine and called it peace. I made this one and call it what it is.' },
        { who: 'vanko', text: 'Come. Show me what a Stark is worth without the money.' },
      ]);
      wb.setAct('ready', 1);
    });
  }

  async _overloadCut() {
    const wb = this.wb, F = this.fighter;
    F.enabled = false;
    await this.cutscene(async () => {
      this.cine.cut(wb.position.clone().add(new THREE.Vector3(4, 3, -7)), wb.position.clone().setY(3.2), 38);
      wb.setAct('slam', 1);
      await this.wait(0.6);
      F.energy = 1.6;
      const P = this.H.pond;
      for (let i = 0; i < 8; i++) this.arcs.crawl(P.c.clone().add(new THREE.Vector3((Math.random() - 0.5) * 30, 0.1, (Math.random() - 0.5) * 30)), 5, { n: 6, life: 1.2, color: new THREE.Color(0.85, 0.55, 1) });
      this.cine.shake?.(0.5); this.sfx.zap();
      await this.say([{ who: 'jarvis', text: 'His output just doubled. He has electrified the pond — stay out of the water.' }]);
      wb.setAct('ready', 1);
    });
    F.enabled = true;
  }

  async _exposeCut() {
    const wb = this.wb, F = this.fighter;
    F.enabled = false;
    await this.cutscene(async () => {
      this.cine.cut(wb.position.clone().add(new THREE.Vector3(-4, 3, -6)), wb.position.clone().setY(3), 38);
      wb.setAct('hurt', 1);
      // chest and shoulder plates blow off
      const plates = this.parts.plates.filter((_, i) => i % 2 === 0).slice(0, 10);
      for (const p of plates) this._throw(p);
      this.fx.explosion(wb.position.clone().setY(3), 1.6, true); this.audio.explosion(true, wb.position);
      await this.wait(1.2);
      await this.say([
        { who: 'jarvis', text: 'His plating is gone, but the frame is still drawing from three capacitor cells on its back.' },
      ]);
      wb.setAct('ready', 1);
    });
    F.enabled = true;
  }

  _throw(part) {
    const wp = part.getWorldPosition(new THREE.Vector3());
    this.scene.attach(part);
    part.position.copy(wp);
    const vel = new THREE.Vector3((Math.random() - 0.5) * 8, 5 + Math.random() * 4, (Math.random() - 0.5) * 8);
    let t = 0;
    this.sched.every((dt) => { t += dt; vel.y -= 20 * dt; part.position.addScaledVector(vel, dt); part.rotation.x += dt * 6; part.rotation.z += dt * 4; if (part.position.y < 0.1) { part.position.y = 0.1; vel.multiplyScalar(0.3); } return t > 4; }).catch(() => {});
  }

  async _finale() {
    const wb = this.wb, F = this.fighter, ctl = this.ctl;
    this.fightOn = false;
    F.enabled = false;
    F.ignite(false);
    this.story.hud.hideBoss();
    this.music.play('somber');
    await this.cutscene(async () => {
      wb.setAct('kneel', 1);
      const fr = new THREE.Vector3(-Math.sin(wb.heading), 0, -Math.cos(wb.heading));
      this.cine.cut(wb.position.clone().addScaledVector(fr, 5.5).add(new THREE.Vector3(fr.z * 2, 2.2, -fr.x * 2)), wb.position.clone().setY(2.4), 36);
      await this.wait(1.2);
      await this.say([
        { who: 'vanko', text: '(the frame whining, climbing) You lose anyway. Every one of my cells… is in your Expo.' },
        { who: 'jarvis', text: 'His frame is going critical, sir. And so are the frames he left behind. Forty seconds.' },
        { who: 'tony', text: 'Then I\'m leaving. Fast.' },
      ]);
      // Tony takes off; the frame detonates in the garden
      ctl.player.position.copy(wb.position).add(new THREE.Vector3(-4, 0.5, -10));
      this.cine.cut(GARDEN_C.clone().add(new THREE.Vector3(-60, 30, -80)), wb.position.clone().setY(4), 48);
      const p = ctl.player.position;
      await this.tween(1.8, (t) => { p.y = 0.5 + t * 60; p.z -= 0.6; }, easeInOut);
      for (let i = 0; i < 7; i++) {
        const q = wb.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 12, 2 + Math.random() * 6, (Math.random() - 0.5) * 12));
        this.sched.wait(i * 0.12).then(() => { this.fx.explosion(q, 3, true); this.audio.explosion(true, q); this.cine.shake?.(0.8); }).catch(() => {});
      }
      this.fx.ring(wb.position.clone().setY(1), new THREE.Color(0.85, 0.6, 1), 60, 1.2);
      this.parts.root.visible = false;
      await this.wait(2.4);
      await this.say([{ who: 'jarvis', text: 'The remaining frames detonated in empty pavilions. No casualties reported.' },]);
      await this.fadeOut(1.6);
    });
  }
}

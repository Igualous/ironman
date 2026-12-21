import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildMalibu, SETS, holoMaterial, holoize } from '../env/malibu.js';
import { makeCharacter } from '../actors/human.js';
import { buildSuit, SUITS } from '../../suits.js';
import { createFlame } from '../../fx/thrusters.js';
import { SuitController } from '../ctl/suit.js';
import { easeOut, easeInOut } from '../sched.js';

// ---------------------------------------------------------------------------
// MISSION 6 — EVOLUTION
//  Mark II: robotic assembly -> hover stability test in the lab -> night
//           flight course over the coast -> altitude test (icing!) -> landing
//  Mark III: paint scheme on the holo table -> suit-up by the gantry arms ->
//           acceleration, repulsor and landing trials
// Fail: run out of time on the ring course / suit destroyed.
// Reward: Mark II unlocked in Free Roam.
// ---------------------------------------------------------------------------
export default class EvolutionMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'flight', 'mk3'];
    this.summary = 'Mark II proved flight is possible. Mark III proved it can be beautiful. And the news from Afghanistan just made it necessary.';
  }

  async build() {
    this.H = buildMalibu(this, { coast: true });
    await this.yield();
    this.tony = this.actor(makeCharacter('tonyCasual'), 'tony');
    this.timeLabel = '22:10';
    // landing pad on the cliff behind the house
    const pz = 30, px = -6;
    this.pad = new THREE.Vector3(px, this.world.groundHeight(px, pz), pz);
    const pad = new THREE.Mesh(new THREE.CircleGeometry(5, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x22262c, metalness: 0.5, roughness: 0.4, emissive: 0x0a2a3a }));
    pad.position.copy(this.pad).setY(this.pad.y + 0.06);
    this.add(pad);
    const ring = new THREE.Mesh(new THREE.RingGeometry(4.4, 4.8, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x6fe3ff }));
    ring.position.copy(pad.position).setY(pad.position.y + 0.02);
    this.add(ring);
    this.world.addBox(px, this.pad.y - 2, pz, 10, 2.06, 10, 'ground');
    this.pad.y += 0.06;
    this.hum = this.sound('hum');
    this.ocean = this.sound('ocean');
  }

  tick() {
    const inLab = this.camera.position.x > 60;
    this.hum.set(inLab ? 0.04 : 0);
    this.ocean.set(inLab ? 0 : 0.14);
  }

  // ------------------------------------------------------------------
  async run(cp) {
    const ci = this.cpIndex(cp);
    this.music.play('wonder');
    if (ci === 0) {
      await this._assemble('mk2', 'MARK II');
      await this._hoverTest();
      this.checkpoint('flight');
    }
    if (ci <= 1) {
      await this._flightCourse();
      this.checkpoint('mk3');
    }
    await this._mark3();
    await this._mark3Trials();
    await this._news();
  }

  // ---------------- robotic suit assembly (assemble shader sweep) ----------------
  async _assemble(id, label) {
    const g = this.H.gantry;
    const suit = buildSuit(SUITS.find((s) => s.id === id));
    suit.root.position.copy(g);
    // suits face -Z: turn it to +Z, the side the assembly orbit films from
    suit.root.rotation.y = Math.PI;
    this.add(suit.root);
    suit.assemble.uAsm.value = 0;
    const T = this.tony;
    T.position.copy(g).add(new THREE.Vector3(0, 0, 0)); T.heading = Math.PI / 2; T.state = 'handsUp'; T.root.visible = true;
    await this.cutscene(async () => {
      this.ui.setFade(1);
      this.cine.cut(g.clone().add(new THREE.Vector3(-4, 1.6, 3)), g.clone().setY(1.2), 40);
      await this.fadeIn(1);
      this.bark('jarvis', `${label}: commencing automated assembly.`);
      const arms = this.H.arms;
      // the two shop arms swing in and out while plates lock on from the chest outward
      this.cine.orbit({ center: g, radius: 3.6, height: 1.4, a0: -0.9, a1: 0.9, dur: 6.5, fov: 36, lookY: 1.2 });
      this.audio.suitUp?.();
      await this.tween(6, (t) => {
        suit.assemble.uAsm.value = t;
        suit.reactor.getWorldPosition(suit.assemble.uAsmCenter.value);
        if (t > 0.05) T.root.visible = false;
        if (Math.random() < 0.25) { this.audio.clank?.(0.6); this.fx.sparks(g.clone().add(new THREE.Vector3((Math.random() - 0.5), 0.4 + Math.random() * 1.5, (Math.random() - 0.5))), new THREE.Color(0.7, 0.9, 1)); }
        arms.forEach((a, i) => { a.root.rotation.y = Math.sin(this.time * 3 + i) * 1.2; a.j1.rotation.z = -0.6 + Math.sin(this.time * 4 + i) * 0.3; });
      }, easeInOut);
      suit.assemble.uAsm.value = 1;
      // faceplate down
      this.sfx.thud(null, 0.8);
      this.audio.hudOn?.();
      await this.say([{ who: 'jarvis', text: `${label} online. All systems responsive.` }]);
    });
    this.labSuit = suit;
    return suit;
  }

  // ---------------- hover stability test ----------------
  async _hoverTest() {
    const suit = this.labSuit;
    const pad = this.H.testPad;
    const camPos = pad.clone().add(new THREE.Vector3(-6.5, 2.2, 3.2));
    // face the observation camera (suits face -Z at yaw 0); tilt rolls about
    // the suit's own forward axis so the wobble reads sideways on screen
    const yaw = Math.atan2(-(camPos.x - pad.x), -(camPos.z - pad.z));
    const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));   // suit-local +X in world
    suit.root.rotation.order = 'YXZ';
    suit.root.position.copy(pad);
    suit.root.rotation.set(0, yaw, 0);
    const flames = [suit.legs.left.sole, suit.legs.right.sole, suit.arms.left.palm, suit.arms.right.palm].map((a) => { const f = createFlame(new THREE.Color(0x9fdcff)); a.add(f.mesh); return f; });
    // arms forward, palms down: hover stance
    suit.arms.left.shoulder.rotation.set(0.25, 0, 0.35); suit.arms.right.shoulder.rotation.set(0.25, 0, -0.35);
    suit.arms.left.wrist.rotation.z = 1.2; suit.arms.right.wrist.rotation.z = -1.2;
    // the suit just moved from the gantry to the test pad: take the camera
    // with it, or the intro lines play over an empty gantry shot
    await this.cutscene(async () => {
      await this.cine.move({ to: camPos, look: pad.clone().setY(pad.y + 1.2), dur: 1.6, fov: 50 });
      await this.say([
        { who: 'tony', text: 'Okay. Hover test, flight stabilizers. Let\'s start at one percent thrust.' },
        { who: 'jarvis', text: 'Sir, may I remind you that you have a shoulder-mounted fire extinguisher pointed at you. By Dummy.' },
      ]);
    });
    this.objective('Hover test: hold steady in the green band for 8 s');
    this.ui.toast('W / S THRUST · A / D BALANCE');
    this.story.setWantsLock(false);
    const thr = this.sound('flame');
    let y = 0, vy = 0, thrust = 0, tilt = 0, vt = 0, held = 0, crashes = 0;
    const cam = this.camera;
    await this.every((dt) => {
      const I = this.input;
      if (I.down('KeyW')) thrust = Math.min(1, thrust + dt * 0.45);
      if (I.down('KeyS')) thrust = Math.max(0, thrust - dt * 0.45);
      // gravity balance point at thrust 0.5
      vy += ((thrust - 0.5) * 24 - (y > 0.01 ? 0 : 0)) * dt;
      if (y <= 0 && vy < 0) { vy = 0; y = 0; }
      vy *= Math.exp(-dt * 0.8);
      y += vy * dt;
      // tilt drift grows with altitude, corrected by A/D
      vt += ((Math.random() - 0.5) * 2.4 * Math.min(1, y) + (I.down('KeyA') ? -1.6 : 0) + (I.down('KeyD') ? 1.6 : 0)) * dt;
      vt *= Math.exp(-dt * 1.5);
      tilt += vt * dt + tilt * dt * 0.6 * Math.min(1, y);   // unstable equilibrium
      if (y <= 0) { tilt *= Math.exp(-dt * 4); vt *= Math.exp(-dt * 4); }
      if (y > 4.2) { y = 4.2; vy = -2; this.sfx.thud(null, 1); this.cine.shake?.(0.5); this.fx.debris?.(pad.clone().setY(5), 0.6); }
      suit.root.position.copy(pad).addScaledVector(side, -tilt * y * 0.6).setY(pad.y + y);
      suit.root.rotation.set(0, yaw, tilt);
      flames.forEach((f, i) => f.set(thrust * 1.1, i < 2 ? 0.085 : 0.06, i < 2 ? 1.15 : 0.7));
      thr.set(0.1 + thrust * 0.5, 600 + thrust * 1500);
      // crash when the tilt runs away
      if (Math.abs(tilt) > 0.9) {
        crashes++;
        this.sfx.thud(null, 1.5); this.fx.sparks(suit.root.position.clone().setY(1)); this.fx.burst(suit.root.position.clone().setY(1.5), 40, { speed: 6, color: new THREE.Color(0.9, 0.95, 1), size: 1.5, lifetime: 1.2 });
        this.bark(crashes === 1 ? 'jarvis' : 'tony', crashes === 1 ? 'Dummy has deployed the extinguisher. Again. Shall we try once more, sir?' : 'Yeah, yeah. Again.', { priority: true });
        y = 0; vy = 0; tilt = 0; vt = 0; thrust = 0; held = 0;
      }
      const ok = y > 1.0 && y < 2.4 && Math.abs(tilt) < 0.25;
      held = ok ? held + dt : Math.max(0, held - dt * 0.5);
      this.ui.meter('thrust', 'THRUST', thrust, '#8fdcff');
      this.ui.meter('alt', 'ALTITUDE 1.0–2.4 m', Math.min(1, y / 4.2), ok ? '#7dffa8' : '#ffb648', `${y.toFixed(1)} m`);
      this.ui.meter('bal', 'BALANCE', 1 - Math.min(1, Math.abs(tilt) / 0.9), Math.abs(tilt) < 0.25 ? '#7dffa8' : '#ff5340');
      this.ui.meter('held', 'STABLE', held / 8, '#7dffa8', `${held.toFixed(1)} / 8 s`);
      cam.position.lerp(camPos, 0.1);
      cam.lookAt(pad.x, pad.y + 1.2 + y * 0.5, pad.z);
      if (cam.fov !== 50) { cam.fov = 50; cam.updateProjectionMatrix(); }
      return held >= 8;
    });
    thr.stop();
    this.ui.hideMeters();
    this.objectiveDone();
    for (const f of flames) f.mesh.parent?.remove(f.mesh);
    await this.say([{ who: 'tony', text: 'Yeah. I can fly.' },]);
    this.scene.remove(suit.root);
  }

  // ---------------- night flight course + altitude test + landing ----------------
  async _flightCourse() {
    const ctl = new SuitController(this, 'mk2');
    this.suitCtl = ctl;
    ctl.place(this.pad.clone().setY(this.pad.y + 0.1), 0);
    ctl.onDeath = () => this.fail('The Mark II was wrecked. Ease off the boost near the cliffs.');
    this.player = ctl;
    this.story.setWantsLock(true);
    this.ui.setFade(1);
    this.fadeIn(1.2);
    this.music.play('heroic');
    this.ui.toast('DOUBLE-TAP SPACE TO TAKE OFF · W/A/D FLY · S BRAKE · SHIFT/TAB BOOST · C DESCEND');
    this.bark('jarvis', 'Telemetry nominal. The coastline is clear for the flight course, sir.');
    // ring course over the sea
    const ringPts = [
      [-20, 40, -60], [-80, 55, -130], [-170, 45, -180], [-260, 70, -150], [-330, 90, -70], [-300, 60, 30], [-220, 40, 90], [-110, 35, 70],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const rings = ringPts.map((p, i) => {
      const next = ringPts[Math.min(i + 1, ringPts.length - 1)], prev = ringPts[Math.max(0, i - 1)];
      const dir = next.clone().sub(prev).normalize();
      const m = new THREE.Mesh(new THREE.TorusGeometry(9, 0.45, 10, 48), new THREE.MeshBasicMaterial({ color: 0xffb648, toneMapped: false }));
      m.position.copy(p);
      m.lookAt(p.clone().add(dir));
      this.add(m);
      return { m, p, dir, done: false };
    });
    this.objective('Flight course: fly through the rings', `0/${rings.length}`);
    let idx = 0, timeLeft = 150, started = false, groundT = 0, hinted = false;
    let mk = this.marker(rings[0].p, 'RING');
    await this.every((dt) => {
      const pl = ctl.player, fl = pl && !pl.grounded && !pl.jumping;
      if (!started && (fl || idx > 0)) { started = true; this.ui.toast('COURSE TIME RUNNING'); }
      if (started) timeLeft -= dt;
      // grounded for a while: remind the takeoff input; put the suit back on the pad if it fell into the sea
      if (pl && !fl && ctl.position.y < this.pad.y + 3) groundT += dt; else groundT = 0;
      if (groundT > 4 && !hinted) { hinted = true; this.bark('jarvis', 'Double-tap Space to take off, sir. The clock starts once you are airborne.', { priority: true }); }
      if (ctl.position.y < this.pad.y - 6) { ctl.place(this.pad.clone().setY(this.pad.y + 0.1), 0); groundT = 0; hinted = false; }
      this.ui.meter('time', 'COURSE TIME', timeLeft / 150, timeLeft < 30 ? '#ff5340' : '#ffb648', `${Math.ceil(timeLeft)} s`);
      const r = rings[idx];
      r.m.material.color.setRGB(1, 0.75 + Math.sin(this.time * 6) * 0.2, 0.3);
      if (ctl.position.distanceTo(r.p) < 10) {
        r.done = true; r.m.material.color.set(0x7dffa8);
        this.sfx.success();
        idx++;
        this.objectiveCount(`${idx}/${rings.length}`);
        mk.remove();
        if (idx < rings.length) mk = this.marker(rings[idx].p, 'RING');
      }
      if (timeLeft <= 0) { this.fail('Out of time on the flight course. Use SHIFT to boost between rings.'); return true; }
      return idx >= rings.length;
    });
    mk.remove();
    this.ui.meter('time', '', null);
    if (this.failed) return;
    this.objectiveDone();
    for (const r of rings) this.scene.remove(r.m);

    // altitude test -> icing
    this.objective('Altitude test: climb to 900 m');
    await this.until(() => ctl.position.y > 900);
    this.objectiveDone();
    this.bark('jarvis', 'Sir, there is a potentially fatal buildup of ice occurring on the outer shell.', { priority: true });
    this.audio.warning?.();
    const hud = this.story.hud;
    hud.alert('ICING DETECTED', 'crit', 4);
    // The icing sequence owns movement until the flaps deploy. Disable the
    // controller's normal flight integrator so hover damping cannot fight the
    // scripted fall below.
    ctl.enabled = false;
    ctl.manualMotion = true;
    ctl.player.velocity.set(0, -10, 0);
    ctl.player.grounded = false;
    this.ui.hurt(0.0);
    const frost = document.createElement('div');
    frost.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:4;background:radial-gradient(ellipse at center, transparent 35%, rgba(200,235,255,0.55) 100%);';
    document.body.appendChild(frost);
    this.objective('Power failure! Press E to deploy the flaps and break the ice');
    let pressed = false;
    this.onKey = (code) => {
      if (code !== 'KeyE') return false;
      pressed = true;
      return true;
    };
    await this.every((dt) => {
      const p = ctl.player;
      // Keep a tap even if it arrives between mission key callbacks or before
      // the suit has fallen through the altitude needed to recover.
      if (this.input.down('KeyE')) pressed = true;
      p.velocity.y -= 22 * dt;
      p.group.position.addScaledVector(p.velocity, dt);
      p.group.rotation.z += dt * 2;
      this.camera.position.lerp(p.position.clone().add(new THREE.Vector3(6, 4, 6)), 0.2);
      this.camera.lookAt(p.position);
      return pressed;
    });
    this.onKey = null;
    frost.remove();
    ctl.player.group.rotation.z = 0;
    ctl.player.velocity.multiplyScalar(0.3);
    ctl.manualMotion = false;
    ctl.enabled = true;
    this.fx.burst(ctl.position.clone(), 60, { speed: 12, color: new THREE.Color(0.85, 0.95, 1), size: 1.2, lifetime: 1 });
    this.objectiveDone();
    this.bark('tony', 'Note to self: ice at altitude. Fix that. Bigger problem: remember that.', { priority: true });
    this.save.setFlag('icing');
    // landing
    this.objective('Return home and land on the pad');
    const mkp = this.marker(this.pad.clone().setY(this.pad.y + 1), 'PAD');
    await this.until(() => ctl.player.grounded && ctl.position.distanceTo(this.pad) < 6);
    mkp.remove();
    this.objectiveDone();
    this.ui.hideMeters();
    await this.say([{ who: 'jarvis', text: 'Touchdown. Mark II telemetry archived. I would recommend a gold-titanium alloy for the next shell — it does not ice.' },]);
    ctl.dispose();
    this.scene.remove(ctl.player.group);
    this.player = null;
    this.suitCtl = null;
    await this.fadeOut(1);
  }

  // ---------------- Mark III paint + assembly ----------------
  async _mark3() {
    const T = this.tony;
    const h = this.H.holoTable;
    T.root.visible = true; T.state = 'idle';
    T.position.copy(h).add(new THREE.Vector3(0, 0, 2)); T.face(h);
    const mat = holoMaterial(0x5fd4ff, 0.9);
    this.onUpdate(() => { mat.uniforms.uTime.value = this.time; });
    // Keep the hologram preview out of the gameplay suit pool.
    const preview = holoize(buildSuit(SUITS.find((s) => s.id === 'mk3'), { unmerged: true }).root, mat);
    preview.position.copy(h).setY(1.0); preview.scale.setScalar(0.55);
    this.add(preview);
    this.onUpdate((dt) => { preview.rotation.y += dt * 0.6; });
    this.camera.position.copy(h).add(new THREE.Vector3(2.2, 2.0, 2.6));
    this.camera.lookAt(h.clone().setY(1.5));
    await this.fadeIn(1);
    this.music.play('wonder');
    await this.say([{ who: 'jarvis', text: 'Mark III shell rendered. What finish would you like, sir?' }]);
    this.story.setWantsLock(false);
    const choice = await new Promise((res) => {
      const el = this.ui.gameOpen(`<div class="gt">J.A.R.V.I.S. · MARK III</div><div class="gh">CHOOSE A FINISH</div>
        <div class="parts">
          <div class="part" data-c="0x6fd4ff">Chrome<small>Classic Mark II silver</small></div>
          <div class="part" data-c="0x8a90a0">Gunmetal<small>Subtle. Military.</small></div>
          <div class="part" data-c="0xff4030">Hot-rod red<small>…with a little gold</small></div>
          <div class="part" data-c="0xffd060">All gold<small>Very discreet</small></div>
        </div>`, 'holo');
      el.style.right = '28px'; el.style.top = '120px';
      el.querySelectorAll('.part').forEach((p) => {
        p.addEventListener('mouseenter', () => mat.uniforms.uColor.value.set(+p.dataset.c));
        p.addEventListener('click', () => { this.ui.gameClose(); res(+p.dataset.c); });
      });
    });
    mat.uniforms.uColor.value.set(choice);
    const lines = choice === 0xff4030
      ? [{ who: 'tony', text: 'Hot-rod red. With gold trim.' },]
      : [{ who: 'tony', text: '...No. Too subtle. Throw a little hot-rod red in there. With gold.' }, { who: 'jarvis', text: 'Yes, that should help you keep a low profile.' }];
    mat.uniforms.uColor.value.set(0xff6040);
    await this.say(lines);
    this.save.setFlag('mk3finish', choice);
    this.scene.remove(preview);
    await this._assemble('mk3', 'MARK III');
    this.scene.remove(this.labSuit.root);
  }

  async _mark3Trials() {
    const ctl = new SuitController(this, 'mk3');
    this.suitCtl = ctl;
    ctl.place(this.pad.clone().setY(this.pad.y + 0.1), 0);
    ctl.onDeath = () => this.fail('The Mark III went down. Watch the cliffs at speed.');
    this.player = ctl;
    this.story.setWantsLock(true);
    this.ui.setFade(1);
    this.fadeIn(1);
    this.music.play('heroic');
    // acceleration
    this.objective('Acceleration test: reach 480 km/h');
    this.ui.toast('DOUBLE-TAP SPACE TO TAKE OFF · HOLD W + SHIFT/TAB TO BOOST');
    await this.until(() => ctl.player.speed * 3.6 > 480);
    this.objectiveDone();
    // repulsor trials: practice drones over the cliffs
    this.objective('Weapons test: destroy the practice drones', '0/6');
    let killed = 0;
    const drones = [];
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      const p = new THREE.Vector3(-40 + Math.cos(a) * 70, 40 + (i % 3) * 15, -40 + Math.sin(a) * 70);
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1.4, 1), new THREE.MeshStandardMaterial({ color: 0xff7a30, emissive: 0xff5010, emissiveIntensity: 1.5, metalness: 0.5, roughness: 0.4 }));
      m.position.copy(p);
      this.add(m);
      const d = { m, base: p.clone(), hp: 20 };
      d.t = ctl.targets.add({
        position: m.position, radius: 1.6, label: 'DRONE',
        onDamage: (amt) => {
          d.hp -= amt;
          if (d.hp <= 0 && d.t.alive) {
            d.t.alive = false; this.scene.remove(m); this.fx.explosion(m.position.clone(), 1.2); this.audio.explosion(false, m.position);
            killed++; this.objectiveCount(`${killed}/6`);
          }
        },
      });
      drones.push(d);
    }
    this.onUpdate(() => { for (const d of drones) if (d.t.alive) d.m.position.set(d.base.x + Math.sin(this.time + d.base.z) * 6, d.base.y + Math.sin(this.time * 1.3 + d.base.x) * 3, d.base.z + Math.cos(this.time * 0.8 + d.base.x) * 6); });
    this.ui.toast('LMB REPULSORS · RMB UNIBEAM · E MISSILES');
    await this.until(() => killed >= 6);
    this.objectiveDone();
    // landing
    this.objective('Land on the pad');
    const mk = this.marker(this.pad.clone().setY(this.pad.y + 1), 'PAD');
    await this.until(() => ctl.player.grounded && ctl.position.distanceTo(this.pad) < 6);
    mk.remove();
    this.objectiveDone();
  }

  async _news() {
    // the reason to fly: Gulmira-style village on the news
    const ctl = this.suitCtl;
    ctl.enabled = false;
    await this.cutscene(async () => {
      const p = ctl.position;
      this.cine.cut(p.clone().add(new THREE.Vector3(3, 1.6, -4)), p.clone().setY(p.y + 1.4), 40);
      this.music.play('tension');
      await this.say([
        { who: 'jarvis', text: 'Sir, there is a news report you should see. A village in Kunar Province. Armed men, Stark Industries hardware.' },
        { who: 'tony', text: 'Those are my weapons. Being used on the people I was supposed to be protecting.' },
        { who: 'jarvis', text: 'The Mark III has not been combat tested, sir.' },
        { who: 'tony', text: 'Then let\'s test it.' },
      ]);
      await this.fadeOut(1.5);
    });
  }
}
void easeOut;

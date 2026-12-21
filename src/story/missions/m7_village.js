import * as THREE from 'three';
import { Mission } from '../mission.js';
import { buildDesert } from '../env/desert.js';
import { makeCharacter } from '../actors/human.js';
import { technical, tank, crate, sandbags, starkMissile, camoNet, barrel, assemble, mats } from '../actors/props.js';
import { SuitController } from '../ctl/suit.js';
import { Squad } from '../ai/squad.js';
import { pbr, worldBox, mergeInto, M4s, practical } from '../stage.js';

// ---------------------------------------------------------------------------
// MISSION 7 — FIRST STRIKE
// The Mark III's first fight: a hillside village held by the men who used
// Stark weapons on its people. Fly in, scan for threats, save the hostages
// before they are executed, burn the depots, neutralize the technicals and
// the tank, clear the last fighters.
// Fail: three civilians die (executions or your own explosions) / suit lost.
// ---------------------------------------------------------------------------
export default class VillageMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'depots'];
    this.summary = 'The village is free. Somewhere in a boardroom in Los Angeles, someone is very unhappy about it.';
    this.civDead = 0;
  }

  async build() {
    const D = buildDesert(this, {
      seed: 11, road: (z) => Math.sin(z * 0.004) * 30 + 60, valley: 60, wallHeight: 50, timeOfDay: 'dusk',
      sunDir: new THREE.Vector3(0.6, 0.16, 0.6), flatAreas: [{ x: 0, z: 0, r: 75, blend: 40 }], rocks: 180,
    });
    this.D = D;
    this.timeLabel = '18:05';
    this.weatherLabel = 'DUST';
    await this.yield();
    this._village();
    await this.yield();
    this.ctl = new SuitController(this, 'mk3', { healthMul: 2 });
    this.ctl.onDeath = () => this.fail('The Mark III was brought down. Keep moving, use cover from the buildings, and hit the tank before it locks on.');
    this.squad = new Squad(this, { targets: this.ctl.targets });
    this.squad.accuracyMul = 0.32; // small arms barely scratch the Mark III
    // explosions hurt civilians nearby: precision matters around the square
    const base = this.fx.explosion.bind(this.fx);
    this.fx.explosion = (pos, scale = 1, big = false) => {
      base(pos, scale, big);
      if (this.civiliansAt) for (const c of this.civilians) {
        if (c.alive && c.position.distanceTo(pos) < 3 + scale * 2.5) this._civDies(c, 'explosion');
      }
    };
    this.wind = this.sound('wind');
  }

  _village() {
    const S = this.scene, W = this.world;
    const h0 = (x, z) => this.D.heightAt(x, z);
    const plaster = pbr('plaster', { scale: 4, color: 0xe0c8a0 });
    const plaster2 = pbr('plaster', { scale: 4, color: 0xc8a880, seed: 4 });
    const wood = mats.wood();
    const dark = new THREE.MeshStandardMaterial({ color: 0x1a120c, roughness: 1 });
    const housesA = [], housesB = [], openings = [], beams = [];
    this.houses = [];
    const rnd = (() => { let s = 7; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
    // houses ring the square, lanes between them
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2 + rnd() * 0.1;
      const r = 26 + (i % 3) * 13 + rnd() * 6;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const w = 5 + rnd() * 4, d = 5 + rnd() * 4, hgt = 3.2 + (i % 4 === 0 ? 3 : 0) + rnd() * 0.6;
      const y = h0(x, z) - 0.3;
      const ry = -a;
      const list = i % 2 ? housesA : housesB;
      list.push({ geo: worldBox(w, hgt, d), matrix: M4s(x, y + hgt / 2, z, ry, 1, 1, 1) });
      // parapet lip on the flat roof
      list.push({ geo: worldBox(w + 0.2, 0.35, d + 0.2), matrix: M4s(x, y + hgt + 0.15, z, ry, 1, 1, 1) });
      // door + windows facing the square
      const fx = -Math.cos(a), fz = -Math.sin(a);
      const dx = x + fx * (Math.min(w, d) / 2 + 0.02), dz = z + fz * (Math.min(w, d) / 2 + 0.02);
      openings.push({ geo: new THREE.PlaneGeometry(1.1, 2.0), matrix: new THREE.Matrix4().compose(new THREE.Vector3(dx, y + 1.1, dz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(fx, fz), 0)), new THREE.Vector3(1, 1, 1)) });
      for (const s of [-1, 1]) {
        const ox = -fz * s * 1.6, oz = fx * s * 1.6;
        openings.push({ geo: new THREE.PlaneGeometry(0.7, 0.6), matrix: new THREE.Matrix4().compose(new THREE.Vector3(dx + ox, y + 2.1, dz + oz), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(fx, fz), 0)), new THREE.Vector3(1, 1, 1)) });
      }
      // roof beams poking out
      for (let k = 0; k < 4; k++) beams.push({ geo: worldBox(0.15, 0.15, d + 0.8), matrix: M4s(x, y + hgt - 0.25, z, ry, 1, 1, 1).multiply(new THREE.Matrix4().makeTranslation(-w / 2 + 0.6 + k * (w - 1.2) / 3, 0, 0)) });
      // collision: axis-aligned approximation of the rotated footprint
      const ext = Math.abs(Math.cos(ry)) * w / 2 + Math.abs(Math.sin(ry)) * d / 2;
      const ezz = Math.abs(Math.sin(ry)) * w / 2 + Math.abs(Math.cos(ry)) * d / 2;
      W.addBox(x, y, z, ext * 1.7, hgt + 0.3, ezz * 1.7, 'building');
      this.houses.push({ x, z, top: y + hgt + 0.3 });
    }
    S.add(mergeInto(housesA, plaster));
    S.add(mergeInto(housesB, plaster2));
    S.add(mergeInto(openings, dark, { cast: false }));
    S.add(mergeInto(beams, wood));
    // square: well, market stalls with awnings
    const well = assemble([[new THREE.CylinderGeometry(1.2, 1.3, 0.9, 20, 1, true), pbr('rock', { scale: 1.5 }), new THREE.Matrix4().makeTranslation(0, 0.45, 0)]]);
    well.position.set(0, h0(0, 0), 0); S.add(well); W.addBox(0, h0(0, 0), 0, 2.4, 0.9, 2.4, 'prop');
    for (let i = 0; i < 5; i++) {
      const a = i * 1.25 + 0.4, r = 13;
      const net = camoNet(3.4, 2.6);
      net.material = new THREE.MeshStandardMaterial({ color: [0x8a3a2a, 0x2a5a6a, 0xa08030, 0x5a3a6a, 0x3a6a3a][i], roughness: 0.9, side: THREE.DoubleSide });
      net.position.set(Math.cos(a) * r, h0(Math.cos(a) * r, Math.sin(a) * r) + 2.2, Math.sin(a) * r);
      net.rotation.y = -a;
      S.add(net);
      const c = crate(1.4, 0.8, 0.9); c.position.set(net.position.x, net.position.y - 2.2, net.position.z); c.rotation.y = -a; S.add(c);
      W.addBox(c.position.x, c.position.y, c.position.z, 1.4, 0.8, 1.4, 'prop');
    }
    // watchtowers
    this.towers = [];
    for (const [x, z] of [[-48, 30], [44, -38]]) {
      const y = h0(x, z);
      const tw = assemble([
        ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => [worldBox(0.2, 8, 0.2), wood, new THREE.Matrix4().makeTranslation(sx * 1.1, 4, sz * 1.1)]),
        [worldBox(3, 0.2, 3), wood, new THREE.Matrix4().makeTranslation(0, 8, 0)],
        [worldBox(3, 1, 0.1), wood, new THREE.Matrix4().makeTranslation(0, 8.6, 1.45)],
        [worldBox(3, 1, 0.1), wood, new THREE.Matrix4().makeTranslation(0, 8.6, -1.45)],
        [worldBox(3.6, 0.15, 3.6), wood, new THREE.Matrix4().makeTranslation(0, 10.2, 0)],
      ]);
      tw.position.set(x, y, z); S.add(tw);
      W.addBox(x, y + 7.9, z, 3, 0.3, 3, 'deck');
      this.towers.push(new THREE.Vector3(x, y + 8.1, z));
    }
    // weapons depots (sandbag rings, tents, Stark crates)
    this.depots = [];
    for (const [x, z] of [[-30, -46], [52, 18], [-12, 56]]) {
      const y = h0(x, z);
      const g = new THREE.Group();
      for (let i = 0; i < 6; i++) { const c = crate(1.3, 0.85, 1.0, i % 2 ? 'stark' : 'green'); c.position.set((i % 3) * 1.4 - 1.4, Math.floor(i / 3) * 0.86, 0); g.add(c); }
      const m = starkMissile(3.0); m.position.set(0, 0.25, 1.6); m.rotation.y = Math.PI / 2; g.add(m);
      for (const [sx, sz, r] of [[0, -2.6, 0], [0, 3.4, 0], [-3.4, 0.4, Math.PI / 2], [3.4, 0.4, Math.PI / 2]]) { const sb = sandbags(5); sb.position.set(sx, 0, sz); sb.rotation.y = r; g.add(sb); }
      const net = camoNet(8, 7); net.position.y = 2.8; g.add(net);
      for (let i = 0; i < 3; i++) { const b = barrel(); b.position.set(2.2, 0, -1.2 + i * 0.7); g.add(b); }
      g.position.set(x, y, z);
      S.add(g);
      W.addBox(x, y, z + 0.4, 4.4, 1.8, 3.2, 'prop');
      this.depots.push({ g, pos: new THREE.Vector3(x, y + 1, z), hp: 160, alive: true });
    }
    // civilians: hostages kneeling in the square + families by the walls
    this.civilians = [];
    for (let i = 0; i < 6; i++) {
      const h = makeCharacter(i % 3 === 2 ? 'villagerF' : 'villager');
      h.position.set(-3 + i * 1.2, h0(-3 + i * 1.2, 7), 7);
      h.heading = Math.PI; h.state = 'bound';
      this.actor(h);
      this.civilians.push(h);
    }
    for (let i = 0; i < 6; i++) {
      const a = i * 1.05 + 0.2, r = 18;
      const h = makeCharacter(i % 2 ? 'villagerF' : 'villager');
      h.position.set(Math.cos(a) * r, h0(Math.cos(a) * r, Math.sin(a) * r), Math.sin(a) * r);
      h.face(new THREE.Vector3(0, 0, 0)); h.state = 'cower';
      this.actor(h);
      this.civilians.push(h);
    }
    this.civiliansAt = true;
    // fires already burning (the raid has started)
    for (const [x, z] of [[20, 30], [-34, -12]]) {
      const p = new THREE.Vector3(x, h0(x, z) + 0.5, z);
      practical(S, p.clone().setY(p.y + 1.5), { color: 0xff7020, intensity: 40, distance: 25, flicker: 0.8 });
      this.loop((dt) => {
        if (Math.random() < dt * 25) this.fx.spawn(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2)), new THREE.Vector3(0, 3 + Math.random() * 2, 0), new THREE.Color(1, 0.45, 0.1), 2, 0.6, 0.96, -2);
        if (Math.random() < dt * 4) this.fx.smoke?.(p.clone().setY(p.y + 2), new THREE.Vector3(0.6, 4, 0), 3, 0.4, 0.05);
      });
    }
  }

  // wake one group of the squad (units start idle); keeps the fight in phases
  _wake(grp) { for (const u of this.squad.units) if (!u.dead && u.grp === grp) { u.state = 'combat'; } }

  _repair(frac) { const p = this.ctl?.player; if (p && !p.dead) p.health = Math.max(p.health, this.ctl.maxHealth * frac); }

  _spawnForces() {
    const S = this.squad, h0 = (x, z) => this.D.heightAt(x, z);
    const unit = (x, z, o = {}) => S.spawn(new THREE.Vector3(x, o.y ?? h0(x, z), z), { accuracy: 0.22, damage: 1.4, hp: 28, range: 90, sight: 120, leash: 25, fleeFromArmor: false, ...o });
    // executioners over the hostages
    this.executioners = [unit(-2, 9.6, { heading: Math.PI, static: true, state: 'idle' }), unit(1, 10, { heading: Math.PI, static: true, state: 'idle' }), unit(3.5, 9.4, { heading: Math.PI, static: true, state: 'idle' })];
    for (const e of this.executioners) e.h.state = 'aim';
    // street fighters
    for (const [x, z] of [[-20, -8], [16, -14], [-8, -24], [22, 12], [-26, 14], [8, 26], [-14, 30], [30, -4], [0, -34], [-36, -28]]) unit(x, z).grp = 'street';
    // rooftop riflemen + tower snipers
    for (const hs of [this.houses[2], this.houses[9], this.houses[15], this.houses[21]]) unit(hs.x, hs.z, { y: hs.top, static: true, accuracy: 0.25 }).grp = 'roof';
    for (const t of this.towers) unit(t.x, t.z, { y: t.y, static: true, accuracy: 0.3, damage: 2, range: 160 }).grp = 'roof';
    for (const c of S.cover) void c;
    // cover points: house corners
    for (const hs of this.houses) for (const s of [-1, 1]) S.addCover(hs.x + s * 3.5, 0, hs.z + s * 3.5);
  }

  _spawnVehicles() {
    const T = this.ctl.targets, h0 = (x, z) => this.D.heightAt(x, z);
    this.vehicles = [];
    const add = (mesh, x, z, ry, hp, kind) => {
      mesh.position.set(x, h0(x, z), z); mesh.rotation.y = ry;
      this.add(mesh);
      const box = this.world.addBox(x, mesh.position.y, z, kind === 'tank' ? 4 : 3, 2.2, kind === 'tank' ? 6.5 : 5.4, 'car');
      const v = { mesh, kind, hp, maxHp: hp, alive: true, box, fireT: 3 + Math.random() * 3, pos: mesh.position, center: mesh.position.clone().setY(mesh.position.y + 1.4) };
      v.t = T.add({ position: v.center, radius: kind === 'tank' ? 3.2 : 2.6, label: kind === 'tank' ? 'TANK' : 'TECHNICAL', onDamage: (amt) => this._hitVehicle(v, amt) });
      this.vehicles.push(v);
      return v;
    };
    add(technical(), -40, -10, 1.2, 140, 'tech');
    add(technical(), 34, 36, -2.2, 140, 'tech');
    add(technical(), 10, -52, 0.3, 140, 'tech');
    this.tankV = add(tank(), 70, -20, -1.4, 420, 'tank');
  }

  _hitVehicle(v, amt) {
    if (!v.alive) return;
    v.hp -= amt;
    if (Math.random() < 0.4) this.fx.sparks(v.center.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random(), (Math.random() - 0.5) * 2)), new THREE.Color(1, 0.7, 0.3));
    if (v.hp <= 0) {
      v.alive = false; v.t.alive = false;
      this.fx.explosion(v.center.clone(), v.kind === 'tank' ? 3 : 2, true);
      this.audio.explosion(true, v.center);
      this.squad.explosion(v.center, 8, 100);
      v.mesh.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.25); } });
      v.mesh.rotation.z = 0.12;
      if (v.mesh.userData.turret) v.mesh.userData.turret.rotation.z = 0.5;
      this.loop((dt) => { if (Math.random() < dt * 5) this.fx.smoke?.(v.center.clone(), new THREE.Vector3(0.4, 3, 0), 2.4, 0.4, 0.05); });
    }
  }

  _vehicleAI(dt) {
    const p = this.ctl.position;
    for (const v of this.vehicles || []) {
      if (!v.alive) continue;
      const gun = v.mesh.userData.gun || v.mesh.userData.turret;
      const to = p.clone().sub(v.center);
      const dist = to.length();
      if (gun) {
        const local = v.mesh.worldToLocal(p.clone());
        gun.rotation.y = Math.atan2(-local.x, -local.z);
      }
      if (dist > 220 || !this.vehiclesHot) continue;
      v.fireT -= dt;
      if (v.fireT > 0) continue;
      if (v.kind === 'tank') {
        v.fireT = 5.5;
        // lobbed shell with travel time: keep moving to dodge it
        const target = p.clone().addScaledVector(this.ctl.velocity, dist / 70);
        const shell = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
        shell.position.copy(v.center).setY(v.center.y + 1.2);
        this.add(shell);
        const vel = target.sub(shell.position).normalize().multiplyScalar(70);
        this.sfx.gunshot(shell.position, { heavy: true });
        this.fx.flash?.(shell.position, 0xffa040, 3, 0.1);
        let life = 5;
        this.sched.every((ddt) => {
          life -= ddt;
          shell.position.addScaledVector(vel, ddt);
          this.fx.smoke?.(shell.position.clone(), new THREE.Vector3(), 0.6, 0.25, 0.3);
          const hitP = shell.position.distanceTo(this.ctl.position) < 4;
          if (hitP || life <= 0 || shell.position.y < this.world.groundHeight(shell.position.x, shell.position.z) || this.world.pointInSolid(shell.position)) {
            this.scene.remove(shell);
            this.fx.explosion(shell.position.clone(), 1.6);
            this.audio.explosion(false, shell.position);
            const d = shell.position.distanceTo(this.ctl.position);
            if (d < 6) this.ctl.takeDamage(18 * (1 - d / 6));
            return true;
          }
          return false;
        }).catch(() => {});
      } else {
        v.fireT = 0.12;
        v.burst = (v.burst ?? 8) - 1;
        if (v.burst <= 0) { v.burst = 6 + Math.floor(Math.random() * 5); v.fireT = 3 + Math.random() * 1.5; }
        const muzzle = gun.getWorldPosition(new THREE.Vector3()).setY(v.center.y + 1.2);
        const hit = Math.random() < 0.11 && this.world.los(muzzle, p.clone().setY(p.y + 1.2));
        if (hit) this.ctl.takeDamage(2.2);
        this.squad._tracer(muzzle, p.clone().add(new THREE.Vector3((Math.random() - 0.5) * (hit ? 0.5 : 5), 1 + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * (hit ? 0.5 : 5))));
        this.sfx.gunshot(muzzle, { heavy: true, dist: dist / 30 });
      }
    }
  }

  _civDies(c, why) {
    if (!c.alive) return;
    c.kill(1);
    this.civDead++;
    this.ui.toast(`CIVILIAN CASUALTY ${this.civDead}/3`);
    this.bark('jarvis', why === 'explosion' ? 'Sir — civilian casualty. Your ordnance.' : 'They\'re executing the hostages, sir!', { priority: true });
    if (this.civDead >= 3) this.fail('Too many civilians died. Take the executioners out fast, and use precise repulsor shots — not missiles — near people.');
  }

  tick(dt) {
    this.wind.set(0.1, 500);
    if (this.forces) this.squad.update(dt, this.ctl);
    // armor regen out of fire: +6%/s up to 60% after 4 s without damage
    const pl = this.ctl?.player;
    if (pl && !pl.dead) {
      const mx = this.ctl.maxHealth;
      if (this._hpPrev !== undefined && pl.health < this._hpPrev - 0.01) this._hitAt = this.time;
      if (this.time - (this._hitAt ?? -99) > 4 && pl.health < mx * 0.6) pl.health = Math.min(mx * 0.6, pl.health + mx * 0.06 * dt);
      this._hpPrev = pl.health;
    }
    this._vehicleAI(dt);
    // depots as targets
    if (this.depotTargets) for (const d of this.depots) void d;
    // fleeing civilians once freed
    if (this.freed) for (const c of this.civilians) {
      if (!c.alive || c.safe) continue;
      const away = c.position.clone().setY(0).normalize();
      if (away.lengthSq() < 0.01) away.set(1, 0, 0);
      c.state = 'panic';
      c.speed = 4;
      c.heading = Math.atan2(-away.x, -away.z);
      c.position.addScaledVector(away, dt * 4);
      this.world.pushOut(c.position, 0.3, 1.8);
      c.position.y = this.world.groundHeight(c.position.x, c.position.z);
      if (c.position.length() > 70) { c.safe = true; c.root.visible = false; }
    }
  }

  async run(cp) {
    const ci = this.cpIndex(cp);
    const ctl = this.ctl;
    this.player = ctl;
    this._spawnForces();
    this._spawnVehicles();
    this.forces = true;
    if (ci === 0) {
      // The approach flies toward decreasing Z; yaw 0 faces the village and
      // keeps the camera behind the suit during the opening shot.
      ctl.place(new THREE.Vector3(-120, 160, 520), 0);
      ctl.player.grounded = false;
      ctl.player.velocity.set(0, 0, -60);
      await this.cutscene(async () => {
        this.ui.setFade(1);
        this.music.play('heroic');
        const p = ctl.position;
        this.cine.follow(() => ctl.position, new THREE.Vector3(14, 4, 22), new THREE.Vector3(0, 1, -8), 3);
        this.fadeIn(1.2);
        await this.tween(4, (t) => { ctl.player.group.position.z = 520 - t * 220; ctl.player.group.position.y = 160 - t * 40; void p; });
        await this.say([
          { who: 'jarvis', text: 'Approaching the village, sir. I count at least twenty hostiles, three technicals and an armored vehicle.' },
        ]);
      });
      this.story.setWantsLock(true);
      this.music.play('action');
      this.objective('Scan the village for threats — hold Q while looking at it');
      this.ui.toast('HOLD Q TO SCAN');
      let scan = 0;
      this.onKey = (code) => code === 'KeyQ';   // Q is the scan key here
      ctl.weaponsEnabled = false;               // ...so it must not fire ability slot 2 while held
      await this.every((dt) => {
        const look = new THREE.Vector3(); this.camera.getWorldDirection(look);
        const to = new THREE.Vector3(0, 0, 0).sub(this.camera.position).normalize();
        if (this.input.down('KeyQ') && look.dot(to) > 0.9 && ctl.position.length() < 420) scan += dt; else scan = Math.max(0, scan - dt * 0.5);
        this.ui.meter('scan', 'THREAT SCAN', scan / 1.8, '#6fe3ff');
        return scan >= 1.8;
      });
      this.onKey = null;
      ctl.weaponsEnabled = true;
      this.ui.meter('scan', '', null);
      this.objectiveDone();
      this.bark('jarvis', 'Targets painted. Three gunmen are holding the hostages at the well.', { priority: true });
      for (const e of this.executioners) e.mk = this.marker(e.chest, 'EXECUTIONER', 'enemy');
      // ---- hostages ----
      this.objective('Save the hostages — take out the executioners', '0/3');
      let killTimer = 0;
      this._wake('street');
      for (const e of this.executioners) { e.state = 'combat'; e.h.state = 'aim'; }
      await this.every((dt) => {
        const left = this.executioners.filter((e) => !e.dead);
        this.executioners.forEach((e) => { if (e.dead && e.mk) { e.mk.remove(); e.mk = null; } });
        this.objectiveCount(`${3 - left.length}/3`);
        if (ctl.position.length() < 160) killTimer += dt;
        if (killTimer > 14 && left.length) {
          killTimer = 0;
          const victim = this.civilians.find((c) => c.alive && c.state === 'bound');
          if (victim) { this.sfx.gunshot(victim.position); this._civDies(victim, 'execution'); }
        }
        this.ui.meter('exec', 'EXECUTION IN', 1 - killTimer / 14, '#ff5340', `${Math.ceil(14 - killTimer)} s`);
        return left.length === 0;
      });
      this.ui.meter('exec', '', null);
      this.objectiveDone();
      this.freed = true;
      this._repair(0.7);
      this.checkpoint('depots');
    } else {
      // checkpoint: hostages already freed, executioners down
      for (const e of this.executioners) this.squad.kill(e);
      for (const c of this.civilians) { c.safe = true; c.root.visible = false; }
      this.freed = true;
      ctl.place(new THREE.Vector3(0, 40, 90), 0);
      ctl.player.grounded = false;
      this.story.setWantsLock(true);
      this.ui.setFade(1); this.fadeIn(1);
      this._repair(0.7);
      this._wake('street');
      this.music.play('action');
    }
    this._wake('roof');

    // ---- depots ----
    this.objective('Destroy the weapons depots', '0/3');
    for (const d of this.depots) {
      d.mk = this.marker(d.pos.clone().setY(d.pos.y + 3), 'DEPOT', 'enemy');
      d.t = ctl.targets.add({
        position: d.pos, radius: 3, label: 'DEPOT',
        onDamage: (amt, hp, e, splash) => {
          d.hp -= amt * (splash ? 1.5 : 1);
          if (d.hp <= 0 && d.alive) {
            d.alive = false; e.alive = false; d.mk.remove();
            this.fx.explosion(d.pos.clone().setY(d.pos.y + 1), 4, true);
            this.audio.explosion(true, d.pos);
            this.squad.explosion(d.pos, 12, 120);
            d.g.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.2); } });
            this.loop((dt) => { if (Math.random() < dt * 6) this.fx.smoke?.(d.pos.clone().setY(d.pos.y + 2), new THREE.Vector3(0.5, 4, 0), 3.5, 0.45, 0.05); if (Math.random() < dt * 12) this.fx.spawn(d.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, 0.5, (Math.random() - 0.5) * 2)), new THREE.Vector3(0, 4, 0), new THREE.Color(1, 0.5, 0.1), 2.4, 0.6, 0.95, -2); });
          }
        },
      });
    }
    await this.until(() => {
      const n = this.depots.filter((d) => !d.alive).length;
      this.objectiveCount(`${n}/3`);
      return n >= 3;
    });
    this.objectiveDone();
    this._repair(0.7);
    // ---- vehicles ----
    this.vehiclesHot = true;
    this.objective('Neutralize the enemy vehicles', '0/4');
    for (const v of this.vehicles) if (v.alive) v.mk = this.marker(v.center, v.kind === 'tank' ? 'TANK' : 'TECHNICAL', 'enemy');
    this.bark('jarvis', 'The tank is tracking you, sir. Its shells are slow — keep moving.', { priority: true });
    await this.until(() => {
      const n = this.vehicles.filter((v) => !v.alive).length;
      this.vehicles.forEach((v) => { if (!v.alive && v.mk) { v.mk.remove(); v.mk = null; } });
      this.objectiveCount(`${n}/4`);
      return n >= 4;
    });
    this.objectiveDone();
    // ---- mop-up ----
    this.objective('Eliminate the remaining fighters');
    await this.until(() => {
      const n = this.squad.aliveCount();
      this.objectiveCount(`${n} LEFT`);
      return n <= 2;
    });
    for (const u of this.squad.units) if (!u.dead) { u.h.state = 'handsUp'; u.state = 'idle'; u.static = true; u.h.dropRifle(); if (u.tgt) u.tgt.alive = false; }
    this.objectiveDone();
    // ---- outro ----
    ctl.enabled = false;
    await this.cutscene(async () => {
      this.music.play('somber');
      ctl.place(new THREE.Vector3(2, this.D.heightAt(2, 4), 4), Math.PI);
      const v = makeCharacter('villager', { look: 'elder' });
      v.position.set(2, this.D.heightAt(2, -1), -1); v.face(ctl.position); this.actor(v, 'villager');
      const c = ctl.position;
      this.cine.cut(c.clone().add(new THREE.Vector3(-3, 1.6, -4)), c.clone().setY(c.y + 1.6), 38);
      await this.say([
        { who: 'villager', text: 'You... who are you?' },
        () => this.cine.cut(v.headWorld(new THREE.Vector3()).add(new THREE.Vector3(1.2, 0.2, 1.4)), v.headWorld(new THREE.Vector3()), 35),
        { who: 'villager', text: 'There was a doctor from this village. Yinsen. They took him away, a long time ago.' },
        { who: 'tony', text: 'I knew him. He saved my life. This one\'s for him.' },
        { who: 'jarvis', text: 'Sir, two fighter jets are inbound from the air base. I suggest we not be here.' },
      ]);
      await this.fadeOut(1.5);
    });
  }
}
void crate;

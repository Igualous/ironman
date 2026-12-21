import * as THREE from 'three';
import { Mission } from '../mission.js';
import { Ch2Suit } from './suitctl.js';
import { ArcRenderer, Breakables, Shots } from './kit.js';
import { DroneFleet } from './drones.js';
import { buildExpo } from './sets/expo.js';
import { SUITS } from '../../suits.js';
import './cast.js';

// ---------------------------------------------------------------------------
// Shared base for the Expo missions (M5 attack, M6 battle, M7 boss):
// builds the set, registers the destructible dressing (light towers topple,
// kiosks burst, pavilion LED bands short out), the suit + drone fleet, and
// civilian targeting (raider drones shoot at panicking crowds).
// ---------------------------------------------------------------------------
export const MK6 = () => SUITS.find((s) => s.id === 'mk6');

export class ExpoMission extends Mission {
  constructor(story, def) {
    super(story, def);
    this.tickers = [];
    this.civHits = 0;
  }

  async buildExpo(opts = {}) {
    const q = this.story.quality.p;
    this.arcs = new ArcRenderer(this.scene);
    this.props = new Breakables(this);
    this.shots = new Shots(this, { arcs: this.arcs, cap: 220 });
    const cap = q.peds > 400 ? 1100 : q.peds > 250 ? 800 : 480;
    this.H = buildExpo(this, { crowdCap: cap, ...opts });
    await this.yield();
    this._breakables();
    this.timeLabel = '21:40';
    this.weatherLabel = 'CLEAR · 17°C';
  }

  _breakables() {
    const H = this.H;
    H.towers.forEach((t) => {
      this.props.add({ center: t.pos.clone().setY(10), r: 2.2, hp: 220, kind: 'tower', onBreak: (at) => this.topple(t, at) });
    });
    H.kioskObjs.forEach((k) => {
      this.props.add({ center: k.pos.clone().setY(1.5), r: 2.4, hp: 90, kind: 'kiosk', onBreak: () => {
        this.world.remove(k.box);
        this.fx.explosion(k.pos.clone().setY(1.5), 1.2, false); this.audio.explosion(false, k.pos);
        k.grp.children[0].scale.set(1, 0.35, 1); k.grp.children[0].position.y = 0.5; k.grp.children[1].visible = false;
        this.crowd?.panic(k.pos, 20, H.exits);
        let t = 0; const p = k.pos.clone().setY(1);
        this.sched.every((dt) => { t += dt; if (Math.random() < dt * 8) this.fx.smoke(p.clone(), new THREE.Vector3(0, 3, 0), 1.4, 0.3, 0.06); if (Math.random() < dt * 10) this.fx.spawn(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2)), new THREE.Vector3(0, 3, 0), new THREE.Color(1, 0.5, 0.15), 2.2, 0.6); return t > 30; }).catch(() => {});
      } });
    });
  }

  // a light tower falls away from the hit, crushing what is under it
  topple(t, at) {
    this.world.remove(t.box);
    const dir = at ? new THREE.Vector3().subVectors(t.pos, at).setY(0).normalize() : new THREE.Vector3(1, 0, 0);
    if (dir.lengthSq() < 0.1) dir.set(1, 0, 0);
    const axis = new THREE.Vector3(dir.z, 0, -dir.x);
    const q0 = t.obj.quaternion.clone();
    let a = 0, w = 0.2, done = false;
    this.fx.sparks(t.pos.clone().setY(1), new THREE.Color(1, 0.8, 0.4));
    this.sfx.thud(t.pos, 1.5);
    this.tickers.push((dt) => {
      w += dt * 2.2; a = Math.min(Math.PI / 2, a + w * dt);
      t.obj.quaternion.copy(q0).premultiply(new THREE.Quaternion().setFromAxisAngle(axis, a));
      if (a >= Math.PI / 2 && !done) {
        done = true;
        const tip = t.pos.clone().addScaledVector(dir, t.h * 0.7);
        this.fx.dust?.(tip, 3); this.cine.shake?.(0.5); this.sfx.thud(tip, 3); this.audio.explosion(false, tip);
        this.ctl?.targets.splash(tip, 9, 200);
        this.props.blast(tip, 6, 200);
        this.crowd?.knock(tip, 6);
        this.crowd?.panic(tip, 35, this.H.exits);
        if (this.ctl && this.ctl.position.distanceTo(tip) < 7) this.ctl.takeDamage(12, tip);
        return true;
      }
      return false;
    });
  }

  makeSuit(pos, yaw = 0, { suit = MK6(), healthMul = 2.4, animate = false } = {}) {
    const ctl = new Ch2Suit(this, suit, { healthMul });
    ctl.place(pos, yaw);
    ctl.onDeath = () => this.fail(this.deathHint || 'The suit went down over the Expo. Keep moving, use the pavilions as cover, and dodge heavy fire.');
    this.ctl = ctl; this.player = ctl;
    const F = this.fleet = new DroneFleet(this, { targets: ctl.targets, shots: this.shots, arcs: this.arcs });
    F.cover = this.H.cover;
    F.warm(['trooper', 'aerial', 'heavy']);
    F.dmgMul = 0.75;
    // raiders shoot into crowds when the suit is far
    const crowd = this.crowd;
    F.civ = () => {
      const out = [];
      if (!crowd) return out;
      for (let i = 0; i < crowd.agents.length; i += 23) {
        const a = crowd.agents[i];
        if (a.alive && a.mode !== 6) out.push({ pos: a.pos, onHit: (p) => { if (Math.random() < 0.25) { crowd.knock(p, 1.5); this.civHits++; } crowd.panic(p, 16, this.H.exits); } });
      }
      return out;
    };
    if (animate) this.animateSuit = true;
    return ctl;
  }

  // drones arriving from the night sky over the Expo
  dropTroopers(n, center, r = 30, { flank = 0.3, raid = 0.3 } = {}) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, rr = r * (0.5 + Math.random() * 0.5);
      const p = center.clone().add(new THREE.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr));
      if (this.world.pointInSolid(p.clone().setY(1))) p.x += 30 * Math.sign(p.x || 1);
      p.y = this.world.supportHeight(p.x, p.z, 200);
      const d = this.fleet.spawn('trooper', p, { drop: true, heading: a });
      if (d) { d.role = Math.random() < flank ? 'flank' : Math.random() < raid ? 'raider' : 'assault'; out.push(d); }
    }
    return out;
  }
  flyIn(n, center, { raid = 0.3, alt = 30 } = {}) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const p = center.clone().add(new THREE.Vector3(Math.cos(a) * 220, 70 + Math.random() * 40, Math.sin(a) * 220));
      const d = this.fleet.spawn('aerial', p, { enter: true, enterTo: center.clone().add(new THREE.Vector3(Math.cos(a) * 35, alt + Math.random() * 15, Math.sin(a) * 35)) });
      if (d) { if (Math.random() < raid) d.role = 'raider'; out.push(d); }
    }
    return out;
  }
  dropHeavy(p) {
    p = p.clone(); p.y = this.world.supportHeight(p.x, p.z, 200);
    return this.fleet.spawn('heavy', p, { drop: true, heading: Math.random() * 6 });
  }

  // LED bands of the whole Expo go dark/red as the attack spreads (0..1)
  setDamage(k) {
    for (const m of this.H.ledMats) {
      m.userData.base ??= m.emissiveIntensity;
      m.emissiveIntensity = m.userData.base * (1 - k * 0.75);
    }
  }

  tick(dt) {
    for (let i = this.tickers.length - 1; i >= 0; i--) if (this.tickers[i](dt)) this.tickers.splice(i, 1);
    if (this.fleet && this.ctl) this.fleet.update(dt, this.ctl);
    this.missionTick?.(dt);
    this.shots.update(dt, this.player);
    this.arcs.update(dt, this.camera);
  }

  dispose() {
    this.fleet?.dispose();
    this.crowd?.dispose();
    this.arcs?.dispose();
    super.dispose();
  }
}

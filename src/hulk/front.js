import * as THREE from 'three';
import { Hulk } from './hulk.js';
import { HulkVFX } from './vfx.js';
import { lodData, HULK_SCALE as HS } from './model.js';
import { hsfx } from './sfx.js';
import { audio } from '../audio.js';

// ---------------------------------------------------------------------------
// "HULK" front of the Free Roam Leviathan event. Owned by Invasion (index.js)
// through four hooks (construct / start / stop / update); everything else
// lives here:
//   * schedule + short cinematic entrance (rumble, leap, heavy landing, roar)
//     that borrows the camera for a few seconds and hands it back,
//   * low-altitude Chitauri "raid" groups that hover by facades, over
//     avenues / crossings and on roofs, shooting at buildings and people
//     (they are regular swarm units steered through the existing 'roof' role),
//   * target priority for the Hulk (raids on civilians first, soldiers that
//     shot him, groups near the player), soldiers shooting at / dodging /
//     fleeing from him, shots that hit him,
//   * discreet indicators (target chevron, ally chevron when far) and the
//     ally's reactions to Iron Man.
// Debug / tests: `?hulk` in the URL brings him in ~8 s after the event starts;
// G.enemies.invasion.hulk.summon() forces the entrance now.
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const R = (a, b) => a + Math.random() * (b - a);
const near = [];

const LINES = {
  rumble: ['Sir, I am reading heavy impacts across the rooftops. Something big is moving toward the Chitauri.', 'Seismic spikes, sir. Short and very heavy. Something is jumping between buildings.'],
  arrive: ['Big, green and very angry, sir. I believe he is on our side.', 'That would be Doctor Banner. Or rather, the other guy.'],
  assist: ['He is clearing that block, sir.', 'Your large friend just flattened a squad.'],
};

export class HulkFront {
  constructor(inv) {
    this.inv = inv;
    this.vfx = null;
    this.hulk = null;
    this.raids = [];
    this.state = 'off';
    this.cine = null;
    this.debug = typeof location !== 'undefined' && new URLSearchParams(location.search).has('hulk');
    this.shotT = 0;
    this.lineT = 0;
    this.stats = { raids: 0, raidShots: 0, raidCraters: 0, shotsOnHulk: 0 };
  }

  get havoc() { return this.inv.havoc || null; }
  get player() { return this.inv.enemies.player; }
  get active() { return !!this.hulk && this.state !== 'off'; }

  // ---------------------------------------------------------- lifecycle
  onInvasionStart() {
    this.stop();
    lodData();                         // build the meshes in the background now
    this.state = 'waiting';
    this.waitT = this.debug ? 8 : R(38, 48);
  }

  summon() {
    if (this.state === 'off') this.state = 'waiting';
    if (this.state === 'waiting') this.waitT = 0;
  }

  stop() {
    if (this.hulk) { this.hulk.dispose(); this.hulk = null; }
    if (this.vfx) { this.vfx.dispose(); this.vfx = null; }
    for (const r of this.raids) this._dissolve(r);
    this.raids.length = 0;
    if (this.pinned) { for (const u of this.pinned.keys()) u.hulkPin = false; this.pinned.clear(); }
    this.state = 'off';
    this.ent = null;
    this.cine = null;
    this.loading = null;
  }

  async _spawn() {
    if (!this.vfx) this.vfx = new HulkVFX(this.inv.scene, this.inv.fx);
    const h = new Hulk(this);
    await h.load();
    if (this.state === 'off') { h.dispose(); return null; }
    this.hulk = h;
    return h;
  }

  // -------------------------------------------------------------- raids
  _raidPoint(around, radius) {
    const W = this.inv.world;
    W.solid.near(around.x - radius, around.z - radius, around.x + radius, around.z + radius, near);
    const tall = near.filter((c) => c.tag === 'building' && c.max.y > 18 && c.max.x - c.min.x > 8);
    const planner = this.hulk?.planner;
    for (let tries = 0; tries < 12; tries++) {
      const kind = Math.random();
      let p;
      if (tall.length && kind < 0.55) {
        // in front of a facade, low enough for a leap
        const c = tall[Math.floor(Math.random() * tall.length)];
        const ax = Math.random() < 0.5;
        const s = Math.random() < 0.5 ? -1 : 1;
        const y = R(6, Math.min(20, c.max.y - 4));
        p = ax ? new THREE.Vector3(s > 0 ? c.max.x + 13 : c.min.x - 13, y, R(c.min.z, c.max.z))
          : new THREE.Vector3(R(c.min.x, c.max.x), y, s > 0 ? c.max.z + 13 : c.min.z - 13);
        p.wall = c;
        p.normal = ax ? new THREE.Vector3(s, 0, 0) : new THREE.Vector3(0, 0, s);
      } else if (tall.length && kind < 0.75) {
        const mid = tall.filter((c) => c.max.y < 75);
        if (!mid.length) continue;
        const c = mid[Math.floor(Math.random() * mid.length)];
        p = new THREE.Vector3((c.min.x + c.max.x) / 2, c.max.y + R(2, 6), (c.min.z + c.max.z) / 2);
      } else {
        // over an avenue / crossing
        const L = W.layout;
        const ns = L.ns.filter((r) => Math.abs(r.pos - around.x) < radius);
        const ew = L.ew.filter((r) => Math.abs(r.pos - around.z) < radius);
        if (!ns.length || !ew.length) continue;
        p = new THREE.Vector3(ns[Math.floor(Math.random() * ns.length)].pos, R(8, 17), ew[Math.floor(Math.random() * ew.length)].pos);
        p.y = W.groundHeight(p.x, p.z) + R(3, 9);
        p.street = true;
      }
      if (W.pointInSolid(p) || W.isWater(p.x, p.z)) continue;
      if (planner && !planner.inBounds(p.x, p.z)) continue;
      return p;
    }
    return null;
  }

  createRaid(around, n = 6, radius = 220) {
    const inv = this.inv;
    const point = this._raidPoint(around, radius);
    if (!point) return null;
    const raid = { point, units: [], t: 0, fireT: 1, craterT: R(4, 7), craters: 0, attacking: true, diveT: R(2, 5), dive: 0 };
    // pull soldiers that are idle far from the player, then launch fresh ones
    const pl = this.player.position;
    for (const u of inv.swarm.units) {
      if (raid.units.length >= n) break;
      if (!u.alive || u.state !== 'ai' || u.hulkRaid || u.role === 'escort') continue;
      if (u.position.distanceTo(pl) < 160 || u.position.distanceTo(point) > 700) continue;
      raid.units.push(u);
    }
    const lev = inv.lev;
    while (raid.units.length < n && lev && !lev.dead && lev.bays?.length) {
      const b = lev.bays[Math.floor(Math.random() * lev.bays.length)];
      const pos = lev.bayWorld(b, _v1, _v2);
      const vel = _v3.copy(point).sub(pos).normalize().multiplyScalar(30);
      const u = inv.swarm.spawn(pos, vel, 'roof');
      if (!u) break;
      raid.units.push(u);
    }
    if (!raid.units.length) return null;
    for (const u of raid.units) {
      u.role = 'roof';
      u.hulkRaid = raid;
      u.roof = point.clone().add(_v1.set(R(-12, 12), R(-3, 4), R(-12, 12)));
      if (point.wall) u.roof.addScaledVector(point.normal, Math.abs(R(0, 6)));
      u.roof.y = Math.max(u.roof.y, inv.world.groundHeight(u.roof.x, u.roof.z) + 6);
    }
    this.raids.push(raid);
    this.stats.raids++;
    return raid;
  }

  // hold a soldier low for a while (keeps it out of the dogfight steering)
  pin(u, goal, secs) {
    u.role = 'roof'; u.roof = goal; u.hulkPin = true;
    (this.pinned ||= new Map()).set(u, secs);
  }

  _updatePins(dt) {
    if (!this.pinned) return;
    for (const [u, t] of this.pinned) {
      const left = t - dt;
      if (left > 0 && u.alive) { this.pinned.set(u, left); continue; }
      this.pinned.delete(u);
      u.hulkPin = false;
      if (u.alive && u.hulkRaid && u.raidHome) u.roof = u.raidHome;
      else if (u.alive && u.hulkAssault) { u.hulkAssault = false; u.role = 'hunter'; u.roof = null; }
    }
  }

  // a strafing run: the raid drops to street / roof level (cars, people,
  // the facade's base) for a few seconds, then climbs back to its post
  _dive(r) {
    const W = this.inv.world, P = r.point;
    const h = this.hulk;
    let c = P.wall ? P.clone().addScaledVector(P.normal, R(4, 12)) : P.clone();
    // drift the run toward the Hulk when he is around: that is the bait
    if (h && h.mode !== 'hidden' && c.distanceTo(h.pos) < 220) c.lerp(h.pos, R(0.2, 0.5));
    for (const u of r.units) {
      if (!u.alive || u.state !== 'ai') continue;
      const g = c.clone().add(_v1.set(R(-14, 14), 0, R(-14, 14)));
      if (W.pointInSolid(_v2.set(g.x, W.groundHeight(g.x, g.z) + 4, g.z))) g.set(c.x, 0, c.z);
      g.y = W.supportHeight ? W.supportHeight(g.x, g.z, P.y + 2, 0.5) : W.groundHeight(g.x, g.z);
      g.y += R(-3, 3);                  // the hover adds ~6 m: this is a 3-9 m pass
      u.raidHome = u.raidHome || (u.roof ? u.roof.clone() : P.clone());
      this.pin(u, g, r.dive);
    }
  }

  _dissolve(r) {
    for (const u of r.units) if (u.hulkRaid === r) { u.hulkRaid = null; if (u.alive && u.role === 'roof') { u.role = 'hunter'; u.roof = null; } }
    r.units.length = 0;
  }

  _updateRaids(dt) {
    const inv = this.inv;
    for (let i = this.raids.length - 1; i >= 0; i--) {
      const r = this.raids[i];
      r.t += dt;
      r.units = r.units.filter((u) => u.alive && u.hulkRaid === r);
      if (r.units.length < 2 || r.t > 120) { this._dissolve(r); this.raids.splice(i, 1); continue; }
      // strafing runs down to his level, more often while he is close
      r.diveT -= dt;
      if (r.diveT <= 0) {
        const hn = this.hulk && this.hulk.mode !== 'hidden' && r.point.distanceTo(this.hulk.pos) < 260;
        r.dive = R(5, 8);
        r.diveT = r.dive + (hn ? R(3, 6) : R(8, 14));
        this._dive(r);
      }
      // the raid shoots at the facade / the street under it
      r.fireT -= dt;
      const pl = this.player.position;
      const close = r.point.distanceTo(pl) < 700 || (this.hulk && r.point.distanceTo(this.hulk.pos) < 500);
      if (r.fireT <= 0 && close) {
        r.fireT = R(0.5, 1.3);
        const u = r.units[Math.floor(Math.random() * r.units.length)];
        if (u.state === 'ai') {
          const tgt = r.point.wall
            ? _v1.copy(r.point).addScaledVector(r.point.normal, -13).add(_v2.set(R(-6, 6), R(-6, 6), R(-6, 6)))
            : _v1.set(u.position.x + R(-14, 14), inv.world.groundHeight(u.position.x, u.position.z), u.position.z + R(-14, 14));
          const dir = _v2.copy(tgt).sub(u.position).normalize();
          inv.enemies.fireShot(_v3.copy(u.position).addScaledVector(dir, 2.5).setY(u.position.y + 1.4), dir, 150, 2);
          this.stats.raidShots++;
          if (!r.point.wall) { this.havoc?.crowd?.addDanger?.(tgt, 45, 5); }
        }
      }
      // ...and every few seconds blows a chunk out of it (capped per raid)
      r.craterT -= dt;
      if (r.craterT <= 0 && close && r.point.wall && r.craters < 4) {
        r.craterT = R(6, 11);
        r.craters++;
        const p = _v1.copy(r.point).addScaledVector(r.point.normal, -13).add(_v2.set(R(-5, 5), R(-4, 4), R(-5, 5)));
        // snap onto the wall plane
        const c = r.point.wall;
        if (r.point.normal.x) p.x = r.point.normal.x > 0 ? c.max.x : c.min.x; else p.z = r.point.normal.z > 0 ? c.max.z : c.min.z;
        p.y = THREE.MathUtils.clamp(p.y, 3, c.max.y - 2);
        inv.damage.impact(p.clone(), r.point.normal, c, R(1.6, 2.6));
        this.stats.raidCraters++;
        this.havoc?.crowd?.addDanger?.(_v2.set(p.x, 0, p.z), 70, 6);
      }
    }
    // keep a couple of raids going while the Hulk fights
    this.raidT = (this.raidT || 0) - dt;
    if (this.hulk && this.state === 'fight' && this.raidT <= 0) {
      this.raidT = R(6, 10);
      if (this.raids.length < 3) {
        const pl = this.player.position, h = this.hulk.pos;
        const around = Math.random() < 0.6 ? _v1.copy(h).lerp(pl, 0.4) : pl;
        this.createRaid(around, Math.floor(R(4, 8)), 240);
      }
    }
  }

  // ---------------------------------------------------- Hulk's choices
  pickTarget(h) {
    const W = this.inv.world;
    const pl = this.player;
    let best = null, bs = -Infinity;
    for (const u of this.inv.swarm.units) {
      if (!u.alive || (u.state !== 'ai' && u.state !== 'launch')) continue;
      const d = u.position.distanceTo(h.pos);
      if (d > 320) continue;
      const above = u.position.y - W.supportHeight(u.position.x, u.position.z, u.position.y);
      let s = 100 - d * 0.25;
      if (u.hulkRaid) s += 45;                                      // attacking the city / people
      if (h.aggro === u) s += 40;                                   // shot at him
      if (pl && u.position.distanceTo(pl.position) < 90) s += 15;   // fight next to Iron Man
      if (above < 30) s += 10;
      if (above > 45 || u.position.y - h.pos.y > 55) s -= 200;      // out of reach
      if (u === h.target) s += 25;
      // already in arm's reach on his level: a melee blow beats another leap
      const dy = u.position.y - h.pos.y - 2.6 * HS;
      if (h.grounded && Math.hypot(u.position.x - h.pos.x, u.position.z - h.pos.z) < 8 * HS && Math.abs(dy) < 5 * HS) s += 70;
      if (s > bs) { bs = s; best = u; }
    }
    if (!best || bs < -50) return null;
    const center = new THREE.Vector3();
    let count = 0;
    for (const u of this.inv.swarm.units) {
      if (!u.alive || u.state !== 'ai') continue;
      if (u.position.distanceTo(best.position) < 22) { center.add(u.position); count++; }
    }
    if (count) center.divideScalar(count); else center.copy(best.position);
    return { unit: best, count, center };
  }

  idleGoal(h) {
    if (this.state === 'leaving') {
      const b = h.planner.getBounds();
      const pl = this.player.position;
      return new THREE.Vector3(pl.x > (b.x0 + b.x1) / 2 ? b.x0 + 40 : b.x1 - 40, 0, pl.z > (b.z0 + b.z1) / 2 ? b.z0 + 40 : b.z1 - 40);
    }
    const pl = this.player.position;
    if (h.pos.distanceTo(pl) > 200) return pl.clone();
    if (this.raids.length) return this.raids[0].point.clone();
    return null;
  }

  throwTarget(h, hand, held) {
    const f = h.fwd(_v1).clone();
    let best = null, bs = -Infinity;
    for (const u of this.inv.swarm.units) {
      if (u === held || !u.alive || u.state !== 'ai') continue;
      const d = _v2.copy(u.position).sub(hand);
      const dist = d.length();
      if (dist < 20 || dist > 130) continue;
      const s = d.normalize().dot(f) * 2 - dist / 100;
      if (s > bs) { bs = s; best = u; }
    }
    if (best && bs > 0.6) return best.position.clone().addScaledVector(best.vel, 0.5);
    const dir = f.setY(0.12).normalize();
    const t = this.inv.world.raycast(hand, dir, 140, 2);
    return t !== null ? hand.clone().addScaledVector(dir, t + 1) : null;
  }

  // soldiers see the wind-up coming: some dodge
  telegraph(pos) {
    for (const u of this.inv.swarm.units) {
      if (!u.alive || u.state !== 'ai' || u.position.distanceTo(pos) > 14 * HS) continue;
      if (Math.random() < 0.3) {
        const away = _v1.copy(u.position).sub(pos).setY(0).normalize();
        u.vel.addScaledVector(_v2.set(-away.z, 0, away.x), R(-25, 25)).addScaledVector(away, 14).y += R(8, 16);
      }
    }
  }

  onAttack() { /* hooks for tests */ }

  onLanded(h, k) {
    // squads close in on him right after most landings: melee chances
    if (this.state === 'fight' && Math.random() < 0.65) this.assaultT = Math.min(this.assaultT ?? 0, 0);
    // nearby soldiers react: raids scatter / climb, some turn and fight
    for (const u of this.inv.swarm.units) {
      if (!u.alive || u.state !== 'ai') continue;
      const d = u.position.distanceTo(h.pos);
      if (d > 30 * HS) continue;
      if (u.hulkRaid && Math.random() < 0.5) {
        const away = _v1.copy(u.position).sub(h.pos).setY(0).normalize();
        u.roof = u.position.clone().addScaledVector(away, R(25, 45)).setY(u.position.y + R(8, 22));
      } else u.hulkAggro = 4;
    }
    if (this.ent && this.ent.phase === 'leap') {
      this.ent.phase = 'landed';
      this.ent.t = 0;
      this.inv.hud.jarvis(LINES.arrive[Math.floor(Math.random() * LINES.arrive.length)]);
    }
    void k;
  }

  // now and then a couple of nearby soldiers drop to his level for a
  // close strafing pass -- that is what gives him melee chances (B/C/D/F)
  _assault(dt) {
    const h = this.hulk;
    this.assaultT = (this.assaultT ?? 3) - dt;
    if (this.assaultT > 0 || this.state !== 'fight' || h.mode !== 'stand') return;
    this.assaultT = R(3.5, 6.5);
    let n = Math.random() < 0.5 ? 2 : 3;
    const n0 = n;
    for (const u of this.inv.swarm.units) {
      if (!n) break;
      if (!u.alive || u.state !== 'ai' || u === h.held || u.position.distanceTo(h.pos) > 110) continue;
      const a = Math.random() * Math.PI * 2, r = R(3.5, 6) * HS;
      const p = new THREE.Vector3(h.pos.x + Math.cos(a) * r, h.pos.y + R(2.2, 4.2) * HS, h.pos.z + Math.sin(a) * r);
      if (this.inv.world.pointInSolid(p)) continue;
      if (!u.hulkRaid) u.hulkAssault = true;
      u.raidHome = u.raidHome || (u.roof ? u.roof.clone() : null);
      this.pin(u, p, R(4, 7));
      n--;
    }
    // give them a moment to arrive before he picks his next move
    if (n < n0) h.decideT = Math.max(h.decideT, R(0.9, 1.5));
  }

  // ---------------------------------------------------- fire on the Hulk
  _shootHulk(dt) {
    const h = this.hulk;
    const E = this.inv.enemies;
    this.shotT -= dt;
    if (this.shotT <= 0) {
      this.shotT = R(0.25, 0.6);
      // a soldier within range takes a shot at him
      const cands = this.inv.swarm.units.filter((u) => u.alive && u.state === 'ai' && u.position.distanceTo(h.pos) < 150 && u !== h.held);
      if (cands.length) {
        const u = cands[Math.floor(Math.random() * cands.length)];
        const tgt = _v1.copy(h.pos).setY(h.pos.y + R(1.5, 3.2) * HS);
        const dir = _v2.copy(tgt).sub(u.position).normalize();
        dir.x += R(-0.04, 0.04); dir.y += R(-0.04, 0.04); dir.z += R(-0.04, 0.04);
        const s = E.shots.find((x) => x.life <= 0);
        E.fireShot(_v3.copy(u.position).addScaledVector(dir, 2.5), dir.normalize(), 140, 3);
        if (s) s.hulkFrom = u;
      }
    }
    // shots passing through his body
    const a = h.pos;
    for (const s of E.shots) {
      if (s.life <= 0) continue;
      const p = s.mesh.position;
      const dy = p.y - a.y;
      if (dy < 0 || dy > 3.9 * HS) continue;
      if (Math.hypot(p.x - a.x, p.z - a.z) > (1.3 + (dy > 2.2 * HS && dy < 3.3 * HS ? 0.6 : 0)) * HS) continue;
      s.life = 0; s.mesh.visible = false;
      this.inv.fx.sparks(p.clone(), new THREE.Color(0.6, 1, 0.4));
      this.stats.shotsOnHulk++;
      h.hurt(3, s.hulkFrom || null);
      s.hulkFrom = null;
    }
  }

  // --------------------------------------------------------- entrance
  async _beginEntrance() {
    this.state = 'loading';
    const h = await this._spawn();
    if (!h) return;
    const pl = this.player;
    const yaw = pl.yaw || 0;
    const ahead = _v1.set(pl.position.x - Math.sin(yaw) * 210, 0, pl.position.z - Math.cos(yaw) * 210);
    if (this.soloAt) ahead.copy(this.soloAt);
    const b = h.planner.getBounds();
    ahead.x = THREE.MathUtils.clamp(ahead.x, b.x0 + 80, b.x1 - 80);
    ahead.z = THREE.MathUtils.clamp(ahead.z, b.z0 + 80, b.z1 - 80);
    const raid = this.createRaid(ahead, 7, 120) || this.createRaid(pl.position, 7, 260);
    this.ent = { phase: 'raid', t: 0, raid, at: raid ? raid.point.clone() : ahead.clone() };
    this.state = 'entrance';
  }

  _entrance(dt) {
    const E = this.ent, h = this.hulk;
    E.t += dt;
    if (E.phase === 'raid' && E.t > 4) {
      E.phase = 'rumble'; E.t = 0;
      this.inv.hud.jarvis(LINES.rumble[Math.floor(Math.random() * LINES.rumble.length)]);
      const far = _v1.copy(E.at).add(_v2.set(R(-80, 80), 0, R(-80, 80)));
      audio.setFocus('hulk.', 5, { duck: 0.05, drop: true, prio: 2 });   // the entrance starts: the city goes quiet under the booms
      hsfx.boom(far.clone(), 1);
      this._shakeAll(0.25);
      E.boom2 = 1.1;
    }
    if (E.phase === 'rumble') {
      if (E.boom2 && E.t > E.boom2) { E.boom2 = 0; hsfx.boom(_v1.copy(E.at).add(_v2.set(R(-40, 40), 0, R(-40, 40))).clone(), 1.2); this._shakeAll(0.35); }
      if (E.t > 2.4 && this._startLeap()) { E.phase = 'leap'; E.t = 0; }
      else if (E.t > 6) { E.phase = 'leap'; this._dropIn(); }
    }
    if (E.phase === 'landed') {
      if (!E.roared && E.t > 0.9) { E.roared = true; h.roar(1); }
      if (E.t > 3.4) { this.state = 'fight'; this.ent = null; this.raidT = 4; }
    }
  }

  _shakeAll(a) { const p = this.player; p.shake = Math.min(1, (p.shake || 0) + a); }

  // pick a roof near the raid to land on and a launch roof behind it
  _startLeap() {
    const h = this.hulk, P = h.planner, E = this.ent;
    const pl = this.player.position;
    const lands = P.spots(E.at, 45, E.at, { rMin: 0, rMax: 70, street: true }).sort((a, b) => (b.kind === 'roof') - (a.kind === 'roof') || a.pos.distanceTo(E.at) - b.pos.distanceTo(E.at));
    const away = _v1.copy(E.at).sub(pl).setY(0).normalize();
    for (const L of lands.slice(0, 6)) {
      const startCenter = L.pos.clone().addScaledVector(away, R(90, 140)).add(_v2.set(R(-40, 40), 0, R(-40, 40)));
      const starts = P.spots(startCenter, 60, L.pos, { rMin: 60, rMax: 190, street: false });
      for (const S of starts.slice(0, 8)) {
        const sol = P.solve(S.pos, L.pos, { apexExtra: R(22, 34) });
        if (!sol) continue;
        h.place(S.pos, Math.atan2(L.pos.x - S.pos.x, L.pos.z - S.pos.z));
        h.standRoof = S.roof;
        h.jump({ spot: L, kind: 'entrance', apexY: sol.apex, quick: true, solve: () => P.solve(h.pos, L.pos, { apexExtra: sol.apex - Math.max(h.pos.y, L.pos.y), check: false }) });
        this._cinema(L.pos, S.pos);
        return true;
      }
    }
    return false;
  }

  // fallback: straight drop from high above the spot
  _dropIn() {
    const h = this.hulk, P = this.hulk.planner, E = this.ent;
    const L = P.spots(E.at, 60, E.at, { rMin: 0, rMax: 90 })[0] || { pos: new THREE.Vector3(E.at.x, P.surfaceAt(E.at.x, E.at.z), E.at.z), kind: 'street' };
    const S = L.pos.clone().add(_v1.set(R(-30, 30), 120, R(-30, 30)));
    h.place(S, 0);
    h.mode = 'air'; h.t = 0; h.vel.set((L.pos.x - S.x) / 3, 0, (L.pos.z - S.z) / 3);
    h.plan = { spot: L, kind: 'entrance', apexY: S.y };
    h.anim.airMix = 1;
    this._cinema(L.pos, S);
  }

  // ----------------------------------------------------- cinematic camera
  _cinema(land, start) {
    const pl = this.player;
    if (pl.indoors || pl.dead) return;
    const W = this.inv.world;
    const dir = _v1.copy(land).sub(start).setY(0).normalize();
    const side = _v2.set(-dir.z, 0, dir.x);
    // pick the side of the arc that is closer to the player and not inside a building
    if (side.dot(_v3.copy(pl.position).sub(land)) < 0) side.negate();
    let cam = null;
    for (const [d, up, s] of [[34, 7, 1], [34, 7, -1], [26, 14, 1], [40, 22, -1]]) {
      const c = land.clone().addScaledVector(side, d * HS * s).addScaledVector(dir, -10 * HS).setY(land.y + up * HS);
      if (!W.pointInSolid(c) && W.raycast(c, _v3.copy(land).setY(land.y + 2 * HS).sub(c).normalize(), c.distanceTo(land) - 3 * HS, 2) === null) { cam = c; break; }
    }
    if (!cam) cam = land.clone().addScaledVector(side, 30 * HS).setY(land.y + 30 * HS);
    this.cine = { t: 0, dur: 6.2, pos: cam, base: new THREE.Vector3(), look: new THREE.Vector3(), fov: 58 };
    audio.setFocus('hulk.', this.cine.dur + 0.5, { duck: 0.05, drop: true, prio: 2 });   // his scene: only his roar and movement are heard
  }

  _cineUpdate(dt, camera) {
    const C = this.cine;
    if (!C) return;
    C.t += dt;
    const k = C.t < 0.7 ? C.t / 0.7 : C.t > C.dur - 1 ? Math.max(0, (C.dur - C.t) / 1) : 1;
    const w = k * k * (3 - 2 * k);
    if (C.t >= C.dur || this.player.dead) { this.cine = null; return; }
    const h = this.hulk;
    // slowly push in while keeping the whole body in frame
    const target = _v1.copy(h.pos).setY(h.pos.y + 2.1 * HS);
    if (C.follow) { if (!C.off) C.off = C.pos.clone().sub(h.pos); C.pos.copy(h.pos).add(C.off); }
    const pos = _v2.copy(C.pos).lerp(target, C.follow ? 0 : Math.min(0.25, C.t * 0.03));
    camera.getWorldDirection(_v3);
    const baseLook = _v3.multiplyScalar(20 * HS).add(camera.position);
    camera.position.lerp(pos, w);
    C.look.copy(baseLook).lerp(target, w);
    camera.lookAt(C.look);
    camera.fov = THREE.MathUtils.lerp(camera.fov, C.fov, w);
    camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------- update
  update(dt, camera) {
    if (this.state === 'off') return;
    const inv = this.inv;
    if (this.state === 'waiting') {
      this.waitT -= dt;
      if (this.waitT <= 0 && ((inv.lev && !inv.lev.dead) || this.solo)) this._beginEntrance();
      return;
    }
    if (!this.hulk) return;
    const h = this.hulk;
    if (this.state === 'entrance') this._entrance(dt);
    this._updatePins(dt);
    this._updateRaids(dt);
    if (h.mode !== 'hidden') this._shootHulk(dt);
    this._assault(dt);
    h.update(dt, camera);
    this.vfx.update(dt);
    // reactions to Iron Man
    const pl = this.player;
    h.nodT -= dt;
    if (this.state === 'fight' && h.mode === 'stand' && h.nodT <= 0 && pl.position.distanceTo(h.pos) < 28 * HS && !pl.dead) {
      const busy = h.target && h.target.alive && h.target.position.distanceTo(h.pos) < 40;
      if (!busy) { h.nod(); h.nodT = 35; }
    }
    // a JARVIS remark now and then when he wrecks a squad near the player
    this.lineT -= dt;
    if (this.state === 'fight' && this.lineT <= 0 && h.stats.kills > (this.lastKills || 0) + 6 && pl.position.distanceTo(h.pos) < 300) {
      this.lineT = 45;
      this.lastKills = h.stats.kills;
      inv.hud.jarvis(LINES.assist[Math.floor(Math.random() * LINES.assist.length)]);
    }
    // the invasion is over: he roars, then leaves
    if (this.state === 'fight' && !this.solo && (!inv.lev || inv.lev.dead)) {
      this.endT = (this.endT || 0) + dt;
      if (this.endT > 10 && !this.saidBye) { this.saidBye = true; if (h.mode === 'stand') h.roar(1); }
      if (this.endT > 16) this.state = 'leaving';
    }
    if (this.state === 'leaving' && h.pos.distanceTo(pl.position) > 650 && h.mode === 'stand') { this.stop(); return; }
    // indicators
    const showT = h.target && h.target.alive && h.mode !== 'hidden' && camera.position.distanceTo(h.target.position) < 450;
    this.vfx.setTarget(showT ? _v1.copy(h.target.position).setY(h.target.position.y + 4.5) : null, camera);
    const dCam = camera.position.distanceTo(h.pos);
    this.vfx.setAlly(_v2.copy(h.pos).setY(h.pos.y + 4.1 * HS + 1), camera, h.mode !== 'hidden' && !this.cine && !this.player.indoors && dCam < 2500);
    this._cineUpdate(dt, camera);
  }
}

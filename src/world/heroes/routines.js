// ---------------------------------------------------------------------------
// Free Roam hero routines. One Routine per active hero is the Ally's `ctl`
// (src/story/ch3/ally.js, mode 'free'): it runs only while the Ally has no foe
// in reach; the Ally's own combat brain takes over the moment one appears and
// hands control back when it is gone. Every hero is always in ONE explicit
// state (st): patrol | poi | rooftop | investigate | rescue (+ 'fight' while
// the Ally has a target).
//   cap    street patrol on foot (sidewalk corners), landmarks, events; shield
//   thor   flies: roof perches, cruising patrol, landmarks; dives into fights
//   widow  fast street patrol, landmarks, events
//   hawk   climbs (running jump) to roofs, perches and scans, covers events
//          from the nearest roof; street patrol is the fallback
// Hooks left for later batches: D.hooks.onRescue(routine, ev) (carry civilians
// to a safe zone) and D.hooks.onState(routine, from, to).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { pickCorner, nextHop, pickRoof, pickClimb, edgeOf, poiSpot, cruiseY, flat, groundOk } from './spots.js';
import { Spider } from './spider.js';
import { foeOk } from './host.js';

const _v = new THREE.Vector3(), _g = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);
function ev_or(R, P) { return R.ev?.pos || (flat(P, R.a.position) < 160 ? P : null); }
const WEIGHTS = {
  cap: { patrol: 58, poi: 32, rooftop: 0 },
  widow: { patrol: 66, poi: 22, rooftop: 0 },
  thor: { patrol: 30, poi: 20, rooftop: 50 },
  hawk: { patrol: 18, poi: 12, rooftop: 70 },
  spider: { patrol: 38, poi: 14, rooftop: 48 },
};
const CATS = { crime: 'investigate', pursuit: 'investigate', accident: 'rescue', rescue: 'rescue', villain: 'investigate' };

export class Routine {
  constructor(D, ally) {
    this.D = D; this.a = ally; this.id = ally.id;
    this.st = 'patrol'; this.stT = 0; this.phase = 0; this.hold = 0;
    this.goal = null; this.ev = null; this.roof = null; this.cl = null; this.gr = null; this.poi = null;
    this.flying = false; this.fp = null;
    this.visited = new Set(); this.visitedPoi = new Set();
    this.stuck = { x: 0, z: 0, t: 0 };
    this.sprint = false; this.onScene = 0; this.lim = 0; this.hop = null; this.hopT = 0; this.fail = 0;
    ally.mode = 'free'; ally.ctl = this;
    this.sp = ally.id === 'spider' ? new Spider(D, ally, this) : null;   // swings, climbs, webs (spider.js)
    this.ownFight = !!this.sp;
  }

  get state() { return this.a.target?.alive ? 'fight' : this.st; }
  set(st) { if (st !== this.st) this.D.hooks?.onState?.(this, this.st, st); this.st = st; this.stT = 0; this.phase = 0; this.hold = 0; this.onScene = 0; this.goal = null; this.hop = null; this.lim = 0; this.sprint = false; this.a.perched = false; this.a.hero.pose = null; }

  // ------------------------------------------------------------ decisions
  nearEvent() {
    const L = this.D.living; if (!L) return null;
    const p = this.a.position; let best = null, bd = 340;
    for (const ev of L.events) {
      if (!ev.spawned || this.visited.has(ev.id) || ev.type === 'villain' || !CATS[ev.category]) continue;
      const d = flat(ev.pos, p);
      if (d < bd) { bd = d; best = ev; }
    }
    return best;
  }

  // pick the next routine (`force`: 'patrol' | 'poi' | 'rooftop' for scripted appearances and the bench)
  choose(force = null) {
    const a = this.a, W = this.D.world;
    const ev = force ? null : this.nearEvent();
    if (ev) { this.ev = ev; this.set(CATS[ev.category]); this.sprint = true; return; }
    const w = WEIGHTS[this.id], tot = w.patrol + w.poi + w.rooftop;
    let r = Math.random() * tot, st = 'patrol';
    if (force) st = force;
    else if ((r -= w.patrol) < 0) st = 'patrol'; else if ((r -= w.poi) < 0) st = 'poi'; else st = 'rooftop';
    if (st === 'rooftop') {
      const P = this.D.player.position, c = flat(a.position, P) > 260 ? P : a.position;
      if (this.id === 'hawk' || this.id === 'spider') {   // a climber needs a facade (archer: roof 8-26 m up; spider: up to 60 m)
        const mh = this.id === 'spider' ? 60 : 26;
        const cl = pickClimb(W, c, 25, 110, 40, mh) || pickClimb(W, c, 25, 280, 120, mh);
        if (cl) { this.set('rooftop'); this.cl = cl; this.roof = cl.roof; return; }
      } else {
        const roof = pickRoof(W, c, 40, 170, 30);
        if (roof) { this.set('rooftop'); this.roof = roof; return; }
      }
      st = 'patrol';
    }
    if (st === 'poi') {
      const s = poiSpot(W, this.D.player.position, 60, 650, this.visitedPoi);
      if (s) { this.set('poi'); this.poi = s; this.goal = s.pos; return; }
    }
    this.set('patrol');
  }

  // ------------------------------------------------------------ ctl: ground
  idle(dt) {
    const a = this.a, h = a.hero;
    this.stT += dt;
    h.lookTarget = null;
    if (this.sp?.busy) { this.sp.tick(dt); return; }
    if (this.D.player.dead) { a._stop(dt); return; }
    // a live event nearby pre-empts calm routines (never mid-flight / mid-jump)
    if ((this.evT = (this.evT || 0) - dt) <= 0) {
      this.evT = 1.5;
      if ((this.st === 'patrol' || this.st === 'poi') && !a.air) { const ev = this.nearEvent(); if (ev) { this.ev = ev; this.set(CATS[ev.category]); this.sprint = true; } }
    }
    // stranded above the street (landed on a roof by accident): get down before any ground routine
    if ((this.elT = (this.elT || 0) - dt) <= 0) {
      this.elT = 1;
      if (!this.sp && !a.air && !this.flying && !a.perched && this.st !== 'rooftop' && !this.cl && a.position.y - this.D.world.groundHeight(a.position.x, a.position.z) > 3.5 && this.D.world.supportHeight(a.position.x, a.position.z) > a.position.y - 1) {
        if (this.id === 'thor') { this._takeoff(pickCorner(this.D.world, a.position, 30, 120) || this.D.player.position); return; }
        const e = edgeOf(this.D.world, a.position);
        if (e) { a.position.copy(e.pos); a.air = true; a.vy = 0; a.vx = e.dir.x * 1.5; a.vz = e.dir.z * 1.5; a.onLand = null; return; }
      }
    }
    // team fight in progress (co-op): a hero that has no target of its own right now (the others hold the claims, it just got up) stays with
    // the fight instead of wandering off on a patrol (Thor took off, Spider swung away: both left the sample and the fight)
    if ((this.st === 'patrol' || this.st === 'poi') && !a.air && !this.flying && this.D.coop?.on && this._stayWithFight(dt)) return;
    switch (this.st) {
      case 'patrol': this._patrol(dt); break;
      case 'poi': this._poi(dt); break;
      case 'investigate': case 'rescue': this._event(dt); break;
      case 'rooftop': this._roof(dt); break;
      case 'assist': this._assist(dt); break;
      default: this.set('patrol'); break;
    }
  }

  _stayWithFight(dt) {
    const a = this.a, P = a.position;
    if ((this.fnT = (this.fnT || 0) - dt) <= 0) {
      this.fnT = 0.6; let best = null, bd = 120;
      // any live hostile in the neighbourhood counts, also the ones sitting at the kill-gate floor (they wait for the player to finish them)
      for (const e of this.D.enemies.list) {
        if (!e.alive || e.ally || e.noAlly || !e.position || e.kind === 'vehicle' || e.kind === 'boss' || e.pool === 'civ') continue;
        const d = flat(e.position, P); if (d < bd) { bd = d; best = e; }
      }
      this.fn = this.nearEvent() ? null : best;   // a live event pre-empts: the investigate routine takes the hero there
      this.stayT = this.fn ? (this.stayT || 0) + 0.6 : 0;   // waiting on the player at most 60 s, then back to the routine
    }
    const e = this.fn;
    if (!e || !e.alive || this.stayT > 60 || this.D.coop.plans.get(a.id)?.retreat) { this.fn = null; return false; }
    if (flat(e.position, P) > 38) { this.goal = null; this._go(dt, e.position, 30); }
    else this._look(dt, false, e.position);
    return true;
  }

  // go to `goal`: Thor flies (when far), everyone else walks greedy corner hops. true on arrival.
  _go(dt, goal, stop = 3) {
    const a = this.a;
    if (this.sp) return this.sp.travel(dt, goal, stop);
    if (this.id === 'thor' && flat(a.position, goal) > 26) { this._takeoff(goal); return false; }
    return this._walk(dt, goal, this._speed(), stop);
  }
  _walk(dt, goal, speed, stop) {
    const a = this.a, p = a.position;
    if (flat(p, goal) < stop) { a._stop(dt); return true; }
    if (!this.hop || flat(p, this.hop) < 3 || (this.hopT -= dt) <= 0) {
      const tr = (this.trail ||= []); tr.push(p.clone()); if (tr.length > 6) tr.shift();
      this.hop = nextHop(this.D.world, p, goal, tr); this.hopT = 5;
      if (!this.hop) { this.hop = goal; this.hopT = 3; this.fail += 0.5; }   // no clean corner route: head straight, the stuck watchdog gives up if walled in
    }
    a._moveTo(this.hop.x, this.hop.z, speed, dt, 1.2);
    // stuck watchdog: no progress for 2.5 s -> drop the hop; twice in a row -> give the goal up
    const s = this.stuck;
    if ((s.t += dt) > 2.5) { if (Math.hypot(p.x - s.x, p.z - s.z) < 1.2) { this.hop = null; this.fail++; if (this.fail >= 1) this._unwedge(); } else this.fail = 0; s.x = p.x; s.z = p.z; s.t = 0; }
    return false;
  }
  // wedged against a corner / prop (no progress for 2.5 s): step to the nearest free ground spot a few metres away
  _unwedge() {
    const a = this.a, W = this.D.world, p = a.position;
    if (a.air || this.flying || a.perched) return;
    for (let i = 0; i < 16; i++) {
      const an = rnd(0, 6.283), r = 2.5 + i * 0.5, x = p.x + Math.cos(an) * r, z = p.z + Math.sin(an) * r;
      if (groundOk(W, x, z) && Math.abs(W.groundHeight(x, z) - p.y) < 1.5) { p.set(x, W.groundHeight(x, z), z); return; }
    }
  }
  _speed() { return this.a.spec.speed * (this.sprint ? 1 : this.id === 'widow' ? 0.8 : 0.62); }
  _newGoal(g) { this.trail = null; this.goal = g; this.hop = null; this.fail = 0; this.stuck.t = 0; this.stuck.x = this.a.position.x; this.stuck.z = this.a.position.z; }

  _patrol(dt) {
    const a = this.a, P = this.D.player.position;
    if (!this.lim) this.lim = rnd(28, 50);
    if (!this.goal) {
      const far = this.id === 'thor' ? [90, 300] : [60, 220];
      this._newGoal(pickCorner(this.D.world, flat(a.position, P) > 280 ? P : a.position, far[0], far[1]));
      if (!this.goal) { a._stop(dt); return; }
    }
    if (this.hold > 0) { this.hold -= dt; this._look(dt); if (this.hold <= 0) { this.goal = null; if (this.stT > this.lim) this.choose(); } return; }
    if (this._go(dt, this.goal, 3)) this.hold = rnd(1.5, 3.5);
    else if (this.fail >= 2) this.goal = null;
  }

  _poi(dt) {
    if (!this.goal) { this.set('patrol'); return; }
    if (this.hold > 0) { this.hold -= dt; this._look(dt, true); if (this.hold <= 0) { this.visitedPoi.add(this.poi.key); this.choose(); } return; }
    if (this._go(dt, this.goal, 4)) this.hold = rnd(8, 14);
    else if (this.fail >= 2 || this.stT > 150) { this.visitedPoi.add(this.poi.key); this.choose(); }
  }

  _event(dt) {
    const ev = this.ev, L = this.D.living;
    if (!ev || !L || !L.events.includes(ev) || !ev.spawned) { this.ev = null; this.choose(); return; }
    if (this.hold > 0) {
      this.hold -= dt; this.onScene += dt; this._look(dt, false, ev.pos);
      if (this.hold <= 0 && this.onScene < 40) this.hold = 2;    // the event is still live: stay on scene (up to 40 s) so its criminals get engaged
      else if (this.hold <= 0) { this.visited.add(ev.id); this.ev = null; this.choose(); }
      return;
    }
    if (this.id === 'hawk' && !this.noCover?.has(ev.id) && this._hawkCover(dt, ev) !== false) return;   // no climbable roof near the event: cover it from the street like the others
    if (!this.goal) {
      let g = null;   // stand a few metres off the event's centre, on open ground
      for (let i = 0; i < 14 && !g; i++) { const an = rnd(0, 6.283), r = rnd(8, 18), x = ev.pos.x + Math.cos(an) * r, z = ev.pos.z + Math.sin(an) * r; if (groundOk(this.D.world, x, z)) g = new THREE.Vector3(x, this.D.world.groundHeight(x, z), z); }
      this._newGoal(g || ev.pos.clone());
    }
    if (this._go(dt, this.goal, 4)) { this.hold = this.st === 'rescue' ? rnd(14, 20) : rnd(9, 14); if (this.st === 'rescue') this.D.hooks?.onRescue?.(this, ev); }
    else if (this.fail >= 3 || this.stT > 100) {
      // walled in on the way: try another spot a few times (a single blocked corner must not make the hero abandon a live event for good)
      if (this.stT <= 100 && (this.evTry = (this.evTry || 0) + 1) < 4) { this.goal = null; this.hop = null; this.fail = 0; return; }
      this.evTry = 0; this.visited.add(ev.id); this.ev = null; this.choose();
    }
  }

  // co-op (coop.js): head for a big event / villain / rescue called in, stand a few metres off its centre, stay a while
  assist(pos, stay = 55) {
    this.as = { pos: { x: pos.x, y: pos.y || 0, z: pos.z }, stay };
    this.cancel();
    this.set('assist'); this.sprint = true;
  }
  _assist(dt) {
    const A = this.as;
    if (!A) { this.choose(); return; }
    if (this.hold > 0) {
      this.hold -= dt; this._look(dt, false, A.pos);
      if ((A.stay -= dt) <= 0) { this.as = null; this.choose(); }
      else if (this.hold <= 0) this.hold = 2;
      return;
    }
    if (!this.goal) {
      let g = null;
      for (let i = 0; i < 14 && !g; i++) { const an = rnd(0, 6.283), r = rnd(10, 26), x = A.pos.x + Math.cos(an) * r, z = A.pos.z + Math.sin(an) * r; if (groundOk(this.D.world, x, z)) g = new THREE.Vector3(x, this.D.world.groundHeight(x, z), z); }
      this._newGoal(g || new THREE.Vector3(A.pos.x, this.D.world.groundHeight(A.pos.x, A.pos.z), A.pos.z));
    }
    if (this._go(dt, this.goal, 4)) this.hold = 2;
    else if (this.fail >= 3 || this.stT > 140) { this.as = null; this.choose(); }
  }

  // ------------------------------------------------------------ rooftops
  _roof(dt) {
    if (!this.roof) { this.set('patrol'); return; }
    if (this.id === 'thor') { this._thorRoof(dt); return; }
    if (this.sp) { this._climber(dt, () => this.choose()); return; }
    this._archer(dt, () => this.choose());
  }
  _thorRoof(dt) {
    const a = this.a;
    if (this.phase === 0) { this._takeoff(this.roof); this.phase = 1; return; }
    if (this.phase === 1) { this.roof = null; this.choose(); return; }   // flight was cut short (a fight): start over
    this.hold -= dt; a.perched = true; a._stop(dt); this._look(dt, false, flat(this.D.player.position, a.position) < 150 ? this.D.player.position : null, true);
    if (this.hold <= 0) { this.roof = null; this.choose(); }
  }

  // hawk covers events from a roof overlooking them (or gives the event up when none is climbable)
  _hawkCover(dt, ev) {
    if (this.roof && flat(this.roof, ev.pos) > 75 && this.phase === 0) { this.roof = null; this.cl = null; }   // a roof left over from an earlier perch is not cover for THIS event (the hero sat 150 m away watching nothing)
    if (!this.roof) {
      // a cover roof must see the event (an arrow burst on the parapet is no cover)
      const W = this.D.world; this.cl = null;
      for (let i = 0; i < 8 && !this.cl; i++) {
        const c = pickClimb(W, ev.pos, 14, 60, 14); if (!c) break;
        const o = _g.set(c.roof.x, c.roof.y + 1.5, c.roof.z);   // where the bow is drawn
        _v.set(ev.pos.x, ev.pos.y + 1.0, ev.pos.z).sub(o); const d = _v.length(); _v.divideScalar(d || 1);
        if (W.raycast(o, _v, d - 1.2, 2) === null) this.cl = c;
      }
      this.roof = this.cl && this.cl.roof;
      if (!this.roof) { (this.noCover ||= new Set()).add(ev.id); this.cl = null; return false; }
    }
    this._archer(dt, () => { this.visited.add(ev.id); this.ev = null; this.choose(); }, ev.pos, rnd(34, 42));
  }
  // hawk: walk to the base -> grapple up the facade (scripted, `flying`) -> perch and scan -> step off.
  // phases: 0 approach, 1 grapple, 2 perched, 3 falling, 4 done
  _archer(dt, done, watch = null, perch = rnd(16, 28)) {
    const a = this.a, h = a.hero, cl = this.cl;
    if (!cl) { this.roof = null; this.choose(); return; }
    if (this.phase === 0) {
      if (this._walk(dt, cl.base, a.spec.speed * 0.9, 1.3)) {
        this.phase = 1; this.flying = true; a.perched = false;
        this.gr = { t: 0, perch, up: 0 };
        a._face({ x: a.position.x + cl.dir.x, z: a.position.z + cl.dir.z }, 1, 99);
      } else if (this.fail >= 2 || this.stT > 120) { if (watch && this.ev) (this.noCover ||= new Set()).add(this.ev.id); this.roof = null; this.cl = null; this.set('patrol'); }   // walled in on the way to the roof: an event is then covered from the street (investigate re-picks it)
      return;
    }
    if (this.phase === 1) { this.flying = false; this.phase = 4; return; }   // (flight() normally finishes the grapple)
    if (this.phase === 3) { a._ground(dt); return; }
    if (this.phase === 2) {
      this.hold -= dt; a.perched = true; a._stop(dt);
      h.state = 'snipe'; h.act = 0.7;
      const P = this.D.player.position;
      this._look(dt, false, watch || (flat(P, a.position) < 160 ? P : null), true);
      if (this.hold <= 0) {   // step off the edge and drop to the street
        a.perched = false; h.state = 'ready'; h.act = 0;
        a.position.x = cl.roof.x - cl.dir.x * 3.6; a.position.z = cl.roof.z - cl.dir.z * 3.6;
        a.air = true; a.vy = 0; a.vx = -cl.dir.x * 1.5; a.vz = -cl.dir.z * 1.5; a.onLand = () => { a.onLand = null; this.phase = 4; };
        this.phase = 3;
      }
      return;
    }
    this.roof = null; this.cl = null; done();
  }
  // spider: travel to the foot of a facade -> climb it -> crouch on the roof (hop to a neighbour roof now and then) -> swing off.
  // phases: 0 approach, 1 climbing, 2 perched, 3 hopping, 4 done
  _climber(dt, done) {
    const a = this.a, h = a.hero, sp = this.sp, cl = this.cl;
    if (!cl) { this.roof = null; done(); return; }
    if (this.phase === 0) {
      if (this._go(dt, cl.base, 1.5)) { if (!this.sp.busy) { this.phase = 1; sp.startClimb(cl.base, cl.dir, cl.roof); } }
      else if (this.fail >= 2 || this.stT > 140) { this.roof = null; this.cl = null; this.set('patrol'); }
      return;
    }
    if (this.phase === 1) {
      if (sp.busy) { sp.tick(dt); return; }
      this.phase = 2; this.hold = rnd(7, 12); this.hops = Math.random() < 0.65 ? 1 + ((Math.random() * 2) | 0) : 0; a.perched = true; return;
    }
    if (this.phase === 3) {
      if (sp.busy) { sp.tick(dt); return; }
      this.phase = 2; this.hold = rnd(4, 8); a.perched = true; return;
    }
    if (this.phase === 2) {
      this.hold -= dt; a.perched = true; a._stop(dt); if (!sp.landT) h.pose = 'perch';
      const P = this.D.player.position;
      this._look(dt, false, ev_or(this, P), true);
      if (this.hold > 0) return;
      if (this.hops > 0) {   // run-up and jump to a neighbouring roof (a clear arc, similar height)
        this.hops--;
        const W = this.D.world;
        for (let i = 0; i < 14; i++) {
          const r = pickRoof(W, a.position, 9, 24, 6);
          if (r && Math.abs(r.y - a.position.y) < 9 && sp.arcClear(r)) {
            a.perched = false; h.pose = null; this.phase = 3; sp.hop(r, null); return;
          }
        }
      }
      this.phase = 4; return;
    }
    // leave: drop off the roof and head on (the next routine swings from here)
    a.perched = false; h.pose = null; this.roof = null; this.cl = null; done();
  }

  // grapple climb driven from flight(): up the wall, over the edge, onto the roof
  _grapple(dt) {
    const a = this.a, h = a.hero, cl = this.cl, G = this.gr, p = a.position;
    G.t += dt; h.speed = 0; h.state = 'ready';
    const top = cl.roof.y;
    if (G.up < 1) {
      G.up = Math.min(1, G.up + dt * 20 / Math.max(4, top - cl.base.y));
      p.y = cl.base.y + (top + 1.4 - cl.base.y) * G.up;
      const w = 1 - G.up; h.hurtT = 0;
      p.x = cl.base.x; p.z = cl.base.z; void w;
    } else {
      G.over = Math.min(1, (G.over || 0) + dt / 0.4);
      p.x = cl.base.x + (cl.roof.x - cl.base.x) * G.over; p.z = cl.base.z + (cl.roof.z - cl.base.z) * G.over;
      p.y = top + 1.4 * (1 - G.over) * (1 - G.over);
      if (G.over >= 1) { this.flying = false; this.gr = null; this.phase = 2; this.hold = G.perch; a.perched = true; a.air = false; p.y = top; }
    }
  }

  // ------------------------------------------------------------ Thor: flight
  _takeoff(goal) {
    const a = this.a, h = a.hero, W = this.D.world;
    const g = goal.clone(); g.y = Math.max(goal.y, W.groundHeight(goal.x, goal.z));
    this.flying = true; a.air = false; a.onLand = null; a.perched = false;
    this.fp = { goal: g, cy: Math.max(a.position.y + 6, cruiseY(W, a.position, g)), pitch: 0 };
    h.pose = 'fly'; h.airborne = true; h.root.rotation.order = 'YXZ';
  }

  flight(dt) {
    if (this.script) { this.script(dt); return; }   // scripted flight (friendly race, encounters.js)
    if (this.gr) { this._grapple(dt); return; }
    const a = this.a, h = a.hero, F = this.fp, p = a.position;
    const dx = F.goal.x - p.x, dz = F.goal.z - p.z, d = Math.hypot(dx, dz);
    const near = d < 38;
    let sp = near ? Math.max(5, Math.min(26, d * 0.7)) : 26;
    if (!near) {   // climb straight up until the roofs ahead are cleared, then cruise
      const W = this.D.world, ux = dx / (d || 1), uz = dz / (d || 1);
      const ahead = Math.max(W.supportHeight(p.x, p.z), W.supportHeight(p.x + ux * 12, p.z + uz * 12), W.supportHeight(p.x + ux * 24, p.z + uz * 24));
      if (p.y < ahead + 2) sp = 0;
    }
    if (d > 0.5) {
      const want = Math.atan2(-dx, -dz); let dy = want - h.heading; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      h.heading += THREE.MathUtils.clamp(dy, -dt * 3.5, dt * 3.5);
      const k = Math.min(1, sp * dt / d);
      p.x += dx * k; p.z += dz * k;
    }
    let ty = F.cy;
    if (near) {   // final approach: never dip below the roofs under / just ahead of the path
      const W = this.D.world, ux = dx / (d || 1), uz = dz / (d || 1);
      let under = W.supportHeight(p.x, p.z);
      for (let la = 8; la <= 32; la += 8) under = Math.max(under, W.supportHeight(p.x + ux * Math.min(la, d), p.z + uz * Math.min(la, d)));
      ty = Math.max(F.goal.y, under + (d > 4 ? 3 : 0));
    }
    p.y += THREE.MathUtils.clamp((ty - p.y) * 2, -18, 40) * dt;
    h.speed = 0; h.state = 'idle';
    F.pitch += ((near ? -0.2 : -1.15) - F.pitch) * Math.min(1, dt * 4);
    h.root.rotation.x = F.pitch;
    if (d < 1.5 && Math.abs(p.y - F.goal.y) < 1) this._touch(F.goal);
  }
  _touch(goal) {
    const a = this.a, h = a.hero;
    this.flying = false; this.fp = null; a.air = false; a.vy = 0;
    a.position.copy(goal); h.pose = null; h.airborne = false; h.root.rotation.x = 0; h.speed = 0; h.state = 'ready';
    if (this.st === 'rooftop') { this.phase = 2; this.hold = rnd(16, 26); a.perched = true; }
  }
  // end any scripted air state where the hero is and let him fall to the street (scripted re-plans / the bench)
  cancel() {
    const a = this.a, h = a.hero;
    if (this.sp) { this.sp.cancel(); this.cl = null; return; }
    if (!this.flying) return;
    this.flying = false; this.fp = null; this.gr = null; h.pose = null; h.airborne = false; h.root.rotation.x = 0;
    a.air = true; a.vy = 0; a.vx = 0; a.vz = 0; a.onLand = null;
  }
  // a foe appeared: end the flight with a dive (Thor's leap + shockwave)
  land(a) {
    const h = a.hero;
    if (this.gr) {   // archer: a foe showed up mid-grapple -> he is on the roof already
      const cl = this.cl; this.flying = false; this.gr = null; this.phase = 2; this.hold = 14; a.perched = true; a.air = false; a.position.copy(cl.roof); return;
    }
    this.flying = false; this.fp = null; h.pose = null; h.airborne = false; h.root.rotation.x = 0; a.perched = false;
    const tg = a.target, B = this.D.battle;
    _g.copy(tg.position); _g.y = this.D.world.supportHeight(tg.position.x, tg.position.z, tg.position.y + 1);
    _v.set(a.position.x - _g.x, 0, a.position.z - _g.z).setLength(5);
    a.leap(_g.add(_v), 9);
    a.vy = Math.min(a.vy, -8);
    a.onLand = () => { a.onLand = null; B.shock(a.position, 8, 70, 12, { color: 0x9fd8ff }); };
  }

  // Spider-Man's own combat brain (spider.js), reached through Ally's `ownFight` / default-attack hooks
  fight(tg, dt, B, a) { this.sp.fight(tg, dt, B, a); }
  attack(a, atk, dt, B, tg) { this.sp?.attack(a, atk, dt, B, tg); }

  // ------------------------------------------------------------ small things
  // stand and look around (or at `at`); `still` keeps the caller's own stand-down
  _look(dt, wander = false, at = null, still = false) {
    const a = this.a, h = a.hero;
    if (!still) a._stop(dt);
    if (at) { a._face(at, dt, 3); h.lookTarget = _v.copy(at); return; }
    if (wander) h.heading += Math.sin(this.stT * 0.5 + h.phase) * dt * 0.5;
  }
}

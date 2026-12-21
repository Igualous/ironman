// ---------------------------------------------------------------------------
// Walk-in shops (docs/expansao-spec.md §5 / etapa 6). The city generator
// carves a real room into about one retail podium in two (archetypes.js,
// planRoom in city/shopRooms.js). This module brings them to life in Free Roam:
//   - doors: live hinged glass leaves; E opens / closes; a closed door is solid
//     and blocks sight lines; doors close by themselves behind the player
//   - inside: player.indoors = true (weapons holstered, the wanted core stops
//     counting sightings), the tower's interior spot pair lights the room
//   - hideout: duck into a shop unseen and the pursuit loses you. If a unit saw
//     you go in, foot units at the door search the shop and flush you out
//   - people: staff at their posts, customers seated / browsing (pooled rigs,
//     only for the one shop the player is in or at)
//   - interactions: counters (order / pay, small perks), staff talk, products,
//     TVs on / off, ATM, fitting rooms, cars
// Everything is per-frame cheap: a 2D grid finds the few shops near the player.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { t } from '../../i18n/index.js';
import { Input } from '../../input.js';
import { suitRadius } from '../../suits.js';
import { planRoom, faceWorld, ROOM_Y } from '../../city/shopRooms.js';
import { makeRig, dressRig, lookOf } from '../events/crime/npcModel.js';
import { initAnim, animateActor } from '../events/crime/npcAnim.js';
import { LINES, PERK, CAT_LABEL } from './lines.js';

const CELL = 80;
const DOOR_R = 70;           // live door leaves within this range of the camera
const PEOPLE_R = 16;         // the shop at the player's elbow gets its staff + customers
const MAX_DOORS = 14;
const MAX_NPC = 9;
const SEARCH_R = 9;          // a ground unit this close to the door of the shop you were seen entering...
const SEARCH_R_CAR = 15;     // a patrol car stops on the road, a lane or two out
const SEARCH_T = 3.5;        // ...for this long opens it and finds you
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

export class ShopInteriors {
  constructor({ scene, world, player, hud, tower, camera, wanted = () => null }) {
    this.scene = scene; this.world = world; this.player = player; this.hud = hud; this.tower = tower; this.camera = camera;
    this.wanted = wanted;
    this.shops = world.shops || [];
    this.grid = new Map();
    for (const u of this.shops) {
      const k = this._key(Math.floor(u.x / CELL), Math.floor(u.z / CELL));
      (this.grid.get(k) || this.grid.set(k, []).get(k)).push(u);
      u.st = null;   // runtime state, created lazily
    }
    this.inside = null;      // unit the player is in
    this.active = null;      // unit whose people are spawned
    this.near = null;        // interaction candidate { kind, label, ... }
    this.doors = [];         // live door visuals
    this.npcs = [];          // live NPC actors
    this.freeNpc = [];
    this.tvs = [];           // live TV screens
    this.stats = { entries: 0, hides: 0, found: 0 };
    this._near = [];
    this._claimed = false;
    this._buildDoorKit();
    this._buildTvKit();
  }

  _key(ix, iz) { return ix * 100003 + iz; }

  // shops whose cell is within r of (x, z)
  nearby(x, z, r, out = this._near) {
    out.length = 0;
    for (let ix = Math.floor((x - r) / CELL); ix <= Math.floor((x + r) / CELL); ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= Math.floor((z + r) / CELL); iz++) {
        const l = this.grid.get(this._key(ix, iz));
        if (!l) continue;
        for (const u of l) if (Math.abs(u.x - x) < r && Math.abs(u.z - z) < r) out.push(u);
      }
    }
    return out;
  }

  // world -> unit-local (a along the facade, o outward)
  local(u, x, z, out = { a: 0, o: 0 }) {
    const dx = x - u.x, dz = z - u.z, s = Math.sin(u.yaw), c = Math.cos(u.yaw);
    out.a = dx * c - dz * s; out.o = dx * s + dz * c;
    return out;
  }
  toWorld(u, a, o, y = 0, out = new THREE.Vector3()) {
    const s = Math.sin(u.yaw), c = Math.cos(u.yaw);
    return out.set(u.x + c * a + s * o, y, u.z - s * a + c * o);
  }
  _in(u, a, o, y, margin = 0) {
    return Math.abs(a) < u.w / 2 - 0.5 - margin && o < -0.22 - margin && o > -u.dep && y < (u.ceilY ?? u.h - 1.25) - 0.4;
  }
  st(u) {
    if (!u.st) u.st = { open: 0, want: 0, solid: true, awayT: 0, jam: false, suspect: false, checkT: 0, found: false, tv: null, perkT: -1e9, visits: 0, door: null };
    return u.st;
  }

  // ------------------------------------------------------------------ frame
  update(dt, live = true) {
    const P = this.player, pp = P.position;
    if (!live || P.dead || !P.group.visible) { this._idle(); return; }
    const wanted = this.wanted();
    const near = this.nearby(pp.x, pp.z, Math.max(DOOR_R, PEOPLE_R + 12)).slice();

    // ---- inside / outside (hysteresis on the door line)
    const L = {};
    let inside = null;
    for (const u of near) {
      this.local(u, pp.x, pp.z, L);
      const was = u === this.inside;
      if (this._in(u, L.a, L.o, pp.y, was ? -0.25 : 0.05)) { inside = u; break; }
    }
    if (inside !== this.inside) this._transition(this.inside, inside, wanted);

    // ---- doors: visuals near the camera, state for every touched shop
    this._doors(dt, near);

    // ---- hideout: the shop you were seen entering gets searched
    if (this.inside) this._hideout(dt, this.inside, wanted);

    // ---- people + TVs for the shop at the player's elbow
    let want = this.inside;
    if (!want) {
      let bd = PEOPLE_R;
      for (const u of near) {
        this.local(u, pp.x, pp.z, L);
        const d = Math.hypot(L.a - u.doorA, L.o);
        if (d < bd && pp.y - this.world.groundHeight(pp.x, pp.z) < 8) { bd = d; want = u; }
      }
    }
    if (want !== this.active) this._populate(want);
    if (this.active) { this._people(dt, this.active, wanted); this._tvTick(dt); }

    // ---- furniture / people push-out, lights, prompt
    if (this.inside) { this._pushOut(this.inside); this._light(this.inside); }
    else if (this.tower) this.tower.lend = null;
    this.near = this._interaction(near);
    this._claimE(!!this.near);
  }

  _idle() {
    if (this.inside) this._transition(this.inside, null, null);
    if (this.active) this._populate(null);
    for (const D of this.doors) D.group.visible = false;
    if (this.tower) this.tower.lend = null;
    this.near = null;
    this._claimE(false);
  }

  reset() {
    if (this.inside) { this.inside = null; this.player.indoors = false; }
    if (this.active) this._populate(null);
    for (const u of this.shops) if (u.st) { const S = u.st; S.open = 0; S.want = 0; S.jam = false; S.suspect = false; S.found = false; S.checkT = 0; this._solid(u, true); }
    for (const D of this.doors) { D.u = null; D.group.visible = false; }
    if (this.tower) this.tower.lend = null;
    this.near = null;
    this._claimE(false);
  }

  _transition(from, to, wanted) {
    const P = this.player;
    this.inside = to;
    if (to) {
      const S = this.st(to);
      S.visits++; this.stats.entries++;
      P.indoors = !S.found;
      // seen going in? (a sighting in the last moment, or the door hangs open in view)
      const seen = !!wanted && wanted.level > 0 && wanted.clock - wanted.lastSeenT < 1.2;
      if (wanted && wanted.level > 0) {
        S.suspect = S.suspect || seen;
        if (!S.found) {
          this.stats.hides++;
          this.hud?.alert?.(t(S.suspect ? 'THEY SAW YOU GO IN' : 'HIDING · OUT OF SIGHT'), S.suspect ? 'crit' : 'warn', 2.6);
        }
      } else if (S.visits === 1 || Math.random() < 0.3) this._greet(to);
    } else {
      P.indoors = false;
      if (from) { const S = this.st(from); S.checkT = 0; if (!wanted || wanted.level === 0) { S.suspect = false; S.found = false; } }
    }
  }

  // ------------------------------------------------------------------ doors
  _buildDoorKit() {
    this.doorGlass = new THREE.MeshStandardMaterial({ color: 0x9cc6dc, metalness: 0.4, roughness: 0.08, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
    this.doorFrame = new THREE.MeshStandardMaterial({ color: 0x2c2f33, metalness: 0.85, roughness: 0.35 });
    this.doorHandle = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 1, roughness: 0.2 });
  }
  _newDoor() {
    const group = new THREE.Group();
    const leaves = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      const w = 1.14, h = 2.76;
      const glass = new THREE.Mesh(new THREE.BoxGeometry(w - 0.12, h - 0.14, 0.03), this.doorGlass);
      glass.position.set(-s * w / 2, h / 2, 0); glass.renderOrder = 2;
      const fr = new THREE.Group();
      for (const [x, y, sx, sy] of [[-s * 0.03, h / 2, 0.06, h], [-s * (w - 0.03), h / 2, 0.06, h], [-s * w / 2, 0.05, w, 0.1], [-s * w / 2, h - 0.04, w, 0.08]]) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, 0.06), this.doorFrame); m.position.set(x, y, 0); fr.add(m);
      }
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.6, 0.12), this.doorHandle);
      handle.position.set(-s * (w - 0.12), 1.05, 0);
      pivot.add(glass, fr, handle);
      group.add(pivot);
      return { pivot, s, w };
    });
    group.visible = false;
    this.scene.add(group);
    return { group, leaves, u: null };
  }

  _solid(u, on) {
    const c = u.door; if (!c) return;
    const S = this.st(u);
    if (S.solid === on) return;
    S.solid = on;
    if (on) { c.min.y = 0; c.max.y = u.doorTop ?? 2.86; } else { c.min.y = -60; c.max.y = -59; }
  }

  // E on a door
  toggleDoor(u, open = null) {
    const S = this.st(u);
    const want = open ?? (S.want ? 0 : 1);
    if (want === S.want) return;
    if (S.jam && !want) return;
    S.want = want; S.awayT = 0;
    audio.doorSlide?.(this.toWorld(u, u.doorA, 0, 1.5, _w), !!want);
  }

  _doors(dt, near) {
    const pp = this.player.position, cam = this.camera?.position || pp;
    const L = {};
    // state for shops in range
    for (const u of near) {
      if (!u.st) continue;
      const S = u.st;
      if (S.want && !S.jam) {   // swing shut a few seconds after the player walks away from it
        this.local(u, pp.x, pp.z, L);
        const away = Math.hypot(L.a - u.doorA, L.o) > 3.2;
        S.awayT = away ? S.awayT + dt : 0;
        if (S.awayT > 3) { S.want = 0; audio.doorSlide?.(this.toWorld(u, u.doorA, 0, 1.5, _w), false); }
      }
      const k = Math.sign(S.want - S.open) * Math.min(Math.abs(S.want - S.open), dt * 2.4);
      S.open += k;
      this._solid(u, S.open < 0.2);
    }
    // visuals: the nearest shops to the camera that are open or close by
    const vis = near.filter((u) => Math.hypot(u.x - cam.x, u.z - cam.z) < DOOR_R).sort((a, b) => Math.hypot(a.x - cam.x, a.z - cam.z) - Math.hypot(b.x - cam.x, b.z - cam.z)).slice(0, MAX_DOORS);
    for (const D of this.doors) if (D.u && !vis.includes(D.u)) { D.u.st && (D.u.st.door = null); D.u = null; D.group.visible = false; }
    for (const u of vis) {
      const S = this.st(u);
      let D = S.door;
      if (!D) {
        D = this.doors.find((d) => !d.u) || (this.doors.length < MAX_DOORS ? (this.doors.push(this._newDoor()), this.doors[this.doors.length - 1]) : null);
        if (!D) continue;
        D.u = u; S.door = D;
        this.toWorld(u, u.doorA, -0.15, ROOM_Y, D.group.position);
        D.group.rotation.y = u.yaw;
        D.group.scale.y = (u.doorTop ?? 2.86) / 2.9;
        for (const l of D.leaves) l.pivot.position.x = l.s * u.doorW / 2;
      }
      D.group.visible = true;
      const e = S.open * S.open * (3 - 2 * S.open);
      for (const l of D.leaves) l.pivot.rotation.y = -l.s * e * 1.45;
    }
  }

  // ------------------------------------------------------------------ hideout
  _hideout(dt, u, w) {
    const S = this.st(u), P = this.player;
    if (!w || w.level === 0) { S.suspect = false; S.checkT = 0; if (S.found) { S.found = false; S.jam = false; P.indoors = true; } return; }
    if (S.found || !S.suspect) return;
    // ground units (officers on foot, or a car pulling up: its crew checks) close to this door search the shop
    const door = this.toWorld(u, u.doorA, 0.8, 0, _v);
    let close = null;
    for (const e of w.deps.enemies.list) {
      if (!e.wanted || !e.alive || e.position.y - this.world.groundHeight(e.position.x, e.position.z) > 4) continue;
      if (Math.hypot(e.position.x - door.x, e.position.z - door.z) < (e.wanted.vehicle ? SEARCH_R_CAR : SEARCH_R)) { close = e; break; }
    }
    S.checkT = close ? S.checkT + dt : Math.max(0, S.checkT - dt * 0.5);
    if (S.checkT > SEARCH_T * 0.5 && S.checkT - dt <= SEARCH_T * 0.5) w.radio?.('Units at the store entrance. Going in.');
    if (S.checkT < SEARCH_T) return;
    // found: the door is forced open and held, the pursuit resumes at the shop
    S.found = true; S.jam = true; S.want = 1;
    audio.doorSlide?.(door, true);
    P.indoors = false;   // sight lines count again (through the doorway; tinted glass still blocks)
    w.reveal?.(P.position);
    w.radio?.('Suspect located inside the store!', 'DISPATCH', true);
    this.hud?.alert?.(t('FOUND · THEY ARE COMING IN'), 'crit', 2.6);
    this.stats.found++;
    for (const n of this.npcs) if (n.role === 'customer') { n.a.mode = 'hide'; n.scared = 99; }
  }

  // ------------------------------------------------------------------ lights
  _light(u) {
    if (!this.tower) return;
    const T = this.tower;
    if (T.room) { T.lend = null; return; }
    const c = new THREE.Color().setRGB(...u.type.light);
    const top = (u.ceilY ?? u.h - 1.25) - 0.15;
    const L = (T._shopLend ||= { key: { pos: new THREE.Vector3(), target: new THREE.Vector3(), color: new THREE.Color() }, fill: { pos: new THREE.Vector3(), target: new THREE.Vector3(), color: new THREE.Color() } });
    this.toWorld(u, 0, -u.dep * 0.55, top, L.key.pos); this.toWorld(u, 0, -u.dep * 0.55, 0, L.key.target);
    this.toWorld(u, u.doorA, -0.8, top, L.fill.pos); this.toWorld(u, -u.doorA * 0.5, -u.dep + 0.5, 0.8, L.fill.target);
    L.key.color.copy(c); L.fill.color.copy(c).lerp(new THREE.Color(0.85, 0.9, 1), 0.3);
    L.key.intensity = 5; L.fill.intensity = 2; L.key.angle = 1.3; L.fill.angle = 1.0; L.key.distance = 22; L.fill.distance = 20;
    T.lend = L;
  }

  // ------------------------------------------------------------------ collisions
  _pushOut(u) {
    const P = this.player, p = P.position, plan = planRoom(u), rad = suitRadius(P.def) * 0.8;
    const L = this.local(u, p.x, p.z);
    let { a, o } = L, moved = false;
    if (p.y > ROOM_Y + 2.1) return;
    for (const b of plan.blocks) {
      const ca = Math.max(b.a0, Math.min(a, b.a1)), co = Math.max(b.o0, Math.min(o, b.o1));
      const da = a - ca, dO = o - co, d = Math.hypot(da, dO);
      if (d >= rad) continue;
      if (d > 1e-4) { a = ca + (da / d) * rad; o = co + (dO / d) * rad; }
      else {   // centre inside the box: leave by the nearest side
        const m = [a - b.a0, b.a1 - a, o - b.o0, b.o1 - o], i = m.indexOf(Math.min(...m));
        if (i === 0) a = b.a0 - rad; else if (i === 1) a = b.a1 + rad; else if (i === 2) o = b.o0 - rad; else o = b.o1 + rad;
      }
      moved = true;
    }
    for (const n of this.npcs) {   // don't walk through people
      const l = this.local(u, n.a.position.x, n.a.position.z);
      const da = a - l.a, dO = o - l.o, d = Math.hypot(da, dO), m = rad + 0.3;
      if (d < m && d > 1e-4) { a = l.a + (da / d) * m; o = l.o + (dO / d) * m; moved = true; }
    }
    if (!moved) return;
    const y = p.y;
    this.toWorld(u, a, o, y, p);
    const hv = P.velocity; hv.multiplyScalar(0.6);
  }

  // ------------------------------------------------------------------ people
  _populate(u) {
    for (const n of this.npcs) { n.a.group.visible = false; this.freeNpc.push(n); }
    this.npcs.length = 0;
    for (const s of this.tvs) s.mesh.visible = false;
    this.active = u;
    if (!u) return;
    const plan = planRoom(u), S = this.st(u);
    const hour = Math.random();   // crowd varies per visit
    const spawn = (role, x, z, face, mode, style, n = null) => {
      if (this.npcs.length >= MAX_NPC) return null;
      const N = this.freeNpc.pop() || this._newNpc();
      const a = N.a;
      dressRig(a.rig, lookOf('civ', style, { n }));
      a.group.position.set(x, ROOM_Y + 1.1, z);
      a.group.rotation.y = Math.atan2(-face[0], -face[1]);
      a.group.visible = true;
      a.mode = mode;
      initAnim(a);
      Object.assign(N, { role, home: new THREE.Vector3(x, 0, z), face, yaw0: a.group.rotation.y, mode0: mode, t: Math.random() * 6, talkT: 0, scared: 0, dir: 1, span: 0 });
      this.npcs.push(N);
      return N;
    };
    // staff at their posts
    plan.staff.forEach((s, i) => {
      const [x, z] = this._xz(u, s.a, s.o);
      const f = faceWorld(u, ...s.face);
      const style = s.role === 'mechanic' ? 'worker' : s.role === 'teller' || s.role === 'sales' ? 'office' : s.role === 'pharmacist' ? 'tech' : 'shop';
      const N = spawn('staff', x, z, f, s.role === 'cook' || s.role === 'mechanic' ? 'work' : 'idle', style, (Math.floor(u.seed * 97) + i) % 12);
      if (N) N.post = s;
    });
    // customers: seated diners, browsers at the shelves
    const seats = plan.seats.slice(), spots = plan.spots.slice();
    const r = mulberry32(Math.floor(u.seed * 1e6) + S.visits * 7);
    const nSeat = Math.min(seats.length, Math.round(seats.length * (0.25 + hour * 0.35)));
    shuffle(seats, r); shuffle(spots, r);
    for (let i = 0; i < nSeat; i++) { const s = seats[i]; const [x, z] = this._xz(u, s.a, s.o); spawn('customer', x, z, faceWorld(u, ...s.face), 'sit', 'any'); }
    const nSpot = Math.min(spots.length, 1 + Math.floor(hour * 3));
    for (let i = 0; i < nSpot; i++) {
      const s = spots[i]; const [x, z] = this._xz(u, s.a, s.o);
      const N = spawn('customer', x, z, faceWorld(u, ...s.face), 'idle', 'any');
      if (N) { N.span = 0.6; N.along = faceWorld(u, s.face[1], -s.face[0]); }   // shuffle along the shelf
    }
    // TVs
    plan.tvs.forEach((tv, i) => {
      const m = this.tvs[i] || this._newTv(i);
      const S2 = this.st(u);
      S2.tv ||= plan.tvs.map(() => Math.random() < 0.85);
      this.toWorld(u, tv.a + tv.face[0] * 0.02, tv.o + tv.face[1] * 0.02, ROOM_Y + tv.y, m.mesh.position);
      m.mesh.rotation.y = Math.atan2(...faceWorld(u, ...tv.face));
      m.mesh.scale.set(tv.w, tv.h, 1);
      m.mesh.visible = true;
      m.on = S2.tv[i];
      m.mesh.material = m.on ? this.tvOn : this.tvOff;
    });
  }

  _xz(u, a, o) { const s = Math.sin(u.yaw), c = Math.cos(u.yaw); return [u.x + c * a + s * o, u.z - s * a + c * o]; }

  _newNpc() {
    const rig = makeRig(), g = new THREE.Group();
    g.add(rig.root);
    this.scene.add(g);
    const a = { group: g, position: g.position, pool: 'civ', rig, mode: 'idle', an: null };
    return { a };
  }

  _people(dt, u, w) {
    const P = this.player, pp = P.position;
    const level = w?.level || 0, S = this.st(u);
    const ctx = { player: P, world: this.world };
    for (const N of this.npcs) {
      const a = N.a;
      N.t += dt;
      const dx = pp.x - a.position.x, dz = pp.z - a.position.z, d = Math.hypot(dx, dz);
      const inHere = this.inside === u;
      if (N.role === 'staff') {
        N.talkT = Math.max(0, N.talkT - dt);
        let mode = N.mode0;
        if (inHere && level >= 2 && !S.found) mode = 'plead';
        else if (N.talkT > 0) mode = 'talk';
        else if (inHere && d < 4 && N.mode0 !== 'work') mode = 'idle';
        a.mode = mode;
        // face the player when he is close (cooks keep working)
        const yawT = inHere && d < 5 && (N.mode0 !== 'work' || N.talkT > 0) ? Math.atan2(-dx, -dz) : N.yaw0;
        a.group.rotation.y += angDiff(yawT, a.group.rotation.y) * Math.min(1, dt * 4);
      } else {
        if (inHere && level >= 3) N.scared = 2;
        N.scared = Math.max(0, N.scared - dt);
        if (N.scared > 0 && N.mode0 !== 'sit') a.mode = 'hide';
        else if (N.scared > 0) a.mode = 'sit';
        else if (inHere && level > 0) a.mode = N.mode0 === 'sit' ? 'sit' : 'watch';
        else a.mode = N.mode0;
        // browsers drift along the shelf, then pause
        if (N.span && a.mode === 'idle') {
          const k = Math.sin(N.t * 0.35) * N.span;
          a.position.x = N.home.x + N.along[0] * k;
          a.position.z = N.home.z + N.along[1] * k;
        }
        // seated / browsing people glance at the suit
        const look = inHere && d < 3.5 ? Math.atan2(-dx, -dz) : N.yaw0;
        const lim = a.mode === 'sit' ? 0 : 1;
        a.group.rotation.y += angDiff(look, a.group.rotation.y) * Math.min(1, dt * 2.5) * lim;
      }
      animateActor(a, dt, ctx, d * d);
    }
  }

  // ------------------------------------------------------------------ TVs
  _buildTvKit() {
    const c = document.createElement('canvas'); c.width = 256; c.height = 144;
    this.tvCanvas = c; this.tvCtx = c.getContext('2d');
    this.tvTex = new THREE.CanvasTexture(c); this.tvTex.colorSpace = THREE.SRGBColorSpace;
    this.tvOn = new THREE.MeshBasicMaterial({ map: this.tvTex, color: 0x9a9a9a });   // dimmed: screens light the room, they don't blaze
    this.tvOff = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.15, metalness: 0.6 });
    this.tvGeo = new THREE.PlaneGeometry(1, 1);
    this._tvT = 0; this._tvFrame = 0;
  }
  _newTv(i) {
    const mesh = new THREE.Mesh(this.tvGeo, this.tvOff);
    mesh.visible = false;
    this.scene.add(mesh);
    return (this.tvs[i] = { mesh, on: false });
  }
  _tvTick(dt) {
    if (!this.tvs.some((s) => s.mesh.visible && s.on)) return;
    this._tvT += dt;
    if (this._tvT < 0.12) return;
    this._tvT = 0; this._tvFrame++;
    const g = this.tvCtx, f = this._tvFrame, w = this.wanted();
    const lvl = w?.level || 0;
    // a news channel: studio gradient, a moving bar chart / skyline, a ticker that knows about you
    const grd = g.createLinearGradient(0, 0, 256, 144);
    grd.addColorStop(0, lvl ? '#4a0d12' : '#0c2a4a'); grd.addColorStop(1, lvl ? '#1a0306' : '#06121f');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 144);
    for (let i = 0; i < 12; i++) { const h = 20 + 40 * (0.5 + 0.5 * Math.sin(f * 0.07 + i * 1.3)); g.fillStyle = lvl ? 'rgba(255,90,70,0.5)' : 'rgba(120,200,255,0.45)'; g.fillRect(14 + i * 19, 110 - h, 12, h); }
    g.fillStyle = '#ffffff'; g.font = 'bold 15px Arial'; g.textBaseline = 'top';
    g.fillText(lvl ? t('BREAKING NEWS') : t('CITY NEWS · LIVE'), 10, 8);
    if (lvl) { g.fillStyle = '#ffd23f'; g.fillText('★'.repeat(lvl), 10, 28); }
    g.fillStyle = lvl ? '#c81e1e' : '#1f6fb2'; g.fillRect(0, 118, 256, 26);
    g.fillStyle = '#ffffff'; g.font = 'bold 13px Arial';
    const msg = lvl ? t('IRON MAN WANTED · POLICE PURSUIT DOWNTOWN · STAY INDOORS · ') : t('STARK INDUSTRIES SHARES UP · CLEAR SKIES TONIGHT · TRAFFIC MOVING · ');
    const x = -((f * 3) % (g.measureText(msg).width || 1));
    g.fillText(msg + msg, x, 124);
    this.tvTex.needsUpdate = true;
  }
  toggleTv(u, i) {
    const plan = planRoom(u), S = this.st(u);
    S.tv ||= plan.tvs.map(() => true);
    const idx = i < 0 ? plan.tvs.map((_, k) => k) : [i];
    const on = !idx.every((k) => S.tv[k]);
    for (const k of idx) { S.tv[k] = on; const m = this.tvs[k]; if (m && this.active === u) { m.on = on; m.mesh.material = on ? this.tvOn : this.tvOff; } }
    audio.ui?.(on ? 900 : 500, 0.25);
    return on;
  }

  // ------------------------------------------------------------------ interaction
  _interaction(near) {
    const P = this.player, pp = P.position;
    if (!P.grounded && pp.y - this.world.groundHeight(pp.x, pp.z) > 1.5) return null;
    const L = {};
    // a door within reach (inside or out)
    let best = null, bd = 2.2;
    for (const u of near) {
      this.local(u, pp.x, pp.z, L);
      const d = Math.hypot(L.a - u.doorA, L.o);
      if (d < bd && Math.abs(L.a - u.doorA) < u.doorW / 2 + 0.8) { bd = d; best = u; }
    }
    if (best) {
      const S = this.st(best);
      const name = best.type.name;
      if (S.jam) return null;
      return { kind: 'door', u: best, label: `${S.want ? t('CLOSE DOOR') : t('OPEN DOOR')} · ${name}` };
    }
    const u = this.inside;
    if (!u) return null;
    const plan = planRoom(u);
    this.local(u, pp.x, pp.z, L);
    // staff within talking range
    let sb = null, sd = 1.9;
    for (const N of this.npcs) {
      if (N.role !== 'staff') continue;
      const l = this.local(u, N.a.position.x, N.a.position.z);
      const d = Math.hypot(L.a - l.a, L.o - l.o);
      if (d < sd) { sd = d; sb = N; }
    }
    let ab = null, ad = Infinity;
    for (const A of plan.acts) {
      const d = Math.hypot(L.a - A.a, L.o - A.o);
      if (d < A.r && d < ad) { ad = d; ab = A; }
    }
    if (ab && ab.kind === 'counter') return { kind: 'counter', u, act: ab, staff: sb || this._staffNear(u, ab), label: t(ab.label) };
    if (sb && (!ab || sd < ad)) return { kind: 'talk', u, staff: sb, label: t('TALK') };
    if (ab) {
      let label = t(ab.label);
      if (ab.kind === 'tv') { const S = this.st(u); const on = ab.tv < 0 ? (S.tv || []).some(Boolean) : S.tv?.[ab.tv]; label = `${t(on ? 'TURN OFF' : 'TURN ON')} · ${label}`; }
      return { kind: ab.kind, u, act: ab, label };
    }
    return null;
  }
  _staffNear(u, A) {
    let b = null, bd = Infinity;
    for (const N of this.npcs) {
      if (N.role !== 'staff') continue;
      const l = this.local(u, N.a.position.x, N.a.position.z), d = Math.hypot(l.a - A.a, l.o - A.o);
      if (d < bd) { bd = d; b = N; }
    }
    return b;
  }

  // E pressed: true when consumed
  interact() {
    const n = this.near, P = this.player;
    if (!n) return false;
    const u = n.u, cat = u.type.cat;
    const say = (key, who) => this._say(u, key, who);
    switch (n.kind) {
      case 'door': {
        if (suitRadius(P.def) > 1.1) { this.hud?.jarvis?.(t("That armor won't fit through a shop door, sir."), 'JARVIS'); return true; }
        this.toggleDoor(u);
        return true;
      }
      case 'counter': {
        if (n.staff) n.staff.talkT = 3;
        const S = this.st(u), w = this.wanted();
        if (w && w.level > 0) { say('scared', n.staff); return true; }
        const perk = PERK[cat];
        if (perk && this._clock() - S.perkT > 90) {
          S.perkT = this._clock();
          if (perk.hp) P.health = Math.min(P.def.stats.maxHealth, P.health + P.def.stats.maxHealth * perk.hp);
          if (perk.en) P.energy = Math.min(P.def.stats.maxEnergy, P.energy + P.def.stats.maxEnergy * perk.en);
          say('serve', n.staff);
          this.hud?.alert?.(t(perk.label), 'warn', 1.8);
          audio.ui?.(1100, 0.3);
        } else say('counter', n.staff);
        return true;
      }
      case 'talk': {
        n.staff.talkT = 3;
        const w = this.wanted();
        say(w && w.level > 0 ? 'scared' : 'talk', n.staff);
        return true;
      }
      case 'tv': {
        const on = this.toggleTv(u, n.act.tv);
        if (on && Math.random() < 0.5) this.hud?.jarvis?.(t(this.wanted()?.level ? 'You are the top story, sir. Again.' : 'Local news. Nothing that needs the suit, for once.'), 'JARVIS');
        return true;
      }
      case 'atm': this.hud?.jarvis?.(t(pick(LINES.atm)), 'JARVIS'); audio.ui?.(1000, 0.25); return true;
      case 'fitting': this.hud?.jarvis?.(t(pick(LINES.fitting)), 'JARVIS'); return true;
      case 'device': this.hud?.jarvis?.(t(pick(LINES.device)), 'JARVIS'); return true;
      case 'car': this.hud?.jarvis?.(t(pick(cat === 'garage' ? LINES.repair : LINES.car)), 'JARVIS'); return true;
      case 'look': this.hud?.jarvis?.(t(pick(LINES.look[n.act.what] || LINES.look.grocery)), 'JARVIS'); return true;
      default: return false;
    }
  }

  _say(u, key, N) {
    const set = LINES[u.type.cat] || LINES.generic;
    const list = set[key] || LINES.generic[key] || LINES.generic.talk;
    const who = N ? t(N.post?.role ? roleName(N.post.role) : 'CLERK') : u.type.name;
    this.hud?.jarvis?.(t(pick(list)), `${u.type.name} · ${who}`);
    audio.ui?.(700, 0.12);
  }

  _greet(u) {
    const set = LINES[u.type.cat] || LINES.generic;
    this.hud?.jarvis?.(t(pick(set.hello || LINES.generic.hello)), `${u.type.name}`);
  }

  _clock() { return performance.now() / 1000; }

  _claimE(on) {
    const c = Input.current?.claim; if (!c) return;
    if (on) { c.add('KeyE'); this._claimed = true; } else if (this._claimed) { c.delete('KeyE'); this._claimed = false; }
  }

  // HUD: prompt text and the location tag
  prompt() { return this.near ? this.near.label : ''; }
  tag() {
    const u = this.inside;
    if (!u) return '';
    return `${u.type.name}${u.type.sub ? ' · ' + t(u.type.sub.toUpperCase()) : ''} · ${t(CAT_LABEL[u.type.cat] || 'SHOP')}`;
  }

  // dev / tests
  debug() {
    return { shops: this.shops.length, inside: this.inside?.id ?? null, active: this.active?.id ?? null, npcs: this.npcs.length, doors: this.doors.filter((d) => d.u).length, near: this.near?.kind || null, ...this.stats };
  }
}

const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const pick = (l) => l[Math.floor(Math.random() * l.length)];
function shuffle(a, r) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t2 = Math.imul(a ^ (a >>> 15), 1 | a); t2 = (t2 + Math.imul(t2 ^ (t2 >>> 7), 61 | t2)) ^ t2; return ((t2 ^ (t2 >>> 14)) >>> 0) / 4294967296; }; }
const roleName = (r) => ({ cashier: 'CASHIER', cook: 'COOK', sales: 'SALES', pharmacist: 'PHARMACIST', teller: 'TELLER', mechanic: 'MECHANIC' }[r] || 'CLERK');

// ---------------------------------------------------------------------------
// Robberies. Venues: bank, jeweller, tech store, shop, warehouse, armored truck.
// Sequence (time based, so it also advances while the player is far away):
//   1. the crew arrives by car          2. some go inside, lookouts stay out
//   3. hostages / civilians threatened  4. vault opened, goods taken
//   5. the hero is told (marker / call) 6. if they notice him they try to flee
// Once engaged each criminal picks a behaviour: surrender, flee to the car,
// hold a hostage as a shield, call reinforcements, or hide in the venue.
// Optional goals: hostages unharmed, venue undamaged, civilian cars intact, time.
// If the crew gets away by car the robbery turns into a pursuit.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { Driver } from '../crime/driver.js';
import { crewTick, setBhv, neutral, enterVenue, leaveVenue, freeHostage, sendOnBridge , keepOut } from '../crime/crew.js';
import { civSet, civTick, scareCrowd } from '../crime/civ.js';
import { installHooks, onBlast, findDoor, vehiclesLost } from '../crime/hooks.js';
import { gangAt, hit as gangHit, crewFactor, GANGS, dressCar, undressCar } from '../crime/gangs.js';
import { findOpenGround } from '../crime/ground.js';
import { addAftermath, comment, neglect } from '../crime/aftermath.js';

const VENUES = {
  bank: { name: 'BANK ROBBERY', desc: 'Armed men are emptying the vault of a bank. Hostages are on the floor.', car: 'crew', chase: 'crew', crew: [3, 5], hostages: [2, 3], color: 0x4a7dff, loot: 'vault', credits: 110 },
  jeweler: { name: 'JEWELLERY HEIST', desc: 'A crew is smashing the display cases of a jewellery store.', car: 'crew', chase: 'crew', crew: [2, 4], hostages: [1, 2], color: 0xe35bd8, loot: 'cases', credits: 85 },
  tech: { name: 'TECH STORE RAID', desc: 'Thieves are loading prototype hardware out of a tech store.', car: 'crew', chase: 'crew', crew: [2, 4], hostages: [1, 2], color: 0x3fe0ff, loot: 'crates', credits: 95 },
  shop: { name: 'STOREFRONT HOLDUP', desc: 'An armed crew is hitting a corner store.', car: 'sedan', chase: 'stolen', crew: [2, 3], hostages: [1, 2], color: 0xffc14a, loot: 'till', credits: 60 },
  warehouse: { name: 'WAREHOUSE THEFT', desc: 'Armed men are loading a stolen shipment onto a truck at a depot.', car: 'truck', chase: 'truck', crew: [3, 4], hostages: [1, 1], color: 0xff8a3a, loot: 'crates', credits: 90 },
  armored: { name: 'ARMORED TRUCK HEIST', desc: 'A cash-in-transit truck was blown open on the street.', car: 'truck', chase: 'truck', crew: [3, 4], hostages: [2, 2], color: 0x9aa6b2, loot: 'cash', credits: 120, truck: true },
};
const BY_REGION = {
  financial: { bank: 0.5, jeweler: 0.15, tech: 0.15, armored: 0.2 }, commercial: { jeweler: 0.3, shop: 0.3, tech: 0.2, armored: 0.2 },
  tech: { tech: 0.55, bank: 0.2, armored: 0.25 }, industrial: { warehouse: 0.7, armored: 0.3 },
  residential: { shop: 0.6, jeweler: 0.2, armored: 0.2 }, suburb: { shop: 0.7, armored: 0.3 }, leisure: { shop: 0.5, jeweler: 0.3, armored: 0.2 }, tower: { bank: 0.6, jeweler: 0.4 },
};
const DOOR_G = new THREE.BoxGeometry(2.4, 3.2, 0.35), CRATE = new THREE.BoxGeometry(1.1, 0.9, 1.1);
const BAG = new THREE.SphereGeometry(0.42, 7, 6), BAG_M = new THREE.MeshStandardMaterial({ color: 0x2b6b3a, roughness: 0.9 });
const _d = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a), ri = (a, b) => Math.floor(rnd(a, b + 1));

function pickVenue(region, forced) {
  if (forced && VENUES[forced]) return forced;
  const w = BY_REGION[region] || BY_REGION.commercial;
  let t = Math.random();
  for (const k in w) if ((t -= w[k]) <= 0) return k;
  return 'shop';
}

export default registerType({
  id: 'holdup', name: 'ARMED ROBBERY', category: 'crime', scale: 'small',
  weight: 1.3, cooldown: 80, par: 75, radius: 105, difficulty: 1, maxConcurrent: 2,
  regions: { commercial: 1.6, financial: 1.4, tower: 0.9, residential: 0.9, leisure: 0.9, tech: 1, industrial: 0.9, suburb: 0.7 },
  time: (h) => (h >= 19 || h < 5 ? 1.6 : 1),
  weather: { rain: 0.8, storm: 0.7 },
  rewards: { credits: 80, components: 1, database: 'crime_report_holdup' },
  rewardsFor(ev, form) {
    const V = VENUES[ev.data.venue] || VENUES.shop;
    const base = { ...ev.rewards, credits: V.credits };
    if (ev.data.venue === 'bank' || ev.data.venue === 'armored') base.components = 2;
    return form === 'partial' ? { ...base, credits: Math.round(base.credits * 0.6) } : base;
  },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 330, 1100),

  create(ev, ctx, params) {
    const region = regionOf(ev.pos.x, ev.pos.z), venue = pickVenue(region, params.venue), V = VENUES[venue];
    const gang0 = params.gang || null;
    const n = params.n ?? Math.max(2, Math.round(Math.min(V.crew[1] + 1, ri(V.crew[0], V.crew[1]) + (ev.difficulty > 2 ? 1 : 0)) * crewFactor(gang0 || gangAt(region)?.id)));
    const door = findDoor(ctx.world, ev.pos, 55);
    const gg = gangAt(region), gang = params.gang || (gg && Math.random() < 0.55 ? gg.id : null);
    ev.name = V.name; ev.desc = V.desc + (gang ? ` (${GANGS[gang].name})` : '');
    ev.data = {
      venue, door, road: { x: ev.pos.x, z: ev.pos.z }, t: params.skipArrival ? 20 : 0, phase: params.skipArrival ? 'loot' : 'arrive',
      total: n, alive: n, left: n, hostages: ri(V.hostages[0], V.hostages[1]), hostLost: 0, hostSaved: 0, alerted: false, aT: 0,
      gang, lootEnd: rnd(55, 85), integrity: 100, blasts: 0, vehLost: 0, reinf: 0, boarded: 0, depart: false, escFoot: 0, skill: Math.min(3, 1 + Math.floor(ev.difficulty / 2)),
    };
    ev.pos.set(door.x, ctx.world.groundHeight(door.x, door.z), door.z); ev.mpos.set(door.x, ev.pos.y + 12, door.z);
    ev.objectives = [
      { id: 'crew', text: 'Neutralize the crew', progress: `0/${n}` },
      { id: 'escape', text: "Don't let the getaway vehicle leave" },
      { id: 'host', text: 'Keep every hostage safe', optional: true },
      { id: 'dmg', text: 'Keep the venue undamaged', optional: true },
      { id: 'veh', text: 'Do not destroy civilian vehicles', optional: true },
      { id: 'fast', text: 'Finish within 90 s of engaging', optional: true },
    ];
    ev.rewards = { ...ev.def.rewards };
  },
  restore(ev) { const D = ev.data; if (D.phase === 'arrive') D.phase = 'enter'; D.left = D.left ?? D.alive; },

  spawn(ev, ctx) {
    installHooks(ctx);
    const D = ev.data, V = VENUES[D.venue], A = ctx.actors, E = ev.ent;
    E.crew = []; E.civs = []; E.host = []; E.by = []; E.reinf = []; E.props = []; E.seen = new WeakSet(); E.unblast = onBlast((pos, r) => this._blast(ev, pos, r)); E.sfx = 0; E.t = 0;
    // venue props: door slab (glows while the vault is open) + take bags
    const door = new THREE.Mesh(DOOR_G, new THREE.MeshStandardMaterial({ color: 0x1b2230, emissive: V.color, emissiveIntensity: 0.4 }));
    door.position.set(D.door.x, ev.pos.y + 1.6, D.door.z); door.rotation.y = Math.atan2(D.door.nx, D.door.nz);
    ctx.scene.add(door); E.props.push(door); E.door = door;
    // getaway vehicle
    const car = A.car(V.car); car.label = V.truck ? 'ARMORED TRUCK' : V.car === 'truck' ? 'GETAWAY TRUCK' : 'GETAWAY CAR';
    if (D.gang) dressCar(car, D.gang);
    E.car = car; E.parkYaw = Math.atan2(-D.door.nz, -D.door.nx) + Math.PI / 2;
    const parkAt = { x: D.road.x, z: D.road.z };
    if (D.phase === 'arrive') {
      const nodes = ctx.world.layout.nodes.filter((n) => { const d = Math.hypot(n.x - parkAt.x, n.z - parkAt.z); return d > 110 && d < 260 && !ctx.world.isWater?.(n.x, n.z); });
      const n0 = nodes.length ? nodes[(Math.random() * nodes.length) | 0] : { x: parkAt.x + 120, z: parkAt.z };
      E.drv = new Driver(ctx.world, { x: n0.x, z: n0.z, skill: 2, vmax: 0.8, goal: parkAt });
      E.drv.speed = 12;
    } else { E.drv = null; this._park(ev, ctx, car, parkAt); }
    car.onHit = () => { if (car.health < car.maxHealth * 0.45) D.carDown = true; };
    if (V.truck) car.alive = true;
    // crew: roles split between inside / lookouts
    const base = E.drv ? new THREE.Vector3(D.road.x, 0, D.road.z) : car.position;
    const alive = D.left;
    for (let i = 0; i < alive; i++) {
      const t = A.thug({ leader: i === 0 && D.total > 3, tint: D.gang ? GANGS[D.gang].color : null, look: D.gang ? 'gang' : D.venue === 'armored' ? 'merc' : (i % 3 === 2 ? 'common' : 'robber') });
      const a = rnd(0, 6.28);
      A.place(t, base.x + Math.cos(a) * 5, base.z + Math.sin(a) * 5);
      t.role = i < Math.ceil(alive * 0.6) ? 'in' : 'out';
      t.shotT = 3 + Math.random() * 2;
      E.crew.push(t);
      if (E.drv) { t.group.visible = false; t.hidCar = true; ctx.enemies.list.splice(ctx.enemies.list.indexOf(t), 1); }
      else if (D.phase === 'loot' && t.role === 'in') { enterVenue(ctx, t); } else setBhv(t, 'idle');
      if (t.role === 'out' && !E.drv) this._post(ev, t, i);
    }
    // hostages + bystanders
    const hostN = D.phase === 'arrive' ? 0 : D.hostages - D.hostLost - D.hostSaved;
    for (let i = 0; i < hostN; i++) this._hostage(ev, ctx, i);
    if (D.phase !== 'arrive') this._bystanders(ev, ctx);
  },
  despawn(ev, ctx) {
    const E = ev.ent, A = ctx.actors;
    E.unblast?.(); E.unblast = null;
    for (const t of E.crew || []) A.release(t);
    for (const c of [...(E.civs || []), ...(E.host || []), ...(E.by || [])]) A.release(c);
    if (E.car) { E.car.onHit = null; undressCar(E.car); A.release(E.car); }
    for (const r of E.reinf || []) { undressCar(r.car); A.release(r.car); for (const t of r.thugs) A.release(t); }
    for (const p of E.props || []) ctx.scene.remove(p);
    E.crew = []; E.civs = []; E.host = []; E.by = []; E.reinf = []; E.props = []; E.car = null; E.drv = null;
  },

  _park(ev, ctx, car, at) {
    const D = ev.data, y = ctx.world.groundHeight(at.x, at.z);
    car.position.set(at.x, y + 1.1, at.z);
    car.group.rotation.y = Math.atan2(-D.door.nx, -D.door.nz) + Math.PI / 2; car.heading = car.group.rotation.y;
  },
  _post(ev, t, i) {                                  // lookouts stand on either side of the door
    const D = ev.data, side = i % 2 ? 1 : -1;
    t.position.x = D.door.x + D.door.nx * 4 - D.door.nz * 5 * side; t.position.z = D.door.z + D.door.nz * 4 + D.door.nx * 5 * side;
    t.position.y = ev.pos.y + 1.1;
  },
  _hostage(ev, ctx, i) {
    const D = ev.data, c = ctx.actors.civilian({ style: ({ bank: 'office', jeweler: 'shop', shop: 'shop', tech: 'tech', warehouse: 'worker' })[D.venue] || 'victim' }), a = (i - 0.5) * 1.1;
    const og = findOpenGround(ctx.world, D.door.x + D.door.nx * 4.5 - D.door.nz * a * 2.2, D.door.z + D.door.nz * 4.5 + D.door.nx * a * 2.2, 0.9, 24);   // street side only, never inside a building
    c.position.set(og.x, ctx.world.groundHeight(og.x, og.z) + 1, og.z);
    civSet(c, 'plead'); c.isHostage = true; c.home = c.position.clone();
    ev.ent.host.push(c);
  },
  _bystanders(ev, ctx) {
    const D = ev.data, n = ri(3, 5);
    for (let i = 0; i < n; i++) {
      const c = ctx.actors.civilian(), a = rnd(0, 6.28), r = rnd(22, 38);
      c.position.set(D.door.x + Math.cos(a) * r, 0, D.door.z + Math.sin(a) * r);
      c.position.y = ctx.world.groundHeight(c.position.x, c.position.z) + 1.0;
      c.home = c.position.clone();
      const m = Math.random();
      civSet(c, m < 0.4 ? 'photo' : m < 0.7 ? 'watch' : 'hide', { dest: new THREE.Vector3(D.door.x + D.door.nx * 2 + Math.cos(a) * 30 * 0 - D.door.nz * (i % 2 ? 14 : -14), 0, D.door.z + D.door.nz * 2 + D.door.nx * (i % 2 ? 14 : -14)) });
      c.from = new THREE.Vector3(D.door.x, 0, D.door.z);
      ev.ent.by.push(c);
    }
  },
  _blast(ev, pos, r) {
    const D = ev.data;
    if (ev.state !== 'active' || r < 16 || Math.hypot(pos.x - D.door.x, pos.z - D.door.z) > 30) return;
    D.blasts++; D.integrity = Math.max(0, 100 - D.blasts * 34);
  },

  frame(ev, dt, ctx) {
    this._frame(ev, dt, ctx);
    const E = ev.ent;
    keepOut(ctx, [...E.crew, ...E.host, ...E.by, ...E.civs]);
    keepOut(ctx, [E.car, ...E.reinf.map((r) => r.car)].filter(Boolean), 0.3, 2.6);
    keepOut(ctx, E.reinf.flatMap((r) => r.thugs));
  },
  _frame(ev, dt, ctx) {
    const E = ev.ent, D = ev.data, pl = ctx.player.position;
    E.t += dt;
    // arriving car
    if (E.drv && E.car) {
      const drv = E.drv, d = Math.hypot(drv.x - D.road.x, drv.z - D.road.z);
      drv.stopping = d < 46; drv.step(dt, null);
      const y = ctx.world.groundHeight(drv.x, drv.z) + 1.1;
      E.car.position.set(drv.x, y, drv.z); E.car.group.rotation.y = drv.h; E.car.heading = drv.h;
      if (E.t > 26 && !drv.stopping) { drv.x = D.road.x; drv.z = D.road.z; drv.speed = 0; drv.stopping = true; }
      if (drv.stopping && drv.speed < 0.4) { D.road = { x: drv.x, z: drv.z }; E.drv = null; D.t = Math.max(D.t, 8); this._arrived(ev, ctx); }
    }
    // door glow while the take is being cleared
    if (E.door) E.door.material.emissiveIntensity = D.phase === 'loot' ? 0.9 + Math.sin(E.t * 5) * 0.5 : D.phase === 'exit' ? 1.2 : 0.35;
    for (const t of E.crew) crewTick(ctx, t, dt, { origin: ev.pos, range: 100, escapeAt: E.car?.position, cover: D.door });
    for (const c of E.host) civTick(ctx, c, dt);
    for (const c of E.by) {
      if (D.alerted && (c.mode === 'photo' || c.mode === 'watch') && c.t > 0 && !c.spooked) { c.spooked = true; if (Math.random() < 0.6) civSet(c, 'flee', { from: _d.set(D.door.x, 0, D.door.z).clone() }); }
      civTick(ctx, c, dt);
    }
    for (const r of E.reinf) this._reinfStep(ev, ctx, r, dt);
    // smoke from the vault / venue damage
    E.sfx -= dt;
    if (E.sfx <= 0 && D.integrity < 100) { E.sfx = 0.2; _d.set(D.door.x, ev.pos.y + 2, D.door.z); ctx.fx.smoke(_d.clone(), new THREE.Vector3(0, 3, 0), 1.4, 0.3, 0.04); }
    void pl;
  },

  _arrived(ev, ctx) {
    const D = ev.data, E = ev.ent;
    D.phase = 'enter';
    for (const t of E.crew) { t.group.visible = true; if (!ctx.enemies.list.includes(t)) ctx.enemies.list.push(t); t.hidCar = false; ctx.actors.place(t, E.car.position.x + (Math.random() - 0.5) * 6, E.car.position.z + (Math.random() - 0.5) * 6); setBhv(t, 'idle'); }
    for (const t of E.crew) if (t.role === 'in') setBhv(t, 'walk', { dest: new THREE.Vector3(D.door.x, 0, D.door.z), onDone: (a) => enterVenue(ctx, a) }); else { const i = E.crew.indexOf(t); this._post(ev, t, i); }
    for (let i = 0; i < D.hostages; i++) this._hostage(ev, ctx, i);
    this._bystanders(ev, ctx);
    scareCrowd(ctx, ev.pos, 60);
  },

  // someone noticed the hero: lookouts open fire, the inside crew comes out with the take
  _alert(ev, ctx) {
    const D = ev.data, E = ev.ent;
    D.alerted = true; D.aT = ev.ent.t; D.phase = 'exit';
    scareCrowd(ctx, ev.pos, 90);
    for (const c of E.by) if (c.mode !== 'flee' && Math.random() < 0.7) civSet(c, Math.random() < 0.55 ? 'flee' : 'hide', { from: _d.set(D.door.x, 0, D.door.z).clone(), dest: c.dest });
    for (const t of E.crew) {
      if (t.role === 'out') { setBhv(t, 'fight'); continue; }
      t.exitIn = rnd(0.6, 3.2);
    }
    ctx.mgr.ui.toast('THEY SPOTTED YOU', 'The crew is scrambling.', 'crime');
  },
  _decide(ev, ctx, t) {
    const D = ev.data, E = ev.ent, A = ctx.actors;
    leaveVenue(ctx, t, D.door.x + D.door.nx * 2, D.door.z + D.door.nz * 2);
    const hostFree = E.host.filter((h) => !h.hostOf && !h.dead && h.mode !== 'cheer');
    const r = Math.random(), carOk = E.car && E.car.alive && !D.carDown && !D.depart;
    const callers = E.crew.filter((x) => x.bhv === 'call').length;
    if (t.leader && D.reinf === 0 && !callers && ev.difficulty >= 2 || (t.leader && D.reinf === 0 && Math.random() < 0.35)) {
      D.reinf = 1; setBhv(t, 'call', { onDone: () => this._callReinf(ev, ctx) });
    } else if (hostFree.length && r < 0.28) {
      const h = hostFree[0]; h.hostOf = t; t.hostage = h; civSet(h, 'hostage'); h.mode = 'hostage';
      setBhv(t, 'shield'); t.shieldT = 0;
      t.onHit = (amt) => { if (!t.hostage) return; t.health = Math.min(t.maxHealth, t.health + amt * (t.position.distanceTo(ctx.player.position) > 14 ? 0.65 : 0)); };   // hard to hit from afar
    } else if (carOk && r < 0.62) setBhv(t, 'flee', { dest: E.car.position });
    else if (r >= 0.78 && r < 0.9 && sendOnBridge(ctx, t)) { ctx.mgr.ui.toast('SUSPECT RUNNING FOR THE BRIDGE', 'Cut him off.', 'crime'); }
    else if (r < 0.78) { setBhv(t, 'hide', { dest: new THREE.Vector3(D.door.x - D.door.nx * 0.5, 0, D.door.z - D.door.nz * 0.5) }); t.onHide = true; enterVenue(ctx, t); t.hideT = rnd(4, 9); }
    else setBhv(t, 'fight');
    void A;
  },
  _callReinf(ev, ctx) {
    const D = ev.data, E = ev.ent, A = ctx.actors;
    D.reinf = 2;
    const cand = ctx.world.layout.nodes.filter((n) => { const d = Math.hypot(n.x - D.road.x, n.z - D.road.z); return d > 140 && d < 300 && !ctx.world.isWater?.(n.x, n.z); });
    const n0 = cand.length ? cand[(Math.random() * cand.length) | 0] : { x: D.road.x + 160, z: D.road.z };
    const car = A.car('crew'); car.label = 'REINFORCEMENT CAR'; if (D.gang) dressCar(car, D.gang);
    const drv = new Driver(ctx.world, { x: n0.x, z: n0.z, skill: 2, vmax: 0.9, goal: D.road }); drv.speed = 10;
    const r = { car, drv, thugs: [], dropped: false };
    car.onHit = () => { if (car.health < car.maxHealth * 0.4 && !r.dropped) r.stalled = true; };
    E.reinf.push(r);
    ctx.mgr.ui.toast('REINFORCEMENTS INBOUND', 'A gang car is racing in. Intercept it.', 'crime');
    ev.objectives.push({ id: 'reinf', text: 'Intercept the reinforcements', optional: true });
  },
  _reinfStep(ev, ctx, r, dt) {
    const D = ev.data;
    if (r.dropped) return;
    const d = Math.hypot(r.drv.x - D.road.x, r.drv.z - D.road.z);
    r.drv.stopping = d < 46 || r.stalled; r.drv.step(dt, null);
    r.car.position.set(r.drv.x, ctx.world.groundHeight(r.drv.x, r.drv.z) + 1.1, r.drv.z); r.car.group.rotation.y = r.drv.h; r.car.heading = r.drv.h;
    if (!r.car.alive || (r.drv.stopping && r.drv.speed < 0.6)) {
      r.dropped = true;
      if (r.car.alive) for (let i = 0; i < 2; i++) { const t = ctx.actors.thug({ look: 'merc' }); ctx.actors.place(t, r.car.position.x + (i ? 3 : -3), r.car.position.z + 2); setBhv(t, 'fight'); t.role = 'reinf'; r.thugs.push(t); ev.ent.crew.push(t); D.total++; D.left++; }
      else ctx.mgr.setObj(ev, 'reinf', { done: true });
      if (r.car.alive) ctx.mgr.setObj(ev, 'reinf', { done: false });
    }
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    D.t += dt;
    if (!ev.spawned) {                                  // virtual progress while the player is far
      if (D.phase === 'arrive' && D.t > 8) D.phase = 'enter';
      if (D.phase === 'enter' && D.t > 14) D.phase = 'loot';
      if (D.phase === 'loot' && D.t > D.lootEnd) D.phase = 'exit';
      return;
    }
    if (D.phase === 'enter' && E.crew.filter((t) => t.role === 'in').every((t) => t.inside || !t.alive)) D.phase = 'loot';
    // the hero engaged: they notice
    if (ev.state === 'active' && !D.alerted && D.phase !== 'arrive') this._alert(ev, ctx);
    if (ev.state === 'active' && !D.alerted && D.phase === 'arrive') D.t = Math.max(D.t, 7);
    if (D.phase === 'loot' && D.t > D.lootEnd) { D.phase = 'exit'; D.aT = E.t; for (const t of E.crew) if (t.role === 'in') t.exitIn = rnd(0.5, 2); }
    // inside crew comes out
    if (D.phase === 'exit') {
      for (const t of E.crew) {
        if (D.alerted && t.inside && t.alive && t.bhv !== 'hide') { t.exitIn = (t.exitIn ?? 1) - dt; if (t.exitIn <= 0 && !t.hideT) this._decide(ev, ctx, t); }
        if (t.inside && t.onHide) { t.hideT -= dt; if (t.hideT <= 0 || ctx.player.position.distanceTo(_d.set(D.door.x, ctx.player.position.y, D.door.z)) < 16) { t.onHide = false; leaveVenue(ctx, t, D.door.x + D.door.nx * 2, D.door.z + D.door.nz * 2); setBhv(t, Math.random() < 0.5 ? 'surrender' : 'fight'); } }
      }
      // unattended: the crew loads up and drives off
      if (!D.alerted && !D.depart) for (const t of E.crew) if (t.role === 'out' && t.alive && t.bhv === 'idle' && E.car) setBhv(t, 'flee', { dest: E.car.position });
      if (!D.alerted && !D.depart) for (const t of E.crew) if (t.inside && t.alive) { t.exitIn = (t.exitIn ?? 1) - dt; if (t.exitIn <= 0) { leaveVenue(ctx, t, D.door.x + D.door.nx * 2, D.door.z + D.door.nz * 2); setBhv(t, 'flee', { dest: E.car.position }); } }
    }
    // hostages / shields: a shield taker that is down frees his hostage; a taker that is not stopped kidnaps
    for (const t of E.crew) {
      if (t.hostage && !t.alive) { const h = freeHostage(ctx, t); if (h) { D.hostSaved++; ev.stats.civSaved++; civSet(h, 'cheer'); } }
      if (t.hostage && t.bhv === 'shield') { t.shieldT = (t.shieldT || 0) + dt; if (t.shieldT > 28) { const h = t.hostage; t.hostage = null; h.hostOf = null; h.dead = true; D.hostLost++; ev.stats.civLost++; setBhv(t, 'flee', { dest: E.car?.position }); civSet(h, 'flee'); m.setObj(ev, 'host', { text: 'A hostage was taken' }); } }
      if (t.arrested && t.hostage) { const h = freeHostage(ctx, t); if (h) { D.hostSaved++; civSet(h, 'cheer'); } }
    }
    for (const h of E.host) if (h.mode === 'plead' && !h.hostOf && h.position.distanceTo(ctx.player.position) < 9) { civSet(h, 'cheer'); }
    // roll-call
    const A = E.crew.filter((t) => !neutral(t)).length;
    D.left = A;
    const done = E.crew.filter((t) => t.arrested || (!t.alive && !t.escaped)).length, esc = E.crew.filter((t) => t.escaped).length;
    D.boarded = E.crew.filter((t) => t.escaped && t.fledCar).length;
    m.setObj(ev, 'crew', { progress: `${done}/${E.crew.length}` });
    for (const t of E.crew) if (t.escaped && !t.counted) { t.counted = true; if (t.dest && E.car && t.dest === E.car.position) { t.fledCar = true; D.boarded++; } else D.escFoot++; }
    D.vehLost += vehiclesLost(ctx, D.door.x, D.door.z, 110, E.seen);
    if (D.integrity < 100) m.setObj(ev, 'dmg', { text: 'Venue damaged' }); if (D.vehLost) m.setObj(ev, 'veh', { text: 'Civilian vehicle destroyed' });
    // getaway: everyone left is aboard, or the engine is running
    const aboard = E.crew.filter((t) => t.escaped && t.fledCar).length;
    if (aboard && A === 0 && E.car?.alive && !D.carDown && !D.depart) { D.depart = true; D.boarded = aboard; ctx.mgr.ui.toast('THE GETAWAY VEHICLE IS LEAVING', 'Pursue it.', 'crime'); }
    if (!D.depart && D.phase !== 'arrive' && A === 0 && E.crew.length && E.crew.every((t) => !t.inside)) {
      if (ev.state !== 'completed') {
        if (!(ev.tAct != null && m.time - ev.tAct <= 90)) {} else m.setObj(ev, 'fast', { done: true });
        m.setObj(ev, 'escape', { done: true });
        if (!D.hostLost && D.hostages) m.setObj(ev, 'host', { done: true });
        if (D.integrity === 100) m.setObj(ev, 'dmg', { done: true });
        if (!D.vehLost) m.setObj(ev, 'veh', { done: true });
        m.complete(ev, esc ? 'partial' : 'neutralized');
      }
    }
    void done;
  },

  onComplete(ev, form, st, ctx) {
    const D = ev.data, E = ev.ent;
    for (const c of [...E.host, ...E.by]) { civSet(c, 'cheer'); setTimeout?.(() => { if (c.mode === 'cheer') civSet(c, 'return', { dest: c.home }); }, 5000); }
    if (D.gang) gangHit(ctx.mgr, D.gang, form === 'partial' ? 3 : 6, 'operation');
    if (form === 'partial') neglect(ctx.mgr, ev, { x: D.door.x, z: D.door.z, gang: D.gang, strength: 3, why: 'the crew got away with it' });
    const V = VENUES[D.venue];
    if (D.venue !== 'armored') addAftermath(ctx.mgr, { kind: 'closed', x: D.door.x, z: D.door.z, nx: D.door.nx, nz: D.door.nz, ttl: 700, label: V.name.split(' ')[0] });
    if (D.integrity < 100) addAftermath(ctx.mgr, { kind: 'damage', x: D.door.x, z: D.door.z, ttl: 900 });
    comment(ctx.mgr, 'crime', ev);
  },

  // nobody came: the venue is shut and damaged for a while, the crew's gang grows
  onExpire(ev, ctx) {
    const D = ev.data, V = VENUES[D.venue];
    neglect(ctx.mgr, ev, { x: D.door.x, z: D.door.z, nx: D.door.nx, nz: D.door.nz, gang: D.gang, closed: D.venue !== 'armored', strength: 5, why: `${V.name.toLowerCase()} went unanswered` });
  },
  handoverPos(ev) { return ev.ent.car ? ev.ent.car.position : ev.pos; },
  transitions: [{
    to: 'chase',
    when: (ev) => ev.data.depart,
    params: (ev) => ({ n: Math.max(1, ev.data.boarded), kind: VENUES[ev.data.venue].chase, gang: ev.data.gang }),
  }],
});
void Driver; void civTick;

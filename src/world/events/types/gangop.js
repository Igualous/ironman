// ---------------------------------------------------------------------------
// Gang operations in their territory (each belongs to one organisation, see
// crime/gangs.js; crew size follows the gang's current strength):
//   extort   illegal collection: enforcers shake down a shopkeeper
//   fence    stolen technology changing hands: crates + cars; the cars leave if you dawdle
//   carjack  chop shop: stolen vehicles being stripped, crew defends the yard
//   arms     weapons transfer: a gang truck is loaded; if you dawdle it leaves and becomes a chase (chase.js, kind arms)
//   depot    clandestine depot: a guarded shed full of stock; destroy it or confiscate it (stay beside the crates)
//   invade   facility assault: the gang storms an installation and wears its integrity down; defend it
// Weights per gang live in crime/gangs.js. Ending one weakens the organisation. Taking the collector alive is an optional goal.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { findOpenGround } from '../crime/ground.js';

import { pickRoadSpot, regionOf } from '../spawner.js';
import { crewTick, setBhv, neutral } from '../crime/crew.js';
import { civSet, civTick, scareCrowd } from '../crime/civ.js';
import { findDoor } from '../crime/hooks.js';
import { GANGS, gangAt, crewFactor, hit, pickOp, dressCar, undressCar, empower } from '../crime/gangs.js';
import { neglect } from '../crime/aftermath.js';

const KINDS = {
  extort: { name: 'SHAKEDOWN', desc: 'Enforcers are collecting protection money from a shopkeeper.', n: 3, credits: 75, hit: 8 },
  fence: { name: 'STOLEN TECH EXCHANGE', desc: 'A gang is trading stolen technology out of two cars. Wreck the goods and stop them leaving.', n: 4, credits: 95, hit: 10 },
  arms: { name: 'ARMS TRANSFER', desc: 'A gang truck is being loaded with weapons. Take the crew and the crates before it rolls out.', n: 3, credits: 110, hit: 12 },
  depot: { name: 'HIDDEN DEPOT', desc: 'A guarded shed hides a gang stockpile. Destroy the stock or confiscate it.', n: 4, credits: 100, hit: 11 },
  invade: { name: 'FACILITY ASSAULT', desc: 'A gang is storming an installation. Drive them off before it is overrun.', n: 4, credits: 105, hit: 12 },
  carjack: { name: 'CHOP SHOP', desc: 'Stolen cars are being stripped in a lot. Take the crew down and recover what you can.', n: 4, credits: 90, hit: 10 },
};
const CRATE = new THREE.BoxGeometry(1.5, 1.2, 1.5);
const M_CRATE = new THREE.MeshStandardMaterial({ color: 0x2c3a4a, metalness: 0.4, roughness: 0.6, emissive: 0x0a2a3a });
const FAC = { rust: 'POWER SUBSTATION', neon: 'DATA RELAY STATION', harbor: 'CUSTOMS ANNEX', ledger: 'CREDIT UNION BRANCH' };
const SHED = new THREE.BoxGeometry(11, 4.2, 7), SHED_M = new THREE.MeshStandardMaterial({ color: 0x3b3a36, roughness: 0.9 });
const FACB = new THREE.BoxGeometry(4, 3, 3), FACB_M = new THREE.MeshStandardMaterial({ color: 0x4a5560, roughness: 0.7, metalness: 0.3 });
const BARG = new THREE.BoxGeometry(4, 0.35, 0.35).translate(2, 0, 0), BAR_OK = new THREE.MeshBasicMaterial({ color: 0x3fe07a }), BAR_BAD = new THREE.MeshBasicMaterial({ color: 0xff4a3a });
const rnd = (a, b) => a + Math.random() * (b - a);

function crate(ctx, x, z, hp, label) {
  const g = new THREE.Mesh(CRATE, M_CRATE); g.position.set(x, ctx.world.groundHeight(x, z) + 0.7, z); ctx.scene.add(g);
  const c = { kind: 'cache', label, group: g, alive: true, health: hp, maxHealth: hp, radius: 2.2, position: g.position, takeDamage: (a, h) => ctx.enemies._damage(c, a, h), onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(c.position.clone(), 1.4, false); } };
  ctx.enemies.list.push(c);
  return c;
}

const def = registerType({
  id: 'gangop', name: 'GANG OPERATION', category: 'villain', scale: 'small',
  weight: 1.1, cooldown: 90, par: 70, radius: 100, difficulty: 1, maxConcurrent: 1,
  regions: { industrial: 1.5, tech: 1.5, leisure: 1.2, suburb: 0.9, residential: 1.5, commercial: 1.4, financial: 0.2, tower: 0.1 },
  rewards: { credits: 85, components: 1, database: 'gang_intel' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(KINDS[ev.data.k].credits * (form === 'partial' ? 0.6 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 340, 1150, (n) => !!gangAt(regionOf(n.x, n.z)), 60),

  create(ev, ctx, params) {
    const region = regionOf(ev.pos.x, ev.pos.z), G = (params.gang && GANGS[params.gang]) || gangAt(region) || GANGS.ledger;
    const k = params.k || pickOp(G.id);
    const K = KINDS[k], n = Math.max(2, Math.round((params.n ?? K.n + (ev.difficulty > 2 ? 1 : 0)) * crewFactor(G.id)));
    const door = findDoor(ctx.world, ev.pos, 55);
    ev.name = `${G.short.toUpperCase()}: ${K.name}`; ev.desc = `${K.desc} (${G.name})` + (k === 'invade' ? ` ${FAC[G.id]}.` : '');
    ev.data = { k, gang: G.id, n, door, t: 0, depart: false, goods: ({ fence: 3, carjack: 3, arms: 3, depot: 4 })[k] || 0, integrity: 100, seized: 0, goodsLeft: 0, alive: n, esc: 0 };
    ev.data.goodsLeft = ev.data.goods;
    const og = findOpenGround(ctx.world, door.x + door.nx * 8, door.z + door.nz * 8, 9, 80);
    ev.pos.set(og.x, ctx.world.groundHeight(og.x, og.z), og.z);
    ev.objectives = [
      { id: 'crew', text: `Neutralize the ${G.short} crew`, progress: `0/${n}` },
      ...(k === 'invade' ? [{ id: 'fac', text: `Keep the ${FAC[G.id].toLowerCase()} standing`, progress: '100%' }, { id: 'nofac', text: 'Finish with it above 60% integrity', optional: true }]
        : k === 'depot' ? [{ id: 'goods', text: 'Destroy or confiscate the stock', progress: `0/${ev.data.goods}` }, { id: 'seize', text: 'Confiscate at least one crate intact', optional: true }]
        : k === 'arms' ? [{ id: 'goods', text: 'Destroy the weapons crates', progress: `0/${ev.data.goods}` }, { id: 'esc', text: 'Do not let the truck leave', optional: true }]
        : k === 'extort' ? [{ id: 'shop', text: 'Keep the shopkeeper unharmed', optional: true }, { id: 'alive', text: 'Take the collector alive', optional: true }]
        : [{ id: 'goods', text: k === 'fence' ? 'Destroy the stolen tech crates' : 'Wreck the chop-shop stock', progress: `0/${ev.data.goods}` }, { id: 'esc', text: 'Do not let a car escape', optional: true }]),
      { id: 'fast', text: 'Finish within 75 s of engaging', optional: true },
    ];
  },
  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent, A = ctx.actors, G = GANGS[D.gang], dr = D.door;
    E.crew = []; E.civ = null; E.goods = []; E.cars = []; E.t = 0;
    for (let i = 0; i < D.alive; i++) {
      const t = A.thug({ leader: i === 0, tint: G.color }); const a = rnd(0, 6.28), r = rnd(3, 8);
      A.place(t, ev.pos.x + Math.cos(a) * r, ev.pos.z + Math.sin(a) * r); setBhv(t, 'idle'); t.gang = D.gang; E.crew.push(t);
    }
    if (D.k === 'extort') { const c = A.civilian({ style: 'shop' }); c.position.set(dr.x + dr.nx * 3, ctx.world.groundHeight(dr.x, dr.z) + 1, dr.z + dr.nz * 3); c.home = c.position.clone(); civSet(c, 'plead'); E.civ = c; }
    else if (D.k === 'arms' || D.k === 'depot') {
      E.props = [];
      const mk = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, ctx.world.groundHeight(x, z) + y, z); ctx.scene.add(m); E.props.push(m); return m; };
      if (D.k === 'depot') { const sh = mk(SHED, SHED_M, ev.pos.x - dr.nz * 9 - dr.nx * 2, 2.1, ev.pos.z + dr.nx * 9 - dr.nz * 2); sh.rotation.y = Math.atan2(dr.nx, dr.nz); }
      for (let i = 0; i < D.goodsLeft; i++) E.goods.push(crate(ctx, ev.pos.x + (i - (D.goods - 1) / 2) * 2.6, ev.pos.z + (D.k === 'depot' ? 4 : 8), 90, D.k === 'depot' ? 'GANG STOCK' : 'WEAPONS CRATE'));
      if (D.k === 'arms') { const car = A.car('truck'); car.label = 'GANG TRUCK'; dressCar(car, D.gang); A.place(car, ev.pos.x + 2, ev.pos.z + 3, null, 1.4); car.group.rotation.y = Math.atan2(-dr.nz, -dr.nx) + 1.57; E.cars.push(car); E.truck = car; }
    }
    else if (D.k === 'invade') {
      E.props = []; const fp = { x: dr.x + dr.nx * 3.5, z: dr.z + dr.nz * 3.5 };
      E.fac = { x: fp.x, z: fp.z, y: ctx.world.groundHeight(fp.x, fp.z) };
      const b = new THREE.Mesh(FACB, FACB_M); b.position.set(fp.x, E.fac.y + 1.5, fp.z); ctx.scene.add(b); E.props.push(b);
      const bar = new THREE.Mesh(BARG, BAR_OK); bar.position.set(fp.x - 2, E.fac.y + 3.8, fp.z); ctx.scene.add(bar); E.props.push(bar); E.bar = bar;
      for (const t of E.crew) {                       // attackers storm in from the street side
        const a = rnd(0, 6.28), r = rnd(12, 17); A.place(t, fp.x + Math.cos(a) * r, fp.z + Math.sin(a) * r);
        setBhv(t, 'walk', { dest: new THREE.Vector3(fp.x + rnd(-4, 4), 0, fp.z + rnd(-4, 4)), onDone: (x) => { x.breach = true; } });
      }
    }
    else {
      for (let i = 0; i < D.goodsLeft; i++) E.goods.push(D.k === 'fence' ? crate(ctx, ev.pos.x + (i - 1) * 3, ev.pos.z + 5, 90, 'STOLEN TECH') : (() => { const car = A.car('sedan'); car.label = 'STOLEN VEHICLE'; A.place(car, ev.pos.x + (i - 1) * 5.5, ev.pos.z + 7, null, 1.1); car.group.rotation.y = 1.57; E.cars.push(car); return car; })());
      if (D.k === 'fence') for (let i = 0; i < 2; i++) { const car = A.car(i ? 'crew' : 'sedan'); car.label = 'GANG CAR'; dressCar(car, D.gang); A.place(car, ev.pos.x + (i ? 7 : -7), ev.pos.z - 3, null, 1.1); car.group.rotation.y = i * 1.2; E.cars.push(car); }
    }
    scareCrowd(ctx, ev.pos, 50);
  },
  despawn(ev, ctx) {
    const E = ev.ent, A = ctx.actors;
    for (const t of E.crew || []) A.release(t);
    if (E.civ) A.release(E.civ);
    for (const c of E.cars || []) { undressCar(c); A.release(c); }
    for (const p of E.props || []) ctx.scene.remove(p);
    E.props = []; E.truck = null; E.fac = null; E.bar = null;
    for (const g of E.goods || []) if (g.group && !g.pool) { if (g.alive) { g.alive = false; ctx.scene.remove(g.group); } const i = ctx.enemies.list.indexOf(g); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    E.crew = []; E.civ = null; E.goods = []; E.cars = [];
  },
  frame(ev, dt, ctx) {
    const E = ev.ent, D = ev.data;
    if (E.civ) civTick(ctx, E.civ, dt);
    if (ev.state === 'active' && !D.alerted) {
      D.alerted = true; E.t = 0;
      for (const t of E.crew) { const r = Math.random(); if (D.k === 'invade') { if (r < 0.65) setBhv(t, 'fight'); else if (r > 0.9) setBhv(t, 'surrender'); } else setBhv(t, r < 0.55 ? 'fight' : r < 0.78 ? 'flee' : 'surrender'); }
      ctx.mgr.ui.toast(`${GANGS[D.gang].name}`, 'They are not going quietly.', 'villain');
    }
    for (const t of E.crew) crewTick(ctx, t, dt, { origin: ev.pos, range: 100 });
    if (D.k === 'invade' && E.fac && ev.state === 'active') {          // attackers at the walls wear the installation down
      let n = 0; for (const t of E.crew) if (t.breach && t.alive && !t.arrested && !t.escaped && Math.hypot(t.position.x - E.fac.x, t.position.z - E.fac.z) < 18) n++;
      D.integrity = Math.max(0, D.integrity - n * 0.7 * dt);
      if (E.bar) { E.bar.scale.x = Math.max(0.001, D.integrity / 100); E.bar.material = D.integrity > 45 ? BAR_OK : BAR_BAD; }
      if (n && Math.random() < dt * 3) ctx.fx.sparks?.(new THREE.Vector3(E.fac.x + rnd(-2, 2), E.fac.y + 1.5, E.fac.z + rnd(-1.5, 1.5)));
    }
    if (D.k === 'depot' && ev.state === 'active' && E.crew.every((t) => neutral(t))) {   // crew down: standing beside the stock confiscates it
      const pp = ctx.player.position;
      for (const g of E.goods) {
        if (!g.alive) continue;
        if (Math.hypot(g.position.x - pp.x, g.position.z - pp.z) < 8 && Math.abs(g.position.y - pp.y) < 12) {
          g.seizeT = (g.seizeT || 0) + dt;
          if (g.seizeT > 2.5) { g.alive = false; ctx.scene.remove(g.group); const i = ctx.enemies.list.indexOf(g); if (i >= 0) ctx.enemies.list.splice(i, 1); D.seized++; ctx.mgr.ui.toast('STOCK CONFISCATED', `${D.seized} crate(s) secured`, 'villain'); }
        } else g.seizeT = 0;
      }
    }
    if (D.depart) for (const car of E.cars) {
      if (car.label !== 'GANG CAR' || !car.alive) continue;
      car.dep = (car.dep || 0) + dt; car.speed = Math.min(15, (car.speed || 0) + dt * 6); const h = car.group.rotation.y;
      car.position.x += -Math.sin(h) * car.speed * dt; car.position.z += -Math.cos(h) * car.speed * dt; car.position.y = ctx.world.groundHeight(car.position.x, car.position.z) + 1.1;
      if (car.dep > 7) { car.alive = false; car.group.visible = false; const i = ctx.enemies.list.indexOf(car); if (i >= 0) ctx.enemies.list.splice(i, 1); D.carsEsc = (D.carsEsc || 0) + 1; ctx.mgr.ui.toast('A GANG CAR GOT AWAY', '', 'villain'); }
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (ev.state === 'active') D.t += dt;
    if (!ev.spawned) return;
    const left = E.crew.filter((t) => !neutral(t)).length, done = E.crew.length - left;
    D.alive = left; D.esc = E.crew.filter((t) => t.escaped).length + (D.carsEsc || 0);
    m.setObj(ev, 'crew', { progress: `${done}/${E.crew.length}` });
    if (D.k === 'invade') {
      m.setObj(ev, 'fac', { progress: `${Math.round(D.integrity)}%` });
      if (ev.state === 'active' && D.integrity <= 0) { m.fail(ev, 'facility overrun'); return; }
    } else if (D.k !== 'extort') {
      const gl = [...E.goods, ...E.cars.filter((c) => c.label === 'STOLEN VEHICLE')].filter((g) => g.alive).length;
      D.goodsLeft = gl; m.setObj(ev, 'goods', { progress: `${D.goods - gl}/${D.goods}`, done: gl === 0 });
      if (D.k === 'depot' && D.seized) m.setObj(ev, 'seize', { done: true });
      if (D.k === 'arms' && ev.state === 'active' && D.t > 30 && !D.depart && left > 0 && E.truck?.alive) { D.depart = true; ctx.mgr.ui.toast('THE TRUCK IS PULLING OUT', 'Chase it down.', 'villain'); }
      if (D.k === 'fence' && ev.state === 'active' && D.t > 38 && !D.depart) { const gc = E.cars.filter((c) => c.label === 'GANG CAR' && c.alive); if (gc.length) { D.depart = true; ctx.mgr.ui.toast('THE CARS ARE LEAVING', 'Stop them.', 'villain'); } }
    }
    if (D.k === 'extort' && E.civ && ev.state === 'active' && E.crew.some((t) => t.alive && t.bhv === 'fight') && ctx.player.position.distanceTo(E.civ.position) > 40 && D.t > 40 && !D.shopHit) { D.shopHit = true; m.setObj(ev, 'shop', { done: false, text: 'The shopkeeper was hurt' }); }
    const gate = D.k === 'extort' ? true : D.goodsLeft === 0 || D.k === 'carjack' && E.crew.every((t) => neutral(t));
    if (ev.state === 'active' && left === 0 && !D.depart && (D.k === 'extort' || D.k === 'invade' || D.goodsLeft === 0 || D.t > 70)) {
      if (D.k === 'invade' && D.integrity > 60) m.setObj(ev, 'nofac', { done: true });
      if (D.k === 'arms' && !D.depart) m.setObj(ev, 'esc', { done: true });
      if (D.k === 'extort') { if (!D.shopHit) m.setObj(ev, 'shop', { done: true }); const col = E.crew[0]; if (col?.arrested) m.setObj(ev, 'alive', { done: true }); civSet(E.civ, 'cheer'); }
      if (D.t <= 75) m.setObj(ev, 'fast', { done: true });
      if ((D.k === 'fence' || D.k === 'carjack') && !D.carsEsc) m.setObj(ev, 'esc', { done: true });
      hit(m, D.gang, KINDS[D.k].hit * (D.esc ? 0.6 : 1), 'operation');
      if (D.esc) neglect(m, ev, { x: ev.pos.x, z: ev.pos.z, gang: D.gang, strength: 2, why: 'part of the crew got away' });
      m.complete(ev, D.esc ? 'partial' : 'busted');
    }
    void gate;
  },
});
void civTick;
// (arms transfer) the truck leaves with whoever is still standing: the rest is a chase
Object.assign(def, {
  handoverPos: (ev) => ev.ent.truck?.position || ev.pos,
  transitions: [{
    to: 'chase', when: (ev) => ev.data.k === 'arms' && ev.data.depart && ev.state !== 'completed',
    params: (ev) => ({ kind: 'arms', gang: ev.data.gang, n: Math.max(1, Math.min(3, ev.data.alive || 1)) }),
  }],
  onExpire(ev, ctx) {                                 // nobody came: the operation finished, the block pays, the gang grows
    const D = ev.data, K = KINDS[D.k];
    neglect(ctx.mgr, ev, { x: ev.pos.x, z: ev.pos.z, nx: D.door?.nx, nz: D.door?.nz, gang: D.gang, closed: D.k === 'extort' || D.k === 'invade', strength: 4 + (K.hit > 10 ? 2 : 0), why: K.name.toLowerCase() + ' completed' });
  },
  onFail(ev, reason, ctx) {                            // facility overrun
    const D = ev.data;
    if (reason === 'facility overrun') neglect(ctx.mgr, ev, { x: ev.ent.fac?.x ?? ev.pos.x, z: ev.ent.fac?.z ?? ev.pos.z, nx: D.door?.nx, nz: D.door?.nz, gang: D.gang, closed: true, strength: 8, why: 'facility overrun' });
  },
});

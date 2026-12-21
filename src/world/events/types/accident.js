// ---------------------------------------------------------------------------
// ROAD ACCIDENTS (rescue family)
//   pileup   2-3 crashed cars on a street, 2-4 injured spread around; some are trapped in a car:
//            hover next to them to cut the door open, then carry each one to the AMBULANCE BAY
//   driver   a single car, one trapped driver and a fuel leak: free him and take him to the bay
// Time bonus (par), victims are lost when the clock runs out. Reuses carry.js (bay zone / delivery),
// actors.wreck() hulls and civilians, civ.js behaviours.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { civSet, civTick, scareCrowd } from '../crime/civ.js';
import { makeZone, dropZone, carryTick } from '../crime/carry.js';
import { findOpenGround } from '../crime/ground.js';
import { addAftermath, comment } from '../crime/aftermath.js';
import { ri, rf, lvl, pickW, hold, setMk } from './mm.js';

const VARIANTS = {
  pileup: { name: 'MULTI-VEHICLE CRASH', desc: 'A pile-up has left several people injured and some trapped in their cars. Cut them free and carry each one to the ambulance bay before time runs out.', cars: [2, 3], inj: [2, 4], credits: 120, time: 150 },
  driver: { name: 'TRAPPED DRIVER', desc: 'A driver is pinned in a crashed car with fuel leaking. Cut the door open and carry them to the ambulance bay.', cars: [1, 1], inj: [1, 1], credits: 90, time: 105, fire: true },
};
const FREE_T = 2.4;
const DOOR = new THREE.BoxGeometry(0.12, 0.9, 1.5), DOOR_M = new THREE.MeshStandardMaterial({ color: 0x20242b, metalness: 0.6, roughness: 0.5 });
const _v = new THREE.Vector3();

export default registerType({
  id: 'pileup', name: 'ROAD ACCIDENT', category: 'rescue', scale: 'small',
  weight: 0.9, cooldown: 120, par: 100, radius: 75, abandonR: 1400, difficulty: 1,
  regions: { industrial: 1.3, commercial: 1.2, residential: 1.2, financial: 1, tech: 1, suburb: 1, leisure: 0.8, tower: 0.7 },
  weather: { rain: 1.5, storm: 1.6 },
  rewards: { credits: 110, components: 2, database: 'road_rescue_notes' },
  rewardsFor(ev, form) { const V = VARIANTS[ev.data.v]; return { ...ev.rewards, credits: Math.round((V.credits + 18 * ev.data.n) * (form === 'partial' ? 0.55 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 330, 1100),

  create(ev, ctx, params = {}) {
    const v = params.v || pickW({ pileup: 3, driver: 2 }), V = VARIANTS[v], L = lvl(ev);
    const nc = ri(V.cars[0], V.cars[1]), n = params.n ?? Math.min(4, ri(V.inj[0], V.inj[1]) + (v === 'pileup' && L === 3 ? 1 : 0));
    const ax = Math.random() * 6.283;
    const cars = [];
    for (let i = 0; i < nc; i++) { const a = ax + i * 2.1 + rf(-0.4, 0.4), r = i ? rf(6, 10) : 0; cars.push({ dx: Math.cos(a) * r, dz: Math.sin(a) * r, h: rf(0, 6.28) }); }
    const trapN = v === 'driver' ? 1 : Math.min(n - 1, ri(1, 1 + (L > 1 ? 1 : 0)));
    const st = [], vic = [];
    for (let i = 0; i < n; i++) {
      const trap = i < trapN, car = trap ? i % nc : -1, a = rf(0, 6.28), r = trap ? 0 : rf(5, 13);
      vic.push({ car, dx: cars[Math.max(0, car)].dx + Math.cos(a) * (trap ? 0 : r), dz: cars[Math.max(0, car)].dz + Math.sin(a) * (trap ? 0 : r) });
      st.push(trap ? 'trap' : 'free');
    }
    const limit = V.time - (L - 1) * 12 + n * 12;
    ev.name = V.name; ev.desc = V.desc;
    ev.data = { v, n, cars, vic, st, trapN, saved: 0, lost: 0, t: 0, limit, zone: null };
    ev.par = Math.round(limit * 0.6);
    // delivery point: ambulance bay of the nearest unit (carry.makeZone swaps it in at spawn), else a spot 50 m away
    const o = findOpenGround(ctx.world, ev.pos.x + 46, ev.pos.z + 22, 6, 40);
    ev.data.zone = { x: o.x, z: o.z };
    ev.objectives = [
      ...(trapN ? [{ id: 'free', text: 'Cut the trapped people free (hover next to them)', progress: `0/${trapN}` }] : []),
      { id: 'save', text: 'Carry every victim to the ambulance bay', progress: `0/${n}` },
      { id: 'lives', text: 'Lose nobody', optional: true },
      { id: 'fast', text: `Finish within ${ev.par} s of engaging`, optional: true },
    ];
  },

  spawn(ev, ctx) {
    const D = ev.data, V = VARIANTS[D.v], E = ev.ent, A = ctx.actors;
    E.cars = []; E.vict = []; E.doors = []; E.by = []; E.t = 0; E.fx = 0; E.carrying = null;
    E.zone = makeZone(ctx, D.zone.x, D.zone.z, 9); if (E.zone.bay) D.zone = { x: E.zone.x, z: E.zone.z, y: E.zone.y };
    for (const c of D.cars) {
      const w = A.wreck(); A.place(w, ev.pos.x + c.dx, ev.pos.z + c.dz, null, 1.0); w.group.rotation.y = c.h; E.cars.push(w);
    }
    D.vic.forEach((s, i) => {
      if (D.st[i] === 'saved' || D.st[i] === 'lost') { E.vict.push(null); E.doors.push(null); return; }
      const c = A.civilian({ style: 'victim' });
      const trapped = D.st[i] === 'trap', car = E.cars[Math.max(0, s.car)];
      const x = trapped ? car.position.x : ev.pos.x + s.dx, z = trapped ? car.position.z : ev.pos.z + s.dz;
      c.position.set(x, ctx.world.groundHeight(x, z) + 1.0, z); c.home = c.position.clone(); c.fear = 0;
      civSet(c, trapped ? 'wave' : 'wave'); c.group.rotation.z = 0;
      E.vict.push(c);
      if (trapped) { const d = new THREE.Mesh(DOOR, DOOR_M); d.position.set(car.position.x + 1.1, car.position.y + 0.1, car.position.z); d.rotation.y = car.group.rotation.y; d.userData.k = 0; ctx.scene.add(d); E.doors.push(d); }
      else E.doors.push(null);
    });
    for (let i = 0; i < 2; i++) { const a = rf(0, 6.28), r = rf(20, 30), x = ev.pos.x + Math.cos(a) * r, z = ev.pos.z + Math.sin(a) * r; const c = A.civilian(); c.position.set(x, ctx.world.groundHeight(x, z) + 1, z); civSet(c, i ? 'photo' : 'watch'); c.bystander = true; E.by.push(c); }
    scareCrowd(ctx, ev.pos, 40);
    void V;
  },
  despawn(ev, ctx) {
    const E = ev.ent, D = ev.data;
    if (E.carrying) { const i = E.vict.indexOf(E.carrying); if (i >= 0 && D.st[i] === 'free') D.st[i] = 'free'; E.carrying = null; }
    for (const c of E.vict || []) if (c) ctx.actors.release(c);
    for (const c of E.by || []) ctx.actors.release(c);
    for (const w of E.cars || []) ctx.actors.release(w);
    for (const d of E.doors || []) if (d) ctx.scene.remove(d);
    dropZone(ctx, E.zone);
    E.vict = []; E.by = []; E.cars = []; E.doors = []; E.zone = null;
  },

  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, p = ctx.player.position;
    if (!E.vict) return;
    E.t += dt; E.fx += dt;
    for (const c of E.vict) if (c) civTick(ctx, c, dt, ev.pos);
    for (const c of E.by) civTick(ctx, c, dt, ev.pos);
    if (E.fx > 0.15) {
      E.fx = 0;
      const w = E.cars[(Math.random() * E.cars.length) | 0];
      if (w) { _v.copy(w.position); _v.x += rf(-1, 1); _v.z += rf(-1, 1); ctx.fx.smoke(_v.clone(), new THREE.Vector3(0, 6, 0), 1.8, 0.32, 0.03); if (VARIANTS[D.v].fire && Math.random() < 0.5) ctx.fx.burst?.(_v.clone().setY(_v.y + 0.6), 2, { speed: 3 }); }
    }
    // doors that were cut off tumble away
    for (const d of E.doors) if (d && d.userData.k > 0 && d.userData.k < 2) { d.userData.k += dt; d.position.x += dt * 4; d.position.y += (1.2 - d.userData.k * 3) * dt * 2; d.rotation.z += dt * 6; if (d.userData.k >= 2) d.visible = false; }
    if (ev.state === 'active') D.vic.forEach((s, i) => {
      const c = E.vict[i];
      if (!c || D.st[i] !== 'trap') return;
      if (hold(c, dt, c.position.distanceTo(p) < 11, FREE_T)) {
        D.st[i] = 'free'; c.hold = 0;
        const car = E.cars[Math.max(0, s.car)], a = car.group.rotation.y;
        c.position.set(car.position.x + Math.cos(a) * 3.2, ctx.world.groundHeight(car.position.x, car.position.z) + 1, car.position.z - Math.sin(a) * 3.2);
        if (E.doors[i]) E.doors[i].userData.k = 0.01;
        ctx.fx.sparks?.(car.position.clone()); ctx.fx.ring?.(car.position.clone(), new THREE.Color(0.4, 1, 0.7), 8, 0.5);
        ctx.mgr.ui.toast('DOOR OPEN', 'Carry them to the ambulance bay.', 'rescue');
        const fr = D.st.filter((q, k) => D.vic[k].car >= 0 && q !== 'trap').length;
        ctx.mgr.setObj(ev, 'free', { progress: `${fr}/${D.trapN}`, done: fr >= D.trapN });
      }
    });
    const victims = E.vict.map((c, i) => (c && D.st[i] === 'free' ? c : null));
    const done = carryTick(ctx, ev, victims, E.zone, dt);
    for (const c of done) { const i = E.vict.indexOf(c); if (i >= 0) { D.st[i] = 'saved'; D.saved++; ev.stats.civSaved++; } }
    if (done.length) ctx.mgr.setObj(ev, 'save', { progress: `${D.saved}/${D.n}` });
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (ev.state === 'active') D.t += dt;
    if (!ev.spawned) return;
    // marker: the next thing to do
    const tr = E.vict?.findIndex((c, i) => c && D.st[i] === 'trap'), fr = E.vict?.findIndex((c, i) => c && D.st[i] === 'free');
    const tgt = E.carrying ? { x: D.zone.x, y: D.zone.y ?? ctx.world.groundHeight(D.zone.x, D.zone.z), z: D.zone.z } : tr >= 0 ? E.vict[tr].position : fr >= 0 ? E.vict[fr].position : ev.pos;
    setMk(ev, tgt, 9);
    if (ev.state !== 'active') return;
    if (D.t > D.limit && D.saved + D.lost < D.n) {
      D.st.forEach((s, i) => { if (s === 'trap' || s === 'free') { D.st[i] = 'lost'; D.lost++; ev.stats.civLost++; const c = E.vict[i]; if (c) { c.dead = true; c.group.visible = false; } } });
      E.carrying = null;
      m.ui.toast('TOO LATE', 'The emergency window closed.', 'rescue');
    }
    if (D.saved + D.lost >= D.n) {
      m.setObj(ev, 'lives', { done: D.lost === 0 });
      if (D.t <= ev.par) m.setObj(ev, 'fast', { done: true });
      addAftermath(m, { kind: 'scorch', x: ev.pos.x, z: ev.pos.z, ttl: 600, r: 8 });
      comment(m, 'rescue', ev);
      if (D.saved === 0) m.fail(ev, 'too slow'); else m.complete(ev, D.lost ? 'partial' : 'saved');
    }
  },
});
void regionOf;

// ---------------------------------------------------------------------------
// Vehicle pursuits. The fugitive is driven by crime/driver.js along the city's
// real street graph (rounded corners, braking/accelerating, swerving around
// traffic, rerouting when it spots the hero; driver skill 1..3).
// Six kinds: stolen car, crew car, cargo truck, motorbike, clandestine convoy,
// stolen experimental military vehicle.
// Stop it by: destroying it, damaging components (tyres / engine / fuel tank),
// wearing the hull down, or landing in its path. The occupants then dismount
// (fight / surrender / run) and must be neutralized. Out of time it crashes (-> blaze).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { Driver } from '../crime/driver.js';
import { crewTick, setBhv, neutral, arrest, sendOnBridge, keepOut } from '../crime/crew.js';
import { hit as gangHit, GANGS, dressCar, undressCar } from '../crime/gangs.js';
import { watchVehicles } from '../crime/civ.js';
import { findOpenGround } from '../crime/ground.js';
import { addAftermath, comment, neglect } from '../crime/aftermath.js';

const KINDS = {
  stolen: { name: 'STOLEN CAR PURSUIT', car: 'sedan', skill: [1, 2], occ: 1, vk: 1, tire: 45, desc: 'A stolen car is tearing through the streets. Stop it without wrecking it.' },
  crew: { name: 'GETAWAY PURSUIT', car: 'crew', skill: [2, 3], occ: 3, vk: 1, tire: 50, shooter: 0.5, desc: 'A crew is fleeing in a car and shooting from the windows. Stop the vehicle.' },
  truck: { name: 'STOLEN CARGO PURSUIT', car: 'truck', skill: [1, 2], occ: 2, vk: 0.8, tire: 95, cargo: true, desc: 'A hijacked cargo truck is heading for the highway. It is heavy: hit the tyres or the engine.' },
  moto: { name: 'MOTORBIKE FUGITIVE', car: 'moto', skill: [2, 3], occ: 1, vk: 1.1, tire: 22, desc: 'A rider weaving through traffic at high speed. Fast, light, easy to lose.' },
  convoy: { name: 'CLANDESTINE CONVOY', car: 'truck', skill: [2, 2], occ: 2, vk: 0.85, tire: 95, escorts: 2, cargo: true, desc: 'A convoy of armed escorts is moving stolen cargo. Cripple the lead truck.' },
  arms: { name: 'GANG ARMS SHIPMENT', car: 'truck', skill: [2, 2], occ: 2, vk: 0.85, tire: 95, escorts: 1, cargo: true, gangOnly: true, desc: 'A gang truck loaded with weapons is running for its hideout. Cripple it before it gets there.' },
  military: { name: 'STOLEN PROTOTYPE VEHICLE', car: 'military', skill: [2, 3], occ: 2, vk: 0.95, tire: 120, shooter: 1, turret: true, desc: 'An armored prototype with a roof gun. Armor is thick; the engine bay is its weak spot.' },
};
const _d = new THREE.Vector3(), _f = new THREE.Vector3();
const CRATE = new THREE.BoxGeometry(1.5, 1.2, 1.5), CRATE_M = new THREE.MeshStandardMaterial({ color: 0x7a5a36, roughness: 0.8 });
const pick = (a) => a[(Math.random() * a.length) | 0];

function pickKind(ev, ctx) {
  const r = regionOf(ev.pos.x, ev.pos.z);
  const w = { stolen: 3, crew: 2.4, truck: r === 'industrial' ? 3 : 1, moto: 1.6, convoy: r === 'industrial' || r === 'tech' ? 1.6 : 0.5, military: r === 'tech' ? 1.4 : 0.4 };
  let t = Object.values(w).reduce((a, b) => a + b, 0) * Math.random();
  for (const k in w) if ((t -= w[k]) <= 0) return k;
  return 'stolen';
}
const mk = (K, car) => ({ tire: [K.tire, K.tire, K.tire, K.tire], eng: car === 'military' ? 150 : 110, fuel: 90 });

function drvOf(ev, ctx) {
  if (ev.ent.drv) return ev.ent.drv;
  const D = ev.data, K = KINDS[D.kind], s = D.drv;
  const d = new Driver(ctx.world, { x: s?.x ?? ev.pos.x, z: s?.z ?? ev.pos.z, heading: s?.h ?? null, skill: D.skill, vmax: K.vk, nodeIds: s?.nodes, bridges: !!D.bridges });
  if (s) d.speed = s.s || 0;
  return (ev.ent.drv = d);
}
const hullRatio = (car) => car.health / car.maxHealth;

function syncCar(ctx, car, x, z, h, drv, dt, wob = 0) {
  const g = ctx.world.groundHeight(x, z);
  const sup = ctx.world.supportHeight(x, z, g + 14);
  const y = Math.max(g, sup > g && sup < g + 14 ? sup : g) + 1.1;
  car.position.set(x, y, z);
  car.group.rotation.y = h + Math.sin(performance.now() * 0.012) * wob;
  car.heading = h;
  if (drv) { car.group.rotation.z = THREE.MathUtils.lerp(car.group.rotation.z, THREE.MathUtils.clamp(-drv.lat * 0.012, -0.12, 0.12), Math.min(1, dt * 6)); car.group.rotation.x = THREE.MathUtils.lerp(car.group.rotation.x, THREE.MathUtils.clamp(-(drv.accel || 0) * 0.004, -0.06, 0.06), Math.min(1, dt * 5)); }
}

export default registerType({
  id: 'chase', name: 'GETAWAY PURSUIT', category: 'pursuit', scale: 'small',
  weight: 0.6, cooldown: 110, par: 70, radius: 190, difficulty: 1, maxConcurrent: 1,
  regions: { financial: 1, commercial: 1.3, residential: 1, industrial: 1.4, tech: 1.1, leisure: 0.9, suburb: 0.8, tower: 0.6 },
  time: (h) => (h >= 20 || h < 5 ? 1.4 : 1),
  rewards: { credits: 110, components: 2, database: 'pursuit_log' },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 380, 1150),
  rewardsFor(ev, form) {
    const b = ev.rewards, k = ev.data.kind;
    const mul = { truck: 1.2, convoy: 1.7, military: 2, moto: 1.2, crew: 1.25, stolen: 1, arms: 1.45 }[k] || 1;
    const base = { ...b, credits: Math.round(b.credits * mul), components: b.components + (k === 'military' || k === 'convoy' || k === 'arms' ? 2 : 0) };
    if (k === 'military') base.blueprint = 'tracer_rounds';
    if (form === 'destroy') return { ...base, credits: Math.round(base.credits * 0.8) };
    if (form === 'partial') return { ...base, credits: Math.round(base.credits * 0.6) };
    return { ...base, credits: Math.round(base.credits * 1.15), cosmetic: 'patrol_decal' };
  },

  create(ev, ctx, params) {
    const kind = params.kind || pickKind(ev, ctx), K = KINDS[kind];
    const skill = params.skill || Math.min(3, Math.max(K.skill[0], (K.skill[0] + (Math.random() < 0.5 ? 0 : 1)) + (ev.difficulty > 2 ? 1 : 0)));
    ev.name = K.name; ev.desc = K.desc;
    const occ = params.n ? Math.min(4, params.n) : K.occ;
    ev.data = { kind, skill: Math.min(3, skill), mode: 'run', occ, occLeft: occ, parts: mk(K, K.car), burn: 0, form: null, doneT: 0, blockT: 0, drv: null, esc: K.escorts || 0, bridges: !!params.bridges, gang: params.gang || (kind === 'arms' ? 'rust' : null), footAll: !!params.footAll };
    ev.objectives = [
      { id: 'stop', text: 'Stop the vehicle', progress: '' },
      { id: 'crew', text: 'Neutralize the occupants', progress: `0/${occ}` },
      { id: 'clean', text: 'Stop it without wrecking it', optional: true },
      { id: 'fast', text: 'Stop it within 70 s of engaging', optional: true },
      ...(K.escorts ? [{ id: 'esc', text: 'Take down the escort cars', optional: true, progress: `0/${K.escorts}` }] : []),
    ];
    ev.rewards = { ...ev.def.rewards };
    if (!ctx.world.layout?.nodes?.length) return;
    // spawn the driver on the street graph right away so the route exists before anyone is near
    const d = new Driver(ctx.world, { x: ev.pos.x, z: ev.pos.z, skill: D_skill(ev), vmax: K.vk, bridges: !!params.bridges });
    d.speed = 0; ev.ent.drv = d;
    ev.pos.set(d.x, ctx.world.groundHeight(d.x, d.z), d.z);
    ev.data.drv = { x: d.x, z: d.z, h: d.h, s: 0, nodes: d.nodeIds };
  },
  restore(ev) { ev.data.drv = ev.data.drv || null; if (ev.data.mode === 'dismount' || ev.data.mode === 'halted') ev.data.mode = 'halted'; },

  spawn(ev, ctx) {
    const D = ev.data, K = KINDS[D.kind], drv = drvOf(ev, ctx);
    ev.ent.stepped = false; ev.ent.occ = []; ev.ent.esc = []; ev.ent.crates = []; ev.ent.trail = []; ev.ent.shot = 1; ev.ent.fx = 0; ev.ent.hit = 0;
    if (D.mode === 'ended') return;
    const car = ctx.actors.car(K.car);
    ev.ent.car = car; car.parts = D.parts;
    car.onHit = (amt, hp) => this._hit(ev, ctx, amt, hp);
    car.label = D.kind === 'arms' ? 'GANG TRUCK' : D.kind === 'military' ? 'PROTOTYPE VEHICLE' : D.kind === 'moto' ? 'FUGITIVE RIDER' : D.kind === 'truck' || D.kind === 'convoy' ? 'CARGO TRUCK' : 'GETAWAY CAR';
    car.health = Math.max(1, car.maxHealth * (D.hull ?? 1));
    if (D.mode === 'wreck') { car.alive = false; ctx.actors.release(car); ev.ent.car = null; return; }
    if (D.gang) dressCar(car, D.gang);
    syncCar(ctx, car, drv.x, drv.z, drv.h, drv, 0.016);
    ev.pos.copy(car.position); ev.mpos.set(car.position.x, car.position.y + 8, car.position.z);
    for (let i = 0; i < (D.esc || 0); i++) {
      const e = ctx.actors.car('crew'); e.label = 'ESCORT CAR'; e.parts = null;
      e.onHit = () => { if (!e.alive) return; };
      e.escIdx = i; ev.ent.esc.push(e);
      if (D.gang) dressCar(e, D.gang);
      for (let k = 0; k < 40; k++) ev.ent.trail.push({ x: drv.x, z: drv.z, h: drv.h });
    }
    if (D.mode === 'halted' || D.mode === 'dismount') { D.mode = 'halted'; this._dismount(ev, ctx); }
  },
  despawn(ev, ctx) {
    if (ev.ent.car) { ev.ent.car.onHit = null; undressCar(ev.ent.car); ctx.actors.release(ev.ent.car); ev.ent.car = null; }
    for (const e of ev.ent.esc || []) { e.onHit = null; undressCar(e); ctx.actors.release(e); }
    for (const t of ev.ent.occ || []) ctx.actors.release(t);
    for (const c of ev.ent.crates || []) ctx.scene.remove(c);
    ev.ent.esc = []; ev.ent.occ = []; ev.ent.crates = [];
  },

  // ------------------------------------------------------------ components
  _hit(ev, ctx, amt, hp) {
    const D = ev.data, car = ev.ent.car, P = D.parts, K = KINDS[D.kind];
    if (!car || !P || D.mode === 'ended') return;
    D.hull = hullRatio(car);
    const mul = D.kind === 'military' ? 0.55 : 1;
    if (hp) {
      const h = car.heading, dx = hp.x - car.position.x, dz = hp.z - car.position.z;
      const lf = dx * -Math.sin(h) + dz * -Math.cos(h), lx = dx * Math.cos(h) + dz * -Math.sin(h);
      const half = car.radius * 0.55;
      if (Math.abs(lx) > 0.55 * (D.kind === 'moto' ? 0.3 : 1) && Math.abs(lf) > half * 0.25 && D.kind !== 'moto') P.tire[(lx > 0 ? 1 : 0) + (lf > 0 ? 0 : 2)] -= amt * 1.6;
      else if (D.kind === 'moto') P.tire[lf > 0 ? 0 : 2] -= amt * 1.3;
      else if (lf > half * 0.4) P.eng -= amt * (D.kind === 'military' ? 0.6 : 1.1);
      else if (lf < -half * 0.4) P.fuel -= amt * 1.2;
      else P.eng -= amt * 0.25;
    } else P.eng -= amt * 0.3 * mul;
    const blown = P.tire.filter((t) => t <= 0).length;
    if (blown > (D.blown || 0)) { D.blown = blown; ctx.fx.sparks(car.position.clone()); ctx.mgr.ui.toast('TYRE BLOWN', `${blown}/${D.kind === 'moto' ? 2 : 4}`, 'pursuit'); }
    if (P.fuel <= 0 && !D.burn) { D.burn = 1; ctx.mgr.ui.toast('FUEL LINE RUPTURED', 'It is leaking and burning.', 'pursuit'); }
    if (P.eng <= 0 && D.mode === 'run') { D.mode = 'disabled'; D.form = 'disable'; D.doneT = 0; ctx.mgr.ui.toast('ENGINE DOWN', 'The vehicle is losing power.', 'pursuit'); }
    if (hullRatio(car) < 0.4 && D.mode === 'run') { D.mode = 'disabled'; D.form = 'disable'; D.doneT = 0; ctx.mgr.ui.toast('VEHICLE DISABLED', 'Occupants are giving up.', 'pursuit'); }
    void K;
  },

  _dismount(ev, ctx) {
    const D = ev.data, K = KINDS[D.kind], car = ev.ent.car, A = ctx.actors;
    const base = car ? car.position : ev.pos;
    for (let i = 0; i < D.occLeft; i++) {
      const t = A.thug({ leader: i === 0 && D.occ > 2, tint: D.gang ? GANGS[D.gang].color : null, look: D.gang ? 'gang' : ({ military: 'tech', convoy: 'security', crew: 'merc', truck: 'common', moto: 'robber', stolen: 'robber' })[D.kind] || null });
      const a = (i / Math.max(1, D.occLeft)) * Math.PI * 2 + Math.random();
      const og = findOpenGround(ctx.world, base.x + Math.cos(a) * 4.5, base.z + Math.sin(a) * 4.5, 1.1, 40);   // never scatter the occupants into a wall
      A.place(t, og.x, og.z);
      const r = Math.random();
      const stance = D.kind === 'stolen' || D.kind === 'moto' ? (r < 0.6 ? 'flee' : r < 0.85 ? 'surrender' : 'fight') : r < 0.4 ? 'fight' : r < 0.7 ? 'flee' : 'surrender';
      setBhv(t, stance);
      // part of the runners head for a footbridge / bridge deck nearby (the hero can cut them off up there)
      if (stance === 'flee' && (D.footAll || Math.random() < 0.55)) { const nm = sendOnBridge(ctx, t); if (nm && !ev.ent.bridgeToast) { ev.ent.bridgeToast = true; ctx.mgr.ui.toast('SUSPECT RUNNING FOR THE BRIDGE', nm, 'pursuit'); } }
      ev.ent.occ.push(t);
    }
    void K;
  },

  frame(ev, dt, ctx) {
    this._frame(ev, dt, ctx);
    keepOut(ctx, ev.ent.occ || []);
    if (ev.data.mode === 'halted' || ev.data.mode === 'ended') keepOut(ctx, [ev.ent.car].filter(Boolean), 0.3, 2.6);
  },
  _frame(ev, dt, ctx) {
    const D = ev.data, car = ev.ent.car;
    ev.ent.stepped = true;
    watchVehicles(ctx);
    if (D.mode === 'dismount') { for (const t of ev.ent.occ) crewTick(ctx, t, dt, { origin: ev.pos, range: 100 }); return; }
    if (!car || !car.alive || D.mode === 'ended' || D.mode === 'halted') return;
    const drv = drvOf(ev, ctx), K = KINDS[D.kind], pl = ctx.player.position;
    this._drive(ev, ctx, drv, dt, true);
    syncCar(ctx, car, drv.x, drv.z, drv.h, drv, dt, (D.blown || 0) * 0.025);
    ev.pos.copy(car.position); ev.mpos.set(car.position.x, car.position.y + 8, car.position.z);
    // effects
    ev.ent.fx += dt;
    if (ev.ent.fx > 0.1) {
      ev.ent.fx = 0;
      if (Math.abs(drv.lat) > 9 && drv.speed > 8) ctx.fx.smoke(car.position.clone().setY(car.position.y - 0.7), new THREE.Vector3(0, 1, 0), 0.8, 0.25);
      if (D.burn || D.mode === 'disabled') { _d.copy(car.position); ctx.fx.smoke(_d.clone(), new THREE.Vector3(0, 4, 0), 1.6, 0.4, 0.05); if (D.burn) ctx.fx.burst?.(_d.setY(_d.y + 0.6), 2, { speed: 5, color: new THREE.Color(1, 0.5, 0.15), size: 2, lifetime: 0.5, gravity: -4 }); }
    }
    // shooters
    if (ev.state === 'active' && K.shooter && D.mode === 'run' && !pl.dead) {
      ev.ent.shot -= dt;
      const dist = car.position.distanceTo(pl);
      if (ev.ent.shot <= 0 && dist < 85) {
        ev.ent.shot = (K.turret ? 1.3 : 2.2) + Math.random();
        _f.copy(pl).sub(car.position); _f.x += (Math.random() - 0.5) * dist * 0.1; _f.y += (Math.random() - 0.5) * dist * 0.06; _f.normalize();
        ctx.enemies.fireShot(_d.copy(car.position).addScaledVector(_f, 3).setY(car.position.y + 1.4), _f, 90, K.turret ? 9 : 5);
      }
    }
    // escorts trail the lead along its own path
    if (ev.ent.esc.length) {
      const tr = ev.ent.trail, last = tr[tr.length - 1];
      if (!last || Math.hypot(last.x - drv.x, last.z - drv.z) > 1.5) { tr.push({ x: drv.x, z: drv.z, h: drv.h }); if (tr.length > 60) tr.shift(); }
      for (const e of ev.ent.esc) {
        if (!e.alive) continue;
        const idx = Math.max(0, tr.length - 1 - Math.round(((e.escIdx + 1) * 10) / 1.5)), q = tr[idx];
        const lat = e.escIdx % 2 ? 2.3 : -2.3;
        syncCar(ctx, e, q.x + Math.cos(q.h) * lat, q.z - Math.sin(q.h) * lat, q.h, null, dt);
        if (ev.state === 'active' && !pl.dead) {
          e.shotT = (e.shotT ?? 1.5) - dt;
          const dist = e.position.distanceTo(pl);
          if (e.shotT <= 0 && dist < 80) { e.shotT = 2.4 + Math.random() * 1.2; _f.copy(pl).sub(e.position).normalize(); ctx.enemies.fireShot(_d.copy(e.position).setY(e.position.y + 1.2), _f, 85, 5); }
        }
      }
    }
  },

  // shared step used by frame (real dt) and logic (virtual)
  _drive(ev, ctx, drv, dt, live) {
    const D = ev.data, K = KINDS[D.kind], car = ev.ent.car, pl = ctx.player.position;
    const parts = D.parts, blown = D.blown || 0;
    const vmax = drv.sk.vmax * drv.vk;
    drv.cap = D.mode !== 'run' ? vmax : blown >= 3 ? vmax * 0.25 : blown === 2 ? vmax * 0.45 : blown === 1 ? vmax * 0.72 : D.burn ? vmax * 0.8 : Infinity;
    drv.stopping = D.mode === 'disabled' || (blown >= 3 && D.mode === 'run' && K.car !== 'moto') || D.mode === 'halted';
    if (D.burn && D.mode === 'run' && (D.burn += dt) > 9) { D.mode = 'disabled'; D.form = 'disable'; }
    if (!live || !car) { drv.step(dt, null); return; }
    // the hero in its path (landing in front): block
    _d.set(pl.x - car.position.x, 0, pl.z - car.position.z);
    const fx = -Math.sin(car.heading), fz = -Math.cos(car.heading);
    const ahead = _d.x * fx + _d.z * fz, lat = Math.abs(_d.x * fz - _d.z * fx);
    const blocking = D.mode === 'run' && ahead > 2 && ahead < 26 && lat < 11 && Math.abs(pl.y - car.position.y) < 14;
    const obs = ev.ent.obs || (ev.ent.obs = []);
    obs.length = 0;
    const tn = ctx.traffic?.near;
    if (tn) for (let i = 0; i < tn.length; i++) { const v = tn[i]; if (Math.abs(v.x - drv.x) > 40 || Math.abs(v.z - drv.z) > 40 || v.destroyed) continue; obs.push({ x: v.x, z: v.z, r: Math.max(1.6, v.len * 0.3), ref: v }); }
    if (blocking || (ahead > 0 && ahead < 18 && lat < 5 && Math.abs(pl.y - car.position.y) < 4)) obs.push({ x: pl.x, z: pl.z, r: 4 });
    const dist = Math.hypot(pl.x - drv.x, pl.z - drv.z);
    drv.hit = null;
    drv.step(dt, { threat: ev.state === 'active' || dist < 70 ? { x: pl.x, z: pl.z, dist, los: dist < 85 && (pl.y > 12 || dist < 50) } : null, obstacles: obs, hold: blocking && drv.skill < 3 });
    if (drv.hit && ev.ent.hit <= 0) {                                       // clipped something: both take it
      ev.ent.hit = 2; const v = drv.hit.ref;
      if (v) ctx.traffic.damage(v, 35, null, _d.set(Math.sin(drv.h) * -4, 1, Math.cos(drv.h) * -4));
      car.health -= car.maxHealth * 0.06; this._hit(ev, ctx, 10, null);
      drv.speed *= 0.6; ctx.fx.sparks(car.position.clone()); ctx.fx.debris?.(car.position.clone(), 0.4);
    }
    ev.ent.hit -= dt;
    D.blockT = blocking && drv.speed < 3 ? D.blockT + dt : Math.max(0, D.blockT - dt * 0.5);
    D.drv = { x: drv.x, z: drv.z, h: drv.h, s: drv.speed, nodes: drv.nodeIds.slice(0, 8) };
    void parts;
  },

  logic(ev, dt, ctx) {
    const D = ev.data, m = ctx.mgr, car = ev.ent.car;
    if (!ev.spawned) {                                  // far away: the chase goes on virtually
      if (D.mode === 'run' || D.mode === 'disabled') {
        const drv = drvOf(ev, ctx);
        this._drive(ev, ctx, drv, dt, false);
        if (D.mode === 'disabled' && drv.speed < 0.5) D.mode = 'halted';
        D.drv = { x: drv.x, z: drv.z, h: drv.h, s: drv.speed, nodes: drv.nodeIds.slice(0, 8) };
        ev.pos.set(drv.x, ctx.world.groundHeight(drv.x, drv.z), drv.z); ev.mpos.set(drv.x, ev.pos.y + 12, drv.z);
      }
      return;
    }
    if (!ev.ent.stepped && car && D.mode === 'run') { const drv = drvOf(ev, ctx); this._drive(ev, ctx, drv, dt, false); syncCar(ctx, car, drv.x, drv.z, drv.h, drv, dt); ev.pos.copy(car.position); }
    ev.ent.stepped = false;
    if (D.mode === 'ended') return;
    // destroyed outright
    if (car && !car.alive && D.mode !== 'dismount') {
      D.mode = 'ended'; ev.stats.collateral += 1;
      if (D.kind === 'military' || D.kind === 'truck') ctx.fx.explosion(car.position.clone(), 2.4, false);
      m.complete(ev, 'destroy'); return;
    }
    const sk = ev.ent.drv?.sk;
    if (D.mode === 'run' && car && sk && D.blockT > sk.block) { D.mode = 'halted'; D.form = 'block'; ctx.mgr.ui.toast('VEHICLE BLOCKED', 'It is trapped. Watch the doors.', 'pursuit'); }
    if (D.mode === 'disabled') {
      const drv = ev.ent.drv;
      D.doneT += dt;
      if ((drv && drv.speed < 0.6) || D.doneT > 7) { D.mode = 'halted'; if (drv) drv.speed = 0; }
    }
    if (D.mode === 'halted') {
      D.mode = 'dismount'; ev.stats.collateral += 0;
      m.setObj(ev, 'stop', { done: true, progress: '' });
      if (ev.tAct != null && m.time - ev.tAct <= 70) m.setObj(ev, 'fast', { done: true });
      if (car && car.health > car.maxHealth * 0.25) m.setObj(ev, 'clean', { done: true });
      if (KINDS[D.kind].cargo && car) {                                   // cargo spills across the road
        for (let i = 0; i < 5; i++) { const c = new THREE.Mesh(CRATE, CRATE_M); c.position.set(car.position.x + (Math.random() - 0.5) * 12, ctx.world.groundHeight(car.position.x, car.position.z) + 0.6, car.position.z + (Math.random() - 0.5) * 12); c.rotation.y = Math.random() * 3; ctx.scene.add(c); ev.ent.crates.push(c); }
        ctx.fx.explosion?.(car.position.clone().setY(car.position.y + 1), 0.8, false);
      }
      this._dismount(ev, ctx);
      ctx.mgr.ui.toast('OCCUPANTS DISMOUNTING', 'Arrest or neutralize them.', 'pursuit');
    }
    if (D.mode === 'dismount') {
      const occ = ev.ent.occ, left = occ.filter((t) => !neutral(t)).length, esc = occ.filter((t) => t.escaped).length;
      D.occLeft = left;
      if (esc && !D.escaped) { D.escaped = esc; m.ui.toast('SUSPECT ESCAPED ON FOOT', 'One got away.', 'pursuit'); }
      m.setObj(ev, 'crew', { progress: `${occ.length - left}/${occ.length}` });
      if (left === 0) { D.mode = 'ended'; m.complete(ev, esc ? 'partial' : D.form || 'disable', { collateral: ev.stats.collateral }); return; }
      return;
    }
    // escorts count
    if (ev.ent.esc?.length) { const dead = ev.ent.esc.filter((e) => !e.alive).length; m.setObj(ev, 'esc', { progress: `${dead}/${ev.ent.esc.length}`, done: dead === ev.ent.esc.length }); }
    const rem = Math.max(0, 115 - (m.time - (ev.tAct ?? m.time)));
    if (ev.state === 'active') m.setObj(ev, 'stop', { progress: `${Math.ceil(rem)}s` });
    void arrest;
  },

  onComplete(ev, form, st, ctx) {
    const D = ev.data, car = ev.ent.car;
    if (D.gang) gangHit(ctx.mgr, D.gang, K0(D).hit || 5, 'operation');
    if (D.gang && D.escaped) neglect(ctx.mgr, ev, { x: ev.pos.x, z: ev.pos.z, gang: D.gang, strength: 3, why: 'suspect escaped' });
    if (car) addAftermath(ctx.mgr, { kind: 'wreck', x: car.position.x, z: car.position.z, h: car.heading, ttl: form === 'destroy' ? 600 : 360, burnt: form === 'destroy' });
    comment(ctx.mgr, 'pursuit', ev);
  },
  transitions: [{
    to: 'blaze',
    when: (ev, ctx) => ev.data.mode === 'run' && (ev.state === 'active' ? ctx.mgr.time - ev.tAct > 115 : ctx.mgr.time - ev.t0 > 220),
    params: (ev, ctx) => {
      const car = ev.ent.car;
      if (car) ctx.fx.explosion(car.position.clone(), 2.2, false);
      return { n: Math.max(1, Math.min(3, ev.data.occ) - 1) };
    },
  }],
});
const K0 = (D) => (D.kind === 'arms' ? { hit: 12 } : {});
function D_skill(ev) { return ev.data.skill; }

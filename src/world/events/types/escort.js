// ---------------------------------------------------------------------------
// PROTECT family
//   ambulance  an ambulance drives to a health unit while armed crews ambush the route
//   convoy     two civilian cars cross the district with the same ambushes
//   shop       defend a storefront: waves of raiders try to get inside the zone
//   facility   defend a technology relay: same waves, tougher raiders, a drone wing
// The protected vehicle follows the road network (crime/driver.js) with its own health bar (objective
// progress); raiders in range shoot at it as well. It stops when raiders block the road or when the
// hero falls behind. Static variants fail when N raiders get through.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { crewTick, setBhv } from '../crime/crew.js';
import { findOpenGround } from '../crime/ground.js';
import { addAftermath, comment } from '../crime/aftermath.js';
import { ri, rf, lvl, pickW, setMk, d2, disc, dropMesh, foes, alive, newDriver, syncCar, driveStep, tintCar, WHITE_M, CIV_M, bayNear, arrived } from './mm.js';

const VARIANTS = {
  ambulance: { name: 'ESCORT THE AMBULANCE', desc: 'An ambulance with a critical patient has to reach the hospital and armed crews are waiting along the road. Stay with it and clear the way.', moving: true, credits: 150, hp: 240, label: 'AMBULANCE', mat: WHITE_M },
  convoy: { name: 'PROTECT THE CIVILIAN CONVOY', desc: 'Evacuating civilians are driving through hostile blocks. Escort the cars to the checkpoint and take out the ambushes.', moving: true, credits: 140, hp: 280, label: 'CIVILIAN CAR', mat: CIV_M, two: true },
  shop: { name: 'DEFEND THE STORE', desc: 'Raiders are heading for a store to loot it. Stop every wave before they get inside the marked area.', moving: false, credits: 130, look: 'robber', waves: 3 },
  facility: { name: 'DEFEND THE RELAY STATION', desc: 'A technology relay is under assault by armed mercenaries and drones. Keep them out of the compound.', moving: false, credits: 160, look: 'merc', waves: 3, drones: true },
};
const BOX = new THREE.BoxGeometry(7, 4.4, 6), BOX_M = new THREE.MeshStandardMaterial({ color: 0x59616c, roughness: 0.7 });
const LAMP = new THREE.BoxGeometry(1.2, 0.5, 0.4), LAMP_M = new THREE.MeshBasicMaterial({ color: 0x5ec8ff });
const ARRIVE = 40, R_ZONE = 26, WAVE_AT = [70, 230, 420];     // metres travelled when each ambush appears
const _v = new THREE.Vector3();

export default registerType({
  id: 'escort', name: 'ESCORT MISSION', category: 'protect', scale: 'small',
  weight: 0.9, cooldown: 140, par: 130, radius: 120, abandonR: 1000, difficulty: 1,
  regions: { financial: 1.3, commercial: 1.3, tech: 1.2, industrial: 0.9, residential: 1, tower: 0.9, leisure: 0.8, suburb: 0.7 },
  time: (h) => (h >= 7 && h < 22 ? 1.1 : 0.8),
  rewards: { credits: 140, components: 2, cosmetic: 'guardian_patch', database: 'escort_protocol' },
  rewardsFor(ev, form) { const V = VARIANTS[ev.data.v]; return { ...ev.rewards, credits: Math.round(V.credits * (0.9 + lvl(ev) * 0.15) * (form === 'damaged' ? 0.8 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 340, 1000),

  create(ev, ctx, params = {}) {
    const v = params.v || pickW({ ambulance: 3, convoy: 2, shop: 2.2, facility: 1.2 }), V = VARIANTS[v], L = lvl(ev);
    ev.name = V.name; ev.desc = V.desc;
    const D = ev.data = { v, hp: V.hp ? V.hp + 40 * (3 - L) : 0, maxHp: V.hp ? V.hp + 40 * (3 - L) : 0, t: 0, trav: 0, wave: 0, entered: 0, maxEnter: 7 - L, foes: 0, mode: 'idle', limit: V.moving ? 440 : 300, dest: null, drv: null, wt: 0 };
    if (V.moving) {
      let dest = v === 'ambulance' ? bayNear(ev.pos, 1700) : null;
      if (!dest || d2(dest, ev.pos) < 420) { const q = pickRoadSpot(ctx.world, ev.pos, 520, 850, null, 50); dest = q ? { x: q.x, z: q.z } : { x: ev.pos.x + 520, z: ev.pos.z }; }
      D.dest = { x: dest.x, z: dest.z, name: dest.name || 'the checkpoint' };
      ev.objectives = [
        { id: 'go', text: v === 'ambulance' ? 'Escort the ambulance to the hospital' : 'Escort the convoy to the checkpoint', progress: '' },
        { id: 'safe', text: 'Keep the vehicle alive', progress: '100%' },
        { id: 'clear', text: 'Take out the ambush crews', optional: true, progress: '0' },
      ];
    } else {
      ev.objectives = [
        { id: 'hold', text: v === 'shop' ? 'Stop the raiders reaching the store' : 'Keep the attackers out of the compound', progress: `0/${D.maxEnter} got through` },
        { id: 'waves', text: 'Beat every wave', progress: `0/${V.waves}` },
        { id: 'clear', text: 'Let nobody through', optional: true },
      ];
    }
  },
  restore(ev) { ev.data.mode = ev.data.mode === 'run' ? 'idle' : ev.data.mode; },

  spawn(ev, ctx) {
    const D = ev.data, V = VARIANTS[D.v], E = ev.ent, A = ctx.actors;
    E.foes = []; E.drones = []; E.t = 0; E.shot = 0; E.props = [];
    if (V.moving) {
      const s = D.drv, drv = newDriver(ctx, s?.x ?? ev.pos.x, s?.z ?? ev.pos.z, { skill: 2, vk: 0.5, goal: { x: D.dest.x, z: D.dest.z } });
      if (s) { drv.speed = s.s || 0; }
      E.drv = drv;
      const mk = (mat, label) => { const c = A.car('sedan'); const i = ctx.enemies.list.indexOf(c); if (i >= 0) ctx.enemies.list.splice(i, 1); tintCar(c, mat); c.label = label; return c; };
      E.car = mk(V.mat, V.label);
      E.car2 = V.two ? mk(V.mat, V.label) : null;
      syncCar(ctx, E.car, drv, 0.016);
      E.dest = disc(ctx, D.dest.x, D.dest.z, ARRIVE, 0x5dffa8, null, 0.9);
    } else {
      E.zone = disc(ctx, ev.pos.x, ev.pos.z, R_ZONE, 0x5ec8ff, null, 0.85);
      const b = new THREE.Mesh(BOX, BOX_M); b.position.set(ev.pos.x, ctx.world.groundHeight(ev.pos.x, ev.pos.z) + 2.2, ev.pos.z);
      const lamp = new THREE.Mesh(LAMP, LAMP_M); lamp.position.set(0, 2.5, 3.05); b.add(lamp); ctx.scene.add(b); E.props.push(b);
    }
  },
  despawn(ev, ctx) {
    const E = ev.ent, D = ev.data, A = ctx.actors;
    if (E.drv) D.drv = { x: E.drv.x, z: E.drv.z, h: E.drv.h, s: 0, nodes: E.drv.nodeIds.slice(0, 8) };
    if (E.car) A.release(E.car);
    if (E.car2) A.release(E.car2);
    for (const t of E.foes || []) A.release(t);
    for (const d of E.drones || []) if (d.alive) { d.alive = false; ctx.scene.remove(d.group); const i = ctx.enemies.list.indexOf(d); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    for (const p of E.props || []) ctx.scene.remove(p);
    dropMesh(ctx, E.dest); dropMesh(ctx, E.zone);
    E.car = E.car2 = E.drv = E.dest = E.zone = null; E.foes = []; E.drones = []; E.props = [];
  },

  // ---- ambush / wave spawning (counted in ev.data so a respawn does not repeat a beaten wave)
  _wave(ev, ctx, cx, cz) {
    const D = ev.data, V = VARIANTS[D.v], L = lvl(ev), E = ev.ent;
    const n = Math.min(5, 2 + L + (D.wave > 1 ? 1 : 0)) - (V.moving ? 0 : 0);
    const fs = foes(ctx, cx, cz, n, V.moving ? 5 : 70, V.moving ? 15 : 100, V.look || 'robber', { label: 'AMBUSH' });
    for (const f of fs) { f.bhv = 'fight'; E.foes.push(f); }
    if (V.drones || (V.moving && L >= 3 && D.wave >= 1)) {
      for (let i = 0; i < 2; i++) { const a = rf(0, 6.28), dr = ctx.enemies.spawnDrone(new THREE.Vector3(cx + Math.cos(a) * 80, ctx.world.groundHeight(cx, cz) + 55, cz + Math.sin(a) * 80)); if (dr) { dr.label = 'ASSAULT DRONE'; E.drones.push(dr); } }
    }
    D.wave++; D.wt = 0;
    ctx.mgr.ui.toast(V.moving ? 'AMBUSH AHEAD' : `WAVE ${D.wave}`, V.moving ? 'Armed crew on the road.' : 'Raiders are closing in.', 'protect');
    if (!V.moving) for (const f of fs) { f.dest = { x: ev.pos.x, z: ev.pos.z }; setBhv(f, 'walk', { dest: f.dest }); }
  },

  frame(ev, dt, ctx) {
    const D = ev.data, V = VARIANTS[D.v], E = ev.ent, act = ev.state === 'active';
    if (!E.foes) return;
    E.t += dt;
    if (V.moving) {
      const drv = E.drv, car = E.car; if (!drv || !car) return;
      if (D.mode === 'run') {
        const near = E.foes.filter((f) => f.alive && Math.hypot(f.position.x - drv.x, f.position.z - drv.z) < 32).length;
        const far = d2(ctx.player.position, drv) > 170;
        const arrive = arrived(E.arr || (E.arr = {}), d2(drv, D.dest), dt, ARRIVE, 130);
        const stop = near > 0 || far || arrive || D.hp <= 0;
        if (far && !E.told) { E.told = true; ctx.mgr.ui.toast('ESCORT WAITING', 'Catch up with the vehicle.', 'protect'); } else if (!far) E.told = false;
        const before = drv.d;
        driveStep(ctx, drv, dt, { stop, cap: 22 });
        D.trav += Math.max(0, drv.d - before);
        syncCar(ctx, car, drv, dt);
        if (E.car2) { const o = { x: 0, z: 0, h: 0 }; drv.at(Math.max(0, drv.d - 9), o); syncCar(ctx, E.car2, { x: o.x, z: o.z, h: o.h, speed: drv.speed, lat: 0, accel: 0 }, dt); }
        ev.pos.set(drv.x, car.position.y - 1.1, drv.z);
        if (D.hp < D.maxHp * 0.4 && Math.random() < dt * 4) ctx.fx.smoke(car.position.clone().setY(car.position.y + 1), new THREE.Vector3(0, 3, 0), 1.4, 0.35, 0.06);
      }
      // attackers shoot the vehicle; the ones that still live also pressure the hero
      E.shot -= dt;
      for (const f of E.foes) if (f.alive) {
        if (act) crewTick(ctx, f, dt, { range: 110 });
        if (act && E.shot <= 0 && Math.hypot(f.position.x - car.position.x, f.position.z - car.position.z) < 62 && D.hp > 0) {
          f.carT = (f.carT || Math.random() * 2) - 0.7;
          if (f.carT <= 0) { f.carT = 2 + Math.random(); D.hp -= 4 + lvl(ev) * 1.5; ctx.fx.sparks?.(car.position.clone().setY(car.position.y + 0.6)); }
        }
      }
      if (E.shot <= 0) E.shot = 0.7;
    } else {
      for (const f of E.foes) if (f.alive && !f.escaped) {
        const dx = ev.pos.x - f.position.x, dz = ev.pos.z - f.position.z, dist = Math.hypot(dx, dz);
        if (act && f.bhv === 'idle' && dist > 6) setBhv(f, 'walk', { dest: { x: ev.pos.x, z: ev.pos.z } });
        if (act && dist < 7) {                                   // got inside the marked area
          f.escaped = true; f.group.visible = false; const i = ctx.enemies.list.indexOf(f); if (i >= 0) ctx.enemies.list.splice(i, 1);
          D.entered++; ctx.mgr.ui.toast('RAIDER GOT THROUGH', `${D.entered}/${D.maxEnter}`, 'protect'); ctx.fx.sparks?.(f.position.clone());
          continue;
        }
        if (act) { f.wt = (f.wt || 0) + dt; if (f.wt > 28 && dist > 24 && !f.flank) { f.flank = true; const a = rf(0, 6.28), o = findOpenGround(ctx.world, ev.pos.x + Math.cos(a) * 22, ev.pos.z + Math.sin(a) * 22, 1.2, 14); if (o.moved >= 0) f.position.set(o.x, ctx.world.groundHeight(o.x, o.z) + 1.1, o.z); } }   // stuck behind a building: flank
        crewTick(ctx, f, dt, { range: 100 });
        if (act && d2(f.position, ctx.player.position) < 85) ctx.actors.thugAI(f, dt, ctx.player, true, 85);       // they shoot while they advance
      }
      if (E.zone) E.zone.rotation.y += dt * 0.5;
    }
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, V = VARIANTS[D.v], E = ev.ent, act = ev.state === 'active';
    if (act) D.t += dt;
    if (!ev.spawned || !E.foes) return;
    const nf = alive(E.foes), nd = E.drones.filter((d) => d.alive).length;
    D.foes = nf + nd;
    if (V.moving) {
      const drv = E.drv, car = E.car;
      if (act && D.mode === 'idle') { D.mode = 'run'; const w = m.map; if (w && !w.waypoint) w.setWaypoint?.(D.dest.x, D.dest.z); m.ui.toast('MOVE OUT', 'Stay close to the vehicle.', 'protect'); }
      setMk(ev, car.position, 6);
      if (!act) return;
      // ambushes appear ahead of the vehicle at set distances
      const maxWaves = 1 + lvl(ev);
      if (D.wave < maxWaves && D.trav >= WAVE_AT[D.wave] && D.foes < 6) { const o = { x: 0, z: 0 }; drv.at(drv.d + 72, o); this._wave(ev, ctx, o.x, o.z); }
      m.setObj(ev, 'safe', { progress: `${Math.max(0, Math.round((D.hp / D.maxHp) * 100))}%` });
      m.setObj(ev, 'go', { progress: `${Math.round(d2(drv, D.dest))} m` });
      m.setObj(ev, 'clear', { progress: `${E.foes.filter((f) => !f.alive).length}`, done: D.wave >= maxWaves && D.foes === 0 });
      if (D.hp <= 0) { ctx.fx.explosion?.(car.position.clone(), 1.6, false); m.fail(ev, 'the vehicle was destroyed'); return; }
      if (D.t > D.limit) { m.fail(ev, 'too slow'); return; }
      if (E.arr?.stall > 5 && d2(drv, D.dest) < 130 || d2(drv, D.dest) < ARRIVE) {
        ev.stats.civSaved = 1;
        addAftermath(m, { kind: 'damage', x: ev.pos.x, z: ev.pos.z, ttl: 300, r: 6 }); comment(m, 'rescue', ev);
        m.complete(ev, D.hp < D.maxHp * 0.4 ? 'damaged' : 'delivered');
      }
    } else {
      setMk(ev, ev.pos, 12);
      if (!act) return;
      D.wt += dt;
      const next = D.wave < V.waves && (D.wave === 0 || (D.foes === 0 && D.wt > 4) || D.wt > 38);
      if (next && D.foes < 5) this._wave(ev, ctx, ev.pos.x, ev.pos.z);
      m.setObj(ev, 'hold', { progress: `${D.entered}/${D.maxEnter} got through` });
      m.setObj(ev, 'waves', { progress: `${Math.max(0, D.wave - (D.foes ? 1 : 0))}/${V.waves}` });
      if (D.entered >= D.maxEnter) { m.fail(ev, 'overrun'); return; }
      if (D.wave >= V.waves && D.foes === 0) {
        m.setObj(ev, 'waves', { done: true, progress: `${V.waves}/${V.waves}` });
        if (D.entered === 0) m.setObj(ev, 'clear', { done: true });
        ev.stats.civSaved = D.entered ? 0 : 1;
        comment(m, 'crime', ev);
        m.complete(ev, D.entered ? 'held' : 'flawless');
      }
    }
  },
});
void ri; void _v; void regionOf;

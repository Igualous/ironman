// ---------------------------------------------------------------------------
// Industrial emergencies.
//   indfire  (warehouse | tech | vehicle)  find and destroy the equipment that feeds the
//            fire, evacuate the workers before the flames (or the secondary blasts) get them.
//   gale     strong storm winds drag loose objects towards a street and rattle cars in a gust zone:
//            carry the objects to a safe spot and the civilian cars out of the zone.
//   tilt     (crane | pylon | billboard)   a structure is leaning towards buildings: brace it
//            (hold position beside it) and clear the fall zone before it comes down.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { findOpenGround } from '../crime/ground.js';

import { pickRoadSpot, regionOf } from '../spawner.js';
import { civSet, civTick, scareCrowd } from '../crime/civ.js';
import { makeRing, dropZone, propTick } from '../crime/carry.js';
import { findDoor, installHooks, onBlast } from '../crime/hooks.js';
import { addAftermath, comment } from '../crime/aftermath.js';

const FIRE = new THREE.Color(1, 0.5, 0.15);
const _v = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);
const M_DARK = new THREE.MeshStandardMaterial({ color: 0x3b3f46, metalness: 0.6, roughness: 0.5 });
const M_HOT = new THREE.MeshStandardMaterial({ color: 0x552211, emissive: 0xff5a20, emissiveIntensity: 1.2 });
const M_STEEL = new THREE.MeshStandardMaterial({ color: 0xb0b6bd, metalness: 0.7, roughness: 0.4 });
const M_ORANGE = new THREE.MeshStandardMaterial({ color: 0xe0852a, metalness: 0.4, roughness: 0.6 });
const M_ZONE = new THREE.MeshBasicMaterial({ color: 0xff4f3c, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });

const FIRES = {
  warehouse: { name: 'WAREHOUSE FIRE', desc: 'A fuel-drum store is burning inside a warehouse. Destroy the drums feeding the fire and evacuate the workers.', src: 'FUEL DRUMS', n: [2, 3], limit: 150, credits: 100, blasts: false },
  tech: { name: 'REACTOR FIRE', desc: 'A research facility reactor is venting and exploding. Shut it down by destroying the core before it takes the lab with it.', src: 'UNSTABLE CORE', n: [2, 3], limit: 120, credits: 130, blasts: true },
  vehicle: { name: 'BURNING TANKER', desc: 'A fuel tanker is on fire next to a depot. Destroy the burning tank and pull the crew out.', src: 'BURNING TANK', n: [1, 2], limit: 110, credits: 90, blasts: true },
};

// shared by every fire entity: they were allocated (and never disposed) per spawn
const G_DRUM = new THREE.CylinderGeometry(1.6, 1.6, 3.4, 12), G_HOT = new THREE.SphereGeometry(1.2, 8, 6);

function fireEntity(ctx, ev, label, pos, hp) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(G_DRUM, M_DARK); body.position.y = 1.7;
  const hot = new THREE.Mesh(G_HOT, M_HOT); hot.position.y = 3.7;
  g.add(body, hot); g.position.copy(pos); ctx.scene.add(g);
  const o = {
    kind: 'cache', label, group: g, alive: true, health: hp, maxHealth: hp, radius: 3.6, position: g.position,
    takeDamage: (a, h) => ctx.enemies._damage(o, a, h),
    onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(o.position.clone().setY(o.position.y + 1.5), 2.4, true); },
  };
  ctx.enemies.list.push(o);
  return o;
}

registerType({
  id: 'indfire', name: 'INDUSTRIAL FIRE', category: 'accident', scale: 'small',
  weight: 1.0, cooldown: 100, par: 90, radius: 85, difficulty: 1,
  regions: { industrial: 1.8, tech: 1.4, commercial: 0.6, financial: 0.3, residential: 0.3, suburb: 0.4, leisure: 0.3 },
  time: (h) => (h >= 14 && h < 20 ? 1.2 : 1),
  rewards: { credits: 100, components: 2, database: 'fire_response_notes' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(FIRES[ev.data.v].credits * (form === 'partial' ? 0.55 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 340, 1100, (n) => ['industrial', 'tech'].includes(regionOf(n.x, n.z)), 60) || pickRoadSpot(ctx.world, p, 340, 1100),

  create(ev, ctx, params) {
    const r = regionOf(ev.pos.x, ev.pos.z);
    const v = params.v || (r === 'tech' ? (Math.random() < 0.6 ? 'tech' : 'warehouse') : r === 'industrial' ? ['warehouse', 'vehicle', 'warehouse'][(Math.random() * 3) | 0] : ['vehicle', 'warehouse'][(Math.random() * 2) | 0]);
    const F = FIRES[v], n = params.n ?? Math.round(rnd(F.n[0], F.n[1]));
    const door = findDoor(ctx.world, ev.pos, 55);
    ev.name = F.name; ev.desc = F.desc;
    ev.data = { v, n, door, saved: 0, lost: 0, src: true, t: 0, limit: F.limit - Math.min(30, ev.difficulty * 8), pulses: 0, big: false, hp: [], hpS: 1 };
    const og = findOpenGround(ctx.world, door.x + door.nx * 8, door.z + door.nz * 8, 10, 80);
    ev.pos.set(og.x, ctx.world.groundHeight(og.x, og.z), og.z);
    ev.objectives = [
      { id: 'src', text: `Destroy the ${F.src.toLowerCase()}` },
      { id: 'work', text: 'Evacuate the workers', progress: `0/${n}` },
      { id: 'lost', text: 'Lose nobody', optional: true },
      { id: 'blast', text: 'No secondary explosion', optional: true },
      { id: 'fast', text: 'Contain it within 90 s of engaging', optional: true },
    ];
  },
  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent;
    E.work = []; E.fires = []; E.t = 0; E.fx = 0; E.pulse = 6;
    const dr = D.door;
    E.src = D.src ? fireEntity(ctx, ev, FIRES[D.v].src, _v.set(dr.x + dr.nx * 9, ctx.world.groundHeight(dr.x, dr.z), dr.z + dr.nz * 9), D.v === 'tech' ? 220 : 170) : null;
    for (let k = 0; k < 4; k++) E.fires.push(new THREE.Vector3(dr.x + dr.nx * (3 + k * 3) + (Math.random() - 0.5) * 8, ev.pos.y + 1, dr.z + dr.nz * (3 + k * 3) + (Math.random() - 0.5) * 8));
    for (let i = D.saved + D.lost; i < D.n; i++) {
      const c = ctx.actors.civilian({ style: 'worker' }), a = rnd(0, 6.28), r = rnd(5, 11), x = ev.pos.x + Math.cos(a) * r, z = ev.pos.z + Math.sin(a) * r;
      c.position.set(x, ctx.world.groundHeight(x, z) + 1, z); c.home = c.position.clone(); c.hp = 70; civSet(c, 'wave'); E.work.push(c);
    }
    for (let i = 0; i < 2; i++) { const a = rnd(0, 6.28), x = ev.pos.x + Math.cos(a) * 30, z = ev.pos.z + Math.sin(a) * 30; const c = ctx.actors.civilian(); c.position.set(x, ctx.world.groundHeight(x, z) + 1, z); c.home = c.position.clone(); c.bystander = true; civSet(c, i ? 'photo' : 'watch'); E.work.push(c); }
    installHooks(ctx);
    E.unblast = onBlast((pos, r) => { if (ev.state === 'active' && E.src?.alive && r >= 16 && Math.hypot(pos.x - ev.pos.x, pos.z - ev.pos.z) < 40) D.hit = (D.hit || 0) + 1; });
    scareCrowd(ctx, ev.pos, 70);
  },
  despawn(ev, ctx) {
    const E = ev.ent;
    E.unblast?.(); E.unblast = null;
    for (const c of E.work || []) ctx.actors.release(c);
    if (E.src?.alive) { E.src.alive = false; ctx.scene.remove(E.src.group); const i = ctx.enemies.list.indexOf(E.src); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    E.work = []; E.fires = []; E.src = null;
  },
  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent;
    E.t += dt; E.fx += dt;
    const k = D.src ? Math.min(1, 0.45 + (D.t / D.limit) * 0.7) : Math.max(0, E.out ?? 0);
    if (!D.src && E.out == null) E.out = 1;
    if (!D.src) E.out = Math.max(0, (E.out ?? 1) - dt / 6);
    for (const c of E.work) { civTick(ctx, c, dt, ev.pos); if (!c.bystander && c.mode === 'wave' && ev.state === 'active') c.hp -= dt * (D.src ? 1.1 * k : 0); }
    if (E.fx > 0.1) {
      E.fx = 0;
      for (const f of E.fires) { if (Math.random() > k) continue; _v.copy(f); ctx.fx.smoke(_v.clone(), new THREE.Vector3(0, 8, 0), 2.6 * k + 0.6, 0.42, 0.03); ctx.fx.burst?.(_v.clone().setY(_v.y + 0.5), 2, { speed: 7, color: FIRE, size: 2.6, lifetime: 0.6, gravity: -4 }); }
    }
    // secondary blasts
    if (D.src && FIRES[D.v].blasts && D.t > 30 && ev.state === 'active') {
      E.pulse -= dt;
      if (E.pulse <= 0) { E.pulse = rnd(13, 19); D.pulses++; const f = E.fires[(Math.random() * E.fires.length) | 0]; ctx.fx.explosion(f.clone().setY(f.y + 2), 2, false); ctx.havoc?.blast(f.clone(), 9, 25, 10); scareCrowd(ctx, f, 60); ctx.mgr.ui.toast('SECONDARY EXPLOSION', 'The core is getting worse.', 'accident'); if (D.pulses >= 2) D.big = true; }
    }
    // evacuate: hover close and the worker runs for the street
    if (ev.state === 'active') for (const c of E.work) {
      if (c.bystander || c.mode !== 'wave') continue;
      c.hold = c.position.distanceTo(ctx.player.position) < 9 ? (c.hold || 0) + dt : Math.max(0, (c.hold || 0) - dt * 0.5);
      if (c.hold > 1.2) { civSet(c, 'flee', { from: ev.pos.clone() }); c.evac = true; D.saved++; ev.stats.civSaved++; ctx.mgr.ui.toast('WORKER EVACUATED', '', 'accident'); }
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (ev.state === 'active') D.t += dt;
    if (!ev.spawned) return;
    ev.mpos.set(E.src?.alive ? E.src.position.x : ev.pos.x, ev.pos.y + 10, E.src?.alive ? E.src.position.z : ev.pos.z);
    if (D.src && E.src && !E.src.alive) { D.src = false; m.setObj(ev, 'src', { done: true }); m.ui.toast('FIRE SOURCE DESTROYED', 'The flames are dying down.', 'accident'); }
    for (const c of E.work) if (!c.bystander && c.mode === 'wave' && c.hp <= 0) { c.mode = 'idle'; c.group.visible = false; c.dead = true; D.lost++; ev.stats.civLost++; m.ui.toast('A WORKER WAS LOST', '', 'accident'); }
    const gone = E.work.filter((c) => !c.bystander && (c.evac || c.dead)).length + (D.saved + D.lost - E.work.filter((c) => !c.bystander && (c.evac || c.dead)).length);
    m.setObj(ev, 'work', { progress: `${D.saved}/${D.n}` });
    if (ev.state === 'active' && D.t > D.limit && D.src && !D.exploded) {
      D.exploded = true; ctx.fx.explosion(ev.pos.clone().setY(ev.pos.y + 3), 4.5, true); ctx.havoc?.blast(ev.pos.clone(), 24, 70, 18); scareCrowd(ctx, ev.pos, 120);
      addAftermath(m, { kind: 'scorch', x: ev.pos.x, z: ev.pos.z, ttl: 900, r: 14 }); comment(m, 'accident', ev);
      m.fail(ev, 'the site exploded'); return;
    }
    if (!D.src && D.saved + D.lost >= D.n) {
      if (!D.lost) m.setObj(ev, 'lost', { done: true });
      if (!D.big && !D.hit) m.setObj(ev, 'blast', { done: true });
      if (D.t <= 90) m.setObj(ev, 'fast', { done: true });
      if (D.big || D.hit) addAftermath(m, { kind: 'scorch', x: ev.pos.x, z: ev.pos.z, ttl: 500, r: 9 });
      comment(m, 'accident', ev);
      m.complete(ev, D.lost ? 'partial' : 'contained');
    }
    void gone;
  },
});

// ------------------------------------------------------------------ falling structure
const TILT = {
  crane: { name: 'CRANE ABOUT TO FALL', desc: 'A damaged crane is leaning over a street. Hold it steady and keep people out of the fall zone.', h: 44, credits: 115 },
  pylon: { name: 'FALLING STEEL PYLON', desc: 'A transmission pylon is buckling above a block. Brace it before it comes down.', h: 38, credits: 100 },
  billboard: { name: 'STORM-HIT BILLBOARD', desc: 'Strong wind tore a billboard half off its frame. Secure it before it lands on the street.', h: 28, credits: 90 },
};
registerType({
  id: 'tilt', name: 'FALLING STRUCTURE', category: 'accident', scale: 'small',
  weight: 0.9, cooldown: 100, par: 60, radius: 120, difficulty: 1,
  regions: { industrial: 1.5, commercial: 1.2, financial: 1, tech: 1, residential: 0.8, suburb: 0.6, leisure: 0.7, tower: 0.9 },
  weather: { rain: 1.5, storm: 2.5 },
  rewards: { credits: 100, components: 2, database: 'structural_alerts' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(TILT[ev.data.v].credits * (form === 'collapsed' ? 0.3 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 340, 1100),

  create(ev, ctx, params) {
    const w = ctx.env?.weatherKey;
    const v = params.v || (w === 'storm' || w === 'rain' ? 'billboard' : ['crane', 'pylon', 'billboard'][(Math.random() * 3) | 0]), T = TILT[v];
    const ang = Math.random() * Math.PI * 2;
    ev.name = T.name; ev.desc = T.desc;
    ev.data = { v, ang, tilt: 0.05, brace: 0, t: 0, civ: 3, evac: 0, fell: false, hit: 0, limit: 0.5 };
    ev.objectives = [
      { id: 'brace', text: 'Hold the structure until it is secured', progress: '0%' },
      { id: 'zone', text: 'Clear the fall zone of civilians', optional: true, progress: '0/3' },
      { id: 'fast', text: 'Secure it within 40 s of engaging', optional: true },
    ];
    ev.pos.y = ctx.world.groundHeight(ev.pos.x, ev.pos.z);
  },
  spawn(ev, ctx) {
    const D = ev.data, T = TILT[D.v], E = ev.ent, g = new THREE.Group(), h = T.h;
    E.t = 0; E.fx = 0; E.civ = [];
    if (D.v === 'crane') { const mast = new THREE.Mesh(new THREE.BoxGeometry(1.8, h, 1.8), M_ORANGE); mast.position.y = h / 2; const boom = new THREE.Mesh(new THREE.BoxGeometry(h * 0.8, 1.2, 1.2), M_ORANGE); boom.position.set(h * 0.3, h - 1, 0); const cw = new THREE.Mesh(new THREE.BoxGeometry(4, 3, 3), M_DARK); cw.position.set(-h * 0.12, h - 3, 0); g.add(mast, boom, cw); }
    else if (D.v === 'pylon') { for (const s of [-1, 1]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.7, h, 0.7), M_STEEL); leg.position.set(s * 2, h / 2, 0); leg.rotation.z = -s * 0.07; g.add(leg); } const arm = new THREE.Mesh(new THREE.BoxGeometry(h * 0.5, 0.5, 0.5), M_STEEL); arm.position.y = h * 0.9; g.add(arm); }
    else { for (const s of [-1, 1]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.9, h, 0.9), M_STEEL); leg.position.set(s * 9, h / 2, 0); g.add(leg); } const board = new THREE.Mesh(new THREE.BoxGeometry(24, 9, 0.8), new THREE.MeshStandardMaterial({ color: 0x2f6fb0, emissive: 0x143a66, emissiveIntensity: 0.6 })); board.position.y = h - 2; g.add(board); }
    g.position.set(ev.pos.x, ev.pos.y, ev.pos.z); ctx.scene.add(g); E.g = g; E.h = h;
    // fall zone marker: a long strip on the ground in the lean direction
    const len = h * 1.05, zone = new THREE.Mesh(new THREE.PlaneGeometry(len, 14), M_ZONE); zone.rotation.x = -Math.PI / 2; zone.rotation.z = D.ang; zone.position.set(ev.pos.x + Math.cos(D.ang) * len / 2, ev.pos.y + 0.35, ev.pos.z + Math.sin(D.ang) * len / 2);
    ctx.scene.add(zone); E.zone = zone;
    const nC = D.civ - D.evac;
    for (let i = 0; i < nC; i++) { const c = ctx.actors.civilian(), s = len * (0.3 + 0.2 * i), x = ev.pos.x + Math.cos(D.ang) * s + Math.sin(D.ang) * rnd(-3, 3), z = ev.pos.z + Math.sin(D.ang) * s - Math.cos(D.ang) * rnd(-3, 3); c.position.set(x, ctx.world.groundHeight(x, z) + 1, z); c.home = c.position.clone(); civSet(c, i % 2 ? 'photo' : 'watch'); c.inZone = true; E.civ.push(c); }
    this._pose(ev);
  },
  despawn(ev, ctx) { const E = ev.ent; for (const c of E.civ || []) ctx.actors.release(c); if (E.g) ctx.scene.remove(E.g); if (E.zone) ctx.scene.remove(E.zone); E.civ = []; E.g = null; E.zone = null; },
  _pose(ev) { const D = ev.data, g = ev.ent.g; if (!g) return; g.rotation.set(0, -D.ang, 0); g.rotateZ(-D.tilt); },
  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, pl = ctx.player.position;
    E.t += dt; E.fx += dt;
    for (const c of E.civ) civTick(ctx, c, dt, ev.pos);
    if (D.fell) { D.tilt = Math.min(1.5, D.tilt + dt * (0.3 + D.tilt * 3)); this._pose(ev); return; }
    if (ev.state !== 'active') { this._pose(ev); return; }
    // bracing: hover beside the structure (any height along it, within 14 m of its axis)
    const braced = Math.hypot(pl.x - ev.pos.x, pl.z - ev.pos.z) < 15 && pl.y < ev.pos.y + E.h + 8;
    D.t += dt;
    if (braced) { D.brace += dt; D.tilt = Math.max(0.02, D.tilt - dt * 0.035); } else D.tilt += dt * (D.v === 'billboard' ? 0.016 : 0.011);
    this._pose(ev);
    if (E.fx > 0.15) { E.fx = 0; if (braced) ctx.fx.sparks?.(_v.set(ev.pos.x, ev.pos.y + E.h * 0.5, ev.pos.z)); if (D.tilt > 0.2) ctx.fx.smoke?.(_v.set(ev.pos.x, ev.pos.y + E.h * 0.8, ev.pos.z).clone(), new THREE.Vector3(0, 1, 0), 0.8, 0.2); }
    // people in the fall zone run when the hero comes close
    for (const c of E.civ) if (c.inZone && c.position.distanceTo(pl) < 11) { c.inZone = false; D.evac++; civSet(c, 'flee', { from: _v.set(ev.pos.x + Math.cos(D.ang) * E.h * 0.5, 0, ev.pos.z + Math.sin(D.ang) * E.h * 0.5).clone() }); }
  },
  logic(ev, dt, ctx) {
    const D = ev.data, m = ctx.mgr, E = ev.ent;
    if (!ev.spawned) return;
    ev.mpos.set(ev.pos.x, ev.pos.y + E.h + 6, ev.pos.z);
    if (D.fell) {
      if (!D.landed && D.tilt > 1.4) { D.landed = true; const len = E.h * 0.7; _v.set(ev.pos.x + Math.cos(D.ang) * len, ev.pos.y + 2, ev.pos.z + Math.sin(D.ang) * len); ctx.fx.explosion(_v.clone(), 2.6, true); ctx.havoc?.blast(_v.clone(), 18, 60, 16); scareCrowd(ctx, _v, 100); ev.stats.collateral += 2; for (const c of E.civ) if (c.inZone) { c.dead = true; c.group.visible = false; ev.stats.civLost++; } }
      if (D.landed && !D.done) { D.done = true; addAftermath(m, { kind: 'scorch', x: _v.x, z: _v.z, ttl: 900, r: 10 }); comment(m, 'accident', ev); m.fail(ev, 'the structure collapsed'); }
      return;
    }
    if (ev.state !== 'active') return;
    m.setObj(ev, 'brace', { progress: `${Math.min(100, Math.round(D.brace / 14 * 100))}%` });
    m.setObj(ev, 'zone', { progress: `${D.evac}/${D.civ}`, done: D.evac >= D.civ });
    if (D.tilt > D.limit) { D.fell = true; m.ui.toast('IT IS COMING DOWN', 'Too late to hold it.', 'accident'); return; }
    if (D.brace >= 14) {
      if (D.t <= 40) m.setObj(ev, 'fast', { done: true });
      for (const c of E.civ) if (c.inZone) c.inZone = false;
      m.complete(ev, 'secured');
    }
  },
});

// ------------------------------------------------------------------ storm winds
const G_SIGN = new THREE.BoxGeometry(3.2, 2.2, 0.25), G_BIN = new THREE.CylinderGeometry(0.8, 0.7, 1.7, 10);   // shared by every gale
const GALE = { name: 'STORM WINDS', desc: 'Violent gusts are dragging loose objects towards a street and rattling cars. Carry the objects to safety and move the cars out of the gust zone.', credits: 105 };
function inertCar(ctx) {
  const a = ctx.actors.car('sedan'); a.alive = false; a.label = 'CIVILIAN CAR';
  const i = ctx.enemies.list.indexOf(a); if (i >= 0) ctx.enemies.list.splice(i, 1);
  return a;
}
registerType({
  id: 'gale', name: 'STORM WINDS', category: 'accident', scale: 'small',
  weight: 0.8, cooldown: 110, par: 90, radius: 80, difficulty: 1,
  regions: { industrial: 1, commercial: 1.2, financial: 1, tech: 0.8, residential: 1, suburb: 0.8, leisure: 1, tower: 0.8 },
  weather: { storm: 3, rain: 1.6, cloudy: 1.1, clear: 0.15, fog: 0.1 },
  rewards: { credits: 100, components: 2, database: 'storm_response_log' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(GALE.credits * (form === 'partial' ? 0.55 : 1)) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 330, 1100),

  create(ev, ctx, params) {
    const ang = params.ang ?? Math.random() * 6.283, nO = params.n ?? 3, nC = params.nc ?? 2;
    ev.name = GALE.name; ev.desc = GALE.desc;
    ev.pos.y = ctx.world.groundHeight(ev.pos.x, ev.pos.z);
    ev.data = { ang, nO, nC, secured: 0, hit: 0, cleared: 0, carLost: 0, t: 0, limit: 115 - Math.min(30, ev.difficulty * 8) };
    ev.objectives = [
      { id: 'objs', text: 'Carry the loose objects to the safe spot', progress: `0/${nO}` },
      { id: 'cars', text: 'Move the cars out of the gust zone', progress: `0/${nC}` },
      { id: 'nohit', text: 'Let nothing slam into the street', optional: true },
      { id: 'fast', text: 'Calm the scene within 80 s of engaging', optional: true },
    ];
  },
  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent, wx = Math.cos(D.ang), wz = Math.sin(D.ang), px = -wz, pz = wx;
    E.t = 0; E.fx = 0; E.gust = 6; E.objs = []; E.cars = []; E.civ = []; E.carryP = null; E.carrying = null;
    const at = (a, b) => { const x = ev.pos.x + wx * a + px * b, z = ev.pos.z + wz * a + pz * b; return { x, z, y: ctx.world.groundHeight(x, z) }; };
    E.im = at(36, 26);
    E.dz = makeRing(ctx, ev.pos.x, ev.pos.z, 16, true);
    const sq = at(-26, -22), sf = findOpenGround(ctx.world, sq.x, sq.z, 6, 40);
    E.sz = makeRing(ctx, sf.x, sf.z, 7, false);
    for (let i = 0; i < D.nC - D.cleared - D.carLost; i++) {
      const c = inertCar(ctx), a = i * 3.1 + 0.4, x = ev.pos.x + Math.cos(a) * 7, z = ev.pos.z + Math.sin(a) * 7;
      ctx.actors.place(c, x, z, null, 1.1); c.group.rotation.y = a + 1.2;
      E.cars.push({ car: c, group: c.group, position: c.position, hold: 0, reach: 9, lift: 1.1, hp: 100, delivered: false, gone: false });
    }
    for (let i = 0; i < D.nO - D.secured - D.hit; i++) {
      const bin = i % 2 === 1, m = new THREE.Mesh(bin ? G_BIN : G_SIGN, bin ? M_STEEL : M_ORANGE), q = at(-10 - i * 3, 26 + (i - 1) * 5);
      m.position.set(q.x, q.y + (bin ? 0.9 : 1.2), q.z); ctx.scene.add(m);
      E.objs.push({ group: m, position: m.position, baseY: q.y, lift: bin ? 0.9 : 1.2, reach: 8, hold: 0, delivered: false, gone: false, spd: 0.65 + Math.random() * 0.35, ph: Math.random() * 6 });
    }
    for (let i = 0; i < 2; i++) { const c = ctx.actors.civilian(), q = at(36 + i * 3, 26 + (i ? 4 : -4)); c.position.set(q.x, ctx.world.groundHeight(q.x, q.z) + 1, q.z); c.home = c.position.clone(); civSet(c, 'watch'); c.bystander = true; E.civ.push(c); }
    scareCrowd(ctx, ev.pos, 50);
  },
  despawn(ev, ctx) {
    const E = ev.ent;
    for (const c of E.civ || []) ctx.actors.release(c);
    for (const c of E.cars || []) { c.car.inside = false; c.car.group.rotation.z = 0; ctx.actors.release(c.car); }
    for (const o of E.objs || []) ctx.scene.remove(o.group);
    dropZone(ctx, E.dz); dropZone(ctx, E.sz);
    E.civ = []; E.cars = []; E.objs = []; E.dz = E.sz = null; E.carryP = null;
  },
  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, wx = Math.cos(D.ang), wz = Math.sin(D.ang), m = ctx.mgr;
    E.t += dt; E.fx += dt;
    for (const c of E.civ) civTick(ctx, c, dt, ev.pos);
    const live = ev.state === 'active';
    // wind streaks along the gust direction
    if (E.fx > 0.14) { E.fx = 0; _v.set(ev.pos.x - wx * 30 + (Math.random() - 0.5) * 40, ev.pos.y + 1 + Math.random() * 6, ev.pos.z - wz * 30 + (Math.random() - 0.5) * 40); ctx.fx.smoke?.(_v.clone(), new THREE.Vector3(wx * 16, 0.4, wz * 16), 0.9, 0.12, 0.03); }
    // loose objects creep towards the street; hitting it is a loss
    for (const o of E.objs) {
      if (o.delivered || o.gone) continue;
      o.group.rotation.y += dt * 0.5; o.group.rotation.z = Math.sin(E.t * 2.2 + o.ph) * 0.18;
      if (!live || o.held) continue;
      o.position.x += wx * o.spd * dt; o.position.z += wz * o.spd * dt; o.position.y = o.baseY + o.lift + Math.abs(Math.sin(E.t * 3 + o.ph)) * 0.5;
      if (Math.hypot(o.position.x - E.im.x, o.position.z - E.im.z) < 3.2) {
        o.gone = true; o.group.visible = false; D.hit++; ctx.fx.sparks?.(o.position.clone()); ctx.fx.explosion?.(o.position.clone(), 0.7, false);
        m.ui.toast('IT HIT THE STREET', 'A loose object slammed down.', 'accident');
        for (const c of E.civ) civSet(c, 'flee', { from: o.position.clone() });
      }
    }
    // gusts rattle the parked cars inside the zone
    if (live) {
      E.gust -= dt;
      if (E.gust <= 0) {
        E.gust = 8 + Math.random() * 3; ctx.fx.smoke?.(ev.pos.clone().setY(ev.pos.y + 2), new THREE.Vector3(wx * 20, 1, wz * 20), 2.5, 0.2, 0.05);
        for (const c of E.cars) {
          if (c.delivered || c.gone || c.held) continue;
          c.hp -= 22; c.group.rotation.z = (Math.random() - 0.5) * 0.25;
          if (c.hp <= 0) { c.gone = true; c.group.rotation.z = 1.3; D.carLost++; m.ui.toast('A CAR WAS WRECKED', 'The gusts flipped it.', 'accident'); }
        }
      }
    }
    D.secured += propTick(ctx, ev, E.objs, E.sz, dt, { cat: 'accident' }).length;
    D.cleared += propTick(ctx, ev, E.cars, E.dz, dt, { out: true, cat: 'accident', canTake: (c) => !c.gone }).length;
  },
  logic(ev, dt, ctx) {
    const D = ev.data, m = ctx.mgr, E = ev.ent;
    if (!ev.spawned) return;
    if (ev.state === 'active') D.t += dt;
    const nxt = E.carryP ? (E.carryP.car ? E.dz : E.sz) : (E.objs.find((o) => !o.delivered && !o.gone) ? E.objs.find((o) => !o.delivered && !o.gone).position : E.cars.find((c) => !c.delivered && !c.gone)?.position);
    ev.mpos.set(nxt?.x ?? ev.pos.x, (nxt?.y ?? ev.pos.y) + 8, nxt?.z ?? ev.pos.z);
    m.setObj(ev, 'objs', { progress: `${D.secured}/${D.nO}`, done: D.secured + D.hit >= D.nO && D.hit === 0 });
    m.setObj(ev, 'cars', { progress: `${D.cleared}/${D.nC}`, done: D.cleared + D.carLost >= D.nC && D.carLost === 0 });
    if (ev.state !== 'active') return;
    if (D.t > D.limit) {                                          // out of time: whatever is left is lost
      for (const o of E.objs) if (!o.delivered && !o.gone) { o.gone = true; o.group.visible = false; D.hit++; if (E.carryP === o) E.carryP = null; }
      for (const c of E.cars) if (!c.delivered && !c.gone) { c.gone = true; D.carLost++; if (E.carryP === c) E.carryP = null; }
    }
    if (D.secured + D.hit >= D.nO && D.cleared + D.carLost >= D.nC) {
      if (!D.hit) m.setObj(ev, 'nohit', { done: true });
      if (D.t <= 80) m.setObj(ev, 'fast', { done: true });
      comment(m, 'accident', ev);
      if (D.secured + D.cleared === 0) m.fail(ev, 'the storm won'); else m.complete(ev, D.hit || D.carLost ? 'partial' : 'calmed');
    }
  },
});
void civTick;

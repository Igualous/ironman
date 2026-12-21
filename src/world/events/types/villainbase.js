// ---------------------------------------------------------------------------
// VILLAIN BASES + the short story arc of each recurring villain (src/world/villains).
//   Arc (persisted in livingSave.data.vil[id].arc, see vilState in villain.js):
//     dormant --(seen once, a few minutes later)--> trace   a clue event (investigate / datacache, flagged with the villain)
//     trace   --(clues collected)-------------------> base   a marked lead: the villain's own base
//     base    --(raid)--> 1. cut the operation (destroy the key equipment, optional: crew / intel / alarm)
//                         2. the villain comes out: SPECIAL BATTLE inside the base (x1.35 HP, arena hazards, drone waves)
//                         defeated -> arc done, base deactivated          escaped -> base abandoned, arc re-arms, it returns stronger
//   One base per villain, each with its own theme + layout (all props / geometries / materials are module-level and shared):
//     tetrad    underground lab  (shed with a hatch + ramp, specimen tanks, prototype turrets)
//     gunmetal  industrial shed  (gantry, crate stacks, munitions presses)
//     bastion   abandoned military complex on the outskirts (fenced yard, watch towers, radar, fuel depot)
//     arclight  tech platform    (raised deck on pylons, tesla coils)
//     nightjar  occupied corporate tower (facade server floors, roof antenna, lobby guards, recon drones)
//     vantage   hidden hangar on the outskirts (launch rail, fuel tanks, tracker dish)
// Reuses: crew.js (subordinates), investigate / datacache (clue step), rewards.js via the manager, news.js, villain.js settle().
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType, isLive } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { findOpenGround } from '../crime/ground.js';
import { crewTick, setBhv, neutral } from '../crime/crew.js';
import { scareCrowd } from '../crime/civ.js';
import { addAftermath } from '../crime/aftermath.js';
import { towers, openFace } from './common.js';
import { livingSave } from '../save.js';
import { createVillain, DEFS, VILLAIN_IDS } from '../../villains/defs.js';
import { record as newsRecord, placeName } from '../../reputation/news.js';
import { t } from '../../../i18n/index.js';
import { vilState, gate, settle, HOVER, TIER, doneCount } from './villain.js';

const rnd = (a, b) => a + Math.random() * (b - a);

// ------------------------------------------------------------------ shared geometry / materials
const GC = new Map();
const BOX = (w, h, d) => { const k = `b${w},${h},${d}`; let g = GC.get(k); if (!g) GC.set(k, g = new THREE.BoxGeometry(w, h, d)); return g; };
const CYL = (r, h) => { const k = `c${r},${h}`; let g = GC.get(k); if (!g) GC.set(k, g = new THREE.CylinderGeometry(r, r, h, 12)); return g; };
const SPH = (r) => { const k = `s${r}`; let g = GC.get(k); if (!g) GC.set(k, g = new THREE.SphereGeometry(r, 12, 8)); return g; };
const MC = new Map();
const MAT = (c, e = 0, ei = 1) => { const k = `${c}/${e}/${ei}`; let m = MC.get(k); if (!m) MC.set(k, m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.45, emissive: e, emissiveIntensity: e ? ei : 0 })); return m; };
const CONCRETE = MAT(0x5b5f63), STEEL = MAT(0x3a4048), DARK = MAT(0x1b1f25), GLASS = MAT(0x15222e, 0x2a5a78, 0.35);
const TERM = MAT(0x103040, 0x2ad0ff, 1);

// ------------------------------------------------------------------ the six bases
const TH = {
  tetrad:   { name: 'TETRAD LABORATORY', what: 'an underground laboratory', acc: 0x40ffc8, crew: 5, goods: 'SPECIMEN TANK', goodsText: 'Destroy the specimen tanks', n: 3, term: 'RESEARCH TERMINAL', haz: 0x40ffc8 },
  gunmetal: { name: 'GUNMETAL ARMS SHED', what: 'an industrial arms shed', acc: 0xff7a22, crew: 6, goods: 'MUNITIONS PRESS', goodsText: 'Destroy the munitions presses', n: 3, term: 'ORDER LEDGER', haz: 0xff7a22 },
  bastion:  { name: 'BASTION OUTPOST', what: 'an abandoned military complex', acc: 0xff9a30, crew: 6, goods: 'FUEL DEPOT', goodsText: 'Blow the fuel depot and radar', n: 3, term: 'COMMAND CONSOLE', haz: 0xff9a30 },
  arclight: { name: 'ARCLIGHT PLATFORM', what: 'a technology platform', acc: 0x6fe3ff, crew: 5, goods: 'TESLA COIL', goodsText: 'Destroy the tesla coils', n: 3, term: 'GRID CONTROLLER', haz: 0x6fe3ff },
  nightjar: { name: 'NIGHTJAR TOWER', what: 'an occupied corporate tower', acc: 0x9a6bff, crew: 4, goods: 'FLOOR SERVER NODE', goodsText: 'Wreck the server floors', n: 3, term: 'SECURITY ARCHIVE', haz: 0x9a6bff },
  vantage:  { name: 'VANTAGE HANGAR', what: 'a hidden hangar', acc: 0xff3a4a, crew: 5, goods: 'FUEL TANK', goodsText: 'Destroy the fuel tanks and tracker array', n: 3, term: 'FLIGHT PLAN CACHE', haz: 0xff3a4a },
};
export const BASE_IDS = Object.keys(TH);
const TRACE = { gunmetal: 'investigate', bastion: 'investigate', tetrad: 'investigate', arclight: 'datacache', nightjar: 'datacache', vantage: 'datacache' };
const REG = { tetrad: ['industrial'], gunmetal: ['industrial'], bastion: ['suburb', 'industrial'], arclight: ['tech'], nightjar: ['financial', 'commercial', 'tech'], vantage: ['suburb', 'industrial'] };
const FAR = { bastion: [650, 1150], vantage: [650, 1150] };           // outskirts: far from the hero and away from the downtown core
const REWB = { gunmetal: 340, vantage: 300, nightjar: 320, arclight: 380, tetrad: 400, bastion: 520 };

// ------------------------------------------------------------------ builders
// local frame: +z is the front (where the crew stands); x lateral. world = centre + R(yaw) * (dx, dz)
function ctxB(ev, ctx, D) {
  const w = ctx.world, cx = ev.pos.x, cz = ev.pos.z, c = Math.cos(D.yaw), s = Math.sin(D.yaw), out = { w, goods: [], extra: [], hz: [], term: null, alarmC: null };
  out.xz = (dx, dz) => [cx + dx * c + dz * s, cz - dx * s + dz * c];
  out.prop = (geo, mat, dx, dz, y, sx = 1, sz = 1, ry = 0, rx = 0) => {          // y: centre height above the local ground (sx/sz unused scale hooks keep calls short)
    const [x, z] = out.xz(dx, dz), m = new THREE.Mesh(geo, mat);
    m.position.set(x, w.groundHeight(x, z) + y, z); m.rotation.set(rx, D.yaw + ry, 0); m.scale.set(sx, 1, sz); ctx.scene.add(m); ev.ent.props.push(m); return m;
  };
  out.tgt = (label, dx, dz, y, hp, geo, mat) => {
    const [x, z] = out.xz(dx, dz), g = new THREE.Mesh(geo, mat); g.position.set(x, w.groundHeight(x, z) + y, z); ctx.scene.add(g);
    const c2 = { kind: 'cache', label, group: g, alive: true, health: hp, maxHealth: hp, radius: 2.6, position: g.position, takeDamage: (a, h2) => ctx.enemies._damage(c2, a, h2), onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(c2.position.clone(), 1.8, false); } };
    ctx.enemies.list.push(c2); out.goods.push(c2); out.hz.push(new THREE.Vector3(x, w.groundHeight(x, z), z)); return c2;
  };
  out.terminal = (label, dx, dz, need) => {
    const [x, z] = out.xz(dx, dz), y = w.groundHeight(x, z) + 0.9;
    out.prop(BOX(1.2, 1.6, 0.8), TERM, dx, dz, 0.9);
    out.term = { label, pos: new THREE.Vector3(x, y, z), hold: 0, need, done: false };
  };
  out.alarm = (dx, dz) => { out.alarmC = out.tgt('ALARM CONSOLE', dx, dz, 0.9, 60, BOX(1.2, 1.6, 0.8), TERM); out.goods.pop(); out.hz.pop(); };
  out.turret = (dx, dz, y) => { const [x, z] = out.xz(dx, dz); out.prop(BOX(2.2, y, 2.2), STEEL, dx, dz, y / 2); out.extra.push(ctx.enemies.spawnTurret(new THREE.Vector3(x, w.groundHeight(x, z) + y + 0.5, z))); };
  out.drones = (n, label, h = 14) => { for (let i = 0; i < n; i++) { const d = ctx.enemies.spawnDrone(new THREE.Vector3(cx + rnd(-12, 12), (D.roof?.y ?? ev.pos.y) + h + i * 2, cz + rnd(-12, 12))); d.label = label; out.extra.push(d); } };
  return out;
}

const BUILD = {
  tetrad(B, D) {                                            // shed over a hatch; the lab is below, its tanks and terminal are in the yard shaft
    B.prop(BOX(17, 6, 0.6), CONCRETE, 0, -11, 3); B.prop(BOX(0.6, 6, 11), CONCRETE, -8.5, -6, 3); B.prop(BOX(0.6, 6, 11), CONCRETE, 8.5, -6, 3);
    for (let i = 0; i < 3; i++) B.prop(BOX(17, 0.4, 0.5), STEEL, 0, -9 + i * 3.5, 6.2);
    B.prop(BOX(6, 0.3, 6), DARK, 0, -4, 0.15); B.prop(BOX(4.4, 0.2, 4.4), MAT(0x0a3a30, 0x40ffc8, 0.9), 0, -4, 0.35);        // the hatch + its glow
    B.prop(BOX(4, 0.4, 9), STEEL, 0, 3.5, 0.9, 1, 1, 0, 0.2);                                                                   // ramp down to the lab
    for (let i = 0; i < 3; i++) B.tgt('SPECIMEN TANK', (i - 1) * 5, -8, 1.6, 120, CYL(1.1, 3.2), MAT(0x0d4a3c, 0x40ffc8, 0.8));
    B.terminal('RESEARCH TERMINAL', 0, -2, 4); B.alarm(9, 2);
    B.turret(-7, 1, 4); B.turret(7, 1, 4);
  },
  gunmetal(B, D) {                                          // big shed, gantry, stacked crates
    B.prop(BOX(24, 7, 0.7), STEEL, 0, -13, 3.5); B.prop(BOX(0.7, 7, 12), STEEL, -12, -7, 3.5); B.prop(BOX(0.7, 7, 12), STEEL, 12, -7, 3.5);
    for (const x of [-9, 9]) B.prop(BOX(1.2, 11, 1.2), MAT(0x6a5a3a), x, -3, 5.5);
    B.prop(BOX(20, 1.1, 1.3), MAT(0x6a5a3a), 0, -3, 11);
    for (let i = 0; i < 6; i++) B.prop(BOX(2.8, 2.2, 2.8), MAT(0x3a3f4a, 0xff9a30, 0.45), -9 + i * 3.6, 4 + (i % 2) * 2, 1.1 + (i % 3 === 0 ? 2.2 : 0));
    for (let i = 0; i < 3; i++) B.tgt('MUNITIONS PRESS', (i - 1) * 6.5, -9, 1.3, 130, BOX(3.2, 2.6, 2.4), MAT(0x3b3028, 0xff7a22, 0.7));
    B.terminal('ORDER LEDGER', 0, -4, 4); B.alarm(-9, -1);
    B.drones(2, 'HIRED DRONE', 10);
  },
  bastion(B, D) {                                           // fenced complex: bunkers, towers, radar, fuel depot
    for (let i = 0; i < 16; i++) { if (i === 4) continue; const a = (i / 16) * 6.283; B.prop(BOX(9, 3, 0.6), CONCRETE, Math.cos(a) * 30, Math.sin(a) * 30, 1.5, 1, 1, -a + 1.57); }
    for (const [x, z] of [[-20, -20], [20, -20], [-20, 20], [20, 20]]) B.prop(BOX(7, 3.2, 7), MAT(0x4a4f44), x, z, 1.6);
    B.turret(-14, -22, 7); B.turret(14, -22, 7);
    B.tgt('RADAR DISH', -12, -16, 4, 140, CYL(3.4, 0.6), MAT(0x4a4f44, 0xff9a30, 0.25));
    B.prop(BOX(0.8, 4, 0.8), STEEL, -12, -16, 2);
    for (let i = 0; i < 2; i++) B.tgt('FUEL DEPOT', 8 + i * 6, -16, 2.2, 150, CYL(2.2, 4.4), MAT(0x6a2a20, 0xff5a30, 0.55));
    B.terminal('COMMAND CONSOLE', 0, -12, 5); B.alarm(14, -8);
  },
  arclight(B, D) {                                          // raised deck on pylons with three coils
    for (const [x, z] of [[-9, -9], [9, -9], [-9, 1], [9, 1]]) B.prop(BOX(1.3, 7, 1.3), STEEL, x, z, 3.5);
    B.prop(BOX(20, 0.8, 13), STEEL, 0, -4, 7.2); B.prop(BOX(4, 0.4, 9), STEEL, 0, 6, 3.4, 1, 1, 0, -0.62);                     // deck + access ramp
    for (let i = 0; i < 3; i++) { B.tgt('TESLA COIL', (i - 1) * 6, -4, 10.2, 110, CYL(0.8, 5.2), MAT(0x1a3c4a, 0x6fe3ff, 0.9)); B.prop(SPH(1.2), MAT(0x1a3c4a, 0x6fe3ff, 1.2), (i - 1) * 6, -4, 13.4); }
    B.terminal('GRID CONTROLLER', 0, 4, 4); B.alarm(-10, 6);
    B.drones(3, 'STATIC RELAY', 12);
  },
  nightjar(B, D) {                                          // facade floors of a corporate tower; D.roof = the tower top
    const f = D.face, [x0, z0] = [0, 0];
    void x0; void z0;
    if (D.fake) B.prop(BOX(14, 28, 10), DARK, 0, -8.5, 14);
    const R = D.roof, h = R.y - B.w.groundHeight(R.x, R.z);
    for (let i = 0; i < 3; i++) {                           // lit window strips along the facade + one server floor per strip
      const y = Math.min(h - 4, 6 + i * 7), dx = (i - 1) * 6;
      B.prop(BOX(16, 1.4, 0.3), GLASS, 0, -3.5, y + 2.4);
      B.tgt('FLOOR SERVER NODE', dx, -3.2, y, 120, BOX(2.6, 2.2, 1.4), MAT(0x201a38, 0x9a6bff, 0.8));
    }
    B.prop(BOX(14, 0.5, 5), STEEL, 0, 3, 3.2);              // lobby canopy
    B.terminal('SECURITY ARCHIVE', 0, 2.5, 4); B.alarm(7, 3);
    B.drones(3, 'RECON DRONE', Math.max(8, h + 5));
    void f;
  },
  vantage(B, D) {                                           // hangar: back wall, side walls, arch beams, launch rail
    B.prop(BOX(22, 8, 0.8), STEEL, 0, -13, 4); B.prop(BOX(0.8, 8, 14), STEEL, -11, -6, 4); B.prop(BOX(0.8, 8, 14), STEEL, 11, -6, 4);
    for (let i = 0; i < 4; i++) B.prop(BOX(22.5, 0.6, 0.8), CONCRETE, 0, -12 + i * 4, 8.3);
    B.prop(BOX(3, 0.4, 18), MAT(0x2a1418, 0xff3a4a, 0.8), 0, -3, 0.25);                                                           // launch rail
    for (let i = 0; i < 2; i++) B.tgt('FUEL TANK', -8 + i * 16, -9, 1.6, 130, CYL(1.4, 3.2), MAT(0x4a1e24, 0xff3a4a, 0.55));
    B.tgt('TRACKER ARRAY', 0, -11, 5.5, 130, CYL(3, 0.5), MAT(0x4a1e24, 0xff6a4a, 0.4));
    B.terminal('FLIGHT PLAN CACHE', 6, -3, 4); B.alarm(-9, 3);
  },
};

// ------------------------------------------------------------------ placement
function placeBase(ev, ctx, D) {
  const w = ctx.world, id = D.id, big = id === 'bastion';
  if (id === 'nightjar') {                                   // a real tall building: the street face is the base entrance
    const cs = towers(w, ev.pos, 0, 300, 24, 120).sort(() => Math.random() - 0.5);
    for (const c of cs) {
      if (c.max.x - c.min.x < 8 || c.max.z - c.min.z < 8) continue;
      const fc = openFace(w, c, 12); if (!fc) continue;
      const o = findOpenGround(w, fc.x + fc.nx * 4, fc.z + fc.nz * 4, 4, 30);
      if (o.moved < 0) continue;
      D.px = o.x; D.pz = o.z; D.yaw = Math.atan2(fc.nx, fc.nz);     // local +z = outward normal, -z points into the building
      D.roof = { x: (c.min.x + c.max.x) / 2, z: (c.min.z + c.max.z) / 2, y: c.max.y }; D.face = { nx: fc.nx, nz: fc.nz }; return;
    }
  }
  const o = findOpenGround(w, ev.pos.x, ev.pos.z, big ? 32 : 18, 220);
  D.px = o.x; D.pz = o.z; D.yaw = rnd(0, 6.28);
  if (id === 'nightjar') { D.roof = { x: o.x - Math.sin(D.yaw) * 8, z: o.z - Math.cos(D.yaw) * 8, y: w.groundHeight(o.x, o.z) + 28 }; D.face = null; D.fake = true; }
}

const hoverOf = (D, w) => (D.roof ? new THREE.Vector3(D.roof.x, D.roof.y + 3.4, D.roof.z) : new THREE.Vector3(D.px, w.groundHeight(D.px, D.pz) + HOVER[D.id], D.pz));

function killTarget(ctx, c) { if (c.alive) { c.alive = false; ctx.scene.remove(c.group); } const i = ctx.enemies.list.indexOf(c); if (i >= 0) ctx.enemies.list.splice(i, 1); }

// ------------------------------------------------------------------ the event type
function materialize(ev, ctx) {
  const D = ev.data, E = ev.ent;
  if (E.boss) return;
  const pos = hoverOf(D, ctx.world);
  E.boss = createVillain(D.id, ctx, {
    pos, level: D.lvl, hpK: D.hpK, special: true, fleeable: D.fleeable, hpFrac: D.hpFrac,
    onDeath: () => { D.res ||= 'defeated'; }, onFlee: () => { D.res ||= 'escaped'; },
  });
  E.boss.group.rotation.y = D.yaw;
}

const def = registerType({
  id: 'villainbase', name: 'VILLAIN BASE', category: 'villain', scale: 'medium',
  weight: 0, spawnable: false, cooldown: 30, par: 240, radius: 70, abandonR: 1300, difficulty: 3,
  rewards: { credits: 360, components: 6 },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 450, 1000),

  create(ev, ctx, params = {}) {
    const id = params.id || 'tetrad', df = DEFS[id], T = TH[id], v = vilState(id);
    const D = ev.data = {
      id, stage: 'ops', lvl: Math.min(5, params.level ?? v.level), hpK: Math.min(1.4, 1 + doneCount() / 60),
      fleeable: params.fleeable ?? Math.random() < 0.6, hpFrac: 1, res: null, done: false, engaged: false, tEng: 0,
      crewN: T.crew, crewLeft: T.crew, tDead: [], termDone: false, alarmT: -1, wave: 0,
    };
    placeBase(ev, ctx, D);
    ev.pos.set(D.px, ctx.world.groundHeight(D.px, D.pz), D.pz); ev.mpos.set(ev.pos.x, ev.pos.y + 14, ev.pos.z);
    ev.region = regionOf(ev.pos.x, ev.pos.z);
    ev.name = T.name; ev.radius = id === 'bastion' ? 90 : 70;
    ev.desc = `${df.name} operates from ${T.what}. Shut the operation down, then face it on its own ground.`;
    ev.objectives = [
      { id: 'ops', text: T.goodsText, progress: `0/${T.n}` },
      { id: 'boss', text: `Face ${df.name} in its base`, progress: '' },
      { id: 'crew', text: 'Take down the crew', optional: true, progress: `0/${T.crew}` },
      { id: 'term', text: `Download the ${T.term.toLowerCase()} (hold beside it)`, optional: true },
      { id: 'alarm', text: 'Cut the alarm within 25 s', optional: true },
      { id: 'fast', text: 'Finish the raid within 240 s', optional: true },
    ];
    ev.expireAt = ctx.mgr.time + 900;
  },
  restore(ev) { ev.data.engaged = false; if (ev.data.alarmT > 0) ev.data.alarmT = -1; },

  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent, A = ctx.actors, T = TH[D.id], w = ctx.world;
    E.props = []; E.crew = []; E.reinf = []; E.boss = null; E.hzT = rnd(6, 9);
    const B = E.B = ctxB(ev, ctx, D);
    BUILD[D.id](B, D);
    B.goods.forEach((c, i) => { if (D.tDead.includes(i)) killTarget(ctx, c); });          // already destroyed before a despawn
    B.terminal && B.term && D.termDone && (B.term.done = true);
    const rb = D.id === 'bastion' ? 16 : 9;
    for (let i = 0; i < D.crewLeft; i++) {
      const a = ((i + 0.5) / Math.max(1, D.crewLeft)) * Math.PI, r = rb + (i % 2) * 3;
      const [x, z] = B.xz(Math.cos(a) * r, 2 + Math.sin(a) * r * 0.8), og = findOpenGround(w, x, z, 1.1, 30);
      const th = A.thug({ leader: i === 0, tint: T.acc }); A.place(th, og.x, og.z); setBhv(th, 'idle'); E.crew.push(th);
    }
    scareCrowd(ctx, ev.pos, 60);
    if (D.stage === 'boss') materialize(ev, ctx);
  },
  despawn(ev, ctx) {
    const E = ev.ent, A = ctx.actors, D = ev.data;
    if (E.boss) {
      if (E.boss.alive && !E.boss.fled) D.hpFrac = Math.max(0.05, E.boss.hp / E.boss.maxHp);
      E.boss.dispose(); E.boss = null;
    }
    for (const th of [...(E.crew || []), ...(E.reinf || [])]) A.release(th);
    const B = E.B;
    if (B) {
      for (const c of [...B.goods, B.alarmC].filter(Boolean)) killTarget(ctx, c);
      for (const x of B.extra) { x.alive = false; ctx.scene.remove(x.group); const i = ctx.enemies.list.indexOf(x); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    }
    for (const m of E.props || []) ctx.scene.remove(m);                               // geometries / materials are shared module-level
    E.crew = []; E.reinf = []; E.props = []; E.B = null;
  },

  activate(ev, ctx) {
    const D = ev.data, T = TH[D.id]; D.engaged = true; D.tEng = ctx.mgr.time;
    if (D.stage === 'boss') return;
    for (const th of ev.ent.crew || []) setBhv(th, Math.random() < 0.85 ? 'fight' : 'surrender');
    D.alarmT = 25;
    ctx.mgr.ui.toast('ALARM TRIGGERED', 'Cut the alarm console before reinforcements arrive.', 'villain');
    ctx.hud.jarvis(t(`This is ${T.what}, sir. Take out the key equipment and ${DEFS[D.id].name} will have to come out.`));
  },

  frame(ev, dt, ctx) {
    const E = ev.ent, D = ev.data, B = E.B, pl = ctx.player.position, m = ctx.mgr, b = E.boss;
    if (!B) return;
    for (const th of [...E.crew, ...E.reinf]) crewTick(ctx, th, dt, { origin: ev.pos, range: 110 });
    const act = ev.state === 'active';
    if (act && D.alarmT > 0) {                                                       // alarm clock (optional)
      D.alarmT -= dt;
      if (B.alarmC && !B.alarmC.alive) { D.alarmT = -2; m.setObj(ev, 'alarm', { done: true }); }
      else if (D.alarmT <= 0) {
        D.alarmT = -1; m.ui.toast('REINFORCEMENTS ARRIVE', `${DEFS[D.id].name}'s backup is at the gate.`, 'villain');
        for (let i = 0; i < 2; i++) { const [x, z] = B.xz(14 + i * 3, 10), og = findOpenGround(ctx.world, x, z, 1.1, 25), th = ctx.actors.thug({ tint: TH[D.id].acc }); ctx.actors.place(th, og.x, og.z); setBhv(th, 'fight'); E.reinf.push(th); }
      }
    }
    const T0 = B.term;                                                               // hold beside the terminal to download the intel (optional)
    if (T0 && !T0.done && act) {
      const near = pl.distanceTo(T0.pos) < 8;
      T0.hold = near ? T0.hold + dt : Math.max(0, T0.hold - dt * 0.4);
      if (near && Math.random() < dt * 4) ctx.fx.sparks?.(T0.pos.clone().setY(T0.pos.y + 0.5));
      if (T0.hold >= T0.need) { T0.done = true; D.termDone = true; m.setObj(ev, 'term', { done: true }); m.ui.toast(T0.label, 'Data secured.', 'villain'); }
      else if (near) m.setObj(ev, 'term', { progress: `${Math.round((T0.hold / T0.need) * 100)}%` });
    }
    if (b && !D.res) {                                                               // special battle: arena hazards + drone waves
      b.update(dt);
      if ((E.hzT -= dt) <= 0 && B.hz.length) { E.hzT = rnd(9, 13); b.aoe(B.hz[(Math.random() * B.hz.length) | 0], 9, 2.2, 6, TH[D.id].acc); }
      const f = b.hp / b.maxHp;
      if (f < 0.66 && D.wave < 1) { D.wave = 1; b.spawnDrones(3, 'BASE DRONE'); m.ui.toast('BASE DEFENSES ACTIVE', `${DEFS[D.id].name} calls the base drones.`, 'villain'); }
      else if (f < 0.33 && D.wave < 2) { D.wave = 2; b.spawnDrones(4, 'BASE DRONE'); }
    } else if (b) b.update(dt);
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, B = E.B, T = TH[D.id];
    if (!ev.spawned || !B) { if (D.res && !D.done) this.finish(ev, ctx); return; }
    B.goods.forEach((c, i) => { if (!c.alive && !D.tDead.includes(i)) D.tDead.push(i); });
    const dead = D.tDead.length, tot = B.goods.length;
    m.setObj(ev, 'ops', { progress: `${dead}/${tot}`, done: dead >= tot });
    const all = [...E.crew, ...E.reinf], left = all.filter((x) => !neutral(x)).length;
    D.crewLeft = E.crew.filter((x) => !neutral(x)).length;
    m.setObj(ev, 'crew', { progress: `${E.crew.length - D.crewLeft}/${E.crew.length}`, done: left === 0 });
    if (D.stage === 'ops' && dead >= tot && ev.state === 'active') {
      D.stage = 'boss'; D.hpFrac = 1;
      m.ui.toast('OPERATION SHUT DOWN', `${DEFS[D.id].name} comes out to defend ${T.what}.`, 'villain');
      ctx.hud.alert?.(`${t(DEFS[D.id].name)} · ${t('SPECIAL BATTLE')}`, 'warn', 3);
      ctx.hud.jarvis(t('The operation is dead in the water, sir. It is not happy about that.'));
      materialize(ev, ctx); E.boss?.say?.('phase0', true);
      if (D.tEng && m.time - D.tEng <= 240) m.setObj(ev, 'fast', { done: true });
    }
    if (E.boss && !D.res) m.setObj(ev, 'boss', { progress: `${Math.max(0, Math.round((E.boss.hp / E.boss.maxHp) * 100))}%` });
    if (D.res && !D.done) this.finish(ev, ctx);
    else if (ev.state === 'active' && ctx.player.dead && !D.res) m.fail(ev, 'player down');
  },

  finish(ev, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, vs = vilState(D.id), a = vs.arc, T = TH[D.id], df = DEFS[D.id];
    D.done = true;
    settle(m, D.id, D.res, ev, ev.stats, { base: true });
    for (const th of E.crew || []) if (!neutral(th)) setBhv(th, Math.random() < 0.5 ? 'flee' : 'surrender');
    a.raids++;
    if (D.res === 'defeated') {
      a.stage = 'done'; a.done = true;
      newsRecord({ kind: 'op', cls: 'success', sym: 'shield', head: `${df.name}'s base raided in {0}`, region: ev.region, type: 'villainbase', news: true });
      addAftermath(m, { kind: 'damage', x: ev.pos.x, z: ev.pos.z, ttl: 900 });
      m.ui.toast('BASE DEACTIVATED', `${T.name} is out of business.`, 'villain');
      m.complete(ev, 'defeated');
    } else {
      a.stage = 'dormant'; a.cycle++; a.nextAt = m.time + rnd(900, 1300);
      newsRecord({ kind: 'op', cls: 'partial', tone: 'mixed', sym: 'eye', head: `${df.name} abandons its base in {0}`, region: ev.region, type: 'villainbase', news: true });
      m.ui.toast('BASE ABANDONED', `${df.name} fled and will rebuild somewhere else.`, 'villain');
      if (D.engaged) m.complete(ev, 'escaped'); else m.cancel(ev, 'got away');
    }
    m.save.touch();
  },

  rewardsFor(ev, form) {
    const D = ev.data, cr = REWB[D.id], k = 1 + 0.12 * D.lvl, id = D.id;
    if (form === 'escaped') return { credits: Math.round(cr * 0.3), components: 2, database: D.termDone ? `${id}_base_intel` : undefined };
    return { credits: Math.round(cr * 0.9 * k), components: 6, blueprint: `${id}_base_schematic`, database: `${id}_base_intel`, achievement: `${id}_base_raid` };
  },
  onFail(ev) { const v = vilState(ev.data.id); if (!ev.data.done) v.arc.nextAt = Math.max(v.arc.nextAt, ev.data.tEng + 400); },
  onExpire(ev, ctx) { ctx.mgr.ui.toast('TRAIL WENT COLD', TH[ev.data.id].name, 'villain'); },
});

// ------------------------------------------------------------------ the arc
// (called from villain.js tick every ~6 s) cleanup of dead-end stages; with canStart also starts the next clue event.
export function leadToBase(m, src, id) {
  const ctx = m.ctx, vs = vilState(id), df = DEFS[id], from = ctx.player.position, far = FAR[id] || [420, 900], reg = REG[id];
  const pos = pickRoadSpot(ctx.world, from, far[0], far[1], (n) => reg.includes(regionOf(n.x, n.z)), 70) || pickRoadSpot(ctx.world, from, far[0], far[1] + 200, null, 40) || src.pos.clone();
  const ev = m.create('villainbase', pos, { id });
  ev.discovered = true; ev.expireAt = m.time + 900; m.save.data.tracked = ev.id;
  vs.arc.stage = 'base'; m.save.touch();
  m.ui.toast('BASE LOCATED', `${t(df.name)} · ${t(TH[id].name)} · ${placeName(ev.region)}`, 'villain');
  ctx.hud.jarvis(t('The trail ends at a single address, sir. I have marked it.'));
  return ev;
}

export function startArc(m, id) {
  const ctx = m.ctx, vs = vilState(id), df = DEFS[id], type = TRACE[id];
  const pos = pickRoadSpot(ctx.world, ctx.player.position, 380, 950) || ctx.player.position.clone();
  const ev = m.create(type, pos, { vil: id });
  ev.discovered = true; ev.expireAt = m.time + 700; m.save.data.tracked = ev.id;
  vs.arc.stage = 'trace'; m.save.touch();
  m.ui.toast('TRAIL OF ' + df.name, t(type === 'investigate' ? 'Scan the signal clues to find where it operates from.' : 'Recover the drives it left on the rooftops.'), 'villain');
  return ev;
}

export function arcTick(mgr, canStart) {
  const live = (e) => isLive(e.state);
  let busy = false;
  for (const id of VILLAIN_IDS) {
    const a = vilState(id).arc;
    if (a.done) continue;
    if (a.stage === 'trace' && !mgr.events.some((e) => live(e) && (e.type === 'investigate' || e.type === 'datacache') && e.data?.vil === id)) { a.stage = 'dormant'; a.nextAt = mgr.time + rnd(240, 400); }
    else if (a.stage === 'base' && !mgr.events.some((e) => live(e) && e.type === 'villainbase' && e.data?.id === id)) { a.stage = 'dormant'; a.nextAt = mgr.time + rnd(300, 500); }
    if (a.stage !== 'dormant') busy = true;
  }
  if (!canStart || busy || !gate(mgr)) return false;
  for (const id of VILLAIN_IDS) {
    const v = vilState(id), a = v.arc;
    if (a.done || a.stage !== 'dormant' || v.seen < 1 || TIER[id] > doneCount() || mgr.time < a.nextAt) continue;
    startArc(mgr, id); return true;
  }
  return false;
}

// dev / test hooks (the game and the bench must share ONE module instance, so they go through the registered type)
def.arc = { tick: arcTick, start: startArc, state: vilState, TH };

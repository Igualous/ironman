// ---------------------------------------------------------------------------
// VILLAIN: the six recurring mini villains (src/world/villains) as a living-world event.
//   stage 'warn'  a short run-up of clues (security alert, unknown drones, witness, encrypted message,
//                 news, unusual criminal movement). No marker yet: the lead stays undiscovered.
//   stage 'live'  THREAT CONFIRMED: marker + tracker, villain:appeared on the bus, the villain exists in the
//                 world on its own schedule (it does not wait for the player) until engaged.
//   outcome       defeated (reward + villain:defeated) or escaped (villain:escaped); either one schedules a
//                 return with level+1 (persisted in livingSave.data.vil[id]) through tick() below.
// Scenarios: crime (hired crew), gang (leads a gang crew), facility (strikes an installation),
//            cargo (flies off with stolen equipment), flyover (patrols the skyline), roof (perched, NIGHTJAR).
// Why CINDERWING stays: it is the early-game one-off flyer (3 completed activities); the six recurring
// villains are the mid/late tier (6+ completed) and never run at the same time (both are scale 'medium').
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType, isLive } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { findOpenGround } from '../crime/ground.js';
import { crewTick, setBhv, neutral } from '../crime/crew.js';
import { GANGS, gangAt, hit as gangHit } from '../crime/gangs.js';
import { livingSave } from '../save.js';
import { dirName } from '../ui.js';
import { towers } from './common.js';
import { createVillain, DEFS, VILLAIN_IDS } from '../../villains/defs.js';
import { bus } from '../../bus.js';
import { record as newsRecord, placeName } from '../../reputation/news.js';
import { t } from '../../../i18n/index.js';
import { arcTick } from './villainbase.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];
const MAXLVL = 5;
export const TIER = { gunmetal: 0, vantage: 0, nightjar: 0, arclight: 6, tetrad: 8, bastion: 10 };      // completed activities before it may show up
const SC = {
  gunmetal: { gang: 1.2, cargo: 1, crime: 1, flyover: 0.6 },
  vantage: { flyover: 1.4, cargo: 1, crime: 0.8 },
  nightjar: { roof: 1.5, crime: 0.8, gang: 0.4 },
  arclight: { facility: 1.6, flyover: 0.8, crime: 0.4 },
  bastion: { facility: 1.4, crime: 1, gang: 0.8 },
  tetrad: { facility: 1.2, gang: 0.8, crime: 0.6, cargo: 0.5 },
};
export const HOVER = { gunmetal: 9, vantage: 24, arclight: 18, tetrad: 10, nightjar: 3.4, bastion: 0 };     // hover height over open ground while posted
const CRUISE = { gunmetal: 70, vantage: 90, arclight: 80, tetrad: 45, nightjar: 3.4, bastion: 0 };   // altitude over the street while flying a route
const FAC = { arclight: 'POWER SUBSTATION', tetrad: 'RESEARCH ANNEX', bastion: 'TRANSIT DEPOT', gunmetal: 'ARMORY DEPOT', vantage: 'RADIO MAST', nightjar: 'DATA VAULT' };
const REW = { gunmetal: [340, 5], vantage: [300, 5], nightjar: [320, 5], arclight: [380, 6], tetrad: [400, 6], bastion: [520, 8] };

// ------------------------------------------------------------ persisted progress
export const vilState = (id) => {
  const d = livingSave.data; d.vil = d.vil || {};
  const v = d.vil[id] || (d.vil[id] = { level: 0, defeats: 0, escapes: 0, seen: 0, pending: false, nextAt: 0 });
  // short story arc (villainbase.js): dormant -> trace (clue event) -> base (lead + base raid) -> done | back to dormant when it fled
  return (v.arc ||= { stage: 'dormant', nextAt: 0, cycle: 0, done: false, raids: 0 }), v;
};
export const doneCount = () => Object.values(livingSave.data.completed).reduce((a, b) => a + b, 0);

export function gate(mgr) {                         // no villain beside a major threat / another villain / a boss fight
  const c = mgr.ctx, inv = c.enemies.invasion;
  if (mgr.events.some((e) => isLive(e.state) && (e.scale === 'large' || e.type === 'villain' || e.type === 'villainbase'))) return false;
  if (inv?.active || (inv?.hulk && inv.hulk.state !== 'off') || c.enemies.boss) return false;
  return !(c.player.indoors || c.player.dead);
}
export const blocksLarge = (mgr) => mgr.events.some((e) => isLive(e.state) && ((e.type === 'villain' && e.data?.stage === 'live') || (e.type === 'villainbase' && (e.spawned || e.state === 'active'))));

function pickId(mgr, force = null) {
  if (force) return force;
  const time = mgr.time, done = doneCount(), last = livingSave.data.vilLast;
  const ws = VILLAIN_IDS.map((id) => {
    if (TIER[id] > done) return 0;
    const v = vilState(id);
    if (v.pending && time < v.nextAt) return 0;       // still licking its wounds
    return (v.pending ? 4 : 1) * (id === last ? 0.2 : 1);
  });
  const tot = ws.reduce((a, b) => a + b, 0);
  if (tot <= 0) return null;
  let r = Math.random() * tot, k = 0;
  while (k < ws.length - 1 && (r -= ws[k]) > 0) k++;
  return VILLAIN_IDS[k];
}
function pickScenario(id) {
  const w = SC[id], ks = Object.keys(w);
  let r = Math.random() * ks.reduce((a, k) => a + w[k], 0);
  for (const k of ks) if ((r -= w[k]) <= 0) return k;
  return ks[0];
}

// ------------------------------------------------------------------- clues
const CL = {
  gunmetal: { witness: 'A dock worker swears he saw a man in rust-orange plate haggling over rifles between the crates.', cipher: '"Invoice cleared. Pods and thrusters on site by dusk. No names, no refunds."', news: 'Mercenary armor spotted near {0}', drones: 'Unlicensed gun drones' },
  vantage: { witness: 'A courier says something red cut across the skyline, stopped, and looked down at the street like it was choosing.', cipher: '"Bounty posted, target is airborne. Expect a long chase."', news: 'Red flyer circles {0} on a bounty hunt', drones: 'Low-altitude tracker drones' },
  nightjar: { witness: 'A night guard heard nothing at all. A camera went dark and came back, and that is what bothers him.', cipher: '"The house is quiet. Keep it that way until I say."', news: 'Rooftop camera blackouts reported in {0}', drones: 'Tiny recon drones perched on rooftops' },
  arclight: { witness: 'An electrician says every light on the block hummed, then pulsed like it was breathing.', cipher: '"Grid map received. Start with the substation. Let the lights teach them."', news: 'Power surges ripple through {0}', drones: 'Static-wrapped relay drones' },
  bastion: { witness: 'A bus driver felt the road shake in a perfect rhythm, like something enormous was walking toward the depot.', cipher: '"Unit deployed. It does not negotiate. Clear the street."', news: 'Ground tremors reported near {0}', drones: 'Survey drones laying out a path' },
  tetrad: { witness: 'A lab technician found a drawer open and a note: "Thank you for your cooperation, subject."', cipher: '"Experiment four needs a larger sample. Prepare the district."', news: 'Research equipment vanishes from {0}', drones: 'Four-armed maintenance drones' },
};
const MOVE = {
  crime: 'Lookouts stand on every corner of {0} and nobody is selling anything.',
  gang: 'Gang crews in {0} are moving crates with an escort they cannot afford.',
  cargo: 'A heavy-lift crew vanished from a depot in {0}, along with one crate.',
  facility: 'Security at a utility site in {0} reports shadows on the perimeter.',
  flyover: 'Air traffic lost a contact with no transponder over {0}.',
  roof: 'Rooftop access doors across {0} were all found unlocked this morning.',
};

function runClue(ev, ctx, kind, last) {
  const D = ev.data, m = ctx.mgr, c = CL[D.id], place = placeName(ev.region), dn = DEFS[D.id];
  const brg = last ? ` · ${t('heading')} ${dirName(ev.pos.x - ctx.player.position.x, ev.pos.z - ctx.player.position.z)}` : '';
  switch (kind) {
    case 'alert': ctx.hud.alert?.('SECURITY ALERT', 'warn', 2.8); m.ui.toast('SECURITY ALERT', `${t('Restricted airspace breach')} · ${place}${brg}`, 'villain'); break;
    case 'drones': m.ui.toast('UNKNOWN DRONES', `${t(c.drones)} · ${place}${brg}`, 'villain'); ctx.hud.jarvis(t('Unregistered contacts, sir. No flight plan, no transponder. Someone is scouting.')); break;
    case 'witness': m.ui.toast('WITNESS REPORT', t(c.witness), 'villain'); break;
    case 'cipher': m.ui.toast('ENCRYPTED MESSAGE', t(c.cipher), 'villain'); ctx.hud.jarvis(t('Intercepted a coded burst. The key was weak; I have the gist.')); break;
    case 'news': newsRecord({ kind: 'op', cls: 'partial', tone: 'mixed', sym: 'eye', head: c.news, region: ev.region, type: 'villain', news: true }); m.ui.toast('NEWS FLASH', t(c.news).replace('{0}', place), 'villain'); break;
    default: m.ui.toast('UNUSUAL MOVEMENT', t(MOVE[D.sc] || MOVE.crime).replace('{0}', place) + brg, 'villain');
  }
  void dn;
}

// ------------------------------------------------------------ geometry helpers
const _s = new THREE.Vector3();
// where the villain's site is at `time` (x,z): fixed, an orbit around a centre, or along a route
function sitePos(D, time, out) {
  if (D.sc === 'flyover') { const a = D.a0 + (time - D.t0) * D.w; return out.set(D.cx + Math.cos(a) * D.R, 0, D.cz + Math.sin(a) * D.R); }
  if (D.sc === 'cargo') { const u = Math.min(D.len, Math.max(0, (time - D.t0) * D.speed)); return out.set(D.ax + D.dx * u, 0, D.az + D.dz * u); }
  return out.set(D.px, 0, D.pz);
}
const moving = (D) => D.sc === 'flyover' || D.sc === 'cargo';
function cruiseY(w, x, z, D, cur = null, dt = 1) {         // street altitude, kept above every roof within ~20 m (snaps up, eases down)
  let sup = w.supportHeight(x, z) || 0;
  for (const [ox, oz] of [[20, 0], [-20, 0], [0, 20], [0, -20]]) sup = Math.max(sup, w.supportHeight(x + ox, z + oz) || 0);
  const y = Math.max(w.groundHeight(x, z) + CRUISE[D.id], sup + 18);
  return cur == null || cur < y ? y : cur + (y - cur) * Math.min(1, dt * 2);
}
function freeUp(w, p) { for (let i = 0; i < 10 && w.pointInSolid(p); i++) p.y += 8; return p; }

// choose the final placement around `pos` (road spot): adjusts D in place
function placeSite(ctx, D, pos) {
  const w = ctx.world, id = D.id, big = id === 'bastion';
  D.px = pos.x; D.pz = pos.z; D.roofY = null;
  if (D.sc === 'roof') {
    const cs = towers(w, pos, 0, 240, 22, 120).sort(() => Math.random() - 0.5);
    for (const c of cs) {
      const cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2;
      if (c.max.x - c.min.x < 8 || c.max.z - c.min.z < 8 || (w.supportHeight(cx, cz) || 0) > c.max.y + 0.5) continue;
      D.px = cx; D.pz = cz; D.roofY = c.max.y; return;
    }
    D.sc = 'crime';
  }
  if (D.sc === 'flyover') {
    D.cx = pos.x; D.cz = pos.z; D.R = rnd(160, 230); D.a0 = rnd(0, 6.28); D.w = rnd(14, 18) / D.R * (Math.random() < 0.5 ? 1 : -1); D.t0 = 0; return;
  }
  if (D.sc === 'cargo') {
    const a = rnd(0, 6.28); D.len = rnd(1000, 1300); D.speed = rnd(8, 10);
    D.ax = pos.x; D.az = pos.z; D.dx = Math.cos(a); D.dz = Math.sin(a); D.yaw = Math.atan2(D.dx, D.dz); D.t0 = 0; return;
  }
  const o = findOpenGround(w, pos.x, pos.z, big ? 16 : 7, 140);
  D.px = o.x; D.pz = o.z;
  if (D.sc === 'facility') {                         // the installation sits at the open spot, the villain posts beside it
    const a = rnd(0, 6.28), off = big ? 26 : 15, fo = findOpenGround(w, o.x + Math.cos(a) * off, o.z + Math.sin(a) * off, big ? 14 : 6, 100);
    D.fac = { x: o.x, z: o.z, name: FAC[id], integ: 100 };
    D.px = fo.x; D.pz = fo.z;
  }
}

// ------------------------------------------------------------- shared props
const PROP = {};
function propMats() {
  PROP.base ||= new THREE.MeshStandardMaterial({ color: 0x2c333c, metalness: 0.5, roughness: 0.6 });
  PROP.ok ||= new THREE.MeshBasicMaterial({ color: 0x5dffa8 });
  PROP.bad ||= new THREE.MeshBasicMaterial({ color: 0xff5a4d });
  PROP.crate ||= new THREE.MeshStandardMaterial({ color: 0x3a3f4a, emissive: 0xff9a30, emissiveIntensity: 0.5, metalness: 0.6, roughness: 0.5 });
  PROP.box ||= new THREE.BoxGeometry(1, 1, 1);
  return PROP;
}
function addProp(ctx, E, geo, mat, x, y, z, sx, sy, sz) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); ctx.scene.add(m); (E.props ||= []).push(m); return m;
}

// ------------------------------------------------------------ materialize / remove
function materialize(ev, ctx) {
  const D = ev.data, E = ev.ent, w = ctx.world, P = propMats();
  if (E.boss) return;
  sitePos(D, ctx.mgr.time, _s);
  const pos = new THREE.Vector3(_s.x, 0, _s.z), g = w.groundHeight(pos.x, pos.z);
  if (moving(D)) pos.y = cruiseY(w, pos.x, pos.z, D);
  else if (D.roofY != null) pos.y = D.roofY + HOVER.nightjar;
  else pos.y = g + HOVER[D.id];
  if (D.id !== 'bastion' && D.sc !== 'roof') freeUp(w, pos);
  E.boss = createVillain(D.id, ctx, {
    pos, level: D.lvl, hpK: D.hpK, special: D.special, fleeable: D.fleeable, hpFrac: D.hpFrac,
    onDeath: () => { D.res ||= 'defeated'; },
    onFlee: () => { D.res ||= 'escaped'; },
  });
  E.baseY = E.boss.pos.y; E.sway = Math.random() * 6; E.strike = rnd(3, 6);
  E.boss.group.rotation.y = D.yaw ?? rnd(0, 6.28);
  E.crew = []; E.props = [];
  const A = ctx.actors;
  if ((D.sc === 'crime' || D.sc === 'gang') && D.crewN) {
    const G = D.gang ? GANGS[D.gang] : null, r0 = D.id === 'bastion' ? 17 : 6;
    for (let i = 0; i < D.crewN; i++) {
      const th = A.thug({ leader: i === 0 && !!G, tint: G ? G.color : 0x5a606c });
      const a = (i / D.crewN) * 6.28 + 0.5, r = rnd(r0, r0 + 6);
      A.place(th, pos.x + Math.cos(a) * r, pos.z + Math.sin(a) * r); setBhv(th, 'idle'); th.gang = D.gang; E.crew.push(th);
    }
  }
  if (D.sc === 'facility' && D.fac) {
    const F = D.fac, fy = w.groundHeight(F.x, F.z);
    addProp(ctx, E, P.box, P.base, F.x, fy + 2.5, F.z, 8, 5, 8);
    addProp(ctx, E, P.box, P.crate, F.x, fy + 5.3, F.z, 2.2, 0.6, 2.2);
    E.bar = addProp(ctx, E, P.box, P.ok, F.x, fy + 7.2, F.z, 6, 0.5, 0.5);
  }
  if (D.sc === 'cargo' && !D.cargoLost) {
    const c = addProp(ctx, E, P.box, P.crate, pos.x, pos.y - 5, pos.z, 3, 2.4, 3); E.cargo = c; E.cargoV = 0;
  }
}
function dematerialize(ev, ctx) {
  const E = ev.ent, A = ctx.actors;
  if (E.boss) {
    if (E.boss.alive && !E.boss.fled) ev.data.hpFrac = Math.max(0.05, E.boss.hp / E.boss.maxHp);
    E.boss.dispose(); E.boss = null;
  }
  for (const th of E.crew || []) A.release(th);
  for (const m of E.props || []) ctx.scene.remove(m);          // geometries / materials are shared module-level
  E.crew = []; E.props = []; E.bar = null; E.cargo = null;
}

// one encounter ended (shared with the base battle in villainbase.js): level+1, return scheduled, villain:* on the bus
export function settle(m, id, res, ev, st = {}, extra = {}) {
  const vs = vilState(id), df = DEFS[id], D = ev.data;
  const info = { id, name: df.name, region: ev.region, pos: { x: ev.pos.x, z: ev.pos.z }, ...extra };
  vs.pending = true; vs.level = Math.min(MAXLVL, vs.level + 1);
  if (res === 'defeated') {
    vs.defeats++; vs.nextAt = m.time + rnd(900, 1200);
    if (D.gang) gangHit(m, D.gang, 10, 'boss');
    bus.emit('villain:defeated', { ...info, civSaved: st.civSaved || 0, collateral: st.collateral || 0, boss: true });
  } else {
    vs.escapes++; vs.nextAt = m.time + rnd(480, 720);
    bus.emit('villain:escaped', info);
    m.ui.toast(`${df.name} ESCAPED`, `${t('It will be back stronger')} · lvl ${vs.level}`, 'villain');
  }
  m.save.touch();
}

const DESC = {
  crime: (n) => `${n} is working with a hired crew. Expect covering fire and a fast exit.`,
  gang: (n) => `${n} is leading a gang crew. Cut the crew down or go straight for the boss.`,
  facility: (n, f) => `${n} is hitting the ${f.toLowerCase()}. Every strike wears the installation down.`,
  cargo: (n) => `${n} is hauling stolen equipment out of the city. Stop it before the load clears the district.`,
  flyover: (n) => `${n} is patrolling the skyline and could drop on any street.`,
  roof: (n) => `${n} is perched on a rooftop, watching. Do not expect it to stay.`,
};

export default registerType({
  id: 'villain', name: 'KNOWN THREAT', category: 'villain', scale: 'medium',
  weight: 0.5, cooldown: 420, par: 150, radius: 160, difficulty: 3, minCompleted: 6, abandonR: 1500,
  regions: { tech: 1.3, financial: 1.1, commercial: 1, industrial: 1.2, leisure: 0.8, tower: 0.5, residential: 0.5, suburb: 0.4 },
  time: (h) => (h >= 18 || h < 6 ? 1.3 : 0.9),
  rewards: { credits: 300, components: 5 },
  gate,
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 450, 1000),

  create(ev, ctx, params = {}) {
    const m = ctx.mgr, id = pickId(m, params.id) || pick(VILLAIN_IDS), df = DEFS[id], v = vilState(id);
    const sc = params.sc || pickScenario(id);
    const D = ev.data = {
      id, sc, stage: 'warn', lvl: Math.min(MAXLVL, params.level ?? v.level), hpK: Math.min(1.4, 1 + doneCount() / 60), hpFrac: 1,
      special: params.special ?? (v.level >= 3), fleeable: params.fleeable ?? Math.random() < 0.6, returning: !!v.pending,
      crewN: sc === 'gang' ? 5 : sc === 'crime' ? 3 : 0, gang: null, engaged: false, res: null, done: false, clue: 0, cl: [], next: 0,
    };
    placeSite(ctx, D, ev.pos);
    if (D.sc === 'gang') D.gang = (gangAt(regionOf(D.px, D.pz)) || GANGS.ledger).id;
    ev.pos.set(D.px, ctx.world.groundHeight(D.px, D.pz), D.pz); ev.mpos.set(ev.pos.x, ev.pos.y + 12, ev.pos.z);
    ev.region = regionOf(ev.pos.x, ev.pos.z);
    ev.name = df.name; ev.radius = id === 'bastion' ? 170 : D.sc === 'roof' ? 110 : 160;
    ev.desc = DESC[D.sc](df.name, D.fac?.name || '');
    // clue run-up: 3 distinct clues, the last one carries a bearing
    const kinds = ['alert', 'drones', 'witness', 'cipher', 'news', 'move'].sort(() => Math.random() - 0.5);
    D.cl = kinds.slice(0, 3); if (D.sc === 'facility' && !D.cl.includes('alert')) D.cl[0] = 'alert'; if ((D.sc === 'crime' || D.sc === 'gang') && !D.cl.includes('move')) D.cl[1] = 'move';
    D.next = m.time + (params.fast ? 0.1 : rnd(2, 5));
    ev.objectives = [
      { id: 'kill', text: `Defeat ${df.name}`, progress: '' },
      ...(D.crewN ? [{ id: 'crew', text: 'Take down the crew', optional: true, progress: `0/${D.crewN}` }] : []),
      ...(D.fac ? [{ id: 'fac', text: `Keep the ${D.fac.name.toLowerCase()} above 50%`, optional: true, progress: '100%' }] : []),
      ...(D.sc === 'cargo' ? [{ id: 'cargo', text: 'Recover the stolen cargo', optional: true }] : []),
      { id: 'fast', text: 'Defeat it within 150 s of engaging', optional: true },
    ];
    ev.expireAt = m.time + 900;
  },
  restore(ev) { ev.data.engaged = false; },

  spawn(ev, ctx) { if (ev.data.stage === 'live' && !ev.data.done) materialize(ev, ctx); },
  despawn(ev, ctx) { dematerialize(ev, ctx); },

  activate(ev, ctx) {
    const D = ev.data, b = ev.ent.boss; D.engaged = true; D.tEng = ctx.mgr.time;
    if (!b) return;
    b.say('phase0', true);
    ctx.hud.alert?.(`${t(DEFS[D.id].name)} · ${t(DEFS[D.id].title)}`, 'warn', 2.4);
  },

  frame(ev, dt, ctx) {
    const E = ev.ent, D = ev.data, b = E.boss, w = ctx.world;
    if (!b) return;
    for (const th of E.crew || []) crewTick(ctx, th, dt, { origin: ev.pos, range: 100 });
    const m = ctx.mgr;
    if (E.cargo) {                                           // carried under the villain, drops when it falls
      if (D.res === 'escaped') { ctx.scene.remove(E.cargo); E.props = E.props.filter((q) => q !== E.cargo); E.cargo = null; }   // leaves with the load
      else if (D.res === 'defeated') {
        E.cargoV += 22 * dt; E.cargo.position.y = Math.max(w.groundHeight(E.cargo.position.x, E.cargo.position.z) + 1.2, E.cargo.position.y - E.cargoV * dt);
        const pp = ctx.player.position;
        if (D.res === 'defeated' && !D.cargoGot && Math.hypot(pp.x - E.cargo.position.x, pp.z - E.cargo.position.z) < 10 && Math.abs(pp.y - E.cargo.position.y) < 14) {
          D.cargoGot = true; m.setObj(ev, 'cargo', { done: true }); ctx.scene.remove(E.cargo); E.cargo = null;
        }
      } else if (!D.res) E.cargo.position.set(b.pos.x, b.pos.y - 5, b.pos.z);
    }
    if (D.fac && E.bar && !D.res) {                          // strikes on the installation
      if (D.fac.integ > 0 && (E.strike -= dt) <= 0 && ev.spawned) {
        E.strike = rnd(7, 11); const F = D.fac, a = rnd(0, 6.28);
        b.aoe(_s.set(F.x + Math.cos(a) * 9, w.groundHeight(F.x, F.z), F.z + Math.sin(a) * 9), 11, 2.2, 6, 0xff7a30, { fn: () => { D.fac.integ = Math.max(0, D.fac.integ - 6); } });
      }
      const k = Math.max(0.001, D.fac.integ / 100); E.bar.scale.x = 6 * k; E.bar.material = D.fac.integ > 50 ? PROP.ok : PROP.bad;
    }
    if (D.res || ev.state === 'active') {
      b.update(dt);
      if (!D.res) ev.pos.set(b.pos.x, ev.pos.y, b.pos.z);
      return;
    }
    // ---- waiting for the player: scripted routine (no brain, no bar)
    if (b.hp < b.maxHp * 0.995) { m.activate(ev); return; }
    sitePos(D, m.time, _s);
    if (moving(D)) {
      const dx = _s.x - b.pos.x, dz = _s.z - b.pos.z;
      if (dx * dx + dz * dz > 1e-4) b.group.rotation.y = Math.atan2(dx, dz);
      b.pos.x = _s.x; b.pos.z = _s.z; b.pos.y = cruiseY(w, _s.x, _s.z, D, b.pos.y, dt);
      ev.pos.set(_s.x, w.groundHeight(_s.x, _s.z), _s.z);
    } else {
      E.sway += dt; if (D.id !== 'bastion' && D.id !== 'nightjar') b.pos.y = E.baseY + Math.sin(E.sway * 1.3) * 0.5;
      if (ev.dist < 140) b.face(dt, 1.5);
    }
    b.model.update(dt, b);
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, vs = vilState(D.id), df = DEFS[D.id];
    if (D.stage === 'warn') {
      if (!ev.fromCall) ev.discovered = false;               // forced leads too: marker only after the confirmation
      if (m.time < D.next && !ev.fromCall) return;
      if (D.clue < D.cl.length && !ev.fromCall) {
        runClue(ev, ctx, D.cl[D.clue], D.clue === D.cl.length - 1);
        D.clue++; D.next = m.time + rnd(9, 15); m.save.touch(); return;
      }
      this.confirm(ev, ctx, vs, df);
      return;
    }
    const w = ctx.world;
    if (!D.res && !ev.spawned && moving(D)) {               // virtual: the villain keeps flying while nobody is looking
      sitePos(D, m.time, _s); ev.pos.set(_s.x, w.groundHeight(_s.x, _s.z), _s.z); ev.mpos.set(ev.pos.x, ev.pos.y + 12, ev.pos.z);
    }
    if (!D.res && D.sc === 'cargo' && ev.state !== 'active' && (m.time - D.t0) * D.speed >= D.len) { D.cargoLost = true; D.res = 'escaped'; }
    const b = E.boss;
    if (b && !D.res) m.setObj(ev, 'kill', { progress: `${Math.max(0, Math.round((b.hp / b.maxHp) * 100))}%` });
    if (E.crew?.length) m.setObj(ev, 'crew', { progress: `${E.crew.filter(neutral).length}/${E.crew.length}`, done: E.crew.every(neutral) });
    if (D.fac) { m.setObj(ev, 'fac', { progress: `${Math.round(D.fac.integ)}%` }); if (D.fac.integ < 50 && !D.facWarn) { D.facWarn = true; ctx.hud.jarvis(t('The installation is failing, sir.')); } }
    if (D.res && !D.done) this.finish(ev, ctx, vs);
    else if (ev.state === 'active' && ctx.player.dead && !D.res) m.fail(ev, 'player down');
  },

  confirm(ev, ctx, vs, df) {
    const m = ctx.mgr, D = ev.data, pp = ctx.player.position;
    D.stage = 'live'; D.t0 = m.time; ev.discovered = true; ev.expireAt = m.time + 700; vs.seen++; livingSave.data.vilLast = D.id; if (!vs.arc.nextAt) vs.arc.nextAt = m.time + rnd(150, 260);
    sitePos(D, m.time, _s); ev.pos.set(_s.x, ctx.world.groundHeight(_s.x, _s.z), _s.z);
    const dx = ev.pos.x - pp.x, dz = ev.pos.z - pp.z;
    m.save.data.tracked = ev.id;
    m.ui.toast('THREAT CONFIRMED', `${df.name} · ${t(df.title)} · ${Math.round(Math.hypot(dx, dz))} m ${dirName(dx, dz)}`, 'villain');
    ctx.hud.alert?.(`${t('THREAT CONFIRMED')} · ${t(df.name)}`, 'warn', 3);
    ctx.hud.jarvis(t(D.returning ? 'The same signature as before, sir, only louder. It is back.' : 'That is a known signature, sir. I have marked where it is.'));
    bus.emit('villain:appeared', { id: D.id, name: df.name, region: ev.region, pos: { x: ev.pos.x, z: ev.pos.z } });
    if (ev.spawned) materialize(ev, ctx);
    m.save.touch();
  },

  // outcome (called once from logic when the boss reported defeat / flight, or the cargo got away)
  finish(ev, ctx, vs) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (!D.emitted) { D.emitted = true; settle(m, D.id, D.res, ev, ev.stats); }
    if (D.res === 'defeated' && E.cargo && !D.cargoGot && m.time < (D.wrap ||= m.time + 25)) return;   // let the player pick up the crate
    D.done = true;
    for (const th of E.crew || []) if (!neutral(th)) setBhv(th, Math.random() < 0.5 ? 'flee' : 'surrender');
    if (D.res === 'defeated') {
      if (m.time - (D.tEng ?? m.time) <= 150) m.setObj(ev, 'fast', { done: true });
      if (D.fac && D.fac.integ >= 50) m.setObj(ev, 'fac', { done: true });
      m.complete(ev, 'defeated');
    } else if (D.engaged) m.complete(ev, 'escaped');
    else m.cancel(ev, 'got away');
  },

  rewardsFor(ev, form) {
    const [cr, comp] = REW[ev.data.id], k = 1 + 0.12 * ev.data.lvl, id = ev.data.id;
    if (form === 'escaped') return { credits: Math.round(cr * 0.25), components: 1, database: `villain_${id}_sighting` };
    return { credits: Math.round(cr * k), components: comp, blueprint: `${id}_schematic`, cosmetic: `${id}_trophy`, database: `villain_${id}`, achievement: ev.data.lvl >= 1 ? `${id}_nemesis` : `${id}_first_blood` };
  },
  onFail(ev) { const v = vilState(ev.data.id); if (!ev.data.emitted) { v.pending = true; v.nextAt = Math.max(v.nextAt, ev.data.t0 + 400); } },   // beaten player / abandoned: it simply stays at large
  onExpire(ev, ctx) {
    const D = ev.data; if (D.stage !== 'live' || D.res) return;
    const v = vilState(D.id); v.pending = true; v.nextAt = ctx.mgr.time + rnd(500, 800);
    ctx.mgr.ui.toast('THREAT LEFT THE AREA', DEFS[D.id].name, 'villain');
  },
});

// ------------------------------------------------------------ returns (director)
// A villain that fell or fled comes back once its timer ran out, with the level already bumped.
let _acc = 0;
export function tick(mgr, dt) {
  if ((_acc += dt) < 6) return;
  _acc = 0;
  if (!CONFIG_OK(mgr)) { arcTick(mgr, false); return; }
  if (arcTick(mgr, true)) return;
  for (const id of VILLAIN_IDS) {
    const v = vilState(id);
    if (!v.pending || mgr.time < v.nextAt || TIER[id] > doneCount()) continue;
    const pos = pickRoadSpot(mgr.ctx.world, mgr.ctx.player.position, 450, 1000);
    if (!pos) return;
    const ev = mgr.create('villain', pos, { id });          // reads v.pending (returning) before it is cleared
    v.pending = false; livingSave.touch();
    mgr.ui.toast('SIGNATURE DETECTED', 'An old acquaintance may be in town.', 'villain');
    return ev;
  }
}
function CONFIG_OK(mgr) { return mgr.enabled && mgr.events.length < mgr.config.maxLive && gate(mgr) && !mgr.events.some((e) => e.state === 'active'); }

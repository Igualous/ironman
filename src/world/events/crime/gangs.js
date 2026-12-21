// ---------------------------------------------------------------------------
// Criminal organisations (all fictional). Each one holds districts, has a
// colour, a leader, a threat level and 1 explorable base. Hits on its people,
// operations and bases wear its STRENGTH down (saved in ironman.living.v1 under
// `gangs`); a weakened gang fields smaller crews, a broken one disbands.
// Unharassed gangs slowly recover.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { livingSave } from '../save.js';
import { regionOf } from '../spawner.js';
import { findOpenGround, isInsideBuilding } from './ground.js';

export const GANGS = {
  rust: { id: 'rust', name: 'RUST VIPERS', short: 'Vipers', color: 0xe8622a, css: '#e8622a', leader: 'Marla "Slag" Voss', districts: ['industrial'], layout: 'compound', base: 'FOUNDRY YARD',
    ops: ['arms smuggling', 'depot protection', 'vehicle theft'], gear: 'cutting torches and salvaged rifles', w: { extort: 0.3, fence: 0.5, carjack: 1.2, arms: 2.4, depot: 1.4, invade: 0.4 } },
  neon: { id: 'neon', name: 'NEON SYNDICATE', short: 'Syndicate', color: 0x3fe0ff, css: '#3fe0ff', leader: 'Dax Kuroda', districts: ['tech'], layout: 'loft', base: 'SERVER LOFT',
    ops: ['stolen technology trade', 'facility intrusion'], gear: 'jammers and drone swarms', w: { extort: 0.3, fence: 1.2, carjack: 0.3, arms: 0.6, depot: 0.6, invade: 2.4 } },
  harbor: { id: 'harbor', name: 'HARBOR KINGS', short: 'Kings', color: 0x4a7dff, css: '#4a7dff', leader: 'Tobias Crane', districts: ['leisure', 'suburb'], layout: 'docks', base: 'CONTAINER YARD',
    ops: ['protection rackets', 'contraband transport'], gear: 'smuggled shotguns and speedboats', w: { extort: 1.2, fence: 0.3, carjack: 0.8, arms: 1.2, depot: 1.5, invade: 0.5 } },
  ledger: { id: 'ledger', name: 'LEDGER BROTHERS', short: 'Ledger', color: 0xc79bff, css: '#c79bff', leader: 'Ines Brandt', districts: ['residential', 'commercial'], layout: 'club', base: 'THE GILDED CLUB',
    ops: ['illegal debt collection', 'store shakedowns'], gear: 'sidearms and muscle', w: { extort: 1.8, fence: 0.3, carjack: 0.3, arms: 0.4, depot: 0.6, invade: 1.0 } },
};
const ORDER = Object.keys(GANGS);

export const gangAt = (region) => ORDER.map((k) => GANGS[k]).find((g) => g.districts.includes(region)) || null;
export function state(id) {
  const d = livingSave.data; d.gangs = d.gangs || {};
  const s = d.gangs[id] || (d.gangs[id] = { strength: 100, ops: 0, raids: 0, bosses: 0, lastRaid: -1e9, disbanded: false, base: null });
  if (s.ignored == null) s.ignored = 0;            // saves from before: operations left unanswered
  return s;
}
// weighted pick of an operation kind for a gang (`kinds`: subset allowed; weights per gang in GANGS[id].w)
export function pickOp(id, kinds = null) {
  const w = (GANGS[id] || GANGS.ledger).w, ks = (kinds || Object.keys(w));
  let t = ks.reduce((a, k) => a + (w[k] || 0.2), 0) * Math.random();
  for (const k of ks) if ((t -= (w[k] || 0.2)) <= 0) return k;
  return ks[0];
}
export const threatOf = (id) => { const s = state(id).strength; return s <= 0 ? 'BROKEN' : s < 35 ? 'LOW' : s < 65 ? 'MEDIUM' : s < 90 ? 'HIGH' : 'SEVERE'; };
// crew-size factor: weaker gangs send fewer people
export const crewFactor = (id) => (id ? 0.55 + state(id).strength / 220 : 1);

export function hit(mgr, id, amount, what = 'operation') {
  if (!id || !GANGS[id]) return null;
  const s = state(id), G = GANGS[id];
  if (s.disbanded) return s;
  const before = s.strength;
  s.strength = Math.max(0, s.strength - amount);
  if (what === 'operation') s.ops++; else if (what === 'raid') { s.raids++; s.lastRaid = mgr.time; } else if (what === 'boss') s.bosses++;
  if (s.strength <= 0 && !s.disbanded) { s.disbanded = true; mgr.ui.toast(`${G.name} DISBANDED`, 'The organization has collapsed.', 'villain'); }
  else mgr.ui.toast(`${G.name} WEAKENED`, `Strength ${Math.round(before)}% > ${Math.round(s.strength)}% · threat ${threatOf(id)}`, 'villain');
  livingSave.touch();
  return s;
}

// an operation nobody stopped: the organisation grows (and a long streak sharpens its crews)
export function empower(mgr, id, amount, why = 'unanswered operation') {
  if (!id || !GANGS[id]) return null;
  const s = state(id);
  if (s.disbanded) return s;
  const before = s.strength;
  s.strength = Math.min(100, s.strength + amount); s.ignored++;
  if (s.strength > before) mgr.ui.toast(`${GANGS[id].name} EMBOLDENED`, `${why} · strength ${Math.round(before)}% > ${Math.round(s.strength)}%`, 'villain');
  livingSave.touch();
  return s;
}

// ---- gang vehicles: shared body tint + a few shared boxes (side stripes, roof stripe, cargo rack) on the pooled car
const BODY_M = {}, DECO_M = {};
const SIDE = new THREE.BoxGeometry(0.06, 0.2, 3.7), ROOF = new THREE.BoxGeometry(0.34, 0.05, 2.1), RACK = new THREE.BoxGeometry(1.5, 0.1, 0.95);
const BASE_CHILDREN = 12;            // body, cabin, 2 lights, 4 wheels + 4 wanted extras (stripe/bars/turret..., see Actors.car)
export function dressCar(car, id) {
  const G = GANGS[id];
  if (!car || !G) return;
  undressCar(car);
  const body = BODY_M[id] || (BODY_M[id] = new THREE.MeshStandardMaterial({ color: new THREE.Color(G.color).multiplyScalar(0.42), metalness: 0.6, roughness: 0.4 }));
  const deco = DECO_M[id] || (DECO_M[id] = new THREE.MeshStandardMaterial({ color: G.color, emissive: G.color, emissiveIntensity: 0.55, roughness: 0.5 }));
  car.group.children[0].material = body;
  const add = (geo, x, y, z) => { const m = new THREE.Mesh(geo, deco); m.position.set(x, y, z); car.group.add(m); return m; };
  car.gangDeco = [add(SIDE, -1.07, 0.08, 0), add(SIDE, 1.07, 0.08, 0), add(ROOF, 0, 1.08, 0.2), add(RACK, 0, 0.47, 1.75)];
  car.gang = id;
}
export function undressCar(car) {
  if (!car) return;
  for (const m of car.gangDeco || []) car.group.remove(m);
  for (let i = car.group.children.length - 1; i >= BASE_CHILDREN; i--) car.group.remove(car.group.children[i]);   // pooled car that outlived its owner
  car.gangDeco = null; car.gang = null;
}

// base position: deterministic per gang (first time), then persisted
export function baseOf(mgr, id) {
  const s = state(id), G = GANGS[id];
  const w0 = mgr.ctx.world;
  if (s.base && !isInsideBuilding(w0, s.base.x, s.base.z, 22) && !w0.isWater?.(s.base.x, s.base.z)) return s.base;   // saved anchor swallowed by a building: recompute
  const w = mgr.ctx.world, ok = w.layout.nodes.filter((n) => G.districts.includes(regionOf(n.x, n.z)) && Math.abs(n.x) < 1500 && n.z > -1000 && n.z < 1800 && !w.isWater?.(n.x, n.z));
  if (!ok.length) return null;
  const k = ORDER.indexOf(id), n = ok[Math.floor(ok.length * (0.3 + 0.17 * k)) % ok.length];
  const o = findOpenGround(w, n.x + (n.ns?.width || 20) * 1.1, n.z + (n.ew?.width || 20) * 1.1, 22, 160);
  s.base = { x: o.x, z: o.z };
  livingSave.touch();
  return s.base;
}

// director: slow recovery + keeps one base lead per live gang
let _acc = 0;
export function tick(mgr, dt) {
  if ((_acc += dt) < 8) return;
  const step = _acc; _acc = 0;
  const live = mgr.events;
  for (const id of ORDER) {
    const s = state(id);
    if (s.disbanded) continue;
    if (s.strength < 100) s.strength = Math.min(100, s.strength + step / 360);       // ~1% per 6 min
    const has = live.some((e) => e.type === 'gangbase' && e.data.gang === id);
    if (!has && mgr.time - s.lastRaid > 600 && mgr.time > 60 + ORDER.indexOf(id) * 20 && live.length < 7) {
      const b = baseOf(mgr, id);
      if (b) { const ev = mgr.create('gangbase', new mgr.ctx.THREE.Vector3(b.x, mgr.ctx.world.groundHeight(b.x, b.z), b.z), { gang: id }); ev.expireAt = mgr.time + 1e6; }
    }
  }
  livingSave.touch();
}

// map overlay helpers
export function drawTerritory(g, sx, sz, X0, X1, Z0, Z1, districtOf) {
  const cell = 40, W = sx(X1) - sx(X0);
  for (let x = X0; x < X1; x += cell) for (let z = Z0; z < Z1; z += cell) {
    const gg = gangAt(districtOf(x + 20, z + 20));
    if (!gg || state(gg.id).disbanded) continue;
    g.fillStyle = gg.css + '30'; g.fillRect(sx(x), sz(z), cell * W / (X1 - X0) + 1, cell * W / (X1 - X0) + 1);
  }
}
export function summary() {
  return ORDER.map((id) => { const s = state(id), G = GANGS[id]; return { id, name: G.name, css: G.css, strength: Math.round(s.strength), threat: threatOf(id), disbanded: s.disbanded, base: G.base, raids: s.raids, ops: G.ops.join(', ') }; });
}

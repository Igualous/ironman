// ---------------------------------------------------------------------------
// Rescues that need ACTION, not just "go to the marker":
//   collapse   victims behind a collapsed entrance: find the entrance, clear the rubble, carry them out
//   wreck      people trapped in a burning crashed car: break the jammed door, carry them to the medics
//   gondola    window-cleaners stuck on a broken gondola high on a facade: lift each one down
//   elevator   a glass lift jammed between floors: force the door, carry the passengers down
//   cargo      a truck lost its load on a river bridge: secure the crates before they fall, free the cars behind
//   parktree   a tree came down on a car in a park: clear the trunk, carry the people out
// The marker follows the current step (entrance -> obstacle -> victims -> safe zone).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { civSet, civTick, scareCrowd } from '../crime/civ.js';
import { makeZone, dropZone, carryTick, makeRing, propTick } from '../crime/carry.js';
import { findOpenGround } from '../crime/ground.js';
import { findDoor, installHooks, onBlast } from '../crime/hooks.js';
import { addAftermath, comment } from '../crime/aftermath.js';
import { towers, openFace } from './common.js';

const VARIANTS = {
  collapse: { name: 'COLLAPSED ENTRANCE', desc: 'People are trapped behind a collapsed entrance. Find the way in, clear the rubble and carry them to safety.', n: [2, 3], obstacle: 'RUBBLE', credits: 100, time: 170 },
  wreck: { name: 'CRASH ENTRAPMENT', desc: 'Passengers are trapped in a burning wreck with a jammed door. Break it open and carry them out.', n: [1, 2], obstacle: 'JAMMED DOOR', credits: 90, time: 110, fire: true },
  gondola: { name: 'STRANDED WORKERS', desc: 'Window cleaners are stranded on a broken gondola high on a facade. Lift them down one by one.', n: [2, 2], credits: 105, time: 180, high: true },
  flood: { name: 'LOCALIZED FLOODING', desc: 'A burst main is flooding a street. People are stuck on car roofs: clear the blocked drain and carry them to dry ground.', n: [2, 3], obstacle: 'CLOGGED DRAIN', credits: 105, time: 170, extra: true },
  tree: { name: 'FALLEN TREE', desc: 'A storm brought a tree down on a car. Remove the trunk and carry the passengers out.', n: [1, 2], obstacle: 'FALLEN TREE', credits: 85, time: 130, extra: true },
  overturn: { name: 'OVERTURNED TRUCK', desc: 'A tanker rolled over and is leaking fuel. Break open the cab and carry the driver out before it ignites.', n: [1, 2], obstacle: 'JAMMED CAB DOOR', credits: 110, time: 100, fire: true, extra: true },
  boat: { name: 'BURNING BOAT', desc: 'A boat on the river is on fire and sinking. Lift the people off the deck and take them to the bank.', n: [2, 3], credits: 110, time: 120, extra: true, water: true },
  island: { name: 'STRANDED ON AN ISLET', desc: 'People are cut off on a mud islet in the river. Fly them one by one to the bank.', n: [2, 3], credits: 95, time: 190, extra: true, water: true },
  bridge: { name: 'BRIDGE CRASH', desc: 'A crash on the bridge left a car dangling over the edge. Pull the people out before it falls.', n: [1, 2], credits: 120, time: 90, extra: true, deck: true },
  cargo: { name: 'LOST CARGO ON THE BRIDGE', desc: 'A truck shed its load on a river bridge and the crates are sliding towards the edge. Secure the cargo, then get the stuck drivers out.', n: [2, 3], credits: 115, time: 120, extra: true, deck: true, cargo: true },
  parktree: { name: 'PARK TREE COLLAPSE', desc: 'A big tree fell across a service car in the park. Clear the trunk and carry the people out.', n: [1, 3], obstacle: 'FALLEN TRUNK', credits: 95, time: 140, extra: true, park: true },
  elevator: { name: 'STUCK GLASS ELEVATOR', desc: 'A glass elevator is jammed between floors. Force the door and bring the passengers down.', n: [2, 3], obstacle: 'JAMMED DOOR', credits: 105, time: 170, high: true },
};
const DEBRIS_G = [new THREE.BoxGeometry(2.4, 1.4, 1.8), new THREE.BoxGeometry(1.6, 2.2, 1.6), new THREE.BoxGeometry(3.2, 0.9, 1.4)];
const DEBRIS_M = new THREE.MeshStandardMaterial({ color: 0x6d6760, roughness: 1 });
const SLAB = new THREE.BoxGeometry(6, 0.35, 2.2), RAIL = new THREE.BoxGeometry(6, 0.9, 0.08), CABLE = new THREE.CylinderGeometry(0.05, 0.05, 40, 4);
const CAB = new THREE.BoxGeometry(2.8, 3.2, 2.8), GLASS = new THREE.MeshStandardMaterial({ color: 0x6fb5d8, transparent: true, opacity: 0.45, metalness: 0.5, roughness: 0.1 });
const M_METAL = new THREE.MeshStandardMaterial({ color: 0x8b929c, metalness: 0.7, roughness: 0.4 });
const CRATE = new THREE.BoxGeometry(2.2, 2.2, 2.2), BOX_L = new THREE.BoxGeometry(6, 2.6, 2.4);   // shared: never allocated per spawn
const M_CRATE = new THREE.MeshStandardMaterial({ color: 0xa8742f, roughness: 0.8 }), M_BOX = new THREE.MeshStandardMaterial({ color: 0x2f5f8a, roughness: 0.6, metalness: 0.3 });
const BIGTRUNK = new THREE.CylinderGeometry(0.9, 1.15, 12, 8).rotateZ(Math.PI / 2), STUMP = new THREE.CylinderGeometry(0.9, 1.2, 1.4, 8);
const _v = new THREE.Vector3();
const ri = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

function pickVariant(region) {
  const w = { cargo: 0.7, parktree: region === 'leisure' ? 2 : 0.5, collapse: 2, wreck: 2, gondola: region === 'financial' || region === 'tower' || region === 'tech' ? 2.4 : 0.6, elevator: region === 'tech' || region === 'financial' ? 1.6 : 0.5 };
  let t = Object.values(w).reduce((a, b) => a + b, 0) * Math.random();
  for (const k in w) if ((t -= w[k]) <= 0) return k;
  return 'collapse';
}
const WATER_M = new THREE.MeshStandardMaterial({ color: 0x2c6c8c, transparent: true, opacity: 0.62, roughness: 0.2, metalness: 0.3 });
const HULL = new THREE.BoxGeometry(4.2, 1.6, 11), CABIN = new THREE.BoxGeometry(3, 2, 4), HULL_M = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.6 });
const TRUNK = new THREE.CylinderGeometry(0.7, 0.9, 9, 8).rotateZ(Math.PI / 2), CANOPY = new THREE.SphereGeometry(3.4, 8, 6), TRUNK_M = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 }), LEAF_M = new THREE.MeshStandardMaterial({ color: 0x2f6a35, roughness: 1 });
// a point in the river and a landing on the south bank (water variants)
function riverSite(ctx, x0) {
  const w = ctx.world;
  for (let k = 0; k < 40; k++) {
    const x = x0 + ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * 41);
    let z0 = null, z1 = null;
    for (let z = -1440; z < -1200; z += 5) { if (w.isWater?.(x, z)) { if (z0 == null) z0 = z; z1 = z; } else if (z0 != null) break; }
    if (z0 == null || z1 - z0 < 40) continue;
    const z = (z0 + z1) / 2;
    return { x, z, bx: x, bz: z1 + 16 };
  }
  return null;
}
function bridgeSite(ctx, p) {
  const bs = ctx.world.layout.bridges || [];
  const b = bs.length ? bs[(Math.random() * bs.length) | 0] : null;
  if (!b) return null;
  const s = b.s0 + (b.s1 - b.s0) * (0.4 + Math.random() * 0.2);
  return { x: b.x - (b.width || 20) * 0.2, z: s, y: b.yAt(s), s0: b.s0, s1: b.s1, br: b };
}
// an open spot inside a park block (src/city/parks.js blocks have zone 'park')
function parkSpot(ctx) {
  const bl = (ctx.world.layout.blocks || []).filter((b) => b.zone === 'park' && Math.abs(b.cx) < 1500 && b.cz > -1000 && b.cz < 1850);
  for (let k = 0; k < 12 && bl.length; k++) {
    const b = bl[(Math.random() * bl.length) | 0], x = b.cx + (Math.random() - 0.5) * (b.w || 40) * 0.5, z = b.cz + (Math.random() - 0.5) * (b.d || 40) * 0.5;
    const o = findOpenGround(ctx.world, x, z, 6, 40);
    if (o.moved < 40 && !ctx.world.isWater?.(o.x, o.z)) return { x: o.x, z: o.z, y: ctx.world.groundHeight(o.x, o.z) };
  }
  return null;
}
function obstacle(ctx, label, pos, hp) {
  const g = new THREE.Group();
  for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(DEBRIS_G[i % 3], DEBRIS_M); m.position.set((Math.random() - 0.5) * 3.5, 0.8 + Math.random() * 0.6, (Math.random() - 0.5) * 2.2); m.rotation.set(Math.random() * 0.5, Math.random() * 3, Math.random() * 0.5); g.add(m); }
  g.position.copy(pos); ctx.scene.add(g);
  const o = {
    kind: 'obstacle', label, group: g, alive: true, health: hp, maxHealth: hp, radius: 3.4, position: g.position, pool: 'obstacle',
    takeDamage: (a, h) => ctx.enemies._damage(o, a, h),
    onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(o.position.clone().setY(o.position.y + 1), 1.2, false); },
  };
  ctx.enemies.list.push(o);
  return o;
}

export default registerType({
  id: 'trapped', name: 'RESCUE OPERATION', category: 'rescue', scale: 'small',
  weight: 1.0, cooldown: 100, par: 120, radius: 70, abandonR: 1400, difficulty: 1,
  regions: { financial: 1.4, commercial: 1.3, residential: 1.2, industrial: 1, tech: 1.2, leisure: 0.8, suburb: 0.7, tower: 1.2 },
  weather: { rain: 1.2, storm: 1.2 },
  rewards: { credits: 100, components: 2, cosmetic: 'rescue_patch', database: 'rescue_ops_manual' },
  rewardsFor(ev, form) { const V = VARIANTS[ev.data.v]; return { ...ev.rewards, credits: Math.round(V.credits * (form === 'partial' ? 0.55 : 1)) }; },

  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 330, 1100),

  create(ev, ctx, params) {
    const region = regionOf(ev.pos.x, ev.pos.z);
    let v = params.v || pickVariant(region);
    const V = VARIANTS[v];
    const n = params.n ?? ri(V.n[0], V.n[1]);
    ev.name = V.name; ev.desc = V.desc;
    let site = null;
    if (V.water) { site = riverSite(ctx, ev.pos.x); if (!site) { v = 'collapse'; } else ev.pos.set(site.x, -4.5, site.z); }
    if (V.deck) { site = bridgeSite(ctx, ev.pos); if (!site) { v = 'wreck'; } else ev.pos.set(site.x, site.y, site.z); }
    if (V.park) { const pk = parkSpot(ctx); if (!pk) v = 'tree'; else ev.pos.set(pk.x, pk.y, pk.z); }
    if (v === 'collapse' && V.extra) { /* fell back */ }
    const D = ev.data = { site, v, n, saved: 0, lost: 0, step: V.obstacle ? 'find' : 'save', found: !V.obstacle || v === 'wreck' || V.high, clear: !V.obstacle, hp: 0, t: 0, limit: V.time - Math.min(40, ev.difficulty * 10), blasts: 0, zone: null, anchor: null };
    if (V.high) {
      // find a tall building with an open face; the stranded point is high on it
      const cs = towers(ctx.world, ev.pos, 0, 700, 70, 200, 200);
      const c = cs.length ? cs[(Math.random() * cs.length) | 0] : null, f = c ? openFace(ctx.world, c, 10) : null;
      if (f) { const h = Math.min(c.max.y - 14, 45 + Math.random() * 35); D.anchor = { x: f.x, y: h, z: f.z, nx: f.nx, nz: f.nz }; ev.pos.set(f.x, ctx.world.groundHeight(f.x, f.z), f.z); }
      else { D.v = v = 'collapse'; }
    }
    if (!D.anchor && site) { D.door = { x: ev.pos.x, z: ev.pos.z, nx: 0, nz: 1 }; }
    else if (!D.anchor) {
      const door = V.extra ? { x: ev.pos.x, z: ev.pos.z, nx: Math.cos(Math.random() * 6.28), nz: 0 } : findDoor(ctx.world, ev.pos, 55);
      if (V.extra) door.nz = Math.sqrt(1 - door.nx * door.nx) * (Math.random() < 0.5 ? 1 : -1);
      D.door = door;
      ev.pos.set(door.x, ctx.world.groundHeight(door.x, door.z), door.z);
    }
    const V2 = VARIANTS[D.v];
    ev.name = V2.name; ev.desc = V2.desc;
    if (!V2.obstacle) { D.clear = true; }
    if (V2.cargo) { D.clear = false; D.crates = 3; D.secured = 0; D.fallen = 0; }
    if (V2.extra) { D.found = true; D.step = V2.obstacle ? 'clear' : 'save'; }
    // safe zone ~ 45 m away, on open ground
    const a = Math.random() * 6.28; let zx = ev.pos.x + Math.cos(a) * 48, zz = ev.pos.z + Math.sin(a) * 48;
    for (let k = 0; k < 8 && ctx.world.supportHeight(zx, zz) > ctx.world.groundHeight(zx, zz) + 2; k++) { const b = Math.random() * 6.28; zx = ev.pos.x + Math.cos(b) * (36 + k * 5); zz = ev.pos.z + Math.sin(b) * (36 + k * 5); }
    D.zone = { x: zx, z: zz };
    if (site?.bx != null) D.zone = { x: site.bx, z: site.bz };
    if ((D.v === 'bridge' || D.v === 'cargo') && site) D.zone = { x: site.x, z: site.z + 48, y: site.br.yAt(site.z + 48) };
    ev.objectives = [
      ...(V2.cargo ? [{ id: 'clear', text: 'Secure the loose cargo', progress: `0/${D.crates}` }] : []),
      ...(V2.obstacle ? [{ id: 'find', text: D.anchor || V2.extra ? 'Reach the victims' : 'Find the entrance' }, { id: 'clear', text: `Clear the ${V2.obstacle.toLowerCase()}` }] : [{ id: 'find', text: 'Reach the stranded victims' }]),
      { id: 'save', text: 'Carry every victim to the ambulance bay', progress: `0/${n}` },
      { id: 'lives', text: 'Lose nobody', optional: true },
      ...(V2.cargo ? [{ id: 'cargo', text: 'Let no crate fall into the river', optional: true }] : []),
      ...(V2.water || V2.deck ? [] : [{ id: 'struct', text: 'Cause no further structural damage', optional: true }]),
      { id: 'fast', text: 'Finish within 120 s of engaging', optional: true },
    ];
    ev.mpos.set(ev.pos.x, (D.anchor ? D.anchor.y : ev.pos.y) + 10, ev.pos.z);
  },
  restore(ev) { ev.data.step = ev.data.found ? ev.data.step : 'find'; },

  spawn(ev, ctx) {
    const D = ev.data, V = VARIANTS[D.v], E = ev.ent;
    E.vict = []; E.props = []; E.carrying = null; E.t = 0; E.fx = 0; E.obs = null;
    installHooks(ctx);
    E.unblast = onBlast((pos, r) => { if (ev.state === 'active' && r >= 16 && Math.hypot(pos.x - ev.pos.x, pos.z - ev.pos.z) < 45) D.blasts++; });
    E.zone = makeZone(ctx, D.zone.x, D.zone.z, 9, D.zone.y); if (E.zone.bay) D.zone = { x: E.zone.x, z: E.zone.z, y: E.zone.y };   // ambulance bay of a health unit
    const mkc = (x, y, z, mode) => { const c = ctx.actors.civilian(); c.position.set(x, y, z); c.home = c.position.clone(); civSet(c, mode); c.fear = 0; return c; };
    const left = D.n - D.saved - D.lost;
    if (V.extra) { this._extra(ev, ctx, left, mkc); }
    else if (D.anchor) {
      const A = D.anchor, g = new THREE.Group();
      if (D.v === 'gondola') {
        const slab = new THREE.Mesh(SLAB, M_METAL), r1 = new THREE.Mesh(RAIL, M_METAL); r1.position.set(0, 0.6, 1.1); const r2 = r1.clone(); r2.position.z = -1.1;
        const cab = new THREE.Mesh(CABLE, M_METAL); cab.position.set(-2.8, 20, 0);
        g.add(slab, r1, r2, cab); g.rotation.z = 0.32;
      } else {
        const cab = new THREE.Mesh(CAB, GLASS); cab.position.y = 1.6; const fr = new THREE.Mesh(new THREE.BoxGeometry(3, 0.25, 3), M_METAL); g.add(cab, fr);
      }
      g.position.set(A.x + A.nx * 2.6, A.y, A.z + A.nz * 2.6); g.rotation.y = Math.atan2(A.nx, A.nz); ctx.scene.add(g); E.props.push(g); E.plat = g;
      for (let i = 0; i < left; i++) { const sx = (i - (left - 1) / 2) * 1.6; E.vict.push(mkc(A.x + A.nx * 2.6 + Math.cos(g.rotation.y) * sx, A.y + 1.0, A.z + A.nz * 2.6 - Math.sin(g.rotation.y) * sx, 'wave')); }
      if (V.obstacle && !D.clear) { E.obs = obstacle(ctx, V.obstacle, _v.set(A.x + A.nx * 4.4, A.y + 0.4, A.z + A.nz * 4.4), 120); E.obs.group.scale.setScalar(0.5); }
    } else {
      const dr = D.door;
      for (let i = 0; i < left; i++) {
        const c = mkc(dr.x + dr.nx * 3.2 - dr.nz * (i - 0.5) * 2, ctx.world.groundHeight(dr.x, dr.z) + 1.0, dr.z + dr.nz * 3.2 + dr.nx * (i - 0.5) * 2, 'wave');
        if (D.v === 'collapse' && !D.clear) c.group.visible = false;
        E.vict.push(c);
      }
      if (D.v === 'wreck') {
        const w = ctx.actors.wreck(); ctx.actors.place(w, dr.x + dr.nx * 5, dr.z + dr.nz * 5, null, 1.0); w.group.rotation.y = Math.atan2(dr.nx, dr.nz); E.wreck = w;
        for (const c of E.vict) { c.position.set(w.position.x + 3.2 * dr.nz, c.position.y, w.position.z - 3.2 * dr.nx); }
      }
      if (V.obstacle && !D.clear) E.obs = obstacle(ctx, V.obstacle, _v.set(dr.x + dr.nx * 1.6, ctx.world.groundHeight(dr.x, dr.z), dr.z + dr.nz * 1.6), D.hp > 0 ? D.hp : 150);
    }
    if (!V.extra && !D.anchor) { /* door-based layouts built above */ }
    if (E.obs) E.obs.onHit = (a) => { D.hp = E.obs.health; };
    // bystanders react: some flee, some film, some call for help
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * 6.28, r = 22 + Math.random() * 14, x = ev.pos.x + Math.cos(a) * r, z = ev.pos.z + Math.sin(a) * r;
      const c = mkc(x, ctx.world.groundHeight(x, z) + 1, z, ['photo', 'watch', 'hide'][i % 3]); c.bystander = true; E.vict.push(c);
    }
    scareCrowd(ctx, ev.pos, 50);
  },
  _extra(ev, ctx, left, mkc) {
    const D = ev.data, E = ev.ent, V = VARIANTS[D.v], dr = D.door, y0 = ev.pos.y, w = ctx.world;
    const prop = (m) => { m.position.set(ev.pos.x, y0, ev.pos.z); ctx.scene.add(m); E.props.push(m); return m; };
    const place = (i, fn) => { const c = mkc(0, 0, 0, 'wave'); fn(c, i); E.vict.push(c); return c; };
    if (D.v === 'flood') {
      const water = prop(new THREE.Mesh(new THREE.CircleGeometry(20, 24).rotateX(-Math.PI / 2), WATER_M)); water.position.y = y0 + 0.9; E.water = water;
      if (D.clear) water.scale.setScalar(0.02);
      for (let i = 0; i < left; i++) { const a = i * 2.1 + 0.6, x = ev.pos.x + Math.cos(a) * 9, z = ev.pos.z + Math.sin(a) * 9; const car = ctx.actors.wreck(); ctx.actors.place(car, x, z, y0, 0.7); car.group.rotation.y = a; E.props.push({ isActor: true, car }); place(i, (c) => c.position.set(x, y0 + 2.4, z)); }
      if (!D.clear) E.obs = obstacle(ctx, V.obstacle, _v.set(ev.pos.x, y0, ev.pos.z), 130);
    } else if (D.v === 'tree') {
      const car = ctx.actors.wreck(); ctx.actors.place(car, ev.pos.x, ev.pos.z, y0, 1.1); car.group.rotation.y = 1.2; E.wreck = car;
      const trunk = prop(new THREE.Mesh(TRUNK, TRUNK_M)); trunk.position.set(ev.pos.x + 0.5, y0 + 1.8, ev.pos.z); trunk.rotation.y = 0.3;
      const leaves = new THREE.Mesh(CANOPY, LEAF_M); leaves.position.set(5, 1.4, 0); trunk.add(leaves);
      for (let i = 0; i < left; i++) place(i, (c) => c.position.set(ev.pos.x + 3.6, y0 + 1, ev.pos.z + (i ? 2 : -2)));
      if (!D.clear) E.obs = obstacle(ctx, V.obstacle, _v.set(ev.pos.x + 0.5, y0, ev.pos.z), 120);
    } else if (D.v === 'overturn') {
      const t = ctx.actors.car('truck'); t.group.rotation.z = Math.PI / 2; ctx.actors.place(t, ev.pos.x, ev.pos.z, y0, 2.4); t.group.rotation.set(0, 0.5, Math.PI / 2); t.alive = false; const i = ctx.enemies.list.indexOf(t); if (i >= 0) ctx.enemies.list.splice(i, 1); E.wreck = t;
      const spill = prop(new THREE.Mesh(new THREE.CircleGeometry(7, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x14100a, transparent: true, opacity: 0.7 }))); spill.position.y = y0 + 0.08;
      for (let i = 0; i < left; i++) place(i, (c) => c.position.set(ev.pos.x + 6.5, y0 + 1, ev.pos.z + (i ? 2 : -1.5)));
      if (!D.clear) E.obs = obstacle(ctx, V.obstacle, _v.set(ev.pos.x + 3.6, y0, ev.pos.z), 140);
      D.fire = true;
    } else if (D.v === 'boat' || D.v === 'island') {
      const g = new THREE.Group();
      if (D.v === 'boat') { const h = new THREE.Mesh(HULL, HULL_M), c = new THREE.Mesh(CABIN, HULL_M); c.position.set(0, 1.6, -2); h.position.y = 0.2; g.add(h, c); g.rotation.set(0, Math.random() * 3, 0.1); E.boat = g; }
      else { const isl = new THREE.Mesh(new THREE.CylinderGeometry(5, 6.5, 2.4, 10), new THREE.MeshStandardMaterial({ color: 0x6b5a3e, roughness: 1 })); isl.position.y = -0.6; g.add(isl); }
      g.position.set(ev.pos.x, -4.5 + 0.9, ev.pos.z); ctx.scene.add(g); E.props.push(g); E.islet = g;
      for (let i = 0; i < left; i++) place(i, (c) => c.position.set(ev.pos.x + (i - 1) * 2.1, -4.5 + 2.7, ev.pos.z + (i % 2 ? 1 : -1)));
    } else if (D.v === 'cargo') {
      const S = D.site, hw = (S.br.width || 20) / 2;
      const truck = ctx.actors.wreck(); truck.position.set(S.x, S.y + 1.2, S.z + 4); truck.group.rotation.set(0, 1.2, 0.08); E.props.push({ isActor: true, car: truck });
      for (let k = 0; k < 2; k++) { const c2 = ctx.actors.wreck(); c2.position.set(S.x - 2 + k * 4, S.y + 1, S.z - 12 - k * 8); c2.group.rotation.y = 0.15 * (k ? 1 : -1); E.props.push({ isActor: true, car: c2 }); }
      E.crates = [];
      for (let k = 0; k < D.crates - D.secured - D.fallen; k++) {
        const big = k === 0, m = new THREE.Mesh(big ? BOX_L : CRATE, big ? M_BOX : M_CRATE);
        m.position.set(S.x + 1.5 + k * 1.6, S.y + (big ? 1.5 : 1.2), S.z + 8 + k * 3.4); m.rotation.y = 0.4 * k; ctx.scene.add(m); E.props.push(m);
        E.crates.push({ group: m, position: m.position, baseY: S.y, lift: big ? 1.3 : 1.1, reach: big ? 10 : 8, hold: 0, delivered: false, gone: false, edge: S.x + hw - 1.4 });
      }
      E.czone = makeRing(ctx, S.x - 1, S.z - 3, 6, false, S.y);
      for (let i = 0; i < left; i++) place(i, (c) => c.position.set(S.x - 4.5 + i * 1.2, S.y + 1.3, S.z - 15 - i * 3));
    } else if (D.v === 'parktree') {
      const car = ctx.actors.wreck(); ctx.actors.place(car, ev.pos.x, ev.pos.z, y0, 1.1); car.group.rotation.y = 0.6; E.wreck = car;
      const trunk = prop(new THREE.Mesh(BIGTRUNK, TRUNK_M)); trunk.position.set(ev.pos.x + 0.3, y0 + 2.2, ev.pos.z); trunk.rotation.y = 0.9;
      const leaves = new THREE.Mesh(CANOPY, LEAF_M); leaves.position.set(7, 1.6, 0); leaves.scale.setScalar(1.3); trunk.add(leaves);
      const stump = prop(new THREE.Mesh(STUMP, TRUNK_M)); stump.position.set(ev.pos.x - 5, y0 + 0.7, ev.pos.z + 4);
      for (let i = 0; i < left; i++) place(i, (c) => c.position.set(ev.pos.x + 3.8 + i * 0.9, y0 + 1, ev.pos.z + (i % 2 ? 3 : -3)));
      if (!D.clear) E.obs = obstacle(ctx, V.obstacle, _v.set(ev.pos.x + 0.3, y0, ev.pos.z), 130);
    } else if (D.v === 'bridge') {
      const S = D.site, hw = (S.br.width || 20) / 2;
      for (let k = 0; k < 2; k++) { const w2 = ctx.actors.wreck(); w2.position.set(S.x + (k ? 2.5 : -2.5), S.y + 1, S.z - 8 - k * 7); w2.group.rotation.y = 0.4 + k; E.props.push({ isActor: true, car: w2 }); }
      const hang = ctx.actors.wreck(); hang.position.set(S.x + hw + 0.8, S.y + 0.2, S.z); hang.group.rotation.set(0, 1.57, 0.55); E.hang = hang; E.props.push({ isActor: true, car: hang });
      for (let i = 0; i < left; i++) place(i, (c) => c.position.set(S.x + hw - 0.6 + i * 0.3, S.y + 1.3, S.z + (i ? 2 : -1)));
    }
  },
  despawn(ev, ctx) {
    const E = ev.ent;
    E.unblast?.(); E.unblast = null;
    for (const c of E.vict || []) ctx.actors.release(c);
    if (E.wreck) ctx.actors.release(E.wreck);
    E.water = E.boat = E.islet = E.hang = null;
    if (E.obs?.alive) { E.obs.alive = false; ctx.scene.remove(E.obs.group); const i = ctx.enemies.list.indexOf(E.obs); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    for (const p of E.props || []) { if (p.isActor) ctx.actors.release(p.car); else ctx.scene.remove(p); }
    dropZone(ctx, E.zone); dropZone(ctx, E.czone);
    E.crates = null; E.czone = null; E.carryP = null;
    E.vict = []; E.props = []; E.zone = null; E.obs = null; E.wreck = null; E.carrying = null;
  },

  frame(ev, dt, ctx) {
    const E = ev.ent, D = ev.data, V = VARIANTS[D.v];
    E.t += dt; E.fx += dt;
    for (const c of E.vict) civTick(ctx, c, dt, ev.pos);
    if (E.fx > 0.12) {
      E.fx = 0;
      if ((V.fire && E.wreck) || (D.v === 'overturn')) { _v.copy(E.wreck ? E.wreck.position : ev.pos); _v.x += (Math.random() - 0.5) * 3; _v.z += (Math.random() - 0.5) * 3; ctx.fx.smoke(_v.clone(), new THREE.Vector3(0, 7, 0), 2.2, 0.38, 0.03); ctx.fx.burst?.(_v.clone().setY(_v.y + 0.5), 2, { speed: 6, color: new THREE.Color(1, 0.5, 0.15), size: 2.2, lifetime: 0.55, gravity: -4 }); }
      if (D.v === 'collapse' && !D.clear) { _v.set(D.door.x, ev.pos.y + 3, D.door.z); ctx.fx.smoke(_v.clone(), new THREE.Vector3(0, 2, 0), 1.6, 0.25, 0.04); }
    }
    if (E.water) E.water.scale.setScalar(Math.max(0.02, E.water.scale.x + (D.clear ? -dt * 0.18 : 0)));
    if (E.boat) { E.boat.position.y -= dt * 0.012; E.boat.rotation.z = 0.1 + Math.sin(E.t * 0.9) * 0.05; if (E.fx < 0.02) { _v.set(E.boat.position.x, E.boat.position.y + 2.4, E.boat.position.z); ctx.fx.smoke(_v.clone(), new THREE.Vector3(0, 6, 0), 2.2, 0.4, 0.03); ctx.fx.burst?.(_v.clone(), 2, { speed: 5, color: new THREE.Color(1, 0.5, 0.15), size: 2.2, lifetime: 0.5, gravity: -3 }); } }
    if (E.hang && !D.fell) { E.hang.group.rotation.z = 0.55 + Math.sin(E.t * 2) * 0.03 + Math.min(0.5, D.t / V.time * 0.5); }
    if (E.plat && D.v === 'gondola') E.plat.rotation.z = 0.32 + Math.sin(E.t * 1.3) * 0.04;
    if (E.crates) this._cargo(ev, dt, ctx);
    // pickup / delivery
    const victims = E.vict.filter((c) => !c.bystander);
    const done = carryTick(ctx, ev, victims, E.zone, dt, () => D.clear && !E.carryP);
    for (const c of done) { D.saved++; ev.stats.civSaved++; }
    if (done.length) ctx.mgr.setObj(ev, 'save', { progress: `${D.saved}/${D.n}` });
  },

  // loose crates creep towards the deck edge until the hero grabs them; past the edge they drop into the river
  _cargo(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, m = ctx.mgr;
    if (ev.state === 'active') for (const c of E.crates) {
      if (c.delivered || c.gone || c.held) continue;
      c.position.x += dt * 0.11; c.group.rotation.y += dt * 0.02;
      if (c.position.x > c.edge) {
        c.position.y -= dt * 9; c.group.rotation.z += dt * 1.2;
        if (c.position.y < c.baseY - 4) { c.gone = true; c.group.visible = false; D.fallen++; ctx.fx.explosion?.(c.position.clone().setY(c.baseY - 4.4), 0.8, false); m.ui.toast('CARGO LOST', 'A crate fell into the river.', 'rescue'); }
      }
    }
    const done = propTick(ctx, ev, E.crates, E.czone, dt);
    if (done.length) { D.secured += done.length; }
    m.setObj(ev, 'clear', { progress: `${D.secured}/${D.crates}` });
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, V = VARIANTS[D.v];
    if (ev.state === 'active') D.t += dt;
    // marker follows the step
    const crate = E.crates && !D.clear ? (E.carryP ? { x: E.czone.x, y: E.czone.y, z: E.czone.z } : E.crates.find((c) => !c.delivered && !c.gone)?.position) : null;
    const tgt = crate || (!D.found ? ev.pos : !D.clear ? (E.obs ? E.obs.position : ev.pos) : E.carrying ? { x: D.zone.x, y: ctx.world.groundHeight(D.zone.x, D.zone.z), z: D.zone.z } : (E.vict?.find((c) => !c.bystander && !c.delivered && !c.dead)?.position || ev.pos));
    if (ev.spawned) ev.mpos.set(tgt.x, tgt.y + 8, tgt.z);
    if (!ev.spawned) return;
    // 1. find the entrance (fly close to the door / the stranded point)
    const pl = ctx.player.position;
    if (!D.found && ev.state === 'active') {
      const near = Math.hypot(pl.x - ev.pos.x, pl.z - ev.pos.z) < 22;
      if (near) { D.found = true; m.setObj(ev, 'find', { done: true }); m.ui.toast('ENTRANCE FOUND', 'The way in is blocked.', 'rescue'); }
    } else if (D.found && !(D.found && ev.objectives.find((o) => o.id === 'find')?.done) && ev.state === 'active') {
      const near = Math.hypot(pl.x - ev.pos.x, pl.z - ev.pos.z) < 30 && (!D.anchor || Math.abs(pl.y - D.anchor.y) < 28);
      if (near) m.setObj(ev, 'find', { done: true });
    }
    // 2. obstacle
    if (!D.clear && E.obs && !E.obs.alive) {
      D.clear = true; m.setObj(ev, 'clear', { done: true });
      for (const c of E.vict) { c.group.visible = true; }
      ctx.mgr.ui.toast('PATH CLEAR', 'Carry the victims out.', 'rescue');
    }
    if (E.crates && !D.clear && D.secured + D.fallen >= D.crates) {
      D.clear = true; m.setObj(ev, 'clear', { done: true, progress: `${D.secured}/${D.crates}` });
      if (!D.fallen) m.setObj(ev, 'cargo', { done: true });
      m.ui.toast('CARGO HANDLED', 'Now free the drivers.', 'rescue');
    }
    // 3. danger clock: the victims are lost if the situation is not resolved in time
    const rem = D.limit - D.t;
    if (ev.state === 'active' && rem < 0 && D.saved + D.lost < D.n) {
      const left = D.n - D.saved - D.lost;
      D.lost += left; ev.stats.civLost += left;
      for (const c of E.vict) if (!c.delivered && !c.bystander) { c.dead = true; c.group.visible = false; }
      E.carrying = null;
    }
    if (E.crates && rem < 0) for (const c of E.crates) if (!c.delivered && !c.gone) { c.gone = true; c.group.visible = false; D.fallen++; if (E.carryP === c) E.carryP = null; }
    if (D.v === 'bridge' && E.hang && rem < 0 && !D.fell) { D.fell = true; ctx.fx.explosion(E.hang.position.clone(), 2, false); E.hang.group.visible = false; }
    m.setObj(ev, 'save', { progress: `${D.saved}/${D.n}` });
    if (ev.state === 'active' && D.clear && !D.found) D.found = true;
    if (D.saved + D.lost >= D.n) {
      m.setObj(ev, 'lives', { done: D.lost === 0 });
      if (D.blasts < 2) m.setObj(ev, 'struct', { done: true });
      if (D.t <= 120) m.setObj(ev, 'fast', { done: true });
      if (!D.anchor && !VARIANTS[D.v].water && !VARIANTS[D.v].deck) addAftermath(m, { kind: D.v === 'collapse' ? 'damage' : 'scorch', x: ev.pos.x, z: ev.pos.z, ttl: 600, r: 8 });
      comment(m, 'rescue', ev);
      if (D.saved === 0) m.fail(ev, 'nobody saved'); else m.complete(ev, D.lost ? 'partial' : 'saved');
    } else if (ev.state === 'active' && !E.crates) m.setObj(ev, V.obstacle && !D.clear ? 'clear' : 'save', { progress: V.obstacle && !D.clear ? '' : `${D.saved}/${D.n}` });
  },
});
void civTick;

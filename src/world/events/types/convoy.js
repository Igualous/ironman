// Armored truck with a hostage and an armed escort, driving a straight avenue.
// Disable it (hull below 40%) to free the hostage; blowing it up costs him.
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';

const LEN = 460, SPEED = 14;
const _o = new THREE.Vector3();

function nearestRoad(list, v) {
  let b = list[0]; for (const r of list) if (Math.abs(r.pos - v) < Math.abs(b.pos - v)) b = r; return b;
}
function place(ev, ctx) {
  const D = ev.data, a = D.ax === 'z', s = D.sgn;
  const x = a ? D.lane : D.start + s * D.d, z = a ? D.start + s * D.d : D.lane;
  _o.set(x, ctx.world.groundHeight(x, z), z);
  return { x, z, h: a ? (s > 0 ? Math.PI : 0) : (s > 0 ? Math.PI / 2 : -Math.PI / 2) };   // car model faces -z
}

export default registerType({
  id: 'convoy', name: 'ARMORED CONVOY', category: 'pursuit', scale: 'small',
  weight: 0.6, cooldown: 210, par: 55, radius: 130, difficulty: 1, minCompleted: 1,
  regions: { financial: 1.6, commercial: 1.3, industrial: 1.1, tech: 0.8, residential: 0.5, tower: 0.5, leisure: 0.5, suburb: 0.4 },
  time: (h) => (h >= 8 && h < 22 ? 1.2 : 0.6),
  rewards: { credits: 140, components: 2, cosmetic: 'convoy_stripe', database: 'convoy_manifest' },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 400, 950, (n) => Math.abs(n.x) < 1200 && n.z > -800 && n.z < 1300, 40),

  create(ev, ctx) {
    const L = ctx.world.layout, ax = Math.random() < 0.5 ? 'z' : 'x';
    const r = nearestRoad(ax === 'z' ? L.ns : L.ew, ax === 'z' ? ev.pos.x : ev.pos.z);
    const c0 = ax === 'z' ? ev.pos.z : ev.pos.x;
    const sgn = c0 > (ax === 'z' ? 400 : 0) ? -1 : 1;
    ev.data = { ax, sgn, lane: r.pos + 4, start: c0, d: 0, mode: 'run', hostage: true };
    ev.desc = 'A bank truck is being driven off with a hostage and an armed escort. Disable it before it clears the district.';
    ev.objectives = [
      { id: 'stop', text: 'Disable the truck (do not destroy it)', progress: '' },
      { id: 'escort', text: 'Take out the escort', optional: true, progress: '0/3' },
    ];
    const p = place(ev, ctx); ev.pos.set(p.x, _o.y, p.z); ev.mpos.set(p.x, _o.y + 12, p.z);
  },
  restore(ev) { ev.data.mode = ev.data.mode === 'ended' ? 'ended' : 'run'; },

  spawn(ev, ctx) {
    const A = ctx.actors;
    const car = A.car(); car.group.scale.set(1.35, 1.35, 1.5); car.maxHealth = car.health = 520; car.label = 'ARMORED TRUCK';
    car.onHit = () => {
      if (car.alive && car.health < car.maxHealth * 0.4 && ev.data.mode === 'run') {
        ev.data.mode = 'disabled'; car.speed = 0;
        ctx.fx.smoke(car.position.clone(), new THREE.Vector3(0, 4, 0), 3, 0.5, 0.05);
        ctx.hud.jarvis('Truck is crippled. Hostage is alive, sir.');
      }
    };
    ev.ent.car = car;
    ev.ent.guards = [0, 1, 2].map((i) => { const t = A.thug({ look: 'security' }); t.label = 'ESCORT'; return t; });
    ev.ent.hostage = A.civilian();
    this.sync(ev, ctx);
  },
  despawn(ev, ctx) {
    const A = ctx.actors;
    if (ev.ent.car) { ev.ent.car.onHit = null; ev.ent.car.group.scale.set(1, 1, 1); A.release(ev.ent.car); }
    for (const t of ev.ent.guards || []) A.release(t);
    if (ev.ent.hostage) A.release(ev.ent.hostage);
    ev.ent.car = null; ev.ent.guards = []; ev.ent.hostage = null;
  },
  sync(ev, ctx) {
    const car = ev.ent.car, p = place(ev, ctx);
    car.position.set(p.x, _o.y + 1.4, p.z); car.group.rotation.y = p.h; car.heading = p.h;
    ev.pos.set(p.x, _o.y, p.z); ev.mpos.set(p.x, _o.y + 12, p.z);
    const fx = -Math.sin(p.h), fz = -Math.cos(p.h);
    ev.ent.guards.forEach((t, i) => {
      if (!t.alive) return;
      const off = [-6, -9, -12][i], side = i === 1 ? 3.5 : -3.5;
      t.position.set(p.x + fx * off - fz * side, _o.y + 1.1, p.z + fz * off + fx * side);
    });
    if (ev.data.hostage && ev.ent.hostage) ev.ent.hostage.position.set(p.x, _o.y + 2.2, p.z);
  },
  advance(ev, dt, ctx) {
    const D = ev.data;
    if (D.mode !== 'run') return;
    D.d += SPEED * dt;
  },
  frame(ev, dt, ctx) {
    const car = ev.ent.car; if (!car) return;
    if (car.alive) { this.advance(ev, dt, ctx); this.sync(ev, ctx); } else ev.pos.copy(car.position);
    const act = ev.state === 'active';
    for (const t of ev.ent.guards) if (t.alive) {
      const keep = t.position.y; ctx.actors.thugAI(t, dt, ctx.player, act, 100); t.position.y = keep;
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data;
    if (D.mode === 'ended') return;
    if (!ev.spawned) { this.advance(ev, dt, ctx); const p = place(ev, ctx); ev.pos.set(p.x, _o.y, p.z); ev.mpos.set(p.x, _o.y + 12, p.z); }
    else {
      const left = ev.ent.guards.filter((t) => t.alive).length;
      if (ev.objectives[1].progress !== `${3 - left}/3`) m.setObj(ev, 'escort', { progress: `${3 - left}/3`, done: left === 0 });
      const car = ev.ent.car;
      if (!car.alive) { D.mode = 'ended'; D.hostage = false; ev.stats.civLost = 1; ev.stats.collateral += 1; m.complete(ev, 'truck destroyed'); return; }
      if (D.mode === 'disabled') {
        D.mode = 'ended'; ev.stats.civSaved = 1; D.hostage = false;
        if (ev.ent.hostage) ctx.actors.release(ev.ent.hostage), ev.ent.hostage = null;
        m.complete(ev, 'disabled'); return;
      }
    }
    if (D.d >= LEN) { D.mode = 'ended'; ev.stats.civLost = 1; m.fail(ev, 'escaped'); }
    else m.setObj(ev, 'stop', { progress: `${Math.round(LEN - D.d)} m to the district line` });
  },
  onFail(ev, r, ctx) { ctx.hud.jarvis('The truck cleared the district. Hostage unaccounted for.'); },
});

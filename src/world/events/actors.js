// ---------------------------------------------------------------------------
// Event actors: armored mercenaries, civilians and getaway cars. Pooled
// (acquire/release, never created per spawn once warm), built from shared
// geometry/materials, and registered in enemies.list so every weapon, melee
// strike and blast already knows how to hit them.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { perk } from './perks.js';
import { findOpenGround, spotOk } from './crime/ground.js';
import { makeRig, dressRig, lookOf } from './crime/npcModel.js';
import { initAnim, animateActor } from './crime/npcAnim.js';

const G = {
  torso: new THREE.BoxGeometry(0.95, 1.05, 0.6),
  legs: new THREE.BoxGeometry(0.75, 0.9, 0.45),
  head: new THREE.SphereGeometry(0.3, 8, 6),
  visor: new THREE.BoxGeometry(0.4, 0.1, 0.1),
  gun: new THREE.BoxGeometry(0.14, 0.14, 0.9),
  body: new THREE.BoxGeometry(2.1, 0.8, 4.6),
  cabin: new THREE.BoxGeometry(1.8, 0.7, 2.3),
  wheel: new THREE.CylinderGeometry(0.42, 0.42, 0.3, 10),
  light: new THREE.BoxGeometry(0.5, 0.2, 0.1),
  arm: new THREE.BoxGeometry(0.22, 0.85, 0.22).translate(0, -0.35, 0),
  phone: new THREE.BoxGeometry(0.16, 0.26, 0.04),
};
G.wheel.rotateZ(Math.PI / 2);
const M = {
  thug: new THREE.MeshStandardMaterial({ color: 0x3a3f4a, metalness: 0.6, roughness: 0.5 }),
  leader: new THREE.MeshStandardMaterial({ color: 0x5a2630, metalness: 0.6, roughness: 0.45 }),
  visor: new THREE.MeshBasicMaterial({ color: 0xff5a3c }),
  civA: new THREE.MeshStandardMaterial({ color: 0x3b6fa8, roughness: 0.9 }),
  civB: new THREE.MeshStandardMaterial({ color: 0xc9a23e, roughness: 0.9 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xd7a883, roughness: 0.9 }),
  car: new THREE.MeshStandardMaterial({ color: 0x1d1f26, metalness: 0.7, roughness: 0.35 }),
  carGlass: new THREE.MeshStandardMaterial({ color: 0x0a1018, metalness: 0.9, roughness: 0.1 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x08090b, roughness: 0.9 }),
  siren: new THREE.MeshBasicMaterial({ color: 0xff3b2a }),
  wreck: new THREE.MeshStandardMaterial({ color: 0x14100e, metalness: 0.4, roughness: 0.9 }),
  phone: new THREE.MeshBasicMaterial({ color: 0x9fe8ff }),
};
const CIV_MATS = [0x3b6fa8, 0xc9a23e, 0x8a4a5e, 0x4a8a62, 0xd8d2c4, 0x6a5aa8].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 }));
// vehicle variants used by pursuits: same pooled mesh, different proportions/hardness
const CAR_KINDS = {
  sedan: { hp: 360, sx: 1, sy: 1, sz: 1, radius: 3.4 },
  crew: { hp: 420, sx: 1.05, sy: 1, sz: 1.05, radius: 3.5 },
  truck: { hp: 760, sx: 1.25, sy: 1.7, sz: 1.75, radius: 5.6, mat: new THREE.MeshStandardMaterial({ color: 0x6b6f77, metalness: 0.5, roughness: 0.6 }) },
  moto: { hp: 110, sx: 0.4, sy: 0.9, sz: 0.5, radius: 1.9, mat: new THREE.MeshStandardMaterial({ color: 0x8a1d2a, metalness: 0.6, roughness: 0.4 }) },
  boat: { hp: 320, sx: 1.15, sy: 0.9, sz: 1.7, radius: 5.5, mat: new THREE.MeshStandardMaterial({ color: 0xc9ced6, metalness: 0.4, roughness: 0.5 }) },
  military: { hp: 980, sx: 1.2, sy: 1.25, sz: 1.5, radius: 5, mat: new THREE.MeshStandardMaterial({ color: 0x3f4a3c, metalness: 0.6, roughness: 0.55 }) },
  // wanted-system vehicles (src/world/wanted/ground.js): `x` = extras shown (stripe / light bar / turret), `lights` hides the stock roof lights
  police: { hp: 300, sx: 1.02, sy: 1, sz: 1.05, radius: 3.5, x: ['stripe', 'bar'], mat: new THREE.MeshStandardMaterial({ color: 0xe4e8ee, metalness: 0.5, roughness: 0.4 }) },
  swatVan: { hp: 620, sx: 1.2, sy: 1.5, sz: 1.5, radius: 4.8, x: ['bar'], mat: new THREE.MeshStandardMaterial({ color: 0x1e2229, metalness: 0.6, roughness: 0.45 }) },
  shieldSuv: { hp: 520, sx: 1.12, sy: 1.25, sz: 1.2, radius: 4.2, x: ['bar'], mat: new THREE.MeshStandardMaterial({ color: 0x0a0b0e, metalness: 0.8, roughness: 0.25 }) },
  milTruck: { hp: 820, sx: 1.25, sy: 1.7, sz: 1.75, radius: 5.6, mat: new THREE.MeshStandardMaterial({ color: 0x505a3e, metalness: 0.4, roughness: 0.65 }) },
  armored: { hp: 1700, sx: 1.35, sy: 1.5, sz: 1.7, radius: 5.8, x: ['turret'], mat: new THREE.MeshStandardMaterial({ color: 0x3a4332, metalness: 0.6, roughness: 0.5 }) },
};
// shared flashing light-bar materials (colour toggled by the wanted system; harmless when nothing flashes them)
export const BAR = { red: new THREE.MeshBasicMaterial({ color: 0x551111 }), blue: new THREE.MeshBasicMaterial({ color: 0x111155 }) };
const STRIPE_M = new THREE.MeshStandardMaterial({ color: 0x131c33, roughness: 0.6 });
const TURRET_M = new THREE.MeshStandardMaterial({ color: 0x23281f, metalness: 0.7, roughness: 0.4 });
M.tints = {};
const mesh = (g, m, x, y, z) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); return o; };

const _d = new THREE.Vector3();
const _o = new THREE.Vector3();

export class Actors {
  constructor(scene, enemies, world, fx) {
    this.scene = scene; this.enemies = enemies; this.world = world; this.fx = fx;
    this.free = { thug: [], civ: [], car: [] };
    this.all = new Set();
    this.fresh = [];
  }

  // project freshly acquired ground actors out of buildings / water / roofs / each other (called after every spawn pass)
  sanitize() {
    const f = this.fresh; this.fresh = [];
    for (const a of f) this.fix(a, true);
  }
  // safety net at ~4 Hz: anything that wandered / was driven into a building is projected out again
  sweep() {
    for (const a of this.all) if (a.group.visible) this.fix(a, false);
    // gentle de-stacking: two walkers on the very same spot (door exits, scripted placement) are nudged apart
    const L = [];
    for (const a of this.all) if (a.group.visible && !a.inside && a.pool !== 'car' && a.mode !== 'carried' && !(a.pool === 'thug' && !a.alive) && a.position.y < this.world.groundHeight(a.position.x, a.position.z) + 4) L.push(a);
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const a = L[i], b = L[j], dx = b.position.x - a.position.x, dz = b.position.z - a.position.z;
      if (dx * dx + dz * dz > 0.25 || Math.abs(a.position.y - b.position.y) > 1) continue;
      const ang = Math.random() * 6.283, nx = b.position.x + Math.cos(ang) * 0.9, nz = b.position.z + Math.sin(ang) * 0.9;
      if (spotOk(this.world, nx, nz, 0.6, { reach: false })) b.position.set(nx, this.world.groundHeight(nx, nz) + (b.position.y - this.world.groundHeight(b.position.x, b.position.z)), nz);
    }
  }
  fix(a, full = false) {
    if (!a || !a.group.visible || a.inside || (a.pool === 'thug' && !a.alive)) return;
    const p = a.position, g = this.world.groundHeight(p.x, p.z);
    if (p.y > g + 4) return;                                      // elevated (gondola, bridge deck, boat, rooftop event) - not ground spawns
    const car = a.pool === 'car', r = car ? 2.6 : 1.1;
    let avoid = null;
    if (full && !car) {
      avoid = [];
      for (const b of this.all) { if (b === a || b.pool === 'car' || !b.group.visible || b.inside) continue; const dx = b.position.x - p.x, dz = b.position.z - p.z; if (dx * dx + dz * dz < 900) avoid.push({ x: b.position.x, z: b.position.z, r: 0.75 }); }
    }
    const o = findOpenGround(this.world, p.x, p.z, r, 70, false, full ? { avoid, reach: !car } : { reach: false });
    const dy = Math.max(1.0, p.y - g);                            // below the terrain -> back on top of it
    if (o.moved > 0 || p.y < g - 0.5) { p.set(o.x, this.world.groundHeight(o.x, o.z) + dy, o.z); if (o.moved > 0) a.relocated = (a.relocated || 0) + 1; }
  }

  // ---- mercenary / criminal (hittable) -----------------------------------------
  // `look`: common | robber | merc | gang | security | tech | armored | specialist (default: by tint / leader / random)
  thug({ leader = false, tint = null, look = null, n = null } = {}) {
    let a = this.free.thug.pop();
    if (!a) {
      const rig = makeRig(), g = new THREE.Group();
      g.add(rig.root);
      this.scene.add(g);
      a = {
        kind: 'merc', label: 'ARMED MERC', group: g, body: rig.body, rig, alive: false, health: 0, maxHealth: 0, radius: 1.6,
        position: g.position, knockV: new THREE.Vector3(), stun: 0, shotT: 1, home: new THREE.Vector3(), pool: 'thug',
        takeDamage: (amt, hit) => this.enemies._damage(a, amt, hit),
        knock: (dir, power) => { a.knockV.addScaledVector(dir, 4 + power * 10); a.stun = Math.max(a.stun, 0.3 + power * 0.4); },
        onDeath: () => { a.an.death = 0; },                       // the defeat animation plays out, then npcAnim hides the body
      };
      this.all.add(a);
    }
    if (tint != null && typeof tint === 'object') tint = tint.getHex?.() ?? null;
    a.leader = leader;
    a.label = leader ? 'GANG LEADER' : 'ARMED MERC';
    a.group.scale.setScalar(leader ? 1.25 : 1);
    dressRig(a.rig, lookOf('thug', look, { tint, leader, n }));
    a.maxHealth = a.health = (leader ? 220 : 70) * perk('mercHp');
    a.alive = true; a.stun = 0; a.shotT = 1 + Math.random() * 2; a.knockV.set(0, 0, 0);
    a.bhv = 'fight'; a.hostage = null; a.arrested = false; a.escaped = false; a.inside = false; a.tB = 0; a.dest = null; a.onHit = null;
    a.group.rotation.set(0, 0, 0);
    a.group.visible = true;
    initAnim(a);
    this.enemies.list.push(a);
    this.fresh.push(a);
    return a;
  }

  // per-frame animation of every visible NPC (cheap: far ones are frozen / simplified)
  animate(dt, ctx) {
    const p = ctx.player.position;
    for (const a of this.all) {
      if (a.pool === 'car' || !a.group.visible) continue;
      const dx = a.position.x - p.x, dy = a.position.y - p.y, dz = a.position.z - p.z, d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 150 * 150 && a.pool === 'thug' && !a.alive && !a.arrested) { a.group.visible = false; continue; }
      animateActor(a, dt, ctx, d2);
    }
  }

  // ---- civilian (not a target) -----------------------------------------------
  // `style`: any | worker | office | shop | tech | victim  (drives clothes: hi-vis + hard hat, suits, aprons, lab coats ...)
  civilian({ style = 'any', n = null } = {}) {
    let c = this.free.civ.pop();
    if (!c) {
      const rig = makeRig(), g = new THREE.Group();
      g.add(rig.root);
      this.scene.add(g);
      c = { group: g, position: g.position, vel: new THREE.Vector3(), pool: 'civ', state: 'idle', rig, arms: rig.arms.map((x) => x.sh), phone: rig.phone, mode: 'idle', t: 0, base: 1 };
      this.all.add(c);
    }
    dressRig(c.rig, lookOf('civ', style, { n }));
    c.state = 'idle'; c.mode = 'idle'; c.t = 0; c.vel.set(0, 0, 0); c.group.visible = true; c.group.rotation.set(0, Math.random() * 6.28, 0);
    c.group.scale.setScalar(1); c.phone.visible = false; c.hostOf = null;
    initAnim(c);
    this.fresh.push(c);
    c.bystander = false; c.delivered = false; c.dead = false; c.isHostage = false; c.hold = 0; c.spooked = false; c.from = null; c.dest = null; c.fear = 0;
    return c;
  }

  // ---- getaway car (hittable) -------------------------------------------------
  car(kind = 'sedan') {
    let a = this.free.car.pop();
    if (!a) {
      const g = new THREE.Group();
      g.add(mesh(G.body, M.car, 0, 0, 0), mesh(G.cabin, M.carGlass, 0, 0.7, 0.2),
        mesh(G.light, M.siren, -0.5, 1.1, 0.2), mesh(G.light, M.siren, 0.5, 1.1, 0.2));
      for (const [x, z] of [[-1.05, -1.5], [1.05, -1.5], [-1.05, 1.5], [1.05, 1.5]]) g.add(mesh(G.wheel, M.tire, x, -0.35, z));
      // optional extras (children 8..12), shown per kind: door stripe, light bar halves, roof turret
      const ex = {
        stripe: mesh(new THREE.BoxGeometry(2.14, 0.22, 3.2), STRIPE_M, 0, 0.12, 0),
        barR: mesh(new THREE.BoxGeometry(0.7, 0.16, 0.34), BAR.red, -0.4, 1.12, 0.1),
        barB: mesh(new THREE.BoxGeometry(0.7, 0.16, 0.34), BAR.blue, 0.4, 1.12, 0.1),
        turret: new THREE.Group(),
      };
      ex.turret.add(mesh(new THREE.BoxGeometry(0.7, 0.35, 0.7), TURRET_M, 0, 0.9, -0.1), mesh(new THREE.BoxGeometry(0.16, 0.16, 1.5), TURRET_M, 0, 0.95, -0.9));
      for (const k in ex) { ex[k].visible = false; g.add(ex[k]); }
      this.scene.add(g);
      a = {
        kind: 'vehicle', label: 'GETAWAY CAR', group: g, alive: false, health: 0, maxHealth: 0, radius: 3.4,
        position: g.position, heading: 0, speed: 0, pool: 'car', disabled: false, wreck: false,
        takeDamage: (amt, hit) => this.enemies._damage(a, amt, hit), ex,
        onDeath: () => { a.wreck = true; a.group.children.forEach((c, i) => { if (i === 0) c.material = M.wreck; }); a.ex.stripe.visible = a.ex.barR.visible = a.ex.barB.visible = false; a.ex.turret.visible = false; },
      };
      this.all.add(a);
    }
    const K = CAR_KINDS[kind] || CAR_KINDS.sedan;
    a.kind2 = kind; a.maxHealth = a.health = K.hp; a.alive = true; a.disabled = false; a.wreck = false; a.speed = 0; a.radius = K.radius;
    a.group.scale.set(K.sx, K.sy, K.sz); a.group.rotation.set(0, 0, 0); a.onHit = null; a.parts = null;
    a.group.children[0].material = K.mat || M.car;
    a.group.children[1].material = M.carGlass;
    const xs = K.x || [];
    a.ex.stripe.visible = xs.includes('stripe'); a.ex.barR.visible = a.ex.barB.visible = xs.includes('bar'); a.ex.turret.visible = xs.includes('turret');
    a.group.children[2].visible = a.group.children[3].visible = !xs.includes('bar');
    a.group.rotation.set(0, 0, 0);
    a.group.visible = true;
    this.enemies.list.push(a);
    this.fresh.push(a);
    return a;
  }

  // burnt-out hull: same mesh as the car but inert (not a target)
  wreck() {
    const a = this.car();
    a.alive = false; a.wreck = true;
    const i = this.enemies.list.indexOf(a);
    if (i >= 0) this.enemies.list.splice(i, 1);
    a.group.children[0].material = M.wreck;
    a.group.children[1].material = M.wreck;
    return a;
  }

  release(a) {
    if (!a || !this.all.has(a) || this.free[a.pool].includes(a)) return;
    const i = this.enemies.list.indexOf(a);
    if (i >= 0) this.enemies.list.splice(i, 1);
    a.alive = false;
    a.group.visible = false;
    this.free[a.pool].push(a);
  }

  // feet-level placement on the ground (or at an explicit y)
  place(a, x, z, y = null, lift = 1.1) {
    const gy = y ?? this.world.groundHeight(x, z);
    a.position.set(x, gy + lift, z);
    this.fix(a, true);
  }

  // ---- mercenary behaviour: face the player, suppress him, get shoved ---------
  thugAI(a, dt, player, aggressive, range = 120) {
    if (a.knockV.lengthSq() > 0.01) {
      a.position.addScaledVector(a.knockV, dt);
      a.knockV.multiplyScalar(Math.max(0, 1 - dt * 5));
      const gy = this.world.groundHeight(a.position.x, a.position.z) + 1.1;
      if (a.position.y < gy) a.position.y = gy;
    }
    if (a.stun > 0) { a.stun -= dt; return; }
    _d.copy(player.position).sub(a.position);
    const dist = _d.length();
    a.group.rotation.y = Math.atan2(-_d.x, -_d.z);
    if (!aggressive || dist > range || player.dead) return;
    a.shotT -= dt;
    if (a.shotT <= 0) {
      a.shotT = (a.leader ? 1.3 : 2.1) + Math.random() * 1.2;
      _d.x += (Math.random() - 0.5) * dist * 0.12; _d.y += (Math.random() - 0.5) * dist * 0.08; _d.z += (Math.random() - 0.5) * dist * 0.12;
      _d.normalize();
      _o.copy(a.position).addScaledVector(_d, 1.2);
      this.enemies.fireShot(_o, _d, 85, a.leader ? 9 : 6);
    }
  }
}

// ---------------------------------------------------------------------------
// Events born from the new geography: the river and the parks.
//   riverboat  a criminal boat weaving down the river; stop it from the air
//   parkattack hostile drones strafe a public event in a park; shoot them down
//              before people get hurt
// (River rescues, bridge crashes and flooded areas are `trapped` variants.)
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { civSet, civTick, scareCrowd } from '../crime/civ.js';
import { crewTick, setBhv, neutral } from '../crime/crew.js';
import { addAftermath, comment } from '../crime/aftermath.js';

const _v = new THREE.Vector3(), _f = new THREE.Vector3();
const rnd = (a, b) => a + Math.random() * (b - a);
const WY = -4.5;

function riverRow(ctx, x0) {                  // z of the river centre line at x (scan for water)
  const w = ctx.world;
  for (let k = 0; k < 30; k++) {
    const x = x0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 37;
    let a = null, b = null;
    for (let z = -1440; z < -1200; z += 5) { if (w.isWater?.(x, z)) { if (a == null) a = z; b = z; } else if (a != null) break; }
    if (a != null && b - a > 40) return { x, z: (a + b) / 2, half: (b - a) / 2 };
  }
  return null;
}

registerType({
  id: 'riverboat', name: 'BOAT PURSUIT', category: 'pursuit', scale: 'small',
  weight: 0.5, cooldown: 200, par: 60, radius: 170, difficulty: 1, maxConcurrent: 1,
  regions: { leisure: 1.6, financial: 1, commercial: 1, residential: 0.7, tech: 0.8, industrial: 0.8, suburb: 0.5, tower: 0.6 },
  rewards: { credits: 120, components: 2, cosmetic: 'patrol_decal', database: 'river_patrol_log' },
  pickLocation(ctx, p) { const r = riverRow(ctx, p.x + (Math.random() - 0.5) * 900); return r ? new THREE.Vector3(r.x, WY, r.z) : null; },

  create(ev, ctx) {
    const r = riverRow(ctx, ev.pos.x) || { x: ev.pos.x, z: ev.pos.z, half: 30 };
    const dir = ev.pos.x > 0 ? -1 : 1;
    ev.desc = 'Criminals are escaping by boat down the river. Cripple the hull or cut them off.';
    ev.data = { z: r.z, half: r.half, x: ev.pos.x, dir, v: 0, mode: 'run', n: 3 + (ev.difficulty > 2 ? 1 : 0), ph: Math.random() * 6, doneT: 0, hull: 1 };
    ev.pos.set(ev.data.x, WY, ev.data.z);
    ev.objectives = [{ id: 'stop', text: 'Stop the boat', progress: '' }, { id: 'crew', text: 'Arrest or neutralize the crew', progress: `0/${ev.data.n}` }, { id: 'fast', text: 'Stop it within 60 s of engaging', optional: true }];
  },
  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent, A = ctx.actors;
    E.occ = []; E.t = 0; E.shot = 2;
    if (D.mode === 'ended') return;
    const b = A.car('boat'); b.label = 'CRIMINAL BOAT'; E.boat = b; b.onHit = () => { D.hull = b.health / b.maxHealth; if (D.hull < 0.4 && D.mode === 'run') { D.mode = 'disabled'; ctx.mgr.ui.toast('BOAT DISABLED', 'The crew is giving up.', 'pursuit'); } };
    this._place(ev, ctx);
    for (let i = 0; i < (D.mode === 'run' ? 0 : 0); i++);
  },
  despawn(ev, ctx) { const E = ev.ent; if (E.boat) { E.boat.onHit = null; ctx.actors.release(E.boat); } for (const t of E.occ || []) ctx.actors.release(t); E.boat = null; E.occ = []; },
  _place(ev, ctx) {
    const D = ev.data, b = ev.ent.boat; if (!b) return;
    const zz = D.z + Math.sin(D.x * 0.012 + D.ph) * D.half * 0.55;
    b.position.set(D.x, WY + 0.5, zz); const hz = Math.cos(D.x * 0.012 + D.ph) * D.half * 0.55 * 0.012 * D.dir;
    b.group.rotation.y = Math.atan2(-D.dir, -hz) ; b.heading = b.group.rotation.y; b.group.rotation.z = Math.sin(performance.now() * 0.004) * 0.04;
    ev.pos.set(b.position.x, WY, b.position.z); ev.mpos.set(b.position.x, 10, b.position.z);
  },
  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, b = E.boat, pl = ctx.player.position;
    if (!b) return;
    E.t += dt;
    if (D.mode === 'dismount') { for (const t of E.occ) crewTick(ctx, t, dt, { range: 80 }); return; }
    if (!b.alive) return;
    const target = D.mode === 'run' ? (ev.state === 'active' ? 17 : 12) : 0;
    D.v += (target - D.v) * Math.min(1, dt * (target ? 1 : 1.6));
    D.x += D.dir * D.v * dt;
    this._place(ev, ctx);
    if (D.v > 4 && Math.random() < dt * 8) ctx.fx.smoke(_v.set(b.position.x - D.dir * 6, WY + 0.8, b.position.z), new THREE.Vector3(0, 1, 0), 0.9, 0.22);
    if (ev.state === 'active' && D.mode === 'run' && !ctx.player.dead) {
      E.shot -= dt; const dist = b.position.distanceTo(pl);
      if (E.shot <= 0 && dist < 90) { E.shot = rnd(1.8, 3); _f.copy(pl).sub(b.position).normalize(); ctx.enemies.fireShot(_v.copy(b.position).setY(b.position.y + 2).addScaledVector(_f, 3), _f, 90, 5); }
    }
  },
  logic(ev, dt, ctx) {
    const D = ev.data, m = ctx.mgr, E = ev.ent;
    if (!ev.spawned) { if (D.mode === 'run') { D.x += D.dir * 12 * dt; ev.pos.set(D.x, WY, D.z); ev.mpos.set(D.x, 10, D.z); } }
    if (D.mode === 'run' && Math.abs(D.x) > 1480) { D.mode = 'ended'; m.fail(ev, 'the boat got away'); return; }
    if (!ev.spawned || !E.boat) return;
    if (!E.boat.alive && D.mode !== 'dismount' && D.mode !== 'ended') { D.mode = 'ended'; ev.stats.collateral += 1; ctx.fx.explosion(E.boat.position.clone(), 2.2, false); m.complete(ev, 'destroy'); return; }
    if (D.mode === 'disabled' && D.v < 0.6) {
      D.mode = 'dismount'; m.setObj(ev, 'stop', { done: true });
      if (m.time - (ev.tAct ?? m.time) <= 60) m.setObj(ev, 'fast', { done: true });
      for (let i = 0; i < D.n; i++) { const t = ctx.actors.thug({ leader: i === 0, look: i === 0 ? 'armored' : 'common' }); t.position.set(E.boat.position.x + (i - 1) * 1.6, WY + 2.2, E.boat.position.z + (i % 2 ? 1 : -1)); setBhv(t, Math.random() < 0.7 ? 'surrender' : 'fight'); E.occ.push(t); }
    }
    if (D.mode === 'dismount') {
      const left = E.occ.filter((t) => !neutral(t)).length; m.setObj(ev, 'crew', { progress: `${E.occ.length - left}/${E.occ.length}` });
      if (left === 0) { D.mode = 'ended'; comment(m, 'pursuit', ev); m.complete(ev, 'disable'); }
    } else if (ev.state === 'active') m.setObj(ev, 'stop', { progress: `${Math.max(0, Math.round((1480 - Math.abs(D.x)) / 17))}s` });
  },
});

// ------------------------------------------------------------------ park attack
registerType({
  id: 'parkattack', name: 'PARK ATTACK', category: 'villain', scale: 'small',
  weight: 0.7, cooldown: 130, par: 70, radius: 110, difficulty: 1, maxConcurrent: 1,
  regions: { leisure: 2, residential: 0.8, tech: 0.8, suburb: 0.8, commercial: 0.4, financial: 0.2, industrial: 0.1, tower: 0.1 },
  time: (h) => (h >= 10 && h < 20 ? 1.3 : 0.6),
  rewards: { credits: 105, components: 2, database: 'public_event_attack_report' },
  pickLocation(ctx, p) {
    const bl = (ctx.world.layout.blocks || []).filter((b) => b.zone === 'park' && Math.abs(b.cx) < 1500 && b.cz > -1000 && b.cz < 1850);
    for (let k = 0; k < 20 && bl.length; k++) { const b = bl[(Math.random() * bl.length) | 0], d = Math.hypot(b.cx - p.x, b.cz - p.z); if (d > 330 && d < 1150) return new THREE.Vector3(b.cx, ctx.world.groundHeight(b.cx, b.cz), b.cz); }
    return null;
  },
  create(ev, ctx) {
    const n = 3 + (ev.difficulty > 2 ? 1 : 0);
    ev.desc = 'Hostile drones are strafing a public event in the park. Shoot them down before anyone is hurt.';
    ev.data = { n, down: 0, crowd: 8, lost: 0, t: 0, hit: 0 };
    ev.objectives = [{ id: 'drones', text: 'Shoot down the drones', progress: `0/${n}` }, { id: 'safe', text: 'Nobody gets hurt', optional: true }, { id: 'fast', text: 'Clear the sky within 50 s of engaging', optional: true }];
  },
  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent;
    E.dr = []; E.civ = []; E.props = []; E.t = 0; E.shot = 4;
    const stage = new THREE.Mesh(new THREE.BoxGeometry(9, 1.2, 5), new THREE.MeshStandardMaterial({ color: 0x3a3f4d })), banner = new THREE.Mesh(new THREE.BoxGeometry(9, 2.2, 0.3), new THREE.MeshStandardMaterial({ color: 0xc43a5a, emissive: 0x401020, emissiveIntensity: 0.6 }));
    stage.position.set(ev.pos.x, ev.pos.y + 0.6, ev.pos.z); banner.position.set(ev.pos.x, ev.pos.y + 4.6, ev.pos.z - 2.4); ctx.scene.add(stage, banner); E.props.push(stage, banner);
    for (let i = 0; i < D.crowd - D.lost; i++) { const c = ctx.actors.civilian(), a = rnd(0, 6.28), r = rnd(7, 20), x = ev.pos.x + Math.cos(a) * r, z = ev.pos.z + Math.sin(a) * r; c.position.set(x, ctx.world.groundHeight(x, z) + 1, z); c.home = c.position.clone(); civSet(c, i % 3 === 0 ? 'photo' : 'watch'); E.civ.push(c); }
    for (let i = 0; i < D.n - D.down; i++) { const d = ctx.enemies.spawnDrone(new THREE.Vector3(ev.pos.x + rnd(-30, 30), ev.pos.y + 28 + i * 4, ev.pos.z + rnd(-30, 30))); d.label = 'HOSTILE DRONE'; E.dr.push(d); }
  },
  despawn(ev, ctx) {
    const E = ev.ent;
    for (const c of E.civ || []) ctx.actors.release(c);
    for (const d of E.dr || []) if (d.alive) { d.alive = false; ctx.scene.remove(d.group); const i = ctx.enemies.list.indexOf(d); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    for (const p of E.props || []) ctx.scene.remove(p);
    E.civ = []; E.dr = []; E.props = [];
  },
  frame(ev, dt, ctx) {
    const E = ev.ent, D = ev.data;
    for (const c of E.civ) civTick(ctx, c, dt, ev.pos);
    if (ev.state !== 'active') return;
    if (!D.panic) { D.panic = true; scareCrowd(ctx, ev.pos, 80); for (const c of E.civ) civSet(c, Math.random() < 0.6 ? 'flee' : 'hide', { from: ev.pos.clone(), dest: ev.pos.clone().add(new THREE.Vector3(rnd(-12, 12), 0, rnd(-12, 12))) }); }
    // strafing runs: sparks on the crowd; every few runs a person is hurt while drones are alive
    E.shot -= dt;
    const alive = E.dr.filter((d) => d.alive);
    if (E.shot <= 0 && alive.length) {
      E.shot = rnd(3, 5); const d = alive[(Math.random() * alive.length) | 0], c = E.civ.find((x) => !x.dead && x.mode !== 'idle');
      if (c) { ctx.fx.sparks(c.position.clone().setY(c.position.y + 0.5)); ctx.enemies.fireShot(d.position, _f.copy(c.position).sub(d.position).normalize(), 120, 4); D.hit++; if (D.hit % 3 === 0) { c.dead = true; c.group.visible = false; D.lost++; ev.stats.civLost++; ctx.mgr.ui.toast('A CIVILIAN WAS HIT', 'Take the drones out faster.', 'villain'); } }
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (ev.state === 'active') D.t += dt;
    if (!ev.spawned) return;
    const down = D.n - E.dr.filter((d) => d.alive).length;
    D.down = down; m.setObj(ev, 'drones', { progress: `${down}/${D.n}` });
    if (down >= D.n) {
      if (!D.lost) m.setObj(ev, 'safe', { done: true });
      if (D.t <= 50) m.setObj(ev, 'fast', { done: true });
      for (const c of E.civ) if (!c.dead) civSet(c, 'cheer');
      comment(m, 'rescue', ev);
      m.complete(ev, D.lost ? 'partial' : 'clean');
    }
  },
});

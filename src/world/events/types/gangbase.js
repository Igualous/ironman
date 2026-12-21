// ---------------------------------------------------------------------------
// Explorable criminal bases, one per organisation, each with its own layout:
//   compound  (Rust Vipers)       fenced yard, watch-tower turrets, weapon crates, alarm console
//   loft      (Neon Syndicate)    server racks to wreck, a data core to hack (hold beside it), drone guard
//   docks     (Harbor Kings)      container maze, contraband crates, ambushers hidden in containers
//   club      (Ledger Brothers)   the ledger safe (hold beside it once the room is clear), muscle, alarm
// Interactive: alarm console (destroy it within 25 s or reinforcements arrive),
// hackable terminals, destructible stock. A raid breaks 35% of the organisation's strength.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { findOpenGround } from '../crime/ground.js';

import { crewTick, setBhv, neutral } from '../crime/crew.js';
import { scareCrowd } from '../crime/civ.js';
import { GANGS, hit, state, crewFactor } from '../crime/gangs.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const MAT = (c, e = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.4, emissive: e });
const M = { wall: MAT(0x4b4640), cont: [MAT(0x8a3b2a), MAT(0x2c5f8a), MAT(0x4d7a3a), MAT(0xb8862a)], dark: MAT(0x20242a), term: MAT(0x103040, 0x2ad0ff), tower: MAT(0x5a5f66) };
const DEF = { fence: BOX(7, 2.6, 0.5), tower: BOX(2.2, 7, 2.2), pad: BOX(4.5, 0.5, 4.5), cont: BOX(6, 2.6, 2.5), rack: BOX(1.2, 2.4, 1), term: BOX(1.2, 1.6, 0.8), club: BOX(14, 4, 10) };
const _v = new THREE.Vector3();

function prop(ctx, ev, geo, mat, x, y, z, ry = 0) { const m = new THREE.Mesh(geo, mat); m.position.set(x, ctx.world.groundHeight(x, z) + y, z); m.rotation.y = ry; ctx.scene.add(m); ev.ent.props.push(m); return m; }
function target(ctx, ev, label, x, z, hp, geo = DEF.rack, mat = M.term, h = 1.2) {
  const g = new THREE.Mesh(geo, mat); g.position.set(x, ctx.world.groundHeight(x, z) + h, z); ctx.scene.add(g);
  const c = { kind: 'cache', label, group: g, alive: true, health: hp, maxHealth: hp, radius: 2.4, position: g.position, takeDamage: (a, hp2) => ctx.enemies._damage(c, a, hp2), onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(c.position.clone(), 1.6, false); } };
  ctx.enemies.list.push(c);
  return c;
}

const BUILD = {
  compound(ev, ctx, o) {
    const R = 17;
    for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.28; if (i === 3) continue; prop(ctx, ev, DEF.fence, M.wall, ev.pos.x + Math.cos(a) * R, 1.3, ev.pos.z + Math.sin(a) * R, -a + 1.57); }
    for (const a of [0.6, 3.8]) { const x = ev.pos.x + Math.cos(a) * R, z = ev.pos.z + Math.sin(a) * R; prop(ctx, ev, DEF.tower, M.tower, x, 3.5, z); const t = ctx.enemies.spawnTurret(new THREE.Vector3(x, ctx.world.groundHeight(x, z) + 7.5, z)); o.extra.push(t); }
    for (let i = 0; i < 2; i++) o.targets.push(target(ctx, ev, 'WEAPONS CRATE', ev.pos.x + (i ? 6 : -6), ev.pos.z + 5, 130, DEF.pad, M.cont[1], 0.5));
    o.alarm = target(ctx, ev, 'ALARM CONSOLE', ev.pos.x - 3, ev.pos.z - 9, 60, DEF.term, M.term, 0.9);
  },
  loft(ev, ctx, o) {
    prop(ctx, ev, DEF.club, M.dark, ev.pos.x, 2, ev.pos.z - 14);
    for (let i = 0; i < 3; i++) o.targets.push(target(ctx, ev, 'SERVER RACK', ev.pos.x + (i - 1) * 3.5, ev.pos.z + 3, 120));
    o.term = { label: 'DATA CORE', pos: _v.set(ev.pos.x, ctx.world.groundHeight(ev.pos.x, ev.pos.z) + 0.9, ev.pos.z - 4).clone(), hold: 0, need: 4, done: false };
    prop(ctx, ev, DEF.term, M.term, o.term.pos.x, 0.9, o.term.pos.z);
    o.alarm = target(ctx, ev, 'ALARM CONSOLE', ev.pos.x + 8, ev.pos.z - 2, 60, DEF.term, M.term, 0.9);
    for (let i = 0; i < 3; i++) { const d = ctx.enemies.spawnDrone(new THREE.Vector3(ev.pos.x + rnd(-14, 14), ev.pos.y + 14 + i * 3, ev.pos.z + rnd(-14, 14))); d.label = 'SYNDICATE DRONE'; o.extra.push(d); }
  },
  docks(ev, ctx, o) {
    for (let i = 0; i < 6; i++) { const a = i * 1.05, r = 12 + (i % 2) * 5; const c = prop(ctx, ev, DEF.cont, M.cont[i % 4], ev.pos.x + Math.cos(a) * r, 1.4, ev.pos.z + Math.sin(a) * r, -a); c.userData.i = i; o.conts.push(c); }
    for (let i = 0; i < 3; i++) o.targets.push(target(ctx, ev, 'CONTRABAND CRATE', ev.pos.x + (i - 1) * 3, ev.pos.z + 1, 110, BOX(1.6, 1.3, 1.6), M.cont[3], 0.7));
    o.alarm = target(ctx, ev, 'ALARM CONSOLE', ev.pos.x + 6, ev.pos.z - 7, 60, DEF.term, M.term, 0.9);
    o.ambush = 2;
  },
  club(ev, ctx, o) {
    prop(ctx, ev, DEF.club, M.dark, ev.pos.x, 2, ev.pos.z - 13);
    o.term = { label: 'THE LEDGER SAFE', pos: new THREE.Vector3(ev.pos.x, ctx.world.groundHeight(ev.pos.x, ev.pos.z) + 0.9, ev.pos.z - 7), hold: 0, need: 5, done: false, needClear: true };
    prop(ctx, ev, DEF.term, M.term, o.term.pos.x, 0.9, o.term.pos.z);
    o.alarm = target(ctx, ev, 'ALARM CONSOLE', ev.pos.x - 6, ev.pos.z - 3, 60, DEF.term, M.term, 0.9);
    for (let i = 0; i < 2; i++) o.targets.push(target(ctx, ev, 'GAMBLING TABLE', ev.pos.x + (i ? 5 : -5), ev.pos.z + 4, 90, BOX(3, 1.1, 1.8), M.cont[0], 0.6));
  },
};

registerType({
  id: 'gangbase', name: 'GANG BASE', category: 'villain', scale: 'medium',
  weight: 0, spawnable: false, cooldown: 30, par: 150, radius: 95, abandonR: 1200, difficulty: 2,
  rewards: { credits: 220, components: 4, blueprint: 'tracer_rounds', database: 'gang_base_intel' },
  rewardsFor(ev) { const G = GANGS[ev.data.gang]; return { ...ev.rewards, cosmetic: ev.data.gang === 'rust' ? 'ironworks_graffiti' : undefined, database: `${G.id}_base_intel` }; },

  create(ev, ctx, params) {
    const G = GANGS[params.gang || 'rust'], st = state(G.id), f = crewFactor(G.id);
    const guards = Math.max(3, Math.round((4 + ev.difficulty) * f));
    ev.name = `${G.name}: ${G.base}`; ev.desc = `Hideout of ${G.leader}. ${G.name} use ${G.gear}. Threat: ${st.strength < 35 ? 'low' : st.strength < 65 ? 'medium' : 'high'}.`;
    ev.data = { gang: G.id, layout: G.layout, guards, guardsAlive: guards, leader: true, alarmT: -1, alarmDone: false, reinf: 0, targets: G.layout === 'club' || G.layout === 'loft' ? 3 : 2, tLeft: 99, termDone: false, t: 0 };
    const L = G.layout;
    ev.objectives = [
      { id: 'leader', text: `Take down ${G.leader}` },
      { id: 'guards', text: 'Clear the guards', progress: `0/${guards}` },
      ...(L === 'compound' ? [{ id: 'goods', text: 'Destroy the weapon crates', progress: '0/2' }] : []),
      ...(L === 'loft' ? [{ id: 'goods', text: 'Wreck the server racks', progress: '0/3' }, { id: 'term', text: 'Hack the data core (hold beside it)' }] : []),
      ...(L === 'docks' ? [{ id: 'goods', text: 'Destroy the contraband', progress: '0/3' }] : []),
      ...(L === 'club' ? [{ id: 'term', text: 'Crack the ledger safe (hold beside it)' }, { id: 'goods', text: 'Wreck the gambling tables', optional: true, progress: '0/2' }] : []),
      { id: 'alarm', text: 'Cut the alarm within 25 s', optional: true },
      { id: 'fast', text: 'Raid it within 150 s', optional: true },
    ];
    ev.rewards = { ...ev.def.rewards };
  },
  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent, G = GANGS[D.gang], A = ctx.actors;
    E.props = []; E.o = { targets: [], extra: [], conts: [], alarm: null, term: null, ambush: 0 }; E.guards = []; E.leader = null; E.reinf = []; E.t = 0; E.fx = 0;
    const og = findOpenGround(ctx.world, ev.pos.x, ev.pos.z, 20, 120);
    ev.pos.set(og.x, ctx.world.groundHeight(og.x, og.z), og.z);
    BUILD[D.layout](ev, ctx, E.o);
    const spots = D.layout === 'club' || D.layout === 'loft' ? 5 : 9;
    for (let i = 0; i < D.guardsAlive; i++) { const a = (i / D.guardsAlive) * 6.28 + 0.3, r = spots + (i % 2) * 5, t = A.thug({ tint: G.color }); A.place(t, ev.pos.x + Math.cos(a) * r, ev.pos.z + Math.sin(a) * r); setBhv(t, 'idle'); t.gang = D.gang; E.guards.push(t); }
    if (D.leader) { const l = A.thug({ leader: true, tint: G.color }); A.place(l, ev.pos.x, ev.pos.z - (D.layout === 'compound' ? 0 : 5)); setBhv(l, 'idle'); E.leader = l; }
    if (E.o.ambush) { for (let i = 0; i < E.o.ambush; i++) { const t = A.thug({ tint: G.color }); const c = E.o.conts[i]; A.place(t, c.position.x, c.position.z); t.group.visible = false; const k = ctx.enemies.list.indexOf(t); if (k >= 0) ctx.enemies.list.splice(k, 1); t.inside = true; t.ambush = true; E.guards.push(t); } }
    scareCrowd(ctx, ev.pos, 60);
  },
  despawn(ev, ctx) {
    const E = ev.ent, A = ctx.actors;
    for (const t of [...(E.guards || []), ...(E.reinf || [])]) A.release(t);
    if (E.leader) A.release(E.leader);
    const o = E.o;
    for (const c of [...(o?.targets || []), o?.alarm].filter(Boolean)) { if (c.alive) { c.alive = false; ctx.scene.remove(c.group); } const i = ctx.enemies.list.indexOf(c); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    for (const x of o?.extra || []) { x.alive = false; ctx.scene.remove(x.group); const i = ctx.enemies.list.indexOf(x); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    for (const p of E.props || []) ctx.scene.remove(p);
    E.guards = []; E.leader = null; E.reinf = []; E.props = []; E.o = null;
  },
  frame(ev, dt, ctx) {
    const E = ev.ent, D = ev.data, o = E.o, pl = ctx.player.position, act = ev.state === 'active';
    if (!o) return;
    E.t += dt;
    for (const t of [...E.guards, ...E.reinf]) {
      if (t.inside && act && o.conts.length && pl.distanceTo(t.position) < 20) { t.inside = false; t.group.visible = true; ctx.enemies.list.push(t); setBhv(t, 'fight'); ctx.mgr.ui.toast('AMBUSH', 'Men were hiding in the containers.', 'villain'); }
      if (!t.inside) crewTick(ctx, t, dt, { origin: ev.pos, range: 110 });
    }
    if (E.leader) crewTick(ctx, E.leader, dt, { origin: ev.pos, range: 130 });
    // engaged: everyone fights, alarm clock starts
    if (act && !D.alerted) {
      D.alerted = true; D.alarmT = 25;
      for (const t of E.guards) if (!t.inside) setBhv(t, Math.random() < 0.8 ? 'fight' : 'surrender');
      if (E.leader) setBhv(E.leader, 'fight');
      ctx.mgr.ui.toast('ALARM TRIGGERED', 'Cut the alarm console before reinforcements arrive.', 'villain');
    }
    if (act && D.alarmT > 0) {
      D.alarmT -= dt;
      if (o.alarm && !o.alarm.alive) { D.alarmDone = true; D.alarmT = -2; ctx.mgr.setObj(ev, 'alarm', { done: true }); }
      else if (D.alarmT <= 0) {
        D.alarmT = -1; D.reinf = 1; ctx.mgr.ui.toast('REINFORCEMENTS ARRIVE', `${GANGS[D.gang].short} backup is at the gate.`, 'villain');
        for (let i = 0; i < 2; i++) { const t = ctx.actors.thug({ tint: GANGS[D.gang].color }); ctx.actors.place(t, ev.pos.x + 20 + i * 3, ev.pos.z + 12); setBhv(t, 'fight'); E.reinf.push(t); }
      }
    }
    // hold beside a terminal to hack / crack it
    const T = o.term;
    if (T && !T.done && act) {
      const clear = !T.needClear || (E.guards.every((t) => neutral(t) && !t.inside) && !E.leader?.alive);
      const near = clear && pl.distanceTo(T.pos) < 8;
      T.hold = near ? T.hold + dt : Math.max(0, T.hold - dt * 0.4);
      if (near && Math.random() < dt * 4) ctx.fx.sparks?.(T.pos.clone().setY(T.pos.y + 0.5));
      if (T.hold >= T.need) { T.done = true; D.termDone = true; ctx.mgr.setObj(ev, 'term', { done: true }); ctx.mgr.ui.toast(T.label, 'Data secured.', 'villain'); }
      else if (near) ctx.mgr.setObj(ev, 'term', { progress: `${Math.round((T.hold / T.need) * 100)}%` });
    }
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, o = E.o;
    if (ev.state === 'active') D.t += dt;
    if (!ev.spawned) return;
    const all = [...E.guards, ...E.reinf], left = all.filter((t) => !neutral(t)).length, done = all.length - left;
    D.guardsAlive = Math.max(0, E.guards.filter((t) => !neutral(t)).length);
    m.setObj(ev, 'guards', { progress: `${E.guards.length - D.guardsAlive}/${E.guards.length}`, done: D.guardsAlive === 0 && !E.guards.some((t) => t.inside) });
    const tl = o.targets.filter((c) => c.alive).length; D.tLeft = tl;
    m.setObj(ev, 'goods', { progress: `${o.targets.length - tl}/${o.targets.length}`, done: tl === 0 });
    if (E.leader && !E.leader.alive && D.leader) { D.leader = false; m.setObj(ev, 'leader', { done: true }); state(D.gang).bosses++; if (!ctx.mgr.save.data.villains.includes(D.gang)) ctx.mgr.save.data.villains.push(D.gang); }
    if (E.leader?.arrested && D.leader) { D.leader = false; m.setObj(ev, 'leader', { done: true }); }
    void done;
    if (!D.leader && left === 0 && !E.guards.some((t) => t.inside) && (!o.term || o.term.done) && (tl === 0 || ev.objectives.find((o2) => o2.id === 'goods')?.optional)) {
      if (D.t <= 150) m.setObj(ev, 'fast', { done: true });
      hit(m, D.gang, 35, 'raid');
      m.complete(ev, 'raided');
    }
  },
});
void M;

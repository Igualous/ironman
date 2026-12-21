// ---------------------------------------------------------------------------
// LARGE EVENT: TECHNOLOGY BLACKOUT (blackout). Rare, announced, never simultaneous (LargeDirector).
// The NEON SYNDICATE (tech gang, src/world/events/crime/gangs.js) hijacks the grid:
//   warn   intrusion alarms; JARVIS traces it
//   live   three substations are compromised. Each one darkens a disc of the city (light map + lamp halos,
//          reversible hooks in src/city/lightmap.js / nightglow.js) and the HUD is jammed inside the dark
//          areas. Every substation is guarded by turrets and hostile drones: clear them, then HOLD E beside
//          the device (or destroy it) to bring the area back.
//   node   with the grid back, the central node answers: a CORE WARDEN (heavy drone) with escorts.
//   end    node down -> won; time runs out with >= 2 substations recovered -> partial; otherwise lost.
// Windows go dark too: lightmap.setBlackout also feeds the facade shader's blackout discs (uBlk).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { GANGS, hit as gangHit, empower } from '../crime/gangs.js';
import { setBlackout } from '../../../city/lightmap.js';
import { setGlowBlackout } from '../../../city/nightglow.js';
import { setJam } from '../../villains/brains.js';
import { bus } from '../../bus.js';
import { Input } from '../../../input.js';

const WARN = 24, LIMIT = 720, DARK_R = 240, HOLD = 3.5, NEAR = 460, FAR = 720;
const rnd = (a, b) => a + Math.random() * (b - a);
const NAMES = ['NORTH', 'EAST', 'CENTRAL'];
const GANG = GANGS.neon;

let keyE = false;       // own E tracker (the shared Input is not part of the event context)
const kd = (e) => { if (e.code === 'KeyE') keyE = true; }, ku = (e) => { if (e.code === 'KeyE') keyE = false; };
let listening = 0;
const listen = (on) => {
  if (typeof window === 'undefined') return;
  if (on && listening++ === 0) { window.addEventListener('keydown', kd); window.addEventListener('keyup', ku); }
  else if (!on && listening > 0 && --listening === 0) { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); keyE = false; }
};

// the station owns E while the player stands at a ready device (the armor ability on E must not fire)
let claimed = false;
const claimE = (on) => {
  const c = Input.current?.claim; if (!c) return;
  if (on) { c.add('KeyE'); claimed = true; } else if (!on && claimed) { c.delete('KeyE'); claimed = false; }
};

const ground = (ctx, x, z) => new THREE.Vector3(x, ctx.world.groundHeight(x, z), z);
function pickSpot(ctx, c, a, b, avoid = []) {
  for (let i = 0; i < 6; i++) {
    const p = pickRoadSpot(ctx.world, c, a, b);
    if (p && avoid.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 140)) return p;
  }
  const an = Math.random() * 6.28, r = (a + b) / 2;
  return ground(ctx, c.x + Math.cos(an) * r, c.z + Math.sin(an) * r);
}

// darkness = discs around every compromised substation (+ the node while the warden lives)
function applyDark(ev) {
  const D = ev.data, c = [];
  for (const s of D.st) if (!s.cleared) c.push({ x: s.x, z: s.z, r: DARK_R });
  if (D.stage === 'node' && D.node) c.push({ x: D.node.x, z: D.node.z, r: 170 });
  D.dark = c.length;
  if (!c.length) { setBlackout(null); setGlowBlackout(null); return; }
  setBlackout(c); setGlowBlackout(c);
}
const inDark = (ev, p) => {
  const D = ev.data;
  for (const s of D.st) if (!s.cleared && Math.hypot(p.x - s.x, p.z - s.z) < DARK_R) return true;
  return D.stage === 'node' && !!D.node && Math.hypot(p.x - D.node.x, p.z - D.node.z) < 170;
};

function build(ev, ctx) {
  const E = ev.ent, A = E.assets = {
    box: new THREE.BoxGeometry(5, 3.6, 4), mast: new THREE.CylinderGeometry(0.25, 0.4, 9, 6), orb: new THREE.SphereGeometry(1.1, 12, 10), ring: new THREE.RingGeometry(0.9, 1, 36).rotateX(-Math.PI / 2),
    body: new THREE.MeshStandardMaterial({ color: 0x2c333c, metalness: 0.7, roughness: 0.5 }),
    bad: new THREE.MeshStandardMaterial({ color: 0x401010, emissive: 0xff2a20, emissiveIntensity: 2.2 }),
    good: new THREE.MeshStandardMaterial({ color: 0x103840, emissive: 0x3fe0ff, emissiveIntensity: 2.2 }),
    hold: new THREE.MeshBasicMaterial({ color: 0x3fe0ff, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }),
  };
  E.stn = ev.data.st.map((s, i) => {
    const g = new THREE.Group(), y = ctx.world.groundHeight(s.x, s.z);
    const box = new THREE.Mesh(A.box, A.body); box.position.y = 1.8;
    const mast = new THREE.Mesh(A.mast, A.body); mast.position.set(1.4, 4.5, 0);
    const orb = new THREE.Mesh(A.orb, s.cleared ? A.good : A.bad); orb.position.set(1.4, 9.4, 0);
    const ring = new THREE.Mesh(A.ring, A.hold); ring.position.y = 0.3; ring.visible = false; ring.scale.setScalar(7);
    g.add(box, mast, orb, ring); g.position.set(s.x, y, s.z); g.userData.bigev = 1; ctx.scene.add(g);
    const S = { i, group: g, orb, ring, hold: 0, guards: [], dev: null, said: false };
    if (!s.cleared) {
      const dg = new THREE.Group(); dg.position.set(s.x, y + 1.8, s.z); dg.userData.bigev = 1; ctx.scene.add(dg);    // own node: dropping the device must not remove the station mesh
      const dev = {
        kind: 'cache', label: 'INTRUDER DEVICE', group: dg, alive: true, health: 150, maxHealth: 150, radius: 5, position: dg.position,
        takeDamage: (a, h) => { if (S.guards.some((q) => q.alive)) ctx.fx.sparks?.(h ? h.clone() : g.position.clone()); else ctx.enemies._damage(dev, a, h); },
        onDeath: () => { ctx.fx.explosion(g.position.clone().setY(g.position.y + 2), 2, false); ev.def.recover(ev, ctx, i, 'destroyed'); },
      };
      ctx.enemies.list.push(dev); S.dev = dev;
    }
    return S;
  });
}

function dropEnemy(ctx, e) {
  if (!e) return;
  e.alive = false; ctx.scene.remove(e.group);
  const i = ctx.enemies.list.indexOf(e); if (i >= 0) ctx.enemies.list.splice(i, 1);
}

function guard(ev, ctx, S) {
  const s = ev.data.st[S.i], nD = 2 + Math.min(2, ev.difficulty - 1);
  for (let k = 0; k < 2; k++) {
    const a = k * 3.14 + rnd(0, 1), x = s.x + Math.cos(a) * 12, z = s.z + Math.sin(a) * 12;
    const t = ctx.enemies.spawnTurret(ground(ctx, x, z)); t.label = 'GRID TURRET'; S.guards.push(t);
  }
  for (let k = 0; k < nD; k++) {
    const a = rnd(0, 6.28), d = ctx.enemies.spawnDrone(new THREE.Vector3(s.x + Math.cos(a) * 25, ctx.world.groundHeight(s.x, s.z) + rnd(40, 65), s.z + Math.sin(a) * 25));
    d.label = 'INTRUDER DRONE'; S.guards.push(d);
  }
}

export default registerType({
  id: 'blackout', name: 'TECH BLACKOUT', category: 'villain', scale: 'large', spawnable: false, cooldown: 1500,
  par: 480, radius: 420, abandonR: 3000, difficulty: 2,
  rewards: { credits: 700, components: 9, blueprint: 'grid_override', database: 'blackout_forensics' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(ev.rewards.credits * (form === 'partial' ? 0.55 : 1)) }; },

  create(ev, ctx) {
    const A = ev.pos;
    const s0 = pickSpot(ctx, A, 40, 170), s1 = pickSpot(ctx, A, 150, 330, [s0]), B = pickSpot(ctx, A, 430, 700, [s0, s1]);
    const node = pickSpot(ctx, A, 0, 120);
    ev.data = {
      stage: 'warn', goAt: ctx.mgr.time + WARN, gang: GANG.id, rec: 0, dark: 0, result: null, tLive: 0,
      st: [s0, s1, B].map((p, i) => ({ x: Math.round(p.x), z: Math.round(p.z), name: NAMES[i], cleared: false, clean: false })),
      node: { x: Math.round(node.x), z: Math.round(node.z) },
    };
    ev.desc = `${GANG.name} has hijacked the power grid. Retake the substations, then take down the central node.`;
    ev.objectives = [{ id: 'prep', text: 'Brace: intrusion in ' + WARN + ' s', progress: '' }];
    ev.expireAt = 1e12; ev.stats.collateral = 0;
  },
  restore(ev) { ev.data.dead = true; },
  spawn(ev, ctx) { listen(true); ev.ent.listening = true; build(ev, ctx); ev.ent.boss = null; ev.ent.esc = []; ev.ent.t = 0; },
  despawn(ev, ctx) {
    const E = ev.ent;
    for (const S of E.stn || []) { for (const g of S.guards) dropEnemy(ctx, g); S.guards = []; dropEnemy(ctx, S.dev); ctx.scene.remove(S.group); }
    E.stn = [];
    dropEnemy(ctx, E.boss); for (const d of E.esc || []) dropEnemy(ctx, d);
    E.boss = null; E.esc = [];
    if (E.assets) { for (const k in E.assets) E.assets[k].dispose(); E.assets = null; }
    claimE(false);
    if (E.listening) { E.listening = false; listen(false); }
    this.restoreAll(ev, ctx);
  },
  // everything the event touched globally: lights back, HUD clean
  restoreAll(ev, ctx) {
    claimE(false);
    if (ev.data.darkOn) { ev.data.darkOn = false; setBlackout(null); setGlowBlackout(null); setJam(false, ctx.hud); ev.ent.jam = false; }
  },
  onEnd(ev, ctx) { this.restoreAll(ev, ctx); },

  activate(ev, ctx) {
    const D = ev.data; if (D.stage === 'live') return;
    D.stage = 'live'; D.darkOn = true;
    ev.objectives = [
      { id: 'main', text: 'Recover the compromised substations', progress: `0/${D.st.length}` },
      { id: 'node', text: 'Take down the central node', progress: '' },
      { id: 'jam', text: 'Never lose more than 40% armor', optional: true },
      { id: 'fast', text: 'Finish within 480 s', optional: true },
    ];
    applyDark(ev);
    ctx.hud.banner?.('TECH BLACKOUT');
    ctx.hud.alert?.('GRID COMPROMISED', 'crit', 3);
    ctx.hud.jarvis(`The ${GANG.short} is inside the grid, sir. Three substations are dark and my sensors are noisy over there. Clear the guards, then hold the line at each device.`);
    bus.emit('bigevent:assist', { id: ev.type, pos: { x: ev.pos.x, y: ev.pos.y, z: ev.pos.z } });
  },

  recover(ev, ctx, i, how) {
    const D = ev.data, s = D.st[i], S = ev.ent.stn?.[i]; if (s.cleared) return;
    s.cleared = true; D.rec++;
    if (S) { S.orb.material = ev.ent.assets.good; S.ring.visible = false; for (const g of S.guards) dropEnemy(ctx, g); S.guards = []; dropEnemy(ctx, S.dev); S.dev = null; }
    applyDark(ev);
    ctx.mgr.ui.toast('SUBSTATION RESTORED', `${s.name} grid back online`, 'villain');
    ctx.mgr.setObj(ev, 'main', { progress: `${D.rec}/${D.st.length}`, done: D.rec >= D.st.length });
    if (D.rec >= D.st.length) this.toNode(ev, ctx);
  },
  toNode(ev, ctx) {
    const D = ev.data, E = ev.ent; D.stage = 'node';
    const p = ground(ctx, D.node.x, D.node.z);
    const b = ctx.enemies.spawnDrone(p.clone().setY(p.y + 45)); b.label = 'CORE WARDEN'; b.group.scale.setScalar(2.6); b.radius = 5.6;
    b.health = b.maxHealth = 340 + ev.difficulty * 60; E.boss = b;
    for (let k = 0; k < 3 + Math.min(2, ev.difficulty - 1); k++) { const a = k * 2.1, d = ctx.enemies.spawnDrone(p.clone().add(new THREE.Vector3(Math.cos(a) * 30, 40 + k * 6, Math.sin(a) * 30))); d.label = 'WARDEN ESCORT'; E.esc.push(d); }
    applyDark(ev);
    ctx.hud.banner?.('CENTRAL NODE');
    ctx.hud.jarvis('Every substation is ours again. The node is hardened and it just woke up a warden. Bring it down, sir.');
    ctx.mgr.setObj(ev, 'node', { text: 'Take down the CORE WARDEN' });
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (D.dead) { m.cancel(ev, 'lost on reload'); return; }
    if (D.stage === 'warn') {
      const left = Math.ceil(D.goAt - m.time);
      m.setObj(ev, 'prep', { text: `Brace: intrusion in ${Math.max(0, left)} s` });
      if (left <= 0 && !ctx.player.dead) { if (!ev.spawned) m._spawn(ev); m.activate(ev); }
      return;
    }
    if (!ev.spawned || ev.state !== 'active') return;
    const p = ctx.player.position;
    D.tLive += dt;
    if (ctx.player.dead) { this.end(ev, ctx, 'lost'); return; }
    // HUD interference inside the dark areas; marker follows the next objective
    const j = inDark(ev, p);
    if (j !== !!E.jam) { E.jam = j; setJam(j, ctx.hud); if (j) ctx.hud.alert?.('SYSTEMS COMPROMISED', 'warn', 2); }
    let tgt = null, bd = 1e9;
    if (D.stage === 'node') tgt = D.node;
    else for (const s of D.st) { if (s.cleared) continue; const d = Math.hypot(s.x - p.x, s.z - p.z); if (d < bd) { bd = d; tgt = s; } }
    if (tgt) ev.mpos.set(tgt.x, ctx.world.groundHeight(tgt.x, tgt.z) + 12, tgt.z);
    // guards stream in/out with the player
    for (const S of E.stn) {
      const s = D.st[S.i]; if (s.cleared) continue;
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (!S.guards.length && !s.clean && d < NEAR) guard(ev, ctx, S);
      else if (S.guards.length && d > FAR && S.guards.some((g) => g.alive)) { for (const g of S.guards) dropEnemy(ctx, g); S.guards = []; }
      if (S.guards.length && !S.guards.some((g) => g.alive)) { S.guards = []; s.clean = true; m.ui.toast('GUARDS DOWN', `${s.name} substation: hold E at the device`, 'villain'); }
    }
    if (D.stage === 'live') {
      const hp = ctx.player.health / (ctx.player.def?.stats?.maxHealth || 100);
      if (hp < 0.6) ev.data.hurt = true;
      const lim = D.tLive;
      if (lim > LIMIT) this.end(ev, ctx, D.rec >= 2 ? 'partial' : 'lost');
    } else if (D.stage === 'node') {
      const alive = E.esc.filter((d) => d.alive).length;
      m.setObj(ev, 'node', { progress: E.boss?.alive ? `HP ${Math.max(0, Math.round((E.boss.health / E.boss.maxHealth) * 100))}% · ${alive} escorts` : '' });
      if (E.boss && !E.boss.alive) this.end(ev, ctx, 'won');
      else if (D.tLive > LIMIT + 120) this.end(ev, ctx, 'partial');
    }
  },
  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, p = ctx.player.position;
    if (D.stage === 'warn' || ev.state !== 'active' || !E.stn) { claimE(false); return; }
    let own = false;
    for (const S of E.stn) {
      const s = D.st[S.i]; if (s.cleared) continue;
      S.orb.rotation.y += dt * 2; S.orb.scale.setScalar(1 + 0.12 * Math.sin(D.tLive * 6 + S.i));
      const near = Math.hypot(p.x - s.x, p.z - s.z) < 9 && Math.abs(p.y - S.group.position.y) < 16, ready = s.clean && !S.guards.length;
      S.ring.visible = ready;
      if (ready && near) own = true;
      if (ready && near && keyE && !ctx.player.dead) {
        S.hold += dt; S.ring.scale.setScalar(3 + 5 * Math.min(1, S.hold / HOLD));
        if (S.hold >= HOLD) this.recover(ev, ctx, S.i, 'hold');
      } else { S.hold = Math.max(0, S.hold - dt * 0.8); if (ready) S.ring.scale.setScalar(3 + 5 * Math.min(1, S.hold / HOLD)); }
      if (ready && near && !S.said) { S.said = true; ctx.mgr.ui.toast('HOLD E', 'Reboot the substation (or destroy the intruder device)', 'villain'); }
    }
    claimE(own);
  },
  end(ev, ctx, result) {
    const m = ctx.mgr, D = ev.data; if (D.result) return; D.result = result;
    ev.stats.civSaved = 0;
    if (result === 'won') {
      if (!D.hurt) m.setObj(ev, 'jam', { done: true });
      if (m.time - ev.tAct <= 480) m.setObj(ev, 'fast', { done: true });
      m.setObj(ev, 'node', { done: true });
    }
    this.restoreAll(ev, ctx);
    if (result === 'lost') m.fail(ev, 'grid lost'); else m.complete(ev, result === 'partial' ? 'partial' : 'grid restored');
  },
  onComplete(ev, form, st, ctx) {
    gangHit(ctx.mgr, GANG.id, form === 'partial' ? 10 : 25, 'blackout');
    ctx.hud.jarvis(form === 'partial' ? 'Most of the grid is back, sir. The Syndicate will try again.' : 'The grid is ours again, and the Syndicate is bleeding. Lights are coming back across the city.');
  },
  onFail(ev, reason, ctx) { empower(ctx.mgr, GANG.id, 12, 'blackout'); ctx.hud.jarvis('We lost the grid, sir. Utilities will have to reboot it by hand.'); },
});

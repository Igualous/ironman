// ---------------------------------------------------------------------------
// LARGE EVENT: GIANT CREATURE (giant). Rare, announced, never simultaneous (LargeDirector).
// The TIDEBREAKER, an original colossal armored crustacean-amphibian (model: src/giant/model.js), surfaces in
// the river. Three phases change what it does:
//   1 RIVER    wades the river: claw smash, tail sweep, shockwave roar
//   2 SHORE    (2 plates broken or < 70% HP) climbs the bank and advances over the road: + charge (tears facades,
//              hits bridges), + grab-and-throw (a car or rubble)
//   3 FURY     (3 plates broken or < 35% HP) enraged, faster, shorter pauses: + acid jet
// Weak points (amber markers): four dorsal plates (break them to cut its armor), two gills (a broken gill staggers
// it), two eye stalks (blind it: its telegraphs miss), the core slit (armor drops with every plate; exposed while it
// recovers from a charge or a gill hit). Every attack is telegraphed on the ground first. Damage to the city is
// LOCALIZED: facade craters via invasion CityDamage at the contact point, bridge integrity (visual), cars.
//   end   core down -> won; time out with >= 35% core damage -> partial (it sinks back); otherwise / player down -> lost.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot, regionOf } from '../spawner.js';
import { scareCrowd } from '../crime/civ.js';
import { buildGiant } from '../../../giant/model.js';
import { CityDamage } from '../../../invasion/damage.js';
import { isWaterGeo, riverBanks, riverCenter } from '../../../city/geo.js';
import { districtOf } from '../../../city/districts.js';
import { findOpenGround } from '../crime/ground.js';
import { bus } from '../../bus.js';

const WARN = 26, LIMIT = 600, WATER = -4.5, BED = -9.2, EMERGE = 6.5, CORE_HP = 900, NEED_DMG = 0.35;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = THREE.MathUtils.clamp;
const wrap = (a) => { while (a > Math.PI) a -= 6.2832; while (a < -Math.PI) a += 6.2832; return a; };
const yawOf = (dx, dz) => Math.atan2(-dx, -dz);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _near = [], _ct = { point: new THREE.Vector3(), normal: new THREE.Vector3(), depth: 0 }, _vl = [];
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
const SAY = (ctx, s) => ctx.hud.jarvis(s);

// ---- telegraph meshes (shared geometry + materials per event)
function makeTele() {
  const geo = { disc: new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2), ring: new THREE.RingGeometry(0.9, 1, 64).rotateX(-Math.PI / 2), box: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5),
    sector: new THREE.CircleGeometry(1, 32, Math.PI / 2 - 1.13, 2.26).rotateX(-Math.PI / 2), prop: new THREE.BoxGeometry(6.5, 3, 2.8), beam: new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -0.5) };
  const mat = { red: new THREE.MeshBasicMaterial({ color: 0xff3a22, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 }),
    wave: new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }),
    prop: new THREE.MeshStandardMaterial({ color: 0x555a60, roughness: 0.6, metalness: 0.5 }),
    beam: new THREE.MeshBasicMaterial({ color: 0x9dff4a, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }) };
  const mk = (g, m) => { const o = new THREE.Mesh(g, m); o.visible = false; o.frustumCulled = false; o.userData.bigev = 1; return o; };
  const T = { geo, mat, discA: mk(geo.disc, mat.red), discB: mk(geo.disc, mat.red), box: mk(geo.box, mat.red), sector: mk(geo.sector, mat.red), wave: mk(geo.ring, mat.wave), ring: mk(geo.ring, mat.red), prop: mk(geo.prop, mat.prop), beam: mk(geo.beam, mat.beam) };
  T.all = [T.discA, T.discB, T.box, T.sector, T.wave, T.ring, T.prop, T.beam];
  return T;
}

function hurt(ev, ctx, n, from, push = 0) {
  const P = ctx.player; if (P.dead) return false;
  P.takeDamage(n, from); ctx.hud.damageFlash?.(); P.shake = Math.min(1, (P.shake || 0) + 0.5); ev.data.hits++;
  if (push && from) { _v.set(P.position.x - from.x, 0.4, P.position.z - from.z).normalize(); P.velocity.addScaledVector(_v, push); }
  return true;
}
// the stage of the fight: the river banks, or (industrial variant) a 140 m wide yard band around the breach point
const arena = (D, x) => (D.ind ? { zn: D.z - 70, zs: D.z + 70 } : riverBanks(x));
// where the body spills: water splash on the river, ground dust in the yard
const spill = (ev, ctx, x, z, k) => { if (ev.data.ind) ctx.fx.dust?.(_w.set(x, ctx.world.groundHeight(x, z) + 0.5, z), k * 1.6); else ctx.fx.splash?.(_w.set(x, WATER, z), k); };
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const gy = (ctx, x, z) => (isWaterGeo(x, z) ? WATER : ctx.world.groundHeight(x, z));
const floorY = (ctx) => (x, z) => (isWaterGeo(x, z) ? BED : ctx.world.groundHeight(x, z));

// facade damage: the nearest building collider touched by a sphere gets a crater (invasion CityDamage); returns hits
function crush(ev, ctx, c, r, strength, vel = null) {
  const dm = ctx.enemies.invasion?.damage; if (!dm) return 0;
  ctx.world.solid.near(c.x - r, c.z - r, c.x + r, c.z + r, _near);
  let n = 0;
  for (const col of _near) {
    if (col.tag !== 'building') continue;
    if (!CityDamage.contact(c, r, col, _ct)) continue;
    if (dm.impact(_ct.point, _ct.normal, col, strength, vel, { quiet: false })) { n++; ev.stats.collateral++; }
    if (n >= 2) break;
  }
  return n;
}
function bridgeHit(ev, ctx, p, dmg = 1) {
  const D = ev.data;
  for (const b of D.br) {
    if (b.down) continue;
    const zc = riverCenter(b.x);
    if (Math.abs(p.x - b.x) > 24 || Math.abs(p.z - zc) > 120) continue;
    b.hp -= dmg;
    const at = _w.set(b.x + rnd(-6, 6), b.deckY || 10, clamp(p.z, zc - 60, zc + 60));
    ctx.fx.explosion(at.clone(), 1.6, false); ctx.fx.debris?.(at.clone(), 1.3); ctx.havoc?.blast(at.clone(), 14, 90, 20);
    if (b.hp <= 0) {
      b.down = true; D.down++; ev.stats.collateral += 4;
      for (let i = 0; i < 4; i++) { _u.set(b.x + rnd(-8, 8), (b.deckY || 10), zc + rnd(-50, 50)); ctx.fx.explosion(_u.clone(), 2.2, true); ctx.fx.smoke?.(_u.clone(), _v.set(0, 6, 0), 5, 0.5, 0.05); }
      ctx.mgr.ui.toast('BRIDGE DAMAGED', b.name + ' is cut', 'villain');
      ctx.mgr.setObj(ev, 'bridges', { text: 'Keep every bridge standing (lost ' + D.down + ')' });
      SAY(ctx, 'We lost a bridge crossing, sir.');
    } else if (!D.bridgeSaid) { D.bridgeSaid = true; SAY(ctx, 'It is working on a bridge. Pull it away from the deck, sir.'); }
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ creature state
function initState(ev, ctx) {
  const E = ev.ent, D = ev.data;
  const model = buildGiant(ctx.scene); model.root.visible = false;
  const S = {
    pos: new THREE.Vector3(D.x, (D.ind ? ctx.world.groundHeight(D.x, D.z) : BED) + 12.5, D.z), yaw: yawOf(0, 1) + Math.PI, pitch: 0, roll: 0, speed: 0, t: 0, headAt: new THREE.Vector3(), arm: [{}, {}], tailSwing: 0, tailCurl: 0, mandOpen: 0, roar: 0, rage: 0,
    exposed: false, marks: true, water: D.ind ? 0 : WATER, floorY: floorY(ctx), onStep: null,
    core: CORE_HP, coreMax: CORE_HP, hp: { plate: [240, 240, 190, 190], gill: [150, 150], eye: [90, 90] }, stagger: 0, cd: 3, phase: 1, atk: null, emerge: 0, move: new THREE.Vector3(), tel: makeTele(), crushT: 0, scareT: 0, cdBeam: 0, yoff: -22, collapse: 0, sunk: 0, lastCar: null,
  };
  S.onStep = (foot) => { if (S.yoff > -2) { ctx.fx.dust?.(foot.clone(), 0.8); if (isWaterGeo(foot.x, foot.z)) ctx.fx.splash?.(_v.set(foot.x, WATER, foot.z), 0.5); ctx.player.shake = Math.max(ctx.player.shake || 0, Math.max(0, 1 - flat(foot, ctx.player.position) / 120) * 0.3); } };
  for (const o of S.tel.all) ctx.scene.add(o);
  const max = S.core + S.hp.plate.reduce((a, b) => a + b, 0) + 300 + 180;
  const e = {
    kind: 'giant', label: 'TIDEBREAKER', alive: true, group: model.root, position: S.pos, radius: 13, health: max, maxHealth: max, noAlly: false,
    parts: [], takeDamage: (a, h) => hit(ev, ctx, a, h),
  };
  E.model = model; E.s = S; E.enemy = e; E.subs = [];
  const P = (id, r, extra = {}) => ({ id, center: model.parts[id], r, ...extra });
  E.partDefs = [P('hull', 9.5), P('core', 2.6), P('plate0', 3.6), P('plate1', 3.6), P('plate2', 3.2), P('plate3', 3.2), P('gillL', 2.6), P('gillR', 2.6), P('eyeL', 1.7), P('eyeR', 1.7), P('clawR', 4.4), P('clawL', 3.4), P('tail', 3.6)];
  e.parts = E.partDefs.slice();
  E.max = max;
}
const platesBroken = (S) => S.hp.plate.filter((h) => h <= 0).length;
const armorOf = (S) => clamp((0.92 - 0.2 * platesBroken(S)) * (S.stagger > 0 ? 0.35 : 1), 0.05, 0.95);

function syncHealth(E) {
  const S = E.s, e = E.enemy;
  e.health = Math.max(0, S.core) + S.hp.plate.reduce((a, h) => a + Math.max(0, h), 0) + S.hp.gill.reduce((a, h) => a + Math.max(0, h), 0) + S.hp.eye.reduce((a, h) => a + Math.max(0, h), 0);
}

function hit(ev, ctx, a, hp) {
  const E = ev.ent, S = E.s, D = ev.data, e = E.enemy; if (!e.alive || D.stage === 'dying' || D.stage === 'emerge' || D.stage === 'retreat') { if (hp) ctx.fx.sparks?.(hp.clone()); return; }
  let best = null, bd = 1e9;
  // small weak points win over the big hull sphere they sit inside
  for (const p of e.parts) { if (p.id === 'hull') continue; const d = hp ? p.center.distanceTo(hp) / p.r : 9; if (d <= 1 && d < bd) { bd = d; best = p; } }
  if (!best) best = e.parts.find((p) => p.id === 'hull') || e.parts[0];
  const id = best?.id || 'hull', M = E.model;
  if (hp) ctx.fx.sparks?.(hp.clone(), id === 'core' ? new THREE.Color(1, 0.6, 0.2) : undefined);
  const brk = (what, i, label) => { ctx.fx.explosion(M.parts[id].clone(), 1.6, false); ctx.hud.alert?.(label + ' DESTROYED', 'warn', 1.6); e.parts = e.parts.filter((p) => p.id !== id); };
  if (id.startsWith('plate')) {
    const i = +id.slice(5); if (S.hp.plate[i] <= 0) return;
    S.hp.plate[i] -= a; S.core -= a * 0.04;
    if (S.hp.plate[i] <= 0) { M.breakPlate(i); brk('plate', i, 'DORSAL PLATE'); D.pb = platesBroken(S); ctx.fx.debris?.(M.parts[id].clone(), 1.4); }
  } else if (id.startsWith('gill')) {
    const i = id === 'gillL' ? 0 : 1; if (S.hp.gill[i] <= 0) return;
    S.hp.gill[i] -= a;
    if (S.hp.gill[i] <= 0) { M.breakGill(i ? 1 : -1); brk('gill', i, 'GILL'); S.stagger = 3.2; S.atk = null; hideTele(S); S.cd = 2.5; ctx.mgr.ui.toast('GILL RUPTURED', 'The core is exposed', 'villain'); }
  } else if (id.startsWith('eye')) {
    const i = id === 'eyeL' ? 0 : 1; if (S.hp.eye[i] <= 0) return;
    S.hp.eye[i] -= a;
    if (S.hp.eye[i] <= 0) { M.breakEye(i ? 1 : -1); brk('eye', i, 'EYE'); D.blind++; if (D.blind === 2) SAY(ctx, 'It is blind, sir. Its telegraphs will go wide.'); }
  } else {
    S.core -= a * (1 - armorOf(S)) * (id === 'clawR' || id === 'clawL' || id === 'tail' ? 0.4 : 1);
    D.coreHits++;
  }
  syncHealth(E);
  if (S.core <= 0 && D.stage === 'fight') die(ev, ctx);
}

function hideTele(S) { for (const o of S.tel.all) o.visible = false; }

function die(ev, ctx) {
  const E = ev.ent, S = E.s, D = ev.data;
  D.stage = 'dying'; S.collapse = 0; S.atk = null; hideTele(S); E.enemy.alive = false; E.enemy.health = 0;
  ctx.hud.hideBoss(); ctx.hud.banner?.('TIDEBREAKER DOWN');
  SAY(ctx, 'The core is out, sir. It is going down.');
}

// ------------------------------------------------------------------ attacks
const WIND = { smash: 1.7, sweep: 1.9, roar: 1.5, charge: 1.9, throw: 1.7, jet: 1.5 };
function pickAttack(ev, ctx) {
  const S = ev.ent.s, P = ctx.player.position, d = flat(S.pos, P), ang = Math.abs(wrap(yawOf(P.x - S.pos.x, P.z - S.pos.z) - S.yaw));
  const w = { smash: d < 40 ? 3 : 0, sweep: d < 36 ? (ang > 1.5 ? 4 : 1.4) : 0, roar: d < 75 && S.roarCd <= 0 ? 1.4 : 0, charge: S.phase >= 2 && S.chargeCd <= 0 ? (d > 32 ? 3 : 0.8) : 0, throw: S.phase >= 2 && d > 22 && d < 120 && S.throwCd <= 0 ? 2 : 0, jet: S.phase >= 3 && d < 110 && S.jetCd <= 0 ? 2.6 : 0 };
  let tot = 0; for (const k in w) tot += w[k];
  if (tot <= 0) return null;
  let r = Math.random() * tot; for (const k in w) { if ((r -= w[k]) <= 0) return k; }
  return 'smash';
}
function startAttack(ev, ctx, kind) {
  const E = ev.ent, S = E.s, D = ev.data, P = ctx.player.position, blind = D.blind;
  const wind = WIND[kind] * (S.phase === 3 ? 0.72 : 1) * (1 + blind * 0.1);
  const err = blind * 7;
  const A = S.atk = { kind, t: 0, wind, done: false, T: new THREE.Vector3(P.x + rnd(-err, err), 0, P.z + rnd(-err, err)), arm: 0, yaw: S.yaw, lock: false };
  if (kind === 'smash') { A.arm = _v.set(P.x - S.pos.x, 0, P.z - S.pos.z).dot(_w.set(Math.cos(S.yaw), 0, -Math.sin(S.yaw))) >= 0 ? 0 : 1; A.R = A.arm ? 8.5 : 11.5; }
  if (kind === 'roar') S.roarCd = 16;
  if (kind === 'charge') {
    S.chargeCd = 11;
    let tgt = null, bd = 1e9;
    for (const b of D.br) { if (b.down) continue; const d = Math.abs(b.x - S.pos.x); if (d < 170 && d < bd) { bd = d; tgt = b; } }
    A.bridge = tgt && Math.random() < 0.55 ? tgt : null;
    A.T.set(A.bridge ? A.bridge.x : P.x, 0, A.bridge ? riverCenter(A.bridge.x) : P.z);
  }
  if (kind === 'throw') {
    S.throwCd = 13; A.arm = 0;
    const list = ctx.traffic?.sphere ? ctx.traffic.sphere(S.pos, 70, _vl) : [];
    let v = null, bd = 1e9; for (const q of list) { const d = Math.hypot(q.x - S.pos.x, q.z - S.pos.z); if (d < bd && d > 14) { bd = d; v = q; } }
    A.veh = v;
    if (v) A.src = new THREE.Vector3(v.x, ctx.world.groundHeight(v.x, v.z) + 1, v.z);
    else { const a = S.yaw + rnd(-0.6, 0.6); A.src = new THREE.Vector3(S.pos.x - Math.sin(a) * 24, 0, S.pos.z - Math.cos(a) * 24); A.src.y = gy(ctx, A.src.x, A.src.z) + 1; }
    S.tel.prop.visible = false;
  }
  if (kind === 'jet') { S.jetCd = 15; A.yaw = yawOf(P.x - S.pos.x, P.z - S.pos.z); A.sweep = rnd(0.35, 0.5) * (Math.random() < 0.5 ? -1 : 1); }
  return A;
}

function placeFlat(o, x, z, y = 0.5) { o.position.set(x, y + (isWaterGeo(x, z) ? WATER : 0), z); }

function tickAttack(ev, ctx, dt) {
  const E = ev.ent, S = E.s, D = ev.data, A = S.atk, P = ctx.player.position, tel = S.tel; if (!A) return;
  A.t += dt;
  const w = A.wind, T = A.T;
  const pulse = 0.25 + 0.2 * Math.abs(Math.sin(A.t * (6 + 12 * Math.min(1, A.t / w))));
  tel.mat.red.opacity = pulse + 0.15;
  if (A.kind === 'smash') {
    const arm = S.arm[A.arm]; arm.speed = A.t < w ? 6 : 26; arm.open = A.t < w ? 0.9 : 0.05;
    if (A.t < w - 0.6) { T.x += (P.x - T.x) * Math.min(1, dt * 3.5); T.z += (P.z - T.z) * Math.min(1, dt * 3.5); }
    T.y = gy(ctx, T.x, T.z);
    if (A.t < w) {
      tel.discA.visible = true; placeFlat(tel.discA, T.x, T.z); tel.discA.scale.set(A.R, 1, A.R);
      arm.tgt = _v.set(T.x, T.y + 16 + 8 * (1 - A.t / w), T.z).clone().lerp(_w.set(S.pos.x, S.pos.y + 6, S.pos.z), 0.0);
      A.reach = flat(S.pos, T) > 34;
    } else {
      arm.tgt = _v.set(T.x, T.y + 0.8, T.z).clone();
      if (!A.done && A.t >= w + 0.14) {
        A.done = true; tel.discA.visible = false;
        ctx.fx.explosion(_w.set(T.x, T.y + 1, T.z), 1.8, false); ctx.fx.dust?.(_w.clone(), 2.2); if (isWaterGeo(T.x, T.z)) ctx.fx.splash?.(_w.set(T.x, WATER, T.z), 1.6);
        ctx.havoc?.blast(_w.set(T.x, T.y, T.z), A.R + 2, 160, 26); ctx.crowd?.addDanger?.(_w, 60, 6); ctx.player.shake = 1;
        if (!ctx.player.dead && flat(P, T) < A.R && P.y - T.y < 13) hurt(ev, ctx, A.arm ? 24 : 32, _w, 24);
        crush(ev, ctx, _w.set(T.x, T.y + 5, T.z), A.R * 0.9, 12 + A.R * 0.5);
        bridgeHit(ev, ctx, T);
      }
    }
    if (A.t > w + 1.1) endAttack(ev, ctx, 1.4);
  } else if (A.kind === 'sweep') {
    // pivots to put the tail toward the player, then whips it across the telegraphed arc
    const want = yawOf(S.pos.x - P.x, S.pos.z - P.z);
    if (A.t < w) { A.turn = wrap(want - S.yaw); S.yaw += clamp(A.turn, -dt * 2.3, dt * 2.3); }
    tel.sector.visible = A.t < w + 0.15;
    if (tel.sector.visible) { tel.sector.position.set(S.pos.x, S.pos.y - 5.5 + 1.0, S.pos.z); tel.sector.position.y = Math.max(gy(ctx, S.pos.x, S.pos.z), -4.2) + 0.5; tel.sector.rotation.y = S.yaw + Math.PI; tel.sector.scale.set(36, 1, 36); }
    S.tailCurl = A.t < w ? 0.5 * (A.t / w) : 0.1;
    if (A.t < w) S.tailSwing = -1.1 * (A.t / w);
    else { const k = clamp((A.t - w) / 0.55, 0, 1); S.tailSwing = -1.1 + 2.2 * k * k * (3 - 2 * k); }
    if (!A.done && A.t >= w + 0.25) {
      A.done = true; ctx.fx.explosion(E.model.tailEnd.clone(), 1.3, false); ctx.fx.dust?.(E.model.tailEnd.clone(), 1.6);
      if (isWaterGeo(E.model.tailEnd.x, E.model.tailEnd.z)) ctx.fx.splash?.(_w.set(E.model.tailEnd.x, WATER, E.model.tailEnd.z), 2);
      ctx.havoc?.blast(_w.copy(S.pos).addScaledVector(_u.set(Math.sin(S.yaw), 0, Math.cos(S.yaw)), 22), 24, 120, 24);
      const dx = P.x - S.pos.x, dz = P.z - S.pos.z, d = Math.hypot(dx, dz), da = Math.abs(wrap(yawOf(dx, dz) - (S.yaw + Math.PI)));
      if (!ctx.player.dead && d < 36 && da < 1.13 && P.y - gy(ctx, P.x, P.z) < 18) hurt(ev, ctx, 26, S.pos, 30);
      crush(ev, ctx, E.model.tailEnd, 9, 10); bridgeHit(ev, ctx, E.model.tailEnd);
      ctx.player.shake = 0.8;
    }
    if (A.t > w + 0.85) { tel.sector.visible = false; endAttack(ev, ctx, 1.2); }
  } else if (A.kind === 'roar') {
    S.roar = A.t < w ? A.t / w : Math.max(0, 1 - (A.t - w) / 0.6); S.mandOpen = 1;
    tel.ring.visible = A.t < w; if (tel.ring.visible) { placeFlat(tel.ring, S.pos.x, S.pos.z, 0.6); tel.ring.scale.set(72, 1, 72); }
    if (A.t >= w) {
      if (!A.done) { A.done = true; A.hit = false; ctx.fx.ring?.(_w.copy(S.pos).setY(gy(ctx, S.pos.x, S.pos.z) + 1), new THREE.Color(0.7, 0.9, 1), 70, 1.2, new THREE.Vector3(0, 1, 0)); ctx.crowd?.addDanger?.(S.pos, 120, 8); ctx.player.shake = 1; }
      const R = (A.t - w) * 62; tel.wave.visible = R < 74; placeFlat(tel.wave, S.pos.x, S.pos.z, 1.2); tel.wave.scale.set(R, 1, R); tel.mat.wave.opacity = 0.7 * (1 - R / 80);
      if (!A.hit && !ctx.player.dead && Math.abs(flat(S.pos, P) - R) < 6 && P.y - gy(ctx, P.x, P.z) < 9) { A.hit = true; hurt(ev, ctx, 17, S.pos, 34); }
      if (R > 40 && !A.blast) { A.blast = true; ctx.havoc?.blast(S.pos.clone(), 60, 70, 20); }
    }
    if (A.t > w + 1.3) { tel.wave.visible = false; tel.ring.visible = false; S.roar = 0; S.mandOpen = 0; endAttack(ev, ctx, 1.0); }
  } else if (A.kind === 'charge') {
    if (A.t < w) {
      if (A.t < w - 0.7) { A.yaw = yawOf(T.x - S.pos.x, T.z - S.pos.z); S.yaw += clamp(wrap(A.yaw - S.yaw), -dt * 2.6, dt * 2.6); }
      tel.box.visible = true; tel.box.position.set(S.pos.x, Math.max(gy(ctx, S.pos.x, S.pos.z), -4.2) + 0.5, S.pos.z); tel.box.rotation.y = S.yaw; tel.box.scale.set(20, 1, 86);
      S.pitch = 0.08 * (A.t / w);
    } else {
      tel.box.visible = false;
      const spd = 40, dur = 1.7;
      if (A.t < w + dur) {
        S.pos.x += -Math.sin(S.yaw) * spd * dt; S.pos.z += -Math.cos(S.yaw) * spd * dt; S.speed = spd;
        const zb = arena(ev.data, S.pos.x), lim = zb.zs + (S.phase >= 3 ? 110 : 70);
        if (S.pos.z > lim || S.pos.z < zb.zn - 20) { S.pos.z = clamp(S.pos.z, zb.zn - 20, lim); A.t = w + dur; }
        S.crushT -= dt;
        if (S.crushT <= 0) {
          S.crushT = 0.18;
          _w.set(S.pos.x - Math.sin(S.yaw) * 10, S.pos.y + 1, S.pos.z - Math.cos(S.yaw) * 10);
          if (crush(ev, ctx, _w, 11, 14, _u.set(-Math.sin(S.yaw) * 40, 0, -Math.cos(S.yaw) * 40))) ctx.player.shake = Math.max(ctx.player.shake || 0, 0.5);
          bridgeHit(ev, ctx, _w); ctx.havoc?.blast(_w.clone(), 12, 100, 22); ctx.fx.dust?.(_w.clone().setY(gy(ctx, _w.x, _w.z)), 1.2);
        }
        if (!A.hit && !ctx.player.dead && flat(P, S.pos) < 16 && P.y - S.pos.y < 12) { A.hit = true; hurt(ev, ctx, 30, S.pos, 40); }
      } else {
        S.speed = 0; S.pitch = 0;
        if (!A.done) { A.done = true; S.stagger = 2.4; ctx.mgr.ui.toast('IT OVERRAN', 'Core exposed', 'villain'); ctx.player.shake = 0.9; }
        if (A.t > w + dur + 0.4) endAttack(ev, ctx, 1.4);
      }
    }
  } else if (A.kind === 'throw') {
    const arm = S.arm[0]; arm.speed = 9; arm.open = A.t < 1.0 ? 0.9 : 0.1;
    const src = A.src;
    if (A.t < 1.0) {
      tel.discA.visible = true; placeFlat(tel.discA, src.x, src.z); tel.discA.scale.set(5, 1, 5);
      arm.tgt = _v.set(src.x, src.y + 1, src.z).clone();
      A.lx = P.x; A.lz = P.z;
    } else {
      tel.discA.visible = false;
      if (!A.grab) {
        A.grab = true;
        if (A.veh && ctx.traffic?.damage) ctx.traffic.damage(A.veh, 9999, src.clone(), null, 'giant');
        tel.prop.visible = true; tel.mat.prop.color.setHex(A.veh ? 0x7a2e2e : 0x6a6660);
      }
      const k = clamp((A.t - 1.0) / 0.55, 0, 1);
      if (A.t < w) { arm.tgt = _v.set(S.pos.x - Math.sin(S.yaw) * 14, S.pos.y + 14, S.pos.z - Math.cos(S.yaw) * 14).clone(); tel.prop.position.copy(E.model.arms[0].pos).add(_w.set(0, -1.5, 0)); void k; A.fx = A.lx + (P.x - A.lx) * 0.6; A.fz = A.lz + (P.z - A.lz) * 0.6; A.ly = gy(ctx, A.fx, A.fz); }
      if (A.t >= w - 0.3 && A.t < w + 1.3) { tel.discB.visible = true; placeFlat(tel.discB, A.fx, A.fz); tel.discB.scale.set(9, 1, 9); }
      if (A.t >= w) {
        A.f = (A.f || 0) + dt / 1.25; const f = Math.min(1, A.f);
        arm.tgt = _v.set(S.pos.x - Math.sin(S.yaw) * 20, S.pos.y + 6, S.pos.z - Math.cos(S.yaw) * 20).clone();
        A.from = A.from || tel.prop.position.clone();
        tel.prop.position.set(A.from.x + (A.fx - A.from.x) * f, A.from.y + (A.ly + 1 - A.from.y) * f + Math.sin(f * Math.PI) * 26, A.from.z + (A.fz - A.from.z) * f);
        tel.prop.rotation.x += dt * 4; tel.prop.rotation.z += dt * 3;
        if (f >= 1 && !A.done) {
          A.done = true; tel.prop.visible = false; tel.discB.visible = false;
          _w.set(A.fx, A.ly + 1, A.fz); ctx.fx.explosion(_w.clone(), 2, false); ctx.fx.dust?.(_w.clone(), 2); ctx.havoc?.blast(_w.clone(), 12, 140, 22); ctx.crowd?.addDanger?.(_w, 50, 6);
          if (!ctx.player.dead && flat(P, _w) < 9 && P.y - A.ly < 12) hurt(ev, ctx, 28, _w, 22);
          crush(ev, ctx, _w, 8, 10); bridgeHit(ev, ctx, _w); ctx.player.shake = 0.8;
        }
      }
    }
    if (A.t > w + 1.7) { tel.prop.visible = false; tel.discA.visible = tel.discB.visible = false; endAttack(ev, ctx, 1.2); }
  } else if (A.kind === 'jet') {
    S.mandOpen = 1; S.roar = 0.5;
    const head = E.model.parts.eyeL.clone().add(E.model.parts.eyeR).multiplyScalar(0.5).setY(S.pos.y + 2);
    const L = 95;
    if (A.t < w) {
      if (A.t < w - 0.5) A.yaw = yawOf(P.x - S.pos.x, P.z - S.pos.z);
      tel.box.visible = true; tel.box.position.set(head.x, Math.max(gy(ctx, head.x, head.z), -4.2) + 0.6, head.z); tel.box.rotation.y = A.yaw; tel.box.scale.set(8, 1, L);
      S.yaw += clamp(wrap(A.yaw - S.yaw), -dt * 1.8, dt * 1.8);
    } else {
      tel.box.visible = false; const ft = A.t - w, dur = 1.8;
      const yw = A.yaw + A.sweep * (ft / dur - 0.5);
      tel.beam.visible = ft < dur; tel.beam.position.copy(head); tel.beam.rotation.set(0.0, yw, 0); tel.beam.scale.set(2.4 + Math.sin(A.t * 40) * 0.4, 2.4, L);
      tel.beam.rotation.x = -0.12;
      A.tick = (A.tick || 0) - dt;
      if (A.tick <= 0 && ft < dur) {
        A.tick = 0.25;
        _u.set(-Math.sin(yw), -0.12, -Math.cos(yw)).normalize();
        // closest point on the beam to the player
        _v.copy(P).setY(P.y + 1).sub(head); const s = clamp(_v.dot(_u), 0, L); _w.copy(head).addScaledVector(_u, s);
        if (!ctx.player.dead && _w.distanceTo(_v.copy(P).setY(P.y + 1)) < 5.5) hurt(ev, ctx, 13, head, 8);
        for (let k = 0; k < 3; k++) { _w.copy(head).addScaledVector(_u, rnd(20, L)); _w.y = gy(ctx, _w.x, _w.z); ctx.fx.sparks?.(_w.clone(), new THREE.Color(0.6, 1, 0.3)); ctx.havoc?.blast(_w.clone(), 7, 40, 10); }
        _w.copy(head).addScaledVector(_u, 55); _w.y = gy(ctx, _w.x, _w.z) + 3; crush(ev, ctx, _w, 12, 8);
      }
      if (ft > dur + 0.2) { tel.beam.visible = false; S.mandOpen = 0; S.roar = 0; endAttack(ev, ctx, 1.0); }
    }
  }
}
function endAttack(ev, ctx, rest) {
  const S = ev.ent.s; S.atk = null; S.cd = rest * (S.phase === 3 ? 0.55 : S.phase === 2 ? 0.8 : 1) + rnd(0.2, 1.2);
  hideTele(S); S.tailSwing = 0; S.tailCurl = 0; S.mandOpen = 0;
  for (const a of S.arm) { a.tgt = null; a.open = 0.25; }
}

// ------------------------------------------------------------------ movement / phases
function setPhase(ev, ctx, ph) {
  const S = ev.ent.s; if (ph <= S.phase) return;
  S.phase = ph; ev.data.phase = ph; S.stagger = Math.max(S.stagger, 1.5); S.atk = null; hideTele(S); S.cd = 2;
  ctx.player.shake = 1;
  if (ph === 2) { ctx.hud.banner?.('IT CLIMBS THE BANK'); SAY(ctx, 'It is coming ashore, sir. Expect charges, and it can pick up cars.'); ctx.mgr.ui.toast('PHASE 2', 'The Tidebreaker climbs the bank', 'villain'); }
  else { ctx.hud.banner?.('TIDEBREAKER ENRAGED'); SAY(ctx, 'Its plating is breaking and it is furious. That green spray is acid, keep moving.'); ctx.mgr.ui.toast('PHASE 3', 'The Tidebreaker is enraged', 'villain'); S.rage = 0.01; }
  ev.def.civilWave?.(ev, ctx);
}
function move(ev, ctx, dt) {
  const S = ev.ent.s, P = ctx.player.position, D = ev.data;
  const zb = arena(D, S.pos.x), zc = (zb.zn + zb.zs) / 2;
  let tx, tz, spd;
  if (S.phase === 1) {
    tx = clamp(P.x, D.x - 260, D.x + 260); tz = zc;
    for (const b of D.br) if (!b.down && Math.abs(tx - b.x) < 34) tx = b.x + (tx >= b.x ? 36 : -36);       // never wades through a deck
    spd = 6;
  } else { tx = P.x; tz = clamp(P.z, zb.zn - 12, zb.zs + (S.phase === 3 ? 100 : 60)); spd = S.phase === 3 ? 12 : 9; }
  const dx = tx - S.pos.x, dz = tz - S.pos.z, d = Math.hypot(dx, dz);
  const busy = S.atk && (S.atk.kind !== 'charge' || S.atk.t < S.atk.wind) && S.atk.kind !== 'throw';
  const stag = S.stagger > 0;
  if (!S.atk || S.atk.kind === 'throw' || S.atk.kind === 'jet') {
    // face the player when close, the destination otherwise
    const dp = flat(S.pos, P), want = dp < 60 && !stag ? yawOf(P.x - S.pos.x, P.z - S.pos.z) : yawOf(dx, dz);
    const turn = wrap(want - S.yaw); S.yaw += clamp(turn, -dt * (S.phase === 3 ? 1.5 : 0.9), dt * (S.phase === 3 ? 1.5 : 0.9));
    const walk = d > 14 && !stag && (!S.atk || S.atk.kind !== 'jet') && Math.abs(turn) < 1.2;
    const want_v = walk ? spd : 0;
    S.speed += (want_v - S.speed) * Math.min(1, dt * 1.5);
    const sx = dx / (d || 1), sz = dz / (d || 1), f = _v.set(-Math.sin(S.yaw), 0, -Math.cos(S.yaw));
    const k = Math.max(0, f.x * sx + f.z * sz);
    S.pos.x += f.x * S.speed * k * dt; S.pos.z += f.z * S.speed * k * dt;
  } else if (busy) S.speed += (0 - S.speed) * Math.min(1, dt * 3);
  void busy;
}


// open ground inside an industrial district (Ironworks yards), the one nearest the planned site; null when none qualifies
function industrialSite(ctx, near) {
  let best = null, bd = 1e9;
  for (let i = 0; i < 60; i++) {
    const x = rnd(-1150, -520), z = rnd(460, 1250);
    if (districtOf(x, z) !== 'industrial' || isWaterGeo(x, z)) continue;
    const o = findOpenGround(ctx.world, x, z, 22, 50); if (o.moved < 0 || isWaterGeo(o.x, o.z)) continue;
    const d = Math.hypot(o.x - near.x, o.z - near.z); if (d < bd) { bd = d; best = o; }
  }
  return best;
}

// ------------------------------------------------------------------ type
export default registerType({
  id: 'giant', name: 'GIANT CREATURE', category: 'villain', scale: 'large', spawnable: false, cooldown: 2100,
  par: 420, radius: 420, abandonR: 3200, difficulty: 3,
  rewards: { credits: 1100, components: 12, database: 'tidebreaker_anatomy' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(ev.rewards.credits * (form === 'partial' ? 0.5 : 1)) }; },

  create(ev, ctx, params = {}) {
    // river variant: snap to the water near the planned site (keeping a clear distance from bridges is done in move()).
    // industrial variant: break out of the ground of an Ironworks yard (no river, no bridges)
    let x = clamp(Math.round(ev.pos.x), -1150, 1150), zc = Math.round(riverCenter(x)), ind = false;
    if (params.industrial) { const s = industrialSite(ctx, ev.pos); if (s) { ind = true; x = Math.round(s.x); zc = Math.round(s.z); } }
    if (ind) { ev.pos.set(x, ctx.world.groundHeight(x, zc), zc); ev.mpos.set(x, ev.pos.y + 20, zc); } else { ev.pos.set(x, WATER, zc); ev.mpos.set(x, 20, zc); }
    ev.region = regionOf(x, zc);
    const br = ind ? [] : (ctx.world.layout?.bridges || []).map((b) => ({ x: Math.round(b.x), name: b.name, deckY: b.deckY || 10, hp: 3, down: false }));
    ev.data = { stage: 'warn', goAt: ctx.mgr.time + WARN, x, z: zc, ind, br, down: 0, hits: 0, blind: 0, pb: 0, phase: 1, coreHits: 0, result: null, tLive: 0, civSaved: 0 };
    ev.desc = ind ? 'The ground of the Ironworks is cracking open. Something colossal is breaking out of the yard: break its armor and protect the people nearby.' : 'Something colossal is stirring in the river. Break its armor, protect the bridges and the people on the banks.';
    ev.objectives = [{ id: 'prep', text: (ind ? 'Brace: breakout in ' : 'Brace: surfacing in ') + WARN + ' s', progress: '' }];
    ev.expireAt = 1e12; ev.stats.collateral = 0;
  },
  restore(ev) { ev.data.dead = true; },
  spawn(ev, ctx) { initState(ev, ctx); },
  despawn(ev, ctx) {
    const E = ev.ent, S = E.s;
    if (E.enemy) { E.enemy.alive = false; const i = ctx.enemies.list.indexOf(E.enemy); if (i >= 0) ctx.enemies.list.splice(i, 1); }
    if (S) {
      for (const o of S.tel.all) ctx.scene.remove(o);
      for (const k in S.tel.geo) S.tel.geo[k].dispose();
      for (const k in S.tel.mat) S.tel.mat[k].dispose();
    }
    E.model?.dispose(); E.model = null; E.s = null; E.enemy = null;
    this.release(ev, ctx);
  },
  release(ev, ctx) { if (ev.data.hud) { ev.data.hud = false; ctx.hud.hideBoss(); } },
  onEnd(ev, ctx) {
    this.release(ev, ctx);
    for (const s of ev.ent.subs || []) if (!TERMINAL.has(s.state)) ctx.mgr.cancel(s, 'creature gone');
    ev.stats.civSaved = (ev.ent.subs || []).reduce((a, s) => a + (s.stats?.civSaved || 0), 0);
    ev.stats.civLost = (ev.ent.subs || []).reduce((a, s) => a + (s.stats?.civLost || 0), 0);
  },
  civilWave(ev, ctx) {
    const E = ev.ent, S = E.s; if (!S) return;
    scareCrowd(ctx, S.pos, 220);
    const m = ctx.mgr; if (E.subs.length >= 3 || m.events.length >= m.config.maxLive + 5) return;
    const p = pickRoadSpot(ctx.world, S.pos, 50, 220); if (!p) return;
    const sub = m.create('trapped', p, {}); sub.discovered = true; sub.expireAt = 1e12; sub.fromGiant = ev.id; E.subs.push(sub);
    m.ui.toast('PEOPLE IN DANGER', sub.name, sub.category);
  },

  activate(ev, ctx) {
    const D = ev.data; if (D.stage !== 'warn') return;
    D.stage = 'emerge'; D.tEm = 0; D.hud = true;
    const E = ev.ent, S = E.s; S.yoff = -22; E.model.root.visible = true; ctx.enemies.list.push(E.enemy);
    ev.objectives = [
      { id: 'main', text: 'Bring down the TIDEBREAKER', progress: '' },
      { id: 'plates', text: 'Break all four dorsal plates', optional: true, progress: '0/4' },
      ...(D.ind ? [] : [{ id: 'bridges', text: 'Keep every bridge standing', optional: true }]),
      { id: 'rescue', text: 'Rescue the endangered civilians', optional: true },
      { id: 'fast', text: 'Finish within 420 s', optional: true },
    ];
    ctx.hud.banner?.('TIDEBREAKER'); ctx.hud.alert?.('COLOSSAL SIGNATURE', 'crit', 3);
    SAY(ctx, D.ind ? 'It is tearing out of the yard, sir. Thirty-five meters of armor. Shoot the amber markers, that is where it breaks.' : 'It is surfacing, sir. Thirty-five meters of armor. Shoot the amber markers, that is where it breaks.');
    ctx.hud.showBoss('TIDEBREAKER');
    scareCrowd(ctx, ev.pos, 260);
    bus.emit('bigevent:assist', { id: ev.type, pos: { x: ev.pos.x, y: ev.pos.y, z: ev.pos.z } });
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (D.dead) { m.cancel(ev, 'lost on reload'); return; }
    if (D.stage === 'warn') {
      const left = Math.ceil(D.goAt - m.time);
      m.setObj(ev, 'prep', { text: `Brace: ${D.ind ? 'breakout' : 'surfacing'} in ${Math.max(0, left)} s` });
      if (left <= 0 && !ctx.player.dead) { if (!ev.spawned) m._spawn(ev); m.activate(ev); }
      return;
    }
    if (!ev.spawned || ev.state !== 'active' || !E.s) return;
    D.tLive += dt;
    ev.mpos.set(E.s.pos.x, E.s.pos.y + 20, E.s.pos.z);
    if (ctx.player.dead && D.stage !== 'done') { this.end(ev, ctx, 'lost'); return; }
    const done = E.subs.filter((s) => s.state === 'completed').length;
    m.setObj(ev, 'rescue', { progress: E.subs.length ? `${done}/${E.subs.length}` : '', done: E.subs.length > 0 && E.subs.every((s) => TERMINAL.has(s.state)) && done === E.subs.length });
    m.setObj(ev, 'plates', { progress: `${D.pb}/4`, done: D.pb >= 4 });
    const frac = Math.max(0, E.s.core) / E.s.coreMax;
    m.setObj(ev, 'main', { progress: D.stage === 'fight' ? `core ${Math.round(frac * 100)}% · phase ${D.phase}` : '' });
    if (D.stage === 'fight' && D.tLive > LIMIT) {
      if (1 - frac >= NEED_DMG) { D.stage = 'retreat'; D.tr = 0; E.s.atk = null; hideTele(E.s); SAY(ctx, 'It is breaking off and sinking back into the river, sir. We hurt it badly.'); }
      else this.end(ev, ctx, 'lost');
    }
  },

  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, S = E.s, M = E.model;
    if (!S || !M || D.stage === 'warn') return;
    const P = ctx.player.position;
    S.t += dt; S.headAt.set(P.x, P.y + 2, P.z);
    const stage = D.stage;
    if (stage === 'emerge') {
      D.tEm += dt; const k = clamp(D.tEm / EMERGE, 0, 1), e = k * k * (3 - 2 * k);
      S.yoff = -22 * (1 - e); S.speed = 0; S.exposed = false;
      if (Math.random() < dt * 5) { spill(ev, ctx, S.pos.x + rnd(-14, 14), S.pos.z + rnd(-14, 14), 2.2 * (1 - k * 0.5)); if (D.ind && Math.random() < dt * 2) { ctx.fx.debris?.(_w.set(S.pos.x + rnd(-10, 10), ctx.world.groundHeight(S.pos.x, S.pos.z), S.pos.z + rnd(-10, 10)), 1.4); crush(ev, ctx, S.pos, 16, 10); } }
      ctx.player.shake = Math.max(ctx.player.shake || 0, 0.25 * (1 - k) * Math.max(0, 1 - flat(S.pos, P) / 260));
      if (k >= 1) { D.stage = 'fight'; S.cd = 2.2; ctx.hud.alert?.('IT IS COMING FOR YOU', 'crit', 2); ev.def.civilWave(ev, ctx); ev.def.civilWave(ev, ctx); }
    } else if (stage === 'fight') {
      move(ev, ctx, dt);
      S.stagger = Math.max(0, S.stagger - dt);
      for (const k of ['roarCd', 'chargeCd', 'throwCd', 'jetCd']) S[k] = Math.max(0, (S[k] ?? 6) - dt);
      if (S.atk) tickAttack(ev, ctx, dt);
      else if (S.stagger <= 0) { S.cd -= dt; if (S.cd <= 0) { const k = pickAttack(ev, ctx); if (k) startAttack(ev, ctx, k); else S.cd = 1; } }
      // phases
      const frac = Math.max(0, S.core) / S.coreMax, pb = platesBroken(S);
      const ph = (pb >= 3 || frac < 0.35) ? 3 : (pb >= 2 || frac < 0.7) ? 2 : 1;
      if (ph > S.phase) setPhase(ev, ctx, ph);
      S.rage += ((S.phase === 3 ? 1 : 0) - S.rage) * Math.min(1, dt * 1.5);
      // the body wades through facades on the shore
      S.crushT -= dt;
      if (S.phase >= 2 && S.crushT <= 0 && !isWaterGeo(S.pos.x, S.pos.z)) { S.crushT = 0.4; _w.set(S.pos.x - Math.sin(S.yaw) * 7, S.pos.y + 2, S.pos.z - Math.cos(S.yaw) * 7); crush(ev, ctx, _w, 11, 9); }
      S.scareT -= dt; if (S.scareT <= 0) { S.scareT = 6; scareCrowd(ctx, S.pos, 140); }
      // the core slit is exposed after two plates, or while it recovers
      S.exposed = pb >= 2 || S.stagger > 0;
      ctx.hud.setBoss(E.enemy.health / E.max);
    } else if (stage === 'dying') {
      S.collapse += dt; const k = clamp(S.collapse / 6, 0, 1);
      S.speed = 0; S.exposed = false; S.rage *= 0.96; S.arm[0].tgt = _w.set(S.pos.x + 8, gy(ctx, S.pos.x, S.pos.z) + 1, S.pos.z - 10).clone(); S.arm[1].tgt = _w.set(S.pos.x - 8, gy(ctx, S.pos.x, S.pos.z) + 1, S.pos.z - 10).clone();
      S.speed = 0; S.tailCurl = -0.8 * k; S.mandOpen = 0.8; S.marks = false;
      S.yoff = -7 * k; S.pitch = 0.22 * k; S.roll = Math.sin(S.collapse * 1.5) * 0.04;
      M.mat.eye.emissiveIntensity = 3 * (1 - k); M.mat.glow.emissiveIntensity *= 1 - k * 0.7;
      if (Math.random() < dt * 4) { const ids = Object.keys(M.parts); const c = M.parts[ids[(Math.random() * ids.length) | 0]]; ctx.fx.explosion(c.clone(), rnd(1, 2), false); ctx.fx.smoke?.(c.clone(), _v.set(0, 5, 0), 3, 0.4, 0.05); }
      if (Math.random() < dt * 3) spill(ev, ctx, S.pos.x + rnd(-12, 12), S.pos.z + rnd(-12, 12), 1.5);
      ctx.player.shake = Math.max(ctx.player.shake || 0, 0.2);
      if (S.collapse > 6.5) { ctx.fx.explosion(S.pos.clone(), 4, true); this.end(ev, ctx, 'won'); }
    } else if (stage === 'retreat') {
      D.tr += dt; S.speed = 2; S.marks = false; S.yoff = -22 * clamp(D.tr / 6, 0, 1); S.exposed = false;
      if (Math.random() < dt * 5) spill(ev, ctx, S.pos.x + rnd(-14, 14), S.pos.z + rnd(-14, 14), 2);
      const zb = arena(D, S.pos.x), zc = (zb.zn + zb.zs) / 2; S.pos.z += clamp(zc - S.pos.z, -1, 1) * 8 * dt; S.yaw += clamp(wrap(yawOf(0, 1) - S.yaw), -dt, dt);
      if (D.tr > 6.5) this.end(ev, ctx, 'partial');
    }
    // ground / waterline: body rides on its feet
    let fy = 0, n = 0; for (const L of M.legs) if (L.init) { fy += L.foot.y; n++; }
    const base = (n ? fy / n : S.floorY(S.pos.x, S.pos.z)) + 12.5;
    S.pos.y += ((base + S.yoff) - S.pos.y) * Math.min(1, dt * (stage === 'emerge' ? 20 : 4));
    S.water = isWaterGeo(S.pos.x, S.pos.z) ? WATER + 0.1 : 0;
    S.marks = S.marks !== false && stage === 'fight' && flat(S.pos, P) < 420;
    if (stage === 'fight') S.marks = flat(S.pos, P) < 420;
    for (let i = 0; i < 2; i++) { if (!S.arm[i]) S.arm[i] = {}; }
    M.update(dt, S);
    const e = E.enemy; e.position.copy(S.pos);
  },

  end(ev, ctx, result) {
    const m = ctx.mgr, D = ev.data; if (D.result) return; D.result = result; D.stage = 'done';
    if (result === 'won') {
      if (D.pb >= 4) m.setObj(ev, 'plates', { done: true });
      if (!D.down) m.setObj(ev, 'bridges', { done: true });
      if (m.time - ev.tAct <= 420) m.setObj(ev, 'fast', { done: true });
      m.setObj(ev, 'main', { done: true });
    }
    this.release(ev, ctx);
    if (result === 'lost') m.fail(ev, 'creature wins'); else m.complete(ev, result === 'partial' ? 'partial' : 'creature down');
  },
  onComplete(ev, form, st, ctx) { SAY(ctx, form === 'partial' ? 'It slipped back under, sir. It will be back, and so will the river.' : 'The Tidebreaker is down, sir. Scans of the carcass are going to the database.'); },
  onFail(ev, reason, ctx) { SAY(ctx, 'The creature has the river, sir. Fall back and regroup.'); },
});

// ---------------------------------------------------------------------------
// Short cinematic interactions between the player and the Free Roam heroes.
// None of them takes control away from the player (no camera cuts, no input
// lock): each is a 1-3 s burst of effects + a real gameplay consequence.
//   save     a hero blinks in front of the player when his health is low and a threat is close:
//            shield burst, nearby shots erased, the nearest foe shoved away, a slice of health back
//   combo    player and hero hit the same foe within 1.2 s: a combined strike (shockwave + extra damage)
//   toss     Thor / Captain America hurl a foe toward the player; hitting it within 3.5 s pays a bonus
//   shield   a foe the hero fights gets an energy shield only the player's blows can break; when it
//            pops, the hero lands a finisher on it (never past the kill-gate floor)
//   hold     a hero catches a falling slab above a rescue / accident event and holds it while the
//            player works (the event's clock is extended)
//   giant    a hero that joins a major event (bigevent:assist) is announced (hero:met kind 'ally')
// Hooks into the damage path through host.inter (see host.js: patched enemies._damage).
// Dev: window.__GAME__.heroes.inter.force('save' | 'combo' | 'toss' | 'shield' | 'hold' | 'giant')
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { bus } from '../bus.js';
import { t } from '../../i18n/index.js';
import { grant } from '../events/rewards.js';
import { regionOf } from '../events/spawner.js';
import { isLive } from '../events/registry.js';
import { flat, groundOk } from './spots.js';
import { NAMES, INT_LINES } from './lines.js';
import { FLOOR } from './host.js';

const CD = { save: 110, combo: 9, toss: 28, shield: 55, hold: 90, giant: 120 };
const WIN_COMBO = 1.2, WIN_TOSS = 3.5, SHIELD_HP = 55, SHIELD_LIFE = 14;
const _v = new THREE.Vector3(), _w = new THREE.Vector3();

export class Interactions {
  constructor(dir) {
    this.dir = dir; this.D = dir.D; this.host = dir.host;
    this.cd = { save: 20, combo: 0, toss: 12, shield: 30, hold: 20, giant: 0 };
    this.stats = { save: 0, combo: 0, toss: 0, tossBonus: 0, shield: 0, shieldBreak: 0, hold: 0, giant: 0, lockMax: 0 };
    this.shields = [];   // { e, hp, t, mesh }
    this.holds = [];     // { slab, E, ev, t, ... }
    this.fxs = [];       // { mesh, t, dur, kind }
    this.group = new THREE.Group(); this.group.name = 'hero-interactions'; dir.scene.add(this.group);
    this.acc = 0; this.seen = new Set();
    this.enabled = true;
    this.host.inter = this;
    this._offA = bus.on('bigevent:assist', (e) => this._bigAssist(e));
  }
  // drop every running interaction (props, shields, absorb window)
  clear() {
    for (const s of this.shields) this._dropShield(s, true);
    this.shields.length = 0;
    for (const h of this.holds) { h.slab.removeFromParent(); h.slab.geometry.dispose(); h.slab.material.dispose(); }
    this.holds.length = 0;
    for (const f of this.fxs) f.undo?.();
    this.fxs.length = 0;
  }
  dispose() {
    this._offA?.();
    if (this.host.inter === this) this.host.inter = null;
    this.clear();
    this.group.removeFromParent();
  }

  get now() { return this.host.cityT; }
  _bark(id, k) { this.host.bark(id, INT_LINES[k], NAMES[id].toUpperCase()); }
  _toast(a, b) { this.D.living?.ui.toast(t(a), b ? t(b) : '', 'special'); }
  _heroes() { return this.dir.active.filter((E) => !E.roam && E.ally.hp > 0 && !E.pending); }
  _ring(pos, color, R = 7, dur = 0.6) { this.dir.fx.ring?.(pos.clone(), new THREE.Color(color), R, dur); this.dir.fx.flash?.(pos.clone(), color, 1.6, 0.18); }

  // ------------------------------------------------------------------ damage hook (host.js)
  // called for every enemies._damage: `byHero` while Battle.update runs (gate on). Returns the amount to apply (0 blocks the hit).
  hit(e, amt, byHero) {
    if (!this.enabled) return amt;
    const now = this.now;
    // a shielded foe: heroes cannot touch it, the player's blows break the shield first
    const s = e._sh;
    if (s && s.hp > 0) {
      if (byHero) return 0;
      s.hp -= amt; s.flash = 0.2;
      if (s.hp <= 0) this._shieldPop(s);
      return 0;
    }
    if (byHero) { e._ih = now; }
    else {
      e._ip = now;
      if (e._tossed && now - e._tossed < WIN_TOSS) {   // hit a foe the ally threw at you: bonus
        e._tossed = 0; this.stats.tossBonus++;
        this._toast('THROWN TARGET', 'ASSIST BONUS');
        grant({ credits: 20 }, 60, this.D.living?.sink);
        this.dir.fx.sparks?.(e.position.clone());
        return amt * 1.8;
      }
    }
    // combined strike: the other side hit this foe within the window
    const other = byHero ? e._ip : e._ih;
    if (other && now - other < WIN_COMBO && this.cd.combo <= 0) this._combo(e, byHero);
    return amt;
  }

  // ------------------------------------------------------------------ frame
  update(dt) {
    if (!this.enabled) return;
    for (const k in this.cd) if (this.cd[k] > 0) this.cd[k] -= dt;
    this._updFx(dt); this._updShields(dt); this._updHolds(dt);
    if ((this.acc += dt) < 0.5) return;
    this.acc = 0;
    const P = this.D.player;
    if (P.dead) return;
    this._autoSave(); this._autoToss(); this._autoShield(); this._autoHold(); this._autoGiant();
  }

  // ---- save: the hero steps in when the player is about to go down
  _threat(pp, R = 40) {
    let best = null, bd = R;
    for (const e of this.D.enemies.list) {
      if (!e.alive || e.ally || !e.position || e.pool === 'civ' || e.practice || e.kind === 'vehicle') continue;
      const d = e.position.distanceTo(pp); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  _autoSave() {
    const P = this.D.player;
    if (this.cd.save > 0 || P.health / P.def.stats.maxHealth > 0.3) return;
    const th = this._threat(P.position); if (!th) return;
    const E = this._heroes().filter((x) => !x.far && flat(x.ally.position, P.position) < 75).sort((a, b) => flat(a.ally.position, P.position) - flat(b.ally.position, P.position))[0];
    if (E) this.save(E, th);
  }
  save(E = null, th = null) {
    const P = this.D.player, pp = P.position;
    E = E || this._heroes()[0]; if (!E) return false;
    th = th || this._threat(pp, 90);
    const a = E.ally, h = a.hero;
    this.cd.save = CD.save; this.stats.save++;
    // blink between the threat and the player
    const dir = th ? _v.copy(th.position).sub(pp).setY(0).normalize() : _v.set(Math.sin(P.yaw || 0), 0, Math.cos(P.yaw || 0)).multiplyScalar(-1);
    const x = pp.x + dir.x * 5, z = pp.z + dir.z * 5, y = Math.max(this.D.world.supportHeight(x, z, pp.y + 2), pp.y - 1);
    this._ring(a.position.clone().setY(a.position.y + 1), 0x9fd8ff, 5, 0.4);
    a.position.set(x, y, z); a.air = false; a.vy = 0; E.routine.cancel?.();
    h.heading = Math.atan2(-dir.x, -dir.z); h.state = 'ready';
    this._ring(a.position.clone().setY(a.position.y + 1), 0x9fd8ff, 9, 0.7);
    // shield burst around the player (damageAbsorb: the suit's own absorb hook), erase nearby shots, shove the foe back, give health back
    const old = P.damageAbsorb, f = { kind: 'abs', t: 0, dur: 2.2 };
    const mine = function (amt, from) { return f.t < f.dur ? 0 : old ? old.call(this, amt, from) : amt; };
    P.damageAbsorb = mine; f.undo = () => { if (P.damageAbsorb === mine) P.damageAbsorb = old; };
    this.fxs.push(f);
    for (const s of this.D.enemies.shots || []) if (s.life > 0 && s.mesh.position.distanceTo(pp) < 45) { s.life = 0; s.mesh.visible = false; }
    if (th) { _w.copy(th.position).sub(pp).setY(0.4).normalize(); th.knock ? th.knock(_w, 1.2, 'melee') : th.vel?.addScaledVector(_w, 25); if ('stun' in th) th.stun = Math.max(th.stun, 1.5); }
    P.health = Math.min(P.def.stats.maxHealth, P.health + P.def.stats.maxHealth * 0.22);
    this._bark(E.id, 'save'); this._toast('ALLY INTERCEPT', NAMES[E.id]);
    bus.emit('hero:met', { id: E.id, name: NAMES[E.id], kind: 'ally', region: regionOf(pp.x, pp.z), pos: { x: a.position.x, z: a.position.z } });
    return true;
  }

  // ---- combo
  _combo(e, byHero) {
    this.cd.combo = CD.combo; this.stats.combo++;
    const p = e.position.clone();
    this._ring(p, 0xffd27a, 10, 0.55);
    this.dir.fx.explosion?.(p.clone(), 0.8, false);
    _w.copy(p).sub(this.D.player.position).setY(0.5).normalize();
    e.knock?.(_w, 1.1, 'melee');
    const bonus = (e.maxHealth || 100) * 0.3;
    const g = this.host.gate, orig = this.D.enemies._origDamage || null;
    // the extra strike is the pair's: the hero side may not push a foe under the gate floor, the player side may finish it
    let amt = bonus;
    if (byHero) amt = Math.min(bonus, Math.max(0, e.health - (e.maxHealth || e.health) * FLOOR));
    if (amt > 0) { const on = g.on; g.on = false; this.host.inter = null; try { this.D.enemies._damage(e, amt, p); } finally { g.on = on; this.host.inter = this; } }
    const E = this._heroes().sort((a, b) => flat(a.ally.position, p) - flat(b.ally.position, p))[0];
    if (E) this._bark(E.id, 'combo');
    this._toast('COMBINED STRIKE', E ? NAMES[E.id] : '');
    void orig;
  }

  // ---- toss: Thor / Cap throw a foe at the player
  _autoToss() {
    if (this.cd.toss > 0) return;
    const P = this.D.player.position;
    for (const E of this._heroes()) {
      if (E.id !== 'thor' && E.id !== 'cap') continue;
      const a = E.ally, tg = a.target;
      if (!tg?.alive || !tg.position || flat(a.position, P) > 55 || flat(a.position, tg.position) > 12 || tg.kind === 'boss' || tg._sh) continue;
      const f0 = tg.maxHealth || 0; if (f0 && tg.health <= f0 * (FLOOR + 0.1)) continue;
      if (this.toss(E, tg)) return;
    }
  }
  toss(E = null, tg = null) {
    const P = this.D.player.position;
    E = E || this._heroes().find((x) => x.id === 'thor' || x.id === 'cap'); if (!E) return false;
    tg = tg || E.ally.target || this.D.enemies.list.find((e) => e.alive && !e.ally && e.position && e.kind !== 'boss' && e.pool !== 'civ'); if (!tg) return false;
    this.cd.toss = CD.toss; this.stats.toss++;
    _w.copy(P).sub(tg.position).setY(0.9).normalize();
    tg.knock ? tg.knock(_w, 1.5, 'melee') : tg.vel?.addScaledVector(_w, 26);
    if (tg.knockV) tg.knockV.addScaledVector(_w, 14);
    tg._tossed = this.now;
    E.ally.hero.heading = Math.atan2(-_w.x, -_w.z);
    this._ring(tg.position.clone(), 0xffffff, 6, 0.4);
    this._bark(E.id, 'toss');
    return true;
  }

  // ---- shield: a foe only the player can crack
  _autoShield() {
    if (this.cd.shield > 0 || this.shields.length) return;
    const P = this.D.player.position;
    for (const E of this._heroes()) {
      const a = E.ally, tg = a.target;
      if (!tg?.alive || !tg.position || tg._sh || flat(a.position, P) > 55 || tg.position.distanceTo(P) > 70 || tg.kind === 'boss' || tg.kind === 'vehicle') continue;
      const f0 = tg.maxHealth || 0; if (f0 && tg.health <= f0 * (FLOOR + 0.25)) continue;
      if (this.shield(E, tg)) return;
    }
  }
  shield(E = null, tg = null) {
    E = E || this._heroes().find((x) => x.ally.target?.alive) || this._heroes()[0]; if (!E) return false;
    tg = tg || E.ally.target || this.D.enemies.list.find((e) => e.alive && !e.ally && !e.noAlly && e.position && e.kind !== 'boss' && e.pool !== 'civ'); if (!tg || tg._sh) return false;
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(Math.max(2.3, (tg.radius || 1.2) * 1.8), 18, 12), new THREE.MeshBasicMaterial({ color: 0x66e0ff, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.group.add(mesh);
    const s = { e: tg, hp: SHIELD_HP, t: SHIELD_LIFE, mesh, flash: 0, hero: E };
    tg._sh = s; this.shields.push(s);
    this.cd.shield = CD.shield; this.stats.shield++;
    this._toast('ENERGY SHIELD', 'BREAK IT: ' + NAMES[E.id].toUpperCase() + ' WAITS');
    return s;
  }
  _updShields(dt) {
    for (let i = this.shields.length - 1; i >= 0; i--) {
      const s = this.shields[i], e = s.e;
      s.t -= dt; s.flash = Math.max(0, s.flash - dt);
      if (!e.alive || s.t <= 0 || s.hp <= 0) { this._dropShield(s); this.shields.splice(i, 1); continue; }
      s.mesh.position.copy(e.position);
      s.mesh.material.opacity = 0.22 + 0.18 * Math.min(1, s.hp / SHIELD_HP) + s.flash * 1.5;
      s.mesh.scale.setScalar(1 + Math.sin(this.now * 8) * 0.03);
    }
  }
  _dropShield(s, silent = false) {
    s.e._sh = null; s.mesh.removeFromParent(); s.mesh.geometry.dispose(); s.mesh.material.dispose();
    void silent;
  }
  _shieldPop(s) {
    const e = s.e;
    this.stats.shieldBreak++;
    this._ring(e.position.clone(), 0x66e0ff, 9, 0.6);
    this.dir.fx.sparks?.(e.position.clone());
    const E = s.hero?.active ? s.hero : this._heroes()[0];
    if (E) {
      this._bark(E.id, 'shield');
      // the finisher: the hero's strike lands right away (gate-limited: never the killing blow)
      const g = this.host.gate, on = g.on; g.on = true; this.host.inter = null;
      try { this.D.enemies._damage(e, (e.maxHealth || 100) * 0.35, e.position.clone()); } finally { g.on = on; this.host.inter = this; }
      this._ring(E.ally.position.clone().setY(E.ally.position.y + 1.2), 0xffd27a, 6, 0.4);
      const dir = _w.copy(e.position).sub(E.ally.position).setY(0.3).normalize();
      e.knock?.(dir, 1.3, 'melee');
    }
    this._toast('SHIELD BROKEN', 'ALLY FINISHER');
    grant({ credits: 25 }, 60, this.D.living?.sink);
  }

  // ---- hold: a slab falls over a rescue event, the hero catches it
  _autoHold() {
    if (this.cd.hold > 0 || this.holds.length) return;
    const L = this.D.living, P = this.D.player.position; if (!L) return;
    for (const ev of L.events) {
      if (!ev.spawned || !isLive(ev.state) || (ev.category !== 'rescue' && ev.category !== 'accident') || this.seen.has(ev.id)) continue;
      if (flat(ev.pos, P) > 70) continue;
      const E = this._heroes().filter((x) => flat(x.ally.position, ev.pos) < 110).sort((a, b) => flat(a.ally.position, ev.pos) - flat(b.ally.position, ev.pos))[0];
      if (!E) continue;
      this.seen.add(ev.id);
      if (Math.random() < 0.5) continue;
      if (this.hold(E, ev)) return;
    }
  }
  hold(E = null, ev = null) {
    const L = this.D.living, W = this.D.world;
    ev = ev || L?.events.find((e) => e.spawned && isLive(e.state)); if (!ev) return false;
    E = E || this._heroes()[0]; if (!E) return false;
    const a = E.ally;
    // the spot under the slab: open ground a few metres off the event centre
    let sp = null;
    for (let i = 0; i < 20 && !sp; i++) { const an = Math.random() * 6.283, r = 6 + Math.random() * 6, x = ev.pos.x + Math.cos(an) * r, z = ev.pos.z + Math.sin(an) * r; if (groundOk(W, x, z)) sp = { x, z, y: W.groundHeight(x, z) }; }
    sp = sp || { x: ev.pos.x, z: ev.pos.z, y: W.groundHeight(ev.pos.x, ev.pos.z) };
    const slab = new THREE.Mesh(new THREE.BoxGeometry(9, 1.6, 6), new THREE.MeshStandardMaterial({ color: 0x77706a, roughness: 0.9, metalness: 0.1 }));
    slab.position.set(sp.x, sp.y + 24, sp.z); slab.rotation.set(0.12, Math.random() * 3, 0.08);
    this.group.add(slab);
    this.cd.hold = CD.hold; this.stats.hold++;
    E.routine.cancel?.(); E.routine.set('patrol');
    this.holds.push({ slab, E, ev, sp, t: 0, phase: 'fall', hold: 9 });
    this._toast('FALLING DEBRIS', NAMES[E.id].toUpperCase());
    return true;
  }
  _updHolds(dt) {
    for (let i = this.holds.length - 1; i >= 0; i--) {
      const H = this.holds[i], a = H.E.ally, h = a.hero, sl = H.slab;
      H.t += dt;
      if (!H.E.active) { sl.removeFromParent(); this.holds.splice(i, 1); continue; }
      if (H.phase === 'fall') {
        // free fall to 5.5 m over the spot; the hero blinks under it as it comes down
        sl.position.y = Math.max(H.sp.y + 3.6, sl.position.y - (6 + H.t * 14) * dt);
        sl.rotation.z += dt * 0.5;
        if (H.t > 0.15 && !H.blink) { H.blink = true; this._ring(a.position.clone().setY(a.position.y + 1), 0x9fd8ff, 5, 0.4); a.position.set(H.sp.x, H.sp.y, H.sp.z); a.air = false; a.vy = 0; this._ring(a.position.clone().setY(a.position.y + 1), 0x9fd8ff, 8, 0.6); }
        if (sl.position.y <= H.sp.y + 3.7) { H.phase = 'hold'; H.t = 0; this._ring(sl.position.clone(), 0xffd27a, 9, 0.6); this.dir.fx.dust?.(sl.position.clone(), 1.5); this._bark(H.E.id, 'hold'); }
      } else if (H.phase === 'hold') {
        H.E.routine.set?.('patrol'); a._stop?.(dt); h.state = 'ready'; h.lookTarget = null;
        a.position.x = H.sp.x; a.position.z = H.sp.z;
        sl.position.set(H.sp.x, a.position.y + 3.1 + Math.sin(H.t * 9) * 0.04, H.sp.z);
        sl.rotation.x += (0 - sl.rotation.x) * dt * 3; sl.rotation.z += (0 - sl.rotation.z) * dt * 3;
        if (H.ev && isLive(H.ev.state)) H.ev.expireAt = Math.max(H.ev.expireAt, this.D.living.time + 60);   // the clock is paused while the hero holds
        if (H.t > H.hold || !H.ev || !isLive(H.ev.state)) { H.phase = 'drop'; H.t = 0; H.ev && (H.ev.stats.collateral = Math.max(0, (H.ev.stats.collateral || 0) - 1)); grant({ credits: 30 }, 60, this.D.living?.sink); }
      } else {
        // set it down aside and let it fade
        sl.position.x += dt * 3; sl.position.y = Math.max(H.sp.y + 0.8, sl.position.y - dt * 6);
        sl.scale.multiplyScalar(1 - dt * 0.9);
        if (H.t > 1.4) { sl.removeFromParent(); sl.geometry.dispose(); sl.material.dispose(); this.holds.splice(i, 1); }
      }
    }
  }

  // ---- giant / major events
  _bigAssist(e) { this._big = { pos: e?.pos, id: e?.id, t: 0 }; }
  _autoGiant() {
    const B = this._big; if (!B || !B.pos) return;
    B.t += 0.5;
    if (B.t > 90) { this._big = null; return; }
    const P = this.D.player.position;
    for (const E of this._heroes()) {
      if (E.routine.st !== 'assist' || this.seen.has('g' + E.id + B.id) || flat(E.ally.position, B.pos) > 70) continue;
      this.seen.add('g' + E.id + B.id);
      this.stats.giant++;
      this._bark(E.id, 'giant'); this._toast('ALLY JOINS THE FIGHT', NAMES[E.id]);
      bus.emit('hero:met', { id: E.id, name: NAMES[E.id], kind: 'ally', region: regionOf(P.x, P.z), pos: { x: E.ally.position.x, z: E.ally.position.z } });
      return;
    }
  }
  giant(pos = null) {
    const P = this.D.player.position;
    pos = pos || { x: P.x + 60, y: 0, z: P.z };
    const E = this._heroes()[0]; if (!E) return false;
    E.routine.assist({ x: pos.x, y: pos.y || 0, z: pos.z }, 30);
    E.ally.position.set(pos.x - 20, this.D.world.groundHeight(pos.x - 20, pos.z), pos.z);
    this._big = { pos, id: 'giant', t: 0 };
    return true;
  }

  // ---- fx ticker (the absorb window of `save`)
  _updFx(dt) {
    for (let i = this.fxs.length - 1; i >= 0; i--) {
      const f = this.fxs[i]; f.t += dt;
      if (f.t >= f.dur) { f.undo?.(); this.fxs.splice(i, 1); }
    }
  }

  force(kind, ...a) { return this[kind]?.(...a) || false; }
  snapshot() { return { ...this.stats, shields: this.shields.length, holds: this.holds.length }; }
}

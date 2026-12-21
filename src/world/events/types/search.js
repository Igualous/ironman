// ---------------------------------------------------------------------------
// SEARCH operations (investigate family; not the 'TRACE THE SIGNAL' scan lead):
// a search circle marks where the target might be. Scan clues (objects or witnesses, hover next to
// them) and the circle shrinks around the real location; when it is small enough the target is
// revealed and the operation turns into the final act of the variant:
//   vehicle  a suspect vehicle with armed guards   -> defeat the guards
//   hideout  a wanted criminal and his bodyguards  -> take them down
//   loot     stolen goods stashed under guard      -> secure every crate
//   missing  a missing person held by two captors  -> free them and carry them to the ambulance bay
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { crewTick, setBhv } from '../crime/crew.js';
import { civSet, civTick } from '../crime/civ.js';
import { makeZone, dropZone, carryTick } from '../crime/carry.js';
import { findOpenGround } from '../crime/ground.js';
import { comment } from '../crime/aftermath.js';
import { ri, rf, lvl, pickW, hold, setMk, d2, disc, dropMesh, foes, alive, tintCar, GREY_M } from './mm.js';

const VARIANTS = {
  vehicle: { name: 'FIND THE SUSPECT VEHICLE', desc: 'A vehicle used in a robbery was last seen somewhere inside the marked area. Follow the clues to find it.', credits: 140, look: 'gang' },
  hideout: { name: 'FIND THE HIDDEN CRIMINAL', desc: 'A wanted criminal went to ground inside the marked area. Follow the clues and corner him.', credits: 150, look: 'merc' },
  loot: { name: 'FIND THE STOLEN GOODS', desc: 'Stolen equipment is stashed somewhere inside the marked area. Follow the clues and recover it.', credits: 135, look: 'robber' },
  missing: { name: 'FIND THE MISSING PERSON', desc: 'Someone vanished inside the marked area. Follow the clues and bring them back safely.', credits: 160, look: 'gang' },
};
const R0 = 280, R_END = 55;
const GEO = new THREE.OctahedronGeometry(1.4);
const M_OPEN = new THREE.MeshBasicMaterial({ color: 0xb8c4ff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const M_DONE = new THREE.MeshBasicMaterial({ color: 0x5dffa8, transparent: true, opacity: 0.3, depthWrite: false, fog: false });
const CRATE = new THREE.BoxGeometry(2.2, 2.2, 2.2), CRATE_M = new THREE.MeshStandardMaterial({ color: 0x6c5a8a, roughness: 0.7 });
const SCAN_T = 1.8;

export default registerType({
  id: 'search', name: 'SEARCH OPERATION', category: 'investigate', scale: 'small',
  weight: 0.9, cooldown: 150, par: 150, radius: 200, abandonR: 1000, difficulty: 1,
  regions: { tech: 1.4, suburb: 1.3, industrial: 1.2, residential: 1.1, commercial: 1, financial: 0.8, leisure: 0.8, tower: 0.6 },
  time: (h) => (h >= 17 || h < 6 ? 1.2 : 1),
  rewards: { credits: 140, components: 2, blueprint: 'field_sensors', database: 'search_methods' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(VARIANTS[ev.data.v].credits * (0.9 + 0.12 * lvl(ev))) }; },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 360, 1000),

  create(ev, ctx, params = {}) {
    const v = params.v || pickW({ vehicle: 2, hideout: 2, loot: 1.5, missing: 1.4 }), V = VARIANTS[v], L = lvl(ev);
    const total = L === 1 ? 3 : 4;
    const a = rf(0, 6.28), off = rf(0.3, 0.55) * R0;
    const D = ev.data = {
      v, total, k: 0, c0: { x: ev.pos.x, z: ev.pos.z }, tgt: { x: ev.pos.x + Math.cos(a) * off, z: ev.pos.z + Math.sin(a) * off },
      clues: [], revealed: false, t: 0, limit: 420, guards: 2 + L, crates: 3, got: [], saved: false, hp: 0,
    };
    for (let i = 0; i < total; i++) {
      const aa = a + 0.9 + i * (6.28 / total) + rf(-0.3, 0.3), r = rf(0.25, 0.8) * R0 * (1 - i / total * 0.45);
      const o = findOpenGround(ctx.world, D.c0.x + Math.cos(aa) * r, D.c0.z + Math.sin(aa) * r, 2, 40);
      D.clues.push({ x: o.x, z: o.z, got: false, wit: i % 2 === 1 });
    }
    ev.name = V.name; ev.desc = V.desc; ev.radius = R0 * 0.9;
    ev.objectives = [
      { id: 'search', text: 'Scan the clues to shrink the search area', progress: `0/${total}` },
      { id: 'final', text: v === 'missing' ? 'Free the missing person and carry them to the ambulance bay' : v === 'loot' ? 'Secure the stolen goods' : v === 'vehicle' ? 'Defeat the guards at the vehicle' : 'Take down the criminal and his guards', progress: '', hidden: true },
      { id: 'fast', text: 'Finish within 180 s of engaging', optional: true },
    ];
  },
  restore(ev) { ev.data.clues.forEach((c) => { c.hold = 0; }); },

  spawn(ev, ctx) {
    const D = ev.data, E = ev.ent, A = ctx.actors;
    E.objs = []; E.wits = []; E.guards = []; E.crates = []; E.t = 0; E.cr = R0; E.cx = D.c0.x; E.cz = D.c0.z;
    this._circle(ev, ctx, true);
    D.clues.forEach((c, i) => {
      if (c.wit) {
        const w = A.civilian(); w.position.set(c.x, ctx.world.groundHeight(c.x, c.z) + 1, c.z); civSet(w, c.got ? 'watch' : 'wave'); w.bystander = true; E.wits[i] = w; E.objs[i] = null;
      } else {
        const m = new THREE.Mesh(GEO, c.got ? M_DONE : M_OPEN); m.position.set(c.x, ctx.world.groundHeight(c.x, c.z) + 3, c.z); ctx.scene.add(m); E.objs[i] = m; E.wits[i] = null;
      }
    });
    if (D.revealed && !D.saved) this._final(ev, ctx);
  },
  despawn(ev, ctx) {
    const E = ev.ent, D = ev.data, A = ctx.actors;
    for (const o of E.objs || []) if (o) ctx.scene.remove(o);
    for (const w of E.wits || []) if (w) A.release(w);
    this._dropFinal(ev, ctx);
    dropMesh(ctx, E.circle);
    E.circle = null; E.objs = []; E.wits = [];
    void D;
  },
  _dropFinal(ev, ctx) {
    const E = ev.ent, D = ev.data, A = ctx.actors;
    if (E.guards?.length) D.guards = alive(E.guards);
    for (const g of E.guards || []) A.release(g);
    if (E.car) A.release(E.car);
    if (E.vic) A.release(E.vic);
    for (const c of E.crates || []) if (c) ctx.scene.remove(c.group);
    dropZone(ctx, E.zone);
    E.guards = []; E.car = null; E.vic = null; E.crates = []; E.zone = null; E.carrying = null;
  },
  _circle(ev, ctx, init = false) {
    const D = ev.data, E = ev.ent;
    const f = D.revealed ? 1 : D.k / D.total, R = R0 + (R_END - R0) * f;
    const cx = D.c0.x + (D.tgt.x - D.c0.x) * f, cz = D.c0.z + (D.tgt.z - D.c0.z) * f;
    if (!E.circle) E.circle = disc(ctx, cx, cz, R, 0xb8c4ff, null, 0.9);
    E.tr = R; E.tx = cx; E.tz = cz;
    if (init) { E.cr = R; E.cx = cx; E.cz = cz; E.circle.scale.setScalar(R); E.circle.position.set(cx, ctx.world.groundHeight(cx, cz) + 0.6, cz); }
  },
  _final(ev, ctx) {
    const D = ev.data, E = ev.ent, A = ctx.actors, V = VARIANTS[D.v];
    const o = findOpenGround(ctx.world, D.tgt.x, D.tgt.z, 4, 60); D.tgt = { x: o.x, z: o.z };
    E.guards = foes(ctx, o.x, o.z, D.v === 'vehicle' ? D.guards : Math.max(1, D.guards - (D.v === 'missing' ? 1 : 0)), 5, 14, V.look, { leader: D.v === 'hideout' });
    for (const g of E.guards) setBhv(g, ev.state === 'active' ? 'fight' : 'idle');
    if (D.v === 'vehicle') { const c = A.car('sedan'); A.place(c, o.x, o.z, null, 1.1); c.label = 'SUSPECT VEHICLE'; tintCar(c, GREY_M); E.car = c; }
    if (D.v === 'missing') {
      const c = A.civilian({ style: 'victim' }); c.position.set(o.x + 2, ctx.world.groundHeight(o.x, o.z) + 1, o.z + 2); civSet(c, 'wave'); c.home = c.position.clone(); c.fear = 0; E.vic = c;
      E.zone = makeZone(ctx, o.x + 48, o.z + 20, 9);
    }
    if (D.v === 'loot') for (let i = 0; i < D.crates; i++) {
      const g = new THREE.Mesh(CRATE, CRATE_M), a = i * 2.1 + 0.4; g.position.set(o.x + Math.cos(a) * 4, ctx.world.groundHeight(o.x, o.z) + 1.1, o.z + Math.sin(a) * 4); ctx.scene.add(g);
      E.crates.push({ group: g, position: g.position, done: !!D.got[i], hold: 0 }); if (D.got[i]) g.visible = false;
    }
  },

  activate(ev) { for (const g of ev.ent.guards || []) if (g.alive) setBhv(g, 'fight'); },

  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, p = ctx.player.position, m = ctx.mgr, act = ev.state === 'active';
    if (!E.objs) return;
    E.t += dt;
    // circle eases towards its new size / centre
    if (E.circle) {
      const k = Math.min(1, dt * 1.6);
      E.cr += (E.tr - E.cr) * k; E.cx += (E.tx - E.cx) * k; E.cz += (E.tz - E.cz) * k;
      E.circle.scale.setScalar(E.cr); E.circle.position.set(E.cx, ctx.world.groundHeight(E.cx, E.cz) + 0.6, E.cz); E.circle.rotation.y += dt * 0.25;
    }
    D.clues.forEach((c, i) => {
      const o = E.objs[i], w = E.wits[i];
      if (o) { o.rotation.y += dt * 1.4; o.scale.setScalar(1 + Math.sin(E.t * 3 + i) * 0.1); }
      if (w) civTick(ctx, w, dt, ev.pos);
      if (c.got || !act) return;
      const pos = o ? o.position : w.position;
      if (hold(c, dt, pos.distanceTo(p) < (o ? 13 : 9), SCAN_T)) {
        c.got = true; D.k++;
        if (o) o.material = M_DONE; else civSet(w, 'watch');
        ctx.fx.ring?.(pos.clone(), new THREE.Color(0.7, 0.8, 1), 12, 0.6);
        m.setObj(ev, 'search', { progress: `${D.k}/${D.total}`, done: D.k >= D.total });
        m.ui.toast(c.wit ? 'WITNESS TALKED' : 'CLUE FOUND', D.k >= D.total ? 'The target is pinned down.' : 'The search area just got smaller.', 'investigate');
        this._circle(ev, ctx);
        if (D.k >= D.total) { D.revealed = true; this._reveal(ev, ctx); }
      }
    });
    // final act
    if (!D.revealed) return;
    for (const g of E.guards || []) if (g.alive) crewTick(ctx, g, dt, { range: 105 });
    if (E.vic) civTick(ctx, E.vic, dt, ev.pos);
    if (D.v === 'loot' && act) E.crates.forEach((c, i) => {
      if (c.done) return;
      if (hold(c, dt, c.position.distanceTo(p) < 10, 2)) { c.done = true; D.got[i] = true; c.group.visible = false; ctx.fx.sparks?.(c.position.clone()); m.ui.toast('CRATE SECURED', `${D.got.filter(Boolean).length}/${D.crates}`, 'investigate'); }
    });
    if (D.v === 'missing' && E.vic && act) {
      const done = carryTick(ctx, ev, [E.vic], E.zone, dt, () => alive(E.guards) === 0);
      if (done.length) { D.saved = true; ev.stats.civSaved = 1; }
    }
  },
  _reveal(ev, ctx) {
    const D = ev.data, E = ev.ent;
    this._final(ev, ctx);
    ev.pos.set(D.tgt.x, ctx.world.groundHeight(D.tgt.x, D.tgt.z), D.tgt.z);
    const o = ev.objectives.find((q) => q.id === 'final'); if (o) o.hidden = false;
    ctx.hud?.jarvis?.('Target located, sir. Marking it now.');
    void E;
  },

  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent, act = ev.state === 'active';
    if (act) D.t += dt;
    if (!ev.spawned || !E.objs) { if (!D.revealed) { const f = D.k / D.total; ev.pos.set(D.c0.x + (D.tgt.x - D.c0.x) * f, ev.pos.y, D.c0.z + (D.tgt.z - D.c0.z) * f); } return; }
    if (!D.revealed) {
      const f = D.k / D.total; ev.pos.x = D.c0.x + (D.tgt.x - D.c0.x) * f; ev.pos.z = D.c0.z + (D.tgt.z - D.c0.z) * f; ev.pos.y = ctx.world.groundHeight(ev.pos.x, ev.pos.z);
      ev.radius = Math.max(60, R0 * (1 - f * 0.7));
      const nxt = D.clues.findIndex((c) => !c.got);
      const tp = nxt >= 0 ? (E.objs[nxt]?.position || E.wits[nxt]?.position || ev.pos) : ev.pos;
      setMk(ev, nxt >= 0 && act ? { x: ev.pos.x, y: ev.pos.y, z: ev.pos.z } : ev.pos, 14); void tp;
    } else {
      const gl = alive(E.guards), tgt = D.v === 'missing' && gl === 0 ? (E.carrying ? E.zone : E.vic?.position) : D.v === 'loot' ? E.crates.find((c) => !c.done)?.position : E.guards.find((g) => g.alive)?.position;
      setMk(ev, tgt || ev.pos, 10);
    }
    if (!act) return;
    if (D.t > D.limit) { m.fail(ev, 'the trail went cold'); return; }
    if (!D.revealed) return;
    const gl = alive(E.guards);
    const fin = () => { m.setObj(ev, 'final', { done: true }); if (D.t <= 180) m.setObj(ev, 'fast', { done: true }); comment(m, 'crime', ev); };
    if (D.v === 'vehicle' || D.v === 'hideout') {
      m.setObj(ev, 'final', { progress: `${gl} left` });
      if (gl === 0) { fin(); m.complete(ev, D.v === 'vehicle' ? 'vehicle found' : 'cornered'); }
    } else if (D.v === 'loot') {
      const n = D.got.filter(Boolean).length; m.setObj(ev, 'final', { progress: `${n}/${D.crates}` });
      if (n >= D.crates) { fin(); m.complete(ev, 'recovered'); }
    } else if (D.v === 'missing') {
      m.setObj(ev, 'final', { progress: gl ? `${gl} captors left` : 'carry them out' });
      if (D.saved) { fin(); m.complete(ev, 'rescued'); }
    }
  },
});
void ri;

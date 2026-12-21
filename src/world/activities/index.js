// ---------------------------------------------------------------------------
// Activities: races, gymkhanas, arenas, tech tests, collectibles, secrets,
// achievements, cosmetics and the Stark Database. One entry point wired from
// main.js (createActivities) -> update(dt) / key(code) / markers(list).
// ---------------------------------------------------------------------------
import { bus } from '../bus.js';
import { livingSave } from '../events/save.js';
import { applyCosmetics } from '../events/perks.js';
import { actSave } from './save.js';
import { ActUI } from './ui.js';
import { ActEngine } from './engine.js';
import { Collectibles } from './collect.js';
import { Tracker } from './tracker.js';
import { Achievements, setGroups, setCtx } from './achievements.js';
import { applyExtras, grantCosmetic } from './cosmetics.js';
import { StarkDatabase } from '../database/index.js';
import { initVillainProgress } from '../reputation/vprogress.js';
import { SUITS } from '../../suits.js';
import { abilityIdFor, abilityMeta } from '../../combat/abilities.js';

export function createActivities({ scene, world, player, enemies, hud, living, input, suitUnlocked, missionsDone, sink }) {
  const ui = new ActUI();
  const engine = new ActEngine({ scene, world, player, enemies, hud, ui, sink });
  const collect = new Collectibles({ scene, world, player, ui, sink });
  collect.engineRunning = () => !!engine.run;
  const tracker = new Tracker({ player, world, enemies });
  const ach = new Achievements({ ui, sink, player });
  setGroups(engine.defs);
  setCtx({ suitsUnlocked: () => SUITS.filter((s) => suitUnlocked(s.id)).length });
  const db = new StarkDatabase({
    engine, collect, ach, player, living, suits: SUITS, suitUnlocked, missionsDone,
    abilityName: (s) => { try { return abilityMeta(abilityIdFor(s))?.name || ''; } catch { return ''; } },
  });
  const S = () => actSave.data.stats;

  initVillainProgress();
  bus.on('vprog:reward', ({ title, name, lines }) => { ui.toast(title, name, lines, '#ff4fd0'); ach.dirty = true; });
  bus.on('kill', ({ enemy }) => engine.onKill(enemy));
  bus.on('activity:done', (r) => {
    if (r.kind === 'arena' && r.dmg < 1 && r.medal) S().nodmg = (S().nodmg || 0) + 1;
    if (r.group === 'test') S().tests++;
    ach.check();
  });
  bus.on('event:complete', ({ ev, time }) => {
    const s = ev.stats || {}, st = S();
    st.events++; st.civ += s.civSaved || 0;
    if ((s.civSaved || 0) > 0 && !s.civLost) st.civClean++;
    if (!s.collateral) st.cleanCol = (st.cleanCol || 0) + 1;
    if (ev.type === 'chase') st.vehicles++;
    if (ev.def?.par && time != null && time < ev.def.par * 0.75) st.fastEv = (st.fastEv || 0) + 1;
    actSave.touch();
  });
  // events/manager.js stays untouched: observe its completion from the outside
  if (living && !living.__actWrapped) {
    living.__actWrapped = true;
    const orig = living.complete.bind(living);
    living.complete = (ev, ...rest) => {
      const wasLive = ev.state === 'available' || ev.state === 'awaiting' || ev.state === 'active';
      const time = living.time - (ev.tAct ?? ev.t0);
      orig(ev, ...rest);
      if (wasLive && ev.state === 'completed') bus.emit('event:complete', { ev, time });
    };
  }

  let acc = 0;
  const api = {
    ui, engine, collect, tracker, ach, db,
    get blocking() { return db.open; },
    update(dt) {
      tracker.update(dt); engine.update(dt); collect.update(dt); ach.update(dt);
      acc += dt; if (acc > 0.5) { acc = 0; applyCosmetics(player); applyExtras(player); }
    },
    key(code) {
      if (db.open) return db.key(code);
      if (code === 'F2') { db.toggle(true); return true; }
      if (code === 'KeyK' && engine.run) { engine.abort('CANCELLED'); return true; }
      if (code === 'KeyE' && !player.indoors && !player.dead) { S().abilities++; bus.emit('ability', { suit: player.def.id }); }
      return false;
    },
    markers(list) { return engine.markers(list); },
    openDatabase() { db.toggle(true); },
    flush() { actSave.flush(); },
    suspend() { engine.abort('LEFT FREE ROAM'); actSave.flush(); },
    debug: {
      complete: (id, time) => engine.debugComplete(id, time),
      collect: (id) => collect.collect(id),
      discover: (id) => collect.discover(id),
      list: () => engine.defs.map((d) => d.id),
      reload: () => { actSave.reload(); },
      reset: () => { actSave.reset(); },
      data: () => actSave.data,
      checkAch: () => ach.check(),
      grant: (id) => grantCosmetic(id),
      tp: (id) => { const d = engine.byId.get(id); if (d) player.position.set(d.start.x - 30, d.start.y, d.start.z); return !!d; },
      nearestCollectible: () => collect.items.filter((i) => !collect.got(i.id) && i.hidden !== 2).sort((a, b) => Math.hypot(a.x - player.position.x, a.z - player.position.z) - Math.hypot(b.x - player.position.x, b.z - player.position.z))[0],
    },
  };
  addEventListener('pagehide', () => actSave.flush());
  void livingSave;
  return api;
}

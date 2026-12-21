// Achievements: tiered (bronze/silver/gold), by category, some secret.
// Progress is derived from stats/records every second and on bus events, so
// nothing needs per-system wiring. Rewards are R&D + cosmetics (visual only).
import { bus } from '../bus.js';
import { livingSave } from '../events/save.js';
import { POIS } from '../../city/districts.js';
import { actSave } from './save.js';
import { COLLECTIBLES, COLLECT_CATS } from './defs.js';
import { grantCosmetic } from './cosmetics.js';
import { vdb, villainsDefeated, basesDone, bestLevel, heroesMet, heroMet, HERO_IDS } from '../reputation/vprogress.js';
import { DEFS, VILLAIN_IDS } from '../villains/defs.js';

const TIER = ['BRONZE', 'SILVER', 'GOLD'];
export const ACH_CATS = { exploration: 'EXPLORATION', flight: 'FLIGHT', combat: 'COMBAT', rescue: 'RESCUE', heroes: 'HEROES & VILLAINS', armor: 'ARMOR & TECH', secret: 'SECRET' };
const D = () => actSave.data, ST = () => actSave.data.stats, L = () => livingSave.data;
let RGRP = {};      // id -> group (filled by index)
export const setGroups = (defs) => { RGRP = Object.fromEntries(defs.map((d) => [d.id, d.group])); };
const byGroup = (g) => Object.entries(D().records).filter(([id]) => RGRP[id] === g).map(([, r]) => r);
const completedTypes = (ids) => ids.reduce((a, t) => a + (L().completed[t] || 0), 0);
const ctx = { suitsUnlocked: () => 1 };
export const setCtx = (c) => Object.assign(ctx, c);

// [id, cat, name, desc(goal n), metric, goals[3], reward cosmetic on last tier]
const T = (id, cat, name, desc, metric, goals, cos, one) => ({ id, cat, name, desc, metric, goals, cos, one });
const FIRST_NAME = { gunmetal: 'Cold Contract', vantage: 'Grounded Hunter', arclight: 'Lights Out', bastion: 'Walls Come Down', tetrad: 'Peer Review', nightjar: 'Into the Light' };
const HERO_NAME = { cap: 'Standing Ovation', thor: 'Thunder Overhead', widow: 'Quiet Handshake', hawk: 'Clean Shot Waves', spider: 'Web Overhead', hulk: 'Gamma Footprints' };
const HERO_FULL = { cap: 'the shield-bearing vanguard', thor: 'the storm bearer', widow: 'the infiltration agent', hawk: 'the master archer', spider: 'the rooftop acrobat', hulk: 'the green colossus' };
export const ACHIEVEMENTS = [
  T('ex_dist', 'exploration', 'Neighbourhood Watch', 'Visit {0} districts', () => D().seen.districts.length, [3, 5, 7], 'accent_jade'),
  T('ex_poi', 'exploration', 'Cartographer', 'Visit {0} points of interest', () => D().seen.pois.length, [8, 18, POIS.length], 'accent_obsidian'),
  T('ex_river', 'exploration', 'River Rat', 'Fly along {0} stretches of the river', () => D().seen.river.length, [4, 8, 10]),
  T('ex_parks', 'exploration', 'Green Thumb', 'Visit {0} of the great parks', () => D().seen.parks.length, [1, 2, 3]),
  T('ex_secret', 'exploration', 'Hidden Places', 'Discover {0} secret locations', () => Object.keys(D().secrets).length, [1, 2, 4], 'shot_azure'),
  T('fl_dist', 'flight', 'Long Haul', 'Cover {0} km of distance', () => Math.floor(ST().dist / 1000), [20, 100, 500]),
  T('fl_time', 'flight', 'Frequent Flyer', 'Spend {0} minutes in flight', () => Math.floor(ST().flightT / 60), [10, 60, 240]),
  T('fl_speed', 'flight', 'Sound Barrier', 'Reach {0} m/s', () => Math.floor(ST().maxSpeed), [100, 200, 300], 'trail_solar'),
  T('fl_noland', 'flight', 'Cloud Nine', 'Stay airborne {0} s without landing', () => Math.floor(ST().noLand), [120, 300, 900]),
  T('fl_race', 'flight', 'Racer', 'Finish {0} races', () => byGroup('race').reduce((a, r) => a + r.runs, 0), [1, 5, 15], 'trail_aurora'),
  T('fl_gold', 'flight', 'Podium Regular', 'Earn {0} gold medals in races', () => byGroup('race').filter((r) => r.medal === 'gold').length, [1, 4, 7], 'trail_plasma'),
  T('fl_gym', 'flight', 'Showman', 'Complete {0} gymkhanas', () => byGroup('gymkhana').filter((r) => r.medal).length, [1, 4, 7]),
  T('cb_kills', 'combat', 'Hostile Environment', 'Defeat {0} enemies', () => ST().kills, [10, 100, 500], 'finish_chrome'),
  T('cb_drone', 'combat', 'Drone Hunter', 'Down {0} drones', () => ST().drones, [10, 50, 200]),
  T('cb_boss', 'combat', 'Giant Slayer', 'Defeat {0} bosses', () => ST().bosses, [1, 3, 10]),
  T('cb_combo', 'combat', 'Chain Reaction', 'Chain {0} kills in a row', () => ST().combo, [3, 6, 10], 'shot_violet'),
  T('cb_nodmg', 'combat', 'Untouchable', 'Clear {0} arenas without damage', () => ST().nodmg || 0, [1, 2, 4], 'accent_chrome'),
  T('cb_ability', 'combat', 'Special Delivery', 'Use special abilities {0} times', () => ST().abilities, [10, 50, 200]),
  T('cb_suits', 'combat', 'Wardrobe', 'Fly {0} different armors', () => D().seen.suits.length, [2, 5, 8]),
  T('rs_civ', 'rescue', 'Good Samaritan', 'Rescue {0} civilians', () => ST().civ, [1, 10, 40], 'trail_ice'),
  T('rs_clean', 'rescue', 'Clean Sweep', 'Finish {0} emergencies with no civilian lost', () => ST().civClean, [1, 5, 15]),
  T('rs_fast', 'rescue', 'First Responder', 'Resolve {0} emergencies in record time', () => ST().fastEv || 0, [1, 5, 12]),
  T('rs_nocol', 'rescue', 'Careful Hands', 'Finish {0} activities with no collateral damage', () => ST().cleanCol || 0, [1, 5, 15]),
  T('rs_events', 'rescue', 'On Call', 'Complete {0} city events', () => ST().events, [3, 15, 50]),
  T('hv_vill', 'heroes', 'Crimefighter', 'Stop {0} criminal operations', () => completedTypes(['gang', 'gangop', 'gangbase', 'minivillain', 'convoy', 'investigate', 'datacache', 'towerfire', 'holdup', 'chase']), [1, 5, 15], 'trail_crimson'),
  T('hv_met', 'heroes', 'Known Adversaries', 'Encounter {0} named antagonists', () => L().villains.length, [1, 3, 6]),
  T('hv_veh', 'heroes', 'Pursuit Specialist', 'Intercept {0} vehicles', () => ST().vehicles, [1, 5, 15]),
  T('ar_unlock', 'armor', 'Armory', 'Unlock {0} armors', () => ctx.suitsUnlocked(), [3, 6, 10], 'trail_midnight'),
  T('ar_tests', 'armor', 'Test Pilot', 'Complete {0} Stark technology tests', () => byGroup('test').filter((r) => r.medal || r.runs).length, [1, 4, 8], 'finish_satin'),
  T('ar_comp', 'armor', 'Parts Bin', 'Hold {0} components', () => L().rewards.components, [5, 25, 100]),
  T('ar_collect', 'armor', 'Curator', 'Catalogue {0} collectibles', () => Object.keys(D().collected).length, [10, 26, COLLECTIBLES.length], 'finish_pearl'),
  T('ar_cats', 'armor', 'Specialist Library', 'Collect from {0} categories', () => new Set(Object.keys(D().collected).map((id) => COLLECTIBLES.find((c) => c[0] === id)?.[1])).size, [3, 6, Object.keys(COLLECT_CATS).length], 'shot_green'),
  // villains, bases and heroes (data from reputation/vprogress.js, fed by the villain:* / hero:met bus events)
  ...VILLAIN_IDS.map((id) => T(`vf_${id}`, 'heroes', FIRST_NAME[id], `Defeat ${DEFS[id].name} for the first time`, () => (vdb().vil[id]?.def > 0 ? 1 : 0), [1, 1, 1], undefined, true)),
  T('vl_all', 'heroes', 'Rogues Gallery', 'Defeat {0} different named villains', villainsDefeated, [1, 3, 6]),
  T('vl_grudge', 'heroes', 'Old Grudge', 'Defeat a villain at threat level {0}', bestLevel, [3, 4, 5]),
  T('vl_bases', 'heroes', 'Demolition Crew', 'Deactivate {0} villain bases', basesDone, [1, 3, 6]),
  T('hr_met', 'heroes', 'Friends in High Places', 'Cross paths with {0} independent heroes', heroesMet, [1, 3, 5]),
  ...HERO_IDS.map((id) => T(`hm_${id}`, 'heroes', HERO_NAME[id], `Meet ${HERO_FULL[id]} on the streets`, () => (heroMet(id) ? 1 : 0), [1, 1, 1], undefined, true)),
  // secret: shown as ??? until unlocked
  T('sx_all', 'secret', 'Off the Grid', 'Find every secret location', () => (Object.keys(D().secrets).length >= 4 ? 1 : 0), [1, 1, 1]),
  T('sx_gold', 'secret', 'Perfect Lap', 'Gold medal on every race', () => (byGroup('race').filter((r) => r.medal === 'gold').length >= 7 ? 1 : 0), [1, 1, 1]),
  T('sx_tour', 'secret', 'Grand Tourist', 'Gold medal on the Grand City Tour', () => (D().records.r_grand?.medal === 'gold' ? 1 : 0), [1, 1, 1]),
  T('sx_all52', 'secret', 'Completionist', 'Catalogue every collectible', () => (Object.keys(D().collected).length >= COLLECTIBLES.length ? 1 : 0), [1, 1, 1]),
  T('sx_iron', 'secret', 'Hold the Line', 'Clear the Ironworks assault without a scratch', () => (D().records.a_iron?.hist?.some((h) => h.dmg === 0 && h.m) ? 1 : 0), [1, 1, 1]),
];
for (const a of ACHIEVEMENTS) { a.secret = a.cat === 'secret'; a.tiers = a.secret || a.one ? 1 : 3; }
export const tierOf = (a) => D().ach[a.id]?.tier || 0;
export const valueOf = (a) => { try { return a.metric() || 0; } catch { return 0; } };
export const totalTiers = () => ACHIEVEMENTS.reduce((s, a) => s + a.tiers, 0);
export const doneTiers = () => ACHIEVEMENTS.reduce((s, a) => s + tierOf(a), 0);

export class Achievements {
  constructor({ ui, sink, player }) { Object.assign(this, { ui, sink, player }); this._acc = 0; this.dirty = true; for (const e of ['collect', 'secret', 'activity:done', 'kill', 'event:complete', 'villain:defeated', 'villain:escaped', 'hero:met']) bus.on(e, () => { this.dirty = true; }); }
  check(silent = false) {
    for (const a of ACHIEVEMENTS) {
      const have = tierOf(a); if (have >= a.tiers) continue;
      const v = valueOf(a);
      let t = have;
      while (t < a.tiers && v >= a.goals[t]) t++;
      if (t > have) {
        D().ach[a.id] = { tier: t, at: Date.now() }; actSave.touch();
        if (!silent) for (let k = have; k < t; k++) this._unlock(a, k);
      }
    }
    this.dirty = false;
  }
  _unlock(a, k) {
    const cr = [60, 140, 320][k] * (a.secret ? 2 : 1);
    this.sink?.rnd?.(cr);
    const extra = [`+${cr} R&D`];
    if (k === a.tiers - 1 && a.cos && grantCosmetic(a.cos)) extra.push('NEW COSMETIC UNLOCKED');
    this.ui.toast(a.secret ? 'SECRET ACHIEVEMENT' : `ACHIEVEMENT · ${TIER[k]}`, a.name, [a.desc.replace('{0}', a.goals[k]), ...extra], ['#d88a4a', '#d6e2ee', '#ffd24a'][a.secret ? 2 : k]);
    bus.emit('achievement', { id: a.id, tier: k + 1 });
    actSave.flush();
  }
  update(dt) { this._acc += dt; if (this._acc > 1.5) { this._acc = 0; this.check(); } }
}

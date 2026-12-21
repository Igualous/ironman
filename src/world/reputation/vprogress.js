// ---------------------------------------------------------------------------
// Villain / base / hero progression. Consumes the bus contract (src/world/contracts.md):
//   villain:appeared | villain:defeated | villain:escaped | hero:met
// and turns it into: database dossiers (livingSave.data.vdb), fame + original headlines,
// one-off rewards (components, intel leads) and the data that achievements.js reads.
// Every key is created with ??= so saves from before this system load untouched.
// ---------------------------------------------------------------------------
import { bus } from '../bus.js';
import { livingSave } from '../events/save.js';
import { record, placeName } from './news.js';
import { apply as repApply, fame } from './rep.js';
import { DEFS, VILLAIN_IDS } from '../villains/defs.js';

export const ARCH = {
  gunmetal: 'Heavy gunship · arms contractor', vantage: 'Fast air raider · bounty hunter', arclight: 'Power-grid saboteur · energy caster',
  bastion: 'Walking siege platform · ground assault', tetrad: 'Gadget scientist · turret and mine control', nightjar: 'Stealth assassin · smoke and recon drones',
};
export const BASES = {
  gunmetal: 'GUNMETAL ARMS SHED', vantage: 'VANTAGE HANGAR', arclight: 'ARCLIGHT PLATFORM',
  bastion: 'BASTION OUTPOST', tetrad: 'TETRAD LABORATORY', nightjar: 'NIGHTJAR TOWER',
};
export const HERO_IDS = ['cap', 'thor', 'widow', 'hawk', 'spider', 'hulk'];
export const HERO_ROLE = { cap: 'Tactical vanguard', thor: 'Storm bearer', widow: 'Infiltration agent', hawk: 'Precision marksman', spider: 'Rooftop acrobat', hulk: 'Gamma powerhouse' };
export const KIND_LABEL = { patrol: 'ON PATROL', fight: 'IN A FIGHT', rescue: 'RESCUING CIVILIANS', rooftop: 'ON A ROOFTOP', ally: 'AS AN ALLY' };
// lead chain: beating one villain hands you intel on the next one you have not met
const CHAIN = ['gunmetal', 'vantage', 'nightjar', 'arclight', 'bastion', 'tetrad'];
// one-off bonus components (rewards.js already pays credits/components per event; this is the first-time extra)
const FIRST = { gunmetal: 3, vantage: 3, nightjar: 4, arclight: 4, bastion: 5, tetrad: 5 };
const BASE_BONUS = 4;

export function vdb() {
  const d = livingSave.data, v = (d.vdb ??= {});
  v.vil ??= {}; v.bases ??= {}; v.heroes ??= {}; v.claimed ??= {}; v.leads ??= {};
  return v;
}
const clockOf = () => Math.round(livingSave.data.clock || 0);
const vrow = (id) => (vdb().vil[id] ??= { enc: 0, def: 0, esc: 0, bestLvl: 0, open: false, first: null, last: null, region: null });
const brow = (id) => (vdb().bases[id] ??= { found: false, done: false, raids: 0, abandoned: 0, region: null, at: null });
export const metVillain = (id) => (vdb().vil[id]?.enc || 0) > 0 || (vdb().vil[id]?.def || 0) > 0 || (vdb().vil[id]?.esc || 0) > 0;
export const villainsDefeated = () => VILLAIN_IDS.filter((id) => vdb().vil[id]?.def > 0).length;
export const basesDone = () => VILLAIN_IDS.filter((id) => vdb().bases[id]?.done).length;
export const bestLevel = () => Math.max(0, ...VILLAIN_IDS.map((id) => vdb().vil[id]?.bestLvl || 0));
export const heroesMet = () => Object.keys(vdb().heroes).length;
export const heroMet = (id) => !!vdb().heroes[id];
export const hasLead = (id) => !!vdb().leads[id] || metVillain(id);

// threat level shown in the dossier: what it will come back with (villain.js bumps it on every settle)
export const threatLevel = (id) => livingSave.data.vil?.[id]?.level || 0;
// arc stage of the villain's base (villainbase.js writes it): dormant | trace | base | done
export function baseStage(id) {
  const a = livingSave.data.vil?.[id]?.arc, b = vdb().bases[id];
  if (b?.done || a?.done) return 'done';
  return a?.stage || 'dormant';
}

function claim(key, fn) { const c = vdb().claimed; if (c[key]) return false; c[key] = clockOf() + 1; /* +1: clock 0 must still read as claimed */ fn(); livingSave.touch(); return true; }
function addComponents(n) { livingSave.data.rewards.components += n; }
function grantOnce(list, id) { if (id && !list.includes(id)) { list.push(id); return true; } return false; }
const say = (title, name, lines) => bus.emit('vprog:reward', { title, name, lines });

function unlockNextLead() {
  const nxt = CHAIN.find((id) => !metVillain(id) && !vdb().leads[id]);
  if (!nxt) return null;
  vdb().leads[nxt] = clockOf() + 1;
  return nxt;
}

// ---- consumers -------------------------------------------------------------
function onAppeared(e) {
  if (!e?.id) return;
  const v = vrow(e.id), f = fame();
  v.enc++; v.open = true; v.first ??= clockOf(); v.last = clockOf(); v.region = e.region || v.region;
  delete vdb().leads[e.id];
  if (v.enc === 1) { f.stats.villains++; }
  record({ kind: 'op', cls: 'partial', tone: 'mixed', sym: 'bolt', head: '{0} spotted over {1}', args: [e.name || e.id.toUpperCase(), placeName(e.region)], region: e.region, type: 'villain' });
}
function settleRow(e) {
  const v = vrow(e.id);
  if (!v.open) v.enc++;
  v.open = false; v.first ??= clockOf(); v.last = clockOf(); v.region = e.region || v.region;
  return v;
}
function onDefeated(e) {
  if (!e?.id) return;
  const v = settleRow(e), f = fame(), name = e.name || e.id.toUpperCase();
  const fightLvl = Math.max(1, livingSave.data.vil?.[e.id]?.level || 1);   // villain.js already bumped it
  v.def++; v.bestLvl = Math.max(v.bestLvl, fightLvl);
  if (e.base) {
    const b = brow(e.id); b.found = true; b.done = true; b.at = clockOf(); b.region = e.region || b.region; b.raids++;
    f.stats.ops++; f.stats.big++;
    repApply(26 + (e.civSaved || 0) * 3 - (e.collateral || 0) * 5, 'large', 'base');
    claim('base_' + e.id, () => {
      addComponents(BASE_BONUS);
      grantOnce(livingSave.data.rewards.blueprints, `${e.id}_base_schematic`);
      grantOnce(livingSave.data.rewards.database, `${e.id}_base_intel`);
      say('BASE DEACTIVATED', BASES[e.id] || name, [`+${BASE_BONUS} COMPONENTS`, 'BASE SCHEMATIC ARCHIVED']);
    });
  } else {
    repApply(16 + fightLvl * 2 + (e.civSaved || 0) * 3 - (e.collateral || 0) * 5, 'medium', 'villain');
    const bits = [];
    if (e.civSaved) bits.push(`${e.civSaved} civilians saved`);
    if (e.collateral) bits.push(`${e.collateral} structures/vehicles damaged`);
    record({ kind: 'op', cls: 'success', sym: 'shield', head: '{0} brought down over {1}', args: [name, placeName(e.region)], region: e.region, type: 'villain', sub: bits.join(' · ') });
  }
  f.stats.villains++; f.stats.ops++;
  claim('first_' + e.id, () => {
    const n = FIRST[e.id] || 3, lines = [`+${n} COMPONENTS`];
    addComponents(n);
    const nx = unlockNextLead();
    if (nx) lines.push(`INTEL ON ${DEFS[nx].name} FILED`);
    say('THREAT NEUTRALIZED', `${name} · ${DEFS[e.id].title}`, lines);
  });
  livingSave.touch();
}
function onEscaped(e) {
  if (!e?.id) return;
  const v = settleRow(e), f = fame(), name = e.name || e.id.toUpperCase();
  v.esc++;
  if (e.base) { const b = brow(e.id); b.found = true; b.abandoned++; b.raids++; b.region = e.region || b.region; b.at ??= clockOf(); }
  f.stats.escaped++;
  repApply(e.base ? -3 : -7, 'small', 'escape');
  if (!e.base) record({ kind: 'op', cls: 'escape', sym: 'run', head: '{0} slips away from {1}', args: [name, placeName(e.region)], region: e.region, type: 'villain' });
  livingSave.touch();
}
const HERO_HEAD = {
  fight: '{0} joins the fight in {1}', rescue: '{0} seen helping civilians in {1}',
  rooftop: '{0} keeps watch over {1}', patrol: '{0} patrols {1}', ally: '{0} stands with you in {1}',
};
function onHero(e) {
  if (!e?.id) return;
  const H = vdb().heroes, first = !H[e.id];
  const h = (H[e.id] ??= { name: e.name || e.id, n: 0, at: clockOf(), region: e.region || null, kind: e.kind || 'patrol' });
  h.n++; h.last = clockOf(); if (first) { h.at = clockOf(); h.region = e.region || null; h.kind = e.kind || 'patrol'; }
  if (!first) { livingSave.touch(); return; }
  fame().stats.heroes++;
  repApply(5, 'small', 'hero');
  record({ kind: 'op', cls: 'success', tone: 'good', sym: 'star', head: HERO_HEAD[e.kind] || HERO_HEAD.patrol, args: [e.name || e.id, placeName(e.region)], region: e.region, type: 'hero' });
  say('ALLY SIGHTED', e.name || e.id, ['FILE OPENED IN THE DATABASE']);
  livingSave.touch();
}

// ---- major (large) events: bus bigevent:start / bigevent:end ------------------
export const BIG_NAME = { chitauri_strike: 'CHITAURI INCURSION', hulk_battle: 'GAMMA BATTLE', leviathan: 'LEVIATHAN BREACH', storm_extreme: 'EXTREME STORM', blackout: 'TECH BLACKOUT', giant: 'GIANT CREATURE', paramilitary: 'PARAMILITARY OPERATION' };
const BIG_HEAD = {
  chitauri_strike: { won: 'Strike team crushed over {0}', partial: 'Chitauri survivors scatter across {0}', lost: 'Chitauri hold the skies over {0}' },
  hulk_battle: { won: 'Green giant and armor clear {0}', partial: 'Gamma brawl over {0} ends in a draw', lost: 'Gamma brawl leaves {0} in ruins' },
  leviathan: { won: 'The sky-beast falls over {0}', partial: 'The sky-beast withdraws from {0}', lost: 'The sky-beast ravages {0}' },
  storm_extreme: { won: 'Superstorm tamed: {0} breathes again', partial: 'Superstorm over {0} leaves a mixed toll', lost: 'Superstorm batters {0} unchecked' },
  blackout: { won: 'Lights back on across {0}', partial: 'Half the grid returns near {0}', lost: 'Blackout swallows {0}' },
  paramilitary: { won: 'Meridian occupation of {0} shattered', partial: 'Meridian commander slips out of {0}', lost: 'Meridian army holds {0}' },
  giant: { won: 'Colossus of the river brought down at {0}', partial: 'River colossus sinks away, wounded, near {0}', lost: 'River colossus rules the water near {0}' },
};
const BIG_FAME = { won: 8, partial: 2, lost: -6 };
export const bigRow = (id) => (vdb().big ??= {})[id] ??= { won: 0, partial: 0, lost: 0, last: null, at: null };
export const bigCount = () => Object.values(vdb().big || {}).reduce((a, r) => a + r.won + r.partial + r.lost, 0);
function onBigStart(e) {
  if (!e?.id) return;
  const r = bigRow(e.id); r.seen = (r.seen || 0) + 1; livingSave.touch();
}
function onBigEnd(e) {
  if (!e?.id) return;
  const res = BIG_FAME[e.result] != null ? e.result : 'partial', r = bigRow(e.id);
  r[res]++; r.last = res; r.at = clockOf(); r.region = e.region || null;
  repApply(BIG_FAME[res] + (e.civSaved || 0) * 1.5 - (e.collateral || 0) * 0.5, 'large', 'bigevent');
  const f = fame(); f.stats.big = (f.stats.big || 0) + (res === 'lost' ? 0 : 1);
  const head = (BIG_HEAD[e.id] || BIG_HEAD.chitauri_strike)[res];
  record({ kind: 'big', cls: res === 'won' ? 'success' : res === 'partial' ? 'partial' : 'fail', sym: 'bolt', head, args: [placeName(e.region)], region: e.region, type: e.id, sub: e.civSaved ? `${e.civSaved} civilians saved` : '' });
  livingSave.touch();
}

let _on = false;
export function initVillainProgress() {
  if (_on) return; _on = true;
  bus.on('villain:appeared', onAppeared);
  bus.on('villain:defeated', onDefeated);
  bus.on('villain:escaped', onEscaped);
  bus.on('hero:met', onHero);
  bus.on('bigevent:start', onBigStart);
  bus.on('bigevent:end', onBigEnd);
}
initVillainProgress();

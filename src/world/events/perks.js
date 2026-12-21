// ---------------------------------------------------------------------------
// Rewards that DO something: cosmetics (suit accent tint / repulsor trail
// colour, equippable and persisted) and blueprints (small passive perks).
// Reputation per district also lives here (it bends how often crime appears).
// Everything is keyed by the ids the event types already hand out.
// ---------------------------------------------------------------------------
import { livingSave } from './save.js';

export const COSMETICS = {
  sky_runner_trail: { slot: 'trail', color: 0xffc857, label: 'Sky Runner trail' },
  cinder_trail:     { slot: 'trail', color: 0xff5a2a, label: 'Cinder ember trail' },
  rival_wake:       { slot: 'trail', color: 0x9d7bff, label: 'Rival wake trail' },
  ironworks_graffiti: { slot: 'accent', color: 0xe8622a, label: 'Ironworks accent' },
  patrol_decal:     { slot: 'accent', color: 0x3d8bff, label: 'Patrol decal accent' },
  rescue_patch:     { slot: 'accent', color: 0x2ecf86, label: 'Rescue patch accent' },
  convoy_stripe:    { slot: 'accent', color: 0xc9d1d9, label: 'Convoy stripe accent' },
  gamma_green:      { slot: 'accent', color: 0x6bd13a, label: 'Gamma accent' },
  // villain trophies (ids handed out by events/types/villain.js on the first win over each one)
  gunmetal_trophy:  { slot: 'accent', color: 0xff7a22, label: 'Contract Warlord accent' },
  vantage_trophy:   { slot: 'trail', color: 0xff3a4a, label: 'Bounty Streak trail' },
  arclight_trophy:  { slot: 'shot', color: 0x6fe3ff, label: 'Arc Discharge bolts' },
  bastion_trophy:   { slot: 'finish', color: 0x6b5a3a, label: 'Siege Plate finish', m: 0.9, r: 0.5, cc: 0.1 },
  tetrad_trophy:    { slot: 'accent', color: 0x40ffc8, label: 'Specimen Teal accent' },
  nightjar_trophy:  { slot: 'trail', color: 0x9a6bff, label: 'Nightfall trail' },
};
export const PERKS = {
  tracer_rounds:      { key: 'mercHp', value: 0.85, label: 'Tracer rounds: mercenaries have 15% less armor' },
  drone_scanner_mod:  { key: 'discover', value: 1.3, label: 'Scanner mod: +30% activity detection range' },
  field_sensors:      { key: 'discover', value: 1.15, label: 'Field sensors: +15% detection range' },
  salvage_protocol:   { key: 'credits', value: 1.1, label: 'Salvage protocol: +10% R&D from activities' },
  community_liaison:  { key: 'repGain', value: 1.25, label: 'Community liaison: +25% district reputation gain' },
  // villain schematics (first win) and base schematics (base deactivated); same keys as the perks above
  gunmetal_schematic: { key: 'mercHp', value: 0.92, label: 'Gunmetal schematic: mercenaries have 8% less armor' },
  vantage_schematic:  { key: 'discover', value: 1.1, label: 'Vantage schematic: +10% detection range' },
  arclight_schematic: { key: 'credits', value: 1.05, label: 'Arclight schematic: +5% R&D from activities' },
  bastion_schematic:  { key: 'mercHp', value: 0.92, label: 'Bastion schematic: mercenaries have 8% less armor' },
  tetrad_schematic:   { key: 'discover', value: 1.1, label: 'Tetrad schematic: +10% detection range' },
  nightjar_schematic: { key: 'repGain', value: 1.1, label: 'Nightjar schematic: +10% district reputation gain' },
  gunmetal_base_schematic: { key: 'credits', value: 1.05, label: 'Arms shed schematic: +5% R&D from activities' },
  vantage_base_schematic:  { key: 'discover', value: 1.1, label: 'Hangar schematic: +10% detection range' },
  arclight_base_schematic: { key: 'repGain', value: 1.1, label: 'Platform schematic: +10% district reputation gain' },
  bastion_base_schematic:  { key: 'mercHp', value: 0.92, label: 'Outpost schematic: mercenaries have 8% less armor' },
  tetrad_base_schematic:   { key: 'credits', value: 1.05, label: 'Laboratory schematic: +5% R&D from activities' },
  nightjar_base_schematic: { key: 'discover', value: 1.1, label: 'Tower schematic: +10% detection range' },
};
export const cosmeticOf = (id) => COSMETICS[id] || null;
export const perkOf = (id) => PERKS[id] || null;

const D = () => livingSave.data;
// multiplicative perk product over every owned blueprint
export function perk(key) {
  let v = 1;
  for (const b of D().rewards.blueprints) { const p = PERKS[b]; if (p && p.key === key) v *= p.value; }
  return v;
}

// equips owned cosmetics into empty slots; returns the ids newly equipped
export function autoEquip() {
  const d = D(), out = [];
  for (const id of d.rewards.cosmetics) {
    const c = COSMETICS[id];
    if (c && !d.equipped[c.slot]) { d.equipped[c.slot] = id; out.push(id); }
  }
  if (out.length) livingSave.touch();
  return out;
}
export function toggleEquip(id) {
  const d = D(), c = COSMETICS[id];
  if (!c || !d.rewards.cosmetics.includes(id)) return false;
  if (d.equipped[c.slot] === id) delete d.equipped[c.slot]; else d.equipped[c.slot] = id;
  livingSave.touch();
  return true;
}

// ---- application to the worn suit ------------------------------------------------
let _key = '';
export function applyCosmetics(player, force = false) {
  const suit = player.suit; if (!suit) return;
  const e = D().equipped;
  suit.__cid ||= ++applyCosmetics._n;
  const key = `${suit.__cid}|${e.trail || ''}|${e.accent || ''}`;
  if (!force && key === _key) return;
  _key = key;
  player.trailColor = e.trail && COSMETICS[e.trail] ? COSMETICS[e.trail].color : undefined;
  const M = suit.mats; if (!M) return;
  const mats = new Set([M.accent, ...(M.accentV || [])]);
  const hex = e.accent && COSMETICS[e.accent] ? COSMETICS[e.accent].color : null;
  for (const m of mats) {
    if (!m || !m.color) continue;
    m.userData.__orig ??= m.color.getHex();
    m.color.setHex(hex ?? m.userData.__orig);
  }
}
applyCosmetics._n = 0;
export const forceReapply = () => { _key = ''; };

// ---- reputation ------------------------------------------------------------------
export const repOf = (region) => D().rep[region] || 0;
export function addRep(region, n) {
  if (!region) return;
  const r = D().rep;
  r[region] = Math.max(-100, Math.min(100, (r[region] || 0) + n));
  livingSave.touch();
}
// 0.45 (loved district: little crime) .. 1.35 (distrusted: more)
export const crimeFactor = (region) => Math.max(0.45, Math.min(1.35, 1 - repOf(region) / 80));
export const repTitle = (v) => (v >= 40 ? 'ALLY' : v >= 15 ? 'TRUSTED' : v <= -15 ? 'WARY' : 'NEUTRAL');

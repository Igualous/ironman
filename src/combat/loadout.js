// ---------------------------------------------------------------------------
// Ability loadout: two slots per armor (E = slot 0, Q = slot 1).
// Standalone (no imports besides localStorage) so the garage UI, the
// AbilitySystem and the validators share one table.
//
//   COMPAT[abilityId]   armor ids that may equip it (the garage only lists these)
//   DEFAULTS[armorId]   [E, Q] used until the player picks something else
//   loadout.get(id)     [E, Q] for an armor (saved choice, validated, else default)
//   loadout.set(id, slot, ability)   persists per armor; picking the power
//                       that sits in the other slot swaps the two
// ---------------------------------------------------------------------------
const KEY = 'ironman.loadout.v1';

export const COMPAT = Object.freeze({
  // classic / mechanical generation
  missiles: ['mk1', 'mk2', 'mk3', 'ch2-mk4', 'ch2-mk5', 'mk6', 'mk7'],
  heavyMissile: ['mk3', 'mk6', 'mk7', 'warmachine', 'hulkbuster', 'ch2-mk4'],
  turrets: ['mk2', 'mk3', 'ch2-mk4', 'ch2-mk5', 'mk6', 'mk7', 'warmachine', 'hulkbuster'],
  ordnance: ['warmachine', 'hulkbuster'],
  shockwave: ['mk3', 'mk6', 'mk7', 'mk85', 'warmachine', 'hulkbuster'],
  slam: ['warmachine', 'hulkbuster'],
  // intermediate: drones and tracking
  lockMissiles: ['mk2', 'ch2-mk5', 'mk6', 'mk7', 'mk42', 'mk50', 'mk85', 'warmachine', 'stealth'],
  drones: ['mk6', 'mk7', 'mk42', 'mk50', 'mk85', 'stealth'],
  gauntlet: ['mk42'],
  blitz: ['mk2', 'mk42', 'stealth'],
  // advanced: lasers, nanotech, energy
  laserSpin: ['mk42', 'mk50', 'mk85', 'stealth'],
  nanoCannon: ['mk42', 'mk50', 'mk85', 'stealth'],
  field: ['mk7', 'mk42', 'mk50', 'mk85', 'stealth', 'hulkbuster'],
});

// [E, Q]; E is the armor's classic special (same table as SUIT_ABILITY)
export const DEFAULTS = Object.freeze({
  mk1: ['missiles', null],
  mk2: ['missiles', 'turrets'],
  mk3: ['missiles', 'heavyMissile'],
  'ch2-mk4': ['missiles', 'turrets'],
  'ch2-mk5': ['missiles', 'lockMissiles'],
  mk6: ['missiles', 'drones'],
  mk7: ['missiles', 'lockMissiles'],
  mk42: ['gauntlet', 'drones'],
  mk50: ['laserSpin', 'drones'],
  mk85: ['nanoCannon', 'field'],
  warmachine: ['ordnance', 'turrets'],
  hulkbuster: ['slam', 'heavyMissile'],
  stealth: ['blitz', 'lockMissiles'],
});

export function compatible(abilityId, armorId) { return !!COMPAT[abilityId]?.includes(armorId); }
export function compatibleList(armorId) { return Object.keys(COMPAT).filter((a) => COMPAT[a].includes(armorId)); }

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}

export const loadout = {
  data: read(),
  version: 0,                 // bumps on every change: AbilitySystem re-resolves
  get(armorId) {
    const def = DEFAULTS[armorId] || [null, null];
    const sv = this.data[armorId];
    const out = [def[0], def[1]];
    if (Array.isArray(sv)) for (let i = 0; i < 2; i++) {
      const a = sv[i];
      if (a === null || (typeof a === 'string' && compatible(a, armorId))) out[i] = a;
    }
    if (out[0] && out[0] === out[1]) out[1] = null;   // never the same power twice
    return out;
  },
  set(armorId, slot, abilityId) {
    if (abilityId && !compatible(abilityId, armorId)) return false;
    const cur = this.get(armorId);
    const other = 1 - slot;
    if (abilityId && cur[other] === abilityId) cur[other] = cur[slot];   // swap
    cur[slot] = abilityId || null;
    this.data[armorId] = cur;
    this.version++;
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage unavailable */ }
    return true;
  },
  reset(armorId) {
    delete this.data[armorId];
    this.version++;
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage unavailable */ }
  },
};

// consistency check for the dev tools: every default is compatible
export function validateLoadouts(armorIds) {
  const problems = [];
  for (const id of armorIds) {
    const d = DEFAULTS[id];
    if (!d) { problems.push(`${id}: no default loadout`); continue; }
    d.forEach((a, i) => { if (a && !compatible(a, id)) problems.push(`${id}: slot ${i} default ${a} not compatible`); });
  }
  return problems;
}

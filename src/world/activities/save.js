// Persistence of activities (sibling key of the living-world save; cosmetics
// and equipped slots are shared through livingSave so nothing is duplicated).
const KEY = 'ironman.activities.v1';
const DEFAULT = () => ({
  version: 1,
  stats: { dist: 0, flightT: 0, playT: 0, kills: 0, drones: 0, bosses: 0, civ: 0, civClean: 0, vehicles: 0, events: 0, missions: 0, maxSpeed: 0, noLand: 0, combo: 0, abilities: 0, repulsor: 0, tests: 0 },
  records: {},      // activityId -> { best, score, medal, runs, hist:[{v,s,at}], splits:[], ghost:[] }
  collected: {},    // collectibleId -> at
  secrets: {},      // secretId -> at
  unlocked: {},     // secret reveal flags (decoded hints) id -> 1
  ach: {},          // achievementId -> { tier, at }
  seen: { districts: [], pois: [], suits: [], river: [], parks: [], chars: [], armorUse: {} },
  claimed: {},      // one-off rewards already granted
  updated: 0,
});
function read() {
  try {
    const r = JSON.parse(localStorage.getItem(KEY));
    if (r && r.version === 1) { const d = DEFAULT(); return { ...d, ...r, stats: { ...d.stats, ...r.stats }, seen: { ...d.seen, ...r.seen } }; }
  } catch { /* corrupt */ }
  return DEFAULT();
}
export const actSave = {
  data: read(), dirty: false,
  touch() { this.dirty = true; },
  flush() {
    if (!this.dirty) return;
    this.dirty = false; this.data.updated = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* session only */ }
  },
  reload() { this.data = read(); this.dirty = false; },
  reset() { this.data = DEFAULT(); this.dirty = true; this.flush(); },
};

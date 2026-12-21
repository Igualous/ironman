// ---------------------------------------------------------------------------
// Persistence of the living world (localStorage, same pattern as story/save.js
// but a separate key so Story progress and Free Roam never clobber each other).
// Survives armor swaps, activity restarts and page reloads: it lives outside
// the player object. Live events are stored in full so they come back at the
// same place with the same progress.
// ---------------------------------------------------------------------------
const KEY = 'ironman.living.v1';
const HISTORY_MAX = 60;

const DEFAULT = () => ({
  version: 1,
  clock: 0,                       // game seconds spent in Free Roam
  seq: 0,                         // event id counter
  completed: {},                  // typeId -> count
  failed: {},                     // typeId -> count
  discovered: [],                 // type ids seen at least once
  villains: [],                   // villain/gang ids met
  records: {},                    // key -> { value, at } best results (rings time...)
  history: [],                    // [{ id, type, name, outcome, rank, score, at }]
  rewards: { credits: 0, components: 0, blueprints: [], cosmetics: [], database: [], achievements: [] },
  rep: {},                        // district -> reputation (-100..100)
  equipped: {},                   // slot -> cosmetic id (trail / accent)
  calls: { accepted: 0, declined: 0, missed: 0 },
  large: { next: 0, last: null, done: 0 },
  cooldowns: {},                  // typeId -> clock when it may appear again
  live: [],                       // serialized non-terminal events
  tracked: null,
  updated: 0,
});

function read() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    if (raw && raw.version === 1) return { ...DEFAULT(), ...raw, rewards: { ...DEFAULT().rewards, ...raw.rewards }, calls: { ...DEFAULT().calls, ...raw.calls }, large: { ...DEFAULT().large, ...raw.large } };
  } catch { /* corrupt or unavailable */ }
  return DEFAULT();
}

export const livingSave = {
  data: read(),
  dirty: false,
  touch() { this.dirty = true; },
  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.data.updated = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* session-only */ }
  },
  reload() { this.data = read(); this.dirty = false; },
  reset() { this.data = DEFAULT(); this.dirty = true; this.flush(); },
  pushHistory(h) {
    this.data.history.push(h);
    if (this.data.history.length > HISTORY_MAX) this.data.history.splice(0, this.data.history.length - HISTORY_MAX);
    this.touch();
  },
  // keeps the best (lower = better when `lowerBetter`); returns true on a new record
  record(key, value, lowerBetter = true) {
    const cur = this.data.records[key];
    if (cur && (lowerBetter ? value >= cur.value : value <= cur.value)) return false;
    this.data.records[key] = { value, at: this.data.clock };
    this.touch();
    return true;
  },
};

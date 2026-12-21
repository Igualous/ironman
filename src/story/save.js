// ---------------------------------------------------------------------------
// Persistent campaign progress (localStorage). One profile, autosaved on every
// checkpoint, mission completion, unlock and upgrade.
//
//   completed   mission ids finished at least once
//   current     the mission the CONTINUE button resumes
//   checkpoint  { mission, id } last checkpoint reached inside `current`
//   suits       armor ids unlocked by the story (gates Free Roam / Armory)
//   equipment   gadget ids acquired
//   upgrades    { upgradeId: level } bought in the fabrication bay
//   rnd         R&D points earned in missions, spent on upgrades
// ---------------------------------------------------------------------------
const KEY = 'ironman.story.v1';

const DEFAULT = () => ({
  version: 1,
  completed: [],
  current: null,
  checkpoint: null,
  suits: [],
  equipment: [],
  upgrades: {},
  rnd: 0,
  flags: {},
  playTime: 0,
  updated: 0,
});

// Armor that the story has to earn before Free Roam can use it. Everything
// else stays available, so Free Roam keeps working exactly as before for
// suits whose films are not part of the campaign yet.
export const STORY_GATED = {
  mk2: { arc: 'im1', mission: 'im1-m6', label: 'Complete "Iron Man: Genesis — Mission 6"' },
  mk3: { arc: 'im1', mission: 'im1-m8', label: 'Complete "Iron Man: Genesis"' },
};

const unlockAll = (() => {
  try { return new URLSearchParams(location.search).has('unlockall'); } catch { return false; }
})();

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT();
    const data = JSON.parse(raw);
    return { ...DEFAULT(), ...data };
  } catch {
    return DEFAULT();
  }
}

export const save = {
  data: read(),
  listeners: [],

  write() {
    this.data.updated = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage unavailable: progress lives for this session */ }
    for (const fn of this.listeners) fn(this.data);
  },
  onChange(fn) { this.listeners.push(fn); },

  get hasProgress() { return !!(this.data.current || this.data.completed.length); },

  isCompleted(id) { return this.data.completed.includes(id); },

  startMission(id) {
    if (this.data.current !== id) {
      this.data.current = id;
      this.data.checkpoint = null;
    }
    this.write();
  },

  setCheckpoint(mission, id) {
    this.data.current = mission;
    this.data.checkpoint = { mission, id };
    this.write();
  },

  checkpointFor(mission) {
    const c = this.data.checkpoint;
    return c && c.mission === mission ? c.id : null;
  },

  completeMission(id, next, rnd = 0) {
    if (!this.data.completed.includes(id)) {
      this.data.completed.push(id);
      this.data.rnd += rnd;
    }
    this.data.current = next || null;
    this.data.checkpoint = null;
    this.write();
  },

  unlockSuit(id) {
    if (this.data.suits.includes(id)) return false;
    this.data.suits.push(id);
    this.write();
    return true;
  },

  addEquipment(id) {
    if (this.data.equipment.includes(id)) return;
    this.data.equipment.push(id);
    this.write();
  },

  upgradeLevel(id) { return this.data.upgrades[id] || 0; },

  buyUpgrade(id, cost) {
    if (this.data.rnd < cost) return false;
    this.data.rnd -= cost;
    this.data.upgrades[id] = (this.data.upgrades[id] || 0) + 1;
    this.write();
    return true;
  },

  addPlayTime(sec) { this.data.playTime += sec; },

  setFlag(k, v = true) { this.data.flags[k] = v; this.write(); },

  // Free Roam / Armory gate.
  suitUnlocked(suitId) {
    if (unlockAll) return true;
    if (!STORY_GATED[suitId]) return true;
    return this.data.suits.includes(suitId);
  },

  reset() {
    this.data = DEFAULT();
    this.write();
  },
};

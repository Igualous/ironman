// Player settings (persisted in localStorage). Standalone: no imports, so any
// module (audio, quality, dialogue, i18n) can read it without cycles.
const KEY = 'ironman.settings';
const DEFAULTS = { resScale: 1, master: 0.8, sfx: 1, amb: 0.9, voice: 0.95, music: 0.25 };

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}

export const settings = {
  v: load(),
  listeners: [],
  get(k) { return this.v[k]; },
  set(k, val) {
    this.v[k] = val;
    try { localStorage.setItem(KEY, JSON.stringify(this.v)); } catch { /* storage unavailable */ }
    for (const fn of this.listeners) fn(k, val);
  },
  on(fn) { this.listeners.push(fn); },
};

// ---------------------------------------------------------------------------
// Public standing. Internal score (-150..1000) moves by a smoothed, per-event
// capped delta (moving average of recent results) so one event never makes a
// huge jump either way. Five public levels. `scorn` is a short-lived memory of
// irresponsible results (damage, lost civilians) that colours how civilians
// react even for a famous hero. Saved in livingSave.data.fame.
// ---------------------------------------------------------------------------
import { livingSave } from '../events/save.js';
import { bus } from '../bus.js';

export const LEVELS = [
  { name: 'Unknown Hero', min: -1e9, blurb: 'Few people know who is inside the suit.' },
  { name: 'Recognized Hero', min: 100, blurb: 'Citizens recognize the armor.' },
  { name: 'City Protector', min: 260, blurb: 'The city expects you when trouble starts.' },
  { name: 'Hero of Great Influence', min: 480, blurb: 'Your name decides how districts feel.' },
  { name: 'Symbol of Hope', min: 750, blurb: 'People look up when you pass overhead.' },
];
const CAP = { small: 14, medium: 24, large: 40 };
export const SCORE_MIN = -150, SCORE_MAX = 1000;

export function fame() {
  const d = livingSave.data;
  const f = d.fame || (d.fame = {});
  f.score ??= 0; f.ema ??= 0; f.scorn ??= 0; f.log ??= []; f.news ??= []; f.seq ??= 0; f.recent ??= [];
  f.stats ??= { saved: 0, lost: 0, villains: 0, escaped: 0, heroes: 0, big: 0, ops: 0, failed: 0, damage: 0 };
  f.chains ??= {}; f.lastLevel ??= 0;
  return f;
}
export const levelOf = (s = fame().score) => { let k = 0; for (let i = 0; i < LEVELS.length; i++) if (s >= LEVELS[i].min) k = i; return k; };
export const levelName = (s) => LEVELS[levelOf(s)].name;
// progress inside the current level, 0..1
export function levelProgress(s = fame().score) {
  const k = levelOf(s), a = k ? LEVELS[k].min : 0, b = LEVELS[k + 1]?.min ?? SCORE_MAX;
  return Math.max(0, Math.min(1, (s - a) / (b - a)));
}
// public mood: 'pos' | 'neutral' | 'neg'
export function tone() {
  const f = fame();
  if (f.score < 0 || f.scorn > 0.6) return 'neg';
  return levelOf() >= 1 && f.scorn < 0.35 ? 'pos' : 'neutral';
}

// applies a raw delta with smoothing + per-event cap; returns the applied delta
export function apply(delta, scale = 'small', why = '') {
  const f = fame();
  let d = delta * 0.65 + f.ema * 0.35 * (delta >= 0 ? 1 : 0.5);
  const cap = CAP[scale] || CAP.small;
  d = Math.max(-cap, Math.min(cap, d));
  f.ema = f.ema * 0.65 + delta * 0.35;
  f.recent.push(Math.round(d * 10) / 10); if (f.recent.length > 8) f.recent.shift();
  f.score = Math.max(SCORE_MIN, Math.min(SCORE_MAX, f.score + d));
  if (d < -2) f.scorn = Math.min(1, f.scorn + Math.min(0.5, -d / 24));
  else if (d > 4) f.scorn = Math.max(0, f.scorn - 0.12);
  const lv = levelOf();
  if (lv !== f.lastLevel) { const up = lv > f.lastLevel; f.lastLevel = lv; bus.emit('fame:level', { level: lv, name: LEVELS[lv].name, up }); }
  livingSave.touch();
  void why;
  return d;
}
// scorn fades with game time (~15 min to forget a bad day)
export function decay(dt) { const f = fame(); if (f.scorn > 0) { f.scorn = Math.max(0, f.scorn - dt / 900); } }

// reputation delta for an outcome of an occurrence (all inputs are real stats)
export function deltaFor(ev, cls, st = {}) {
  const base = { small: 12, medium: 20, large: 34 }[ev.scale] || 12;
  const civ = (st.civSaved || 0) * 4 - (st.civLost || 0) * 11;
  const col = -(st.collateral || 0) * 6 - (st.damage > 60 ? 2 : 0);
  const speed = st.par && st.time != null && st.time < st.par ? Math.min(4, (1 - st.time / st.par) * 6) : 0;
  const prec = (st.optDone || 0) * 1.5;
  switch (cls) {
    case 'success': return base + civ + col + speed + prec;
    case 'rescue': return base * 1.15 + civ + col + speed + prec;
    case 'partial': return base * 0.45 + civ + col;
    case 'damage': return base * 0.3 + civ + col;
    case 'escape': return -base * 0.35 + civ + col;
    case 'fail': return -base * 0.55 + civ + col;
    default: return 0;
  }
}

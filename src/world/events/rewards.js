// ---------------------------------------------------------------------------
// Quality scoring + reward delivery. Kills are not the whole story: speed,
// civilians saved/lost, collateral damage, damage taken and optional
// objectives all move the score, which scales the payout.
// ---------------------------------------------------------------------------
import { livingSave } from './save.js';

export const RANKS = [['S', 90], ['A', 75], ['B', 55], ['C', 0]];

// stats: { time, par, civSaved, civLost, collateral, damage, optDone, optTotal, precision }
export function scoreOf(s) {
  let sc = 62;
  if (s.optTotal) sc += 16 * (s.optDone / s.optTotal);
  if (s.par && s.time != null) sc += 14 * Math.max(0, Math.min(1, (s.par * 1.6 - s.time) / (s.par * 1.2)));
  sc += Math.min(10, (s.civSaved || 0) * 5);
  sc -= (s.civLost || 0) * 16;
  sc -= (s.collateral || 0) * 8;
  sc -= Math.min(10, (s.damage || 0) / 12);
  if (s.precision != null) sc += 6 * s.precision - 3;
  return Math.max(0, Math.min(100, Math.round(sc)));
}
export const rankOf = (score) => RANKS.find(([, min]) => score >= min)[0];
export const multOf = (score) => 0.7 + (score / 100) * 0.8;

// rewards: { credits, components, blueprint, cosmetic, database, achievement }
// sink: { rnd(n) } supplied by main.js (story save R&D points)
export function grant(rewards, score, sink) {
  const m = multOf(score);
  const R = livingSave.data.rewards;
  const out = { credits: 0, components: 0, items: [] };
  if (rewards.credits) {
    out.credits = Math.round(rewards.credits * m);
    R.credits += out.credits;
    sink?.rnd?.(out.credits);
  }
  if (rewards.components) {
    out.components = Math.max(1, Math.round(rewards.components * m));
    R.components += out.components;
  }
  const once = (list, id, label) => {
    if (!id || list.includes(id)) return;
    list.push(id);
    out.items.push(label + ': ' + id.replace(/[_-]/g, ' ').toUpperCase());
  };
  once(R.blueprints, rewards.blueprint, 'BLUEPRINT');
  once(R.cosmetics, rewards.cosmetic, 'COSMETIC');
  once(R.database, rewards.database, 'DATABASE');
  once(R.achievements, rewards.achievement, 'ACHIEVEMENT');
  livingSave.touch();
  return out;
}

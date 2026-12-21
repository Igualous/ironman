// ---------------------------------------------------------------------------
// Chronicle: every entry is a real fact (an occurrence that ended, a villain
// met, a secret found...). Headlines are templates picked by RESULT class
// (success / partial / fail / escape / damage / rescue) and occurrence type;
// {0} is the district. Stored in livingSave.data.fame (log + news).
// ---------------------------------------------------------------------------
import { fame } from './rep.js';
import { livingSave } from '../events/save.js';
import { bus } from '../bus.js';
import { DISTRICTS } from '../../city/districts.js';
import { t } from '../../i18n/index.js';

export const placeName = (r) => (r === 'tower' ? 'Stark Tower area' : DISTRICTS[r]?.label || 'the city');

// group -> class -> [templates]
const H = {
  robbery: {
    success: ['Hero stops robbery in {0}', 'Armored suit foils holdup in {0}'],
    partial: ['Robbers caught in {0}, shop left in ruins'],
    damage: ['Storefront wrecked as hero stops holdup in {0}'],
    fail: ['Robbers walk away with the cash in {0}'],
    escape: ['Robbers slip away from {0} in a stolen car'],
    rescue: ['Hostages freed in {0}, robbers in custody'],
  },
  pursuit: {
    success: ['Chase ends after aerial intervention in {0}', 'Getaway car stopped over {0}'],
    partial: ['Chase through {0} ends in a crash'],
    damage: ['Street damaged as chase is stopped in {0}'],
    fail: ['Police lose the suspects in {0}'],
    escape: ['Suspects escape a chase through {0}'],
    rescue: ['Driver pulled from the wreck after chase in {0}'],
  },
  fire: {
    success: ['Fire in {0} brought under control by hero', 'Blaze contained in {0}'],
    partial: ['Fire in {0} contained, building heavily damaged'],
    damage: ['Structure damaged during fire in {0}'],
    fail: ['Fire spreads through {0}'],
    escape: ['Fire in {0} burns out of control'],
    rescue: ['Everyone rescued from fire in {0}'],
  },
  rescue: {
    success: ['Rescue operation succeeds in {0}', 'Hero saves trapped civilians in {0}'],
    partial: ['Rescue in {0}: some survivors, search continues'],
    damage: ['Rescue in {0} completed amid heavy damage'],
    fail: ['Rescue in {0} comes too late'],
    escape: ['Rescue crews give up on {0}'],
    rescue: ['Complete rescue: all civilians saved in {0}', 'Trapped residents of {0} brought out safely'],
  },
  gang: {
    success: ['Gang operation broken up in {0}', 'Street crew arrested in {0}'],
    partial: ['Gang hideout raided in {0}, leaders flee'],
    damage: ['Gang raid in {0} leaves buildings damaged'],
    fail: ['Gang tightens its grip on {0}'],
    escape: ['Gang members escape raid in {0}'],
    rescue: ['Hostages recovered from gang hideout in {0}'],
  },
  drones: {
    success: ['Rogue drone swarm shot down over {0}', 'Drone signal traced and cut over {0}'],
    partial: ['Drones driven off from {0}, some escape'],
    damage: ['Drone attack over {0} leaves damage'],
    fail: ['Drones sweep {0} unopposed'],
    escape: ['Drone controller escapes with the signal'],
    rescue: ['Civilians shielded from drone attack in {0}'],
  },
  signal: {
    success: ['Hidden relay traced to {0}', 'Stolen research recovered in {0}'],
    partial: ['Relay in {0} traced but data lost'],
    damage: ['Investigation in {0} ends in damage'],
    fail: ['Trail goes cold in {0}'],
    escape: ['Signal source vanishes from {0}'],
    rescue: ['Investigators saved in {0}'],
  },
  villain: {
    success: ['Villain captured in {0}', 'Costumed threat defeated over {0}'],
    partial: ['Threat driven off from {0} but still at large'],
    damage: ['Structure damaged during confrontation in {0}'],
    fail: ['Villain overwhelms defenders in {0}'],
    escape: ['Villain escapes {0} in the confusion'],
    rescue: ['Bystanders saved in clash over {0}'],
  },
  large: {
    success: ['Heroes unite to stop invasion near {0}', 'Invasion repelled over {0}'],
    partial: ['Invasion repelled, {0} left in rubble'],
    damage: ['Heavy damage in {0} after major battle'],
    fail: ['{0} overrun in major assault'],
    escape: ['Invaders withdraw from {0} with the city shaken'],
    rescue: ['Thousands evacuated from {0} during invasion'],
  },
  generic: {
    success: ['Incident resolved in {0}'], partial: ['Incident in {0} ends with losses'], damage: ['Damage reported in {0}'],
    fail: ['Incident in {0} unresolved'], escape: ['Suspects escape in {0}'], rescue: ['Civilians saved in {0}'],
  },
};
const GROUP = {
  holdup: 'robbery', convoy: 'pursuit', chase: 'pursuit', riverboat: 'pursuit', blaze: 'fire', indfire: 'fire', towerfire: 'fire',
  trapped: 'rescue', rescue: 'rescue', tilt: 'rescue', gang: 'gang', gangop: 'gang', gangbase: 'gang', drones: 'drones',
  investigate: 'signal', datacache: 'signal', cinderwing: 'villain', minivillain: 'villain', parkattack: 'villain', leviathan: 'large',
};
const CAT_GROUP = { crime: 'robbery', pursuit: 'pursuit', rescue: 'rescue', accident: 'rescue', villain: 'villain' };
export const groupOf = (type, cat, scale) => (scale === 'large' ? 'large' : GROUP[type] || CAT_GROUP[cat] || 'generic');
const TONE = { success: 'good', rescue: 'good', partial: 'mixed', damage: 'mixed', fail: 'bad', escape: 'bad' };
export const SYMBOL = { success: 'shield', rescue: 'cross', partial: 'shield', damage: 'warn', fail: 'warn', escape: 'run', villain: 'bolt', hero: 'star', big: 'bolt', secret: 'eye' };

const pick = (arr, seed) => arr[Math.abs(seed) % arr.length];

// result class from a finished occurrence
export function classify(ev, kind, form = '', st = {}) {
  if (kind === 'fail') return /escap/.test(form) ? 'escape' : 'fail';
  if (kind === 'cancel') return 'escape';
  const rescueLike = ev.category === 'rescue' || ev.category === 'accident' || st.civSaved > 0;
  if (st.civLost > 0 || st.collateral >= 2) return st.civSaved > 0 || (st.score ?? 60) >= 55 ? 'damage' : 'partial';
  if (/partial|escap/.test(form) || (st.score != null && st.score < 45)) return 'partial';
  if (rescueLike && st.civSaved > 0 && !st.civLost) return 'rescue';
  return 'success';
}

// adds an entry. opts: {news:bool, kind, cls, region, head, args, sub, type}
export function record(item) {
  const f = fame(), hrs = livingSave.data.clock || 0;
  const e = { id: ++f.seq, at: Math.round(hrs), kind: item.kind || 'op', cls: item.cls || null, tone: item.tone || TONE[item.cls] || 'good',
    head: item.head, args: item.args || [placeName(item.region)], sub: item.sub || '', region: item.region || null, type: item.type || null,
    news: item.news !== false, sym: item.sym || SYMBOL[item.cls] || 'shield' };
  f.log.push(e); if (f.log.length > 80) f.log.shift();
  if (e.news) { f.news.push(e.id); if (f.news.length > 30) f.news.shift(); }
  livingSave.touch();
  bus.emit('news:new', { item: e });
  return e;
}
export const newsItems = (n = 8) => { const f = fame(), ids = new Set(f.news); return f.log.filter((e) => ids.has(e.id)).slice(-n).reverse(); };
export const logItems = (n = 40) => fame().log.slice(-n).reverse();

export function headlineFor(ev, cls) {
  const g = H[groupOf(ev.type, ev.category, ev.scale)] || H.generic;
  const list = g[cls] || H.generic[cls] || H.generic.success;
  return pick(list, ev.id ? parseInt(String(ev.id).replace(/\D/g, ''), 10) || 0 : 0);
}
export function recordOutcome(ev, cls, st = {}) {
  if (ev.category === 'challenge') return record({ kind: 'challenge', cls, news: false, head: `${ev.name} finished`, args: [], region: ev.region, type: ev.type });
  const head = headlineFor(ev, cls);
  const bits = [];
  if (st.civSaved) bits.push(`${st.civSaved} civilians saved`);
  if (st.civLost) bits.push(`${st.civLost} lost`);
  if (st.collateral) bits.push(`${st.collateral} structures/vehicles damaged`);
  return record({ kind: ev.scale === 'large' ? 'big' : cls === 'rescue' ? 'rescue' : cls === 'damage' ? 'damage' : 'op', cls, head, region: ev.region, type: ev.type, sub: bits.join(' · ') });
}

// ---- rendering helpers (UI) -------------------------------------------------
export const fmtHead = (e) => { let s = t(e.head); (e.args || []).forEach((a, i) => { s = s.split(`{${i}}`).join(t(a)); }); return s; };
export const fmtSub = (e) => (e.sub ? e.sub.split(' · ').map(t).join(' · ') : '');
export function ago(at) { const s = Math.max(0, (livingSave.data.clock || 0) - at), m = Math.round(s / 60); return m < 1 ? t('just now') : m < 60 ? t('{0} min ago').replace('{0}', m) : t('{0} h ago').replace('{0}', Math.round(m / 60)); }

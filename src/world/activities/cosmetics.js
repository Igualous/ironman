// Cosmetic rewards: trail colours, accent colours, metal finishes and
// repulsor-shot colours. Purely visual: no stat is touched. Ownership and the
// equipped slots live in livingSave (shared with the events system); trail and
// accent are applied by events/perks.js, finish and shot are applied here.
import { livingSave } from '../events/save.js';
import { COSMETICS, toggleEquip, applyCosmetics } from '../events/perks.js';

const C = (slot, color, label, extra = {}) => ({ slot, color, label, ...extra });
export const NEW_COSMETICS = {
  trail_aurora: C('trail', 0x5dffa8, 'Aurora trail'), trail_plasma: C('trail', 0xc79bff, 'Plasma trail'), trail_solar: C('trail', 0xffe27a, 'Solar trail'),
  trail_ice: C('trail', 0x9fe8ff, 'Glacier trail'), trail_crimson: C('trail', 0xff3a3a, 'Crimson trail'), trail_midnight: C('trail', 0x3d5bff, 'Midnight trail'), trail_ember: C('trail', 0xff7a2a, 'Foundry ember trail'),
  accent_obsidian: C('accent', 0x1a1d24, 'Obsidian accents'), accent_chrome: C('accent', 0xdfe6ee, 'Chrome accents'), accent_cobalt: C('accent', 0x2b5fff, 'Cobalt accents'), accent_jade: C('accent', 0x2ecf86, 'Jade accents'),
  finish_gunmetal: C('finish', 0x59616b, 'Gunmetal finish', { m: 0.95, r: 0.38, cc: 0.2 }), finish_chrome: C('finish', 0xdfe6ee, 'Mirror chrome finish', { m: 1, r: 0.06, cc: 1 }),
  finish_satin: C('finish', 0xb9c2cc, 'Satin finish', { m: 0.8, r: 0.55, cc: 0 }), finish_pearl: C('finish', 0xf2ece4, 'Pearl clearcoat', { m: 0.35, r: 0.18, cc: 1 }),
  shot_azure: C('shot', 0x3d9bff, 'Azure repulsor bolts'), shot_gold: C('shot', 0xffc857, 'Golden repulsor bolts'), shot_violet: C('shot', 0xb48cff, 'Violet repulsor bolts'), shot_green: C('shot', 0x5dffa8, 'Emerald repulsor bolts'),
};
Object.assign(COSMETICS, NEW_COSMETICS);
export const SLOT_LABEL = { trail: 'THRUSTER TRAIL', accent: 'ACCENT COLOR', finish: 'METAL FINISH', shot: 'FIRE EFFECT' };

export const owns = (id) => livingSave.data.rewards.cosmetics.includes(id);
export function grantCosmetic(id) {
  if (!COSMETICS[id] || owns(id)) return false;
  livingSave.data.rewards.cosmetics.push(id);
  const c = COSMETICS[id];
  if (!livingSave.data.equipped[c.slot]) livingSave.data.equipped[c.slot] = id;   // first of a slot is worn right away
  livingSave.touch(); livingSave.flush();
  return true;
}
export function equip(id, player) { const r = toggleEquip(id); applyCosmetics(player, true); applyExtras(player, true); return r; }

let _k = '';
export function applyExtras(player, force = false) {
  const e = livingSave.data.equipped, suit = player.suit;
  const key = `${suit?.__cid || 0}|${e.finish || ''}|${e.shot || ''}`;
  if (!force && key === _k) return; _k = key;
  player.shotColor = e.shot && COSMETICS[e.shot] ? COSMETICS[e.shot].color : undefined;
  const p = suit?.mats?.paint; if (!p) return;
  p.userData.__f ??= { m: p.metalness, r: p.roughness, cc: p.clearcoat };
  const f = e.finish && COSMETICS[e.finish] ? COSMETICS[e.finish] : null, o = p.userData.__f;
  p.metalness = f ? f.m : o.m; p.roughness = Math.max(0.45, f ? f.r : o.r); if ('clearcoat' in p) p.clearcoat = Math.min(0.25, f ? f.cc : o.cc);   // same anti-glare floor as armor/build.js tameGlare
}

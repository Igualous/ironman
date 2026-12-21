// ---------------------------------------------------------------------------
// Free Roam host for Ally/Battle (src/story/ch3): the same duck-typed surface
// the campaign's CityMission offers, built from the Free Roam systems.
// Also the KILL GATE: hero damage (anything dealt inside Battle.update) goes
// through enemies._damage; while `gate.on` it is scaled down and never takes a
// foe below 30% of its health, so event objectives keep belonging to the
// player. Non-hero damage (gate.on === false) is untouched. Installed as an
// instance override on the EnemyManager and removed on dispose (only if it is
// still ours).
// ---------------------------------------------------------------------------
import { t } from '../../i18n/index.js';
import { NAMES } from './lines.js';

export const FLOOR = 0.3;      // heroes never push a foe under this health fraction
const SCALE = 0.8;

export function makeHost({ scene, world, enemies, player, fx, hud }) {
  const last = new Map(); let lastAny = -1e9;
  const host = {
    scene, world, enemies, fx, suit: player, cityT: 0,
    cine: null, audio: null, sfx: null,
    actor(h) { scene.add(h.root); return h; },
    // one HUD line per hero line: the same text is never repeated within 30 s of game time, and two hero lines are at least 2.5 s apart
    bark(who, text, name) {
      if (!hud?.jarvis || !text) return;
      const now = host.cityT;
      if (now - (last.get(text) ?? -1e9) < 30 || now - lastAny < 2.5) return;
      last.set(text, now); lastAny = now;
      hud.jarvis(t(text), t(name || NAMES[who]?.toUpperCase() || who));
    },
  };
  const gate = { on: false, floor0: new WeakMap() };
  const orig = enemies._damage;
  const patched = function (e, amt, hit) {
    const I = host.inter;   // short interactions (interactions.js): shields, combined strikes, thrown foes
    if (I) { amt = I.hit(e, amt, gate.on); if (amt <= 0) return undefined; }
    if (gate.on && e.kind !== 'chitauri') {
      let f0 = e.maxHealth;   // pooled actors are re-armed with a fresh maxHealth; only fall back to a cached first sighting
      if (!f0) { f0 = gate.floor0.get(e); if (f0 === undefined) { f0 = e.health; gate.floor0.set(e, f0); } }
      amt = Math.min(amt * SCALE, Math.max(0, e.health - f0 * FLOOR));
      if (amt <= 0) return undefined;
    }
    return orig.call(this, e, amt, hit);
  };
  enemies._damage = patched;
  host.gate = gate;
  host.restore = () => { if (enemies._damage === patched) enemies._damage = orig; };
  return host;
}

// foes the heroes may engage: criminals / drones / turrets; never bosses, vehicles, allies or near-finished foes
export function foeOk(e) {
  if (e.kind === 'vehicle' || e.kind === 'boss' || e.pool === 'civ') return false;
  const f0 = e.maxHealth || 0;
  return !(f0 && e.health <= f0 * (FLOOR + 0.06) && e.kind !== 'chitauri');
}

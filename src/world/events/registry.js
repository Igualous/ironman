// ---------------------------------------------------------------------------
// Living-world registry: event states, visual categories and the type table.
// A type is a plain object (see types/*.js and the contract in manager.js);
// registering one is all it takes to make it spawnable / forceable.
// ---------------------------------------------------------------------------
export const STATE = {
  AVAILABLE: 'available',   // exists in the world as a lead; no entities spawned
  AWAITING: 'awaiting',     // player is near: entities exist, waiting for the player to engage
  ACTIVE: 'active',         // player engaged: objectives are live
  COMPLETED: 'completed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',   // abandoned / expired / replaced
  COOLDOWN: 'cooldown',     // finished; its type waits before it can reappear (kept in save.cooldowns)
};
export const LIVE = new Set([STATE.AVAILABLE, STATE.AWAITING, STATE.ACTIVE]);
export const isLive = (s) => LIVE.has(s);

// visual language: one colour per family, shared by markers, beacons and list
export const CATEGORIES = {
  crime:     { label: 'CRIME',     color: '#ff6a4d', glyph: '!' },
  pursuit:   { label: 'PURSUIT',   color: '#ff9d3c', glyph: '>' },
  rescue:    { label: 'RESCUE',    color: '#5dffa8', glyph: '+' },
  accident:  { label: 'ACCIDENT',  color: '#ffd24a', glyph: '*' },
  challenge: { label: 'CHALLENGE', color: '#6fe3ff', glyph: 'o' },
  villain:   { label: 'THREAT',    color: '#ff4fd0', glyph: 'x' },
  special:   { label: 'SPECIAL',   color: '#c79bff', glyph: '?' },
  // declared ahead of the m2 types (weights live in weights.js CATEGORY_WEIGHTS)
  protect:     { label: 'PROTECT',   color: '#5ec8ff', glyph: '#' },
  combat:      { label: 'COMBAT',    color: '#ff5a5a', glyph: '%' },
  investigate: { label: 'INVESTIGATE', color: '#b8c4ff', glyph: '?' },
  intercept:   { label: 'INTERCEPT', color: '#ffb35a', glyph: '=' },
  skill:       { label: 'SKILL',     color: '#7dffe0', glyph: '^' },
};
// hud marker class (injected CSS in ui.js) for each category
export const markerClass = (cat) => `ev-${cat}`;

const types = new Map();
export function registerType(t) {
  if (!t?.id || types.has(t.id)) throw new Error(`event type '${t?.id}' invalid or duplicated`);
  if (!CATEGORIES[t.category]) throw new Error(`event type '${t.id}': unknown category ${t.category}`);
  types.set(t.id, t);
  return t;
}
export const getType = (id) => types.get(id);
export const allTypes = () => [...types.values()];
export const spawnableTypes = () => allTypes().filter((t) => t.spawnable !== false);

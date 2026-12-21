import { v3 } from './citybase.js';

// shared helpers for the battle missions (M5-M8)
export function countKills(mission, onCount) {
  // alive -> dead transitions: swarm units are a reused pool, so a unit can die many times
  const was = new Map(); let n = 0;
  const G = mission.battle?.ground;
  const scan = (list) => { for (const u of list) { if (was.get(u) && !u.alive) { n++; onCount?.(n); } was.set(u, !!u.alive); } };
  const f = () => { scan(mission.inv.swarm.units); if (G) scan(G.units); return n; };
  f();
  return f;
}

// feed ground troopers around a point; keeps `cap` alive at once
export function feedGround(mission, around, state, dt, cap = 6, every = 4) {
  const G = mission.battle?.ground;
  if (!G) return;
  state.t = (state.t ?? 0) - dt;
  if (state.t <= 0 && G.count < cap) {
    state.t = every;
    const s = G.spotAround(around, 30, 80);
    if (s) G.spawn(s, G.heavyCount < (state.heavy ?? 1) && Math.random() < 0.2);
  }
}
export { v3 };

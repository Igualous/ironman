// ---------------------------------------------------------------------------
// Spontaneous generator. Decides WHEN something happens (limits, interval,
// per-type cooldown), WHAT (weights from time of day, weather, recent history,
// progression, scale) and WHERE (per-type location pickers + region weights),
// never twice in a row and never stacked on an existing event.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { districtOf } from '../../city/districts.js';
import { spawnableTypes, isLive, getType } from './registry.js';
import { categoryMult, recencyMult } from './weights.js';
import { crimeFactor } from './perks.js';

export const CONFIG = {
  maxLive: 5,              // non-terminal events in the world at once
  maxMedium: 1,
  maxLarge: 0,             // large events are hooks only in phase 1
  minInterval: 72,         // s between spontaneous spawns (x0.8..1.4 jitter => ~58-100 s, plus travel)
  firstDelay: 12,
  minSpacing: 380,         // m between two live events
  discoverR: 750,          // marker/notification range for leads
  spawnR: 520,             // entities exist inside this
  despawnR: 820,           // ... and are released beyond this (hysteresis)
  frameR: 600,             // per-frame update only inside this
  abandonR: 1300,          // engaged event is failed beyond this
  expire: [420, 720],      // lifetime of an unattended lead (s)
  logicHz: 4,
  spontaneous: true,
};

export const regionOf = (x, z) => (Math.hypot(x, z) < 240 ? 'tower' : districtOf(x, z));

const _p = new THREE.Vector3();
// a road intersection ring-sampled around `center`; filter(node) optional
export function pickRoadSpot(world, center, minD, maxD, filter = null, tries = 30) {
  const nodes = world.layout?.nodes;
  if (!nodes?.length) return null;
  for (let i = 0; i < tries; i++) {
    const n = nodes[(Math.random() * nodes.length) | 0];
    if (n.z < -1100 || n.z > 1900 || Math.abs(n.x) > 1600) continue;
    const d = Math.hypot(n.x - center.x, n.z - center.z);
    if (d < minD || d > maxD) continue;
    if (world.isWater?.(n.x, n.z)) continue;
    if (filter && !filter(n)) continue;
    const x = n.x + (n.ns?.width || 20) * 0.9, z = n.z + (n.ew?.width || 20) * 0.9;
    return new THREE.Vector3(x, world.groundHeight(x, z), z);
  }
  return null;
}

export class Spawner {
  constructor(mgr) { this.mgr = mgr; this.next = CONFIG.firstDelay; this.lastType = null; this.attempts = 0; }

  _weight(def, hour, weather, live, save) {
    const d = save.data;
    if (live.some((e) => e.type === def.id) && (def.maxConcurrent ?? 1) <= live.filter((e) => e.type === def.id).length) return 0;
    if ((d.cooldowns[def.id] || 0) > this.mgr.time) return 0;
    if (def.scale === 'medium' && live.filter((e) => e.def.scale === 'medium').length >= CONFIG.maxMedium) return 0;
    if (def.scale === 'large') return 0;
    if (def.gate && !def.gate(this.mgr)) return 0;      // type-specific veto (e.g. villains never during a major threat)
    const done = Object.values(d.completed).reduce((a, b) => a + b, 0);
    if ((def.minCompleted || 0) > done) return 0;
    let w = def.weight ?? 1;
    w *= def.time ? def.time(hour) : 1;
    w *= def.weather ? (def.weather[weather] ?? 1) : 1;
    const recent = d.history.slice(-4).filter((h) => h.type === def.id || h.root === def.id).length;
    w *= recent ? 0.3 / recent : 1;
    // category balance: shared table (weights.js) x the same recency idea applied per family
    const active = new Set(live.map((e) => e.type));
    w *= categoryMult(def.category, { hour, weather, active });
    w *= recencyMult(d.history.slice(-8).map((h) => getType(h.root || h.type)?.category), def.category, { base: 0.6 });
    if (this.lastType === def.id) return 0;     // never the same type twice in a row
    return w;
  }

  // returns the created event or null
  tick(dt) {
    const m = this.mgr;
    if (!CONFIG.spontaneous) return null;
    this.next -= dt;
    if (this.next > 0) return null;
    const live = m.events.filter((e) => isLive(e.state));
    if (live.length >= CONFIG.maxLive || live.some((e) => e.scale === 'large')) { this.next = 6; return null; }
    this.next = CONFIG.minInterval * (0.8 + Math.random() * 0.6);
    return this.spawnOne(live);
  }

  spawnOne(live = this.mgr.events.filter((e) => isLive(e.state))) {
    const m = this.mgr;
    const hour = m.ctx.env.hours;
    const weather = m.ctx.env.weatherKey;
    const defs = spawnableTypes();
    const ws = defs.map((d) => this._weight(d, hour, weather, live, m.save));
    for (let attempt = 0; attempt < 6; attempt++) {
      const total = ws.reduce((a, b) => a + b, 0);
      if (total <= 0) return null;
      let r = Math.random() * total, k = 0;
      while (k < ws.length - 1 && (r -= ws[k]) > 0) k++;
      const def = defs[k];
      ws[k] = 0;                                      // do not retry the same type this round
      const pos = def.pickLocation?.(m.ctx, m.ctx.player.position);
      if (!pos) continue;
      if (live.some((e) => Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z) < CONFIG.minSpacing)) continue;
      const region = regionOf(pos.x, pos.z);
      const rw = def.regions ? (def.regions[region] ?? 0.35) : 1;
      if (Math.random() > Math.min(1, rw / 1.2)) continue;      // region fit
      if (['crime', 'pursuit', 'villain'].includes(def.category) && Math.random() > crimeFactor(region)) continue;   // reputation calms a district
      this.lastType = def.id;
      return m.create(def.id, pos, { region });
    }
    return null;
  }
}

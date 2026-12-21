// ---------------------------------------------------------------------------
// Tunables for the Free Roam Leviathan invasion. Everything that changes the
// size of the fight (unit caps, spawn cadence, destruction budget) lives here
// so it can be balanced without touching the systems.
// ---------------------------------------------------------------------------
export const INVASION = {
  // the creature: ~5x the old 64 m capital ship
  length: 330,
  bodySegments: 18,
  segmentSpacing: 15.5,
  maxRadius: 31,
  health: 4800,

  // Chitauri: simultaneous units per quality preset (pool size = max of these)
  maxChitauri: { min: 20, low: 40, medium: 60, high: 80 },
  trickleEvery: [1.3, 2.4],        // seconds between small launches
  trickleSize: [1, 3],
  waveEvery: [20, 28],             // seconds between big deployments
  waveSize: [12, 18],
  despawnDist: 1700,               // non-hunters beyond this are recycled
  lodNear: 230,                    // detailed mesh inside this range
  drawDist: 2200,
  globalShotsPerSec: 6,            // swarm-wide fire budget (keeps it fair)
  shotDamage: 3,
  maxHunters: 14,                  // units allowed to chase the player at once

  // destruction
  maxCraters: 220,                 // remembered on the CPU
  gpuCraters: 96,                  // nearest ones carved by the facade shader
  maxNewCratersPerFrame: 2,
  debrisChunks: 420,
  glassShards: 280,
};

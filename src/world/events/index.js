// Living world entry point: registers every event type and builds the manager.
import './types/holdup.js';
import './types/chase.js';
import './types/blaze.js';
import './types/rescue.js';
import './types/trapped.js';
import './types/emergency.js';
import './types/gangop.js';
import './types/gangbase.js';
import './types/geo.js';
import './types/drones.js';
import './types/rings.js';
import './types/gang.js';
import './types/towerfire.js';
import './types/convoy.js';
import './types/investigate.js';
import './types/minivillain.js';
import './types/villainbase.js';
import './types/villain.js';
import './types/datacache.js';
import './types/droneRace.js';
import './types/storm.js';
import './types/blackout.js';
import './types/accident.js';
import './types/escort.js';
import './types/ambush.js';
import './types/intercept.js';
import './types/skill.js';
import './types/search.js';
import './large.js';
import * as THREE from 'three';
import { LivingWorld } from './manager.js';
import { CONFIG } from './spawner.js';

export { LivingWorld, CONFIG };
export { livingSave } from './save.js';
export { allTypes } from './registry.js';

// Large-event hooks (phase 1: wiring only). Big threats reuse the existing
// systems; a future "escalation" transition can call mgr.triggerLarge(kind).
export function createLiving(deps) {
  const { enemies, player } = deps;
  const large = {
    leviathan() {
      const p = player.position, yaw = player.yaw || 0;
      enemies.spawnBoss(new THREE.Vector3(p.x - Math.sin(yaw) * 650, 640, p.z - Math.cos(yaw) * 650), { portal: true });
    },
    // chitauri / hulk battles are the large event types in large.js (they use enemies.invasion.swarm / .hulk)
  };
  const mgr = new LivingWorld({ ...deps, large });
  mgr.triggerLarge = (kind) => { if (!large[kind]) return false; large[kind](); mgr.ui.toast('MAJOR THREAT', kind.toUpperCase(), 'special'); return true; };
  return mgr;
}

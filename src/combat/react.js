import * as THREE from 'three';

// ---------------------------------------------------------------------------
// One place for "what happens to an enemy when the suit hits it": damage
// plus a reaction sized and aimed by the blow. Enemy types opt in with
// `e.knock(dir, power, kind)` (drones tumble away, turrets rock and stall);
// Chitauri units are shoved through their velocity. Story targets without a
// knock() just take the damage (their missions animate them).
//
//   kind: 'melee' | 'finisher' | 'blast' | 'beam' | 'laser' | 'bullet'
//   power: ~0.3 (bullet) .. 1 (punch) .. 2.5 (finisher / slam)
// ---------------------------------------------------------------------------
const _d = new THREE.Vector3();

export function knock(e, dir, power = 1, kind = 'melee') {
  if (!e || !dir) return;
  if (e.knock) { e.knock(dir, power, kind); return; }
  if (e.kind === 'chitauri' && e.vel) {
    e.vel.addScaledVector(dir, 3 + power * 9);
    e.vel.y += 1 + power * 2.5;
  }
}

// damage + reaction; `enemies` is the manager / target registry
export function hitEnemy(enemies, e, amount, at, dir, power = 1, kind = 'melee') {
  if (!e?.alive) return false;
  if (e.takeDamage) e.takeDamage(amount, at); else enemies?._damage?.(e, amount, at);
  if (power > 0) knock(e, dir, power, kind);
  return true;
}

// radial: every live enemy inside `radius` of `pos` (falloff with distance)
export function blastEnemies(enemies, pos, radius, damage, power = 1.5, kind = 'blast', except = null) {
  let n = 0;
  for (const e of enemies?.list || []) {
    if (!e.alive || e === except) continue;
    const r = e.radius || 1.5;
    const d = e.position.distanceTo(pos);
    if (d > radius + r) continue;
    const k = 1 - Math.min(1, Math.max(0, d - r) / radius) * 0.7;
    _d.copy(e.position).sub(pos);
    if (_d.lengthSq() < 1e-4) _d.set(0, 1, 0);
    _d.normalize();
    _d.y = Math.max(_d.y, 0.25);
    hitEnemy(enemies, e, damage * k, e.position.clone().addScaledVector(_d, -r * 0.6), _d.normalize(), power * k, kind);
    n++;
  }
  return n;
}

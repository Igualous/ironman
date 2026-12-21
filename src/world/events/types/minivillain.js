// CINDERWING: a lone armored flyer with its own attack pattern.
//   ORBIT (burst fire) -> LOCK (telegraph ring on you) -> DIVE -> RECOVER (hull exposed, +50% damage)
//   and once below half hull a NOVA: a pulse with a growing ring you must leave.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';

let GEO = null;
const MATS = {};
function build() {
  if (GEO) return;
  const part = (g, hex, f) => { g = g.index ? g.toNonIndexed() : g; f?.(g); const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  GEO = mergeGeometries([
    part(new THREE.IcosahedronGeometry(2.4, 0), 0x4a1d18),
    part(new THREE.BoxGeometry(9, 0.25, 2.6), 0x2b2f38, (g) => g.translate(0, 0.2, 0.8)),
    part(new THREE.ConeGeometry(0.9, 3.4, 5), 0xff5a2a, (g) => { g.rotateX(Math.PI / 2); g.translate(0, 0, -3.4); }),
    part(new THREE.SphereGeometry(0.9, 8, 6), 0xffb347, (g) => g.translate(0, -0.2, 2.2)),
  ]);
  MATS.body = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.45, emissive: 0x401006, emissiveIntensity: 0.7 });
}
const _d = new THREE.Vector3(), _o = new THREE.Vector3();
const RING = new THREE.Color(1, 0.35, 0.15);

export default registerType({
  id: 'cinderwing', name: 'CINDERWING', category: 'villain', scale: 'medium',
  weight: 0.55, cooldown: 260, par: 70, radius: 190, difficulty: 2, minCompleted: 3,
  regions: { tech: 1.3, financial: 1.2, commercial: 1, industrial: 1.1, leisure: 0.8, tower: 0.9, residential: 0.5, suburb: 0.4 },
  time: (h) => (h >= 18 || h < 6 ? 1.4 : 0.9),
  rewards: { credits: 260, components: 4, cosmetic: 'cinder_trail', blueprint: 'community_liaison', database: 'cinderwing_airframe', achievement: 'wing_clipper' },
  pickLocation: (ctx, p) => pickRoadSpot(ctx.world, p, 450, 1000),

  create(ev) {
    ev.desc = 'A rogue flyer is burning its way across the district. It strafes, locks on, then dives: keep moving, strike when it recovers.';
    ev.data = { hits: 0, nova: false };
    ev.objectives = [
      { id: 'kill', text: 'Bring down CINDERWING', progress: '' },
      { id: 'clean', text: 'Never get hit by its dive', optional: true },
    ];
  },
  spawn(ev, ctx) {
    build();
    const g = new THREE.Group(), m = new THREE.Mesh(GEO, MATS.body); g.add(m); ctx.scene.add(g);
    const hp = 520 + ev.difficulty * 110;
    const c = {
      kind: 'cinder', label: 'CINDERWING', group: g, alive: true, health: hp, maxHealth: hp, radius: 4.5, position: g.position,
      st: 'idle', t: 0, shot: 0, burst: 0, ang: Math.random() * 6.28, lock: new THREE.Vector3(), hitDone: false, nova: 0,
      takeDamage: (a, h) => ctx.enemies._damage(c, a * (c.st === 'recover' ? 1.5 : 1), h),
      onDeath: () => { ctx.scene.remove(g); ctx.fx.explosion(g.position.clone(), 3.2, true); },
    };
    g.position.set(ev.pos.x, ev.pos.y + 55, ev.pos.z);
    ctx.enemies.list.push(c); ev.ent.c = c; ev.ent.ring = null;
  },
  despawn(ev, ctx) {
    const c = ev.ent.c; if (!c) return;
    c.alive = false; ctx.scene.remove(c.group);
    const i = ctx.enemies.list.indexOf(c); if (i >= 0) ctx.enemies.list.splice(i, 1);
    ev.ent.c = null;
  },
  frame(ev, dt, ctx) {
    const c = ev.ent.c, pl = ctx.player; if (!c || !c.alive) return;
    c.t += dt;
    const P = pl.position, pos = c.position;
    ev.pos.set(pos.x, ev.pos.y, pos.z);
    if (ev.state !== 'active') { c.ang += dt * 0.4; pos.set(ev.pos.x + Math.cos(c.ang) * 0.1, pos.y, pos.z); c.group.rotation.y += dt * 0.4; return; }
    const hpF = c.health / c.maxHealth;
    if (hpF < 0.5 && !ev.data.nova && c.st !== 'nova' && c.st !== 'dive') { ev.data.nova = true; c.st = 'nova'; c.t = 0; c.novaAt = pos.clone(); ctx.hud.jarvis('Energy surge. Get clear of it, sir!'); }
    switch (c.st) {
      case 'idle': c.st = 'orbit'; c.t = 0; break;
      case 'orbit': {
        c.ang += dt * 0.7;
        _d.set(P.x + Math.cos(c.ang) * 60, P.y + 26 + Math.sin(c.ang * 2) * 6, P.z + Math.sin(c.ang) * 60).sub(pos);
        pos.addScaledVector(_d, Math.min(1, dt * 1.6));
        c.shot -= dt;
        if (c.shot <= 0) { c.burst = 3; c.shot = 1.1; }
        if (c.burst > 0 && ((c.t * 10) | 0) % 2 === 0 && c.burstT !== (c.t * 10 | 0)) {
          c.burstT = c.t * 10 | 0; c.burst--;
          _d.copy(P).sub(pos); _d.x += (Math.random() - 0.5) * 8; _d.y += (Math.random() - 0.5) * 5; _d.normalize();
          ctx.enemies.fireShot(_o.copy(pos).addScaledVector(_d, 3), _d, 120, 7);
        }
        if (c.t > 6.5) { c.st = 'lock'; c.t = 0; c.lock.copy(P); ctx.fx.ring(P.clone(), RING, 14, 1.1); ctx.hud.alert?.('CINDERWING LOCKED ON', 'warn', 1.2); }
        break;
      }
      case 'lock':
        _d.copy(c.lock).sub(pos).normalize(); pos.y += Math.sin(c.t * 18) * 0.15; pos.addScaledVector(_d, -4 * dt);
        if (c.t > 1.1) { c.st = 'dive'; c.t = 0; c.hitDone = false; c.lock.copy(P); }
        break;
      case 'dive': {
        _d.copy(c.lock).sub(pos); const dist = _d.length(); _d.normalize();
        pos.addScaledVector(_d, Math.min(dist, 110 * dt));
        if (!c.hitDone && pos.distanceTo(P) < 8 && !pl.dead) { c.hitDone = true; pl.takeDamage(16 * (ev.difficulty / 2), pos); ev.data.hits++; ctx.mgr.setObj(ev, 'clean', { done: false }); ctx.fx.explosion(P.clone(), 1.2, false); }
        if (dist < 3 || c.t > 2.2) { c.st = 'recover'; c.t = 0; ctx.fx.ring(pos.clone(), new THREE.Color(0.5, 0.9, 1), 10, 0.6); }
        break;
      }
      case 'recover':
        pos.y += 9 * dt; pos.addScaledVector(_d.copy(P).sub(pos).setY(0).normalize(), -6 * dt);
        if (c.t > 2.4) { c.st = 'orbit'; c.t = 0; c.shot = 0.5; }
        break;
      case 'nova':
        pos.y += (c.novaAt.y + 12 - pos.y) * Math.min(1, dt * 2);
        if (c.t < dt * 1.5) ev.ent.ring = 0;
        ev.ent.ring = Math.min(1, c.t / 2.2);
        if (((c.t * 6) | 0) !== c.rt) { c.rt = (c.t * 6) | 0; ctx.fx.ring(pos.clone(), RING, 12 + ev.ent.ring * 52, 0.35); }
        if (c.t >= 2.2) {
          ctx.fx.explosion(pos.clone(), 2.6, true);
          if (pos.distanceTo(P) < 64 && !pl.dead) { pl.takeDamage(14, pos); ev.data.hits++; }
          c.st = 'recover'; c.t = 0; ev.ent.ring = null;
        }
        break;
    }
    c.group.lookAt(P.x, pos.y, P.z);
  },
  logic(ev, dt, ctx) {
    const c = ev.ent.c, m = ctx.mgr;
    if (!ev.spawned || !c) return;
    if (!c.alive) {
      if (ev.data.hits === 0) m.setObj(ev, 'clean', { done: true });
      m.complete(ev, ev.data.hits ? 'downed' : 'clean kill');
    } else m.setObj(ev, 'kill', { progress: `${Math.round((c.health / c.maxHealth) * 100)}%` });
    if (ev.state === 'active' && ctx.player.dead) m.fail(ev, 'player down');
  },
});

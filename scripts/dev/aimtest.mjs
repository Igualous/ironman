// Headless test of the repulsor aim assist (src/combat/aim.js): no browser.
//   node scripts/dev/aimtest.mjs
import * as THREE from 'three';
import { AimAssist, ASSIST } from '../../src/combat/aim.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const SPEED = 720;
// a wall: box x[-10,10] y[0,60] z[-120,-110]
const wall = { min: V(-10, 0, -120), max: V(10, 60, -110) };
const world = {
  raycast(o, d, maxT) {
    let t0 = 0, t1 = maxT;
    for (const ax of ['x', 'y', 'z']) {
      if (Math.abs(d[ax]) < 1e-9) { if (o[ax] < wall.min[ax] || o[ax] > wall.max[ax]) return null; continue; }
      let a = (wall.min[ax] - o[ax]) / d[ax], b = (wall.max[ax] - o[ax]) / d[ax];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
      if (t0 > t1) return null;
    }
    return t0 > 0 || t0 === 0 ? t0 : null;
  },
};
const open = { raycast: () => null };
const mk = (x, y, z, r = 1.2) => ({ alive: true, position: V(x, y, z), radius: r });
let fails = 0;
const ok = (name, cond, extra = '') => { console.log((cond ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  ' + extra : '')); if (!cond) fails++; };
const deg = (r) => (r * 180 / Math.PI).toFixed(2);

// does a bolt leaving `muzzle` along `dir` at SPEED pass within r of the (moving) target?
function hits(muzzle, dir, e, vel) {
  let best = 1e9;
  for (let t = 0; t < 2; t += 0.001) {
    const b = muzzle.clone().addScaledVector(dir, SPEED * t);
    const p = e.position.clone().addScaledVector(vel || V(0, 0, 0), t);
    best = Math.min(best, b.distanceTo(p));
  }
  return best <= e.radius + 0.35;   // bolt radius
}
const cam = V(0, 10, 0), look = V(0, 0, -1), muzzle = V(0.6, 9.4, -0.5);
const off = (e, deg2) => { const a = THREE.MathUtils.degToRad(deg2); const d = e.position.distanceTo(cam); return a * d; };

// 1. stationary ground target, 3 deg off the crosshair, 90 m away
{
  const A = new AimAssist({ enemies: { list: [] }, world: open });
  const e = mk(Math.tan(THREE.MathUtils.degToRad(3)) * 90, 10, -90);
  A.enemies.list.push(e); A.update(1 / 60);
  const plain = e.position.clone().sub(muzzle);   // crosshair ray ignoring assist: straight -z
  const r = A.resolve(cam, look, muzzle, SPEED, false);
  ok('stationary ground target inside cone is assisted', !!r && r.target === e, r ? `dev ${deg(r.dev)} deg` : '');
  ok('  ...and the corrected shot hits', r && hits(muzzle, r.dir, e));
  ok('  ...while the un-assisted crosshair ray misses', !hits(muzzle, look.clone(), e));
}
// 2. moving target (lateral 25 m/s at 120 m): lead
{
  const A = new AimAssist({ enemies: { list: [] }, world: open });
  const e = mk(2, 10, -100, 1.5);
  A.enemies.list.push(e);
  const vel = V(25, 0, 0);
  for (let i = 0; i < 40; i++) { e.position.addScaledVector(vel, 1 / 60); A.update(1 / 60); }
  e.position.x -= 0; // now at x ~ 2 + 16.7
  const lookAt = e.position.clone().sub(cam).normalize().add(V(-0.012, 0, 0)).normalize();   // crosshair a bit behind the target
  const r = A.resolve(cam, lookAt, muzzle, SPEED, true);
  ok('moving ground target is assisted', !!r && r.target === e);
  ok('  ...with lead, the bolt arrives where the target will be', r && hits(muzzle, r.dir, e, vel), r ? `estimated v=${A.velocityOf(e).x.toFixed(1)} m/s` : '');
  ok('  ...without lead (aimed at the current position) it would miss', !hits(muzzle, e.position.clone().sub(muzzle).normalize(), e, vel));
}
// 3. aerial target climbing + crossing, in flight
{
  const A = new AimAssist({ enemies: { list: [] }, world: open });
  const e = mk(-15, 60, -200, 2);
  A.enemies.list.push(e);
  const vel = V(18, 6, -10);
  for (let i = 0; i < 40; i++) { e.position.addScaledVector(vel, 1 / 60); A.update(1 / 60); }
  const lookAt = e.position.clone().sub(cam).normalize().add(V(0.02, -0.01, 0)).normalize();
  const r = A.resolve(cam, lookAt, muzzle, SPEED, true);
  ok('aerial moving target is assisted', !!r && r.target === e, r ? `dev ${deg(r.dev)} deg` : '');
  ok('  ...and hit', r && hits(muzzle, r.dir, e, vel));
}
// 4. target behind a building: no pick (line of sight)
{
  const A = new AimAssist({ enemies: { list: [] }, world });
  const e = mk(0, 8, -160, 2);                      // behind the wall at z=-110..-120
  A.enemies.list.push(e); A.update(1 / 60);
  const r = A.resolve(cam, look, muzzle, SPEED, true);
  ok('target behind a building is NOT picked', r === null);
  const e2 = mk(0, 110, -160, 2);                   // same line but above the roofline: visible
  A.enemies.list.length = 0; A.enemies.list.push(e2); A.update(1 / 60);
  const lookUp = e2.position.clone().sub(cam).normalize();
  ok('same target above the roofline IS picked', !!A.resolve(cam, lookUp, muzzle, SPEED, true));
}
// 5. outside the cone: no correction, and not homing
{
  const A = new AimAssist({ enemies: { list: [mk(Math.tan(THREE.MathUtils.degToRad(12)) * 80, 10, -80)] }, world });
  A.update(1 / 60);
  ok('target 12 deg off the crosshair is ignored (small cone, not homing)', A.resolve(cam, look, muzzle, SPEED, true) === null);
  const inFlight = mk(Math.tan(THREE.MathUtils.degToRad(5.6)) * 80, 10, -80);
  const inGround = mk(Math.tan(THREE.MathUtils.degToRad(5.6)) * 80, 10, -80);
  const A2 = new AimAssist({ enemies: { list: [inFlight] }, world }); A2.update(1 / 60);
  ok('5.6 deg off: picked in flight (cone ' + deg(ASSIST.coneFlight) + ')', !!A2.resolve(cam, look, muzzle, SPEED, true));
  const A3 = new AimAssist({ enemies: { list: [inGround] }, world }); A3.update(1 / 60);
  ok('5.6 deg off: not picked on foot (cone ' + deg(ASSIST.coneGround) + ')', A3.resolve(cam, look, muzzle, SPEED, false) === null);
}
// 6. hysteresis: two close candidates, crosshair jitter must not flip the lock
{
  const a = mk(-4, 10, -100, 1.2), b = mk(4, 10, -100, 1.2);
  const A = new AimAssist({ enemies: { list: [a, b] }, world });
  A.update(1 / 60);
  let flips = 0, last = null, picks = 0;
  for (let i = 0; i < 120; i++) {
    A.update(1 / 60);
    const wob = Math.sin(i * 0.9) * 0.0085;                    // crosshair swings across the midpoint (~0.5 deg)
    const l = V(wob, 0, -1).normalize();
    const r = A.resolve(cam, l, muzzle, SPEED, true);
    if (r) { picks++; if (last && r.target !== last) flips++; last = r.target; }
  }
  ok('hysteresis: no target flip while the crosshair jitters between two targets', flips === 0 && picks > 100, `flips=${flips} picks=${picks}`);
}
// 7. nearer central target preferred over far central target
{
  const near = mk(0.5, 10, -40, 1.2), far = mk(-0.5, 10, -300, 1.2);
  const A = new AimAssist({ enemies: { list: [far, near] }, world }); A.update(1 / 60);
  const r = A.resolve(cam, look, muzzle, SPEED, true);
  ok('prefers the near, central target over a far one', r?.target === near);
}
// 8. dead targets are ignored
{
  const e = mk(0, 10, -50); e.alive = false;
  const A = new AimAssist({ enemies: { list: [e] }, world }); A.update(1 / 60);
  ok('dead target ignored', A.resolve(cam, look, muzzle, SPEED, true) === null);
}
void off;
console.log(fails ? `\n${fails} FAILED` : '\nall aim-assist checks passed');
process.exit(fails ? 1 : 0);

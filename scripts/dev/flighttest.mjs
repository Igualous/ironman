// Dev: flight numbers, barrel roll and building collisions on the combat bench.
//   node scripts/dev/flighttest.mjs      (ABIL_URL default http://localhost:5341/)
// 1) per armor: old -> new cruise / turbo / climb (formula) and the measured speeds
// 2) TAB + A / D roll: state phases, duration, velocity & altitude preserved
// 3) building collisions by class: damage, speed lost, altitude lost, direction, control back after ~1 s
import { chromium } from 'playwright';
const url = process.env.ABIL_URL || 'http://localhost:5341/';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const errs = [];
const ids = ['mk2', 'mk3', 'mk6', 'mk7', 'mk42', 'mk50', 'mk85', 'warmachine', 'hulkbuster', 'stealth'];
const rows = [];
for (const id of ids) {
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
  page.on('pageerror', (e) => errs.push(`${id}: ${e.message}`));
  await page.goto(url + 'dev/abilities.html?suit=' + id + '&q=min');
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  const r = await page.evaluate(async () => {
    const { P, step, keys } = window.B;
    const FP = await import('/src/flightProfile.js');
    const def = P.def;
    const legacy = FP.legacyProfile(def), now = P.flight;
    const out = { legacy, now: { ...now } };
    // cruise: W for 8 s
    window.B.fly(400); P.energy = 999; P.def.stats.maxEnergy = 999;
    keys.add('KeyW'); let vmax = 0; for (let i = 0; i < 8 * 60; i++) { step(1 / 60); vmax = Math.max(vmax, P.speed); } out.mCruise = +vmax.toFixed(1);
    // turbo: W + Tab
    keys.add('Tab'); vmax = 0; for (let i = 0; i < 8 * 60; i++) { P.energy = 999; step(1 / 60); vmax = Math.max(vmax, P.speed); } out.mTurbo = +vmax.toFixed(1);
    keys.delete('Tab'); keys.delete('KeyW');
    // climb: stop, then Space alone
    window.B.fly(100); P.pitch = 0; step(0.2);
    keys.add('Space'); vmax = 0; for (let i = 0; i < 6 * 60; i++) { step(1 / 60); vmax = Math.max(vmax, P.velocity.y); } out.mClimb = +vmax.toFixed(1);
    keys.delete('Space');
    return out;
  });
  rows.push({ id, ...r });
  await page.close();
}
console.log('armor        cruise old->new (meas)   turbo old->new (meas)   climb old->new (meas)   accel  brake ctrl weight');
for (const r of rows) {
  const f = (a, b, m) => `${a.toFixed(1).padStart(6)} -> ${b.toFixed(1).padStart(5)} (${String(m).padStart(5)})`;
  console.log(r.id.padEnd(11), f(r.legacy.cruise, r.now.cruise, r.mCruise), ' ', f(r.legacy.turbo, r.now.turbo, r.mTurbo), ' ', f(r.legacy.climb, r.now.climb, r.mClimb), ' ', r.now.accel.toFixed(0).padStart(4), r.now.brake.toFixed(2), r.now.control.toFixed(2), r.now.weight.toFixed(2));
}

// ---- roll + collisions (Mark VII, plus Hulkbuster / Shadow timings for the roll) ----
for (const suit of ['mk7', 'stealth', 'hulkbuster']) {
  const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
  page.on('pageerror', (e) => errs.push(`roll ${suit}: ${e.message}`));
  await page.goto(url + 'dev/abilities.html?suit=' + suit + '&q=min');
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  const r = await page.evaluate(() => {
    const { P, step, keys } = window.B;
    const out = {};
    P.def.stats.maxEnergy = 999;
    window.B.fly(300); P.energy = 999;
    P.yaw = 0; P.pitch = 0;
    keys.add('KeyW'); keys.add('Tab');
    for (let i = 0; i < 3 * 60; i++) { P.energy = 999; step(1 / 60); }
    const v0 = P.velocity.clone(), y0 = P.position.y;
    // A during TAB: roll left
    keys.add('KeyA');
    const phases = []; let maxAng = 0, minVy = 99, maxVy = -99, vdrift = 0, lastPhase = '';
    for (let i = 0; i < 100; i++) {
      step(1 / 60);
      const R = P.rollState;
      if (R.phase !== lastPhase) { phases.push(`${R.phase}@${(i / 60).toFixed(2)}`); lastPhase = R.phase; }
      if (R.active) maxAng = Math.max(maxAng, R.angle);
      minVy = Math.min(minVy, P.velocity.y); maxVy = Math.max(maxVy, P.velocity.y);
      vdrift = Math.max(vdrift, Math.abs(P.speed - v0.length()));
      if (i === 5) keys.delete('KeyA');
    }
    out.roll = { phases, side: P.rollState.side, dur: +P.rollState.dur.toFixed(2), maxAngleDeg: +(maxAng * 57.3).toFixed(0), speedDrift: +vdrift.toFixed(1), vy: [+minVy.toFixed(2), +maxVy.toFixed(2)], altChange: +(P.position.y - y0).toFixed(2), cd: +P.rollState.cd.toFixed(2), count: P.rollState.count };
    // roll right right after: blocked by cooldown?
    keys.add('KeyD'); step(1 / 60); keys.delete('KeyD'); out.rollBlockedByCd = P.rollState.active === false || P.rollState.count === 1;
    // without TAB: A is strafe, no roll
    keys.delete('Tab'); keys.delete('KeyW'); P.rollState.cd = 0; const c0 = P.rollState.count;
    keys.add('KeyA'); for (let i = 0; i < 30; i++) step(1 / 60); keys.delete('KeyA');
    out.noTabNoRoll = P.rollState.count === c0;
    return out;
  });
  console.log('ROLL', suit, JSON.stringify(r));
  await page.close();
}

const classes = [
  { name: 'light facade (h 20)', box: [[-60, 0, -200], [60, 20, -190]], y: 10 },
  { name: 'strong tower (h 250)', box: [[-60, 0, -200], [60, 250, -190]], y: 100 },
  { name: 'bridge pillar', box: [[-60, 0, -200], [60, 96, -190]], y: 50, tag: 'pillar' },
  { name: 'small object (3 m)', box: [[-1.5, 0, -200], [1.5, 3, -197]], y: 0.4 },
];
for (const dir of ['frontal', 'lateral']) {
  for (const cl of classes) {
    const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
    page.on('pageerror', (e) => errs.push(`col ${cl.name}: ${e.message}`));
    await page.goto(url + 'dev/abilities.html?suit=mk7&q=min');
    await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
    const r = await page.evaluate(([cl, dir]) => {
      const { P, step, keys } = window.B;
      window.B.addWall(cl.box[0], cl.box[1], cl.tag);
      if (cl.tag) { /* bench walls have no tag: tag the last one */ }
      P.def.stats.maxEnergy = 999;
      window.B.fly(cl.y); P.energy = 999; P.health = P.def.stats.maxHealth;
      if (dir === 'lateral') { P.group.position.x = -120; P.group.position.z = -160; P.yaw = -70 * Math.PI / 180; }   // a glancing pass: 70 deg off the wall normal
      P.pitch = 0;
      keys.add('KeyW'); keys.add('Tab');
      const hp0 = P.health; let vmax = 0, hit = false, vAt = 0, yAt = 0, t = 0, ctl = [];
      for (let i = 0; i < 6 * 60; i++) {
        P.energy = 999; step(1 / 60);
        vmax = Math.max(vmax, P.speed);
        const CS = P.collisionState;
        if (CS.active && !hit) { hit = true; vAt = P.speed; yAt = P.position.y; t = i; }
        if (hit && (i - t) % 15 === 0 && i - t <= 75) ctl.push(+CS.control.toFixed(2));
      }
      const CS = P.collisionState;
      return { kind: CS.kind, direction: CS.direction, side: CS.side, hit, intoSpeed: CS.speed, hpLost: +(hp0 - P.health).toFixed(1), hpPct: +((hp0 - P.health) / P.def.stats.maxHealth * 100).toFixed(1), speedBefore: +vmax.toFixed(0), speedAfter: +vAt.toFixed(0), controlRamp: ctl, count: CS.count };
    }, [cl, dir]);
    console.log('COLLISION', dir.padEnd(8), cl.name.padEnd(22), JSON.stringify(r));
    await page.close();
  }
}
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n'));
await browser.close();

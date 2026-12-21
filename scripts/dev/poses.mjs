// Dev: procedural-pose screenshots + checks on the combat bench (dev/abilities.html).
//   POSE_URL=http://localhost:5461/ OUT=/path/prefix SUIT=mk7 node scripts/dev/poses.mjs <scenario>
// scenarios: beam-still beam-move fall collision-front collision-side roll fire power-move all
import { chromium } from 'playwright';
const url = process.env.POSE_URL || 'http://localhost:5341/';
const out = process.env.OUT || '/tmp/pose';
const suit = process.env.SUIT || 'mk7';
const which = process.argv[2] || 'all';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const errs = [];
async function open(w = 1500, h = 500) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', (e) => errs.push(e.message + ' ' + (e.stack || '').split('\n')[1]));
  await page.goto(url + `dev/abilities.html?suit=${suit}&q=min&wall=1`);
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  await page.evaluate(() => {
    window.B.P.def.stats.maxEnergy = 9999; window.B.P.energy = 9999;
    // views relative to the player: side / front / back-3/4 (yaw 0 faces -z)
    window.V = (names, d = 4, h = 1.1) => names.map((n) => {
      const p = window.B.P.position, o = { side: [d, h, 0], front: [0, h, -d], back: [0, h + 0.2, d], q34: [d * 0.75, h + 0.4, -d * 0.7] }[n];
      return { pos: [p.x + o[0], p.y + o[1], p.z + o[2]], at: [p.x, p.y + 1.0, p.z], fov: 38 };
    });
  });
  return page;
}
const shot = async (page, name, views = ['side', 'front', 'q34'], d = 4) => {
  await page.evaluate(([v, d]) => window.B.render(window.V(v, d), {}), [views, d]);
  await page.screenshot({ path: `${out}-${name}.png` });
};
const step = (page, s) => page.evaluate((s) => window.B.step(s), s);
const ev = (page, f, a) => page.evaluate(f, a);
const run = {
  async 'beam-still'() {
    const page = await open(); await ev(page, () => window.B.fly(40));
    await step(page, 0.3);
    await ev(page, () => window.B.hold(2, true));
    const rows = [];
    const probe = () => ev(page, () => {
      const { P, W } = window.B; const S = P.suit, V = P.position.constructor;
      const r = S.reactor.getWorldPosition(new V()), t = S.torso.getWorldPosition(new V()), g = W.beamFx.group;
      return { st: W.beam.state, t: +W.beam.t.toFixed(2), reactorToTorso: +r.distanceTo(t).toFixed(3), beamStart: g.visible ? +g.position.distanceTo(r).toFixed(3) : null, torsoX: +S.torso.rotation.x.toFixed(2), layer: P.layers.info.w.beam };
    });
    let k = 0;
    for (const [lab, s] of [['prep', 0.12], ['gather', 0.2], ['arch', 0.18], ['peak', 0.2], ['sustain', 0.6], ['sustain2', 0.6]]) {
      await step(page, s); rows.push({ lab, ...(await probe()) });
      await shot(page, `beam-still-${lab}`, ['side', 'front', 'q34']); k++;
    }
    await ev(page, () => window.B.hold(2, false));
    for (const [lab, s] of [['end', 0.12], ['return1', 0.4], ['return2', 0.6]]) { await step(page, s); rows.push({ lab, ...(await probe()) }); if (lab !== 'return2') await shot(page, `beam-still-${lab}`); }
    console.log('BEAM-STILL', JSON.stringify(rows.map((r) => `${r.lab}: ${r.st} w=${r.layer} reactor-torso=${r.reactorToTorso} beamStart-reactor=${r.beamStart}`), null, 1));
    await page.close();
  },
  async 'beam-move'() {
    for (const [name, keys] of [['fwd', ['KeyW']], ['lat', ['KeyD']], ['up', ['Space']]]) {
      const page = await open(); await ev(page, () => window.B.fly(60)); await step(page, 0.3);
      await ev(page, () => window.B.hold(2, true)); await step(page, 0.9);
      const p0 = await ev(page, () => window.B.P.position.toArray());
      for (const k of keys) await ev(page, (k) => window.B.hold(k, true), k);
      await step(page, 1.0);
      const p1 = await ev(page, () => window.B.P.position.toArray());
      const d = Math.hypot(...p1.map((v, i) => v - p0[i]));
      console.log('BEAM-MOVE', name, 'moved m=', d.toFixed(1), 'state', await ev(page, () => window.B.W.beam.state));
      await shot(page, `beam-move-${name}`, ['side', 'front', 'q34'], 5);
      await page.close();
    }
    // on the ground
    const page = await open(); await ev(page, () => window.B.hold(2, true)); await step(page, 0.8);
    const p0 = await ev(page, () => window.B.P.position.toArray()); await ev(page, () => window.B.hold('KeyW', true)); await step(page, 1);
    const p1 = await ev(page, () => window.B.P.position.toArray());
    console.log('BEAM-MOVE ground moved m=', Math.hypot(p1[0] - p0[0], p1[2] - p0[2]).toFixed(1));
    await shot(page, 'beam-move-ground', ['side', 'front', 'q34'], 5); await page.close();
  },
  async fall() {
    const page = await open(); await ev(page, () => { const P = window.B.P; P.grounded = false; P.jumping = true; P.group.position.set(0, 200, 0); P.velocity.set(0, 0, -8); });
    const rows = [];
    for (const [lab, s] of [['start', 0.5], ['mid', 0.9], ['deep', 0.9]]) {
      await step(page, s);
      rows.push(await ev(page, () => { const P = window.B.P; return { y: +P.position.y.toFixed(0), vy: +P.velocity.y.toFixed(1), u: +P.fallState.u.toFixed(2), active: P.fallState.active, top: P.layers.info.top, headDeg: (() => { const S = P.suit, V = P.position.constructor, h = S.head.getWorldPosition(new V()), pv = S.pelvis.getWorldPosition(new V()); const d = h.sub(pv); return +(Math.atan2(d.y, Math.hypot(d.x, d.z)) * 180 / Math.PI).toFixed(0); })() }; }));
      await shot(page, `fall-${lab}`, ['side', 'front', 'q34'], 5);
    }
    console.log('FALL', JSON.stringify(rows));
    // recover: double-tap Space
    await ev(page, () => { window.B.keys.add('Space'); }); await step(page, 0.05); await ev(page, () => window.B.keys.delete('Space')); await step(page, 0.1);
    await ev(page, () => window.B.keys.add('Space')); await step(page, 0.05); await ev(page, () => window.B.keys.delete('Space'));
    await step(page, 0.25); await shot(page, 'fall-recover1', ['side', 'front', 'q34'], 5);
    const r1 = await ev(page, () => { const P = window.B.P; return { flying: !P.grounded && !P.jumping, vy: +P.velocity.y.toFixed(1), u: +P.fallState.u.toFixed(2) }; });
    await step(page, 1.2);
    const r2 = await ev(page, () => { const P = window.B.P; return { flying: !P.grounded && !P.jumping, vy: +P.velocity.y.toFixed(1), u: +P.fallState.u.toFixed(2), y: +P.position.y.toFixed(0) }; });
    console.log('RECOVER', JSON.stringify([r1, r2]));
    await page.close();
    // impact: drop from 60 m
    const p2 = await open(); await ev(p2, () => { const P = window.B.P; P.grounded = false; P.jumping = true; P.group.position.set(0, 60, 0); P.velocity.set(0, 0, 0); P.health = P.def.stats.maxHealth; });
    let mx = 0; for (let i = 0; i < 400; i++) { await step(p2, 0.05); const g = await ev(p2, () => window.B.P.grounded); mx = Math.max(mx, await ev(p2, () => window.B.P.fallState.u)); if (g) break; }
    console.log('IMPACT', JSON.stringify(await ev(p2, () => { const P = window.B.P; return { grounded: P.grounded, landHard: P.landHard, lastImpact: P.lastImpact, hp: +P.health.toFixed(0), maxU: 0 }; })), 'maxU', mx.toFixed(2));
    await step(p2, 0.15); await shot(p2, 'fall-impact', ['side', 'front', 'q34'], 5); await p2.close();
  },
  async collision() {
    for (const [name, dir] of [['front', 'f'], ['left', 'l'], ['right', 'r']]) {
      const page = await open(); await ev(page, () => window.B.fly(30)); await step(page, 0.2);
      await ev(page, (dir) => {
        const P = window.B.P; P.yaw = 0; P.velocity.set(0, 0, -60);
        // impact with the given geometry: normal points out of the obstacle into the suit
        const n = dir === 'f' ? [0, 0, 1] : dir === 'l' ? [1, 0, 0] : [-1, 0, 0];
        if (dir !== 'f') P.velocity.set(dir === 'l' ? -45 : 45, 0, -60);
        P.impact('strong', new P.position.constructor(...n), dir === 'f' ? 60 : 45);
      }, dir);
      const seq = [0.06, 0.2, 0.3];
      for (const s of seq) { await step(page, s); await shot(page, `collision-${name}-${seq.indexOf(s)}`, ['back', 'front', 'q34'], 5); }
      console.log('COLL', name, JSON.stringify(await ev(page, () => { const P = window.B.P, C = P.collisionState; return { dir: C.direction, side: C.side, top: P.layers.info.top, w: P.layers.info.w.collision }; })));
      await page.close();
    }
  },
  async roll() {
    const page = await open(); await ev(page, () => { const { P, keys } = window.B; window.B.fly(80); P.yaw = 0; keys.add('KeyW'); keys.add('Tab'); }); await step(page, 3);
    await ev(page, () => window.B.keys.add('KeyD')); await step(page, 0.1); await ev(page, () => window.B.keys.delete('KeyD'));
    for (const [i, tgt] of [[1, 1.57], [2, 3.14], [3, 4.71]]) {
      await ev(page, (tgt) => { let n = 0; while (window.B.P.rollState.angle < tgt && n++ < 300) window.B.step(1 / 60); }, tgt);
      await shot(page, `roll-${i}`, ['side', 'back', 'q34'], 4);
    }
    await page.close();
  },
  async fire() {
    const page = await open(); await ev(page, () => window.B.fly(40)); await step(page, 0.3);
    await ev(page, () => window.B.hold(0, true)); await step(page, 0.2); await shot(page, 'fire-1', ['side', 'front', 'q34'], 4);
    await step(page, 0.12); await shot(page, 'fire-2', ['side', 'front', 'q34'], 4);
    await page.close();
  },
  // every armor, both power slots, W held in flight (normal and TAB): speed must follow the target
  async 'power-hold'() {
    const ids = ['mk2', 'mk3', 'mk6', 'mk7', 'mk42', 'mk50', 'mk85', 'warmachine', 'hulkbuster', 'stealth'];
    for (const id of ids) {
      const page = await browser.newPage({ viewport: { width: 400, height: 240 } });
      page.on('pageerror', (e) => errs.push(id + ' ' + e.message));
      await page.goto(url + `dev/abilities.html?suit=${id}&q=min`); await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
      const r = await ev(page, () => {
        const { P, W, keys, step } = window.B; const out = [];
        P.def.stats.maxEnergy = 9999; window.B.dummy(0, 1, -60, 'ground'); window.B.dummy(10, 30, -80, 'drone');
        for (const key of ['KeyE', 'KeyQ']) for (const turbo of [false, true]) {
          window.B.fly(300); P.energy = 9999; P.yaw = 0; P.pitch = 0; W.abilities.slots.forEach((s) => { s.cd = 0; }); W.abilities.cd = 0; step(0.3);
          keys.add('KeyW'); if (turbo) keys.add('Tab'); step(2.5);
          window.B.key(key); step(0.2);
          const act = W.abilities.active && W.abilities.active.constructor.name;
          let minRatio = 9, d0 = P.velocity.clone().normalize();
          for (let i = 0; i < 120; i++) { step(1 / 60); const tgt = turbo ? P.flight.turbo : P.flight.cruise; if (act && W.abilities.active) minRatio = Math.min(minRatio, P.speed / tgt); }
          keys.add('KeyD'); step(0.3); const d1 = P.velocity.clone().normalize(); keys.delete('KeyD');
          keys.delete('KeyW'); keys.delete('Tab');
          out.push(`${key}:${W.abilities.slots[key === 'KeyE' ? 0 : 1].id}${turbo ? '+TAB' : ''} act=${act} minSpeedRatio=${minRatio === 9 ? '-' : minRatio.toFixed(2)} turn=${(Math.acos(Math.min(1, d0.dot(d1))) * 57.3).toFixed(0)}deg`);
        }
        return out;
      });
      console.log('POWER-HOLD', id); r.forEach((l) => console.log('  ', l)); await page.close();
    }
  },
  async 'power-move'() {
    for (const [suit2, name] of [['mk50', 'laserSpin'], ['warmachine', 'ordnance'], ['mk85', 'nanoCannon'], ['hulkbuster', 'slam'], ['mk42', 'gauntlet']]) {
      const page = await browser.newPage({ viewport: { width: 600, height: 300 } });
      page.on('pageerror', (e) => errs.push(name + ' ' + e.message));
      await page.goto(url + `dev/abilities.html?suit=${suit2}&q=min`); await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
      const r = await ev(page, () => {
        const { P, W, keys, step } = window.B; P.def.stats.maxEnergy = 9999; P.energy = 9999; window.B.fly(60); P.yaw = 0; step(0.3);
        window.B.key('KeyE'); step(0.15);
        const act = W.abilities.active && W.abilities.active.constructor.name, owner = P.combat.owner;
        const p0 = P.position.clone(); keys.add('KeyW'); step(1.0); keys.delete('KeyW');
        return { act, owner, moved: +P.position.distanceTo(p0).toFixed(1), speed: +P.speed.toFixed(1), stillActive: W.abilities.active && W.abilities.active.constructor.name };
      });
      console.log('POWER-MOVE', name, JSON.stringify(r)); await page.close();
    }
  },
};
const list = which === 'all' ? Object.keys(run) : [which];
for (const k of list) await run[k]();
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n'));
await browser.close();

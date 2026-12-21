// Cooperative hero AI (src/world/heroes/coop.js) in the REAL city.
//   URL=http://localhost:5682/  OUT=/tmp/claude-1000/ironman-work/heroes/shots  [TEAM=cap,widow,hawk]  node scripts/dev/coop.mjs
// 3 heroes + 10 drones (+ a stand-in villain boss with its minions): (a) no pair shares a target for long (boss excepted),
// (b) mean nearest-mate distance above the limit, (c) a wounded hero retreats and comes back, (d) the boss is the focus
// (every hero holds a ring around it, its minions are engaged first), (e) a telegraphed blast is left in time,
// (f) the hero kill gate holds (0 kills), (g) bigevent:assist brings a hero to the event (preset cap respected).
// 1 screenshot: OUT/coop.png. Exit code 1 on any failure.
import { chromium } from '../../node_modules/playwright/index.mjs';
import fs from 'fs';
const URL = process.env.URL || 'http://localhost:5682/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/heroes/shots';
const TEAM = (process.env.TEAM || 'cap,widow,hawk').split(',');
fs.mkdirSync(OUT, { recursive: true });
const HARD_TIMEOUT = Number(process.env.HARD_S || 240);   // the bench never hangs: hard exit after N seconds
setTimeout(() => { console.log('FAIL hard timeout'); process.exit(2); }, HARD_TIMEOUT * 1000).unref();
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
process.on('exit', () => { try { browser.process()?.kill('SIGKILL'); } catch {} });
const page = await browser.newPage({ viewport: { width: 1100, height: 620 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_NAME_NOT_RESOLVED/.test(m.text())) errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };

await page.goto(URL + '?unlockall&quality=min');
await page.evaluate(() => localStorage.removeItem('ironman.living.v1'));
await page.goto(URL + '?unlockall&quality=min');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.evaluate(async () => {
  const G = window.__GAME__, H = G.heroes, L = G.living;
  const { bus } = await import('/src/world/bus.js');
  const heroKills = []; bus.on('kill', (e) => { if (H.host.gate.on) heroKills.push(e?.enemy?.kind || '?'); });
  const assists = []; bus.on('hero:assist', (e) => assists.push(e));
  H.auto = false; H.cfg.maxAge = 1e9; G.enemies.clearAll();
  if (L) { L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false; }
  let t = 0;
  const THREE_V = G.player.position.constructor;
  window.T = {
    G, H, bus, heroKills, assists, SH: {},
    tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
    // the "player" refills foes the heroes wore down to the gate floor (it is the player who finishes foes)
    refill() { for (const e of G.enemies.list) if (e.alive && e.kind === 'drone' && e.health < e.maxHealth * 0.45) e.health = e.maxHealth; },
    step(sec, dt = 0.05, cb = null) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { t += dt; G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; G.enemies.update(dt, t); T.anchor(t); G.living?.update(dt); H.update(dt); if (i % 40 === 0) T.refill(); cb?.(i, t); } },
    drones(n, around, rMin = 18, rMax = 48) {
      const out = [];
      for (let i = 0; i < n; i++) {
        const an = Math.random() * 6.283, r = rMin + Math.random() * (rMax - rMin), x = around.x + Math.cos(an) * r, z = around.z + Math.sin(an) * r;
        const d = G.enemies.spawnDrone(new THREE_V(x, G.world.groundHeight(x, z) + 3, z)); out.push(d);
        T.anch.push({ e: d, x, z, ph: Math.random() * 6.283, w: 0.3 + Math.random() * 0.4, r: 2 + Math.random() * 4 });
      }
      return out;
    },
    // the bench's drones stand in for street criminals: they hold their patch (a small circle at head height) instead of hovering 70 m off like the real drones
    anch: [],
    anchor(t) { for (const a of T.anch) { if (!a.e.alive) continue; const x = a.x + Math.cos(t * a.w + a.ph) * a.r, z = a.z + Math.sin(t * a.w + a.ph) * a.r; a.e.position.set(x, G.world.groundHeight(x, z) + 2.4, z); a.e.knockV.set(0, 0, 0); } },
    grab(name, c, tg, fov = 55) {
      const Cam = G.camera.constructor, cam = new Cam(fov, G.camera.aspect, 0.1, 3000);
      cam.position.set(c[0], c[1], c[2]); cam.lookAt(tg[0], tg[1], tg[2]); cam.updateMatrixWorld(true); G.scene.updateMatrixWorld(true);
      const vis = G.player.group.visible; G.player.group.visible = false; G.renderer.render(G.scene, cam); G.player.group.visible = vis;
      T.SH[name] = G.renderer.domElement.toDataURL('image/png');
    },
    V: THREE_V,
  };
});
const E = (fn, arg) => page.evaluate(fn, arg);
// start spot: open street near the Stark Tower plaza
await E(() => { const G = T.G; const c = G.world.layout.nodes.find((n) => Math.hypot(n.x - 300, n.z - 300) < 120) || G.world.layout.nodes[0]; T.tp(c.x + 14, G.world.groundHeight(c.x + 14, c.z + 14) + 2, c.z + 14); T.step(3); });

// ---- spawn the team around the player (spread 25-40 m), drones around them
await E(async (team) => {
  T.H.maxOverride = 3; T.H.assistOff = true;
  const P = T.G.player.position, S = await import('/src/world/heroes/spots.js');
  const used = [];
  team.forEach((id) => {
    let c = null;
    for (let k = 0; k < 60 && !c; k++) { const an = Math.random() * 6.283, r = 22 + Math.random() * 20, x = P.x + Math.cos(an) * r, z = P.z + Math.sin(an) * r; if (S.groundOk(T.G.world, x, z) && used.every((u) => Math.hypot(u.x - x, u.z - z) > 14)) c = { x, z }; }
    c ||= { x: P.x + 25, z: P.z + 25 }; used.push(c);
    T.H.spawn(id, { pos: new T.V(c.x, T.G.world.groundHeight(c.x, c.z), c.z) });
  });
  T.drones(10, P);
  T.step(1);
}, TEAM);
const spawned = await E(() => T.H.active.map((e) => e.id));
ok(spawned.length === TEAM.length, `${TEAM.length} heroes alive together (preset cap overridden for the bench)`, spawned.join(','));

// sampler shared by the phases
const sample = (secs, opt = {}) => E(({ secs, opt }) => {
  const H = T.H, S = { n: 0, pairShare: {}, pairN: {}, minD: [], close: 0, tgtNull: 0, tgt: 0, bossAdj: 0, bossTg: 0, dBoss: {}, focusBoss: 0, hp: {}, ringOut: 0, mid: null };
  const P = T.G.player.position;
  T.step(secs, 0.05, (i, t) => {
    if (i % 5) return;
    const A = H.active.filter((e) => !e.roam && !e.far);
    S.n++;
    for (const e of H.active) if (!e.roam) { const D = (S.diag ||= {})[e.id] ||= { far: 0, gone: 0, maxD: 0, modes: {} }; if (e.far) D.far++; const m = e.routine.sp?.mode; if (m) D.modes[m] = (D.modes[m] || 0) + 1; if (S.n % 10 === 0) (D.tr ||= []).push([+(S.n / 4).toFixed(0), e.routine.state, e.routine.st, e.routine.flying ? 'F' : '', e.ally.air ? 'A' : '', e.ally.target ? 'T' : '-', Math.round(e.ally.position.x - P.x), Math.round(e.ally.position.z - P.z), Math.round(e.ally.position.y)].join(' '));
      D.maxD = Math.max(D.maxD, Math.round(Math.hypot(e.ally.position.x - P.x, e.ally.position.z - P.z))); }
    for (const id of opt.team || []) if (!H.active.some((e) => e.id === id)) ((S.diag ||= {})[id] ||= { far: 0, gone: 0, maxD: 0, modes: {} }).gone++;
    let mn = 1e9;
    for (let x = 0; x < A.length; x++) {
      const a = A[x], tg = a.ally.target?.alive ? a.ally.target : null;
      if (tg) S.tgt++; else S.tgtNull++;
      if (opt.boss) {
        const b = opt.boss; const near = tg && (tg.villain === b.boss || Math.hypot(tg.position.x - b.position.x, tg.position.z - b.position.z) < 55);
        if (tg) { S.bossTg++; if (near) S.bossAdj++; }
        const d = Math.hypot(a.ally.position.x - b.position.x, a.ally.position.z - b.position.z); (S.dBoss[a.id] ||= []).push(d);
        if (H.coop.plans.get(a.id)?.boss) S.focusBoss++;
      }
      S.hp[a.id] = Math.min(S.hp[a.id] ?? 1, a.ally.hp / a.ally.maxHp);
      for (let y = x + 1; y < A.length; y++) {
        const b = A[y], k = a.id + '+' + b.id; S.pairN[k] = (S.pairN[k] || 0) + 1;
        const tb = b.ally.target?.alive ? b.ally.target : null;
        if (tg && tb && tg === tb) S.pairShare[k] = (S.pairShare[k] || 0) + 1;
        const d = Math.hypot(a.ally.position.x - b.ally.position.x, a.ally.position.z - b.ally.position.z); mn = Math.min(mn, d);
      }
      // nearest mate per hero
    }
    if (A.length > 1) { let sum = 0; for (const a of A) { let m = 1e9; for (const b of A) if (a !== b) m = Math.min(m, Math.hypot(a.ally.position.x - b.ally.position.x, a.ally.position.z - b.ally.position.z)); sum += m; if (m < 3) S.close++; } S.minD.push(sum / A.length); }
  });
  return S;
}, { secs, opt });

// ---- (a) (b) (f): 70 s of 3 heroes vs 10 drones, no boss
phase = 'fight';
const A = await sample(70, { team: TEAM });
const share = Object.entries(A.pairShare).map(([k, v]) => `${k}:${Math.round(100 * v / A.pairN[k])}%`);
const maxShare = Math.max(0, ...Object.entries(A.pairShare).map(([k, v]) => v / A.pairN[k]));
const meanMin = A.minD.reduce((s, v) => s + v, 0) / (A.minD.length || 1);
console.log('   diag (far/gone samples, max m from player, spider modes)', JSON.stringify(A.diag));
console.log('   samples', A.n, 'with target', A.tgt, 'idle', A.tgtNull, 'pair share', share.join(' '), 'meanNearestMate', meanMin.toFixed(1), 'tooClose(<3m) samples', A.close);
ok(A.tgt > A.n * 1.2, 'fight: heroes are engaged (targets held)', `${A.tgt} target-samples over ${A.n} frames`);
ok(maxShare <= 0.25, '(a) no pair of heroes on the same target for more than 25% of the time', `max ${(maxShare * 100).toFixed(0)}%  [${share.join(' ')}]`);
ok(meanMin >= 7, '(b) mean distance to the nearest mate >= 7 m', `${meanMin.toFixed(1)} m, <3 m in ${A.close} hero-samples`);
const kills1 = await E(() => ({ k: T.heroKills.length, hp: T.G.enemies.list.filter((e) => e.alive && e.kind === 'drone').length }));
ok(kills1.k === 0, '(f) kill gate: heroes took 0 kills', `${kills1.k} hero kills, ${kills1.hp} drones alive`);
// screenshot: off-screen render (no HUD) from a camera found by search near the two closest heroes, 3 m of free space around it, and a clear line to as many fight members as possible
const vis = await E(() => {
  const G = T.G, W = G.world, A2 = T.H.active.filter((e) => !e.roam), V = T.V;
  // the two closest heroes + what they are hitting: tight enough to read the models
  let pair = null, pd = 1e9;
  const A3 = A2.filter((e) => e.id !== 'hawk').length >= 2 ? A2.filter((e) => e.id !== 'hawk') : A2;   // (Hawkeye's explosive arrows fill the frame with fire)
  for (let i = 0; i < A3.length; i++) for (let j = i + 1; j < A3.length; j++) { const d = A3[i].ally.position.distanceTo(A3[j].ally.position); if (d < pd) { pd = d; pair = [A3[i], A3[j]]; } }
  const foc = pair.flatMap((e) => [e.ally.position, ...(e.ally.target?.alive ? [e.ally.target.position] : [])]);
  const cx = foc.reduce((s, p) => s + p.x, 0) / foc.length, cz = foc.reduce((s, p) => s + p.z, 0) / foc.length, cy = foc.reduce((s, p) => s + p.y, 0) / foc.length;
  const pts = foc;
  const free = (c) => { for (const d of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0], [0, 1, 0]]) if (W.raycast(c, new V(...d), 3, 1) !== null) return false; return true; };
  let best = null, bs = -1;
  for (let k = 0; k < 800; k++) {
    const an = Math.random() * 6.283, r = 7 + Math.random() * 9 + pd * 0.35, x = cx + Math.cos(an) * r, z = cz + Math.sin(an) * r, y = W.groundHeight(x, z) + 2 + Math.random() * 8;
    const c = new V(x, y, z);
    if (W.pointInSolid(c) || !free(c)) continue;
    let n = 0;
    for (const p of pts) { const d = new V(p.x - c.x, p.y + 1 - c.y, p.z - c.z), L = d.length(); if (W.raycast(c, d.divideScalar(L), L - 1, 1) === null) n++; }
    const sc = n - r * 0.01;
    if (sc > bs) { bs = sc; best = { x, y, z, n }; }
  }
  T.grab('coop', [best.x, best.y, best.z], [cx, cy + 1.5, cz], 52);
  return { n: best.n, of: pts.length, pair: pair.map((e) => e.id), gap: Math.round(pd) };
});
console.log('   screenshot: fight members in clear sight', JSON.stringify(vis));
const png = await E(() => T.SH.coop); if (png) fs.writeFileSync(`${OUT}/coop.png`, Buffer.from(png.split(',')[1], 'base64'));
ok(!!png, 'screenshot captured');

// ---- (c) retreat: wound the first hero, watch it leave, rest, return
phase = 'retreat';
const R = await E(async () => {
  const H = T.H, E0 = H.active.find((e) => !e.roam && e.id !== 'hawk') || H.active[0], a = E0.ally, id = E0.id;
  T.step(2);
  const foeC = () => { const f = T.G.enemies.list.filter((e) => e.alive && e.kind === 'drone'); const c = { x: 0, z: 0 }; f.forEach((e) => { c.x += e.position.x; c.z += e.position.z; }); c.x /= f.length || 1; c.z /= f.length || 1; return c; };
  const x0 = a.position.x, z0 = a.position.z;
  const d0 = (() => { const c = foeC(); return Math.hypot(x0 - c.x, z0 - c.z); })();
  a.hp = a.maxHp * 0.2; const hp0 = a.hp;
  let started = -1, maxD = d0, maxTravel = 0, back = -1, dRet = -1, tRet = -1, hpMax = 0, noTargetDuring = true;
  T.step(100, 0.05, (i) => {
    if (i % 4) return;
    const p = H.coop.plans.get(id), sec = i * 0.05, c = foeC(), d = Math.hypot(a.position.x - c.x, a.position.z - c.z);
    if (p.retreat && started < 0) started = sec;
    if (p.retreat) { maxD = Math.max(maxD, d); maxTravel = Math.max(maxTravel, Math.hypot(a.position.x - x0, a.position.z - z0)); if (a.target?.alive) noTargetDuring = false; }
    hpMax = Math.max(hpMax, a.hp / a.maxHp);
    if (started >= 0 && !p.retreat && back < 0) back = sec;
    if (back >= 0 && dRet < 0 && a.target?.alive) { dRet = Math.hypot(a.position.x - a.target.position.x, a.position.z - a.target.position.z); tRet = sec - back; }
    if (dRet >= 0) T.__stop = true;
  });
  return { id, d0: Math.round(d0), started, back, maxD: Math.round(maxD), travel: Math.round(maxTravel), dRet: Math.round(dRet), tRet: +tRet.toFixed(1), hp0: +(hp0 / a.maxHp).toFixed(2), noTargetDuring, retreats: H.coop.stats.retreats, returns: H.coop.stats.returns, hpMax: +hpMax.toFixed(2) };
});
console.log('   ', JSON.stringify(R));
ok(R.started >= 0 && R.travel >= 15, `(c) ${R.id}: wounded hero retreats from the fight`, `started at ${R.started?.toFixed?.(1)} s, walked ${R.travel} m, ${R.d0} m -> ${R.maxD} m from the foes`);
ok(R.noTargetDuring, '(c) no combat while retreating');
ok(R.back > R.started && R.hpMax >= 0.7, '(c) rests and comes back healed', `back at ${R.back?.toFixed?.(1)} s, hp max ${R.hpMax}`);
ok(R.dRet >= 0 && R.dRet <= 62 && R.tRet <= 40, '(c) returns to the fight (a target in reach again)', `${R.dRet} m from its target, ${R.tRet} s after getting up`);
await E(() => { T.step(3); });

// ---- (d) boss: stand-in villain (kind 'villain', noAlly) with 3 minions among the drones
phase = 'boss';
await E(() => {
  const P = T.G.player.position, G = T.G, x = P.x + 34, z = P.z - 10, y = G.world.groundHeight(x, z) + 1;
  const pos = new T.V(x, y, z), bossObj = { alive: true };
  const b = { kind: 'villain', label: 'TEST BOSS', alive: true, health: 5000, maxHealth: 5000, radius: 3, position: pos, group: null, noAlly: true, boss: bossObj, takeDamage() {}, knock() {} };
  G.enemies.list.push(b); T.boss = b;
  const m = T.drones(3, pos, 10, 22); m.forEach((d) => { d.villain = bossObj; d.noAlly = false; });
  T.minions = m;
  T.step(1);
});
const Bo = await sample(26, { boss: await E(() => T.boss ? { position: { x: T.boss.position.x, z: T.boss.position.z }, boss: T.boss.boss } : null) });
const nA = TEAM.length;
const dmean = Object.fromEntries(Object.entries(Bo.dBoss).map(([k, v]) => [k, Math.round(v.reduce((s, x) => s + x, 0) / v.length)]));
const dmin = Object.fromEntries(Object.entries(Bo.dBoss).map(([k, v]) => [k, Math.round(Math.min(...v))]));
console.log('   focus', Bo.focusBoss, '/', Bo.n * nA, 'boss-adjacent targets', Bo.bossAdj, '/', Bo.bossTg, 'mean dist to boss', JSON.stringify(dmean), 'min', JSON.stringify(dmin));
ok(Bo.focusBoss >= 0.85 * Bo.n * nA, '(d) every hero has the boss as focus', `${Bo.focusBoss}/${Bo.n * nA}`);
ok(Bo.bossTg > 0 && Bo.bossAdj >= 0.7 * Bo.bossTg, '(d) heroes hit what is around the boss first (its minions / escorts)', `${Bo.bossAdj}/${Bo.bossTg}`);
ok(Object.values(dmean).every((v) => v < 85) && Object.values(dmin).every((v) => v >= 4), '(d) all heroes hold a ring around the boss (near the boss, not on top of it)', `mean ${JSON.stringify(dmean)} min ${JSON.stringify(dmin)}`);
const shared = Object.entries(Bo.pairShare).map(([k, v]) => `${k}:${Math.round(100 * v / Bo.pairN[k])}%`);
console.log('   (boss) pair share', shared.join(' '));

// ---- (e) telegraphed blast (Boss.aoe -> fx.ring, delay 2 s) centred on each hero in turn
const Tg = await E(() => {
  const out = [];
  for (const E0 of T.H.active.filter((e) => !e.roam)) {
    const a = E0.ally, R = 11, delay = 2.0, c = { x: a.position.x, y: a.position.y, z: a.position.z };
    T.G.fx.ring(new T.V(c.x, c.y + 0.3, c.z), new T.V(1, 0.4, 0.2), R, delay);
    let inAtLanding = null, t0 = 0;
    T.step(delay + 0.05, 0.05, (i) => { if (i === Math.round(delay / 0.05) - 1) inAtLanding = Math.hypot(a.position.x - c.x, a.position.z - c.z); });
    out.push({ id: E0.id, R, outAtLanding: +(inAtLanding ?? 0).toFixed(1) });
    T.step(2.5);
  }
  return { out, dodges: T.H.coop.stats.dodges };
});
console.log('   ', JSON.stringify(Tg));
ok(Tg.out.length >= 3 && Tg.out.every((o) => o.outAtLanding >= o.R) && Tg.dodges >= 3, '(e) every hero left a telegraphed blast area before it landed', JSON.stringify(Tg.out.map((o) => `${o.id} ${o.outAtLanding}/${o.R}`)));
const kills2 = await E(() => T.heroKills.length);
ok(kills2 === 0, '(f) kill gate still 0 after the boss phase', `${kills2}`);

// ---- (g) bigevent:assist: 3 trials, each one a fresh event 150 m from the player and a preset cap of ONE hero
phase = 'assist';
const As = await E(async () => {
  const H = T.H; if (T.boss) { const k = T.G.enemies.list.indexOf(T.boss); if (k >= 0) T.G.enemies.list.splice(k, 1); T.boss.alive = false; }
  T.G.enemies.clearAll(); T.anch.length = 0;
  H.assistOff = false; H.maxOverride = 1;
  const S = await import('/src/world/heroes/spots.js'), trials = [];
  for (let n = 0; n < 3; n++) {
    H.despawnAll(); T.step(1);
    const P = T.G.player.position, W = T.G.world;
    let pos = null;
    for (let i = 0; i < 40 && !pos; i++) { const an = Math.random() * 6.283, x = P.x + Math.cos(an) * 150, z = P.z + Math.sin(an) * 150; if (S.groundOk(W, x, z)) pos = { x, y: W.groundHeight(x, z), z }; }
    const a0 = T.assists.length;
    T.bus.emit('bigevent:assist', { id: 'storm', pos });
    const n1 = H.active.length, ids = H.active.map((e) => e.id);
    const d = () => Math.min(...H.active.map((e) => Math.hypot(e.ally.position.x - pos.x, e.ally.position.z - pos.z)));
    const dStart = n1 ? d() : 0; let dMin = dStart, st = null, seen = false;
    T.step(100, 0.05, (i) => { if (i % 10 === 0 && H.active.length) { dMin = Math.min(dMin, d()); if (H.active[0].routine.state === 'assist' || H.active[0].roam?.st === 'assist') seen = true; } });
    // a second call with the cap reached: re-tasks, never exceeds the cap
    T.bus.emit('bigevent:assist', { id: 'blackout', pos });
    trials.push({ n1, ids, dStart: Math.round(dStart), dMin: Math.round(dMin), assisted: T.assists.length > a0, seen, n2: H.active.length, cap: H.max });
  }
  return { trials, stats: H.coop.stats };
});
console.log('   ', JSON.stringify(As.trials));
ok(As.trials.every((r) => r.n1 === 1 && r.assisted && r.seen), '(g) bigevent:assist brings a hero in assist state (preset cap of 1 respected)', JSON.stringify(As.trials.map((r) => r.ids)));
ok(As.trials.filter((r) => r.dMin <= 45 || r.dMin <= r.dStart * 0.4).length >= 2, '(g) the hero reaches the event (>= 2 of 3 trials)', As.trials.map((r) => `${r.dStart}->${r.dMin}`).join(' '));
ok(As.trials.every((r) => r.n2 <= r.cap), '(g) a second call stays under the cap');

// ---- dispose leaves fx.ring as the prototype method
const dis = await E(() => { T.H.dispose(); return { own: Object.prototype.hasOwnProperty.call(T.G.fx, 'ring') }; });
ok(!dis.own, 'dispose removes the fx.ring watcher', JSON.stringify(dis));
ok(errs.length === 0, 'no page errors', errs.slice(0, 4).join(' || '));
await browser.close();
console.log(fails ? `\ncoop: FAIL (${fails})` : '\ncoop: PASS');
process.exit(fails ? 1 : 0);

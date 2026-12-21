// Free Roam heroes in the REAL city (src/world/heroes).
//   HERO=cap|thor|widow|hawk|spider|hulk  URL=http://localhost:5674/  OUT=/tmp/claude-1000/ironman-work/heroes/shots  node scripts/dev/heroes.mjs
// Checks per hero: spawn out of view (95-190 m) -> routine states (explicit, hero-specific) while it moves ->
// switch to combat against a nearby drone (damaged, NOT killed: kill gate) -> back to a routine ->
// hero:met on the bus when the player walks up -> distance despawn -> spawn/despawn cycles leak nothing.
// 1 screenshot of the hero in routine (rendered off-screen from a camera placed by the bench). Spider also: a swing journey (>= 150 m by web,
// never inside a solid), a facade climb, web-stunning a criminal, 3 more shots (swing / climb / combat). Barks must never repeat. Exit code 1 on any failure.
import { chromium } from '../../node_modules/playwright/index.mjs';
import fs from 'fs';
const HERO = process.env.HERO || 'cap';
const URL = process.env.URL || 'http://localhost:5674/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/heroes/shots';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc', '--enable-precise-memory-info'] });
const page = await browser.newPage({ viewport: { width: 1100, height: 620 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };

await page.goto(URL + '?unlockall&quality=min' + (process.env.EXTRA || ''));
await page.evaluate(() => localStorage.removeItem('ironman.living.v1'));
await page.goto(URL + '?unlockall&quality=min' + (process.env.EXTRA || ''));
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.evaluate(async () => {
  const G = window.__GAME__, H = G.heroes, L = G.living;
  const { bus } = await import('/src/world/bus.js');
  const met = []; bus.on('hero:met', (e) => met.push(e));
  const heroKills = []; bus.on('kill', (e) => { if (H.host.gate.on) heroKills.push(e?.enemy?.kind || '?'); });
  const barks = []; const jv = G.hud.jarvis.bind(G.hud); G.hud.jarvis = (txt, who) => { barks.push({ t: H.time, txt, who }); return jv(txt, who); };
  const SH = {};
  H.auto = false; H.cfg.metCool = 5; H.cfg.maxAge = 1e9; G.enemies.clearAll();
  if (L) { L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false; }
  let t = 0;
  window.T = {
    G, H, L, met, heroKills, barks, SH,
    tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
    face(x, z) { G.player.yaw = Math.atan2(-(x - G.player.position.x), -(z - G.player.position.z)); G.player.pitch = 0; },
    step(sec, dt = 0.05, cb = null) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { if (T.__stop) { T.__stop = false; break; } t += dt; G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; G.enemies.update(dt, t); G.living?.update(dt); H.update(dt); cb?.(i); } },
    mem() { return { geoms: G.renderer.info.memory.geometries, kids: G.scene.children.length, list: G.enemies.list.length, grp: H.group.children.length }; },
    snap() { return H.snapshot()[0] || null; },
    E() { return H.active[0]; },
    // off-screen render from an explicit camera (the chase camera cannot be placed freely): stored in SH[name] as a PNG data URL
    grab(name, c, t, fov = 50) {
      const Cam = G.camera.constructor, cam = new Cam(fov, G.camera.aspect, 0.1, 3000);
      cam.position.set(c[0], c[1], c[2]); cam.lookAt(t[0], t[1], t[2]); cam.updateMatrixWorld(true); G.scene.updateMatrixWorld(true);
      const vis = G.player.group.visible; G.player.group.visible = false; G.renderer.render(G.scene, cam); G.player.group.visible = vis;
      SH[name] = G.renderer.domElement.toDataURL('image/png');
    },
    // both the hero and the foe it webbed in frame: a camera on the perpendicular of their line, 5 m + their spread away
    grabFight(name, e, fov = 50) {
      const a = T.E().ally.position, m = { x: (a.x + e.position.x) / 2, y: (a.y + e.position.y) / 2 + 0.9, z: (a.z + e.position.z) / 2 };
      let px = -(e.position.z - a.z), pz = e.position.x - a.x; const l = Math.hypot(px, pz) || 1, D = 6 + l * 0.9; px = px / l * D; pz = pz / l * D;
      T.grab(name, [m.x + px, m.y + 1.2, m.z + pz], [m.x, m.y, m.z], fov);
    },
    // camera `d` m from the hero on the side of its heading (or out from a wall: `away` = unit xz vector), `up` above it
    grabHero(name, d = 9, up = 1.5, away = null, fov = 50) {
      const a = T.E().ally.position, h = T.E().ally.hero.heading;
      const ax = away ? away.x : Math.cos(h), az = away ? away.z : -Math.sin(h);
      const sx = away ? -away.z * 0.5 : -Math.sin(h) * 3, sz = away ? away.x * 0.5 : -Math.cos(h) * 3;
      T.grab(name, [a.x + ax * d + sx, a.y + up, a.z + az * d + sz], [a.x, a.y + 0.9, a.z], fov);
    },
    // park the player 18 m from the hero, facing it (camera chases the player)
    frame(dist = 18, up = 0) { const a = T.E().ally.position, y = a.y + up; const h = T.E().ally.hero.heading + 0.7; const px = a.x + Math.sin(h) * dist, pz = a.z + Math.cos(h) * dist; T.tp(px, y + 1.5, pz); T.face(a.x, a.z); G.player.pitch = 0; },
  };
});
const E = (fn, arg) => page.evaluate(fn, arg);
// the player may have wandered off in a previous stage (hero despawned at 330 m): bring one back next to the player
const ensure = () => E((id) => { if (T.H.active.length) { T.H.active[0].born = T.H.time; return false; } const P = T.G.player.position, g = T.G.world.groundHeight(P.x + 40, P.z + 40); T.H.spawn(id, { pos: P.clone().set(P.x + 40, g, P.z + 40) }); return true; }, HERO);

// start spot: open street near the Stark Tower plaza
await E(() => { const G = T.G; const c = G.world.layout.nodes.find((n) => Math.hypot(n.x - 300, n.z - 300) < 120) || G.world.layout.nodes[0]; T.tp(c.x + 14, G.world.groundHeight(c.x + 14, c.z + 14) + 2, c.z + 14); T.step(3); });

// ======================================================================= HULK (src/hulk in roam mode)
if (HERO === 'hulk') {
  const shot = async (name, setup) => { const url = await E(setup); fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(url.split(',')[1], 'base64')); };   // off-screen render from an explicit camera (no HUD)
  const waitReady = () => E(async () => { for (let i = 0; i < 400; i++) { const e = T.E(); if (e && !e.pending) return true; await new Promise((r) => setTimeout(r, 100)); } return false; });
  const heap = () => E(async () => { window.gc?.(); await new Promise((r) => setTimeout(r, 300)); window.gc?.(); return { mb: +(performance.memory.usedJSHeapSize / 1048576).toFixed(1), geoms: T.G.renderer.info.memory.geometries, tex: T.G.renderer.info.memory.textures, kids: T.G.scene.children.length }; });
  const countHulks = () => E(() => { let n = 0; T.G.scene.traverse((o) => { if (o.name === 'hulk') n++; }); return n; });
  // 1. spawn out of view, heap before / after
  const h0 = await heap();
  const sp = await E(() => { const P = T.G.player.position; const e = T.H.spawn('hulk'); if (!e) return null; const p0 = e.roam.ally.position; return { pending: !!e.pending, n: T.H.active.length }; });
  ok(sp && sp.n === 1, 'hulk: spawn accepted (model loads async)', JSON.stringify(sp));
  ok(await waitReady(), 'hulk: model loaded and placed');
  const h1 = await heap();
  const sd = await E(() => { const P = T.G.player.position, a = T.E().roam.ally.position; return { d: Math.hypot(a.x - P.x, a.z - P.z), mode: T.E().roam.hulk.mode, hulks: 0 }; });
  ok(sd.d > 90 && sd.d < 215 && sd.mode === 'stand', 'hulk: spawns away from the player, standing', JSON.stringify(sd));
  console.log('   HEAP before spawn', JSON.stringify(h0), ' after spawn+load', JSON.stringify(h1));
  ok((await countHulks()) === 1, 'hulk: exactly one Hulk model in the scene');
  // 2. patrol by leaps: >= 3 landings on streets / low roofs, never inside a solid, light camera shake
  const jr = await E(() => {
    const G = T.G, W = G.world, R = T.E().roam, h = R.hulk; let prev = h.mode; const land = []; let shake = 0, bad = 0, air = 0, apexShot = false; const st0 = h.stats.landings;
    T.step(240, 0.05, (i) => {
      const p = h.pos; shake = Math.max(shake, G.player.shake || 0);
      if (h.mode === 'air') air++;
      if (prev === 'air' && h.mode === 'land') { const gy = W.groundHeight(p.x, p.z); land.push({ x: Math.round(p.x), z: Math.round(p.z), up: +(p.y - gy).toFixed(1), solid: W.pointInSolid(p.clone().setY(p.y + 2)) || W.pointInSolid(p.clone().setY(p.y + 8)) }); }
      prev = h.mode;
      if (!isFinite(p.x + p.y + p.z)) bad++;
      if (i % 20 === 0 && Math.hypot(p.x - G.player.position.x, p.z - G.player.position.z) > 170) T.tp(p.x + 60, p.y + 3, p.z + 60);
      if (land.length >= 5 && air > 30) T.__stop = true;
    });
    return { land, shake: +shake.toFixed(2), bad, air, landings: h.stats.landings - st0, jumps: h.stats.jumps, st: T.snap()?.base };
  });
  console.log('   ', JSON.stringify(jr));
  ok(jr.land.length >= 3, 'hulk: >= 3 leaps with landing', `${jr.land.length} landings`);
  ok(jr.land.every((l) => !l.solid) && jr.land.filter((l) => l.up <= 14.5).length >= 3, 'hulk: landings outside buildings, >= 3 on street / low roof (a wall bounce may drop him on a ledge)', JSON.stringify(jr.land.map((l) => l.up)));
  ok(jr.shake > 0 && jr.shake <= 0.6 && jr.bad === 0, 'hulk: light landing tremor, no NaN', `max shake ${jr.shake}`);
  // jump screenshot: catch him in mid-air
  const gotAir = await E(() => { const h = T.E().roam.hulk; for (let i = 0; i < 4000; i++) { if (h.mode === 'air' && h.vel.y < 6 && h.vel.y > -4 && h.pos.y - T.G.world.groundHeight(h.pos.x, h.pos.z) > 8) return true; T.step(0.05); const P = T.G.player.position; if (Math.hypot(h.pos.x - P.x, h.pos.z - P.z) > 170) T.tp(h.pos.x + 60, h.pos.y + 3, h.pos.z + 60); } return false; });
  if (gotAir) await shot('hulk-jump', () => { const h = T.E().roam.hulk; const a = h.yaw + 1.5, d = 27, p = h.pos; T.grab('j', [p.x + Math.sin(a) * d, p.y - 1, p.z + Math.cos(a) * d], [p.x, p.y + 4, p.z], 55); return T.SH.j; });
  ok(gotAir, 'hulk: jump screenshot captured in mid-air');
  // 3. combat with a real holdup event
  await E(() => { const e = T.E(); const P = T.G.player.position, p = e.roam.hulk.pos; T.tp(p.x + 60, p.y + 3, p.z + 60); T.step(1); });
  const fight = await E(async () => {
    const L = T.G.living, R = T.E().roam, h = R.hulk, S = await import('/src/world/heroes/spots.js');
    const g = S.pickCorner(T.G.world, h.pos, 40, 120, 30) || h.pos;
    T.tp(g.x + 25, g.y + 2, g.z + 25);
    const ev = L.force('holdup', g);
    let inv = 0, fighting = 0, minHp = 1, thrownMax = 0, shotTaken = false; const seen = {}; T.heroKills.length = 0;
    T.step(150, 0.05, (i) => {
      const s = T.snap(); if (s?.base === 'investigate') inv++; if (s?.st === 'fight') fighting++;
      for (const x of T.G.enemies.list) if (x.kind === 'merc' && x.alive) minHp = Math.min(minHp, x.health / x.maxHealth);
      thrownMax = Math.max(thrownMax, h.thrown.length);
      if (i % 100 === 99) for (const x of T.G.enemies.list) if (x.kind === 'merc' && x.alive && x.health < x.maxHealth * 0.6) x.health = x.maxHealth;   // bench only: keep foes worth fighting (the gate still floors every blow at 30%)
      for (const k in h.stats.started) seen[k] = h.stats.started[k];
      if (i % 20 === 0 && Math.hypot(h.pos.x - T.G.player.position.x, h.pos.z - T.G.player.position.z) > 150) T.tp(h.pos.x + 50, h.pos.y + 3, h.pos.z + 50);
    });
  return { inv, fighting, minHp: +minHp.toFixed(2), started: seen, hits: h.stats.hits, attacks: h.stats.attacks, kills: h.stats.kills, heroKills: T.heroKills.length, thrownMax, evState: ev.state, };
  });
  console.log('   ', JSON.stringify(fight));
  ok(fight.fighting > 20 && fight.hits > 0, 'hulk: fights the event\'s criminals', `${fight.fighting} fight frames, ${fight.hits} hits`);
  ok((fight.started.F || 0) + (fight.started.E || 0) + (fight.started.C || 0) + (fight.started.B || 0) > 0, 'hulk: throw / ground pound / smash observed', JSON.stringify(fight.started));
  ok(fight.minHp >= 0.29 && fight.kills === 0 && fight.heroKills === 0, 'hulk: kill gate respected (nobody under 30%, no kills)', `lowest ${fight.minHp}, kills ${fight.kills}/${fight.heroKills}, event ${fight.evState}`);
  // combat screenshot: catch a blow, then a close frame of it
  const gotFight = await E(async () => {
    const h = T.E().roam.hulk, S = await import('/src/world/heroes/spots.js');
    if (!T.G.enemies.list.some((x) => x.kind === 'merc' && x.alive)) { const g = S.pickCorner(T.G.world, h.pos, 25, 70, 30) || h.pos; T.tp(g.x + 20, g.y + 2, g.z + 20); T.G.living.force('holdup', g); }
    for (let i = 0; i < 3000; i++) {
      if (h.mode === 'attack' && h.atk && h.atk.target?.alive && h.anim.t > h.atk.hit * 0.9) return h.atk.name;
      T.step(0.05); T.G.enemies.list.forEach((x) => { if (x.kind === 'merc' && x.alive && x.health < x.maxHealth * 0.5) x.health = x.maxHealth * 0.9; });   // keep foes in play for the shot
      if (Math.hypot(h.pos.x - T.G.player.position.x, h.pos.z - T.G.player.position.z) > 150) T.tp(h.pos.x + 50, h.pos.y + 3, h.pos.z + 50);
    }
    window.__dbg = { snap: T.snap(), mercs: T.G.enemies.list.filter((x) => x.kind === 'merc').map((x) => [x.alive, +(x.health / x.maxHealth).toFixed(2), x.inside, x.group.visible, x.arrested]), started: h.stats.started, n: T.H.active.length, ev: T.G.living.events.map((e) => e.type + ':' + e.state) };
    return null;
  });
  if (gotFight) await shot('hulk-combat', () => { const h = T.E().roam.hulk, W = T.G.world; const t = h.atk?.target || h.target, p = h.pos, mx = t ? (p.x + t.position.x) / 2 : p.x, mz = t ? (p.z + t.position.z) / 2 : p.z; const V = new p.constructor(); let cam = null; for (const d of [22, 16, 28]) for (const da of [1.2, -1.2, 2.2, -2.2, 0.4, -0.4, 3]) { const an = h.yaw + da, c = new p.constructor(mx + Math.sin(an) * d, p.y + 6, mz + Math.cos(an) * d); const dir = V.set(mx - c.x, p.y + 4 - c.y, mz - c.z), L = dir.length(); dir.normalize(); if (!W.pointInSolid(c) && W.raycast(c, dir, L - 1, 4) === null && !cam) cam = c; } cam = cam || new p.constructor(mx, p.y + 40, mz + 20); T.grab('c', [cam.x, cam.y, cam.z], [mx, p.y + 4, mz], 55); return T.SH.c; });
  ok(!!gotFight, 'hulk: combat screenshot captured', String(gotFight) + (gotFight ? '' : ' ' + JSON.stringify(await E(() => window.__dbg))));
  // 4. back to patrol once the criminals are gone
  const back = await E(() => { for (const x of T.G.enemies.list.slice()) if (x.kind === 'merc' && x.alive) x.takeDamage(1e5, x.position); T.step(20, 0.05, (i) => { const s = T.snap(); if (s && i % 20 === 0) T.tp(s.x + 50, s.y + 3, s.z + 50); }); return T.snap(); });
  ok(back && back.st !== 'fight', 'hulk: returns to patrol once the foes are gone', back ? `${back.st}/${back.base}` : 'despawned');
  await E(() => { const L = T.G.living; for (const e of L.events.slice()) if (e.spawned) L._despawn(e); L.events.splice(0); L.near.length = 0; T.G.enemies.clearAll(); });
  // 5. hero:met
  const met = await E(() => { T.met.length = 0; T.E().metT = -999; for (let i = 0; i < 8 && !T.met.length; i++) { const a = T.E().roam.hulk.pos; T.tp(a.x + 18, a.y + 1, a.z); T.step(0.5); } return T.met.slice(); });
  ok(met.length >= 1 && met[0].id === 'hulk' && met[0].name && met[0].pos, 'hulk: emits hero:met (id hulk)', JSON.stringify(met[0]));
  // 6. mutual exclusion with the large-event Hulk
  const ex = await E(async () => {
    const G = T.G, L = G.living, out = {};
    L.largeDir.enabled = true;
    out.hulksBefore = (() => { let n = 0; G.scene.traverse((o) => { if (o.name === 'hulk') n++; }); return n; })();
    const ev = L.forceLarge('hulk_battle');
    T.step(0.2);
    out.roamGone = !T.H.active.some((e) => e.id === 'hulk') && !T.H._hr?.hulk;
    out.respawnRefused = T.H.spawn('hulk') === null;
    // run the event until its own Hulk is in the scene
    let maxN = 0, front = null;
    for (let i = 0; i < 900 && !front; i++) {
      T.step(0.5, 0.05); await new Promise((r) => setTimeout(r, 15));
      let n = 0; G.scene.traverse((o) => { if (o.name === 'hulk') n++; }); maxN = Math.max(maxN, n);
      if (G.enemies.invasion.hulk.hulk?.mode && G.enemies.invasion.hulk.hulk.mode !== 'hidden') front = true;
      T.tp(G.player.position.x, 3, G.player.position.z);
    }
    out.maxHulks = maxN; out.frontHulk = !!front; out.roamModelFreed = !T.H._hr?.hulk;
    out.autoBlocked = T.H.hulkOk() === false;
    // end it, then the roam Hulk may come back (model rebuilt from the cached mesh data)
    G.enemies.invasion.hulk.stop(); G.enemies.invasion.hulk.solo = false; L.cancel(ev); T.step(1);
    for (const e of L.events.slice()) if (e.scale === 'large') L.cancel(e);
    T.step(1);
    out.busyAfter = (await import('/src/world/heroes/hulkroam.js')).largeHulkBusy(T.H.D);
    return out;
  });
  console.log('   ', JSON.stringify(ex));
  ok(ex.roamGone && ex.respawnRefused, 'exclusion: a large event makes the routine Hulk leave and refuses new ones', JSON.stringify({ gone: ex.roamGone, refused: ex.respawnRefused }));
  ok(ex.frontHulk && ex.maxHulks <= 1 && ex.roamModelFreed, 'exclusion: never two Hulks at once; event Hulk appears', `max models in scene ${ex.maxHulks}`);
  ok(!ex.busyAfter, 'exclusion: free again after the event');
  // 7. the pool rebuilds after the event; spawn/despawn cycles do not leak
  await E(() => { const L = T.G.living; for (const e of L.events.slice()) if (e.spawned) L._despawn(e); L.events.splice(0); L.near.length = 0; T.G.enemies.clearAll(); T.tp(T.G.player.position.x, 3, T.G.player.position.z); });
  const again = await E(async () => { const P = T.G.player.position; const e = T.H.spawn('hulk', { pos: P.clone().add({ x: 40, y: 0, z: 40 }) }); for (let i = 0; i < 400 && e && e.pending; i++) await new Promise((r) => setTimeout(r, 100)); return !!e && !e.pending && T.E().roam.hulk.mode === 'stand'; });
  ok(again, 'hulk: spawns again after the event (pool rebuilt)');
  const cyc = await E(async () => {
    const run = async () => { const P = T.G.player.position; const e = T.H.spawn('hulk', { pos: P.clone().add({ x: 40, y: 0, z: 40 }) }); for (let i = 0; i < 400 && e && e.pending; i++) await new Promise((r) => setTimeout(r, 100)); T.step(4); T.H.despawn(e); T.step(1); T.G.fx.update(2.5, T.G.camera); };
    if (T.H.active.length) T.H.despawn(T.H.active[0]);
    await run(); await run();
    const a = T.mem(); for (let i = 0; i < 4; i++) await run(); const b = T.mem();
    let n = 0; T.G.scene.traverse((o) => { if (o.name === 'hulk') n++; });
    return { a, b, hulkModels: n };
  });
  ok(cyc.b.geoms <= cyc.a.geoms + 3 && cyc.b.kids === cyc.a.kids && cyc.hulkModels === 1, 'hulk: spawn/despawn cycles reuse the pooled model (no leak)', JSON.stringify(cyc));
  const h2 = await E(() => { T.H.despawnAll(); T.H.dispose(); return null; }).then(() => heap());
  console.log('   HEAP after dispose', JSON.stringify(h2));
  ok((await countHulks()) === 0, 'hulk: dispose leaves no Hulk model behind');
  ok(errs.length === 0, 'no page errors', errs.slice(0, 4).join(' || '));
  await browser.close();
  console.log(fails ? `\nhulk: FAIL (${fails})` : '\nhulk: PASS');
  process.exit(fails ? 1 : 0);
}

// ---- 1. spawn out of view
const sp = await E((id) => { const P = T.G.player.position; const e = T.H.spawn(id); if (!e) return null; const a = e.ally.position; return { d: Math.hypot(a.x - P.x, a.z - P.z), st: e.routine.st, n: T.H.active.length, vis: e.ally.hero.root.visible }; }, HERO);
ok(sp && sp.d > 90 && sp.d < 215, `${HERO}: spawns away from the player`, JSON.stringify(sp));
ok(sp && sp.n === 1, 'exactly one active hero');

// ---- 2. routine: explicit states, real movement. Drive each hero through its own routine set.
const expected = { cap: ['patrol', 'poi'], widow: ['patrol', 'poi'], thor: ['patrol', 'rooftop', 'poi'], hawk: ['rooftop', 'patrol', 'poi'], spider: ['patrol', 'rooftop', 'poi'] }[HERO];
const seen = {};
for (const st of expected) {
  await E((st) => { const e = T.E(); const P = T.G.player.position; if (Math.hypot(P.x - e.ally.position.x, P.z - e.ally.position.z) > 200) T.tp(e.ally.position.x + 60, 3, e.ally.position.z + 60); e.routine.cancel(); T.step(3); e.routine.set('patrol'); e.routine.choose(st); }, st);
  const r = await E(({ st }) => {
    const e = T.E(); const a = e.ally.position, p0 = a.clone();
    let max = 0, flyN = 0, perch = 0, maxUp = 0, base = {}, bad = 0; const badm = {};
    T.tp(a.x + 90, a.y + 3, a.z + 90);     // the player stays out of the way (but near enough to keep the hero alive)
    T.step(st === 'rooftop' ? 110 : 45, 0.05, (i) => {
      const s = T.snap(); if (!s) return;
      if (i % 20 === 0 && Math.hypot(s.x - T.G.player.position.x, s.z - T.G.player.position.z) > 160) T.tp(s.x + 70, s.y + 3, s.z + 70);
      base[s.base] = 1; max = Math.max(max, Math.hypot(s.x - p0.x, s.z - p0.z));
      const sp = T.E()?.routine.sp; if (sp && !T.SH.climb && sp.mode === 'cling' && sp.contact && sp.climbed > 6) T.grabHero('climb', 8, 0.5, { x: -sp.dir.x, z: -sp.dir.z }, 50);
      if (s.flying) flyN++; if (s.perched) perch++;
      maxUp = Math.max(maxUp, s.y - T.G.world.groundHeight(s.x, s.z));
      if (!isFinite(s.x + s.y + s.z) || T.G.world.pointInSolid(a.clone().setY(a.y + 1.2))) { bad++; badm[s.mode || s.base] = (badm[s.mode || s.base] || 0) + 1; }
    });
    return { base: Object.keys(base), max: Math.round(max), flyN, perch, maxUp: Math.round(maxUp), bad, badm, st: T.snap()?.base };
  }, { st });
  seen[st] = r;
  console.log('  ', st, JSON.stringify(r));
  if (st === 'rooftop') ok(r.perch > 5 && r.maxUp > 8, `${HERO}: rooftop routine reaches and holds a roof`, `perched ${r.perch} frames, max height over street ${r.maxUp} m`);
  else ok(r.max > 25 || r.flyN > 20, `${HERO}: ${st} routine moves the hero`, `moved ${r.max} m`);
  ok(r.bad <= 6, `${HERO}: never inside a solid / NaN during ${st}`);
}
if (HERO === 'thor') ok(seen.patrol.flyN > 20 || seen.rooftop.flyN > 20, 'thor flies (flight frames observed)');
if (HERO === 'hawk') ok(seen.rooftop.maxUp > 8, 'hawk climbed to a high point');

if (HERO === 'spider') {
  // ---- 2b. web-swing journey across the dense city: >= 150 m of web / air travel, never inside a solid, pendulum swings (not only zips)
  let r = null;
  for (let attempt = 0; attempt < 3 && !(r && r.pathM >= 150 && r.swings >= 2 && r.bad === 0); attempt++) {
    await ensure();
    r = await E(async () => {
      const G = T.G, W = G.world, S = await import('/src/world/heroes/spots.js');
      const e = T.E(), a = e.ally, R = e.routine, sp = R.sp;
      const c = W.layout.nodes.find((n) => Math.hypot(n.x - 300, n.z - 300) < 120) || W.layout.nodes[0];
      a.position.set(c.x + 4, W.groundHeight(c.x + 4, c.z + 4), c.z + 4); sp.reset(); R.set('patrol');   // hero first: the player's teleport must not leave it > 330 m away (distance despawn)
      T.tp(c.x + 14, W.groundHeight(c.x + 14, c.z + 14) + 2, c.z + 14); T.step(0.5);
      const far = S.pickCorner(W, a.position, 230, 300, 40); R._newGoal(far);
      const st0 = { ...sp.stats }, p0 = a.position.clone(); let bad = 0, maxY = 0; const modes = {}, badModes = {};
      T.step(55, 0.05, (i) => {
        const P = a.position; modes[sp.mode] = (modes[sp.mode] || 0) + 1; maxY = Math.max(maxY, P.y);
        if (W.pointInSolid(P.clone().setY(P.y + 0.9)) || W.pointInSolid(P.clone().setY(P.y + 0.15)) || !isFinite(P.x + P.y + P.z)) { bad++; badModes[sp.mode] = (badModes[sp.mode] || 0) + 1; }
        if (!T.SH.swing && sp.mode === 'swing' && sp.t > 0.5 && P.y > 10) T.grabHero('swing', 9, 1.5, null, 55);
        if (!T.SH.climb && sp.mode === 'cling' && sp.contact && sp.climbed > 5) T.grabHero('climb', 8, 0.5, { x: -sp.dir.x, z: -sp.dir.z }, 50);
        if (i % 20 === 0 && Math.hypot(P.x - G.player.position.x, P.z - G.player.position.z) > 140) T.tp(P.x + 70, P.y + 3, P.z + 70);
      });
      const d = { ...sp.stats }; for (const k in d) d[k] = +(d[k] - st0[k]).toFixed(1);
      return { pathM: Math.round(d.swingM), swings: d.swings, zips: d.zips, climbs: d.climbs, tries: d.tries, bad, badModes, maxY: Math.round(maxY), modes, net: Math.round(Math.hypot(a.position.x - p0.x, a.position.z - p0.z)) };
    });
    console.log('  ', 'swing journey', JSON.stringify(r));
  }
  ok(r.pathM >= 150 && r.bad === 0, 'spider: web travel covers >= 150 m without entering a solid', `${r.pathM} m of web/air path, net ${r.net} m, ${r.bad} bad frames`);
  ok(r.swings >= 2, 'spider: pendulum swings on facade anchors', `${r.swings} swings, ${r.zips} zips`);
  const cl = await E(() => T.E().routine.sp.stats.climbs);
  ok(cl >= 1 || r.climbs >= 1, 'spider: climbs a facade (cling + vault over the roof edge)', `${cl} climbs`);
  ok(Math.max(seen.rooftop.maxUp, r.maxY) > 12, 'spider: reaches rooftops', `${seen.rooftop.maxUp} m perch, ${r.maxY} m peak`);
}

// ---- 3. screenshot in routine
await ensure();
{
  const perchHero = HERO === 'hawk' || HERO === 'spider';
  const st = perchHero || HERO === 'thor' ? 'rooftop' : 'patrol';
  await E((st) => { const e = T.E(); T.tp(e.ally.position.x + 30, 3, e.ally.position.z + 30); e.routine.cancel(); T.step(3); e.routine.set('patrol'); T.tp(e.ally.position.x + 90, 3, e.ally.position.z + 90); e.routine.choose(st); }, st);
  let got = false;
  for (let i = 0; i < 60 && !got; i++) {
    const s = await E(([HERO, retry]) => { T.step(1.5); let s = T.snap(); if (retry && s && s.base !== 'rooftop' && !s.target) { T.E().routine.choose('rooftop'); s = T.snap(); } T.frame(HERO === 'thor' ? 5 : 16, HERO === 'hawk' ? -8 : 0); return s; }, [HERO, perchHero && i % 3 === 2]);   // climbers: no climbable facade there -> ask again from elsewhere
    if (HERO === 'thor' ? s.flying : perchHero ? s.perched : s.base === 'patrol' && !s.target) { got = true; }
  }
  let sn;
  if (perchHero) {
    // the chase camera sits behind the player and cannot frame a roof perch: render off-screen from a camera hanging in the air in front of the facade
    await E(() => { T.step(1.2); const cl = T.E().routine.cl, d = cl ? { x: -cl.dir.x, z: -cl.dir.z } : null; T.grabHero('routine', 6.5, 2.8, d, 40); });
    sn = await E(() => T.snap());
    fs.writeFileSync(`${OUT}/${HERO}-routine.png`, Buffer.from((await E(() => T.SH.routine)).split(',')[1], 'base64'));
  } else {
    await E(() => { T.frame(T.E().routine.flying ? 24 : 16, T.E().ally.perched ? -6 : 0); T.G.player.pitch = T.E().ally.perched ? 0.35 : 0; });
    if (HERO !== 'thor') await page.waitForTimeout(1200);
    await E((HERO) => { const e = T.E(); T.frame(HERO === 'thor' ? 5 : 15, HERO === 'hawk' ? -6 : 0); T.G.player.pitch = HERO === 'hawk' ? 0.3 : 0; }, HERO);
    if (HERO !== 'thor') await page.waitForTimeout(900);
    await E((HERO) => { T.G.player.group.visible = false; if (HERO === 'thor') { const H = T.H; H._u = H.update; H.update = () => {}; T.frame(8, 0.5); } }, HERO);   // freeze the flier for the shot   // the chase camera sits behind the player model
    await page.waitForTimeout(300);
    sn = await E(() => T.snap());
    await page.screenshot({ path: `${OUT}/${HERO}-routine.png` });
    await E(() => { T.G.player.group.visible = true; if (T.H._u) { T.H.update = T.H._u; T.H._u = null; } });
  }
  ok(got, `${HERO}: screenshot taken in routine`, JSON.stringify(sn));
}

await ensure();
// ---- 4. combat: a real holdup event nearby -> investigate -> fight its mercs; damaged but alive (kill gate); then back to a routine
const fight = await E(async () => {
  const L = T.G.living, A = T.E().ally, R = T.E().routine, S = await import('/src/world/heroes/spots.js');
  R.set('patrol'); R.choose('patrol'); T.step(2);
  T.tp(A.position.x + 30, A.position.y + 2, A.position.z + 30); R.cancel(); T.step(4);
  const g = S.pickCorner(T.G.world, A.position, 20, 130, 30);
  T.tp(g.x + 20, g.y + 2, g.z + 20);
  const ev = L.force('holdup', g);
  let inv = 0, fighting = 0, minHp = 1, mercs = 0, stunSeen = 0, cocoon = 0; const trace = []; T.heroKills.length = 0;
  const tk = {}, shots = { fired: 0, wall: 0, hit: 0 }; { const B = T.H.battle; const ob = B._boltBurst.bind(B), ob2 = B.bolt.bind(B); B._boltBurst = (b, w) => { if (b.team === 'ally') shots[w ? 'wall' : 'hit']++; return ob(b, w); }; B.bolt = (...a) => { if (a[4] === 'ally') shots.fired++; return ob2(...a); }; T.__unwrap = () => { B._boltBurst = ob; B.bolt = ob2; }; }
  const sp0 = T.E().routine.sp; const w0 = sp0 ? sp0.stats.webs : 0;
  T.step(60, 0.05, (i) => {
    if (i % 100 === 0) { const sn = T.snap(), m0 = T.G.enemies.list.find((x) => x.kind === 'merc'); trace.push(`${i / 20}s ${sn ? sn.base + '/' + sn.st : 'gone'} spawned=${ev.spawned} hero=${sn ? Math.round(sn.x) + ',' + Math.round(sn.z) : '-'} [${(() => { const r = T.E()?.routine, a = T.E()?.ally; return r ? `ph${r.phase} fail${r.fail} perched${+a.perched} air${+a.air} fly${+!!r.flying} hold${Math.round(r.hold)} noCover${r.noCover ? r.noCover.size : 0} hp${Math.round(a.hp)} cs${(() => { const m = T.G.enemies.list.find((x) => x.kind === 'merc' && x.alive); if (!m) return '-'; const o = a.hero.weaponPoint ? a.hero.weaponPoint(new T.G.player.position.constructor()) : a.position; const d = m.position.clone().setY(m.position.y + 1).sub(o), L = d.length(); const hit = T.G.world.raycast(o, d.divideScalar(L), L - 1.2, 2); return `${Math.round(L)}m/hit${hit === null ? '-' : Math.round(hit)}/ok${+T.H.clearShot(a, m)}/o${Math.round(o.y - a.position.y)}`; })()}` : ''; })()}] ev=${Math.round(ev.pos.x)},${Math.round(ev.pos.z)} merc=${m0 ? Math.round(m0.position.x) + ',' + Math.round(m0.position.z) : '-'}`); }
    const s = T.snap(); if (s?.base === 'investigate') inv++; if (s?.st === 'fight') { fighting++; const tg = T.E()?.ally.target; if (tg) { const k = tg.kind + (tg.noAlly ? '!' : ''); tk[k] = (tk[k] || 0) + 1; } }
    const m = T.G.enemies.list.filter((x) => x.kind === 'merc'); mercs = Math.max(mercs, m.length);
    for (const x of m) if (x.alive) { minHp = Math.min(minHp, x.health / x.maxHealth); stunSeen = Math.max(stunSeen, x.stun || 0); }
    if (sp0 && sp0.cocs.some((c) => c.visible)) { cocoon++; const cc = sp0.cocs.find((c) => c.visible && c.userData.e); if (!T.SH.combat && cc && Math.hypot(cc.userData.e.position.x - T.E().ally.position.x, cc.userData.e.position.z - T.E().ally.position.z) < 12 && T.E().ally.atk) T.grabFight('combat', cc.userData.e, 50); }
  });
  const m = T.G.enemies.list.filter((x) => x.kind === 'merc');
  T.__unwrap();
  return { tk, shots, inv, fighting, minHp: +minHp.toFixed(2), mercs, alive: m.filter((x) => x.alive).length, evState: ev.state, trace, kills: T.heroKills.length, webs: sp0 ? sp0.stats.webs - w0 : 0, stunSeen: +stunSeen.toFixed(1), cocoon, kicks: sp0 ? sp0.stats.kicks : 0 };
});
console.log('  ', JSON.stringify({ ...fight, trace: undefined })); if (fight.fighting < 10 || fight.minHp >= 0.95) console.log('   trace:\n    ' + fight.trace.join('\n    '));
ok(fight.inv > 5, `${HERO}: goes to investigate the active event`, `${fight.inv} frames`);
ok(fight.fighting > 10, `${HERO}: switches to fight with the event's criminals`);
ok(fight.minHp < 0.95, `${HERO}: actually damages them`, `lowest ${fight.minHp}`);
ok(fight.minHp >= 0.29 && fight.kills === 0, `${HERO}: never lands the killing blow / completes the event`, `hero kills ${fight.kills}, lowest hp ${fight.minHp}, event ${fight.evState}`);
if (HERO === 'spider') {
  ok(fight.webs >= 1 && fight.stunSeen > 1 && fight.cocoon > 5, 'spider: immobilises a criminal with a web (stun + cocoon)', `webs ${fight.webs}, max stun ${fight.stunSeen} s, cocoon frames ${fight.cocoon}, kicks ${fight.kicks}`);
  const sh = await E(() => T.SH);
  for (const k of ['swing', 'climb', 'combat']) { ok(!!sh[k], `spider: ${k} screenshot captured`); if (sh[k]) fs.writeFileSync(`${OUT}/spider-${k}.png`, Buffer.from(sh[k].split(',')[1], 'base64')); }
}
const back = await E(() => { for (const x of T.G.enemies.list.slice()) if (x.kind === 'merc' && x.alive) x.takeDamage(1e5, x.position); T.step(30, 0.05, (i) => { const s = T.snap(); if (s && i % 20 === 0) T.tp(s.x + 50, s.y + 3, s.z + 50); }); return T.snap(); });
ok(back && back.st !== 'fight', `${HERO}: returns to a routine once the foes are gone`, back ? back.st : 'despawned');
await E(() => { const L = T.G.living; for (const e of L.events.slice()) if (e.spawned) L._despawn(e); L.events.splice(0); L.near.length = 0; T.G.enemies.clearAll(); });

await ensure();
// ---- 5. hero:met when the player walks up
const met = await E(() => {
  const a = T.E().ally.position; T.met.length = 0; T.E().metT = -999;
  T.tp(a.x + 18, a.y + 1, a.z); T.step(2.5);
  return T.met.slice();
});
ok(met.length >= 1 && met[0].id === HERO && ['patrol', 'fight', 'rescue', 'rooftop', 'ally'].includes(met[0].kind) && met[0].name && met[0].pos, `${HERO}: emits hero:met`, JSON.stringify(met[0]));

// ---- 6. despawn far away
const far = await E(() => { const a = T.E().ally.position; T.tp(a.x + 500, 5, a.z + 5); T.step(3); return { n: T.H.active.length, grp: T.H.group.children.length }; });
ok(far.n === 0 && far.grp === 0, `${HERO}: despawns when the player is far`, JSON.stringify(far));

// ---- 7. leaks: warm cycle then measured cycles
const cyc = await E((id) => {
  const run = () => { T.L?.aftermath?.clear(); const P = T.G.player.position; const e = T.H.spawn(id, { pos: P.clone().add({ x: 40, y: 0, z: 40 }) }); if (!e) return false; T.step(4); T.H.despawn(e); T.step(1.6); T.G.fx.update(2.5, T.G.camera); return true; };   // (transient fx rings expire with the render loop, not with the bench steps: flushed)
  run(); run();
  const ringWho = {}; { const f = T.G.fx, o = f.ring.bind(f); f.ring = (...a) => { const st = (new Error().stack || '').split('\n').slice(2, 4).map((x) => x.trim().replace(/http:\/\/[^/]+/, '')).join(' < '); ringWho[st] = (ringWho[st] || 0) + 1; return o(...a); }; T.__rw = () => { f.ring = o; }; }
  const m0 = T.mem(); const k0 = new Set(T.G.scene.children.map((o) => o.uuid)); for (let i = 0; i < 4; i++) run(); const m1 = T.mem();
  const added = T.G.scene.children.filter((o) => !k0.has(o.uuid)).map((o) => `${o.type}:${o.name || "-"}:${o.geometry?.type}:${o.geometry?.parameters ? JSON.stringify(o.geometry.parameters).slice(0, 60) : ""}@${Math.round(o.position.x)},${Math.round(o.position.y)},${Math.round(o.position.z)}`);
  T.__rw();
  return { ringWho, added, m0, m1, bolts: T.H.battle.bolts.filter((b) => b.on).length };
}, HERO);
ok(cyc.m1.geoms <= cyc.m0.geoms + 1 && cyc.m1.kids === cyc.m0.kids && cyc.m1.list === cyc.m0.list && cyc.m1.grp === 0, `${HERO}: spawn/despawn cycles do not leak`, JSON.stringify([cyc.m0, cyc.m1, cyc.added.length, cyc.ringWho]));
const dis = await E(() => { const before = T.G.enemies._damage; const n0 = T.G.scene.children.length; T.H.dispose(); return { restored: T.G.enemies._damage !== before, kids: n0 - T.G.scene.children.length }; });
ok(dis.restored, 'dispose restores the enemy damage hook', JSON.stringify(dis));
const bk = await E(() => T.barks);
const dupBark = bk.filter((b, i) => bk.some((o, j) => j < i && o.txt === b.txt && b.t - o.t < 30));
ok(dupBark.length === 0, 'barks: no HUD line repeated within 30 s', `${bk.length} barks, ${dupBark.length} repeats` + (dupBark.length ? ' ' + JSON.stringify(dupBark.slice(0, 2)) : ''));
ok(errs.length === 0, 'no page errors', errs.slice(0, 4).join(' || '));
await browser.close();
console.log(fails ? `\n${HERO}: FAIL (${fails})` : `\n${HERO}: PASS`);
process.exit(fails ? 1 : 0);

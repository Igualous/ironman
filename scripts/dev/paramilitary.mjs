// Paramilitary operation + industrial Tidebreaker test. Usage: URL=http://localhost:5683/ node scripts/dev/giant.mjs
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5683/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/bigevents';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const shot = async (n, again) => { await page.evaluate(() => { window.__GAME__.hud.el.banner.style.visibility = 'hidden'; for (const id of ['hud', 'bossBar']) { const e = document.getElementById(id); if (e) e.style.visibility = 'hidden'; } window.__GAME__.player.group.visible = false; }); await page.waitForTimeout(1500); if (again) { await page.evaluate(again); await page.waitForTimeout(250); } await page.screenshot({ path: `${OUT}/${n}.png` }); await page.evaluate(() => { const e = document.getElementById('hud'); if (e) e.style.visibility = ''; window.__GAME__.hud.el.banner.style.visibility = ''; window.__GAME__.player.group.visible = true; }); };
const E = (fn, arg) => page.evaluate(fn, arg);
await page.goto(URL + '?unlockall&quality=min');
await page.evaluate(() => localStorage.removeItem('ironman.living.v1'));
await page.goto(URL + '?unlockall&quality=min');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.evaluate(async () => {
  const G = window.__GAME__;
  const { bus } = await import('/src/world/bus.js');
  const vp = await import('/src/world/reputation/vprogress.js');
  const news = await import('/src/world/reputation/news.js');
  const ev = [];
  for (const k of ['bigevent:start', 'bigevent:end', 'bigevent:assist']) bus.on(k, (d) => ev.push({ k, ...d }));
  window.T = {
    G, L: G.living, bus, vp, news, bevents: ev,
    tp(x, y, z, noheal) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); if (!noheal) G.player.health = G.player.def.stats.maxHealth; },
    step(sec, dt = 0.1, heal = true) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { G.player.velocity.set(0, 0, 0); if (heal) G.player.health = G.player.def.stats.maxHealth; G.living.update(dt); } },
    look(x, y, z) { const P = G.player.position; const dx = x - P.x, dz = z - P.z; G.player.yaw = Math.atan2(-dx, -dz); G.player.pitch = Math.atan2(y - P.y, Math.hypot(dx, dz)); },
    clear() { const L = G.living; for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } L.events.splice(0); L.near.length = 0; for (const x of L.dying) x.ev.def.despawn?.(x.ev, L.ctx); L.dying.splice(0); },
    counts() { let n = 0; G.scene.traverse((o) => { if (o.userData?.bigev) n++; }); return { mine: n, enemies: G.enemies.list.filter((e) => e.alive).length, geos: G.renderer.info.memory.geometries, tex: G.renderer.info.memory.textures, list: G.enemies.list.length }; },
    force(kind = 'paramilitary', p) { const { L } = window.T; window.T.clear(); window.T.tp(0, 80, 0); L.save.data.cooldowns = {}; const ev = L.largeDir.start(kind, p); window.__ev = ev; return ev; },
    vantage(tx, ty, tz, dist, up) { const G = window.T.G; for (let i = 0; i < 24; i++) { const a = i * 0.26 + 0.7, x = tx + Math.cos(a) * dist, z = tz + Math.sin(a) * dist, y = Math.max(ty + up, G.world.groundHeight(x, z) + 3); let clear = !G.world.pointInSolid({ x, y, z, clone() { return this; } }); const V = G.player.position.constructor; for (let k = 1; k < 12 && clear; k++) { const p = new V(x + (tx - x) * k / 12, y + (ty - y) * k / 12, z + (tz - z) * k / 12); if (G.world.pointInSolid(p)) clear = false; } if (clear || i === 23) { window.T.tp(x, y, z, true); window.T.look(tx, ty, tz); return clear; } } },
    ents() { return [...window.__ev.ent.map.values()]; },
    killAll(pred = () => true) { let n = 0; for (const e of window.T.ents()) if (e.alive && pred(e)) { e.takeDamage(1e5, e.position.clone()); n++; } return n; },
  };
  G.living.spawner.next = 1e9; G.living.calls.next = 1e9; G.living.largeDir.enabled = false;
  G.living.save.data.completed.test = 9; G.env.hours = 12.5;
});
const heap = () => E(() => { gc(); return Math.round(performance.memory.usedJSHeapSize / 1e6); });
phase = 'warmup';
await E(() => { T.force(); T.step(34); T.clear(); T.step(1); T.force(); T.step(34); T.clear(); T.step(2); });
const base = await E(() => T.counts()); const heap0 = await heap();

phase = 'announce';
const a = await E(() => {
  const ev = T.force(), s0 = T.bevents.filter((e) => e.k === 'bigevent:start').pop();
  const info = { id: ev.type, start: s0?.id, scale: ev.scale, busy: T.L.largeDir.busy(), sites: ev.data.sites.map((s) => s.id + ':' + s.type), routes: ev.data.cv.map((c) => Math.round(c.len)), snd: ev.data.cv.map((c) => c.pts.length) };
  T.L.largeDir.enabled = true; T.L.save.data.large.next = 0; const n0 = T.L.events.length; T.L.largeDir.update(); info.noStack = T.L.events.length === n0; T.L.largeDir.enabled = false;
  T.step(10); info.warn = ev.data.stage; T.step(20); info.stage = ev.data.stage; info.assist = T.bevents.some((e) => e.k === 'bigevent:assist' && e.id === 'paramilitary'); info.obj = ev.objectives.map((o) => o.id);
  return info;
});
ok(a.start === 'paramilitary' && a.scale === 'large' && a.busy, 'paramilitary: announced as a large event', JSON.stringify(a));
ok(a.noStack, 'paramilitary: no second large event starts while it is live (busy)');
ok(a.stage === 'convoys' && a.assist && a.sites.length === 5 && a.routes.every((l) => l > 300), 'paramilitary: phase 1 live, 2 bases + post + 2 road routes, bigevent:assist', JSON.stringify({ stage: a.stage, sites: a.sites, routes: a.routes, nodes: a.snd }));

phase = 'convoys';
const c1 = await E(() => {
  const ev = window.__ev, D = ev.data, cv = D.cv[0]; T.step(12);
  const t = cv.trucks[0]; T.tp(t.x + 30, T.G.world.groundHeight(t.x, t.z) + 14, t.z + 30); T.step(1);
  return { d: Math.round(cv.d), cars: ev.ent.cars.length, riders: [...ev.ent.map.values()].filter((e) => e.riding).length, state: cv.state };
});
ok(c1.cars >= 1 && c1.riders >= 1 && c1.d > 50, 'convoy: trucks move on the route and spawn lazily near the hero, riders aboard', JSON.stringify(c1));
await E(() => { const t = window.__ev.data.cv[0].trucks[0]; T.vantage(t.x, T.G.world.groundHeight(t.x, t.z) + 2, t.z, 26, 3); });
await shot('para_convoy', () => { const t = window.__ev.data.cv[0].trucks[0]; T.vantage(t.x, T.G.world.groundHeight(t.x, t.z) + 2, t.z, 22, 3); });
const c2 = await E(() => {
  const ev = window.__ev, D = ev.data, cv = D.cv[0], lead = cv.trucks[0].ent;
  lead.takeDamage(lead.maxHealth * 0.65, lead.position.clone());
  const st1 = lead.alive && cv.trucks[0].st; T.step(8);
  const fight = [...ev.ent.map.values()].filter((e) => e.k === 'rifle' && !e.riding && e.site.type === 'convoy').length;
  return { st1, cvState: cv.state, v: cv.v, fight, prog: ev.objectives.find((o) => o.id === 'convoys').progress };
});
ok(c2.st1 === 'dis' && c2.cvState === 'stopped' && c2.fight >= 1 && c2.prog === '1/2', 'convoy 1: lead truck disabled (not destroyed) -> convoy halts, riders dismount and fight', JSON.stringify(c2));
const c3 = await E(() => {
  const ev = window.__ev, D = ev.data, cv = D.cv[1]; T.tp(0, 120, 0); cv.d = cv.len - 40; T.step(8);
  return { st: cv.state, arrived: D.arrived, stage: D.stage, postMem: D.sites.find((s) => s.id === 'post').mem.length, stopped: ev.objectives.find((o) => o.id === 'stopped').done || false };
});
ok(c3.st === 'arrived' && c3.arrived === 1 && c3.stage === 'bases' && !c3.stopped && c3.postMem > 10, 'convoy 2 reaches the post: reinforces it, optional "stopped before arrival" fails, phase 2 starts', JSON.stringify(c3));

phase = 'bases';
const b1 = await E(() => {
  const ev = window.__ev, D = ev.data, s = D.sites[0]; T.tp(s.x + 40, T.G.world.groundHeight(s.x, s.z) + 10, s.z + 40); T.step(3);
  const kinds = {}; for (const e of T.ents()) kinds[e.k] = (kinds[e.k] || 0) + 1;
  return { kinds, foot: T.ents().filter((e) => ['rifle', 'shield', 'sniper', 'tech'].includes(e.k) && !e.pm.dead).length, props: s.props?.length };
});
ok(b1.kinds.turret >= 1 && b1.foot <= 7 && b1.props > 5, 'base: lazy spawn by distance, caps respected on preset min, props built', JSON.stringify(b1));
await E(() => { const s = window.__ev.data.sites[0]; T.vantage(s.x, T.G.world.groundHeight(s.x, s.z) + 2, s.z, 24, 5); T.step(0.05, 0.1, true); });
await shot('para_base');
const sp = await E(() => {
  const ev = window.__ev, D = ev.data, out = {}, P = T.G.player;
  const s = D.sites[0]; const aa = () => T.ents().find((e) => e.k === 'aa');
  if (!aa()) { T.tp(s.x + 30, 12, s.z + 30); T.step(2); }
  const q = aa(); out.hasAA = !!q;
  if (q) {
    T.tp(q.position.x + 60, T.G.world.groundHeight(q.position.x, q.position.z) + 10, q.position.z); T.look(q.position.x, q.position.y, q.position.z); T.step(4, 0.1, true); out.lowLock = q.lock;
    let fired = false, warned = 0; for (let i = 0; i < 90 && !fired; i++) { T.tp(q.position.x + 6, T.G.world.groundHeight(q.position.x, q.position.z) + 60, q.position.z); T.step(0.1, 0.1, true); if (q.lock > 0.2) warned++; if (ev.ent.mis.some((m) => m.live)) fired = true; }
    out.highLock = warned > 0; out.missile = fired;
    for (const m of ev.ent.mis) { m.live = false; m.g.visible = false; }
  }
  const sn = () => T.ents().find((e) => e.k === 'sniper');
  let w = sn(); if (!w) { T.tp(s.x + 20, 15, s.z + 20); T.step(2); w = sn(); }
  out.hasSniper = !!w;
  if (w) {
    const seen = new Set(); let beam = false;
    T.vantage(w.position.x, w.position.y + 1.3, w.position.z, 28, 5); const vp = P.position.clone(); for (let i = 0; i < 120; i++) { T.tp(vp.x, vp.y, vp.z); T.step(0.1, 0.1, false); P.health = Math.max(P.health, 200); seen.add(w.sn.st); if (w.sn.beam.visible) beam = true; }
    out.sniperStates = [...seen]; out.beam = beam;
  }
  const sh = () => T.ents().find((e) => e.k === 'shield' && e.alive && e.sh);
  let h = sh(); if (!h) { T.tp(s.x + 14, 4, s.z + 14); T.step(3); h = sh(); }
  out.hasShield = !!h;
  if (h) {
    h.health = h.maxHealth; h.sh.hp = 1e5; const r = h.group.rotation.y;
    T.tp(h.position.x - Math.sin(r) * 6, h.position.y, h.position.z - Math.cos(r) * 6); const h0 = h.health; h.takeDamage(40, h.position.clone()); out.frontDmg = h0 - h.health;
    T.tp(h.position.x + Math.sin(r) * 6, h.position.y, h.position.z + Math.cos(r) * 6); h.health = h.maxHealth; const h1 = h.health; h.takeDamage(40, h.position.clone()); out.backDmg = h1 - h.health;
  }
  return out;
});
ok(sp.hasAA && sp.lowLock === 0 && sp.highLock && sp.missile, 'AA launcher: no lock below 22 m, locks + fires a homing missile when the hero flies high', JSON.stringify({ low: sp.lowLock, high: sp.highLock, missile: sp.missile }));
ok(sp.hasSniper && sp.beam && sp.sniperStates?.includes('aim') && sp.sniperStates?.includes('lock'), 'sniper: telegraphed laser, aim -> lock states observed', JSON.stringify({ st: sp.sniperStates, beam: sp.beam }));
ok(sp.hasShield && sp.backDmg > sp.frontDmg * 4, 'shield trooper: frontal damage reduced, flank/back hurts', JSON.stringify({ front: sp.frontDmg, back: sp.backDmg }));
const tech = await E(() => {
  const ev = window.__ev, s = ev.data.sites[0]; T.tp(s.x + 14, 4, s.z + 14); T.step(2);
  const tr = T.ents().find((e) => e.k === 'turret'); if (!tr) return { noTurret: true };
  const m = tr.pm; T.killAll((e) => e === tr); T.step(0.2);
  const dead0 = m.dead; const t = T.ents().find((e) => e.k === 'tech' && e.alive);
  if (!t) return { noTech: true, dead0 };
  for (let i = 0; i < 100; i++) { T.tp(t.position.x + 60, 30, t.position.z + 60); T.step(0.1, 0.1, true); if (!m.dead) break; }
  return { dead0, repaired: !m.dead, fixed: !!m.fixed };
});
ok(tech.dead0 && tech.repaired, 'field tech: repairs a downed turret (so it must die first)', JSON.stringify(tech));
const rt = await E(() => {
  const ev = window.__ev, D = ev.data, out = [];
  for (const s of D.sites.filter((q) => q.type === 'base')) {
    T.tp(s.x + 25, T.G.world.groundHeight(s.x, s.z) + 6, s.z + 25);
    for (let i = 0; i < 80 && s.mem.some((q) => q.k !== 'civ' && !q.dead); i++) { T.step(0.5, 0.1, true); T.killAll((e) => e.site === s && e.k !== 'civ'); T.tp(s.x + 25, T.G.world.groundHeight(s.x, s.z) + 6, s.z + 25); }
    const clear = !s.mem.some((q) => q.k !== 'civ' && !q.dead), civ = ev.stats.civSaved;
    T.tp(s.x + 3, T.G.world.groundHeight(s.x, s.z) + 1, s.z + 3); T.step(5.5, 0.1, true);
    out.push({ clear, retaken: s.retaken, civ: ev.stats.civSaved - civ });
  }
  return { out, stage: D.stage, civSum: out.reduce((a, o) => a + o.civ, 0), lost: D.civLost };
});
ok(rt.out.every((o) => o.clear && o.retaken) && rt.civSum + rt.lost === 4 && rt.out[1].civ >= 1 && rt.stage === 'air', 'bases: clearable and retakable (hold at the flag), detainees freed, phase 3 starts', JSON.stringify(rt));

phase = 'air';
const ar = await E(() => {
  const ev = window.__ev, E_ = ev.ent; const h = E_.air.filter((e) => e.kind === 'heli'), d = E_.air.filter((e) => e.kind === 'drone');
  const h0 = h[0]; T.vantage(h0.position.x, h0.position.y, h0.position.z, 55, 2); T.step(0.05);
  return { heli: h.length, drones: d.length };
});
await shot('para_heli', () => { const h0 = window.__ev.ent.air.find((e) => e.kind === 'heli'); T.vantage(h0.position.x, h0.position.y, h0.position.z, 45, 2); });
const ar2 = await E(() => {
  const ev = window.__ev, E_ = ev.ent, h = E_.air.filter((e) => e.kind === 'heli');
  let fired = false, tele = false; for (let i = 0; i < 100; i++) { T.tp(h[0].position.x + 70, h[0].position.y, h[0].position.z); T.step(0.1, 0.1, true); if (h[0].h.cone.visible) tele = true; if (T.G.enemies.shots.some((s) => s.life > 0)) fired = true; }
  h[0].takeDamage(1e4, h[0].position.clone()); const st = h[0].st; T.step(6);
  const crashed = h[0].done;
  for (const e of E_.air) if (e.alive) e.takeDamage(1e5, e.position.clone());
  T.step(4);
  return { fired, tele, st, crashed, stage: ev.data.stage, prog: ev.objectives.find((o) => o.id === 'air').progress };
});
ok(ar.heli >= 1 && ar.drones >= 2 && ar2.tele && ar2.fired, 'air: gunship (+drones) engages with a telegraphed searchlight/burst', JSON.stringify({ ...ar, ...ar2 }));
ok(ar2.st === 'crash' && ar2.crashed && ar2.stage === 'command', 'air: gunship shot down -> crash + explosion; all air down -> phase 4', JSON.stringify(ar2));

phase = 'command';
const bs = await E(() => {
  const ev = window.__ev, D = ev.data, post = D.sites.find((s) => s.id === 'post'); T.tp(post.x + 36, T.G.world.groundHeight(post.x, post.z) + 8, post.z + 36); T.step(3, 0.1, true);
  const boss = T.ents().find((e) => e.k === 'boss'); if (!boss) return { noBoss: true };
  const S = boss.bossS, sh0 = S.shield, hp0 = boss.health; boss.takeDamage(100, boss.position.clone()); const shieldAbsorbs = S.shield < sh0 && boss.health === hp0;
  return { shieldAbsorbs, kinds: [...new Set(T.ents().map((e) => e.k))] };
});
ok(bs.shieldAbsorbs && bs.kinds.includes('boss'), 'command: commander spawns with an energy shield that absorbs first', JSON.stringify(bs));
await E(() => { const boss = T.ents().find((e) => e.k === 'boss'); if (!boss) return; const p = boss.position; T.vantage(p.x, p.y + 0.5, p.z, 13, 1.5); T.step(0.05); });
await shot('para_boss');
const bt = await E(() => {
  const ev = window.__ev, boss = T.ents().find((e) => e.k === 'boss'), S = boss.bossS, seen = new Set(); T.bevents.length = 0;
  boss.takeDamage(S.shield + 1, boss.position.clone()); const ph2 = S.phase;
  for (let i = 0; i < 200; i++) { T.tp(boss.position.x + 18, boss.position.y, boss.position.z); T.step(0.1, 0.1, true); if (S.atk) seen.add(S.atk.k); }
  boss.health = boss.maxHealth * 0.3; T.step(1); const ph3 = S.phase;
  for (let i = 0; i < 200; i++) { T.tp(boss.position.x + 18, boss.position.y, boss.position.z); T.step(0.1, 0.1, true); if (S.atk) seen.add(S.atk.k); }
  boss.takeDamage(1e6, boss.position.clone()); T.step(2);
  const e = T.bevents.filter((x) => x.k === 'bigevent:end').pop();
  return { ph2, ph3, atks: [...seen], state: ev.state, end: e?.result, civSaved: e?.civSaved, head: T.news.newsItems(3).map((x) => T.news.fmtHead(x)), row: T.vp.bigRow('paramilitary'), cd: T.L.save.data.cooldowns.paramilitary, now: T.L.time };
});
ok(bt.ph2 === 2 && bt.ph3 === 3 && bt.atks.includes('slam'), 'commander: shield -> exo phase (slam) -> enraged phase', JSON.stringify({ ph2: bt.ph2, ph3: bt.ph3, atks: bt.atks }));
ok(bt.state === 'completed' && bt.end === 'won' && bt.civSaved + 0 >= 1, 'commander down -> won, bigevent:end emitted', JSON.stringify({ state: bt.state, end: bt.end, civ: bt.civSaved }));
ok(bt.row.won === 1 && bt.head.some((h) => /Meridian/.test(h)) && bt.cd > bt.now, 'consumer: progress row + original headline + cooldown persisted', JSON.stringify({ row: bt.row, head: bt.head }));

phase = 'outcomes';
const oc = await E(() => {
  const out = {};
  for (const mode of ['partial', 'lost-time', 'lost-dead']) {
    T.clear(); T.tp(0, 80, 0); T.L.save.data.cooldowns = {}; T.bevents.length = 0;
    const ev = T.force(); T.step(30); const D = ev.data;
    if (mode === 'partial') { D.stage = 'command'; D.retaken = 2; D.t = 901; T.step(2); }
    if (mode === 'lost-time') { D.t = 901; T.step(2); }
    if (mode === 'lost-dead') { T.G.player.dead = true; T.step(1, 0.1, false); T.G.player.dead = false; }
    out[mode] = { state: ev.state, end: T.bevents.filter((x) => x.k === 'bigevent:end').pop()?.result };
  }
  return out;
});
ok(oc.partial.state === 'completed' && oc.partial.end === 'partial', 'outcome partial: commander escapes at the time limit', JSON.stringify(oc.partial));
ok(oc['lost-time'].state === 'failed' && oc['lost-time'].end === 'lost' && oc['lost-dead'].end === 'lost', 'outcome lost: time out with nothing retaken / player down', JSON.stringify({ t: oc['lost-time'], d: oc['lost-dead'] }));

phase = 'dispose';
const leak = await E(() => { const r = []; for (let i = 0; i < 3; i++) { T.clear(); T.force(); T.step(34); const ev = window.__ev; const s = ev.data.sites[0]; T.tp(s.x + 30, 8, s.z + 30); ev.data.stage = 'bases'; s.on = true; T.step(4); T.clear(); T.step(2); r.push(T.counts().geos); } return r; });
ok(leak[2] <= leak[1] + 1, 'dispose: geometries stable over repeated cycles (kit released)', JSON.stringify(leak));
const heap1 = await heap();
const after2 = await E(() => T.counts());
ok(after2.mine === 0 && after2.enemies <= base.enemies && after2.list <= base.list, 'dispose: no tagged meshes / enemies left', JSON.stringify({ base, after: after2 }));
ok(heap1 - heap0 < 40, 'heap before/after', `${heap0} MB -> ${heap1} MB`);
const rules = await E(() => { const { L } = T, D = L.largeDir, seen = new Set(); D.enabled = true; for (let i = 0; i < 500; i++) { T.clear(); L.save.data.cooldowns = {}; L.save.data.large.last = null; L.save.data.large.next = 0; T.tp(0, 80, 0); D.update(); const e = L.events.find((x) => x.scale === 'large'); if (e) seen.add(e.type); } T.clear(); D.enabled = false; return [...seen]; });
ok(rules.includes('paramilitary'), 'pool: reachable (rare weight 0.12)', rules.join(',') || 'none');

phase = 'industrial giant';
const ig = await E(() => {
  const ev = T.force('giant', { industrial: true }), D = ev.data;
  const info = { ind: D.ind, region: ev.region, x: Math.round(ev.pos.x), z: Math.round(ev.pos.z), br: D.br.length };
  T.step(30); info.stage = D.stage; T.step(8); info.stage2 = D.stage; const S = ev.ent.s; info.y = Math.round(S.pos.y); info.water = S.water; info.bridgesObj = ev.objectives.some((o) => o.id === 'bridges');
  window.__ev = ev; return info;
});
ok(ig.ind && ig.region === 'industrial' && ig.br === 0 && !ig.bridgesObj, 'giant industrial variant: spawns in an Ironworks yard, no bridges objective', JSON.stringify(ig));
await E(() => { const S = window.__ev.ent.s, P = S.pos; T.tp(P.x + 50, P.y + 6, P.z + 40); T.look(P.x, P.y, P.z); T.step(3); });
await shot('giant_industrial');
const ig2 = await E(() => {
  const ev = window.__ev, S = ev.ent.s, D = ev.data; let ok_ = true; const seen = new Set();
  for (let i = 0; i < 400; i++) { T.tp(S.pos.x + 14, S.pos.y - 6, S.pos.z + 30); T.step(0.1, 0.1, false); T.G.player.health = 1000; if (S.atk) seen.add(S.atk.kind); if (Math.abs(S.pos.z - D.z) > 230) ok_ = false; }
  ev.ent.enemy.takeDamage(1e6, ev.ent.model.parts.core.clone()); T.bevents.length = 0; T.step(10);
  return { atk: [...seen], inArena: ok_, state: ev.state, end: T.bevents.filter((x) => x.k === 'bigevent:end').pop()?.result };
});
ok(ig2.atk.length >= 1 && ig2.inArena && ig2.state === 'completed' && ig2.end === 'won', 'giant industrial: fights inside the yard arena, core down -> won', JSON.stringify(ig2));
await E(() => { T.clear(); T.step(2); });
const ig3 = await E(() => T.counts());
ok(ig3.mine === 0, 'giant industrial: dispose leaves nothing', JSON.stringify(ig3));
console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);

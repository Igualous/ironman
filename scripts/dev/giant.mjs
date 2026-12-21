// Giant creature (TIDEBREAKER) test. Usage: URL=http://localhost:5681/ node scripts/dev/giant.mjs
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5681/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/bigevents';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const shot = async (n) => { await page.evaluate(() => { for (const id of ['hud', 'bossBar']) { const e = document.getElementById(id); if (e) e.style.visibility = 'hidden'; } window.__GAME__.player.group.visible = false; }); await page.waitForTimeout(1800); await page.screenshot({ path: `${OUT}/${n}.png` }); await page.evaluate(() => { const e = document.getElementById('hud'); if (e) e.style.visibility = ''; window.__GAME__.player.group.visible = true; }); };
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
    force() { const { L } = window.T; window.T.clear(); window.T.tp(0, 80, 0); L.save.data.cooldowns = {}; const ev = L.forceLarge('giant'); window.__ev = ev; return ev; },
  };
  G.living.spawner.next = 1e9; G.living.calls.next = 1e9; G.living.largeDir.enabled = false;
  G.living.save.data.completed.test = 9; G.env.hours = 12.5;
});
const heap = () => E(() => { gc(); return Math.round(performance.memory.usedJSHeapSize / 1e6); });
phase = 'warmup';
await E(() => { T.force(); T.step(34); T.clear(); T.step(1); const ev = T.force(); T.step(34); T.clear(); T.step(2); });
const base = await E(() => T.counts()); const heap0 = await heap();

phase = 'emerge';
const a = await E(() => {
  const ev = T.force(), s0 = T.bevents.filter((e) => e.k === 'bigevent:start').pop();
  const info = { id: ev.type, x: ev.pos.x, z: ev.pos.z, y: ev.pos.y, start: s0?.id };
  T.step(10); info.warn = ev.data.stage;
  T.step(20); info.stage = ev.data.stage; info.vis = ev.ent.model?.root.visible; info.inList = T.G.enemies.list.includes(ev.ent.enemy); info.busy = T.L.largeDir.busy();
  info.assist = T.bevents.some((e) => e.k === 'bigevent:assist' && e.id === 'giant'); info.bar = getComputedStyle(document.getElementById('bossBar') || document.body).display;
  info.glob = ev.region;
  return info;
});
ok(a.start === 'giant' && a.id === 'giant' && a.inList && a.vis, 'giant: announced, large event, creature built and listed', JSON.stringify(a));
ok(['emerge', 'fight'].includes(a.stage) && a.assist, 'giant: emerging (stage ' + a.stage + '), bigevent:assist emitted');
await E(() => { const ev = window.__ev, S = ev.ent.s; const P = S.pos; ev.data.tEm = 3.2; T.tp(P.x + 52, 18, P.z + 44); T.look(P.x - 16, P.y + 3, P.z); T.step(0.1); });
await shot('giant_emerge');
await E(() => { T.step(5); const ev = window.__ev, S = ev.ent.s; const P = S.pos; T.tp(P.x + 50, 20, P.z + 40); T.look(P.x - 15, P.y + 4, P.z); T.step(0.1); });
await shot('giant_river');
const b = await E(() => {
  const ev = window.__ev, S = ev.ent.s, G = T.G, D = ev.data; T.step(4);
  const seen = new Set(), dmg0 = D.hits; let tele = false; const near = () => { const P = S.pos; T.tp(P.x + 14, S.pos.y - 6, P.z + 30); };
  for (let i = 0; i < 1500 && seen.size < 3; i++) { near(); T.step(0.1, 0.1, false); G.player.health = 1000; if (S.atk) { seen.add(S.atk.kind); if (S.tel.discA.visible || S.tel.sector.visible || S.tel.ring.visible || S.tel.box.visible) tele = true; } }
  return { seen: [...seen], tele, hits: D.hits - dmg0, phase: S.phase, stage: D.stage, hp: G.player.health };
});
ok(b.seen.length >= 3 && b.tele && b.hits >= 1, 'giant: phase 1 telegraphed attacks run and hurt the player', JSON.stringify(b));
// weak points
const c = await E(() => {
  const ev = window.__ev, S = ev.ent.s, E_ = ev.ent, en = E_.enemy, D = ev.data;
  const armor0 = (() => { const c0 = S.core; en.takeDamage(40, E_.model.parts.core.clone()); return (c0 - S.core) / 40; })();
  const pl = E_.model.parts.plate0.clone(); en.takeDamage(1000, pl);
  const pl1 = E_.model.parts.plate1.clone(); en.takeDamage(1000, pl1);
  const armor2 = (() => { const c0 = S.core; en.takeDamage(40, E_.model.parts.core.clone()); return (c0 - S.core) / 40; })();
  T.step(1.5);
  return { armor0: +armor0.toFixed(3), armor2: +armor2.toFixed(3), pb: D.pb, plates: E_.model.plates.map((p) => p.broken), phase: S.phase, exposed: S.exposed, parts: en.parts.length, markers: Object.values(E_.model.markers).filter((m) => m.visible).length };
});
ok(c.pb === 2 && c.plates[0] && c.plates[1] && c.armor2 > c.armor0 * 2 && c.exposed && c.markers >= 3, 'giant: plates break, armor drops, core exposed, weak-point markers visible', JSON.stringify(c));
ok(c.phase === 2, 'giant: phase 2 reached after two plates (shore)', 'phase=' + c.phase);
const d2 = await E(() => {
  const ev = window.__ev, S = ev.ent.s, G = T.G, D = ev.data, E_ = ev.ent;
  E_.enemy.takeDamage(1000, E_.model.parts.gillL.clone());
  const stag = S.stagger > 0;
  T.step(4);
  const seen = new Set(); const c0 = G.enemies.invasion.damage.total, col0 = ev.stats.collateral, hits0 = D.hits, zs = []; let maxCr = 0, hist = {}, shore = false, maxz = -1e9;
  for (let i = 0; i < 2500 && !(seen.has('charge') && seen.has('throw') && col0 < ev.stats.collateral); i++) {
    const zb = S.pos; T.tp(S.pos.x + 20, 4, -1300, true); G.player.velocity.set(0, 0, 0); G.player.health = 1000; G.living.update(0.1);
    if (S.atk) { seen.add(S.atk.kind); hist[S.atk.kind] = (hist[S.atk.kind] || 0) + 1; } maxz = Math.max(maxz, S.pos.z); maxCr = Math.max(maxCr, G.enemies.invasion.damage.craters.length);
  }
  return { stag, seen: [...seen], craters: maxCr, collateral: ev.stats.collateral - col0, hits: D.hits - hits0, maxz: Math.round(maxz), hist, d: Math.round(Math.hypot(S.pos.x - T.G.player.position.x, S.pos.z - T.G.player.position.z)), cds: [S.throwCd, S.chargeCd, S.cd, S.stagger], phase: S.phase, bridgeHp: D.br.map((b) => b.hp) };
});
ok(d2.stag, 'giant: gill rupture staggers it (core window)');
ok(d2.seen.includes('charge') && d2.seen.includes('throw'), 'giant: phase 2 adds charge + grab/throw', JSON.stringify(d2));
ok(d2.craters > 0 && d2.collateral > 0, 'giant: localized facade damage (craters via CityDamage)', JSON.stringify({ craters: d2.craters, col: d2.collateral, bridgeHp: d2.bridgeHp }));
await E(() => { const S = window.__ev.ent.s; S.atk = null; S.cd = 99; S.stagger = 0; for (const o of S.tel.all) o.visible = false; T.tp(S.pos.x + 34, S.pos.y + 4, S.pos.z - 60); T.look(S.pos.x, S.pos.y + 1, S.pos.z); T.step(0.1); });
await shot('giant_shore');
const e3 = await E(() => {
  const ev = window.__ev, S = ev.ent.s, G = T.G, D = ev.data, E_ = ev.ent;
  E_.enemy.takeDamage(1e4, E_.model.parts.plate2.clone()); E_.enemy.takeDamage(1e4, E_.model.parts.eyeL.clone()); E_.enemy.takeDamage(1e4, E_.model.parts.eyeR.clone());
  T.step(1.5);
  const seen = new Set(); for (let i = 0; i < 1500 && !seen.has('jet'); i++) { T.tp(S.pos.x + 10, 4, S.pos.z + 50, true); G.player.health = 1000; G.living.update(0.1); if (S.atk) seen.add(S.atk.kind); }
  return { phase: S.phase, jet: seen.has('jet'), blind: D.blind, rage: +S.rage.toFixed(2), seen: [...seen] };
});
ok(e3.phase === 3 && e3.jet && e3.blind === 2, 'giant: phase 3 (fury) with acid jet; blinded by eye stalks', JSON.stringify(e3));
await E(() => { const S = window.__ev.ent.s; S.atk = null; S.cd = 99; S.stagger = 0; for (const o of S.tel.all) o.visible = false; T.tp(S.pos.x - 26, S.pos.y + 6, S.pos.z - 56); T.look(S.pos.x, S.pos.y + 2, S.pos.z); S.cd = 99; T.step(5); T.step(0.1); });
await shot('giant_fury');
const w = await E(() => {
  const ev = window.__ev, E_ = ev.ent; T.bevents.length = 0;
  const subs = E_.subs.length;
  E_.enemy.takeDamage(1e6, E_.model.parts.core.clone());
  const dying = ev.data.stage; T.step(9);
  const e = T.bevents.filter((x) => x.k === 'bigevent:end').pop();
  const head = T.news.newsItems(3).map((x) => T.news.fmtHead(x));
  return { dying, state: ev.state, result: ev.data.result, end: e?.result, subs, head, fame: T.vp.bigRow('giant'), cd: T.L.save.data.cooldowns.giant, now: T.L.time, bar: document.getElementById('bossBar')?.style.display };
});
ok(w.dying === 'dying' && w.state === 'completed' && w.end === 'won', 'giant: core down -> death animation -> won, bigevent:end emitted', JSON.stringify({ dying: w.dying, state: w.state, end: w.end }));
ok(w.fame.won === 1 && w.head.some((h) => /river|colossus/i.test(h)), 'bigevent consumer: giant row + original headline recorded', JSON.stringify({ fame: w.fame, head: w.head }));
ok(w.cd > w.now, 'giant: cooldown persisted');
// partial / lost
const pl = await E(() => {
  const out = {};
  for (const mode of ['partial', 'lost', 'lowdmg']) {
    T.clear(); T.tp(0, 80, 0); T.L.save.data.cooldowns = {}; T.bevents.length = 0;
    const ev = T.force(); T.step(36);
    const E_ = ev.ent, S = E_.s;
    if (mode === 'partial') { S.core = S.coreMax * 0.5; }
    if (mode === 'lost') { T.G.player.dead = true; }
    ev.data.tLive = mode === 'lost' ? 10 : 601; if (mode !== 'lost') T.step(1);
    T.step(10, 0.1, mode !== 'lost'); if (mode === 'lost') { T.G.player.dead = false; }
    out[mode] = { state: ev.state, end: T.bevents.filter((x) => x.k === 'bigevent:end').pop()?.result };
  }
  return out;
});
ok(pl.partial.state === 'completed' && pl.partial.end === 'partial', 'giant: timeout with >=35% damage -> it sinks away -> partial', JSON.stringify(pl.partial));
ok(pl.lost.state === 'failed' && pl.lost.end === 'lost', 'giant: player down -> lost', JSON.stringify(pl.lost));
ok(pl.lowdmg.state === 'failed' && pl.lowdmg.end === 'lost', 'giant: timeout with little damage -> lost', JSON.stringify(pl.lowdmg));
const after = await E(() => { T.clear(); T.step(2); return T.counts(); });
const leak = await E(() => { const r = []; for (let i = 0; i < 3; i++) { T.clear(); T.tp(0, 80, 0); T.L.save.data.cooldowns = {}; T.force(); T.step(40); T.clear(); T.step(2); r.push(T.counts().geos); } return r; });
ok(leak[2] <= leak[1] + 1, 'giant: geometries stable over repeated cycles (no per-cycle leak)', JSON.stringify(leak));
const heap1 = await heap();
ok(after.mine === 0 && after.enemies <= base.enemies && after.list <= base.list, 'giant: dispose leaves no meshes / enemies / geometries', JSON.stringify({ base, after }));
ok(heap1 - heap0 < 40, 'giant: heap before/after', `${heap0} MB -> ${heap1} MB`);
// rules: pool includes giant
const rules = await E(() => { const { L } = T, D = L.largeDir, seen = new Set(); D.enabled = true; for (let i = 0; i < 500; i++) { T.clear(); L.save.data.cooldowns = {}; L.save.data.large.last = null; L.save.data.large.next = 0; T.tp(0, 80, 0); D.update(); const e = L.events.find((x) => x.scale === 'large'); if (e) seen.add(e.type); } D.enabled = false; T.clear(); return [...seen]; });
ok(rules.includes('giant'), 'giant: reachable from the rare pool', rules.join(','));
// hulk hero id
const hk = await E(() => { T.bus.emit('hero:met', { id: 'hulk', name: 'The Hulk', kind: 'ally', region: null }); return { met: T.vp.heroMet('hulk'), ids: T.vp.HERO_IDS.includes('hulk'), role: T.vp.HERO_ROLE.hulk }; });
ok(hk.met && hk.ids && hk.role, 'hulk: HERO_IDS/HERO_ROLE + hero:met recorded', JSON.stringify(hk));
console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);

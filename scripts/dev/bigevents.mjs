// Big events test (L8a): EXTREME STORM + TECH BLACKOUT through the LargeDirector.
// Usage: URL=http://localhost:5679/ node scripts/dev/bigevents.mjs [storm|blackout|rules]
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5681/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/bigevents';
const only = process.argv.slice(2), want = (s) => !only.length || only.includes(s);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const shot = async (n) => { await page.evaluate(() => { const h = document.getElementById('hud'); if (h) h.style.visibility = 'hidden'; window.__GAME__.player.group.visible = false; }); await page.waitForTimeout(1800); await page.screenshot({ path: `${OUT}/${n}.png` }); await page.evaluate(() => { const h = document.getElementById('hud'); if (h) h.style.visibility = ''; window.__GAME__.player.group.visible = true; }); };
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
  const lm = await import('/src/city/lightmap.js');
  const { Input } = await import('/src/input.js');
  const vp = await import('/src/world/reputation/vprogress.js');
  const news = await import('/src/world/reputation/news.js');
  const ev = [];
  for (const k of ['bigevent:start', 'bigevent:end', 'bigevent:assist']) bus.on(k, (d) => ev.push({ k, ...d }));
  window.T = {
    G, L: G.living, bus, lm, Input, vp, news, bevents: ev,
    tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
    step(sec, dt = 0.1) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; G.living.update(dt); } },
    look(x, y, z) { const P = G.player.position; const dx = x - P.x, dz = z - P.z; G.player.yaw = Math.atan2(-dx, -dz); G.player.pitch = Math.atan2(y - P.y, Math.hypot(dx, dz)); },
    clear() { const L = G.living; for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } L.events.splice(0); L.near.length = 0; for (const x of L.dying) x.ev.def.despawn?.(x.ev, L.ctx); L.dying.splice(0); },
    glowZero() { const m = G.scene.getObjectByName('nightGlow'); const a = m.geometry.attributes.aGlow.array; let z = 0; for (let i = 3; i < a.length; i += 4) if (a[i] === 0) z++; return z; },
    cycle(kind) { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); L.save.data.cooldowns = {}; const ev = L.forceLarge(kind); window.T.step(30); if (kind === 'storm_extreme') window.T.step(12); for (const s of ev.ent.subs || []) L.fail(s, 'warm'); L.fail(ev, 'warm'); window.T.step(10); window.T.clear(); },
    counts() { let n = 0; G.scene.traverse((o) => { if (o.userData?.bigev) n++; }); return { mine: n, enemies: G.enemies.list.filter((e) => e.alive).length }; },
  };
  G.living.spawner.next = 1e9; G.living.calls.next = 1e9; G.living.largeDir.enabled = false;
  G.living.save.data.completed.test = 9;
});

if (want('storm')) {
  phase = 'storm';
  const base = await E(() => { T.cycle('storm_extreme'); T.cycle('storm_extreme'); T.tp(0, 120, 0); T.step(1); T.bevents.length = 0; return T.counts(); });
  const a = await E(() => {
    const { L, G } = T; L.save.data.cooldowns = {};
    const ev = L.forceLarge('storm_extreme'); window.__ev = ev;
    const s0 = T.bevents.find((e) => e.k === 'bigevent:start');
    T.step(8);
    const pre = { forced: G.env.weatherForced, key: G.env.weatherKey };
    T.step(20);
    return { scale: ev.scale, state: ev.state, start: s0 && s0.id, pre, forced: G.env.weatherForced, key: G.env.weatherKey, auto: G.env.autoWeather, busy: L.largeDir.busy(), stage: ev.data.stage };
  });
  ok(a.scale === 'large' && a.start === 'storm_extreme', 'storm: large event announced, bigevent:start emitted', JSON.stringify(a));
  ok(a.state === 'active' && a.forced && a.key === 'storm' && a.auto === false, 'storm: active, weather forced to storm (auto cycle held)');
  const b = await E(() => {
    const { L, G } = T, ev = window.__ev; T.step(14);
    const subs = ev.ent.subs.map((s) => s.type + ':' + s.state);
    const types = ev.ent.subs.map((s) => s.type);
    // wind: flying player gets pushed
    G.player.grounded = false; T.tp(0, 140, 0); G.player.grounded = false; T.step(0.3);
    const wind = G.player.velocity.length();
    // lightning: wait for a telegraph, then stand in it
    let tele = null;
    for (let i = 0; i < 250 && !tele; i++) { T.step(0.1); tele = ev.ent.strikes.find((s) => s.on && s.t > 0.2); }
    let seen = null;
    if (tele) { seen = { x: tele.pos.x, z: tele.pos.z, vis: tele.mesh.visible }; T.tp(tele.pos.x, tele.pos.y + 1.5, tele.pos.z); G.player.grounded = true; for (let i = 0; i < 30; i++) T.step(0.1); }
    return { n: ev.data.n, subs, types, wind: +wind.toFixed(3), tele: !!tele, seen, strikes: ev.data.strikes, hits: ev.data.hits, bolt: !!G.env.lightning.bolt || G.env.lightning.t < 5, count: ev.ent.subs.length };
  });
  ok(b.count === b.n && b.n >= 2 && b.n <= 4 && b.types.every((t) => ['gale', 'trapped', 'blaze'].includes(t)), 'storm: 2-4 simultaneous minor events created through the manager', JSON.stringify({ n: b.n, subs: b.subs }));
  ok(b.wind > 0.05, 'storm: crosswind pushes a flying player', 'v=' + b.wind);
  ok(b.tele && b.strikes >= 1 && b.hits >= 1, 'storm: telegraphed lightning strike lands and hurts a player inside the circle', JSON.stringify({ strikes: b.strikes, hits: b.hits }));
  await E(() => { const ev = window.__ev; T.tp(ev.pos.x + 30, 60, ev.pos.z + 30); T.step(0.2); });
  // screenshot of a telegraph + bolt
  await E(() => { const ev = window.__ev, G = T.G; T.tp(ev.pos.x, 70, ev.pos.z); let t = null; for (let i = 0; i < 300 && !(t = ev.ent.strikes.find((s) => s.on && s.t > 1.4)); i++) T.step(0.1); if (t) { T.tp(t.pos.x + 38, t.pos.y + 22, t.pos.z + 38); T.look(t.pos.x, t.pos.y + 20, t.pos.z); } window.__t = t; });
  await shot('storm_telegraph');
  await E(() => { const t = window.__t; if (!t) return; for (let i = 0; i < 12 && t.on; i++) T.step(0.1); T.step(0.1); T.look(t.pos.x, t.pos.y + 60, t.pos.z); });
  await shot('storm_strike');
  // won: complete every sub (blaze is really played: free the civilians by proximity)
  const w = await E(() => {
    const { L, G } = T, ev = window.__ev;
    const bl = ev.ent.subs.find((s) => s.type === 'blaze' && s.state !== 'completed');
    let played = null;
    if (bl) {
      T.tp(bl.pos.x + 20, bl.pos.y + 3, bl.pos.z + 20); T.step(2);
      for (let i = 0; i < 120 && bl.state !== 'completed'; i++) { const cs = (bl.ent.civs || []).filter((c) => c && !bl.data.done[c.idx]); if (cs.length) { const c = cs[0]; T.tp(c.position.x + 2, c.position.y + 1, c.position.z); } T.step(0.25); }
      played = bl.state;
    }
    for (const s of ev.ent.subs) if (s.state !== 'completed' && s.state !== 'failed' && s.state !== 'cancelled') L.complete(s, 'test');
    T.step(2);
    return { played, state: ev.state, outcome: ev.outcome, result: ev.data.result, forced: G.env.weatherForced, auto: G.env.autoWeather, obj: ev.objectives.map((o) => `${o.done ? 'x' : ' '}${o.id}${o.progress ? ':' + o.progress : ''}`).join(' ') };
  });
  ok(w.state === 'completed' && w.result === 'won' && (w.played === null || w.played === 'completed'), 'storm: all emergencies resolved -> won (blaze played for real)', JSON.stringify(w));
  const end = await E(() => { T.step(2); const e = T.bevents.filter((x) => x.k === 'bigevent:end'); const ck = JSON.parse(localStorage.getItem('ironman.living.v1') || '{}'); T.L.flush(); const ck2 = JSON.parse(localStorage.getItem('ironman.living.v1') || '{}'); return { end: e[e.length - 1], assist: T.bevents.some((x) => x.k === 'bigevent:assist'), forced: T.G.env.weatherForced, auto: T.G.env.autoWeather, key: T.G.env.weatherKey, cd: (ck2.cooldowns || ck.cooldowns || {}).storm_extreme, now: T.L.time }; });
  ok(end.end?.result === 'won' && end.end.id === 'storm_extreme', 'storm: bigevent:end result=won emitted', JSON.stringify(end.end));
  ok(end.forced === false && end.auto === true, 'storm: weather released (auto cycle back, previous weather restored)', end.key);
  ok(end.cd > end.now && end.assist, 'storm: cooldown persisted in the save + bigevent:assist hook emitted', `cd=${Math.round(end.cd)} now=${Math.round(end.now)}`);
  // partial + lost
  const pl = await E(() => {
    const { L } = T, out = {};
    for (const mode of ['partial', 'lost']) {
      T.clear(); T.tp(0, 120, 0); L.save.data.cooldowns = {}; T.bevents.length = 0;
      const ev = L.forceLarge('storm_extreme'); T.step(26); T.step(14);
      const subs = ev.ent.subs.slice(); const keep = mode === 'partial' ? Math.ceil(ev.data.n / 2) : 0;
      subs.forEach((s, i) => { if (i < keep) L.complete(s, 'test'); else L.fail(s, 'test'); });
      T.step(3);
      out[mode] = { n: ev.data.n, state: ev.state, result: ev.data.result, end: T.bevents.filter((x) => x.k === 'bigevent:end').pop()?.result, forced: T.G.env.weatherForced };
      T.step(10);
    }
    return out;
  });
  ok(pl.partial.state === 'completed' && pl.partial.end === 'partial' && !pl.partial.forced, 'storm: half resolved -> partial', JSON.stringify(pl.partial));
  ok(pl.lost.state === 'failed' && pl.lost.end === 'lost' && !pl.lost.forced, 'storm: nothing resolved -> lost', JSON.stringify(pl.lost));
  const after = await E(() => { T.clear(); T.step(2); return T.counts(); });
  ok(after.mine === 0 && after.enemies <= base.enemies, 'storm: dispose leaves none of its meshes in the scene and no live enemies', JSON.stringify({ base, after }));
}

if (want('blackout')) {
  phase = 'blackout';
  const base = await E(() => { T.G.env.hours = 22.5; T.cycle('blackout'); T.cycle('blackout'); T.tp(0, 120, 0); T.step(1); T.bevents.length = 0; return T.counts(); });
  const a = await E(() => {
    const { L, G } = T; L.save.data.cooldowns = {};
    const ev = L.forceLarge('blackout'); window.__ev = ev; T.step(30);
    const D = ev.data;
    return { discs: T.lm.BLACKOUT_DISCS.value.filter((d) => d.z > 0).length, state: ev.state, stage: D.stage, dark: D.dark, active: T.lm.blackoutActive(), glow: T.glowZero(), st: D.st.map((s) => [s.x, s.z]), startEv: T.bevents.some((e) => e.k === 'bigevent:start' && e.id === 'blackout'), lights: G.env.hours };
  });
  ok(a.state === 'active' && a.stage === 'live' && a.dark === 3 && a.active && a.startEv, 'blackout: starts, 3 regions dark (light map hook active)', JSON.stringify(a));
  ok(a.discs === 3, 'blackout: facade shader receives 3 blackout discs (windows go dark)', 'discs=' + a.discs);
ok(a.glow > 0, 'blackout: lamp halos switched off inside the dark discs', 'lamps off=' + a.glow);
  const j = await E(() => {
    const { G } = T, ev = window.__ev, s = ev.data.st[0];
    T.tp(s.x + 60, 60, s.z); T.step(1);
    const inside = document.getElementById('hud').classList.contains('vilJam');
    T.tp(s.x + 900, 60, s.z + 900); T.step(1);
    const outside = document.getElementById('hud').classList.contains('vilJam');
    return { inside, outside };
  });
  ok(j.inside && !j.outside, 'blackout: HUD jammed only inside the dark areas', JSON.stringify(j));
  // screenshot: dark vs lit neighbour
  await E(() => { const ev = window.__ev, s = ev.data.st[0]; T.tp(s.x + 90, 130, s.z + 330); T.look(s.x, 40, s.z + 200); T.G.player.pitch = -0.12; T.step(0.3); });
  await shot('blackout_region');
  await E(() => { const ev = window.__ev, s = ev.data.st[0]; T.tp(s.x + 60, 70, s.z + 60); T.look(s.x, 5, s.z); T.step(0.3); });
  await shot('blackout_station');
  // station 0: guards -> hold E
  const r0 = await E(async () => {
    const { G } = T, ev = window.__ev, E_ = ev.ent, s = ev.data.st[0], S = E_.stn[0];
    T.tp(s.x + 25, 30, s.z + 10); T.step(1.5);
    const guards = S.guards.length;
    const earlyHold = (() => { window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); T.tp(s.x + 4, S.group.position.y + 2, s.z); T.step(5); const c = s.cleared; window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' })); return c; })();
    for (const g of S.guards) g.takeDamage(1e5, g.position.clone()); T.step(1.5);
    const clean = s.clean;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); T.tp(s.x + 4, S.group.position.y + 2, s.z); T.step(5); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' }));
    return { guards, earlyHold, clean, cleared: s.cleared, rec: ev.data.rec, dark: ev.data.dark, glow: T.glowZero() };
  });
  ok(r0.guards >= 4 && !r0.earlyHold && r0.clean && r0.cleared && r0.rec === 1 && r0.dark === 2, 'blackout: guarded station - E ignored while guards live, hold E recovers it, area relit', JSON.stringify(r0));
  // station 1: destroy device
  const r1 = await E(() => {
    const ev = window.__ev, s = ev.data.st[1], S = ev.ent.stn[1];
    T.tp(s.x + 25, 30, s.z + 10); T.step(1.5);
    S.dev.takeDamage(1e4, S.dev.position.clone()); const shielded = S.dev.alive;
    for (const g of S.guards) g.takeDamage(1e5, g.position.clone()); T.step(1.5);
    S.dev.takeDamage(1e4, S.dev.position.clone()); T.step(0.5);
    return { shielded, cleared: s.cleared, rec: ev.data.rec, dark: ev.data.dark };
  });
  ok(r1.shielded && r1.cleared && r1.rec === 2 && r1.dark === 1, 'blackout: device is shielded by guards, destroying it recovers the station', JSON.stringify(r1));
  const r2 = await E(() => {
    const ev = window.__ev, s = ev.data.st[2], S = ev.ent.stn[2];
    T.tp(s.x + 25, 30, s.z + 10); T.step(1.5);
    for (const g of S.guards) g.takeDamage(1e5, g.position.clone()); T.step(1.5);
    const inp = T.Input.current, far = (() => { T.tp(s.x + 60, 30, s.z); T.step(0.3); return inp.blocked('KeyE'); })();
    T.tp(s.x + 4, S.group.position.y + 2, s.z); T.step(0.3);
    window.__eClaim = { far, near: inp.blocked('KeyE') };
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); T.tp(s.x + 4, S.group.position.y + 2, s.z); T.step(5); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE' }));
    return { rec: ev.data.rec, stage: ev.data.stage, boss: !!ev.ent.boss, bossLabel: ev.ent.boss?.label, esc: ev.ent.esc.length, dark: ev.data.dark, jam: document.getElementById('hud').classList.contains('vilJam'), hp: ev.ent.boss?.maxHealth };
  });
  ok(r2.rec === 3 && r2.stage === 'node' && r2.boss && r2.esc >= 3, 'blackout: third station -> central node with CORE WARDEN + escorts', JSON.stringify(r2));
  const ec = await E(() => ({ ...window.__eClaim, after: T.Input.current.blocked('KeyE') }));
  ok(ec.near && !ec.far, 'blackout: station claims E (armor ability blocked) only near a ready device', JSON.stringify(ec));
  await E(() => { const ev = window.__ev, b = ev.ent.boss; T.tp(b.position.x + 60, b.position.y + 5, b.position.z + 60); T.look(b.position.x, b.position.y, b.position.z); T.step(0.2); });
  await shot('blackout_node');
  const w = await E(() => {
    const ev = window.__ev, b = ev.ent.boss;
    b.takeDamage(1e5, b.position.clone()); for (const d of ev.ent.esc) if (d.alive) d.takeDamage(1e5, d.position.clone());
    T.step(2); const e = T.bevents.filter((x) => x.k === 'bigevent:end').pop();
    return { state: ev.state, result: ev.data.result, end: e?.result, active: T.lm.blackoutActive(), glow: T.glowZero(), jam: document.getElementById('hud').classList.contains('vilJam'), cd: T.L.save.data.cooldowns.blackout, now: T.L.time };
  });
  ok(w.state === 'completed' && w.end === 'won', 'blackout: warden down -> won, bigevent:end emitted', JSON.stringify(w));
  ok(!w.active && w.glow === 0 && !w.jam, 'blackout: lights (map + halos) and HUD fully restored', JSON.stringify({ active: w.active, glow: w.glow, jam: w.jam }));
  ok(w.cd > w.now, 'blackout: cooldown persisted');
  const fm = await E(() => ({ discs: T.lm.BLACKOUT_DISCS.value.filter((d) => d.z > 0).length, claim: T.Input.current.blocked('KeyE'), row: T.vp.bigRow('blackout'), head: T.news.newsItems(4).map((x) => T.news.fmtHead(x)) }));
  ok(fm.discs === 0 && !fm.claim, 'blackout: facade discs cleared and E released after the event', JSON.stringify({ discs: fm.discs, claim: fm.claim }));
  ok(fm.row.won >= 1 && fm.head.some((h) => /Lights back on/.test(h)), 'bigevent consumer: fame row + original headline for the blackout', JSON.stringify(fm));
  // partial (timer, 2 recovered) and lost (timer, 0 recovered / player down)
  const pl = await E(() => {
    const { L } = T, out = {};
    for (const mode of ['partial', 'lost']) {
      T.clear(); T.tp(0, 120, 0); L.save.data.cooldowns = {}; T.bevents.length = 0;
      const ev = L.forceLarge('blackout'); T.step(30);
      if (mode === 'partial') { ev.def.recover(ev, L.ctx, 0, 'test'); ev.def.recover(ev, L.ctx, 1, 'test'); }
      ev.data.tLive = 719.5; T.step(2);
      out[mode] = { state: ev.state, end: T.bevents.filter((x) => x.k === 'bigevent:end').pop()?.result, active: T.lm.blackoutActive(), glow: T.glowZero() };
      T.step(10);
    }
    return out;
  });
  ok(pl.partial.state === 'completed' && pl.partial.end === 'partial' && !pl.partial.active && pl.partial.glow === 0, 'blackout: timeout with 2 stations -> partial, lights restored', JSON.stringify(pl.partial));
  ok(pl.lost.state === 'failed' && pl.lost.end === 'lost' && !pl.lost.active && pl.lost.glow === 0, 'blackout: timeout with none -> lost, lights restored', JSON.stringify(pl.lost));
  const after = await E(() => { T.clear(); T.step(2); return T.counts(); });
  ok(after.mine === 0 && after.enemies <= base.enemies, 'blackout: dispose leaves none of its meshes in the scene and no live enemies', JSON.stringify({ base, after }));
  await E(() => { T.G.env.hours = 17.2; });
}

if (want('rules')) {
  phase = 'rules';
  const r = await E(() => {
    const { L, G } = T, D = L.largeDir; T.clear(); T.tp(0, 120, 0); L.save.data.cooldowns = {};
    const out = {};
    const ev = L.forceLarge('storm_extreme'); T.step(30);
    out.busy = D.busy();
    D.enabled = true; L.save.data.large.next = 0;
    for (let i = 0; i < 40; i++) { L.save.data.large.next = 0; D.update(); }
    out.larges = L.events.filter((e) => e.scale === 'large').length;
    L.fail(ev, 'test'); T.step(10); D.enabled = false;
    // active villain blocks
    T.clear(); const fake = { type: 'villain', state: 'active', data: { stage: 'live' }, scale: 'small', spawned: false }; L.events.push(fake);
    out.villainBusy = D.busy(); L.events.length = 0;
    // cooldown excludes kinds from the random pool
    L.save.data.cooldowns = { chitauri_strike: 1e9, hulk_battle: 1e9, leviathan: 1e9, storm_extreme: 1e9, blackout: 1e9, giant: 1e9, paramilitary: 1e9 };
    D.enabled = true; L.save.data.large.next = 0; D.update(); out.coolStart = L.events.some((e) => e.scale === 'large');
    D.enabled = false; L.save.data.cooldowns = {};
    // all kinds are reachable from the pool and start through the director
    return out;
  });
  ok(r.busy && r.larges === 1, 'rules: only one large event at a time (director serialises)', JSON.stringify(r));
  ok(r.villainBusy, 'rules: an active villain blocks a large event (busy)');
  ok(!r.coolStart, 'rules: cooldown excludes every kind from the pool');
  const pool = await E(() => {
    const { L } = T, D = L.largeDir, seen = new Set(); D.enabled = true;
    const real = Math.random;
    for (const hr of [12, 22]) {
      T.G.env.hours = hr;
      for (let i = 0; i < 400; i++) { T.clear(); L.save.data.cooldowns = {}; L.save.data.large.last = null; L.save.data.large.next = 0; T.tp(0, 120, 0); D.update(); const e = L.events.find((x) => x.scale === 'large'); if (e) seen.add(hr + ':' + e.type); }
    }
    D.enabled = false; T.clear(); T.G.env.hours = 17.2;
    return [...seen];
  });
  ok(pool.includes('12:storm_extreme') && pool.includes('22:blackout') && !pool.includes('12:blackout'), 'rules: storm in the pool; blackout only at night', pool.join(','));
}

console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);

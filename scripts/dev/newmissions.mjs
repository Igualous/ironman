// New mission families (17/12): accident(pileup) / escort / ambush / intercept / skill / search.
// Per type + variant: spawn, objectives, simulated success path, time failure, cleanup (no leaks), pt-BR text.
//   npx vite --port 5711 &   URL=http://localhost:5711/ node scripts/dev/newmissions.mjs [type...]
import { chromium } from '../../node_modules/playwright/index.mjs';
const URL = process.env.URL || 'http://localhost:5711/';
const only = process.argv.slice(2);
const want = (s) => !only.length || only.includes(s);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };

await page.goto(URL + '?unlockall&quality=min');
await page.evaluate(() => localStorage.removeItem('ironman.living.v1'));
await page.goto(URL + '?unlockall&quality=min');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.evaluate(() => {
  const G = window.__GAME__;
  const T = window.T = {
    G, L: G.living,
    tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
    step(sec, dt = 0.1) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; G.living.update(dt); } },
    clear() { const L = G.living; for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } L.events.splice(0); L.near.length = 0; for (const x of L.dying) x.ev.def.despawn?.(x.ev, L.ctx); L.dying.splice(0); },
    snap(ev) { return ev.objectives.map((o) => `${o.done ? '[x]' : '[ ]'}${o.optional ? '*' : ''}${o.id}${o.progress ? ':' + o.progress : ''}`).join(' '); },
    // force a type, fly next to it and wait until it is engaged
    start(type, params) {
      T.clear(); T.tp(0, 120, 0); T.step(0.5);
      const ev = G.living.force(type, null, params);
      T.tp(ev.pos.x + 30, ev.pos.y + 12, ev.pos.z + 30); T.step(1.6);
      return ev;
    },
    kill(list) { for (const a of list || []) if (a && a.alive && !a.escaped) a.takeDamage(1e5, a.position.clone()); },
    // all hostile things of an event
    hostiles(ev) { const E = ev.ent; return [...(E.foes || []), ...(E.guards || []), ...(E.drones || []), ...(E.chasers || [])]; },
    counts() { return { n: G.scene.children.length, e: G.enemies.list.length, g: G.renderer.info.memory.geometries }; },
  };
  G.living.spawner.next = 1e9; G.living.calls.next = 1e9; G.living.largeDir.enabled = false;
});
const E = (fn, arg) => page.evaluate(fn, arg);

// every scenario returns { pass, info }; a thrown error is a failure
const SC = {
  async pileup(v) {
    const T = window.T, L = T.L;
    const ev = T.start('pileup', { v });
    const D = ev.data, out = { v: D.v, n: D.n, trap: D.trapN, state0: ev.state, obj: ev.objectives.length, spawned: ev.spawned };
    // free the trapped, then carry everyone to the bay
    for (let r = 0; r < D.n * 3 && ev.state === 'active'; r++) {
      let i = D.st.findIndex((q) => q === 'trap');
      if (i < 0) i = D.st.findIndex((q) => q === 'free');
      if (i < 0) break;
      const c = ev.ent.vict[i];
      if (D.st[i] === 'trap') { T.tp(c.position.x + 1, c.position.y + 1, c.position.z + 1); T.step(3.2); out.freed = (out.freed || 0) + (D.st[i] !== 'trap' ? 1 : 0); }
      T.tp(c.position.x + 1, c.position.y + 0.5, c.position.z + 1); T.step(2.6);
      const z = ev.ent.zone; T.tp(z.x, z.y + 2, z.z); T.step(0.6);
    }
    out.saved = D.saved; out.state = ev.state; out.outcome = ev.outcome; out.bay = !!ev.ent.zone?.bay;
    return { pass: ev.state === 'completed' && D.saved === D.n && (out.freed || 0) === D.trapN && out.state0 === 'active', info: out };
  },
  async pileupFail(v) {
    const T = window.T;
    const ev = T.start('pileup', { v });
    ev.data.t = ev.data.limit + 1; T.step(1);
    return { pass: ev.state === 'failed' && ev.outcome === 'too slow', info: { state: ev.state, outcome: ev.outcome } };
  },
  async escortMove(v) {
    const T = window.T, G = T.G;
    const ev = T.start('escort', { v }), D = ev.data;
    const out = { v, dest: Math.round(Math.hypot(D.dest.x - ev.pos.x, D.dest.z - ev.pos.z)), state0: ev.state, obj: T.snap(ev) };
    let t = 0;
    while (ev.state === 'active' && t < 500) {
      const car = ev.ent.car; if (car) T.tp(car.position.x + 10, car.position.y + 14, car.position.z + 10);
      T.kill(T.hostiles(ev));
      T.step(1); t++;
    }
    out.t = t; out.hp = Math.round(D.hp); out.waves = D.wave; out.state = ev.state; out.outcome = ev.outcome;
    return { pass: ev.state === 'completed' && out.state0 === 'active' && D.wave >= 1, info: out };
  },
  async escortFail(v) {
    const T = window.T;
    const ev = T.start('escort', { v }), D = ev.data;
    T.step(1); D.hp = -5; T.step(1);
    const a = { state: ev.state, outcome: ev.outcome };
    const ev2 = T.start('escort', { v });
    ev2.data.t = ev2.data.limit + 5; T.step(1);
    return { pass: a.state === 'failed' && ev2.state === 'failed', info: { hp: a, time: ev2.outcome } };
  },
  async escortStatic(v) {
    const T = window.T;
    const ev = T.start('escort', { v }), D = ev.data;
    const out = { v, state0: ev.state, obj: T.snap(ev) };
    let t = 0;
    while (ev.state === 'active' && t < 400) { T.kill(T.hostiles(ev)); T.step(0.5); t += 0.5; }
    out.t = t; out.waves = D.wave; out.entered = D.entered; out.state = ev.state; out.outcome = ev.outcome;
    return { pass: ev.state === 'completed' && D.wave >= 3 && out.state0 === 'active', info: out };
  },
  async escortOverrun(v) {
    const T = window.T;
    const ev = T.start('escort', { v });
    ev.data.maxEnter = 2;                                          // a lenient hard cap would take minutes of real walking
    let t = 0;
    while (ev.state === 'active' && t < 200) { T.step(1); t++; }
    return { pass: ev.state === 'failed' && ev.outcome === 'overrun', info: { t, state: ev.state, outcome: ev.outcome, entered: ev.data.entered } };
  },
  async ambush(a) {
    const T = window.T;
    const ev = T.start('ambush', a), D = ev.data;
    const out = { site: D.site, g: D.g, n: D.n, foes: ev.ent.foes.length, state0: ev.state, obj: T.snap(ev) };
    if (D.g === 'disable') { for (let i = 0; i < D.gear.length; i++) { const m = ev.ent.gear[i]; T.tp(m.position.x + 2, m.position.y + 2, m.position.z + 2); T.step(3.6); } }
    else { T.step(2); T.kill(ev.ent.foes); T.step(1.5); }
    out.state = ev.state; out.outcome = ev.outcome;
    return { pass: ev.state === 'completed' && out.state0 === 'active' && out.foes <= 7, info: out };
  },
  async ambushFail(a) {
    const T = window.T;
    const ev = T.start('ambush', a);
    let t = 0; while (ev.state === 'active' && t < 90) { T.step(1); t++; }
    return { pass: ev.state === 'failed' && ev.outcome === 'they got away', info: { t, state: ev.state, outcome: ev.outcome, esc: ev.data.escaped } };
  },
  async interceptCripple(v) {
    const T = window.T;
    const ev = T.start('intercept', { v }), D = ev.data;
    const out = { v, state0: ev.state, mode: D.mode, limit: D.limit, wp: !!T.L.map.waypoint, obj: T.snap(ev) };
    T.step(3);
    const car = ev.ent.car; T.tp(car.position.x + 10, car.position.y + 10, car.position.z + 10); T.step(1);
    out.moved = Math.round(Math.hypot(car.position.x - ev.data.drv?.x || 0, 0));
    if (v === 'civil') { for (const c of ev.ent.chasers) c.health = c.maxHealth * 0.1; }
    else car.health = car.maxHealth * 0.3;
    T.step(1.5);
    out.state = ev.state; out.outcome = ev.outcome;
    return { pass: ev.state === 'completed' && out.state0 === 'active' && out.mode === 'run', info: out };
  },
  async interceptBlock() {
    const T = window.T;
    const ev = T.start('intercept', { v: 'stolen' }), drv = ev.ent.drv;
    T.step(4);
    const car = ev.ent.car, f = { x: -Math.sin(drv.h), z: -Math.cos(drv.h) };
    let t = 0;
    while (ev.state === 'active' && t < 12) { T.tp(car.position.x + f.x * 9, car.position.y + 3, car.position.z + f.z * 9); T.step(0.5); t += 0.5; }
    return { pass: ev.state === 'completed' && ev.outcome === 'blocked', info: { t, state: ev.state, outcome: ev.outcome } };
  },
  async interceptFail(v) {
    const T = window.T;
    const ev = T.start('intercept', { v });
    let t = 0;
    while (ev.state === 'active' && t < 400) {
      const car = ev.ent.car; if (car) T.tp(car.position.x + 60, car.position.y + 40, car.position.z + 60);
      if (v === 'civil' && t === 3) ev.data.hp = -1;
      T.step(1); t++;
    }
    return { pass: ev.state === 'failed', info: { t, state: ev.state, outcome: ev.outcome, limit: ev.data.limit } };
  },
  async skill(v) {
    const T = window.T, G = T.G;
    const ev = T.start('skill', { v }), D = ev.data;
    const out = { v: D.v, state0: ev.state, obj: T.snap(ev), cks: D.cks.length };
    if (D.v === 'landing' || D.v === 'summit') {
      const P = D.pad;
      G.player.grounded = false; T.tp(P.x + 14, P.y + 12, P.z); T.step(0.3);
      T.tp(P.x + 40, P.y + 6, P.z);                                // first try: far off the pad (still on the roof area? no -> ignored)
      G.player.grounded = false; T.step(0.2);
      T.tp(P.x + 0.6, P.y + 1.1, P.z + 0.4); G.player.grounded = true; T.step(0.6);
    } else if (D.v === 'lowfly') {
      for (const c of D.cks) { T.tp(c.x, c.y, c.z); T.step(0.3); }
      T.step(0.6);
      out.k = D.k;
    } else if (D.v === 'cargo') {
      const c = ev.ent.crate; T.tp(c.position.x + 1, c.position.y + 1, c.position.z + 1); T.step(2.4);
      out.carried = !!ev.ent.carryP;
      const z = ev.ent.czone; T.tp(z.x, z.y + 3, z.z); T.step(0.8);
    } else if (D.v === 'dash') {
      T.tp(D.dest.x, T.G.world.groundHeight(D.dest.x, D.dest.z) + 6, D.dest.z); T.step(0.8);
    }
    out.state = ev.state; out.outcome = ev.outcome;
    return { pass: ev.state === 'completed' && out.state0 === 'active', info: out };
  },
  async skillFail(v) {
    const T = window.T;
    const ev = T.start('skill', { v });
    if (ev.data.v === 'cargo') { const c = ev.ent.crate; T.tp(c.position.x + 1, c.position.y + 1, c.position.z + 1); T.step(2.4); ev.data.hp = 0; T.step(1); const a = ev.outcome; return { pass: ev.state === 'failed', info: { how: 'cargo', a } }; }
    ev.data.t = ev.data.limit + 2; T.step(1);
    return { pass: ev.state === 'failed' && ev.outcome === 'time ran out', info: { state: ev.state, outcome: ev.outcome } };
  },
  async search(v) {
    const T = window.T;
    const ev = T.start('search', { v }), D = ev.data;
    const out = { v, total: D.total, state0: ev.state, r0: ev.ent.cr, obj: T.snap(ev) };
    for (let i = 0; i < D.total; i++) {
      const c = D.clues[i], y = T.G.world.groundHeight(c.x, c.z);
      T.tp(c.x + 1, y + 3, c.z + 1); T.step(2.4);
      if (i === 0) { out.r1 = ev.ent.tr; out.shrunk = ev.ent.tr < 280; }
    }
    out.revealed = D.revealed; out.k = D.k; out.rEnd = Math.round(ev.ent.tr);
    const E = ev.ent;
    if (v === 'vehicle' || v === 'hideout') { T.tp(D.tgt.x + 20, ev.pos.y + 10, D.tgt.z + 20); T.step(1); out.guards = E.guards.length; T.kill(E.guards); T.step(1.5); }
    else if (v === 'loot') { out.guards = E.guards.length; for (let i = 0; i < D.crates; i++) { const c = E.crates[i]; T.tp(c.position.x + 1, c.position.y + 1, c.position.z + 1); T.step(2.4); } }
    else { T.tp(D.tgt.x + 20, ev.pos.y + 10, D.tgt.z + 20); T.step(1); out.guards = E.guards.length; T.kill(E.guards); T.step(1);
      const c = E.vic; T.tp(c.position.x + 1, c.position.y + 0.5, c.position.z + 1); T.step(2.6); const z = E.zone; T.tp(z.x, z.y + 2, z.z); T.step(0.6); }
    out.state = ev.state; out.outcome = ev.outcome;
    return { pass: ev.state === 'completed' && out.revealed && out.shrunk && out.state0 === 'active', info: out };
  },
  async searchFail(v) {
    const T = window.T;
    const ev = T.start('search', { v });
    ev.data.t = ev.data.limit + 1; T.step(1);
    return { pass: ev.state === 'failed', info: { state: ev.state, outcome: ev.outcome } };
  },
  // spawn -> despawn cycles must leave the scene / enemy list / geometry counts where they were
  async leak([type, params]) {
    const T = window.T;
    const cyc = () => { const ev = T.start(type, params); T.step(2); if (type === 'skill' || type === 'search') T.step(1); T.clear(); T.step(0.4); };
    cyc(); T.step(2);
    const a = T.counts();
    for (let i = 0; i < 3; i++) cyc();
    T.step(1.5);
    const b = T.counts();
    return { pass: b.n - a.n <= 2 && b.e - a.e <= 0 && b.g - a.g <= 6, info: { dn: b.n - a.n, de: b.e - a.e, dg: b.g - a.g } };
  },
};
const run = async (name, fn, arg) => {
  try {
    const r = await page.evaluate(`({ ${SC[fn].toString()} }).${fn}(${JSON.stringify(arg) ?? 'undefined'})`);
    ok(r.pass, name, JSON.stringify(r.info));
  } catch (e) { ok(false, name + ' crashed', e.message.slice(0, 300)); }
};

const T_ACC = ['pileup', 'driver'], ESC_M = ['ambulance', 'convoy'], ESC_S = ['shop', 'facility'];
if (want('accident')) {
  for (const v of T_ACC) { await run(`accident ${v}: spawn + free + carry to bay`, 'pileup', v); await run(`accident ${v}: time failure`, 'pileupFail', v); }
  await run('accident pileup: no leaks', 'leak', ['pileup', { v: 'pileup' }]);
}
if (want('escort')) {
  for (const v of ESC_M) { await run(`escort ${v}: drive to destination under ambush`, 'escortMove', v); await run(`escort ${v}: failure (destroyed / too slow)`, 'escortFail', v); }
  for (const v of ESC_S) { await run(`escort ${v}: hold three waves`, 'escortStatic', v); await run(`escort ${v}: overrun failure`, 'escortOverrun', v); }
  await run('escort ambulance: no leaks', 'leak', ['escort', { v: 'ambulance' }]);
  await run('escort shop: no leaks', 'leak', ['escort', { v: 'shop' }]);
}
if (want('ambush')) {
  for (const site of ['parking', 'warehouse', 'industrial', 'avenue']) for (const g of ['clear', 'escape', 'disable']) {
    if ((site === 'warehouse' || site === 'avenue') && g !== 'clear' && site !== 'avenue') continue;
    await run(`ambush ${site}/${g}: success path`, 'ambush', { site, g });
  }
  await run('ambush escape: failure when they get away', 'ambushFail', { site: 'parking', g: 'escape' });
  await run('ambush: no leaks', 'leak', ['ambush', { site: 'parking', g: 'disable' }]);
}
if (want('intercept')) {
  for (const v of ['stolen', 'fleeing', 'civil']) { await run(`intercept ${v}: cripple/disable`, 'interceptCripple', v); await run(`intercept ${v}: failure`, 'interceptFail', v); }
  await run('intercept stolen: block the road', 'interceptBlock');
  await run('intercept civil: no leaks', 'leak', ['intercept', { v: 'civil' }]);
}
if (want('skill')) {
  for (const v of ['landing', 'summit', 'lowfly', 'cargo', 'dash']) { await run(`skill ${v}: success`, 'skill', v); await run(`skill ${v}: failure`, 'skillFail', v); }
  await run('skill lowfly: no leaks', 'leak', ['skill', { v: 'lowfly' }]);
}
if (want('search')) {
  for (const v of ['vehicle', 'hideout', 'loot', 'missing']) { await run(`search ${v}: clues shrink circle, reveal, finish`, 'search', v); await run(`search ${v}: trail goes cold`, 'searchFail', v); }
  await run('search missing: no leaks', 'leak', ['search', { v: 'missing' }]);
}
if (want('limits')) {
  const r = await E(async () => {
    const rp = await import('/src/world/events/ringpath.js');
    const out = { maxRings: rp.MAX_RINGS };
    const T = window.T; let worst = 0;
    for (let i = 0; i < 12; i++) { const ev = T.start('skill', { v: 'lowfly' }); worst = Math.max(worst, ev.data.cks.length); out.maxY = Math.max(out.maxY || 0, ...ev.data.cks.map((c) => c.y - T.G.world.groundHeight(c.x, c.z))); }
    out.worst = worst; T.clear();
    return out;
  });
  ok(r.worst <= 12 && r.worst <= r.maxRings && r.maxY < 25, 'skill lowfly: <= 12 checkpoints, all below 25 m', JSON.stringify(r));
}
if (want('i18n')) {
  const r = await E(async () => {
    const i18n = await import('/src/i18n/index.js'); i18n.setLang('pt');
    const T = window.T; T.clear(); window.__i18nMiss?.clear();
    const list = [['pileup', { v: 'pileup' }], ['pileup', { v: 'driver' }], ['escort', { v: 'ambulance' }], ['escort', { v: 'shop' }], ['ambush', { site: 'parking', g: 'escape' }], ['ambush', { site: 'avenue', g: 'disable' }], ['intercept', { v: 'stolen' }], ['intercept', { v: 'civil' }], ['skill', { v: 'landing' }], ['skill', { v: 'lowfly' }], ['skill', { v: 'cargo' }], ['skill', { v: 'dash' }], ['search', { v: 'vehicle' }], ['search', { v: 'missing' }]];
    const out = [];
    for (const [t, p] of list) {
      const ev = T.start(t, p); T.L.save.data.tracked = ev.id;
      for (let i = 0; i < 8; i++) { T.step(0.5); await new Promise((r) => setTimeout(r, 50)); }
      out.push(document.getElementById('evTracker')?.innerText.replace(/\n/g, ' | ').slice(0, 160));
    }
    T.clear();
    const miss = [...(window.__i18nMiss || [])].filter((s) => /[A-Za-z]{4,}/.test(s));
    i18n.setLang('en');
    return { out, miss };
  });
  const bad = r.miss.filter((s) => !/ m [NSEW]+ ·/.test(s) && !/^> /.test(s) && !/JARVIS|Press L when|VÍBORAS|SINDICATO|SIGNAL/.test(s));   // unrelated HUD texts
  console.log('  tracker (pt):\n   ' + r.out.join('\n   '));
  ok(bad.length === 0, 'pt-BR: no untranslated texts for the new missions', JSON.stringify(bad.slice(0, 30)));
}
console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
ok(errs.length === 0, 'zero page errors');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);

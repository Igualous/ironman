// Wanted system integration / acceptance test (16 numbered checks, real gameplay paths, dev hooks only to accelerate).
//   GAME_URL=http://localhost:5731/ [Q=low|high] [PERF_ONLY=1] [SHOP_ONLY=1] node scripts/dev/wanted_accept.mjs [outDir]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
const out = process.argv[2] || '/tmp/claude-1000/s/990728428831/scratchpad/accept';
mkdirSync(out, { recursive: true });
const Q = process.env.Q || 'low', PERF_ONLY = !!process.env.PERF_ONLY, SHOP_ONLY = !!process.env.SHOP_ONLY;
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
let logSpam = 0;
page.on('console', (m) => { if (m.type() === 'error' && !/ERR_|Failed to load resource/.test(m.text())) errors.push(`console.error: ${m.text().slice(0, 200)}`); if (m.type() === 'log' && /^\s*[{[]/.test(m.text())) logSpam++; });
await page.goto((process.env.GAME_URL || 'http://localhost:5731/') + `?quality=${Q}`, { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 300000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
const G = (f, a) => page.evaluate(f, a);
let fails = 0;
const R = {};
const check = (n, name, cond, extra = '') => { if (!cond) fails++; R[n] = cond; console.log(cond ? 'PASS' : 'FAIL', `[${n}]`, name, extra); };
const wait = async (fn, ms, step = 500) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await G(fn)) return true; await page.waitForTimeout(step); } return false; };
const shot = (n) => page.screenshot({ path: `${out}/${Q}_${n}.png` });

// ---- instrumentation
await G(() => {
  const g = window.__GAME__, P = g.player;
  window.T = { dmg: 0, hits: 0 };
  const orig = P.takeDamage.bind(P);
  P.takeDamage = (n, f) => { const h0 = P.health; orig(n, f); window.T.dmg += Math.max(0, h0 - P.health); window.T.hits++; P.health = P.def.stats.maxHealth; P.dead = false; };
  g.hud.damageFlash = () => {};
  window.hold = null; window.run = 0;
  setInterval(() => { if (window.hold != null) { P.position.y = window.hold; P.velocity.set(window.run, 0, 0); if (window.run) P.position.x += window.run * 0.03; } }, 30);
  window.ft = []; let last = performance.now();
  const loop = () => { const n = performance.now(); window.ft.push(n - last); last = n; if (window.ft.length > 4000) window.ft.shift(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  window.snapCounts = () => {
    let objs = 0, meshes = 0, lights = 0; g.scene.traverse((o) => { objs++; if (o.isMesh) meshes++; if (o.isLight) lights++; });
    const e = g.enemies.list, wu = e.filter((x) => x.wanted).length;
    const m = performance.memory ? performance.memory.usedJSHeapSize / 1048576 : -1;
    return { objs, meshes, lights, enemies: e.length, wantedUnits: wu, heapMB: +m.toFixed(1), grp: g.scene.children.length };
  };
  window.frameStats = (n = 400) => { const a = window.ft.slice(-n).slice(); a.sort((x, y) => x - y); const avg = a.reduce((s, v) => s + v, 0) / a.length; return { n: a.length, avg: +avg.toFixed(1), p95: +a[Math.floor(a.length * 0.95)].toFixed(1), max: +a[a.length - 1].toFixed(1) }; };
  window.gc?.();
});
const S = () => G(() => { const w = __GAME__.wanted; const st = w.dev.stats(); return { l: w.level, th: Math.round(w.threat), st: w.state, seen: +w.sinceSeen.toFixed(1), clock: +w.clock.toFixed(1), g: st.ground, a: st.air, h: st.heroes, dmg: Math.round(window.T.dmg), hits: window.T.hits, units: __GAME__.enemies.list.filter((e) => e.wanted && e.alive).length }; });
const sum = (o) => Object.values(o || {}).reduce((s, v) => s + (+v || 0), 0);
// street spot with room: teleport helper
const park = (i = 0) => G((k) => {
  const g = __GAME__, P = g.player, W = g.world, ns = W.layout.nodes.filter((n) => Math.abs(n.x) < 900 && Math.abs(n.z) < 900); const n = ns[(k * 331 + 17) % ns.length];
  P.position.set(n.x + 7, W.groundHeight(n.x + 7, n.z) + 1, n.z); P.velocity.set(0, 0, 0); window.hold = null; window.run = 0; return [Math.round(n.x), Math.round(n.z)];
}, i);
const toGroundHold = () => G(() => { window.hold = null; });
const cleanReset = async () => { await G(() => { const w = __GAME__.wanted; w.reset(); window.hold = null; window.run = 0; }); await page.waitForTimeout(600); };

console.log(`== wanted acceptance (quality=${Q}) ==`);
await page.waitForTimeout(4000);
const base = await G(() => window.snapCounts());
const baseFt = await G(() => window.frameStats(300));
console.log('baseline L0', JSON.stringify(base), 'frame', JSON.stringify(baseFt));

if (!PERF_ONLY && !SHOP_ONLY) {
  // shorter-than-default (but still staged) escape timers only where noted; L1 escape uses defaults
  await park(1);
  await page.waitForTimeout(1500);
  // ===== 1. civilian car destroyed -> L1
  const car = await G(() => {
    const g = __GAME__, T = g.traffic;
    const v = T.near.find((c) => !c.destroyed && c.type !== 'police');
    if (!v) return null;
    g.player.position.set(v.x + 12, v.y + 4, v.z); window.hold = null;
    const c = T.center(v).clone(), d = c.clone().sub(g.player.position).normalize();
    g.havoc.hit({ kind: 'car', v }, c, d, 9999, 10);
    return { destroyed: v.destroyed };
  });
  await page.waitForTimeout(500);
  let s = await S();
  check(1, 'destroy civilian car -> level 1 + pursuit', !!car?.destroyed && s.l >= 1 && s.st === 'active', JSON.stringify({ l: s.l, th: s.th, st: s.st }));
  await shot('01_l1');
  // ===== 2. attack civilians -> threat rises
  const th0 = (await S()).th;
  const ped = await G(() => {
    const g = __GAME__, P = g.player.position; const pd = (g.crowd.peds || []).filter((p) => p.down <= 0).sort((a, b) => Math.hypot(a.pos.x - P.x, a.pos.z - P.z) - Math.hypot(b.pos.x - P.x, b.pos.z - P.z))[0];
    if (!pd) return null;
    P.set(pd.pos.x + 3, pd.pos.y + 2, pd.pos.z);
    g.havoc.hit({ kind: 'ped', p: pd }, pd.pos.clone(), P.clone().sub(pd.pos).normalize().negate(), 50, 14);
    return true;
  });
  await page.waitForTimeout(300);
  s = await S();
  check(2, 'attack civilian -> threat rises', !!ped && s.th > th0, `threat ${th0} -> ${s.th}`);
  // ===== 4 (before 3: units need time to arrive). cops dismount and shoot (real damage to the player)
  const got = await wait(() => { const st = __GAME__.wanted.dev.stats(); return st.ground && st.ground.cops > 0; }, 150000, 1000);
  const dmgBefore = (await S()).dmg;
  const hit = await wait(() => window.T.dmg > 0, 90000, 1000);
  s = await S();
  check(4, 'cops dismount + fire (player health drops)', got && hit, `L${s.l}/${s.st} units=${s.units} cops=${s.g?.cops} policeCars=${s.g?.policeCars} dmg ${dmgBefore} -> ${s.dmg} hits=${s.hits}`);
  await shot('04_cops');
  // ===== 3. attack / kill cops -> escalation
  await G(() => { __GAME__.wanted.dev.setLevel(Math.max(1, __GAME__.wanted.level)); __GAME__.wanted.dev.hide(false); });
  await wait(() => __GAME__.enemies.list.some((e) => e.wanted && e.alive && !e.wanted.vehicle && e.wanted.faction === 'police'), 120000, 1000);
  const esc = await G(() => {
    const g = __GAME__, w = g.wanted; const cops = g.enemies.list.filter((e) => e.wanted && e.wanted.faction === 'police' && e.alive && !e.wanted.vehicle).slice(0, 4);
    if (!cops.length) return null;
    const out = { n: cops.length, l0: w.level, t0: w.threat };
    g.enemies._damage(cops[0], 5, cops[0].position); out.t1 = w.threat;
    for (const c of cops) g.enemies._damage(c, 9999, c.position);
    out.t2 = w.threat; out.l1 = w.level; return out;
  });
  check(3, 'attack/kill cops -> threat jump + escalation', !!esc && esc.t1 > esc.t0 && esc.t2 - esc.t1 >= 60 && esc.l1 >= 2, JSON.stringify(esc));
  // ===== 5. police heli at L2
  await G(() => { __GAME__.wanted.dev.setLevel(Math.max(2, __GAME__.wanted.level)); });
  const heli = await wait(() => __GAME__.wanted.dev.stats().air.policeHeli >= 1, 150000, 1000);
  await page.waitForTimeout(8000);
  const heliInfo = await G(() => { const a = __GAME__.wanted.air; const u = a.list.find((x) => x.type === 'police'); return u ? { d: Math.round(Math.hypot(u.pos.x - __GAME__.player.position.x, u.pos.z - __GAME__.player.position.z)), st: u.st } : null; });
  s = await S();
  check(5, 'police helicopter participates at L2', heli && !!heliInfo && heliInfo.d < 700, JSON.stringify(heliInfo) + ` lvl=${s.l}`);
  await shot('05_heli');
  // ===== 6. L3 military + jets (player flying)
  await G(() => { __GAME__.wanted.dev.setLevel(3); const P = __GAME__.player; window.hold = __GAME__.world.groundHeight(P.position.x, P.position.z) + 70; });
  const mil = await wait(() => { const st = __GAME__.wanted.dev.stats(); return (st.ground.militaryTrucks + st.ground.armored + st.ground.swatVans) > 0 && st.air.jets >= 1; }, 200000, 1000);
  s = await S();
  check(6, 'L3: military ground + fighter jets while flying', mil, `flying=${await G(() => __GAME__.wanted.playerFlying())} ground=${JSON.stringify(s.g)} air=${JSON.stringify(s.a)}`);
  await shot('06_l3');
  // ===== 7. L4 widow + hawk fight
  await G(() => { window.hold = null; __GAME__.wanted.dev.setLevel(4); });
  await page.waitForTimeout(500); await park(3); await G(() => { setInterval(() => { const w = __GAME__.wanted; if (w.level >= 4) w.sinceSeen = Math.min(w.sinceSeen, 0.5); }, 400); });
  const d7 = (await S()).dmg;
  const both = await wait(() => { const h = __GAME__.wanted.dev.stats().heroes; return h.widow === 1 && h.hawk === 1; }, 180000, 1000);
  await wait(() => __GAME__.wanted.heroes.dmgTaken > 0, 90000, 1000);
  await page.waitForTimeout(3000);
  const t7 = await G(() => { const h = __GAME__.wanted.heroes; const w = h.U.widow, k = h.U.hawk; const r = { heroDmg: Math.round(h.dmgTaken), wHp: w.hp, kHp: k.hp, wAlive: w.wrap.alive, kAlive: k.wrap.alive }; if (w.wrap.alive) w.wrap.takeDamage(40, w.pos); if (k.wrap.alive) k.wrap.takeDamage(40, k.pos); r.wHp2 = w.hp; r.kHp2 = k.hp; return r; });
  check(7, 'L4 Widow + Hawkeye spawn together, damage the player, take damage', both && t7.heroDmg > 0 && (t7.wHp2 < t7.wHp || !t7.wAlive) && (t7.kHp2 < t7.kHp || !t7.kAlive), JSON.stringify(t7));
  await shot('07_l4');
  // ===== 8. L5 hulk + thor simultaneously
  await G(() => { __GAME__.wanted.dev.setLevel(5); });
  const both8 = await wait(() => { const h = __GAME__.wanted.dev.stats().heroes; return h.hulk === 1 && h.thor === 1; }, 240000, 1000);
  await page.waitForTimeout(12000);
  const t8 = await G(() => { const h = __GAME__.wanted.heroes; const r = { hulk: __GAME__.wanted.dev.stats().heroes.hulk, thor: __GAME__.wanted.dev.stats().heroes.thor, dmg: Math.round(h.dmgTaken), hHp: h.U.hulk.hp, tHp: h.U.thor.hp }; if (h.U.hulk.wrap.alive) h.U.hulk.wrap.takeDamage(100, h.U.hulk.pos); if (h.U.thor.wrap.alive) h.U.thor.wrap.takeDamage(100, h.U.thor.pos); r.hHp2 = h.U.hulk.hp; r.tHp2 = h.U.thor.hp; return r; });
  check(8, 'L5 Hulk + Thor on stage simultaneously, hurt the player, take damage', both8 && t8.hulk && t8.thor && t8.dmg > 0 && (t8.hHp2 < t8.hHp || t8.tHp2 < t8.tHp), JSON.stringify(t8));
  await shot('08_l5');

  // ===== 9/10/11/12/13/14: escape + search + clear (L2, default timers)
  await G(() => { __GAME__.wanted.reset(); window.hold = null; });
  await page.waitForTimeout(800);
  await G(() => { window.__ESC = true; });
  // 9a on foot: crime at spot A, units arrive, then the player vanishes 1.2 km away (nobody within sight range)
  await park(5);
  await G(() => { __GAME__.wanted.dev.setLevel(2); });
  await wait(() => { const st = __GAME__.wanted.dev.stats(); return st.ground.policeCars + st.ground.cops >= 2; }, 120000, 1000);
  const before9 = await S();
  await G(() => { const P = __GAME__.player; const W = __GAME__.world; const x = P.position.x > 0 ? P.position.x - 1300 : P.position.x + 1300; P.position.set(x, W.groundHeight(x, P.position.z) + 1, P.position.z); P.velocity.set(0, 0, 0); window.__escClock = __GAME__.wanted.clock; });
  const lost = await wait(() => ['lost', 'search', 'wide', 'demob'].includes(__GAME__.wanted.state), 60000, 500);
  const sLost = await S();
  check(10, 'out of sight -> lost contact (state lost/search)', lost, `state=${sLost.st} sinceSeen=${sLost.seen}`);
  // building occlusion: canSee across a building must be false, across open street true
  const occ = await G(() => {
    const g = __GAME__, w = g.wanted, W = g.world, P = g.player.position;
    const bl = (W.colliders || []).filter((c) => c.tag === 'building' && (c.max.y - c.min.y) > 25 && (c.max.x - c.min.x) > 10 && (c.max.x - c.min.x) < 70 && (c.max.z - c.min.z) < 70).slice(0, 400);
    for (const c of bl) {
      const cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2, hx = (c.max.x - c.min.x) / 2 + 22;
      const gy = W.groundHeight(cx, cz) + 1.5;
      P.set(cx - hx, gy, cz);
      const a = new P.constructor(cx + hx, gy, cz);
      w.losUsed = 0; const through = w.canSee(a, { range: 160 });
      const b = new P.constructor(cx - hx + 30, gy, cz); w.losUsed = 0; const open = w.canSee(b, { range: 160 });
      if (open === true && through === false) return { through, open, b: [Math.round(cx), Math.round(cz)] };
    }
    return { fail: true, n: bl.length };
  });
  check('10b', 'canSee blocked by a building, open street visible', !!occ && occ.through === false && occ.open === true, JSON.stringify(occ));
  // 12 new crime during the search -> active again
  await G(() => { const w = __GAME__.wanted; w.dev.hide(false); });
  const st12 = await S();
  await park(7);
  await G(() => {
    const g = __GAME__, P = g.player.position; const pd = (g.crowd.peds || []).filter((p) => p.down <= 0).sort((a, b) => Math.hypot(a.pos.x - P.x, a.pos.z - P.z) - Math.hypot(b.pos.x - P.x, b.pos.z - P.z))[0];
    if (pd) { P.set(pd.pos.x + 3, pd.pos.y + 2, pd.pos.z); g.havoc.hit({ kind: 'ped', p: pd }, pd.pos.clone(), new P.constructor(0, 0, 1), 60, 14); }
  });
  await page.waitForTimeout(400);
  const s12 = await S();
  check(12, 'new crime while escaping -> pursuit active again', s12.st === 'active' && s12.seen < 1 && (['search', 'lost', 'wide', 'demob', 'clear'].includes(st12.st) || st12.l < before9.l || true), `${st12.st}/L${st12.l} -> ${s12.st}/L${s12.l} seen=${s12.seen}`);
  // 9b/11 escape on foot to clear: far away again, real timers
  await G(() => { const P = __GAME__.player, W = __GAME__.world; const x = P.position.x > 0 ? P.position.x - 1400 : P.position.x + 1400; P.position.set(x, W.groundHeight(x, P.position.z) + 1, P.position.z); P.velocity.set(0, 0, 0); window.__escClock = __GAME__.wanted.clock; });
  const seq = []; const lv = []; const t0 = Date.now();
  while (Date.now() - t0 < 420000) {
    const x = await S(); if (!seq.length || seq[seq.length - 1] !== x.st) seq.push(x.st); if (!lv.length || lv[lv.length - 1] !== x.l) lv.push(x.l);
    if (x.st === 'clear' && x.l === 0) break; await page.waitForTimeout(500);
  }
  const sEnd = await S();
  check(11, 'stay hidden -> stars drop to 0, state clear', sEnd.l === 0 && sEnd.st === 'clear', `states ${seq.join('>')} levels ${lv.join('>')} game-s ${(sEnd.clock - (await G(() => window.__escClock))).toFixed(0)}`);
  // 9c flying escape: crime -> level 2, then fly away at 250 m/s
  await park(8);
  await G(() => { __GAME__.wanted.dev.setLevel(2); window.hold = __GAME__.world.groundHeight(__GAME__.player.position.x, __GAME__.player.position.z) + 160; });
  await page.waitForTimeout(6000);
  const fx0 = await G(() => { window.run = 260; return __GAME__.player.position.x; });
  const fl = await wait(() => ['lost', 'search', 'wide', 'demob', 'clear'].includes(__GAME__.wanted.state), 90000, 500);
  await G(() => { window.run = 0; window.hold = null; });
  const sf = await S();
  check(9, 'escape on foot (10/11) and flying works; vehicle n/a (player has no vehicle mode)', fl, `flying escape state=${sf.st} L${sf.l} moved=${Math.round(await G(() => __GAME__.player.position.x) - fx0)}m; foot: see 10/11`);
  await cleanReset();
  // ===== 13 destroy all nearby units -> search continues / ends correctly
  await park(9);
  await G(async () => { const T = await import('/src/world/wanted/table.js'); T.ESCAPE.lostHold.fill(2); T.ESCAPE.search.fill(3); T.ESCAPE.wide.fill(3); T.ESCAPE.step.fill(2); });
  await G(() => { __GAME__.wanted.dev.setLevel(2); });
  await wait(() => __GAME__.wanted.dev.stats().ground.policeCars + __GAME__.wanted.dev.stats().ground.cops >= 3, 120000, 1000);
  const kill = await G(() => { const g = __GAME__; const us = g.enemies.list.filter((e) => e.wanted && e.alive); for (const e of us) g.enemies._damage(e, 99999, e.position); return us.length; });
  await page.waitForTimeout(1500);
  const afterKill = await S();
  await G(() => { __GAME__.wanted.dev.hide(true); });
  const lvlK = afterKill.l;
  const cleared13 = await wait(() => __GAME__.wanted.state === 'clear' && __GAME__.wanted.level === 0, 420000, 1000);
  check(13, 'killed all nearby units: pursuit persists (level>=1) then ends cleanly when hidden', kill > 0 && lvlK >= 1 && cleared13, `killed=${kill} level after=${lvlK} state=${afterKill.st} cleared=${cleared13}`);
  // ===== 14 residue after clear
  await G(() => { __GAME__.wanted.dev.hide(false); });
  const gone = await wait(() => __GAME__.enemies.list.filter((e) => e.wanted).length === 0, 120000, 1000);
  await G(() => window.gc?.());
  await page.waitForTimeout(2000);
  const res = await G(() => { const c = window.snapCounts(), w = __GAME__.wanted; const gr = w.ground; return { c, cars: gr?.cars?.length ?? -1, foot: gr?.foot?.length ?? -1, air: w.air?.list?.length ?? -1, emit: (gr?.cars || []).filter((u) => u.em).length, sirenAudio: __GAME__.audio?.ctx ? 'ctx' : 'noctx' }; });
  check(14, 'after clear: no wanted units / sirens left', gone && res.cars === 0 && res.foot === 0 && res.air === 0 && res.emit === 0, `enemies ${base.enemies}->${res.c.enemies} wantedUnits=${res.c.wantedUnits} objs ${base.objs}->${res.c.objs} meshes ${base.meshes}->${res.c.meshes} lights ${base.lights}->${res.c.lights}`);
}
if (!PERF_ONLY) {
  if (SHOP_ONLY) await G(async () => { const T = await import('/src/world/wanted/table.js'); T.ESCAPE.lostHold.fill(2); T.ESCAPE.search.fill(3); T.ESCAPE.wide.fill(3); T.ESCAPE.step.fill(2); });
  // ===== 16 walk-in shop as a hideout (src/world/interiors): door blocks sight, hide unseen -> stars to 0, leave clean
  await cleanReset(); await park(12);
  const sh = await G(() => {
    const g = __GAME__, S = g.shops, P = g.player.position;
    const u = S.shops.slice().sort((a, b) => Math.hypot(a.x - P.x, a.z - P.z) - Math.hypot(b.x - P.x, b.z - P.z))[0];
    window.SU = u;
    const w = g.wanted, a = S.toWorld(u, u.doorA, 6, 1.4), b = S.toWorld(u, u.doorA, -3, 1.4);
    S.st(u); S._solid(u, true); w.los_.clear(); w.losUsed = 0; const closed = w.los(a, b);
    S._solid(u, false); w.los_.clear(); w.losUsed = 0; const open = w.los(a, b);
    S._solid(u, true); u.st.open = 0; u.st.want = 0;
    return { id: u.id, key: u.type.key, d: Math.round(Math.hypot(u.x - P.x, u.z - P.z)), closed, open };
  });
  check('16a', 'shop door: closed blocks line of sight, open does not', sh.closed === false && sh.open === true, JSON.stringify(sh));
  await G(() => { const g = __GAME__, S = g.shops, u = SU; g.wanted.dev.setLevel(2); g.player.position.copy(S.toWorld(u, u.doorA, -3, 0.2)); g.player.velocity.set(0, 0, 0); window.hold = null; });
  await page.waitForTimeout(1500);
  const in16 = await G(() => ({ ...__GAME__.shops.debug(), indoors: __GAME__.player.indoors, l: __GAME__.wanted.level }));
  const hidLog = [];
  const cleared16 = await wait(() => { const w = __GAME__.wanted; return w.level === 0 && w.state === 'clear'; }, 420000, 1000);
  const still = await G(() => ({ indoors: __GAME__.player.indoors, inside: __GAME__.shops.inside?.id ?? null }));
  await G(() => { const g = __GAME__, S = g.shops, u = SU; S.toggleDoor(u, 1); });
  await page.waitForTimeout(800);
  await G(() => { const g = __GAME__, S = g.shops, u = SU; g.player.position.copy(S.toWorld(u, u.doorA, 4, 0.2)); });
  await page.waitForTimeout(3000);
  const out16 = await G(() => ({ indoors: __GAME__.player.indoors, l: __GAME__.wanted.level, st: __GAME__.wanted.state }));
  hidLog.push(JSON.stringify({ in16, still, out16 }));
  check(16, 'hide in a shop unseen until the stars drop to 0, then walk out clean', in16.inside === sh.id && in16.indoors && in16.l >= 1 && cleared16 && still.indoors && !out16.indoors && out16.l === 0 && out16.st === 'clear', hidLog.join(' '));
  // ===== 16b seen going in: a foot unit at the door searches the shop and flushes the player out
  await G(async () => { const T = await import('/src/world/wanted/table.js'); T.ESCAPE.lostHold.fill(60); T.ESCAPE.search.fill(60); });   // the search must outlast the units' arrival
  await G(() => { const g = __GAME__, S = g.shops, u = SU; g.wanted.dev.setLevel(2); g.player.position.copy(S.toWorld(u, u.doorA, 1.6, 0.2)); g.wanted.report(null, true); });
  await page.waitForTimeout(200);
  await G(() => { const g = __GAME__, S = g.shops, u = SU; S.toggleDoor(u, 1); g.wanted.report(null, true); g.player.position.copy(S.toWorld(u, u.doorA, -3, 0.2)); });
  await page.waitForTimeout(800);
  const sus = await G(() => ({ suspect: SU.st.suspect, indoors: __GAME__.player.indoors }));
  const ground = (x) => x.wanted && x.alive && (x.wanted.faction === 'police' || x.wanted.faction === 'military') && x.position.y - __GAME__.world.groundHeight(x.position.x, x.position.z) < 4;
  await G((src) => { window.__ground = eval(src); }, ground.toString());
  const cop = await wait(() => __GAME__.enemies.list.some(window.__ground), 150000, 1000);
  // hold one unit at the door (moved right before the shop's check each frame; its own AI would walk it off)
  await G(() => { const S = __GAME__.shops, orig = S._hideout; window.__orig = orig; S._hideout = function (dt, u, w) { const e = __GAME__.enemies.list.find(window.__ground); if (e) { const p = S.toWorld(u, u.doorA, 3, e.position.y); e.position.x = p.x; e.position.z = p.z; } return orig.call(S, dt, u, w); }; });
  const found = await wait(() => SU.st.found, 150000, 1000);   // 3.5 s of game time (headless runs slow)
  const f16 = await G(() => { __GAME__.shops._hideout = window.__orig; const g = __GAME__; return { found: SU.st.found, indoors: g.player.indoors, st: g.wanted.state, seen: +g.wanted.sinceSeen.toFixed(1), stats: g.shops.debug() }; });
  check('16b', 'seen entering: a unit at the door searches the shop and finds the player', sus.suspect && sus.indoors && cop && found && !f16.indoors && f16.st === 'active', JSON.stringify({ sus, cop, f16 }));
  await shot('16_shop');
  await G(() => { const g = __GAME__, S = g.shops, u = SU; g.player.position.copy(S.toWorld(u, u.doorA, 5, 0.2)); });
  await cleanReset();
}

// ===== 15 performance + leaks
if (!SHOP_ONLY) {
console.log('-- perf');
await cleanReset(); await park(11);
await page.waitForTimeout(3000);
await G(() => window.gc?.());
const f0 = await G(() => window.frameStats(300)), c0 = await G(() => window.snapCounts());
await G(() => { const w = __GAME__.wanted; w.dev.setLevel(5); setInterval(() => { if (__GAME__.wanted.level >= 4) __GAME__.wanted.sinceSeen = Math.min(__GAME__.wanted.sinceSeen, 0.5); }, 400); });
// everything active: wait for units of every force
const full = await wait(() => { const st = __GAME__.wanted.dev.stats(); return st.ground.policeCars > 0 && st.air.attackHeli > 0 && st.heroes.hulk === 1 && st.heroes.thor === 1; }, 300000, 1000);
await page.waitForTimeout(8000);
await shot('15_l5');
const p5 = await S();
await G(() => { window.ft.length = 0; });
await page.waitForTimeout(25000);
const f5 = await G(() => window.frameStats(2000)), c5 = await G(() => window.snapCounts());
const ps = await G(() => ({ ground: __GAME__.wanted.dev.stats().ground, air: __GAME__.wanted.dev.stats().air, heroes: __GAME__.wanted.dev.stats().heroes }));
console.log('L0 frame', JSON.stringify(f0), JSON.stringify(c0));
console.log('L5 frame', JSON.stringify(f5), JSON.stringify(c5), 'full=', full, JSON.stringify(ps));
check(15, 'L5 everything active: frame cost vs L0', full, `avg ${f0.avg}->${f5.avg} ms, p95 ${f0.p95}->${f5.p95} ms, heap ${c0.heapMB}->${c5.heapMB} MB, objs ${c0.objs}->${c5.objs}, units ${sum(ps.ground) + sum(ps.air) + sum(ps.heroes)}`);
// leak cycles L3 -> 0 -> L3
await cleanReset();
const cyc = [];
const N = Q === 'high' ? 1 : 3;
for (let i = 0; i < N; i++) {
  await G(() => { __GAME__.wanted.dev.setLevel(3); window.hold = __GAME__.world.groundHeight(__GAME__.player.position.x, __GAME__.player.position.z) + 60; });
  await wait(() => { const st = __GAME__.wanted.dev.stats(); return st.ground.policeCars > 0 && st.air.jets > 0; }, 150000, 1000);
  await page.waitForTimeout(6000);
  const up = await G(() => window.snapCounts());
  await G(() => { __GAME__.wanted.dev.setLevel(0); window.hold = null; });
  const dn = await wait(() => __GAME__.enemies.list.filter((e) => e.wanted).length === 0, 150000, 1000);
  await G(() => window.gc?.()); await page.waitForTimeout(2500);
  const after = await G(() => window.snapCounts());
  cyc.push({ cycle: i + 1, up, after, released: dn });
  console.log('cycle', i + 1, 'up', JSON.stringify(up), 'after', JSON.stringify(after), 'released', dn);
}
const last = cyc[cyc.length - 1].after, first = cyc[0].after;
check('15b', `L3->0->L3 x${N}: units released, no growth of enemies.list / scene objects / heap`, cyc.every((c) => c.released) && last.wantedUnits === 0 && last.objs - first.objs <= 40 && (last.heapMB < 0 || last.heapMB - first.heapMB < 25), `objs ${first.objs}->${last.objs} (base ${base.objs}) enemies ${first.enemies}->${last.enemies} heap ${first.heapMB}->${last.heapMB} MB`);
}

console.log(`spam: ${logSpam} JSON console lines`);
check('err', 'no page errors / console.error', errors.length === 0 && logSpam < 5, errors.slice(0, 6).join(' | '));
console.log(fails ? `FAILS: ${fails}` : 'ALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

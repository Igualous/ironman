// Wanted HeroForce test (W4): Widow + Hawkeye at level 4, Hulk + Thor at level 5, extraction, level 0 exit.
//   GAME_URL=http://localhost:5724/ node scripts/dev/wanted_heroes.mjs [outDir]
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';
const out = process.argv[2] || '/tmp/claude-1000/s/990728428831/scratchpad/wanted';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
await page.goto((process.env.GAME_URL || 'http://localhost:5724/') + '?quality=low', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 240000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(6000);
const G = (f, a) => page.evaluate(f, a);
let fails = 0;
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(cond ? 'OK  ' : 'FAIL', name, extra); };
const wait = async (fn, ms, step = 400) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await G(fn)) return true; await page.waitForTimeout(step); } return false; };
const shot = (n) => page.screenshot({ path: `${out}/heroes_${n}.png` });

// ---- instrumentation: the player cannot die; count every hit and where it came from
await G(() => {
  const g = window.__GAME__, w = g.wanted, P = g.player;
  window.T = { dmg: 0, hits: 0, bolts: 0, arrows: {}, zaps: 0, jumps: [], subs: new Set(), maxAlt: 0, thorModes: new Set(), hulkModes: new Set(), melee: 0, airHits: 0, lands: 0 };
  const orig = P.takeDamage.bind(P);
  P.takeDamage = (n, f) => { window.T.dmg += n; window.T.hits++; orig(n, f); P.health = P.def.stats.maxHealth; P.dead = false; };
  // short escape timers
  import('/src/world/wanted/table.js').then((T) => { T.ESCAPE.lostHold.fill(40); });
  window.hold = null; g.hud.damageFlash = () => {};
  setInterval(() => { if (window.hold) { P.position.y = window.hold; P.velocity.set(0, 0, 0); } }, 30);
});
// stand in a street with mid-rise roofs around (the downtown towers are 150 m+, no perches there)
const spotInfo = await G(async () => {
  const g = window.__GAME__, P = g.player, W = g.world, { roofSpots } = await import('/src/world/wanted/heroes_base.js');
  const V = P.position.constructor; let best = null;
  for (const n of (W.layout?.nodes || []).slice(0, 400)) {
    if (Math.abs(n.x) > 900 || Math.abs(n.z) > 900) continue;
    const c = new V(n.x + 8, 0, n.z + 8); c.y = W.groundHeight(c.x, c.z);
    const k = roofSpots(W, c, 40, 95, 100).filter((r) => r.y > 16).length;
    if (k >= 4 && (!best || k > best.k)) { best = { k, x: c.x, z: c.z }; if (k >= 8) break; }
  }
  if (best) { P.position.set(best.x, W.groundHeight(best.x, best.z) + 1, best.z); P.velocity.set(0, 0, 0); }
  return best;
});
console.log('test spot', JSON.stringify(spotInfo));
await G(() => { const P = __GAME__.player, W = __GAME__.world; P.position.y = W.groundHeight(P.position.x, P.position.z) + 1; });
await page.waitForTimeout(500);
const H = () => G(() => { const h = window.__GAME__.wanted.heroes; return h.built ? { t: +h.time.toFixed(1), u: h.snap() } : null; });
const stat = () => G(() => window.__GAME__.wanted.heroes.stats());

// ================================================================ level 4
await G(() => {
  const w = window.__GAME__.wanted, h = w.heroes;
  window.__lvl = true; w.dev.setLevel(4);
});
check('L4 heroes force exists', await G(() => !!window.__GAME__.wanted.heroes));
// build instrumentation hooks once built
await wait(() => window.__GAME__.wanted.heroes.built, 8000);
await G(() => {
  const g = window.__GAME__, h = g.wanted.heroes;
  const hp = h.hurtPlayer.bind(h); window.T.hd = 0; window.T.hdn = 0; h.hurtPlayer = (d, ...r) => { window.T.hd += d; window.T.hdn++; return hp(d, ...r); };
  const ob = h.B.bolt.bind(h.B); h.B.bolt = (...r) => { window.T.bolts++; return ob(...r); };
  const oz = h.B.zap.bind(h.B); h.B.zap = (...r) => { window.T.zaps++; return oz(...r); };
  const hk = h.U.hawk, al = hk._arrowLand.bind(hk); hk._arrowLand = (ar, hit) => { window.T.arrows[ar.type + (hit ? '+' : '-')] = (window.T.arrows[ar.type + (hit ? '+' : '-')] || 0) + 1; return al(ar, hit); };
  setInterval(() => { for (const u of h.list) { if (u.active) window.T.subs.add(u.id + ':' + u.sub); } }, 200);
});
const t0 = (await H())?.t ?? 0;
check('widow + hawk spawn at L4', await wait(() => { const s = window.__GAME__.wanted.heroes.stats(); return s.widow === 1 && s.hawk === 1; }, 60000), JSON.stringify(await stat()));
await G(() => { const g = window.__GAME__; const w = g.wanted; const e = g.enemies.list.filter((x) => x.wanted?.faction === 'hero').map((x) => x.kind); window.__heroEntries = e; });
console.log('registered hero entries', await G(() => window.__heroEntries));
if (!(await G(() => !!window.__GAME__.wanted.heroes.U.hawk.ally))) { console.log('hawk never spawned'); }
check('both registered in the shared enemies.list (faction hero)', await G(() => ['widow', 'hawk'].every((k) => window.__heroEntries.includes(k))));
check('private proxy never in the shared list', await G(() => !window.__GAME__.enemies.list.some((e) => e.kind === 'player')));
// keep the pursuit alive & face the hero
await G(() => { setInterval(() => { const w = window.__GAME__.wanted; w.sinceSeen = Math.min(w.sinceSeen, 0.5); }, 400); });
await page.waitForTimeout(1500);
await shot('l4_arrival');
// let them fight for ~30 game seconds
const tStart = (await H()).t;
await wait(() => window.__GAME__.wanted.heroes.time > 0 && window.__GAME__.wanted.heroes.time - (window.__tS ??= window.__GAME__.wanted.heroes.time) > 30, 150000, 1000);
const snap4 = await H();
console.log(JSON.stringify(snap4));
const T4 = await G(() => ({ ...window.T, subs: [...window.T.subs], arrows: window.T.arrows }));
console.log(JSON.stringify(T4));
check('heroes dealt damage to the player within 30 game-s', T4.hd > 0, `hero dmg ${T4.hd.toFixed(1)} in ${T4.hdn} hits (all sources ${T4.dmg.toFixed(0)})`);
check('widow fired pistol bolts', T4.bolts > 0, `bolts ${T4.bolts}`);
check('hawk loosed arrows', Object.keys(T4.arrows).length > 0, JSON.stringify(T4.arrows));
const hawkY = await G(() => { const u = window.__GAME__.wanted.heroes.U.hawk; return { y: u.ally.position.y, gy: window.__GAME__.world.groundHeight(u.ally.position.x, u.ally.position.z), sub: u.sub, st: u.state }; });
check('hawk on a rooftop (y > 15)', hawkY.y > 15, JSON.stringify(hawkY));
check('widow reached melee at some point', T4.subs.includes('widow:melee'), T4.subs.join(','));
await G(() => { const g = window.__GAME__, P = g.player, u = g.wanted.heroes.U.widow; const d = u.pos.clone().sub(P.position); P.yaw = Math.atan2(-d.x, -d.z); P.pitch = 0; });
await page.waitForTimeout(400); await shot('l4_widow');
await G(() => { const g = window.__GAME__, P = g.player, u = g.wanted.heroes.U.hawk; const d = u.pos.clone().sub(P.position); P.yaw = Math.atan2(-d.x, -d.z); P.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); });
await page.waitForTimeout(400); await shot('l4_hawk');

// ---- fly: widow grapples to a roof
await G(() => { const P = __GAME__.player, W = __GAME__.world; window.hold = W.groundHeight(P.position.x, P.position.z) + 45; P.grounded = false; });
await page.waitForTimeout(1500);
const flyOK = await wait(() => { const u = window.__GAME__.wanted.heroes.U.widow; return u.state === 'fight' && u.sub === 'perch'; }, 40000);
console.log('widow while player flies:', await G(() => { const h = window.__GAME__.wanted.heroes; return JSON.stringify({ fl: h.flying(), alt: Math.round(h.altitude()), sub: h.U.widow.sub, ...h.U.widow.dbg() }); }));
check('player flying: widow pins him from a roof (perch)', flyOK);
await shot('l4_flying');
await G(() => { window.hold = null; });

// ---- defeat through the registered wrapper -> extraction
const ext = await G(() => {
  const g = window.__GAME__, L = g.enemies.list;
  const out = {};
  for (const k of ['widow', 'hawk']) {
    const e = L.find((x) => x.kind === k && x.wanted);
    if (!e) { out[k] = 'missing'; continue; }
    const before = e.health;
    e.takeDamage(30, e.position);
    out[k] = { before, after: e.health };
    e.takeDamage(99999, e.position);
  }
  return out;
});
console.log('wrapper damage', JSON.stringify(ext));
check('wrapper has real hp and takes damage', ext.widow?.after < ext.widow?.before && ext.hawk?.after < ext.hawk?.before);
await page.waitForTimeout(500);
check('defeated heroes leave the shared list (extracted)', await G(() => !window.__GAME__.enemies.list.some((x) => x.hero && x.wanted)));
check('both extracted -> cooldown', await wait(() => { const h = window.__GAME__.wanted.heroes; return h.U.widow.state === 'cool' && h.U.hawk.state === 'cool'; }, 20000), JSON.stringify((await H())?.u.map((u) => u.id + ':' + u.st)));
check('extraction counted as a knockout, not a kill (deaths 1)', await G(() => window.__GAME__.wanted.heroes.U.widow.deaths === 1));

// ================================================================ level 5
await G(() => { const g = window.__GAME__; const P = g.player, W = g.world; window.hold = W.groundHeight(P.position.x, P.position.z) + 40; P.grounded = false; window.__GAME__.wanted.dev.setLevel(5); });
await page.waitForTimeout(500);
// instrumentation on hulk (after model load)
const hk = await wait(() => { const u = window.__GAME__.wanted.heroes.U.hulk; return !!u.hulk; }, 120000, 1000);
check('hostile Hulk model loaded', hk);
await G(() => {
  const h = window.__GAME__.wanted.heroes, u = h.U.hulk;
  if (u.hulk && !u.hulk.__w) {
    u.hulk.__w = 1; const oj = u.hulk.jump.bind(u.hulk); u.hulk.jump = (p) => { window.T.jumps.push(p.kind); return oj(p); };
    const oa = u.onAirPunch.bind(u); u.onAirPunch = (...r) => { window.T.airHits++; return oa(...r); };
    const ol = u.onLand.bind(u); u.onLand = (...r) => { window.T.lands++; return ol(...r); };
  }
  setInterval(() => { const t = h.U.thor; if (t.active && t.ally) { window.T.maxAlt = Math.max(window.T.maxAlt, t.ally.position.y - window.__GAME__.world.groundHeight(t.ally.position.x, t.ally.position.z)); window.T.thorModes.add(t.mode); } if (h.U.hulk.hulk) window.T.hulkModes.add(h.U.hulk.hulk.mode); }, 150);
});
const both = await wait(() => { const s = window.__GAME__.wanted.heroes.stats(); return s.hulk === 1 && s.thor === 1; }, 120000, 1000);
check('hulk + thor on stage simultaneously', both, JSON.stringify(await stat()));
console.log('level', await G(() => window.__GAME__.wanted.level), JSON.stringify((await H())?.u));
check('friendly heroes director paused (hostileHeroes)', await G(() => window.__GAME__.wanted.hostileHeroes === true));
await G(() => { const g = window.__GAME__, P = g.player, u = g.wanted.heroes.U.thor; if (u.active) { const d = u.pos.clone().sub(P.position); P.yaw = Math.atan2(-d.x, -d.z); P.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); } });
await shot('l5_arrival');
const d0 = await G(() => window.T.dmg);
await wait(() => { const h = window.__GAME__.wanted.heroes; return (window.__t5 ??= h.time) && h.time - window.__t5 > 40; }, 200000, 1000);
const T5 = await G(() => ({ ...window.T, subs: [...window.T.subs], thorModes: [...window.T.thorModes], hulkModes: [...window.T.hulkModes] }));
console.log(JSON.stringify({ jumps: T5.jumps.join(','), maxAlt: T5.maxAlt, thorModes: T5.thorModes, hulkModes: T5.hulkModes, airHits: T5.airHits, lands: T5.lands, dmg: T5.dmg - d0, zaps: T5.zaps }));
check('hulk leaps toward the flying player (airPunch plans)', T5.jumps.includes('airPunch'), T5.jumps.join(','));
check('thor flies (altitude > 30)', T5.maxAlt > 30, `max ${T5.maxAlt.toFixed(0)}`);
check('thor uses several attacks', T5.thorModes.filter((m) => m !== 'hover').length >= 1, T5.thorModes.join(','));
check('L5 heroes hurt the player', T5.hd > T4.hd, `hero dmg ${(T5.hd - T4.hd).toFixed(1)}`);
await G(() => { const g = window.__GAME__, P = g.player, u = g.wanted.heroes.U.hulk; if (u.active) { const d = u.pos.clone().sub(P.position); P.yaw = Math.atan2(-d.x, -d.z); P.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); } });
await page.waitForTimeout(400); await shot('l5_hulk');
await G(() => { const g = window.__GAME__, P = g.player, u = g.wanted.heroes.U.thor; if (u.active) { const d = u.pos.clone().sub(P.position); P.yaw = Math.atan2(-d.x, -d.z); P.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); } });
await page.waitForTimeout(400); await shot('l5_thor');

// hulk retreat on defeat
const hs = await G(() => { const e = window.__GAME__.enemies.list.find((x) => x.kind === 'hulk' && x.wanted); if (!e) return null; const b = e.health; e.takeDamage(500, e.position); return { b, a: e.health }; });
console.log('hulk wrapper', JSON.stringify(hs));
check('hulk wrapper takes damage (hp 6000)', hs && hs.b === 6000 && hs.a === 5500);
await G(() => { const e = window.__GAME__.enemies.list.find((x) => x.kind === 'hulk' && x.wanted); e?.takeDamage(1e6, e.position); });
check('hulk defeated -> retreats and leaves', await wait(() => window.__GAME__.wanted.heroes.U.hulk.state === 'cool', 90000, 1000), await G(() => window.__GAME__.wanted.heroes.U.hulk.state));
await G(() => { const e = window.__GAME__.enemies.list.find((x) => x.kind === 'thor' && x.wanted); e?.takeDamage(1e6, e.position); });
check('thor defeated -> flies off', await wait(() => window.__GAME__.wanted.heroes.U.thor.state === 'cool', 30000, 500), await G(() => window.__GAME__.wanted.heroes.U.thor.state));

// ================================================================ level 0
await G(() => { window.hold = null; window.__GAME__.wanted.dev.setLevel(0); });
await G(() => { const U = window.__GAME__.wanted.heroes.U; for (const k in U) { U[k].state = U[k].state === 'cool' ? 'off' : U[k].state; } });
check('level 0: all heroes released', await wait(() => Object.values(window.__GAME__.wanted.heroes.stats()).every((v) => v === 0) && !window.__GAME__.enemies.list.some((e) => e.hero), 60000, 500), JSON.stringify(await stat()));

// ---- story chapter-3 Ally still constructs (additive-only edits; none made to ally.js / battle.js)
const story = await G(async () => {
  const V3 = window.__GAME__.player.position.constructor;
  const { Ally } = await import('/src/story/ch3/ally.js');
  const { Battle } = await import('/src/story/ch3/battle.js');
  const h = window.__GAME__.heroes?.host;
  if (!h) return 'nohost';
  const a = new Ally(h, 'cap', new V3(0, -500, 0));
  a.dispose(); a.hero.root.removeFromParent();
  return typeof Battle === 'function' && a.spec.hp === 900;
});
check('story ch3 Ally/Battle construct in default mode', story === true, String(story));
check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
console.log(fails ? `${fails} FAILED` : 'ALL OK');
await browser.close();
process.exit(fails ? 1 : 0);

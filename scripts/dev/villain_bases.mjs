// Villain bases + story arc (src/world/events/types/villainbase.js).
//   ID=tetrad,gunmetal,...  URL=http://localhost:5675/  OUT=/tmp/claude-1000/ironman-work/villains/bases
// Per villain: arc gating (nothing before the 1st encounter) -> clue event (investigate | datacache) -> base lead (marker, tracked)
// -> arc persisted -> raid: spawn valid (crew / props off buildings) -> destroy the equipment -> SPECIAL BATTLE (special:true) ->
// defeat (arc done, villain:defeated {base}, reward, base deactivated) and, on a second run, flight (villain:escaped, base abandoned,
// arc re-armed with cycle+1, level+1) -> dispose leaves nothing behind. One screenshot of the base per villain (+ the battle).
import { chromium } from '../../node_modules/playwright/index.mjs';
import fs from 'fs';
const URL = process.env.URL || 'http://localhost:5675/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/villains/bases';
fs.mkdirSync(OUT, { recursive: true });
const IDS = process.env.ID ? process.env.ID.split(',') : ['tetrad', 'gunmetal', 'bastion', 'arclight', 'nightjar', 'vantage'];
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1100, height: 620 } });
const errs = []; let phase = 'boot';
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push('console.error: ' + m.text().slice(0, 300)); });
let fails = 0;
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };

await page.goto(URL + '?unlockall&quality=min');
await page.evaluate(() => localStorage.removeItem('ironman.living.v1'));
await page.goto(URL + '?unlockall&quality=min');
await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.evaluate(async () => {
  const G = window.__GAME__, L = G.living;
  const { bus } = await import('/src/world/bus.js');
  const { isInsideBuilding } = await import('/src/world/events/crime/ground.js');
  const { getType } = await import('/src/world/events/registry.js');
  const VB = getType('villainbase').arc, VG = getType('villain');
  const V = { vilState: VB.state, gate: VG.gate };
  const bl = { appeared: [], defeated: [], escaped: [] };
  for (const k of Object.keys(bl)) bus.on('villain:' + k, (e) => bl[k].push(e));
  const toasts = [];
  const tt = L.ui.toast.bind(L.ui); L.ui.toast = (a, b, c) => { toasts.push(a); tt(a, b, c); };
  window.T = {
    G, L, bl, toasts, isInsideBuilding, V, VB,
    tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
    step(sec, dt = 0.1) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; L.update(dt); } },
    clear() { for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } L.events.splice(0); L.near.length = 0; for (const x of L.dying) x.ev.def.despawn?.(x.ev, L.ctx); L.dying.splice(0); G.player.freeze = false; },
    mem() { return { geoms: G.renderer.info.memory.geometries, kids: G.scene.children.length - (G.fx.rings?.length || 0), list: G.enemies.list.length }; },
    settle() { for (let i = 0; i < 90 && (L.dying.length || L.events.length); i++) { for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } window.T.step(1); } },
    arc: (id) => V.vilState(id).arc,
    base: () => L.events.find((e) => e.type === 'villainbase' && ['available', 'awaiting', 'active'].includes(e.state)),
  };
  G.player.takeDamage = () => {};                             // the bench checks the flow, not the hero's survival (bosses open fire at once inside a base)
  L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false;
  const gm = await import('/src/world/events/crime/gangs.js'); for (const g of ['rust', 'neon', 'harbor', 'ledger']) gm.state(g).lastRaid = 1e9;
  L.save.data.completed.holdup = 30;
});
const E = (fn, arg) => page.evaluate(fn, arg);

// ---- rarity / gating: nothing starts before the first encounter, nor beside another villain event
phase = 'gating';
const gt = await E(() => {
  const { L, V, VB } = window.T; window.T.clear();
  const a0 = V.vilState('gunmetal'); a0.seen = 0; a0.arc.nextAt = 0; a0.arc.stage = 'dormant';
  L.time += 1;
  const started0 = VB.tick(L, true);
  a0.seen = 1; a0.arc.nextAt = L.time + 500;
  const early = VB.tick(L, true);                         // seen, but the "a few minutes later" timer has not elapsed
  a0.arc.nextAt = 0;
  const ev = L.force('villain', null, { id: 'vantage', fast: true });
  const beside = VB.tick(L, true);                         // a villain event is live -> gate vetoes
  window.T.clear(); a0.arc.stage = 'dormant'; V.vilState('gunmetal').seen = 0; void ev;
  return { started0, early, beside };
});
ok(!gt.started0 && !gt.early && !gt.beside, 'arc does not start before the 1st encounter, before its timer, or beside another villain event', JSON.stringify(gt));

for (const id of IDS) {
  phase = id;
  await E(() => { window.T.clear(); window.T.settle(); const { L, bl } = window.T; for (const k in bl) bl[k].length = 0; window.T.toasts.length = 0; window.T.tp(0, 140, 0); });
  const mem0 = await E(() => window.T.mem());

  // ---------------- arc start: seen once -> clue event
  const s1 = await E((id) => {
    const { L, V, VB } = window.T, vs = V.vilState(id);
    vs.seen = 1; vs.pending = false; vs.arc.stage = 'dormant'; vs.arc.nextAt = 0; vs.arc.done = false; vs.arc.cycle = 0; vs.arc.raids = 0; vs.defeats = 0; vs.escapes = 0; vs.level = 0;
    window.T.clear();
    const started = VB.tick(L, true);
    const ev = L.events.find((e) => (e.type === 'investigate' || e.type === 'datacache') && e.data.vil === id);
    return { started, type: ev?.type, stage: vs.arc.stage, disc: ev?.discovered, tracked: ev && L.save.data.tracked === ev.id };
  }, id);
  const wantType = { gunmetal: 'investigate', bastion: 'investigate', tetrad: 'investigate', arclight: 'datacache', nightjar: 'datacache', vantage: 'datacache' }[id];
  ok(s1.started && s1.type === wantType && s1.stage === 'trace' && s1.disc && s1.tracked, `${id}: after the 1st encounter a ${wantType} clue event starts (arc=trace, tracked)`, JSON.stringify(s1));

  // ---------------- clues -> base lead
  const s2 = await E((id) => {
    const { L, V } = window.T, vs = V.vilState(id);
    const ev = L.events.find((e) => (e.type === 'investigate' || e.type === 'datacache') && e.data.vil === id);
    if (ev.type === 'investigate') { ev.data.got = [true, true, true]; ev.def.trace(ev, L.ctx); }
    else { ev.data.got = ev.data.got.map(() => true); L.complete(ev, 'collected'); }
    const b = window.T.base();
    return { base: !!b, id: b?.data.id, stage: vs.arc.stage, disc: b?.discovered, tracked: b && L.save.data.tracked === b.id, name: b?.name, region: b?.region, d: b ? Math.round(Math.hypot(b.pos.x - window.T.G.player.position.x, b.pos.z - window.T.G.player.position.z)) : 0, toasts: window.T.toasts.slice(-3) };
  }, id);
  ok(s2.base && s2.id === id && s2.stage === 'base' && s2.disc && s2.tracked, `${id}: clues complete -> base located (marker + tracker), arc=base`, JSON.stringify(s2));

  // ---------------- persisted
  const pr = await E((id) => { const { L } = window.T; L.flush(); const d = JSON.parse(localStorage.getItem('ironman.living.v1')); const v = d.vil[id]; return { arc: v.arc, live: (d.live || []).some((e) => e.type === 'villainbase') }; }, id);
  ok(pr.arc && pr.arc.stage === 'base' && pr.live, `${id}: arc stage persisted in livingSave.data.vil[id].arc and the base lead survives a reload`, JSON.stringify(pr.arc));

  // ---------------- raid: spawn valid
  const sp = await E((id) => {
    const { L, G, isInsideBuilding } = window.T, w = G.world, ev = window.T.base();
    ev.data.fleeable = false;
    window.T.tp(ev.pos.x + 35, ev.pos.y + 4, ev.pos.z + 35); window.T.step(3);
    const E1 = ev.ent, B = E1.B, bad = [];
    if (!B) return { err: 'not spawned', snap: ev.state };
    for (const t of E1.crew) if (isInsideBuilding(w, t.position.x, t.position.z, 0.3)) bad.push('crew in building');
    const ownBox = !!(id === 'nightjar');
    for (const c of B.goods) if (!ownBox && isInsideBuilding(w, c.position.x, c.position.z, 0.2) && id !== 'nightjar') bad.push('target in building ' + c.label);
    const o = { goods: B.goods.length, crew: E1.crew.length, props: E1.props.length, extra: B.extra.length, hasTerm: !!B.term, hasAlarm: !!B.alarmC, bad, state: ev.state, objs: ev.objectives.map((x) => `${x.id}${x.optional ? '*' : ''}`).join(','), yaw: ev.data.yaw, roof: ev.data.roof };
    // picture: camera in front of the base (local +z), above the crew, looking at the equipment
    const cx = ev.pos.x, cz = ev.pos.z, yaw = ev.data.yaw, V3 = ev.pos.constructor, cam = new V3(), look = new V3();
    const dist = id === 'bastion' ? 58 : id === 'nightjar' ? 40 : 34, hgt = id === 'bastion' ? 22 : id === 'nightjar' ? 16 : 11;
    let found = false;
    for (let k = 0; k < 8 && !found; k++) {
      const a = yaw + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.35;
      cam.set(cx + Math.sin(a) * dist, ev.pos.y + hgt, cz + Math.cos(a) * dist);
      if (!w.pointInSolid(cam) && cam.y > w.groundHeight(cam.x, cam.z) + 3) found = true;
    }
    look.set(cx, ev.pos.y + (id === 'nightjar' ? 14 : id === 'arclight' ? 7 : 3), cz);
    G.player.position.set(cx + 20, ev.pos.y + 90, cz + 90);
    G.player._updateCamera = () => { G.camera.position.copy(cam); G.camera.lookAt(look); };
    window.T.step(0.3); o.cam = found; return o;
  }, id);
  ok(!sp.err && sp.bad.length === 0 && sp.goods === 3 && sp.crew >= 4 && sp.props >= (id === 'nightjar' ? 4 : 6) && sp.hasTerm && sp.hasAlarm && sp.cam, `${id}: base spawns valid (crew off buildings, equipment, props, terminal, alarm)`, JSON.stringify(sp));
  await E(() => { document.getElementById('hud').style.visibility = 'hidden'; });
  await new Promise((r) => setTimeout(r, 900));
  await page.screenshot({ path: `${OUT}/${id}_base.png` });
  await E(() => { document.getElementById('hud').style.visibility = ''; delete window.T.G.player._updateCamera; });

  // ---------------- ops: engage, destroy the equipment -> special battle
  const op = await E((id) => {
    const { L, G, bl } = window.T, ev = window.T.base(), B0 = ev.ent.B;
    window.T.tp(ev.pos.x + 12, ev.pos.y + 4, ev.pos.z + 12); window.T.step(2);
    const st1 = ev.state, stg0 = ev.data.stage, boss0 = !!ev.ent.boss;
    for (const c of B0.goods.slice()) c.takeDamage(9999, c.position);
    window.T.step(2);
    const b = ev.ent.boss, o = { st1, stg0, boss0, stage: ev.data.stage, hasBoss: !!b, special: b?.special, inList: b && G.enemies.list.includes(b.c), hp: b && Math.round(b.maxHp), baseHp: window.T.V.DEFS ? 0 : 0, opsDone: ev.objectives.find((x) => x.id === 'ops')?.done };
    window.__b = b; window.__crew = ev.ent.crew.slice(); window.__B = B0;
    o.goodsAlive = B0.goods.filter((c) => c.alive).length; o.goodsInList = B0.goods.filter((c) => c.alive && G.enemies.list.includes(c)).length;
    if (b) {
      const V3 = b.pos.constructor, cam = new V3(), look = new V3(), w = G.world;
      const d = id === 'bastion' ? 42 : 30; let found = false;
      for (let k = 0; k < 16 && !found; k++) { const a = k / 16 * 6.283; cam.set(b.pos.x + Math.cos(a) * d, b.pos.y + 6, b.pos.z + Math.sin(a) * d); if (!w.pointInSolid(cam) && cam.y > w.groundHeight(cam.x, cam.z) + 2) found = true; }
      look.copy(b.pos); G.player.position.set(ev.pos.x + 12, ev.pos.y + 6, ev.pos.z + 12);
      G.player._updateCamera = () => { G.camera.position.copy(cam); G.camera.lookAt(look); };
      window.T.step(1.5);
    }
    return o;
  }, id);
  ok(op.st1 === 'active' && op.stg0 === 'ops' && !op.boss0 && op.stage === 'boss' && op.hasBoss && op.special === true && op.inList && op.opsDone && op.goodsAlive === 0 && op.goodsInList === 0, `${id}: destroying the equipment ends the operation and starts the SPECIAL BATTLE (special:true, boss hittable)`, JSON.stringify(op));
  await E(() => { document.getElementById('hud').style.visibility = 'hidden'; });
  await new Promise((r) => setTimeout(r, 700));
  if (['nightjar', 'tetrad'].includes(id) || process.env.ALLBOSS) await page.screenshot({ path: `${OUT}/${id}_battle.png` });
  await E(() => { document.getElementById('hud').style.visibility = ''; delete window.T.G.player._updateCamera; });

  // ---------------- defeat
  const df = await E((id) => {
    const { L, G, bl, V } = window.T, ev = window.T.base() || L.events.concat(L.dying.map((d) => d.ev)).find((e) => e.type === 'villainbase'), vs = V.vilState(id), R = L.save.data.rewards, c0 = R.credits, l0 = vs.level;
    if (!window.T.base()) return { final: ev?.state, outcome: ev?.outcome, why: 'base gone before the defeat step', arc: { ...vs.arc }, defeated: [], refs: {}, level: [0, 0], toasts: window.T.toasts.slice(-6) };
    const b = ev.ent.boss; b.assist(b.maxHp * 3); window.T.step(2);
    for (let i = 0; i < 40 && ev.state !== 'completed' && ev.state !== 'failed'; i++) window.T.step(1);
    const o = { final: ev.state, outcome: ev.outcome, arc: { ...vs.arc }, defeated: bl.defeated.slice(), credits: R.credits - c0, items: ev.result?.items || [], level: [l0, vs.level], defeats: vs.defeats, toasts: window.T.toasts.filter((x) => /BASE/.test(x)) };
    window.T.settle();
    const bb = window.__b; o.refs = { group: !!bb.group.parent, shots: !!bb.shots.mesh.parent, inList: G.enemies.list.includes(bb.c), crew: window.__crew.filter((c) => G.enemies.list.includes(c)).length, goods: window.__B.goods.filter((c) => G.enemies.list.includes(c) || c.group.parent).length, extra: window.__B.extra.filter((c) => G.enemies.list.includes(c) || c.group.parent).length };
    return o;
  }, id);
  ok(df.final === 'completed' && df.outcome === 'defeated' && df.arc.stage === 'done' && df.arc.done && df.arc.raids === 1, `${id}: defeat -> base deactivated, arc concluded (done)`, JSON.stringify({ f: df.final, o: df.outcome, arc: df.arc, t: df.toasts }));
  ok(df.defeated.length === 1 && df.defeated[0].id === id && df.defeated[0].base === true && df.defeated[0].boss === true && !!df.defeated[0].pos, `${id}: bus villain:defeated {id,region,pos,boss,base}`, JSON.stringify(df.defeated[0] || {}));
  ok(df.credits > 0 && df.items.length > 0 && df.level[1] === df.level[0] + 1, `${id}: reward via rewards.js + level+1 (return scheduled)`, `+${df.credits} ${df.items.join(', ')} lvl ${df.level}`);
  ok(!df.refs.group && !df.refs.shots && !df.refs.inList && df.refs.crew === 0 && df.refs.goods === 0 && df.refs.extra === 0, `${id}: dispose releases boss / shots / crew / targets / turrets (defeat)`, JSON.stringify(df.refs));
  const pr2 = await E((id) => { const { L } = window.T; L.flush(); const d = JSON.parse(localStorage.getItem('ironman.living.v1')); return d.vil[id].arc; }, id);
  ok(pr2.done && pr2.stage === 'done', `${id}: concluded arc persisted`, JSON.stringify(pr2));

  // ---------------- flight on a second run (arc re-armed manually, base forced)
  const fl = await E((id) => {
    const { L, G, bl, V } = window.T, vs = V.vilState(id);
    window.T.clear(); window.T.settle(); bl.escaped.length = 0; bl.defeated.length = 0;
    vs.arc = { stage: 'base', nextAt: 0, cycle: 0, done: false, raids: 0 };
    const l0 = vs.level, mem = window.T.mem();
    window.T.tp(0, 140, 0);
    const ev = L.force('villainbase', null, { id, fleeable: true });
    vs.arc.stage = 'base';
    window.T.tp(ev.pos.x + 35, ev.pos.y + 4, ev.pos.z + 35); window.T.step(3); window.T.tp(ev.pos.x + 12, ev.pos.y + 4, ev.pos.z + 12); window.T.step(2);
    for (const c of ev.ent.B.goods.slice()) c.takeDamage(9999, c.position);
    window.T.step(2);
    const b = ev.ent.boss, o = { hadBoss: !!b };
    if (!b) return o;
    window.T.step(1); b.assist(b.maxHp * 3);
    for (let i = 0; i < 60 && !ev.data.res; i++) window.T.step(0.5);
    for (let i = 0; i < 40 && ev.state !== 'completed' && ev.state !== 'cancelled' && ev.state !== 'failed'; i++) window.T.step(1);
    o.fled = b.fled; o.final = ev.state; o.outcome = ev.outcome; o.escaped = bl.escaped.slice(); o.arc = { ...vs.arc }; o.level = [l0, vs.level]; o.t = Math.round(vs.arc.nextAt - L.time); o.nextVil = Math.round(vs.nextAt - L.time);
    window.T.settle(); window.T.clear(); window.T.settle();
    o.mem = [mem, window.T.mem()];
    return o;
  }, id);
  ok(fl.hadBoss && fl.fled && fl.final === 'completed' && fl.outcome === 'escaped', `${id}: fleeing villain -> base abandoned (event closes 'escaped')`, JSON.stringify({ f: fl.final, o: fl.outcome }));
  ok(fl.escaped?.length === 1 && fl.escaped[0].id === id && fl.arc.stage === 'dormant' && fl.arc.cycle === 1 && fl.t > 0 && !fl.arc.done && fl.level[1] === fl.level[0] + 1, `${id}: villain:escaped, arc re-armed (cycle 1, new timer), level+1 so it returns stronger`, JSON.stringify({ arc: fl.arc, lvl: fl.level, t: fl.t, esc: fl.escaped }));
  ok(fl.mem && fl.mem[1].list <= fl.mem[0].list && fl.mem[1].kids <= fl.mem[0].kids + 2 && fl.mem[1].geoms <= fl.mem[0].geoms + 400, `${id}: dispose leaves nothing behind (flight)`, JSON.stringify(fl.mem));
}

// ---- whole-run leak check across the six arcs + no villain beside a live base, large events blocked
phase = 'coexist';
const co = await E(() => {
  const { L, V } = window.T; window.T.clear(); window.T.settle();
  const ev = L.force('villainbase', null, { id: 'tetrad' });
  window.T.tp(ev.pos.x + 35, ev.pos.y + 4, ev.pos.z + 35); window.T.step(3);
  const g = V.gate(L);
  L.largeDir.enabled = true; L.save.data.large.next = 0; window.T.step(8);
  const large = L.events.some((e) => e.scale === 'large');
  L.largeDir.enabled = false; window.T.tp(0, 140, 0); window.T.clear(); window.T.settle();
  return { gate: g, large };
});
ok(co.gate === false && !co.large, 'a live base vetoes other villains and blocks major threats');

console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
if (errs.length) fails++;
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);

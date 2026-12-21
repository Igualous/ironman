// Villains in the REAL Free Roam (event type 'villain', src/world/events/types/villain.js).
//   ID=gunmetal|vantage|nightjar|arclight|bastion|tetrad (default: all)  URL=http://localhost:5673/  OUT=/tmp/claude-1000/ironman-work/villains/roam
// Per villain: clues show up and no marker exists before the confirmation -> villain spawns in a valid place (not in a building,
// BASTION on the ground, NIGHTJAR on a real roof) -> defeat: bus villain:defeated + reward -> flee: villain:escaped, level+1 persisted,
// NIGHTJAR keeps to real rooftops while fleeing -> the return is scheduled and comes back with the bumped level -> dispose leaves no leaks.
// Also: scenario sweep (every villain x scenario placement), no villain beside a large event, 1 screenshot per villain in the city.
import { chromium } from '../../node_modules/playwright/index.mjs';
import fs from 'fs';
const URL = process.env.URL || 'http://localhost:5673/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/villains/roam';
fs.mkdirSync(OUT, { recursive: true });
const IDS = process.env.ID ? process.env.ID.split(',') : ['gunmetal', 'vantage', 'nightjar', 'arclight', 'bastion', 'tetrad'];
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
  const bl = { appeared: [], defeated: [], escaped: [] };
  for (const k of Object.keys(bl)) bus.on('villain:' + k, (e) => bl[k].push(e));
  const toasts = [];
  const tt = L.ui.toast.bind(L.ui); L.ui.toast = (a, b, c) => { toasts.push(a); tt(a, b, c); };
  window.T = {
    G, L, bl, toasts, isInsideBuilding,
    tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
    step(sec, dt = 0.1) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; L.update(dt); } },
    look(x, y, z) { const P = G.player.position, dx = x - P.x, dz = z - P.z; G.player.yaw = Math.atan2(-dx, -dz); G.player.pitch = -Math.atan2(y - P.y, Math.hypot(dx, dz)) * -1; },
    clear() { for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } L.events.splice(0); L.near.length = 0; for (const x of L.dying) x.ev.def.despawn?.(x.ev, L.ctx); L.dying.splice(0); G.player.freeze = false; },
    mem() { return { geoms: G.renderer.info.memory.geometries, kids: G.scene.children.length - (G.fx.rings?.length || 0), list: G.enemies.list.length }; },
    settle() { for (let i = 0; i < 90 && (L.dying.length || L.events.length); i++) { for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); } window.T.step(1); } },
    snap(ev) { return { id: ev.id, state: ev.state, stage: ev.data.stage, sc: ev.data.sc, lvl: ev.data.lvl, res: ev.data.res, disc: ev.discovered, outcome: ev.outcome }; },
  };
  L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false;
  const gm = await import('/src/world/events/crime/gangs.js'); for (const g of ['rust', 'neon', 'harbor', 'ledger']) gm.state(g).lastRaid = 1e9;   // no gang base leads popping up while we teleport around
});
const E = (fn, arg) => page.evaluate(fn, arg);

// ---- scenario sweep: placement validity of every villain x scenario (positions only, 3 samples each)
phase = 'sweep';
const sweep = await E(() => {
  const { G, L, isInsideBuilding } = window.T, w = G.world, out = [];
  const SC = { gunmetal: ['gang', 'cargo', 'crime', 'flyover'], vantage: ['flyover', 'cargo', 'crime'], nightjar: ['roof', 'crime', 'gang'], arclight: ['facility', 'flyover', 'crime'], bastion: ['facility', 'crime', 'gang'], tetrad: ['facility', 'gang', 'crime', 'cargo'] };
  for (const id of Object.keys(SC)) for (const sc of SC[id]) for (let k = 0; k < 3; k++) {
    window.T.clear(); window.T.tp(0, 140, 0);
    const ev = L.force('villain', null, { id, sc, fast: true, fleeable: false });
    for (let i = 0; i < 12 && ev.data.stage === 'warn'; i++) window.T.step(5, 0.25);
    window.T.tp(ev.pos.x + 60, ev.pos.y + 40, ev.pos.z + 60); ev.radius = 5; window.T.step(2);
    const b = ev.ent.boss, bad = [];
    if (!b) bad.push('no boss'); else {
      const p = b.pos, g = w.groundHeight(p.x, p.z);
      if (w.pointInSolid(p)) bad.push('boss in solid');
      if (id === 'bastion') { if (isInsideBuilding(w, p.x, p.z, 9)) bad.push('bastion in building'); if (Math.abs(p.y - (g + 5.6)) > 1.5) bad.push('bastion off ground ' + (p.y - g).toFixed(1)); }
      else if (id === 'nightjar' && ev.data.sc === 'roof') { if (w.supportHeight(p.x, p.z) < p.y - 5 || p.y < ev.data.roofY) bad.push('nightjar not on roof'); }
      else if (!ev.data.sc.match(/flyover|cargo/) && isInsideBuilding(w, p.x, p.z, 1.5) && id !== 'nightjar') bad.push('boss over building');
      for (const t of ev.ent.crew || []) if (isInsideBuilding(w, t.position.x, t.position.z, 0.3)) bad.push('crew in building');
    }
    out.push({ id, sc: ev.data.sc, want: sc, bad });
  }
  window.T.clear();
  return out;
});
const bads = sweep.filter((r) => r.bad.length);
ok(bads.length === 0, `scenario sweep: ${sweep.length} placements valid (nothing in buildings, BASTION on ground, NIGHTJAR on roofs)`, bads.slice(0, 4).map((r) => `${r.id}/${r.sc}: ${r.bad}`).join(' | '));
ok(new Set(sweep.map((r) => r.id + r.sc)).size >= 15, 'scenario variety', [...new Set(sweep.map((r) => r.id + ':' + r.sc))].length + ' combos');

for (const id of IDS) {
  phase = id;
  // ---------------- clues -> confirmation
  await E(() => { window.T.clear(); window.T.settle(); window.T.bl.appeared.length = 0; window.T.bl.defeated.length = 0; window.T.toasts.length = 0; window.T.tp(0, 140, 0); });
  const base = await E(() => window.T.mem());
  const w1 = await E((id) => {
    const { L, G } = window.T; const ev = L.force('villain', null, { id, fleeable: false, sc: id === 'nightjar' ? 'roof' : undefined });   // NIGHTJAR perched on a roof (the picture shows it revealed there)
    window.T.tp(ev.pos.x + 520, 140, ev.pos.z);
    const marks = []; let n = 0;
    for (let i = 0; i < 400 && ev.data.stage === 'warn'; i++) { window.T.step(0.5, 0.25); if (ev.data.stage !== 'warn') break; if (ev.discovered) marks.push(1); if (L.markers([]).some((m) => m.position === ev.mpos)) n++; }
    return { stage: ev.data.stage, discDuringWarn: marks.length, markersDuringWarn: n, toasts: [...window.T.toasts], sc: ev.data.sc, discAfter: ev.discovered, markerAfter: (window.T.step(0.5), L.markers([]).some((m) => m.position === ev.mpos)), appeared: window.T.bl.appeared.length, tracked: L.save.data.tracked === ev.id };
  }, id);
  const clueSet = ['SECURITY ALERT', 'UNKNOWN DRONES', 'WITNESS REPORT', 'ENCRYPTED MESSAGE', 'NEWS FLASH', 'UNUSUAL MOVEMENT'];
  const nClues = w1.toasts.filter((x) => clueSet.includes(x)).length;
  ok(nClues >= 2 && w1.toasts.includes('THREAT CONFIRMED'), `${id}: clues before confirmation`, `${w1.sc} :: ${w1.toasts.join(' > ')}`);
  ok(w1.discDuringWarn === 0 && w1.markersDuringWarn === 0 && w1.discAfter && w1.markerAfter, `${id}: no map marker until confirmed, marker after`, JSON.stringify({ w: w1.discDuringWarn, m: w1.markersDuringWarn, after: w1.markerAfter }));
  ok(w1.appeared === 1 && w1.tracked, `${id}: villain:appeared emitted once + tracked`);

  // ---------------- spawn near, valid spot, screenshot
  const sp = await E((id) => {
    const { L, G } = window.T, ev = L.events.find((e) => e.type === 'villain'), w = G.world;
    ev.radius = 6;                                        // stay in the awaiting routine for the picture
    window.T.tp(ev.pos.x + 90, ev.pos.y + 60, ev.pos.z + 90); window.T.step(3);
    const b = ev.ent.boss; if (!b) return { err: 'no boss spawned', snap: window.T.snap(ev) };
    const p = b.pos, gy = w.groundHeight(p.x, p.z), sup = w.supportHeight(p.x, p.z) || 0;
    const r = { snap: window.T.snap(ev), y: +(p.y - gy).toFixed(1), solid: w.pointInSolid(p), inBldg: window.T.isInsideBuilding(w, p.x, p.z, 1.5), sup: +(sup - gy).toFixed(1), inList: G.enemies.list.includes(b.c), crew: (ev.ent.crew || []).length };
    // photo camera: first of 16 bearings x 2 heights with a clear line of sight to the villain (the chase camera would sit in walls)
    const d = id === 'bastion' ? 30 : id === 'nightjar' ? 11 : 26, V = p.constructor, c = new V(), dir = new V();
    let found = null;
    if (id === 'nightjar') { b.cloak = 0; b.model.setCloak?.(0); }            // revealed: the picture is of the villain, not of an empty roof
    for (const h of id === 'bastion' ? [9, 18] : id === 'nightjar' ? [4, 9] : [3, 10]) for (let k = 0; k < 16 && !found; k++) {
      const a = k / 16 * 6.283 + 0.4; c.set(p.x + Math.cos(a) * d, p.y + h, p.z + Math.sin(a) * d);
      dir.copy(p).sub(c); const L = dir.length(); dir.normalize();
      const hit = w.raycast(c, dir, L - 2, 0.7);
      if (!w.pointInSolid(c) && c.y > w.groundHeight(c.x, c.z) + 2 && (hit == null || hit > L - 3)) found = c.clone().sub(p);
    }
    r.dbg = { vis: b.group.visible, sc: b.group.scale.x, par: !!b.group.parent, bpos: [p.x, p.y, p.z].map((v) => Math.round(v)), off: found ? [found.x, found.y, found.z].map((v) => Math.round(v)) : null, ch: b.group.children.length, meshes: (() => { let n = 0, v = 0; b.group.traverse((o) => { if (o.isMesh) { n++; if (o.visible) v++; } }); return [n, v]; })() };
    r.photoCam = !!found; const off = found || new V(d * 0.6, 12, d * 0.6);
    G.player.position.set(p.x + 20, p.y + 70, p.z + 90);            // far enough that the avatar is out of the picture, still inside the spawn radius
    G.player._updateCamera = () => { if (id === 'nightjar') { b.cloak = 0; b.model.setCloak?.(0); b.group.visible = true; } G.camera.position.copy(b.pos).add(off); G.camera.lookAt(b.pos.x, b.pos.y + (id === 'bastion' ? 2 : 0), b.pos.z); };
    window.T.step(0.5);
    window.__cam = () => ({ cam: G.camera.position.toArray().map((v) => Math.round(v)), boss: b.pos.toArray().map((v) => Math.round(v)), dist: Math.round(G.camera.position.distanceTo(b.pos)) });
    return r;
  }, id);
  ok(!sp.err && !sp.solid && sp.inList && sp.photoCam, `${id}: spawns near, hittable (in enemies.list), not inside solid`, JSON.stringify(sp));
  if (id === 'bastion') ok(Math.abs(sp.y - 5.6) < 1.5 && !sp.inBldg, 'BASTION stands on the ground, clear of buildings', `y-ground ${sp.y}`);
  if (id === 'nightjar' && sp.snap.sc === 'roof') ok(sp.sup >= sp.y - 5, 'NIGHTJAR perched on a real roof', `roof +${sp.sup} boss +${sp.y}`);
  await E(() => { document.getElementById('hud').style.visibility = 'hidden'; });   // clean picture: the villain, not the toasts
  await new Promise((r) => setTimeout(r, 900));
  if (process.env.DBG) console.log('cam', JSON.stringify(await E(() => { const b = window.T.L.events.find((e) => e.type === 'villain').ent.boss, V = b.pos.constructor, out = []; b.group.traverse((o) => { if (o.isMesh && out.length < 6) { const q = o.getWorldPosition(new V()); out.push([o.visible, o.material.type, o.material.opacity, q.toArray().map((v) => Math.round(v)), o.frustumCulled]); } }); return { c: window.__cam(), out, gp: b.group.position.toArray(), gr: b.group.rotation.y }; })));
  await page.screenshot({ path: `${OUT}/${id}.png` });
  await E(() => { document.getElementById('hud').style.visibility = ''; delete window.T.G.player._updateCamera; });

  // ---------------- defeat -> villain:defeated + reward + level
  const df = await E((id) => {
    const { L, G, bl } = window.T, ev = L.events.find((e) => e.type === 'villain'), R = L.save.data.rewards, c0 = R.credits, v = () => (L.save.data.vil || {})[id] || {};
    const l0 = v().level || 0, mem = window.T.mem();
    ev.radius = 400; window.T.step(1);                    // engage
    const b = ev.ent.boss, st1 = ev.state; window.__b = b; window.__crew = (ev.ent.crew || []).slice();
    b.assist(b.maxHp * 3);
    window.T.step(2);
    const out = { st1, alive: b.alive, res: ev.data.res };
    for (let i = 0; i < 40 && ev.state !== 'completed' && ev.state !== 'failed'; i++) {
      if (ev.data.sc === 'cargo' && ev.ent.cargo) window.T.tp(ev.ent.cargo.position.x + 2, ev.ent.cargo.position.y + 3, ev.ent.cargo.position.z);
      window.T.step(1);
    }
    out.final = ev.state; out.outcome = ev.outcome; out.defeated = bl.defeated.slice(); out.credits = R.credits - c0; out.items = ev.result?.items || [];
    out.level = [l0, v().level]; out.pending = v().pending; out.nextAt = Math.round((v().nextAt || 0) - L.time); out.sc = ev.data.sc; out.cargoGot = ev.data.cargoGot; out.opt = ev.objectives.filter((o) => o.optional).map((o) => `${o.id}:${o.done ? 1 : 0}`).join(',');
    window.T.settle();
    out.mem = [mem, window.T.mem()];
    const bb = window.__b; out.refs = { group: !!bb.group.parent, shots: !!bb.shots.mesh.parent, inList: G.enemies.list.includes(bb.c), crewLeft: window.__crew.filter((c) => G.enemies.list.includes(c)).length };
    return out;
  }, id);
  ok(df.st1 === 'active' && df.final === 'completed' && df.outcome === 'defeated', `${id}: engage -> defeat -> event completed`, `${df.st1}/${df.final}/${df.outcome} sc=${df.sc} opt=${df.opt}`);
  ok(df.defeated.length === 1 && df.defeated[0].id === id && df.defeated[0].boss === true && !!df.defeated[0].region && df.defeated[0].pos, `${id}: bus villain:defeated {id,name,region,pos,boss}`, JSON.stringify(df.defeated[0] || {}));
  ok(df.credits > 0 && df.items.length > 0, `${id}: reward granted via rewards.js`, `+${df.credits} ${df.items.join(', ')}`);
  ok(df.level[1] === df.level[0] + 1 && df.pending && df.nextAt > 0, `${id}: next level persisted + return scheduled`, `${df.level} next in ${df.nextAt}s`);
  ok(df.mem[1].list <= df.mem[0].list && df.mem[1].kids <= df.mem[0].kids + 2, `${id}: dispose leaves nothing behind (defeat)`, JSON.stringify(df.mem) + ' ' + JSON.stringify(df.refs));
  ok(!df.refs.group && !df.refs.shots && !df.refs.inList && df.refs.crewLeft === 0, `${id}: boss group / shots / list entry / crew released`);

  // ---------------- flee -> villain:escaped, level+1, NIGHTJAR over rooftops
  const fl = await E(([id, df]) => {
    const { L, G, bl } = window.T, w = G.world, v = () => (L.save.data.vil || {})[id] || {};
    window.T.clear(); window.T.settle(); bl.escaped.length = 0;
    const l0 = v().level, mem = window.T.mem();
    const ev = L.force('villain', null, { id, fleeable: true, fast: true, sc: df.sc });
    for (let i = 0; i < 12 && ev.data.stage === 'warn'; i++) window.T.step(5, 0.25);
    window.T.tp(ev.pos.x + 60, ev.pos.y + (id === 'nightjar' ? (ev.data.roofY ?? ev.pos.y) - ev.pos.y + 6 : 40), ev.pos.z + 60); ev.radius = 400; window.T.step(2);
    const b = ev.ent.boss, o = { sc: ev.data.sc, hadBoss: !!b };
    if (!b) return o;
    window.T.step(1); b.assist(b.maxHp * 3);
    o.fled = b.fled; o.hpF = +b.hpF.toFixed(2);
    const clear = []; let minClear = 1e9; o.x0 = b.pos.x; o.z0 = b.pos.z;
    for (let i = 0; i < 90 && !ev.data.res; i++) {
      window.T.step(0.1);
      const p = b.pos, g = Math.max(w.groundHeight(p.x, p.z), w.supportHeight(p.x, p.z) || 0); minClear = Math.min(minClear, p.y - g); clear.push(+(p.y - g).toFixed(1));
      const sp = Math.hypot(b.vel.x, b.vel.z) || 1; let top = g; for (let k = 0; k <= 4; k++) { const x = p.x + b.vel.x / sp * 15 * k, z = p.z + b.vel.z / sp * 15 * k; top = Math.max(top, w.groundHeight(x, z), w.supportHeight(x, z) || 0); } o.aboveAhead = +(p.y - top).toFixed(1); if (w.pointInSolid(p)) o.solid = (o.solid || 0) + 1;
    }
    o.minClear = +minClear.toFixed(1); o.flightSamples = clear.length; o.endClear = o.aboveAhead; o.run = Math.round(Math.hypot(b.pos.x - o.x0, b.pos.z - o.z0));
    for (let i = 0; i < 40 && ev.state !== 'completed' && ev.state !== 'cancelled' && ev.state !== 'failed'; i++) window.T.step(1);
    o.final = ev.state; o.outcome = ev.outcome; o.escaped = bl.escaped.slice(); o.level = [l0, v().level]; o.nextAt = Math.round((v().nextAt || 0) - L.time); o.escapes = v().escapes;
    window.T.settle(); o.mem = [mem, window.T.mem()];
    return o;
  }, [id, df]);
  ok(fl.hadBoss && fl.fled, `${id}: fleeable villain retreats at low HP instead of dying`, JSON.stringify({ hpF: fl.hpF, sc: fl.sc }));
  ok(fl.escaped?.length === 1 && fl.escaped[0].id === id && fl.final === 'completed' && fl.outcome === 'escaped', `${id}: bus villain:escaped + event closes (escaped)`, JSON.stringify(fl.escaped?.[0] || {}) + ' ' + fl.final + '/' + fl.outcome);
  ok(fl.level && fl.level[1] === fl.level[0] + 1 && fl.nextAt > 0, `${id}: escape persists level+1 and schedules the return`, `${fl.level} next in ${fl.nextAt}s`);
  if (id === 'nightjar') ok(fl.minClear >= 1 && !fl.solid && fl.run > 25, 'NIGHTJAR flees over real rooftops (always above the roof / street under it, never inside a solid)', `in-solid samples ${fl.solid || 0}, clearance min ${fl.minClear} (end ${fl.endClear} m over the highest roof ahead), ran ${fl.run} m, ${fl.flightSamples} samples`);
  ok(fl.mem && fl.mem[1].list <= fl.mem[0].list && fl.mem[1].kids <= fl.mem[0].kids + 4, `${id}: dispose leaves nothing behind (flee)`, JSON.stringify(fl.mem));

  // ---------------- reappearance with the bumped level
  const rt = await E((id) => {
    const { L, bl } = window.T, v = (L.save.data.vil || {})[id];
    window.T.clear(); window.T.settle(); bl.appeared.length = 0;
    const lvl = v.level; v.nextAt = L.time + 1; L.save.data.completed.holdup = 20;   // progression gate
    window.T.tp(0, 140, 0);
    for (let i = 0; i < 40 && !L.events.some((e) => e.type === 'villain'); i++) window.T.step(2);
    const ev = L.events.find((e) => e.type === 'villain');
    return { found: !!ev, id: ev?.data.id, lvl: ev?.data.lvl, want: lvl, returning: ev?.data.returning, pending: v.pending };
  }, id);
  ok(rt.found && rt.id === id && rt.lvl === rt.want && rt.returning && !rt.pending, `${id}: reappears after the cooldown at the persisted level`, JSON.stringify(rt));
}

// ---- never beside a large event; save survives a reload
phase = 'coexist';
const co = await E(() => {
  const { L } = window.T; window.T.clear(); window.T.settle();
  const ev = L.force('villain', null, { id: 'gunmetal', fast: true });
  for (let i = 0; i < 12 && ev.data.stage === 'warn'; i++) window.T.step(5, 0.25);
  L.largeDir.enabled = true; L.save.data.large.next = 0; L.save.data.completed.holdup = 20;
  window.T.step(8);
  const startedLarge = L.events.some((e) => e.scale === 'large');
  const gateOpen = L.ctx && (L.events.length ? null : 1);   // (the spawner gate is covered by the type's gate(); see below)
  L.largeDir.enabled = false; window.T.clear(); window.T.settle();
  return { startedLarge, gateOpen };
});
ok(!co.startedLarge, 'LargeDirector does not start a major threat while a villain is confirmed');
const flushed = await E(() => { const { L } = window.T; L.flush(); const d = JSON.parse(localStorage.getItem('ironman.living.v1')); return Object.entries(d.vil || {}).map(([k, v]) => `${k}:L${v.level}/d${v.defeats}/e${v.escapes}`).join(' '); });
ok(flushed.length > 0, 'villain progress saved under ironman.living.v1 key "vil"', flushed);

console.log(errs.length ? 'ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n') : 'no page errors');
if (errs.length) fails++;
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
await browser.close();
process.exit(fails ? 1 : 0);

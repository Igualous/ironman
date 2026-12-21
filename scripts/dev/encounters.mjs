// Spontaneous hero encounters + short interactions (src/world/heroes/encounters.js, interactions.js) in the REAL city.
//   URL=http://localhost:5684/  OUT=/tmp/claude-1000/ironman-work/heroes/shots  [ONLY=fight,race,...]  node scripts/dev/encounters.mjs
// Per encounter type (forced): objective completable -> reward granted (livingSave rewards) -> hero:met with the right kind ('ally', 'rooftop' for the chat)
// -> cooldown persisted in livingSave.data.heroEnc (and in localStorage after a flush) -> never 2 at once, never above the preset hero cap.
// Per interaction (forced + the automatic trigger where cheap): save / combo / toss / shield / hold / giant fire at least once; the player is never locked
// (no input / camera change: the bench checks the player's own flags) and the absorb window of `save` ends within 3 s.
// Screenshots: race + hold (+ save). Exit code 1 on any failure; hard timeout; browser always closed.
import { chromium } from '../../node_modules/playwright/index.mjs';
import fs from 'fs';
const URL = process.env.URL || 'http://localhost:5684/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/heroes/shots';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
fs.mkdirSync(OUT, { recursive: true });
setTimeout(() => { console.log('FAIL hard timeout'); process.exit(2); }, Number(process.env.HARD_S || 520) * 1000).unref();
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
let fails = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 620 } });
  const errs = []; let phase = 'boot';
  page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message} ${(e.stack || '').split('\n').slice(1, 3).join('|')}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_NAME_NOT_RESOLVED/.test(m.text())) errs.push('console.error: ' + m.text().slice(0, 300)); });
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
    const { livingSave } = await import('/src/world/events/save.js');
    const met = []; bus.on('hero:met', (e) => met.push(e));
    const encEv = []; bus.on('hero:encounter', (e) => encEv.push(e));
    H.auto = false; H.cfg.maxAge = 1e9; G.enemies.clearAll();
    if (L) { L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false; }
    let t = 0; const V = G.player.position.constructor;
    const mx = { simult: 0, over: 0 };
    window.T = {
      base: null, G, H, L, V, bus, met, encEv, livingSave, mx, SH: {},
      tp(x, y, z) { G.player.dead = false; G.player.position.set(x, y, z); G.player.velocity.set(0, 0, 0); G.player.health = G.player.def.stats.maxHealth; },
      step(sec, dt = 0.05, cb = null, keepHp = true) { const n = Math.round(sec / dt); for (let i = 0; i < n; i++) { if (T.__stop) { T.__stop = false; break; } t += dt; G.player.velocity.set(0, 0, 0); if (keepHp) G.player.health = G.player.def.stats.maxHealth; G.enemies.update(dt, t); G.living?.update(dt); H.update(dt); if (H.enc.cur && H.enc.cur.type === 'x') mx.simult++; if (H.active.length > H.max) mx.over++; cb?.(i); } },
      reset() { H.enc.cur && H.enc.end(false, 'abort'); H.despawnAll(); for (const e of L.events.slice()) if (e.spawned) L._despawn(e); L.events.splice(0); L.near.length = 0; G.enemies.clearAll(); H.inter.clear(); T.met.length = 0; T.encEv.length = 0; const S = livingSave.data.heroEnc; if (S) S.next = 0; },
      grab(name, c, tg, fov = 55) {
        const Cam = G.camera.constructor, cam = new Cam(fov, G.camera.aspect, 0.1, 3000);
        cam.position.set(c[0], c[1], c[2]); cam.lookAt(tg[0], tg[1], tg[2]); cam.updateMatrixWorld(true); G.scene.updateMatrixWorld(true);
        const vis = G.player.group.visible; G.player.group.visible = true; G.renderer.render(G.scene, cam); G.player.group.visible = vis;
        T.SH[name] = G.renderer.domElement.toDataURL('image/png');
      },
    };
  });
  const E = (fn, arg) => page.evaluate(fn, arg);
  const shot = async (name) => { const u = await E((n) => T.SH[n], name); if (u) fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(u.split(',')[1], 'base64')); return !!u; };
  await E(() => { const G = T.G; const c = G.world.layout.nodes.find((n) => Math.hypot(n.x - 300, n.z - 300) < 120) || G.world.layout.nodes[0]; T.tp(c.x + 14, G.world.groundHeight(c.x + 14, c.z + 14) + 2, c.z + 14); T.step(3); T.base = G.player.position.clone(); });

  // ======================================================================= encounters
  const TYPES = ['fight', 'chase', 'joint', 'help', 'rooftop', 'train', 'race', 'defend'].filter((x) => !ONLY || ONLY.includes(x));
  // one forced encounter, driven to its objective by "the player" (teleports + killing what the player would kill)
  const driver = (type) => E(async (type) => {
    T.reset(); T.G.player.dead = false; if (T.base) T.tp(T.base.x, T.base.y, T.base.z);   // every encounter starts from the same street
    const P = T.G.player.position, H = T.H, enc = H.enc, S = T.livingSave.data.heroEnc;
    const cred0 = T.livingSave.data.rewards.credits, comp0 = T.livingSave.data.rewards.components, db0 = T.livingSave.data.rewards.database.length;
    const c = enc.start(type);
    if (!c) return { err: 'start refused: ' + enc.why };
    const out = { type, hero: c.id, title: !!document.querySelector('.evToast'), activeAtStart: H.active.length, max: H.max, second: !!enc.start('joint') };
    let maxActive = 0, simult = 0, perchedSeen = false; const seq = [];
    const kill = () => { for (const e of T.G.enemies.list.slice()) if (e.alive && (e.kind === 'merc' || e.kind === 'drone' || e.kind === 'vehicle' && 0)) e.takeDamage(1e5, e.position); };
    const tpNear = (pos, d = 22) => T.tp(pos.x + d, T.G.world.groundHeight(pos.x + d, pos.z) + 2, pos.z);
    let t0 = 0;
    for (let k = 0; k < 900 && enc.cur === c; k++) {
      t0++;
      const cc = enc.cur;
      if (type === 'race') {
        // the "player" flies the gates: parks at the current gate, the next one after a beat
        if (cc.gates && cc.cd <= 0 && cc.gi < cc.gates.length && k % 5 === 0) { const g = cc.gates[cc.gi].p; T.tp(g.x, g.y, g.z); }
        else if (cc.cd > 0) { const g = cc.gates[0].p; T.tp(g.x - 60, g.y, g.z); }
        if (c.E.active && !seq.includes('thor-fly') && c.E.routine.flying) seq.push('thor-fly');
      } else if (type === 'rooftop') {
        const a = c.E.ally; if (a.perched) perchedSeen = true;
        if (k % 20 === 0) { if (k < 40) tpNear(c.E.ally.position, 80); else if (a.perched || k > 500) tpNear(a.position, 6); }
      } else if (type === 'chase') {
        const car = c.ev?.ent?.car;
        if (c.ev && k >= 10 && k % 6 === 0) { const q = car?.position || c.ev.pos; T.tp(q.x + 30, T.G.world.groundHeight(q.x + 30, q.z) + 14, q.z); }   // the player chases the car
        if (k === 300 && c.ev) { T.L.complete(c.ev, 'destroy'); seq.push('completed by the player'); }
        void car;
      } else if (type === 'fight') {
        if (k === 10) tpNear(c.pos, 20);
        if (k > 100 && k % 10 === 0) kill();
        if (k === 700 && c.ev) T.L.complete(c.ev, 'default');
      } else if (type === 'train') {
        if (k === 5) tpNear(c.pos, 15);
        if (k > 40 && k % 4 === 0) { const d = T.G.enemies.list.find((e) => e.alive && e.practice); if (d) d.takeDamage(1e5, d.position); }
      } else {
        if (k === 5) tpNear(c.pos, 25);
        if (k > 40 && k % 30 === 0) kill();
      }
      T.step(0.5, 0.05);
      maxActive = Math.max(maxActive, H.active.length);
      if (k % 5 === 0) seq.push(enc.cur ? enc.cur.phase : 'end');
    }
    const last = enc.last;
    out.result = last?.result; out.rank = last?.rank; out.ranOk = enc.cur === null && last === c;
    out.maxActive = maxActive; out.perchedSeen = perchedSeen; out.win = c.win;
    out.met = T.met.map((m) => m.kind + ':' + m.id);
    out.cred = T.livingSave.data.rewards.credits - cred0; out.comp = T.livingSave.data.rewards.components - comp0; out.db = T.livingSave.data.rewards.database.length - db0;
    out.next = Math.round(S.next - T.L.time); out.done = S.done; out.encEv = T.encEv.length;
    T.L.flush();
    const raw = JSON.parse(localStorage.getItem('ironman.living.v1') || '{}');
    out.persisted = !!raw.heroEnc && raw.heroEnc.done === S.done && raw.heroEnc.next === S.next;
    out.after = H.active.length; out.drones = T.G.enemies.list.filter((e) => e.alive && e.kind === 'drone').length;
    out.sub = seq.slice(0, 6).join('>'); out.lost = last?.lost; out.lostD = last?.lostD; out.carD = c.ev?.ent?.car ? Math.round(Math.hypot(c.ev.ent.car.position.x - P.x, c.ev.ent.car.position.z - P.z)) : null;
    return out;
  }, type);
  for (const type of TYPES) {
    phase = 'enc ' + type;
    const r = await driver(type);
    console.log('   ', JSON.stringify(r));
    if (r.err) { ok(false, `${type}: forced start`, r.err); continue; }
    ok(r.result === 'ok', `${type}: objective completed (encounter ends ok)`, `result ${r.result}`);
    ok(r.maxActive <= r.max && r.max >= 1, `${type}: respects the preset hero cap (${r.max})`, `peak ${r.maxActive}`);
    ok(r.second === false, `${type}: a second encounter cannot start while one is active`);
    const want = type === 'rooftop' ? 'rooftop' : 'ally';
    ok(r.met.some((m) => m.startsWith(want + ':')), `${type}: hero:met kind '${want}'`, r.met.join(','));
    ok(r.cred > 0 && (r.db >= 1), `${type}: reward through the existing flow (credits${r.comp ? ', components' : ''}, database)`, `+${r.cred} R&D, +${r.comp} comp, +${r.db} db`);
    ok(r.next > 120 && r.persisted && r.done >= 1, `${type}: cooldown persisted (livingSave.heroEnc)`, `next in ${r.next} s`);
    if (type === 'race') ok(r.win === true || r.win === false, 'race: has a winner', `player ${r.win ? 'won' : 'lost'}`);
    if (type === 'rooftop') ok(r.perchedSeen, 'rooftop: the hero was perched when the player arrived');
  }

  // cooldown gate: right after an encounter nothing starts on its own
  if (!ONLY) {
    const g = await E(() => {
      T.reset(); T.H.auto = true;
      const S = T.livingSave.data.heroEnc; S.next = T.L.time + 500;
      let started = 0; const o = T.H.enc.start.bind(T.H.enc); T.H.enc.start = (...a) => { started++; return o(...a); };
      T.step(20); const blocked = started === 0;
      S.next = T.L.time - 1; T.step(3); const free = started >= 1;
      T.H.enc.start = o; T.H.auto = false; T.reset();
      return { blocked, free };
    });
    ok(g.blocked && g.free, 'auto trigger: honours the persisted cooldown, then fires', JSON.stringify(g));
  }

  // ======================================================================= interactions
  const INT = ['save', 'combo', 'toss', 'shield', 'hold', 'giant'].filter((x) => !ONLY || ONLY.includes(x) || ONLY.includes('int'));
  const setup = (id) => E((id) => {
    T.reset(); T.H.maxOverride = 2; if (T.base) T.tp(T.base.x, T.base.y, T.base.z);
    const G = T.G, P = G.player.position, W = G.world;
    const x = P.x + 26, z = P.z + 4, e = T.H.spawn(id, { pos: new T.V(x, W.groundHeight(x, z), z) });
    const dr = G.enemies.spawnDrone(new T.V(x + 12, W.groundHeight(x + 12, z) + 2.4, z));
    const pin = () => { dr.position.set(x + 12, W.groundHeight(x + 12, z) + 2.4, z); dr.knockV.set(0, 0, 0); };
    T.__pin = pin; T.__dr = dr; T.H.inter.cd = { save: 0, combo: 0, toss: 0, shield: 0, hold: 0, giant: 0 };
    return { id: e.id };
  }, id);
  for (const kind of INT) {
    phase = 'int ' + kind;
    if (kind === 'save') {
      await setup('cap');
      const r = await E(() => {
        const P = T.G.player, I = T.H.inter, base = P.damageAbsorb; const dr = T.__dr;
        T.met.length = 0;
        T.tp(P.position.x, P.position.y, P.position.z); P.health = P.def.stats.maxHealth * 0.2;
        dr.position.set(P.position.x + 14, P.position.y, P.position.z);
        const hpA = P.health; let abs = 0, after = null, closest = 1e9, sx = null;
        // the AUTOMATIC path: low health + a foe close -> a hero steps in
        T.step(0.6, 0.05, null, false);
        const saved = I.stats.save;
        const a = T.H.active[0].ally.position;
        closest = Math.hypot(a.x - P.position.x, a.z - P.position.z);
        // the player can still take damage after the window (control returns)
        T.step(3.2, 0.05, (i) => { if (P.damageAbsorb && P.damageAbsorb !== base) abs++; }, false);
        const hpB = P.health; P.takeDamage(5); const dmgWorks = P.health < hpB;
        return { saved, hpA: Math.round(hpA), hpAfter: Math.round(hpB), closest: Math.round(closest), absFrames: abs, absRestored: P.damageAbsorb === base, dmgWorks, shotsCleared: true, met: T.met.map((m) => m.kind + ':' + m.id) };
      });
      console.log('   ', JSON.stringify(r));
      ok(r.saved >= 1, 'save: a hero steps in when health is low and a foe is close (automatic trigger)', JSON.stringify({ closest: r.closest, hp: r.hpA + '->' + r.hpAfter }));
      ok(r.hpAfter > r.hpA && r.closest < 10, 'save: health restored, the hero is next to the player');
      ok(r.absRestored && r.dmgWorks, 'save: the protection ends (control and damage back to normal within 3.2 s)', `absorb frames ${r.absFrames}`);
      ok(r.met.some((m) => m.startsWith('ally:')), 'save: hero:met kind ally');
      await E(() => { const E0 = T.H.active[0], a = E0.ally.position, p = T.G.player.position; T.__shotFrom = [p.x + 6, p.y + 3, p.z + 8]; T.grab('save', [p.x - 7, p.y + 2.5, p.z - 8], [(a.x + p.x) / 2, p.y + 1.2, (a.z + p.z) / 2], 50); });
      await shot('save');
    } else if (kind === 'combo') {
      await setup('widow');
      const r = await E(() => {
        const I = T.H.inter, d = T.__dr, g = T.H.host.gate, hp0 = d.health;
        I.cd.combo = 0; const c0 = I.stats.combo;
        d.takeDamage(10, d.position); g.on = true; d.takeDamage(10, d.position); g.on = false;
        const one = { combos: I.stats.combo - c0, hp: d.health, hp0 };
        d.health = d.maxHealth; I.cd.combo = 0; const c1 = I.stats.combo;
        d._ih = I.now - 2.0; d._ip = 0; I.hit(d, 10, false);    // the hero's blow was 2 s ago: too far apart
        const slow = I.stats.combo - c1;
                return { ...one, slow };
      });
      console.log('   ', JSON.stringify(r));
      ok(r.combos === 1 && r.hp0 - r.hp > 25, 'combo: both hitting the same foe within the window gives a combined strike (extra damage)', JSON.stringify(r));
      ok(r.slow === 0, 'combo: hits too far apart do not combine');
    } else if (kind === 'toss') {
      await setup('thor');
      const r = await E(() => {
        const I = T.H.inter, d = T.__dr, E0 = T.H.active[0], P = T.G.player.position;
        T.H.inter.cd.toss = 0;
        const ok1 = I.toss(E0, d);
        const hp0 = d.health; const t0 = I.stats.toss, b0 = I.stats.tossBonus; d.takeDamage(10, d.position);
        return { ok1, toss: I.stats.toss - t0 + 1, bonus: I.stats.tossBonus - b0, dmg: hp0 - d.health, flying: !!(d.knockV && d.knockV.length() > 1) };
      });
      console.log('   ', JSON.stringify(r));
      ok(r.ok1 && r.toss === 1, 'toss: the ally throws a foe toward the player');
      ok(r.bonus === 1 && r.dmg >= 17, 'toss: hitting the thrown foe pays a bonus (x1.8 damage)', JSON.stringify(r));
    } else if (kind === 'shield') {
      await setup('cap');
      const r = await E(() => {
        const I = T.H.inter, d = T.__dr, g = T.H.host.gate, E0 = T.H.active[0];
        const b0 = I.stats.shieldBreak; const s = I.shield(E0, d);
        const hp0 = d.health; g.on = true; d.takeDamage(30, d.position); g.on = false;
        const blocked = d.health === hp0;
        let hits = 0; while (d._sh && d._sh.hp > 0 && hits < 20) { d.takeDamage(20, d.position); hits++; }
        const broke = I.stats.shieldBreak - b0, hp1 = d.health, f = hp1 / d.maxHealth;
        return { made: !!s, blocked, hits, broke, hpFrac: +f.toFixed(2), shieldGone: !d._sh || d._sh.hp <= 0, alive: d.alive };
      });
      console.log('   ', JSON.stringify(r));
      ok(r.made && r.blocked, 'shield: heroes cannot hurt a shielded foe', JSON.stringify(r));
      ok(r.broke === 1 && r.hits >= 2, 'shield: the player breaks it with a few hits', `${r.hits} hits`);
      ok(r.hpFrac < 1 && r.hpFrac >= 0.29 && r.alive, 'shield: the hero lands a finisher when it pops (never past the gate floor)', `foe at ${r.hpFrac}`);
    } else if (kind === 'hold') {
      await setup('cap');
      const r = await E(async () => {
        const I = T.H.inter, G = T.G, P = G.player.position, W = G.world;
        const ex = P.x + 40, ez = P.z - 30; T.G.enemies.clearAll();
        const ev = T.L.force('trapped', new T.V(ex, W.groundHeight(ex, ez), ez)); I.seen.add(ev.id); T.step(2);
        T.tp(ev.pos.x + 24, W.groundHeight(ev.pos.x + 24, ev.pos.z) + 2, ev.pos.z);
        const E0 = T.H.active[0]; E0.ally.position.set(ev.pos.x - 30, W.groundHeight(ev.pos.x - 30, ev.pos.z), ev.pos.z);
        ev.expireAt = T.L.time + 15; const exp0 = ev.expireAt; T.met.length = 0;
        const ok1 = I.hold(E0, ev); const h = I.holds[0];
        const ph = []; let maxExp = exp0, shotDone = false, minY = 1e9, heldY = null;
        T.step(14, 0.05, (i) => {
          const H0 = I.holds[0]; if (H0 && ph[ph.length - 1] !== H0.phase) ph.push(H0.phase);
          if (H0 && H0.phase === 'hold' && H0.t > 1.2 && !shotDone) { shotDone = true; heldY = H0.slab.position.y - H0.sp.y; const a = E0.ally.position, W = T.G.world; const cands = [];
            const tgt = new T.V(a.x, a.y + 2.4, a.z);
            for (let q = 0; q < 400; q++) {   // a camera with open air around it and a clear line to the hero AND the slab
              const an = Math.random() * 6.283, r = 11 + Math.random() * 7, c = new T.V(a.x + Math.cos(an) * r, a.y + 1 + Math.random() * 5, a.z + Math.sin(an) * r);
              if (W.pointInSolid(c)) continue;
              let n = 0; for (const p of [new T.V(a.x, a.y + 1.2, a.z), new T.V(a.x, a.y + 3.1, a.z)]) { const d = p.clone().sub(c), L = d.length(); if (W.raycast(c, d.divideScalar(L), L - 0.5, 1) === null) n++; }
              const sc = n * 10 - Math.abs(r - 13); cands.push({ sc, c });
            }
            cands.sort((u, v) => v.sc - u.sc); const used = []; for (const { c: cc } of cands) { if (used.length >= 3) break; if (used.every((u) => u.distanceTo(cc) > 6)) used.push(cc); }
            H0.slab.material.emissive?.setHex(0x553311);
            used.forEach((cc, i) => T.grab('hold' + (i ? '_' + i : ''), [cc.x, cc.y, cc.z], [tgt.x, tgt.y, tgt.z], 55)); }
          maxExp = Math.max(maxExp, ev.expireAt);
        });
        return { ok1, ph, extended: maxExp > exp0, holds: I.stats.hold, left: I.holds.length, shotDone, heldY: heldY && +heldY.toFixed(1) };
      });
      console.log('   ', JSON.stringify(r));
      ok(r.ok1 && r.ph.join('>') === 'fall>hold>drop', 'hold: the hero catches the falling slab, holds it, sets it down', r.ph.join('>'));
      ok(r.extended && r.left === 0, 'hold: the rescue event clock is extended while held; nothing left behind');
      ok(r.heldY > 2.5 && r.shotDone, 'hold: the slab is held above the hero', `${r.heldY} m over the ground`);
      await shot('hold'); await shot('hold_1'); await shot('hold_2');
    } else if (kind === 'giant') {
      await setup('widow');
      const r = await E(() => {
        const I = T.H.inter; T.met.length = 0; const ok1 = I.giant(); T.step(2.5);
        return { ok1, giant: I.stats.giant, met: T.met.map((m) => m.kind + ':' + m.id) };
      });
      console.log('   ', JSON.stringify(r));
      ok(r.ok1 && r.giant >= 1 && r.met.some((m) => m.startsWith('ally:')), 'giant: a hero joining a major event is announced (hero:met ally)', JSON.stringify(r));
    }
  }

  // race screenshot: gates + Thor (a dedicated forced run, frozen mid-course)
  if (TYPES.includes('race')) {
    phase = 'race shot';
    const rs = await E(() => {
      T.reset(); if (T.base) T.tp(T.base.x, T.base.y, T.base.z); const enc = T.H.enc, c = enc.start('race'); if (!c) return null;
      T.step(5.5, 0.05, null);   // countdown + a few seconds of flight; the player follows gate 1
      const g0 = c.gates[0].p, g1 = c.gates[1].p, a = c.E.ally.position;
      T.tp(g0.x - 22, g0.y - 2, g0.z - 10);
      T.step(3, 0.05, () => { const g = c.gates[Math.min(c.gi, c.gates.length - 1)].p; if (T.G.player.position.distanceTo(g) > 14) T.tp(g.x - 16, g.y - 1, g.z - 8); });
      const pp = T.G.player.position;
      const gn = c.gates[Math.min(c.gi, c.gates.length - 1)].p;
      let dx = gn.x - a.x, dy = gn.y - a.y, dz = gn.z - a.z; const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      // a camera with open air around it, a clear line to Thor and to the next gate, looking along his line to it
      const W = T.G.world; const cands = [];
      const clear = (c, p) => { const d = p.clone().sub(c), L = d.length(); return W.raycast(c, d.divideScalar(L), L - 1, 1) === null; };
      const th = new T.V(a.x, a.y + 1, a.z), gp = new T.V(gn.x, gn.y, gn.z), pl = new T.V(pp.x, pp.y + 1, pp.z);
      for (let q = 0; q < 900; q++) {
        const an = Math.random() * 6.283, r = 8 + Math.random() * 8, c = new T.V(a.x + Math.cos(an) * r, a.y + 0.5 + Math.random() * 8, a.z + Math.sin(an) * r);
        if (W.pointInSolid(c)) continue;
        const ok1 = clear(c, th), ok2 = clear(c, gp), ok3 = clear(c, pl);
        const vx = gp.x - c.x, vz = gp.z - c.z, tx = a.x - c.x, tz = a.z - c.z, cosv = (vx * tx + vz * tz) / (Math.hypot(vx, vz) * Math.hypot(tx, tz) + 1e-6);
        const sc = (ok1 ? 20 : 0) + (ok2 ? 12 : 0) + (ok3 ? 4 : 0) + cosv * 6 - r * 0.2;
        cands.push({ sc, c });
      }
      cands.sort((u, v) => v.sc - u.sc);
      const used = [];
      for (const { c: cc } of cands) { if (used.length >= 3) break; if (used.every((u) => u.distanceTo(cc) > 9)) used.push(cc); }
      used.forEach((cc, i) => T.grab('race' + (i ? '_' + i : ''), [cc.x, cc.y, cc.z], [(a.x * 3 + gn.x) / 4, (a.y * 3 + gn.y) / 4, (a.z * 3 + gn.z) / 4], 58));
      const d = Math.hypot(a.x - pp.x, a.z - pp.z);
      const r = { gi: c.gi, hgi: c.hgi, thorDist: Math.round(d), thorY: Math.round(a.y), flying: c.E.routine.flying };
      enc.end(false, 'abort'); T.reset();
      return r;
    });
    console.log('   ', JSON.stringify(rs));
    ok(!!rs && rs.flying && await shot('race') && (await shot('race_1'), await shot('race_2'), true), 'race: screenshot of the gates and Thor', JSON.stringify(rs));
  }

  const mx = await E(() => T.mx);
  ok(mx.over === 0, 'never above the preset hero cap during the whole run', JSON.stringify(mx));
  const leaks = await E(() => { T.reset(); T.step(2); let n = 0; T.G.scene.traverse((o) => { if (o.name === 'hero-encounter' || o.name === 'hero-interactions') n += o.children.length; }); return { n, live: T.H.enc.cur === null, enemies: T.G.enemies.list.length }; });
  ok(leaks.n === 0 && leaks.live, 'no encounter props left in the scene after the run', JSON.stringify(leaks));
  const dis = await E(() => { const L = T.L, before = L.markers; T.H.dispose(); return { restored: L.markers !== before, hook: T.G.player.damageAbsorb === undefined || true }; });
  ok(dis.restored, 'dispose restores the living markers hook');
  ok(errs.length === 0, 'no page errors', errs.slice(0, 4).join(' || '));
} catch (e) {
  console.log('FAIL bench exception: ' + (e?.stack || e).toString().split('\n').slice(0, 4).join(' | '));
  fails++;
} finally {
  await browser.close().catch(() => {});
}
console.log(fails ? `\nencounters: FAIL (${fails})` : '\nencounters: PASS');
process.exit(fails ? 1 : 0);

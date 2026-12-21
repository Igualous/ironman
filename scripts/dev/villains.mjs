// Dev: villain bench driver (dev/villains.html: real Player + WeaponSystem + Boss framework on a stub world).
//   VIL=gunmetal|vantage|nightjar [PHASE=n] [WIN=16] [OUT=/tmp/claude-1000/ironman-work/villains/shots] [VIL_URL=http://localhost:5671/] node scripts/dev/villains.mjs
// Checks: (a) the boss takes damage from LMB / RMB / melee, (b) every phase has its own state / shot / tag signature,
// (c) #vilBar shows and hides at 0 HP (+ flee path), (d) dispose leaves geometries / scene children as before.
// Exit code 1 if any check fails. Screenshots: OUT/<vil>-p<n>.png (duel + boss views).
import { chromium } from 'playwright';
import fs from 'fs';
const vil = process.env.VIL || 'gunmetal';
const only = process.env.PHASE !== undefined ? Number(process.env.PHASE) : null;
const WIN = Number(process.env.WIN || 16);
const out = process.env.OUT || '/tmp/claude-1000/ironman-work/villains/shots';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 650 } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push('console: ' + m.text()); });
page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) errs.push('http ' + r.status() + ' ' + r.url()); });
await page.goto((process.env.VIL_URL || 'http://localhost:5671/') + 'dev/villains.html?q=' + (process.env.Q || 'medium'));
await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
const R = [];
const check = (name, ok, info = '') => { R.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (info ? '  ' + info : '')); };

// leak method: one warm cycle through every phase (first-use geometry / programs), then the measured cycle must
// return to the pre-spawn counts. Same cycle is used for both.
const cycle = (id) => page.evaluate((id) => {
  const b = V.spawn(id); V.hold(0, true);
  for (let n = 0; n < b.phases.length; n++) { V.force(n); V.step(3); V.render(['duel', 'boss']); }
  V.hold(0, false); V.hold(2, true); V.step(2); V.hold(2, false); V.melee(); V.step(1);
  const during = V.mem(); V.dispose(); V.step(5); V.render(['game']); return { during, after: V.mem() };
}, id);
await cycle(vil); await cycle(vil);
const base = await page.evaluate(() => V.mem());
const cy = await cycle(vil), cy3 = await cycle(vil);
console.log('baseline', JSON.stringify(base), 'during', JSON.stringify(cy.during));
check('(d) spawn+dispose cycles: geometries do not grow', cy3.after.geoms <= cy.after.geoms + 1 && cy.after.geoms <= base.geoms + 2, `${base.geoms} -> ${cy.during.geoms} (alive) -> ${cy.after.geoms} -> ${cy3.after.geoms}`);
check('(d) spawn+dispose cycles: scene children / enemy list back', cy3.after.kids === base.kids && cy3.after.list === base.list, `kids ${base.kids} -> ${cy3.after.kids}, list ${base.list} -> ${cy3.after.list}`);

const nPh = await page.evaluate((id) => { const b = V.spawn(id, { phase: 0 }); return b.phases.length; }, vil);
console.log(`${vil}: ${nPh} phases`);
const sigs = [];
for (let n = 0; n < nPh; n++) {
  if (only !== null && n !== only) continue;
  if (n > 0 || only) await page.evaluate(([n, only, id]) => { if (only) { V.dispose(); V.spawn(id, { phase: n }); } else V.force(n); }, [n, only, vil]);
  // calm shot: no fire, so cloak / auras / telegraphs read as the player sees them
  await page.evaluate(() => { V.hold(0, false); V.step(3); V.render(['duel', 'boss'], { dist: 18, ang: 0.9 }); });
  await page.screenshot({ path: `${out}/${vil}-p${n}-calm.png` });
  const r = await page.evaluate(([n, WIN]) => {
    V.lockPhase(n); V.fired = {}; V.dealt = 0; V.hold(0, true);
    const sts = new Set(), tags = new Set(), x = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] }; let maxSpd = 0, minion = 0, cloakMin = 1, cloakMax = 0, alertN = V.log.length;
    for (let i = 0; i < WIN * 4; i++) {
      V.step(0.25); const s = V.state(); sts.add(s.st); if (s.tag) tags.add(s.tag); maxSpd = Math.max(maxSpd, s.speed); minion = Math.max(minion, s.minions); cloakMin = Math.min(cloakMin, s.cloak); cloakMax = Math.max(cloakMax, s.cloak);
      for (let k = 0; k < 3; k++) { x.min[k] = Math.min(x.min[k], s.pos[k]); x.max[k] = Math.max(x.max[k], s.pos[k]); }
    }
    return { sts: [...sts].sort(), tags: [...tags].sort(), fired: { ...V.fired }, dealt: Math.round(V.dealt), maxSpd, minion, cloak: [cloakMin, cloakMax], span: x.max.map((v, k) => v - x.min[k]).map(Math.round), say: V.log.slice(alertN).filter((l) => l.ev === 'jarvis').map((l) => l.t).slice(0, 3), st: V.state() };
  }, [n, WIN / 2]);
  await page.evaluate(() => V.render(['duel', 'boss'], { dist: 18, ang: 0.9 }));
  await page.screenshot({ path: `${out}/${vil}-p${n}.png` });
  const rest = await page.evaluate((WIN) => { const a = []; for (let i = 0; i < WIN * 4; i++) { V.step(0.25); const s = V.state(); a.push(s.st); } V.hold(0, false); return a; }, WIN / 2);
  console.log(`P${n + 1} ${r.st.name}: states=[${r.sts}] tags=[${r.tags}] fired=${JSON.stringify(r.fired)} dealt=${r.dealt} maxSpd=${r.maxSpd} drones=${r.minion} cloak=${r.cloak} span=${r.span} bar="${r.st.bar?.s}" ${r.st.parts}`);
  if (r.say.length) console.log('   says:', r.say.join(' | '));
  check(`(a) P${n + 1} takes player damage`, r.dealt > 0, `dealt ${r.dealt}`);
  check(`P${n + 1} phase index held`, r.st.phase === n, `phase ${r.st.phase}`);
  sigs.push(JSON.stringify([r.sts, r.tags, Object.keys(r.fired).sort(), r.maxSpd > 70 ? 'f' : 's']));
}
if (only === null) {
  check('(b) every phase has a distinct behaviour signature', new Set(sigs).size === sigs.length, sigs.length + ' phases / ' + new Set(sigs).size + ' signatures');
  // weapons: LMB / RMB / melee on a fresh P1
  const wp = await page.evaluate((id) => {
    V.dispose(); V.spawn(id, { phase: 0, hpK: 4 }); V.lockPhase(0); V.step(2);
    const res = {}; let d0 = V.dealt; V.hold(0, true); V.step(5); V.hold(0, false); res.lmb = Math.round(V.dealt - d0);
    V.step(1); d0 = V.dealt; V.hold(2, true); V.step(4); V.hold(2, false); res.rmb = Math.round(V.dealt - d0);
    V.step(1); d0 = V.dealt; V.melee(); res.melee = Math.round(V.dealt - d0); res.cHealthAfterMelee = V.state().cHealth; res.hp = V.state().hp;
    return res;
  }, vil);
  console.log('weapons', JSON.stringify(wp));
  check('(a) LMB repulsor damages', wp.lmb > 0, 'dealt ' + wp.lmb); check('(a) RMB unibeam damages', wp.rmb > 0, 'dealt ' + wp.rmb); check('(a) melee (enemies._damage path) damages', wp.melee > 0, 'dealt ' + wp.melee);
  // death + bar
  const dead = await page.evaluate((id) => {
    V.dispose(); const b = V.spawn(id, { phase: 0 }); V.step(1);
    const s0 = V.state(); b.hp = b.maxHp * 0.01; b._dealt(0); V.lockPhase(-1);
    V.hold(0, true); let t = 0; while (b.alive && t < 20) { V.step(0.25); t += 0.25; } V.hold(0, false); V.step(0.5);
    const bar = document.getElementById('vilBar');
    return { bar0: s0.bar, alive: b.alive, t, done: [...V.done], events: [...V.events], barDisplay: bar.style.display, listed: V.enemies.list.includes(b.c), cHealth: b.c.health };
  }, vil);
  console.log('death', JSON.stringify(dead));
  check('(c) bar visible while alive', dead.bar0?.display === 'block', JSON.stringify(dead.bar0));
  check('(c) boss dies at 0 HP and bar hides', !dead.alive && dead.barDisplay === 'none' && dead.done.includes('death') && dead.events.includes('defeat'), `t=${dead.t}s events=${dead.events}`);
  // flee path
  const fl = await page.evaluate((id) => {
    V.dispose(); V.flyY = 60; const b = V.spawn(id, { phase: 1, fleeable: true }); V.step(1); b.hp = b.maxHp * 0.07; b._dealt(0); V.hold(0, true);
    let t = 0; while (!b.fled && t < 45) { V.step(0.25); t += 0.25; } const fledAt = t; V.hold(0, false);
    const tag = V.state().bar.st; t = 0; while (!V.bossFled && t < 12) { V.step(0.25); t += 0.25; }
    return { fled: b.fled, tag, gone: V.bossFled, hp: Math.round(b.hp), events: [...V.events] };
  }, vil);
  console.log('flee', JSON.stringify(fl));
  check('(c) fleeable boss retreats (RETREATING, onFlee)', fl.fled && fl.gone && fl.tag === 'RETREATING', JSON.stringify(fl));
}
if (errs.length) { console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 10).join('\n')); R.push(false); }
await browser.close();
console.log(R.every(Boolean) ? 'ALL PASS' : 'SOME FAIL');
process.exit(R.every(Boolean) ? 0 : 1);

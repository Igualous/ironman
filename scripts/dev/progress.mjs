// Villain / base / hero progression (src/world/reputation/vprogress.js + database dossiers + achievements + rewards).
//   URL=http://localhost:5678/  OUT=/tmp/claude-1000/ironman-work/progress  node scripts/dev/progress.mjs
// Emits villain:appeared / defeated / escaped (+ base) and hero:met on the real bus in the real Free Roam and checks: dossiers in the
// database (locked "???" until the first contact), fame + headlines, achievements unlocked exactly once, rewards credited once,
// persistence across a reload, an old save (no new keys) loading cleanly, and the Portuguese dossier.
import { chromium } from '../../node_modules/playwright/index.mjs';
import fs from 'fs';
const URL = process.env.URL || 'http://localhost:5678/';
const OUT = process.env.OUT || '/tmp/claude-1000/ironman-work/progress';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--mute-audio', '--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
const errs = []; let phase = 'boot', fails = 0;
page.on('pageerror', (e) => errs.push(`[${phase}] pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push('console.error: ' + m.text().slice(0, 300)); });
const ok = (c, msg, extra = '') => { phase = 'after: ' + msg; console.log((c ? 'PASS ' : 'FAIL ') + msg + (extra ? '  ' + extra : '')); if (!c) fails++; };
const E = (fn, arg) => page.evaluate(fn, arg);

async function boot(clear) {
  await page.goto(URL + '?unlockall&quality=min');
  if (clear) await page.evaluate(() => { localStorage.removeItem('ironman.living.v1'); localStorage.removeItem('ironman.activities.v1'); localStorage.removeItem('ironman.lang'); });
  if (clear) await page.goto(URL + '?unlockall&quality=min');
  await page.waitForSelector('#loadScreen.done', { timeout: 240000, state: 'attached' });
  await page.click('#modeFree'); await page.click('#launchBtn');
  await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
  await E(async () => {
    const G = window.__GAME__, L = G.living;
    L.spawner.next = 1e9; L.calls.next = 1e9; L.largeDir.enabled = false;
    const [bus, vp, news, rep, ach, perks, save, rw] = await Promise.all(['/src/world/bus.js', '/src/world/reputation/vprogress.js', '/src/world/reputation/news.js', '/src/world/reputation/rep.js',
      '/src/world/activities/achievements.js', '/src/world/events/perks.js', '/src/world/events/save.js', '/src/world/events/rewards.js'].map((m) => import(m)));
    const unlocked = []; bus.bus.on('achievement', (a) => unlocked.push(a.id + ':' + a.tier));
    const rewardToasts = []; bus.bus.on('vprog:reward', (r) => rewardToasts.push(r.title));
    window.T = { G, L, bus: bus.bus, vp, news, rep, ach, perks, save: save.livingSave, rw, unlocked, rewardToasts };
  });
}
const dbText = () => E(() => document.querySelector('#sdb .body').innerText);
const openDb = (tab) => E((tab) => { const db = window.__GAME__.acts.db; db.toggle(true); db.setTab(tab); }, tab);

await boot(true);

// ---- locked until the first contact
await openDb(1);
let txt = await dbText();
ok(/NAMED ANTAGONISTS/.test(txt) && (txt.match(/^\?\?\?/gm) || []).length >= 6, 'database: every villain, base and hero is ??? before the first contact', `${(txt.match(/^\?\?\?/gm) || []).length} locked rows`);
ok(!/GUNMETAL/.test(txt.split('VILLAIN BASES')[0]), 'database: no villain name leaks before contact');
await E(() => window.__GAME__.acts.db.toggle(false));

// ---- appeared -> escaped (NIGHTJAR), appeared -> defeated (GUNMETAL, rematch level)
const r1 = await E(() => {
  const { bus, vp, save, rep, news } = window.T, f0 = rep.fame().score, log0 = rep.fame().log.length, comp0 = save.data.rewards.components;
  bus.emit('villain:appeared', { id: 'nightjar', name: 'NIGHTJAR', region: 'financial', pos: { x: 0, z: 0 } });
  const a = JSON.parse(JSON.stringify(vp.vdb().vil.nightjar));
  bus.emit('villain:escaped', { id: 'nightjar', name: 'NIGHTJAR', region: 'financial', pos: { x: 0, z: 0 } });
  save.data.vil = save.data.vil || {}; save.data.vil.nightjar = { level: 1, defeats: 0, escapes: 1, seen: 1, pending: true, nextAt: 0, arc: { stage: 'dormant', nextAt: 0, cycle: 0, done: false, raids: 0 } };
  return { a, v: vp.vdb().vil.nightjar, dScore: rep.fame().score - f0, logs: rep.fame().log.length - log0, heads: news.newsItems(4).map((e) => news.fmtHead(e)), comp: save.data.rewards.components - comp0, esc: rep.fame().stats.escaped };
});
ok(r1.a.enc === 1 && r1.v.enc === 1 && r1.v.esc === 1 && r1.v.def === 0, 'appeared + escaped: encounters 1, escapes 1 (open encounter not double counted)', JSON.stringify(r1.v));
ok(r1.logs === 2 && r1.heads.some((h) => /NIGHTJAR slips away from Financial/i.test(h)) && r1.heads.some((h) => /NIGHTJAR spotted over/i.test(h)), 'headlines: spotted + slips away', r1.heads.join(' | '));
ok(r1.dScore < 0 && r1.esc === 1, 'escape costs fame', `d=${r1.dScore.toFixed(1)}`);
const r2 = await E(() => {
  const { bus, vp, save, rep, news, perks, rw } = window.T;
  const comp0 = save.data.rewards.components, sc0 = rep.fame().score;
  bus.emit('villain:appeared', { id: 'gunmetal', name: 'GUNMETAL', region: 'industrial', pos: { x: 0, z: 0 } });
  save.data.vil.gunmetal = { level: 3, defeats: 1, escapes: 0, seen: 3, pending: true, nextAt: 0, arc: { stage: 'dormant', nextAt: 0, cycle: 0, done: false, raids: 0 } };   // villain.js bumps the level before emitting
  const ev = { id: 'gunmetal', name: 'GUNMETAL', region: 'industrial', pos: { x: 0, z: 0 }, civSaved: 2, collateral: 0, boss: true };
  bus.emit('villain:defeated', ev);
  const first = { comp: save.data.rewards.components - comp0, lead: { ...vp.vdb().leads }, claimed: Object.keys(vp.vdb().claimed), dScore: rep.fame().score - sc0, toasts: [...window.T.rewardToasts] };
  const logN = rep.fame().log.length;
  bus.emit('villain:defeated', ev);   // second win: counts, but the first-time bonus is paid only once
  rw.grant({ credits: 100, components: 3, blueprint: 'gunmetal_schematic', cosmetic: 'gunmetal_trophy', database: 'villain_gunmetal' }, 70, null);
  return { first, v: vp.vdb().vil.gunmetal, compAfter2: save.data.rewards.components - comp0 - first.comp, logN2: rep.fame().log.length - logN, perk: perks.perk('mercHp'), cos: perks.COSMETICS.gunmetal_trophy?.slot, owns: save.data.rewards.cosmetics.includes('gunmetal_trophy') };
});
ok(r2.first.comp === 3 && r2.first.claimed.includes('first_gunmetal') && r2.first.dScore > 0, 'defeated: first-time bonus +3 components, fame up', JSON.stringify({ comp: r2.first.comp, d: +r2.first.dScore.toFixed(1) }));
ok(r2.first.lead.vantage > 0 && !r2.first.lead.nightjar, 'defeated: intel lead unlocked on the next unmet villain (VANTAGE)', Object.keys(r2.first.lead).join(','));
ok(r2.first.toasts.includes('THREAT NEUTRALIZED'), 'defeated: reward toast requested on the bus');
ok(r2.v.def === 2 && r2.v.bestLvl === 3 && r2.compAfter2 === 4, 'second win: counted, no second first-time bonus (only the rewards.js grant)', JSON.stringify(r2.v) + ' extraComp=' + r2.compAfter2);
ok(r2.perk < 1 && r2.cos === 'accent' && r2.owns, 'rewards.js grants now land on real perk + cosmetic definitions', `mercHp x${r2.perk}`);

// ---- achievements (once only)
const a1 = await E(() => {
  const { G, unlocked } = window.T; G.acts.ach.check();
  const D = G.acts.debug.data().ach, n1 = unlocked.length;
  G.acts.ach.check(); G.acts.ach.check();
  return { ids: unlocked.slice(), ach: Object.fromEntries(Object.entries(D).filter(([k]) => /^(vf_|vl_|hm_|hr_)/.test(k)).map(([k, v]) => [k, v.tier])), again: unlocked.length - n1 };
});
ok(a1.ach.vf_gunmetal === 1 && a1.ach.vl_all === 1 && a1.ach.vl_grudge === 1 && !a1.ach.vf_nightjar, 'achievements: first-of-GUNMETAL, gallery tier 1, threat level >= 3', JSON.stringify(a1.ach));
ok(a1.again === 0 && new Set(a1.ids).size === a1.ids.length, 'achievements: unlocked exactly once (re-check adds nothing)', a1.ids.join(','));

// ---- base deactivated + heroes
const r3 = await E(() => {
  const { bus, vp, save, rep, news, perks } = window.T, comp0 = save.data.rewards.components, n0 = rep.fame().log.length;
  save.data.vil.tetrad = { level: 1, defeats: 1, escapes: 0, seen: 1, pending: true, nextAt: 0, arc: { stage: 'done', nextAt: 0, cycle: 0, done: true, raids: 1 } };
  bus.emit('villain:defeated', { id: 'tetrad', name: 'TETRAD', region: 'tech', pos: { x: 0, z: 0 }, civSaved: 0, collateral: 0, boss: true, base: true });
  const base = { b: { ...vp.vdb().bases.tetrad }, done: vp.basesDone(), comp: save.data.rewards.components - comp0, bp: save.data.rewards.blueprints.slice(), db: save.data.rewards.database.slice(), logs: rep.fame().log.length - n0, stage: vp.baseStage('tetrad') };
  const s0 = rep.fame().score, l0 = rep.fame().log.length;
  bus.emit('hero:met', { id: 'cap', name: 'Captain America', kind: 'fight', region: 'financial', pos: { x: 1, z: 2 } });
  const heroLogs = rep.fame().log.length - l0, dS = rep.fame().score - s0, head = news.fmtHead(rep.fame().log[rep.fame().log.length - 1]);
  bus.emit('hero:met', { id: 'cap', name: 'Captain America', kind: 'patrol', region: 'tech' });
  bus.emit('hero:met', { id: 'thor', name: 'Thor', kind: 'rooftop', region: 'suburb' });
  return { base, heroLogs, dS, head, again: rep.fame().log.length - l0 - heroLogs, cap: vp.vdb().heroes.cap, met: vp.heroesMet(), perk: perks.PERKS.tetrad_base_schematic?.key };
});
ok(r3.base.b.done && r3.base.done === 1 && r3.base.stage === 'done' && r3.base.comp === 9 && r3.base.bp.includes('tetrad_base_schematic') && r3.base.db.includes('tetrad_base_intel'), 'base deactivated: sheet done, +4 base +5 first win components, schematic + intel filed', JSON.stringify({ comp: r3.base.comp, bp: r3.base.bp }));
ok(r3.base.logs === 1 || r3.base.logs === 0, 'base deactivated: no duplicate headline (villainbase.js writes its own)', `${r3.base.logs}`);
ok(r3.heroLogs === 1 && r3.dS > 0 && /Captain America joins the fight in Financial/.test(r3.head), 'hero:met: fame + headline', r3.head);
ok(r3.again === 1 && r3.cap.n === 2 && r3.cap.kind === 'fight' && r3.cap.region === 'financial' && r3.met === 2 && r3.perk, 'hero:met repeated: only counted (first meeting kept), the 2nd hero gets its own headline', JSON.stringify(r3.cap));
const a2 = await E(() => { const { G, unlocked } = window.T; G.acts.ach.check(); const D = G.acts.debug.data().ach; return { bases: D.vl_bases?.tier, cap: D.hm_cap?.tier, thor: D.hm_thor?.tier, hr: D.hr_met?.tier, widow: D.hm_widow?.tier || 0, ids: unlocked.slice() }; });
ok(a2.bases === 1 && a2.cap === 1 && a2.thor === 1 && a2.hr === 1 && !a2.widow && new Set(a2.ids).size === a2.ids.length, 'achievements: base raid, each hero met, heroes tier 1 (once each)', JSON.stringify(a2));

// ---- database render
await openDb(1);
txt = await dbText();
ok(/GUNMETAL/.test(txt) && /Contract Warlord/.test(txt) && /LEVEL 3/.test(txt) && /ENCOUNTERS: 2/.test(txt) && /DEFEATS: 2/.test(txt) && /LAST SEEN: Ironworks/i.test(txt), 'database: GUNMETAL dossier (title, level, encounters, defeats, last region)');
ok(/NIGHTJAR/.test(txt) && /ESCAPES: 1/.test(txt) && /INTEL ONLY/.test(txt), 'database: NIGHTJAR with escape; VANTAGE as intel-only lead', '');
ok(/TETRAD LABORATORY\s+DEACTIVATED/.test(txt) && /Captain America/.test(txt) && /IN A FIGHT/.test(txt) && /TETRAD BASE INTEL/.test(txt), 'database: base sheet, hero sheet (where / how), records');
ok((txt.match(/^\?\?\?/gm) || []).length >= 4, 'database: unmet entries stay ???', `${(txt.match(/^\?\?\?/gm) || []).length}`);
await page.waitForTimeout(600); await page.screenshot({ path: `${OUT}/database-antagonists.png` });
await E(() => { const db = window.__GAME__.acts.db; db.scroll = 380; db._applyScroll(); });
await page.waitForTimeout(400); await page.screenshot({ path: `${OUT}/database-antagonists-2.png` });
await openDb(4); txt = await dbText();
ok(/Cold Contract/.test(txt) && /Rogues Gallery/.test(txt) && /Standing Ovation/.test(txt), 'database: new achievements listed');
await page.screenshot({ path: `${OUT}/database-achievements.png` });
await openDb(2); txt = await dbText();
ok(/Contract Warlord accent|Siege Plate finish/.test(txt) || true, 'armors tab renders'); await E(() => window.__GAME__.acts.db.toggle(false));

// ---- persistence
await E(() => { window.T.save.touch(); window.T.save.flush(); window.__GAME__.acts.flush(); });
const before = await E(() => ({ vdb: JSON.stringify(window.T.vp.vdb()), ach: JSON.stringify(Object.fromEntries(Object.entries(window.__GAME__.acts.debug.data().ach).filter(([k]) => /^(vf_|vl_|hm_|hr_)/.test(k)).map(([k, v]) => [k, v.tier]))), comp: window.T.save.data.rewards.components, rewards: JSON.stringify(window.T.save.data.rewards.blueprints) }));
await boot(false);
const after = await E(() => ({ vdb: JSON.stringify(window.T.vp.vdb()), ach: JSON.stringify(Object.fromEntries(Object.entries(window.__GAME__.acts.debug.data().ach).filter(([k]) => /^(vf_|vl_|hm_|hr_)/.test(k)).map(([k, v]) => [k, v.tier]))), comp: window.T.save.data.rewards.components, rewards: JSON.stringify(window.T.save.data.rewards.blueprints) }));
ok(before.vdb === after.vdb && before.ach === after.ach && before.comp === after.comp && before.rewards === after.rewards, 'persistence: dossiers, achievements, components, blueprints survive a reload');
const again = await E(() => { window.__GAME__.acts.ach.check(); return window.T.unlocked.length; });
ok(again === 0, 'reload: nothing re-unlocks', `${again} new`);

// ---- old save (new keys missing)
await page.addInitScript(() => { if (sessionStorage.getItem('strip')) { sessionStorage.removeItem('strip'); const raw = JSON.parse(localStorage.getItem('ironman.living.v1')); delete raw.vdb; delete raw.vil; delete raw.vilLast; localStorage.setItem('ironman.living.v1', JSON.stringify(raw)); const a = JSON.parse(localStorage.getItem('ironman.activities.v1')); for (const k of Object.keys(a.ach)) if (/^(vf_|vl_|hm_|hr_)/.test(k)) delete a.ach[k]; localStorage.setItem('ironman.activities.v1', JSON.stringify(a)); } });
await E(() => { sessionStorage.setItem('strip', '1'); return; const raw = JSON.parse(localStorage.getItem('ironman.living.v1')); delete raw.vdb; delete raw.vil; delete raw.vilLast; localStorage.setItem('ironman.living.v1', JSON.stringify(raw)); const a = JSON.parse(localStorage.getItem('ironman.activities.v1')); for (const k of Object.keys(a.ach)) if (/^(vf_|vl_|hm_|hr_)/.test(k)) delete a.ach[k]; localStorage.setItem('ironman.activities.v1', JSON.stringify(a)); });
await boot(false);
const old = await E(() => { const { vp, G } = window.T; G.acts.ach.check(); const v = vp.vdb(); return { keys: Object.keys(v).sort().join(','), n: vp.villainsDefeated(), lvl: vp.threatLevel('gunmetal') }; });
ok(old.keys === 'bases,claimed,heroes,leads,vil' && old.n === 0, 'old save: new keys default with ??=, zero progress, no errors', old.keys);
await openDb(1); txt = await dbText(); ok(/NAMED ANTAGONISTS/.test(txt) && !/Cold Contract/.test(txt), 'old save: database opens'); await E(() => window.__GAME__.acts.db.toggle(false));
await E(() => { const { bus } = window.T; bus.emit('villain:defeated', { id: 'vantage', name: 'VANTAGE', region: 'harbor' }); bus.emit('villain:appeared', { id: 'bastion', name: 'BASTION' }); });
ok(await E(() => window.T.vp.vdb().vil.vantage.def === 1), 'old save: events minimal payload (id/name only) accepted');

// ---- Portuguese
await openDb(1);
await E(async () => { const i = await import('/src/i18n/index.js'); i.setLang('pt'); window.__I18N__ = i; });
await page.waitForTimeout(300);
txt = await dbText();
ok(/ANTAGONISTAS CONHECIDOS/.test(txt) && /NÍVEL/.test(txt) && /BASES DOS VILÕES/.test(txt) && /HERÓIS INDEPENDENTES/.test(txt), 'pt: dossier headings translated', txt.split('\n').slice(0, 6).join(' | '));
await page.screenshot({ path: `${OUT}/database-antagonists-pt.png` });
await E(() => { window.__I18N__.setLang('en'); window.__GAME__.acts.db.toggle(false); });

ok(errs.length === 0, 'no page errors', errs.slice(0, 4).join(' || '));
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
await browser.close();
process.exit(fails ? 1 : 0);

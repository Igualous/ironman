// Dev: ground LMB combo test + contact-sheet frames (dev/abilities.html — the
// real Player + WeaponSystem on a stub world with a dummy 1.6 m ahead).
//   SUIT=mk3 ABIL_URL=http://localhost:5676/ node scripts/dev/combo.mjs [outDir]
// Asserts: the 8 steps run in order with damage + knockback, the palm repulsor
// fires on steps 4 and 8 (1 + 2 bolts), the chain restarts after the window,
// flight LMB still fires the repulsor, G/Z/X/B do nothing, Q / R / take-off
// cancel, RMB charges the unibeam. Frames: one contact-sheet per suit at
// <outDir>/<suit>-sheetN.png (SHOTS=0 skips them).
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const out = process.argv[2] || '/tmp/claude-1000/ironman-work/combo';
fs.mkdirSync(out, { recursive: true });
const suit = process.env.SUIT || 'mk3';
const shots = process.env.SHOTS !== '0';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: Number(process.env.W || 1000), height: Number(process.env.H || 520) } });
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' | ')));
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push('console: ' + m.text()); });
await page.goto((process.env.ABIL_URL || 'http://localhost:5676/') + 'dev/abilities.html?' + new URLSearchParams({ suit, q: 'high', combo8: 1 }));
await page.waitForFunction(() => window.ready, null, { timeout: 120000 });

const results = [];
const check = (name, ok, info) => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, info !== undefined ? JSON.stringify(info) : ''); };
const ev = (fn, arg) => page.evaluate(fn, arg);

// ---- 1. the chain, clicked in rhythm ----
const EXPECT = ['jab', 'cross', 'hookStep', 'palm', 'frontStep', 'sideSlide', 'roundHop', 'finale'];
await ev(() => {
  const B = window.B;
  B.reset = () => { B.P.combat.cancel(); B.step(0.8); };
  window.D = B.dummy(0, 0, -1.6, 'ground');
  window.D.health = window.D.maxHealth = 1e6;
  window.place = (gap = 0.6 + (B.P.def.stats.scale || 1)) => { const p = B.P.position, d = window.D; d.position.set(p.x, 1.5, p.z - gap); d.feet?.set(p.x, 0, p.z - gap); d.vel.set(0, 0, 0); d.tilt = 0; d.group.rotation.x = 0; };
});
const run = await ev(async (gap) => {
  const B = window.B, P = B.P, C = P.combat, D = window.D;
  const kinds = [], hits = [], sheet = [];
  let lastKind = null, contacts = C.stats.contacts, dmg0 = D.dmg;
  const palm0 = B.W.palmStats.shots; P.energy = 100;
  const palmAt = [];
  const EXP = ['jab', 'cross', 'hookStep', 'palm', 'frontStep', 'sideSlide', 'roundHop', 'finale'];
  for (let click = 0; click < 8; click++) {
    window.place();   // knocked-away dummy comes back (relative to the player)
    let seen = false;
    // click every 0.1 s (a held-rhythm player) until this step starts, then ride it out until the next one is wanted
    for (let f = 0; f < 240 && !seen; f++) {
      if (f % 6 === 0) B.press(0);
      B.step(1 / 60);
      const k = C.act?.kind ?? null;
      if (k === EXP[click]) seen = true;
      if (k && k !== lastKind) kinds.push(k + '#' + click);
      lastKind = k;
      if (C.stats.contacts !== contacts) { contacts = C.stats.contacts; hits.push(1); }
      const ps = B.W.palmStats.shots; if (ps !== (palmAt._last ?? palm0)) { palmAt.push({ kind: k, shots: ps }); palmAt._last = ps; }
    }
    // let it play ~gap seconds (no clicks), watching contacts and palm shots
    for (let f = 0; f < Math.round(gap * 60); f++) {
      B.step(1 / 60);
      const k = C.act?.kind ?? null;
      if (k && k !== lastKind) kinds.push(k + '#' + click);
      lastKind = k;
      if (C.stats.contacts !== contacts) { contacts = C.stats.contacts; hits.push(1); }
      const ps = B.W.palmStats.shots; if (ps !== (palmAt._last ?? palm0)) { palmAt.push({ kind: k, shots: ps }); palmAt._last = ps; }
    }
  }
  // let the last strike finish
  for (let f = 0; f < 150; f++) { window.place(); B.step(1 / 60); if (C.stats.contacts !== contacts) contacts = C.stats.contacts; const ps = B.W.palmStats.shots; if (ps !== (palmAt._last ?? palm0)) { palmAt.push({ kind: C.act?.kind ?? null, shots: ps }); palmAt._last = ps; } }
  return { kinds, sheet, palmAt, dmg: D.dmg - dmg0, knocks: D.knocks.length, palmShots: B.W.palmStats.shots - palm0, log: B.log.filter((l) => l.ev === 'punch') };
}, Number(process.env.GAP || 0.42));
console.log('kinds', run.kinds.join(' '));
const seq = run.kinds.map((s) => s.split('#')[0]);
check('chain visits all 8 steps in order', JSON.stringify(seq.filter((k, i) => EXPECT.includes(k) && (i === 0 || k !== seq[i - 1]))) === JSON.stringify(EXPECT), seq);
check('every step connected (onPunch n>=1)', run.log.length >= 8 && run.log.slice(0, 8).every((l) => l.n >= 1), run.log.map((l) => l.kind + ':' + l.n));
check('damage applied', run.dmg > 8 * 40, { dmg: +run.dmg.toFixed(0) });
check('knockback applied', run.knocks >= 8, { knocks: run.knocks });
check('palm repulsor fires: 1 bolt on step 4 + 2 on step 8', run.palmShots === 3 && run.palmAt[0]?.kind === 'palm' && run.palmAt[run.palmAt.length - 1]?.kind === 'finale', run.palmAt);

// ---- 2. window expiry restarts the chain ----
const restart = await ev(() => { const B = window.B, C = B.P.combat; B.step(1.0); window.place(); const before = C.comboStep; B.press(0); B.step(0.1); return { before, kind: C.act?.kind }; });
check('chain restarts after the window', restart.before === 0 && restart.kind === 'jab', restart);
await ev(() => { window.B.step(1.5); });

// ---- 3. G / Z / X / B do nothing ----
const keysRes = await ev(() => {
  const B = window.B, C = B.P.combat, acted = [];
  const c0 = C.stats.contacts;
  for (const code of ['KeyG', 'KeyZ', 'KeyX', 'KeyB']) {
    window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    B.key(code); B.step(0.3);
    if (C.act) acted.push(code);
  }
  return { acted, contacts: C.stats.contacts - c0 };
});
check('G/Z/X/B inert', keysRes.acted.length === 0 && keysRes.contacts === 0, keysRes);

// ---- 4. cancels ----
const cancels = await ev(() => {
  const B = window.B, C = B.P.combat, K = ['jab', 'cross', 'hookStep', 'palm', 'frontStep', 'sideSlide', 'roundHop', 'finale'], R = {};
  const startChain = (n) => { B.step(1.5); for (let i = 0; i < n; i++) { B.press(0); B.step(0.18); } };
  startChain(2); R.qBefore = C.act?.kind; B.key('KeyQ'); B.step(1 / 60); R.qAfter = C.act?.kind ?? null; R.qStep = C.comboStep;
  B.step(1.2);
  startChain(2); R.rBefore = C.act?.kind; B.hold('KeyR', true); B.step(1 / 30); R.rAfter = C.act?.kind ?? null; R.guard = C.guard; B.hold('KeyR', false);
  B.step(1.2);
  startChain(1); B.step(0.1); R.tBefore = C.act?.kind; B.P._takeOff(); B.step(1 / 60); R.tAfter = C.act?.kind ?? null;
  B.P.grounded = true; B.P.group.position.y = 0; B.P.velocity.set(0, 0, 0); B.step(1.0);
  return { R, K };
});
const R = cancels.R;
check('Q cancels the combo', R.qBefore && (R.qAfter === null || !cancels.K.includes(R.qAfter)) && R.qStep === 0, R);
check('R cancels the combo', R.rBefore && R.rAfter === null && R.guard, R);
check('take-off aborts the combo', R.tBefore && R.tAfter === null, R);

// ---- 5. RMB: unibeam starts once the current strike is past its contact ----
const rmb = await ev(() => {
  const B = window.B, C = B.P.combat;
  B.step(1.5); B.P.energy = 100;
  B.press(0); B.step(0.05); B.hold(2, true);
  const early = B.W.beam.state;
  let when = null;
  for (let f = 0; f < 90 && when === null; f++) { B.step(1 / 60); if (B.W.beam.state !== 'idle') when = { t: f / 60 + 0.05, actT: C.act ? +C.act.t.toFixed(2) : null }; }
  B.hold(2, false); B.step(1.5);
  return { early, when };
});
check('RMB: unibeam starts after the current strike (not before)', rmb.early === 'idle' && rmb.when !== null, rmb);

// ---- 6. flight: LMB is still the repulsor ----
const fly = await ev(() => {
  const B = window.B, C = B.P.combat;
  B.step(1.0); B.fly(14); B.step(0.3);
  const c0 = C.stats.contacts, p0 = B.W.palmStats.shots;
  const e0 = B.P.energy;
  B.press(0);
  const bolts = B.W.bolts.filter((b) => b.life > 0).length;
  return { bolts, act: C.act?.kind ?? null, contacts: C.stats.contacts - c0, palm: B.W.palmStats.shots - p0, energy: +(e0 - B.P.energy).toFixed(2), fireTimer: +B.W.fireTimer.toFixed(2) };
});
check('flight LMB fires a repulsor bolt, no melee', fly.bolts >= 1 && fly.act === null && fly.contacts === 0 && fly.palm === 0, fly);
await ev(() => { const B = window.B; B.P.grounded = true; B.P.group.position.y = 0; B.P.velocity.set(0, 0, 0); B.step(1.0); });

// ---- 7. contact sheets: one frame at every contact (+ wind-up), 2 views ----
if (shots) {
  await ev(() => { const B = window.B; B.step(1.5); window.place(); window.D.tilt = 0; window.D.group.rotation.x = 0; });
  const files = [];
  for (let i = 0; i < 8; i++) {
    // click, then advance until this step's contact frame
    await ev((first) => {
      const B = window.B, C = B.P.combat;
      window.place();
      B.press(0);
      const c0 = C.stats.contacts;
      for (let f = 0; f < 90 && C.stats.contacts === c0; f++) B.step(1 / 60);
      B.step(0.045);   // a hair past contact: hit-stop frame
    }, i === 0);
    await ev(() => window.B.render(['side', 'q34'], { dist: 5.2, h: 1.1, look: 0.9 }));
    const f = `${out}/${suit}-f${i}.png`;
    await page.screenshot({ path: f });
    files.push(f);
    // let the strike play out to its cancel window, then click the next in rhythm
    await ev(() => { const C = window.B.P.combat; for (let f = 0; f < 90 && C.act && !C._canCancel(); f++) window.B.step(1 / 60); window.B.step(0.1); });
  }
  const py = `
import sys
from PIL import Image, ImageDraw
files=sys.argv[2:]; out=sys.argv[1]
for n in range(0,len(files),4):
    ims=[Image.open(f) for f in files[n:n+4]]
    w,h=ims[0].size
    sh=Image.new('RGB',(w,h*len(ims)))
    for i,im in enumerate(ims):
        sh.paste(im,(0,i*h)); ImageDraw.Draw(sh).text((6,i*h+4),'step %d'%(n+i+1),fill=(255,255,0))
    sh.save('%s-sheet%d.png'%(out,n//4+1))
`;
  execFileSync('python3', ['-I', '-c', py, `${out}/${suit}`, ...files]);
  console.log('sheets', `${out}/${suit}-sheet1.png`, `${out}/${suit}-sheet2.png`);
}
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 10).join('\n'));
await browser.close();
const pass = results.filter(Boolean).length;
console.log(`RESULT ${pass}/${results.length}${errs.length ? ' (page errors)' : ''}`);
process.exit(pass === results.length && !errs.length ? 0 : 1);

// Mission mix + ring-course checks (needs the game: vite dev server running).
//   npx vite --port 5681 &   GAME_URL=http://localhost:5681/ node scripts/dev/missionmix.mjs
//   BOARDS=1000 COURSES=500
// (a) rolls BOARDS catalog boards with the real _rollBoard and compares with the old uniform shuffle;
// (b) generates COURSES ring courses and checks N <= 40, share in 10-25 and clearance from buildings.
import { chromium } from 'playwright';

const BOARDS = +(process.env.BOARDS || 1000), COURSES = +(process.env.COURSES || 500);
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto((process.env.GAME_URL || 'http://localhost:5681/') + '?unlockall&quality=high', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 240000 });
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(4000);

const res = await page.evaluate(async ({ BOARDS, COURSES }) => {
  const G = window.__GAME__, M = G.missions, L = G.living;
  const rp = await import('/src/world/events/ringpath.js');
  const reg = await import('/src/world/events/registry.js');
  const boards = [];
  const t0 = performance.now();
  for (let i = 0; i < BOARDS; i++) {
    M.board = []; M.accepted = null; M._activeEntry = null;
    M._rollBoard();
    boards.push(M.board.map((e) => ({ cat: e.cat, id: e.kind === 'contract' ? 'c:' + e.title : e.type, region: e.region })));
  }
  const rollMs = (performance.now() - t0) / BOARDS;
  // legacy: uniform shuffle, <=2 per category (location-free replica of the old _rollBoard)
  const pool = M.missions.map((m) => ({ cat: 'contract', id: 'c:' + m.title }));
  for (const def of reg.spawnableTypes()) if (def.pickLocation && def.scale !== 'large' && def.id !== 'villain' && !(def.gate && !def.gate(L))) pool.push({ cat: def.category, id: def.id });
  const legacy = [];
  for (let b = 0; b < BOARDS; b++) {
    const a = pool.slice(); for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; }
    const bd = [], pc = {};
    for (const c of a) { if (bd.length >= 7) break; if ((pc[c.cat] || 0) >= 2) continue; pc[c.cat] = (pc[c.cat] || 0) + 1; bd.push(c); }
    legacy.push(bd);
  }
  const stats = (bs) => {
    const cats = {}; let offers = 0, dup = 0, maxP = 0, maxC = 0, sameRegion = 0;
    for (const b of bs) {
      const seen = new Set(), pc = {};
      for (const e of b) { offers++; cats[e.cat] = (cats[e.cat] || 0) + 1; pc[e.cat] = (pc[e.cat] || 0) + 1; if (seen.has(e.id)) dup++; seen.add(e.id); }
      maxP = Math.max(maxP, pc.pursuit || 0); maxC = Math.max(maxC, pc.challenge || 0);
    }
    return { offers, pct: Object.fromEntries(Object.entries(cats).sort().map(([k, v]) => [k, +(100 * v / offers).toFixed(1)])), dup, maxPursuit: maxP, maxChallenge: maxC, avgSize: +(offers / bs.length).toFixed(2) };
  };
  // (b) ring courses
  const world = G.world, N = [], bad = { clearance: 0, inSolid: 0, nOver: 0 }, lens = [];
  let courses = 0;
  for (let i = 0; courses < COURSES && i < COURSES * 4; i++) {
    const nodes = world.layout.nodes, n0 = nodes[(Math.random() * nodes.length) | 0];
    if (Math.abs(n0.x) > 1500 || n0.z < -1000 || n0.z > 1800) continue;
    const n = rp.sampleRingCount();
    const path = rp.genRingPath([n0.x, world.groundHeight(n0.x, n0.z) + 62, n0.z], { n, world });
    courses++; N.push(path.length); if (path.length > rp.MAX_RINGS) bad.nOver++;
    if (rp.violation(world, path) > 0.5) bad.clearance++;
    let hit = false;
    for (let k = 0; k < path.length && !hit; k++) {
      const a = path[k], b = path[k + 1] || a;
      for (let t = 0; t <= 1 && !hit; t += 0.1) {
        const p = { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, z: a[2] + (b[2] - a[2]) * t };
        if (world.pointInSolid(p)) hit = true;
      }
    }
    if (hit) bad.inSolid++;
  }
  const inBand = N.filter((n) => n >= 10 && n <= 25).length, ext = N.filter((n) => n >= 30).length;
  return { rollMs: +rollMs.toFixed(2), now: stats(boards), legacy: stats(legacy), rings: { courses, maxN: Math.max(...N), pctBand: +(100 * inBand / N.length).toFixed(1), pctExt: +(100 * ext / N.length).toFixed(1), ...bad } };
}, { BOARDS, COURSES });

console.log(JSON.stringify(res, null, 1));
const cats = Object.keys({ ...res.now.pct, ...res.legacy.pct }).sort();
console.log('\ncat        before  after');
for (const c of cats) console.log(c.padEnd(11), String(res.legacy.pct[c] ?? 0).padStart(6), String(res.now.pct[c] ?? 0).padStart(6));
const checks = [
  ['pursuit <= 15% of offers', (res.now.pct.pursuit || 0) <= 15],
  ['challenge <= 15% of offers', (res.now.pct.challenge || 0) <= 15],
  ['0 duplicates per board', res.now.dup === 0],
  ['max pursuit/board <= 1, challenge <= 1', res.now.maxPursuit <= 1 && res.now.maxChallenge <= 1],
  ['ring N max <= 40', res.rings.maxN <= 40 && res.rings.nOver === 0],
  ['>= 80% of courses in 10-25', res.rings.pctBand >= 80],
  ['0 courses with a ring/leg inside a building', res.rings.inSolid === 0 && res.rings.clearance === 0],
  ['no page errors', errors.length === 0],
];
let fail = 0;
for (const [n, ok] of checks) { console.log(ok ? 'OK  ' : 'FAIL', n); if (!ok) fail++; }
if (errors.length) console.log(errors.slice(0, 5));
await browser.close();
process.exit(fail ? 1 : 0);

// Dev: every E/Q power through the real WeaponSystem on the combat bench.
//   node scripts/dev/powers.mjs      (ABIL_URL default http://localhost:5341/)
// For each (armor, slot, power): press the key, run 3 s with 3 dummies in front, report
// cast / cooldown / damage dealt / deployables / energy; and a Q-does-not-dodge check.
import { chromium } from 'playwright';
const url = process.env.ABIL_URL || 'http://localhost:5341/';
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const errs = [];
const cases = [
  ['mk7', 1, 'lockMissiles'], ['mk3', 1, 'heavyMissile'], ['mk2', 1, 'turrets'], ['mk6', 1, 'drones'],
  ['mk85', 1, 'field'], ['mk7', 1, 'shockwave'], ['hulkbuster', 1, 'heavyMissile'], ['hulkbuster', 0, 'slam'],
  ['mk50', 0, 'laserSpin'], ['mk85', 0, 'nanoCannon'], ['mk3', 0, 'missiles'], ['warmachine', 0, 'ordnance'],
  ['stealth', 0, 'blitz'], ['mk42', 0, 'gauntlet'], ['warmachine', 1, 'turrets'],
];
for (const [suit, slot, id] of cases) {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  page.on('pageerror', (e) => errs.push(`${suit}/${id}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errs.push(`${suit}/${id}: ${m.text()}`); });
  await page.goto(url + 'dev/abilities.html?suit=' + suit + '&q=min');
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  const r = await page.evaluate(async ([suit, slot, id]) => {
    const { P, W, step, loadout } = window.B;
    const set = loadout.set(suit, slot, id);
    window.B.fly(14);
    for (const [x, z] of [[0, -35], [6, -50], [-8, -45]]) window.B.dummy(x, 0, z, 'ground');
    window.B.dummy(10, 16, -60, 'drone');
    step(0.5);
    const yaw = P.yaw; void yaw;
    const key = slot ? 'KeyQ' : 'KeyE';
    const hp0 = P.health;
    const e0 = P.energy;
    window.B.key(key);
    const st1 = { castActive: !!W.abilities.active, cdQ: W.abilities.slots[1].cd, cdE: W.abilities.slots[0].cd };
    step(3.5);
    const vyMoved = P.position.toArray().map((v) => +v.toFixed(1));
    const dmg = window.B.enemies.list.map((e) => +e.dmg.toFixed(0));
    return { set, ...st1, ready: W.abilities.statusOf(slot).ready, cdAfter: +W.abilities.slots[slot].cd.toFixed(1), cdMax: W.abilities.slots[slot].cdMax, dmg, deploys: W.abilities.deploys.length, energySpent: +(e0 - P.energy).toFixed(1), pos: vyMoved, hpLost: +(hp0 - P.health).toFixed(1), flying: !P.grounded && !P.jumping };
  }, [suit, slot, id]);
  console.log(`${suit.padEnd(11)} ${slot ? 'Q' : 'E'} ${id.padEnd(13)}`, JSON.stringify(r));
  await page.close();
}
// Q no longer dodges
{
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  await page.goto(url + 'dev/abilities.html?suit=mk7&q=min');
  await page.waitForFunction(() => window.ready, null, { timeout: 120000 });
  const r = await page.evaluate(() => {
    const { P, step } = window.B;
    window.B.fly(14); step(0.3);
    const v0 = P.velocity.clone();
    window.B.hold('KeyA', true);
    window.B.key('KeyQ'); step(0.4);
    return { dodgeT: P.dodgeT, dodgeFn: P.dodge(1), lateralVel: +Math.abs(P.velocity.x - v0.x).toFixed(2), rollZ: +P.suit.root.rotation.z.toFixed(3), hasDodgeAction: typeof P.dodge };
  });
  console.log('Q dodge check', JSON.stringify(r));
  await page.close();
}
if (errs.length) console.log('ERRORS:\n' + [...new Set(errs)].slice(0, 12).join('\n'));
await browser.close();

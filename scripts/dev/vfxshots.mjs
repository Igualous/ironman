// VFX screenshots: node scripts/dev/vfxshots.mjs <url> <outPrefix>
import { chromium } from 'playwright';
const [, , URL_ = 'http://localhost:5611/', out = '/tmp/vfx'] = process.argv;
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
await ctx.addInitScript(() => { try { localStorage.setItem('ironman.quality', 'high'); } catch {} });
const page = await ctx.newPage();
await page.goto(URL_ + '?unlockall');
await page.waitForSelector('#loadScreen.done', { timeout: 300000, state: 'attached' });
await page.click('#modeFree'); await page.click('#launchBtn');
await page.waitForFunction(() => window.__GAME__?.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(2500);
const shots = [
  ['vfx-explosao-noite', 22, 'const p=P.position.clone().add(new THREE.Vector3(0,6,-60)); fx.explosion(p,1.6,true);'],
  ['vfx-explosao-dia', 13, 'const p=P.position.clone().add(new THREE.Vector3(0,5,-50)); fx.explosion(p,1.2,false);'],
  ['vfx-impacto', 22, 'const p=P.position.clone().add(new THREE.Vector3(0,2,-14)); for(let i=0;i<6;i++){fx.sparks(p.clone().add(new THREE.Vector3((i-3)*0.4,0,0)));} fx.dust(p,1);'],
  ['vfx-propulsor', 22, 'P.velocity.set(0,0,-60); P.boosting=true;'],
];
for (const [name, hours, code] of shots) {
  await page.evaluate(async ([hours, code]) => {
    const G = window.__GAME__, P = G.player, fx = G.fx;
    const THREE = G.camera.position.constructor === undefined ? null : (await import('/node_modules/three/build/three.module.js').catch(() => null));
    G.env.autoWeather = false; G.env.setWeather('clear'); G.env.hours = hours; G.env.timeScale = 0; G.env.advanceTime(0);
    P.position.set(-280, 40, -200); P.yaw = 0; P.pitch = 0.05; P.grounded = false;
    await new Promise((r) => setTimeout(r, 1500));
    const V3 = P.position.constructor;
    const T = { Vector3: V3 };
    new Function('P', 'fx', 'THREE', code)(P, fx, T);
    await new Promise((r) => setTimeout(r, 260));
  }, [hours, code]);
  await page.screenshot({ path: `${out}-${name.replace('vfx-', '')}.png` });
  console.log('shot', name);
}
await browser.close();

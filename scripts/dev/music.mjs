// Free Roam background music (YouTube playlist): player created on launch,
// playlist loaded, volume = master × music setting (low), ducks for JARVIS,
// pauses back in the menu. Needs network.
//   node scripts/dev/music.mjs
import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(process.env.GAME_URL || 'http://localhost:5199/', { waitUntil: 'load' });
await page.waitForSelector('#loadScreen.done', { timeout: 180000 });
const G = (f, a) => page.evaluate(f, a);
const ok = []; const check = (name, cond) => { ok.push(!!cond); console.log(cond ? 'OK  ' : 'FAIL', name); };
check('no playlist player in the menu', await G(() => !document.getElementById('bgMusic')));
await page.mouse.click(5, 5);   // first interaction (autoplay with sound)
await page.waitForTimeout(8000);
const mm = await G(async () => { const { menuMusic } = await import('/src/music.js'); const p = menuMusic.player; return { ready: menuMusic.ready, ps: p.getPlayerState?.(), id: p.getVideoData?.()?.video_id, vol: menuMusic.sent, dur: p.getDuration?.() }; });
console.log('menu:', mm);
check('menu theme playing (K3pnZQFxKq0)', mm.ready && mm.ps === 1 && mm.id === 'K3pnZQFxKq0' && mm.vol > 0 && mm.vol <= 21);
await G(async () => { const { menuMusic } = await import('/src/music.js'); const p = menuMusic.player; p.seekTo(p.getDuration() - 5, true); });
let lp = {};
for (let i = 0; i < 20; i++) {   // the seek near the end can buffer a while in headless
  await page.waitForTimeout(1000);
  lp = await G(async () => { const { menuMusic } = await import('/src/music.js'); const p = menuMusic.player; return { ps: p.getPlayerState(), t: p.getCurrentTime() }; });
  if (lp.ps === 1 && lp.t < 10) break;
}
console.log('after end:', lp);
check('menu theme loops', lp.ps === 1 && lp.t < 10);
await page.click('#modeFree'); await page.click('.suitCard:nth-child(1)'); await page.click('#launchBtn');
await page.waitForTimeout(15000);
check('menu theme paused in Free Roam', await G(async () => { const { menuMusic } = await import('/src/music.js'); return !menuMusic.active && menuMusic.player.getPlayerState() !== 1; }));
const st = await G(async () => { const { music } = await import('/src/music.js'); const p = music.player; return { ready: music.ready, n: p.getPlaylist?.()?.length, state: p.getPlayerState?.(), vol: p.getVolume?.(), sent: music.sent, title: p.getVideoData?.()?.title, tag: document.getElementById('nowPlaying').textContent }; });
console.log(st);
check('player ready with the playlist', st.ready && st.n > 0);
check('volume low (master 80% × music 25% ≈ 20)', st.sent > 0 && st.sent <= 21);
await G(async () => { const { settings } = await import('/src/settings.js'); settings.set('music', 0.1); });
await page.waitForTimeout(1500);
check('music slider changes the volume', (await G(async () => (await import('/src/music.js')).music.sent)) === 8);
await G(async () => { const { settings } = await import('/src/settings.js'); settings.set('music', 0.25); });
check('settings has a Music volume slider', await G(() => !!document.querySelector('#stVols input[data-v="music"]')));
await page.keyboard.press('Escape'); await page.waitForTimeout(400);
await G(() => document.querySelector('#pauseScreen [data-act="quit"], #quitBtn')?.click());
await page.waitForTimeout(1500);
const after = await G(async () => { const { music } = await import('/src/music.js'); return { gs: window.__GAME__.state, active: music.active, ps: music.player.getPlayerState() }; });
console.log(after);
if (after.gs === 'menu') check('paused back in the menu', !after.active && after.ps !== 1);
await page.waitForTimeout(5000);
const rm = await G(async () => { const { menuMusic } = await import('/src/music.js'); return { active: menuMusic.active, ps: menuMusic.player.getPlayerState(), vol: menuMusic.sent }; });
console.log('resume:', rm);
check('menu theme resumes in menu', rm.active && rm.ps === 1);
console.log(errors.length ? errors.join('\n') : 'no page errors');
console.log(`${ok.filter(Boolean).length}/${ok.length} passed`);
await browser.close();
process.exit(ok.every(Boolean) ? 0 : 1);

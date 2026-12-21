// Section 10: FPS with 3+ active occurrences vs the plain Free Roam
export default async ({ ok, E, page }) => {
  const meas = () => page.evaluate(() => new Promise((res) => { let n = 0, t0 = performance.now(), worst = 0, last = t0; const f = (t) => { n++; worst = Math.max(worst, t - last); last = t; if (t - t0 < 6000) requestAnimationFrame(f); else res({ fps: +(n / ((t - t0) / 1000)).toFixed(1), worstMs: Math.round(worst) }); }; requestAnimationFrame(f); }));
  const setup = (withEv) => E((withEv) => {
    const { G, L } = window.T; window.T.clear(); window.T.tp(-60, 60, 160);
    L.spawner.next = 1e9; L.calls.next = 1e9; L.enabled = true;
    const V = L.ctx.THREE.Vector3, w = G.world, P = (x, z) => new V(x, w.groundHeight(x, z), z);
    if (withEv) {
      const evs = [L.force('holdup', P(-60 + 70, 160), { venue: 'bank', n: 5, skipArrival: true }), L.force('chase', P(-60 - 70, 160), { kind: 'convoy' }), L.force('gangbase', P(-60, 160 + 80), { gang: 'rust' }), L.force('indfire', P(-60, 160 - 80), { v: 'tech' }), L.force('trapped', P(-130, 230), { v: 'flood' })];
      window.T.tp(-60, 60, 160);
      for (const e of evs) e.discovered = true;
      window.T.step(8);
      return evs.map((e) => e.type + ':' + e.state + ':' + e.spawned).join(' ');
    }
    window.T.step(2); return 'none';
  }, withEv);
  const info0 = await setup(false); await page.waitForTimeout(2500); const a = await meas();
  const info1 = await setup(true); await page.waitForTimeout(2500); const b = await meas();
  const ents = await E(() => window.T.G.enemies.list.length);
  const info0b = await setup(false); await page.waitForTimeout(2500); const a2 = await meas();
  console.log(`  FPS free roam (no events): ${a.fps} (worst frame ${a.worstMs} ms)  /  again ${a2.fps}`);
  console.log(`  FPS with 5 occurrences (${info1}): ${b.fps} (worst frame ${b.worstMs} ms), enemies.list=${ents}`);
  ok(b.fps >= (a.fps + a2.fps) / 2 * 0.8, 'FPS with 3+ active occurrences stays within 20% of plain Free Roam', `${b.fps} vs ${a.fps}/${a2.fps}`);
};

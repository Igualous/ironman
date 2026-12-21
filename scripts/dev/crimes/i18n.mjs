// Section 11: pt-BR coverage of the new texts (DOM translator misses are collected in window.__i18nMiss)
export default async ({ ok, E, page }) => {
  await page.evaluate(() => { localStorage.setItem('ironman.lang', 'pt'); });
  const r = await E(async () => {
    const i18n = await import('/src/i18n/index.js'); i18n.setLang('pt');
    const { L } = window.T; window.T.clear(); window.__i18nMiss?.clear();
    const out = [];
    for (const [t, p] of [['holdup', { venue: 'jeweler', gang: 'neon' }], ['chase', { kind: 'military' }], ['trapped', { v: 'flood' }], ['indfire', { v: 'tech' }], ['tilt', { v: 'billboard' }], ['gangop', { k: 'extort', gang: 'ledger' }], ['gangbase', { gang: 'harbor' }], ['riverboat', {}], ['gale', {}], ['trapped', { v: 'cargo' }], ['trapped', { v: 'parktree' }], ['gangop', { k: 'arms', gang: 'rust' }], ['gangop', { k: 'depot', gang: 'harbor' }], ['gangop', { k: 'invade', gang: 'neon' }], ['chase', { kind: 'arms', gang: 'rust' }], ['parkattack', {}]]) {
      window.T.clear(); window.T.tp(0, 120, 0);
      const ev = t === 'gangbase' ? L.force(t, new L.ctx.THREE.Vector3(454, 0, 1686), p) : L.force(t, null, p);
      window.T.tp(ev.pos.x + 30, ev.pos.y + 10, ev.pos.z + 30); L.save.data.tracked = ev.id;
      for (let i = 0; i < 12; i++) { window.T.step(0.5); await new Promise((r) => setTimeout(r, 60)); }
      out.push(document.getElementById('evTracker')?.innerText.replace(/\n/g, ' | ').slice(0, 200));
    }
    const miss = [...(window.__i18nMiss || [])].filter((s) => /[A-Za-z]{4,}/.test(s));
    i18n.setLang('en');
    return { out, miss };
  });
  console.log('  tracker (pt):\n   ' + r.out.join('\n   '));
  console.log('  untranslated DOM texts seen: ' + JSON.stringify(r.miss.filter((s) => !/ m [NSEW]+ ·/.test(s) && !/^> /.test(s)).slice(0, 40)));
  ok(r.out.every((x) => x && !/Neutralize the|Stop the|Destroy the|Carry every/.test(x)), 'new objectives are shown in Portuguese', '');
};

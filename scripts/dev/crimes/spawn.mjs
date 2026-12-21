// Section 9: spontaneous generation shows the new types and survives save/restore
export default async ({ ok, E, page }) => {
  const r = await E(async () => {
    const { L } = window.T; window.T.clear(); window.T.tp(0, 140, 0);
    L.spawner.next = 0; L.largeDir.enabled = false; L.calls.next = 1e9;
    const seen = {}; let maxLive = 0;
    for (let i = 0; i < 12000; i++) {
      L.update(0.25);
      window.T.G.player.health = 1000;
      for (const e of L.events) if (!e._s) { e._s = 1; seen[e.type + (e.data?.v || e.data?.k || e.data?.venue || e.data?.kind ? ':' + (e.data.v || e.data.k || e.data.venue || e.data.kind) : '')] = 1; }
      maxLive = Math.max(maxLive, L.events.length);
      if (i % 40 === 0) { for (const e of L.events.slice()) if (L.time - e.t0 > 120 && e.state !== 'active') L.cancel(e, 'expired'); L.save.data.cooldowns = {}; }
    }
    return { seen: Object.keys(seen), maxLive, n: Object.keys(seen).length };
  });
  ok(r.n >= 9, 'spontaneous spawner produces many different new occurrences', JSON.stringify(r));
  // save/restore: serialize live events and rebuild
  const s = await E(() => {
    const L = window.T.L; window.T.clear();
    const evs = [L.force('chase', null, { kind: 'truck' }), L.force('holdup', null, { venue: 'bank' }), L.force('trapped', null, { v: 'flood' }), L.force('indfire', null, { v: 'tech' }), L.force('tilt', null, { v: 'crane' }), L.force('gangop', null, { k: 'fence' }), L.force('riverboat'), L.force('parkattack')];
    L.flush(); const raw = JSON.parse(localStorage.getItem('ironman.living.v1'));
    return { n: evs.length, saved: raw.live.length, types: raw.live.map((e) => e.type).join(','), json: JSON.stringify(raw.live).length };
  });
  ok(s.saved === s.n, 'live crime events are JSON-serializable in the save', JSON.stringify(s));
  const reload = await E(() => {
    const L = window.T.L; const types = L.events.map((e) => e.type);
    for (const e of L.events.slice()) { if (e.spawned) L._despawn(e); }
    L.events.splice(0); L._restore();
    window.T.tp(0, 140, 0);
    let err = null; try { for (let i = 0; i < 40; i++) window.T.step(0.5); } catch (e) { err = e.message; }
    return { before: types.length, after: L.events.length, err };
  });
  ok(reload.after === reload.before && !reload.err, 'events restore from the save and keep running', JSON.stringify(reload));
};

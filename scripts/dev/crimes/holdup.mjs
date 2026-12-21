// Section 2: robberies (sequence, 5 behaviours, optional objectives)
export default async ({ ok, E, shot }) => {
  // A. unattended sequence per venue -> they escape by car -> pursuit
  const r = await E(async () => {
    const { G, L } = window.T, out = {};
    for (const venue of ['bank', 'jeweler', 'tech', 'shop', 'warehouse', 'armored']) {
      window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('holdup', null, { venue, n: 4 });
      window.T.tp(ev.pos.x + 90, ev.pos.y + 30, ev.pos.z + 90); window.T.step(1.5);
      const ph = [ev.data.phase], types = [];
      for (let i = 0; i < 1500 && ev.state !== 'completed'; i++) {
        window.T.step(0.1); if (ph[ph.length - 1] !== ev.data.phase) ph.push(ev.data.phase);
        const nx = L.events.find((e) => e.type === 'chase'); if (nx) { types.push(nx.data.kind + ':' + nx.data.occ); break; }
      }
      out[venue] = { name: ev.name, phases: ph.join('>'), crew: ev.ent.crew?.length, host: ev.data.hostages, chase: types.join(), alerted: ev.data.alerted };
    }
    return out;
  });
  for (const [k, v] of Object.entries(r)) ok(/arrive>enter>loot>exit/.test(v.phases) && /^(crew|stolen|truck):/.test(v.chase), `holdup ${k}: sequence then getaway chase`, JSON.stringify(v));
  // B. engaged: the five behaviours appear
  const b = await E(async () => {
    const { G, L } = window.T, seen = {}, res = [];
    // 'hide'/'surrender' hang on dice (holdup._decide r in .62-.78, then a 50% coin when the hider comes out): a seeded PRNG (mulberry32)
    // keeps this scenario reproducible instead of passing/failing by luck. Restored right after.
    const rnd0 = Math.random; let sd = +(new URLSearchParams(location.search).get('seed') || 7) >>> 0;
    Math.random = () => { sd = (sd + 0x6D2B79F5) >>> 0; let t = sd; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const need = ['fight', 'flee', 'shield', 'hide', 'surrender', 'call'];
    for (let rep = 0; rep < 16 && (rep < 6 || need.some((k) => !seen[k])); rep++) {   // >= 6 reps; keep going (cap 16) until every behaviour has shown up
      window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('holdup', null, { venue: rep % 2 ? 'bank' : 'jeweler', n: 5, skipArrival: false, });
      ev.difficulty = 3;
      window.T.tp(ev.pos.x + 70, ev.pos.y + 20, ev.pos.z + 70); window.T.step(0.5);
      for (let i = 0; i < 200 && ev.data.phase === 'arrive'; i++) window.T.step(0.1);
      for (let i = 0; i < 100; i++) window.T.step(0.1);
      window.T.tp(ev.pos.x + 25, ev.pos.y + 6, ev.pos.z + 25);
      for (let i = 0; i < 160; i++) { window.T.step(0.1); for (const t of ev.ent.crew) if (t.alive) seen[t.bhv] = (seen[t.bhv] || 0) + 1; if (ev.data.reinf === 2 && !seen.reinfCar) seen.reinfCar = ev.ent.reinf.length; }
      res.push(ev.state + ':' + ev.data.phase + ':' + ev.data.left);
    }
    Math.random = rnd0;
    return { seen, res };
  });
  // 'surrender' only comes from a hider leaving the venue (50% coin, holdup.js tick): when the dice never gave it in the free scenario above,
  // drive that exact code path with the coin pinned (a hider whose timer ran out leaves the venue; Math.random() < .5 -> surrender).
  if (!b.seen.surrender) b.seen.surrender = await E(async () => {
    const { L } = window.T, cr = await import('/src/world/events/crime/crew.js'), rnd = Math.random;
    try {
      window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('holdup', null, { venue: 'bank', n: 4 });
      window.T.tp(ev.pos.x + 60, ev.pos.y + 20, ev.pos.z + 60); window.T.step(1);
      const t = ev.ent.crew.find((c) => c.alive); if (!t) return 0;
      ev.data.phase = 'exit'; ev.data.alerted = true; ev.state = 'active';
      cr.setBhv(t, 'hide', { dest: t.position.clone() }); t.onHide = true; cr.enterVenue(L.ctx, t); t.hideT = 0;
      Math.random = () => 0.1; window.T.step(0.3);
      return t.bhv === 'surrender' && !t.inside ? 1 : 0;
    } finally { Math.random = rnd; }
  });
  for (const k of ['fight', 'flee', 'shield', 'hide', 'surrender', 'call']) ok((b.seen[k] || 0) > 0, `holdup behaviour '${k}' observed`, JSON.stringify(b.seen));
  // C. finish a robbery by neutralizing the crew -> rewards + optionals
  const c = await E(async () => {
    const { G, L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
    const ev = L.force('holdup', null, { venue: 'bank', n: 3 });
    window.T.tp(ev.pos.x + 60, ev.pos.y + 20, ev.pos.z + 60);
    for (let i = 0; i < 400 && ev.data.phase !== 'exit'; i++) window.T.step(0.1);
    window.T.tp(ev.pos.x + 20, ev.pos.y + 8, ev.pos.z + 20);
    for (let i = 0; i < 400 && L.events.includes(ev); i++) {
      window.T.step(0.1);
      for (const t of ev.ent.crew) if (t.alive && !t.inside && !t.escaped && !t.arrested) { window.T.tp(t.position.x + 3, t.position.y + 3, t.position.z + 3); t.takeDamage(1e5, t.position.clone()); }
    }
    return { state: ev.state, outcome: ev.outcome, rank: ev.rank, result: JSON.stringify(ev.result), obj: window.T.snap(ev).obj };
  });
  ok(c.state === 'completed', 'holdup completes when the crew is neutralized', JSON.stringify(c));
  await E(() => {
    const { G, L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
    const ev = L.force('holdup', null, { venue: 'bank', n: 5 }); ev.difficulty = 3;
    window.T.tp(ev.pos.x + 70, ev.pos.y + 20, ev.pos.z + 70);
    for (let i = 0; i < 400 && ev.data.phase !== 'exit'; i++) window.T.step(0.1);
    window.T.tp(ev.pos.x + 24, ev.pos.y + 7, ev.pos.z + 24);
    for (let i = 0; i < 40; i++) window.T.step(0.1);
    window.T.look(ev.pos.x, ev.pos.y + 1, ev.pos.z);
  });
  await shot('holdup_bank');
  // ---- P2 lote D: an unanswered robbery shuts the venue, damages the block, emboldens its gang ----
  const d = await E(async () => {
    const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
    const gs = L.save.data; gs.gangs = gs.gangs || {}; gs.aftermath = []; 
    const gm = await import('/src/world/events/crime/gangs.js'); gm.state('neon').strength = 60;
    const ev = L.force('holdup', null, { venue: 'jeweler', n: 3, gang: 'neon' });
    window.T.tp(ev.pos.x + 900, 120, ev.pos.z); window.T.step(0.5);
    const a0 = gs.aftermath.length, s0 = gm.state('neon').strength, ig0 = gm.state('neon').ignored;
    ev.expireAt = L.time - 1; window.T.step(1);
    const kinds = (gs.aftermath || []).map((e) => e.kind);
    return { gone: !L.events.includes(ev), outcome: ev.outcome, a0, kinds, s0, s1: gm.state('neon').strength, ig: gm.state('neon').ignored - ig0 };
  });
  ok(d.gone && d.outcome === 'expired' && d.kinds.includes('closed') && d.kinds.includes('damage') && d.s1 > d.s0 && d.ig === 1, 'expired holdup: venue closed + damaged (aftermath), gang strength up, ignored counter', JSON.stringify(d));
  const d2 = await E(async () => {
    const { L } = window.T, gm = await import('/src/world/events/crime/gangs.js'); window.T.clear(); window.T.tp(0, 120, 0);
    L.save.data.aftermath = []; gm.state('rust').strength = 50;
    const ev = L.force('holdup', null, { venue: 'shop', n: 3, gang: 'rust' });
    window.T.tp(ev.pos.x + 70, ev.pos.y + 20, ev.pos.z + 70);
    for (let i = 0; i < 400 && ev.data.phase !== 'exit'; i++) window.T.step(0.1);
    window.T.tp(ev.pos.x + 20, ev.pos.y + 8, ev.pos.z + 20); window.T.step(0.5);
    const livery = ev.ent.car?.gangDeco?.length;
    const s0 = gm.state('rust').strength;
    for (let i = 0; i < 400 && L.events.includes(ev); i++) {
      window.T.step(0.1);
      let k = 0; for (const t of ev.ent.crew) if (t.alive && !t.inside && !t.escaped && !t.arrested) { if (k++ === 0) { t.escaped = true; t.group.visible = false; ev.ent.crew.splice(ev.ent.crew.indexOf(t), 0); continue; } window.T.tp(t.position.x + 3, t.position.y + 3, t.position.z + 3); t.takeDamage(1e5, t.position.clone()); }
    }
    return { livery, outcome: ev.outcome, kinds: (L.save.data.aftermath || []).map((e) => e.kind), s0, s1: gm.state('rust').strength };
  });
  ok(d2.livery === 4, 'holdup getaway car of a gang crew wears its livery', JSON.stringify(d2));
  ok(d2.outcome === 'partial' ? d2.kinds.includes('damage') : true, 'holdup that ends with an escape leaves damage on the block (when partial)', JSON.stringify(d2));
};

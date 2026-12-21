// Section 12: no event actor may spawn inside a building footprint (N forced spawns of every type; goal = 0)
export default async ({ ok, E }) => {
  const N = +(process.env.N || 200);
  const r = await E(async (N) => {
    const { G, L } = window.T, w = G.world, A = L.ctx.actors, V = L.ctx.THREE.Vector3;
    const plan = [];
    for (const g of ['rust', 'neon', 'harbor', 'ledger']) { for (const k of ['extort', 'fence', 'carjack']) plan.push(['gangop', { k, gang: g }]); plan.push(['gangbase', { gang: g }]); }
    for (const v of ['bank', 'jeweler', 'tech', 'shop', 'warehouse', 'armored']) plan.push(['holdup', { venue: v, n: 5, skipArrival: true }]);
    for (const k of ['stolen', 'crew', 'truck', 'moto', 'convoy', 'military']) plan.push(['chase', { kind: k }]);
    for (const v of ['collapse', 'wreck', 'flood', 'tree', 'overturn']) plan.push(['trapped', { v }]);
    for (const v of ['warehouse', 'tech', 'vehicle']) plan.push(['indfire', { v }]);
    plan.push(['tilt', {}], ['parkattack', {}], ['gangop', {}]);
    const insideB = (x, z) => { const g = w.groundHeight(x, z); for (const c of w.solid.near(x - 1, z - 1, x + 1, z + 1)) { if (c.tag !== 'building' || c.max.y - g < 3 || c.min.y > g + 2) continue; if (x > c.min.x + 0.2 && x < c.max.x - 0.2 && z > c.min.z + 0.2 && z < c.max.z - 0.2) return true; } return false; };
    const bad = {}; let actors = 0, badN = 0, spawns = 0, anchorsBad = 0;
    const gm = await import('/src/world/events/crime/gangs.js');
    for (const id of ['rust', 'neon', 'harbor', 'ledger']) { const b = gm.baseOf(L, id); if (b && insideB(b.x, b.z)) anchorsBad++; }
    for (let i = 0; i < N; i++) {
      const [t, p] = plan[i % plan.length];
      window.T.clear(); window.T.tp(0, 140, 0);
      let ev;
      try {
        if (t === 'gangbase') { const b = gm.baseOf(L, p.gang); ev = L.force(t, new V(b.x, w.groundHeight(b.x, b.z), b.z), p); }
        else ev = L.force(t, null, p);
      } catch (e) { continue; }
      if (!ev) continue;
      window.T.tp(ev.pos.x + 30, ev.pos.y + 12, ev.pos.z + 30); window.T.step(1.5);
      if (t === 'holdup') { for (let k = 0; k < 150 && ev.data.phase !== 'exit'; k++) window.T.step(0.1); window.T.step(6); }
      if (t === 'chase') { ev.data.mode = 'halted'; window.T.step(1.5); }
      spawns++;
      for (const a of A.all) {
        if (!a.group.visible || a.inside || (a.alive === false && a.pool !== 'car' && a.pool !== 'civ')) continue;
        const p3 = a.position, g = w.groundHeight(p3.x, p3.z);
        if (p3.y > g + 4 || p3.y < g - 1) continue;
        actors++;
        if (insideB(p3.x, p3.z)) { badN++; (window.__dbg ||= []).push(JSON.stringify({ t, pool: a.pool, y: +(p3.y - g).toFixed(1), inside: a.inside, mode: a.mode, alive: a.alive, rel: a.relocated, open: !!a.group.parent })); const k = t + ':' + a.pool; bad[k] = (bad[k] || 0) + 1; }
      }
    }
    return { dbg: (window.__dbg || []).slice(0, 6), spawns, actors, inside: badN, anchorsInsideBuilding: anchorsBad, by: bad };
  }, N);
  console.log('  spawnsafe', process.env.NOSAFE ? '(BEFORE: validation off)' : '(AFTER)', JSON.stringify(r));
  ok(process.env.NOSAFE ? true : r.inside === 0 && r.anchorsInsideBuilding === 0 && r.spawns >= N * 0.9, `spawnsafe: ${r.inside} of ${r.actors} actors inside buildings over ${r.spawns} spawns`, '');
};

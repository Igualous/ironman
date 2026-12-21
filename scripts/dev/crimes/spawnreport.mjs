// Spawn validation report: N (>=300) forced spawns of every NPC-bearing event type, scattered over the whole city
// (random anchors, many of them inside buildings on purpose). Counts ground NPCs that ended up inside a solid,
// under the terrain, on a roof, in water or overlapping another NPC. Also samples fleeing NPCs for wall crossings
// and the ambient pedestrians. Goal = 0 invalid.   N=300 node scripts/dev/crimes.mjs spawnreport
export default async ({ ok, E }) => {
  const N = +(process.env.N || 320);
  const r = await E(async (N) => {
    const { G, L } = window.T, w = G.world, A = L.ctx.actors, V = L.ctx.THREE.Vector3;
    const b = w.layout.bounds;
    const plan = [];
    for (const g of ['rust', 'neon', 'harbor', 'ledger']) { for (const k of ['extort', 'fence', 'carjack']) plan.push(['gangop', { k, gang: g }]); plan.push(['gangbase', { gang: g }]); }
    for (const v of ['bank', 'jeweler', 'tech', 'shop', 'warehouse', 'armored']) plan.push(['holdup', { venue: v, n: 5, skipArrival: true }]);
    for (const k of ['stolen', 'crew', 'truck', 'moto', 'convoy', 'military']) plan.push(['chase', { kind: k }]);
    for (const v of ['collapse', 'wreck', 'flood', 'tree', 'overturn']) plan.push(['trapped', { v }]);
    for (const v of ['warehouse', 'tech', 'vehicle']) plan.push(['indfire', { v }]);
    for (const t of ['tilt', 'parkattack', 'gangop', 'gang', 'blaze', 'convoy', 'ledge', 'towerfire']) plan.push([t, {}]);
    const solidTight = (x, z) => { const g = w.groundHeight(x, z); for (const c of w.solid.near(x - 0.3, z - 0.3, x + 0.3, z + 0.3)) { if (c.max.y - g < 2.4 || c.min.y > g + 2.5) continue; if (c.max.x - c.min.x < 1.3 && c.max.z - c.min.z < 1.3) continue; if (x > c.min.x && x < c.max.x && z > c.min.z && z < c.max.z) return true; } return false; };
    const bad = { solid: 0, below: 0, roof: 0, water: 0, overlap: 0, elevInside: 0 }, byType = {}, ex = [];
    let actors = 0, spawns = 0, elevated = 0, relocated = 0; const typeCount = {};
    const rnd = (a, c) => a + Math.random() * (c - a);
    for (let i = 0; i < N; i++) {
      const [t, p] = plan[i % plan.length];
      window.T.clear();
      const x = rnd(b.xMin, b.xMax), z = rnd(b.zNorth, b.zMax), gy = w.groundHeight(x, z);
      window.T.tp(x, gy + 140, z);
      let ev;
      try { ev = L.force(t, i % 2 ? new V(x, gy, z) : null, p); } catch (e) { continue; }
      if (!ev) continue;
      window.T.tp(ev.pos.x + 30, ev.pos.y + 14, ev.pos.z + 30); window.T.step(1.5);
      if (t === 'holdup') { for (let k = 0; k < 150 && ev.data.phase !== 'exit'; k++) window.T.step(0.1); window.T.step(6); }
      if (t === 'chase') { ev.data.mode = 'halted'; window.T.step(1.5); }
      spawns++; typeCount[t] = (typeCount[t] || 0) + 1;
      const live = [...A.all].filter((a) => a.group.visible && !a.inside && a.pool !== 'car' && !(a.pool === 'thug' && !a.alive));
      for (const a of live) {
        const q = a.position, g = w.groundHeight(q.x, q.z);
        if (q.y > g + 4) { elevated++; if (w.pointInSolid(q)) { bad.elevInside++; byType[t + ':elevInside'] = (byType[t + ':elevInside'] || 0) + 1; } continue; }
        actors++; if (a.relocated) relocated++;
        const why = [];
        if (solidTight(q.x, q.z)) why.push('solid');
        if (q.y < g - 0.3) why.push('below');
        if (w.supportHeight(q.x, q.z, q.y, 0.8) > g + 2.4) why.push('roof');
        if (w.isWater?.(q.x, q.z) && w.supportHeight(q.x, q.z, g + 8, 1) <= g + 0.3) why.push('water');
        for (const o of live) if (o !== a && Math.hypot(o.position.x - q.x, o.position.z - q.z) < 0.35 && Math.abs(o.position.y - q.y) < 1) { why.push('overlap'); break; }
        for (const k of why) { bad[k]++; byType[t + ':' + k] = (byType[t + ':' + k] || 0) + 1; }
        if (why.length && ex.length < 6) ex.push(t + ' ' + a.pool + ' ' + why.join('+') + ' @' + q.x.toFixed(0) + ',' + q.z.toFixed(0));
      }
    }
    // fleeing NPCs must not cross walls: panic civilians + fleeing thugs for 8 s
    window.T.clear(); window.T.tp(0, 140, 0);
    const { civSet } = await import('/src/world/events/crime/civ.js');
    const { setBhv } = await import('/src/world/events/crime/crew.js');
    let walls = 0, samples = 0;
    for (let rep = 0; rep < 6; rep++) {
      const x = rnd(b.xMin, b.xMax), z = rnd(b.zNorth, b.zMax);
      const ev = L.force('holdup', new V(x, w.groundHeight(x, z), z), { venue: 'bank', n: 5, skipArrival: true });
      window.T.tp(ev.pos.x + 20, ev.pos.y + 12, ev.pos.z + 20); window.T.step(2);
      for (const a of A.all) { if (!a.group.visible || a.pool === 'car') continue; if (a.pool === 'civ') civSet(a, 'flee', { from: ev.pos.clone(), spd: 8, delay: 0 }); else if (a.alive) setBhv(a, 'flee'); }
      for (let k = 0; k < 80; k++) {
        window.T.step(0.1);
        for (const a of A.all) { if (!a.group.visible || a.inside || a.pool === 'car' || a.position.y > w.groundHeight(a.position.x, a.position.z) + 4) continue; samples++; if (solidTight(a.position.x, a.position.z)) walls++; }
      }
      window.T.clear();
    }
    // ambient pedestrians (src/life/peds.js)
    const peds = G.crowd?.peds || L.ctx.crowd?.peds || []; let pedBad = 0, pedN = 0;
    for (const p of peds) { pedN++; if (solidTight(p.pos.x, p.pos.z) || p.pos.y < w.groundHeight(p.pos.x, p.pos.z) - 0.5) pedBad++; }
    return { spawns, actors, elevatedExcluded: elevated, relocated, bad, byType, ex, typeCount, fleeSamples: samples, fleeWallHits: walls, pedN, pedBad };
  }, N);
  console.log('  spawnreport', JSON.stringify(r));
  const inv = r.bad.solid + r.bad.below + r.bad.roof + r.bad.water + r.bad.overlap + r.bad.elevInside;
  ok(r.spawns >= 300 && inv === 0 && r.fleeWallHits === 0 && r.pedBad === 0, `spawnreport: ${r.spawns} spawns, ${r.actors} actors, ${inv} invalid, ${r.fleeWallHits}/${r.fleeSamples} wall crossings, ${r.pedBad}/${r.pedN} bad pedestrians`, '');
};

// Section 4: industrial fires and falling structures
export default async ({ ok, E, shot }) => {
  for (const v of ['warehouse', 'tech', 'vehicle']) {
    const r = await E(async (v) => {
      const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('indfire', null, { v });
      window.T.tp(ev.pos.x + 30, ev.pos.y + 10, ev.pos.z + 30); window.T.step(1.5);
      const st0 = ev.state;
      for (const c of ev.ent.work.filter((c) => !c.bystander)) { window.T.tp(c.position.x + 2, c.position.y + 1, c.position.z + 2); window.T.step(1.6); }
      ev.ent.src.takeDamage(1e4, ev.ent.src.position.clone()); window.T.step(1.5);
      return { st0, state: ev.state, outcome: ev.outcome, snap: window.T.snap(ev).obj, v };
    }, v);
    ok(r.state === 'completed', `indfire ${v}: destroy source + evacuate`, JSON.stringify(r));
  }
  const f = await E(async () => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('indfire', null, { v: 'tech' }); window.T.tp(ev.pos.x + 40, ev.pos.y + 10, ev.pos.z + 40); window.T.step(1); for (let i = 0; i < 160; i++) window.T.step(1); return { state: ev.state, outcome: ev.outcome }; });
  ok(f.state === 'failed', 'indfire fails with a major blast when ignored', JSON.stringify(f));
  for (const v of ['crane', 'pylon', 'billboard']) {
    const r = await E(async (v) => {
      const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('tilt', null, { v });
      window.T.tp(ev.pos.x + 60, ev.pos.y + 20, ev.pos.z + 60); window.T.step(1);
      const civ = ev.ent.civ.slice();
      for (const c of civ) { window.T.tp(c.position.x + 3, c.position.y + 2, c.position.z + 3); window.T.step(0.5); }
      window.T.tp(ev.pos.x + 6, ev.pos.y + 20, ev.pos.z + 6);
      for (let i = 0; i < 200 && L.events.includes(ev); i++) window.T.step(0.1);
      return { state: ev.state, outcome: ev.outcome, snap: window.T.snap(ev).obj, evac: ev.data.evac };
    }, v);
    ok(r.state === 'completed', `tilt ${v}: brace + clear fall zone`, JSON.stringify(r));
  }
  const g = await E(async () => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('tilt', null, { v: 'crane' }); window.T.tp(ev.pos.x + 60, ev.pos.y + 20, ev.pos.z + 60); window.T.step(1.5); for (let i = 0; i < 700 && L.events.includes(ev); i++) window.T.step(0.2); return { state: ev.state, outcome: ev.outcome }; });
  ok(g.state === 'failed', 'tilt: unattended structure collapses', JSON.stringify(g));
  // storm winds: carry loose objects to the safe ring, carry civilian cars out of the gust zone
  const w = await E(async () => {
    const { G, L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); window.T.step(1);
    { const w0 = L.force('gale'); window.T.tp(w0.pos.x + 20, w0.pos.y + 6, w0.pos.z + 20); window.T.step(1); window.T.clear(); window.T.step(0.3); }   // warm the actor pools
    const n0 = G.scene.children.length, e0 = G.enemies.list.length;
    const ev = L.force('gale'); const E = ev.ent;
    window.T.tp(ev.pos.x + 20, ev.pos.y + 6, ev.pos.z + 20); window.T.step(1.5);
    const n1 = E.objs.length, c1 = E.cars.length;
    for (const o of E.objs.slice()) { window.T.tp(o.position.x + 1, o.position.y + 1, o.position.z + 1); window.T.step(2.2); const z = E.sz; window.T.tp(z.x, z.y + 3, z.z); window.T.step(0.4); }
    for (const c of E.cars.slice()) { window.T.tp(c.position.x + 1, c.position.y + 1, c.position.z + 1); window.T.step(2.2); const z = E.dz; window.T.tp(z.x + z.r + 6, z.y + 3, z.z); window.T.step(0.4); }
    const out = { objs: E.objs.map((o) => [o.delivered, o.gone, o.held, Math.round(o.position.distanceTo(ev.pos))]), n1, c1, state: ev.state, outcome: ev.outcome, snap: window.T.snap(ev).obj, sec: ev.data.secured, clr: ev.data.cleared };
    window.T.clear(); window.T.step(0.5);
    out.de = G.enemies.list.length - e0;
    const nA = G.scene.children.length;
    { const w1 = L.force('gale'); window.T.tp(w1.pos.x + 20, w1.pos.y + 6, w1.pos.z + 20); window.T.step(1); window.T.clear(); window.T.step(0.3); }   // a further spawn+despawn must not grow the scene
    out.dn = G.scene.children.length - nA; out.warm = nA - n0;
    return out;
  });
  ok(w.state === 'completed' && w.sec === 3 && w.clr === 2 && w.dn <= 1 && w.de === 0, 'gale: objects carried to safety, cars out of gust zone, no leak', JSON.stringify(w));
  const wf = await E(async () => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('gale'); window.T.tp(ev.pos.x + 20, ev.pos.y + 6, ev.pos.z + 20); window.T.step(1); for (let i = 0; i < 140; i++) window.T.step(1); return { state: ev.state, outcome: ev.outcome }; });
  ok(wf.state === 'failed', 'gale fails when ignored', JSON.stringify(wf));
  await E(() => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('indfire', null, { v: 'tech' }); window.T.tp(ev.pos.x + 28, ev.pos.y + 9, ev.pos.z + 28); window.T.step(3); window.T.look(ev.pos.x, ev.pos.y + 2, ev.pos.z); });
  await shot('indfire_tech');
};

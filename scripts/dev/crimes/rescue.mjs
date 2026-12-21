// Section 3: rescues that need action (entrance, obstacle, carry to safe zone)
export default async ({ ok, E, shot }) => {
  for (const v of ['collapse', 'wreck', 'gondola', 'elevator', 'flood', 'tree', 'overturn', 'boat', 'island', 'bridge', 'cargo', 'parktree']) {
    const r = await E(async (v) => {
      const { G, L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('trapped', null, { v });
      const A = ev.data.anchor, base = ev.pos;
      const out = { v: ev.data.v, anchor: !!A, steps: [] };
      window.T.tp(base.x + 40, (A ? A.y : base.y) + 5, base.z + 40); window.T.step(1.5);
      out.state0 = ev.state;
      // find the entrance
      window.T.tp(base.x + 8, (A ? A.y : base.y) + 3, base.z + 8); window.T.step(1.2);
      out.found = ev.data.found;
      // clear the obstacle
      if (ev.ent.obs) { ev.ent.obs.takeDamage(1e4, ev.ent.obs.position.clone()); window.T.step(0.6); }
      out.clear = ev.data.clear;
      // loose cargo: secure every crate first (they creep towards the deck edge)
      let crates = 0;
      for (let k = 0; k < 4 && ev.ent.crates; k++) {
        const c = ev.ent.crates.find((x) => !x.delivered && !x.gone); if (!c) break;
        window.T.tp(c.position.x + 1, c.position.y + 0.5, c.position.z + 1); window.T.step(2.0);
        const z = ev.ent.czone; window.T.tp(z.x, z.y + 3, z.z); window.T.step(0.4); crates++;
      }
      out.crates = crates; out.clear2 = ev.data.clear;
      // carry each victim
      const vs = ev.ent.vict.filter((c) => !c.bystander);
      for (let k = 0; k < vs.length; k++) {
        const c = vs.find((x) => !x.delivered); if (!c) break;
        window.T.tp(c.position.x + 1, c.position.y + 0.5, c.position.z + 1); window.T.step(2.6);
        out.steps.push(ev.ent.carrying || c.delivered ? 'lift' : 'nolift');
        const z = ev.ent.zone; window.T.tp(z.x, z.y + 3, z.z); window.T.step(0.4);
      }
      return { ...out, state: ev.state, outcome: ev.outcome, snap: window.T.snap(ev).obj, saved: ev.data.saved, n: ev.data.n };
    }, v);
    ok(r.state === 'completed' && r.saved === r.n && r.found && (r.clear || r.clear2) && (v !== 'cargo' || r.crates === 3), `rescue ${v}: entrance, obstacle, carry to safe zone`, JSON.stringify(r));
  }
  // no leaks: forcing + clearing the new variants leaves scene / enemy list / geometry counts where they were
  for (const v of ['cargo', 'parktree']) {
    const r = await E(async (v) => {
      const { G, L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); window.T.step(1);
      const cyc = () => { const ev = L.force('trapped', null, { v, n: 3 }); window.T.tp(ev.pos.x + 20, ev.pos.y + 5, ev.pos.z + 20); window.T.step(1.5); const p = ev.pos.clone(); window.T.clear(); window.T.step(0.3); return p; };
      cyc(); window.T.step(2);                                       // warm: ambient spawns around the site and actor pools settle
      const n0 = G.scene.children.length, e0 = G.enemies.list.length, g0 = G.renderer.info.memory.geometries;
      for (let i = 0; i < 3; i++) cyc();
      for (let i = 0; i < 3; i++) window.T.step(0.5);
      return { dn: G.scene.children.length - n0, de: G.enemies.list.length - e0, dg: G.renderer.info.memory.geometries - g0 };
    }, v);
    ok(r.dn <= 2 && r.de <= 0 && r.dg <= 6, `rescue ${v}: despawn leaves no scene/enemy/geometry leak`, JSON.stringify(r));
  }
  const pk = await E(() => { const { G, L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('trapped', null, { v: 'parktree' }); const r = { v: ev.data.v, inPark: G.world.layout.blocks.some((b) => b.zone === 'park' && Math.abs(ev.pos.x - b.cx) < b.w / 2 + 8 && Math.abs(ev.pos.z - b.cz) < b.d / 2 + 8) }; window.T.clear(); return r; });
  ok(pk.v === 'parktree' && pk.inPark, 'parktree: event placed inside a park', JSON.stringify(pk));
  // timeout: nobody saved -> failed; and lives optional
  const f = await E(async () => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('trapped', null, { v: 'wreck' }); window.T.tp(ev.pos.x + 10, ev.pos.y + 3, ev.pos.z + 10); window.T.step(1); for (let i = 0; i < 140; i++) window.T.step(1); return { state: ev.state, outcome: ev.outcome }; });
  ok(f.state === 'failed', 'rescue fails when time runs out with nobody saved', JSON.stringify(f));
  await E(() => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('trapped', null, { v: 'gondola' }); const A = ev.data.anchor || { x: ev.pos.x, y: ev.pos.y, z: ev.pos.z, nx: 1, nz: 0 }; window.T.tp(A.x + A.nx * 22, A.y + 2, A.z + A.nz * 22); window.T.step(2); window.T.look(A.x + A.nx * 2.6, A.y, A.z + A.nz * 2.6); });
  await shot('rescue_gondola');
};

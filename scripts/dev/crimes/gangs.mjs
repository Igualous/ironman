// Section 6: gangs (operations, bases, persistent weakening)
export default async ({ ok, E, shot, page }) => {
  const info = await E(() => { const { L } = window.T; return JSON.stringify(L.save.data.gangs || {}) + ' | live ' + L.events.map((e) => e.type).join(','); });
  console.log('  gang save at start:', info);
  for (const k of ['extort', 'fence', 'carjack']) {
    const r = await E(async (k) => {
      const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
      const g = { extort: 'ledger', fence: 'neon', carjack: 'rust' }[k];
      const s0 = L.save.data.gangs?.[g]?.strength ?? 100;
      const ev = L.force('gangop', null, { k, gang: g });
      window.T.tp(ev.pos.x + 40, ev.pos.y + 15, ev.pos.z + 40); window.T.step(1.5);
      for (let i = 0; i < 300 && L.events.includes(ev); i++) {
        window.T.step(0.1);
        for (const t of ev.ent.crew) if (t.alive && !t.escaped && !t.arrested) { window.T.tp(t.position.x + 3, t.position.y + 3, t.position.z + 3); t.takeDamage(1e5, t.position.clone()); }
        for (const g2 of [...ev.ent.goods, ...ev.ent.cars]) if (g2.alive && g2.label !== 'GANG CAR') g2.takeDamage(1e5, g2.position.clone());
      }
      return { k, name: ev.name, state: ev.state, outcome: ev.outcome, s0, s1: L.save.data.gangs[g].strength, obj: window.T.snap(ev).obj };
    }, k);
    ok(r.state === 'completed' && r.s1 < r.s0, `gangop ${k} completes and weakens its organization`, JSON.stringify(r));
  }
  for (const gid of ['rust', 'neon', 'harbor', 'ledger']) {
    const r = await E(async (gid) => {
      const { L, G } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
      const s0 = L.save.data.gangs?.[gid]?.strength ?? 100;
      const b = L.ctx.world; const gm = await import('/src/world/events/crime/gangs.js');
      const pos = gm.baseOf(L, gid);
      const ev = L.force('gangbase', new L.ctx.THREE.Vector3(pos.x, b.groundHeight(pos.x, pos.z), pos.z), { gang: gid });
      window.T.tp(ev.pos.x + 45, ev.pos.y + 15, ev.pos.z + 45); window.T.step(1.5);
      if (!ev.ent.guards) return { gid, bad: true, st: ev.state, sp: ev.spawned, live: L.events.map((e) => e.type + ':' + e.state + ':' + e.spawned + ':' + Math.round(e.dist)).join(','), pl: [G.player.position.x | 0, G.player.position.z | 0], pos: [ev.pos.x | 0, ev.pos.z | 0], dead: G.player.dead };
      const st0 = ev.state, ng = ev.ent.guards.length, layout = ev.data.layout;
      // alarm clock: let it run 26 s once, to see the reinforcements, then finish the job
      window.T.tp(ev.pos.x + 30, ev.pos.y + 10, ev.pos.z + 30);
      for (let i = 0; i < 270; i++) window.T.step(0.1);
      const reinf = ev.ent.reinf.length;
      for (let i = 0; i < 500 && L.events.includes(ev); i++) {
        window.T.step(0.1);
        const o = ev.ent.o; if (!o) break;
        for (const t of [...ev.ent.guards, ev.ent.leader, ...ev.ent.reinf]) if (t?.alive && !t.inside && !t.escaped) { window.T.tp(t.position.x + 3, t.position.y + 3, t.position.z + 3); t.takeDamage(1e5, t.position.clone()); }
        for (const c of o.targets) if (c.alive) c.takeDamage(1e5, c.position.clone());
        for (const x of o.extra) if (x.alive) x.takeDamage?.(1e5, x.position.clone());
        if (o.term && !o.term.done) window.T.tp(o.term.pos.x + 2, o.term.pos.y + 2, o.term.pos.z + 2);
      }
      return { gid, layout, st0, ng, reinf, state: ev.state, outcome: ev.outcome, s0, s1: L.save.data.gangs[gid].strength, obj: window.T.snap(ev).obj };
    }, gid);
    ok(r.state === 'completed' && r.s1 < r.s0 && r.reinf > 0, `gangbase ${gid} (${r.layout}) raid completes, alarm reinforcements seen, strength drops`, JSON.stringify(r));
  }
  await E(async () => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const gm = await import('/src/world/events/crime/gangs.js'); const pos = gm.baseOf(L, 'rust'); const ev = L.force('gangbase', new L.ctx.THREE.Vector3(pos.x, L.ctx.world.groundHeight(pos.x, pos.z), pos.z), { gang: 'rust' }); window.T.tp(ev.pos.x + 38, ev.pos.y + 14, ev.pos.z + 38); window.T.step(2); window.T.look(ev.pos.x, ev.pos.y + 2, ev.pos.z); });
  await shot('gangbase_rust');
  // persistence: gang strength survives a reload
  const before = await E(() => { const L = window.T.L; L.flush(); return JSON.stringify(Object.fromEntries(Object.entries(L.save.data.gangs).map(([k, v]) => [k, Math.round(v.strength)]))); });
  const after = await page.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem('ironman.living.v1')).gangs).map(([k, v]) => [k, Math.round(v.strength)]))));
  ok(before === after && /rust/.test(after), 'gang strength is saved (ironman.living.v1)', after);
  // ---- P2 lote C: arms transfer / hidden depot / facility assault ----

  const W = await E(async () => {
    const { L } = window.T, gm = await import('/src/world/events/crime/gangs.js'), out = {};
    const run = async (k, g, how) => {
      window.T.clear(); window.T.tp(0, 120, 0); L.save.data.aftermath = [];
      gm.state(g).strength = 80; gm.state(g).disbanded = false;
      const s0 = gm.state(g).strength;
      const ev = L.force('gangop', null, { k, gang: g });
      window.T.tp(ev.pos.x + 38, ev.pos.y + 14, ev.pos.z + 38); window.T.step(1.5);
      const info = { name: ev.name, props: ev.ent.props?.length || 0, goods: ev.ent.goods?.length, truck: !!ev.ent.truck, fac: !!ev.ent.fac, livery: ev.ent.truck?.gangDeco?.length };
      const killAll = () => { for (const t of ev.ent.crew) if (t.alive && !t.escaped && !t.arrested) { window.T.tp(t.position.x + 3, t.position.y + 3, t.position.z + 3); t.takeDamage(1e5, t.position.clone()); } };
      let evolved = null, seenInt = 100;
      if (how === 'ignore') {                                       // stand by: the truck leaves -> chase; the facility falls
        for (let i = 0; i < 1500 && L.events.includes(ev); i++) { window.T.step(0.1); seenInt = Math.min(seenInt, ev.data.integrity ?? 100); if (k === 'invade' && i % 20 === 0) window.T.tp(ev.pos.x + 38, ev.pos.y + 14, ev.pos.z + 38); }
        evolved = L.events.find((e) => e.type === 'chase' && e.data.kind === 'arms');
      } else {
        for (let i = 0; i < 700 && L.events.includes(ev); i++) {
          window.T.step(0.1); killAll();
          for (const g2 of ev.ent.goods || []) if (how === 'destroy' && g2.alive) g2.takeDamage(1e5, g2.position.clone());
          if (how === 'seize' && ev.ent.crew.every((t) => !t.alive || t.arrested || t.escaped) && ev.ent.goods.some((g2) => g2.alive)) { const g2 = ev.ent.goods.find((x) => x.alive); window.T.tp(g2.position.x + 2, g2.position.y + 3, g2.position.z + 2); }
        }
      }
      return { ...info, k, g, how, state: ev.state, outcome: ev.outcome, s0, s1: gm.state(g).strength, seenInt: Math.round(seenInt), seized: ev.data.seized, obj: window.T.snap(ev).obj, evolved: evolved ? evolved.name + '/' + evolved.data.gang : null, aft: (L.save.data.aftermath || []).map((e) => e.kind).join(',') };
    };
    out.armsKill = await run('arms', 'rust', 'destroy');
    out.armsIgnore = await run('arms', 'rust', 'ignore');
    out.depotSeize = await run('depot', 'harbor', 'seize');
    out.depotDestroy = await run('depot', 'rust', 'destroy');
    out.invadeWin = await run('invade', 'neon', 'destroy');
    out.invadeLose = await run('invade', 'ledger', 'ignore');
    return out;
  });
  ok(W.armsKill.state === 'completed' && W.armsKill.s1 < W.armsKill.s0 && W.armsKill.truck && W.armsKill.livery === 4, 'gangop arms: gang truck with livery + crates, crushing it completes and weakens the gang', JSON.stringify(W.armsKill));
  ok(!!W.armsIgnore.evolved && /ARMS/.test(W.armsIgnore.evolved) && /rust/.test(W.armsIgnore.evolved), 'gangop arms: dawdling lets the truck leave and it becomes a gang chase (chase kind arms)', JSON.stringify(W.armsIgnore));
  ok(W.depotSeize.state === 'completed' && W.depotSeize.seized > 0 && /seize/.test(W.depotSeize.obj) && W.depotSeize.s1 < W.depotSeize.s0, 'gangop depot: crates can be confiscated by standing beside them; completes, weakens gang', JSON.stringify(W.depotSeize));
  ok(W.depotDestroy.state === 'completed' && W.depotDestroy.props >= 1 && W.depotDestroy.s1 < W.depotDestroy.s0, 'gangop depot: destroying the stock completes it', JSON.stringify(W.depotDestroy));
  ok(W.invadeWin.state === 'completed' && W.invadeWin.fac && W.invadeWin.s1 < W.invadeWin.s0, 'gangop invade: defenders drive the attackers off, facility survives, gang weakened', JSON.stringify(W.invadeWin));
  ok(W.invadeLose.state === 'failed' && W.invadeLose.outcome === 'facility overrun' && W.invadeLose.s1 > W.invadeLose.s0 && /damage/.test(W.invadeLose.aft) && W.invadeLose.seenInt < 5, 'gangop invade: ignored assault overruns the facility -> failure, damage aftermath, gang stronger', JSON.stringify(W.invadeLose));
  // ---- P2 lote D: expiry of a gang operation ----
  const X = await E(async () => {
    const { L } = window.T, gm = await import('/src/world/events/crime/gangs.js'); window.T.clear(); window.T.tp(0, 120, 0);
    L.save.data.aftermath = []; gm.state('ledger').strength = 55;
    const ev = L.force('gangop', null, { k: 'extort', gang: 'ledger' });
    window.T.tp(ev.pos.x + 900, 120, ev.pos.z); window.T.step(0.5);
    const s0 = gm.state('ledger').strength; ev.expireAt = L.time - 1; window.T.step(1);
    return { gone: !L.events.includes(ev), outcome: ev.outcome, s0, s1: gm.state('ledger').strength, kinds: (L.save.data.aftermath || []).map((e) => e.kind).join(',') };
  });
  ok(X.gone && X.outcome === 'expired' && X.s1 > X.s0 && /damage/.test(X.kinds), 'expired gang operation: damage aftermath + gang strength up', JSON.stringify(X));
  // ---- P2 lote G: operation weights per gang ----
  const PW = await E(async () => {
    const gm = await import('/src/world/events/crime/gangs.js'), out = {};
    for (const g of ['rust', 'neon', 'harbor', 'ledger']) { const c = {}; for (let i = 0; i < 1500; i++) { const k = gm.pickOp(g); c[k] = (c[k] || 0) + 1; } out[g] = c; }
    return out;
  });
  const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0][0];
  ok(top(PW.rust) === 'arms' && top(PW.neon) === 'invade' && top(PW.ledger) === 'extort' && Object.keys(PW.harbor).length >= 5 && PW.neon.invade > PW.neon.fence && PW.rust.arms > PW.rust.carjack, 'per-gang operation weights favour each gang specialty', JSON.stringify(PW));
  // gang vehicle look
  await E(async () => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('gangop', null, { k: 'arms', gang: 'neon' }); window.T.tp(ev.pos.x + 14, ev.pos.y + 6, ev.pos.z + 14); window.T.step(2); window.T.look(ev.pos.x, ev.pos.y + 1, ev.pos.z); });
  await shot('gangop_arms_livery');
};

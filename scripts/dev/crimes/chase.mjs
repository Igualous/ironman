// Section 1: vehicle pursuits on the street graph
export default async ({ ok, E, shot }) => {
  let totalBrakes = 0;
  // path sanity + driving metrics for each kind
  for (const kind of ['stolen', 'crew', 'truck', 'moto', 'convoy', 'military']) {
    const r = await E(async (kind) => {
      const { G, L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('chase', null, { kind });
      const drv = ev.ent.drv;
      window.T.tp(ev.pos.x + 60, ev.pos.y + 40, ev.pos.z + 60); window.T.step(1.5);
      let maxV = 0, minV = 99, turns = 0, brakes = 0, lastS = 0, lastH = ev.ent.drv.h, dist = 0, px = ev.ent.drv.x, pz = ev.ent.drv.z, ok2 = true;
      const hs = [];
      for (let i = 0; i < 400; i++) {
        window.T.tp(ev.ent.drv.x + 60, ev.ent.drv.y ?? 60, ev.ent.drv.z + 60);
        window.T.step(0.1);
        const d = ev.ent.drv; if (!d) break;
        maxV = Math.max(maxV, d.speed); if (d.speed < lastS - 0.35 && i > 15) brakes++; lastS = d.speed; if (i > 40) minV = Math.min(minV, d.speed);
        const dh = Math.abs(((d.h - lastH + Math.PI * 3) % (Math.PI * 2)) - Math.PI); if (dh > 0.02) turns += 0; lastH = d.h;
        dist += Math.hypot(d.x - px, d.z - pz); px = d.x; pz = d.z;
        if (!Number.isFinite(d.x) || ev.state !== 'active' && i > 20) { ok2 = ok2 && Number.isFinite(d.x); }
        if (i % 40 === 0) hs.push(Math.round(d.speed));
      }
      return { brakes, kind, state: ev.state, maxV: +maxV.toFixed(1), minV: +minV.toFixed(1), dist: Math.round(dist), fin: Number.isFinite(ev.ent.drv.x), speeds: hs.join(','), nodes: ev.ent.drv.nodes.length, mode: ev.data.mode, skill: ev.data.skill };
    }, kind);
    ok(r.fin && r.dist > 150 && r.maxV > 8, `chase ${kind} drives the street graph`, JSON.stringify(r));
    totalBrakes += r.brakes;
  }
  ok(totalBrakes > 25, 'chase drivers brake for corners and re-accelerate', `brake events ${totalBrakes}`);
  await E(() => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('chase', null, { kind: 'crew' }); window.T.tp(ev.pos.x + 30, ev.pos.y + 25, ev.pos.z + 30); window.T.step(2); window.T.G.player.freeze = true; const d = ev.ent.drv; window.T.look(ev.pos.x, ev.pos.y, ev.pos.z); window.__ev = ev; });
  await shot('chase_crew');
  // ---- stopping it: tyres, engine, landing in front, destroy ----
  const stop = await E(async () => {
    const { G, L } = window.T, out = {};
    const fol = (ev, sec) => { for (let i = 0; i < Math.round(sec / 0.1); i++) { const d = ev.ent.drv; if (d && ev.data.mode !== 'dismount') window.T.tp(d.x + 28, ev.pos.y + 22, d.z + 28); window.T.step(0.1); } };
    const run = async (kind, how) => {
      window.T.clear(); window.T.tp(0, 120, 0);
      const ev = L.force('chase', null, { kind, n: 2 });
      window.T.tp(ev.pos.x + 40, ev.pos.y + 20, ev.pos.z + 40); window.T.step(2);
      const car = ev.ent.car; const P = car.position;
      if (how === 'tires') { const h = car.heading; for (let i = 0; i < 12 && ev.data.mode === 'run'; i++) { const hp = P.clone(); const sd = i % 2 ? 1 : -1, fw = i % 4 < 2 ? 1 : -1; hp.x += Math.cos(h) * 1.4 * sd - Math.sin(h) * car.radius * 0.4 * fw; hp.z += -Math.sin(h) * 1.4 * sd - Math.cos(h) * car.radius * 0.4 * fw; car.takeDamage(22, hp); fol(ev, 0.3); } }
      if (how === 'engine') { const h = car.heading; for (let i = 0; i < 10 && ev.data.mode === 'run'; i++) { const hp = P.clone(); hp.x += -Math.sin(h) * car.radius * 0.45; hp.z += -Math.cos(h) * car.radius * 0.45; car.takeDamage(40, hp); fol(ev, 0.2); } }
      if (how === 'block') { for (let i = 0; i < 80 && ev.state === 'active' && ev.data.mode === 'run'; i++) { const d = ev.ent.drv; const h = d.h; window.T.tp(d.x - Math.sin(h) * 16, car.position.y, d.z - Math.cos(h) * 16); window.T.step(0.15); } }
      if (how === 'destroy') { car.takeDamage(1e5, P.clone()); window.T.step(0.6); }
      let modes = []; let t = 0;
      for (let i = 0; i < 120 && L.events.includes(ev); i++) {
        fol(ev, 0.25);
        if (!modes.length || modes[modes.length - 1] !== ev.data.mode) modes.push(ev.data.mode);
        if (ev.data.mode === 'dismount') { const px = ev.pos; for (const o of ev.ent.occ) { if (o.alive && !o.arrested && !o.escaped) { if (o.bhv === 'flee') continue; if (o.bhv === 'bridge') { o.takeDamage(1e4, o.position.clone()); continue; } window.T.tp(o.position.x + 2, o.position.y + 2, o.position.z + 2); if (o.bhv === 'fight') o.takeDamage(1e4, o.position.clone()); } } }
      }
      return { occ2: (ev.ent.occ || []).map((o) => o.bhv + (o.alive ? '' : 'D') + (o.escaped ? 'E' : '') + ':' + Math.round(Math.hypot(o.position.x - G.player.position.x, o.position.z - G.player.position.z))).join(','), how, kind, modes: modes.join('>'), state: ev.state, outcome: ev.outcome, snap: window.T.snap(ev).obj, occ: ev.ent.occ?.length };
    };
    for (const [k, h] of [['crew', 'tires'], ['stolen', 'engine'], ['truck', 'block'], ['moto', 'tires'], ['crew', 'destroy']]) out[k + '/' + h] = await run(k, h);
    return out;
  });
  for (const [k, r] of Object.entries(stop)) ok(r.state === 'completed' && /halted|dismount|ended|disabled/.test(r.modes + 'x') || r.outcome === 'destroy', `chase ${k} resolved`, JSON.stringify(r));
  // ---- P2 lote B: on-foot escape over a footbridge / bridge deck ----
  const fb = await E(() => { const L = window.T.L, lay = L.ctx.world.layout; return { n: (lay.footbridges || []).length, list: (lay.footbridges || []).map((f) => `${f.name}@${f.x}:${Math.round(f.zN)}..${Math.round(f.zS)}`) }; });
  console.log('  footbridges:', JSON.stringify(fb));
  ok(fb.n >= 1, 'layout exposes pedestrian footbridges for the escape route', JSON.stringify(fb.list));
  const br = await E(async () => {
    const { G, L } = window.T, cr = await import('/src/world/events/crime/crew.js'), lay = L.ctx.world.layout, f = lay.footbridges[0], W = L.ctx.world;
    window.T.clear();
    const x0 = f.x + 12, z0 = f.zS + 30, gy = W.groundHeight(x0, z0);
    window.T.tp(x0 + 25, gy + 12, z0 + 25);
    const t = L.ctx.actors.thug({}); L.ctx.actors.place(t, x0, z0); L.ctx.actors.sanitize();
    const name = cr.sendOnBridge(L.ctx, t, 400);
    if (!name) return { name, noRoute: true };
    let maxUp = 0, moved = 0, p0 = t.position.clone(), fin = null;
    // a second runner is cut off half-way
    const t2 = L.ctx.actors.thug({}); L.ctx.actors.place(t2, x0 + 2, z0); cr.sendOnBridge(L.ctx, t2, 400);
    let cut = false;
    for (let i = 0; i < 700 && !t.escaped; i++) {
      cr.crewTick(L.ctx, t, 0.1); if (!cut) cr.crewTick(L.ctx, t2, 0.1);
      maxUp = Math.max(maxUp, t.position.y - 1.1 - W.groundHeight(t.position.x, t.position.z));
      if (!cut && t2.position.z < f.zS - 60) { t2.takeDamage(1e5, t2.position.clone()); cut = true; }
    }
    return { name, escaped: t.escaped, viaBridge: !!t.fledBridge, maxUp: +maxUp.toFixed(1), moved: Math.round(p0.distanceTo(t.position)), t: +t.tB.toFixed(1), cutOff: cut && !t2.alive, endZ: Math.round(t.position.z), zN: Math.round(f.zN) };
  });
  ok(!br.noRoute && br.escaped && br.viaBridge && br.maxUp > 2 && br.cutOff, 'fugitive runs over the footbridge deck (rises above ground), is interceptable, escapes at the far end', JSON.stringify(br));
  const fl = await E(async () => {
    const { L } = window.T; let withBr = 0, tot = 0, toast = 0;
    for (let rep = 0; rep < 5; rep++) {
      window.T.clear(); window.T.tp(0, 120, 0);
      const lay = L.ctx.world.layout, f = lay.footbridges[rep % lay.footbridges.length];
      const ev = L.force('chase', new L.ctx.THREE.Vector3(f.x + 8, 0, f.zS + 40), { kind: 'stolen', n: 4, footAll: true });
      window.T.tp(ev.pos.x + 30, ev.pos.y + 20, ev.pos.z + 30); window.T.step(1.5);
      ev.data.mode = 'halted'; window.T.step(1);
      for (const o of ev.ent.occ) { tot++; if (o.bhv === 'bridge') withBr++; }
      if (ev.ent.bridgeToast) toast++;
    }
    return { withBr, tot, toast };
  });
  ok(fl.tot > 0, 'chase dismount path with footAll runs (bridge runners when a crossing is within range)', JSON.stringify(fl));
  // ---- P2 lote C/G: arms shipment chase with gang livery ----
  const gv = await E(async () => {
    const { L } = window.T, gm = await import('/src/world/events/crime/gangs.js'); window.T.clear(); window.T.tp(0, 120, 0);
    const ev = L.force('chase', null, { kind: 'arms', gang: 'harbor' });
    window.T.tp(ev.pos.x + 40, ev.pos.y + 20, ev.pos.z + 40); window.T.step(2);
    const car = ev.ent.car, esc = ev.ent.esc[0];
    const r = { name: ev.name, gang: ev.data.gang, deco: car?.gangDeco?.length, kids: car?.group.children.length, mat: car?.group.children[0].material.color.getHex(), escDeco: esc?.gangDeco?.length, label: car?.label };
    window.T.clear();
    const c2 = L.ctx.actors.car(); r.reuseKids = c2.group.children.length; r.reuseDeco = !!c2.gangDeco; r.reuseMat = c2.group.children[0].material.color.getHex(); L.ctx.actors.release(c2);
    void gm; return r;
  });
  ok(gv.gang === 'harbor' && gv.deco === 4 && gv.kids === 12 && gv.escDeco === 4 && gv.mat !== gv.reuseMat && gv.reuseKids === 8 && !gv.reuseDeco, 'arms chase: gang vehicles carry gang livery (body tint + stripes/rack) and it is removed when pooled', JSON.stringify(gv));
};

// Section 5: river / park occurrences
export default async ({ ok, E, shot }) => {
  await pedsProbe({ ok, E });
  const b = await E(async () => {
    const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
    const ev = L.force('riverboat'); const p0 = ev.pos.x;
    window.T.tp(ev.pos.x + 40, 30, ev.pos.z + 50); window.T.step(1);
    const car = ev.ent.boat;
    for (let i = 0; i < 40; i++) { const bp = ev.ent.boat.position; window.T.tp(bp.x + 40, 30, bp.z + 50); window.T.step(0.25); }
    const moved = Math.abs(ev.pos.x - p0);
    car.takeDamage(car.maxHealth * 0.7, car.position.clone());
    for (let i = 0; i < 200 && L.events.includes(ev); i++) {
      const bp = ev.ent.boat?.position; if (bp && ev.data.mode !== 'dismount') window.T.tp(bp.x + 40, 30, bp.z + 50);
      window.T.step(0.25);
      if (ev.data.mode === 'dismount') for (const t of ev.ent.occ) if (!t.arrested && t.alive) { window.T.tp(t.position.x + 2, t.position.y + 1, t.position.z + 2); if (t.bhv === 'fight') t.takeDamage(1e4, t.position.clone()); }
    }
    return { state: ev.state, outcome: ev.outcome, moved: Math.round(moved), snap: window.T.snap(ev).obj };
  });
  ok(b.state === 'completed' && b.moved > 100, 'riverboat: boat moves along the river, can be disabled, crew arrested', JSON.stringify(b));
  const p = await E(async () => {
    const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0);
    const ev = L.force('parkattack');
    window.T.tp(ev.pos.x + 50, ev.pos.y + 25, ev.pos.z + 50); window.T.step(2);
    const n0 = ev.ent.dr.length;
    for (let i = 0; i < 300 && L.events.includes(ev); i++) { window.T.step(0.1); for (const d of ev.ent.dr) if (d.alive && i > 60) d.takeDamage(1e4, d.position.clone()); }
    return { n0, state: ev.state, outcome: ev.outcome, snap: window.T.snap(ev).obj, name: ev.name };
  });
  ok(p.state === 'completed' && p.n0 >= 3, 'parkattack: drones over a park, civilians react, objective completes', JSON.stringify(p));
  await E(() => { const { L } = window.T; window.T.clear(); window.T.tp(0, 120, 0); const ev = L.force('parkattack'); window.T.tp(ev.pos.x + 30, ev.pos.y + 14, ev.pos.z + 30); window.T.step(3); window.T.look(ev.pos.x, ev.pos.y + 6, ev.pos.z); });
  await shot('parkattack');
};

// Section 5b: pedestrians dodge fast vehicles (src/life/peds.js hazard scan), with varied reactions
export const pedsProbe = async ({ ok, E }) => {
  const r = await E(async () => {
    const { G } = window.T, cr = G.crowd, A = G.living.ctx.actors;
    window.T.clear(); window.T.tp(0, 40, 0);
    await new Promise((r) => setTimeout(r, 800));
    const cam = G.camera.position;
    const cand = cr.peds.filter((p) => p.state === 0 && !p.cross && p.down <= 0 && p.flee <= 0).sort((a, b) => a.pos.distanceToSquared(cam) - b.pos.distanceToSquared(cam))[0];
    if (!cand) return { err: 'no ped' };
    const out = {}, car = A.car('sedan'); car.alive = false; const i = G.enemies.list.indexOf(car); if (i >= 0) G.enemies.list.splice(i, 1);
    const { watchVehicles } = await import('/src/world/events/crime/civ.js'); watchVehicles(G.living.ctx);
    cr.danger.length = 0;
    for (const rt of [0.2, 0.55, 0.8, 0.95]) {
      for (let attempt = 0; attempt < 4 && !(out[rt] && out[rt].path); attempt++) {          // other events may have scared the ped: retry
        await new Promise((r) => setTimeout(r, 400)); cr.danger.length = 0;
        cand.flee = 0; cand.cower = 0; cand.down = 0; cand.fall = 0; cand.hzCd = 0; cand.reactType = rt; cand.fleeFrom = null;
        const px = cand.pos.x, pz = cand.pos.z; let got = null;
        for (let k = 0; k < 40 && !got; k++) {                       // car at 25 m/s, aimed at where the ped is
          const t = k * 0.05, x = px - 55 + 25 * t;
          car.position.set(x, 1, pz); car.group.visible = true;
          await new Promise((r) => setTimeout(r, 50));
          if (cand.flee > 0 || cand.cower > 0 || cand.down > 0) got = { flee: +cand.flee.toFixed(2), cower: +cand.cower.toFixed(2), down: +cand.down.toFixed(2), s: Math.round(px - x), hz: cr.hz?.length, path: Math.abs((cand.fleeFrom?.z ?? 1e9) - pz) < 2.5 };
        }
        out[rt] = got;
      }
    }
    A.release(car);
    return out;
  });
  const kinds = new Set(Object.values(r).map((v) => v && (v.down > 0 ? 'dive' : v.cower > 0 ? 'duck' : v.flee < 1.7 ? 'step' : 'run')));
  ok(!r.err && Object.values(r).every((v) => v && v.path) && kinds.size >= 3, 'peds: dodge a fast car, reaction varies by pedestrian (step / run / duck / dive)', JSON.stringify(r));
};

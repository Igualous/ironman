// ---------------------------------------------------------------------------
// LARGE EVENT: EXTREME STORM (storm_extreme). Rare, announced, never simultaneous (LargeDirector).
//   warn   a front is closing in (weather is already turning)
//   live   weather forced to a heavy thunderstorm; telegraphed lightning strikes (light fire, damage),
//          crosswinds that shove a flying player, and 2-4 simultaneous occurrences that are REAL minor
//          events (gale / trapped / blaze) created through the manager: they keep their own logic.
//   end    all resolved -> won; at least half -> partial; otherwise lost. The previous weather returns
//          gradually (env.releaseWeather: the blend is damped).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { registerType } from '../registry.js';
import { pickRoadSpot } from '../spawner.js';
import { bus } from '../../bus.js';

const WARN = 22, LIMIT = 430;
const rnd = (a, b) => a + Math.random() * (b - a);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const FIRE = new THREE.Color(1, 0.55, 0.2);
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

function makeStrike() {
  const geo = new THREE.RingGeometry(0.72, 1, 40).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffe36a, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat); mesh.visible = false; mesh.frustumCulled = false; mesh.userData.bigev = 1;
  return { mesh, geo, mat, t: 0, on: false, pos: new THREE.Vector3(), fire: 0 };
}

function pickSite(ctx, ev, taken) {
  for (let i = 0; i < 8; i++) {
    const p = pickRoadSpot(ctx.world, ev.pos, 70, 440);
    if (p && taken.every((q) => q.distanceTo(p) > 130)) return p;
  }
  const a = Math.random() * 6.28, r = rnd(90, 300), x = ev.pos.x + Math.cos(a) * r, z = ev.pos.z + Math.sin(a) * r;
  return new THREE.Vector3(x, ctx.world.groundHeight(x, z), z);
}

function addSub(ev, ctx) {
  const m = ctx.mgr, E = ev.ent, D = ev.data;
  if (m.events.length >= m.config.maxLive + 5) return false;        // respects the live-event cap (the storm itself counts as one)
  const kind = D.kinds[E.subs.length];
  const pos = pickSite(ctx, ev, E.subs.map((s) => s.pos));
  const sub = m.create(kind, pos, kind === 'blaze' ? { civ: 2 } : {});
  sub.discovered = true; sub.expireAt = 1e12; sub.fromStorm = ev.id;
  E.subs.push(sub); D.made = E.subs.length;
  m.ui.toast('STORM EMERGENCY', sub.name, sub.category);
  return true;
}

function schedule(ev, ctx) {
  const E = ev.ent, p = ctx.player.position;
  const s = E.strikes.find((x) => !x.on); if (!s) return;
  let x, z;
  const open = E.subs.filter((q) => !TERMINAL.has(q.state));
  if (open.length && Math.random() < 0.45) { const q = open[(Math.random() * open.length) | 0], a = Math.random() * 6.28, r = rnd(25, 80); x = q.pos.x + Math.cos(a) * r; z = q.pos.z + Math.sin(a) * r; }
  else { const a = Math.random() * 6.28, r = rnd(35, 120); x = p.x + Math.cos(a) * r; z = p.z + Math.sin(a) * r; }
  s.pos.set(x, ctx.world.groundHeight(x, z), z); s.on = true; s.t = 0; s.mesh.visible = true; s.mesh.position.copy(s.pos).setY(s.pos.y + 0.5);
  if (!ev.data.warned) { ev.data.warned = true; ctx.hud.jarvis('Lightning strikes are building at ground level, sir. Watch the glowing circles.'); }
}

function hitStrike(ev, ctx, s) {
  const D = ev.data, p = ctx.player.position;
  ctx.env.strike(s.pos);
  ctx.fx.explosion(_v.copy(s.pos).setY(s.pos.y + 1), 1.2, false);
  ctx.havoc?.blast(s.pos.clone(), 11, 30, 16);
  ctx.crowd?.addDanger?.(s.pos, 70, 8); ctx.traffic?.addDanger?.(s.pos, 70, 8);
  s.fire = 8; D.strikes++;
  if (!ctx.player.dead && Math.hypot(p.x - s.pos.x, p.z - s.pos.z) < 9 && p.y - s.pos.y < 40) {
    ctx.player.takeDamage(22, s.pos); ctx.hud.damageFlash?.(); D.hits++;
    ctx.mgr.setObj(ev, 'bolts', { text: 'Take no lightning hit (hit ' + D.hits + ')' });
  }
}

function finish(ev, ctx, result) {
  const m = ctx.mgr, D = ev.data; D.result = result;
  const subs = ev.ent.subs || [];
  for (const s of subs) if (!TERMINAL.has(s.state)) m.cancel(s, 'storm ended');
  const done = subs.filter((s) => s.state === 'completed').length;
  ev.stats.civSaved = subs.reduce((a, s) => a + (s.stats?.civSaved || 0), 0);
  ev.stats.civLost = subs.reduce((a, s) => a + (s.stats?.civLost || 0), 0);
  if (result === 'won') {
    if (!ev.stats.civLost) m.setObj(ev, 'nolost', { done: true });
    if (!D.hits) m.setObj(ev, 'bolts', { done: true });
    if (m.time - ev.tAct <= 250) m.setObj(ev, 'fast', { done: true });
  }
  m.setObj(ev, 'main', { progress: `${done}/${D.n}`, done: result !== 'lost' });
  if (result === 'lost') m.fail(ev, 'overwhelmed'); else m.complete(ev, result === 'partial' ? 'partial' : 'storm calmed');
}

export default registerType({
  id: 'storm_extreme', name: 'EXTREME STORM', category: 'accident', scale: 'large', spawnable: false, cooldown: 1500,
  par: 330, radius: 420, abandonR: 3000, difficulty: 2,
  rewards: { credits: 620, components: 8, database: 'extreme_storm_log', cosmetic: 'storm_wake' },
  rewardsFor(ev, form) { return { ...ev.rewards, credits: Math.round(ev.rewards.credits * (form === 'partial' ? 0.55 : 1)) }; },

  create(ev, ctx) {
    const n = Math.min(4, 2 + ((Math.random() * 2) | 0) + (ev.difficulty >= 3 ? 1 : 0));
    const pool = ['gale', 'trapped', 'blaze', 'gale'].sort(() => Math.random() - 0.5);
    ev.data = { stage: 'warn', goAt: ctx.mgr.time + WARN, n, made: 0, kinds: pool.slice(0, n), strikes: 0, hits: 0, windAng: Math.random() * 6.28, result: null };
    ev.desc = 'A violent thunderstorm is rolling over the city: lightning, crosswinds and several emergencies at once.';
    ev.objectives = [{ id: 'prep', text: 'Brace: arrival in ' + WARN + ' s', progress: '' }];
    ev.expireAt = 1e12; ev.stats.collateral = 0;
  },
  restore(ev) { ev.data.dead = true; },
  spawn(ev, ctx) {
    const E = ev.ent;
    E.subs = E.subs || []; E.next = 2; E.sub = 0; E.t = 0; E.fx = 0;
    E.strikes = [makeStrike(), makeStrike(), makeStrike()];
    for (const s of E.strikes) ctx.scene.add(s.mesh);
  },
  despawn(ev, ctx) {
    const E = ev.ent;
    for (const s of E.strikes || []) { ctx.scene.remove(s.mesh); s.geo.dispose(); s.mat.dispose(); }
    E.strikes = [];
    ctx.env.releaseWeather?.();
  },
  onEnd(ev, ctx) { ctx.env.releaseWeather?.(); },
  activate(ev, ctx) {
    const D = ev.data; if (D.stage === 'live') return;
    D.stage = 'live';
    ctx.env.forceWeather?.('storm');
    ev.objectives = [
      { id: 'main', text: 'Resolve every storm emergency', progress: `0/${D.n}` },
      { id: 'nolost', text: 'Lose nobody', optional: true },
      { id: 'bolts', text: 'Take no lightning hit', optional: true },
      { id: 'fast', text: 'Finish within 250 s', optional: true },
    ];
    ctx.hud.banner?.('EXTREME STORM');
    ctx.hud.jarvis('The front is on top of us. Several emergencies are opening at once, sir. Pick the worst and work outward.');
    bus.emit('bigevent:assist', { id: ev.type, pos: { x: ev.pos.x, y: ev.pos.y, z: ev.pos.z } });
  },
  logic(ev, dt, ctx) {
    const m = ctx.mgr, D = ev.data, E = ev.ent;
    if (D.dead) { m.cancel(ev, 'lost on reload'); return; }
    if (D.stage === 'warn') {
      const left = Math.ceil(D.goAt - m.time);
      m.setObj(ev, 'prep', { text: `Brace: arrival in ${Math.max(0, left)} s` });
      if (!D.forced && left < WARN - 4) { D.forced = true; ctx.env.forceWeather?.('storm'); }
      if (left <= 0 && !ctx.player.dead) { if (!ev.spawned) m._spawn(ev); m.activate(ev); }
      return;
    }
    if (!ev.spawned || ev.state !== 'active') return;
    if (ctx.player.dead) { finish(ev, ctx, 'lost'); return; }
    if (E.subs.length < D.n && (E.next -= dt) <= 0) { E.next = 3; addSub(ev, ctx); }
    const done = E.subs.filter((s) => s.state === 'completed').length, term = E.subs.filter((s) => TERMINAL.has(s.state)).length;
    if (done !== D.done) { D.done = done; m.setObj(ev, 'main', { progress: `${done}/${D.n}` }); }
    if (E.subs.length === D.n && term === D.n) finish(ev, ctx, done === D.n ? 'won' : done * 2 >= D.n ? 'partial' : 'lost');
    else if (m.time - ev.tAct > LIMIT) finish(ev, ctx, done === D.n ? 'won' : done * 2 >= D.n ? 'partial' : 'lost');
  },
  frame(ev, dt, ctx) {
    const D = ev.data, E = ev.ent, P = ctx.player;
    if (D.stage !== 'live' || ev.state !== 'active' || !E.strikes) return;
    E.t += dt; E.fx += dt;
    // crosswind: slow-turning heading with gusts; only pushes a flying player (the ground grips)
    D.windAng += dt * 0.05;
    if (!P.grounded && !P.dead) {
      const gust = 0.45 + 0.55 * Math.max(0, Math.sin(E.t * 0.8) * Math.sin(E.t * 0.31 + 1));
      P.velocity.x += Math.cos(D.windAng) * 6.5 * gust * dt;
      P.velocity.z += Math.sin(D.windAng) * 6.5 * gust * dt;
      if (gust > 0.7 && !D.windSaid) { D.windSaid = true; ctx.hud.jarvis('Crosswinds are shoving you off your line. Correct for it.'); }
    }
    E.next2 = (E.next2 ?? 3) - dt;
    if (E.next2 <= 0) { E.next2 = rnd(7, 11) - Math.min(3, ev.difficulty * 0.6); schedule(ev, ctx); }
    for (const s of E.strikes) {
      if (s.on) {
        s.t += dt;
        const k = Math.min(1, s.t / 2.2);
        s.mesh.scale.setScalar(12 - 3 * k);
        s.mat.opacity = 0.35 + 0.55 * Math.abs(Math.sin(s.t * (6 + k * 14)));
        if (s.t >= 2.2) { s.on = false; s.mesh.visible = false; hitStrike(ev, ctx, s); }
      }
      if (s.fire > 0 && E.fx > 0.12) {
        s.fire -= 0.12;
        ctx.fx.smoke(_v.copy(s.pos).setY(s.pos.y + 0.5), _w.set(0, 7, 0), 2.2, 0.35, 0.03);
        ctx.fx.burst?.(_v.copy(s.pos).setY(s.pos.y + 0.6), 2, { speed: 5, color: FIRE, size: 2.0, lifetime: 0.5, gravity: -4 });
      }
    }
    if (E.fx > 0.12) E.fx = 0;
  },
  onComplete(ev, form, st, ctx) { ctx.hud.jarvis(form === 'partial' ? 'The storm is easing, sir. We could not save everything.' : 'The storm is breaking up. Good work, sir.'); },
  onFail(ev, reason, ctx) { ctx.hud.jarvis('The storm has beaten the city today, sir. We will help with the cleanup.'); },
});

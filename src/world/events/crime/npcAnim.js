// ---------------------------------------------------------------------------
// NPC animation. Everything is procedural and derived from state the event
// code already maintains (actor.mode for civilians, actor.bhv / alive / stun /
// shotT for criminals) plus the observed ground speed, so the event scripts
// keep their logic and the bodies still look alive:
//   idle  walk  run  aim(shoot + recoil)  combat(stance / strike)  dodge
//   hit(reaction)  surrender(kneel, hands up)  arrested(kneel, hands behind)
//   flee  hide(crouch)  plead  wave  photo  watch  cheer  hostage  carried
//   defeat(fall, then vanish)
// Joint conventions (see npcModel): +x on a hanging limb swings it FORWARD,
// knee flex is negative, torso lean forward is negative x, +z on the right
// arm (index 1) abducts it away from the body.
// ---------------------------------------------------------------------------
import { isBlocked } from './ground.js';

const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const TAU = Math.PI * 2;

function fresh() {
  return { ty: 0, tx: 0, tz: 0, hx: 0, hy: 0, rootY: 0, rx: 0, rz: 0, fall: 0, sx: [0, 0], sz: [0, 0], ex: [0, 0], hip: [0, 0], hipz: [0, 0], kn: [0, 0] };
}
const KEYS = ['ty', 'tx', 'tz', 'hx', 'hy', 'rootY', 'rx', 'rz', 'fall'];
function lerpPose(c, T, k) {
  for (const n of KEYS) c[n] += (T[n] - c[n]) * k;
  for (const n of ['sx', 'sz', 'ex', 'hip', 'hipz', 'kn']) { c[n][0] += (T[n][0] - c[n][0]) * k; c[n][1] += (T[n][1] - c[n][1]) * k; }
}

export function initAnim(a) {
  a.an = a.an || { cur: fresh(), T: fresh(), ph: Math.random() * TAU, t: Math.random() * 10, spd: 0, lx: a.position.x, lz: a.position.z, hit: 0, fire: 0, dodge: 0, dodgeCd: 1 + Math.random() * 2, prevShot: 0, prevHp: 0, death: 0, dir: 1, lat: 0, strike: 0, state: 'idle', dside: 1, snap: true };
  const n = a.an; n.cur = fresh(); n.T = fresh(); n.death = 0; n.hit = 0; n.fire = 0; n.dodge = 0; n.snap = true; n.lx = a.position.x; n.lz = a.position.z; n.prevHp = a.health || 0; n.dir = Math.random() < 0.5 ? 1 : -1;
}

// which pose label an actor is in right now (also used by the test harness)
export function stateOf(a) {
  const n = a.an;
  if (a.pool === 'thug') {
    if (!a.alive && !a.arrested) return 'defeat';
    if (a.arrested) return 'arrested';
    if (n.dodge > 0) return 'dodge';
    if (n.hit > 0 || a.stun > 0) return 'hit';
    switch (a.bhv) {
      case 'surrender': return 'surrender';
      case 'hide': return n.spd > 1.5 ? 'run' : 'hide';
      case 'flee': return 'flee';
      case 'call': return 'call';
      case 'shield': return 'aim';
      case 'fight': return n.spd > 2.5 ? (a.rig.S.role === 'specialist' ? 'combat' : 'runshoot') : a.rig.S.role === 'specialist' ? 'combat' : 'aim';
      default: return n.spd > 3.4 ? 'run' : n.spd > 0.35 ? 'walk' : 'idle';
    }
  }
  switch (a.mode) {
    case 'flee': return n.spd > 1 ? 'flee' : 'plead';
    case 'hide': return n.spd > 1.5 ? 'run' : 'hide';
    case 'plead': return 'plead';
    case 'wave': return 'wave';
    case 'photo': return 'photo';
    case 'watch': return 'watch';
    case 'cheer': return 'cheer';
    case 'sit': return 'sit';        // shop interiors (src/world/interiors)
    case 'talk': return n.spd > 0.6 ? 'walk' : 'talk';
    case 'work': return n.spd > 0.6 ? 'walk' : 'work';
    case 'hostage': return 'hostage';
    case 'carried': return 'carried';
    default: return n.spd > 3.4 ? 'run' : n.spd > 0.35 ? 'walk' : 'idle';
  }
}

function locomotion(T, n, S, w, run, t) {
  // w: 0..1 walking amount, run: 0..1 run blend ; phase n.ph
  const p = n.ph;
  const A = 0.5 + run * 0.5, B = 0.55 + run * 1.1, AA = 0.42 + run * 0.55, E = 0.22 + run * 1.2;
  for (let i = 0; i < 2; i++) {
    const q = p + (i ? Math.PI : 0), s = Math.sin(q), c = Math.cos(q);
    T.hip[i] += (s * A + 0.04) * w;
    T.kn[i] += -(Math.max(0, c) * B + 0.05 + run * 0.12) * w;
    T.sx[i] += -s * AA * w;
    T.ex[i] += (E + Math.max(0, -s) * 0.25) * w;
    T.sz[i] += (i ? 1 : -1) * 0.05 * w;
  }
  T.rootY += -Math.abs(Math.sin(p)) * (0.025 + run * 0.045) * w - run * 0.02 * w;
  T.tx += -(0.04 + run * 0.2) * w;
  T.ty += Math.sin(p) * (0.1 + run * 0.12) * w;
  T.tz += Math.sin(p) * 0.03 * w;
  void S; void t;
}

function aimArms(T, S, n, k = 1, kick = 0) {
  const heavy = S.gun === 'rifle' || S.gun === 'heavy' || S.gun === 'shotgun' || S.gun === 'smg';
  T.sx[1] += (1.5 - T.sx[1]) * k - kick * 0.25; T.sz[1] += (0.06 - T.sz[1]) * k; T.ex[1] += ((heavy ? 0.35 : 0.08) - T.ex[1]) * k;
  T.sx[0] += ((heavy ? 1.28 : 1.05) - T.sx[0]) * k; T.sz[0] += ((heavy ? 0.25 : 0.55) - T.sz[0]) * k; T.ex[0] += ((heavy ? 0.9 : 1.35) - T.ex[0]) * k;
  T.ty += (0.35 - T.ty) * k; T.tx += (-0.06 - T.tx) * k - kick * 0.05;
}

function buildTarget(a, dt, st) {
  const n = a.an, S = a.rig.S, T = n.T, t = n.t;
  for (const k of KEYS) T[k] = 0;
  for (const k of ['sx', 'sz', 'ex', 'hip', 'hipz', 'kn']) { T[k][0] = 0; T[k][1] = 0; }
  // idle base (breathing, weight shift, arms relaxed)
  const br = Math.sin(t * 1.7 + a.an.dir), sh = Math.sin(t * 0.6 + n.dir * 2);
  T.tx = br * 0.012 - S.stoop; T.tz = sh * 0.02; T.hy = Math.sin(t * 0.4 + n.dir) * 0.25; T.hx = S.stoop * 0.8;
  T.sz[0] = -0.08 + br * 0.01; T.sz[1] = 0.08 - br * 0.01; T.ex[0] = T.ex[1] = 0.18; T.sx[0] = T.sx[1] = 0.04;
  T.hipz[0] = sh * 0.02; T.hipz[1] = sh * 0.02;
  const walk = sm(0.3, 1.6, n.spd), run = sm(3.4, 6.2, n.spd);
  const upright = !['surrender', 'arrested', 'hide', 'defeat', 'carried', 'dodge', 'sit'].includes(st);
  if (upright) locomotion(T, n, S, walk, run, t);
  if (S.cane && st !== 'carried') { T.sx[0] = 0.15; T.ex[0] = 0.2; T.sz[0] = -0.05; }
  switch (st) {
    case 'aim': case 'runshoot': {
      aimArms(T, S, n, 1, n.fire > 0 ? n.fire / 0.18 : 0);
      if (st === 'aim') { T.hip[0] = 0.12; T.hip[1] = -0.1; T.kn[0] = -0.16; T.kn[1] = -0.2; T.rootY = -0.05; T.hipz[0] = T.hipz[1] = 0; }
      T.hy = 0; T.hx = -0.05;
      break;
    }
    case 'combat': {
      const strike = n.strike > 0 ? Math.sin((1 - n.strike / 0.28) * Math.PI) : 0;
      T.hip[0] = 0.42; T.hip[1] = -0.38; T.kn[0] = -0.5; T.kn[1] = -0.55; T.rootY = -0.12; T.ty = 0.5; T.tx = -0.12;
      T.sx[0] = 1.15; T.ex[0] = 1.95; T.sz[0] = 0.25; T.sx[1] = 1.0 + strike * 0.5; T.ex[1] = 1.9 - strike * 1.8; T.sz[1] = -0.12 + strike * 0.1;
      T.ty += strike * -0.5; T.hy = -0.25; T.hx = 0.05;
      if (n.spd > 0.5) { T.hip[0] += Math.sin(n.ph) * 0.3; T.hip[1] -= Math.sin(n.ph) * 0.3; }
      break;
    }
    case 'call': { T.sx[1] = 2.5; T.sz[1] = 0.25; T.ex[1] = 2.0; T.hx = 0.1; T.hy = -0.3; break; }
    case 'dodge': {
      const u = 1 - n.dodge / 0.55, s = Math.sin(u * Math.PI);
      T.rootY = -0.34 * s; T.tz = n.dside * 0.7 * s; T.tx = -0.25 * s; T.ty = -n.dside * 0.4 * s;
      T.hip[0] = 0.5 * s; T.hip[1] = -0.35 * s; T.kn[0] = -1.1 * s; T.kn[1] = -0.7 * s; T.hipz[0] = n.dside * 0.4 * s; T.hipz[1] = n.dside * 0.4 * s;
      T.sx[0] = 0.9 * s; T.sx[1] = 0.8 * s; T.sz[0] = -0.7 * s; T.sz[1] = 0.7 * s; T.ex[0] = T.ex[1] = 0.6 * s;
      break;
    }
    case 'hit': {
      const h = Math.max(0, Math.min(1, n.hit / 0.5));
      T.tx = 0.4 * h; T.hx = 0.35 * h; T.rootY = -0.06 * h; T.kn[0] = -0.3 * h; T.kn[1] = -0.2 * h;
      T.sx[0] = 0.5 * h; T.sx[1] = 0.3 * h; T.sz[0] = -0.9 * h; T.sz[1] = 0.9 * h; T.ex[0] = T.ex[1] = 0.5 * h;
      T.tz = n.dir * 0.1 * h;
      break;
    }
    case 'surrender': case 'arrested': {
      const kneel = 0.4;
      T.rootY = -kneel; T.hip[0] = T.hip[1] = 0.05; T.kn[0] = T.kn[1] = -1.58; T.hipz[0] = T.hipz[1] = 0.05;
      T.tx = 0.03; T.hx = 0.18;
      if (st === 'surrender') { T.sx[0] = T.sx[1] = 2.85; T.sz[0] = -0.28; T.sz[1] = 0.28; T.ex[0] = T.ex[1] = 0.3 + Math.sin(t * 9) * 0.04; }
      else { T.sx[0] = T.sx[1] = -0.55; T.sz[0] = 0.2; T.sz[1] = -0.2; T.ex[0] = T.ex[1] = 0.2; T.tx = -0.08; T.hx = 0.45; }
      break;
    }
    case 'hide': {
      T.rootY = -0.42; T.hip[0] = T.hip[1] = 1.15; T.kn[0] = T.kn[1] = -1.75; T.tx = -0.55; T.hx = 0.4;
      T.sx[0] = T.sx[1] = 2.35; T.sz[0] = -0.35; T.sz[1] = 0.35; T.ex[0] = T.ex[1] = 1.9;
      break;
    }
    case 'flee': {
      T.hy = Math.sin(t * 2) * 0.7; T.hx = 0.1;
      if (a.pool === 'civ') { T.ex[0] += 0.4; T.ex[1] += 0.4; T.sz[0] -= 0.12; T.sz[1] += 0.12; }
      break;
    }
    case 'plead': {
      T.sx[0] = T.sx[1] = 1.0 + Math.sin(t * 3) * 0.05; T.sz[0] = -0.1; T.sz[1] = 0.1; T.ex[0] = T.ex[1] = 2.1; T.tx = 0.08; T.hx = 0.2; T.kn[0] -= 0.12; T.kn[1] -= 0.12; T.rootY -= 0.04; T.tz = Math.sin(t * 17) * 0.015;
      break;
    }
    case 'wave': {
      T.sx[1] = 2.8; T.sz[1] = 0.3 + Math.sin(t * 7) * 0.45; T.ex[1] = 0.5 + Math.sin(t * 7) * 0.25; T.sx[0] = 0.25; T.ex[0] = 0.5; T.hx = -0.1;
      break;
    }
    case 'photo': {
      T.sx[1] = 1.45; T.ex[1] = 1.25; T.sz[1] = -0.2; T.sx[0] = 1.2; T.ex[0] = 1.3; T.sz[0] = 0.25; T.hx = 0.05; T.hy = 0; T.tx = -0.02;
      break;
    }
    case 'sit': {   // on a chair: thighs level, shins down, hands near the table
      T.hip[0] = T.hip[1] = 1.5; T.kn[0] = T.kn[1] = -1.5; T.hipz[0] = T.hipz[1] = 0.04; T.rootY = -0.47;
      T.sx[0] = T.sx[1] = 0.55; T.ex[0] = T.ex[1] = 0.85 + Math.sin(t * 0.9 + n.dir) * 0.08; T.sz[0] = -0.12; T.sz[1] = 0.12;
      T.tx = 0.04; T.hx = 0.08 + Math.sin(t * 0.5) * 0.05;
      break;
    }
    case 'talk': {  // conversational gestures
      const g = Math.sin(t * 3.1 + n.dir), h = Math.sin(t * 2.3);
      T.sx[1] = 0.45 + g * 0.18; T.ex[1] = 1.25 + h * 0.2; T.sz[1] = 0.15;
      T.sx[0] = 0.25 - g * 0.1; T.ex[0] = 0.9 - h * 0.2; T.sz[0] = -0.12;
      T.hy = Math.sin(t * 0.9) * 0.12; T.hx = Math.sin(t * 2.6) * 0.05;
      break;
    }
    case 'work': {  // hands busy at bench height (cooking, wrenching, stocking)
      const g = Math.sin(t * 4.2 + n.dir);
      T.sx[0] = T.sx[1] = 0.9; T.ex[0] = 1.1 + g * 0.18; T.ex[1] = 1.1 - g * 0.18; T.sz[0] = -0.1; T.sz[1] = 0.1;
      T.tx = -0.16; T.hx = 0.32;
      break;
    }
    case 'watch': {
      T.sx[0] = T.sx[1] = 0.55; T.ex[0] = T.ex[1] = 1.9; T.sz[0] = 0.2; T.sz[1] = -0.2; T.tx = -0.02; T.hx = -0.05; T.hy = Math.sin(t * 0.8) * 0.2;
      break;
    }
    case 'cheer': {
      const b = Math.abs(Math.sin(t * 5));
      T.sx[0] = T.sx[1] = 2.9 + Math.sin(t * 6) * 0.2; T.sz[0] = -0.4; T.sz[1] = 0.4; T.ex[0] = T.ex[1] = 0.2; T.rootY = b * 0.04; T.hx = -0.25; T.tx = -0.04;
      T.kn[0] = T.kn[1] = -0.15 * (1 - b);
      break;
    }
    case 'hostage': {
      T.sx[0] = T.sx[1] = 2.2; T.sz[0] = -0.25; T.sz[1] = 0.25; T.ex[0] = T.ex[1] = 0.7; T.tx = 0.12; T.hx = 0.2; T.kn[0] -= 0.25; T.kn[1] -= 0.25; T.rootY -= 0.07; T.tz = Math.sin(t * 22) * 0.02;
      break;
    }
    case 'carried': {
      T.sx[0] = T.sx[1] = -0.25; T.sz[0] = -0.2; T.sz[1] = 0.2; T.ex[0] = T.ex[1] = 0.1; T.hx = -0.45; T.tx = 0.1; T.hip[0] = T.hip[1] = 0.12; T.kn[0] = T.kn[1] = -0.25;
      break;
    }
    case 'defeat': {
      const u = Math.min(1, n.death / 0.85);
      T.fall = u * u * (3 - 2 * u) * n.dir;
      T.rootY = -0.2 * Math.sin(u * Math.PI); T.kn[0] = -0.8 * u; T.kn[1] = -0.5 * u; T.hip[0] = 0.3 * u; T.hip[1] = -0.2 * u;
      T.sx[0] = 1.1 * u; T.sx[1] = -0.5 * u; T.sz[0] = -1.2 * u; T.sz[1] = 1.0 * u; T.hx = 0.3 * u; T.tx = 0.25 * u;
      break;
    }
    default: break;
  }
}

function apply(a, snap) {
  const r = a.rig, c = a.an.cur;
  r.torso.rotation.set(c.tx, c.ty, c.tz);
  r.neck.rotation.set(c.hx, c.hy, 0);
  r.root.position.y = -1.1 / (a.group.scale.y || 1) + c.rootY;
  r.root.rotation.set(0, 0, 0);
  if (Math.abs(c.fall) > 0.001) {                                     // topple around the feet; falls backwards (+) or forwards (-)
    r.root.rotation.x = c.fall * (Math.PI / 2) * 0.96;
    r.root.position.y = -1.1 / (a.group.scale.y || 1) + 0.12 * Math.abs(c.fall);
  }
  for (let i = 0; i < 2; i++) {
    const A = r.arms[i], L = r.legs[i];
    A.sh.rotation.set(c.sx[i], 0, c.sz[i]); A.el.rotation.set(c.ex[i], 0, 0);
    L.hip.rotation.set(c.hip[i], 0, c.hipz[i] * (i ? 1 : -1)); L.kn.rotation.set(c.kn[i], 0, 0);
  }
  void snap;
}

/** advance one actor's animation. `ctx.player` for facing / dodge triggers; far actors are skipped / simplified (LOD). */
export function animateActor(a, dt, ctx, distSq) {
  if (!a.rig || !a.group.visible) return;
  const n = a.an;
  const far = distSq > 150 * 150;
  // fine detail LOD: forearms/shins vanish at range
  const fine = distSq < 90 * 90;
  if (n.fine !== fine) { n.fine = fine; for (let i = 0; i < 2; i++) { a.rig.arms[i].fo.visible = fine; a.rig.legs[i].sn.visible = fine; a.rig.head.visible = true; } }
  if (far && !n.snap) return;
  n.t += dt;
  // observed speed
  const dx = a.position.x - n.lx, dz = a.position.z - n.lz; n.lx = a.position.x; n.lz = a.position.z;
  const sp = Math.min(30, Math.hypot(dx, dz) / Math.max(dt, 1e-3));
  n.spd += (sp - n.spd) * Math.min(1, dt * 8);
  const rate = n.spd < 3.8 ? n.spd * 3.9 : 14.8 + (n.spd - 3.8) * 0.7;
  n.ph = (n.ph + rate * dt) % (TAU * 50);
  if (a.pool === 'thug') {
    if (a.alive) {
      if (a.health < n.prevHp - 0.01) n.hit = 0.5;
      n.prevHp = a.health;
      if (a.shotT > n.prevShot + 0.4 && (a.bhv === 'fight' || a.bhv === 'shield')) n.fire = 0.18;
      n.prevShot = a.shotT;
      n.hit = Math.max(0, n.hit - dt); n.fire = Math.max(0, n.fire - dt); n.strike = Math.max(0, n.strike - dt);
      if (a.rig.S.role === 'specialist' && a.bhv === 'fight' && n.strike <= 0 && Math.random() < dt * 0.8) n.strike = 0.28;
      // AI dodge: a hero aiming straight at a standing fighter makes him sidestep (real displacement, wall-checked)
      n.dodgeCd -= dt;
      if (n.dodge > 0) {
        n.dodge -= dt;
        const L = n.dside * 5.5 * Math.sin(Math.max(0, n.dodge) / 0.55 * Math.PI), yaw = a.group.rotation.y;
        const nx = a.position.x + Math.cos(yaw) * L * dt, nz = a.position.z - Math.sin(yaw) * L * dt;
        if (!isBlocked(ctx.world, nx, nz, 0.7)) { a.position.x = nx; a.position.z = nz; a.position.y = ctx.world.groundHeight(nx, nz) + 1.1; }
      } else if (a.bhv === 'fight' && !a.hostage && n.dodgeCd <= 0 && n.spd < 1) {
        const p = ctx.player, px = a.position.x - p.position.x, pz = a.position.z - p.position.z, d = Math.hypot(px, pz);
        if (d > 4 && d < 70) {
          const fx = -Math.sin(p.yaw || 0), fz = -Math.cos(p.yaw || 0), dot = (fx * px + fz * pz) / d;
          if (dot > 0.985 && Math.random() < dt * 1.2) { n.dodge = 0.55; n.dodgeCd = 2.5 + Math.random() * 2.5; n.dside = Math.random() < 0.5 ? 1 : -1; }
        }
      }
    } else {
      if (!a.arrested) { n.death += dt; if (n.death > 2.6) { a.group.visible = false; return; } }
    }
  }
  const st = stateOf(a); n.state = st;
  a.rig.phone.visible = st === 'photo';
  if (a.rig.S.gun) a.rig.gun.visible = !['surrender', 'arrested', 'defeat', 'carried'].includes(st) || (st === 'defeat' && n.death < 0.3);
  buildTarget(a, dt, st);
  const k = n.snap ? 1 : 1 - Math.exp(-dt * (st === 'defeat' || st === 'hit' || st === 'dodge' ? 26 : 12));
  lerpPose(n.cur, n.T, k);
  n.snap = false;
  apply(a, false);
}

import * as THREE from 'three';
import { INVASION } from './config.js';
import { CityDamage, patchCityMaterial } from './damage.js';
import { Leviathan } from './leviathan.js';
import { ChitauriSwarm } from './chitauri.js';
import { SkyPortal } from './portal.js';
import { sfx } from './sfx.js';
import { audio } from '../audio.js';
import { HulkFront } from '../hulk/front.js';

// ---------------------------------------------------------------------------
// Free Roam "LEVIATHAN" event director. Owns the creature, the Chitauri swarm
// and the city damage, and stitches them together:
//   * launch patterns (continuous trickle, timed waves, post-charge and
//     health-threshold deployments) out of the creature's flank bays,
//   * the boss entry EnemyManager / weapons see (multi-sphere hit volumes,
//     per-region damage multipliers, the original mouth volleys),
//   * scale cues: rumble that follows the nearest part of the body, groans,
//     roars, close-pass and impact camera shake, camera pull-back.
// ---------------------------------------------------------------------------
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const rand = (a, b) => a + Math.random() * (b - a);
const randi = (a, b) => Math.floor(rand(a, b + 1));
const pickW = (w) => {
  let s = 0;
  for (const k in w) s += w[k];
  let r = Math.random() * s;
  for (const k in w) { r -= w[k]; if (r <= 0) return k; }
  return Object.keys(w)[0];
};

const WAVES = {
  assault: { mix: { street: 6, hunter: 2 }, line: 'A troop wave is dropping into the streets, sir.' },
  rooftops: { mix: { roof: 6, hunter: 1 }, line: 'They are taking the rooftops. Watch your altitude.' },
  hunters: { mix: { hunter: 6, escort: 1 }, line: 'A hunter pack has your scent, sir. Incoming.' },
  screen: { mix: { escort: 5, hunter: 2, street: 1 }, line: 'It is screening itself with fighters.' },
};

const CALLOUTS = {
  dive: ['It is diving on the city.', 'Descending fast. Brace for impact on the skyline.'],
  weave: ['It is threading between the towers.', 'It is following the avenue. Those buildings will not survive it.'],
  circle: ['It is coiling around that tower.'],
  inspect: ['It is sizing up a building, sir.'],
  charge: ['It is going to ram that tower!', 'Ramming run. Get clear!'],
  swerve: ['Sharp turn. It is coming about.'],
  climb: ['It is climbing out.'],
};

export class Invasion {
  constructor(scene, world, fx, hud, enemies) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.hud = hud;
    this.enemies = enemies;
    // the city shaders learn to carve craters and take the creature's shadow
    const B = world.buildings;
    patchCityMaterial(B.facadeMat, { carve: true, shadow: true });
    patchCityMaterial(B.detMat, { carve: true, shadow: true });
    for (const p of B.props.pools) patchCityMaterial(p.mesh.material, { carve: true, shadow: true });
    if (world.roads) {
      patchCityMaterial(world.roads.roadMat, { shadow: true });
      patchCityMaterial(world.roads.groundMat, { shadow: true });
    }
    this.damage = new CityDamage(scene, world, fx);
    this.swarm = new ChitauriSwarm(scene, world, fx, enemies);
    this.lev = null;
    this.entry = null;
    this.frame = 0;
    this.queue = [];
    this.rumble = null;
    this.portal = null;
    // Hulk ally front (src/hulk/); main.js hands over `havoc` for traffic/crowd
    this.havoc = null;
    this.hulk = new HulkFront(this);
  }

  get active() { return !!(this.lev && !this.lev.dead); }

  // ------------------------------------------------------------- lifecycle
  // opts.portal: `pos` is the centre of a sky portal facing the ground; the
  // creature dives out of it vertically, then levels off over the city
  start(pos, opts = {}) {
    this.stop(false);
    const player = this.enemies.player;
    const lev = this.lev = new Leviathan(this.scene, this.world, this.fx, this.damage, {
      onImpact: (p, s, charging) => this._onImpact(p, s, charging),
      onCharge: (p) => this._onCharge(p),
      onStateChange: (name) => this._callout(name),
      onRoar: () => this._shake(lev.headPos(_v1), 700, 0.35),
    });
    lev.player = player;
    const facing = _v1.copy(player.position).sub(pos).setY(0);
    if (facing.lengthSq() < 1) facing.set(0, 0, 1);
    facing.normalize();
    if (opts.portal) {
      const R = opts.radius || 170;
      this.portal = new SkyPortal(this.scene, pos, R);
      sfx.portal?.(pos.clone());
      // head ~150 m inside the rift, nose straight down (a hint of lean toward
      // the player keeps the body frames well defined)
      const head = _v2.copy(pos).setY(pos.y + 150);
      const down = _v3.copy(facing).multiplyScalar(0.08).add(_v2.clone().set(0, -1, 0)).normalize();
      lev.spawn(head, down, { portal: pos });
    } else {
      lev.spawn(pos, facing);
    }

    const entry = this.entry = {
      kind: 'boss', label: 'LEVIATHAN',
      alive: true, health: INVASION.health, maxHealth: INVASION.health,
      radius: 24, position: new THREE.Vector3(), parts: lev.parts, group: lev.root,
      takeDamage: (amt, hitPos) => this._hitBoss(amt, hitPos),
      onDeath: () => this._bossDied(),
    };
    lev.headPos(entry.position);
    this.trickleT = opts.portal ? 11 : 6;
    this.waveT = opts.portal ? 20 : 14;
    this.volleyT = opts.portal ? 10 : 4;
    this.thresholds = [0.75, 0.5, 0.25];
    this.recentDmg = 0;
    this.groanT = rand(6, 10);
    this.passCd = 0;
    this.bumpCd = 0;
    this.calloutT = 0;
    this.lastCallout = '';
    this.waveBay = 0;
    this.rumble = sfx.rumble();
    this.hulk.onInvasionStart(opts);
    return entry;
  }

  stop(resetCity = true) {
    if (this.lev) { this.lev.dispose(); this.lev = null; }
    if (this.portal) { this.portal.dispose(); this.portal = null; }
    if (this.rumble) { this.rumble.stop(); this.rumble = null; }
    this.entry = null;
    this.queue.length = 0;
    this.hulk.stop();
    this.swarm.reset();
    if (resetCity) this.damage.reset();
    else this.damage.setCasters([]);
    const p = this.enemies.player;
    if (p) { p.camExtra = 0; p.camFovExtra = 0; }
  }

  // --------------------------------------------------------- boss combat
  _hitBoss(amt, hitPos) {
    const lev = this.lev, e = this.entry;
    if (!lev || !e.alive) return;
    const part = lev.nearestPart(hitPos || e.position);
    const dmg = amt * part.mult;
    this.recentDmg += dmg;
    if (hitPos) {
      const n = _v1.copy(hitPos).sub(part.center).normalize();
      // big target, big feedback
      this.fx.burst(hitPos, part.mult > 1.3 ? 14 : 8, { speed: 18, color: new THREE.Color(1, 0.55, 0.2), size: 2.2, lifetime: 0.5, gravity: 12 });
      if (Math.random() < 0.25 + dmg / 120) this.damage.chip(hitPos, n, part.kind === 'head' ? 5 : 3);
      if (part.kind === 'mouth' && Math.random() < 0.4) this.fx.flash(hitPos, 0xff6a30, 1.2, 0.15);
    }
    this.enemies._damage(e, dmg, hitPos);
    // it reacts when it is really being hurt
    if (this.recentDmg > 110 && e.alive) {
      this.recentDmg = 0;
      lev.flinch = 1;
      sfx.groan(lev.headPos(_v2));
      const st = lev.st.name;
      if ((st === 'highPass' || st === 'climb' || st === 'circle') && Math.random() < 0.45) lev._enter('swerve');
    }
    const frac = e.health / e.maxHealth;
    while (this.thresholds.length && frac < this.thresholds[0]) {
      this.thresholds.shift();
      lev._enter('roar');
      this._wave(this.thresholds.length === 0 ? 'hunters' : pickW({ assault: 1, rooftops: 1, screen: 1 }), true);
      this.hud.jarvis(this.thresholds.length === 0 ? 'It is badly wounded and furious. Finish it!' : 'Armour breach confirmed. It is emptying its bays.');
    }
  }

  _bossDied() {
    const lev = this.lev;
    if (!lev) return;
    lev.die();
    this.swarm.collapse();
    this.queue.length = 0;
    this.hud.jarvis('Its control signal is gone. The Chitauri are dropping out of the sky.');
    this._shake(lev.headPos(_v1), 1200, 0.8);
  }

  // ---------------------------------------------------------- deployment
  _queue(role, delay, bay = null) { this.queue.push({ role, delay, bay }); }

  _trickle() {
    const n = randi(INVASION.trickleSize[0], INVASION.trickleSize[1]);
    for (let i = 0; i < n; i++) this._queue(pickW({ escort: 3, hunter: 3, street: 2.2, roof: 2 }), i * rand(0.1, 0.35));
  }

  _wave(type, announce = false) {
    const W = WAVES[type];
    const n = randi(INVASION.waveSize[0], INVASION.waveSize[1]);
    // pods launch in sequence down the flank: a visible ripple head -> tail
    const bays = this.lev.bays.length;
    const side = Math.random() < 0.5 ? 0 : 1;
    for (let i = 0; i < n; i++) {
      const bay = ((Math.floor(i / 2) * 2 + ((i + side) % 2)) % bays);
      this._queue(pickW(W.mix), i * rand(0.11, 0.2), bay);
    }
    if (announce || Math.random() < 0.6) this.hud.jarvis(W.line);
  }

  _processQueue(dt) {
    const lev = this.lev;
    let hunters = 0;
    for (const u of this.swarm.units) if (u.alive && (u.role === 'hunter' || u.role === 'skirmish')) hunters++;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i];
      q.delay -= dt;
      if (q.delay > 0) continue;
      this.queue.splice(i, 1);
      let role = q.role;
      if (role === 'hunter' && hunters >= INVASION.maxHunters) role = Math.random() < 0.5 ? 'escort' : 'street';
      const b = lev.bays[q.bay !== null ? q.bay : Math.floor(Math.random() * lev.bays.length)];
      const pos = lev.bayWorld(b, _v1, _v2);
      const vel = _v3.copy(lev.vel).multiplyScalar(0.7).addScaledVector(_v2, rand(24, 38));
      vel.y -= rand(4, 12);
      const u = this.swarm.spawn(pos, vel, role);
      if (!u) continue;
      if (role === 'hunter') hunters++;
      lev.bayFlash = 1;
      this.fx.burst(pos, 8, { speed: 14, color: new THREE.Color(1, 0.5, 0.18), size: 2, lifetime: 0.4 });
      this.fx.smokeSpawn(pos, _v3.copy(_v2).multiplyScalar(6), new THREE.Color(0.12, 0.11, 0.1), 0.4, 3, 6, 2.5, 0);
      if (pos.distanceTo(this.enemies.player.position) < 900) sfx.deploy(pos.clone());
    }
  }

  // ----------------------------------------------------- scale & feedback
  _shake(at, radius, amount) {
    const p = this.enemies.player;
    if (!p) return;
    const d = p.position.distanceTo(at);
    if (d > radius) return;
    p.shake = Math.min(1, (p.shake || 0) + amount * (1 - d / radius));
  }

  _onImpact(point, strength, charging) {
    this._shake(point, 520, Math.min(0.9, (charging ? 0.9 : 0.25) * Math.min(1.5, strength / 18)));
    this.swarm.blast(point, strength * 3, 25);
  }

  _onCharge(point) {
    this.hud.alert('STRUCTURAL COLLAPSE', 'crit', 2);
    sfx.crash(point, 1);
    audio.explosion(true, point);
    // after a ram it disgorges troops onto the wrecked block
    this._wave(Math.random() < 0.5 ? 'assault' : 'rooftops');
  }

  _callout(name) {
    if (!this.lev || this.lev.dead) return;
    const lines = CALLOUTS[name];
    if (!lines || this.calloutT > 0 || name === this.lastCallout) return;
    if (name !== 'charge' && Math.random() < 0.5) return;
    this.calloutT = 14;
    this.lastCallout = name;
    this.hud.jarvis(lines[Math.floor(Math.random() * lines.length)]);
  }

  _volley(dt, player) {
    // the original capital-ship volleys, now fired from the mouth
    const lev = this.lev, e = this.entry;
    this.volleyT -= dt;
    if (this.volleyT > 0 || player.dead || player.indoors) return;
    const mouth = lev.mouthPos(_v1);
    const dist = mouth.distanceTo(player.position);
    if (dist > 750) { this.volleyT = 1; return; }
    const enraged = e.health < e.maxHealth * 0.45;
    this.volleyT = enraged ? 1.4 : 2.4;
    for (let i = 0; i < (enraged ? 6 : 4); i++) {
      const dir = _v2.copy(player.position).addScaledVector(player.velocity, dist / 160).sub(mouth).normalize();
      dir.x += (Math.random() - 0.5) * 0.1;
      dir.y += (Math.random() - 0.5) * 0.1;
      dir.z += (Math.random() - 0.5) * 0.1;
      this.enemies.fireShot(_v3.copy(mouth).addScaledVector(dir, 6), dir.normalize(), 160, 12);
    }
    lev.jawTarget = Math.max(lev.jawTarget, 0.5);
    this.fx.flash(mouth, 0xff6a30, 2, 0.2);
    if (mouth.distanceTo(player.position) < 400) audio.missile();   // distant volleys stay silent
  }

  _proximity(dt, player, camera) {
    const lev = this.lev;
    // nearest point of the body to the player / camera
    let best = Infinity, bestPart = null;
    for (const part of lev.parts) {
      const d = part.center.distanceTo(player.position) - part.r;
      if (d < best) { best = d; bestPart = part; }
    }
    // physically close to the creature: its voice and body take the mix
    if (!lev.dead && best < 260) audio.setFocus('lev.', 0.5, { duck: 0.35, prio: 1 });
    // pull the camera back and widen it so the scale reads
    const k = THREE.MathUtils.clamp(1 - best / 600, 0, 1);
    player.camExtra = THREE.MathUtils.lerp(player.camExtra || 0, lev.dead ? 0 : k * 4.5, Math.min(1, dt * 1.5));
    player.camFovExtra = THREE.MathUtils.lerp(player.camFovExtra || 0, lev.dead ? 0 : k * 9, Math.min(1, dt * 1.5));
    // rumble follows the closest part of the body
    if (this.rumble && bestPart) {
      let cBest = Infinity, cPos = bestPart.center;
      for (const part of lev.parts) {
        const d = part.center.distanceTo(camera.position) - part.r;
        if (d < cBest) { cBest = d; cPos = part.center; }
      }
      this.rumble.set(cPos, lev.dead ? 0 : 1, lev.speed);
    }
    if (lev.dead || player.dead) return;
    // thundering close pass
    this.passCd -= dt;
    if (best < 70 && lev.speed > 35 && this.passCd <= 0) {
      this.passCd = 6;
      sfx.passBy(bestPart.center.clone());
      player.shake = Math.min(1, (player.shake || 0) + 0.35);
    }
    // body contact: shoved aside and hurt
    this.bumpCd -= dt;
    if (best < 1.5 && this.bumpCd <= 0 && !player.indoors) {
      this.bumpCd = 0.8;
      const away = _v1.copy(player.position).sub(bestPart.center).normalize();
      player.position.copy(bestPart.center).addScaledVector(away, bestPart.r + 2);
      player.velocity.addScaledVector(away, 45).addScaledVector(lev.vel, 0.4);
      player.takeDamage(10);
      player.shake = Math.min(1, (player.shake || 0) + 0.6);
      this.fx.sparks(player.position.clone(), new THREE.Color(1, 0.7, 0.3));
    }
  }

  // -------------------------------------------------------------- update
  update(dt, camera) {
    this.frame++;
    const player = this.enemies.player;
    const lev = this.lev;
    this.calloutT -= dt;
    if (this.portal) {
      const P = this.portal;
      P.update(dt);
      // once the tail is through, the rift collapses behind it
      if (P.state === 'open' && (!lev || lev.dead || lev.emerged)) {
        P.close();
        sfx.portal?.(P.center.clone(), true);
      }
      if (P.state === 'closing' && lev) lev.setClip(null);
      if (P.done) { P.dispose(); this.portal = null; }
    }
    if (lev) {
      lev.update(dt, this.frame);
      this.damage.setCasters(lev.casters.slice(0, lev.casterCount || 0));
      if (this.entry) lev.headPos(this.entry.position);
      if (!lev.dead) {
        this.recentDmg = Math.max(0, this.recentDmg - dt * 40);
        // continuous small launches + periodic big waves while it moves
        this.trickleT -= dt;
        if (this.trickleT <= 0) { this.trickleT = rand(...INVASION.trickleEvery); this._trickle(); }
        this.waveT -= dt;
        if (this.waveT <= 0) { this.waveT = rand(...INVASION.waveEvery); this._wave(pickW({ assault: 3, rooftops: 2, hunters: 2, screen: 2 })); }
        this._processQueue(dt);
        this._volley(dt, player);
        this.groanT -= dt;
        if (this.groanT <= 0) { this.groanT = rand(9, 16); sfx.groan(lev.headPos(_v1).clone()); }
      }
      this._proximity(dt, player, camera);
      if (lev.finished) {
        lev.dispose();
        this.lev = null;
        this.damage.setCasters([]);
        if (this.rumble) { this.rumble.stop(); this.rumble = null; }
        player.camExtra = 0; player.camFovExtra = 0;
      }
    }
    this.swarm.update(dt, player, this.lev, camera);
    this.hulk.update(dt, camera);
    this.damage.update(dt, camera);
  }
}

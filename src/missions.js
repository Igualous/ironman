import * as THREE from 'three';
import { audio } from './audio.js';
import { CITY_EXTENT } from './world.js';
import { pickRoadSpot, regionOf } from './world/events/spawner.js';
import { spawnableTypes, isLive, CATEGORIES } from './world/events/registry.js';
import { categoryMult, BOARD_CAPS, DEFAULT_CAP, BOARD_MEMORY, boardTypeMult, boardCatMult, rollSpecialBoost, pickIndex } from './world/events/weights.js';
import { genRingPath, clampRings, MAX_RINGS } from './world/events/ringpath.js';

const _v = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Contract catalog (Free Roam side missions, not a campaign). L opens the
// catalog, arrows pick, Enter accepts ONE contract; its site lights up green on
// the map (M) and the HUD, and the mission starts when the player reaches it.
// ---------------------------------------------------------------------------
const BOARD_SIZE = 7;          // jobs listed at once
const BOARD_TTL = 240;
const MIN_SPACING = 250;       // m between two board sites
const TRIES = 90;              // location attempts per board roll         // s before the board is rerolled
const SKIP = new Set(['villain']);   // staged threats keep their own warning/clue flow
const CAT_COL = { contract: '#ffc857', ...Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [k, v.color])) };
const CAT_LABEL = { contract: 'CONTRACT', ...Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [k, v.label])) };
const START_R = 70;            // horizontal distance to the site that starts the mission
const GREEN = '#58ff8a';
const CAT_CSS = `
#missionCat { display: none; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 560px; max-height: 86vh; overflow-y: auto; padding: 14px 16px; background: rgba(3,12,20,0.92); border: 1px solid var(--hud-dim); font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); z-index: 30; letter-spacing: 0.05em; }
#missionCat h3 { margin: 0 0 8px; font-size: 13px; letter-spacing: 0.3em; color: var(--gold); }
#missionCat .m { padding: 6px 10px; margin-bottom: 4px; border-left: 3px solid transparent; background: rgba(111,227,255,0.04); }
#missionCat .m.sel { border-left-color: ${GREEN}; background: rgba(88,255,138,0.10); }
#missionCat .m b { letter-spacing: 0.14em; } #missionCat .cat { font-size: 10px; letter-spacing: 0.2em; margin-right: 8px; } #missionCat .m .tag { float: right; font-size: 11px; opacity: 0.8; }
#missionCat .m .tag.on { color: ${GREEN}; opacity: 1; } #missionCat .d { font-size: 12px; opacity: 0.7; }
#missionCat .f { margin-top: 8px; font-size: 10px; letter-spacing: 0.16em; opacity: 0.7; }
`;

export class MissionManager {
  constructor(scene, world, enemies, player, fx, hud) {
    this.scene = scene;
    this.world = world;
    this.enemies = enemies;
    this.player = player;
    this.fx = fx;
    this.hud = hud;

    this.active = null;       // mission running
    this.accepted = null;     // mission accepted, waiting for the player at its site
    this.site = new THREE.Vector3();
    this.done = new Set();    // titles completed at least once (replayable)
    this.sel = 0;
    this.living = null;       // set by main.js: living-world side jobs join the board
    this.board = [];
    this._activeEntry = null;
    this._clock = 0;
    this._rollAt = 0;
    this.index = -1;          // dev scripts: startNext() runs missions[index + 1]
    this.open = false;
    this.rings = [];
    this.ringIndex = 0;
    this.killCount = 0;
    this._siteMarker = { position: new THREE.Vector3(), label: '', type: 'mission' };
    this._buildUI();

    enemies.onKill = (e) => this._onKill(e);

    this.missions = [
      {
        title: 'TRAINING DAY',
        site: [260, -320],
        brief: 'Calibration flight. Hit every checkpoint ring.',
        start: () => this._spawnRings(10),
        objective: () => `Fly through the checkpoints`,
        progress: () => `${this.ringIndex} / ${this.rings.length}`,
        done: () => this.ringIndex >= this.rings.length,
        markers: () => {
          const next = this.rings[this.ringIndex];
          return next ? [{ position: next.position, label: 'CHECKPOINT', type: 'objective' }] : [];
        },
      },
      {
        title: 'SWARM PROTOCOL',
        site: [-640, 280],
        brief: 'Hostile HK drones inbound. Clear the skies.',
        kind: 'drone',
        start: () => this._spawnDrones(12),
        objective: () => 'Destroy the drone swarm',
        progress: () => `${this.killCount} / 12`,
        done: () => this.killCount >= 12,
        markers: () => this._enemyMarkers(),
      },
      {
        title: 'ROOFTOP SIEGE',
        site: [560, 520],
        brief: 'AA turrets are locking down the district. Take them out.',
        kind: 'turret',
        start: () => this._spawnTurrets(6),
        objective: () => 'Destroy the AA turrets',
        progress: () => `${this.killCount} / 6`,
        done: () => this.killCount >= 6,
        markers: () => this._enemyMarkers(),
      },
      {
        title: 'LEVIATHAN',
        site: [-260, -760],
        brief: 'A Leviathan is entering the city with a Chitauri army aboard. End it.',
        kind: 'boss',
        start: () => {
          // a rift tears open high over the city, in front of the player, and
          // the creature dives out of it straight down at the streets
          const p = this.player.position;
          const yaw = this.player.yaw || 0;
          const at = new THREE.Vector3(
            THREE.MathUtils.clamp(p.x - Math.sin(yaw) * 650, -900, 900), 640,
            THREE.MathUtils.clamp(p.z - Math.cos(yaw) * 650, -950, 900));
          this.enemies.spawnBoss(at, { portal: true });
          this.hud.jarvis('Sir, something is tearing a hole in the sky. Massive energy reading.');
          setTimeout(() => this.hud.jarvis('That is not a ship. It is alive, and it is enormous.'), 5500);
        },
        objective: () => 'Destroy the Leviathan',
        progress: () => {
          const sw = this.enemies.invasion.swarm;
          return `${sw.activeCount} CHITAURI · ${sw.kills} DOWN`;
        },
        done: () => this.killCount >= 1 && !this.enemies.boss,
        markers: () => {
          // the creature is always marked, plus the nearest soldiers
          const boss = this.enemies.boss;
          const rest = this._enemyMarkers().filter((m) => m.label !== 'LEVIATHAN').slice(0, 7);
          return boss ? [{ position: boss.position, label: boss.label, type: 'enemy' }, ...rest] : rest;
        },
      },
    ];
  }

  // ------------------------------------------------------------- catalog UI
  _buildUI() {
    const st = document.createElement('style'); st.textContent = CAT_CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.id = 'missionCat';
    (document.getElementById('hud') || document.body).appendChild(this.el);
  }

  // ------------------------------------------------------------ the board
  // A random selection rerolled every few minutes and after each finished job:
  // the four contracts (random site each roll) mixed with living-world side jobs
  // (rescues, collapsed entrances, gang operations, chases, fires...). Side jobs
  // are drafted (real name/description/variant) and only enter the world when accepted.
  _rollBoard() {
    const keep = this.board.filter((e) => e === this.accepted || e === this._activeEntry);
    const p = this.player.position;
    const pool = this.missions.map((m) => ({ kind: 'contract', m }));
    const L = this.living;
    if (L?.enabled) {
      const done = Object.values(L.save.data.completed).reduce((a, b) => a + b, 0);
      for (const def of spawnableTypes()) {
        if (!def.pickLocation || def.scale === 'large' || SKIP.has(def.id)) continue;
        if (def.gate && !def.gate(L)) continue;
        if ((def.minCompleted || 0) > done) continue;
        if (L.events.some((e) => e.type === def.id && isLive(e.state))) continue;   // already happening in the city
        pool.push({ kind: 'event', def });
      }
    }
    // weighted sampling without replacement: category table x time/region/active events x board memory x def.weight
    const board = [...keep], perCat = {}, regions = new Set();
    for (const e of keep) { perCat[e.cat] = (perCat[e.cat] || 0) + 1; if (e.ev?.region) regions.add(e.ev.region); }
    const hist = this._boardHist || (this._boardHist = []);
    const env = L?.ctx?.env, hour = env?.hours ?? 12, weather = env?.weatherKey;
    const active = new Set((L?.events || []).filter((e) => isLive(e.state)).map((e) => e.type));
    const special = rollSpecialBoost();
    const catOf = (c) => (c.kind === 'contract' ? 'contract' : c.def.category);
    const w = pool.map((c) => {
      const cat = catOf(c), id = c.kind === 'contract' ? 'contract:' + c.m.title : c.def.id;
      if (keep.some((k) => (k.m && k.m === c.m) || (k.type && k.type === c.def?.id))) return 0;
      return categoryMult(cat, { hour, weather, active, special }) * boardCatMult(hist, cat) * boardTypeMult(hist, id) * (c.kind === 'contract' ? 1 : Math.max(c.def.weight ?? 1, 0.3));
    });
    let tries = 0; const fails = [];
    while (board.length < BOARD_SIZE && tries++ < TRIES) {
      const ws = w.map((x, i) => ((perCat[catOf(pool[i])] || 0) >= (BOARD_CAPS[catOf(pool[i])] ?? DEFAULT_CAP) ? 0 : x));
      const i = pickIndex(ws);
      if (i < 0) break;
      const c = pool[i], cat = catOf(c);
      const w0 = w[i]; w[i] = 0;                                  // without replacement; a failed site gets one retry at half weight
      const retry = () => { fails[i] = (fails[i] || 0) + 1; if (fails[i] < 2) w[i] = w0 * 0.5; };
      let entry = null;
      if (c.kind === 'contract') {
        const at = pickRoadSpot(this.world, p, 350, 1100) || new THREE.Vector3(c.m.site[0], 0, c.m.site[1]);
        if (board.some((b) => Math.hypot(b.pos.x - at.x, b.pos.z - at.z) < MIN_SPACING)) { retry(); continue; }
        if (regions.has(regionOf(at.x, at.z)) && Math.random() < 0.6) { retry(); continue; }
        entry = { kind: 'contract', m: c.m, cat, title: c.m.title, brief: c.m.brief, pos: at, region: regionOf(at.x, at.z) };
      } else {
        try {
          const pos = c.def.pickLocation(L.ctx, p);
          if (!pos || board.some((b) => Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z) < MIN_SPACING)) { retry(); continue; }
          const region = regionOf(pos.x, pos.z);
          if (regions.has(region) && Math.random() < 0.6) { retry(); continue; }   // prefer a different district
          const fit = (c.def.regions ? (c.def.regions[region] ?? 0.35) / 1.2 : 1) * (categoryMult(cat, { region }) / categoryMult(cat));
          if (Math.random() > Math.min(1, fit)) { retry(); continue; }   // district fit
          const ev = L.draft(c.def.id, pos, { region });
          entry = { kind: 'event', type: c.def.id, ev, cat, title: ev.name, brief: ev.desc || '', pos: ev.pos, region };
        } catch (err) { console.warn('[missions] draft failed', c.def.id, err); continue; }
      }
      perCat[cat] = (perCat[cat] || 0) + 1;
      regions.add(entry.region);
      board.push(entry);
    }
    hist.push({ types: board.map((e) => (e.kind === 'contract' ? 'contract:' + e.title : e.type)), cats: board.map((e) => e.cat) });
    if (hist.length > BOARD_MEMORY) hist.shift();
    this.board = board;
    this._rollAt = this._clock + BOARD_TTL;
    if (this.sel >= board.length) this.sel = 0;
  }

  toggleCatalog(on = !this.open) {
    this.open = on;
    this.el.style.display = on ? 'block' : 'none';
    if (on) {
      if (!this.board.length || this._clock > this._rollAt) this._rollBoard();
      const cur = this.board.indexOf(this.accepted || this._activeEntry);
      if (cur >= 0) this.sel = cur;
      this._render();
      audio.ui(660);
    }
  }

  _render() {
    if (!this.open) return;
    const p = this.player.position, esc = (x) => String(x).replace(/[<>&]/g, '');
    const rows = this.board.map((e, i) => {
      const d = Math.round(Math.hypot(e.pos.x - p.x, e.pos.z - p.z));
      const running = e === this._activeEntry || (e === this.accepted && e.ev && e.ev.state === 'active');
      const tag = running ? '<span class="tag on">IN PROGRESS</span>'
        : e === this.accepted ? `<span class="tag on">ACCEPTED · ${d} M</span>`
          : `<span class="tag">${d} M</span>`;
      const c = CAT_COL[e.cat] || '#6fe3ff';
      return `<div class="m${i === this.sel ? ' sel' : ''}">${tag}<span class="cat" style="color:${c}">${CAT_LABEL[e.cat] || e.cat.toUpperCase()}</span><b>${esc(e.title)}</b><div class="d">${esc(e.brief)}</div></div>`;
    }).join('') || '<div class="d">No jobs right now.</div>';
    const left = Math.max(0, Math.ceil((this._rollAt - this._clock) / 60));
    this.el.innerHTML = `<h3>MISSION CATALOG</h3>${rows}<div class="f">\u2191 \u2193 SELECT · ENTER ACCEPT · BACKSPACE DROP · L CLOSE</div><div class="f">NEW JOBS IN ${left} MIN</div>`;
  }

  // keys while the catalog is open; returns true when consumed
  key(code) {
    if (code === 'KeyL') { this.toggleCatalog(); return true; }
    if (!this.open) return false;
    const n = this.board.length || 1;
    if (code === 'ArrowUp' || code === 'ArrowLeft') { this.sel = (this.sel - 1 + n) % n; audio.ui(520); this._render(); return true; }
    if (code === 'ArrowDown' || code === 'ArrowRight') { this.sel = (this.sel + 1) % n; audio.ui(520); this._render(); return true; }
    if (code === 'Enter') { this.accept(this.sel); this._render(); return true; }
    if (code === 'Backspace') { this.drop(); this._render(); return true; }
    if (code === 'Escape') { this.toggleCatalog(false); return true; }
    return false;
  }

  get busy() { return !!this.active || !!(this.accepted?.ev && this.accepted.ev.state === 'active'); }

  accept(i) {
    const e = this.board[i];
    if (!e) return false;
    if (e === this.accepted) { this.toggleCatalog(false); return true; }
    if (this.busy) { this.hud.jarvis(`Finish ${(this.active || this.accepted).title} first, sir.`); return false; }
    this.drop(true);
    this.accepted = e;
    if (e.kind === 'event') {
      const L = this.living, ev = e.ev;
      if (!L.events.includes(ev)) L.adopt(ev);
      ev.discovered = true;
      ev.expireAt = L.time + 1e7;              // an accepted job waits for the player
      L.save.data.tracked = ev.id; L.save.touch();
    }
    const y = e.kind === 'event' ? e.pos.y : this.world.supportHeight(e.pos.x, e.pos.z);
    this.site.set(e.pos.x, y + 14, e.pos.z);
    this._siteMarker.position.copy(this.site);
    this._siteMarker.label = 'MISSION: ' + e.title;
    this.hud.banner('CONTRACT ACCEPTED');
    this.hud.jarvis(`${e.title} accepted. The site is marked green on your map, sir.`);
    audio.ui(990);
    this.toggleCatalog(false);
    return true;
  }

  drop(silent = false) {
    const e = this.accepted;
    if (!e) return;
    if (e.kind === 'event' && e.ev.state === 'active') { this.hud.jarvis('That job is already under way, sir.'); return; }
    if (e.kind === 'event' && this.living.events.includes(e.ev)) {
      // back on the board as a lead: it expires on its own like any other
      e.ev.expireAt = this.living.time + 300;
      if (this.living.save.data.tracked === e.ev.id) this.living.save.data.tracked = null;
    }
    if (!silent) this.hud.jarvis(`${e.title} dropped.`);
    this.accepted = null;
  }

  // the accepted job's site, for the city map
  mapPoint() {
    const e = this.accepted || this._activeEntry;
    if (!e && !this.active) return null;
    const ev = e?.ev;
    if (ev) return { x: ev.pos.x, z: ev.pos.z, title: e.title, active: ev.state === 'active' };
    return { x: this.site.x, z: this.site.z, title: (e || this.active).title, active: !!this.active };
  }

  _begin(m, entry = null) {
    this.accepted = null;
    this._activeEntry = entry;
    this.active = m;
    this.killCount = 0;
    m.start();
    this.hud.banner(m.title);
    this.hud.jarvis(m.brief);
    audio.ui(990);
  }

  // accepted side job: follow it through evolutions until it ends
  _watchEvent() {
    const e = this.accepted, L = this.living;
    let ev = e.ev;
    if (!L.events.includes(ev)) {
      const next = ev.outcome === 'evolved' ? L.tracked : null;   // the situation escalated into a new event
      if (next && next.chain) { e.ev = ev = next; e.title = next.name; e.pos = next.pos; this._siteMarker.label = 'MISSION: ' + next.name; return; }
      if (ev.state === 'completed') this.done.add(e.title);
      this.board.splice(this.board.indexOf(e), 1);
      this.accepted = null;
      this._rollAt = Math.min(this._rollAt, this._clock + 20);     // fresh jobs soon after one ends
      return;
    }
    this.site.set(ev.pos.x, ev.pos.y + 14, ev.pos.z);
    this._siteMarker.position.copy(this.site);
    const d = Math.hypot(ev.pos.x - this.player.position.x, ev.pos.z - this.player.position.z);
    if (ev.state !== 'active') this.hud.setObjective(e.title, 'Reach the green marker to begin', `${Math.round(d)} M`);
    else this.hud.setObjective(e.title, ev.objectives.find((o) => !o.done && !o.optional)?.text || 'In progress', '');
  }

  // kept for dev scripts: accept + start the next mission right where the player is
  startNext() {
    if (this.active) return;
    const m = this.accepted?.m || this.missions[this.index + 1] || this.missions.find((x) => !this.done.has(x.title)) || this.missions[0];
    this.accepted = null;
    this.site.copy(this.player.position);
    this._begin(m);
  }

  _onKill(enemy) {
    if (this.active && (!this.active.kind || enemy.kind === this.active.kind)) this.killCount++;
    if (enemy.kind === 'boss') this.hud.jarvis('Direct hit. The Leviathan is down, sir.');
  }

  _enemyMarkers() {
    return this.enemies.list
      .filter((e) => e.alive)
      .sort((a, b) => a.position.distanceTo(this.player.position) - b.position.distanceTo(this.player.position))
      .slice(0, 8)
      .map((e) => ({ position: e.position, label: e.label, type: 'enemy' }));
  }

  _spawnRings(count) {
    this._clearRings();
    this.ringIndex = 0;
    const geo = new THREE.TorusGeometry(11, 0.8, 10, 36);
    const n = clampRings(count);                                   // never above MAX_RINGS
    const path = genRingPath([this.player.position.x, this.player.position.y + 60, this.player.position.z - 120], { n, world: this.world, bounds: CITY_EXTENT, dist: [150, 230] });
    for (let i = 0; i < path.length; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffc857, transparent: true, opacity: 0.85,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(geo, mat);
      ring.position.set(path[i][0], path[i][1], path[i][2]);
      const nx = path[i + 1] || [path[i][0] + (path[i][0] - (path[i - 1]?.[0] ?? path[i][0])), path[i][1], path[i][2] + (path[i][2] - (path[i - 1]?.[2] ?? path[i][2]))];
      ring.lookAt(nx[0], nx[1], nx[2]);
      this.scene.add(ring);
      this.rings.push(ring);
    }
    if (this.rings.length > MAX_RINGS) console.warn('[missions] ring clamp');
  }

  _clearRings() {
    for (const r of this.rings) {
      this.scene.remove(r);
      r.material.dispose();
    }
    this.rings.length = 0;
  }

  _spawnDrones(count) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 220 + Math.random() * 260;
      const pos = new THREE.Vector3(
        this.player.position.x + Math.cos(a) * r,
        90 + Math.random() * 140,
        this.player.position.z + Math.sin(a) * r
      );
      pos.x = THREE.MathUtils.clamp(pos.x, -CITY_EXTENT, CITY_EXTENT);
      pos.z = THREE.MathUtils.clamp(pos.z, -CITY_EXTENT, CITY_EXTENT);
      this.enemies.spawnDrone(pos);
    }
  }

  _spawnTurrets(count) {
    // Place turrets only on EXPOSED rooftops. Tiered towers are built from
    // stacked colliders, so a lower tier's top has more building above it —
    // a turret there would be buried inside the tower and unhittable. A
    // collider is a true roof at its center only if nothing taller covers it.
    const roofs = this.world.colliders
      .filter((c) => {
        if (c.tag !== 'building' || c.max.y < 35 || c.max.y > 165) return false; // reachable band
        const x = (c.min.x + c.max.x) / 2;
        const z = (c.min.z + c.max.z) / 2;
        return this.enemies.supportHeight(x, z) <= c.max.y + 0.5;
      })
      .sort(() => Math.random() - 0.5);
    const chosen = [];
    for (const c of roofs) {
      if (chosen.length >= count) break;
      const x = (c.min.x + c.max.x) / 2;
      const z = (c.min.z + c.max.z) / 2;
      if (chosen.some((p) => p.distanceTo(_v.set(x, 0, z)) < 200)) continue;
      const pos = new THREE.Vector3(x, c.max.y, z);
      chosen.push(new THREE.Vector3(x, 0, z));
      this.enemies.spawnTurret(pos);
    }
    // fallback if the city didn't have enough spaced roofs
    while (chosen.length < count) {
      const pos = new THREE.Vector3(
        (Math.random() - 0.5) * CITY_EXTENT, 0, (Math.random() - 0.5) * CITY_EXTENT
      );
      pos.y = this.enemies.supportHeight(pos.x, pos.z);
      chosen.push(pos);
      this.enemies.spawnTurret(pos);
    }
  }

  update(dt) {
    this._clock += dt;
    if (this.open) { this._uiAcc = (this._uiAcc || 0) + dt; if (this._uiAcc > 0.5) { this._uiAcc = 0; this._render(); } }
    if (!this.active) {
      if (this.accepted?.kind === 'event') this._watchEvent();
      else if (this.accepted) {
        const p = this.player.position, d = Math.hypot(this.site.x - p.x, this.site.z - p.z);
        this.hud.setObjective(this.accepted.title, 'Reach the green marker to begin', `${Math.round(d)} M`);
        if (d < START_R) this._begin(this.accepted.m, this.accepted);
      } else {
        this.hud.setObjective('FREE ROAM', 'Press L to open the mission catalog');
      }
      return;
    }

    // checkpoint rings
    if (this.rings.length && this.ringIndex < this.rings.length) {
      const next = this.rings[this.ringIndex];
      next.rotation.z += dt * 1.5;
      const d = this.player.position.distanceTo(next.position);
      if (d < 13) {
        this.scene.remove(next);
        this.ringIndex++;
        this.fx.ring(next.position, new THREE.Color(1, 0.85, 0.4), 22, 0.5);
        audio.checkpoint();
        if (this.ringIndex < this.rings.length) {
          this.hud.jarvis(`Checkpoint ${this.ringIndex} of ${this.rings.length}.`);
        }
      }
      // glow the active ring brighter than the rest
      this.rings.forEach((r, i) => {
        r.material.opacity = i === this.ringIndex ? 0.95 : i > this.ringIndex ? 0.25 : 0;
      });
    }

    this.hud.setObjective(this.active.title, this.active.objective(), this.active.progress());

    if (this.active.done()) this._complete();
  }

  _complete() {
    this.done.add(this.active.title);
    if (this._activeEntry) { this.board.splice(this.board.indexOf(this._activeEntry), 1); this._activeEntry = null; this._rollAt = Math.min(this._rollAt, this._clock + 20); }
    this.active = null;
    this._clearRings();
    this.hud.banner('MISSION COMPLETE');
    this.hud.jarvis('Mission complete. Armor and reactor restored.');
    audio.missionComplete();
    this.player.health = this.player.def.stats.maxHealth;
    this.player.energy = this.player.def.stats.maxEnergy;
  }

  markers() {
    if (this.active) return this.active.markers();
    if (this.accepted && !(this.accepted.ev && this.accepted.ev.state === 'active')) return [this._siteMarker, ...this._enemyMarkers()];
    return this._enemyMarkers();
  }
}

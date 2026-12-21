import * as THREE from 'three';
import { CityMission, v3 } from '../ch3/citybase.js';
import { Skies } from '../ch3/skies.js';
import { makeHero } from '../ch3/heroes.js';

// ---------------------------------------------------------------------------
// CHAPTER 3 · MISSION 4 — OPENING THE PORTAL
// Night falls over Stark Tower. A device on the roof is charging a rift over
// Midtown. Fly up, break its three emitter nodes under fire from the first
// scouts — and watch the sky open anyway. Then hold the roof for the first wave.
//   cps: start · nodes · open
// ---------------------------------------------------------------------------
const ROOF = v3(0, 300, -121);
const PORTAL_AT = v3(0, 520, -121);

export default class PortalMission extends CityMission {
  constructor(story, def) {
    super(story, def);
    this.checkpoints = ['start', 'nodes', 'open'];
    this.hours = 19.6;
    this.timeLabel = '20:05';
    this.summary = 'The rift is open over Manhattan. Whatever comes through will not stop at the tower.';
  }

  async build() {
    await super.build();
    await this.primeAt(ROOF.clone().setY(120));
  }

  _device() {
    const g = new THREE.Group();
    g.position.copy(ROOF);
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b2230, metalness: 0.8, roughness: 0.35 });
    const glow = new THREE.MeshStandardMaterial({ color: 0x6fd0ff, emissive: 0x3aa8ff, emissiveIntensity: 1.2, toneMapped: false });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(4, 5, 1.6, 24), dark); base.position.y = 0.8; g.add(base);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.28, 8, 48), glow); ring.rotation.x = Math.PI / 2; ring.position.y = 4.5; g.add(ring);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(1.4, 1), glow); core.position.y = 4.5; g.add(core);
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.4; const s = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6, 0.5), dark); s.position.set(Math.cos(a) * 4.4, 3.4, Math.sin(a) * 4.4); g.add(s); }
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 220, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0x7fd8ff, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    beam.position.y = 112; g.add(beam);
    this.add(g);
    this.dev = { g, ring, core, beam, glow };
    this.nodes = [];
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI * 2 / 3 + 0.5;
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 1), glow);
      const p = ROOF.clone().add(v3(Math.cos(a) * 11, 6 + (i % 2) * 2, Math.sin(a) * 11));
      m.position.copy(p); this.add(m);
      const n = { kind: 'node', label: 'EMITTER NODE', noAlly: true, alive: true, health: 160, maxHealth: 160, radius: 1.8, position: m.position, mesh: m };
      n.takeDamage = (a2, hp) => {
        if (!n.alive) return;
        n.health -= a2; this.fx.sparks?.((hp || n.position).clone(), new THREE.Color(0.4, 0.8, 1));
        if (n.health <= 0) { n.alive = false; m.visible = false; this.fx.explosion?.(n.position.clone(), 1.2, false); this.nodesDown++; this.objectiveCount(`${this.nodesDown}/3`); this.cine?.shake?.(0.3); }
      };
      this.enemies.list.push(n); this.nodes.push(n);
    }
    this.nodesDown = 0;
  }

  async run(cp) {
    const at = (c) => this.cpIndex(cp) <= this.cpIndex(c);
    const ctl = this.wearSuit('mk7', ROOF.clone().add(v3(0, 60, 150)), 0);
    this.initBattle({ ground: 0 });
    this._device();
    const sk = this.skies = new Skies(this);
    this.onUpdate((dt) => {
      sk.update(dt);
      this.dev.ring.rotation.z += dt * 1.5; this.dev.core.rotation.y += dt * 2;
      this.dev.beam.material.opacity = 0.12 + 0.06 * Math.sin(this.cityT * 6);
    });
    const loki = this.actor(makeHero('loki'), 'loki');
    loki.position.copy(ROOF).add(v3(6, 0.1, 5)); loki.heading = 0.6;

    if (at('start')) {
      this.flyAt(ctl, ROOF.clone().add(v3(0, 60, 150)), ROOF, 60);
      await this.cutscene(async () => {
        this.ui.setFade(1);
        this.music.play('tension');
        this.cine.cut(ROOF.clone().add(v3(20, 14, 26)), ROOF.clone().setY(ROOF.y + 4), 46);
        await this.fadeIn(1.3);
        this.ui.titleCard('CHAPTER 3 · MISSION 4', 'OPENING THE PORTAL', 'Stark Tower · 20:05');
        await this.wait(3.2); this.ui.hideCard();
        this.cine.move({ to: ROOF.clone().add(v3(-8, 5, 12)), look: ROOF.clone().setY(ROOF.y + 5), dur: 4, fov: 38 });
        await this.say([
          { who: 'jarvis', text: 'Sir, the tower is feeding a device on the roof. Output climbing. It is pointing straight up.' },
        ]);
      });
      this.flyAt(ctl, ROOF.clone().add(v3(0, 40, 90)), ROOF, 50);
      this.ui.toast('LMB repulsor · RMB unibeam · E ability · Q ability 2 · Shift/Tab boost', 5);
      this.checkpoint('start', true);
    } else { this.flyAt(ctl, ROOF.clone().add(v3(0, 30, 60)), ROOF, 30); this.ui.setFade(0); }
    this.story.setWantsLock(true);

    if (at('nodes')) {
      this.music.play('action');
      this.objective('Destroy the three emitter nodes around the roof', '0/3');
      const m = this.marker(ROOF.clone().setY(ROOF.y + 12), 'EMITTERS');
      // scouts harass, fed from off-city
      sk.glowTarget = 0; sk.role = 'hunter';
      let scoutT = 2;
      this.cityTick = (dt) => {
        scoutT -= dt;
        if (scoutT <= 0 && sk.fliers() < 6) {
          scoutT = 5;
          const a = Math.random() * 6.28;
          this.inv.swarm.spawn(v3(Math.cos(a) * 400, 420, -121 + Math.sin(a) * 400), v3(-Math.cos(a) * 30, -8, -Math.sin(a) * 30), 'hunter');
        }
      };
      await this.until(() => this.nodesDown >= 3);
      m.remove(); this.objectiveDone();
      this.heal(0.7);
      this.checkpoint('nodes');
    } else { for (const n of this.nodes) { n.alive = false; n.mesh.visible = false; } }

    // ---- it opens anyway ----
    this.cityTick = null;
    if (at('open')) {
      await this.cutscene(async () => {
        this.music.play('boss');
        this.cine.cut(ROOF.clone().add(v3(26, 8, 30)), ROOF.clone().setY(ROOF.y + 40), 52);
        await this.say([
          { who: 'jarvis', text: 'Nodes down, sir — but the energy has found another way.' },
        ]);
        this.cine.move({ to: ROOF.clone().add(v3(10, 4, 18)), look: PORTAL_AT.clone().setY(ROOF.y + 110), dur: 6, fov: 60 });
        sk.open(PORTAL_AT, 150);
        this.cine.shake(1);
        this.dev.beam.visible = false;
        await this.wait(4.5);
        await this.say([
          { who: 'loki', text: 'There. A window to everywhere. Do try not to look at what is looking back.' },
          { who: 'director', text: 'All units — the rift is open over Midtown! They are coming through! Everyone to the tower!' },
        ]);
        loki.root.visible = false;
      });
      this.checkpoint('open');
    } else { sk.open(PORTAL_AT, 150, { quick: true }); loki.root.visible = false; this.dev.beam.visible = false; }

    // ---- hold the roof ----
    this.music.play('invasion');
    sk.trickle = 0.9; sk.maxFliers = 12; sk.role = 'hunter';
    this.objective('Hold the tower — destroy the first wave of Chitauri', '0/12');
    let kills = 0; const was = new Map();   // count alive -> dead transitions (units can be pooled / reused)
    this.cityTick = () => {
      for (const u of this.inv.swarm.units) {
        if (was.get(u) && !u.alive) { kills++; this.objectiveCount(`${Math.min(12, kills)}/12`); }
        was.set(u, !!u.alive);
      }
    };
    await this.until(() => kills >= 12);
    this.objectiveDone(); sk.trickle = 0;
    this.cityTick = null;
    await this.cutscene(async () => {
      this.cine.cut(ROOF.clone().add(v3(16, 6, 22)), PORTAL_AT, 58);
      await this.say([
        { who: 'jarvis', text: 'Sir, it grows. Entire columns are coming down through it. Downtown will need you.' },
      ]);
      await this.fadeOut(1.2);
    });
  }
}

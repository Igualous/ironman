// Collectibles (instanced, shown only nearby) and discoverable secrets.
import * as THREE from 'three';
import { audio } from '../../audio.js';
import { bus } from '../bus.js';
import { actSave } from './save.js';
import { COLLECT_CATS, COLLECTIBLES, SECRETS, RIVER_Z, WATER } from './defs.js';

const GEO = new THREE.OctahedronGeometry(0.7, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color(), _e = new THREE.Euler();
const SCAN = 80, SHOW = 130, SHOW_HIDDEN = 42, PICK = 4.5;

export class Collectibles {
  constructor({ scene, world, player, ui, sink }) {
    Object.assign(this, { scene, world, player, ui, sink });
    const bridges = [...(world.layout.bridges || [])].sort((a, b) => a.x - b.x);
    this.items = [];
    for (const [id, cat, name, anchor, x, z, off, hidden = 0, extra = {}] of COLLECTIBLES) {
      let px = x, pz = z, py;
      if (extra.bridge != null) { const b = bridges[extra.bridge] || bridges[0]; px = b.x + 4; pz = RIVER_Z; py = b.deckY + 1.6; }
      else if (extra.tower) { px = world.stark.cx + 6; pz = world.stark.cz + 6; py = world.supportHeight(px, pz) + off; }
      else if (extra.secret) { py = -9999; }
      else if (anchor === 'roof') py = world.supportHeight(x, z) + off;
      else if (anchor === 'abs') py = off;
      else py = world.groundHeight(x, z) + off;
      this.items.push({ id, cat, name, x: px, y: py, z: pz, hidden, secret: extra.secret, shown: false, d: 1e9 });
    }
    this.byId = new Map(this.items.map((i) => [i.id, i]));
    this.mesh = new THREE.InstancedMesh(GEO, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, fog: false, blending: THREE.AdditiveBlending, depthWrite: false }), 24);
    this.mesh.count = 0; this.mesh.frustumCulled = false; scene.add(this.mesh);
    this.vis = [];
    this._acc = 0; this.t = 0;
    // secrets
    this.secrets = SECRETS.map((s) => {
      let x = s.x, z = s.z, y;
      if (s.at === 'bridge') { const b = bridges[s.bridge] || bridges[0]; x = b.x + 9; z = RIVER_Z + 16; y = WATER + 4.2; }
      else if (s.at === 'roof') y = world.supportHeight(x, z) + 2.2;
      else if (s.at === 'water') y = WATER + 3.4;
      else y = world.groundHeight(x, z) + 2.4;
      const g = this._build(s, x, y, z);
      return { ...s, x, y, z, group: g, d: 1e9 };
    });
  }
  _build(s, x, y, z) {
    const g = new THREE.Group(); g.position.set(x, y, z);
    const m = new THREE.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const dark = new THREE.MeshBasicMaterial({ color: 0x0b1a26, fog: false });
    const bx = (w, h, d, px, py, pz, mt) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mt); b.position.set(px, py, pz); g.add(b); };
    bx(7, 0.3, 7, 0, -1.6, 0, dark); bx(7, 5, 0.3, 0, 0.9, -3.4, dark); bx(0.3, 5, 7, -3.4, 0.9, 0, dark); bx(0.3, 5, 7, 3.4, 0.9, 0, dark); bx(7, 0.3, 7, 0, 3.5, 0, dark);
    bx(0.12, 5, 0.12, -3.3, 0.9, 3.3, m); bx(0.12, 5, 0.12, 3.3, 0.9, 3.3, m); bx(6.6, 0.12, 0.12, 0, 3.4, 3.3, m); bx(6.6, 0.12, 0.12, 0, -1.4, 3.3, m);
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), m); core.position.set(0, 0.2, -1.5); g.add(core); g.userData.core = core;
    g.visible = false; this.scene.add(g); return g;
  }
  isOpen(s) { return !s.needs || !!actSave.data.unlocked[s.id]; }
  got(id) { return !!actSave.data.collected[id]; }
  count() { return Object.keys(actSave.data.collected).length; }

  collect(id, silent = false) {
    const it = this.byId.get(id); if (!it || this.got(id)) return false;
    actSave.data.collected[id] = Date.now(); actSave.touch();
    const cat = COLLECT_CATS[it.cat];
    this.sink?.rnd?.(20);
    if (!silent) { this.ui.toast('COLLECTED', it.name, [cat.label, `${this.count()}/${this.items.length} CATALOGUED`], '#' + cat.color.toString(16).padStart(6, '0')); audio.checkpoint?.(); }
    bus.emit('collect', { id, cat: it.cat });
    return true;
  }
  discover(id, silent = false) {
    const s = this.secrets.find((q) => q.id === id); if (!s || actSave.data.secrets[id]) return false;
    actSave.data.secrets[id] = Date.now();
    const nxt = this.secrets.find((q) => q.needs === id); if (nxt) actSave.data.unlocked[nxt.id] = 1;
    this.sink?.rnd?.(s.reward.credits);
    for (const it of this.items) if (it.secret === id) this.collect(it.id, true);
    actSave.touch(); actSave.flush();
    this.ui.toast('SECRET FOUND', s.name, [`+${s.reward.credits} R&D`, nxt?.hint], '#c79bff');
    audio.missionComplete?.();
    bus.emit('secret', { id, reward: s.reward });
    return true;
  }

  update(dt) {
    this.t += dt; this._acc += dt;
    const p = this.player.position;
    if (this._acc > 0.2) {
      this._acc = 0;
      this.vis.length = 0;
      let near = null, nd = SCAN;
      for (const it of this.items) {
        if (it.hidden === 2 || this.got(it.id)) { it.shown = false; continue; }
        const d = Math.hypot(it.x - p.x, it.y - p.y, it.z - p.z); it.d = d;
        if (d < (it.hidden ? SHOW_HIDDEN : SHOW)) this.vis.push(it);
        if (d < nd) { nd = d; near = it; }
        if (d < PICK && !this.player.dead && !this.player.indoors) this.collect(it.id);
      }
      for (const s of this.secrets) {
        const open = this.isOpen(s), found = !!actSave.data.secrets[s.id];
        s.d = Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z);
        s.group.visible = open && s.d < 420;
        if (open && !found && s.d < 160 && s.d < nd) { nd = s.d; near = { name: 'ANOMALY' }; }
        if (open && !found && s.d < 6) this.discover(s.id);
      }
      if (!this.engineRunning?.()) this.ui.nearby(near ? `<b>◈ ${near.hidden ? 'FAINT ' : ''}SIGNAL</b> · ${Math.round(nd)} M` : null, near ? 1 - nd / SCAN : 0);
    }
    const n = Math.min(24, this.vis.length);
    for (let i = 0; i < n; i++) {
      const it = this.vis[i], cat = COLLECT_CATS[it.cat];
      const k = it.hidden ? Math.max(0.3, Math.min(1, (SHOW_HIDDEN - it.d) / 15)) : Math.min(1, (SHOW - it.d) / 40);
      _p.set(it.x, it.y + Math.sin(this.t * 2 + i) * 0.35, it.z);
      const sc = (1.5 + (it.cat === 'alien' ? 0.4 : 0)) * k;
      _m.compose(_p, _q.setFromEuler(_e.set(0.4, this.t * 1.4 + i, 0)), _s.set(sc, sc * 1.3, sc));
      this.mesh.setMatrixAt(i, _m); this.mesh.setColorAt(i, _c.setHex(cat.color));
    }
    this.mesh.count = n;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true; }
    for (const s of this.secrets) if (s.group.visible) s.group.userData.core.rotation.y += dt * 1.5;
  }
}

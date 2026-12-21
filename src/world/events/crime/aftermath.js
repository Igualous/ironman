// ---------------------------------------------------------------------------
// Localized consequences (kept deliberately small, no economy simulation):
//   closed   a robbed venue is shuttered for a while (barrier + dark door)
//   damage   smoking, damaged frontage
//   scorch   burn mark + lingering smoke where a fire / collapse happened
//   wreck    a burnt-out vehicle stays where the chase ended
// Entries live in the save (`aftermath`) with an expiry in game seconds; visuals exist
// only while the player is within 450 m. Civilians also comment on what happened.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { livingSave } from '../save.js';
import { empower } from './gangs.js';

const BAR = new THREE.BoxGeometry(6, 1.2, 0.3), BAR_M = new THREE.MeshStandardMaterial({ color: 0xe0b020, roughness: 0.6 });
const SLAB = new THREE.BoxGeometry(3, 3.2, 0.2), SLAB_M = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.9 });
const DISC = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), DISC_M = new THREE.MeshBasicMaterial({ color: 0x090807, transparent: true, opacity: 0.78, depthWrite: false });
const _v = new THREE.Vector3();

const LINES = {
  crime: ['"Did you see how fast he took them down?"', '"The bank will be closed all week, but nobody got hurt."', '"I filmed it all. The whole street was shaking."', '"Those thugs had it coming."'],
  pursuit: ['"They ran two reds before you caught them."', '"That car is going to stay there for days."', '"I have never seen anyone fly that low over traffic."'],
  accident: ['"The smoke is going to hang over the block all night."', '"Thank goodness somebody got here."', '"The fire department said it could have levelled the street."'],
  ignored: ['"Nobody came. They just took what they wanted and left."', '"The block is still shaking. Where was the hero?"', '"The shop owner says he is not reopening."', '"Those people are bolder now. Everybody saw it."'],
  rescue: ['"My neighbour is alive because of that suit."', '"The medics said they were minutes from losing them."', '"Everyone clapped when he landed."'],
};
export function comment(mgr, cat, ev) {
  const l = LINES[cat] || LINES.crime;
  setTimeout(() => mgr.ui.toast('LOCAL REACTION', l[(Math.random() * l.length) | 0], ev?.category || 'special'), 2500);
}

// an operation the hero never answered (expired, or its crew got away): the block pays for it and the gang grows
export function neglect(mgr, ev, { x, z, nx = 0, nz = 0, gang = null, closed = false, strength = 4, why = 'unanswered operation' } = {}) {
  if (closed) addAftermath(mgr, { kind: 'closed', x, z, nx, nz, ttl: 600 });
  addAftermath(mgr, { kind: 'damage', x, z, r: 7, ttl: 600 });
  if (gang) empower(mgr, gang, strength, why);
  comment(mgr, 'ignored', ev);
}

export function addAftermath(mgr, e) {
  const d = livingSave.data; d.aftermath = d.aftermath || [];
  d.aftermath.push({ ...e, until: mgr.time + (e.ttl || 600) }); delete d.aftermath[d.aftermath.length - 1].ttl;
  if (d.aftermath.length > 10) d.aftermath.shift();
  livingSave.touch();
}

export class Aftermath {
  constructor(mgr) { this.mgr = mgr; this.vis = new Map(); this.acc = 0; }
  update(dt) {
    if ((this.acc += dt) < 1) return;
    this.acc = 0;
    const m = this.mgr, ctx = m.ctx, p = ctx.player.position, d = livingSave.data.aftermath || [];
    for (let i = d.length - 1; i >= 0; i--) {
      const e = d[i];
      if (m.time > e.until) { this._drop(e); d.splice(i, 1); livingSave.touch(); continue; }
      const near = Math.hypot(e.x - p.x, e.z - p.z) < 450;
      if (near && !this.vis.has(e)) this._make(e, ctx);
      else if (!near && this.vis.has(e)) this._drop(e);
      const v = this.vis.get(e);
      if (v?.smoke && Math.hypot(e.x - p.x, e.z - p.z) < 160 && Math.random() < 0.6) { _v.set(e.x, ctx.world.groundHeight(e.x, e.z) + 1.5, e.z); ctx.fx.smoke(_v.clone(), new THREE.Vector3(0, 3, 0), 1.2, 0.22, 0.03); }
    }
  }
  _make(e, ctx) {
    const g = new THREE.Group(), y = ctx.world.groundHeight(e.x, e.z), v = { g, smoke: false, actor: null };
    if (e.kind === 'closed') { const b = new THREE.Mesh(BAR, BAR_M), s = new THREE.Mesh(SLAB, SLAB_M); b.position.set(0, 0.8, 0); s.position.set(-(e.nx || 0) * 0.3, 1.6, -(e.nz || 0) * 0.3); g.add(s, b); g.position.set(e.x + (e.nx || 0) * 1.5, y, e.z + (e.nz || 0) * 1.5); g.rotation.y = Math.atan2(e.nx || 0, e.nz || 1); }
    else if (e.kind === 'wreck') { const w = ctx.actors.wreck(); w.position.set(e.x, y + 1.0, e.z); w.group.rotation.y = e.h || 0; v.actor = w; }
    else { const disc = new THREE.Mesh(DISC, DISC_M); disc.scale.setScalar(e.r || 8); disc.position.y = 0.34; g.add(disc); g.position.set(e.x, y, e.z); v.smoke = true; }
    ctx.scene.add(g); this.vis.set(e, v);
  }
  _drop(e) {
    const v = this.vis.get(e); if (!v) return;
    this.mgr.ctx.scene.remove(v.g); if (v.actor) this.mgr.ctx.actors.release(v.actor);
    this.vis.delete(e);
  }
  clear() { for (const e of [...this.vis.keys()]) this._drop(e); }
}

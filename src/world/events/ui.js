// ---------------------------------------------------------------------------
// Living-world UI: discreet toasts, tracked-activity card, activity list (L),
// colour-coded marker styles (injected CSS) and 3D light pillars so activities
// can be discovered by flying, without opening any map.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CATEGORIES } from './registry.js';

const CSS = (() => {
  let s = `
#evBox { position: absolute; right: 24px; top: 96px; width: 270px; font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); pointer-events: none; }
#evTracker { display: none; padding: 8px 12px 9px; background: var(--hud-bg); border: 1px solid var(--hud-dim); border-left: 3px solid var(--evc, var(--hud)); }
#evTracker .t { font-size: 12px; letter-spacing: 0.22em; font-weight: 700; color: var(--evc, var(--gold)); }
#evTracker .d { font-size: 12px; opacity: 0.8; margin: 2px 0 5px; letter-spacing: 0.04em; }
#evTracker .o { font-size: 12px; letter-spacing: 0.06em; margin-top: 2px; }
#evTracker .o.opt { opacity: 0.7; font-style: italic; }
#evTracker .o.done { color: #5dffa8; text-decoration: line-through; opacity: 0.8; }
#evTracker .m { font-size: 10px; letter-spacing: 0.2em; opacity: 0.7; margin-top: 5px; }
#evToasts { margin-top: 8px; }
.evToast { padding: 5px 10px; margin-top: 5px; background: rgba(4,18,28,0.62); border-left: 3px solid var(--evc, var(--hud)); font-size: 12px; letter-spacing: 0.08em; animation: evIn 6s forwards; }
.evToast b { color: var(--evc, var(--gold)); letter-spacing: 0.16em; font-weight: 700; }
.evToast i { display: block; font-style: normal; opacity: 0.75; font-size: 11px; }
@keyframes evIn { 0% { opacity: 0; transform: translateX(14px); } 6% { opacity: 1; transform: none; } 85% { opacity: 1; } 100% { opacity: 0; } }
#evList { display: none; position: absolute; left: 24px; top: 112px; width: 340px; padding: 10px 12px; background: rgba(4,18,28,0.78); border: 1px solid var(--hud-dim); font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); pointer-events: none; }
#evList h3 { margin: 0 0 6px; font-size: 12px; letter-spacing: 0.3em; color: var(--gold); font-weight: 700; }
#evList .r { display: flex; gap: 8px; font-size: 12px; letter-spacing: 0.06em; padding: 3px 0; border-bottom: 1px solid rgba(111,227,255,0.12); }
#evList .r .g { width: 14px; text-align: center; color: var(--evc); font-weight: 700; }
#evList .r .n { flex: 1; } #evList .r .s { opacity: 0.65; font-size: 10px; letter-spacing: 0.14em; } #evList .r.tr .n { color: var(--gold); }
#evList .f { margin-top: 7px; font-size: 10px; letter-spacing: 0.16em; opacity: 0.65; }
.marker[class*="ev-"] .box { background: none !important; width: 18px; height: 18px; margin: 6px auto 8px; border: 1.5px solid var(--evc); transform: rotate(45deg); filter: drop-shadow(0 0 4px var(--evc)); }
.marker[class*="ev-"] .lbl { color: var(--evc); text-shadow: 0 0 6px rgba(0,0,0,0.8); }
`;
  for (const [k, c] of Object.entries(CATEGORIES)) s += `.ev-${k}, .evc-${k} { --evc: ${c.color}; }\n`;
  return s;
})();

const dirName = (dx, dz) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][(Math.round(Math.atan2(dx, -dz) / (Math.PI / 4)) + 8) % 8];

export class LivingUI {
  constructor(scene) {
    const hud = document.getElementById('hud');
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.box = document.createElement('div'); this.box.id = 'evBox';
    this.box.innerHTML = '<div id="evTracker"></div><div id="evToasts"></div>';
    this.list = document.createElement('div'); this.list.id = 'evList';
    (hud || document.body).append(this.box, this.list);
    this.tracker = this.box.children[0]; this.toasts = this.box.children[1];
    this.listOpen = false; this._trackKey = ''; this._listAcc = 0;
    this._beacons = [];
    this._geo = new THREE.CylinderGeometry(1.2, 1.8, 150, 6, 1, true);
    this._mats = {};
    for (const [k, c] of Object.entries(CATEGORIES)) {
      this._mats[k] = new THREE.MeshBasicMaterial({ color: c.color, transparent: true, opacity: 0.13, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    }
    this.scene = scene;
  }

  toast(title, sub, cat = 'special') {
    const d = document.createElement('div');
    d.className = `evToast evc-${cat}`;
    d.innerHTML = `<b></b><i></i>`;
    d.children[0].textContent = title; d.children[1].textContent = sub || '';
    if (!sub) d.children[1].remove();
    this.toasts.appendChild(d);
    while (this.toasts.children.length > 3) this.toasts.firstChild.remove();
    setTimeout(() => d.remove(), 6000);
  }

  // tracked event card; only touches the DOM when the content changed
  setTracker(ev, dist, dx, dz) {
    if (!ev) { if (this._trackKey !== '') { this.tracker.style.display = 'none'; this._trackKey = ''; } return; }
    const key = `${ev.id}|${ev.state}|${ev.objectives.map((o) => (o.done ? 1 : 0) + (o.text) + (o.progress || '')).join()}|${Math.round(dist / 10)}`;
    if (key === this._trackKey) return;
    this._trackKey = key;
    const el = this.tracker;
    el.style.display = 'block';
    el.className = `evc-${ev.category}`;
    const esc = (s) => String(s).replace(/[<>&]/g, '');
    el.innerHTML = `<div class="t">${esc(ev.name)}</div><div class="d">${esc(ev.desc)}</div>` +
      ev.objectives.map((o) => `<div class="o${o.optional ? ' opt' : ''}${o.done ? ' done' : ''}">${o.done ? '[x]' : '[ ]'} <span>${esc(o.text)}</span>${o.optional ? ' <span>(optional)</span>' : ''}${o.progress ? ' ' + esc(o.progress) : ''}</div>`).join('') +
      `<div class="m">${Math.round(dist)} m ${dirName(dx, dz)} · ${ev.state === 'active' ? 'IN PROGRESS' : 'NEARBY'} · K ABANDON</div>`;
  }

  toggleList(on = !this.listOpen) { this.listOpen = on; this.list.style.display = on ? 'block' : 'none'; this._listAcc = 9; }
  renderList(dt, rows, footer) {
    if (!this.listOpen) return;
    this._listAcc += dt; if (this._listAcc < 0.5) return; this._listAcc = 0;
    this.list.innerHTML = '<h3>ACTIVITIES</h3>' + (rows.length ? rows.map((r) =>
      `<div class="r evc-${r.cat}${r.tracked ? ' tr' : ''}"><span class="g">${r.glyph}</span><span class="n">${r.name}</span><span class="s">${r.state} · ${r.dist}m ${r.dir}</span></div>`).join('') : '<div class="r"><span class="n">Nothing on the scanners.</span></div>')
      + `<div class="f">${footer}</div><div class="f">ENTER START MISSION · L CLOSE · N TRACK NEXT · K ABANDON TRACKED</div>`;
  }

  // ---- 3D light pillars, pooled ---------------------------------------------
  beacon(i, ev, show) {
    let b = this._beacons[i];
    if (!b) { b = new THREE.Mesh(this._geo, this._mats.crime); b.renderOrder = 3; this.scene.add(b); this._beacons[i] = b; }
    b.visible = show;
    if (show) { b.material = this._mats[ev.category]; b.position.set(ev.pos.x, ev.pos.y + 75, ev.pos.z); }
  }
  hideBeaconsFrom(n) { for (let i = n; i < this._beacons.length; i++) this._beacons[i].visible = false; }
  dispose() { for (const b of this._beacons) this.scene.remove(b); this.box.remove(); this.list.remove(); }
}
export { dirName };

// ---------------------------------------------------------------------------
// City map / consultation panel (M): flat 2D canvas, category icons, distance,
// description, "mark as objective" (Enter) and the workshop (equip rewards,
// reputation per district). Pure DOM + canvas 2D; nothing runs while closed.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { CATEGORIES } from './registry.js';
import { districtOf } from '../../city/districts.js';
import { healthUnits } from '../../city/health.js';
import { dirName } from './ui.js';
import { drawTerritory, summary as gangSummary, GANGS, state as gangState } from './crime/gangs.js';
import { COSMETICS, PERKS, toggleEquip, repOf, repTitle, applyCosmetics } from './perks.js';

const X0 = -1600, X1 = 1600, Z0 = -1100, Z1 = 1900, W = 560, H = Math.round(W * (Z1 - Z0) / (X1 - X0));
const sx = (x) => ((x - X0) / (X1 - X0)) * W, sz = (z) => ((z - Z0) / (Z1 - Z0)) * H;
const WP_COL = 0xff4fd8, WP_CSS = '#ff4fd8';
const DCOL = { financial: '#1d3550', commercial: '#1b2c3e', tech: '#1d3a40', industrial: '#33281f', residential: '#1e2a2a', leisure: '#2b2845', suburb: '#1e2f24' };

const CSS = `
#evMap { display: none; position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: ${W + 300}px; padding: 12px; background: rgba(3,12,20,0.92); border: 1px solid var(--hud-dim); font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); z-index: 30; pointer-events: auto; }
#evMap .row { display: flex; gap: 12px; } #evMap canvas { border: 1px solid var(--hud-dim); background: #060d14; cursor: crosshair; }
#evMap .side { width: 288px; font-size: 12px; letter-spacing: 0.05em; } #evMap h3 { margin: 0 0 5px; font-size: 12px; letter-spacing: 0.3em; color: var(--gold); }
#evMap .card { padding: 6px 8px; border-left: 3px solid var(--evc, var(--hud)); background: rgba(111,227,255,0.06); margin-bottom: 8px; min-height: 92px; }
#evMap .card b { color: var(--evc); letter-spacing: 0.14em; } #evMap .dim { opacity: 0.65; font-size: 11px; }
#evMap .it { display: flex; justify-content: space-between; padding: 2px 0; border-bottom: 1px solid rgba(111,227,255,0.1); } #evMap .it.on { color: var(--gold); }
#evMap .f { margin-top: 8px; font-size: 10px; letter-spacing: 0.16em; opacity: 0.7; }
`;

export class CityMap {
  constructor(mgr) {
    this.mgr = mgr; this.open = false; this.sel = null; this._acc = 0; this.hits = [];
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const el = this.el = document.createElement('div'); el.id = 'evMap';
    el.innerHTML = `<div class="row"><canvas width="${W}" height="${H}"></canvas><div class="side"></div></div>`;
    (document.getElementById('hud') || document.body).appendChild(el);
    this.cv = el.querySelector('canvas'); this.g = this.cv.getContext('2d'); this.side = el.querySelector('.side');
    this.cv.addEventListener('click', (e) => this.click(e));
    this.cv.addEventListener('contextmenu', (e) => { e.preventDefault(); this.setWaypoint(null); this.render(); });
    this.base = null;
  }
  _base() {
    const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'), w = this.mgr.ctx.world;
    const cell = 40;
    for (let x = X0; x < X1; x += cell) for (let z = Z0; z < Z1; z += cell) {
      g.fillStyle = w.isWater?.(x + 20, z + 20) ? '#0b2a45' : (DCOL[districtOf(x + 20, z + 20)] || '#18232d');
      g.fillRect(sx(x), sz(z), cell * W / (X1 - X0) + 1, cell * W / (X1 - X0) + 1);
    }
    g.strokeStyle = 'rgba(111,227,255,0.22)'; g.lineWidth = 1;
    for (const r of w.layout?.ns || []) { g.beginPath(); g.moveTo(sx(r.pos), 0); g.lineTo(sx(r.pos), H); g.stroke(); }
    for (const r of w.layout?.ew || []) { g.beginPath(); g.moveTo(0, sz(r.pos)); g.lineTo(W, sz(r.pos)); g.stroke(); }
    drawTerritory(g, sx, sz, X0, X1, Z0, Z1, districtOf);                        // gang territory tint
    g.fillStyle = '#ffd24a'; g.fillRect(sx(0) - 3, sz(0) - 3, 6, 6);          // Stark Tower
    this.base = c;
  }
  toggle(on = !this.open) {
    this.open = on; this.el.style.display = on ? 'block' : 'none';
    if (on) { if (!this.base) this._base(); this.sel = this.mgr.save.data.tracked || this.sel; this._acc = 9; document.exitPointerLock?.(); this.render(); }
  }
  events() { return this.mgr.events.filter((e) => e.discovered).sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0)); }
  click(e) {
    const r = this.cv.getBoundingClientRect(), x = (e.clientX - r.left) * (W / r.width), y = (e.clientY - r.top) * (H / r.height);
    let best = null, bd = 16;
    for (const h of this.hits) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h.ev; } }
    if (best) { this.sel = best.id; this.render(); return; }
    // empty spot: drop a waypoint there (clicking the current one removes it)
    const wp = this.waypoint;
    if (wp && Math.hypot(sx(wp.x) - x, sz(wp.z) - y) < 10) this.setWaypoint(null);
    else this.setWaypoint(X0 + (x / W) * (X1 - X0), Z0 + (y / H) * (Z1 - Z0));
    this.render();
  }
  // ------------------------------------------------------------ waypoint
  // a real beacon in the city: tall light pillar + pulsing ground ring, HUD marker, radar dot
  setWaypoint(x, z) {
    const scene = this.mgr.ctx.scene;
    if (x == null) {
      if (this.waypoint) this.mgr.ui.toast('WAYPOINT CLEARED', '', 'special');
      this.waypoint = null; if (this.beacon) this.beacon.visible = false; return;
    }
    if (!this.beacon) {
      const g = this.beacon = new THREE.Group(); g.name = 'mapWaypoint';
      const m = (o) => new THREE.MeshBasicMaterial({ color: WP_COL, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide, ...o });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 600, 14, 1, true), m({ opacity: 0.45 }));
      beam.position.y = 300; g.add(beam);
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 600, 8, 1, true), m({ opacity: 0.9 }));
      core.position.y = 300; g.add(core);
      const ring = this._ring = new THREE.Mesh(new THREE.RingGeometry(7, 9, 40), m({ opacity: 0.8 }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.4; g.add(ring);
      g.renderOrder = 5; g.frustumCulled = false; g.traverse((o) => { o.frustumCulled = false; });
      scene.add(g);
      this._wpMarker = { position: new THREE.Vector3(), label: 'WAYPOINT', type: 'waypoint' };
    }
    const w = this.mgr.ctx.world, y = w.supportHeight ? w.supportHeight(x, z) : 0;
    this.waypoint = { x, z, y };
    this.beacon.position.set(x, y, z); this.beacon.visible = true;
    this._wpMarker.position.set(x, y + 6, z);
    this.mgr.ui.toast('WAYPOINT SET', `${Math.round(Math.hypot(x - this.mgr.ctx.player.position.x, z - this.mgr.ctx.player.position.z))} m`, 'special');
  }
  waypointMarker() { return this.waypoint ? this._wpMarker : null; }
  tickWaypoint(dt) {
    if (!this.waypoint) return;
    this._wt = (this._wt || 0) + dt;
    const k = (this._wt * 0.8) % 1;
    this._ring.scale.setScalar(1 + k * 1.6); this._ring.material.opacity = 0.85 * (1 - k);
    const p = this.mgr.ctx.player.position;
    if (Math.hypot(p.x - this.waypoint.x, p.z - this.waypoint.z) < 25) { this.mgr.ui.toast('WAYPOINT REACHED', '', 'special'); this.waypoint = null; this.beacon.visible = false; }
  }
  step(n) {
    const l = this.events(); if (!l.length) return;
    const i = l.findIndex((e) => e.id === this.sel);
    this.sel = l[(i + n + l.length) % l.length].id; this.render();
  }
  mark() {
    const ev = this.mgr.events.find((e) => e.id === this.sel); if (!ev) return;
    this.mgr.save.data.tracked = ev.id; this.mgr.save.touch(); this.mgr.ui.toast('OBJECTIVE SET', ev.name, ev.category); this.render();
  }
  key(code) {
    if (code === 'KeyM' || code === 'Escape') { this.toggle(false); return true; }
    if (code === 'Comma') { this.step(-1); return true; }
    if (code === 'Period') { this.step(1); return true; }
    if (code === 'Enter') { this.mark(); return true; }
    if (code === 'Backspace' || code === 'Delete') { this.setWaypoint(null); this.render(); return true; }
    const m = /^Digit([1-9])$/.exec(code);
    if (m) {
      const own = this.mgr.save.data.rewards.cosmetics.filter((id) => COSMETICS[id]), id = own[+m[1] - 1];
      if (id && toggleEquip(id)) { applyCosmetics(this.mgr.ctx.player); this.render(); }
      return true;
    }
    return false;
  }
  update(dt) { this.tickWaypoint(dt); if (!this.open) return; this._acc += dt; if (this._acc > (this.missionPoint?.() ? 0.1 : 0.5)) { this._acc = 0; this.render(); } }
  render() {
    const g = this.g, m = this.mgr, pl = m.ctx.player, d = m.save.data;
    g.drawImage(this.base, 0, 0);
    this.hits.length = 0;
    const tr = d.tracked;
    for (const ev of this.events()) {
      const x = sx(ev.pos.x), y = sz(ev.pos.z), c = CATEGORIES[ev.category].color;
      g.save(); g.translate(x, y); g.rotate(Math.PI / 4);
      const s = ev.scale === 'large' ? 9 : 6;
      g.fillStyle = c + '55'; g.strokeStyle = c; g.lineWidth = ev.id === this.sel ? 2.6 : 1.5;
      g.fillRect(-s, -s, s * 2, s * 2); g.strokeRect(-s, -s, s * 2, s * 2); g.restore();
      if (ev.id === tr) { g.strokeStyle = '#fff'; g.beginPath(); g.arc(x, y, 14, 0, 6.3); g.stroke(); }
      g.fillStyle = c; g.font = '10px sans-serif'; g.textAlign = 'center'; g.fillText(CATEGORIES[ev.category].glyph, x, y + 3);
      this.hits.push({ x, y, ev });
    }
    for (const id of Object.keys(GANGS)) {         // known gang bases (revealed once the lead was discovered)
      const st = gangState(id), G = GANGS[id];
      if (!st.base || !d.discovered.includes('gangbase') || st.disbanded) continue;
      g.fillStyle = G.css; g.font = 'bold 9px sans-serif'; g.textAlign = 'center'; g.fillText('\u25C6', sx(st.base.x), sz(st.base.z) + 3);
    }
    for (const u of healthUnits()) {                 // health units: white cross on a teal tab
      const x = sx(u.x), y = sz(u.z);
      g.fillStyle = '#12a88f'; g.fillRect(x - 5, y - 5, 10, 10); g.fillStyle = '#fff'; g.fillRect(x - 3, y - 1, 6, 2); g.fillRect(x - 1, y - 3, 2, 6);
    }
    const wp = this.waypoint;
    if (wp) {
      const x = sx(wp.x), y = sz(wp.z);
      g.strokeStyle = WP_CSS; g.fillStyle = WP_CSS; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 16); g.stroke();
      g.beginPath(); g.moveTo(x, y - 16); g.lineTo(x + 10, y - 12); g.lineTo(x, y - 8); g.closePath(); g.fill();
      g.beginPath(); g.arc(x, y, 3, 0, 6.3); g.fill();
    }
    const mp = this.missionPoint?.();               // accepted contract (L catalog): pulsing green beacon
    if (mp) {
      const x = sx(mp.x), y = sz(mp.z), k = 0.5 + 0.5 * Math.sin(performance.now() / 180);
      g.strokeStyle = '#58ff8a'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 10 + k * 8, 0, 6.3); g.stroke();
      g.fillStyle = '#58ff8a'; g.beginPath(); g.arc(x, y, 6, 0, 6.3); g.fill();
      g.font = 'bold 10px sans-serif'; g.textAlign = 'center'; g.fillText(mp.title, x, y - 22);
    }
    const px = sx(pl.position.x), py = sz(pl.position.z);
    g.save(); g.translate(px, py); g.rotate(-(pl.yaw || 0)); g.fillStyle = '#6fe3ff';
    g.beginPath(); g.moveTo(0, -8); g.lineTo(5, 6); g.lineTo(-5, 6); g.closePath(); g.fill(); g.restore();
    // side panel
    const ev = m.events.find((e) => e.id === this.sel), dx = ev ? ev.pos.x - pl.position.x : 0, dz = ev ? ev.pos.z - pl.position.z : 0;
    const esc = (s) => String(s).replace(/[<>&]/g, '');
    const cat = ev ? CATEGORIES[ev.category] : null;
    const own = d.rewards.cosmetics.filter((id) => COSMETICS[id]);
    const regions = Object.keys(DCOL);
    this.side.innerHTML = `<h3>CITY MAP</h3><div class="card" style="--evc:${cat ? cat.color : '#6fe3ff'}">` + (ev
      ? `<b>${esc(ev.name)}</b> <span class="dim">${cat.label} · ${ev.scale.toUpperCase()}</span><div>${esc(ev.desc)}</div><div class="dim">${Math.round(Math.hypot(dx, dz))} m ${dirName(dx, dz)} · ${ev.state.toUpperCase()} · ${(ev.region || '').toUpperCase()}${ev.id === tr ? ' · TRACKED' : ''}</div>`
      : '<span class="dim">No activity selected. Click an icon, or use , and .</span>') + '</div>'
      + (mp ? `<div class="card" style="--evc:#58ff8a;min-height:0"><b>MISSION · ${esc(mp.title)}</b><div class="dim">${Math.round(Math.hypot(mp.x - pl.position.x, mp.z - pl.position.z))} m ${dirName(mp.x - pl.position.x, mp.z - pl.position.z)} · ${mp.active ? 'IN PROGRESS' : 'GO TO THE GREEN MARKER'}</div></div>` : '')
      + '<h3>ORGANIZATIONS</h3>' + gangSummary().map((x) => `<div class="it" style="color:${x.css}"><span>${x.name}</span><span>${x.disbanded ? 'BROKEN' : x.strength + '% · ' + x.threat}</span></div>`).join('')
      + '<h3 style="margin-top:8px">REPUTATION</h3>' + regions.map((r) => `<div class="it"><span>${r.toUpperCase()}</span><span>${repTitle(repOf(r))} ${repOf(r) | 0}</span></div>`).join('')
      + '<h3 style="margin-top:8px">WORKSHOP</h3>' + (own.length ? own.map((id, i) => `<div class="it${d.equipped[COSMETICS[id].slot] === id ? ' on' : ''}"><span>${i + 1}. ${esc(COSMETICS[id].label)}</span><span>${d.equipped[COSMETICS[id].slot] === id ? 'EQUIPPED' : COSMETICS[id].slot.toUpperCase()}</span></div>`).join('') : '<div class="dim">No cosmetics unlocked yet.</div>')
      + d.rewards.blueprints.filter((b) => PERKS[b]).map((b) => `<div class="it"><span class="dim">${esc(PERKS[b].label)}</span></div>`).join('')
      + `<div class="f">CLICK MAP SET WAYPOINT · RMB/BACKSPACE CLEAR<br>, . SELECT · ENTER MARK OBJECTIVE · 1-9 EQUIP · M CLOSE</div>`;
  }
}

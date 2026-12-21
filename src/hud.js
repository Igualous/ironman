import * as THREE from 'three';
import { t as tt, getLang } from './i18n/index.js';
import { jarvisVoice } from './jarvisVoice.js';

const _proj = new THREE.Vector3();

// All DOM-side UI: bars, readouts, markers, screens, JARVIS feed.
export class HUD {
  constructor() {
    this.el = {
      hud: document.getElementById('hud'),
      healthFill: document.getElementById('healthFill'),
      healthNum: document.getElementById('healthNum'),
      energyFill: document.getElementById('energyFill'),
      energyNum: document.getElementById('energyNum'),
      speedVal: document.getElementById('speedVal'),
      altVal: document.getElementById('altVal'),
      flightMode: document.getElementById('flightMode'),
      suitName: document.getElementById('suitName'),
      missionTitle: document.getElementById('missionTitle'),
      objectiveText: document.getElementById('objectiveText'),
      objectiveProgress: document.getElementById('objectiveProgress'),
      bossBar: document.getElementById('bossBar'),
      bossName: document.getElementById('bossName'),
      bossFill: document.getElementById('bossFill'),
      jarvisLog: document.getElementById('jarvisLog'),
      markers: document.getElementById('markers'),
      damageVignette: document.getElementById('damageVignette'),
      boostFx: document.getElementById('boostFx'),
      lowHealth: document.getElementById('lowHealth'),
      hitmarker: document.getElementById('hitmarker'),
      banner: document.getElementById('banner'),
      menuScreen: document.getElementById('menuScreen'),
      pauseScreen: document.getElementById('pauseScreen'),
      deathScreen: document.getElementById('deathScreen'),
      deathQuote: document.getElementById('deathQuote'),
      bootOverlay: document.getElementById('bootOverlay'),
      suitRow: document.getElementById('suitRow'),
    };
    this._markerPool = [];
    this._hitTimer = null;
    this._dmgTimer = null;
    this.canvas = document.getElementById('holo');
    this.g = this.canvas ? this.canvas.getContext('2d') : null;
    this.alerts = [];
    this.lag = { x: 0, y: 0 };
    this._lastYaw = 0;
    this._lastPitch = 0;
    this._resize();
    window.addEventListener('resize', () => this._resize());
  }

  _resize() {
    if (!this.canvas) return;
    const dpr = 1;   // thin vector HUD: 1x is crisp enough and half the fill cost
    this.canvas.width = Math.floor(window.innerWidth * dpr);
    this.canvas.height = Math.floor(window.innerHeight * dpr);
    this.dpr = dpr;
  }

  alert(text, level = 'warn', duration = 3) {
    if (this.alerts.some((a) => a.text === text)) return;
    this.alerts.push({ text, level, t: duration });
  }

  // -----------------------------------------------------------------------
  // Holographic canvas layer, redrawn every frame.
  // s = { yaw, pitch, speed, alt, throttle, energy, health, boosting, mode,
  //       markers, camera, playerPos, playerYaw, timeLabel, period, weather,
  //       suitName, dt, lowAlt }
  // -----------------------------------------------------------------------
  drawHolo(s) {
    const g = this.g;
    if (!g) return;
    // redraw at the quality preset's HUD rate (default 30 Hz); the
    // helmet-lag smoothing still integrates every elapsed frame
    this._holoAcc = (this._holoAcc || 0) + s.dt;
    if (this._holoAcc < (this.holoPeriod || 1 / 30)) return;
    s = { ...s, dt: this._holoAcc };
    this._holoAcc = 0;
    const dpr = this.dpr;
    const W = this.canvas.width / dpr, H = this.canvas.height / dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    // helmet inertia: the HUD lags a little behind fast turns
    let dyaw = s.yaw - this._lastYaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    const dpitch = s.pitch - this._lastPitch;
    this._lastYaw = s.yaw; this._lastPitch = s.pitch;
    const k = Math.min(1, s.dt * 6);
    this.lag.x += (Math.max(-30, Math.min(30, dyaw * 900)) - this.lag.x) * k;
    this.lag.y += (Math.max(-20, Math.min(20, -dpitch * 700)) - this.lag.y) * k;
    g.save();
    g.translate(this.lag.x, this.lag.y);
    const C = 'rgba(111,227,255,', GOLD = 'rgba(255,200,87,', RED = 'rgba(255,83,64,';
    g.lineWidth = 1;
    g.font = '600 11px Rajdhani, "Segoe UI", sans-serif';
    g.textBaseline = 'middle';
    // no canvas shadowBlur: it is rasterized every frame and costs more
    // than the whole 3D city on integrated GPUs
    const cx = W / 2, cy = H / 2;

    // ---- visor frame: curved corner traces ----
    g.strokeStyle = C + '0.22)';
    g.lineWidth = 1.2;
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      g.beginPath();
      const x0 = sx > 0 ? 18 : W - 18, y0 = sy > 0 ? 18 : H - 18;
      g.moveTo(x0, y0 + sy * 120);
      g.quadraticCurveTo(x0, y0, x0 + sx * 120, y0);
      g.stroke();
      g.beginPath();
      g.moveTo(x0 + sx * 10, y0 + sy * 70);
      g.quadraticCurveTo(x0 + sx * 10, y0 + sy * 10, x0 + sx * 70, y0 + sy * 10);
      g.stroke();
    }

    // ---- compass tape ----
    {
      const tw = Math.min(520, W * 0.4), ty = 122;
      const heading = ((-s.yaw * 180 / Math.PI) % 360 + 360) % 360;
      g.strokeStyle = C + '0.5)'; g.fillStyle = C + '0.85)';
      g.textAlign = 'center';
      for (let d = -60; d <= 60; d += 5) {
        const hd = Math.round(heading / 5) * 5 + d;
        const x = cx + ((hd - heading) / 60) * (tw / 2);
        if (Math.abs(x - cx) > tw / 2) continue;
        const a = 1 - Math.abs(x - cx) / (tw / 2);
        const v = ((hd % 360) + 360) % 360;
        const major = v % 15 === 0;
        g.globalAlpha = a;
        g.beginPath(); g.moveTo(x, ty); g.lineTo(x, ty + (major ? 9 : 4)); g.stroke();
        if (major) {
          const lbl = ({ 0: 'N', 90: getLang() === 'pt' ? 'L' : 'E', 180: 'S', 270: getLang() === 'pt' ? 'O' : 'W' })[v] ?? String(v).padStart(3, '0');
          g.fillText(lbl, x, ty + 18);
        }
      }
      g.globalAlpha = 1;
      g.fillStyle = GOLD + '1)';
      g.beginPath(); g.moveTo(cx, ty - 2); g.lineTo(cx - 5, ty - 9); g.lineTo(cx + 5, ty - 9); g.fill();
      g.fillText(String(Math.round(heading)).padStart(3, '0') + '°', cx, ty - 18);
    }

    // ---- pitch ladder ----
    {
      const pitchDeg = -s.pitch * 180 / Math.PI;
      const pxPerDeg = H / 75;
      g.strokeStyle = C + '0.35)'; g.fillStyle = C + '0.55)';
      g.textAlign = 'left';
      for (let p = -80; p <= 80; p += 10) {
        const y = cy - (p - pitchDeg) * pxPerDeg;
        if (y < cy - 170 || y > cy + 170) continue;
        const a = 1 - Math.abs(y - cy) / 170;
        g.globalAlpha = a * 0.9;
        const w = p === 0 ? 140 : 70;
        g.setLineDash(p < 0 ? [6, 5] : []);
        g.beginPath(); g.moveTo(cx - 60 - w, y); g.lineTo(cx - 60, y); g.moveTo(cx + 60, y); g.lineTo(cx + 60 + w, y); g.stroke();
        if (p !== 0) g.fillText(String(p), cx + 66 + w, y);
      }
      g.setLineDash([]);
      g.globalAlpha = 1;
    }

    // ---- speed / altitude tapes ----
    const tape = (x, value, unit, step, label, right) => {
      const h = 220, y0 = cy - h / 2;
      g.strokeStyle = C + '0.4)'; g.fillStyle = C + '0.8)';
      g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y0 + h); g.stroke();
      g.textAlign = right ? 'left' : 'right';
      const span = step * 10;
      for (let v = Math.floor((value - span / 2) / step) * step; v <= value + span / 2; v += step) {
        const y = cy - ((v - value) / span) * h;
        if (y < y0 || y > y0 + h || v < 0) continue;
        const major = Math.round(v / step) % 5 === 0;
        g.globalAlpha = 1 - Math.abs(y - cy) / (h / 2) * 0.8;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (right ? 1 : -1) * (major ? 10 : 5), y); g.stroke();
        if (major) g.fillText(String(Math.round(v)), x + (right ? 14 : -14), y);
      }
      g.globalAlpha = 1;
      // value box
      g.strokeStyle = GOLD + '0.9)'; g.fillStyle = 'rgba(4,18,28,0.65)';
      const bx = right ? x + 4 : x - 72;
      g.fillRect(bx, cy - 12, 68, 24); g.strokeRect(bx, cy - 12, 68, 24);
      g.fillStyle = GOLD + '1)'; g.textAlign = 'center';
      g.font = '700 14px Rajdhani, "Segoe UI", sans-serif';
      g.fillText(String(Math.round(value)), bx + 34, cy);
      g.font = '600 10px Rajdhani, "Segoe UI", sans-serif';
      g.fillStyle = C + '0.7)';
      g.fillText(tt(label) + ' · ' + tt(unit), bx + 34, cy + (right ? 124 : 124));
      g.font = '600 11px Rajdhani, "Segoe UI", sans-serif';
    };
    tape(cx - 250, s.speed * 3.6, 'KM/H', 20, 'VEL', false);
    tape(cx + 250, Math.max(0, s.alt), 'M', 10, 'ALT', true);

    // ---- thrust arc under the crosshair ----
    {
      const r = 46;
      g.strokeStyle = C + '0.18)'; g.lineWidth = 3;
      g.beginPath(); g.arc(cx, cy, r, Math.PI * 0.62, Math.PI * 0.38, true); g.stroke();
      g.strokeStyle = s.boosting ? GOLD + '0.95)' : C + '0.85)';
      g.beginPath(); g.arc(cx, cy, r, Math.PI * 0.62, Math.PI * 0.62 - (Math.PI * 0.24 + Math.PI) * 0 + 0.0001, false); g.stroke();
      const a0 = Math.PI * 0.62, a1 = a0 + (Math.PI * 1.76) * Math.max(0, Math.min(1, s.throttle));
      g.beginPath(); g.arc(cx, cy, r, a0, a1, false); g.stroke();
      g.lineWidth = 1;
      g.fillStyle = C + '0.7)'; g.textAlign = 'center';
      g.fillText(tt('THR') + ' ' + Math.round(s.throttle * 100) + '%', cx, cy + r + 14);
    }

    // ---- reactor gauge (bottom left) ----
    {
      const gx = 92, gy = H - 160, R = 46;
      const segs = 24;
      for (let i = 0; i < segs; i++) {
        const a0 = -Math.PI / 2 + (i / segs) * Math.PI * 2 + 0.03, a1 = a0 + (Math.PI * 2) / segs - 0.06;
        const on = i / segs < s.energy;
        g.strokeStyle = on ? (s.energy < 0.2 ? RED + '0.95)' : C + '0.9)') : C + '0.12)';
        g.lineWidth = 6;
        g.beginPath(); g.arc(gx, gy, R, a0, a1); g.stroke();
      }
      g.lineWidth = 1.5;
      g.strokeStyle = C + '0.6)';
      g.beginPath(); g.arc(gx, gy, R - 12, 0, Math.PI * 2); g.stroke();
      // reactor icon: triangle-in-circle
      g.strokeStyle = C + '0.9)';
      g.beginPath();
      for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 + i * Math.PI * 2 / 3; g.lineTo(gx + Math.cos(a) * 14, gy + Math.sin(a) * 14); }
      g.closePath(); g.stroke();
      g.fillStyle = C + '0.95)'; g.textAlign = 'center';
      g.font = '700 13px Rajdhani, "Segoe UI", sans-serif';
      g.fillText(Math.round(s.energy * 100) + '%', gx, gy + R + 16);
      g.font = '600 10px Rajdhani, "Segoe UI", sans-serif';
      g.fillText(tt('ARC REACTOR'), gx, gy - R - 12);
      g.lineWidth = 1;
    }

    // ---- armor schematic (suit silhouette by integrity) ----
    {
      const ax = 200, ay = H - 205;
      const hp = s.health;
      const col = hp > 0.6 ? 'rgba(125,255,168,' : hp > 0.3 ? GOLD : RED;
      const flick = hp < 0.3 && Math.sin(performance.now() / 90) > 0 ? 0.5 : 1;
      g.strokeStyle = col + (0.85 * flick) + ')';
      g.fillStyle = col + (0.12 * flick) + ')';
      const part = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(ax + x, ay + y) : g.moveTo(ax + x, ay + y))); g.closePath(); g.fill(); g.stroke(); };
      part([[-6, 0], [6, 0], [7, 12], [-7, 12]]);                       // helmet
      part([[-16, 15], [16, 15], [13, 42], [-13, 42]]);                // chest
      part([[-11, 44], [11, 44], [12, 56], [-12, 56]]);                // pelvis
      part([[-24, 16], [-18, 16], [-20, 52], [-26, 52]]);              // arms
      part([[18, 16], [24, 16], [26, 52], [20, 52]]);
      part([[-12, 58], [-3, 58], [-4, 98], [-12, 98]]);                // legs
      part([[3, 58], [12, 58], [12, 98], [4, 98]]);
      g.beginPath(); g.arc(ax, ay + 24, 3, 0, Math.PI * 2); g.fillStyle = C + '1)'; g.fill();
      g.fillStyle = col + '1)'; g.textAlign = 'center';
      g.font = '700 13px Rajdhani, "Segoe UI", sans-serif';
      g.fillText(Math.round(hp * 100) + '%', ax, ay + 114);
      g.font = '600 10px Rajdhani, "Segoe UI", sans-serif';
      g.fillText(tt('INTEGRITY'), ax, ay - 10);
    }

    // ---- radar (bottom right) ----
    {
      const rx = W - 110, ry = H - 230, R = 70, range = 900;
      g.fillStyle = 'rgba(4,18,28,0.45)';
      g.beginPath(); g.arc(rx, ry, R, 0, Math.PI * 2); g.fill();
      g.strokeStyle = C + '0.45)';
      for (const rr of [R, R * 0.66, R * 0.33]) { g.beginPath(); g.arc(rx, ry, rr, 0, Math.PI * 2); g.stroke(); }
      g.beginPath(); g.moveTo(rx - R, ry); g.lineTo(rx + R, ry); g.moveTo(rx, ry - R); g.lineTo(rx, ry + R); g.stroke();
      // sweep
      const sw = (performance.now() / 1000) * 2 % (Math.PI * 2);
      const grad = g.createConicGradient ? g.createConicGradient(sw, rx, ry) : null;
      if (grad) {
        grad.addColorStop(0, 'rgba(111,227,255,0.25)'); grad.addColorStop(0.12, 'rgba(111,227,255,0)'); grad.addColorStop(1, 'rgba(111,227,255,0)');
        g.fillStyle = grad; g.beginPath(); g.arc(rx, ry, R, 0, Math.PI * 2); g.fill();
      }
      const cos = Math.cos(s.yaw), sin = Math.sin(s.yaw);
      for (const m of s.markers || []) {
        const dx = m.position.x - s.playerPos.x, dz = m.position.z - s.playerPos.z;
        // rotate into heading-up space
        let lx = dx * cos - dz * sin, lz = dx * sin + dz * cos;
        let d = Math.hypot(lx, lz) / range;
        if (d > 1) { lx /= d; lz /= d; d = 1; }
        const px = rx + (lx / range) * R, py = ry + (lz / range) * R;
        g.fillStyle = m.type === 'enemy' ? RED + '1)' : m.type === 'mission' ? '#58ff8a' : m.type === 'waypoint' ? '#ff4fd8' : GOLD + '1)';
        g.beginPath(); g.arc(px, py, m.type === 'enemy' ? 3 : m.type === 'mission' ? 5 : 4, 0, Math.PI * 2); g.fill();
      }
      g.fillStyle = GOLD + '1)';
      g.beginPath(); g.moveTo(rx, ry - 6); g.lineTo(rx - 4, ry + 4); g.lineTo(rx + 4, ry + 4); g.fill();
      g.fillStyle = C + '0.7)'; g.textAlign = 'center';
      g.fillText(tt('RADAR · 900 M'), rx, ry + R + 14);
    }

    // ---- environment readout (top right) ----
    {
      g.textAlign = 'right';
      g.fillStyle = C + '0.85)';
      g.font = '700 13px Rajdhani, "Segoe UI", sans-serif';
      g.fillText(s.timeLabel + '  ·  ' + tt(s.period), W - 30, 34);
      g.font = '600 11px Rajdhani, "Segoe UI", sans-serif';
      g.fillStyle = C + '0.6)';
      g.fillText(tt('ATMOS') + ': ' + tt(s.weather) + '   ·   ' + tt(s.mode), W - 30, 52);
      if (s.quality) g.fillText(tt('RENDER') + ': ' + tt(s.quality) + (s.fps ? '  ' + Math.round(s.fps) + ' FPS' : ''), W - 30, 68);
    }

    // ---- target lock on the nearest enemy near the crosshair ----
    {
      let best = null, bestD = 1e9;
      for (const m of s.markers || []) {
        if (m.type !== 'enemy') continue;
        _proj.copy(m.position).project(s.camera);
        if (_proj.z > 1) continue;
        const x = (_proj.x * 0.5 + 0.5) * W, y = (-_proj.y * 0.5 + 0.5) * H;
        const d = Math.hypot(x - cx, y - cy);
        if (d < 180 && d < bestD) { bestD = d; best = { x, y, m }; }
      }
      if (best) {
        const t = performance.now() / 1000;
        const r = 26 + Math.sin(t * 6) * 2;
        g.strokeStyle = RED + '0.95)'; g.lineWidth = 1.5;
        g.save(); g.translate(best.x, best.y); g.rotate(t * 1.5);
        for (let i = 0; i < 4; i++) { g.rotate(Math.PI / 2); g.beginPath(); g.arc(0, 0, r, -0.4, 0.4); g.stroke(); }
        g.restore();
        g.fillStyle = RED + '1)'; g.textAlign = 'left';
        const dist = Math.round(best.m.position.distanceTo(s.playerPos));
        g.fillText(tt('LOCK') + ' · ' + tt(best.m.label || 'HOSTILE'), best.x + r + 8, best.y - 6);
        g.fillStyle = C + '0.8)';
        g.fillText(dist + ' M  ·  ' + tt('THREAT') + ' ' + tt(dist < 150 ? 'HIGH' : dist < 400 ? 'MED' : 'LOW'), best.x + r + 8, best.y + 8);
        g.lineWidth = 1;
      }
    }

    // ---- system alerts ----
    {
      for (let i = this.alerts.length - 1; i >= 0; i--) { this.alerts[i].t -= s.dt; if (this.alerts[i].t <= 0) this.alerts.splice(i, 1); }
      g.textAlign = 'center';
      g.font = '700 15px Rajdhani, "Segoe UI", sans-serif';
      this.alerts.forEach((a, i) => {
        const on = Math.sin(performance.now() / 120) > -0.3;
        if (!on) return;
        const y = cy - 120 - i * 24;
        const col = a.level === 'crit' ? RED : GOLD;
        g.strokeStyle = col + '0.9)'; g.fillStyle = 'rgba(20,6,4,0.45)';
        const w = g.measureText(a.text).width + 40;
        g.fillRect(cx - w / 2, y - 11, w, 22); g.strokeRect(cx - w / 2, y - 11, w, 22);
        g.fillStyle = col + '1)';
        g.fillText('⚠ ' + tt(a.text), cx, y);
      });
    }
    g.restore();
  }

  setActive(on) {
    this.el.hud.classList.toggle('active', on);
  }

  showScreen(name) {
    for (const key of ['menuScreen', 'pauseScreen', 'deathScreen']) {
      this.el[key].classList.toggle('active', key === name);
    }
  }

  setVitals(health, maxHealth, energy, maxEnergy) {
    const hp = Math.max(0, health / maxHealth);
    const en = Math.max(0, energy / maxEnergy);
    this.el.healthFill.style.width = `${hp * 100}%`;
    this.el.energyFill.style.width = `${en * 100}%`;
    this.el.healthNum.textContent = `${Math.ceil(health)}`;
    this.el.energyNum.textContent = `${Math.ceil(energy)}`;
    this.el.lowHealth.classList.toggle('on', hp < 0.25 && hp > 0);
  }

  setFlight(speedMs, altitude, mode, boosting) {
    const kmh = Number.isFinite(speedMs) ? Math.round(speedMs * 3.6) : 0;
    const alt = Number.isFinite(altitude) ? Math.max(0, Math.round(altitude)) : 0;
    this.el.speedVal.textContent = `${kmh}`;
    this.el.altVal.textContent = `${alt}`;
    this.el.flightMode.textContent = mode || 'SURFACE';
    this.el.boostFx.style.opacity = boosting ? 1 : 0;
  }

  setSuit(name) {
    this.el.suitName.textContent = name;
  }

  // Combat command strip (index.html #combatHud). st = WeaponSystem.status():
  // { lmb, rmb, q, r: { label, sub, state, k }, e: AbilitySystem.status() }.
  // Only touches the DOM when something changed.
  setCombat(st) {
    if (!st) return;
    if (!this._cmd) {
      this._cmd = {};
      for (const el of document.querySelectorAll('#combatHud .cmd')) {
        this._cmd[el.dataset.k] = { el, lbl: el.querySelector('.lbl'), sub: el.querySelector('.sub'), bar: el.querySelector('.cd i'), sig: '' };
      }
    }
    // E and Q are the armor's two power slots (AbilitySystem.statusOf)
    const slot = (e) => !e ? null : {
      label: e.short === '—' ? 'NO POWER' : e.name, sub: e.active ? 'ACTIVE' : e.cd > 0 ? e.cd.toFixed(1) + 's' : e.deployed ? 'DEPLOYED' : '',
      state: !e.id ? 'locked' : e.active ? 'active' : e.cd > 0 ? 'cool' : e.ready ? 'ready' : 'locked',
      k: e.cd > 0 ? e.cd / e.cdMax : 0, denied: e.denied,
    };
    const rows = { lmb: st.lmb, rmb: st.rmb, r: st.r, e: slot(st.e), q: slot(st.q) };
    for (const key in rows) {
      const R = rows[key], C = this._cmd[key];
      if (!C || !R) continue;
      const k = Math.round((R.k || 0) * 40) / 40;
      const sig = `${R.label}|${R.sub || ''}|${R.state}|${k}|${R.denied ? 1 : 0}`;
      if (sig === C.sig) continue;
      C.sig = sig;
      C.lbl.textContent = R.label;
      C.sub.textContent = R.sub || '';
      C.el.className = `cmd${key === 'e' || key === 'q' ? ' e' : ''} ${R.state}${R.denied ? ' denied' : ''}`;
      C.bar.style.width = `${(1 - k) * 100}%`;
      C.bar.style.opacity = R.state === 'cool' ? 1 : 0;
    }
  }

  setObjective(title, text, progress = '') {
    this.el.missionTitle.textContent = title;
    this.el.objectiveText.textContent = text;
    this.el.objectiveProgress.textContent = progress;
  }

  showBoss(name) {
    this.el.bossName.textContent = name;
    this.el.bossBar.style.display = 'block';
  }

  setBoss(frac) {
    this.el.bossFill.style.width = `${Math.max(0, frac) * 100}%`;
  }

  hideBoss() {
    this.el.bossBar.style.display = 'none';
  }

  jarvis(text, who = 'JARVIS') {
    const line = document.createElement('div');
    line.className = 'jline';
    line.innerHTML = `<span class="who">${who}:</span> ${text}`;
    this.el.jarvisLog.appendChild(line);
    while (this.el.jarvisLog.children.length > 3) this.el.jarvisLog.firstChild.remove();
    setTimeout(() => line.remove(), 5200);
    // JARVIS lines are also spoken (other senders — heroes, villains — stay text only)
    if (who === 'JARVIS') jarvisVoice.say(text);
  }

  // interference from villains (ARCLIGHT): static + jitter via the .vilJam class (CSS injected by src/world/villains/brains.js)
  setJam(on) { this.el.hud?.classList.toggle('vilJam', !!on); }

  hitmarker() {
    this.el.hitmarker.classList.add('show');
    clearTimeout(this._hitTimer);
    this._hitTimer = setTimeout(() => this.el.hitmarker.classList.remove('show'), 70);
  }

  damageFlash() {
    this.el.damageVignette.style.opacity = 1;
    clearTimeout(this._dmgTimer);
    this._dmgTimer = setTimeout(() => { this.el.damageVignette.style.opacity = 0; }, 220);
  }

  banner(text) {
    this.el.banner.textContent = text;
    this.el.banner.classList.remove('show');
    void this.el.banner.offsetWidth; // restart the CSS animation
    this.el.banner.classList.add('show');
  }

  setDeathQuote(text) {
    this.el.deathQuote.textContent = text;
  }

  // entries: [{ position: Vector3, label, type: 'enemy'|'objective', dist }]
  // Every DOM write is skipped when the value did not change since the
  // previous frame. (A transform instead of left/top was measured: it moves
  // the markers off the layout's pixel snapping, so their text renders
  // slightly differently — kept on left/top to stay pixel-identical.)
  updateMarkers(camera, entries, playerPos) {
    while (this._markerPool.length < entries.length) {
      const div = document.createElement('div');
      div.className = 'marker';
      div.innerHTML = '<div class="box"></div><div class="lbl"></div><div class="dist"></div>';
      this.el.markers.appendChild(div);
      this._markerPool.push({ div, lbl: div.children[1], dist: div.children[2], shown: true, cls: 'marker', x: null, y: null, label: null, d: null });
    }
    const w = window.innerWidth, h = window.innerHeight;
    for (let i = 0; i < this._markerPool.length; i++) {
      const M = this._markerPool[i];
      const div = M.div;
      if (i >= entries.length) {
        if (M.shown) { div.style.display = 'none'; M.shown = false; }
        continue;
      }
      const m = entries[i];
      _proj.copy(m.position).project(camera);
      const behind = _proj.z > 1;
      let x = (_proj.x * 0.5 + 0.5) * w;
      let y = (-_proj.y * 0.5 + 0.5) * h;
      let offscreen = behind || x < 0 || x > w || y < 0 || y > h;
      if (offscreen) {
        if (behind) { x = w - x; y = h; }
        x = Math.min(w - 40, Math.max(40, x));
        y = Math.min(h - 40, Math.max(40, y));
      }
      if (!M.shown) { div.style.display = 'block'; M.shown = true; }
      if (x !== M.x) { div.style.left = `${x}px`; M.x = x; }
      if (y !== M.y) { div.style.top = `${y}px`; M.y = y; }
      const cls = offscreen ? (m.type === 'enemy' ? 'marker enemy offscreen' : `marker ${m.type} offscreen`) : (m.type === 'enemy' ? 'marker enemy' : `marker ${m.type}`);
      if (cls !== M.cls) { div.className = cls; M.cls = cls; }
      if (m.label !== M.label) { M.lbl.textContent = m.label; M.label = m.label; }
      const d = Math.round(m.position.distanceTo(playerPos));
      if (d !== M.d) { M.dist.textContent = `${d}m`; M.d = d; }
    }
  }

  // typed JARVIS boot sequence; resolves when done
  bootSequence(suitName) {
    const lines = [
      'STARK INDUSTRIES UNIFIED OS v42.7',
      `> Importing preferences ............ <span class="ok">OK</span>`,
      `> Arc reactor online ............... <span class="ok">100%</span>`,
      `> Calibrating ${suitName} servos ... <span class="ok">OK</span>`,
      '> Weapons systems .................. <span class="ok">ARMED</span>',
      '> Flight systems ................... <span class="ok">NOMINAL</span>',
      '',
      'JARVIS: All systems online. Welcome back, sir.',
    ];
    const overlay = this.el.bootOverlay;
    overlay.innerHTML = '';
    overlay.classList.add('active');
    return new Promise((resolve) => {
      let i = 0;
      const tick = () => {
        if (i < lines.length) {
          const div = document.createElement('div');
          div.innerHTML = lines[i] || '&nbsp;';
          overlay.appendChild(div);
          i++;
          setTimeout(tick, 170);
        } else {
          setTimeout(() => {
            overlay.classList.remove('active');
            resolve();
          }, 600);
        }
      };
      tick();
    });
  }
}

// ---------------------------------------------------------------------------
// Debug performance overlay (off by default). Toggle with the ` (Backquote)
// key, or start it on with ?perf in the URL. Shows frame time p50/p95, GPU
// time (EXT_disjoint_timer_query_webgl2, when the browser exposes it),
// renderer.info for the whole frame (shadow + main + post passes) and the ms
// spent in each subsystem. Nothing is wrapped or measured until it is first
// switched on; switched off, the wrappers only test a flag.
// ---------------------------------------------------------------------------
export class PerfOverlay {
  constructor({ renderer, composer, systems }) {
    this.renderer = renderer;
    this.composer = composer;           // getter: the composer can be rebuilt
    this.systems = systems;             // { name: object with update() }
    this.on = false;
    this.sub = {};
    this.acc = {};
    this.frames = [];
    this.gpu = [];
    this.last = 0;
    this.wrapped = false;
    this.el = null;
    this._tick = this._tick.bind(this);
    window.addEventListener('keydown', (e) => { if (e.code === 'Backquote' && !e.repeat) this.toggle(); });
    if (/[?&]perf\b/.test(location.search)) this.toggle(true);
  }

  toggle(v = !this.on) {
    this.on = v;
    if (v) {
      if (!this.el) {
        this.el = document.createElement('pre');
        this.el.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99;margin:0;padding:6px 8px;font:11px/1.35 monospace;color:#bff;background:rgba(0,8,14,0.78);border:1px solid rgba(111,227,255,0.35);pointer-events:none;white-space:pre';
        document.body.appendChild(this.el);
      }
      this.el.style.display = 'block';
      this._wrapAll();
      const gl = this.renderer.getContext();
      this.gl = gl;
      this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      this.pending = this.pending || [];
      this.renderer.info.autoReset = false;
      this.renderer.info.reset();
      this.last = performance.now();
      this.shown = this.last;
      requestAnimationFrame(this._tick);
    } else {
      if (this.el) this.el.style.display = 'none';
      this.renderer.info.autoReset = true;
    }
  }

  _wrap(obj, fn, name) {
    if (!obj || typeof obj[fn] !== 'function' || obj[fn].__perf) return;
    const orig = obj[fn], self = this;
    const w = function (...a) {
      if (!self.on) return orig.apply(this, a);
      const t = performance.now();
      try { return orig.apply(this, a); } finally { self.sub[name] = (self.sub[name] || 0) + performance.now() - t; }
    };
    w.__perf = true;
    obj[fn] = w;
  }

  // the composer render (shadow, scene and post passes) is where the GPU work
  // is issued: time it on the CPU and, with a timer query, on the GPU
  _wrapRender(composer) {
    if (!composer || composer.render.__perf) return;
    const orig = composer.render, self = this;
    const w = function (...a) {
      if (!self.on) return orig.apply(this, a);
      const ext = self.ext, gl = self.gl;
      let q = null;
      if (ext && self.pending.length < 8) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
      const t = performance.now();
      try { return orig.apply(this, a); } finally {
        self.sub.render = (self.sub.render || 0) + performance.now() - t;
        if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); self.pending.push(q); }
      }
    };
    w.__perf = true;
    composer.render = w;
  }

  _wrapAll() {
    for (const [name, o] of Object.entries(this.systems)) if (name !== 'hud') this._wrap(o, 'update', name);
    const hud = this.systems.hud;
    if (hud) { this._wrap(hud, 'drawHolo', 'hud.holo'); this._wrap(hud, 'updateMarkers', 'hud.markers'); }
  }

  // runs once per frame, after the game loop's callback (rAF order)
  _tick() {
    if (!this.on) return;
    requestAnimationFrame(this._tick);
    this._wrapRender(this.composer());
    const now = performance.now();
    this.frames.push(now - this.last);
    this.last = now;
    const info = this.renderer.info;
    this.calls = info.render.calls; this.tris = info.render.triangles;
    info.reset();
    for (const k in this.sub) this.acc[k] = (this.acc[k] || 0) + this.sub[k];
    this.sub = {};
    const gl = this.gl, ext = this.ext;
    while (ext && this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift();
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
    if (now - this.shown < 500) return;
    const n = this.frames.length || 1;
    const s = [...this.frames].sort((a, b) => a - b), g = [...this.gpu].sort((a, b) => a - b);
    const p = (a, q) => (a.length ? a[Math.min(a.length - 1, Math.floor(q * a.length))].toFixed(1) : '—');
    const r = this.renderer.info;
    const lines = [
      `frame p50 ${p(s, 0.5)} ms  p95 ${p(s, 0.95)} ms  (${(1000 * n / (now - this.shown)).toFixed(0)} fps)`,
      `gpu   p50 ${p(g, 0.5)} ms  p95 ${p(g, 0.95)} ms${ext ? '' : '  (timer query unavailable)'}`,
      `calls ${this.calls}  tris ${(this.tris / 1e6).toFixed(2)}M  programs ${r.programs?.length ?? '—'}  geo ${r.memory.geometries}  tex ${r.memory.textures}`,
      ...Object.entries(this.acc).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.padEnd(12)} ${(v / n).toFixed(2)} ms`),
    ];
    this.el.textContent = lines.join('\n');
    this.frames.length = 0; this.gpu.length = 0; this.acc = {};
    this.shown = now;
  }
}

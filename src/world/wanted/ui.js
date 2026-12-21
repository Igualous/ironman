// ---------------------------------------------------------------------------
// Wanted HUD: five stars (top right, under the suit/mission corner), a status
// label and short reinforcement flashes. Injected CSS, English text (the DOM
// auto-translates, src/i18n/pt_wanted.js).
// ---------------------------------------------------------------------------
import { t } from '../../i18n/index.js';
import { LABEL, LEVEL_ALERT } from './table.js';

const CSS = `
#wantedBox { position: absolute; right: 190px; top: 26px; display: flex; flex-direction: column; align-items: flex-end; pointer-events: none; font-family: Rajdhani, 'Segoe UI', sans-serif; opacity: 0; transition: opacity 0.6s; }
#wantedBox.on { opacity: 1; }
#wantedBox .stars { display: flex; gap: 3px; }
#wantedBox .st { width: 22px; height: 22px; position: relative; opacity: 0.22; transition: opacity 1.1s ease-out, transform 1.1s ease-out, filter 1.1s; filter: none; }
#wantedBox .st svg { width: 100%; height: 100%; display: block; fill: none; stroke: var(--hud); stroke-width: 1.6; stroke-linejoin: round; }
#wantedBox .st.lit { opacity: 1; filter: drop-shadow(0 0 5px rgba(255,200,87,0.85)); }
#wantedBox .st.lit svg { fill: var(--gold); stroke: var(--gold); }
#wantedBox .st.pop { animation: wantedPop 0.7s cubic-bezier(.2,1.6,.4,1); }
#wantedBox .st.fade { opacity: 0.22; transform: scale(0.8); }
#wantedBox.search .st.lit { animation: wantedBlink 0.9s steps(2, jump-none) infinite; }
#wantedBox.l5 .st.lit { filter: drop-shadow(0 0 7px rgba(255,60,50,0.95)); }
#wantedBox.l5 .st.lit svg { fill: #ff4a3c; stroke: #ff4a3c; }
#wantedBox.l5 .lbl { color: #ff5a4a; }
#wantedBox .lbl { margin-top: 3px; font-size: 11px; letter-spacing: 0.3em; font-weight: 700; color: var(--gold); text-shadow: 0 0 8px rgba(0,0,0,0.7); min-height: 13px; }
#wantedBox.search .lbl { color: var(--hud); }
#wantedBox.demob .lbl { color: var(--hud-dim, var(--hud)); }
#wantedBox .flash { margin-top: 4px; font-size: 12px; letter-spacing: 0.26em; font-weight: 700; color: #ffd36a; opacity: 0; text-shadow: 0 0 10px rgba(255,160,40,0.7); }
#wantedBox .flash.go { animation: wantedFlash 3.2s forwards; }
#wantedBox .flash.crit { color: #ff5a4a; text-shadow: 0 0 12px rgba(255,40,30,0.8); }
@keyframes wantedPop { 0% { transform: scale(0.3) rotate(-50deg); } 60% { transform: scale(1.5) rotate(8deg); } 100% { transform: scale(1) rotate(0); } }
@keyframes wantedBlink { 0% { opacity: 1; } 50% { opacity: 0.3; } }
@keyframes wantedFlash { 0% { opacity: 0; transform: translateX(10px); } 8% { opacity: 1; transform: none; } 80% { opacity: 1; } 100% { opacity: 0; } }
`;
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.3 5.9 20.8l1.4-6.8L2.2 9.3l6.9-.8z"/></svg>';

export class WantedUI {
  constructor(sys) {
    this.sys = sys;
    this.shown = 0;
    this.label = '';
    this.clearT = 0;
    this.flashT = 0;
    if (!document.getElementById('wantedCss')) {
      const s = document.createElement('style'); s.id = 'wantedCss'; s.textContent = CSS; document.head.appendChild(s);
    }
    const root = document.getElementById('hud') || document.body;
    const box = this.box = document.createElement('div');
    box.id = 'wantedBox';
    box.innerHTML = `<div class="stars">${`<div class="st">${STAR}</div>`.repeat(5)}</div><div class="lbl"></div><div class="flash"></div>`;
    root.appendChild(box);
    this.stars = [...box.querySelectorAll('.st')];
    this.lbl = box.querySelector('.lbl');
    this.flash = box.querySelector('.flash');
    this.offs = [
      sys.on('level', (n, p) => this._level(n, p)),
      sys.on('state', (s) => this._state(s)),
    ];
  }

  _level(n, prev) {
    const up = n > prev;
    this.shown = n;
    this.box.classList.toggle('on', n > 0 || this.clearT > 0);
    this.box.classList.toggle('l5', n >= 5);
    this.stars.forEach((el, i) => {
      const lit = i < n, was = el.classList.contains('lit');
      if (lit && !was) { el.classList.remove('fade'); el.classList.add('lit'); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
      else if (!lit && was) { el.classList.add('fade'); el.classList.remove('lit', 'pop'); }
    });
    if (up) {
      const a = LEVEL_ALERT[n];
      if (a) this._flash(a[0], n >= 5 || a[1] === 'crit' && n >= 4 ? 'crit' : '');
    }
    if (n === 0 && prev > 0) { this.clearT = 2.2; this._state('clear'); }
  }

  _flash(text, cls) {
    this.flash.textContent = t(text);
    this.flash.className = `flash ${cls || ''}`;
    void this.flash.offsetWidth;
    this.flash.classList.add('go');
  }

  _state(s) {
    const b = this.box;
    b.classList.toggle('search', s === 'lost' || s === 'search' || s === 'wide');
    b.classList.toggle('demob', s === 'demob');
    const text = LABEL[s] || '';
    if (s === 'clear') { if (this.clearT > 0) this.lbl.textContent = t(text); else this.lbl.textContent = ''; }
    else this.lbl.textContent = t(text);
    this.label = text;
  }

  update(dt) {
    if (this.clearT > 0) {
      this.clearT -= dt;
      if (this.clearT <= 0) { this.lbl.textContent = ''; if (this.sys.level === 0) this.box.classList.remove('on'); }
    }
  }

  reset() {
    this.shown = 0; this.clearT = 0;
    this.box.className = '';
    this.stars.forEach((el) => el.classList.remove('lit', 'fade', 'pop'));
    this.lbl.textContent = '';
    this.flash.className = 'flash';
  }

  dispose() {
    for (const f of this.offs) f();
    this.box.remove();
  }
}

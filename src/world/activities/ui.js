// Holographic HUD pieces for activities: run panel, result card, discreet
// proximity indicator, unlock/achievement banners. Kept small so flight and
// combat stay readable. Text is English (the DOM observer translates it).
const CSS = `
#actBox { position: absolute; left: 50%; top: 100px; transform: translateX(-50%); width: 300px; font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); pointer-events: none; text-align: center; }
#actRun { display: none; padding: 6px 12px 7px; background: rgba(4,18,28,0.6); border: 1px solid var(--hud-dim); border-top: 2px solid var(--gold); clip-path: polygon(0 0, calc(100% - 12px) 0, 100% 12px, 100% 100%, 12px 100%, 0 calc(100% - 12px)); }
#actRun .n { font-size: 11px; letter-spacing: 0.3em; color: var(--gold); font-weight: 700; }
#actRun .t { font-size: 30px; letter-spacing: 0.08em; font-weight: 700; line-height: 1.05; font-variant-numeric: tabular-nums; }
#actRun .s { font-size: 12px; letter-spacing: 0.14em; opacity: 0.85; }
#actRun .d.up { color: #ff7a6a; } #actRun .d.dn { color: #5dffa8; }
#actRun .b { height: 3px; margin-top: 5px; background: rgba(111,227,255,0.18); } #actRun .b i { display: block; height: 100%; background: var(--hud); width: 0; transition: width .2s; }
#actRes { display: none; margin-top: 8px; padding: 10px 14px; background: rgba(4,18,28,0.78); border: 1px solid var(--gold); animation: actIn .35s; }
#actRes .m { font-size: 24px; letter-spacing: 0.3em; font-weight: 700; } #actRes .l { font-size: 12px; letter-spacing: 0.14em; opacity: .9; margin-top: 2px; }
.med-gold { color: #ffd24a; } .med-silver { color: #d6e2ee; } .med-bronze { color: #d88a4a; } .med-none { color: #ff7a6a; }
#actNear { position: absolute; left: 50%; bottom: 150px; transform: translateX(-50%); font-family: Rajdhani, 'Segoe UI', sans-serif; font-size: 11px; letter-spacing: 0.3em; color: var(--hud); opacity: 0; transition: opacity .5s; pointer-events: none; text-shadow: 0 0 6px #000; }
#actNear b { color: var(--gold); } #actNear i { display: block; margin: 3px auto 0; height: 2px; width: 90px; background: rgba(111,227,255,.2); } #actNear i u { display: block; height: 100%; background: var(--gold); text-decoration: none; }
#actToasts { position: absolute; right: 24px; top: 250px; width: 270px; pointer-events: none; font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); }
.actToast { margin-top: 6px; padding: 7px 12px; background: rgba(4,18,28,0.72); border: 1px solid var(--hud-dim); border-left: 3px solid var(--c, var(--gold)); clip-path: polygon(0 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%); animation: actToast 6.5s forwards; }
.actToast b { display: block; font-size: 11px; letter-spacing: 0.26em; color: var(--c, var(--gold)); } .actToast span { font-size: 13px; letter-spacing: 0.06em; } .actToast i { display: block; font-style: normal; font-size: 11px; opacity: .7; letter-spacing: .08em; }
@keyframes actToast { 0% { opacity: 0; transform: translateX(16px) scaleY(.6); } 5% { opacity: 1; transform: none; } 88% { opacity: 1; } 100% { opacity: 0; } }
@keyframes actIn { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
`;
const fmt = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return (m ? m + ':' : '') + (m ? s.toFixed(2).padStart(5, '0') : s.toFixed(2)); };
export const fmtTime = fmt;

export class ActUI {
  constructor() {
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const hud = document.getElementById('hud') || document.body;
    this.box = document.createElement('div'); this.box.id = 'actBox';
    this.box.innerHTML = '<div id="actRun"><div class="n"></div><div class="t"></div><div class="s"></div><div class="d"></div><div class="b"><i></i></div></div><div id="actRes"></div>';
    this.near = document.createElement('div'); this.near.id = 'actNear';
    this.toasts = document.createElement('div'); this.toasts.id = 'actToasts';
    hud.append(this.box, this.near, this.toasts);
    this.run = this.box.children[0]; this.res = this.box.children[1];
    this.q = (s) => this.run.querySelector(s);
    this._resT = 0;
  }
  showRun(on) { this.run.style.display = on ? 'block' : 'none'; }
  setRun({ name, time, sub, delta, frac }) {
    this.q('.n').textContent = name; this.q('.t').textContent = fmt(time); this.q('.s').textContent = sub || '';
    const d = this.q('.d'); d.textContent = delta == null ? '' : (delta <= 0 ? '' : '+') + delta.toFixed(2) + ' s vs BEST'; d.className = 'd ' + (delta == null ? '' : delta <= 0 ? 'dn' : 'up');
    this.q('.b i').style.width = Math.round(Math.min(1, frac || 0) * 100) + '%';
  }
  result(html, secs = 7) { this.res.innerHTML = html; this.res.style.display = 'block'; clearTimeout(this._resT); this._resT = setTimeout(() => { this.res.style.display = 'none'; }, secs * 1000); }
  nearby(text, frac) {
    if (!text) { this.near.style.opacity = 0; return; }
    this.near.innerHTML = `${text}<i><u style="width:${Math.round(frac * 100)}%"></u></i>`; this.near.style.opacity = 0.9;
  }
  toast(title, text, sub = '', color = '#ffc857') {
    const d = document.createElement('div'); d.className = 'actToast'; d.style.setProperty('--c', color);
    const subs = [].concat(sub || []).filter(Boolean);
    d.innerHTML = '<b></b><span></span>' + subs.map(() => '<i></i>').join('');
    d.children[0].textContent = title; d.children[1].textContent = text; subs.forEach((x, i) => { d.children[2 + i].textContent = x; });
    this.toasts.appendChild(d);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
    setTimeout(() => d.remove(), 6600);
  }
}

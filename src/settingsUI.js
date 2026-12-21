// Settings overlay: graphics quality, render scale, language, volumes.
// Reachable from the main menu, the Free Roam pause screen and the Story pause /
// chapter screens through a gear button that shows only on those screens.
import { quality, PRESETS, ORDER } from './quality.js';
import { settings } from './settings.js';
import { getLang, setLang } from './i18n/index.js';
import { audio } from './audio.js';

const CSS = `
#settingsBtn{position:fixed;top:14px;right:16px;z-index:60;display:none;font-family:inherit;font-size:11px;letter-spacing:.25em;color:#6fe3ff;background:rgba(10,20,30,.7);border:1px solid rgba(111,227,255,.5);padding:8px 14px;border-radius:3px;cursor:pointer;pointer-events:auto}
#settingsBtn.on{display:block}#settingsBtn:hover{border-color:#ffc857;color:#ffc857}
#settingsScreen{position:fixed;inset:0;z-index:200;display:none;align-items:center;justify-content:center;background:rgba(3,8,14,.86);font-family:inherit;color:#cfeeff;pointer-events:auto}
#settingsScreen.on{display:flex}
#settingsScreen .box{width:min(560px,92vw);max-height:92vh;overflow:auto;border:1px solid rgba(111,227,255,.45);background:rgba(8,16,26,.96);padding:22px 28px;border-radius:4px}
#settingsScreen h1{font-size:22px;letter-spacing:.35em;margin:0 0 14px;text-indent:0;color:#ffc857}
#settingsScreen .row{display:flex;align-items:center;gap:10px;margin:11px 0;font-size:12px;letter-spacing:.18em}
#settingsScreen .row>span.l{width:150px;opacity:.85}
#settingsScreen .row button{font-family:inherit;font-size:11px;letter-spacing:.15em;color:#6fe3ff;background:rgba(111,227,255,.06);border:1px solid rgba(111,227,255,.35);padding:6px 10px;border-radius:3px;cursor:pointer}
#settingsScreen .row button.on{border-color:#ffc857;color:#ffc857;box-shadow:0 0 10px rgba(255,200,87,.3)}
#settingsScreen input[type=range]{flex:1;accent-color:#6fe3ff}
#settingsScreen .val{width:42px;text-align:right;font-size:11px}
#settingsScreen .close{margin-top:16px;display:block;width:100%;text-align:center;padding:10px}
`;

const RES = [0.5, 0.75, 1, 1.25];
const VOLS = [['master', 'Master volume'], ['sfx', 'Effects volume'], ['amb', 'Ambience volume'], ['voice', 'Voice volume'], ['music', 'Music volume']];

export function initSettingsUI() {
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);

  const btn = document.createElement('button');
  btn.id = 'settingsBtn'; btn.textContent = 'SETTINGS';
  document.body.appendChild(btn);

  const ov = document.createElement('div');
  ov.id = 'settingsScreen';
  ov.innerHTML = `<div class="box">
    <h1>SETTINGS</h1>
    <div class="row"><span class="l">Language</span><span id="stLang"><button data-l="en">ENGLISH</button> <button data-l="pt">PORTUGUÊS</button></span></div>
    <div class="row"><span class="l">Graphics quality</span><span id="stQ"></span></div>
    <div class="row"><span class="l">Render scale</span><span id="stRes"></span></div>
    <div id="stVols"></div>
    <button class="close row" id="stClose" style="border:1px solid rgba(111,227,255,.45);color:#6fe3ff;background:none;cursor:pointer;font-family:inherit;letter-spacing:.3em">CLOSE</button>
  </div>`;
  document.body.appendChild(ov);

  const $q = ov.querySelector('#stQ');
  for (const k of ORDER) { const b = document.createElement('button'); b.dataset.q = k; b.textContent = PRESETS[k].label; $q.appendChild(b); $q.appendChild(document.createTextNode(' ')); }
  const $r = ov.querySelector('#stRes');
  for (const r of RES) { const b = document.createElement('button'); b.dataset.r = r; b.textContent = Math.round(r * 100) + '%'; $r.appendChild(b); $r.appendChild(document.createTextNode(' ')); }
  const $v = ov.querySelector('#stVols');
  for (const [k, label] of VOLS) {
    const row = document.createElement('div'); row.className = 'row';
    row.innerHTML = `<span class="l">${label}</span><input type="range" min="0" max="100" data-v="${k}"><span class="val"></span>`;
    $v.appendChild(row);
  }

  const sync = () => {
    ov.querySelectorAll('#stLang button').forEach((b) => b.classList.toggle('on', b.dataset.l === getLang()));
    $q.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.q === quality.key));
    $r.querySelectorAll('button').forEach((b) => b.classList.toggle('on', +b.dataset.r === settings.get('resScale')));
    $v.querySelectorAll('input').forEach((i) => { const v = settings.get(i.dataset.v); i.value = Math.round(v * 100); i.nextElementSibling.textContent = i.value + '%'; });
  };
  const open = () => { sync(); ov.classList.add('on'); };
  const close = () => ov.classList.remove('on');
  btn.addEventListener('click', open);
  ov.querySelector('#stClose').addEventListener('click', close);
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  ov.querySelectorAll('#stLang button').forEach((b) => b.addEventListener('click', () => { setLang(b.dataset.l); sync(); }));
  $q.addEventListener('click', (e) => { const k = e.target.dataset?.q; if (k) { quality.set(k); sync(); } });
  $r.addEventListener('click', (e) => { const r = e.target.dataset?.r; if (r) { settings.set('resScale', +r); sync(); } });
  $v.addEventListener('input', (e) => { const k = e.target.dataset?.v; if (k) { settings.set(k, e.target.value / 100); e.target.nextElementSibling.textContent = e.target.value + '%'; } });
  // keys: ESC closes the overlay and must not reach the game; swallow while open
  window.addEventListener('keydown', (e) => {
    if (!ov.classList.contains('on')) return;
    if (e.code === 'Escape') close();
    e.stopPropagation();
  }, true);
  quality.onChange(() => ov.classList.contains('on') && sync());

  // the gear shows on menu / pause / story screens only
  const SEL = '#menuScreen.active,#pauseScreen.active,#storyPause.active,#storyMenu.active,.sScreen.active';
  const upd = () => btn.classList.toggle('on', !!document.querySelector(SEL));
  new MutationObserver(upd).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });
  upd();

  // volumes -> audio graph
  const applyVol = () => {
    if (!audio.ctx) return;
    audio.master.gain.value = settings.get('master');
    audio.sfx.gain.value = settings.get('sfx');
    audio.amb.gain.value = settings.get('amb');
  };
  settings.on((k) => { if (k === 'master' || k === 'sfx' || k === 'amb') applyVol(); });
  return { open, close, applyVol };
}

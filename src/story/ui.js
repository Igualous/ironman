import * as THREE from 'three';
import './story.css';

// ---------------------------------------------------------------------------
// Story Mode DOM: in-mission HUD (objectives, prompts, meters, markers),
// cinematic layer (letterbox, fades, title cards), minigame overlay and the
// end/fail/pause/credits screens. Pure view: missions call into it.
// ---------------------------------------------------------------------------
const h = (tag, attrs = {}, html = '') => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (html) e.innerHTML = html;
  return e;
};
const _p = new THREE.Vector3();

export class StoryUI {
  constructor() {
    const body = document.body;
    this.hud = h('div', { id: 'storyHud' }, `
      <div id="sHurt"></div><div id="sVisor"></div>
      <div id="sMarkers"></div>
      <div id="sObj"><div class="mt"></div><div class="ml"></div><div class="list"></div></div>
      <div id="sDot"></div>
      <div id="sPrompt"></div>
      <div id="sMeters"></div>
      <div id="sToast"></div>`);
    this.cine = h('div', { id: 'sCine' }, '<div class="bar t"></div><div class="bar b"></div>');
    this.skip = h('div', { id: 'sSkip' }, 'HOLD ENTER · FAST-FORWARD');
    this.fadeEl = h('div', { id: 'sFade' });
    this.card = h('div', { id: 'sCard' }, '<div class="k"></div><div class="t"></div><div class="w"></div>');
    this.sub = h('div', { id: 'sSub' });
    this.game = h('div', { id: 'sGame' });
    this.end = h('div', { id: 'storyEnd', class: 'sScreen' });
    this.fail = h('div', { id: 'storyFail', class: 'sScreen' });
    this.pause = h('div', { id: 'storyPause', class: 'sScreen' });
    this.credits = h('div', { id: 'storyCredits', class: 'sScreen' });
    for (const e of [this.hud, this.game, this.cine, this.skip, this.fadeEl, this.card, this.sub, this.end, this.fail, this.pause, this.credits]) body.appendChild(e);

    this.el = {
      obj: this.hud.querySelector('#sObj'),
      prompt: this.hud.querySelector('#sPrompt'),
      meters: this.hud.querySelector('#sMeters'),
      dot: this.hud.querySelector('#sDot'),
      toast: this.hud.querySelector('#sToast'),
      hurt: this.hud.querySelector('#sHurt'),
      visor: this.hud.querySelector('#sVisor'),
      markers: this.hud.querySelector('#sMarkers'),
    };
    this.meters = new Map();
    this.markerPool = [];
    this.objectives = [];
    this._fade = 0;
  }

  // ---------------- HUD ----------------
  show(on) { this.hud.classList.toggle('active', on); }

  mission(kicker, title) {
    this.el.obj.querySelector('.mt').textContent = kicker;
    this.el.obj.querySelector('.ml').textContent = title;
  }

  // objectives: [{ id, text, done, count }]
  setObjectives(list) {
    this.objectives = list;
    this._renderObjectives();
  }
  _renderObjectives() {
    const L = this.el.obj.querySelector('.list');
    L.innerHTML = '';
    const now = performance.now();
    this.objectives = this.objectives.filter((o) => !(o.done && o.doneAt && now - o.doneAt > 4200));
    for (const o of this.objectives) {
      const d = h('div', { class: `o${o.done ? ' done' : ''}` });
      // keep the fade-out clock across re-renders (count updates rebuild the list)
      if (o.done) { o.doneAt = o.doneAt || now; d.style.animationDelay = `${Math.max(0, 3.5 - (now - o.doneAt) / 1000)}s`; }
      d.textContent = o.text;
      if (o.count) d.appendChild(h('span', { class: 'c' }, o.count));
      L.appendChild(d);
    }
  }
  objective(text, count = '') {
    // single current objective, keeping finished ones above (max 4)
    const prev = this.objectives.filter((o) => !o.done).map((o) => ({ ...o, done: true, doneAt: performance.now() }));
    const kept = [...this.objectives.filter((o) => o.done), ...prev].slice(-3);
    this.setObjectives([...kept, { text, count }]);
  }
  objectiveCount(count) {
    const cur = this.objectives[this.objectives.length - 1];
    if (cur && cur.count !== count) { cur.count = count; this._renderObjectives(); }
  }
  objectiveDone() {
    const cur = this.objectives[this.objectives.length - 1];
    if (cur && !cur.done) { cur.done = true; cur.doneAt = performance.now(); this._renderObjectives(); }
  }
  clearObjectives() { this.setObjectives([]); }

  prompt(key, text) {
    const p = this.el.prompt;
    if (!text) { if (p.style.display !== 'none') p.style.display = 'none'; return; }
    const html = key ? `<b>${key}</b>${text}` : text;
    if (p._html !== html) { p.innerHTML = html; p._html = html; }
    p.style.display = 'block';
  }

  crosshair(mode) {
    this.el.dot.style.display = mode ? 'block' : 'none';
    this.el.dot.classList.toggle('big', mode === 'big');
  }

  meter(id, label, frac, color = '#ffb648', text = null, crit = false) {
    let m = this.meters.get(id);
    if (!m) {
      const el = h('div', { class: 'sMeter' }, `<div class="l"><span></span><span></span></div><div class="b"><i></i></div>`);
      this.el.meters.appendChild(el);
      m = { el, lab: el.querySelector('.l span:first-child'), val: el.querySelector('.l span:last-child'), fill: el.querySelector('i') };
      this.meters.set(id, m);
    }
    if (frac === null) { m.el.style.display = 'none'; return; }
    m.el.style.display = 'block';
    m.lab.textContent = label;
    m.val.textContent = text ?? `${Math.round(frac * 100)}%`;
    m.fill.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
    m.fill.style.background = color;
    m.el.classList.toggle('crit', crit);
    m.el.classList.toggle('big', id === 'snare');
  }
  hideMeters() { for (const m of this.meters.values()) m.el.style.display = 'none'; }

  hurt(amount) { this.el.hurt.style.opacity = Math.min(1, amount); }
  visor(on) { this.el.visor.classList.toggle('on', on); }

  toast(text, dur = 2.6) {
    const t = this.el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => t.classList.remove('show'), dur * 1000);
  }

  // markers: [{ position, label, type: 'obj'|'enemy'|'ally' }]
  markers(camera, list) {
    while (this.markerPool.length < list.length) {
      const d = h('div', { class: 'sm' }, '<i></i><span></span>');
      this.el.markers.appendChild(d);
      this.markerPool.push(d);
    }
    const W = window.innerWidth, H = window.innerHeight;
    this.markerPool.forEach((d, i) => {
      const m = list[i];
      if (!m) { d.style.display = 'none'; return; }
      _p.copy(m.position).project(camera);
      let x = (_p.x * 0.5 + 0.5) * W, y = (-_p.y * 0.5 + 0.5) * H;
      if (_p.z > 1) { x = W - x; y = H - 40; }
      x = Math.min(W - 30, Math.max(30, x));
      y = Math.min(H - 30, Math.max(30, y));
      d.style.display = 'block';
      d.style.left = `${x}px`;
      d.style.top = `${y}px`;
      d.className = `sm ${m.type || 'obj'}`;
      const dist = m.dist != null ? ` ${Math.round(m.dist)}m` : '';
      const txt = (m.label || '') + dist;
      if (d._t !== txt) { d.lastChild.textContent = txt; d._t = txt; }
    });
  }

  // ---------------- cinematic ----------------
  letterbox(on) {
    this.cine.classList.toggle('lb', on);
    this.skip.classList.toggle('on', on);
  }
  setFade(v, color = '#000') {
    this._fade = v;
    this.fadeEl.style.opacity = v;
    this.fadeEl.style.background = color;
  }
  titleCard(kicker, title, where) {
    this.card.querySelector('.k').textContent = kicker || '';
    this.card.querySelector('.t').textContent = title || '';
    this.card.querySelector('.w').textContent = where || '';
    this.card.classList.add('show');
  }
  hideCard() { this.card.classList.remove('show'); }

  subtitle(who, color, text) {
    if (!text) { this.sub.innerHTML = ''; return; }
    this.sub.innerHTML = `<span class="line">${who ? `<span class="who" style="color:${color}">${who}</span>` : ''}${text}</span>`;
  }

  // ---------------- minigame overlay ----------------
  gameOpen(html, style = '') {
    this.game.innerHTML = `<div class="panel2 ${style}">${html}</div>`;
    this.game.classList.add('active');
    return this.game.firstChild;
  }
  gameClose() {
    this.game.classList.remove('active');
    this.game.innerHTML = '';
  }

  // ---------------- screens ----------------
  screen(name) {
    for (const k of ['end', 'fail', 'pause', 'credits']) this[k].classList.toggle('active', k === name);
  }

  hideAll() {
    this.show(false);
    this.letterbox(false);
    this.setFade(0);
    this.hideCard();
    this.subtitle();
    this.gameClose();
    this.screen(null);
    this.prompt();
    this.hideMeters();
    this.visor(false);
    this.hurt(0);
    this.markers(null, []);
  }
}

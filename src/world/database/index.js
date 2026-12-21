// ---------------------------------------------------------------------------
// STARK DATABASE: holographic progress hub. Opens with F2 or from the terminal
// in the Stark Tower lab. Keyboard driven so pointer lock is never dropped:
//   Left/Right tab · Up/Down scroll or move cursor · Enter equip · Esc/F2 close
// ---------------------------------------------------------------------------
import { actSave } from '../activities/save.js';
import { livingSave } from '../events/save.js';
import { COSMETICS } from '../events/perks.js';
import { getType } from '../events/registry.js';
import { ACHIEVEMENTS, ACH_CATS, tierOf, valueOf, totalTiers, doneTiers } from '../activities/achievements.js';
import { COLLECT_CATS, COLLECTIBLES, SECRETS } from '../activities/defs.js';
import { SLOT_LABEL, owns, equip } from '../activities/cosmetics.js';
import { fmtTime } from '../activities/ui.js';
import { POIS, districtOf, DISTRICTS } from '../../city/districts.js';
import { DEFS, VILLAIN_IDS } from '../villains/defs.js';
import { vdb, metVillain, hasLead, threatLevel, baseStage, ARCH, BASES, HERO_IDS, HERO_ROLE, KIND_LABEL, BIG_NAME, bigRow } from '../reputation/vprogress.js';
import { placeName, ago } from '../reputation/news.js';

const TABS = ['ACTIVITIES', 'CHARACTERS', 'ARMORS', 'EXPLORATION', 'ACHIEVEMENTS', 'STATISTICS'];
const CSS = `
#sdb { display: none; position: absolute; inset: 0; z-index: 40; font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); background: radial-gradient(ellipse at center, rgba(4,22,36,.82), rgba(2,8,14,.94)); }
#sdb.on { display: block; animation: sdbIn .28s; }
#sdb .frame { position: absolute; inset: 22px 40px; border: 1px solid var(--hud-dim); background: repeating-linear-gradient(0deg, rgba(111,227,255,.035) 0 1px, transparent 1px 4px), rgba(4,18,28,.55); clip-path: polygon(0 0, calc(100% - 26px) 0, 100% 26px, 100% 100%, 26px 100%, 0 calc(100% - 26px)); display: flex; flex-direction: column; }
#sdb header { display: flex; align-items: baseline; gap: 20px; padding: 12px 22px 0; }
#sdb h1 { margin: 0; font-size: 20px; letter-spacing: .42em; color: var(--gold); font-weight: 700; } #sdb header small { opacity: .6; letter-spacing: .2em; font-size: 11px; margin-left: auto; }
#sdb nav { display: flex; gap: 4px; padding: 10px 22px 0; border-bottom: 1px solid var(--hud-dim); }
#sdb nav span { padding: 6px 14px; font-size: 12px; letter-spacing: .24em; opacity: .6; border: 1px solid transparent; border-bottom: 0; } #sdb nav span.on { opacity: 1; color: var(--gold); border-color: var(--hud-dim); background: rgba(111,227,255,.08); }
#sdb .body { flex: 1; overflow: hidden; padding: 12px 22px; display: flex; gap: 22px; } #sdb .col { flex: 1; overflow: hidden; position: relative; } #sdb .scroll { position: absolute; left: 0; right: 0; top: 0; }
#sdb h3 { margin: 12px 0 5px; font-size: 12px; letter-spacing: .3em; color: var(--gold); border-bottom: 1px solid rgba(255,200,87,.25); padding-bottom: 3px; } #sdb h3:first-child { margin-top: 0; }
#sdb .r { display: flex; gap: 10px; align-items: center; font-size: 13px; letter-spacing: .05em; padding: 3px 4px; border-bottom: 1px solid rgba(111,227,255,.1); } #sdb .r .n { flex: 1; } #sdb .r .v { opacity: .75; font-size: 12px; min-width: 70px; text-align: right; } #sdb .r.cur { background: rgba(255,200,87,.14); outline: 1px solid var(--gold); } #sdb .r.dim { opacity: .45; }
#sdb .bar { height: 4px; background: rgba(111,227,255,.18); flex: 0 0 90px; } #sdb .bar i { display: block; height: 100%; background: var(--hud); } #sdb .bar.g i { background: var(--gold); }
#sdb .med { width: 14px; height: 14px; border-radius: 50%; border: 1px solid var(--hud-dim); flex: 0 0 14px; } #sdb .med.gold { background: #ffd24a; } #sdb .med.silver { background: #d6e2ee; } #sdb .med.bronze { background: #d88a4a; }
#sdb .pips { display: flex; gap: 3px; } #sdb .pips b { width: 9px; height: 9px; border: 1px solid var(--hud-dim); transform: rotate(45deg); } #sdb .pips b.on { background: var(--gold); border-color: var(--gold); }
#sdb .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; width: 100%; } #sdb .tile { padding: 10px 12px; border: 1px solid var(--hud-dim); background: rgba(111,227,255,.05); } #sdb .tile b { display: block; font-size: 24px; color: var(--gold); letter-spacing: .06em; font-variant-numeric: tabular-nums; } #sdb .tile span { font-size: 11px; letter-spacing: .2em; opacity: .75; }
#sdb canvas { border: 1px solid var(--hud-dim); background: rgba(2,10,16,.8); width: 100%; max-width: 440px; aspect-ratio: 1; image-rendering: pixelated; }
#sdb footer { padding: 6px 22px 10px; font-size: 10px; letter-spacing: .22em; opacity: .6; display: flex; justify-content: space-between; }
#sdb .sub { font-size: 11px; opacity: .55; padding: 0 4px 4px 24px; letter-spacing: .06em; } #sdb .dot { width: 10px; height: 10px; display: inline-block; border-radius: 50%; border: 1px solid var(--hud-dim); }
@keyframes sdbIn { from { opacity: 0; transform: scale(1.02); } to { opacity: 1; transform: none; } }
`;
const recName = (x) => {
  const m = /^villain_(\w+?)(?:_sighting)?$/.exec(x), n = /^(\w+)_base_intel$/.exec(x);
  if (m && DEFS[m[1]]) return `${DEFS[m[1]].name} ${x.endsWith('_sighting') ? 'SIGHTING REPORT' : 'DOSSIER'}`;
  if (n && DEFS[n[1]]) return `${DEFS[n[1]].name} BASE INTEL`;
  return x.replace(/[_-]/g, ' ').toUpperCase();
};
const pct = (a, b) => Math.min(100, Math.round((a / Math.max(1, b)) * 100));
const bar = (a, b, g) => `<div class="bar ${g ? 'g' : ''}"><i style="width:${pct(a, b)}%"></i></div>`;
const row = (n, v = '', extra = '', cls = '', data = '') => `<div class="r ${cls}" ${data}>${extra}<span class="n">${n}</span><span class="v">${v}</span></div>`;
const medDot = (m) => `<span class="med ${m || ''}"></span>`;

export class StarkDatabase {
  constructor(deps) {
    this.d = deps;   // { engine, collect, ach, suits, suitUnlocked, living, player, abilityName }
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.id = 'sdb';
    this.el.innerHTML = '<div class="frame"><header><h1>STARK DATABASE</h1><small></small></header><nav></nav><div class="body"></div><footer><span>◂ ▸ SECTION · ▲ ▼ SCROLL / SELECT · ENTER EQUIP</span><span>F2 / ESC CLOSE</span></footer></div>';
    (document.getElementById('hud') || document.body).appendChild(this.el);
    this.nav = this.el.querySelector('nav'); this.bodyEl = this.el.querySelector('.body');
    this.open = false; this.tab = 0; this.scroll = 0; this.cur = 0; this._rows = [];
  }
  toggle(on = !this.open) {
    this.open = on; this.el.classList.toggle('on', on);
    if (on) { this.scroll = 0; this.render(); this.d.onOpen?.(); } else this.d.onClose?.();
  }
  key(code) {
    if (!this.open) return false;
    if (code === 'Escape' || code === 'F2') { this.toggle(false); return true; }
    if (code === 'ArrowRight' || code === 'KeyD') { this.tab = (this.tab + 1) % TABS.length; this.scroll = 0; this.cur = 0; this.render(); }
    else if (code === 'ArrowLeft' || code === 'KeyA') { this.tab = (this.tab + TABS.length - 1) % TABS.length; this.scroll = 0; this.cur = 0; this.render(); }
    else if (code === 'ArrowDown' || code === 'KeyS') this._move(1);
    else if (code === 'ArrowUp' || code === 'KeyW') this._move(-1);
    else if (code === 'Enter' || code === 'KeyE') this._enter();
    return true;
  }
  setTab(i) { this.tab = i; this.scroll = 0; this.cur = 0; if (this.open) this.render(); }
  _move(d) {
    if (this.tab === 2 && this._cos?.length) { this.cur = (this.cur + d + this._cos.length) % this._cos.length; this.render(); return; }
    this.scroll = Math.max(0, this.scroll + d * 70); this._applyScroll();
  }
  _applyScroll() { const s = this.bodyEl.querySelector('.scroll'); if (s) s.style.transform = `translateY(${-this.scroll}px)`; }
  _enter() { if (this.tab === 2 && this._cos?.[this.cur]) { equip(this._cos[this.cur], this.d.player); this.render(); } }

  render() {
    this.nav.innerHTML = TABS.map((t, i) => `<span class="${i === this.tab ? 'on' : ''}">${t}</span>`).join('');
    this.el.querySelector('small').textContent = `PROGRESS ${doneTiers()}/${totalTiers()} ACHIEVEMENTS · ${Object.keys(actSave.data.collected).length}/${COLLECTIBLES.length} COLLECTED`;
    this.bodyEl.innerHTML = [this._activities, this._characters, this._armors, this._exploration, this._achievements, this._stats][this.tab].call(this);
    if (this.tab === 3) this._drawMap();
    this._applyScroll();
    const cur = this.bodyEl.querySelector('.r.cur'); if (cur) { const sc = this.bodyEl.querySelector('.scroll'); const top = cur.offsetTop; if (top - this.scroll > 300 || top < this.scroll) { this.scroll = Math.max(0, top - 120); this._applyScroll(); } }
  }

  // ------------------------------------------------------------ sections
  _activities() {
    const E = this.d.engine, L = livingSave.data, R = actSave.data.records;
    const G = { race: 'AERIAL RACES', gymkhana: 'MANEUVER GYMKHANAS', arena: 'COMBAT ARENAS', test: 'STARK TECH TESTS' };
    let left = '';
    for (const g of Object.keys(G)) {
      left += `<h3>${G[g]}</h3>`;
      for (const d of E.defs.filter((x) => x.group === g)) {
        const r = R[d.id], lower = d.kind !== 'arena';
        left += row(d.name + ` <small style="opacity:.55">${'★'.repeat(d.diff)}</small>`, r ? (lower ? fmtTime(r.best) : r.best + ' pts') : 'NOT ATTEMPTED', medDot(r?.medal), r ? '' : 'dim');
      }
    }
    const hist = [];
    for (const d of E.defs) for (const h of R[d.id]?.hist?.slice(0, 2) || []) hist.push({ d, h });
    hist.sort((a, b) => b.h.at - a.h.at);
    let right = '<h3>CITY EVENTS</h3>';
    const done = Object.entries(L.completed);
    right += row('Events completed', done.reduce((a, [, n]) => a + n, 0)) + row('Events failed', Object.values(L.failed).reduce((a, b) => a + b, 0));
    for (const [t, n] of done.slice(0, 8)) right += row(getType(t)?.name || t.toUpperCase(), n);
    const live = this.d.living?.events?.filter((e) => e.discovered) || [];
    right += '<h3>PENDING LEADS</h3>' + (live.length ? live.slice(0, 6).map((e) => row(e.name, Math.round(e.dist || 0) + ' m')).join('') : row('No active leads', ''));
    right += '<h3>RECENT RUNS</h3>' + (hist.slice(0, 7).map(({ d, h }) => row(d.name, d.kind === 'arena' ? h.v + ' pts' : fmtTime(h.v), medDot(h.m))).join('') || row('No runs yet', ''));
    return `<div class="col"><div class="scroll">${left}</div></div><div class="col"><div class="scroll">${right}</div></div>`;
  }
  _dossiers() {
    const V = vdb(), sub = (...f) => `<div class="sub">${f.filter(Boolean).map((x) => `<span>${x}</span>`).join('<span> · </span>')}</div>`;
    let out = '<h3>NAMED ANTAGONISTS</h3>';
    for (const id of VILLAIN_IDS) {
      const D = DEFS[id], v = V.vil[id] || {};
      if (metVillain(id)) {
        out += row(`${D.name} <small style="opacity:.6">${D.title}</small>`, `LEVEL ${Math.max(1, threatLevel(id))}`, `<i class="dot" style="background:${D.color}"></i>`);
        out += sub(ARCH[id], `ENCOUNTERS: ${v.enc || 0}`, `DEFEATS: ${v.def || 0}`, `ESCAPES: ${v.esc || 0}`, v.region ? `LAST SEEN: ${placeName(v.region)}` : '');
      } else if (hasLead(id)) {
        out += row(`??? <small style="opacity:.6">${D.title}</small>`, 'INTEL ONLY', '<i class="dot" style="background:#555"></i>', 'dim') + sub(ARCH[id], 'NO CONTACT YET');
      } else out += row('???', 'UNKNOWN', '<i class="dot" style="background:#333"></i>', 'dim');
    }
    return out;
  }
  _bases() {
    let out = '<h3>VILLAIN BASES</h3>';
    for (const id of VILLAIN_IDS) {
      const st = baseStage(id), b = vdb().bases[id] || {}, known = st === 'base' || st === 'done' || b.found;
      if (!metVillain(id)) { out += row('???', 'UNKNOWN', '', 'dim'); continue; }
      const label = st === 'done' ? 'DEACTIVATED' : st === 'base' ? 'LOCATED' : st === 'trace' ? 'TRAIL OPEN' : b.abandoned ? 'ABANDONED · REBUILDING' : 'NO TRACE YET';
      out += row(known ? BASES[id] : '??? ' + DEFS[id].name + ' HIDEOUT', label, '', st === 'dormant' && !b.abandoned ? 'dim' : '');
      if (b.region) out += `<div class="sub"><span>LAST OPERATION: ${placeName(b.region)}</span>${b.raids ? `<span> · </span><span>${b.raids} RAIDS</span>` : ''}</div>`;
    }
    return out;
  }
  _heroes() {
    const H = vdb().heroes, ids = [...HERO_IDS, ...Object.keys(H).filter((k) => !HERO_IDS.includes(k))];
    let out = '<h3>HEROES AND ALLIES</h3>' + ['J.A.R.V.I.S.', 'Colonel Rhodes', 'The Hulk'].map((n) => row(n, 'ALLY')).join('');
    out += '<h3>INDEPENDENT HEROES</h3>';
    for (const id of ids) {
      const h = H[id];
      if (!h) { out += row('???', 'NOT MET', '', 'dim'); continue; }
      out += row(`${h.name} <small style="opacity:.6">${HERO_ROLE[id] || ''}</small>`, 'MET');
      out += `<div class="sub"><span>${KIND_LABEL[h.kind] || KIND_LABEL.patrol}</span><span> · </span><span>${h.region ? placeName(h.region) : 'THE CITY'}</span><span> · </span><span>${ago(h.at)}</span>${h.n > 1 ? `<span> · </span><span>${h.n} MEETINGS</span>` : ''}</div>`;
    }
    return out;
  }
  _characters() {
    const L = livingSave.data, mine = new Set(VILLAIN_IDS);
    const old = L.villains.filter((v) => !mine.has(v));
    let a = this._dossiers();
    a += '<h3>OTHER ANTAGONISTS ENCOUNTERED</h3>' + (old.length ? old.map((v) => row(String(v).replace(/[_-]/g, ' ').toUpperCase(), 'ON FILE')).join('') : row('No antagonists on file', ''));
    a += '<h3>CONFRONTATION HISTORY</h3>' + (L.history.slice(-9).reverse().map((h) => row(h.name, `${String(h.outcome).split(':')[0].toUpperCase()}${h.rank ? ' · ' + h.rank : ''}`)).join('') || row('No history', ''));
    a += '<h3>MAJOR EVENTS</h3>' + Object.keys(BIG_NAME).map((id) => { const r = bigRow(id), n = r.won + r.partial + r.lost; return n ? row(BIG_NAME[id], `${r.won} WON · ${r.partial} PARTIAL · ${r.lost} LOST`) : row('???', 'NOT FACED', '', 'dim'); }).join('');
    let b = this._bases();
    b += '<h3>RECOVERED BASES</h3>' + SECRETS.map((s) => (actSave.data.secrets[s.id] ? row(s.name, 'DISCOVERED') : row('???', 'UNKNOWN', '', 'dim'))).join('');
    b += '<h3>DATABASE RECORDS</h3>' + (L.rewards.database.map((x) => row(recName(x), 'ARCHIVED')).join('') || row('No special records', ''));
    b += this._heroes();
    return `<div class="col"><div class="scroll">${a}</div></div><div class="col"><div class="scroll">${b}</div></div>`;
  }
  _armors() {
    const U = actSave.data.seen.armorUse, L = livingSave.data;
    let a = '<h3>ARMORY</h3>';
    for (const s of this.d.suits) {
      const un = this.d.suitUnlocked(s.id);
      a += row(`${s.name}${s.id === this.d.player.def.id ? ' <small style="color:var(--gold)">· WORN</small>' : ''}`, un ? `${Math.round((U[s.id] || 0) / 60)} min · ${this.d.abilityName?.(s) || ''}` : 'LOCKED', '', un ? '' : 'dim');
    }
    a += '<h3>COMPONENTS</h3>' + row('Components', L.rewards.components) + row('R&D credits earned', L.rewards.credits) + row('Blueprints', L.rewards.blueprints.length ? L.rewards.blueprints.map((x) => x.replace(/_/g, ' ')).join(', ') : 'none');
    this._cos = []; let c = '<h3>COSMETICS · ENTER TO EQUIP</h3>';
    for (const slot of Object.keys(SLOT_LABEL)) {
      c += `<h3 style="font-size:10px;opacity:.8">${SLOT_LABEL[slot]}</h3>`;
      for (const [id, cos] of Object.entries(COSMETICS)) {
        if (cos.slot !== slot) continue;
        const has = owns(id), on = L.equipped[slot] === id;
        const i = has ? this._cos.push(id) - 1 : -1;
        c += row(has ? cos.label : '??? LOCKED', on ? 'EQUIPPED' : has ? '' : '', `<i style="width:12px;height:12px;background:${has ? '#' + cos.color.toString(16).padStart(6, '0') : '#333'};display:inline-block;border:1px solid var(--hud-dim)"></i>`, `${i === this.cur ? 'cur' : ''} ${has ? '' : 'dim'}`);
      }
    }
    return `<div class="col"><div class="scroll">${a}</div></div><div class="col"><div class="scroll">${c}</div></div>`;
  }
  _exploration() {
    const S = actSave.data, seen = S.seen;
    let a = `<h3>MAP · ${seen.districts.length}/${Object.keys(DISTRICTS).length} DISTRICTS</h3><canvas id="sdbMap" width="440" height="440"></canvas>`;
    let b = '<h3>REGIONS VISITED</h3>' + Object.entries(DISTRICTS).map(([k, v]) => row(v.label, seen.districts.includes(k) ? 'VISITED' : 'UNEXPLORED', '', seen.districts.includes(k) ? '' : 'dim')).join('');
    b += `<h3>POINTS OF INTEREST ${seen.pois.length}/${POIS.length}</h3>${row('Discovered', '', bar(seen.pois.length, POIS.length, true))}`;
    b += `<h3>COLLECTIBLES ${Object.keys(S.collected).length}/${COLLECTIBLES.length}</h3>`;
    for (const [k, c] of Object.entries(COLLECT_CATS)) { const tot = COLLECTIBLES.filter((x) => x[1] === k).length, got = COLLECTIBLES.filter((x) => x[1] === k && S.collected[x[0]]).length; b += row(c.label, `${got}/${tot}`, bar(got, tot)); }
    b += '<h3>SECRETS</h3>' + SECRETS.map((s) => row(S.secrets[s.id] ? s.name : '???', S.secrets[s.id] ? 'FOUND' : S.unlocked[s.id] ? 'LEAD DECODED' : 'UNKNOWN', '', S.secrets[s.id] ? '' : 'dim')).join('');
    b += `<h3>RIVER & PARKS</h3>${row('River stretches flown', seen.river.length + '/10', bar(seen.river.length, 10))}${row('Great parks', seen.parks.length + '/3', bar(seen.parks.length, 3))}`;
    return `<div class="col" style="flex:0 0 450px">${a}</div><div class="col"><div class="scroll">${b}</div></div>`;
  }
  _drawMap() {
    const cv = this.bodyEl.querySelector('#sdbMap'); if (!cv) return;
    const g = cv.getContext('2d'), W = cv.width, X0 = -1750, X1 = 1750, Z0 = -1950, Z1 = 2000;
    const sx = (x) => ((x - X0) / (X1 - X0)) * W, sz = (z) => ((z - Z0) / (Z1 - Z0)) * W;
    g.clearRect(0, 0, W, W);
    const seen = actSave.data.seen, col = { financial: '#4fc7e8', commercial: '#ffc857', residential: '#9d7bff', suburb: '#5dffa8', industrial: '#ff9d3c', tech: '#6fe3ff', leisure: '#7fe08a' };
    for (let x = X0; x < X1; x += 70) for (let z = Z0; z < Z1; z += 70) {
      const d = districtOf(x + 35, z + 35); g.globalAlpha = seen.districts.includes(d) ? 0.32 : 0.06; g.fillStyle = col[d] || '#456'; g.fillRect(sx(x), sz(z), 70 * W / (X1 - X0) + 1, 70 * W / (Z1 - Z0) + 1);
    }
    g.globalAlpha = 1; g.strokeStyle = 'rgba(111,227,255,.5)'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, sz(-1337)); g.lineTo(W, sz(-1337)); g.stroke();
    for (const p of POIS) { const k = p.name + '@' + p.at[0], on = seen.pois.includes(k); g.fillStyle = on ? '#ffc857' : 'rgba(111,227,255,.25)'; g.fillRect(sx(p.at[0]) - 2, sz(p.at[1]) - 2, 4, 4); }
    g.fillStyle = '#e8f4ff'; for (const c of COLLECTIBLES) if (actSave.data.collected[c[0]] && c[5] !== undefined && c[3] !== 'bridge' && c[3] !== 'secret') { g.beginPath(); g.arc(sx(c[4]), sz(c[5]), 2.5, 0, 6.3); g.fill(); }
    for (const s of this.d.collect.secrets) if (actSave.data.secrets[s.id]) { g.strokeStyle = '#c79bff'; g.strokeRect(sx(s.x) - 4, sz(s.z) - 4, 8, 8); }
    for (const d of this.d.engine.defs) { g.fillStyle = actSave.data.records[d.id]?.medal ? '#5dffa8' : 'rgba(255,200,87,.7)'; g.beginPath(); g.moveTo(sx(d.start.x), sz(d.start.z) - 4); g.lineTo(sx(d.start.x) + 3, sz(d.start.z) + 3); g.lineTo(sx(d.start.x) - 3, sz(d.start.z) + 3); g.fill(); }
    const p = this.d.player.position; g.fillStyle = '#fff'; g.beginPath(); g.arc(sx(p.x), sz(p.z), 4, 0, 6.3); g.fill(); g.strokeStyle = '#6fe3ff'; g.beginPath(); g.arc(sx(p.x), sz(p.z), 8, 0, 6.3); g.stroke();
  }
  _achievements() {
    let a = '', b = '';
    const cats = Object.keys(ACH_CATS);
    cats.forEach((c, ci) => {
      let h = `<h3>${ACH_CATS[c]}</h3>`;
      for (const x of ACHIEVEMENTS.filter((q) => q.cat === c)) {
        const t = tierOf(x), done = t >= x.tiers, v = valueOf(x), goal = x.goals[Math.min(t, x.tiers - 1)];
        const hide = x.secret && !done;
        const pips = `<div class="pips">${Array.from({ length: x.tiers }, (_, i) => `<b class="${i < t ? 'on' : ''}"></b>`).join('')}</div>`;
        h += row(hide ? '??? SECRET' : x.name, hide ? '' : done ? 'COMPLETE' : `${Math.min(v, goal)}/${goal}`, pips + (hide ? '' : bar(Math.min(v, goal), goal, done)), hide ? 'dim' : '') + (hide ? '' : `<div style="font-size:11px;opacity:.55;padding:0 4px 3px">${x.desc.replace('{0}', goal)}</div>`);
      }
      if (ci % 2 === 0) a += h; else b += h;
    });
    return `<div class="col"><div class="scroll">${a}</div></div><div class="col"><div class="scroll">${b}</div></div>`;
  }
  _stats() {
    const S = actSave.data.stats, L = livingSave.data, hm = (s) => `${Math.floor(s / 3600)}h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}m`;
    const T = (v, l) => `<div class="tile"><b>${v}</b><span>${l}</span></div>`;
    const R = actSave.data.records, best = this.d.engine.defs.filter((d) => R[d.id]?.medal === 'gold').length;
    return `<div class="col"><div class="grid">${[
      T((S.dist / 1000).toFixed(1) + ' km', 'DISTANCE FLOWN'), T(hm(S.flightT), 'TIME IN FLIGHT'), T(hm(S.playT), 'TIME PLAYED'),
      T(S.kills, 'ENEMIES DEFEATED'), T(S.drones, 'DRONES DOWNED'), T(S.civ, 'CIVILIANS SAVED'),
      T(S.vehicles, 'VEHICLES INTERCEPTED'), T(S.events, 'EVENTS COMPLETED'), T(this.d.missionsDone?.() ?? 0, 'STORY MISSIONS'),
      T(Math.round(S.maxSpeed) + ' m/s', 'TOP SPEED'), T(S.combo, 'BEST COMBO'), T(Math.round(S.noLand) + ' s', 'LONGEST FLIGHT'),
      T(best, 'GOLD MEDALS'), T(Object.keys(R).length, 'ACTIVITIES TRIED'), T(Object.values(L.completed).reduce((a, b) => a + b, 0), 'CITY EVENT TYPES CLEARED'),
    ].join('')}</div></div>`;
  }
}

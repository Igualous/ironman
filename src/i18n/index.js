// ---------------------------------------------------------------------------
// i18n. English is the source text; Portuguese is a dictionary keyed by the
// exact English string. t(en) returns the translation (or the English text).
// Entries may use {0} {1}... placeholders to match strings with numbers/names.
//
// The DOM is translated centrally: while the language is Portuguese a
// MutationObserver rewrites text nodes / placeholders / titles that match the
// dictionary (the original is remembered, so switching back restores it).
// Game code never has to call t() for text that ends up in the DOM; canvas and
// speech text go through t() explicitly.
// ---------------------------------------------------------------------------
import { PT } from './pt.js';
import { PT_STORY } from './pt_story.js';
import { PT_WORLD } from './pt_world.js';
import m12 from './pt_m12.js';
import m34 from './pt_m34.js';
import m56 from './pt_m56.js';
import m78 from './pt_m78.js';
import c2a from './pt_c2a.js';
import c2b from './pt_c2b.js';
import c2c from './pt_c2c.js';
import camp from './pt_camp.js';
import extra from './pt_extra.js';
import c3 from './pt_c3.js';
import acts from './pt_activities.js';
import crimes from './pt_crimes.js';
import gangops from './pt_gangops.js';
import villains from './pt_villains.js';
import heroes from './pt_heroes.js';
import progress from './pt_progress.js';
import bigevents from './pt_bigevents.js';
import jarvis from './pt_jarvis.js';
import wanted from './pt_wanted.js';
import wantedGround from './pt_wanted_ground.js';
import wantedAir from './pt_wanted_air.js';
import wantedHeroes from './pt_wanted_heroes.js';
import interiors from './pt_interiors.js';

const KEY = 'ironman.lang';
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const exact = new Map();
const patterns = [];
const esc = (s) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
function addDict(d) {
  for (const k in d) {
    const key = norm(k);
    if (/\{\d+\}/.test(key)) {
      const re = new RegExp('^' + esc(key).replace(/\\?\{(\d+)\}/g, '(.+?)') + '$');
      patterns.push({ re, to: d[k] });
    } else exact.set(key, d[k]);
  }
}
for (const d of [PT, PT_STORY, PT_WORLD, camp, m12, m34, m56, m78, c2a, c2b, c2c, extra, c3, crimes, gangops, villains, heroes, progress, bigevents, acts, jarvis, wanted, wantedGround, wantedAir, wantedHeroes, interiors]) addDict(d);

// dev aid: in pt mode, untranslated text seen in the DOM is collected in window.__i18nMiss
const MISS = typeof window !== 'undefined' ? (window.__i18nMiss = new Set()) : null;
let lang = 'en';
try { lang = localStorage.getItem(KEY) === 'pt' ? 'pt' : 'en'; } catch { /* ignore */ }
const listeners = [];
const cache = new Map();

export function t(s) {
  if (lang === 'en' || typeof s !== 'string' || !s) return s;
  const key = norm(s);
  let r = exact.get(key);
  if (r !== undefined) return r;
  if (cache.has(key)) return cache.get(key);
  r = s;
  // marker labels carry a live distance: "STARK TOWER 536m"
  const dm = /^(.+?) (\d+(?:\.\d+)? ?(?:m|km))$/.exec(key);
  if (dm && !/^\d/.test(dm[1])) { r = t(dm[1]) + ' ' + dm[2]; cache.set(key, r); return r; }
  for (const p of patterns) {
    const m = p.re.exec(key);
    if (m) {
      // placeholders may hold translatable words themselves (item names)
      r = p.to.replace(/\{(\d+)\}/g, (_, i) => t(m[+i + 1]));
      break;
    }
  }
  if (cache.size > 4000) cache.clear();
  cache.set(key, r);
  return r;
}

export const getLang = () => lang;
export function setLang(l) {
  l = l === 'pt' ? 'pt' : 'en';
  if (l === lang) return;
  lang = l;
  cache.clear();
  try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  document.documentElement.lang = l === 'pt' ? 'pt-BR' : 'en';
  syncDom();
  for (const fn of listeners) fn(l);
}
export const onLang = (fn) => listeners.push(fn);

// ---- DOM translation ----
const orig = new WeakMap();   // text node / element -> { en, shown }
let observer = null;

function xText(node) {
  const v = node.nodeValue;
  if (!v || !v.trim()) return;
  const o = orig.get(node);
  if (o && o.shown === v) return;           // our own write
  const lead = v.match(/^\s*/)[0], trail = v.match(/\s*$/)[0];
  const tr = t(v);
  if (tr === v) { if (o) orig.delete(node); if (MISS && /[A-Za-z]{3,}/.test(v)) MISS.add(norm(v)); return; }
  const shown = lead + tr + trail;
  orig.set(node, { en: v, shown });
  node.nodeValue = shown;
}
const ATTRS = ['placeholder', 'title', 'aria-label'];
function xAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (!v) continue;
    const k = el, rec = orig.get(k) || {};
    if (rec[a] && rec[a].shown === v) continue;
    const tr = t(v);
    if (tr === v) continue;
    rec[a] = { en: v, shown: tr };
    orig.set(k, rec);
    el.setAttribute(a, tr);
  }
}
function walk(root) {
  if (root.nodeType === 3) { xText(root); return; }
  if (root.nodeType !== 1) return;
  const tag = root.tagName;
  if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'CANVAS') return;
  xAttrs(root);
  for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
}
function restore(root) {
  if (root.nodeType === 3) {
    const o = orig.get(root);
    if (o) { root.nodeValue = root.nodeValue === o.shown ? o.en : root.nodeValue; orig.delete(root); }
    return;
  }
  if (root.nodeType !== 1) return;
  const rec = orig.get(root);
  if (rec) { for (const a of ATTRS) if (rec[a] && root.getAttribute(a) === rec[a].shown) root.setAttribute(a, rec[a].en); orig.delete(root); }
  for (let c = root.firstChild; c; c = c.nextSibling) restore(c);
}
function syncDom() {
  if (lang === 'pt') {
    walk(document.body);
    if (!observer) {
      observer = new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === 'characterData') xText(m.target);
          else if (m.type === 'attributes') xAttrs(m.target);
          else for (const n of m.addedNodes) walk(n);
        }
      });
    }
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  } else {
    observer?.disconnect();
    restore(document.body);
  }
}
if (typeof document !== 'undefined') {
  const boot = () => { document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en'; if (lang === 'pt') syncDom(); };
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
}

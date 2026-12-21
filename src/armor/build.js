import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { releaseAfterUpload } from '../gpuFree.js';
import {
  profileSurface, wrapper, profileMesh, roundedPoly, mirrorX, plate, clipY,
  superEllipsoid, lathe, badge, regularPoly, shell, GEO,
} from './geom.js';
import { armorTextures, hexGlowTexture } from './textures.js';
import { buildHelmet } from './helmet.js';

// ---------------------------------------------------------------------------
// Procedural Iron Man armor.
//
// Anatomy (meters, feet at y=0, facing -Z, ~1.9 m tall before suit scale):
//   pelvis 0.98 · waist 1.06 · chest 1.36 · shoulders 1.50 · neck 1.62
//   helmet center 1.72 · hips 0.91 · knees 0.49 · ankles 0.09
//
// Every visible panel is a curved, beveled plate wrapped onto an elliptic
// body surface over a ribbed undersuit, so the suit reads as layered armor
// with real panel gaps, not a stack of primitives.
// ---------------------------------------------------------------------------

const DEFAULT_SCHEME = {
  helmet: 'paint', faceplate: 'accent', cheek: 'paint', ear: 'trim',
  chest: 'paint', sternum: 'paint', collar: 'paint', abs: 'accent', obliques: 'paint',
  chestSide: 'paint', back: 'paint', backFlap: 'paint', spine: 'paint',
  pelvis: 'paint', codpiece: 'accent', belt: 'paint',
  pauldron: 'paint', pauldronTrim: 'accent', upperArm: 'accent', elbow: 'paint',
  forearm: 'paint', cuff: 'accent', handBack: 'paint', finger: 'paint',
  thigh: 'paint', thighSide: 'accent', knee: 'paint', shin: 'paint', calf: 'paint',
  boot: 'paint', toe: 'accent', reactorHousing: 'trim',
};

function resolveStyle(def) {
  const s = def.style || {};
  return {
    reactor: s.reactor || 'round',
    bulk: { torso: 1, arm: 1, leg: 1, shoulder: 1, hand: 1, ...(s.bulk || {}) },
    absBands: s.absBands ?? 3,
    chestSplit: s.chestSplit ?? 1,
    splitAbs: !!s.splitAbs,
    // athletic proportions (builder-wide, every suit): broader shoulders and
    // chest, narrower waist, slightly longer legs
    prop: { shoulder: 1.1, chest: 1.05, waist: 0.9, leg: 1.05, ...(s.prop || {}) },
    gap: s.gap ?? 0.0035,
    bevel: s.bevel ?? 0.0026,
    depth: s.depth ?? 0.0065,
    round: s.round ?? 1,
    scheme: { ...DEFAULT_SCHEME, ...(s.scheme || {}) },
    paint: tameGlare({ metalness: 0.55, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.08, ...(s.paint || {}) }),
    accent: tameGlare({ metalness: 1, roughness: 0.34, ...(s.accent || {}) }),
    trimColor: s.trimColor ?? 0x9aa1aa,
    darkColor: s.darkColor ?? 0x1b1e23,
    micro: s.micro || 'flake',
    helmet: s.helmet || null,
    extras: new Set(s.extras || []),
    // original per-Mark geometry choices (helmet, shoulders, forearms, boots)
    design: { eyes: 'blade', mouth: 'slots', crest: 'none', pauldron: 'dome', forearm: 'plain', boot: 'standard', ...(s.design || {}) },
  };
}

// sun glints on near-mirror plates (sharp clear coat over smooth metal) blow
// out the bloom, worse on higher presets where clear coat and MSAA are on:
// every finish keeps a satin floor (user: no strong glare on the armor)
const GLARE = { rough: 0.45, ccMax: 0.25, ccRough: 0.4 };
function tameGlare(f) {
  f.roughness = Math.max(GLARE.rough, f.roughness ?? GLARE.rough);
  if (f.clearcoat != null) f.clearcoat = Math.min(GLARE.ccMax, f.clearcoat);
  if (f.clearcoatRoughness != null) f.clearcoatRoughness = Math.max(GLARE.ccRough, f.clearcoatRoughness);
  return f;
}

// ---------------------------------------------------------------------------
// Materials + suit-up "assembly" dissolve shader
// ---------------------------------------------------------------------------
// clear coat is a second specular lobe on every painted plate: the lighter
// quality presets turn it off on every suit (built or yet to be built)
const _coated = [];
let _clearcoatOn = true;
export function setArmorClearcoat(on) {
  if (on === _clearcoatOn) return;
  _clearcoatOn = on;
  for (const m of _coated) { m.clearcoat = on ? m.userData.cc : 0; m.needsUpdate = true; }
}

// Rigid skinning (see skinSuit): every vertex follows exactly one bone, so
// the stock 4-bone blend (16 bone-texture fetches per vertex) is cut to one.
const RIGID_SKIN = [
  ['#include <skinbase_vertex>', `#ifdef USE_SKINNING
    mat4 boneMatX = getBoneMatrix( skinIndex.x );
  #endif`],
  ['#include <skinnormal_vertex>', `#ifdef USE_SKINNING
    mat4 skinMatrix = bindMatrixInverse * boneMatX * bindMatrix;
    objectNormal = vec4( skinMatrix * vec4( objectNormal, 0.0 ) ).xyz;
    #ifdef USE_TANGENT
      objectTangent = vec4( skinMatrix * vec4( objectTangent, 0.0 ) ).xyz;
    #endif
  #endif`],
  ['#include <skinning_vertex>', `#ifdef USE_SKINNING
    transformed = ( bindMatrixInverse * ( boneMatX * ( bindMatrix * vec4( transformed, 1.0 ) ) ) ).xyz;
  #endif`],
];
const rigidSkin = (src) => RIGID_SKIN.reduce((v, [a, b]) => v.replace(a, b), src);
// shadow-pass material for the skinned suits (same single-bone skinning)
let _rigidDepth = null;
function rigidDepthMaterial() {
  if (_rigidDepth) return _rigidDepth;
  _rigidDepth = new THREE.MeshDepthMaterial();
  _rigidDepth.onBeforeCompile = (sh) => { sh.vertexShader = rigidSkin(sh.vertexShader); };
  _rigidDepth.customProgramCacheKey = () => 'armor-rigid-depth';
  return _rigidDepth;
}

function makeMaterials(def, st) {
  const T = armorTextures();
  const microMap = st.micro === 'hex' ? T.hex : st.micro === 'brushed' ? T.brushed : T.panel;
  const assemble = {
    uAsm: { value: 1 },
    uAsmCenter: { value: new THREE.Vector3() },
    uAsmRadius: { value: 1.5 * def.stats.scale },
    uAsmGlow: { value: new THREE.Color(def.glow).multiplyScalar(6) },
  };
  const hook = (m) => {
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, assemble);
      shader.vertexShader = rigidSkin(shader.vertexShader)
        .replace('#include <common>', '#include <common>\nvarying vec3 vAsmWorld;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          {
            vec4 aw = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
              aw = instanceMatrix * aw;
            #endif
            vAsmWorld = (modelMatrix * aw).xyz;
          }`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vAsmWorld;
          uniform float uAsm; uniform vec3 uAsmCenter; uniform float uAsmRadius; uniform vec3 uAsmGlow;`)
        .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
          float asmFront = uAsm * uAsmRadius;
          float asmD = distance(vAsmWorld, uAsmCenter);
          if (uAsm < 0.999 && asmD > asmFront) discard;`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          if (uAsm < 0.999) totalEmissiveRadiance += uAsmGlow * smoothstep(asmFront - 0.07, asmFront, asmD);`);
    };
    m.customProgramCacheKey = () => 'armor-asm-rigid';
    return m;
  };

  const paint = hook(new THREE.MeshPhysicalMaterial({
    color: def.primary,
    metalness: st.paint.metalness, roughness: st.paint.roughness,
    clearcoat: st.paint.clearcoat, clearcoatRoughness: st.paint.clearcoatRoughness,
    normalMap: microMap, normalScale: new THREE.Vector2(0.4, 0.4), metalnessMap: T.finish,
    envMapIntensity: 0.65,
  }));
  const accent = hook(new THREE.MeshPhysicalMaterial({
    color: def.secondary,
    metalness: st.accent.metalness, roughness: st.accent.roughness,
    clearcoat: GLARE.ccMax, clearcoatRoughness: GLARE.ccRough,
    normalMap: microMap, normalScale: new THREE.Vector2(0.38, 0.38), metalnessMap: T.finish,
    envMapIntensity: 0.55,
  }));
  const trim = hook(new THREE.MeshStandardMaterial({
    color: st.trimColor, metalness: 1, roughness: 0.5, side: THREE.DoubleSide,
    normalMap: T.brushed, normalScale: new THREE.Vector2(0.4, 0.4),
  }));
  const dark = hook(new THREE.MeshStandardMaterial({
    color: st.darkColor, metalness: 0.75, roughness: 0.48,
    normalMap: T.rib, normalScale: new THREE.Vector2(0.45, 0.45),
  }));
  const glow = hook(new THREE.MeshStandardMaterial({
    color: def.glow, emissive: def.glow, emissiveIntensity: 1.9, roughness: 0.4, metalness: 0, side: THREE.DoubleSide,
  }));
  const glowSoft = hook(new THREE.MeshStandardMaterial({
    color: 0xdff6ff, emissive: def.glow, emissiveIntensity: 1.0, roughness: 0.3, metalness: 0.2, side: THREE.DoubleSide,
  }));
  if (st.extras.has('nano')) {
    paint.emissiveMap = hexGlowTexture();
    paint.emissive = new THREE.Color(def.glow).multiplyScalar(0.25);
    paint.emissiveIntensity = 1;
  }
  // per-plate finish variation: each painted plate draws one of three
  // slightly different paint batches (tint, roughness, scratch density)
  const scratch = scratchMap();
  for (const m of [paint, accent]) { m.roughnessMap = scratch; }
  const variant = (base, tint, dr) => {
    const v = hook(base.clone());
    v.color.multiplyScalar(tint);
    v.roughness = Math.max(GLARE.rough, base.roughness + dr);
    v.clearcoatRoughness = Math.max(GLARE.ccRough, (base.clearcoatRoughness ?? 0.1) + dr * 0.5);
    return v;
  };
  const paintV = [paint, variant(paint, 0.955, 0.05), variant(paint, 1.03, -0.04)];
  const accentV = [accent, variant(accent, 0.96, 0.06), variant(accent, 1.025, -0.05)];
  for (const m of [...paintV, ...accentV]) {
    m.userData.cc = m.clearcoat;
    if (!_clearcoatOn) m.clearcoat = 0;
    _coated.push(m);
  }
  // helmet palette: optional per-armour shell / face / brow-flap colours
  // (style.helmet) and the near-white core of the eye slits
  const eyeCore = hook(new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: new THREE.Color(def.glow).lerp(new THREE.Color(0xffffff), 0.85), emissiveIntensity: 1.8,
    roughness: 0.3, metalness: 0, side: THREE.DoubleSide,
  }));
  const eyeRim = hook(new THREE.MeshStandardMaterial({
    color: def.glow, emissive: def.glow, emissiveIntensity: 1.15, roughness: 0.4, metalness: 0, side: THREE.DoubleSide,
  }));
  const hp = st.helmet || {};
  const hMat = (col, base, v) => {
    if (col == null) return null;
    const m = hook(base.clone());
    m.color.set(col); m.roughnessMap = null;
    if (v) Object.assign(m, v);
    m.userData.cc = m.clearcoat; if (!_clearcoatOn) m.clearcoat = 0;
    _coated.push(m);
    return m;
  };
  const hSide = hMat(hp.side, paint, hp.sideFinish), hFace = hMat(hp.face, accent, hp.faceFinish), hFlap = hMat(hp.flap, accent, hp.faceFinish);
  // side discs: a deeper shade of the shell colour
  const hDisc = hook((hSide || paint).clone());
  hDisc.color.multiplyScalar(0.62); hDisc.roughnessMap = null; hDisc.userData.cc = hDisc.clearcoat;
  if (!_clearcoatOn) hDisc.clearcoat = 0;
  _coated.push(hDisc);
  return { paint, accent, trim, dark, glow, glowSoft, eyeCore, eyeRim, hDisc, hSide, hFace, hFlap, assemble, paintV, accentV };
}

// fine directional scratches + wear for the roughness channel
let _scratch = null;
function scratchMap() {
  if (_scratch) return _scratch;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = 'rgb(200,200,200)'; g.fillRect(0, 0, 512, 512);
  let seed = 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 900; i++) {
    const x = rnd() * 512, y = rnd() * 512, a = rnd() * Math.PI, L = 4 + rnd() * 30;
    g.strokeStyle = `rgba(${rnd() < 0.5 ? 255 : 120},${rnd() < 0.5 ? 255 : 120},${rnd() < 0.5 ? 255 : 120},${0.15 + rnd() * 0.3})`;
    g.lineWidth = 0.5 + rnd() * 0.8;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); g.stroke();
  }
  _scratch = new THREE.CanvasTexture(c);
  _scratch.wrapS = _scratch.wrapT = THREE.RepeatWrapping;
  _scratch.repeat.set(3, 3);
  return _scratch;
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------
function rect(x0, y0, x1, y1, r) {
  return [[x0, y0, r], [x1, y0, r], [x1, y1, r], [x0, y1, r]];
}

function reactorOutline(type, margin) {
  if (type === 'triangle') {
    const r = 0.068 + margin;
    return regularPoly(3, r, -Math.PI / 2, 0.012);   // point down
  }
  if (type === 'hex') return regularPoly(6, 0.056 + margin, Math.PI / 6, 0.008);
  return regularPoly(28, 0.054 + margin, 0, 0);
}

// ---------------------------------------------------------------------------
// Built suits are pooled per id: switching armor mid-flight reuses a free
// instance (rest pose restored) instead of regenerating ~100 curved plates.
const pool = new Map();

// Armor tessellation (quality preset). Changing it drops the pooled suits
// that are not in use, so every later buildSuit() uses the new level.
export function setArmorDetail(d) {
  if (d === GEO.detail) return false;
  GEO.detail = d;
  for (const list of pool.values()) {
    for (const p of list) if (!p.root.parent) p.root.traverse((o) => { if (o.isSkinnedMesh) o.geometry.dispose(); });
  }
  pool.clear();
  return true;
}

// Dev/diagnostics: CPU bytes held by the pooled suits (id -> {n, bytes, verts})
export function armorPoolStats() {
  const out = {};
  for (const [k, list] of pool) {
    const e = out[k] = { n: list.length, bytes: 0, verts: 0, meshes: 0 };
    for (const p of list) p.root.traverse((o) => {
      const g = o.geometry; if (!g) return;
      e.meshes++; e.verts += g.attributes.position?.count || 0;
      for (const a of Object.values(g.attributes)) e.bytes += a.array?.byteLength || 0;
      if (g.index) e.bytes += g.index.array?.byteLength || 0;
    });
  }
  return out;
}

export function buildSuit(def, { unmerged = false, lodScale = 1 } = {}) {
  // unmerged: a fresh, un-pooled instance whose plates stay separate meshes
  // (the suit-up bay moves every component on its own)
  if (unmerged) {
    const parts = createSuit(def, { merge: false });
    parts.root.traverse((o) => { o.userData.rest = { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }; });
    return parts;
  }
  // lodScale < 1: a coarser instance for display suits (armory pods), pooled
  // apart from the full-detail ones
  const key = lodScale < 1 ? `${def.id}@${lodScale}` : def.id;
  const list = pool.get(key) || [];
  pool.set(key, list);
  const free = list.find((p) => !p.root.parent);
  if (free) {
    free.root.traverse((o) => {
      const r = o.userData.rest;
      if (r) { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); }
    });
    free.assemble.uAsm.value = 1;
    return free;
  }
  const d0 = GEO.detail;
  if (lodScale < 1) GEO.detail = Math.max(0.3, d0 * lodScale);
  let parts;
  try { parts = createSuit(def); } finally { GEO.detail = d0; }
  parts.root.traverse((o) => {
    o.userData.rest = { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() };
  });
  list.push(parts);
  return parts;
}

// Build every suit once up front (during the loading screen) so later
// switches are instant. Yields between suits to keep the page responsive.
// warm(suit): optional, lets the caller upload the geometry to the GPU right
// away so the CPU copy is released (see gpuFree.js) instead of idling in RAM.
export async function prebuildSuits(defs, onProgress, warm) {
  for (let i = 0; i < defs.length; i++) {
    if (!(pool.get(defs[i].id) || []).length) { const S = buildSuit(defs[i]); warm?.(S); }
    onProgress?.((i + 1) / defs.length);
    await new Promise((r) => setTimeout(r, 0));
  }
}

function createSuit(def, { merge = true } = {}) {
  const st = resolveStyle(def);
  const M = makeMaterials(def, st);
  const B = st.bulk;
  const root = new THREE.Group();
  root.scale.setScalar(def.stats.scale);
  const parts = { root, glowMat: M.glow, mats: M, assemble: M.assemble, def, flaps: { back: [], calf: [] }, pods: [] };
  // coupled mechanical pieces driven by rig.articulate()
  const mech = parts.mech = { neck: [], clavicle: {}, elbowCap: {}, kneeCap: {}, pleats: {}, tasset: {}, toe: {} };
  const D = st.design;

  const matFor = (role) => M[st.scheme[role] || role] || M.paint;
  const R = (r) => r * st.round;
  const mesh = (geo, mat, parent, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const P = (parent, role, wrap, pts, opts = {}, holes = []) => {
    const shape = roundedPoly(pts, R(opts.r ?? 0.006));
    for (const h of holes) shape.holes.push(roundedPoly(h, R(0.003), true));
    const geo = plate(shape, wrap, {
      depth: opts.depth ?? st.depth, bevel: opts.bevel ?? st.bevel,
      lift: opts.lift ?? st.gap, maxEdge: opts.maxEdge ?? 0.0165,
    });
    let mat = opts.mat || matFor(role);
    if (!opts.mat) {
      plateN++;
      const h = (plateN * 2654435761) >>> 29;   // deterministic 0..7
      if (mat === M.paint) mat = M.paintV[h % 3];
      else if (mat === M.accent) mat = M.accentV[h % 3];
    }
    return mesh(geo, mat, parent);
  };
  let plateN = 0;
  // curved shell patch (geom.shell) over a body surface; sd mirrors the angle
  // span for the left/right limb. th: [a, b] in rad for the +x side.
  const S = (parent, role, surf, spec, sd = 1, opts = {}) => {
    const [a, b] = spec.th;
    const sp = { depth: st.depth, bevel: st.bevel * 1.5, lift: st.gap, ...spec, ...opts };
    sp.th0 = sd > 0 ? a : -b; sp.th1 = sd > 0 ? b : -a;
    const geo = shell(surf, sp);
    let mat = opts.mat || matFor(role);
    if (!opts.mat) {
      plateN++;
      const h = (plateN * 2654435761) >>> 29;
      if (mat === M.paint) mat = M.paintV[h % 3];
      else if (mat === M.accent) mat = M.accentV[h % 3];
    }
    return mesh(geo, mat, parent);
  };
  // left/right pair: build for +x side; mirror pts for the left
  const sides = [-1, 1];

  // a ring of shell patches around a limb: bands (height spans, overlapping)
  // x sectors (angular spans). sect: [{ th:[a,b], role }]
  const ring = (parent, surf, sd, bands, sect, opts = {}) => {
    for (const b of bands) for (const c of sect) {
      if (b.skip && b.skip.includes(c.id)) continue;
      S(parent, c.role, surf, { ...b, th: c.th, ...(c.spec || {}) }, sd, opts);
    }
  };
  const LEG = st.prop.leg;
  const SECT4 = (f, o, bk, i) => [
    { id: 'f', th: [-0.8, 0.8], role: f }, { id: 'o', th: [0.88, 2.2], role: o },
    { id: 'b', th: [2.28, 4.0], role: bk }, { id: 'i', th: [-2.2, -0.88], role: i },
  ];

  // ===== pelvis =====
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.98 + 0.82 * (LEG - 1);   // longer legs lift the whole body
  root.add(pelvis);
  parts.pelvis = pelvis;
  const pelvisS = profileSurface([
    { y: -0.13, rx: 0.075, rz: 0.065, sq: 2.2 },
    { y: -0.08, rx: 0.135, rz: 0.1, sq: 2.3 },
    { y: -0.02, rx: 0.158, rz: 0.112, sq: 2.3 },
    { y: 0.05, rx: 0.15, rz: 0.106, sq: 2.3 },
    { y: 0.12, rx: 0.122, rz: 0.094, sq: 2.2 },
  ], { scaleX: B.torso, scaleZ: B.torso });
  mesh(profileMesh(pelvisS, { segments: 36, rings: 14, capBottom: true }), M.dark, pelvis);
  // belt ring: full-wrap curved band (the old four flat tabs left the waist open)
  for (const sd of sides) {
    for (const th of [[0.0, 0.92], [0.98, 2.1], [2.16, 3.14]]) S(pelvis, 'belt', pelvisS, { th, y0: 0.026, y1: 0.078, depth: 0.0055, bevel: 0.0035, lift: st.gap, swell: 0.003, topCurve: 0.002, nu: 10, nv: 6 }, sd);
  }
  // codpiece
  P(pelvis, 'codpiece', wrapper(pelvisS, { yaw: 0, y0: -0.04 }), [
    [-0.055, 0.045], [0.055, 0.045], [0.05, -0.03], [0.0, -0.08, 0.02], [-0.05, -0.03],
  ], { r: 0.008, lift: st.gap + 0.012 });
  // hip girdle: curved shells closing the pelvis between belt and tassets
  for (const sd of sides) {
    S(pelvis, 'pelvis', pelvisS, { th: [0.0, 0.55], y0: -0.075, y1: 0.03, depth: 0.0045, bevel: 0.0035, lift: st.gap, botCurve: 0.014, nu: 10, nv: 8 }, sd);
    S(pelvis, 'pelvis', pelvisS, { th: [0.5, 2.0], y0: -0.065, y1: 0.03, depth: 0.005, bevel: 0.0035, lift: st.gap, swell: 0.004, botCurve: 0.012 }, sd);
    S(pelvis, 'pelvis', pelvisS, { th: [2.12, 3.0], y0: -0.07, y1: 0.03, depth: 0.005, bevel: 0.0035, lift: st.gap, swell: 0.004, botCurve: 0.01 }, sd);
    for (const th of [[0.0, 0.9], [1.0, 2.1], [2.2, 3.14]]) S(pelvis, 'belt', pelvisS, { th, y0: 0.072, y1: 0.122, depth: 0.005, bevel: 0.0035, lift: st.gap, swell: 0.003, topCurve: 0.003, nu: 10, nv: 6 }, sd);
  }
  for (const sd of sides) {
    // side tassets
    const tasset = [[-0.05, 0.028], [0.05, 0.028], [0.045, -0.07, 0.02], [-0.045, -0.085, 0.02]];
    {
      const hinge = pelvisS.point(sd * 1.3, 0.008, new THREE.Vector3());
      const tp = new THREE.Group();
      tp.position.copy(hinge);
      pelvis.add(tp);
      const tm = P(tp, 'pelvis', wrapper(pelvisS, { yaw: sd * 1.3, y0: -0.02 }), sd > 0 ? tasset : mirrorX(tasset), { lift: st.gap + 0.004 });
      tm.geometry.translate(-hinge.x, -hinge.y, -hinge.z);
      mech.tasset[sd < 0 ? 'left' : 'right'] = tp;
    }
    // rear plates
    const rear = [[-0.05, 0.03], [0.055, 0.03], [0.05, -0.06, 0.02], [-0.04, -0.075, 0.02]];
    P(pelvis, 'pelvis', wrapper(pelvisS, { yaw: Math.PI - sd * 0.42, y0: -0.03 }), sd > 0 ? mirrorX(rear) : rear);
  }

  // ===== torso (waist pivot) =====
  const torso = new THREE.Group();
  torso.position.y = 0.08;
  pelvis.add(torso);
  parts.torso = torso;
  // V-taper: narrow waist, broad chest (st.prop) on top of the original keys
  const taper = (y) => {
    const pinch = Math.exp(-Math.pow((y - 0.07) / 0.085, 2));            // narrowest at the waist
    const chest = Math.min(1, Math.max(0, (y - 0.2) / 0.1)) * Math.min(1, Math.max(0, (0.56 - y) / 0.15));
    return 1 - (1 - st.prop.waist) * pinch + (st.prop.chest - 1) * chest;
  };
  const torsoS = profileSurface([
    { y: -0.1, rx: 0.125, rz: 0.1, cz: 0.005, sq: 2.2 },
    { y: 0.0, rx: 0.128, rz: 0.102, sq: 2.2 },
    { y: 0.08, rx: 0.142, rz: 0.11, cz: -0.004, sq: 2.25 },
    { y: 0.17, rx: 0.166, rz: 0.124, cz: -0.012, sq: 2.3 },
    { y: 0.26, rx: 0.186, rz: 0.134, cz: -0.018, sq: 2.35 },
    { y: 0.33, rx: 0.19, rz: 0.13, cz: -0.015, sq: 2.35 },
    { y: 0.4, rx: 0.18, rz: 0.115, cz: -0.005, sq: 2.3 },
    { y: 0.46, rx: 0.148, rz: 0.095, sq: 2.2 },
    { y: 0.51, rx: 0.09, rz: 0.07, cz: 0.005, sq: 2 },
    { y: 0.545, rx: 0.058, rz: 0.054, cz: 0.008, sq: 2 },
  ].map((k) => ({ ...k, rx: k.rx * taper(k.y), rz: k.rz * (1 + (taper(k.y) - 1) * 0.5) })), { scaleX: B.torso, scaleZ: B.torso });
  mesh(profileMesh(torsoS, { segments: 48, rings: 30, yMin: -0.06 }), M.dark, torso);

  // --- reactor position on the chest surface ---
  const REACTOR_Y = 0.29;
  const rp = torsoS.point(0, REACTOR_Y, new THREE.Vector3());
  const rn = torsoS.normal(0, REACTOR_Y, new THREE.Vector3());

  // --- pectoral plates, inner edge follows the reactor housing ---
  const outline = reactorOutline(st.reactor, 0.008);
  const innerChain = outline
    .map((p) => [p[0], p[1] + REACTOR_Y])
    .filter((p) => p[0] >= -1e-6)
    .sort((a, b) => a[1] - b[1]);
  const pecR = [
    [0.012, 0.408], [0.075, 0.42, 0.02], [0.15, 0.402, 0.03], [0.198, 0.345, 0.03],
    [0.19, 0.255, 0.03], [0.142, 0.198, 0.03], [0.06, 0.188, 0.02], [0.012, 0.196],
  ];
  // stitch: top-inner -> outer -> bottom-inner -> reactor chain upward
  const pecPoly = [pecR[0], ...pecR.slice(1, -1), pecR[pecR.length - 1]];
  for (const p of innerChain) {
    const x = Math.max(0.012, p[0] + 0.0);
    if (p[1] > 0.198 && p[1] < 0.405) pecPoly.push([x, p[1], 0.001]);
  }
  const chestWrap = wrapper(torsoS, { yaw: 0, y0: 0 });
  if (st.chestSplit >= 2) {
    // split each pec horizontally into upper/lower plates
    const up = clipY(pecPoly, 0.302, true);
    const lo = clipY(pecPoly, 0.29, false);
    for (const sd of sides) {
      P(torso, 'chest', chestWrap, sd > 0 ? up : mirrorX(up));
      P(torso, 'chest', chestWrap, sd > 0 ? lo : mirrorX(lo));
    }
  } else {
    for (const sd of sides) P(torso, 'chest', chestWrap, sd > 0 ? pecPoly : mirrorX(pecPoly));
  }
  // sternum strip below the reactor
  P(torso, 'sternum', chestWrap, [
    [-0.018, REACTOR_Y - 0.075], [0.018, REACTOR_Y - 0.075], [0.03, 0.19], [-0.03, 0.19],
  ], { r: 0.004 });
  // collar
  for (const sd of sides) {
    // collar yoke: curved shells over the clavicles, closing the upper chest
    S(torso, 'collar', torsoS, { th: [0.1, 0.98], y0: 0.428, y1: 0.5, swell: 0.004, botCurve: 0.012, topCurve: -0.006, nu: 12, nv: 6 }, sd);
    S(torso, 'collar', torsoS, { th: [2.12, 3.0], y0: 0.43, y1: 0.5, swell: 0.004, botCurve: 0.01, nu: 12, nv: 6 }, sd);
    S(torso, 'collar', torsoS, { th: [1.04, 1.75], y0: 0.34, y1: 0.46, swell: 0.004, botCurve: 0.01, topCurve: 0.004, nu: 10, nv: 8 }, sd);
  }
  // trapezius plates sloping to the neck, and a neck ring
  for (const sd of sides) {
    const trap = [[-0.05, -0.03, 0.01], [0.05, -0.03, 0.01], [0.04, 0.04, 0.012], [-0.03, 0.05, 0.012]];
    P(torso, 'collar', wrapper(torsoS, { yaw: sd * 1.25, y0: 0.47 }), sd > 0 ? trap : mirrorX(trap), { maxEdge: 0.01 });
  }
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    P(torso, 'collar', wrapper(torsoS, { yaw, y0: 0.525 }), rect(-0.05, -0.014, 0.05, 0.014, 0.005), { lift: 0.006, maxEdge: 0.01 });
  }
  P(torso, 'back', wrapper(torsoS, { yaw: Math.PI, y0: 0.47 }), rect(-0.08, -0.03, 0.08, 0.035, 0.012), { maxEdge: 0.012 });
  // segmented abdominals: curved lames (bowed lower edge), overlapping downward
  {
    const top = 0.18, bottom = 0.004, n = st.absBands;
    const bandH = (top - bottom) / n;
    for (let i = 0; i < n; i++) {
      const y1 = top - i * bandH, y0 = y1 - bandH - 0.006;
      const half = 0.5 + (n - 1 - i) * 0.02 + 0.1 * (i / n);
      const spec = { y0, y1, lift: st.gap + 0.0012 * (n - i), depth: 0.0055, bevel: st.bevel * 1.4, swell: 0.004, botCurve: 0.007, nu: 12, nv: 6 };
      if (st.splitAbs) {
        for (const sd of sides) S(torso, 'abs', torsoS, { ...spec, th: [0.03, half] }, sd);
      } else {
        S(torso, 'abs', torsoS, { ...spec, th: [-half, half] }, 1);
      }
    }
  }
  for (const sd of sides) {
    // obliques + lats: wrap-around shells that close the flanks under the arms
    S(torso, 'obliques', torsoS, { th: [0.62, 1.4], y0: 0.0, y1: 0.18, swell: 0.004, botCurve: 0.008, topCurve: 0.006 }, sd);
    S(torso, 'obliques', torsoS, { th: [1.46, 2.5], y0: 0.012, y1: 0.19, swell: 0.004, botCurve: 0.008 }, sd);
    S(torso, 'chestSide', torsoS, { th: [1.46, 2.2], y0: 0.17, y1: 0.4, swell: 0.005, botCurve: 0.006, topCurve: 0.01 }, sd);
  }
  // back: shoulder-blade plates, spine segments
  const backWrap = wrapper(torsoS, { yaw: Math.PI, y0: 0 });
  for (const sd of sides) {
    const blade = [[0.012, 0.44], [0.14, 0.42, 0.03], [0.17, 0.3, 0.03], [0.1, 0.2, 0.03], [0.012, 0.22]];
    P(torso, 'back', backWrap, sd > 0 ? blade : mirrorX(blade));
  }
  for (let i = 0; i < 3; i++) {
    const y0 = 0.02 + i * 0.058;
    P(torso, 'spine', backWrap, rect(-0.075 + i * 0.006, y0, 0.075 - i * 0.006, y0 + 0.048, 0.01));
  }
  // back flaps over the thrusters (hinged at the top, open in flight)
  for (const sd of sides) {
    const yaw = Math.PI - sd * 0.5;
    const hingeY = 0.39;
    const hinge = torsoS.point(yaw, hingeY, new THREE.Vector3());
    const pivot = new THREE.Group();
    pivot.position.copy(hinge);
    torso.add(pivot);
    const flapPts = [[-0.04, -0.17, 0.02], [0.04, -0.17, 0.02], [0.046, 0.0, 0.01], [-0.046, 0.0, 0.01]];
    const m = P(pivot, 'backFlap', wrapper(torsoS, { yaw, y0: hingeY }), flapPts, { lift: st.gap + 0.009 });
    m.geometry.translate(-hinge.x, -hinge.y, -hinge.z);
    parts.flaps.back.push({ pivot, dir: -1, side: sd });
    // thruster nozzle under the flap
    const nozzle = new THREE.Group();
    const np = torsoS.point(yaw, 0.3, new THREE.Vector3());
    const nn = torsoS.normal(yaw, 0.3, new THREE.Vector3());
    nozzle.position.copy(np).addScaledVector(nn, 0.004);
    nozzle.lookAt(nozzle.position.clone().add(nn));
    torso.add(nozzle);
    const ng = lathe([[0.0, 0.0], [0.028, 0.0], [0.03, 0.01], [0.024, 0.022], [0.018, 0.02], [0.016, 0.008], [0, 0.008]], 20);
    ng.rotateX(Math.PI / 2);
    mesh(ng, M.trim, nozzle);
    const core = lathe([[0, 0.01], [0.016, 0.009]], 16);
    core.rotateX(Math.PI / 2);
    mesh(core, M.glow, nozzle);
    const exhaust = new THREE.Object3D();   // flame anchor: local -Y = outward
    exhaust.position.z = 0.012;
    exhaust.rotation.x = -Math.PI / 2;
    nozzle.add(exhaust);
    (parts.backThrusters ||= []).push(exhaust);
  }

  // --- arc reactor ---
  {
    const g = new THREE.Group();
    g.position.copy(rp).addScaledVector(rn, -0.004);
    g.lookAt(g.position.clone().sub(rn)); // +Z into the chest, so local -Z faces out
    torso.add(g);
    const add = (geo, mat) => mesh(geo, mat, g);
    if (st.reactor === 'triangle') {
      const tri = roundedPoly(regularPoly(3, 0.07, -Math.PI / 2, 0.014));
      tri.holes.push(roundedPoly(regularPoly(3, 0.05, -Math.PI / 2, 0.01), 0.008, true));
      add(badge(tri, 0.012, 0.003), matFor('reactorHousing'));
      add(badge(roundedPoly(regularPoly(3, 0.05, -Math.PI / 2, 0.01)), 0.004, 0.0015), M.glow);
      const inner = roundedPoly(regularPoly(3, 0.028, -Math.PI / 2, 0.006));
      const ig = badge(inner, 0.004, 0.0015);
      ig.translate(0, 0, -0.005);
      add(ig, M.glowSoft);
    } else if (st.reactor === 'hex') {
      const hx = roundedPoly(regularPoly(6, 0.058, Math.PI / 6, 0.008));
      hx.holes.push(roundedPoly(regularPoly(6, 0.04, Math.PI / 6, 0.006), 0.006, true));
      add(badge(hx, 0.01, 0.003), matFor('reactorHousing'));
      add(badge(roundedPoly(regularPoly(6, 0.04, Math.PI / 6, 0.006)), 0.004, 0.0015), M.glow);
      const core = lathe([[0, 0.012], [0.014, 0.01], [0.02, 0.004], [0.022, 0.0]], 24);
      core.rotateX(-Math.PI / 2);
      add(core, M.glowSoft);
    } else {
      const housing = lathe([
        [0.034, 0.0], [0.05, 0.0], [0.058, 0.005], [0.06, 0.013], [0.056, 0.019],
        [0.048, 0.021], [0.044, 0.015], [0.04, 0.007], [0.034, 0.006],
      ], 40);
      housing.rotateX(-Math.PI / 2);
      add(housing, matFor('reactorHousing'));
      const ring = lathe([[0.02, 0.004], [0.04, 0.004]], 40);
      ring.rotateX(-Math.PI / 2);
      add(ring, M.glow);
      // copper coil segments
      const seg = badge(roundedPoly(rect(-0.0055, -0.0085, 0.0055, 0.0085, 0.002)), 0.004, 0.001, 4);
      const segN = def.style?.reactor === 'round85' ? 14 : 10;
      for (let i = 0; i < segN; i++) {
        const a = (i / segN) * Math.PI * 2;
        const s = add(seg, M.glowSoft);
        s.position.set(Math.cos(a) * 0.031, Math.sin(a) * 0.031, -0.006);
        s.rotation.z = a + Math.PI / 2;
      }
      const core = lathe([[0, 0.014], [0.012, 0.013], [0.018, 0.008], [0.02, 0.004]], 28);
      core.rotateX(-Math.PI / 2);
      add(core, M.glow);
    }
    const anchor = new THREE.Object3D();
    anchor.position.z = -0.012;
    g.add(anchor);
    parts.reactor = anchor;
    parts.reactorGroup = g;
  }

  // ===== head =====
  const head = new THREE.Group();
  head.position.set(0, 0.53, 0.004);
  torso.add(head);
  parts.head = head;
  const hk = B.torso > 1.1 ? 1.12 : 1;
  const helm = new THREE.Group();
  helm.position.set(0, 0.105, -0.006);
  helm.scale.setScalar(hk);
  head.add(helm);
  // articulated neck: stacked overlapping rings, each a pivot that takes a
  // share of the head rotation (rig.articulate)
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Group();
    seg.position.set(0, 0.5 + i * 0.022, 0.004);
    torso.add(seg);
    const rr = 0.066 - i * 0.004;
    const ringS = profileSurface([{ y: -0.011, rx: rr, rz: rr * 1.02 }, { y: 0.011, rx: rr - 0.004, rz: rr * 0.98 }]);
    mesh(profileMesh(ringS, { segments: 28, rings: 2 }), i === 1 ? matFor('collar') : M.trim, seg);
    mech.neck.push(seg);
  }
  // neck undersuit
  mesh(profileMesh(profileSurface([
    { y: -0.04, rx: 0.06, rz: 0.058 }, { y: 0.02, rx: 0.052, rz: 0.054 }, { y: 0.08, rx: 0.05, rz: 0.054 },
  ]), { segments: 24, rings: 6 }), M.dark, head);
  // articulated helmet: sculpted face relief, independent plates on hinges
  parts.helmet = buildHelmet({ helm, M, matFor, P, D, st });

  // ===== arms =====
  parts.arms = {};
  const upperArmS = profileSurface([
    { y: 0.03, rx: 0.052, rz: 0.054 }, { y: -0.04, rx: 0.061, rz: 0.06 },
    { y: -0.15, rx: 0.058, rz: 0.056 }, { y: -0.25, rx: 0.05, rz: 0.05 }, { y: -0.3, rx: 0.042, rz: 0.045 },
  ], { scaleX: B.arm, scaleZ: B.arm });
  const forearmS = profileSurface([
    { y: 0.02, rx: 0.044, rz: 0.046 }, { y: -0.06, rx: 0.053, rz: 0.056 },
    { y: -0.16, rx: 0.049, rz: 0.051 }, { y: -0.24, rx: 0.039, rz: 0.043 }, { y: -0.272, rx: 0.035, rz: 0.039 },
  ], { scaleX: B.arm * (st.extras.has('hulk') ? 1.15 : 1), scaleZ: B.arm * (st.extras.has('hulk') ? 1.15 : 1) });

  for (const sd of sides) {
    const key = sd === -1 ? 'left' : 'right';
    const shoulder = new THREE.Group();
    shoulder.position.set(sd * 0.205 * B.torso * st.prop.shoulder, 0.44, 0.01);
    torso.add(shoulder);
    mesh(superEllipsoid(0.062 * B.arm, 0.062 * B.arm, 0.062 * B.arm, 1, 1, 20, 14), M.dark, shoulder);
    mesh(profileMesh(upperArmS, { segments: 28, rings: 14 }), M.dark, shoulder);
    // shoulder joint hardware: collar ring where the arm leaves the ball, with a bolt ring
    {
      const rr = 0.056 * B.arm;
      const col = mesh(new THREE.TorusGeometry(rr, 0.004, 6, 28), M.trim, shoulder, 0, -0.058, 0);
      col.rotation.x = Math.PI / 2;
      for (let b = 0; b < 8; b++) {
        const a = (b / 8) * Math.PI * 2;
        mesh(lathe([[0, 0], [0.0026, 0], [0.0026, 0.004], [0, 0.0045]], 6), M.dark, shoulder, Math.cos(a) * rr, -0.062, Math.sin(a) * rr);
      }
    }
    // upper-arm plates
    // upper arm: two overlapping rings of curved shells (biceps/triceps swell)
    ring(shoulder, upperArmS, sd, [
      { y0: -0.285, y1: -0.15, lift: st.gap, swell: 0.003, botCurve: 0.012, nu: 10, nv: 8 },
      { y0: -0.182, y1: -0.05, lift: st.gap + 0.004, swell: 0.005, botCurve: 0.01, topCurve: 0.006, nu: 10, nv: 8 },
    ], SECT4('upperArm', 'upperArm', 'upperArm', 'upperArm'));

    // pauldron: three overlapping shingles
    const ps = 0.66 * B.shoulder * (st.extras.has('hulk') ? 1.2 : 1);   // compact shoulders
    const pauldronS = profileSurface([
      { y: -0.08, rx: 0.088, rz: 0.086, cx: sd * 0.034 }, { y: -0.01, rx: 0.104, rz: 0.098, cx: sd * 0.034 },
      { y: 0.045, rx: 0.1, rz: 0.094, cx: sd * 0.03 }, { y: 0.08, rx: 0.07, rz: 0.066, cx: sd * 0.022 },
      { y: 0.098, rx: 0.02, rz: 0.02, cx: sd * 0.01 },
    ], { scaleX: ps, scaleZ: ps });
    // clavicle unit: a separate pivot on the torso carrying the pauldron, so
    // the shoulder armor lifts and rolls with the arm at a reduced rate
    const clav = new THREE.Group();
    clav.position.copy(shoulder.position);
    torso.add(clav);
    mech.clavicle[key] = { pivot: clav, restY: clav.position.y };
    // clavicle bar from the collar to the shoulder
    const cb = mesh(superEllipsoid(0.06, 0.011, 0.02, 0.4, 0.5, 12, 6), matFor('collar'), clav, -sd * 0.07, 0.04, -0.03);
    cb.rotation.z = sd * 0.25;
    const pg = new THREE.Group();
    pg.position.y = -0.01;
    clav.add(pg);
    // dome cap over the deltoid
    const dome = mesh(superEllipsoid(0.094 * ps, 0.062 * ps, 0.09 * ps, 0.75, 0.9, 28, 16), matFor('pauldron'), pg, sd * 0.028 * ps, 0.008, 0);
    dome.rotation.z = -sd * 0.18;
    // shoulder cap: curved lames that wrap from front to back over the
    // deltoid, each lower one overlapping the one above (shingles)
    S(pg, 'pauldron', pauldronS, { th: [Math.PI / 2 - 1.75, Math.PI / 2 + 1.75], y0: 0.0, y1: 0.075, lift: 0.011, depth: 0.007, swell: 0.006, botCurve: 0.012, nu: 20, nv: 8 }, sd);
    S(pg, 'pauldronTrim', pauldronS, { th: [Math.PI / 2 - 1.62, Math.PI / 2 + 1.62], y0: -0.062, y1: 0.012, lift: 0.014, depth: 0.006, swell: 0.004, botCurve: 0.01, nu: 20, nv: 8 }, sd);
    if (D.pauldron === 'layered') {
      for (let i = 0; i < 3; i++) P(pg, i % 2 ? 'pauldronTrim' : 'pauldron', wrapper(pauldronS, { yaw: sd * Math.PI / 2, y0: 0.05 - i * 0.03 }), rect(-0.07 + i * 0.008, -0.012, 0.07 - i * 0.008, 0.012, 0.008), { lift: 0.016 + i * 0.002, depth: 0.004 });
    } else if (D.pauldron === 'angular') {
      const fin = [[-0.06, -0.02, 0.004], [0.06, -0.02, 0.004], [0.03, 0.05, 0.01], [-0.045, 0.035, 0.01]];
      P(pg, 'pauldronTrim', wrapper(pauldronS, { yaw: sd * 1.9, y0: 0.02 }), sd > 0 ? fin : mirrorX(fin), { lift: 0.02, depth: 0.006 });
    } else if (D.pauldron === 'heavy') {
      P(pg, 'pauldron', wrapper(pauldronS, { yaw: sd * 1.1, y0: -0.02 }), rect(-0.05, -0.05, 0.05, 0.05, 0.016), { lift: 0.02, depth: 0.01 });
    }
    if (st.extras.has('shoulderPods')) {
      const pod = new THREE.Group();
      const hinge = pauldronS.point(sd * 1.2, 0.07, new THREE.Vector3());
      pod.position.copy(hinge);
      pg.add(pod);
      const lid = P(pod, 'pauldron', wrapper(pauldronS, { yaw: sd * 1.2, y0: 0.07 }), rect(-0.035, -0.02, 0.035, 0.022, 0.008), { lift: 0.024 });
      lid.geometry.translate(-hinge.x, -hinge.y, -hinge.z);
      // missile tips under the lid
      for (let i = 0; i < 3; i++) {
        const tip = mesh(lathe([[0, 0.018], [0.004, 0.012], [0.005, 0.0]], 8), M.trim, pg);
        tip.position.copy(hinge).add(new THREE.Vector3(sd * 0.004, 0.006, -0.018 + i * 0.018));
      }
      parts.pods.push({ pivot: pod, side: sd });
    }

    // elbow
    const elbow = new THREE.Group();
    elbow.position.y = -0.29;
    shoulder.add(elbow);
    mesh(superEllipsoid(0.044 * B.arm, 0.044 * B.arm, 0.046 * B.arm, 1, 1, 16, 12), M.dark, elbow);
    // elbow joint hardware: side hub collar + bolt ring + short piston along the forearm
    for (const s3 of [-1, 1]) {
      const hub = new THREE.Group();
      hub.position.set(s3 * 0.046 * B.arm, 0, 0);
      hub.rotation.z = -s3 * Math.PI / 2;
      elbow.add(hub);
      mesh(lathe([[0.0, 0.0], [0.02, 0.0], [0.02, 0.005], [0.015, 0.0075], [0.0, 0.0075]], 14), M.trim, hub);
      for (let b = 0; b < 5; b++) {
        const a = (b / 5) * Math.PI * 2;
        mesh(lathe([[0, 0.0], [0.0025, 0.0], [0.0025, 0.0055], [0, 0.006]], 6), M.dark, hub, Math.cos(a) * 0.0165, 0.004, Math.sin(a) * 0.0165);
      }
    }
    {
      const rod = mesh(lathe([[0.0032, -0.03], [0.0032, 0.03]], 8), M.trim, elbow, 0, -0.07, -0.056 * B.arm);
      const cyl = mesh(lathe([[0.0058, -0.03], [0.0058, 0.03]], 10), M.dark, elbow, 0, -0.04, -0.056 * B.arm);
      void rod; void cyl;
    }
    {
      const copS = profileSurface([
        { y: -0.04, rx: 0.045, rz: 0.048 }, { y: 0.0, rx: 0.05, rz: 0.054 }, { y: 0.04, rx: 0.045, rz: 0.048 },
      ], { scaleX: B.arm, scaleZ: B.arm });
      // elbow cap rides a half-angle pivot on the upper arm (rig.articulate)
      const ecap = new THREE.Group();
      ecap.position.y = -0.29;
      shoulder.add(ecap);
      mech.elbowCap[key] = ecap;
      P(ecap, 'elbow', wrapper(copS, { yaw: Math.PI, y0: 0 }), [[-0.03, 0.03], [0.03, 0.03], [0.034, -0.01], [0.0, -0.04, 0.01], [-0.034, -0.01]], { maxEdge: 0.01 });
      for (const s2 of [-1, 1]) {
        const hingeDisc = mesh(lathe([[0, 0.004], [0.014, 0.004], [0.018, 0.0]], 16), M.trim, ecap);
        hingeDisc.position.set(s2 * 0.048 * B.arm, 0, 0);
        hingeDisc.rotation.z = -s2 * Math.PI / 2;
      }
      // inner-elbow pleats: two thin bands that slide up as the arm folds
      mech.pleats[key] = [];
      for (let i = 0; i < 2; i++) {
        const pl = new THREE.Group();
        pl.position.y = -0.03 - i * 0.02;
        pl.userData.y0 = pl.position.y;
        elbow.add(pl);
        P(pl, 'elbow', wrapper(forearmS, { yaw: 0, y0: 0.0 }), rect(-0.03 + i * 0.004, -0.007, 0.03 - i * 0.004, 0.007, 0.004), { lift: st.gap + 0.006 + i * 0.002, depth: 0.003, maxEdge: 0.008 });
        mech.pleats[key].push(pl);
      }
      // piston on the inner elbow
      const pist = mesh(lathe([[0.006, -0.06], [0.006, 0.06]], 8), M.trim, elbow);
      pist.position.set(0, -0.0, -0.035);
      pist.rotation.x = 0.0;
    }
    mesh(profileMesh(forearmS, { segments: 28, rings: 14 }), M.dark, elbow);
    // gauntlet halves + cuff
    // forearm: flared gauntlet shells (wide at the elbow, tapering to the cuff)
    ring(elbow, forearmS, sd, [
      { y0: -0.222, y1: -0.062, lift: st.gap, swell: 0.006, botCurve: 0.01, topCurve: 0.004, nu: 10, nv: 10 },
    ], [
      { id: 'f', th: [-0.78, 0.78], role: 'forearm' }, { id: 'o', th: [0.86, 2.2], role: 'forearm', spec: { swell: 0.009 } },
      { id: 'b', th: [2.3, 3.98], role: 'forearm' }, { id: 'i', th: [-2.2, -0.86], role: 'forearm' },
    ]);
    for (const [th, id] of [[[-1.35, 1.35], 'f'], [[1.79, 4.49], 'b']]) {
      S(elbow, 'cuff', forearmS, { th, y0: -0.268, y1: -0.226, depth: 0.005, bevel: 0.003, topCurve: 0.004, nu: 16, nv: 5 }, 1);
      void id;
    }
    if (st.extras.has('seams')) {
      P(elbow, 'seam', wrapper(forearmS, { yaw: 0, y0: -0.12 }), rect(-0.0018, -0.09, 0.0018, 0.09, 0.0008), { mat: M.glow, depth: 0.002, bevel: 0.0005, lift: 0.001 });
    }
    if (D.forearm === 'bracer') {
      for (const y0 of [-0.05, -0.19]) P(elbow, 'cuff', wrapper(forearmS, { yaw: sd * Math.PI / 2, y0 }), rect(-0.07, -0.008, 0.07, 0.008, 0.004), { lift: st.gap + 0.009, depth: 0.004 });
    } else if (D.forearm === 'finned') {
      const fin = [[-0.012, -0.08, 0.004], [0.012, -0.08, 0.004], [0.006, 0.06, 0.004], [-0.006, 0.06, 0.004]];
      P(elbow, 'cuff', wrapper(forearmS, { yaw: sd * 2.1, y0: -0.12 }), fin, { lift: st.gap + 0.012, depth: 0.012 });
    }
    if (st.extras.has('forearmPods')) {
      P(elbow, 'forearm', wrapper(forearmS, { yaw: sd * Math.PI / 2, y0: -0.1 }), rect(-0.022, -0.05, 0.022, 0.05, 0.008), { lift: st.gap + 0.011, depth: 0.008 });
    }

    // wrist: roll (around forearm axis) then bend
    const wristRoll = new THREE.Group();
    wristRoll.position.y = -0.27;
    elbow.add(wristRoll);
    const wrist = new THREE.Group();
    wristRoll.add(wrist);
    const hb = B.hand * (st.extras.has('hulk') ? 1.25 : 1);
    const hand = new THREE.Group();
    hand.scale.setScalar(hb);
    wrist.add(hand);
    mesh(superEllipsoid(0.017, 0.05, 0.04, 0.45, 0.5, 16, 12), M.dark, hand, 0, -0.052, 0);
    // back-of-hand plate + knuckle bar
    const bh = mesh(superEllipsoid(0.006, 0.04, 0.038, 0.35, 0.5, 14, 10), matFor('handBack'), hand, sd * 0.016, -0.05, 0);
    bh.rotation.z = sd * 0.04;
    mesh(superEllipsoid(0.007, 0.01, 0.042, 0.4, 0.4, 12, 8), matFor('handBack'), hand, sd * 0.014, -0.096, 0);
    // palm repulsor
    const palmG = new THREE.Group();
    palmG.position.set(-sd * 0.0175, -0.055, 0.002);
    palmG.rotation.z = -sd * Math.PI / 2;  // local -Y = palm normal
    hand.add(palmG);
    mesh(lathe([[0.0, -0.0], [0.016, 0.0], [0.019, -0.003], [0.017, -0.005]], 20), M.trim, palmG);
    mesh(lathe([[0.0, -0.0025], [0.013, -0.0025]], 20), M.glow, palmG);
    parts.arms[key] = { shoulder, elbow, wristRoll, wrist, hand, palm: palmG, fingers: [], thumb: [], side: sd };

    // fingers: 4 x 3 phalanges + 2-joint thumb
    const lens = [[0.04, 0.026, 0.02], [0.044, 0.028, 0.021], [0.041, 0.026, 0.02], [0.033, 0.021, 0.018]];
    const zs = [-0.027, -0.009, 0.009, 0.026];
    for (let f = 0; f < 4; f++) {
      let parent = hand;
      const chain = [];
      let y = -0.098;
      for (let k = 0; k < 3; k++) {
        const j = new THREE.Group();
        j.position.set(0, k === 0 ? y : -lens[f][k - 1], k === 0 ? zs[f] : 0);
        parent.add(j);
        const L = lens[f][k];
        mesh(superEllipsoid(0.0085, L * 0.52, 0.0082, 0.6, 0.6, 10, 8), M.dark, j, 0, -L / 2, 0);
        mesh(superEllipsoid(0.0042, L * 0.44, 0.009, 0.35, 0.55, 10, 8), matFor('finger'), j, sd * 0.0066, -L / 2, 0);
        chain.push(j);
        parent = j;
      }
      void y;
      // knuckle guard on the back of the hand over each metacarpal joint
      const kn = mesh(superEllipsoid(0.0055, 0.008, 0.0095, 0.5, 0.6, 8, 6), matFor('handBack'), hand, sd * 0.012, -0.092, zs[f]);
      kn.rotation.z = sd * 0.1;
      parts.arms[key].fingers.push(chain);
    }
    {
      const tb = new THREE.Group();
      tb.position.set(-sd * 0.004, -0.03, -0.036);
      tb.rotation.set(0.55, 0, -sd * 0.35);
      hand.add(tb);
      mesh(superEllipsoid(0.011, 0.02, 0.011, 0.6, 0.6, 10, 8), M.dark, tb, 0, -0.016, 0);
      const t1 = new THREE.Group();
      t1.position.y = -0.03;
      tb.add(t1);
      mesh(superEllipsoid(0.0095, 0.017, 0.0092, 0.6, 0.6, 10, 8), M.dark, t1, 0, -0.016, 0);
      mesh(superEllipsoid(0.0045, 0.015, 0.0098, 0.35, 0.55, 10, 8), matFor('finger'), t1, sd * 0.007, -0.016, 0);
      const t2 = new THREE.Group();
      t2.position.y = -0.032;
      t1.add(t2);
      mesh(superEllipsoid(0.0088, 0.014, 0.0086, 0.6, 0.6, 10, 8), M.dark, t2, 0, -0.013, 0);
      mesh(superEllipsoid(0.0042, 0.012, 0.0092, 0.35, 0.55, 10, 8), matFor('finger'), t2, sd * 0.0066, -0.013, 0);
      parts.arms[key].thumb = [tb, t1, t2];
    }
  }

  // ===== legs =====
  parts.legs = {};
  const thighS = profileSurface([
    { y: 0.05, rx: 0.084, rz: 0.088 }, { y: -0.05, rx: 0.088, rz: 0.093 },
    { y: -0.2, rx: 0.08, rz: 0.086 }, { y: -0.34, rx: 0.066, rz: 0.07 }, { y: -0.42, rx: 0.056, rz: 0.06 },
  ].map((k) => ({ ...k, y: k.y * LEG })), { scaleX: B.leg, scaleZ: B.leg });
  const shinS = profileSurface([
    { y: 0.01, rx: 0.055, rz: 0.058 }, { y: -0.08, rx: 0.058, rz: 0.066, cz: 0.008 },
    { y: -0.18, rx: 0.055, rz: 0.062, cz: 0.01 }, { y: -0.3, rx: 0.044, rz: 0.046 }, { y: -0.4, rx: 0.038, rz: 0.04 },
  ].map((k) => ({ ...k, y: k.y * LEG })), { scaleX: B.leg, scaleZ: B.leg });
  const kneeS = profileSurface([
    { y: -0.05, rx: 0.05, rz: 0.06, cz: -0.004 }, { y: 0.0, rx: 0.054, rz: 0.066, cz: -0.006 }, { y: 0.05, rx: 0.05, rz: 0.062, cz: -0.004 },
  ], { scaleX: B.leg, scaleZ: B.leg });

  for (const sd of sides) {
    const key = sd === -1 ? 'left' : 'right';
    const hip = new THREE.Group();
    hip.position.set(sd * 0.098 * B.leg, -0.07, 0);
    pelvis.add(hip);
    mesh(superEllipsoid(0.075 * B.leg, 0.07, 0.078 * B.leg, 1, 1, 18, 12), M.dark, hip);
    mesh(profileMesh(thighS, { segments: 32, rings: 16 }), M.dark, hip);
    // thigh: overlapping upper/lower rings of curved shells; the front is a
    // wide quad guard, the sides and back wrap round so no undersuit shows
    ring(hip, thighS, sd, [
      { y0: -0.395 * LEG, y1: -0.2 * LEG, lift: st.gap, swell: 0.004, botCurve: 0.016, nu: 12, nv: 10 },
      { y0: -0.222 * LEG, y1: -0.03 * LEG, lift: st.gap + 0.004, swell: 0.007, botCurve: 0.012, topCurve: 0.008, nu: 12, nv: 10 },
    ], [
      { id: 'f', th: [-0.82, 0.82], role: 'thigh' }, { id: 'o', th: [0.9, 2.2], role: 'thighSide' },
      { id: 'b', th: [2.28, 4.0], role: 'thigh' }, { id: 'i', th: [-2.2, -0.9], role: 'thigh' },
    ]);
    if (st.extras.has('seams')) {
      P(hip, 'seam', wrapper(thighS, { yaw: sd * 0.8, y0: -0.19 * LEG }), rect(-0.0018, -0.14, 0.0018, 0.13, 0.0008), { mat: M.glow, depth: 0.002, bevel: 0.0005, lift: 0.001 });
    }

    const knee = new THREE.Group();
    knee.position.y = -0.42 * LEG;
    hip.add(knee);
    mesh(superEllipsoid(0.05 * B.leg, 0.05, 0.052 * B.leg, 1, 1, 16, 12), M.dark, knee);
    // kneecap on a half-angle pivot so it stays centred over the joint
    const kcap = new THREE.Group();
    kcap.position.y = -0.42 * LEG;
    hip.add(kcap);
    mech.kneeCap[key] = kcap;
    P(kcap, 'knee', wrapper(kneeS, { yaw: 0, y0: 0.005 }), [[-0.04, 0.045, 0.012], [0.04, 0.045, 0.012], [0.042, -0.02, 0.01], [0.0, -0.05, 0.014], [-0.042, -0.02, 0.01]], { lift: 0.006, maxEdge: 0.01 });
    // rear knee pleats (compress when the shin folds back)
    for (let i = 0; i < 2; i++) P(knee, 'knee', wrapper(kneeS, { yaw: Math.PI, y0: -0.01 - i * 0.02 }), rect(-0.035, -0.006, 0.035, 0.006, 0.003), { lift: 0.004 + i * 0.002, depth: 0.003, maxEdge: 0.008 });
    for (const s2 of sides) {
      const disc = new THREE.Group();
      const dp = kneeS.point(s2 * Math.PI / 2, 0, new THREE.Vector3());
      disc.position.copy(dp);
      disc.rotation.z = -s2 * Math.PI / 2;
      knee.add(disc);
      mesh(lathe([[0, 0.007], [0.016, 0.007], [0.022, 0.0]], 18), M.trim, disc);
      // joint hardware: stepped hub collar, bolt ring and a short hydraulic
      // actuator (dark cylinder + polished rod) running along the shin
      mesh(lathe([[0.026, 0.0], [0.026, 0.004], [0.03, 0.004], [0.03, 0.0]], 20), M.dark, disc);
      for (let b = 0; b < 6; b++) {
        const a = (b / 6) * Math.PI * 2;
        mesh(lathe([[0, 0.0], [0.0032, 0.0], [0.0032, 0.0065], [0, 0.0072]], 6), M.trim, disc, Math.cos(a) * 0.0255, 0.0, Math.sin(a) * 0.0255);
      }
    }
    mesh(profileMesh(shinS, { segments: 30, rings: 16 }), M.dark, knee);
    // shin: crested front guard + side wings; the calf flaps below cover the back
    ring(knee, shinS, sd, [
      { y0: -0.3 * LEG, y1: -0.05 * LEG, lift: st.gap, swell: 0.004, botCurve: 0.014, topCurve: 0.006, nu: 12, nv: 10 },
    ], [
      { id: 'f', th: [-0.8, 0.8], role: 'shin', spec: { ridge: 0.006, swell: 0.006 } },
      { id: 'o', th: [0.88, 2.0], role: 'shin' }, { id: 'i', th: [-2.0, -0.88], role: 'shin' },
    ]);
    ring(knee, shinS, sd, [
      { y0: -0.372 * LEG, y1: -0.285 * LEG, lift: st.gap, depth: 0.005, botCurve: 0.006, nu: 12, nv: 5 },
    ], SECT4('boot', 'shin', 'boot', 'shin'));
    ring(knee, shinS, sd, [
      { y0: -0.3 * LEG, y1: -0.05 * LEG, lift: st.gap - 0.001, depth: 0.004, bevel: 0.003, nu: 8, nv: 8 },
    ], [{ id: 'b', th: [2.0, 4.28], role: 'calf' }]);
    // calf flaps (stabilizers): hinge at the top, open in flight
    for (const s2 of sides) {
      const yaw = Math.PI + s2 * 0.42;
      const hingeY = -0.06;
      const hinge = shinS.point(yaw, hingeY, new THREE.Vector3());
      const pivot = new THREE.Group();
      pivot.position.copy(hinge);
      knee.add(pivot);
      const pts = [[-0.032, -0.2, 0.012], [0.032, -0.2, 0.012], [0.04, 0.0, 0.012], [-0.04, 0.0, 0.012]];
      const m = P(pivot, 'calf', wrapper(shinS, { yaw, y0: hingeY }), pts, { r: 0.014, lift: st.gap + 0.008 });
      m.geometry.translate(-hinge.x, -hinge.y, -hinge.z);
      parts.flaps.calf.push({ pivot, dir: -1, side: s2 });
    }

    const ankle = new THREE.Group();
    ankle.position.y = -0.4 * LEG;
    knee.add(ankle);
    mesh(superEllipsoid(0.04 * B.leg, 0.035, 0.042 * B.leg, 1, 1, 14, 10), M.dark, ankle);
    // boot shell, toe cap, heel, sole
    const fb = B.leg * (st.extras.has('hulk') ? 1.1 : 1);
    const boot = mesh(superEllipsoid(0.054 * fb, 0.042, 0.128 * fb, 0.42, 0.62, 24, 14), matFor('boot'), ankle, 0, -0.048, -0.042);
    boot.scale.set(1, 1, 1);
    // toe cap on its own hinge at the ball of the foot
    const toe = new THREE.Group();
    toe.position.set(0, -0.06, -0.095 * fb);
    ankle.add(toe);
    mech.toe[key] = toe;
    const tl = D.boot === 'sleek' ? 1.25 : D.boot === 'heavy' ? 0.9 : 1;
    const tw = D.boot === 'heavy' ? 1.15 : D.boot === 'sleek' ? 0.9 : 1;
    mesh(superEllipsoid(0.048 * fb * tw, 0.022, 0.06 * fb * tl, 0.4, 0.6, 18, 10), matFor('toe'), toe, 0, 0.03, -0.027 * fb * tl);
    mesh(superEllipsoid(0.05 * fb * tw, 0.006, 0.055 * fb * tl, 0.2, 0.6, 14, 4), M.dark, toe, 0, -0.026, -0.025 * fb * tl);
    if (D.boot === 'heavy') mesh(superEllipsoid(0.058 * fb, 0.03, 0.03, 0.3, 0.5, 14, 8), matFor('boot'), ankle, 0, -0.02, 0.07);
    if (D.boot === 'sleek') mesh(superEllipsoid(0.012, 0.05, 0.05, 0.4, 0.5, 8, 8), matFor('toe'), ankle, 0, 0.0, 0.05);
    mesh(superEllipsoid(0.05 * fb, 0.03, 0.04 * fb, 0.4, 0.6, 16, 10), matFor('boot'), ankle, 0, -0.03, 0.055);
    mesh(superEllipsoid(0.056 * fb, 0.008, 0.13 * fb, 0.25, 0.6, 20, 6), M.dark, ankle, 0, -0.088, -0.042);
    // ankle cuff ring
    const cuffS = profileSurface([{ y: -0.03, rx: 0.046, rz: 0.05 }, { y: 0.04, rx: 0.044, rz: 0.048 }], { scaleX: B.leg, scaleZ: B.leg });
    for (const yaw of [0, Math.PI]) P(ankle, 'boot', wrapper(cuffS, { yaw, y0: 0.005 }), rect(-0.07, -0.025, 0.07, 0.03, 0.01), { maxEdge: 0.012 });
    // sole thruster
    const sole = new THREE.Group();
    sole.position.set(0, -0.097, -0.03);
    ankle.add(sole);
    mesh(lathe([[0.0, 0.0], [0.026, 0.0], [0.029, 0.004], [0.024, 0.007]], 20), M.trim, sole, 0, -0.002, 0);
    mesh(lathe([[0.0, -0.001], [0.02, -0.001]], 20), M.glow, sole);
    parts.legs[key] = { hip, knee, ankle, sole, side: sd };
  }

  // ===== suit-specific extras =====
  if (st.extras.has('minigun')) {
    const gun = new THREE.Group();
    gun.position.set(0.11, 0.53, 0.06);
    torso.add(gun);
    mesh(lathe([[0, -0.08], [0.03, -0.08], [0.034, -0.04], [0.034, 0.06], [0.03, 0.09], [0, 0.09]], 18), M.trim, gun).rotation.x = Math.PI / 2;
    const barrels = new THREE.Group();
    barrels.position.z = -0.1;
    gun.add(barrels);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const b = mesh(lathe([[0.006, -0.17], [0.006, 0.0], [0, 0]], 8), M.dark, barrels);
      b.rotation.x = Math.PI / 2;
      b.position.set(Math.cos(a) * 0.016, Math.sin(a) * 0.016, 0);
    }
    mesh(lathe([[0.024, -0.02], [0.024, 0.02]], 16), M.trim, barrels).rotation.x = Math.PI / 2;
    parts.minigun = barrels;
  }
  if (st.extras.has('hulk')) {
    // extra over-armor: chest bulkhead and shoulder hump
    P(torso, 'chest', wrapper(torsoS, { yaw: Math.PI, y0: 0.3 }), rect(-0.12, -0.08, 0.12, 0.12, 0.03), { lift: st.gap + 0.016, depth: 0.012 });
  }
  if (st.extras.has('rivets')) {
    const rv = superEllipsoid(0.0035, 0.0035, 0.0035, 1, 1, 6, 4);
    for (let i = 0; i < 14; i++) {
      const th = -0.9 + (i / 13) * 1.8;
      const p = torsoS.point(th, 0.415, new THREE.Vector3());
      const n = torsoS.normal(th, 0.415, new THREE.Vector3());
      const m = mesh(rv, M.trim, torso);
      m.position.copy(p).addScaledVector(n, st.gap + st.depth + 0.004);
    }
  }

  if (merge) bakeHierarchy(root);
  root.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
  if (merge) skinSuit(parts);
  return parts;
}

// Rigid skinning: the whole suit draws as one SkinnedMesh per material
// (~190 meshes -> ~12, in both the main and the shadow pass). Every piece
// mesh stays in the hierarchy as a non-rendering bone (layers disabled), so
// the rig, the gait/combat poses, getWorldPosition() on parts and the
// piece-by-piece Assembly keep driving the same objects as before.
function skinSuit(parts) {
  const root = parts.root;
  root.updateMatrixWorld(true);
  const pieces = [];
  root.traverse((o) => { if (o.isMesh && o.geometry && !o.userData.skinned) pieces.push(o); });
  if (!pieces.length) return;
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const byMat = new Map();
  pieces.forEach((pc, bi) => {
    if (!byMat.has(pc.material)) byMat.set(pc.material, []);
    byMat.get(pc.material).push({ pc, bi });
  });
  const skeleton = new THREE.Skeleton(pieces);
  for (const [mat, list] of byMat) {
    const geos = list.map(({ pc, bi }) => {
      let g = pc.geometry.clone();
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.index) { const n = g.attributes.position.count; const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n); for (let i = 0; i < n; i++) idx[i] = i; g.setIndex(new THREE.BufferAttribute(idx, 1)); }
      g.morphAttributes = {};
      g.applyMatrix4(m.multiplyMatrices(toRoot, pc.matrixWorld));
      const n = g.attributes.position.count;
      const si = new (pieces.length < 256 ? Uint8Array : Uint16Array)(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { si[i * 4] = bi; sw[i * 4] = 1; }
      g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      return g;
    });
    const merged = mergeGeometries(geos);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const sm = new THREE.SkinnedMesh(merged, mat);
    sm.userData.skinned = true;
    sm.userData.noAssemble = true;
    sm.castShadow = true; sm.receiveShadow = true;
    sm.customDepthMaterial = rigidDepthMaterial();
    root.add(sm);
    sm.updateMatrixWorld(true);
    sm.bind(skeleton, sm.matrixWorld);
    // the bind-pose sphere, padded for limb swings and the fly-in assembly
    sm.computeBoundingSphere();
    sm.boundingSphere.radius *= 1.3;
    // the shader (RIGID_SKIN) only reads skinIndex.x: the weights were needed
    // for the bounding sphere above and are dead weight (16 B/vertex) now
    merged.deleteAttribute('skinWeight');
    releaseAfterUpload(merged);
  }
  // the pieces only drive the skin now: nothing renders them directly. Their
  // vertex data (a full second copy of the suit, ~1/3 of its memory) is
  // dropped; a stub keeps the bounding sphere the Assembly animation reads.
  for (const pc of pieces) {
    pc.layers.disableAll(); pc.castShadow = false;
    const g = pc.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!g.boundingBox) g.computeBoundingBox();
    const stub = new THREE.BufferGeometry();
    stub.boundingSphere = g.boundingSphere.clone();
    stub.boundingBox = g.boundingBox.clone();
    pc.geometry = stub;
    g.dispose();
  }
}

// Merge all static meshes under each pivot by material: ~10x fewer draw
// calls while every joint stays independently animatable.
function bakeHierarchy(node) {
  for (const child of [...node.children]) if (!child.isMesh) bakeHierarchy(child);
  const meshes = node.children.filter((c) => c.isMesh && c.children.length === 0);
  if (meshes.length < 2) return;
  const byMat = new Map();
  for (const m of meshes) {
    if (!byMat.has(m.material)) byMat.set(m.material, []);
    byMat.get(m.material).push(m);
  }
  for (const [mat, list] of byMat) {
    if (list.length < 2) continue;
    const geos = list.map((m) => {
      m.updateMatrix();
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrix);
      for (const name of Object.keys(g.attributes)) {
        if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      }
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g;
    });
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    for (const m of list) node.remove(m);
    const mm = new THREE.Mesh(merged, mat);
    node.add(mm);
  }
}

export function suitHeight(def) {
  return 1.92 * def.stats.scale;
}

// horizontal collision radius: 0.7 m per scale up to the old Hulkbuster size, then a slimmer capsule
// (0.4 m per extra scale unit) so a 4x suit still fits a 13 m street + sidewalks without wedging
export function suitRadius(def) {
  const s = def.stats.scale;
  return 0.7 * Math.min(s, 1.45) + 0.4 * Math.max(0, s - 1.45);
}

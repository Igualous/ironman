import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

import { createWorld } from './world.js';
import { GradeShader } from './gfx.js';
import { SUITS, SUIT_KEYS, buildSuit, prebuildSuits } from './suits.js';
import { Player } from './player.js';
import { FX } from './particles.js';
import { EnemyManager, pointHitEnemy } from './enemies.js';
import { createWanted } from './world/wanted/index.js';   // GTA-style 5-level wanted system (?nowanted disables)
import { ShopInteriors } from './world/interiors/index.js';   // walk-in shops: doors, interiors, hideouts
import { createHeroes } from './world/heroes/index.js';   // Free Roam heroes (Cap / Thor / Widow / Hawkeye on routines)
import { WeaponSystem } from './weapons.js';
import { MissionManager } from './missions.js';
import { createLiving } from './world/events/index.js';
import { createActivities } from './world/activities/index.js';
import { HUD, PerfOverlay } from './hud.js';
import { jarvisVoice } from './jarvisVoice.js';
import { music, menuMusic } from './music.js';
import { Input } from './input.js';
import { audio } from './audio.js';
import { quality, PRESETS } from './quality.js';
import { settings } from './settings.js';
import { initSettingsUI } from './settingsUI.js';
import { Environment } from './env/environment.js';
import { Signals, Traffic, Helicopter } from './life/traffic.js';
import { Crowd } from './life/peds.js';
import { ENV } from './shared.js';
import { StoryMode } from './story/index.js';
import { save as storySave, STORY_GATED } from './story/save.js';
import { SuitUpBay } from './suitup/director.js';
import { ArmorHall } from './armorhall.js';
import { heroStance } from './armor/rig.js';
import { setArmorClearcoat, setArmorDetail, armorPoolStats } from './armor/build.js';
import { StarkTower } from './tower/index.js';
import { ROOMS, FLOOR_ORDER, ELEVATOR, GANTRY } from './tower/plan.js';
import { Havoc } from './life/havoc.js';
import { knock } from './combat/react.js';
import { validateAbilityMap, abilityInfo } from './combat/abilities.js';
import { loadout, compatibleList } from './combat/loadout.js';

// ---------------------------------------------------------------------------
// Renderer / scene
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.localClippingEnabled = true;   // the Leviathan is cut at the sky portal while it emerges
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 14000);
camera.position.set(0, 4, 16);

let rt, composer, bloom, grade, renderPass, fxaa;
// what the composer renders: the city, or a Story Mode mission scene
const view = { scene, camera };
let dynScale = 1;   // adaptive resolution multiplier
// effective pixel ratio: preset cap x adaptive scale, never below 0.5
const renderPR = () => Math.max(0.5, Math.min(window.devicePixelRatio, quality.p.pixelRatio) * settings.get('resScale') * dynScale);
const _aaSize = new THREE.Vector2();
function setFXAAResolution() {
  if (!fxaa) return;
  renderer.getDrawingBufferSize(_aaSize);
  fxaa.material.uniforms.resolution.value.set(1 / _aaSize.x, 1 / _aaSize.y);
}
function buildComposer() {
  const p = quality.p;
  const pr = renderPR();
  renderer.setPixelRatio(pr);
  rt?.dispose();
  rt = new THREE.WebGLRenderTarget(window.innerWidth * pr, window.innerHeight * pr, { samples: p.msaa, type: THREE.HalfFloatType });
  composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pr);
  renderPass = new RenderPass(view.scene, view.camera);
  composer.addPass(renderPass);
  bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.42, 0.5, 0.9);
  bloom.enabled = p.bloom !== false;   // MIN preset: no bloom
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  // without MSAA (and with only 2x on HIGH) a cheap FXAA pass cleans the
  // geometry edges far more cheaply than 4x MSAA on integrated GPUs
  fxaa = new ShaderPass(FXAAShader);
  fxaa.enabled = p.msaa < 2;
  composer.addPass(fxaa);
  grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  setFXAAResolution();
}
buildComposer();
setArmorDetail(quality.p.armorDetail ?? 1);   // before any suit is built
// adaptive resolution: resize the existing render targets instead of
// rebuilding the composer (no hitch; bloom/grade keep their state)
function applyDynScale() {
  const pr = renderPR();
  renderer.setPixelRatio(pr);
  composer.setPixelRatio(pr);
  setFXAAResolution();
}
let pausedFrames = 0;   // paused: the frame is static, render only until it is on screen
// adaptive resolution is on by default (opt out: ?nodynres or
// localStorage ironman.dynres = '0'); it never drops below 0.5x (renderPR)
const dynResOn = !/[?&]nodynres\b/.test(location.search) && (() => { try { return localStorage.getItem('ironman.dynres') !== '0'; } catch { return true; } })();

window.addEventListener('resize', () => {
  pausedFrames = 0;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  setFXAAResolution();
  bay?.resize(window.innerWidth, window.innerHeight);
  hall?.resize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// Loading screen helpers
// ---------------------------------------------------------------------------
const loadFill = document.getElementById('loadFill');
const loadLabel = document.getElementById('loadLabel');
const progress = (p, label) => {
  loadFill.style.width = `${Math.round(p * 100)}%`;
  if (label) loadLabel.textContent = label.toUpperCase();
};
const nextFrame = () => new Promise((r) => setTimeout(r, 0));

const hud = new HUD();
const input = new Input(renderer.domElement);
let env, world, fx, player, enemies, weapons, missions, signals, traffic, crowd, heli, tower, havoc, living, acts, heroes, wanted, shops;
const showcase = { group: new THREE.Group(), suit: null, y: 165, pos: new THREE.Vector3() };

let state = 'loading';
let selectedSuit = 0;
let story = null;
const suitUnlocked = (i) => storySave.suitUnlocked(SUITS[i].id);
const firstUnlocked = () => Math.max(0, SUITS.findIndex((s, i) => suitUnlocked(i)));
let deathDelay = 0;

const DEATH_QUOTES = [
  '"Sir, I\'m afraid we\'ve lost structural integrity."',
  '"Power at zero percent. This is rather embarrassing, sir."',
  '"Shall I notify Miss Potts, or would you prefer to walk this off?"',
  '"Rebooting. Perhaps fewer buildings at Mach 1 next time, sir."',
];

async function boot() {
  progress(0.01, 'Calibrating atmosphere');
  await nextFrame();
  env = new Environment(scene, renderer, quality);
  env.onThunder = (d, i) => audio.thunder(d, i);

  world = await createWorld(scene, renderer, (p, l) => progress(0.04 + p * 0.6, l));

  progress(0.68, 'Dispatching traffic');
  await nextFrame();
  signals = new Signals(world.layout, world.props);
  traffic = new Traffic(scene, world, signals, quality);
  progress(0.72, 'Populating sidewalks');
  await nextFrame();
  crowd = new Crowd(scene, world, signals, quality);
  heli = new Helicopter(scene);

  progress(0.75, 'Arming suit systems');
  await nextFrame();
  fx = new FX(scene);
  applyPresetExtras(quality.p);
  player = new Player(scene, camera, world, fx);
  enemies = new EnemyManager(scene, world, fx, hud);
  enemies.player = player;
  weapons = new WeaponSystem(scene, player, fx, world, enemies, hud);
  weapons.abilities.onSuitReady = () => { if (state === 'playing') warmCombatShaders(); };   // a new suit's hatches compile now, not on its first E
  missions = new MissionManager(scene, world, enemies, player, fx, hud);
  traffic.player = player;
  traffic.fx = fx;
  crowd.player = player;
  traffic.env = crowd.env = env; traffic.crowd = crowd;   // population manager: hour of day, drivers bailing out, cars yielding to crossers
  // cars and pedestrians react to weapons, blasts and the suit itself
  havoc = new Havoc({ traffic, crowd, fx, hud });
  weapons.havoc = havoc;
  // living world: spontaneous events, side missions (src/world/events); ?noevents disables it
  if (!/[?&]noevents\b/.test(location.search)) {
    living = createLiving({ scene, world, enemies, player, fx, hud, env, traffic, crowd, havoc,
      sink: { rnd: (n) => { try { storySave.data.rnd += n; storySave.write(); } catch { /* story save unavailable */ } } } });
    addEventListener('pagehide', () => living.flush());
    missions.living = living;   // side jobs (rescues, gang ops, fires...) join the L catalog
    living.map.missionPoint = () => missions.mapPoint();   // accepted contract shows green on the map
  }
  // activities: races, gymkhanas, arenas, collectibles, achievements, Stark Database (F2); ?noacts disables
  if (!/[?&]noacts\b/.test(location.search)) {
    acts = createActivities({ scene, world, player, enemies, hud, living, input, suitUnlocked: (id) => storySave.suitUnlocked(id), missionsDone: () => storySave.data.completed.length,
      sink: { rnd: (n) => { try { storySave.data.rnd += n; storySave.write(); } catch { /* story save unavailable */ } } } });
  }
  heroes = createHeroes({ scene, world, enemies, player, fx, hud, camera, living, active: () => state !== 'story' });
  wanted = createWanted({ scene, world, enemies, player, fx, hud, weapons, traffic, crowd, havoc, living, heroes, camera, quality, active: () => state === 'playing' });
  enemies.invasion.havoc = havoc;   // the Hulk front knocks cars / people around
  // destroyed geometry is not solid: the Leviathan carves craters (GPU discard) into a
  // facade without touching its AABB, so the flight collision asks the crater list
  player.isCarved = (pt, c) => {
    for (const k of enemies.invasion.damage?.craters || []) {
      if (k.min.x > c.min.x + 0.5 || k.max.x < c.max.x - 0.5 || k.min.z > c.min.z + 0.5 || k.max.z < c.max.z - 0.5) continue;
      if (k.pos.distanceToSquared(pt) < (k.r * 0.8) ** 2) return true;
    }
    return false;
  };
  // melee: punches hit anything within reach of the fist; damage and the
  // reaction scale with the strike (jab 0.8 … finisher 2.2)
  player.onPunch = (hit, dir, info) => {
    const pw = info?.power ?? 1;
    let n = 0;
    for (const e of enemies.list) {
      if (!e.alive || !pointHitEnemy(e, hit, 2.2)) continue;
      enemies._damage(e, 50 * pw * player.def.stats.damage, hit);
      knock(e, dir, pw, pw >= 2 ? 'finisher' : 'melee');
      n++;
    }
    if (!player.indoors) n += havoc.punch(hit, dir, player.def.stats.damage * Math.max(1, pw * 0.8));
    return n;
  };
  // every armor must map to its own special (combat/abilities.js; story-only
  // armors are checked when worn — AbilitySystem.refresh → abilityIdFor)
  const abilityProblems = validateAbilityMap(SUITS);
  if (abilityProblems.length) console.error('abilities:', abilityProblems.join('; '));
  // Stark Tower: interior, elevators, armory
  tower = new StarkTower({ scene, world, fx, renderer });
  tower.onEnter = (room) => { hud.jarvis(room === 'hangar' ? 'Welcome home, sir. The armory is ready.' : room === 'lab' ? 'Research level. Mind the welding.' : 'Welcome to Stark Tower, sir.'); };
  // walk-in shops (Free Roam): doors, interiors, staff + customers, pursuit hideouts
  shops = new ShopInteriors({ scene, world, player, hud, tower, camera, wanted: () => wanted });

  // explosions frighten the city: traffic halts, sirens start, people run
  const baseExplosion = fx.explosion.bind(fx);
  fx.explosion = (pos, scale = 1, big = false) => {
    baseExplosion(pos, scale, big);
    if (pos.y < 120) {
      traffic.addDanger(pos, 90 + scale * 30);
      crowd.addDanger(pos, 70 + scale * 25);
      // the blast itself: shoves and damages cars, knocks people down
      havoc.blast(pos, 5 + scale * 6, 45 * scale + (big ? 25 : 0), 12 + scale * 6);
    }
  };

  setupShowcase();
  // every suit is uploaded to the GPU right after it is built (one cheap
  // override-material pass into a 4x4 target), which lets gpuFree.js drop the
  // CPU copy of its vertex data: ~120 MB of JS-side memory per suit
  const warmScene = new THREE.Scene();
  warmScene.overrideMaterial = new THREE.MeshBasicMaterial();
  const warmRT = new THREE.WebGLRenderTarget(4, 4);
  const warmSuit = (S) => {
    const meshes = [];
    S.root.traverse((o) => { if (o.isSkinnedMesh) { meshes.push(o); o.frustumCulled = false; } });
    const parent = S.root.parent;
    warmScene.add(S.root);
    const rt = renderer.getRenderTarget();
    renderer.setRenderTarget(warmRT);
    try { renderer.render(warmScene, camera); } finally { renderer.setRenderTarget(rt); }
    warmScene.remove(S.root);
    parent?.add(S.root);
    for (const o of meshes) o.frustumCulled = true;
  };
  await prebuildSuits(SUITS, (p) => progress(0.78 + p * 0.14, 'Fabricating armor: ' + Math.round(p * SUITS.length) + '/' + SUITS.length), warmSuit);
  warmRT.dispose();
  setShowcaseSuit(0);
  player.group.visible = false;

  progress(0.94, 'Compiling shaders');
  await nextFrame();
  try {
    updateMenuCamera(0);
    // Compile against the composer's HDR target: rendering to a render target
    // uses the working (linear) colour space, so compiling against the
    // default sRGB canvas here would cache a second, unused copy of every
    // lit shader (and stall the first real frame with recompiles).
    const rt0 = renderer.getRenderTarget();
    renderer.setRenderTarget(composer.renderTarget1);
    // compile() only walks VISIBLE objects: the pooled combat effects (bolts,
    // beams, lasers, sparks, rings...) sit hidden until the first shot and then
    // compiled mid-fight (100-400 ms stalls on the iGPU). Show them for the compile.
    if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
    else renderer.compile(scene, camera);
    renderer.setRenderTarget(rt0);
  } catch { /* compile on first frame instead */ }

  progress(1, 'Ready');
  story = new StoryMode({
    renderer, input, quality, hud,
    free: { scene, world, env, traffic, crowd, heli, havoc, tower, fx, enemies, player, weapons, simulateCity, get elapsed() { return elapsed; } },   // Free Roam systems for city story missions (Chapter 3)
    setView(s, c) {
      view.scene = s || scene;
      view.camera = c || camera;
      renderPass.scene = view.scene;
      renderPass.camera = view.camera;
    },
    onExit() { returnToHub(); },
  });
  if (!suitUnlocked(selectedSuit)) selectedSuit = firstUnlocked();
  setShowcaseSuit(selectedSuit);
  tower.setWardrobe(selectedSuit, suitUnlocked);
  setupModeHub();
  buildQualityRow();
  document.getElementById('loadScreen').classList.add('done');
  hud.showScreen('menuScreen');
  state = 'menu';

  // deep link: ?story=im1-m3[&cp=checkpoint] boots straight into a mission
  const q = new URLSearchParams(location.search);
  if (q.get('story')) {
    state = 'story';
    wanted?.reset(); shops?.reset();
    hud.showScreen(null);
    story.startMission(q.get('story'), q.get('cp'));
  }

  // debug overlay: ` key or ?perf (off by default)
  new PerfOverlay({ renderer, composer: () => composer, systems: { world, traffic, crowd, heli, env, player, weapons, enemies, missions, havoc, tower, fx, hud } });

  if (import.meta.env.DEV) {
    window.__ARMOR__ = armorPoolStats;
    window.__GAME__ = { input, audio, heroes, wanted, shops, acts, living, story, storySave, player, enemies, weapons, missions, world, scene, camera, env, traffic, crowd, renderer, quality, fx, hud, heli, tower, havoc, get composer() { return composer; }, get bay() { return bay; }, get hall() { return hall; }, get hallActive() { return hallActive; }, get bayActive() { return bayActive; }, get state() { return state; }, towerApi: { openArmory, confirmArmory, armoryStep, ride: (to) => tower.ride(to, player) } };
  }
}

// ---------------------------------------------------------------------------
// Menu hero showcase on Stark Tower's landing pad, skyline behind.
// ---------------------------------------------------------------------------
function setupShowcase() {
  const st = world.stark;
  if (st) showcase.pos.set(st.x, st.y - 0.2, st.z);
  else showcase.pos.set(0, 165, 0);
  showcase.group.position.copy(showcase.pos);
  scene.add(showcase.group);
  const key = new THREE.SpotLight(0xffd2a8, 160, 40, 0.45, 0.55, 1.6);
  key.position.set(6, 9, -6);
  key.target.position.set(0, 1.2, 0);
  const rim = new THREE.SpotLight(0x6fb8ff, 90, 40, 0.5, 0.6, 1.6);
  rim.position.set(-6, 7, 7);
  rim.target.position.set(0, 1.2, 0);
  showcase.group.add(key, key.target, rim, rim.target);
  showcase.lights = [key, rim];
}

function setShowcaseSuit(index) {
  if (showcase.suit) showcase.group.remove(showcase.suit.root);
  showcase.suit = buildSuit(SUITS[index]);
  const S = showcase.suit;
  heroStance(S);
  S.assemble.uAsm.value = 0;
  showcase.assemble = 0.0001;
  showcase.group.add(S.root);
}

// The suit selection cards: the Free Roam menu and the Stark Tower armory
// render the same component (unlocked suits only).
function renderSuitCards(row, sel, onPick, mark = () => '') {
  row.innerHTML = '';
  SUITS.forEach((s, i) => {
    if (!suitUnlocked(i)) return;
    const card = document.createElement('div');
    card.className = `suitCard${i === sel ? ' selected' : ''}${mark(i)}`;
    card.dataset.idx = i;
    const c1 = `#${s.primary.toString(16).padStart(6, '0')}`;
    const c2 = `#${s.secondary.toString(16).padStart(6, '0')}`;
    card.innerHTML = `
      <div class="swatch" style="background: linear-gradient(135deg, ${c1} 55%, ${c2} 55%)"></div>
      <div class="nm">${s.name}</div>
      <div class="st">${s.desc}<br>SPD ${s.stats.boostSpeed} · ARM ${s.stats.maxHealth} · DMG ×${s.stats.damage}</div>
    `;
    card.addEventListener('click', () => onPick(i));
    row.appendChild(card);
  });
}
const selectCard = (row, i) => row.querySelectorAll('.suitCard').forEach((el) => el.classList.toggle('selected', +el.dataset.idx === i));

// ---------------------------------------------------------------------------
// Mode hub: Story / Free Roam / Armory
// ---------------------------------------------------------------------------
const menuEl = document.getElementById('menuScreen');
function setMenuPanel(p) {
  menuEl.classList.toggle('fr', p === 'fr');
  menuEl.classList.toggle('ar', p === 'ar');
  if (p) enterHall(p); else { disposeHall(); leaveBay(); }
}
const setView = (sc, cam) => { view.scene = sc; view.camera = cam; renderPass.scene = sc; renderPass.camera = cam; };

// ---------------------------------------------------------------------------
// Suit-up bay: the armor menus show the workshop instead of the city pad.
// ---------------------------------------------------------------------------
let bay = null, bayActive = false;
function enterBay() {
  if (!bay) {
    bay = new SuitUpBay({ renderer, onUi: bayUi });
    bay.resize(window.innerWidth, window.innerHeight);
    setupBayControls();
  }
  bayActive = true;
  bay.cam.offset = undefined;   // menu framing: subject right of the menu column
  setView(bay.scene, bay.camera);
}
function leaveBay() {
  if (!bayActive) return;
  bayActive = false;
  setView(scene, camera);
  audio.bayHum?.(0);
  bloom.strength = 0.42; bloom.threshold = 0.9;
}

// ---------------------------------------------------------------------------
// Armor hall: the Free Roam / Armory armor picker (src/armorhall.js). Browsing
// the carousel only moves the camera-facing ring; the suit-up bay (and its
// assembly animation) starts when an armor is confirmed.
// ---------------------------------------------------------------------------
let hall = null, hallActive = false, hallMode = null, hallItems = [];
const hallEl = {};
function hallEntries(mode) {
  const free = new URLSearchParams(location.search).has('unlockall');
  const list = SUITS.map((s, i) => ({ ...s, idx: i, def: s, unlocked: suitUnlocked(i) }));
  if (mode === 'ar') list.unshift(...ARMORY_EXTRA.map((e) => ({ ...e, extra: true, unlocked: storySave.isCompleted(e.story) || free,
    make: async () => { const { buildMark1 } = await import('./story/actors/mark1.js'); return buildMark1().root; } })));
  return list;
}
function enterHall(mode) {
  if (!hall) {
    hall = new ArmorHall({ renderer });
    hall.resize(window.innerWidth, window.innerHeight);
    hall.onFocus = (i, e) => hallFocus(i, e);
    hall.onStep = () => audio.ui(560 + Math.random() * 40);
    hall.onConfirm = () => confirmHall();
    if (!hallEl.wired) { hallEl.wired = true; setupHallControls(); }
  }
  hallMode = mode;
  hallItems = hallEntries(mode);
  const keep = mode === 'ar' ? hallItems.findIndex((e) => e.id === armorySel) : selectedSuit;
  hallActive = true; bayActive = false;
  hallEl.msg ||= document.getElementById('hallMsg');
  hallEl.msg.textContent = '';
  menuEl.classList.add('hall');
  buildHallStrip();
  hall.setItems(hallItems, Math.max(0, keep));
  setView(hall.scene, hall.camera);
  audio.bayHum?.(0);
}
function leaveHall() {   // hall -> bay (confirm): the hall stays alive for the way back
  hallActive = false;
  menuEl.classList.remove('hall');
}
function disposeHall() {
  leaveHall();
  if (hall) { hall.dispose(); hall = null; }
  hallItems = [];
}
function buildHallStrip() {
  const row = hallEl.strip ||= document.querySelector('.hallStrip');
  row.id = hallMode === 'ar' ? 'armoryRow' : 'suitRow';   // ids older tests/scripts click by
  row.innerHTML = '';
  hallItems.forEach((e, i) => {
    if (hallMode === 'fr' && !e.unlocked) return;   // Free Roam quick strip: wearable armors only (locked pods stay in the carousel)
    const card = document.createElement('div');
    card.className = `suitCard hallCard${e.unlocked ? '' : ' locked'}`;
    card.dataset.idx = i;
    const c1 = `#${e.primary.toString(16).padStart(6, '0')}`, c2 = `#${e.secondary.toString(16).padStart(6, '0')}`;
    card.innerHTML = `<div class="swatch" style="background: linear-gradient(135deg, ${c1} 55%, ${c2} 55%)"></div><div class="nm">${e.name.replace(/^MARK /, '')}</div>`;
    card.addEventListener('click', () => { if (hall.index === i) hall.confirm(); else hall.goTo(i); });
    row.appendChild(card);
  });
}
function hallFocus(i, e) {
  hallEl.count ||= document.getElementById('hallCount');
  hallEl.info ||= document.getElementById('hallInfo');
  hallEl.lo ||= document.getElementById('hallLoadout');
  hallEl.sel ||= document.getElementById('hallSelect');
  hallEl.msg ||= document.getElementById('hallMsg');
  hallEl.count.textContent = `${i + 1} / ${hallItems.length}`;
  hallEl.msg.textContent = '';
  hallEl.sel.classList.toggle('locked', !e.unlocked);
  hallEl.sel.textContent = e.unlocked ? 'SELECT ARMOR' : '🔒 LOCKED';
  hallEl.strip?.querySelectorAll('.hallCard').forEach((c) => c.classList.toggle('selected', +c.dataset.idx === i));
  hallEl.strip?.children[i]?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  showArmoryInfo(e, e.unlocked, hallEl.info, hallEl.lo);
}
function confirmHall() {
  if (!hallActive || !hall) return;
  const e = hallItems[hall.index];
  if (!e.unlocked) {
    audio.ui(220);
    const gate = e.extra ? e.req : STORY_GATED[e.id]?.label;
    hallEl.msg.innerHTML = '';
    const a = document.createElement('b'); a.textContent = 'ARMOR LOCKED';
    hallEl.msg.append(a, document.createTextNode(' — '), Object.assign(document.createElement('span'), { textContent: gate || '' }));
    hallEl.msg.classList.remove('shake'); void hallEl.msg.offsetWidth; hallEl.msg.classList.add('shake');
    return;
  }
  audio.ui(900);
  leaveHall();
  hall.hide();
  if (hallMode === 'ar') {
    armorySel = e.id;
    showArmoryInfo(e, true);
  }
  if (e.extra) { enterBay(); showMark1Showcase(); }
  else {
    selectedSuit = e.idx;
    setShowcaseSuit(e.idx);
    enterBay();
    bay.select(SUITS[e.idx]);   // the suit-up: the old armor comes off, the new one is built around the wearer
  }
  document.getElementById('frChosen').textContent = e.name;
}
function backToHall() {
  if (!bayActive || !hall) return;
  if (bay?.busy) bay.skip();
  bayActive = false;
  audio.ui(520);
  audio.bayHum?.(0);
  enterHall(hallMode);
}
function setupHallControls() {
  const $ = (id) => document.getElementById(id);
  $('hallPrev').addEventListener('click', (ev) => { hall.step(-1); ev.currentTarget.blur(); });
  $('hallNext').addEventListener('click', (ev) => { hall.step(1); ev.currentTarget.blur(); });
  $('hallSelect').addEventListener('click', (ev) => { ev.currentTarget.blur(); hall.confirm(); });
  document.querySelectorAll('.toHall').forEach((b) => b.addEventListener('click', (ev) => { ev.currentTarget.blur(); backToHall(); }));
  // drag = turn the ring, tap = pick a pod (the centred one confirms), wheel = step
  let drag = null, lastWheel = 0;
  menuEl.addEventListener('pointerdown', (e) => {
    if (!hallActive || e.target !== menuEl) return;
    drag = { x: e.clientX, y: e.clientY, moved: 0 };
    menuEl.setPointerCapture(e.pointerId);
  });
  menuEl.addEventListener('pointermove', (e) => {
    if (!drag || !hallActive) return;
    const dx = e.clientX - drag.x; drag.x = e.clientX;
    drag.moved += Math.abs(dx);
    if (drag.moved > 8) hall.drag(dx / (window.innerWidth * 0.11));
  });
  const up = (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    if (!hallActive) return;
    if (d.moved <= 8) {
      const i = hall.pick(e.clientX, e.clientY);
      if (i >= 0) { if (i === hall.index) hall.confirm(); else hall.goTo(i); }
    } else hall.release();
  };
  menuEl.addEventListener('pointerup', up);
  menuEl.addEventListener('pointercancel', up);
  menuEl.addEventListener('wheel', (e) => {
    if (!hallActive || e.target.closest('#hallUi, .hallStrip')) return;
    const now = performance.now();
    if (now - lastWheel < 140 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 4) return;
    lastWheel = now;
    hall.step((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1);
  }, { passive: true });
}
// keyboard for the menu's armor flow (hall: browse/confirm; bay: back/skip)
function menuArmorKey(code) {
  if (hallActive && hall) {
    if (code === 'ArrowLeft' || code === 'KeyA') hall.step(-1);
    else if (code === 'ArrowRight' || code === 'KeyD') hall.step(1);
    else if (code === 'Enter' || code === 'Space' || code === 'NumpadEnter') hall.confirm();
    else if (code === 'Escape' || code === 'Backspace') { audio.ui(500); setMenuPanel(null); }
    else return false;
    return true;
  }
  if (bayActive) {
    if ((code === 'Space' || code === 'Enter') && bay?.busy) { bay.skip(); return true; }
    if (code === 'Escape' || code === 'Backspace') { backToHall(); return true; }
  }
  return false;
}
const bayEl = {};
function bayUi(u) {
  if (!bayEl.stage) for (const k of ['Stage', 'Step', 'Comp', 'Fill', 'Assemble']) bayEl[k.toLowerCase()] = document.getElementById('bay' + k);
  if (u.stageLabel) bayEl.stage.textContent = u.state === 'done' ? (u.label || 'ONLINE') : `${u.stage + 1}/${u.stages} · ${u.stageLabel}`;
  if (u.stepLabel && u.state !== 'done') bayEl.step.textContent = u.state === 'disassembling' ? 'DISASSEMBLY' : u.stepLabel;
  if (u.state === 'done' || u.state === 'static') { bayEl.stage.textContent = u.label || bayEl.stage.textContent; bayEl.step.textContent = u.state === 'static' ? '' : 'ALL SYSTEMS ONLINE'; bayEl.comp.textContent = ''; }
  if (u.comp) bayEl.comp.textContent = `LOCKED: ${u.comp}`;
  if (u.progress != null) bayEl.fill.style.width = `${Math.round(u.progress * 100)}%`;
  if (u.state) bayEl.assemble.textContent = u.state === 'done' || u.state === 'static' ? 'REPLAY' : 'RESTART';
  // the in-tower suit-up readout mirrors the menu's
  if (state === 'suitup') {
    suEl.stage ||= document.getElementById('suStage'); suEl.step ||= document.getElementById('suStep'); suEl.fill ||= document.getElementById('suFill');
    suEl.stage.textContent = bayEl.stage.textContent;
    suEl.step.textContent = u.state === 'disassembling' ? 'REMOVING CURRENT ARMOR' : bayEl.step.textContent;
    if (u.progress != null) suEl.fill.style.width = `${Math.round(u.progress * 100)}%`;
  }
}
const suEl = {};

// ---------------------------------------------------------------------------
// Stark Tower armory: walk up to a pod or the terminal, press E, pick an
// armor with the same suit cards as the Free Roam menu, and the suit-up
// gantry (the same assembly bay the menus use) takes the old armor off and
// builds the new one around Tony. The city keeps running the whole time.
// ---------------------------------------------------------------------------
const armoryEl = { ov: document.getElementById('armoryOverlay'), row: document.getElementById('hangarSuitRow'), info: document.getElementById('hangarSuitInfo'), lo: document.getElementById('hangarLoadout') };
const armoryCam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), init: false };
let armoryIdx = 0, suitupTo = -1, suitupDoneT = 0;
const NO_INPUT = { down: () => false, consumeMouse: () => ({ x: 0, y: 0 }), firePrimary: false, fireSecondary: false };

function openArmory(pre = player.suitIndex) {
  if (state !== 'playing' || tower.room !== 'hangar') return;
  state = 'armory';
  closeElevatorPanel();
  armoryIdx = suitUnlocked(pre) ? pre : player.suitIndex;
  armoryCam.init = false;
  renderSuitCards(armoryEl.row, armoryIdx, (i) => { if (i === armoryIdx) confirmArmory(); else armoryPick(i); },
    (i) => (i === player.suitIndex ? ' worn' : ''));
  armoryEl.ov.classList.add('on');
  armoryPick(armoryIdx, true);
  audio.ui(760);
}
function armoryPick(i, quiet) {
  armoryIdx = i;
  selectCard(armoryEl.row, i);
  const d = SUITS[i];
  armoryEl.info.textContent = i === player.suitIndex ? `${d.name} — currently deployed` : `${d.name} — ${d.desc}`;
  renderLoadout({ idx: i }, suitUnlocked(i), armoryEl.lo);   // same E / Q power picker as the menu armory (shared combat/loadout.js)
  if (!quiet) audio.ui(680);
}
function armoryStep(dir) {
  const open = SUITS.map((_, i) => i).filter((i) => suitUnlocked(i));
  const k = (open.indexOf(armoryIdx) + dir + open.length) % open.length;
  armoryPick(open[k]);
}
function closeArmory() {
  if (state !== 'armory') return;
  armoryEl.ov.classList.remove('on');
  state = 'playing';
  audio.ui(500);
}
function confirmArmory() {
  if (state !== 'armory') return;
  if (armoryIdx === player.suitIndex) { hud.jarvis(`You're already wearing the ${SUITS[armoryIdx].name}, sir.`); return; }
  startSuitUp(armoryIdx);
}
// camera glides to the selected pod (the worn armor's pod stands empty)
function updateArmoryCamera(dt) {
  const p = tower.pods()[armoryIdx];
  if (!p) return;
  const sc = SUITS[armoryIdx].stats.scale;
  const base = tower.podWorld(armoryIdx, new THREE.Vector3());
  const fx = -Math.sin(p.rot), fz = -Math.cos(p.rot);
  const want = new THREE.Vector3(base.x + fx * 4.1 * sc + fz * 0.9, base.y + 1.75 * sc, base.z + fz * 4.1 * sc - fx * 0.9);
  const look = new THREE.Vector3(base.x, base.y + 1.2 * sc, base.z);
  if (!armoryCam.init) { armoryCam.pos.copy(camera.position); camera.getWorldDirection(armoryCam.look).multiplyScalar(4).add(camera.position); armoryCam.init = true; }
  const k = Math.min(1, dt * 3.2);
  armoryCam.pos.lerp(want, k);
  armoryCam.look.lerp(look, k);
  camera.position.copy(armoryCam.pos);
  camera.lookAt(armoryCam.look);
  camera.fov = THREE.MathUtils.lerp(camera.fov, 50, k);
  camera.updateProjectionMatrix();
}

const towerFade = document.getElementById('towerFade');
const fadeTo = (on, label = '') => { towerFade.classList.toggle('on', on); towerFade.querySelector('.lbl').textContent = label; return new Promise((r) => setTimeout(r, 480)); };

async function startSuitUp(i) {
  state = 'suitup';
  suitupTo = i;
  suitupDoneT = 0;
  armoryEl.ov.classList.remove('on');
  audio.ui(900);
  hud.jarvis(`Preparing the ${SUITS[i].name}.`);
  await fadeTo(true, 'SUIT-UP GANTRY');
  if (!bay) {
    bay = new SuitUpBay({ renderer, onUi: bayUi });
    bay.resize(window.innerWidth, window.innerHeight);
    setupBayControls();
  }
  // the gantry close-up: current armor installed, then swapped for the new one
  bay.cam.offset = 0;
  bay.setSpeed(1);
  bay.select(SUITS[player.suitIndex]);
  bay.skip();
  view.scene = bay.scene; view.camera = bay.camera;
  renderPass.scene = bay.scene; renderPass.camera = bay.camera;
  hud.setActive(false);
  document.getElementById('suitupOverlay').classList.add('on');
  bay.select(SUITS[i]);
  audio.bayHum?.(1);
  await fadeTo(false);
}

async function finishSuitUp() {
  if (state !== 'suitup') return;
  state = 'suitup-out';
  await fadeTo(true, `${SUITS[suitupTo].name} · ONLINE`);
  document.getElementById('suitupOverlay').classList.remove('on');
  view.scene = scene; view.camera = camera;
  renderPass.scene = scene; renderPass.camera = camera;
  bloom.strength = 0.42; bloom.threshold = 0.9;
  audio.bayHum?.(0);
  // step off the gantry in the new armor, facing the landing pad
  selectedSuit = suitupTo;
  player.switchSuit(suitupTo, true);
  hud.setSuit(player.def.name);
  tower.setWardrobe(suitupTo, suitUnlocked);
  const H = ROOMS.hangar;
  tower.W(GANTRY.x, H.y0 + 0.22, GANTRY.z, player.position);
  player.velocity.set(0, 0, 0);
  player.grounded = true;
  player.yaw = 0; player.pitch = 0.1;
  player.suit.root.rotation.y = 0;
  player._updateCamera(1);
  camera.fov = 75; camera.updateProjectionMatrix();
  hud.setActive(true);
  state = 'playing';
  await fadeTo(false);
  audio.hudOn();
  hud.jarvis(`${player.def.name} online. All systems nominal.`);
  if (!input.locked) pause();
}

// ---------------------------------------------------------------------------
// Elevator floor panel (keyboard only, so the mouse stays captured)
// ---------------------------------------------------------------------------
const elevEl = { panel: document.getElementById('elevPanel'), floors: document.getElementById('elevFloors') };
let elevOpen = false;
function openElevatorPanel() {
  elevOpen = true;
  elevEl.floors.innerHTML = FLOOR_ORDER.map((k, i) => `<div class="fl${k === tower.room ? ' here' : ''}"><b>${i + 1}</b><span class="n">${ROOMS[k].floor}</span><span>${ROOMS[k].label}${k === tower.room ? ' · YOU ARE HERE' : ''}</span></div>`).join('');
  elevEl.panel.classList.add('on');
  audio.ui(820);
}
function closeElevatorPanel() {
  if (!elevOpen) return;
  elevOpen = false;
  elevEl.panel.classList.remove('on');
}

function towerInteract() {
  const n = tower.near;
  if (!n) return false;
  if (n.kind === 'elevator') { if (elevOpen) closeElevatorPanel(); else openElevatorPanel(); return true; }
  if (n.kind === 'database') { acts?.openDatabase(); return true; }
  if (n.kind === 'terminal' || n.kind === 'gantry') { openArmory(); return true; }
  if (n.kind === 'pod') {
    if (n.pod.locked) { hud.jarvis(`${n.pod.def.name} is locked. ${STORY_GATED[n.pod.def.id]?.label || ''}.`); return true; }
    openArmory(n.pod.index);
    return true;
  }
  return false;
}

const promptEl = { box: document.getElementById('interactPrompt'), tag: document.getElementById('towerTag') };
function updateTowerHud() {
  const n = tower.near;
  let text = '', locked = false;
  if (n && !elevOpen) {
    if (n.kind === 'elevator') text = 'ELEVATOR';
    else if (n.kind === 'database') text = 'STARK DATABASE';
    else if (n.kind === 'terminal' || n.kind === 'gantry') text = 'ARMORY TERMINAL';
    else if (n.kind === 'pod') {
      const d = n.pod.def;
      if (n.pod.locked) { text = `${d.name} · LOCKED`; locked = true; }
      else if (n.pod.empty) text = `${d.name} · IN USE — OPEN ARMORY`;
      else text = `SUIT UP · ${d.name}`;
    }
  }
  if (!text && !elevOpen) text = shops?.prompt() || '';
  promptEl.box.classList.toggle('on', !!text);
  promptEl.box.classList.toggle('locked', locked);
  if (text) promptEl.box.querySelector('span').textContent = text;
  const R = tower.room && ROOMS[tower.room];
  const shopTag = !R && shops?.tag();
  promptEl.tag.classList.toggle('on', !!R || !!shopTag);
  if (R) promptEl.tag.textContent = `STARK TOWER · ${R.label} · L${R.floor}`;
  else if (shopTag) promptEl.tag.textContent = shopTag;
  if (!tower.cab && elevOpen) closeElevatorPanel();
}
function setupBayControls() {
  document.getElementById('bayAssemble').addEventListener('click', () => { audio.ui(700); bay.replay(); });
  document.getElementById('baySkip').addEventListener('click', () => { audio.ui(600); bay.skip(); });
  document.getElementById('bayView').addEventListener('click', () => { audio.ui(650); bay.cycleView(); });
  const sp = document.querySelectorAll('#bayBar [data-speed]');
  sp.forEach((b) => b.addEventListener('click', () => {
    audio.ui(620);
    bay.setSpeed(+b.dataset.speed);
    sp.forEach((o) => o.classList.toggle('on', o === b));
  }));
  // drag on the open (right) side of the menu to orbit, wheel to zoom
  let drag = null;
  menuEl.addEventListener('pointerdown', (e) => { if (bayActive && e.target === menuEl) { drag = { x: e.clientX, y: e.clientY }; menuEl.setPointerCapture(e.pointerId); } });
  menuEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    bay.orbit(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX; drag.y = e.clientY;
  });
  menuEl.addEventListener('pointerup', () => { drag = null; });
  menuEl.addEventListener('wheel', (e) => { if (bayActive && e.target === menuEl) bay.zoom(e.deltaY); }, { passive: true });
}
function setupModeHub() {
  document.getElementById('modeFree').addEventListener('click', () => {
    audio.init(); audio.ui(800);
    if (!suitUnlocked(selectedSuit)) selectedSuit = firstUnlocked();
    document.getElementById('frChosen').textContent = SUITS[selectedSuit].name;
    setMenuPanel('fr');
  });
  document.getElementById('modeArmory').addEventListener('click', () => { audio.init(); audio.ui(800); armorySel ||= SUITS[selectedSuit].id; setMenuPanel('ar'); });
  document.getElementById('modeStory').addEventListener('click', () => {
    audio.init(); audio.ui(900);
    state = 'story';
    wanted?.reset(); shops?.reset();
    jarvisVoice.stop();   // Free Roam JARVIS never talks over the Story dialogue
    hud.showScreen(null);
    story.enter();
  });
  document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => { audio.ui(500); setMenuPanel(null); }));
  refreshStoryTag();
  storySave.onChange(refreshStoryTag);
}
function refreshStoryTag() {
  const tag = document.getElementById('storyTag');
  tag.textContent = storySave.hasProgress ? 'CONTINUE' : 'NEW';
}

const ARMORY_EXTRA = [
  { id: 'mk1', name: 'MARK I', desc: 'Cave-forged iron prototype', story: 'im1-m3', req: 'Complete "Iron Man: Genesis — Mission 3"',
    stats: { maxSpeed: 2, boostSpeed: 0, maxHealth: 260, damage: 1.6, maxEnergy: 40 }, primary: 0x6a6660, secondary: 0x4a4440, note: 'Story-only armor. Ground combat: flamethrowers, one-shot rocket, haymaker punch. No sustained flight.' },
];
let armorySel = null;
function showArmoryInfo(e, unlocked, host = document.getElementById('armoryInfo'), loHost) {
  const st = e.stats;
  const bar = (label, v, max, txt) => `<div class="statRow"><span>${label}</span><div class="b"><i style="width:${Math.min(100, v / max * 100)}%"></i></div><span>${txt ?? Math.round(v)}</span></div>`;
  const gate = e.extra ? e.req : STORY_GATED[e.id]?.label;
  const ups = storySave.data.upgrades;
  const upTxt = (e.id === 'mk2' || e.id === 'mk3') && Object.keys(ups).length ? `<div class="ups">STORY UPGRADES: ${Object.entries(ups).map(([k, v]) => `${k.toUpperCase()} ${v}`).join(' · ')}</div>` : '';
  host.innerHTML = `<div class="nm">${e.name}</div><div>${e.desc}</div>
    ${unlocked ? '' : `<div class="req">🔒 ${gate}</div>`}
    ${bar('TOP SPEED', st.boostSpeed, 340, st.boostSpeed ? `${Math.round(st.boostSpeed * 3.6)}` : 'N/A')}
    ${bar('ARMOR', st.maxHealth, 260)}${bar('FIREPOWER', st.damage, 2, '×' + st.damage)}${bar('REACTOR', st.maxEnergy, 140)}
    ${e.note ? `<div class="ups">${e.note}</div>` : ''}${upTxt}`;
  renderLoadout(e, unlocked, loHost);
}
// Armory: pick the power for slot E and slot Q of the selected armor (compatible
// ones only). Saved per armor (combat/loadout.js, localStorage) and read by the
// AbilitySystem the next time that armor is worn.
function renderLoadout(e, unlocked, host = document.getElementById('armoryLoadout')) {
  host.innerHTML = '';
  if (e.extra) return;
  const def = SUITS[e.idx];
  const gate = STORY_GATED[def.id]?.label;
  const list = compatibleList(def.id);
  ['E', 'Q'].forEach((key, slot) => {
    const cur = loadout.get(def.id)[slot];
    const head = document.createElement('div');
    head.className = 'loHead';
    head.textContent = `${key} - POWER ${slot + 1}`;
    const row = document.createElement('div');
    row.className = 'loRow';
    const detail = document.createElement('div');
    detail.className = 'loDetail';
    const show = (id) => {
      const I = id ? abilityInfo(id, def) : null;
      detail.innerHTML = I
        ? `<b>${I.name}</b> - ${I.type}<br>${I.desc}<br><b>COOLDOWN</b> ${I.cooldown}s · <b>ENERGY</b> ${I.energy} · <b>DAMAGE</b> ${I.damage}<br><b>UNLOCK</b> ${unlocked ? 'unlocked with this armor' : `locked - ${gate || 'story'}`} · fits ${I.armors.map((a) => SUITS.find((x) => x.id === a)?.name || a).join(', ')}`
        : '<b>EMPTY</b> - no power in this slot.';
    };
    const chips = [];
    for (const id of [null, ...list]) {
      const I = id ? abilityInfo(id, def) : null;
      const chip = document.createElement('div');
      chip.className = `loChip${(cur || null) === id ? ' selected' : ''}${unlocked ? '' : ' ro'}`;
      chip.textContent = I ? I.short : 'NONE';
      chip.addEventListener('mouseenter', () => show(id));
      chip.addEventListener('mouseleave', () => show(loadout.get(def.id)[slot]));
      chip.addEventListener('click', () => {
        if (!unlocked) return;
        audio.ui(700);
        loadout.set(def.id, slot, id);
        renderLoadout(e, unlocked, host);   // the other slot may have swapped
      });
      chips.push(chip);
      row.appendChild(chip);
    }
    show(cur);
    host.append(head, row, detail);
  });
}
async function showMark1Showcase() {
  const { buildMark1 } = await import('./story/actors/mark1.js');
  if (showcase.suit) showcase.group.remove(showcase.suit.root);
  const p = buildMark1();
  if (bay && bayActive) { bay.showStatic(p.root, 'MARK I'); return; }
  showcase.suit = { root: p.root, assemble: null, arms: null };
  p.root.rotation.y = a0Face + Math.PI;
  showcase.assemble = 0;
  showcase.group.add(p.root);
}

function returnToHub() {
  wanted?.reset(); shops?.reset();
  state = 'menu';
  hud.showScreen('menuScreen');
  setMenuPanel(null);
  if (!suitUnlocked(selectedSuit)) selectedSuit = firstUnlocked();
  setShowcaseSuit(selectedSuit);
}

function buildQualityRow() {
  const btns = document.querySelectorAll('#qualityRow button');
  const sync = () => btns.forEach((b) => b.classList.toggle('on', b.dataset.q === quality.key));
  btns.forEach((b) => b.addEventListener('click', () => { quality.set(b.dataset.q); sync(); audio.ui(600); }));
  sync();
}

// preset settings owned by the gameplay systems (live, no reload)
function applyPresetExtras(p) {
  fx.setMaxLights(p.fxLights);
  fx.setBudget(p.particles ?? 1);
  traffic.setDensity(p.cars);
  crowd.setDensity(p.peds, p.crowdShadow !== false);
  setArmorClearcoat(p.clearcoat !== false);
  // armor tessellation: rebuild the worn and showcased suits at the new level
  if (setArmorDetail(p.armorDetail ?? 1)) {
    if (player?.suit) { const i = player.suitIndex; player.suitIndex = -1; player.switchSuit(i, true); }
    if (showcase.suit) setShowcaseSuit(selectedSuit);
  }
  // the holographic canvas redraws at the preset's rate (markers stay
  // per-frame: they track the 3D view)
  hud.holoPeriod = 1 / (p.hudHz || 30);
}

settings.on((k) => { if (k === 'resScale') { dynScale = 1; pausedFrames = 0; applyDynScale(); } });
initSettingsUI();

quality.onChange((p) => {
  dynScale = 1;
  pausedFrames = 0;
  buildComposer();
  env.applyQuality(p);
  renderer.shadowMap.enabled = p.shadows;
  applyPresetExtras(p);
  scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  hud.jarvis?.(`Render profile: ${p.label}.`);
});

function spawnAmbientDrones() {
  for (let i = 0; i < 4; i++) {
    const a = Math.random() * Math.PI * 2;
    enemies.spawnDrone(new THREE.Vector3(
      Math.cos(a) * (500 + Math.random() * 300),
      120 + Math.random() * 100,
      Math.sin(a) * (500 + Math.random() * 300)
    ));
  }
}

async function launch() {
  if (state !== 'menu') return;
  audio.init();
  if (bay?.busy) bay.skip();
  leaveBay();
  disposeHall();
  state = 'boot';
  hud.showScreen(null);
  showcase.group.visible = false;
  player.group.visible = true;
  player.switchSuit(selectedSuit, true);
  hud.setSuit(player.def.name);
  tower.setWardrobe(selectedSuit, suitUnlocked);
  audio.reactorBoot();
  const warm = warmCombatShaders();   // compiles under the boot animation
  await hud.bootSequence(player.def.name);
  await warm;
  state = 'playing';
  wanted?.reset(); shops?.reset();
  hud.setActive(true);
  audio.hudOn();
  input.requestLock();
  spawnAmbientDrones();
  hud.jarvis('All systems online. Welcome back, sir.');
  setTimeout(() => hud.jarvis('Press L when you are ready for a mission.'), 3500);
}

// The pooled combat effects (bolts, unibeam, lasers, missiles, sparks, rings...)
// sit hidden until the first shot, and compile() only walks visible objects,
// so each one used to compile mid-fight: 100-400 ms stalls per effect on the
// iGPU. Compile them with the live scene (suit + its light in place: a
// different light count is a different program) while the boot plays.
let warmBusy = false;
async function warmCombatShaders() {
  if (warmBusy || !composer) return;
  warmBusy = true;
  void weapons.abilities.pools;   // E/Q effect pools are otherwise built on the first press
  const hidden = [];
  // never un-hide a group that carries lights (showcase spots, tower rig): the
  // light count is part of every program key, so that would compile the wrong variants
  const hasLight = (o) => { let l = false; o.traverse((c) => { if (c.isLight) l = true; }); return l; };
  scene.traverse((o) => { if (!o.visible && !hasLight(o)) { hidden.push(o); o.visible = true; } });
  const rt0 = renderer.getRenderTarget();
  let pending = null;
  try {
    renderer.setRenderTarget(composer.renderTarget1);
    // visibility is read only in the synchronous part: restore before any frame renders
    pending = renderer.compileAsync ? renderer.compileAsync(scene, camera) : renderer.compile(scene, camera);
  } catch { /* falls back to compiling on first use */ } finally {
    for (const o of hidden) o.visible = false;
    renderer.setRenderTarget(rt0);
  }
  try { await pending; } catch { /* idem */ } finally { warmBusy = false; }
}

function pause() {
  if (state !== 'playing') return;
  state = 'paused';
  hud.showScreen('pauseScreen');
  input.releaseLock();
  audio.setThruster(0);
}

function resume() {
  if (state !== 'paused') return;
  state = 'playing';
  hud.showScreen(null);
  input.requestLock();
}

function quitToMenu() {
  if (state === 'suitup' || state === 'suitup-out') return;
  armoryEl.ov.classList.remove('on');
  closeElevatorPanel();
  promptEl.box.classList.remove('on');
  promptEl.tag.classList.remove('on');
  tower.reset(player);
  state = 'menu';
  hud.showScreen('menuScreen');
  setMenuPanel(null);
  hud.setActive(false);
  living?.suspend();
  acts?.suspend();
  wanted?.reset(); shops?.reset();
  enemies.clearAll();
  player.respawn();
  player.group.visible = false;
  showcase.group.visible = true;
  audio.setThruster(0);
}

document.getElementById('launchBtn').addEventListener('click', launch);
renderer.domElement.addEventListener('click', () => {
  if (state === 'story') story.clickCanvas();
  else if (state === 'playing' && !input.locked && !living?.map.open) input.requestLock();
});
document.getElementById('resumeBtn').addEventListener('click', resume);
document.getElementById('quitBtn').addEventListener('click', quitToMenu);
document.getElementById('respawnBtn').addEventListener('click', () => {
  wanted?.reset(); shops?.reset();
  player.respawn();
  state = 'playing';
  hud.showScreen(null);
  input.requestLock();
  hud.jarvis('Suit rebooted. Try to keep this one intact, sir.');
});

input.onKeyPress = (code) => {
  if (state === 'story') { story.key(code); return; }
  if (state === 'menu' && menuArmorKey(code)) return;
  if (state === 'armory') {
    if (code === 'KeyA' || code === 'ArrowLeft') armoryStep(-1);
    else if (code === 'KeyD' || code === 'ArrowRight') armoryStep(1);
    else if (code === 'KeyE' || code === 'Enter' || code === 'Space') confirmArmory();
    else if (code === 'KeyQ' || code === 'Backspace') closeArmory();
    return;
  }
  if (state === 'suitup') {
    if ((code === 'Space' || code === 'Enter' || code === 'KeyE') && bay?.busy) bay.skip();
    return;
  }
  if (state === 'playing' && elevOpen) {
    const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(code);
    if (i >= 0 && FLOOR_ORDER[i] !== tower.room) { closeElevatorPanel(); tower.ride(FLOOR_ORDER[i], player); return; }
    if (code === 'KeyE' || code === 'Escape') closeElevatorPanel();
    if (code !== 'Escape') return;
  }
  if (state === 'playing') {
    if (code === 'KeyE' && !elevOpen && shops?.interact()) return;   // shop doors, counters, staff, TVs
    if (acts?.key(code)) return;   // Stark Database (F2), run cancel (K)
    const mapWas = !!living?.map.open;
    if (code === 'KeyM' && missions.open) missions.toggleCatalog(false);
    if (living?.key(code)) {   // map (M) / call answers (U, I)
      if (mapWas && !living.map.open) input.requestLock();   // map closed: take the mouse back (keydown is a user gesture)
      return;
    }
    if (missions.key(code)) return;   // L mission catalog: arrows pick, Enter accepts
    if (code === 'KeyE' && player.indoors && towerInteract()) return;
    if (code === 'KeyP' || code === 'Escape') { pause(); return; }
    if (living && code === 'KeyN') living.trackNext();
    if (living && code === 'KeyK') living.abandonTracked();
    if (code === 'KeyV') player.firstPerson = !player.firstPerson;
    if (code === 'KeyH' && !player.firstPerson && !player.toggleHelmet()) hud.jarvis('Faceplate stays sealed in flight, sir.');
    // Q is ability slot 2 (weapons.js); the conventional dodge no longer exists
    if (code === 'KeyT') { env.advanceTime(2); hud.jarvis(`Local time ${env.timeLabel}.`); }
    if (code === 'KeyY') { const w = env.nextWeather(); hud.jarvis(`Weather systems: ${w.toLowerCase()}.`); }
    if (code === 'KeyO') quality.cycle();
    const digit = SUIT_KEYS.indexOf(code);
    if (digit >= 0 && digit < SUITS.length && !suitUnlocked(digit)) {
      hud.jarvis(`${SUITS[digit].name} is locked. ${STORY_GATED[SUITS[digit].id]?.label || ''}.`);
    } else if (digit >= 0 && digit < SUITS.length) {
      player.switchSuit(digit);
      hud.setSuit(player.def.name);
      tower.setWardrobe(digit, suitUnlocked);
      hud.jarvis(`${player.def.name} armor engaged.`);
    }
  } else if (state === 'paused' && (code === 'KeyP' || code === 'Escape')) {
    resume();
  }
};

input.onLockChange = (locked) => {
  if (state === 'story') { story.lockChanged(locked); return; }
  if (!locked && state === 'armory') { closeArmory(); pause(); return; }
  if (!locked && state === 'playing' && !living?.map.open) pause();   // the map (M) frees the mouse without pausing
};

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
let elapsed = 0;
let lowEnergyWarned = false;
const zeroVel = new THREE.Vector3();
const fpsHist = [];
let fpsAvg = 60, dynTimer = 0;
const _ray = new THREE.Vector3();
const _rayO = new THREE.Vector3(), _rayD = new THREE.Vector3(), _up1 = new THREE.Vector3(0, 1, 0);
// radar list: mission markers + up to 20 live enemies, rebuilt in place
const _radar = [], _radarPool = [];
function radarMarkers(markers) {
  _radar.length = 0;
  for (let i = 0; i < markers.length; i++) _radar.push(markers[i]);
  let n = 0;
  for (const e of enemies.list) {
    if (!e.alive) continue;
    const m = _radarPool[n] || (_radarPool[n] = { position: null, type: 'enemy', label: '' });
    m.position = e.position; m.label = e.label;
    _radar.push(m);
    if (++n >= 20) break;
  }
  return _radar;
}

const a0Face = -Math.PI * 0.62;
function updateMenuCamera(dt) {
  elapsed += dt;
  const t = elapsed * 0.14;
  const sScale = SUITS[selectedSuit].stats.scale;
  const P = showcase.pos;
  // suit forward is -Z: face the camera (a + PI) with a slow idle sway
  if (showcase.suit) showcase.suit.root.rotation.y = a0Face + Math.PI + Math.sin(elapsed * 0.2) * 0.35;
  const r = 9.5 * (0.6 + sScale * 0.4);   // long lens hero shot
  // the pad cantilevers off the tower's north face: orbit its open side so
  // the skyline (not the tower glass) fills the background
  const a = -Math.PI * 0.62 + Math.sin(t) * 0.55;
  // low heroic angle from just off the pad edge: the suit stands against the skyline
  camera.position.set(P.x + Math.sin(a) * r, P.y + (0.95 + Math.sin(elapsed * 0.31) * 0.12) * sScale, P.z + Math.cos(a) * r);
  camera.lookAt(P.x, P.y + 1.05 * sScale, P.z);
  camera.translateX(-1.6 * sScale);
  if (camera.fov !== 26) { camera.fov = 26; camera.updateProjectionMatrix(); }
  if (showcase.assemble && showcase.suit) {
    showcase.assemble = Math.min(1, showcase.assemble + dt * 0.8);
    showcase.suit.assemble.uAsm.value = showcase.assemble;
    showcase.suit.reactor.getWorldPosition(showcase.suit.assemble.uAsmCenter.value);
    if (showcase.assemble >= 1) showcase.assemble = 0;
  }
}

function simulateCity(dt) {
  world.update(dt, elapsed, camera);
  traffic.update(dt, camera, elapsed);
  crowd.update(dt, camera);
  heli.update(dt, camera);
}

const FREE_ROAM_STATES = new Set(['boot', 'playing', 'paused', 'armory', 'suitup', 'suitup-out', 'dead']);
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (state === 'loading') return;
  if (state === 'menu' && !jarvisVoice.worker && performance.now() > 4000) jarvisVoice.prepare();   // fetch the neural voice early
  music.update(dt, FREE_ROAM_STATES.has(state));   // Free Roam background playlist
  menuMusic.update(dt, state === 'menu');          // main menu theme (loop)

  // frame-rate guard: scale resolution down when the GPU can't keep up
  fpsHist.push(dt); if (fpsHist.length > 60) fpsHist.shift();
  fpsAvg = fpsHist.length / fpsHist.reduce((a, b) => a + b, 0);
  dynTimer += dt;
  if (dynResOn && dynTimer > 3 && (state === 'playing' || (state === 'story' && story.rendering))) {
    dynTimer = 0;
    if (fpsAvg < 38 && dynScale > 0.6) { dynScale = Math.max(0.6, dynScale - 0.1); applyDynScale(); }
    else if (fpsAvg > 57 && dynScale < 1) { dynScale = Math.min(1, dynScale + 0.1); applyDynScale(); }
  }

  if (state === 'story' && story.rendering) {
    story.update(dt);
    const hints = story.mission?.gradeHints;
    elapsed += dt;
    grade.uniforms.uTime.value = elapsed;
    grade.uniforms.uHud.value = hints?.hud && !story.cine.active ? hints.hud : 0;
    grade.uniforms.uBoost.value = THREE.MathUtils.lerp(grade.uniforms.uBoost.value, hints?.boost || 0, Math.min(1, dt * 3));
    grade.uniforms.uDamage.value = THREE.MathUtils.lerp(grade.uniforms.uDamage.value, hints?.damage || 0, dt * 2);
    grade.uniforms.uRain.value = 0;
    composer.render();
    return;
  }

  if (state === 'menu' && hallActive && hall) {
    elapsed += dt;
    bloom.strength = 0.5; bloom.threshold = 0.85;
    hall.update(dt);
    grade.uniforms.uTime.value = elapsed;
    grade.uniforms.uBoost.value = 0;
    grade.uniforms.uRain.value = 0;
    grade.uniforms.uHud.value = 0;
    composer.render();
    return;
  }

  if (state === 'menu' && bayActive) {
    // the workshop is its own small scene: the city is not simulated
    elapsed += dt;
    bloom.strength = 0.3; bloom.threshold = 1.05;
    bay.update(dt);
    grade.uniforms.uTime.value = elapsed;
    grade.uniforms.uBoost.value = 0;
    grade.uniforms.uRain.value = 0;
    grade.uniforms.uHud.value = 0;
    composer.render();
    return;
  }

  if (state === 'menu' || state === 'boot' || state === 'story') {
    bloom.strength = 0.42; bloom.threshold = 0.9;
    updateMenuCamera(dt);
    env.update(dt, camera, zeroVel);
    // menus: the city behind the showcase is a still backdrop (no traffic,
    // crowd or helicopter simulation); only the camera-driven LOD updates
    world.update(dt, elapsed, camera);
    fx.update(dt, camera);
    grade.uniforms.uTime.value = elapsed;
    grade.uniforms.uBoost.value = 0;
    grade.uniforms.uRain.value = 0;
    grade.uniforms.uHud.value = 0;
    composer.render();
    return;
  }

  if (state === 'paused') {
    // nothing moves while paused: once the frame is presented the canvas
    // keeps showing it, so stop re-rendering the identical image
    if (pausedFrames < 2) { pausedFrames++; composer.render(); }
    return;
  }
  pausedFrames = 0;

  // the assembly runs in the gantry close-up; the city keeps living
  if (state === 'suitup' || state === 'suitup-out') {
    elapsed += dt;
    if (view.scene === bay.scene) {
      bloom.strength = 0.3; bloom.threshold = 1.05;
      bay.update(dt);
      if (state === 'suitup' && bay.state === 'done' && (suitupDoneT += dt) > 1.4) finishSuitUp();
    }
    env.update(dt, camera, zeroVel);
    // the gantry close-up hides the city: it resumes when the view returns
    if (view.scene !== bay.scene) {
      simulateCity(dt);
      fx.update(dt, camera);
    }
    grade.uniforms.uTime.value = elapsed;
    grade.uniforms.uBoost.value = 0; grade.uniforms.uRain.value = 0; grade.uniforms.uHud.value = 0;
    composer.render();
    return;
  }

  elapsed += dt;
  const armory = state === 'armory';
  // frozen controls during an elevator ride, the armory menu or an open panel
  const ctl = armory || tower.busy || elevOpen || acts?.blocking ? NO_INPUT : input;
  env.update(dt, camera, player.camVel);
  player.update(dt, ctl);
  weapons.update(dt, ctl);
  enemies.update(dt, elapsed);
  missions.update(dt);
  living?.update(dt);
  acts?.update(dt);
  heroes?.update(dt);
  wanted?.update(dt);
  havoc.update(dt, player);
  // the armory menu freezes the city outside the hangar (still backdrop)
  if (armory) world.update(dt, elapsed, camera); else simulateCity(dt);
  tower.update(dt, player, camera);
  shops.update(dt, state === 'playing' && !tower.busy);
  if (armory) updateArmoryCamera(dt);
  updateTowerHud();
  fx.update(dt, camera);

  // ---- audio: listener + ambience mix ----
  audio.updateListener(camera);
  const groundY = world.groundHeight(player.position.x, player.position.z);
  const combat = enemies.list.some((e) => e.alive && e.position.distanceTo(player.position) < 400) ? 1 : 0;
  if (combat && missions.active) traffic.alarm = 1;
  audio.updateAmbience(dt, {
    altitude: player.position.y - groundY,
    traffic: traffic.densityNear(player.position),
    crowd: Math.min(1, (crowd.localCount || 0) / 20),
    rain: env.cur.rain,
    combat,
  });

  // ---- HUD ----
  const stats = player.def.stats;
  hud.setVitals(player.health, stats.maxHealth, player.energy, stats.maxEnergy);
  const mode = player.dead ? 'OFFLINE'
    : player.grounded ? 'SURFACE'
    : player.boosting ? 'SUPERSONIC'
    : player.speed > 25 ? 'FLIGHT' : 'HOVER';
  hud.setFlight(player.speed, Math.max(0, player.position.y - groundY), mode, player.boosting);
  hud.setCombat(weapons.status());
  let markers = living ? living.markers(missions.markers()) : missions.markers();
  if (acts) markers = acts.markers(markers);
  if (wanted?.level) markers = wanted.markers(markers);
  hud.updateMarkers(camera, markers, player.position);
  const radar = radarMarkers(markers);
  hud.drawHolo({
    yaw: player.yaw, pitch: player.pitch, speed: player.speed, alt: player.position.y,
    throttle: player.throttle, energy: player.energy / stats.maxEnergy, health: player.health / stats.maxHealth,
    boosting: player.boosting, mode, markers: radar, camera, playerPos: player.position,
    timeLabel: env.timeLabel, period: env.periodLabel, weather: env.weather.label, dt,
    quality: PRESETS[quality.key].label, fps: fpsAvg,
  });

  // system alerts
  if (!player.grounded && player.position.y - groundY < 25 && player.speed > 90) hud.alert('ALTITUDE LOW', 'warn', 1);
  if (player.boosting) {
    camera.getWorldDirection(_ray);
    const hit = world.raycast(_rayO.copy(player.position).add(_up1), _rayD.copy(player.velocity).normalize(), 140, 4);
    if (hit !== null) hud.alert('COLLISION WARNING', 'crit', 0.6);
  }
  if (player.health / stats.maxHealth < 0.25 && !player.dead) hud.alert('ARMOR INTEGRITY CRITICAL', 'crit', 1);
  if (env.weatherKey === 'storm' && ENV.uLightning.value > 0.5) hud.alert('ELECTRICAL ACTIVITY', 'warn', 2);

  // FOV kick + radial blur while boosting, speed-scaled distortion
  const targetFov = (player.boosting ? 92 : 75 + Math.min(6, player.speed / 30)) + (player.camFovExtra || 0);
  if (!armory) camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 4));
  camera.updateProjectionMatrix();
  grade.uniforms.uTime.value = elapsed;
  grade.uniforms.uHud.value = armory ? 0 : 1;
  grade.uniforms.uBoost.value = THREE.MathUtils.lerp(grade.uniforms.uBoost.value, player.boosting ? 1 : player.coastFx, Math.min(1, dt * 3));
  // raindrops on the visor: only in first person or when flying through rain
  grade.uniforms.uRain.value = THREE.MathUtils.lerp(grade.uniforms.uRain.value, env.cur.rain * (player.firstPerson ? 1 : 0.35), dt);
  grade.uniforms.uDamage.value = THREE.MathUtils.lerp(grade.uniforms.uDamage.value, Math.max(0, 1 - player.health / stats.maxHealth - 0.5) * 2, dt * 2);

  if (player.energy < 15 && !lowEnergyWarned) {
    lowEnergyWarned = true;
    audio.warning();
    hud.alert('REACTOR POWER CRITICAL', 'crit', 3);
    hud.jarvis('Reactor power critical, sir.');
  }
  if (player.energy > 30) lowEnergyWarned = false;

  if (player.dead && (state === 'playing' || armory)) {
    deathDelay += dt;
    if (deathDelay > 1.6) {
      deathDelay = 0;
      state = 'dead';
      hud.setDeathQuote(DEATH_QUOTES[Math.floor(Math.random() * DEATH_QUOTES.length)]);
      hud.showScreen('deathScreen');
      input.releaseLock();
    }
  }

  composer.render();
}

boot().then(frame).catch((e) => {
  console.error(e);
  loadLabel.textContent = 'BOOT FAILURE: ' + e.message;
});

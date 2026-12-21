import * as THREE from 'three';
import { StoryUI } from './ui.js';
import { Dialogue } from './dialogue.js';
import { Cinema } from './cinema.js';
import { save } from './save.js';
import { SAGAS, ARCS, findMission, missionUnlocked } from './campaign.js';
import { ABORT } from './sched.js';
import { music } from './sfx.js';
import { audio } from '../audio.js';
import { snapshotEnv, restoreEnv } from './stage.js';

// ---------------------------------------------------------------------------
// Story Mode runtime. Lives beside Free Roam: main.js hands it the renderer,
// input and a setView(scene, camera) hook; while a mission runs the composer
// renders the mission's own scene, and leaving restores the city untouched.
//
// Flow: chapter select -> loading card -> mission.build() -> mission.run()
//       -> complete (save, unlocks, next) | fail (retry from checkpoint)
// ---------------------------------------------------------------------------
export class StoryMode {
  constructor({ renderer, input, quality, setView, onExit, hud, free }) {
    this.free = free;   // Free Roam city systems (city missions reuse them)
    this.renderer = renderer;
    this.input = input;
    this.quality = quality;
    this.setView = setView;
    this.onExit = onExit;
    this.hud = hud;
    this.save = save;
    this.ui = new StoryUI();
    this.dialogue = new Dialogue(this.ui);
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 6000);
    this.cine = new Cinema(this.camera, this.ui);
    this.mission = null;
    this.state = 'off';   // off | select | loading | playing | paused | failed | ended
    this.selectedArc = 'im1';
    this.loadToken = 0;
    this._buildSelect();
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    });
  }

  get active() { return this.state !== 'off'; }
  get rendering() { return !!this.mission && ['playing', 'paused', 'failed', 'ended'].includes(this.state); }

  // ======================= chapter select =======================
  _buildSelect() {
    const el = document.createElement('div');
    el.id = 'storySelect';
    el.className = 'sScreen';
    el.innerHTML = `
      <div class="col left">
        <div class="head">STORY MODE</div>
        <h1>THE STARK CHRONICLES</h1>
        <div id="sagaList"></div>
        <button class="sBtn" id="storyBack">◂ BACK</button>
        <div id="storyMeta"></div>
      </div>
      <div class="col right"><div id="arcDetail"></div></div>`;
    document.body.appendChild(el);
    this.selectEl = el;
    el.querySelector('#storyBack').addEventListener('click', () => { audio.ui(500); this.exit(); });
  }

  _renderSelect() {
    const list = this.selectEl.querySelector('#sagaList');
    list.innerHTML = '';
    for (const saga of SAGAS) {
      const s = document.createElement('div');
      s.className = 'saga';
      s.innerHTML = `<div class="st">${saga.title} — ${saga.name}</div>`;
      for (const id of saga.arcs) {
        const arc = ARCS[id];
        const done = arc.missions.filter((m) => save.isCompleted(m.id)).length;
        const c = document.createElement('div');
        c.className = `arcCard${arc.planned ? ' planned' : ''}${id === this.selectedArc ? ' sel' : ''}`;
        c.innerHTML = `<div class="n">${arc.num}</div><div><div class="t">${arc.title}</div><div class="y">${arc.film.toUpperCase()} · ${arc.year}</div></div>
          <div class="p">${arc.planned ? 'IN DEVELOPMENT' : `${done}/${arc.missions.length}`}</div>`;
        c.addEventListener('click', () => { this.selectedArc = id; audio.ui(800); this._renderSelect(); });
        s.appendChild(c);
      }
      list.appendChild(s);
    }
    const arc = ARCS[this.selectedArc];
    const D = this.selectEl.querySelector('#arcDetail');
    if (arc.planned) {
      D.innerHTML = `<div class="film">CHAPTER ${arc.num} · ${arc.film.toUpperCase()} (${arc.year})</div><h2>${arc.title}</h2>
        <div class="planNote">This chapter is part of the campaign roadmap and is not playable yet. Its missions plug into the same Story Mode runtime as <b>Iron Man: Genesis</b> when they are built.</div>`;
    } else {
      const cur = save.data.current && findMission(save.data.current);
      const canContinue = cur && cur.arc.id === arc.id;
      D.innerHTML = `<div class="film">CHAPTER ${arc.num} · ${arc.film.toUpperCase()} (${arc.year})</div><h2>${arc.title}</h2>
        <div class="blurb">${arc.blurb}</div>
        <div class="actions">
          ${canContinue ? `<button class="sBtn primary" id="arcContinue">CONTINUE · M${cur.mission.num} ${cur.mission.title}${save.data.checkpoint ? ' (CHECKPOINT)' : ''}</button>` : ''}
          <button class="sBtn ${canContinue ? '' : 'primary'}" id="arcNew">${save.isCompleted(arc.missions[0].id) || canContinue ? 'RESTART CHAPTER' : 'BEGIN'}</button>
        </div>
        <div class="mList"></div>`;
      const ml = D.querySelector('.mList');
      arc.missions.forEach((m, i) => {
        const unlocked = missionUnlocked(save, arc, i);
        const card = document.createElement('div');
        card.className = `mCard${unlocked ? '' : ' locked'}`;
        card.innerHTML = `<div class="k">MISSION ${m.num}</div><div class="t">${m.title}</div><div class="w">${m.where}</div>
          ${save.isCompleted(m.id) ? '<div class="ok">✓ DONE</div>' : (save.data.current === m.id ? '<div class="cur">● CURRENT</div>' : '')}`;
        if (unlocked) card.addEventListener('click', () => this.startMission(m.id, null));
        ml.appendChild(card);
      });
      D.querySelector('#arcContinue')?.addEventListener('click', () => this.startMission(cur.mission.id, save.checkpointFor(cur.mission.id)));
      D.querySelector('#arcNew').addEventListener('click', () => this.startMission(arc.missions[0].id, null));
    }
    const mins = Math.round(save.data.playTime / 60);
    this.selectEl.querySelector('#storyMeta').innerHTML =
      `PROGRESS AUTOSAVED · ${save.data.completed.length} MISSIONS · ${mins} MIN PLAYED · R&D ${save.data.rnd}<br>
       VOICE <a href="#" id="voiceToggle" style="color:var(--story-amber)">${this.dialogue.enabled ? 'ON' : 'OFF'}</a>`;
    this.selectEl.querySelector('#voiceToggle').addEventListener('click', (e) => {
      e.preventDefault(); this.dialogue.setVoice(!this.dialogue.enabled); this._renderSelect();
    });
  }

  enter() {
    audio.init();
    this.state = 'select';
    this._renderSelect();
    this.selectEl.classList.add('active');
  }

  exit() {
    this._teardown();
    this.selectEl.classList.remove('active');
    this.state = 'off';
    music.stop();
    this.onExit?.();
  }

  backToSelect() {
    this._teardown();
    this.state = 'select';
    this._renderSelect();
    this.selectEl.classList.add('active');
    music.stop();
  }

  _teardown() {
    this.loadToken++;
    if (this.mission) {
      this.mission.dispose();
      this.mission = null;
    }
    this.dialogue.stop();
    this.ui.hideAll();
    this.hud?.setActive(false);
    this.hud?.hideBoss();
    document.getElementById('hud')?.classList.remove('storySuit');
    this.input.releaseLock();
    audio.setThruster(0);
    if (this.envSnap) { restoreEnv(this.envSnap); this.envSnap = null; }
    this.setView(null);
  }

  // ======================= missions =======================
  async startMission(id, checkpoint) {
    const found = findMission(id);
    if (!found) return;
    audio.init();
    audio.ui(900);
    this._teardown();
    this.selectEl.classList.remove('active');
    this.state = 'loading';
    const token = ++this.loadToken;
    const { arc, mission: def } = found;
    this.ui.setFade(1);
    this.ui.titleCard(`${arc.title} · MISSION ${def.num}`, def.title, def.where);
    save.startMission(id);
    if (checkpoint) save.setCheckpoint(id, checkpoint);
    try {
      const mod = await def.load();
      if (token !== this.loadToken) return;
      const M = mod.default;
      const m = new M(this, def);
      this.mission = m;
      this.envSnap = snapshotEnv();
      await m.build();
      if (token !== this.loadToken) { m.dispose(); return; }
      // compile shaders behind the title card so the first frames don't hitch
      try { if (this.renderer.compileAsync) await this.renderer.compileAsync(m.scene, this.camera); } catch { /* compile lazily */ }
      if (token !== this.loadToken) { m.dispose(); return; }
      this.setView(m.scene, this.camera);
      this.ui.show(true);
      this.ui.mission(`${arc.title} · M${def.num}`, def.title);
      this.ui.clearObjectives();
      this.state = 'playing';
      this.ui.hideCard();
      const cp = checkpoint && m.checkpoints.includes(checkpoint) ? checkpoint : m.checkpoints[0];
      this._runScript(m, cp, def, arc);
    } catch (e) {
      console.error(e);
      this.ui.titleCard('MISSION FAILED TO LOAD', def.title, String(e.message || e));
      setTimeout(() => { if (token === this.loadToken) this.backToSelect(); }, 4000);
    }
  }

  async _runScript(m, cp, def, arc) {
    try {
      await m.run(cp);
      if (m !== this.mission || m.failed) return;
      this._complete(def, arc);
    } catch (e) {
      if (e === ABORT) return;
      console.error(e);
      if (m === this.mission) this.missionFailed('Mission script error: ' + (e.message || e));
    }
  }

  missionFailed(reason) {
    if (this.state !== 'playing') return;
    const m = this.mission;
    this.state = 'failed';
    m.sched.abort();
    this.dialogue.stop();
    this.input.releaseLock();
    audio.setThruster(0);
    const cp = save.checkpointFor(m.def.id);
    this.ui.fail.innerHTML = `<div class="k">MISSION FAILED</div><h1>${m.def.title}</h1><div class="s">${reason}</div>
      <div><button class="sBtn primary" id="fRetry">${cp ? 'RETRY FROM CHECKPOINT' : 'RETRY'}</button>
      <button class="sBtn" id="fRestart">RESTART MISSION</button><button class="sBtn" id="fQuit">CHAPTER SELECT</button></div>`;
    this.ui.screen('fail');
    this.ui.fail.querySelector('#fRetry').onclick = () => this.startMission(m.def.id, cp);
    this.ui.fail.querySelector('#fRestart').onclick = () => { save.setCheckpoint(m.def.id, null); this.startMission(m.def.id, null); };
    this.ui.fail.querySelector('#fQuit').onclick = () => this.backToSelect();
  }

  _complete(def, arc) {
    const found = findMission(def.id);
    const next = found.next;
    const first = !save.isCompleted(def.id);
    save.completeMission(def.id, next ? next.id : null, def.rnd || 0);
    const rewards = [];
    if (def.reward?.suit && save.unlockSuit(def.reward.suit)) {
      rewards.push(`${def.reward.suit === 'mk3' ? 'MARK III' : def.reward.suit === 'mk2' ? 'MARK II' : def.reward.suit.toUpperCase()} UNLOCKED IN FREE ROAM & ARMORY`);
    }
    if (first && def.rnd) rewards.push(`+${def.rnd} R&D POINTS`);
    this.state = 'ended';
    this.input.releaseLock();
    audio.missionComplete?.();
    const lastOfArc = !next;
    if (lastOfArc && this.mission?.wantsCredits !== false) {
      this.rollCredits(arc, rewards);
      return;
    }
    this.ui.end.innerHTML = `<div class="k">MISSION COMPLETE</div><h1>${def.title}</h1>
      <div class="s">${this.mission?.summary || ''}</div>
      ${rewards.map((r) => `<div class="rw">${r}</div>`).join('')}
      <div><button class="sBtn primary" id="eNext">NEXT · ${next.title}</button><button class="sBtn" id="eQuit">CHAPTER SELECT</button></div>`;
    this.ui.screen('end');
    this.ui.end.querySelector('#eNext').onclick = () => this.startMission(next.id, null);
    this.ui.end.querySelector('#eQuit').onclick = () => this.backToSelect();
  }

  rollCredits(arc, rewards) {
    const C = this.ui.credits;
    const R = (a, b) => `<div class="r"><b>${a}</b>${b}</div>`;
    if (arc.credits) {
      const K = arc.credits;
      C.innerHTML = `<div class="roll">
      <h2>${arc.title}</h2><div class="r">CHAPTER ${arc.num} COMPLETE</div>
      ${rewards.map((r) => `<div class="r" style="color:#7dffa8">${r}</div>`).join('')}
      <div class="gap"></div>
      ${K.cast.map(([a, b]) => R(a, b)).join('')}
      <div class="gap"></div>
      ${R('ARMOR', K.armor)}${R('LOCATIONS', K.places)}
      <div class="gap"></div>
      ${R('A FAN-MADE CAMPAIGN', 'Iron Man: Legion Protocol')}
      ${R('ALL MODELS, AUDIO & MUSIC', 'Procedurally generated in-engine')}
      <div class="gap"></div>
      <div class="r">${K.next}</div>
      <div class="gap"></div><div class="gap"></div>
      <div><button class="sBtn primary" id="cDone">CHAPTER SELECT</button></div>
    </div>`;
    } else C.innerHTML = `<div class="roll">
      <h2>${arc.title}</h2><div class="r">CHAPTER ${arc.num} COMPLETE</div>
      ${rewards.map((r) => `<div class="r" style="color:#7dffa8">${r}</div>`).join('')}
      <div class="gap"></div>
      ${R('TONY STARK', 'Engineer · Captive · Iron Man')}${R('HO YINSEN', 'Surgeon · Ally')}${R('VIRGINIA "PEPPER" POTTS', 'Assistant')}
      ${R('JAMES RHODES', 'Liaison, U.S. Air Force')}${R('J.A.R.V.I.S.', 'Just A Rather Very Intelligent System')}${R('OBADIAH STANE', 'Iron Monger')}
      <div class="gap"></div>
      ${R('ARMOR', 'Mark I · Mark II · Mark III')}${R('LOCATIONS', 'Kunar Province · The Caves · Malibu · Gulmira-style village · Stark Industries')}
      <div class="gap"></div>
      ${R('A FAN-MADE CAMPAIGN', 'Iron Man: Legion Protocol')}
      ${R('ALL MODELS, AUDIO & MUSIC', 'Procedurally generated in-engine')}
      <div class="gap"></div>
      <h2>CHAPTER 2</h2><div class="r">IRON MAN 2: OVERLOAD — NOW PLAYABLE</div>
      <div class="gap"></div><div class="gap"></div>
      <div><button class="sBtn primary" id="cDone">CHAPTER SELECT</button></div>
    </div>`;
    this.ui.screen('credits');
    const roll = C.querySelector('.roll');
    const t0 = performance.now();
    const step = () => {
      if (!C.classList.contains('active')) return;
      const t = (performance.now() - t0) / 1000;
      const H = roll.offsetHeight + window.innerHeight;
      const y = Math.min(t * 55, H - window.innerHeight * 0.4);
      roll.style.transform = `translateY(${-y}px)`;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    music.play('heroic');
    C.querySelector('#cDone').onclick = () => this.backToSelect();
  }

  // ======================= pause =======================
  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.dialogue.pause(true);
    this.input.releaseLock();
    audio.setThruster(0);
    const m = this.mission;
    const cp = save.checkpointFor(m.def.id);
    this.ui.pause.innerHTML = `<div class="k">${m.def.title}</div><h1>PAUSED</h1>
      <div><button class="sBtn primary" id="pRes">RESUME</button>
      <button class="sBtn" id="pCp">${cp ? 'RESTART FROM CHECKPOINT' : 'RESTART MISSION'}</button>
      <button class="sBtn" id="pQuit">CHAPTER SELECT</button><button class="sBtn" id="pHub">MAIN MENU</button></div>
      <div class="help">WASD move · MOUSE look · SHIFT sprint/boost · E interact · LMB/RMB weapons<br>
      HOLD ENTER fast-forward cutscenes · SPACE skip dialogue line · ESC pause · VOICE <a href="#" id="pVoice" style="color:var(--story-amber)">${this.dialogue.enabled ? 'ON' : 'OFF'}</a></div>`;
    this.ui.screen('pause');
    const P = this.ui.pause;
    P.querySelector('#pRes').onclick = () => this.resume();
    P.querySelector('#pCp').onclick = () => this.startMission(m.def.id, cp);
    P.querySelector('#pQuit').onclick = () => this.backToSelect();
    P.querySelector('#pHub').onclick = () => this.exit();
    P.querySelector('#pVoice').onclick = (e) => { e.preventDefault(); this.dialogue.setVoice(!this.dialogue.enabled); e.target.textContent = this.dialogue.enabled ? 'ON' : 'OFF'; };
  }

  resume() {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.ui.screen(null);
    this.dialogue.pause(false);
    if (this.mission?.wantsLock) this.input.requestLock();
  }

  // ======================= input / frame =======================
  key(code) {
    if (this.state === 'playing') {
      if (code === 'Escape' || code === 'KeyP') { this.pause(); return; }
      if (code === 'Space' && this.dialogue.active) { this.dialogue.skip(); return; }
      this.mission?.key(code);
    } else if (this.state === 'paused' && (code === 'Escape' || code === 'KeyP')) {
      this.resume();
    }
  }

  lockChanged(locked) {
    if (!locked && this.state === 'playing' && this.mission?.wantsLock && !this._lockGrace) this.pause();
  }

  clickCanvas() {
    if (this.state === 'playing' && this.mission?.wantsLock && !this.input.locked) this.input.requestLock();
  }

  setWantsLock(on) {
    const m = this.mission;
    if (!m) return;
    m.wantsLock = on;
    // releasing the lock on purpose (minigames) must not trigger pause
    this._lockGrace = true;
    if (on) this.input.requestLock(); else this.input.releaseLock();
    setTimeout(() => { this._lockGrace = false; }, 300);
  }

  update(dt) {
    if (!this.mission || this.state !== 'playing') return;
    // hold Enter to fast-forward cinematics
    const ff = this.input.down('Enter') && (this.cine.active || this.dialogue.active);
    this.dialogue.fast = ff;
    const sdt = ff ? dt * 4 : dt;
    save.addPlayTime(dt);
    this.mission.update(sdt);
    audio.updateListener(this.camera);
    // keep the city's ambience beds silent while in the story
    audio.updateAmbience(dt, { altitude: 2000, traffic: 0, crowd: 0, rain: 0, combat: 0 });
  }
}

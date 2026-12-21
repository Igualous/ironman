// ---------------------------------------------------------------------------
// Villain definitions (the "defs" boss.js expects) + the factory.
//   const boss = createVillain('gunmetal', ctx, { pos, level, special, fleeable, hpFrac, onDeath, onFlee });
//   each frame: boss.update(dt)       (ctx.enemies.list already holds boss.c, so weapons hit it)
//   teardown:   boss.dispose()        (always; also after onDeath / onFlee)
// ctx = { scene, world, fx, hud, enemies, player }   (hud.jarvis / hud.alert; enemies.spawnDrone / _damage)
// Bus events (src/world/bus.js): villain:phase {boss,id,phase} · villain:defeat {boss,id} · villain:flee {boss,id}
// All dialogue is original; Portuguese lives in src/i18n/pt_villains.js (keyed by the English line).
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { Boss } from './boss.js';
import { BRAINS, HITS, FLEE, clearJam, killTurrets } from './brains.js';
import { buildModel } from './models.js';

export const DEFS = {
  gunmetal: {
    id: 'gunmetal', name: 'GUNMETAL', title: 'Contract Warlord', color: '#ff7a22', hp: 900, radius: 3.4, fleeFrac: 0.06,
    personality: 'Professional, bored, sells firepower by the kilo.',
    parts: [
      { id: 'podL', hp: 70, r: 1.5, share: 0.35, label: 'LEFT POD' },
      { id: 'podR', hp: 70, r: 1.5, share: 0.35, label: 'RIGHT POD' },
      { id: 'pack', hp: 130, r: 1.1, share: 0.4, weak: true, label: 'THRUSTER PACK' },
      { id: 'core', hull: true, hp: 1, r: 2.6, label: 'CORE' },
    ],
    lines: {
      phase0: ['Nothing personal. The invoice is already paid.', 'Hold still, the missiles are on a schedule.'],
      phase1: ['Fine. We do this the loud way.', 'Thrusters hot. Try to keep up.'],
      phase2: ['Hired help, arriving now.', 'My drones bill by the hour. Do not waste it.'],
      phase3: ['You cracked the plating? That was expensive.', 'The armor was the polite part.'],
      phase4: ['Everything I have, on one trigger!', 'No refunds. No retreat!'],
      drones: 'Hired help, arriving now.', downed: 'Drones are replaceable. My pride is not.', last: 'Everything I have, on one trigger!',
      nopods: 'Pods gone. I will make do with the cannon.',
      part_podL: 'Left pod lost!', part_podR: 'Right pod lost!', part_pack: 'Thrusters failing, I am sinking!',
      flee: 'The contract ends here. Keep the change.', defeat: 'Tell the client... I want a refund...',
    },
  },
  vantage: {
    id: 'vantage', name: 'VANTAGE', title: 'Aerial Bounty Hunter', color: '#ff3a4a', hp: 640, radius: 2.6, fleeFrac: 0.06,
    personality: 'Cocky, fast, treats every chase like a sport.',
    lines: {
      phase0: ['Eyes on the prize, and the prize is you.', 'Clean sky, clean shot.'],
      phase1: ['Say hello to my little friends.', 'Missiles away. Try to outrun them.'],
      phase2: ['Meet the trackers. They never lose a scent.', 'Two sets of eyes are better than one.'],
      phase3: ['No more games. Full burners!', 'You cannot shake me now!'],
      trackers: 'Meet the trackers. They never lose a scent.', pursuit: 'No more games. Full burners!',
      flee: 'Bounty cancelled. See you next time, hero.', defeat: 'Fastest hunter... outflown...',
    },
  },
  arclight: {
    id: 'arclight', name: 'ARCLIGHT', title: 'Storm Conductor', color: '#6fe3ff', hp: 760, radius: 3.8, fleeFrac: 0.06,
    personality: 'Theatrical, charged, treats the city grid as an instrument.',
    parts: [
      { id: 'orb0', hp: 55, r: 1.6, share: 0.2, armor: 5, off: true, label: 'FIELD ORB' },
      { id: 'orb1', hp: 55, r: 1.6, share: 0.2, armor: 5, off: true, label: 'FIELD ORB' },
      { id: 'orb2', hp: 55, r: 1.6, share: 0.2, armor: 5, off: true, label: 'FIELD ORB' },
      { id: 'core', hull: true, hp: 1, r: 3.2, label: 'CORE' },
    ],
    lines: {
      phase0: ['Let me conduct a little current through you.', 'Every wire in this city hums my tune.'],
      phase1: ['Feel the floor shake. Then feel the ceiling.', 'Stay low and the ground answers.'],
      phase2: ['Three orbs, one closed circuit.', 'My field holds. Your armor does not.'],
      phase3: ['Full voltage! Let every screen go dark!', 'Your displays are mine now.'],
      rings: 'Feel the floor shake. Then feel the ceiling.', grid: 'Three orbs, one closed circuit.', fielddown: 'The circuit broke... but the current remains.', overvolt: 'Full voltage! Let every screen go dark!',
      flee: 'The power is out. So am I.', defeat: 'Short... circuit...',
    },
  },
  bastion: {
    id: 'bastion', name: 'BASTION', title: 'Siege Walker', color: '#ff9a30', hp: 1700, radius: 7, fleeFrac: 0.05, ground: true,
    personality: 'A machine that never learned to stop. Few words, all of them loud.',
    parts: [
      { id: 'cannonL', hp: 110, r: 2.2, share: 0.25, label: 'LEFT CANNON' },
      { id: 'cannonR', hp: 110, r: 2.2, share: 0.25, label: 'RIGHT CANNON' },
      { id: 'armL', hp: 150, r: 2.8, share: 0.25, label: 'LEFT ARM' },
      { id: 'armR', hp: 150, r: 2.8, share: 0.25, label: 'RIGHT ARM' },
      { id: 'plate', hp: 260, r: 3.3, share: 0.3, label: 'CHEST PLATE' },
      { id: 'core', hull: true, hp: 1, r: 2.6, shield: 'plate', label: 'CORE' },
    ],
    lines: {
      phase0: ['TARGET ACQUIRED. ADVANCING.', 'RESISTANCE IS STRUCTURALLY IRRELEVANT.'],
      phase1: ['SWITCHING TO SIEGE PROTOCOL.', 'PLANTING. CALCULATING TRAJECTORY.'],
      phase2: ['PLATING JETTISONED. CORE ONLINE.', 'ARMOR IS A LIABILITY. REMOVING.'],
      phase3: ['COOLANT FAILURE. FIRING EVERYTHING.', 'CORE CRITICAL. NO SAFEGUARDS.'],
      siege: 'PLANTING. CALCULATING TRAJECTORY.', plateoff: 'PLATING JETTISONED. CORE ONLINE.', meltdown: 'COOLANT FAILURE. FIRING EVERYTHING.',
      part_cannonL: 'LEFT CANNON OFFLINE.', part_cannonR: 'RIGHT CANNON OFFLINE.', part_armL: 'LEFT ARM SEVERED.', part_armR: 'RIGHT ARM SEVERED.', part_plate: 'CHEST PLATE BREACHED.',
      flee: 'STRATEGIC WITHDRAWAL.', defeat: 'SYSTEM... SHUTTING... DOWN...',
    },
  },
  tetrad: {
    id: 'tetrad', name: 'TETRAD', title: 'Criminal Scientist', color: '#40ffc8', hp: 820, radius: 4.6, fleeFrac: 0.06,
    personality: 'Curious, patronizing, sees the player as a promising subject.',
    lines: {
      phase0: ['Do hold still. This is purely observational.', 'Four hands are better than two. Allow me to demonstrate.'],
      phase1: ['Prototype turrets, deployed. Please do not break them.', 'The shield is a function of the turrets. Fascinating, yes?'],
      phase2: ['A lovely field of mines. Mind your step.', 'Every square meter is part of the experiment.'],
      phase3: ['Everything in this district takes my orders now.', 'Remote launch authorized. Duck.'],
      grid: 'The shield is a function of the turrets. Fascinating, yes?', open: 'A flaw in the design. Noted.', mines: 'A lovely field of mines. Mind your step.', hijack: 'Everything in this district takes my orders now.',
      flee: 'Experiment concluded. I have what I needed.', defeat: 'Inconclusive... results...',
    },
  },
  nightjar: {
    id: 'nightjar', name: 'NIGHTJAR', title: 'Silent Assassin', color: '#9a6bff', hp: 560, radius: 2.4, fleeFrac: 0.05,
    personality: 'Quiet, patient, speaks only when the knife is already out.',
    lines: {
      phase0: ['You never saw me. That is the point.', 'Shh.'],
      phase1: ['Smoke hides everything. Even fear.', 'Breathe it in.'],
      phase2: ['My little eyes see all of you.', 'The drones are watching. So am I.'],
      phase3: ['The rooftops are mine. Catch the wind.', 'I leave no footprints.'],
      smoke: 'Smoke hides everything. Even fear.', bomb: 'Cough.', recon: 'My little eyes see all of you.', escape: 'The rooftops are mine. Catch the wind.',
      flee: 'We were never here.', defeat: 'No... noise...',
    },
  },
};
DEFS.nightjar.lines.blind = 'My eyes... they are gone!';
for (const id in DEFS) {
  const d = DEFS[id];
  d.model = id;
  d.phases = BRAINS[id];
  if (HITS[id]) d.onHit = HITS[id];
  d.flee = FLEE[id] || { dur: 4 };
}
DEFS.arclight.onDispose = clearJam;
DEFS.bastion.onPartBreak = (b, p) => { b.P.shake = Math.min(1, b.P.shake + 0.35); b.ctx.fx.smoke?.(p.center.clone(), new THREE.Vector3(0, 3, 0), 3, 0.5, 0.3); };
DEFS.tetrad.onDispose = (b) => b.model.turrets && killTurrets(b);

export const VILLAIN_IDS = Object.keys(DEFS);

export function createVillain(id, ctx, opts = {}) {
  const def = DEFS[id]; if (!def) throw new Error('unknown villain ' + id);
  if (def.ground && opts.pos) { opts = { ...opts, pos: opts.pos.clone() }; opts.pos.y = ctx.world.groundHeight(opts.pos.x, opts.pos.z) + 5.6; }   // walkers: centre rides 5.6 m above the floor
  const model = buildModel(def.model);
  return new Boss(def, ctx, { ...opts, model, pos: opts.pos, partsDef: def.parts && def.parts.map((p) => ({ ...p })) });
}

// ---------------------------------------------------------------------------
// Suit catalogue. Stats feed the player controller and weapon system.
// Speeds in m/s, health/energy in points, damage is a multiplier.
// `style` drives the procedural armor builder (src/armor/build.js): reactor
// shape, plate segmentation, bulk, colour scheme per body region, extras.
// ---------------------------------------------------------------------------
export { buildSuit, suitHeight, suitRadius, prebuildSuits } from './armor/build.js';

const CLASSIC = 0x9fdcff;

export const SUITS = [
  {
    id: 'mk3', name: 'MARK III', desc: 'The classic red & gold',
    primary: 0xa3121a, secondary: 0xd4a243, glow: CLASSIC,
    stats: { maxSpeed: 92, boostSpeed: 250, accel: 85, maxHealth: 90, maxEnergy: 100, damage: 1.0, fireRate: 4.2, scale: 1.0, missiles: 4, energyRegen: 18 },
    style: {
      design: { face: 'shield', eyes: 'blade', mouth: 'slots', crest: 'none', pauldron: 'dome', forearm: 'plain', boot: 'standard' },
      reactor: 'round', absBands: 3, chestSplit: 1,
      scheme: { upperArm: 'accent', forearm: 'paint', thigh: 'accent', thighSide: 'paint', shin: 'accent', calf: 'paint', cuff: 'paint' },
    },
  },
  {
    id: 'mk6', name: 'MARK VI', desc: 'Triangular reactor, aggressive frame',
    primary: 0x9c1017, secondary: 0xcf9d3f, glow: 0xbfeaff,
    stats: { maxSpeed: 96, boostSpeed: 265, accel: 92, maxHealth: 105, maxEnergy: 105, damage: 1.1, fireRate: 4.6, scale: 1.0, missiles: 6, energyRegen: 20 },
    style: {
      design: { face: 'facet', eyes: 'wedge', mouth: 'chevron', crest: 'ridge', pauldron: 'layered', forearm: 'bracer', boot: 'standard', vents: true },
      reactor: 'triangle', absBands: 4, chestSplit: 2, round: 0.7,
      scheme: { upperArm: 'accent', thighSide: 'accent', shin: 'paint', calf: 'accent' },
      extras: ['forearmPods'],
    },
  },
  {
    id: 'mk7', name: 'MARK VII', desc: 'Robust combat armor',
    primary: 0x9e1118, secondary: 0xd9a441, glow: CLASSIC,
    stats: { maxSpeed: 95, boostSpeed: 260, accel: 90, maxHealth: 100, maxEnergy: 100, damage: 1.0, fireRate: 4.5, scale: 1.0, missiles: 6, energyRegen: 18 },
    style: {
      design: { face: 'visor', eyes: 'blade', mouth: 'bar', crest: 'brow', pauldron: 'heavy', forearm: 'bracer', boot: 'heavy' },
      reactor: 'round', absBands: 3, chestSplit: 1, depth: 0.008,
      bulk: { shoulder: 1.15, arm: 1.06, leg: 1.04 },
      scheme: { upperArm: 'accent', thighSide: 'accent', calf: 'accent', toe: 'accent' },
      extras: ['shoulderPods', 'forearmPods'],
    },
  },
  {
    id: 'mk42', name: 'MARK XLII', desc: 'Segmented autonomous prehensile',
    primary: 0xa4141c, secondary: 0xe0ad45, glow: 0xb8ecff,
    stats: { maxSpeed: 110, boostSpeed: 300, accel: 110, maxHealth: 80, maxEnergy: 110, damage: 0.95, fireRate: 5.2, scale: 0.98, missiles: 4, energyRegen: 24 },
    style: {
      design: { face: 'facet', eyes: 'hex', mouth: 'slots', crest: 'twin', pauldron: 'layered', forearm: 'finned', boot: 'sleek' },
      reactor: 'round', absBands: 5, chestSplit: 2, splitAbs: true, gap: 0.005,
      scheme: {
        sternum: 'accent', pauldron: 'accent', upperArm: 'paint', forearm: 'accent', handBack: 'accent',
        thigh: 'accent', thighSide: 'paint', back: 'accent', boot: 'accent', collar: 'accent', cheek: 'accent',
      },
      extras: ['seams'],
    },
  },
  {
    id: 'mk50', name: 'MARK L', desc: 'Nanotech bleeding-edge armor',
    primary: 0x7c0c13, secondary: 0xa88440, glow: 0xa8e8ff,
    stats: { maxSpeed: 115, boostSpeed: 320, accel: 120, maxHealth: 130, maxEnergy: 130, damage: 1.25, fireRate: 6.0, scale: 1.0, missiles: 8, energyRegen: 28 },
    style: {
      design: { face: 'visor', eyes: 'split', mouth: 'none', crest: 'none', pauldron: 'angular', forearm: 'plain', boot: 'sleek', vents: true },
      reactor: 'hex', absBands: 2, chestSplit: 1, gap: 0.0015, bevel: 0.0035, depth: 0.005, round: 1.6,
      micro: 'hex', darkColor: 0x0f1013,
      paint: { metalness: 0.6, roughness: 0.34, clearcoatRoughness: 0.12 },
      scheme: { upperArm: 'paint', thighSide: 'paint', cuff: 'paint', toe: 'paint', abs: 'accent' },
      extras: ['nano'],
    },
  },
  {
    id: 'mk85', name: 'MARK LXXXV', desc: 'Refined final armor',
    primary: 0x8a0f17, secondary: 0xddb04a, glow: 0xc4f0ff,
    stats: { maxSpeed: 118, boostSpeed: 330, accel: 125, maxHealth: 150, maxEnergy: 140, damage: 1.35, fireRate: 6.2, scale: 1.0, missiles: 10, energyRegen: 30 },
    style: {
      design: { face: 'shield', eyes: 'wedge', mouth: 'bar', crest: 'ridge', pauldron: 'angular', forearm: 'finned', boot: 'standard' },
      reactor: 'round85', absBands: 3, chestSplit: 1, gap: 0.0025, bevel: 0.0034, round: 1.4,
      micro: 'hex',
      scheme: { upperArm: 'accent', forearm: 'accent', thigh: 'accent', shin: 'accent', handBack: 'accent', pauldronTrim: 'accent' },
      extras: ['nano'],
    },
  },
  {
    id: 'mk2', name: 'MARK II', desc: 'Agile prototype, light plating',
    primary: 0xb8c2cc, secondary: 0x8a96a2, glow: 0xbfe9ff,
    stats: { maxSpeed: 105, boostSpeed: 290, accel: 105, maxHealth: 70, maxEnergy: 110, damage: 0.85, fireRate: 5.5, scale: 0.98, missiles: 4, energyRegen: 22 },
    style: {
      design: { face: 'shield', eyes: 'round', mouth: 'slots', crest: 'none', pauldron: 'dome', forearm: 'plain', boot: 'standard', vents: true },
      reactor: 'round', absBands: 4, round: 0.6, gap: 0.005, micro: 'brushed',
      paint: { metalness: 1, roughness: 0.3, clearcoat: 0.3 },
      scheme: { faceplate: 'paint', abs: 'paint', upperArm: 'paint', thighSide: 'paint', codpiece: 'paint', toe: 'paint', cuff: 'accent' },
      helmet: { side: 0x8f9aa6, face: 0xe3e9ef, flap: 0xcfd6de, faceFinish: { roughness: 0.22 } },
      extras: ['rivets'],
    },
  },
  {
    id: 'warmachine', name: 'WAR MACHINE', desc: 'Heavy ordnance platform',
    primary: 0x3a3f46, secondary: 0x9aa3ad, glow: 0xff6a50,
    stats: { maxSpeed: 80, boostSpeed: 215, accel: 70, maxHealth: 150, maxEnergy: 95, damage: 1.35, fireRate: 7.0, scale: 1.06, missiles: 10, energyRegen: 15 },
    style: {
      design: { face: 'visor', eyes: 'split', mouth: 'slots', crest: 'brow', pauldron: 'heavy', forearm: 'bracer', boot: 'heavy', vents: true },
      reactor: 'round', absBands: 4, chestSplit: 2, depth: 0.009, round: 0.6, micro: 'brushed',
      bulk: { torso: 1.06, shoulder: 1.2, arm: 1.08, leg: 1.06 },
      paint: { metalness: 0.85, roughness: 0.38, clearcoat: 0.4 },
      scheme: { faceplate: 'accent', upperArm: 'paint', thighSide: 'accent', shin: 'paint', pauldronTrim: 'accent' },
      helmet: { side: 0x30353c, face: 0xb4bcc6, flap: 0x9aa3ad },
      extras: ['minigun', 'shoulderPods', 'rivets'],
    },
  },
  {
    id: 'hulkbuster', name: 'HULKBUSTER', desc: 'Maximum armor, maximum damage',
    primary: 0xab1a14, secondary: 0xe0a93e, glow: 0xffd27a,
    stats: { maxSpeed: 65, boostSpeed: 170, accel: 55, maxHealth: 240, maxEnergy: 90, damage: 1.9, fireRate: 3.2, scale: 4.35, missiles: 14, energyRegen: 12 },
    style: {
      design: { face: 'visor', eyes: 'hex', mouth: 'bar', crest: 'brow', pauldron: 'heavy', forearm: 'bracer', boot: 'heavy' },
      reactor: 'round', absBands: 4, chestSplit: 2, depth: 0.012, bevel: 0.004, gap: 0.006,
      bulk: { torso: 1.22, shoulder: 1.35, arm: 1.35, leg: 1.28, hand: 1.2 },
      scheme: { upperArm: 'accent', forearm: 'paint', thighSide: 'accent', calf: 'accent' },
      extras: ['hulk', 'shoulderPods', 'rivets'],
    },
  },
  {
    id: 'stealth', name: 'SHADOW PROTOCOL', desc: 'Fastest in the fleet',
    primary: 0x141c30, secondary: 0x2c3a5c, glow: 0x8a6cff,
    stats: { maxSpeed: 120, boostSpeed: 340, accel: 125, maxHealth: 60, maxEnergy: 120, damage: 0.9, fireRate: 6.0, scale: 0.96, missiles: 4, energyRegen: 26 },
    style: {
      design: { face: 'facet', eyes: 'split', mouth: 'none', crest: 'twin', pauldron: 'angular', forearm: 'finned', boot: 'sleek' },
      reactor: 'hex', absBands: 4, gap: 0.0025, round: 0.8, darkColor: 0x0a0c12,
      paint: { metalness: 0.7, roughness: 0.42, clearcoatRoughness: 0.2 },
      scheme: { faceplate: 'paint', upperArm: 'paint' },
      helmet: { side: 0x07090e, face: 0x363c4a, flap: 0x4b3f86, sideFinish: { roughness: 0.55, clearcoat: 0.25 }, faceFinish: { roughness: 0.2, metalness: 0.9 } },
      extras: ['seams'],
    },
  },
];

export const SUIT_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'];

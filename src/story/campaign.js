// ---------------------------------------------------------------------------
// Campaign structure. Sagas -> arcs (one per film) -> missions.
//
// A mission entry only needs an id, titles and a lazy `load()` returning a
// module whose default export extends Mission (src/story/mission.js). Adding a
// new film means adding missions to its arc here and dropping the mission
// modules in src/story/missions/ — the Story Mode runtime does not change.
// ---------------------------------------------------------------------------

export const SAGAS = [
  { id: 'saga1', title: 'SAGA 1', name: 'IRON MAN', arcs: ['im1', 'im2', 'av', 'im3'] },
  { id: 'saga2', title: 'SAGA 2', name: 'AVENGERS', arcs: ['aou', 'civilwar', 'infinitywar', 'endgame'] },
];

export const ARCS = {
  im1: {
    id: 'im1', num: 1, title: 'IRON MAN: GENESIS', film: 'Iron Man', year: 2008,
    blurb: 'Captured in the desert, Tony Stark builds a way out with a box of scraps — and becomes something new.',
    reward: { suit: 'mk3', label: 'MARK III unlocked in Free Roam' },
    missions: [
      { id: 'im1-m1', num: 1, title: 'DESERT AMBUSH', where: 'Kunar Province, Afghanistan', rnd: 0, load: () => import('./missions/m1_ambush.js') },
      { id: 'im1-m2', num: 2, title: 'CAPTIVITY', where: 'Insurgent cave complex', rnd: 1, load: () => import('./missions/m2_captivity.js') },
      { id: 'im1-m3', num: 3, title: 'FORGING THE MARK I', where: 'Cave workshop', rnd: 2, load: () => import('./missions/m3_forge.js') },
      { id: 'im1-m4', num: 4, title: 'BREAKOUT', where: 'Cave complex', rnd: 2, load: () => import('./missions/m4_escape.js') },
      { id: 'im1-m5', num: 5, title: 'HOMECOMING', where: 'Malibu, California', rnd: 3, load: () => import('./missions/m5_homecoming.js') },
      { id: 'im1-m6', num: 6, title: 'EVOLUTION', where: 'Stark Mansion workshop', rnd: 3, load: () => import('./missions/m6_evolution.js'), reward: { suit: 'mk2' } },
      { id: 'im1-m7', num: 7, title: 'FIRST STRIKE', where: 'Desert village, Afghanistan', rnd: 3, load: () => import('./missions/m7_village.js') },
      { id: 'im1-m8', num: 8, title: 'IRON MONGER', where: 'Stark Industries, Los Angeles', rnd: 4, load: () => import('./missions/m8_monger.js'), reward: { suit: 'mk3' } },
    ],
  },
  im2: {
    id: 'im2', num: 2, title: 'IRON MAN 2: OVERLOAD', film: 'Iron Man 2', year: 2010,
    blurb: 'A man with a grudge and a home-built reactor wants the Stark name in ruins — and a rival has the factory to build him an army.',
    reward: { suit: null, label: 'MARK IV · MARK V · MARK VI story armors' },
    credits: {
      cast: [['TONY STARK', 'Iron Man'], ['IVAN VANKO', 'Whiplash'], ['VIRGINIA "PEPPER" POTTS', 'CEO, Stark Industries'], ['HAPPY HOGAN', 'Driver · Bodyguard'],
        ['JAMES RHODES', 'Lt. Colonel, U.S. Air Force'], ['JUSTIN HAMMER', 'Hammer Industries'], ['J.A.R.V.I.S.', 'Just A Rather Very Intelligent System']],
      armor: 'Mark IV · Mark V · Mark VI',
      places: 'Riviera street circuit · Vanko\'s workshop · Stark lab · Hammer test range · Stark Expo',
      next: 'CHAPTER 3 · THE AVENGERS — NOW PLAYABLE',
    },
    missions: [
      { id: 'im2-m1', num: 1, title: 'THE RIVIERA CIRCUIT', where: 'Street circuit, Côte d\'Azur', rnd: 2, load: () => import('./missions/c2_m1_monaco.js') },
      { id: 'im2-m2', num: 2, title: 'THE FOUNDRY', where: 'Brennick Cable Works, riverside', rnd: 2, load: () => import('./missions/c2_m2_foundry.js') },
      { id: 'im2-m3', num: 3, title: 'NEW GENERATION', where: 'Stark residence, Malibu', rnd: 2, load: () => import('./missions/c2_m3_nextgen.js') },
      { id: 'im2-m4', num: 4, title: 'PROVING GROUND', where: 'Stark test range, high desert', rnd: 2, load: () => import('./missions/c2_m4_proving.js') },
      { id: 'im2-m5', num: 5, title: 'EXPO NIGHT', where: 'Stark Expo, Flushing riverside', rnd: 2, load: () => import('./missions/c2_m5_expo.js') },
      { id: 'im2-m6', num: 6, title: 'THE EXPO WAR', where: 'Stark Expo grounds', rnd: 2, load: () => import('./missions/c2_m6_battle.js') },
      { id: 'im2-m7', num: 7, title: 'LIVE WIRE', where: 'Stark Expo, Garden of Lights', rnd: 3, load: () => import('./missions/c2_m7_whiplash.js') },
      { id: 'im2-m8', num: 8, title: 'AFTERMATH', where: 'Stark residence, Malibu', rnd: 1, load: () => import('./missions/c2_m8_epilogue.js') },
    ],
  },
  av: {
    id: 'av', num: 3, title: 'THE AVENGERS', film: 'The Avengers', year: 2012,
    blurb: 'A stolen power source, a god with a grudge and a hole in the sky over Manhattan. Six strangers have one afternoon to become a team.',
    reward: { suit: null, label: 'Chapter 3 complete' },
    credits: {
      cast: [['TONY STARK', 'Iron Man'], ['STEVE ROGERS', 'Captain America'], ['THOR', 'God of Thunder'], ['BRUCE BANNER', 'Hulk'],
        ['NATASHA ROMANOVA', 'Black Widow'], ['CLINT BARTON', 'Hawkeye'], ['LOKI', 'The Trickster'], ['J.A.R.V.I.S.', 'Just A Rather Very Intelligent System']],
      armor: 'Mark VII (story) · Free Roam armory',
      places: 'Manhattan · Containment base · Stark Tower · The portal',
      next: 'CHAPTER 4 · IRON MAN 3 — IN DEVELOPMENT',
    },
    missions: [
      { id: 'av-m1', num: 1, title: 'RETURN TO NEW YORK', where: 'Manhattan, before the storm', rnd: 2, city: true, load: () => import('./missions/c3_m1_return.js') },
      { id: 'av-m2', num: 2, title: 'THE GATHERING', where: 'Containment base, Long Island Sound', rnd: 2, load: () => import('./missions/c3_m2_gathering.js') },
      { id: 'av-m3', num: 3, title: 'THE GOD IN THE PLAZA', where: 'Midtown plaza', rnd: 2, city: true, load: () => import('./missions/c3_m3_loki.js') },
      { id: 'av-m4', num: 4, title: 'OPENING THE PORTAL', where: 'Stark Tower', rnd: 2, city: true, load: () => import('./missions/c3_m4_portal.js') },
      { id: 'av-m5', num: 5, title: 'THE INVASION', where: 'Midtown, Manhattan', rnd: 3, city: true, load: () => import('./missions/c3_m5_invasion.js') },
      { id: 'av-m6', num: 6, title: 'THE LEVIATHAN', where: 'The avenues', rnd: 3, city: true, load: () => import('./missions/c3_m6_leviathan.js') },
      { id: 'av-m7', num: 7, title: 'ASSEMBLE', where: 'Park Avenue', rnd: 3, city: true, load: () => import('./missions/c3_m7_assemble.js') },
      { id: 'av-m8', num: 8, title: 'THE LONG WAY UP', where: 'Above Manhattan · The portal', rnd: 4, city: true, load: () => import('./missions/c3_m8_missile.js') },
    ],
  },
  im3: { id: 'im3', num: 4, title: 'IRON MAN 3', film: 'Iron Man 3', year: 2013, planned: true, missions: [] },
  aou: { id: 'aou', num: 5, title: 'AGE OF ULTRON', film: 'Avengers: Age of Ultron', year: 2015, planned: true, missions: [] },
  civilwar: { id: 'civilwar', num: 6, title: 'CIVIL WAR', film: 'Captain America: Civil War', year: 2016, planned: true, missions: [] },
  infinitywar: { id: 'infinitywar', num: 7, title: 'INFINITY WAR', film: 'Avengers: Infinity War', year: 2018, planned: true, missions: [] },
  endgame: { id: 'endgame', num: 8, title: 'ENDGAME', film: 'Avengers: Endgame', year: 2019, planned: true, missions: [] },
};

export function findMission(id) {
  for (const arc of Object.values(ARCS)) {
    const i = arc.missions.findIndex((m) => m.id === id);
    if (i >= 0) return { arc, mission: arc.missions[i], index: i, next: arc.missions[i + 1] || null };
  }
  return null;
}

// A mission is playable once the one before it (in the same arc) is done.
export function missionUnlocked(save, arc, index) {
  if (index === 0) return true;
  return save.isCompleted(arc.missions[index - 1].id);
}

// Fabrication bay upgrades (Mission 5 introduces the bay). They apply to the
// suits the story hands the player (Mark II / Mark III) in later missions.
export const UPGRADES = [
  { id: 'repulsor', name: 'REPULSOR FOCUSING', desc: 'Repulsor damage +12% per level', max: 3, cost: 2 },
  { id: 'plating', name: 'GOLD-TITANIUM PLATING', desc: 'Armor integrity +15% per level', max: 3, cost: 2 },
  { id: 'thrust', name: 'THRUSTER EFFICIENCY', desc: 'Top speed +8%, boost +10% per level', max: 3, cost: 2 },
  { id: 'reactor', name: 'REACTOR REGULATION', desc: 'Power regen +15% per level', max: 3, cost: 2 },
];

export function applyUpgrades(stats, save) {
  const L = (k) => save.upgradeLevel(k);
  return {
    ...stats,
    damage: stats.damage * (1 + 0.12 * L('repulsor')),
    maxHealth: Math.round(stats.maxHealth * (1 + 0.15 * L('plating'))),
    maxSpeed: stats.maxSpeed * (1 + 0.08 * L('thrust')),
    boostSpeed: stats.boostSpeed * (1 + 0.1 * L('thrust')),
    energyRegen: stats.energyRegen * (1 + 0.15 * L('reactor')),
  };
}

// ---------------------------------------------------------------------------
// Districts, zoning and points of interest (pure data).
//
// Every block gets a district (its neighbourhood identity) and a zone (what
// gets built on it). Districts are laid out geographically so each one reads
// as a coherent place from the air:
//
//   financial   the historic downtown core around Stark Tower
//   commercial  the ring around downtown: shopping streets, malls, garages
//   residential older brick neighbourhoods + apartment towers
//   suburb      far south: houses and townhouses on quiet streets
//   industrial  south-west + the west expansion: warehouses, plants, docks
//   tech        east expansion: research campuses and futuristic HQs
//   leisure     south-central expansion: the Grand Park, stadium, sports
//
// Points of interest claim the best-fitting block near a target location.
// ---------------------------------------------------------------------------

export const DISTRICTS = {
  financial: { label: 'Financial District', ped: 1.0, traffic: 1.0 },
  commercial: { label: 'Market Quarter', ped: 1.0, traffic: 0.9 },
  residential: { label: 'Old Town', ped: 0.55, traffic: 0.5 },
  suburb: { label: 'Southgate', ped: 0.3, traffic: 0.3 },
  industrial: { label: 'Ironworks', ped: 0.2, traffic: 0.6 },
  tech: { label: 'Nova Park', ped: 0.6, traffic: 0.6 },
  leisure: { label: 'Riverside Commons', ped: 0.8, traffic: 0.5 },
};

// key, display name, target centre, min block size, district override
export const POIS = [
  { key: 'mall', name: 'HORIZON GALLERIA', at: [620, 520], w: 95, d: 85 },
  { key: 'stadium', name: 'METRO ARENA', at: [60, 1760], w: 120, d: 105 },
  { key: 'hospital', name: 'ST. ALDEN MEDICAL CENTER', at: [-720, -620], w: 80, d: 75 },
  { key: 'university', name: 'HALCYON UNIVERSITY', at: [1450, 720], w: 100, d: 90 },
  { key: 'museum', name: 'MERIDIAN MUSEUM OF ART', at: [-330, -930], w: 80, d: 70 },
  { key: 'station', name: 'CENTRAL RAIL TERMINAL', at: [-1300, 820], w: 110, d: 90 },
  { key: 'busTerminal', name: 'SOUTH BUS TERMINAL', at: [760, 1300], w: 90, d: 80 },
  { key: 'heliport', name: 'SKYLINE HELIPORT', at: [1560, -900], w: 95, d: 85 },
  { key: 'convention', name: 'ATLAS CONVENTION CENTER', at: [930, -320], w: 100, d: 85 },
  { key: 'luxHotel', name: 'THE GRAND METROPOLITAN', at: [-460, 160], w: 60, d: 60 },
  { key: 'bizHotel', name: 'CITYLINE SUITES', at: [520, -560], w: 55, d: 55 },
  { key: 'research', name: 'VERTEX RESEARCH INSTITUTE', at: [1420, -380], w: 95, d: 85 },
  { key: 'refinery', name: 'IRONWORKS PROCESSING PLANT', at: [-1520, -260], w: 100, d: 90 },
  { key: 'tvTower', name: 'CHANNEL 9 BROADCAST', at: [-860, -230], w: 60, d: 55 },
  { key: 'obsTower', name: 'SKYNEEDLE OBSERVATION TOWER', at: [-560, 1450], w: 70, d: 70 },
  { key: 'garage', name: 'PARK CENTRAL GARAGE', at: [430, 640], w: 55, d: 50 },
  { key: 'garage', name: 'NOVA PARK GARAGE', at: [1250, -120], w: 55, d: 50 },
  { key: 'garage', name: 'SOUTHGATE PARK & RIDE', at: [-300, 1250], w: 55, d: 50 },
  { key: 'fuel', name: 'PETROLUX', at: [-1020, 560], w: 45, d: 40 },
  { key: 'fuel', name: 'PETROLUX', at: [1250, 1550], w: 45, d: 40 },
  { key: 'dealer', name: 'VELOCITY MOTORS', at: [-920, 1150], w: 60, d: 50 },
  { key: 'supermarket', name: 'FRESHFIELDS MARKET', at: [960, 1700], w: 70, d: 60 },
  { key: 'supermarket', name: 'FRESHFIELDS MARKET', at: [-1450, 1500], w: 70, d: 60 },
  { key: 'construction', name: 'SITE', at: [300, -700], w: 50, d: 45 },
  { key: 'construction', name: 'SITE', at: [-1150, 1650], w: 50, d: 45 },
  { key: 'construction', name: 'SITE', at: [1500, 200], w: 50, d: 45 },
  { key: 'courts', name: 'COMMONS SPORTS COURTS', at: [420, 1580], w: 70, d: 60 },
  { key: 'courts', name: 'EASTSIDE COURTS', at: [1350, 1250], w: 60, d: 50 },
  // health units (src/city/health.js): fictional names, 3 sizes + the hospital above
  { key: 'healthPost', name: 'HARBOR STREET HEALTH POST', at: [-1300, 150], w: 66, d: 66 },
  { key: 'healthPost', name: 'SOUTHGATE NEIGHBORHOOD HEALTH POST', at: [1480, 1500], w: 66, d: 66 },
  { key: 'urgentCare', name: 'RIVERSIDE URGENT CARE', at: [250, 1250], w: 70, d: 70 },
  { key: 'urgentCare', name: 'OLD TOWN URGENT CARE', at: [900, -900], w: 70, d: 70 },
  { key: 'medCenter', name: 'NOVA PARK MEDICAL CENTER', at: [1300, -700], w: 74, d: 74 },
  { key: 'medCenter', name: 'MARKET QUARTER MEDICAL CENTER', at: [450, 150], w: 74, d: 74 },
];

export function districtOf(cx, cz) {
  const r = Math.hypot(cx, cz);
  if (r < 450) return 'financial';
  if (cx > 1180) return cz < 900 ? 'tech' : 'suburb';
  if (cx < -1180) return cz < 560 ? 'industrial' : 'residential';
  if (cz > 1180) {
    if (Math.abs(cx) < 640) return 'leisure';
    return Math.abs(cx) < 900 || cz < 1500 ? 'residential' : 'suburb';
  }
  if (cx < -420 && cz > 380) return 'industrial';
  if (r < 820) return 'commercial';
  return 'residential';
}

export function assignDistricts(blocks, { plaza, starkBlock, roundabout: rb, rng }) {
  for (const b of blocks) {
    const d = b.district = districtOf(b.cx, b.cz);
    const f = rng();
    if (b === plaza) b.zone = 'plaza';
    else if (b === starkBlock) b.zone = 'stark';
    else if (rb && Math.abs(b.cx - rb.x) < 1 && Math.abs(b.cz - rb.z) < 1) b.zone = 'park';
    else if (d === 'financial') b.zone = f < 0.08 ? 'plazaSmall' : 'downtown';
    else if (d === 'commercial') b.zone = f < 0.05 ? 'park' : f < 0.1 ? 'parking' : f < 0.55 ? 'commercial' : 'midtown';
    else if (d === 'industrial') b.zone = f < 0.1 ? 'parking' : 'industrial';
    else if (d === 'tech') b.zone = f < 0.12 ? 'park' : f < 0.18 ? 'parking' : 'tech';
    else if (d === 'suburb') b.zone = f < 0.08 ? 'park' : 'suburb';
    else if (d === 'leisure') b.zone = f < 0.35 ? 'park' : f < 0.45 ? 'plazaSmall' : f < 0.75 ? 'commercial' : 'residential';
    else b.zone = f < 0.07 ? 'park' : f < 0.12 ? 'parking' : f < 0.22 ? 'commercial' : 'residential';
  }
  // the Grand Park: a 2x2 cluster of blocks in the leisure district
  const lei = blocks.filter((b) => b.district === 'leisure');
  const at = (i, j) => blocks.find((q) => q.i === i && q.j === j);
  let best = null, bd = Infinity;
  for (const b of lei) {
    const quad = [b, at(b.i + 1, b.j), at(b.i, b.j + 1), at(b.i + 1, b.j + 1)];
    if (quad.some((q) => !q || q.district !== 'leisure')) continue;
    const d = Math.hypot(b.cx - 60, b.cz - 1380);
    if (d < bd) { bd = d; best = quad; }
  }
  const grandPark = best || [];
  for (const b of grandPark) { b.zone = 'park'; b.grandPark = true; b.parkName = 'GRAND PARK'; }

  // points of interest: best block near the target
  const taken = new Set([plaza, starkBlock, ...grandPark]);
  const pois = [];
  for (const P of POIS) {
    let pick = null, pd = Infinity;
    for (const b of blocks) {
      if (taken.has(b) || b.zone === 'park' || (rb && Math.abs(b.cx - rb.x) < 1 && Math.abs(b.cz - rb.z) < 1)) continue;
      const iw = b.w - 2 * b.sidewalk, id = b.d - 2 * b.sidewalk;
      if (iw < P.w * 0.9 || id < P.d * 0.9) continue;
      const d = Math.hypot(b.cx - P.at[0], b.cz - P.at[1]);
      if (d < pd) { pd = d; pick = b; }
    }
    if (!pick || pd > 420) continue;
    taken.add(pick);
    pick.zone = 'poi';
    pick.poi = { key: P.key, name: P.name };
    pois.push({ ...P, block: pick, x: pick.cx, z: pick.cz });
  }
  // traffic / pedestrian density hints
  for (const b of blocks) {
    const D = DISTRICTS[b.district];
    b.pedDensity = D.ped * (b.zone === 'commercial' || b.zone === 'downtown' || b.zone === 'plazaSmall' || b.zone === 'plaza' ? 1.4 : b.zone === 'park' ? 0.9 : b.zone === 'parking' ? 0.3 : 1);
    if (b.poi) b.pedDensity = ['mall', 'stadium', 'station', 'busTerminal', 'museum', 'university', 'luxHotel'].includes(b.poi.key) ? 1.6 : 0.7;
  }
  return pois;
}

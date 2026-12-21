import * as THREE from 'three';
import { DetailBuilder, linRGB } from './geobuf.js';
import { detailMaterial } from './facade.js';
import { QuadBuilder, roadMaterial } from './roads.js';
import { riverBanks, isWaterGeo, terrainHeight, GEO } from './geo.js';
import { FOOTBRIDGES } from './north.js';

// ---------------------------------------------------------------------------
// River bridges. Six road bridges replace the street segment between River
// Drive and the ring avenue, each a different structure:
//
//   Westgate       prestressed concrete girder, twin-column piers
//   Halcyon        suspension: two ivory towers, main cables + hangers
//   Archway        steel through-arch with hangers and wind bracing
//   Meridian       cable-stayed: H pylons, fans of stays, LED lit
//   Eastway        concrete multi-lane bridge under the expressway viaduct
//   Irongate       Warren through-truss with portal bracing
//
// plus four pedestrian/cycle bridges (tied arch, mast, helix-ramp lookout).
// The deck follows seg.yAt(s) so traffic climbs onto it; every deck piece
// has a collider (walk on it, fly under it).
// ---------------------------------------------------------------------------
const C = {
  conc: linRGB(0.5, 0.5, 0.48), concD: linRGB(0.33, 0.33, 0.32), concL: linRGB(0.62, 0.62, 0.6),
  steel: linRGB(0.3, 0.33, 0.37), ivory: linRGB(0.86, 0.85, 0.8), graphite: linRGB(0.14, 0.15, 0.17),
  bronze: linRGB(0.5, 0.24, 0.12), green: linRGB(0.12, 0.26, 0.24), cable: linRGB(0.7, 0.72, 0.74),
  wood: linRGB(0.4, 0.28, 0.18), glass: linRGB(0.55, 0.72, 0.78), white: linRGB(0.88, 0.9, 0.92),
  sign: linRGB(0.05, 0.3, 0.14),
};
const MATTE = [0, 0.05, 0.85, 0], METAL = [0, 0.18, 0.45, 0], GLASS = [0, 0.2, 0.15, 0];
const glow = (k, nightOnly = 1) => [k, 0, 0.5, nightOnly];
const WARM = linRGB(1, 0.8, 0.5), COOL = linRGB(0.7, 0.9, 1);

const baseAt = (x, z) => (isWaterGeo(x, z) ? -10.8 : Math.min(0, terrainHeight(x, z)));

export function buildBridges(layout, scene, colliders) {
  const lights = [];
  const roads = new QuadBuilder({ aRoad: 4, aLane: 4, aSeg: 4 });
  const meshes = [];
  const bridgeInfo = [];
  const mat = detailMaterial();

  const finish = (D, name) => {
    const g = D.build();
    if (!g) return;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true; m.receiveShadow = true; m.name = name;
    scene.add(m);
    meshes.push(m);
  };

  for (const br of layout.bridges) {
    const D = new DetailBuilder();
    const info = buildRoadBridge(br, D, roads, colliders, lights);
    finish(D, br.name);
    bridgeInfo.push(info);
  }
  for (const fb of FOOTBRIDGES) {
    const D = new DetailBuilder();
    const info = buildFootbridge(fb, D, colliders, lights);
    finish(D, fb.name);
    bridgeInfo.push(info);
    layout.footbridges = layout.footbridges || [];
    layout.footbridges.push(info);
  }
  if (roads.pos.length) {
    const rm = new THREE.Mesh(roads.build(), roadMaterial());
    rm.receiveShadow = true;
    scene.add(rm);
    meshes.push(rm);
  }
  return { lights, meshes, bridges: bridgeInfo };
}

// ---------------------------------------------------------------------------
// shared pieces
// ---------------------------------------------------------------------------
function lamp(D, lights, x, y, z, side, h = 8.5, col = WARM) {
  D.add('box', x, y + h / 2, z, 0.22, h, 0.22, C.steel, METAL);
  D.add('box', x - side * 0.9, y + h, z, 1.9, 0.18, 0.4, C.steel, METAL);
  D.add('box', x - side * 1.7, y + h - 0.12, z, 0.9, 0.16, 0.5, col, glow(4));
  lights.push({ x: x - side * 1.7, z, r: 15, c: col, y: y + h });
}

function pier(D, colliders, x, z, topY, w, d, style = 'column') {
  const base = baseAt(x, z);
  const h = topY - base;
  if (h < 0.8) return;
  if (style === 'column') {
    D.add('box', x, base + h / 2, z, w, h, d, C.conc, MATTE);
    colliders.addBox(x, base, z, w, h, d, 'pillar');
  } else {
    D.add('cyl12', x, base + h / 2, z, w, h, d, C.conc, MATTE);
    colliders.addBox(x, base, z, w, h, d, 'pillar');
  }
}

// the road deck, common to every road bridge. Returns piece list.
function deck(br, D, roads, colliders, lights, { thick = 1.3, rail = 'concrete', piers = 'all', pierEvery = 36, glowStrip = COOL, lampEvery = 30, noLamps = false, edgeBeam = true } = {}) {
  const seg = br.seg, road = br.road;
  const hw = road.width / 2, sw = road.sidewalk, W = road.width + 2 * sw, X = br.x;
  const laneOf = [road.lanes, road.median, road.bike, road.parking];
  const L = seg.length;
  const pieces = [];
  let sa = seg.s0, nextLamp = seg.s0 + 14, nextJoint = seg.s0 + 30, nextPier = seg.s0 + pierEvery * 0.6;
  while (sa < seg.s1 - 0.01) {
    const ya0 = br.yAt(sa);
    const step = ya0 > 0.2 && (ya0 < br.deckY - 0.3) ? 8 : 16;
    const sb = Math.min(seg.s1, sa + step);
    const ya = br.yAt(sa), yb = br.yAt(sb), ym = (ya + yb) / 2, Lp = sb - sa, zc = (sa + sb) / 2;
    const len = Math.hypot(Lp, yb - ya), pitch = Math.atan2(yb - ya, Lp);
    roads.quad(
      [[X - hw, ya + 0.06, sa], [X + hw, ya + 0.06, sa], [X + hw, yb + 0.06, sb], [X - hw, yb + 0.06, sb]],
      { aRoad: [[hw, sa - seg.s0, hw, 0], [-hw, sa - seg.s0, hw, 0], [-hw, sb - seg.s0, hw, 0], [hw, sb - seg.s0, hw, 0]], aLane: laneOf, aSeg: [L, 1, 1, 0] }
    );
    // slab + edge beams + sidewalks
    D.add('box', X, ym - thick / 2 - 0.05, zc, W, thick, len, C.conc, MATTE, 0, -pitch);
    if (edgeBeam) for (const s of [-1, 1]) D.add('box', X + s * (W / 2 - 0.35), ym - thick - 0.15, zc, 0.7, 0.5, len, C.concD, MATTE, 0, -pitch);
    for (const s of [-1, 1]) {
      D.add('box', X + s * (hw + sw / 2), ym + 0.06, zc, sw, 0.24, len, C.concL, MATTE, 0, -pitch);
      // parapet / railing
      const ex = X + s * (W / 2 - 0.2);
      if (rail === 'concrete') D.add('box', ex, ym + 0.65, zc, 0.4, 1.0, len, C.conc, MATTE, 0, -pitch);
      else if (rail === 'glass') {
        D.add('box', ex, ym + 0.55, zc, 0.08, 1.05, len, C.glass, GLASS, 0, -pitch);
        D.add('box', ex, ym + 1.12, zc, 0.12, 0.08, len, C.steel, METAL, 0, -pitch);
      } else {
        D.add('box', ex, ym + 1.0, zc, 0.1, 0.1, len, C.steel, METAL, 0, -pitch);
        D.add('box', ex, ym + 0.5, zc, 0.06, 0.06, len, C.steel, METAL, 0, -pitch);
        D.add('box', ex, ym + 0.3, zc, 0.3, 0.6, len, C.conc, MATTE, 0, -pitch);
      }
      // night LED strip along the kerb
      D.add('box', X + s * (hw + 0.1), ym + 0.21, zc, 0.12, 0.05, len, glowStrip, glow(2.4));
    }
    // central median planters if the road has one
    if (road.median > 0) D.add('box', X, ym + 0.2, zc, road.median, 0.35, len, C.concL, MATTE, 0, -pitch);
    // deck collider
    // collider in <=2.5 m slices that follow the ramp, so the stair-step stays walkable (< 0.8 m)
    const nSl = Math.max(1, Math.ceil(Lp / 2.5));
    for (let k = 0; k < nSl; k++) {
      const s0 = sa + (Lp * k) / nSl, s1 = sa + (Lp * (k + 1)) / nSl;
      const a = br.yAt(s0), b2 = br.yAt(s1), lo = Math.min(a, b2), hi = Math.max(a, b2);
      colliders.addBox(X, lo - thick - 0.4, (s0 + s1) / 2, W, (hi - lo) + thick + 0.4 + 0.2, s1 - s0, 'deck');
    }
    // expansion joint plates
    if (sa >= nextJoint) {
      D.add('box', X, ya + 0.075, sa, road.width, 0.03, 0.4, C.graphite, METAL, 0, -pitch);
      nextJoint += 40;
    }
    // lamps
    if (!noLamps && sa >= nextLamp) {
      for (const s of [-1, 1]) lamp(D, lights, X + s * (W / 2 - 0.5), ya + 0.1, sa, s);
      nextLamp += lampEvery;
    }
    // piers
    if (piers !== 'none' && ym > 1.4 && sa >= nextPier) {
      const free = br.mainSpan && sa > br.mainSpan[0] && sa < br.mainSpan[1];
      if (piers === 'all' || !free) {
        const top = ym - thick - 0.5;
        if (br.kind === 'conventional' || br.kind === 'truss') {
          for (const s of [-1, 1]) pier(D, colliders, X + s * W * 0.27, zc, top, 2.4, 3.0);
          D.add('box', X, top + 0.55, zc, W * 0.8, 1.1, 3.4, C.concD, MATTE);
        } else {
          for (const s of [-1, 1]) pier(D, colliders, X + s * W * 0.3, zc, top, 2.0, 2.6);
          D.add('box', X, top + 0.5, zc, W * 0.8, 1.0, 3.0, C.concD, MATTE);
        }
        nextPier = sa + pierEvery;
      }
    }
    pieces.push({ sa, sb, ya, yb });
    sa = sb;
  }
  return pieces;
}

// deck height at world z along the bridge (z grows toward the ring avenue)
const yAtZ = (br, z) => br.yAt(z);

function bankSpan(br) {
  // towers/arches stand where the deck has reached full height, on or near the banks
  const b = riverBanks(br.x);
  const zA = Math.min(b.zs + 16, br.s1 - br.rampS - 6);     // south tower z (larger z)
  const zB = Math.max(b.zn - 16, br.s0 + br.rampN + 6);     // north tower z
  br.mainSpan = [zB, zA];
  return { zA, zB, b };
}

function buildRoadBridge(br, D, roads, colliders, lights) {
  const X = br.x, hw = br.road.width / 2, sw = br.road.sidewalk, W = br.road.width + 2 * sw;
  const Y = br.deckY;
  const info = { name: br.name, kind: br.kind, x: X, yAt: br.yAt, seg: br.seg };
  switch (br.kind) {
    case 'suspension': {
      const { zA, zB } = bankSpan(br);
      deck(br, D, roads, colliders, lights, { rail: 'steel', piers: 'ramps', pierEvery: 32, glowStrip: WARM });
      const TH = 66, legX = W / 2 + 2.2;
      for (const zt of [zA, zB]) {
        const base = baseAt(X, zt);
        const top = Y + TH;
        for (const s of [-1, 1]) {
          const x = X + s * legX;
          D.add('box', x, base + (top - base) / 2, zt, 3.6, top - base, 5.2, C.ivory, MATTE);
          colliders.addBox(x, base, zt, 3.6, top - base, 5.2, 'building');
          D.add('box', x, top + 1.2, zt, 4.4, 2.4, 6, C.ivory, MATTE);
          D.add('sphere', x, top + 3.1, zt, 1.1, 1.1, 1.1, linRGB(1, 0.1, 0.05), [-8, 0, 0.5, 1]);
        }
        for (const [f, hgt] of [[0.62, 4], [0.84, 5], [1.0, 3]]) {
          const y = Y + TH * f - (f === 1 ? 2 : 0);
          D.add('box', X, y, zt, legX * 2 - 3.6, hgt, 4.2, C.ivory, MATTE);
        }
        for (const s of [-1, 1]) D.add('box', X + s * legX, Y + TH * 0.5, zt - 2.7, 0.5, TH * 0.9, 0.12, COOL, glow(2.6));
      }
      // cables: main span parabola; side spans straight to the ramp
      const top = Y + TH + 1;
      for (const s of [-1, 1]) {
        const x = X + s * legX;
        const pts = [];
        const n = 28;
        for (let i = 0; i <= n; i++) {
          const t = i / n, z = zB + (zA - zB) * t;
          pts.push([x, top - (top - (Y + 4.5)) * (1 - 4 * (t - 0.5) ** 2), z]);
        }
        for (let i = 0; i < n; i++) {
          D.beam(pts[i], pts[i + 1], 0.55, C.cable, METAL, 'cyl6');
          if (i % 1 === 0 && i > 0) D.beam([x - s * 0.01, br.yAt(pts[i][2]) + 0.9, pts[i][2]], pts[i], 0.12, C.cable, METAL, 'cyl6');
          if (i % 2 === 0) D.add('sphere', pts[i][0], pts[i][1] + 0.4, pts[i][2], 0.45, 0.45, 0.45, COOL, glow(4));
        }
        for (const [zt, dir] of [[zA, 1], [zB, -1]]) {
          const zEnd = zt + dir * 100;
          const yEnd = br.yAt(zEnd) + 1.5;
          const m = 14;
          let prev = [x, top, zt];
          for (let i = 1; i <= m; i++) {
            const t = i / m;
            const cur = [x, top + (yEnd - top) * t + 3 * Math.sin(Math.PI * t) * 0.0, zt + dir * 100 * t];
            D.beam(prev, cur, 0.5, C.cable, METAL, 'cyl6');
            if (i < m && i % 1 === 0) D.beam([x, br.yAt(cur[2]) + 0.9, cur[2]], cur, 0.1, C.cable, METAL, 'cyl6');
            prev = cur;
          }
        }
      }
      break;
    }
    case 'cable': {
      const { zA, zB } = bankSpan(br);
      deck(br, D, roads, colliders, lights, { rail: 'glass', piers: 'ramps', pierEvery: 30, glowStrip: COOL, thick: 1.5 });
      const TH = 72, legX = W / 2 + 1.2;
      for (const zt of [zA, zB]) {
        const base = baseAt(X, zt), top = Y + TH;
        for (const s of [-1, 1]) {
          const x = X + s * legX;
          // pylon leans inward at the top (A/H hybrid)
          D.add('box', x, base + (top - base) / 2, zt, 3.0, top - base, 4.4, C.graphite, METAL);
          colliders.addBox(x, base, zt, 3.0, top - base, 4.4, 'building');
          D.beam([x, top - 6, zt], [X + s * 2.2, top + 8, zt], 2.6, C.graphite, METAL);
          D.add('box', x, Y + TH * 0.5, zt, 0.3, TH * 0.8, 4.5, COOL, glow(2.2));
        }
        D.add('box', X, Y + 2 - 0.9, zt, legX * 2, 1.6, 4.4, C.graphite, METAL);   // deck-level strut
        D.add('box', X, Y + TH * 0.62, zt, legX * 2 - 3, 1.6, 3.6, C.graphite, METAL);
        D.add('sphere', X, top + 9, zt, 1.1, 1.1, 1.1, linRGB(1, 0.1, 0.05), [-8, 0, 0.5, 1]);
        // fans of stays, two planes, both directions
        const n = 11;
        for (const dir of [1, -1]) {
          if (zt === zA && dir === 1 && false) continue;
          for (let k = 1; k <= n; k++) {
            const zd = zt + dir * (14 + k * 11);
            if (zd > br.s1 - 4 || zd < br.s0 + 4) continue;
            const yTop = top - 4 - (n - k) * 2.2;
            for (const s of [-1, 1]) {
              const xd = X + s * (W / 2 - 1.0);
              D.beam([X + s * (legX - 0.2), yTop, zt], [xd, br.yAt(zd) + 0.4, zd], 0.22, C.cable, METAL, 'cyl6');
            }
          }
        }
        lights.push({ x: X, z: zt, r: 36, c: [0.6, 0.85, 1], y: Y + 30 });
      }
      break;
    }
    case 'arch': {
      const { zA, zB } = bankSpan(br);
      deck(br, D, roads, colliders, lights, { rail: 'steel', piers: 'ramps', pierEvery: 34, glowStrip: WARM });
      const RISE = 40, N = 30, legX = W / 2 + 0.8;
      for (const s of [-1, 1]) {
        const x = X + s * legX;
        let prev = null;
        for (let i = 0; i <= N; i++) {
          const t = i / N, z = zB + (zA - zB) * t;
          const y = Y + 0.6 + Math.sin(Math.PI * t) ** 0.9 * RISE;
          const cur = [x + s * 1.0 * Math.sin(Math.PI * t), y, z];
          if (prev) D.beam(prev, cur, 2.4 + 0.8 * Math.cos(Math.PI * t) ** 2, C.bronze, METAL);
          if (i > 0 && i < N && i % 1 === 0) {
            D.beam([x, br.yAt(z) + 0.8, z], cur, 0.16, C.cable, METAL, 'cyl6');
          }
          if (i % 2 === 1 && i < N) D.add('sphere', cur[0], cur[1] + 1.4, cur[2], 0.5, 0.5, 0.5, WARM, glow(4));
          prev = cur;
        }
      }
      // wind bracing across the crown
      for (let i = 8; i <= 22; i += 2) {
        const t = i / N, z = zB + (zA - zB) * t;
        const y = Y + 0.6 + Math.sin(Math.PI * t) ** 0.9 * RISE;
        D.beam([X - legX - Math.sin(Math.PI * t), y, z], [X + legX + Math.sin(Math.PI * t), y, z], 1.0, C.bronze, METAL);
      }
      // skewbacks sit on bank piers
      for (const zt of [zA, zB]) {
        const base = baseAt(X, zt);
        for (const s of [-1, 1]) {
          D.add('box', X + s * legX, base + (Y - 1 - base) / 2, zt, 4.2, Y - 1 - base, 5, C.concD, MATTE);
          colliders.addBox(X + s * legX, base, zt, 4.2, Y - 1 - base, 5, 'pillar');
        }
      }
      lights.push({ x: X, z: (zA + zB) / 2, r: 60, c: [1, 0.78, 0.5], y: Y + 20 });
      break;
    }
    case 'truss': {
      const { zA, zB } = bankSpan(br);
      deck(br, D, roads, colliders, lights, { rail: 'steel', piers: 'ramps', pierEvery: 30, glowStrip: COOL, thick: 1.6 });
      const TH = 15, legX = W / 2 + 0.4, P = 15;
      const z0 = zB, z1 = zA, n = Math.max(2, Math.round((z1 - z0) / P)), pl = (z1 - z0) / n;
      for (const s of [-1, 1]) {
        const x = X + s * legX;
        D.beam([x, Y + TH, z0], [x, Y + TH, z1], 1.1, C.green, METAL);
        D.beam([x, Y + 0.4, z0], [x, Y + 0.4, z1], 1.0, C.green, METAL);
        for (let i = 0; i <= n; i++) {
          const z = z0 + i * pl;
          D.beam([x, Y + 0.4, z], [x, Y + TH, z], 0.8, C.green, METAL);
          if (i < n) {
            const flip = i % 2 === 0;
            D.beam([x, flip ? Y + 0.4 : Y + TH, z], [x, flip ? Y + TH : Y + 0.4, z + pl], 0.65, C.green, METAL);
          }
        }
        D.beam([x, Y + TH + 0.6, z0], [x, Y + TH + 0.6, z1], 0.14, COOL, glow(3));
      }
      for (let i = 0; i <= n; i += 2) {
        const z = z0 + i * pl;
        D.beam([X - legX, Y + TH - 0.4, z], [X + legX, Y + TH - 0.4, z], 0.7, C.green, METAL);
        if (i % 4 === 0) {
          D.add('box', X, Y + TH - 2.2, z, W * 0.7, 0.6, 0.4, C.sign, [0.4, 0.1, 0.6, 0]);   // portal sign band
          D.add('box', X, Y + TH - 2.2, z - 0.25, W * 0.5, 0.22, 0.05, linRGB(1, 0.85, 0.4), glow(2.8));
        }
      }
      for (const zt of [zA, zB]) {
        const base = baseAt(X, zt);
        for (const s of [-1, 1]) {
          D.add('box', X + s * legX, base + (Y - 1 - base) / 2, zt, 3.6, Y - 1 - base, 4.4, C.concD, MATTE);
          colliders.addBox(X + s * legX, base, zt, 3.6, Y - 1 - base, 4.4, 'pillar');
        }
      }
      break;
    }
    default: {   // conventional concrete bridge
      deck(br, D, roads, colliders, lights, { rail: 'concrete', piers: 'all', pierEvery: br.viaduct ? 30 : 36, glowStrip: WARM });
      // pylons of lamps with banners at both entries
      for (const zEnd of [br.s0 + 14, br.s1 - 14]) {
        for (const s of [-1, 1]) {
          D.add('box', X + s * (W / 2 + 0.3), br.yAt(zEnd) + 2.4, zEnd, 1.4, 4.8, 1.4, C.concD, MATTE);
          D.add('box', X + s * (W / 2 + 0.3), br.yAt(zEnd) + 5.1, zEnd, 1.0, 0.6, 1.0, WARM, glow(3));
        }
      }
    }
  }
  return info;
}

// ---------------------------------------------------------------------------
// pedestrian / cycle bridges: a deck from the south bank to the north bank
// with ramps, built in the river corridor at a fixed x.
// ---------------------------------------------------------------------------
function buildFootbridge(fb, D, colliders, lights) {
  const b = riverBanks(fb.x);
  const Y = fb.deckY;
  const RAMP = Math.max(48, Y * 8);
  // deck runs from zS (south land) to zN (north land)
  // never run a ramp into the River Drives that hug the water
  const zS = Math.min(b.zs + RAMP * 0.9, GEO.zSouthLand - 3), zN = Math.max(b.zn - RAMP * 0.9, GEO.zNorthLand + 3);
  const yAt = (z) => {
    const t = Math.min((zS - z) / RAMP, (z - zN) / RAMP, 1);
    const k = Math.max(0, t);
    return Y * (0.5 - 0.5 * Math.cos(Math.PI * k));
  };
  const hw = fb.style === 'helix' ? 5.5 : 4.5;
  const info = { name: fb.name, kind: 'foot', x: fb.x, yAt, zS, zN, hw, style: fb.style, ped: true };
  const step = 6;
  const wood = C.wood;
  for (let z = zN; z < zS; z += step) {
    const z1 = Math.min(zS, z + step), zc = (z + z1) / 2, ya = yAt(z), yb = yAt(z1), ym = (ya + yb) / 2;
    const len = Math.hypot(z1 - z, yb - ya), pitch = Math.atan2(ya - yb, z1 - z);   // z grows south; yAt(z) low at both ends
    D.add('box', fb.x, ym - 0.45, zc, hw * 2 + 0.6, 0.8, len, C.concL, MATTE, 0, pitch);
    D.add('box', fb.x + 0.0, ym - 0.04, zc, hw * 2 - 0.6, 0.1, len, wood, MATTE, 0, pitch);
    // dashed cycle lane stripe
    D.add('box', fb.x - hw * 0.45, ym + 0.03, zc, 0.12, 0.03, len * 0.6, linRGB(0.9, 0.9, 0.9), MATTE, 0, pitch);
    for (const s of [-1, 1]) {
      D.add('box', fb.x + s * (hw + 0.1), ym + 0.6, zc, 0.07, 1.1, len, C.glass, GLASS, 0, pitch);
      D.add('box', fb.x + s * (hw + 0.1), ym + 1.2, zc, 0.14, 0.09, len, C.steel, METAL, 0, pitch);
      D.add('box', fb.x + s * (hw - 0.2), ym + 0.14, zc, 0.12, 0.05, len, COOL, glow(2.8));
    }
    const nSl = Math.max(1, Math.ceil((z1 - z) / 2));
    for (let k = 0; k < nSl; k++) {
      const q0 = z + ((z1 - z) * k) / nSl, q1 = z + ((z1 - z) * (k + 1)) / nSl, a = yAt(q0), b2 = yAt(q1);
      const lo = Math.min(a, b2), hi = Math.max(a, b2);
      colliders.addBox(fb.x, lo - 1.0, (q0 + q1) / 2, hw * 2 + 0.8, hi - lo + 1.1, q1 - q0, 'deck');
    }
    if (ym > 1.5 && (Math.round(z / step) % 5 === 0)) {
      const base = baseAt(fb.x, zc);
      for (const s of [-1, 1]) {
        D.add('box', fb.x + s * (hw - 0.8), base + (ym - 0.9 - base) / 2, zc, 1.2, ym - 0.9 - base, 1.6, C.concD, MATTE);
        colliders.addBox(fb.x + s * (hw - 0.8), base, zc, 1.2, ym - 0.9 - base, 1.6, 'pillar');
      }
    }
    if (Math.round(z / step) % 6 === 0) {
      for (const s of [-1, 1]) lights.push({ x: fb.x + s * hw, z: zc, r: 11, c: [0.75, 0.9, 1], y: ym + 1 });
    }
  }
  const zSp = b.zs - 6, zNp = b.zn + 6;      // span between bank piers
  if (fb.style === 'tiedArch') {
    const RISE = 17, N = 18;
    for (const s of [-1, 1]) {
      const x = fb.x + s * (hw + 0.4);
      let prev = null;
      for (let i = 0; i <= N; i++) {
        const t = i / N, z = zNp + (zSp - zNp) * t, y = Y + Math.sin(Math.PI * t) * RISE;
        const cur = [x + s * 0.8 * Math.sin(Math.PI * t), y, z];
        if (prev) D.beam(prev, cur, 0.8, C.white, METAL);
        if (i > 0 && i < N) D.beam([x, Y + 0.2, z], cur, 0.07, C.white, METAL);
        if (i % 3 === 0 && i > 0 && i < N) D.add('sphere', cur[0], cur[1] + 0.8, cur[2], 0.4, 0.4, 0.4, COOL, glow(3));
        prev = cur;
      }
    }
    for (let i = 5; i <= 13; i += 2) {
      const t = i / N, z = zNp + (zSp - zNp) * t, y = Y + Math.sin(Math.PI * t) * RISE;
      D.beam([fb.x - hw - 0.4 - 0.8 * Math.sin(Math.PI * t), y, z], [fb.x + hw + 0.4 + 0.8 * Math.sin(Math.PI * t), y, z], 0.4, C.white, METAL);
    }
  } else if (fb.style === 'cableFoot') {
    // single inclined mast on the north bank with a fan of stays
    const zt = zNp + 30, base = baseAt(fb.x, zt), H = 46;
    D.beam([fb.x + hw + 3, base, zt + 6], [fb.x + 1, Y + H, zt - 4], 2.0, C.ivory, MATTE);
    colliders.addBox(fb.x + hw + 3, base, zt + 6, 3, Y + 4 - base, 4, 'building');
    for (let k = 0; k < 12; k++) {
      const zd = zt + 12 + k * ((zSp - zt - 14) / 11);
      const yTop = Y + H - 3 - k * 0.9;
      for (const s of [-1, 1]) D.beam([fb.x + 0.5 + s * 0.4, yTop, zt - 3 + k * 0.15], [fb.x + s * (hw + 0.2), yAt(zd) + 0.9, zd], 0.14, C.cable, METAL, 'cyl6');
    }
    D.add('sphere', fb.x + 1, Y + H + 1.5, zt - 4, 0.9, 0.9, 0.9, linRGB(1, 0.1, 0.05), [-8, 0, 0.5, 1]);
    lights.push({ x: fb.x, z: zt, r: 26, c: [0.6, 0.85, 1], y: Y + 15 });
  } else if (fb.style === 'helix') {
    // viewing platform over the water + spiral ramp towers at both landings
    const zc = (zSp + zNp) / 2;
    D.add('box', fb.x + hw + 4, Y - 0.3, zc, 8, 0.7, 14, C.concL, MATTE);
    D.add('box', fb.x + hw + 4, Y + 0.7, zc, 7.6, 0.07, 13.6, C.glass, GLASS);
    D.add('box', fb.x + hw + 8, Y + 0.7, zc, 0.07, 1.4, 14, C.glass, GLASS);
    colliders.addBox(fb.x + hw + 4, Y - 1.0, zc, 8, 1.0, 14, 'deck');
    pier(D, colliders, fb.x + hw + 4, zc, Y - 0.7, 2.4, 3, 'cyl');
    for (let i = 0; i < 8; i++) {
      const z = zNp + 10 + i * ((zSp - zNp - 20) / 7), y = Y + 12 * (1 - ((i - 3.5) / 3.5) ** 2) * 0.55;
      for (const s of [-1, 1]) D.beam([fb.x + s * (hw + 0.2), Y + 1.2, z], [fb.x + s * (hw + 0.2), y + 3, z], 0.22, C.ivory, METAL);
    }
    for (const s of [-1, 1]) {
      let prev = [fb.x + s * (hw + 0.2), Y + 1.2, zNp + 10];
      for (let i = 1; i <= 8; i++) {
        const z = zNp + 10 + i * ((zSp - zNp - 20) / 8), y = Y + 1.2 + 12 * 0.55 * (1 - ((i - 4) / 4) ** 2);
        const cur = [fb.x + s * (hw + 0.2), y, z];
        D.beam(prev, cur, 0.3, C.ivory, METAL);
        prev = cur;
      }
    }
  }
  return info;
}

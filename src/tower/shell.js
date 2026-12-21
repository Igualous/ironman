import { linRGB } from '../city/geobuf.js';
import { TOWER, ROOMS, ELEVATOR, CAB, OBSTACLES, hangarPods, GANTRY } from './plan.js';
import { SUITS } from '../suits.js';

// ---------------------------------------------------------------------------
// Permanent (always loaded) parts of the Stark Tower interior: the hollow
// collider set and the bare room shells. They are part of the merged city
// detail mesh, so from the street you see lit rooms behind the glass even
// before the furnished interior streams in.
// ---------------------------------------------------------------------------

const M = {
  floorLobby: [linRGB(0.34, 0.35, 0.37), [0, 0.25, 0.28, 0]],
  floorDark: [linRGB(0.13, 0.14, 0.16), [0, 0.45, 0.32, 0]],
  wall: [linRGB(0.2, 0.22, 0.25), [0, 0.35, 0.5, 0]],
  wallLobby: [linRGB(0.42, 0.42, 0.41), [0, 0.1, 0.55, 0]],
  ceiling: [linRGB(0.1, 0.11, 0.12), [0, 0.2, 0.7, 0]],
  strip: [linRGB(0.75, 0.93, 1), [1.6, 0, 0.4, 0]],
  stripWarm: [linRGB(1, 0.86, 0.66), [1.4, 0, 0.4, 0]],
  frame: [linRGB(0.5, 0.53, 0.57), [0, 0.85, 0.3, 0]],
};

// Colliders: every tier is solid except its room volume, which is carved
// out of the footprint as four surrounding slabs plus a ceiling block.
export function towerColliders(colliders, cx, cz) {
  const box = (xa, xb, y0, y1, za, zb, tag = 'building') => {
    const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb), z0 = Math.min(za, zb), z1 = Math.max(za, zb);
    if (x1 - x0 < 0.01 || z1 - z0 < 0.01 || y1 - y0 < 0.01) return;
    colliders.addBox(cx + (x0 + x1) / 2, y0, cz + (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, tag);
  };
  TOWER.tiers.forEach(([ty0, ty1, w, d], ti) => {
    const fw = (w * TOWER.colliderInset) / 2, fd = (d * TOWER.colliderInset) / 2;
    const R = Object.values(ROOMS).find((r) => r.tier === ti);
    if (!R) { box(-fw, fw, ty0, ty1, -fd, fd); return; }
    const V = R.vest;
    const O = {
      x0: Math.min(-fw, R.x0), x1: Math.max(fw, R.x1),
      z0: Math.min(-fd, R.z0, V ? V.z0 : 0), z1: Math.max(fd, R.z1),
    };
    box(-fw, fw, ty0, R.y0, -fd, fd);                       // below the room
    box(O.x0, O.x1, R.y1, ty1, O.z0, O.z1, 'deck');         // ceiling block
    const y0 = R.y0, y1 = R.y1;
    box(O.x0, R.x0, y0, y1, O.z0, O.z1);                    // west
    box(R.x1, O.x1, y0, y1, O.z0, O.z1);                    // east
    box(R.x0, R.x1, y0, y1, R.z1, O.z1);                    // south
    if (V) {
      box(R.x0, V.x0, y0, y1, O.z0, R.z0);
      box(V.x1, R.x1, y0, y1, O.z0, R.z0);
      box(V.x0, V.x1, y0, y1, O.z0, V.z0);
    } else {
      box(R.x0, R.x1, y0, y1, O.z0, R.z0);                  // north
    }
    // glass curtain with an automatic door
    const F = R.front;
    if (F) {
      const z0 = F.side === 'south' ? F.z - 0.3 : F.z, z1 = z0 + 0.3;
      box(F.x0, F.door[0], y0, y1, z0, z1);
      box(F.door[1], F.x1, y0, y1, z0, z1);
      box(F.door[0], F.door[1], y0 + 3.4, y1, z0, z1);      // transom over the door
    }
    // elevator cab walls
    const key = Object.keys(ROOMS).find((k) => ROOMS[k] === R);
    const E = ELEVATOR[key];
    const hw = CAB.w / 2, hd = CAB.d / 2, back = E.z - E.face * hd, front = E.z + E.face * hd;
    for (const s of [-1, 1]) box(E.x + s * hw, E.x + s * (hw + 0.3), y0, y0 + CAB.h + 0.4, back, front);
    box(E.x - hw - 0.3, E.x + hw + 0.3, y0, y0 + CAB.h + 0.4, back, back - E.face * 0.3);
    for (const s of [-1, 1]) box(E.x + s * 1.2, E.x + s * hw, y0, y0 + CAB.h + 0.4, front, front + E.face * 0.25);
    box(E.x - hw, E.x + hw, y0 + CAB.h, y0 + CAB.h + 0.4, back, front, 'deck');
  });
  // walkway from the hangar glass out to the landing pad
  const H = ROOMS.hangar;
  box(-2.8, 2.8, H.y0 - 1.2, H.y0, -17.2, H.front.z);

  // furniture
  for (const [key, list] of Object.entries(OBSTACLES)) {
    const y0 = ROOMS[key].y0;
    for (const o of list) box(o.x0, o.x1, y0, y0 + o.h, o.z0, o.z1);
  }
  // gantry platform (a low step) and armor pods: platform, back frame, and
  // the suit itself (switched off while its pod stands empty)
  box(GANTRY.x - 1.6, GANTRY.x + 1.6, H.y0, H.y0 + 0.22, GANTRY.z - 1.6, GANTRY.z + 1.6);
  const bodies = [];
  for (const p of hangarPods(SUITS.length)) {
    const fx = -Math.sin(p.rot), fz = -Math.cos(p.rot);
    box(p.x - 1.1, p.x + 1.1, H.y0, H.y0 + 0.32, p.z - 1.1, p.z + 1.1);
    const bx = p.x - fx * 1.05, bz = p.z - fz * 1.05;
    const along = Math.abs(fx) > 0.5;   // frame runs across the facing direction
    box(bx - (along ? 0.2 : 0.95), bx + (along ? 0.2 : 0.95), H.y0, H.y0 + 3.6, bz - (along ? 0.95 : 0.2), bz + (along ? 0.95 : 0.2));
    const c = colliders.addBox(cx + p.x, H.y0 + 0.32, cz + p.z, 1.0, 2.5, 1.0, 'building');
    c.home = { min: c.min.clone(), max: c.max.clone() };
    bodies.push(c);
  }
  return { podBodies: bodies };
}

// switch a pod's suit collider on/off without touching the spatial index
export function setPodBody(c, on) {
  if (on) { c.min.copy(c.home.min); c.max.copy(c.home.max); }
  else { c.min.set(c.home.min.x, -1e4, c.home.min.z); c.max.set(c.home.max.x, -1e4 + 0.01, c.home.max.z); }
}

// Bare room shells: floor, ceiling, walls with light strips.
export function towerRooms(D, cx, cz) {
  const b = (x, y, z, sx, sy, sz, [c, det]) => D.add('box', cx + x, y, cz + z, sx, sy, sz, c, det);
  for (const [key, R] of Object.entries(ROOMS)) {
    const lobby = key === 'lobby';
    const W = R.x1 - R.x0, Dd = R.z1 - R.z0, Hh = R.y1 - R.y0;
    const mx = (R.x0 + R.x1) / 2, mz = (R.z0 + R.z1) / 2;
    const wallM = lobby ? M.wallLobby : M.wall;
    // floor + ceiling slabs (vestibule included)
    b(mx, R.y0 - 0.2, mz, W, 0.4, Dd, lobby ? M.floorLobby : M.floorDark);
    b(mx, R.y1 + 0.25, mz, W, 0.5, Dd, M.ceiling);
    if (R.vest) {
      const V = R.vest;
      b((V.x0 + V.x1) / 2, R.y0 - 0.2, (V.z0 + V.z1) / 2, V.x1 - V.x0, 0.4, V.z1 - V.z0, M.floorDark);
      b((V.x0 + V.x1) / 2, R.y1 + 0.25, (V.z0 + V.z1) / 2, V.x1 - V.x0, 0.5, V.z1 - V.z0, M.ceiling);
      for (const s of [-1, 1]) b(s > 0 ? V.x1 + 0.2 : V.x0 - 0.2, R.y0 + Hh / 2, (V.z0 + V.z1) / 2, 0.4, Hh, V.z1 - V.z0, wallM);
      for (const [a, c] of [[R.x0, V.x0], [V.x1, R.x1]]) b((a + c) / 2, R.y0 + Hh / 2, R.z0 - 0.2, c - a, Hh, 0.4, wallM);
    }
    // walls (the front side is glass, built by the tower module)
    const front = R.front?.side;
    b(R.x0 - 0.2, R.y0 + Hh / 2, mz, 0.4, Hh, Dd, wallM);
    b(R.x1 + 0.2, R.y0 + Hh / 2, mz, 0.4, Hh, Dd, wallM);
    if (front !== 'south') b(mx, R.y0 + Hh / 2, R.z1 + 0.2, W, Hh, 0.4, wallM);
    if (front !== 'north' && !R.vest) b(mx, R.y0 + Hh / 2, R.z0 - 0.2, W, Hh, 0.4, wallM);
    // ceiling light troughs
    const rows = Math.max(2, Math.round(Dd / 6));
    for (let i = 0; i < rows; i++) {
      const z = R.z0 + (i + 0.5) * (Dd / rows);
      b(mx, R.y1 - 0.05, z, W - 4, 0.12, 0.5, lobby ? M.stripWarm : M.strip);
    }
    // skirting + mid-height accent lines on the side walls
    for (const s of [-1, 1]) {
      const x = s < 0 ? R.x0 + 0.02 : R.x1 - 0.02;
      b(x, R.y0 + 0.12, mz, 0.06, 0.06, Dd - 0.4, M.strip);
      b(x, R.y0 + 4.2, mz, 0.06, 0.05, Dd - 0.4, lobby ? M.stripWarm : M.strip);
    }
    // structural ribs on the side walls
    for (let z = R.z0 + 3; z < R.z1 - 1; z += 6) {
      for (const s of [-1, 1]) b(s < 0 ? R.x0 + 0.25 : R.x1 - 0.25, R.y0 + Hh / 2, z, 0.5, Hh, 0.7, M.frame);
    }
  }
}

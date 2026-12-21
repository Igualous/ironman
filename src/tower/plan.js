// ---------------------------------------------------------------------------
// Stark Tower floor plan — the single source of truth shared by the city
// builder (shell openings, colliders, permanent room shells) and the lazily
// loaded interior (furniture, armory, elevators, lights).
//
// Coordinates are tower-local: x east, z south, origin at the tower axis.
// The tower faces south (+z) onto the central plaza; the landing pad hangs
// off the north face (-z) at the hangar level.
// ---------------------------------------------------------------------------

export const TOWER = {
  zOff: 6,          // tower axis offset from its block centre
  H: 300,
  chamfer: 0.22,    // corner chamfer as a fraction of the tier width
  // [y0, y1, width (x), depth (z)]
  tiers: [[0, 150, 54, 46], [150, 230, 46, 38], [230, 272, 38, 31], [272, 300, 30, 24]],
  colliderInset: 0.95,
};

// Rooms. `y0` is the walkable floor, `y1` the ceiling. `front` names the
// facade the room opens through (glass curtain with sliding doors).
export const ROOMS = {
  lobby: {
    label: 'LOBBY', floor: 'G', tier: 0,
    x0: -15, x1: 15, z0: -14, z1: 23, y0: 0.16, y1: 12,
    front: { side: 'south', z: 23, x0: -15, x1: 15, door: [-2.6, 2.6] },
  },
  lab: {
    label: 'R&D LAB', floor: '52', tier: 1,
    x0: -17, x1: 17, z0: -12, z1: 12, y0: 214, y1: 226,
  },
  hangar: {
    label: 'ARMORY', floor: '56', tier: 2,
    x0: -13.5, x1: 13.5, z0: -12.5, z1: 12, y0: 232.8, y1: 250,
    // vestibule out to the north glass and the landing pad
    vest: { x0: -10.6, x1: 10.6, z0: -15.5, z1: -12.5 },
    front: { side: 'north', z: -15.5, x0: -10.6, x1: 10.6, door: [-2.6, 2.6] },
  },
};
export const FLOOR_ORDER = ['lobby', 'lab', 'hangar'];

// Elevator cabs (one bank per floor; the cab interior is 4 × 4 m).
// `face` is the z direction the doors open toward.
export const ELEVATOR = {
  lobby: { x: 0, z: -11.8, face: 1 },
  lab: { x: 0, z: 9.8, face: -1 },
  hangar: { x: 0, z: 9.8, face: -1 },
};
export const CAB = { w: 4, d: 4, h: 3.4 };

// Landing pad (already part of the tower silhouette): centre, radius, top.
export const PAD = { z: -22, r: 7.5, y: 232.8 };

// Armor display pods in the hangar: along the side walls and the back wall,
// leaving the elevator (back centre) and the pad door (front) clear.
export function hangarPods(count) {
  const R = ROOMS.hangar;
  const slots = [];
  // west + east walls, facing the room centre
  for (const [x, face] of [[R.x0 + 2.4, -Math.PI / 2], [R.x1 - 2.4, Math.PI / 2]]) {
    for (let i = 0; i < 4; i++) slots.push({ x, z: -8.6 + i * 4.6, rot: face });
  }
  // back wall either side of the elevator, facing north
  for (const x of [-8.2, -4.4, 4.4, 8.2]) slots.push({ x, z: R.z1 - 2.2, rot: 0 });
  // order: back wall first (closest to the elevator), then the sides
  const order = [8, 9, 10, 11, 3, 7, 2, 6, 1, 5, 0, 4];
  return order.slice(0, count).map((i) => slots[i]);
}
// rotation convention: suits face -z at rot 0; a pod with rot r faces
// direction (-sin r, -cos r). Back-wall pods (z ≈ +10) must face -z → rot 0.

// The gantry where the suit-up happens (centre of the hangar floor).
export const GANTRY = { x: 0, z: 0.5 };

// Furniture footprints that block movement (tower-local, heights above the
// room floor). The interior builder dresses exactly these volumes.
export const OBSTACLES = {
  lobby: [
    { id: 'desk', x0: -4.1, x1: 4.1, z0: 3.5, z1: 6.5, h: 1.15 },
    { id: 'holo', x0: -1.3, x1: 1.3, z0: 13.7, z1: 16.3, h: 1.0 },
    { id: 'pillar', x0: -9.6, x1: -8.4, z0: 7.4, z1: 8.6, h: 12 },
    { id: 'pillar', x0: 8.4, x1: 9.6, z0: 7.4, z1: 8.6, h: 12 },
    { id: 'pillar', x0: -9.6, x1: -8.4, z0: -4.6, z1: -3.4, h: 12 },
    { id: 'pillar', x0: 8.4, x1: 9.6, z0: -4.6, z1: -3.4, h: 12 },
    { id: 'bench', x0: -11.5, x1: -8.5, z0: 15.6, z1: 16.4, h: 0.48 },
    { id: 'bench', x0: 8.5, x1: 11.5, z0: 15.6, z1: 16.4, h: 0.48 },
    { id: 'planter', x0: -14.4, x1: -12.6, z0: 19.6, z1: 21.4, h: 0.9 },
    { id: 'planter', x0: 12.6, x1: 14.4, z0: 19.6, z1: 21.4, h: 0.9 },
    { id: 'planter', x0: -14.4, x1: -12.6, z0: -12.6, z1: -10.8, h: 0.9 },
    { id: 'planter', x0: 12.6, x1: 14.4, z0: -12.6, z1: -10.8, h: 0.9 },
  ],
  lab: [
    { id: 'holotable', x0: -2.1, x1: 2.1, z0: -2.1, z1: 2.1, h: 1.0 },
    { id: 'bench', x0: -16.2, x1: -13.6, z0: -8, z1: -2, h: 0.95 },
    { id: 'bench', x0: -16.2, x1: -13.6, z0: 2, z1: 8, h: 0.95 },
    { id: 'bench', x0: 13.6, x1: 16.2, z0: 2, z1: 8, h: 0.95 },
    { id: 'rack', x0: -15.5, x1: -6, z0: -11.9, z1: -10.7, h: 2.6 },
    { id: 'rack', x0: 6, x1: 15.5, z0: -11.9, z1: -10.7, h: 2.6 },
    { id: 'frame', x0: 10.2, x1: 14.6, z0: -7.6, z1: -3.2, h: 4.2 },
    { id: 'arm', x0: -7.4, x1: -6.6, z0: -6.4, z1: -5.6, h: 1.2 },
    { id: 'arm', x0: 6.6, x1: 7.4, z0: 4.6, z1: 5.4, h: 1.2 },
    { id: 'bench', x0: -9, x1: -5, z0: 5.6, z1: 7.2, h: 0.95 },
  ],
  hangar: [
    { id: 'terminal', x0: 3.4, x1: 4.8, z0: 2.6, z1: 3.6, h: 1.15 },
    { id: 'gantryPost', x0: -2.3, x1: -1.7, z0: -1.8, z1: -1.2, h: 5.6 },
    { id: 'gantryPost', x0: 1.7, x1: 2.3, z0: -1.8, z1: -1.2, h: 5.6 },
    { id: 'gantryPost', x0: -2.3, x1: -1.7, z0: 2.2, z1: 2.8, h: 5.6 },
    { id: 'gantryPost', x0: 1.7, x1: 2.3, z0: 2.2, z1: 2.8, h: 5.6 },
  ],
};

// ---------------------------------------------------------------------------
// Pick up and carry a rescued civilian to a safe zone (one at a time):
// hover within reach for a moment to lift him; the victim follows the hero
// until he enters the zone. If the hero goes down the victim is dropped.
// ---------------------------------------------------------------------------
import * as THREE from 'three';
import { civSet } from './civ.js';
import { nearestBay, crewDeliver } from '../../../city/health.js';

const RING = new THREE.TorusGeometry(1, 0.06, 6, 40).rotateX(Math.PI / 2);
const TENT = new THREE.BoxGeometry(5, 3, 4), CROSS = new THREE.BoxGeometry(1.6, 0.4, 0.2), CROSS2 = new THREE.BoxGeometry(0.4, 1.6, 0.2);
const M_TENT = new THREE.MeshStandardMaterial({ color: 0xe8ecef, roughness: 0.8 }), M_RED = new THREE.MeshBasicMaterial({ color: 0xe0242b });
const M_RING = new THREE.MeshBasicMaterial({ color: 0x5dffa8, transparent: true, opacity: 0.8 });

// ambulance-bay zone (health.js units): floor ring + vertical beam + bobbing arrow; fallback is the medic tent
const BAY_R = 6, BAY_RANGE = 900;
const BEAM = new THREE.CylinderGeometry(1.3, 1.3, 90, 14, 1, true).translate(0, 45, 0), ARROW = new THREE.ConeGeometry(1.6, 3.4, 4).rotateX(Math.PI);
const M_BEAM = new THREE.MeshBasicMaterial({ color: 0x5dffa8, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
const M_BAYRING = new THREE.MeshBasicMaterial({ color: 0x9dffd0, transparent: true, opacity: 0.95 });
function makeBayZone(ctx, unit) {
  const g = new THREE.Group(), b = unit.bay;
  const ring = new THREE.Mesh(RING, M_BAYRING); ring.scale.setScalar(BAY_R); ring.position.y = 0.4;
  const beam = new THREE.Mesh(BEAM, M_BEAM); beam.position.y = 0.2;
  const arrow = new THREE.Mesh(ARROW, M_BAYRING); arrow.position.y = 9;
  g.add(ring, beam, arrow); g.position.set(b.x, b.y, b.z); ctx.scene.add(g);
  return { x: b.x, y: b.y, z: b.z, r: BAY_R, group: g, ring, arrow, beam, bay: unit, hint: 0, t: 0 };
}

// a visible safe zone: medic tent + green ring. With a health unit within ~900 m the zone is its AMBULANCE BAY instead.
export function makeZone(ctx, x, z, r = 9, yy = null) {
  const nb = nearestBay({ x, z }, BAY_RANGE);
  if (nb) return makeBayZone(ctx, nb.unit);
  const g = new THREE.Group(), y = yy ?? ctx.world.groundHeight(x, z);
  const tent = new THREE.Mesh(TENT, M_TENT); tent.position.y = 1.5;
  const c1 = new THREE.Mesh(CROSS, M_RED), c2 = new THREE.Mesh(CROSS2, M_RED); c1.position.set(0, 2.4, 2.05); c2.position.set(0, 2.4, 2.05);
  const ring = new THREE.Mesh(RING, M_RING); ring.scale.setScalar(r); ring.position.y = 0.3;
  g.add(tent, c1, c2, ring); g.position.set(x, y, z); ctx.scene.add(g);
  return { x, y, z, r, group: g, ring };
}
export function dropZone(ctx, zone) { if (zone) ctx.scene.remove(zone.group); }

export function carryTick(ctx, ev, victims, zone, dt, canTake = () => true) {
  const E = ev.ent, p = ctx.player.position, done = [];
  if (zone) zone.ring.rotation.y += dt * 0.6;
  if (zone?.bay) { zone.t += dt; zone.arrow.position.y = 9 + Math.sin(zone.t * 3) * 0.8; zone.arrow.rotation.y += dt * 1.6; zone.hint -= dt; }
  const cur = E.carrying;
  if (cur) {
    if (ctx.player.dead) {                                       // dropped
      cur.mode = 'carried' === cur.mode ? 'wave' : cur.mode; E.carrying = null; civSet(cur, 'wave');
      cur.position.y = ctx.world.groundHeight(cur.position.x, cur.position.z) + 1; cur.group.rotation.z = 0;
      return done;
    }
    const yaw = ctx.player.yaw || 0;
    cur.position.set(p.x - Math.sin(yaw) * 0.7, p.y - 1.1, p.z - Math.cos(yaw) * 0.7);
    cur.group.rotation.set(0, yaw, Math.PI / 2.4);
    const dxz = zone ? Math.hypot(p.x - zone.x, p.z - zone.z) : Infinity;
    // bay: inside the ring, low (landed / hovering at the kerb) and nearly stopped - brushing the building does not count
    const inside = zone && dxz < zone.r && (zone.bay ? p.y < zone.y + 4 && ctx.player.speed < 7 : p.y < zone.y + 10);
    if (inside) {
      E.carrying = null; cur.group.rotation.set(0, 0, 0);
      civSet(cur, 'cheer'); cur.delivered = true; done.push(cur);
      if (zone.bay && crewDeliver(ctx, zone.bay, cur)) ctx.mgr.ui.toast('VICTIM DELIVERED', `Paramedics from ${zone.bay.name} are taking over.`, 'rescue');
      else {
        cur.position.set(zone.x + (Math.random() - 0.5) * 5, zone.y + 1.0, zone.z + (Math.random() - 0.5) * 5);
        ctx.mgr.ui.toast('VICTIM DELIVERED', 'Medics are taking over.', 'rescue');
      }
    } else if (zone?.bay && dxz < zone.r * 3 && p.y < zone.y + 40 && zone.hint <= 0) {
      zone.hint = 6; ctx.mgr.ui.toast('LAND IN THE AMBULANCE BAY', 'Come in low and slow, inside the green ring.', 'rescue');
    }
    return done;
  }
  for (const c of victims) {
    if (!c || c.delivered || c.dead || !c.group.visible || !canTake(c)) continue;
    const d = c.position.distanceTo(p);
    c.hold = d < 7 ? (c.hold || 0) + dt : Math.max(0, (c.hold || 0) - dt * 0.6);
    if (c.hold > 1.3) {
      c.hold = 0; E.carrying = c; civSet(c, 'carried'); c.mode = 'carried'; c.hostOf = null;
      ctx.mgr.ui.toast('VICTIM SECURED', zone?.bay ? `Take them to the ambulance bay at ${zone.bay.name}.` : zone ? 'Take them to the medic tent.' : 'Hold on.', 'rescue');
      if (zone?.bay && !zone.told) { zone.told = true; ctx.mgr.setObj(ev, 'save', { text: 'Carry every victim to the hospital ambulance bay' }); }
      break;
    }
  }
  return done;
}

// ---------------------------------------------------------------------------
// Carry PROPS (cargo crates, loose signs, civilian cars) one at a time.
//   zone {x,z,r,y}: the target ring. `out: true` inverts it - the prop counts as
//   delivered once it is carried OUT of the ring (cars in a danger zone).
// item: { group, position, delivered, held, baseY?, lift, reach, car? (actor) }
// ---------------------------------------------------------------------------
const M_SAFE = new THREE.MeshBasicMaterial({ color: 0x5dffa8, transparent: true, opacity: 0.7 });
const M_DANGER = new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.75 });

// a plain ring on the ground (no tent): safe = green, danger = red
export function makeRing(ctx, x, z, r, danger = false, yy = null) {
  const g = new THREE.Group(), y = yy ?? ctx.world.groundHeight(x, z);
  const ring = new THREE.Mesh(RING, danger ? M_DANGER : M_SAFE); ring.scale.setScalar(r); ring.position.y = 0.3;
  g.add(ring); g.position.set(x, y, z); ctx.scene.add(g);
  return { x, y, z, r, group: g, ring };
}

function settle(ctx, it) {
  it.held = false; it.hold = 0;
  if (it.car) it.car.inside = false;
  it.group.rotation.x = 0; it.group.rotation.z = 0;
  const gy = it.baseY ?? ctx.world.groundHeight(it.position.x, it.position.z);
  it.position.y = gy + (it.lift ?? 1);
}

// returns the items delivered this frame
export function propTick(ctx, ev, items, zone, dt, o = {}) {
  const E = ev.ent, p = ctx.player.position, done = [], out = !!o.out;
  if (zone) zone.ring.rotation.y += dt * 0.6;
  const cur = E.carryP;
  if (cur) {
    if (ctx.player.dead) { E.carryP = null; settle(ctx, cur); return done; }
    if (cur.owner !== zone) return done;                           // held for another list / zone
    const yaw = ctx.player.yaw || 0, dy = cur.car ? 3 : 2;
    cur.position.set(p.x - Math.sin(yaw) * 0.8, p.y - dy, p.z - Math.cos(yaw) * 0.8);
    cur.group.rotation.y = yaw;
    const d = Math.hypot(p.x - zone.x, p.z - zone.z);
    if (out ? d > zone.r + 3 : (d < zone.r && p.y < zone.y + 12)) {
      E.carryP = null; settle(ctx, cur);
      cur.delivered = true; done.push(cur);
      ctx.mgr.ui.toast(out ? 'VEHICLE CLEARED' : 'SECURED', out ? 'It is out of the danger zone.' : 'It cannot fall now.', o.cat || 'rescue');
    }
    return done;
  }
  if (E.carrying) return done;                                     // already holding a victim
  for (const it of items) {
    if (!it || it.delivered || it.gone || !it.group.visible || (o.canTake && !o.canTake(it))) continue;
    const d = it.position.distanceTo(p);
    it.hold = d < (it.reach ?? 8) ? (it.hold || 0) + dt : Math.max(0, (it.hold || 0) - dt * 0.6);
    if (it.hold > 1.3) {
      it.hold = 0; it.held = true; E.carryP = it; it.owner = zone;
      if (it.car) it.car.inside = true;                            // keep the ground sweep off a lifted car
      ctx.mgr.ui.toast(out ? 'VEHICLE LIFTED' : 'GOT IT', out ? 'Carry it out of the red zone.' : 'Take it to the marked area.', o.cat || 'rescue');
      break;
    }
  }
  return done;
}

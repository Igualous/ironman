// Gameplay statistics + exploration tracking. Pure observers: they read the
// player each frame (cheap) and listen to the bus; nothing here alters play.
import { bus } from '../bus.js';
import { POIS, districtOf } from '../../city/districts.js';
import { actSave } from './save.js';
import { RIVER_Z } from './defs.js';

export class Tracker {
  constructor({ player, world, enemies }) {
    Object.assign(this, { player, world, enemies });
    this.prev = player.position.clone(); this.air = 0; this.lastKill = -9; this.chain = 0; this.clock = 0; this._acc = 0; this._flushAcc = 0;
    this.wasGround = true; this.hp = player.health; this.noDmg = 0;
    const prevKill = enemies.onKill;   // missions installs its own handler; chain ours
    const self = this;
    enemies.onKill = function (e) { if (prevKill) prevKill.call(this, e); self.kill(e); };
    this.parks = [];
    const N = world.layout.north;
    if (N?.central) this.parks.push({ id: 'central', ...N.central });
    if (N?.reserve) this.parks.push({ id: 'reserve', ...N.reserve });
  }
  kill(e) {
    if (e.__abort) return;
    const S = actSave.data.stats; S.kills++;
    if (e.kind === 'drone') S.drones++;
    if (e.kind === 'boss') S.bosses++;
    this.chain = this.clock - this.lastKill < 3.2 ? this.chain + 1 : 1; this.lastKill = this.clock;
    S.combo = Math.max(S.combo, this.chain);
    actSave.touch();
    bus.emit('kill', { enemy: e });
  }
  update(dt) {
    const P = this.player, S = actSave.data.stats, p = P.position;
    this.clock += dt;
    const d = p.distanceTo(this.prev);
    if (d < 150) S.dist += d;
    this.prev.copy(p);
    S.playT += dt;
    if (!P.grounded && !P.dead) { S.flightT += dt; this.air += dt; S.noLand = Math.max(S.noLand, this.air); } else { if (!this.wasGround) bus.emit('land', {}); this.air = 0; }
    this.wasGround = P.grounded;
    S.maxSpeed = Math.max(S.maxSpeed, P.speed);
    if (P.health < this.hp - 0.01) bus.emit('damage', { amount: this.hp - P.health }); this.hp = P.health;
    const id = P.def?.id; if (id) { const u = actSave.data.seen.armorUse; u[id] = (u[id] || 0) + dt; }
    this._acc += dt; this._flushAcc += dt;
    if (this._acc > 0.5) { this._acc = 0; this._explore(); actSave.touch(); }
    if (this._flushAcc > 8) { this._flushAcc = 0; actSave.flush(); }
  }
  _explore() {
    const P = this.player, p = P.position, seen = actSave.data.seen;
    if (P.indoors) return;
    const dist = districtOf(p.x, p.z);
    if (!seen.districts.includes(dist)) { seen.districts.push(dist); bus.emit('district', { id: dist }); }
    for (const poi of POIS) {
      const key = poi.name + '@' + poi.at[0];
      if (!seen.pois.includes(key) && Math.hypot(p.x - poi.at[0], p.z - poi.at[1]) < 110) { seen.pois.push(key); bus.emit('poi', { key, name: poi.name }); }
    }
    if (Math.abs(p.z - RIVER_Z) < 130) { const seg = Math.round(p.x / 400); const k = 'r' + seg; if (Math.abs(p.x) < 2000 && !seen.river.includes(k)) seen.river.push(k); }
    for (const pk of this.parks) if (!seen.parks.includes(pk.id) && p.x > pk.x0 && p.x < pk.x0 + pk.w && p.z > pk.z0 && p.z < pk.z0 + pk.d) seen.parks.push(pk.id);
    if (!seen.parks.includes('commons') && Math.abs(p.x) < 600 && p.z > 1250 && p.z < 1900) seen.parks.push('commons');
    const sid = P.def?.id; if (sid && !seen.suits.includes(sid)) { seen.suits.push(sid); bus.emit('suit', { id: sid }); }
  }
}
export const RIVER_SEGS = 11;   // x in [-2000..2000] by 400 -> -5..5

// Shared base class of every armor power (combat/abilities.js + combat/powers.js).
// A power is a small state machine: start() once, update(dt) every frame
// (false when finished), cancel() when interrupted.
// ------------------------------------------------------------- base class --
export class Ability {
  static meta = { name: 'ABILITY', short: 'ABILITY', cooldown: 6, energy: 10 };
  constructor(sys) {
    this.sys = sys;
    this.p = sys.player;
    this.S = this.p.suit;
    this.t = 0;
    this.phase = 'start';
    this.owner = 'ability:' + this.constructor.name;
  }
  get meta() { return this.constructor.meta; }
  get s() { return this.p.def.stats.scale || 1; }
  get dmg() { return this.p.def.stats.damage || 1; }
  get glow() { return this.p.def.glow; }
  get onGround() { return this.p.grounded || this.p.jumping; }
  // drive the body with a clip; hold() keeps it on the clip's held key
  body(kind, hold) { return this.p.combat.perform(kind, this.owner, { hold }); }
  letGo() { this.p.combat.release(this.owner); }
  cancel() { this.letGo(); this.cleanup(); }
  cleanup() {}
  start() {}
  update() { return false; }
}


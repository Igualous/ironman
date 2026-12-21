# Wanted system — module contract

GTA-style 5-level wanted system for Free Roam. One core plus three "forces".
Each file has ONE owner; never edit another owner's file. Need something from
another module → call its public API below (guard with `?.`), and list the
request in your final report.

| File(s) | Owner | What |
| --- | --- | --- |
| `core.js`, `ui.js`, `table.js`, `index.js`; edits in `main.js`, `audio.js`, `hud.js` (only if unavoidable), `src/world/heroes/*` (friendly-target filters), `src/hulk/roam.js` (filter) | W1 core | threat, levels, states, detection/LOS, crime hooks, HUD stars, radio/gunshot audio, integration |
| `ground.js` (+ `ground_*.js` helpers); edits in `src/world/events/crime/npcModel.js` (new looks: police, swat, soldier, shield), `src/world/events/actors.js` (new car kinds only, additive) | W2 ground | police cars, cops, roadblocks, SWAT, military trucks/armored, SHIELD cars/agents, troop drops |
| `air.js`, `aircraft.js` (models) (+ `air_*.js`) | W3 air | police heli, attack heli, troop heli, recon plane, fighter jets, drones |
| `heroes.js`, `hulkfoe.js` (+ `heroes_*.js`); additive, backward-compatible edits in `src/story/ch3/ally.js`, `battle.js`, `src/hulk/*.js` | W4 heroes | Black Widow + Hawkeye (L4), Hulk + Thor (L5) |
| `src/i18n/pt_wanted*.js` | each its own (`pt_wanted.js` W1, `_ground` W2, `_air` W3, `_heroes` W4) | Portuguese strings (already registered in i18n/index.js) |

All units must work ONLY in Free Roam (`state === 'playing'`); the core calls
`force.update(dt)` only then.

## Core API (`sys`, built by `createWanted(deps)` in core.js)

```js
deps = { scene, world, enemies, player, fx, hud, traffic, crowd, havoc, living, heroes, camera, quality, active: () => bool }
sys.deps                // the above
sys.ctx                 // living.ctx (actors = sys.ctx.actors: pooled thug()/car(), animate is run by the living manager)
sys.level               // 0..5 (integer)
sys.threat              // accumulated points
sys.state               // 'clear' | 'active' | 'lost' | 'search' | 'wide' | 'demob'
sys.lastKnown           // THREE.Vector3 — last confirmed player position (crimes and sightings update it)
sys.sinceSeen           // seconds since any unit confirmed a sighting
sys.time                // seconds since the pursuit started
sys.ground / sys.air / sys.heroes   // the force instances (may be null)

sys.crime(type, pos, meta?)       // add threat (TABLE in table.js), refresh lastKnown, reset decay
sys.report(unit, sees)            // a unit reports this tick: sees=true → lastKnown = player pos, state 'active'
sys.reveal(pos?)                  // the player was found where canSee() does not look (searched shop, src/world/interiors): same as a sighting
sys.canSee(fromPos, { range = 160, dir = null, fov = 2.2, air = false }) -> bool
                                  // distance + FOV + LOS (cached/throttled) + player.indoors + altitude/speed modifiers
sys.los(a, b) -> bool             // raw cached building LOS, budgeted per frame; do not call world.raycast yourself in loops
sys.register(e, { faction, kind, vehicle = false, label })
                                  // faction: 'police'|'military'|'shield'|'hero'; pushes e into enemies.list,
                                  // sets e.wanted = { faction, kind, vehicle, sys }, e.noAlly = true (friendly heroes ignore),
                                  // so player hits/kills on it become crimes automatically. Returns e.
sys.unregister(e)                 // remove from enemies.list (call on release)
sys.shoot(from, dir, speed, dmg, { sound = 'pistol'|'rifle'|'heavy'|null })   // enemies.fireShot + gunshot audio
sys.radio(text, who = 'DISPATCH') // rate-limited radio line (hud.jarvis + radio squelch); English, core translates with t()
sys.alert(text, lvl = 'warn')     // hud.alert wrapper (t() applied)
sys.budget() -> {                 // desired ACTIVE counts for current level, already scaled by quality preset
  policeCars, swatVans, armored, militaryTrucks, roadblocks, shieldCars, footCap,
  policeHeli, attackHeli, troopHeli, recon, jets, drones, shieldHeli,
  widow, hawk, hulk, thor }       // booleans as 0/1
sys.searchPoint(i) -> Vector3     // i-th search waypoint around lastKnown (spreads with state 'search'→'wide')
sys.on('level', fn(level, prev)) / sys.on('state', fn(state, prev))   // returns unsubscribe
sys.playerFlying() -> bool        // !player.grounded && altitude above ground > 6 m
```

## Force interface (W2 `GroundForce`, W3 `AirForce`, W4 `HeroForce`)

```js
export class GroundForce { constructor(sys) }   // likewise AirForce, HeroForce
force.update(dt)        // spawn/despawn toward sys.budget(); run AI; report sightings via sys.report/sys.canSee
force.units(out)        // push { position: Vector3, label, type: 'wanted' } for radar markers
force.clear(immediate)  // state 'demob' → units disengage (drive/fly away, then release);
                        // immediate=true → release everything now (respawn, story, menu)
force.dispose()
force.stats() -> { [kind]: activeCount }
```

Ground extra API (used by W3 troop helis and W4): `ground.dropTroops(pos, n, faction)`.

## Behaviour rules (all forces)

- State machine per unit with clear states; no random-only behaviour.
- While `sys.state === 'active'`: pursue/attack the player. 'lost'/'search':
  go to `sys.lastKnown` / `sys.searchPoint(i)`, look around, report if seen.
  'wide': spread farther (helis bigger radius). 'demob': disengage and release.
- Stagger attacks: no unit fires every frame; telegraph, cooldowns, reposition.
- Spawn out of view (behind camera or > 150 m, not inside buildings: use
  `findOpenGround`/`spotOk` from crime/ground.js, `pickRoadSpot` from
  events/spawner.js, `world.pointInSolid`); release beyond ~700 m.
- AI far from the player (> 250 m) updates at a reduced rate.
- Gate firing on `!player.dead`. Every created object is pooled or disposed.
- Damage the player only through `player.takeDamage(n, fromPos)` (+ `hud.damageFlash()`), or `sys.shoot`.
- Unit objects pushed to enemies.list need: `alive, health, maxHealth, radius, position, takeDamage(amt, hitPos)`;
  use `enemies._damage(e, amt, hit)` inside takeDamage for standard death handling.
- Never `pool: 'thug'` semantics leaking into friendly-hero targeting: always go through `sys.register`.

## Testing

- Dev hook (DEV builds): `window.__GAME__.wanted` = sys, plus `sys.dev.setLevel(n)`, `sys.dev.add(pts)`, `sys.dev.hide()` (forces lost-contact), `sys.dev.stats()`.
- Run your own Vite WITHOUT HMR (other agents are editing src/ in parallel):
  `npx vite --config scripts/dev/vite.nohmr.config.js --port <yours> --strictPort`
  Ports: W1 5721, W2 5722, W3 5723, W4 5724. Kill only your own server at the end.
- Free Roam boot in headless Playwright: copy the boot steps from `scripts/dev/newmissions.mjs` or `scripts/dev/catalog.mjs`
  (`?quality=low`, launch Chrome with `--use-angle=vulkan --enable-gpu --ignore-gpu-blocklist`). Headless runs at low FPS: count game time.
- Test script name: `scripts/dev/wanted_<core|ground|air|heroes>.mjs`.

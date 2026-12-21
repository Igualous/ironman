# Existing systems to reuse (mapped 2026-12-21; line numbers approximate)

## main.js
- frame() ~1169; Free Roam = state==='playing'. Order: player.update, weapons.update, enemies.update, missions.update, living?.update, acts?.update, heroes?.update, havoc.update, simulateCity (world/traffic/crowd/heli). Systems built in boot() 160-200 (living=createLiving({...}), heroes=createHeroes({...,active:()=>state!=='story'})). URL flags ?noevents/?noheroes pattern. window.__GAME__ ~320 (DEV only). enemies.clearAll ~1028, player.respawn 1029/1043, returnToHub ~889. Radar markers chain ~1300: missions.markers() -> living.markers() -> acts.markers(); radarMarkers max 20.

## Player (player.js)
takeDamage(amount, fromPos) ~278 (blocking, death sets dead=true, no respawn). Fields: position, velocity, speed, grounded, boosting, dead, health, def.stats.{maxHealth,scale}, indoors (tower only), yaw, pitch, shake, cineInvuln. Convention: P.takeDamage(n, from); hud.damageFlash(); P.shake=...

## Player -> world damage
- life/havoc.js: raycast, segment, hit(h,at,dir,dmg,force,src), beam(h,at,dir,dps,dt), blast(pos,r,dmg,force) (queued), punch(pos,dir,str), shot(from,impact). Cars -> traffic.damage(v,amount,point,impulse,src); peds -> crowd.knock(p,from,force) (peds never die). Wrap pattern: world/events/crime/hooks.js:9 wraps havoc.blast.
- life/traffic.js: damage() ~876 stages dmg>=.25/.5, hp<=0 destroyed; _destroy() ~930 calls this.onDestroyed?.(v, center) (UNUSED HOOK). Vehicle: type ('police','ambulance','sedan',...), emergency, hp, maxHp, dmg, destroyed, mode ('lane','phys','stalled','wreck','parked'), x/y/z/yaw/v. traffic.near, sphere(pos,r,out), carsNear, addDanger, raycast, alarm (>0.2 sirens on all emergency cars + scares city; don't hold it), densityNear. Traffic police cars are plain lane cars (no chase/shoot).
- enemies.js: weapons/aim iterate enemies.list (alive, position, radius or parts[{center,r}]). takeDamage -> enemies._damage(e,amt,hit) ~232: onHit, death -> explosion (sparks if pool==='thug'), e.onDeath() else scene.remove, enemies.onKill(e). Optional knock(dir,power), vel. Heroes patch enemies._damage with a kill gate (world/heroes/host.js) — CHAIN, don't replace.
- world/bus.js: on/off/emit; events kill{enemy}, damage, hero:met, bigevent:*, villain:*. No crime events yet.

## Crime/event framework (world/events/)
- manager.js LivingWorld ctx = {mgr, scene, world, enemies, player, fx, hud, env, traffic, crowd, havoc, actors, large, THREE}. living.ctx, living.actors, living.largeDir, living.map, living.ui.toast(title,sub,cat).
- actors.js Actors: thug({leader,tint,look}) humanoid rig (kind 'merc', pool 'thug', health 70/220, radius 1.6, shotT, bhv, an); car(kind) pooled box car (sedan, crew, truck, moto, boat, military; pool 'car'); civilian(), wreck(), release(a), place(a,x,z,y,lift), sanitize(), animate(dt,ctx) (manager calls it). thugAI(a,dt,player,aggressive,range) -> enemies.fireShot.
- crime/npcModel.js lookOf(kind, style, {tint,leader,n}): kinds common|robber|merc|gang|security|tech|armored|specialist (~250-267). makeRig/dressRig; npcAnim.js initAnim/animateActor.
- crime/driver.js Driver(world,{x,z,heading,skill 1..3,vmax,bridges,nodeIds,goal}); step(dt,{threat:{x,z,dist,los},obstacles,throttle,cap,hold}) -> x,z,h,speed; flees threat; pick(from,prev,threat); goal option exists (check). nearestNode, neighbours, nodeOk. Reference: events/types/chase.js (sync Actors.car to Driver, crewTick, setBhv, keepOut).
- crime/crew.js crewTick(ctx,a,dt,o) foot behaviours (fight, flee, arrest, dismount). civ.js scareCrowd(ctx,pos,r).
- crime/ground.js findOpenGround(world,x,z,r,maxD,water,opts), spotOk, isBlocked, isInsideBuilding, waterAt. spawner.js pickRoadSpot(world,center,minD,maxD,filter), CONFIG.
- types/paramilitary.js: CAPS by quality.key; spawnHeli/heliTick ~298-345 (gunship in enemies.list kind 'heli' hp 380, orbit + altitude hold + world.supportHeight rooftop clearance, telegraphed bursts enemies.fireShot(from,dir,140,5), crash state + havoc.blast, audio.createEmitter('heli')); missileTick (homing, slow turn, hurt(ctx,28)); los(ctx,a,b) ~44 samples 9 points; hurt(ctx,n,from) ~42; hud.setBoss pattern ~327.
- paramil/models.js makeHeli(K) ~64 {group,rotor,tail,lamp,cone} (nose -z, rocket pods, searchlight cone); makeMissile(K); acquireKit()/releaseKit().
- Spawn ranges in events: ~330-520 m, despawn 480-820 m.

## Enemies / projectiles
enemies.spawnDrone(pos) (flying 45 hp, orbit 70 m), fireShot(from,dir,speed,dmg) pool 160 shared, silent, hits player only, world collision pointInSolid. Richer bolts: story/ch3/battle.js Battle.bolt(from,dir,speed,dmg,team,color,opts) team 'foe' hits player+allies, 'ally' hits enemies.list; zap/ring/shock(pos,R,dmg,push,{player}). No jet/fighter model exists anywhere.

## Heroes
- story/ch3/heroes.js makeHero(id) ids cap/thor/widow/hawk/spider (Hero extends Human, weaponPoint, pose, lookTarget).
- story/ch3/ally.js Ally(mission/host, id, pos, {yaw}); SPEC hp thor 1600, widow 700, hawk 700; widow dual pistols + wrist shock + dodge roll; hawk arrows 58 dmg (every 4th explosive); thor hammer swing, slam shock, lightning call 110 dmg up to 5 foes, leaps. Modes fight/follow/script/formation/free; ally.hurt(dmg,from) knockdown 5 s. Targets host.enemies.list (!e.ally && !e.noAlly), targetOk(e). Melee _meleeAt checks B.m.enemies.list.
- world/heroes/index.js HeroDirector (pooled heroes, routines.js, MAX_BY_QUALITY, spawn(id,{pos})); host.js makeHost({scene,world,enemies,player,fx,hud}) duck-typed mission host (patches enemies._damage kill gate). Hostile plan: private host whose enemies = {list:[playerProxy]} where proxy = {alive, position:player.position, radius 1.5, takeDamage:(a,p)=>player.takeDamage(a,p)}; own Battle; register a wrapper entry in the real enemies.list (takeDamage -> ally.hurt) via sys.register(faction 'hero'). Do NOT push the player proxy into the shared enemies.list.
- Hulk: hulk/hulk.js Hulk(front): place(pos,yaw), jump(plan), attack(name,target,side), hurt(amount,from), update(dt,camera), units(out), hitUnit(u,impulse,why,dmg), _decide/_planChase/_planSlam; front.pickTarget(h) -> {unit,count,center}. hulk/roam.js RoamFront/RoamHulk (friendly roaming hulk, owned by hero director, hulkroam.js; largeHulkBusy). jump.js JumpPlanner. Runtime scale HULK_SCALE=2. Never run hostile Hulk alongside the friendly roaming Hulk or the Leviathan front.
- Thor has no free flight in code (Ally leap + ctl.flight routine). Flight must be new.

## LOS / world
world.pointInSolid(v), world.raycast(o,dir,maxT,step=3) (marching, costly: throttle), groundHeight(x,z), supportHeight(x,z,fromY,step), isWater, solid.near(...), colliders (tag 'building', min/max). player.indoors only in the tower. No tunnel detection.

## HUD / i18n / audio / map
- hud.js: DOM ids under #hud. Add widgets by createElement + injected CSS (pattern events/ui.js, var(--hud), var(--gold), var(--hud-dim)). hud.alert(text,'warn'|'crit',secs), hud.banner(text), hud.jarvis(text, who) (spoken only for who==='JARVIS'), damageFlash, hitmarker, showBoss/setBoss/hideBoss, updateMarkers(camera, entries, playerPos).
- i18n: t('English') -> pt; DOM text auto-translated; canvas/speech need t(). {0} placeholders.
- audio.js singleton (ctx null until init): explosion(big,pos), impact(pos), carCrunch, glassBreak, tireScreech, scream, horn, thunder, missile(), missileWhoosh(), cannonFire(), minigunLoop(), slam(), warning(), ui(freq,vol); createEmitter('siren'|'heli'|'alarm'|'fire'|'engine') -> em.set(pos,level), em.stop(). No gunshot/radio/jet yet. One-shots gated by admit(name,pos) GATED table (~86, ~1565): register new names.
- map.js CityMap: canvas, render() ~131 draws mgr.events; no marker API (add an extraDraw callback); setWaypoint(x,z).

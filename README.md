# IRON MAN — Legion Protocol

VIDEO: https://x.com/TheAaryanKapoor/status/2065242326654451950

A free-roam Iron Man game in the browser: full flight, combat, missions, ten
suits, and a living procedural city with traffic, pedestrians, weather and a
day/night cycle. Built with Three.js. No asset files: every model, texture,
and sound is generated in code.

## Run it

```sh
npm install
npm run dev
```

Open the printed URL (default http://localhost:5173). The city is generated
behind a loading screen, which takes a few seconds. Pick a suit and a graphics
preset, hit **INITIALIZE SUIT**, and click the screen to capture the mouse.

## Controls

| Input | Action |
| --- | --- |
| Mouse | Look / steer |
| W A S D | Thrust (W flies where you look) |
| Space | Jump · double-tap: take off · in flight (hold): ascend |
| C | Descend / land · on foot: slow walk |
| Shift or Tab | Boost (supersonic, drains reactor) · on foot: run |
| S (in flight) | Universal brake: slows climb, descent and glide; hold C to descend and land softly (S + C also works; hanging <1.5 m above a surface lands by itself) |
| LMB | On foot: 4-hit punch combo, auto-dash to a distant foe · flying: repulsor blasts |
| RMB (hold) | Unibeam (charge → fire) |
| E | Armor special — Marks I–VII micro-missiles, Mark 42 prehensile strike, Mark 50 nano laser array, Mark 85 nano cannon, War Machine heavy ordnance, Hulkbuster seismic slam, Stealth phantom blitz (inside Stark Tower: interact) |
| 1–9, 0 | Switch armor mid-flight |
| M | Start the next mission |
| V | First-person toggle |
| T | Advance time of day (+2 h) |
| Y | Cycle weather |
| O | Cycle graphics quality |
| Esc / P | Pause |

## Suits

Each suit is built procedurally from curved, beveled armor plates wrapped onto
an articulated body: five-finger hands, segmented abdomen, opening back and calf
flaps. Suits differ in geometry as well as colour: reactor shape, plate
segmentation, bulk, and extras.

1. **Mark III** — classic red and gold
2. **Mark VI** — triangular reactor, split chest plates, forearm pods
3. **Mark VII** — robust combat armor with shoulder missile pods
4. **Mark XLII** — heavily segmented, gold-dominant, emissive seams
5. **Mark L** — nanotech: seamless plates, hex micro-structure, hex reactor
6. **Mark LXXXV** — refined final armor, rounded plates
7. **Mark II** — brushed-silver prototype with rivets
8. **War Machine** — gunmetal, shoulder minigun
9. **Hulkbuster** — maximum bulk, armor and damage
10. **Shadow Protocol** — fastest in the fleet, stealth finish

Switching suits plays a nano-assembly effect where the plates build outward
from the arc reactor.

### Armor mechanics

Each suit is a rig of about 90 pivots and 170 parts. The neck is three stacked
rings that share the head's rotation. A clavicle unit carries the pauldron and
lifts it at a reduced rate as the arm rises. Elbow caps and kneecaps sit on
half-angle pivots, inner-elbow and rear-knee pleats compress as the joint
folds, hip tassets follow the thigh, and toe caps hinge at the ball of the
foot. Hands have three-phalanx fingers, a two-joint thumb and knuckle guards,
with named poses (`src/armor/rig.js`). Each Mark has its own mask outline, eye
apertures, mouth grille, crest, pauldrons, forearms and boots (`style.design`
in `src/suits.js`). Plated suits assemble piece by piece; nanotech suits grow
out from the reactor. Painted plates use one of three paint batches with
micro-scratches. In flight, **F** punches, **Q** dodges and holding **R**
guards.

Validation sheet: `/dev/armorcheck.html?suit=mk6&view=front|back|side|persp|helmet|chest|hand|knee|foot&pose=rest|bend|fist|punch&asm=0.5`

## The city

- Road network with avenues (with medians), boulevards (bike lanes and
  parking) and streets. Signalized junctions, stop signs and a roundabout.
- Every marking is drawn procedurally: lanes, crosswalks, stop lines, cracks,
  patches, manholes and tire tracks.
- Districts: downtown skyscrapers (setback, chamfered, twisted, tapered,
  cylindrical, exoskeleton), commercial mid-rises, residential towers with
  balconies, brick row houses with fire escapes and water towers, an
  industrial zone, parks, plazas and parking lots. Stark Tower stands north of
  the central plaza.
- Windows use interior mapping, so you see real rooms behind the glass. Rooms
  light up at night.
- River with a suspension bridge, an elevated expressway with ramps into
  tunnel portals, and a cut-and-cover park tunnel.
- Traffic follows the lane graph and obeys the signals. Vehicles include cars,
  SUVs, taxis, buses, trucks, motorcycles, police cars and ambulances. Sirens
  start in combat.
- Pedestrians walk the sidewalks and wait at crosswalks. They look up, point,
  film and cheer when you fly low. Gunfire, blasts and low supersonic passes
  make them scream and run, duck and cover, or sprint for the nearest wall.
  Hits and blasts knock people off their feet; they get up and run (nobody
  dies).
- Vehicles take damage from repulsors, the unibeam, missiles, punches and the
  suit flying into them. Damage shows in stages: dents and scratches, then
  smoke and dead lights, then fire and an explosion that leaves a burnt wreck.
  Struck cars are thrown, roll and skid, stall in the lane, or burn out. Parked
  cars set off alarms, and traffic brakes, honks and steers around wrecks.

## Stark Tower

Stark Tower is a working building. Walk in through the automatic doors on the
plaza, or land on the pad at the top.

- **Lobby (G):** reception desk, arc-reactor hologram, news screens and the
  elevator.
- **R&D Lab (L52):** holo-table with a suit schematic, workbenches, server
  racks, and a Mark VII in the maintenance frame with welding arms working on
  it.
- **Armory (L56):** one lit pod for every armor, a suit-up gantry, an armory
  terminal and glass doors out to the landing pad.

Controls inside the tower:

- Press **E** at the elevator, then **1–3**, to change floors.
- Press **E** at a pod or the terminal to open the suit-selection cards. Use
  **A/D** to browse, **E** to suit up and **Q** to cancel.
- The gantry then plays the same assembly sequence the menus use. It takes the
  current armor off, builds the new one, and leaves you standing on the gantry.

Unlocks carry over, and the city keeps running the whole time. Your worn
armor's pod stands empty, and locked suits are marked. Weapons are safed
indoors and hostiles lose track of you.
- Weather: clear, overcast, rain, thunderstorm (lightning and thunder) and fog.
  The day/night cycle runs a full day in about 24 minutes.

## Missions

1. **Training Day** — checkpoint-ring calibration flight
2. **Swarm Protocol** — clear 12 hunter-killer drones
3. **Rooftop Siege** — destroy 6 anti-air turrets
4. **Leviathan** — capital-ship boss fight

## Story Mode

The main menu now opens on a mode hub: **Story Mode**, **Free Roam** and
**Armory**. Story Mode is a chapter-based campaign; chapter 1, *Iron Man:
Genesis*, is fully playable. The other seven chapters (Iron Man 2 through
Endgame) are listed as "in development" and use the same runtime when they
are built.

| # | Mission | You play | Core gameplay |
| --- | --- | --- | --- |
| 1 | Desert Ambush | Tony in a suit | Look around from the humvee, then run between boulders under fire |
| 2 | Captivity | Tony, unarmored | Explore the cell, avoid the guards' suspicion, plan with Yinsen |
| 3 | Forging the Mark I | Tony at the bench | Eight build stages, each a different hands-on task; the suit grows on the rack |
| 4 | Breakout | Mark I | Heavy armor with flamethrowers, a rocket, punches and heat; fight out, burn the arsenal, failed flight |
| 5 | Homecoming | Tony | Press conference, Pepper, J.A.R.V.I.S., project files, holograms, fabrication bay |
| 6 | Evolution | Mark II → Mark III | Robotic suit-up, hover stability test, ring course, altitude icing, paint choice, trials |
| 7 | First Strike | Mark III | Village assault: threat scan, hostage rescue, depots, technicals and a tank |
| 8 | Iron Monger | Mark III | Three-phase boss fight, then "I am Iron Man." and credits |

- Progress autosaves to `localStorage` (`ironman.story.v1`): completed
  missions, current mission and checkpoint, unlocked suits, upgrades and R&D
  points. Each mission has checkpoints; failing offers a retry from the last
  one.
- Unlocks: finishing Mission 6 unlocks the **Mark II** and finishing the
  chapter unlocks the **Mark III** in Free Roam and the Armory. All other suits
  stay available in Free Roam as before. Add `?unlockall` to the URL to bypass
  the locks.
- Dialogue shows subtitles with the speaker's name and uses the browser's
  speech synthesis for voices, with lip-sync. Voice can be turned off from the
  chapter select or pause screen.
- Story controls: `E` interact, `C` crouch, `SHIFT` sprint, `F` punch (Mark I),
  `ESC` pause, `SPACE` skip a dialogue line, hold `ENTER` to fast-forward
  cutscenes. Suit missions use the Free Roam flight controls.
- Every character, suit, vehicle and set is procedural (no external assets),
  and the music and sound are synthesized.
- Dev deep link: `/?story=im1-m4&cp=hall` boots straight into a mission at a
  checkpoint. `node scripts/dev/story.mjs im1-m4 /tmp/m4 hall` screenshots it.

## Code map

| Path | What |
| --- | --- |
| `src/armor/` | Plate geometry kit and suit builder |
| `src/city/` | Layout, roads, facade shader, buildings, landmarks, props, collision index |
| `src/env/` | Sky, weather, day/night, rain, lightning |
| `src/life/` | Traffic (with signals, damage and wrecks, and a helicopter), the GPU-skinned crowd, and `havoc.js` (weapon/suit hits on civilians) |
| `src/tower/` | Stark Tower: floor plan (`plan.js`), shell and colliders, streamed interior, elevators and armory |
| `src/fx/`, `src/particles.js` | Thruster plumes, particles, smoke, trails, dynamic lights |
| `src/audio.js` | Synthesized, spatialized audio engine |
| `src/quality.js` | Graphics presets |
| `src/story/` | Story Mode: runtime (`index.js`), campaign data (`campaign.js`), save, dialogue, cinematics, scheduler |
| `src/story/missions/` | One module per mission, loaded on demand |
| `src/story/actors/` | Procedural humans, Mark I, Iron Monger, vehicles and props |
| `src/story/ctl/`, `src/story/ai/` | On-foot / Mark I / suit controllers and the infantry AI |
| `src/story/env/` | Desert, cave complex, workshop, Malibu sets |

## Dev

- `npm run build` — production build
- Start a dev server on port 5199 first: `npx vite --port 5199`
- `node scripts/smoke.mjs` — headless smoke test: boots the game, flies, fires,
  starts a mission and takes screenshots. Set `SHOTS=dir` to choose the output
  folder.
- `node scripts/dev/roam.mjs out '<steps json>'` — launches Free Roam and runs
  scripted steps (eval, keys, screenshots). `window.__GAME__.tower` and
  `.havoc` are exposed in dev builds.
- `node scripts/check-turrets.mjs` — checks that turrets spawn on exposed roofs
- `dev/armor.html` and `dev/city.html` — standalone suit and city viewers, for
  example `/dev/armor.html?suits=mk7,mk42&rot=0.6` or
  `/dev/city.html?h=21&w=storm&pos=0,60,300&look=0,40,0`
- `scripts/dev/*.mjs` — headed screenshot, frame-time and triangle-budget
  probes (they need a display)

# Lesson 39b: Light effects

**Goal:** Make lights flicker, strobe, glow and switch on and off.
**Branch:** lesson/39b-light-effects · **Date:** 2026-12-22

## Observable outcome

📸 In Freedoom2's MAP01, the blinking (special 1), glowing (8), strobing (13) and flickering (17) sectors change brightness in the browser. A Playwright spec stands at a fixed spot, checks the browser's frame hash against core's at two tics, and saves both frames as screenshots (`npm run test:e2e -- lights`). A unit test prints each light thinker's brightness tic by tic for a fixed RNG (`npm test -- src/core/sim/specials/lights`).

## In plain English

A room's brightness in this engine is a single number on the sector, from 0 (black) to 255 (full bright). To make a light flicker you don't need new pictures or any lighting maths: you just change that number every few tics, and the renderer, which already reads it every frame, re-lights everything in the room. Each flickering room gets a tiny worker of its own, a *light thinker*, like a kitchen timer: it counts down, and when it rings it switches the light between "bright" and "dim" and sets itself again. Where a light should look random (a broken tube, firelight), the timer is set from the engine's fixed list of random numbers, so a replay of the same game flickers in exactly the same way. A few map lines can also switch a tagged room's lights on, off, or into strobing. Without all this, every room would be lit like a photograph: the same forever.

## Key concepts

- **Light thinkers**: one small thinker per lit-up sector (`lightflash_t`, `strobe_t`, `glow_t`, `fireflicker_t`) that rewrites `sector.lightlevel`. The renderer already reads the light every frame, so nothing else changes.
- **Min and max light**: the bright level is the sector's own light at level start; the dim level is the darkest neighbour's (`P_FindMinSurroundingLight`). A mapper sets the range by lighting the room next door.
- **Timed with `P_Random`**: random blinks, the strobes' start offsets and the fire flicker roll the sim's RNG, so they're part of the deterministic sim (and of demo sync).
- **In sync vs out of sync**: a synchronised strobe (12, 13) starts on the first tic so every such sector flashes together; an unsynchronised one (2, 3, 4) starts after a random 1–8 tics.
- **Sector specials at level start**: `P_SpawnSpecials` walks the sectors and starts a thinker for 1, 2, 3, 4, 8, 12, 13 and 17, then clears the special (except 4, which also hurts).
- **Light lines**: walk-over and switch lines that set tagged sectors' light (`EV_LightTurnOn`, `EV_TurnTagLightsOff`) or start them strobing (`EV_StartLightStrobing`).

## The problem

A 1993 renderer can't afford real lighting: no light sources, no shadows, no per-pixel maths. Each sector has one brightness, and the renderer turns it into a colormap choice (Lesson 25). That's cheap, and it makes animated lighting cheap too: changing one byte on a sector re-lights everything drawn in it, walls, floor, ceiling and sprites, at no cost to the renderer. The work is moved into the sim as a handful of tiny state machines, each a few integers, run once a tic. Since the sim must replay exactly (demos record only input), any randomness comes from the fixed RNG table and runs in the same order every time.

## The idea

Where the light comes from and who changes it:

```mermaid
flowchart LR
  spawn["spawnSpecials<br/>(level start)"] -->|"sector special 1, 2, 3, 4, 8, 12, 13, 17"| th["light thinker<br/>(one per sector)"]
  lines["light lines<br/>(walk-over, switch)"] -->|"set level"| sec
  lines -->|"17: start strobing"| th
  th -->|"every tic: count down,<br/>then set bright or dim"| sec["sector.lightlevel"]
  rng["P_Random"] -.-> th
  sec --> r["renderer: colormap<br/>for walls, flats, sprites"]
```

The strobe, as a state machine (the blink and the flicker are the same shape, with random counts):

```mermaid
stateDiagram-v2
  [*] --> Bright: spawn (count 1 if in sync, else 1–8)
  Bright --> Dim: count reaches 0<br/>light = minlight, count = darktime
  Dim --> Bright: count reaches 0<br/>light = maxlight, count = brighttime (5)
```

The glow walks the light down and up by 8 a tic, bouncing off the ends:

```
light  200 192 184 … 112 104  96→104  112 … 192 200→192 …
dir     ↓   ↓   ↓      ↓   ↓   turn ↑   ↑      ↑  turn ↓
```

## Plan

- [x] 1. `findMinSurroundingLight` in `sectorUtils.ts`
- [x] 2. The strobe (`Strobe`, `spawnStrobeFlash`): in sync and out of sync (printed table)
- [x] 3. The blink, the glow and the flicker (`LightFlash`, `Glow`, `FireFlicker`; printed tables)
- [x] 4. Sector specials in `spawnSpecials` (1, 2, 3, 4, 8, 12, 13, 17)
- [x] 5. Light lines: `evLightTurnOn`, `evTurnTagLightsOff`, `evStartLightStrobing`, in the walk-over and use dispatch
- [x] 6. Real-WAD check + e2e spec and screenshots on MAP01

## What we built

### `src/core/sim/specials/sectorUtils.ts` → `findMinSurroundingLight` (test: `sectorUtils.test.ts`)
"How dark is the darkest room next door?", never answering brighter than the `max` it's given. Every light effect dims to this, so a mapper sets the range by lighting the neighbouring room.

```ts
let min = max;
for (const line of sec.lines) {
  const check = getNextSector(line, sec);           // null for a solid wall
  if (check && check.lightlevel < min) min = check.lightlevel;
}
```

### `src/core/sim/specials/lights.ts` (tests: `lights.test.ts`, `lights.freedoom.test.ts`)
The whole of p_lights.c: four small thinkers, their spawners, and the three line actions. Every thinker remembers its `sector` and rewrites `sector.lightlevel`; none of them claims the sector's `specialdata` (that's for floor and ceiling movers).

- **`Strobe`** (`strobe_t`/`T_StrobeFlash`) and **`spawnStrobeFlash(world, sector, fastOrSlow, inSync)`**: bright for `STROBEBRIGHT` (5) tics, dark for `FASTDARK` (15) or `SLOWDARK` (35). It has no "state" field: the sector's current light *is* the state.

  ```ts
  if (--this.count) return;
  if (this.sector.lightlevel === this.minlight) { this.sector.lightlevel = this.maxlight; this.count = this.brighttime; }
  else { this.sector.lightlevel = this.minlight; this.count = this.darktime; }
  …
  flash.count = inSync ? 1 : (world.rng.pRandom() & 7) + 1;   // in step, or 1–8 tics late
  ```

- **`LightFlash`** (`lightflash_t`/`T_LightFlash`) and **`spawnLightFlash`**: the broken light. Dark for `(P_Random() & 7) + 1` tics, bright for `(P_Random() & 64) + 1`.
- **`Glow`** (`glow_t`/`T_Glow`) and **`spawnGlowingLight`**: down and up `GLOWSPEED` (8) a tic; a step that reaches an end is taken back and the direction flips. The only light that rolls no dice.
- **`FireFlicker`** (`fireflicker_t`/`T_FireFlicker`) and **`spawnFireFlicker`**: every 4 tics, `max − (P_Random() & 3) × 16`, floored at the darkest neighbour + 16.
- **`evLightTurnOn(world, line, bright)`** (`EV_LightTurnOn`): tagged sectors to `bright`, or with 0 to the brightest neighbour's light. **`evTurnTagLightsOff`** (`EV_TurnTagLightsOff`): each tagged sector to its darkest neighbour's. **`evStartLightStrobing`** (`EV_StartLightStrobing`): a slow, out-of-step strobe on each tagged sector that isn't busy.
- `LightWorld = Pick<World, 'level' | 'thinkers' | 'rng'>`: all a light needs.

Each spawner clears `sector.special` ("nothing special about it during gameplay"): from then on, the thinker is the light.

### `src/core/sim/specials/specials.ts` → `spawnSpecials` (test: `specials.test.ts`)
`P_SpawnSpecials` gains its sector loop, before the scrolling lines. It walks the sectors **in number order** and turns each light special into a thinker:

```ts
case 1:  spawnLightFlash(world, sector); break;                        // FLICKERING LIGHTS
case 2:  spawnStrobeFlash(world, sector, FASTDARK, false); break;      // STROBE FAST
case 3:  spawnStrobeFlash(world, sector, SLOWDARK, false); break;      // STROBE SLOW
case 4:  spawnStrobeFlash(world, sector, FASTDARK, false); sector.special = 4; break;  // + DEATH SLIME
case 8:  spawnGlowingLight(world, sector); break;
case 12: spawnStrobeFlash(world, sector, SLOWDARK, true); break;       // SYNC STROBE SLOW
case 13: spawnStrobeFlash(world, sector, FASTDARK, true); break;       // SYNC STROBE FAST
case 17: spawnFireFlicker(world, sector); break;
```

The order matters: blinks and out-of-step strobes roll P_Random as they start, and a demo only replays if those rolls happen in vanilla's order. `Game.loadLevel` already called `spawnSpecials` (Lesson 39a), so nothing else needed wiring: the shell picks the lights up for free.

### `src/core/sim/specials/crossing.ts` and `use.ts` (tests: `crossing.test.ts`, `use.test.ts`)
The light rows of `P_CrossSpecialLine` and `P_UseSpecialLine`, copied in vanilla's order with vanilla's comments:

| special | kind | does |
|---|---|---|
| 13, 35, 12 | W1 | tagged lights to 255, to 35 ("very dark"), to the brightest neighbour's |
| 81, 79, 80 | WR | the same, repeatable |
| 104 | W1 | tagged lights off (darkest neighbour's) |
| 17 | W1 | tagged lights start strobing |
| 138, 139 | SR | switch: lights to 255, to 35; always flips (it can't fail) |

Monsters can't trigger any of them.

### Tests and e2e that changed
- `e2e/lights.spec.ts` (new): two spots on MAP01, browser hash = core hash at two tics each, four screenshots.
- `e2e/mobjs.spec.ts`: its hand-built core world now calls `spawnSpecials` like the shell does; thinker counts +17 (MAP01's lights).
- `e2e/switches.spec.ts`: "the frame at tic 40 equals tic 1" no longer holds (the pit below glows); the switch's texture still proves it stayed flipped.
- Re-saved screenshots with lights now animating in view: `35b-stairs-{midway,top}.png`, `36-animated-tic12.png`, `38b-switch-after.png`, `39a-waterfall-tic{1,9}.png`.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: the blink's bright mask is one bit.** `maxtime` is 64, so `P_Random() & 64` is 0 or 64: a bright spell lasts exactly 1 tic or 65, nothing between (MAP01's sector 80 shows single-tic flashes at tics 8 and 12). The dark mask, 7, gives 1–8.
- **VANILLA QUIRK: a strobe with no darker neighbour strobes to black.** `minlight === maxlight` is replaced by 0.
- **VANILLA QUIRK: the glow never shows its ends.** A step that reaches or passes an end is undone, so 200 → 100 shows 192 … 104, 104, 112 …: the level just inside each end twice, the ends never. A glow whose neighbours are as bright as it is (MAP01's sector 39, 128 next to 128) can't move at all.
- **VANILLA QUIRK: the flicker checks the current light, not the max.** `light − amount < min` decides the clamp, but `max − amount` is what's set. Once dim, nearly any roll clamps it to `min`, so firelight sags and sticks low until a 0 is rolled. (Sector 144 in MAP01, whose max is its min, never changes at all.)
- **VANILLA QUIRK: `EV_LightTurnOn(line, 0)` reuses `bright`.** The first tagged sector's search result is written into the parameter, so later tagged sectors skip the search and get the first one's brightest neighbour.
- **VANILLA QUIRK: strobes don't claim their sector.** `EV_StartLightStrobing` skips sectors with a mover, but a strobe never sets `specialdata`, so line 17 triggered twice (two W1 lines with one tag) adds two strobes that fight over the light.
- **Special 4 keeps its number** after its strobe spawns, because it's also a damaging floor (Lesson 39c). Every other light special is cleared.
- **Lights roll P_Random at level start**, after the things spawn. That shifts every later roll in the level compared with Lesson 39a; nothing pinned in earlier tests happened to depend on it, but demo sync (Lesson 57) will.
- **Tags of 0**: like every tag search, the light lines would act on every untagged sector if a mapper left the tag at 0.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/specials/sectorUtils.ts#findMinSurroundingLight` | `P_FindMinSurroundingLight` (p_spec.c) |
| `src/core/sim/specials/lights.ts#Strobe`, `#spawnStrobeFlash` | `strobe_t`, `T_StrobeFlash`, `P_SpawnStrobeFlash` (p_lights.c) |
| `src/core/sim/specials/lights.ts#LightFlash`, `#spawnLightFlash` | `lightflash_t`, `T_LightFlash`, `P_SpawnLightFlash` (p_lights.c) |
| `src/core/sim/specials/lights.ts#Glow`, `#spawnGlowingLight` | `glow_t`, `T_Glow`, `P_SpawnGlowingLight` (p_lights.c) |
| `src/core/sim/specials/lights.ts#FireFlicker`, `#spawnFireFlicker` | `fireflicker_t`, `T_FireFlicker`, `P_SpawnFireFlicker` (p_lights.c) |
| `src/core/sim/specials/lights.ts#evLightTurnOn` | `EV_LightTurnOn` (p_lights.c) |
| `src/core/sim/specials/lights.ts#evTurnTagLightsOff` | `EV_TurnTagLightsOff` (p_lights.c) |
| `src/core/sim/specials/lights.ts#evStartLightStrobing` | `EV_StartLightStrobing` (p_lights.c) |
| `GLOWSPEED`, `STROBEBRIGHT`, `FASTDARK`, `SLOWDARK` | the same names (p_spec.h) |
| `src/core/sim/specials/specials.ts#spawnSpecials` (sector loop) | `P_SpawnSpecials` (p_spec.c), "Init special SECTORs" |
| `src/core/sim/specials/crossing.ts#crossSpecialLine` (12, 13, 17, 35, 104, 79–81) | `P_CrossSpecialLine` (p_spec.c) |
| `src/core/sim/specials/use.ts#useSpecialLine` (138, 139) | `P_UseSpecialLine` (p_switch.c) |

## Try it

**In the browser:** `npm run dev`, open the 3D view on MAP01 and walk around: the start room's neighbours blink, the pit south of the start glows, the blue-banded room north-east of it strobes once a ~half-second in step, and the room south of the pit (sector 149) flickers like firelight.

**One light per kind, printed** (`npm test -- src/core/sim/specials/lights.test`): e.g. four strobes, two in sync and two not (the second unsynced one rolled 109 → a 6-tic wait):

```
Strobes, FASTDARK: a and b in sync, c and d not (fresh RNG)
tic       a     b     c     d
  1       0     0     0   200
  …
  6       0     0     0     0
 16     200   200   200     0
 21       0     0     0   200
```

**MAP01's lights** (`npm test -- src/core/sim/specials/lights.freedoom`): 4 blinks, 10 glows, 1 synced strobe, 2 flickers. The first 22 tics of five of them:

```
MAP01's lights, the first 40 tics
tic     blink 80    glow 151     glow 39   strobe 13 flicker 149
  1          128         168         128         128         255
  2          128         160         128         128         255
  3          128         152         128         128         255
  4          128         144         128         128         239
  5          128         136         128         128         239
  6          128         136         128         128         239
  7          128         144         128         128         239
  8          255         152         128         128         255
  9          128         160         128         128         255
 10          128         168         128         128         255
 11          128         168         128         128         255
 12          255         160         128         128         208
 13          128         152         128         128         208
 14          128         144         128         128         208
 15          128         136         128         128         208
 16          128         136         128         255         208
 17          128         144         128         255         208
 18          128         152         128         255         208
 19          128         160         128         255         208
 20          128         168         128         255         208
 21          255         168         128         128         208
 22          255         160         128         128         208
```

The blink's single-tic flashes (tics 8, 12), the glow's doubled turning points (136, 136 and 168, 168), the glow that can't move (39) and the flicker stuck at its floor (208) are all quirks from the list above.

**The e2e check** (`npm run test:e2e -- lights`): browser hash = core hash at each check.

```
strobe (sector 13)  tic 15: light 128 hash 649673169  tic 16: light 255 hash 830949862
glow (sector 151)  tic 1: light 168 hash 818208126  tic 5: light 136 hash 3808437412
```

The synced strobe (sector 13: the blue band and the ceiling's edge), dark at tic 15 and bright at tic 16:

![MAP01 strobe, dark, tic 15](img/39b-strobe-tic15.png)
![MAP01 strobe, bright, tic 16](img/39b-strobe-tic16.png)

The glowing pit (sector 151) at tic 1 (light 168) and tic 5 (light 136):

![MAP01 glowing pit, tic 1](img/39b-glow-tic1.png)
![MAP01 glowing pit, tic 5](img/39b-glow-tic5.png)

## Quiz (optional)

1. **Why are light effects thinkers in the sim, changing `sector.lightlevel`, rather than something the renderer computes as it draws?**
   <details><summary>Answer</summary>The renderer has no clock and must stay a pure function of the world; the sim runs in whole tics and is what demos and savegames reproduce. As sim state, the light is the same at the same tic on every machine and at any frame rate, and (because some lights roll P_Random) the RNG sequence stays in step with vanilla. It's also nearly free: one byte per sector changes, and the renderer's existing colormap lookup does the rest.</details>

2. **A mapper wants a room to blink between 255 and 160. They give it special 1 and light 255, but it blinks to 96. Why, and what should they change?**
   <details><summary>Answer</summary>The dim level isn't set on the room: it's the darkest *neighbouring* sector's light (`P_FindMinSurroundingLight`). Some room next door is at 96. They need every neighbour to be at 160 or brighter (and at least one at exactly 160), e.g. a thin border sector at 160 around the room.</details>

3. **Two rooms side by side both use special 2 (fast strobe, out of sync). Why don't they flash together, and what would make them?**
   <details><summary>Answer</summary>Each out-of-sync strobe starts with a wait of `(P_Random() & 7) + 1`, a different roll for each, so they're offset by up to 7 tics forever after (both then run the same 15/5 cycle). Special 13 (synchronised fast strobe) starts every strobe with a count of 1, so they all go dark on the first tic together.</details>

4. **Why does the order in which `spawnSpecials` walks the sectors matter, when each light only touches its own sector?**
   <details><summary>Answer</summary>Blinks and unsynced strobes roll P_Random when they spawn, and later the blinks and flickers roll it every time they change. The RNG is one shared sequence, so which sector gets which roll depends on the order of spawning and on the thinker order. A different order would hand out different rolls, so the lights, and every later roll in the level (monster AI, damage), would differ from vanilla: a demo would desync.</details>

5. **Line 17 ("start strobing") checks `sector.specialdata` before starting a strobe, but the strobe doesn't set it. What can go wrong, and why might vanilla have left it that way?**
   <details><summary>Answer</summary>Two W1 lines with the same tag (or a level that triggers it twice) start two strobes on the same sector; with different counts they fight, flipping the light at odd times. `specialdata` means "a floor or ceiling mover owns this sector"; lights never needed to claim it, since they don't conflict with movers, and the check only stops strobing a sector whose floor or ceiling is moving. Vanilla kept it because changing it would change behaviour (and demos) of existing maps.</details>

## Further reading

- linuxdoom-1.10 `p_lights.c`, and `P_SpawnSpecials` / `P_FindMinSurroundingLight` in `p_spec.c`.
- Doom Wiki: "Sector types", "Linedef types" (the light rows).
- Fabien Sanglard, *Game Engine Black Book: DOOM*: lighting and the colormaps.

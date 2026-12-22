# Lesson 38d: The rest of the lifts & floors

**Goal:** Finish the lifts and floors: perpetual lifts that can be stopped and restarted, raise-and-change lifts, raise to texture and donuts.
**Branch:** lesson/38d-rest-of-lifts-floors · **Date:** 2026-12-22

## Observable outcome

A unit test prints a perpetual lift's floor height per tic in a synthetic map: it heads off in a direction picked by the random table, bounces between the lowest and highest floors around it with a 3-second wait at each end, freezes when a "stop lift" line is crossed, and carries on from the same height and direction when the "start lift" line is crossed again. Run it with `npm test -- src/core/sim/specials/plats`.

## In plain English

Most lifts do one trip: down, wait, up, done. Some maps want a lift that never stops, an elevator that keeps going up and down on its own, plus a switch to freeze it and another to set it going again. To make that possible the engine keeps a logbook of every running lift, so a line can look up "every lift with tag 7" and pause it. A paused lift keeps its place in the book and remembers what it was doing, so restarting it carries on as if nothing happened. This lesson also adds the last few floor tricks:
- a lift that rises and takes on the look of the room you're in, which is how a walkway rises out of slime;
- a floor that rises by exactly the height of its shortest lower wall texture, so no gap shows in the wall;
- the "donut": a pillar that sinks while the moat around it fills up to the room's level.

Without these, any map that uses them would have switches that do nothing.

## Key concepts

- **The active lift list (`activeplats`)**: a fixed table of 30 slots holding every running lift, so a line can find the lifts with its tag. Unlike the ceiling list, a full table is a fatal error.
- **Stasis (`EV_StopPlat`, `P_ActivateInStasis`)**: "paused". A stopped lift remembers what it was doing (`oldstatus`) and keeps its sector, so nothing else can move that floor until it's restarted.
- **Perpetual lift (`perpetualRaise`)**: bounces between the lowest and highest floors around it forever, waiting 3 seconds at each end. Its first direction comes from `P_Random() & 1`.
- **Raise and change**: a lift that only goes up (by 24 or 32 units, or to the next floor up), taking the floor flat of the room the switch is in. The "to nearest" variant also clears the sector's special, so a damaging slime pool becomes safe.
- **Raise to texture (`raiseToTexture`)**: rises by the height of the shortest lower texture on the sector's two-sided lines. The sim now needs to know wall texture heights.
- **Donut (`EV_DoDonut`)**: three sectors nested like rings. The hole sinks and the ring around it rises, both to the outer room's floor; the ring then takes the outer room's flat.

## The problem

A map is data: a mapper can only pick from a fixed menu of line specials. A never-ending lift is just one more `plat_t` type that never removes itself, but it needs a way to be found later, so `p_plats.c` keeps a fixed array of 30 pointers (no dynamic allocation in the hot path, no lists to walk: a 386 scans 30 slots in microseconds). Pausing is equally cheap: vanilla just unhooks the thinker's function pointer and restores it later. Raise-to-texture borrows numbers the renderer already computed (`textureheight[]`), so the sim reads one array instead of measuring geometry.

## The idea

A perpetual lift's life (`plat_e`: `up`, `down`, `waiting`, `in_stasis`):

```mermaid
stateDiagram-v2
  [*] --> Up: P_Random() & 1 == 0
  [*] --> Down: P_Random() & 1 == 1
  Down --> Waiting: reached low
  Up --> Waiting: reached high
  Up --> Down: blocked going up
  Waiting --> Up: wait over, at low
  Waiting --> Down: wait over, not at low
  Up --> Stasis: stop line (54, 89)<br/>oldstatus = up
  Down --> Stasis: oldstatus = down
  Waiting --> Stasis: oldstatus = waiting
  Stasis --> Up: perpetual line again (53, 87)
  Stasis --> Down
  Stasis --> Waiting
```

The active lift list, shared by the lines that start and stop lifts:

```mermaid
flowchart LR
  start["evDoPlat<br/>(EV_DoPlat)"] -->|addActivePlat| list[("World.activeplats<br/>30 slots")]
  start -->|perpetualRaise first:| act["activateInStasis<br/>(P_ActivateInStasis)"]
  act --> list
  stop["evStopPlat<br/>(EV_StopPlat)"] --> list
  think["Plat.think<br/>(T_PlatRaise)"] -->|finished:<br/>removeActivePlat| list
```

A donut, seen from above and from the side:

```
  ┌───────────────────────┐        before:          after:
  │ s3 (outer room)       │        s3 floor 0       s3 floor 0
  │   ┌───────────────┐   │        s2 floor -32     s2 floor 0 (+ s3's flat)
  │   │ s2 (ring)     │   │        s1 floor 64      s1 floor 0
  │   │   ┌───────┐   │   │
  │   │   │ s1    │   │   │   s1 = tagged sector (the hole / pillar)
  │   │   │ hole  │   │   │   s2 = behind s1's first line
  │   │   └───────┘   │   │   s3 = behind s2's first line that isn't s1's
  │   └───────────────┘   │
  └───────────────────────┘
```

## Plan

- [x] `activeplats` in the world; every lift is filed there and removed when done
- [x] `perpetualRaise`, `evStopPlat` and `activateInStasis`: the printed stop-and-restart table
- [x] `raiseAndChange` and `raiseToNearestAndChange`
- [x] Texture heights in the sim, and `raiseToTexture`
- [x] `evDoDonut`
- [x] The remaining lift and floor rows in `useSpecialLine` and `crossSpecialLine`

## What we built

### `src/core/sim/specials/plats.ts` · test: `plats.test.ts`

*Every lift, now in a logbook, and the lifts that never stop.*

- `World.activeplats` (`MAXPLATS` = 30 slots, in `spawn.ts`). `addActivePlat` = `P_AddActivePlat` takes the first free slot. Unlike the ceiling list, a full list is vanilla's fatal error, so we throw `P_AddActivePlat: no more plats!`. `removeActivePlat` = `P_RemoveActivePlat` frees the sector, the thinker and the slot. It replaces 38a's private `finish()`. `Plat.tag` is the starting line's tag.
- `perpetualRaise` in `evDoPlat`: low and high are the lowest and highest floors around (but never past its own floor), speed `PLATSPEED`, a 105-tic wait at each end, and a first move picked by the dice:

  ```ts
  /** `plat_e` in vanilla's order: `P_Random() & 1` picks a perpetual lift's first move from the first two. */
  const PLAT_E: readonly PlatStatus[] = ['up', 'down', 'waiting', 'inStasis'];
  plat.status = PLAT_E[world.rng.pRandom() & 1]!;
  ```

  At the top, `think()` removes only one-trip lifts: `if (this.type !== 'perpetualRaise') removeActivePlat(...)`.
- Stasis: `PlatStatus` gains `inStasis` (it does nothing in `think`), and `Plat` gains `oldstatus`. `evStopPlat` = `EV_StopPlat` saves the status and pauses. `activateInStasis` = `P_ActivateInStasis` puts it back. `evDoPlat('perpetualRaise')` calls it first, so a perpetual line both restarts paused lifts and starts new ones on idle sectors.
- `raiseAndChange` (by `amount`, a new 4th argument) and `raiseToNearestAndChange` (`findNextHighestFloor`). Both copy `line.frontsector.floorpic` at once, go up at `PLATSPEED / 2` and wait 0. The nearest variant also sets `special = 0`. `evDoPlat`'s line is now `Pick<Line, 'tag' | 'frontsector'>`.
- `PlatWorld` = `DoorWorld & Pick<World, 'activeplats'>`. In `crossing.ts`, `SpecialWorld` = ceilings + lifts + floors is the world the line dispatchers need. `UseWorld` adds the buttons.

### `src/core/render/textures.ts`: `Textures#heightOf` · test: `textures.test.ts`, `textures.freedoom.test.ts`

*How tall is a wall picture?* `heightOf(name)` = `textureheight[R_TextureNumForName(name)]`, in fixed point. It throws on an unknown name. "-" measures as texture 0 (AASHITTY, 64 in Freedoom).

### `World.textureheight` (`spawn.ts`), `Game#loadLevel`, `main.ts` · test: `Game.test.ts`

*The sim borrows the renderer's measurements without importing the renderer.* `World.textureheight: (name) => fixed` defaults to a function that throws "no wall textures loaded". `Game.loadLevel(level, textureheight?)` installs the one the platform hands in. The browser shell passes `(name) => textures.heightOf(name)`. This is the same injection pattern as WAD bytes and ticcmds: core never reaches out for data.

### `src/core/sim/specials/floors.ts` · test: `floors.test.ts`

*The last two floor tricks.*

- `raiseToTexture` in `evDoFloor` (which now takes a `FloorWorld`, a world with `textureheight`). It goes over the sector's two-sided lines, *both* sides of each, and keeps the smallest lower texture height. The floor then heads for `floorheight + minsize`, at `FLOORSPEED`.
- `evDoDonut` = `EV_DoDonut`. The hole is the tagged sector `s1`; the ring `s2` is behind `s1.lines[0]`; the outer room `s3` is behind the ring's first line whose back isn't the hole. The ring gets a `donutRaise` mover and the hole a `lowerFloor`, both at `FLOORSPEED / 2` to `s3.floorheight`. `FloorMove.think` gives a finished `donutRaise` its `texture` and `newspecial` (0): the moat takes the outer room's flat and stops hurting.
- `test/helpers/donutMap.ts` (new): three nested squares with the line order a donut needs.

### `crossing.ts` and `use.ts` · tests: `crossing.test.ts`, `use.test.ts`

*The new rows.* Walk-over: W1 22, 30, 53, 54; WR 87, 89, 95, 96. Switches: S1 9 (donut), 14, 15, 20; SR 66, 67, 68. The tables in each function's doc comment list them.

## Gotchas & vanilla quirks

- **The stop line pauses any lift with its tag** (`EV_StopPlat` doesn't check the type). A paused one-trip lift stays paused until a *perpetual* line with that tag wakes it, and a one-trip line can't, because the sector is still busy.
- **A full lift list is fatal**, while a full ceiling list silently leaves the ceiling unfiled. Same idea, two different authors' choices.
- **The perpetual lift's first move is a P_Random roll.** Leave the roll out and every random number after it shifts, so demos desync.
- **Raise-and-change lifts that get blocked never recover.** Vanilla gives them no `low` (leftover memory; ours is the starting floor) and `wait = 0`. Blocked going up, they go back down, then "wait" with `--count` going 0 → −1, which never hits 0 again. The floor stays stuck for the rest of the level.
- **Raise to texture's "-" is texture 0.** A side with no lower texture counts as AASHITTY's 64 units. If the sector has no two-sided line at all, `MAXINT` is added and wraps.
- **Donut's two-sided check is a C precedence bug**: `(!flags & ML_TWOSIDED)` is `(!flags) & 4`, which is always 0. A one-sided line there makes vanilla read a null pointer. We stop instead: no donut for that hole.
- **Donut only checks the hole for "already moving"**, not the ring. A busy ring gets a second mover that takes over its `specialdata`.
- **Donut line direction matters.** If a hole/ring line has the *hole* in front and the ring behind, the ring's search doesn't skip it, so "the outer room" becomes the ring itself.
- `perpetualRaise` restarted by line 53 returns `false` when the only tagged sector was the paused lift's. That's harmless for walk-over lines, which ignore the result.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/specials/plats.ts#evDoPlat` | `EV_DoPlat` (p_plats.c) |
| `src/core/sim/specials/plats.ts#Plat.think` | `T_PlatRaise` (p_plats.c) |
| `src/core/sim/specials/plats.ts#evStopPlat` | `EV_StopPlat` (p_plats.c) |
| `src/core/sim/specials/plats.ts#activateInStasis` | `P_ActivateInStasis` (p_plats.c) |
| `src/core/sim/specials/floors.ts#evDoFloor` (`raiseToTexture`) | `EV_DoFloor` (p_floor.c) |
| `src/core/sim/specials/floors.ts#evDoDonut` | `EV_DoDonut` (p_floor.c) |
| `src/core/sim/specials/floors.ts#FloorMove.think` (`donutRaise`) | `T_MoveFloor` (p_floor.c) |
| `src/core/sim/specials/plats.ts#addActivePlat` / `removeActivePlat` | `P_AddActivePlat` / `P_RemoveActivePlat` (p_plats.c) |
| `World.activeplats`, `MAXPLATS` | `activeplats[]`, `MAXPLATS` (p_plats.c, p_spec.h) |
| `src/core/render/textures.ts#Textures.heightOf` | `textureheight[]` (r_data.c, `R_InitTextures`) |
| `src/core/sim/specials/crossing.ts#crossSpecialLine` (22, 30, 53, 54, 87, 89, 95, 96) | `P_CrossSpecialLine` (p_spec.c) |
| `src/core/sim/specials/use.ts#useSpecialLine` (9, 14, 15, 20, 66–68) | `P_UseSpecialLine` (p_switch.c) |

## Try it

```sh
npm test -- src/core/sim/specials/plats.test.ts -t "stop line"
```

The perpetual lift (between floors 0 and 64, starting at 32), paused at tic 150 and restarted at tic 190:

```
tic   1  floor 33  up
tic  25  floor 57  up
tic  33  floor 64  waiting (105 left)
tic 125  floor 64  waiting (13 left)
tic 138  floor 64  down
tic 150  floor 53  inStasis  ← stop line (54)
tic 175  floor 53  inStasis
tic 190  floor 52  down  ← perpetual line (53) again
tic 225  floor 17  down
tic 243  floor  0  waiting (105 left)
tic 348  floor  0  up
tic 400  floor 52  up
```

The test also checks that the paused run is *exactly* the plain run shifted by 40 tics. Other printed tables: `-t "rises once"` (a raise-and-change lift, half a unit a tic).

## Quiz (optional)

1. A mapper puts a W1 "stop lift" line (54) next to an ordinary one-trip lift with the same tag, and the player crosses it mid-ride. What happens to the lift, and what (if anything) can get it moving again?
   <details><summary>Answer</summary>It freezes where it is: `EV_StopPlat` pauses any active lift with the tag, whatever its type. It keeps its sector's `specialdata`, so the lift's own line (10 or 88) finds the sector busy and starts nothing. Only a perpetual-lift line (53/87) with that tag calls `activateInStasis` and puts it back to its old status.</details>
2. Why must the perpetual lift's first direction come from `P_Random` rather than, say, always "up", or `Math.random`?
   <details><summary>Answer</summary>It has to behave exactly as vanilla does: vanilla rolls `P_Random() & 1`. With always "up" the lift would move differently from vanilla. With `Math.random` it would differ from run to run. Either way, demos (and replays for agents) would desync, and the roll itself also moves the shared random cursor, so skipping it shifts every later roll too.</details>
3. Why did texture heights get injected into the world (`World.textureheight`) instead of the sim importing `loadTextures`?
   <details><summary>Answer</summary>The sim works on data the platform hands it. Loading textures needs the WAD and the renderer's texture code, and the sim should run headless without caring how textures are stored. A plain `name → height` function keeps the dependency one-way and easy to fake in tests (a lookup table), just as the original sim reads `textureheight[]` that the renderer filled in.</details>
4. A raise-and-change lift (line 66) rising out of slime hits a monster's head and can't continue. What does the player see from then on, and why?
   <details><summary>Answer</summary>It goes back down to where it started and stays there for the rest of the level, already showing the new flat. Its `wait` is 0, so on arrival `count = 0`, and `--count` makes it −1, which never reaches 0 again: it "waits" forever, keeping the sector busy so nothing else can move that floor.</details>
5. In a donut, what decides which sector is the ring and which is the outer room? What goes wrong if the lines between the hole and the ring face the other way?
   <details><summary>Answer</summary>Line order and direction: the ring is behind the hole's first line, and the outer room is the back sector of the ring's first line whose back isn't the hole. If a hole/ring line has the hole in front and the ring behind, it isn't skipped, so "the outer room" becomes the ring itself: the ring rises to its own height (no move) and the hole sinks to the ring's floor.</details>

## Further reading

- Doom Wiki: *Linedef type* (the lift, floor and donut rows), *Platform*, *Donut*.
- linuxdoom-1.10 `p_plats.c`, `p_floor.c` (`EV_DoDonut`), `p_spec.h` (`plat_t`, `MAXPLATS`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter on thinkers.

# Lesson 38a: Lifts & walk-over triggers

**Goal:** Make lifts work, triggered by a switch or by walking over a line.
**Branch:** lesson/38a-lifts-walk-over-triggers · **Date:** 2026-12-22

## Observable outcome

In the browser (`npm run dev` → <http://localhost:5173/?view=3d>), go to the small room south of MAP01's lift (around (1088, 478), facing north) and walk towards it: halfway across the room you step over a tripwire, the lift drops 136 units to the room's floor, waits three seconds and rises back up, carrying you if you stepped on. Pressing **Space** at its face does the same. `e2e/lifts.spec.ts` walks the player over the tripwire, checks the browser's frames against core at six tics, and saves `docs/lessons/img/38a-lift-up.png` and `38a-lift-down.png`. A unit test prints a lift's floor height tic by tic through one down–wait–up cycle (`npm test -- src/core/sim/specials/plats`).

## In plain English

A lift is a door turned upside down: instead of a ceiling rising off the floor, a floor sinks to the level of the room next to it, waits for you to step on, and rises again carrying you up. Lesson 37's "worker" (a thinker moving a plane a bit each tic) does the job; only the schedule changes. The new idea is *how* a lift gets started. Some are started by a switch, but many are started by **walking over a line**: an invisible tripwire on the floor plan. Every time something moves, the engine already checks the walls near it (that's collision); now it also jots down the ones with a special number, and after the move asks of each: is the mover's centre on the other side now? If so, it stepped over a tripwire, and the line's number says what happens. Some tripwires work once (`W1`), some every time (`WR`). Without the "other side" test, standing on a tripwire would fire it over and over.

## Key concepts

- **Platform (`plat_t`)**: a thinker that moves a sector's *floor*: down to the lowest neighbouring floor, wait 3 seconds (105 tics), back up to where it started, then it's gone. "Down-wait-up-stay" (DWUS).
- **The lowest neighbouring floor**: where a lift goes down to. Like Lesson 37's lowest neighbouring ceiling, but floors.
- **Blocked lifts**: a lift rising into something that doesn't fit (you, under a low ceiling) gives up and goes back down, rather than crushing it.
- **`spechit`**: the list of special lines the moving thing's box touched during one position check. It's cheap to collect because `checkPosition` already visits every line near the box.
- **Crossing a line**: a line in `spechit` was *crossed* if the thing's centre was on one side before the move and on the other after it. Touching isn't enough.
- **W1 vs WR**: a walk-over special that clears itself after firing (once) or stays (repeatable). Switches have the same split: S1 vs SR.
- **Who may trigger**: players trigger anything; monsters only a few lines (raise-door 4, the DWUS lifts 10 and 88, teleports); projectiles never.

## The problem

Mappers in 1993 wanted levels that react to the player without a button for everything: a lift that drops as you walk up to it, a trap that closes behind you. But the 386 couldn't afford a separate "trigger volume" system checked every tic. The trick was to reuse the collision check that already runs on every move: `P_CheckPosition` visits every line near the moving thing anyway, so noting the special ones costs almost nothing, and checking a handful of them for a side change after the move is two cross products each. Triggers are just more line specials, so they cost no extra bytes in the map format either.

## The idea

How a step over a line becomes a lift:

```mermaid
sequenceDiagram
  participant X as xyMovement
  participant T as tryMove
  participant C as checkPosition
  participant S as crossSpecialLine
  participant P as evDoPlat
  participant L as ThinkerList
  X->>T: move to (x, y)
  T->>C: does the box fit?
  C->>C: each line the box touches<br/>special? push onto spechit
  C-->>T: heights, spechit
  T->>T: the move is OK: refile the thing
  loop each line in spechit (last first)
    T->>T: side before ≠ side after?
    T->>S: line, old side, thing
  end
  S->>S: allowed? (monsters only a few,<br/>projectiles none)
  S->>P: special 88 / 120 … (W1: clear the special)
  P->>L: a Plat thinker on each tagged sector
  loop every tic after
    L->>L: plat.think() → movePlane(floor, down/up)
  end
```

The lift thinker is a state machine on its `status`:

```mermaid
stateDiagram-v2
  [*] --> Down: started (EV_DoPlat)
  Down --> Waiting: reached the lowest<br/>neighbouring floor
  Waiting --> Up: 105 tics pass,<br/>floor is at low
  Waiting --> Down: 105 tics pass,<br/>floor is not at low
  Up --> Down: something doesn't fit<br/>(crushed, no crush)
  Up --> [*]: reached its starting height<br/>(thinker removed)
```

How the pieces depend on each other:

```mermaid
flowchart LR
  move["map.ts<br/>checkPosition → spechit,<br/>tryMove → crossed?"] --> cross["specials/crossing.ts<br/>crossSpecialLine"]
  use["specials/use.ts<br/>useSpecialLine"] --> plats
  cross --> plats["specials/plats.ts<br/>evDoPlat, Plat thinker"]
  cross --> doors["specials/doors.ts<br/>evDoDoor"]
  plats --> utils["specials/sectorUtils.ts<br/>findLowestFloorSurrounding"]
  plats --> mp["specials/movePlane.ts"]
```

## Plan

- [x] `findLowestFloorSurrounding`, and the `Plat` thinker with `evDoPlat` (DWUS and blazing DWUS): the printed down–wait–up table; a blocked lift goes back down
- [x] Lift rows in `useSpecialLine` (S1 21, 122; SR 62, 123)
- [x] `spechit` in `checkPosition` and crossing in `tryMove`: only a side change counts
- [x] `crossSpecialLine`: the walk-over door and lift rows, W1 vs WR, who may trigger
- [x] MAP01 for real: a describeIfWad test, the browser e2e and the screenshots

## What we built

### `src/core/sim/specials/sectorUtils.ts`: where a lift goes down to

`findLowestFloorSurrounding(sec)` is `P_FindLowestFloorSurrounding`: the lowest floor among the sector and its neighbours. Unlike Lesson 37's ceiling search it starts from the sector's own floor, so a lift already below its neighbours has nowhere to go. Test: `sectorUtils.test.ts`.

### `src/core/sim/specials/plats.ts`: the lift thinker

A `Plat` is a `Thinker` attached to one sector's floor: `plat_t` plus `T_PlatRaise`. Tests: `plats.test.ts` (with the printed table), `plats.freedoom.test.ts` (MAP01).

- `think()` switches on `status`: **down** moves the floor to `low` and starts the wait on arrival; **waiting** counts `count` down from 105 (`35 * PLATWAIT`), then goes whichever way it didn't come from; **up** moves the floor back to `high` and finishes there (`specialdata = null`, `removed = true`).
- The safety rule, when rising into something that won't fit:

  ```ts
  if (res === 'crushed' && !this.crush) {
    this.count = this.wait;
    this.status = 'down';
  }
  ```

- `evDoPlat(world, line, type)` is `EV_DoPlat`: a lift on every tagged sector that isn't already moving, with `low` = the lowest floor around, `high` = where it is now, and `speed` 4 units a tic (`PLATSPEED * 4`), or 8 for `blazeDWUS`. Returns whether any started, which is what a switch needs to know.
- Constants: `PLATSPEED` (1 unit a tic, the base) and `PLATWAIT` (3 seconds).

### `src/core/sim/specials/use.ts`: lift switches

`useSpecialLine` gains four rows: S1 `21` (lift) and `122` (blazing lift), SR `62` and `123`. As with doors, `changeSwitchTexture` (still Lesson 37's stub) only runs if `evDoPlat` started something. MAP01's lift button is a `123`. Test: `use.test.ts` ("lift switches").

### `src/core/sim/map.ts` and `map/Level.ts`: noticing a crossing

- `PositionCheck` gains `spechit`: `checkLineAgainstBox` (`PIT_CheckLine`) pushes every special line the box straddles, after the blocking tests (a line that blocks can't be crossed).
- `tryMove` keeps `oldx`/`oldy`, and after refiling the thing walks `spechit` from the end:

  ```ts
  const side = pointOnLineSide(thing.x, thing.y, ld);
  const oldside = pointOnLineSide(oldx, oldy, ld);
  if (side !== oldside && ld.special) level.crossSpecialLine?.(ld, oldside, thing);
  ```

- `Level.crossSpecialLine` is the hook that call goes through. `loadLevel` sets it to null (a bare level's moves trigger nothing), and the sim's `newWorld` points it at `crossSpecialLine` for that world. Vanilla just calls the global function; our map layer can't reach the thinker list a lift joins, so the sim injects it, the way a framework hands a component a callback.

Tests: `map.test.ts` ("tryMove crosses special lines").

### `src/core/sim/specials/crossing.ts`: what a tripwire does

`crossSpecialLine(world, line, side, thing)` is `P_CrossSpecialLine`. Test: `crossing.test.ts`.

- **Who:** a non-player is turned away if it's one of six projectile types (`NEVER_TRIGGERS`), or if the line isn't one a monster may cross (`MONSTER_CROSSABLE`: 4, 10, 88 and the teleports 39, 97, 125, 126).
- **What:** W1 doors 2, 3, 4, 108–110 and lifts 10, 121 clear their special after firing; WR doors 75, 86, 90, 105–107 and lifts 88, 120 don't.

### Fixture and e2e

- The synthetic tests reuse Lesson 37's `doorMap`, with the door sector's floor raised to 64 to make it a lift.
- `e2e/lifts.spec.ts`: from (1088, 478) facing north, holds the up arrow for 6 tics (crossing line 949 on tic 4), and checks the browser's frame hash against core at tics 0, 12, 22, 100, 135 and 150.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` the spechit overflow.** Vanilla's `spechit` has 8 slots and no bounds check. A move that touches more than 8 special lines writes past the array into the globals beside it, with effects that vary by executable. Some demos depend on it; source ports emulate it. Ours just grows.
- **`// VANILLA QUIRK:` W1 lines are used up even when nothing happened.** A switch keeps its special if its sector was busy; a walk-over line clears it regardless. Cross a W1 lift line while that lift is already moving and the line is spent for nothing.
- **`// VANILLA QUIRK:` the projectile list is short.** Only rockets, plasma, BFG balls and imp, cacodemon and baron fireballs are barred. A mancubus fireball or a revenant missile counts as "a monster" and can trigger lifts 10/88, door 4 and teleports.
- **Touching isn't crossing.** A box straddling a line puts it in `spechit` every move; only a move that takes the *centre* across fires it. So it fires once per crossing, from either side.
- **Only where the box ends up is checked.** A move that started and ended out of a line's reach never sees it. Moves are kept short (`xyMovement` halves steps over 15 units) so a 32-wide box can't skip a line.
- **`ld.special` is checked again inside the loop.** A line's special can change between the collision check and the crossing loop, and vanilla checks before each call. Today a W1 only clears its own line and `validcount` stops a line being listed twice, so it never skips anything yet; it's cheap insurance (the test fakes a crossing that clears every line).
- **The new lift runs the same tic.** `P_AddThinker` puts it at the end of the list, after the player, so the floor moves on the tic it was triggered (MAP01: started and 8 units down on tic 4).
- **136 = 17 × 8, so 18 tics each way.** Like Lesson 37's door, a lift landing exactly on its target spends one extra tic noticing (`pastdest` only when the next step would overshoot). MAP01's cycle is 18 + 105 + 18 = 141 tics.
- **You can step onto a sinking lift.** Its floor passes within 24 units of the room's floor on the way down, so it becomes a step (MAP01, tic 19: player z −48).
- **A lift waits at the bottom; a door waits at the top.** The lift's "home" is up, so reaching `high` ends it.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/specials/plats.ts#Plat` | `plat_t` (p_spec.h), `T_PlatRaise` (p_plats.c) |
| `src/core/sim/specials/plats.ts#evDoPlat` | `EV_DoPlat` (p_plats.c) |
| `src/core/sim/specials/sectorUtils.ts#findLowestFloorSurrounding` | `P_FindLowestFloorSurrounding` (p_spec.c) |
| `src/core/sim/specials/crossing.ts#crossSpecialLine` | `P_CrossSpecialLine` (p_spec.c) |
| `src/core/sim/specials/plats.ts#PLATSPEED`, `PLATWAIT` | `PLATSPEED`, `PLATWAIT` (p_spec.h) |
| `src/core/sim/specials/use.ts#useSpecialLine` (lift rows) | `P_UseSpecialLine` (p_switch.c) |
| `src/core/sim/map.ts#checkPosition` (`spechit`), `tryMove` | `PIT_CheckLine`, `P_TryMove` (p_map.c); `spechit`, `MAXSPECIALCROSS` (p_map.c) |
| `src/core/map/Level.ts#crossSpecialLine` (hook) | the `P_CrossSpecialLine` call in `P_TryMove` |

## Try it

```sh
npm test -- src/core/sim/specials/plats           # the lift; prints the down–wait–up table and MAP01's walk
npm test -- src/core/sim/specials/crossing        # the walk-over dispatch and who may trigger
npm test -- src/core/sim/map.test -t "crosses"    # spechit and the side test
npx playwright test e2e/lifts.spec.ts             # browser vs core; prints the lift's floor
npm run dev                                       # http://localhost:5173/?view=3d, walk to the lift north of (1088, 478)
```

The synthetic lift (64 units at 4 a tic), from `plats.test.ts`:

```text
tic   1  floor  60  down
tic  15  floor   4  down
tic  17  floor   0  waiting (105 left)
tic  30  floor   0  waiting (92 left)
…
tic 120  floor   0  waiting (2 left)
tic 122  floor   0  up
tic 135  floor  52  up
tic 139  floor  64  done
```

MAP01, walking north over the tripwire, from `plats.freedoom.test.ts`:

```text
tic   0  player y 479 z -64  lift  72  still
tic   4  player y 488 z -64  lift  64  down
tic  10  player y 516 z -64  lift  16  down
tic  20  player y 564 z -64  lift -64  down
tic  21  player y 567 z -64  lift -64  waiting
tic  30  player y 609 z -64  lift -64  waiting
…
tic 120  player y 656 z -64  lift -64  waiting
tic 126  player y 656 z -64  lift -64  up
tic 130  player y 656 z -32  lift -32  up
tic 140  player y 656 z  48  lift  48  up
tic 144  player y 656 z  72  lift  72  done
```

And from `e2e/lifts.spec.ts` (up arrow held for the first 6 tics):

```text
tic   0  player y 478  lift floor 72
tic  12  player y 508  lift floor 8
tic  22  player y 521  lift floor -64
tic 100  player y 527  lift floor -64
tic 135  player y 527  lift floor 0
tic 150  player y 527  lift floor 72
```

From (1088, 478) facing north, before walking and 22 tics later:

![MAP01's lift, up: its 136-unit face (PLAT1, the hazard stripe along its bottom) fills the view](img/38a-lift-up.png)
![The same lift 22 tics later, down level with the room: its striped floor and the ledge wall beyond](img/38a-lift-down.png)

## Quiz (optional)

1. Why does vanilla look for walk-over lines inside the collision check (`PIT_CheckLine`) instead of keeping a separate list of trigger lines to test every tic?
   <details><summary>Answer</summary>The collision check already visits every line near the moving thing's box, through the blockmap, on every move. Noting the special ones there costs one test per line it's looking at anyway, and only moving things pay. A separate pass would mean walking the blockmap a second time per move (or testing every trigger line in the level per thing per tic), which a 386 couldn't spare.</details>
2. You stand with your body half over a WR lift line and shuffle left and right along it for a second. How many times does the lift trigger, and why?
   <details><summary>Answer</summary>None. The line is in `spechit` on every move (your box straddles it), but `tryMove` only calls `crossSpecialLine` when `pointOnLineSide` of your centre differs before and after the move. Moving along the line keeps your centre on the same side. Step forward over it and it fires once; step back and it fires again (either side counts).</details>
3. A lift is rising and you're standing under a low ceiling at its edge, so you won't fit once it's high enough. What happens, tic by tic? Would it be different if `crush` were true?
   <details><summary>Answer</summary>`movePlane` raises the floor, `changeSector` re-fits you (`thingHeightClip`) and you no longer fit, so it puts the floor back and says `crushed`. `T_PlatRaise` sees `crushed` with no `crush`, resets `count` to the full wait and sets `status = down`: the lift goes all the way down again, waits 3 seconds and tries again. With `crush` set, `movePlane` would leave the floor where it is and keep squeezing (the damage itself is Lesson 38b), and the lift would carry on up.</details>
4. A W1 lift line (10) is crossed while its lift is already running from a switch. What does the player lose, and how is a switch (S1 21) different?
   <details><summary>Answer</summary>`evDoPlat` skips the busy sector and returns false, but `crossSpecialLine` clears the W1 line's special regardless: that tripwire is gone for good, and the lift won't come when you cross it later. An S1 switch only calls `changeSwitchTexture` (which clears its special) when `evDoPlat` returned true, so a switch pressed while its lift is busy stays usable.</details>
5. Why can an imp follow you onto MAP01's lift by walking over line 949 (WR 120), or can it?
   <details><summary>Answer</summary>It can't. A monster may only trigger 4, 10, 88 and the teleports (`MONSTER_CROSSABLE`); 120 is the blazing lift, player-only. A mapper who wants monsters to use a lift uses 88 (or 10). The imp could still ride the lift if it happened to be standing on it when you called it.</details>

## Further reading

- Doom Wiki: [Linedef type](https://doomwiki.org/wiki/Linedef_type), [Lift](https://doomwiki.org/wiki/Lift), [Spechit overflow](https://doomwiki.org/wiki/Spechit_overflow)
- *The Unofficial Doom Specs*, section 4 (linedef types: W1, WR, S1, SR)
- linuxdoom-1.10 `p_plats.c`, `p_spec.c` (`P_CrossSpecialLine`), `p_map.c` (`P_TryMove`, `PIT_CheckLine`)

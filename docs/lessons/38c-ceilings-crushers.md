# Lesson 38c: Ceilings & crushers

**Goal:** Make ceilings move and crushers hurt.
**Branch:** lesson/38c-ceilings-crushers · **Date:** 2026-12-22

## Observable outcome

A unit test prints a crusher's ceiling height and the health of the thing under it, tic by tic: the ceiling comes down, meets the thing's head, slows to a crawl, takes 10 health every 4th tic (with a spray of blood), reaches the bottom and goes back up. Halfway through, a "stop crusher" line freezes it, and a "crush and raise" line starts it again where it left off. Run it with `npm test -- src/core/sim/specials/ceilings`.

## In plain English

So far every moving part of a level has been polite: a door that comes down on your head bounces back up, a lift that can't rise goes back down, and a floor that's blocked just waits. A **crusher** is the impolite one. It's a ceiling that keeps pushing down when something is in the way, hurting whatever is underneath until it reaches the bottom, then rises and does it again, like a car crusher in a scrapyard. This lesson builds ceilings that move (lower to the floor, rise to the highest ceiling next door, crush-and-raise), teaches the "does everything still fit?" check to actually *hurt* things when the mover is a crusher, and keeps a short list of running ceilings so a switch elsewhere can freeze a crusher mid-swing and another can start it again. Without it, crusher traps in maps would just stop dead on your head and wait politely.

## Key concepts

- **Ceiling mover (`ceiling_t`)**: a thinker that moves one sector's ceiling, the ceiling's twin of Lesson 38b's floor mover. A crush-and-raise one never finishes: it bounces between its top and bottom forever.
- **Crushing (`PIT_ChangeSector`)**: when a plane moves, every thing nearby is re-fitted. If one doesn't fit and the mover crushes, the thing takes 10 damage, but only on every 4th tic (`leveltime & 3`), with a blood spray. Dead bodies are squashed to gibs; items monsters dropped are deleted.
- **Slowing down**: a normal crusher that meets something drops to an eighth of its speed, so it grinds rather than slices. The fast one doesn't.
- **The active ceiling list (`activeceilings`)**: a fixed table of 30 slots holding every running ceiling, so a "stop crusher" line can find the ones with its tag and freeze them (*stasis*), and a "start crusher" line can wake them again.
- **`leveltime`**: the count of tics since the level started. It moves into the world, because the crusher's every-4th-tic rule reads it.
- **Damage stand-in**: things gain `health`. Until Lessons 46–47 build combat, a minimal `damageMobj` subtracts health, rolls the pain chance and, at zero, puts the thing in its death state. It rolls the random table exactly as vanilla does, so later lessons don't shift the dice.

## The problem

A 1993 map is data, not code: a trap is a line number and a tag, and the engine has a fixed menu of behaviours. Crushers reuse everything floors and doors already have (`T_MovePlane`, the "does it fit?" re-check), adding just one flag: "keep going". Damage piggybacks on the re-fit pass that already visits every nearby thing, so crushing costs no extra search. Dealing damage only every 4th tic is a cheap way to make crushing survivable for a moment without any timers per thing: `leveltime & 3` is one AND instruction on a 386. And instead of a dynamic list (malloc is expensive and fragments the zone heap), running ceilings live in a fixed array of 30 slots, so finding "every crusher tagged 7" is a scan of 30 pointers.

## The idea

A crusher's life, as a state machine (`T_MoveCeiling`'s `direction`):

```mermaid
stateDiagram-v2
  [*] --> Down: crush line (direction −1)
  Down --> Down: crushed: hurt every 4th tic,<br/>slow to CEILSPEED/8
  Down --> Up: reached floor + 8<br/>(speed back to CEILSPEED)
  Up --> Down: reached the top
  Down --> Stasis: stop line (57, 74)<br/>olddirection = −1
  Up --> Stasis: stop line<br/>olddirection = 1
  Stasis --> Down: crush line again<br/>(olddirection)
  Stasis --> Up: crush line again
```

One tic of a crushing ceiling, from mover to damage:

```mermaid
sequenceDiagram
  participant C as Ceiling.think (T_MoveCeiling)
  participant M as movePlane (T_MovePlane)
  participant S as changeSector (P_ChangeSector)
  participant T as each thing in the blockbox
  participant D as damageMobj
  C->>M: ceiling down, crush = true
  M->>S: lowered the ceiling: do things fit?
  loop PIT_ChangeSector
    S->>T: thingHeightClip
    alt fits
      T-->>S: fine
    else dead
      S->>T: gibs (no size, not solid)
    else dropped item
      S->>T: remove
    else shootable
      S->>S: nofit = true
      opt crush and leveltime & 3 == 0
        S->>D: 10 damage
        S->>S: spawn MT_BLOOD, random push
      end
    end
  end
  S-->>M: nofit
  M-->>C: crushed (keeps the new height)
  C->>C: crushAndRaise: speed = CEILSPEED / 8
```

Where the pieces sit:

```mermaid
flowchart LR
  use["specials/use.ts"] --> ceil["specials/ceilings.ts<br/>Ceiling, evDoCeiling,<br/>evCeilingCrushStop"]
  cross["specials/crossing.ts"] --> ceil
  cross --> floors["specials/floors.ts<br/>raiseFloorCrush"]
  ceil --> mp["specials/movePlane.ts"]
  floors --> mp
  mp --> cs["map.ts changeSector<br/>(crunch)"]
  cs --> dmg["interaction.ts<br/>damageMobj (stand-in)"]
  cs --> spawn["spawn.ts spawnMobj<br/>(MT_BLOOD)"]
  ceil --> world["World.activeceilings,<br/>World.leveltime"]
```

## Plan

- [x] Things get `health`; a minimal `damageMobj`/`killMobj` stand-in (`interaction.ts`)
- [x] `leveltime` moves into the world; movers hold the world; `changeSector` crushes (gibs, dropped items, damage every 4 tics, blood)
- [x] `findHighestCeilingSurrounding` + `Ceiling`/`evDoCeiling`: every ceiling type, the slowdown, the printed crusher table
- [x] `activeceilings`: stopping and restarting crushers
- [x] The crushing floor (`raiseFloorCrush`)
- [x] The ceiling, crusher and crushing-floor rows in `useSpecialLine` and `crossSpecialLine`

## What we built

### `src/core/sim/interaction.ts` (new) · test: `interaction.test.ts`

*A thing getting hurt, and dying.* The first slice of `p_inter.c`, only what a hit "from nobody" (a crusher, later slime) needs.

- `damageMobj(world, target, damage)` = `P_DamageMobj(target, NULL, NULL, damage)`. It skips things that aren't shootable or are already dead, takes the damage off `health`, kills at 0, and otherwise rolls for pain:

  ```ts
  if (world.rng.pRandom() < target.info.painchance && !(target.flags & MF_SKULLFLY)) {
    target.flags |= MF_JUSTHIT; // fight back!
    setMobjState(target, target.info.painstate);
  }
  ```

  The roll is the point. Nothing reacts to `MF_JUSTHIT` yet, but every non-fatal hit uses up one random number, so leaving it out would shift every later roll and break demos.
- `killMobj` = `P_KillMobj` with no killer. The body stops being shootable and falls, becomes `MF_CORPSE` and `height >>= 2`, then goes to its death state (or `xdeathstate` when `health < -spawnhealth`). `tics -= pRandom() & 3` staggers the first frame. A zombieman, sergeant, commando or SS drops its gun, marked `MF_DROPPED`.
- `Mobj.health` (from `info.spawnhealth`) and four flags: `MF_JUSTHIT`, `MF_DROPPED`, `MF_CORPSE`, `MF_SKULLFLY`.

### `src/core/sim/map.ts`: `changeSector` crushes · test: `map.test.ts`

*The "does everything still fit?" pass, now with consequences.* `changeSector(world, sector, crunch)` = `P_ChangeSector` + `PIT_ChangeSector`. For each thing in the sector's blockbox that no longer fits, in vanilla's order:

```ts
if (thing.health <= 0) { setMobjState(thing, S_GIBS); thing.flags &= ~MF_SOLID; thing.height = 0; thing.radius = 0; return true; }
if (thing.flags & MF_DROPPED) { removeMobj(thing); return true; }
if (!(thing.flags & MF_SHOOTABLE)) return true;
nofit = true;
if (crunch && !(world.leveltime & 3)) { damageMobj(world, thing, CRUSH_DAMAGE); /* + MT_BLOOD, pushed (P_Random − P_Random) << 12 */ }
```

Gibs have no size, so they fit anywhere and never stop a mover. Dropped items are deleted. Map-placed items aren't shootable, so they're just left squeezed. `CrushWorld` is what the pass needs: the level, the RNG, the thinker list (for the blood) and `leveltime`.

### `World.leveltime` (`spawn.ts`) and `Game.ts`

*The level's clock moves into the world.* `leveltime` (p_tick.c) used to live on `Game`. The crusher's "every 4th tic" reads it from inside the sim, so it's now `World.leveltime`. `Game.tick` bumps it after the thinkers, and `Game.leveltime` is a getter over it. `World.activeceilings` (30 slots) lives there too.

### `src/core/sim/specials/movePlane.ts` · test: `movePlane.test.ts`

*Every mover now carries the world.* `movePlane(world, …)` passes `crush` to every `changeSector` call, including the one that undoes a blocked step. `VerticalDoor`, `Plat` and `FloorMove` hold `world` instead of `level`. `DoorWorld` gains `rng` and `leveltime`.

### `src/core/sim/specials/ceilings.ts` (new) · test: `ceilings.test.ts`

*Ceilings that move, and crushers.*

- `Ceiling` = `ceiling_t` + `T_MoveCeiling`. Direction 1 moves up, without crushing. Direction −1 moves down, with the ceiling's `crush`. Direction 0 does nothing (stasis). On a `crushed` result the normal and silent crushers (and `lowerAndCrush`) drop to `CEILSPEED / 8`; the fast one doesn't. When a crush-and-raise ceiling reaches the bottom it resets its speed and turns; at the top it turns again. It never finishes.
- `evDoCeiling` = `EV_DoCeiling`, with all six types. Crushers get `crush = true`, a top where they started and a bottom 8 above the floor. `raiseToHighest` uses the new `findHighestCeilingSurrounding` (in `sectorUtils.ts`). Each new ceiling is filed in the first free slot of `activeceilings`.
- `evCeilingCrushStop` = `EV_CeilingCrushStop` (lines 57/74). It saves `olddirection` and sets `direction = 0`. `activateInStasisCeiling` = `P_ActivateInStasisCeiling` puts the direction back, and the three crush-and-raise types call it first. A stopped ceiling keeps the sector's `specialdata`, so "restart" never starts a second ceiling.

### `src/core/sim/specials/floors.ts` · test: `floors.test.ts`

*The crushing floor.* `raiseFloorCrush` falls into `raiseFloor`'s case: `crush = true`, and the destination is 8 below the lowest ceiling around (or its own ceiling). Floors never slow down, so it rises at 1 unit a tic through whatever is on it.

### `use.ts`, `crossing.ts` · tests: `use.test.ts`, `crossing.test.ts`, `ceilings.freedoom.test.ts` (MAP04's crusher)

*The new rows on the menu.* Switches: 41/43 (lower the ceiling to the floor), 49 (crush and raise), 55/65 (crushing floor). Walk-over lines: 44/72 (`lowerAndCrush`), 25/73 (crush and raise), 6/77 (fast), 141 (silent), 57/74 (stop), 40 (ceiling up and floor down), 56/94 (crushing floor). Both dispatchers now take a `CeilingWorld`.

## Gotchas & vanilla quirks

- **`lowerAndCrush` doesn't crush.** `EV_DoCeiling` only sets `crush` for the crush-and-raise types, so lines 44 and 72 ("ceiling crush") come down to 8 above the floor, slow on a thing, and stop on it. Tested.
- **Double bite.** A crusher whose last step is blocked re-fits twice in that tic, once moved and once put back, so on a biting tic it does 20 damage and sprays blood twice. Tested in `movePlane.test.ts`, and visible at the bottom of the fast crusher's run.
- **Up never hurts.** `T_MoveCeiling` passes `crush = false` going up, so a crusher only bites on the way down.
- **A stopped crusher doesn't bite.** In stasis it doesn't call `T_MovePlane`, so nothing re-fits, even when a thing is pinned under it.
- **Stop lines stop any ceiling.** `EV_CeilingCrushStop` matches by tag, not type, so it freezes a `lowerToFloor` too. Only a crush-and-raise line with the same tag can restart that one.
- **Line 40 only does half its job.** It starts the ceiling first, which claims the sector, so `EV_DoFloor` finds it busy and the floor never lowers. Tested.
- **A full table is silent.** With all 30 `activeceilings` slots taken, a new ceiling still runs but isn't filed, so no line can ever stop it.
- **`findHighestCeilingSurrounding` starts at 0**, so a sector whose neighbours' ceilings are all below 0 gets 0.
- **Blood's random push.** `(P_Random() - P_Random()) << 12`: C doesn't fix the order of the two calls. We roll left first, as source ports do. Either way it's two rolls each.
- **Gotcha (ours):** a mover reaches its destination on one tic and only *notices* on the next (`pastdest`). Counting tics in tests needs the extra one, as in Lesson 38b's floors.
- **Not built yet (stand-ins):** `damageMobj` has no attacker, armour, god mode, half damage on skill 1 or player death (Lessons 46–47). Crushing the player plays the pain frames but the player can't die yet.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/specials/ceilings.ts#Ceiling` | `ceiling_t`, `T_MoveCeiling` (p_ceilng.c) |
| `src/core/sim/specials/ceilings.ts#evDoCeiling` | `EV_DoCeiling` (p_ceilng.c) |
| `src/core/sim/map.ts#changeSector` | `P_ChangeSector`, `PIT_ChangeSector` (p_map.c) |
| `src/core/sim/specials/ceilings.ts#evCeilingCrushStop` | `EV_CeilingCrushStop` (p_ceilng.c) |
| `src/core/sim/specials/ceilings.ts#activateInStasisCeiling` | `P_ActivateInStasisCeiling` (p_ceilng.c) |
| `activeceilings`, `addActiveCeiling`, `removeActiveCeiling` | `activeceilings[]`, `P_AddActiveCeiling`, `P_RemoveActiveCeiling` (p_ceilng.c) |
| `src/core/sim/specials/sectorUtils.ts#findHighestCeilingSurrounding` | `P_FindHighestCeilingSurrounding` (p_spec.c) |
| `src/core/sim/specials/movePlane.ts#movePlane` (crush passed on) | `T_MovePlane` (p_floor.c) |
| `src/core/sim/specials/floors.ts` `raiseFloorCrush` | `EV_DoFloor`'s `raiseFloorCrush` case (p_floor.c) |
| `src/core/sim/interaction.ts#damageMobj` | `P_DamageMobj` (p_inter.c), in part |
| `src/core/sim/interaction.ts#killMobj` | `P_KillMobj` (p_inter.c), in part |
| `World.leveltime` | `leveltime` (p_tick.c) |
| `use.ts`, `crossing.ts` new rows | `P_UseSpecialLine` (p_switch.c), `P_CrossSpecialLine` (p_spec.c) |

## Try it

```sh
npm test -- src/core/sim/specials/ceilings   # the crusher tables
npm test -- src/core/sim/map.test            # gibs, dropped items, bites and blood
npm test -- src/core/sim/interaction         # damage and death
```

The observable outcome, from `ceilings.test.ts`: a crush-and-raise ceiling over a 12-unit-tall thing with 100 health, a stop line at leveltime 10 and the crush line again at 18:

```
crushAndRaise over a 12-tall thing, stopped at leveltime 10, restarted at 18:
leveltime  ceiling  dir  health  event
        0   15.000   -1     100
        1   14.000   -1     100
        2   13.000   -1     100
        3   12.000   -1     100
        4   11.000   -1      90
        5   10.875   -1      90
        6   10.750   -1      90
        7   10.625   -1      90
        8   10.500   -1      80
        9   10.375   -1      80
       10   10.375    0      80  stop line (57)
       11   10.375    0      80
       12   10.375    0      80
       13   10.375    0      80
       14   10.375    0      80
       15   10.375    0      80
       16   10.375    0      80
       17   10.375    0      80
       18   10.250   -1      80  crush line (25) again: restart
       19   10.125   -1      80
       20   10.000   -1      70
       21    9.875   -1      70
       22    9.750   -1      70
       23    9.625   -1      70
```

The full cycle, without the stop (trimmed): it touches the thing's head at 12, slows to an eighth on the first squeeze, bites on every leveltime that's a multiple of 4, turns at the bottom (8), rises at full speed without hurting anything, and turns again at the top:

```
crushAndRaise, ceiling 16 → 8, over a 12-tall thing (100 health):
leveltime  ceiling  speed  dir  health
        3   12.000  1.000   -1     100
        4   11.000  0.125   -1      90
        8   10.500  0.125   -1      80
      ...
       28    8.000  0.125   -1      30
       29    8.000  1.000    1      30
       37   16.000  1.000    1      30
       38   16.000  1.000   -1      30
       43   11.000  0.125   -1      30
       44   10.875  0.125   -1      20
```

On real data (`npm test -- src/core/sim/specials/ceilings.freedoom`, skipped without `wads/freedoom2.wad`): MAP04's line 269 (W1 25, tag 7) starts a crusher on sector 82 (floor 0, ceiling 88):

```
MAP04, crusher sector 82 after line 269:
tic   0  ceiling 87  dir -1
tic  20  ceiling 67  dir -1
tic  40  ceiling 47  dir -1
tic  60  ceiling 27  dir -1
tic  80  ceiling 8  dir 1
tic 100  ceiling 28  dir 1
tic 120  ceiling 48  dir 1
tic 140  ceiling 68  dir 1
tic 160  ceiling 88  dir 1
tic 161  ceiling 88  dir -1
tic 180  ceiling 69  dir -1
```

Freedoom's MAP01 has none of this lesson's specials. Crushers turn up from MAP04 on (MAP16 has a bank of twelve special 25 lines), and line 40 shows up a lot in MAP11 and MAP23. There's nothing new on screen this lesson, and the browser tests (`npm run test:e2e`) confirm every existing view still matches core with the new world clock.

## Quiz (optional)

1. A crusher bites only when `leveltime & 3` is 0. Why tie damage to the *level's* clock rather than counting tics for each squeezed thing?
   <details><summary>Answer</summary>It costs nothing: one AND on a number that already exists, with no per-thing timer to store, reset or save. It's also deterministic, because every crushed thing gets hit on the same tics, which is what demo playback needs. The cost is that how soon you're first hurt depends on when you got squeezed (up to 3 tics of grace), not on how long you've been squeezed.</details>

2. `damageMobj` rolls `P_Random` for pain even though no monster reacts to pain yet. What would go wrong if we skipped that roll until Lesson 46?
   <details><summary>Answer</summary>Every later call to `P_Random` would return a different number from vanilla's: the table index would be one behind for each hit. Anything that rolls afterwards (spawns, lifts' random starts, later AI) would differ, and recorded demos (Lesson 57) would drift out of sync. With a shared random table, *how many times* you roll matters as much as what you do with the result.</details>

3. Why does `PIT_ChangeSector` turn corpses into gibs with zero height and radius, instead of just letting the crusher hurt them like the living?
   <details><summary>Answer</summary>A corpse isn't shootable, so it couldn't be hurt and wouldn't count as "doesn't fit" anyway. But it would still be wedged under the ceiling, a quarter of its old height, sticking through it. Shrinking it to zero size means it fits under any ceiling, so it never blocks a mover again and never needs re-checking. It's also why dropped items are deleted: they'd be stuck the same way, and the map didn't place them.</details>

4. A player presses the "stop crusher" switch, then the "crush and raise" switch again. Why doesn't the second switch start a brand-new crusher with fresh heights?
   <details><summary>Answer</summary>The stopped ceiling still holds the sector's `specialdata`, so the sector counts as busy and `evDoCeiling` skips it. Before that loop, `evDoCeiling` calls `activateInStasisCeiling`, which finds the stopped ceiling in `activeceilings` by tag and restores its `olddirection`. The old crusher carries on with its original top, bottom and speed.</details>

5. What if a map has 31 crushers running at once?
   <details><summary>Answer</summary>`activeceilings` has 30 slots. `P_AddActiveCeiling` silently doesn't file the 31st: it still moves and crushes (it's in the thinker list), but no stop line can ever find it, and it can't be restarted. Fixed-size tables like this were normal in 1993 code, and their limits became mapping folklore.</details>

## Further reading

- Doom Wiki: *Linedef type* (the ceiling and crusher rows), *Crusher*, *Sector*, *Pseudo-random number generator* (why the number of rolls matters).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the chapter on the playsim's thinkers.
- linuxdoom-1.10: `p_ceilng.c`, `p_map.c` (`P_ChangeSector`), `p_inter.c` (`P_DamageMobj`, `P_KillMobj`).

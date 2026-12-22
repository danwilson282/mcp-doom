# Lesson 37: Using lines & doors

**Goal:** Press use to open doors, which animate open, wait and close.
**Branch:** lesson/37-using-lines-doors · **Date:** 2026-12-22

## Observable outcome

In the browser (`npm run dev` → <http://localhost:5173/?view=3d>), walk up to one of MAP01's doors and press **Space**: the door slides up, waits about four seconds and slides back down. Stand in the doorway and it bounces back up instead of closing on you. `e2e/doors.spec.ts` presses use in front of a MAP01 door, checks the browser's frames against core at six tics, and saves `docs/lessons/img/37-door-shut.png` and `37-door-half-open.png`. A unit test prints a door's ceiling height tic by tic through one open–wait–close cycle (`npm test -- src/core/sim/specials/doors`).

## In plain English

Until now the level was a set of rooms with fixed floors and ceilings: you could walk around it but nothing in it could change. A door is just a small room whose ceiling sits on its floor. "Opening" it means raising that ceiling. When you press use, the engine reaches out a short invisible arm (64 units) in front of you. If the arm touches a wall that has a job written on it (a number, the line's *special*), the engine looks up what that number means: "this is a door: open it, wait, close it". It then hires a small worker (a *thinker*) whose only task is to move that ceiling a little every tic until the job is done, and then goes away. A switch on a far wall works the same way, except its number points at a group of sectors by *tag*, like a light switch wired to a lamp across the room.

## Key concepts

- **Using a line (`P_UseLines`):** a 64-unit trace straight ahead of the player. The first line it crosses that has a special gets used; a solid wall in the way stops it.
- **Line specials:** a number on a linedef that means a behaviour (1 = "door: open, wait, close", 31 = "door: open and stay", 117 = "fast door", 63 = "switch: raise tagged doors"). One big `switch` dispatches them.
- **Sector tags:** a linedef's `tag` names a group of sectors with the same `tag`; switches act on those sectors, not on the sector behind the line.
- **The door thinker (`vldoor_t`):** a thinker attached to one sector that runs once a tic: going up, waiting 150 tics (about 4.3 s), going down. Only one mover per sector (`sector.specialdata`).
- **`T_MovePlane`:** the shared "move a floor or ceiling towards a height, by `speed` a tic" routine that doors now, and lifts, floors and crushers later, all use. It reports `ok`, `crushed` (something's in the way) or `pastdest` (arrived).
- **`P_ChangeSector`:** after a plane moves, every thing near the sector is re-fitted between its new floor and ceiling. If a living thing no longer fits, the door reverses instead of closing on it.
- **The lowest neighbouring ceiling:** a door opens to 4 units below the lowest ceiling of the sectors around it, so the door's bottom edge tucks just inside the frame.

## The problem

In 1993 nothing in a level could be rebuilt while the game ran: the BSP tree was baked in by the node builder, and a 386 couldn't afford to change it. So id only allowed things that don't change the floor plan: heights. A door is a sector whose ceiling moves; the BSP doesn't care, because the walls stay where they are. The renderer already reads sector heights fresh every frame, so a moving ceiling simply draws. Making behaviour a *number on a line* kept the map format tiny (2 bytes per line) and let designers wire up doors and switches in the editor without any code.

## The idea

What happens when you press use in front of a door:

```mermaid
sequenceDiagram
  participant G as Game.tick
  participant P as playerThink
  participant U as useLines
  participant S as useSpecialLine
  participant D as evVerticalDoor
  participant T as ThinkerList
  G->>P: cmd has BT_USE (and usedown was false)
  P->>U: trace 64 units ahead
  U->>U: first line crossed with a special<br/>(a solid wall stops the trace)
  U->>S: line, side
  S->>D: special 1 / 31 / 117 …
  D->>D: sector behind the line already moving?<br/>then reverse it
  D->>T: add a VerticalDoor thinker<br/>sector.specialdata = door
  loop every tic after
    T->>T: door.think() → movePlane(ceiling, up/down)
  end
```

The door thinker is a little state machine on its `direction`:

```mermaid
stateDiagram-v2
  [*] --> Up: used (direction 1)
  Up --> Waiting: reached topheight<br/>(normal, blazeRaise)
  Up --> [*]: reached topheight<br/>(open, blazeOpen: stays open)
  Waiting --> Down: topcountdown hits 0<br/>(150 tics)
  Down --> Up: something doesn't fit (crushed)<br/>or used again
  Down --> [*]: reached the floor<br/>(thinker removed)
```

How the pieces depend on each other:

```mermaid
flowchart LR
  use["specials/use.ts<br/>useLines, useSpecialLine"] --> doors["specials/doors.ts<br/>evVerticalDoor, evDoDoor,<br/>VerticalDoor thinker"]
  doors --> utils["specials/sectorUtils.ts<br/>findLowestCeilingSurrounding,<br/>sectorsWithTag"]
  doors --> mp["specials/movePlane.ts<br/>movePlane"]
  mp --> cs["map.ts<br/>changeSector, thingHeightClip"]
  utils --> gl["map/groupLines.ts<br/>sector.lines, blockbox"]
  cs --> gl
  use --> trace["lineTrace.ts (Lesson 33)"]
```

## Plan

- [x] Each sector knows its lines and block box (`groupLines`), and has a `specialdata` slot; `sectorUtils.ts` (`getNextSector`, `findLowestCeilingSurrounding`, `sectorsWithTag`)
- [x] `changeSector` / `thingHeightClip` and `movePlane` (`ok` / `crushed` / `pastdest`) on a synthetic door map
- [x] The door thinker: `evVerticalDoor` (manual doors), `evDoDoor` (tagged doors), `VerticalDoor.think`; the printed open–wait–close table; blocked doors reverse
- [x] Using lines: `useLines` (64-unit trace), `useSpecialLine` dispatch, `usedown`, wired into `playerThink`
- [x] MAP01 for real: a describeIfWad test, the browser e2e and the screenshot

## What we built

### `src/core/map/groupLines.ts` and `math/bbox.ts`: sectors that know their walls

To ask "what's the lowest ceiling around this door?", a sector needs a list of its own walls. Vanilla builds that list once at load. Test: `groupLines.test.ts`.

- `groupLines(geometry, blockmap)` is `P_GroupLines`. It fills `sector.lines` (in line order; a two-sided line goes in both sectors) and `sector.blockbox`: the blockmap blocks a thing touching the sector could be filed in, i.e. its box widened by `MAXRADIUS` (32) and clamped to the grid. `loadLevel` calls it once the blockmap is loaded.
- `Sector` also gains `specialdata`, the thinker moving it now (vanilla's `void *`).
- `clearBox` / `addToBox` are `M_ClearBox` / `M_AddToBox`, quirk included (see below). Test: `bbox.test.ts`.

### `src/core/sim/specials/sectorUtils.ts`: neighbours

The questions movers ask about a sector's surroundings. Test: `sectorUtils.test.ts`.

```ts
export function findLowestCeilingSurrounding(sec: Sector): number {
  let height = 0x7fffffff;
  for (const check of sec.lines) {
    const other = getNextSector(check, sec);
    if (other && other.ceilingheight < height) height = other.ceilingheight;
  }
  return height;
}
```

`sectorsWithTag(sectors, tag)` is `P_FindSectorFromLineTag` as a generator: the same loop, without passing the last index back in.

### `src/core/sim/map.ts` and `blockIter.ts`: re-fitting things under a moving plane

When a ceiling or floor moves, everything near it must be re-fitted, and the mover must learn if something alive no longer fits. Tests: `map.test.ts` ("thingHeightClip and changeSector"), `blockIter.test.ts`.

- `thingHeightClip(thing)` is `P_ThingHeightClip`. It reruns the position check where the thing stands, takes the new `floorz`/`ceilingz`, moves a thing that was on its floor with the floor, pushes a floating thing down only if the ceiling cuts into it, and returns whether it fits.
- `changeSector(level, sector)` is `P_ChangeSector` + `PIT_ChangeSector`. It visits the things in every block of `sector.blockbox` (`blockThingsIterator`, our `P_BlockThingsIterator`) and returns `nofit`: true if a *shootable* thing doesn't fit. Crushing damage and gibbing corpses come in Lesson 38.
- `checkPosition` was split: the inner `checkPositionHeights` always returns the heights plus an `ok` flag, because `P_ThingHeightClip` uses them even when a wall blocks.

### `src/core/sim/specials/movePlane.ts`: one mover for every plane

`movePlane(level, sector, speed, dest, crush, plane, direction)` is `T_MovePlane`. It moves a floor or ceiling `speed` towards `dest`, never past it, calls `changeSector`, and answers `'ok' | 'crushed' | 'pastdest'`. Vanilla writes four near-identical cases; ours keeps the one rule that differs between them. Test: `movePlane.test.ts`.

```ts
sector[key] = next;
if (!changeSector(level, sector)) return 'ok';
if (plane === 'ceiling' && direction === 1) return 'ok'; // vanilla: "UNUSED"
const squeezing = plane === 'ceiling' || direction === 1;
if (!(crush && squeezing)) putBack();
return 'crushed';
```

### `src/core/sim/specials/doors.ts`: the door thinker

A `VerticalDoor` is a `Thinker` attached to one sector: `vldoor_t` plus `T_VerticalDoor`. Test: `doors.test.ts` (with the printed table), plus `doors.freedoom.test.ts` on MAP01.

- `think()` switches on `direction`: **1** moves the ceiling up to `topheight` and on arrival waits (`normal`, `blazeRaise`) or finishes (`open`, `blazeOpen`); **0** counts `topcountdown` down from 150 and then heads down; **−1** moves the ceiling down to the floor, reversing if `movePlane` says `crushed` (unless it's a `close` door), and finishes on arrival.
- Finishing is `sector.specialdata = null; this.removed = true`, which is all `P_RemoveThinker` does.
- `evVerticalDoor(world, line, thing)` is `EV_VerticalDoor`: a door used directly opens the sector *behind* the line. If that sector already has a door, it turns the door round: back up if it was closing; down at once if it was opening or waiting, but only for a player.
- `evDoDoor(world, line, type)` is `EV_DoDoor`: a door of `type` on every tagged sector that isn't already moving. It returns whether any started.
- Constants: `VDOORSPEED` (2 units a tic, ×4 for blazing doors) and `VDOORWAIT` (150 tics).

### `src/core/sim/specials/use.ts` and `player.ts`: pressing use

The "invisible arm" and the dispatch table. Test: `use.test.ts`.

- `useLines(world, player)` is `P_UseLines` + `PTR_UseTraverse`: a trace from the player to `USERANGE` (64) ahead, using Lesson 33's `traceLines`. A plain line with no opening stops it, a plain line with a gap is passed through, and the first special line is used and stops it.
- `useSpecialLine(world, thing, line, side)` is `P_UseSpecialLine`, with the door rows of its `switch` (manual 1, 26–28, 31–34, 117, 118; S1 switches 29, 50, 103, 111–113; SR buttons 42, 61, 63, 114–116). Nothing is used from a line's back; monsters may only use plain and key doors, never secret ones.
- `changeSwitchTexture` is a two-line stand-in for Lesson 38's `P_ChangeSwitchTexture`: an S1 switch loses its special.
- `Player` gains `usedown`, and `playerThink(world, player, leveltime)` uses lines when `BT_USE` is pressed but wasn't held last tic. `Game.tick` passes its world.

### Fixture and e2e

- `test/helpers/doorMap.ts`: two rooms joined by a 16-unit door sector (tag 5), with a hand-built BSP and blockmap. `doorMap({ 7: { special: 103, tag: 5 } })` wires a switch onto a wall.
- `e2e/doors.spec.ts`: holds Space for one tic in front of MAP01's blazing door and checks the browser's frame hash against core at tics 0, 6, 12, 100, 168 and 175.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` the arrival tic.** `movePlane` says `pastdest` only when the next step would overshoot. A door that lands exactly on its target (108 = 54 × 2) spends one more tic noticing, so the full cycle is 55 + 150 + 55 tics, not 54 + 150 + 54.
- **`// VANILLA QUIRK:` a blocked last step says `pastdest`.** `T_MovePlane` has `//return crushed;` commented out in each arrival case. The step is undone, but the mover believes it arrived, so a door would finish a step short of closed.
- **`// VANILLA QUIRK:` `M_AddToBox` uses `else if`.** A point that moves the box's left edge is never tested against its right (likewise bottom and top). Every corner of a sector is added twice (once ending a line, once starting the next), which is what eventually sets the right and top.
- **`// VANILLA QUIRK:` `P_ThingHeightClip` ignores `P_CheckPosition`'s answer.** A thing stuck in a wall still takes whatever heights the check had found when it stopped.
- **`// VANILLA QUIRK:` any mover is assumed to be a door.** If a lift is moving a door sector's ceiling, using the door writes a "direction" into the lift. Only doors exist yet. A second "stay open" line (31, 118) on a moving sector starts a second thinker on the same ceiling.
- **`// VANILLA QUIRK:` tag 0 matches every untagged sector.** A switch with a remote-door special and no tag opens every untagged sector as a door.
- **One mover per sector.** `specialdata` is how a second door (or later a lift) is refused. `evDoDoor` skips busy sectors, which is why a switch can "do nothing" (and then keeps its special).
- **The door is behind the line.** A manual door uses the line's *back* sector, and only from the front. A door special on a one-sided line would read `sides[-1]` in vanilla; ours does nothing.
- **Use stops at the first special line, even an unusable one.** Reaching the back of a special line does nothing, and the trace still stops there.
- **`usedown`.** Without it, holding Space would use the door every tic, sending it up and down 35 times a second.
- **Ceilings going up never report `crushed`.** A ceiling moving up only makes more room, and vanilla marks the check "UNUSED".

## ## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/map/groupLines.ts#groupLines`, `MAXRADIUS` | `P_GroupLines` (p_setup.c), `MAXRADIUS` (p_local.h) |
| `src/core/math/bbox.ts#clearBox`, `addToBox` | `M_ClearBox`, `M_AddToBox` (m_bbox.c) |
| `src/core/sim/blockIter.ts#blockThingsIterator` | `P_BlockThingsIterator` (p_maputl.c) |
| `src/core/sim/specials/sectorUtils.ts` | `getNextSector`, `P_FindLowestCeilingSurrounding`, `P_FindSectorFromLineTag` (p_spec.c) |
| `src/core/sim/specials/movePlane.ts#movePlane` | `T_MovePlane` (p_floor.c) |
| `src/core/sim/map.ts#changeSector` | `P_ChangeSector`, `PIT_ChangeSector` (p_map.c) |
| `src/core/sim/map.ts#thingHeightClip` | `P_ThingHeightClip` (p_map.c) |
| `src/core/sim/specials/doors.ts#VerticalDoor` | `vldoor_t` (p_spec.h), `T_VerticalDoor` (p_doors.c) |
| `src/core/sim/specials/doors.ts#evDoDoor` | `EV_DoDoor` (p_doors.c) |
| `src/core/sim/specials/doors.ts#evVerticalDoor` | `EV_VerticalDoor` (p_doors.c) |
| `src/core/sim/specials/doors.ts#VDOORSPEED`, `VDOORWAIT` | `VDOORSPEED`, `VDOORWAIT` (p_spec.h) |
| `src/core/sim/specials/use.ts#useLines`, `USERANGE` | `P_UseLines`, `PTR_UseTraverse` (p_map.c), `USERANGE` (p_local.h) |
| `src/core/sim/specials/use.ts#useSpecialLine` | `P_UseSpecialLine` (p_switch.c) |
| `src/core/sim/specials/use.ts#changeSwitchTexture` (stub) | `P_ChangeSwitchTexture` (p_switch.c) |
| `src/core/sim/player.ts#playerThink` (use, `usedown`) | `P_PlayerThink` (p_user.c) |

## Try it

```sh
npm test -- src/core/sim/specials             # doors, use, movePlane; prints the door table
npm test -- src/core/sim/specials/doors.freedoom  # MAP01's blazing door
npx playwright test e2e/doors.spec.ts         # browser vs core; prints the door's opening
npm run dev                                   # http://localhost:5173/?view=3d, walk to a door, press Space
```

The synthetic door (108 units, 2 a tic) through one cycle, from `doors.test.ts`:

```text
tic   1  ceiling   2  up
tic  18  ceiling  36  up
tic  36  ceiling  72  up
tic  54  ceiling 108  up
tic  55  ceiling 108  wait (150 left)
tic  72  ceiling 108  wait (133 left)
…
tic 198  ceiling 108  wait (7 left)
tic 205  ceiling 108  down
tic 216  ceiling  86  down
tic 234  ceiling  50  down
tic 252  ceiling  14  down
tic 260  ceiling   0  done
```

MAP01's blazing door (special 117), from `doors.freedoom.test.ts`:

```text
floor -64, opens to 28 in 12 tics, closed again after 174 tics
first tics: -56 -48 -40 -32 -24 -16 -8 0 8 16 24 28 28
```

And from `e2e/doors.spec.ts` (use pressed on the first tic):

```text
tic   0  door open 0 units
tic   6  door open 48 units
tic  12  door open 92 units
tic 100  door open 92 units
tic 168  door open 44 units
tic 175  door open 0 units
```

40 units in front of the door at (760, −160), facing west, before pressing use and 6 tics after:

![MAP01's blazing door, shut, filling the view](img/37-door-shut.png)
![The same door 6 tics later, 48 of its 92 units open, the room beyond showing underneath](img/37-door-half-open.png)

## Quiz (optional)

1. A door's ceiling moves, but the BSP tree was built once by the node builder and never changes. Why doesn't a moving ceiling break the renderer, and what kind of change *would* need a rebuilt BSP?
   <details><summary>Answer</summary>The BSP only splits the floor plan: it cares where walls are in 2D, not how high anything is. The renderer reads `floorheight` and `ceilingheight` fresh every frame, so a door's ceiling just draws at its new height. Moving a wall sideways (a sliding door, a rotating platform) would change the 2D layout and need a rebuilt tree, which is why vanilla's sliding door special (124) was never finished.</details>
2. Why does the player's `usedown` flag exist? What would happen to a door 1 if you held Space for half a second without it?
   <details><summary>Answer</summary>Use should fire once per press. Without the flag, every tic with `BT_USE` would call `useLines`. The first tic starts the door going up, the next tic (a player using a rising door) sends it down, the next sends it back up, and so on for about 17 tics. The door would twitch near the floor instead of opening.</details>
3. You stand in a doorway as the door closes. Walk through what stops it from closing on you, function by function. What if you were a floor lamp instead of a player?
   <details><summary>Answer</summary>`VerticalDoor.think` (direction −1) calls `movePlane`, which lowers the ceiling a step and calls `changeSector`. That re-fits every thing in the sector's blockbox with `thingHeightClip`; your `ceilingz − floorz` drops below your 56-unit height, so it returns false, and because the player is `MF_SHOOTABLE`, `nofit` is true. `movePlane` (not crushing) puts the ceiling back and says `crushed`, and the door sets `direction = 1`. A lamp isn't shootable, so it doesn't count: the door closes and leaves the lamp squeezed inside it.</details>
4. A switch with special 103 (S1 "open door") and tag 5 is pressed while the tagged door is already moving. What happens, and can you press it again later?
   <details><summary>Answer</summary>`evDoDoor` skips every tagged sector whose `specialdata` is set, so no door starts and it returns false. `changeSwitchTexture` only runs when it returns true, so the special is *not* cleared and the switch keeps working. Press it again once the door has stopped and it opens the door, and only then is the S1 special used up.</details>
5. Why does the use trace stop at the first line with a special, even when that's the back of a line it can't use?
   <details><summary>Answer</summary>`PTR_UseTraverse` returns false ("stop") after any special line, whatever `P_UseSpecialLine` did, so one press can never use two specials. Otherwise reaching through an open door could press a switch on the far side, or one press could fire two specials lined up in a row. The cost is that the back of a special line acts like a wall to the use trace.</details>

## Further reading

- Doom Wiki: [Linedef type](https://doomwiki.org/wiki/Linedef_type), [Door](https://doomwiki.org/wiki/Door), [Tag](https://doomwiki.org/wiki/Tag)
- *The Unofficial Doom Specs*, section 4 (linedef types)
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter
- linuxdoom-1.10 `p_doors.c`, `p_floor.c` (`T_MovePlane`), `p_map.c` (`P_UseLines`, `P_ChangeSector`), `p_switch.c` (`P_UseSpecialLine`), `p_setup.c` (`P_GroupLines`)

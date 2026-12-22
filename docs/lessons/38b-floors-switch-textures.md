# Lesson 38b: Moving floors & switch textures

**Goal:** Make floors move (lower, raise, stairs) and make switches visibly flip when used.
**Branch:** lesson/38b-floors-switch-textures · **Date:** 2026-12-22

## Observable outcome

In the browser (`npm run dev` → <http://localhost:5173/?view=3d>), stand at (216, −576) facing south, in front of MAP01's computer switch (line 839), and press **Space**. Its lower texture flips from `SW2COMP` to `SW1COMP` (the green screen goes dark) and stays that way, and the door it's wired to (sector 208, far to the south-east) opens. Elsewhere, walking south over line 506 lowers sector 34's floor from −32 to −64, the highest floor around it. `e2e/switches.spec.ts` drives the shell there, checks the browser's frames against core, and saves `docs/lessons/img/38b-switch-before.png` and `38b-switch-after.png`. A unit test prints a floor's height tic by tic (`npm test -- src/core/sim/specials/floors`).

## In plain English

Lesson 37 taught the engine to move a ceiling (doors), and 38a to move a floor down and back (lifts). This lesson adds the general-purpose floor mover: a floor that goes somewhere and stays there. "Lower to the floor next door", "raise to the next step up", "raise until you meet the ceiling": the destination is picked once, by looking at the neighbouring rooms, and then the same worker as before moves the floor a little each tic until it arrives. Stairs are a chain of these: starting from one room, the engine walks to the next room with the same floor texture and gives each one a step higher to reach, like a row of dominoes set up in one go. The second half is cosmetic but important: a switch on a wall is really two pictures, "off" and "on" (`SW1…` and `SW2…`), and using it swaps one for the other. Without that, the player has no idea whether a switch did anything. Buttons (switches you can press again) swap back a second later, like a lift call button that lights up briefly.

## Key concepts

- **Floor mover (`floormove_t`)**: a thinker that moves one sector's floor to a fixed destination, then removes itself. Unlike a door or a lift it has no wait and no way back.
- **Destination searches**: the highest neighbouring floor, the lowest, the *next* one up from here, the lowest neighbouring ceiling. Each is a loop over the sector's lines asking "who's on the other side?".
- **Change textures**: some floors also take a neighbour's (or the switch's room's) flat and sector special when they move, so the floor *looks* like where it landed.
- **Stairs (`EV_BuildStairs`)**: from each tagged sector, follow two-sided lines to the next sector with the same flat, each step 8 (or 16) higher than the last.
- **Switch list**: the pairs of wall textures that are a switch's two states, one table for every game.
- **Buttons**: a repeatable switch's texture flips back after 35 tics. The list of lit buttons is ticked once per tic after the thinkers, by `P_UpdateSpecials`.

## The problem

A 1993 map has no scripting language: everything a level does is a number on a line. To keep the WAD tiny and the engine simple, every "moving floor" behaviour is one of a dozen fixed recipes (`floor_e`), each just a rule for picking a destination height and a speed. Picking destinations from the *neighbours* rather than storing them means mappers needed no extra fields per sector, and the work happens once when the switch is hit, not every tic. Switch pictures are similar: instead of an "is pressed" bit per wall (more RAM, more renderer logic), the engine swaps the wall's texture for its partner, and the renderer just draws what's there.

## The idea

From a switch to a moving floor and a flipped texture:

```mermaid
sequenceDiagram
  participant U as useSpecialLine / crossSpecialLine
  participant F as evDoFloor
  participant S as changeSwitchTexture
  participant L as ThinkerList
  participant B as updateButtons
  U->>F: special 23 (S1 lower to lowest)
  F->>F: each tagged sector not busy:<br/>pick the destination from neighbours
  F->>L: add a FloorMove thinker
  F-->>U: started something
  U->>S: line, useAgain?
  S->>S: SW1↔SW2 on top, middle or bottom
  S->>B: a button? light it for 35 tics
  loop every tic (P_Ticker)
    L->>L: FloorMove.think() → movePlane
    B->>B: count down; at 0, flip the texture back
  end
```

How a stairs run finds its steps:

```mermaid
flowchart LR
  A["tagged sector<br/>floor 0 → 8"] -->|"two-sided line,<br/>A in front,<br/>same flat"| B["next sector<br/>→ 16"]
  B -->|same flat| C["next sector<br/>→ 24"]
  C -->|"different flat"| X["stop"]
```

The pieces:

```mermaid
flowchart LR
  use["specials/use.ts"] --> floors["specials/floors.ts<br/>evDoFloor, evBuildStairs, FloorMove"]
  cross["specials/crossing.ts"] --> floors
  use --> sw["specials/switches.ts<br/>changeSwitchTexture, buttons"]
  floors --> utils["specials/sectorUtils.ts<br/>findHighestFloorSurrounding,<br/>findNextHighestFloor"]
  floors --> mp["specials/movePlane.ts"]
  game["game/Game.ts tick"] --> upd["updateButtons<br/>(P_UpdateSpecials)"]
  upd --> sw
```

## Plan

- [x] `findHighestFloorSurrounding` and `findNextHighestFloor` (with their quirks)
- [x] `FloorMove` + `evDoFloor`: every non-crushing floor type; the printed height table; lower-and-change
- [x] `evBuildStairs`: build8 and turbo16
- [x] `switches.ts`: the switch list, `changeSwitchTexture`, buttons and `updateButtons` in the tic
- [x] Floor and stairs rows in `useSpecialLine` and `crossSpecialLine`
- [x] MAP01 for real: a describeIfWad test, the browser e2e and the screenshots

## What we built

### `src/core/sim/specials/sectorUtils.ts`: where floors go

Three new questions a sector can ask about its neighbours. Test: `sectorUtils.test.ts`.

- `findHighestFloorSurrounding(sec)` is `P_FindHighestFloorSurrounding`: the highest neighbouring floor, *not* counting its own, so it can be above the sector. It starts from −500 (a quirk, below).
- `findNextHighestFloor(sec, h)` is `P_FindNextHighestFloor`: "the next step up". It collects the neighbouring floors above `h` and takes the smallest, or returns `h` if there are none. It stops collecting at `MAX_ADJOINING_SECTORS` (20).
- `findSectorFromLineTag(sectors, tag, start)` is `P_FindSectorFromLineTag` in vanilla's own shape: the next tagged sector *after* `start`, or −1. `sectorsWithTag` is now a loop over it. Stairs need this form to reproduce how vanilla resumes the search.

### `src/core/sim/specials/floors.ts`: the floor mover and stairs

Tests: `floors.test.ts` (with printed tables), `floors.freedoom.test.ts` (MAP01 line 506).

- `FloorMove` is `floormove_t` plus `T_MoveFloor`, a `Thinker` filed in the sector's `specialdata`. Its whole tic:

  ```ts
  const res = movePlane(this.level, this.sector, this.speed, this.floordestheight, this.crush, 'floor', this.direction);
  if (res !== 'pastdest') return;
  ```

  Then, once it arrives: free the sector, apply `lowerAndChange`'s new flat and special, leave. There's no wait and no reverse, so a floor blocked by a thing tries again every tic until the thing moves.
- `evDoFloor(world, line, type)` is `EV_DoFloor`: on each idle tagged sector, a `FloorMove` with a direction, a speed (`FLOORSPEED`, 1 unit a tic; ×4 for turbo) and a destination worked out once:

  | type | goes | to |
  |---|---|---|
  | `lowerFloor` | down | the highest floor around |
  | `lowerFloorToLowest` | down | the lowest floor around (its own included) |
  | `turboLower` | down, ×4 | 8 above the highest floor around (unless already there) |
  | `raiseFloor` | up | the lowest ceiling around, never past its own |
  | `raiseFloorToNearest`, `raiseFloorTurbo` (×4) | up | the next floor up |
  | `raiseFloor24`, `raiseFloor512` | up | 24 or 512 higher |
  | `raiseFloor24AndChange` | up | 24 higher, taking the switch side's flat and special at once |
  | `lowerAndChange` | down | the lowest floor around, taking that neighbour's flat and special on arrival |

- `evBuildStairs(world, line, type)` is `EV_BuildStairs`. From each idle tagged sector it starts a step `stairsize` higher, then looks for the next one: the back sector of a two-sided line whose front is the current step, with the same flat. Each step is one `stairsize` higher than the last. `build8`: 8 units at ¼ unit a tic; `turbo16`: 16 units at 4 a tic. The movers all start together, so the lower steps finish first.

### `src/core/sim/specials/switches.ts`: switch textures and buttons

Tests: `switches.test.ts`, `switches.freedoom.test.ts` (MAP01 line 839).

- `SWITCH_LIST` is vanilla's `alphSwitchList` (40 pairs, ported verbatim with attribution). `switchlist` flattens it to off, on, off, on…, so a texture's partner is at `i ^ 1`.
- `changeSwitchTexture(world, line, useAgain)` is `P_ChangeSwitchTexture`. It clears a once-only switch's special, then:

  ```ts
  for (let i = 0; i < switchlist.length; i++) {
    for (const where of ['top', 'middle', 'bottom'] as const) {
      if (switchlist[i] !== side[PART[where]]) continue;
      side[PART[where]] = switchlist[i ^ 1]!;
      if (useAgain) startButton(world, line, where, switchlist[i]!, BUTTONTIME);
      return;
  ```

  Only the line's front side changes. The renderer looks textures up by name every frame, so the next frame just shows the new picture.
- Buttons: `World.buttonlist` is vanilla's fixed table of `MAXBUTTONS` (16) slots. `startButton` (`P_StartButton`) fills a free slot with the texture to put back and `BUTTONTIME` (35 tics). It skips a line that's already lit, and throws vanilla's fatal error when every slot is taken. `updateButtons` is the "DO BUTTONS" loop of `P_UpdateSpecials`: count down, and at 0 put the texture back and free the slot.

### `src/core/game/Game.ts`: buttons in the tic

`tick` now runs `updateButtons(world)` after `world.thinkers.run()`: `P_Ticker`'s order (thinkers, then `P_UpdateSpecials`). Lesson 39 grows it into the full `P_UpdateSpecials`. Test: `Game.test.ts` ("buttons").

### `src/core/sim/specials/use.ts` and `crossing.ts`: the new rows

- `useSpecialLine` gains S1 floors 18, 23, 71, 101, 102, 131, 140, SR floors 45, 60, 64, 69, 70, 132, and S1 stairs 7 and 127. As before, the switch flips only if something started. Lesson 37's `changeSwitchTexture` stub is gone. The function's world type is now `UseWorld` (what doors need, plus `buttonlist`), and `playerThink` takes one.
- `crossSpecialLine` gains W1 floors 5, 19, 36, 37, 38, 58, 59, 119, 130, WR floors 82, 83, 84, 91, 92, 93, 98, 128, 129, and W1 stairs 8 and 100.

Tests: `use.test.ts` ("floor and stairs switches"), `crossing.test.ts` (the table).

### Fixtures and e2e

- `test/helpers/rowMap.ts`: a corridor of rooms in a row, each with its own floor, flat and tag; boundaries face east (front = the west room). It has no BSP, so it's only for sector logic; it loads because `loadLevel` needs only a blockmap.
- `e2e/switches.spec.ts`: from (216, −576) facing south, presses Space for one tic and checks the browser's frame hash against core at tics 0, 1 and 40. The hash changes once and then stays. It saves the two screenshots below.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` "lower" floors can go up, in one tic.** `lowerFloor` heads for the highest neighbouring floor. If that's above the sector, `movePlane` moving *down* sees `next < dest` at once and snaps to `dest`: the floor jumps up in a single tic. A related one: if every neighbour sits below −500, the target is −500 itself, because the search starts there.
- **`// VANILLA QUIRK:` `findNextHighestFloor` counts lines, not sectors**, and stops after 20. A neighbour seen through many lines takes many slots; anything after the 20th is never considered (linuxdoom prints a warning; older executables overflowed the array).
- **`// VANILLA QUIRK:` the stairs' tag search resumes from the last step.** Vanilla reuses `secnum` for the step it just added, so `P_FindSectorFromLineTag` carries on from there. A tagged sector numbered between the first and last step never starts a run of its own. The test rewires a line to make a run jump over one.
- **`// VANILLA QUIRK:` a busy step still adds its height** (`height += stairsize` is before the `specialdata` check). The run can't go through the busy sector, but if the current step has another matching line, the sector behind *that* gets a step one higher than it should.
- **`// VANILLA QUIRK:` uninitialised fields.** Stairs never set `crush`, and `lowerAndChange` sets `newspecial` only if a neighbour matches; vanilla leaves whatever was in the memory. We use false and the sector's own special.
- **`// VANILLA QUIRK:` the switch list decides which part flips.** The loop is over the list, checking top, middle and bottom for each entry, so a side with two switch textures flips the one earlier in the *list*.
- **`// VANILLA QUIRK:` (sound, Lesson 53) the exit switch's sound is picked by `line->special == 11` *after* an S1 switch has cleared its special**, so S1 exit switches never play it.
- **A floor that lands exactly on its target spends one more tic noticing**, as doors and lifts do: MAP01's 32-unit drop takes 33 tics.
- **We match switches by name and keep every game's pairs.** Vanilla turns names into texture numbers, keeps only the current game's pairs, and quits if one is missing. A pair from another game can't be on a wall in any WAD vanilla would load, so matching by name behaves the same.
- **A switch already in its "on" picture just flips the other way.** Freedoom's MAP01 switch starts as `SW2COMP`; using it shows `SW1COMP`. The engine doesn't know which picture means "on".
- **A lit button pressed again** (if what it starts is free again) flips straight back and takes no new slot. Its timer then "restores" the texture it's already showing.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/specials/floors.ts#FloorMove` | `floormove_t` (p_spec.h), `T_MoveFloor` (p_floor.c) |
| `src/core/sim/specials/floors.ts#evDoFloor` | `EV_DoFloor` (p_floor.c) |
| `src/core/sim/specials/floors.ts#evBuildStairs` | `EV_BuildStairs` (p_floor.c) |
| `src/core/sim/specials/sectorUtils.ts#findHighestFloorSurrounding` | `P_FindHighestFloorSurrounding` (p_spec.c) |
| `src/core/sim/specials/sectorUtils.ts#findNextHighestFloor` | `P_FindNextHighestFloor` (p_spec.c) |
| `src/core/sim/specials/switches.ts#changeSwitchTexture` | `P_ChangeSwitchTexture` (p_switch.c) |
| `src/core/sim/specials/sectorUtils.ts#findSectorFromLineTag` | `P_FindSectorFromLineTag` (p_spec.c) |
| `src/core/sim/specials/switches.ts#SWITCH_LIST` | `alphSwitchList`, `P_InitSwitchList` (p_switch.c) |
| `src/core/sim/specials/switches.ts#updateButtons` | the "DO BUTTONS" loop in `P_UpdateSpecials` (p_spec.c) |
| `src/core/sim/specials/switches.ts` (`startButton`, `Button`, `MAXBUTTONS`, `BUTTONTIME`) | `P_StartButton` (p_switch.c), `button_t`, `MAXBUTTONS`, `BUTTONTIME` (p_spec.h) |
| `src/core/sim/specials/floors.ts#FLOORSPEED` | `FLOORSPEED` (p_spec.h) |
| `src/core/sim/specials/use.ts#useSpecialLine`, `crossing.ts#crossSpecialLine` (floor rows) | `P_UseSpecialLine` (p_switch.c), `P_CrossSpecialLine` (p_spec.c) |
| `src/core/game/Game.ts#tick` (buttons after thinkers) | `P_Ticker` (p_tick.c) |

## Try it

```sh
npm test -- src/core/sim/specials/floors       # floor types, stairs; prints a floor and a staircase rising
npm test -- src/core/sim/specials/switches     # switch textures and buttons; MAP01's switch
npm test -- src/core/sim/specials/sectorUtils  # the neighbour searches and their quirks
npx playwright test e2e/switches.spec.ts       # browser vs core; saves the screenshots
npm run dev                                    # http://localhost:5173/?view=3d, go to (216, −576) facing south, Space
```

A floor lowering to the highest floor around, from `floors.test.ts`:

```text
tic  1  floor  15  moving
tic  2  floor  14  moving
…
tic  8  floor   8  moving
tic  9  floor   8  done
```

Turbo stairs over three rooms (floor heights), from `floors.test.ts`. All three rise together, and each stops at its own step:

```text
tic  1   4   4   4
tic  4  16  16  16
tic  5  16  20  20
tic  8  16  32  32
tic  9  16  32  36
tic 12  16  32  48
```

MAP01, walking south over line 506 (W1 19), from `floors.freedoom.test.ts`:

```text
tic  0  player y -661  line 19  floor -32
tic  5  player y -674  line 19  floor -32
tic  9  player y -691  line 0  floor -33
tic 20  player y -714  line 0  floor -44
tic 30  player y -722  line 0  floor -54
tic 40  player y -725  line 0  floor -64
```

MAP01's computer switch (line 839, S1 103) from (216, −576) facing south, before and after one press of Space:

![MAP01's computer switch before: SW2COMP, its screen bright green](img/38b-switch-before.png)
![The same switch one tic later: SW1COMP, the screen dark; an S1 switch stays this way](img/38b-switch-after.png)

## Quiz (optional)

1. Why does a floor pick its destination once, when it starts, instead of every tic ("am I level with the highest neighbour yet?")?
   <details><summary>Answer</summary>Searching the neighbours means a loop over every line of the sector. Once per switch press is nothing; once per moving floor per tic, on a 386, adds up. It's also what makes the behaviour predictable: the target is fixed when the switch is hit, so a neighbour that moves later (another floor, a lift) doesn't drag this one along with it.</details>
2. A mapper tags a sector with "lower floor" (W1 19), but one of its neighbours is 40 units *higher*. What does the player see, and why?
   <details><summary>Answer</summary>The floor jumps up 40 units in one tic. "Lower" means "go to the highest neighbouring floor, moving down". `movePlane` going down sees that one step down would already be below the target (`next < dest`), so it snaps straight to the target, which is above, and says `pastdest`. Nothing ever checks that the target is actually lower.</details>
3. Why do buttons need a list ticked by `P_UpdateSpecials`, instead of being thinkers like doors and floors?
   <details><summary>Answer</summary>Either would work. A button only needs a countdown and the texture to put back, so a fixed table of 16 small slots is cheaper than allocating a thinker. It also runs in a known place: after all the thinkers, every tic. The cost is a hard limit: a 17th lit button is a fatal error.</details>
4. A switch side has `SW1COMP` on its top and `SW1BRN1` on its bottom. Which part flips, and what would you have to change to make the top flip?
   <details><summary>Answer</summary>The bottom. `P_ChangeSwitchTexture` walks the switch *list* and, for each entry, checks top, middle and bottom. `SW1BRN1` comes earlier in the list than `SW1COMP`, so it matches first. To make the top flip you'd remove the bottom switch texture (or put a pair earlier in the list on top).</details>
5. A mapper builds five steps with the same flat, and stairs (S1 7) tagged on the first. Steps 1–2 rise, but 3–5 never move. Nothing else is moving. What's the likely mistake?
   <details><summary>Answer</summary>The line between steps 2 and 3 points the wrong way: its front side is step 3, not step 2. `EV_BuildStairs` only follows two-sided lines whose *front* sector is the current step (`check.frontsector !== sec` → skip), and steps to the back. Flipping that line (or its sides) fixes it. This one-way rule is what stops a run turning back down the stairs it just came up.</details>

## Further reading

- Doom Wiki: [Linedef type](https://doomwiki.org/wiki/Linedef_type), [Switch](https://doomwiki.org/wiki/Switch), [Stairs](https://doomwiki.org/wiki/Stairs)
- *The Unofficial Doom Specs*, section 4 (linedef types: floors, stairs, switches)
- linuxdoom-1.10 `p_floor.c`, `p_switch.c`, `p_spec.c` (`P_UpdateSpecials`)

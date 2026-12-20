# Lesson 32: Blockmap collision

**Goal:** Stop the player walking through walls using box-vs-line tests over the blockmap.
**Branch:** lesson/32-blockmap-collision · **Date:** 2026-12-20

## Observable outcome

`npm run dev`, open the 3D view (<http://localhost:5173/?view=3d>) and walk at a wall: you stop dead instead of passing through it (sliding along it is Lesson 33). `npm run test:e2e` runs `e2e/collision.spec.ts`, which turns the player north at the MAP01 start, holds ↑ for 45 tics into the wall ahead, prints the player's position tic by tic as it stops, checks the browser matches core on every tic, and saves `docs/lessons/img/32-*.png`.

## In plain English

Until now the player was a ghost: the movement code added momentum to the position and never asked whether a wall was in the way. This lesson gives the player a body. Before every step, the game asks "if I stood *there*, would my body overlap a wall?", and if the answer is yes, the step doesn't happen and the player loses their speed. The body is a square 32 units across. Testing it against every wall on the map would be slow, so we use Lesson 10's blockmap, a grid over the map where each square lists the walls that touch it, like looking a street up in a city map's index instead of reading every street name. Only the walls in the two to four grid squares under the body get tested, and a wall listed in several of them is tested once. Walls with a gap in them (a doorway between two rooms) let you through, and the gap's floor and ceiling heights are noted for Lesson 34, which decides whether you're too tall or the step too high.

## Key concepts

- **Bounding box:** the player is a square, `radius` (16 units) out from the centre on each side. Vanilla never tests circles: a square against a line is cheaper.
- **`P_CheckPosition`:** "could a thing of this size stand at (x, y)?" Works out the box, finds the blocks it covers, and tests each listed line.
- **`PIT_CheckLine`:** the per-line test. Is the line near the box at all (bbox check)? Does it actually cross the box (`P_BoxOnLineSide` returns −1)? If so: one-sided lines and `ML_BLOCKING` lines block; open two-sided lines narrow the opening.
- **`P_BoxOnLineSide`:** which side of a line a box is on: 0 (front), 1 (back) or −1 (it straddles the line). Uses the line's precomputed `slopetype` to test just two corners.
- **`validcount`:** a line that touches several blocks is listed in each. A stamp per line, compared against a counter bumped once per check, makes sure it's tested only once.
- **Line opening (`P_LineOpening`):** the gap a two-sided line leaves: the lower of the two ceilings (`opentop`), the higher of the two floors (`openbottom`), and the lower floor (`lowfloor`). `P_CheckPosition` folds these into `tmfloorz`/`tmceilingz`/`tmdropoffz`, which Lesson 34 uses for steps and ledges.
- **`P_TryMove`:** check the new spot, and only move there if it's clear.

## The problem

Every tic, every moving thing needs to know if its next spot is free. A 1993 map has hundreds of lines (MAP01 has a few hundred, later maps thousands), and a 386 running 35 tics a second, for the player and dozens of monsters and projectiles, cannot afford to test them all. The blockmap, built offline by the node builder, cuts that to a few lines per move. The box test itself is pure integer arithmetic, mostly comparisons: an axis-aligned line needs two compares, a sloped one two cross-products. No square roots, no floats, no circles.

## The idea

One tic of movement for the player, now with collision:

```mermaid
sequenceDiagram
  participant X as xyMovement (P_XYMovement)
  participant T as tryMove (P_TryMove)
  participant C as checkPosition (P_CheckPosition)
  participant B as blockLinesIterator
  participant L as checkLine (PIT_CheckLine)
  X->>T: step to (x + momx, y + momy)
  T->>C: could a 16-radius box stand there?
  C->>C: box = x±r, y±r, floor and ceiling of the sector under the centre,<br/>validcount++
  loop each block the box covers
    C->>B: lines in block (bx, by)
    loop each line not yet stamped
      B->>L: test line
      L-->>B: blocked? (stop) / open (narrow floor & ceiling)
    end
  end
  C-->>T: clear or blocked
  T-->>X: moved, or not (then momentum = 0, stop dead)
```

What `checkLine` decides for one line:

```mermaid
flowchart TD
  A["line listed in a block under the box"] --> BB{"line's bbox overlaps the box?"}
  BB -- no --> OK["keep going"]
  BB -- yes --> SIDE{"boxOnLineSide = −1?<br/>(line crosses the box)"}
  SIDE -- "no: box wholly on one side" --> OK
  SIDE -- yes --> ONE{"one-sided?"}
  ONE -- yes --> STOP["blocked"]
  ONE -- no --> FLAG{"ML_BLOCKING?"}
  FLAG -- yes --> STOP
  FLAG -- no --> OPEN["lineOpening: narrow tmceilingz,<br/>raise tmfloorz, lower tmdropoffz"] --> OK
```

The box covers blocks `xl..xh` × `yl..yh`; a box 32 units wide can straddle at most 2 × 2 blocks:

```
        bx 0          bx 1
     ┌────────────┬────────────┐
by 1 │            │            │
     │        ┌───┼───┐        │   box corners → blocks:
     │        │   │   │        │     (left,  bottom) → xl, yl
     ├────────┼───┼───┼────────┤     (right, top)    → xh, yh
by 0 │        │   │   │        │
     │        └───┼───┘        │   every line listed in any of the
     │            │            │   4 blocks is tested once
     └────────────┴────────────┘
```

## Plan

- [x] `pointOnLineSide` and `boxOnLineSide` (`P_PointOnLineSide`, `P_BoxOnLineSide`): all four slope types, both line directions
- [x] `lineOpening` (`P_LineOpening`): top, bottom, range and low floor of a two-sided line
- [x] `blockLinesIterator` with `validcount` (`P_BlockLinesIterator`): each line visited once per check, early stop
- [x] `checkPosition` and `tryMove` (`P_CheckPosition`, `PIT_CheckLine`, `P_TryMove`): blocked by one-sided and `ML_BLOCKING` lines, through open two-sided lines, floor/ceiling/dropoff gathered
- [x] Wire into `xyMovement`: a blocked step stops the player dead
- [x] Playwright: walk into a MAP01 wall, print the positions as it stops, browser matches core

## What we built

### `src/core/sim/map.ts` (test: `map.test.ts`)

The collision rules: which side of a wall you're on, what gap a two-sided wall leaves, and whether a body fits at a spot.

- **`pointOnLineSide(x, y, line)`** = `P_PointOnLineSide`. Axis-aligned lines need one compare; sloped lines compare two cross products, with the line's deltas cut to whole units so the products stay small:
  ```ts
  const left = FixedMul(dy >> FRACBITS, (x - v1.x) | 0);
  const right = FixedMul((y - v1.y) | 0, dx >> FRACBITS);
  return right < left ? 0 : 1;
  ```
- **`boxOnLineSide(box, line)`** = `P_BoxOnLineSide`: 0 front, 1 back, −1 straddling. It tests only the two corners the line's `slopetype` (Lesson 08) says are extreme: top-left and bottom-right for a line going up and right, the other pair for one going down and right, just two edges for an axis-aligned line.
- **`lineOpening(line)`** = `P_LineOpening`: `opentop` (lower ceiling), `openbottom` (higher floor), `openrange`, `lowfloor` (lower floor). `null` for a one-sided line, where vanilla leaves stale globals.
- **`checkPosition(level, radius, x, y)`** = `P_CheckPosition` + `PIT_CheckLine`. Builds the box, starts `floorz`/`ceilingz`/`dropoffz` from the sector under the centre (`pointInSubsector`), bumps `level.validcount`, converts the box's corners to a block range and runs each listed line through three filters, cheapest first:
  ```ts
  if (tmbbox[BOXRIGHT] <= line.bbox[BOXLEFT] || …) return true;   // boxes apart (touching is apart)
  if (boxOnLineSide(tmbbox, line) !== -1) return true;             // line misses the box
  const opening = lineOpening(line);
  if (!opening) return false;                                      // one-sided: a wall
  if (line.flags & ML_BLOCKING) return false;                      // impassable two-sided line
  ```
  An open line the box straddles narrows the heights: lowest `opentop`, highest `openbottom`, lowest `lowfloor`. Returns `null` when blocked, otherwise the `PositionCheck`.
- **`tryMove(level, thing, x, y)`** = `P_TryMove`, the line part: check, then move. The `Mover` interface (`x`, `y`, `radius`) is the slice of `mobj_t` it needs.

### `src/core/sim/blockIter.ts` (test: `blockIter.test.ts`)

Hands out the lines in one blockmap block, each at most once per check. `blockLinesIterator(level, bx, by, func)` = `P_BlockLinesIterator`:

```ts
if (line.validcount === level.validcount) continue; // line has already been checked
line.validcount = level.validcount;
if (!func(line)) return false;
```

The tests show the leading-0 quirk (Lesson 10) in action: under a fresh `validcount`, every block hands out line 0 first.

### `src/core/map/types.ts`, `Level.ts`, `loadGeometry.ts`

Each `Line` gains `validcount` (its stamp) and the `Level` gains `validcount` (the counter), both starting at 0: vanilla's `line_t.validcount` and the `validcount` global, made per level so two loaded levels can't disturb each other. `slopeType` and `lineBox` are exported so tests can build lines.

### `src/core/sim/player.ts` (test: `player.test.ts`)

The player becomes a `Mover`: `radius: PLAYERRADIUS` is set at spawn, as on a `mobj_t`. `xyMovement(level, player, cmd)` and `playerThink(level, player, cmd)` take the level. Each (half-)step builds `ptryx, ptryy` and goes through `tryMove`. A blocked step zeroes the momentum: vanilla's code for a blocked monster, standing in for `P_SlideMove` until Lesson 33. The momentum tests run on `OPEN_FIELD`, the two-room map with its blockmap moved far away, so no line is ever near. New tests walk into walls, through the open middle line, and into the split-move quirk.

### `src/core/game/Game.ts` (test: `Game.test.ts`)

`tick` passes the level to `playerThink`. The pinned determinism run changed: before collision it ended at x ≈ −534, through the two-room map's west wall. It now ends against the walls, inside.

### `e2e/collision.spec.ts`

Turns the player north at the MAP01 start, holds ↑ for 45 tics reading the player each tic, prints the table, checks every tic matches the same run in Node and the final frame's hash, and saves the two screenshots. `player.spec` no longer re-saves Lesson 15's screenshot (its scripted walk now meets a wall).

## Gotchas & vanilla quirks

- **Closed doors don't block yet.** A closed door is a two-sided line whose back sector's ceiling sits on its floor (`openrange` 0). This lesson only *records* the opening; rejecting openings too low for the player (56 units) and steps too high (24) is Lesson 34. So in MAP01 you can still walk through the starting room's door.
- **Stopping short.** Stopping dead throws away the rest of the step. Walking into MAP01's wall, the player is blocked at tic 35 with 2.4 units still to go, creeps closer on the next tics' fresh thrust, then rests 0.12 units short of touching it: the next thrust (0.78) would cross the wall, so every step is refused. Sliding (Lesson 33) moves you up to the wall instead.
- **VANILLA QUIRK: only positive moves are split.** `xmove > MAXMOVE/2` is false for any negative move, so running west or south at speed is one big step. Blocked, it's lost whole, so you can stop farther from a west wall than from an east one. Pinned in `player.test.ts`.
- **VANILLA QUIRK: points on an axis-aligned line** count as being on its west or south side, whichever way the line runs (`x <= v1.x`). A tie on a sloped line is always the back.
- **Touching isn't crossing.** The bounding-box test uses `<=`, so a box whose edge lies exactly on a wall is clear; 1/65536 further is blocked.
- **The leading 0.** Every blockmap list starts with line 0 (Lesson 10), so every check tests line 0 first. `validcount` is what stops it being tested in all four blocks.
- **Steps are never wider than the body.** `MAXMOVE` (30) is under the player's width (32), and big moves go in halves, so a thin wall can't fall between where you were and where you land. `checkPosition` only looks at the destination, never the path (a test jumps 128 units clean over a railing).
- **Not built yet:** things blocking things (`PIT_CheckThing`, needs mobjs: Lesson 35), walk-over triggers (`spechit`: Lesson 38), missiles through `ML_BLOCKING` lines, `ML_BLOCKMONSTERS`, `MF_NOCLIP`.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/map.ts#pointOnLineSide` | `P_PointOnLineSide` (p_maputl.c) |
| `src/core/sim/map.ts#boxOnLineSide` | `P_BoxOnLineSide` (p_maputl.c) |
| `src/core/sim/map.ts#lineOpening` | `P_LineOpening` (p_maputl.c) |
| `src/core/sim/blockIter.ts#blockLinesIterator` | `P_BlockLinesIterator` (p_maputl.c) |
| `src/core/sim/map.ts#checkPosition` | `P_CheckPosition`, `PIT_CheckLine` (p_map.c) |
| `src/core/sim/map.ts#tryMove` | `P_TryMove` (p_map.c) |
| `Line#validcount`, `Level#validcount` | `line_t.validcount` (r_defs.h), `validcount` (r_main.c) |
| `src/core/sim/player.ts#xyMovement` | `P_XYMovement` (p_mobj.c), calling `P_TryMove` |

## Try it

```sh
npm run dev                 # http://localhost:5173/?view=3d, walk at any wall
npm test -- src/core/sim    # side tests, openings, iterator, collision
npx playwright test e2e/collision.spec.ts --reporter=list
```

The Playwright run prints the walk north from the MAP01 start (tics 4–32 trimmed):

```
tic   x        y        momy (units)
1     -192.00  -191.22  0.71
2     -192.00  -189.73  1.35
3     -192.00  -187.60  1.93
33    -192.08  5.57     7.26
34    -192.08  13.61    7.29
35    -192.08  13.61    0.00     ← blocked: the step to 20.9 would cross y = 32 − 16
36    -192.08  14.39    0.71     ← fresh thrust creeps closer
37    -192.08  15.88    1.35
38    -192.08  15.88    0.00     ← blocked again, and from now on every tic
45    -192.08  15.88    0.00
```

(x drifts 0.08 because the cosine table's entry for 90° isn't exactly 0, as in Lesson 15.)

Facing the wall at the start (line 60, one-sided, from (−224, 32) to (−32, 32), the dark panelled wall ahead):

![The MAP01 start turned north: the wall 224 units ahead](img/32-facing-wall.png)

After 45 tics of holding ↑: nose against the same wall, 0.12 units away, its texture filling the screen. Before this lesson the camera walked straight through it.

![Stopped against the wall: a few texels fill the view](img/32-stopped-at-wall.png)

## Quiz (optional)

1. `P_BoxOnLineSide` tests only two corners of the box, never four. Why is that enough, and why does it need the line's `slopetype` to pick them?
   <details><summary>Answer</summary>For any straight line, the box's corners split into a pair that are extreme along the line's normal (furthest to either side) and a pair in between. If the two extreme corners are on the same side, every point of the box is. For a line going up and right (positive slope) the extremes are top-left and bottom-right; for down and right, top-right and bottom-left; for axis-aligned lines it's just two edges. The `slopetype` precomputed at load picks the pair with no maths at run time: two point tests instead of four.</details>

2. What would go wrong without `validcount` if a wall crossing a block boundary were a walk-over trigger (Lesson 38), and why does vanilla use a counter instead of a "visited" flag?
   <details><summary>Answer</summary>The line is listed in both blocks, so a box covering both would test it twice, and once triggers exist, would add it to the crossed-lines list twice (firing its special twice, or overflowing the fixed-size list sooner). A boolean flag would need clearing on every line after every check, a scan of hundreds of lines many times a tic. Bumping one counter makes every old stamp stale at once, for free.</details>

3. Why does `checkPosition` start with the floor and ceiling of the sector under the *centre*, and then only ever raise the floor and lower the ceiling?
   <details><summary>Answer</summary>The centre's sector is where the thing stands, but its square body can hang over other sectors: every two-sided line it straddles leads to one. The thing is boxed in by the highest floor and lowest ceiling of everything under the box, and each straddled line's opening is exactly the meeting of two of those sectors. So start from one and tighten with each opening. `dropoffz` goes the other way (lowest floor) to measure the drop below the box's lowest corner.</details>

4. Running east into a wall at full speed, the player ends up closer to it than running west into the mirror-image wall. Why?
   <details><summary>Answer</summary>`P_XYMovement` splits a step into two halves only when `xmove > MAXMOVE/2` or `ymove > MAXMOVE/2`, which a negative move never is. Eastward, the first half may fit and be kept even if the second is blocked; westward, the whole step is one try, and blocked means no movement at all. With "stop dead" the difference can be up to half a step (Lesson 33's sliding hides most of it).</details>

5. `checkPosition` only checks where the thing would end up, never the path in between. What stops the player passing through a thin wall in one step?
   <details><summary>Answer</summary>Steps are short compared to the body: momentum is capped at `MAXMOVE` (30 units) and steps over 15 are split in two, while the player is 32 units wide. A wall between the old and new box would have to fit in a gap that, for the player, doesn't exist: the old and new boxes overlap. (Small, fast things like projectiles are the tricky case: vanilla gives them separate handling.)</details>

## Further reading

- Doom Wiki: *Blockmap*, *Linedef* (flags), *Player* (radius and height).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter (collision and the blockmap).
- linuxdoom-1.10: `p_map.c` (`P_CheckPosition`, `PIT_CheckLine`, `P_TryMove`), `p_maputl.c` (`P_BoxOnLineSide`, `P_PointOnLineSide`, `P_LineOpening`, `P_BlockLinesIterator`).

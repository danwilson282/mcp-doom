# Lesson 33: Wall sliding

**Goal:** Slide smoothly along walls instead of stopping dead.
**Branch:** lesson/33-wall-sliding · **Date:** 2026-12-20

## Observable outcome

`npm run dev`, open the 3D view (<http://localhost:5173/?view=3d>) and walk diagonally at a wall: you glide along it instead of sticking. `npm run test:e2e` runs `e2e/slide.spec.ts`, which turns the player to 67.5° at the MAP01 start and holds ↑ for 70 tics. The player meets the wall ahead at a slant and slides 56 units east along it into a corner. The spec prints the per-tic positions, checks the browser matches core on every tic, and saves `docs/lessons/img/33-*.png`.

## In plain English

Since Lesson 32 the player has a body, but it's a clumsy one: brush a wall at an angle and you stop dead, as if the wall were glue. Real walls let you scrape along them. The part of your push that goes *into* the wall is cancelled, and the part that goes *along* it is kept. Think of pushing a shopping trolley into a kerb at an angle: it doesn't stop, it rolls along the kerb. To do that, the game has to find out *which* wall it hit and *how far* it got first. So it draws three short lines from the front corners of the body, along the direction of travel, and sees which wall each one meets first. It moves the player right up to the nearest one, then turns what's left of the movement to run parallel to that wall. If that doesn't work, it falls back to something cruder: try moving only north–south, then only east–west.

## Key concepts

- **Blocked move → slide:** when `tryMove` refuses a step, the player (only the player, in vanilla) calls `P_SlideMove` instead of stopping.
- **Leading corners:** the body is a square; the corners facing the direction of travel are the ones that hit walls first. Vanilla traces from three of them: the front corner and its two neighbours.
- **Trace and intercept fraction:** a trace is a line segment from a corner to where it would be after the move. Where it crosses a wall, the *fraction* (0 = start, 1 = end, in 16.16) says how far along the move the hit is.
- **`PTR_SlideTraverse`:** for each line a trace crosses, nearest first: does it block? The first blocking line ends that trace and, if it's the closest so far, becomes `bestslideline` at `bestslidefrac`.
- **`P_HitSlideLine`:** projects the leftover movement onto the wall: an axis-aligned wall just zeroes one component; a sloped wall keeps `movelen · cos(angle between move and wall)` along the wall's direction.
- **Stairstep fallback:** if no trace finds the wall (the box hit it with its middle, or the slide itself is blocked twice), try moving along y only, then x only.

## The problem

In 1993 there's no physics engine: no collision normals, no vector library, no floats. The engine has a yes/no answer from `P_CheckPosition` ("does the box fit there?") and has to build sliding out of it. The original does that with the same tools it uses for bullets and the use key: trace a line through the blockmap, find the lines it crosses, sorted by distance. Projecting onto the wall needs a length and an angle; a square root and an `atan2` would be slow on a 386 without an FPU, so it uses `P_AproxDistance` (an octagonal distance with only adds and shifts) and the `tantoangle` table, then `finecosine`/`finesine`.

## The idea

What happens when a step is blocked:

```mermaid
sequenceDiagram
  participant X as xyMovement (P_XYMovement)
  participant T as tryMove (P_TryMove)
  participant S as slideMove (P_SlideMove)
  participant R as traceLines ×3
  participant H as hitSlideLine (P_HitSlideLine)
  X->>T: step to (x + xmove, y + ymove)
  T-->>X: blocked
  X->>S: slide (uses the full momx, momy)
  loop up to 2 tries (hitcount 3 → stairstep)
    S->>R: trace from the 3 leading corners along (momx, momy)
    R-->>S: nearest blocking line + fraction (bestslideline, bestslidefrac)
    S->>T: move up to the wall (fraction − a fudge)
    S->>H: turn the remainder to run along the wall
    H-->>S: new (tmxmove, tmymove) = new momx, momy
    S->>T: try the slide
    T-->>S: moved (done) or blocked (retry)
  end
  S->>T: stairstep: try y only, else x only
```

The three traces, for a player moving up and right (north-east):

```
                 (trail x, lead y) ─────▶     (lead x, lead y) ─────▶
                         ┌──────────────────────┐
                         │                      │
                         │          ·           │      move (momx, momy) ↗
                         │                      │
                         └──────────────────────┘
                 (trail x, trail y)           (lead x, trail y) ─────▶
                   (not traced)
```

Projecting the leftover move onto a sloped wall:

```mermaid
flowchart LR
  A["leftover move<br/>(tmxmove, tmymove)"] --> L["movelen = P_AproxDistance"]
  A --> M["moveangle = R_PointToAngle2(0, 0, move)"]
  W["wall direction (dx, dy),<br/>flipped 180° if we're on its back"] --> LA["lineangle"]
  M --> D["deltaangle = moveangle − lineangle"]
  LA --> D
  L --> N["newlen = movelen · cos(deltaangle)"]
  D --> N
  N --> O["tmxmove = newlen · cos(lineangle)<br/>tmymove = newlen · sin(lineangle)"]
  LA --> O
```

## Plan

- [x] `traceLines`: a lines-only trace through the blockmap (temporary; Lesson 41's `pathTraverse` replaces it), with vanilla's intercept test and fraction, nearest first
- [x] `hitSlideLine` (`P_HitSlideLine`) and `approxDistance` (`P_AproxDistance`): axis-aligned and sloped walls, both sides
- [x] `slideMove` (`P_SlideMove` + `PTR_SlideTraverse`): up to the wall, then along it; retry; stairstep
- [x] Wire into `xyMovement`: a blocked player slides; update the pinned regressions
- [x] Playwright: run at a slant into a MAP01 wall, print the per-tic slide, browser matches core, screenshots

## What we built

### `src/core/sim/lineTrace.ts` (test: `lineTrace.test.ts`), temporary

A ruler dragged across the map: "which walls does the segment from here to there cross, and how far along?" Lesson 41's `pathTraverse` replaces it, adding things and early-out. Its acceptance test is that nothing changes, so this has to be the real thing, not an approximation.

- **`traceLines(level, x1, y1, x2, y2, func)`** = `P_PathTraverse` with `PT_ADDLINES` only. It walks the blockmap cells the segment passes through (a DDA: `xintercept`/`yintercept` track where it next crosses a cell edge, the same idea as a Wolfenstein raycaster). It collects crossed lines with their fraction, then calls `func(line, frac)` nearest first until `func` returns false.
- **The crossing test** (`PIT_AddLineIntercepts`) comes in two halves. Which one runs depends on the trace's length:
  ```ts
  const s1 = long ? pointOnDivlineSide(line.v1.x, line.v1.y, trace) : pointOnLineSide(trace.x, trace.y, line);
  ```
  Each half alone also accepts lines that only cross the other's infinite extension. So *which blocks are walked* changes which lines are found, and the walk has to be vanilla's.
- **`interceptVector`** = `P_InterceptVector`: the fraction along the trace (16.16, `FRACUNIT` = the end). Negative fractions are dropped (behind the start), and the hand-out stops past `FRACUNIT`.
- **`pointOnDivlineSide`** = `P_PointOnDivlineSide`: like `pointOnLineSide`, but every value loses 8 bits rather than the line's deltas losing 16, and the signs alone settle most cases.

### `src/core/sim/map.ts` (test: `map.test.ts`)

- **`approxDistance(dx, dy)`** = `P_AproxDistance`: the longer side plus half the shorter, with no square root. It's exact along an axis and about 6% long at 45° (1.5 against √2).
- **`hitSlideLine(line, thing, xmove, ymove)`** = `P_HitSlideLine`: turns the leftover move to run along the wall. An axis-aligned wall just drops one component. A sloped wall works in angles from the tables:
  ```ts
  let lineangle = pointToAngle2(0, 0, line.dx, line.dy);
  if (pointOnLineSide(thing.x, thing.y, line) === 1) lineangle = (lineangle + ANG180) >>> 0;
  let deltaangle = (moveangle - lineangle) >>> 0;
  if (deltaangle > ANG180) deltaangle = (deltaangle + ANG180) >>> 0; // VANILLA QUIRK
  const newlen = FixedMul(movelen, finecosine[deltaangle >>> ANGLETOFINESHIFT]!);
  ```
- **`slideMove(level, thing)`** = `P_SlideMove` + `PTR_SlideTraverse`. Three traces run from the leading corner and its two neighbours, sharing one `bestslidefrac`/`bestslideline`. A one-sided wall counts only from its front. Then come three moves:
  1. Up to the wall, `bestslidefrac - 0x800` of the move (1/32 short). If that's blocked, stairstep.
  2. The rest, `FRACUNIT - bestslidefrac`, through `hitSlideLine`. This becomes the new momentum.
  3. If the slide is blocked, go round again. On the third go, stairstep: y alone, else x alone.
- **`SlideMover`** = `Mover` plus `momx`/`momy`: the slice of `mobj_t` sliding needs.

### `src/core/sim/player.ts` (test: `player.test.ts`)

`Player` is a `SlideMover`. In `xyMovement`, a blocked step now calls `slideMove` instead of zeroing the momentum. The Lesson 32 wall tests were rewritten: head-on runs end right up against the wall, a diagonal run slides, and two quirk tests pin the full-momentum slide on a half-step and the unsplit negative move.

### `src/core/game/Game.test.ts`

The pinned 175-tic run changed. It used to end at (16.8, 18.9), stopped short; now it slides into the west room's south-west corner at (16.03, 16.03).

### `e2e/slide.spec.ts`, `e2e/collision.spec.ts`

`slide.spec` is the observable outcome: the 67.5° walk on MAP01, printed, with the browser matched against core on every tic, the final frame's hash and two screenshots. `collision.spec` still passes, since a head-on walk into a wall ends the same way. Its comments now describe sliding, and it no longer re-saves Lesson 32's screenshots.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: the slide uses the full momentum.** `P_XYMovement` may only have been trying half a step, but `P_SlideMove` traces and moves by the whole `momx`/`momy`. Then the loop carries on with the other half in the *old* direction. Pinned in `player.test.ts`.
- **VANILLA QUIRK: `ML_BLOCKING` lines are invisible to the traces.** `PTR_SlideTraverse` checks only `ML_TWOSIDED` (and, from Lesson 34, the opening's heights). An impassable railing therefore blocks the move, but no trace finds it, so you stairstep along it, which feels stickier than sliding along a wall. Pinned in `map.test.ts`.
- **VANILLA QUIRK: the "over 180°" fix-up points the wrong way.** If the move points away from the wall, `deltaangle += ANG180` sends the slide the opposite way along the wall. A move *into* a wall is always under 180°, so a real slide never hits this. Pinned anyway.
- **Why corners feel sticky.** Pushing into a corner, the slide along one wall is blocked by the other, so it retries. On the third go it stairsteps, and the stairstep is blocked too, so you stay put. Hitting a wall with the middle of the box (a pillar's corner between your leading corners) is the same: no trace sees it, so it's stairstep only, and you jerk along one axis at a time.
- **The 1/32 fudge.** `bestslidefrac -= 0x800` keeps a gap of 1/32 of a tic's move between box and wall. Without it, rounding could leave the box overlapping, and the next tic would start stuck.
- **Short and long traces.** At 16 units or under (most player moves), the crossing test uses `P_PointOnLineSide`, which cuts the line's deltas to whole units. Over 16 units it uses `P_PointOnDivlineSide`. The two can disagree by a hair at the boundary; reproducing both is what keeps demos in sync.
- **Block-edge nudge.** A trace starting exactly on a blockmap cell edge moves 1 unit right or up first, and its fraction is measured from there.
- **`R_PointToAngle2` clobbers `viewx`/`viewy`** in vanilla (it's written as "set the view to (x1, y1), then `R_PointToAngle`"). Our `pointToAngle2` is pure, and the renderer sets its view every frame, so nothing depends on the clobbering.
- **Not built yet:** heights in `PTR_SlideTraverse` (Lesson 34: two-sided lines that are too low, too high or too big a step will block the traces). Things never block traces here. Only the player slides: monsters stop dead (Lesson 35).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/map.ts#slideMove` | `P_SlideMove`, `PTR_SlideTraverse` (p_map.c) |
| `src/core/sim/map.ts#hitSlideLine` | `P_HitSlideLine` (p_map.c) |
| `src/core/sim/map.ts#approxDistance` | `P_AproxDistance` (p_maputl.c) |
| `src/core/sim/lineTrace.ts#traceLines` | `P_PathTraverse` (lines only), `PIT_AddLineIntercepts`, `P_TraverseIntercepts` (p_maputl.c) |
| `lineTrace.ts#pointOnDivlineSide` | `P_PointOnDivlineSide` (p_maputl.c) |
| `lineTrace.ts#interceptVector` | `P_InterceptVector` (p_maputl.c) |
| `src/core/sim/player.ts#xyMovement` | `P_XYMovement` (p_mobj.c), calling `P_SlideMove` for players |

## Try it

```sh
npm run dev                 # http://localhost:5173/?view=3d, walk at a wall at an angle
npm test -- src/core/sim    # traces, hitSlideLine, slideMove, the player sliding
npx playwright test e2e/slide.spec.ts --reporter=list
```

The Playwright run prints the walk at 67.5° from the MAP01 start (tics trimmed):

```
tic   x        y        momx     momy (units)
1     -191.70  -191.28  0.27     0.65
2     -191.13  -189.90  0.52     1.25
35    -110.31  5.44     2.80     6.76
36    -107.21  12.92    2.80     6.78
37    -104.21  15.77    1.65     0.00     ← blocked: slid up to the wall, the push into it dropped
38    -102.32  15.98    1.20     0.00
39    -100.87  15.98    1.31     0.00     ← y stays put, x keeps going: sliding
42    -95.87   15.98    1.60     0.00
47    -86.00   15.98    1.89     0.00
52    -75.00   15.98    2.05     0.00
57    -63.40   15.98    2.13     0.00
62    -51.48   15.98    2.18     0.00
65    -48.01   15.98    0.00     0.00     ← the box meets the wall at x = −32: wedged in the corner
70    -48.01   15.98    0.00     0.00
```

At the wall the momentum is (2.8, 6.8) units a tic. The slide throws away the y part (into the wall) and keeps the x part (along it). After that, each tic's thrust (0.78 units at 67.5°) adds only 0.30 along the wall, so the slide settles towards about 2.2 units a tic, a quarter of walking speed, until the corner stops it. In Lesson 32 the same walk stopped dead at tic 37, x = −104.

The start, turned to 67.5°: the wall ahead is the dark panelled one, met at a slant.

![The MAP01 start turned to 67.5°, the wall ahead at a slant](img/33-heading-for-wall.png)

After 70 tics of holding ↑: slid along that wall (left) into the corner it makes with the grey wall at x = −32 (right).

![Wedged into the corner after sliding along the wall](img/33-slid-into-corner.png)

## Quiz (optional)

1. Why trace from three corners of the box, not just the centre or just the leading corner?
   <details><summary>Answer</summary>The box is what collides, and its edges are what touch walls. Moving north-east, the top edge can hit a horizontal wall anywhere along it and the right edge a vertical one. Tracing from the leading (top-right) corner alone misses a wall that only the top-left corner reaches, such as the end of a ledge. The three traces cover both leading edges at their ends. The trailing corner can't hit anything the others don't. Anything in between (a pillar's corner hitting the middle of an edge) is missed by all three: that's the stairstep case.</details>

2. What would happen without the `0x800` fudge, if the player moved exactly to `bestslidefrac`?
   <details><summary>Answer</summary>The box would end on or across the wall, because the fraction is rounded fixed point and the trace starts at a corner that may itself be on a block edge. `tryMove` for that step could then fail (→ stairstep instead of a slide), or succeed with the box exactly touching, after which every later step along the wall risks being judged "crossing". Stopping 1/32 of the move short leaves a small, consistent gap.</details>

3. A railing (two-sided, `ML_BLOCKING`) and a solid wall run side by side. Why does running along the railing at an angle feel worse than along the wall?
   <details><summary>Answer</summary>`P_CheckPosition` blocks on the railing, but `PTR_SlideTraverse` only stops at one-sided lines (and, from Lesson 34, bad openings). It doesn't check `ML_BLOCKING`, so none of the three traces finds the railing, `bestslidefrac` stays unset, and `P_SlideMove` stairsteps: it tries y alone, then x alone, keeping the old momentum. You move along one axis at a time, or not at all, instead of gliding.</details>

4. `P_XYMovement` splits a 20-unit move east into two 10-unit halves, and the second is blocked. How far does the slide move the player, and why isn't it based on 10?
   <details><summary>Answer</summary>`P_SlideMove` reads `mo->momx`/`mo->momy`, the full momentum, not the half being tried. In the test, the wall is 0.2 of 20 away, so it moves 0.16875 × 20 = 3.375 units, not 0.36875 × 10 = 3.6875. After that the loop still has the other half to try, in the original direction.</details>

5. Why does `P_HitSlideLine` use `P_AproxDistance` and the fine sine tables, where a modern engine would take a dot product with the wall's unit normal?
   <details><summary>Answer</summary>A unit normal needs a square root (to normalise), and a dot product of two fixed-point vectors needs care with overflow. On a 386 with no FPU, a square root per slide was expensive. Angles come cheap from the `tantoangle` table (`R_PointToAngle2`), the length from adds and shifts, and cosines from `finecosine`. The answer is about 6% long at 45° (the approximate length), which nobody notices in a slide, and it's deterministic, which demos need.</details>

## Further reading
- linuxdoom-1.10: `p_map.c` (`P_SlideMove`, `PTR_SlideTraverse`, `P_HitSlideLine`), `p_maputl.c` (`P_PathTraverse`, `PIT_AddLineIntercepts`, `P_InterceptVector`, `P_PointOnDivlineSide`, `P_AproxDistance`).
- Doom Wiki: *Wall running* and *Glide* (side effects of `P_SlideMove`), *Blockmap*.
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter (movement and collision).
- Lesson 41's notes (to come) cover the block walk and intercepts in full.

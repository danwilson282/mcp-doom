# Lesson 21: Wall heights & perspective

**Goal:** Draw one-sided walls with correct perspective height per column.
**Branch:** lesson/21-wall-heights-perspective · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d>. MAP01 is drawn as solid-colour 3D rooms in perspective: near walls are tall, far walls short, and each room has its own colour, in a few shades so its walls stand apart. Walk and turn and the rooms behave like rooms. `npm run test:e2e` checks the shell's frame against core by hash and saves `docs/lessons/img/21-*.png`.

## In plain English

Until now every wall was a stripe from the top of the screen to the bottom, so the picture said *where* walls were but not how far away. Now each column of a wall gets the height it would really have: the further away a wall is, the smaller it looks, by exactly "1 ÷ distance". It's how a row of telegraph poles shrinks towards the horizon. We work that "size factor" out exactly at the two ends of each wall and add a fixed step per column in between, like a CSS gradient that only needs its two end colours. That's not a shortcut that looks roughly right: for a flat wall, the size factor really does change by the same amount from one column to the next. Floors and ceilings are still black (Lessons 26–27), and so are the steps and lintels of openings between rooms (Lesson 22).

## Key concepts

- **Scale:** how many screen pixels one map unit is at a given spot: `projection ÷ depth`. Twice as far, half as big.
- **`rw_distance`:** the *perpendicular* distance from the viewer to the wall's (infinite) line. Measuring along the perpendicular, not along each ray, is what keeps straight walls straight.
- **`R_ScaleFromGlobalAngle`:** the scale where one screen column's ray hits the wall, from `rw_distance` and two sines. Called only twice per wall: at its first and last column.
- **Stepping:** across the wall, scale changes by the same amount from one column to the next (`rw_scalestep`), so the loop only adds. The same goes for the top and bottom edges.
- **`centery`:** the screen row level with your eyes. A point at eye height lands there; anything higher is drawn above it, lower below it.
- **World top and bottom:** the ceiling and floor heights *relative to the eye* (`ceilingheight − viewz`, `floorheight − viewz`). Times the scale, they're pixel offsets from `centery`.

## The problem

To draw a column you need its wall's top and bottom on screen, which means "height ÷ distance" for every column: 320 divisions per wall, many walls per frame. On a 386 or 486 an integer divide cost around 40 cycles and there was no fast floating point at all, so a divide per column per wall would eat the frame. The trick: for a flat wall, the scale changes by the *same amount* from each column to the next. So the engine divides only at the two ends of the wall and walks across it with one addition per column. A small fixed-point format (`HEIGHTBITS`, 20.12) keeps the edge positions precise enough without overflowing 32 bits.

## The idea

Side view: similar triangles turn height and depth into pixels.

```
              eye                screen                     wall
               ●───────────────────┼──────────────────────────┐  ceiling: 128 − viewz above the eye
               │╲ ← projection →   │  top = centery − (ceil − viewz)·scale
  viewz ───────●──────────────────centery──────────────────── │  eye level
               │ ╲                 │  bottom = centery + (viewz − floor)·scale
               │  ╲                │                          │
  floor ───────┴───────────────────┼──────────────────────────┘  floor: viewz − 0 below the eye
               ←──────────────── depth ──────────────────────→

  scale = projection ÷ depth        (projection = centerx = 160 for a 90° view)
```

Per wall, once; per column, just additions:

```mermaid
flowchart TD
  A["addLine: columns x1..x2,<br/>rw_angle1 (angle to v1)"] --> C["clipSolid: each open gap start..stop"]
  C --> S["storeWallRange(start, stop)"]
  S --> D["rw_distance: perpendicular<br/>distance to the wall's line"]
  D --> E["scale at start and stop<br/>(scaleFromGlobalAngle, 2 divides)"]
  E --> F["scalestep = (scale2 − scale1) ÷ (stop − start)<br/>top/bottom fracs and steps"]
  F --> L["renderSegLoop: for x = start..stop"]
  L --> L1["yl = ceil(topfrac), yh = floor(bottomfrac)<br/>draw column x from yl to yh"]
  L1 --> L2["scale += step, topfrac += topstep,<br/>bottomfrac += bottomstep"]
  L2 --> L
```

## Plan

- [x] 1. `pointToDist` (`R_PointToDist`) and `rw_distance`: `addLine` also returns `rw_angle1`
- [x] 2. `scaleFromGlobalAngle` (`R_ScaleFromGlobalAngle`): scale at known distances, the clamps
- [x] 3. `storeWallRange` + `renderSegLoop`: column tops and bottoms for a synthetic wall at fixed views; when stepping shows
- [x] 4. `Renderer`: walls drawn with heights in per-sector shades; update Lesson 20's tests
- [x] 5. e2e: shell = core by hash at fixed MAP01 views, screenshots

## What we built

### `src/core/render/walls.ts`: how tall each column of a wall is (test: `walls.test.ts`)
The vertical half of wall drawing: from "this wall covers columns 80..239" (Lesson 19) to "in column 100 it runs from row 46 to row 135". Four functions, in the order a wall uses them.

- **`pointToDist`** is `R_PointToDist`: the distance to a point with no square root. Fold the vector into 0–45°, look its angle up in `tantoangle`, and divide the long side by that angle's cosine:
  ```ts
  const angle = ((tantoangle[FixedDiv(dy, dx) >> DBITS]! + ANG90) >>> 0) >>> ANGLETOFINESHIFT;
  return FixedDiv(dx, finesine[angle]!);
  ```
  Vanilla divides 0 by 0 when you stand exactly on the vertex and reads far past the end of `tantoangle`; we return 0.
- **`segDistance`** is the start of `R_StoreWallRange`: `rw_normalangle` (seg angle + 90°) and **`rw_distance`**, the perpendicular distance to the wall's line. You, v1 and the foot of the perpendicular make a right-angled triangle, so `distance = hyp × sin(angle at v1)`, where the angle at v1 is 90° minus how far the ray to v1 is off the normal.
- **`scaleFromGlobalAngle`** is `R_ScaleFromGlobalAngle`: pixels per map unit where one column's ray meets the wall. The ray reaches the wall after `distance / cos(ray − normal)`; times `cos(ray − facing)` that's the hit point's **depth**, and `scale = projection / depth`:
  ```ts
  const num = FixedMul(tables.projection, sineb); // projection · cos(ray − normal)
  const den = FixedMul(wall.distance, sinea);     // distance · cos(ray − facing)
  if (den > num >> FRACBITS) { /* FixedDiv, clamped to 256 .. 64·FRACUNIT */ }
  ```
  Using the ray's length instead of depth would bulge straight walls into curves (the "fisheye" look of naive raycasters).
- **`storeWallRange`** is `R_StoreWallRange` for a one-sided, untextured wall, called once per open gap from the clip list. It does the wall's two divides (scale at `start` and `stop`), the per-column step `scalestep = (scale2 − scale1) / (stop − start)`, and the top and bottom edges:
  ```ts
  const worldtop = ((seg.frontsector.ceilingheight - view.viewz) | 0) >> 4;   // 20.12
  topfrac: ((tables.centeryfrac >> 4) - FixedMul(worldtop, scale1)) | 0,      // row of the top edge
  topstep: -FixedMul(scalestep, worldtop) | 0,                                // its change per column
  ```
  It returns the `WallRange` it worked out (vanilla stores it in a drawseg, which sprites will need in Lesson 31).
- **`renderSegLoop`** is `R_RenderSegLoop`: per column, round the edges to rows (`yl` up, `yh` down), keep them inside the view, draw, then *add* the steps. There's no divide or multiply in the loop.
- **`HEIGHTBITS` (12)**: the edges are 20.12 fixed, not 16.16. Heights are shifted down 4 bits first, so height × scale (up to 64) can't overflow 32 bits.

The tests (16): 3-4-5 distances in every octant; `rw_distance` is the same wherever v1 is and whichever way you face; scale 1, 2, ½ at 160, 80, 320 units; a square-on wall equally tall in every column; both clamps; a wall 128 ahead runs from row 46 to 135; a higher eye moves it down by exactly the extra height × scale; a slanted wall shrinks towards its far end, with stepping within 0.1 px of the exact scale in every column; a wall nearer than the screen is tall fills rows 0..167; and the two quirks below.

### `src/core/render/segs.ts`: `addLine` keeps `rw_angle1` (test: `segs.test.ts`)
`ColumnSpan` gains `angle1`: the world angle to v1, saved *before* clipping to the screen edge moves it. The distance has to be measured from the real v1, not from where the wall meets the edge of the view. Lesson 19 left this for its first reader; this is it.

### `src/core/render/Renderer.ts`: walls with heights, in per-sector shades (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
Each open gap that `clipSolid` hands over is now one `storeWallRange` call, as in vanilla's `R_ClipSolidWallSegment`, and each column is painted from `yl` to `yh` only:

```ts
const color = wallColor(this.sectorNum(level.sectors, seg.frontsector), i);
this.solidsegs.clipSolid(span.x1, span.x2, (start, stop) => {
  storeWallRange(this.tables, view, seg, span.angle1, start, stop, (x, yl, yh) =>
    fb.fillRect(x, yl, 1, yh - yl + 1, color));
```

- **`wallColor(sector, seg)`** replaces Lesson 19's `WALL_COLORS`: a 16-colour PLAYPAL ramp per sector (red, green, blue, orange, brown, grey, tan, pink), and four shades of it by seg number, so a room reads as one place and its corners still show. It's our debug colouring until textures (Lesson 24).
- The two-room tests now check heights too: the far east wall at the centre column runs from row 22 to row 96. It ends higher than a floor-0 wall would, because the east room's floor is 24. Near walls are taller than far ones. The occlusion stats (columns, subsectors) don't change: heights only decide which rows of a column are painted.

### Shell (tests: `e2e/perspective.spec.ts`)
No shell code changed: the 3D view already calls `Renderer.renderFrame`. The new spec plays three fixed scripts through real key presses (start, a third of a turn left, a few steps forward and a turn right), checks each frame's hash against the same game run in Node, and saves `21-perspective-*.png`. `e2e/occlusion.spec.ts` still checks shell = core but no longer re-saves Lesson 20's screenshots, which show the full-height bands.

## Gotchas & vanilla quirks

- **Stepping scale linearly is exact, not an approximation.** It's tempting to think "linear across the screen" is a cheap stand-in for perspective. It isn't: for a flat wall, `1 / depth` is a linear function of screen x (depth itself isn't). Scale is `projection / depth`, so it steps exactly. The test shows stepping within 0.1 px of working each column out from scratch, and that small difference is mostly rounding in the angle tables, not the stepping. The two approximations are the integer division in `scalestep` (it truncates, so it drifts by under one 65536th per column) and the clamp below.
- **VANILLA QUIRK: the 64× clamp bends walls you're hugging.** `R_ScaleFromGlobalAngle` caps scale at 64 pixels per unit. Stand within about 2.5 units of a wall that runs away from you, and its near end's real scale is higher than that, gets clamped, and then the whole wall is *stepped from the wrong start*. Halfway along, our test wall is 20% off and its floor edge several pixels out. In the original you see walls kink or slide when you scrape along them. We reproduce it because it's part of the picture vanilla draws.
- **VANILLA QUIRK: `rw_distance` drifts when v1 is far down the wall.** The distance comes from `sin(angle at v1)`. When v1 is a long way along the wall, that angle is tiny, and a 0.044° step of the sine table is a sizeable fraction of it: a wall 100 away with v1 2000 units along comes out at 99. This is why node builders split long lines into short segs: it keeps the errors small.
- **Perpendicular distance, not ray length.** Measuring each column's distance along its own ray (a natural first attempt) makes a wall you face square-on look taller at the edges than in the middle. The `cos(ray − facing)` term (`sinea`) turns ray length into depth.
- **The screen's y axis points down.** "Above the eye" is a *minus* from `centery`: `topfrac = centery − worldtop × scale`. That's why `topstep` is `−FixedMul(scalestep, worldtop)`: as the wall gets nearer, its top edge moves *up* the screen.
- **Round towards the inside.** `yl` rounds up (`+ HEIGHTUNIT − 1`) and `yh` rounds down, so a row is drawn only if its top lies inside the wall's edges. Neighbouring walls (and later, floors and ceilings) then meet without a row drawn twice.
- **The clip to the view's rows is a stand-in.** Vanilla clips each column to `ceilingclip[x] + 1 .. floorclip[x] − 1`. With only one-sided walls these are always the view's edges, because each column gets one wall and nothing narrows it. Two-sided walls narrow them (Lesson 22), so the arrays arrive then.
- **Openings between rooms are black holes for now.** Two-sided lines still paint nothing, so where a room steps up or down, or a doorway has a lintel, you see black. That's Lesson 22's uppers and lowers.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/walls.ts#pointToDist` | `R_PointToDist` (r_main.c) |
| `src/core/render/walls.ts#scaleFromGlobalAngle` | `R_ScaleFromGlobalAngle` (r_main.c) |
| `src/core/render/walls.ts#storeWallRange` | `R_StoreWallRange` (r_segs.c), one-sided part |
| `src/core/render/walls.ts#renderSegLoop` | `R_RenderSegLoop` (r_segs.c), one-sided and untextured |
| `src/core/render/walls.ts#segDistance` | the start of `R_StoreWallRange`: `rw_normalangle`, `rw_distance` (r_segs.c) |
| `src/core/render/walls.ts#WallRange` | the globals `rw_x`, `rw_stopx`, `rw_scale`, `rw_scalestep`, `topfrac`, `topstep`, `bottomfrac`, `bottomstep` (r_segs.c) |
| `HEIGHTBITS`, `HEIGHTUNIT` | the same names (r_segs.c) |
| `src/core/render/segs.ts#addLine` → `angle1` | `rw_angle1` (r_bsp.c, `R_AddLine`) |
| `Renderer` calling `storeWallRange` per gap | `R_ClipSolidWallSegment` → `R_StoreWallRange` (r_bsp.c) |
| `src/core/render/Renderer.ts#wallColor` | none: our debug colouring until textures |

## Try it

```bash
npm run dev            # open http://localhost:5173/?view=3d
npm test -- src/core/render/walls src/core/render/Renderer src/core/render/segs
npx playwright test e2e/perspective.spec.ts
```

- Walk around (arrows, Shift to run). Near walls tower and far ones shrink; walk towards a wall and watch it grow. Each room keeps its colour, and its walls alternate between four shades so you can see the corners.
- Walk up close and slide along a wall: when you're almost touching it, its far end visibly jumps or bends. That's the 64× clamp.
- Look through an opening into a room with a raised or lowered floor: its walls stop higher or lower on the screen. The black gaps where the step itself should be are Lesson 22's job.
- **C** still shows Lesson 20's occlusion overlay; the counts are the same as before, because heights only change which rows of each column are painted.

At the MAP01 start: the red start room on the right, its walls tapering towards their far ends; through the opening, the next rooms, smaller with distance.

![The 3D view at the MAP01 start: a tall red wall in two shades on the right, its floor edge rising towards the middle; through a black gap in the middle, smaller grey, blue, green and tan walls of rooms further off](img/21-perspective-start.png)

A third of a turn to the left: the near red wall now fills the left, shrinking towards the corner where it meets a darker red wall.

![Turned left: the red wall on the left, tall at the left edge and shorter towards a dark-red corner; distant rooms on the right](img/21-perspective-turned.png)

A few steps forward and a turn right: two red walls meet in a corner, and their floor edges make a V.

![Walked and turned: two shades of red meeting in a corner on the right, their floor edge forming a V; distant blue, grey and green walls on the left](img/21-perspective-walked.png)

Lesson 20, for comparison (the same start view, full-height bands):

![Lesson 20's 3D view: flat full-height bands](img/20-occlusion-start.png)

## Quiz (optional)

1. **Why does the renderer use the *perpendicular* distance to the wall's line rather than the distance along each column's ray? What would a wall you face square-on look like otherwise?**
   <details><summary>Answer</summary>The size of something on screen depends on its depth (how far ahead it is along the way you face), not on how long the ray to it is. Rays to the screen's edges are longer (about 41% at 45°) even when they hit a square-on wall at the same depth. Using ray length would make the wall shorter at the edges than in the middle: straight walls would bow into curves, the "fisheye" look. Vanilla starts from the perpendicular distance and multiplies by the cosine of each ray's angle off the facing, which turns ray length back into depth.</details>

2. **Stepping the scale linearly across the screen sounds like a cheap approximation. Why is it actually correct for a flat wall, and what *does* make it go wrong in vanilla?**
   <details><summary>Answer</summary>For points along a straight line, 1 ÷ depth is a linear function of screen x (depth itself isn't). Scale is projection ÷ depth, so it changes by the same amount from column to column, and adding a fixed step is exact apart from rounding. What breaks it is the clamp: scale is capped at 64 pixels per unit. If one end of the wall is very close, its scale is clamped to the wrong value and every column is stepped from the wrong start. That's why walls bend when you scrape along them.</details>

3. **The renderer does two divides per wall (the scale at each end), then only additions per column. Roughly how much work does that save at the MAP01 start, and why did that matter in 1993?**
   <details><summary>Answer</summary>All 320 columns are painted, by a few dozen walls. Dividing per column would be 320 or more divides per frame just for scale (more for each edge). Per wall, it's about two divides each: on the order of 70. A 486 integer divide cost about 40 cycles against 1 for an add, and there was no fast floating point. At 35 frames a second on a 33 MHz CPU, every hundred divides saved was a noticeable slice of the frame.</details>

4. **What happens on screen if you raise `viewz` (the eye) by 20 units while standing still? Why?**
   <details><summary>Answer</summary>Every wall moves *down* the screen, by 20 × its scale: near walls a lot, far walls a little. The top and bottom edges are (ceiling − viewz) and (floor − viewz) times the scale, measured from row <code>centery</code>. Raising viewz makes both smaller (more negative), so both edges move down by the same amount, and the wall's height on screen doesn't change. In the test, a wall at scale 1.25 moves exactly 25 rows down. View bob (Lesson 34) is exactly this effect.</details>

5. **Why are wall edges kept in 20.12 fixed point (`HEIGHTBITS`) instead of the usual 16.16?**
   <details><summary>Answer</summary>The edge is height × scale. Heights can be thousands of units (a fixed value near 2^31), and scale can be up to 64 (2^22 in 16.16). The product would overflow 32 bits. Shifting the height down 4 bits first gives 16 times more headroom, and 12 fraction bits (1/4096 of a row) are still far more precise than a pixel needs.</details>

## Further reading
- linuxdoom-1.10: `r_segs.c` (`R_StoreWallRange`, `R_RenderSegLoop`), `r_main.c` (`R_ScaleFromGlobalAngle`, `R_PointToDist`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the renderer chapter (walls, "scale").
- Doom Wiki: "Doom rendering engine".
- Any graphics text on perspective-correct interpolation (why 1/z, not z, is linear in screen space): it's the same fact that makes vanilla's scale stepping exact.

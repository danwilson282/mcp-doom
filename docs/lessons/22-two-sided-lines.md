# Lesson 22: Two-sided lines: portals, uppers & lowers

**Goal:** Render steps, ledges and windows by drawing upper and lower wall pieces and seeing through openings.
**Branch:** lesson/22-two-sided-lines · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d>. Where MAP01's rooms meet at different heights, the black gaps of Lesson 21 are gone: steps show their risers, raised platforms their sides, and doorways and windows their lintels (the wall above an opening) and sills (the wall below), with the room beyond drawn only through the opening that's left. A closed door is a solid wall. `npm run test:e2e` checks the shell's frame against core by hash and saves `docs/lessons/img/22-*.png`, including a staircase.

## In plain English

Some lines in a map aren't walls at all: they're the edge between two rooms, like the line on the floor where a hallway meets a kitchen. You can see through them. But if the next room's floor is higher, you see the front of a step; if its ceiling is lower, you see a strip of wall above the opening, like the wall above a door frame. Today we draw those two strips (the "lower" and the "upper") and, crucially, remember for every screen column how much of it is still open, so the room behind is only drawn through the gap that's left. It's like looking through a letterbox: each opening narrows what you can see beyond it, and a staircase is a row of letterboxes, each one a step higher. If the opening has shut completely (a closed door), we treat the line as a solid wall, and the rooms behind it aren't even looked at. Without any of this, every step and doorway was a black hole, and anything drawn behind an opening would paint over the step in front of it.

## Key concepts

- **Two-sided line (portal):** a line with a sector on both sides. It hides nothing by itself; you see the back sector through it.
- **Upper wall:** the strip between the front ceiling and a *lower* back ceiling (a lintel). **Lower wall:** the strip between the front floor and a *higher* back floor (a step's riser).
- **`ceilingclip[]` / `floorclip[]`:** one number per screen column: the lowest row already covered from above, and the highest row already covered from below. Everything further away draws only between them.
- **Pass seg vs solid seg:** a two-sided seg narrows its columns but leaves them open (pass). Only when the opening is shut (back ceiling at or below the front floor, or back floor at or above the front ceiling) does it close them (solid).
- **Empty lines:** two-sided lines whose sides look the same (same heights, flats, light, no middle texture) draw nothing at all and are skipped.

## The problem

A room-over-room 3D engine needed a lot more maths than a 486 had to spare, so the 1993 engine draws a world made of floors at different heights: a 2.5D map. Every height change is a two-sided line. Drawing the far room first and the near step over it (painter's order) would mean drawing many pixels twice or more, and at 320×200 on a 33 MHz CPU, overdraw is exactly what you can't afford. Instead the walk goes front to back, and each column remembers its open window in two small arrays: 320 shorts each, 1280 bytes in all. Every wall further back is clipped to that window, so each pixel is drawn once.

## The idea

A two-sided seg in one column, side view: the front room's ceiling and floor, the back room's lower ceiling and higher floor. What's between the back room's edges stays open.

```
  row 0   ┌───────────┐
          │           │  ← above ceilingclip: already covered by nearer walls
          │▓▓▓▓▓▓▓▓▓▓▓│  ← UPPER: front ceiling down to back ceiling (pixhigh)
          ├ ─ ─ ─ ─ ─ ┤  ← new ceilingclip[x]
          │           │
          │   open    │  ← the room behind is drawn only here
          │           │
          ├ ─ ─ ─ ─ ─ ┤  ← new floorclip[x]
          │▒▒▒▒▒▒▒▒▒▒▒│  ← LOWER: back floor (pixlow) down to front floor
  row 167 └───────────┘
```

Which way a seg goes, decided in `R_AddLine`:

```mermaid
flowchart TD
  A["seg on screen:<br/>columns x1..x2"] --> B{"back sector?"}
  B -- no --> S["solid: clipSolid"]
  B -- yes --> C{"closed?<br/>back ceiling ≤ front floor<br/>or back floor ≥ front ceiling"}
  C -- yes --> S
  C -- no --> D{"any difference?<br/>heights, flats, light,<br/>middle texture"}
  D -- no --> X["empty line: skip"]
  D -- yes --> P["pass: clipPass"]
  S --> W["storeWallRange per open gap"]
  P --> W
  W --> L["renderSegLoop per column:<br/>clip to ceilingclip/floorclip,<br/>draw mid or upper + lower,<br/>narrow the clips"]
```

Per column, the loop keeps narrowing the window, front to back:

```mermaid
sequenceDiagram
  participant W as Walk (near → far)
  participant C as ceilingclip[x] / floorclip[x]
  W->>C: start of frame: -1 / 168 (whole column open)
  W->>C: step's lower drawn up to row 120 → floorclip = 120
  W->>C: doorway's upper drawn down to row 40 → ceilingclip = 40
  W->>C: far one-sided wall: draws rows 41..119 only, then closes the column
```

## Plan

- [x] 1. `classifyLine` (the two-sided branch of `R_AddLine`): solid, pass or skip, with closed-door detection
- [x] 2. Clip arrays: `renderSegLoop` clips to `ceilingclip`/`floorclip`; one-sided walls close the column
- [x] 3. Two-sided `storeWallRange`: `worldhigh`/`worldlow`, `pixhigh`/`pixlow`, upper and lower pieces, `markceiling`/`markfloor`
- [x] 4. `Renderer`: pass segs draw through `clipPass`, clip arrays per frame; two-room step and closed-door tests; update stats
- [x] 5. Real map: MAP01 stats and every map still fills; e2e hash and screenshots, including a staircase

## What we built

### `src/core/render/segs.ts`: `classifyLine`, solid, pass or skip (test: `segs.test.ts`)
Decides what a seg on screen does to the columns it covers. It's the rest of `R_AddLine`: the `goto clipsolid`, `goto clippass` and bare `return` at its end.

```ts
if (!back) return 'solid';
if (back.ceilingheight <= front.floorheight || back.floorheight >= front.ceilingheight) return 'solid'; // closed door
if (back.ceilingheight !== front.ceilingheight || back.floorheight !== front.floorheight) return 'pass'; // window
if (/* same flats, same light, no middle texture */) return 'skip';  // an invisible trigger line
return 'pass';
```

A door in this engine is just a sector whose ceiling comes down to its floor, so "shut" is a height test, not a flag. The tests (6) cover a one-sided wall, steps up and down, a lintel, three ways of being shut, one unit of gap still being open, the empty line, and each difference (floor flat, ceiling flat, light, middle texture) that makes it a pass after all.

### `src/core/render/walls.ts`: the window and the two-sided pieces (test: `walls.test.ts`)
- **`ColumnClips`**: each column's open window, `ceilingclip[x]` (last row covered from the top, −1 for none) and `floorclip[x]` (first row covered from the bottom, `viewheight` for none). Two `Int16Array`s, shorts as in vanilla; `clear()` is the clip half of `R_ClearPlanes`.
- **`WallSeg`**: what `storeWallRange` needs from a seg: both sectors and the sidedef's three texture names.
- **`storeWallRange`** gains the two-sided branch of `R_StoreWallRange`: the back sector's heights relative to the eye (`worldhigh`, `worldlow`), which pieces exist, and their edges `pixhigh`/`pixlow`, set up and stepped exactly like `topfrac`:
  ```ts
  top = worldhigh < worldtop && has(seg.sidedef.toptexture);       // back ceiling lower: a lintel
  bottom = worldlow > worldbottom && has(seg.sidedef.bottomtexture); // back floor higher: a riser
  pixhigh: worldhigh < worldtop ? edge(worldhigh) : 0,
  pixhighstep: worldhigh < worldtop ? step(worldhigh) : 0,
  ```
  It also works out `markceiling`/`markfloor` ("does the ceiling/floor change at this line?"). Lesson 26 starts visplanes from them; here they decide whether the window narrows where no piece is drawn.
- **`renderSegLoop`** clips every column to the window first, then either draws the middle and shuts the column (one-sided), or draws the upper and lower and narrows it:
  ```ts
  let mid = pixhigh >> HEIGHTBITS;                 // the back ceiling's row (rounded down)
  if (mid >= floorclip[x]!) mid = floorclip[x]! - 1;
  if (mid >= yl) { drawColumn(x, yl, mid, 'top'); ceilingclip[x] = mid; }
  else ceilingclip[x] = yl - 1;
  ```
  and the mirror image for the lower, rounding `pixlow` *up*. The draw callback now says which piece it is (`WallPart`: `'mid' | 'top' | 'bottom'`).

The new tests (12): the window starts wide open and resets; a wall draws only inside it; one-sided walls shut it; a shut column draws nothing; a step's riser at rows 106..135 with the window's bottom moved to 106; a lintel at rows 0..45; both at once leaving rows 46..105 open; a step *down* has no piece on this side but still narrows the window to the wall's edges; a closed door's upper fills the column; a slanted riser is 24 × each column's exact scale tall, to the row; and the two quirks below.

### `src/core/render/Renderer.ts`: pass segs draw, and the clips per frame (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
Each seg `addLine` accepts goes through `classifyLine`. Solid segs (walls *and* closed doors) go to `clipSolid`, pass segs to `clipPass`, and both call `storeWallRange` once per open gap, as `R_ClipSolidWallSegment` and `R_ClipPassWallSegment` do. The `Renderer` owns one `ColumnClips` and clears it each frame with `solidsegs`. Every piece is drawn in its front sector's colour.

`FrameStats` gains `uppers` and `lowers` (columns where each piece was drawn); `columns` now means "columns solid segs claimed", still 320 for a full screen.

- In the two-room map, seen from the west room, the step up into the east room is now a riser in all 213 window columns (rows 113..152 at the centre), under the east room's walls.
- A variant where the east room is a shut door: the middle line is solid, drawn as a full-height upper, and the east room's subsector is never visited.
- **MAP01 start:** the walk now stops after **56** subsectors (Lesson 20: 94). One closed door in view is now solid and hides 38 subsectors' worth of rooms behind it; one empty trigger line is skipped. The openings draw 501 columns of uppers and 138 of lowers.

### Shell: `setPlayer` on the debug hook (test: `e2e/portals.spec.ts`)
`window.__mcpDoom.setPlayer(x, y, angle)` puts the player at a map position (whole units), facing an angle, at rest, and redraws. It's a debug teleport, so the e2e can stand at a staircase. The spec checks three MAP01 views (the start, the start staircase from its foot looking back up, and a staircase climbing east) against the same view rendered in Node, hash and stats, and saves `22-portals-*.png`. `e2e/occlusion.spec.ts` now expects 56 subsectors; `e2e/perspective.spec.ts` no longer re-saves Lesson 21's screenshots.

## Gotchas & vanilla quirks

- **Two-sided isn't the same as see-through.** The test that matters is the *heights*: a two-sided line into a shut door is solid. Getting this wrong doesn't change the picture (the door's upper covers the column anyway) but it throws away occlusion: at the MAP01 start, 38 subsectors' worth of rooms behind one door.
- **"Pass" segs still draw.** In Lesson 20 a pass seg only *didn't* close columns. Now it draws its upper and lower into its gaps, and narrows the window. So `clipPass` calls `storeWallRange` just like `clipSolid` does.
- **The window must be clipped *before* drawing, every column.** A far wall's own edges know nothing about the step in front of it; only `ceilingclip`/`floorclip` do. Forget the clip and the far room's walls paint over the nearer step.
- **Upper and lower round in opposite directions.** The upper's bottom edge (`pixhigh`) rounds down, like the wall's bottom; the lower's top edge (`pixlow`) rounds up, like the wall's top. A row is drawn only if its top is inside the piece, so a riser and the wall above it never both claim the same row.
- **A step down has nothing on *this* side.** Its riser faces the other way: you see it when you look back up the stairs. That's why the start view looks down the staircase without risers, and `stairs-up` (from the bottom) shows them all.
- **`markceiling`/`markfloor` narrow the window even with no piece.** Where the floor or ceiling changes height (or flat, or light), the window still closes to the wall's own edges: the front sector's floor and ceiling end there. That's where Lesson 26's visplanes stop and start.
- **VANILLA QUIRK: missing textures draw nothing.** An upper or lower whose sidedef texture is `-` isn't drawn, and the window only narrows to the wall's edges, so walls behind fill the gap: the step looks transparent. In vanilla you usually see smeared leftovers of earlier frames there ("hall of mirrors"); we clear to black.
- **VANILLA QUIRK: the sky hack.** When both ceilings are `F_SKY1`, vanilla sets `worldtop = worldhigh`: no upper, and the top edge of any lower or middle is computed from the *back* ceiling. Outdoor areas can then change ceiling height without a strip of wall cutting across the sky.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/segs.ts#classifyLine` | the two-sided branch of `R_AddLine` (r_bsp.c): `clipsolid`, `clippass`, "reject empty lines" |
| `src/core/render/walls.ts#ColumnClips` | `ceilingclip`, `floorclip` (r_plane.c); `clear` = part of `R_ClearPlanes` |
| `src/core/render/walls.ts#storeWallRange` | `R_StoreWallRange` (r_segs.c): `worldhigh`, `worldlow`, `pixhigh`, `pixlow`, `markceiling`, `markfloor`, the sky hack |
| `src/core/render/walls.ts#renderSegLoop` | `R_RenderSegLoop` (r_segs.c): the `toptexture` / `bottomtexture` / `midtexture` paths |
| `WallRange.top` / `.bottom` / `.mid` | `toptexture` / `bottomtexture` / `midtexture` being non-zero |
| `Renderer` routing solid / pass to `storeWallRange` | `R_ClipSolidWallSegment` / `R_ClipPassWallSegment` (r_bsp.c) |
| `FrameStats.uppers`, `.lowers` | none: our debug counters |
| `window.__mcpDoom.setPlayer` | none: our debug hook |

## Try it

```bash
npm run dev            # open http://localhost:5173/?view=3d
npm test -- src/core/render/walls src/core/render/segs src/core/render/Renderer
npx playwright test e2e/portals.spec.ts
```

- Walk east from the start to the top of the staircase, then turn round at the bottom (or, in the devtools console, `__mcpDoom.setPlayer(400, -128, 0x80000000)`): the risers stack up in front of you, each a step further away.
- Look at any doorway: its lintel (upper) is drawn, and the room beyond shows only through the opening.
- Floors and ceilings are still black: between a riser and the one above it, the black sliver is the tread of the step (Lessons 26–27).
- **C** shows the occlusion overlay: the walk now stops much sooner at the start, because the closed door hides the rooms behind it.

At the MAP01 start: the dark-red band across the top is the upper where the ceiling drops from 128 to 64 over the staircase (Lesson 21 showed black there). The stairs go *down* away from you, so their risers face the other way.

![The MAP01 start in 3D: a dark-red lintel across the top of the view over a corridor; coloured rooms beyond, smaller with distance](img/22-portals-start.png)

From the foot of that staircase, looking back up it (west): each step's riser is drawn in its own sector's colour, nearer ones bigger, and the black slivers between them are the treads.

![Looking up a staircase: a stack of horizontal coloured bands (green, light blue, green) shrinking towards a red room at the top, between blue side walls](img/22-portals-stairs-up.png)

A second staircase, climbing east from its foot: a big green riser in front, then blue, peach and red ones above it, with lintels framing the room at the top.

![A staircase climbing away: a large green riser at the bottom, a blue one above it, then smaller peach and red ones, framed by blue and green walls](img/22-portals-stairs-east.png)

Lesson 21, the same start view, for comparison (black where the lintel should be):

![Lesson 21's start view: the same rooms, with black above the corridor](img/21-perspective-start.png)

## Quiz (optional)

1. **Why is a closed door classified as *solid* even though its line is two-sided? What would change if it were treated as a pass seg instead?**
   <details><summary>Answer</summary>A shut door leaves no gap: its sector's ceiling is down at (or below) our floor, so nothing behind it can ever be seen. The picture itself would look the same as a pass seg (the door's upper fills the column), but the columns would stay open in <code>solidsegs</code>. The BSP walk would keep going into every room behind the door, drawing pieces that would all be clipped away. At the MAP01 start that's 38 extra subsectors. Solid lets the bbox check cull them.</details>

2. **A far wall's columns are computed from its own floor and ceiling. Why does it still need `ceilingclip`/`floorclip`? Describe what you'd see without them.**
   <details><summary>Answer</summary>The far wall's edges are its own sector's heights. They know nothing about the step or lintel between you and it. Without the window, the far wall would paint its full height, straight over the nearer riser and lintel (which were drawn first, front to back). Steps would vanish behind the rooms they lead to. The clip arrays carry "what nearer things have already covered" from one seg to the next, per column.</details>

3. **You stand at the top of a staircase looking down it. Why don't you see any risers? Which seg draws a riser, and from which side?**
   <details><summary>Answer</summary>A lower is drawn only when the <em>back</em> floor is higher than the front floor. Looking down the stairs, each step's back sector is lower, so no lower exists on the side facing you. The riser belongs to the seg on the lower step's side of the line, facing up the stairs, and back-face culling hides that seg from you. Turn round at the bottom and every riser is a lower on a seg facing you.</details>

4. **Why does vanilla keep the window as two arrays of shorts rather than, say, a list of open rectangles?**
   <details><summary>Answer</summary>The renderer draws vertical columns, so the question it asks is always "in column x, which rows are open?". Two arrays answer it with one read each, at a fixed cost: 320 × 2 bytes × 2 = 1280 bytes, tiny even for 1993. Every opening narrows the window by at most one interval per column (the open part is always one contiguous run, because uppers hang from the top and lowers stand on the bottom), so one top and one bottom per column is all you ever need. Rectangles would need searching and splitting.</details>

5. **A mapper forgets the lower texture on a step. What does the player see, and why does `markfloor` matter here?**
   <details><summary>Answer</summary>No lower is drawn. Because the floor height changes at the line, <code>markfloor</code> is true, so the window's bottom still moves up to the wall's bottom edge (our floor at that line), but no higher. The rows where the riser should be stay open, so walls of the rooms behind show through: the step looks see-through. In vanilla those rows often show smeared pixels from earlier frames instead, because nothing redraws them (the "hall of mirrors" effect).</details>

## Further reading
- linuxdoom-1.10: `r_bsp.c` (`R_AddLine`, `R_ClipPassWallSegment`), `r_segs.c` (`R_StoreWallRange`, `R_RenderSegLoop`), `r_plane.c` (`R_ClearPlanes`, `ceilingclip`, `floorclip`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the renderer chapter: "portals", upper and lower walls, and the clipping arrays.
- Doom Wiki: "Doom rendering engine", "Linedef" (two-sided flag), "Sidedef" (upper, lower and middle textures), "Hall of mirrors effect".
- *The Unofficial Doom Specs*, sidedefs: which texture slot is shown where.

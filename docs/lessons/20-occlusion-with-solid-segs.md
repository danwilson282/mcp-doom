# Lesson 20: Occlusion with solid segs

**Goal:** Never draw a column that a nearer solid wall has already covered.
**Branch:** lesson/20-occlusion-with-solid-segs · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d> and press **C** to turn on the clip-range overlay. The bands no longer overdraw: every column shows the *nearest* solid wall, and two-sided lines (windows between sectors) are see-through. The status-bar area shows a counter (subsectors and segs the BSP walk looked at, columns painted) and a strip of the columns still open. Press **-** to cut the walk short one subsector at a time and watch the screen empty from the back; **=** puts them back. `npm run test:e2e` checks the shell against core and saves `docs/lessons/img/20-*.png`.

## In plain English

Last lesson we drew every wall facing us, nearest first, so far walls painted over near ones. Now we keep a list of which screen columns are already "done" (covered by a solid wall). A new wall only paints the columns that aren't on the list yet, then adds them. Because we go nearest-first, the first wall to claim a column is the one you'd really see. Think of filling seats in a theatre from the front row back: once a seat's taken, later arrivals don't get it, and when every seat is taken you lock the doors. Locking the doors is the big win: once the screen is full, the engine stops looking at the rest of the map entirely.

## Key concepts

- **Occlusion:** a nearer thing hiding a farther one. Here: a solid wall hiding everything behind it in the columns it covers.
- **Clip range (`cliprange_t`):** an interval of screen columns `first..last` that solid walls have already covered.
- **`solidsegs`:** the sorted list of clip ranges, with a sentinel at each end (one ending at column −1, one starting at column 320) so the searches never run off the list.
- **Solid seg vs pass seg:** a one-sided wall blocks everything behind it, so it's drawn into the open gaps and its columns are *added* to the list (`R_ClipSolidWallSegment`). A two-sided line (a window or a step between sectors) is drawn into the open gaps but *doesn't* close them (`R_ClipPassWallSegment`), because you can see past it.
- **Early out:** when the list covers every column, every remaining bounding box is "already covered", so the BSP walk visits nothing else.

## The problem

Lesson 19 painted 6013 columns at the MAP01 start for a 320-column screen: about 19× overdraw. Once walls have textures and lighting (Lessons 24–25), every painted pixel costs a texture fetch and a colormap lookup, and a 486 couldn't afford to throw 95% of them away. Sorting walls by depth is expensive too. The BSP already hands us walls nearest first for free, so the cheapest possible occlusion is "first come, first served" per column. The list is tiny (a few dozen intervals at most), so checking it is cheaper than touching even one pixel.

## The idea

The clip list as one solid wall arrives (a case straight from `clipRanges.test.ts`). Four walls have already claimed columns; a new one covers 15..100:

```
column     -∞…-1   0…9   10…19   20…39   40…49   50…69   70…79   80…100   101…199   200…209   210…319   320…+∞
before     [sent]  open  [cov.]  open    [cov.]  open    [cov.]  open     open      [cov.]    open      [sent]
new wall                 ├────────────────────────────────────────────────┤ 15..100
draws                            ███████         ███████         ████████          only the open gaps:
                                 20..39          50..69          80..100           20–39, 50–69, 80–100
after      [sent]  open  [covered 10 ………………………………………………………… 100]   open      [cov.]    open      [sent]
```

Three ranges have become one (`10..100`): the list stays short however many walls are drawn, because touching ranges always merge.

How one seg is handled:

```mermaid
flowchart TD
  A["addLine (L19)<br/>columns x1..x2"] --> B{"backsector?"}
  B -- "none: one-sided" --> S["clipSolid(x1, x2)"]
  B -- "two-sided" --> P["clipPass(x1, x2)"]
  S --> S1["walk solidsegs,<br/>draw each open gap in x1..x2"]
  S1 --> S2["merge x1..x2 into the list<br/>(ranges it bridges are removed)"]
  P --> P1["walk solidsegs,<br/>note each open gap in x1..x2"]
  P1 --> P2["list unchanged:<br/>you can see past it"]
```

Why the walk stops once the screen is full:

```mermaid
sequenceDiagram
  participant W as renderBspNode
  participant C as checkBBox
  participant L as solidsegs
  W->>W: near child (always)
  W->>C: far child's box: any of it on screen?
  C->>C: angles → columns sx1..sx2
  C->>L: covers(sx1, sx2)?
  alt one solid range already covers them
    L-->>C: yes
    C-->>W: skip the whole far half
  else some column open
    L-->>C: no
    C-->>W: walk it
  end
  Note over W,L: once the list is one range (−∞..+∞) every box is covered:<br/>nothing else is visited
```

## Plan

- [x] 1. `ClipRanges`: `clear`, `clipSolid` (insert, extend left/right, bridge gaps, already covered), `isFull`
- [x] 2. `clipPass`: the same gaps, list unchanged; `covers(first, last)` for the bbox check
- [x] 3. The column half of `checkBBox`, and `renderBspNode` passing the clip list through
- [x] 4. `Renderer`: solid vs pass, stats (no overdraw, the walk stops when full), the walk limit
- [x] 5. Debug overlay in the status bar (counter + open-range strip), shell keys **C** **-** **=**, e2e hash and screenshots

## What we built

### `src/core/render/clipRanges.ts`: which columns are already hidden (test: `clipRanges.test.ts`)
The renderer's memory of "where on the screen a solid wall has already been drawn this frame", and the two ways a new wall consults it. This is vanilla's `solidsegs` array and the functions that work on it.

- **`ClipRanges`** holds a sorted list of non-touching `{ first, last }` ranges, with a **sentinel** at each end: `{ -0x7fffffff, -1 }` and `{ viewwidth, 0x7fffffff }`. Every search is guaranteed to stop on a range, so no loop ever checks for the end of the list.
- **`clear()`** is `R_ClearClipSegs`: just the two sentinels, at the start of every frame.
- **`clipSolid(first, last, draw)`** is `R_ClipSolidWallSegment`. It finds the first range that reaches the wall's left end, then:
  ```ts
  while (r[s]!.last < first - 1) s++;          // - 1: a range ending next to us touches us
  if (first < start.first) {
    if (last < start.first - 1) { draw(first, last); r.splice(s, 0, { first, last }); return; } // a new range
    draw(first, start.first - 1); start.first = first;                                         // grow left
  }
  if (last <= start.last) return;               // hidden: nothing to draw
  // walk right, drawing each gap, until a range runs past our end … then:
  r.splice(s + 1, next - s);                    // vanilla's `crunch`: the bridged ranges are inside `start` now
  ```
- **`clipPass(first, last, draw)`** is `R_ClipPassWallSegment`: the same walk, the same `draw` calls, no writes. A window can see the gaps, but you can see past it, so it mustn't close them.
- **`covers(first, last)`** is the last step of `R_CheckBBox`: is the whole run inside *one* range? One is enough to check, because ranges never touch (they'd have merged).
- **`isFull()`** is `length === 1`: once columns 0..319 are covered, the two sentinels have merged into one range from −∞ to +∞.
- **`covered()`** lists the ranges clipped to the screen, for the tests and the overlay.

The tests (17) cover every way a wall can meet the list (on its own, hidden, sticking out left, right or both, touching, bridging several ranges, ending inside a later range, filling the screen) and then check **exhaustively** against a model with one boolean per column: every combination of three walls on a 6-column screen (9,261 cases) for `clipSolid`, and every window over every pair of walls for `clipPass`.

### `src/core/render/bsp.ts`: the walk skips what's hidden (test: `bsp.traversal.test.ts`)
Lesson 17's `checkBBox` only asked "is this box in my field of view?". It now takes an optional `occlusion` (`{ tables, solidsegs }`) and finishes vanilla's `R_CheckBBox`: the box's clipped corner angles become column edges, and the box is skipped if solid walls already hide those columns:

```ts
const sx1 = viewangletox[((angle1 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
const sx2 = viewangletox[((angle2 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
if (sx1 === sx2) return false;                    // thinner than a column
return !occlusion.solidsegs.covers(sx1, sx2 - 1);
```

`renderBspNode` passes `occlusion` through to it. Without it (the automap's visit-order view) nothing changes. The new tests: a box ahead is hidden when its exact columns are covered, visible with one column open at either end, a box thinner than a column is skipped, and with a full list the walk visits only your own subsector.

### `src/core/render/Renderer.ts`: solid or pass (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
Each frame starts with `this.solidsegs.clear()`. Each seg that `addLine` accepts goes one of two ways, as in vanilla's `R_AddLine`:

```ts
if (seg.backsector) this.solidsegs.clipPass(span.x1, span.x2, () => (open = true));   // a window: paints nothing yet
else this.solidsegs.clipSolid(span.x1, span.x2, (x1, x2) => fb.fillRect(x1, 0, x2 - x1 + 1, viewheight, color));
```

- **Two-sided segs paint nothing for now.** In vanilla a pass seg draws its upper and lower wall pieces (the step and the lintel) into the open gaps. Those need heights, so they come in Lesson 22. Until then a window is fully see-through.
- **`FrameStats`** gains `passes` (windows with something open behind them) and `full`. `walls` now counts solid segs that drew at least one column, and `columns` can't exceed 320.
- **`FrameOptions.maxSubsectors`** cuts the walk short, to watch the screen fill front to back (our debug option, not vanilla's).

Tests: in the two-room map the same five bands as Lesson 19, but now 320 columns painted instead of 533; with a solid wall between the rooms (`WALLED_MAP`), the screen fills from the west room and the east room is never visited (1 subsector); stopped after 1 subsector, exactly the west room's two walls are drawn and the clip list says `0..53, 267..319`. On freedoom2.wad: MAP01's start fills the screen after **94 of 698 subsectors** (Lesson 19: 518), and every map at 8 facings from its start paints exactly 320 columns and fills the screen.

### `src/core/render/debugText.ts`: a 3×5 debug font (test: `debugText.test.ts`)
A tiny font so the counters can be drawn *into the framebuffer*, where they're part of the hash and the screenshot. Each glyph is 15 on/off bits, row by row (`'4': '101101111001001'`). It's not the game's font: that's the STCFN patches in the WAD (Lesson 49).

### `src/core/render/debugViews.ts#drawClipOverlay` (test: `debugViews.test.ts`)
Our occlusion debug view in the status-bar rows: line 1 is how much of the map the walk looked at (`WALK 94/698 SUBSECTORS  366/2233 SEGS`), line 2 what it drew (`SOLID 34  WINDOWS 96  COLUMNS 320  SCREEN FULL`, or `STOPPED AT n`), and below them a strip with one pixel column per screen column: **green** = still open, **black** = covered by a solid wall.

### Shell (tests: `e2e/occlusion.spec.ts`, `e2e/walls.spec.ts`)
- `main.ts`: in the 3D view, **C** toggles the overlay; **-** stops the walk one subsector sooner (and turns the overlay on); **=** one later, back to the whole walk once the screen fills. The last frame's stats are kept for the hook.
- `debugHook.ts`: `setClipOverlay(on)`, `setWalkLimit(n | null)`, `frameStats()`.
- `e2e/occlusion.spec.ts` opens MAP01 paused in the 3D view with the overlay on, checks the shell's stats and hash against the same frame rendered in Node, with the full walk and stopped at 20 subsectors, and saves the screenshots.
- `e2e/walls.spec.ts` (Lesson 19) still checks shell = core, but no longer re-saves `19-walls-*.png`. Those images show the overdraw that Lesson 19 was about.

## Gotchas & vanilla quirks

- **The overdraw we removed came mostly from *windows*, not walls behind walls.** In Lesson 19 every two-sided line was painted as a full-height band, and then the rooms seen through it painted over it again. At the MAP01 start 96 windows are in view, against 34 solid walls drawn. A solid wall hides what's behind it; a window must not.
- **VANILLA QUIRK: `MAXSEGS` is 32 and nothing checks it.** Vanilla's `solidsegs` is a fixed array of 32 ranges, and a view with enough separate gaps (lots of thin pillars, say) writes past its end, corrupting whatever follows in memory. Later source ports raised or removed the limit. Ours is a JS array, so there's no limit. It doesn't change which pixels are drawn, so demo sync is unaffected.
- **Merging is what keeps the list short.** The `first - 1` / `last + 1` comparisons treat two ranges with no column between them as one. Without them, a row of walls that meet edge to edge (every room's corner) would leave a zero-width "gap" between each pair. The list would grow, `isFull` would never be true, and `covers` would fail on runs that are really covered.
- **Full means the walk stops, without a special test.** There's no "if full, stop" in vanilla. Once the list is one range, every bounding-box check answers "hidden", so every far half is skipped as the walk unwinds. The tests check this: with a full list the walk visits only your own subsector, and in the walled two-room map it never reaches the room behind the wall.
- **A closed door is solid.** In vanilla, a two-sided line whose opening has no height (a shut door: the back sector's ceiling at or below the front floor) is clipped as **solid**, so a closed door hides the room behind it. That needs sector heights, so it arrives with Lesson 22. Until then every two-sided line is a window, so a shut door shows the room behind it.
- **The bbox check can skip boxes thinner than a column.** If both corners land on the same column edge (`sx1 === sx2`), nothing inside the box can cover a whole column, so vanilla skips it. Nothing visible is lost, because the walls inside would be rejected by `addLine` for the same reason.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/clipRanges.ts#ClipRanges` | `solidsegs`, `newend`, `cliprange_t` (r_bsp.c) |
| `ClipRanges#clear` | `R_ClearClipSegs` (r_bsp.c) |
| `ClipRanges#clipSolid` | `R_ClipSolidWallSegment` (r_bsp.c) |
| `ClipRanges#clipPass` | `R_ClipPassWallSegment` (r_bsp.c) |
| `ClipRanges#covers` | the end of `R_CheckBBox` (r_bsp.c) |
| `src/core/render/bsp.ts#checkBBox` with `occlusion` | `R_CheckBBox` (r_bsp.c), now complete |
| `src/core/render/Renderer.ts` (solid vs pass) | `R_AddLine`'s `clipsolid` / `clippass` labels (r_bsp.c), minus the closed-door test (Lesson 22) |
| `Renderer#solidsegs` | the global `solidsegs[MAXSEGS]` (r_bsp.c) |
| `src/core/render/debugText.ts`, `debugViews.ts#drawClipOverlay` | none: our debug view |

## Try it

```bash
npm run dev            # open http://localhost:5173/?view=3d, then press C
npm test -- src/core/render/clipRanges src/core/render/Renderer src/core/render/bsp.traversal
npx playwright test e2e/occlusion.spec.ts
```

- In the 3D view press **C**: the counter and the open-column strip appear in the status-bar rows.
- Press **-** a few times. Each press stops the walk one subsector sooner: the farthest walls disappear first, their columns turn black, and the strip turns green there. Keep going and the screen empties from the back towards you. **=** brings them back; once the screen is full again, the limit goes away.
- Walk and turn with the overlay on and watch `WALK n/698`: in tight rooms the walk stops after a few dozen subsectors, and looking down a long open view it climbs.
- Compare with Lesson 19's pictures below: the bands that were the *far* sides of rooms seen through windows are gone, replaced by what's actually nearest.

At the MAP01 start: every column painted once, and the walk stopped after 94 of 698 subsectors.

![The 3D view at the MAP01 start with the occlusion overlay: wide flat-colour bands, and the counter reading WALK 94/698 SUBSECTORS 366/2233 SEGS, SOLID 34 WINDOWS 96 COLUMNS 320 SCREEN FULL, above an all-black strip](img/20-occlusion-start.png)

The same view with the walk stopped after 20 subsectors: only the nearest walls on the right are drawn, and the green part of the strip is the columns still open.

![The walk stopped at 20 subsectors: the left 56% of the view is black, the right shows the nearest four walls; the counter says STOPPED AT 20 and the strip is green over the black part](img/20-occlusion-walk-20.png)

Lesson 19, for comparison (no occlusion, 6013 columns painted):

![Lesson 19's 3D view: about 50 narrow overdrawn bands](img/19-walls-start.png)

## Quiz (optional)

1. **Why does "first come, first served" per column give the right picture? What would go wrong if the BSP walk handed us walls in some other order?**
   <details><summary>Answer</summary>The walk visits subsectors nearest first (Lesson 17), so in each column the first solid wall to arrive is the nearest one, and that's the one you'd see. Everything behind it in that column is hidden, so refusing to draw there is correct. If walls arrived in any other order, a farther wall might claim a column first, and the nearer wall that should hide it would be refused. Occlusion by a clip list only works because the BSP already sorted the walls for free.</details>

2. **A two-sided line is clipped with `clipPass`, which doesn't add its columns to the list. What would you see if it used `clipSolid` instead?**
   <details><summary>Answer</summary>Every window, doorway and step edge would act as a solid wall: its columns would be claimed, and nothing behind it (the next room, the rest of a staircase) would ever be drawn. Since these segs paint nothing yet, you'd see black holes wherever you should be looking into another sector, and the walk would stop much sooner. Vanilla does use the solid path for one kind of two-sided line: a closed door, whose opening has no height, so it really does hide everything behind it (Lesson 22).</details>

3. **Why does `clipSolid` merge ranges that merely touch (the `first - 1` and `last + 1` comparisons)? What would break without it?**
   <details><summary>Answer</summary>Two ranges like 10..19 and 20..29 cover a continuous run, but as two entries they'd look like they had a gap between them. The list would grow with every pair of walls that meet at a corner. <code>isFull</code> (one range left) could never become true, and <code>covers</code>, which looks for one range holding the whole run, would say "not covered" for runs that are, so the walk wouldn't stop early. In vanilla, the extra entries would also eat into the fixed 32-entry array sooner.</details>

4. **Vanilla has no "if the screen is full, stop" check. So how does the walk stop?**
   <details><summary>Answer</summary>Through the bounding-box check. Before walking a node's far child, <code>R_CheckBBox</code> turns the child's box into columns and asks whether solid walls already cover them. Once the list is one range from −∞ to +∞, every box is covered, so every far child is skipped as the recursion unwinds, and the near children have all been walked already. The early stop falls out of the per-box check with no special case.</details>

5. **At the MAP01 start the walk looks at 94 subsectors. Looking down a long, open courtyard it might look at hundreds. Why does the cost of a frame depend on *where you look* and not on the map's size, and what does that mean for map designers?**
   <details><summary>Answer</summary>The walk stops when solid walls fill the screen, so its cost is roughly "how much of the map is visible from here", not "how big the map is". A huge map made of closed rooms renders as cheaply as a small one; a wide-open view with many windows and steps (two-sided lines, which don't close columns) keeps the walk going much further. 1990s map designers learned to break up long sightlines with walls and turns for exactly this reason.</details>

## Further reading
- linuxdoom-1.10: `r_bsp.c` (`solidsegs`, `R_ClearClipSegs`, `R_ClipSolidWallSegment`, `R_ClipPassWallSegment`, `R_CheckBBox`, `R_AddLine`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the renderer chapter ("solidsegs", "clipping walls").
- Doom Wiki: "Doom rendering engine".

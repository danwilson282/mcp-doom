# Lesson 19: Segs to screen columns: first walls

**Goal:** Draw the screen-space column span of every visible seg as flat colour, front to back.
**Branch:** lesson/19-segs-to-screen-columns-first-walls · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d> (or press **V** until the status line says `view 3d`). The 3D view area (the top 168 rows) is filled with full-height coloured vertical bands, one per solid wall piece (seg) the BSP walk reaches, each in its own flat colour. Turn with ← → and the bands slide across the screen the other way. There is no occlusion yet, so walls behind walls paint over the nearer ones (overdraw): the picture is "right" about *where* each wall is horizontally and wrong about *which* wall you should see. `npm run test:e2e` checks the browser's frame against core before and after turning and saves `docs/lessons/img/19-walls-*.png`.

## In plain English

A map's walls are line segments on a floor plan. To draw one, the engine first has to answer: "from where I'm standing, which columns of the screen does this wall cover?" That's three small questions: is the wall facing me at all (you never see the back of a wall), is any of it in front of me and inside my field of view, and if so, between which two columns does it sit? Lesson 18 built the angle-to-column table; this lesson points it at both ends of every wall. It's like holding your arms out to frame a building between your hands: you're not judging its height yet, just its left and right edges. We paint each wall's columns in a flat colour, full height, so you can watch the edges slide as you turn.

## Key concepts

- **Seg:** a piece of one side of a wall that lies in one subsector (Lesson 09). It's what the renderer actually draws, one at a time.
- **Back-face culling:** a wall is only visible from its front (right-hand) side. Seen from the front, its start (`v1`) is to the left of its end (`v2`). If the angle from `v1` to `v2` sweeps 180° or more, you're behind it, so skip it, with no other maths.
- **Clipping to the field of view:** if one end of a wall is off the edge of the screen, move that end in to the edge (`clipangle`), as long as some of the wall is still on screen.
- **Column span `x1..x2`:** after clipping, both angles go through `viewangletox`; the wall covers columns `x1` up to `x2 − 1`. If they're the same edge, the wall is thinner than a column and is skipped.
- **Overdraw:** drawing the same pixel more than once. Without occlusion (Lesson 20), a far wall overwrites the near wall in front of it.

## The problem

The renderer has to decide, for hundreds of wall pieces per frame, which ones are on screen and where, on a CPU where a divide or a trig call costs dozens of cycles. Anything it can throw away early (walls facing away, walls behind you, walls off to the side) saves all the work that follows: heights, textures, lighting. `R_AddLine` does it with two `R_PointToAngle` calls (table lookups), a few unsigned compares and two `viewangletox` reads: no divides, no multiplies, no floating point.

## The idea

One seg through `addLine`:

```mermaid
flowchart TD
  A["seg v1 → v2"] --> B["angle1 = angle to v1<br/>angle2 = angle to v2<br/>(pointToAngle2, world angles)"]
  B --> C{"span = angle1 − angle2<br/>≥ 180°?"}
  C -- yes --> X1["reject: back side<br/>(or edge-on)"]
  C -- no --> D["make both relative to the facing:<br/>angle −= viewangle"]
  D --> E{"angle1 off the left edge?<br/>(beyond +clipangle)"}
  E -- "yes, and all of it" --> X2["reject: off the left"]
  E -- "yes, partly" --> E2["angle1 = clipangle"]
  E -- no --> F
  E2 --> F{"angle2 off the right edge?<br/>(beyond −clipangle)"}
  F -- "yes, and all of it" --> X3["reject: off the right"]
  F -- "yes, partly" --> F2["angle2 = −clipangle"]
  F -- no --> G
  F2 --> G["x1 = viewangletox[angle1]<br/>x2 = viewangletox[angle2]"]
  G --> H{"x1 == x2?"}
  H -- yes --> X4["reject: thinner than a column"]
  H -- no --> I["columns x1 .. x2 − 1"]
```

Seen from above: a wall faces you when its start is on your left and its end on your right.

```
          v1 ●━━━━━━━━━━━━━● v2         front: you're on its right as it runs v1 → v2
              ╲  angle1   ╱              angle1 > angle2 → span = angle1 − angle2 < 180° ✓
               ╲         ╱
                ╲       ╱                walk round to the other side and v1 is on your
                 ╲     ╱                 right: angle1 < angle2, the subtraction wraps,
                  ╲   ╱                  span ≥ 180° → back face, rejected
                   ● you
```

How a frame is put together:

```mermaid
sequenceDiagram
  participant S as shell (each tic)
  participant R as Renderer.renderFrame
  participant B as renderBspNode (L17)
  participant A as addLine
  participant F as framebuffer
  S->>R: level, view (setupFrame), fb
  R->>F: clear the view window
  R->>B: walk front to back from the viewer
  loop each subsector reached (R_Subsector)
    B->>R: visit(subsector)
    loop each seg in it
      R->>A: addLine(seg)
      A-->>R: {x1, x2} or null
      R->>F: one-sided: fill columns x1..x2 full height
    end
  end
  R-->>S: stats (segs looked at, walls drawn, columns painted)
```

## Plan

- [x] 1. `addLine` for a wall straight ahead: angles → columns `x1..x2` (inclusive), matching `pointToX` at both ends
- [x] 2. Rejections: back faces, walls behind you, walls entirely off either side, walls thinner than a column
- [x] 3. Clipping: a wall partly off screen is cut at the screen edge; one wider than the view covers every column; turning moves the span
- [x] 4. `Renderer.renderFrame(level, view, fb)`: the BSP walk + `R_Subsector` + flat full-height bands, on the synthetic two-room map
- [x] 5. The `3d` view in the shell (V cycle, `?view=3d`), e2e hash vs core, screenshots

## What we built

### `src/core/render/segs.ts`: which columns a wall covers (test: `segs.test.ts`)
The question "between which two columns of the screen is this wall?", answered as cheaply as possible, with every wall that can't be seen thrown away on the way.

**`addLine(tables, view, seg)`** is our `R_AddLine`, up to the point where vanilla hands the columns to the clipper. It returns a `ColumnSpan` `{ x1, x2 }` (both columns included) or `null`:

```ts
let angle1 = pointToAngle2(view.viewx, view.viewy, seg.v1.x, seg.v1.y);
let angle2 = pointToAngle2(view.viewx, view.viewy, seg.v2.x, seg.v2.y);
const span = (angle1 - angle2) >>> 0;
if (span >= ANG180) return null;                    // back face (or edge-on)

angle1 = (angle1 - view.viewangle) >>> 0;           // relative to the facing
angle2 = (angle2 - view.viewangle) >>> 0;

let tspan = (angle1 + tables.clipangle) >>> 0;      // v1 off the left?
if (tspan > 2 * tables.clipangle) {
  tspan = (tspan - 2 * tables.clipangle) >>> 0;
  if (tspan >= span) return null;                   // all of it is
  angle1 = tables.clipangle;                        // clip to the edge
}
// … the same for v2 and the right edge …
const x1 = tables.viewangletox[((angle1 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
const x2 = tables.viewangletox[((angle2 + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
if (x1 === x2) return null;                         // thinner than a column
return { x1, x2: x2 - 1 };                          // edges → last column
```

- **Back-face culling** is one subtraction and one compare: from the front, v1 is on your left, so `angle1 − angle2` is the wall's apparent width (under 180°); from behind, it wraps to 180° or more.
- **`tspan`** is how far past the edge an end is. If that's at least the wall's whole width, no part of it can reach back on screen.
- **Clipping** moves an off-screen end to exactly `±clipangle`, which also keeps both table indices in range.

The tests (`segs.test.ts`, 14) use a viewer at the origin facing east: a wall 100 ahead covers columns 81..239, agreeing with `pointToX` at both ends; the same wall reversed, an edge-on wall, a wall behind, walls entirely off the left or right and a 1-unit wall 2000 away are all rejected; walls off one or both edges are clipped to 0 and 319, including ones whose ends are behind you (past 90°); turning left 11.25° slides both ends right.

### `src/core/render/Renderer.ts`: the frame (test: `Renderer.test.ts`)
The renderer's front door: "draw the level as seen from here". For now that means flat bands; each later lesson replaces a piece of what happens inside.

- **`Renderer`** holds the projection tables (they live as long as the screen size). Vanilla keeps everything in globals; an instance means two views can render side by side (handy for tests, and for the MCP phase).
- **`renderFrame(level, view, fb)`** is our `R_RenderPlayerView`: clear the view window (vanilla doesn't, because floors and ceilings cover every pixel, but we don't have them yet), then walk the BSP tree front to back with Lesson 17's `renderBspNode`. The visit callback is our `R_Subsector`: every seg of the subsector through `addLine`, and every surviving span becomes a full-height band:
  ```ts
  const span = addLine(this.tables, view, level.segs[i]!);
  if (!span) continue;
  fb.fillRect(span.x1, 0, span.x2 - span.x1 + 1, viewheight, WALL_COLORS[i % WALL_COLORS.length]!);
  ```
- **`WALL_COLORS`**: eight flat palette-0 colours, chosen by **seg** number (not line number), so a line the node builder split into several segs shows as several bands.
- **`FrameStats`** (`subsectors`, `segs`, `walls`, `columns`) counts the work. `columns` counts a column again every time it's repainted, so `columns − 320` is the overdraw.
- It draws two-sided segs (windows between sectors) as bands too, just like one-sided walls. Lesson 20 splits them into "solid" and "pass" (`R_ClipSolidWallSegment` / `R_ClipPassWallSegment`), and Lesson 22 gives them their upper and lower parts.

The tests (`Renderer.test.ts`, 5) render the two-room map from the west room facing east: five bands at columns 0–53, 54–114, 115–205, 206–266 and 267–319, from the walls worked out by hand; 2 subsectors, 8 segs looked at, 6 drawn (the west wall behind us and the back of the middle line are rejected); 533 columns painted, 213 of them overdraw (the middle line's west face, then the east room behind it); the status-bar rows untouched; and facing the other way the walk skips the east room entirely.

### Shell: the `3d` view (tests: `e2e/walls.spec.ts`, `e2e/palette.spec.ts`)
- `debugHook.ts`: `3d` joins `VIEWS`, so **V** cycles to it and `?view=3d` opens on it.
- `main.ts`: one `Renderer` built from the shell's `viewTables`; the `3d` view fills the screen with the status-bar grey, then `renderer.renderFrame(level, viewFrom(level, player), fb)` draws the window above it, every tic.
- `e2e/walls.spec.ts` opens the shell paused on MAP01, compares its frame hash with the same game run in Node, at the start and after holding ← for 14 tics (and checks the two differ), and saves the screenshots. Lesson 12's V-cycle test now expects the sixth view.

At the MAP01 start the walk reaches 518 of 698 subsectors, looks at 1716 of 2233 segs, draws 732, and paints **6013 columns**: almost 19 times the screen.

## Gotchas & vanilla quirks

- **The `viewangletox` table clamps, so most clipping looks unnecessary.** Anything between 45° and 90° off centre already maps to column 0 or 320 (Lesson 18's sentinels), so my first clipping tests passed with no clipping code. Clipping only changes the answer when an end is more than 90° away (behind you, to the side), where `angle + ANG90` runs off the end of the table: `undefined` in JS, garbage memory in C.
- **Edges, not columns.** `viewangletox` gives column *edges* 0..320. A wall's last column is `x2 − 1`, which is why vanilla calls `R_ClipSolidWallSegment(x1, x2 - 1)`. A wall whose ends share an edge covers no column and is dropped.
- **"Behind you" isn't its own test.** There's no "is this behind me?" check. A wall behind you either faces away (back-face culled), or it faces you, and then both its ends are past the same edge of the view by more than the wall's width (`tspan ≥ span`). A straight wall that faces you always looks less than 180° wide, so it can't reach round from behind to the front without crossing an edge, where it gets clipped instead.
- **The span uses *world* angles, the clipping uses *relative* ones.** Back-face culling doesn't care which way you're facing, so vanilla does it before subtracting `viewangle`, and saves `rw_angle1` (the unclipped world angle to v1) for the wall-height maths. We'll add that in Lesson 21, when something reads it.
- **Two-sided lines are drawn as bands for now.** In vanilla, `R_AddLine` sends them to `R_ClipPassWallSegment`, which draws only their upper and lower parts and lets you see through the middle. Drawing them full height makes the overdraw worse but keeps this lesson to one idea.
- **Front-to-back plus overdraw is the worst case for looks.** Each column ends up showing whichever wall was drawn *last*, which is usually the *farthest*. The picture is right about where every wall is horizontally, and wrong about which one you'd see. That's the problem Lesson 20 solves.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/segs.ts#addLine` | `R_AddLine` (r_bsp.c), up to the solid/pass decision |
| `src/core/render/segs.ts#ColumnSpan` | the `x1`, `x2 - 1` passed to `R_ClipSolidWallSegment` / `R_ClipPassWallSegment` (r_bsp.c) |
| `src/core/render/Renderer.ts#renderFrame` | `R_RenderPlayerView` (r_main.c) |
| `src/core/render/Renderer.ts` (the visit callback) | `R_Subsector` (r_bsp.c), the seg loop |
| `src/core/render/Renderer.ts` (`fillRect` per span) | stand-in for `R_StoreWallRange` (r_segs.c), Lessons 21–25 |
| `src/core/render/Renderer.ts#FrameStats` | none: our counters |

## Try it

```bash
npm run dev            # open http://localhost:5173/?view=3d
npm test -- src/core/render/segs src/core/render/Renderer
npx playwright test e2e/walls.spec.ts
```

- Press **V** until the status line says `view 3d`. Each coloured band is one seg the BSP walk reached that faces you and is in view.
- Turn with ← →: the bands slide the other way, and new ones come in from the edge. Walk forward and the bands of the walls nearest you widen.
- Press **V** round to `projection` (Lesson 18) at the same spot: the yellow room-corner markers sit on boundaries between bands.
- The picture is noisy because there's no occlusion yet: every column shows whichever wall was drawn last, which is usually the farthest.

At the MAP01 start, facing east:

![The 3D view at the MAP01 start: about 50 flat-coloured full-height bands of varying width](img/19-walls-start.png)

After turning left for 14 tics: the bands from the left half have slid right by about a third of the screen.

![The 3D view after turning left: the same sequence of bands shifted right, with wide new bands on the left](img/19-walls-turned.png)

## Quiz (optional)

1. **Back-face culling here is one subtraction and one compare. Why does `angle1 − angle2 ≥ 180°` mean "you're looking at the back"?**
   <details><summary>Answer</summary>A seg's front is on its right as you walk from v1 to v2. Standing in front of it, v1 is to your left and v2 to your right, so angle1 (counter-clockwise is positive) is bigger than angle2, and the difference is how wide the wall looks: less than 180°, since a straight wall can never fill more than half your surroundings. From behind, the order flips, so the subtraction goes negative, which wraps as an unsigned 32-bit number to 180° or more. Roughly half the walls in view range are rejected here, before any of the more expensive work.</details>

2. **What if we removed the two clipping lines (`angle1 = clipangle`, `angle2 = -clipangle`)? Which walls would go wrong, and which would still work?**
   <details><summary>Answer</summary>Walls with an end between 45° and 90° off centre would still work: <code>viewangletox</code> clamps those angles to column 0 or 320. Walls with an end more than 90° away (behind you, typically a corridor wall running past your shoulder) would compute an index off the end of the 4096-entry table. In JS that gives <code>undefined</code>/<code>NaN</code>; in C it reads whatever memory follows the table, giving garbage columns.</details>

3. **`addLine` never asks "is this wall behind me?". How are walls behind you rejected?**
   <details><summary>Answer</summary>By the checks it already has. A wall behind you that faces away is back-face culled. One that faces you looks less than 180° wide, so if it's entirely behind you, both ends are past the same edge of the view by more than its width, and the "how far past the edge" test (<code>tspan ≥ span</code>) rejects it as wholly off that edge. If some of it reaches round into view, it's clipped instead. No extra test needed.</details>

4. **At the MAP01 start, 732 segs paint 6013 columns on a 320-column screen. Why is that a problem beyond wasted time, and why does drawing front to back make it look *worse* than drawing back to front would?**
   <details><summary>Answer</summary>The time: once heights and textures arrive, each painted column costs a texture lookup per pixel, so 19× overdraw is 19× the work. The look: we draw nearest first, so each column ends up showing the <em>last</em> wall drawn, usually the farthest. Back to front (the painter's algorithm) would at least look right, because near walls would be painted last and win. Front to back only pays off once we stop drawing columns that are already covered, which is the whole point of Lesson 20: the first (nearest) solid wall in each column wins, and nothing behind it is ever drawn.</details>

5. **Why colour by seg number rather than by line number?**
   <details><summary>Answer</summary>Segs are what the renderer actually draws. When the node builder cuts a line with a partition, its pieces end up in different subsectors and are reached at different times in the walk, as separate segs. Colouring by seg shows those cuts as separate bands, which makes the BSP's effect on drawing visible. (It's also free: the seg index is the loop counter.)</details>

## Further reading
- linuxdoom-1.10: `r_bsp.c` (`R_AddLine`, `R_Subsector`, `R_RenderBSPNode`), `r_main.c` (`R_RenderPlayerView`, `R_PointToAngle`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the renderer chapter ("walls", "R_AddLine").
- Doom Wiki: "Seg", "Node", "Doom rendering engine".

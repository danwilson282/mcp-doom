# Lesson 17: Front-to-back traversal & bbox culling

**Goal:** Visit subsectors in front-to-back order from the viewpoint, skipping nodes entirely outside the view.
**Branch:** lesson/17-front-to-back-traversal-bbox-culling · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173>, press **O**: the automap paints every subsector by the order the BSP walk visits it from where the player stands, yellow (first, nearest) through orange to dark red (last), and paints the subsectors the walk skips grey. Two white lines show the edges of the 90° view. Turn on the spot and the colours and the grey area swing round with you. `npm run test:e2e` checks the browser's visit order and frame against core at two facings from one spot and saves `docs/lessons/img/17-order-*.png`.

## In plain English

To draw a 3D view, the engine has to decide which bits of the map to draw and in what order. Lesson 16's tree can answer that too. At every split, whichever half the viewer is standing in is nearer than the other half, so if you always walk into the near half first, you meet the pieces of the map in order from nearest to farthest, like peeling an onion from the inside out. That order matters because a near wall hides whatever is behind it: draw near things first, remember which parts of the screen are already covered, and you never waste time on hidden pixels. And since every split also stores a box around each half, the walk can glance at the far half's box and skip the whole half if it's behind you or off to the side. This lesson writes that walk and that glance, and makes both visible on the automap.

## Key concepts

- **Front-to-back order:** visiting the nearest parts of the map first. The opposite of the **painter's algorithm** (draw far things first and paint near ones over them), which wastes time drawing pixels that end up covered.
- **Near child first:** at each node, the child on the viewer's side of the partition can never be hidden by the other child, so visit it first, then the far child. The recursion gives a correct front-to-back order of the whole map, with no sorting.
- **Bounding box (`bbox`):** each node stores a box around everything under each child. If the far child's box is entirely outside the view, nothing in it can be seen, so the whole half is skipped (**culled**) with one test.
- **`R_CheckBBox`:** picks the two box corners that bound the box as seen from the viewer (a 3×3 lookup table, `checkcoord`), turns them into angles, and checks whether that angle range overlaps the field of view.
- **`clipangle`:** half the field of view (just over 45°). An angle farther than this from the facing direction is off screen.

## The problem

A 1993 PC couldn't afford to draw anything it didn't have to: a 486 at 33 MHz has roughly 470,000 clock cycles per frame at 70 frames a second, and vanilla aims for 35. Two kinds of waste had to go:

1. **Drawing hidden pixels.** The painter's algorithm draws every wall, far ones first, and lets near ones overwrite them. In a room full of pillars most pixels are drawn several times. Going front to back and tracking which screen columns are already covered (Lesson 20) means each wall pixel is drawn once, and the walk can stop early when the screen is full.
2. **Even looking at hidden geometry.** A map has hundreds or thousands of subsectors and most are behind you or off to the side. Testing each one is too slow. The BSP's bounding boxes let one cheap test throw away half of what's left, at every level of the tree.

Both come free with the BSP tree, built offline by the node builder: no sorting at run time.

## The idea

The walk, at each node: near side first (never tested), far side only if its box can be seen.

```mermaid
flowchart TD
  A["renderBspNode(child)"] --> B{"leaf?<br/>(NF_SUBSECTOR)"}
  B -->|yes| V(["visit(subsector)<br/>R_Subsector"])
  B -->|no| C["side = pointOnSide(viewer, node)"]
  C --> D["renderBspNode(children[side])<br/>the near half: always"]
  D --> E{"checkBBox(bbox[side ^ 1])<br/>far half's box in view?"}
  E -->|yes| F["renderBspNode(children[side ^ 1])"]
  E -->|no| G(["skip the whole far half<br/>(culled)"])
```

Which corners of the box matter? The viewer is in one of nine regions around it. From each region, the box's silhouette is bounded by two particular corners (`checkcoord`); inside the box (region 5) it's always visible.

```
        boxx 0     boxx 1     boxx 2
       ┌─────────┬──────────┬─────────┐
boxy 0 │ 0       │ 1        │ 2       │   viewer above the box
       ├─────────╆━━━━━━━━━━╅─────────┤
boxy 1 │ 4       ┃ 5 inside ┃ 6       │
       ├─────────╄━━━━━━━━━━╃─────────┤
boxy 2 │ 8       │ 9        │ 10      │   viewer below the box
       └─────────┴──────────┴─────────┘
         left of   between    right of
```

Seen from region 0 (above-left), the box's edges in view run from the top-right corner to the bottom-left corner. Those two corners become two angles, and the box is visible if the angle range between them overlaps the view cone (facing ± `clipangle`):

```
           angle1 (left edge of the box as seen)
              ╲
               ╲   ┌──────┐
        view    ╲  │ box  │
        cone     ╲ │      │
   ╲      │      ╱ └──────┘
    ╲     │     ╱ angle2 (right edge)
     ╲    │    ╱
      ╲   │   ╱      visible if [angle2, angle1]
       ╲  │  ╱       overlaps [−clipangle, +clipangle]
        ╲ │ ╱
          ● viewer, facing up
```

## Plan

- [x] 1. `checkBBox`: the viewer inside the box, and boxes straight ahead, behind and off to each side
- [x] 2. `checkBBox`: the "sitting on a line" span ≥ 180° case and boxes straddling the edge of the view
- [x] 3. `renderBspNode`: front-to-back order and culling on the two-room and four-quadrant maps, and the no-nodes map
- [x] 4. Real data: on every freedoom2 map the first visit is the viewer's own subsector and no subsector is visited twice; a stable visit-order hash on MAP01
- [x] 5. The automap visit-order heatmap (O): view cone lines; debug hook `visitOrder()`; e2e + screenshots at two facings

## What we built

### `src/core/render/bsp.ts`: the walk and the box test (tests: `bsp.traversal.test.ts`, `bsp.traversal.freedoom.test.ts`)
Two functions the renderer will stand on from Lesson 19 on: one decides the order in which to look at the map, the other decides what not to look at.

- **`Viewer`**: `{ x, y, angle }`, vanilla's `viewx`, `viewy` and `viewangle`. The `Player` already has this shape, so the shell passes the player straight in. Lesson 18 grows it into the full view setup.
- **`CLIPANGLE`** (`clipangle`): half the field of view, `0x20080000`. That's 45.04°, not 45°: vanilla sets it to `xtoviewangle[0]`, the angle of the leftmost screen column, and the 320-wide projection rounds that one fine angle outward. I worked it out by running `R_InitTextureMapping`'s maths in a scratch script. Lesson 18 builds those tables and derives it properly.
- **`CHECKCOORD`** (`checkcoord`): for each of the 9 places the viewer can be around a box, which two corners form its outline as seen from there. A lookup table instead of geometry, so the test costs no thinking at run time.
- **`checkBBox(viewer, box)`** (the angle half of `R_CheckBBox`):
  ```ts
  const boxpos = (boxy << 2) + boxx;            // which of the 9 regions
  if (boxpos === 5) return true;                // inside: always visible
  let angle1 = (pointToAngle2(viewer.x, viewer.y, box[cx1]!, box[cy1]!) - viewer.angle) >>> 0;
  ...
  const span = (angle1 - angle2) >>> 0;         // how wide the box looks
  if (span >= ANG180) return true;              // on its edge
  let tspan = (angle1 + clipangle) >>> 0;
  if (tspan > 2 * clipangle) {                  // left corner off the left of the view…
    tspan = (tspan - 2 * clipangle) >>> 0;
    if (tspan >= span) return false;            // …and the right corner too: all off screen
  ```
  Angles are made **relative to the facing** first, so "in view" means "between −clipangle and +clipangle". Adding `clipangle` shifts that to "between 0 and 2·clipangle", which one *unsigned* compare can test. BAM wraps, so an angle behind you is just a huge unsigned number and fails the same compare. Vanilla then goes on to turn the clipped angles into screen columns and ask whether solid walls already cover them. That's the part that culls things *behind walls*, and it needs Lesson 18's tables and Lesson 20's solid-seg list, so for now we stop at the angles.
- **`renderBspNode(level, viewer, visit)`** (`R_RenderBSPNode`):
  ```ts
  const side = pointOnSide(viewer.x, viewer.y, node);
  walk(node.children[side]);                                        // near: always
  if (checkBBox(viewer, node.bbox[side ^ 1]!)) walk(node.children[side ^ 1]!); // far: if in view
  ```
  `visit` is called with each subsector's index, nearest first. In vanilla that's `R_Subsector`, which will hand each subsector's segs to the wall code (Lesson 19). Recursion is fine: real trees are at most about 50 deep (Lesson 16).

The tests:
- **`bsp.traversal.test.ts`**: `checkBBox` with the viewer inside, boxes ahead, behind and to each side, a box straddling the view's edge, the exact `clipangle` edge, and both halves of the "on its edge" quirk. `renderBspNode` on the two-room map (the room behind you is culled, your own never is), a four-quadrant tree with real boxes (the far corner straight ahead comes **last**; facing away, the whole west half is skipped at the root), and a map with no nodes.
- **`bsp.traversal.freedoom.test.ts`**: on every freedoom2 map, from the player start at 8 facings, the first subsector visited is the one `pointInSubsector` finds, none is visited twice, all are real leaves, and the walk never needs the whole map. MAP01's visit order from the start is pinned by count (518 of 698) and hash.

How much does angle-only culling save? From each map's start, over 8 facings (a scratch script while building):

| map | subsectors | visited: fewest–most of 8 facings | average |
|---|---|---|---|
| MAP01 | 698 | 2–518 | 195 |
| MAP15 | 2377 | 5–1733 | 623 |
| MAP29 | 713 | 144–273 | 223 |

Facing into a corner can drop almost everything; facing down the length of the map keeps most of it, because nothing yet knows that walls hide what's behind them. That's Lesson 20's job.

### `src/core/ui/automap.ts`: the visit-order heatmap (test: `automap.test.ts`)
A debug view of our own, toggled by **O**:
- `AutomapView.showVisitOrder` and `toggleVisitOrder(view)`.
- `drawVisitOrder` runs `renderBspNode` from the player, ranks each subsector by when it was visited, then paints every frame pixel by its subsector's rank (via `pointInSubsector`, as Lesson 16's view does): `VISIT_RAMP` (palette 160–167, pale yellow to dark brown) from first to last, `CULLED_COLOR` (`GRAYS + 10`) for the ones never visited.
- Two white lines from the player at `angle ± CLIPANGLE` show the edges of the view, so you can see that culling is exactly "does the box overlap this cone?".
- It draws before the B highlight and before the walls, so both stay readable on top.

### `src/platform/browser/main.ts`, `debugHook.ts`, `index.html`: wiring (test: `e2e/bspOrder.spec.ts`)
- **O** goes to `automapKeyDown`, toggles the heatmap and redraws at once (it works while paused).
- The debug hook gains `visitOrder()`: the subsector indices the walk visits from the player, in order.
- `e2e/bspOrder.spec.ts` opens the shell paused, optionally holds ← for 14 tics, presses O, and compares the browser's `visitOrder()` and framebuffer hash with the same game run in Node. After turning, the first subsector is the same (you haven't moved) but the visited set differs. Then it saves the two screenshots.

## Gotchas & vanilla quirks

- **The near side is never checked, and that's not laziness.** You're standing in the near half, so its box would always pass. The consequence is visible in the heatmap: a far half whose box *just* overlaps the view gets walked, and *its* near child is again walked unchecked, so a few subsectors behind you or beside you get visited too. That's harmless: they'll produce no visible wall columns (Lesson 19 clips them away), they just cost a little time.
- **// VANILLA QUIRK: "sitting on a line" only fires on a box's top and right edges.** If the viewer is exactly on the box's boundary, its two outline corners point in opposite directions. Lesson 06's `pointToAngle` makes due north `ANG90 − 1` and due west `ANG180 − 1`, so from the left and bottom edges the span comes out `ANG180 − 1` and falls through to ordinary clipping, which happens to give the right answer. My first test put the viewer on a *bottom* edge expecting the 180° case; the region rules (`<=` / `>`) had put it below-left of the box instead, and the code was right.
- **`clipangle` is a hair over 45°.** Using exactly `ANG45` would be "close enough" for the picture but not for the visit order: a box at 45.02° would be culled by us and visited by vanilla. Since the visit order decides which walls get drawn (and, from Lesson 19, which lines get marked as seen on the automap), it has to match exactly.
- **When unsure, say "visible".** Every early-out in `checkBBox` that returns `true` is conservative. A wrong "visible" costs time; a wrong "invisible" would leave a hole in the 3D view. Vanilla always errs towards drawing.
- **Angle culling ignores walls.** MAP01's start facing east visits 518 of 698 subsectors, including rooms on the far side of the map, because they're inside the cone. Real occlusion arrives with the second half of `R_CheckBBox` in Lesson 20.
- **The void gets colours too.** The broad bands west of MAP01 in the screenshots are empty space. Partition lines are infinite, so every point belongs to some leaf (Lesson 16), and the heatmap paints it with that leaf's rank.
- **My test's probe point sat on the view-edge line.** Facing west from (64, 64), the right-hand view edge runs exactly through (32, 32), so that pixel was the white line, not the heat colour. Probe points in debug-view tests should avoid anything drawn on top.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/bsp.ts#renderBspNode` | `R_RenderBSPNode` (r_bsp.c) |
| `src/core/render/bsp.ts#checkBBox` | `R_CheckBBox` (r_bsp.c), the angle half |
| `src/core/render/bsp.ts#CHECKCOORD` | `checkcoord` (r_bsp.c) |
| `src/core/render/bsp.ts#CLIPANGLE` | `clipangle` (r_main.c, set in `R_InitTextureMapping`) |
| `src/core/render/bsp.ts#Viewer` | the globals `viewx`, `viewy`, `viewangle` (r_main.c) |
| the `visit` callback | `R_Subsector` (r_bsp.c), from Lesson 19 |
| `src/core/ui/automap.ts#drawVisitOrder` | none: our debug view |

## Try it

```bash
npm run dev            # open http://localhost:5173
npm test -- src/core/render/bsp.traversal
npx playwright test e2e/bspOrder.spec.ts
```

- Press **O**: the map turns into a heatmap of the walk. Pale yellow is visited first (your own subsector and its neighbours), dark brown last, grey never.
- Turn on the spot with ← →: the white view-edge lines swing round, the grey area follows the back of your head, and the ramp re-sorts itself.
- Face a wall in a corner, then face down a long corridor, and watch how much of the map lights up. That's what angle-only culling can and can't do.
- Press **B** as well to see your own subsector on top of the heatmap.
- In the devtools console: `__mcpDoom.visitOrder()` returns the visited subsector indices, front to back.

At the MAP01 start, facing east:

![The BSP visit order from the MAP01 start, facing east: near subsectors pale yellow, far ones brown, culled ones grey](img/17-order-start.png)

The same spot after turning left for 14 tics (about a third of a turn): everything south of the player is now culled, and the order has re-sorted.

![The visit order after turning left on the spot](img/17-order-turned.png)

## Quiz (optional)

1. **Why does "near child first, then far child" give a correct front-to-back order without ever measuring a distance?**
   <details><summary>Answer</summary>At every node the partition is a straight line with the viewer on one side. Anything on the far side is behind that line as seen from the viewer, so it can never stand in front of anything on the viewer's side. Applying that at every level orders the whole map by "can block" rather than by distance, which is what drawing needs. Sorting by distance doesn't even work for long walls, which can be both nearer and farther than each other at different points.</details>

2. **Why does the walk never check the near child's bounding box?**
   <details><summary>Answer</summary>The viewer is in the near half, so (for a viewer inside the map) its box contains the viewer and <code>checkBBox</code> would return true at the first test (region 5). Skipping the call saves the work. The side effect is that a few subsectors behind you get visited inside a far half that passed its check, which costs a little time but never draws anything wrong.</details>

3. **`checkBBox` returns "visible" when the viewer is inside the box or sitting on its edge, without looking any further. Why is erring that way the right choice?**
   <details><summary>Answer</summary>The two mistakes cost very different amounts. Wrongly saying "visible" only wastes the time of walking that half, and the wall code later finds nothing to draw. Wrongly saying "hidden" removes walls that should be on screen: a hole in the view. So every shortcut is allowed to over-include, never to under-include.</details>

4. **What would change if we used exactly `ANG45` instead of vanilla's `clipangle` (45.04°)? Would you see a difference on screen?**
   <details><summary>Answer</summary>Probably not on screen, because a box at 45.02° covers at most a sliver at the very edge column. But the visit order would differ in rare cases: a half that vanilla visits, we'd skip. From Lesson 19 the walk also decides which lines get marked as seen (the automap's <code>ML_MAPPED</code>), so the automap could differ from vanilla's. The rule in this project is to match the original's numbers exactly, not approximately.</details>

5. **From the MAP01 start facing east, 518 of 698 subsectors are visited, even though most are behind solid walls. What information is the walk missing, and where will it come from?**
   <details><summary>Answer</summary>It only knows angles, not which parts of the screen are already covered by solid walls. Vanilla's <code>R_CheckBBox</code> goes on to turn the box's angle range into screen columns (Lesson 18's <code>viewangletox</code>) and returns false if the solid-seg list (Lesson 20) already covers all of them. Once one-sided walls fill the screen, almost every far box fails that test, and the walk stops visiting what's behind them.</details>

## Further reading
- linuxdoom-1.10: `r_bsp.c` (`R_RenderBSPNode`, `R_CheckBBox`, `checkcoord`), `r_main.c` (`R_RenderView`, `R_InitTextureMapping`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the BSP and "walls" chapters.
- Doom Wiki: "Node", "Binary space partitioning".

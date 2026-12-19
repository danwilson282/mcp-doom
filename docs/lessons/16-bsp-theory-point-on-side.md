# Lesson 16: BSP theory & point-on-side

**Goal:** Find which subsector (and sector) any point is in by walking the BSP tree.
**Branch:** lesson/16-bsp-theory-point-on-side · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173>, press **B**: the automap tints the **sector** the player is standing in, and the **subsector** (the BSP leaf) under the player in a brighter shade. Drive around with the arrows and the highlight jumps from piece to piece as you cross partition lines. `npm run test:e2e` drives the player to a fixed spot, checks the browser's answer matches core's, and saves `docs/lessons/img/16-subsector-*.png`.

## In plain English

The engine constantly needs to answer "where am I?": which room is the player in (for the floor height), which room is that monster in, which piece of the map should be drawn first. Checking every room one by one would be far too slow. Instead, the map comes with a ready-made **decision tree**, built by the map tools: at each step it asks "are you on the left or the right of this line?" and each answer rules out part of the map. Like a game of twenty questions, a few dozen cheap questions at most take you from "somewhere in the level" to one small, simple piece of floor, and that piece knows which room it belongs to. This lesson writes the one question (which side of a line is this point on?) and the walk down the tree, and makes it visible: press B on the automap and the piece under the player lights up.

## Key concepts

- **Binary space partitioning (BSP):** cut the map in two with a line, cut each half in two again, and so on, until every piece is simple. The cuts form a binary tree.
- **Node (`node_t`):** one cut. It stores a partition line (a point and a direction) and its two children: what's on the right (front) and on the left (back).
- **Subsector (`subsector_t`):** a leaf of the tree, one finished piece. It's always **convex** (no dents), so none of its walls can hide another, and it belongs to exactly one sector.
- **Point-on-side (`R_PointOnSide`):** which side of a partition a point is on, by the sign of a 2D cross product, in fixed point, with shortcuts that skip the multiplies when they can.
- **Point-in-subsector (`R_PointInSubsector`):** start at the root (the last node), ask point-on-side, follow that child, repeat until you reach a leaf. Cost: the depth of the tree, about log₂ of the number of pieces.

## The problem

A 1993 PC could afford only a few hundred thousand simple operations per frame. "Which sector is this point in?" asked naively means a point-in-polygon test against every sector's walls: thousands of line tests for every query, and the game asks it for the player, every monster, every projectile and the renderer, every tic. The BSP tree is built **once, offline** by the node builder (Lesson 09 loaded its output), so the engine never pays for it at run time. At run time each question is a dozen or so cheap side tests. The same tree also gives the renderer a free front-to-back drawing order (Lesson 17).

## The idea

A partition line splits space; each child is then split again, until every leaf is a convex piece:

```mermaid
flowchart TD
  R["root node (the last one)<br/>partition A"] -->|right / front| N1["node<br/>partition B"]
  R -->|left / back| N2["node<br/>partition C"]
  N1 -->|right| S0(["subsector 0"])
  N1 -->|left| S1(["subsector 1"])
  N2 -->|right| S2(["subsector 2"])
  N2 -->|left| N3["node<br/>partition D"]
  N3 -->|right| S3(["subsector 3"])
  N3 -->|left| S4(["subsector 4"])
```

Finding the subsector under a point is one walk from the root to a leaf:

```mermaid
flowchart LR
  A["nodenum = root"] --> B{"leaf?<br/>(NF_SUBSECTOR bit)"}
  B -->|no| C["side = pointOnSide(x, y, node)"]
  C --> D["nodenum = node.children[side]"]
  D --> B
  B -->|yes| E(["subsectors[nodenum & ~NF_SUBSECTOR]"])
```

Which side? The partition runs from (node.x, node.y) along (node.dx, node.dy). Compare the two halves of the cross product:

```
              partition direction (dx, dy)
                    ↑
      left (back)   │   right (front)
         side 1     │      side 0
                    │
            P ●     │
              ╲     │
   (x−nx, y−ny)╲    │          left  = node.dy × (x − nx)
                ╲   │          right = (y − ny) × node.dx
                 ╲  │          right < left → front (0)
                  ● (nx, ny)   otherwise    → back  (1)
```

## Plan

- [x] 1. `pointOnSide` for vertical and horizontal partitions (the fast paths), including points exactly on the line
- [x] 2. `pointOnSide` for diagonal partitions: the sign-bit shortcut and the cross product, checked against an exact reference
- [x] 3. `pointInSubsector`: the tree walk, on the two-room map and a map with no nodes
- [x] 4. Real data: every thing on every freedoom2 map lands in the sector a brute-force point-in-polygon test finds
- [x] 5. The automap highlight (B): tint the player's sector and subsector; debug hook `subsector()`; e2e + screenshot

## What we built

### `src/core/render/bsp.ts`: the BSP tree at run time (tests: `bsp.test.ts`, `bsp.freedoom.test.ts`)
Two small functions the whole engine will lean on: the renderer to find the view's sector, the sim to place every moving thing.

- **`pointOnSide(x, y, node)`** (`R_PointOnSide`): which side of a partition a point is on, `FRONT` (0, the right, looking along the partition) or `BACK` (1, the left). Three tiers, cheapest first:
  ```ts
  if (node.dx === 0) {                         // vertical: one comparison
    if (x <= node.x) return node.dy > 0 ? BACK : FRONT;
    return node.dy < 0 ? BACK : FRONT;
  }
  // (horizontal: the same with y)
  if ((node.dy ^ node.dx ^ dx ^ dy) < 0) {     // products differ in sign: no multiply
    return (node.dy ^ dx) < 0 ? BACK : FRONT;
  }
  const left = FixedMul(node.dy >> FRACBITS, dx);
  const right = FixedMul(dy, node.dx >> FRACBITS);
  return right < left ? FRONT : BACK;
  ```
  The last two lines are the sign of the 2D cross product, split into its two halves and compared. The sign trick works because a product's sign is the XOR of its factors' signs. Partition directions are whole map units, so `>> FRACBITS` loses nothing, and integer × fixed >> 16 leaves a plain integer, so both sides are compared in square map units.
- **`pointInSubsector(level, x, y)`** (`R_PointInSubsector`): start at the root (the **last** node, because node builders write children before parents) and follow `children[pointOnSide(...)]` until a child number has the `NF_SUBSECTOR` bit. A map with no nodes is a single subsector. The leaf's `sector` is the answer to "which sector?", because the node builder never lets a subsector straddle two sectors.
- `FRONT` / `BACK` name the child indices, so later code can say `node.bbox[FRONT]`.

The tests:
- **`bsp.test.ts`**: the four axis-aligned headings, the on-the-line tie-breaks, a sub-unit fraction; diagonal partitions checked against an exact double cross product at about 4,000 grid points each; the two-room map, the no-nodes map and a two-deep "four quadrants" tree.
- **`bsp.freedoom.test.ts`**: every thing on every freedoom2 map (13,014 things) lands in the same sector as a brute-force **ray-casting** oracle finds. The oracle shoots a ray east and counts each sector's line crossings: odd means inside. It uses no BSP data at all, so agreement is real evidence. Things where the oracle has no single answer (outside the map, overlapping sectors) are skipped, and at least 95% of each map must be checked.

Tree shape on real maps (from a scratch script while building):

| map | sectors | subsectors | deepest leaf | perfectly balanced would be | axis-aligned partitions |
|---|---|---|---|---|---|
| MAP01 | 211 | 698 | 33 | ≈ 10 | 61% |
| MAP15 | 777 | 2377 | 34 | ≈ 11 | 81% |
| MAP29 | 131 | 713 | 46 | ≈ 10 | 52% |

### `src/core/ui/automap.ts`: the sector/subsector highlight (test: `automap.test.ts`)
A debug view of our own (vanilla has no such thing), toggled by **B**:
- `AutomapView.showSubsector` and `toggleSubsectorHighlight(view)`.
- `drawSubsectorHighlight` runs before the walls are drawn. It asks `pointInSubsector` for the map point at the centre of every frame pixel inside the player's sector's bounding box, and paints `SUBSECTOR_HIGHLIGHT` (`GREENS + 7`) where the answer is the player's own subsector and `SECTOR_HIGHLIGHT` (`GREENS + 12`) where it's another subsector of the same sector. The picture *is* the function's output, pixel by pixel, so the partition lines show up as edges between the two greens.
  ```ts
  const my = (view.y + FixedMul(((view.fh - fy) << FRACBITS) - FRACUNIT / 2, view.scaleFtom)) | 0;
  const mx = (view.x + FixedMul((fx << FRACBITS) + FRACUNIT / 2, view.scaleFtom)) | 0;
  ```
  These are the inverse of `CXMTOF`/`CYMTOF`: frame pixel → map point, with y flipped.
- `sectorBox` finds the sector's bounding box from its lines. Vanilla precomputes this in `P_GroupLines`, which we've deferred until doors and lifts need it, so for now this debug view computes it on the fly.

### `src/platform/browser/main.ts`, `debugHook.ts`, `index.html`: wiring (test: `e2e/bsp.spec.ts`)
- **B** goes to `automapKeyDown`, toggles the highlight and redraws at once (it works while paused).
- The debug hook gains `subsector()`: `{ subsector, sector }` indices for the player's position.
- The controls hint lists B. It's now long enough that `#controls` got a `max-width`, so it wraps before running under the tic overlay (found when Lesson 14's screenshot came out garbled).
- `e2e/bsp.spec.ts` opens the shell paused, plays a key script, presses B and zooms in. It compares the browser's `subsector()` and framebuffer hash with the same game run in Node, then saves the screenshots.

## Gotchas & vanilla quirks

- **// VANILLA QUIRK: points on an axis-aligned partition go west or south.** `x <= node->x` and `y <= node->y` form a compass rule, not a front/back rule. On a north-heading partition "west" is the back, but on a south-heading one it's the front. (My first test assumed "on the line is always back" and failed: the test was wrong, not the code.)
- **// VANILLA QUIRK: on a diagonal partition, a tie goes to the back** (`right < left` is strict).
- **// VANILLA QUIRK: the sign shortcut counts 0 as positive.** At the partition's own start point (Δx = Δy = 0) the shortcut can fire and answer FRONT on a north-west or south-east heading partition, where exact maths says "on the line" (BACK). Reproduced and pinned in a test: any change to tie-breaking can change which subsector, and so which floor height, a thing standing on a partition gets.
- **Trees aren't balanced.** Node builders choose partitions that split as few segs as possible (each split is an extra wall piece to draw), not ones that halve the map. MAP29's deepest leaf is 46 questions down where a balanced tree would need about 10. Still far cheaper than testing every sector.
- **Every point has an answer, even in the void.** Partitions are infinite lines, so they split the whole plane. In the "walked" screenshot the dark green leaks outside the bottom-left wall: those void points fall into a leaf that belongs to the stair-hall sector. Vanilla never asks about the void (things can't get there), so it doesn't check.
- **Self-referencing sectors fooled the oracle, not the BSP.** Freedoom uses lines with the same sector on both sides (a mapping trick for special effects). My first ray-casting oracle counted such a line as one crossing and flipped the even/odd answer on 2 of 13,014 things. Crossing a line that has the same sector on both sides enters and leaves that sector, so the line counts zero times. When a test and the code disagree, check both.
- **Overflow is possible on huge maps.** `FixedMul(node.dy >> 16, dx)` is integer × fixed >> 16, which leaves a plain integer: partition length × distance, in square map units. It wraps past 2³¹ (about 2.1 billion), e.g. a 46,000-unit partition and a point 46,000 units from it. Vanilla has the same limit, and very large community maps can hit it (source ports widen the maths). Freedoom's maps stay well inside it.
- **The e2e simulation must tick the game during zoom tics.** Holding = for 40 tics is 40 game tics, and the player is still gliding from the run. My first Node simulation only ran the automap for those tics, so the subsector matched but the frame hash didn't.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/bsp.ts#pointOnSide` | `R_PointOnSide` (r_main.c) |
| `src/core/render/bsp.ts#pointInSubsector` | `R_PointInSubsector` (r_main.c) |
| `src/core/render/bsp.ts#FRONT`, `BACK` | the `side` index into `node_t.children[2]` / `bbox[2]` (r_defs.h) |
| `src/core/map/loadBsp.ts#NF_SUBSECTOR` (Lesson 09) | `NF_SUBSECTOR` (doomdata.h) |
| `src/core/ui/automap.ts#drawSubsectorHighlight` | none: our debug view. Vanilla's nearest relative is the `IDDT` cheat's extra automap detail |
| `src/core/ui/automap.ts#sectorBox` | the `blockbox` part of `P_GroupLines` (p_setup.c), computed on the fly |

## Try it

```bash
npm run dev            # open http://localhost:5173
npm test -- src/core/render/bsp
npx playwright test e2e/bsp.spec.ts
```

- Press **B**: the player's sector turns dark green and the subsector under them bright green. Press **=** to zoom in a little.
- Walk around (arrows, Shift to run). Watch the bright patch jump as you cross an invisible partition line inside a room, and the dark patch change when you cross into a new sector (a step or a doorway).
- Stand in a big room: the edges between bright and dark green that aren't walls are the node builder's cuts.
- In the devtools console: `__mcpDoom.subsector()` returns `{ subsector, sector }` for where you're standing.

At the MAP01 start, B on, zoomed in: one sector cut into several convex pieces by a vertical and a diagonal partition.

![The player's sector (dark green) and subsector (bright green) at the MAP01 start](img/16-subsector-start.png)

After a scripted walk into the stair hall. The bottom-left patch outside the walls is the "every point has an answer" effect.

![The highlight after walking into the next room](img/16-subsector-walked.png)

## Quiz (optional)

1. **A subsector is always convex. Why does that matter, and what guarantees it?**
   <details><summary>Answer</summary>In a convex area no wall can hide part of another wall from a viewer inside it, and a point is inside the area exactly when it's on the inner side of every edge. That makes leaves simple to draw (Lessons 19–20) and to reason about. The guarantee comes from how they're made: each leaf is what's left after cutting by straight lines, and the intersection of half-planes is always convex. The node builder keeps cutting until each piece is convex and holds segs from only one sector.</details>

2. **Why can `pointInSubsector` give the sector without ever testing a sector's walls, and what would the cost be without the tree?**
   <details><summary>Answer</summary>The node builder made sure no subsector straddles two sectors, so once the walk reaches a leaf, the leaf's sector is the answer. Without the tree you'd do a point-in-polygon test (like our ray-casting oracle) over every line of the map: thousands of line tests per question. The game asks this for every moving thing every tic, so on a 486 that would cost far too much. With the tree it's one side test per level, at most a few dozen.</details>

3. **`pointOnSide` sometimes returns an answer without multiplying at all. When, and why was that worth writing in 1993?**
   <details><summary>Answer</summary>Two cases: the partition is vertical or horizontal (compare one coordinate), or the two halves of the cross product, <code>node.dy·Δx</code> and <code>Δy·node.dx</code>, have opposite signs. The XOR of the four sign bits tells you that, and then the negative one is smaller. A 32-bit <code>IMUL</code> on a 386/486 cost many times more than an <code>XOR</code> or <code>CMP</code>, and this function runs constantly (rendering and the sim), so skipping two multiplies most of the time was a real saving.</details>

4. **The player stands exactly on an invisible partition line inside one sector. Does it matter which side we pick? What if the partition also divided two sectors with different floor heights?**
   <details><summary>Answer</summary>Inside one sector either answer gives the same floor and ceiling, so the player can't tell. But a partition can run along a step between two sectors, and then the choice decides the player's floor height, and with it what they collide with and how the view bobs. Vanilla's exact tie-breaks (<code>&lt;=</code> on axis lines, strict <code>&lt;</code> on diagonals, the sign shortcut at the origin) are part of the simulation: change one and demos recorded on vanilla can desync.</details>

5. **MAP29's deepest leaf is 46 levels down, though a balanced tree of its 713 subsectors would be about 10. Why would a node builder accept that?**
   <details><summary>Answer</summary>Each partition that cuts through a line splits it into more segs, and every seg is something the renderer has to clip and draw. Node builders mostly pick partitions that cause few splits (often along existing walls), and that tends to give lopsided trees. Each extra level costs only one cheap side test, while extra segs cost real drawing work every frame, so a deeper tree with fewer segs is the better trade.</details>

## Further reading
- linuxdoom-1.10: `r_main.c` (`R_PointOnSide`, `R_PointInSubsector`), `p_setup.c` (`P_LoadNodes`), `r_bsp.h` (`NF_SUBSECTOR`).
- Doom Wiki: "Node", "Subsector", "Binary space partitioning", "Node builder".
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the BSP chapter.

# Lesson 41: Path traversal & intercepts

**Goal:** Trace a line through the blockmap and get every line and thing it crosses, sorted by distance.
**Branch:** lesson/41-path-traversal-intercepts · **Date:** 2026-12-22

## Observable outcome

A debug overlay on the automap (T, or the hook's `setTraceOverlay`) draws a trace straight ahead of the player, and marks everything it crosses in order: the lines it crosses, the things it passes through, each with its number in the list. An e2e spec (`npm run test:e2e -- traces`) puts the player at a fixed spot on Freedoom2 MAP01, checks the overlay's list of intercepts against core's, checks the frame by hash, and saves `docs/lessons/img/41-trace-overlay.png`. The earlier sliding, use, door and switch specs still pass with their hashes unchanged.

## In plain English

A lot of the game asks the same question: "if I draw a straight line from here to there, what does it pass through, and in what order?" Pressing use asks it (what's the first thing my hand reaches?), sliding along a wall asks it (which wall did my corner hit first?), and from the next lesson every bullet asks it (is the first thing in the way a wall or a monster?). Rather than answer it four ways, the engine has one tool. It walks the line across the map's grid of blocks, writes down every wall and every thing the line crosses with how far along the line it is, sorts that list, then reads it out nearest first until the caller says "stop". It's like a train timetable: every stop on the line, in order, and you get off at the one you want. Without it, a shot would have to test every wall in the level, and the walls and monsters would come back in no useful order.

## Key concepts

- **Intercept**: one thing the trace crosses, a line or a thing, and `frac`, how far along the trace (0 at the start, 1.0 = `FRACUNIT` at the end) the crossing is. Our `intercept_t`.
- **Divline** (`divline_t`): a line as a start point plus a direction (x, y, dx, dy), rather than two vertexes. The trace is one; a linedef or a thing's diagonal can be turned into one.
- **The grid walk (DDA)**: from the start's block, step one block at a time across the blockmap, always to whichever block edge the line meets next. The same "digital differential analyser" a Wolfenstein-style raycaster uses on its tile map, here over 128-unit blocks.
- **Intercept fraction** (`P_InterceptVector`): where along the trace it meets another divline, from two cross products and a divide, in fixed point.
- **Collect, then sort, then call back** (`P_TraverseIntercepts`): the walk visits blocks roughly but not exactly in distance order, and a line can be in several blocks, so everything is gathered first and handed out nearest first. The callback returns false to stop.
- **Flags**: `PT_ADDLINES`, `PT_ADDTHINGS` (what to collect) and `PT_EARLYOUT` (give up at the first solid wall).
- **One tool, many users**: use, wall sliding, and soon hitscan and autoaim (Lesson 42) all go through `pathTraverse`.

## The problem

On a 386 you can't test a trace against every line in the level: MAP01 has hundreds of lines, and a shotgun fires seven traces in one tic. The blockmap (Lesson 10) already files every line under the 128×128 blocks it touches, so a trace only needs to look in the blocks it passes over. The trick is walking those blocks in order with nothing but adds and shifts (no floating point), and coping when the line runs exactly along a block edge.

The walk visits blocks in *roughly* distance order, but a line filed in several blocks is met in whichever block comes first, and a thing in a near block can be further along the trace than a line in the same block. So nothing is handed out during the walk: everything is collected into an array (`intercepts`, at most 128 in vanilla), then handed out by smallest fraction. That's why a hitscan bullet never hits the imp *behind* a wall: the wall is handed out first and the bullet's callback stops there.

Things are tested cheaply too: not as a 32×32 box (four line tests), but as one diagonal of it, so a thing costs the same as a wall.

## The idea

```mermaid
flowchart LR
  A["pathTraverse(x1, y1, x2, y2, flags, cb)"] --> B["nudge a start on a block edge;<br/>trace = divline"]
  B --> C["walk the blocks (DDA)"]
  C --> D["each block's lines<br/>(PIT_AddLineIntercepts)"]
  C --> E["each block's things<br/>(PIT_AddThingIntercepts)"]
  D --> F["intercepts: {frac, line | thing}"]
  E --> F
  F --> G["nearest first, up to frac 1.0<br/>(P_TraverseIntercepts)"]
  G --> H{"cb(intercept)"}
  H -- true --> G
  H -- false --> I["stop: return false"]
```

```mermaid
sequenceDiagram
  participant U as useLines / slideMove / (Lesson 42) lineAttack
  participant P as pathTraverse
  participant B as blockmap
  participant T as traverseIntercepts
  U->>P: from, to, flags, callback
  loop each block the line passes (≤ 64)
    P->>B: lines in block (validcount: once each)
    P->>B: things in block
    P->>P: push {frac, line|thing} if crossed and frac ≥ 0
  end
  P->>T: intercepts, maxfrac = FRACUNIT
  loop nearest remaining
    T->>U: callback(intercept)
    U-->>T: keep going?
  end
  T-->>U: true (ran out) / false (stopped)
```

The grid walk, in blocks. The trace steps to whichever edge it meets next:

```
   +-------+-------+-------+
   |       |       |    B  |      xintercept: the trace's x where it next
   |       |     __|_.-'   |      crosses a horizontal block edge
   +-------+---_.-'+-------+      yintercept: its y where it next crosses
   |       _.-'    |       |      a vertical one. Whichever is still
   |   _.-'|       |       |      inside the current row/column says
   +-A'----+-------+-------+      which way to step.
   visits: (0,0) (1,0) (1,1) (2,1)
```

## Plan

- [x] 1. `pathTraverse.ts` with lines only: move Lesson 33's `traceLines` (and its tests) to `pathTraverse(level, x1, y1, x2, y2, flags, cb)` with an `Intercept` type
- [x] 2. Things: `PT_ADDTHINGS` (`PIT_AddThingIntercepts`, the box's diagonal), lines and things sorted together
- [x] 3. `PT_EARLYOUT`, ties and `maxfrac`, and traces exactly along block edges
- [x] 4. Refactor `useLines` and `slideMove` onto `pathTraverse`; delete `lineTrace.ts`; earlier tests and hashes unchanged
- [x] 5. The automap trace overlay (T), the debug hook, e2e spec and screenshot

## What we built

### `src/core/sim/pathTraverse.ts` (tests: `pathTraverse.test.ts`)

The one tool for "what's in the way?". It replaces Lesson 33's temporary `lineTrace.ts`. The grid walk and the maths are the same; what's new is things, flags, the early out and an intercept type with room for both.

- **`Intercept`** is our `intercept_t`: a `frac` plus either a `line` or a `thing`. TypeScript narrows it with `'line' in ic`, so no `isaline` flag is needed:
  ```ts
  export type Intercept = { frac: number; line: Line } | { frac: number; thing: Mobj };
  ```
- **`Divline`, `pointOnDivlineSide`, `interceptVector`**: `divline_t`, `P_PointOnDivlineSide` and `P_InterceptVector`, now exported. The fraction comes from two cross products, each side dropping 8 bits first so a 2048-unit trace can't overflow `FixedMul`.
- **`pathTraverse(level, x1, y1, x2, y2, flags, func)`** is `P_PathTraverse`. It nudges a start that sits on a block edge, builds the `trace`, walks the blocks, and in each block collects lines then things:
  ```ts
  if (flags & PT_ADDLINES && !blockLinesIterator(level, mapx, mapy, addLineIntercepts)) return false;
  if (flags & PT_ADDTHINGS && !blockThingsIterator(level, mapx, mapy, addThingIntercepts)) return false;
  ```
  `func` gets `(intercept, trace)`. Vanilla's `trace` is a global that traversers read to turn `frac` into a point; ours is passed in, so core stays free of hidden state.
- **`addThingIntercepts`** is `PIT_AddThingIntercepts`. It picks the box diagonal that lies most across the trace, then reuses the divline test and `interceptVector`:
  ```ts
  const tracepositive = (trace.dx ^ trace.dy) > 0; // up-right or down-left
  ```
- **`PT_EARLYOUT`**: a one-sided line before the end makes `PIT_AddLineIntercepts` return false, and the whole traversal returns false *without handing anything out*.
- **`traverseIntercepts(intercepts, maxfrac, func)`** is `P_TraverseIntercepts`. Vanilla repeatedly scans for the smallest remaining `frac`, taking the first on a tie, and stops past `maxfrac`. A stable sort gives the same order.

### `src/core/sim/specials/use.ts` and `src/core/sim/map.ts` (tests: `use.test.ts`, `map.test.ts`, e2e `slide`, `doors`, `switches`, `lifts`, `keys`, `teleports`)

`useLines` (`P_UseLines`) and `slideMove`'s three corner traces (`P_SlideMove`) now call `pathTraverse(…, PT_ADDLINES, …)`. Their callbacks, `PTR_UseTraverse` and `PTR_SlideTraverse`, take an `Intercept` and skip anything that isn't a line. Nothing else changed, and every earlier test and e2e hash passes untouched. `lineTrace.ts` and its test are gone; the test moved into `pathTraverse.test.ts`.

### `src/core/ui/automap.ts` (tests: `automap.test.ts`), the trace overlay

A debug view, not vanilla, in the same family as B (subsector) and O (visit order):
- **`traceAhead(level, from)`** traces `TRACE_RANGE` (2048 units, a bullet's reach) straight ahead with `PT_ADDLINES | PT_ADDTHINGS`. It returns the trace and every intercept, leaving out `from`'s own body, as a shot leaves out its shooter. The end point is built as `P_LineAttack` will build it: `(range >> FRACBITS) * finecosine[angle]`.
- **`drawTrace`** draws the trace in white, crossed lines in `TRACE_LINE_COLOR` (green), each crossed thing's box in grey with its *tested* diagonal in `TRACE_THING_COLOR` (blue), and a dot and a number at each crossing, in the order they're handed out.
- **`AutomapView.showTrace`**, **`toggleTraceOverlay`**.

### Shell: `src/platform/browser/main.ts`, `debugHook.ts`, `index.html` (e2e: `e2e/traces.spec.ts`)

T on the automap toggles the overlay. The hook gains `setTraceOverlay(on)` and `trace()`, which returns `TraceHit[]`: plain `{ kind: 'line', line, frac }` or `{ kind: 'thing', type, x, y, frac }`. The spec builds the same scene in Node and checks both the intercept list and the frame hash.

## Gotchas & vanilla quirks

- **Start on a block edge → nudged.** A start exactly on a block edge moves 1 unit right/up, and the trace (and every `frac`) is measured from the moved point. *(Carried over from Lesson 33.)*
- **Long and short traces test crossings differently.** Over 16 units: are the line's ends on opposite sides of the trace? Up to 16: are the trace's ends on opposite sides of the line? Either test alone accepts some lines that only cross the other's extension; `frac < 0` and `frac > 1` filter most of those out.
- **A thing is a diagonal, not a box.** The hit is where the trace crosses the box's diagonal, often well inside the box (the overlay shows it). A trace along the box's edge, or clipping a corner the diagonal doesn't reach, misses.
- **VANILLA QUIRK: exactly 45° traces miss things.** `(dx ^ dy) > 0` is false when `dx === dy`, so the code takes the diagonal *parallel* to the trace. Real traces built from `finecosine`/`finesine` never have equal deltas (the tables are sampled half a step off: even `finecosine[0]` is 65535), so it never bites in play.
- **VANILLA QUIRK: the corner stall.** A trace through a block corner exactly finds both its next x and next y already in the next block, so neither step runs and the walk stays put for the rest of its 64 steps. Lines in the blocks beyond are never found, and things in the stalled block are collected once per step (64 times), because blocks have no `validcount` for things.
- **Intercept overflow, not reproduced.** Vanilla's `intercepts[MAXINTERCEPTS]` (128) has no bounds check; a long trace across a busy area (or the corner stall) writes past it into other globals. Ours is a growable array. If a demo ever desyncs from this, it would need emulating, as some source ports do.
- **VANILLA QUIRK: PT_EARLYOUT discards everything.** At the first one-sided wall before the end, the whole traversal returns false, *including* the intercepts nearer than that wall. No vanilla caller passes the flag (sight checks use the BSP instead; Lesson 44), but it's there.
- **Ties go to whichever was collected first**: a block's lines before its things, and blocks in walk order. A thing centred exactly on a line comes out after it.
- **`frac === FRACUNIT` is in range.** A trace ending exactly on a line still hands it out (`> maxfrac`, not `>=`).

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/pathTraverse.ts#pathTraverse` | `P_PathTraverse` (p_maputl.c) |
| `pathTraverse.ts#addLineIntercepts` (inner) | `PIT_AddLineIntercepts` (p_maputl.c) |
| `pathTraverse.ts#addThingIntercepts` (inner) | `PIT_AddThingIntercepts` (p_maputl.c) |
| `pathTraverse.ts#traverseIntercepts` | `P_TraverseIntercepts` (p_maputl.c) |
| `pathTraverse.ts#interceptVector` | `P_InterceptVector` (p_maputl.c) |
| `pathTraverse.ts#pointOnDivlineSide` | `P_PointOnDivlineSide` (p_maputl.c) |
| `Intercept`, `Divline`, `PT_ADDLINES`/`PT_ADDTHINGS`/`PT_EARLYOUT` | `intercept_t`, `divline_t`, `PT_*` (p_local.h) |
| the `trace` argument to callbacks | the `trace` global (p_maputl.c) |
| `specials/use.ts#useLines` callback | `PTR_UseTraverse` (p_map.c) |
| `map.ts#slideMove`'s `slideTraverse` | `PTR_SlideTraverse` (p_map.c) |
| `ui/automap.ts#traceAhead`, `drawTrace` | none (debug view) |

## Try it

```sh
npm test -- src/core/sim/pathTraverse.test.ts   # 17 tests: order, fractions, things, quirks
npm run test:e2e -- traces                       # the overlay on MAP01, checked against core
npm run dev                                      # automap: T toggles the trace; turn and watch the numbers change
```

In the browser (`npm run dev`), on the automap, press **T**. Walk around and turn: the trace follows your facing, and the numbers reorder as lines and things change distance. Zoom in with `=` to see the blue diagonal each thing is tested against. In the devtools console, `__mcpDoom.trace()` lists the same crossings as data.

MAP01, standing at (−123, −955) facing 247.5°: **1** a two-sided line, **2–4** three armour bonuses (each hit on its blue diagonal, not where the trace enters the box), **5** the solid wall:

![The trace overlay on MAP01: the trace, its five numbered crossings, three bonus boxes with their tested diagonals](img/41-trace-overlay.png)

## Quiz (optional)

1. Why does `pathTraverse` collect everything first and sort it, instead of calling the callback as soon as the block walk finds each line?
   <details><summary>Answer</summary>The walk visits blocks roughly but not exactly in distance order, and within a block lines and things come out in blockmap/link order, not by distance. A line spanning several blocks is met in the first block that lists it, which may be after a nearer line found later. Calling back immediately would let a bullet hit a wall behind a nearer monster, or let use reach through a wall. Sorting by `frac` guarantees nearest-first, so a callback can stop at the first blocker and be right.</details>

2. A trace runs exactly through a block corner. What does the vanilla walk do, and what would a player notice?
   <details><summary>Answer</summary>At the corner, the next vertical and next horizontal crossings are both already in the next row and column, so neither `if` branch steps. The walk stays in that block for the remaining steps of its 64 and never visits the blocks beyond. Lines and things beyond the corner aren't found: a shot can pass through a wall or monster there. Things in the stalled block are also collected once per step, which can overflow vanilla's 128-entry intercept array.</details>

3. Things are tested as one diagonal of their box. What does that cost in accuracy, and why was it worth it in 1993?
   <details><summary>Answer</summary>A trace that clips a corner of the box without crossing the chosen diagonal misses, and the hit point is on the diagonal (often inside the box), not the edge. Lesson 42 even works out the puff's height from that `frac`. In exchange, a thing costs one divline side test pair and one `interceptVector`, the same as a wall, rather than up to four. With a shotgun firing seven traces and rooms full of monsters, that matters on a 386.</details>

4. Use and sliding both pass only `PT_ADDLINES`. What would go wrong if use also collected things?
   <details><summary>Answer</summary>Nothing would break by itself, since `PTR_UseTraverse` would just skip things, but it would be wasted work: every block's thing list walked and every thing's diagonal tested for nothing. In vanilla's fixed 128-entry array it would also fill the intercepts faster. The flags exist so each caller pays only for what it reads; hitscan (Lesson 42) is the one that needs both.</details>

5. What if `traverseIntercepts` used an unstable sort (or `>=` instead of `>` for `maxfrac`)? Would anyone notice?
   <details><summary>Answer</summary>With an unstable sort, ties (a thing centred on a line, two things at the same distance) could come out in a different order than vanilla's "first collected wins" scan. A bullet could then hit the other of two monsters, which changes the RNG calls that follow and desyncs a demo. With `>=`, a line exactly at the trace's end (`frac === FRACUNIT`) would no longer be handed out, so a use that ends exactly on a switch line would stop working. Small differences, but determinism lives in exactly these places.</details>

## Further reading

- Doom Wiki: *Blockmap*; *Hitscan*.
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter (blockmap and intercepts).
- linuxdoom-1.10 `p_maputl.c`: `P_PathTraverse`, `P_InterceptVector`, `PIT_AddLineIntercepts`, `PIT_AddThingIntercepts`, `P_TraverseIntercepts`; `p_local.h`: `intercept_t`, `divline_t`, `PT_*`, `MAXINTERCEPTS`.
- Lode Vandevenne's raycasting tutorial (the DDA grid walk, as in Wolfenstein 3D).

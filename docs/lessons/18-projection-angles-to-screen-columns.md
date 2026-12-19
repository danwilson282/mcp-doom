# Lesson 18: Projection: angles to screen columns

**Goal:** Map any view-relative angle to a screen x column and back.
**Branch:** lesson/18-projection-angles-to-screen-columns · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173>, press **V** until the status line says `view projection` (or open `/?view=projection`). The 3D view area (the top 168 rows) shows where map vertices land on the screen: a full-height yellow marker at the column of each corner of the room you're standing in, and a short grey tick along the top for every other vertex in view within 2048 units (paler is nearer). The bottom 32 rows are where the status bar will go. Turn with ← → and the marks slide across the screen the other way, like scenery past a car window. `npm run test:e2e` checks the browser's frame against core before and after turning and saves `docs/lessons/img/18-projection-*.png`.

## In plain English

The 3D view is a window 320 columns wide. Everything the renderer will draw, starting with walls, comes down to one question: "the corner of that wall is at *this* angle from where I'm looking, so which column of the window is it in?" And the reverse: "for *this* column, which direction am I looking in?" Working that out needs a tangent and a division, which a 1993 PC couldn't afford to do thousands of times a frame. So the engine works out every answer once, when the screen size is set, and keeps two lookup tables: angle → column, and column → angle. It's like the distance table printed in a road atlas: someone did the sums once, and from then on you just read off the answer. This lesson builds those two tables and the per-frame "where am I and which way am I facing" record the renderer reads from.

## Key concepts

- **Field of view (FOV):** how wide a slice of the world the screen shows. Vanilla uses 90°: 45° either side of straight ahead.
- **Projection:** squashing the 3D world onto the flat screen. For columns this is "how far across the screen is a point at angle θ?", which is `centerx − tan(θ) × focal length`.
- **`centerx`:** the screen column straight ahead (160 on a 320-wide view). **`centery`** is the same for rows (84 on a 168-high view).
- **Focal length:** how far the eye sits behind the screen, in pixels. With a 90° FOV it equals `centerx`, because tan 45° = 1.
- **`viewangletox[]`:** angle → column, one entry per fine angle across the front half-circle (4096 entries).
- **`xtoviewangle[]`:** column → angle, one entry per column edge (321 entries). Its first entry *defines* `clipangle`.
- **`ViewSetup`:** this frame's viewpoint (`viewx`, `viewy`, `viewz`, `viewangle`, `viewsin`, `viewcos`), copied from the player once per frame by `R_SetupFrame`.
- **The 168-row view:** the default screen size leaves 32 rows at the bottom for the status bar, so the 3D view is 320×168.

## The problem

A 486 has no fast floating point, and a tangent plus a divide is one of the most expensive things it can do. The wall renderer needs an angle-to-column conversion for both ends of every visible wall segment, and a column-to-angle conversion for every column of every wall (Lessons 19 and 21). Hundreds of conversions per frame, 35 frames a second, is far too many to compute live.

But the answer only depends on the screen size, and that changes only when the player resizes the view. So `R_ExecuteSetViewSize` calls `R_InitTextureMapping` once, which fills both tables using `finetangent` (Lesson 06), and from then on every conversion is one array read.

## The idea

Seen from above, the eye sits `focallength` pixels behind the screen. A ray at angle θ from straight ahead crosses the screen `tan θ × focallength` pixels from the centre:

```
              x = 0          centerx           x = 320
 screen ──────┬────────────────┼────────────────┬──────
              ╲                │               ╱
               ╲   θ           │              ╱
                ╲ ─ ─ ─ ─ ─ ─ ┤             ╱       x = centerx − tan θ · focallength
                 ╲         │  │focallength ╱
                  ╲        θ  │           ╱
                   ╲          │          ╱
                    ╲  45°    │    45°  ╱
                     ╲        │        ╱
                          ● eye (viewer)
```

Positive angles are to the *left* (BAM grows counter-clockwise), which is why the formula subtracts.

The tables are filled once per screen size and read every frame:

```mermaid
flowchart LR
  A["screen size<br/>(320 × 168)"] --> B["R_ExecuteSetViewSize<br/>centerx, centery, projection"]
  B --> C["R_InitTextureMapping"]
  T[("finetangent<br/>(Lesson 06)")] --> C
  C --> D["viewangletox[4096]<br/>angle → column"]
  C --> E["xtoviewangle[321]<br/>column → angle"]
  E --> F["clipangle = xtoviewangle[0]"]
  P["player x, y, angle"] --> S["R_SetupFrame<br/>viewx, viewy, viewz,<br/>viewangle, viewsin, viewcos"]
  D --> R["renderer, every frame<br/>(Lessons 19+)"]
  E --> R
  F --> R
  S --> R
```

Projecting one point, as the debug view (and later `R_AddLine`) does:

```mermaid
sequenceDiagram
  participant V as debug view
  participant M as pointToAngle (L06)
  participant T as view tables
  V->>M: angle of (vertex − viewer)
  M-->>V: world angle (BAM)
  V->>V: angle − viewangle (relative to facing)
  V->>V: off screen if angle + clipangle > 2·clipangle
  V->>T: viewangletox[(angle + ANG90) >> ANGLETOFINESHIFT]
  T-->>V: column x
```

## Plan

- [x] 1. `initViewTables(width, height)`: `centerx`, `centery`, `projection`, focal length; the default 320×168 view
- [x] 2. `viewangletox`: never increases left to right, straight ahead → `centerx`, the FOV edges → 0 and `width`, clamped beyond
- [x] 3. `xtoviewangle` and `clipangle`: symmetric edges, `clipangle` = Lesson 17's `CLIPANGLE`, the round trip angle → x → angle within one column
- [x] 4. `setupFrame(player, viewz)` → `ViewSetup` and `pointToX`: which column a map point lands in, or none if it's off screen
- [x] 5. The projection debug view (V): room-corner markers and ticks for the rest; debug hook `columnOf`; e2e + screenshots

## What we built

### `src/core/render/view.ts`: the projection tables and the per-frame view (test: `view.test.ts`)
Everything the renderer needs to know about the shape of the screen, worked out once, plus the record of where this frame is seen from.

- **`ST_HEIGHT`** (32) and **`FIELDOFVIEW`** (2048 fine angles = 90°).
- **`initViewTables(width = 320, height = 168)`** is our `R_ExecuteSetViewSize` + `R_InitTextureMapping`. It returns a `ViewTables`:
  - `centerx`, `centery` and their fixed versions; `projection` (= `centerxfrac`, for wall heights in Lesson 21).
  - `focallength = FixedDiv(centerxfrac, finetangent[FINEANGLES/4 + FIELDOFVIEW/2])`: the eye's distance behind the screen, 159.88 pixels.
  - **`viewangletox`** (4096 entries), angle → column edge:
    ```ts
    if (tan > FRACUNIT * 2) t = -1;                       // far off the left: sentinel
    else if (tan < -FRACUNIT * 2) t = width + 1;          // far off the right: sentinel
    else {
      t = FixedMul(tan, focallength);
      t = (centerxfrac - t + FRACUNIT - 1) >> FRACBITS;   // centerx − tan·focal, rounded up
    }
    ```
  - **`xtoviewangle`** (321 entries), column edge → angle, by *scanning* `viewangletox`, so the two tables agree exactly:
    ```ts
    while (viewangletox[i]! > x) i++;
    xtoviewangle[x] = ((i << ANGLETOFINESHIFT) - ANG90) >>> 0;
    ```
    The sentinels are replaced by 0 and `width` only after this scan.
  - **`clipangle = xtoviewangle[0]`**: `0x20080000`, the value Lesson 17 hard-coded. A test now pins `CLIPANGLE` in `bsp.ts` to it.
- **`ViewSetup`** and **`setupFrame(viewer, viewz)`** are our `R_SetupFrame`: `viewx`, `viewy`, `viewz`, `viewangle`, and the facing's `viewsin`/`viewcos`, looked up once per frame.
- **`pointToX(tables, view, x, y)`**: which column edge a map point lands on, or `null` when it's out of view. It's the first half of what `R_AddLine` does with each end of a wall (Lesson 19):
  ```ts
  const angle = (pointToAngle2(view.viewx, view.viewy, x, y) - view.viewangle) >>> 0;
  if (((angle + tables.clipangle) >>> 0) > 2 * tables.clipangle) return null;
  return tables.viewangletox[((angle + ANG90) >>> 0) >>> ANGLETOFINESHIFT]!;
  ```

The tests (`view.test.ts`, 24): the 168-row default view and its centre; the focal length; `viewangletox` never increases, straight ahead is `centerx`, the 45° edges land on 1 and 320, and everything beyond clamps; `xtoviewangle` is symmetric, turns right at every step and starts at `CLIPANGLE`; the round trip column → angle → column is exact for every column at three screen widths, and angle → column → angle is within one column across the whole view; `pointToX` matches the pinhole formula, rejects points behind and beside you, and moves the other way when you turn.

### `src/core/render/debugViews.ts`: the projection view (test: `debugViews.test.ts`)
A picture of the tables at work: "this corner of the map is in this column".
- **`drawProjection(fb, tables, view, map, room)`** fills the 32 status-bar rows grey (`STATUS_BAR_COLOR`), then, for every vertex `pointToX` puts on screen:
  - The corners of `room` (every vertex of a line with the room on either side) get a full-height yellow marker (`ROOM_MARKER_COLOR`), so you can match them to the walls around you.
  - Every other vertex gets a `TICK_HEIGHT` (6-row) tick along the top, shaded with `PROJECTION_RAMP` (palette greys 80–111) by how far ahead it is, nearer drawn over farther, and is left out past 2048 units.
- The distance ahead is a dot product with the facing, `dx·viewcos + dy·viewsin`. It's only used for shading here; Lesson 21 needs the real thing for wall heights.
- It's generic over the sector type (`ProjectionMap<S>`), so the tests pass a hand-made room without building a whole level.

### `src/core/sim/player.ts`: `VIEWHEIGHT`
The eyes are 41 units above the floor (`p_local.h`). The player has no height until Lesson 34, so the shell's `viewz` is the floor under the player + `VIEWHEIGHT`.

### `src/platform/browser/main.ts`, `debugHook.ts`: wiring (tests: `e2e/projection.spec.ts`, `e2e/palette.spec.ts`)
- The shell builds `viewTables` once at start-up, as vanilla does at start-up and on every screen resize.
- `projection` joins the V cycle (and `?view=projection`). Each tic redraws it from `setupFrame(player, floor + VIEWHEIGHT)`, with the player's sector as the room.
- The debug hook gains `columnOf(x, y)` (whole map units): the column edge a map point lands on from where the player stands.
- `e2e/projection.spec.ts` opens the shell paused on the view, compares the frame hash with the same game in Node at the start and after holding ← for 14 tics, checks `columnOf` against `pointToX` for 200 vertices, and saves the screenshots. Lesson 12's V-cycle test now expects the fifth view.

How the debug view started: the first version drew a full-height marker for *every* vertex in view. On MAP01 that's 826 of 1189 at the start, a barcode you couldn't connect to anything, so it became room corners plus ticks.

## Gotchas & vanilla quirks

- **The two passes over `viewangletox` must stay in this order.** The column → angle scan runs while far-off angles are still the sentinels −1 and `width + 1`. If they were clamped first, the scan for x = 320 would stop at index 0 (90° right, now clamped to 320), and the right edge of the screen would think it was looking sideways.
- **// VANILLA QUIRK: the view is a hair wider than 90°.** Each table entry holds the tangent of the *middle* of its fine step, and columns round up, so exactly 45° left lands on column 1, and column 0 starts one fine angle further out. That's why `clipangle` is 45.04° (`0x20080000`), not `ANG45`.
- **Left is a smaller x.** BAM angles grow counter-clockwise, so a positive (leftward) angle gives a smaller column: `centerx − tan·focal`. The table runs from 320 down to 0 as the index grows. Turn left and things slide *right*.
- **`viewangletox` gives column *edges*, 0..320.** There are 320 columns but 321 edges. A point exactly at the right edge of the view gives 320, which isn't a column you can draw in. The debug view skips it; `R_AddLine` handles it by drawing up to `x2 − 1`.
- **Rounding up makes left and right differ by one.** 20 units left at 100 ahead lands at 129 (160 − 31.98, rounded up); 20 right lands at 192 (160 + 31.98, rounded up). My first test expected 128 because I'd done the sum without the rounding.
- **`finecosine[0]` is not 1.** It's cos of half a fine step, 0.99999997. A vertex "exactly 2048 ahead" measures 2047.99…, which put two of my test points on the wrong side of a shade boundary.
- **The scan is slow, and that's fine.** Filling `xtoviewangle` walks `viewangletox` from the start for every column, about a million steps. It runs once per screen size, never per frame.
- **The focal length isn't quite `centerx`.** It's 159.88, not 160, for the same half-step reason. `projection`, which Lesson 21 uses for heights, *is* exactly `centerxfrac`.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/view.ts#initViewTables` | `R_ExecuteSetViewSize` + `R_InitTextureMapping` (r_main.c) |
| `src/core/render/view.ts#setupFrame` | `R_SetupFrame` (r_main.c), the viewpoint part |
| `src/core/render/view.ts#ViewTables` | the globals `centerx`, `centery`, `projection`, `viewangletox`, `xtoviewangle`, `clipangle` (r_main.c) |
| `src/core/render/view.ts#ViewSetup` | the globals `viewx`, `viewy`, `viewz`, `viewangle`, `viewsin`, `viewcos` (r_main.c) |
| `src/core/render/view.ts#pointToX` | the first half of `R_AddLine` (r_bsp.c) |
| `src/core/render/view.ts#ST_HEIGHT` | `ST_HEIGHT` (st_stuff.h) |
| `src/core/render/view.ts#FIELDOFVIEW` | `FIELDOFVIEW` (r_main.c) |
| `src/core/sim/player.ts#VIEWHEIGHT` | `VIEWHEIGHT` (p_local.h) |
| `src/core/render/debugViews.ts#drawProjection` | none: our debug view |

## Try it

```bash
npm run dev            # open http://localhost:5173/?view=projection
npm test -- src/core/render/view
npx playwright test e2e/projection.spec.ts
```

- Press **V** until the status line says `view projection`. The yellow lines are the corners of the room you're standing in; the ticks along the top are every other vertex in view, paler when nearer.
- Turn with ← →: everything slides the opposite way. Walk forward (↑) and nothing moves sideways if it's dead ahead, but things off to the side slide outwards and fall off the edge, as they would through a car windscreen.
- Press **V** again to go back to the automap and compare: the room corners you saw are the ones inside the automap's view cone (press **O** for the cone lines).
- In the devtools console: `__mcpDoom.columnOf(x, y)` with map coordinates (in map units, as `wad-info` prints them) gives the column, or `null` if it's out of view.

At the MAP01 start, facing east: two corners of the start room are ahead and to the right, at columns 224 and 256.

![The projection view at the MAP01 start: two yellow markers right of centre, and a strip of grey ticks along the top](img/18-projection-start.png)

After turning left for 14 tics, the same spot: the room's other eight corners have come into view across the left half, and the ticks have shifted right.

![The projection view after turning left: eight yellow markers on the left half of the screen](img/18-projection-turned.png)

## Quiz (optional)

1. **Why does the engine build `viewangletox` and `xtoviewangle` once instead of computing `centerx − tan θ · focallength` when it needs it?**
   <details><summary>Answer</summary>The answer depends only on the screen size, which almost never changes, but the question is asked hundreds of times per frame (both ends of every visible wall, and every column of every wall and floor). A tangent and a multiply per question was far too slow on a 386/486 with no fast floating point. A table turns each one into a single memory read, at the cost of about 17 KB, built only when the screen is resized.</details>

2. **`xtoviewangle` is built by scanning `viewangletox` rather than with its own formula (an arctangent). What does that buy?**
   <details><summary>Answer</summary>The two tables agree exactly: for every column, angle → column → angle → column comes back to the same place. Two tables built from two separate formulas would round differently at some columns, so a wall edge computed one way and its per-column angles computed the other could disagree by a column, leaving gaps or double-drawn columns. The scan is slow, but it runs once.</details>

3. **What if you set `FIELDOFVIEW` to 4096 (180°)? What would go wrong?**
   <details><summary>Answer</summary>The focal length would be <code>centerx / tan 90°</code>, which is zero (tan 90° is effectively infinite): every angle would land on the centre column or off the edges, and things straight to your side would have to fit on the screen's edge. A flat screen can't show 180°: the pinhole formula stretches without bound as the angle approaches 90°. That's also why <code>viewangletox</code> stops computing past tan = 2 (about 63°). Wider fields of view work up to a point but stretch the edges badly; 90° is a sweet spot where the maths is clean (tan 45° = 1, so the focal length ≈ <code>centerx</code>).</details>

4. **The default 3D view is 320×168, not 320×200. What does the renderer gain from the status bar, apart from a place to put the ammo count?**
   <details><summary>Answer</summary>16% fewer pixels to draw every frame (32 of 200 rows), and the status bar itself is only redrawn when something on it changes. Making the view smaller (the − key in vanilla) shrinks it further, which is how people with slow machines got a playable frame rate. <code>initViewTables</code> takes the size as arguments for that reason.</details>

5. **You turn left. Why do the markers move right, and which line of code is responsible?**
   <details><summary>Answer</summary><code>pointToX</code> subtracts the facing: <code>angle = pointToAngle2(viewer, point) − viewangle</code>. Turning left increases <code>viewangle</code>, so every point's relative angle gets smaller, which means more to the right. And right means a larger x, because of the minus in <code>centerx − tan θ · focallength</code>.</details>

## Further reading
- linuxdoom-1.10: `r_main.c` (`R_InitTextureMapping`, `R_ExecuteSetViewSize`, `R_SetupFrame`), `r_bsp.c` (`R_AddLine`, the first user of these tables).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the "projection" part of the renderer chapter.
- Doom Wiki: "Field of view".

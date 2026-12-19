# Lesson 26: Visplanes

**Goal:** Collect, during wall rendering, the screen regions where each floor and ceiling is visible.
**Branch:** lesson/26-visplanes · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d> and press **L** (or open `?view=3d&planes=1`). Every floor and ceiling on screen is filled with a flat colour, one colour per visplane, so the black gaps between the walls are gone, and the status bar shows how many visplanes the frame used against vanilla's limit of 128. `npm run test:e2e` checks the shell's frame against core by hash and saves `docs/lessons/img/26-visplanes-*.png`.

## In plain English

So far the 3D view draws only walls; the floor and ceiling are black holes. You might expect the engine to draw floors the way it draws walls, from the map's shapes, but it doesn't: it draws them from the *gaps* the walls leave. As each wall column is drawn, the strip of screen above it must be the ceiling of the room you're looking across, and the strip below it that room's floor. This lesson writes those strips down. Think of colouring in a picture where someone has already inked the outlines: the walls are the ink, and we're noting, column by column, which bits of white paper belong to which floor. A "visplane" is one such note: one floor surface (one height, one texture, one brightness) and, for each screen column, the one strip of rows where you can see it. Lesson 27 paints them with real floor textures; today each gets a flat colour, which proves the notes leave no gaps, and shows how many notes a view needs (the original had room for only 128).

## Key concepts

- **Visplane** (`visplane_t`): one visible floor or ceiling surface. Its identity is (height, flat, light level); its shape is `top[x]` / `bottom[x]`, the rows it covers in each column `minx..maxx`. An empty column has `top[x] = 0xff`.
- **Floors from gaps:** the renderer never projects a sector's floor polygon. A wall column's top edge is where the ceiling above it ends; its bottom edge is where the floor below it starts. The open window (`ceilingclip` / `floorclip`, Lesson 22) bounds them.
- **`R_FindPlane`:** get the visplane for (height, flat, light), reusing one already started this frame if it matches. Two rooms with the same floor share a plane.
- **`R_CheckPlane`:** before a wall marks columns `start..stop` of a plane, check none of them is taken. If they're free, widen the plane; if any is taken, start a fresh copy. A plane holds at most one run of rows per column.
- **`markfloor` / `markceiling`:** whether this seg is where the floor or ceiling changes, so it should record a plane (Lesson 22 already narrowed the window with them). A floor above your eyes, or a ceiling below them, faces away from you and is never marked.
- **The 128-visplane limit** (`MAXVISPLANES`): vanilla keeps visplanes in a fixed array. A busy view that needs more crashes the game with "R_FindPlane: no more visplanes" (or "visplane overflow"). We count instead of crashing.

## The problem

A floor is a polygon in the map, and drawing it properly means projecting and clipping a polygon to the screen: expensive maths a 386 couldn't do 35 times a second, and pointless, since walls hide most of it. But the walls are drawn first, front to back, and each column already knows exactly where the nearest wall's top and bottom edges are and what's still open. Whatever is above the top edge and still open *must* be the ceiling of the room you're looking across, and the same for the floor below. So the walls hand the planes their shape for free: two byte writes per column. The catch is memory: in 1993 each visplane is a fixed-size struct of about 650 bytes, and id gave the array 128 of them. Complex maps blew through that and crashed, the most famous limit of the engine.

## The idea

When planes are found and marked, inside the frame:

```mermaid
sequenceDiagram
  participant F as renderFrame
  participant S as R_Subsector
  participant W as R_StoreWallRange
  participant L as R_RenderSegLoop
  participant P as visplanes
  F->>P: clear (R_ClearPlanes)
  loop each subsector, front to back
    S->>P: findPlane(floor height, flat, light) → floorplane
    S->>P: findPlane(ceiling height, flat, light) → ceilingplane
    loop each seg that survives clipping
      W->>P: checkPlane(floorplane, start, stop) (reuse or split)
      W->>L: draw columns start..stop
      loop each column x
        L->>P: ceilingplane.top/bottom[x] = window top .. wall top
        L->>P: floorplane.top/bottom[x] = wall bottom .. window bottom
      end
    end
  end
  F->>P: draw (debug: one colour per plane)
```

One column of the screen, top to bottom: the window, the wall, and the two plane spans it records.

```
row  ceilingclip[x]+1 ─┐
                       │ ceilingplane: top[x] .. bottom[x]   (above the wall's top edge)
           yl ─────────┤
                       │ the wall (or upper/lower pieces)
           yh ─────────┤
                       │ floorplane:   top[x] .. bottom[x]   (below the wall's bottom edge)
row  floorclip[x]−1 ───┘
```

`checkPlane`: can this wall add its columns to the plane, or does it need a new one?

```mermaid
flowchart TD
  A["checkPlane(plane, start, stop)"] --> B{"any column in the overlap of<br/>start..stop and minx..maxx<br/>already marked?"}
  B -->|no| C["widen: minx..maxx = the union<br/>return the same plane"]
  B -->|yes| D["new visplane, same height / flat / light<br/>minx..maxx = start..stop"]
```

## Plan

- [x] 1. `Visplanes` pool with `findPlane` (reuse a match, sky planes merge, count against `MAXVISPLANES`) and `clear`
- [x] 2. `checkPlane`: widen into free columns, split when they overlap
- [x] 3. Marking in `storeWallRange` / `renderSegLoop`: planes on the wrong side of the eye aren't marked; each column records its ceiling and floor spans
- [x] 4. `Renderer` finds planes per subsector, counts them in `FrameStats`, and draws a debug fill (one colour per plane); synthetic room is fully covered
- [x] 5. Shell: **L** toggles the fill and the visplane count; MAP01 has no gaps; e2e spec and screenshots

## What we built

### `src/core/render/planes.ts`: the visplane records (test: `planes.test.ts`)
A list of "floor and ceiling surfaces seen so far this frame", each with a strip of rows per screen column. Our r_plane.c, minus drawing (Lesson 27).

- **`Visplane`** = `visplane_t`: `height`, `picnum` (the flat's *name* for now; Lesson 27 turns names into flat numbers), `lightlevel`, `minx`/`maxx`, and `top`/`bottom` as `Uint8Array(viewwidth)`. `PLANE_EMPTY` (0xff) in `top[x]` means "not in this column", vanilla's `memset(top, 0xff)`: no view is 255 rows tall, so it can never be a real row.
- **`Visplanes`**, the pool. `clear()` is `R_ClearPlanes`; `count` is `lastvisplane - visplanes`; `overflow` says the frame needed more than `MAXVISPLANES` (128). The plane objects are reused from frame to frame, like vanilla's static array, so a frame allocates nothing once warmed up.
- **`findPlane(height, picnum, lightlevel)`** = `R_FindPlane`: a linear search for a plane with all three equal, else a new empty one.
  ```ts
  if (picnum === SKYFLATNAME) { height = 0; lightlevel = 0; } // VANILLA QUIRK: every sky is one plane
  for (let i = 0; i < this.count; i++) { const p = this.pool[i]!; if (p.height === height && p.picnum === picnum && p.lightlevel === lightlevel) return p; }
  ```
- **`checkPlane(plane, start, stop)`** = `R_CheckPlane`: scan only the overlap of `start..stop` with `minx..maxx`; if none of those columns is marked, widen the plane to the union (gaps between are fine: they're unmarked) and return it; otherwise start a fresh plane for the same surface covering just `start..stop`.
- **`SegPlanes`**: the pool plus the subsector's current `floorplane`/`ceilingplane` (vanilla's globals of those names), which `storeWallRange` swaps when `checkPlane` splits.
- `SKYFLATNAME` moved here from `walls.ts`.

Tests (11): an empty new plane; reuse of a match; a new plane for any difference; skies merging; `clear()` reusing storage; counting past 128 and flagging overflow; `checkPlane` taking an empty plane's range, widening across a gap, treating unmarked overlap as free, splitting on a marked column; and the quirk that `findPlane` keeps returning the original, pre-split plane.

### `src/core/render/walls.ts`: marking (tests: `walls.test.ts`)
The walls now note the open rows above and below themselves.

- `storeWallRange(..., drawColumn, planes?)`: after working out `markceiling`/`markfloor` (Lesson 22), turns them off for surfaces facing away from the eye, then calls `checkPlane` for each, as vanilla does just before `R_RenderSegLoop`:
  ```ts
  if (front.floorheight >= view.viewz) markfloor = false;
  if (front.ceilingheight <= view.viewz && front.ceilingpic !== SKYFLATNAME) markceiling = false;
  ```
  That's vanilla's, and it also affects the window: a two-sided seg with no upper doesn't narrow `ceilingclip` for a ceiling you're above. (No pinned wall hash changed.)
- `renderSegLoop(..., planes?)`, per column, *before* the pieces narrow the window: the ceiling gets rows `ceilingclip[x]+1 .. yl−1` (capped above `floorclip`), the floor rows `yh+1 .. floorclip[x]−1` (capped below `ceilingclip`), each only if top ≤ bottom.

Tests (8): a solid wall marks ceiling `[0, yl−1]` and floor `[yh+1, 167]` across its span; only the open window is marked; a shut window above the wall marks no ceiling; floors above / ceilings below the eye aren't marked, but the sky is; a step marks the floor and not the ceiling; a seg where nothing changes marks nothing; a second wall over the same columns splits both planes.

### `src/core/render/Renderer.ts` (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
- `renderer.visplanes`, cleared each frame with the clips. Per subsector (`R_Subsector`), the floor plane is found if the floor is below the eye, the ceiling plane if it's above the eye or is sky; both go to `storeWallRange`.
- `FrameStats.visplanes`: the frame's count. `FrameOptions.visplanes`: fill each plane with its debug colour after the walls (where `R_DrawPlanes` will go). Off by default, so earlier views and hashes are unchanged.
- Synthetic (5 tests): the two-room view makes 3 planes (west floor, one ceiling shared by both rooms, east floor), with their exact column ranges; off, the floors stay black; on, no pixel of the view is left black; column 160 reads ceiling / wall / east floor / step / our floor, each in its plane's colour.
- Real WAD (2 tests): every freedoom2 map, from the start at 8 facings, is fully covered and within 128 planes (the busiest uses 74); MAP01's start uses 44, the fill only replaces black, and the frame is pinned by hash.

### `src/core/render/debugViews.ts` (tests: `debugViews.test.ts`)
- **`planeColor(n)`**: 16 colours, a hue per plane (shades 0 and 10 of eight PLAYPAL ramps, never a no-texture wall's shade).
- **`drawVisplanes(fb, visplanes)`**: fills rows `top[x]..bottom[x]` of every marked column of every plane.
- **`drawPlaneOverlay(fb, viewheight, stats)`**: in the status-bar rows, `VISPLANES n/128`, how many to spare (or `OVERFLOW: VANILLA WOULD CRASH HERE`), and a gauge: one 2-pixel slot per plane in its colour, a white tick at 128, red slots beyond it.

### Shell and e2e (test: `e2e/visplanes.spec.ts`)
- **L** in the 3D view toggles the fill and overlay (P was taken by pause); `?planes=1` starts with it on; the debug hook gains `setPlanes(on)`. With C's occlusion overlay on too, C's wins the status bar.
- The spec stands at the MAP01 start (44 planes) and a busy spot (80), checks the shell against core by hash, saves `26-visplanes-*.png`, and checks L and `?planes=1`.

## Gotchas & vanilla quirks

- **Splits look like seams.** In `26-visplanes-busy.png` the floor and ceiling have vertical stripes with dead-straight edges: no real floor edge is vertical in perspective. They're `R_CheckPlane` splits: 80 planes there, but only 52 different surfaces; one floor (height −64, AQF075, light 128) is in 9 pieces. A split happens when the same surface shows twice in one column (the floor in front of a raised platform and again behind it). Textured, the pieces look identical; the debug colours give them away.
- **`findPlane` never finds a split copy.** It returns the first match, so every later subsector with that surface starts from the original and can split it again. Splits, not surfaces, are what overflow the limit.
- **The 128 limit is the crash.** `MAXVISPLANES` was a fixed array; `R_FindPlane` quits with "no more visplanes", and `R_CheckPlane` doesn't even check (it writes past the array; `R_DrawPlanes` notices afterwards: "visplane overflow"). Mappers designing for vanilla had to keep wide-open, detailed views under it. We count and flag instead.
- **Sky planes merge.** `R_FindPlane` zeroes the sky's height and light, so all skies in view are one plane: the sky is drawn by angle, at full bright (Lesson 28), so they don't matter.
- **Faces away, never marked.** A floor at or above eye level (or a ceiling at or below it) isn't marked, and `R_Subsector` doesn't even find its plane. The sky ceiling is the exception.
- **Light is part of a plane's identity.** Two rooms with the same floor but different light are two planes, as are the lighting strips mappers paint with thin sectors. Only `>> 4` of the light matters to the drawing (Lesson 25), but planes compare the full byte.
- **No padding bytes.** Vanilla's `visplane_t` has a pad byte either side of `top[]` so `R_MakeSpans` can read `top[minx−1]` and `top[maxx+1]` safely. Our arrays are exactly `viewwidth`; Lesson 27 deals with the edges.
- **The fill is ours, not vanilla's.** Vanilla never clears the screen: walls and planes together cover every pixel, which is what the no-gaps test proves. Where they don't (a missing texture), you get the "hall of mirrors" smear of the last frame.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/planes.ts#Visplanes.findPlane` | `R_FindPlane` (r_plane.c) |
| `src/core/render/planes.ts#Visplanes.checkPlane` | `R_CheckPlane` (r_plane.c) |
| `src/core/render/planes.ts#Visplanes.clear` | `R_ClearPlanes` (r_plane.c), the plane half; `ColumnClips#clear` is the clip half |
| `src/core/render/planes.ts#Visplane` | `visplane_t` (r_defs.h) |
| `MAXVISPLANES`, `SKYFLATNAME` | the same names (r_plane.c, r_sky.h) |
| `src/core/render/planes.ts#SegPlanes` | `floorplane`, `ceilingplane` (r_plane.c globals) |
| `Renderer#renderFrame`, per subsector | the `R_FindPlane` calls in `R_Subsector` (r_bsp.c) |
| `src/core/render/walls.ts#storeWallRange` | `markfloor`/`markceiling` view-plane checks and `R_CheckPlane` calls in `R_StoreWallRange` (r_segs.c) |
| `src/core/render/walls.ts#renderSegLoop` | the `markceiling`/`markfloor` blocks of `R_RenderSegLoop` (r_segs.c) |
| `src/core/render/debugViews.ts#drawVisplanes` | stands where `R_DrawPlanes` (r_plane.c) will go in Lesson 27 |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=3d&planes=1 (or press L in the 3D view) and walk around MAP01
npm test -- src/core/render/planes.test.ts src/core/render/walls.test.ts src/core/render/Renderer
npx playwright test e2e/visplanes.spec.ts   # checks shell = core, saves the screenshots
```

The MAP01 start, 44 planes. Compare with `img/25-lighting-start.png`: every black gap is now a coloured plane. The big red floor in front is the start room's; the strips beyond are the corridor's floors and ceilings, each step and light change a plane of its own. The gauge shows 44 slots used, 84 to spare.

![MAP01 start, visplanes filled](img/26-visplanes-start.png)

A busy spot (600, 400), facing south-east: 80 planes for 52 surfaces. The vertical seams in the red floor and green ceiling are splits of one surface.

![A busy view, 80 visplanes](img/26-visplanes-busy.png)

## Quiz (optional)

1. Why does Doom work out floors from the gaps between walls, instead of projecting each sector's floor polygon onto the screen?
   <details><summary>Answer</summary>Projecting and clipping polygons costs a lot of maths per frame, and most of each floor is hidden behind walls anyway. The walls are drawn first, front to back, and each column already knows where the nearest wall's top and bottom edges are and which rows are still open. Whatever is open above a wall's top edge must be the ceiling of the room you're looking across, and below its bottom edge the floor. So the floor's shape costs two byte writes per column, and it's exactly the visible part.</details>
2. A plane stores one `top[x]`/`bottom[x]` per column. What would go wrong if `checkPlane` didn't split, and a second wall just overwrote a column already marked?
   <details><summary>Answer</summary>The first strip would be lost: if the same floor shows twice in one column (in front of a raised platform and again behind it), only the second strip would be drawn, and the first would be a gap (in vanilla, a smear of the previous frame). Splitting gives the second strip a plane of its own.</details>
3. Two rooms have the same floor height and flat, but one has light 144 and the other 160. How many planes do their floors need, and why can't they share?
   <details><summary>Answer</summary>Two. A plane is drawn with one light level (Lesson 27 picks colormaps by its light and each row's distance), so the light is part of its identity, alongside height (which sets the texture's perspective) and flat. Only the sky ignores height and light, so all skies share one plane.</details>
4. Freedoom's MAP01 views use at most 74–80 planes. What happens in vanilla when a view needs 129, and why does it crash rather than just drawing less?
   <details><summary>Answer</summary>`visplanes` is a fixed array of 128. `R_FindPlane` quits with "R_FindPlane: no more visplanes"; `R_CheckPlane` doesn't check at all and writes past the array, and `R_DrawPlanes` quits with "visplane overflow". It's a 1993 memory trade-off: each plane is ~650 bytes, and id sized the array for their own maps rather than paying for bounds handling. Splits make it worse, since one surface can need many planes.</details>
5. You stand on a ledge, eyes at 141, looking down into a room whose ceiling is at 128. Why does the renderer neither find nor mark that room's ceiling plane, and what fills those rows instead?
   <details><summary>Answer</summary>A ceiling below the eye is seen from above: its visible side faces down, away from you, so it can't be on screen (`R_Subsector` doesn't find it, and `markceiling` is turned off). Those rows show whatever is beyond: walls further back, or other surfaces that do face you. The exception is the sky, which is marked anyway.</details>

## Further reading
- linuxdoom-1.10: r_plane.c (`R_ClearPlanes`, `R_FindPlane`, `R_CheckPlane`, `R_DrawPlanes`), r_bsp.c (`R_Subsector`), r_segs.c (`markfloor`, `markceiling` in `R_StoreWallRange` and `R_RenderSegLoop`), r_defs.h (`visplane_t`).
- Doom Wiki: [Visplane](https://doomwiki.org/wiki/Visplane), [Visplane overflow](https://doomwiki.org/wiki/Visplane_overflow).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the visplanes section of the renderer chapter.

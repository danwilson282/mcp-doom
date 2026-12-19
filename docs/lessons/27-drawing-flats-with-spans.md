# Lesson 27: Drawing flats with spans

**Goal:** Texture floors and ceilings by converting visplane columns into horizontal spans.
**Branch:** lesson/27-drawing-flats-with-spans · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d> and walk around MAP01. Floors and ceilings are textured with the WAD's flats and lit like the walls (darker with distance and in dim rooms). Walk and the floor pattern slides under you; turn and it swings round, staying fixed to the map. `npm run test:e2e` checks the shell's frame against core by hash and saves `docs/lessons/img/27-flats-*.png`. The sky is still black until Lesson 28.

## In plain English

Lesson 26 worked out *where* each floor and ceiling shows on screen: for each screen column, which strip of rows belongs to which floor. Now we paint them. Picture a photo of a tiled kitchen floor: the tiles shrink towards the horizon, but along any one row of the photo they're all the same size. That's because everything on one row of the picture is the same distance from the camera. So the engine paints floors in horizontal strips ("spans"), one screen row at a time. For each strip it works out the distance once, then every pixel is "take one step across the tile pattern and look up its colour". Painting floors down the screen instead, like walls, would need a fresh division for every pixel, which a 1993 PC couldn't afford. Floors are tiles 64 units square that repeat forever and are pinned to the map, so as you walk they slide under you and as you turn they swing round.

## Key concepts

- **Flat:** a floor or ceiling texture: exactly 64×64 raw palette bytes (4096), no header, stored between the `F_START` and `F_END` markers. A sector names its floor and ceiling flats.
- **Span:** one horizontal run of pixels on one screen row, `x1..x2` on row `y`, all on the same plane. Floors are drawn as spans, walls as columns.
- **Constant distance along a row:** for a horizontal surface and a level view, every pixel on one screen row is the same distance in front of the eye. So one row = one distance = one light level = one texture step.
- **`R_MakeSpans`:** visplanes are stored as columns (`top[x]`, `bottom[x]`); this turns them into rows by walking left to right and noting where each row's run starts (`spanstart[y]`) and ends.
- **`R_MapPlane`:** one span's maths. `distance = planeheight × yslope[y]`; the texture position at the span's left end comes from the ray angle (`xtoviewangle`) and its length (`distscale`); the texture step per pixel is `distance × basexscale / baseyscale`. Light comes from `zlight[band][distance >> 20]`.
- **`R_DrawSpan`:** the inner loop: per pixel, look up the flat at `(x & 63, y & 63)` through the colormap, then step `xfrac`, `yfrac`. The `& 63` makes every flat tile across the whole map.

## The problem

A wall column is easy: all its pixels are the same distance away (the wall is upright), so one scale covers the column. A floor is the opposite: going *down* a column, the floor gets nearer with every row, so its texture scale changes per pixel, a divide each time, and in 1993 a divide cost dozens of cycles on a 386 with no maths coprocessor. But going *across* a row, the floor's distance never changes. Turn the floor on its side and the problem becomes the wall problem: per row, one multiply for the distance, then add-and-look-up per pixel. The price is converting the plane from columns (how the walls left it) into rows, which `R_MakeSpans` does as it goes, with no extra memory beyond one start position per row.

## The idea

From visplane to pixels: per plane, per column, rows open and close; each closed row is one span.

```mermaid
flowchart LR
  VP["visplane<br/>top[x], bottom[x]<br/>per column"] --> MS["R_MakeSpans<br/>column x vs x−1:<br/>rows that end → spans<br/>rows that begin → spanstart[y]"]
  MS --> MP["R_MapPlane(y, x1, x2)<br/>distance = height × yslope[y]<br/>start xfrac/yfrac, steps,<br/>colormap = zlight[distance]"]
  MP --> DS["R_DrawSpan<br/>per pixel: flat[(y&63)·64 + (x&63)]<br/>through the colormap"]
  DS --> FB["framebuffer row y,<br/>columns x1..x2"]
```

Call order in a frame: planes are drawn after all the walls.

```mermaid
sequenceDiagram
  participant F as renderFrame
  participant B as BSP walk + walls
  participant D as R_DrawPlanes
  participant M as R_MakeSpans
  participant P as R_MapPlane
  participant S as R_DrawSpan
  F->>B: walls, marking visplanes (Lessons 19–26)
  F->>D: drawPlanes
  loop each visplane (sky: Lesson 28)
    D->>D: flat, planeheight = |height − viewz|, zlight row
    loop x = minx .. maxx+1
      D->>M: column x−1's rows vs column x's rows
      M->>P: each row that just ended: span y, spanstart[y]..x−1
      P->>S: xfrac, yfrac, steps, colormap
    end
  end
```

Why one row is one distance: side view of the eye, the screen and the floor.

```
 eye ●───────────────────────────── row centery (horizon: distance ∞)
      ╲  ╲
       ╲    ╲  ← rays through rows further below centre
 screen ║      ╲   hit the floor nearer
        ║╲        ╲
        ║  ╲         ╲
 floor ═╧════╧═══════════╧══════   distance = planeheight × (focal / rows below centre)
             near        far       = planeheight × yslope[y]
```

## Plan

- [x] 1. `flats.ts`: load flats between `F_START`/`F_END`, look them up by name (`R_InitFlats`, `R_FlatNumForName`)
- [x] 2. `drawSpan.ts`: `R_DrawSpan`, 64×64 wrapping, through a colormap
- [x] 3. Plane tables: `yslope`, `distscale` (in `initViewTables`) and `zlight` (in `initLightTables`)
- [x] 4. `mapPlane`: distance, start position, steps and colormap for a row; moving and turning scroll the texture with the map
- [x] 5. `makeSpans` + `drawPlanes`: columns into spans; the `Renderer` draws planes after walls; synthetic and real-map tests
- [x] 6. Shell and e2e: flats in the 3D view, screenshots

## What we built

### `src/core/render/flats.ts`: the floor tiles (tests: `flats.test.ts`, `flats.freedoom.test.ts`)
A catalogue of every floor and ceiling texture in the WAD. A flat is just 4096 bytes of palette indices (64 × 64, row by row) with no header, so "loading" one is handing back a view of its lump.

- **`loadFlats(wad)`** = `R_InitFlats`: everything between `F_START` and `F_END` (`lumpsBetween` from Lesson 04), numbered from 0. Flat *n* is lump `firstflat + n`, as in vanilla, so animated flats (Lesson 39) can cycle through consecutive numbers.
- **`Flats#checkNumForName` / `numForName`** = `R_FlatNumForName`: case-insensitive, last duplicate wins (a `Map`), −1 or a throw when missing.
- **`Flats#flat(n)`**: the 4096 bytes, cached. Sub-markers in the range (`F1_START` …) are numbered flats with no data, so a short lump is padded with 0 rather than read past.

Tests (9): numbering including sub-markers, lookups, reading the right lump, padding, last-wins, missing markers; freedoom2 has 246 entries (6 sub-markers), every real flat is exactly 4096 bytes, and every flat every map names exists.

### `src/core/render/drawSpan.ts`: the floors' inner loop (test: `drawSpan.test.ts`)
Paints one horizontal strip. Our `R_DrawSpan`, the row-wise twin of `R_DrawColumn`:
```ts
const spot = ((yfrac >> (16 - 6)) & (63 * 64)) + ((xfrac >> 16) & 63);
pixels[dest++] = colormap[source[spot]!]!;
xfrac = (xfrac + xstep) | 0;
yfrac = (yfrac + ystep) | 0;
```
`(yfrac >> 10) & 0xfc0` is "flat row × 64" in one shift and mask; `& 63` on both axes tiles the flat across the whole map. `SpanDraw` stands for vanilla's `ds_*` globals.

Tests (5): unit steps read consecutive texels; wrap at 64 (negative positions too); `yfrac` picks the row; fractional steps in both directions; only `x1..x2` of row `y` is written, through the colormap.

### `src/core/render/view.ts`: `yslope` and `distscale` (test: `view.test.ts`)
Two tables `R_ExecuteSetViewSize` builds once per screen size:
- **`yslope[y]`**: a plane 1 unit from the eye, seen through row y, is `yslope[y]` away: `(viewwidth / 2) / |y − viewheight / 2 + ½|`. The ½ measures each row at its middle and keeps the rows by the horizon from dividing by 0. Row 0 is 1.916; the rows next to the horizon 320.
- **`distscale[x]`**: `1 / cos(xtoviewangle[x])`: a ray off to the side travels further for the same distance ahead (√2 at the edges).

### `src/core/render/lighting.ts`: `zlight` (test: `lighting.test.ts`)
- **`zlight[band][step]`** (`R_InitLightTables`): 16 bands × 128 distance steps of 16 units (`distance >> LIGHTZSHIFT`, 20). Each entry runs the scale a wall would have at that distance through the same start map and slope as `scalelight`, so floors fade like walls: 160 units away in band 10 is map 13 for a floor, 12 for a wall.
- **`planeLights(tables, light, extralight)`**: a plane's row of `zlight`. No fake contrast for planes.
- **`spanColormap(row, distance)`**: a span's colormap number, capped at step 127.

### `src/core/render/planes.ts`: drawing visplanes (test: `planes.test.ts`)
- **`PlaneMapper`** = `R_MapPlane` and its globals. `startFrame(view)` is the half of `R_ClearPlanes` that forgets cached rows and works out `basexscale`/`baseyscale` (one screen column at distance 1, as a step across the flat, pointing screen-right). `setPlane(planeheight, zlightRow, flat)` sets up a plane. `mapPlane(y, x1, x2)` returns the span to draw:
  ```ts
  distance = FixedMul(this.planeheight, tables.yslope[y]);      // cached per row
  ds.xstep = FixedMul(distance, this.basexscale);
  const length = FixedMul(distance, tables.distscale[x1]);
  ds.xfrac = (view.viewx + FixedMul(finecosine[angle], length)) | 0;
  ds.yfrac = (-view.viewy - FixedMul(finesine[angle], length)) | 0;  // flat rows run south
  ```
  It also holds `spanstart` (one start column per row) for `makeSpans`.
- **`makeSpans(x, t1, b1, t2, b2, spanstart, mapPlane)`** = `R_MakeSpans`: compares column x−1's rows with column x's. Rows that ended become spans; rows that began note x.
- **`planeSpans(plane, spanstart, mapPlane)`**: the `for (x = minx; x <= maxx + 1; x++)` loop of `R_DrawPlanes`, treating the columns either side of the plane as empty.
- **`drawPlanes(fb, visplanes, mapper, flats, view, extralight)`** = `R_DrawPlanes`: for each non-empty, non-sky plane with a known flat: `planeheight = |height − viewz|`, its light row, then every span through `drawSpan`.

Tests (+16 on Lesson 26's 11): `mapPlane` facing east at the bottom row (78.6 units ahead, 0.49 units per column); every pixel shows the floor point its eye ray hits, from four places and facings and four rows (worked out with ordinary trig in the test); walking 64 units moves the texture exactly one flat; a quarter turn swaps the steps; a ceiling above looks like a floor the same distance below; the row cache; light by distance; full bright without COLORMAP. `makeSpans`: ending rows, starting rows, empty columns, non-overlapping runs. `planeSpans`: a rectangle, a perspective wedge, every marked pixel exactly once in a jagged plane with a gap, an empty plane.

### `src/core/render/Renderer.ts` (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
- `new Renderer(tables, textures, colormaps, flats)`: the new `flats` (null leaves floors black, as before). `renderer.planeMapper` lives as long as the renderer, its `startFrame` runs with the clips' `clear`, and `drawPlanes` runs after the BSP walk, where vanilla's `R_RenderPlayerView` calls `R_DrawPlanes`. The `visplanes` debug fill still wins when asked for.
- Synthetic (5): column 160 reads ceiling flat / wall / east floor / riser / west floor with no black left; a floor pixel shows the flat column its ray lands on; stand-in colormaps show nearer rows brighter; the debug fill; a missing flat draws nothing.
- Real WAD (2): MAP01's start leaves the walls untouched, fills everything but the sky, and is pinned by hash; all 32 maps at 8 facings have no gap outside the sky.

### Shell and e2e (test: `e2e/flats.spec.ts`)
- `main.ts` loads the flats with the textures (`loadFloorFlats`) and hands them to the renderer; a WAD without `F_START`/`F_END` notes it in the status line.
- The spec checks the shell against core by hash at the start, turned 45°, and Lesson 26's busy spot (saving `27-flats-*.png`), and after walking 32 and 64 units.
- The older 3D specs now render with flats in core too; `lighting.spec` no longer re-saves Lesson 25's screenshots.

## Gotchas & vanilla quirks

- **Flats are pinned to a world grid.** `& 63` on the absolute map position means every flat's edges fall on multiples of 64 map units. Mappers align rooms to the grid so floor patterns line up; a room off the grid shows tiles cut in odd places. (You can't offset or rotate a flat in vanilla.)
- **`yfrac` is minus map y.** Flat rows go down the image, map y goes up (north). Vanilla negates `viewy` and the sine term, so north on the automap is the top of the flat.
- **The steps assume a focal length of exactly 160.** `basexscale` divides by `centerxfrac`, while `xtoviewangle` was built with the true focal length (159.88) and rounded to whole fine angles. The texel under the far end of a long span drifts by up to about one pixel's footprint (7 units at 970 units away, where one pixel covers 6 units). Vanilla does the same, and you can't see it. The geometry test allows for it.
- **Some flats have real black.** Freedoom's `CEIL4_3` has 1363 texels of palette index 0, so "no black pixel" can't be the coverage test with real flats. The real-WAD test draws through stand-in colormaps that turn 0 into 1.
- **`cachedheight` 0 means "not cached".** A plane exactly at eye height (`planeheight` 0) would read stale cached rows. It never happens: such planes face away and are never marked.
- **Edge padding.** Vanilla writes `0xff` to `top[minx − 1]` and `top[maxx + 1]`, using a pad byte either side of the array (which `minx − 1 = −1` needs). Our arrays are exactly `viewwidth`, so `planeSpans` treats those columns as empty instead.
- **Sky planes are skipped.** Vanilla draws the sky here, as columns, not spans (Lesson 28); until then sky stays black. We still clear the view to black first; vanilla doesn't need to, since walls, flats and sky cover every pixel.
- **Missing flats draw nothing.** Vanilla quits at level load (`R_FlatNumForName: %s not found`); we leave that plane black.
- **Flats are looked up by name at draw time.** Vanilla resolves names to numbers at load and keys visplanes by number. We keep names (picking the same planes) and look the number up per plane per frame, a `Map` lookup. Vanilla's `flattranslation` (animation) is applied at the same spot, so Lesson 39 hooks in here.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/flats.ts#loadFlats` | `R_InitFlats` (r_data.c) |
| `src/core/render/flats.ts#Flats.numForName` | `R_FlatNumForName` (r_data.c) |
| `src/core/render/drawSpan.ts#drawSpan`, `SpanDraw` | `R_DrawSpan`, the `ds_*` globals (r_draw.c) |
| `src/core/render/view.ts#initViewTables` (`yslope`, `distscale`) | the planes part of `R_ExecuteSetViewSize` (r_main.c) |
| `src/core/render/lighting.ts#initLightTables` (`zlight`), `MAXLIGHTZ`, `LIGHTZSHIFT` | `R_InitLightTables` (r_main.c), r_main.h |
| `src/core/render/lighting.ts#planeLights` | the `planezlight` lines of `R_DrawPlanes` (r_plane.c) |
| `src/core/render/lighting.ts#spanColormap` | the `ds_colormap` lines of `R_MapPlane` (r_plane.c) |
| `src/core/render/planes.ts#PlaneMapper.startFrame` | `basexscale`/`baseyscale` and `cachedheight` in `R_ClearPlanes` (r_plane.c) |
| `src/core/render/planes.ts#PlaneMapper.mapPlane` | `R_MapPlane` (r_plane.c) |
| `src/core/render/planes.ts#makeSpans` | `R_MakeSpans` (r_plane.c) |
| `src/core/render/planes.ts#planeSpans` | the column loop of `R_DrawPlanes` (r_plane.c) |
| `src/core/render/planes.ts#drawPlanes` | `R_DrawPlanes` (r_plane.c), minus the sky branch |
| `Renderer#renderFrame`, after the walk | the `R_DrawPlanes` call in `R_RenderPlayerView` (r_main.c) |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=3d and walk around MAP01 (arrows; L still shows the visplane debug fill)
npm test -- src/core/render/flats src/core/render/drawSpan src/core/render/planes.test.ts src/core/render/Renderer
npx playwright test e2e/flats.spec.ts   # checks shell = core, saves the screenshots
```

The MAP01 start. Compare with `img/26-visplanes-start.png`: the red floor plane is now tiled, its rows shrinking towards the horizon and darkening with distance. The black strips are the sky (Lesson 28).

![MAP01 start, textured floors and ceilings](img/27-flats-start.png)

The same spot turned 45° left. The tile grid now runs diagonally across the screen: the floor stayed fixed to the map while the view turned.

![Turned 45 degrees: the floor grid runs diagonally](img/27-flats-turned.png)

Lesson 26's busy spot, 80 visplanes. The vertical seams the debug colours showed are gone: split pieces of one surface draw the same flat at the same height and light, so they join up exactly.

![The busy view, textured](img/27-flats-busy.png)

## Quiz (optional)

1. Walls are drawn in columns, floors in rows. Why can't floors be drawn in columns too?
   <details><summary>Answer</summary>Going down a screen column, a floor gets nearer with every row, so its texture scale changes per pixel: a divide per pixel, slow on a 386. A wall is upright, so all of a wall column is one distance (one scale per column). For a level floor and an upright viewer, it's a screen *row* that's all one distance: one multiply for the row (`planeheight × yslope[y]`), then an add per pixel. Drawing in rows turns the floor into the easy case.</details>
2. `R_MakeSpans` turns columns into rows using only `spanstart[y]`, one number per screen row. How can that be enough, when a row may hold several spans of the same plane?
   <details><summary>Answer</summary>The plane is walked left to right, and a plane covers at most one run of rows per column (that's what `R_CheckPlane` guarantees). A row's span starts when the row first appears in a column and ends the first column it's missing from; at that moment it's drawn, and `spanstart[y]` is free for the next span on that row. Spans on one row never overlap in time, so one slot per row is enough.</details>
3. You walk 64 units east. Why does the floor texture end up looking the same under you, and what would you see if `R_DrawSpan` didn't mask with `& 63`?
   <details><summary>Answer</summary>`xfrac` starts at `viewx + …`, so walking 64 units adds exactly 64 to every texel position, and `& 63` wraps that back to the same texel: the pattern is fixed to a 64-unit world grid and slides under you. Without the mask the texel index would run off the 4096-byte flat into whatever memory follows (garbage colours), since the flat only covers one 64 × 64 square.</details>
4. A room has the same flat on its floor (height 0) and ceiling (height 128), the same light, and your eyes are at 41. Compare row 160 of the floor with its mirror image, row 7, on the ceiling (both 76.5 rows from the horizon). Which shows the tiles bigger, and which is darker?
   <details><summary>Answer</summary>Mirror rows have the same `yslope`, so only `planeheight = |height − viewz|` differs: 41 for the floor, 87 for the ceiling. The ceiling's row is about twice as far away (87 × 2.09 ≈ 182 units against 86), so its step per pixel (`distance × basexscale`) is twice as big: each pixel skips more texels and the ceiling tiles look half the size. It's also darker, since `zlight` picks by distance. The floor row, nearer, shows bigger, brighter tiles.</details>
5. Lesson 26's busy view showed one floor split into nine visplanes. Why do the seams vanish now?
   <details><summary>Answer</summary>A split copy has the same height, flat and light as the original; only its columns differ. Every span's texture position comes from the world (`viewx`, the ray, the distance), not from the plane, so neighbouring pieces compute exactly the texel the other would have at the seam. Splits cost time and plane slots (and in vanilla, risk overflow), but they're invisible.</details>

## Further reading
- linuxdoom-1.10: r_plane.c (`R_MakeSpans`, `R_MapPlane`, `R_DrawPlanes`, `R_ClearPlanes`), r_main.c (`R_ExecuteSetViewSize`: `yslope`, `distscale`; `R_InitLightTables`: `zlight`), r_draw.c (`R_DrawSpan`), r_data.c (`R_InitFlats`, `R_FlatNumForName`).
- Doom Wiki: [Flat](https://doomwiki.org/wiki/Flat).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the visplanes and spans section of the renderer chapter.

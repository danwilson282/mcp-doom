# Lesson 24: Textured walls

**Goal:** Draw walls with correctly mapped, aligned textures.
**Branch:** lesson/24-textured-walls · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d>. MAP01's walls show their real textures instead of flat colours: brick and metal that shrink with distance, door tracks that stay put beside a door, and step faces whose pattern lines up from one step to the next. `npm run test:e2e` checks the shell's frame against core by hash at fixed MAP01 views and saves `docs/lessons/img/24-textured-*.png`.

## In plain English

Until now every wall has been painted one flat colour. Now each wall gets its picture (the textures we glued together in Lesson 23). For every screen column of a wall we answer two questions: *which column of the picture belongs here* (how far along the wall this column is looking), and *how fast to move down that picture column* as we paint the screen pixels (a far wall squeezes the picture into fewer pixels, a near one stretches it). It's like wallpapering a corridor seen in perspective: the roll is the same everywhere, but each strip has to be cut from the right place on the roll and shrunk by the right amount. Then there's alignment: does the wallpaper hang from the ceiling or stand on the floor? Each wall piece has a rule (and the map can flip it per line), so stairs line up step after step, and a door's picture rises with the door while the frame beside it stays still.

## Key concepts

- **Texture column (`texturecolumn`):** which column of the texture a screen column shows: the distance along the wall to where that screen column's ray hits it, plus the sidedef's horizontal offset.
- **`rw_offset`:** the distance along the wall's line from the foot of the perpendicular (the wall point closest to the viewer) to v1, plus offsets. One per wall; each column then subtracts `tan(angle) × distance`.
- **Inverse scale (`dc_iscale`):** texture pixels per screen pixel, `1 / scale`. Stepping down the texture by this much per screen row stretches or squeezes it to the wall's height on screen.
- **`dc_texturemid`:** which texture row sits at the screen's centre row (eye level). Every other row is worked out from it.
- **`R_DrawColumn`:** the innermost loop of the whole renderer: copy one vertical run of texture pixels to the screen, one add per pixel.
- **Pegging:** whether a texture hangs from the top of its wall piece or stands on the bottom. The `ML_DONTPEGTOP` / `ML_DONTPEGBOTTOM` line flags change the default ("unpegged"), which is how door tracks and doors stay aligned when doors move.
- **Texture offsets:** a sidedef's `textureoffset` (sideways) and `rowoffset` (up and down) shift its textures.
- **Vertical wrap:** vanilla masks the texture row with `& 127`, so textures repeat every 128 rows.

## The problem

A 486 has no floating-point unit worth using and a divide costs about 40 cycles. The screen has 320 × 168 = 53,760 wall pixels to fill 35 times a second, so the per-pixel work has to be close to nothing: a shift, a mask, two table lookups and an add. Everything else is hoisted out: per wall, one distance and one offset; per column, one tangent lookup and multiply for the texture column, and one divide (`1 / scale`); per pixel, just stepping. That's only possible because Doom's walls are perfectly vertical: down a screen column, depth doesn't change, so the texture steps evenly (no perspective correction needed). Floors don't have that luxury, which is why they're drawn in rows (Lesson 27).

## The idea

Per wall, per column, per pixel: what's worked out where.

```mermaid
flowchart TD
  W["R_StoreWallRange (once per wall)<br/>rw_distance, rw_offset, rw_centerangle,<br/>texturemid per piece (pegging + rowoffset)"]
  C["R_RenderSegLoop (once per column)<br/>texturecolumn = rw_offset − tan(angle) × rw_distance<br/>iscale = 1 / scale"]
  P["R_DrawColumn (once per pixel)<br/>pixel = colormap[source[(frac >> 16) & 127]]<br/>frac += iscale"]
  T["Textures.getTextureColumn(tex, texturecolumn)<br/>(Lesson 23)"]
  W --> C
  C --> T
  T --> P
  C --> P
```

Top view: the texture column for screen column x.

```mermaid
flowchart LR
  V["viewer"] -->|"rw_distance (perpendicular)"| F["foot of the<br/>perpendicular"]
  F -->|"rw_offset: along the wall to v1, negated"| V1["v1"]
  V -->|"ray for column x, at angle a<br/>off the wall's normal"| H["hit point"]
  F -->|"tan(a) × rw_distance"| H
```

So `texturecolumn = rw_offset − tan(a) × rw_distance`: how far the hit point is along the wall from v1 (plus the seg's and sidedef's offsets).

Pegging, for the three wall pieces (side view; `T` marks where the texture's top row goes):

```
 one-sided (mid)            upper (above an opening)       lower (below an opening)
 default: T at ceiling      default: T bottom at back      default: T at back floor
 DONTPEGBOTTOM: texture     ceiling (it hangs up from it)  DONTPEGBOTTOM: T at front
 bottom on the floor        DONTPEGTOP: T at ceiling       ceiling (as if the lower
                                                           were part of a whole wall)
```

## Plan

- [x] 1. `drawColumn` (`R_DrawColumn`): a synthetic column through a colormap, stepping, `texturemid`, the `& 127` wrap
- [x] 2. Texture columns: `rw_offset`, `rw_centerangle` and per-column `texturecolumn` and `iscale` in `walls.ts`
- [x] 3. Pegging: `texturemid` for mid, upper and lower pieces, with `ML_DONTPEGTOP` / `ML_DONTPEGBOTTOM` and `rowoffset`
- [x] 4. `Renderer` draws textured columns (synthetic textured map, exact pixels)
- [x] 5. Real MAP01: hashes at fixed views, the shell's 3D view textured, e2e spec and screenshots

## What we built

### `src/core/render/drawColumn.ts`: the innermost loop (test: `drawColumn.test.ts`)
Paints one strip of a picture onto one screen column, stretched or squeezed to fit. Our `R_DrawColumn` (r_draw.c), the hottest loop in the engine (vanilla had it in hand-written assembly).

- **`ColumnDraw`** holds what vanilla keeps in the `dc_*` globals: `x`, `yl`, `yh`, `centery`, `iscale`, `texturemid`, `source` (the texture column) and `colormap`. The renderer reuses one object for every column, so nothing is allocated per column.
- **`drawColumn(fb, dc)`** starts from eye level and walks to the first row, then does one shift, mask, two lookups, a store and an add per pixel:
  ```ts
  let frac = (dc.texturemid + Math.imul(dc.yl - dc.centery, iscale)) | 0;
  do {
    pixels[dest] = colormap[source[(frac >> FRACBITS) & 127]!]!;
    dest += width;
    frac = (frac + iscale) | 0;
  } while (count--);
  ```
- **`IDENTITY_COLORMAP`** changes nothing. Every wall uses it until lighting arrives (Lesson 25).

The tests (7): scale 1, `texturemid` at eye level, squeeze and stretch (`iscale` 2 and ½), the colormap, the `& 127` wrap above and below, `yh < yl`, and the C-style overflow of `(yl − centery) × iscale`.

### `src/core/render/walls.ts`: where each texture goes (test: `walls.test.ts`)
`R_StoreWallRange` and `R_RenderSegLoop` (r_segs.c) now do their texture work.

- **Texture numbers.** `storeWallRange` takes a `WallTextures` (`checkNumForName`, `textureHeight`), which `Textures` already is. Pieces are texture numbers now (`midtexture`, `toptexture`, `bottomtexture`; 0 = none), like vanilla. **`UNTEXTURED`** stands in when there are no textures: every named texture is number 1, 128 tall.
- **`rw_offset`, once per wall.** `SegDistance` now keeps `hyp` (the distance to v1). The distance from the foot of the perpendicular to v1 is `hyp × sin(angle between them)`, signed by which side of the foot v1 is on, plus the sidedef's `textureoffset` and the seg's `offset` (where it starts along its linedef):
  ```ts
  offset = FixedMul(dist.hyp, finesine[offsetangle >>> ANGLETOFINESHIFT]!);
  if (((dist.normalangle - rwAngle1) >>> 0) < ANG180) offset = -offset;
  offset = (offset + seg.sidedef.textureoffset + seg.offset) | 0;
  centerangle = (ANG90 + view.viewangle - dist.normalangle) >>> 0;
  ```
- **Pegging, once per wall:** `midtexturemid`, `toptexturemid`, `bottomtexturemid`, each the texture row at eye level, from the rules in the table under **The idea**, plus `rowoffset`.
- **Per column (`renderSegLoop`):** the scale now steps across the wall (`rw_scale += rw_scalestep`), and each column gets its texture column and inverse scale:
  ```ts
  tex.texturecolumn = (wall.offset - FixedMul(finetangent[angle]!, wall.distance)) >> FRACBITS;
  tex.iscale = Math.floor(0xffffffff / scale);
  ```
  The draw callback gets a `WallColumnTexture` (`texture`, `texturecolumn`, `iscale`, `texturemid`) alongside the rows. One object is reused for every column.

New tests (12): texture columns against floating-point geometry, square-on and with v1 beyond the foot (negative `rw_offset`), `seg.offset` + `textureoffset` shifting every column, `iscale` = 1/scale stepped across a slanted wall; then pegging for each piece and flag, `rowoffset`, and the sky-hack quirk. The older tests pass `UNTEXTURED`.

### `src/core/render/textures.ts` (tests: `textures.test.ts`)
- **`textureHeight(tex)`**: the height in map units, fixed (vanilla's `textureheight[]`). Pegging needs it.
- **`checkNumForName`** now uses a name → number `Map`, built backwards so the first of two same-named textures wins, as vanilla's search does. The renderer looks a name up for every seg it draws; scanning 963 textures each time would add up.

### `src/core/render/Renderer.ts` (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
- `new Renderer(tables, textures)`; `renderer.textures` can be swapped when a WAD loads. With textures, each column fetches `textures.getTextureColumn(texture, texturecolumn)` and calls `drawColumn`; without them, the old flat debug colours.
- Synthetic tests (5) use two diagnostic textures, ROWS (each pixel is its row + 1) and COLS (129 + its column), on the two-room map: texture row 87 exactly at eye level and 0.4 rows per pixel, columns running along the wall and repeating every 64, a riser starting at texture row 0, `ML_DONTPEGBOTTOM` on the linedef, and the untextured fallback.
- Real-WAD tests (2): every texture any sidedef names on all 32 maps exists, and the textured MAP01 start frame claims the same columns as the flat one and is pinned by hash.

### Shell and e2e (test: `e2e/textured.spec.ts`)
- `main.ts` hands the WAD's textures to the renderer when it loads them (and null if the WAD has none).
- `textured.spec.ts` stands at three MAP01 spots, checks the shell's frame against core by hash, saves `24-textured-*.png`, and checks textures change the frame.
- `walls`, `occlusion`, `perspective` and `portals` specs now render with textures in Node too, so they still match the shell; `portals.spec` no longer re-saves Lesson 22's flat-coloured screenshots.

## Gotchas & vanilla quirks

- **Texture columns truncate.** `>> FRACBITS` rounds down, and the trig tables are sampled at the middle of each fine angle, so a column can be a texel off where floating-point maths would put it. Vanilla is the same; the tests compare within a texel.
- **`texturemid` is "the texture row at eye level".** All the pegging rules come down to choosing which world height has texture row 0: `texturemid` is that height minus `viewz`. Everything else is worked out from eye level, which is why `drawColumn` starts there and walks out to `yl`.
- **Lowers peg to the back floor by default**, so every stair riser shows the top of its texture. With `ML_DONTPEGBOTTOM`, a lower is aligned with the ceiling instead, as if it were the bottom part of one tall wall.
- **Uppers peg to the back ceiling plus the texture's height by default**, so they hang *up* from the opening: when a door's ceiling rises, its texture rises with it. `ML_DONTPEGTOP` hangs them from the front ceiling (a window's frame that should line up with the wall around it).
- **One-sided walls with `ML_DONTPEGBOTTOM`** stand on the floor. Door tracks use it: they belong to the door sector, whose floor never moves.
- **VANILLA QUIRK: `& 127`.** `R_DrawColumn` wraps every texture at 128 rows. A texture taller than 128 repeats its top 128; one shorter than 128 drawn taller than itself reads past its own column ("tutti-frutti" garbage in vanilla). We read `undefined` there, which a `Uint8Array` stores as 0 (black). Source ports later replaced the mask with `& heightmask`.
- **VANILLA QUIRK: the sky hack changes pegging.** Under two sky ceilings `worldtop` has already been lowered to the back ceiling, so an unpegged lower hangs from there.
- **Unknown texture names draw nothing.** Vanilla quits at load (`R_TextureNumForName`); we treat the name as `-`. Freedoom2 has none (tested).
- **Still full bright.** Every wall uses `IDENTITY_COLORMAP` until Lesson 25 adds light levels and fading with distance. Floors and ceilings are still black until Lessons 26–28.
- **Masked middle textures** (grates and fences on two-sided lines) aren't drawn yet: they're drawn after everything else, with sprites, in Lesson 31.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/drawColumn.ts#drawColumn` | `R_DrawColumn` (r_draw.c) |
| `src/core/render/walls.ts#storeWallRange` | `R_StoreWallRange` (r_segs.c): `rw_offset`, `rw_*texturemid` |
| `src/core/render/walls.ts#renderSegLoop` | `R_RenderSegLoop` (r_segs.c): `texturecolumn`, `dc_iscale`, `rw_scale += rw_scalestep` |
| `ColumnDraw` | the `dc_*` globals (r_draw.c) |
| `WallRange#offset` / `#centerangle` | `rw_offset`, `rw_centerangle` (r_segs.c) |
| `WallRange#midtexturemid` / `#toptexturemid` / `#bottomtexturemid` | `rw_midtexturemid`, `rw_toptexturemid`, `rw_bottomtexturemid` (r_segs.c) |
| `Textures#textureHeight` | `textureheight[]` (r_data.c) |
| `IDENTITY_COLORMAP` | none: stands in for `walllights[]` until Lesson 25 |
| `UNTEXTURED` | none: our stand-in for drawing without textures |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=3d and walk around MAP01
npm test -- src/core/render/drawColumn.test.ts src/core/render/walls.test.ts src/core/render/Renderer
npx playwright test e2e/textured.spec.ts   # checks shell = core, saves the screenshots
```

The MAP01 start. The lintel above the opening keeps its brick pattern continuous across the upper, and the step faces on the right line up:

![MAP01 start, textured](img/24-textured-start.png)

A closed door at the end of a corridor. The door is an upper hanging up from its floor-level "ceiling", so the whole picture shows, the right way up:

![A closed door, textured](img/24-textured-door.png)

Lesson 22's staircase, looking back up it. Every riser starts at the top of its texture (lowers peg to the back floor), so each step shows the same band:

![The staircase, textured](img/24-textured-stairs.png)

Compare with Lesson 22's flat-coloured views (`img/22-portals-*.png`): same shapes, same columns claimed (the tests check the frame stats are identical), now with pictures.

## Quiz (optional)

1. Why can walls step down the texture by a constant amount per pixel, when floors (Lesson 27) can't be drawn that way?
   <details><summary>Answer</summary>Walls are perfectly vertical, so every pixel down one screen column is at the same depth: the same scale, so the texture advances by the same 1/scale per row. On a floor, depth changes down a column, so the step would change every pixel (needing a divide per pixel). Along a screen *row* a floor's depth is constant, which is why floors are drawn in horizontal spans.</details>
2. A mapper builds a door and forgets to set "lower unpegged" on the door tracks (the short walls of the door sector beside the door). What happens when the door opens?
   <details><summary>Answer</summary>The tracks are one-sided walls of the door sector. Without the flag their texture hangs from the sector's ceiling, which is the moving door. As the door rises the track texture slides up with it, as if the frame were moving. With `ML_DONTPEGBOTTOM` it's pinned to the floor, which doesn't move.</details>
3. What would go wrong without the seg's `offset` in `rw_offset`?
   <details><summary>Answer</summary>The node builder splits a linedef into several segs wherever a partition crosses it. Each seg would start its texture at column 0 from its own v1, so the texture would restart mid-wall at every split: a visible seam, in places that depend on the BSP, not the map design. Adding how far along the linedef the seg starts makes all the pieces continue one texture.</details>
4. Why is `iscale` worked out per column with a divide, instead of being stepped across the wall like `scale`?
   <details><summary>Answer</summary>Scale (1/depth) changes linearly across the screen for a flat wall, so adding `scalestep` is exact. Its inverse (depth) doesn't change linearly across the screen, so it can't be stepped with one add: you'd drift. One divide per column (320 per screen) is affordable; a divide per *pixel* isn't, and the per-pixel loop only adds.</details>
5. A 64-tall texture is put on a 128-high wall. What does vanilla show, and why didn't id use `% height`?
   <details><summary>Answer</summary>The top 64 rows show the texture; the bottom 64 read texture rows 64–127, past the end of the column, so vanilla shows whatever bytes follow it in memory ("tutti-frutti"). `& 127` is one AND; `% height` is a divide per pixel, far too slow for the innermost loop on a 486. Textures meant to tile vertically are 128 tall.</details>

## Further reading

- linuxdoom-1.10: r_segs.c (`R_StoreWallRange`, `R_RenderSegLoop`), r_draw.c (`R_DrawColumn`).
- Doom Wiki: [Texture alignment](https://doomwiki.org/wiki/Texture_alignment), [Linedef](https://doomwiki.org/wiki/Linedef) (the unpegged flags), [Tutti-frutti effect](https://doomwiki.org/wiki/Tutti-frutti_effect).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the walls section of the renderer chapter.

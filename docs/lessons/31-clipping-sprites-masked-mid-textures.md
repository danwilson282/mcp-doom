# Lesson 31: Clipping sprites & masked mid-textures

**Goal:** Make sprites correctly hidden by nearer walls, and draw see-through middle textures (grates, fences).
**Branch:** lesson/31-clipping-sprites-masked-mid-textures · **Date:** 2026-12-20

## Observable outcome

`npm run dev`, press **V** until the view says `3d` (or open <http://localhost:5173/?view=3d>). The soldiers that showed through the wall at the MAP01 start in Lesson 30 are now hidden behind it, apart from the parts you can really see through the opening. MAP01's see-through middle textures (railings and grates) are drawn, with the room showing through their gaps. `npm run test:e2e` checks the shell against core by framebuffer hash and saves `docs/lessons/img/31-*.png`, including a sprite partly behind a wall.

## In plain English

Lesson 30 put the monsters and items on stage, but it painted them last, over everything, so a soldier in the next room showed straight through the wall. This lesson fixes that. While the walls are being drawn, the renderer now keeps a note of each one: which screen columns it covered, how near it was, and which rows of each column it hid. When it's time to paint a sprite, it reads those notes for the walls nearer than the sprite and only paints the rows those walls left open, like a stage manager taping over the parts of a backdrop that the scenery hides. The same notes handle a second job. Railings, grates and fences are walls with holes in them, so they can't be drawn with the solid walls: whatever is behind must show through the holes. They are drawn in the same late pass as the sprites, in the right order, so a monster behind a fence appears between its bars.

## Key concepts

- **Drawseg (`drawseg_t`):** a note the wall drawer leaves for each piece of wall it draws: its first and last column, its scale at both ends, and how it hides things behind it.
- **Silhouette:** which edges of a drawseg can hide a sprite: its bottom (a ledge or step in front), its top (a lower ceiling in front), both (a solid wall) or neither (a plain window).
- **Sprite clip arrays (`sprtopclip`/`sprbottomclip`):** copies of each column's open window (Lesson 22's `ceilingclip`/`floorclip`) taken just after the wall was drawn: the rows a sprite behind it may still use.
- **Behind or in front:** a sprite is behind a wall if the wall is nearer (bigger scale) everywhere, or nearer somewhere and the sprite is on its back side (`R_PointOnSegSide`).
- **Masked mid-texture:** a two-sided line's middle texture (railings, bars, grates). It has holes, so it's drawn post by post like a sprite, after the solid walls, interleaved with the sprites.
- **`R_DrawMasked`:** the frame's last pass: sprites far to near, each drawing the masked walls behind it first, then any masked walls left over.

## The problem

Sprites are drawn after all the walls, so by the time a sprite is painted the screen already shows whatever is in front of it, and there's no depth buffer to ask which pixel is nearer (a 320×168 array of distances, tested per pixel, was too slow and too big for a 486). But the wall drawer already knows, column by column, which rows each wall covered: the open window it keeps for floors and ceilings. Saving a copy of that window for each wall costs a few hundred bytes per wall, and clipping a sprite is then a scan over a short list. Walls with holes in them can't go into the front-to-back wall pass at all (what's behind them isn't drawn yet), so they wait for the same late pass and are drawn back to front with the sprites, a painter's algorithm for exactly the things that need it.

## The idea

What the wall pass leaves for the masked pass (`R_StoreWallRange` → `R_DrawMasked`):

```mermaid
sequenceDiagram
  participant B as BSP walk (front to back)
  participant W as storeWallRange
  participant D as drawsegs
  participant M as drawMasked (after planes)
  B->>W: each visible piece of wall
  W->>W: draw solid columns, narrow the window
  W->>D: drawseg: x1..x2, scale1/2, silhouette,<br/>copies of the window, masked columns
  Note over M: sprites sorted far to near
  loop each sprite
    M->>D: scan drawsegs, newest (farthest) first
    D-->>M: in front: clip rows from its window copy
    D-->>M: behind, and masked: draw that part of the fence now
    M->>M: draw the sprite into the rows left
  end
  M->>D: draw any masked walls not drawn yet
```

For each drawseg that overlaps a sprite's columns (`R_DrawSprite`):

```mermaid
flowchart TD
  DS["drawseg overlapping the sprite's columns"] --> SIL{"silhouette or masked texture?"}
  SIL -- neither --> SKIP["ignore: a plain window hides nothing"]
  SIL -- yes --> NEAR{"wall nearer than the sprite?<br/>max scale ≥ sprite scale, and (min scale ≥ sprite scale<br/>or the sprite is on its back side)"}
  NEAR -- "no: wall is behind" --> MASK{"masked texture?"}
  MASK -- yes --> DRAW["draw that part of the masked wall now"]
  MASK -- no --> SKIP2["nothing to do"]
  NEAR -- "yes: wall is in front" --> H{"sprite above the ledge / below the lip?"}
  H --> CLIP["copy its window rows into the sprite's<br/>cliptop / clipbot (first wall wins per column)"]
```

One column of a sprite behind a step and under a low lintel:

```
 row  0 ┌──┐
        │▓▓│ ← lintel in front: sprtopclip = 40, so cliptop = 40
     40 ├──┤
        │  │ ← rows 41..119 open: the sprite draws here
    120 ├──┤
        │▓▓│ ← step in front: sprbottomclip = 120, so clipbot = 120
    167 └──┘
```

## Plan

- [x] 1. Drawsegs: `DrawSegs` and the silhouettes `storeWallRange` records (`drawsegs.ts`, `walls.ts`)
- [x] 2. Masked columns: `Textures#getMaskedColumn` (R_GenerateLookup's one-patch columns) and `maskedtexturecol` saved per column
- [x] 3. `drawSprite`: clip a sprite against the nearer drawsegs (`masked.ts`)
- [x] 4. `renderMaskedSegRange`: see-through middle textures
- [x] 5. `drawMasked` in the Renderer; real-map tests
- [x] 6. Shell, e2e and screenshots

## What we built

### `src/core/render/drawsegs.ts`: the notes the wall pass leaves (test: `drawsegs.test.ts`)
A drawseg is a sticky note per piece of wall: "I covered these columns, I was this near, and here is what I hid." The masked pass reads them after the walls are done.

- **`DrawSeg`**: `drawseg_t`. Columns `x1..x2`, `scale1`/`scale2`/`scalestep`, the `silhouette` (`SIL_NONE`/`SIL_BOTTOM`/`SIL_TOP`/`SIL_BOTH`), the heights that switch each edge off (`bsilheight`, `tsilheight`), the window copies (`sprtopclip`, `sprbottomclip`) and the middle texture's columns (`maskedtexturecol`). `curline` is the seg, for its side and its textures.
- **`DrawSegs`**: the frame's list plus vanilla's `openings` pool, the one big array the window copies are cut from. The free pointer starts at `viewwidth`, so a view starting at `lastopening − start` is indexed by screen x without going negative: vanilla's `lastopening - start` pointer arithmetic, in typed-array views.
  ```ts
  const view = this.openings.subarray(this.lastopening - start);
  this.lastopening += count;
  ```
  `screenheightarray` and `negonearray` are the shared "covered from top to bottom" arrays a solid wall points at instead of copying. `full` is `MAXDRAWSEGS` (256).
- **`beginDrawSeg`**: the silhouette rules of `R_StoreWallRange`, before the columns are drawn. A one-sided wall is `SIL_BOTH` with the shared arrays. A two-sided one gets a bottom edge if we look down over a ledge (`bsilheight` = our floor) or the back floor is above the eye (`MAXINT`: clips anything), and the same the other way up for the top. A shut door gets the shared arrays. A middle texture gets room for its columns.
- **`finishDrawSeg`**: after the columns are drawn, copies the window rows each edge needs (`copyColumns(clips.floorclip, x1, x2)`), and gives a masked seg both edges.

### `src/core/render/walls.ts`: the wall pass writes them
`storeWallRange` takes an optional `drawsegs` and calls `beginDrawSeg` / `finishDrawSeg` around `renderSegLoop`. A two-sided seg's middle texture is now `WallRange.maskedtexture`; it counts as textured, so `rw_offset` is worked out, and `renderSegLoop` saves each column's `texturecolumn` into `maskedtexturecol` instead of drawing it. `WallSeg` gains `v2` (the masked pass needs the seg's direction).

### `src/core/render/textures.ts#getMaskedColumn`: middle textures as posts (test: `textures.test.ts`)
A wall texture is drawn from its composite (a solid block, Lesson 23); a see-through one must keep its gaps. This is the shortcut in `R_GenerateLookup`: a column only one patch covers is that patch's own column, posts and all. Two patches overlapping a column get the composite as one solid post (vanilla's medusa garbage, see below); no patch, nothing.

### `src/core/render/masked.ts`: the masked pass (test: `masked.test.ts`)
The last stage of the frame, after walls, floors, ceilings and sky.

- **`pointOnSegSide`**: `R_PointOnSegSide`, our `pointOnSide` (Lesson 16) with the seg as the partition.
- **`MaskedPass.drawSprite`**: `R_DrawSprite`. Scans the drawsegs from the last drawn back to the first:
  ```ts
  if (scale < spr.scale || (lowscale < spr.scale && pointOnSegSide(spr.gx, spr.gy, ds.curline) !== BACK)) {
    if (ds.maskedtexturecol) this.renderMaskedSegRange(frame, ds, r1, r2); // a fence behind: draw it first
    continue;
  }
  if (spr.gz >= ds.bsilheight) silhouette &= ~SIL_BOTTOM; // standing on the ledge: nothing to hide
  if (spr.gzt <= ds.tsilheight) silhouette &= ~SIL_TOP;
  ```
  A wall in front copies its window rows into the sprite's `clipbot`/`cliptop`, first come first served per column; the leftovers get the whole view; then `drawVisSprite` draws strictly between them.
- **`MaskedPass.renderMaskedSegRange`**: `R_RenderMaskedSegRange`. Lit like a wall (`wallLights`, fake contrast and all). Hung from the *lower* ceiling, or with `ML_DONTPEGBOTTOM` stood on the *higher* floor, plus `rowoffset`. Each column: colormap by scale, `drawMaskedColumn` inside the saved window, then marked `MAXSHORT` so it's never drawn twice.
- **`MaskedPass.drawMasked`**: `R_DrawMasked`. Sorts the vissprites, draws each with `drawSprite`, then sweeps the drawsegs for masked columns no sprite needed.

### `src/core/render/sprites.ts` and `patch.ts`
`drawVisSprite` takes optional per-column clip arrays (vanilla's `mfloorclip`/`mceilingclip`). A decoded `Post` gains `source`: its pixels plus the pad byte after them, which `drawMaskedColumn` reads from (see the quirk below). The test helper `patchBuilder` now writes pad bytes the way WAD tools do (copies of the first and last pixel).

### `src/core/render/Renderer.ts`: the frame (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
`Renderer` owns a `DrawSegs` and a `MaskedPass`. Each frame clears the drawsegs, passes them to every `storeWallRange` (skipping the call once 256 are used, as vanilla does), and ends with `masked.drawMasked`. `FrameStats` gains `drawsegs` and `maskedsegs`. With no textures, masked walls aren't drawn (but still clip sprites, since their sidedef names a texture).

Tests: 12 in `drawsegs.test.ts` (each silhouette, the window copies, the saved texture columns, the pool), 5 in `textures.test.ts` (masked columns), 19 in `masked.test.ts` (clipping in front and behind, straddling scales, ledges, lintels, first-wins; masked columns, pegging, window, light; interleaving with sprites; far-to-near order), 1 synthetic renderer test (a thing under a lintel, and with the upper texture missing), 3 on freedoom2 (13 of 17 hidden at the start; pinned barrels and railing frames; every map at 8 facings draws every masked column exactly once, at most 164 drawsegs, 87 masked).

### Shell and e2e (test: `e2e/masked.spec.ts`)
The shell needed no changes: it renders through `Renderer`. `masked.spec.ts` stands at four MAP01 spots, checks the shell's hash, vissprite and masked-seg counts against core, and saves the screenshots below. `things.spec.ts` no longer re-saves Lesson 30's screenshots.

## Gotchas & vanilla quirks

- **The last drawseg in front wins, and that's right.** Drawsegs are kept nearest first, and `R_DrawSprite` scans from the end. The first one it finds in front of the sprite was drawn *after* every nearer wall, so its copy of the window already includes theirs: it's the tightest limit.
- **Scale alone can't always decide.** A wall seen at a slant is nearer than the sprite at one end and farther at the other. Then the sprite's side of the wall's line decides: on the front (our side), the wall is behind it.
- **A plain step hides nothing.** A step up below the eye gets no silhouette. Anything behind the riser is farther away, so its feet are drawn higher up the screen than the riser's top: they can't overlap.
- **A pit's floor is hidden by its rim.** At the barrels spot a medkit lying 64 units down in a pit disappears entirely: the ledge's bottom silhouette clips everything whose feet are below our floor, and from there the rim covers it. Two bonuses on the same pit floor show 15 pixels where they peek over.
- **VANILLA QUIRK: a missing upper is no lintel.** With no upper texture, `R_RenderSegLoop` only moves the window to our ceiling's edge, so a thing in a low room beyond is seen whole (the renderer test pins both cases).
- **VANILLA QUIRK: the pad byte is read.** A post's last screen row can land a hair past the end of its pixels, and vanilla's drawer reads the next byte of the lump: the pad after the post. WAD tools write a copy of the last pixel there (all 705 posts sampled in Freedoom do), so it looks right. `Post.source` includes it; before, we'd have drawn 0.
- **VANILLA QUIRK: masked textures ignore `originy`.** The masked column is the patch's own column, so its posts start at the texture's top whatever the recipe says. Every masked texture in the IWADs is one patch at 0, 0.
- **VANILLA QUIRK: two patches in a masked column is the "medusa effect".** Vanilla hands the drawer the composite and it reads pixels as post headers: garbage, or a crash. We draw the composite column solid instead. Every middle texture Freedoom's maps use is a single patch, so none hits it.
- **VANILLA QUIRK: middle textures don't tile vertically.** One copy, as tall as its patch: above or below it you see through.
- **VANILLA QUIRK: `MAXDRAWSEGS` (256).** Past it, `R_StoreWallRange` returns before drawing anything, but the columns still count as solid: a gap nothing fills. Freedoom's busiest start view uses 164.
- **Texture columns are shorts.** `maskedtexturecol` is an `Int16Array`, as in vanilla: a column past 32767 would wrap, and 32767 itself means "drawn".

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/drawsegs.ts#DrawSeg` | `drawseg_t` (r_defs.h) |
| `src/core/render/drawsegs.ts#DrawSegs` | `drawsegs[]`, `ds_p` (r_bsp.c), `openings[]`/`lastopening` (r_plane.c), `screenheightarray`/`negonearray` (r_things.c) |
| `src/core/render/drawsegs.ts#beginDrawSeg`, `finishDrawSeg` | the drawseg parts of `R_StoreWallRange` (r_segs.c) |
| `src/core/render/drawsegs.ts#SIL_*`, `MAXDRAWSEGS` | `SIL_*`, `MAXDRAWSEGS` (r_defs.h) |
| `src/core/render/walls.ts#renderSegLoop` (`maskedtexturecol`) | `R_RenderSegLoop` (r_segs.c) |
| `src/core/render/textures.ts#getMaskedColumn` | `R_GenerateLookup`, `R_GetColumn` (r_data.c) |
| `src/core/render/masked.ts#pointOnSegSide` | `R_PointOnSegSide` (r_main.c) |
| `src/core/render/masked.ts#MaskedPass.drawSprite` | `R_DrawSprite` (r_things.c) |
| `src/core/render/masked.ts#MaskedPass.renderMaskedSegRange` | `R_RenderMaskedSegRange` (r_segs.c) |
| `src/core/render/masked.ts#MaskedPass.drawMasked` | `R_DrawMasked` (r_things.c) |
| `src/core/render/sprites.ts#drawVisSprite` (`mfloorclip`, `mceilingclip`) | `R_DrawVisSprite`, `R_DrawMaskedColumn` (r_things.c) |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=3d   (W/S/A/D or arrows to walk)
npm test -- src/core/render/drawsegs src/core/render/masked src/core/render/Renderer
npx playwright test e2e/masked.spec.ts   # shell = core at 4 spots, saves the screenshots
```

By the barrels (Lesson 30's `barrels` spot). The soldier who stood over the pillar is gone, and the soldiers beyond the hazard-striped barrier show only from the waist up: the barrier's drawseg hides their legs. The items on the pit floor behind it are hidden by its rim.

![Sprites clipped by a pillar and a barrier](img/31-sprites-barrels.png)

The big room's doorway. In Lesson 30 the things in the next room were painted across the wall on the right; now the wall is solid.

![The wall on the right no longer shows the room beyond](img/31-sprites-room.png)

The start. 13 of the 17 things projected are behind walls; only a soldier's legs show, at the edge of the far opening.

![The start: soldiers hidden](img/31-sprites-start.png)

Facing north at the railing round the courtyard (`AQMETL29`, three drawsegs): the courtyard, its bush and the zombie behind it show between the bars.

![A see-through railing](img/31-masked-railing.png)

## Quiz (optional)

1. Why does each drawseg keep a *copy* of `ceilingclip`/`floorclip`, instead of the sprite pass just reading the live arrays at the end of the frame?
   <details><summary>Answer</summary>The live arrays keep narrowing as the walk goes on: by the end of the frame most columns are shut. A sprite needs the window as it was at the depth of the wall in front of it, not as it is after every farther wall too. The copy freezes the window at that wall. Solid walls skip the copy (they hide everything, so the shared `screenheightarray`/`negonearray` do), which saves memory and time.</details>
2. `R_DrawSprite` scans the drawsegs from the last one drawn to the first, and the first wall it finds in front of the sprite claims each column. Why is that the correct one, rather than the nearest wall?
   <details><summary>Answer</summary>Walls are drawn front to back, so a later drawseg's window copy was taken after all the nearer walls had narrowed the window: it already includes them. Of the walls in front of the sprite, the last drawn has the tightest window, and the scan finds it first. Taking the nearest would let rows show that a wall between it and the sprite covers.</details>
3. A soldier stands behind a 24-unit step that is below your eye. The step's drawseg has no silhouette. Why can't the soldier's feet show through the riser?
   <details><summary>Answer</summary>Everything behind the riser is farther away than it. For something below eye level, farther means closer to the horizon, so higher up the screen. The soldier's feet (on the step's top or beyond) are drawn above the riser's top edge on screen, so the two never overlap. The edge can't hide anything, so no silhouette is needed and the pass doesn't even look at it.</details>
4. Why can't a railing be drawn in the wall pass, front to back, like other walls?
   <details><summary>Answer</summary>It has holes. The wall pass draws front to back and never draws a pixel twice, so what's behind the railing isn't on screen yet when the railing is reached. Drawing it then would leave its gaps showing nothing (or later walls overwriting the railing). So the wall pass saves its texture columns and window, and the masked pass draws it at the end, back to front with the sprites: anything behind it is already there.</details>
5. What would go wrong if `renderMaskedSegRange` didn't mark its columns `MAXSHORT` after drawing them?
   <details><summary>Answer</summary>A sprite in front of a fence draws the fence in its own columns first, then itself over it. The final sweep in `R_DrawMasked` then draws every masked column, and without the mark it would draw those columns again, over the sprite: the fence would appear in front of the monster standing before it.</details>

## Further reading
- linuxdoom-1.10: r_segs.c (`R_StoreWallRange`'s silhouettes, `R_RenderMaskedSegRange`), r_things.c (`R_DrawSprite`, `R_DrawMasked`), r_defs.h (`drawseg_t`, `SIL_*`), r_data.c (`R_GenerateLookup`, `R_GetColumn`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the masked rendering and sprite clipping part of the renderer chapter.
- Doom Wiki: [Sprite clipping](https://doomwiki.org/wiki/Sprite_clipping), [Middle texture](https://doomwiki.org/wiki/Middle_texture), [Medusa effect](https://doomwiki.org/wiki/Medusa_effect), and MAXDRAWSEGS on the *Static limits* page.

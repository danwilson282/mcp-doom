# Lesson 23: Patches & composite textures

**Goal:** Build any wall texture from its patches and view it in a texture browser.
**Branch:** lesson/23-patches-composite-textures · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=textures>. The texture browser shows one wall texture from freedoom2.wad at a time, built from its patches, with its number, name, size and patch list underneath. ← and → page through all of them (↑ and ↓ jump ten). `npm run test:e2e` pages through every texture, checks each frame against core by hash, and saves `docs/lessons/img/23-texture-*.png`, including a multi-patch texture.

## In plain English

The walls in the 3D view are still flat colours. Real walls are pictures, but the WAD doesn't store each wall picture whole. It stores a box of smaller pictures (**patches**: a metal frame, a wooden panel, a crate) plus recipes that say "this texture is 128 wide and 96 tall: put the frame here four times, and the panel in the middle". It's like a scrapbook page made of stickers: each sticker is stored once and many pages reuse it. We now read a sticker (stored a column at a time, with see-through gaps), follow a recipe, and glue the texture together the first time something asks for it, keeping the result. A wall can then ask for "column 37 of BIGDOOR1" and get it instantly. Without this, Lesson 24 would have nothing to paint walls with.

## Key concepts

- **Patch:** a picture lump stored *column by column*, each column as a few vertical runs ("posts") of pixels with gaps between them. Gaps are transparent.
- **Post:** one run of pixels in a column: where it starts (`topdelta`), how long it is (`length`), then the pixels.
- **Column-major:** the picture is stored a column at a time, not a row at a time, because the renderer draws walls one screen column at a time.
- **PNAMES:** the list of patch names. Texture recipes refer to patches by their number in this list.
- **TEXTURE1 / TEXTURE2:** the recipes (`maptexture_t`): a texture's name, size and where each patch goes (`mappatch_t`).
- **Compositing:** gluing a texture's patches together, once, into a column cache, so a wall can ask for "column 37 of STARTAN3" and get 128 bytes back.
- **Width wrapping:** walls repeat textures sideways by masking the column number with `widthmask` (a power of 2 minus 1).
- **Texture number:** sidedefs name textures; the renderer works with numbers. `-` means "no texture" and is number 0.

## The problem

A wall texture is typically 64–256 pixels wide and 128 tall: 8–32 KB each, and freedoom2 has 963 of them. Built out in full they come to **12.8 MB**, more than all the RAM in a 1993 PC (4–8 MB). So two tricks: textures share patches (a crate piece, a metal frame) instead of each storing its own copy, which keeps the WAD (and the floppies it shipped on) smaller; and each texture is glued together only when a wall first needs it, into memory the engine may throw away and rebuild later, so only the textures in view cost RAM.

The format is column-major because of how the renderer draws (Lessons 19–22): one screen column at a time, top to bottom. If the picture were stored row by row, every pixel of a wall column would be a whole row's width away from the last one in memory, and a 486's tiny cache would miss on nearly every read. Stored by column, a wall column is a run of consecutive bytes. And storing only the posts, not the gaps, makes see-through pictures (grates, sprites) cheap to draw: you skip straight from one run to the next.

## The idea

A patch lump, byte by byte (all numbers little-endian):

```
 offset  size           field
 0       2              width        (short)
 2       2              height       (short)
 4       2              leftoffset   (short)  where the picture's "hot spot" is: used by sprites and the HUD
 6       2              topoffset    (short)
 8       4 × width      columnofs[]  byte offset of each column, from the start of the lump

 a column = posts, then 0xFF:
   topdelta (1)  length (1)  pad (1)  pixels (length)  pad (1)
   topdelta (1)  ...
   0xFF                                  ← end of column
```

One column with a gap, drawn and stored:

```
  row  pixel        bytes at columnofs[x]:
   0    .           02 03 00  a1 a2 a3  00     ← post: starts at row 2, 3 pixels
   1    .           06 02 00  b1 b2     00     ← post: starts at row 6, 2 pixels
   2    a1          FF                         ← end of column
   3    a2
   4    a3          rows 0–1 and 5 are gaps: transparent,
   5    .           nothing is drawn there
   6    b1
   7    b2
```

From the WAD to a column of a texture:

```mermaid
flowchart LR
  PN["PNAMES<br/>patch names"] --> L["patch lookup<br/>patch number → lump"]
  T1["TEXTURE1 / TEXTURE2<br/>maptexture_t recipes"] --> T["Texture<br/>name, width, height,<br/>patch placements"]
  L --> T
  T -->|"first use"| C["composite:<br/>draw each patch's posts<br/>into a column cache"]
  P["patch lumps<br/>(decodePatch)"] --> C
  C --> G["getTextureColumn(tex, col)<br/>col & widthmask → height bytes"]
  G --> R["Lesson 24:<br/>textured walls"]
```

The data structures:

```mermaid
classDiagram
  class Patch {
    width
    height
    leftoffset
    topoffset
    columns: Post[][]
  }
  class Post {
    topdelta
    pixels: Uint8Array
  }
  class Texture {
    name
    width
    height
    widthmask
    patches: MapPatch[]
    patchLumps
    patchNames
  }
  class MapPatch {
    originx
    originy
    patch: PNAMES number
  }
  class Textures {
    textures: Texture[]
    checkNumForName(name)
    composite(tex)
    getTextureColumn(tex, col)
  }
  Patch "1" *-- "many" Post
  Texture "1" *-- "1..many" MapPatch
  Textures "1" *-- "many" Texture
  MapPatch ..> Patch : drawn from
```

## Plan

- [x] 1. `decodePatch`: header, `columnofs`, posts with gaps (synthetic patch)
- [x] 2. `drawPatch(fb, x, y, patch)`: offsets, gaps left untouched, clipped to the screen
- [x] 3. `loadPnames` and `parseTextureLump`: PNAMES and TEXTURE1/2 into texture recipes; `widthmask`
- [x] 4. `loadTextures` and `getTextureColumn`: composite into a column cache, width wrapping, name → number (synthetic multi-patch WAD)
- [x] 5. Real WAD: texture counts and known dimensions in freedoom2.wad
- [x] 6. Texture browser view: `drawTextureBrowser`, ← → ↑ ↓ paging, debug hook, e2e hashes and screenshots

## What we built

### `src/core/render/patch.ts`: reading and drawing pictures (test: `patch.test.ts`)
The WAD's picture format, used by wall patches, sprites, the status bar, menus and fonts alike.

- **`decodePatch(lump)`** reads the 8-byte header (`width`, `height`, `leftoffset`, `topoffset`, all signed shorts), then `columnofs[width]`, then follows each offset to the column's posts until the `0xFF` end marker. The posts' pixels are `subarray` **views** into the lump, not copies, much as vanilla cast the lump to `patch_t *` and read it in place:
  ```ts
  for (let topdelta = r.u8(); topdelta !== END_OF_COLUMN; topdelta = r.u8()) {
    const length = r.u8();
    r.u8(); // pad
    ...posts.push({ topdelta, pixels: lump.subarray(start, start + length) });
  ```
  Unlike vanilla, every offset is bounds-checked, and a broken lump throws instead of drawing whatever bytes come next.
- **`drawPatch(fb, x, y, patch)`** is `V_DrawPatch`: the patch's hot spot (`leftoffset`, `topoffset`) lands on (x, y), each post is copied down its column, and the gaps leave the screen alone. Vanilla quit with an `I_Error` if any part was off screen; we clip each pixel.

The tests (9): a 3×8 patch with a two-post column, an empty column and a full one; the pad bytes never read as pixels; columns found by `columnofs`, not file order; short or truncated lumps rejected; `drawPatch` placing the hot spot, leaving gaps, clipping at the edges, and drawing nothing when entirely off screen.

### `src/core/render/textures.ts`: recipes, compositing and lookup (tests: `textures.test.ts`, `textures.freedoom.test.ts`)
Wall textures are recipes that place patches on a blank canvas. This is the texture half of r_data.c.

- **`loadPnames`** reads PNAMES: a count, then 8-byte names, upper-cased (as `W_CheckNumForName` does).
- **`parseTextureLump`** reads TEXTURE1 or TEXTURE2: a count, an offset per texture, then each `maptexture_t` (name, masked, width, height, an obsolete `columndirectory`, patch count) and its `mappatch_t`s (`originx`, `originy`, PNAMES number, and two unused fields).
- **`widthMaskOf(width)`** is the largest power of 2 that fits in the width, minus 1. `col & widthmask` wraps a wall's column into the texture with one AND.
- **`loadTextures(wad)`** is `R_InitTextures`: PNAMES → lump numbers (`patchlookup`, found by name anywhere in the WAD), TEXTURE1 then TEXTURE2 (if present) numbered in order, and an error naming the texture if a patch is missing.
- **`Textures`** holds them, with:
  - `checkNumForName` / `numForName` (`R_CheckTextureNumForName` / `R_TextureNumForName`): case-insensitive, `-` → 0.
  - `composite(tex)` (`R_GenerateComposite`): the first time a texture is asked for, every patch is drawn into a column-major `width × height` block, in recipe order, so later patches cover earlier ones except through their gaps. Then it's cached.
  - `getTextureColumn(tex, col)` (`R_GetColumn`): one AND and a view, no copying:
    ```ts
    const x = col & texture.widthmask;
    return this.composite(tex).subarray(x * texture.height, (x + 1) * texture.height);
    ```
  - Decoded patches are cached by lump, so the four copies of `W13_1` in BIGDOOR1 decode once.
- The private `drawColumnInCache` is `R_DrawColumnInCache`, with its clipping quirk (below).

Synthetic tests (21): PNAMES, recipe parsing in any offset order, bad offsets, width masks, numbering across TEXTURE1 + TEXTURE2, name lookup, missing and out-of-range patches, single- and multi-patch columns (overlap, gaps, clipping at the bottom, uncovered pixels), wrapping (including negative columns), caching, and both quirks.
Real-WAD tests (7): freedoom2 has 963 textures, all in TEXTURE1, from 1054 patch names; texture 0 is AASHITTY; STARTAN3 is 128×128 from 2 patches, BIGDOOR1 128×96 from 5, DOOR3 64×72, SKY1 256×128, CRATWIDE 128×128 from 21; SAW2 is 72 wide and wraps at 64; every texture composites to exactly `width × height`. freedoom1 numbers its TEXTURE2 right after TEXTURE1.

### `src/core/render/debugViews.ts`: the texture browser (test: `debugViews.test.ts`)
- **`describeTexture(textures, tex)`**: the lines of text: `TEXTURE 13 OF 963: BIGDOOR1`, then size, patch count, `SHOWN AT 1/2` for textures wider than the screen, `WRAPS AT 64` for widths that aren't a power of 2, then the patch names in drawing order, wrapped.
- **`drawTextureBrowser(fb, textures, tex)`**: a grey background (so the texture's own black shows where it ends), the whole composite centred at the top, shrunk by 2 or 4 if it's wider than 320, then the description. It shows *all* the columns, even those `widthmask` hides from walls.

`debugText.ts` gained a `_` glyph: patch names like `W13_1` use it.

### Shell: the `textures` view (test: `e2e/textures.spec.ts`)
- `?view=textures` (or **V** after the 3D view) shows the browser; **← →** step one texture, **↑ ↓** ten, wrapping both ways; the arrows don't reach the game while browsing. `?texture=BIGDOOR1` opens a texture by name.
- The shell loads textures with the WAD, and a WAD without them (a PWAD) is a note in the status line, not a failed load.
- The debug hook gains `texture()` (`{ index, name, count }`) and `setTexture(n)`.
- The spec pages through all 963 textures and checks every frame's hash against `drawTextureBrowser` run in Node, checks the keys (and that a held ↑ doesn't move the player), and saves the screenshots. `e2e/palette.spec.ts`'s V-cycle test now passes through `textures`.

## Gotchas & vanilla quirks

- **Column-major everywhere.** A patch is stored column by column, and so is our composite: column *x* is `height` consecutive bytes. Lesson 24's column drawer walks straight down one of these runs. Indexing it row-major (`y * width + x`) gives a scrambled picture that's still the right size, which is an easy bug to miss.
- **`topdelta` is per post, not per column.** Each post says where *it* starts, measured from the top of the patch. The rows between posts are gaps; the pad bytes either side of a post's pixels are not pixels.
- **Patch offsets don't matter to textures.** A patch's `leftoffset`/`topoffset` place sprites and HUD graphics. In a texture, only the recipe's `originx`/`originy` count.
- **Uncovered pixels are 0 (black) here.** Vanilla's composite came from the zone allocator, uninitialised, so a texture with a hole showed garbage. Freedoom's textures are fully covered.
- **VANILLA QUIRK: `-` is texture 0.** `R_CheckTextureNumForName` returns 0 for "no texture", and the renderer treats 0 as "draw nothing", so whatever comes first in TEXTURE1 can never appear on a wall. That's why both IWADs start with a deliberately ugly placeholder, `AASHITTY`.
- **VANILLA QUIRK: widths that aren't a power of 2 wrap early.** `widthmask` rounds the width down, so a 72-wide texture (freedoom's `SAW2`) repeats every 64 columns and its last 8 never reach a wall. The browser says `WRAPS AT 64`.
- **VANILLA QUIRK: a post that starts above the texture's top keeps its top pixels.** `R_DrawColumnInCache` shortens the copy by the overhang but never moves the source pointer forward, so the bottom of the post is lost instead of the top. 14 freedoom textures place a patch at a negative `originy`.
- **Deviation: we composite every column.** Vanilla's `R_GenerateLookup` counted the patches over each column, and composited only columns covered by two or more. A single-patch column pointed straight into the patch lump's post data, which saved memory and work. For an ordinary wall patch (one post covering the column) it's the same pixels. It differs for single-patch columns with gaps or a `originy` offset, which matter to see-through middle textures, so Lesson 31 revisits it.
- **Lazy compositing.** Like vanilla, a texture is built the first time it's asked for, not at load. All 963 together are 12.8 MB and take about 75 ms in Node, but a map uses a few dozen.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/patch.ts#decodePatch` | `patch_t`, `column_t`, `post_t` (r_defs.h) |
| `src/core/render/patch.ts#drawPatch` | `V_DrawPatch` (v_video.c) |
| `src/core/render/textures.ts#loadTextures` | `R_InitTextures` (r_data.c) |
| `Textures` | `textures[]`, `texturecomposite[]`, `texturewidthmask[]` (r_data.c) |
| `src/core/render/textures.ts#loadPnames` | the PNAMES half of `R_InitTextures` (`patchlookup`) |
| `src/core/render/textures.ts#parseTextureLump` | `maptexture_t`, `mappatch_t` (r_data.c) |
| `src/core/render/textures.ts#widthMaskOf` | `texturewidthmask[]` (computed in `R_InitTextures`) |
| `Textures#checkNumForName` / `#numForName` | `R_CheckTextureNumForName` / `R_TextureNumForName` (r_data.c) |
| `Textures#composite` | `R_GenerateComposite` (r_data.c); `R_GenerateLookup`'s single-patch shortcut is not reproduced |
| `drawColumnInCache` (private) | `R_DrawColumnInCache` (r_data.c) |
| `Textures#getTextureColumn` | `R_GetColumn` (r_data.c) |
| `src/core/render/debugViews.ts#drawTextureBrowser` | none: our debug view |
| `window.__mcpDoom.texture` / `.setTexture` | none: our debug hook |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=textures   (← → one texture, ↑ ↓ ten)
# or jump straight to one: http://localhost:5173/?view=textures&texture=BIGDOOR1
npm test -- src/core/render/patch.test.ts src/core/render/textures
npx playwright test e2e/textures.spec.ts   # pages through all 963, saves the screenshots
```

BIGDOOR1: five patches, four copies of the metal frame `W13_1` and the wooden panel `DOOR2_1` on top:

![BIGDOOR1 in the texture browser](img/23-texture-multipatch.png)

CRATWIDE: a stack of crates from 21 patches, mostly repeats of a few crate pieces:

![CRATWIDE in the texture browser](img/23-texture-crates.png)

COMPTALL: a 256-wide computer wall of nine panels:

![COMPTALL in the texture browser](img/23-texture-wide.png)

In the browser, try `SAW2` (`WRAPS AT 64`), `SKY1` (one 256-wide patch), any of the 512- or 1024-wide textures (`SHOWN AT 1/2`, `1/4`) and texture 0, `AASHITTY`, which no wall can show.

## Quiz (optional)

1. Why are patches stored column by column instead of row by row, like most image formats?
   <details><summary>Answer</summary>The renderer draws walls (and sprites) one screen column at a time, top to bottom. Stored by column, the pixels it needs next are next to each other in memory, which a 486's small cache handles well. Stored by row, each next pixel would be a whole row's width away, and almost every read would miss the cache. Storing posts (runs) with gaps also makes transparency free: the drawer jumps from one post to the next and never looks at the gap.</details>
2. A texture's recipe puts patch P at `originy = −2`. What does vanilla show in the top rows, and what would "correct" clipping show?
   <details><summary>Answer</summary>Correct clipping would drop P's top 2 rows, so the texture's row 0 would show P's row 2. Vanilla's `R_DrawColumnInCache` shortens the copy by 2 but still copies from the post's first pixel, so row 0 shows P's row 0 and P's *bottom* 2 rows are what's lost. The picture slides down 2 rows inside the texture.</details>
3. A mapper makes a 96-wide texture and puts it on a long wall. What do players see, and why did id accept this?
   <details><summary>Answer</summary>Columns 0–63 repeating; columns 64–95 never appear, because `widthmask` is 63 (the largest power of 2 that fits, minus 1). Wrapping with `col & widthmask` is one AND, where `col % width` is a division costing dozens of cycles on a 486, and it runs for every column of every wall in every frame.</details>
4. Why does every IWAD start TEXTURE1 with an ugly placeholder like AASHITTY?
   <details><summary>Answer</summary>Texture number 0 doubles as "no texture" (`-` in a sidedef maps to 0), and the renderer skips a texture of 0. Whatever texture is first can therefore never be drawn on a wall, so id put a throwaway one there.</details>
5. What would go wrong if textures were composited at load time instead of on first use, on a 1993 PC?
   <details><summary>Answer</summary>Memory. freedoom2's 963 textures composite to 12.8 MB (a 128×128 texture alone is 16 KB), on a machine with 4–8 MB for everything. Compositing on demand, in purgeable zone memory, means only the textures actually in view take space, and a cache that's been thrown away can simply be rebuilt.</details>

## Further reading

- *The Unofficial Doom Specs*, §5 (pictures: the patch format) and §8 (TEXTURE1/2, PNAMES).
- Doom Wiki: [Picture format](https://doomwiki.org/wiki/Picture_format), [TEXTURE1 and TEXTURE2](https://doomwiki.org/wiki/TEXTURE1_and_TEXTURE2), [PNAMES](https://doomwiki.org/wiki/PNAMES), [Texture](https://doomwiki.org/wiki/Texture).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the chapter on assets and the renderer's textures.

# Lesson 12: PLAYPAL & COLORMAP

**Goal:** Render a WAD's real palette and light tables, and understand how lighting is "just a lookup".
**Branch:** lesson/12-playpal-colormap · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173> and press **V** to cycle the views: the test pattern, a **16×16 swatch** of all 256 colours in freedoom2's palette, and the **34-row colormap grid** (32 light levels from full bright to black, then the invulnerability row and the all-black row). **[** and **]** step through the 14 palettes, tinting the whole screen red, gold or green. `npm run test:e2e` asserts the views' framebuffer hashes and saves `docs/lessons/img/12-palette-swatch.png` and `docs/lessons/img/12-colormap-grid.png`.

## In plain English

Last lesson the engine got a screen, but the screen only holds colour *numbers*, and we used a made-up paint chart to turn them into colours. Every WAD ships its own paint chart, a lump called PLAYPAL, and in fact fourteen of them: the normal one plus red-tinted, gold-tinted and green-tinted copies used to flash the screen when you're hurt, pick something up or wear a radiation suit. A second lump, COLORMAP, is a set of "what does this colour look like in the dark?" tables: for each of 32 brightness levels, it says which of the same 256 colours to use instead. That's the whole lighting system. Instead of doing maths on every pixel, the engine looks the answer up in a table. Without these two lumps every wall and monster would be the wrong colour and the game would have no darkness at all.

## Key concepts

- **PLAYPAL:** 14 palettes, each 256 RGB triplets (768 bytes). Palette 0 is normal; 1–8 are the damage reds, 9–12 the pickup golds, 13 the radiation-suit green.
- **Palette switching:** changing which of the 14 palettes the screen uses. Every pixel changes colour at once, with no redrawing, because pixels are indices.
- **COLORMAP:** 34 tables of 256 bytes, each mapping a palette index to another palette index. Tables 0–31 are light levels (0 = full bright, 31 = darkest), 32 is the invulnerability inverse-grey, 33 is all black.
- **Light by lookup:** to darken a pixel, the renderer writes `colormap[light][color]` instead of `color`. One table lookup per pixel, no multiplication, no RGB.
- **"Identity-ish" colormap 0:** full brightness maps (almost) every index to itself; the handful that don't are duplicate colours the tool that made the table chose differently.

## The problem

A 386 or 486 had no floating-point unit worth using, and even integer multiplies were slow. Shading a pixel "properly" means multiplying its red, green and blue by a brightness, then finding which of the 256 palette colours is closest: far too slow to do 64,000 times a frame. And mode 13h can only show 256 colours anyway, so the result had to be a palette index.

The answer was to do all of that maths *once*, offline, when the WAD was made. For every brightness level and every colour, the tool found the nearest palette entry and stored its index. At run time, darkening a pixel is one byte read: `colormap[light][index]`. The whole 34 × 256 table is 8.5 KB, small enough to sit in the 486's cache.

Screen-wide effects were even cheaper. The VGA card turns indices into colour using 768 bytes of palette registers, so loading a red-tinted palette recolours the entire screen for free, without touching the framebuffer.

## The idea

Where the two lumps sit in the pipeline:

```mermaid
flowchart LR
  subgraph core["src/core (indices only)"]
    TEX["texture / flat / sprite<br/>pixel index c"] --> CM["COLORMAP<br/>colormaps[light][c]"]
    CM --> FB["Framebuffer<br/>Uint8Array(320×200)"]
    PP["PLAYPAL<br/>14 × 768 bytes"]
  end
  subgraph platform["src/platform/browser"]
    PP -->|"palettes[n]"| LUT["buildPaletteLut<br/>Uint32Array(256)"]
    FB --> BLIT["blit"]
    LUT --> BLIT --> CV["canvas"]
  end
  FX["damage / pickup / radsuit<br/>(st_stuff.c)"] -->|"picks n"| LUT
```

Lighting is applied in core (it changes *which index* is written); the palette is applied at the end, in the platform (it changes *what colour* an index means).

```mermaid
sequenceDiagram
  participant R as renderer (later lessons)
  participant C as colormaps
  participant F as framebuffer
  participant P as platform
  R->>C: light 16, colour 0xB0 (pure red)
  C-->>R: 0xBA (127,0,0: half-bright red)
  R->>F: write 0xBA
  Note over P: player takes damage
  P->>P: lut = buildPaletteLut(palettes[3])
  P->>F: blit (every pixel now reddish)
```

Byte layouts:

```
PLAYPAL (10,752 bytes)                COLORMAP (8,704 bytes)
palette 0: R G B R G B … (768)        map 0:  256 indices   full bright (≈ identity)
palette 1: … (768)   damage red       map 1:  256 indices
  …                                     …
palette 13: … (768)  radiation green  map 31: 256 indices   darkest
                                      map 32: 256 indices   invulnerability greys
                                      map 33: 256 indices   all black
```

## Plan

- [x] 1. `loadPlaypal`: split the lump into 14 palettes; validate the size; palette-effect constants
- [x] 2. `loadColormap`: split into 34 maps of 256; validate the size; real-data "colormap 0 is identity-ish" check
- [x] 3. A synthetic palette through `buildPaletteLut` to RGBA (palette → screen colours)
- [x] 4. `drawPaletteSwatch` and `drawColormapGrid` in `debugViews.ts`, with pinned hashes
- [x] 5. The shell: Playwright spec first, then the real palette, the **V** view toggle, **[ ]** palette switching and the debug hook

## What we built

### `src/core/render/palette.ts` (tests: `palette.test.ts`, `palette.freedoom.test.ts`)

Reads the two colour lumps. Both are plain byte tables, so "loading" them means cutting them into pieces.

- `loadPlaypal(lump)` returns 14 palettes, each a 768-byte **view** into the lump (`lump.subarray(n * 768, …)`), not a copy. The original didn't even do this much: `I_SetPalette` (i_video.c) was handed a pointer to `PLAYPAL + n * 768`.
- `loadColormap(lump)` returns 34 views of 256 bytes. `colormaps[light][index]` is the index to draw for colour `index` at light level `light`.
- Both throw if the lump is too short (`PLAYPAL: need 10752 bytes (14 palettes × 768), got 9984`) and ignore extra bytes after the end, as vanilla does.
- The constants keep the original names: `NUMCOLORMAPS = 32` and `INVERSECOLORMAP = 32` (r_main.h), and `STARTREDPALS = 1`, `NUMREDPALS = 8`, `STARTBONUSPALS = 9`, `NUMBONUSPALS = 4`, `RADIATIONPAL = 13` (st_stuff.c). The tests check that the ranges tile 0–13 with no gaps.
- The real-data test checks freedoom2: exactly 14 palettes and 34 maps, index 0 black and index 4 white, palette 1 pushing black toward red, palette 13 turning white into (223, 255, 223), each light level no brighter than the one above, and map 33 all index 0.

**Colormap 0 is "identity-ish".** 249 of 256 indices map to themselves. The other 7 are *duplicate colours*, and the test proves each one points at a twin with the same RGB:

```
0xA8, 0xD0, 0xE0 → 0x04   (all 255,255,255)
0xBE → 0x2D, 0xBF → 0x2F  (dark reds)
0xF0 → 0xCF               (dark blue)
0xF7 → 0x00               (black)
```

The tool that built the table searched for the nearest colour and found the first match, which for a duplicate is its earlier twin.

### `src/platform/browser/blit.test.ts` (added tests)

A synthetic PLAYPAL through Lesson 11's `buildPaletteLut` and `blit`. This was green on the first run (a characterisation test, since the code already existed). It pins two things: palette *views* with a non-zero `byteOffset` convert correctly, and switching palette changes every colour while `fb.hash()` stays the same.

### `src/core/render/debugViews.ts` (test: `debugViews.test.ts`)

Two diagnostic pictures, drawn as indices like everything else in core.

- `drawPaletteSwatch(fb)`: a 16×16 grid, cell (row, col) = index `row * 16 + col`. Cells are **12 × 10** pixels so they look square after the 1.2× vertical stretch. Its hash `PALETTE_SWATCH_HASH = 0x7504e9c5` is the same for every WAD, because it contains no colours, only the numbers 0–255.
- `drawColormapGrid(fb, colormaps)`: pixel (col, row) = `colormaps[row][col]`, with 256 one-pixel columns and 34 rows of 5 pixels. A white box (index 4) is drawn behind it first. The rows cover it except for a 1-pixel frame and a separator above row 32, so the all-black row 33 stays visible.

  ```ts
  rowTop: (row) => GRID_TOP + row * ROW_HEIGHT + (row >= NUMCOLORMAPS ? 1 : 0),
  ```

### `src/platform/browser/main.ts` and `debugHook.ts`

- On load, `loadColourLumps` tries PLAYPAL and COLORMAP separately. A PWAD often has neither, so a missing or short lump is reported in the status line and the shell keeps the stand-in 3-3-2 palette; the WAD still loads.
- `setPalette(n)` is our `I_SetPalette`: it rebuilds the 256-entry LUT and re-presents. It never redraws the framebuffer.
- `render()` draws the current view (`test-pattern`, `palette`, `colormap`) into the framebuffer, then presents it.
- Keys: **V** cycles the views, **[** and **]** step through palettes 0–13 (wrapping). `?view=palette` or `?view=colormap` picks the starting view.
- The debug hook gains `view()`, `setView(view)` and `setPalette(n)`.

### `e2e/palette.spec.ts`

- The swatch hash equals `PALETTE_SWATCH_HASH` even with no WAD.
- The keys cycle views and wrap palettes.
- With freedoom2: real canvas colours at known swatch cells (black, white, pure red `0xB0`), then palette 13 turns white into (223, 255, 223) **with the hash unchanged**.
- The colormap view's hash equals what core draws from the same lump, computed in Node inside the test. So the shell and core must agree exactly, with no golden number that depends on the WAD.
- It saves the three screenshots below.

`e2e/framebuffer.spec.ts` now opens with `?wad=none.wad`: the test pattern's colours were picked for the stand-in palette, and freedoom2's PLAYPAL would otherwise give its indices different colours. Its hash check passed either way.

## Gotchas & vanilla quirks

- **The palette is applied last, the colormap first.** Lighting changes *which index* is written into the framebuffer (core). The palette changes *what colour* an index means (platform). Mixing them up is the classic mistake: a damage flash done in core would need all 64,000 pixels redrawn.
- **The test pattern changes colour with a real WAD.** Indices are only meaningful together with a palette. Lesson 11's "red" bar is index `0xE0`, which in PLAYPAL is a white. The hash didn't change, which is exactly the point.
- **Colours jump between ramps as they darken.** Pure red `0xB0` goes `0xB5`, `0xBA` at light 8 and 16, then `0x2F` at light 24, a different ramp of reds. Don't assume "darker" means "a nearby index".
- **COLORMAP 32 is an approximation.** The invulnerability map is a set of greys (inverted brightness), chosen from the colours the palette already has, so it has only about 39 distinct values.
- **VANILLA QUIRK (alignment):** `R_InitColormaps` rounds the colormaps' address up to a multiple of 256 so the assembly inner loops can build `colormap + index` by writing `index` into the low byte of a register. We get the same effect from `colormaps[light][index]`; there's no address to align in JS.
- **Short lumps throw, long lumps are fine.** Vanilla would read past the end of a short PLAYPAL into whatever came next in memory. We refuse it, and the shell falls back to the stand-in palette.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/render/palette.ts#loadPlaypal` | `W_CacheLumpName("PLAYPAL")` in `I_InitGraphics` (i_video.c) / `ST_Init` (st_stuff.c) |
| `src/core/render/palette.ts#loadColormap` | `R_InitColormaps` (r_data.c) |
| `palette.ts#NUMCOLORMAPS`, `INVERSECOLORMAP` | `NUMCOLORMAPS`, `INVERSECOLORMAP` (r_main.h) |
| `palette.ts#STARTREDPALS` … `RADIATIONPAL` | the same `#define`s (st_stuff.c), used by `ST_doPaletteStuff` |
| `src/platform/browser/main.ts#setPalette` | `I_SetPalette` (i_video.c) |
| `src/core/render/debugViews.ts` | none (diagnostic only) |

## Try it

```sh
npm run dev                                   # open http://localhost:5173, press V and [ ]
# http://localhost:5173/?view=palette         start on the swatch
# http://localhost:5173/?view=colormap        start on the colormap grid
npm test -- src/core/render                   # palette + debug view tests (real-WAD ones need wads/freedoom2.wad)
npm run test:e2e -- e2e/palette.spec.ts       # asserts the hashes and saves the screenshots
```

In the devtools console:

```js
__mcpDoom.setView('palette')
__mcpDoom.setPalette(13)               // radiation suit: everything turns green
__mcpDoom.framebufferHash().toString(16) // '7504e9c5' whatever the palette
```

freedoom2's palette 0 as a 16×16 swatch (index 0 top-left, 255 bottom-right):

![freedoom2's 256 colours: ramps of pinks, skin tones, greys, greens, browns, reds, blues, oranges and yellows](img/12-palette-swatch.png)

The same framebuffer through damage palette 4 (`STARTREDPALS + 3`). Not one index changed:

![The swatch tinted red by a damage palette; even the black background turns dark red](img/12-palette-damage.png)

freedoom2's COLORMAP: one column per colour, light levels 0 (top) to 31, then the invulnerability greys and the all-black row below the separator:

![The colormap grid: every column fades to black going down, colours jumping between ramps on the way](img/12-colormap-grid.png)

## Quiz (optional)

1. When the player takes damage the screen flashes red. Why is that close to free, and what would it cost if the engine did it by changing pixels in the framebuffer instead?
   <details><summary>Answer</summary>The flash swaps which palette the screen is shown through: 768 bytes to the VGA's palette registers (for us, a 256-entry LUT rebuild). The framebuffer isn't touched, so its hash doesn't change. Doing it in the framebuffer would mean rewriting all 64,000 pixels every frame of the flash, and you couldn't undo it without redrawing, because "reddened" indices lose the original colour.</details>
2. Why does COLORMAP store palette *indices* rather than RGB colours?
   <details><summary>Answer</summary>The framebuffer holds indices (mode 13h can only show 256 colours at once), so a lighting result has to be an index anyway. Storing the nearest index means the hard part (multiply RGB by brightness, search 256 colours for the closest) was done once, offline, by the tool that made the WAD. At run time, lighting is one byte read per pixel, with no multiply, which suited a CPU without fast arithmetic.</details>
3. Colormap 0 is "full brightness". Why isn't it a perfect identity (index i → i)?
   <details><summary>Answer</summary>The palette contains duplicate colours: indices 0xA8, 0xD0 and 0xE0 are all the same white as index 4, for example. The table was built by searching for the nearest colour, and the first exact match found is the earlier twin. The picture is the same either way, since the twins have identical RGB.</details>
4. What would go wrong if we applied a palette effect (e.g. the radiation-suit green) to the framebuffer in core instead of in the platform?
   <details><summary>Answer</summary>Core would need RGB maths or a second remap table, breaking the "core writes indices only" rule. The framebuffer hash would change with every flash, so tests and demo comparisons would depend on status-bar effects. And the effect would have to be redrawn every frame instead of being one LUT change. Keeping the palette in the platform keeps core's output exact and headless.</details>
5. A PWAD you drop on the page has no PLAYPAL. What does the shell do, and how did vanilla handle the same thing?
   <details><summary>Answer</summary>Our shell loads the WAD, says `lump "PLAYPAL" not found` in the status line and keeps the stand-in palette. Vanilla never had this problem, because a PWAD was always loaded *on top of* an IWAD: the last-match-wins lookup (Lesson 03) found the IWAD's PLAYPAL unless the PWAD replaced it. Loading a PWAD alone, as our drop zone allows, is something vanilla didn't support.</details>

## Further reading

- Doom Wiki: "PLAYPAL", "COLORMAP", "Palette".
- *The Unofficial Doom Specs*: the PLAYPAL and COLORMAP sections.
- Fabien Sanglard, *Game Engine Black Book: DOOM*: "Lighting" and the VGA palette.
- linuxdoom-1.10: `r_data.c` (`R_InitColormaps`), `i_video.c` (`I_SetPalette`), `st_stuff.c` (`ST_doPaletteStuff`), `r_main.h` (`NUMCOLORMAPS`).

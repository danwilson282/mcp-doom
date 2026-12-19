# Lesson 11: The browser shell & framebuffer

**Goal:** A 320×200 palette-index framebuffer in core, drawn to a scaled canvas in the browser.
**Branch:** lesson/11-browser-shell-framebuffer · **Date:** 2026-12-19

## Observable outcome

`npm run dev` and open <http://localhost:5173>: a crisp, scaled test pattern (a border, colour bars and a one-pixel checkerboard) fills the window, with a status line naming the WAD that was loaded. `npm run test:e2e` asserts the pattern's framebuffer hash and saves the canvas as `docs/lessons/img/11-test-pattern.png`.

## In plain English

So far everything we've built has been invisible: numbers parsed out of a file and checked by tests. This lesson gives the engine a screen. The engine's screen is a grid of 320 × 200 numbers, one per dot. Each number says "use colour number N from the paint chart" rather than spelling out the colour. It works like paint-by-numbers: the engine fills in the numbers, and the browser looks each number up in the paint chart and colours the dot, then enlarges the picture without smudging it. Keeping the engine on the "numbers" side means it never needs a browser to draw. Tests (and later, AI agents) can run it anywhere and check a whole picture by comparing one fingerprint number.

## Key concepts

- **Framebuffer:** a block of memory holding one frame's pixels. Ours is a `Uint8Array(320 × 200)`, one byte per pixel, row by row from the top-left.
- **Mode 13h:** the VGA graphics mode the original ran in: 320×200 pixels, 256 colours, one byte per pixel, with the screen memory at a fixed address.
- **Palette index (indexed colour):** a pixel stores a number 0–255 that picks a colour from a 256-entry palette, instead of storing the colour itself.
- **Blit:** copying a finished image to the screen in one go ("block image transfer"). Ours converts indices to RGBA and calls `putImageData`.
- **Precomputed `Uint32Array` palette:** each palette entry packed as one 32-bit RGBA word, so converting a pixel is a single array lookup and a single write.
- **Integer scaling + `image-rendering: pixelated`:** enlarging the canvas by a whole number so every source pixel becomes an exact block of screen pixels, with no blurring.
- **Pixel aspect ratio (1.2):** 320×200 was shown on 4:3 monitors, so every pixel was 1.2× taller than wide. We stretch vertically to match.
- **Framebuffer hash:** a 32-bit fingerprint (FNV-1a) of all 64,000 pixel bytes. Two frames with the same hash are, for test purposes, identical.
- **Debug hook (`window.__mcpDoom`):** a small object the dev shell puts on `window` so Playwright can drive the engine and read its state.

## The problem

In 1993 a game drew to the screen by writing bytes straight into video memory. Mode 13h maps the 64,000 pixels to the 64,000 bytes at address `0xA0000`, so "set pixel (x, y) to colour c" is a single store: `screen[y * 320 + x] = c`. One byte per pixel was all a 4 MB, ~33 MHz 386 could afford: a full screen of 24-bit colour would be 192 KB to fill 35 times a second, and even the VGA card only had 256 KB. With a palette, the hardware turns each byte into a colour as it scans the screen out, for free, and changing the 768-byte palette recolours the whole screen at once (that's how the red damage flash works).

The browser has no indexed-colour mode: a canvas wants 4 bytes (RGBA) per pixel. We keep the engine faithful (it writes indices, exactly as the original did) and give the conversion to the platform layer, which does the VGA card's job in software.

## The idea

Who owns what: core draws indices, the platform turns them into pixels.

```mermaid
flowchart LR
  subgraph core["src/core (pure, headless)"]
    TP["drawTestPattern(fb)"] --> FB["Framebuffer<br/>Uint8Array(320×200)<br/>palette indices"]
    FB --> H["fb.hash()<br/>FNV-1a, 32-bit"]
  end
  subgraph platform["src/platform/browser"]
    PAL["palette RGB<br/>(768 bytes)"] --> LUT["Uint32Array(256)<br/>packed RGBA"]
    FB --> BLIT["blit: for each pixel<br/>out[i] = lut[pixels[i]]"]
    LUT --> BLIT
    BLIT --> ID["ImageData 320×200"] --> CV["canvas<br/>putImageData"]
    CV --> CSS["CSS size: 320s × 240s<br/>image-rendering: pixelated"]
    H --> HOOK["window.__mcpDoom"]
  end
  PW["Playwright"] --> HOOK
```

One frame, start to finish:

```mermaid
sequenceDiagram
  participant M as main.ts
  participant W as fetch /wads/
  participant C as core (Framebuffer)
  participant B as blit.ts
  participant V as canvas
  M->>W: fetch('/wads/freedoom2.wad')
  W-->>M: ArrayBuffer (or nothing: drag-and-drop instead)
  M->>C: drawTestPattern(fb)
  M->>B: blit(fb, lut, imageData)
  B->>V: putImageData(imageData, 0, 0)
  Note over V: CSS scales 320×200 up,<br/>pixelated, aspect 1.2
```

Memory layout: row-major, one byte per pixel, the same as mode 13h's `0xA0000`.

```
index = y * 320 + x

        x=0   1   2  …  319
y=0   [   0][   1][   2] … [ 319]
y=1   [ 320][ 321][ 322] … [ 639]
 ⋮
y=199 [63680]          … [63999]
```

## Plan

- [x] 1. `Framebuffer`: size, `pixels`, `clear`, and pixel indexing (`y * width + x`)
- [x] 2. `fillRect` with clipping to the screen edges
- [x] 3. `hash()`: FNV-1a over the pixels; `drawTestPattern` with a pinned hash
- [x] 4. Platform `blit.ts`: palette → `Uint32Array` LUT, indices → `ImageData`; `scale.ts`: integer scale with the 1.2 aspect
- [x] 5. The shell: Playwright spec first (canvas exists, hash matches, screenshot), then `index.html`, `main.ts`, `debugHook.ts`, WAD loading (fetch, drag-and-drop fallback)

## What we built

### `src/core/render/Framebuffer.ts` (test: `Framebuffer.test.ts`)

The engine's screen: 64,000 bytes, one palette index per pixel, plus a few ways to draw into it and to fingerprint it.

- `SCREENWIDTH = 320`, `SCREENHEIGHT = 200`: the original's names from doomdef.h.
- `pixels: Uint8Array`: row-major, so pixel (x, y) is `pixels[y * width + x]`, the same arithmetic the original used on video memory.
- `clear(color)` and `setPixel`/`getPixel`. `setPixel` is unchecked on purpose: callers clip, as the original's inner loops assumed.
- `fillRect(x, y, w, h, color)` clips once, then fills each row with `pixels.fill` (a `memset`):

  ```ts
  const x0 = Math.max(x, 0);
  const x1 = Math.min(x + w, this.width);
  // ...
  this.pixels.fill(color, start + x0, start + x1);
  ```

  Without the clip, a box hanging off the right edge reappears on the left of the next row.
- `fnv1a(bytes)` and `hash()`: a 32-bit FNV-1a fingerprint, `h = Math.imul(h ^ byte, 0x01000193)`. The tests pin the published reference vectors.

### `src/core/render/testPattern.ts` (test: `testPattern.test.ts`)

A calibration card. Each part catches one display bug:
- the 1-pixel border catches cropping and offsets;
- the colour bars catch wrong palette conversion (wrong byte order shows up as red/blue swapped);
- the 256-index ramp checks that every palette entry is used;
- the 1-pixel checkerboard catches blurry scaling, which turns it grey.

`TEST_PATTERN_HASH = 0xaddec7c9` is a golden value. The structural tests prove the picture is right; the hash then guards it against any change.

### `src/platform/browser/blit.ts` (test: `blit.test.ts`)

The browser doing the VGA card's job.
- `buildPaletteLut(rgb)` packs 256 RGB triplets into a `Uint32Array`, as `A<<24 | B<<16 | G<<8 | R`. Typed arrays use the host's byte order (little-endian), so this word lands in memory as the bytes R, G, B, A.
- `blit(fb, lut, out)`: `out[i] = lut[src[i]]`, one lookup and one 32-bit write per pixel. `out` is a `Uint32Array` view over `ImageData.data`'s buffer.
- `palette332()`: a stand-in palette (index bits RRRGGGBB) until Lesson 12 loads PLAYPAL.

### `src/platform/browser/scale.ts` (test: `scale.test.ts`)

`fitCanvas(viewW, viewH, devicePixelRatio)` picks the largest **whole-number** scale at which 320×**240** fits, counted in device pixels, and returns the CSS size. The 240 is 200 × 1.2, the aspect correction.

### `src/platform/browser/debugHook.ts`

The `window.__mcpDoom` interface (dev builds only, gated on `import.meta.env.DEV`): `whenReady()`, `framebufferHash()` and `wad()`. Later lessons add map loading and stepping.

### `src/platform/browser/main.ts` and `index.html`

The shell. It creates the `Framebuffer`, an `ImageData` and its `Uint32Array` view, and draws the test pattern. `present()` (our `I_FinishUpdate`) then blits it and calls `putImageData`. The canvas bitmap stays 320×200 while CSS sizes the element, with `image-rendering: pixelated`. The WAD comes from `fetch('/wads/<name>')` (default `freedoom2.wad`, or `?wad=…`). If that file is missing, you can drop a WAD onto the page instead. Either way the bytes go to `Wad.fromBuffer`, and a bad file is reported in the status line, not thrown.

### `e2e/framebuffer.spec.ts`

Checks that the canvas is 320×200 internally and 1600×1200 on screen at a 1600×1200 viewport, that the hook's hash equals `TEST_PATTERN_HASH`, and that real canvas pixels are the right colours (so the blit is checked end to end). It also covers drag-and-drop with a synthetic PWAD, a dropped non-WAD, and fetching freedoom2.wad (skipped if it's missing). It saves the screenshot.

## Gotchas & vanilla quirks

- **Byte order bites here.** `Uint32Array` writes in host order. On a big-endian machine our packing would come out as A, B, G, R. No browser platform is big-endian today, so we accept the assumption and the unit test states it. `DataView` would make it explicit, but costs a call per pixel.
- **The canvas has two sizes.** `canvas.width/height` is the bitmap (always 320×200); `canvas.style.width/height` is how big it's shown. Set only the CSS size, or you'd be drawing into a 1600×1200 bitmap.
- **1.2 aspect vs integer scale.** Width scales by a whole number `s`, but height becomes 200 × 1.2 × `s`. Only when `s` is a multiple of 5 is every source row the same height (6 rows at 5×). At other sizes some rows are one device pixel taller than others. The original had the same thing, done by the monitor stretching 200 lines across a 4:3 tube.
- **Missing files return 200.** Vite's SPA fallback answers `/wads/nope.wad` with `index.html`, so `response.ok` is true. The shell checks for `Content-Type: application/octet-stream`, which only our `wads/` middleware sends.
- **`window.__MCP-Doom` isn't valid JS** (hyphen), so the hook is `window.__mcpDoom`.
- **Golden hashes change on purpose.** If you change the test pattern, the pinned hash *should* fail. Re-pin it only after the structural tests and a look at the screenshot.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/render/Framebuffer.ts#Framebuffer` | `screens[0]` (v_video.c), `SCREENWIDTH`/`SCREENHEIGHT` (doomdef.h) |
| `src/core/render/Framebuffer.ts#fillRect` | `V_DrawBlock` / `memset` on `screens[0]` |
| `src/platform/browser/blit.ts#blit` | `I_FinishUpdate` (i_video.c) |
| `src/platform/browser/blit.ts#buildPaletteLut` | `I_SetPalette` (i_video.c) |
| `src/platform/browser/scale.ts#fitCanvas` | the `-2`/`-3` multiply option in `I_InitGraphics` (i_video.c) |
| `src/platform/browser/main.ts` | `I_InitGraphics` + `D_DoomMain`'s WAD loading (`D_AddFile`) |

## Try it

```sh
npm run dev                      # open http://localhost:5173
# http://localhost:5173/?wad=freedoom1.wad   loads another WAD from wads/
# http://localhost:5173/?wad=none.wad        then drag any .wad onto the page
npm test -- src/core/render src/platform
npm run test:e2e -- e2e/framebuffer.spec.ts   # asserts the hash, saves the screenshot
```

In the devtools console:

```js
__mcpDoom.framebufferHash().toString(16)  // 'addec7c9'
__mcpDoom.wad()                           // { name: 'freedoom2.wad', type: 'IWAD', lumps: 3610, maps: [...32] }
```

The test pattern at 5× (1600×1200: each source pixel is a 5×6 block), through the stand-in 3-3-2 palette:

![The test pattern: a white border, eight colour bars, a ramp through all 256 palette indices and a 1-pixel checkerboard](img/11-test-pattern.png)

## Quiz (optional)

1. Why does core write palette *indices* instead of RGBA, when the browser needs RGBA anyway?
   <details><summary>Answer</summary>It's faithful and it's cheaper where it matters. The renderer's lighting (Lesson 25) works by remapping indices through COLORMAP, and the screen effects (damage red, pickup flash) work by swapping the whole palette. Both only work on indices. It also keeps core headless: a `Uint8Array` of indices can be hashed and compared in Node with no canvas, so tests and the future MCP server never need a browser. And it's 4× less data to write per frame. The conversion happens once, at the very end, in the platform.</details>
2. What would you see if `buildPaletteLut` packed `R<<24 | G<<16 | B<<8 | A` instead?
   <details><summary>Answer</summary>On a little-endian machine the bytes land as A, B, G, R. Alpha 255 goes into the red channel, the real red goes into alpha, and blue and green swap. The screen would be red-tinted and partly transparent, with the colour bars in the wrong places. The canvas-pixel check in the Playwright spec (the sixth bar must be pure red) would fail. The unit test for the LUT would catch it first.</details>
3. Why is the scale a whole number, and what goes wrong at 2.5×?
   <details><summary>Answer</summary>At 2.5× some source pixels cover 2 screen pixels and others cover 3, so a 1-pixel checkerboard turns into an uneven pattern of thin and thick stripes. Even with `pixelated`, nearest-neighbour can't make every pixel the same size. With a whole number every pixel is an identical block. The aspect stretch to 240 rows reintroduces this vertically unless the scale is a multiple of 5, which is a deliberate trade-off for the right proportions.</details>
4. The fetch for a missing WAD returns status 200. Why, and what would happen if the shell only checked `response.ok`?
   <details><summary>Answer</summary>Vite's dev server falls back to `index.html` for unknown paths (as single-page apps expect), so the response is an HTML page with status 200. The shell would hand HTML bytes to `Wad.fromBuffer`, which would reject the `<!do` magic. That's not a crash, because the error is caught, but the user would see "not a WAD" instead of "drop a WAD onto the page". Checking the content type tells a real WAD apart from the fallback.</details>
5. Why does Playwright assert a framebuffer hash rather than compare the screenshot to a baseline image?
   <details><summary>Answer</summary>The hash is computed from the 64,000 indices core produced, before any browser scaling, colour management or font rendering. So it is exact and identical on every machine and browser. Screenshots depend on the GPU, DPR, the OS and the overlay text. The hash also tests the thing we care about (what the engine drew), and the same check will run headless in Node for demos and the MCP server. Screenshots stay as documentation for humans.</details>

## Further reading

- Fabien Sanglard, *Game Engine Black Book: DOOM*: the VGA chapter (mode 13h, planar "mode Y", palette registers).
- Doom Wiki: "PLAYPAL" (next lesson) and "Aspect ratio".
- FNV hash: Fowler–Noll–Vo, the reference parameters and test vectors (isthe.com/chongo/tech/comp/fnv).
- MDN: `ImageData`, `CanvasRenderingContext2D.putImageData`, CSS `image-rendering`.
- linuxdoom-1.10: `v_video.c` (`V_Init`, `screens[]`), `i_video.c` (`I_FinishUpdate`, `I_SetPalette`).

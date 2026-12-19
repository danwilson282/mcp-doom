# Lesson 13: The automap

**Goal:** Draw any map's linedefs as a 2D overhead view with pan and zoom.
**Branch:** lesson/13-automap · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173>: the shell opens on **MAP01 of freedoom2 as an automap**, a top-down line drawing of the level. Arrow keys pan, **=** and **-** zoom, **0** zooms out to the whole map, and the map selector (or `?map=MAP07`) switches level. `npm run test:e2e` asserts the framebuffer hash of MAP01's automap at a fixed view (computed by core in Node, so shell and core must agree) and saves `docs/lessons/img/13-automap-map01.png` and `docs/lessons/img/13-automap-map01-full.png`.

## In plain English

So far we could load a level into memory, but all we have is lists of numbers: corner points and the walls that join them. The automap is the engine's built-in floor plan: it draws every wall as a line, seen from above, like a map in a shopping centre. To do that we need two skills. First, turning a position in the level (measured in map units, thousands across) into a position on the 320×200 screen, which is just "shift and shrink", like fitting a large drawing onto a postcard. Second, drawing a straight line out of square pixels, and chopping off the parts that fall outside the screen, so we never scribble beyond the edge of the picture. Without this we'd have no way to *see* that our map loading is right, and later, no way to see where the player is.

## Key concepts

- **World → screen transform:** subtract the window's corner, multiply by a scale, flip y (map y goes up, screen y goes down). Done in 16.16 fixed point, as everything else in the engine.
- **Map window:** the rectangle of the level currently on screen (`m_x`, `m_y`, `m_w`, `m_h`). Panning moves it, zooming resizes it around its centre.
- **Bresenham line drawing:** an integer-only way to pick which pixels a line passes through, using a running error term instead of a slope. One add and one compare per pixel; no division, no floats.
- **Cohen–Sutherland clipping:** give each endpoint a 4-bit "outcode" (left/right/above/below the screen). Both outside the same edge? Throw the line away. Otherwise slide the outside end onto the edge it crosses and repeat.
- **Colour coding:** one-sided walls red, floor-height changes brown, ceiling-height changes yellow, other two-sided lines grey, teleporters dark red. Secret doors are drawn as plain red walls to hide them.

## The problem

A 386 has no floating-point unit, and a divide takes ~40 cycles. A line drawer that computes `y = m·x + c` for every pixel needs a float multiply (or a divide for the slope) per line and rounding per pixel. Bresenham's 1962 algorithm needs only integer adds and compares in its inner loop, so it was *the* way to draw lines on 1980s and 90s hardware.

The screen is 64,000 bytes of video memory and nothing stops a program writing beyond it. A line whose end is off-screen would scribble over whatever lies past the framebuffer (or wrap round to the other side of the picture). And a level is far bigger than the screen when zoomed in: drawing a 5,000-pixel line just to discard most of it would waste the frame. So every line is **clipped** to the screen rectangle first, in a handful of integer operations, and only then drawn.

The scale itself is a fixed-point number (`scale_mtof`, "map to frame"), so going from map units to pixels is one `FixedMul` per coordinate.

## The idea

The pipeline for one wall, from the level's vertexes to pixels:

```mermaid
flowchart LR
  L["Line<br/>v1, v2 (map units, fixed)"] --> C{"wall colour?<br/>one-sided, height change,<br/>secret, hidden"}
  C -->|"no colour"| X1["skip"]
  C --> R{"both ends past<br/>the same window edge?"}
  R -->|yes| X2["skip (trivial reject)"]
  R -->|no| T["transform to frame<br/>CXMTOF / CYMTOF"]
  T --> K["clip to the screen<br/>(Cohen–Sutherland)"]
  K -->|"entirely outside"| X3["skip"]
  K --> B["Bresenham<br/>PUTDOT per pixel"] --> FB["Framebuffer"]
```

Map space and frame space: y flips, and the window's bottom-left corner becomes the screen's bottom-left.

```
 map space (fixed, y up)                    frame space (pixels, y down)
                                             (0,0) ─────────────── (319,0)
   ▲ y        m_x2,m_y2                        │                      │
   │   ┌─────────┐                             │    the window,       │
   │   │ window  │   ── CXMTOF(x) = MTOF(x - m_x)                     │
   │   └─────────┘   ── CYMTOF(y) = f_h - MTOF(y - m_y)               │
   │ m_x,m_y                                    │                      │
   └──────────▶ x                            (0,199) ───────────── (319,199)
                       MTOF(v) = FixedMul(v, scale_mtof) >> 16
```

Outcodes for Cohen–Sutherland (vanilla's bit values):

```
            LEFT=1 │           │ RIGHT=2
   TOP|LEFT  1001  │ TOP 1000  │  1010 TOP|RIGHT        TOP=8
   ────────────────┼───────────┼────────────────
   LEFT      0001  │ inside    │  0010 RIGHT
                   │   0000    │
   ────────────────┼───────────┼────────────────
   BOT|LEFT  0101  │ BOT 0100  │  0110 BOT|RIGHT        BOTTOM=4
```

Both codes share a bit → the whole line is off that side: reject. Both zero → inside: draw. Otherwise move one outside end onto the edge and recompute.

How the browser drives it (until Lesson 14 there's no tic loop, so one key press is one tic's worth of pan or zoom):

```mermaid
sequenceDiagram
  participant K as keyboard / map selector
  participant S as shell (main.ts)
  participant A as core/ui/automap
  participant F as framebuffer
  K->>S: MAP07 selected
  S->>A: loadLevel → createAutomapView(level)
  K->>S: ArrowRight / = / 0
  S->>A: panAutomap / zoomAutomap / zoomOutFull
  S->>A: drawAutomap(fb, level, view)
  A->>F: clear, walls, crosshair
  S->>S: blit → canvas
```

## Plan

- [x] 1. `drawFline`: vanilla Bresenham into the framebuffer, tested in all 8 octants
- [x] 2. `clipFline`: Cohen–Sutherland clipping to the frame, tested edge by edge
- [x] 3. The automap view: map bounds, initial scale, the world → screen transform, pan and zoom with their clamps
- [x] 4. `wallColor` and `drawAutomap`: colour coding, trivial reject, transform, clip, draw; every freedoom2 map draws
- [x] 5. The shell: Playwright spec first, then the automap view, map selector, keys, debug hook and screenshots

## What we built

### `src/core/render/drawLine.ts` (test: `drawLine.test.ts`)

How to draw a straight line out of square pixels, and how to cut a line down to the part that fits on the screen. It lives in `render/` because it's a general drawing tool; the automap is its only user (vanilla draws walls as columns, not lines).

- `drawFline(fb, line, color)` is `AM_drawFline`: Bresenham with vanilla's exact error term. It steps along the longer axis; `d` tracks the drift from the ideal line, doubled so half a pixel is still an integer:

  ```ts
  let d = ay - ax / 2;
  for (;;) {
    fb.setPixel(x, y, color);   // PUTDOT
    if (x === b.x) return;
    if (d >= 0) { y += sy; d -= ax; }
    x += sx; d += ay;
  }
  ```

  Tests pin vanilla's tie-breaking (`(0,0)→(4,2)` lights `(1,1)`, not `(1,0)`) and, for one line in each of the 8 octants: one pixel per major-axis step, a connected chain from a to b, and no pixel more than half a pixel off the true line. A line with an end off the frame is refused, so a clipping bug can never write outside the screen.
- `outcode(x, y, w, h)` is vanilla's `DOOUTCODE` macro, with vanilla's bit values (`LEFT 1, RIGHT 2, BOTTOM 4, TOP 8`).
- `clipFline(line, w, h)` is the frame-space loop of `AM_clipMline`: reject when both codes share a bit, otherwise move an outside end onto the edge it crosses (similar triangles, integer division truncating toward zero) and repeat. Tested per edge, for a line through two edges, for the "passes outside a corner" case that the first test can't reject, and that its output is always drawable.

### `src/core/ui/automap.ts` (tests: `automap.test.ts`, `automap.freedoom.test.ts`)

The automap: its camera (which part of the level is on screen and how big), and the drawing.

- **`AutomapView`** gathers vanilla's globals into one plain object: the frame size (`f_w`, `f_h` → `fw`, `fh`), the window (`m_x`, `m_y`, `m_w`, `m_h` → `x`, `y`, `w`, `h`), the scale both ways (`scale_mtof`, `scale_ftom`), the zoom limits and the level's bounds.
- **The transform**: `mtof` / `ftom` (`MTOF` / `FTOM`) and `cxmtof` / `cymtof` (`CXMTOF` / `CYMTOF`). `cymtof` flips y: `view.fh - mtof(view, y - view.y)`.
- **`createAutomapView(level, fw, fh)`** is `AM_findMinMaxBoundaries` + `AM_LevelInit` + `AM_initVariables`. The zoom-out limit is the scale at which the whole map fits; the zoom-in limit is 32 units (2 × `PLAYERRADIUS`) filling the frame's height; the start scale is the whole-map scale divided by 0.7 (`INITSCALEMTOF = 45875`). The window is centred on the player 1 start (vanilla: on the player, who starts there).
- **`zoomAutomap(view, mul)`** is `AM_changeWindowScale`: multiply the scale by `M_ZOOMIN` (1.02) or `M_ZOOMOUT` (1/1.02), clamp to the limits, then `AM_activateNewScale` resizes the window about its centre. **`zoomOutFull`** is `AM_minOutWindowScale` (the 0 key).
- **`panAutomap(view, fdx, fdy)`** is `AM_changeWindowLoc`: move by `FTOM(F_PANINC)` (4 pixels' worth) per tic and keep the window's **centre** inside the level's bounding box.
- **`wallColor(line, reveal)`** is `AM_drawWalls`' decision tree. `reveal` is vanilla's `cheating` (the reveal-all cheat); without it, only `ML_MAPPED` lines show:

  | Line | Colour (palette index) |
  |---|---|
  | one-sided | `WALLCOLORS` red (176) |
  | teleporter (special 39) | `WALLCOLORS + WALLRANGE/2`, darker red (184) |
  | `ML_SECRET` | `SECRETWALLCOLORS`, which *is* red: disguised as a wall |
  | floor height changes | `FDWALLCOLORS` brown (64) |
  | ceiling height changes | `CDWALLCOLORS` yellow (231) |
  | two-sided, no change | `TSWALLCOLORS` grey (96), only when revealing |
- **`drawAutomap(fb, level, view, reveal = true)`** is `AM_Drawer`: clear to black, then for each line: colour → map-space trivial reject (`AM_clipMline`'s first half) → transform → `clipFline` → `drawFline`. Then the crosshair, one grey pixel at vanilla's `fb[(f_w * (f_h + 1)) / 2]`.
- The real-WAD test draws all 32 freedoom2 maps, at the start view and zoomed right out, and checks red walls and brown steps appear.

### `src/platform/browser/main.ts`, `debugHook.ts` and `index.html`

- The shell now opens on the **automap** view (V still cycles through it, the test pattern, the swatch and the colormap grid). `?view=` still picks the start view.
- On WAD load it fills a **map selector** (`#map`) with the WAD's maps and loads `?map=…` or the first one. `loadMap` is our `P_SetupLevel` + `AM_LevelInit`; a map that fails to load is reported in the status line.
- Keys (vanilla's `AM_Responder`): arrows pan, **=** / **+** and **-** zoom, **0** zooms right out. Until the tic loop (Lesson 14), each keydown, including key repeat, counts as one tic. Keys pressed while the selector has focus are left to the selector.
- The debug hook gains `map()` and `loadMap(name)`.

### `e2e/automap.spec.ts`

- With no WAD: the automap view is blank, the selector empty, and the keys don't throw.
- With freedoom2: the shell opens on MAP01 and its hash equals what **core draws in Node** for the same map and view. A sequence of key presses (0, ten =, five →, three ↑, one -) gives the same hash as the same calls in core. The selector and `?map=` both switch maps, and the test loads **every map** through the hook and checks each hash against core.
- It saves the two screenshots below. `framebuffer.spec.ts` now asks for `?view=test-pattern`, and `palette.spec.ts`'s V-cycle test starts from `automap`.

## Gotchas & vanilla quirks

- **Fixed point loses walls at the edge of a "whole map" view.** 1/1.25 = 0.8 truncates to `52428/65536`, so a window meant to be exactly 256 units wide is 1/256 of a unit short. A wall exactly on the map's edge is then just outside it and isn't drawn. The two-room test pins this, and the *east* wall is lost differently from the west: it would round onto column 319, but the map-space test rejects it first, because 256.0 > 255.998. Vanilla behaves the same.
- **The view starts where the player starts, not in the middle of the map.** freedoom2 MAP01's start is at (−192, −192), near its west edge, so the level stretches off to the right. The **0** key keeps the centre too (it's `AM_minOutWindowScale`), so even "whole map" scale shows only part of a level this lopsided. Pan to see the rest: the clamp lets the centre go anywhere inside the level's bounds.
- **Screen y goes down, map y goes up.** Forget the flip in `cymtof` and every map is drawn upside-down. The ArrowUp key pans *north* (a larger map y).
- **VANILLA QUIRK (bottom clip):** clipping against the bottom edge works out x where the line meets `y = h`, but puts the point at `y = h − 1`. It's off by a fraction of a pixel, and we keep it so the pixels match.
- **Secret doors are hidden by ordering, not by a special colour.** `SECRETWALLCOLORS` equals `WALLCOLORS`. The `ML_SECRET` test simply comes before the height tests that would have coloured the door brown or yellow.
- **Integer overflow in the clip maths.** Vanilla's `dx * (…)` is a 32-bit C multiply that can overflow when zoomed in on a huge line. Our version uses JS doubles and stays exact. The automap doesn't affect the simulation, so this can't break demo sync.
- **The automap is cosmetic.** Unlike the renderer and the playsim, nothing here feeds back into game state, so the browser can take one key press as one tic without hurting determinism.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/render/drawLine.ts#drawFline` | `AM_drawFline` (am_map.c) |
| `src/core/render/drawLine.ts#clipFline` | the frame-space half of `AM_clipMline` (am_map.c) |
| `src/core/render/drawLine.ts#outcode` | `DOOUTCODE` (am_map.c) |
| `src/core/ui/automap.ts#drawAutomap` | `AM_Drawer`, `AM_clearFB`, `AM_drawMline`, `AM_drawCrosshair` (am_map.c) |
| `src/core/ui/automap.ts#wallColor` | the colour choices in `AM_drawWalls` (am_map.c) |
| `src/core/ui/automap.ts` `clipMline` | the map-space half of `AM_clipMline` (am_map.c) |
| `src/core/ui/automap.ts#createAutomapView` | `AM_findMinMaxBoundaries`, `AM_LevelInit`, `AM_initVariables` (am_map.c) |
| `src/core/ui/automap.ts#mtof`, `ftom`, `cxmtof`, `cymtof` | `MTOF`, `FTOM`, `CXMTOF`, `CYMTOF` (am_map.c) |
| `src/core/ui/automap.ts#zoomAutomap`, `zoomOutFull` | `AM_changeWindowScale`, `AM_activateNewScale`, `AM_minOutWindowScale` (am_map.c) |
| `src/core/ui/automap.ts#panAutomap` | `AM_changeWindowLoc` (am_map.c) |
| `src/platform/browser/main.ts#automapKey` | `AM_Responder` (am_map.c) |

## Try it

```sh
npm run dev                                   # open http://localhost:5173: MAP01's automap
# http://localhost:5173/?map=MAP07            start on another map
npm test -- src/core/render/drawLine src/core/ui   # Bresenham, clipping, automap (+ every freedoom2 map)
npm run test:e2e -- e2e/automap.spec.ts       # hashes vs core, all maps, screenshots
```

Keys: **arrows** pan, **=** / **-** zoom, **0** zoom right out, **V** switch view, **[ ]** palettes. In the devtools console:

```js
__mcpDoom.loadMap('MAP29')
__mcpDoom.map()                          // 'MAP29'
__mcpDoom.framebufferHash().toString(16)
```

freedoom2 MAP01 at the start view, centred on the player 1 start (the grey dot in the middle): red walls, brown steps and ledges, yellow doors, grey flat two-sided lines:

![freedoom2 MAP01's automap at the start view: the level drawn in red, brown, yellow and grey lines, extending to the right of the centre](img/13-automap-map01.png)

After pressing **0**: the whole-map scale, still centred on the start, which sits near the map's west edge:

![The same map zoomed right out: the whole level's height fits on screen, in the right half](img/13-automap-map01-full.png)

## Quiz (optional)

1. Bresenham draws a line without ever computing its slope. What does the error term `d` stand for, and why is everything doubled (`ax = 2·|dx|`)?
   <details><summary>Answer</summary>`d` tracks how far the true line has drifted away from the row (or column) we're currently drawing on, scaled up by 2·|dx| so it stays an integer. Each step along the major axis adds the minor-axis drift (`ay`). Once the drift reaches half a pixel (`d ≥ 0`, because `d` started at `ay − ax/2`), we step the minor axis and subtract a whole pixel (`ax`). Doubling turns "half a pixel" into a whole number, so the inner loop is only integer adds and compares, with no division or floats. That suited a 386 with no FPU.</details>
2. Why test each line against the window *in map units* before transforming it, when `clipFline` would reject it anyway?
   <details><summary>Answer</summary>It's cheaper. The map-space test is four compares per end. Transforming costs two `FixedMul`s per end, and clipping more after that. Zoomed in on a big level, most lines are off-screen, so most of them never get multiplied. It also keeps far-away coordinates out of the frame-space maths, where huge pixel values could overflow C's 32-bit multiply.</details>
3. What would go wrong if `drawFline` were given an unclipped line on the original 1993 hardware?
   <details><summary>Answer</summary>It writes `fb[y * 320 + x]` with no bounds check. A negative or too-large y writes outside the 64,000-byte screen into whatever memory is next to it (other buffers, game data), and an x past the edge wraps onto the neighbouring row. Clipping guarantees every pixel is on screen, and it avoids stepping through thousands of invisible pixels when zoomed in. Ours checks the ends and refuses, as vanilla did.</details>
4. A secret door is a two-sided line whose ceiling changes height. Why does it show up red on the automap rather than yellow, and what would happen if you moved the `ML_SECRET` test below the height tests?
   <details><summary>Answer</summary>`AM_drawWalls` checks `ML_SECRET` before looking at heights and draws it in `SECRETWALLCOLORS`, which is the same red as a solid wall. Moved below the height tests, the door would be caught by the "ceiling changes" rule first and drawn yellow, like every other door, giving the secret away.</details>
5. Zoomed right out on the two-room test map, neither side wall is drawn. Why not, when the map is exactly 256 units wide and the frame 320 pixels?
   <details><summary>Answer</summary>The whole-map scale is 1.25 px/unit, and its inverse 0.8 can't be written exactly in 16.16: it truncates to 52428/65536. So the window, `FTOM(320)`, comes out 1/256 of a unit short of 256, centred on the map. Both side walls fall just outside it. The west wall projects to column −1, and the east wall is rejected by the map-space test even though it would round onto column 319. Fixed point is exact for adding but not for every fraction.</details>

## Further reading

- linuxdoom-1.10 `am_map.c`: `AM_Drawer`, `AM_drawWalls`, `AM_clipMline`, `AM_drawFline`, `AM_LevelInit`, `AM_changeWindowScale`, `AM_changeWindowLoc`.
- Doom Wiki: "Automap".
- J. E. Bresenham, "Algorithm for computer control of a digital plotter" (1965).
- Foley, van Dam et al., *Computer Graphics: Principles and Practice*: Cohen–Sutherland line clipping.

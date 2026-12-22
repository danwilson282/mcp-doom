# Lesson 40d: Power-ups you can see

**Goal:** Draw what the power-ups do to the picture: the invisible player's shimmer, the light-amplification and invulnerability views, and the computer map on the automap.
**Branch:** lesson/40d-power-ups-you-can-see · **Date:** 2026-12-22

## Observable outcome

An e2e spec (`npm run test:e2e -- powerups`) loads Freedoom2 MAP01 at the player 1 start and gives the player each power through the debug hook (our IDBEHOLD cheat). It saves five screenshots, each checked against core's frame by hash:

- `docs/lessons/img/40d-normal.png`: the start, lit as usual, looking east down a dark corridor.
- `docs/lessons/img/40d-light-amp.png`: the same view through light amplification: every wall, floor and thing at full brightness, however dark the room.
- `docs/lessons/img/40d-invulnerability.png`: through the invulnerability colormap: everything in inverted greys.
- `docs/lessons/img/40d-automap-seen.png` and `40d-computer-map.png`: the automap with cheating off, after one look from the start: first only the lines seen, then, with the computer map, the rest of the level in grey.

## In plain English

Some power-ups don't just change numbers, they change what you see. Light-amplification goggles make every room look fully lit. Invulnerability turns the whole world into a negative, in greys. Partial invisibility makes a body a shimmer of the pixels behind it. And the computer map draws the whole level on the automap, including the parts you haven't been to.

The renderer normally picks one of 32 "darkening tables" for every column of wall and every row of floor, from the light and the distance. Goggles simply say "use this one table for everything", which costs nothing because every pixel goes through a table anyway. The shimmer is a column drawer that doesn't paint a picture at all: it copies the pixel just above or below, a little darker. Tinted glasses versus a heat haze. And for the computer map, the renderer now stamps every line it draws as "seen", like a visited link turning purple, so the automap can tell seen lines from the ones only the computer map knows about.

## Key concepts

- **`fixedcolormap`**: a number on the player, 0 for "light as usual", 1 for light amplification (nearly full bright), 32 (`INVERSECOLORMAP`) for invulnerability. `P_PlayerThink` sets it each tic from the power timers, and flickers it off and on during a power's last 128 tics as a warning.
- **One colormap for everything**: when `fixedcolormap` is set, the renderer skips its light tables and draws walls, floors, ceilings and sprites through that one colormap (`R_SetupFrame`, and the `fixedcolormap` checks in r_segs.c, r_plane.c and r_things.c). The sky ignores it.
- **The fuzz effect**: a thing with `MF_SHADOW` (an invisible player, a spectre) is drawn by `R_DrawFuzzColumn`. Instead of the sprite's pixels, each pixel it covers becomes the pixel above or below it, through colormap 6 (a bit darker). Which neighbour comes from a fixed 50-entry pattern, `fuzzoffset`, that keeps running from frame to frame, so the shimmer moves.
- **`ML_MAPPED`**: a line flag the renderer sets when it draws any part of a line. The automap (with cheating off) draws only mapped lines.
- **The computer map** (`pw_allmap`): with it, the automap also draws unmapped lines, in grey, except lines flagged `ML_DONTDRAW`.

## The problem

A 1993 PC had no GPU and no shaders: no "apply a tint to the whole screen" pass, and no time for a second pass over 64,000 pixels anyway. But the renderer already pushes every pixel through a 256-byte lookup table (a colormap) for lighting. So a whole-screen effect costs nothing if it's just a different table: light amplification is "always the brightest table", invulnerability is a 33rd table in the COLORMAP lump that maps every colour to an inverted grey. The palette (the 256 actual RGB colours) can also be swapped for the whole screen (the red pain and gold pickup flashes, Lesson 40b), but there's only one palette at a time, and invulnerability's look needs every colour remapped, not tinted.

Transparency was out of reach too: real blending needs a second lookup per pixel and a table of every colour pair (64 KB, the kind of thing later ports added). The fuzz effect fakes it with what's already there: it reads the framebuffer pixel next to the one it's painting, darkens it with an existing colormap, and the 50-entry offset pattern makes it wobble. A smudge instead of a see-through body, at the cost of a plain column draw.

## The idea

Each tic, the player's power timers pick the colormap; each frame, the renderer uses it:

```mermaid
flowchart TD
  T["playerThink: power timers count down"] --> I{"invulnerability > 0?"}
  I -->|"yes"| IF{"> 128 tics left,<br/>or bit 3 of the count set?"}
  IF -->|yes| C32["fixedcolormap = 32<br/>(INVERSECOLORMAP)"]
  IF -->|no| C0a["fixedcolormap = 0 (flicker off)"]
  I -->|no| L{"light amp > 0?"}
  L -->|yes| LF{"> 128 tics left,<br/>or bit 3 set?"}
  LF -->|yes| C1["fixedcolormap = 1"]
  LF -->|no| C0b["fixedcolormap = 0"]
  L -->|no| C0c["fixedcolormap = 0"]
```

```mermaid
flowchart LR
  F["renderFrame(options.fixedcolormap)"] --> W["walls & masked mid-textures:<br/>fixed map, not walllights[scale]"]
  F --> P["floors & ceilings:<br/>fixed map, not zlight[distance]"]
  F --> S["sprites"]
  F --> K["sky: always colormap 0"]
  S --> SH{"MF_SHADOW?"}
  SH -->|yes| FZ["drawFuzzColumn<br/>(neighbour pixel through colormap 6)"]
  SH -->|no| FX{"fixedcolormap?"}
  FX -->|yes| FM["fixed map"]
  FX -->|no| FB{"FF_FULLBRIGHT?"}
  FB -->|yes| M0["colormap 0"]
  FB -->|no| LT["spritelights[scale]"]
```

The fuzz column, for one screen column of a shadow sprite (`+` reads the row below, `-` the row above, following `fuzzoffset`):

```
row   fuzzoffset   pixel written
 10      +320      colormap6[ fb[row 11] ]
 11      -320      colormap6[ fb[row 10] ]   <- row 10 was just written: the smear runs down
 12      +320      colormap6[ fb[row 13] ]
 13      -320      colormap6[ fb[row 12] ]
 ...   (50 entries, then round again; the position carries on into the next column and frame)
```

The automap's decision for each line, with the computer map:

```mermaid
flowchart TD
  L["a line"] --> C{"cheating (reveal)?"}
  C -->|yes| ALL["drawn, in its colour"]
  C -->|no| M{"ML_MAPPED?"}
  M -->|yes| D{"ML_DONTDRAW?"}
  D -->|yes| N1["not drawn"]
  D -->|no| ALL2["drawn, in its colour"]
  M -->|no| A{"computer map<br/>(pw_allmap)?"}
  A -->|no| N2["not drawn"]
  A -->|yes| D2{"ML_DONTDRAW?"}
  D2 -->|yes| N3["not drawn"]
  D2 -->|no| G["drawn in grey (GRAYS + 3)"]
```

## Plan

- [x] 1. `fixedcolormap` on the player: `INVERSECOLORMAP`, set at the end of `playerThink` from invulnerability and light amplification, with the last-128-tics flicker; in `playerStats`.
- [x] 2. The fixed colormap through the wall, plane and masked-seg drawers (`FrameOptions.fixedcolormap`); the sky stays on colormap 0.
- [x] 3. Sprites: `projectSprite`'s colormap choice (shadow, fixed, full bright, lit), and `drawFuzzColumn` with `fuzzoffset` for shadow sprites.
- [x] 4. `ML_MAPPED` set by `storeWallRange`, and the computer map on the automap (`wallColor`'s grey branch).
- [x] 5. The shell: `fixedcolormap` passed to the renderer, `pw_allmap` to the automap, an automap reveal toggle (R), a `givePower` debug hook; the e2e spec and screenshots.

## What we built

### `src/core/sim/player.ts`: which glasses the player wears (`player.test.ts`)

The player gains `fixedcolormap` (0 from `newPlayer`), and `INVERSECOLORMAP = 32` (r_main.h). At the very end of `playerThink`, after the countdowns, vanilla's "Handling colormaps" block:

```ts
if (invuln) player.fixedcolormap = invuln > 4 * 32 || invuln & 8 ? INVERSECOLORMAP : 0;
else if (infrared) player.fixedcolormap = infrared > 4 * 32 || infrared & 8 ? 1 : 0; // almost full bright
else player.fixedcolormap = 0;
```

Invulnerability is checked first, so it wins over the goggles. `playerStats` copies the field, for the debug hook and, later, an agent's observation.

### `src/core/render/Renderer.ts`, `planes.ts`, `masked.ts`: one colormap for everything (`Renderer.test.ts`, `masked.test.ts`)

`FrameOptions.fixedcolormap` is a colormap number. `renderFrame` turns it into the table once, as `R_SetupFrame` does:

```ts
const fixed = fixedcolormap && colormaps ? colormaps[fixedcolormap]! : null;
```

Then each place that picks a light does the same thing first: the wall loop (`if (fixed) dc.colormap = fixed`), `PlaneMapper.mapPlane` (`this.fixedcolormap`, vanilla's check in `R_MapPlane`) and `renderMaskedSegRange` (`frame.fixedcolormap`). The sky is untouched: it was already always colormap 0. The tests use stand-in colormaps where map *m* paints everything 100 + *m*, so a frame's set of colours is exactly the set of maps used: many when lit, only `{101}` with goggles, `{132}` with invulnerability, and `{100, 132}` with a sky.

### `src/core/render/sprites.ts`: a sprite's colormap (`sprites.vissprites.test.ts`)

`SpriteThing` gains `flags`, and `projectSprite` takes the fixed colormap, choosing in `R_ProjectSprite`'s order:

```ts
if (thing.flags & MF_SHADOW) vis.colormap = null;          // fuzz
else if (fixedcolormap) vis.colormap = fixedcolormap;      // power-ups
else if (!(thing.frame & FF_FULLBRIGHT)) vis.colormap = spritelights[index]!;
// else 0: full bright
```

`VisSprite.colormap` is `number | null` now (vanilla's NULL pointer for fuzz). `drawVisSprite` and `drawMaskedColumn` take a `colfunc`, vanilla's function pointer: `drawColumn` by default. `MF_SHADOW` is the renderer's first import from `sim`, from `mobjFlags.ts`, which imports nothing.

### `src/core/render/drawColumn.ts`: the fuzz (`drawColumn.test.ts`)

`fuzzoffset` (50 entries of ±320, ported verbatim from r_draw.c) and `drawFuzzColumn`, our `R_DrawFuzzColumn`:

```ts
if (!yl) yl = 1;
if (yh === viewheight - 1) yh = viewheight - 2;
...
pixels[dest] = colormap[pixels[dest + fuzzoffset[fuzz.pos]!]!]!;
if (++fuzz.pos === FUZZTABLE) fuzz.pos = 0;
```

It reads the framebuffer, never the sprite: the sprite's posts only say which rows to fuzz. `MaskedPass.drawSprite` picks it for a vissprite with a null colormap, with colormap 6 (`FUZZCOLORMAP`) as the darkener, and keeps the `FuzzState` (vanilla's `fuzzpos`) on the pass, so it carries on across sprites and frames.

### `src/core/render/walls.ts`: lines become seen (`walls.test.ts`)

`storeWallRange` sets `seg.linedef.flags |= ML_MAPPED`, as `R_StoreWallRange` does. Nothing had done this before, although the automap's comment said it had, so the "only what you've seen" automap had never had anything to show.

### `src/core/ui/automap.ts`: the computer map (`automap.test.ts`)

`wallColor(line, reveal, allmap)` and `drawAutomap(…, reveal, allmap)`. With cheating off, a line not yet mapped is drawn in `ALLMAPCOLOR` (`GRAYS + 3`) if the player has the computer map, and isn't `ML_DONTDRAW`:

```ts
if (!(line.flags & ML_MAPPED)) return allmap && !(line.flags & ML_DONTDRAW) ? ALLMAPCOLOR : null;
```

### `src/core/sim/items.ts`: `isPowerType` (`items.test.ts`)

A type guard for numbers from outside (the debug hook now, an agent later).

### The shell: `main.ts`, `debugHook.ts`, `index.html` (`e2e/powerups.spec.ts`)

The 3D view passes `fixedcolormap: game.player.fixedcolormap`. The automap passes `revealMap` (on by default, as before; **R** on the automap toggles it, or `?reveal=0`) and `pw_allmap`. The debug hook gains `setAutomapReveal(on)` and `givePower(power)`. The e2e spec runs the same game in Node, with the animated textures on as the shell has them, and compares every frame by hash.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: the sky ignores the fixed colormap.** `R_DrawPlanes` always draws the sky through `colormaps[0]`, so under invulnerability the world is a grey negative but the sky stays in colour (later ports added an inverted sky). MAP01's start shows no sky, but the test pins it down.
- **The flicker is a bit test.** "More than 128 tics left, or bit 3 of the count set": in the last 128 tics the view is on for 8 tics and off for 8. The count is taken *after* this tic's countdown.
- **Invulnerability beats the goggles.** With both, you see the negative. When invulnerability runs out first, the goggles take over on the next tic.
- **VANILLA QUIRK: `fuzzpos` is never reset.** It's a static in r_draw.c, so the fuzz depends on everything fuzzed since the program started: the same scene drawn twice can fuzz differently. It doesn't affect the sim, so demos stay in sync, but two renderers with different histories give different hashes for a frame with a shadow in it. Ours lives on the `MaskedPass`, per renderer.
- **VANILLA QUIRK: the fuzz reads pixels it has just written.** Rows go top to bottom, so a "−320" entry copies a pixel this column already darkened: the darkening piles up in streaks.
- **The fuzz clamps to the view, not to the sprite's clip.** Row 0 and the bottom row are never fuzzed, so the ±1-row reads stay in the view window. Within the view, a fuzzed pixel may copy a pixel of a wall in front of the sprite, just outside its clip.
- **The player's own body is fuzz too, but you never see it**: it's at distance 0 from the eye, so `projectSprite` drops it (`tz < MINZ`). Other players and spectres (Lesson 45) are what show it.
- **`ML_MAPPED` comes from drawing, not seeing.** Only lines the 3D view actually draws get marked, and only while it's drawing: vanilla doesn't render the 3D view while the full-screen automap is up, and neither does our shell. A line hidden behind a nearer wall stays unmapped.
- **`ML_DONTDRAW` beats the computer map** (and normal mapping), but not the IDDT cheat.
- **The e2e needed the animated textures on.** The shell's renderer shares `Game#pics`' translation tables, and an animation stepped on the very first tic, so the Node frame differed until the spec did the same.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/player.ts#playerThink` (colormaps) | `P_PlayerThink` (p_user.c) |
| `src/core/render/Renderer.ts#renderFrame` (`fixedcolormap`) | `R_SetupFrame` (r_main.c) |
| `src/core/render/drawColumn.ts#drawFuzzColumn` | `R_DrawFuzzColumn`, `fuzzoffset` (r_draw.c) |
| `src/core/render/sprites.ts#projectSprite` (colormap) | `R_ProjectSprite` (r_things.c) |
| `src/core/render/sprites.ts#drawVisSprite` (`colfunc`) | `R_DrawVisSprite` (r_things.c), `colfunc` / `fuzzcolfunc` (r_main.c) |
| `src/core/render/masked.ts#MaskedPass.fuzz` | `fuzzpos` (r_draw.c) |
| `src/core/render/planes.ts#PlaneMapper.mapPlane` (fixed) | `R_MapPlane` (r_plane.c) |
| `src/core/render/walls.ts#storeWallRange` (`ML_MAPPED`) | `R_StoreWallRange` (r_segs.c) |
| `src/core/ui/automap.ts#wallColor` (`allmap`) | `AM_drawWalls` (am_map.c) |
| `src/platform/browser/debugHook.ts#givePower` | the IDBEHOLD cheat (`ST_Responder`, st_stuff.c) |

## Try it

```sh
npm run test:e2e -- powerups   # the five frames below, each checked against core by hash
npm run dev                    # then, in the devtools console:
```

```js
__mcpDoom.setView('3d');
__mcpDoom.givePower(5);   // light amplification (pw_infrared)
__mcpDoom.givePower(0);   // invulnerability: wins over the goggles
__mcpDoom.setView('automap');
__mcpDoom.givePower(4);   // the computer map: press R on the automap to stop revealing everything
```

To see the flicker, give a power and then let the clock run: goggles last 4200 tics (2 minutes), so `__mcpDoom.stats().powers[5]` tells you how long until the last 128.

| Lit as usual | Light amplification | Invulnerability |
|---|---|---|
| ![MAP01's start, lit as usual: the corridor ahead is dark](img/40d-normal.png) | ![The same view through colormap 1: everything at full brightness](img/40d-light-amp.png) | ![The same view through colormap 32: everything an inverted grey](img/40d-invulnerability.png) |

| Automap, cheating off | With the computer map |
|---|---|
| ![The automap after one look from the start: only the lines drawn so far](img/40d-automap-seen.png) | ![The same with the computer map: the rest of MAP01 in grey](img/40d-computer-map.png) |

## Quiz (optional)

1. Light amplification makes every pixel fully bright. Why does that cost *nothing* per pixel in this renderer, when a modern "brighten the screen" post-process would be a whole extra pass?
   <details><summary>Answer</summary>Every wall, floor and sprite pixel already goes through a 256-entry colormap lookup for lighting (`colormap[source[...]]`). The goggles only change *which* table is used: one fixed table for the whole frame instead of one chosen per column or span. So the per-pixel work is identical, and the per-column light maths (band, scale step) is actually skipped. A second pass over 64,000 pixels would have been unaffordable on a 386.</details>

2. Under invulnerability, why is the sky still in colour? What would you change to invert it as well, and why might id not have bothered?
   <details><summary>Answer</summary>`R_DrawPlanes` draws the sky through `colormaps[0]` unconditionally: it never looks at `fixedcolormap`. Using the fixed colormap there (when one is set) would invert it. The sky is a separate, special-cased path that id treated as always full bright and never touched again; ports like Boom later added the inverted sky.</details>

3. A spectre (`MF_SHADOW`) stands still in a room that isn't changing. Why does its shimmer still move from frame to frame? And what does that mean for comparing two renderers' frame hashes?
   <details><summary>Answer</summary>`fuzzpos` is never reset: it carries on from pixel to pixel, column to column and frame to frame. So the same column of the same frame starts at a different place in the 50-entry `fuzzoffset` pattern each time, and copies different neighbours. Two renderers that have drawn different amounts of fuzz before will hash the same scene differently. That's harmless for the sim (demos only depend on the playsim), but a pixel-exact test has to give both sides the same fuzz history.</details>

4. What would go wrong if `drawFuzzColumn` didn't clamp `yl` to 1 and `yh` to `viewheight − 2`?
   <details><summary>Answer</summary>A fuzzed pixel copies the pixel one row above or below. On row 0, a "−320" read goes above the start of the screen (in C, before the framebuffer: random memory); on the last view row, "+320" reads the status bar (or past the buffer at full-screen size). The clamp keeps every read inside the view window.</details>

5. The renderer marks `ML_MAPPED` in `R_StoreWallRange`, not when a line is merely in front of the player. Name a line that stays unmapped although it's in your field of view, and say what the computer map changes about it.
   <details><summary>Answer</summary>Any line fully hidden behind a nearer solid wall: the solid-seg clipper (Lesson 20) never hands it to `R_StoreWallRange`, so it's never drawn and never mapped. (So is any line in a room you've only seen on the automap.) Without the computer map it doesn't appear on the automap; with it, it's drawn in grey, unless its `ML_DONTDRAW` flag says to hide it even then.</details>

## Further reading

- Doom Wiki: *Light amplification visor*, *Invulnerability*, *Partial invisibility* (the fuzz effect), *Computer area map*, *COLORMAP*.
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the lighting and colormap section, and the fuzz effect.
- linuxdoom-1.10: `p_user.c` (`P_PlayerThink`), `r_main.c` (`R_SetupFrame`), `r_draw.c` (`R_DrawFuzzColumn`), `r_things.c` (`R_ProjectSprite`, `R_DrawVisSprite`), `am_map.c` (`AM_drawWalls`).

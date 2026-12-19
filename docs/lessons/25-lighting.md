# Lesson 25: Lighting

**Goal:** Light walls by sector light level and distance, with "fake contrast".
**Branch:** lesson/25-lighting · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d>. MAP01's walls are no longer all full bright: walls fade into darkness the further away they are, the dim rooms (light 112–128) look dim next to the bright ones (255), and walls running east–west are a shade darker than walls running north–south. `npm run test:e2e` checks the shell's frame against core by hash and saves `docs/lessons/img/25-lighting-*.png`: a bright sector and a dark one.

## In plain English

Every room in a map has a brightness number from 0 (pitch black) to 255 (fully lit). So far we've ignored it and painted every wall at full brightness. Now each wall column is darkened according to two things: how bright its room is, and how far away it is (nearby walls are brighter, distant ones sink into the gloom, like walking down a corridor with a torch). We don't compute any colours to do it: the WAD already has 32 "dimmer" tables (COLORMAP, Lesson 12) that say "this colour, one step darker, is that colour". Lighting is just choosing which of the 32 tables to look each pixel up in. On top of that there's a cheap trick: walls facing one way are drawn a notch darker than walls facing the other, so corners stand out even in an evenly lit room.

## Key concepts

- **Sector light level:** a byte per sector, 0–255. Only its top 4 bits matter to walls: `lightlevel >> LIGHTSEGSHIFT` picks one of `LIGHTLEVELS` (16) bands.
- **Colormap:** a 256-entry table mapping a palette index to a darker one (Lesson 12). Map 0 is full bright, map 31 nearly black. Lighting a pixel is one more table lookup in `R_DrawColumn`.
- **`scalelight[16][48]`:** a precomputed table from (light band, how big the wall looks) to colormap number. Built once (`R_ExecuteSetViewSize`), read once per column.
- **Diminishing light:** the wall's scale (Lesson 21: bigger = nearer) is its distance cue. A far wall gets its band's base colormap; each step nearer is brighter. No divide, no distance: the scale is already there.
- **Fake contrast:** walls along the x axis (horizontal on the automap) get one band darker, walls along the y axis one band brighter. Diagonal walls are left alone.
- **`extralight`:** a bonus number of bands added to every wall while the player's gun flashes (muzzle flash). No weapons yet, so it's a frame option.

## The problem

Real lighting (light sources, normals, falloff) costs multiplies per pixel, and a 486 has none to spare: the column loop is already one shift, one mask, two lookups and an add. And in 256-colour mode you can't even "multiply a colour by 0.5": a pixel is an index into a palette, not an RGB value. Doom's answer is to precompute darkness once, as data: COLORMAP holds 32 remapped copies of the palette, and lighting becomes picking the right copy. A wall's light is decided once per column (not per pixel) from numbers the renderer already has: the sector's light byte and the column's scale.

## The idea

Per wall and per column: where the colormap comes from.

```mermaid
flowchart TD
  S["sector lightlevel (0–255)"] -->|">> 4"| B["band 0–15"]
  F["seg direction<br/>(v1.y = v2.y: −1, v1.x = v2.x: +1)"] --> B
  E["extralight (muzzle flash)"] --> B
  B -->|"clamp 0..15, once per wall"| WL["walllights = scalelight[band]"]
  SC["rw_scale this column"] -->|">> LIGHTSCALESHIFT (12),<br/>cap 47, once per column"| I["index 0–47"]
  WL --> CM["colormap number 0–31"]
  I --> CM
  CM --> D["R_DrawColumn: colormaps[n][texel]"]
```

How `scalelight` is built: each band starts at a base colormap (its darkest, for walls far away), and every 2 steps of scale take it one colormap brighter, down to map 0.

```mermaid
flowchart LR
  A["band i"] -->|"startmap = (15 − i) × 4"| SM["startmap 0..60"]
  SM -->|"− j / 2 (j = scale >> 12)"| L["level"]
  L -->|"clamp 0..31"| C["scalelight[i][j]"]
```

## Plan

- [x] 1. `initLightTables` (`R_ExecuteSetViewSize`'s light part): `scalelight[16][48]` of colormap numbers, checked at known entries
- [x] 2. `wallLights` / `wallColormap`: the band from the sector light, fake contrast, `extralight`, clamping; the index from the scale
- [x] 3. Wire it in: `renderSegLoop` hands each column its scale; `Renderer` takes the COLORMAP and sets `dc.colormap` per column (synthetic map, exact pixels)
- [x] 4. Real MAP01: the shell lights walls, hashes at a bright and a dark spot, e2e spec and screenshots

## What we built

### `src/core/render/lighting.ts`: which dimmer table each column uses (test: `lighting.test.ts`)
A precomputed grid of "room brightness × how near the wall is → which COLORMAP", and the two small lookups into it. Our light half of `R_ExecuteSetViewSize` (r_main.c) and the `walllights` lines of r_segs.c.

- **Constants**, named as in r_main.h: `LIGHTLEVELS` (16 bands), `LIGHTSEGSHIFT` (4: light byte → band), `MAXLIGHTSCALE` (48 scale steps), `LIGHTSCALESHIFT` (12: scale → step, so scale 1.0 is step 16).
- **`initLightTables(viewwidth)`** builds `scalelight[16][48]`. Each band has a *start map*, its colour far away, and steps back towards map 0 as walls get nearer:
  ```ts
  const startmap = Math.trunc(((LIGHTLEVELS - 1 - i) * 2 * NUMCOLORMAPS) / LIGHTLEVELS);   // (15 − band) × 4
  let level = startmap - Math.trunc(Math.trunc((j * SCREENWIDTH) / viewwidth) / DISTMAP); // −1 map per 2 steps
  ```
  Entries are colormap *numbers*; vanilla stores pointers into COLORMAP. Numbers keep the table independent of any WAD.
- **`wallLights(tables, sectorLight, seg, extralight)`**, once per wall: the band, plus the muzzle flash, plus fake contrast, clamped to 0..15. Returns that band's row.
  ```ts
  let lightnum = (sectorLight >> LIGHTSEGSHIFT) + extralight;
  if (seg.v1.y === seg.v2.y) lightnum--;      // along x: darker
  else if (seg.v1.x === seg.v2.x) lightnum++; // along y: brighter
  ```
- **`columnColormap(walllights, scale)`**, once per column: `walllights[min(scale >> 12, 47)]`.
- **`wallColormap(...)`**: both at once, for tests and debugging.

Tests (10): the table's shape and range; band 15 is map 0 at every distance; start maps (bands 14, 10, 8, 7, 0); one map brighter per two steps; a half-width view; band choice from the top 4 bits; fake contrast both ways; `extralight`; clamping at both ends; the combined lookup at known scales.

### `src/core/render/walls.ts` (tests: `walls.test.ts`)
- `WallColumnTexture` gains **`scale`**: `renderSegLoop` already stepped `rw_scale` for `iscale`, and now hands it to the draw callback too, which is what vanilla reads for `dc_colormap`.

### `src/core/render/Renderer.ts` (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
- **`new Renderer(tables, textures, colormaps)`**: the third argument is the WAD's COLORMAP; null draws full bright (Lesson 24's look). `renderer.lights` is built from the view's width.
- **`FrameOptions.extralight`**: bands added to every wall (vanilla's `extralight`, from `player->extralight`). Nothing sets it until the weapons in Lesson 42.
- Per seg, `wallLights(..., seg.frontsector.lightlevel, seg, extralight)`; per column, `dc.colormap = colormaps[columnColormap(walllights, tex.scale)]`. `drawColumn` itself didn't change: it was already doing `colormap[texel]` per pixel.
- Synthetic tests (4) use a stand-in COLORMAP, **`SHADES`**, where map *m* turns every pixel into 200 + *m*, so each pixel says which map drew it: fake contrast at a fixed distance, a far wall darker than a near one (and a near wall in a darker room coming out the same as a far wall in a brighter one), `extralight`, and full bright without a COLORMAP.
- Real-WAD tests (2): the lit MAP01 start claims the same columns as the full-bright one and is pinned by hash; a light-255 view keeps 72% of its full-bright brightness (PLAYPAL luma), a light-112 view only 23%.

### Shell and e2e (test: `e2e/lighting.spec.ts`)
- `main.ts` sets `renderer.colormaps` whenever it loads the colour lumps (null if the WAD has no usable COLORMAP).
- `lighting.spec.ts` stands at three MAP01 spots (the start, light 144; sector 38, light 255; sector 8, light 112), checks the spots' light levels, checks the shell's frame against core by hash, saves `25-lighting-*.png`, and checks lighting changes each frame.
- The older 3D specs (`walls`, `occlusion`, `perspective`, `portals`, `textured`) now render with the COLORMAP in Node too, so they still match the shell. `textured.spec` no longer re-saves Lesson 24's full-bright screenshots.

## Gotchas & vanilla quirks

- **The light byte sets how dark *far* walls get.** Nearer walls are up to 23 maps brighter than that: in a room of light 160 or more the nearest walls reach map 0, while below light 32 even the nearest step is still clamped at 31. That's why a dim room looks dimmest in the distance.
- **Only 16 of the 256 light values matter for walls.** `>> 4` drops the low bits: light 160 and 175 look identical. (Floors in Lesson 27 use the same bands.)
- **Fake contrast needs exactly axis-aligned lines.** The test is `v1.y === v2.y` / `v1.x === v2.x` on fixed-point coordinates, so a line that's one unit off gets no contrast, and a diagonal room looks flatter than a square one. A light-255 room's east–west walls are band 14 (start map 4), so they do darken slightly with distance.
- **The light comes from the seg's front sector**: the sector on your side of the wall. Uppers and lowers of a window are lit by the room you're in, not the room behind.
- **The scale steps, so the light can be a step off.** `rw_scale` is stepped across the wall with a truncated `scalestep`; at the centre of a slanted wall it can sit just under a step boundary (2.498 instead of 2.5 in our test), one step dimmer than an exact calculation. Vanilla does the same.
- **Near walls max out at step 47** (scale ≈ 2.94, about 54 units away). Closer than that, the light doesn't change.
- **No `fixedcolormap` yet.** Vanilla skips all of this when the player has light amplification or invulnerability (`fixedcolormap`, `scalelightfixed`); that arrives with power-ups. The no-texture debug colours stay unlit.
- **Floors and ceilings are still black.** Their light (`zlight`, by distance, not scale) comes with flats in Lesson 27.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/lighting.ts#initLightTables` | the light loop of `R_ExecuteSetViewSize` (r_main.c): `scalelight` |
| `src/core/render/lighting.ts#wallLights` | the `walllights` block of `R_StoreWallRange` (r_segs.c): `lightnum`, fake contrast |
| `src/core/render/lighting.ts#columnColormap` | `index = rw_scale >> LIGHTSCALESHIFT; dc_colormap = walllights[index]` in `R_RenderSegLoop` (r_segs.c) |
| `LIGHTLEVELS`, `LIGHTSEGSHIFT`, `MAXLIGHTSCALE`, `LIGHTSCALESHIFT` | the same names (r_main.h) |
| `FrameOptions#extralight` | `extralight` (r_main.c), set from `player->extralight` in `R_SetupFrame` |
| `Renderer#colormaps` | `colormaps` (r_data.c, `R_InitColormaps`) |
| `WallColumnTexture#scale` | `rw_scale` (r_segs.c) |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=3d and walk around MAP01
npm test -- src/core/render/lighting.test.ts src/core/render/Renderer
npx playwright test e2e/lighting.spec.ts   # checks shell = core, saves the screenshots
```

The MAP01 start (light 144). Compare with Lesson 24's full-bright `img/24-textured-start.png`: the lintel overhead is brighter than the corridor beyond it, the corridor fades to black, and the far door's room (light 255) still glows at the end. The wall ahead (north–south) is lighter than the wall on the right (east–west): fake contrast.

![MAP01 start, lit](img/25-lighting-start.png)

A light-255 room (sector 38). Near and far walls of this room stay bright; the right-hand wall's face and side are different shades (fake contrast). The rooms seen beyond are dimmer.

![A bright sector](img/25-lighting-bright.png)

A light-112 room (sector 8), looking south. Even the near walls are murky, and the far end of the corridor sinks to black.

![A dark sector](img/25-lighting-dark.png)

## Quiz (optional)

1. Why does Doom darken a pixel with a table lookup instead of multiplying its colour by a brightness?
   <details><summary>Answer</summary>In 256-colour mode a pixel is a palette index, not an RGB value: there's nothing to multiply. And even with RGB, a multiply per channel per pixel was far too slow on a 486. COLORMAP precomputes "the closest palette entry to this colour, this much darker" for 32 levels, so lighting costs one extra lookup per pixel, which `R_DrawColumn` does anyway.</details>
2. Why is the colormap chosen once per *column* of a wall, and not once per pixel or once per wall?
   <details><summary>Answer</summary>Down one column of a vertical wall the depth is constant (the same scale), so every pixel in the column has the same distance light: one choice serves them all. Across the wall the depth changes, so a slanted wall needs a different choice per column (once per wall would light a long corridor wall evenly). Floors, whose depth changes down the column but not along a row, choose per row instead (Lesson 27).</details>
3. A mapper sets a room's light to 255 and is surprised that some of its walls still look slightly dim in the distance. Why?
   <details><summary>Answer</summary>Fake contrast: walls running east–west (v1.y = v2.y) get one band less, band 14, whose start map is 4, not 0, so far away they're drawn through colormap 4. North–south walls go up to band 15 (clamped), which is map 0 at every distance.</details>
4. What would happen if `wallLights` didn't clamp the band to 0..15?
   <details><summary>Answer</summary>A light-255 room's north–south walls would be band 16 (15 + 1), and a muzzle flash would add more: an index past the end of `scalelight` (in C, a pointer into whatever memory follows; in JS, undefined, and a crash on the next lookup). A light-0 room's east–west walls would be band −1. The clamp makes "brighter than full bright" just full bright.</details>
5. You stand in a dark room (light 112) and look through a window at a bright room (light 255). Which light do the far room's walls get, and which light does the window's lower (the sill below it) get?
   <details><summary>Answer</summary>A wall is lit by its seg's front sector, the sector on the side you see it from. The far room's walls face into the far room, so they get 255 (plus distance). The sill is the lower of the window's seg on your side; its front sector is your room, so it gets 112.</details>

## Further reading
- linuxdoom-1.10: r_main.c (`R_InitLightTables`, `R_ExecuteSetViewSize`), r_segs.c (`R_StoreWallRange`, `R_RenderSegLoop`), r_main.h (`LIGHTLEVELS`, `LIGHTSEGSHIFT`, `MAXLIGHTSCALE`, `LIGHTSCALESHIFT`).
- Doom Wiki: [Light](https://doomwiki.org/wiki/Light), [COLORMAP](https://doomwiki.org/wiki/COLORMAP), [Fake contrast](https://doomwiki.org/wiki/Fake_contrast).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the lighting section of the renderer chapter.

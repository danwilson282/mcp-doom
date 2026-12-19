# Lesson 28: The sky

**Goal:** Render sky ceilings as a view-angle-mapped sky texture.
**Branch:** lesson/28-the-sky · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=3d> and walk out into MAP01's courtyards. Where the ceiling was black, there's now a cloudy sky. Turn and it scrolls sideways; walk, or even drop into a pit, and it stays put, as if it were infinitely far away. `npm run test:e2e` checks the shell against core by hash and saves `docs/lessons/img/28-sky-*.png`: a courtyard at two facings, and a step forward and down that leaves the sky exactly where it was.

## In plain English

Outdoor areas in a map don't really have a sky. Their ceiling is painted with a special "this is sky" tile called `F_SKY1`, which works as a flag. When the engine sees it, it doesn't draw a ceiling at all; it paints part of a long panorama picture instead, like the painted backdrop behind a theatre stage. The backdrop counts as infinitely far away, so walking (even falling into a pit) never moves it. The only thing that decides which part of the picture you see is which way you're facing. That makes it cheap: no distance, no lighting, just "this screen column looks north-north-east, so show that slice of the picture". Without it, every outdoor area would have a black hole for a ceiling.

## Key concepts

- **`F_SKY1`, the magic flat:** a sector whose ceiling flat is named `F_SKY1` has the sky for a ceiling. The flat's own pixels are never drawn; the name is a flag.
- **The sky is drawn as columns:** unlike floors (rows), each screen column shows one column of the sky texture, chosen by the angle that column looks along: `(viewangle + xtoviewangle[x]) >> 22`.
- **Four times round:** `>> 22` turns a full circle into 1024 columns, and the sky textures are 256 wide, so the picture repeats 4 times as you turn 360° (each copy covers 90°, about the width of the view).
- **Fixed height and scale:** the sky's texture row at the horizon is always 100 (`skytexturemid`), one texel per screen row. Looking from a high ledge or a pit shows the same sky.
- **Always full bright:** the sky uses colormap 0, whatever the sector's light or how far away it "is".
- **Which sky:** the texture is picked by map: `SKY1`/`SKY2`/`SKY3` for MAP01–11/12–20/21–32, or `SKY1`..`SKY4` by episode for ExMy maps.
- **The sky hack (Lesson 22):** between two sky ceilings, the upper wall isn't drawn, so the sky runs on over the edge.

## The problem

A real sky would be a huge dome or box around the level: extra geometry for a 386 to transform, clip and texture every frame. But the sky is meant to be infinitely far away, and things infinitely far away don't move when you walk; only turning changes them. So the sky only depends on one number per screen column, the direction that column looks. The engine already has that number (`xtoviewangle`, Lesson 18). Drawing the sky costs one shift and one column lookup per screen column, and then the same `R_DrawColumn` loop the walls use, with no distance maths and no light lookup.

## The idea

Where the sky fits in a frame: it's a visplane like any other, but `R_DrawPlanes` takes a different branch for it.

```mermaid
flowchart LR
  SEC["sector ceiling = F_SKY1"] --> FP["R_FindPlane:<br/>every sky is one plane<br/>(height, light zeroed)"]
  FP --> MARK["walls mark its rows<br/>(top[x], bottom[x])"]
  MARK --> DP{"R_DrawPlanes:<br/>picnum = sky?"}
  DP -- no --> SPAN["spans (Lesson 27)"]
  DP -- yes --> COL["per column x:<br/>angle = (viewangle + xtoviewangle[x]) >> 22<br/>R_GetColumn(skytexture, angle)<br/>R_DrawColumn, texturemid 100, colormap 0"]
```

Why the sky wraps four times: angle bits to texture columns.

```
 BAM angle (32 bits)       >> 22 → 0..1023 sky columns per full turn
 ┌──────────┬──────────────────────────────┐
 │ top 10   │ 22 bits dropped              │
 └──────────┴──────────────────────────────┘
 sky texture: 256 wide, so R_GetColumn's "& 255" repeats it:

  east  0°          north 90°         west 180°          south 270°
  |  0 ........ 255 |  0 ........ 255 |  0 ........ 255 |  0 ........ 255 |
```

## Plan

- [x] 1. `sky.ts`: the sky constants (`R_InitSkyMap`), the texture column for a view angle, and the sky texture for a map
- [x] 2. `drawSky`: a sky plane drawn as columns, full bright, by angle only
- [x] 3. `drawPlanes` and the `Renderer` take the sky branch; synthetic tests: turns with yaw, not with position
- [x] 4. Real map: a MAP01 courtyard with the sky, pinned by hash; every map's sky pixels all drawn
- [x] 5. Shell and e2e: pick the sky per map, screenshots at two yaws

## What we built

### `src/core/render/sky.ts`: the sky's rules (test: `sky.test.ts`)
The rulebook: which tile name means "sky", which slice of the picture a direction shows, and which picture each map uses. Our r_sky.c, plus the sky choice from g_game.c.

- **`SKYFLATNAME`** (`'F_SKY1'`) moved here from `planes.ts`, as vanilla keeps it in r_sky.h.
- **`ANGLETOSKYSHIFT = 22`** and **`SKYTEXTUREMID = 100 * FRACUNIT`** (`R_InitSkyMap`): 10 angle bits pick the sky column; sky row 100 sits at eye level.
- **`skyColumn(viewangle, xangle)`**: the angle line of the sky branch of `R_DrawPlanes`:
  ```ts
  return ((viewangle + xangle) >>> 0) >>> ANGLETOSKYSHIFT;
  ```
  0..1023 per full turn; the texture's `& widthmask` (in `getTextureColumn`) folds that into 0..255, so the picture repeats 4 times.
- **`skyTextureName(map)`** / **`skyTextureNum(textures, map)`**: `G_DoLoadLevel`'s choice. `MAPxx`: SKY1 to MAP11, SKY2 to MAP20, SKY3 after; `ExMy`: SKY*x*. We read the map name instead of vanilla's `gamemode`/`gameepisode`/`gamemap` globals, and a missing texture is −1 (no sky) where vanilla quits.

Tests (9): the constants; a full turn is 1024 columns, wrapping past 360°; a quarter turn shifts exactly 256; the sky per map for both naming schemes and odd names; texture lookup, missing → −1.

### `src/core/render/planes.ts`: `drawSky` and the sky branch (test: `planes.test.ts`)
The painter. For each column of the sky plane: which way does this column look, take that column of the sky texture, draw it down the plane's rows.

```ts
dc.source = sky.textures.getTextureColumn(sky.texture, skyColumn(view.viewangle, tables.xtoviewangle[x]!));
drawColumn(fb, dc);
```
- **`Sky`** (`{ textures, texture }`) stands for vanilla's `skytexture` global.
- **`drawSky(fb, plane, sky, tables, view, colormap)`** reuses Lesson 24's `drawColumn` (`R_DrawColumn`) with `texturemid = SKYTEXTUREMID` and `iscale` = vanilla's `pspriteiscale` (1.0 at full width: one texel per screen row). It reads `viewangle` and nothing else from the view.
- **`drawPlanes`** gains vanilla's two branches: a sky plane goes to `drawSky` with `colormaps[0]` (full bright); other planes to spans as before. `flats` may now be null (only the sky drawn), and `sky` is optional (sky left black).

Tests (+5): each column's sky column by angle, with the 257-column view showing sky column 128 at both edges; rows (row 100 at the horizon, wrap at 128); only the plane's pixels are touched, gaps included; the same picture from anywhere at any eye height, a different one after turning; the colormap it's given.

### `src/core/render/Renderer.ts` (tests: `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
- **`renderer.skytexture`** (default −1, no sky): set when a level loads. With textures and a sky, `renderFrame` hands `{ textures, texture }` to `drawPlanes`. The default keeps every earlier pinned hash unchanged.
- Synthetic (4): the two rooms with `F_SKY1` ceilings and a sky whose colour is its column. No sky set → black; above the walls, each column shows the sky column its angle looks at; stepping sideways or back leaves every shared sky pixel identical, a turn of 4 sky columns shifts it by 4; stand-in colormaps show it's always map 0.
- Real WAD (3): MAP01 uses SKY1; in a courtyard at (840, −840) facing north-east, every sky pixel is exactly `colormaps[0][SKY1[column by angle][(100 + y − 84) & 127]]`, every other pixel is unchanged from Lesson 27, and the frame is pinned by hash; stepping forward leaves the sky, turning changes it; on all 32 maps at 8 facings every pixel of the sky plane is drawn.

### Shell and e2e (test: `e2e/sky.spec.ts`)
- `main.ts#loadMap` sets `renderer.skytexture = skyTextureNum(textures, mapName)`: our `G_DoLoadLevel` moment.
- The spec checks the shell against core by hash in the courtyard, turned 45° left, and 34 units on (down into a 144-unit pit), saving `28-sky-*.png`; in core, every pixel that's sky both before and after the step is identical.
- The older 3D specs give their Node-side renderer MAP01's sky too, so they still compare like with like (`lighting.spec`'s bright spot has sky in view). No earlier screenshot changed: none of their views faces the sky.

## Gotchas & vanilla quirks

- **The sky ignores everything but your facing.** No distance, no light, no eye height. Stand in a pit or on a tower and the horizon in the picture stays at the same screen row. That's what sells "infinitely far away", and also why vanilla skies look odd when you look over a low wall from high up: the backdrop doesn't tilt or shift.
- **Four copies round the circle.** `>> 22` makes 1024 columns per turn; a 256-wide sky repeats 4 times. The view is a hair over 90° (the clip angle is 45.04°), so it spans 257 sky columns: the same column shows at both screen edges. Wider skies (1024 columns) are a source-port extension.
- **Row 100 at the horizon, 128 rows tall, `& 127`.** Sky textures are 128 tall, and the screen's top row reads sky row 16. Below the horizon the sky wraps back to its top row at screen row 112, but walls almost always cover that. With a 200-tall full-screen view the wrap could show.
- **Always colormap 0 (VANILLA QUIRK).** The sky skips the light tables. Vanilla's comment notes the side effect: the invulnerability power-up's inverse colormap doesn't apply to the sky either.
- **Every sky is one plane (Lesson 26).** `R_FindPlane` zeroes the sky's height and light, so all sky ceilings on screen share one visplane.
- **The sky hack (Lesson 22).** Between two sky ceilings no upper wall is drawn, so the sky runs on over the edge: a building's roofline seen against the sky looks like it has no ceiling at all.
- **The sky choice.** linuxdoom-1.10 picks the sky in `G_DoLoadLevel`, on every level load (and also in `G_InitNew`). The Doom Wiki documents that the released Doom II executables only got it right on a new or loaded game, so playing straight through kept SKY1 after MAP11 (see its *Sky never changes in Doom II* entry). We follow linuxdoom: every map gets its own sky.
- **A missing sky texture draws no sky.** Vanilla quits (`R_TextureNumForName: SKY3 not found`); we leave it black.
- **Found along the way: a black pixel that isn't the sky.** Checking every map with real wall textures turned up one black pixel on MAP02: a 16-row `STEP5` lower on a 16-unit step reads row 16 at its bottom pixel, one past the texture. That's Lesson 24's stand-in for vanilla's tutti-frutti (vanilla shows a garbage pixel). So the every-map test checks the sky's own pixels, not the whole view.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/sky.ts#SKYFLATNAME`, `ANGLETOSKYSHIFT` | r_sky.h |
| `src/core/render/sky.ts#SKYTEXTUREMID` | `skytexturemid` (`R_InitSkyMap`, r_sky.c) |
| `src/core/render/sky.ts#skyColumn` | the `angle = (viewangle + xtoviewangle[x]) >> ANGLETOSKYSHIFT` line of `R_DrawPlanes` (r_plane.c) |
| `src/core/render/sky.ts#skyTextureName`, `skyTextureNum` | the sky choice in `G_DoLoadLevel` (g_game.c) |
| `src/core/render/planes.ts#drawSky` | the sky branch of `R_DrawPlanes` (r_plane.c) |
| `src/core/render/planes.ts#drawPlanes` | `R_DrawPlanes` (r_plane.c), now complete |
| `Renderer#skytexture` | `skytexture` (r_sky.c) |
| `src/core/render/walls.ts` sky hack (Lesson 22) | the `F_SKY1` test in `R_StoreWallRange` (r_segs.c) |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=3d, pick MAP01 and walk out to a courtyard; turn and walk
npm test -- src/core/render/sky src/core/render/planes.test.ts src/core/render/Renderer
npx playwright test e2e/sky.spec.ts   # checks shell = core, saves the screenshots
```

A MAP01 courtyard at (840, −840), facing north-east. Lesson 27 left the sky black here; now SKY1's clouds fill it, full bright above walls that fade with distance.

![A MAP01 courtyard with the sky](img/28-sky-courtyard.png)

The same spot turned 45° left. The clouds slid right by 128 sky columns, exactly as far as the walls did.

![Turned 45 degrees: the sky slides with the view](img/28-sky-turned.png)

34 units forward and 144 units down, into the pit. The walls now tower over you, but look at the dark cloud at the top centre: it's in exactly the same place as in the first shot. Position and height don't move the sky.

![Stepped forward and down: the sky stays put](img/28-sky-stepped.png)

## Quiz (optional)

1. Why can the sky be drawn without knowing how far away it is, when every wall and floor needs a distance?
   <details><summary>Answer</summary>The sky stands for something infinitely far away, and things infinitely far away don't shift when you move (parallax shrinks to zero with distance); only your facing changes what you see. So each screen column's sky depends only on its view angle, `viewangle + xtoviewangle[x]`, which the renderer already has. No distance means no scale to work out and no light-by-distance lookup: one shift and a column fetch per screen column.</details>
2. Sky textures are 256 columns wide, and `>> 22` gives 1024 columns per turn. What do you see as you turn a full circle, and why might id have chosen this rather than a 1024-wide texture?
   <details><summary>Answer</summary>The picture repeats 4 times, once per 90°. The view is about 90° wide, so one copy fills the screen at a natural scale (roughly one texel per screen column). A 1024-wide sky would be 4 times the memory (128 KB instead of 32 KB at 128 rows), a real cost with 4 MB of RAM, for a seamless panorama that players rarely notice is missing.</details>
3. You stand at the bottom of a 144-unit pit open to the sky, then on a tall tower. Does the sky's horizon line move on screen? What would a real dome sky do?
   <details><summary>Answer</summary>It doesn't move: `texturemid` is always 100 and the scale is always 1, so sky row 100 is always at screen row `centery`, whatever `viewz` is. A real distant dome would barely move either (that's the point of "infinitely far"), but nearby features painted in the sky picture (mountains, buildings) would look wrong from high up, because they never drop below you. This is the classic "sky doesn't respond to height" look.</details>
4. The sky always uses colormap 0. What would go wrong if it went through `zlight` like the floors?
   <details><summary>Answer</summary>`zlight` picks by distance; the sky plane's height is zeroed (every sky shares one plane), so `planeheight = |0 − viewz|` would give nonsense distances that change as you climb or descend, and the sky would brighten or darken with your eye height. It would also take the sector's light level, so the same sky would look different over a dark courtyard and a bright one. Full bright keeps the backdrop constant, like daylight.</details>
5. Two outdoor sectors meet, both with `F_SKY1` ceilings at different heights. Without the sky hack (Lesson 22), what would you see at the boundary?
   <details><summary>Answer</summary>The lower ceiling's side would get an upper wall drawn between the two heights, a strip of texture hanging in mid-air across the sky, because the renderer would treat it like any ceiling step. The hack sets `worldtop = worldhigh` when both ceilings are sky, so no upper is drawn and the sky plane carries on unbroken over the line.</details>

## Further reading
- linuxdoom-1.10: r_sky.c, r_plane.c (`R_DrawPlanes`), g_game.c (`G_DoLoadLevel`'s sky choice), r_segs.c (the sky hack).
- Doom Wiki: [Sky](https://doomwiki.org/wiki/Sky).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the renderer chapter.

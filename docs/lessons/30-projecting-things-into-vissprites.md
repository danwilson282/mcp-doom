# Lesson 30: Projecting things into vissprites

**Goal:** Place map things in the 3D view as correctly scaled sprites sorted by distance.
**Branch:** lesson/30-projecting-things-into-vissprites · **Date:** 2026-12-20

## Observable outcome

`npm run dev`, press **V** until the view says `3d` (or open <http://localhost:5173/?view=3d>). Barrels, lamps, items and monsters now stand in MAP01 at the right size and place, lit by their room (lamps and torches full bright). Try `?view=3d` and walk forward (W) into the big room east of the start. They still draw *through* walls: hiding them behind nearer walls is Lesson 31. `npm run test:e2e` checks the shell against core by framebuffer hash and saves `docs/lessons/img/30-*.png` at fixed views.

## In plain English

Lesson 29 filed away every picture of every monster and item. Now we put them on the stage. For each thing in the map, the renderer asks three questions: is it in front of me, how far away is it, and where across the screen is it? Far things are drawn small and near things big, exactly like walls, and a thing off to the left lands on the left of the screen. Then the pictures are painted back to front, like a painter doing the distant hills before the people in the foreground, so a near imp covers a far barrel and not the other way round. The see-through parts of each picture (round the imp's arms, between its legs) are simply never painted, so the room shows through. The renderer only looks for things in the rooms it has already found visible, so the rest of the map costs nothing. Without this lesson the levels are empty rooms.

## Key concepts

- **View space (`tx`, `tz`):** the thing's position re-measured from the eye: `tz` is how far ahead it is, `tx` how far to the side. One rotation by the view angle, using the `viewsin`/`viewcos` worked out once per frame.
- **`MINZ` rejection:** anything less than 4 units in front of the eye (or behind it) is skipped. It's also why you never see your own body: you stand exactly at the eye, so `tz` is 0.
- **Scale = projection / `tz`:** the same perspective rule as walls (Lesson 21). Twice as far is half as big.
- **Patch offsets place the picture:** a sprite's `leftoffset` and `topoffset` say where its "feet" are, so the picture stands on the floor centred on the thing's position.
- **`vissprite_t`:** a small record of a thing that will be drawn this frame: its screen columns, scale, which picture, and which colormap. Made during the BSP walk, drawn later.
- **Sorting far → near:** vissprites are drawn in order of scale, smallest (farthest) first: the painter's algorithm.
- **Masked columns:** a sprite column is drawn post by post (the runs from Lesson 23), so the gaps between posts leave the background showing.
- **Things per sector:** the renderer finds things through the sectors the BSP walk reaches (`R_AddSprites`), so a thing in a part of the map you can't see costs nothing.

## The problem

The renderer already draws walls, floors and the sky without ever drawing a pixel twice. Things break that: they stand in the middle of rooms, overlap each other, and have holes. A 1993 PC couldn't afford a depth buffer (a 320×168 array of distances to test on every pixel, on a 486 without floating point). So the engine does two cheap things instead: it only looks at things in sectors the BSP walk actually reached, and it sorts the handful of visible ones by distance and paints them back to front, overdrawing where they overlap. A typical view has a few dozen sprites, so a simple sort is fine; vanilla caps it at 128 and quietly drops the rest.

## The idea

When sprites are made and drawn in a frame (`R_RenderPlayerView`):

```mermaid
sequenceDiagram
  participant F as renderFrame
  participant B as BSP walk
  participant S as addSprites / projectSprite
  participant V as vissprites
  F->>V: clear (R_ClearSprites)
  F->>B: walk front to back
  loop each subsector reached
    B->>S: its sector (once per sector per frame)
    S->>S: each thing: view space, reject, scale, columns
    S->>V: new vissprite
    B->>B: walls (segs) as before
  end
  F->>F: floors, ceilings, sky (R_DrawPlanes)
  F->>V: sort by scale, far first (R_SortVisSprites)
  loop each vissprite, far to near
    V->>F: drawVisSprite: masked columns over what's there
  end
```

From a thing's map position to screen columns (`R_ProjectSprite`):

```mermaid
flowchart TD
  T["thing x, y (map)"] --> R["tr = thing − view<br/>rotate by view angle"]
  R --> Z{"tz below MINZ (4 units)?"}
  Z -- yes --> X1["skip: behind the eye"]
  Z -- no --> S["xscale = projection / tz"]
  S --> SIDE{"tx more than 4·tz to either side?"}
  SIDE -- yes --> X2["skip: far off to the side"]
  SIDE -- no --> P["pick frame and rotation (Lesson 29)"]
  P --> C["x1 = centerx + (tx − leftoffset)·xscale<br/>x2 = centerx + (tx − leftoffset + width)·xscale − 1"]
  C --> ON{"on screen?"}
  ON -- no --> X3["skip"]
  ON -- yes --> VS["vissprite: x1..x2, scale, texturemid,<br/>startfrac / xiscale (flipped?), colormap"]
```

Seen from above, `tx` and `tz` are the thing's position in the eye's own axes:

```
                 tz (ahead)
                  ▲
       thing ●    │          tz = distance ahead
              ╲   │          tx = distance to the side (− left, + right)
           tx ◀───┤
                  │          scale = projection / tz
                  │          screen x = centerx + tx · scale
                 eye ──────▶ tx (right)
```

## Plan

- [x] 1. Sprite lump sizes and offsets (`R_InitSpriteLumps`)
- [x] 2. `projectSprite`: view space, rejection, scale, screen columns, flip, light
- [x] 3. `VisSprites`, `addSprites` (once per sector) and `sortVisSprites` (far → near)
- [x] 4. `drawMaskedColumn` and `drawVisSprite` over a background
- [x] 5. Temporary spawn: map things get their spawn sprite, in per-sector lists
- [x] 6. Into the renderer, the shell and e2e screenshots

## What we built

### `src/core/render/sprites.ts`: placing and painting things (tests: `sprites.vissprites.test.ts`, `sprites.test.ts`, `Renderer.test.ts`, `Renderer.freedoom.test.ts`)
The rest of our r_things.c: from "a thing at (x, y)" to pixels on screen.

- **`Sprites.spritewidth` / `spriteoffset` / `spritetopoffset`**: `R_InitSpriteLumps`. Each sprite lump's width and hot spot, read from its 8-byte header once at startup and stored in fixed point, so placing a sprite never decodes its picture. Nested markers (empty lumps) are 0.
- **`SpriteThing`**: the six fields of `mobj_t` that `R_ProjectSprite` reads (`x`, `y`, `z`, `angle`, `sprite`, `frame`). Lesson 35's mobjs will satisfy it as they are.
- **`projectSprite`**: `R_ProjectSprite`. Turns the thing into the eye's axes, rejects it, scales it and finds its columns:
  ```ts
  const tz = (gxt - gyt) | 0;                     // distance ahead
  if (tz < MINZ) return null;                     // behind the eye, or the eye itself
  const xscale = FixedDiv(tables.projection, tz); // perspective, as for walls
  if (Math.abs(tx) > tz << 2) return null;        // > 76° off to the side (and the overflow quirk)
  tx = (tx - sprites.spriteoffset[lump]!) | 0;    // hot spot on the thing's position
  const x1 = (tables.centerxfrac + FixedMul(tx, xscale)) >> FRACBITS;
  ```
  A flipped picture starts at its last column (`startfrac = width − 1`) and steps backwards (`xiscale < 0`); columns clipped off the left are skipped in the picture too. The colormap is 0 for an `FF_FULLBRIGHT` frame, otherwise `spritelights[min(xscale >> 12, 47)]`: the same scale-to-light rule as walls.
- **`VisSprite`**: `vissprite_t`: screen columns, scale, `xiscale`/`startfrac`, `texturemid`, lump, colormap number. `gx`/`gy`/`gz`/`gzt` are kept for Lesson 31's wall clipping.
- **`VisSprites`**: the frame's list. `clear` is `R_ClearSprites`; `firstVisit` plays the part of `sector->validcount` (a `Set` per frame); `add` keeps the first `MAXVISSPRITES` (128) and drops the rest, as vanilla's `overflowsprite` does.
- **`addSprites`**: `R_AddSprites`. Once per sector per frame, picks the light row (`lightlevel >> 4` + `extralight`, clamped; no fake contrast: that's for walls) and projects each thing.
- **`sortVisSprites`**: `R_SortVisSprites`. Ascending scale (farthest first), ties in the order added. JavaScript's sort is stable, which matches vanilla's "take the first smallest" selection sort.
- **`drawMaskedColumn`**: `R_DrawMaskedColumn`. Each post is drawn with Lesson 24's `drawColumn`, re-based so row 0 is the post's first pixel; the gaps are never touched:
  ```ts
  dc.yl = (topscreen + FRACUNIT - 1) >> FRACBITS;
  dc.yh = (bottomscreen - 1) >> FRACBITS;
  dc.texturemid = (basetexturemid - (post.topdelta << FRACBITS)) | 0;
  ```
  The clip rows passed in are the view's edges (vanilla's `negonearray` and `screenheightarray`); Lesson 31 swaps in per-column limits from nearer walls.
- **`drawVisSprite`**: `R_DrawVisSprite`. Works out the picture's top row (`centery − texturemid × scale`) and walks the columns by `xiscale`.
- **`ThingLists`**: each sector's things, standing in for `sector->thinglist`.

Tests: 21 in `sprites.vissprites.test.ts` (projection at known distances and offsets, every rejection, the 8192 overflow, left-edge clipping, rotation and the flip offset, lighting and full bright; once-per-sector, extralight, the 128 cap; sort order and ties; masked drawing over a background, at scale 2, flipped, through a colormap, clipped to the view) and 1 in `sprites.test.ts` (the lump tables).

### `src/core/render/Renderer.ts`: things in the frame
`renderFrame(level, view, fb, options, things)` takes each sector's things. `R_Subsector`'s call to `R_AddSprites` happens as the walk enters each subsector; after `drawPlanes` the list is sorted and drawn (`R_DrawMasked`, without Lesson 31's clipping). `renderer.sprites` is set when a WAD loads; null sprites or null things draws none, so every earlier view and hash is unchanged. `FrameStats` gains `vissprites`.

Tests (+4 synthetic): a thing 96 units ahead lands at columns 156–162, rows 113–152 (scale 1.667); a sector's things appear only once the walk reaches it (`maxSubsectors: 1`); near over far whichever order they're listed in; nothing changes without sprites or things. (+2 freedoom2): 17 vissprites at the MAP01 start, each changing pixels in its columns; every map's start at 8 facings projects and draws without an error, and the busiest view (MAP30, turned 45°) projects 130, so the cap drops 2.

### `src/core/sim/mapThingSprites.ts`: the temporary spawner (tests: `mapThingSprites.test.ts`, `mapThingSprites.freedoom.test.ts`)
A stand-in until Lessons 35–36. The map's THINGS lump says only "type 2035 at (x, y)"; `mobjinfo` is what says that's a barrel drawn as `BAR1A0`.

- **`SPAWN_SPRITES`**: `doomednum` → spawn sprite, frame (with `FF_FULLBRIGHT`) and, for things that hang from the ceiling, their height. 115 rows, **generated from info.c** (each `mobjinfo` entry's spawn state), not typed from memory. Player starts, deathmatch starts and the `MF_NOSECTOR` types (teleport destinations, the boss brain's targets) are left out: they're never drawn.
- **`spawnStaticThings(level)`**: the slice of `P_SpawnMapThing`/`P_SpawnMobj`/`P_SetThingPosition` the renderer needs. Finds each thing's sector (`pointInSubsector`), puts it on the floor (or `ceiling − height`), rounds its angle down to 45° and pushes it on the *front* of its sector's list. An unknown type throws vanilla's error. No skill or multiplayer filtering yet: MAP01 spawns 184 of its 200 things at every skill.

Tests: 10 synthetic (the table: barrel, full-bright lamp, a corpse's death frame, a hanging body's height, the left-out types; spawning: sector and floor, hanging, starts skipped, the 45° rounding, newest-first lists, unknown type) and 2 on freedoom2 (every spawn picture exists; every map spawns; MAP01's counts).

### Shell and e2e (test: `e2e/things.spec.ts`)
- `main.ts`: `loadSprites` hands the sprites to the renderer; `loadMap` spawns the things (an unknown type is a note in the status line and an empty map); the 3D view passes them to `renderFrame`. `frameStats().vissprites` comes through the debug hook.
- `things.spec.ts` stands at three MAP01 spots, checks the shell's hash and vissprite count against core, and saves the screenshots below.
- The older 3D specs (walls, occlusion, perspective, portals, textured, lighting, visplanes, flats, sky) render with things, as the shell now does. `flats`, `sky` and `visplanes` specs no longer re-save Lessons 26–28's screenshots.

## Gotchas & vanilla quirks

- **The trig tables are never exactly 1 or 0.** `finecosine[0]` is 65535 and `finesine[0]` is 25: the tables sample each angle half a step off. So a thing "128 units straight ahead" has `tz` = 128 − 1/512 and scale 81921, not 81920, and sits 0.05 units off centre. The tests pin the real values.
- **`MINZ` hides your own body.** The player's thing stands exactly at the eye, so its `tz` is 0 and it's rejected. No special case for "don't draw yourself".
- **VANILLA QUIRK: nothing past 8192 units ahead.** The side test compares with `tz << 2`, which overflows a 32-bit int once `tz` passes 2²⁹ (8192 units), goes negative, and rejects everything. Real maps are rarely that big in one line of sight.
- **VANILLA QUIRK: flipped offsets aren't mirrored.** A mirrored picture is placed with the *unflipped* left offset, so a monster's left and right views stand a few pixels apart (Lesson 29 predicted it; the test pins columns 155–179, not 140–164).
- **VANILLA QUIRK: angles snap to 45°.** `P_SpawnMapThing` does `ANG45 × (angle / 45)` in integers, so a thing saved at 100° faces 90°.
- **VANILLA QUIRK: 128 vissprites, then silence.** Extra things are given a spare `overflowsprite` that's never drawn. Freedoom's MAP30 start (every skill's things, for now) projects 130.
- **Things are found through sectors.** Only sectors the BSP walk reaches are asked for their things, and a sector split into many subsectors is asked once (`validcount`). Cut the walk short (- and =) and things vanish with their rooms.
- **Still drawn through walls.** Being in a reached sector isn't the same as being visible: the soldiers in the `start` screenshot are in a room the walk reached through a window, but a nearer wall covers them. Lesson 31 records each wall's columns and depth (`drawsegs`) and clips sprites against them.
- **No pad-byte reads, measured.** Vanilla's drawer reads post pixels straight out of the lump, so a rounding error past a post's end would read its pad byte; ours would draw 0. Checking 854,000 posts drawn from 64 views round every MAP01 thing found none: `iscale` rounds down and the first row is taken at a pixel's top edge, so the rows always land inside the post.
- **Not built: spectres' fuzz, colour translation, `fixedcolormap`.** A thing with `MF_SHADOW` (the spectre, or a player with partial invisibility) is drawn by vanilla through `R_DrawFuzzColumn`; ours draws it normally. Green/brown/red player colours (`MF_TRANSLATION`) are for multiplayer. `fixedcolormap` (the invulnerability and light-amp power-ups) arrives with power-ups. No lesson in the curriculum covers the fuzz drawer yet.
- **A temporary spawner.** `spawnStaticThings` places every thing at every skill, standing still in its first frame. Lesson 35 brings real mobjs (skill filtering, blockmap links), Lesson 36 the full state tables that animate them.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/sprites.ts#projectSprite` | `R_ProjectSprite` (r_things.c) |
| `src/core/render/sprites.ts#addSprites` | `R_AddSprites` (r_things.c) |
| `src/core/render/sprites.ts#sortVisSprites` | `R_SortVisSprites` (r_things.c) |
| `src/core/render/sprites.ts#drawVisSprite` | `R_DrawVisSprite` (r_things.c) |
| `src/core/render/sprites.ts#drawMaskedColumn` | `R_DrawMaskedColumn` (r_things.c) |
| `src/core/render/sprites.ts#Sprites` (`spritewidth`, `spriteoffset`, `spritetopoffset`) | `R_InitSpriteLumps` (r_data.c) |
| `src/core/render/sprites.ts#VisSprite` | `vissprite_t` (r_defs.h) |
| `src/core/render/sprites.ts#VisSprites` | `vissprites[]`, `R_ClearSprites`, `R_NewVisSprite`, `overflowsprite` (r_things.c) |
| `src/core/render/sprites.ts#MINZ`, `MAXVISSPRITES`, `FF_FULLBRIGHT` | `MINZ` (r_things.c), `MAXVISSPRITES` (r_things.h), `FF_FULLBRIGHT` (p_pspr.h) |
| `src/core/render/sprites.ts#ThingLists` | `sector_t.thinglist` (r_defs.h) |
| `src/core/render/Renderer.ts#renderFrame` | `R_RenderPlayerView` (r_main.c): `R_AddSprites` from `R_Subsector` (r_bsp.c), then `R_DrawMasked` (r_things.c) |
| `src/core/sim/mapThingSprites.ts#spawnStaticThings` | slices of `P_SpawnMapThing`, `P_SpawnMobj` (p_mobj.c), `P_SetThingPosition` (p_maputl.c) |
| `src/core/sim/mapThingSprites.ts#SPAWN_SPRITES` | derived from `mobjinfo[]` and `states[]` (info.c) |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=3d   (W/S/A/D or arrows to walk; - and = cut the walk short)
npm test -- src/core/render/sprites src/core/render/Renderer src/core/sim/mapThingSprites
npx playwright test e2e/things.spec.ts   # shell = core at 3 spots, saves the screenshots
```

The big room east of the start, from its doorway (55 vissprites). The floor lamp in front is full bright; the soldiers and imps beyond are lit by their sectors and shrink with distance. On the right, things from the next room show *through* the wall: Lesson 31's job.

![Things in MAP01's big room](img/30-things-room.png)

Two barrels standing on the floor ahead, centred on their positions, with an imp on the left (29 vissprites). The soldier over the pillar in the middle is behind it.

![Barrels at the right size and place](img/30-things-barrels.png)

The MAP01 start (17 vissprites). The soldiers on the left are in a room the walk reached through the opening, but the wall in front should hide most of them.

![The start, with things drawn through a wall](img/30-things-start.png)

## Quiz (optional)

1. Why does the engine sort the sprites and paint them back to front, instead of keeping a distance for every pixel and testing it (a depth buffer)?
   <details><summary>Answer</summary>A depth buffer means a 320×168 array of distances, written for every wall, floor and sprite pixel and read before every sprite pixel. On a 486 with no fast floating point that's a compare and a memory access per pixel, plus the memory itself. Walls and floors don't need it (the BSP walk already draws each screen pixel once), so only sprites would. A typical view has a few dozen of them; sorting a few dozen numbers once a frame is far cheaper than testing ~50,000 pixels. The cost is overdraw: where sprites overlap, pixels are painted more than once.</details>
2. Nothing in `projectSprite` says "don't draw the player's own body". Why does the player never see it?
   <details><summary>Answer</summary>The view is set up at the player's own position, so the player's thing is 0 units ahead of the eye: `tz` = 0, below `MINZ` (4 units). It's rejected like anything behind you. (A chase-camera port has to deal with it explicitly.)</details>
3. A thing sits in a sector the BSP walk never reaches, because a closed door hides the room. What does it cost the renderer, and why?
   <details><summary>Answer</summary>Nothing. Things are found through sectors (`R_AddSprites` is called from `R_Subsector`), so a sector the walk skips never has its thing list looked at. Unseen parts of the map cost nothing for sprites, just as they cost nothing for walls. The flip side: a thing whose sector *is* reached is projected even if a nearer wall hides it, which is why Lesson 31 is needed.</details>
4. What would go wrong if the sort weren't stable, so two things with exactly the same scale could come out in either order?
   <details><summary>Answer</summary>Two things at the same distance that overlap on screen (an item lying on a corpse, two monsters spawned on one spot) could swap which is drawn on top from frame to frame, or between our engine and vanilla. The picture would flicker, and pixel-exact comparisons (our hash tests, a demo's screenshots) would fail. Vanilla's selection sort always takes the first of equal scales, so ties keep the order they were added in; a stable sort reproduces that.</details>
5. Why do lamps and torches use colormap 0, when everything else picks its colormap from the sector's light and the sprite's size?
   <details><summary>Answer</summary>They're light sources. A lamp drawn through a dark colormap in a dim room would look unlit. Their states carry `FF_FULLBRIGHT`, so `R_ProjectSprite` gives them colormap 0, the palette unchanged, whatever the room's light. It's per frame, not per thing: a monster's muzzle flash or a fireball can glow for its bright frames only.</details>

## Further reading
- linuxdoom-1.10: r_things.c (`R_ProjectSprite`, `R_AddSprites`, `R_SortVisSprites`, `R_DrawVisSprite`, `R_DrawMaskedColumn`, `R_InitSpriteLumps`), r_defs.h (`vissprite_t`), r_main.c (`R_RenderPlayerView`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the sprites ("things") part of the renderer chapter.
- Doom Wiki: [Sprite](https://doomwiki.org/wiki/Sprite), [Thing types](https://doomwiki.org/wiki/Thing_types), [Sprite clipping](https://doomwiki.org/wiki/Sprite_clipping) (a preview of Lesson 31), and the MAXVISSPRITES limit on the *Static limits* page.

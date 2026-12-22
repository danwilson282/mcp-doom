# Lesson 39a: Animated textures & scrolling walls

**Goal:** Make walls and flats move: water and slime flats cycle, waterfalls flow and scrolling walls slide.
**Branch:** lesson/39a-animated-textures-scrolling-walls · **Date:** 2026-12-22

## Observable outcome

📸 In Freedoom2's MAP01, the water (`FWATER1`–`4`) and the waterfalls (`WFALL1`–`4`) visibly cycle, and the three scrolling walls (lines 103–105, special 48) slide. A Playwright spec stands at a fixed spot, checks the browser's frame hash against core's at two tics a frame apart, and saves both frames as screenshots (`npm run test:e2e -- animations`). A unit test prints which picture each animated run shows per tic (`npm test -- src/core/sim/specials/animations`).

## In plain English

Old cartoons fake motion with a flip book: a few drawings shown one after another, fast. The engine does the same for water, slime, lava and waterfalls. The WAD holds four pictures of the water in a row (`FWATER1` … `FWATER4`), and every 8 tics the engine says "wherever a floor asks for water picture 1, show picture 2 instead" — then 3, then 4, then back to 1. The map itself never changes: only a lookup table between "the picture the map asked for" and "the picture we draw". Scrolling walls are even simpler: a wall marked as scrolling has its texture slid one pixel sideways every tic, like a conveyor belt. Without this the world would look frozen, and you couldn't tell water from a painted floor.

## Key concepts

- **Animation runs (`animdefs`)**: a fixed table in the engine naming the first and last picture of each run (e.g. `FWATER1` to `FWATER4`) and how many tics each frame lasts (8). Every picture *between* them in WAD order is part of the run, so the order lumps sit in the WAD matters.
- **Translation tables (`texturetranslation`, `flattranslation`)**: one entry per texture (or flat) number saying which picture to draw for it. Normally "itself"; the animation rewrites the entries of each run every tic. Sides and sectors keep naming their original picture.
- **`P_InitPicAnims`**: once per WAD, turn the names into number ranges, skipping runs the WAD doesn't have (Freedoom1 has no Doom II-only textures).
- **`P_UpdateSpecials`**: runs once per tic, after all the thinkers: animate the pictures, slide the scrolling walls, flip back the buttons.
- **Scrolling walls (line special 48)**: found once at level start by `P_SpawnSpecials`; each tic the line's front side's texture offset grows by one map unit.

## The problem

A 1993 PC had 4–8 MB of RAM and a CPU with no time to spare per pixel. Animating water by *redrawing* it (generating new pixels) was out of the question; even swapping a sector's flat name on every water sector every few tics would mean walking the whole map. The cheap trick is one level of indirection: the renderer already turns a sector's flat into a number, so put a small array between that number and the picture it fetches. Changing a handful of array entries every tic animates every water floor on the map at once, for free. The pictures are just more lumps the artists drew; the run is defined by where they sit in the WAD, so the engine needs only the first and last name.

## The idea

Where the indirection sits: the map's data is never touched; only the table between "asked for" and "drawn" changes.

```mermaid
flowchart LR
  sector["sector.floorpic = 'FWATER1'"] --> num["flat number<br/>(checkNumForName)"]
  num --> tr["flattranslation[num]"]
  tr --> pic["picture drawn<br/>(FWATER3 at this tic)"]
  anim["updateSpecials, every tic:<br/>rewrite each run's entries<br/>from leveltime"] -.-> tr
```

What happens when, inside one tic and across a level:

```mermaid
sequenceDiagram
  participant P as Platform (WAD load)
  participant G as Game
  participant S as spawnSpecials
  participant U as updateSpecials
  participant R as Renderer
  P->>G: initPicAnims(textures, flats) — once per WAD
  P->>G: loadLevel
  G->>S: find the scrolling lines (special 48)
  loop every tic
    G->>G: players think, thinkers run
    G->>U: anims from leveltime; scrolling sides +1 unit; buttons
    G->>G: leveltime++
  end
  R->>R: each frame: draw translation[pic]
```

How one run of four cycles (speed 8). Note the start: frame = `(leveltime / 8 + i) % 4` uses the picture's *absolute* number `i`, not its place in the run, so which frame shows first depends on where the run sits in the WAD.

```
freedoom2.wad flat numbers:   141      142      143      144     (FWATER1..4)
before the first tic:         FWATER1  FWATER2  FWATER3  FWATER4  (identity)
leveltime 0–7:                FWATER2  FWATER3  FWATER4  FWATER1  (141 % 4 = 1: one frame in)
leveltime 8–15:               FWATER3  FWATER4  FWATER1  FWATER2
leveltime 16–23:              FWATER4  FWATER1  FWATER2  FWATER3
leveltime 24–31:              FWATER1  FWATER2  FWATER3  FWATER4
```

## Plan

- [x] 1. `PicTranslation` (render/translation.ts): identity tables, one entry per texture and flat
- [x] 2. `ANIMDEFS` + `initPicAnims`: names → number runs; skip missing runs; the bad-cycle error
- [x] 3. `animatePics`: rewrite each run's entries from `leveltime` (printed table)
- [x] 4. `spawnSpecials` / `updateSpecials`: scrolling lines (special 48), anims and buttons, run by `Game.tick`
- [x] 5. The renderer draws through the translation: walls, masked middles, flats
- [x] 6. Browser shell wiring + e2e spec and screenshots on MAP01

## What we built

### `src/core/render/translation.ts` (test: `translation.test.ts`)
The lookup table between "the picture the map asked for" and "the picture we draw". Two `Int32Array`s, one entry per wall texture and per flat, each starting as itself:

```ts
texturetranslation: Int32Array.from({ length: numtextures }, (_, i) => i),
…
export function translateTexture(tr: PicTranslation | null, tex: number): number {
  return tr?.texturetranslation[tex] ?? tex;
}
```

It lives in `render/` because the renderer is the one that reads it (vanilla's tables are r_data.c globals); the sim only writes into it. No table, or a number past its end, means "draw it as itself".

### `src/core/sim/specials/animations.ts` (tests: `animations.test.ts`, `animations.freedoom.test.ts`)
The flip books. `ANIMDEFS` is vanilla's `animdefs` table, ported verbatim: 9 flat runs (water, slime, lava, blood…) and 13 texture runs (waterfalls, fire, blood drips…), every one 8 tics a frame.

`initPicAnims(textures, flats)` (`P_InitPicAnims`) turns each run's first and last names into a number range in this WAD. Everything between them *in WAD order* is part of the run:

```ts
if (pics.checkNumForName(def.startname) === -1) continue;   // not in this game: skip
const picnum = pics.numForName(def.endname);                 // missing last picture: quit
const basepic = pics.numForName(def.startname);
const numpics = picnum - basepic + 1;
if (numpics < 2) throw new Error(`P_InitPicAnims: bad cycle from …`);
```

`animatePics(anims, translation, leveltime)` is the "animate flats and textures globally" loop of `P_UpdateSpecials`. It keeps no state: the frame is a pure function of `leveltime`.

```ts
table[i] = anim.basepic + ((step + i) % anim.numpics);   // step = leveltime / speed
```

`initPicAnimation(textures, flats)` packages the runs with fresh identity tables, so the browser shell and the e2e specs set things up identically. On Freedoom2 it finds all 22 runs; `FWATER1..4` are flats 141–144, `WFALL1..4` textures 668–671.

### `src/core/sim/specials/specials.ts` (test: `specials.test.ts`)
The level-wide hooks of p_spec.c, which the next two lessons will extend.

- `spawnSpecials(world)` (`P_SpawnSpecials`, the line part) runs once when the level loads and lists the scrolling walls: `world.linespeciallist = lines.filter((l) => l.special === 48)`.
- `updateSpecials(world, pics)` (`P_UpdateSpecials`) runs once per tic, after the thinkers: animate the pictures, slide each scrolling wall's front side one unit (`textureoffset += FRACUNIT`), then the buttons (`updateButtons`, from Lesson 38b).

Scrolling needs no renderer change at all: the renderer already reads `sidedef.textureoffset` every frame.

### `src/core/game/Game.ts` and `src/core/sim/spawn.ts`
`Game.pics` holds the WAD's animation (game-wide, like vanilla's globals: it survives level changes). `loadLevel` calls `spawnSpecials` after the things spawn (in the `finally`, so a map with an unknown thing still scrolls). `tick` calls `updateSpecials(world, pics)` in place of the bare `updateButtons`, between the thinkers and `leveltime++`, as `P_Ticker` does. `World.linespeciallist` is new.

### The renderer: `walls.ts`, `masked.ts`, `planes.ts`, `Renderer.ts` (test: `Renderer.test.ts`)
`Renderer.translation` (null: draw everything as itself) is passed down to the three places a picture is fetched:

- `storeWallRange` (`R_StoreWallRange`): middle, upper and lower are each drawn as `translateTexture(translation, tex)`. The middle and upper are still *pegged* by the side's own texture height, as vanilla does.
- `renderMaskedSegRange` (`R_RenderMaskedSegRange`): "is there a see-through middle?" asks about the side's own texture; it then draws and measures the translated one.
- `drawPlanes` (`R_DrawPlanes`): visplanes stay keyed by the sector's flat *name*; the flat is translated only when the plane is drawn (`flattranslation[pl->picnum]`).

The tests check this by equivalence: a frame with `ROWS` translated to `COLS` is byte-for-byte the frame of a map that names `COLS` (walls, lowers and a see-through middle), and likewise for a floor flat.

### The browser shell and e2e
`main.ts` gains `loadPicAnims()`, run after the textures and flats load: `game.pics = initPicAnimation(textures, renderer.flats)` and `renderer.translation = game.pics.translation`. Both share **one** table, written by the sim and read by the renderer. `e2e/animations.spec.ts` checks the browser against core at two spots and two tics. Four older specs (`perspective`, `playerMobj`, `states`, `walls`) compare the browser with a core `Game` and now give that game the same animation; their screenshots `35b-stairs-midway.png` and `36-animated-tic12.png` were re-saved with the water in view animating.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: the start phase.** The frame formula uses the picture's *own number* `i`, not its place in the run, so a run starts on frame `basepic % numpics`. In Freedoom2, `FWATER1` is flat 141, so after the first tic a water floor shows `FWATER2`; `WFALL1` is texture 668 (668 % 4 = 0) and starts on itself. All pictures of a run stay one frame apart either way, so you never notice.
- **Before the first tic, everything draws as itself.** The tables are only rewritten by `updateSpecials`, so a frame rendered straight after loading shows the identity. (In vanilla the tables outlive a level, so the first frame of a new map can show the previous map's phase.)
- **A run is defined by WAD order, not by names.** Anything between `FWATER1` and `FWATER4` in the flats is a frame, whatever it's called; a PWAD that inserts a flat there adds a frame, and one that reverses the order quits with `bad cycle`. (This is why the later ANIMATED lump of Boom exists.)
- **A run whose first picture is missing is skipped silently** (another game's runs: Doom II's slime in a Doom 1 WAD). One whose first is there but whose last isn't quits. Vanilla checks a flat run's first name with `W_CheckNumForName` (any lump); we check only the flats.
- **Heights come from the side's own texture.** `R_StoreWallRange` pegs middles and uppers by `textureheight[sidedef->midtexture]`, not by the translated picture. Every run's pictures are the same height, so it never shows.
- **VANILLA QUIRK: `linespeciallist` has 64 slots and no bounds check.** A map with a 65th scrolling wall writes past the array. Ours has no limit.
- **Scrolling is sim state, not a renderer effect.** The offset lives on the side and moves once per tic, so it's part of what a demo or savegame reproduces, and it doesn't speed up with the frame rate.
- **Only the front side scrolls,** always to the left as you look at it (the texture offset grows). The back side of a two-sided scroller stays put.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/render/translation.ts#newPicTranslation` | `texturetranslation[]`, `flattranslation[]` set up in `R_InitTextures` / `R_InitFlats` (r_data.c) |
| `src/core/sim/specials/animations.ts#ANIMDEFS` | `animdefs[]` (p_spec.c) |
| `src/core/sim/specials/animations.ts#initPicAnims` | `P_InitPicAnims` (p_spec.c) |
| `src/core/sim/specials/animations.ts#animatePics` | the "animate flats and textures globally" loop of `P_UpdateSpecials` (p_spec.c) |
| `src/core/sim/specials/specials.ts#spawnSpecials` | `P_SpawnSpecials` (p_spec.c), line part |
| `src/core/sim/specials/specials.ts#updateSpecials` | `P_UpdateSpecials` (p_spec.c) |
| `src/core/sim/specials/animations.ts#initPicAnimation` | `R_InitTextures`/`R_InitFlats`' translation tables + `P_InitPicAnims` |
| `src/core/render/walls.ts#storeWallRange` (translation) | `texturetranslation[…]` in `R_StoreWallRange` (r_segs.c) |
| `src/core/render/masked.ts#renderMaskedSegRange` (translation) | `texturetranslation[…]` in `R_RenderMaskedSegRange` (r_segs.c) |
| `src/core/render/planes.ts#drawPlanes` (translation) | `flattranslation[pl->picnum]` in `R_DrawPlanes` (r_plane.c) |
| `src/core/game/Game.ts#tick` → `updateSpecials` | `P_Ticker` (p_tick.c): `P_RunThinkers`, then `P_UpdateSpecials`, then `leveltime++` |

## Try it

**In the browser:** `npm run dev`, open the 3D view on MAP01 and walk to any water or waterfall: they cycle every 8 tics (about 4½ frames a second). The U of waterfalls just north of the start, at (352, −10) facing north, also scrolls sideways.

**The flip book, printed** (`npm test -- src/core/sim/specials/animations`): FWATER as flats 4–7 (in step, 4 % 4 = 0) and WFALL as textures 1–4 (one frame in, 1 % 4 = 1):

```
animatePics: FWATER as flats 4–7, WFALL as textures 1–4
tic  0  flats [0 1 2 3 4 5 6 7 8]  textures [0 2 3 4 1 5]
tic  7  flats [0 1 2 3 4 5 6 7 8]  textures [0 2 3 4 1 5]
tic  8  flats [0 1 2 3 5 6 7 4 8]  textures [0 3 4 1 2 5]
tic 15  flats [0 1 2 3 5 6 7 4 8]  textures [0 3 4 1 2 5]
tic 16  flats [0 1 2 3 6 7 4 5 8]  textures [0 4 1 2 3 5]
tic 24  flats [0 1 2 3 7 4 5 6 8]  textures [0 1 2 3 4 5]
tic 32  flats [0 1 2 3 4 5 6 7 8]  textures [0 2 3 4 1 5]
```

**Freedoom2's runs** (`npm test -- src/core/sim/specials/animations.freedoom`), excerpt:

```
flat    141–144 FWATER1..FWATER4  starts on frame 1
flat    122–124 NUKAGE1..NUKAGE3  starts on frame 2
flat     68–71  SLIME01..SLIME04  starts on frame 0
texture 668–671 WFALL1..WFALL4  starts on frame 0
texture   6–9   BFALL1..BFALL4  starts on frame 2
```

**The e2e check** (`npm run test:e2e -- animations`): the frame hash with animation on vs off, at the same tics. Standing by the water, with animation off nothing on screen changes between tic 1 and tic 9; everything that does is the water.

```
waterfall
  animated  tic 1: 1361419021  tic 9: 3723483444
  still     tic 1: 2914678480  tic 9: 1819899014
water
  animated  tic 1: 3996777023  tic 9: 781424119
  still     tic 1: 3455334968  tic 9: 3455334968
```

The scrolling waterfalls north of the start (lines 103–105), after 1 tic and after 9: the blue `WFALL` band has moved on a frame and slid 8 units.

![MAP01 scrolling waterfalls after 1 tic](img/39a-waterfall-tic1.png)
![MAP01 scrolling waterfalls after 9 tics](img/39a-waterfall-tic9.png)

The water in sector 47, after 1 tic (`FWATER2` on screen, the start-phase quirk) and after 9 (`FWATER3`):

![MAP01 water after 1 tic](img/39a-water-tic1.png)
![MAP01 water after 9 tics](img/39a-water-tic9.png)

## Quiz (optional)

1. **Why animate through a translation table instead of changing `sector.floorpic` on every water sector every 8 tics?**
   <details><summary>Answer</summary>Cost and simplicity: rewriting 4 table entries animates every water floor on the map at once, where renaming would mean walking every sector (and every side, for textures) each frame-change. It also leaves the map data alone, so nothing else that reads names (switch matching, `markfloor`'s "same flat?" test, visplane merging, savegames) sees the animation.</details>

2. **A PWAD adds a new flat, `MYWATER`, whose lump lands between `FWATER2` and `FWATER3` in the WAD. What happens to the water?**
   <details><summary>Answer</summary>The FWATER run becomes five pictures long: `MYWATER` turns into a frame of the water animation, every 8 tics, because a run is "everything from the first name to the last *in WAD order*". (And a sector using `MYWATER` as its floor would animate too, as part of the run.)</details>

3. **In Freedoom2, why does a water floor show `FWATER2` after the first tic, while a waterfall still shows `WFALL1`?**
   <details><summary>Answer</summary>The formula is `basepic + (leveltime / 8 + i) % numpics` with `i` the picture's own number. FWATER1 is flat 141 and 141 % 4 = 1, so it starts one frame in; WFALL1 is texture 668 and 668 % 4 = 0. It's a vanilla quirk; since every picture of a run moves together, it's invisible in play.</details>

4. **`animatePics` keeps no counter of its own; it recomputes every entry from `leveltime`. Why is that a good design for this engine?**
   <details><summary>Answer</summary>The frames are a pure function of the level's clock, so anything that restores `leveltime` (a savegame, a demo, a headless replay for the future MCP server) restores the animation exactly, with no extra state to save or drift out of sync. It's also why it runs in the sim's tic, not per rendered frame: at any frame rate you see the same picture at the same tic.</details>

5. **Scrolling walls move `textureoffset` in the sim. What would go wrong if the renderer scrolled them instead, by adding something to the offset as it draws?**
   <details><summary>Answer</summary>The renderer has no clock of its own and must stay a pure function of the world state; a renderer-side scroll would need a timer (wall clock or frame count), so the wall would scroll faster at higher frame rates and two runs of the same demo could look different. Keeping it in the sim makes it 1 unit per tic, deterministic, and part of the world a savegame captures.</details>

## Further reading

- linuxdoom-1.10 `p_spec.c`: `animdefs`, `P_InitPicAnims`, `P_UpdateSpecials`, `P_SpawnSpecials`.
- Doom Wiki: "Animated flat", "Animated texture", "Linedef type 48" (scrolling wall).
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the texture and flat lookups in the renderer.

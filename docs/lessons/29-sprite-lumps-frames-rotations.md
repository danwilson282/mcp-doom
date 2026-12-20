# Lesson 29: Sprite lumps, frames & rotations

**Goal:** Index every sprite into frames and 8 rotations, and pick the right image for a viewing angle.
**Branch:** lesson/29-sprite-lumps-frames-rotations · **Date:** 2026-12-20

## Observable outcome

`npm run dev`, open <http://localhost:5173/?view=sprites> (or press **V** until the view says `sprites`). The sprite browser shows one sprite's current frame from all 8 directions, each labelled with the lump it came from, with mirrored frames flipped. **← →** step through the sprites and **↑ ↓** through their frames; `?sprite=TROO&frame=A` opens one by name. `npm run test:e2e` checks every sprite and frame against core by hash and saves `docs/lessons/img/29-sprite-*.png`, including a monster's full rotation set.

## In plain English

Monsters, items and decorations aren't 3D models; they're flat pictures, like cardboard cut-outs on a stage. To make a monster look solid, the artists drew it from 8 directions (front, front-left, left, and so on), and for every pose of its animation (walking step 1, step 2, attacking...). The WAD holds all those pictures as separate lumps with names that act as a filing code: `TROOA1` is "imp, pose A, seen from the front". This lesson reads those codes and builds an index card for each thing: for every pose, which picture to show from each direction. It also does the sum that answers "I'm looking at this imp from over here, and it's facing that way: which of the 8 pictures do I show?" Without it, every monster would look the same from all sides, like a poster that always faces you. And because the index is built from names alone, a set with a missing picture is caught at startup, not halfway through a level.

## Key concepts

- **Sprite:** a flat picture of a thing (monster, item, decoration) that the renderer draws standing up in the world. Stored as a patch (Lesson 23), between the `S_START`/`S_END` markers.
- **Sprite name `NNNNFR`:** 4 letters say which thing (`TROO`), the 5th is the frame (pose) letter (`A` = 0, `B` = 1...), and the 6th the rotation, 1–8, or 0 for "the same from every side".
- **Mirrored pairs (`TROOA2A8`):** a second frame-and-rotation in characters 7–8 means "this same picture, flipped left-to-right, is also that one". Rotations 2–4 mirrored give 8–6, which nearly halves the art (and memory).
- **`sprnames`:** the engine's fixed list of 138 four-letter names (info.c). A thing's sprite is a number into this list, not a string.
- **`spritedef → spriteframe → lump + flip`:** for each sprite, a list of frames; for each frame, whether it rotates, and for each of the 8 directions, the lump to draw and whether to flip it.
- **Picking a rotation:** the angle from the viewer to the thing, minus the way the thing faces, rounded to the nearest 45°: `(angle − thing.angle + ANG45/2 × 9) >> 29`.

## The problem

A 386 can't transform and light a 3D model per monster per frame, and there were no 3D models in 1993 shooters anyway. Pre-drawn pictures cost nothing to "render" beyond scaling a column of pixels, the same trick as walls. The price is memory: 8 directions × many poses × dozens of monsters. Mirroring the left-facing views to get the right-facing ones cuts most monsters from 8 pictures per pose to 5, a big saving with 4 MB of RAM. The engine has to work all of this out at startup from nothing but the lump names, because there's no table in the WAD listing which picture is which: the name is the index.

## The idea

From lump names to an index the renderer can look up by number:

```mermaid
flowchart LR
  L["sprite lumps<br/>between S_START and S_END"] --> P["parse each name:<br/>TROO · A · 2 · A · 8"]
  N["sprnames[]<br/>(138 names, info.c)"] --> I
  P --> I["R_InstallSpriteLump:<br/>frame A, rotation 2 → lump, no flip<br/>frame A, rotation 8 → same lump, flipped"]
  I --> C{"every frame complete?<br/>(rotation 0, or all 8)"}
  C -- yes --> D["sprites[TROO].frames[A]<br/>.lump[8] .flip[8] .rotate"]
  C -- no --> E["error: missing rotations"]
```

The data structures (vanilla's `spritedef_t` and `spriteframe_t`, r_defs.h):

```mermaid
classDiagram
  class SpriteDef {
    +string name
    +SpriteFrame[] frames
  }
  class SpriteFrame {
    +boolean rotate
    +number[] lump
    +boolean[] flip
  }
  note for SpriteFrame "lump and flip have 8 entries:<br/>index 0 = rotation 1 (the front)"
  SpriteDef "1" --> "numframes" SpriteFrame
```

Which rotation you see. Seen from above, a thing faces down the page. Walk anticlockwise round it and the pictures count up from its front:

```
                    rotation 5 (its back)
                          │
            6 ↖           │           ↗ 4
                     ┌─────────┐
         7 ◀──────── │  thing  │ ────────▶ 3
                     │ faces ▼ │
            8 ↙      └─────────┘      ↘ 2
                          │
                    rotation 1 (its front)
                     you stand here

 rot = (angle(viewer → thing) − thing.angle + 202.5°) >> 29     (8 slices of 45°)
 index 0..7 = rotation 1..8; rotations 6, 7, 8 are usually 4, 3, 2 mirrored
```

## Plan

- [x] 1. Parse a sprite lump name into its frame/rotation pair(s), mirrored pairs included
- [x] 2. `initSprites`: install every lump into its sprite's frames, with vanilla's completeness checks
- [x] 3. `getSpriteFrame` and `pickRotation`: the 8 directions
- [x] 4. Real WAD: `sprnames`, and every Freedoom sprite has complete rotation sets
- [x] 5. The sprite browser view, the shell, and e2e screenshots

## What we built

### `src/core/render/sprites.ts`: the sprite index (tests: `sprites.test.ts`, `sprites.freedoom.test.ts`)
The card index for things' pictures: read each sprite lump's name, file the picture under its sprite, frame and direction, and check every set is complete. Then, given where you stand and which way a thing faces, say which picture to show. Our r_things.c, minus the drawing (Lesson 30).

- **`parseSpriteLumpName(name)`**: splits `TROOA2A8` into sprite `TROO` plus installs `{frame 0, rotation 2}` and `{frame 0, rotation 8, flipped}`. The range check is the top of `R_InstallSpriteLump`:
  ```ts
  const frame = name.charCodeAt(at) - 'A'.charCodeAt(0);
  const rotation = name.charCodeAt(at + 1) - '0'.charCodeAt(0);
  if (frame < 0 || frame >= MAXSPRITEFRAMES || rotation < 0 || rotation > 8) throw badFrame(name);
  ```
  `MAXSPRITEFRAMES = 29`: frame letters `A`–`Z`, then `[`, `\` and `]`.
- **`initSprites(wad, names)`**: `R_InitSprites` / `R_InitSpriteDefs`. Groups the lumps between `S_START` and `S_END` by their first 4 characters, then installs each listed sprite's lumps in directory order. `installSpriteLump` fills 8 slots for rotation 0, or slot *n − 1* for rotation *n*, with vanilla's errors for mixing the two, two rot-0 lumps, or a slot filled twice. `checkFrame` then demands that every frame from A to the last letter seen is whole. A listed sprite with no lumps just has no frames.
- **`SpriteDef` / `SpriteFrame`**: `spritedef_t` / `spriteframe_t`. A frame has `rotate`, and 8 entries each of `lump` (counted from `firstspritelump`, as vanilla's `lump - firstspritelump`) and `flip`. Index 0 is rotation 1, the front.
- **`Sprites`**: the defs, plus `lumpName(lump)` and `patch(lump)` (decoded with Lesson 23's `decodePatch` on first use, then cached).
- **`getSpriteFrame(sprites, sprite, frame)`**: `sprites[sprite].spriteframes[frame & FF_FRAMEMASK]`, the lookup at the top of `R_ProjectSprite`, with its RANGECHECK errors. `FF_FRAMEMASK = 0x7fff` strips the full-bright bit that Lesson 36's states carry.
- **`pickRotation(viewToThing, thingAngle)`**: one line of `R_ProjectSprite`:
  ```ts
  return (viewToThing - thingAngle + (ANG45 / 2) * 9) >>> 29;
  ```
  Facing you, the difference is 180°; 180° + 202.5° wraps to 22.5°, the middle of slice 0. The top 3 bits pick the slice. `>>>` reduces mod 2³² first, so negative differences work like C's unsigned maths.

Tests: 21 synthetic (name parsing, mirrored pairs, the 29-frame and 0–8 limits; installing rotating, rot-0 and missing sprites; each I_Error; frame lookup with the bright bit and range errors; rotation for all 8 directions, for a turned thing and viewer, and on both sides of each ±22.5° boundary) and 6 on real WADs: freedoom2's 1350 lumps give all 138 sprites 628 frames (147 of them rotating, every picture decodable); the imp's A–H rotate and I–U don't; the barrel is two rot-0 frames; `PIST` and `PLYC` are ignored; in freedoom1 the 27 Doom II sprites are empty.

### `src/core/sim/info.ts`: `sprnames` (tested through `sprites.freedoom.test.ts`)
The list of every sprite name the engine knows, in order, ported verbatim from info.c (GPL-2.0, attributed). A thing's sprite is a number into it (`SPR_TROO` = 0), so the order matters. `NUMSPRITES = 138`. It lives in sim because it's part of info.c, next to where Lesson 36's `states` and `mobjinfo` will go. The renderer takes the names as a parameter instead of importing the sim.

### `src/core/render/debugViews.ts`: the sprite browser (test: `debugViews.test.ts`)
A page that shows one frame from every side, so the index can be checked by eye.

- **`describeSprite`**: `SPRITE n OF 138: NAME  FRAME X OF k`, then `8 ROTATIONS  MIRRORED: 6 7 8` or `ROTATION 0: THE SAME FROM EVERY SIDE`, plus `SHOWN AT 1/n` when it was shrunk.
- **`drawSpriteBrowser`**: a rotating frame in a 4 × 2 grid (`spriteBox(r)`, rotation 1 top left), a rot-0 frame once in `SPRITE_BROWSER.single`. Each picture stands on its box's bottom edge, centred, labelled `r LUMPNAME` with `FLIP` if mirrored. One whole-number shrink for the whole frame, so the 8 views stay comparable. Mirroring is reading columns from the other end:
  ```ts
  patch.columns[flip ? patch.width - 1 - column : column]
  ```
  Only posts are drawn, so the gaps show the background.

Tests (+6): the descriptions; the grid layout; the mirrored rotation is the unflipped one reversed; rot-0 drawn once with its gap showing; a 400-wide picture shrunk by 2; a sprite with no frames is text only.

### Shell and e2e (test: `e2e/sprites.spec.ts`)
- `main.ts`: `loadSprites` runs `initSprites(wad, sprnames)` when a WAD loads (a missing `S_START` is a status-line note). A `sprites` view joins the V cycle; **← →** change sprite (back to frame A), **↑ ↓** change frame, both wrapping. `?sprite=TROO&frame=F` opens a frame. The debug hook gains `sprite()` and `setSprite(n, frame)`.
- The spec pages through all 628 frames of all 138 sprites comparing the shell's hash with core's, checks the keys (and that held arrows don't reach the ticcmd), and saves the screenshots below. `palette.spec`'s V cycle now includes `sprites`.

## Gotchas & vanilla quirks

- **Rotation 1 is the front, and index = rotation − 1.** Rotations count anticlockwise round the thing, seen from above: 3 is its left side, 5 its back, 7 its right. Mirroring 2–4 gives 8–6 because a left-facing view flipped is a right-facing one.
- **29 frames, not 26.** The check is `frame < 29`, so after `Z` come `[`, `\` and `]`. (I first wrote the test with `\` as the last letter; it's the 28th.)
- **The ±22.5° offset.** `pickRotation` adds 202.5°, not 180°, so each picture covers the 45° *centred* on its direction. Without the extra 22.5°, a monster facing you almost exactly head-on would flip between its front and a side view.
- **A missing sprite is fine until something uses it.** freedoom1 has no Arch-vile lumps, so `VILE` has 0 frames. Vanilla only complains (RANGECHECK in `R_ProjectSprite`) when a thing tries to draw it.
- **An incomplete set is fatal at startup.** A rotating frame missing one direction, or a gap in the frame letters, stops vanilla with an I_Error before the title screen. That's what made early sprite-replacement PWADs crash. We throw the same errors.
- **Lumps nobody lists are ignored.** Freedoom ships `PIST` and `PLYC` lumps, but they aren't in `sprnames`, so they're never indexed.
- **PWADs (VANILLA QUIRK, not needed yet).** Like flats, `S_START`/`S_END` are found last-match-wins, so a PWAD with its own markers replaces the whole sprite range. And with a modified game, vanilla installs the *unflipped* half of a name by `W_GetNumForName` (the last copy of that name anywhere) but the *flipped* half by the lump it found in the scan. We load one WAD, so the two are the same lump.
- **Flipped offsets (coming in Lesson 30).** Vanilla positions a flipped picture with the same left offset as the unflipped one; the offsets aren't mirrored. The browser centres pictures instead, so it doesn't show this yet.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/render/sprites.ts#initSprites` | `R_InitSprites`, `R_InitSpriteDefs` (r_things.c) |
| `src/core/render/sprites.ts#installSpriteLump` | `R_InstallSpriteLump` (r_things.c) |
| `src/core/render/sprites.ts#parseSpriteLumpName` | the name reading in `R_InitSpriteDefs` (r_things.c) |
| `src/core/render/sprites.ts#SpriteDef`, `SpriteFrame` | `spritedef_t`, `spriteframe_t` (r_defs.h) |
| `src/core/render/sprites.ts#Sprites` | `sprites[]`, `numsprites`, `firstspritelump` (r_things.c, r_data.c) |
| `src/core/render/sprites.ts#getSpriteFrame` | the frame lookup and RANGECHECK in `R_ProjectSprite` (r_things.c) |
| `src/core/render/sprites.ts#pickRotation` | the rotation line of `R_ProjectSprite` (r_things.c) |
| `src/core/render/sprites.ts#FF_FRAMEMASK` | `FF_FRAMEMASK` (p_pspr.h) |
| `src/core/sim/info.ts#sprnames`, `NUMSPRITES` | `sprnames` (info.c), `NUMSPRITES` (info.h) |
| `src/core/render/debugViews.ts#drawSpriteBrowser` | none: our debug view |

## Try it

```sh
npm run dev
# open http://localhost:5173/?view=sprites   (← → sprite, ↑ ↓ frame)
# or  http://localhost:5173/?view=sprites&sprite=SARG&frame=E
npm test -- src/core/render/sprites src/core/render/debugViews
npx playwright test e2e/sprites.spec.ts   # every frame shell = core, saves the screenshots
```

The imp's walking pose from all 8 sides. Rotations 1 and 5 (front and back) and 2–4 are drawn; 6, 7 and 8 are 4, 3 and 2 flipped. Look at rotation 3 against 7: the same picture, mirrored.

![The imp's frame A from 8 directions](img/29-sprite-imp.png)

A later frame of the same set (F, attacking): every frame of a rotating set has its own 8 views.

![The imp's frame F](img/29-sprite-imp-attack.png)

`CYBR` frame A is too big for a grid box, so the whole frame is shown at half size.

![A large monster shown at half size](img/29-sprite-big.png)

The barrel is rotation 0: one picture for every direction, drawn once at its true size.

![The barrel, the same from every side](img/29-sprite-barrel.png)

## Quiz (optional)

1. Why did id draw rotations 2–4 and let the engine mirror them for 8–6, rather than drawing all 8? What's lost?
   <details><summary>Answer</summary>Memory and art time: 5 pictures per pose instead of 8 is about 37% less sprite data, which matters with 4 MB of RAM and a WAD on floppies, and it's fewer pictures to draw and digitise. The cost is symmetry: anything a monster carries on one side (a weapon in one hand, a scar, a lit eye) jumps to the other side as you walk round it, because its left view flipped stands in for its right view. Artists who wanted a truly asymmetric monster had to draw all 8 rotations.</details>
2. In `pickRotation` the offset is `(ANG45/2) × 9 = 202.5°`. What would happen with just 180°?
   <details><summary>Answer</summary>180° cancels the "facing you" difference, so the front would be slice 0, but slice 0 would then cover 0°–45° to one side of head-on instead of ±22.5° round it. A thing facing you very slightly off-centre one way would show its front, and the other way its rotation-8 view. You'd see the switch exactly when facing straight on, and the pictures would always look 22.5° out. The extra 22.5° centres each 45° slice on its direction.</details>
3. A PWAD adds new imp frames but forgets `TROOC3C7`. What happens when you start the game, and why does vanilla check this at startup instead of when an imp gets to frame C?
   <details><summary>Answer</summary>Vanilla quits during `R_InitSprites` with "sprite TROO frame C is missing rotations". Checking at startup means the drawing code never has to handle a missing slot: in C it would otherwise read a −1 lump number and draw garbage or crash mid-game, much harder to trace back to a bad WAD. Failing early with the sprite and frame named points the modder straight at the problem.</details>
4. Why is a thing's sprite stored as a number (an index into `sprnames`) rather than the 4-letter name, and why must the order of `sprnames` never change?
   <details><summary>Answer</summary>A number is a cheap array index at draw time, every frame, for every thing; a string would need a search. The `states` table (Lesson 36) refers to sprites by these numbers (`SPR_TROO` = 0), and so do savegames and DeHackEd patches. Reordering the list would make every state point at the wrong sprite: imps drawn as shotguns.</details>
5. freedoom1 has no `VILE` lumps. Why is that not an error in `initSprites`, when a missing rotation is?
   <details><summary>Answer</summary>One engine runs both games, with one `sprnames` list. A Doom 1 IWAD legitimately lacks Doom 2's monsters, and no Doom 1 map spawns them, so an empty sprite is harmless: it's only an error if something tries to draw it (`R_ProjectSprite`'s range check). A sprite that has *some* lumps but an incomplete set is a broken WAD, so that is caught at startup.</details>

## Further reading
- linuxdoom-1.10: r_things.c (`R_InitSprites`, `R_InitSpriteDefs`, `R_InstallSpriteLump`, `R_ProjectSprite`), r_defs.h (`spritedef_t`, `spriteframe_t`), info.c (`sprnames`).
- Doom Wiki: [Sprite](https://doomwiki.org/wiki/Sprite), and the *Sprite* / *Picture format* pages for the lump layout.
- *The Unofficial Doom Specs*, the sprite naming section.

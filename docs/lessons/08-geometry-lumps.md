# Lesson 08: Geometry lumps: vertexes, linedefs, sidedefs, sectors

**Goal:** Parse a map's geometry into typed structures with cross-references resolved.
**Branch:** lesson/08-geometry-lumps · **Date:** 2026-12-19

## Observable outcome

`npm test -- src/core/map/loadGeometry.freedoom.test.ts` loads freedoom2.wad's MAP01 and prints its geometry counts (vertexes, linedefs, sidedefs, sectors) and its first few linedefs, each with its two vertexes and its resolved front and back sectors. The test asserts that every line → side → sector reference is valid.

## In plain English

A map is stored like a flat-pack furniture kit: four separate bags of parts. One bag holds the corner points, one the walls (each wall says "I go from corner 3 to corner 7"), one the wall *surfaces* (which wallpaper, and which room this face looks into) and one the rooms themselves (floor height, ceiling height, brightness). The parts only refer to each other by number, like "see part 12". This lesson unpacks the four bags into proper objects and follows every "see part 12" to the real part, so later code can ask a wall "which room is in front of you?" directly instead of looking numbers up over and over. If any reference points at a part that doesn't exist, we say so loudly at load time, instead of crashing mid-game. While unpacking, we also do the arithmetic every later lesson would otherwise repeat thousands of times a second: converting sizes to the engine's number format, and working out each wall's direction and the box it fits in.

## Key concepts

- **2.5D:** the map is a flat 2D floor plan. Height only exists per *sector* (a room-shaped area with one floor height and one ceiling height). There are no rooms above rooms.
- **VERTEXES** (4 bytes each): corner points, `x`, `y` as signed 16-bit map units.
- **LINEDEFS** (14 bytes): a wall from vertex `v1` to `v2`, with `flags`, a `special` (what it does when used) and a `tag` (which sectors it acts on), plus a right (front) and left (back) sidedef number. `0xFFFF` (−1) means "no side".
- **SIDEDEFS** (30 bytes): one face of a line: texture offsets, upper/lower/middle texture names, and the sector it faces.
- **SECTORS** (26 bytes): floor and ceiling heights, floor and ceiling flat names, light level, special and tag.
- **One-sided vs two-sided lines:** a one-sided line is a solid wall with void behind it. A two-sided line separates two sectors (a window, a step, a doorway).
- **Line flags:** bit flags such as `ML_BLOCKING`, `ML_TWOSIDED`, `ML_DONTPEGTOP`.
- **Load-time conversion:** map units become 16.16 fixed point once, when the map loads, and links (`frontsector`, `backsector`) and derived values (`dx`, `dy`, `slopetype`, `bbox`) are precomputed so the renderer and the sim never redo the work.

## The problem

The renderer will touch every visible line 35+ times a second, and the collision code touches every nearby line every time anything moves. On a 386 with 4 MB of RAM, you can't afford to look up "line 12's front side's sector" through three tables of raw bytes each time, or to recompute a line's direction and bounding box. So `P_SetupLevel` does it all once: it reads the compact on-disk records (16-bit integers, chosen to keep WADs small on floppies) and builds bigger in-memory structs (32-bit fixed-point values and direct pointers). Disk format is small; memory format is fast.

## The idea

How the four lumps point at each other (on disk, by index):

```mermaid
flowchart LR
  L["LINEDEFS<br/>v1, v2, flags, special, tag,<br/>sidenum[0], sidenum[1]"]
  V["VERTEXES<br/>x, y"]
  S["SIDEDEFS<br/>offsets, 3 texture names,<br/>sector"]
  SEC["SECTORS<br/>floor/ceiling height + flat,<br/>light, special, tag"]
  L -- "v1, v2" --> V
  L -- "sidenum[0] (front)<br/>sidenum[1] (back, or -1)" --> S
  S -- "sector" --> SEC
```

The load order follows those arrows backwards, so every target already exists when something points at it (as in `P_SetupLevel`):

```mermaid
sequenceDiagram
  participant G as loadGeometry
  participant W as Wad
  G->>W: getMapLumps("MAP01")
  G->>G: loadVertexes(VERTEXES) → x,y as fixed
  G->>G: loadSectors(SECTORS) → heights as fixed
  G->>G: loadSideDefs(SIDEDEFS, sectors) → side.sector
  G->>G: loadLineDefs(LINEDEFS, vertexes, sides)<br/>→ dx, dy, slopetype, bbox, front/back sector
```

What we end up with in memory (our version of `r_defs.h`):

```mermaid
classDiagram
  class Vertex { +x: fixed  +y: fixed }
  class Sector {
    +floorheight: fixed
    +ceilingheight: fixed
    +floorpic: string
    +ceilingpic: string
    +lightlevel: number
    +special: number
    +tag: number
  }
  class Side {
    +textureoffset: fixed
    +rowoffset: fixed
    +toptexture: string
    +bottomtexture: string
    +midtexture: string
    +sector: Sector
  }
  class Line {
    +v1: Vertex
    +v2: Vertex
    +dx: fixed
    +dy: fixed
    +flags: number
    +special: number
    +tag: number
    +sidenum: [number, number]
    +bbox: BBox
    +slopetype: SlopeType
    +frontsector: Sector
    +backsector: Sector | null
  }
  Line --> Vertex : v1, v2
  Line ..> Side : sidenum
  Side --> Sector : sector
  Line --> Sector : frontsector, backsector
```

## Plan

- [x] 1. Types, `loadVertexes` (map units → fixed) and a `mapBuilder` test helper for synthetic map lumps
- [x] 2. `loadSectors`: heights as fixed, flat names, light, special, tag
- [x] 3. `loadSideDefs`: offsets, texture names, resolved `sector`; a bad sector number fails loudly
- [x] 4. `loadLineDefs`: vertexes, `sidenum`, `dx`/`dy`, `slopetype`, `bbox`, `frontsector`/`backsector`; two-sided lines
- [x] 5. `loadGeometry(wad, map)`: the four loaders in `P_SetupLevel` order; the one-room and two-sector synthetic maps
- [x] 6. Observable outcome: freedoom2 MAP01 counts, first linedefs, all references valid

## What we built

**`src/core/map/types.ts`**: the shapes of the in-memory level (our `r_defs.h`). Where the lumps are "rows with foreign keys", these are "objects with links".

- `Vertex`, `Sector`, `Side`, `Line` mirror `vertex_t`, `sector_t`, `side_t`, `line_t`, keeping the original field names (`floorheight`, `sidenum`, `frontsector`…) so you can read the C source side by side.
- Every coordinate, height and offset is a 16.16 fixed int32.
- `Side.sector`, `Line.v1/v2`, `Line.frontsector/backsector` are real object references. `backsector: Sector | null` encodes "one-sided wall" in the type.
- `SlopeType` is `slopetype_t`. The `ML_*` line flags are copied from `doomdata.h` with one comment each.
- Texture and flat names stay as strings for now. Vanilla turns them into texture and flat numbers during this same load, but those lists don't exist until the rendering lessons.

**`src/core/math/bbox.ts`**: just the `BOXTOP/BOXBOTTOM/BOXLEFT/BOXRIGHT` indices and a `BBox` tuple type (`m_bbox.h`). The box-growing helpers come later, when a lesson needs them.

**`src/core/map/loadGeometry.ts`** (tested by `loadGeometry.test.ts` and `loadGeometry.freedoom.test.ts`): the four loaders and the function that runs them.

- `readRecords(lump, size, read)` is the shared "array of C structs" reader. It counts whole records, then calls `read(reader, index)` once per record:

  ```ts
  const count = Math.floor(lump.byteLength / size); // VANILLA QUIRK: trailing bytes ignored
  ```

- `loadVertexes` (`P_LoadVertexes`): `x: toFixed(r.i16())`. Map units are widened to fixed point at the door.
- `loadSectors` (`P_LoadSectors`): two heights to fixed point, two `name8()` flat names, then light, special and tag. The reads are in exact struct order, because the struct layout *is* the read order.
- `loadSideDefs` (`P_LoadSideDefs`): offsets to fixed point, three texture names, and the first link:

  ```ts
  sector: lookup(sectors, r.i16(), `sidedef ${i}`, 'sector', 'sectors'),
  ```

- `loadLineDefs` (`P_LoadLineDefs`): links both vertexes and both sides, then precomputes:

  ```ts
  const dx = (v2.x - v1.x) | 0;                // int32 wrap, like C
  slopetype: slopeType(dx, dy),                // VERTICAL if dx = 0, HORIZONTAL if dy = 0, else FixedDiv(dy, dx) sign
  bbox: lineBox(v1, v2),                       // min/max of the two ends
  frontsector: front.sector,
  backsector: back?.sector ?? null,            // sidenum[1] === -1 → one-sided
  ```

- `lookup(list, index, owner, kind, plural)` replaces C's unchecked `&array[n]`. A bad reference throws, naming the record, e.g. `Map: linedef 0: vertex 4 does not exist (map has 4 vertexes)`. A line with no front side is refused too.
- `loadGeometry(wad, mapName)` runs the loaders in `P_SetupLevel`'s order (vertexes, sectors, sidedefs, linedefs), so every reference target already exists, and returns a `MapGeometry`.

**`test/helpers/mapBuilder.ts`**: the reverse of the loaders. It writes `mapvertex_t`, `maplinedef_t`, `mapsidedef_t` and `mapsector_t` records with `BinaryWriter`, with sensible defaults (`left = -1`, textures `"-"`). `mapLumps(name, spec)` makes a marker plus all ten `ML_` lumps for `buildWad`. Lessons 09–10 will fill in the empty ones.

**Tests.** `loadGeometry.test.ts` (15 tests): each record layout and size, fixed-point conversion, the trailing-bytes quirk, object identity of links (`toBe`, not just equal), all four slope types, bboxes either way round, every failure message, the **one-room map** (4/4/4/1) checked exactly and the **two-sector map** whose divider has a 24-unit step. `loadGeometry.freedoom.test.ts` (4 tests): the printed table, counts against the directory's lump sizes, a walk of every reference, and that `ML_TWOSIDED` matches "has a back side" on every line of MAP01.

**Constants:** `types.test.ts` and `math/bbox.test.ts` pin the `ML_*` flag bits, `SlopeType` order and `BOX*` indices to the original headers.

**Barrels:** `src/core/map/index.ts` exports the loaders, types, flags and `SlopeType`. `src/core/math/index.ts` exports the bbox constants.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` signed side numbers.** `sidenum` is read as a signed short, which is what makes `0xFFFF` mean −1 ("no side"). It also caps a vanilla map at 32,767 sidedefs. Later source ports read it unsigned (and treat only `0xFFFF` as "none") to lift that limit. We match vanilla.
- **`// VANILLA QUIRK:` trailing bytes.** Record counts are `lumpLength / recordSize` with integer division, so a lump with a few stray bytes at the end loads fine and the extra bytes are ignored.
- **Vanilla never validated references.** `&sectors[SHORT(msd->sector)]` with a bad number points into unrelated memory, and the crash (if any) comes much later. We throw at load time instead, naming the record. The same goes for a line whose front side is −1: vanilla sets `frontsector = NULL` and the renderer crashes on it later.
- **"Front" means the right-hand side.** Standing on v1 and looking at v2, the front sidedef is on your right. Map editors draw outer walls clockwise so the room is always in front. Get it backwards and the renderer (Lesson 19) will treat walls as facing away from you.
- **`ML_TWOSIDED` and "has a back side" are separate facts.** Different engine code checks different ones: rendering and collision use `backsector`, but some specials helpers (`twoSided`, `getNextSector` in p_spec.c) look at the flag. In freedoom2 MAP01 they agree on every line (the test checks), but a broken PWAD can disagree. We load what's there and don't "fix" it.
- **int32 wrap on `dx`/`dy`.** Two vertexes at opposite extremes (−32768 and 32767) differ by more than an int32 can hold in 16.16. C wraps silently; `| 0` makes JS wrap the same way. Real maps never get near this.
- **Names, not numbers (yet).** Vanilla resolves `floorpic`, `ceilingpic` and the three texture names into flat/texture numbers inside these very loaders (`R_FlatNumForName`, `R_TextureNumForName`), and a missing texture is a fatal error at load. We keep the strings until the texture lessons, so for now a typo in a texture name won't be caught.
- **Load order matters.** Sidedefs need sectors, and linedefs need vertexes and sidedefs. `P_SetupLevel` loads in dependency order, and so does `loadGeometry`.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/map/types.ts` | `vertex_t`, `sector_t`, `side_t`, `line_t`, `slopetype_t` (r_defs.h); `ML_*` flags (doomdata.h) |
| `src/core/math/bbox.ts` | `BOXTOP`… (m_bbox.h) |
| `test/helpers/mapBuilder.ts` | `mapvertex_t`, `maplinedef_t`, `mapsidedef_t`, `mapsector_t` (doomdata.h), written instead of read |
| `src/core/map/loadGeometry.ts#loadVertexes` | `P_LoadVertexes` (p_setup.c) |
| `src/core/map/loadGeometry.ts#loadSectors` | `P_LoadSectors` (p_setup.c) |
| `src/core/map/loadGeometry.ts#loadSideDefs` | `P_LoadSideDefs` (p_setup.c) |
| `src/core/map/loadGeometry.ts#loadLineDefs` | `P_LoadLineDefs` (p_setup.c) |
| `src/core/map/loadGeometry.ts#loadGeometry` | the first half of `P_SetupLevel` (p_setup.c) |
| `src/core/map/loadGeometry.ts#lookup` | none: vanilla indexes arrays unchecked |

## Try it

```sh
npm test -- src/core/map/loadGeometry.freedoom.test.ts   # the observable outcome (needs wads/freedoom2.wad)
npm test -- src/core/map/loadGeometry.test.ts            # synthetic maps, layouts, quirks, errors
npm run wad-info -- freedoom2.wad MAP01                  # the lump sizes the counts come from
```

Output on freedoom2.wad:

```
Lesson 08: freedoom2.wad MAP01 geometry
vertexes 1189, linedefs 1274, sidedefs 2041, sectors 211
two-sided lines 767

   #  v1             v2             sidenum      slope       front   back
   0  (-224,-288)    (-224,-224)    [0,-1]       VERTICAL        0      -
   1  (400,-464)     (400,-728)     [1,-1]       VERTICAL      151      -
   2  (1704,-512)    (1696,-512)    [2,-1]       HORIZONTAL    179      -
   3  (-32,-256)     (-32,-288)     [3,-1]       VERTICAL        0      -
   4  (-240,0)       (-224,0)       [4,-1]       HORIZONTAL    187      -
   5  (288,-960)     (352,-960)     [5,6]        HORIZONTAL    145     52
   6  (-224,-128)    (-240,-128)    [7,-1]       HORIZONTAL    187      -
   7  (-240,-128)    (-240,-112)    [8,-1]       VERTICAL      187      -
```

Things to notice: the counts are exactly lump size ÷ record size (17836 / 14 = 1274). Line 5 is two-sided (sidedefs 5 and 6), separating sector 145 from sector 52. The others are solid walls with nothing behind them. 767 of the 1274 lines (60%) are two-sided: steps, windows and doorways are everywhere, which is why Lesson 22's portal rendering matters so much.

Nothing is drawn yet, so there's no screenshot. The automap (Lesson 13) will draw exactly these lines.

## Quiz (optional)

1. Why does `P_SetupLevel` load sectors *before* sidedefs, and sidedefs before linedefs? What would go wrong in our loader if we swapped the order?
   <details><summary>Answer</summary>Each loader turns index numbers into links to objects the previous loaders built: a sidedef needs its sector to exist, and a linedef needs its vertexes and sidedefs. Load linedefs first and there are no sides to point at. In our code, <code>lookup</code> would throw "sidedef N does not exist (map has 0 sidedefs)". In C it would silently point into unrelated memory. It's the same reason you load parent tables before child tables when restoring a database with foreign keys.</details>
2. The disk format stores coordinates as 16-bit integers, but the in-memory `Vertex` uses 32-bit fixed point. Why not keep the compact form in memory and convert when needed?
   <details><summary>Answer</summary>The renderer and collision code read these values constantly (every visible wall, every frame; every nearby line, every move). Converting each time would cost a shift per read, forever. Converting once costs a little memory and some load time. The disk format optimises for size (floppies, 4 MB RAM for the WAD cache); the memory format optimises for speed and for the 16.16 maths everything else uses.</details>
3. A linedef's sidenum on disk is `0xFFFF`. What does that mean, why does reading it as a *signed* short matter, and what limit does that create?
   <details><summary>Answer</summary>It means "no side": a one-sided wall with nothing behind it, so <code>backsector</code> is null. As a signed 16-bit value, <code>0xFFFF</code> is −1, which is what vanilla compares against. The catch is that every sidedef number above 32767 would also read as negative, so a vanilla map can't have more than 32,767 sidedefs. Ports that read it unsigned can go to 65,534.</details>
4. Why precompute `slopetype` and `bbox` per line instead of working them out when needed? Which later systems benefit?
   <details><summary>Answer</summary>They depend only on the line's two (normally fixed) vertexes, so they never change, and they're needed many times per tic. Collision (blockmap checks, wall sliding) uses the bbox as a cheap "can't possibly touch" reject and the slope type as a shortcut for "which side of the line is this box on?" (axis-aligned lines need no multiply). On a 386 without an FPU, skipping multiplies in the common horizontal/vertical case was a real win.</details>
5. What if a PWAD's sidedef points at sector 500 in a map with 211 sectors? Compare what vanilla does with what we do.
   <details><summary>Answer</summary>Vanilla computes <code>&sectors[500]</code>, a pointer past the end of the array, and carries on. The game may crash much later in the renderer, or quietly read garbage heights and light levels from unrelated memory. That's very hard to debug. We throw at load time with <code>Map: sidedef N: sector 500 does not exist (map has 211 sectors)</code>, so the problem shows up at its source. We still behave like vanilla for every valid map.</details>

## Further reading

- *The Unofficial Doom Specs*, section 4 (the map lumps: VERTEXES, LINEDEFS, SIDEDEFS, SECTORS)
- Doom Wiki: [Linedef](https://doomwiki.org/wiki/Linedef), [Sidedef](https://doomwiki.org/wiki/Sidedef), [Sector](https://doomwiki.org/wiki/Sector), [Vertex](https://doomwiki.org/wiki/Vertex)
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the map data / level loading section
- linuxdoom-1.10: `doomdata.h` (on-disk records), `r_defs.h` (in-memory structs), `p_setup.c`

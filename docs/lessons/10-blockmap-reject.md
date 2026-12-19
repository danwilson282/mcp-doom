# Lesson 10: BLOCKMAP & REJECT

**Goal:** Parse the two acceleration structures and be able to explain what questions they answer quickly.
**Branch:** lesson/10-blockmap-reject · **Date:** 2026-12-19

## Observable outcome

`npm test -- src/core/map/loadBlockmap.freedoom.test.ts` prints an ASCII density grid of freedoom2 MAP01's blockmap (how many lines touch each 128×128 block, north at the top) and lists the lines in the block the player starts in.

## In plain English

The BSP tree from Lesson 09 answers "what's in front of what?" for drawing. Moving and shooting ask two other questions, thousands of times a second: "which walls are near me?" and "could that monster possibly see me?". Checking every wall in the map each time would be far too slow, so the map carries two cheat sheets, both worked out in advance by the map tools. BLOCKMAP lays a grid of 128-unit squares over the map, like the grid squares in a street atlas, and lists which walls cross each square: to find walls near you, you look up only your own square. REJECT is a big yes/no table, like a "which routes exist?" grid in a train timetable. For each pair of sectors it can say "these can never see each other", and then the expensive line-of-sight test is skipped. Neither changes what the game *does*: without them the answers would be the same, only far slower.

## Key concepts

- **Block:** one 128×128 map-unit square of the grid. `MAPBLOCKUNITS = 128`.
- **BLOCKMAP lump:** all 16-bit numbers. A 4-number header (`originx`, `originy`, `columns`, `rows`), then one offset per block, then the line lists the offsets point at. Each list starts with a `0` and ends with `-1`.
- **Position → block:** subtract the grid's origin and shift right by `MAPBLOCKSHIFT` (16 + 7 bits): drop the fraction, then divide by 128. An arithmetic shift rounds towards −∞, so points left of or below the origin land in negative (off-grid) blocks, not block 0.
- **Spatial index:** a structure that turns "everything near point P" from a scan of the whole map into a lookup. The blockmap is a uniform grid index, the simplest kind.
- **REJECT lump:** a `sectors × sectors` bit matrix. Bit `s1 * numsectors + s2` set means "a thing in sector s1 can never see one in s2". A clear bit means only "maybe": the real line-of-sight test still has to run.
- **Early-out:** a cheap test that settles the common case so an expensive one can be skipped. REJECT is the early-out for `P_CheckSight`.

## The problem

A 386 has no time to test a moving thing against all ~1,300 lines of a map every tic, for every monster, every projectile and every bullet. And line of sight (a walk through the BSP tree) is one of the most expensive things the sim does: every monster asks "can I see the player?" several times a second. The 1993 answer is again to precompute: the node builder bins every line into a grid of 128-unit blocks (128 is big enough that the grid stays small, and small enough that a block holds only a handful of lines), and works out sector-to-sector visibility once. At run time a block lookup is a subtraction and a shift, and a reject lookup is one bit test. The cost is memory (a few KB per map) and that REJECT is only as good as the tool that built it: many maps ship with an all-zeros REJECT, which is correct but never skips anything.

## The idea

Laying the grid over the map, and looking up one point:

```mermaid
flowchart LR
  P["point (x, y)<br/>fixed 16.16"] --> SUB["x − bmaporgx<br/>y − bmaporgy"]
  SUB --> SHIFT[">> MAPBLOCKSHIFT<br/>(16 + 7 bits)"]
  SHIFT --> B["block (bx, by)"]
  B --> IN{"0 ≤ bx < columns<br/>0 ≤ by < rows?"}
  IN -- no --> NONE["off the grid:<br/>no lines"]
  IN -- yes --> OFF["offsets[by × columns + bx]"]
  OFF --> LIST["line list<br/>0, 12, 13, 40, −1"]
  LIST --> LINES["lines to test"]
```

The BLOCKMAP lump, as 16-bit words (offsets count *words* from the start of the lump, not bytes):

```
word 0      originx            ┐
word 1      originy            │ header
word 2      columns            │
word 3      rows               ┘
word 4 ..   offset[0], offset[1], … offset[columns × rows − 1]   (block 0 is bottom-left, rows go up)
word K ..   0, line, line, …, −1      ← block lists, pointed at by the offsets
            0, line, …, −1
```

The REJECT matrix for a 3-sector map (row = the looker's sector, column = the target's):

```
            target s2 →   0   1   2
looker s1   0             0   0   1     bit index = s1 × 3 + s2
            1             0   0   0     byte = index >> 3, bit = index & 7 (low bit first)
            2             1   0   0     1 = "can never see": skip the sight check
```

Where the two lumps get used, once Level is loaded:

```mermaid
flowchart TB
  L["Level"] --> BM["blockmap"]
  L --> RJ["reject"]
  BM --> COL["collision: which lines am I touching?<br/>(Lesson 32)"]
  BM --> TR["hitscan & projectiles: lines along a path<br/>(Lesson 41)"]
  RJ --> SIGHT["P_CheckSight early-out<br/>(Lesson 44)"]
  SIGHT --> AI["monsters looking for the player<br/>(Lesson 45)"]
```

## Plan

- [x] 1. `blockAt`: the `MAPBLOCK*` constants and position → block maths, including points below/left of the origin
- [x] 2. `loadBlockmap`: header, per-block line lists as zero-copy views, bad offsets/unterminated lists/bad lines fail loudly
- [x] 3. `linesInBlock`: the list for one block (with vanilla's leading `0`), empty for off-grid blocks
- [x] 4. `loadReject` + `canPossiblySee`: bit indexing, short or missing REJECT
- [x] 5. Add both to `Level`; synthetic fixture lumps; freedoom2 MAP01: every line is in the blockmap, reject size
- [x] 6. Observable outcome: the density grid and the player start's lines

## What we built

**`src/core/map/loadBlockmap.ts`** (tested by `loadBlockmap.test.ts` and `loadBlockmap.freedoom.test.ts`): the atlas index: which walls touch each 128-unit square.

- `MAPBLOCKUNITS` (128), `MAPBLOCKSIZE` (128 in fixed) and `MAPBLOCKSHIFT` (16 + 7), from p_local.h.
- `blockAt(origin, x, y)` turns a fixed-point position into a block. One shift drops the fraction *and* divides by 128, and because `>>` is arithmetic it rounds down, so points left of or below the grid get negative blocks:

  ```ts
  return [((x - origin.bmaporgx) | 0) >> MAPBLOCKSHIFT, ((y - origin.bmaporgy) | 0) >> MAPBLOCKSHIFT];
  ```

- `loadBlockmap(lump, numlines)` (`P_LoadBlockMap`) decodes the lump to an `Int16Array` once, through the little-endian `BinaryReader` (not `new Int16Array(buffer)`, which would use the CPU's byte order). Then it turns each block's offset into a **view** of its list, up to the `-1`:

  ```ts
  const start = data[HEADER_WORDS + block]! & 0xffff;
  const end = data.indexOf(-1, start);
  const list = data.subarray(start, end);
  ```

  Blocks may share a list (MAP01's 540 blocks have only 303 distinct lists). Missing or short lumps, empty grids, offsets past the end, missing terminators and unknown line numbers all throw, naming the block.
- `linesInBlock(bm, bx, by)` (`P_BlockLinesIterator` without the callback) returns a block's list, or an empty one off the grid. The index is row-major like Canvas `ImageData`, but row 0 is the **bottom**, because map y points north.

**`src/core/map/loadReject.ts`** (tested by `loadReject.test.ts`): the "can never see" tick-box grid.

- `loadReject(lump, numsectors)` copies the lump into a zero-filled matrix of exactly ⌈n²/8⌉ bytes, so a short lump reads as "maybe" and the matrix never shares memory with the WAD.
- `canPossiblySee(reject, s1, s2)` is the early-out at the top of `P_CheckSight`:

  ```ts
  const pnum = s1 * reject.numsectors + s2;
  return (reject.matrix[pnum >> 3]! & (1 << (pnum & 7))) === 0;
  ```

  `false` is certain; `true` only means "go and do the real check" (Lesson 44).

**`src/core/map/Level.ts`** (tested by `Level.test.ts` and `Level.freedoom.test.ts`): `Level` gains `blockmap` and `reject`, loaded last, because the blockmap checks line numbers and reject needs the sector count. A map without a BLOCKMAP is refused: we read blockmaps, we don't build them.

**Test helpers.** `mapBuilder.ts` gains `blockmapLump` (writes `0, lines…, -1` lists the way node builders do) and `rejectLump` (sets the bits for given blind pairs). `mapLumps` now fills all ten map lumps. `TWO_ROOM_MAP` has a hand-made 3×2 blockmap from (−8, −8), as a node builder would place it, and an all-clear REJECT.

**Tests.** `loadBlockmap.test.ts` (19): constants, block maths on edges, fractions and negatives, header, views and shared lists, every failure message, the leading 0, off-grid blocks. `loadReject.test.ts` (5): bit order, asymmetry, the second byte, short and empty lumps, no aliasing. `Level.test.ts` (+4): the fixture's grid, the lines by the player start, the reject size, and refusing a missing blockmap. Real data: `loadBlockmap.freedoom.test.ts` (5: placeholders, every vertex on the grid, every line covered and listed at both endpoints, the density grid) and `Level.freedoom.test.ts` (+2: reject size, diagonal clear, more than half of the pairs blind).

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` the leading 0 is visited.** Every list starts with a `0` placeholder, but `P_BlockLinesIterator` starts reading at it, so line 0 is checked first in *every* block. `validcount` (Lesson 32) stops it being processed twice per query, and its bounding box usually rejects it at once, but the visiting order can change which line the collision code reports first. We keep it for demo sync; Boom-family ports skip it. In MAP01, line 0 happens to be genuinely in the player start's block.
- **`// VANILLA QUIRK:` REJECT size isn't checked.** Vanilla read bits past the end of a short REJECT from whatever memory followed. We zero-fill instead (always "maybe"), which never hides a monster wrongly. PrBoom+ emulates the overflow for demo compatibility; if a demo ever needs it, that's for Lesson 57.
- **Arithmetic shift, not division.** `-1 >> 7` is `-1`, but `Math.trunc(-1 / 128)` is `0`. With truncation, points just outside the grid's left or bottom edge would land in block 0 and get its lines.
- **Row 0 is the bottom.** `blocklists[by * width + bx]` looks like `ImageData` indexing, but map y grows *north*. Printing the grid needs the rows reversed (the density test does).
- **Offsets count 16-bit words, not bytes**, from the start of the lump (including the header).
- **Blockmaps over 64 KB.** Vanilla read offsets as signed shorts, so they went negative and crashed. We read them unsigned (`& 0xffff`), which changes nothing for maps vanilla can load.
- **Don't lay an `Int16Array` over the lump bytes.** It's zero-copy but uses the host's byte order (and needs 2-byte alignment). We decode once through `BinaryReader`, then hand out zero-copy *views* of the decoded copy.
- **REJECT needn't be symmetric.** Row = the looker's sector, column = the target's. Builders usually make it symmetric (MAP01 is), but the engine reads it one way only.
- **Things in blocks come later.** The original also keeps a per-block list of *things* (`blocklinks`), filled as monsters move. That needs mobjs (Lesson 35).
- **`P_GroupLines` is still partial.** Lesson 09 put it off to here, but each sector's line list, bounding box and sound origin aren't used until doors, lifts and sound, so they move to the first lesson that needs them.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/map/loadBlockmap.ts#loadBlockmap` | `P_LoadBlockMap` (p_setup.c) |
| `src/core/map/loadBlockmap.ts#blockAt` | the `(x - bmaporgx) >> MAPBLOCKSHIFT` idiom (p_map.c, p_maputl.c) |
| `src/core/map/loadBlockmap.ts#linesInBlock` | `P_BlockLinesIterator` (p_maputl.c) |
| `src/core/map/loadBlockmap.ts#MAPBLOCK*` | `MAPBLOCKUNITS`, `MAPBLOCKSIZE`, `MAPBLOCKSHIFT` (p_local.h) |
| `src/core/map/loadBlockmap.ts#Blockmap` | `bmaporgx`, `bmaporgy`, `bmapwidth`, `bmapheight`, `blockmap`, `blockmaplump` globals (p_local.h, p_setup.c) |
| `src/core/map/loadReject.ts#loadReject` | `rejectmatrix = W_CacheLumpNum(lumpnum + ML_REJECT, PU_LEVEL)` in `P_SetupLevel` (p_setup.c) |
| `src/core/map/loadReject.ts#canPossiblySee` | the reject test at the top of `P_CheckSight` (p_sight.c) |
| `src/core/map/Level.ts#loadLevel` | `P_SetupLevel` (p_setup.c), now with BLOCKMAP and REJECT |
| `test/helpers/mapBuilder.ts#blockmapLump/rejectLump` | what a node builder writes (e.g. the original `idbsp`) |

## Try it

```sh
npm test -- src/core/map/loadBlockmap.freedoom.test.ts   # the observable outcome
npm test -- src/core/map/loadBlockmap.test.ts src/core/map/loadReject.test.ts
npm test -- src/core/map/Level.freedoom.test.ts           # reject on real data
```

Output on freedoom2.wad:

```
Lesson 10: freedoom2.wad MAP01 blockmap
  20×27 blocks of 128×128 from (-256,-1808); 220 empty, busiest has 27 lines
  lines per block (. none, 1–9, A=10 … Z=35; @ player 1 start; north up):

    .....21234222112....
    .....1.5431.1311....
    .....14873673413....
    .....126C9359824....
    .....13E55325662....
    .....2568E8B2342....
    .....158B6.6C561....
    ......22449DB22.....
    .......2325432......
    ........35P93.......
    ...B46.377I693......
    ...2132C15143B5.....
    866CLJ681A283B2.BF2.
    D71172DA.62628A5IA6.
    @565ACCA.3.32572B.6.
    22..4A429FEKKHAED272
    ..2112.6C2C8CA5F9172
    ..7FF1B8A2451116B15.
    .8D8E4A8D.19797JI.5.
    74412543IB254.4REGC.
    24C3586G614121274H9.
    5353348951444443....
    357B5DB.............
    21693J7.............
    1.323H..............
    232.1N..............
    4CHDG6..............

player 1 start (-192,-192) is in block (0,12), which lists 6 lines:
  line    0  (-224,-288) → (-224,-224)  one-sided
  line   20  (-240,-224) → (-240,-160)  one-sided
  line   21  (-240,-160) → (-224,-160)  one-sided
  line   22  (-224,-224) → (-224,-160)  two-sided
  line   23  (-224,-224) → (-240,-224)  one-sided
  line   24  (-224,-160) → (-224,-128)  one-sided
```

Things to notice:

- **The grid is a rough floor plan.** Dots are open space or outside the map; letters are detailed areas. The busiest block holds 27 lines, which is still tiny next to the map's 1,274: that's the whole speed-up.
- **The origin is (−256, −1808)**, just below and left of the map's lowest vertex, so every vertex lands on the grid (a test checks this).
- **Only 6 lines near the start.** Collision for the player (Lesson 32) will test these, plus the neighbouring blocks the player's radius overlaps, instead of all 1,274.
- **REJECT is real here:** more than half of MAP01's 211² sector pairs are marked "never in sight", so most monster sight checks will end after one bit test.

Nothing is drawn yet, so there's no screenshot. Lesson 13's automap can overlay this same grid.

## Quiz (optional)

1. Why 128-unit blocks? What would go wrong with much bigger blocks, and with much smaller ones?
   <details><summary>Answer</summary>It's a trade-off between lines per block and grid size. Big blocks (say 1024) make a small grid, but each block lists many lines, so every collision check tests lots of far-away walls: you lose the speed-up. Tiny blocks (say 16) make each list short, but the grid has 64× as many offsets, the same line appears in many more lists (memory, in 4 MB of RAM), and a moving thing has to visit many more blocks to cover its radius. 128 is a bit bigger than any monster's diameter, so a thing usually overlaps at most four blocks, and it's a power of two, so the lookup is one shift.</details>
2. We compute the block with `(x - bmaporgx) >> MAPBLOCKSHIFT` instead of `Math.trunc((x - bmaporgx) / MAPBLOCKSIZE)`. Give a position where the two differ, and say what would go wrong.
   <details><summary>Answer</summary>Any point left of (or below) the origin by less than a block: say 1 unit left, so dx = −65536. The shift gives −1 (it rounds towards −∞); truncation gives 0. With truncation, the point would be treated as inside block 0 and tested against that block's lines, while points truly in block 0 and points just outside it would be mixed up. With the shift, it's correctly off the grid and has no lines. (It's also one instruction on a 386, with no divide.)</details>
3. Every block list starts with a `0` that vanilla doesn't skip. Why don't we "fix" that, and what would the fix risk?
   <details><summary>Answer</summary>Vanilla visits line 0 first in every block. It's normally harmless (its bounding box rejects it; validcount stops repeats), but when line 0 really is nearby, the order in which lines are tested can change which one collision reports first, and which special lines get triggered in what order. Demos are just recorded inputs replayed through the sim, so any change in that order can make a demo desync. Keeping the quirk keeps us bit-compatible; Boom-style ports that skip it need a compatibility flag for old demos.</details>
4. REJECT says sectors 4 and 9 *can* see each other. Does that mean a monster in sector 4 sees the player in sector 9? And what happens with a map whose REJECT is all zeros?
   <details><summary>Answer</summary>No. A clear bit means only "maybe": the full line-of-sight check (through the BSP, Lesson 44) still runs, and walls or closed doors can still block it. A set bit is the only certain answer ("never"). An all-zero REJECT is valid and the game plays identically; it's just slower, because every sight check does the full test. That's why REJECT can only ever save work, never change the result, as long as the builder only marks pairs that truly can't see each other.</details>
5. A modder edits a map and moves a wall but doesn't rebuild the blockmap. What could players notice?
   <details><summary>Answer</summary>The blockmap still lists the wall in the blocks where it *used* to be. In blocks it now passes through but isn't listed in, collision never tests it, so players and monsters can walk straight through it, and bullets and projectiles pass through it too, even though the renderer draws it (if the BSP was rebuilt). It might also be tested in blocks it no longer touches, but its bounding box would reject it there. Like the BSP, the blockmap is a precomputed cache that goes stale when the geometry changes.</details>

## Further reading

- *The Unofficial Doom Specs*, section 4 (BLOCKMAP, REJECT)
- Doom Wiki: [Blockmap](https://doomwiki.org/wiki/Blockmap), [Reject](https://doomwiki.org/wiki/Reject)
- linuxdoom-1.10: `p_setup.c`, `p_maputl.c`, `p_sight.c`, `p_local.h`

# Lesson 09: BSP lumps: segs, subsectors, nodes (+ things)

**Goal:** Parse the precomputed BSP data and the thing list, and understand what each structure represents.
**Branch:** lesson/09-bsp-lumps · **Date:** 2026-12-19

## Observable outcome

`npm run wad-info -- freedoom2.wad MAP01` prints, below the map's lump table, a full level summary: the count of every structure (vertexes, lines, sides, sectors, segs, subsectors, nodes, things), the root node (its partition line, its two child boxes and what each child is) and the player 1 start (position and facing).

## In plain English

Drawing a 3D view needs to answer one question very fast: "which walls are closest to me, and in what order?" Working that out from scratch every frame was far too slow for a 1993 PC, so the map designer's tools did the hard thinking *once*, ahead of time, and saved the answer inside the map. The saved answer is a family tree of the map: the whole level is cut in two by a line, each half is cut again, and so on, until every piece is a small, simple area whose walls can never hide each other. This lesson reads that pre-cooked tree (NODES), the small areas at its leaves (SSECTORS) and the wall pieces each area is made of (SEGS). We also read the THINGS list: where the player starts and where every monster and item is placed. Without these, the next lessons would have a floor plan but no fast way to draw it and nobody standing in it.

## Key concepts

- **Node builder:** an offline tool (run by the map author, not the game) that cuts the map into a binary tree and writes SEGS, SSECTORS and NODES. The engine never builds the tree itself; it only reads it.
- **BSP (binary space partitioning):** repeatedly splitting space in two with a line (the *partition*). Every point is on exactly one side of each partition, so the tree gives a fixed near-to-far order from any viewpoint.
- **SEGS** (12 bytes): a *segment*, the piece of one side of a linedef that lies inside one leaf. A linedef crossed by a partition is cut into two or more segs. Each seg stores its two vertexes, its angle (BAM), which linedef and which side it comes from, and how far along the linedef it starts (its *offset*, for texture alignment).
- **SSECTORS** (4 bytes): a *subsector*, a leaf of the tree. It is a convex area, so none of its walls can block another. Stored as "a run of `numsegs` segs starting at `firstseg`". Its sector is the sector of its first seg.
- **NODES** (28 bytes): an inner node of the tree. It holds the partition line (a point plus a direction), a bounding box for each child and two child numbers. Bit 15 of a child number (`NF_SUBSECTOR`, `0x8000`) means "this child is a leaf: the rest is a subsector number", otherwise it's another node.
- **Root node:** the last node in the lump (`numnodes - 1`). The node builder writes children before parents, so the root comes last.
- **THINGS** (10 bytes): x, y, angle (in degrees), type (what to spawn: player start, monster, item…) and flags (which skill levels it appears on, "ambush").

## The problem

On a 386 at 35 frames a second, you have a few million instructions per frame for everything. Sorting a thousand walls by distance every frame, and splitting the ones that overlap, would eat most of that. The 1993 answer was to move the work *offline*: the node builder spends seconds or minutes on the designer's machine building a BSP tree, and the game just walks it, which costs one "which side am I on?" test per node. The price: the map can't change shape at run time (floors and ceilings can move up and down, but walls can't move sideways), which is exactly the "2.5D" limit.

## The idea

The map is cut by partition lines; the tree records the cuts. Here is the two-room test map from this lesson, cut once:

```mermaid
flowchart TB
  N0["node 0 (root)<br/>partition: x = 128, pointing north"]
  SS0["subsector 0 (sector 1, east half)<br/>segs 0..3"]
  SS1["subsector 1 (sector 0, west half)<br/>segs 4..7"]
  N0 -- "child 0 (right / front)<br/>0x8000 | 0" --> SS0
  N0 -- "child 1 (left / back)<br/>0x8000 | 1" --> SS1
```

How the new lumps point at each other and at Lesson 08's geometry:

```mermaid
flowchart LR
  NODES["NODES<br/>partition x, y, dx, dy<br/>bbox[2], children[2]"]
  SS["SSECTORS<br/>numsegs, firstseg"]
  SEGS["SEGS<br/>v1, v2, angle,<br/>linedef, side, offset"]
  V["VERTEXES"]
  L["LINEDEFS"]
  SD["SIDEDEFS"]
  SEC["SECTORS"]
  NODES -- "child & 0x8000" --> SS
  NODES -- "child (no flag)" --> NODES
  SS -- "firstseg .. +numsegs" --> SEGS
  SEGS -- "v1, v2" --> V
  SEGS -- "linedef" --> L
  SEGS -- "side → sidenum[side]" --> SD
  SD --> SEC
  SS -. "sector of first seg" .-> SEC
```

What `loadLevel` does, in order:

```mermaid
sequenceDiagram
  participant LL as loadLevel
  participant G as loadGeometry (Lesson 08)
  LL->>G: vertexes, sectors, sides, lines
  LL->>LL: loadSegs(SEGS) → link vertexes, line, side, front/back sector
  LL->>LL: loadSubsectors(SSECTORS) → seg run, sector of first seg
  LL->>LL: loadNodes(NODES) → partition, boxes, children (checked)
  LL->>LL: loadThings(THINGS) → raw map things
  LL-->>LL: Level { …geometry, segs, subsectors, nodes, things }
```

On-disk record layouts (all little-endian 16-bit; `u16` = unsigned):

```
SEGS (12)      v1 i16 | v2 i16 | angle i16 | linedef i16 | side i16 | offset i16
SSECTORS (4)   numsegs i16 | firstseg i16
NODES (28)     x i16 | y i16 | dx i16 | dy i16 |
               bbox[0] top,bottom,left,right i16×4 | bbox[1] i16×4 |
               children[0] u16 | children[1] u16
THINGS (10)    x i16 | y i16 | angle i16 | type i16 | options i16
```

## Plan

- [x] 1. `loadSegs`: record layout, angle → BAM, offset → fixed, links to vertexes/line/side, front and back sector
- [x] 2. `loadSubsectors`: seg runs, sector from the first seg, empty or out-of-range runs fail loudly
- [x] 3. `loadNodes`: partition and boxes to fixed, `NF_SUBSECTOR` child decoding, bad children fail loudly
- [x] 4. `loadThings`: the 10-byte records and the `MTF_*` flags
- [x] 5. `loadLevel(wad, map)`: everything together; the synthetic two-subsector map; freedoom2 MAP01 counts and invariants
- [ ] 6. Observable outcome: `wad-info <wad> MAP01` prints the level summary

## What we built

**`src/core/map/types.ts`** gains four shapes, all keeping the original field names:

- `Seg` (`seg_t`): `v1`, `v2`, `offset` (fixed), `angle` (BAM), and links to its `sidedef`, `linedef`, `frontsector` and `backsector` (null for a solid wall).
- `Subsector` (`subsector_t`): `sector`, `numlines`, `firstline`. The names say "lines" but they count *segs*; we keep them so the C source reads side by side.
- `Node` (`node_t`): partition `x, y, dx, dy` (fixed), `bbox: [right, left]` and raw `children: [right, left]`.
- `MapThing` (`mapthing_t`): `x, y` in whole map units, `angle` in degrees, `type`, `options`. Kept raw, as the original does, because it's read only once, at spawn time.

**`src/core/map/records.ts`** (tested by `records.test.ts`): plain English: "read a lump as an array of fixed-size records" and "follow an index or fail loudly". `readRecords` and `lookup` moved here from Lesson 08's `loadGeometry.ts` so all the loaders share them.

**`src/core/map/loadBsp.ts`** (tested by `loadBsp.test.ts`): the node builder's output, read and linked.

- `loadSegs` (`P_LoadSegs`) turns each 12-byte record into a wall piece. The disk stores only the top half of the angle, so it's widened back to BAM:

  ```ts
  const angle = (r.i16() << 16) >>> 0;
  ```

  The back sector follows vanilla's rule, from the *flag*:

  ```ts
  if (linedef.flags & ML_TWOSIDED) { … backsector = sides[othernum]!.sector; }
  ```

- `loadSubsectors` (`P_LoadSubsectors` + one line of `P_GroupLines`): each leaf is a run of segs, and its sector is its first seg's sector, `segs[firstline]!.sidedef.sector`. Empty runs and runs past the end of SEGS throw.
- `NF_SUBSECTOR = 0x8000`, `isSubsector(child)` and `subsectorNum(child)` decode node children: bit 15 set means "leaf, and the other 15 bits are the subsector number".
- `loadNodes` (`P_LoadNodes`): partition and boxes to fixed, children read with `r.u16()` (unsigned, or every leaf would be negative), and every child checked against the subsector or node count.

**`src/core/map/loadThings.ts`** (tested by `loadThings.test.ts`): the 10-byte thing records, plus the `MTF_EASY/NORMAL/HARD/AMBUSH` option bits from doomdata.h and `MTF_NOTSINGLE` (16), which vanilla tests as a bare literal.

**`src/core/map/Level.ts`** (tested by `Level.test.ts` and `Level.freedoom.test.ts`): `Level` is `MapGeometry` plus `segs`, `subsectors`, `nodes` and `things`. `loadLevel(wad, mapName)` runs Lesson 08's `loadGeometry`, then segs → subsectors → nodes → things, so each loader only points at things already built. It returns one object instead of setting globals, so several levels can coexist (tests now, headless agents later).

**`tools/wad-info.ts`** (tested by `wad-info.test.ts`): the map view now ends with `levelSummary`: counts, the root node (partition, each child and its box) and the player 1 start. If the map won't load, it prints the loader's error instead.

**Test helpers.** `mapBuilder.ts` now writes SEGS, SSECTORS, NODES and THINGS records, so `mapLumps` fills eight of the ten map lumps. `twoRoomMap.ts` is the `TWO_ROOM_MAP` fixture: Lesson 08's two-sector map plus a hand-made BSP (one node, two subsectors, eight segs) and two things. `bspWalk.ts#leavesFromRoot` walks the tree from the root and lists the leaves it reaches.

**Tests.** `loadBsp.test.ts` (19): record sizes, BAM widening of all four compass directions, offset conversion, seg links on both sides of a two-sided line, the `ML_TWOSIDED` quirk, `NF_SUBSECTOR` decoding, unsigned children, and every failure message. `Level.test.ts` (4): the two-room map end to end, including "the root reaches every subsector once". `Level.freedoom.test.ts` (5): counts against lump sizes, `nodes = subsectors − 1`, every leaf reached exactly once, no empty leaves, every seg in a leaf facing that leaf's sector, exactly one player 1 start.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` a seg's back sector comes from the `ML_TWOSIDED` flag**, not from the line having a second side. A line with a back side but no flag renders as a solid wall. Our Lesson 08 `Line.backsector` goes by the side instead, so on a broken map a line and its segs can disagree. Vanilla code does the same: the renderer uses the seg's version and the collision code the line's.
- **Flag but no back side:** vanilla reads `sides[-1]`, i.e. memory before the array. We throw: `linedef N is flagged two-sided but has no back side`.
- **Children are unsigned.** Every other field in these lumps is a signed short, but node children must be read as `u16`. Bit 15 is the leaf flag, which also caps vanilla maps at 32,767 nodes and 32,768 subsectors. (Later "extended nodes" formats lift this; we only read vanilla.)
- **The root is the *last* node.** The node builder writes children before their parents (post-order), so the tree is walked from `nodes[numnodes - 1]`.
- **A map with no nodes.** A map that's one convex room needs no partitions: NODES is empty and the whole map is subsector 0. Vanilla handles it by starting the walk at `numnodes - 1 = -1`, which has bit 15 set, and treating -1 as subsector 0. `wad-info` prints "no nodes" for it; the renderer will deal with it in Lesson 17.
- **The seg angle is only 16 bits precise.** The disk drops the low half of the BAM angle. It's used only for culling and lighting, never for collision, so it doesn't matter.
- **Subsector sector isn't stored.** It's derived from the first seg. That's safe only because a subsector is convex and lies entirely within one sector, which the freedoom test confirms for every seg of MAP01.
- **Load order differs slightly from vanilla.** `P_SetupLevel` loads subsectors, then nodes, then segs, and links subsectors to sectors afterwards in `P_GroupLines`. We load segs first so a subsector is complete the moment it's built. The rest of `P_GroupLines` (each sector's line list, bounding box and sound origin) comes in Lesson 10, where it needs the blockmap.
- **Node boxes are already in `BBox` order.** On disk each child box is `top, bottom, left, right`, the same order as `m_bbox.h`'s `BOXTOP..BOXRIGHT` indices, so `readBox` reads the four shorts straight through. (That's no accident: the original loads them into a `fixed_t bbox[2][4]` indexed by those constants.)
- **Things stay raw.** No fixed point and no BAM yet. `P_SpawnMapThing` (Lesson 35) does `x << FRACBITS` and `ANG45 * (angle / 45)`; note that integer division, which snaps every thing to one of eight directions.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/map/types.ts#Seg/Subsector/Node` | `seg_t`, `subsector_t`, `node_t` (r_defs.h) |
| `src/core/map/types.ts#MapThing` | `mapthing_t` (doomdata.h) |
| `src/core/map/records.ts` | `W_LumpLength(lump) / sizeof(record)` loops in every `P_Load*`; `lookup` has no original (vanilla indexes unchecked) |
| `src/core/map/loadBsp.ts#loadSegs` | `P_LoadSegs` (p_setup.c) |
| `src/core/map/loadBsp.ts#loadSubsectors` | `P_LoadSubsectors` + `ss->sector = …` in `P_GroupLines` (p_setup.c) |
| `src/core/map/loadBsp.ts#NF_SUBSECTOR` | `NF_SUBSECTOR` (doomdata.h), tested in `R_RenderBSPNode` (r_bsp.c) |
| `src/core/map/loadBsp.ts#loadNodes` | `P_LoadNodes` (p_setup.c) |
| `src/core/map/loadThings.ts#loadThings` | `P_LoadThings` (p_setup.c), without spawning |
| `src/core/map/loadThings.ts#MTF_*` | `MTF_EASY`… (doomdata.h); `MTF_NOTSINGLE` is the literal `16` in `P_SpawnMapThing` (p_mobj.c) |
| `src/core/map/Level.ts#loadLevel` | `P_SetupLevel` (p_setup.c), the parts built so far |
| `test/helpers/mapBuilder.ts` | `mapseg_t`, `mapsubsector_t`, `mapnode_t`, `mapthing_t` (doomdata.h), written instead of read |

## Try it

```sh
npm run wad-info -- freedoom2.wad MAP01                 # the observable outcome
npm test -- src/core/map/Level.freedoom.test.ts         # BSP invariants on real data
npm test -- src/core/map/loadBsp.test.ts                # layouts, quirks, errors
npm run wad-info -- freedoom1.wad E1M1                  # any other map
```

Output on freedoom2.wad (the level part, below the lump table):

```
level
  vertexes 1189 · lines 1274 · sides 2041 · sectors 211
  segs 2233 · subsectors 698 · nodes 697 · things 200

root node 696 (the last of 697)
  partition (1184,312) heading (-192,0)
  right: node 193  box x 448..1728, y 312..1600
  left:  node 695  box x -248..2176, y -1800..312

player 1 start: (-192,-192) facing 0° (east)
```

Things to notice:

- **697 nodes, 698 subsectors.** A binary tree always has one more leaf than branch points.
- **2233 segs from 2041 sides.** About 190 wall faces were cut into pieces by partition lines.
- **The root's partition heads west** (dx = −192, dy = 0), so its right-hand side is north, and the right child's box is exactly y 312..1600, everything north of y = 312. The left box is everything south. (The boxes may overlap in x, but they meet at the partition in y.)
- 200 things, but only one is the player 1 start. Most of the rest are filtered by skill flags or are monsters and items for Lesson 35.

Nothing is drawn yet, so there's no screenshot. Lesson 13's automap will draw these lines, and Lesson 17 walks this exact tree.

## Quiz (optional)

1. Why did the 1993 engine read a precomputed BSP tree from the map file instead of sorting walls by distance each frame? What did that choice cost the map designer?
   <details><summary>Answer</summary>Sorting (and splitting overlapping) walls every frame on a 386 would eat most of the frame budget. With a prebuilt tree, the engine gets a correct near-to-far order from any viewpoint with one "which side of this line am I on?" test per node. The cost: walls can't move sideways at run time (the tree would be wrong), so only floors and ceilings move; that's the "2.5D" limit. Designers also had to rerun the node builder (slow on 1993 PCs) after every edit before they could test the map.</details>
2. A line runs right across the map, and a partition crosses its middle. What appears in SEGS, and why can't the subsector just point at the whole linedef?
   <details><summary>Answer</summary>Two (or more) segs for that side of the line, one per subsector it passes through, each with its own <code>v1</code>/<code>v2</code> and an <code>offset</code> saying how far along the line it starts (so the texture still lines up). A subsector must be a convex area whose walls all lie inside it; the whole line sticks out into other areas, so the renderer would draw part of it at the wrong time in the near-to-far order.</details>
3. Node children are read as unsigned 16-bit numbers. What would go wrong if we read them signed like every other field, and what limit does bit 15 impose?
   <details><summary>Answer</summary>Every leaf child (bit 15 set) would come out negative: <code>0x8005</code> would be −32763. A check like <code>child &amp; 0x8000</code> still works on the bits in C, but in JS any "index into nodes" or "subsector number" arithmetic would go wrong, and range checks would misfire. Because bit 15 is a flag, only 15 bits remain for the number, so a vanilla map can have at most 32,768 subsectors (and nodes). Big modern maps need "extended" node formats for this reason.</details>
4. A subsector record stores only `numsegs` and `firstseg`. How does the engine know which sector (floor height, light) it belongs to, and why is that safe?
   <details><summary>Answer</summary>From its first seg: <code>segs[firstline].sidedef.sector</code> (set in <code>P_GroupLines</code>). It's safe because the node builder makes every subsector convex and keeps cutting until each leaf lies inside a single sector, so every one of its segs faces the same sector, and any of them would give the same answer. Our freedoom test checks that every seg agrees.</details>
5. A PWAD has a line with two sidedefs but the `ML_TWOSIDED` flag is missing. What does the player see in vanilla, and why might the player still not be able to walk through it?
   <details><summary>Answer</summary><code>P_LoadSegs</code> gives the line's segs no back sector (it goes by the flag), so the renderer treats it as a one-sided solid wall and draws the middle texture across it: you can't see through. Collision, though, uses the line's own back side (via <code>sidenum[1]</code>), so whether you can walk through depends on that and on <code>ML_BLOCKING</code>. Different subsystems reading different "facts" is the reason the quirk exists, and why we copy it instead of "fixing" it.</details>

## Further reading

- *The Unofficial Doom Specs*, section 4 (SEGS, SSECTORS, NODES, THINGS)
- Doom Wiki: [Node](https://doomwiki.org/wiki/Node), [Seg](https://doomwiki.org/wiki/Seg), [Subsector](https://doomwiki.org/wiki/Subsector), [Thing](https://doomwiki.org/wiki/Thing), [Node builder](https://doomwiki.org/wiki/Node_builder)
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the BSP chapter
- linuxdoom-1.10: `doomdata.h` (`mapseg_t`, `mapsubsector_t`, `mapnode_t`, `mapthing_t`), `r_defs.h` (`seg_t`, `subsector_t`, `node_t`), `p_setup.c`

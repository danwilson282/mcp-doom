# Lessons 08 & 09 walkthrough: one small two-room map

A worked example of Lesson 08 (geometry lumps) and Lesson 09 (BSP lumps + things), traced through the smallest map that has a real BSP tree.

## The simple room: two halves with a step between them

Everything below uses one tiny map, the `TWO_ROOM_MAP` test fixture (`test/helpers/twoRoomMap.ts`). It's a 256×128 box split down the middle. The east half's floor is 24 units higher, so there's a single step at x = 128.

```
 y=128  v5 ─────── v4 ─────── v3
        │           ↑           │
        │  sector 0 ┆ sector 1  │     sector 0: floor 0,  ceiling 128
        │  floor 0  ┆ floor 24  │     sector 1: floor 24, ceiling 128
        │   ☺ P1    ┆   👹       │
 y=0    v0 ─────── v1 ─────── v2
       x=0        x=128      x=256
```

**One-line answer:** Lesson 08 reads the floor plan (corners, walls, wall faces, rooms). Lesson 09 reads the drawing order a tool worked out in advance (the BSP tree) and the list of things placed in the map.

---

## Lesson 08: the floor plan

### The problem it solves

On disk, a map is four flat tables that point at each other by row number, like a database with foreign keys. The renderer touches every visible wall 35 times a second. On a 386 you can't afford to repeat "line 6 → sidedef 6 → sector 1" through raw bytes every time. So `P_SetupLevel` resolves every reference **once** at load time, into real links between objects. It also converts every coordinate to 16.16 fixed point (whole number in the top 16 bits, fraction in the bottom 16).

### Step 1: VERTEXES (4 bytes each: x, y)

There are 6 corners. Vertex 1 is `(128, 0)`, stored as `80 00 00 00` (little-endian 16-bit numbers). `loadVertexes` widens it at once:

```ts
x: toFixed(r.i16()),   // 128 → 128 << 16 = 0x0080_0000
```

### Step 2: SECTORS (26 bytes each)

| # | floor | ceiling | meaning |
|---|---|---|---|
| 0 | 0 | 128 | west room |
| 1 | 24 | 128 | east room, one step up |

Heights also become fixed point (`24 → 0x18_0000`).

### Step 3: SIDEDEFS (30 bytes each): the wall faces

A sidedef is one face of a wall: its textures plus **which sector you're standing in when you look at it**. There are 8: one for each of the 6 outer walls, and two for the middle line (one face per room).

| side | sector | textures | which face |
|---|---|---|---|
| 0–5 | 0 or 1 | mid `STARTAN3` | the outer walls |
| 6 | 1 | none | the middle line, seen from the east |
| 7 | 0 | bottom `STEP1` | the middle line, seen from the west |

Why does only side 7 have a texture? Stand in the west room (floor 0) and look east: you see a 24-unit face of step rising to the east floor. That's the **lower** texture. From the east you look *down* at the lower floor, so there's no step face to draw. The middle texture is `-` (none) on both sides, so you can see through.

`loadSideDefs` resolves the first link: `sector: lookup(sectors, r.i16(), …)` (`src/core/map/loadGeometry.ts:69`).

### Step 4: LINEDEFS (14 bytes each): the walls

Look closely at line 6, the step. Its raw bytes:

```
01 00 | 04 00 | 04 00 | 00 00   | 00 00 | 06 00    | 07 00
v1=1  | v2=4  | flags=| special | tag   | right=6  | left=7
              | TWOSIDED
```

An outer wall such as line 0 has `FF FF` as its left side. Read as a signed 16-bit number that's −1, meaning "no back: solid wall with void behind it".

**The right-hand rule:** stand on v1, face v2, and the **front** (sidenum[0]) is on your right. For line 6 you stand at (128,0) and face north to (128,128), so east is on your right: side 6, sector 1 ✓. The outer walls run **clockwise** (line 0 goes v1→v0 heading west, with north/inside on its right), so the room is always in front.

What `loadLineDefs` builds for line 6 (`src/core/map/loadGeometry.ts:85-119`):

```mermaid
flowchart LR
  L6["Line 6<br/>dx = 0, dy = 128·2¹⁶<br/>slopetype = VERTICAL<br/>bbox = top 128, bottom 0, left 128, right 128"]
  V1["Vertex 1 (128,0)"]
  V4["Vertex 4 (128,128)"]
  S6["Side 6 (no textures)"]
  S7["Side 7 (bottom STEP1)"]
  SEC1["Sector 1 floor 24"]
  SEC0["Sector 0 floor 0"]
  L6 -- v1 --> V1
  L6 -- v2 --> V4
  L6 -. "sidenum[0]" .-> S6 --> SEC1
  L6 -. "sidenum[1]" .-> S7 --> SEC0
  L6 == frontsector ==> SEC1
  L6 == backsector ==> SEC0
```

The precomputed extras:

- **`dx`, `dy`**: the wall's direction (`v2 − v1`), used constantly by collision.
- **`slopetype`**: `dx = 0` means VERTICAL. Collision can then answer "which side of this wall is that box on?" with a single comparison and no multiply. That mattered on a CPU without floating-point hardware.
- **`bbox`**: the smallest box around the wall. It's a cheap "can't possibly touch" check.
- **`frontsector` / `backsector`**: a shortcut past the sidedef. Line 0's `backsector` is `null`.

### Load order

The loaders run vertexes → sectors → sidedefs → linedefs. Each one only points at things that already exist, much like restoring parent tables before child tables.

---

## Lesson 09: the pre-computed drawing order (BSP)

### The problem it solves

To draw a 3D view you need the walls **in near-to-far order** from wherever you stand. Sorting walls every frame was too slow in 1993. So an offline **node builder** (run by the map author) cuts the map in half with a line, then cuts each half again, until every piece is **convex**. Convex means no wall in a piece can hide another wall in the same piece. The game only walks the saved tree, at the cost of one "which side am I on?" test per node.

For our room, one cut is enough. The cut runs right along line 6:

```mermaid
flowchart TB
  N0["node 0 (root)<br/>partition from (128,0), direction (0,128): heading north"]
  SS0["subsector 0 = east room (sector 1)<br/>segs 0..3"]
  SS1["subsector 1 = west room (sector 0)<br/>segs 4..7"]
  N0 -- "children[0] = 0x8000 (right/east)" --> SS0
  N0 -- "children[1] = 0x8001 (left/west)" --> SS1
```

### SEGS (12 bytes): wall pieces inside one leaf

A seg is the part of **one side** of a linedef that lies inside one subsector. There are 8 segs:

| seg | v1→v2 | disk angle | BAM after `<<16` | linedef | side | leaf |
|---|---|---|---|---|---|---|
| 0 | v2→v1 | −0x8000 | 0x80000000 (west) | 1 | 0 | east |
| 1 | v3→v2 | −0x4000 | 0xC0000000 (south) | 2 | 0 | east |
| 2 | v4→v3 | 0 | 0 (east) | 3 | 0 | east |
| **3** | **v1→v4** | 0x4000 | 0x40000000 (north) | **6** | **0** | east |
| 4 | v1→v0 | −0x8000 | west | 0 | 0 | west |
| 5 | v5→v4 | 0 | east | 4 | 0 | west |
| 6 | v0→v5 | 0x4000 | north | 5 | 0 | west |
| **7** | **v4→v1** | −0x4000 | south | **6** | **1** | west |

Things to notice:

- **Line 6 becomes two segs**, one per face. Seg 7 runs *backwards* (v4→v1, heading south), so the right-hand rule still holds: facing south, west is on your right, which is the west room.
- **The angle is stored at half precision.** `(r.i16() << 16) >>> 0` puts the 16 stored bits back on top as a full 32-bit binary angle (BAM). For example, −0x4000 becomes 0xC0000000, which is 270°.
- **Back sector comes from the flag** (`src/core/map/loadBsp.ts:47`). Line 6 has `ML_TWOSIDED`, so seg 3 gets `frontsector = sector 1` and `backsector = sector 0`, and seg 7 gets the reverse.
- **`offset` is 0 everywhere here**, because no wall was cut. *What if* the builder had cut horizontally at y = 64 instead? The west wall (line 5, v0→v5) would split into two segs: (0,0)→(0,64) with offset 0, and (0,64)→(0,128) with **offset 64**. The offset tells the renderer to start the texture 64 pixels in, so the two pieces line up seamlessly.

### SSECTORS (4 bytes): the leaves

`{numsegs: 4, firstseg: 0}` and `{numsegs: 4, firstseg: 4}`. That's all the disk stores. The **sector isn't stored**. `loadSubsectors` takes it from the first seg: `segs[0].sidedef.sector` = sector 1 (`src/core/map/loadBsp.ts:82`). This is safe because a leaf always lies inside a single sector.

### NODES (28 bytes): the branch points

```
x=128 y=0 | dx=0 dy=128 | box0: top 128 bot 0 left 128 right 256 | box1: top 128 bot 0 left 0 right 128 | 0x8000 | 0x8001
```

- The partition is "a point plus a direction". Right of it (east) is child 0.
- **Bit 15 (`0x8000`) means "this child is a leaf"**, and the remaining bits are the subsector number. `0x8001` is subsector 1. That's why children are read **unsigned** (`r.u16()`): read signed, 0x8001 would be −32767.
- **The root is the last node.** Here there's only one, node 0. In freedoom2 MAP01 it's node 696 of 697.
- The child boxes let the renderer skip a whole half of the map when its box is off-screen (Lesson 17+).

**Preview of Lesson 17**, walking this tree for the player at (64,64): the point is west of the north-heading partition, so it's on the **left** side. Draw the near child (subsector 1, the west room) first, then the far child (the east room). The order is correct and nothing was sorted.

### THINGS (10 bytes)

| x, y | angle | type | options |
|---|---|---|---|
| 64, 64 | 90 (north) | 1 = player 1 start | 0 |
| 192, 64 | 180 (west) | 3004 = a monster | `4\|8` = hard skill only + ambush |

These stay as raw numbers for now. Lesson 35 spawns them.

---

## In the original

| Ours | linuxdoom |
|---|---|
| `loadVertexes/Sectors/SideDefs/LineDefs` (`src/core/map/loadGeometry.ts`) | `P_LoadVertexes`… `P_LoadLineDefs` (p_setup.c) |
| `loadSegs`, `loadSubsectors`, `loadNodes` (`src/core/map/loadBsp.ts`) | `P_LoadSegs`, `P_LoadSubsectors` (+ `P_GroupLines`), `P_LoadNodes` |
| `loadLevel` (`src/core/map/Level.ts`) | `P_SetupLevel` |
| `lookup()` bounds checks | none: vanilla follows bad indexes without checking and crashes later |

## Web-dev analogy

The lumps are **normalised SQL tables**, and loading is like an ORM eager-loading every relation into one object graph. The BSP is a **precomputed index** built offline. Where the analogy breaks down: a database index helps with any query, but the BSP only answers "near-to-far order from a point", and only for walls that never move.

## Gotchas

- **Wall direction is meaningful.** Draw a wall counter-clockwise and its "front" faces the void.
- **The flag and the back side are separate facts.** The renderer (segs) trusts `ML_TWOSIDED`, while collision (lines) trusts `sidenum[1]`.
- **A single convex room has zero nodes.** Lesson 08's one-room test map (4 vertexes, 4 lines, 4 sides, 1 sector) would have an empty NODES lump, and the whole map is subsector 0.

## Try it

```sh
npm test -- src/core/map/Level.test.ts        # loads this exact two-room map end to end
npm run wad-info -- freedoom2.wad MAP01       # the same structures at real scale (697 nodes, 2233 segs)
```

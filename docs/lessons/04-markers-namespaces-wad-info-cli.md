# Lesson 04: Markers, namespaces & the `wad-info` CLI

**Goal:** List every map in a WAD and the contents of each namespace (sprites, flats, patches) from a CLI.
**Branch:** lesson/04-markers-namespaces-wad-info-cli · **Date:** 2026-12-17

## Observable outcome

`npm run wad-info -- wads/freedoom2.wad` prints the WAD's header, its 32 maps (`MAP01`–`MAP32`) and how many lumps sit in each namespace (sprites, patches, flats). `npm run wad-info -- freedoom2.wad MAP01` lists MAP01's ten data lumps with their sizes, and `npm run wad-info -- freedoom2.wad PLAYPAL` hexdumps a lump. `/wad-inspect` now works.

## Key concepts

- **Marker lumps:** zero-byte lumps whose only information is their *name* and their *position* in the directory. They are bookmarks, not data.
- **Map markers:** `E1M1` (Doom 1 style) or `MAP01` (Doom 2 style) is followed by exactly ten lumps in a fixed order: THINGS, LINEDEFS, SIDEDEFS, VERTEXES, SEGS, SSECTORS, NODES, SECTORS, REJECT, BLOCKMAP. The engine finds the marker by name and then reaches each data lump by *offset* (`marker + ML_THINGS`, …), never by name. Every map has a lump called `THINGS`, so the name alone would be ambiguous.
- **Namespace ranges:** `S_START…S_END` (sprites) and `F_START…F_END` (flats) bracket groups of lumps. The engine treats "every lump between these two markers" as a numbered array (`firstflat`, `numflats`). `P_START…P_END` brackets wall patches, but vanilla never reads those markers: patches are found by name through `PNAMES`.
- **Sub-markers:** `F1_START`/`F1_END` and friends nest inside a range. They're left over from id's tools. Vanilla doesn't skip them, so they count as (empty) flats.
- **IWAD vs PWAD in practice:** a PWAD's maps replace the IWAD's thanks to last-match-wins. A PWAD's `F_START`/`F_END` *also* win, which in vanilla hides every IWAD flat. That is why old PWADs with new flats had to be merged with a tool before they'd work.

## The problem

Lesson 03 gave us a flat list of named byte ranges. But some things the engine needs aren't "one lump":

- A **map** is ten lumps. Their names (`THINGS`, `LINEDEFS`, …) repeat for every map in the WAD, so you can't ask for "MAP07's LINEDEFS" by name.
- **Flats and sprites** are hundreds of lumps that the renderer wants to address by *number*. In 1993, `R_InitFlats` ran once at startup and turned "the lumps between `F_START` and `F_END`" into a range `firstflat … firstflat + numflats`. After that a flat is just `firstflat + n`, an integer add rather than a name search through ~2,000 directory entries (a linear `strncmp` scan on a 386, every frame, would be ruinous).

The WAD format has no folders, no type field and no manifest. So id used **order**: a zero-byte marker lump says "a map starts here" or "flats start here". It costs 16 bytes of directory and no data. Web-dev analogy: HTML comment markers like `<!-- start:sprites -->…<!-- end:sprites -->` in a flat file, or a JSON array where the first element is a type tag and the next ten are positional fields.

## The idea

A map in the directory, with each data lump reached by offset from the marker:

```
 lump#   name       size    how the engine reaches it
 ─────   ────────   ─────   ─────────────────────────────────────
   0     MAP01          0   W_GetNumForName("MAP01")   → lumpnum
   1     THINGS      2000   lumpnum + ML_THINGS   (1)
   2     LINEDEFS   17836   lumpnum + ML_LINEDEFS (2)
   3     SIDEDEFS   61230   lumpnum + ML_SIDEDEFS (3)
   …     …              …   …
  10     BLOCKMAP    6304   lumpnum + ML_BLOCKMAP (10)
  11     MAP02          0   the next map's marker
```

```mermaid
flowchart LR
  dir["Lump directory<br/>(Lesson 03)"] --> maps["listMaps<br/>marker named ExMy / MAPxx<br/>followed by THINGS"]
  dir --> ml["getMapLumps('MAP01')<br/>marker + 1 … marker + 10<br/>checked against ML_ order"]
  dir --> ns["lumpsBetween('F_START', 'F_END')<br/>index range between markers"]
  maps --> cli["tools/wad-info.ts<br/>summary · map · lump hexdump"]
  ml --> cli
  ns --> cli
```

Why a PWAD's flat markers hide the IWAD's flats (last match wins, from Lesson 03, applied to markers):

```mermaid
sequenceDiagram
  participant R as R_InitFlats
  participant W as Combined directory
  Note over W: IWAD: F_START · FLOOR0_1 … · F_END<br/>PWAD: F_START · MYFLAT · F_END
  R->>W: W_GetNumForName("F_START")
  W-->>R: the PWAD's F_START (last match)
  R->>W: W_GetNumForName("F_END")
  W-->>R: the PWAD's F_END
  Note over R: numflats = 1 (just MYFLAT)<br/>every IWAD flat is now outside the range
```

## Plan

- [x] 1. `isMapName` + `listMaps(wad)`: find map markers (`ExMy` / `MAPxx` followed by `THINGS`) in a synthetic WAD
- [x] 2. `Wad#lumpData(index)` + `getMapLumps(wad, map)`: the ten lumps by offset (`ML_*`), with a clear error when the order is wrong
- [x] 3. `lumpsBetween(wad, start, end)`: the index range between two markers, sub-markers included, last match wins
- [x] 4. `tools/wad-info.ts`: summary, map and lump (hexdump) views, tested on a synthetic WAD; `npm run wad-info`
- [x] 5. Real-WAD test on freedoom2 (32 maps, namespace counts) and run the CLI

## What we built

**`src/core/wad/namespaces.ts`** (tested by `namespaces.test.ts`, synthetic WADs, and `namespaces.freedoom.test.ts`, the real WAD):

- `isMapName(name)` matches `E[1-9]M[1-9]` or `MAP\d\d`. The engine itself never searches for maps: `G_DoLoadLevel` → `P_SetupLevel` *builds* the name from the episode and map numbers. Listing maps is a tool's job.
- `listMaps(wad)` returns a map-named marker **followed by THINGS**, in directory order, each listed once (a `Set` keeps insertion order). The THINGS check rules out ordinary lumps that just have a map-shaped name.
- `MAP_LUMP_ORDER` is the `ML_*` enum as an `as const` tuple, so `MapLumpName` is a union of the ten literal names:

  ```ts
  export const MAP_LUMP_ORDER = ['THINGS', 'LINEDEFS', /* … */ 'BLOCKMAP'] as const; // ML_THINGS = 1 …
  ```
- `getMapLumps(wad, map)` returns `{ name, marker, lumps }`. The marker is found **by name** (last match wins) and the ten data lumps **by offset**, after checking each name:

  ```ts
  const marker = wad.findLumpIndex(name);          // by name
  const actual = wad.lumps[marker + offset]?.name; // by position: marker + ML_x
  if (actual !== expected) throw new Error(`… should be ${expected} but is ${actual ?? 'missing'}`);
  ```
  It returns lump *numbers*. Lessons 08–10 read the bytes with `wad.lumpData(map.lumps.VERTEXES)`, exactly as `P_LoadVertexes(lumpnum + ML_VERTEXES)` does.
- `lumpsBetween(wad, start, end)` returns the lump numbers strictly between two markers. It's a plain range with no filtering, like `R_InitFlats`'s `firstflat … lastflat`. It throws if a marker is missing or the two are the wrong way round.
- `NAMESPACES` lists sprites (`S_`), patches (`P_`) and flats (`F_`), the table the CLI walks.

**`src/core/wad/Wad.ts`** gains `lumpData(index)`, our `W_CacheLumpNum`: a zero-copy view by lump *number*, which is needed because map lumps and flats are found by position. `getLump(name)` is now `findLumpIndex` + `lumpData`, the same composition as `W_GetNumForName` + `W_CacheLumpNum`. Tested in `Wad.test.ts`.

**`tools/wad-info.ts`** (tested by `tools/wad-info.test.ts`) is the CLI, `npm run wad-info -- <wad> [lump|map]`:

- `wadInfo(wad, label, query?)` is a **pure function returning a string**, so the tests call it directly. It dispatches to the summary (header, maps eight per line, namespace counts with sub-markers noted), the map view (ML offset, lump number, size, file offset), or the lump view (position, namespace, a note if several lumps share the name, and a hexdump).
- `hexdump(bytes, max = 256)` uses the `hexdump -C` layout: offset, two groups of 8 hex bytes, then printable ASCII.
- `main()` is the only part that touches Node. It resolves the path (or `wads/<name>`), reads the file into a fresh `ArrayBuffer`, prints, and sets `process.exitCode = 1` on errors. It runs only when the file is executed, not when imported (`import.meta.url === pathToFileURL(process.argv[1]).href`, the ESM version of `require.main === module`).
- `package.json` gets `"wad-info": "tsx tools/wad-info.ts"`.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` sub-markers count as flats.** `R_InitFlats` takes every lump between `F_START` and `F_END`, so `F1_START`, `F1_END`, `F2_START`, … become 0-byte "flats". freedoom2 has 246 lumps in the range, 6 of them sub-markers. They're harmless because no sector ever names them.
- **`// VANILLA QUIRK:` a PWAD's markers replace the whole range.** The markers are found last-match-wins, so a PWAD with its own `F_START…F_END` makes *only* its own flats visible. Every IWAD floor then fails with `R_FlatNumForName: … not found`. That is why tools like DeuSF existed to merge PWAD flats and sprites into the IWAD. (Boom-era source ports fixed this by merging namespaces. We stay vanilla for now.)
- **`P_START`/`P_END` are never read by vanilla.** Wall patches are found by name through `PNAMES` (Lesson 23). The markers only exist because id's tools wrote them.
- **The engine trusts map order; we don't.** Vanilla's `P_SetupLevel` assumes `marker + 1` is THINGS. A scrambled map gets parsed as the wrong kind of data. `getMapLumps` checks all ten names and names the first one that's wrong.
- **"Followed by THINGS" is a tool heuristic,** not an engine rule. It's good enough for listing the maps in a WAD, and the engine never needs it.
- **A marker's `filepos` means nothing.** `wad-info F1_START` prints an offset, but no bytes live there.
- **A lowercase `map01` is still unreachable** (Lesson 03's quirk), so `listMaps` won't list it either: `isMapName` is case-sensitive, like the directory comparison.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/wad/namespaces.ts#getMapLumps` | lump arithmetic at the top of `P_SetupLevel` (p_setup.c) |
| `MAP_LUMP_ORDER` / `MapLumpName` | `ML_LABEL … ML_BLOCKMAP` enum (doomdata.h) |
| `lumpsBetween(wad, 'F_START', 'F_END')` | `firstflat`/`lastflat`/`numflats` in `R_InitFlats` (r_data.c) |
| `lumpsBetween(wad, 'S_START', 'S_END')` | `firstspritelump`/`lastspritelump` in `R_InitSpriteLumps` (r_data.c) |
| `isMapName` | the `"E%dM%d"` / `"map%02i"` names built in `P_SetupLevel` |
| `listMaps` | none in the engine (level editors and launchers) |
| `Wad#lumpData` | `W_CacheLumpNum` (w_wad.c) |
| `tools/wad-info.ts` | none in the engine (DeuTex, `wadinfo` utilities of the era) |

## Try it

```
$ npm run wad-info -- wads/freedoom2.wad
freedoom2.wad
  type       IWAD
  lumps      3610
  directory  at offset 28729988 (0x1b66284)

maps (32)
  MAP01 MAP02 MAP03 MAP04 MAP05 MAP06 MAP07 MAP08
  MAP09 MAP10 MAP11 MAP12 MAP13 MAP14 MAP15 MAP16
  MAP17 MAP18 MAP19 MAP20 MAP21 MAP22 MAP23 MAP24
  MAP25 MAP26 MAP27 MAP28 MAP29 MAP30 MAP31 MAP32

namespaces
  sprites  S_START…S_END    1350 lumps
  patches  P_START…P_END    1058 lumps (6 sub-markers)
  flats    F_START…F_END     246 lumps (6 sub-markers)
```

```
$ npm run wad-info -- freedoom2.wad MAP01
MAP01: marker at lump 0
  ML   lump  name             size  offset
   1      1  THINGS     2000 bytes  12
   2      2  LINEDEFS  17836 bytes  2012
   3      3  SIDEDEFS  61230 bytes  19848
   4      4  VERTEXES   4756 bytes  81080
   5      5  SEGS      26796 bytes  85836
   6      6  SSECTORS   2792 bytes  112632
   7      7  NODES     19516 bytes  115424
   8      8  SECTORS    5486 bytes  134940
   9      9  REJECT     5566 bytes  140428
  10     10  BLOCKMAP   6304 bytes  145996
```

```
$ npm run wad-info -- freedoom2.wad PLAYPAL
PLAYPAL: lump 352 of 3610 · 10752 bytes at offset 9059884
  namespace: none

00000000  00 00 00 1f 17 0b 17 0f  07 4b 4b 4b ff ff ff 1b  |.........KKK....|
00000010  1b 1b 13 13 13 0b 0b 0b  07 07 07 2f 37 1f 23 2b  |.........../7.#+|
…
```

- Bodies follow each other with no gaps: MAP01's THINGS starts at 12 (right after the header) and each lump starts where the previous one ends.
- 246 flats − 6 sub-markers = 240 real flats, each exactly 4,096 bytes (64 × 64), which `namespaces.freedoom.test.ts` checks.
- `/wad-inspect freedoom2.wad MAP01` now runs this tool and explains the output.
- Tests: `npm test -- src/core/wad tools`. Experiment: change the `+ 1` in `getMapLumps`'s `const offset = i + 1` to `+ 0` and see which tests fail and why.

## Quiz

1. Every map in a WAD has a lump named `LINEDEFS`. How does `P_SetupLevel` get *MAP07's* LINEDEFS, and what would go wrong if it looked it up by name instead?
   <details><summary>Answer</summary>It looks up only the marker by name (`W_GetNumForName("MAP07")`) and reaches the data lump by offset: `lumpnum + ML_LINEDEFS`, which is marker + 2. A name lookup for `LINEDEFS` would scan backwards and return the *last* LINEDEFS in the WAD, which belongs to MAP32 (or a PWAD's map). So every level would load the last map's lines with the first map's things.</details>
2. A PWAD replaces `MAP01` by shipping its own `MAP01` marker and ten lumps. Why does the engine use *all ten* of the PWAD's lumps, and never mix the PWAD's THINGS with the IWAD's LINEDEFS?
   <details><summary>Answer</summary>The marker lookup is last-match-wins, so it returns the PWAD's `MAP01`, which comes later in the combined directory. The ten data lumps are then reached by offset from *that* marker, and they're the ten entries right after it in the PWAD's own part of the directory. The IWAD's lumps are never considered, because no name search is involved after the marker.</details>
3. In 1994 a PWAD adds one new floor texture between its own `F_START` and `F_END`. Under vanilla rules, what happens when you load it, and why?
   <details><summary>Answer</summary>`R_InitFlats` finds `F_START` and `F_END` by name, and last match wins, so it gets the PWAD's pair. The flat range is now just the PWAD's one flat. Every IWAD flat lies outside it, so the first sector that names an IWAD flat fails with "R_FlatNumForName: … not found". The fix at the time was to merge the flats into a single range with a tool such as DeuSF. Later source ports merge namespaces themselves.</details>
4. Why did the original turn "the lumps between F_START and F_END" into a `firstflat` number plus an index, rather than just looking flats up by name each time they're drawn?
   <details><summary>Answer</summary>A name lookup is a linear scan with string compares over ~2,000–3,000 directory entries. Doing that for every visible floor and ceiling every frame on a 386 would be far too slow. Resolving names to numbers once at load time means the renderer only ever does an integer add (`firstflat + n`), and animated flats become a simple translation table (`flattranslation`). Web analogy: building a `Map` or an array index once instead of calling `Array.find` in a render loop.</details>
5. `freedoom2.wad` reports 246 lumps in the flat range, but only 240 are real flats. What are the other six, and why don't they break anything even though vanilla counts them?
   <details><summary>Answer</summary>They're the 0-byte sub-markers `F1_START/F1_END`, `F2_…` and `F3_…` that id's tools nested inside the range. Vanilla's range is unfiltered, so they get flat numbers. But a sector only uses a flat it names in its SECTORS entry, and no sector names `F1_START`, so the renderer never tries to draw one.</details>

## Further reading

- *The Unofficial Doom Specs*, §1 (the directory) and §4 (map lumps).
- Doom Wiki: [WAD](https://doomwiki.org/wiki/WAD), [Map data format](https://doomwiki.org/wiki/Map_format), [Flat](https://doomwiki.org/wiki/Flat), [Sprite](https://doomwiki.org/wiki/Sprite).
- linuxdoom-1.10: `p_setup.c` (`P_SetupLevel`), `doomdata.h` (`ML_*`), `r_data.c` (`R_InitFlats`, `R_InitSpriteLumps`), `r_things.c` (`R_InitSpriteDefs`).

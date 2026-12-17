# Lesson 03: WAD header & directory

**Goal:** Parse a WAD into a lump directory and fetch any lump's bytes by name.
**Branch:** lesson/03-wad-header-directory · **Date:** 2026-12-17

## Observable outcome

`npm test -- Wad.freedoom` runs a real-WAD test that prints freedoom2.wad's header (type, lump count, directory offset), then fetches `PLAYPAL` by name and prints its size (10,752 bytes). If `wads/freedoom2.wad` is missing, the test skips and says so.

## Key concepts

- **The 12-byte header:** a 4-character magic (`IWAD` or `PWAD`), `numlumps` (i32) and `infotableofs` (i32), which is the byte offset of the directory. The header tells you where the table of contents is, and nothing else.
- **The directory:** `numlumps` entries of 16 bytes each: `filepos` (i32), `size` (i32) and `name` (8-byte name). It usually sits at the *end* of the file, so a tool can append lumps and then rewrite the directory once.
- **A lump** is just a named byte range. It has no type field and no compression. What a lump *means* comes from its name, or from where it sits in the directory (Lesson 04).
- **Last match wins:** the lookup searches the directory from the end backwards. When a PWAD is loaded after the IWAD, its `PLAYPAL` or `MAP01` comes later and therefore replaces the IWAD's. This is how all classic modding works.
- **Case-insensitive names:** `W_CheckNumForName` upper-cases the name you ask for, so `getLump('playpal')` finds `PLAYPAL`.

## The problem

In 1993 a WAD was about 11–14 MB, and the machine had 4–8 MB of RAM, so the engine couldn't load the whole file. At startup `W_AddFile` read only the **header and directory** (a few tens of KB) into memory. Later, `W_CacheLumpNum` read a single lump from disk when it was needed, into the zone allocator's cache, where it could be purged when memory got tight.

So the format is built around one idea: **a small index at a known place that points into a big blob.** One seek finds the directory, and each lump is then one more seek plus one read. Web-dev analogy: it's a zip file's central directory, or an HTTP range request against a byte-indexed archive.

We hold the whole WAD in an `ArrayBuffer` (memory is cheap now). We keep the same structure anyway: parse the directory once, and hand out **zero-copy views** of lumps (Lesson 02's `slice`) instead of copies.

## The idea

The file layout:

```
offset 0                12                                   infotableofs
       ┌────────────────┬──────────────────────────────────────┬───────────────────────────┐
       │ header (12 B)  │ lump data (any order, any alignment) │ directory: numlumps × 16 B │
       └────────────────┴──────────────────────────────────────┴───────────────────────────┘

header:     0: "IWAD"/"PWAD" (4 ASCII)   4: numlumps (i32)   8: infotableofs (i32)
dir entry:  0: filepos (i32)             4: size (i32)       8: name (8 B, \0-padded)
```

```mermaid
flowchart LR
  buf["ArrayBuffer<br/>(whole WAD)"] --> hdr["read header<br/>magic · numlumps · infotableofs"]
  hdr -->|"seek(infotableofs)"| dir["read numlumps × 16-byte<br/>directory entries"]
  dir --> lumps["lumps: LumpInfo[]<br/>{name, filepos, size}"]
  lumps --> find["findLumpIndex(name)<br/>upper-case, scan backwards"]
  find -->|"index"| get["getLump(name)<br/>→ zero-copy view of bytes"]
```

Why "last match wins" lets a PWAD override the IWAD:

```mermaid
sequenceDiagram
  participant G as Game code
  participant W as Lump directory
  Note over W: [0] PLAYPAL (IWAD)<br/>…<br/>[2918] MAP01 (IWAD)<br/>[2919] MAP01 (PWAD, appended)
  G->>W: findLumpIndex("map01")
  W->>W: upper-case → "MAP01"
  W->>W: scan from the last entry backwards
  W-->>G: 2919 (the PWAD's copy)
```

## Plan

- [x] 1. `test/helpers/wadBuilder.ts`: build a synthetic WAD from `{name, data}[]` (and test the bytes it produces)
- [x] 2. `Wad.fromBuffer`: parse and validate the header (`IWAD`/`PWAD`, sensible `numlumps`/`infotableofs`)
- [x] 3. Parse the directory into `lumps`, and round-trip synthetic WADs
- [x] 4. `findLumpIndex(name, from?)`: case-insensitive, last match wins; `getLump` returns a zero-copy view or a clear error
- [x] 5. Real-WAD test (`describeIfWad('freedoom2.wad')`): print the header and the size of `PLAYPAL`

## What we built

**`test/helpers/wadBuilder.ts`** (tested by `wadBuilder.test.ts`) has `buildWad([{name, data?}], {type?})`. It writes the bodies and the directory into two `BinaryWriter`s, then concatenates `header + bodies + directory`:

```ts
directory.i32(HEADER_SIZE + bodies.length) // filepos: where this body is about to land
         .i32(data.length).name8(name);
```

`infotableofs` is only known after every body has been written, which is why real WAD tools put the directory at the end. Omitting `data` gives a zero-size marker lump.

**`src/core/wad/Wad.ts`** (tested by `Wad.test.ts`, 18 synthetic tests, and `Wad.freedoom.test.ts`, the real WAD):

- `Wad.fromBuffer(buffer)` is our `W_AddFile`. `readHeader` checks the magic is exactly `IWAD` or `PWAD`. After that check TypeScript has narrowed `magic` to the `WadType` union. It then validates that `infotableofs + numlumps × 16` lies inside the file. `readDirectory` seeks to `infotableofs` and reads `numlumps` × (`i32 filepos`, `i32 size`, `name8`), rejecting any entry whose bytes fall outside the file. Validating once at load time means no later call can produce an out-of-range view.
- `header: WadHeader` holds `{ type, numlumps, infotableofs }`. `lumps: readonly LumpInfo[]` holds `{ name, filepos, size }` in file order, and the array index is the lump number.
- `findLumpIndex(name, from?)` is our `W_CheckNumForName`. It truncates the query to 8 characters, upper-cases it and scans **backwards** from `from` (inclusive, by default the last lump). It returns `-1` when nothing matches.

  ```ts
  const wanted = name.slice(0, 8).toUpperCase();
  for (let i = Math.min(from, this.lumps.length - 1); i >= 0; i--)
    if (this.lumps[i]!.name === wanted) return i;
  ```
- `getLump(name)` is our `W_GetNumForName` + `W_CacheLumpNum`. It throws `Wad: lump "X" not found`, or returns `new Uint8Array(buffer, filepos, size)`: a zero-copy window, with no alignment issue because the elements are single bytes.

**`src/core/wad/index.ts`** now also exports `Wad`, `LumpInfo`, `WadHeader` and `WadType`.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` only the query is upper-cased.** `W_AddFile` copies directory names verbatim, and `W_CheckNumForName` upper-cases just the name you pass in. A lump stored as `lower` can never be found. We reproduce this so a PWAD behaves here exactly as it does in vanilla.
- **`// VANILLA QUIRK:` queries are truncated to 8 characters** (`strncpy(name8, name, 8)`), so `TEXTURE1_EXTRA` finds `TEXTURE1`.
- **The magic is case-sensitive.** `iwad` is rejected, just as `strncmp` rejects it.
- **IWAD vs PWAD barely matters to the parser.** Both have the same layout. Vanilla used the type mainly to decide whether to show the "modified game" warning.
- **Marker lumps have `size 0` and a meaningless `filepos`.** Only their position in the directory carries information (Lesson 04).
- **Duplicates are normal, not an error.** Last match wins, and `findLumpIndex(name, found - 1)` reaches the copy that was overridden.
- **Node `Buffer`s can be windows on a shared pool.** Passing `buf.buffer` from `readFileSync` could hand core extra bytes at the wrong offsets, so the test copies into a fresh `ArrayBuffer` first (`new Uint8Array(readFileSync(p)).buffer`).
- **The original trusted the file.** A truncated WAD in C read past the end of the buffer. We throw a precise error at load time instead.
- **Don't write into `getLump`'s result.** It is the WAD's memory.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `Wad.fromBuffer` | `W_AddFile` (w_wad.c) |
| `Wad#findLumpIndex` | `W_CheckNumForName` (w_wad.c) |
| `Wad#getLump` | `W_GetNumForName` + `W_CacheLumpNum` (w_wad.c) |
| `LumpInfo` | `lumpinfo_t` / `filelump_t` (w_wad.h) |
| `WadHeader` | `wadinfo_t` (w_wad.h) |
| "Wad: … doesn't have IWAD or PWAD id" | `I_Error` in `W_AddFile` |
| "Wad: lump "X" not found" | `I_Error ("W_GetNumForName: %s not found!")` |
| `test/helpers/wadBuilder.ts` | none in the engine (external tools such as DeuTex) |

## Try it

`npm test -- Wad.freedoom` (needs `wads/freedoom2.wad`, from Freedoom v0.13.0):

```
freedoom2.wad
  type          IWAD
  numlumps      3610
  infotableofs  28729988 (0x1b66284)
  PLAYPAL       lump #352, 10752 bytes
                = 14 palettes × 256 colours × 3 bytes (RGB)
```

Check the arithmetic: 28,729,988 + 3,610 × 16 = 28,787,748, which is the exact file size. The directory is the last thing in the file. The second test fetches all 3,610 lumps by name.

- `npm test -- src/core/wad test/helpers` runs all the WAD and builder tests.
- Experiment: in `findLumpIndex`, change the loop to run forwards (`for (let i = 0; …; i++)`). Which test fails, and what would that mean for a PWAD that replaces `MAP01`?
- Experiment: remove `.toUpperCase()` and see which tests break.

## Quiz

1. Why does a WAD put its directory at the **end** of the file and store its offset in the header, instead of putting the directory right after the header?
   <details><summary>Answer</summary>The directory holds every lump's `filepos`, which isn't known until the bodies have been written. With the directory at the end, a tool can stream the bodies out and then write the directory once, patching just the 4-byte `infotableofs` in the header. It also means adding a lump only needs the new body appended and a new directory written, with no need to shift every existing lump. The engine doesn't care where the directory is, because it seeks straight to `infotableofs`.</details>
2. You load `freedoom2.wad` and then a PWAD that contains its own `MAP01` and `PLAYPAL`. How does the engine end up using the PWAD's versions without any special "override" code? What would happen if `findLumpIndex` searched forwards?
   <details><summary>Answer</summary>`W_AddFile` appends each file's directory to one combined list, so the PWAD's entries come after the IWAD's. The lookup scans from the end backwards, so it reaches the PWAD's copy first ("last match wins", like a later CSS rule). Searching forwards, the IWAD's lumps would always win and PWADs couldn't replace anything. That's the end of classic modding.</details>
3. A hand-made PWAD has a lump named `mymap01` (lowercase) in its directory. What does `findLumpIndex('MYMAP01')` return, and why do we deliberately keep that behaviour?
   <details><summary>Answer</summary>It returns -1. Vanilla upper-cases only the *query*, and directory names are compared exactly as stored, so a lowercase directory name never matches anything. We keep it because the project's goal is fidelity: a WAD that loads here should behave as it does in the original. Silently "fixing" it would make our engine accept WADs that vanilla rejects (and could change which copy wins).</details>
4. Why does `getLump` return a `Uint8Array` view rather than a copy, and what was the 1993 equivalent?
   <details><summary>Answer</summary>A view is free: no allocation and no copying of a 28 MB file's worth of lumps. In 1993 `W_CacheLumpNum` read a lump from disk into the zone allocator once and handed back a pointer to it, without copying it again, and the zone could purge it later when memory was tight. Our view plays the same role: a pointer to the bytes. The catch is the same too: writing into it changes the WAD for everyone.</details>
5. A downloaded WAD is truncated halfway through. What does our loader do, and what would the original have done?
   <details><summary>Answer</summary>The header still claims the directory is at `infotableofs`, but that offset is now past the end of the file. Our `readHeader` checks `infotableofs + numlumps × 16 ≤ file length` and throws "directory … does not fit in the file". (A directory entry pointing past the end is caught by the per-lump check.) The original trusted the numbers, so `read()`/`lseek` returned short or garbage data, and the engine would crash or render garbage much later, far from the real cause.</details>

## Further reading

- *The Unofficial Doom Specs*, §1: the WAD file and its directory.
- Doom Wiki: [IWAD](https://doomwiki.org/wiki/IWAD) and [PWAD](https://doomwiki.org/wiki/PWAD), on how IWADs and PWADs combine.
- Doom Wiki: [WAD](https://doomwiki.org/wiki/WAD) (the "Header" and "Directory" sections).
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the WAD and zone memory chapters.
- linuxdoom-1.10 `w_wad.c`: `W_AddFile`, `W_CheckNumForName`, `W_GetNumForName`, `W_CacheLumpNum`.

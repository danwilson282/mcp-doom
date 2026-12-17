# Lesson 02: Reading binary data in JS

**Goal:** A `BinaryReader` that reads little-endian integers and fixed-length ASCII names from an `ArrayBuffer`.
**Branch:** lesson/02-reading-binary-data-in-js · **Date:** 2026-12-17

## The problem

In 1993 C, loading part of a WAD took one line: `read(handle, &header, sizeof(header))`. The bytes on disk *are* the struct in memory. The file is little-endian and so is the 386, so `header.infotableofs` just works, with no parsing, copying or decoding. With 4 MB of RAM and no cycles to spare, that was exactly what id wanted. The `LONG()`/`SHORT()` macros in `m_swap.h`, wrapped around every field read, compiled to nothing on x86. They only did real work in ports to big-endian machines (NeXT, Mac).

JS has no structs and no pointer casting, and a `number` has no memory layout. We have to state every field explicitly: offset, width, signedness and byte order.

## The idea

### Key concepts

- **`ArrayBuffer`** is raw, opaque bytes. You can't read it directly.
- **Typed arrays** (`Uint8Array`, `Int16Array`, …) are a lens with *one* element type, the *host's* byte order, and alignment rules (`new Int16Array(buf, 1)` throws). They're good for homogeneous data and bad for file formats.
- **`DataView`** reads any type at any byte offset with explicit endianness. This is the file-format tool. **Its default is big-endian**, so every WAD read must pass `littleEndian = true`.
- **Little-endian** means the least significant byte comes first. 10752 = `0x00002A00` is stored as `00 2A 00 00`.
- **Signed vs unsigned:** the same two bytes `00 FC` are −1024 as `i16` (two's complement) and 64512 as `u16`. The format decides which one is right. The bytes don't tell you.
- **8-byte names** are ASCII, padded with `\0` if shorter, with **no** terminator if exactly 8 characters long. The field is always 8 bytes, and the string ends at the first `\0`.

```mermaid
flowchart LR
  file["WAD bytes<br/>(ArrayBuffer)"] --> reader["BinaryReader<br/>(DataView + cursor)"]
  reader -->|"u8 / i16 / u16 / i32 / u32"| nums["JS numbers"]
  reader -->|"name8"| names["JS strings"]
  reader -->|"slice(len)"| sub["new BinaryReader<br/>over a sub-range<br/>(zero-copy)"]
  writer["BinaryWriter<br/>(test helper)"] -->|"builds fixtures"| file
```

The cursor during a read of one 16-byte directory-entry-shaped record:

```
offset:  0  1  2  3   4  5  6  7   8  9  A  B  C  D  E  F
bytes:  0C 00 00 00  00 2A 00 00  50 4C 41 59 50 41 4C 00
        └── i32 ──┘  └── i32 ──┘  └──────── name8 ───────┘
         filepos=12   size=10752   "PLAYPAL"  (\0 pad)
cursor: 0 ─────────▶ 4 ─────────▶ 8 ────────────────────▶ 16
```

Web-dev analogy: `BinaryReader` is a `DataView` plus a cursor, like a stream reader that remembers its position. `slice` is `Uint8Array.subarray` (a view), **not** `ArrayBuffer.slice` (a copy).

## What we built

**`src/core/wad/BinaryReader.ts`** is a cursor over a `DataView`.

- `u8/i16/u16/i32/u32` each call `advance(size)` (bounds-check, move the cursor, return the start) and then `view.getX(start, true)`. The `true` is the whole endianness story.
- `name8()` always consumes 8 bytes, then builds the string byte by byte until the first `\0`. It uses `String.fromCharCode` because `TextDecoder` is a Web/Node API, not ECMAScript, so `tsconfig.core.json` rejects it.
- `seek(offset)` jumps to an absolute position (0 to `length` inclusive).
- `slice(length)` returns a new reader over the next `length` bytes and moves past them. It's built with `new DataView(buffer, byteOffset + start, length)`: zero-copy, and the sub-reader physically can't read outside its window.
- Errors are `RangeError`s that name the read size, offset and length, for example `cannot read 4 bytes at offset 2 (length 3)`. A failed read doesn't move the cursor.
- `view` is typed `DataView<ArrayBuffer>`. Since TS 5.7 a bare `DataView` means `DataView<ArrayBufferLike>`, and `.buffer` might then be a `SharedArrayBuffer`.

**`test/helpers/BinaryWriter.ts`** is the mirror, for building fixtures, with chainable calls: `new BinaryWriter().i32(12).i32(10752).name8('PLAYPAL').toArrayBuffer()`. Unlike `DataView.setInt16`, which silently wraps 32768 to −32768, it range-checks every value and rejects names that are too long or not ASCII. A fixture that lies about its contents makes for baffling failures.

**Tests**
- `BinaryReader.test.ts` (19): endianness, `i16`/`u16` of the same bytes, 32-bit extremes, unaligned reads, `name8` padding/unterminated/junk/empty/case, `seek`, `slice` windowing and sharing, bounds errors and cursor safety.
- `test/helpers/BinaryWriter.test.ts` (7): byte layout, range checks, a writer→reader round trip at every type's extremes.
- `BinaryReader.hexdump.test.ts` (1): the observable outcome below.

## Observable outcome

`npm test -- BinaryReader.hexdump` prints (and asserts) this:

```
Lesson 02 fixture (30 bytes):
offset  bytes                    decoded
0000    FF FF                    i16     -1   u16 65535
0002    00 80                    i16 -32768   u16 32768
0004    00 FC                    i16  -1024   u16 64512
0006    00 2A 00 00              i32       10752   u32      10752
000a    FF FF FF FF              i32          -1   u32 4294967295
000e    50 4C 41 59 50 41 4C 00  name8 "PLAYPAL"
0016    54 45 58 54 55 52 45 31  name8 "TEXTURE1"
```

## Gotchas & vanilla quirks

- **`DataView` is big-endian by default.** If you forget `true`, a `filepos` of 12 (`0C 00 00 00`) reads as 201,326,592.
- **Typed arrays need alignment.** Lumps start at arbitrary byte offsets, often odd ones, so `new Int16Array(wad, filepos)` can throw. Typed arrays also use host byte order, which isn't guaranteed.
- **`ArrayBuffer.slice` copies, `subarray`/`DataView` windows don't.** We want windows.
- **Names may have junk after the `\0`.** Stop at the first null, but still consume 8 bytes.
- **An 8-character name has no terminator.** Never search for a `\0` past byte 8.
- **Name case is not the reader's job.** `W_CheckNumForName` upper-cases at lookup time (Lesson 03).
- **The original had no bounds checks.** A bad `filepos` read whatever memory was there. Ours throws a clear `RangeError`.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `BinaryReader#i16/u16/i32/u32` (with `littleEndian = true`) | `SHORT()` / `LONG()` macros, `SwapSHORT`/`SwapLONG` (m_swap.h, m_swap.c) |
| Reading fields one by one | `read()` into `wadinfo_t` / `filelump_t` structs (w_wad.c, `W_AddFile`) |
| `BinaryReader#name8` | `char name[8]` fields, compared with `strncmp(…, 8)` / `strncpy` |
| `BinaryReader#slice` | `W_CacheLumpNum` returning a pointer into the lump's bytes (w_wad.c) |
| `BinaryWriter` | none in the engine. WAD *writers* were external tools (DEU, DeuTex, …) |

## Try it

- `npm test -- BinaryReader.hexdump` prints the annotated dump.
- `npm test -- src/core/wad test/helpers` runs all the reader and writer tests.
- Experiment: delete one `true` in `BinaryReader.ts` and rerun. Watch which tests break and what values appear.

## Quiz

1. You forget the `true` (little-endian) when reading a directory entry's `filepos`, whose bytes are `0C 00 00 00`. What number comes back, and what would you probably see go wrong next?
   <details><summary>Answer</summary>Read big-endian, the bytes give 0x0C000000 = 201,326,592. The next step would `seek` there or slice a lump at that offset, which is far past the end of any WAD, so our reader throws a `RangeError` ("cannot seek…"/"cannot read…"). In unchecked C on a big-endian port without `LONG()`, it would read garbage memory or crash.</details>
2. A vertex's x is stored as `00 FC`. What do `i16` and `u16` give, and what would the map look like if the loader used `u16` for vertex coordinates?
   <details><summary>Answer</summary>`i16` gives −1024 and `u16` gives 64512. Every negative coordinate would jump about 65,536 units in the positive direction, so the west and south parts of the map would be torn away and flung far off, with huge lines stretched across the map. The format says coordinates are signed, so `i16` is correct. The bytes alone can't tell you.</details>
3. Why does `name8()` always move the cursor 8 bytes, even when the name is `"SKY1"` and the rest is `\0`?
   <details><summary>Answer</summary>The name is a fixed 8-byte field in a fixed-size record (a 16-byte directory entry, a 26-byte texture-patch record, …). Stopping at the `\0` would leave the cursor in the middle of the padding, and every following field and record would be misread. The string ends at the null, but the field doesn't.</details>
4. A lump starts at byte 4093 of the WAD. Why not just do `new Int16Array(wadBuffer, 4093, count)` to read it as 16-bit values?
   <details><summary>Answer</summary>Typed arrays need their byte offset to be a multiple of the element size, so 4093 is odd and the constructor throws `RangeError`. Even when the offset is aligned, typed arrays use the *host* byte order, not the file's. `DataView` has neither limitation, so it's the right tool for formats with arbitrary offsets and a fixed endianness.</details>
5. `slice()` doesn't copy. What does that buy us, and what's the one behaviour you have to keep in mind because of it?
   <details><summary>Answer</summary>It saves memory and time. A WAD has thousands of lumps, and copying each one would duplicate the file (the same reason `W_CacheLumpNum` returned a pointer). It also gives a hard window, so a lump parser can't read into the next lump. The catch is that the slice shares the parent's bytes: if anything writes to the underlying buffer, every view sees the change. Our readers only read, so it's safe, but never mutate a WAD buffer you've sliced.</details>

## Further reading

- MDN: [`DataView`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/DataView), [Typed arrays](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Typed_arrays) (especially the endianness section).
- *The Unofficial Doom Specs*, §1 (WAD file structure) and the "conventions" notes on short/long integers.
- Doom Wiki: [WAD](https://doomwiki.org/wiki/WAD), the "Header" and "Directory" sections (the next lesson).
- linuxdoom-1.10: `m_swap.h` / `m_swap.c`, and `W_AddFile` in `w_wad.c`.

# Lesson 02: Reading binary data in JS

**Goal:** A `BinaryReader` that reads little-endian integers and fixed-length ASCII names from an `ArrayBuffer`.
**Branch:** lesson/02-reading-binary-data-in-js · **Date:** 2026-12-17

## The problem

_TODO: why the original could `memcpy` structs, and why JS can't._

## The idea

### Key concepts

- `ArrayBuffer` (raw bytes) vs typed arrays (one fixed element type, platform endianness) vs `DataView` (any type, any offset, explicit endianness).
- Little-endian: the least significant byte comes first.
- Signed vs unsigned: the same two bytes are `0xFFFF` = 65535 as `u16` and −1 as `i16`.
- 8-byte names: ASCII, padded with `\0` if shorter, with **no** terminator if exactly 8 chars.

```mermaid
flowchart LR
  file["WAD bytes<br/>(ArrayBuffer)"] --> reader["BinaryReader<br/>(DataView + cursor)"]
  reader -->|"u8 / i16 / u16 / i32 / u32"| nums["JS numbers"]
  reader -->|"name8"| names["JS strings"]
  reader -->|"slice(len)"| sub["new BinaryReader<br/>over a sub-range"]
  writer["BinaryWriter<br/>(test helper)"] -->|"builds fixtures"| file
```

_TODO: byte-layout diagram._

## What we built

_TODO_

## Observable outcome

A test prints an annotated hex dump of a fixture: each byte range next to the value `BinaryReader` decoded from it, with `i16` and `u16` of the same bytes side by side.

_TODO: paste the output._

## Gotchas & vanilla quirks

_TODO_

## Original engine cross-reference

_TODO_

## Try it

_TODO_

## Quiz

_TODO_

## Further reading

_TODO_

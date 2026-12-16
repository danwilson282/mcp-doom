---
name: wad-inspect
description: Inspect a WAD file's contents (lump directory, maps, namespaces, a specific lump or map's structure) using the project's wad-info CLI, and explain what the data means. Use when debugging WAD parsing, map loading, or asset lookup in the MCP-Doom engine.
argument-hint: "<wad-file> [lump-name | map-name]"
---

# /wad-inspect: look inside a WAD

Arguments: `$ARGUMENTS`, as `<wad> [lump|map]`. A bare filename resolves to `wads/<file>`. If no WAD is given, list `wads/*.wad` and use `freedoom2.wad` if present.

## 1. Check the tool exists

The CLI `tools/wad-info.ts` is built in **Lesson 04** (and extended in Lesson 09 for map summaries).
- If it doesn't exist yet: say so. If Lesson 03's `Wad` class exists, you may run a one-off read-only script via `npx tsx -e` with it to list the directory. Otherwise explain the 12-byte header and 16-byte directory layout and read the header with `xxd -l 12 <wad>` plus the directory with `xxd -s <infotableofs> -l 160 <wad>`. Never modify the WAD.
- If the WAD file is missing: point to `wads/README.md`.

## 2. Run

- No second argument: `npm run wad-info -- <wad>` (summary: type, lump count, maps, namespace counts).
- Map name (`MAP01`, `E1M1`): `npm run wad-info -- <wad> <MAP>` (lump sizes and record counts, and once Lesson 09 is done, a level summary).
- Lump name: `npm run wad-info -- <wad> <LUMP>` (size, offset, namespace, hexdump, decoded view where supported).

## 3. Explain what you see

Don't just paste the output. Interpret it in the context of the current lesson:
- Record counts derived from sizes (e.g. LINEDEFS size ÷ 14 = linedef count), and whether they make sense.
- What namespace the lump is in and what reads it (which `src/core` module and original function).
- Anything surprising (zero-length markers, duplicates where a PWAD overrides an IWAD, odd sizes) and why it happens.

If this was used for debugging, finish with what the data implies about the bug.

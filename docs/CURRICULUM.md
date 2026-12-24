# MCP-Doom curriculum: building a WAD-format engine from scratch

This is the full build journey: **96 lessons in 16 phases** (0–15). Each lesson has **one distinct goal** and introduces **one primary concept**. Lessons are deliberately small. If one grows during teaching, it gets split (`24a`, `24b`) and this file is updated.

## How a lesson works

1. `/lesson`: the agent creates `lesson/NN-slug` from `main` and **first writes the framework of `docs/lessons/NN-slug.md`**: the goal, key concepts, Mermaid diagrams, the observable outcome and a step plan. The detail is filled in as the lesson goes.
2. The agent recaps the previous lesson and explains the concept (why, then how), then builds it **test-first** in small, explained increments: a failing colocated `*.test.ts`, then the code that makes it pass.
3. The agent **demonstrates the observable outcome** (command output, a browser view, a Playwright screenshot saved into the notes) and fills in the rest of the notes.
4. `/quiz`: every lesson ends with 3–5 comprehension questions, asked one at a time and graded.
5. `/finish-lesson`: checks pass, PROGRESS is updated, and the branch is merged.

Conventions throughout: tests are colocated (`foo.ts` → `foo.test.ts`), no TypeScript `any`, Mermaid for diagrams, and Playwright screenshots (📸 below) for anything drawn on screen.

## Lesson template

Every lesson below uses these fields:

- **Goal**: one sentence. The single outcome of the lesson.
- **Concepts**: what you'll understand afterwards.
- **You'll build**: the files and modules created or changed.
- **Tests**: how we prove it works.
- **Observable outcome**: what you can run, see or hear at the end. 📸 means the lesson's Playwright spec saves a screenshot into the notes.
- **Done when**: concrete, checkable exit criteria.
- **Original refs**: the matching original engine functions and files (linuxdoom-1.10), for cross-referencing.
- **Size**: S (≈30–45 min) or M (≈45–90 min).

## Phase overview

| Phase | Lessons | Outcome |
|---|---|---|
| 0. Setup & orientation | 00–01 | Tooling works; you know the engine's shape |
| 1. The WAD file | 02–04 | Read any WAD's directory; `wad-info` CLI |
| 2. Engine maths | 05–07 | Fixed point, binary angles, trig tables, deterministic RNG |
| 3. Map data | 08–10 | Full level parsed into typed structures |
| 4. Pixels on screen | 11–15 | Browser shell, palettes, automap, game loop, a moving player |
| 5. BSP | 16–17 | Understand and traverse the BSP tree |
| 6. Walls | 18–25 | Textured, lit, occluded 3D walls |
| 7. Floors, ceilings, sky | 26–28 | Visplanes, flats, sky |
| 8. Sprites | 29–31 | Things drawn correctly in the world |
| 9. Moving through the world | 32–34 | Collision, sliding, steps, gravity |
| 10. Things that think | 35–40 | Thinkers, state machines, doors, lifts, pickups |
| 11. Combat | 41–48c | Weapons, monster AI, damage, level flow |
| 12. UI, audio & polish | 49–56 | HUD, menus, wipes, sound, music |
| 13. Capstone & hand-off | 57–58 | Demo playback, headless runner for MCP |
| 14. Agents play (MCP) | 59–70 | An AI agent plays over MCP while you watch; replay, video, score |
| 15. In the browser (WebMCP) | 71 | The same tools from a static page |

---

## Phase 0: Setup & orientation

### Lesson 00: Tooling & project skeleton
- **Goal:** A strict TypeScript ESM project where `npm run check` runs a passing typecheck, Jest test and Playwright test.
- **Concepts:** Why the engine core is DOM-free; how `tsconfig.core.json` (no DOM lib) enforces that at compile time; Jest with ts-jest ESM; Playwright's `webServer` with Vite; serving `wads/` through a small Vite plugin.
- **You'll build:** `package.json` scripts (`dev`, `test`, `test:e2e`, `typecheck`, `check`), `"type": "module"`, licence → GPL-2.0-or-later; `tsconfig.json` + `tsconfig.core.json`; `jest.config.ts`; `playwright.config.ts`; `vite.config.ts` (with `/wads/` middleware); the folder skeleton from CLAUDE.md; `test/helpers/describeIfWad.ts`; `src/core/architecture.test.ts` (core must not import platform/DOM/Node). Rename `master` → `main`.
- **Tests:** A trivial unit test, the architecture test, and a Playwright test that loads the blank page.
- **Observable outcome:** `npm run check` prints green for typecheck, Jest and Playwright, and `npm run dev` serves the blank shell page.
- **Done when:** `npm run check` is green; adding `document` to a core file fails typecheck; `describeIfWad` skips with a message when `wads/` is empty.
- **Original refs:** none (modern tooling).
- **Size:** M

### Lesson 01: The big picture
- **Goal:** Be able to sketch, from memory, how one frame and one tic flow through the engine.
- **Concepts:** The main loop (`D_DoomLoop`): input → ticcmds → `G_Ticker` (playsim) → `D_Display` (render) → blit. Sim vs render separation. Module prefixes: `W_` wad, `R_` render, `P_` play, `G_` game, `S_` sound, `M_` misc, `I_` system, `HU_`/`ST_`/`AM_`/`WI_`/`F_` UI. How those prefixes map to our `src/core/*` folders. What a WAD is and why id split the engine from the data.
- **You'll build:** `docs/architecture.md` (diagram of the frame/tic flow and module map) and typed placeholder `index.ts` files per core module, each with a header comment describing its future responsibility.
- **Tests:** none new (the architecture test still passes).
- **Observable outcome:** `docs/architecture.md` renders the tic/frame loop and the module dependency graph as Mermaid diagrams on GitHub.
- **Done when:** The quiz shows you can explain tic vs frame and name which module owns collision, rendering and lump lookup.
- **Original refs:** `d_main.c` (`D_DoomLoop`, `D_Display`), `g_game.c` (`G_Ticker`), `d_net.c` (`TryRunTics`).
- **Size:** S

---

## Phase 1: The WAD file

### Lesson 02: Reading binary data in JS
- **Goal:** A `BinaryReader` that reads little-endian integers and fixed-length ASCII names from an `ArrayBuffer`.
- **Concepts:** `ArrayBuffer` vs typed arrays vs `DataView`; endianness; signed vs unsigned (`int16`, `uint16`, `int32`); null-padded 8-byte names; why the original just `memcpy`'d structs, and why we can't.
- **You'll build:** `src/core/wad/BinaryReader.ts` (`u8`, `i16`, `u16`, `i32`, `u32`, `name8`, `seek`, `slice`) and `test/helpers/BinaryWriter.ts` (its mirror, for building test fixtures).
- **Tests:** Round-trip writer → reader; negative int16s; names with and without null padding; bounds errors.
- **Observable outcome:** A test prints an annotated hex dump of a fixture: each byte range next to the value `BinaryReader` decoded from it (`i16` vs `u16` of the same bytes side by side).
- **Done when:** All reader methods are tested, including edge cases.
- **Original refs:** `w_wad.c` struct reads, `SHORT()`/`LONG()` endian macros in `m_swap.h`.
- **Size:** S

### Lesson 03: WAD header & directory
- **Goal:** Parse a WAD into a lump directory and fetch any lump's bytes by name.
- **Concepts:** The 12-byte header (`IWAD`/`PWAD`, `numlumps`, `infotableofs`); 16-byte directory entries (`filepos`, `size`, `name`); last-match-wins lookup (how PWADs override IWADs); case-insensitive names.
- **You'll build:** `src/core/wad/Wad.ts` (`Wad.fromBuffer`, `lumps`, `getLump(name)`, `findLumpIndex(name, from?)`) and `test/helpers/wadBuilder.ts` (builds synthetic WADs from `{name, data}` lists).
- **Tests:** Synthetic WAD round-trips; duplicate names resolve to the last one; missing lumps return `undefined`/throw clearly; `describeIfWad` lists the lump count of freedoom2.wad.
- **Observable outcome:** A real-WAD test prints freedoom2.wad's header (type, lump count, directory offset) and fetches `PLAYPAL` by name, printing its size (10,752 bytes).
- **Done when:** Any lump in a real WAD can be fetched by name.
- **Original refs:** `w_wad.c`: `W_AddFile`, `W_CheckNumForName`, `W_GetNumForName`, `W_CacheLumpNum`.
- **Size:** S

### Lesson 04: Markers, namespaces & the `wad-info` CLI
- **Goal:** List every map in a WAD and the contents of each namespace (sprites, flats, patches) from a CLI.
- **Concepts:** Zero-length marker lumps; map markers (`E1M1` / `MAP01`) followed by a fixed lump order (THINGS, LINEDEFS, SIDEDEFS, VERTEXES, SEGS, SSECTORS, NODES, SECTORS, REJECT, BLOCKMAP); `S_START/S_END`, `F_START/F_END`, `P_START/P_END` ranges; IWAD vs PWAD in practice.
- **You'll build:** `src/core/wad/namespaces.ts` (`listMaps`, `getMapLumps(mapName)`, `lumpsBetween(start, end)`) and `tools/wad-info.ts` (`npm run wad-info -- <wad> [lump|map]`: summary, maps, namespace counts, a hexdump of a lump).
- **Tests:** A synthetic WAD with markers; a map lump set in the correct order; a real-WAD test for freedoom2 maps.
- **Observable outcome:** `npm run wad-info -- wads/freedoom2.wad` prints the map list and namespace counts in the terminal.
- **Done when:** `npm run wad-info -- wads/freedoom2.wad` prints maps and namespace counts, and `/wad-inspect` works.
- **Original refs:** `p_setup.c` (`P_SetupLevel` lump offsets, `ML_*` enum), `r_data.c` (`R_InitFlats`, `R_InitSpriteLumps` using `firstflat`/`firstspritelump`).
- **Size:** M

---

## Phase 2: Engine maths

### Lesson 05: 16.16 fixed-point numbers
- **Goal:** Correct `FixedMul`/`FixedDiv` that exactly match the original's integer results, with no precision loss in JS.
- **Concepts:** Why fixed point existed (no FPU; integer ALU is fast); `FRACBITS = 16`, `FRACUNIT = 65536`; int32 wraparound via `| 0`; why `a * b` is unsafe in JS (above 2^53); computing the high 32 bits of a 64-bit product by splitting into 16-bit halves; `FixedDiv` overflow guard (`(abs(a) >> 14) >= abs(b)`); arithmetic `>>` vs logical `>>>`.
- **You'll build:** `src/core/math/fixed.ts` (`FRACBITS`, `FRACUNIT`, `toFixed`, `fromFixed` (debug only), `FixedMul`, `FixedDiv`, `fixedToString`).
- **Tests:** A table of known results (including negatives, overflow cases and `MININT`/`MAXINT`); property test comparing against a `BigInt` reference implementation over random inputs.
- **Observable outcome:** A test prints a table of `FixedMul`/`FixedDiv` results (hex, decimal, naive float product), including a pair where the naive product loses precision and ours doesn't.
- **Done when:** `FixedMul` matches the BigInt reference for 100k seeded random pairs.
- **Original refs:** `m_fixed.c`, `m_fixed.h` (`FixedMul`, `FixedDiv`, `FixedDiv2`).
- **Size:** M

### Lesson 06: Binary angles (BAM) & trig tables
- **Goal:** Angles as 32-bit unsigned ints, with table-driven sine, cosine, tangent and `R_PointToAngle`.
- **Concepts:** BAM: the full circle is 2^32 and wraps for free; `ANG90`, `ANG180`; `ANGLETOFINESHIFT` (32-bit angle → 8192-entry "fine" index); `finesine` (10240 entries, so `finecosine` is a view offset by a quarter turn); `finetangent`; `tantoangle` and the octant trick in `R_PointToAngle`; why tables instead of `Math.sin`.
- **You'll build:** `src/core/math/angle.ts` (constants, `angleAdd`, `toFineIndex`) and `src/core/math/tables.ts` (canonical tables ported with attribution; a generator script to show how they *could* be made, plus a diff against canonical); `pointToAngle(x, y)`.
- **Tests:** Known table values; `finecosine[i] === finesine[i + 2048]`; `pointToAngle` in all 8 octants; wraparound arithmetic.
- **Observable outcome:** A test prints `pointToAngle` for one point in each of the 8 octants (point, BAM hex, degrees), plus `finesine` at the four cardinal angles.
- **Done when:** `pointToAngle` returns the canonical value for points in every octant.
- **Original refs:** `tables.c`/`tables.h` (`finesine`, `finetangent`, `tantoangle`, `SlopeDiv`), `r_main.c` (`R_PointToAngle`, `R_PointToAngle2`).
- **Size:** M

### Lesson 07: The deterministic RNG table
- **Goal:** Reproducible randomness with separate sim and cosmetic streams.
- **Concepts:** Why a 256-byte table rather than a PRNG (speed and reproducibility); `P_Random` (sim, affects demo sync) vs `M_Random` (menus, wipes; must not affect sim); index reset on level start; the "seed" is just the index; why this makes demos and future agent replays possible.
- **You'll build:** `src/core/math/random.ts` (`Random` class with `pRandom()`, `mRandom()`, `clear()`, `state` getter/setter for snapshots).
- **Tests:** First N values match the canonical sequence; the streams are independent; snapshot and restore reproduce the same sequence.
- **Observable outcome:** A test prints the first 16 `P_Random` values, then restores a snapshot and prints the same 16 again.
- **Done when:** Core has a single RNG source and the architecture test bans `Math.random` in `src/core`.
- **Original refs:** `m_random.c` (`rndtable`, `P_Random`, `M_Random`, `M_ClearRandom`).
- **Size:** S

---

## Phase 3: Map data

### Lesson 08: Geometry lumps: vertexes, linedefs, sidedefs, sectors
- **Goal:** Parse a map's geometry into typed structures with cross-references resolved.
- **Concepts:** A map is 2D with heights per sector ("2.5D"). VERTEXES (4 bytes); LINEDEFS (14 bytes: v1, v2, flags, special, tag, right and left sidedef, where `0xFFFF` means none); SIDEDEFS (30 bytes: offsets, upper/lower/middle texture names, sector); SECTORS (26 bytes: floor/ceiling heights, flats, light, special, tag). One-sided vs two-sided lines. Line flags (`ML_BLOCKING`, `ML_TWOSIDED`, `ML_DONTPEGTOP`…). Converting map units to fixed point at load.
- **You'll build:** `src/core/map/types.ts` and `src/core/map/loadGeometry.ts` (lines get `frontSector`/`backSector` refs, `dx`/`dy`, `slopeType`, `bbox`).
- **Tests:** A synthetic one-room map (4 verts, 4 lines, 4 sides, 1 sector) parsed exactly; a two-sector map with a two-sided line; freedoom2 MAP01 counts.
- **Observable outcome:** A real-WAD test prints MAP01's lump counts and its first few linedefs with their resolved front and back sectors.
- **Done when:** MAP01 loads with all line → side → sector references valid.
- **Original refs:** `p_setup.c` (`P_LoadVertexes`, `P_LoadLineDefs`, `P_LoadSideDefs`, `P_LoadSectors`), `doomdata.h`, `r_defs.h`.
- **Size:** M

### Lesson 09: BSP lumps: segs, subsectors, nodes (+ things)
- **Goal:** Parse the precomputed BSP data and the thing list, and understand what each structure represents.
- **Concepts:** The node builder ran *offline*: what it outputs and why. SEGS (12 bytes: pieces of linedefs split by partitions, with angle and offset); SSECTORS (4 bytes: a convex region = a run of segs); NODES (28 bytes: partition line, two child bounding boxes, children where bit 15 `NF_SUBSECTOR` marks a leaf); THINGS (10 bytes: x, y, angle, type, flags). Each subsector's sector is found through its first seg.
- **You'll build:** `src/core/map/loadBsp.ts`, `src/core/map/loadThings.ts` and `src/core/map/Level.ts` (`loadLevel(wad, mapName)` assembling everything so far).
- **Tests:** A synthetic two-subsector map with one node; leaf-flag decoding; freedoom2 MAP01 node, subsector and seg counts; every subsector has ≥1 seg.
- **Observable outcome:** `npm run wad-info -- wads/freedoom2.wad MAP01` prints a full level summary (counts of every structure, the root node, the player start).
- **Done when:** `loadLevel` returns a complete level object and `wad-info <wad> MAP01` prints a level summary.
- **Original refs:** `p_setup.c` (`P_LoadSegs`, `P_LoadSubsectors`, `P_LoadNodes`, `P_LoadThings`, `P_GroupLines`).
- **Size:** M

### Lesson 10: BLOCKMAP & REJECT
- **Goal:** Parse the two acceleration structures and be able to explain what questions they answer quickly.
- **Concepts:** BLOCKMAP: a 128×128-unit grid; header (`originx`, `originy`, `columns`, `rows`) plus per-block offsets; line lists (start with 0, end with `-1`). Used for "which lines and things are near me?". REJECT: a sectors×sectors bit matrix for "can sector A possibly see sector B?", used for sight early-out. Mapping a world position to a block.
- **You'll build:** `src/core/map/loadBlockmap.ts` (`blockAt(x, y)`, `linesInBlock(bx, by)`) and `src/core/map/loadReject.ts` (`canPossiblySee(s1, s2)`); add both to `Level`.
- **Tests:** A synthetic blockmap with known contents; position → block maths including negative coords; reject bit indexing; a real map's blockmap covers every linedef.
- **Observable outcome:** A test prints an ASCII density grid of MAP01's blockmap (lines per block) and lists the lines in the player start's block.
- **Done when:** For any point in MAP01, you can list its nearby lines via the blockmap.
- **Original refs:** `p_setup.c` (`P_LoadBlockMap`, reject loading), `p_maputl.c` (`P_BlockLinesIterator`), `p_sight.c`.
- **Size:** S

---

## Phase 4: Pixels on screen

### Lesson 11: The browser shell & framebuffer
- **Goal:** A 320×200 palette-index framebuffer in core, drawn to a scaled canvas in the browser.
- **Concepts:** Mode 13h: 320×200, 256 colours, 1 byte per pixel; why core writes palette *indices* (not RGBA); converting to `ImageData` with a precomputed `Uint32Array` palette; integer scaling with `image-rendering: pixelated`; the 1.2 pixel aspect ratio of the original; loading a WAD in the browser (`fetch('/wads/…')`, with drag-and-drop as a fallback); the `window.__mcpDoom` test hook.
- **You'll build:** `src/core/render/Framebuffer.ts` (`width`, `height`, `pixels: Uint8Array`, `clear`, `fillRect`, `hash()`), `src/platform/browser/main.ts`, `index.html`, `src/platform/browser/blit.ts` and `src/platform/browser/debugHook.ts`.
- **Tests:** Unit tests for `Framebuffer` ops and the hash; Playwright: page loads, the canvas exists, and a test pattern's framebuffer hash matches.
- **Observable outcome:** 📸 `npm run dev` shows a crisp, scaled test pattern; the Playwright spec saves it as a screenshot in the notes.
- **Done when:** `npm run dev` shows a test pattern scaled crisply, and Playwright asserts its hash.
- **Original refs:** `v_video.c` (`screens[]`), `i_video.c` (`I_FinishUpdate`).
- **Size:** M

### Lesson 12: PLAYPAL & COLORMAP
- **Goal:** Render a WAD's real palette and light tables, and understand how lighting is "just a lookup".
- **Concepts:** PLAYPAL: 14 palettes × 256 RGB triplets (normal, damage reds, pickup yellows, radiation suit green); COLORMAP: 34 × 256 index remaps (32 light levels, invulnerability, all-black). Lighting in 1993 meant remapping indices, not maths per pixel. Palette switching as a full-screen effect.
- **You'll build:** `src/core/render/palette.ts` (`loadPlaypal`, `loadColormap`) and `src/core/render/debugViews.ts` (`drawPaletteSwatch`, `drawColormapGrid`); a browser view toggle.
- **Tests:** Lump sizes validated; synthetic palette → RGBA conversion; a colormap 0 identity-ish check on real data; Playwright hash of the swatch view.
- **Observable outcome:** 📸 The browser shows the 16×16 palette swatch and the 34-row colormap grid; screenshots of both go in the notes.
- **Done when:** The browser shows a 16×16 palette swatch and a 34-row colormap grid from freedoom2.wad.
- **Original refs:** `r_data.c` (`R_InitColormaps`), `i_video.c` (`I_SetPalette`), `st_stuff.c` (palette effects).
- **Size:** S

### Lesson 13: The automap
- **Goal:** Draw any map's linedefs as a 2D overhead view with pan and zoom.
- **Concepts:** World → screen transform (scale and offset, in fixed point); Bresenham line drawing into the framebuffer; colour-coding lines (one-sided, two-sided, height change, secret); clipping lines to the screen (Cohen–Sutherland).
- **You'll build:** `src/core/render/drawLine.ts` (Bresenham + clipping) and `src/core/ui/automap.ts` (`drawAutomap(fb, level, view)`); browser controls for pan and zoom, plus a map selector.
- **Tests:** Bresenham pixel sets for known lines (all octants); clipping cases; Playwright hash of MAP01's automap at a fixed view.
- **Observable outcome:** 📸 The browser shows MAP01 as an automap you can pan, zoom and switch to other maps; screenshot of MAP01 at a fixed view.
- **Done when:** You can browse every map in freedoom2.wad as an automap.
- **Original refs:** `am_map.c` (`AM_Drawer`, `AM_drawWalls`, `AM_clipMline`, `AM_drawFline`).
- **Size:** M

### Lesson 14: The game loop & ticcmds
- **Goal:** A fixed 35 Hz simulation loop decoupled from rendering, driven by `TicCmd` input.
- **Concepts:** Fixed timestep vs variable `requestAnimationFrame` deltas; the accumulator pattern (how many tics are due?); why determinism needs fixed steps; `TicCmd` (`forwardmove`, `sidemove`, `angleturn`, `buttons`) as *the* input abstraction, and why it suits networking, demos and future agents; building ticcmds from keyboard state.
- **You'll build:** `src/core/game/ticcmd.ts`, `src/core/game/Game.ts` (`tick(cmd)`, counts gametics), `src/platform/browser/loop.ts` (rAF + accumulator) and `src/platform/browser/input.ts` (keys → `TicCmd`, as in `G_BuildTiccmd`).
- **Tests:** The accumulator runs the correct number of tics for simulated time deltas (fake clock); ticcmd building from key state; `Game.tick` advances `gametic`.
- **Observable outcome:** 📸 An on-screen overlay shows `gametic` rising at exactly 35/s, on a 60 Hz or 144 Hz display alike; screenshot of the overlay after a fixed number of tics.
- **Done when:** An on-screen debug overlay shows the tic count rising at exactly 35/s regardless of display refresh rate.
- **Original refs:** `d_main.c` (`D_DoomLoop`), `d_net.c` (`TryRunTics`), `g_game.c` (`G_BuildTiccmd`, `G_Ticker`), `d_ticcmd.h`.
- **Size:** M

### Lesson 15: A player that moves (on the automap)
- **Goal:** Spawn the player at player-1 start and drive them around the automap with momentum and friction.
- **Concepts:** Player state (x, y, angle, momx, momy) in fixed point; thrust along an angle using `finecosine`/`finesine`; friction (`FRICTION = 0xe800`); `MAXMOVE`; turning via `angleturn`; why there's no collision yet (Phase 9).
- **You'll build:** `src/core/sim/player.ts` (minimal `thrust`, `applyFriction`, `movePlayer(cmd)`), spawning from THINGS type 1, and a player arrow on the automap.
- **Tests:** Thrust maths for cardinal angles; friction decays momentum to zero; a recorded sequence of ticcmds produces an exact final position (a determinism test).
- **Observable outcome:** 📸 Arrow keys drive the player arrow around MAP01's automap; screenshot after a scripted ticcmd sequence.
- **Done when:** Arrow keys drive the player arrow around MAP01's automap smoothly.
- **Original refs:** `p_user.c` (`P_Thrust`, `P_MovePlayer`), `p_mobj.c` (`P_XYMovement` friction part).
- **Size:** S

---

## Phase 5: BSP

### Lesson 16: BSP theory & point-on-side
- **Goal:** Find which subsector (and sector) any point is in by walking the BSP tree.
- **Concepts:** Binary space partitioning: recursive halving of the map by partition lines; each leaf is a convex subsector; the cross-product side test, done in fixed point with the original's fast-path shortcuts; tree descent in O(depth).
- **You'll build:** `src/core/render/bsp.ts` (`pointOnSide(x, y, node)` and `pointInSubsector(level, x, y)`); the automap highlights the player's current subsector and sector.
- **Tests:** `pointOnSide` for axis-aligned and diagonal partitions; synthetic map lookups; real-map points inside known sectors.
- **Observable outcome:** 📸 While you drive around, the automap highlights the subsector (and sector) under the player; screenshot at a fixed position.
- **Done when:** As you drive around, the automap highlights the subsector under the player correctly.
- **Original refs:** `r_main.c` (`R_PointOnSide`, `R_PointInSubsector`).
- **Size:** S

### Lesson 17: Front-to-back traversal & bbox culling
- **Goal:** Visit subsectors in front-to-back order from the viewpoint, skipping nodes entirely outside the view.
- **Concepts:** Why front-to-back order lets us draw near walls first and *stop* drawing occluded pixels (unlike painter's algorithm); recursive traversal (near child first, then far); child bounding boxes and the `R_CheckBBox` view-angle test; the order is visualised as a heatmap.
- **You'll build:** `renderBspNode(level, viewer, visit)` and `checkBBox` in `src/core/render/bsp.ts`; an automap debug mode that colours subsectors by visit order and greys culled ones.
- **Tests:** Traversal order on a synthetic map from known viewpoints; bbox culling with views facing away; a stable visit-order hash on MAP01.
- **Observable outcome:** 📸 A debug view colours subsectors by BSP visit order and greys out culled ones, changing as you turn; screenshots at two angles from one spot.
- **Done when:** Turning on the spot visibly changes which subsectors are culled and the order in which they're visited.
- **Original refs:** `r_bsp.c` (`R_RenderBSPNode`, `R_CheckBBox`, `checkcoord` table).
- **Size:** M

---

## Phase 6: Walls

### Lesson 18: Projection: angles to screen columns
- **Goal:** Map any view-relative angle to a screen x column and back.
- **Concepts:** 90° horizontal FOV; `centerx`, `projection`, `focal length`; precomputed `viewangletox[]` and `xtoviewangle[]` tables (`R_InitTextureMapping`); `clipangle`; why the view is 320 wide but a 3D view is 320×168 above the status bar.
- **You'll build:** `src/core/render/view.ts` (`initViewTables(width, height)`, `ViewSetup` from the player: `viewx`, `viewy`, `viewz`, `viewangle`, sin/cos).
- **Tests:** Table monotonicity; centre angle → `centerx`; FOV edges → x = 0 and x = width; round-trip angle → x → angle within one column.
- **Observable outcome:** 📸 A debug view draws a vertical marker at the screen column of each map vertex in view (full height for the corners of the room you stand in, a short tick for the rest); screenshot at a fixed view.
- **Done when:** A debug overlay can draw a vertical marker at the screen column of any map vertex in view.
- **Original refs:** `r_main.c` (`R_InitTextureMapping`, `R_SetupFrame`, `R_ExecuteSetViewSize`).
- **Size:** S

### Lesson 19: Segs to screen columns: first walls
- **Goal:** Draw the screen-space column span of every visible seg as flat colour, front to back.
- **Concepts:** Per seg: two angles from the viewer → back-face cull (angle span ≥ 180°) → clip to the FOV → `x1..x2` columns. This lesson ignores height (full-height bars) to isolate the horizontal problem.
- **You'll build:** `src/core/render/segs.ts` (`addLine`: angle maths, culling, clipping) and `src/core/render/Renderer.ts` (`renderFrame(level, view, fb)`).
- **Tests:** Synthetic room: expected `x1`/`x2` ranges from fixed viewpoints; back-facing segs are rejected; segs behind the viewer are rejected.
- **Observable outcome:** 📸 The 3D view shows coloured vertical wall bands that slide as you turn (with overdraw); screenshot at a fixed view.
- **Done when:** The 3D view shows coloured vertical bands that slide correctly as you turn (no occlusion yet; overdraw is expected).
- **Original refs:** `r_bsp.c` (`R_AddLine`).
- **Size:** M

### Lesson 20: Occlusion with solid segs
- **Goal:** Never draw a column that a nearer solid wall has already covered.
- **Concepts:** The `solidsegs` clip-range list (a sorted list of covered column intervals); clipping a new seg against it (`R_ClipSolidWallSegment` vs `R_ClipPassWallSegment`); early-out when the screen is fully covered, which stops the BSP walk. This is the key insight behind the renderer's speed.
- **You'll build:** `src/core/render/clipRanges.ts` (`ClipRanges` with `clipSolid`, `clipPass` and `isFull`), wired into the renderer; a debug overlay showing remaining open ranges.
- **Tests:** Interval merge and split cases (exhaustive small cases); renderer stops traversal when full; overdraw count is 0 on a solid-walled synthetic room.
- **Observable outcome:** 📸 Bands no longer overdraw, and an on-screen counter shows the BSP walk stopping early; screenshot with the counter.
- **Done when:** Bands no longer overdraw, and the BSP walk terminates early (shown as a debug counter).
- **Original refs:** `r_bsp.c` (`solidsegs`, `R_ClipSolidWallSegment`, `R_ClipPassWallSegment`, `R_ClearClipSegs`).
- **Size:** M

### Lesson 21: Wall heights & perspective
- **Goal:** Draw one-sided walls with correct perspective height per column.
- **Concepts:** Distance via the perpendicular `rw_distance`; `scale = projection / distance`, computed per column endpoint (`R_ScaleFromGlobalAngle`) and stepped linearly across the seg; top and bottom screen y from (ceiling − viewz) and (floor − viewz) × scale; `centery`; why stepping scale linearly is an approximation and when it shows.
- **You'll build:** `R_StoreWallRange`-style `storeWallRange` and `renderSegLoop` in `src/core/render/walls.ts`; solid-colour columns with per-sector shades.
- **Tests:** Scale at known distances; column top and bottom for a synthetic wall at fixed views; a Playwright framebuffer hash for a fixed MAP01 view.
- **Observable outcome:** 📸 MAP01 renders as solid-colour 3D rooms in perspective; screenshot at a fixed view.
- **Done when:** MAP01 renders as solid-colour 3D rooms that look correct as you move.
- **Original refs:** `r_segs.c` (`R_StoreWallRange`, `R_RenderSegLoop`), `r_main.c` (`R_ScaleFromGlobalAngle`).
- **Size:** M

### Lesson 22: Two-sided lines: portals, uppers & lowers
- **Goal:** Render steps, ledges and windows by drawing upper and lower wall pieces and seeing through openings.
- **Concepts:** Two-sided lines are portals; upper wall where the back ceiling < front ceiling, lower wall where the back floor > front floor; the `ceilingclip[]`/`floorclip[]` per-column arrays that narrow the open window; why these segs are "pass" segs (no solid clip) unless the opening is closed (a closed door).
- **You'll build:** Upper and lower handling in `walls.ts`, clip arrays in `Renderer`, closed-door detection → solid.
- **Tests:** Synthetic stair map: column spans for upper and lower; a closed opening becomes solid; real-map hash at a fixed view.
- **Observable outcome:** 📸 Steps, windows and raised platforms in MAP01 render with uppers and lowers; screenshot of a staircase view.
- **Done when:** Steps, windows and raised platforms in MAP01 render correctly.
- **Original refs:** `r_bsp.c` (`R_AddLine` two-sided branch), `r_segs.c` (`toptexture`/`bottomtexture` paths, `markceiling`/`markfloor`), `r_plane.c` (`ceilingclip`, `floorclip`).
- **Size:** M

### Lesson 23: Patches & composite textures
- **Goal:** Build any wall texture from its patches and view it in a texture browser.
- **Concepts:** Patch format: column-major "posts" (`topdelta`, `length`, pixels) with transparency gaps; why column-major (the renderer draws columns); PNAMES (patch name list); TEXTURE1/TEXTURE2 (`maptexture_t` with patch placements); compositing into a column cache; texture name → number.
- **You'll build:** `src/core/render/patch.ts` (`decodePatch`, `drawPatch(fb, x, y, patch)`), `src/core/render/textures.ts` (`loadTextures` → `Textures`, with `getTextureColumn(tex, col)` and power-of-2 width wrapping) and a texture browser debug view.
- **Tests:** Synthetic patch with gaps decodes exactly; multi-patch composite correctness; real WAD: texture count and known texture dimensions.
- **Observable outcome:** 📸 A texture browser pages through every wall texture in freedoom2.wad; screenshot of a multi-patch texture.
- **Done when:** The texture browser can page through every wall texture in freedoom2.wad.
- **Original refs:** `r_data.c` (`R_InitTextures`, `R_GenerateComposite`, `R_GenerateLookup`, `R_GetColumn`), `v_video.c` (`V_DrawPatch`).
- **Size:** M

### Lesson 24: Textured walls
- **Goal:** Draw walls with correctly mapped, aligned textures.
- **Concepts:** Horizontal texture coordinate per column (`texturecolumn` from `rw_offset` + distance along the seg via `finetangent`); vertical stepping (`dc_iscale` = 1/scale, `dc_texturemid`); `R_DrawColumn` as the innermost loop; texture offsets from sidedefs; upper/lower unpegged flags; wrapping with `& heightmask`.
- **You'll build:** `src/core/render/drawColumn.ts` (`drawColumn(fb, x, yl, yh, column, iscale, texturemid, colormap)`); texture mapping in `walls.ts`, including pegging rules.
- **Tests:** `drawColumn` on a synthetic column; texture alignment on synthetic walls with offsets and pegging (exact pixels); real-map hash at fixed views.
- **Observable outcome:** 📸 MAP01's walls are textured, with door tracks and step faces aligned; screenshot at a fixed view.
- **Done when:** MAP01 walls are textured with door tracks and step faces aligned as expected.
- **Original refs:** `r_draw.c` (`R_DrawColumn`), `r_segs.c` (`rw_offset`, `rw_midtexturemid`, pegging logic).
- **Size:** M

### Lesson 25: Lighting
- **Goal:** Light walls by sector light level and distance, with "fake contrast".
- **Concepts:** Sector light (0–255) → `LIGHTLEVELS` (16) bands; `scalelight[][]` tables mapping (light, scale) → colormap; diminishing light with distance; fake contrast (walls along the x axis darker, along the y axis brighter); `extralight` (muzzle flash).
- **You'll build:** `src/core/render/lighting.ts` (`initLightTables`, `wallColormap(sectorLight, scale, seg)`), wired into wall drawing.
- **Tests:** Table values for known inputs; fake contrast for horizontal and vertical lines; hash of a dark vs bright sector view.
- **Observable outcome:** 📸 Distant walls fade into darkness and dark sectors look dark; screenshots of a bright and a dark sector.
- **Done when:** Distant walls fade into darkness and dark sectors look dark.
- **Original refs:** `r_main.c` (`R_InitLightTables`, `scalelight`, `LIGHTSEGSHIFT`, `LIGHTSCALESHIFT`), `r_segs.c` (`walllights`).
- **Size:** S

---

## Phase 7: Floors, ceilings, sky

### Lesson 26: Visplanes
- **Goal:** Collect, during wall rendering, the screen regions where each floor and ceiling is visible.
- **Concepts:** Floors and ceilings aren't drawn from geometry but from *gaps between walls*; a visplane = (height, flat, light) + per-column `top[x]`/`bottom[x]`; `R_FindPlane` (reuse matching planes) and `R_CheckPlane` (split if columns overlap); the original 128-visplane limit (and the overflow crash); marking planes from `ceilingclip`/`floorclip` in the seg loop.
- **You'll build:** `src/core/render/planes.ts` (`Visplane`, `findPlane`, `checkPlane`, marking in `renderSegLoop`) and a debug view filling each visplane with a distinct colour.
- **Tests:** Find and merge logic; split on overlap; synthetic room produces the expected plane count and coverage; the vanilla-limit counter is reported.
- **Observable outcome:** 📸 A debug view fills floors and ceilings with flat-coloured visplanes and shows the visplane count; screenshot at a fixed view.
- **Done when:** The debug view shows floors and ceilings fully covered by coloured visplanes with no gaps.
- **Original refs:** `r_plane.c` (`R_FindPlane`, `R_CheckPlane`, `R_ClearPlanes`), `r_segs.c` (`markfloor`, `markceiling`).
- **Size:** M

### Lesson 27: Drawing flats with spans
- **Goal:** Texture floors and ceilings by converting visplane columns into horizontal spans.
- **Concepts:** Flats are 64×64 raw pixels (`F_START`..`F_END`); a constant-z plane has constant distance along a screen row, so draw rows (spans), not columns; `R_MakeSpans` turns column extents into spans; `R_MapPlane` computes distance (`yslope`), texture steps (`distscale`) and the colormap per row; `R_DrawSpan` with 64×64 wrapping.
- **You'll build:** `src/core/render/flats.ts` (load flats), `makeSpans`/`mapPlane`/`drawPlanes` in `planes.ts`, and `src/core/render/drawSpan.ts`.
- **Tests:** Span generation from synthetic plane columns; `mapPlane` maths at known rows; real-map hash of a fixed view.
- **Observable outcome:** 📸 Floors and ceilings are textured and lit, and scroll correctly as you move; screenshot at a fixed view.
- **Done when:** Floors and ceilings are textured and lit, and scroll correctly as you move and turn.
- **Original refs:** `r_plane.c` (`R_MakeSpans`, `R_MapPlane`, `R_DrawPlanes`, `yslope`, `distscale`), `r_draw.c` (`R_DrawSpan`).
- **Size:** M

### Lesson 28: The sky
- **Goal:** Render sky ceilings as a view-angle-mapped sky texture.
- **Concepts:** `F_SKY1` as a magic flat; the sky is drawn as *columns*, not spans, indexed by view angle (wrapping 4× around 360°); always full-bright; the "sky hack" for upper walls between two sky sectors.
- **You'll build:** Sky handling in `planes.ts` and `walls.ts`; sky texture selection by map.
- **Tests:** Sky column index for angles; sky planes are drawn as columns; real-map hash with sky in view.
- **Observable outcome:** 📸 Outdoor areas show a sky that turns with the view but not with position; screenshots at two yaws.
- **Done when:** Outdoor areas of MAP01 show a sky that rotates with view yaw but not position.
- **Original refs:** `r_sky.c` (`R_InitSkyMap`, `skyflatnum`), `r_plane.c` (sky branch in `R_DrawPlanes`), `r_segs.c` (sky hack).
- **Size:** S

---

## Phase 8: Sprites

### Lesson 29: Sprite lumps, frames & rotations
- **Goal:** Index every sprite into frames and 8 rotations, and pick the right image for a viewing angle.
- **Concepts:** Sprite naming `NNNNFR` (4-char name, frame letter, rotation 0–8), with optional mirrored pairs (`TROOA2A8`); rotation 0 = all angles; `spritedef → spriteframe → lump + flip`; choosing a rotation from (viewer → thing angle − thing facing).
- **You'll build:** `src/core/render/sprites.ts` (`initSprites(spriteNames)`, `getSpriteFrame`, `pickRotation`) and a sprite browser debug view.
- **Tests:** Name parsing including mirrored pairs; rotation selection for 8 directions; real WAD: known sprites have complete rotation sets.
- **Observable outcome:** 📸 A sprite browser shows any sprite's frames and all 8 rotations, with mirrored frames flipped; screenshot of a monster's rotation set.
- **Done when:** The sprite browser shows any sprite's frames and rotations, with flips applied.
- **Original refs:** `r_things.c` (`R_InitSprites`, `R_InstallSpriteLump`, `sprnames`), `info.c` (`sprnames` list).
- **Size:** S

### Lesson 30: Projecting things into vissprites
- **Goal:** Place map things in the 3D view as correctly scaled sprites sorted by distance.
- **Concepts:** Transform the thing into view space (`tx`, `tz`); reject if behind or too close; scale = projection / `tz`; screen x range from patch offsets; `vissprite_t`; sorting far → near; `R_DrawMaskedColumn` skipping transparent posts; things collected per sector during the BSP walk (`R_AddSprites`).
- **You'll build:** `projectSprite`, `addSprites` and `sortVisSprites` in `sprites.ts`; basic `drawVisSprite` (no wall clipping yet); static map things temporarily get their spawn sprite.
- **Tests:** Projection maths at known positions; sort order; masked column drawing over a synthetic background.
- **Observable outcome:** 📸 Barrels, lamps and monsters stand in MAP01 at the right size and place (still drawing through walls); screenshot at a fixed view.
- **Done when:** Barrels, lamps and monsters appear in MAP01 at the right size and position (they may draw through walls, which is fixed next).
- **Original refs:** `r_things.c` (`R_ProjectSprite`, `R_AddSprites`, `R_SortVisSprites`, `R_DrawVisSprite`, `R_DrawMaskedColumn`).
- **Size:** M

### Lesson 31: Clipping sprites & masked mid-textures
- **Goal:** Make sprites correctly hidden by nearer walls, and draw see-through middle textures (grates, fences).
- **Concepts:** `drawseg_t` records each wall's screen span, scale range and silhouette; per sprite, build `clipbot[]`/`cliptop[]` from nearer drawsegs; masked mid-textures are deferred and drawn interleaved with sprites (`R_RenderMaskedSegRange`); the final `R_DrawMasked` pass.
- **You'll build:** A `drawsegs` array recorded in `storeWallRange`; `drawSprite` with clipping; masked-segment rendering; `drawMasked`.
- **Tests:** Synthetic: a sprite behind a wall is clipped exactly; a sprite in front is not; masked mid-texture transparency; real-map hash with sprites and walls.
- **Observable outcome:** 📸 Sprites hide behind walls, and fences and grates are see-through; screenshot of a sprite partly behind a wall.
- **Done when:** Sprites never draw through walls, and fences and grates render with transparency.
- **Original refs:** `r_things.c` (`R_DrawSprite`, `R_DrawMasked`), `r_segs.c` (`R_RenderMaskedSegRange`, `drawsegs`, silhouettes).
- **Size:** M

---

## Phase 9: Moving through the world

### Lesson 32: Blockmap collision
- **Goal:** Stop the player walking through walls using box-vs-line tests over the blockmap.
- **Concepts:** The player as a square bounding box (radius 16); `P_CheckPosition` → blockmap iteration → `PIT_CheckLine` (box/line overlap with `P_BoxOnLineSide`); `validcount` to avoid re-testing lines; blocking flags; `tmfloorz`/`tmceilingz`/`tmdropoffz` gathered from line openings (`P_LineOpening`).
- **You'll build:** `src/core/sim/map.ts` (`checkPosition`, `tryMove`, `lineOpening`, `boxOnLineSide`) and `src/core/sim/blockIter.ts` (`blockLinesIterator`).
- **Tests:** Synthetic: box vs line in all orientations; blocked by a one-sided line; passing through an open two-sided line; `validcount` prevents duplicate checks.
- **Observable outcome:** In the 3D view you stop dead at walls. A Playwright test walks a scripted ticcmd sequence into a wall and prints the player position stopping.
- **Done when:** In 3D, you can't walk through walls (you stop dead; sliding is next).
- **Original refs:** `p_map.c` (`P_CheckPosition`, `P_TryMove`, `PIT_CheckLine`), `p_maputl.c` (`P_BoxOnLineSide`, `P_LineOpening`, `P_BlockLinesIterator`).
- **Size:** M

### Lesson 33: Wall sliding
- **Goal:** Slide smoothly along walls instead of stopping dead.
- **Concepts:** On a blocked move, find the closest blocking line via path traversal from the box's leading corners; project the remaining movement onto the wall (`P_HitSlideLine`); retry; the original's "stairstep" fallback and its quirks (for example why corners sometimes feel sticky).
- **You'll build:** `slideMove` in `src/core/sim/map.ts` (with a minimal local trace; full intercepts arrive in Lesson 41, so we use a simplified version here and replace it then).
- **Tests:** Synthetic: diagonal movement into an axis-aligned wall slides along it; corner cases don't tunnel; deterministic sequence regression.
- **Observable outcome:** Running diagonally into a wall slides along it. A test prints the per-tic positions of a slide.
- **Done when:** Running diagonally into walls slides along them like the original.
- **Original refs:** `p_map.c` (`P_SlideMove`, `P_HitSlideLine`, `PTR_SlideTraverse`).
- **Size:** M

### Lesson 34: Heights: steps, drops, gravity & view bob
- **Goal:** Climb steps up to 24 units, fall off ledges with gravity, and see a bobbing view at eye height.
- **Concepts:** Step-up limit (24 units) and too-small openings (player height 56); dropoffs; `P_ZMovement` (gravity, landing, ceiling hits); `viewheight` 41 units; `P_CalcHeight` view bob from momentum; smooth step-up (`deltaviewheight`).
- **You'll build:** `zMovement` in `src/core/sim/mobjMove.ts` and `calcHeight` in `player.ts`; the renderer uses the player's `viewz`.
- **Tests:** Step heights 24 (pass) and 25 (block); fall speed per tic; bob amplitude bounds; deterministic regression of walking down stairs.
- **Observable outcome:** 📸 You can walk MAP01's stairs and ledges, with the view bobbing as you walk; screenshot from the top of a staircase.
- **Done when:** You can walk all of MAP01's stairs and ledges, with a convincing bob.
- **Original refs:** `p_mobj.c` (`P_ZMovement`), `p_user.c` (`P_CalcHeight`), `p_map.c` (step logic in `P_TryMove`).
- **Size:** M

---

## Phase 10: Things that think

### Lesson 35a: Thinkers & map things as mobjs
- **Goal:** A thinker list that runs every tic, and map things spawned as real `Mobj`s.
- **Concepts:** The thinker list (a linked list of objects with a `think()`), which works like a list of reducers run every tic; `mobj_t` (position, momentum, flags, sector links, blockmap links); spawning from THINGS with skill and multiplayer flag filtering; linking into sector thing lists and blockmap (`P_SetThingPosition`).
- **You'll build:** `src/core/sim/thinkers.ts` (`ThinkerList`: add, remove via deferred unlink, run), `src/core/sim/Mobj.ts` and `src/core/sim/spawn.ts` (`spawnMapThing`, `spawnMobj`, `setThingPosition`, `unsetThingPosition`). The temporary Lesson 30 spawn table grows each type's radius, height and flags (still a sliver of `mobjinfo` until Lesson 36). The renderer draws from `sector.thinglist`.
- **Tests:** Thinker add, remove and iterate safety (removal during iteration); skill filtering; blockmap and sector linking; thing counts per skill on a real map.
- **Observable outcome:** 📸 Every map thing exists as a mobj and is drawn from sector thing lists; a debug overlay shows the mobj count per skill; screenshot.
- **Done when:** All map things exist as mobjs and the renderer draws them via sector lists.
- **Original refs:** `p_tick.c` (`P_RunThinkers`, `P_AddThinker`, `P_RemoveThinker`), `p_mobj.c` (`P_SpawnMobj`, `P_SpawnMapThing`), `p_maputl.c` (`P_SetThingPosition`, `P_UnsetThingPosition`).
- **Size:** M

### Lesson 35b: The player becomes a mobj
- **Goal:** The player is a map object like any other, moved by the mobj thinker.
- **Concepts:** `player_t` (the eyes, the cmd) vs the player's `mobj_t` (the body); `P_SpawnPlayer` from the player start; `P_Ticker`'s order (players think, then the thinker list); `P_MobjThinker` running `P_XYMovement`/`P_ZMovement` for every mobj; `P_TryMove` relinking a moved thing (`P_UnsetThingPosition`/`P_SetThingPosition`); blocked non-players stop dead.
- **You'll build:** `Player` split into `player_t` + `mo`; `xyMovement` moves to `mobjMove.ts` and works on any `Mobj`; `tryMove` relinks; the mobj thinker moves things.
- **Tests:** The player's mobj is in the thinker list and its sector's thing list; moving into another sector or block relinks it; a pushed non-player stops at a wall instead of sliding; the old player movement pins still hold.
- **Observable outcome:** Walking the player through MAP01 behaves exactly as before (same e2e pins), and a debug view shows the player's mobj moving between sector lists.
- **Done when:** The player is a mobj, moved by the thinker list, with every Lesson 15–34 pin unchanged.
- **Original refs:** `p_mobj.c` (`P_SpawnPlayer`, `P_MobjThinker`, `P_XYMovement`), `p_tick.c` (`P_Ticker`), `p_map.c` (`P_TryMove`), `p_user.c` (`P_PlayerThink`).
- **Size:** M

### Lesson 36: The state machine: states & mobjinfo
- **Goal:** Drive every thing's animation and behaviour from the data-driven `states` and `mobjinfo` tables.
- **Concepts:** `state_t` = (sprite, frame, tics, action, nextstate), so everything is a state machine; `mobjinfo_t` (spawn, see, pain, death states, speed, radius, health, flags); action functions as function pointers (`A_*`); `P_SetMobjState` loops through zero-tic states; full-bright frames (`FF_FULLBRIGHT`). Porting the tables (GPL, attributed).
- **You'll build:** `src/core/sim/info/states.ts`, `mobjinfo.ts` and `sprnames.ts` (ported tables, with actions referenced by name and resolved via a registry); `setMobjState`; the mobj thinker decrements tics.
- **Tests:** Table integrity (every `nextstate` is valid; every action name is registered or stubbed); state cycling for a known animation; full-bright flag passes through to the renderer.
- **Observable outcome:** Torches flicker and monsters idle in place in the browser. A test prints a thing's state sequence over its animation cycle.
- **Done when:** Map things animate in place (torches flicker, monsters idle).
- **Original refs:** `info.c`/`info.h`, `p_mobj.c` (`P_SetMobjState`, `P_MobjThinker`).
- **Size:** M

### Lesson 37: Using lines & doors
- **Goal:** Press use to open doors, which animate open, wait and close.
- **Concepts:** The use trace (`P_UseLines`: 64-unit line in front of the player); line specials (numbers → behaviour); sector tags; door thinkers (`vldoor_t`: raise, wait 150 tics, lower; blocked by things); `T_MovePlane` as the shared floor and ceiling mover; finding the lowest neighbouring ceiling.
- **You'll build:** `src/core/sim/specials/use.ts`, `doors.ts` and `movePlane.ts`, plus a `sectorUtils.ts` (`findLowestCeilingSurrounding` etc.). Each sector learns its lines and block box at load (`groupLines`, our `P_GroupLines`), and a first `changeSector` re-fits the things under a moving plane and reports "doesn't fit" (no crushing damage yet: Lesson 38c). Switch doors clear a once-only special; the texture swap waits for Lesson 38b. A minimal trace is used until Lesson 41.
- **Tests:** Synthetic door sector opens to its target height and closes after the wait; blocked doors reverse; tagged remote doors.
- **Observable outcome:** 📸 Pressing use opens MAP01's doors, which close again after the wait; screenshot of a door half-open at a fixed tic.
- **Done when:** Doors in MAP01 open and close with use.
- **Original refs:** `p_map.c` (`P_UseLines`, `PTR_UseTraverse`), `p_doors.c` (`EV_DoDoor`, `EV_VerticalDoor`, `T_VerticalDoor`), `p_floor.c` (`T_MovePlane`), `p_spec.c` (`P_Find*Surrounding`).
- **Size:** M

### Lesson 38a: Lifts & walk-over triggers
- **Goal:** Make lifts work, triggered by a switch or by walking over a line.
- **Concepts:** Platforms (`plat_t`: down, wait 3 seconds, up; `PLATSPEED`); the lowest neighbouring floor; walk-over (`W1`/`WR`) triggers: the lines a move touches (`spechit`) and the ones it crossed (a side change) in `P_TryMove`; once vs repeatable specials; which things may trigger lines (monsters only a few, projectiles none).
- **You'll build:** `specials/plats.ts` (the down-wait-up-stay lifts, normal and blazing), `findLowestFloorSurrounding`, `specials/crossing.ts` (`crossSpecialLine` dispatch: the walk-over door and lift rows), `spechit` in `checkPosition` and crossing in `tryMove`; the switch and button lift rows in `useSpecialLine`.
- **Tests:** Synthetic lift cycle timing (printed table); a lift that's blocked going up goes back down; crossing is detected only on a side change; `W1` fires once and `WR` repeats; monsters may trigger only some lines.
- **Observable outcome:** 📸 MAP01's lift lowers when you walk onto it or press its button, waits and comes back up; screenshot of the lift lowered. A test prints the lift's floor height per tic through one cycle.
- **Done when:** MAP01's lift works, from walking over and from the button.
- **Original refs:** `p_plats.c` (`EV_DoPlat`, `T_PlatRaise`), `p_spec.c` (`P_CrossSpecialLine`, `P_FindLowestFloorSurrounding`), `p_map.c` (`spechit`, `PIT_CheckLine`, `P_TryMove`), `p_switch.c` (`P_UseSpecialLine`).
- **Size:** M

### Lesson 38b: Moving floors & switch textures
- **Goal:** Make floors move (lower, raise, stairs) and make switches visibly flip when used.
- **Concepts:** Floor movers (`floormove_t` + `T_MoveFloor`: lower to the highest neighbour, to the lowest, turbo; raise to the lowest ceiling, to the next floor up, by 24 or 512; lower-and-change textures); finding the highest neighbouring floor and the next floor up; stairs (`EV_BuildStairs`: walking outwards through sectors that share a flat); switch textures (`P_InitSwitchList`'s `SW1`/`SW2` pairs; `P_ChangeSwitchTexture` checks top, middle, bottom; buttons flip back after a second through the button list, run each tic by `P_UpdateSpecials`).
- **You'll build:** `specials/floors.ts` (`FloorMove`, `evDoFloor`, `evBuildStairs`), `findHighestFloorSurrounding` and `findNextHighestFloor` in `sectorUtils.ts`, `specials/switches.ts` (replacing Lesson 37's `changeSwitchTexture` stub: the switch list, buttons, `updateButtons`), and the floor and stairs rows in the use and walk-over dispatch. The crushing floor waits for Lesson 38c; raise-to-texture and donuts for 38d.
- **Tests:** Floor targets (highest neighbour, lowest neighbour, next higher floor, lowest ceiling); lower-and-change copies the neighbour's flat and special; a stairs run stops at a different flat and builds step by step; a switch swaps SW1↔SW2 on the right part of the side; a button flips back after 35 tics; a once-only switch loses its special.
- **Observable outcome:** 📸 MAP01's door switch flips from `SW2COMP` to `SW1COMP` when used, and its walk-over floor (line 506) lowers; screenshots of the switch before and after. A test prints a floor's height per tic.
- **Done when:** MAP01's switches change texture and its walk-over floor lowers; floors and stairs work on synthetic maps.
- **Original refs:** `p_floor.c` (`T_MoveFloor`, `EV_DoFloor`, `EV_BuildStairs`), `p_switch.c` (`P_InitSwitchList`, `P_ChangeSwitchTexture`, `P_StartButton`, `P_UseSpecialLine`), `p_spec.c` (`P_FindHighestFloorSurrounding`, `P_FindNextHighestFloor`, `P_CrossSpecialLine`, the button part of `P_UpdateSpecials`).
- **Size:** M

### Lesson 38c: Ceilings & crushers
- **Goal:** Make ceilings move and crushers hurt.
- **Concepts:** Ceiling movers (`ceiling_t` + `T_MoveCeiling`: lower to the floor, to 8 above it, raise to the highest ceiling around; crush and raise, fast and silent); crushing in `P_ChangeSector` (`PIT_ChangeSector`: 10 damage every 4 tics with a spray of blood, corpses to gibs, dropped items removed); a crusher slows to an eighth when it meets something; the active ceiling list (`activeceilings`) that lets a line stop a crusher and another restart it; the crushing floor; `leveltime` as the world's clock.
- **You'll build:** `specials/ceilings.ts` (`Ceiling`, `evDoCeiling`, `evCeilingCrushStop`, `activateInStasisCeiling`, `findHighestCeilingSurrounding`); crushing in `changeSector`, threaded through `movePlane` (movers now hold the world, not just the level); a mobj's `health` and a minimal `damageMobj`/`killMobj` stand-in in `sim/interaction.ts` (rolling P_Random as vanilla does; the full version is Lessons 46–47); `raiseFloorCrush` in `floors.ts`; the ceiling, crusher and crushing-floor rows in the use and walk-over dispatch (including line 40's ceiling-and-floor pair).
- **Tests:** Ceiling targets for each type; a crusher damages a thing every 4th tic (printed table), sprays blood, slows to CEILSPEED/8 and comes back up; a dead thing is crushed to gibs and a dropped item removed; stopping and restarting a crusher; `lowerAndCrush` doesn't actually crush (vanilla quirk); the crushing floor.
- **Observable outcome:** A test prints a crusher's ceiling height and a thing's health per tic, through a stop and a restart (`npm test -- src/core/sim/specials/ceilings`).
- **Done when:** Ceilings and crushers work on synthetic maps, crushing damages and gibs things, and crushers stop and restart.
- **Original refs:** `p_ceilng.c` (`T_MoveCeiling`, `EV_DoCeiling`, `EV_CeilingCrushStop`, `P_ActivateInStasisCeiling`), `p_map.c` (`P_ChangeSector`, `PIT_ChangeSector`), `p_inter.c` (`P_DamageMobj`, `P_KillMobj`: the parts used here), `p_floor.c` (`raiseFloorCrush`), `p_spec.c` (`P_FindHighestCeilingSurrounding`).
- **Size:** M

### Lesson 38d: The rest of the lifts & floors
- **Goal:** Finish the lifts and floors: perpetual lifts that can be stopped and restarted, raise-and-change lifts, raise to texture and donuts.
- **Concepts:** The active lift list (`activeplats`) and stasis (`EV_StopPlat`, `P_ActivateInStasis`); perpetual lifts (`perpetualRaise`, a P_Random start direction); raise-and-change lifts (take the switch room's flat, by an amount or to the next floor up); raise to the shortest lower texture (`raiseToTexture`, which needs texture heights in the sim); donuts (`EV_DoDonut`).
- **You'll build:** The rest of `plats.ts` (`activeplats`, `evStopPlat`, `activateInStasis`, `perpetualRaise`, `raiseAndChange`, `raiseToNearestAndChange`); `raiseToTexture` and `evDoDonut` in `floors.ts`; the remaining lift and floor rows in the use and walk-over dispatch.
- **Tests:** A perpetual lift stops and restarts where it left off; raise-and-change copies the line's front flat (and clears the special for the nearest variant); raise to texture picks the shortest lower texture; a donut lowers the hole and raises the ring to the outer sector.
- **Observable outcome:** A test prints a perpetual lift's floor height per tic, through a stop and a restart, in a synthetic map.
- **Done when:** Perpetual lifts, raise-and-change lifts, raise to texture and donuts work on synthetic maps.
- **Original refs:** `p_plats.c` (`EV_DoPlat`, `P_ActivateInStasis`, `EV_StopPlat`, `P_AddActivePlat`, `P_RemoveActivePlat`), `p_floor.c` (`EV_DoDonut`, `raiseToTexture`).
- **Size:** M

### Lesson 38e: Teleports
- **Goal:** Walking into a teleporter moves you to its destination.
- **Concepts:** `EV_Teleport`: the tagged sector's teleport-destination thing (`MT_TELEPORTMAN`); front side only; monster-only lines 125/126; missiles never teleport; `P_TeleportMove` stomps whatever stands on the destination; teleport fog at both ends; the player frozen for 18 tics with momentum zeroed.
- **You'll build:** `specials/teleport.ts`; `teleportMove` in `map.ts`; the teleport rows (39, 97, 125, 126) in the walk-over dispatch. Telefrag damage is a minimal stand-in until Lesson 47.
- **Tests:** A teleport line sends the player to the destination's position and angle only when crossed from the front, freezes them and spawns fog; monster-only lines ignore the player; missiles pass through; a thing on the destination is stomped.
- **Observable outcome:** 📸 Walking into one of MAP01's teleporters (lines 97) moves you to its destination; screenshot of the view after teleporting.
- **Done when:** MAP01's teleporters work.
- **Original refs:** `p_telept.c` (`EV_Teleport`), `p_map.c` (`P_TeleportMove`, `PIT_StompThing`).
- **Size:** S

### Lesson 39a: Animated textures & scrolling walls
- **Goal:** Make walls and flats move: water and slime flats cycle, waterfalls flow and scrolling walls slide.
- **Concepts:** The animation table (`animdefs`: first and last picture of a run in WAD order, a new frame every 8 tics); translation tables (`texturetranslation`, `flattranslation`): sides and sectors keep their picture, the renderer draws whatever it's translated to; `P_InitPicAnims` once per WAD; `P_UpdateSpecials` per tic, after the thinkers; scrolling walls (line special 48: the front side's texture offset moves one unit per tic); `P_SpawnSpecials` at level start (the line part only so far).
- **You'll build:** `src/core/sim/specials/animations.ts` (`ANIMDEFS`, `initPicAnims`, `animatePics`); `src/core/render/translation.ts` (`PicTranslation`), used by walls, masked middles and flats; `src/core/sim/specials/specials.ts` (`spawnSpecials`, `updateSpecials`: anims, scrolling lines, buttons).
- **Tests:** Run lookup, missing runs skipped, the bad-cycle error; the translation per tic (printed table); a scrolling side's offset per tic; the renderer draws the translated texture and flat.
- **Observable outcome:** 📸 MAP01's water and waterfalls animate in the browser; screenshots a frame apart, checked against core's framebuffer hash. A test prints the FWATER and WFALL frames per tic.
- **Done when:** Animated flats and textures cycle and scrolling walls scroll, in the browser and headless.
- **Original refs:** `p_spec.c` (`P_InitPicAnims`, `P_UpdateSpecials`, `P_SpawnSpecials`), `r_data.c` (`texturetranslation`, `flattranslation`), `r_segs.c` (`R_StoreWallRange`, `R_RenderMaskedSegRange`), `r_plane.c` (`R_DrawPlanes`).
- **Size:** M

### Lesson 39b: Light effects
- **Goal:** Make lights flicker, strobe, glow and switch on and off.
- **Concepts:** Light thinkers, one per sector (`lightflash_t`, `strobe_t`, `glow_t`, `fireflicker_t`), seeded and timed with `P_Random`, so deterministic; the lowest light around (`P_FindMinSurroundingLight`); sector specials 1, 2, 3, 4 (the light half), 8, 12, 13 and 17 in `P_SpawnSpecials`; light-changing lines (`EV_LightTurnOn`, `EV_TurnTagLightsOff`, `EV_StartLightStrobing`).
- **You'll build:** `src/core/sim/specials/lights.ts`; `findMinSurroundingLight` in `sectorUtils.ts`; the sector light part of `spawnSpecials`; the light rows in the use and walk-over dispatch.
- **Tests:** Each light thinker's brightness per tic (printed table) for a fixed RNG; synchronised vs unsynchronised strobes; lines turning tagged lights on, off and strobing.
- **Observable outcome:** 📸 MAP01's flickering and glowing sectors change brightness in the browser; screenshots at two tics. A test prints a light thinker's brightness sequence.
- **Done when:** Lights flicker, strobe and glow, and light lines work.
- **Original refs:** `p_lights.c` (`T_LightFlash`, `T_StrobeFlash`, `T_Glow`, `T_FireFlicker`, `P_SpawnLightFlash`, `P_SpawnStrobeFlash`, `P_SpawnGlowingLight`, `P_SpawnFireFlicker`, `EV_LightTurnOn`, `EV_TurnTagLightsOff`, `EV_StartLightStrobing`), `p_spec.c` (`P_FindMinSurroundingLight`, `P_SpawnSpecials`).
- **Size:** M

### Lesson 39c: Damaging floors, secrets & timed doors
- **Goal:** Floors that hurt, secrets that are counted, and doors on a timer.
- **Concepts:** `P_PlayerInSpecialSector`: only while standing on the floor; damage floors 5, 7, 16 and 4 (5/10/20%, every 32 tics by `leveltime & 0x1f`, the suit check waits for Lesson 40); secret sectors (9: counted once, then the special is cleared; `totalsecret`); the timed door sectors (10: close after 30 seconds; 14: open after 5 minutes) and lines 16/76 (close for 30 seconds, then open).
- **You'll build:** `src/core/sim/specials/sectorSpecials.ts` (`playerInSpecialSector`); the sector part of `spawnSpecials` (secrets, timed doors); `close30ThenOpen` and `raiseIn5Mins` in `doors.ts`; `Player.secretcount`, `World.totalsecret`; secrets in the debug overlay.
- **Tests:** Damage on the right tics only, only on the floor; a secret counts once; the timed doors' tic counts; lines 16/76.
- **Observable outcome:** Standing in slime hurts on every 32nd tic (a test prints health per tic), and the overlay counts secrets found as you walk into them.
- **Done when:** Damaging floors hurt, secrets are counted, and timed doors work.
- **Original refs:** `p_spec.c` (`P_PlayerInSpecialSector`, `P_SpawnSpecials`), `p_doors.c` (`P_SpawnDoorCloseIn30`, `P_SpawnDoorRaiseIn5Mins`, `T_VerticalDoor`).
- **Size:** M

### Lesson 40a: Touching things: solid things & health pickups
- **Goal:** Things now get in your way, and walking over health and armour picks them up, with a gold flash, tracked in player state.
- **Concepts:** `PIT_CheckThing` in `P_CheckPosition` (things are tested before lines; `blockdist`; solid things block, infinitely tall; an `MF_SPECIAL` thing touched by an `MF_PICKUP` thing); `P_TouchSpecialThing`'s checks (the toucher's height window, the dead don't pick up) and its dispatch by sprite; player stats (`health` mirrored on the body, `armorpoints`/`armortype`, `itemcount`); `P_GiveBody`, `P_GiveArmor`, the bonuses, soulsphere and megasphere caps (100, 200); `bonuscount` and the bonus palette (`ST_doPaletteStuff`).
- **You'll build:** thing checks in `checkPosition` (now taking the moving thing); `touchSpecialThing`, `giveBody`, `giveArmor` in `src/core/sim/interaction.ts`; the player's health, armour, item count and `bonuscount`; `playerPalette` in `src/core/ui/screenFlash.ts`; the shell's palette following the player; health and armour in the debug overlay.
- **Tests:** Solid things block, non-solid don't, self is skipped; a special is touched only by a picker-up, within its height window; each health and armour pickup with its cap; green armour refused at 100; item count; the bonus palette for each `bonuscount`.
- **Observable outcome:** 📸 Walking over a health or armour item in Freedoom2 MAP01 picks it up (health or armour goes up in the overlay) with the gold bonus flash; screenshot of the flash.
- **Done when:** Things block you, and you can collect health and armour.
- **Original refs:** `p_map.c` (`P_CheckPosition`, `PIT_CheckThing`), `p_inter.c` (`P_TouchSpecialThing`, `P_GiveBody`, `P_GiveArmor`), `st_stuff.c` (`ST_doPaletteStuff`), `g_game.c` (`G_PlayerReborn`).
- **Size:** M

### Lesson 40b: Ammo, weapons & power-ups
- **Goal:** Pick up ammo, weapons, the backpack and the power-ups.
- **Concepts:** ammo types, `clipammo` and `maxammo`; `P_GiveAmmo` (clips, double ammo on the easiest and hardest skills, dropped items give half); the backpack doubling the maximum; `P_GiveWeapon` (`weaponowned`, the ammo that comes with a weapon); `P_GivePower` (invulnerability, berserk, invisibility, the radiation suit, the computer map, light amplification) and their countdowns; the suit keeping slime off (Lesson 39c's check).
- **You'll build:** the ammo, weapon and power rows of `touchSpecialThing`; `giveAmmo`, `giveWeapon`, `givePower`; ammo, weapons owned and powers in the player model; power countdowns in `playerThink`; the suit check in `playerInSpecialSector`; the radiation palette.
- **Tests:** Each ammo pickup with skill doubling and dropped halves; max ammo and the backpack; a weapon gives ammo once; power durations and countdowns; the suit stops slime damage.
- **Observable outcome:** The overlay shows ammo and weapons owned going up as you walk over them; wearing the suit, slime doesn't hurt (a test prints health per tic).
- **Done when:** Every ammo, weapon and power-up can be collected.
- **Original refs:** `p_inter.c` (`P_GiveAmmo`, `P_GiveWeapon`, `P_GivePower`, `P_TouchSpecialThing`), `p_user.c` (`P_PlayerThink`'s countdowns), `d_items.c` (`weaponinfo`).
- **Size:** M

### Lesson 40c: Keys & locked doors
- **Goal:** Pick up keycards and skull keys, and open the doors locked to them.
- **Concepts:** `P_GiveCard` and `cards[]`; the locked door specials (26–28 and 32–34 via `EV_VerticalDoor`, 99 and 133–137 via `EV_DoLockedDoor`); either key (card or skull) opening a coloured lock; the refusal message (stored for the HUD in Lesson 49); keys in multiplayer stay put.
- **You'll build:** the key rows of `touchSpecialThing`, `giveCard`, the lock checks in `doors.ts`, `evDoLockedDoor`, and keys in the debug overlay.
- **Tests:** Each key; a locked door refuses without the key and opens with either colour; the blazing locked doors; a monster can't open a locked door.
- **Observable outcome:** 📸 A key door in Freedoom2 refuses to open until you pick up its key; screenshot of the opened door.
- **Done when:** You can walk over keys to collect them and open key doors.
- **Original refs:** `p_inter.c` (`P_GiveCard`), `p_doors.c` (`EV_VerticalDoor`, `EV_DoLockedDoor`).
- **Size:** S

### Lesson 40d: Power-ups you can see
- **Goal:** Draw what the power-ups do to the picture: the invisible player's shimmer, the light-amplification and invulnerability views, and the computer map on the automap.
- **Concepts:** `P_PlayerThink`'s colormap handling (`fixedcolormap`: 1 for light amplification, INVERSECOLORMAP for invulnerability, flickering in their last 128 tics); the renderer drawing walls, flats and sprites through one fixed colormap instead of the light tables (`R_SetupFrame`, `fixedcolormap` in r_segs.c/r_plane.c/r_things.c); the fuzz effect for MF_SHADOW things (`R_DrawFuzzColumn`, `fuzzoffset`, colormap 6 of the pixels around); the computer map revealing unseen lines on the automap in grey (`pw_allmap`, `AM_drawWalls`).
- **You'll build:** `fixedcolormap` on the player, set in `playerThink`; the fixed colormap through the wall, plane and sprite drawers; `drawFuzzColumn` for shadow sprites; `pw_allmap` passed to the automap's reveal.
- **Tests:** The fixed colormap for each power and its flicker; a fixed-colormap frame hash differs from the lit one and uses only that map; fuzz columns read the neighbouring pixels through colormap 6 with `fuzzoffset`'s pattern; the automap with the computer map shows unseen lines and not ML_DONTDRAW ones.
- **Observable outcome:** 📸 Freedoom2 MAP01 through light amplification and through invulnerability, and the automap with the computer map; screenshots.
- **Done when:** Every power-up that changes the picture is drawn.
- **Original refs:** `p_user.c` (`P_PlayerThink`), `r_main.c` (`R_SetupFrame`), `r_draw.c` (`R_DrawFuzzColumn`), `r_things.c` (`R_DrawVisSprite`), `am_map.c` (`AM_drawWalls`).
- **Size:** M

---

## Phase 11: Combat

### Lesson 41: Path traversal & intercepts
- **Goal:** Trace a line through the blockmap and get every line and thing it crosses, sorted by distance.
- **Concepts:** Walking a grid with a DDA (like Wolfenstein raycasting, but over blocks); `divline_t`; computing intercept fractions (`P_InterceptVector`); collect, sort and call back (`P_TraverseIntercepts`), with early stop; this one tool powers hitscan, use, sliding and autoaim. Replace the earlier minimal traces.
- **You'll build:** `src/core/sim/pathTraverse.ts` (`pathTraverse(x1, y1, x2, y2, flags, cb)`), with `use` and `slideMove` refactored onto it.
- **Tests:** Synthetic: traversal order and fractions; block-boundary edge cases (traces exactly along grid lines); earlier use and slide tests still pass.
- **Observable outcome:** 📸 A debug overlay draws a trace on the automap with its intercepts in order; earlier regression hashes still match; screenshot.
- **Done when:** All traces use `pathTraverse` and previous behaviour is unchanged (regression hashes match).
- **Original refs:** `p_maputl.c` (`P_PathTraverse`, `P_InterceptVector`, `P_TraverseIntercepts`, `PIT_AddLineIntercepts`, `PIT_AddThingIntercepts`).
- **Size:** M

### Lesson 42a: Weapon sprites: raise, lower, switch & fire
- **Goal:** Hold, switch and fire weapons as animations, with the weapon sprite and its muzzle flash drawn over the view.
- **Concepts:** Player sprites (`pspdef_t`: a weapon layer and a flash layer) running their own states, beside the body's; `weaponinfo`'s five states (up, down, ready, attack, flash); `A_WeaponReady`/`A_Lower`/`A_Raise`/`A_ReFire`/`A_CheckReload`/`A_GunFlash`/`A_Light0–2`; changing weapon through the ticcmd (`BT_CHANGE` and the weapon bits); `P_CheckAmmo`'s switch when you run dry; the weapon bob; the muzzle flash's `extralight`; `R_DrawPSprite` (a sprite at a fixed 1:1 scale, lit by the sector you stand in).
- **You'll build:** `src/core/sim/pspr.ts` (`setPsprite`, `movePsprites`, `setupPsprites`, `bringUpWeapon`), `src/core/sim/weapons.ts` (the weapon actions; firing animates, spends ammo and flashes, but fires no bullets yet), the weapon states in `weaponinfo`, `BT_CHANGE` and the 1–7 keys, and `drawPlayerSprites` in the renderer.
- **Tests:** Raise and lower timing; switching on `BT_CHANGE` (fist → chainsaw, shotgun → super shotgun); firing spends ammo, starts the flash and lights the view; holding fire refires; running dry switches weapon; the bob's offsets; where the weapon lands on a synthetic frame.
- **Observable outcome:** 📸 The pistol sits at the bottom of the 3D view and bobs as you walk; 1–3 lower one weapon and raise the next; Ctrl fires with a muzzle flash and the ammo counts down; screenshots of the pistol and of its flash.
- **Done when:** Weapons can be switched and fired (animation, ammo, flash, extralight) and are drawn on screen; earlier hashes still match with the weapon hidden.
- **Original refs:** `p_pspr.c` (`P_SetPsprite`, `P_MovePsprites`, `P_SetupPsprites`, `P_BringUpWeapon`, `P_CheckAmmo`, `P_FireWeapon`, the `A_*` weapon actions), `p_user.c` (the weapon change in `P_PlayerThink`), `g_game.c` (`G_BuildTiccmd`'s weapon keys), `d_items.c` (`weaponinfo`), `r_things.c` (`R_DrawPSprite`, `R_DrawPlayerSprites`).
- **Size:** M

### Lesson 42b: Hitscan: aim, bullets, puffs & blood
- **Goal:** Make the shots hit: the fist, pistol, shotguns and chaingun trace their bullets, puff walls, and bleed and hurt things.
- **Concepts:** `P_AimLineAttack` (vertical autoaim: `PTR_AimTraverse` narrows a slope window through openings) and `P_BulletSlope`'s ±5.6° retries; `P_LineAttack` (the hitscan trace: `PTR_ShootTraverse` stops at walls, no puff on the sky, the puff set 4 units short of the wall); `P_SpawnPuff`/`P_SpawnBlood` with P_Random jitter; `P_GunShot` spread and damage via `P_Random`; `A_Punch` (`MELEERANGE`, berserk); damage to barrels and monsters.
- **You'll build:** `src/core/sim/attack.ts` (`aimLineAttack`, `lineAttack`, `spawnPuff`, `spawnBlood`), and the bullets of `A_Punch`, `A_FirePistol`, `A_FireShotgun`, `A_FireShotgun2` and `A_FireCGun`.
- **Tests:** Hitscan hits the expected thing or wall on a synthetic map; autoaim finds a thing above or below; no puff on a sky wall; deterministic spread with a fixed RNG index.
- **Observable outcome:** 📸 Firing the pistol puffs walls and damages barrels and monsters; screenshot of a puff on a wall.
- **Done when:** You can shoot walls (puffs) and barrels or monsters (they take damage; a player's death is Lesson 47).
- **Original refs:** `p_map.c` (`P_AimLineAttack`, `PTR_AimTraverse`, `P_LineAttack`, `PTR_ShootTraverse`), `p_mobj.c` (`P_SpawnPuff`, `P_SpawnBlood`), `p_pspr.c` (`P_BulletSlope`, `P_GunShot`, `A_Punch`, `A_FirePistol`, `A_FireShotgun`, `A_FireShotgun2`, `A_FireCGun`).
- **Size:** M

### Lesson 43a: Missiles: rockets & plasma that fly and explode
- **Goal:** Fire rockets, plasma and the BFG ball as projectiles that fly through the level and explode on whatever they hit.
- **Concepts:** Missiles as mobjs (`MF_MISSILE`, no gravity, not in the blockmap) remembering who fired them (`target`); `P_SpawnPlayerMissile` (autoaim's slope *and* the angle it found, with three tries then straight ahead); `P_CheckMissileSpawn` (a half step out of the barrel, so a rocket fired into a wall bursts at once); missile collision in `PIT_CheckThing` (over and under, no hitting your own kind, damage `(P_Random % 8 + 1) × damage`) and `PIT_CheckLine` (impassable lines don't stop missiles); `P_XYMovement` → `P_ExplodeMissile`, the sky hack (`ceilingline`), no friction; `P_ZMovement` bursting on floors and ceilings; `P_MobjThinker` stopping when the move removed the thing.
- **You'll build:** `src/core/sim/missiles.ts` (`spawnPlayerMissile`, `checkMissileSpawn`, `explodeMissile`), the `MF_MISSILE` parts of `checkThing`, `checkLineAgainstBox`, `xyMovement`, `zMovement` and `mobjThinker`, `Mobj.target` and `Mobj.world`, and `A_FireMissile`, `A_FirePlasma`, `A_FireBFG`.
- **Tests:** Missile travel per tic; spawn inside a wall; impact on a wall, a floor, a ceiling and a thing; over and under; same-species; the sky hack; autoaim's angle.
- **Observable outcome:** 📸 A rocket flies down a MAP01 room and bursts on the far wall; screenshots of it in flight and exploding.
- **Done when:** The rocket launcher, plasma rifle and BFG fire projectiles that fly, explode on impact and hurt what they hit (splash damage is 43b).
- **Original refs:** `p_mobj.c` (`P_SpawnPlayerMissile`, `P_CheckMissileSpawn`, `P_ExplodeMissile`, `P_XYMovement`, `P_ZMovement`, `P_MobjThinker`), `p_map.c` (`PIT_CheckThing`, `PIT_CheckLine`), `p_pspr.c` (`A_FireMissile`, `A_FirePlasma`, `A_FireBFG`). A monster's `P_SpawnMissile` waits for Lesson 46.
- **Size:** M

### Lesson 43b: Splash damage & barrels
- **Goal:** Explosions hurt everything near them, barrels set each other off, and the BFG sprays its tracers.
- **Concepts:** `P_RadiusAttack` (the blockmap box around the blast, `P_BlockThingsIterator`, distance falloff from the edge of the victim's box, the Cyberdemon and Spider Mastermind shrugging it off, the sight check); `A_Explode`; a barrel's death running `A_Explode`, so one blast chains into the next; `A_BFGSpray` (40 tracers from the shooter, `MT_EXTRABFG`, 15 rolls of `P_Random & 7`).
- **You'll build:** `radiusAttack` in `attack.ts`, `A_Explode`, `A_BFGSpray`, and a stand-in sight check that Lesson 44 replaces.
- **Tests:** Splash damage falloff; immune bosses; a barrel chain reaction on a synthetic map; BFG spray damage with a fixed RNG.
- **Observable outcome:** 📸 A rocket bursting beside MAP01's barrel room kills one barrel, whose blast sets off the other two; screenshots of the burst and of the chain mid-explosion.
- **Done when:** Rockets and barrels do splash damage and barrels chain-explode; the BFG's spray hurts what the shooter faces.
- **Original refs:** `p_map.c` (`P_RadiusAttack`, `PIT_RadiusAttack`), `p_maputl.c` (`P_BlockThingsIterator`), `p_enemy.c` (`A_Explode`), `p_pspr.c` (`A_BFGSpray`).
- **Size:** S

### Lesson 43c: The chainsaw & gun-activated lines
- **Goal:** The chainsaw pulls you onto what it cuts, and shooting a switch line works it.
- **Concepts:** `A_Saw` (melee at `MELEERANGE + 1`; the pull: snapped to just short of a target well off to one side, nudged a step past one nearly ahead, so the view wobbles; `MF_JUSTATTACKED`); `P_ShootSpecialLine` (gun-activated lines 24, 46, 47, worked by every special line the trace reaches, from either side; only 46 for monsters).
- **You'll build:** `A_Saw`, `shootSpecialLine` and its call from `lineAttack`.
- **Tests:** The saw's damage and turn with a fixed RNG; no kickback from the saw; shooting each gun line; monsters only open 46.
- **Observable outcome:** 📸 One pistol shot at freedoom2 MAP08's gun-activated door (line 707) opens it; screenshots of it shut and opening.
- **Done when:** All player weapons work, and gun-activated lines respond to shots.
- **Original refs:** `p_pspr.c` (`A_Saw`), `p_spec.c` (`P_ShootSpecialLine`).
- **Size:** S

### Lesson 44: Line of sight
- **Goal:** Decide whether one thing can see another, quickly and exactly.
- **Concepts:** REJECT as an early-out; `P_CheckSight` walking the BSP (not the blockmap) between two points; checking each crossed two-sided line's opening against top and bottom sight slopes; `validcount` again; why this is separate from hitscan.
- **You'll build:** `src/core/sim/sight.ts` (`checkSight(a, b)`, `crossBSPNode`, `crossSubsector`).
- **Tests:** Synthetic: wall blocks sight; a window allows it; a raised floor blocks low sight; REJECT bit early-out; symmetry sanity checks.
- **Observable outcome:** 📸 A debug overlay colours every monster on MAP01 by whether it can see the player; screenshot.
- **Done when:** A debug overlay can colour every monster on MAP01 by whether it sees the player.
- **Original refs:** `p_sight.c` (`P_CheckSight`, `P_CrossBSPNode`, `P_CrossSubsector`, `P_DivlineSide`).
- **Size:** S

### Lesson 45: Monster AI I: look, wake & chase
- **Goal:** Monsters notice the player (by sight or sound) and chase them around obstacles.
- **Concepts:** `A_Look` (sight cone, `P_LookForPlayers`, ambush flag); sound propagation through sectors (`P_NoiseAlert`, `P_RecursiveSound`, sound-blocking lines); `A_Chase`: 8-direction movement (`movedir`), `P_NewChaseDir` (pick a direction toward the target with fallbacks), `P_Move`/`P_TryWalk`, `movecount`; reaction time; why monsters "feel" alive with such a simple algorithm.
- **You'll build:** `src/core/sim/enemy.ts` (`look`, `chase`, `newChaseDir`, `move`, `noiseAlert`).
- **Tests:** Synthetic: a monster with line of sight wakes; noise wakes monsters in connected sectors but not past sound-blockers; chase direction selection toward the target; deterministic path regression.
- **Observable outcome:** 📸 Firing wakes monsters, which chase you around corners: one shot from (1680, −80) on MAP01, screenshots of a zombie turning the corner and arriving. A test prints a monster's chase directions over N tics.
- **Done when:** Firing in MAP01 wakes monsters, which then chase you around corners. (Also added: vanilla's `-nomonsters`, `?nomonsters=1`, for specs about map mechanics.)
- **Original refs:** `p_enemy.c` (`A_Look`, `A_Chase`, `P_NewChaseDir`, `P_Move`, `P_TryWalk`, `P_LookForPlayers`, `P_NoiseAlert`, `P_RecursiveSound`).
- **Size:** M

### Lesson 46a: Monsters attack: melee & bullets
- **Goal:** Awake monsters decide when to attack, and the zombies, shotgunners, chaingunners, spider mastermind and demons shoot or bite.
- **Concepts:** `A_Chase`'s attack half (melee first, then missile; `movecount` and `reactiontime` hold fire; `MF_JUSTATTACKED` makes it walk between attacks); `P_CheckMeleeRange` (MELEERANGE − 20 + the target's radius, in sight); `P_CheckMissileRange` (in sight, `MF_JUSTHIT` fights back at once, a P_Random roll against distance, firing more often without a melee attack, per-type tweaks); `A_FaceTarget` then a hitscan shot (`P_AimLineAttack` and a jittered `P_LineAttack`); refire checks (`A_CPosRefire`, `A_SpidRefire`); a monster's bullets working gun lines.
- **You'll build:** `checkMeleeRange`, `checkMissileRange` and the attack half of `A_Chase` in `enemy.ts`; `A_PosAttack`, `A_SPosAttack`, `A_CPosAttack`, `A_CPosRefire`, `A_SpidRefire`, `A_SargAttack`.
- **Tests:** Melee and missile range maths; the missile roll by distance and type; each attack's damage and aim with a fixed RNG; refire giving up when the target hides; attack timing in `A_Chase`.
- **Observable outcome:** 📸 On MAP01 a zombie that has come for you stops and shoots; your health drops; screenshot of the shot.
- **Done when:** Zombies, shotgunners, chaingunners and demons attack the player in MAP01 as in vanilla.
- **Original refs:** `p_enemy.c` (`A_Chase`, `P_CheckMeleeRange`, `P_CheckMissileRange`, `A_PosAttack`, `A_SPosAttack`, `A_CPosAttack`, `A_CPosRefire`, `A_SpidRefire`, `A_SargAttack`).
- **Size:** M

### Lesson 46b: Monster missiles
- **Goal:** Imps, cacodemons, barons, arachnotrons, cyberdemons, mancubi and revenants throw their projectiles, and the melee-or-missile monsters claw up close.
- **Concepts:** `P_SpawnMissile` (aimed at the target, thrown off by MF_SHADOW, `momz` from the height difference over the flight time); melee-or-missile actions (`A_TroopAttack`, `A_HeadAttack`, `A_BruisAttack`); `A_BspiAttack`, `A_CyberAttack`; the mancubus's spread (`A_FatRaise`, `A_FatAttack1–3`); the revenant's punch (`A_SkelWhoosh`, `A_SkelFist`) and homing rocket (`A_SkelMissile`, `A_Tracer`, steering every 4th tic and leaving smoke).
- **You'll build:** `spawnMissile` in `missiles.ts`; the actions above in `enemy.ts`.
- **Tests:** A missile's angle, speed and `momz` towards a target; MF_SHADOW fuzz; each action's missiles; the mancubus fan; the tracer's turn per step.
- **Observable outcome:** 📸 An imp's fireball flies at you on MAP01; screenshot in flight.
- **Done when:** Every projectile-throwing monster attacks as in vanilla.
- **Original refs:** `p_mobj.c` (`P_SpawnMissile`), `p_enemy.c` (`A_TroopAttack`, `A_HeadAttack`, `A_BruisAttack`, `A_BspiAttack`, `A_CyberAttack`, `A_FatRaise`, `A_FatAttack1–3`, `A_SkelWhoosh`, `A_SkelFist`, `A_SkelMissile`, `A_Tracer`).
- **Size:** M

### Lesson 46c: Pain, death & infighting
- **Goal:** Monsters flinch, die properly (scream, fall, gib, leave a corpse you can walk over) and turn on whoever hurts them.
- **Concepts:** `A_Pain`, `A_Scream`, `A_XScream`, `A_Fall` (a corpse stops being solid); `P_DamageMobj`'s retarget (`target` = the attacker, `threshold` = BASETHRESHOLD, a sleeping monster woken to its see state, the arch-vile exception); `A_Chase` counting `threshold` down and, in a netgame, looking for a better target; `P_KillMobj` with a killer; infighting.
- **You'll build:** `Mobj.threshold`; the retarget in `damageMobj`; `A_Pain`, `A_Scream`, `A_XScream`, `A_Fall`; the threshold part of `A_Chase`.
- **Tests:** Retarget and threshold; waking a sleeping monster by shooting it; corpses not blocking; an infighting switch when one monster's shot hits another.
- **Observable outcome:** 📸 Two monsters on MAP01 fight each other after a stray shot; screenshot of the fight.
- **Done when:** Combat in MAP01 plays like the original: monsters flinch, die, drop items and infight.
- **Original refs:** `p_inter.c` (`P_DamageMobj`, `P_KillMobj`), `p_enemy.c` (`A_Pain`, `A_Scream`, `A_XScream`, `A_Fall`, `A_Chase`).
- **Size:** M

### Lesson 46d: Special monsters: lost souls, pain elementals & arch-viles
- **Goal:** The monsters with attacks of their own: charging skulls, skull spawners and the resurrecting, fire-casting arch-vile.
- **Concepts:** `A_SkullAttack` and MF_SKULLFLY (a charge that slams into what it hits); `A_PainAttack`/`A_PainDie` spawning lost souls (the 20-soul limit); the arch-vile: `A_VileChase` raising corpses (`PIT_VileCheck`), `A_VileStart`, `A_VileTarget`, `A_VileAttack`, its fire (`A_StartFire`, `A_Fire`, `A_FireCrackle`); the walk-sound actions (`A_Metal`, `A_BabyMetal`, `A_Hoof`) that also chase.
- **You'll build:** Those actions in `enemy.ts`; the MF_SKULLFLY parts of `checkThing`, `damageMobj` and `zMovement`.
- **Tests:** A charge and its slam; soul spawning and the limit; a corpse raised; the vile's fire following its target and the blast.
- **Observable outcome:** 📸 An arch-vile raises a corpse; screenshot.
- **Done when:** Lost souls, pain elementals and arch-viles behave as in vanilla. (`A_BossDeath` and `A_KeenDie` are Lesson 48c's.)
- **Original refs:** `p_enemy.c` (`A_SkullAttack`, `A_PainAttack`, `A_PainDie`, `A_VileChase`, `A_VileStart`, `A_VileTarget`, `A_VileAttack`, `A_StartFire`, `A_Fire`, `A_FireCrackle`, `A_Metal`, `A_BabyMetal`, `A_Hoof`), `p_map.c` (`PIT_CheckThing`), `p_mobj.c` (`P_ZMovement`).
- **Size:** M

### Lesson 47: Damage, player death & restart
- **Goal:** The player takes damage through armour, can die and respawns at the level start.
- **Concepts:** `P_DamageMobj` (armour absorption ratios, thrust from damage, pain, retarget); player damage palette (`damagecount`); `P_DeathThink` (camera drops, faces the killer); `G_DoReborn` and level restart; god mode as a debug cheat.
- **You'll build:** Full `damageMobj` in `interaction.ts`, `deathThink` in `player.ts`, and reborn in `Game.ts`.
- **Tests:** Damage with green and blue armour; thrust direction and magnitude; death → restart flow; damage palette selection.
- **Observable outcome:** 📸 You can die, see the death view drop to the floor and restart the level; screenshot of the death view.
- **Done when:** You can die in MAP01, see the death view and restart.
- **Original refs:** `p_inter.c` (`P_DamageMobj`), `p_user.c` (`P_DeathThink`, `P_PlayerThink`), `g_game.c` (`G_DoReborn`, `G_PlayerReborn`).
- **Size:** S

### Lesson 48a: Level flow
- **Goal:** Exit a level and carry your weapons, ammo, armour and health to the next.
- **Concepts:** Exit specials (normal and secret; switches 11 and 51, walk-over lines 52 and 124, sector special 11); why an exit is only noted and acted on at the start of the next tic (`gameaction`); `G_ExitLevel` → `G_DoCompleted` → `G_WorldDone` → next map; what a player keeps and loses; the `gamestate` machine (`GS_LEVEL`, `GS_INTERMISSION`, `GS_FINALE`); map order for episodic vs MAPxx WADs.
- **You'll build:** `src/core/game/mapOrder.ts` (`nextMap`), a `gamestate` machine in `Game.ts` (`initNew(skill, map)`, exits, `worldDone`), `finishLevel` in `player.ts`.
- **Tests:** Exit → next map name for both naming schemes; what's kept and lost; each exit special; dying then restarting vs exiting while dead.
- **Observable outcome:** 📸 Exiting MAP01 loads MAP02 with your inventory carried over; screenshot. A test prints the map sequence for both naming schemes.
- **Done when:** You can play from MAP01 into MAP02 (intermission screen comes in Lesson 52b; a placeholder is fine).
- **Original refs:** `g_game.c` (`G_InitNew`, `G_DoLoadLevel`, `G_ExitLevel`, `G_SecretExitLevel`, `G_DoCompleted`, `G_PlayerFinishLevel`, `G_WorldDone`), `p_mobj.c` (`P_SpawnPlayer`), `p_setup.c`.
- **Size:** M

### Lesson 48b: Skill levels
- **Goal:** All five skill levels play as they should, Nightmare included.
- **Concepts:** What skill already changes (which things spawn, double ammo, half damage, monsters that don't wait to attack) in one table; fast monsters (quicker demon frames and missiles: the original edits its shared tables, we look the values up per game); no reaction time on Nightmare; monsters respawning on Nightmare (`P_NightmareRespawn`).
- **You'll build:** `src/core/sim/fast.ts` (`stateTics`, `flyingSpeed`), `reactiontime` at spawn, `nightmareRespawn` in `spawn.ts`, called from `mobjThinker`.
- **Tests:** Fast values on Nightmare only; respawn timing, place and fog; a blocked spot doesn't respawn.
- **Observable outcome:** 📸 On Nightmare a killed monster comes back in a green flash where it started; screenshot. A test prints the table of what each skill changes.
- **Done when:** Each skill's effects match vanilla.
- **Original refs:** `g_game.c` (`G_InitNew`), `p_mobj.c` (`P_SpawnMobj`, `P_MobjThinker`, `P_NightmareRespawn`), `p_enemy.c`.
- **Size:** S

### Lesson 48c: Boss deaths
- **Goal:** Killing the last boss of a level opens the way out, or ends the level.
- **Concepts:** Scripting by map number: "when the last of these dies on this map, move this sector"; checking the thinker list for living brothers; junk lines that carry only a tag.
- **You'll build:** `src/core/sim/bosses.ts`: a table of boss deaths, `A_BossDeath` and `A_KeenDie`.
- **Tests:** The table of maps, monsters and effects; nothing happens while one is alive or every player is dead.
- **Observable outcome:** 📸 Killing MAP07's last mancubus lowers a wall; screenshots. A test prints the table of what each boss death does.
- **Done when:** Boss deaths work as in vanilla. (The MAP30 brain has no lesson yet.)
- **Original refs:** `p_enemy.c` (`A_BossDeath`, `A_KeenDie`).
- **Size:** S

---

## Phase 12: UI, audio & polish

### Lesson 49: Fonts & HUD messages
- **Goal:** Draw text with the WAD's font and show pickup and status messages.
- **Concepts:** Fonts as patch lumps per character (`STCFN033`…); text widgets; message timeouts in tics; the original's uppercase-only font; centring.
- **You'll build:** `src/core/ui/font.ts` (`loadFont`, `drawText`, `textWidth`) and `src/core/ui/hud.ts` (message line, map title on the automap).
- **Tests:** Text width maths; character mapping; message expiry timing; hash of rendered text.
- **Observable outcome:** 📸 Picking up an item shows a HUD message that disappears after the original duration; screenshot of the message.
- **Done when:** Picking up an item shows a message that goes after the original duration (4 seconds).
- **Original refs:** `hu_stuff.c` (`HU_Init`, `HU_Ticker`, `HU_Drawer`), `hu_lib.c`.
- **Size:** S

### Lesson 50: The status bar
- **Goal:** A working status bar: ammo, health, armour, arms, keys and face.
- **Concepts:** The `STBAR` background patch; big and small number widgets; key icons; the face state machine (look direction, pain, grin, ouch) driven by player state and `M_Random`; drawing only what changed (and why we don't need to).
- **You'll build:** `src/core/ui/statusbar.ts` (`loadStatusBar`, `StatusBar`: `ticker`, `drawer`); the automap's height is reduced to 168, as the 3D view's already is.
- **Tests:** Number widget rendering; face state transitions for damage directions; hash of the status bar with known player stats.
- **Observable outcome:** 📸 The status bar shows live ammo, health, armour, keys and the face; screenshot with known player stats.
- **Done when:** The status bar reflects live player state during play.
- **Original refs:** `st_stuff.c` (`ST_Ticker`, `ST_Drawer`, `ST_updateFaceWidget`), `st_lib.c`.
- **Size:** M

### Lesson 51a: The title screen & menus
- **Goal:** The game boots to a title screen, with a menu to start a new game at any skill or quit back to the title.
- **Concepts:** Menu definitions as data (items, routines, previous menu); the responder chain (menu → title → HUD → automap → game); the skull cursor animation; messages that wait for a yes; the menu pausing the game; the title's page loop (attract mode, without its demos until Lesson 57).
- **You'll build:** `src/core/ui/menu.ts` (menu tree, responder, ticker, drawer), `src/core/ui/title.ts` (the pages), a responder chain in `Game.ts` and the `demoscreen` gamestate; Tab for the automap.
- **Tests:** Menu navigation; responder priority (the menu eats input); New Game → skill → level start flow; nightmare asks first.
- **Observable outcome:** 📸 The game boots to a title screen, and you can start a new game at any skill from the menu; screenshot of the skill menu.
- **Done when:** The game boots to a title screen, and you can start a new game at any skill from the menu.
- **Original refs:** `m_menu.c` (`M_Responder`, `M_Drawer`, `M_Ticker`, menu tables), `d_main.c` (`D_ProcessEvents`, `D_PageTicker`, `D_AdvanceDemo`), `g_game.c` (`G_Responder`, `G_DeferedInitNew`).
- **Size:** M

### Lesson 51b: The options menu
- **Goal:** An options page: screen size, mouse sensitivity, messages on or off, and end game.
- **Concepts:** Sliders (the thermometer widget); items that act on left and right; rebuilding the projection tables for a smaller view (`R_SetViewSize`), and the border around it; mouse movement into the TicCmd.
- **You'll build:** The options menu in `src/core/ui/menu.ts`; a view window smaller than the screen; `src/platform/browser` mouse input.
- **Tests:** Slider limits; view sizes against vanilla's; mouse movement to `angleturn`; messages off.
- **Observable outcome:** 📸 Change the view size and mouse sensitivity from the menu and see and feel the difference; screenshot of a small view with its border.
- **Done when:** Screen size, sensitivity and messages can all be changed from the menu during play.
- **Original refs:** `m_menu.c` (`M_DrawOptions`, `M_DrawThermo`, `M_SizeDisplay`, `M_ChangeSensitivity`), `r_main.c` (`R_SetViewSize`, `R_ExecuteSetViewSize`), `r_draw.c` (`R_FillBackScreen`), `g_game.c` (`G_BuildTiccmd`'s mouse half).
- **Size:** M

### Lesson 52a: The screen melt
- **Goal:** The old screen melts away down the glass whenever the game changes what it's showing.
- **Concepts:** Two finished screens and a picture made from both; per-column random start offsets (`M_Random`), each a step from its neighbour's; columns that speed up as they fall; when to melt (`wipegamestate`), and the game standing still meanwhile.
- **You'll build:** `src/core/ui/wipe.ts`; `Game#wipegamestate`; the shell's melt.
- **Tests:** Column offsets are deterministic for a given `M_Random` index; a column's fall, tic by tic; the melt ends in the expected number of tics; which changes melt.
- **Observable outcome:** 📸 Starting a level melts the title away; screenshot mid-melt.
- **Done when:** Starting a level melts the screen.
- **Original refs:** `f_wipe.c` (`wipe_initMelt`, `wipe_doMelt`), `d_main.c` (`D_Display`).
- **Size:** S

### Lesson 52b: The intermission
- **Goal:** Finishing a level shows its stats before the next one.
- **Concepts:** Counting percentages up a step at a time (kills, items, secrets, time against par); a press that skips the count, then moves on; the "entering" screen; the map background with its splats for ExMy WADs.
- **You'll build:** `src/core/ui/intermission.ts`, in place of `Game`'s placeholder.
- **Tests:** Count timing; skipping; what's shown for a known tally; percentages with nothing to find.
- **Observable outcome:** 📸 Finishing a level shows its kills, items, secrets and time; screenshot.
- **Done when:** Finishing a level shows stats before the next one.
- **Original refs:** `wi_stuff.c` (`WI_Start`, `WI_Ticker`, `WI_Drawer`), `g_game.c` (`G_DoCompleted`).
- **Size:** M

### Lesson 52c: The finale
- **Goal:** Story text at the end of an episode, and after some MAPxx levels.
- **Concepts:** Text that types itself out over a tiled floor; which maps have a text; what follows it (a picture, the next level, or the title). The words are our own: the original's are commercial text.
- **You'll build:** `src/core/ui/finale.ts`, wired into the `finale` gamestate.
- **Tests:** Text pacing; which maps stop for it; where it goes next.
- **Observable outcome:** 📸 Finishing an episode types out a text; screenshot part-way through.
- **Done when:** The end of an episode shows a text and then a picture.
- **Original refs:** `f_finale.c` (`F_StartFinale`, `F_TextWrite`, `F_Ticker`).
- **Size:** S

### Lesson 53a: Sound effects
- **Goal:** Decode DMX sound lumps and play them through WebAudio when the sim emits sound events.
- **Concepts:** DMX format (`DS*` lumps: format 3, sample rate, sample count, 8-bit unsigned PCM with padding); core emits *events* (`{sfx, origin}`) and never plays audio itself; WebAudio `AudioBuffer` creation and resampling; the browser autoplay unlock.
- **You'll build:** `src/core/audio/dmx.ts` (decoder), `src/core/audio/sounds.ts` (the sounds' names, `startSound`), `Game#sounds`, and `src/platform/browser/audio.ts` (WebAudio player); the sounds of doors, weapons, missiles and pickups.
- **Tests:** Decoder on a synthetic DMX lump; every sound in Freedoom decodes; the sim emits the expected sound events for a pistol shot; Playwright: the audio context unlocks on first input, and a shot reaches the speakers.
- **Observable outcome:** Doors, weapons and pickups make sounds you can hear. A test prints the sound events emitted by a pistol shot.
- **Done when:** Doors, weapons and pickups make sounds.
- **Original refs:** `s_sound.c` (`S_StartSound`), `sounds.c`/`sounds.h` (`S_sfx`), `i_sound.c`.
- **Size:** M

### Lesson 53b: Giving everything a voice
- **Goal:** Everything else that makes a sound makes it.
- **Concepts:** Sound sets picked at random (`posit1`–`3`) and what that does to demo sync; sounds that repeat while something moves (`leveltime & 7`); sounds made outside a level (menus, the intermission).
- **You'll build:** The missing `startSound` calls: monsters (sight, attack, pain, death, active), the player's cries, lifts, floors, ceilings, switches, teleports, the menu and the intermission.
- **Tests:** The events of a monster waking, attacking and dying; a lift's start and stop; the menu's sounds.
- **Observable outcome:** Play a level with your eyes shut and know what's going on. A test prints a zombie's life in sounds.
- **Done when:** Monsters, movers, switches and menus make sounds.
- **Original refs:** `p_enemy.c`, `p_floor.c`, `p_plats.c`, `p_ceilng.c`, `p_switch.c`, `m_menu.c`, `wi_stuff.c`.
- **Size:** M

### Lesson 54: Positional sound & channels
- **Goal:** Sounds pan and attenuate by position, with limited channels and priority.
- **Concepts:** `S_AdjustSoundParams`: distance attenuation (`S_CLOSE_DIST`, `S_CLIPPING_DIST`) and stereo separation from angle; 8 channels with priority-based stealing; origin-tracked sounds updating as things move; one sound per origin (a monster's new sound cuts its old one).
- **You'll build:** A channel manager in `src/core/audio/channels.ts` (pure logic: volume and separation per channel per tic); the platform applies them via `GainNode`/`StereoPannerNode`.
- **Tests:** Attenuation and separation values for known positions; channel stealing by priority; origin replacement.
- **Observable outcome:** A monster on your left is heard on the left and quieter when far away. A test prints volume and separation for positions around the listener.
- **Done when:** A monster to your left is heard on the left, quieter when far away.
- **Original refs:** `s_sound.c` (`S_AdjustSoundParams`, `S_getChannel`, `S_UpdateSounds`, `S_StopSound`).
- **Size:** S

### Lesson 55a: Reading the music: MUS & MIDI
- **Goal:** Turn a music lump, MUS or MIDI, into one list of timed note events.
- **Concepts:** Music as instructions rather than recordings; MUS (a compact MIDI-like format: header, event types, delta times at 140 Hz, channel 15 = percussion); how MUS maps to MIDI; standard MIDI files (tracks, running status, the tempo map), which is what Freedoom's music lumps are; level → music lump mapping.
- **You'll build:** `src/core/audio/mus.ts` and `src/core/audio/midi.ts` (parsers → the same event list with absolute times), and `src/core/audio/music.ts` (the event type, which lump each level plays, `loadSong`).
- **Tests:** Parsers on synthetic data for all event types; delta-time decoding; tempo maths; the same tune in both formats gives the same events; every music lump in Freedoom parses.
- **Observable outcome:** A test prints the first events of a real music lump as a readable event list.
- **Done when:** Every level's music lump turns into a list of notes.
- **Original refs:** `s_sound.c` (`S_Start`, `S_ChangeMusic`), `sounds.c` (`S_music`), the MUS format spec.
- **Size:** S

### Lesson 55b: Playing the music
- **Goal:** Play the note events with a simple WebAudio synth.
- **Concepts:** A sequencer scheduling against `AudioContext.currentTime` (look-ahead scheduling); a simple oscillator and envelope synth as a stand-in instrument; percussion from noise; looping; music for the title, the intermission and the finale.
- **You'll build:** `src/platform/browser/sequencer.ts`, `src/platform/browser/simpleSynth.ts`, and `Game#music` (which song should be playing).
- **Tests:** The sequencer against a fake clock (nothing late, nothing twice, looping); which song each game state plays; Playwright: music reaches the speakers after the first input.
- **Observable outcome:** Each level plays its music with a basic synth.
- **Done when:** Each level plays its music (with a basic synth timbre).
- **Original refs:** `s_sound.c` (`S_ChangeMusic`, `S_StartMusic`), `i_sound.c` (`I_PlaySong`).
- **Size:** M

### Lesson 56a *(stretch)*: FM synthesis with GENMIDI
- **Goal:** Read the WAD's instrument bank, and turn one of its instruments into sound with FM synthesis.
- **Concepts:** FM synthesis basics (carrier and modulator operators, envelopes, feedback); decibels and why the chip adds instead of multiplying; the `GENMIDI` lump (`#OPL_II#` header, 175 instruments, 2 voices each).
- **You'll build:** `src/core/audio/genmidi.ts` (parser), and `src/platform/browser/opl/operator.ts` and `fmVoice.ts` (one voice, as pure number-crunching).
- **Tests:** GENMIDI parsing; envelope stage maths; pitch; how modulation adds overtones.
- **Observable outcome:** A test prints the operator settings of a GENMIDI instrument, and another the overtones that modulation adds.
- **Done when:** An instrument from the WAD makes a note of the right pitch that rises, holds and dies away as its settings say.
- **Original refs:** `GENMIDI` lump format, YM3812 (OPL2) documentation (the original used a closed-source sound library, so this lesson works from the format specs).
- **Size:** S

### Lesson 56b *(stretch)*: The OPL2 sound chip
- **Goal:** Replace the simple synth with nine FM voices playing the WAD's instruments.
- **Concepts:** Voice allocation across 9 OPL channels, and which note to give up when they run out; layered instruments (two voices a note); generating samples in an `AudioWorklet`.
- **You'll build:** the rest of `src/platform/browser/opl/`: the chip (nine voices), the allocator, and the worklet that plays them.
- **Tests:** Voice-allocation stealing rules; volume and bends (the OPL2 is mono, so there's no pan); Playwright: FM music reaches the speakers.
- **Observable outcome:** Music plays through the FM synth and sounds period-correct.
- **Done when:** Music sounds recognisably like period-correct FM music.
- **Original refs:** `i_sound.c` (`I_PlaySong`), DMX/OPL documentation.
- **Size:** M

---

## Phase 13: Capstone & hand-off

### Lesson 57: Demo playback: the determinism test
- **Goal:** Play back the WAD's recorded demos in sync, proving the sim is faithful.
- **Concepts:** Demo format (v1.9 header: version, skill, episode, map, flags, players; 4-byte ticcmds; `0x80` terminator); `G_ReadDemoTiccmd` (the low byte of `angleturn` is dropped, a VANILLA QUIRK); how desyncs happen (one wrong `P_Random` call, one rounding difference) and how to debug them: per-tic state hashes, bisecting to the first divergent tic, and diffing mobj state; attract-mode demo loop.
- **You'll build:** `src/core/game/demo.ts` (parse and play back), a per-tic sim state hash, a demo debug tool (`tools/demo-trace.ts` printing per-tic player position and RNG index), and attract mode on the title screen.
- **Tests:** Demo header parsing; ticcmd decoding; end-of-demo state regression (final player position, kills and RNG index). The goal is the demo running to completion; full sync is the stretch.
- **Observable outcome:** 📸 The title screen plays DEMO1 in attract mode, and `tools/demo-trace.ts` prints per-tic player position and RNG index; screenshot of the demo's final tic.
- **Done when:** DEMO1 from the reference WAD plays through, the desync tools exist, and any desyncs found are documented with a root cause or fixed.
- **Original refs:** `g_game.c` (`G_DoPlayDemo`, `G_ReadDemoTiccmd`, `G_CheckDemoStatus`), `d_main.c` (`D_AdvanceDemo`).
- **Size:** M (desync hunting may spawn follow-up lessons)

### Lesson 58: Headless runner: hand-off to the MCP phase
- **Goal:** Run the full game headless in Node with a `step(ticcmds) → observation` API and PNG screenshots.
- **Concepts:** Why our architecture makes this trivial (core never touched the DOM); a session API (`createSession({wad, map, skill})`, `step(cmds, n)`, `observe()`, `screenshot()`); observations (framebuffer, player stats, position, visible things, game state); encoding a framebuffer to PNG in Node; snapshot and restore of sim state for agent exploration; what the MCP server will add next.
- **You'll build:** `src/platform/node/Session.ts`, `src/platform/node/png.ts` and `tools/headless-demo.ts` (runs N tics with scripted ticcmds and saves PNGs).
- **Tests:** Headless session determinism (same inputs → same framebuffer hash as the browser); screenshot PNG validity; snapshot and restore round-trip.
- **Observable outcome:** `npx tsx tools/headless-demo.ts` writes PNG screenshots from Node that match the browser's framebuffer hashes.
- **Done when:** `npx tsx tools/headless-demo.ts` produces screenshots identical to the browser for the same inputs, ready for the MCP server.
- **Original refs:** `d_main.c` (`D_DoomMain` init order), `g_game.c` (`G_Ticker`); no direct original equivalent.
- **Size:** M

---

## Phase 14: Agents play (MCP)

Requirements, with the numbers cited below, are in [`mcp-requirements.md`](mcp-requirements.md). The design is in [`architecture.md`](architecture.md), section 4.

**For every lesson in this phase and the next**, "Done when" also includes: `git diff main -- src/core` is empty (G1), and `src/agent` imports no Node, DOM or platform code (G3).

### Lesson 59: A run: loadouts & attempts
- **Goal:** Start straight in a level with a set loadout, and know when the attempt has ended and how.
- **Concepts:** A *run* (one map and skill, until it's finished) made of *attempts* (one life each); the run as a state machine; why the wrapper must stop at death (a press of use would restart the level by itself) and at the exit; a loadout as a rule plus overrides; why it goes on before the first tic, and why it has to be recorded.
- **You'll build:** `src/agent/` with its own architecture test; the headless game moved there from `src/platform/node/Session.ts`, which keeps only the PNG half, so a browser can use it too; `src/agent/run.ts` and `src/agent/config/loadouts.ts`.
- **Tests:** Loadouts by map and skill, and an override; the same loadout after a restart; the run stops on the tic the player dies or exits; Lesson 58's tests still pass.
- **Observable outcome:** A test prints the loadout for several maps at each skill, and a scripted run that dies, restarts and dies again.
- **Done when:** A run starts on any map at any skill with its loadout, and ends as `died` or `completed`. (R2–R4, P5, P7)
- **Original refs:** `g_game.c` (`G_InitNew`, `G_PlayerReborn`, `G_DoReborn`, `G_ExitLevel`), `p_inter.c` (`P_GiveWeapon`, `P_GiveAmmo`).
- **Size:** M

### Lesson 60: Command slips
- **Goal:** Turn "forward 10, then turn left and fire for 5" into ticcmds, and run them as one turn.
- **Concepts:** An action vocabulary for a model (names, not numbers); actions in sequence and at the same time; turning by degrees rather than by guesswork; a turn's budget of tics; stopping early, like an `AbortSignal`; errors that tell the agent how to fix its slip.
- **You'll build:** `src/agent/slip.ts` (check a slip, turn it into ticcmds), `src/agent/turn.ts` (run it a tic at a time, stop early) and `src/agent/config/limits.ts`.
- **Tests:** Each action's ticcmds; overlapping actions; turning 90 degrees turns 90 degrees; 17 tics with a monster in view and 70 without; stopping when hurt and when a monster appears; no slip can go faster than a player could; bad slips.
- **Observable outcome:** A test plays a few slips and prints, for each, the tics used and why the turn ended.
- **Done when:** A run can be played with slips alone, and every turn says how long it lasted and why it stopped. (P1–P4)
- **Original refs:** `g_game.c` (`G_BuildTiccmd`), `d_ticcmd.h`.
- **Size:** M

### Lesson 61: What's in view: monsters & things
- **Goal:** Describe the things in view in a few short lines of text.
- **Concepts:** Text as a rendering target; what a token costs, and which details earn theirs; fairness: line of sight, and light (Lesson 58 left open that it lists monsters too dark to see); describing by looks, not by engine names; grouping and rounding.
- **You'll build:** `src/agent/view/things.ts`, `src/agent/view/format.ts` and `src/agent/config/looks.ts` (how each thing looks, in words).
- **Tests:** Distance, side and height of things at known places; nothing behind walls or in the dark; every kind of thing a map can hold has a description; no engine names in the text; a limit on its length.
- **Observable outcome:** 📸 A screenshot of Freedoom's MAP14 beside the text an agent gets for the same moment.
- **Done when:** You can point at everything the text mentions in the picture. (V1–V3)
- **Original refs:** `r_things.c` (`R_ProjectSprite`), `p_sight.c` (`P_CheckSight`).
- **Size:** M

### Lesson 62: What's in view: the room
- **Goal:** Describe the space in view: walls, openings, steps, drops and ceilings.
- **Concepts:** Sampling the view with a fan of rays, like a very low-resolution depth buffer; what each two-sided line means for a player (a step up of 24 or less, a drop, a gap too low to fit through); floors, doors and switches by looks; merging neighbouring rays that say the same.
- **You'll build:** `src/agent/view/room.ts` and `src/agent/view/view.ts` (the whole standard view: status, message, things, room).
- **Tests:** Synthetic rooms: a wall's distance, a step, a ledge too high, a drop, a low ceiling, a door; looking changes nothing in the sim; a limit on the whole view's length.
- **Observable outcome:** 📸 The same scene as a picture, with its rays drawn on the automap, and as text.
- **Done when:** From the text alone, you can tell which ways out of a room a player could take. (V1–V3)
- **Original refs:** `p_maputl.c` (`P_PathTraverse`, `P_LineOpening`), `p_map.c` (`P_TryMove`).
- **Size:** M

### Lesson 63: The journal: remembering a run
- **Goal:** Record everything that happens in a run, and answer questions about it briefly.
- **Concepts:** An append-only event log, with summaries worked out from it (event sourcing); what's worth remembering (places, damage and its cause, pickups, messages, comments, lessons learned); a "catch me up" summary that's enough to carry on after a cleared context; paging; storage behind an interface.
- **You'll build:** `src/agent/journal.ts`, `src/agent/history.ts`, a store interface with an in-memory version, and `src/platform/node/runStore.ts` (one folder a run under `runs/`, gitignored).
- **Tests:** The events of a scripted run; summaries of this attempt and earlier ones; a run read back from disk; exact inputs are never in the answers; a limit on the summary's length.
- **Observable outcome:** A test prints the catch-up summary of a run with one death in it.
- **Done when:** After a death, the history says where the agent went, what hurt it and what it had learned. (P6, T2, C2)
- **Original refs:** none (the original remembers nothing between lives).
- **Size:** M

### Lesson 64: The MCP server
- **Goal:** An AI agent connects and plays.
- **Concepts:** What MCP is: tools with schemas, called over JSON-RPC; the stdio transport, and why nothing else may print to stdout; tool descriptions as an interface for a model; the server's instructions as the briefing, and what it leaves out; keeping the server a thin adapter.
- **You'll build:** `src/agent/tools.ts` (the tools, knowing nothing of MCP), `src/agent/config/briefing.ts`, `src/platform/mcp/server.ts` (the official TypeScript SDK: our first runtime dependency) and `npm run mcp`. The tools: `status`, `play`, `look` and `history`.
- **Tests:** An in-memory client lists the tools and plays a scripted run; a mistake comes back as a helpful tool error; there's no menu, cheat, restart or snapshot tool; the briefing gives nothing away (R6).
- **Observable outcome:** An agent connects from an MCP client and plays its first turns on Freedoom's MAP01.
- **Done when:** An agent can play an attempt through to a death or the exit. The map and skill are set at launch until Lesson 65. (R3, R5, R6, T1)
- **Original refs:** `d_net.c` (`TryRunTics`: the other place ticcmds arrive from outside).
- **Size:** M

### Lesson 65: The control room
- **Goal:** A local page where you choose the map and difficulty, watch the agent live, and decide on restarts.
- **Concepts:** Sending inputs instead of video: the page runs the same game from the same ticcmds; server-sent events for the live stream, and plain requests for your decisions; playing turns back smoothly while the agent thinks; catching up when the page is opened late; listening on localhost only.
- **You'll build:** `src/platform/mcp/controlRoom.ts` (the web server) and `src/platform/browser/control/` (the page: start, live view, restart).
- **Tests:** The page's sim hash matches the server's after each turn; a page opened mid-run catches up; the agent is told it's waiting for the user; Playwright: pick a map, watch a scripted agent die, approve the restart.
- **Observable outcome:** 📸 The control room during a run: the game, and the agent's status beside it.
- **Done when:** You can start, watch and restart a run without touching the agent's client. (R1, P5)
- **Original refs:** `d_net.c` (netgames also sent only ticcmds).
- **Size:** M

### Lesson 66: Pictures on request
- **Goal:** Let the agent ask for a screenshot, or a map of where it's been.
- **Concepts:** What an image costs in tokens, and how its size sets that; the original picture against a smaller one; the automap's "seen" flags are set by *drawing* a wall, so every tic has to be drawn for the map to be right; images in MCP results.
- **You'll build:** `src/agent/pictures.ts`, the `screenshot` tool (`original` or `small`) and the `map` tool.
- **Tests:** The map shows only what's been seen, and matches the browser's for the same inputs; asking for either changes nothing in the sim; the size of each picture.
- **Observable outcome:** 📸 The two screenshots and the map from the same moment of a run.
- **Done when:** An agent can ask for either picture at any point in an attempt. (V4, V5)
- **Original refs:** `am_map.c` (`AM_Drawer`), `r_segs.c` (`ML_MAPPED`), `m_misc.c` (`M_ScreenShot`).
- **Size:** S

### Lesson 67: Commentary & replay
- **Goal:** The agent talks as it plays, and you can play the whole attempt back with its commentary.
- **Concepts:** Giving a model a voice through its briefing; comments pinned to a tic; a demo is inputs, not pictures, and what ours needs that the original format can't hold; captions: wrapping, how long they stay, and what happens when two come close together.
- **You'll build:** A comment and a lesson-learned field on `play`, the `comment` tool, `src/agent/recording.ts` (the file format), and captions and a replay player in the control room, drawn into the canvas so that Lesson 68 can capture them.
- **Tests:** A recording written, read and replayed ends on the same sim hash, loadout included; comments appear on their tic; caption timing and wrapping; a recording from another WAD is refused.
- **Observable outcome:** 📸 A replay with a comment overlaid on the action.
- **Done when:** Comments show live, and again at the same moments in the replay. (C1–C5, D1, D2, D4)
- **Original refs:** `g_game.c` (`G_RecordDemo`, `G_WriteDemoTiccmd`, `G_DoPlayDemo`), `hu_stuff.c`.
- **Size:** M

### Lesson 68: The video
- **Goal:** When a level ends, show the user the replay, and let them download it as a video.
- **Concepts:** Recording a canvas and WebAudio together (`captureStream`, a `MediaStream` destination, `MediaRecorder`); why it takes as long as the attempt did; MP4 or WebM, depending on the browser; the original's tall pixels, and scaling up so captions are readable; what a hidden tab does to the timing.
- **You'll build:** `src/platform/browser/control/video.ts`, and the end-of-level screen: the replay with sound and commentary, then a download button. Earlier attempts can be picked too.
- **Tests:** Picking a format; the file name; Playwright: a short replay makes a video that plays, of about the right length, with a picture and a sound track.
- **Observable outcome:** 📸 The end-of-level screen, and a video file you can open outside the browser.
- **Done when:** After a level, you can watch the action with its commentary and save it as a video. (D3, D4)
- **Original refs:** none (`-timedemo` is the nearest the original comes to replaying for its own sake).
- **Size:** M

### Lesson 69: The score
- **Goal:** Give a finished run its end-of-level figures and a benchmark score.
- **Concepts:** Turning goals into numbers; what a score rewards by accident, and how to check; reading the figures as the level ends, because the last level of an episode has no stats screen; why deaths multiply rather than subtract.
- **You'll build:** `src/agent/score.ts`, `src/agent/config/scoring.ts`, and the results in the agent's last reply, on the end-of-level screen and in the run's folder.
- **Tests:** The worked example in the requirements; the figures match the intermission's; an unfinished run scores 0; a fast run that skips the monsters scores less than a slower one that fights; no monsters, or no par, on the map.
- **Observable outcome:** 📸 The results screen, and a test's table of scores for made-up runs.
- **Done when:** A finished run shows the player's figures and a score, to both the agent and the user. (S1–S5)
- **Original refs:** `wi_stuff.c` (`WI_Start`, `WI_updateStats`), `g_game.c` (`G_DoCompleted`).
- **Size:** S

### Lesson 70: The token budget
- **Goal:** Measure what a whole run costs in tokens, then make it cheaper without making the agent play worse.
- **Concepts:** Where the tokens go: each reply, and the whole conversation sent again with every call; prompt caching; why clearing context saves so much, and why a server can only suggest it; changing one thing at a time.
- **You'll build:** `tools/agent-cost.ts` (a run's calls and estimated tokens, by tool), a reminder to clear context in the replies, and whatever trimming of the view and history the figures call for.
- **Tests:** Limits on the size of each tool's reply, so later changes can't bloat them; a run carried on from only the briefing and one `history` call.
- **Observable outcome:** The cost of the same recorded run before and after, as a table.
- **Done when:** An agent can clear its context mid-level and carry on, and the saving is measured. (T1–T3)
- **Original refs:** none.
- **Size:** M

---

## Phase 15: In the browser (WebMCP)

### Lesson 71 *(exploratory)*: WebMCP
- **Goal:** Find out whether an agent in the browser can play from a static page, with nothing on a server.
- **Concepts:** WebMCP: a page offering tools to the browser's own agent; the same `src/agent/tools.ts` behind a second adapter; keeping runs in IndexedDB; how the page gets a WAD (the user's own file, or Freedoom with its licence).
- **You'll build:** First, a check of the API's current state and which browsers have it. Then `src/platform/browser/webmcp/`: the adapter, a browser run store, and a static build of the page.
- **Tests:** The same scripted run through both adapters gives the same replies; a run survives a page reload; Playwright: the static build plays with no server behind it.
- **Observable outcome:** 📸 The static page with its tools registered, and a run played through them.
- **Done when:** The page works from static files, or the notes say exactly what's missing from the browsers. (W1, W2)
- **Original refs:** none.
- **Size:** M (split it if the check says it's worth building in full)

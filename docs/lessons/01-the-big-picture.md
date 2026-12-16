# Lesson 01: The big picture

**Goal:** Be able to sketch, from memory, how one frame and one tic flow through the engine.
**Branch:** lesson/01-the-big-picture · **Date:** 2026-12-16

## The problem

A 1993 PC couldn't hold a steady frame rate. A 386 might draw a big room at 10 fps and a corridor at 35. If game logic ran once per frame, the world would move at a different speed on every machine. Networked players would drift apart, and a recorded demo would never replay the same way twice.

id's fix was to separate **simulating** the world from **drawing** it:

- The **sim** advances in fixed **tics** of 1/35 s. Each tic is a pure integer function of the previous world and that tic's input (`ticcmd`).
- The **renderer** draws a **frame** whenever it can. It reads the world and never writes it.

A second split followed from the same pressures: **engine vs data**. All content lives in a WAD file of named lumps, so one executable could run shareware, registered and commercial games (and Freedoom), and fans could mod it without the source.

## The idea

```
real time ──▶ [TryRunTics] ──▶ N × { G_BuildTiccmd → G_Ticker → P_Ticker }   (sim: 35 Hz, deterministic)
                     │
                     └──▶ 1 × D_Display → R_RenderPlayerView → I_FinishUpdate (frame: as often as possible)
```

- **Input becomes a ticcmd** (`forwardmove`, `sidemove`, `angleturn`, `buttons`) *before* the sim sees it. A demo is just a ticcmd list.
- **Several tics may run per frame** on a slow machine. The world catches up and the screen skips.
- **Vanilla draws at most 35 distinct frames/s.** Nothing changes between tics, so extra frames would be identical.

Web-dev analogy: a fixed-timestep `requestAnimationFrame` loop where `G_Ticker` is a Redux reducer (`(world, ticcmd) → world'`) and `D_Display` is a pure view of the store.

**Module prefixes** are C's namespaces: `W_` wad, `M_` maths/misc/menu, `P_` play (and setup), `R_` render, `G_` game, `D_` main loop, `S_` sound, `I_` machine, `HU_`/`ST_`/`AM_`/`WI_`/`F_` UI, `V_` video helpers, `Z_` memory.

## What we built

**`docs/architecture.md`**, in three sections:
1. The `D_DoomLoop` call tree (`TryRunTics` → `G_Ticker` → `P_Ticker`; `D_Display` → `R_RenderPlayerView` → `I_FinishUpdate`) and our version of it. The *platform* owns real time and calls the core's ticker and renderer, so the Node runner can step tics without a clock.
2. The prefix → folder table, the dependency diagram (render reads sim but never writes it; core never imports platform), and a table of "which module answers this question".
3. The WAD layout (header → lump data → directory) and why id split engine from data.

**`src/core/{wad,math,map,render,sim,game,audio,ui}/index.ts`** replace the `.gitkeep`s. Each is a header comment (future responsibility, original files, which lessons build it) plus `export {};`. No stub functions: those APIs are designed in their own lessons.

## Gotchas & vanilla quirks

- `M_` is overloaded in the original (`m_fixed.c`, `m_random.c`, `m_menu.c`). We split it by meaning: maths → `core/math`, menu → `core/ui`.
- `P_` also covers level loading (`p_setup.c`). We give that its own folder, `core/map`, because both render and sim read the result.
- `D_` is split: the clock-driven loop goes to `platform/`, and the pure `D_Display` dispatch goes to `core/game`.
- `Z_` (the zone allocator) has no equivalent. It existed because of about 4 MB of RAM under DOS, and GC replaces it.
- Collision is a **sim** concern (`P_TryMove`, p_map.c) that uses map geometry and the blockmap, not anything the renderer draws.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `platform/browser` loop (Lesson 14) | `D_DoomLoop` (d_main.c), `TryRunTics` / `NetUpdate` (d_net.c), `I_GetTime` (i_system.c) |
| `core/game` | `G_Ticker`, `G_BuildTiccmd` (g_game.c), `D_Display` (d_main.c) |
| `core/sim` | `P_Ticker` (p_tick.c) and the `p_*.c` playsim, `info.c` |
| `core/render` | `R_RenderPlayerView` (r_main.c), `r_*.c`, `v_video.c` |
| `core/wad` | `W_InitMultipleFiles`, `W_GetNumForName`, `W_CacheLumpNum` (w_wad.c) |
| `core/math` | m_fixed.c, tables.c, m_random.c, m_bbox.c |
| `core/map` | `P_SetupLevel` (p_setup.c) |
| `core/ui` | hu_stuff.c, st_stuff.c, am_map.c, wi_stuff.c, f_finale.c, f_wipe.c, m_menu.c |
| `core/audio` | s_sound.c, sounds.c (data side) |
| `platform/*` blit | `I_FinishUpdate` (i_video.c) |

## Try it

- Read `docs/architecture.md` and try redrawing the §1 call tree from memory.
- `npm run check`: still green. The architecture test now also scans the eight new `index.ts` files.

## Quiz

1. A friend's 486 renders at 12 fps and yours at 35 fps. You both play the same recorded demo. Why does it end identically on both machines, and roughly how many tics run per frame on theirs?
   <details><summary>Answer</summary>The sim only advances in fixed 1/35 s tics, driven only by the demo's ticcmds, so the world sequence is identical. Frames just sample it. At 12 fps, `TryRunTics` runs about 3 tics (35/12 ≈ 2.9) between frames, so their screen skips states that yours shows. It never computes different ones.</details>
2. What would go wrong if the renderer (`R_` code) changed a monster's position while drawing it?
   <details><summary>Answer</summary>World state would depend on how many frames were drawn, which depends on machine speed. Demos and netgames would desync, and in our project the headless runner (which might render rarely or never) would diverge from the browser. That's why render reads sim state but never writes it.</details>
3. Why does `G_BuildTiccmd` exist, instead of the playsim reading the keyboard directly? Name two features it makes possible.
   <details><summary>Answer</summary>It reduces input to a small, serialisable per-tic value. That enables demo recording and playback (a demo is a list of ticcmds), lockstep netplay (send ticcmds, not world state) and, for us, the MCP action space, where an agent supplies ticcmds. The sim also stays deterministic and independent of any input device.</details>
4. Which module owns each of these, original prefix and our folder: (a) deciding whether the player can walk through a line, (b) drawing walls, (c) finding the lump named `PLAYPAL`?
   <details><summary>Answer</summary>(a) Playsim, `P_` (`P_TryMove`, p_map.c), `core/sim`. (b) Renderer, `R_` (r_segs.c via `R_RenderPlayerView`), `core/render`. (c) WAD, `W_` (`W_GetNumForName`, w_wad.c), `core/wad`.</details>
5. Our `core` has no clock, but the original's `TryRunTics` calls `I_GetTime`. Where does that call live in our design, and why is that useful for the future MCP server?
   <details><summary>Answer</summary>In `platform/`. The browser accumulates `performance.now()` time and decides how many tics to run. Core just exposes "advance one tic". The Node runner can then step as many tics as it likes, as fast as it likes, with no real time involved, and the result is still deterministic.</details>

## Further reading

- linuxdoom-1.10: `d_main.c` (`D_DoomLoop`, `D_Display`), `d_net.c` (`TryRunTics`), `g_game.c` (`G_Ticker`, `G_BuildTiccmd`), `p_tick.c` (`P_Ticker`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the "Software" chapter's tour of the main loop and module layout.
- Doom Wiki: "Tic", "Ticcmd", "WAD", "Demo".
- Glenn Fiedler, "Fix Your Timestep!": the modern name for the same idea.

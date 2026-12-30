# MCP-Doom architecture

How the engine is shaped, and how that shape maps to the original linuxdoom-1.10 source. Written in Lesson 01. Later lessons fill in the boxes; this page should stay true at the level of the diagrams.

## 1. Tics and frames: the main loop

The engine has two clocks:

- **Tics** are the simulation's heartbeat: exactly 35 per second (`TICRATE = 35`). One tic consumes one `ticcmd` per player and advances the world by one step. Everything in a tic is integer maths, so the same inputs produce the same world on any machine. That is what makes demos and netgames work.
- **Frames** are snapshots of the world drawn to the screen. A frame reads world state and never changes it. A slow machine draws fewer frames, but the world moves at the same speed.

### The original: `D_DoomLoop` (d_main.c)

```
D_DoomLoop()                                    d_main.c
└─ forever:
   ├─ I_StartFrame()                            i_system.c   (platform hook, mostly empty)
   │
   ├─ TryRunTics()                              d_net.c      ── THE SIM ──
   │  ├─ NetUpdate()
   │  │  ├─ I_StartTic()                        i_video.c    poll keyboard/mouse → event queue
   │  │  ├─ D_ProcessEvents()                   d_main.c     events → menu (M_Responder) or game (G_Responder)
   │  │  └─ G_BuildTiccmd() per new tic         g_game.c     held keys → ticcmd {forwardmove, sidemove, angleturn, buttons}
   │  │
   │  ├─ wait until I_GetTime() says ≥1 tic is due  (35 Hz clock)
   │  │
   │  └─ for each due tic:
   │     ├─ M_Ticker()                          m_menu.c     menu animation
   │     ├─ G_Ticker()                          g_game.c     ── one step of the world ──
   │     │  ├─ handle gameaction (load level, save, demo, …)
   │     │  ├─ copy this tic's ticcmd into players[i].cmd
   │     │  └─ switch gamestate:
   │     │     GS_LEVEL:        P_Ticker()      p_tick.c     players, thinkers, specials
   │     │                      ST_Ticker() HU_Ticker() AM_Ticker()
   │     │     GS_INTERMISSION: WI_Ticker()
   │     │     GS_FINALE:       F_Ticker()
   │     │     GS_DEMOSCREEN:   D_PageTicker()
   │     └─ gametic++
   │
   ├─ S_UpdateSounds()                          s_sound.c    move channels with the listener
   │
   └─ D_Display()                               d_main.c     ── THE FRAME ──
      ├─ switch gamestate:
      │  GS_LEVEL: automap ? AM_Drawer()        am_map.c
      │                    : R_RenderPlayerView()  r_main.c  BSP → walls, flats, sprites
      │            ST_Drawer()  HU_Drawer()     status bar, messages
      │  GS_INTERMISSION: WI_Drawer()   GS_FINALE: F_Drawer()   …
      ├─ M_Drawer()                             m_menu.c     menu on top of everything
      ├─ (screen wipe, if the gamestate just changed)
      └─ I_FinishUpdate()                       i_video.c    blit screens[0] (320×200 palette indices) to the display
```

Three things to notice:

1. **Input is reduced to a ticcmd before the sim sees it.** `P_Ticker` never reads a key. It reads `player->cmd`. A demo file is just a list of ticcmds, and replaying them reproduces the game exactly.
2. **The sim can run several tics before one frame.** If a frame took 3/35 s to draw, the next `TryRunTics` runs 3 tics back to back. The world catches up, and the screen skips.
3. **Vanilla renders at most 35 distinct frames per second.** `TryRunTics` blocks until at least one tic is due, and nothing moves between tics, so drawing faster would only redraw the same picture. Modern source ports interpolate between tics to go higher. We may too, but only in the platform layer, never in sim state.

### Ours: the same loop, with the platform in charge of time

Core has no clock (Lesson 00's rule), so the *platform* owns real time and asks core to step:

```mermaid
sequenceDiagram
    participant P as platform/browser (Lesson 14)
    participant G as core/game
    participant R as core/render
    loop every requestAnimationFrame(t)
        P->>P: accumulate real time
        loop while ≥ 1/35 s is banked
            P->>P: keys → TicCmd
            P->>G: game.ticker(ticcmd)
            Note over G: G_Ticker → P_Ticker …<br/>world' = f(world, ticcmd)
        end
        P->>R: render(world)
        R-->>P: Uint8Array(320×200) + palette number
        P->>P: PLAYPAL → RGBA → canvas ImageData (I_FinishUpdate)
    end
```

The headless runner (Lesson 58; in `src/agent` since Lesson 59) drives the same two calls with no clock and no canvas:

```mermaid
sequenceDiagram
    participant A as agent / MCP server
    participant N as agent/HeadlessGame
    participant G as core/game
    participant R as core/render
    A->>N: step(ticcmds[])
    loop for each ticcmd
        N->>G: game.ticker(ticcmd)
    end
    N->>R: render(world)
    R-->>N: framebuffer
    N-->>A: observation
```

`I_GetTime` becomes `performance.now()` in the browser, and it lives in `platform/`. In the headless runner there is no real time at all, so an agent can step 1,000 tics instantly. The core can't tell the difference.

## 2. The module map: prefixes → folders

C has no namespaces, so the original uses **function-name prefixes** as its module system. The prefix tells you the subsystem, and usually the file: `R_` functions live in `r_*.c`.

| Prefix | Original files | Owns | Ours |
|---|---|---|---|
| `W_` | `w_wad.c` | Opening WADs, the lump directory, lookup by name (`W_GetNumForName`, `W_CacheLumpNum`) | `core/wad` |
| `M_` (maths) | `m_fixed.c`, `tables.c`, `m_random.c`, `m_bbox.c` | `FixedMul`/`FixedDiv`, `finesine`/`finetangent`/`tantoangle`, `P_Random`/`M_Random`, bounding boxes | `core/math` |
| `P_` (setup) | `p_setup.c` | Turning map lumps into level structures (`P_SetupLevel`, `P_LoadLineDefs`, …) | `core/map` |
| `R_` | `r_main.c`, `r_bsp.c`, `r_segs.c`, `r_plane.c`, `r_things.c`, `r_draw.c`, `r_data.c`, `r_sky.c` | The software renderer: BSP walk, walls, visplanes, sprites, column/span drawers, texture compositing | `core/render` |
| `P_` (play) | `p_tick.c`, `p_mobj.c`, `p_map.c`, `p_maputl.c`, `p_user.c`, `p_enemy.c`, `p_inter.c`, `p_spec.c`, `p_doors.c`, …, `info.c` | The **playsim**: thinkers, map objects, movement and **collision**, AI, damage, doors/lifts, the `states`/`mobjinfo` tables | `core/sim` |
| `G_` | `g_game.c` | The game state machine: gamestate, `G_Ticker`, `G_BuildTiccmd`, level start/exit, skill, demo record/playback | `core/game` |
| `D_` | `d_main.c`, `d_net.c` | The main loop (`D_DoomLoop`, `TryRunTics`, `D_Display`), startup, netgame tic sync | split: loop driver → `platform/*`; `D_Display` logic → `core/game` |
| `S_` | `s_sound.c`, `sounds.c` | Sound logic: picking channels, distance attenuation, stereo separation, music changes | `core/audio` (decoders) + sound *events* from `core/sim`; mixing and playback → `platform/*` |
| `HU_` | `hu_stuff.c`, `hu_lib.c` | Heads-up text: messages, chat, level name | `core/ui` |
| `ST_` | `st_stuff.c`, `st_lib.c` | The status bar: ammo, health, the face | `core/ui` |
| `AM_` | `am_map.c` | The automap | `core/ui` |
| `WI_` | `wi_stuff.c` | The intermission screen between levels | `core/ui` |
| `F_` | `f_finale.c`, `f_wipe.c` | End-of-episode text/art, the screen melt | `core/ui` |
| `M_` (menu) | `m_menu.c` | Menus | `core/ui` |
| `V_` | `v_video.c` | Drawing patches and blocks into the screen buffers | `core/render` (shared drawing helpers) |
| `I_` | `i_video.c`, `i_sound.c`, `i_system.c`, `i_net.c`, `i_main.c` | **The machine**: display, input, audio device, timer, network, `main()` | `platform/browser`, `platform/node` |
| `Z_` | `z_zone.c` | A zone memory allocator over one big `malloc`, with purge levels for cached lumps | *none*: the JS garbage collector replaces it |

Note that `M_` is overloaded in the original: `m_fixed.c`, `m_random.c` and `m_menu.c` all share it. "M" for "misc" outgrew itself. We split it by meaning instead.

### Dependency direction

```mermaid
flowchart TD
    browser["platform/browser<br/>(I_, D_DoomLoop)"] --> game
    node["platform/node<br/>(I_, D_DoomLoop)"] --> game
    game["core/game<br/>(G_, D_Display)"] --> ui & render & sim & audio
    ui["core/ui<br/>(HU_ ST_ AM_ WI_ F_ M_menu)"] --> map & wad
    render["core/render<br/>(R_ V_)"] --> map & wad
    render -. "reads, never writes" .-> sim
    sim["core/sim<br/>(P_ play)"] --> map & wad
    audio["core/audio<br/>(S_ decoders)"]
    map["core/map<br/>(P_Setup)"] --> wad
    wad["core/wad<br/>(W_)"] --> math
    map --> math
    math["core/math<br/>(M_ fixed, tables, random, bbox)"]
```

Arrows point at what a module may import (the dotted arrow is a read-only dependency). Two rules matter:

- **Nothing in `core` imports `platform`.** Lesson 00's architecture test enforces this.
- **`render` reads `sim` state but never writes it.** That is the tic/frame split from §1, expressed as a dependency rule. (`sim` doesn't import `render` at all.)

Where does a given question get answered?

| Question | Module |
|---|---|
| "Where is the lump called `E1M1`?" | `core/wad` |
| "Can the player walk through this line?" (collision) | `core/sim` (`P_TryMove`, p_map.c) |
| "What colour is screen pixel (160, 100)?" (rendering) | `core/render` (`R_RenderPlayerView`, r_main.c) |
| "Which tic are we on, and which level?" | `core/game` |
| "What is sin(this angle)?" | `core/math` |
| "What key did the user press?" | `platform/*`: core only ever sees the resulting ticcmd |

## 3. Engine vs data: the WAD

The executable contains **no levels, graphics, sounds or music**. It's all in a WAD ("Where's All the Data?"): one file holding a flat list of named binary blobs called **lumps**, plus a directory at the end that says where each lump starts and how long it is.

```
 freedoom2.wad
 ┌────────────┬──────────────────────────────────────────────┬──────────────────────────┐
 │ header     │ lump data …                                  │ directory                │
 │ "IWAD"     │ PLAYPAL  COLORMAP  MAP01  THINGS  LINEDEFS … │ {offset, size, name[8]}  │
 │ numlumps   │                                              │ × numlumps               │
 │ dir offset─┼──────────────────────────────────────────────┼─▶                        │
 └────────────┴──────────────────────────────────────────────┴──────────────────────────┘
```

Web-dev analogy: it's a zip file without compression. The directory plays the role of the zip *central directory*: read it once, then seek straight to any entry by name.

Why id split engine from data:

- **One engine, many games.** Shareware, registered and commercial releases differ only in their IWAD. Freedoom works for the same reason: it's a different IWAD for an engine that only understands the *format*.
- **Modding without source.** A PWAD ("patch WAD") loaded after the IWAD can replace any lump by name, because later lumps win in name lookup (`W_GetNumForName` searches backwards). Fans shipped new levels in 1994, years before the source was released.
- **Memory.** Lumps load on demand and can be evicted (`W_CacheLumpNum` + `Z_`), so the game never needs the whole 11 MB file in about 4 MB of RAM.
- **Tooling.** Level designers worked on map data in their own editors on NeXT workstations. The engine only needed to read the result.

In MCP-Doom the platform supplies the WAD bytes as an `ArrayBuffer` (fetched in the browser, read from disk in Node). Core parses them, and it never knows where they came from. Lessons 02–04 build the reader.

## 4. The agent layer: playing over MCP

Built in Lessons 59–71 (the headless game, loadouts and runs, Lesson 59; slips and turns, Lesson 60; the things in view, Lesson 61; the room and the whole view, Lesson 62; the journal, history and run stores, Lesson 63); the requirements are in [`mcp-requirements.md`](mcp-requirements.md). An agent is one more source of ticcmds. Nothing in `core` changes, or knows that it's there.

### Where it sits

```mermaid
flowchart TD
    agent["AI agent<br/>(any MCP client)"] <-->|"tools over stdio"| mcp
    user["User"] <--> page
    mcp["platform/mcp<br/>MCP server + control-room server"] <-->|"ticcmds and comments out,<br/>the user's choices in"| page["platform/browser/control<br/>live view, replay, video"]
    agent2["Browser's own agent"] <-->|"tools over WebMCP"| webmcp
    user <--> webmcp
    webmcp["platform/browser/webmcp<br/>static page, no server"]
    mcp --> agentlayer
    page --> agentlayer
    webmcp --> agentlayer
    agentlayer["src/agent<br/>run, slips, view, journal,<br/>recording, score, tools"] --> core["src/core<br/>(unchanged)"]
```

- **`src/agent` is pure**, like core: no Node, no DOM. That's what lets the same rules run in the MCP server and in a web page. It may import `core`; it never imports `platform`, and `core` never imports it.
- **The adapters are thin.** `src/agent/tools.ts` defines each tool as a plain function. The MCP server and the WebMCP page only register them and pass calls through.
- **Anything we may want to tune is in `src/agent/config/`**: loadouts, turn limits, descriptions, the briefing and score weights.

| Module | Does | Web-dev analogy |
|---|---|---|
| `run` | Starts attempts with their loadout; ends them on death or exit | An order's state machine |
| `slip`, `turn` | An agent's command → ticcmds, run until done or interrupted | A request handler with an `AbortSignal` |
| `view` | The world in front of the player → short text | Rendering for a screen reader |
| `journal`, `history` | Every event kept; short summaries on request | An event log and its read models |
| `recording` | The start, inputs and comments → a file, and back | A session replay |
| `score` | The level's figures → a number out of 100 | A Lighthouse score |
| `tools` | The functions an agent can call | The controllers |

### One run

```mermaid
stateDiagram-v2
    [*] --> choosing
    choosing --> playing: user picks map and skill
    playing --> playing: agent sends a slip
    playing --> died: health reaches 0
    died --> playing: user approves a restart
    playing --> completed: level exit
    completed --> [*]: figures, score, replay, video
```

### One turn

The game only moves while a slip is running. In between there are no tics, so the agent can think for as long as it likes.

```mermaid
sequenceDiagram
    participant A as Agent
    participant S as platform/mcp
    participant T as src/agent
    participant G as core/game
    participant P as Control room
    A->>S: play("forward 10, left 5 + fire", say: "whoa!")
    S->>T: check the slip → ticcmds
    loop each tic, up to 17 (70 if no monster is in view)
        T->>G: game.tick(cmd)
        T->>T: draw the frame, so the automap knows what's been seen
        Note over T: stop if hurt, a monster appears, death or exit
    end
    T->>T: add to the journal
    T-->>S: short view, tics used, why it stopped
    S-->>A: reply
    S-->>P: the same ticcmds and the comment
    P->>P: run them at 35 a second, with the caption
```

The control room gets **ticcmds, not pictures**. It runs its own copy of the game, which stays the same because the sim is deterministic (section 1). The replay is the same thing from a file, and the video is a capture of that replay's canvas and sound.

### What gets stored

Each run has a folder under `runs/` (gitignored), or a record in the browser's IndexedDB for WebMCP:

| Stored | Holds | Used for |
|---|---|---|
| The run | WAD hash, map, skill, loadout, state | Starting again exactly the same |
| A recording per attempt | Every ticcmd, the comments and their tics, a final sim hash | Live catch-up, replay, video |
| The journal | Events: places, damage, pickups, messages, lessons learned | The `history` tool, after a death or a cleared context |
| The result | The level's figures and the score | The end-of-level screen, benchmarks |

A recording differs from a vanilla demo in two ways: it holds the loadout, without which the replay would drift from the first shot, and it holds the comments.

### Tools

| Tool | For |
|---|---|
| `status` | What's happening: waiting for the user, playing, died or completed |
| `play` | Run a slip, optionally with a comment and something learned; returns the view |
| `look` | The view again, without moving |
| `history` | Catch up on this attempt, or look back at earlier ones |
| `comment` | Say something without moving |
| `screenshot` | The picture, original or small |
| `map` | The top-down map of what's been seen |

There is deliberately no tool to choose a map, restart, open a menu, cheat, save or restore.

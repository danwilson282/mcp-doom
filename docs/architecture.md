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

```
platform/browser (Lesson 14)                core (pure, deterministic)
─────────────────────────────               ──────────────────────────────────────
requestAnimationFrame(t) ──┐
  accumulate real time     │
  while (≥ 1/35 s banked): │
    keys → TicCmd  ────────┼──────────────▶ game.ticker(ticcmd)     G_Ticker → P_Ticker …
                           │                  (world' = f(world, ticcmd))
  render ──────────────────┼──────────────▶ render(world) → Uint8Array(320×200) + palette #
  blit ◀───────────────────┘  RGBA via PLAYPAL → canvas ImageData        (I_FinishUpdate)

platform/node (Lesson 58, the future MCP server)
  step(ticcmds[]) ───────────────────────▶ same ticker, same render, no canvas
```

`I_GetTime` becomes `performance.now()` in the browser, and it lives in `platform/`. In the headless runner there is no real time at all, so an agent can step 1,000 tics instantly. The core can't tell the difference.

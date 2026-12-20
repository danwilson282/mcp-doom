# MCP-Doom

![MCP-Doom: AI agents incoming](MCP-Doom.png)

**A WAD-format game engine, built from first principles in TypeScript, as a course. The end goal is an engine that AI agents can play and be benchmarked on over MCP.**

MCP-Doom is a source-port-style engine that is compatible with the classic 1993 id Software engine. It loads maps and assets from WAD files that you provide. I want to flip the classic "...but can it run Doom" into "...but can it play Doom"

> This project is not affiliated with id Software and ships no commercial game data. Tests and examples use [Freedoom](https://freedoom.github.io/), which is BSD-licensed.

## Why this exists

The project has two goals:

1. **To learn how a classic game engine works.** The engine is built one small lesson at a time: binary formats, fixed-point maths, BSP trees, software rendering, the playsim, monster AI, audio and more. Each lesson explains the problem first and the 1993 hardware constraints behind it (386/486 CPU, no FPU, 4–8 MB RAM, 320×200 VGA). Then it builds the solution test-first and maps it back to the matching function in the GPL linuxdoom source.
2. **To give AI agents a game to play and be benchmarked on.** Once the engine is complete, a Node **MCP server** will wrap it so that agents can start a game, send inputs, observe the result and be scored. Every design decision is made with this in mind.

## Design: a deterministic core

The engine is built so that it can run headless, be replayed and be scored the same way every time:

- **Pure core.** `src/core` is plain TypeScript with no DOM and no Node APIs. A compile-time config and an architecture test enforce this. Platforms (the browser now, Node later) inject the WAD bytes and the inputs, and the core returns plain data.
- **Deterministic simulation.** The sim uses 16.16 fixed-point maths, binary angles with lookup-table trig, a fixed 35 Hz tic and the original 256-entry RNG table. It never reads the wall clock or calls `Math.random`. The same WAD, map, skill and inputs always produce the same game.
- **The original's input and output.** Input is a `TicCmd` (forward, strafe, turn, buttons). This is also the agent's action space. Output is a 320×200 framebuffer of palette indices, which gives exact, hashable screenshots.

```mermaid
flowchart LR
    WAD[(WAD file)] --> Core
    subgraph Core["src/core (pure, deterministic)"]
        Sim[Playsim<br/>35 Hz tics] --> Render[Software renderer]
    end
    Browser["Browser shell<br/>(keyboard, canvas, WebAudio)"] -- TicCmds --> Core
    Core -- framebuffer + sound events --> Browser
    MCP["MCP server (future)<br/>new_game · step · observe<br/>screenshot · snapshot/restore"] -- TicCmds --> Core
    Core -- observations --> MCP
    Agent[AI agent] <--> MCP
```

### The MCP and benchmarking phase (planned)

Lesson 58 builds a headless `Session` API (`createSession({ wad, map, skill })`, `step(cmds, n)`, `observe()`, `screenshot()`, plus snapshot and restore). The MCP server then exposes it to agents as the tools `new_game`, `step`, `observe`, `screenshot` and `snapshot`/`restore`, returning text summaries alongside images. Because runs are deterministic, the same agent can be replayed and different agents can be compared fairly on the same maps. That makes it possible to benchmark them on kills, items, secrets, time taken and level completion.

## Getting started

### Requirements

- **Node 24+**
- A WAD file. For the reference data, download [Freedoom](https://freedoom.github.io/download.html) and copy `freedoom2.wad` (and optionally `freedoom1.wad`) into `wads/`. See [`wads/README.md`](wads/README.md). WADs are gitignored, so never commit them.

### Install and run

```bash
npm install
npx playwright install   # browsers for the e2e tests (first time only)

npm run dev              # Vite dev server for the browser shell (serves wads/ at /wads/)
npm test                 # Jest unit tests
npm run test:e2e         # Playwright browser tests
npm run typecheck        # type-check the app and the DOM-free core
npm run check            # all of the above
```

Tests that need a real WAD use `describeIfWad(...)`. They skip with a message if the file isn't in `wads/`, so the suite passes without one.

More commands arrive as the course goes on. For example, Lesson 04 adds `npm run wad-info -- <wad> [lump|map]` for inspecting WAD contents.

## Using it as a learning project

The course has **59 lessons in 14 phases**, from reading binary data up to a headless runner ready for MCP. The full plan is in [`docs/CURRICULUM.md`](docs/CURRICULUM.md), and the current status is in [`docs/PROGRESS.md`](docs/PROGRESS.md).

| Phase | Lessons | Outcome |
|---|---|---|
| 0. Setup & orientation | 00–01 | Tooling works; the engine's overall shape |
| 1. The WAD file | 02–04 | Read any WAD's directory; `wad-info` CLI |
| 2. Engine maths | 05–07 | Fixed point, binary angles, trig tables, deterministic RNG |
| 3. Map data | 08–10 | A full level parsed into typed structures |
| 4. Pixels on screen | 11–15 | Browser shell, palettes, automap, game loop, a moving player |
| 5. BSP | 16–17 | Understand and traverse the BSP tree |
| 6. Walls | 18–25 | Textured, lit, occluded 3D walls |
| 7. Floors, ceilings, sky | 26–28 | Visplanes, flats, sky |
| 8. Sprites | 29–31 | Things drawn correctly in the world |
| 9. Moving through the world | 32–34 | Collision, sliding, steps, gravity |
| 10. Things that think | 35–40 | Thinkers, state machines, doors, lifts, pickups |
| 11. Combat | 41–48 | Weapons, monster AI, damage, level flow |
| 12. UI, audio & polish | 49–56 | HUD, menus, wipes, sound, music |
| 13. Capstone & hand-off | 57–58 | Demo playback, headless runner for MCP |

### Every lesson lives on its own branch

Each lesson is built on a branch named **`lesson/NN-slug`**, which is then squash-merged into `main` as a single commit. The branches are kept, so you can:

- **See the project exactly as it was at the end of any lesson:**
  ```bash
  git branch -r | grep lesson/                     # list the lessons
  git switch lesson/02-reading-binary-data-in-js   # check one out
  ```
- **See what a single lesson added:** `git log --oneline main` shows one `Lesson NN: <Title>` commit per lesson, and `git show <commit>` shows its full diff.
- **Read the lesson notes** in [`docs/lessons/`](docs/lessons/). Each one covers the goal, the concepts with Mermaid diagrams, what was built, the observable outcome (with screenshots once there's something to draw) and references to the original source.

### Following along with Claude Code

The course is designed to be taught by an AI agent in [Claude Code](https://claude.com/claude-code). [`CLAUDE.md`](CLAUDE.md) holds the teaching rules and the engineering rules. The slash commands are:

| Command | Purpose |
|---|---|
| `/lesson [NN]` | Start the next (or a given) lesson: branch, notes, teaching, test-first build, observable outcome, quiz |
| `/quiz [NN]` | A comprehension quiz for a lesson, with the score recorded in PROGRESS |
| `/explain <topic\|file\|symbol>` | A deep dive into any concept or piece of code |
| `/recap` | Where you are, what you've learned and what's next |
| `/finish-lesson` | Run the checks, update progress, commit, open the PR and merge |
| `/wad-inspect <wad> [lump\|map]` | Inspect WAD contents (from Lesson 04) |

## Project layout

```
src/core/          pure, deterministic engine: wad, math, map, render, sim, game, audio, ui
src/platform/      browser shell now; Node headless runner later (Lesson 58)
tools/             CLIs, run with tsx
test/helpers/      synthetic WAD builder, describeIfWad, framebuffer helpers
e2e/               Playwright specs
docs/              curriculum, progress, architecture, lesson notes
wads/              your WAD files (gitignored)
```

See [`docs/architecture.md`](docs/architecture.md) for the tic/frame loop and the module map.

## References

- *The Unofficial Doom Specs* (Matthew Fell): WAD, map, patch and texture formats
- [Doom Wiki](https://doomwiki.org) format pages
- Fabien Sanglard, *Game Engine Black Book: DOOM*
- linuxdoom-1.10 source (id Software, GPL-2.0)
- [Freedoom](https://freedoom.github.io/): the reference WADs

## Licence

[GPL-2.0-or-later](LICENSE). Faithful reproduction needs some data tables (RNG, trig, state and thing tables) that exist only in the GPL-2.0 linuxdoom source. They are ported with attribution, and the rest of the code is original TypeScript.

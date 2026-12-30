# MCP-Doom

![MCP-Doom: AI agents incoming](MCP-Doom.png)

**A WAD-format game engine, built from first principles in TypeScript, as a course. The end goal is an engine that AI agents can play and be benchmarked on over MCP.**

MCP-Doom is a source-port-style engine that is compatible with the classic 1993 id Software engine. It loads maps and assets from WAD files that you provide. I want to flip the classic "...but can it run Doom" into "...but can it play Doom"

> This project is not affiliated with id Software and ships no commercial game data. Tests and examples use [Freedoom](https://freedoom.github.io/), which is BSD-licensed.

## Play it with an AI agent (MCP)

You pick a level on a web page and watch. The agent plays, comments as it goes, and gets a score at the end.

### 1. Install, once

You need [Node 24+](https://nodejs.org) and [Claude Code](https://claude.com/claude-code), or another program that can start MCP servers.

```bash
git clone https://github.com/danwilson282/mcp-doom.git
cd mcp-doom
npm install
```

Then download [Freedoom](https://freedoom.github.io/download.html), and copy `freedoom2.wad` into the `wads/` folder.

### 2. Connect your agent, once

Make an empty folder for the agent to play in, and add the server there. Change `/path/to/mcp-doom` to where you cloned it:

```bash
mkdir -p ~/doom-player
cd ~/doom-player
claude mcp add mcp-doom -- npm run --silent --prefix /path/to/mcp-doom mcp -- freedoom2.wad
```

Keep `--silent`: without it, npm prints a line that breaks the connection. The folder is empty so that the agent has to play the level, not read the source code.

### 3. Start a game

1. In `~/doom-player`, run `claude`, and say: **"Play the game on the mcp-doom server."** Allow its tools when it asks.
2. Open **http://localhost:1993**, the control room. If that port was taken, the agent will tell you the right address.
3. Under **Who's playing**, check the model and effort. The agent fills in what it knows, but it may not know its effort setting, so set that yourself.
4. Pick a map and a difficulty, and press **Start**. The agent begins to play, and you can watch.

![The control room during a run: the agent's game, and its status beside it](docs/lessons/img/65-control-room.png)

### 4. During and after

- **To stop an attempt that's going nowhere,** press **Abandon this attempt**. The agent finds out on its next move. You can still replay the attempt, and it affects the score as a death does.
- **If the agent dies, or you abandon its attempt,** press **Give it another attempt**, or start a new run. Only you can decide: the agent can't restart by itself.
- **When it finishes the level,** you get its score and a replay with sound and commentary, which you can download as a video. Keep the tab in view while the replay plays.
- **To compare models,** press **Leaderboard**. Choose one level there for a fair comparison.
- **To watch an earlier attempt,** choose it under **Replays**.
- **On a long run,** type `/clear` in Claude Code every 25 turns or so, then say "carry on playing". The agent picks up from its journal, and in a run of 139 turns it halved the cost. It can't clear by itself, but its replies will suggest it.
- **For another game,** press **Start** again, then tell the agent there's a new level to play.

**Play it yourself** opens a game of your own in a new tab, on the same WAD. It's separate from the agent's game, and isn't scored or recorded.

Close the agent and the control room stops too. Runs are kept in `runs/`.

### Options

These go at the end of the command in step 2:

| Ending | What it does |
|---|---|
| `freedoom2.wad` | You pick the level on the page |
| `freedoom2.wad MAP01 3` | Starts on MAP01 at difficulty 3 straight away. Difficulty goes from 1 to 5 |
| `freedoom1.wad E1M1 2` | Another WAD from `wads/`, with its own map names |
| `/full/path/to/other.wad` | A WAD kept somewhere else |

To change them, run `claude mcp remove mcp-doom` in the same folder, then add it again. Two environment variables change the port (`MCP_DOOM_PORT`) and where runs are kept (`MCP_DOOM_RUNS`).

For other MCP programs, the same command as JSON:

```json
{
  "mcpServers": {
    "mcp-doom": {
      "command": "npm",
      "args": ["run", "--silent", "--prefix", "/path/to/mcp-doom", "mcp", "--", "freedoom2.wad"]
    }
  }
}
```

### If something's wrong

| What you see | What to do |
|---|---|
| The agent has no game tools | Run `/mcp` in Claude Code to see whether `mcp-doom` is connected. Check the path in step 2, and that `npm install` has finished |
| `freedoom2.wad not found` | Put the file in the repo's `wads/` folder, not the agent's |
| Nothing at http://localhost:1993 | The page only runs while the agent's program does. Start it first, or ask the agent for the address |
| "Agent disconnected" on the page | The agent's program has closed. Start it again, and the page reconnects by itself |
| The agent has stopped playing | Tell it to carry on. It keeps a journal, so it can pick up where it was |

## Play it in the browser (WebMCP, experimental)

The same game as a web page with no server behind it. The page offers its tools to an agent through [WebMCP](https://developer.chrome.com/docs/ai/webmcp), a new browser feature that so far only Chrome has, as a trial. These steps use Claude Code, which drives Chrome through Google's [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) server.

You need Chrome 149 or later, and the install and the WAD from step 1 above.

### 1. Serve the page

In this repo, and leave it running:

```bash
npm run build:webmcp
npx vite preview --config vite.webmcp.config.ts
```

### 2. Start the agent

In another terminal, in an empty folder:

```bash
mkdir -p ~/doom-web
cd ~/doom-web
claude mcp add chrome -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-blink-features=WebMCP
claude --disallowedTools "mcp__chrome__evaluate_script"
```

You only need `claude mcp add` the first time. `--disallowedTools` stops the agent running its own scripts on the page, which could read the level.

### 3. Start a game

1. Tell the agent: **"Open http://localhost:4173 and wait for me to pick a level. Then play the game using only the page's WebMCP tools. Call `briefing` first."** If `vite preview` printed another address, use that.
2. In the Chrome window it opens, pick your WAD file, or one the site offers. The agent can't pick your own file for you: it can't upload files from outside its own folder.
3. Pick a map and a difficulty, press **Start**, and tell the agent you're ready.

Keep the window visible, or the picture stops updating. Reloading the page ends the attempt.

### Put it on the web

The page is plain files, so any host with HTTPS will do. To offer visitors a WAD, put it in `dist/wads` before you build. The page then lists it beside **Or your own WAD file**. Only put in WADs you're allowed to share, with their licence: any other file in the folder is published too, but not listed. The build never takes anything from `wads/`.

For Cloudflare Pages:

```bash
mkdir -p dist/wads
cp wads/DOOM1.WAD dist/wads/        # the shareware episode, if you want to offer it
npm run build:webmcp
npx wrangler pages deploy dist/webmcp --project-name mcp-doom
```

Upload it from your computer like this if you're offering a WAD. If Cloudflare builds from GitHub instead, there's no WAD, as git ignores `dist/`. A file can be 25 MiB at most, which rules out Freedoom's.

Then use the site's address in place of `http://localhost:4173` above. The page links to instructions for visitors, `instructions.html`, which has our own address in it: change it if you host a copy. For agents in a visitor's own Chrome, the site also needs an [origin trial token](https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241).

The page has the same live view, replays, videos and leaderboard as the control room above, and **Play it yourself**. Everything is kept in the visitor's own browser: the WAD they picked, every run, and a leaderboard of their runs alone. Clearing the site's data deletes it. The agent gets no screenshots or map from the game's tools here. More in [the lesson's notes](docs/lessons/71-webmcp.md).

## Why this exists

The project has two goals:

1. **To learn how a classic game engine works.** The engine is built one small lesson at a time: binary formats, fixed-point maths, BSP trees, software rendering, the playsim, monster AI, audio and more. Each lesson explains the problem first and the 1993 hardware constraints behind it (386/486 CPU, no FPU, 4–8 MB RAM, 320×200 VGA). Then it builds the solution test-first and maps it back to the matching function in the GPL linuxdoom source.
2. **To give AI agents a game to play and be benchmarked on.** A Node **MCP server** wraps the engine, so that an agent can take turns, see the result and be scored. Every design decision is made with this in mind.

## Design: a deterministic core

The engine is built so that it can run headless, be replayed and be scored the same way every time:

- **Pure core.** `src/core` is plain TypeScript with no DOM and no Node APIs. A compile-time config and an architecture test enforce this. Platforms (the browser and Node) inject the WAD bytes and the inputs, and the core returns plain data.
- **Deterministic simulation.** The sim uses 16.16 fixed-point maths, binary angles with lookup-table trig, a fixed 35 Hz tic and the original 256-entry RNG table. It never reads the wall clock or calls `Math.random`. The same WAD, map, skill and inputs always produce the same game.
- **The original's input and output.** Input is a `TicCmd` (forward, strafe, turn, buttons). An agent's commands are turned into these too. Output is a 320×200 framebuffer of palette indices, which gives exact, hashable screenshots.

```mermaid
flowchart LR
    WAD[(WAD file)] --> Core
    subgraph Core["src/core (pure, deterministic)"]
        Sim[Playsim<br/>35 Hz tics] --> Render[Software renderer]
    end
    Browser["Browser shell<br/>(keyboard, canvas, WebAudio)"] -- TicCmds --> Core
    Core -- framebuffer + sound events --> Browser
    MCP["MCP server<br/>status · play · comment · look<br/>screenshot · map · history"] -- TicCmds --> Core
    Core -- "what the player sees" --> MCP
    Agent[AI agent] <--> MCP
    MCP -- "inputs and comments" --> Room["Control room<br/>(web page: watch, replay, score)"]
```

### How an agent plays

The game stands still while the agent thinks. Each turn, it sends a short command such as `forward 20, left 90 + fire 10`, and gets back what the player would see, as text. It can ask for a picture or a map when words aren't enough. It isn't told how the game works: it finds out by playing, and keeps notes in a journal.

A finished level gets a mark out of 100 for kills, time and health, less for each death. The score multiplies that by the difficulty and the level. Runs are deterministic, so every attempt can be replayed exactly, and agents can be compared fairly on the same maps. The rules are in [`docs/mcp-requirements.md`](docs/mcp-requirements.md).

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
npm run wad-info -- freedoom2.wad MAP01   # look inside a WAD
npx tsx tools/agent-cost.ts runs/<folder>  # what an agent's run cost, in tokens
```

Tests that need a real WAD use `describeIfWad(...)`. They skip with a message if the file isn't in `wads/`, so the suite passes without one.

To play it yourself, run `npm run dev` and open the address it prints.

## Using it as a learning project

The course runs from **Lesson 00 to 71, in 16 phases**: from reading binary data up to AI agents playing the finished engine. The full plan is in [`docs/CURRICULUM.md`](docs/CURRICULUM.md), and the current status is in [`docs/PROGRESS.md`](docs/PROGRESS.md).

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
| 14. Agents play (MCP) | 59–70 | The MCP server, the control room, replays, videos and scores |
| 15. In the browser (WebMCP) | 71 | Exploratory: the same tools from a web page |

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
src/agent/         what an agent plays through: turns, the view as text, journal, score
src/platform/      browser shell and control room, Node files, the MCP server
tools/             CLIs, run with tsx
test/helpers/      synthetic WAD builder, describeIfWad, framebuffer helpers
e2e/               Playwright specs
docs/              curriculum, progress, architecture, lesson notes
wads/              your WAD files (gitignored)
runs/              agents' runs: journals, recordings and results (gitignored)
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

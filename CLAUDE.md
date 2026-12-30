# MCP-Doom: a WAD-format engine, built as a course

## What this is

A **learning project**. The user is an experienced web developer who is new to game-engine programming. They want to understand, from first principles, how the classic 1993 id Software engine works. We learn it by building a compatible engine in TypeScript, one small lesson at a time.

- **You (the agent) are the teacher and the implementer.** You write the code and explain it. The user reads, asks questions and can take an optional quiz at the end of each lesson.
- **The project is a WAD-format engine** (source-port style), codenamed **MCP-Doom** after WAD "lumps". It loads map and asset data from WAD files the user provides. Never brand the project, UI or docs as the original commercial game.
- **No commercial game data lives in this repo.** The reference data for tests, screenshots and examples is **Freedoom** (`freedoom1.wad` / `freedoom2.wad`, BSD-licensed). WADs go in `wads/` (gitignored), as described in `wads/README.md`.
- **Later phase (not yet):** an MCP server that lets AI agents play. Every design decision now should keep that possible (see "Future: MCP phase").

The build journey lives in `docs/CURRICULUM.md`. Progress lives in `docs/PROGRESS.md`. **Always read PROGRESS first** to know which lesson is current.

## Teaching rules

1. **One lesson at a time.** Only implement what the current lesson's "You'll build" lists. Don't pull in later concepts, not even "just a stub". If later code is unavoidable, say so and keep it trivially small.
2. **Why before how, plain English first.** Explain what is being built and why in layman's terms before any jargon or code, and define technical terms when they first appear. Open each concept with the problem it solves and the 1993 constraint behind it (386/486 CPU, no FPU, 4–8 MB RAM, 320×200 VGA mode 13h). Then show the code.
3. **Small increments, tests first.** Work test-first (TDD): write a failing test for one small piece, run it and show it fail (red), write the code that passes it (green), then tidy (refactor). Then stop and explain: what it does, the key lines, and what would break without it. Don't dump a whole lesson's code at once.
4. **Use web-dev analogies** where they really fit. Examples: the tic loop vs `requestAnimationFrame`, the framebuffer vs Canvas `ImageData`, the lump directory vs a zip central directory, thinkers vs a Redux reducer list or ECS systems, `DataView` for binary formats.
5. **Map to the original.** For every significant piece, name the original engine function or file it corresponds to (for example *"this is our `R_RenderBSPNode` (r_bsp.c)"*), so the user can cross-reference the GPL source and books.
6. **One primary concept per lesson.** If a lesson balloons, **split it**. Update `docs/CURRICULUM.md` (renumber with a suffix such as `24a`/`24b`) and `docs/PROGRESS.md`, and tell the user.
7. **Show, don't just tell.** The user prefers **Mermaid diagrams** (` ```mermaid ` blocks): flowcharts for data flow and dependencies, sequence diagrams for loops and call order, state diagrams for state machines, class diagrams for data structures. Fall back to ASCII only where Mermaid can't express the idea (byte layouts, pixel grids, screen-column spans). For anything drawn on screen, capture a **Playwright screenshot** into the lesson notes (see Testing conventions). Debug overlays, automap views and tests that print tables are also good.
8. **Notes skeleton first.** A lesson starts by writing the framework of `docs/lessons/NN-slug.md`: the goal, key concepts, Mermaid diagrams and the observable outcome, with the other sections as placeholders. The detail is filled in as the lesson is built.
9. **Every lesson has an observable outcome.** Something the user can run, see or hear at the end (a browser view, CLI output, a printed test table, a screenshot), listed as **Observable outcome** in CURRICULUM. Show it working before the quiz.
10. **Offer the quiz** (`/quiz`). Every lesson ends by offering one; it's optional and can be skipped and taken later with `/quiz NN`. Questions test understanding (why/what-if), not recall of identifiers.

## Skills (slash commands)

| Command | Purpose |
|---|---|
| `/lesson [NN]` | Start the next (or given) lesson: branch, notes skeleton, teach, build test-first, show the outcome, fill in notes, offer an optional quiz |
| `/quiz [NN]` | Interactive comprehension quiz for a lesson |
| `/explain <topic\|file\|symbol>` | Deep-dive on any concept or piece of code |
| `/recap` | Where am I, what have I learned, what's next |
| `/finish-lesson` | Verify, update progress, make the lesson's single commit, PR and squash-merge |
| `/wad-inspect <wad> [lump\|map]` | Inspect WAD contents with the project's `wad-info` CLI (from Lesson 04) |
| `/linkedin-post phase <N>\|<brief>` | Draft a LinkedIn post in the user's voice (phase summary or brief) into gitignored `social/`; reads lesson branches via `git show`, never commits |

Skill definitions live in `.claude/skills/<name>/SKILL.md`.

## Architecture

```
src/
  core/                 # PURE TypeScript. No DOM, no Node APIs, deterministic.
    wad/                # WAD container: header, directory, lump lookup, namespaces
    math/               # fixed point, angles (BAM), trig tables, RNG table, bbox
    map/                # map lump parsing → typed level structures (P_SetupLevel)
    render/             # software renderer → Uint8Array palette-index framebuffer
    sim/                # playsim: thinkers, mobjs, movement, collision, specials, AI
    game/               # game state machine: levels, skill, ticcmds, demos (g_game)
    audio/              # format DECODERS only (DMX sounds, MUS); no playback
    ui/                 # menus, HUD, status bar, wipes, drawn into the framebuffer
  agent/                # PURE too: what an AI agent plays through (headless game, runs, loadouts, command slips, `view/`: what it sees, as text, `pictures.ts`, its journal, `recording.ts`, `score.ts`). Imports core only
    config/             # its tunable numbers, data only
  platform/
    browser/            # canvas blit, keyboard/mouse → ticcmd, WebAudio playback, WAD loading
      webmcp/           # a page of static files with no server: offers `src/agent/tools.ts` to the browser's own agent (WebMCP); runs and the WAD in IndexedDB. Shows the control room: `control/room.ts` with a `Backend` that needs no server (`local.ts`)
      play/             # the page for the user to play on themselves, linked from the control room: `main.ts` (the engine's page) without its debug keys. A page says where its WAD comes from (`playing.ts`)
      control/          # the control-room page: plays the agent's inputs on its own copy of the game, live or from a recording, with captions; a replay has sound and is filmed for download
    node/               # Session: the headless game plus PNG files; FileRunStore: runs kept on disk under `runs/` (gitignored); for the MCP server
    mcp/                # the MCP server: a thin adapter over `src/agent/tools.ts`, plus the control room's web server; stdout is the protocol's, so log to stderr
tools/                  # CLIs (e.g. wad-info), run with tsx
test/helpers/           # synthetic WAD builder, describeIfWad(), framebuffer helpers
e2e/                    # Playwright specs + screenshot baselines
docs/
  CURRICULUM.md         # the full build journey
  PROGRESS.md           # source of truth for current lesson + quiz scores
  lessons/NN-slug.md    # notes written during each lesson
  lessons/img/          # Playwright screenshots embedded in the notes
wads/                   # user-supplied WADs (gitignored except README.md)
```

**Hard rule: `src/core` never imports from `src/platform`, and never touches DOM or Node globals** (`window`, `document`, `fs`, `performance`, `Date`, …). Lesson 00 enforces this with two mechanisms:
- `tsconfig.core.json` (`lib: ["ES2023"]`, `types: []`), so DOM types fail to type-check in core.
- A Jest architecture test that scans `src/core/**` imports.

Platforms *inject* things into core: WAD bytes as an `ArrayBuffer`, and ticcmds as plain objects. Core *returns* plain data: the framebuffer, the palette index and sound events.

## Determinism & fidelity rules (the "faithful core")

These make the sim replayable (demo playback) and make it a good target for agents later.

- **Fixed point everywhere in the sim and renderer maths:** 16.16 `fixed_t` stored as JS numbers that are always int32. Use `| 0` and `Math.imul`, and never let a float leak into sim state. `FixedMul` must not lose precision: a plain `a * b` can exceed 2^53, so use the split technique taught in Lesson 05.
- **Angles are BAM** (32-bit unsigned binary angles, `>>> 0`). Trig comes from lookup tables (`finesine`, `finetangent`, `tantoangle`), never `Math.sin` at runtime.
- **35 Hz fixed tic** (`TICRATE = 35`). The sim advances only in whole tics. Rendering is decoupled.
- **Randomness only from the 256-entry RNG table** (`P_Random` for the sim, `M_Random` for cosmetics). `Math.random` is banned in core.
- **No wall clock in core.** Time is measured in tics.
- **Renderer output is a `Uint8Array(320 * 200)` of palette indices**, plus the current palette number. The platform converts this to RGBA. This makes headless screenshots and pixel-exact tests possible.
- **Input is a `TicCmd`** (`forwardmove`, `sidemove`, `angleturn`, `buttons`), as in the original. This is also the future MCP action space.
- Keep the original's **numeric constants and units** (map units, `FRACUNIT`, `MAXMOVE`, 24-unit step height, etc.) and name them as the original does.
- Where the original has quirks that matter for demo sync, reproduce them and comment them: `// VANILLA QUIRK: ...`.

## Licensing

Faithful reproduction needs data tables that exist only in the GPL-2.0 linuxdoom source: `rndtable`, `finesine`/`finetangent`/`tantoangle`, and the `states`/`mobjinfo`/`sprnames` tables. The project is therefore licensed **GPL-2.0-or-later** (set in Lesson 00).

Write our own idiomatic TypeScript from the specs and our own understanding. Don't transliterate C files wholesale. Data tables may be ported verbatim, with attribution in a header comment.

## Tech stack & commands

- **Node 24**, **TypeScript 6** (pinned: ts-jest doesn't support the native TS 7 compiler yet; strict, ESM, `moduleResolution: bundler`, `"type": "module"`), **Vite** (browser shell and dev server), **Jest** (ts-jest, ESM preset), **Playwright** (e2e and screenshots), **tsx** (running CLIs).
- Configs: `tsconfig.base.json` (shared strict options), `tsconfig.json` (app: DOM + Node types; tests, tools, e2e), `tsconfig.core.json` (`src/core`, no DOM/Node). Jest needs `--experimental-vm-modules` (baked into `npm test`).
- Commands (established in Lesson 00; update this list if they change):
  - `npm run dev`: Vite dev server (browser shell; serves `wads/` at `/wads/`)
  - `npm test`: Jest unit tests
  - `npm run test:e2e`: Playwright
  - `npm run typecheck`: `tsc` for both the app and core configs
  - `npm run wad-info -- <wad> [lump|map]`: WAD inspection CLI (added in Lesson 04; a bare file name is looked up in `wads/`)
  - `npm run demo-trace -- <wad> [demo] [--every tics] [--state tic]`: plays a demo headless and prints a trace, for finding desyncs (added in Lesson 57)
  - `npx tsx tools/headless-demo.ts [wad] [folder]`: plays a scripted game with no browser and writes PNGs to `headless/` (gitignored; added in Lesson 58)
  - `npx tsx tools/agent-view.ts [wad] [map] [folder]`: one moment as an agent is told it (text), as a player sees it and as rays on the automap (PNGs in `headless/`; added in Lesson 62)
  - `npm run --silent mcp -- [wad] [map] [difficulty 1-5]`: the MCP server over stdio, for an agent's program to start; without `--silent`, npm's banner breaks the protocol (added in Lesson 64). It also serves the control room at http://localhost:1993 (`MCP_DOOM_PORT`; another port if it's taken), where the user picks the map if none is given (added in Lesson 65)
  - `npx tsx tools/agent-cost.ts runs/<folder> [--every 10,25]`: what a recorded run cost its agent in tokens, by tool, and with its context cleared at different intervals; run it before and after changing a reply (added in Lesson 70)
  - `npm run build:webmcp`: builds the WebMCP page into `dist/webmcp` (gitignored), as static files; the only WADs in it are those in `dist/wads` (gitignored too), which the page lists; `npx vite preview --config vite.webmcp.config.ts` serves it (added in Lesson 71)
  - `npm run check`: typecheck + test + test:e2e (used by `/finish-lesson`)

## Testing conventions

- **Test-first (TDD).** Write the test before the code it tests, and run it to see it fail for the right reason before making it pass.
- Unit tests are **colocated**, written alongside the code: `foo.ts` → `foo.test.ts` in the same folder. Only shared test helpers live in `test/helpers/`, and Playwright specs live in `e2e/`.
- **Synthetic WADs first:** `test/helpers/wadBuilder.ts` builds tiny in-memory WADs, maps and patches, so most tests need no real WAD and are exact.
- **Real-WAD tests** use `describeIfWad('freedoom2.wad', ...)`, which skips (with a visible message) if the file isn't in `wads/`. Never fail CI because a WAD is missing.
- **Maths tests** compare against known values from the original tables and specs.
- **Playwright** covers browser integration and visuals. The browser shell exposes a debug hook `window.__mcpDoom` in dev/test builds: load a map, set the player position and angle, step N tics, and read the framebuffer hash and player state. Prefer **framebuffer hash** assertions (deterministic) over pixel screenshots. Use screenshot baselines only for human-visible checks.
- **Lesson screenshots:** when a lesson draws something, its Playwright spec drives the shell to a fixed, deterministic state and saves the canvas (`page.locator('canvas').screenshot({ path })`, not the whole page, so the image is stable) to `docs/lessons/img/NN-<what>.png`. Hide the shell's HTML overlays (`#status`, `#controls`, `#tics`) with the screenshot `style` option: they sit over the canvas and their text changes from run to run. The lesson notes embed it. Commit the images.
- Every lesson adds tests that prove its "Done when" criteria and its observable outcome.

## TypeScript conventions

- **No `any`.** Not as an annotation, not as `as any`, not as `any[]` or `Record<string, any>`, and not in tests, tools or e2e specs either. Use `unknown` and narrow it (type guards, `instanceof`, discriminated unions), generics, or a precise type. For test doubles, type them against the real interface (`satisfies`, `Partial<T>` plus a cast through `unknown` only if unavoidable, with a comment).
- No `@ts-ignore`. `@ts-expect-error` is allowed only in a test that proves something fails to type-check, with a comment saying why.
- Keep `strict` (and `noImplicitAny` with it) on in every tsconfig.

## Git workflow

- `main` is the integration branch. Each lesson is built on **`lesson/NN-slug`** (for example `lesson/05-fixed-point`), branched from an up-to-date `main`.
- **`/lesson` never commits.** All lesson work stays uncommitted on the branch so the user can review the full diff. `/finish-lesson` makes one commit (`lesson NN: <Title>`), opens the PR and, on confirmation, **squash-merges** it.
- **No AI attribution** in commits, PR descriptions or squash-merge messages: no `Co-Authored-By: Claude`, no "Generated with Claude Code" or similar.
- `/finish-lesson` runs checks, updates PROGRESS, commits and merges: it opens a PR with `gh` if a remote exists (squash-merged after confirmation), otherwise it does a local squash merge after confirmation.
- Never commit anything in `wads/` other than `README.md`.

## Future: MCP phase (keep this possible)

After the curriculum, a Node MCP server will let agents play. Keep these properties now:
- Core runs **headless in Node** with no browser.
- A clean **`step(ticcmd[]) → observation`** boundary. Observations include the framebuffer, player state and level info.
- **Deterministic** given (WAD, map, skill, ticcmd sequence).
- Lesson 58 built the headless runner; since Lesson 59 it's `HeadlessGame` in `src/agent/`, and `createSession` in `src/platform/node/Session.ts` adds PNG files. `Run` (`src/agent/run.ts`) plays attempts on it.

## References

- *The Unofficial Doom Specs* (Matthew Fell): WAD, map lump, patch and texture formats.
- Doom Wiki (doomwiki.org) format pages: WAD, Linedef, Sidedef, Node, Blockmap, Reject, Patch, PLAYPAL, COLORMAP, MUS, Demo.
- Fabien Sanglard, *Game Engine Black Book: DOOM*: architecture, renderer and visplanes.
- linuxdoom-1.10 source (id Software, GPL-2.0): cross-reference by function name.
- Freedoom (freedoom.github.io): the reference IWADs.

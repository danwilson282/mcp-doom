# Lesson 14: The game loop & ticcmds

**Goal:** A fixed 35 Hz simulation loop decoupled from rendering, driven by `TicCmd` input.
**Branch:** lesson/14-game-loop-ticcmds · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173>: a **tic overlay** in the top-right corner shows `gametic` rising at exactly 35 per second, the measured tic rate and the browser's frame rate (60, 120, 144… whatever your display does: the tic rate doesn't change), and the `TicCmd` your keys are producing right now. `npm run test:e2e` fakes the browser clock, runs 10 seconds of frames and asserts exactly 350 tics ran; it also opens the shell paused, steps 70 tics and saves the overlay to `docs/lessons/img/14-tic-overlay.png`.

## In plain English

A game has to do two different jobs over and over: *move the world forward* (players walk, doors open, monsters think) and *draw a picture of it*. The browser offers one heartbeat, "the screen is about to refresh", but that beat goes 60 times a second on one monitor and 144 on another, and stalls when the tab is hidden. If the world moved forward once per beat, the game would run more than twice as fast on a fast monitor. So the engine keeps its own clock: the world always moves in fixed steps of 1/35 of a second, called **tics**, like a metronome that ignores how fast the drummer plays. Each screen refresh asks "how many tics are due by now?" and runs exactly that many. The other half of this lesson is input: instead of the world reading the keyboard directly, each tic gets a small "order slip" (a **ticcmd**: move forward this much, turn this much, fire or not). The world only ever reads order slips, so a keyboard, a recorded demo, a network player or (later) an AI agent can all drive it the same way.

## Key concepts

- **Tic:** one fixed step of the simulation, 1/35 s (`TICRATE = 35`). Everything in the sim is measured in tics, never in milliseconds.
- **Fixed timestep vs variable frame rate:** the sim always advances by exactly one tic; the renderer draws whenever the browser gives it a frame. The two rates are independent.
- **The accumulator (how many tics are due?):** turn elapsed real time into "tics that should have happened by now", subtract the tics already run, run the difference. Vanilla computes it from absolute time (`I_GetTime`), so rounding never drifts.
- **`TicCmd`:** the per-tic input record: `forwardmove`, `sidemove`, `angleturn`, `buttons`. It's the only way input reaches the sim, which makes demos (a list of ticcmds), netplay (exchange ticcmds) and agent control (send ticcmds) all the same problem.
- **`G_BuildTiccmd`:** turns "which keys are held" into a ticcmd, with vanilla's walk/run speeds and its slow-then-fast turning.

## The problem

In 1993 the PC had no reliable "frame done" signal and wildly different CPU speeds: a 386 might draw 10 frames a second, a fast 486 35. Games tied to the frame rate ran at different speeds on different machines (the reason old PCs had a "turbo" button). The original engine instead hooked the PC's programmable timer chip to fire an interrupt 35 times a second (35 Hz divides the 70 Hz VGA refresh evenly), and the main loop runs however many tics that counter says are due, then draws one frame. A slow machine draws fewer frames but the world moves at the same speed. And because a tic is a fixed step and input arrives as fixed records, the same inputs always produce the same game: that's what makes demo recording (and, for us later, agents) possible.

## The idea

The loop, once per browser frame (our `D_DoomLoop` + `TryRunTics`):

```mermaid
sequenceDiagram
  participant B as Browser (rAF)
  participant L as loop.ts
  participant I as input.ts
  participant C as core TicCmdBuilder
  participant G as core Game
  participant R as render + overlay
  B->>L: frame(now)
  L->>L: due = tics that should exist by now − tics run
  loop due times (0, 1, 2 …)
    L->>I: keys() (gamekeydown[])
    I-->>L: GameKeys held now
    L->>C: build(keys) (G_BuildTiccmd)
    C-->>L: TicCmd
    L->>G: tick(cmd) (G_Ticker): gametic++
  end
  L->>R: draw frame, update overlay
```

Why tics, not frames: the same 1 second of real time on three displays.

```mermaid
flowchart LR
  subgraph "60 Hz display"
    A60["60 frames"] --> T60["35 tics"]
  end
  subgraph "144 Hz display"
    A144["144 frames"] --> T144["35 tics"]
  end
  subgraph "hidden tab, then back"
    AH["1 late frame"] --> TH["≤ 35 tics (capped catch-up)"]
  end
```

Where input comes from: everything converges on the `TicCmd`.

```mermaid
flowchart LR
  K["Keyboard<br/>(input.ts)"] --> B["TicCmdBuilder<br/>(G_BuildTiccmd)"]
  B --> C(["TicCmd"])
  D["Demo file<br/>(Lesson 57)"] --> C
  N["MCP agent<br/>(Lesson 58+)"] --> C
  C --> G["Game.tick<br/>(G_Ticker)"]
```

## Plan

- [x] 1. `TicCmd` type and `Game.tick(cmd)` counting `gametic` (core)
- [x] 2. `TicCmdBuilder`: held game keys → `TicCmd`, vanilla speeds and slow-turn (core, `G_BuildTiccmd`)
- [x] 3. The tic accumulator: how many tics are due at a given time, no drift, capped catch-up (fake clock; 60/144 Hz)
- [x] 4. `input.ts`: keyboard codes → held game keys, cleared on blur
- [x] 5. Wire the shell: rAF loop, tic overlay, debug hook (`pause`, `runTics`, `gametic`); e2e with a faked clock + screenshot

## What we built

### `src/core/game/ticcmd.ts`: the order slip (test: `ticcmd.test.ts`)
The one record of player input the sim ever sees. Four fields, in vanilla's units:

```ts
export interface TicCmd {
  forwardmove: number; // signed byte: walk 25, run 50
  sidemove: number;    // signed byte: walk 24, run 40
  angleturn: number;   // top 16 bits of a BAM angle; + is left (counterclockwise)
  buttons: number;     // BT_ATTACK | BT_USE
}
```
Vanilla's `consistancy` (netgame desync check) and `chatchar` are left out: we have no netgame or chat.

### `src/core/game/Game.ts`: the sim's clock (test: `Game.test.ts`)
For now the whole "world" is one counter. `tick(cmd)` is our `G_Ticker`: it copies the cmd (as vanilla copies it into `players[i].cmd`) and adds one to `gametic`. `TICRATE = 35` lives here. `Game` never reads a clock: whoever calls `tick` decides when a tic is due.

### `src/core/game/buildTicCmd.ts`: keys → cmd (test: `buildTicCmd.test.ts`)
The rules of `G_BuildTiccmd`, kept pure so a headless runner can reuse them. It takes a `GameKeys` record of held *actions* (`forward`, `turnLeft`, `strafe`, `speed`, `fire`…), not physical keys. (The curriculum put this in `input.ts`; we split it so the DOM half and the rules half live where they belong.)

```ts
if (keys.turnLeft || keys.turnRight) this.turnheld++;
else this.turnheld = 0;
const tspeed = this.turnheld < SLOWTURNTICS ? 2 : speed; // ANGLETURN[2] = 320: the slow turn
```
The vanilla tables are `FORWARDMOVE = [0x19, 0x32]`, `SIDEMOVE = [0x18, 0x28]` and `ANGLETURN = [640, 1280, 320]`, and the result is clamped to `MAXPLMOVE` (0x32).

### `src/platform/browser/loop.ts`: the metronome and the loop (test: `loop.test.ts`)
`TicClock.ticsDue(now)` is the accumulator, done vanilla's way (`I_GetTime`): tics due = ⌊elapsed since start × 35 / 1000⌋ − tics already run. It counts from a fixed start, so per-frame rounding never builds up. The hour-at-60-Hz test gets exactly 126,000 tics.

```ts
const target = Math.floor(((nowMs - this.base) * TICRATE) / 1000);
const due = target - this.ticsRun;
this.ticsRun = target;
return Math.min(due, MAXCATCHUP); // a hidden tab doesn't fast-forward 350 tics
```
`MainLoop` is `D_DoomLoop`: on every `requestAnimationFrame` it runs the due tics, then calls `draw`. `pause`/`resume` stop and restart the tics (resume resets the clock, so the paused time is skipped, not caught up), and `runTics(n)` steps an exact count for tests and the debug hook.

### `src/platform/browser/input.ts`: the keyboard (test: `input.test.ts`)
`KeyboardInput` is our `gamekeydown[]`: the set of physical keys held now (by `KeyboardEvent.code`, so bindings sit in the same place on any layout and Shift doesn't turn `,` into `<`). `DEFAULT_BINDINGS` are vanilla's defaults. `clear()` runs on window blur, because a key released while another window has focus never sends its `keyup`.

### `src/platform/browser/ticOverlay.ts`: the readout (test: `ticOverlay.test.ts`)
`RateMeter` measures tics/s and frames/s, and `overlayText` formats the overlay. The meter averages **from a fixed start** and refreshes its reading once a second, for the same reason `TicClock` does (see Gotchas).

### `src/platform/browser/main.ts`, `debugHook.ts`, `index.html`: wiring (test: `e2e/loop.spec.ts`)
Each tic: `game.tick(cmdBuilder.build(input.keys()))`. Each frame: redraw if any tics ran, update the `#tics` overlay. **P** pauses. `?paused=1` starts paused at `gametic` 0. The debug hook gains `gametic()`, `ticcmd()`, `paused()`, `pause()`, `resume()` and `runTics(n)`. The e2e spec uses Playwright's fake clock (it fakes `performance.now` and `requestAnimationFrame` together) to run 10 s of frames instantly and expects exactly 350 tics.

## Gotchas & vanilla quirks

- **Count from a fixed start, never add up deltas.** `acc += dt` with `dt = 16.666…` accumulates float error. Vanilla's `I_GetTime` (and our `TicClock`) computes the absolute tic number from total elapsed time instead.
- **Measuring the rate has the same trap.** The first overlay measured each one-second window separately and showed **34.7** for a loop running at exactly 35. Playwright's frames are 16 ms apart, so a "1 s" window is really 1008 ms and holds 35 or 36 tics depending on where its edges fall. Averaging from a fixed start fixes it. The remaining error is at most 1 tic ÷ elapsed seconds, so the reading settles on 35.0 within about 20 s.
- **Catch-up cap (our deviation).** DOS never suspended the game; a browser suspends rAF in hidden tabs. Without `MAXCATCHUP` (35 tics), returning after 10 s would run 350 tics in one frame. Vanilla has no cap.
- **// VANILLA QUIRK: strafe clamp.** The strafe modifier + a turn key and a strafe key both add `SIDEMOVE`, reaching 80 when running; `MAXPLMOVE` caps it at 50. (Vanilla players found that *other* combinations get past the cap: "SR50" strafe-running, which comes from adding the mouse/joystick after the clamp. We'll meet it when mouse input arrives.)
- **Two-stage turning:** `turnheld < SLOWTURNTICS` gives 5 slow tics (320), then full speed (640 / 1280). Tap to aim, hold to spin.
- **Angles grow counterclockwise**, so turning right makes `angleturn` negative.
- **Stuck keys on blur**, and **`code` vs `key`**: see `input.ts` above.
- **Live readouts leak into screenshots.** The overlay is fixed over the canvas, so the first run stamped `gametic 90 · 35.5 fps 61` onto Lessons 11–13's canvas screenshots. That made them change on every run. The earlier specs now hide `#tics` along with `#status` and `#controls`. Hashing the framebuffer would never have caught it: the overlay is HTML, not pixels in our `Uint8Array`.
- **The arrows do double duty for now.** They pan the automap *and* go into the ticcmd. Vanilla's `AM_Responder` eats them when not in follow mode; once there's a player to follow (Lesson 15) they'll go to the player. Automap pan and zoom are also still one step per keydown rather than per tic held (vanilla's `AM_Ticker`); that moves to the tic loop in Lesson 15 as well.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/game/ticcmd.ts#TicCmd` | `ticcmd_t` (d_ticcmd.h) |
| `src/core/game/ticcmd.ts#BT_ATTACK`, `BT_USE` | `buttoncode_t` (d_event.h) |
| `src/core/game/Game.ts#TICRATE` | `TICRATE` (doomdef.h) |
| `src/core/game/Game.ts#Game.tick` | `G_Ticker` (g_game.c) |
| `src/core/game/buildTicCmd.ts#TicCmdBuilder.build` | `G_BuildTiccmd` (g_game.c): `forwardmove[]`, `sidemove[]`, `angleturn[]`, `turnheld`, `SLOWTURNTICS`, `MAXPLMOVE` |
| `src/platform/browser/input.ts#KeyboardInput` | `gamekeydown[]` (g_game.c), set by `G_Responder` from `I_GetEvent` (i_video.c) |
| `src/platform/browser/input.ts#DEFAULT_BINDINGS` | `key_up`, `key_strafe`, … defaults (m_misc.c) |
| `src/platform/browser/loop.ts#TicClock` | `I_GetTime` (i_system.c) |
| `src/platform/browser/loop.ts#MainLoop` | `D_DoomLoop` (d_main.c), `TryRunTics` (d_net.c) |

## Try it

```bash
npm run dev            # open http://localhost:5173
npm test -- src/core/game src/platform/browser
npx playwright test e2e/loop.spec.ts
```

- The green overlay in the top-right shows `gametic` climbing and `tics/s` settling on **35.0**, whatever `fps` your display reports. Drag the window to a 144 Hz monitor if you have one: `fps` changes and `tics/s` doesn't.
- Hold `,` or `.` (strafe), Shift (run), Ctrl (fire), Space (use) or an arrow: the `cmd` line shows the TicCmd each tic is getting. Hold ← and watch `turn` go 320 for five tics, then 640.
- **P** pauses and resumes. After resuming, `gametic` carries on from where it was: the paused time isn't caught up.
- Switch to another tab for a few seconds and back: at most one second of tics runs at once.
- `http://localhost:5173/?paused=1` starts at tic 0. In the devtools console: `__mcpDoom.runTics(70)`, `__mcpDoom.gametic()`, `__mcpDoom.ticcmd()`.

The overlay after `?paused=1` and `runTics(70)`:

![Tic overlay after exactly 70 tics, paused](img/14-tic-overlay.png)

## Quiz (optional)

1. **A friend's monitor runs at 144 Hz and yours at 60 Hz. If the sim advanced once per `requestAnimationFrame`, what would happen in a co-op game or demo playback, and how does the tic clock prevent it?**
   <details><summary>Answer</summary>Their game would run 2.4× faster: monsters, doors and their movement would all be sped up, and a demo recorded on one machine would desync on the other, because the recording is one cmd per tic. The tic clock makes the number of sim steps depend only on elapsed time (35 per second). The display rate only changes how many pictures are drawn between them.</details>

2. **Why does `TicClock` compute `floor(elapsed × 35 / 1000) − ticsRun` instead of keeping `acc += dt` and running a tic each time `acc ≥ 28.57`?**
   <details><summary>Answer</summary>Each `dt` and each subtraction of 1000/35 is a floating-point number that isn't exact, and the small errors add up over thousands of frames, so the game slowly gains or loses tics. Counting from a fixed start means every frame recomputes the true total, so any rounding is corrected on the next frame and never accumulates. (We met the same trap again when measuring the rate for the overlay.)</details>

3. **Why is input handed to the game as a `TicCmd` instead of letting the sim read the keyboard? Name two features this makes possible.**
   <details><summary>Answer</summary>Then the sim depends only on (starting state, list of cmds), which makes it deterministic and easy to feed from anywhere. Demos are just the recorded cmds replayed. Netplay exchanges each player's cmds and every machine runs the same sim. Our future MCP agents control the game by sending cmds, with no fake keyboard. It also lets tests drive the game exactly.</details>

4. **What if `KeyboardInput` didn't clear on `blur`? Describe what the player would see.**
   <details><summary>Answer</summary>If you alt-tab away while holding ↑, the `keyup` is delivered to the other window, not ours. When you come back, ↑ still counts as held, so the player keeps walking forward (and every ticcmd says `forwardmove 25`) until you press and release ↑ again.</details>

5. **Our loop caps catch-up at 35 tics per frame, which vanilla doesn't. What would happen without it when you return to a tab hidden for a minute? And why is dropping that time OK here but would break a netgame?**
   <details><summary>Answer</summary>Browsers stop rAF in hidden tabs, so the first frame back would find 2,100 tics due and run them all at once: a long freeze, then the world jumps a minute ahead (with the keys "held" during that minute applied to every tic). Dropping the time just means the single-player sim pauses while you're away, which nobody notices. In a netgame every peer must run the same tics, so you can't silently skip; vanilla's `TryRunTics` waits for and runs every tic in lockstep instead.</details>

## Further reading
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the main loop, the timer interrupt and `TryRunTics`.
- Glenn Fiedler, "Fix Your Timestep!" (gafferongames.com): the accumulator pattern.
- Doom Wiki: "Tic", "Demo", "Turbo".

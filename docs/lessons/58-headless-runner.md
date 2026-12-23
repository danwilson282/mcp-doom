# Lesson 58: Headless runner: hand-off to the MCP phase

**Goal:** Run the full game headless in Node with a `step(ticcmds) → observation` API and PNG screenshots.
**Branch:** lesson/58-headless-runner · **Date:** 2026-12-23

## Observable outcome

`npx tsx tools/headless-demo.ts` plays a short scripted game with no browser, and writes PNG pictures that match the browser's screen exactly.

## In plain English

Until now, the game has needed a web page to live in. Today we run the same game with no screen, no speakers and no keyboard: a program says "walk forward for a second" and gets back what the player would see and know. It's like playing chess by post: you send a move, you get back the state of the board, and nobody has to sit at the table. That's what an AI agent needs in order to play, and it also lets it save its place and try something else.

## Key concepts

- **Headless**: running with no display, like a headless browser.
- **Session**: one game being played, with a small set of things you can ask of it.
- **Step**: run some input for some tics, then look.
- **Observation**: everything the player could know just now, as plain data: the picture, health, position, what's in sight.
- **Snapshot, restore**: save the game's exact state, and come back to it.

## The problem

In 1993 the game and the computer were one: the main loop read the clock, the keyboard and the video card directly, so there was no running it without them. We've kept them apart since Lesson 00: core never touches the browser, never asks the time, and takes its input as plain objects. This lesson is where that pays off. There's hardly anything left to write.

## The idea

```mermaid
flowchart TB
  subgraph Core["src/core: the same code in both"]
    G["Game#tick"] --> F["Framebuffer<br/>320 × 200 palette numbers"]
  end
  subgraph Browser["platform/browser"]
    K["keyboard"] --> G
    F --> C["canvas"]
  end
  subgraph Node["platform/node"]
    A["agent, or a script"] -- "step(cmds)" --> G
    F --> P["PNG file"]
    F --> O["observation"]
  end
```

```mermaid
sequenceDiagram
  participant A as Agent
  participant S as Session
  A->>S: step(forward, 35)
  S-->>A: observation
  A->>S: snapshot()
  S-->>A: every input so far
  A->>S: step(left, 20)
  S-->>A: a dead end
  A->>S: restore(snapshot)
  Note over S: new game, replay the inputs
  S-->>A: back at the junction
```

## Plan

- [x] PNG: write a picture from Node
- [x] Session: step and observe
- [x] Snapshot and restore
- [x] The headless demo, checked against the browser

## What we built

**`src/platform/node/png.ts`** (test: `png.test.ts`) writes a picture file. One kind of PNG is a list of colours followed by a byte per pixel saying which, and that's exactly what our framebuffer is. So there's no converting: the palette goes in one chunk, the pixels in another, and Node's own `zlib` squeezes them.

**`src/platform/node/Session.ts`** (test: `Session.test.ts`) is one game being played, for a program instead of a person. It's the browser shell with everything browser taken out: load the pictures, give the game its levels, draw the frame.

```ts
const session = createSession({ wad, map: 'MAP14' });
const seen = session.step({ forwardmove: 50, sidemove: 0, angleturn: 0, buttons: 0 }, 35); // run for a second
seen.position;     // { x, y, z, angle } in map units and degrees
seen.things;       // [{ type: 'MT_POSSESSED', kind: 'monster', distance: 205, bearing: 12, ... }]
seen.framebuffer;  // 320 × 200 palette numbers
```

`step` checks each cmd first. A person's keyboard can't produce `NaN`, but an agent's code can, and one `NaN` would spread through the whole game.

**Saving a game is Lesson 57 again.** A snapshot is where the game started and every input since. Restoring plays them back without drawing. That takes about a second for five minutes of play, can't leave anything out, and is plain JSON. The state hash checks that the replay came out the same:

```ts
for (const cmd of cmds) game.tick(cmd);
if (stateHash(game) !== hash) throw new Error('restore: the replay came out different: ...');
```

**`tools/headless-demo.ts`** (test: `headless-demo.test.ts`) plays a short script and writes the pictures.

**`e2e/headless.spec.ts`** is the proof. It holds down the same keys in the real browser and compares the two at each of the seven steps: player stats, framebuffer hash, and every pixel of the PNG against the canvas.

**Nothing in `src/core` changed.** That was the point of the rule from Lesson 00.

## Gotchas & vanilla quirks

- **The agent can see in the dark.** `things` uses the monsters' own line-of-sight test, which ignores light. In the first picture below it lists two zombies about 310 units away, and the screen shows only black. An agent given the list has an advantage over a person. The MCP phase will have to decide whether that's fair.
- **Snapshots get slower as a game goes on**, because they start from the beginning. If that ever hurts, keep a snapshot in memory every few minutes and replay from the nearest.
- **`session.game` is for looking at.** Change something through it, and a snapshot won't know. The hash will catch it on restore.
- **Another WAD, or a changed engine, breaks old snapshots**, like demos between versions of the original. They fail with an error, not with a subtly different game.
- **Tall pixels.** 320 × 200 filled a 4:3 screen, so each pixel was taller than wide. `screenshot(5, 6)` gives the right shape, `screenshot()` the raw one.
- **No menu, melt or sound.** The melt also draws on the cosmetic random numbers, which the status bar's face uses. So the browser matches when it runs without the melt, as it does with `?paused=1`. With it, only the face could differ.
- **No co-op.** The original's `step` took a cmd for each of four players. Ours takes one.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/platform/node/Session.ts#createSession` | the start-up order of `D_DoomMain` (d_main.c) |
| `Session#step` | the loop in `D_DoomLoop` (d_main.c), without the clock |
| `Session` drawing a frame | `D_Display` (d_main.c) |
| `src/platform/node/png.ts` | none: `M_ScreenShot` (m_misc.c) wrote PCX files |

## Try it

```
$ npx tsx tools/headless-demo.ts
start        tic   1  at -160,-1184  health 100  bullets 50  0/92 kills  sees: MT_POSSESSED 320 away, 0° left; MT_POSSESSED 356 away, 9° right; MT_POSSESSED 358 away, 10° left  screen 1a9e8383
first-down   tic  41  at -160,-1184  health 100  bullets 48  1/92 kills  sees: MT_POSSESSED 312 away, 8° right; MT_POSSESSED 316 away, 7° left  screen 62467960
second-down  tic 101  at -160,-1184  health 100  bullets 44  2/92 kills  sees: MT_POSSESSED 205 away, 12° left  screen f7b7aa53
aim-left     tic 107  at -160,-1184  health 100  bullets 43  2/92 kills  sees: MT_POSSESSED 205 away, 1° right  screen 7b611fc1
all-down     tic 167  at -160,-1184  health 100  bullets 39  3/92 kills  sees: no monsters  screen ec006138
aim-back     tic 174  at -160,-1184  health 100  bullets 39  3/92 kills  sees: no monsters  screen d8cc0ad7
clips        tic 194  at -170,-1350  health 100  bullets 44  3/92 kills  sees: MT_POSSESSED 479 away, 12° left  screen dbf7bdac
restored tic 41: the same picture
7 pictures in headless/, 334 ms
```

Look at the last line: five and a half seconds of play, seven pictures and a restore, in a third of a second.

These were written by Node. No browser was involved:

![Tic 41: one zombie down, and two more hidden in the dark](img/58-first-down.png)

![Tic 194: running through the clips they dropped](img/58-clips.png)

## Quiz (optional)

1. Core needed no changes at all to run in Node. Which early rules made that possible?
<details><summary>Answer</summary>Core never touches the browser, never reads a clock, takes its input as plain objects, and draws into an array instead of a canvas. So there was nothing in it that needed a browser.</details>

2. We save a game as its inputs, not its state. What does that make easy, and what does it cost?
<details><summary>Answer</summary>It's small, it's plain JSON, and it can't forget a field someone adds later. It costs time that grows with the length of the game, and it only works with the same WAD and engine.</details>

3. Why does the snapshot carry a hash, if a replay always comes out the same?
<details><summary>Answer</summary>It only does for the same WAD and the same engine. With another version it would quietly go somewhere else. The hash turns that into an error.</details>

4. An agent calls `step(cmd, 35)`. Another calls `step(cmd)` 35 times. Do they end up in the same place, and which is faster?
<details><summary>Answer</summary>The same place: looking changes nothing. The first is faster, because only the last tic gets drawn and described.</details>

5. Why turn away a cmd with `forwardmove: 99`, when the sim could handle it?
<details><summary>Answer</summary>No key press gives more than 50, so it would be running at twice the speed any player can. Results from it wouldn't be comparable with a person's.</details>

## Further reading

- The PNG specification (w3.org/TR/png): chunks, colour type 3.
- Gymnasium's `Env` (gymnasium.farama.org): the usual `step`/`observation` interface for agents.

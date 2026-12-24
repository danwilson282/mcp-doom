# Lesson 67: Commentary & replay

**Goal:** The agent talks as it plays, and you can play the whole attempt back with its commentary.
**Branch:** lesson/67-commentary-and-replay · **Date:** 2026-12-24

## Observable outcome

📸 A replay in the control room, with a comment overlaid on the action: `npx playwright test commentary`.

## In plain English

Think of a chess match with commentary. Nobody needs to film it: the score sheet, a list of moves, is enough to play the whole game again on any board. Today we keep a score sheet for every attempt, and write the agent's remarks in the margin, next to the move they belong to. Then you can sit down afterwards and watch it all again, with each remark appearing at the moment it was made. Without it, a brilliant run, or a very silly death, would be gone for good.

## Key concepts

- **Demo**: the original's name for a recording of inputs. The game plays them back and works out the rest.
- **Recording**: ours. A demo, plus the starting weapons, the comments and the WAD's fingerprint.
- **Pinned to a tic**: a comment is stored with the game time it was made at, so it always comes back at the same moment.
- **Run-length encoding**: writing "the same again, 30 times" instead of repeating something 30 times.
- **Caption**: a comment drawn on the picture. It has to be broken into lines, and stay up long enough to read.
- **Persona**: a voice for the model to use, described in its briefing.

## The problem

A few minutes of play, as pictures, is hundreds of megabytes: more than most hard disks held in 1993. As inputs it's 4 bytes a tic, about 8 KB a minute. That's how the demos fitted on a floppy disk with the game. The format was cut to the bone, though. It has no room for a comment, nor for what the player started with, because the game always knew: a pistol and 50 bullets. Our agents start with more than that, so a plain demo of theirs would go wrong at the first shot.

## The idea

```mermaid
flowchart LR
  play["play: a slip,<br/>and something to say"] --> journal["journal<br/>said, at tic 412"]
  play --> cmds["ticcmds"]
  journal --> rec["recording<br/>start, inputs, comments, hash"]
  cmds --> rec
  rec --> file[("runs/.../attempt-1.json")]
  file --> replay["replay in the control room"]
  journal --> live["live view"]
  live --> captions["captions, drawn into the picture"]
  replay --> captions
```

```mermaid
stateDiagram-v2
  [*] --> nothing
  nothing --> shown: a comment
  shown --> nothing: 3 seconds
  shown --> next: another is waiting, and this one has had 2 seconds
  next --> shown
```

## Plan

- [x] The recording: written, read, replayed, refused
- [x] Keeping one for every attempt
- [x] A voice: `say`, `learned` and the `comment` tool
- [x] Captions: wrapping and timing
- [x] The replay player in the control room

## What we built

### `src/agent/recording.ts` (`recording.test.ts`)

The score sheet: an attempt, in a file.

```ts
start: { map, skill, nomonsters, loadout },
inputs: [[30, 50, 0, 0, 0], ...],         // how many tics, then the ticcmd
comments: [{ tic: 67, text: 'Oh my GOSH' }],
hash, wad,
```

Agents give the same input for many tics running, so each is written once with a count. `parseRecording` checks everything in a file before we trust it, and `checkWad` refuses a recording from another WAD, whose replay would be nonsense.

### `src/agent/runStore.ts`, `src/platform/node/runStore.ts` (and their tests)

Each run's folder now has `attempt-1.json`, `attempt-2.json` and so on. The file is written again after every turn, so even a run cut short can be watched. It's written beside the old one and then renamed into place, so nobody ever reads half a file.

### `src/agent/host.ts`, `src/agent/tools.ts`, `src/agent/config/briefing.ts` (and their tests)

The voice. `play` takes two more inputs, `say` and `learned`, so talking costs no extra call. The `comment` tool does the same without moving. It works after a death too, which is when there's most to learn. The briefing describes who the agent is: an excited, slightly camp teenager in 1993, with a remark every few turns.

A comment is told to watchers *before* its turn, with the tic it was made at.

### `src/platform/browser/control/captions.ts` (`captions.test.ts`)

What's being said, and drawing it. `Captions` decides which comments are up, in two boxes: one at the top and one above the status bar. Each stays 3 seconds, but gives way after 2 if another is waiting. `wrap` breaks them into lines. `drawCaptions` draws them into the framebuffer with the WAD's own font, so whatever captures the canvas next lesson gets the captions with it.

### `src/platform/browser/control/live.ts` (`live.test.ts`)

The replay player was nearly there already. `LiveView` plays a queue of inputs and checks the hash at the end, and a replay is the same queue, filled from a file:

```ts
for (let tic = 0; tic <= cmds.length; tic++) {
  while (comments[0] && comments[0].tic <= tic) this.queue.push({ type: 'comment', ...comments.shift()! });
  if (tic < cmds.length) this.queue.push(cmds[tic]!);
}
```

Using one player for both is why comments can't land on different tics. A test compares them on MAP10.

### `src/platform/mcp/controlRoom.ts`, `control/main.ts`, `index.html` (`controlRoom.test.ts`, `e2e/commentary.spec.ts`)

Two more routes, `/recordings` and `/recording`, and a list of attempts to watch, from the last 20 runs. A replay runs on a second game beside the live one, so the agent can go on playing while you watch.

## Gotchas & vanilla quirks

- **The original rounds your turns.** A demo keeps one byte of each turn, where the game uses two. So while recording, vanilla turns the player just as coarsely, to match what the file will say. Ours keeps the whole number.
- **A demo without its loadout goes wrong at the first shot.** A test replays a fight with and without: only the first ends the same.
- **Captions run on real time, not game time.** The game stands still while the agent thinks. Counted in game tics, a caption would hang there for as long as it thought.
- **The font has no small letters, accents or emoji.** It covers 63 characters, `!` to `_`. Curly quotes and dashes become plain ones, é becomes E, and emoji are left out of the caption. The recording keeps the original words.
- **The hash was slow only in the tests.** Checking a 28 MB WAD byte by byte took 33 ms in Node and 7 seconds in Jest, which makes every use of a global such as `Math` slow. Four bytes at a time, with `imul` looked up once, takes 11 ms.
- **A recording depends on the engine too.** If a later lesson changed how the sim behaves, old recordings would come out different. The hash at the end would say so.
- **No sound in replays yet.** That's next, with the video.
- **Fixed later: comments drifted behind the game.** There was one box, and comments queued for it. One agent said 453 things in a 191-second attempt, and by the end its captions were nearly 12 minutes late. Now there are two boxes, and a comment that still has no box a second after its moment is left out. It's still in the journal.

![Two comments at once: one at the top, one above the status bar](img/67-two-captions.png)

## Original engine cross-reference

| Ours | Original |
|---|---|
| `makeRecording` | `G_RecordDemo`, `G_BeginRecording`, `G_WriteDemoTiccmd` (g_game.c) |
| `LiveView#replay` | `G_DoPlayDemo`, `G_ReadDemoTiccmd` (g_game.c) |
| `checkWad`, the version | `G_DoPlayDemo` refuses a demo from another version |
| `Captions`, `drawCaptions` | `HU_Ticker`'s message counter, `HUlib_drawTextLine` (hu_stuff.c, hu_lib.c) |
| `wrap` | none: vanilla's messages are one line |

## Try it

```bash
npx playwright test commentary
```

![A replay in the control room, with the agent's remark over the action](img/67-replay.png)

Or reconnect your agent, let it play, and open http://localhost:1993. Its remarks appear on the picture. Under **Replays**, choose an attempt and press **Watch**. The files are in `runs/`.

## Quiz (optional)

1. A recording has no pictures and no positions of monsters. How can a replay show exactly what happened?
   <details><summary>Answer</summary>The sim is deterministic. The same WAD, start and inputs lead to the same state every tic, including the monsters and the random numbers, so the game works it all out again.</details>
2. Why does our file need the loadout, when the original's didn't?
   <details><summary>Answer</summary>A vanilla demo always starts a player with a pistol and 50 bullets, so there was nothing to say. Our agents start with more, by a rule we may change. Without it, the replay's first shot would come from a different gun, and everything after would drift.</details>
3. The agent makes a remark, then thinks for a minute. What would go wrong if captions counted the game's tics?
   <details><summary>Answer</summary>No game tics pass while it thinks, so the caption would stay up for the whole minute. In the replay, where there are no pauses, it would last 3 seconds. Counting real time makes both the same.</details>
4. Why draw captions into the framebuffer, when HTML text over the canvas would be sharper and easier?
   <details><summary>Answer</summary>The next lesson records the canvas as a video. HTML on top of it isn't part of the canvas, so the video would have no captions.</details>
5. You watch a replay that ends with the message that it came out different. What could have happened?
   <details><summary>Answer</summary>The WAD is the same, or it would have been refused. So the engine has changed since it was recorded, or the file has been edited. Either way, what you watched isn't quite what happened.</details>

## Further reading

- Doom Wiki: *Demo* (the file format), and *Longtics* (the later fix for coarse turns).
- g_game.c, `G_WriteDemoTiccmd` and `G_DoPlayDemo`; hu_stuff.c, `HU_Ticker`.
- `docs/mcp-requirements.md`: C1 to C5, D1, D2 and D4.

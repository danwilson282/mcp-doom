# Lesson 52a: The screen melt

**Goal:** The old screen melts away down the glass whenever the game changes what it's showing.
**Branch:** lesson/52a-screen-melt · **Date:** 2026-12-23

## Observable outcome

Run `npm run dev`, open the page and start a new game. The title runs down the screen like wet paint, and the level is behind it. Dying and starting again melts too, and so does quitting.

`npm run test:e2e -- wipe` checks it against core, a few tics at a time, and saves pictures part-way through.

## In plain English

Films don't usually jump from one scene to the next: they fade or wipe. This is the game's. The old picture is cut into thin strips, and each slides down off the screen, some a little before others, with the new picture already in place behind them. It also has a practical side. It covers the join between two things that have nothing to do with each other, and tells you that something new has begun.

## Key concepts

- **Start screen and end screen**: two finished pictures, what was showing and what will be. The melt only mixes them. It doesn't draw anything itself.
- **Column offset**: how many rows a strip has fallen. Below zero means it's still waiting to go.
- **A random walk**: each strip's wait is its neighbour's, give or take one. That's why the edge looks like dripping paint. Unrelated numbers would look like static.
- **`wipegamestate`**: what the screen was last showing. If the game is now showing something else, it's time to melt.

## The problem

A fade was the cheap way to change scene, since VGA could darken every colour at once by changing 256 palette entries. This effect moves the pixels themselves, up to 64,000 of them for each of about 40 frames, which was a lot for a 386. So strips are two pixels wide, and the old screen is first turned on its side in memory: a strip is then one run of bytes, quick to copy.

## The idea

One strip, over time:

```
 tic:    wait    +1    +3    +7    +15        done
        ┌────┐ ┌────┐┌────┐┌────┐┌────┐     ┌────┐
        │old │ │NEW ││NEW ││NEW ││NEW │     │NEW │
        │    │ │old ││    ││    ││    │ ... │    │
        │    │ │    ││old ││    ││    │     │    │
        │    │ │    ││    ││old ││old │     │    │
        └────┘ └────┘└────┘└────┘└────┘     └────┘
```

What the shell does each frame:

```mermaid
flowchart TD
  F["time to draw"] --> W{"already melting?"}
  W -- yes --> D["draw both screens,<br/>mixed by the offsets"]
  W -- no --> S{"showing something new?<br/>gamestate is not wipegamestate"}
  S -- no --> N["draw as usual"]
  S -- yes --> C["keep a copy of the screen"] --> E["draw the new one"] --> B["begin a Wipe<br/>with the two"] --> D
```

While it runs, tics go to the melt and not to the game, so nothing can shoot you behind it.

## Plan

- [x] The offsets, and one strip's fall
- [x] When to melt
- [x] The shell: two screens, the game standing still; the e2e spec

## What we built

**`src/core/ui/wipe.ts`** (tests: `wipe.test.ts`): the melt. `meltOffsets` gives each strip its wait, as a random walk from its neighbour:

```ts
const r = (rng.mRandom() % 3) - 1; // -1, 0 or 1
y.push(Math.max(-MAXDELAY, Math.min(0, y[i - 1]! + r)));
```

`ticker` moves each strip on. It waits while it's below zero. Then it nearly doubles its fall each tic, until it's 16 rows down and carries on at 8 a tic: 1, 3, 7, 15, 31, 39, and so on.

`drawer` mixes the two screens. Above the strip's edge is the new screen, and below it the old one, slid down:

```ts
fb.pixels[at] = row < top ? this.to[at]! : this.from[at - top * width]!;
```

It works the whole picture out from the offsets each time. Nothing builds up from frame to frame, so drawing it twice gives the same picture.

**`src/core/game/Game.ts`** (tests: `Game.test.ts`): knows *when*. `wipes` compares what the game is showing with what the screen last showed. A new level sets that memory to nothing, which is why going from one level to another melts, although both are "a level".

**`src/platform/browser/main.ts`** (test: `e2e/wipe.spec.ts`): does it. `render` keeps a copy of the screen, draws the new one and starts a `Wipe`. While there is one, `runTic` gives its tics to the melt.

## Gotchas & vanilla quirks

- **The first picture doesn't melt**, since there's nothing to melt from. Our first try did: before the WAD arrives the shell draws an empty screen, and that had counted as showing a level. The e2e spec caught it.
- **It rolls the dice 320 times and uses half.** Strips are two pixels wide, so only 160 numbers are needed, but the original makes one for every column. We do too, to leave `M_Random` where the original would.
- **One tic more than you'd think.** It only knows it's finished when it finds nothing left to move.
- **Only `M_Random` is used**, so a melt can't change what the monsters do. A headless run without one plays the same.
- **The original stops everything** in a loop until the melt is over. A web page can't do that without freezing, so we let the main loop run and hand its tics to the melt instead.
- **The menu still works during a melt** and is drawn over it. In the original, keys wait until it's over.
- **`?paused=1` turns it off** unless `?wipe=1` is there too. The older specs count the game's tics by hand, and a melt would swallow about forty of them. `?wipe=0` turns it off in normal play.
- **The intermission has no picture yet**, so finishing a level melts it into itself. That's Lesson 52b.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/ui/wipe.ts#meltOffsets` | `wipe_initMelt` (f_wipe.c) |
| `src/core/ui/wipe.ts#Wipe.ticker`, `drawer` | `wipe_doMelt` (f_wipe.c) |
| `src/core/game/Game.ts#wipes`, `wiped` | `wipegamestate` (d_main.c) |
| `src/platform/browser/main.ts#render` | `D_Display` (d_main.c) |

## Try it

```
npm run dev                  # http://localhost:5173/, any key, New Game
npm test -- wipe Game        # the offsets, one strip's fall, when it melts
npm run test:e2e -- wipe     # Node and the browser melting side by side
```

14 tics in, the title is running down over MAP01:

![The title melting, with the level behind it](img/52a-melt-early.png)

Ten tics later:

![Most of the level showing](img/52a-melt-halfway.png)

Quitting melts the other way, and takes the question with it:

![The level and the quit message melting down over the title](img/52a-melt-quits.png)

## Quiz (optional)

1. What would it look like if every strip had its own random wait, unrelated to its neighbour's?
   <details><summary>Answer</summary>Noise: a jagged edge jumping by up to 15 tics' worth of fall from one strip to the next. Staying within one of the neighbour is what makes smooth hills and drips.</details>
2. Why does the game stand still during the melt?
   <details><summary>Answer</summary>You can't see the level properly yet. If it carried on, a monster could be hitting you for more than a second before you'd had a look at the room.</details>
3. Dying and starting again goes from a level to a level. How does the game know to melt?
   <details><summary>Answer</summary>Starting a level wipes its memory of what the screen last showed. Nothing is different from everything, so it melts.</details>
4. Why keep copies of the two screens, when the framebuffer already holds one of them?
   <details><summary>Answer</summary>The melt is drawn into the framebuffer, over the very picture it's made from. After one frame the original would be spoiled.</details>
5. Could an agent playing without a screen skip the melt? Would its game differ from yours?
   <details><summary>Answer</summary>Yes, and no. The melt takes no game tics and uses only the cosmetic dice, so the same TicCmds give the same game. Only the face's glances might differ.</details>

## Further reading

- Doom Wiki: *Screen melt*.
- linuxdoom-1.10: `f_wipe.c`, `d_main.c`.

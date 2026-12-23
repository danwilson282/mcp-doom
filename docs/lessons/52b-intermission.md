# Lesson 52b: The intermission

**Goal:** Finishing a level shows its stats before the next one.
**Branch:** lesson/52b-intermission · **Date:** 2026-12-23

## Observable outcome

Run `npm run dev`, start a game and finish a level. The view melts to a screen that counts up your kills, items and secrets, then your time next to the time to beat. Press once to skip the counting and again to go on.

`npm run test:e2e -- intermission` plays it in Node and in the browser, checks they match, and saves pictures.

## In plain English

This is the scoreboard at the end of a round. It says how much of the level you found, how long you took, and where you're going next. The numbers climb instead of simply appearing, which turns a table into a small moment of suspense. Without it, one level would run straight into another, with no pause for breath and no hint that you'd missed half the place.

## Key concepts

- **Tally**: the level's figures, copied down once when it ends: what you did, and what there was to do.
- **Counting stage**: a number from 1 to 10 saying which figure is climbing. Odd stages are one-second pauses.
- **Accelerate**: what the original calls a press of fire or use. The first finishes the counting; the next moves on.
- **Par time**: the designers' target time for a level.
- **Splat**: the mark over a finished level on an episode's map.

## The problem

Loading a level from a 1993 hard disk took a while, so there was going to be a gap anyway. This screen fills it with something worth looking at. It's also cheap: one full-screen picture and a few dozen small ones, all from the WAD, with no 3D at all.

## The idea

What's on screen, and what moves it on:

```mermaid
stateDiagram-v2
  [*] --> Counting: the level ends
  Counting --> Counted: every figure is in, or a press
  Counted --> Map: a press (ExMy)
  Counted --> Leaving: a press (MAPxx)
  Map --> Leaving: 4 seconds, or a press
  Leaving --> [*]: 10 tics, then the next level
  note right of Map: the episode's map,<br/>with "you are here" blinking
```

The ten stages of the counting:

```mermaid
flowchart LR
  P1["1<br/>pause"] --> K["2<br/>kills"] --> P3["3<br/>pause"] --> I["4<br/>items"] --> P5["5<br/>pause"] --> S["6<br/>secrets"] --> P7["7<br/>pause"] --> T["8<br/>time and par"] --> P9["9<br/>pause"] --> D["10<br/>wait for a press"]
```

## Plan

- [x] The par times
- [x] The counting, and what a press does
- [x] Drawing it: numbers, times, names, the episode's map
- [x] `Game`: the tally, in place of the placeholder
- [x] The shell, and the e2e spec

## What we built

**`src/core/game/parTimes.ts`** (test: `parTimes.test.ts`): the time to beat for each map. The numbers are the original's. Episode 4 has none.

**`src/core/ui/intermission.ts`** (test: `intermission.test.ts`): the screen itself. `start` takes a `Tally`, `ticker` moves it on and `drawer` draws it. Like the title and the menus, it never looks at the level: everything it needs is in the tally.

One line moves any figure, and stops it going past the end:

```ts
counts[figure] = Math.min(final[figure], counts[figure] + step);
```

Figures start at -1, which means "not shown yet". That's how a label can appear on its own before its number. A press copies all the final figures in at once and jumps to stage 10.

Numbers are drawn from the right, last digit first, because their right edge is the one that has to line up:

```ts
for (const digit of [...String(n).padStart(digits, '0')].reverse()) {
  at -= num[0]!.width;
```

On an episode's map, each finished level gets a splat, and "you are here" blinks on the next one. There are two pointers, one for each side, and it draws the first that fits on the screen.

**`src/core/game/Game.ts`** (test: `Game.test.ts`): `doCompleted` fills in the tally from the player (what you did) and the world (what there was). When the intermission says it's over, the next tic loads the next level. This replaces Lesson 48a's placeholder.

**`src/platform/browser/main.ts`** (test: `e2e/intermission.spec.ts`): loads the pictures, and draws this screen when that's the gamestate. The melt from Lesson 52a needed no changes.

## Gotchas & vanilla quirks

- **A level with nothing to find scores 0%, not 100%.** The original counts "none" as one, to avoid dividing by zero, so you've found 0 of 1.
- **You can go over 100% kills.** Monsters that come back to life, or that arrive later, can be killed without having been in the total.
- **Kills other monsters make count as yours** in single player.
- **MAPxx games show "entering" for only 10 tics**, under a third of a second, though the melt then holds it on screen a little longer. ExMy games get four seconds with the map.
- **Under a minute there's no zero**: 30 seconds is `:30`. From one second past 59:59 it gives up and says so with a picture (`WISUCKS`).
- **Digits are spaced by the width of the 0**, so a narrow 1 has a gap after it. That keeps the numbers from jiggling as they climb.
- **Freedoom's zero is a diamond.** That's its font.
- **Freedoom has no episode maps.** Its three are the same background picture, and its splats and pointers are a single pixel. Our tests draw them with made-up pictures instead.
- **Not built:** the episode maps' small animations, which are single pixels in Freedoom too, and the multiplayer tables. The counting is silent until Lesson 53.
- **A WAD without these pictures** still works: the finished level stays on screen, and the presses do the same as they would here.
- **Finishing a level from the automap** now puts you back in the 3D view, as the original does.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/ui/intermission.ts#Intermission.start` | `WI_Start`, `WI_initVariables`, `WI_initStats` (wi_stuff.c) |
| `src/core/ui/intermission.ts#Intermission.ticker` | `WI_Ticker`, `WI_updateStats`, `WI_updateShowNextLoc`, `WI_updateNoState` |
| `src/core/ui/intermission.ts#Intermission.drawer` | `WI_Drawer`, `WI_drawStats`, `WI_drawShowNextLoc` |
| `src/core/ui/intermission.ts#loadIntermission` | `WI_loadData` |
| `src/core/game/parTimes.ts` | `pars`, `cpars` (g_game.c) |
| `src/core/game/Game.ts#doCompleted` | `G_DoCompleted` (g_game.c), which fills `wminfo` |

## Try it

```
npm run dev                          # finish a level: Space on the exit switch
npm test -- intermission parTimes    # prints when each stage begins
npm run test:e2e -- intermission
```

The test's table for 75% kills, 33% items, no secrets, and 65 seconds against a par of 30:

```
tic stage kills items secrets time par
1 1 -1 -1 -1 -1 -1
35 2 -1 -1 -1 -1 -1
73 3 75 -1 -1 -1 -1
108 4 75 -1 -1 -1 -1
125 5 75 33 -1 -1 -1
160 6 75 33 -1 -1 -1
161 7 75 33 0 -1 -1
196 8 75 33 0 -1 -1
218 9 75 33 0 65 30
253 10 75 33 0 65 30
```

MAP01 after a six-second tour: three monsters, two items, and the secrets still climbing.

![The secrets figure part-way up](img/52b-counting.png)

All in, after a press:

![Every figure shown, with the time and par](img/52b-stats.png)

Another press, and on to MAP02:

![Entering the next level](img/52b-entering.png)

E1M1, in Freedoom's other WAD, which names its levels a different way:

![E1M1 finished](img/52b-e1m1-stats.png)

## Quiz (optional)

1. Why copy the figures into a tally when the level ends, instead of reading them from the player as the screen draws?
   <details><summary>Answer</summary>The screen then depends on a few plain numbers and nothing else. It can't be upset by the level changing or going away, and a test can show any result without playing a level.</details>
2. You're still holding use from the exit switch when this screen starts. Why doesn't that skip it?
   <details><summary>Answer</summary>Only a new press counts. The game remembers that use was already down, and it has to come up before it can go down again.</details>
3. What would be wrong with starting each figure at 0 instead of -1?
   <details><summary>Answer</summary>0 is a real score. All three would show 0% from the start, so you couldn't tell "not counted yet" from "you found nothing".</details>
4. Why are the numbers drawn from right to left?
   <details><summary>Answer</summary>Their right edge is fixed, next to the percent sign. Drawn from the left, you'd have to work out the width first, and the number would move when it went from 9 to 10.</details>
5. An agent finishes a level and sends no input at all. What happens?
   <details><summary>Answer</summary>The figures count up and the screen waits for ever. It has to press use or fire twice, letting go in between. A future MCP server could do that for it.</details>

## Further reading

- Doom Wiki: *Intermission screen*, *Par time*.
- linuxdoom-1.10: `wi_stuff.c`, and `G_DoCompleted` in `g_game.c`.

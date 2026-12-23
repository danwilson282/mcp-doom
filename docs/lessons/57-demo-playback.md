# Lesson 57: Demo playback: the determinism test

**Goal:** Play back the WAD's recorded demos in sync, proving the sim is faithful.
**Branch:** lesson/57-demo-playback · **Date:** 2026-12-23

## Observable outcome

- `npm run dev`, then wait 11 seconds at the title without touching anything: the game starts playing by itself.
- `npm run demo-trace -- freedoom2.wad DEMO1` prints where the player is and how far through the random numbers the game is, second by second.

## In plain English

A demo is a recorded game that stores only which keys were pressed. To watch it, the engine plays the whole game again with those keys, and every monster has to do exactly what it did the first time. It's like following someone's directions, "left, 20 steps, right": one step out and you end up in a wall. So demos are also the best test there is of an engine: they only work if everything is right.

## Key concepts

- **Demo**: a header saying which level and skill, then one 4-byte `TicCmd` a tic.
- **Deterministic**: the same input always gives the same result.
- **Sync, desync**: a replay that matches the recording, and one that has drifted away from it.
- **State hash**: one number worked out from everything in the sim. Two runs with the same number are, for all practical purposes, in the same state.
- **Attract mode**: a game playing itself while nobody does, from arcade machines that had to attract customers.

## The problem

Three minutes of video wouldn't have fitted on a stack of floppies. The key presses for three minutes take 28 KB. It's also how the original's makers tested their engine, and how players shared their best runs.

The price is that nothing may ever differ. One extra dice roll, or one number rounded differently, moves one monster by one step. That changes who it sees, which changes the next roll, and soon the recorded player is walking into walls.

## The idea

```mermaid
flowchart LR
  D["DEMO1<br/>key presses"] --> C["TicCmd"]
  K["keyboard"] -. "ignored" .-> C
  C --> G["Game#tick"]
  R["the random numbers,<br/>from the start"] --> G
  G --> S["the same game, every time"]
```

```mermaid
stateDiagram-v2
  [*] --> Title
  Title --> Demo1: 11 seconds
  Demo1 --> Credits: the recording ends
  Credits --> Demo2: 6 seconds
  Demo2 --> TitleAgain
  TitleAgain --> Demo3
  Demo3 --> Title
  Demo1 --> Menu: any key
  Menu --> Level: New Game
```

The file:

```
 version  skill  episode  map  deathmatch  respawn  fast  nomonsters  player  playing×4
   109      2       1      3       0          0       0        0         0     1 0 0 0
 then, for each tic:   forward  sideways  turn  buttons        and at the end: 0x80
```

## Plan

- [x] Read a demo
- [x] Play it: the recording takes over from the keyboard
- [x] Trace: a hash each tic, and the first that differs
- [x] The title screen plays them

## What we built

**`src/core/game/demo.ts`** (test: `demo.test.ts`) reads the recording. `parseDemo` turns the bytes into a header and a list of `TicCmd`s, the same objects the keyboard makes. `loadDemo` also checks that we can play it. Playing on without, say, a second player would only look like a bug somewhere else.

```ts
forwardmove: signed(at),
angleturn: signed(at + 2) << 8, // only the top half of the turn is stored
```

**`src/core/game/Game.ts`** (test: `Game.test.ts`) plays it. After 56 lessons of "a tic gets a cmd, and that's all it knows", playback is choosing where the cmd comes from:

```ts
this.cmd = { ...(playback ? playback.demo.cmds[playback.tic++]! : cmd) };
```

The rest is housekeeping: start a new game with the demo's skill (which rewinds the random numbers), put your own settings back afterwards, let any key bring up the menu.

**`src/core/ui/title.ts`** (test: `title.test.ts`) is the attract mode's running order: title, DEMO1, credits, DEMO2, and so on. It only names the demos. The game looks each one up, and skips any it can't play.

**`src/core/game/trace.ts`** (test: `trace.test.ts`) is for when it goes wrong. A desync shows long after it happens, so `stateHash` boils every thing, door, light, sector and the player down to one number each tic. The first tic whose number differs is the culprit. `stateLines` then writes that tic out in full, to see *which* thing it was.

**`tools/demo-trace.ts`** (test: `demo-trace.test.ts`) is those tools on the command line.

**`src/platform/browser/main.ts`** (test: `e2e/demo.spec.ts`) hands the game its demos, and leaves your mouse alone while you're only watching. The spec plays all of DEMO1 in the browser and in Node, and compares them.

## Gotchas & vanilla quirks

- **Is it really in sync?** The file doesn't say how the game went, and we had no other engine here to compare with, so this is evidence, not proof. All three single-player demos in the two Freedoom WADs play sensibly to the end, and in each the player dies 1.5 to 4 seconds before the recording stops, just when a person would stop it. In a run that had drifted, nothing would tie the two together.
- **No desyncs found** in those three. The other five recordings are co-op games with two or three players. We play one, so they're skipped, with the reason in the browser's console.
- **Homing rockets** steer on every 4th tic *since the program started*. A demo is recorded from tic 0, but the title plays it later, so in vanilla a rocket could steer on different tics and spoil the run. We count from the demo's start instead. Other source ports do the same.
- **VANILLA QUIRK: turns are rounded.** A cmd holds a 16-bit turn, the file only its top 8 bits. The recorder rounds the cmd it's playing with as well, so the recording is still exact. The person recording gets coarser mouse aim.
- **VANILLA QUIRK: the credits keep the level's music.** Only the title starts a tune.
- **The cosmetic random numbers aren't in the hash.** The screen melt and the status bar's face have their own stream (Lesson 7), so skipping the melt can't spoil a demo.
- **Due north isn't quite north.** The cosine table has no exact 0 at 90 degrees, so walking north drifts you sideways by a hair. "Fixing" it would break every demo ever recorded.
- **Our own guess, caught.** We first wrote down the wrong final random number for DEMO3. We settled it by feeding in the cmds by hand, not by copying what the new code said.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/game/demo.ts#parseDemo` | `G_DoPlayDemo`, `G_ReadDemoTiccmd` (g_game.c) |
| `src/core/game/Game.ts#playDemo` | `G_DeferedPlayDemo` (g_game.c) |
| `src/core/game/Game.ts#advanceTitle` | `D_DoAdvanceDemo` (d_main.c), `G_CheckDemoStatus` (g_game.c) |
| `src/core/game/trace.ts`, `tools/demo-trace.ts` | none: source ports have tools like it |

## Try it

`npm run dev`, then don't touch anything for 11 seconds:

![DEMO1 being played by the engine, halfway through a fight](img/57-demo-playing.png)

![The demo's last tic: the player has died](img/57-demo-last-tic.png)

Press any key for the menu. The demo carries on behind it.

```
$ npm run demo-trace -- freedoom2.wad DEMO1 --every 350
DEMO1: MAP03, skill 3, 2664 tics (76 s)
   tic         x         y  angle  health  kills  rng  hash
     0     224.0    1184.0    270     100      0   21  8c38a2f1
   350     315.6     900.8    269     108      1  172  3eb9ea84
   700    -301.0     344.0      6      80      7   35  0590c270
  1050     826.6     353.1    281      74     14  174  0db61995
  1400    -474.0     215.3    155      76     15   93  02e81912
  1750    -161.0    -234.6    124      58     22    2  4f2ba9c2
  2100    -624.5    -279.5     91       9     29   89  4a13b4fe
  2450     929.8     -85.1    270       9     30  118  f9984089
  2663    1468.3    -315.8    156       0     33   51  c8e9bd76
```

And what one extra dice roll at tic 400 does to it (`npm test -- src/core/game/trace`):

```
 tic   as recorded                        |  with one roll too many
 400  292,647    health 108  kills 1      |  292,647    health 108  kills 1
 401  286,654    health 108  kills 1      |  286,654    health 108  kills 1
 500  116,762    health  96  kills 5      |  109,780    health 104  kills 4
1000  798,597    health  74  kills 13     |  860,634    health  30  kills 10
2000  -80,-496   health  22  kills 28     |  250,912    health 104  kills 0
2663  1468,-316  health   0  kills 33     |  492,1025   health 108  kills 0
```

At tic 401 the player still looks the same, but the hash already differs. By tic 1000 it's another game. By tic 2000 this player has died and started the level again.

To hunt a desync of your own, save a trace, change something, and compare:

```
npm run -s demo-trace -- freedoom2.wad DEMO1 --every 1 > before.txt
npm run -s demo-trace -- freedoom2.wad DEMO1 --every 1 > after.txt     # after your change
diff before.txt after.txt | head                                       # the tic
npm run -s demo-trace -- freedoom2.wad DEMO1 --state 401 > ...         # then the thing
```

## Quiz (optional)

1. The file has no monsters, damage or positions in it. How can the replay show a monster hitting the player for exactly the same damage?
<details><summary>Answer</summary>The damage is worked out again. The random numbers start from the same place and every roll is asked for in the same order, so the monster's roll comes out the same.</details>

2. You add a harmless effect that calls `P_Random` once when a door opens. The game plays fine. What happens to the demos, and what should you have done?
<details><summary>Answer</summary>Every roll after the first door is shifted by one, so they fall apart. A cosmetic effect should use `M_Random`, which has its own place in the table.</details>

3. A demo goes wrong visibly at tic 2000. Why is that the wrong place to look, and how do the hashes help?
<details><summary>Answer</summary>The cause may be a tiny difference hundreds of tics earlier that only grew into something visible. Comparing the hash of every tic with a good run gives the first tic where anything at all differed.</details>

4. Why would a single floating point number in the sim have put all this at risk?
<details><summary>Answer</summary>The recording was made with 16.16 integers, which always cut off in the same place. A float keeps other digits, so positions would differ by a hair, then a hit would miss, and the runs would part.</details>

5. Why does the demo refuse a co-op recording instead of playing just the first player?
<details><summary>Answer</summary>The others' cmds are in the file too, so the bytes wouldn't even line up. And without the second player, the monsters they fought would go for the first. It would only be a guaranteed desync.</details>

## Further reading

- Doom Wiki: *Demo*, *Desync*.
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the chapter on demos.

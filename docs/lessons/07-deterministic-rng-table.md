# Lesson 07: The deterministic RNG table

**Goal:** Reproducible randomness with separate sim and cosmetic streams.
**Branch:** lesson/07-deterministic-rng-table · **Date:** 2026-12-18

## Observable outcome

`npm test -- src/core/math/random.table.test.ts` prints the first 16 `P_Random` values, takes a snapshot, prints the next 16, restores the snapshot and prints those same 16 again. The test asserts every value against the canonical `rndtable`.

## In plain English

Games need "random" things: how much damage a shot does, whether a monster flinches, which way a puff of smoke drifts. But we also want to replay a game exactly, so a recording of keypresses plays back the same way every time. The engine squares that circle with a printed list of 256 shuffled numbers, like a deck of cards that is always stacked in the same order. "Roll the dice" just means "turn over the next card". Two players who start at the top of the same deck see the same "random" cards, and if you write down how far into the deck you are, you can come back to that exact point later. There are two decks: one for anything that changes the game, and one for decoration (menus, the screen-melt effect), so that cosmetic randomness can never knock a replay out of step.

## Key concepts

- **`rndtable`**: 256 bytes (0..255) that id shuffled by hand once and baked into the program. Every "random" number the engine uses comes from it.
- **The index is the whole state:** an RNG's "seed" is just a position 0..255 in the table. Save the index and you've saved the generator.
- **`P_Random` (play):** the sim's stream. Damage, AI decisions, spawn jitter. It must advance identically on every machine, or demos desync.
- **`M_Random` (misc):** the cosmetic stream. Menus, the screen wipe, anything that doesn't change the game. Kept separate so it can be called any number of times without touching `P_Random`.
- **`M_ClearRandom`:** reset both indices to 0. Called when a new game or a demo starts, so every run begins from the same point.
- **Pre-increment:** the index advances *before* the read, so the first value after a reset is `rndtable[1] = 8`, not `rndtable[0]`.

## The problem

A demo file (Lesson 57) stores only the player's inputs, one small `ticcmd` per tic. When it plays back, the engine re-simulates the whole game from those inputs. That only works if every "random" event comes out the same as when it was recorded, on any PC. A real pseudo-random generator could do that too, but in 1993 a 256-byte table plus an `& 0xff` was the cheapest possible option: one increment, one mask and one memory read, with no multiply (slow on a 386) and no 32-bit state to save. It was "random enough" for game feel.

The catch is that randomness consumed anywhere has to be the *same* randomness on every run. If the menu or the screen melt drew from the sim's stream, opening a menu during recording but not during playback would shift every later roll and the demo would desync. Hence two indices into the one table.

## The idea

One table, two cursors:

```
 index:     0    1    2    3    4    5   ...  253  254  255
 rndtable: [  0 |  8 |109 |220 |222 |241 | ... |163 |236 |249 ]
                  ▲                   ▲
                  │                   └── rndindex  (M_Random: menus, wipe)
                  └────────────────────── prndindex (P_Random: the sim)
 Each call: index = (index + 1) & 0xff, then return rndtable[index].
```

The call order, and why a snapshot is just two numbers:

```mermaid
sequenceDiagram
  participant G as Game start
  participant R as Random
  participant S as Sim (P_Random)
  participant U as UI (M_Random)
  G->>R: clear() → prnd = 0, rnd = 0
  S->>R: pRandom()
  R-->>S: rndtable[1] = 8 (prnd = 1)
  U->>R: mRandom()
  R-->>U: rndtable[1] = 8 (rnd = 1, prnd unchanged)
  S->>R: pRandom()
  R-->>S: rndtable[2] = 109 (prnd = 2)
  G->>R: snap = state → { prnd: 2, rnd: 1 }
  S->>R: pRandom() ×16 …
  G->>R: state = snap
  S->>R: pRandom()
  R-->>S: rndtable[3] = 220 again
```

```mermaid
classDiagram
  class Random {
    -prndindex: number
    -rndindex: number
    +pRandom() number
    +mRandom() number
    +clear() void
    +state: RandomState
  }
  class RandomState {
    +prndindex: number
    +rndindex: number
  }
  Random ..> RandomState : get / set
  Random ..> rndtable : reads
```

## Plan

- [x] 1. `rndtable`: the canonical 256 bytes, ported with attribution, as a `Uint8Array`; tests for its size, range and known entries
- [x] 2. `Random#pRandom()`: pre-increment, wrap at 256; first values match the canonical sequence
- [x] 3. `Random#mRandom()` and `clear()`: an independent cosmetic stream, and a reset of both
- [x] 4. `state` getter/setter: snapshot and restore reproduce the same sequence
- [x] 5. Architecture test: core has a single RNG source (ban `crypto.getRandomValues` too)
- [x] 6. Observable outcome: the printed 16 values, snapshot, restore and replay

## What we built

**`src/core/math/random.ts`** (tested by `random.test.ts`): the engine's only dice. It holds the deck (`rndtable`) and the two cursors that walk it (`Random`).

- `rndtable` is id's 256 bytes, ported verbatim from linuxdoom-1.10 `m_random.c` with an attribution header. The body was extracted from the C file by script, not retyped. A `Uint8Array` is the exact JS match for C's `unsigned char[256]`.

  ```ts
  export const rndtable: Uint8Array = Uint8Array.of(
      0,   8, 109, 220, 222, 241, 149, 107,  75, 248, 254, 140,  16,  66,  74,  21,
    // … 15 more rows of 16
  );
  ```

  The tests pin its size, its first and last entries, and one property that surprises people: it is **not** a permutation of 0..255. Some values repeat (0 appears twice, 140 four times) and others never appear.
- `Random#pRandom()` is `P_Random`. It advances the cursor first, then reads:

  ```ts
  this.prndindex = (this.prndindex + 1) & 0xff;
  return rndtable[this.prndindex]!;
  ```

  `& 0xff` is "modulo 256" without a divide. Because of the pre-increment, a fresh stream starts at `8` and the table's `0` comes up only as the 256th roll.
- `Random#mRandom()` is `M_Random`: the same table read through a second cursor, `rndindex`. The key test makes 1000 cosmetic rolls and checks that the sim stream still matches a fresh generator.
- `Random#clear()` is `M_ClearRandom`: both cursors back to 0.
- `state` (getter/setter) and `RandomState`: the generator's entire state is `{ prndindex, rndindex }`. The getter returns a fresh object, so a snapshot can't change after it's taken. The setter throws a `RangeError` for anything that isn't an integer 0..255, because snapshots will arrive from save files and agents, and a bad index would read `undefined` and quietly turn into `NaN`.
- **Not globals:** the original has two global `int`s. We keep them on an instance that belongs to a game session, so two headless games (the MCP phase) can't steal each other's rolls.

**`src/core/math/random.table.test.ts`**: the observable outcome. It clears the RNG, prints 16 sim rolls, makes 100 cosmetic rolls, takes a snapshot, prints 16 more, restores, and prints the same 16 again. It asserts the whole printout.

**`src/core/math/index.ts`**: exports `Random`, `RandomState` and `rndtable`.

**`src/core/architecture.test.ts`**: `Math.random` was already banned in core (since Lesson 00). This lesson also bans the global `crypto` (`crypto.getRandomValues`, `crypto.randomUUID`), which Node 24 provides without an import, so the import scan couldn't see it. The scanner gained matching snippet tests, and we planted a `crypto.getRandomValues` in `random.ts` to watch the scan fail before removing it. Core now has exactly one source of randomness.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` pre-increment.** The index moves before the read. If we read first, every roll would come one call early, and no demo recorded on the original engine would ever sync.
- **Reset is per game, not per map.** `M_ClearRandom` is called only from `G_InitNew` (a new game, a demo starting, or a save loading), not from `G_DoLoadLevel`. The cursor carries over from one map to the next within a run, so MAP02's rolls depend on everything that happened in MAP01. (CURRICULUM's "index reset on level start" means "game start".)
- **Vanilla savegames don't store `prndindex`.** `G_DoLoadGame` rebuilds the level through `G_InitNew`, which calls `M_ClearRandom`, so a loaded game always restarts the dice at index 0, whatever they were when you saved. A game resumed from a save therefore doesn't continue the same "random" future it would have had. Our `state` makes it possible to do better without changing how the sim behaves.
- **The table is biased.** It isn't a permutation, and code like `P_Random() % 3` maps 256 values unevenly onto 3 outcomes. That's part of the game's feel (and of demo sync), so later lessons copy each call site's maths exactly instead of "fixing" it.
- **Call *count* matters as much as call order.** One extra or missing `pRandom()` anywhere in the sim (say, rolling damage for a missile that didn't hit) shifts every later roll. Later lessons must call it exactly where and as often as the original does.
- **C evaluation order (preview).** Later code does `P_Random() - P_Random()` for a symmetric spread. C doesn't define which operand is evaluated first. The DOS compiler went left to right, and JS also evaluates left to right, so a straight port matches. Keep that in mind if you ever split such an expression.
- **The cosmetic stream is not free to use in the sim.** If a sim decision ever read `mRandom()`, opening the menu would change the game. The split only works if everyone respects it.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/math/random.ts#rndtable` | `rndtable` (m_random.c) |
| `src/core/math/random.ts#Random.pRandom` | `P_Random` (m_random.c) |
| `src/core/math/random.ts#Random.mRandom` | `M_Random` (m_random.c) |
| `src/core/math/random.ts#Random.clear` | `M_ClearRandom` (m_random.c), called only from `G_InitNew` (g_game.c), which new games, demo playback/recording and save loading all go through |
| `src/core/math/random.ts#Random.state` | `prndindex` / `rndindex` globals (m_random.c); no vanilla equivalent for saving them |
| `src/core/architecture.test.ts` (crypto ban) | none: a project rule |

## Try it

```sh
npm test -- src/core/math/random.table.test.ts   # the observable outcome
npm test -- src/core/math/random.test.ts         # table, streams, clear, snapshots
npm test -- src/core/architecture.test.ts        # the single-RNG ban
```

Output of the outcome test:

```
Lesson 07: the deterministic RNG table
P_Random 1-16        8 109 220 222 241 149 107  75 248 254 140  16  66  74  21 211
snapshot           prndindex 16, rndindex 100
P_Random 17-32      47  80 242 154  27 205 128 161  89  77  36  95 110  85  48 212
after              prndindex 32, rndindex 100
restored           prndindex 16, rndindex 100
P_Random 17-32      47  80 242 154  27 205 128 161  89  77  36  95 110  85  48 212
```

The 100 cosmetic rolls moved `rndindex` to 100 but left `prndindex` alone, and the restored stream replays 17–32 exactly.

## Quiz (optional)

1. A demo file holds only the player's inputs, not monster positions or damage dealt. Why does a 256-entry table make that enough to reproduce a whole game?
   <details><summary>Answer</summary>Every "random" outcome is a pure function of the cursor position, and the cursor starts at 0 (<code>M_ClearRandom</code>) and advances once per call. If the sim makes the same calls in the same order given the same inputs, it gets the same rolls, so the whole game state follows from the inputs alone. Nothing about the machine (clock, OS entropy) is involved.</details>

2. Suppose the screen-melt effect used `P_Random` instead of `M_Random`. You record a demo, and during playback the viewer's machine is set to skip the wipe. What happens, and why?
   <details><summary>Answer</summary>The demo desyncs. During recording the wipe consumed some <code>P_Random</code> rolls; during playback it didn't, so every later sim roll is shifted by that many places. Damage, AI and spawns diverge, and the player's recorded inputs stop making sense (walking into walls, shooting at nothing). A separate cosmetic cursor makes "how much decoration happened" irrelevant to the sim.</details>

3. Why is the first value after `clear()` `8` and not `0`? What would break if we "fixed" that?
   <details><summary>Answer</summary><code>P_Random</code> increments the index before reading, so it reads <code>rndtable[1]</code> first. Reading first and incrementing afterwards would return every value one call early. That's harmless for game feel, but it would desync every demo recorded on the original engine, which is the compatibility test this project is built around (Lesson 57).</details>

4. Your snapshot is just two numbers. If you snapshot `Random` mid-level and restore it later, is that enough to replay the next minute of gameplay exactly? What else would you need?
   <details><summary>Answer</summary>No. The RNG cursor is only one part of the state. You also need everything the sim reads: mobj positions, health, thinkers, sector heights, the tic count and so on, plus the same future inputs. The RNG snapshot is necessary (without it the rolls diverge) but not sufficient. That's why the MCP-phase observation and the save system capture the full sim state, with the RNG as one field of it.</details>

5. Why ban the global `crypto` in core when `Math.random` is already banned and `import 'crypto'` is already rejected?
   <details><summary>Answer</summary>Node 24 (and browsers) expose <code>crypto.getRandomValues</code> as a global, with no import. The import scan can't see it, and core's tsconfig only stops DOM types, not every runtime global. Any second source of randomness reintroduces non-determinism, so the scan bans the name outright, keeping "one RNG source" a checked rule rather than a convention.</details>

## Further reading

- Doom Wiki: "Pseudorandom number generator" (the table, its bias and how call sites use it)
- Doom Wiki: "Demo" (why sync depends on the RNG) and "Desync"
- linuxdoom-1.10 `m_random.c` (the whole file is 60 lines); `g_game.c` for where `M_ClearRandom` is called
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the section on demos and determinism

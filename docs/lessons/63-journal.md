# Lesson 63: The journal: remembering a run

**Goal:** Record everything that happens in a run, and answer questions about it briefly.
**Branch:** lesson/63-journal · **Date:** 2026-12-24

## Observable outcome

A test prints the "catch me up" summary of a real run on Freedoom's MAP10, with one death in it: `npm test -- src/agent/history --reporters=default`.

## In plain English

Think of a ship's log. The captain writes one line whenever something happens, in order, and never rubs anything out. A new captain can then ask "what have we learned so far?" and get a short answer, without reading every page. Today we keep that log for the agent. Without it, an agent that dies, or that clears its memory to save money, starts again knowing nothing.

## Key concepts

- **Append-only log**: a list you only ever add to. Nothing is changed or removed, so it can't contradict itself, and a crash can spoil at most the last line.
- **Event sourcing**: keep what happened, and work out summaries from it when asked. The same idea as a bank statement: the balance is worked out from the payments.
- **Read model**: one such summary, shaped for one question. Ours are "catch me up" and "tell me about attempt 2".
- **Context**: everything a language model has in mind right now. It's limited, and every word in it is paid for on each turn.
- **Paging**: handing out a long answer a piece at a time.

## The problem

The original remembers nothing between lives: you die, the level starts again, and the learning is in the player's head. A language model has no such head. What it knows is what's in its context, which fills up, costs money and may be cleared at any moment. So the memory has to live outside it, and the way back in has to be short.

There's a trap here too. The game does exactly the same thing given the same input. If the journal handed back the inputs of a good attempt, the agent could copy them and never play. So it remembers what happened, and not which keys were pressed.

## The idea

```mermaid
flowchart LR
  P["a turn is played"] --> W["watch each tic:<br/>hurt? message? kill?"] --> L[("the log<br/>only ever added to")]
  S["what the agent says<br/>and learns"] --> L
  L --> C["catch me up"]
  L --> A["attempt 2,<br/>page 1 of 3"]
  L --> D[("runs/ on disk")]
```

One death, from the log's side:

```mermaid
sequenceDiagram
  participant A as Agent
  participant J as Journal
  participant R as Run
  A->>J: play a slip, and say "ooh, slime!"
  J->>J: said "ooh, slime!"
  loop each tic
    J->>R: tick
    R-->>J: health, message, kills
    J->>J: hurt 20, standing in green liquid
  end
  J->>J: where it got to
  J-->>A: why the turn ended
  Note over J: died: the end of attempt 1
  A->>J: catch me up
  J-->>A: a short summary
```

## Plan

- [x] The log: what happens on each tic, by looks, with where it happened
- [x] What the agent says and learns
- [x] Catch me up, within a limit
- [x] One attempt in detail, in pages
- [x] Somewhere to keep it: in memory, and on disk

## What we built

**`src/agent/journal.ts`** (test: `journal.test.ts`) keeps the log. You play through it: `journal.play(slip, { say, learned })` runs a turn and watches every tic, comparing the game before and after:

```ts
if (after.killcount > before.killcount) this.add({ kind: 'kill', total: after.killcount });
if (after.health < before.health) {
  this.hurtBy = this.culprit();
  this.add({ kind: 'hurt', ..., by: this.hurtBy, ...this.where() });
}
```

`culprit` is fair in the same way as the view. A monster you could see is described by its looks. One you couldn't is "something out of sight". A floor that burns is "standing in green liquid", because that's all a player could tell. Places are measured from where the attempt started, "500 east 310 north", as someone keeping count of their steps might know them.

**`src/agent/history.ts`** (test: `history.test.ts`) answers questions from the log:

- `catchUp` is what to read with an empty context: where you are, what you've learned, then each attempt, the latest first. At most 2,500 characters, about 600 tokens. What doesn't fit is the oldest, and it says how much that was.
- `attemptPage` is one attempt, event by event, a page at a time.

Neither is ever stored. They're worked out from the log each time, so they can't be out of date.

**`src/agent/runStore.ts`** (test: `runStore.test.ts`) says what a place to keep runs has to do, with a version in memory. `JournalSaver` copies a journal to a store as it grows, only the new events each time, and tries again if a save fails.

**`src/platform/node/runStore.ts`** (test: `runStore.test.ts`) keeps runs on disk, a folder each under `runs/`:

```
runs/2026-12-24-120509-MAP10/
  run.json        the map, the skill and the loadout
  journal.jsonl   one event a line, only ever added to
```

Both stores have to pass the same tests, in `test/helpers/runStoreContract.ts`. A browser version (Lesson 71) will have to as well.

**`src/agent/turn.ts`** gained one thing: `playTurn` can call you back after each tic.

**Nothing in `src/core` changed.**

## Gotchas & vanilla quirks

- **The inputs aren't in it.** The game does the same thing every time for the same input, so with them an agent could replay its best attempt instead of playing. Lesson 67 records them for the replay, kept apart from this.
- **The same message twice.** Pick up two clips quickly and the words on screen don't change. The original also flashes the screen gold for each (`bonuscount`), and that's how we count two.
- **Why the log is one event a line.** A crash while writing can only spoil the last line. Reading skips it, and the next write starts a fresh line. One big JSON file would be lost whole.
- **A culprit is only a best guess, as in the original.** `player->attacker` is whoever fired. Shoot a barrel next to you and it's yourself: "their own shot".
- **Damage your armour takes isn't noted**, only lost health.
- **It remembers what the agent says it learned**, right or wrong. Nobody checks.
- **Watch out for `instanceof Error` in tests.** Jest runs our code in a separate JavaScript world from Node's own, so a file error isn't an `Error` there. We look for its `code` instead.

## Original engine cross-reference

| Ours | Original |
|---|---|
| who hurt you | `player->attacker`, set by `P_DamageMobj` (p_inter.c) |
| messages | `HU_Ticker` (hu_stuff.c) |
| the rest | none: the original remembers nothing between lives |

## Try it

`npm test -- src/agent/history --reporters=default` plays MAP10 badly until it dies, starts again, and prints what a fresh agent would be told:

```
attempt 2, playing, 17 tics in; now at the start, facing north-east

LEARNED
- running about without shooting gets you killed

ATTEMPT 2 (now)
said: "right. this time, guns first"

ATTEMPT 1: died after 498 tics, 530 east 250 north, killed by something out of sight
went: 170 east 200 north; 180 east 470 north; 110 east 260 north; 60 east 120 south; 240 east 60 north; 430 east 230 north
hurt: 90 by something out of sight; 10 by man in black with a shotgun
killed: 2
said: "ooh, spooky. let’s have a look round!"
```

## Quiz (optional)

1. Why keep a list of events and work the summary out each time, instead of just keeping the summary up to date?
<details><summary>Answer</summary>The events are the facts, and they never change. From them we can answer questions we haven't thought of yet, or fix a bad summary and get the right one for old runs too. An updated summary has thrown the facts away.</details>

2. The agent asks how its last attempt went. Why not include the exact slips it sent?
<details><summary>Answer</summary>The game is deterministic: the same slips give the same result, up to the moment it died. It could paste them back in and only change the end. That's copying, not playing, and the score would mean nothing.</details>

3. The journal says "killed by something out of sight", though the engine knows exactly what it was. Why not say?
<details><summary>Answer</summary>A player shot in the back doesn't know either. Telling the agent would give it a fact it never saw, and make its later attempts easier than a person's.</details>

4. When the catch-up is too long, why drop the oldest attempts and lessons and not cut the end off the text?
<details><summary>Answer</summary>The newest are the most useful: later attempts build on earlier ones. And it has to say that something was dropped, so the agent knows it can ask for that attempt.</details>

5. Why does the store's interface use promises, when writing a file or adding to a list could be done at once?
<details><summary>Answer</summary>The browser's storage only works that way. If the interface were synchronous, the browser version couldn't be written without changing every caller.</details>

## Further reading

- `docs/mcp-requirements.md`: P6 (what an agent may know of earlier attempts), T2 (clearing its context) and C2 (comments as a record).
- Martin Fowler, *Event Sourcing*.
- `p_inter.c` in linuxdoom-1.10: `P_DamageMobj`.

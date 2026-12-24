# Lesson 70: The token budget

**Goal:** Measure what a whole run costs in tokens, then make it cheaper without making the agent play worse.
**Branch:** lesson/70-the-token-budget · **Date:** 2026-12-24

## Observable outcome
The cost of the same recorded run before and after, as a table: `npx tsx tools/agent-cost.ts runs/<folder>`.

## In plain English
An AI model has no memory between calls. Each time the agent takes a turn, its program sends it the whole conversation again, like posting a pen friend every letter you've ever exchanged each time you add a line. Each new letter is short, but the pile isn't. So we measure the pile, make our letters shorter, and remind the agent to throw the pile away now and then and carry on from the journal.

## Key concepts
- **Token**: the unit a model reads, and is charged, in. For recent Claude models, about 3.5 characters of English.
- **Context**: everything sent to the model for one call: instructions, tool list, and the conversation so far.
- **Prompt caching**: the start of the context that hasn't changed since last time is charged at a fraction of the price. It makes the pile cheaper, but not free.
- **Clearing**: starting the conversation again from nothing. Only the agent's program or its user can do it, so a server can only suggest it.

## The problem
Our MAP24 run took 139 turns, and its replies came to 21,000 tokens. But 2.3 million were sent to the model, because every call carries all the ones before it. Double the length of a run, and the pile it sends is four times as big.

In 1993 the scarce thing was memory: the original ran in 4 MB, with a WAD of about 11. It kept graphics only while there was room, and read them from the disk again when needed. We can do the same with a conversation, because the journal is our disk.

## The idea

```mermaid
sequenceDiagram
  participant A as Agent's program
  participant M as Model
  A->>M: briefing + tools + turn 1
  A->>M: briefing + tools + turns 1, 2
  A->>M: briefing + tools + turns 1, 2, 3
  Note over A,M: each call sends all of it again
  A->>A: clear
  A->>M: briefing + tools + history + look
  Note over A,M: small again
```

## Plan
- [x] An estimator: what a run costs, by tool
- [x] Measure the recorded runs
- [x] Trim what the figures point at
- [x] A reminder to clear context
- [x] A limit on every reply, and carrying on from one `history` call

## What we built

### `tools/agent-cost.ts` (`tools/agent-cost.test.ts`)

The meter. It plays a run's recordings again, works out each reply afresh, and adds up the bill. So after a change to the replies, the same run shows what the change is worth.

```ts
const all = base + pile;
sent += all;
paid += known * PRICES.again + (all - known) * PRICES.kept + asked * PRICES.written;
known = all;
pile += asked + replied;
```

`pile` is the conversation, and it goes along with every call. With caching, what was sent before costs a tenth of the usual price, what's new costs 1.25 times it, and what the model writes costs 5 times it. "Paid" adds those up, in tokens at the ordinary price.

### `src/agent/view/view.ts`, `roomText.ts` (`view.test.ts`, `roomText.test.ts`)

Shorter letters. We changed one thing at a time and measured each:

| Change | MAP24, each turn's reply |
|---|---|
| Before | 150 tokens |
| Other weapons and "no keys" only in `look`, not after each turn | 126 |
| "small steps up and down" → "steps"; "ledge ..., too high" → "ledge ..." | 113 |
| "left 44 to left 29" → "left 44-29" | 107 |

An agent can still find all of it: a new weapon shows as a message, `look` lists them all, and the briefing already says a ledge is too high to climb.

### `src/agent/tools.ts` (`tools.test.ts`)

The nudge. After 25 turns (`CLEAR_TURNS`), a reply ends with a suggestion to clear. It waits until no creature is in view, as that's no time to forget things, and calling `history` starts the count again.

Every reply now has a tested limit too. Two had none: `status` listed every attempt, and a mistake quoted back whatever the agent had sent.

### `src/agent/view/room.ts` (`room.test.ts`)

A bug the meter found. A ray aimed exactly at the corner where two walls meet could miss both, then hit another wall from behind, on the side with no texture. The view crashed, and an agent on MAP24 once got an error for its turn. Now the ray is turned by a tenth of a degree and tried again.

## Gotchas & vanilla quirks
- **It's an estimate.** Slips aren't recorded, so each counts as 50 tokens. Pictures, mistakes, the reminder, the model's thinking and the agent program's own instructions aren't counted at all. Use it to compare one way with another, not as a bill.
- **The replay plays the same moves.** It shows what the same run would have cost. It can't show whether an agent plays differently with shorter replies or a cleared context.
- **A server can't clear anything.** In Claude Code, the user types `/clear`. The game server keeps running, so the game is still there. Programs built on Claude's API can have old tool results cleared for them.
- **Every 10 turns is barely cheaper than 25.** Each clear has its own price: a `history`, a `look` and two more calls.
- **VANILLA QUIRK:** `P_PathTraverse` can slip between two walls at their shared corner. We keep that in the core, and deal with it in the view.

## Original engine cross-reference
| Ours | Original |
|---|---|
| Clearing, then `history` | `Z_Malloc` with `PU_CACHE` (z_zone.c): throw away what you can fetch again |

## Try it

```bash
npx tsx tools/agent-cost.ts runs/<folder>
```

The same two recorded runs, before and after:

| Run | Before | Shorter replies | And cleared every 25 turns | Saved |
|---|---|---|---|---|
| MAP24, 139 turns: tokens sent | 2,344,451 | 1,909,428 | 610,372 | 74% |
| MAP24: paid | 308,792 | 258,384 | 133,624 | 57% |
| E1M1, 62 turns: tokens sent | 481,959 | 444,934 | 265,453 | 45% |
| E1M1: paid | 82,423 | 77,287 | 60,872 | 26% |

The longer run saves more, because its pile had longer to grow. How often to clear, on MAP24:

```
context cleared          sent        paid       saves
never               1,909,428     258,384
every 10 turns        486,271     129,071        -50%
every 25 turns        610,372     133,624        -48%
every 50 turns        844,265     153,939        -40%
every 100 turns     1,290,683     197,551        -24%
```

## Quiz (optional)
1. The replies in a run total 21,000 tokens. Why were 2.3 million sent?
   <details><summary>Answer</summary>The model remembers nothing between calls, so each call sends the whole conversation again. The first reply was sent about 140 times.</details>
2. Caching makes repeated tokens ten times cheaper. Why still clear?
   <details><summary>Answer</summary>A tenth of something that grows with every turn still grows. Over a long run, the repeats cost more than everything new.</details>
3. If clearing saves so much, why not clear after every turn?
   <details><summary>Answer</summary>Each clear costs a history, a look and two calls, and the agent loses anything it didn't write down. Clearing every turn would mean paying all that for each move.</details>
4. Why does the reminder wait until no creature is in view?
   <details><summary>Answer</summary>In a fight, what matters is what just happened: who's where, and what you were about to do. The journal keeps places and lessons, not plans, so that's the worst moment to forget.</details>
5. Why measure the trims one at a time?
   <details><summary>Answer</summary>Each one risks making the view harder to read. If you know what each saves, you can drop one that isn't worth it.</details>

## Further reading
- [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) and [context editing](https://platform.claude.com/docs/en/build-with-claude/context-editing), Claude's documentation

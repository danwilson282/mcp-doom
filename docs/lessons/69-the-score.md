# Lesson 69: The score

**Goal:** Give a finished run its end-of-level figures and a benchmark score.
**Branch:** lesson/69-the-score · **Date:** 2026-12-24

## Observable outcome

📸 The results screen when an agent finishes a level (`npx playwright test score`), and a table of scores for made-up runs (`npm test -- agent/score`).

## In plain English

It's like marking an exam. When the level ends, we write down what the player did: how many creatures they killed, how long they took, and how healthy they were at the end. Then we turn that into a mark out of 100, and multiply it by how hard the level was, as they do for a dive. Without one, you couldn't tell whether today's agent plays better than yesterday's. The marking has to be thought through, too: whatever earns easy marks is what an agent will end up doing.

## Key concepts

- **Figures**: what a player is told at the end of a level: kills, items, secrets, time and par.
- **Par**: the designers' own time for a level, as in golf.
- **Weight**: how much of the 100 each part is worth. Ours are 45 for kills, 30 for time and 25 for health.
- **Mark and score**: the mark says how well the agent played, out of 100. The score is the mark times how hard it was, so it can pass 100.
- **Benchmark**: the same test for everyone, so that the results can be compared.
- **Reward hacking**: getting a high score in a way nobody meant. If a measure can be gamed, sooner or later it will be.

## The problem

The arcade games of the 1980s had points and lives, because they had to keep coins coming. The original dropped both: it only showed percentages and a par time, and left you to decide what counted as playing well. A person can do that. To compare agents, we need to say it in a number.

## The idea

```mermaid
flowchart LR
  exit["the exit"] --> figures["figures<br/>kills, items, secrets,<br/>time, par, health"]
  figures --> kills["kills: 45"]
  figures --> time["time: 30"]
  figures --> health["health: 25"]
  kills --> sum(("add"))
  time --> sum
  health --> sum
  sum --> deaths["× 0.85 for each death"]
  deaths --> mark["mark out of 100<br/>how well it played"]
  mark --> hard["× difficulty, × level<br/>how hard it was"]
  hard --> score["score"]
  score --> agent["the agent's last reply"]
  score --> screen["the results screen"]
  score --> file["results.json"]
```

Time's points: all of them at par or faster, then a straight line down to none at six times par.

```
30 ┤━━━━━━╲
   │        ╲
   │           ╲
 0 ┤              ━━━━━━━
   └──────┬───────┬──────
         par    6 × par
```

## Plan

- [x] The figures, the same as the level's own
- [x] The score, and a table of made-up runs
- [x] The run's results: figures, score, attempts, tics and calls
- [x] To the agent, and kept in the run's folder
- [x] The results screen

## What we built

### `src/agent/score.ts` (`score.test.ts`)

The examiner. `figuresOf` reads the level's figures, `scoreOf` marks them, and `resultsOf` puts the two together with what the run took.

```ts
kills:  WEIGHTS.kills  * (maxkills > 0 ? clamp(kills / maxkills) : 1),
time:   WEIGHTS.time   * clamp((SLOWEST - pars) / (SLOWEST - 1)),
health: WEIGHTS.health * clamp(health / FULL_HEALTH),
```

Each part becomes a share from 0 to 1, times its weight. The sum is then multiplied by 0.85 for each death. That's the mark.

The score multiplies the mark by two more factors:

| Difficulty | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| × | 0.5 | 0.75 | 1 | 1.5 | 2 |

| Level | MAP01 | MAP10 | MAP20 | MAP30 |
|---|---|---|---|---|
| × | 1 | 1.31 | 1.66 | 2 |

A perfect run is worth 100 on MAP01 at difficulty 3, and 400 on MAP30 at difficulty 5. How far a map is into the game comes from `mapDepth` (loadout.ts), which already decided what the agent starts with.
 `resultRows` puts the results into words, once, for both the agent and the page.

The tests print a table of made-up runs, to see what the marking really rewards:

```
                                 kills  time health  mark
kills all, at par, unhurt           45    30    25   100
kills all, 3 x par, health 50       45    18    13    76
the same, after 1 death             45    18    13    64
the same, after 5 deaths            45    18    13    33
kills 80%, 3 x par, health 30       36    18     8    62
runs past them all, at par           0    30    25    55
kills half, 3 x par, health 50      23    18    13    53
hides, then walks out                0     0    25    25
```

Running past everything earns 55. That beats a poor fighter, but not a good one.

### `src/agent/config/scoring.ts`

The marking scheme: the weights, how slow is too slow, and what a death costs. The briefing reads the same numbers, so what the agent is told is always how it's marked.

### `src/agent/host.ts`, `src/agent/tools.ts` (and their tests)

The host works out the results in the same step as the turn that finishes the level, and then they're fixed. The agent gets them as its last reply. It now counts tool calls too, for the results. Someone watching gets the results with the message for that turn.

### `src/agent/runStore.ts`, `src/platform/node/runStore.ts` (and their tests)

`results.json`, in the run's folder. A run that was never finished doesn't have one.

### `src/platform/browser/control/live.ts`, `main.ts`, `index.html` (`live.test.ts`, `e2e/score.spec.ts`)

The results screen, on the end-of-level card. The page shows the score only once it has *played* the last turn, so it doesn't give away the ending.

## Gotchas & vanilla quirks

- **Read the figures before the game moves on.** The next tic takes the player to the intermission, but the last level of an episode has none: it goes straight to the story. Reading them as the exit is used works for both.
- **VANILLA QUIRK: kills can pass 100%.** An arch-vile's victims count again when they're killed again, but the level's total doesn't grow. The share stops at 1.
- **VANILLA QUIRK: every kill is yours.** In single player, a monster killed by another monster counts too. So an agent can earn points by starting fights.
- **Nobody to kill is nobody missed.** The original shows 0% for a map with no monsters. For a mark, that would be a punishment for the map, so it earns all 45.
- **You can finish a level dead.** A body can slide over the exit on the tic it dies. That's a finish, with 0 for health.
- **An abandoned attempt costs what a death does** (added after Lesson 70). The agent has learned just as much from it. If it were free, abandoning a losing attempt would beat dying. So the results count "restarts", not deaths.
- **Why deaths multiply.** If each took off a fixed number of points, a good run with many deaths could go below nothing, and a poor run would lose a larger share than a good one. Multiplying takes the same share from both, and never reaches zero.
- **How hard is a guess.** The factors go by a map's number, not by what's in it, and later maps come with better weapons. So compare marks on the same map and difficulty for a fair test, and use the score to rank runs across different ones.
- **Compare like with like.** Marks only mean something under the same marking scheme. Change a weight, and the old scores no longer count.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `figuresOf` | `G_DoCompleted`, filling in `wminfo` (g_game.c) |
| `resultRows` | `WI_updateStats`, `WI_drawStats` (wi_stuff.c) |
| `parTime` (Lesson 52b) | `pars`, `cpars` (g_game.c) |
| `scoreOf` | none: the original keeps no score |

## Try it

```bash
npm test -- agent/score
npx playwright test score
```

![The results screen: the score, the mark out of 100, and how it was earned](img/69-results.png)

Or let your agent finish a level, with http://localhost:1993 open. To mark things differently, change the numbers in `src/agent/config/scoring.ts`.

Added later: a finished level's replay, and so its video, shows the same results for five seconds (`RESULTS_TICS`). `resultsCard.ts` draws them into the picture itself, as the captions are, because the film only sees the canvas and not the page around it. This is from a video file:

![The results in the video: the score and every figure, in the game's font, over the darkened last picture](img/69-video-results.png)

**The leaderboard** (added after Lesson 70) reads those results back. `agentName.ts` gives each model one name however it's written, `leaderboard.ts` ranks them, and the run's folder says who played in `agent.json`. Runs from before this have no `agent.json`, so they're listed as "Unknown agent".

![The leaderboard, with made-up scores: a row for each model and effort, with its best score, average mark and runs finished](img/69-leaderboard.png)

## Quiz (optional)

1. Suppose you wanted to know which agent is the best fighter, and gave kills all 100 points. What would agents end up doing that you didn't intend?
   <details><summary>Answer</summary>Taking for ever: creeping about, retreating to heal, and hunting down the last creature in a far corner. Nothing would push them to leave, or to look after their health. Time and health are there to make them play the whole game.</details>
2. An agent runs straight for the exit and gets a mark of 55. Is that a fault in the marking?
   <details><summary>Answer</summary>It depends what you want to measure. It did find the way out fast and unhurt, which is worth something. The table's job is to show it, so that you choose it knowingly. To make it worth less, move points from time and health to kills.</details>
3. Why does the page wait until it has played the last turn before showing the score, when it has known it for seconds?
   <details><summary>Answer</summary>The page runs a little behind the agent, playing the inputs at normal speed. Showing the score when it arrives would tell you the ending before you'd seen it.</details>
4. A good run and a poor one both have three deaths. Why not take 10 points off for each?
   <details><summary>Answer</summary>30 points is a third of a good run's 90, and all of a poor run's 30. Multiplying by 0.85 three times takes 39% from both, so deaths don't change which of the two is better.</details>
5. Why show the mark as well as the score? Isn't one number enough?
   <details><summary>Answer</summary>They answer different questions. A score of 100 could be a perfect run on MAP01 at difficulty 3, or a poor one on a late map at difficulty 5. The mark says how well it played; the score says how much it achieved.</details>

## Further reading

- Doom Wiki: *Intermission screen*, *Par time*, and *Speedrunning* (whose "UV Max" category asks for 100% kills and secrets).
- *Goodhart's law*: when a measure becomes a target, it ceases to be a good measure.
- `docs/mcp-requirements.md`: S1 to S6.

# Lesson 60: Command slips

**Goal:** Turn "forward 10, then turn left and fire for 5" into ticcmds, and run them as one turn.
**Branch:** lesson/60-command-slips · **Date:** 2026-12-24

## Observable outcome

`npm test -- src/agent/turn` plays a few slips on a real map and prints, for each, the tics used and why the turn ended.

## In plain English

A customer in a restaurant doesn't work the pans. They fill in a slip, and the kitchen turns it into hundreds of small movements. Today we design the slip an AI fills in ("run forward a bit, then turn left while firing") and build the kitchen that carries it out. The kitchen also knows when to stop and come back: if the player gets hurt or a monster turns up, the rest of the slip is probably a bad idea.

## Key concepts

- **Tic**: one step of the game, 1/35 of a second.
- **Ticcmd**: one tic of input: how far to move and turn, and which buttons are down.
- **Slip**: a short line of text with what to do, in order.
- **Turn**: one slip being carried out. Between turns the game stands still.
- **Budget**: the most tics a turn may take, fewer when there's danger.
- **Interrupt**: a reason to end a turn before the slip is done, like an `AbortSignal`.

## The problem

In 1993 the player was a person, watching the screen and correcting what their fingers did 35 times a second. An agent looks once, decides, and then acts blind for as long as its slip lasts. Too long, and it walks into a fireball it never saw. Too short, and every step costs a call. It also thinks in words and degrees, not in numbers like `angleturn: 1280`.

## The idea

```mermaid
flowchart LR
  T["'forward 10, left 90 + fire'"] --> P["parse: steps, actions"]
  P -- "makes no sense" --> E["SlipError:<br/>what's wrong, how to fix it"]
  P --> C["ticcmds, one a tic"] --> R["turn: run them one at a time"]
```

```mermaid
sequenceDiagram
  participant A as Agent
  participant T as playTurn
  participant R as Run
  A->>T: slip
  Note over T: monster in view? budget 17 : 70
  loop until the slip or the budget runs out
    T->>R: tick(cmd)
    Note over T: died, completed, hurt,<br/>new monster? stop
  end
  T-->>A: tics used, and why it stopped
```

## Plan

- [x] Slips: each action, in order and at the same time
- [x] Bad slips: errors that say how to fix them
- [x] Turns: the budget, and stopping early
- [x] Play a real map with slips alone

## What we built

**`src/agent/slip.ts`** (test: `slip.test.ts`) reads the order slip. A comma means "then", a plus means "at the same time":

```
forward 10, left 90 + fire, use
```

| Action | Takes | |
|---|---|---|
| `forward` `back` `strafe-left` `strafe-right` | tics | running; add `+ walk` to walk |
| `left` `right` | degrees | about 7 a tic |
| `fire` `wait` | tics | |
| `use` | nothing | doors and switches; 2 tics |
| `weapon` | a name | `weapon shotgun` |

An action with no number lasts as long as the rest of its step, so `left 90 + fire` fires all the way round. (A turn always needs its degrees.)

A turn is spread over as many tics as it needs, at full speed until the last. The sum is exact, so 90 degrees is 90 degrees:

```ts
const turn = Math.min(left, MAX_TURN);
cmds[i]!.angleturn = name === 'left' ? turn : -turn;
left -= turn;
```

The whole slip is read before any of it runs. An error is written for the agent, and says what to do instead:

```
step 1: "forward": how many tics? For example "forward 10"
step 2: there's no action called "jump"; use forward, back, strafe-left, ...
```

**`src/agent/turn.ts`** (test: `turn.test.ts`) is the kitchen: it runs the cmds one at a time, and looks up after each.

```ts
if (state !== 'playing') return end(state);
if (run.game.player!.health < health) return end('hurt');
if (monstersInView(run.game).some((monster) => !seen.has(monster))) return end('monster');
```

It returns how many tics ran, how many the slip asked for, and why it stopped: `done`, `limit`, `hurt`, `monster`, `died` or `completed`.

**`src/agent/config/limits.ts`** has the numbers to tune: 70 tics, 17 with a monster in view, and the turning speed.

**`src/agent/HeadlessGame.ts`** gained `monstersInView`. `thingsInView` returned descriptions, and two zombies have the same description. Knowing whether a monster is *new* takes the object itself.

**`test/helpers/specRun.ts`** is the made-up run from Lesson 59's tests, now shared.

**Nothing in `src/core` changed.**

## Gotchas & vanilla quirks

- **`use` takes two tics: let go, then press.** The game counts presses, not how long the key is down. A level even starts with use counted as held, so a single `use` on the first tic would do nothing.
- **A slip that's too long isn't always an error.** Over 70 tics can never fit, so it's refused. Between 17 and 70 with a monster in view, the first 17 run and the turn ends with `limit`. The agent may not have known there was one.
- **The budget is set when the turn starts.** If a monster turns up later, the turn ends anyway.
- **A monster counts as new once a turn.** One that ducks behind a pillar and comes back doesn't stop it again. In a crowd, though, turning can stop every few tics. That may need tuning once an agent plays.
- **It notices monsters in the dark.** The line-of-sight test ignores light, so a turn can stop for one the player couldn't make out. Lesson 61 settles that.
- **You slide.** Letting go doesn't stop you dead: momentum carries on into the next step, and the next turn.
- **No turning for half a second after a teleport.** The original freezes the player for 18 tics, and any turning or moving in those tics is lost.
- **`weapon shotgun` swaps between two guns.** There's no key for the super shotgun in the original. The shotgun's key gets the super shotgun first, if you have it, and the plain one when pressed again. Asking for a gun you don't own does nothing.
- **Turning at keyboard speed.** 90 degrees costs 13 tics. A mouse can go faster; it's one number in the config.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/agent/slip.ts#slipToCmds` | `G_BuildTiccmd` (g_game.c), from words instead of keys |
| `TicCmd` | `ticcmd_t` (d_ticcmd.h) |
| running, sidestepping and turning speeds | `forwardmove`, `sidemove`, `angleturn` (g_game.c) |
| the let-go in `use` | `usedown` in `P_PlayerThink` (p_user.c) |
| `src/agent/turn.ts#playTurn` | none: a person does this by watching |

## Try it

```
$ npm test -- src/agent/turn
fire 40                        17 of 40 tics  limit      health 100  kills 0
wait 40                        17 of 40 tics  limit      health 100  kills 1
left 10 + fire                  2 of  2 tics  done       health 100  kills 1
wait 17                        17 of 17 tics  done       health 100  kills 1
forward 30 + strafe-right 10    5 of 30 tics  hurt       health 90  kills 1
right 180                      17 of 26 tics  limit      health 90  kills 1
forward 60                     60 of 60 tics  done       health 90  kills 1
weapon shotgun, wait 40        41 of 41 tics  done       health 90  kills 1
```

That's MAP14, which starts facing three zombies. While they're in view, turns are cut at 17 tics. The fifth ran into a bullet after 5. By the seventh the player has turned away and nothing's in view, so the whole 60 run.

## Quiz (optional)

1. Why does the turn stop when the player is hurt, instead of finishing the slip and reporting it?
<details><summary>Answer</summary>The slip was a plan for a world with nothing shooting. The agent can't see or react until the turn ends, so the rest of the plan would be carried out blind while it keeps taking damage.</details>

2. `use` could be one tic with the button down. When would that fail?
<details><summary>Answer</summary>Whenever use was down in the tic before: twice in a row, or at the start of a level, where the game counts it as already held. It only acts on a change from up to down.</details>

3. Why check the whole slip before running any of it?
<details><summary>Answer</summary>Otherwise a mistake in step 3 is found after steps 1 and 2 have moved the player. The agent would have to work out how far it got before it could try again. It's like validating a request before writing to the database.</details>

4. `monstersInView` returns the game's objects, not descriptions. What would go wrong with descriptions?
<details><summary>Answer</summary>Two zombies look the same on paper, and one zombie's distance changes every tic. You couldn't tell a new one from the one you already knew about.</details>

5. What would change for the agent if the limit with a monster in view were 70 too? Or 3?
<details><summary>Answer</summary>At 70 it could be fighting blind for two seconds, though being hurt would still stop it. At 3 it would react faster than a person, and need about six times as many calls, and tokens, for the same fight.</details>

## Further reading

- `docs/mcp-requirements.md`, "Playing" (P1 to P4).
- `g_game.c` in linuxdoom-1.10: `G_BuildTiccmd`.
- Lesson 14: how held keys become ticcmds.

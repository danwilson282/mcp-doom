# Lesson 59: A run: loadouts & attempts

**Goal:** Start straight in a level with a set loadout, and know when the attempt has ended and how.
**Branch:** lesson/59-a-run-loadouts-attempts · **Date:** 2026-12-24

## Observable outcome

`npm test -- src/agent/loadout src/agent/run` prints the loadout for several maps at each skill, and a scripted run that dies, restarts and dies again.

## In plain English

We're about to let an AI play, so somebody has to be the referee. The referee hands the player the same kit bag at the start, blows the whistle the moment they die or reach the exit, and only starts again when told to. Without one, the game would carry on by itself: a dead player who presses "use" is quietly put back at the start, and nobody would have counted it as a death.

## Key concepts

- **Run**: one map at one difficulty, until it's finished.
- **Attempt**: one life within a run.
- **Loadout**: the weapons, ammo and armour an attempt starts with.
- **State machine**: something that's always in exactly one of a few named states, with rules for moving between them. An order that's `placed`, then `paid`, then `shipped`.
- **Rule plus overrides**: work the answer out from a small table, and let single maps differ. CSS defaults and a more specific selector.

## The problem

In 1993 a level started from what you'd carried out of the last one, or from a pistol and 50 bullets if you'd died. An agent dropped straight into MAP20 has carried nothing, and a pistol there isn't a fair test. The game also has no idea of "an attempt": it restarts a dead player, and moves on after an exit, by itself. Both are right for a person at a keyboard, and wrong for keeping score.

## The idea

```mermaid
stateDiagram-v2
    [*] --> playing: start with the loadout
    playing --> playing: tick
    playing --> died: health reaches 0
    died --> playing: restart, same loadout
    playing --> completed: level exit
    completed --> [*]
```

```mermaid
flowchart LR
  M["map number"] --> T["tier: which weapons"]
  S["skill"] --> X["× ammo"]
  T --> X --> O["override for this map?"] --> L["loadout"]
  L --> G["applied before tic 1"]
  L --> R["saved in the snapshot"]
```

```mermaid
flowchart TB
  N["platform/node/Session<br/>adds the PNG"] --> H
  R["agent/run<br/>attempts, death, exit"] --> H["agent/HeadlessGame<br/>moved from platform/node"]
  H --> C["src/core (unchanged)"]
```

## Plan

- [x] `src/agent` and its architecture test
- [x] Move the headless game there; Node keeps the PNG half
- [x] Loadouts: the rule, the overrides
- [x] Put a loadout on, and record it
- [x] The run: attempts, death, exit, restart

## What we built

**`src/agent/`** (test: `architecture.test.ts`) is a new layer between the engine and whatever plugs an agent into it. It has to run in Node now and in a web page in Lesson 71, so it can use neither. A test reads every file's imports, and `tsconfig.core.json` now covers the folder too, so `document` or `process` won't even compile there.

**`src/agent/HeadlessGame.ts`** (test: `HeadlessGame.test.ts`) is Lesson 58's session, moved. Only one method ever needed Node: writing a PNG. So `src/platform/node/Session.ts` is now just that:

```ts
export class Session extends HeadlessGame {
  screenshot(scaleX = 1, scaleY = scaleX): Uint8Array {
    const { framebuffer, palette } = this.screen();
    return encodePng(framebuffer, palette, scaleX, scaleY);
  }
}
```

It gained `tick` (one tic, nothing drawn), `restart`, and a `loadout` option.

**`src/agent/config/loadouts.ts`** is the kit list: data only, so tuning it never means touching logic. Six tiers say which weapons you'd have by some point in a 30-map game, and one line says what each skill does to the ammo.

**`src/agent/loadout.ts`** (test: `loadout.test.ts`) turns that into a kit for one map, and puts it on the player:

```ts
if (game.leveltime !== 0) throw new Error('a loadout goes on before the first tic');
...
player.readyweapon = loadout.ready;
setupPsprites(world, player); // the right gun comes up, not the pistol
game.statusbar.start(player); // these guns aren't news: no grin
```

The loadout is saved in the snapshot. A replay is the start plus the inputs, and the loadout is part of the start. Without it, "fire" would be a pistol shot instead of a shotgun blast, and everything after would differ. A test takes it out and checks that the replay is refused.

**`src/agent/run.ts`** (test: `run.test.ts`) is the referee. Its state isn't stored; it's read off the game each time, so the two can't disagree:

```ts
function stateOf({ world, player }: Game): RunState {
  if (world?.exit) return 'completed';
  return player?.playerstate === PST_LIVE ? 'playing' : 'died';
}
```

`tick` refuses to run unless the state is `playing`, and `restart` refuses unless it's `died`. It asks very little of the game (`Playable`: `game`, `tick`, `restart`), so its tests use tiny made-up maps and need no WAD.

**`test/helpers/specLevels.ts`** gives a `Game` made-up maps to load.

**Nothing in `src/core` changed.**

## Gotchas & vanilla quirks

- **One tic too many is fatal.** Death and the exit both leave a note, and the game acts on it a tic later: restarting the level with a pistol, or moving on. The run has to stop in between. In the original, holding use when you die restarts you on the next tic, with no death view at all.
- **Dying on the exit tic counts as finishing.** The original ends the level even if you died on the way through, so `completed` is checked first.
- **Sliding over the exit after death doesn't.** A body keeps its momentum, and in the original it can cross the line a few tics after dying and end the level. Our attempt stopped when the player died.
- **A restart rewinds the dice.** In the original the random numbers carry on after a death. Ours start again with each attempt, so an attempt can be replayed by itself. It also means the same inputs give the same death.
- **Why not the pickup functions?** `giveWeapon` and `giveAmmo` add to what's there, and double the ammo on two of the skills. We want exact numbers.
- **Not every game has every gun.** The shareware WAD has no pictures of the plasma gun or BFG, and only Doom II has the super shotgun. `NOT_IN_GAME` keeps them off those maps.
- **The numbers are guesses** until an agent plays. That's why they're in a config file. No map has an override yet.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `HeadlessGame` starting a game | `G_InitNew` (g_game.c) |
| `src/agent/loadout.ts#applyLoadout` | the starting kit in `G_PlayerReborn` (g_game.c), then `P_SetupPsprites` (p_pspr.c) |
| `AMMO_FACTOR` | the doubling in `P_GiveAmmo` (p_inter.c) |
| `Run` stopping at a death | in place of `G_DoReborn` (g_game.c) |
| `Run` stopping at an exit | after `G_ExitLevel`, in place of `G_DoCompleted` (g_game.c) |

## Try it

```
$ npm test -- src/agent/loadout src/agent/run
MAP01  skill 3  fist, pistol*  bullets 50
MAP01  skill 4  fist, pistol*  bullets 37
MAP01  skill 5  fist, pistol*  bullets 100
MAP03  skill 3  fist, pistol, shotgun*  bullets 50, shells 12
MAP07  skill 3  fist, pistol, shotgun, chaingun, super shotgun*, rocket launcher  bullets 100, shells 24, rockets 8, green armour 100
E1M8   skill 3  fist, pistol, shotgun, chaingun*, rocket launcher  bullets 120, shells 32, rockets 16, blue armour 200
...

MAP10, skill 4: fist, pistol, shotgun, chaingun, super shotgun*, rocket launcher  bullets 75, shells 18, rockets 6, green armour 100
attempt 1  playing   tic    0  health 100  shells 18
attempt 1  died      tic  304  health 0  shells 18
attempt 2  playing   tic    0  health 100  shells 18
attempt 2  died      tic  267  health 0  shells 8
```

The star is the gun in hand. Attempt 1 ran forward and never fired; attempt 2 ran forward firing, and died sooner. Both started with the same 18 shells.

## Quiz (optional)

1. Why does the run check for a death after every tic, rather than at the end of the agent's turn?
<details><summary>Answer</summary>If the agent's input includes "use", the game restarts the level on a tic after the death. By the end of the turn it could be alive again, holding a pistol, and the death would never have been counted.</details>

2. A recording holds the map, the skill and every input, but someone forgets the loadout. What happens when it's played back?
<details><summary>Answer</summary>The player has a pistol instead of a super shotgun. The first shot does different damage and uses different random numbers, so from there on it's another game. The hash at the end catches it.</details>

3. The player's health reaches 0 on the same tic that their body crosses the exit line. Died or completed? Why?
<details><summary>Answer</summary>Completed. That's what the original does: it ends the level, and starts the next with a fresh player. A tic later it would be a death, because our attempt has already stopped.</details>

4. Every attempt starts with the same random numbers. What does that make easy, and how could an agent abuse it?
<details><summary>Answer</summary>Each attempt can be replayed by itself. But an agent that got its old inputs back could repeat them exactly up to just before it died. That's why the history it's given (Lesson 63) leaves them out.</details>

5. `Run` asks for a `Playable` with three members, not a `HeadlessGame`. What does that buy?
<details><summary>Answer</summary>Its tests can use a tiny made-up map with no pictures, so they're exact and need no WAD. And Node can hand it a `Session`, which also writes PNGs, without the run knowing.</details>

## Further reading

- `docs/mcp-requirements.md`, "Starting a run" (R2 to R4), P5 and P7.
- `docs/architecture.md`, section 4: the agent layer.
- `g_game.c` in linuxdoom-1.10: `G_Ticker`, `G_DoReborn`, `G_DoCompleted`.

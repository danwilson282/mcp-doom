# Lesson 48b: Skill levels

**Goal:** All five skill levels play as they should, Nightmare included.
**Branch:** lesson/48b-skill-levels · **Date:** 2026-12-23

## Observable outcome

On freedoom2 MAP01, on Nightmare, you shoot a monster dead. Some time later it comes back in a green flash where it started, and its body is gone.

An e2e spec (`npm run test:e2e -- nightmare`) plays it in Node and in the browser and saves screenshots. A unit test prints a table of everything the skill changes.

## In plain English

A difficulty setting sounds like one dial, but it's really a handful of small switches scattered through the game. Most were already in place: how many monsters there are, how much a hit hurts, how much ammo a box holds. This lesson adds the last few, which belong to the hardest setting. Monsters no longer pause before their first attack, some move and throw faster, and the dead get up again. It's like a chess clock: the rules of the game don't change, but you lose the time to think.

## Key concepts

- **Skill as a set of switches**: the monsters don't get cleverer or tougher. The same game runs with a few numbers changed.
- **Fast monsters**: on Nightmare the demon's walk and bite take half the time, and three kinds of fireball fly at 20 units a tic.
- **`reactiontime`**: how long a monster waits before its first attack. 8 steps normally, 0 on Nightmare.
- **Respawning** (`P_NightmareRespawn`): from 12 seconds after dying, a body has a small chance every 32 tics of being replaced by a new monster where the old one started.
- **`spawnpoint`**: the map record a monster came from, kept so it can be put back.

## The problem

Nightmare was a late addition, made to answer players who said Ultra-Violence was too easy. It had to be cheap: no new monsters, art or behaviour. So the original changes numbers in tables it already has. Halving the length of the demon's animation frames makes it act twice as often, because each frame of the walk is also a step.

Respawning needs no list of the dead. The bodies are still there as ordinary things, each with its own thinker, so each one counts its own time and rolls its own dice.

## The idea

```mermaid
flowchart TD
  T["a thing whose last frame lasts forever"] --> K{"counts as a kill,<br/>and Nightmare?"}
  K -- no --> Z["nothing"]
  K -- yes --> C["movecount + 1"]
  C --> A{"12 seconds yet?"}
  A -- no --> Z
  A -- yes --> L{"leveltime a multiple of 32?"}
  L -- no --> Z
  L -- yes --> R{"P_Random at most 4?<br/>(5 in 256)"}
  R -- no --> Z
  R -- yes --> P{"room at its spawnpoint?"}
  P -- no --> Z
  P -- yes --> N["fog at the body, fog at the spot,<br/>a new monster, the body removed"]
```

## Plan

- [x] Fast monsters: `stateTics` and `flyingSpeed`, looked up per game
- [x] No reaction time on Nightmare
- [x] Respawning: the wait, the dice, the place, the fog
- [x] The table of what each skill changes
- [x] MAP01 on Nightmare: a kill undone; e2e spec, hashes and screenshots

## What we built

### `src/core/sim/fast.ts`: the speed-up (tests: `fast.test.ts`)

Two small lookups that answer "how long?" and "how fast?" for the game being played:

```ts
return world?.skill === sk_nightmare && n >= FAST_FIRST && n <= FAST_LAST ? tics >> 1 : tics;
```

`stateTics` halves the demon's walk, bite and flinch. `flyingSpeed` gives the imp's, cacodemon's and baron's fireballs a speed of 20. `setMobjState` and `spawnMissile` now ask these instead of reading the tables directly.

This is where we differ from the original. It overwrites its global tables when a Nightmare game starts, and has to undo that for the next game. It's the shared mutable singleton problem: fine with one game per program, but two games side by side (tests now, agents later) would change each other's speed.

### `src/core/sim/spawn.ts`: no hesitation, and coming back (tests: `spawn.test.ts`)

`spawnMobj` sets `reactiontime` to 0 on Nightmare. That's one line.

`nightmareRespawn` puts a dead monster back. It checks there's room, makes the two flashes, spawns a **new** monster from the old one's `spawnpoint`, and removes the body. Making a new one is simpler than repairing the old: a body has lost its solidity, its height and its target, and a fresh spawn has them all right.

### `src/core/sim/mobjMove.ts`: the wait (tests: `spawn.test.ts`)

A body's last frame lasts forever (`tics` is -1), so `mobjThinker` had nothing to do for it. Now that branch is the respawn clock:

```ts
mo.movecount++;
if (mo.movecount < RESPAWN_WAIT) return;
if (mo.world.leveltime & 31) return;
if (mo.world.rng.pRandom() > 4) return;
nightmareRespawn(mo);
```

The dead don't walk, so `movecount` (steps left before turning) is free to count tics instead. After 12 seconds, each roll has a 5 in 256 chance, which comes to about 47 more seconds on average.

### `src/core/game/skill.ts`: the list (tests: `skill.test.ts`)

The comment at the top now lists everything skill changes and where. The test measures it at all five skills and prints the table below.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: monsters the map didn't place come back at (0, 0).** Their `spawnpoint` is empty, which reads as zeros. Usually that's outside the map or in a wall, so there's no room and they stay dead.
- **VANILLA QUIRK: the wait is up to 15 tics short.** `movecount` still holds what was left of the monster's last walk.
- **All the bodies roll on the same tics.** The test is on the level's clock, not each body's, so monsters can return in pairs.
- **Kills can pass 100%.** The new monster isn't added to `totalkills`, but killing it counts.
- **Standing on the spot stops it.** So does another monster. The body keeps rolling and comes back once there's room.
- **Lost souls and barrels don't come back.** Only things that count as kills do, and lost souls leave no body.
- **Fast doesn't mean everything.** Only demons, spectres and three fireballs change. Others seem quicker because they don't wait between attacks (Lessons 46a and 46b).
- **A demon's death isn't sped up**, nor is an arch-vile raising one: those frames are outside the halved run.
- **Not built:** the original's `-fast` and `-respawn` switches, which turn these on at any skill.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/fast.ts` | the table edits in `G_InitNew` (g_game.c) |
| `src/core/sim/spawn.ts#spawnMobj` | `P_SpawnMobj`'s `reactiontime` (p_mobj.c) |
| `src/core/sim/mobjMove.ts#mobjThinker` | the end of `P_MobjThinker` (p_mobj.c) |
| `src/core/sim/spawn.ts#nightmareRespawn` | `P_NightmareRespawn` (p_mobj.c) |

## Try it

```
npm test -- skill.test fast
npm run test:e2e -- nightmare
```

What each skill changes, printed by `skill.test.ts`:

```
skill  monsters  a 20 hit  a clip  reaction  demon step  fireball
  1          1       10       20        8        2       10
  2          1       20       10        8        2       10
  3          2       20       10        8        2       10
  4          3       20       10        8        2       10
  5          3       20       20        0        1       20
```

(`monsters` is from a test room with one placed for easy, two for medium and three for hard. Skills 1 and 2 share the easy set; 4 and 5 share the hard set.)

A zombie on MAP01, printed by `nightmare.spec.ts`:

```
ready   tic   1  monsters alive 28  bodies 0  fogs 0
killed  tic  48  monsters alive 27  bodies 1  fogs 0
body    tic 500  monsters alive 27  bodies 1  fogs 0
flash   tic 530  monsters alive 28  bodies 0  fogs 2
back    tic 590  monsters alive 28  bodies 0  fogs 0
```

Or play it: `npm run dev`, open `/?paused=1&view=3d&map=MAP01&skill=5`, and in the console:

```js
__mcpDoom.setPlayer(664, -528, 0xc0000000); __mcpDoom.giveWeapon(2); __mcpDoom.setGodMode(true); __mcpDoom.resume()
```

Hold Ctrl to shoot, then wait. How long depends on the dice.

Dead, 13 seconds on:

![The zombie's body on the floor](img/48b-nightmare-body.png)

Back, in a green flash, facing the way the map says:

![A new zombie in a green flash](img/48b-nightmare-flash.png)

And coming for you:

![The zombie walking towards the player](img/48b-nightmare-back.png)

## Quiz (optional)

1. The original edits its global tables for fast monsters. We look the values up per game. What would go wrong with the original's way if two games ran in one program?

<details><summary>Answer</summary>Both share the tables. Starting a Nightmare game would speed up the demons in the other one halfway through, so the same inputs would no longer give the same result, and its replay would break.</details>

2. Why does halving the demon's frame lengths make it move twice as fast, when its `speed` hasn't changed?

<details><summary>Answer</summary>`speed` is the distance per step, and a step is taken each time a walking frame starts (`A_Chase`). Frames half as long mean twice as many steps a second.</details>

3. Why spawn a new monster rather than set the old body's health back up?

<details><summary>Answer</summary>Dying changed much more than health: it isn't solid or shootable, it's shorter, and it has moved. A new one starts correct in every way, with the same code that placed the first.</details>

4. Why roll the dice only every 32 tics, rather than work out a random wait when the monster dies?

<details><summary>Answer</summary>It needs no extra field and no timer: just the clock and one byte of luck. Rolling rarely also keeps it cheap with many bodies, and makes small odds possible, as 5 in 256 every tic would bring them back in about a second and a half.</details>

5. You're standing where a monster started when its body rolls a 3. What happens?

<details><summary>Answer</summary>Nothing. `checkPosition` finds you on the spot and `nightmareRespawn` gives up before making any fog. The body stays, and tries again when it next rolls 4 or less.</details>

## Further reading

- Doom Wiki: *Skill level*, *Nightmare!*, *Respawn*, *Fast monsters*.
- linuxdoom-1.10: `g_game.c` (`G_InitNew`), `p_mobj.c` (`P_MobjThinker`, `P_NightmareRespawn`).

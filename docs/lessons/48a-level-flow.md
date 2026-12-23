# Lesson 48a: Level flow

**Goal:** Exit a level and carry your weapons, ammo, armour and health to the next.
**Branch:** lesson/48a-level-flow · **Date:** 2026-12-23

## Observable outcome

On freedoom2 MAP01 you press the exit switch and the level ends. Press use again and you're in MAP02, with the shotgun, shells, armour and health you had, but without the keys and power-ups.

An e2e spec (`npm run test:e2e -- exit`) plays it in Node and in the browser and saves screenshots. A unit test prints the order of the maps for both kinds of WAD.

## In plain English

So far every level has been a dead end. This lesson joins them up, like chapters in a book: reach the exit and you turn the page. The engine has to know which chapter comes next, including the secret ones that sit outside the normal order. It also has to decide what you take with you. Think of leaving a hotel: your luggage comes along, but you hand back the room key. Your guns, ammo, armour and health travel; keys and temporary powers stay behind, because they only made sense on that level.

## Key concepts

- **Exit specials**: lines that end the level. Switches 11 (normal) and 51 (secret), lines to walk over 52 (normal) and 124 (secret).
- **`gameaction`**: a note saying what the game should do at the start of the next tic. The exit only leaves the note, because the level can't be thrown away while it's still being run.
- **`gamestate`**: what the game is showing: a level, the intermission between levels, or the finale. It decides what a tic does.
- **Map order**: mostly plus one, with jumps for secret levels. `MAP01`…`MAP32` and `E1M1`…`E4M9` have different rules.
- **Persistent vs per-level state**: what's kept in the player and what's cleared when a level ends (`G_PlayerFinishLevel`).
- **`initNew`**: a new game: chosen skill, chosen map, fresh player, random numbers back to the start.

## The problem

Memory was too small for two levels at once, so moving on means throwing one level away before loading the next. But an exit is found deep inside the running level: a switch pressed halfway through the player's turn, with a list of moving things still to work through. Freeing the level there would pull the floor from under the code that's running. So the original writes down what's wanted and does it when nothing is in progress.

The player's body belongs to the level and dies with it. That's why the original keeps the person (`player_t`: guns, ammo, health) apart from the body (`mobj_t`: position, momentum). The person lives outside the level, and gets a new body on each map.

## The idea

```mermaid
stateDiagram-v2
  [*] --> GS_LEVEL: initNew(skill, map)
  GS_LEVEL --> GS_LEVEL: dead + use<br/>same map, fresh player
  GS_LEVEL --> GS_INTERMISSION: exit used or crossed
  GS_INTERMISSION --> GS_LEVEL: use or fire<br/>next map, same player
  GS_INTERMISSION --> GS_FINALE: that was MAP30
  GS_LEVEL --> GS_FINALE: exit from ExM8
```

```mermaid
sequenceDiagram
  participant S as the exit switch
  participant W as world
  participant G as Game.tick
  Note over S,G: tic N
  G->>S: playerThink: use pressed
  S->>W: world.exit = 'normal'
  G->>G: the rest of the tic runs as usual
  Note over S,G: tic N + 1
  G->>W: exit set?
  G->>G: finishLevel(player), gamestate = GS_INTERMISSION
```

## Plan

- [x] `nextMap`: the map order, for both naming schemes
- [x] The exits: lines 11, 51, 52, 124 and sector special 11 set `world.exit`
- [x] What the player keeps: `finishLevel`, and `spawnPlayer` giving the same player a new body
- [x] `Game`: `initNew`, `gamestate`, completing a level, `worldDone`
- [x] The shell follows the game from map to map; e2e spec from MAP01 to MAP02, hashes and screenshots

## What we built

### `src/core/game/mapOrder.ts`: which map is next (tests: `mapOrder.test.ts`)

The table of contents. `nextMap(map, secret)` takes a map's name and which way you left it, and returns the next name, or null at the end. Mostly it adds one. The exceptions are the secret levels:

- `MAPxx`: MAP15's secret exit goes to MAP31, MAP31's to MAP32, and both come back to MAP16.
- `ExMy`: any secret exit goes to M9, which comes back to a different map in each episode.

### `src/core/sim/specials/`: the exits (tests: `use.test.ts`, `crossing.test.ts`, `sectorSpecials.test.ts`)

The ways out. Each one does a single thing:

```ts
case 52: // EXIT!
  world.exit = 'normal';
  break;
```

`world.exit` is a note for later, like setting state in React rather than re-rendering on the spot: the change is asked for now and applied when it's safe. The finale's floor (sector special 11) leaves the same note once your health is 10 or less.

### `src/core/sim/player.ts` and `spawn.ts`: your luggage (tests: `player.test.ts`, `spawn.test.ts`)

`finishLevel` takes back what doesn't leave the level: power-ups, keys, and anything tinting the view. The rest needs no code at all, because it's simply left alone on the `Player` object.

`spawnPlayer` then checks whether there's already a living player:

```ts
const kept = world.players[n];
const player = kept?.playerstate === PST_LIVE ? embody(kept, mo) : newPlayer(mo);
```

`embody` puts the same person in a new body and copies their health onto it. A dead player fails the check and starts fresh.

### `src/core/game/Game.ts`: the state machine (tests: `Game.test.ts`)

Decides what a tic does. Each tic opens by carrying out whatever the last one asked for, now that nothing is running:

```ts
if (this.gamestate === 'level' && this.player?.playerstate === PST_REBORN) this.doReborn();
else if (this.gamestate === 'level' && this.world?.exit) this.doCompleted(this.world.exit);
else if (this.worldIsDone) this.doWorldDone();
```

Then `gamestate` picks what runs: the level, the wait for a key, or nothing. `initNew(skill, map)` starts a new game and puts the random numbers back to the start, so the same inputs always give the same game.

`levels` replaces Lesson 47's `levelLoader`. It lists the WAD's maps and loads one by name, so the game can now move on by itself.

### `src/platform/browser/main.ts`: following along (tests: `e2e/exit.spec.ts`)

The shell used to decide which level was loaded; now the game does, and the shell follows. After each tic it checks whether `game.level` has changed, and if so `followLevel` points the automap, the sky and the map selector at the new one. Between levels the status line says what to press.

## Gotchas & vanilla quirks

- **The exit takes effect a tic late**, and the tic it's used in runs to its end. Something can still kill you in that tic. You'd then arrive on the next map alive, but with only a pistol.
- **A restart beats an exit.** If both are asked for in the same tic, you replay the level: in the original, the reborn check overwrites the `gameaction` the exit had set.
- **VANILLA QUIRK: voodoo dolls.** A map with two starts for player 1 gives one player two bodies. You steer the last; the other stands there, and hurting it hurts you. Map authors used this deliberately. It falls out of `spawnPlayer` reusing a living player.
- **God mode travels with you.** The original clears cheats only when you're reborn.
- **Not reproduced: secret exits in odd places.** On a `MAPxx` other than 15 or 31, the original forgets to set the next map and sends you to whichever was next last time. We treat it as a normal exit.
- **Not in the original:** when the WAD has no next map (a one-map PWAD), we go to the finale. The original quits with an error.
- **The wait between levels is a placeholder.** The intermission screen, and the story texts after some maps, are Lesson 52's.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/game/mapOrder.ts#nextMap` | the `wminfo.next` part of `G_DoCompleted` (g_game.c) |
| `src/core/game/Game.ts#initNew` | `G_InitNew` (g_game.c) |
| `src/core/game/Game.ts#doCompleted` | `G_DoCompleted` (g_game.c) |
| `src/core/game/Game.ts#worldDone` | `G_WorldDone`, `G_DoWorldDone` (g_game.c) |
| `src/core/sim/player.ts#finishLevel` | `G_PlayerFinishLevel` (g_game.c) |
| `src/core/sim/spawn.ts#spawnPlayer` | `P_SpawnPlayer` (p_mobj.c) |
| `World#exit` | `gameaction = ga_completed` and `secretexit` (`G_ExitLevel`, `G_SecretExitLevel`) |

## Try it

```
npm test -- mapOrder Game.test
npm run test:e2e -- exit
```

The map order, printed by `mapOrder.test.ts`:

```
normal exits:  MAP01 MAP02 MAP03 … MAP29 MAP30
secret exits:  MAP14 MAP15 MAP31 MAP32 MAP16 MAP17 …
normal exits:  E1M1 E1M2 E1M3 E1M4 E1M5 E1M6 E1M7 E1M8
back from M9:  E1M4 E2M6 E3M7 E4M3
```

What travels, printed by `Game.test.ts`:

```
MAP01  health 42  armour 80  shells 20  weapon 2  blue card true  berserk true  kills 9
MAP02  health 42  armour 80  shells 20  weapon 2  blue card false  berserk false  kills 0
```

Or play it: `npm run dev`, open `/?paused=1&view=3d&map=MAP01`, and in the console:

```js
__mcpDoom.setPlayer(216, -672, 0x40000000); __mcpDoom.giveWeapon(2); __mcpDoom.resume()
```

Press Space on the switch, let go, and press it again.

In front of MAP01's exit switch, the shotgun coming up:

![MAP01's exit switch](img/48a-exit-ready.png)

Pressed: the switch lights up. The level ends on the next tic.

![The switch, lit](img/48a-exit-pressed.png)

MAP02, with the same shotgun:

![The start of MAP02, shotgun in hand](img/48a-exit-next.png)

## Quiz (optional)

1. The exit switch only sets `world.exit`. What could go wrong if it loaded the next level there and then?

<details><summary>Answer</summary>The switch is pressed in the middle of a tic. The code that called it still holds the old level: the rest of the player's turn, then the list of things to move. It would carry on with bodies and sectors from a level that has been replaced. Leaving a note and acting at the start of the next tic means nothing is in progress.</details>

2. Why does the original keep the player's ammo and weapons apart from their body?

<details><summary>Answer</summary>The body is part of the level (it's in the sector and block lists and the thinker list) and is thrown away with it. What the player owns has to outlive the level, so it lives in a separate object that gets a new body on each map.</details>

3. You use the exit, and a fireball kills you in the same tic. What do you have on the next map?

<details><summary>Answer</summary>100 health, a pistol and 50 bullets. The level still ends, because the note was already left, but a dead player isn't carried over: they're replaced by a fresh one.</details>

4. Why take the keys away when a level ends, but not the shells?

<details><summary>Answer</summary>Keys are the level's puzzle. A blue key from MAP01 would open MAP02's blue door and skip whatever guards it. Shells are a resource you've earned, and carrying them makes one level's choices matter in the next.</details>

5. Why does `initNew` put the random numbers back to the start, while restarting after a death doesn't?

<details><summary>Answer</summary>A new game has to be reproducible: a demo is just the skill, the map and the inputs, so it must always begin from the same dice. A restart happens inside a game, and its inputs are recorded too, so carrying on is just as reproducible, and the second try isn't a replay of the first.</details>

## Further reading

- Doom Wiki: *Linedef type*, *Secret level*, *Intermission screen*, *Voodoo doll*.
- linuxdoom-1.10: `g_game.c` (`G_Ticker`, `G_DoCompleted`), `p_mobj.c` (`P_SpawnPlayer`).
- *Game Engine Black Book: DOOM*: the chapter on the game loop.

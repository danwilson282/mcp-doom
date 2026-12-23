# Lesson 53b: Giving everything a voice

**Goal:** Everything else that makes a sound makes it.
**Branch:** lesson/53b-giving-everything-a-voice · **Date:** 2026-12-23

## Observable outcome

Run `npm run dev` and play a level with your eyes shut: monsters growl when they see you, lifts grind and clunk, switches click, and the menu blips.

`npm test -- src/core/sim/enemy` prints a zombie's life in sounds: waking, shooting, being hit and dying.

## In plain English

Last lesson built the sound system and connected the player's side of it: guns, doors and pickups. The rest of the world is still a silent film. This lesson goes round everything else and gives it a voice. That matters for more than atmosphere: a growl behind you or a lift starting next door tells you something you can't see, like hearing a car before you step into the road.

## Key concepts

- **Sound set**: a few versions of the same sound (three zombie shouts, say), one picked at random each time, so a room of zombies doesn't sound like one zombie copied.
- **Random numbers and demos**: a recorded game replays only if every random number is used in the same order. Picking a shout uses one, so the pick is part of the game, not decoration.
- **Looping by repetition**: there's no "keep playing" command. A moving floor simply starts its short grinding sound again every 8 tics.
- **Sounds with no place**: menus and score screens aren't anywhere in the level, so their sounds have no origin.

## The problem

Sound was the cheapest way to make a 1993 world feel alive. Drawing a monster in the next room costs time on every frame, but hearing it costs almost nothing. The catch is that sound is tied to the game's logic in about 60 places, and some of those places use random numbers that recorded demos depend on.

## The idea

```mermaid
flowchart LR
  subgraph L["in the level"]
    M["monsters<br/>and the player"]
    F["lifts, floors,<br/>ceilings"]
    S["switches,<br/>teleporters"]
  end
  subgraph O["outside it"]
    N["the menu"]
    I["the intermission"]
  end
  M -->|"origin: the body"| Q["Game#sounds"]
  F -->|"origin: middle of the sector"| Q
  S -->|"origin: varies"| Q
  I -->|"no origin"| Q
  N -->|"between tics"| W["waiting"] -->|"next tic"| Q
  Q --> B["the browser plays them"]
```

A lift's trip, in sounds:

```mermaid
stateDiagram-v2
  [*] --> down: pstart
  down --> waiting: pstop
  waiting --> up: pstart, 3 seconds later
  up --> [*]: pstop
```

## Plan

- [x] Monsters: waking, attacking, muttering, pain and death
- [x] The player: cries, and landing hard
- [x] Lifts, floors and ceilings
- [x] Switches and teleporters
- [x] The menu and the intermission
- [x] Hear it in the browser

## What we built

Nearly all of this lesson is one line, `startSound(world, origin, sfx)`, put in the right 50 or so places. The interesting parts are which sound, where from, and when.

**Monsters** (`src/core/sim/enemy.ts`, test: `enemy.test.ts`). Most of a monster's sounds are columns in the thing table: `seesound` when it wakes, `attacksound` as it lunges, `painsound`, `deathsound`, and `activesound`, the mutter as it walks. Waking and dying go through one helper:

```ts
const set = SOUND_SETS.find((s) => s.includes(sfx));
const chosen = set ? set[actor.world.rng.pRandom() % set.length]! : sfx;
startSound(actor.world, actor.type === MT_SPIDER || actor.type === MT_CYBORG ? null : actor, chosen);
```

Earlier lessons already made that `pRandom` roll and threw the answer away, so adding the sounds changed no game's outcome. The two big bosses have no origin: you hear them wake wherever you are.

**The player** (`enemy.ts`, `mobjMove.ts`) uses the same `A_Pain`, has their own death cry, and grunts on a hard landing. The grunt goes with the squat that was already there.

**Lifts, floors and ceilings** (`specials/plats.ts`, `floors.ts`, `ceilings.ts`, each with its test). A lift clunks when it starts and stops. Floors and ceilings grind:

```ts
if (!(this.world.leveltime & 7)) startSound(this.world, this.sector.soundorg, 'stnmov');
```

`leveltime & 7` is 0 on every 8th tic, so the short grinding sound is started again before the last one has faded.

**Switches and teleporters** (`specials/switches.ts`, `teleport.ts`). A click for a switch, another as a button pops back out, and a whoosh at each end of a teleport. Monsters coming back to life on nightmare use the same whoosh (`spawn.ts#nightmareRespawn`).

**The menu** (`src/core/ui/menu.ts`, test: `menu.test.ts`) asks its host, the game, for sounds: one each for moving, choosing, sliding, going back and closing. Keys arrive between tics, and `tick` empties the list as it starts, so `Game` keeps the menu's sounds in a second list and moves them over on the next tic.

**The intermission** (`src/core/ui/intermission.ts`) fires a shot every 4 tics while a figure climbs, and a bang when it gets there.

## Gotchas & vanilla quirks

- **A switch clicks in the wrong place.** Vanilla uses the position of the first *lit button* instead of the switch you pressed. Usually no button is lit, so there's no position and it plays at full volume, which is why nobody noticed.
- **A button pops out at the corner of the world.** A stray `&` passes the address of a pointer instead of the pointer, so the game reads the position out of unrelated memory: tiny numbers, in effect (0, 0). We reproduce that.
- **The exit switch's own sound never plays.** It's chosen by the line's special, after using the switch has already cleared it.
- **The cacodemon bites in silence**, unlike the imp and the baron.
- **Chaingunners sound like shotguns**, though each shot is one bullet.
- **A mutter is a roll out of 256.** Every walking monster rolls each step and speaks on 0, 1 or 2, so a crowd murmurs without anything organising it.
- **Not here yet.** Everything still sounds equally close: Lesson 54. The final boss's sounds wait for that boss, and vanilla's random parting shot when you quit to DOS has no place in a browser page.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/enemy.ts` (`A_Look`, `A_Pain`, `A_Scream`…) | the same names (p_enemy.c) |
| `src/core/sim/mobjMove.ts#zMovement` | `P_ZMovement` (p_mobj.c) |
| `src/core/sim/spawn.ts#nightmareRespawn` | `P_NightmareRespawn` (p_mobj.c) |
| `src/core/sim/specials/plats.ts`, `floors.ts`, `ceilings.ts` | `T_PlatRaise` (p_plats.c), `T_MoveFloor` (p_floor.c), `T_MoveCeiling` (p_ceilng.c) |
| `src/core/sim/specials/switches.ts` | `P_ChangeSwitchTexture` (p_switch.c), `P_UpdateSpecials` (p_spec.c) |
| `src/core/sim/specials/teleport.ts#evTeleport` | `EV_Teleport` (p_telept.c) |
| `src/core/ui/menu.ts#Menu.responder` | `M_Responder` (m_menu.c) |
| `src/core/ui/intermission.ts` | `WI_updateStats` (wi_stuff.c) |

## Try it

- `npm run dev`, press a key and start a game. Fire once and listen: something will answer. Then ride a lift, flip a switch, open the menu and finish the level.
- `npm test -- src/core/sim/enemy` prints a zombie's life:

```
tic  10  posit2  S_POSS_RUN1
tic  80  pistol  S_POSS_ATK2
tic  83  popain  S_POSS_PAIN2
tic  86  podth1  S_POSS_DIE2
```

- `npm run test:e2e -- sound` plays 12 seconds of MAP01 in Node and in the browser, and checks they make the same sounds in the same order:

```
monsters: posit3 posit3 pistol posit2 posact posact posact posact posact posact pistol plpain pistol plpain
```

Two zombies shout at the noise of the trigger, a few tics before the bullet leaves. A third joins in, they mutter their way over, and one of them hits the player twice.

## Quiz (optional)

1. Which zombie shout you hear is decided by the game's own random numbers. What would break if the browser picked one with `Math.random()` instead?
   <details><summary>Answer</summary>If the sim also skipped its roll, every random number after it would shift and old demos would go out of step: different damage, different monster moves. Keeping the roll but ignoring it would be safe, but the replay would sound different each time.</details>

2. Adding all these sounds changed no monster's behaviour. Why not, when some of them use random numbers?
   <details><summary>Answer</summary>The rolls were already being made in earlier lessons, with the answer thrown away. This lesson only uses it.</details>

3. Why does a moving floor restart its sound every 8 tics instead of saying "start" and later "stop"?
   <details><summary>Answer</summary>Nothing has to remember that a sound is playing. If the floor is stopped, blocked or removed, the grinding simply isn't started again, so it can never get stuck on.</details>

4. Why can't the menu put its sounds straight into `Game#sounds`?
   <details><summary>Answer</summary>Keys arrive between tics, and the next tick begins by emptying that list, so the sounds would be thrown away before anyone played them. They wait in a second list, which the tick then moves over.</details>

5. Why give the biggest bosses' roar no origin?
   <details><summary>Answer</summary>A sound with no origin is always at full volume (from Lesson 54 on, others fade with distance). So you know it's awake the moment it is, from anywhere on the map.</details>

## Further reading

- Doom Wiki: *Sound effects*, *Pseudorandom number generator*, *Demo*.
- *Game Engine Black Book: DOOM*: the sound chapter.

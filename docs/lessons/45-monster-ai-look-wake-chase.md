# Lesson 45: Monster AI I: look, wake & chase

**Goal:** Monsters notice the player (by sight or sound) and chase them around obstacles.
**Branch:** lesson/45-monster-ai-look-wake-chase · **Date:** 2026-12-22

## Observable outcome

Firing a gun in freedoom2 MAP01 wakes the monsters that can hear it, and they leave their posts and come after you, around corners.

- A unit test (`npm test -- enemy.table`) prints one zombie's walk on a synthetic corridor: woken by a shot on its first look frame, round a barrel, up to the player. Each row shows the tic, state, direction, position, steps left and facing.
- An e2e spec (`npm run test:e2e -- chase`) fires once from (1680, −80) on MAP01, in the browser and in Node. It checks that both wake the same monsters, move them to the same places and draw the same frames. It saves screenshots of a zombie coming round the corner, arriving, and the whole map with the sight overlay.

## In plain English

Until now every monster has stood still, playing its idle animation forever, because the code behind "look around" did nothing. This lesson gives them two senses and a pair of legs. **Hearing:** when you fire, the noise floods out from your room into every room joined to it by an open doorway, like water poured on the floor, and every monster in a flooded room now knows where you are. Special "sound-blocking" lines let the noise through one of them but not two. **Sight:** a sleeping monster checks, every few tics, whether you're in front of it and in its line of sight (last lesson's check). **Legs:** an awake monster doesn't plan a route. It takes a few steps in one of eight compass directions that points roughly at you, and if it bumps into something it tries the next best direction, then any direction. That's all, and it's enough to make them feel as if they're hunting you.

## Key concepts

- **`A_Look`**: the action in every monster's idle states. It wakes the monster if its room has heard a noise, or if it can see a player in front of it (or right behind it, within 64 units).
- **`P_LookForPlayers`**: the "is a player visible?" half, with the 180° sight cone and the `lastlook` round-robin over the four player slots.
- **Ambush (deaf) monsters**: `MF_AMBUSH`, set by the map. A noise alone doesn't wake them; they must also see you.
- **Sound propagation (`P_NoiseAlert`, `P_RecursiveSound`)**: a flood fill over sectors through two-sided lines that aren't shut, remembering the shooter as each sector's `soundtarget`. One `ML_SOUNDBLOCK` line lets the noise past; a second one stops it.
- **`A_Chase`**: the action in every monster's walk states. Turn 45° towards the way it's going, re-target if the target is gone, then step.
- **`movedir` and `movecount`**: one of eight compass directions (or none), and how many more steps before it picks again.
- **`P_NewChaseDir`**: pick a direction: the diagonal straight at the target, then the two axes (the bigger one first, mostly), then the old direction, then every direction in a random sweep, and turning right round only as a last resort.
- **`P_Move` / `P_TryWalk`**: one step of `speed` units in `movedir`. A blocked step may open a door instead; a floating monster rises or sinks to clear a ledge.
- **`reactiontime`**: counted down each chase tic; the first attack waits for it (attacks are Lesson 46).

## The problem

Dozens of monsters each needed a brain that cost almost nothing per tic on a 386: no pathfinding, no graph search, no floats. Id's answer was a handful of cheap rules. Hearing is a flood fill over sectors that runs once per shot, not once per monster per tic. Sight is the REJECT table plus the BSP walk from Lesson 44. Moving is one `P_TryMove` call a tic in a direction picked from a fixed list of eight, re-picked only every 0–15 steps or when blocked. Every choice that looks random is a roll from the deterministic RNG table, so demos replay exactly.

## The idea

```mermaid
stateDiagram-v2
  [*] --> Spawn: map loads
  Spawn --> Spawn: A_Look: no sound target,<br/>no player in view
  Spawn --> See: A_Look: room heard a shot<br/>(not ambush), or player seen
  See --> See: A_Chase: turn, step,<br/>maybe new direction
  See --> Spawn: A_Chase: target gone and<br/>no other player in view
  note right of See
    Attacks (melee / missile) branch off here
    in Lesson 46
  end note
```

```mermaid
flowchart TD
  F["player fires<br/>(P_FireWeapon)"] --> N["noiseAlert(player, player)<br/>validcount++"]
  N --> R["recursiveSound(sector, blocks = 0)"]
  R --> V{"already flooded with<br/>≤ this many blocks?"}
  V -- yes --> STOP["return"]
  V -- no --> MARK["sector.soundtarget = player<br/>soundtraversed = blocks + 1"]
  MARK --> L["each two-sided line of the sector"]
  L --> O{"opening shut?<br/>(openrange ≤ 0)"}
  O -- yes --> L
  O -- no --> SB{"ML_SOUNDBLOCK?"}
  SB -- no --> R2["recursiveSound(other side, blocks)"]
  SB -- "yes, blocks = 0" --> R3["recursiveSound(other side, 1)"]
  SB -- "yes, blocks = 1" --> L
```

```mermaid
flowchart TD
  S["newChaseDir(actor)"] --> D["dx, dy to target<br/>d1 = E/W (or none within 10)<br/>d2 = N/S (or none within 10)"]
  D --> DIAG{"both set?"}
  DIAG -- yes --> TD["try the diagonal<br/>(unless it's a turnaround)"]
  TD -- moved --> DONE["done"]
  TD -- blocked --> SW
  DIAG -- no --> SW["swap d1, d2 if P_Random > 200<br/>or |dy| > |dx|"]
  SW --> A1["try d1, then d2<br/>(not a turnaround)"]
  A1 -- moved --> DONE
  A1 -- blocked --> OLD["try the old direction"]
  OLD -- moved --> DONE
  OLD -- blocked --> SWEEP["P_Random & 1: sweep E→SE or SE→E<br/>(skipping the turnaround)"]
  SWEEP -- moved --> DONE
  SWEEP -- blocked --> TA["try the turnaround"]
  TA -- moved --> DONE
  TA -- blocked --> NODIR["movedir = DI_NODIR"]
```

The eight directions and their step vectors (`xspeed`/`yspeed`, × the monster's `speed`):

```
        NW(3)  N(2)  NE(1)          47000 ≈ FRACUNIT × 0.717 (≈ 1/√2)
           ╲    │    ╱
   W(4) ────  ●  ──── E(0)          DI_NODIR = 8
           ╱    │    ╲
        SW(5)  S(6)  SE(7)
```

## Plan

- [x] Hearing: `noiseAlert` / `recursiveSound` (sector `soundtarget`, shut doors, one sound-blocking line passes, two don't); firing a weapon makes the noise
- [x] Looking: `lookForPlayers` + `A_Look` (sound target, ambush, the 180° cone with the 64-unit "right behind you", `lastlook`, the see-sound roll)
- [x] Stepping: `move` / `tryWalk` (eight step vectors × speed, `ML_BLOCKMONSTERS`, a blocked step opens a door, floaters rise and sink)
- [x] Choosing: `newChaseDir` (diagonal, the axes and the swap roll, old direction, the random sweep, turnaround last)
- [x] `A_Chase` + `A_FaceTarget` in the action registry; a printed chase table on a synthetic map
- [x] Real WAD: firing in MAP01 wakes monsters that chase around a corner; e2e spec, hash and screenshots

## What we built

### `src/core/sim/enemy.ts` (tests: `enemy.test.ts`, `enemy.table.test.ts`)

The monster brain: the code behind the `A_Look` and `A_Chase` names that every monster's idle and walking states have carried since Lesson 36.

**`noiseAlert(level, target, emitter)` / `recursiveSound`** (`P_NoiseAlert`, `P_RecursiveSound`): the ears. A flood fill over sectors, run once per shot. It goes through every two-sided line whose opening isn't shut, and marks each sector with who made the noise:

```ts
if (sec.validcount === level.validcount && sec.soundtraversed <= soundblocks + 1) return; // already flooded
sec.validcount = level.validcount;
sec.soundtraversed = soundblocks + 1;
sec.soundtarget = soundtarget;
...
if (!opening || opening.openrange <= 0) continue; // closed door
if (check.flags & ML_SOUNDBLOCK) { if (!soundblocks) recursiveSound(level, other, 1, soundtarget); }
else recursiveSound(level, other, soundblocks, soundtarget);
```

`validcount` (shared with collision and sight) stops it going round in circles. `soundtraversed` lets a cheaper path (fewer sound-blocking lines) re-flood a sector reached the expensive way. `Sector` gains `soundtarget`, `soundtraversed` and `validcount`.

**`lookForPlayers(world, actor, allaround)`** (`P_LookForPlayers`): the eyes. It goes round the four player slots from `lastlook`. A player counts if alive and in sight (Lesson 44's `checkSight`), and, unless `allaround`, in the half-circle in front or within MELEERANGE behind. Vanilla's stop-slot quirk is kept (see Gotchas).

**`A_Look(actor)`** (`A_Look`): ears first. A shootable `soundtarget` in its sector wakes a normal monster at once; an ambush (deaf) monster wakes only if it can see the shooter too. Then eyes. Awake, it rolls P_Random for its see sound if that comes in a set ("posit1–3", "bgsit1–2"), and goes to its see state, whose `A_Chase` runs straight away.

**`move(actor)` / `tryWalk(actor)`** (`P_Move`, `P_TryWalk`): the legs. One step is `speed × (xspeed, yspeed)[movedir]` (47000 ≈ 65536/√2 on diagonals), placed with `attemptMove` like a teleport, not pushed with momentum. A blocked step:

```ts
if (actor.flags & MF_FLOAT && tm.floatok) { /* rise or sink FLOATSPEED */ return true; }
if (!tm.spechit.length) return false;
actor.movedir = DI_NODIR;
for (let i = tm.spechit.length - 1; i >= 0; i--) if (level.useSpecialLine?.(actor, tm.spechit[i]!, 0)) good = true;
```

That's how monsters open doors: they walk into them. `tryWalk` adds a fresh `movecount = P_Random & 15` after a step that worked.

**`newChaseDir(actor)`** (`P_NewChaseDir`): picks the way to go. First the diagonal straight at the target, then the two axes (bigger first, but swapped one time in five by `P_Random > 200`), then the old direction, then a sweep of all eight (which way round is `P_Random & 1`). Turning right round comes last.

**`A_Chase(actor)`** (`A_Chase`, without attacks): count `reactiontime` down; turn 45° a call towards `movedir`; re-target (looking all round) or go back to sleep if the target's gone; skip a step after an attack (MF_JUSTATTACKED); step, re-choosing when `movecount` runs out or the step is blocked; then the active-sound roll, `P_Random < 3`.

**`A_FaceTarget(actor)`**: face the target, stop being an ambush monster, and miss by up to ±45° against MF_SHADOW. Only attack states use it, so it waits for Lesson 46 to be seen.

**`monsterStatus(thinkers)`** (not vanilla): every living monster's type, position, state and whether it's awake, for the debug hook and the e2e spec.

The printed walk (`enemy.table.test.ts`): a zombie at the west end of a four-room corridor, the player firing from the east end, a barrel in the way:

```
tic  state        dir      x      y  movecount facing
  1  S_POSS_STND  E    32.0   64.0    0  180°
 10  S_POSS_RUN1  E    40.0   64.0    1  225°     ← woken on its first look frame; the walk steps at once
 14  S_POSS_RUN2  E    48.0   64.0    0  270°     ← turning 45° a step to face its way
 18  S_POSS_RUN3  E    56.0   64.0    8  315°
 22  S_POSS_RUN4  E    64.0   64.0    7    0°
 26  S_POSS_RUN5  S    64.0   56.0   10    0°     ← the barrel: east is blocked, so it tries other ways
 ...
 42  S_POSS_RUN1  S    64.0   24.0    6  270°
 46  S_POSS_RUN2  NE   69.7   29.7   10  270°     ← clear of the barrel: back towards the player
 50  S_POSS_RUN3  E    77.7   29.7    0  315°
 ...
102  S_POSS_RUN8  E   181.7   29.7    1    0°
106  S_POSS_RUN1  NE  187.5   35.5   12    0°
110  S_POSS_RUN2  N   187.5   43.5   12   45°     ← within 10 units of the player's x: straight north
```

### `src/core/sim/mobjMove.ts`: floaters drift to their target's height (tests: `mobjMove.test.ts`)

`zMovement` gains `P_ZMovement`'s float block. A floating monster (MF_FLOAT) with a target, not busy clearing a step (MF_INFLOAT), rises or sinks `FLOATSPEED` (4, moved here) once it's closer across the map than 3× the height between them. `MF_INFLOAT` is new in `mobjFlags.ts`.

### `src/core/sim/map.ts`: what monsters need from `P_TryMove` (tests: `enemy.test.ts`)

- `ML_BLOCKMONSTERS` lines stop everything but players and missiles.
- MF_FLOAT things may hang over a drop, as MF_DROPOFF things do.
- `attemptMove` returns `floatok`, `floorz` and `spechit` (vanilla's globals) for `move`.

### Wiring: `Mobj`, `Level`, `spawn.ts`, `actions.ts`, `weapons.ts`

- **`Mobj`** gains `movedir` (0, east: vanilla's zeroed struct) and `movecount`.
- **`MobjWorld`** (what a thing reaches through `mo.world`) now includes `players`, `playeringame` and `skill`. `AttackWorld`, `DamageWorld`, `CrushWorld`, `TeleportWorld` and `DoorWorld` build on it, since anything that spawns a mobj hands it the world.
- **`Level.useSpecialLine`** is a hook `newWorld` points at `useSpecialLine`, like `crossSpecialLine`: map code can't reach the movers' world.
- **`actions.ts`**: `A_Look`, `A_Chase` and `A_FaceTarget` are real.
- **`fireWeapon`** (`P_FireWeapon`) calls `noiseAlert(player.mo, player.mo)` on every press and refire.

### `-nomonsters`: `World.nomonsters`, `Game.nomonsters`, `?nomonsters=1`

Vanilla's `-nomonsters` switch: `spawnMapThing` skips MF_COUNTKILL things and lost souls. It was added because Lesson 43b's splash spec stopped working once monsters walked: its rocket used to burst on a zombie that stood still. That spec now runs on a monster-free MAP01 from (800, −160) at 111°. Specs about map mechanics can use it to stay stable as monsters learn to fight (46) and kill (47).

### Shell and spec: `debugHook.ts`, `main.ts`; `e2e/chase.spec.ts`

The hook gains `monsters()` (`monsterStatus`). The spec runs one script in Node and in the browser:
1. The player stands at (1680, −80), where no monster can see them, and fires east on tic 20.
2. On tic 30, with the bullet gone, they turn west.
3. At tics 20, 250 and 350 it checks that both have the same monsters list and frame hash.

```
monster       before          after (tic 350)
MT_POSSESSED  (1024, 328) → (1533, 76)  S_POSS_RUN2  awake
MT_POSSESSED  (832, 240) → (1193, -209)  S_POSS_RUN3  awake
MT_POSSESSED  (1232, 192) → (1557, -82)  S_POSS_RUN1  awake
```

A fourth zombie, at (1392, −160), heard the shot too. It's an ambush monster that can't see the player, so it stays asleep with its `target` set.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` a quarter of monsters miss their first look.** `lookForPlayers` tests "is this the stop slot?" before looking at the player in it. With one player, a monster whose `lastlook` (rolled at spawn) is 1 walks round to slot 0 and finds that's the stop slot (1 − 1), so it gives up without looking. Its next look works.
- **Noise is the trigger press, not the bullet.** `P_FireWeapon` floods the noise as the attack starts, before the shot (a pistol's bullet leaves 4 tics later). The fist makes as much noise as the BFG, and every refire floods again.
- **Ambush monsters still take a target.** A deaf monster that hears you sets `target` but stays asleep unless it can see you. Its next look starts from that target.
- **One sound-blocking line muffles nothing.** It takes two in a row to stop a noise. A noise that has crossed one blocker can be beaten into a sector by a cheaper path later in the same flood, which then carries it on past a second blocker.
- **Monsters don't pathfind.** They aim at you along eight directions and fall back on anything that moves. Behind a ledge or a window they dither back and forth for ever: in the MAP01 scene, two zombies to the north-west hover 200–350 units away and never find a way round.
- **They never turn straight round unless forced.** The opposite of the last direction is tried last, which is why a blocked monster seems to feel its way along a wall rather than bouncing off it.
- **Facing lags the walk.** A walking monster's angle snaps to a multiple of 45° and turns 45° a step towards `movedir`, so a zombie that changes direction shows the turn over a few frames (the table's facing column).
- **Steps aren't momentum.** `move` puts the monster straight at the new spot. Nothing slides along walls and there's no friction, so a blocked step is all or nothing, and walking down a step snaps its feet to the floor (`z = floorz`).
- **A new mobj walks east.** Vanilla zeroes the struct, and DI_EAST is 0, so `movedir` starts east, not "none". The first `newChaseDir` treats west as a turnaround.
- **Dice rolled with nothing to show.** The see-sound pick (for monsters with a set of see sounds) and the active-sound roll (`P_Random < 3`, every chase call) happen with sound not built (Lesson 53). Skipping them would shift every later roll.
- **Earlier screenshots moved.** Monsters that see or hear the player now walk about in later scenes. `42b-barrel.png`, `40c-blue-door-open.png` and `43c-gun-door-opening.png` were regenerated (their specs still compare Node with the browser); `43b-barrels-*.png` come from the re-scripted, monster-free splash scene.
- **Not built yet:** attacks in `A_Chase` (melee and missile checks, Lesson 46), `threshold` and in-fight re-targeting (46), the netgame re-look, `fastparm`, nightmare respawn.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/enemy.ts#noiseAlert` | `P_NoiseAlert` (p_enemy.c) |
| `src/core/sim/enemy.ts#recursiveSound` | `P_RecursiveSound` (p_enemy.c) |
| `src/core/sim/enemy.ts#lookForPlayers` | `P_LookForPlayers` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_Look` | `A_Look` (p_enemy.c) |
| `src/core/sim/enemy.ts#move` | `P_Move` (p_enemy.c) |
| `src/core/sim/enemy.ts#tryWalk` | `P_TryWalk` (p_enemy.c) |
| `src/core/sim/enemy.ts#newChaseDir` | `P_NewChaseDir` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_Chase` | `A_Chase` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_FaceTarget` | `A_FaceTarget` (p_enemy.c) |
| `src/core/sim/enemy.ts#monsterStatus` | (debug only) |
| `src/core/sim/mobjMove.ts#zMovement` float block, `FLOATSPEED` | `P_ZMovement` (p_mobj.c), `FLOATSPEED` (p_local.h) |
| `src/core/sim/map.ts#checkLineAgainstBox` `ML_BLOCKMONSTERS`; `attemptMove` `floatok`/`spechit` | `PIT_CheckLine`, `P_TryMove` (p_map.c) |
| `src/core/sim/weapons.ts#fireWeapon` noise | `P_FireWeapon` (p_pspr.c) |
| `src/core/sim/spawn.ts` `World.nomonsters`; `Game.nomonsters` | `nomonsters` (d_main.c), `P_SpawnMapThing` (p_mobj.c) |

## Try it

```sh
npm test -- src/core/sim/enemy.test.ts       # hearing, looking, stepping, choosing, chasing
npm test -- src/core/sim/enemy.table.test.ts # the printed walk round the barrel
npm run test:e2e -- chase                    # MAP01: one shot, Node vs browser, screenshots
```

In the browser (`npm run dev`, V for the 3D view), open the console:

```js
__mcpDoom.setPlayer(1680, -80, 0)   // the spec's spot, facing east
// unpause, Ctrl once to fire, then turn round (←) and wait about 7 seconds
__mcpDoom.monsters().filter((m) => m.awake)
```

Or play: walk into view of a zombie, or fire anywhere, and they come. `?nomonsters=1` gives you the map to yourself.

Tic 250: the nearest zombie turns the corner at the far end, a speck by the pillar on the right:

![A zombie turning the far corner](img/45-chase-corner.png)

Tic 350: it has walked up to the player (no attacks yet, Lesson 46):

![The zombie in front of the player](img/45-chase-close.png)

The whole map with Lesson 44's sight overlay: the short green line by the player is the zombie that has come into view; every red line is a monster that can't see the player:

![MAP01 with the sight overlay at tic 351](img/45-chase-automap.png)

## Quiz (optional)

1. You fire in a room joined to the next by a door that's shut, and to another by an open window with a sound-blocking line on it. Which rooms hear the shot, and what if the window room has a second sound-blocking line on its far side?
   <details><summary>Answer</summary>The shut door has no opening (`openrange <= 0`), so the room behind it hears nothing. The window room hears it: one sound-blocking line lets the noise through, with `soundblocks` now 1. A second blocking line beyond stops it, because a noise that has crossed one can't cross another. Unless a different path without blockers reaches that far room, it stays quiet.</details>
2. Why does the noise flood happen once per shot, rather than each monster checking whether it can hear the player every tic?
   <details><summary>Answer</summary>Cost. One flood over the sectors (each visited once thanks to `validcount`) leaves the answer in every sector's `soundtarget`, and each monster's `A_Look` only reads its own sector: one pointer. Dozens of monsters each tracing paths to the player every tic would have been far too slow on a 386.</details>
3. A zombie is walking west. The player is due east of it, and the way north is blocked. What does `newChaseDir` try, in order, and when would the zombie actually turn round?
   <details><summary>Answer</summary>There's no diagonal (the player is within 10 units on y). East is the turnaround, so it's struck out, and with no y-axis direction it falls back to the old direction, west, and keeps walking away. Only if west is blocked too does it sweep all the directions except east (in a random order), and east comes last of all. That reluctance to reverse is what makes monsters follow walls instead of bouncing.</details>
4. The see sound and the 3-in-256 mutter aren't played yet, so why does our code still call `P_Random` for them?
   <details><summary>Answer</summary>Every roll moves the shared table index. Skip one and every later roll in the game shifts: damage, chase directions, pain chances. The sim would then drift from vanilla's and demos (Lesson 57) would desync. The roll is part of the behaviour even when its result is thrown away.</details>
5. What would go wrong if `move` pushed monsters with momentum, as the player is moved, instead of placing them at the next spot?
   <details><summary>Answer</summary>Friction, sliding along walls and momentum carried between tics would make each step's outcome depend on the last, so a blocked step couldn't be answered by "pick another direction now". Monsters would also skid into corners and need sliding code. Placing them directly makes a step a simple yes or no, which is what `newChaseDir`'s list of fallbacks relies on. (Monsters still have momentum for being pushed: kickback from damage.)</details>

## Further reading

- linuxdoom-1.10 `p_enemy.c`: everything in this lesson, top to bottom.
- Doom Wiki: [Monster behavior](https://doomwiki.org/wiki/Monster_behavior), [Sound propagation](https://doomwiki.org/wiki/Sound_propagation), [Ambush](https://doomwiki.org/wiki/Ambush).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the chapter on the playsim's AI.

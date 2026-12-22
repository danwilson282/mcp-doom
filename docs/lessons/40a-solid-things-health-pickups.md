# Lesson 40a: Touching things: solid things & health pickups

**Goal:** Things now get in your way, and walking over health and armour picks them up, with a gold flash, tracked in player state.
**Branch:** lesson/40a-solid-things-health-pickups · **Date:** 2026-12-22

## Observable outcome

In the browser (`npm run dev`, Freedoom2 MAP01), walk into the row of armour bonuses in the narrow strip south-west of the start (x = −192, y = −928 to −1120): each one vanishes, the tic overlay's `armour` and `items` go up, and the screen flashes gold for a few tics. Barrels, lamps and monsters now stop you instead of letting you walk through them. An e2e spec (`npm run test:e2e -- pickups`) walks the player west into the first two bonuses (it touches both at once), checks the stats, the overlay and the bonus palette, and saves a screenshot of the flash.

## In plain English

Until now the player has been a ghost as far as other things go: walls stop you, but you walk straight through barrels, monsters and the medikit on the floor. This lesson teaches the movement code to look at the *things* near where you're stepping, not just the walls. A solid thing (a barrel, a lamp, a monster) is a post you can't walk into, however tall or short it looks. A pickup (a medikit, a suit of armour) is something you collect just by bumping it: it disappears, your health or armour goes up, and the screen briefly tints gold, like a shop's till going "ding". An item you don't need (a stimpack when you're at full health) stays on the floor for later. To make all that mean something, the player now has a record of their stats: health, armour, items found.

## Key concepts

- **`PIT_CheckThing`**: the "is a thing in the way?" test that every move runs, alongside the wall test. Two things collide if their square boxes overlap; height doesn't matter (things are infinitely tall to each other in this engine).
- **Solid vs special**: `MF_SOLID` things block; `MF_SPECIAL` things are *touched*. A thing can be both (rare), in which case it's touched *and* blocks.
- **`MF_PICKUP`**: only things with this flag (the player) collect specials. A monster walking over a medikit leaves it.
- **`P_TouchSpecialThing`**: decides what touching an item does, by the item's *sprite* (its picture's name: `STIM`, `ARM1`, `SOUL`…), not its type.
- **Player stats**: `health` (kept on both the player and the body), `armorpoints` and `armortype` (1 green, 2 blue), `itemcount`.
- **`bonuscount`**: set to 6 by every pickup and counted down each tic; while it's above 0, the status bar picks a gold-tinted palette (`ST_doPaletteStuff`).

## The problem

The 1993 engine checks collisions dozens of times a tic on a 386, so it can't afford to test every thing in the level against every move. It reuses the blockmap from Lesson 10: each 128×128 block keeps a list of the things whose centre is in it, so a move only looks at a handful of nearby things. Heights cost extra maths, so there are none: a thing is an infinitely tall square post, and a player can't jump over a barrel. And instead of an event system for pickups (no callbacks, no scripting), the touch is just a function call from deep inside the collision check, with one big `switch` on the item's sprite.

## The idea

Where a pickup happens, inside a move:

```mermaid
sequenceDiagram
  participant M as xyMovement
  participant T as tryMove
  participant C as checkPosition
  participant K as checkThing (PIT_CheckThing)
  participant S as touchSpecialThing
  M->>T: step to (x, y)
  T->>C: does the box fit there?
  loop each thing in the blocks the box covers
    C->>K: thing
    alt boxes don't overlap, or it's the mover
      K-->>C: keep going
    else special, and the mover has MF_PICKUP
      K->>S: special, toucher
      S->>S: give health/armour, itemcount, bonuscount += 6, remove it
      K-->>C: blocked only if it's also solid
    else solid
      K-->>C: blocked: stop
    end
  end
  C->>C: then the lines (PIT_CheckLine), as before
  C-->>T: heights, or blocked
```

The player's stats and how they change:

```mermaid
classDiagram
  class Player {
    health: 0..200
    armorpoints: 0..200
    armortype: 0 none, 1 green, 2 blue
    itemcount
    bonuscount
  }
  class Mobj {
    health
  }
  Player --> Mobj : mo (body), health mirrored
  note for Player "stimpack, medikit: giveBody, up to 100\nhealth bonus, soulsphere: up to 200\nmegasphere: health 200 + blue armour\ngreen/blue armour: giveArmor 100/200\narmour bonus: +1 up to 200"
```

## Plan

- [x] 1. Solid things block: `checkPosition` takes the moving thing and tests the things in its blocks first (`PIT_CheckThing`): overlap by `blockdist`, skip itself, solid blocks.
- [x] 2. Touching: a special thing touched by an `MF_PICKUP` mover calls the level's `touchSpecialThing` hook, and blocks only if it is also solid.
- [x] 3. Player stats and `touchSpecialThing` for health and armour (`giveBody`, `giveArmor`, bonuses, soulsphere, megasphere), the height window, item count, `bonuscount`, removal; damage keeps the player's health in step.
- [x] 4. `bonuscount` counts down in `playerThink`; `playerPalette` picks the bonus palette.
- [x] 5. The shell: palette follows the player, health/armour/items in the overlay and debug hook; e2e spec and screenshot.

## What we built

### `src/core/sim/map.ts`: things in the way (`map.test.ts`)

The collision check now asks "is a *thing* there?" before "is a *wall* there?".

- `checkPosition(level, thing, x, y)` takes the mover itself, not a radius, as vanilla's `P_CheckPosition(thing, x, y)` does: it needs to skip the mover and to know whether it picks things up. `tryMove` and `thingHeightClip` pass the thing.
- The thing search widens the box by `MAXRADIUS` before turning it into blocks, because a thing is filed under its centre only:

  ```ts
  let xl = ((tmbbox[BOXLEFT] - bmaporgx - MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  ...
  if (!blockThingsIterator(level, bx, by, checkOne)) return [false, found];
  ```

  The lines are searched afterwards with the un-widened box (a line is listed in every block it passes through).
- `checkThing` is our `PIT_CheckThing`: skip anything not solid, special or shootable; two boxes collide when the centres are closer than `blockdist` (the radii added) on both axes; never yourself; a special is touched by an `MF_PICKUP` mover and blocks only if it's also solid:

  ```ts
  if (other.flags & MF_SPECIAL) {
    const solid = other.flags & MF_SOLID;
    if (thing.flags & MF_PICKUP) level.touchSpecialThing?.(other, thing);
    return !solid;
  }
  return !(other.flags & MF_SOLID);
  ```

### `src/core/map/Level.ts`: the `touchSpecialThing` hook

Like `crossSpecialLine`: the low-level collision code calls through the level, and `newWorld` (`spawn.ts`) points it at the pickup code. A bare level (as in most map tests) touches nothing.

### `src/core/sim/player.ts`: the player's stats (`player.test.ts`, `spawn.test.ts`)

The player record gains `health`, `armorpoints`, `armortype`, `bonuscount` and `itemcount`. `newPlayer(mo)` (the resets of `G_PlayerReborn` plus `P_SpawnPlayer`'s linking) builds a fresh player at `MAXHEALTH` (100) with the body's health set to match; `spawnPlayer` and the test helper `playerAt` both use it, so they can't drift apart. `playerThink` ends by counting the flash down (`if (player.bonuscount) player.bonuscount--`). `playerStats` is a plain-data snapshot for the debug hook (and, later, an agent's observation).

### `src/core/sim/interaction.ts`: what touching does (`interaction.test.ts`)

`touchSpecialThing(special, toucher)` is our `P_TouchSpecialThing`, the health and armour rows:

1. Out of reach? An item more than the toucher's height above its feet, or more than 8 units below, isn't touched (`delta > toucher.height || delta < -8 * FRACUNIT`).
2. The dead pick up nothing.
3. A `switch` on the item's **sprite name** (`ARM1`, `ARM2`, `BON1`, `BON2`, `SOUL`, `MEGA`, `STIM`, `MEDI`). A rule that gives nothing returns early: the item stays.
4. Then: `itemcount++` if `MF_COUNTITEM`, `removeMobj`, and `bonuscount += BONUSADD` (6).

`giveBody` (stimpack 10, medikit 25: capped at 100, refused at 100+) and `giveArmor` (100 × type points, refused if you already have that many points, whatever the type). Ammo, weapons, keys and power-ups are listed in `NOT_BUILT` and do nothing yet; any other sprite throws, like vanilla's `I_Error`.

`damageMobj` now also takes the damage off `player.health` (stopping at 0), so the two health counts stay in step between slime and stimpacks.

### `src/core/ui/screenFlash.ts`: which palette (`screenFlash.test.ts`)

`playerPalette(player)` is the bonus part of `ST_doPaletteStuff`: `(bonuscount + 7) >> 3` steps into the four gold palettes (9–12), capped at the last; 0 with no flash. Core only *names* a palette; the framebuffer is untouched.

### The shell: `main.ts`, `ticOverlay.ts`, `debugHook.ts` (`ticOverlay.test.ts`, `e2e/pickups.spec.ts`)

After each tic, `followFlash` switches to the palette the player's flash asks for, but only when that changes (as vanilla calls `I_SetPalette` only on a change), so the `[`/`]` keys still work between flashes. The tic overlay gains `health    100   armour 2   items 2/32`, and the debug hook a `stats()` call.

## Gotchas & vanilla quirks

- **Things are infinitely tall to each other.** `PIT_CheckThing` never looks at z: a thing floating 100 units up still blocks you. (Only the pickup's reach check uses heights.)
- **Things before lines, and a block stops everything.** If a thing blocks, the check returns before testing any line. `thingHeightClip` (lifts, crushers) ignores "blocked" and reads the heights anyway, so a thing wedged against another sees only its own sector's floor and ceiling, not the higher floor of a ledge it straddles.
- **The touch counts even if the move fails.** It happens during the position check, before the step and ceiling tests in `tryMove`, so bumping an item through a gap you can't fit is enough.
- **A pickup can remove things mid-walk.** The block list is being walked when the item is removed. That works because `unsetThingPosition` leaves the removed thing's own `bnext` alone, so the loop moves on to the next thing.
- **Two health counts.** `player.health` stops at 0 and is what the status bar shows; `mo.health` can go negative (how hard you were hit decides gibbing). Every pickup writes both.
- **`giveArmor` compares points, not type.** Green armour is refused over 100 points of blue, but taken over 99 points of it, which swaps you down to green.
- **VANILLA QUIRK: the medikit message can never show.** "Picked up a medikit that you REALLY need!" is chosen by `health < 25` *after* the 25 are added: even from 0 that's 25. (The messages themselves are Lesson 49.)
- **VANILLA QUIRK: palette 9 is never shown.** `(bonuscount + 7) >> 3` rounds up, so any flash is at least one step in: one pickup (6 tics) shows palette 10. The faintest gold palette is in every IWAD and never used.
- **Two at once.** The armour bonuses in MAP01 are 32 units apart and a player reaches 36 (16 + 20) from their centre, so walking along the row's end touches two in one check: `bonuscount` 12, palette 11.
- **The megasphere is Doom II only** in vanilla (`gamemode != commercial` leaves it alone). We don't track the game mode yet, so ours always gives it.
- **Armour doesn't protect you yet.** It's counted and shown, but soaking up damage is Lesson 47.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/map.ts#checkPosition` | `P_CheckPosition` (p_map.c) |
| `src/core/sim/map.ts#checkThing` | `PIT_CheckThing` (p_map.c) |
| `src/core/sim/interaction.ts#touchSpecialThing` | `P_TouchSpecialThing` (p_inter.c) |
| `src/core/sim/interaction.ts#giveBody` | `P_GiveBody` (p_inter.c) |
| `src/core/sim/interaction.ts#giveArmor` | `P_GiveArmor` (p_inter.c) |
| `src/core/sim/interaction.ts#damageMobj` (player health) | `P_DamageMobj` (p_inter.c), the `player->health` lines |
| `src/core/sim/player.ts#newPlayer` | `G_PlayerReborn` (g_game.c) + `P_SpawnPlayer` (p_mobj.c) |
| `src/core/sim/player.ts#playerThink` (flash countdown) | `P_PlayerThink` (p_user.c), the counters |
| `src/core/map/Level.ts#touchSpecialThing` | the call from `PIT_CheckThing` to `P_TouchSpecialThing` |
| `src/core/ui/screenFlash.ts#playerPalette` | `ST_doPaletteStuff` (st_stuff.c), the bonus part |
| `src/platform/browser/main.ts#followFlash` | `ST_doPaletteStuff` → `I_SetPalette` (i_video.c) |

## Try it

```sh
npm run dev               # Freedoom2 MAP01: walk south-west into the armour row, or bump a barrel
npm run test:e2e -- pickups
npm test -- src/core/sim/interaction.test.ts src/core/ui/screenFlash.test.ts
```

The walk the e2e spec makes, simulated in Node (from (−120, −928) facing west, forward held for 8 tics):

```
tic  x       armour items bonus palette
 10  -154.0  0      0     0     0
 11  -157.1  2      2     12    11     ← both bonuses touched in one check
 12  -159.8  2      2     11    11
 15  -166.7  2      2     8     10
 22  -176.6  2      2     1     10
 23  -177.6  2      2     0     0      ← flash over
```

The moment of the pickup, through the second gold palette (11):

![The screen through the bonus palette, the tic both armour bonuses are picked up](img/40a-bonus-flash.png)

Twelve tics later, the flash over (palette 0):

![The same corridor after the flash, through the normal palette](img/40a-after-flash.png)

## Quiz (optional)

1. A barrel stands on a 64-unit-high ledge, and you walk along the floor below it. Your box overlaps the barrel's box. What happens, and why did the 1993 engine accept that?
   <details><summary>Answer</summary>You're blocked: `PIT_CheckThing` never compares heights, so to each other things are infinitely tall posts. Testing z ranges for every nearby thing on every move cost time a 386 didn't have, and the levels were designed around it. (The pickup reach check is the one place heights matter.)</details>

2. Why does the thing search widen the box by `MAXRADIUS` when the line search doesn't?
   <details><summary>Answer</summary>A thing is filed only in the block under its centre, but its box can reach up to 32 units into the neighbouring block. Without widening, a mover whose box is entirely in block A would miss a thing filed in block B whose box pokes into A. A line is listed in every block it passes through, so the plain box finds it.</details>

3. You're at 100 health and walk over a stimpack, then over a health bonus. What happens to each, and to the gold flash?
   <details><summary>Answer</summary>The stimpack is refused (`giveBody` returns false at 100 or more): it stays on the floor, no flash, no item count. The health bonus always works (it can take you to 200): health 101, it's removed, `bonuscount` goes up by 6 and, since it has `MF_COUNTITEM`, `itemcount` goes up.</details>

4. What would go wrong if `checkThing` read `other.flags & MF_SOLID` *after* calling `touchSpecialThing` instead of before? And if the block-list walk didn't survive the item being removed?
   <details><summary>Answer</summary>Today nothing visible, because removal doesn't clear the flags. But the order says what's meant: decide from the thing as it was when touched, since the touch may change or remove it. If the walk didn't survive removal (say `unsetThingPosition` cleared `bnext`), picking up the first of two overlapping items would end the loop, and the second wouldn't be touched (or a solid thing behind it wouldn't block) until the next move.</details>

5. Why does core return a palette *number* rather than recolouring the framebuffer for the flash?
   <details><summary>Answer</summary>On VGA, changing the 256-colour palette is one small upload (`I_SetPalette`) that tints the whole screen at no cost per pixel. Keeping that split means the framebuffer (palette indices) is the same with or without a flash, so framebuffer hashes stay deterministic and comparable, and a headless runner or agent can read the flash as a single number.</details>

## Further reading

- linuxdoom-1.10 `p_map.c` (`PIT_CheckThing`, `P_CheckPosition`) and `p_inter.c` (`P_TouchSpecialThing`).
- Doom Wiki: "Thing", "Health", "Armor", "Bonus", "Megasphere", "Soulsphere", "Infinitely tall".
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter (collision and the blockmap).

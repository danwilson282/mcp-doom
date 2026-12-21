# Lesson 35b: The player becomes a mobj

**Goal:** The player is a map object like any other, moved by the mobj thinker.
**Branch:** lesson/35b-the-player-becomes-a-mobj · **Date:** 2026-12-21

## Observable outcome

Walking the player through MAP01 behaves exactly as before: every e2e pin from Lessons 15–34 (automap walk, collision, wall slide, stairs) still holds. In the 3D view (<http://localhost:5173/?view=3d&mobjs=1>) the **N** overlay gains two lines: the sector the player's mobj is filed under and how many things share its list, and the same for its blockmap block. Walk down the stairs east of the start and both change. `e2e/playerMobj.spec.ts` checks this against core and saves `docs/lessons/img/35b-*.png`.

## In plain English

Until now the player was a special case: a hand-made record with its own copy of "where am I, how fast am I going", moved by its own code. Everything else on the map is a map object (mobj). This lesson splits the player in two, like a driver and a car: the **player** is the driver (what the keyboard says, where the eyes are, how the view bobs), and the **mobj** is the car (the body that has a position, bumps into walls and is filed in the room and grid-square lists). The car is now moved by the same code that will move every monster and fireball, once a tic, from the thinker list. If we didn't do this, every later lesson (monsters hitting the player, pickups, damage) would need two versions of everything.

## Key concepts

- **`player_t` vs the player's `mobj_t`:** the player holds what only a person has (the ticcmd, `viewz`, view height, bob); its `mo` is the body. The body points back with `mo.player`, which is how shared code asks "is this the player?".
- **`P_SpawnPlayer`:** the player starts are spawned *inside* the map-thing loop, in THINGS order, as an `MT_PLAYER` mobj, so they take their place in the thinker list and roll `P_Random` like every other spawn.
- **`P_Ticker`'s order:** first each player thinks (turn, thrust, eyes), then the thinker list runs, and the player's mobj is moved there, in its turn.
- **`P_MobjThinker`:** for any mobj with momentum, `P_XYMovement`; off the floor or moving vertically, `P_ZMovement`.
- **Relinking (`P_TryMove`):** a successful move unfiles the thing from its sector and block lists, changes x/y, and files it again, so the lists always match where things are.
- **Blocked non-players stop dead:** only a mobj with a player slides along walls; anything else hit by a wall loses its momentum.

## The problem

In 1993 there was no room for two movement systems. id wrote one `P_XYMovement` and one `P_TryMove` for everything that moves, and kept the few things only a human needs in a separate, small `player_t` (four of them, one per possible player, in a fixed global array). Shared code tells the cases apart with one pointer test, `if (mo->player)`. Collision, damage, pickups and monster targeting all work on `mobj_t`, so the player has to be one for any of them to see it.

## The idea

The driver and the car:

```mermaid
classDiagram
  class Player {
    mo: Mobj
    cmd: TicCmd
    viewz
    viewheight
    deltaviewheight
    bob
  }
  class Mobj {
    x, y, z, angle
    momx, momy, momz
    radius, height, flags
    floorz, ceilingz
    player: Player | null
    subsector, snext/sprev, bnext/bprev
    think()
  }
  Player --> Mobj : mo
  Mobj --> Player : player
```

One tic, `P_Ticker`:

```mermaid
sequenceDiagram
  participant G as Game.tick
  participant P as playerThink (P_PlayerThink)
  participant T as thinkers.run (P_RunThinkers)
  participant M as player's mobj (P_MobjThinker)
  participant X as xyMovement / tryMove
  G->>G: player.cmd = cmd
  G->>P: turn + thrust (P_MovePlayer), eyes (P_CalcHeight)
  G->>T: run every thinker in list order
  T->>M: think()
  M->>X: momentum? P_XYMovement
  X->>X: tryMove OK: unset, move, set (relink)
  X-->>M: blocked: player slides, others stop dead
  M->>M: off the floor? P_ZMovement
```

## Plan

- [x] `tryMove` takes a `Mobj` and relinks it (unset, move, set); `setThingPosition`/`unsetThingPosition` move to `map.ts` (p_maputl.c)
- [x] `xyMovement`/`zMovement` in `mobjMove.ts` work on any `Mobj`: players slide, others stop dead; friction reads `mo.player.cmd`
- [x] `Mobj.think` = `P_MobjThinker`; `Player` becomes `player_t` + `mo`; `spawnPlayer` = `P_SpawnPlayer` inside the map-thing loop
- [x] `Game.tick` = `P_Ticker`: players think, then the thinker list moves them; every old pin still holds
- [x] Shell and e2e: the player snapshot, `setPlayer` relinks, the overlay's player lines, `e2e/playerMobj.spec.ts` + screenshots

## What we built

### `src/core/sim/player.ts`: the driver (`player.test.ts`)

`Player` is now our `player_t`: only what a person has. Everything with a position moved to its `mo`.

```ts
export interface Player {
  mo: Mobj;          // the body: an MT_PLAYER mobj whose `player` is this
  cmd: TicCmd;       // this tic's input, copied in by Game.tick (G_Ticker)
  viewz: number;     // the eyes
  viewheight: number;
  deltaviewheight: number;
  bob: number;
}
```

- `thrust(player, angle, move)` and `movePlayer(player)` (`P_Thrust`, `P_MovePlayer`) push `player.mo`'s momentum. `movePlayer` now reads `player.cmd` as vanilla does, instead of taking the cmd as an argument.
- `playerThink(player, leveltime)` (`P_PlayerThink`) is only *turn, thrust, eyes*. It no longer moves anything: the body moves later in the tic, in its turn on the thinker list.
- `placePlayer(level, player, x, y, angle)`: the shell's debug teleport. It now refiles the body (`unsetThingPosition`, move, `setThingPosition`).
- `playerState(player)` → `PlayerState`: a plain snapshot (the body's x, y, z, angle, momentum, floor and ceiling, plus the eyes). A `Player` can't be copied as JSON any more, because its body is linked into the level's lists. The debug hook and e2e specs compare these snapshots, and it's the shape a future agent observation will want.

### `src/core/sim/mobjMove.ts`: one movement routine for everyone (`mobjMove.test.ts`)

`xyMovement` moved here from player.ts and now works on any `Mobj` (`P_XYMovement`). It does the same halving, the same quirks and the same friction, with two questions for `mo.player`:

```ts
if (!tryMove(level, mo, ptryx, ptryy)) {
  if (mo.player) slideMove(level, mo);   // players slide along walls
  else mo.momx = mo.momy = 0;            // everything else stops dead
}
…
const cmd = mo.player?.cmd;              // only a player can be holding a move key
if (/* below STOPSPEED */ && (!cmd || (cmd.forwardmove === 0 && cmd.sidemove === 0))) stop();
```

`zMovement(mo)` (`P_ZMovement`) finds the eyes through `mo.player`. `mobjThinker(mo)` (`P_MobjThinker`) runs `xyMovement` if there's momentum, then `zMovement` if the thing is off its floor or moving vertically. `MAXMOVE`, `FRICTION`, `STOPSPEED` and `GRAVITY` live here too.

### `src/core/sim/Mobj.ts`: the body

`Mobj` gained `player: Player | null` (vanilla's `mo->player`) and `level` (what its thinker moves it through, which vanilla reads from globals). Its `think()` is now `mobjThinker(this)`. So *every* mobj with momentum moves, not only the player. (Nothing else has momentum yet: monsters walk by stepping with `tryMove` directly (Lesson 45), and things get momentum from being hit, as knockback (Lesson 47), or as missiles (Lesson 43).)

### `src/core/sim/map.ts`: `tryMove` refiles (`map.test.ts`)

`setThingPosition`/`unsetThingPosition` moved here from spawn.ts (they're p_maputl.c). A successful `tryMove` now refiles the thing under its new spot, as `P_TryMove` does:

```ts
unsetThingPosition(level, thing);
thing.floorz = tm.floorz; thing.ceilingz = tm.ceilingz;
thing.x = x; thing.y = y;
setThingPosition(level, thing);
```

The `Mover`/`SlideMover` interfaces are gone: `tryMove` and `slideMove` take a `Mobj`, because only a mobj has the links to refile. `thingLinks(level, mo)` (not in vanilla) reports where a thing is filed, for the overlay.

### `src/core/sim/spawn.ts`: `spawnPlayer` (`spawn.test.ts`, `spawn.freedoom.test.ts`)

`spawnPlayer(world, mthing)` (`P_SpawnPlayer`) spawns an `MT_PLAYER` mobj (`MT_PLAYER_INFO`: PLAY A, 16 × 56, `MF_SOLID | MF_SHOOTABLE | MF_DROPOFF | MF_PICKUP | MF_NOTDMATCH`) on the floor at the start, snaps its facing to 45°, and joins it to a new `Player`. As in vanilla, `spawnMapThing` calls it from *inside* the THINGS loop when it meets a player start (outside deathmatch), so the body takes its THINGS place in the thinker list and rolls `P_Random` like any spawn. `World` gained `playeringame` (only player 1 so far) and `players`. `countMapThings` counts player 1's body, so the overlay's MOBJS still equals the thinker count.

### `src/core/game/Game.ts`: `P_Ticker`'s order (`Game.test.ts`)

`loadLevel` spawns everything through `spawnMapThings` and takes `world.players[0]`. It still throws if the map has no player 1 start. `tick` hands the player the cmd, lets it think, then runs the thinkers:

```ts
this.player.cmd = this.cmd;              // G_Ticker
playerThink(this.player, this.leveltime); // P_PlayerThink: turn, thrust, eyes
this.world.thinkers.run();               // P_RunThinkers: every mobj moves, the player's body in its turn
```

### The shell and the overlay

`debugViews.ts#drawMobjOverlay` takes an optional `player` (`ThingLinks`) and draws two more rows: `PLAYER: SECTOR n LIST k` and `BLOCK bx/by LIST k` (`BLOCK NONE` off the grid) (`debugViews.test.ts`). `main.ts` draws from `player.mo` at `player.viewz`, gives the automap `player.mo`, and passes `thingLinks` to the overlay. The debug hook's `player()` returns a `PlayerState`, `setPlayer` refiles the body, and the new `playerLinks()` returns `ThingLinks`.

### Tests elsewhere

- `test/helpers/thingAt.ts`: `thingAt(level, x, y, spec)` makes a linked player-sized mobj and `playerAt(...)` a whole `Player`, for movement tests with no world or thinker list.
- `test/helpers/spawnThings.ts`: `playerStart(level)` (where the start is, without spawning) replaces the render tests' use of `spawnPlayer(level)`. `withMapThings(level, skill, at)` moves the player's body to the camera `at`, as the shell's `setPlayer` does. Otherwise a Node-side frame drawn from elsewhere would show a player sprite standing at the start.
- Every e2e spec builds its Node-side frame that way and reads the player through `playerState`. `mobjs.spec` pins thinkers 116/116/122/129/129 (was 115…128) and no longer re-saves Lesson 35a's screenshots (the overlay has more rows now). New `e2e/playerMobj.spec.ts`.
- `player.freedoom.test.ts` (Lesson 34's stairs pin) now runs through a real `Game`, so the pin is checked through the thinker list.

## Gotchas & vanilla quirks

- **Every old pin held, bit for bit:** Lessons 32–34's 175-tic `Game` pin, Lesson 34's MAP01 stairs pin, the collision/slide/heights e2e walks, and Lessons 30–31's sprite hashes. That's the evidence the split changed *who* moves the player and not *how*. It works because nothing else moves yet. Once other things move (monsters from Lesson 45), the thinker order will matter.
- **The order inside a tic changed shape.** Thrust and eyes happen in `playerThink`, but the *move* happens when the thinker list reaches the body. A thing listed before the player in THINGS sees this tic's momentum but last tic's position (`Game.test.ts` pins this). Vanilla is the same, and demos depend on it.
- **VANILLA QUIRK: the player spawn rolls `P_Random`.** `P_SpawnPlayer` → `P_SpawnMobj` rolls for `lastlook` like any thing, in its THINGS place. Every thing after the start now gets a different roll than in Lesson 35a.
- **VANILLA QUIRK: a blocked non-player loses all momentum but the loop keeps going.** `xyMovement` zeroes `momx`/`momy` but carries on with its own `xmove`/`ymove`, so the second half of a split move is still tried. (Against a plain wall that half is blocked too, so it rarely shows.)
- **The player's own sprite isn't drawn because it stands at the eye.** Its body is in its sector's list like any thing; `R_ProjectSprite` drops it because its distance in front of the view is 0, under `MINZ`. Draw from anywhere else and you'd see the player standing there. That's why Node-side test frames must move the body to the camera (`withMapThings(..., at)`). A spec that forgot this would draw a PLAY sprite at the start.
- **A map with an unknown thing before the player start** now leaves no player (vanilla quits on it anyway); the shell shows the error. Before, the player was spawned first.
- **Not built:** `reactiontime` (a freshly teleported player can't move for a few tics), the run animation stopping with the player (needs states, Lesson 36), carrying a player between levels (`G_PlayerReborn`, Lesson 48), players 2–4 and their colour translations, deathmatch spawning, health on the body (Lesson 40), and things blocking things (`PIT_CheckThing`, Lesson 40).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/player.ts#Player` | `player_t` (d_player.h) |
| `src/core/sim/player.ts#spawnPlayer` | `P_SpawnPlayer` (p_mobj.c) |
| `src/core/sim/Mobj.ts#Mobj.think` / `Mobj.player` | the thinker function `P_MobjThinker`; `mobj_t.player` (p_mobj.h) |
| `src/core/sim/mobjMove.ts#xyMovement` | `P_XYMovement` (p_mobj.c) |
| `src/core/sim/map.ts#tryMove` | `P_TryMove` (p_map.c) |
| `src/core/sim/player.ts#playerThink` | `P_PlayerThink` (p_user.c) |
| `src/core/sim/player.ts#movePlayer` | `P_MovePlayer` (p_user.c) |
| `src/core/sim/mobjMove.ts#mobjThinker` | `P_MobjThinker` (p_mobj.c) |
| `src/core/sim/mobjMove.ts#zMovement` | `P_ZMovement` (p_mobj.c) |
| `src/core/sim/map.ts#setThingPosition` / `unsetThingPosition` | `P_SetThingPosition` / `P_UnsetThingPosition` (p_maputl.c) |
| `src/core/sim/mapThingInfo.ts#MT_PLAYER_INFO` | `mobjinfo[MT_PLAYER]` (info.c) |
| `src/core/sim/spawn.ts#World.players` / `playeringame` | `players[]`, `playeringame[]` (g_game.c) |
| `src/core/game/Game.ts#tick` | `G_Ticker` (copies the cmd) → `P_Ticker` (p_tick.c) |

## Try it

```sh
npm run dev   # http://localhost:5173/?view=3d&mobjs=1 : walk with the arrows, watch the overlay's PLAYER / BLOCK rows
npm test -- src/core/sim               # tryMove refiling, mobjMove, spawnPlayer, the old pins
npm run test:e2e -- e2e/playerMobj.spec.ts
```

Lesson 34's stairs, walking east from (−96, −128). The player's mobj changes sector list at each step and block list every 128 units (`e2e/playerMobj.spec.ts`):

```
tic  sector  in list  block   in list
0    0       3       1/13    1
16   8       1       1/13    1
20   8       1       2/13    1
29   9       1       2/13    1
37   9       1       3/13    1
41   10      1       3/13    1
```

At the top of the stairs: filed in sector 0's list with two other things, alone in block 1/13. The overlay's thinker count, 122, includes the player's body:

![MAP01 top of the stairs, the overlay showing sector 0 list 3, block 1/13](img/35b-stairs-top.png)

37 tics later, on the second step: now in sector 9's list, alone, and block 3/13:

![MAP01 halfway down the stairs, the overlay showing sector 9 list 1, block 3/13](img/35b-stairs-midway.png)

## Quiz (optional)

1. `xyMovement` is now shared by the player and every other thing. When a step is blocked, why does vanilla slide the player but stop a monster dead, and what does the code check to tell them apart?
   <details><summary>Answer</summary>It checks <code>mo.player</code>: only a mobj with a player attached slides. Sliding is a comfort for a human steering with a keyboard: catching a corner and stopping dead feels sticky. Monsters don't walk by momentum at all: their AI steps them with <code>P_TryMove</code> and picks a new direction when a step fails (Lesson 45). A monster with momentum has been knocked back by damage, and stopping it at the wall is fine. Skipping the three traces of <code>P_SlideMove</code> for those saves CPU on a 386. One pointer test keeps one routine for everyone.</details>
2. A barrel is listed in THINGS before the player 1 start. During a tic in which the player is walking, what does the barrel's thinker see of the player, and why?
   <details><summary>Answer</summary>It sees this tic's new momentum (from <code>playerThink</code>'s thrust, which runs before the thinker list) but last tic's position. The player's body moves only when the thinker list reaches it, and it comes after the barrel because it was spawned in THINGS order. Vanilla behaves the same, and a demo depends on that order being reproduced.</details>
3. What would go wrong if `tryMove` moved a thing's x and y but didn't unset and re-set its position?
   <details><summary>Answer</summary>The thing would stay filed under its old sector and block. The renderer only draws a thing when the BSP walk reaches its sector's list, so it would vanish (or be drawn only when its old room is in view). Collision searches block lists, so things would bump into it where it used to be. And <code>unsetThingPosition</code> finds a block-list head from the thing's current x/y, so a later unset would unlink from the wrong block and corrupt the lists.</details>
4. The player's own mobj is in its sector's thing list, so the renderer reaches it every frame. Why don't you see your own sprite, and when would you?
   <details><summary>Answer</summary><code>R_ProjectSprite</code> measures how far in front of the view a thing is. For the player's body that's 0 (it is the viewpoint), under <code>MINZ</code>, so it's dropped before it becomes a vissprite. You'd see it whenever the camera isn't at the body: a Node-side test frame drawn from elsewhere without moving the body, or (in later ports) a chase camera.</details>
5. Adding the player's spawn to the THINGS loop changed no position pin, yet a recorded demo from Lesson 35a's build would desync. Why?
   <details><summary>Answer</summary><code>P_SpawnPlayer</code> goes through <code>P_SpawnMobj</code>, which rolls <code>P_Random</code> for <code>lastlook</code>. One more roll at the player start's place in THINGS shifts every later spawn's roll and every random number after it (damage, AI). Positions didn't change only because nothing random affects movement yet.</details>

## Further reading

- linuxdoom-1.10 `p_mobj.c` (`P_SpawnPlayer`, `P_MobjThinker`, `P_XYMovement`), `p_user.c` (`P_PlayerThink`), `p_tick.c` (`P_Ticker`), `p_map.c` (`P_TryMove`), `d_player.h` (`player_t`).
- Doom Wiki: [Player](https://doomwiki.org/wiki/Player), [Mobj](https://doomwiki.org/wiki/Mobj).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the game loop chapter.

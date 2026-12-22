# Lesson 38e: Teleports

**Goal:** Walking into a teleporter moves you to its destination.
**Branch:** lesson/38e-teleports · **Date:** 2026-12-22

## Observable outcome

📸 In Freedoom2's MAP01, walking west onto the teleport pad in the north-east (lines 492/553/596/629, WR 97, tag 3) puts you on the pad in the south (destination thing 108 at (544, −608)), facing east, frozen, with green teleport fog in front of you. A Playwright spec checks the browser's frame against core's before, during and after the jump and saves three screenshots (`npm run test:e2e -- teleports`). A unit test prints the player's position and freeze count per tic (`npm test -- src/core/sim/specials/teleport.freedoom`).

## In plain English

A teleporter is two things on the map: a pad whose edges are "teleport" lines, and somewhere else a marker that says "arrive here, facing this way". When you walk over the pad's edge, the engine finds the marker in the room the line points to, picks you up, and puts you down on the marker: same height as its floor, turned to face where the marker faces, stopped dead, and frozen for half a second so you can see where you are. A flash of green fog appears where you left and where you arrived. If someone is already standing on the marker, you squash them ("telefrag"). Without this, every map that links its areas by teleporters would be a set of islands.

## Key concepts

- **Teleport destination (`MT_TELEPORTMAN`, THINGS type 14)**: an invisible map thing. The line's tag names a sector; the first destination thing found standing in that sector is where you go, facing its angle.
- **Front side only**: a teleport line works only when crossed from its front (right-hand) side, so you can step off the destination pad without being sent straight back.
- **`P_TeleportMove`**: moves a thing straight to a spot, ignoring walls, after "stomping" (killing) every shootable thing whose box overlaps it there. Monsters only stomp on MAP30; elsewhere a monster's teleport fails if someone's in the way.
- **Who may teleport**: the player and monsters; never missiles. Lines 125/126 are monster-only.
- **The freeze (`reactiontime`)**: a teleported player can't move or turn for 18 tics (about half a second), and every teleported thing loses its momentum.
- **Teleport fog (`MT_TFOG`)**: a short green flash, spawned at the spot you left and 20 units in front of where you arrive.

## The problem

Maps are made of sectors joined by lines; there's no "portal" in the geometry. A teleporter has to be expressible with the data a 1993 mapper already had: a line special, a tag, and a thing. So the engine borrows the tag system that doors and lifts use (line → tagged sector) and adds one invisible thing type to mark the exact spot and facing. Finding it is a brute-force scan over every sector and every thinker, but it only happens on the tic someone teleports, so a 386 can afford it. The destination check skips walls entirely (the mapper promises the spot is open) and only looks for other bodies, which keeps it to one blockmap sweep.

## The idea

What happens when a thing crosses a teleport line:

```mermaid
flowchart TD
  cross["tryMove: centre crossed a line<br/>(P_TryMove → P_CrossSpecialLine)"] --> who{"special 39/97 any,<br/>125/126 monsters only"}
  who --> tele["evTeleport (EV_Teleport)"]
  tele --> missile{"MF_MISSILE?"}
  missile -->|yes| stop["nothing happens"]
  missile -->|no| side{"crossed from the front?"}
  side -->|no| stop
  side -->|yes| find["for each sector with the line's tag:<br/>first MT_TELEPORTMAN thinker in it"]
  find -->|none| stop
  find --> move["teleportMove (P_TeleportMove):<br/>stomp shootable things on the spot"]
  move -->|"a monster blocked<br/>(not MAP30)"| stop
  move -->|ok| place["z = floor, angle = destination's,<br/>momentum 0, player frozen 18 tics"]
  place --> fog["MT_TFOG at the old spot<br/>and 20 units ahead of the new"]
```

A tic in the player's life around a teleport (the cross happens in the body's move, the freeze in the next `playerThink`s):

```mermaid
sequenceDiagram
  participant G as Game.tick
  participant P as playerThink
  participant M as player's mobj (thinker)
  participant T as evTeleport
  G->>P: tic N: movePlayer (thrust)
  G->>M: xyMovement → tryMove crosses line 97
  M->>T: crossSpecialLine
  T-->>M: x, y, z, angle set; mom = 0; reactiontime = 18
  loop tics N+1 … N+18
    G->>P: reactiontime-- (no turn, no thrust)
  end
  G->>P: tic N+19: movePlayer again
```

## Plan

- [x] `Mobj.reactiontime` (from `mobjinfo`; the nightmare rule waits for Lesson 48) and the player freeze in `playerThink`
- [x] `teleportMove` in `map.ts`: stomping things on the destination (`PIT_StompThing`), and the monster rule (MAP30 only)
- [x] `evTeleport` in `specials/teleport.ts`: missiles, front side, finding the destination, placing, freezing, fog
- [x] The teleport rows 39, 97, 125, 126 in `crossSpecialLine`
- [x] Real-WAD test and Playwright spec: MAP01's teleporter, screenshots before, during and after the jump

## What we built

Three small pieces and a row in the switchboard. Everything is in `src/core/sim`.

### `Mobj.ts`: the freeze counter (`reactiontime`)
*A "can't act yet" countdown every thing carries.* It's copied from the type's `mobjinfo.reactiontime` when the thing is made: 8 for monsters (their first-attack delay, Lesson 45), 0 for the player.

```ts
reactiontime: number;
// constructor:
this.reactiontime = info.reactiontime;
```

Vanilla sets 0 on nightmare skill; `spawnMobj` doesn't know the skill yet, so that waits for Lesson 48 (noted in the doc comment). Test: `spawn.test.ts` ("starts its reactiontime…").

### `player.ts`: `playerThink` honours the freeze
*While the body's countdown is above 0, the tic counts down instead of reading the keys.*

```ts
if (player.mo.reactiontime) player.mo.reactiontime--;
else movePlayer(player);
calcHeight(player, leveltime);
```

Turning is inside `movePlayer`, so a frozen player can't turn either; the eyes are still placed, and use still works (vanilla checks it later in `P_PlayerThink`, outside the freeze). Test: `player.test.ts` ("while the body has a reactiontime…").

### `map.ts`: `teleportMove` (`P_TeleportMove` + `PIT_StompThing`)
*Puts a thing on a spot without checking walls, killing any body in the way.*

```ts
const stomp = (other: Mobj): boolean => {
  if (!(other.flags & MF_SHOOTABLE)) return true;
  const blockdist = (other.radius + thing.radius) | 0;
  if (Math.abs(other.x - x) >= blockdist || Math.abs(other.y - y) >= blockdist) return true; // didn't hit it
  if (other === thing) return true; // don't clip against self
  if (!thing.player && world.gamemap !== 30) return false; // monsters don't stomp, except on MAP30
  damageMobj(world, other, TELEFRAG_DAMAGE);
  return true;
};
```

The blocks swept are the thing's box widened by `MAXRADIUS`, because things are filed in the block under their *centre*: a fat monster centred in the next block can still overlap. The floor and ceiling are simply the sector under the point; there's no `PIT_CheckLine` pass. New on `World`: `gamemap` (0 until the game tracks the map number in Lesson 48), and the `TeleportWorld` type. Tests: `map.test.ts` ("teleportMove…": ignores walls, stomps by x/y only, spares lamps and things exactly a radius-sum away, never itself, monsters refused except on MAP30).

### `specials/teleport.ts`: `evTeleport` (`EV_Teleport`)
*Finds the destination marker for a line and lands the thing on it.*

```ts
if (thing.flags & MF_MISSILE) return false;
if (side === 1) return false;
for (const sector of world.level.sectors) {
  if (sector.tag !== line.tag) continue;
  for (const m of world.thinkers) {
    if (!(m instanceof Mobj) || m.type !== MT_TELEPORTMAN || m.subsector.sector !== sector) continue;
    …
    if (!teleportMove(world, thing, m.x, m.y)) return false;
    thing.z = thing.floorz;
    // fog at (oldx, oldy, oldz) and 20 units along m.angle from the destination
    if (thing.player) thing.reactiontime = TELEPORT_FREEZE; // 18
    thing.angle = m.angle;
    thing.momx = thing.momy = thing.momz = 0;
    return true;
```

The destination thing (`MT_TELEPORTMAN`) has `MF_NOSECTOR | MF_NOBLOCKMAP`: it's in no sector or block list, so nothing bumps into it and the renderer never sees it. That's why the search walks the *thinker* list and reads `m.subsector`, which `setThingPosition` sets even for unfiled things. Tests: `teleport.test.ts`, on the two-room map with its middle line made a WR 97 (tag 7) into the east room.

### `specials/crossing.ts`: rows 39, 97, 125, 126
*Hooks the four teleport lines into the walk-over switchboard.* 39 and 125 are W1 (cleared after), 97 and 126 WR. 125/126 check `!thing.player` first. `SpecialWorld` now includes `TeleportWorld`. The monster-crossable list already had all four. Tests: `teleport.test.ts` ("the teleport lines in crossSpecialLine…").

### Real data and the browser
- `specials/teleport.freedoom.test.ts`: MAP01's wiring, and a printed per-tic table of walking onto the pad holding forward: landing on tic 9, 18 frozen tics, then walking off east.
- `e2e/teleports.spec.ts`: the same walk in Node and in the shell; the framebuffer hashes match at 5 checkpoints; screenshots at tics 0, 10 and 90.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: a W1 teleport crossed from behind is spent.** `P_CrossSpecialLine` clears line 39's special whatever `EV_Teleport` returned, and `EV_Teleport` refuses side 1. Walk backwards over a one-shot teleporter and it's gone. 125 doesn't have this problem: it checks for a monster before doing anything.
- **VANILLA QUIRK: telefrag ignores height.** `PIT_StompThing` compares x and y only. A cacodemon hovering 60 units above the destination dies all the same.
- **VANILLA QUIRK: monsters telefrag only on MAP30.** It's a hard-coded `gamemap != 30`, there for the boss's spawn cubes. In a Doom 1 IWAD, maps are numbered 1–9 within an episode, so it never applies there.
- **The first refusal ends the search.** If a monster's `teleportMove` is refused, `EV_Teleport` returns without trying a second destination, even one in another tagged sector.
- **The fog is 20 units in front of your face.** It's spawned along the destination's angle, so the first frames after a teleport are almost all fog (`img/38e-fog-teleport.png`).
- **Momentum is zeroed for everyone; only players freeze.** A monster arrives stopped but can act at once.
- **The teleport happens mid-`tryMove`.** `tryMove`'s spechit loop keeps going after the jump and compares the remaining lines against the *new* position, as vanilla does. `xyMovement`'s second half-step (for moves over 15 units a tic) also continues from the destination. Neither needed code: both fall out of reading `thing.x` fresh.
- **The sine table's 0° entry is 25, not 0.** Walking "due east" off the pad drifts north by 1045/65536 of a unit over 12 tics. The real-WAD test pins that number.
- **Stand-ins:** the telefrag has no inflictor or source, so the stomped thing isn't shoved and nobody gets the kill (Lessons 46–47). The teleport sound (`sfx_telept`) arrives in Lesson 54. `reactiontime` is 0 on nightmare in vanilla; that arrives in Lesson 48.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/specials/teleport.ts#evTeleport` | `EV_Teleport` (p_telept.c) |
| `src/core/sim/map.ts#teleportMove` | `P_TeleportMove`, `PIT_StompThing` (p_map.c) |
| `src/core/sim/specials/crossing.ts#crossSpecialLine` (39, 97, 125, 126) | `P_CrossSpecialLine` (p_spec.c) |
| `src/core/sim/player.ts#playerThink` (the freeze) | `P_PlayerThink` (p_user.c): `if (player->mo->reactiontime) …` |
| `src/core/sim/Mobj.ts#reactiontime` | `mobj_t.reactiontime` (p_mobj.h), set in `P_SpawnMobj` |
| `World.gamemap` | `gamemap` (g_game.c) |

## Try it

```sh
npm test -- src/core/sim/specials/teleport            # synthetic + MAP01 (prints the per-tic table)
npm run test:e2e -- teleports                         # browser vs core, writes the screenshots
```

Or play it: `npm run dev` with freedoom2 MAP01 loaded, then in the browser console put yourself 32 units east of the pad, facing west (2147483648 is ANG180), and hold the up arrow:

```js
__mcpDoom.setPlayer(1376, 1120, 2147483648)
```

The printed table (holding forward from 32 units east of the pad; trimmed):

```
tic  7  x  1353.2  y  1120.0  z   32  facing west  frozen 0
tic  8  x  1348.3  y  1120.0  z   32  facing west  frozen 0
tic  9  x   544.0  y  -608.0  z -144  facing east  frozen 18
tic 10  x   544.0  y  -608.0  z -144  facing east  frozen 17
…
tic 26  x   544.0  y  -608.0  z -144  facing east  frozen 1
tic 27  x   544.0  y  -608.0  z -144  facing east  frozen 0
tic 28  x   544.8  y  -608.0  z -144  facing east  frozen 0
tic 29  x   546.3  y  -608.0  z -144  facing east  frozen 0
```

Forward was held throughout. For 18 tics after the jump it does nothing, and on the 19th the player starts walking again from rest: all momentum was wiped.

Before: facing west at the north-east pad (its blue face in the foreground).

![Before: facing the teleport pad](img/38e-before-teleport.png)

Tic 10, just landed: the fog spawned 20 units in front fills the view.

![Just landed: teleport fog](img/38e-fog-teleport.png)

Tic 90, after the fog's 72 tics: standing on the southern pad, facing east as destination thing 108 does.

![After: the view from the destination](img/38e-after-teleport.png)

## Quiz (optional)

1. Why does a teleport line work only from its front side? What would happen on MAP01 if it worked from both?
<details><summary>Answer</summary>So you can leave the destination pad. MAP01's southern pad is itself edged by teleport lines (tag 5) back to the north-east pad. You arrive in the middle of it, and stepping off crosses its lines from the back (inside to outside). If that teleported you, you'd bounce between the two pads forever. Front-only means you can only enter a pad, never leave one, by teleporting.</details>

2. `teleportMove` doesn't check walls at all, but `tryMove` does. Why is that safe for a teleport, and what does it buy?
<details><summary>Answer</summary>The destination is a spot the mapper chose and promised is open, so there's nothing to collide with on the way: there is no "way". Skipping the line checks makes it one blockmap sweep for bodies. It also means a teleport can't fail because the box grazes a wall, which would leave the player stuck on the pad with no feedback. The cost: a badly placed destination can put you partly inside a wall.</details>

3. Why does the destination search walk the whole thinker list rather than the tagged sector's thing list?
<details><summary>Answer</summary>`MT_TELEPORTMAN` has `MF_NOSECTOR | MF_NOBLOCKMAP`, so it's in no sector or block list (that keeps it out of collision and rendering). The only list it's in is the thinker list. It still knows its `subsector` (set by `setThingPosition` regardless of flags), so each candidate's sector can be checked. This is O(sectors × thinkers), which is affordable because it only runs on the tic someone teleports.</details>

4. A monster crosses a 97 line, but someone's standing on the destination. What happens, and how would it differ on MAP30 or for the player?
<details><summary>Answer</summary>`PIT_StompThing` returns false for a non-player off MAP30, so `teleportMove` refuses. `EV_Teleport` returns 0: the monster stays where it is, keeps its momentum, and no fog appears. The line stays live (WR) for its next try. A player, or a monster on MAP30, stomps the occupant (10000 damage) and goes.</details>

5. What if `EV_Teleport` forgot to zero `momx`/`momy`, but still froze the player?
<details><summary>Answer</summary>The freeze only stops `P_MovePlayer` adding thrust. The body's thinker still runs `xyMovement` every tic, so the player would slide off the pad at the speed they arrived with (up to 16+ units a tic when running), in the direction they were going before, which has nothing to do with the destination's facing. Friction would slow them, but they'd likely skid off the pad or into a wall. Zeroing momentum is what makes "arrive facing this way, standing still" true.</details>

## Further reading
- Doom Wiki: *Teleport*, *Teleport destination*, *Telefrag*, *Linedef type* (39, 97, 125, 126).
- linuxdoom-1.10: `p_telept.c` (the whole file is one function), `p_map.c` (`P_TeleportMove`, `PIT_StompThing`).
- *The Unofficial Doom Specs*, §4.3 (THINGS: type 14) and §4.5 (linedef types).

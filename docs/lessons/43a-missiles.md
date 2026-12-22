# Lesson 43a: Missiles: rockets & plasma that fly and explode

**Goal:** Fire rockets, plasma and the BFG ball as projectiles that fly through the level and explode on whatever they hit.
**Branch:** lesson/43a-missiles · **Date:** 2026-12-22

## Observable outcome

In the 3D view (`npm run dev` → V), with a rocket launcher in hand (in the console: `__mcpDoom.giveWeapon(4)`), Ctrl fires a rocket: a bright sprite that flies away from you at 20 units a tic and bursts into a fireball when it reaches the far wall. Plasma does the same at 25 units a tic, in blue. An e2e spec (`npm run test:e2e -- missiles`) plays the same script in Node and in the browser, checks they draw the same frames by hash, and saves `docs/lessons/img/43a-rocket-flying.png` (the rocket in flight) and `43a-rocket-explodes.png` (its explosion on the wall).

## In plain English

Lesson 42b's bullets were instant: a laser-pointer line, answered the moment you pull the trigger. A rocket is the opposite: a real object, like a thrown ball, that leaves your gun and travels a little further each tic. Every tic it tries to move, just like a monster walking, and the moment the move is blocked (by a wall, the floor, the ceiling or a monster) it stops being a rocket and becomes an explosion animation, hurting whatever it hit. The engine already knows how to move things and bump them into walls (Lessons 32–34), so a missile is mostly "a thing that moves, with a different answer to *what happens when I bump into something?*". Without this lesson the rocket launcher, plasma rifle and BFG animate and spend ammo but fire nothing.

## Key concepts

- **Missile**: a mobj with `MF_MISSILE`. It has no gravity, isn't in the blockmap (so nothing bumps into *it*), and keeps who fired it in `target`.
- **`P_SpawnPlayerMissile`**: the player's launcher. Autoaim (Lesson 42b's `aimLineAttack`) picks both the slope *and* the angle: if something is 5.6° to the side, the missile goes there. No target in three tries: straight ahead, level.
- **`P_CheckMissileSpawn`**: the missile is moved half a step out of the barrel at once. If even that is blocked (you fired into a wall), it explodes on the spot.
- **Missile collision**: in `PIT_CheckThing` a missile is blocked by anything solid or shootable whose height it overlaps; it hurts shootable things for `(P_Random % 8 + 1) × damage`, and doesn't hurt its shooter or (except players) the shooter's own kind. In `PIT_CheckLine` impassable two-sided lines don't stop it.
- **`P_ExplodeMissile`**: a blocked move stops the missile dead, puts it in its death state (the fireball) and clears `MF_MISSILE`.
- **The sky hack**: a missile that hits the upper wall below a sky simply vanishes, so rockets don't burst on the sky.

## The problem

Hitscan is cheap (one trace) but it can't show a projectile you can see coming and dodge. A rocket has to exist in the world for many tics. In 1993 that had to cost no more than a walking monster: no new physics, no per-frame raycasts. So id reused what was there: a missile is a mobj that `P_XYMovement` moves through `P_TryMove` like anything else, and `P_TryMove`'s collision checks (`PIT_CheckThing`, `PIT_CheckLine`) gain a few lines that say "if the mover is a missile, a block means *hit*". It moves in fixed point at up to 30 units a tic, split into halves when fast, so a 25-unit plasma ball can't skip over a thin wall.

## The idea

```mermaid
sequenceDiagram
  participant F as A_FireMissile
  participant SP as spawnPlayerMissile
  participant AIM as aimLineAttack
  participant CS as checkMissileSpawn
  participant T as mobjThinker (each tic)
  participant TM as tryMove
  participant EX as explodeMissile
  F->>SP: player.mo, MT_ROCKET
  SP->>AIM: angle, then ±5.6°
  AIM-->>SP: slope, angle (or straight, slope 0)
  SP->>SP: spawn at z + 32, target = shooter,<br/>mom = speed along angle and slope
  SP->>CS: the new missile
  CS->>TM: half a step forward
  TM-->>CS: blocked? → explodeMissile
  loop every tic
    T->>TM: xyMovement: move by momx, momy
    TM-->>T: blocked by a wall or a thing (damaged)
    T->>EX: stop, death state, clear MF_MISSILE
    T->>T: zMovement: hit floor or ceiling → explodeMissile
  end
```

```mermaid
flowchart TD
  M["missile's move checks another thing"] --> H{"overlaps it in height?"}
  H -- "no: over or under" --> PASS["carry on"]
  H -- yes --> SAME{"same kind as the shooter?"}
  SAME -- "it IS the shooter" --> PASS
  SAME -- "yes, not a player" --> BOOM0["blocked: explode, no damage"]
  SAME -- no --> SH{"shootable?"}
  SH -- no --> SOL{"solid?"}
  SOL -- yes --> BOOM0
  SOL -- no --> PASS
  SH -- yes --> DMG["damage = (P_Random % 8 + 1) × damage<br/>blocked: explode"]
```

## Plan

- [x] 1. `Mobj.target` and `Mobj.world`; `explodeMissile` (stop, death state, tics − P_Random & 3, clear `MF_MISSILE`)
- [x] 2. `spawnPlayerMissile` + `checkMissileSpawn` (autoaim angle and slope, z + 32, half step, explode in a wall)
- [x] 3. Missiles in `xyMovement`/`zMovement`/`mobjThinker`: no friction, explode on walls, floors and ceilings, the sky hack (`ceilingline`), stop when removed
- [x] 4. Missiles in `checkThing` and `checkLineAgainstBox`: over/under, same species, damage, `ML_BLOCKING` ignored
- [x] 5. `A_FireMissile`, `A_FirePlasma`, `A_FireBFG` (and `A_BFGsound` as sound-only)
- [x] 6. Shell: a `giveWeapon` debug hook; e2e `missiles.spec.ts` with screenshots

## What we built

### `src/core/sim/missiles.ts` (new) · tests in `missiles.test.ts`

The launcher and the "it hit something" handler: everything that's only about missiles.

- **`explodeMissile(mo)`** = `P_ExplodeMissile`. Stops the missile, switches to its death state, trims 0–3 tics with one `P_Random` and clears `MF_MISSILE`:

  ```ts
  mo.momx = mo.momy = mo.momz = 0;
  setMobjState(mo, mo.info.deathstate);
  mo.tics -= mo.world.rng.pRandom() & 3;
  if (mo.tics < 1) mo.tics = 1;
  mo.flags &= ~MF_MISSILE;
  ```

  Clearing the flag is what stops the fireball from hitting anything again while it hangs in the air for its 4 frames.
- **`checkMissileSpawn(th)`** = `P_CheckMissileSpawn`. Trims the first frame, writes half a move straight into x, y and z, then "tries" the move to where it already is. If that's blocked, it explodes there.
- **`spawnPlayerMissile(world, source, info)`** = `P_SpawnPlayerMissile`. Autoaims straight ahead, then 5.6° left, then 5.6° right (`aimLineAttack` from 42b). With no target it fires straight and level. The missile spawns 32 units up, with `target = source`, and its speed is split along the angle (`momx`, `momy`) and the slope (`momz`). Unlike a bullet, **it flies along the side angle that found the target**.

### `src/core/sim/Mobj.ts` and `spawn.ts`

Two new fields:

- **`target`**: who fired the missile. It stops the rocket from hitting its own launcher, and it gets the blame for the damage. Monsters reuse this field for their quarry in Lesson 45.
- **`world`**: the level, the RNG and the thinker list, set by `spawnMobj`. Vanilla's play code reads these from globals. A missile needs them mid-move: to roll damage, to explode, and (in `damageMobj`) to spawn a dead zombie's clip. The type is `MobjWorld = Pick<World, 'level' | 'rng' | 'thinkers'>`.

### `src/core/sim/mobjMove.ts` · tests in `mobjMove.test.ts` ("missiles in flight")

How a missile moves: the same code as everything else, plus five small branches.

- `xyMovement`: a blocked missile checks for the **sky hack** (`ceilingline?.backsector?.ceilingpic === SKYFLATNAME` → `removeMobj`, return), and otherwise calls `explodeMissile`. Missiles return before friction.
- `zMovement`: hitting the floor or the ceiling explodes a missile (unless it has `MF_NOCLIP`), after it's set on that surface.
- `mobjThinker`: if the movement removed the thing, the tic ends there (vanilla compares the thinker's function to −1; we check `mo.removed`).

### `src/core/sim/map.ts` · tests in `map.test.ts` ("missiles hit what they touch")

The collision checks learn the difference between "blocked" and "hit".

- **`missileHits(missile, other)`** is the `MF_MISSILE` block of `PIT_CheckThing`: over or under → pass; the shooter → pass; the shooter's species (hell knight ≈ baron) → blocked with no damage, unless the victim is a player; not shootable → blocked only if solid; otherwise roll `(P_Random % 8 + 1) × info.damage`, call `damageMobj(world, other, damage, missile, target)`, and block.
- `checkLineAgainstBox` now takes the mover. `ML_BLOCKING` (railings, windows) stops walkers but not missiles.
- `PositionCheck.ceilingline`: the two-sided line whose opening last lowered `ceilingz` (vanilla's `ceilingline` global).
- **`attemptMove`** is `tryMove` that also hands back the `ceilingline`, which a blocked missile needs. `tryMove` is now a one-line wrapper around it.

### `src/core/sim/weapons.ts` · tests in `weapons.test.ts` ("the projectile weapons")

The three weapon actions that launch something.

- `A_FireMissile`: 1 rocket spent, `spawnPlayerMissile(MT_ROCKET)`. Its flash came from `A_GunFlash` 8 tics earlier.
- `A_FirePlasma`: 1 cell, flash state `flashstate + (P_Random() & 1)` (the roll comes before the spawn), then `MT_PLASMA`.
- `A_FireBFG`: `BFGCELLS` (40) spent, then `MT_BFG`. `A_BFGsound` is only a sound (Lesson 53). Only `A_Saw` is still stubbed (43c).

### `src/core/sim/items.ts` · `isWeaponType` (tested in `items.test.ts`)

A guard for weapon numbers coming from outside (the debug hook, later an agent), like `isPowerType`.

### Shell: `src/platform/browser/main.ts`, `debugHook.ts`

`__mcpDoom.giveWeapon(wp)` calls core's `giveWeapon` as if you'd picked the weapon up off the floor: 2 clips of ammo and a switch to it.

### `e2e/missiles.spec.ts`

Two scripts from the MAP01 start facing north (the rocket and the plasma rifle), played in Node and in the browser. Frames are compared by hash, and the rocket scene saves the two screenshots below.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` the half step out of the barrel is written into x, y and z before the move is tried.** A missile fired point-blank into a wall stays moved, its box poking into the wall.
- **`// VANILLA QUIRK:` the sky hack asks only `ceilingline.backsector`.** A low sky on the line's *front* side doesn't count, so a rocket fired that way bursts on thin air under the sky.
- **`// VANILLA QUIRK:` an exploded missile carries on with the rest of its move.** A fast missile moves in two halves (`xyMovement`). If the first half explodes it, the loop still tries the second half as a plain thing. Usually that's blocked too, but past a shootable non-solid thing the fireball drifts on.
- **The trig tables don't hit 0 and 1 exactly.** `finesine[0]` is 25 and `finecosine[0]` is 65535: the table samples the middle of each fine angle. A rocket fired due east flies 19.9997 units a tic and drifts north by 500/65536 of a unit each tic. Our tests pin these numbers instead of rounding them away.
- **A missile's step-up rule is a walker's.** A rocket skimming the floor rides up a 24-unit step (then `zMovement` finds it below its new floor and bursts it). Anything higher blocks it.
- **Damage happens during the position check.** Any move that touches a monster hurts it, including the half step out of the barrel. That's why the shooter has to be skipped.
- **`target` isn't the monster AI's target yet.** For now only missiles set it. Lesson 45 gives monsters their quarry in the same field, as vanilla does.
- **No `P_SpawnMissile` yet.** The monster version (aimed straight at its target, with the invisibility fuzz) comes with monster attacks in Lesson 46.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/missiles.ts#spawnPlayerMissile` | `P_SpawnPlayerMissile` (p_mobj.c) |
| `src/core/sim/missiles.ts#checkMissileSpawn` | `P_CheckMissileSpawn` (p_mobj.c) |
| `src/core/sim/missiles.ts#explodeMissile` | `P_ExplodeMissile` (p_mobj.c) |
| `src/core/sim/mobjMove.ts#xyMovement` (missile branch, sky hack, no friction) | `P_XYMovement` (p_mobj.c) |
| `src/core/sim/mobjMove.ts#zMovement` (floor/ceiling bursts) | `P_ZMovement` (p_mobj.c) |
| `src/core/sim/mobjMove.ts#mobjThinker` (stop when removed) | `P_MobjThinker` (p_mobj.c) |
| `src/core/sim/map.ts#missileHits` | the `MF_MISSILE` block of `PIT_CheckThing` (p_map.c) |
| `src/core/sim/map.ts#checkLineAgainstBox` | `PIT_CheckLine` (p_map.c) |
| `PositionCheck.ceilingline`, `attemptMove` | the `ceilingline` global (p_map.c), `P_TryMove` |
| `Mobj.target`, `Mobj.world` | `mobj_t.target`; vanilla's globals |
| `src/core/sim/weapons.ts#A_FireMissile`, `A_FirePlasma`, `A_FireBFG`, `A_BFGsound` | same names (p_pspr.c) |

## Try it

```sh
npm test -- src/core/sim/missiles.test.ts src/core/sim/mobjMove.test.ts src/core/sim/map.test.ts src/core/sim/weapons.test.ts
npm run test:e2e -- missiles
```

In the browser: `npm run dev`, press V for the 3D view, then in the devtools console run `__mcpDoom.giveWeapon(4)` (the rocket launcher; 5 is the plasma rifle, 6 the BFG). Wait for the launcher to come up and press Ctrl.

The e2e's Node side prints where the missile is at each check (each check reads the world before its tic runs):

```
flying S_ROCKET ahead 70  rockets 1
boom   S_EXPLODE1 ahead 210  rockets 1
flying S_PLASBALL2 ahead 87  cells 39
boom   S_PLASEXP2 ahead 200  cells 39
```

A rocket 70 units out on tic 56, from the MAP01 start facing north:

![A rocket in flight down the MAP01 start room](img/43a-rocket-flying.png)

Eight tics later it has burst on the far wall, 210 units out:

![The rocket's fireball on the far wall](img/43a-rocket-explodes.png)

## Quiz (optional)

1. A bullet uses `P_BulletSlope`'s side tries only for the *slope* and still flies straight ahead. A rocket flies along the side angle too. What difference does that make in play, and why might id have wanted it for slow projectiles?
   <details><summary>Answer</summary>A hitscan bullet lands at once, and its random spread already gives it a chance to clip a monster just off-centre. A rocket takes many tics to arrive and has no spread, so if it flew straight it would simply miss a monster 5° to the side. Turning it towards what the autoaim found makes the slow weapon forgiving without a crosshair. The rocket "bends" up to 5.6° towards the target.</details>

2. What would go wrong if `missileHits` didn't skip the shooter (`other === target`)?
   <details><summary>Answer</summary>The missile spawns at the shooter's centre, inside their box. Its very first move (the half step in `checkMissileSpawn`) would find the shooter in the way, hurt them for `(P_Random % 8 + 1) × damage`, and explode in their face. Every rocket would be a suicide.</details>

3. Why does `explodeMissile` clear `MF_MISSILE`? Think about what happens on the tics after the burst.
   <details><summary>Answer</summary>The fireball stays in the world for several frames, and the rest of the move it was making still runs (the second-half quirk). If it were still a missile, any later position check would treat a touch as a hit: more damage rolls and more explosions from the same rocket. Clearing the flag turns it into a plain, harmless thing that only animates.</details>

4. A rocket is fired at a building's roof line where an outdoor sky ceiling steps down. Sometimes it vanishes and sometimes it bursts in mid-air. Why, and what decides it?
   <details><summary>Answer</summary>That's the sky hack. When a missile is blocked by the upper wall of an opening, `xyMovement` looks at `ceilingline`, the two-sided line that lowered the ceiling, and removes the missile if that line's *back* sector has a sky ceiling. It only checks the back sector, so whether the rocket vanishes depends on which way the mapper drew the line. From the other side it explodes against what looks like empty sky.</details>

5. Why does a missile's damage roll happen inside the collision check rather than in `explodeMissile`, and what does that mean for demos?
   <details><summary>Answer</summary>Only the collision check knows *what* was hit; `explodeMissile` also runs for walls, floors and ceilings. So the roll happens at the moment of contact, during `P_TryMove`, before the explosion's own `P_Random`. Every one of those rolls (the spawn, the spawn tics, the damage, the pain chance, the explosion's tics) has to happen in exactly this order, or the RNG stream shifts and a recorded demo desyncs.</details>

## Further reading

- linuxdoom-1.10 `p_mobj.c`: `P_SpawnPlayerMissile`, `P_CheckMissileSpawn`, `P_ExplodeMissile`, the missile branches of `P_XYMovement` and `P_ZMovement`.
- linuxdoom-1.10 `p_map.c`: the `MF_MISSILE` block of `PIT_CheckThing`, and `PIT_CheckLine`'s `ceilingline`.
- Doom Wiki: "Rocket launcher", "Plasma gun", "BFG9000" (damage formulas), "Sky hack".
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter on mobjs and thinkers.

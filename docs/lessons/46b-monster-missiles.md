# Lesson 46b: Monster missiles

**Goal:** Imps, cacodemons, barons, arachnotrons, cyberdemons, mancubi and revenants throw their projectiles, and the melee-or-missile monsters claw up close.
**Branch:** lesson/46b-monster-missiles · **Date:** 2026-12-22

## Observable outcome

On freedoom2 MAP01 the player stands at (1328, −48) facing south and does nothing. The imp at the far end of the room, (1328, −432), sees them and throws a fireball on tic 54. It crosses about 350 units of floor and bursts on the player on tic 91: 21 damage, health 79.

An e2e spec (`npm run test:e2e -- fireball`) plays the scene in Node and in the browser. It checks they agree on the monsters, the player's health and the frame at tics 80 and 93, and saves screenshots of the fireball in flight and bursting.

## In plain English

Last lesson the zombies learned to shoot, but their bullets are instant: an invisible line that hits at once. Most of the other monsters throw things you can see and dodge instead: an imp's fireball, a cacodemon's lightning ball, a revenant's homing rocket. Each one is a little flying object, just like the player's rockets from Lesson 43a, except that it's aimed at a target rather than wherever the thrower faces. It's thrown at the target's position *now*, so if you sidestep it misses. Imps, cacodemons and barons also have a claw or bite for when you're too close to throw at. The revenant's rocket is the clever one: four times a second it turns a little towards you and tilts up or down, so you have to dodge it round a corner.

## Key concepts

- **`P_SpawnMissile`**: a monster's throw. The missile starts 32 units up the thrower, aimed at the target's position (not its facing), flying at its type's speed. It climbs or drops by the height difference spread over the expected flight time (`momz = dz / (distance / speed)`). Then the half step out (`checkMissileSpawn`, Lesson 43a).
- **MF_SHADOW throws it off**: against a partly invisible target, the angle is off by `(P_Random − P_Random) << 20`, as for bullets.
- **Melee or missile in one action**: `A_TroopAttack` (imp), `A_HeadAttack` (cacodemon), `A_BruisAttack` (baron and knight) claw if `checkMeleeRange` says you're in reach, otherwise throw.
- **Straight throwers**: `A_BspiAttack` (arachnotron plasma), `A_CyberAttack` (cyberdemon rocket).
- **The mancubus's spread**: `A_FatAttack1–3` throw two fireballs each, one aimed and one fanned out 11.25°, 22.5° or ±5.6° to the side, so it's hard to sidestep.
- **The revenant**: `A_SkelFist` punches in reach; `A_SkelMissile` fires a homing rocket that remembers whom to chase (`tracer`); `A_Tracer`, every 4th tic, leaves smoke and turns up to 16.9° towards the target and nudges its climb.

## The problem

Projectiles had to be cheap and fair. Aiming once at launch (no lead, no prediction) keeps it to one angle calculation and makes dodging possible. The climb rate is one integer division: the distance in "tics of flight" and the height gap shared out over them. The homing rocket steers only every 4th tic by a fixed step, so it can be outrun round corners, and it reads the global `gametic` to decide when: a detail demos depend on.

## The idea

```mermaid
flowchart TD
  A["P_SpawnMissile(source, dest, type)"] --> S["spawn at source + 32 up<br/>target = source"]
  S --> AN["angle = pointToAngle(source → dest)"]
  AN --> SH{"dest has MF_SHADOW?"}
  SH -- yes --> F["angle += (P_Random − P_Random) << 20"]
  SH -- no --> M
  F --> M["momx, momy = speed along angle"]
  M --> Z["flight = distance / speed (≥ 1)<br/>momz = (dest.z − source.z) / flight"]
  Z --> C["checkMissileSpawn: half step out,<br/>burst if blocked"]
```

```mermaid
sequenceDiagram
  participant R as revenant rocket (MT_TRACER)
  participant T as its tracer (the player)
  loop every tic
    R->>R: fly (momx, momy, momz)
    alt gametic & 3 == 0
      R->>R: puff + smoke trail
      R->>T: angle to target
      R->>R: turn ≤ 0xC000000 (16.9°) towards it
      R->>R: momz ± 1/8 towards target z + 40
    end
  end
```

The mancubus's fans (FATSPREAD = ANG90 / 8 = 11.25°), each relative to the aimed shot:

```
A_FatAttack1:  aimed     +11.25°
A_FatAttack2:  aimed     −22.5°
A_FatAttack3:  −5.6°     +5.6°
```

## Plan

- [x] `spawnMissile` (`P_SpawnMissile`): aimed at the target, shadow fuzz, `momz` from the flight time, the half step out
- [x] Claw or throw: `A_TroopAttack`, `A_HeadAttack`, `A_BruisAttack`; straight throws `A_BspiAttack`, `A_CyberAttack`
- [x] The mancubus: `A_FatRaise`, `A_FatAttack1–3`
- [x] The revenant: `A_SkelWhoosh`, `A_SkelFist`, `A_SkelMissile`, `A_Tracer` (`tracer`, `gametic`, smoke)
- [x] MAP01: an imp's fireball; e2e spec, hashes and screenshots

## What we built

### `src/core/sim/missiles.ts`: `spawnMissile` (tests: `missiles.test.ts`)

A monster's throw (`P_SpawnMissile`). It's Lesson 43a's player launcher, but aimed at a target instead of along the shooter's facing:

```ts
const th = spawnMobj(world, source.x, source.y, (source.z + 4 * 8 * FRACUNIT) | 0, info);
th.target = source;
let an = pointToAngle2(source.x, source.y, dest.x, dest.y);
if (dest.flags & MF_SHADOW) an += (P_Random − P_Random) << 20;   // left roll first
...
let dist = Math.trunc(approxDistance(dx, dy) / info.speed);       // flight time in whole tics
if (dist < 1) dist = 1;
th.momz = Math.trunc((dest.z - source.z) / dist);                  // arrive level with the target's feet
checkMissileSpawn(th);
```

There's no leading: the aim is where the target stands at the throw, so a sidestep dodges it.

### `src/core/sim/enemy.ts`: the throwers (tests: `enemy.test.ts`)

- **`clawOrThrow`**: the shared shape of `A_TroopAttack` (imp: claw ((r % 8) + 1) × 3, or MT_TROOPSHOT), `A_HeadAttack` (cacodemon: bite ((r % 6) + 1) × 10, or MT_HEADSHOT) and `A_BruisAttack` (baron and knight: ((r % 8) + 1) × 10, or MT_BRUISERSHOT). `checkMeleeRange` decides which.
- **`A_BspiAttack`** (arachnotron plasma) and **`A_CyberAttack`** (the player's MT_ROCKET): face and throw.
- **The mancubus**: `A_FatRaise` faces. `A_FatAttack1–3` each throw two MT_FATSHOTs and `veer` them by fractions of `FATSPREAD` (ANG90 / 8):

```ts
spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT);                       // straight at you
veer(spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT), FATSPREAD);       // 11.25° left
```

  `veer` turns a thrown missile and re-points its `momx`/`momy`; the climb stays.
- **The revenant**: `A_SkelWhoosh` faces; `A_SkelFist` punches ((r % 10) + 1) × 6 if still in reach; `A_SkelMissile` throws an MT_TRACER from 16 higher, a step further out, with `tracer` set to the target.
- **`A_Tracer`**: the homing rocket's steering. It runs in both of the rocket's 2-tic states but only acts on every 4th game tic. It leaves a puff and rising smoke, turns up to `TRACEANGLE` (0xC000000, about 16.9°) towards its quarry (snapping on when closer), and nudges `momz` by 1/8 unit towards the quarry's feet + 40.

### New state: `Mobj.tracer`, `World.gametic`, `Level.attackrange`

- **`Mobj.tracer`**: whom a homing missile chases.
- **`World.gametic`**: the game's tic count, copied in by `Game.tick` before the thinkers run. Vanilla's `A_Tracer` reads `gametic`, not `leveltime`. Now part of `MobjWorld`.
- **`Level.attackrange`**: p_map.c's global, set by `aimLineAttack` and `lineAttack`. The tracer's puff reads it.

### `actions.ts`, `index.ts`; `sectorSpecials.freedoom.test.ts`

The 13 missile actions are real. Lesson 39c's MAP03 nukage test now runs with `-nomonsters`: an imp there sees the pool and was adding its fireballs to the floor's bites.

### `e2e/fireball.spec.ts` (new)

The MAP01 scene above, in Node and in the browser. It compares `monsters()`, health and the frame hash at tic 80 (fireball 135 units off, S_TBALL2, health 100) and tic 93 (S_TBALLX1, health 79), and saves `46b-fireball-flying.png` and `46b-fireball-burst.png`.

## Gotchas & vanilla quirks

- **Aimed at the feet.** The climb aims the missile at the target's `z`, its feet, from 32 up. Over a long flight the fireball sinks gently; it still hits because a missile collides with anything whose height span it overlaps.
- **No leading.** A missile flies at where you stood at the throw. Strafing across a monster's line of fire is the core dodge, and the reason the mancubus fans its shots.
- **`// VANILLA QUIRK:` the mancubus turns for nothing.** `A_FatAttack1` and `2` turn the mancubus ±11.25°, but `P_SpawnMissile` aims at the target, not along the thrower's facing, so the turn only changes which sprite angle you see.
- **The baron doesn't face in its attack action**, unlike the imp and cacodemon. Its two earlier attack frames already ran `A_FaceTarget`.
- **`// VANILLA QUIRK:` the revenant rocket's extra step** is written straight into `x` and `y`, without refiling it in the blockmap. It's refiled on its first move.
- **`// VANILLA QUIRK:` `A_Tracer` steers on `gametic & 3`**, the whole game's tic count. Two identical rockets fired on different tics of a game steer on different tics. Demos depend on it, so the world carries `gametic`.
- **`// VANILLA QUIRK:` the trail's puffs read the last hitscan's range.** If the last hitscan in the game was a punch or a chainsaw (MELEERANGE), every tracer puff starts at S_PUFF3, with no spark.
- **Big flights, small rolls.** Throwing rolls nothing beyond the missile's spawn (`lastlook`) and `checkMissileSpawn`'s 0–3 tics, unless the target is shadowy (two more).
- **Not built:** pain, screams and corpses that stop blocking, infighting (46c); lost souls, pain elementals, arch-viles (46d); the launch and burst sounds (Lesson 53).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/missiles.ts#spawnMissile` | `P_SpawnMissile` (p_mobj.c) |
| `src/core/sim/enemy.ts#A_TroopAttack` | `A_TroopAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_HeadAttack` | `A_HeadAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_BruisAttack` | `A_BruisAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_BspiAttack` | `A_BspiAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_CyberAttack` | `A_CyberAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_FatRaise`, `A_FatAttack1–3` | `A_FatRaise`, `A_FatAttack1–3` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_SkelWhoosh`, `A_SkelFist`, `A_SkelMissile` | same names (p_enemy.c) |
| `src/core/sim/enemy.ts#A_Tracer` | `A_Tracer` (p_enemy.c) |
| `Mobj.tracer`; `World.gametic`; `Level.attackrange` | `mobj_t.tracer`; `gametic` (d_main.c); `attackrange` (p_map.c) |

## Try it

```sh
npm test -- src/core/sim/missiles.test.ts  # spawnMissile: aim, climb, shadow fuzz
npm test -- src/core/sim/enemy.test.ts     # claw or throw, the mancubus fans, the revenant and its rocket
npm run test:e2e -- fireball               # MAP01: the imp's fireball, Node vs browser
```

In the browser (`npm run dev`, V for the 3D view): `__mcpDoom.setPlayer(1328, -48, 0xC0000000)` faces you down the room at the imp; unpause and watch. Step sideways as the fireball comes and it flies past.

Tic 80: the fireball halfway down the room:

![An imp's fireball in flight](img/46b-fireball-flying.png)

Tic 93: it has burst on the player (100 → 79):

![The fireball bursting on the player](img/46b-fireball-burst.png)

## Quiz (optional)

1. An imp throws at you from 300 units away, and you start strafing the moment it throws. Why does the fireball miss, while a zombie's bullet in the same situation wouldn't?
   <details><summary>Answer</summary>`P_SpawnMissile` aims once, at where you stood at the throw, and the fireball takes about 30 tics to arrive at 10 units a tic. A strafing player moves well over the 16 units of your radius in that time. A bullet is a hitscan: it is traced and lands in the same tic it's fired, so there's no time to move.</details>
2. A cacodemon floating 100 units above you throws at you from 500 units away. How is its ball's `momz` worked out, and what goes wrong if the division used floats?
   <details><summary>Answer</summary>Flight time = 500 / 10 (its ball's speed) = 50 tics; `momz` = (your z − its z) / 50, with C integer division towards zero. Floats would give a fractional fixed-point value and break the "all sim state is int32" rule. Worse, a different rounding than vanilla's would drift the ball's path by a unit or two, and demos would desync.</details>
3. Why does the mancubus throw one fireball straight at you and fan the other off to the side?
   <details><summary>Answer</summary>A missile aimed at you misses if you sidestep. Firing a second one to the side covers where you're likely to step to. The three volleys fan left 11.25°, right 22.5°, then ±5.6°, so whichever way you dodge, one of them is probably coming at you.</details>
4. The revenant rocket steers only when `gametic & 3` is 0. What would change if it steered every tic by the same TRACEANGLE?
   <details><summary>Answer</summary>It would turn four times as fast, up to about 67° a tic, so it could never be dodged by running round a pillar or a corner: it would just curl after you. Steering a fixed step every 4th tic gives it a wide turning circle you can outmanoeuvre. It also saves the angle and distance calculations on three tics out of four.</details>
5. Why did `gametic` have to join the world, when `leveltime` was already there?
   <details><summary>Answer</summary>Vanilla's `A_Tracer` reads `gametic`, which counts every tic since the game started, across levels and intermissions, while `leveltime` restarts at 0 each level. On MAP01 from a fresh game they happen to agree, but on later maps a rocket would steer on different tics. Demo playback (Lesson 57) needs the exact tics.</details>

## Further reading

- linuxdoom-1.10 `p_mobj.c` (`P_SpawnMissile`) and `p_enemy.c` (the attack actions, `A_Tracer`).
- Doom Wiki: [Imp](https://doomwiki.org/wiki/Imp), [Mancubus](https://doomwiki.org/wiki/Mancubus), [Revenant](https://doomwiki.org/wiki/Revenant), [Revenant homing missile](https://doomwiki.org/wiki/Revenant#Homing_missiles).

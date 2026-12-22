# Lesson 42b: Hitscan: aim, bullets, puffs & blood

**Goal:** Make the shots hit: the fist, pistol, shotguns and chaingun trace their bullets, puff walls, and bleed and hurt things.
**Branch:** lesson/42b-hitscan · **Date:** 2026-12-22

## Observable outcome

In the 3D view (`npm run dev` → V), Ctrl fires the pistol and a grey puff of smoke appears where the bullet hits the wall, drifting up and fading over about 16 tics. Shooting a barrel puffs it (barrels don't bleed), knocks it back, and after a few shots it goes into its exploding frames. Shooting a monster sprays blood and can kill it. An e2e spec (`npm run test:e2e -- hitscan`) checks the browser against core by hash and saves `docs/lessons/img/42b-puff.png` (a puff on a MAP01 wall) and `42b-barrel.png` (a barrel mid-explosion).

## In plain English

A bullet in this engine is never a flying object. When you pull the trigger, the game draws an invisible straight line from your gun out to 2048 units and asks "what's the first thing this line touches?". If it's a wall, a little puff of smoke is placed just in front of the wall. If it's a monster or a barrel, blood (or a puff) appears and the thing loses health. It's like a laser pointer: instant, no travel time. Before that it does one more thing: since you can't look up or down, the game nudges your aim up or down to whatever monster is in front of you, so you can still hit things on a ledge. Without this lesson every gun animates and spends ammo but hurts nothing.

## Key concepts

- **Hitscan**: a shot resolved instantly by tracing a line, not by moving a projectile. One `pathTraverse` (Lesson 41) per bullet.
- **Autoaim (`P_AimLineAttack`)**: the player can't look up or down, so the game finds the vertical slope to aim at. It starts with a window about ±32° (`±100/160`) and narrows it at each two-sided line's opening; the first shootable thing inside the window is the target, aimed at its middle.
- **Slope**: height change per unit of distance, in fixed point. "Can the bullet get through this gap?" becomes "is the gap's slope above or below the bullet's?", one divide per line.
- **`P_BulletSlope`**: if nothing is straight ahead, look 5.6° (`1<<26` BAM) left, then right, so a monster just off the crosshair still gets aimed at.
- **`P_LineAttack` / `PTR_ShootTraverse`**: the real shot, along a fixed slope: stops at a one-sided wall or at a two-sided line whose floor or ceiling step is in the way, or at the first shootable thing the slope passes through.
- **Puffs and blood (`P_SpawnPuff`, `P_SpawnBlood`)**: short-lived mobjs, placed 4 units in front of a wall (10 for a thing), jittered by P_Random, and no puff at all when the bullet flies into the sky.
- **Spread (`P_GunShot`)**: damage `5 × (1–3)` and a random sideways angle, both from P_Random, so every shot's outcome is fixed by where the RNG stream is: demos replay.
- **Kickback**: damage with an attacker pushes the target away from it, by `damage × 100 / mass`.

## The problem

A 386 can't afford to fly a bullet through the level a few units a tic and test it against every wall each time: a shotgun blast is 7 pellets and the super shotgun 20, all in one tic. A single trace through the blockmap costs a few dozen line tests, done once, and the answer is final. The renderer has no vertical look, so there's no crosshair height to shoot along; instead the sim picks the height for you (autoaim), using the same "slope through an opening" maths the renderer uses to clip walls. All of it is fixed point and every random part comes from the RNG table, so a demo of a firefight replays exactly.

## The idea

```mermaid
sequenceDiagram
  participant W as A_FirePistol
  participant BS as bulletSlope
  participant AIM as aimLineAttack
  participant GS as gunShot
  participant LA as lineAttack
  participant PT as pathTraverse
  W->>BS: player.mo
  BS->>AIM: angle, 1024 units
  AIM->>PT: lines + things, PTR_AimTraverse
  PT-->>AIM: narrows the slope window; first shootable thing in it
  AIM-->>BS: slope (0 if none)
  Note over BS: no target? try angle + 5.6°, then − 5.6°
  W->>GS: accurate = !refire
  GS->>GS: damage = 5 × (P_Random % 3 + 1)<br/>angle += spread unless accurate
  GS->>LA: angle, 2048 units, slope, damage
  LA->>PT: lines + things, PTR_ShootTraverse
  PT-->>LA: first wall or thing on the slope
  LA->>LA: wall: spawnPuff 4 short (not in the sky)<br/>thing: spawnBlood or puff, damageMobj
```

```mermaid
flowchart TD
  I["next intercept"] --> L{"a line?"}
  L -- yes --> TS{"two-sided?"}
  TS -- no --> HIT["hit the wall"]
  TS -- yes --> OP{"floor step's slope above aimslope,<br/>or ceiling step's below it?"}
  OP -- yes --> HIT
  OP -- no --> NEXT["carry on"]
  HIT --> SKY{"sky ceiling and<br/>above it (or both sides sky)?"}
  SKY -- yes --> STOP["stop, no puff"]
  SKY -- no --> PUFF["puff 4 units short"] --> STOP
  L -- no --> SH{"shootable,<br/>not the shooter?"}
  SH -- no --> NEXT
  SH -- yes --> IN{"aimslope between<br/>its bottom and top slopes?"}
  IN -- no --> NEXT
  IN -- yes --> BL["blood (or a puff if MF_NOBLOOD)<br/>10 units short; damageMobj"] --> STOP
```

```
  the autoaim window, side view (shooter's eyes at shootz = z + height/2 + 8)

         topslope  = +100/160 ─────────── narrowed down by low ceilings / lintels
   eye ●───────────────────────────────▶
         bottomslope = −100/160 ───────── narrowed up by raised floors / ledges
                                   ┃ thing: top/bottom slopes clipped to the window,
                                   ┃ aimslope = their average (its middle)
```

## Plan

- [x] 1. Autoaim: `aimLineAttack` (`P_AimLineAttack`, `PTR_AimTraverse`) in `attack.ts`
- [x] 2. The shot hits a wall: `lineAttack` (`P_LineAttack`, `PTR_ShootTraverse`) and `spawnPuff`; no puff in the sky; MF_NOGRAVITY in `zMovement` so the puff drifts up
- [x] 3. The shot hits a thing: blood or a puff, `spawnBlood`, and `damageMobj` with an attacker (kickback)
- [x] 4. The guns: `bulletSlope`, `gunShot`, and the bullets of `A_FirePistol`, `A_FireShotgun`, `A_FireShotgun2`, `A_FireCGun` and `A_Punch`
- [x] 5. The shell: e2e spec with hashes and the puff screenshot

## What we built

### `src/core/sim/attack.ts` (tests: `attack.test.ts`)
The bullet maths: "what does this straight line hit first?". Everything here is a `pathTraverse` (Lesson 41) from the shooter's centre, with a callback that decides what stops the line.

- `MISSILERANGE` (2048 units) and `MELEERANGE` (64), the reach of a bullet and of a punch.
- `aimLineAttack(level, t1, angle, distance)` → `{ slope, linetarget }` (`P_AimLineAttack` + `PTR_AimTraverse`). Autoaim. The slope window starts at ±`100/160` and each two-sided line *narrows* it:
  ```ts
  if (li.frontsector.floorheight !== back.floorheight) {
    const slope = FixedDiv((open.openbottom - shootz) | 0, dist);
    if (slope > bottomslope) bottomslope = slope;
  }
  ```
  The first shootable thing that pokes into the window is the target. Its top and bottom slopes are clipped to the window, and the shot aims at their average (`/ 2 | 0`, C's rounding towards zero). Vanilla returns the target in the `linetarget` global; we return it.
- `lineAttack(world, t1, angle, distance, slope, damage)` (`P_LineAttack` + `PTR_ShootTraverse`). The shot, along one fixed slope. At a line the question is reversed: does this one slope clear the step (`FixedDiv(openbottom − shootz, dist) > aimslope` means no)? A wall hit backs off 4 units (`frac − FixedDiv(4·FRACUNIT, distance)`) and puffs there, unless the shot went into the sky. A thing is hit only if `aimslope` lies between its bottom and top slopes. It gets blood 10 units short (a puff if `MF_NOBLOOD`) and `damageMobj(world, th, damage, t1, t1)`. A 0-damage shot marks without hurting.
- `spawnPuff` (`P_SpawnPuff`) and `spawnBlood` (`P_SpawnBlood`): four P_Random rolls each (two for `jitter`, `spawnMobj`'s own, 0–3 tics off the first frame). A puff rises 1 unit a tic (`MF_NOGRAVITY`), and a punch's (`attackrange === MELEERANGE`) skips to `S_PUFF3`. Blood is thrown up at 2 and falls, starting at `S_BLOOD2` for 9–12 damage and `S_BLOOD3` under 9.

### `src/core/sim/weapons.ts`, `pspr.ts` (tests: `weapons.test.ts`, `pspr.test.ts`)
The guns pulling their triggers. `WeaponWorld` gains `level`, `rng` and `thinkers`.

- `bulletSlope` (`P_BulletSlope`): aim straight ahead up to 1024 units, then `+(1 << 26)` (5.6° left), then `−(1 << 26)`. Only the **slope** is used.
- `gunShot(world, mo, accurate, slope)` (`P_GunShot`): `5 × (P_Random % 3 + 1)` damage, and unless accurate a `spread(world, 18)`, `(P_Random − P_Random) << 18` BAM sideways.
- `A_FirePistol`, `A_FireCGun`: one `gunShot`, accurate when `!player.refire` (the first of a burst). `A_FireShotgun`: one aim, 7 inaccurate `gunShot`s. `A_FireShotgun2`: its own loop of 20, `<< 19` sideways and `<< 5` on the slope, 9 rolls a pellet.
- `A_Punch` (no longer a stub): `(P_Random % 10 + 1) << 1`, ×10 with berserk, its own aim at `MELEERANGE`, and a hit turns you to face the target (`pointToAngle2`).

### `src/core/sim/interaction.ts` (tests: `interaction.test.ts`)
Being hurt *by* something. `damageMobj(world, target, damage, inflictor?, source?)` now takes vanilla's other two arguments. With an inflictor, it adds **kickback** (not from a player's chainsaw):
```ts
let thrust = (Math.imul(Math.imul(damage, FRACUNIT >> 3), 100) / target.info.mass) | 0;
```
A killing blow under 40 from more than 64 units below rolls `P_Random() & 1` to throw the target *towards* the attacker 4× as hard. A hit that doesn't kill sets `reactiontime = 0`. Crushers and slime still call it with no attacker and behave as before.

### `src/core/sim/mobjMove.ts` (tests: `mobjMove.test.ts`)
`zMovement` skips gravity for `MF_NOGRAVITY` things (`P_ZMovement`'s `else if (!(mo->flags & MF_NOGRAVITY))`). Puffs need it to rise. It also fixes a latent bug: hanging decorations had been falling to the floor since Lesson 36.

### `e2e/hitscan.spec.ts`
Two scripts on freedoom2's MAP01, played in Node and in the browser and compared by frame hash. **wall**: from the start facing south, one shot, the puff 92 units ahead (weapon hidden so it's not behind the gun), gone 24 tics later. **barrels**: aimed at the barrel at (872, 40), four shots: it puffs, gets knocked back, dies and is mid-explosion at tic 70. The core side checks the puff, blood and bullet counts and the barrel's health and state. It saves both screenshots. (`weapons.spec.ts`'s `42a-pistol-flash.png` changed too: that shot now puffs the wall behind the flash.)

## Gotchas & vanilla quirks

- **VANILLA QUIRK: `P_Random() - P_Random()` has an order.** C doesn't define which call runs first. The released game ran the left one first, and demos depend on it, so `jitter`/`spread` roll into a variable first.
- **VANILLA QUIRK: "due east" isn't.** The fine trig tables sample each angle half a step in, so a shot at angle 0 leans north and one at ANG180 south by about 0.8 units over 2048 (`attack.test.ts` pins 1500/65536 at 60 units).
- **VANILLA QUIRK: the aim's side tries don't turn the bullet.** `P_BulletSlope`'s ±5.6° tries only choose a *height*. The pistol still fires along your facing, so a monster found to the side is often missed by a dead-accurate first shot.
- **Slopes come out a hair steep.** `interceptVector` drops 8 bits, so distances are slightly short and slopes slightly steep (8195 for an exact 8192). That's vanilla's number, so we pin it.
- **Bullets puff above ceilings.** Nothing clips a hitscan shot against a (non-sky) ceiling between lines, so a steep shot puffs the far wall above the room's ceiling, as in vanilla.
- **The sky only swallows a shot that's above the sky ceiling or between two skies.** A wall below an outdoor sky still puffs.
- **The fall-forwards roll is conditional.** The extra `P_Random` happens only for a weak killing blow from more than 64 units below, so where you stand changes the RNG stream.
- **A dying barrel isn't shootable.** `killMobj` clears `MF_SHOOTABLE`, so later bullets fly through its explosion.
- **Not built:** gun-activated lines (`P_ShootSpecialLine`: 24, 46, 47) are now in Lesson 43. A shot monster turning on you (`target`/`threshold`) is Lesson 46. The kill tally is Lesson 52. The shot sounds are Lesson 53. Telefrags and crushers still hurt without an inflictor (no kickback), unlike vanilla's telefrag.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/attack.ts#aimLineAttack` | `P_AimLineAttack`, `PTR_AimTraverse` (p_map.c) |
| `src/core/sim/attack.ts#lineAttack` | `P_LineAttack`, `PTR_ShootTraverse` (p_map.c) |
| `src/core/sim/attack.ts#spawnPuff`, `#spawnBlood` | `P_SpawnPuff`, `P_SpawnBlood` (p_mobj.c) |
| `src/core/sim/weapons.ts#bulletSlope` | `P_BulletSlope` (p_pspr.c) |
| `src/core/sim/weapons.ts#gunShot` | `P_GunShot` (p_pspr.c) |
| `src/core/sim/weapons.ts#A_FirePistol`, `#A_FireShotgun`, `#A_FireShotgun2`, `#A_FireCGun`, `#A_Punch` | the same names (p_pspr.c) |
| `src/core/sim/interaction.ts#damageMobj` (inflictor, source) | `P_DamageMobj` kickback (p_inter.c) |
| `src/core/sim/mobjMove.ts#zMovement` | `P_ZMovement`'s MF_NOGRAVITY (p_mobj.c) |

## Try it

```sh
npm test -- src/core/sim/attack.test.ts src/core/sim/weapons.test.ts   # aim, walls, things, the guns
npm run test:e2e -- hitscan                                            # browser vs core, saves the screenshots
npm run dev                                                            # V for the 3D view, Ctrl to fire
```

In the browser, face a wall and tap Ctrl: a puff appears dead centre and drifts up. Hold Ctrl: after the first shot the puffs scatter (`refire`). Press 3 with a shotgun for a spray of 7. Walk into the room east of the start (`setPlayer(780, 60, …)` on the hook) and shoot the barrels: they puff, slide back, and on the third or fourth hit they explode.

A pistol shot on MAP01's start-room wall, two tics after the shot (weapon hidden):

![A bullet puff on the wall ahead](img/42b-puff.png)

The barrel room after four shots: the shot-at barrel is mid-explosion (it doesn't bleed, so it puffs):

![A barrel exploding after four pistol shots](img/42b-barrel.png)

From the e2e run:

```
shot   puffs 1  bullets 49
gone   puffs 0  bullets 49
first  puffs 1  blood 0  barrel {"health":10,"state":"S_BAR2"}
boom   puffs 1  blood 0  barrel {"health":-10,"state":"S_BEXP4"}
```

## Quiz (optional)

1. A monster stands on a ledge 40 units above you, behind a doorway whose lintel is only just above your eyes. Why might autoaim fail to target it, even though you can see it?
   <details><summary>Answer</summary>Autoaim narrows a slope window at every two-sided line. The lintel (a ceiling step) lowers the window's top to the lintel's slope from your eyes. If the monster's whole body is above that slope (its bottom slope is above the new top), `PTR_AimTraverse` skips it as "shot under the thing". The renderer can show it through the gap because it projects per column, while the aim only has one straight line.</details>
2. Why does a bullet puff get placed 4 units *before* the wall, and blood 10 units before a thing?
   <details><summary>Answer</summary>So it's drawn in front of what was hit. A sprite exactly on the wall's plane could be sorted or clipped behind the wall by the renderer's drawseg clipping. A thing's hit point is on its box diagonal, often inside its sprite, so blood needs more distance to show in front of the body.</details>
3. A demo records you firing the super shotgun once. If our port skipped `spawnMobj`'s `lastlook` roll for puffs, what would go wrong, and when?
   <details><summary>Answer</summary>Each of the 20 pellets' puffs or blood would use one roll fewer, so the P_Random stream would be 20 positions behind vanilla's from then on. Every later damage roll, spread, pain chance and AI decision would differ. The demo wouldn't fail at the shot. It would quietly desync afterwards, with monsters moving differently until the recorded inputs make no sense.</details>
4. Why does the pistol's first shot go dead straight but the next ones spread, and why is that tied to the animation rather than a timer?
   <details><summary>Answer</summary>`A_FirePistol` passes `!player.refire` as `accurate`. `refire` is incremented by `A_ReFire` when fire is still held at the end of the attack animation, and cleared when it isn't. So "first shot" means "fire wasn't held through the last animation". It's measured in states and tics, which keeps it deterministic and frame-rate independent.</details>
5. What would happen to puffs and to the ceiling lamps of MAP01 if `zMovement` ignored `MF_NOGRAVITY`?
   <details><summary>Answer</summary>Puffs spawn with `momz = FRACUNIT`, but gravity would subtract 1 each tic, so after one rise they'd fall to the floor. Hanging decorations (spawned at the ceiling with `MF_SPAWNCEILING | MF_NOGRAVITY`) aren't on their floor, so the thinker runs `zMovement` and they'd fall too. Our port had that bug until this lesson.</details>

## Further reading
- Doom Wiki: *Hitscan*, *Autoaim*, *Bullet puff*, *Pistol* / *Shotgun* (damage and spread tables).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter on `P_LineAttack`.
- linuxdoom-1.10 `p_map.c` (the "LINE ATTACK" section), `p_pspr.c` (the "WEAPON ATTACKS" section).

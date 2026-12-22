# Lesson 43b: Splash damage & barrels

**Goal:** Explosions hurt everything near them, barrels set each other off, and the BFG sprays its tracers.
**Branch:** lesson/43b-splash-damage-barrels · **Date:** 2026-12-22

## Observable outcome

A rocket fired past MAP01's barrel room bursts on the wall, kills the nearest barrel, and that barrel's own blast sets off the other two 15 tics later. An e2e spec (`npm run test:e2e -- splash`) plays the same script in Node and in the browser, checks they draw the same frames by hash, prints when each barrel died and went off, and saves `docs/lessons/img/43b-barrels-first.png` (the rocket's burst) and `43b-barrels-chain.png` (the first barrel's fireball, mid-chain).

## In plain English

In Lesson 43a a rocket only hurt the one thing it hit. A real explosion is more like dropping a stone in a pond: everything within a ring around it gets hit, and the closer you are to the middle the harder. This lesson adds that ring (which, to save the 1993 CPU a square root, is actually a square). It also makes barrels work: a barrel is a thing that, when it dies, explodes a moment later, so a blast that kills one barrel lights the next one along, like a row of dominoes, and shoves them about as it does. Last, the BFG's big green ball, when it bursts, sends out 40 invisible "tracer" shots from whoever fired it, fanned across the direction the ball flew. Without this, rockets do a fraction of their damage, barrels die silently, and the BFG is a weak plasma ball.

## Key concepts

- **Splash (radius) damage**: an explosion of strength *d* hurts every shootable thing within *d* units, by *d* minus the distance. Our `radiusAttack` = `P_RadiusAttack`.
- **Distance from the edge of the box**: the distance isn't a circle's; it's the larger of |dx| and |dy| (a square), minus the victim's radius. Big monsters get hit harder.
- **The blockmap box**: only things filed in the blockmap blocks around the blast are checked, not every thing in the level (`P_BlockThingsIterator`). A vanilla overflow makes the box `damage` units, not `damage + MAXRADIUS`.
- **The sight check**: a wall between the blast and you protects you. The real check is Lesson 44's; this lesson uses a stand-in (REJECT only).
- **Boss immunity**: the Cyberdemon and the Spider Mastermind ignore splash damage altogether.
- **`A_Explode`**: the state action that sets off a 128-strength blast. A rocket's explosion runs it, and so does the fourth frame of a barrel's death, so a dying barrel chains into the next.
- **`A_BFGSpray`**: 40 autoaim traces across a 90° fan from the shooter; each one that finds a target spawns a green flash on it and hurts it by 15 rolls of `(P_Random & 7) + 1` (15–120).

## The problem

A 386 can't afford to measure the distance from every explosion to every thing in the level, and certainly not with a square root. So the original uses two shortcuts. First, the blockmap (Lesson 10) already files every thing into 128-unit squares, so the blast only looks in the squares around it. Second, the "distance" is the bigger of the x and y gaps, which needs no multiply and no square root: the blast ring is really a square. A wall should still shield you, and that needs a line-of-sight check, which we build properly in Lesson 44.

## The idea

```mermaid
flowchart TD
  A["A_Explode(spot)<br/>strength 128"] --> B["radiusAttack(spot, spot.target, 128)"]
  B --> C["blockmap blocks within<br/>128 + MAXRADIUS of the spot"]
  C --> D["each thing filed there"]
  D --> E{"shootable?<br/>not Cyberdemon / Spider?"}
  E -- no --> D
  E -- yes --> F["dist = max(|dx|, |dy|) − radius<br/>(whole units, at least 0)"]
  F --> G{"dist < 128?"}
  G -- no --> D
  G -- yes --> H{"sight check<br/>(stand-in until 44)"}
  H -- blocked --> D
  H -- clear --> I["damageMobj(thing, spot, source, 128 − dist)"]
  I --> J{"a barrel's health ≤ 0?"}
  J -- yes --> K["killMobj → S_BEXP …<br/>12–15 tics later S_BEXP4 runs A_Explode"]
  K -.-> A
```

```mermaid
sequenceDiagram
  participant R as rocket
  participant B1 as barrel 1
  participant B2 as barrel 2
  R->>R: hits a wall: explodeMissile → S_EXPLODE1 (A_Explode)
  R->>B1: radiusAttack: 128 − dist damage, dies
  Note over B1: S_BEXP 5 → S_BEXP2 5 → S_BEXP3 5 tics (minus 0–3)
  B1->>B1: S_BEXP4: A_Explode
  B1->>B2: radiusAttack: dies
  Note over B2: … 12–15 tics later
  B2->>B2: S_BEXP4: A_Explode
```

```
  The blast "ring" is a square (no sqrt), measured to the victim's edge:

        +---------------+
        |   . . . . .   |      dist = max(|dx|, |dy|) − radius
        |   .  spot .   |      damage = 128 − dist   (if dist < 128)
        |   . . . . .   |
        +---------------+
```

## Plan

- [x] 1. A stand-in `checkSight` (REJECT only) in `sight.ts`
- [x] 2. `radiusAttack` in `attack.ts`: blockmap box, square distance minus radius, falloff, boss immunity, sight
- [x] 3. `A_Explode` registered as a mobj action: rockets splash, barrels chain-explode
- [x] 4. `A_BFGSpray`: 40 tracers, `MT_EXTRABFG`, 15 rolls of `P_Random & 7`
- [x] 5. e2e `splash.spec.ts`: a rocket into MAP01's barrels, hashes and a screenshot

## What we built

### `src/core/sim/sight.ts` (new) · tests in `sight.test.ts`

A placeholder for "can these two see each other?". Splash damage must not go through walls, and the real answer is Lesson 44's job.

- **`checkSight(level, t1, t2)`** is the first three lines of `P_CheckSight`: look the two sectors up in REJECT, the node builder's "these can never see each other" table (Lesson 10). A "maybe" counts as yes, so for now only REJECT blocks a blast. It rolls no dice, so Lesson 44's full check will change answers, never the RNG sequence.
- The argument order matters: REJECT's row is the looker's sector. `PIT_RadiusAttack` asks `P_CheckSight(thing, bombspot)`, so the *victim* looks at the blast. A test pins that only the (victim, spot) bit blocks.

### `src/core/sim/attack.ts` · tests in `attack.test.ts`

The explosion itself, the action that sets it off, and the BFG's tracers.

- **`radiusAttack(world, spot, source, damage)`** = `P_RadiusAttack` + `PIT_RadiusAttack`. It walks the blockmap blocks around the spot (`blockThingsIterator`, Lesson 32) and, for each shootable thing:

  ```ts
  if (BLAST_IMMUNE.has(thing.info.name)) return true;  // Cyberdemon, Spider Mastermind
  let d = dx > dy ? dx : dy;                            // a square, no sqrt
  d = ((d - thing.radius) | 0) >> FRACBITS;             // to the box's edge, whole units
  if (d < 0) d = 0;
  if (d >= damage) return true;                         // out of range
  if (checkSight(level, thing, spot)) damageMobj(world, thing, damage - d, spot, source);
  ```

  The spot is the *inflictor*, so Lesson 42b's kickback pushes the victim straight away from the blast. The `source` (the rocket's shooter) takes the blame, and isn't spared: stand within 128 units of your own rocket and you take the splash.
- **`A_Explode(thingy)`** = `A_Explode` (p_enemy.c): `radiusAttack(thingy.world, thingy, thingy.target, 128)`. Two states in info.c run it: the rocket's `S_EXPLODE1` (entered by `explodeMissile`, so the splash lands on the same tic as the direct hit) and the barrel's `S_BEXP4`. A barrel dies through `killMobj` into `S_BEXP` (5 tics, minus 0–3), `S_BEXP2` (5), `S_BEXP3` (5), then `S_BEXP4` explodes: 12–15 tics from death to blast. Nothing else was needed for the chain.
- **`A_BFGSpray(mo)`** = `A_BFGSpray` (p_pspr.c), run by the ball's `S_BFGLAND3` (16 tics into its burst). 40 `aimLineAttack`s (Lesson 42b), each 1024 units long, **from the shooter** (`mo.target`) at angles `mo.angle − 45° + i × (ANG90/40)`, so the fan follows the ball's flight, not where the shooter faces now. Each one that finds a target:

  ```ts
  spawnMobj(world, linetarget.x, linetarget.y, linetarget.z + (linetarget.height >> 2), MT_EXTRABFG);
  let damage = 0;
  for (let j = 0; j < 15; j++) damage += (world.rng.pRandom() & 7) + 1;
  damageMobj(world, linetarget, damage, source, source);
  ```

  A big monster in the middle of the fan is found by many tracers and takes every one: that's how the BFG one-shots a baron. Once it's dead, the rest skip its corpse (not shootable) and look further.

### `src/core/sim/actions.ts` · `actions.test.ts`

The registry's first real mobj actions: `A_Explode` and `A_BFGSpray` replace their stubs. The test now checks that exactly these two are built and everything else is a listed stub.

### `e2e/splash.spec.ts` (new)

The MAP01 barrel room, with no monsters (`?nomonsters=1`, vanilla's `-nomonsters`, added in Lesson 45). From (800, −160) facing 111°, a rocket fired on tic 45 bursts on the wall at (750, −29) on tic 60. The north barrel is 107 units from it (21 damage, 20 health): it alone dies. On tic 74 its own `A_Explode` kills the other two together, and they burst on tics 86 and 89. The player turns to face the barrels on tic 56. Node and the browser are compared by frame hash on tics 62 and 76.

```
north  died 60  A_Explode 74
middle died 74  A_Explode 89
east   died 74  A_Explode 86
```

*Re-scripted in Lesson 45.* The first version fired from (760, 0) at 63°, and its rocket burst on a zombie that stood at (832, 240), not on a wall. Once monsters woke up and walked (Lesson 45), the zombie wandered off and the rocket flew on. With no monsters the scene can't drift.

### `docs/lessons/img/42b-barrel.png` (regenerated)

Lesson 42b's barrel scene shoots a barrel dead with the pistol. Its `A_Explode` used to be a stub; now the blast kills the barrel beside it (gone from the frame) and shoves the player back (the view shifts). The 42b spec compares core with the browser, so it still passes; only its picture changed.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` the blockmap box is `damage` wide, not `damage + MAXRADIUS`.** `(damage+MAXRADIUS)<<FRACBITS`: MAXRADIUS is already `32*FRACUNIT`, so the second shift pushes it out of the 32 bits (2³⁷ wraps to 0). A big monster whose centre is just past the box, in a block that's never visited, escapes a blast its edge is well inside. A test pins the boundary: a mancubus at x 248 is untouched by a blast at x 119 and takes 48 from one at x 120.
- **The "ring" is a square.** max(|dx|, |dy|), no square root. Something 40 across and 40 up (56.6 units away) is hurt as if 40 away.
- **Measured to the edge, so big things hurt more.** A mancubus (radius 48) takes 102 where a baron (24) takes 78, at the same spot.
- **No height check.** A blast hurts things on a ledge above or below it as hard as things beside it (only Lesson 44's sight check will stop it at a ledge's lip).
- **Rocket jumping without the jump.** The shooter is in the blast like anything else: fire at a wall in front of you and you take the splash.
- **Barrels skid.** A barrel has mass 100, so a 90-point blast shoves it 11 units a tic. In the chain test the second barrel slid to the wall before going off; in MAP01 the first one slides toward the others. A rocket straight into MAP01's barrel cluster catches all three in its own blast at once (they're within 54 units of each other); the domino needs the rocket to burst further away.
- **The BFG fan comes from the shooter, along the ball's flight.** Turn round after firing and the tracers still go where the ball went, from where you stand now. Hide behind a wall from the burst and the tracers still find what's in front of *you*.
- **A barrel's blast blames nobody (for now).** `A_Explode` blames `thingy.target`. A rocket's is its shooter. A barrel's is set only when it's hurt without dying (`damageMobj` setting `target`, Lesson 46), so a barrel killed outright blames null. Kill credit is Lesson 52's.
- **The dice in the BFG spray.** Per hit: the flash's spawn roll, 15 damage rolls, then `damageMobj`'s pain roll (no pain roll once it dies). The test replays them exactly; a baron dies partway through a close spray, so it uses a Cyberdemon (tracers aren't concussion, so the boss isn't immune to them).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/attack.ts#radiusAttack` | `P_RadiusAttack`, `PIT_RadiusAttack` (p_map.c) |
| `src/core/sim/attack.ts#A_Explode` | `A_Explode` (p_enemy.c) |
| `src/core/sim/attack.ts#A_BFGSpray` | `A_BFGSpray` (p_pspr.c) |
| `src/core/sim/sight.ts#checkSight` | `P_CheckSight` (p_sight.c), REJECT part only |
| `src/core/sim/blockIter.ts#blockThingsIterator` (Lesson 32) | `P_BlockThingsIterator` (p_maputl.c) |
| `src/core/sim/interaction.ts#killMobj` (Lesson 42b) | `P_KillMobj` (p_inter.c): sends the barrel into `S_BEXP` |
| `src/core/sim/info/stateRows.ts` `S_EXPLODE1`, `S_BEXP4`, `S_BFGLAND3` | `states[]` (info.c) |

## Try it

```sh
npm test -- src/core/sim/attack.test.ts src/core/sim/sight.test.ts   # splash maths, chain, BFG dice
npm run test:e2e -- splash                                           # the MAP01 chain, Node vs browser
```

In the browser (`npm run dev`, V for the 3D view), open the console:

```js
// open /?nomonsters=1&view=3d first
__mcpDoom.setPlayer(800, -160, 0x4EEEEEEF)  // ≈111°, the spec's spot
__mcpDoom.giveWeapon(4)                  // rocket launcher
// unpause, wait for it to come up, Ctrl to fire, then turn right to watch the barrels
```

The north barrel has just died (tic 62):

![The rocket has burst on the wall off to the left; the north barrel is dying](img/43b-barrels-first.png)

14 tics later the north barrel goes off, killing the other two (tic 76):

![The first barrel's fireball, with the other two about to follow](img/43b-barrels-chain.png)

## Quiz (optional)

1. A blast of 128 goes off. Thing A is 90 units due east; thing B is 70 east and 70 north. Both have radius 20. Which takes more damage, and why might that look wrong to a player?
   <details><summary>Answer</summary>Distance is max(|dx|, |dy|) − radius: A is 90 − 20 = 70 (58 damage), B is 70 − 20 = 50 (78 damage). B is really 99 units away, further than A, yet takes more. The blast is a square, not a circle, to avoid a square root on a 386.</details>
2. Why does a barrel go off 12–15 tics after it dies rather than at once, and what would change if `A_Explode` ran in `S_BEXP` instead of `S_BEXP4`?
   <details><summary>Answer</summary>The blast is an action on the fourth death frame; the three frames before it last 5 tics each, minus 0–3 off the first. Running it on the first frame would make a whole row of barrels go off in the same tic (each death would immediately explode the next, recursively, inside one blockmap walk), losing the domino rhythm, and changing which P_Random rolls happen when, so demos would desync.</details>
3. The splash code calls `P_CheckSight(thing, bombspot)`. Why does the order matter for REJECT, and what does our stand-in let through that Lesson 44 will stop?
   <details><summary>Answer</summary>REJECT is a matrix by (looker sector, target sector) and isn't necessarily symmetric, so the victim's sector picks the row. The stand-in only says no when REJECT does; walls inside sectors that can "maybe" see each other, and the lip of a ledge, don't block yet. Lesson 44's BSP walk checks the actual lines in between.</details>
4. You fire the BFG, then spin round 180° before the ball lands. Where do the 40 tracers go, and from where?
   <details><summary>Answer</summary>From your current position, across ±45° of the ball's flight angle (stored in the ball, not read from you). So they still fan out the way you originally fired, starting at you, which is why ducking behind a corner after firing doesn't protect what's in front of you, and why monsters near the burst but outside that fan are spared.</details>
5. A Cyberdemon stands at the centre of a rocket's blast and in the middle of a BFG burst. What does each do to it?
   <details><summary>Answer</summary>The rocket's splash nothing: `PIT_RadiusAttack` skips MT_CYBORG and MT_SPIDER. Only the direct hit counts. The BFG's tracers are autoaim hits, not concussion, so every tracer that finds it does 15–120. Many tracers find a body that wide.</details>

## Further reading
- Doom Wiki: *Splash damage*, *Barrel*, *BFG9000* (the tracer mechanics), *Explosive barrel*.
- Doom Wiki: *REJECT*, for what the stand-in sight check is reading.
- linuxdoom-1.10 `p_map.c` "RADIUS ATTACK" section; `p_pspr.c` `A_BFGSpray`.
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the blockmap chapter.

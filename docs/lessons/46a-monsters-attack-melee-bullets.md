# Lesson 46a: Monsters attack: melee & bullets

**Goal:** Awake monsters decide when to attack, and the zombies, shotgunners, chaingunners, spider mastermind and demons shoot or bite.
**Branch:** lesson/46a-monsters-attack-melee-bullets · **Date:** 2026-12-22

## Observable outcome

On freedoom2 MAP01, the zombie that came round the corner in Lesson 45 now stops and shoots: 3 damage from about 180 units on tic 333, then 15 from 80 units on tic 410, leaving the player on 82.

- An e2e spec (`npm run test:e2e -- chase`) plays the same script in Node and in the browser. It checks they agree on the monsters, the player's health and the frame, and saves `46a-zombie-shoots.png` (the muzzle-flash frame).
- A unit test (`npm test -- enemy.table`) prints a zombie's walk-and-shoot rhythm tic by tic.

## In plain English

Last lesson the monsters learned to notice you and walk towards you, but when they arrived they just stood there. Now they fight. Each walking step, a monster asks two questions: "are you close enough to bite?" and, if not, "shall I shoot from here?". The first is a simple distance check. The second is a dice roll weighted by distance: the closer you are, the more likely it fires, so a zombie across a big room takes a while to start shooting, while one in your face shoots at once. A zombie's shot is the same invisible bullet line your pistol fires, sprayed a little to the side; a demon's bite only lands if you're still in reach when its jaws close. After each attack it walks at least one step before attacking again, which is what gives monsters their "walk, shoot, walk" rhythm.

## Key concepts

- **The attack half of `A_Chase`**: after turning, and before stepping, a monster checks for a melee attack, then a missile (ranged) attack. "Missile" covers anything at range, including hitscan bullets.
- **`P_CheckMeleeRange`**: in reach if closer than MELEERANGE − 20 units plus the target's radius (so 60 against a player), and in sight.
- **`P_CheckMissileRange`**: in sight; fight back at once if just hurt (`MF_JUSTHIT`); not before `reactiontime` runs out; otherwise roll P_Random against the distance (in units, minus 64, minus 128 more for monsters with no melee attack, capped at 200). A roll under the distance means "not this time".
- **Holding fire**: on skills below nightmare, a monster still counting `movecount` down doesn't consider shooting. Having attacked, it sets `MF_JUSTATTACKED` and walks a step before the next one.
- **Hitscan attacks**: `A_FaceTarget`, then autoaim along that angle (`P_AimLineAttack`), then `P_LineAttack` with the angle jittered by `(P_Random − P_Random) << 20` (about ±22°). Zombies and chaingunners fire one bullet, shotgunners and the spider mastermind three.
- **Refire**: chaingunners and the mastermind keep firing while they can see you; each burst they roll whether to check (`P_Random < 40` or `< 10` keeps firing regardless).
- **Melee**: the demon's bite (`A_SargAttack`) checks the reach again when the jaws close; you can step back out of it.

## The problem

Monsters must decide, many times a second, whether to attack, cheaply and in a way that feels fair. A 386 can't afford anything clever, and the designers wanted distance to matter: far-off monsters should be less dangerous than close ones. The answer is a single P_Random roll weighted by a cheap approximate distance (`P_AproxDistance`: no square root), gated by the sight check from Lesson 44. The shot itself reuses the player's hitscan code from Lesson 42b, so monsters and players obey exactly the same rules for walls, puffs, blood and gun-activated lines.

## The idea

```mermaid
flowchart TD
  C["A_Chase (after turning)"] --> T{"target alive<br/>and shootable?"}
  T -- no --> LOOK["look all round / back to spawn state"]
  T -- yes --> JA{"MF_JUSTATTACKED?"}
  JA -- yes --> NEW["clear it; new direction<br/>(walk, don't attack)"]
  JA -- no --> M{"has a melee state and<br/>checkMeleeRange?"}
  M -- yes --> MEL["meleestate"]
  M -- no --> R{"has a missile state?"}
  R -- no --> STEP
  R -- yes --> MC{"movecount left<br/>(not nightmare)?"}
  MC -- yes --> STEP["step (or choose a new direction)"]
  MC -- no --> MR{"checkMissileRange?"}
  MR -- no --> STEP
  MR -- yes --> MIS["missilestate<br/>+ MF_JUSTATTACKED"]
```

```mermaid
flowchart TD
  A["checkMissileRange"] --> S{"can see the target?"}
  S -- no --> NO["false"]
  S -- yes --> JH{"MF_JUSTHIT?"}
  JH -- yes --> YES["clear it: true<br/>(fight back now)"]
  JH -- no --> RT{"reactiontime > 0?"}
  RT -- yes --> NO
  RT -- no --> D["dist = approx distance − 64<br/>− 128 more if no melee attack<br/>in whole units; per-type tweaks; cap 200"]
  D --> ROLL{"P_Random < dist?"}
  ROLL -- yes --> NO
  ROLL -- no --> YES2["true"]
```

```mermaid
sequenceDiagram
  participant Z as zombie (S_POSS_*)
  participant P as player
  Note over Z: S_POSS_RUN1–8 (4 tics each): A_Chase
  Z->>Z: checkMissileRange: roll passes
  Note over Z: S_POSS_ATK1 (10 tics): A_FaceTarget
  Note over Z: S_POSS_ATK2 (8 tics): A_PosAttack
  Z->>P: aim, jitter, lineAttack: 3–15 damage
  Note over Z: S_POSS_ATK3 (8 tics): A_FaceTarget
  Note over Z: back to S_POSS_RUN1: MF_JUSTATTACKED → one step, no attack
```

## Plan

- [x] Monster bullets can work gun lines: a `shootSpecialLine` level hook, so `lineAttack` needs only the attack world
- [x] `checkMeleeRange` and `checkMissileRange` (reach, sight, JUSTHIT, reactiontime, the distance roll and per-type tweaks)
- [x] The attack half of `A_Chase` (melee, movecount and nightmare, missile, MF_JUSTATTACKED)
- [x] The attacks: `A_PosAttack`, `A_SPosAttack`, `A_CPosAttack`, `A_CPosRefire`, `A_SpidRefire`, `A_SargAttack`
- [x] A printed walk-and-shoot table; MAP01: the chase spec's zombie shoots; e2e hash, health and screenshot

## What we built

### `src/core/sim/enemy.ts` (tests: `enemy.test.ts`, `enemy.table.test.ts`)

**`checkMeleeRange(actor)`** (`P_CheckMeleeRange`): "can I bite you?" A distance check and a sight check:

```ts
const dist = approxDistance((pl.x - actor.x) | 0, (pl.y - actor.y) | 0);
if (dist >= MELEERANGE - 20 * FRACUNIT + pl.info.radius) return false;
return checkSight(actor.level, actor, pl);
```

Against a player (radius 16) that's under 60 units.

**`checkMissileRange(actor)`** (`P_CheckMissileRange`): "shall I shoot from here?" It needs sight. Just hurt (`MF_JUSTHIT`, cleared) means fire at once; `reactiontime` left means not yet. Otherwise it's a dice roll against distance:

```ts
let dist = (approxDistance(...) - 64 * FRACUNIT) | 0;
if (actor.info.meleestate === S_NULL) dist = (dist - 128 * FRACUNIT) | 0; // no melee attack, so fire more
dist >>= FRACBITS;
// arch-vile: never beyond 896; revenant: never under 196, then halved;
// lost soul, cyberdemon, mastermind: halved; cap 200 (cyberdemon 160)
return actor.world.rng.pRandom() >= dist;
```

A zombie 292 units off fires on a roll of 100 or more. From beyond about 400 units the cap holds it at 56/256, roughly one call in five.

**The attack half of `A_Chase`**: after the `MF_JUSTATTACKED` check and before the step.

```ts
if (actor.info.meleestate !== S_NULL && checkMeleeRange(actor)) { setMobjState(actor, actor.info.meleestate); return; }
if (actor.info.missilestate !== S_NULL && (world.skill >= sk_nightmare || !actor.movecount) && checkMissileRange(actor)) {
  setMobjState(actor, actor.info.missilestate);
  actor.flags |= MF_JUSTATTACKED;
  return;
}
```

A monster with steps left on its current direction (`movecount`) doesn't consider shooting (nightmare doesn't wait). After a ranged attack, `MF_JUSTATTACKED` makes its next chase call walk instead.

**The attacks**:
- `A_PosAttack` / `A_CPosAttack`: face, autoaim (`aimLineAttack`), one bullet sprayed by `(P_Random − P_Random) << 20` (about ±22°), ((P_Random % 5) + 1) × 3 damage.
- `A_SPosAttack`: the same aim, then three pellets, each with its own spray and damage.
- `A_CPosRefire` / `A_SpidRefire`: face again, then fire on regardless with a roll under 40 (10 for the mastermind); otherwise back to walking if the target is dead or out of sight.
- `A_SargAttack`: face, and only if still in reach, ((P_Random % 10) + 1) × 4.

The bullets are `lineAttack` from Lesson 42b, so puffs, blood, kickback and gun lines work as for the player.

The printed rhythm (`enemy.table.test.ts`): Lesson 45's corridor zombie, now shooting. The last column is the player's health:

```
tic  state        dir      x      y  movecount facing  player
  1  S_POSS_STND  E    32.0   64.0    0 180°  100
 10  S_POSS_RUN1  E    40.0   64.0    1 225°  100
 14  S_POSS_RUN2  E    48.0   64.0    0 270°  100
 18  S_POSS_RUN3  E    56.0   64.0    8 315°  100
 22  S_POSS_RUN4  E    64.0   64.0    7   0°  100
 26  S_POSS_RUN5  S    64.0   56.0   10   0°  100
 30  S_POSS_RUN6  S    64.0   48.0    9 315°  100
 34  S_POSS_RUN7  S    64.0   40.0    8 270°  100
 38  S_POSS_RUN8  S    64.0   32.0    7 270°  100
 42  S_POSS_RUN1  S    64.0   24.0    6 270°  100
 46  S_POSS_RUN2  NE   69.7   29.7   10 270°  100
 50  S_POSS_RUN3  E    77.7   29.7    0 315°  100
 54  S_POSS_ATK1  E    77.7   29.7    0  13°  100
 64  S_POSS_ATK2  E    77.7   29.7    0  13°   97
 72  S_POSS_ATK3  E    77.7   29.7    0  13°   97
 80  S_POSS_RUN1  E    85.7   29.7    9   0°   97
 84  S_POSS_RUN2  E    93.7   29.7    8   0°   97
 88  S_POSS_RUN3  E   101.7   29.7    7   0°   97
 92  S_POSS_RUN4  E   109.7   29.7    6   0°   97
 96  S_POSS_RUN5  E   117.7   29.7    5   0°   97
100  S_POSS_RUN6  E   125.7   29.7    4   0°   97
104  S_POSS_RUN7  E   133.7   29.7    3   0°   97
108  S_POSS_RUN8  E   141.7   29.7    2   0°   97
112  S_POSS_RUN1  E   149.7   29.7    1   0°   97
116  S_POSS_RUN2  E   157.7   29.7    0   0°   97
120  S_POSS_ATK1  E   157.7   29.7    0  27°   97
130  S_POSS_ATK2  E   157.7   29.7    0  27°   88
138  S_POSS_ATK3  E   157.7   29.7    0  27°   88
```

It faces (ATK1, 10 tics), fires (ATK2, 8 tics), faces again (ATK3, 8 tics), then walks its fresh `movecount` (9 steps) before it may shoot again.

### `src/core/map/Level.ts` + `spawn.ts` + `attack.ts`: the `shootSpecialLine` hook (tests: `attack.test.ts`)

A monster's actions get only the monster, and through it `MobjWorld`. Gun-activated lines need the movers' world, so `PTR_ShootTraverse`'s call to `P_ShootSpecialLine` is now a level hook, set by `newWorld` (like Lesson 45's `useSpecialLine`). `lineAttack` takes an `AttackWorld`, and `HitscanWorld` is gone.

### `actions.ts`, `index.ts`

The six attack actions are real. The remaining stubs are relabelled with their lessons, 46b–46d.

### `e2e/chase.spec.ts`

Lesson 45's scene runs on to tic 411. It compares the monsters, the frame and, new, the player's health (82) at tics 20, 250 and 411. It saves `46a-zombie-shoots.png` and stops re-saving Lesson 45's later screenshots: the zombie now stops to fire, so the old tic-350 frame no longer shows it.

## Gotchas & vanilla quirks

- **"Missile" means "at range".** A zombie's `missilestate` fires a hitscan bullet; nothing flies. Projectiles are Lesson 46b's.
- **No melee attack means fire more.** `checkMissileRange` takes another 128 off the distance for monsters with no `meleestate`, so zombies and chaingunners open fire from further away than imps or revenants.
- **`movecount` holds fire.** Below nightmare, a monster still walking out its 0–15 steps doesn't even roll to shoot. That's the pause between a zombie's shots in the table: 9 steps of walking.
- **Monsters spray far more than you.** Their bullets wander by up to ±22°, against ±11° for the player's unaimed pistol, so at range most shots miss.
- **`MF_JUSTHIT` is a free shot.** A monster that flinched (`damageMobj` sets it with the pain state) fires back on its next chance, ignoring distance and `reactiontime`.
- **`// VANILLA QUIRK:` melee reach uses the target type's radius** (`pl->info->radius`), not the thing's own.
- **`// VANILLA QUIRK:` `(P_Random − P_Random)`, left first**, as for the player's guns.
- **The bite can whiff.** `A_SargAttack` checks the reach again when the jaws close. Step back during the demon's 8-tic wind-up and it rolls nothing.
- **A refire roll under 40 fires blind.** A chaingunner keeps shooting at a wall you just ducked behind about one time in six.
- **Your health now drops, and there's no armour or death yet.** Monster damage goes through `damageMobj` as it stands: kickback and health only. Armour, the red flash and dying are Lesson 47's.
- **Earlier screenshots moved again.** `42b-barrel.png` and `40c-blue-door-open.png` were regenerated: monsters in those scenes now act on what they see. Their specs still compare Node with the browser.
- **Not built:** monster missiles (46b); pain and death actions, `threshold` and infighting (46c); the attack sounds (Lesson 53).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/enemy.ts#checkMeleeRange` | `P_CheckMeleeRange` (p_enemy.c) |
| `src/core/sim/enemy.ts#checkMissileRange` | `P_CheckMissileRange` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_Chase` (attack half) | `A_Chase` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_PosAttack` | `A_PosAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_SPosAttack` | `A_SPosAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_CPosAttack` | `A_CPosAttack` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_CPosRefire` | `A_CPosRefire` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_SpidRefire` | `A_SpidRefire` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_SargAttack` | `A_SargAttack` (p_enemy.c) |
| `Level.shootSpecialLine` (set by `newWorld`) | `PTR_ShootTraverse` → `P_ShootSpecialLine` (p_map.c, p_spec.c) |

## Try it

```sh
npm test -- src/core/sim/enemy.test.ts        # range checks, A_Chase's attacks, each attack's rolls
npm test -- src/core/sim/enemy.table.test.ts  # the walk-and-shoot table
npm run test:e2e -- chase                     # MAP01: chased and shot, Node vs browser
```

In the browser (`npm run dev`, V for the 3D view): walk into view of a zombie and stand still. It walks a few steps, stops, raises its rifle and fires; watch `health` in the overlay drop. Step back from a demon as it lunges and the bite misses.

Tic 411 of the chase spec: the zombie that came round the corner fires from 80 units:

![A zombie fires at point-blank range](img/46a-zombie-shoots.png)

## Quiz (optional)

1. A zombie and an imp both stand 300 units from you. Which is more likely to shoot this tic, and why?
   <details><summary>Answer</summary>The zombie. Both lose 64 from the distance, but the zombie has no melee attack, so it loses another 128: 108 against the imp's 236, capped at 200. The zombie fires on any roll of 108 or more (about 58%), the imp only on 200 or more (about 22%). Monsters that can only shoot are tuned to shoot more.</details>
2. Why doesn't `checkMissileRange` just say "fire whenever you can see the target"?
   <details><summary>Answer</summary>Then every monster in view would fire constantly, from any distance, and the player would be shredded. The roll weighted by distance makes far monsters less dangerous and leaves gaps to dodge. The `movecount` gate and `MF_JUSTATTACKED` force walking between shots, so fights have a rhythm. All of it costs one approximate distance and one table lookup: cheap on a 386.</details>
3. You shoot a zombie that's 1000 units away and it flinches. What happens on its next chase call, and why?
   <details><summary>Answer</summary>The pain state set `MF_JUSTHIT`. When the zombie gets back to `A_Chase` with no steps left to walk, `checkMissileRange` sees the flag, clears it and says yes at once: no distance roll, and `reactiontime` doesn't matter. Hurting a monster gets an immediate reply.</details>
4. Why did we turn `P_ShootSpecialLine` into a level hook instead of passing the full world to monster actions?
   <details><summary>Answer</summary>A state's action only receives the mobj, so all a monster can reach is `mo.world`, which every spawn hands it as the narrower `MobjWorld`. The doors and floors a gun line starts need the movers' world (active plats, ceilings, buttons). `newWorld` already closes over the full world for the walk-over, use and pickup hooks, so the gun line joins them. Any shooter's own world is now enough.</details>
5. A chaingunner is mid-burst and you step behind a pillar. Will it keep firing?
   <details><summary>Answer</summary>Usually not. Between shots `A_CPosRefire` faces you again; then a roll under 40 (about 16%) fires on regardless. Otherwise it checks: target dead or out of sight means back to walking (its see state). So now and then a chaingunner keeps hosing the pillar.</details>

## Further reading

- linuxdoom-1.10 `p_enemy.c`: `A_Chase`, `P_CheckMeleeRange`, `P_CheckMissileRange` and the `A_*Attack` functions.
- Doom Wiki: [Monster behavior](https://doomwiki.org/wiki/Monster_behavior), [Zombieman](https://doomwiki.org/wiki/Zombieman), [Shotgun guy](https://doomwiki.org/wiki/Shotgun_guy), [Demon](https://doomwiki.org/wiki/Demon).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim's AI.

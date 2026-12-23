# Lesson 46d: Special monsters: lost souls, pain elementals & arch-viles

**Goal:** The monsters with attacks of their own: charging skulls, skull spawners and the resurrecting, fire-casting arch-vile.
**Branch:** lesson/46d-special-monsters · **Date:** 2026-12-23

## Observable outcome

On freedoom2 MAP23 the player stands at (1016, 2224), surrounded, and does nothing. The crossfire kills a shotgunner on tic 95. On tic 136 an arch-vile finds the body, stops with its arms out, and the shotgunner gets up and walks off, back at full health.

An e2e spec (`npm run test:e2e -- archvile`) plays the scene in Node and in the browser, checks they agree, and saves screenshots.

## In plain English

Every monster so far attacks in one of three ways: claw, shoot or throw. Three monsters break that mould. The lost soul, a flaming skull, has no weapon, so it throws *itself* at you and stops when it slams into something. The pain elemental spits out lost souls, like a factory that keeps making new enemies until you shut it down. And the arch-vile is a medic and a sniper in one: it walks among the bodies bringing the dead back to life, and it can set you alight from across the room unless you duck out of its sight. Without them, a killed monster always stays dead and hiding is never urgent.

## Key concepts

- **The charge (MF_SKULLFLY)**: a flag that turns a lost soul into its own missile. It flies in a straight line at 20 units a tic, with no friction, until it hits something.
- **The slam**: hitting a thing hurts it for 3–24; hitting anything, wall or thing, ends the charge.
- **The soul limit**: a pain elemental won't spit another soul with more than 20 already on the level.
- **Raising the dead**: an arch-vile looks for a corpse near its *next step* that is lying still, belongs to a type that can be raised (`raisestate`) and has room to stand up.
- **Line-of-sight fire**: the arch-vile's flame sits in front of its victim for about 1.6 seconds, then goes off. Out of sight at that moment means unharmed.
- **Walk-sound actions** (`A_Hoof`, `A_Metal`, `A_BabyMetal`): the heavy monsters' footsteps, which also do the walking.

## The problem

Each of these had to fit the machinery already there: one flag bit, two pointers (`target`, `tracer`) and a table of states. No new kinds of object, and little extra work per tic. A charge reuses momentum and collision; the fire is an ordinary thing that moves itself every 2 tics; a corpse is still the same object as the monster it was, so raising it is mostly putting its numbers back.

## The idea

```mermaid
stateDiagram-v2
  [*] --> Chasing
  Chasing --> Charging: A_SkullAttack (MF_SKULLFLY on, momentum at the target)
  Charging --> Idle: hits a thing (and hurts it)
  Charging --> Stopped: hits a wall, or is hurt (momentum 0)
  Stopped --> Idle: next tic
  Idle --> Chasing: A_Look sees a player
```

```mermaid
flowchart TD
  V["A_VileChase, every 2 tics"] --> D{"has a direction?"}
  D -- no --> C["A_Chase: walk and attack as usual"]
  D -- yes --> B["look through the blocks around<br/>its next step"]
  B --> Q{"a corpse, lying still,<br/>with a raisestate, close enough,<br/>and room to stand?"}
  Q -- no --> C
  Q -- yes --> R["corpse: raise state, full health,<br/>its type's flags, no target"]
  R --> H["vile: S_VILE_HEAL1 (30 tics)"]
```

```mermaid
sequenceDiagram
  participant V as arch-vile
  participant F as fire (MT_FIRE)
  participant P as victim
  V->>F: A_VileTarget: spawn, tracer = victim
  loop every 2 tics, while the vile sees the victim
    F->>P: A_Fire: move to 24 units in front of them
  end
  V->>P: A_VileAttack, 56 tics later: in sight?
  Note over V,P: yes: 20 damage and thrown into the air
  V->>F: then a 70-strength blast at the fire
```

## Plan

- [x] The lost soul's charge: `A_SkullAttack`, flying without friction, and the slam (thing, wall, floor)
- [x] The pain elemental: `A_PainAttack`, `A_PainDie`, the soul limit, a soul with no room
- [x] The arch-vile raises the dead: `A_VileChase`
- [x] The arch-vile's fire: `A_VileStart`, `A_VileTarget`, `A_StartFire`, `A_Fire`, `A_FireCrackle`, `A_VileAttack`
- [x] The walk-sound actions: `A_Hoof`, `A_Metal`, `A_BabyMetal`
- [x] A real map: an arch-vile raises a corpse; e2e spec, hashes and screenshots

## What we built

### The charge: `enemy.ts`, `map.ts`, `mobjMove.ts` (tests: `enemy.test.ts`)

A lost soul attacks by becoming a missile. `A_SkullAttack` does what `spawnMissile` does, but to the monster's own body:

```ts
actor.flags |= MF_SKULLFLY;
A_FaceTarget(actor);
actor.momx = FixedMul(SKULLSPEED, finecosine[an]!);   // 20 units a tic
actor.momz = ((dest.z + dest.height / 2) - actor.z) / flightTics;
```

The flag then changes the shared movement code in three places:

- **`checkThing`** (`skullSlams`): touching anything deals `(P_Random % 8 + 1) × 3` damage and ends the charge.
- **`xyMovement`**: no friction. A skull with no momentum left has hit a wall or been shot, so the charge ends a tic later. `mobjThinker` calls it even with no momentum, just for this.
- **`zMovement`**: it bounces off the floor.

### The pain elemental: `enemy.ts`

`painShootSkull` spawns a soul 74.5 units out (clear of both bodies) and calls `A_SkullAttack` on it. If the soul doesn't fit there it's killed at once. `A_PainAttack` spits one at the target; `A_PainDie` lets out three, left, behind and right. No more than 21 can be on a level.

### Raising the dead: `enemy.ts#A_VileChase`

Before each step, the arch-vile looks through the blockmap around where it's about to walk (`corpseToRaise`). The body is still the same mobj, so raising it means putting back what dying changed:

```ts
setMobjState(corpse, info.raisestate);  // the death animation, backwards
corpse.height <<= 2;                    // dying quartered it
corpse.flags = info.flags;              // solid, shootable, no longer a corpse
corpse.health = info.spawnhealth;
corpse.target = null;
```

### The fire: `enemy.ts`

- **`A_VileTarget`** spawns an MT_FIRE whose `tracer` is the victim and whose `target` is the arch-vile.
- **`A_Fire`** (and `A_StartFire`, `A_FireCrackle`) moves it to 24 units in front of the victim's eyes every 2 tics, as long as the arch-vile can see them.
- **`A_VileAttack`**, 56 tics later: if they're in sight, 20 damage, a throw into the air (`momz` = 1000 / mass), then a 70-strength `radiusAttack` from the fire.

### Footsteps: `A_Hoof`, `A_Metal`, `A_BabyMetal`

Each is a sound (Lesson 53) plus `A_Chase`. While they were stubs, cyberdemons, masterminds and arachnotrons skipped a step of every walk cycle.

### Smaller changes

- `actions.ts`: 13 actions leave `STUBBED_ACTIONS`. What's left is the player's death (47), the bosses' (48) and MAP30's brain.
- `attack.test.ts`: the BFG test's cyberdemon starts on its second idle frame. Otherwise the first tracer wakes it and its first (now real) chase step rolls dice the test doesn't replay.

### `e2e/archvile.spec.ts` (new)

The MAP23 scene, in Node and in the browser, at tics 135, 136, 150 and 165. At tic 136 it teleports the player to a better viewpoint for the pictures.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` anything stops a skull**, even a clip on the floor. `PIT_CheckThing` tests for a charge before it looks at what was touched.
- **A skull that slams is dangerous again at once.** It goes back to its idle state, whose `A_Look` runs immediately, sees you, and starts chasing in the same tic.
- **`// VANILLA QUIRK:` the bounces.** The ceiling bounce negates `momz` after it has been set to 0, so it does nothing. The Doom II 1.9 program had the floor bounce in that useless order too. We follow the released linuxdoom source, so a v1.9 demo with a skull hitting the floor could drift (Lesson 57).
- **`// VANILLA QUIRK:` the soul limit is "more than 20"**, so 21 can exist. The map's own souls and dying ones count.
- **`// VANILLA QUIRK:` souls through walls.** Only the spot where the soul appears is checked, not the way there, so one can come out on the far side of a thin wall.
- **`// VANILLA QUIRK:` ghosts.** A body crushed to gibs has height 0 and radius 0. Raising it computes 0 × 4 = 0 and never restores the radius, so it gets up with no size: it walks through walls, and bullets pass through it.
- **`// VANILLA QUIRK:` the fire is spawned at (x, x)**, a typo in the original. `A_Fire` corrects it at once unless the victim is already out of sight.
- **Killed twice, counted twice.** A raised monster adds to `killcount` again, which is how vanilla players finish with more than 100% kills.
- **Room to stand.** A body with someone on it can't be raised, and that includes you: standing on a corpse protects it.
- **Not built:** corpses sliding off ledges (`P_XYMovement`'s MF_CORPSE check) still has no lesson; the sounds (Lesson 53); `A_BossDeath`, `A_KeenDie` (Lesson 48).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/enemy.ts#A_SkullAttack`, `painShootSkull`, `A_PainAttack`, `A_PainDie` | `A_SkullAttack`, `A_PainShootSkull`, `A_PainAttack`, `A_PainDie` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_VileChase` | `A_VileChase`, `PIT_VileCheck` (p_enemy.c) |
| `src/core/sim/enemy.ts#A_VileStart`, `A_VileTarget`, `A_VileAttack`, `A_StartFire`, `A_Fire`, `A_FireCrackle` | same names (p_enemy.c) |
| `src/core/sim/enemy.ts#A_Hoof`, `A_Metal`, `A_BabyMetal` | same names (p_enemy.c) |
| `src/core/sim/map.ts#checkThing` (the slam) | `PIT_CheckThing` (p_map.c) |
| `src/core/sim/mobjMove.ts` (the charge) | `P_XYMovement`, `P_ZMovement`, `P_MobjThinker` (p_mobj.c) |

## Try it

```sh
npm test -- src/core/sim/enemy.test.ts   # the charge, the souls, raising, the fire, the footsteps
npm run test:e2e -- archvile             # MAP23: the resurrection, Node vs browser
```

The spec prints (tics run, then each one's state and health):

```
135 dead    arch-vile S_VILE_ATK11   hp 626  shotgunner S_SPOS_DIE5    hp -30
136 found   arch-vile S_VILE_HEAL1   hp 626  shotgunner S_SPOS_RAISE1  hp  30
150 rising  arch-vile S_VILE_HEAL2   hp 626  shotgunner S_SPOS_RAISE4  hp  30
165 risen   arch-vile S_VILE_HEAL3   hp 626  shotgunner S_SPOS_RUN2    hp  30
```

In the browser (`npm run dev`), open `/?paused=1&view=3d&map=MAP23` and run this in the console:

```js
__mcpDoom.setPlayer(1016, 2224, 0x48000000); __mcpDoom.runTics(136);
__mcpDoom.setPlayer(850, 2390, 0xeec00000); __mcpDoom.resume()
```

Tic 136: the arch-vile finds the body, lying to its left:

![An arch-vile standing over a dead shotgunner](img/46d-archvile-found.png)

Tic 150: the shotgunner is getting up:

![The shotgunner rising](img/46d-archvile-rising.png)

Tic 165: back on its feet, gun in hand:

![The shotgunner walking again](img/46d-archvile-risen.png)

## Quiz (optional)

1. A lost soul's charge and an imp's fireball are aimed the same way. Why is the soul given a flag on its own body instead of spawning a missile?
   <details><summary>Answer</summary>The soul *is* the projectile: it has to be shootable in flight, stop when hurt, and carry on living after it hits. A flag lets the ordinary movement and collision code treat the same mobj as a missile for a while, then as a monster again.</details>
2. You're fighting a pain elemental. Why does standing right up against it help?
   <details><summary>Answer</summary>A soul appears about 74 units out. If you (or a wall) are in that spot, it doesn't fit, so `painShootSkull` kills it at once. The attack is wasted.</details>
3. An arch-vile's fire is burning in front of you. What saves you, and when does it have to happen?
   <details><summary>Answer</summary>Being out of its sight at the one moment `A_VileAttack` runs, 56 tics (1.6 seconds) after the fire appears. Hiding earlier and stepping back out doesn't help. Outrunning the fire doesn't either: the 20 damage and the throw depend only on sight, not on where the fire is.</details>
4. Why does raising a crushed body make a monster you can't shoot?
   <details><summary>Answer</summary>Crushing sets its height and radius to 0. Raising multiplies the height by 4 (still 0) and doesn't touch the radius. Collision and hitscan both test the thing's box, and a box with no size is never hit. Reading both from the type's `info` would have avoided it.</details>
5. The footstep actions only add a sound, and we have no sound yet. Why couldn't they stay stubs?
   <details><summary>Answer</summary>They also call `A_Chase`. As stubs, those frames of the walk did nothing, so the cyberdemon moved and attacked less than it should, and made fewer P_Random rolls, which would throw demos out of sync.</details>

## Further reading

- linuxdoom-1.10 `p_enemy.c` (the actions above), `p_map.c` (`PIT_CheckThing`), `p_mobj.c` (`P_XYMovement`, `P_ZMovement`).
- Doom Wiki: [Lost soul](https://doomwiki.org/wiki/Lost_soul), [Pain elemental](https://doomwiki.org/wiki/Pain_elemental), [Arch-vile](https://doomwiki.org/wiki/Arch-vile), [Ghost monster](https://doomwiki.org/wiki/Ghost_monster).

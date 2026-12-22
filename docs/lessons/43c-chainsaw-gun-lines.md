# Lesson 43c: The chainsaw & gun-activated lines

**Goal:** The chainsaw pulls you onto what it cuts, and shooting a switch line works it.
**Branch:** lesson/43c-chainsaw-gun-lines · **Date:** 2026-12-22

## Observable outcome

One pistol shot at freedoom2 MAP08's gun-activated door (line 707, a planet picture that is really a door) opens it. An e2e spec (`npm run test:e2e -- gunline`) plays the same script in Node and in the browser, checks they draw the same frames by hash, prints the door's ceiling at each check, and saves `docs/lessons/img/43c-gun-door-shut.png` and `43c-gun-door-opening.png`.

## In plain English

Two loose ends from the weapons lessons. First, the chainsaw: it's a melee weapon like the fist, but it doesn't just hit, it *grabs*. Each cut swings you round to face what you're sawing, like a magnet pulling a compass needle, so a monster can't easily slip out from in front of it. The needle overshoots a little each time, which is why the view wobbles while you saw. Second, some switches (and some doors) aren't pressed, they're shot: a picture on a wall that opens when a bullet hits it. Every bullet already traces the lines in its way, nearest first (Lesson 42b); now, when one of those lines carries a "shoot me" special, the bullet sets it off on the way past. Without this, the chainsaw does nothing at all, and a level that needs a shot switch can't be finished.

## Key concepts

- **`A_Saw`**: the chainsaw's attack, run on each of its two firing frames. A melee hit like the fist's (2–20 damage, a little spread), with a reach of `MELEERANGE + 1` (65 units, so its puff sparks).
- **The saw's pull**: when it finds a target, it turns you towards it: snapped to ANG90/21 (4.3°) short of it if it's more than ANG90/20 (4.5°) off, nudged ANG90/20 towards it (and so past it) if it's nearly straight ahead. You wobble on target.
- **No kickback**: a chainsaw hit doesn't push the victim away (Lesson 42b's `damageMobj` rule), or it would push them out of reach.
- **`MF_JUSTATTACKED`**: a flag the saw sets on you. Monsters use it (Lesson 45) to hold off attacking for a tic after they've attacked; on a player it does nothing, a harmless vanilla oddity.
- **Gun-activated ("G") lines**: specials 24 (G1 raise floor), 46 (GR open door) and 47 (G1 raise floor to the next one up and change). Our `shootSpecialLine` = `P_ShootSpecialLine`.
- **Every special line the shot crosses**: the trace triggers each one it passes, two-sided or not, before deciding whether the line stops the shot. Monsters' shots may open only 46.

## The problem

A 1993 PC couldn't afford a second system for "things that react to bullets". The engine already had the bullet's path, worked out line by line through the blockmap (Lesson 41) for puffs and hits, so the shot-switch costs one extra `if` per line it crosses: "has this line got a special? then tell the special code a shot went by". The chainsaw likewise reuses everything the fist built: the same aim, the same trace, the same damage. Its only new idea is the turn, and that's two comparisons of binary angles, no trig.

## The idea

```mermaid
flowchart TD
  A["lineAttack: pathTraverse<br/>lines and things, nearest first"] --> B{"a line?"}
  B -- "a thing" --> T["blood, damage, stop<br/>(Lesson 42b)"]
  B -- "a line" --> C{"line.special?"}
  C -- yes --> D["shootSpecialLine(shooter, line)"]
  C -- no --> E
  D --> E{"does the line stop the shot?<br/>(one-sided, or the step is in the way)"}
  E -- no --> A
  E -- yes --> F["puff 4 units short (not on the sky), stop"]
  D --> G{"shooter is a player?"}
  G -- "no: only 46" --> H
  G -- yes --> H{"special"}
  H -- 24 --> I["evDoFloor raiseFloor<br/>switch flips, once"]
  H -- 46 --> J["evDoDoor open<br/>switch flips, repeatable"]
  H -- 47 --> K["evDoPlat raiseToNearestAndChange<br/>switch flips, once"]
```

```mermaid
flowchart LR
  S["A_Saw"] --> R["damage 2 × (P_Random % 10 + 1)<br/>angle ± spread (two rolls)"]
  R --> AIM["aimLineAttack at 65 units"]
  AIM --> LA["lineAttack at 65 units"]
  LA --> Q{"found a target?"}
  Q -- no --> X["done (a miss sound, Lesson 53)"]
  Q -- yes --> TURN["turn towards it:<br/>off by more than ANG90/20 → snap to ANG90/21 short<br/>else → nudge ANG90/20 past"]
  TURN --> JA["flags |= MF_JUSTATTACKED"]
```

## Plan

- [x] 1. `shootSpecialLine`: the three G lines, the player-only rule, the switch flip
- [x] 2. `lineAttack` calls it for every special line it crosses (and the world types it needs)
- [x] 3. `A_Saw`: damage, spread, reach 65, the turn, `MF_JUSTATTACKED`, no kickback
- [x] 4. e2e `gunline.spec.ts`: shoot a Freedoom gun door, hashes and screenshots

## What we built

### `src/core/sim/specials/shoot.ts` (new) · tests in `shoot.test.ts`

What a line does when a bullet crosses it. Phase 8 built the doors, floors and lifts; this just says which of them a shot starts.

- **`shootSpecialLine(world, thing, line)`** = `P_ShootSpecialLine` (p_spec.c):

  ```ts
  if (!thing.player && line.special !== 46) return;   // monsters: doors only
  switch (line.special) {
    case 24: evDoFloor(world, line, 'raiseFloor');                     changeSwitchTexture(world, line, false); break;
    case 46: evDoDoor(world, line, 'open');                            changeSwitchTexture(world, line, true);  break;
    case 47: evDoPlat(world, line, 'raiseToNearestAndChange', 0);      changeSwitchTexture(world, line, false); break;
  }
  ```

  24 and 47 are G1 (once: `changeSwitchTexture(…, false)` clears the special), 46 is GR (a button that flips back after a second, and stays live). Every other special ignores a shot: a use switch or a door you press can't be shot.
- **`ShootWorld`**: the same slice of the world that using a line needs (`UseWorld`: the movers' lists and the button slots).

### `src/core/sim/attack.ts` · tests in `attack.test.ts`

- **`lineAttack`** gains the one line `PTR_ShootTraverse` has, before it decides whether the line stops the shot:

  ```ts
  const li = ic.line;
  if (li.special) shootSpecialLine(world, t1, li);
  ```

  So a shot works *every* special line it reaches, the ones it passes through as well as the one it stops at, from either side. The tests pin it: through an open doorway, the shot raises the floor (24 on the near face), fails to open the door (46 on the far face, crossed from behind: the floor already holds the sector), and puffs the far wall. A line beyond the shot's stop is never reached.
- **`HitscanWorld`** = `AttackWorld & ShootWorld`: what a hitscan shot needs now. `lineAttack` takes it; `radiusAttack` and the puffs still take the smaller `AttackWorld` (a barrel's `Mobj.world` is enough for them).

### `src/core/sim/pspr.ts`

- **`WeaponWorld`** is now `leveltime` plus `HitscanWorld`, since the guns call `lineAttack`. `playerThink` already passed the whole `World`. `pspr.test.ts`'s little hand-built world became a real `newWorld`.

### `src/core/sim/weapons.ts` · tests in `weapons.test.ts`

- **`A_Saw(world, player)`** = `A_Saw` (p_pspr.c), the last weapon stub:

  ```ts
  const damage = 2 * ((world.rng.pRandom() % 10) + 1);           // 2–20, berserk or not
  const angle = (mo.angle + spread(world, 18)) >>> 0;            // the fist's spread
  const aim = aimLineAttack(world.level, mo, angle, MELEERANGE + 1);
  lineAttack(world, mo, angle, MELEERANGE + 1, aim.slope, damage);
  if (!aim.linetarget) return;
  const diff = (target - mo.angle) >>> 0;                        // unsigned BAM: > ANG180 is "to the right"
  if (diff > ANG180) {
    if (diff < ((0 - SAW_STEP) >>> 0)) mo.angle = (target + SAW_MARGIN) >>> 0;  // far right: snap
    else mo.angle = (mo.angle - SAW_STEP) >>> 0;                                  // near: nudge (past it)
  } else if (diff > SAW_STEP) mo.angle = (target - SAW_MARGIN) >>> 0;
  else mo.angle = (mo.angle + SAW_STEP) >>> 0;
  mo.flags |= MF_JUSTATTACKED;
  ```

  `SAW_STEP` = ANG90/20, `SAW_MARGIN` = ANG90/21, rounded down like C's unsigned division. The tests cover the damage roll order, no kickback, dead ahead (nudged a step past), slightly right (nudged back), well off either side (snapped 4.3° short), the S_PUFF1 spark at 65 units, a miss (no turn, no flag), and the rhythm: S_SAW1 and S_SAW2 each cut, S_SAW3 lasts 0 tics and refires at once, so holding fire cuts every 4 tics.
- `STUBBED_WEAPON_ACTIONS` is now empty: every player weapon works.

### `src/core/sim/mobjFlags.ts`

- **`MF_JUSTATTACKED`** (0x40), vanilla's bit. Lesson 45's `A_Chase` reads it on monsters; `mobjFlags.test.ts` pins its value with the rest.

### `e2e/gunline.spec.ts` (new)

freedoom2 MAP08: from (−728, −1184) facing east, 96 units from line 707 (special 46, the west face of door sector 157, floor 20, ceiling 21). The pistol is ready on tic 15, fire is held on tic 20, the shot goes off on tic 24. Node and the browser are compared by frame hash on tics 22, 38 and 100:

```
before   door ceiling   21  special 46
opening  door ceiling   49  special 46
open     door ceiling   80  special 46
```

(80 = the lowest ceiling around the door, 84, minus 4.)

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` a shot switch flips whatever the mover did.** `P_UseSpecialLine` only flips a switch when a sector actually started; `P_ShootSpecialLine` doesn't check. A G1 line whose sectors are all busy, or that tags nothing, is spent and flipped anyway.
- **No side check.** A switch you press works only from its front; a gun line works from behind too. Shoot through an open doorway and the far face's special fires as you cross it from the back.
- **Every special line on the way.** The call comes *before* "does this line stop the shot?", so one bullet can work several lines in a row: a G line in a window, then the gun door beyond it.
- **Monsters can shoot doors open.** A zombie's bullet (Lesson 46) crossing a 46 line opens it. They can't raise the 24/47 floors.
- **The saw doesn't turn smoothly.** Far off, you snap to 4.3° short of the target in one cut; nearly on, you're nudged 4.5° *past* it. Held on a target, the view wobbles back and forth. (I'd described it in the curriculum as "turns by at most a step"; the code says otherwise, so the curriculum was corrected.)
- **`MELEERANGE + 1`.** `spawnPuff` dims a puff only when the range is exactly MELEERANGE (the fist's), so the saw's 65-unit reach makes its puffs spark. That's the whole reason for the +1, says the source.
- **The saw ignores berserk.** The fist ×10s with `pw_strength`; the saw's 2–20 is the same either way.
- **No kickback, by design.** `damageMobj` (Lesson 42b) skips the push when the source is a player holding the chainsaw, so the victim isn't knocked out of reach.
- **`MF_JUSTATTACKED` on a player does nothing.** Only monster AI reads it. Harmless, but it's real state, so it's kept for demo sync's sake.
- **The trigger is read only when a ready frame starts.** The saw's idle frames last 4 tics, so a press can wait up to 3 tics before the first cut (the e2e had to measure from the first S_SAW1).
- **Picking the e2e map.** MAP14's gun door (line 50) looked perfect, but a shut sector (floor = ceiling = 8) stands in front of it; the shot puffed on that. MAP08's line 707 is reachable from an open room.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/specials/shoot.ts#shootSpecialLine` | `P_ShootSpecialLine` (p_spec.c) |
| `src/core/sim/attack.ts#lineAttack` | `PTR_ShootTraverse`'s `if (li->special) P_ShootSpecialLine` (p_map.c) |
| `src/core/sim/weapons.ts#A_Saw` | `A_Saw` (p_pspr.c) |
| `src/core/sim/mobjFlags.ts#MF_JUSTATTACKED` | `MF_JUSTATTACKED` (p_mobj.h) |
| `src/core/sim/attack.ts#HitscanWorld`, `pspr.ts#WeaponWorld` | the globals `P_ShootSpecialLine` and the movers read (`thinkercap`, `buttonlist`, `activeplats`, …) |

## Try it

```sh
npm test -- shoot attack weapons        # the gun lines, the trace calling them, the saw
npm run test:e2e -- gunline             # MAP08's gun door, Node vs browser
```

In the browser: `npm run dev`, open `/?map=MAP08&view=3d`, and either walk to the planet picture west of (−632, −1184) or set the player from the console with `__mcpDoom.setPlayer(-728, -1184, 0)`. Press Ctrl once.

![MAP08: the gun door, shut. The planet picture is the door's face (special 46).](img/43c-gun-door-shut.png)

![14 tics after one pistol shot: the door is rising; the shot's puff is still on it.](img/43c-gun-door-opening.png)

For the chainsaw: in the shell, give yourself one with `__mcpDoom.giveWeapon(7)` (wp_chainsaw), press 8 (or 1 twice) to bring it up, and hold Ctrl against a barrel: it's cut without being pushed away.

## Quiz (optional)

1. A pistol shot flies through an open window whose line is special 24 (G1, raise floor) and stops on a wall beyond it. Does the floor rise? What if the window were shut (no gap)?
   <details><summary>Answer</summary>Yes, both times. `shootSpecialLine` is called for every special line the trace reaches, before deciding whether the line stops the shot. Open, the shot works the 24 and carries on to the wall. Shut, it works the 24 and then stops there (puffing it). Either way the line's special is cleared: it's G1.</details>

2. Why does `A_Saw` aim and shoot at `MELEERANGE + 1` rather than `MELEERANGE`, when the extra unit hardly changes what it can reach?
   <details><summary>Answer</summary>`P_SpawnPuff` makes a puff skip its bright first frames when the attack range is *exactly* MELEERANGE: that's how the fist's puff looks dull. The saw wanted sparks, so it uses a range that doesn't match. A change to `spawnPuff`'s check would silently change the saw's look; a test pins it.</details>

3. You hold the saw on a monster standing dead ahead. Describe what your view angle does over several cuts, and why.
   <details><summary>Answer</summary>It wobbles. Within ANG90/20 (4.5°) of the target, each cut nudges you a full ANG90/20 towards it, which overshoots to the other side; the next cut nudges you back. Only targets further off are snapped to (to ANG90/21 short), and that's within the nudge zone, so the next cut nudges again.</details>

4. What would go wrong if a chainsaw hit pushed its victim back like a punch does?
   <details><summary>Answer</summary>The saw reaches only 65 units. Each cut's kickback would shove the monster out of reach, so you'd land a cut, then swing at air until you walked forward. `damageMobj` skips the thrust when the source is a player holding the chainsaw, so the victim stays put and the pull keeps it centred.</details>

5. A zombie fires at you and its bullet crosses a GR 46 gun door and, further on, a G1 24 gun floor line. What happens to each?
   <details><summary>Answer</summary>The door opens (and its switch, if it has one, lights): 46 is the one gun special monsters may trigger. The 24 is ignored: `shootSpecialLine` returns early for a non-player on anything but 46, so the floor stays put and the line keeps its special for the player to shoot.</details>

## Further reading
- Doom Wiki: *Linedef type* (the G1/GR rows), *Chainsaw*.
- linuxdoom-1.10: `p_spec.c` (`P_ShootSpecialLine`), `p_map.c` (`PTR_ShootTraverse`), `p_pspr.c` (`A_Saw`).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the chapter on the playsim's line specials.

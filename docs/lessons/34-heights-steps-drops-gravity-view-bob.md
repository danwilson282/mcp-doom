# Lesson 34: Heights: steps, drops, gravity & view bob

**Goal:** Climb steps up to 24 units, fall off ledges with gravity, and see a bobbing view at eye height.
**Branch:** lesson/34-heights-steps-drops-gravity-view-bob · **Date:** 2026-12-20

## Observable outcome

`npm run dev`, open the 3D view (<http://localhost:5173/?view=3d>) and walk east out of the MAP01 start room: you go down the staircase there one 16-unit step at a time, the view bobbing as you walk, and you can walk back up it. `npm run test:e2e` runs `e2e/heights.spec.ts`, which walks the stairs down and back up, prints the player's height and eye height per tic, checks the browser matches core on every tic, and saves `docs/lessons/img/34-*.png` (one from the top of the staircase).

## In plain English

Until now the player has been a flat cut-out sliding over a flat world: the floor's height was only used to decide where to draw the eyes. This lesson gives the player a body with a height, standing on the floor. A step up of a knee's height (24 units) you just walk up; anything taller is a wall. Walk off a ledge and you fall, faster each moment, until you land; land hard and your knees bend. Meanwhile the camera, which is your eyes, rides 41 units above your feet, bounces gently with each stride, and glides up a step instead of jumping. It's the difference between a security camera on a trolley and a person walking.

## Key concepts

- **A thing's heights:** `z` (its feet), `height` (56 for the player), and `floorz`/`ceilingz`: the highest floor and lowest ceiling under its box, which `P_CheckPosition` already finds (Lesson 32).
- **Height rules in `P_TryMove`:** the gap must fit the body (`ceilingz − floorz ≥ height`), the ceiling must be above the head where it stands now, a step up must be at most 24 units, and (for things without `MF_DROPOFF`, i.e. monsters) the box must not hang over a drop of more than 24.
- **Gravity (`P_ZMovement`):** each tic in the air `momz` (vertical momentum) loses `GRAVITY` (1 unit/tic), starting at −2 on the first tic of a fall. Hitting the floor or ceiling stops it there.
- **No control in the air:** thrust and friction only apply on the ground, so you keep your speed off a ledge.
- **Eye height & smooth step-up:** the eyes sit `viewheight` (normally 41) above the feet. Stepping up, the feet snap up at once but `viewheight` drops by the step and climbs back through `deltaviewheight`; landing hard squats it the same way.
- **View bob (`P_CalcHeight`):** a sine wave on the eye height, with a period of 20 tics and an amplitude from the square of your speed, capped at `MAXBOB` (16 units, so ±8).

## The problem

The map is 2.5D: every sector is a flat floor and ceiling at some height, never a slope or a room over a room. That's what made a 386 fast enough: the engine never needs a true 3D collision test. A thing is a box seen from above plus a height, and "can I go there?" is a handful of integer compares against the floors and ceilings the blockmap check already found. Gravity is one subtraction a tic. The bob is one table lookup. No FPU, no physics, all fixed point, and all deterministic, which demos depend on.

## The idea

One tic for the player, in vanilla's order:

```mermaid
sequenceDiagram
  participant G as Game.tick (P_Ticker)
  participant M as movePlayer (P_MovePlayer)
  participant C as calcHeight (P_CalcHeight)
  participant X as xyMovement (P_XYMovement)
  participant T as tryMove (P_TryMove)
  participant Z as zMovement (P_ZMovement)
  G->>M: turn; thrust only if on the ground (z ≤ floorz)
  G->>C: bob from momentum, ease viewheight, viewz = z + viewheight + bob
  G->>X: move by momx, momy
  X->>T: fits? head clear? step ≤ 24? (drop ≤ 24 unless MF_DROPOFF)
  T-->>X: moved: floorz, ceilingz updated
  X-->>G: friction only if on the ground
  G->>Z: if z ≠ floorz or momz ≠ 0
  Z-->>G: smooth step-up, fall by momz, land or bump the ceiling
  Note over G: leveltime++
```

What `P_TryMove` checks once the lines say the box fits (`tm*` are what `P_CheckPosition` found at the new spot):

```mermaid
flowchart TD
  A["checkPosition(x, y)"] -->|"a wall blocks"| N["blocked"]
  A -->|"tmfloorz, tmceilingz, tmdropoffz"| B{"tmceilingz − tmfloorz<br/>≥ height?"}
  B -->|no: doesn't fit| N
  B -->|yes| C{"tmceilingz − z<br/>≥ height?"}
  C -->|no: head would hit| N
  C -->|yes| D{"tmfloorz − z<br/>≤ 24?"}
  D -->|no: step too high| N
  D -->|yes| E{"MF_DROPOFF, or<br/>tmfloorz − tmdropoffz ≤ 24?"}
  E -->|no: over a ledge| N
  E -->|yes| Y["move; floorz = tmfloorz,<br/>ceilingz = tmceilingz"]
```

The player's vertical life:

```mermaid
stateDiagram-v2
  [*] --> OnGround
  OnGround --> Falling: floorz drops below z (walked off a ledge)
  Falling --> Falling: momz −= GRAVITY (−2 on the first tic)
  Falling --> OnGround: z ≤ floorz, land (squat if momz < −8)
  OnGround --> OnGround: step up ≤ 24, z snaps to floorz, eyes ease up
```

## Plan

- [x] `tryMove` height rules: fit, head room, 24-unit step (24 passes, 25 blocks), dropoff for things without `MF_DROPOFF`; store `floorz`/`ceilingz`. Plus `PTR_SlideTraverse`'s height checks.
- [x] `zMovement` (`P_ZMovement`) in `mobjMove.ts`: gravity per tic, landing, ceiling hits, smooth step-up and the hard-landing squat
- [x] `calcHeight` (`P_CalcHeight`) in `player.ts`: bob amplitude and phase, `viewheight`/`deltaviewheight`, ceiling clamp
- [x] Wire it up: the player spawns with heights; thrust and friction only on the ground; `playerThink` order and `leveltime`; pinned regression walking down stairs
- [x] Shell: the renderer uses `player.viewz`; Playwright walks MAP01's stairs, browser matches core, screenshots

## What we built

### `src/core/sim/map.ts` (test: `map.test.ts`)

The "may I go there?" check now asks about heights as well as walls.

- **`Mover`** gains `z` (feet), `height`, `floorz`/`ceilingz` (the floor and ceiling the box is between) and `flags`: the slice of `mobj_t` that moving needs.
- **`tryMove`** = `P_TryMove`. Once `checkPosition` says the walls let the box through, four height rules, in vanilla's order:
  ```ts
  if (tm.ceilingz - tm.floorz < thing.height) return false; // doesn't fit
  if (tm.ceilingz - thing.z < thing.height) return false; // must lower itself to fit
  if (tm.floorz - thing.z > MAXSTEP) return false; // too big a step up
  if (!(thing.flags & MF_DROPOFF) && tm.floorz - tm.dropoffz > MAXSTEP) return false; // don't stand over a dropoff
  ```
  Then it moves and takes the new `floorz`/`ceilingz`. It leaves `z` alone: getting the feet onto a step is `zMovement`'s job, later in the tic. `MAXSTEP` (24 units) is our name; vanilla writes `24*FRACUNIT` in each place.
- **`slideMove`**'s `PTR_SlideTraverse` now stops a trace at a two-sided line the thing can't get through: an opening too short, too high for the head, or a step of over 24. Before this, walking at a slant into a tall step stairstepped instead of sliding.

### `src/core/sim/mobjFlags.ts`

`MF_DROPOFF` (0x400), the first of `p_mobj.h`'s thing flags. The player has it, so they can walk off any ledge. Monsters (Lesson 35 on) won't have it, so they stay on their side of a drop of more than 24.

### `src/core/sim/mobjMove.ts` (test: `mobjMove.test.ts`)

Moving up and down, once per tic. `zMovement(mo, player)` = `P_ZMovement`:

1. **Smooth step-up** (players only): if the floor is now above the feet, `tryMove` has just let you onto a step. `viewheight` drops by the step, so the eyes stay put this tic, and `deltaviewheight = (VIEWHEIGHT − viewheight) >> 3` starts them back up.
2. `z += momz`.
3. **On the floor:** land. A player landing faster than 8 a tic squats (`deltaviewheight = momz >> 3`). **Above it:** gravity, `momz` −2 on the first tic of a fall, then 1 more each tic (`GRAVITY` = `FRACUNIT`).
4. **Head in the ceiling:** put it back under and stop rising.

The test's fall table, from 100 units up: 100, 98, 95, 91, 86, 80, 73, 65, 56, 46, 35, 23, 10, 0. The first tic doesn't move, because `z += momz` runs before gravity sets `momz`.

### `src/core/sim/player.ts` (tests: `player.test.ts`, `player.freedoom.test.ts`)

- **`Player`** gains the mobj's `z`, `height` (`PLAYERHEIGHT`, 56), `momz`, `floorz`, `ceilingz`, `flags`, and `player_t`'s eyes: `viewz`, `viewheight`, `deltaviewheight`, `bob`.
- **`placePlayer(level, x, y, angle)`** puts a player at rest with their feet on the floor of the sector under (x, y). Both `spawnPlayer` and the shell's debug teleport use it.
- **`calcHeight(player, leveltime)`** = `P_CalcHeight`: where the eyes are this tic.
  ```ts
  player.bob = (FixedMul(momx, momx) + FixedMul(momy, momy)) >> 2;  // speed², no square root; ≤ MAXBOB
  const angle = (409 * leveltime) & FINEMASK;                        // FINEANGLES / 20: a ~20-tic wave
  const bob = FixedMul(player.bob >> 1, finesine[angle]);            // ±8 units at most
  player.viewz = player.z + player.viewheight + bob;                 // then at least 4 under the ceiling
  ```
  On the ground it also eases `viewheight` back to 41. The push `deltaviewheight` grows by ¼ unit a tic, so a climb speeds up and a squat turns into a climb. The eyes never go below half of 41.
- **`movePlayer`** thrusts only with the feet on the ground (`z <= floorz`). **`xyMovement`** skips friction in the air. Off a ledge you keep your speed and can't steer.
- **`playerThink(level, player, cmd, leveltime)`** runs vanilla's order: `movePlayer` → `calcHeight` → `xyMovement` → `zMovement` (only if off the floor or moving vertically).
- `player.freedoom.test.ts` walks MAP01's staircase down and back up. It checks every floor in order, that falls never squat, and that the eyes ease up each step, and pins the end state to the bit.

### `src/core/game/Game.ts` (test: `Game.test.ts`)

`leveltime`: tics in this level, reset by `loadLevel`, passed to `playerThink` and incremented after it (as `P_Ticker` does after the thinkers). The pinned 175-tic run ends on the same x and y as in Lesson 33, since it never leaves the flat west room; the pin now includes the new fields.

### `src/core/ui/automap.ts`

The automap takes a `MapPlayer` (`x`, `y`, `angle`): all it ever read. Its tests no longer have to build a whole `Player`.

### Shell: `src/platform/browser/main.ts`, `debugHook.ts`

The 3D and projection views draw from `player.viewz`, not from "floor under the player + 41". `setPlayer` teleports through `placePlayer`, so the feet land on the floor there.

### `e2e/heights.spec.ts` and the older specs

`heights.spec` is the observable outcome. It drives the keyboard down MAP01's stairs, turns round and comes back up, checks the browser matches core on every tic and the frame at the bottom and at the end, prints the walk, and saves two screenshots.

`collision`, `slide` and `perspective` specs now draw their Node-side frame from `player.viewz`, because the browser's eyes include this tic's bob. `bsp.spec` no longer re-saves `16-subsector-walked.png` (that walk now drops down a step on the way and ends elsewhere), and `slide.spec` no longer re-saves Lesson 33's screenshots.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: in the air, the ceiling clamp is thrown away.** `P_CalcHeight`'s `!onground` branch sets `viewz = z + VIEWHEIGHT`, clamps it under the ceiling, then overwrites it with `z + viewheight`, unclamped. Pinned in `player.test.ts`.
- **VANILLA QUIRK: the bob drifts.** `FINEANGLES/20` is 409.6, truncated to 409. Twenty tics are 8180 fine angles, 12 short of a turn, so the wave comes back 0.07 units low and slides a little each cycle. Pinned.
- **`finesine[0]` is 25/65536, not 0**, so even at `leveltime` 0 the bob isn't quite zero.
- **The eyes lag the feet by a tic.** `calcHeight` runs before the move. The frame after a tic shows the body where it now is, with eyes placed from where it was. Falling down a stair, the eyes start dropping a tic after the feet (the "eyes above feet" column reads 43–46 mid-fall). Vanilla does the same.
- **Ledges: you fall when the whole box is off.** While you straddle the edge, `floorz` is the higher floor, so you hover with half your body over the drop. Only once the box clears the edge does `floorz` drop, and you fall from there.
- **Walking down stairs is falling.** A 16-unit step down is a 5-tic fall (`momz` −2 … −6). It never reaches the −8 that squats, so stairs feel smooth. Off a 24 step you land at −7: still no squat.
- **Stepping up is instant for the body, smooth for the eyes.** The feet snap up a whole step in one tic; `viewheight` hides it and eases back in about 7 tics, getting faster, never below 20.5.
- **The head-room rule uses the feet *now*.** `tmceilingz − z < height` blocks walking from a high floor into a low passage below it, even if you'd fit once you dropped. You have to drop first.
- **The bob is "on or off".** It's the square of the speed, capped at 16, so at walking speed (about 8 a tic: 64 / 4 = 16) it's already at the cap. Speeding up from rest is the only time you see a smaller bob.
- **Not built yet:** `MF_NOGRAVITY`, `MF_FLOAT`, `MF_NOCLIP`, `MF_TELEPORT`, lost souls and missiles in `P_ZMovement`/`P_TryMove` (Lessons 36 on); the "oof" sound on a hard landing (Lesson 53); dying players don't ease (Lesson 47); the weapon sway that uses `bob` (Lesson 42).

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/map.ts#tryMove` | `P_TryMove` (p_map.c), height checks |
| `src/core/sim/map.ts#slideMove` | `PTR_SlideTraverse` (p_map.c), height checks |
| `src/core/sim/mobjMove.ts#zMovement` | `P_ZMovement` (p_mobj.c) |
| `src/core/sim/player.ts#calcHeight` | `P_CalcHeight` (p_user.c) |
| `src/core/sim/player.ts#movePlayer` | `P_MovePlayer` (p_user.c), `onground` |
| `src/core/sim/player.ts#xyMovement` | `P_XYMovement` (p_mobj.c), no friction in the air |
| `src/core/sim/player.ts#placePlayer` | `P_SpawnPlayer` + `P_SpawnMobj` with `ONFLOORZ` (p_mobj.c) |
| `src/core/sim/player.ts#playerThink` | `P_PlayerThink` (p_user.c) + `P_MobjThinker` (p_mobj.c) |
| `src/core/sim/mobjFlags.ts#MF_DROPOFF` | `MF_DROPOFF` (p_mobj.h) |
| `src/core/game/Game.ts#leveltime` | `leveltime` (p_tick.c, `P_Ticker`) |

## Try it

```sh
npm run dev                 # http://localhost:5173/?view=3d, walk east out of the start room, down the stairs
npm test -- src/core/sim    # height rules, zMovement, calcHeight, the MAP01 stairs pin
npx playwright test e2e/heights.spec.ts --reporter=list
```

The Playwright run prints the walk (tics trimmed). "eyes" is `viewz − z`, the eyes above the feet:

```
tic   x        z        floorz   momz     eyes     viewz (units)
1     -95.22   0.00     0.00     0.00     41.00    41.00
8     -73.24   0.00     0.00     0.00     43.09    43.09     ← the bob building as you speed up
17    -19.78   0.00     0.00     0.00     35.54    35.54
18    -12.86   0.00     -16.00   -2.00    36.14    36.14     ← box off the top step: floor drops, momz −2
19    -5.95    -2.00    -16.00   -3.00    43.00    41.00
20    0.97     -5.00    -16.00   -4.00    44.00    39.00
21    7.89     -9.00    -16.00   -5.00    45.00    36.00
22    14.80    -14.00   -16.00   -6.00    46.00    32.00     ← falling, faster each tic (eyes lag a tic)
23    21.72    -16.00   -16.00   0.00     43.00    27.00     ← landed, too gently to squat
…                                                            (two more steps down, turn round at −48)
93    181.13   -48.00   -48.00   0.00     39.38    -8.62
94    175.95   -32.00   -32.00   0.00     22.38    -9.62     ← stepped up: feet +16 in a tic, eyes stay put
95    170.49   -32.00   -32.00   0.00     23.50    -8.50
96    164.75   -32.00   -32.00   0.00     25.14    -6.86
98    152.57   -32.00   -32.00   0.00     30.49    -1.51
100   139.59   -32.00   -32.00   0.00     38.85    6.85      ← eyes back up (plus the bob)
…
121   -20.59   0.00     0.00     0.00     24.56    24.56     ← the last step up, into the start room
125   -53.22   0.00     0.00     0.00     41.96    41.96
127   -69.63   0.00     0.00     0.00     48.49    48.49     ← full bob: about ±8 around 41
144   -207.74  0.00     0.00     0.00     47.15    47.15
```

The top of the staircase, east of the MAP01 start room, before the walk. The floor ahead falls away in 16-unit steps:

![The top of the staircase, looking east down it](img/34-top-of-stairs.png)

At the bottom (floor −48), turned round, looking back up the steps to the start room:

![The bottom of the staircase, looking back up](img/34-bottom-looking-up.png)

**Every stair and ledge in MAP01.** A one-off sweep (not a committed test) walked straight at every two-sided line from 24 units back, on each side where a player can stand: 482 crossings. 456 worked both before and after this lesson, and 15 hit real walls both times. The 10 that Lesson 33 allowed and Lesson 34 refuses are all correct: 7 have a closed door right behind the line, 2 a 48-unit step, 1 a 64-unit platform in the way. One crossing that used to stairstep now slides through.

## Quiz (optional)

1. Why does `tryMove` update `floorz` but not `z`, leaving the feet below the new floor until `zMovement` runs?
   <details><summary>Answer</summary>The gap between the two is the signal for the smooth step-up. `zMovement` sees `z < floorz`, knows a step just happened and how big, drops `viewheight` by exactly that much and then snaps the feet up. The eyes stay where they were, and `calcHeight` eases them up over the next few tics. If `tryMove` set `z` itself, the eyes would jump 16–24 units in one frame on every stair. It also keeps one place in charge of vertical movement: gravity, landing and step-ups all happen in `P_ZMovement`.</details>

2. Monsters don't have `MF_DROPOFF`. What would happen if they did, and why does the player need it?
   <details><summary>Answer</summary>Without the dropoff rule, a chasing monster would walk off any cliff it meets and end up stuck below, unable to climb back. The rule keeps monsters on their side of drops over 24 units, which level designers rely on (ledges as safe spots, monsters held in pits or on balconies). The player must be free to jump off ledges, as that's how you get around, so the player's flags include `MF_DROPOFF`.</details>

3. The bob uses `momx² + momy²` (via `FixedMul`), not the actual speed. Why, and what does it do to how the bob feels?
   <details><summary>Answer</summary>The actual speed needs a square root, which was slow on a 386 with no FPU; the sum of squares is two multiplies. The square grows fast: at walking speed (about 8 units a tic), 64 / 4 = 16 is already `MAXBOB`. So the bob is effectively on whenever you're moving at speed and only ramps up briefly as you accelerate from rest. That's why the bob looks the same whether you walk or run.</details>

4. You run off a high ledge holding forward. Why can't you steer while falling, and why don't you slow down?
   <details><summary>Answer</summary>`P_MovePlayer` only applies thrust when `onground` (`z <= floorz`), so the keys do nothing in the air (you can still turn). `P_XYMovement` returns before friction when `z > floorz`, so momentum isn't reduced either. You keep exactly the momentum you left the ledge with until you land. That's how running jumps over gaps work in Doom, which has no jump key.</details>

5. In mid-air under a low ceiling, the eyes can end up above the ceiling for a tic. Where does that come from, and would "fixing" it be safe?
   <details><summary>Answer</summary>`P_CalcHeight`'s in-air branch clamps `z + VIEWHEIGHT` under the ceiling and then overwrites `viewz` with `z + viewheight`, so the clamp is lost. `viewz` is only used to draw, not by the sim, so fixing it wouldn't desync demos. But it would change rendered frames (and our pinned framebuffer hashes) from vanilla's, and the project's rule is to reproduce visible quirks faithfully and mark them. So we keep it and comment it as a `VANILLA QUIRK`.</details>

## Further reading
- linuxdoom-1.10: `p_map.c` (`P_TryMove`, `PTR_SlideTraverse`), `p_mobj.c` (`P_ZMovement`, `P_XYMovement`'s friction), `p_user.c` (`P_CalcHeight`, `P_MovePlayer`).
- Doom Wiki: *Player* (height 56, view height 41), *Step*, *Gravity*, *View bobbing*.
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the playsim chapter.

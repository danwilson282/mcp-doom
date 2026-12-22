# Lesson 39c: Damaging floors, secrets & timed doors

**Goal:** Floors that hurt, secrets that are counted, and doors on a timer.
**Branch:** lesson/39c-damaging-floors-secrets-timed-doors · **Date:** 2026-12-22

## Observable outcome

Standing in slime hurts on every 32nd tic: a real-WAD test stands the player in Freedoom2 MAP03's nukage (sector 163, special 7) and prints their health tic by tic (`npm test -- src/core/sim/specials/sectorSpecials.freedoom`). In the browser (`npm run dev`, MAP01), the tic overlay counts secrets found as you walk into MAP01's three secret sectors; an e2e spec teleports the player into one and checks the count goes from 0/3 to 1/3 (`npm run test:e2e -- secrets`).

## In plain English

Some floors are dangerous: toxic slime, lava. Some rooms are hiding places the map's author wants to reward you for finding. And some doors run on a timer instead of a switch. All three are labels the mapper sticks on a room ("this sector's special is 7"). Once every tic, the engine reads the label of the room the player is standing in. On a slime floor that means "take a bite of health, but only once every 32 tics, and only if your feet are actually on the floor". On a secret it means "add one to the secrets found, then peel the label off so it can't count twice". Timed doors are ordinary doors that get a long countdown when the level starts. Without all this, slime would be a pretty green carpet and nobody would know a secret had been found.

## Key concepts

- **Sector specials that stay**: after Lesson 39b's lights clear their numbers, the specials still on a sector at level start (4, 5, 7, 9, 11, 16) are the ones that act on a *player standing in it*.
- **`P_PlayerInSpecialSector`**: called from the player's think, every tic, for the sector under the player's centre, but only when the feet are exactly on its floor (falling or jumping onto slime doesn't hurt yet).
- **Damage on a 32-tic beat**: `leveltime & 0x1f` is 0 one tic in 32, about once a second, so slime takes 5, 10 or 20 health a second, not every tic. The radiation suit (Lesson 40) skips it.
- **Secrets**: special 9 is counted at level start (`totalsecret`) and, the first tic a player stands in it, added to their `secretcount` and cleared, so it counts once.
- **Timed doors**: two door kinds the sector specials start at level start, 10 (an open door that closes after 30 seconds) and 14 (a closed door that opens after 5 minutes), and one the lines 16/76 start: close now, reopen after 30 seconds (`close30ThenOpen`).

## The problem

A 1993 engine can't afford a general trigger or scripting system: no per-room scripts, no event callbacks, just a few bytes per sector. So the behaviour is a fixed menu, picked by a number in the map, and checked by one `switch` statement in the player's think. Damage on every 32nd tic (a bitmask on the tic counter, no division) keeps the rule cheap and, because the tic counter is the same on every machine, deterministic: a demo replays the same hurt on the same tic. Timed doors reuse the ordinary door thinker with a long first wait, so there's nothing new to run.

## The idea

Who looks at the floor's label, and when:

```mermaid
sequenceDiagram
  participant G as Game.tick
  participant P as playerThink
  participant S as playerInSpecialSector
  participant D as damageMobj
  G->>P: this tic's cmd
  P->>P: move, calcHeight
  P->>S: sector under the player has a special
  alt feet not on the floor
    S-->>P: nothing (still falling)
  else 5, 7, 16, 4, 11 and leveltime & 31 is 0
    S->>D: 10, 5 or 20 damage
  else 9 (secret)
    S->>S: secretcount++, special = 0
  end
  P->>P: use lines
```

The timed doors as states of the one door thinker (`T_VerticalDoor`'s `direction`):

```mermaid
stateDiagram-v2
  state "sector 10: close in 30 s" as s10
  state "sector 14: raise in 5 min" as s14
  state "lines 16/76: close30ThenOpen" as l16
  s10 --> Waiting: direction 0, count 1050
  Waiting --> Down: count runs out (normal)
  Down --> [*]: closed
  s14 --> InitialWait: direction 2, count 10500
  InitialWait --> Up: count runs out, becomes normal
  Up --> Waiting2: open, wait 150
  Waiting2 --> Down2: count runs out
  Down2 --> [*]: closed
  l16 --> Down3: direction −1
  Down3 --> Waiting3: closed, count 1050
  Waiting3 --> Up3: count runs out
  Up3 --> [*]: open again
```

## Plan

- [x] 1. Timed doors in `doors.ts`: `close30ThenOpen` and `raiseIn5Mins` in `VerticalDoor`, `spawnDoorCloseIn30`, `spawnDoorRaiseIn5Mins`, and `evDoDoor`'s `close30ThenOpen`
- [x] 2. The sector part of `spawnSpecials`: 9 (`World.totalsecret`), 10, 14
- [x] 3. `playerInSpecialSector` in `sectorSpecials.ts`: damage floors and secrets (`Player.secretcount`), called from `playerThink`
- [x] 4. Lines 16 and 76 in the walk-over dispatch
- [x] 5. Real-WAD checks: MAP03's nukage (health per tic, printed), MAP01's secrets
- [x] 6. Secrets in the tic overlay and debug hook, with an e2e spec

## What we built

### `src/core/sim/specials/doors.ts`: the timed doors (test: `doors.test.ts`)
The door thinker from Lesson 37, taught two more door types. Nothing new runs: a timed door is an ordinary door with a long first wait.

- **`DoorType`** gains `'close30ThenOpen'` and `'raiseIn5Mins'`; **`VerticalDoor.direction`** gains `2`, "the first wait, before anything moves".
- **`spawnDoorCloseIn30(world, sec)`** (`P_SpawnDoorCloseIn30`, sector 10): a `'normal'` door that starts out already *waiting at the top*:

  ```ts
  const door = newDoor(world, sec, 'normal');
  sec.special = 0;
  door.direction = 0;
  door.topcountdown = THIRTY_SECONDS;   // 30 * 35 = 1050 tics
  ```

  When the count runs out, the normal-door branch closes it and it's done.
- **`spawnDoorRaiseIn5Mins(world, sec)`** (`P_SpawnDoorRaiseIn5Mins`, sector 14): `direction = 2`, `topcountdown = 5 * 60 * 35` (10,500 tics), heading for 4 below the lowest ceiling around. In `think()`:

  ```ts
  case 2:
    // Initial wait: five minutes, then an ordinary door, opening.
    if (!--this.topcountdown && this.type === 'raiseIn5Mins') {
      this.direction = 1;
      this.type = 'normal';
    }
  ```

- **`close30ThenOpen`** (lines 16, 76): `evDoDoor` sets `topheight = sec.ceilingheight` (it reopens to where its ceiling is *now*) and `direction = -1`. When it reaches the floor it doesn't finish. Instead it waits (`direction = 0`, 1050 tics), and when the count runs out it goes back up (`direction = 1`), finishing once it's open.

### `src/core/sim/specials/specials.ts`: the sector part of `spawnSpecials` (test: `specials.test.ts`)
Three more cases in the same sector loop as the lights, in sector-number order:

```ts
case 9:  world.totalsecret++; break;               // SECRET SECTOR: the special stays
case 10: spawnDoorCloseIn30(world, sector); break; // DOOR CLOSE IN 30 SECONDS
case 14: spawnDoorRaiseIn5Mins(world, sector); break; // DOOR RAISE IN 5 MINUTES
```

A secret keeps its 9: clearing it is the player's job. `World.totalsecret` (spawn.ts) is the level's total, for the end-of-level tally (Lesson 52).

### `src/core/sim/specials/sectorSpecials.ts` → `playerInSpecialSector` (tests: `sectorSpecials.test.ts`, `sectorSpecials.freedoom.test.ts`)
"The floor under you does something." Called from `playerThink` every tic that the sector under the player's centre has a special:

```ts
if (player.mo.z !== sector.floorheight) return;   // falling, not all the way down yet?
const bite = !(world.leveltime & 0x1f);            // one tic in 32
switch (sector.special) {
  case 5:  if (bite) damageMobj(world, player.mo, 10); break;  // HELLSLIME
  case 7:  if (bite) damageMobj(world, player.mo, 5);  break;  // NUKAGE
  case 16: case 4: if (bite) damageMobj(world, player.mo, 20); break;  // SUPER HELLSLIME, STROBE HURT
  case 9:  player.secretcount++; sector.special = 0; break;    // SECRET: once
  case 11: if (bite) damageMobj(world, player.mo, 20); break;  // E1M8's floor (the exit: Lesson 48)
  default: throw new Error(`P_PlayerInSpecialSector: unknown special ${sector.special}`);
}
```

- `0x1f` is 31 (binary `11111`): AND keeps the tic counter's low five bits, all zero one tic in 32. Every slime floor in the level bites on the same tic.
- The damage goes through Lesson 38c's `damageMobj`, so each bite rolls `P_Random` once (the flinch). The tics between roll nothing, and that is part of demo sync.
- The `default` mirrors vanilla's `I_Error`. A scan of every map in Freedoom 1, Freedoom 2 and the shareware IWAD found no unknown specials.

### `src/core/sim/player.ts`: the call, and `Player.secretcount` (test: `sectorSpecials.test.ts`)
`P_PlayerThink`'s order: move (or count down a teleport freeze), place the eyes, **let the sector act**, then use lines.

```ts
calcHeight(player, leveltime);
if (player.mo.subsector.sector.special) playerInSpecialSector(world, player);
```

`secretcount: 0` is set where players are made (`spawnPlayer`, and `test/helpers/thingAt.ts`).

### `src/core/sim/specials/crossing.ts`: lines 16 and 76 (test: `crossing.test.ts`)
Two rows in the walk-over dispatch: 16 (W1, then cleared) and 76 (WR) both call `evDoDoor(world, line, 'close30ThenOpen')`. Monsters can't trigger either.

### The browser shell: secrets on screen (tests: `ticOverlay.test.ts`, `e2e/secrets.spec.ts`)
- `ticOverlay.ts`: `OverlayState.secrets` (optional) adds a line `secrets   1/3` to the tic overlay. `main.ts` fills it from `game.player.secretcount` and `game.world.totalsecret`.
- `debugHook.ts`: `WorldSummary` gains `totalsecret` and `secretcount`, so specs (and, later, an agent) can read them. `e2e/mobjs.spec.ts` compares the whole summary, so it now expects these too, with the total taken from core's world.

## Gotchas & vanilla quirks

- **The first tic of a level bites.** `leveltime` is 0 during the level's first tic, and `0 & 31` is 0, so a player who starts in slime is hurt at once and then every 32 tics after that (tics 0, 32, 64, …).
- **VANILLA QUIRK: "on the floor" is the sector's floor, not `floorz`.** The check is `mo.z === sector.floorheight` for the sector under the player's *centre*. If your centre is over slime but a ledge (or a thing) holds your feet up, you're safe. You're also safe on the tic you're still falling.
- **VANILLA QUIRK: the suit leaks on 16 and 4.** Vanilla's test is `!ironfeet || P_Random() < 5`. Without a suit the roll is skipped (`||` short-circuits). With a suit it rolls *every* tic you stand there, and about 2% of rolls let the bite through if it's a bite tic. That waits for the suit in Lesson 40, but it matters for demo sync then.
- **VANILLA QUIRK: the close-in-30 door has no `topheight` or `topwait`.** `P_SpawnDoorCloseIn30` never sets them, so in vanilla they hold whatever was left in that memory. They only matter if something blocks the door while it closes and it goes back up. Ours goes back to where it started and waits VDOORWAIT.
- **Secrets count once because the label comes off.** After `special = 0`, `playerThink` doesn't even call `playerInSpecialSector` for that sector. A secret that's also a door (MAP01's sector 85) only counts once its door is open and you walk in.
- **A secret only counts with your feet on its floor**, like the slime: a jump that passes over a secret ledge and lands back outside it doesn't count.
- **`raiseIn5Mins` from a line does nothing.** `evDoDoor` given that type sets no direction (as in vanilla), so the door sits still. Only sector 14 can start one.
- **Not here yet: the radiation suit (Lesson 40) and the E1M8 exit (Lesson 48).** Special 11 only hurts for now: no god mode to clear, no exit at 10 health.
- **Player health is the body's.** Vanilla keeps `player->health` and `mo->health` in step. We only have `mo.health` until player stats arrive (Lesson 40), and armour or the easiest skill's half damage don't apply yet (Lesson 47).

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/specials/sectorSpecials.ts#playerInSpecialSector` | `P_PlayerInSpecialSector` (p_spec.c) |
| `src/core/sim/specials/specials.ts#spawnSpecials` (9, 10, 14) | `P_SpawnSpecials` (p_spec.c) |
| `src/core/sim/specials/doors.ts#spawnDoorCloseIn30` | `P_SpawnDoorCloseIn30` (p_doors.c) |
| `src/core/sim/specials/doors.ts#spawnDoorRaiseIn5Mins` | `P_SpawnDoorRaiseIn5Mins` (p_doors.c) |
| `src/core/sim/specials/doors.ts#VerticalDoor` (`close30ThenOpen`, `raiseIn5Mins`, direction 2) | `T_VerticalDoor` (p_doors.c) |
| `src/core/sim/specials/doors.ts#evDoDoor` (`close30ThenOpen`) | `EV_DoDoor` (p_doors.c) |
| `src/core/sim/specials/crossing.ts#crossSpecialLine` (16, 76) | `P_CrossSpecialLine` (p_spec.c) |
| `src/core/sim/player.ts#playerThink` (the sector check) | `P_PlayerThink` (p_user.c) |
| `Player.secretcount`, `World.totalsecret` | `player_t.secretcount` (d_player.h), `totalsecret` (g_game.c) |

## Try it

**Slime, printed** (`npm test -- src/core/sim/specials/sectorSpecials.freedoom`): the player stands still in MAP03's nukage pool (sector 163, special 7):

```
tic  leveltime  health
  0          0      95  ← bite
  1          1      95
  2          2      95
 30         30      95
 31         31      95
 32         32      90  ← bite
 33         33      90
 62         62      90
 63         63      90
 64         64      85  ← bite
 65         65      85
 96         96      80  ← bite
```

(The quiet tics in between are left out of the printout.)

**Secrets in the browser:** `npm run dev`, MAP01, and watch the bottom line of the tic overlay (top left): `secrets   0/3`. Find the closet behind the secret door (sector 85, opened by the wall at line 198/948 or the switch at 447), or the rooms at sectors 130 and 175, and it ticks up. The e2e check (`npm run test:e2e -- secrets`) teleports into two of them: `0/3 → 1/3 → 2/3`, and standing still in a secret for 10 more tics adds nothing.

**Timed doors** (`npm test -- src/core/sim/specials/doors.test -t "timed doors"`): an open sector 10 waits 1049 tics, turns on the 1050th, and is closed 55 tics later; a sector 14 sits for 10,500 tics and then behaves like an ordinary door; `close30ThenOpen` closes, stays shut 1050 tics and reopens to its old height. No map in Freedoom 2's first twelve uses sectors 10 or 14; MAP09's line 1231 is a W1 16.

## Quiz (optional)

1. **Why does slime hurt on `leveltime & 0x1f` rather than counting 32 tics from when you stepped in?**
   <details><summary>Answer</summary>It needs no state: no per-player or per-sector timer to start, reset or save, just one AND on the level clock that already exists. It's also cheap (no division on a 386) and deterministic: the same tics bite in every replay. The cost is that stepping in just before a bite tic hurts almost at once, and stepping in just after gives you nearly a second.</details>

2. **A player runs across a strip of nukage 2 tics wide, timing it between bites. Do they take damage? What if they jumped and landed in it?**
   <details><summary>Answer</summary>Only if one of the tics their feet are on the strip's floor is a bite tic (`leveltime` a multiple of 32). Crossing between bites is free. Jumping doesn't help or hurt in itself: mid-air (`z` above the sector's floor) never counts, so only the tics after landing do.</details>

3. **Why does a secret set its sector's special to 0, instead of the player keeping a list of secrets found?**
   <details><summary>Answer</summary>One byte write, no memory to allocate, and the next tic `playerThink` doesn't even call the check (the sector has no special). It also makes the secret count once for the whole game, not once per player (in co-op the first finder gets it). The level's total was already counted at spawn (`totalsecret`), so nothing else needs the 9.</details>

4. **Sector 14 opens after 5 minutes. Why is it implemented as a door with `direction = 2` that turns into a `normal` door, rather than a new thinker type?**
   <details><summary>Answer</summary>Once it starts moving it's exactly a normal door (open, wait 150, close, and reopen if blocked), so reusing `T_VerticalDoor` means the up/down/crush logic exists once. The only new behaviour is a long first wait, which is one more state on a field the door already has. Fewer thinker kinds also means fewer things for savegames (Lesson 56) to know about.</details>

5. **`playerInSpecialSector` throws on an unknown special. Why copy vanilla's quit here, and when could that be a problem?**
   <details><summary>Answer</summary>Fidelity: a map vanilla can't play shouldn't silently play differently here, and the error points straight at the broken sector. It only fires when a player *stands* in such a sector, so a map with junk specials loads fine and only fails when you walk in. A port that loads Boom-style maps (generalised sector specials, numbers above 31) would have to handle those first.</details>

## Further reading

- linuxdoom-1.10 `p_spec.c` (`P_PlayerInSpecialSector`, `P_SpawnSpecials`) and `p_doors.c`.
- Doom Wiki: "Sector types", "Linedef types" (16, 76), "Secret", "Radiation shielding suit" (the leak on 16 and 4).
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the playsim's tic order.

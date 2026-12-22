# Lesson 40b: Ammo, weapons & power-ups

**Goal:** Pick up ammo, weapons, the backpack and the power-ups.
**Branch:** lesson/40b-ammo-weapons-power-ups · **Date:** 2026-12-22

## Observable outcome

In the browser (`npm run dev`, Freedoom2 MAP01), the tic overlay gains an ammo line (`ammo      bullets 50/200   shells 0/50   cells 0/300   rockets 0/50`), a weapons line (the guns you own) and, while any are running, a power-ups line. Walk over the two clips in the strip south-west of the start (around (−90, −840)), or onto the shotgun in the east room (1536, −160) from the higher floor east of it, and watch the numbers go up. An e2e spec (`npm run test:e2e -- ammo`) walks into them and checks the stats and the overlay. A unit test stands a player in hellslime with and without the radiation suit and prints their health tic by tic (`npm test -- src/core/sim/specials/sectorSpecials.test.ts -t nukage`): without the suit 10 health goes every 32 tics; with it, none.

## In plain English

The player now carries a backpack's worth of stuff besides health: four kinds of ammunition (bullets, shells, rockets, energy cells), up to nine weapons, and power-ups that last for a while (a suit that keeps slime off, invisibility, invulnerability, night vision, a full map, berserk strength). Walking over a box of shells is like scanning an item at a till: it adds a fixed number to your shells count, but never past the limit of how many you can carry, and if your pockets are already full it stays on the floor. A weapon gives you the gun *and* a couple of clips for it. Power-ups are timers: the suit lasts 60 seconds, counted down one tick at a time, and the slime check from Lesson 39c now asks "is the suit on?" before it hurts you.

## Key concepts

- **Ammo types**: four counts (`am_clip` bullets, `am_shell`, `am_cell`, `am_misl` rockets), each with a maximum (`maxammo`: 200, 50, 300, 50) and a "clip" size (`clipammo`: 10, 4, 20, 1), how much one small pickup gives.
- **`P_GiveAmmo`**: adds `num` clips' worth, or half a clip for an item a monster dropped; doubled on the easiest and the hardest skill; capped at the maximum; refused if already full. If you had none of that ammo, it may pick a better gun for you (`pendingweapon`).
- **The backpack**: the first one doubles every maximum; every one gives a clip of each ammo.
- **`P_GiveWeapon`**: owning a weapon is one flag per gun (`weaponowned`). Picking one up gives two clips of its ammo (one if dropped) and lines it up to switch to (`pendingweapon`) if it's new; it's refused only if you get neither the gun nor any ammo. In co-op the weapon stays on the floor for the other players.
- **`P_GivePower`**: power-ups are counters in `powers[]`. Four are timers (invulnerability 30 s, invisibility 60 s, the radiation suit 60 s, light amplification 120 s) that `P_PlayerThink` counts down; berserk counts *up* (it heals you to 100 and its red tint fades as the count grows); the computer map just turns on.
- **The radiation suit**: Lesson 39c's slime check skips the damage while `powers[pw_ironfeet]` is on, and the screen goes green (the radiation palette), flickering in its last seconds.

## The problem

In 1993 there's no inventory system, no item database, no scripting: an item is "whatever its sprite is", and touching one runs a branch of one big `switch` in `P_TouchSpecialThing`. Everything about the player's kit is a handful of small integer arrays (`ammo[4]`, `maxammo[4]`, `weaponowned[9]`, `powers[6]`), so a save or a network packet stays tiny, and checking "do I have the shotgun?" is a single array read on a 386. Power-up durations are tic counts (60 s × 35 = 2100) decremented once a tic, because there is no clock to compare against, and a timer that lives in the sim is the same in every replay of a demo.

## The idea

What touching an item does now, by kind:

```mermaid
flowchart TD
  T["touchSpecialThing(item)"] --> K{"item's sprite"}
  K -->|"CLIP AMMO SHEL SBOX ROCK BROK CELL CELP"| A["giveAmmo(type, clips)<br/>dropped CLIP: half a clip"]
  K -->|BPAK| B["first one: maxammo × 2<br/>then giveAmmo(each type, 1)"]
  K -->|"SHOT SGN2 MGUN LAUN PLAS BFUG CSAW"| W["giveWeapon(weapon)<br/>owned flag + 2 clips (1 if dropped)"]
  K -->|"PINV PSTR PINS SUIT PMAP PVIS"| P["givePower(power)<br/>start its counter"]
  A --> R{"gave anything?"}
  B --> R
  W --> R
  P --> R
  R -->|no| L["leave it on the floor"]
  R -->|yes| D["itemcount, remove it, bonuscount += 6"]
```

How `giveAmmo` works out the amount:

```mermaid
flowchart LR
  N["num clips<br/>(0 = dropped)"] --> C{"num = 0?"}
  C -->|yes| H["clipammo / 2"]
  C -->|no| M["num × clipammo"]
  H --> S{"skill baby<br/>or nightmare?"}
  M --> S
  S -->|yes| X["× 2"]
  S -->|no| Y["as is"]
  X --> Cap["ammo += it,<br/>capped at maxammo"]
  Y --> Cap
```

A power-up's life, tic by tic (the radiation suit):

```mermaid
stateDiagram-v2
  [*] --> Off
  Off --> On: pick up (powers = 2100)
  On --> On: each tic powers-- (no slime damage, green palette)
  On --> Flicker: powers ≤ 128
  Flicker --> Flicker: green only when powers & 8
  Flicker --> Off: powers reaches 0
  On --> On: another suit: back to 2100
```

## Plan

- [x] 1. Items and the player's kit: ammo, weapon and power enums, `maxammo`/`clipammo`, `weaponinfo`'s ammo column, power durations; the player's `ammo`, `maxammo`, `weaponowned`, `powers`, `backpack`, `readyweapon`/`pendingweapon` as `G_PlayerReborn` sets them.
- [x] 2. `giveAmmo` (clips, dropped half, skill doubling, cap, refusal, the weapon switch from empty) and the ammo and backpack rows of `touchSpecialThing` (which now gets the world's rules).
- [x] 3. `giveWeapon` and the weapon rows (two clips or one dropped, new weapon switches, refusal, co-op keeps weapons on the floor).
- [x] 4. `givePower` and the power rows; countdowns in `playerThink` (invisibility's MF_SHADOW, berserk counting up); the suit in `playerInSpecialSector`, with its per-tic leak on 16/4.
- [x] 5. Palettes: berserk's red fade and the radiation green in `playerPalette`.
- [x] 6. The shell: ammo and weapons in the overlay and `stats()`; e2e spec walking into the clips and the shotgun.

## What we built

### `src/core/sim/items.ts`: the item tables (`items.test.ts`)

The numbering everything else indexes by. `am_clip`/`am_shell`/`am_cell`/`am_misl` (and `am_noammo` = 5), the nine `wp_*` weapons, and the six `pw_*` power-ups, all in vanilla's order: demos and saves store them as plain numbers. Next to them:

```ts
export const maxammo: readonly number[] = [200, 50, 300, 50];
export const clipammo: readonly number[] = [10, 4, 20, 1];
```

The `weaponinfo` table has only its `ammo` column so far (fist and chainsaw `am_noammo`); each weapon's states come with Lesson 42. The power durations are `30/60/60/120 × 35` tics. `TICRATE` is restated here because importing the game loop from the sim would make an import cycle.

### `src/core/sim/player.ts`: the player's kit (`player.test.ts`, `spawn.test.ts`)

The player record gains the kit: `ammo`, `maxammo`, `backpack`, `weaponowned`, `readyweapon`, `pendingweapon` and `powers`. `newPlayer` (our `G_PlayerReborn`) starts everyone with a fist, a pistol and 50 bullets, and gives each player their **own copy** of `maxammo` (`[...maxammo]`), so a backpack doubles that player's limits and not the shared table.

`playerThink` ends with the counters:

```ts
if (powers[pw_strength]) powers[pw_strength]++;       // berserk counts up
if (powers[pw_invulnerability]) powers[pw_invulnerability]--;
if (powers[pw_invisibility] && !--powers[pw_invisibility]!) player.mo.flags &= ~MF_SHADOW;
if (powers[pw_infrared]) powers[pw_infrared]--;
if (powers[pw_ironfeet]) powers[pw_ironfeet]--;
```

`playerStats` now copies the kit too (the arrays as copies, so the debug hook can't change the player).

### `src/core/sim/interaction.ts`: the give functions (`interaction.test.ts`)

`touchSpecialThing(world, special, toucher)` now takes the world's rules (`PickupWorld`: skill, netgame, deathmatch), because ammo depends on the skill and weapons on the kind of game. `newWorld` (`spawn.ts`) sets the level's hook as a closure over the world, so `checkThing` still calls it with two arguments.

- **`giveAmmo`** (`P_GiveAmmo`): `num` clips of `clipammo` each, or half a clip when `num` is 0 (a dropped item); doubled on `sk_baby` and `sk_nightmare`; capped at the player's `maxammo`; false if already full. If you had *none* of that ammo, it may line up a better gun (`pendingweapon`): bullets switch the fist to the chaingun (or pistol), shells and cells take over from the fist or pistol, rockets only from the fist.
- **`giveWeapon`** (`P_GiveWeapon`): two clips (one if dropped), the owned flag, and a switch if new; true if it gave the weapon *or* any ammo. In a co-op net game a placed weapon gives everything on the first touch but returns false, so it stays on the floor.
- **`givePower`** (`P_GivePower`): the four timers restart from the top; invisibility sets `MF_SHADOW`; berserk heals like a medikit (`giveBody(100)`) and sets its counter to 1; the computer map is refused if already on.
- The rows of `touchSpecialThing`: each ammo sprite maps to a kind and a number of clips (`AMMO_ITEMS`); only `CLIP` has a half-size dropped version. `BPAK` doubles the maximums once and gives a clip of each. The weapon sprites map to `wp_*` (`WEAPON_ITEMS`); only the guns monsters can drop (`MGUN`, `SHOT`, `SGN2`) look at `MF_DROPPED`. `PSTR` also lines up the fist. Only the keys are left (`NOT_BUILT`, Lesson 40c).

### `src/core/sim/specials/sectorSpecials.ts`: the suit (`sectorSpecials.test.ts`)

```ts
const suit = player.powers[pw_ironfeet] !== 0;
case 5:  if (!suit && bite) damageMobj(world, player.mo, 10);
case 16: case 4:
  if ((!suit || world.rng.pRandom() < 5) && bite) damageMobj(world, player.mo, 20);
```

7 and 5 are fully blocked; 16 and 4 leak 2% of the time; 11 (the finale floor) ignores the suit.

### `src/core/ui/screenFlash.ts`: red and green (`screenFlash.test.ts`)

`playerPalette` now follows `ST_doPaletteStuff`'s order: berserk's red (as if `12 - (counter >> 6)` tics of damage were left, so 2 steps into the reds, then 1, then gone after 768 tics), then the gold pickup flash, then the suit's green (`RADIATIONPAL`) while more than 128 tics are left or bit 3 of the counter is set. The shell's `followFlash` needed no change.

### The shell: `ticOverlay.ts`, `main.ts` (`ticOverlay.test.ts`, `e2e/ammo.spec.ts`)

`overlayText` takes a `kit` (main passes the player) and adds three lines after the secrets: ammo of its maximum, the weapons owned by name, and the running power-ups with their counters (only when there are any). The debug hook's `stats()` returns the kit through `playerStats`.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: the suit leaks on 16 and 4, and rolls dice every tic.** `!powers[pw_ironfeet] || P_Random() < 5` is tested *before* the 32-tic clock, so a player in a suit standing on super hellslime uses one P_Random a tic, bite or not. That costs the player nothing but moves every later roll along: a demo that skipped them would drift.
- **"0 clips" means "dropped".** `P_GiveAmmo`'s `num` doubles as a flag: 0 gives half a clip. A dropped clip on skill 0 or 4 is doubled back up to 10.
- **The empty-pocket switch.** `giveAmmo` lines up a better gun only if you had *none* of that ammo. That's why picking up a shotgun you already own still switches to it when you were out of shells.
- **Co-op weapons return false on purpose.** The `false` is what keeps the weapon on the floor for the next player; the flash is added inside `giveWeapon` because `touchSpecialThing` bails out before its own `bonuscount += BONUSADD`.
- **The backpack is always taken**, even with full pockets: vanilla ignores what its `giveAmmo` calls return.
- **Timers restart, they don't stack.** A second suit sets the counter back to 2100, not 2100 more. Berserk restarts at 1, which brings its red back.
- **Berserk never stops counting.** Its counter goes up by one a tic for the rest of the level; the tint is gone at 768 and it stays on as the strong punch (Lesson 43).
- **`pendingweapon` is set but nothing reads it yet.** Raising and lowering weapons is Lesson 42's.
- **Powers that change the picture aren't drawn yet.** Invisibility sets `MF_SHADOW` but the renderer has no fuzz effect yet. Light amplification and invulnerability change the colormap (`fixedcolormap`) and the computer map changes the automap; all of that is Lesson 40d. The counters all run, so the sim and demos are already right.
- **No altdeath.** Vanilla's `deathmatch == 2` (weapons picked up as usual) isn't possible with our on/off `deathmatch`.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/items.ts` | `ammotype_t`, `weapontype_t`, `powertype_t` (doomdef.h), `weaponinfo` (d_items.c) |
| `src/core/sim/interaction.ts#giveAmmo` | `P_GiveAmmo` (p_inter.c) |
| `src/core/sim/interaction.ts#giveWeapon` | `P_GiveWeapon` (p_inter.c) |
| `src/core/sim/interaction.ts#givePower` | `P_GivePower` (p_inter.c) |
| `src/core/sim/player.ts#playerThink` (power countdowns) | `P_PlayerThink` (p_user.c), the counters |
| `src/core/sim/player.ts#newPlayer` (the kit) | `G_PlayerReborn` (g_game.c) |
| `src/core/sim/interaction.ts#touchSpecialThing` (ammo, weapon, power rows) | `P_TouchSpecialThing` (p_inter.c) |
| `src/core/sim/specials/sectorSpecials.ts#playerInSpecialSector` (the suit) | `P_PlayerInSpecialSector` (p_spec.c) |
| `src/core/ui/screenFlash.ts#playerPalette` (berserk, radiation) | `ST_doPaletteStuff` (st_stuff.c) |

## Try it

```sh
npm run dev                  # Freedoom2 MAP01: walk over the clips south-west of the start, or the shotgun in the east room
npm run test:e2e -- ammo
npm test -- src/core/sim/interaction.test.ts src/core/ui/screenFlash.test.ts
npm test -- src/core/sim/specials/sectorSpecials.test.ts -t nukage   # prints the suit table
```

Standing still in hellslime (special 5), with and without the suit:

```
hellslime (5), standing still
tic  no suit    suit  suit tics left
  0      90     100  2099
  1      90     100  2098
 31      90     100  2068
 32      80     100  2067
 33      80     100  2066
 64      70     100  2035
 96      60     100  2003
```

The walk the e2e spec makes onto the shotgun, simulated in Node (from (1590, −160) facing west, forward held for 6 tics):

```
tic  x       ammo        weapons    pending  bonus
  6  1572.6  50,0,0,0    110000000  1        0
  7  1569.5  50,8,0,0    111000000  2        6     ← shotgun touched: 2 clips of shells, owned, lined up
  9  1564.2  50,8,0,0    111000000  2        4
 13  1556.3  50,8,0,0    111000000  2        0
```

The overlay after both clips:

```
ammo      bullets 70/200   shells 0/50   cells 0/300   rockets 0/50
weapons   fist pistol
```

## Quiz (optional)

1. A zombie drops a clip on Nightmare, and you walk over it with 195 bullets. How many do you end up with, and what if you had 200?
   <details><summary>Answer</summary>A dropped clip is "0 clips": half of 10 = 5, doubled on Nightmare to 10, so 195 + 10 = 205, capped at 200. At exactly 200 (`ammo == maxammo`) it's refused and stays on the floor. With a backpack the cap would be 400 and you'd have 205.</details>

2. Why does `newPlayer` copy `maxammo` instead of pointing at the table? What would go wrong in a two-player game if it didn't?
   <details><summary>Answer</summary>The backpack doubles `player.maxammo` in place. With a shared array, the first backpack would double the limit for every player (and every later game in the same process, such as the next test or the next headless agent), and the second player's backpack would double it again to 4×.</details>

3. You're holding the pistol with 0 shells and you own the shotgun. You pick up a box of shells. What happens to `pendingweapon`? And if you'd had 1 shell?
   <details><summary>Answer</summary>With 0 shells, `giveAmmo` sees you were empty and, since you're on the fist or pistol and own the shotgun, lines up the shotgun. With 1 shell it returns before the switch: vanilla assumes you were on the pistol on purpose.</details>

4. With the suit on, standing on super hellslime (16), how often is `P_Random` called, and why does that matter if the suit usually saves you anyway?
   <details><summary>Answer</summary>Every tic you stand there, because the `P_Random() < 5` test comes before the "is it a bite tic?" test. The damage almost never lands, but every roll moves the shared random stream on, which changes what monsters do afterwards. A port that rolled only on bite tics would play back vanilla demos differently.</details>

5. Why does berserk count *up* while the other power-ups count down?
   <details><summary>Answer</summary>Berserk lasts the whole level, so it needs no timer to run out. Counting up from 1 gives the status bar a clock for fading the red tint (`12 - (counter >> 6)`), using the same counter, with no extra state. The counter being non-zero is also the "is berserk on?" check for the punch.</details>

## Further reading

- linuxdoom-1.10 `p_inter.c` (`P_GiveAmmo`, `P_GiveWeapon`, `P_GivePower`, `P_TouchSpecialThing`), `d_items.c`, `p_user.c` (`P_PlayerThink`), `st_stuff.c` (`ST_doPaletteStuff`).
- Doom Wiki: "Ammo", "Backpack", "Weapons", "Power-ups", "Radiation shielding suit", "Berserk".

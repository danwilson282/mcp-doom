# Lesson 42a: Weapon sprites: raise, lower, switch & fire

**Goal:** Hold, switch and fire weapons as animations, with the weapon sprite and its muzzle flash drawn over the view.
**Branch:** lesson/42a-weapon-sprites · **Date:** 2026-12-22

## Observable outcome

In the 3D view (`npm run dev` → V to the 3D view) the pistol sits at the bottom of the screen and sways as you walk. Pressing 1, 2 or 3 lowers the weapon in hand off the bottom of the screen and raises the new one (if you own it). Ctrl fires: the gun kicks, a muzzle flash lights it and brightens the room for a few tics, and the overlay's bullet count goes down. An e2e spec (`npm run test:e2e -- weapons`) checks the browser's frames against core's by hash and saves `docs/lessons/img/42a-pistol.png` and `docs/lessons/img/42a-pistol-flash.png`. The earlier 3D specs keep their hashes with the weapon hidden (`?weapon=0`).

## In plain English

The gun at the bottom of the screen isn't part of the 3D world. It's a picture pasted over the finished frame, like a sticker on the front of a camera lens. It still has to move like a real thing, though: it comes up from below when you pick it, sways as you walk, kicks back when fired, and drops away when you switch. The engine treats the gun as its own small puppet with its own animation script, the same kind of frame-by-frame script that monsters use. A second puppet on top of it is the muzzle flash. Without this, firing would have nothing to look at: no gun, no flash, no delay between shots. The delay matters because the animation *is* the rate of fire.

## Key concepts

- **Player sprite (psprite, `pspdef_t`)**: a picture drawn over the view, not in the world. It has a state, a tic count and a screen position (`sx`, `sy`). A player has two: the **weapon** layer and the **flash** layer, drawn in that order.
- **Weapon states (`weaponinfo`)**: each weapon names five states in the shared state table: *up* (raising), *down* (lowering), *ready* (idle, waiting for input), *attack* (the firing animation) and *flash*.
- **Psprite actions**: the `A_*` code a weapon state runs on entry, given the player and the psprite (not a mobj). `A_WeaponReady` reads the fire button and the weapon change, `A_Lower`/`A_Raise` slide the gun 6 pixels a tic, and `A_ReFire` loops the attack while fire is held.
- **Weapon change in the ticcmd**: the 1–8 keys set `BT_CHANGE` and a 3-bit weapon number in `buttons`. The sim turns that into `pendingweapon`. The ready state sees it, lowers, and the bottom of the lower raises the new gun.
- **`P_CheckAmmo`**: before each shot, is there enough? If not, choose a fallback weapon (a fixed preference order) and lower.
- **Weapon bob**: in the ready state, the gun swings along a sideways figure-of-eight driven by `leveltime` and sized by the player's `bob` (Lesson 15).
- **`extralight`**: the muzzle flash's `A_Light1`/`A_Light2` add 1 or 2 light bands to the whole view for a few tics.
- **`R_DrawPSprite`**: draws a psprite like a vissprite, but at a fixed 1:1 scale, centred on the screen, unclipped by walls, and lit by the sector the player stands in.

## The problem

A 1993 PC can't afford to model a gun in 3D, and it doesn't need to: the gun never moves relative to your eyes. A pre-drawn picture is pasted over the finished frame at no cost beyond drawing its pixels. What it does need is timing. Rate of fire, the pause while a weapon comes up, and the reload of the super shotgun are all just how many tics each picture stays up. The state table (Lesson 36) already does "show this frame for N tics, run this code, go to the next". Reusing it for the gun means one mechanism, one table and no special code for weapons, and it keeps everything in whole tics, so demos replay exactly.

## The idea

```mermaid
stateDiagram-v2
  [*] --> Up: spawn / bringUpWeapon<br/>sy = 128
  Up --> Up: A_Raise, sy −= 6
  Up --> Ready: sy ≤ 32
  Ready --> Ready: A_WeaponReady<br/>(bob)
  Ready --> Down: pendingweapon set<br/>(or out of health)
  Ready --> Attack: fire held<br/>and ammo (P_FireWeapon)
  Attack --> Attack: A_ReFire, fire still held
  Attack --> Ready: A_ReFire, fire let go
  Attack --> Down: P_CheckAmmo, ran dry
  Down --> Down: A_Lower, sy += 6
  Down --> Up: sy ≥ 128<br/>readyweapon = pendingweapon
```

```mermaid
sequenceDiagram
  participant G as Game.tick
  participant PT as playerThink
  participant MP as movePsprites
  participant SP as setPsprite
  participant A as A_* weapon action
  G->>PT: this tic's cmd
  PT->>PT: move, eyes, sector, BT_CHANGE → pendingweapon, use
  PT->>MP: each psprite (weapon, then flash)
  MP->>MP: tics−−
  MP->>SP: tics hit 0: nextstate
  loop until a state lasts > 0 tics
    SP->>A: action(player, psp)
    A-->>SP: may setPsprite itself (fire, lower, flash)
  end
  MP->>MP: flash.sx, sy = weapon.sx, sy
  Note over G: later, the renderer draws<br/>weapon then flash over the view
```

```mermaid
flowchart LR
  W["psprites[ps_weapon]<br/>state, sx, sy"] --> R["drawPlayerSprites"]
  F["psprites[ps_flash]<br/>(often S_NULL)"] --> R
  L["player's sector lightlevel<br/>+ extralight"] --> R
  R --> FB["framebuffer<br/>(after walls, floors, things)"]
```

## Plan

- [x] 1. The data: `weaponinfo`'s five states, `wp_nochange`, and the ticcmd's `BT_CHANGE` bits
- [x] 2. Psprites that run states: `setPsprite`, `movePsprites`, `setupPsprites`, `bringUpWeapon`, with `A_Raise`, `A_Lower` and `A_WeaponReady` (switching and bob)
- [x] 3. Choosing a weapon: `BT_CHANGE` in `playerThink` (fist → chainsaw, shotgun → super shotgun) and the 1–8 keys in `TicCmdBuilder`
- [x] 4. Firing: `P_CheckAmmo`, `P_FireWeapon`, `A_ReFire`, `A_CheckReload`, `A_GunFlash`, `A_Light0–2`, and the hitscan guns' fire actions (ammo and flash; the bullets are 42b)
- [x] 5. Drawing them: `drawPlayerSprites` in the renderer, `extralight` and the weapon in the shell, `?weapon=0`, and the e2e spec with screenshots

## What we built

### `src/core/sim/items.ts` (tests: `items.test.ts`)
The weapon table now says which animation tracks each weapon uses. `weaponinfo` gains the five state numbers from `d_items.c`, built from their names:

```ts
weapon(am_clip, 'S_PISTOLUP', 'S_PISTOLDOWN', 'S_PISTOL', 'S_PISTOL1', 'S_PISTOLFLASH'), // pistol
```

`wp_nochange` (9, one past the last weapon) is the `pendingweapon` when no switch is waiting.

### `src/core/game/ticcmd.ts`, `buildTicCmd.ts` (tests: `ticcmd.test.ts`, `buildTicCmd.test.ts`)
Input can now say "I want weapon N". `BT_CHANGE` (4) plus a 3-bit weapon number at `BT_WEAPONSHIFT` (3). `GameKeys` gains `weapon1`–`weapon8`, and `TicCmdBuilder` sets the bits for the lowest weapon key held (`WEAPON_KEYS.findIndex`). The browser binds `Digit1`–`Digit8` (`platform/browser/input.ts`).

### `src/core/sim/pspr.ts` (tests: `pspr.test.ts`)
The mechanism: two "stickers" over the view, each running its own animation.

- `PspDef` (`pspdef_t`): `state` (S_NULL when off), `tics`, the screen position `sx`/`sy`, and the state's picture copied over (`sprite`, `frame`), as a mobj does for the renderer.
- `setPsprite` (`P_SetPsprite`): the twin of `setMobjState`. It enters a state, runs its action with `(world, player, psp)`, and carries on through 0-tic states. After the action it continues from `psp.state`, because the action may have jumped.
- `movePsprites` (`P_MovePsprites`): weapon then flash, `tics--`, then the next state at 0. Then the flash is moved to the weapon's position.
- `bringUpWeapon` (`P_BringUpWeapon`): `sy = WEAPONBOTTOM`, then the pending weapon's up state. `setupPsprites` (`P_SetupPsprites`) runs on spawn.
- `playerSpritesView(player)`: what the renderer reads (psprites, the light where the body stands, the invisibility count).

### `src/core/sim/weapons.ts` (tests: `weapons.test.ts`, `actions.test.ts`)
The code each weapon frame runs, in its own registry (`weaponActions`). A psprite action gets the player and the psprite, not a mobj (`PspActionFn`). The test checks that this registry and the mobj one (`actions.ts`) split info.c's 74 action names between them, 22 and 52.

- `A_Raise`/`A_Lower`: ±6 units a tic (`RAISESPEED`/`LOWERSPEED`). At the bottom, `readyweapon = pendingweapon` and `bringUpWeapon`. With no health, the weapon is put away instead (S_NULL).
- `A_WeaponReady`: takes the body out of its attack frames. A pending switch (or no health) means lower. Fire held means `fireWeapon`, but the rocket launcher and BFG won't fire if fire was already down (`attackdown`). Otherwise it bobs:
  ```ts
  let angle = (128 * world.leveltime) & FINEMASK;
  psp.sx = FRACUNIT + FixedMul(player.bob, finecosine[angle]);
  angle &= FINEANGLES / 2 - 1;              // a half-circle: the sine is never negative
  psp.sy = WEAPONTOP + FixedMul(player.bob, finesine[angle]);
  ```
- `checkAmmo` (`P_CheckAmmo`): enough for a shot (2 shells for the super shotgun, `BFGCELLS` 40 for the BFG)? If not, it picks the fallback in vanilla's fixed order and lowers. `fireWeapon` (`P_FireWeapon`): `checkAmmo`, the body's `S_PLAY_ATK1`, then the attack state.
- `A_ReFire`: fire still held (and no switch, and alive) fires again with `refire++`. Otherwise `refire = 0` and `checkAmmo`. `A_CheckReload` is just `checkAmmo`.
- `A_FirePistol`/`A_FireShotgun`/`A_FireShotgun2`/`A_FireCGun`: the shared `shoot()` sets the body's `S_PLAY_ATK2`, spends the ammo (1, or 2 for the super shotgun) and starts the flash. The chaingun picks `flashstate + (psp.state − S_CHAIN1)`, so each of its two frames has its own flash, and an empty clip fires nothing. **The bullets themselves are Lesson 42b.**
- `A_GunFlash`, `A_Light0/1/2` (`player.extralight` = 0/1/2), and the super shotgun's `A_OpenShotgun2`/`A_LoadShotgun2` (sounds only, Lesson 53) and `A_CloseShotgun2` (which then runs `A_ReFire`).
- Still stubs: `A_Punch` (42b), and `A_FireMissile`, `A_Saw`, `A_FirePlasma`, `A_BFGsound`, `A_FireBFG` (43). Those weapons raise, lower and animate already. They just don't spend ammo or shoot.

### `src/core/sim/player.ts`, `spawn.ts` (tests: `player.test.ts`, `spawn.test.ts`)
The player gets `psprites`, `attackdown`, `refire` and `extralight`, and `pendingweapon` may be `wp_nochange`. `changeWeapon` is `P_PlayerThink`'s `BT_CHANGE` block: owned and not in hand, with the fist → chainsaw and shotgun → super shotgun swaps. `playerThink` now goes move → eyes → sector → **weapon change** → use → **`movePsprites`** → counters, as vanilla does. `spawnPlayer` calls `setupPsprites`.

### `src/core/render/playerSprites.ts` (tests: `playerSprites.test.ts`, `Renderer.test.ts`)
Pasting the stickers on. `drawPlayerSprites` (`R_DrawPlayerSprites`) picks the light band from the player's sector plus `extralight`. `drawPSprite` (`R_DrawPSprite`) places the picture by screen coordinates instead of projecting it, then reuses Lesson 30's `drawVisSprite` with no clipping:

```ts
let tx = psp.sx - 160 * FRACUNIT - spriteoffset[lump];               // across: from the centre line
texturemid = (BASEYCENTER << FRACBITS) + FRACUNIT / 2 - (psp.sy - spritetopoffset[lump]);
```

The light is fuzz when invisible (above 128 tics, or bit 3 of the count after that), else the fixed colormap, else full bright, else `scalelight[band][MAXLIGHTSCALE − 1]`, the "as near as can be" step. `renderFrame` takes it as `FrameOptions.player` and draws it last.

### The shell (`platform/browser/main.ts`, `ticOverlay.ts`, `debugHook.ts`, `index.html`)
The 3D view passes `player: playerSpritesView(...)` and `extralight`. `?weapon=0` hides the weapon. The 25 earlier specs that compare the browser with core's world-only renders, and `pickups.spec.ts` (whose 40a screenshots predate the weapon), now open with it. The overlay gains `in hand   pistol → fist`, and the hook gains `psprites()`. The controls line mentions ctrl, space and 1–8.

### `e2e/weapons.spec.ts`
It plays one script from MAP01's start in Node and in the browser: stand 20 tics, Ctrl for one tic, then the 1 key on tic 40. It checks the frames by hash (pistol ready, the shot's flash, the fist ready), the psprite states, the overlay, and that `?weapon=0` is the world alone. It saves the two screenshots.

## Gotchas & vanilla quirks

- **The animation is the rate of fire.** `A_ReFire` runs when S_PISTOL4 is *entered* and jumps back to S_PISTOL1 at once, so S_PISTOL4's 5 tics only happen when you let go. Held, the pistol fires every 4 + 6 + 4 = **14 tics**.
- **VANILLA QUIRK: a flash is on screen one tic less than its state says.** `P_MovePsprites` runs the weapon layer first, and its fire action starts the flash. Then the flash layer's own turn comes in the same pass and takes a tic off. The pistol's 7-tic flash shows for 6.
- **VANILLA QUIRK: the fallback weapon checks don't match the firing checks.** The super shotgun fires with 2 shells but is only switched *to* with 3. The BFG fires with 40 cells but is only picked with 41. The pistol is picked on bullets alone, owned or not.
- **VANILLA QUIRK: there's an 8 key.** `G_BuildTiccmd` loops to `NUMWEAPONS − 1`, so 8 asks for weapon 7, the chainsaw. The super shotgun (8) can't fit in 3 bits, so it's reached through the 3 key.
- **The rocket launcher and BFG don't autofire** from the ready state (`attackdown`), but `A_ReFire` at the end of their attack still refires while fire is held.
- **The weapon is drawn 16 rows higher** with the status bar up: `sy` is measured from row 100 (`BASEYCENTER`) of a 200-row screen, but the 168-row view's centre is row 84.
- **In a bright room the gun looks full bright.** It's lit at the nearest scale step, and from light band 10 up (lightlevel 160+) that step is already colormap 0.
- **Spawning brings the gun up**, so the first 15 tics of every level show it rising. `pendingweapon` is `wp_nochange` once it's on its way.
- **The e2e spec must animate textures as the shell does** (`initPicAnimation`), or frames after a few tics differ. It must also give each test fresh tables: the renderer is shared, and a test that ran 70 tics leaves them animated.
- **Not built:** the bullets (42b), the noise that wakes monsters (`P_NoiseAlert`, Lesson 45), weapon sounds (53), a dead player's weapon staying down (`PST_DEAD`, 47), `gamemode` limits on weapons, and states' `misc1`/`misc2` offsets (no vanilla state sets them).

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/items.ts#weaponinfo`, `wp_nochange` | `weaponinfo[]` (d_items.c), `wp_nochange` (doomdef.h) |
| `src/core/game/ticcmd.ts#BT_CHANGE` … | `BT_CHANGE`, `BT_WEAPONMASK`, `BT_WEAPONSHIFT` (d_event.h) |
| `src/core/game/buildTicCmd.ts` weapon keys | `G_BuildTiccmd`'s `gamekeydown['1'+i]` loop (g_game.c) |
| `src/core/sim/pspr.ts#PspDef` | `pspdef_t` (p_pspr.h) |
| `src/core/sim/pspr.ts#setPsprite` | `P_SetPsprite` (p_pspr.c) |
| `src/core/sim/pspr.ts#movePsprites` | `P_MovePsprites` (p_pspr.c) |
| `src/core/sim/pspr.ts#bringUpWeapon` | `P_BringUpWeapon` (p_pspr.c) |
| `src/core/sim/pspr.ts#setupPsprites` | `P_SetupPsprites` (p_pspr.c) |
| `src/core/sim/weapons.ts#checkAmmo` | `P_CheckAmmo` (p_pspr.c) |
| `src/core/sim/weapons.ts#fireWeapon` | `P_FireWeapon` (p_pspr.c) |
| `src/core/sim/weapons.ts#A_WeaponReady`, `A_Lower`, `A_Raise`, `A_ReFire`, `A_CheckReload`, `A_GunFlash`, `A_Light0–2` | the same names (p_pspr.c) |
| `src/core/sim/weapons.ts#A_FirePistol`, `A_FireShotgun`, `A_FireShotgun2`, `A_FireCGun` | the same names, less `P_BulletSlope`/`P_GunShot` (p_pspr.c) |
| `src/core/sim/player.ts#changeWeapon` | the weapon-change block of `P_PlayerThink` (p_user.c) |
| `src/core/render/playerSprites.ts#drawPlayerSprites` | `R_DrawPlayerSprites` (r_things.c) |
| `src/core/render/playerSprites.ts#drawPSprite` | `R_DrawPSprite` (r_things.c) |
| `FrameOptions.player`, `extralight` | `viewplayer`, `extralight` (`R_SetupFrame`, r_main.c) |

## Try it

```sh
npm run dev               # V to the 3D view
npm run test:e2e -- weapons
npm test -- src/core/sim/weapons.test.ts src/core/sim/pspr.test.ts src/core/render/playerSprites.test.ts
```

In the 3D view: the pistol rises as the level starts. Walk (arrows) and it sways. Ctrl fires (watch `bullets` in the overlay drop and the room flash). Hold Ctrl for a shot every 14 tics. Press 1 for the fist: the overlay shows `in hand   pistol → fist` while it swaps. Walk west over MAP01's shotgun and press 3. Pressing 2 or 3 for a weapon you don't own does nothing. `?weapon=0` hides the weapon.

The spec's core run (what each checkpoint is):

```
ready  S_PISTOL     flash null           extralight 0  bullets 50
flash  S_PISTOL2    flash S_PISTOLFLASH  extralight 1  bullets 49
fist   S_PUNCH      flash null           extralight 0  bullets 49
```

![The pistol, ready, at MAP01's start (tic 20)](img/42a-pistol.png)

![Five tics after Ctrl: the pistol kicks (frame B), the full-bright flash on top, and the whole room one light band brighter](img/42a-pistol-flash.png)

## Quiz (optional)

1. **Why does holding fire give the pistol a shot every 14 tics, when its four attack states add up to 19?**
   <details><summary>Answer</summary>The last state, S_PISTOL4, runs `A_ReFire` the moment it's entered. With fire held, that calls `P_FireWeapon`, which jumps straight back to S_PISTOL1, so S_PISTOL4's own 5 tics never pass. The cycle is S_PISTOL1 (4) + S_PISTOL2 (6) + S_PISTOL3 (4) = 14. Let go, and `A_ReFire` doesn't jump, so the gun sits in S_PISTOL4 for its 5 tics before going back to ready. The rate of fire is written in the state table, not in any code.</details>

2. **The weapon's actions get `(player, psp)` rather than a mobj. What would go wrong if weapon states were run by the player's body, like its running animation?**
   <details><summary>Answer</summary>A mobj has one state at a time, and the body is already busy with its own frames (standing, running, `S_PLAY_ATK1/2`, pain). The gun needs its own independent timeline, and the flash needs a third one on top, running at the same time. The weapon's position is also on the screen (`sx`, `sy`), not on the map. Separate psprites with their own states, sharing the state table but not the timeline, give all of that with the same machinery.</details>

3. **You switch from the pistol to the shotgun. Why does it take 31 tics, and why not simply swap `readyweapon` at once?**
   <details><summary>Answer</summary>`changeWeapon` only sets `pendingweapon`. The pistol's ready state sees it the next tic and starts `A_Lower` (6 units a tic, 15 tics to reach 128). Only at the bottom does `A_Lower` make the shotgun the `readyweapon` and start it rising (`A_Raise`, 15 more). Swapping at once would let you fire the new gun instantly. The lower-and-raise *is* the switching penalty, and it's deterministic in whole tics, so demos replay it exactly.</details>

4. **What if `P_MovePsprites` ran the flash layer before the weapon layer?**
   <details><summary>Answer</summary>A flash started by the weapon's fire action wouldn't lose a tic in the same pass, so it would be on screen for its full 7 tics instead of 6. Light from `A_Light1` would also last a tic longer. The picture would differ slightly, and a demo's frames would no longer match vanilla's (the sim would still be the same: the flash state changes nothing the playsim reads). The order is part of the "faithful core".</details>

5. **Why is the weapon lit at `scalelight[band][MAXLIGHTSCALE − 1]`, and what does that mean in a brightly lit room?**
   <details><summary>Answer</summary>The gun is as close to the eye as anything can be, so it uses the last, nearest-is-brightest scale step of the light row for the player's sector, plus `extralight` from the flash. From light band 10 (lightlevel 160) up, that step is already colormap 0, so in a bright room the gun looks exactly as bright as a full-bright frame. Only in darker rooms does the muzzle flash visibly brighten the gun itself.</details>

## Further reading

- Doom Wiki: *Weapon*, *Pistol* (rate of fire in tics), *Super shotgun*, *Weapon bob*, *Ticcmd*.
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the renderer chapter's player sprites (`R_DrawPlayerSprites`).
- linuxdoom-1.10 `p_pspr.c` (the whole file is psprites), `d_items.c`, `r_things.c`.

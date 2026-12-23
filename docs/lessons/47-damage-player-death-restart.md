# Lesson 47: Damage, player death & restart

**Goal:** The player takes damage through armour, can die and respawns at the level start.
**Branch:** lesson/47-damage-player-death-restart · **Date:** 2026-12-23

## Observable outcome

On freedoom2 MAP01 you stand at (−48, −1184) with your back to an imp and do nothing. It claws you to death. The screen flashes red, the view sinks to the floor and swings round to face the imp. Press use, and the level starts again from the beginning.

An e2e spec (`npm run test:e2e -- death`) plays it in Node and in the browser, checks they agree, and saves screenshots of the death view.

## In plain English

Until now, getting hurt only made a number go down, and nothing happened when it reached zero. This lesson makes damage matter. Armour works like a shock absorber: it takes a share of each hit and wears out as it does. The screen flashes red, so you feel a hit without reading a number. When your health runs out you fall over, your eyes sink to the floor and your head turns to look at whatever killed you. Then one key press puts you back at the start of the level, with everything in it as it was. Without this the game has no stakes: you couldn't lose.

## Key concepts

- **Armour absorption**: green armour takes a third of each hit, blue takes half, and both lose that many points. When the points run out, the armour is gone.
- **`damagecount`**: how red the screen is. Each hit adds the damage that got through, up to 100, and it fades by one a tic.
- **`playerstate`**: alive, dead, or waiting to be reborn (`PST_LIVE`, `PST_DEAD`, `PST_REBORN`). A three-state machine that decides what a tic does for the player.
- **`P_DeathThink`**: what a dead player's tic does instead of moving: sink, turn towards the killer, wait for the use key.
- **`G_DoReborn`**: in single player, being reborn means loading the level again from the WAD.
- **God mode**: a cheat bit (`CF_GODMODE`) that makes `damageMobj` ignore hits under 1000.

## The problem

In 1993 the red flash had to be nearly free. Tinting 64,000 pixels every frame was out of reach for a 386, but VGA draws through a table of 256 colours. Swap the table for a redder one and the whole screen turns red, without touching a pixel.

Restarting had a constraint too. There was no memory to spare for a second copy of the level as it was at the start, so the original simply loads the map from the WAD again.

## The idea

```mermaid
stateDiagram-v2
  [*] --> PST_LIVE: level loads
  PST_LIVE --> PST_DEAD: health reaches 0 (killMobj)
  PST_DEAD --> PST_DEAD: deathThink each tic<br/>sink, turn to the killer
  PST_DEAD --> PST_REBORN: use is held
  PST_REBORN --> PST_LIVE: next tic, the level is loaded again
```

What happens to a hit on the player, in order:

```mermaid
flowchart TD
  H["a hit: damage"] --> B["easiest skill: halve it"]
  B --> K["kickback: push away from the hit"]
  K --> E["episode finale's floor:<br/>never the last health point"]
  E --> G{"god mode or invulnerable,<br/>and damage under 1000?"}
  G -- yes --> X["ignored: no pain, no flash"]
  G -- no --> A["armour takes a third or a half"]
  A --> P["the rest comes off health<br/>and adds to damagecount"]
  P --> D{"health 0 or less?"}
  D -- no --> Q["pain roll, flinch"]
  D -- yes --> R["killMobj: PST_DEAD,<br/>weapon lowered"]
```

## Plan

- [x] `damageMobj`: armour, half damage on the easiest skill, invulnerability and god mode, `damagecount` and `attacker`
- [x] The red flash: `playerPalette` reads `damagecount`
- [x] Dying: `killMobj` for a player, `dropWeapon`, `A_PlayerScream`, bodies sliding off ledges
- [x] `deathThink`: sink, turn to the killer, wait for use
- [x] Reborn: `Game` reloads the level; the shell follows it
- [x] MAP01: die, see the death view, restart; e2e spec, hashes and screenshots

## What we built

### `src/core/sim/interaction.ts`: taking a hit (tests: `interaction.test.ts`)

Where every hit in the game lands. It already pushed and hurt things; now it treats a player specially. The heart of it is the armour:

```ts
let saved = Math.trunc(damage / (player.armortype === 1 ? 3 : 2));
if (player.armorpoints <= saved) {
  saved = player.armorpoints;
  player.armortype = 0;
}
player.armorpoints -= saved;
damage -= saved;
```

A 30-point hit in green armour costs 20 health and 10 armour. The order matters. The push is worked out before the armour, so armour never makes you steadier. God mode and invulnerability `return` after the push, so you're still shoved about, but before the pain roll, so no dice are used.

What gets through also goes into `damagecount`, and `attacker` remembers who did it: the imp, not its fireball.

`killMobj` gained a player's branch: not solid any more, `playerstate = PST_DEAD`, and `dropWeapon` (`pspr.ts`) starts lowering the gun. `A_Lower` (`weapons.ts`) then leaves it at the bottom.

### `src/core/ui/screenFlash.ts`: the red flash (tests: `screenFlash.test.ts`)

Picks which of the WAD's 14 colour tables the screen is shown through. One line changed: the count starts from `player.damagecount` instead of 0. Every 8 points is one of the eight red palettes. No pixel is redrawn.

### `src/core/sim/player.ts`: the death view (tests: `player.test.ts`)

What you see when you're dead. `playerThink` hands over to `deathThink`, which does three things a tic: lowers the eyes one unit until they're 6 above the floor, turns 5° towards the killer, and checks the use key.

```ts
if (delta < ANG5 || delta > -ANG5 >>> 0) {
  mo.angle = angle; // looking at killer, so fade damage flash down
  if (player.damagecount) player.damagecount--;
} else mo.angle = angleAdd(mo.angle, delta < ANG180 ? ANG5 : -ANG5);
```

`delta` is an unsigned angle, so "less than half a turn" means the killer is to the left. The red only fades once you're facing them.

`newPlayer` now starts with fire and use marked as already held. The use press that restarts the level would otherwise open a door by the start.

`toggleGodMode` is the cheat: a bit in `player.cheats`, and health back to 100.

### `src/core/game/Game.ts`: starting again (tests: `Game.test.ts`)

At the start of each tic, a player in `PST_REBORN` gets the level loaded afresh:

```ts
if (this.player?.playerstate === PST_REBORN) this.doReborn();
```

The level is changed in place as you play (doors, bodies, picked-up items), so there's nothing to rewind to. It has to come from the WAD. The game doesn't hold the WAD, so the platform hands it a function, `levelLoader`, that knows how.

### `src/core/sim/mobjMove.ts`: bodies slide off ledges (tests: `mobjMove.test.ts`)

A small piece no lesson had claimed. A body moving faster than a quarter unit a tic, held up by a ledge its centre has passed, gets no friction, so it carries on until it drops instead of hanging in the air.

### `src/platform/browser/main.ts`: the shell (tests: `e2e/death.spec.ts`)

Sets `levelLoader`, notices when the game has swapped the level and points the automap at the new one, closes the automap when you die, and adds the **G** key for god mode.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: held use skips the death view.** `deathThink` doesn't check whether use is a new press. Die while leaning on it and you restart on the next tic.
- **Use on the very first tic does nothing**, because a new player counts as already holding it. Four older test files and three e2e specs pressed use on tic 1 and now run an empty tic first.
- **Dead players' power-ups freeze.** `playerThink` returns before the countdowns, so light amplification stays on while you lie there.
- **The random numbers aren't reset** by a restart, so the second try doesn't play out like the first. `gametic` carries on too; only `leveltime` starts from 0.
- **God mode isn't absolute.** Damage of 1000 or more gets through, so a telefrag (10000) still kills. The episode finale's floor (sector special 11) switches it off, and restarting clears it.
- **Special 11 never takes the last health point** by itself. The level is meant to end there instead (Lesson 48).
- **Older screenshots changed.** A picture taken just after the player is hit now shows the red flash. The door and switch specs (38b, 40c) run an extra tic first. In Lesson 46d's arch-vile scene the body on the crate now slides along the edge, thanks to the ledge rule; that spec takes its pictures with the flash off, so they stay readable.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/interaction.ts#damageMobj`, `#killMobj` | `P_DamageMobj`, `P_KillMobj` (p_inter.c) |
| `src/core/sim/pspr.ts#dropWeapon` | `P_DropWeapon` (p_pspr.c) |
| `src/core/sim/player.ts#deathThink` | `P_DeathThink` (p_user.c) |
| `src/core/sim/player.ts#toggleGodMode` | `ST_Responder`'s god mode cheat (st_stuff.c) |
| `src/core/sim/player.ts#newPlayer` | `G_PlayerReborn` (g_game.c) |
| `src/core/ui/screenFlash.ts#playerPalette` | `ST_doPaletteStuff` (st_stuff.c) |
| `src/core/game/Game.ts#doReborn` | `G_DoReborn` (g_game.c) |

## Try it

```
npm test -- interaction player.test Game.test screenFlash mobjMove
npm run test:e2e -- death
```

The spec's first test prints the scene:

```
 268 killed   health   0  eyes 41 up  facing 270°  palette 2  S_PLAY_DIE1
 288 falling  health   0  eyes 21 up  facing  10°  palette 2  S_PLAY_DIE3
 328 fallen   health   0  eyes  6 up  facing  90°  palette 0  S_PLAY_DIE7
 329 asked    health   0  eyes  6 up  facing  90°  palette 0  S_PLAY_DIE7
 330 reborn   health 100  eyes 41 up  facing   0°  palette 0  S_PLAY
```

Or play it: `npm run dev`, open `/?paused=1&view=3d&map=MAP01`, and in the console:

```js
__mcpDoom.setPlayer(-48, -1184, 0xc0000000); __mcpDoom.resume()
```

Wait about 8 seconds to be killed. Press Space to start again. Press G first and nothing can hurt you.

Struck down, with the screen red and the gun about to drop:

![The last hit: the view flashes red](img/47-death-killed.png)

20 tics later, halfway to the floor and turning round:

![Falling and turning, still red](img/47-death-falling.png)

On the floor, looking up at the imp that did it:

![The death view: an imp seen from the floor](img/47-death-fallen.png)

Use pressed: back at the start of the level:

![The start of MAP01 again](img/47-death-reborn.png)

## Quiz (optional)

1. You have 100 points of green armour and take a 30-point hit. What are your health and armour afterwards, and how hard are you pushed compared with having no armour?

<details><summary>Answer</summary>Health 80, armour 90: green takes a third (10). The push is exactly the same, because it's worked out from the whole hit before the armour takes its share.</details>

2. The red flash changes every pixel on the screen, yet the framebuffer hash is the same with and without it. Why, and why did that matter in 1993?

<details><summary>Answer</summary>The framebuffer holds palette indices, not colours. The flash only swaps the 256-entry table that turns indices into colours. On a 386, writing 768 bytes to the VGA palette was practically free, while tinting 64,000 pixels each frame was not.</details>

3. Why does restarting load the map from the WAD again rather than resetting the one in memory?

<details><summary>Answer</summary>Playing changes the level in place: door heights, cleared specials, switch textures, items gone, bodies. Undoing that would need a second pristine copy, which 4 MB of RAM couldn't spare. The WAD is already the pristine copy.</details>

4. What would happen if a new player started with `usedown = false`?

<details><summary>Answer</summary>The use press that restarted the level is probably still held on its first tic. It would count as a new press and use whatever is in front of the start: a door, a lift, even an exit switch.</details>

5. God mode returns from `damageMobj` before the pain roll. Why does it matter that no dice are rolled there?

<details><summary>Answer</summary>All of the sim shares one stream of random numbers. One roll more or fewer shifts every later one, so monsters would act differently and a recorded demo would drift out of step.</details>

## Further reading

- Doom Wiki: *Armor*, *Damage*, *Player*, *PLAYPAL*.
- linuxdoom-1.10: `p_inter.c` (`P_DamageMobj`, `P_KillMobj`), `p_user.c` (`P_DeathThink`), `g_game.c` (`G_Ticker`, `G_DoReborn`, `G_PlayerReborn`).

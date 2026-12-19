# Lesson 15: A player that moves (on the automap)

**Goal:** Spawn the player at player-1 start and drive them around the automap with momentum and friction.
**Branch:** lesson/15-player-that-moves · **Date:** 2026-12-19

## Observable outcome

`npm run dev`, open <http://localhost:5173>: a white **player arrow** sits at MAP01's start. The arrow keys turn it and walk it forward and back (Shift runs, `,` `.` strafe); it speeds up, glides and slows to a stop, and walks straight through walls (no collision yet). The automap **follows** the player; **F** turns follow off so the arrows pan the map again. `npm run test:e2e` holds a scripted set of keys for exact tic counts and checks the player ends at the exact fixed-point position core computes, then saves `docs/lessons/img/15-player-moved.png`.

## In plain English

So far the map is a drawing with nobody in it. This lesson puts a player on it and makes them move the way they do in the game: you don't jump instantly to full speed, you get a push every tic in the direction you're facing, your speed carries you along, and the floor's grip (friction) bleeds a bit of that speed off every tic, so you glide to a halt when you let go. Think of pushing a shopping trolley: each shove adds speed, and it rolls on a little after you stop. All of it is integer maths on the order slips (ticcmds) from Lesson 14, so the same keys always end in exactly the same spot. That exactness is what will make demos and AI agents possible. The player walks through walls for now: bumping into things is a whole topic of its own (Lessons 32–33).

## Key concepts

- **Position and momentum (`x`, `y`, `momx`, `momy`):** where the player is and how far they'll move next tic, both in 16.16 fixed point map units. Momentum is "velocity per tic".
- **Thrust (`P_Thrust`):** a push of a given strength along an angle, split into x and y parts with the `finecosine`/`finesine` tables and added to momentum.
- **Turning (`angleturn`):** the ticcmd's 16-bit turn is the top half of a BAM angle, added to the player's facing each tic.
- **Friction (`FRICTION = 0xe800`):** every tic on the ground, momentum is multiplied by 0xe800/0x10000 ≈ 0.906. Below `STOPSPEED` with no keys held, it snaps to zero.
- **`MAXMOVE`:** momentum is capped at 30 map units per tic on each axis.
- **Follow mode:** the automap recentres on the player each tic; when it's off, the arrows pan the map instead of moving the player.

## The problem

The 1993 engine had no floating point to lean on (a 386 has no FPU), so "velocity", "direction" and "friction" all have to be integer arithmetic: 16.16 fixed point, angles as BAM, sine and cosine from lookup tables, and friction as a fixed-point multiply. Because the movement is integer-only and driven only by ticcmds, two machines given the same ticcmds compute the same positions to the last bit: the basis of demos and netplay. Momentum and friction aren't decoration either: they give the movement its "slide", and the exact numbers (walk ≈ 8.3, run ≈ 16.7 units per tic) are part of how levels were designed (which gaps you can cross, how far you skid).

## The idea

One tic of player movement, in vanilla's order (`P_Ticker` → `P_PlayerThink`, then the player's mobj thinker):

```mermaid
sequenceDiagram
  participant G as Game.tick (G_Ticker)
  participant P as playerThink (P_PlayerThink)
  participant M as movePlayer (P_MovePlayer)
  participant X as xyMovement (P_XYMovement)
  G->>P: cmd
  P->>M: cmd
  M->>M: angle += angleturn << 16
  M->>M: thrust(angle, forwardmove × 2048)
  M->>M: thrust(angle − 90°, sidemove × 2048)
  P->>X: (the mobj thinker)
  X->>X: clamp momx, momy to ±MAXMOVE
  X->>X: x += momx, y += momy (no collision yet)
  X->>X: friction: mom × 0xe800, or 0 below STOPSPEED
```

Thrust splits a push along the facing into x and y parts:

```mermaid
flowchart LR
  A["angle (BAM)"] --> F["fine index<br/>angle >>> 19"]
  F --> C["finecosine[i]"]
  F --> S["finesine[i]"]
  T["move = forwardmove × 2048"] --> MX["momx += FixedMul(move, cos)"]
  C --> MX
  T --> MY["momy += FixedMul(move, sin)"]
  S --> MY
```

Who owns what each tic in the shell:

```mermaid
flowchart LR
  K["keys"] --> B["TicCmdBuilder"] --> C(["TicCmd"]) --> G["Game.tick<br/>moves the player"]
  G --> A["automapTicker<br/>follow · zoom · pan"]
  A --> D["drawAutomap<br/>walls + player arrow"]
```

## Plan

- [x] 1. Spawn: the player from the THINGS type-1 start (`P_SpawnPlayer`), facing snapped to 45°
- [x] 2. Thrust and turning (`P_Thrust`, `P_MovePlayer`) for cardinal angles
- [x] 3. Movement and friction (`P_XYMovement` minus collision): `MAXMOVE`, `FRICTION`, `STOPSPEED`; terminal walk/run speeds
- [x] 4. The game runs the player each tic; a recorded ticcmd sequence lands on an exact position (determinism)
- [x] 5. The automap: player arrow (`AM_drawPlayers`), follow mode and per-tic pan/zoom (`AM_Ticker`)
- [x] 6. Wire the shell: arrows drive the player, F toggles follow, debug hook `player()`; e2e + screenshot

## What we built

### `src/core/sim/player.ts`: the player and how they move (test: `player.test.ts`)
Everything that turns a ticcmd into motion. The `Player` record holds what vanilla keeps on the player's map object: `x`, `y` (16.16 fixed), `angle` (BAM) and `momx`, `momy` (momentum: how far they'll move next tic). These fields move into a real `mobj_t` in Lesson 35.

- **`spawnPlayer(level)`** (`P_SpawnPlayer`): finds the THINGS type-1 start and turns map units into fixed point. Throws if the map has no player 1 start.
  ```ts
  angle: Math.imul(ANG45, Math.trunc(start.angle / 45)) >>> 0, // VANILLA QUIRK: snaps to 45°
  ```
- **`thrust(player, angle, move)`** (`P_Thrust`): splits a push into x and y with the tables and adds it to momentum.
  ```ts
  player.momx = (player.momx + FixedMul(move, finecosine[fine]!)) | 0;
  player.momy = (player.momy + FixedMul(move, finesine[fine]!)) | 0;
  ```
- **`movePlayer(player, cmd)`** (`P_MovePlayer`): turn by `angleturn << 16`, then thrust forward along the new facing and sideways 90° clockwise of it. The push is `forwardmove × 2048`, so walking (25) adds 51200 ≈ 0.78 units of momentum per tic.
- **`xyMovement(player, cmd)`** (`P_XYMovement` without collision): clamp momentum to ±`MAXMOVE` (30 units), add it to the position (in two halves if it's over 15 units, as vanilla does so collision can't skip thin walls), then apply friction: × `FRICTION` (0xe800 = 0.90625), or straight to 0 when both axes are under `STOPSPEED` (1/16 unit) and no move key is held.
- **`playerThink(player, cmd)`**: `movePlayer` then `xyMovement`, the same order as vanilla's `P_Ticker` (`P_PlayerThink` for each player, then the thinker list).

Two speeds fall out of those constants. They're tested, and they're the ones every vanilla player knows:

| | thrust/tic | friction | top speed (thrust ÷ (1 − 0.90625)) |
|---|---|---|---|
| walk (25) | 0.78 units | 0.90625 | **8.33 units/tic** (292 units/s) |
| run (50) | 1.56 units | 0.90625 | **16.67 units/tic** (583 units/s) |

### `src/core/game/Game.ts`: the game now has a level and a player (test: `Game.test.ts`)
`loadLevel(level)` spawns the player (our `G_DoLoadLevel` → `P_SetupLevel`), and `tick(cmd)` runs `playerThink` before counting the tic. The determinism test plays a 175-tic recording (walk, running turn, strafe, glide to a stop) twice and checks the two runs end on the same bits. It also pins the exact final position, `x = -34980004, y = 1212633, angle = 0xdc400000`. If that number ever changes, the movement maths changed, and every recorded demo would desync.

### `src/core/ui/automap.ts`: the arrow, follow mode and the automap's tic (test: `automap.test.ts`)
- **`PLAYER_ARROW`** (`player_arrow`): seven map-space lines pointing east, sized from `R = 8 × PLAYERRADIUS / 7` (about 18 units from centre to tip). `drawAutomap` now takes the player and draws the arrow in `WHITE` (index 209) after the walls (`AM_drawPlayers`).
- **`rotate(p, angle)`** (`AM_rotate`): the usual 2D rotation, x·cos − y·sin and x·sin + y·cos, using `FixedMul` and the tables. `drawLineCharacter` (`AM_drawLineCharacter`) rotates each line, moves it to the player and draws it through the same clipper as the walls.
- **`followPlayer(view, player)`** (`AM_doFollowPlayer`): recentres the window on the player, snapped to a whole frame pixel:
  ```ts
  view.x = (ftom(view, mtof(view, player.x)) - half(view.w)) | 0;
  ```
  It does nothing if the player hasn't moved since last time (`oldLocX/Y` is vanilla's `f_oldloc`).
- **`toggleFollow`** (the F key) and **`automapTicker(view, player, controls)`** (`AM_Ticker`): follow, then zoom by `controls.zoomMul`, then pan by `controls.panX/Y`, once per tic. Panning by hand turns follow off (`AM_changeWindowLoc`).
- `PLAYERRADIUS` moved from here to `sim/player.ts`. The automap only borrows it for its zoom-in limit.

### `src/platform/browser/main.ts`, `debugHook.ts`, `index.html`: wiring (test: `e2e/player.spec.ts`)
- Loading a map calls `game.loadLevel` (spawn).
- Each tic runs `game.tick(cmd)` and then `automapTicker`, with controls built from the automap keys held now: `=`/`-` (and the numpad) zoom, and the arrows pan *only when follow is off*. When follow is off the automap takes the arrows and the game never sees them, as with vanilla's `AM_Responder`.
- `0` and `F` act on the key press.
- The debug hook gains `player()`.
- The e2e spec opens the shell paused, holds real keys for exact tic counts with `runTics`, and compares the browser's player and framebuffer hash with the same game run in Node. The positions match to the bit.
- `e2e/automap.spec.ts` (Lesson 13) now opens paused and draws the player in its expected hashes. Its pan/zoom-per-key-press test became "0 zooms right out", because held-key pan and zoom are covered here.

## Gotchas & vanilla quirks

- **// VANILLA QUIRK: the trig tables are half a step off zero.** `finesine[0]` is 25 and `finecosine[0]` is 65535, so `cos(90°)` comes out as −25, not 0. Walking due north drifts 20/65536 of a unit west every tic, and walking due east covers 51199 per thrust, not 51200. Invisible on screen, essential for demo sync. (It bit our own `rotate` test, which expected `sin 0 = 0`. That's also why `AM_drawLineCharacter` skips rotating when the angle is 0.)
- **`FixedMul` rounds down, not toward zero.** `51200 × −25 >> 16` is −19.5 → **−20**, but `+19.5` → 19. So west and east thrusts aren't exact mirrors: −51200 vs 51199.
- **// VANILLA QUIRK: the half-steps.** A move over `MAXMOVE/2` goes in two halves: first `xmove / 2` (C division, rounds toward zero), then `xmove >>= 1` (rounds down). An odd *positive* move loses 1/65536; an odd negative one adds up exactly. Only *positive* moves are tested against `MAXMOVE/2`, so a fast move west in one go isn't split at all. (This matters once `P_TryMove` sits between the halves in Lesson 32.)
- **// VANILLA QUIRK: start angles snap to 45°.** `ANG45 * (angle / 45)` with integer division: an 89° start faces 45°.
- **Friction stops at `STOPSPEED` only with no keys held.** While you hold a move key, friction keeps scaling (it never snaps to 0), so a tiny thrust still makes progress.
- **The order matters for exactness:** turn → thrust → move → friction. Thrusting after the move (or applying friction before it) gives positions that differ by a few 1/65536ths, and a demo would drift.
- **No collision, no heights yet.** `P_TryMove` (Lessons 32–33) will decide whether each half-step is allowed. "Only thrust when on the ground" and "no friction in the air" always pass for now, because the player is always on the floor (Lesson 34).
- **Follow snaps to pixels.** `FTOM(MTOF(x))` keeps the map from shimmering by a pixel as the player moves by fractions of a unit.
- **Our deviation: panning speed.** Vanilla converts the pan step to map units (`FTOM(F_PANINC)`) when the arrow is pressed. We convert it every tic, so zooming while panning changes the pan speed straight away. This is cosmetic: the automap isn't part of the sim.
- **Our deviation: the arrow.** With everything revealed (vanilla's IDDT `cheating`), vanilla draws a different "cheat" arrow. We keep the plain one.
- **Lesson 13's screenshots changed.** The automap now draws the player whenever there's a map, so `13-automap-map01*.png` show a 3-pixel arrow at the start. At vanilla's starting zoom the arrow really is that small, which is why our Lesson 15 screenshot zooms in first.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/player.ts#Player` | the movement fields of `mobj_t` (p_mobj.h), owned via `player_t.mo` (d_player.h) |
| `src/core/sim/player.ts#spawnPlayer` | `P_SpawnPlayer` (p_mobj.c) |
| `src/core/sim/player.ts#thrust` | `P_Thrust` (p_user.c) |
| `src/core/sim/player.ts#movePlayer` | `P_MovePlayer` (p_user.c) |
| `src/core/sim/player.ts#xyMovement` | `P_XYMovement` (p_mobj.c), without `P_TryMove` |
| `src/core/sim/player.ts#playerThink` | `P_PlayerThink` (p_user.c) + `P_MobjThinker` (p_mobj.c), as ordered by `P_Ticker` (p_tick.c) |
| `src/core/sim/player.ts#MAXMOVE`, `FRICTION`, `STOPSPEED`, `PLAYERRADIUS` | p_local.h, p_mobj.c |
| `src/core/game/Game.ts#Game.loadLevel` | `G_DoLoadLevel` (g_game.c) → `P_SetupLevel` (p_setup.c) |
| `src/core/ui/automap.ts#PLAYER_ARROW` | `player_arrow` (am_map.c) |
| `src/core/ui/automap.ts#rotate` | `AM_rotate` (am_map.c) |
| `src/core/ui/automap.ts#drawAutomap` (player part) | `AM_drawPlayers`, `AM_drawLineCharacter` (am_map.c) |
| `src/core/ui/automap.ts#followPlayer` | `AM_doFollowPlayer` (am_map.c) |
| `src/core/ui/automap.ts#automapTicker` | `AM_Ticker` (am_map.c) |
| `src/platform/browser/main.ts#automapKeyDown` | `AM_Responder` (am_map.c) |

## Try it

```bash
npm run dev            # open http://localhost:5173
npm test -- src/core/sim src/core/game src/core/ui
npx playwright test e2e/player.spec.ts
```

- The white arrow sits at MAP01's start. Press `=` for a second or two to zoom in until it's easy to see.
- **↑ ↓** walk, **← →** turn (tap for fine aim, hold to spin faster), **Shift** runs, **`,` `.`** strafe. Let go and watch the glide: about 170 units from a run.
- The map scrolls under you (follow mode). You walk straight through walls: there's no collision until Lesson 32.
- **F** turns follow off. Now the arrows pan the map and the player stays still. **F** again recentres on the player.
- In the devtools console: `__mcpDoom.player()` shows `x`, `y`, `angle`, `momx`, `momy` in raw fixed point and BAM.
- `http://localhost:5173/?paused=1`, then hold ↑ and run `__mcpDoom.runTics(35)` in the console: exactly one second of walking.

After the scripted run in `e2e/player.spec.ts` (walk, a running turn to the left, a strafe, a short glide), zoomed in ×4:

![The player arrow after a scripted ticcmd sequence on MAP01, zoomed in](img/15-player-moved.png)

## Quiz (optional)

1. **Why does the player keep moving for a moment after you let go of ↑, and what decides how far they glide?**
   <details><summary>Answer</summary>Keys only add to momentum (thrust). Position changes by momentum every tic, and friction only takes away 9.375% of it per tic, so momentum fades gradually instead of vanishing. The glide length is set by the starting momentum and <code>FRICTION</code> (0xe800). Once both axes fall under <code>STOPSPEED</code> with no keys held, momentum snaps to 0. From a run that's about 170 units.</details>

2. **Walking adds about 0.78 units of momentum per tic, yet a walking player moves about 8.3 units per tic. How can both be true?**
   <details><summary>Answer</summary>The thrust keeps adding while friction keeps taking a fraction away. Speed settles where they balance: what friction removes each tic equals what thrust adds. That steady state is thrust ÷ (1 − 0.90625) = 0.78 ÷ 0.09375 ≈ 8.3. Double the thrust (running) and the top speed doubles to about 16.7.</details>

3. **Walking due north also moves you 20/65536 of a unit west every tic. Why not fix the sine table so cos(90°) is exactly 0?**
   <details><summary>Answer</summary>The table is part of the original behaviour: every vanilla demo and netgame was computed with it. A "fixed" table makes positions drift by fractions of a unit, which soon decides whether a monster's shot hits, a line is crossed or a step is climbed. Then a demo desyncs and goes off the rails. Our goal is bit-exact replay (demos now, MCP agents later), so the quirk stays.</details>

4. **Our e2e test holds real keys in the browser, but checks the result against a game run in Node. What does a match prove, and why couldn't it work if `Game` read `performance.now()`?**
   <details><summary>Answer</summary>It proves the whole pipeline is deterministic and platform-independent. Keys → <code>TicCmdBuilder</code> → ticcmds → movement give the same bits in the browser and in Node, so a headless runner (the future MCP server) will see exactly the game a human sees. If core read the clock, each run would depend on how long each step took, the two runs would differ, and no exact comparison (or demo playback) would be possible.</details>

5. **With follow mode on, the arrow keys move the player. With it off, they pan the map and the player stands still. Why must the automap *take* the keys rather than letting both happen?**
   <details><summary>Answer</summary>If both happened, panning the map would also walk the player (as in Lesson 14, when the arrows did double duty), and the map would scroll away from where you were looking. Vanilla's <code>AM_Responder</code> eats the arrows when not following, so they never reach the ticcmd. Input has to go to exactly one owner.</details>

## Further reading
- linuxdoom-1.10: `p_user.c` (`P_Thrust`, `P_MovePlayer`, `P_PlayerThink`), `p_mobj.c` (`P_XYMovement`, `P_SpawnPlayer`), `am_map.c` (`AM_drawPlayers`, `AM_doFollowPlayer`, `AM_Ticker`).
- Doom Wiki: "Player", "Friction", "Strafe running", "Map unit".

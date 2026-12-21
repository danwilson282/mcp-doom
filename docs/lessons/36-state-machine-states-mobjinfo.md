# Lesson 36: The state machine: states & mobjinfo

**Goal:** Drive every thing's animation and behaviour from the data-driven `states` and `mobjinfo` tables.
**Branch:** lesson/36-state-machine-states-mobjinfo · **Date:** 2026-12-21

## Observable outcome

In the browser (`npm run dev` → <http://localhost:5173/?view=3d>), map things animate in place: health bonuses pulse, barrels bubble, torches and lamps flicker (MAP01 has none; try other maps), and monsters shuffle through their two-frame idle pose. `e2e/states.spec.ts` checks the browser's frames against core at five tics and saves `docs/lessons/img/36-animated-tic{0,12}.png`. A unit test prints an imp's and a red torch's state sequence over 24 tics (`npm test -- src/core/sim/mobjState`).

## In plain English

Every thing in the level (a torch, a barrel, an imp) is really a tiny flip-book. Each page of the flip-book says which picture to show, how long to show it, optionally "do this" (look for the player, fire, scream), and which page comes next. In 1993 id wrote all of those pages for every kind of thing into two big tables: one listing the pages (**states**) and one listing, for each kind of thing, which page it starts on, which page it turns to when it sees you, gets hurt or dies, and how big and tough it is (**mobjinfo**). The engine itself only knows how to turn pages. This lesson ports both tables and teaches the engine to turn the pages once a tic, so the level stops being a museum of frozen pictures.

## Key concepts

- **`state_t`:** one page of the flip-book: (sprite, frame, tics, action, nextstate). `tics = -1` means "stay on this page forever".
- **Everything is a state machine:** an imp standing, walking, attacking or dying is just a different run of pages. AI, weapons and explosions are all built from this table.
- **`mobjinfo_t`:** the per-type sheet: spawn/see/pain/melee/missile/death states, health, speed, radius, height, mass, sounds and starting flags.
- **Action functions (`A_*`):** a state's "do this", vanilla's function pointer. Ours are names in the table, looked up in a registry; for now all 74 are stubs that do nothing, and later lessons fill them in. That's why monsters *idle*: `A_Look` never sees you.
- **`P_SetMobjState`:** jumps a thing to a state, runs its action, and keeps going while it lands on zero-tic states; `S_NULL` removes the thing.
- **Ticking down:** `P_MobjThinker` counts the current state's tics down and turns the page at zero.
- **Random start:** map things start a random way into their first page (`1 + P_Random() % tics`), so a room's torches don't flicker in lock-step.
- **`FF_FULLBRIGHT`:** a bit on the frame number meaning "ignore the room's light"; it rides from the table through the mobj to the renderer.

## The problem

A 1993 game had to animate hundreds of things on a 386 with a few megabytes of RAM, and id had to tune monster behaviour without rewriting C every time. The answer was *data, not code*: a tool called multigen turned a text description of every animation into `info.c`, a flat array of 967 tiny structs (each a few bytes) and an array of 137 type sheets. The engine's only job is a loop of "count down, turn the page, maybe call a function". Changing a monster's attack speed meant editing a number in a table, which is also why DeHackEd could later patch the tables in the executable to make mods.

## The idea

A thing is a pointer into the states table; each tic moves the pointer along:

```mermaid
flowchart LR
  info["mobjinfo[MT_TROOP]<br/>spawnstate = S_TROO_STND<br/>seestate, painstate, deathstate…"] -->|spawn| s1
  subgraph states["states[] (967 rows)"]
    s1["S_TROO_STND<br/>TROO A, 10 tics, A_Look"] -->|nextstate| s2["S_TROO_STND2<br/>TROO B, 10 tics, A_Look"]
    s2 -->|nextstate| s1
  end
  s1 -.->|"A_Look sees you (Lesson 45)"| run["S_TROO_RUN1…"]
```

One tic of a mobj, and what `setMobjState` does when its tics run out:

```mermaid
sequenceDiagram
  participant T as ThinkerList.run
  participant M as mobjThinker
  participant S as setMobjState
  participant A as actions registry
  T->>M: think()
  M->>M: move (xy, z), as before
  M->>M: tics-- (unless -1)
  alt tics reached 0
    M->>S: setMobjState(mo, state.nextstate)
    loop while the new state has 0 tics
      S->>S: state, tics, sprite, frame = states[n]
      S->>A: action(mo), if any
      S->>S: n = state.nextstate
    end
    Note over S: S_NULL removes the mobj
  end
```

How the tables reference each other (all by number, as in C):

```mermaid
classDiagram
  class MobjInfo {
    doomednum
    spawnstate
    seestate
    painstate
    deathstate
    speed
    radius
    height
    flags
  }
  class State {
    sprite
    frame
    tics
    action
    nextstate
  }
  class Mobj {
    info
    state
    tics
    sprite
    frame
  }
  MobjInfo --> State : spawnstate…raisestate
  State --> State : nextstate
  State --> sprnames : sprite
  Mobj --> MobjInfo : info
  Mobj --> State : state
```

## Plan

- [x] Port the tables: `info/states.ts`, `info/mobjinfo.ts`, `info/sprnames.ts`; integrity tests (counts, every state reference valid, known rows)
- [x] The action registry: every action name in `states` registered (as a stub for now)
- [x] Mobjs carry a state: spawn from `spawnstate`; the temporary `mapThingInfo.ts` is replaced *(swapped with the next step while building: `setMobjState` needs a mobj that has a state)*
- [x] `setMobjState`: state, tics, sprite, frame, action, zero-tic loop, `S_NULL` removes; `mobjThinker` ticks; the random start for map things; the printed state sequence
- [x] The player's run animation (`S_PLAY` ↔ `S_PLAY_RUN1`–`4`)
- [x] Full bright reaches the renderer; browser e2e and screenshots

## What we built

### `src/core/sim/info/`: the ported tables

This folder holds id's rule-books for every thing, copied out of `info.c` by a small script (kept outside the repo, like Lesson 30's table; only its output is committed). It used to be the single file `info.ts`. As a folder with an `index.ts`, every existing `import … from '…/sim/info'` still works.

- **`stateRows.ts`** has 967 rows in `statenum_t` order, written with names: `['S_TROO_STND', 'TROO', 0, 10, 'A_Look', 'S_TROO_STND2']` is C's `{SPR_TROO,0,10,{A_Look},S_TROO_STND2,0,0}`. Bright frames read `2 | BRIGHT`, not C's `32770`. Vanilla's `misc1`/`misc2` columns are all zero, so they're dropped.
- **`states.ts`** turns the names into numbers when the module loads. A state's number is its row, so `S_PLAY` is 149, as in `info.h`. `stateNum('S_TYPO')` throws, so a broken reference stops the module loading, where C would silently read the wrong memory.
  ```ts
  export const states: readonly State[] = STATE_ROWS.map(([name, sprite, frame, tics, action, nextstate]) => ({
    name, sprite: spriteNum(sprite), frame, tics, action, nextstate: stateNum(nextstate),
  }));
  ```
- **`mobjinfoRows.ts` / `mobjinfo.ts`** hold the 137 thing types, which resolve the same way. `MobjInfo` is the full `mobjinfo_t`: eight states, health, speed, pain chance, radius, height, mass, damage, flags and five sounds. Sounds are kept as names (`'posit1'` for `sfx_posit1`, null for `sfx_None`) until Lesson 53. `infoForDoomednum(3001)` looks up the type a map's THINGS record means; vanilla scans all 137 for every thing.
- **`sprnames.ts`** is the old `info.ts`, moved.
- Tests: `states.test.ts`, `mobjinfo.test.ts` and `sprnames.test.ts` check the counts, that every `nextstate`/sprite/mobjinfo state is in range, and known rows (the imp's stand, the red torch's loop, `S_NULL`, the player, the rocket's fixed-point speed, 118 placeable types).

### `src/core/sim/actions.ts`: the action registry

This is the code behind the `A_*` names. It's a plain object from name to function, like a route table. All 74 are one shared no-op `stub` for now, listed in `STUBBED_ACTIONS` grouped by the lesson that will build each one. `actionFor(name)` throws on a name it doesn't have. Test: `actions.test.ts` checks that the registry's names are exactly the table's names.

### `src/core/sim/mobjState.ts`: the page-turner

- **`setMobjState(mo, n)`** is `P_SetMobjState`:
  ```ts
  do {
    if (n === S_NULL) { mo.state = S_NULL; removeMobj(mo); return false; }
    const st = states[n]!;
    mo.state = n; mo.tics = st.tics; mo.sprite = st.sprite; mo.frame = st.frame;
    if (st.action) actionFor(st.action)(mo);
    n = st.nextstate;
  } while (!mo.tics);
  ```
  A 0-tic state is a pass-through that only exists to run its action (a revenant's punch starts with `S_SKEL_FIST1`, 0 tics, `A_FaceTarget`). The action is looked up on every call, so later lessons (and tests with `jest.spyOn`) can swap it.
- **`removeMobj(mo)`** is `P_RemoveMobj`: it unfiles the thing from its sector and block lists and marks it; the thinker list unlinks it on its next run (Lesson 35a).
- Test: `mobjState.test.ts` covers state, tics and picture; the action called once with the mobj; the zero-tic chain running both actions in order; `S_NULL` removal; and the **printed table** of an imp and a red torch over 24 tics. It also checks a −1 state never moves on, and a teleport flash (12 states × 6 tics) is gone after 72 tics.

### `src/core/sim/Mobj.ts`, `mobjMove.ts`, `spawn.ts`: mobjs with a state

- `Mobj` gains `type`, `state` (a number into `states`; vanilla keeps a pointer) and `tics`. The constructor starts it in `info.spawnstate`, copying that state's sprite and frame: the half of `P_SpawnMobj` that fills the struct in. A type no longer has a picture; its spawn *state* does.
- `mobjThinker` gains the countdown, `P_MobjThinker`'s last part:
  ```ts
  if (mo.tics !== -1) {
    mo.tics--;
    if (!mo.tics) setMobjState(mo, states[mo.state]!.nextstate);
  }
  ```
- `spawnMapThing` adds the random start: `if (mobj.tics > 0) mobj.tics = 1 + P_Random() % mobj.tics`. This is a second roll per animated map thing, so it shifts every later random number.
- The temporary `mapThingInfo.ts` (Lessons 30/35a) and `PLAYERHEIGHT` are gone: `spawn.ts` uses `infoForDoomednum` and `mobjinfo[MT_PLAYER]`.
- `mobjFlags.ts` gains `MF_NOCLIP` and `MF_MISSILE`, the two flags `mobjinfo` uses that we didn't have yet.
- Tests: `Mobj.test.ts` (spawn state; a dead imp is `S_TROO_DIE5`, TROO M forever; a floor lamp's frame is full bright) and `spawn.test.ts` (the random start rolls `rndtable[2]`; a −1 state rolls nothing; four torches start out of step; an imp now rolls twice).

### `src/core/sim/player.ts`, `mobjMove.ts`: the run animation

`movePlayer` switches a standing body to its run: `if ((cmd.forwardmove || cmd.sidemove) && mo.state === S_PLAY) setMobjState(mo, S_PLAY_RUN1)`. When friction stops a player, `xyMovement` puts a running body back to `S_PLAY`. Test: `player.test.ts`, "the body's animation".

### Renderer and browser

There's no new renderer code: a mobj's `frame` is now whatever its state says, `FF_FULLBRIGHT` included, and Lesson 30's `projectSprite` already honours it. `sprites.vissprites.test.ts` pins this: a barrel is lit by distance until `setMobjState(barrel, S_BEXP)`, after which it projects with colormap 0. The browser needs no changes either, because `Game.tick` already runs the thinkers. `e2e/states.spec.ts` checks the browser's frame hash against core at tics 0, 6, 12, 20 and 35, and saves two screenshots.

## Gotchas & vanilla quirks

- **`// VANILLA QUIRK:` `S_LIGHTDONE` names a picture no WAD has** (SHTG frame E). It's a 0-tic weapon state, so it's never on screen. `spawn.freedoom.test.ts` checks every state's picture exists in freedoom2 and expects exactly this one exception.
- **`0` for `S_NULL`.** 14 `mobjinfo` fields (mostly `meleestate`) are written `0` in `info.c`. It's the same number, and the porter writes `'S_NULL'`.
- **The random start is a `P_Random` roll.** Every animated *map* thing rolls once more at level start, so adding one torch to a map shifts every later random number (and so every demo). Things spawned during play (puffs, fog, missiles) don't roll; they start at the top of their animation.
- **The action runs after the state is set**, so it sees the thing already in its new state. If it jumps elsewhere itself (an attack with no target goes back to walking), that inner `setMobjState` leaves the thing in a state that lasts, and the outer loop stops.
- **`tics = -1` means forever**, not "already expired". `mobjThinker` never decrements it. Vanilla uses that branch for nightmare respawning (not built).
- **Removal is two-step.** `S_NULL` unfiles the thing at once (so it's no longer drawn or bumped into), but it stays in the thinker list, marked, until the next run unlinks it.
- **The run animation isn't gated on the ground.** In vanilla, holding a move key mid-air still starts the run frames, even though there's no thrust in the air.
- **Nothing pinned the RNG after spawning.** Every Lesson 15–35b hash and pin held unchanged, because tic 0 still shows spawn frames and the old e2e "expected" frames run the same `Game.tick` as the browser.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/info/states.ts#states`, `State` | `states[NUMSTATES]` (info.c), `state_t` (info.h) |
| `src/core/sim/info/states.ts#stateNum`, `S_NULL`, `S_PLAY`… | `statenum_t` (info.h) |
| `src/core/sim/info/mobjinfo.ts#mobjinfo`, `MobjInfo` | `mobjinfo[NUMMOBJTYPES]` (info.c), `mobjinfo_t` (info.h) |
| `src/core/sim/info/mobjinfo.ts#mobjType`, `MT_PLAYER` | `mobjtype_t` (info.h) |
| `src/core/sim/info/mobjinfo.ts#infoForDoomednum` | the `doomednum` search in `P_SpawnMapThing` (p_mobj.c) |
| `src/core/sim/info/sprnames.ts#sprnames` | `sprnames[NUMSPRITES]` (info.c) |
| `src/core/sim/actions.ts#actions`, `ActionFn` | `actionf_t` / the `A_*` declarations at the top of info.c |
| `src/core/sim/mobjState.ts#setMobjState` | `P_SetMobjState` (p_mobj.c) |
| `src/core/sim/mobjState.ts#removeMobj` | `P_RemoveMobj` (p_mobj.c) |
| `src/core/sim/mobjMove.ts#mobjThinker` (the countdown) | `P_MobjThinker` (p_mobj.c) |
| `src/core/sim/Mobj.ts#constructor` | the struct-filling half of `P_SpawnMobj` (p_mobj.c) |
| `src/core/sim/spawn.ts#spawnMapThing` (random start) | `P_SpawnMapThing` (p_mobj.c) |
| `src/core/sim/player.ts#movePlayer`, `mobjMove.ts#xyMovement` (run frames) | `P_MovePlayer` (p_user.c), `P_XYMovement` (p_mobj.c) |

## Try it

```sh
npm test -- src/core/sim/mobjState      # prints the imp/torch state table
npm test -- src/core/sim/info           # the table integrity tests
npx playwright test e2e/states.spec.ts  # browser vs core, prints MAP01's watched things
npm run dev                             # http://localhost:5173/?view=3d, then stand and watch
```

The printed sequence (an imp and a red torch spawned directly, so with no random start; `*` = full bright):

```text
tic  imp (3001)            tics   red torch (46)        tics
  0  S_TROO_STND   TROO A  10   S_REDTORCH    TRED A*  4
  1  S_TROO_STND   TROO A   9   S_REDTORCH    TRED A*  3
  …
  4  S_TROO_STND   TROO A   6   S_REDTORCH2   TRED B*  4
  …
 10  S_TROO_STND2  TROO B  10   S_REDTORCH3   TRED C*  2
 12  S_TROO_STND2  TROO B   8   S_REDTORCH4   TRED D*  4
 16  S_TROO_STND2  TROO B   4   S_REDTORCH    TRED A*  4
 20  S_TROO_STND   TROO A  10   S_REDTORCH2   TRED B*  4
```

On MAP01, the six things the e2e spec watches (state : tics left). Each started at its own random point:

```text
tic  0  S_POSS_STND:1  S_BON1:2  S_BON1:6  S_BON1:3  S_BON1:3  S_POSS_STND:3
tic  6  S_POSS_STND2:5  S_BON1A:2  S_BON1A:6  S_BON1A:3  S_BON1A:3  S_POSS_STND2:7
tic 12  S_POSS_STND:9  S_BON1B:2  S_BON1B:6  S_BON1B:3  S_BON1B:3  S_POSS_STND2:1
tic 20  S_POSS_STND:1  S_BON1D:6  S_BON1C:4  S_BON1C:1  S_BON1C:1  S_POSS_STND:3
tic 35  S_POSS_STND:6  S_BON1:3  S_BON1E:1  S_BON1:4  S_BON1:4  S_POSS_STND:8
```

Standing at (352, 16) facing north, tic 0 and tic 12. The nearer zombieman has swapped POSS A for POSS B (arm out), and the health bonuses have moved on through their glow:

![MAP01 at tic 0: two zombiemen idling behind a railing, health bonuses on the ledge](img/36-animated-tic0.png)
![The same view at tic 12: the right-hand zombieman's arm is out, the bonuses glow brighter](img/36-animated-tic12.png)

## Quiz (optional)

1. Every monster in MAP01 calls `A_Look` every 10 tics, yet none of them ever notices you in this lesson. Why, and what single change would make them start chasing (once Lesson 45 exists)?
   <details><summary>Answer</summary>Every action in the registry is a no-op stub, so `A_Look` never finds a target and never calls `setMobjState(mo, info.seestate)`. The table already says where to go (`seestate`, e.g. `S_TROO_RUN1`); Lesson 45 only has to replace the `A_Look` entry in `actions` with real code. No table or state-machine code changes. That's the point of data-driven behaviour.</details>
2. Why does `setMobjState` loop `while (!mo.tics)` instead of setting one state and returning? What would go wrong with a revenant's punch without the loop?
   <details><summary>Answer</summary>A 0-tic state is a pass-through that exists only to run its action. Without the loop, the revenant would sit for a whole tic in `S_SKEL_FIST1` with `tics = 0`. `mobjThinker` would then decrement it to −1, which means "forever", and the monster would freeze on that frame. The loop runs `A_FaceTarget` and falls straight through to `S_SKEL_FIST2` in the same tic.</details>
3. Map things start `1 + P_Random() % tics` into their first state, but a teleport flash spawned during play starts at the top. What would a room of eight torches look like without the random start, and why does the random start matter for demos even though it's "just cosmetic"?
   <details><summary>Answer</summary>All eight would flicker in perfect lock-step, which looks mechanical. The roll uses `P_Random`, the *sim's* RNG, not `M_Random`, so it advances the shared index. Remove it (or add one torch to a map) and every later random number shifts: damage rolls, monster decisions, everything. A recorded demo would then desync.</details>
4. We store `mo.state` as a number, where vanilla stores a `state_t *`. Name one place this is more convenient for us, and one vanilla expression it lets us mirror directly.
   <details><summary>Answer</summary>A number is plain data: it can be snapshotted, compared, hashed or sent to an agent (the future MCP observation) with no pointer to resolve. It also mirrors vanilla's pointer arithmetic `player->mo->state - states - S_PLAY_RUN1 < 4` as `mo.state - S_PLAY_RUN1 < 4`, which is how `xyMovement` checks "is it in one of the four run frames?".</details>
5. What if `info.c` had a typo and `S_BAR2`'s `nextstate` named a state that doesn't exist? What would happen in vanilla C, and in our port?
   <details><summary>Answer</summary>In C, an enum name that doesn't exist won't compile; but a wrong *number* (as a DeHackEd patch could write) would index past the array and read garbage as a state, giving a wild sprite, a random action pointer and a likely crash. In our port the rows use names, and `stateNum` throws when `states.ts` loads, so the engine refuses to start, and `states.test.ts` also checks every `nextstate` is in range.</details>

## Further reading

- Doom Wiki: [State](https://doomwiki.org/wiki/State), [Thing types](https://doomwiki.org/wiki/Thing_types), [DeHackEd](https://doomwiki.org/wiki/DeHackEd)
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the chapter on the playsim (thinkers and states)
- linuxdoom-1.10 `info.c`/`info.h`, `p_mobj.c` (`P_SetMobjState`, `P_MobjThinker`, `P_SpawnMobj`, `P_SpawnMapThing`)

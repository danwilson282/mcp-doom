# Lesson 35a: Thinkers & map things as mobjs

**Goal:** A thinker list that runs every tic, and map things spawned as real `Mobj`s.
**Branch:** lesson/35a-thinkers-map-things-as-mobjs · **Date:** 2026-12-21

## Observable outcome

`npm run dev`, open the 3D view (<http://localhost:5173/?view=3d&mobjs=1>): the map's things are drawn as before, but each one is now a real map object (mobj) linked into its sector's thing list, and only the things for the current skill appear. **K** steps through the five skills (reloading the map); **N** toggles a table in the status-bar rows with each skill's mobj, kill and item counts, the current skill highlighted, and the number of thinkers running. `npm run test:e2e` runs `e2e/mobjs.spec.ts`, which checks the browser against core at every skill and saves `docs/lessons/img/35a-hall-skill{1,4}.png`. `npm test -- src/core/sim/spawn.freedoom.test.ts` prints MAP01's counts per skill.

## In plain English

Up to now the map's things (monsters, barrels, lamps) were paintings stuck on the scenery: a list of pictures, built once, that nothing could change. This lesson makes each one a real object with its own position, size and flags, filed in two indexes like a library card in two catalogues: by room (the sector it stands in), which the renderer looks up, and by grid square (the 128×128 block it stands in), which collision will look up. Every object also joins one master to-do list, the thinker list, that the game walks once a tic, giving each its turn to act (none of them does anything yet: that's the next lessons). And the map's things are now filtered by difficulty, as the level designer intended: MAP01 has 115 things on Easy and 128 on Ultra-Violence.

## Key concepts

- **Thinker:** anything that acts once a tic: a mobj, and later a door or a flickering light. Each has a `think()`. The **thinker list** is a doubly linked ring of them that `P_RunThinkers` walks every tic.
- **Deferred removal:** removing a thinker only marks it; the walk unlinks it when it next reaches it. So a thinker can remove itself (or another) in the middle of the walk without breaking it.
- **Mobj (`mobj_t`):** a map object: position, size, momentum, `MF_*` flags, its picture (sprite and frame), and its links.
- **Spawning (`P_SpawnMapThing`):** turns each THINGS record into a mobj, if its skill bits (easy / normal / hard) include the current skill and it isn't multiplayer-only. Player starts and deathmatch starts are only remembered.
- **Sector thing lists & blocklinks (`P_SetThingPosition`):** each sector has an intrusive linked list of the mobjs whose centre is in it (`snext`/`sprev`); each blockmap block has one too (`bnext`/`bprev`). `MF_NOSECTOR` and `MF_NOBLOCKMAP` things skip one or the other.

## The problem

A level can hold hundreds of things, and every tic each must act, every frame each nearby one must be drawn, and soon every move must check the ones nearby. On a 386 with 4 MB there's no garbage collector and no hash maps to spare: id used plain C structs threaded onto **intrusive linked lists** (the links live inside the object), so adding, removing or moving a thing is a few pointer writes, with no allocation and no searching. One list says "everyone who acts", one per sector says "who is in this room" (the renderer's question), one per block says "who is near this point" (collision's question).

## The idea

One mobj lives in three lists at once:

```mermaid
flowchart LR
  subgraph T["thinker list (every tic)"]
    direction LR
    cap(("cap")) --> m1["mobj A"] --> m2["mobj B"] --> m3["mobj C"] --> cap
  end
  subgraph S["sector 7 thinglist (renderer)"]
    direction LR
    s7["sector 7"] -->|thinglist| m2s["mobj B"] -->|snext| m1s["mobj A"]
  end
  subgraph B["blocklinks[by·w+bx] (collision)"]
    direction LR
    blk["block (3,5)"] -->|bnext| m1b["mobj A"]
  end
```

Spawning one map thing, as `P_SpawnMapThing` → `P_SpawnMobj` → `P_SetThingPosition`:

```mermaid
flowchart TD
  A["mapthing (x, y, angle, type, options)"] --> B{"type 11?"}
  B -->|yes| B1["remember deathmatch start"]
  B -->|no| C{"type 1–4?"}
  C -->|yes| C1["remember player start"]
  C -->|no| D{"multiplayer-only<br/>and single player?"}
  D -->|yes| X["skip"]
  D -->|no| E{"options has<br/>this skill's bit?"}
  E -->|no| X
  E -->|yes| F["look up type → info"]
  F --> G{"deathmatch and<br/>MF_NOTDMATCH?"}
  G -->|yes| X
  G -->|no| H["spawnMobj: copy radius, height, flags,<br/>sprite; P_Random for lastlook"]
  H --> I["setThingPosition:<br/>subsector, sector list, block list"]
  I --> J["z = floor, or ceiling − height;<br/>add to thinker list"]
  J --> K["angle, MF_AMBUSH, count kills & items"]
```

Running the thinkers, with a removal in the middle:

```mermaid
sequenceDiagram
  participant R as run (P_RunThinkers)
  participant A as thinker A
  participant B as thinker B
  R->>A: think()
  A->>B: remove(B): marked only
  R->>B: marked: unlink now, don't think
  Note over R: carries on from B.next, which B still holds
```

## Plan

- [x] `ThinkerList` (`thinkers.ts`): add, run, remove marks and the run unlinks; removal during the walk is safe; things added during the walk run the same tic
- [x] `Mobj` and `setThingPosition`/`unsetThingPosition`: sector thing lists and blocklinks, `MF_NOSECTOR`/`MF_NOBLOCKMAP`, off-grid things
- [x] `spawnMobj` + `spawnMapThing`: the temporary table grows radius, height and flags; z on floor or ceiling; skill and multiplayer filtering; kill and item counts; `P_Random` per spawn
- [x] The renderer draws `sector.thinglist`; `Game` owns the thinkers and spawns map things for its skill; real-map counts per skill
- [x] Shell: **K** cycles skill, **N** the counts overlay; e2e spec + screenshots

## What we built

### `src/core/sim/thinkers.ts`: the to-do list (`thinkers.test.ts`)

Everything that acts once a tic is a `Thinker`; the `ThinkerList` is a ring around a sentinel (vanilla's `thinkercap`), so adding at the end and unlinking anywhere are a few link writes, with no special case for an empty list.

```ts
run(): void {
  for (let t = this.cap.next; t !== this.cap; t = t.next) {
    if (t.removed) {            // P_RemoveThinker only marked it…
      t.next.prev = t.prev;     // …the walk unlinks it when it gets there
      t.prev.next = t.next;
    } else t.think();
  }
}
```

Removal is **deferred** because a thinker often removes itself, or another, from inside `think()` (a monster dying, a door finishing). Unlinking on the spot would cut the list out from under the loop. The unlinked thinker keeps its `next`, so the loop carries on. Things added during a run go on the end and run that same tic.

### `src/core/sim/Mobj.ts`: a map object

A `Mobj` *is a* `Thinker` (vanilla embeds `thinker_t` as the first field of `mobj_t` and casts; we extend a class). It has what the renderer reads (`x, y, z, angle, sprite, frame`), its body (`radius, height, flags`, momentum, `floorz/ceilingz`), its links (`subsector`, `snext/sprev`, `bnext/bprev`), `lastlook` and `spawnpoint`. Its `think()` is empty for now: moving is Lesson 35b, animating Lesson 36.

### `src/core/sim/spawn.ts`: filing, spawning, filtering (`spawn.test.ts`, `spawn.freedoom.test.ts`)

- **`setThingPosition` / `unsetThingPosition`** (`P_SetThingPosition`/`P_UnsetThingPosition`): find the subsector under the centre; push the thing onto the front of `sector.thinglist` (unless `MF_NOSECTOR`) and of `level.blocklinks[by * w + bx]` (unless `MF_NOBLOCKMAP`); off the grid, in no block. Moving = unset, change x/y, set.
- **`spawnMobj`** (`P_SpawnMobj`): copy the type's body and picture, roll `P_Random` for `lastlook`, file it, take the floor and ceiling of its sector, resolve `ONFLOORZ`/`ONCEILINGZ`, add it to the thinkers.
- **`spawnMapThing`** (`P_SpawnMapThing`): remember deathmatch and player starts; skip multiplayer-only things in single player; check the skill bit; find the type (unknown → vanilla's error); skip keys in deathmatch; spawn on the floor or hanging from the ceiling; count kills and items; snap the angle to 45°; `MTF_AMBUSH` → `MF_AMBUSH`.

```ts
function skillBit(skill: Skill): number {
  if (skill === sk_baby) return 1;       // MTF_EASY
  if (skill === sk_nightmare) return 4;  // MTF_HARD
  return 1 << (skill - 1);               // easy 1, medium 2, hard 4
}
```

- **`World`**: vanilla's play globals (`thinkercap`, `gameskill`, `netgame`, `deathmatch`, `totalkills`, `totalitems`, `playerstarts`, `deathmatchstarts`) in one object per level, so two games can run side by side, as headless agents will.
- **`countMapThings`**: what a spawn would make at a skill, without spawning (and without rolling the RNG), for the overlay. It shares the filter (`mapThingInfo`) with `spawnMapThing`, so the two can't disagree.

### `src/core/sim/mapThingInfo.ts`: the temporary type table (`mapThingInfo.test.ts`)

Lesson 30's `SPAWN_SPRITES` grew into `MAP_THING_INFO`: for each of the 118 types a map can place, its `mobjinfo` name, spawn picture, radius, height and flags, generated from info.c. Still TEMPORARY: Lesson 36 replaces it with the full ported `mobjinfo` and `states`. `mobjFlags.ts` gained the 14 flags the table uses.

### Level data: `Sector.thinglist`, `Level.blocklinks`

As in r_defs.h, the level's structures point at map objects: each sector holds the head of its thing list, and `loadLevel` allocates one null head per blockmap block. These are `import type` only, so `core/map` still doesn't run any sim code.

### `src/core/render`: drawing from the sector lists

`renderFrame` lost its `things` parameter: when the walk reaches a sector, `addSprites` gets `sectorThings(sector)`, a generator over `thinglist → snext → …` (vanilla's `R_AddSprites` loop). The player isn't in any list yet (35b); when it is, its own mobj sits at the eye and `R_ProjectSprite`'s `MINZ` check drops it. `debugViews.ts` gained `drawMobjOverlay` (`debugViews.test.ts`). `Renderer.test.ts` now places things by spawning real mobjs, and checks that unlinking hides a thing and relinking elsewhere shows it there.

### `src/core/game`: skill and the world

`game/skill.ts` has `sk_baby … sk_nightmare` (doomdef.h). `Game` (`Game.test.ts`) gained `skill` (default `sk_medium`), one `rng` for the whole game, and `world`. `loadLevel` spawns the player and then the map's things; `tick` runs `playerThink` and then `world.thinkers.run()`, `P_Ticker`'s order.

### The shell

`main.ts` takes `?skill=1–5`; **K** steps to the next skill and reloads the map; **N** (3D view) toggles the overlay, also `?mobjs=1`. The status line shows the skill. The debug hook gained `world()`, `setSkill(n)`, `setMobjOverlay(on)`. An unknown thing type is a note in the status line, as before (the things after it are missing).

### Tests elsewhere

- `test/helpers/spawnThings.ts#withMapThings` spawns a level's things for a skill. The 3D e2e specs use it for their Node-side frame. Specs that build a `Game` must *not* also call it (see Gotchas).
- `Renderer.freedoom.test.ts` keeps Lessons 30–31's pinned hashes by spawning **every** thing (all skill bits, netgame), and they came out unchanged. So the sector lists draw exactly what the old stand-in drew. A new test shows skill 3 by the barrels: 23 things instead of 29.
- `e2e/things.spec.ts` and `e2e/masked.spec.ts` now pin skill 3's counts (start 17 → 6, barrels 29 → 23, room 55 → 39, railing 31 → 23). `masked.spec` and `heights.spec` no longer re-save Lessons 31 and 34's screenshots.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: every spawn rolls `P_Random`** (`lastlook = P_Random() % MAXPLAYERS`), even a lamp's. One extra thing on a map shifts every later random number, which is one reason a demo recorded on one skill desyncs on another. Our `countMapThings` exists so the overlay can count without spawning, because spawning would consume RNG rolls.
- **VANILLA QUIRK: angles snap down to 45°** (`ANG45 * (angle / 45)` with C's integer division): a thing saved at 100° faces 90°.
- **VANILLA QUIRK: the run reads a freed thinker's `next`.** `P_RunThinkers` calls `Z_Free` and then follows the freed block's `next` pointer. It works because Z_Free doesn't clear memory. We keep the links on the unlinked object, which has the same effect without the use-after-free.
- **Only the centre counts.** A thing straddling two sectors or blocks is in one list. The renderer skips a thing whose own sector the walk never reaches, even if its edge pokes into view. Collision (Lesson 40) has to search the blocks within its radius *plus* the largest thing radius (`MAXRADIUS`).
- **Skill bits are shared:** skills 1–2 both use `MTF_EASY`, 4–5 both `MTF_HARD`. On MAP01 that gives 115 / 115 / 121 / 128 / 128.
- **Spawn into a fresh level.** Spawning links things into the level's sectors, so spawning twice lists every thing twice. Three e2e specs did that by mistake (a `Game` spawned, then `withMapThings` again). Two of them still passed, because drawing a thing twice in the same place gives the same pixels. The occlusion spec caught it because it compares `vissprites` (12 instead of 6).
- **Not built yet:** the player as a mobj (35b); the spawn state's random start (`mobj->tics = 1 + P_Random() % tics`, which needs states and *also rolls the RNG*, Lesson 36); `reactiontime`/`health` (36, 45); `-nomonsters`; Doom 1's filter that drops Doom 2 monsters from non-commercial IWADs (`P_LoadThings`); spawning in deathmatch from the starts.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/thinkers.ts#ThinkerList` | `thinkercap`, `P_InitThinkers`, `P_AddThinker`, `P_RemoveThinker`, `P_RunThinkers` (p_tick.c) |
| `src/core/sim/Mobj.ts#Mobj` | `mobj_t` (p_mobj.h) |
| `src/core/sim/spawn.ts#spawnMobj` | `P_SpawnMobj` (p_mobj.c) |
| `src/core/sim/spawn.ts#spawnMapThing` | `P_SpawnMapThing` (p_mobj.c) |
| `src/core/sim/spawn.ts#setThingPosition` | `P_SetThingPosition` (p_maputl.c) |
| `src/core/sim/spawn.ts#unsetThingPosition` | `P_UnsetThingPosition` (p_maputl.c) |
| `src/core/sim/spawn.ts#spawnMapThings` | the spawning loop of `P_LoadThings` (p_setup.c) |
| `src/core/sim/spawn.ts#World` | `thinkercap`, `gameskill`, `netgame`, `deathmatch`, `totalkills`, `totalitems`, `playerstarts`, `deathmatchstarts` (globals) |
| `src/core/map/types.ts#Sector.thinglist` | `sector_t.thinglist` (r_defs.h) |
| `src/core/map/Level.ts#Level.blocklinks` | `blocklinks` (p_setup.c) |
| `src/core/render/sprites.ts#sectorThings` | the loop in `R_AddSprites` (r_things.c) |
| `src/core/game/skill.ts` | `skill_t` (doomdef.h) |
| `src/core/game/Game.ts#tick` | `P_Ticker`: players, then `P_RunThinkers` (p_tick.c) |

## Try it

```sh
npm run dev   # http://localhost:5173/?view=3d&mobjs=1 : K next skill, N overlay
npm test -- src/core/sim          # thinkers, linking, spawning, MAP01 counts
npm run test:e2e -- e2e/mobjs.spec.ts
```

MAP01's counts per skill (`spawn.freedoom.test.ts`):

```
MAP01 skill  mobjs  in sector lists  kills  items
      1    115              113     11     32
      2    115              113     11     32
      3    121              119     18     32
      4    128              126     28     32
      5    128              126     28     32
```

(Two of each count are teleport destinations: mobjs, so thinkers, but `MF_NOSECTOR`, so in no sector list and never drawn.)

The same spot in MAP01's hall, facing north-east, on Easy and on Ultra-Violence (`e2e/mobjs.spec.ts`): the hard-only zombieman on the left and the imp behind the barrier exist only at skill 4. The overlay highlights the skill being played.

![MAP01 hall at skill 1: no monsters](img/35a-hall-skill1.png)

![MAP01 hall at skill 4: a zombieman and an imp](img/35a-hall-skill4.png)

```
skill  thinkers  vissprites in the hall
    1    115     18
    2    115     18
    3    121     20
    4    128     24
    5    128     24
```

## Quiz (optional)

1. A thinker's `think()` calls `list.remove(this)`. Why doesn't `remove` unlink it right away, and what would go wrong if it did?
   <details><summary>Answer</summary>The run loop is standing on that thinker and is about to follow its <code>next</code>. Unlinking it immediately is fine for that one case, but a thinker can also remove <em>another</em> thinker, or several, including the one the loop will visit next. Deferring means removal only sets a flag, and the list is only ever re-wired at the one place that knows where the walk is: the loop itself, when it reaches the marked thinker. It's the same reason you don't splice an array inside its own <code>forEach</code>.</details>
2. Why does each mobj carry its own `snext`/`sprev` and `bnext`/`bprev` pointers instead of each sector having an array of its things?
   <details><summary>Answer</summary>Intrusive links make linking, unlinking and moving O(1) with no memory allocation: a few pointer writes. An array per sector would need to grow (malloc) and to search for the thing to remove it. In 1993, with a zone allocator and 4 MB, that was too slow and fragmented memory. The cost: a thing can be in only one sector list and one block list at a time, keyed by its centre.</details>
3. You add one torch to a map. A demo recorded before that change now desyncs, even though nobody goes near the torch. Why?
   <details><summary>Answer</summary><code>P_SpawnMobj</code> rolls <code>P_Random</code> for every spawn (for <code>lastlook</code>). One more thing shifts the RNG index by one, so every later random roll (damage, AI choices) returns a different value from the 256-entry table, and the recorded inputs no longer produce the same game.</details>
4. A monster stands exactly on the line between two sectors, its centre in sector A. The BSP walk reaches sector B but not A. Is the monster drawn? What does that tell you about collision searches?
   <details><summary>Answer</summary>No. It's only in A's thing list, and things are projected when the walk reaches their own sector. Likewise it's in one block list only, the block holding its centre. So a collision check can't look in its own block alone: it must widen the search by the largest radius any thing can have (<code>MAXRADIUS</code>) to catch things whose centre is in a neighbouring block but whose body overlaps.</details>
5. Why do skills 1 and 2 (and 4 and 5) always spawn the same things?
   <details><summary>Answer</summary>THINGS has only three skill bits: easy, normal, hard. <code>P_SpawnMapThing</code> maps I'm-too-young-to-die and Hey-not-too-rough to the easy bit, and Ultra-Violence and Nightmare to the hard bit. The differences between those pairs come from elsewhere: damage and ammo in baby mode, faster and respawning monsters in Nightmare.</details>

## Further reading

- linuxdoom-1.10 `p_tick.c`, `p_mobj.c` (`P_SpawnMobj`, `P_SpawnMapThing`), `p_maputl.c` (`P_SetThingPosition`).
- Doom Wiki: [Thing](https://doomwiki.org/wiki/Thing), [Thing types](https://doomwiki.org/wiki/Thing_types), [Mobj](https://doomwiki.org/wiki/Mobj).
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the chapter on the game loop and thinkers.

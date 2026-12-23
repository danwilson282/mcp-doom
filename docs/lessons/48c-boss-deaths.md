# Lesson 48c: Boss deaths

**Goal:** Killing the last boss of a level opens the way out, or ends the level.
**Branch:** lesson/48c-boss-deaths · **Date:** 2026-12-23

## Observable outcome

On freedoom2 MAP07, you kill the mancubi. While one is alive nothing happens; when the last one hits the floor, a wall elsewhere in the level sinks and opens a way through.

An e2e spec (`npm run test:e2e -- boss`) plays it in Node and in the browser and saves screenshots. A unit test prints the table of what each boss death does.

## In plain English

Some fights guard a door that has no handle. It opens by itself when the last guard falls, like a museum alarm that only switches off once every sensor is quiet. The odd part is how it's written: nothing in the map file says "this wall waits for those monsters". The rule is in the game's own code, as a short list of particular levels and particular monsters. Without it, the monsters would die and you'd be stuck in front of a wall for ever.

## Key concepts

- **Hard-coded scripting**: the rule is "on this map, when the last of these dies, do that". The map only provides a sector with the agreed number on it.
- **Tag 666 and 667**: the agreed numbers. A tag is how a line finds the sectors it works on (Lesson 37).
- **Checking for living brothers**: there's no counter. Each boss that dies looks through everything in the level for another of its type still alive.
- **The junk line**: floors and doors are started by a line, for its tag. No line was crossed here, so the original makes a blank one with nothing but a tag.

## The problem

The map format of 1993 has one way to make things happen: a line that the player crosses, presses or shoots. It can't say "when these are dead". Adding that would have meant a new kind of map data, and a change to the editor, for a handful of levels. So the original put the few cases it needed in the function that a boss's death animation calls.

## The idea

```mermaid
flowchart TD
  D["a boss reaches the last frame of its death"] --> M{"does this map have a rule<br/>for this monster?"}
  M -- no --> Z["nothing"]
  M -- yes --> P{"any player alive?"}
  P -- no --> Z
  P -- yes --> B{"another of its type<br/>still alive?"}
  B -- yes --> Z
  B -- no --> R{"the rule"}
  R --> F["move the floors tagged 666 or 667"]
  R --> O["open the doors tagged 666"]
  R --> X["end the level"]
```

```mermaid
sequenceDiagram
  participant S as setMobjState
  participant A as A_BossDeath
  participant T as thinker list
  participant F as evDoFloor
  S->>A: the mancubus enters S_FATT_DIE10
  A->>T: another MT_FATSO with health above 0?
  T-->>A: no
  A->>F: tag 666, lowerFloorToLowest
  F->>T: adds a FloorMove
  Note over T,F: the floor sinks 1 unit a tic from here on
```

## Plan

- [x] The table of boss deaths, and which map each belongs to
- [x] `A_BossDeath`: a player alive, no living brothers, then the rule
- [x] `A_KeenDie`: the same idea on any map
- [x] MAP07 played: e2e spec, hashes and screenshots

## What we built

### `src/core/sim/bosses.ts`: the rules, and who checks them (tests: `bosses.test.ts`)

The list of special fights, and the two functions that dying monsters call. The original has nested `switch`es, once to check the map and again to act. We have one table:

```ts
MAP07: {
  MT_FATSO: { floor: 'lowerFloorToLowest', tag: 666 },
  MT_BABY: { floor: 'raiseToTexture', tag: 667 },
},
E2M8: { MT_CYBORG: 'exit' },
```

`A_BossDeath` runs on the last frame of a boss's death. It asks four questions in the original's order: does this map have a rule for me, is a player alive, is another of my kind alive, and if not, what's the rule?

"Another of my kind" is `brotherAlive`, a walk through every thinker in the level:

```ts
if (other instanceof Mobj && !other.removed && other !== mo && other.info === mo.info && other.health > 0) return true;
```

It's slow compared with a counter, but it runs only when a boss dies, and it can't get out of step with the truth. It's like asking the database `SELECT 1 WHERE alive` rather than keeping a cached count.

`doEffect` carries out the rule with code we already had: `evDoFloor` (Lesson 38b on), `evDoDoor` (Lesson 37) or `world.exit` (Lesson 48a).

`A_KeenDie` is the simpler cousin for the hanging figures: the last one opens the doors tagged 666, on any map.

### `src/core/sim/actions.ts`: plugging them in (tests: `actions.test.ts`)

Both names were already in the state table, pointing at stubs that did nothing. Now they point at the real functions. The only stubs left are the MAP30 brain's.

### `src/core/sim/Mobj.ts`: a little more world

A thing can now reach `exit` and `textureheight` on its world, because a boss can end the level or raise a floor by a texture's height.

## Gotchas & vanilla quirks

- **It happens when the body lands, not when the health runs out.** The action is on the last frame of the death, about 1.5 seconds later for a mancubus.
- **VANILLA QUIRK: an unknown episode takes any boss.** On E5M8 and up, the last of *any* of the five types ends the level.
- **VANILLA QUIRK: `A_KeenDie` doesn't check much.** It asks neither which map it is nor whether a player is alive. Freedoom's MAP11 and MAP27 use it.
- **"Last" means last of that type.** On MAP07 the mancubi and arachnotrons are counted apart, each with its own tag.
- **Freedoom's MAP07 has no sector tagged 667**, so its arachnotrons die without effect. A rule with nothing to act on is harmless.
- **It can happen twice.** On Nightmare a boss can come back, and killing it runs the rule again. The floor is already down, so you don't notice; on E2M8 the level has long ended.
- **A boss that's crushed to gibs before its last frame never reaches it.** The rule then doesn't run.
- **Map names, not numbers.** The original checks the episode and the map number; our table is keyed by the map's name, which holds both.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/sim/bosses.ts#A_BossDeath` | `A_BossDeath` (p_enemy.c) |
| `src/core/sim/bosses.ts#BOSS_DEATHS` | the `switch`es on `gameepisode` and `gamemap` in it |
| `src/core/sim/bosses.ts#A_KeenDie` | `A_KeenDie` (p_enemy.c) |

## Try it

```
npm test -- bosses
npm run test:e2e -- boss
```

What each boss death does, printed by `bosses.test.ts`:

```
map    last of      what happens
MAP07  MT_FATSO    666 lowerFloorToLowest
MAP07  MT_BABY     667 raiseToTexture
E1M8   MT_BRUISER  666 lowerFloorToLowest
E2M8   MT_CYBORG   normal exit
E3M8   MT_SPIDER   normal exit
E4M6   MT_CYBORG   666 blazeOpen
E4M8   MT_SPIDER   666 lowerFloorToLowest
E5M8   (any of the five)  normal exit
```

MAP07, printed by `boss.spec.ts` (some rows left out):

```
ready       tic  49  mancubi alive 4  wall top -200
three-dead  tic 149  mancubi alive 1  wall top -200
last-dead   tic 254  mancubi alive 0  wall top -200
sinking     tic 309  mancubi alive 0  wall top -244
open        tic 369  mancubi alive 0  wall top -296
```

Or play it: `npm run dev`, open `/?paused=1&view=3d&map=MAP07`, and in the console:

```js
for (let i = 0; i < 8; i++) __mcpDoom.giveWeapon(6);
__mcpDoom.setGodMode(true); __mcpDoom.setPlayer(2528, 300, 0xc0000000); __mcpDoom.resume()
```

Tap Ctrl to fire (the BFG won't fire if you were already holding it when it came up). When all four are dead, go and look at the wall:

```js
__mcpDoom.setPlayer(1688, 1300, 0x40000000)
```

Three bodies in the pit. One mancubus is still alive, so nothing has changed:

![Three dead mancubi](img/48c-boss-three-dead.png)

The wall, as the last one falls:

![A blank rock wall behind a dead tree](img/48c-boss-wall.png)

Its body has landed, and the wall is sinking:

![The wall half way down, a green room behind it](img/48c-boss-sinking.png)

Open:

![The hidden room, open](img/48c-boss-open.png)

## Quiz (optional)

1. Why look through the whole thinker list each time a boss dies, rather than keep a count of living bosses?

<details><summary>Answer</summary>A count has to be updated everywhere a boss can appear, die, be raised by an arch-vile or respawn, and one missed place means a wall that never opens. The list is the truth. It's a slow way to ask, but it's asked only a few times per level.</details>

2. You kill the last mancubus, but its shot kills you before it finishes falling. What happens to the wall?

<details><summary>Answer</summary>Nothing: when the body lands, no player is alive, so the rule stops there. It doesn't run later either. You restart the level anyway.</details>

3. You make your own map, put mancubi on it with a sector tagged 666, and save it as MAP05. What happens when they all die?

<details><summary>Answer</summary>Nothing. The rule belongs to MAP07, not to the tag. Hanging Keens would work, because `A_KeenDie` doesn't check the map. This is why Freedoom uses them on MAP11 and MAP27.</details>

4. The original starts the floor with a `line` that isn't on the map. Why?

<details><summary>Answer</summary>`EV_DoFloor` was written for lines, and reads the tag from the one that was used. Here none was, so a blank one carrying only the tag reuses all that code unchanged.</details>

5. Would it matter if the rule ran when the boss's health reached 0, instead of on its last frame?

<details><summary>Answer</summary>It would still work, but it would feel different: the wall would move, or the level end, while the monster was still standing. The death animation gives the player a moment to see that they've won.</details>

## Further reading

- Doom Wiki: *Tag 666*, *Tag 667*, *Commander Keen*.
- linuxdoom-1.10: `p_enemy.c` (`A_BossDeath`, `A_KeenDie`), `p_floor.c` (`EV_DoFloor`), `p_doors.c` (`EV_DoDoor`).

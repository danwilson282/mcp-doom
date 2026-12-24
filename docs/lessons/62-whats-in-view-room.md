# Lesson 62: What's in view: the room

**Goal:** Describe the space in view: walls, openings, steps, drops and ceilings.
**Branch:** lesson/62-whats-in-view-room · **Date:** 2026-12-24

## Observable outcome

The same moment three ways: the picture, a map with the agent's rays drawn on it, and the text: `npx tsx tools/agent-view.ts freedoom2.wad MAP01`.

## In plain English

Our friend on the phone can now say who's in the room, but not where the doors are. Today they learn to describe the room itself. They do it the way you'd explore a dark room with a long stick: point it a little further round each time, and note what it meets and how far off. Neighbouring pokes that say the same thing become one sentence: "wall on the left, 120 away". Without this the agent can fight but not walk anywhere.

## Key concepts

- **Ray**: an imaginary straight line from the player's eye, followed until something stops it.
- **Fan of rays**: a few dozen rays spread across the view. Think of a photo only 31 pixels wide, where each pixel is a distance instead of a colour (a **depth buffer**).
- **Sector**: an area of the map with one floor height and one ceiling height. A room is one or more of them.
- **Two-sided line**: a line on the map with a sector on both sides, so you may be able to pass. A step, a ledge, a window and a door are all this, with different heights.
- **Opening**: the gap over a two-sided line, from the higher floor to the lower ceiling.
- **Merging**: turning neighbouring rays with the same story into one line of text.

## The problem

The map has everything about the room, but as thousands of lines with numbers, most of them out of sight. A player glances at the screen and thinks "corridor on the right, ledge too high to climb". We need that glance: only what's visible, in terms of where you can walk, in a few lines of text.

## The idea

```mermaid
flowchart LR
  A["31 rays across<br/>the view"] --> B["follow each one,<br/>line by line"] --> C["its story:<br/>steps, drops,<br/>what stops you"] --> D["merge neighbours<br/>with the same story"] --> E["text"]
```

What each line a ray meets means for a player:

```mermaid
flowchart TD
  L["the ray meets a line"] --> S{"anything<br/>behind it?"}
  S -- no --> W["wall, or a switch"]
  S -- yes --> O{"is there a gap?"}
  O -- "none" --> D["door, or a wall"]
  O -- "under 56 high" --> G["too low to fit"]
  O -- yes --> U{"floor beyond?"}
  U -- "over 24 up" --> E["ledge: can't climb"]
  U -- "up to 24 up" --> P["step: walk on"]
  U -- "over 24 down" --> R["drop: no way back up"]
  U -- "level" --> P2["walk on"]
```

## Plan

- [x] One ray: how far to the wall, and what each line on the way means
- [x] Only what the player could see: over ledges, under ceilings, in the dark
- [x] Floors, doors and switches by looks
- [x] Merge the rays into text
- [x] The whole view: status, message, things, room, with a limit
- [x] The picture, the rays on the map, and the text side by side

## What we built

**`src/agent/view/room.ts`** (test: `room.test.ts`) casts the rays. `castRay` follows one: it goes from line to line, nearest first, and asks of each what a player would. Can I step up that? Is the gap high enough? Those are the numbers from the game's own movement code: 24 up, 56 high.

A ray also has to be fair, so it carries a window of what can still be seen past everything so far:

```ts
top = Math.min(top, slope(opening.opentop / FRACUNIT, at));
bottom = Math.max(bottom, slope(opening.openbottom / FRACUNIT, at));
if (top <= bottom) return stop('hidden', at);
```

A ledge hides what's just below it, and a low ceiling hides what's above. So a pit has a depth only if you can see its bottom, and a ledge has a height only if you can see its top. Light works as in Lesson 61. In the dark a ray says where the dark starts, not where the wall behind it is: that would tell the agent how big a dark room is.

**`src/agent/config/surfaces.ts`** (test: `surfaces.test.ts`) says what floors and walls look like: "green liquid", "door", "switch". It goes by the picture on the wall, never by what the wall does. Some doors are painted as plain wall. Those are secrets, and the text calls them walls.

**`src/agent/view/roomText.ts`** (test: `roomText.test.ts`) turns 31 rays into a few lines. Neighbours with the same story share one. A jump in distance starts a new one, because that's what a corner or a way through looks like. Steps you can walk up never split a line; they're only summed up.

**`src/agent/view/view.ts`** (test: `view.test.ts`) puts the whole view together: status bar, message, things, room. It's never more than 2,000 characters, about 500 tokens. `Observation` has a new field, `room`, for it.

**`tools/agent-view.ts`** (test: `agent-view.test.ts`) shows one moment three ways: the picture, the rays, the text.

**Nothing in `src/core` changed.**

## Gotchas & vanilla quirks

- **Checked against the game's own movement.** A test walks a very thin player along 1,240 rays on five maps with `tryMove`. They never got past where a ray said they'd stop. All but four got as far as it said, and those four skimmed a corner by a fifth of a unit or less.
- **A test can be wrong too.** At first the thin player walked straight through walls. The radius is fixed point, so "1" meant 1/65,536 of a unit: thin enough to hop over a line between two strides.
- **A ray has no width, a player is 32 across.** A crack too narrow for a player looks like a way through.
- **Things on the floor don't count.** A barrel in a doorway is in the things, not the room.
- **Invisible barriers stay invisible.** Some lines stop a player with nothing drawn there. A person couldn't tell, so the text doesn't say.
- **A small step whose floor is hidden is still called small.** Strictly, a player couldn't be sure until they got closer.
- **Too much to say?** The text gives up detail, not one side of the room: first the floors and small steps, then the drops. In 768 looks over all of Freedoom 2's maps, half took under 120 characters.
- **`P_PathTraverse` leaves a mark.** It counts up `validcount` so as not to test a line twice. That isn't part of the game's state: a test checks that looking leaves its hash alone.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `castRay`, line by line | `P_PathTraverse` (p_maputl.c) |
| the gap at each line | `P_LineOpening` (p_maputl.c) |
| 24 up, 56 high | `P_TryMove`, `P_CheckPosition` (p_map.c) |
| the shrinking window | `P_CrossSubsector` (p_sight.c) |
| how dark | `R_RenderSegLoop` (r_segs.c) |
| `roomText.ts`, `view.ts` | none |

## Try it

`npx tsx tools/agent-view.ts freedoom2.wad MAP01` prints the text and writes both pictures to `headless/`. Any map in any of your WADs will do: `DOOM1.WAD E1M1`.

![MAP01, first tic: a dark hall, steps down, and a lit door at the far end](img/62-map01.png)

![The same moment from above: 31 rays from the player, green where they meet the door](img/62-map01-rays.png)

Grey rays end at a wall, green at a door or a switch, orange at a ledge or low gap you can't pass, and blue in the dark.

```
health 100, armor 0, holding pistol (also fist), bullets 50, no keys

THINGS
nothing but the room

ROOM
ceiling 128 up
left 44: small steps down, wall 280
left 41 to left 38: small steps down, too dark past 270-280
left 35 to left 9: small steps down 32-64, wall 330-780
left 6 to ahead: small steps down 64, door 900
right 3: small steps down 64, too dark past 800
right 6: small steps down 64, wall 770
right 9 to right 12: small steps down 32, wall 320-420
right 15: small steps down, too dark past 220
right 18 to right 44: small steps down, wall 140-210
```

The way out is "left 6 to ahead: door 900". The slip for it starts with `forward`.

## Quiz (optional)

1. Why does the text call a secret door a wall, when the engine knows it opens?
<details><summary>Answer</summary>Because it's painted as a wall, and that's all a player can see. Saying "door" would find every secret for the agent, and its score would no longer be about playing.</details>

2. Two neighbouring rays both end at a wall, one at 100 and one at 400. Why start a new line, and when not to?
<details><summary>Answer</summary>A jump like that usually means a corner, or an opening you could walk into: just what the agent needs to know. The exception is when both hit the same wall. Seen almost edge-on, one wall really does run from 100 to 400.</details>

3. You stand at the edge of a deep, narrow pit. Why does the text leave out how deep it is, and what could the agent do about it?
<details><summary>Answer</summary>From where you stand, the edge hides the bottom, and the ray's window says so. Moving closer lets you see further down, so the depth appears, just as it would for a person.</details>

4. In a dark room, why report where the dark begins and not where the ray hits something?
<details><summary>Answer</summary>The distance to a wall you can't see is something a player couldn't know. "Too dark past 220" is honest. "Dark wall at 700" would measure the room for them.</details>

5. Why check the rays by walking a player along them, when `castRay` has its own tests?
<details><summary>Answer</summary>Its own tests use small rooms and our own idea of the rules, so they'd share any misunderstanding. The movement code is what really decides where a player can go. Agreeing with it on real maps means something.</details>

## Further reading

- `docs/mcp-requirements.md`, "What the agent sees" (V1 to V3).
- Lessons 32 (collision) and 44 (line of sight).
- `p_maputl.c` and `p_sight.c` in linuxdoom-1.10.

# Lesson 44: Line of sight

**Goal:** Decide whether one thing can see another, quickly and exactly.
**Branch:** lesson/44-line-of-sight · **Date:** 2026-12-22

## Observable outcome

On freedoom2 MAP01's automap, the new sight overlay (**S**) draws a line from every monster to the player: green if that monster can see you, red if it can't. An e2e spec (`npm run test:e2e -- sight`) builds the same scene in Node and in the browser, checks both list the same monsters with the same answers and draw the same frame (by hash), and saves `docs/lessons/img/44-sight-overlay.png`.

## In plain English

Before a monster can wake up and come for you (next lesson), the engine has to answer one question over and over: "can this monster see that player?" Imagine stretching a piece of string from the monster's eyes to you. If the string hits a solid wall, no. If it passes through a doorway, a window or over a ledge, it might still get through, as long as it squeezes between the floor and ceiling of every opening on the way. Until now our answer was a stand-in that only asked a precomputed "these two rooms can never see each other" table and otherwise said yes, so explosions reached through walls. This lesson does it properly, and fast: the engine reuses the map's existing "which room is in front of which" tree to visit only the rooms the string passes through, in order, and gives up at the first wall. Heights are handled with a cone from the eyes to the target's head and feet. Every gap on the way can only narrow the cone; once it shuts, the answer is no.

## Key concepts

- **REJECT early-out**: the node builder's sector-pair table (Lesson 10). A set bit means "never", so the expensive check is skipped. It's only a hint: a clear bit means "maybe".
- **`P_CheckSight`**: the real check. Stretch a 2D line (the *sight trace*) from the looker to the target, then walk the BSP tree along it.
- **Walking the BSP, not the blockmap**: at each node, cross the side the looker is on first, then the other side only if the trace reaches across the partition. It visits exactly the subsectors the trace passes through, in order from the looker.
- **Crossing a subsector**: test each of its segs' lines against the trace. A crossed one-sided line blocks sight at once. A crossed two-sided line is an *opening* (the gap between the higher floor and the lower ceiling).
- **Top and bottom sight slopes**: the cone from the looker's eyes to the target's head and feet. Every opening the trace passes through narrows the cone. If the top drops to or below the bottom, sight is blocked.
- **`validcount` again**: a line split into two segs (one per side) is tested once per check.
- **Why it's separate from hitscan**: a bullet needs *what it hits first* (sorted intercepts, things too). Sight only needs *yes or no*, ignores things, and can stop at the first blocker, so a cheaper walk does.

## The problem

Every awake monster asks "can I see my target?" every few tics, and a sleeping one asks on its look frames. On a 386 with dozens of monsters this had to be cheap. The REJECT table turns most "no" answers into one bit lookup. For the rest, the BSP tree the renderer already uses splits the map into convex pieces in a front-to-back order, so a walk down it visits only the pieces the sight line passes through, with no sorting and no blockmap. No floats: the cone's edges are fixed-point slopes, and each opening clips them with one `FixedDiv`.

## The idea

```mermaid
flowchart TD
  A["checkSight(t1, t2)"] --> R{"REJECT bit set<br/>for (sector1, sector2)?"}
  R -- yes --> NO["false: can't see"]
  R -- no --> S["validcount++<br/>eye z = top − height/4<br/>topslope = head − eye<br/>bottomslope = feet − eye"]
  S --> B["crossBSPNode(root)"]
  B --> N{"node or subsector?"}
  N -- node --> SIDE["side = looker's side of partition<br/>(on the line counts as front)"]
  SIDE --> C1["crossBSPNode(children[side])"]
  C1 -- blocked --> NO
  C1 -- ok --> SAME{"target on the<br/>same side?"}
  SAME -- yes --> YES["true"]
  SAME -- no --> C2["crossBSPNode(children[side ^ 1])"]
  N -- subsector --> SUB["crossSubsector: each seg's line,<br/>once per check (validcount)"]
  SUB --> CROSS{"trace crosses it?"}
  CROSS -- no --> SUB
  CROSS -- "yes, one-sided" --> NO
  CROSS -- "yes, two-sided" --> OPEN["narrow topslope / bottomslope<br/>by the opening"]
  OPEN -- "topslope ≤ bottomslope" --> NO
  OPEN -- "still open" --> SUB
```

The sight cone seen from the side. The slopes are measured per *whole trace*: a slope of `s` means "at the far end, `s` above the eyes", so an opening a fraction `frac` of the way along clips with `(edge − eye) / frac`:

```
        ceiling of an opening ─┐
  eye ●───────────────────────┼─────── topslope (narrowed)          ┌─ target's head
        ╲                     │                                     │
          ╲                   ·  opening                            │  target
             ╲                │                                     │
                ╲_____________┘ floor of a higher ledge ─ bottomslope (narrowed)
                                                                    └─ target's feet
  frac:  0 ..................... frac ............................. 1
```

## Plan

- [x] `divlineSide` (`P_DivlineSide`): which side of a line a point is, with the "on the line" answer (2) and vanilla's typo
- [x] `crossSubsector`: a crossed one-sided line blocks; a two-sided opening narrows the slopes; `validcount` once per line
- [x] `crossBSPNode` + full `checkSight`: REJECT first, then the BSP walk (wall blocks, window allows, raised floor blocks low sight, symmetry)
- [x] `sightLines` and the sight overlay on the automap (S): monsters → player lines, green/red; debug-hook `sight()` + e2e spec and screenshot

## What we built

### `src/core/sim/sight.ts` (tests: `sight.test.ts`)

The answer to "can this thing see that one?". It replaces Lesson 43b's REJECT-only stand-in, so splash damage (`radiusAttack`) is now stopped by walls, and Lesson 45's monsters get a real pair of eyes.

**`divlineSide(x, y, node)`** (`P_DivlineSide`): which side of an infinite line a point is on. Unlike Lesson 41's `pointOnDivlineSide`, it has three answers, so a trace that only *touches* a line or corner counts as crossing it:

```ts
const left = Math.imul(node.dy >> FRACBITS, dx >> FRACBITS);
const right = Math.imul(dy >> FRACBITS, node.dx >> FRACBITS);
if (right < left) return 0;
if (left === right) return 2;   // on the line
return 1;
```

Both factors are whole map units, so anything less than a unit off the line is "on" it. That's cheap integer maths on a 386, and slightly generous.

**`SightTrace`**: vanilla's p_sight.c globals (`strace`, `t2x`/`t2y`, `sightzstart`, `topslope`, `bottomslope`) gathered into one object per check. The slopes are **heights at the far end of the trace**, not per-unit gradients. So a gap edge a fraction `frac` of the way along clips the cone with one divide: `(edge − eye) / frac`.

**`crossSubsector(level, num, sight)`** (`P_CrossSubsector`): one convex piece of the map. For each seg's line, it is skipped if it was already tested in this check (`validcount`). Otherwise, it counts as crossed only if the line's ends straddle the trace *and* the trace's ends straddle the line. A crossed one-sided line returns `false`. A crossed two-sided line is an opening from the higher floor to the lower ceiling:

```ts
if (openbottom >= opentop) return false;           // a closed door: quick out
const frac = interceptVector(sight.trace, divl);
if (front.floorheight !== back.floorheight) {       // only a real step clips the bottom
  const slope = FixedDiv((openbottom - sight.sightzstart) | 0, frac);
  if (slope > sight.bottomslope) sight.bottomslope = slope;
}
// …the same for the ceiling and topslope…
if (sight.topslope <= sight.bottomslope) return false; // the cone has shut
```

**`crossBSPNode(level, bspnum, sight)`** (`P_CrossBSPNode`): the walk. It crosses the looker's side of each partition first. If the target is on that same side, the trace never crosses the partition and the far half is skipped entirely. A looker exactly on a partition counts as the front.

**`checkSight(level, t1, t2)`** (`P_CheckSight`): REJECT first, so a "never" returns before any walk. Then `validcount++`, eyes at `z + height − height/4`, the cone to `t2`'s head and feet, and the walk from the root (`nodes.length − 1`, or subsector 0 for a map with no nodes).

### `test/helpers/rowMap.ts`: `rowBsp(spec, rooms)`

Gives Lesson 38's corridor of rooms a real BSP tree: one subsector per room, one node per boundary, and the root last as a node builder writes it. A boundary made one-sided loses its back seg. Windows, sills and walls between rooms are then one line of test setup each.

### `src/core/ui/automap.ts`: the sight overlay (tests: `automap.test.ts`)

A debug view, not vanilla. `sightLines(level, player)` lists every living monster (`MF_COUNTKILL`, health > 0), sector by sector, with `checkSight(monster, player)`: the monster is the looker, as `A_Look` will ask it next lesson. `drawSight` draws a box round each monster and a line to the player in `SIGHT_SEES_COLOR` (green) or `SIGHT_BLIND_COLOR` (red). It uses shades of their own so they can't be mistaken for walls or the trace overlay. `toggleSightOverlay` is the **S** key.

### Shell: `main.ts`, `debugHook.ts`, `index.html`; spec `e2e/sight.spec.ts`

**S** on the automap toggles the overlay. The hook gains `setSightOverlay(on)` and `sight()` (each monster's type, position and `sees`). The spec builds the scene in Node and in the browser, and expects the same 18 answers and the same frame hash. It prints the table and saves the screenshot.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/sight.ts#checkSight` | `P_CheckSight` (p_sight.c) |
| `src/core/sim/sight.ts#crossBSPNode` | `P_CrossBSPNode` (p_sight.c) |
| `src/core/sim/sight.ts#crossSubsector` | `P_CrossSubsector` (p_sight.c) |
| `src/core/sim/sight.ts#divlineSide` | `P_DivlineSide` (p_sight.c) |
| `src/core/sim/pathTraverse.ts#interceptVector` (reused) | `P_InterceptVector2` (p_sight.c), the same maths as `P_InterceptVector` |
| `src/core/sim/sight.ts#SightTrace` | the globals `strace`, `t2x`/`t2y`, `sightzstart`, `topslope`, `bottomslope` (p_sight.c) |
| `src/core/map/loadReject.ts#canPossiblySee` | the `rejectmatrix` test at the top of `P_CheckSight` |
| `src/core/ui/automap.ts#sightLines`, `drawSight` | none: our debug view (the question `A_Look` asks, p_enemy.c) |

## Try it

```sh
npm test -- src/core/sim/sight.test.ts   # divlineSide, crossSubsector, walls, windows, sills, ledges, REJECT
npm run test:e2e -- sight                # Node vs browser, prints the table, saves the screenshot
npm run dev                              # then: freedoom2 MAP01, automap (V), S for sight, 0 for the whole map
```

Walk around with the overlay on. Lines flick between red and green as you step past a doorway's edge, or onto and off a step.

![MAP01's automap with the sight overlay: from the central hub, green lines to the six monsters that can see the player, red lines through walls to the other twelve](img/44-sight-overlay.png)

The spec's table, for the spot (1040, −352). Type 1 is `MT_POSSESSED`, 2 `MT_SHOTGUY`, 11 `MT_TROOP`:

```
│ (index) │ type │ x    │ y     │ sees  │
│ 0       │ 1    │ 1392 │ -160  │ true  │
│ 1       │ 1    │ 416  │ 176   │ false │
│ 2       │ 1    │ 352  │ 224   │ false │
│ 3       │ 1    │ 1232 │ 192   │ true  │
│ 4       │ 1    │ 1024 │ 328   │ true  │
│ 5       │ 11   │ 56   │ -832  │ false │
│ 6       │ 2    │ 1752 │ -936  │ false │
│ 7       │ 2    │ 1952 │ 48    │ false │
│ 8       │ 1    │ 404  │ -1160 │ false │
│ 9       │ 11   │ -48  │ -1088 │ false │
│ 10      │ 1    │ 664  │ -656  │ false │
│ 11      │ 1    │ 912  │ 784   │ false │
│ 12      │ 2    │ 1208 │ 680   │ false │
│ 13      │ 1    │ 832  │ 240   │ true  │
│ 14      │ 11   │ 1328 │ -432  │ true  │
│ 15      │ 1    │ 1248 │ -752  │ false │
│ 16      │ 2    │ 1376 │ -1024 │ true  │
│ 17      │ 1    │ 1952 │ -536  │ false │
```

## Quiz (optional)

1. Lesson 42b's bullets already trace a line through the level. Why does sight use a different walk (the BSP rather than the blockmap's sorted intercepts)?
   <details><summary>Answer</summary>A bullet needs <em>what it hits first</em>, things included, so it collects every crossing and sorts them by distance. Sight needs only yes or no, ignores things, and can stop at the first blocker. The BSP walk visits only the subsectors the trace passes through, already in order from the looker, with no list and no sort, and skips whole halves of the map whenever the target is on the looker's side of a partition.</details>
2. The slopes are stored as "height at the far end of the trace" instead of "height per map unit". What does that buy on a 1993 CPU?
   <details><summary>Answer</summary>An opening a fraction <code>frac</code> of the way along becomes a slope with one <code>FixedDiv((edge − eye), frac)</code>, and <code>frac</code> comes straight from the intercept maths. Per-unit slopes would need the trace's length (a square root) and the distance to each opening. One integer divide per edge is all it costs.</details>
3. What would go wrong if `crossSubsector` didn't stamp `validcount` on each line?
   <details><summary>Answer</summary>A two-sided line has a seg in each subsector it borders, so the walk would meet it twice. The answers wouldn't change (clipping the cone by the same opening twice does nothing new), but each two-sided line would cost two sets of side tests and possibly two divides, roughly doubling the work for the most common lines in a level.</details>
4. A monster stands on a high ledge, set back from its edge, and you stand below. Neither of you can see the other. You walk away from the ledge, and suddenly you can see each other. Why?
   <details><summary>Answer</summary>The ledge's edge clips the bottom of the cone at <code>(ledge − eye) / frac</code>. Walking back raises <code>frac</code> (the edge is now a bigger fraction of the way along the trace), which lowers that slope, until it drops below the slope to the monster's head (and, the other way round, below its eye line to your body). It's the real-world effect of stepping back from a cliff to see what's on top.</details>
5. Why keep the `x == node->y` typo instead of fixing it?
   <details><summary>Answer</summary>Sight decides when monsters wake and whether they attack, and those decisions change the random number calls and every later tic. A demo recorded with the original engine assumes the original's answers, so a "fixed" sight check would make demos desync (Lesson 57's determinism test). Faithful reproduction means keeping the bug and commenting it.</details>

## Further reading

- linuxdoom-1.10 `p_sight.c` (the whole file is the lesson)
- Doom Wiki: *Reject*, *Line of sight*
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the BSP chapter (the same tree, walked for a different question)

// Moving things around the map without walking through walls or each other,
// and filing them where they can be found. Our slice of p_map.c
// (P_CheckPosition, PIT_CheckThing, PIT_CheckLine, P_TryMove, P_SlideMove)
// and of p_maputl.c (P_PointOnLineSide, P_BoxOnLineSide, P_LineOpening,
// P_AproxDistance, P_SetThingPosition, P_UnsetThingPosition), P_ThingHeightClip and
// P_ChangeSector, which re-fit things under a moving floor or ceiling, and
// P_TeleportMove, which drops a teleporting thing on its destination.
import type { Level } from '../map/Level';
import { MAXRADIUS } from '../map/groupLines';
import { blockAt, MAPBLOCKSHIFT } from '../map/loadBlockmap';
import type { Line, Sector } from '../map/types';
import { ML_BLOCKING, ML_BLOCKMONSTERS, ML_TWOSIDED, SlopeType } from '../map/types';
import { ANG180, ANGLETOFINESHIFT } from '../math/angle';
import { BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP, type BBox } from '../math/bbox';
import { FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { finecosine, finesine } from '../math/tables';
import { pointInSubsector } from '../render/bsp';
import { blockLinesIterator, blockThingsIterator } from './blockIter';
import { MT_PLAYER, mobjinfo, mobjType, stateNum } from './info';
import { damageMobj } from './interaction';
import { type Intercept, pathTraverse, PT_ADDLINES } from './pathTraverse';
import type { Mobj, MobjWorld } from './Mobj';
import { MF_DROPOFF, MF_DROPPED, MF_FLOAT, MF_MISSILE, MF_NOBLOCKMAP, MF_NOSECTOR, MF_PICKUP, MF_SHOOTABLE, MF_SKULLFLY, MF_SOLID, MF_SPECIAL } from './mobjFlags';
import { removeMobj, setMobjState } from './mobjState';
import { spawnMobj, type World } from './spawn';

/** Which side of a line something is on: 0 front (right of v1 → v2), 1 back. */
export type LineSide = 0 | 1;

/**
 * Which side of `line` the point (x, y) is on: 0 front, 1 back. Our
 * `P_PointOnLineSide` (p_maputl.c). Same idea as the renderer's
 * `R_PointOnSide` for partitions, but for linedefs.
 *
 * Axis-aligned lines need one compare. A sloped line compares two cross
 * products; the line's own deltas are cut to whole units first (`>> FRACBITS`)
 * so the products fit in FixedMul without much lost: they only need to be
 * compared, not to be exact.
 *
 * VANILLA QUIRK: a point exactly on an axis-aligned line counts as being on
 * its west or south side (`x <= v1.x`, `y <= v1.y`), whichever way the line
 * runs, so it's the back of a north or west line but the front of a south or
 * east one. On a sloped line a tie is always the back.
 */
export function pointOnLineSide(x: number, y: number, line: Pick<Line, 'v1' | 'dx' | 'dy'>): LineSide {
  const { v1, dx, dy } = line;
  if (dx === 0) return x <= v1.x ? (dy > 0 ? 1 : 0) : dy < 0 ? 1 : 0;
  if (dy === 0) return y <= v1.y ? (dx < 0 ? 1 : 0) : dx > 0 ? 1 : 0;

  const left = FixedMul(dy >> FRACBITS, (x - v1.x) | 0);
  const right = FixedMul((y - v1.y) | 0, dx >> FRACBITS);
  return right < left ? 0 : 1;
}

/**
 * Which side of `line` the box is on: 0 front, 1 back, or -1 if the line
 * passes through it. Our `P_BoxOnLineSide` (p_maputl.c).
 *
 * Only two corners are tested, the pair the line's `slopetype` says are on
 * opposite sides of any line through the box: for a line going up and right
 * (positive slope), the top-left and bottom-right corners; for one going
 * down and right, the other two. If both are on the same side, the whole box
 * is. Horizontal and vertical lines just compare the box's edges.
 */
export function boxOnLineSide(box: BBox, line: Pick<Line, 'v1' | 'dx' | 'dy' | 'slopetype'>): LineSide | -1 {
  let p: number;
  let p2: number;
  switch (line.slopetype) {
    case SlopeType.HORIZONTAL:
      p = box[BOXTOP] > line.v1.y ? 1 : 0;
      p2 = box[BOXBOTTOM] > line.v1.y ? 1 : 0;
      // Above an eastward line is its left: the back. A westward line is the other way round.
      if (line.dx < 0) {
        p ^= 1;
        p2 ^= 1;
      }
      break;
    case SlopeType.VERTICAL:
      p = box[BOXRIGHT] < line.v1.x ? 1 : 0;
      p2 = box[BOXLEFT] < line.v1.x ? 1 : 0;
      if (line.dy < 0) {
        p ^= 1;
        p2 ^= 1;
      }
      break;
    case SlopeType.POSITIVE:
      p = pointOnLineSide(box[BOXLEFT], box[BOXTOP], line);
      p2 = pointOnLineSide(box[BOXRIGHT], box[BOXBOTTOM], line);
      break;
    case SlopeType.NEGATIVE:
      p = pointOnLineSide(box[BOXRIGHT], box[BOXTOP], line);
      p2 = pointOnLineSide(box[BOXLEFT], box[BOXBOTTOM], line);
      break;
  }
  return p === p2 ? (p as LineSide) : -1;
}

/** The gap a two-sided line leaves between its two sectors, all fixed. */
export interface LineOpening {
  /** The lower of the two ceilings. */
  opentop: number;
  /** The higher of the two floors. */
  openbottom: number;
  /** `opentop - openbottom`: how tall a thing can fit through. Zero or less is shut (a closed door). */
  openrange: number;
  /** The lower of the two floors: how far you'd drop stepping off the higher one. */
  lowfloor: number;
}

/**
 * The opening through a two-sided line, or null for a one-sided line (it has
 * none). Our `P_LineOpening` (p_maputl.c), which writes the four numbers to
 * globals (`opentop`, `openbottom`, `openrange`, `lowfloor`) and, for a
 * one-sided line, sets only `openrange` to 0 and leaves the rest as they were.
 */
export function lineOpening(line: Pick<Line, 'sidenum' | 'frontsector' | 'backsector'>): LineOpening | null {
  const { frontsector: front, backsector: back } = line;
  if (line.sidenum[1] === -1 || !back) return null;

  const opentop = Math.min(front.ceilingheight, back.ceilingheight);
  const frontHigher = front.floorheight > back.floorheight;
  const openbottom = frontHigher ? front.floorheight : back.floorheight;
  const lowfloor = frontHigher ? back.floorheight : front.floorheight;
  return { opentop, openbottom, openrange: (opentop - openbottom) | 0, lowfloor };
}


/** The parts of the level that say where a thing is. */
type Placing = Pick<Level, 'nodes' | 'subsectors' | 'blockmap' | 'blocklinks'>;

/**
 * The index into `blocklinks` of the block (x, y) is in, or -1 off the grid.
 * Vanilla writes the shift and the range check out in both functions below.
 */
function blockIndex(level: Placing, x: number, y: number): number {
  const { bmapwidth, bmapheight } = level.blockmap;
  const [bx, by] = blockAt(level.blockmap, x, y);
  return bx >= 0 && bx < bmapwidth && by >= 0 && by < bmapheight ? by * bmapwidth + bx : -1;
}

/**
 * Files `thing` under where it now is: sets its subsector, then pushes it
 * onto the front of its sector's thing list (unless MF_NOSECTOR) and of its
 * block's (unless MF_NOBLOCKMAP). Our `P_SetThingPosition` (p_maputl.c).
 *
 * Only the centre counts: a thing straddling two sectors or blocks is
 * listed in one. So the renderer draws a thing only if the BSP walk reaches
 * the sector its centre is in, even when part of it pokes into a room in
 * view; and collision (`checkPosition`) searches every block a box *plus*
 * the biggest thing radius could reach.
 *
 * To move a thing: `unsetThingPosition`, change x and y, `setThingPosition`.
 */
export function setThingPosition(level: Placing, thing: Mobj): void {
  const ss = pointInSubsector(level, thing.x, thing.y);
  thing.subsector = ss;

  if (!(thing.flags & MF_NOSECTOR)) {
    const sec = ss.sector;
    thing.sprev = null;
    thing.snext = sec.thinglist;
    if (sec.thinglist) sec.thinglist.sprev = thing;
    sec.thinglist = thing;
  }

  if (!(thing.flags & MF_NOBLOCKMAP)) {
    const block = blockIndex(level, thing.x, thing.y);
    if (block >= 0) {
      const head = level.blocklinks[block] ?? null;
      thing.bprev = null;
      thing.bnext = head;
      if (head) head.bprev = thing;
      level.blocklinks[block] = thing;
    } else {
      // Off the map's grid: in no block, so nothing will bump into it.
      thing.bnext = thing.bprev = null;
    }
  }
}

/**
 * Takes `thing` out of its sector's and block's lists. Our
 * `P_UnsetThingPosition` (p_maputl.c). Its x and y must still be where
 * `setThingPosition` filed it: that's how the block is found when it's the
 * head of the block's list.
 */
export function unsetThingPosition(level: Placing, thing: Mobj): void {
  if (!(thing.flags & MF_NOSECTOR)) {
    if (thing.snext) thing.snext.sprev = thing.sprev;
    if (thing.sprev) thing.sprev.snext = thing.snext;
    else thing.subsector.sector.thinglist = thing.snext;
  }

  if (!(thing.flags & MF_NOBLOCKMAP)) {
    if (thing.bnext) thing.bnext.bprev = thing.bprev;
    if (thing.bprev) thing.bprev.bnext = thing.bnext;
    else {
      const block = blockIndex(level, thing.x, thing.y);
      if (block >= 0) level.blocklinks[block] = thing.bnext;
    }
  }
}

/** Where a thing is filed: its sector (by index) and block, and how many things are in each list, itself included. */
export interface ThingLinks {
  sector: number;
  sectorThings: number;
  /** Its block's column and row, or null off the grid. */
  block: { bx: number; by: number } | null;
  blockThings: number;
}

/**
 * Where `thing` is filed now, for the shell's debug overlay: what
 * `setThingPosition` last did with it. Not in vanilla.
 */
export function thingLinks(level: Placing & Pick<Level, 'sectors'>, thing: Mobj): ThingLinks {
  const sector = thing.subsector.sector;
  let sectorThings = 0;
  for (let mo = sector.thinglist; mo; mo = mo.snext) sectorThings++;
  const index = blockIndex(level, thing.x, thing.y);
  let blockThings = 0;
  if (index >= 0) for (let mo = level.blocklinks[index] ?? null; mo; mo = mo.bnext) blockThings++;
  const { bmapwidth } = level.blockmap;
  return {
    sector: level.sectors.indexOf(sector),
    sectorThings,
    block: index >= 0 ? { bx: index % bmapwidth, by: Math.trunc(index / bmapwidth) } : null,
    blockThings,
  };
}

/** The parts of the level a move reads and writes: the lines to hit, and the lists to refile the thing in. */
export type Moving = Pick<Level, 'blockmap' | 'blocklinks' | 'lines' | 'nodes' | 'subsectors' | 'validcount' | 'crossSpecialLine' | 'touchSpecialThing'>;

/**
 * The biggest step up a thing can take, and the biggest drop a thing without
 * MF_DROPOFF will hang over: 24 map units. (Vanilla writes `24*FRACUNIT` in
 * each place; there's no named constant.)
 */
export const MAXSTEP = 24 * FRACUNIT;

/**
 * What a clear position check found: the heights a thing standing there is
 * boxed in by, all fixed. Vanilla's `tmfloorz`, `tmceilingz`, `tmdropoffz`
 * globals. `tryMove` uses them for steps, low ceilings and ledges.
 */
export interface PositionCheck {
  /** The highest floor under the box: the sector's, raised by any two-sided line it straddles. */
  floorz: number;
  /** The lowest ceiling over the box. */
  ceilingz: number;
  /** The lowest floor under the box: how far its lowest corner would hang over a drop. */
  dropoffz: number;
  /**
   * The lines with a special that the box straddles, in the order found
   * (vanilla's `spechit`): `tryMove` checks which of them the move crossed.
   *
   * VANILLA QUIRK: vanilla's array has 8 slots (MAXSPECIALCROSS) and no
   * bounds check. A box touching more special lines writes past it into the
   * globals next door (the "spechit overflow"), which a few demos depend
   * on. Ours just grows.
   */
  spechit: Line[];
  /**
   * The two-sided line whose opening last lowered `ceilingz` (vanilla's
   * `ceilingline`), or null. A missile blocked under a sky asks it whether
   * to vanish (the sky hack, `xyMovement`).
   */
  ceilingline: Line | null;
}

/** What a position check reads: the lines and the things filed in the blocks. */
export type Checking = Pick<Level, 'blockmap' | 'blocklinks' | 'lines' | 'nodes' | 'subsectors' | 'validcount' | 'touchSpecialThing'>;

/**
 * Could `thing` stand at (x, y)? Null if a thing or a line blocks it,
 * otherwise the floor and ceiling it would have there. Our
 * `P_CheckPosition` (p_map.c): first the things near the spot
 * (`checkThing`), then the lines (`checkLineAgainstBox`).
 *
 * The box covers at most 2×2 blocks for a player (32 units wide, blocks 128),
 * and every line listed in them is tested once, thanks to `validcount`.
 */
export function checkPosition(level: Checking, thing: Mobj, x: number, y: number): PositionCheck | null {
  const [ok, found] = checkPositionHeights(level, thing, x, y);
  return ok ? found : null;
}

/**
 * `checkPosition`'s work: whether the box fits, and the heights found
 * either way. When something blocks, the heights are what the check had
 * narrowed them to by then, as vanilla leaves them in its `tm*` globals:
 * `thingHeightClip` reads them even when the thing is stuck.
 */
function checkPositionHeights(level: Checking, thing: Mobj, x: number, y: number): [ok: boolean, found: PositionCheck] {
  const { radius } = thing;
  const tmbbox: BBox = [(y + radius) | 0, (y - radius) | 0, (x - radius) | 0, (x + radius) | 0];

  // Start from the sector under the centre; lines the box straddles can only narrow it.
  const { sector } = pointInSubsector(level, x, y);
  const found: PositionCheck = {
    floorz: sector.floorheight,
    ceilingz: sector.ceilingheight,
    dropoffz: sector.floorheight,
    spechit: [],
    ceilingline: null,
  };

  level.validcount++;

  // Check things first. A thing is filed in the block under its centre
  // only, but its box can reach up to MAXRADIUS into the next block: widen
  // the search by that much, or a big thing just over a block edge is missed.
  const { bmaporgx, bmaporgy } = level.blockmap;
  let xl = ((tmbbox[BOXLEFT] - bmaporgx - MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  let xh = ((tmbbox[BOXRIGHT] - bmaporgx + MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  let yl = ((tmbbox[BOXBOTTOM] - bmaporgy - MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  let yh = ((tmbbox[BOXTOP] - bmaporgy + MAXRADIUS) | 0) >> MAPBLOCKSHIFT;

  const checkOne = (other: Mobj): boolean => checkThing(level, thing, x, y, other);
  for (let bx = xl; bx <= xh; bx++) {
    for (let by = yl; by <= yh; by++) {
      if (!blockThingsIterator(level, bx, by, checkOne)) return [false, found];
    }
  }

  // Check lines: they're listed in every block they pass through, so no widening.
  xl = ((tmbbox[BOXLEFT] - bmaporgx) | 0) >> MAPBLOCKSHIFT;
  xh = ((tmbbox[BOXRIGHT] - bmaporgx) | 0) >> MAPBLOCKSHIFT;
  yl = ((tmbbox[BOXBOTTOM] - bmaporgy) | 0) >> MAPBLOCKSHIFT;
  yh = ((tmbbox[BOXTOP] - bmaporgy) | 0) >> MAPBLOCKSHIFT;

  const checkLine = (line: Line): boolean => checkLineAgainstBox(line, thing, tmbbox, found);
  for (let bx = xl; bx <= xh; bx++) {
    for (let by = yl; by <= yh; by++) {
      if (!blockLinesIterator(level, bx, by, checkLine)) return [false, found];
    }
  }
  return [true, found];
}

/**
 * Another thing near where `thing` wants to stand at (x, y): false if it's
 * in the way, true if not. Our `PIT_CheckThing` (p_map.c), for things that
 * walk.
 *
 * Only solid, special or shootable things matter. Two boxes collide when the
 * centres are less than the two radii (`blockdist`) apart on both axes;
 * touching edges don't count. Heights don't come into it at all: to each
 * other, things are infinitely tall posts, so a player can't step over a
 * barrel or walk under a hanging lamp.
 *
 * A special (an item) is touched, if the mover picks things up
 * (`MF_PICKUP`: the player), by the level's `touchSpecialThing`, which may
 * take it out of the world; it blocks only if it's solid as well. The
 * touch happens during the check, so it counts even if the move then fails
 * on a step or a low ceiling: bumping an item is enough.
 *
 * A missile (`MF_MISSILE`) is blocked by, and so explodes on, any solid or
 * shootable thing whose height it overlaps (`missileHits`), hurting the
 * shootable ones.
 *
 * A charging lost soul (`MF_SKULLFLY`) slams into anything it touches
 * (`skullSlams`). VANILLA QUIRK: even an item or a hanging lamp stops it.
 */
function checkThing(level: Pick<Level, 'touchSpecialThing'>, thing: Mobj, x: number, y: number, other: Mobj): boolean {
  if (!(other.flags & (MF_SOLID | MF_SPECIAL | MF_SHOOTABLE))) return true;

  const blockdist = (other.radius + thing.radius) | 0;
  if (Math.abs(other.x - x) >= blockdist || Math.abs(other.y - y) >= blockdist) {
    return true; // didn't hit it
  }

  // Don't clip against self.
  if (other === thing) return true;

  // Check for skulls slamming into things.
  if (thing.flags & MF_SKULLFLY) return skullSlams(thing, other);

  // Missiles can hit other things.
  if (thing.flags & MF_MISSILE) return missileHits(thing, other);

  // Check for special pickup.
  if (other.flags & MF_SPECIAL) {
    const solid = other.flags & MF_SOLID;
    // Can remove the thing.
    if (thing.flags & MF_PICKUP) level.touchSpecialThing?.(other, thing);
    return !solid;
  }

  return !(other.flags & MF_SOLID);
}

/**
 * A charging lost soul hits `other`: `(P_Random % 8 + 1) × damage` (3) to it,
 * and the charge is over: no momentum, back to its idle state, whose `A_Look`
 * runs at once. Always false: it's stopped. The `MF_SKULLFLY` block of
 * `PIT_CheckThing` (p_map.c).
 */
function skullSlams(skull: Mobj, other: Mobj): boolean {
  const damage = ((skull.world.rng.pRandom() % 8) + 1) * skull.info.damage;
  damageMobj(skull.world, other, damage, skull, skull);
  skull.flags &= ~MF_SKULLFLY;
  skull.momx = skull.momy = skull.momz = 0;
  setMobjState(skull, skull.info.spawnstate);
  return false; // stop moving
}

/** Hell knights and barons of hell: different types, but one species to their missiles. */
const MT_KNIGHT = mobjType('MT_KNIGHT');
const MT_BRUISER = mobjType('MT_BRUISER');

/**
 * `missile`'s box overlaps `other` (solid, special or shootable) on the
 * map: does it carry on (true) or is it stopped (false)? The `MF_MISSILE`
 * block of `PIT_CheckThing` (p_map.c), in order:
 *
 * - over the top of `other`, or under its feet: carry on;
 * - `other` is the shooter (`target`): carry on, or a rocket would burst
 *   on the launcher's own body;
 * - `other` is the shooter's own kind (a hell knight and a baron count as
 *   one): stopped, but no harm done, so imps don't kill each other with
 *   stray fireballs. Players are the exception: their rockets hurt each
 *   other;
 * - `other` can't be hurt: stopped by solid scenery, through anything else;
 * - otherwise: `(P_Random % 8 + 1) × damage` of the missile's type to
 *   `other`, from the missile, blamed on its shooter; stopped.
 *
 * Damage happens during the check, so any move that touches a monster
 * hurts it, even the half step out of the barrel (`checkMissileSpawn`).
 */
function missileHits(missile: Mobj, other: Mobj): boolean {
  // See if it went over / under.
  if (missile.z > other.z + other.height) return true; // overhead
  if (missile.z + missile.height < other.z) return true; // underneath

  const { target } = missile;
  if (
    target &&
    (target.type === other.type ||
      (target.type === MT_KNIGHT && other.type === MT_BRUISER) ||
      (target.type === MT_BRUISER && other.type === MT_KNIGHT))
  ) {
    // Don't hit same species as originator.
    if (other === target) return true;
    // Explode, but do no damage. Let players missile other players.
    if (other.type !== MT_PLAYER) return false;
  }

  if (!(other.flags & MF_SHOOTABLE)) return !(other.flags & MF_SOLID); // didn't do any damage

  // Damage / explode.
  const damage = ((missile.world.rng.pRandom() % 8) + 1) * missile.info.damage;
  damageMobj(missile.world, other, damage, missile, target);
  return false; // don't traverse any more
}

/**
 * One line against `thing`'s box: false if it blocks, true if it doesn't
 * (after narrowing `found` to the line's opening if the box straddles
 * it). Our `PIT_CheckLine` (p_map.c). An `ML_BLOCKING` line (a railing, a
 * window) stops walkers but not missiles: you can shoot through what you
 * can't climb through. An `ML_BLOCKMONSTERS` line stops monsters only.
 */
function checkLineAgainstBox(line: Line, thing: Mobj, tmbbox: BBox, found: PositionCheck): boolean {
  // Cheap reject first: the boxes don't overlap. Touching edges don't count.
  if (
    tmbbox[BOXRIGHT] <= line.bbox[BOXLEFT] ||
    tmbbox[BOXLEFT] >= line.bbox[BOXRIGHT] ||
    tmbbox[BOXTOP] <= line.bbox[BOXBOTTOM] ||
    tmbbox[BOXBOTTOM] >= line.bbox[BOXTOP]
  ) {
    return true;
  }
  // The boxes overlap, but the line may still miss the thing's box (think of a diagonal).
  if (boxOnLineSide(tmbbox, line) !== -1) return true;

  // The line crosses the box. A one-sided line is a solid wall.
  const opening = lineOpening(line);
  if (!opening) return false;
  // A two-sided line can still be marked impassable (railings, windows), to all
  // but missiles; or to monsters only (a ledge they mustn't walk off).
  if (!(thing.flags & MF_MISSILE)) {
    if (line.flags & ML_BLOCKING) return false; // explicitly blocking everything
    if (!thing.player && line.flags & ML_BLOCKMONSTERS) return false; // block monsters only
  }

  // Open: the thing straddles it, so it's boxed in by both sides' heights.
  if (opening.opentop < found.ceilingz) {
    found.ceilingz = opening.opentop;
    found.ceilingline = line;
  }
  if (opening.openbottom > found.floorz) found.floorz = opening.openbottom;
  if (opening.lowfloor < found.dropoffz) found.dropoffz = opening.lowfloor;

  // If it touched a special line, note it: `tryMove` checks if it was crossed.
  if (line.special) found.spechit.push(line);
  return true;
}

/**
 * Moves `thing` to (x, y) if it fits there; returns whether it moved. Our
 * `P_TryMove` (p_map.c). First the things and lines must let the box
 * through (`checkPosition`), then the heights there must suit it:
 *
 * - the gap between floor and ceiling is at least the thing's height;
 * - the ceiling is above its head as it stands now (it can't walk in under
 *   a ceiling lower than its head: it must drop first);
 * - the floor is at most 24 units above its feet (a step, not a wall);
 * - unless it has MF_DROPOFF or flies (MF_FLOAT), its box doesn't hang over a drop of more
 *   than 24 units.
 *
 * Then it moves, taking the new spot's floor and ceiling, and is refiled
 * in the sector and block lists under its new centre (unset, move, set), so
 * the renderer and collision find it where it now is. Its `z` isn't
 * touched: stepping up or falling is `zMovement`'s job, later in the tic.
 *
 * Last, the walk-over lines: of the special lines the new box touches
 * (`spechit`), any whose side the thing's centre changed was crossed, and
 * the level's `crossSpecialLine` decides what that does. Touching a line
 * isn't crossing it, and only where the box ends up is looked at, not the
 * path there (moves are short enough for that: see `xyMovement`).
 *
 * Not built yet: MF_NOCLIP and MF_TELEPORT.
 */
export function tryMove(level: Moving, thing: Mobj, x: number, y: number): boolean {
  return attemptMove(level, thing, x, y).moved;
}

/**
 * What `attemptMove` found, moved or not: what vanilla leaves in its
 * globals for the caller (`P_XYMovement`, `P_Move`) to read.
 */
export interface MoveAttempt {
  moved: boolean;
  /** `PositionCheck.ceilingline`: the line that last lowered the ceiling (vanilla's `ceilingline`). */
  ceilingline: Line | null;
  /**
   * The box fits between the floor and ceiling there, whatever else stopped
   * it (vanilla's `floatok`): a floating monster can rise or sink to get in.
   */
  floatok: boolean;
  /** The floor found there (`tmfloorz`): which way a floater should go. */
  floorz: number;
  /** The special lines the box touched there (`spechit`): a blocked monster tries to open them. */
  spechit: Line[];
}

/** `tryMove`, also handing back the `ceilingline` the check found, which a blocked missile needs. */
export function attemptMove(level: Moving, thing: Mobj, x: number, y: number): MoveAttempt {
  const [ok, tm] = checkPositionHeights(level, thing, x, y);
  const found = { ceilingline: tm.ceilingline, floorz: tm.floorz, spechit: tm.spechit };
  if (!ok) return { moved: false, floatok: false, ...found };

  if (tm.ceilingz - tm.floorz < thing.height) return { moved: false, floatok: false, ...found }; // doesn't fit
  const blocked = { moved: false, floatok: true, ...found };
  if (tm.ceilingz - thing.z < thing.height) return blocked; // must lower itself to fit
  if (tm.floorz - thing.z > MAXSTEP) return blocked; // too big a step up
  if (!(thing.flags & (MF_DROPOFF | MF_FLOAT)) && tm.floorz - tm.dropoffz > MAXSTEP) return blocked; // don't stand over a dropoff

  // The move is OK: refile the thing under its new spot.
  unsetThingPosition(level, thing);
  const oldx = thing.x;
  const oldy = thing.y;
  thing.floorz = tm.floorz;
  thing.ceilingz = tm.ceilingz;
  thing.x = x;
  thing.y = y;
  setThingPosition(level, thing);

  // If any special lines were hit, do the effect. Last found first, as
  // vanilla counts `numspechit` down. (Vanilla skips this for MF_TELEPORT
  // and MF_NOCLIP things, which nothing moves this way yet.)
  for (let i = tm.spechit.length - 1; i >= 0; i--) {
    const ld = tm.spechit[i]!;
    const side = pointOnLineSide(thing.x, thing.y, ld);
    const oldside = pointOnLineSide(oldx, oldy, ld);
    // `ld.special` again, as vanilla does: it may have changed since it was listed.
    if (side !== oldside && ld.special) level.crossSpecialLine?.(ld, oldside, thing);
  }
  return { moved: true, floatok: true, ...found };
}

/** What a teleport's landing needs: somewhere to stomp, dice for the damage, and the map number (monsters stomp only on MAP30). */
export type TeleportWorld = MobjWorld & Pick<World, 'gamemap'>;

/** A telefrag's damage (`PIT_StompThing`): enough to kill anything. */
export const TELEFRAG_DAMAGE = 10000;

/**
 * Puts `thing` at (x, y), killing whatever stands there; returns false if
 * it couldn't go (then nothing moved). Our `P_TeleportMove` with
 * `PIT_StompThing` (p_map.c), what a teleport does instead of `tryMove`.
 *
 * Walls aren't checked at all: the floor and ceiling are just those of the
 * sector under the point (the mapper promises the spot is open). What is
 * checked is bodies: every shootable thing whose box overlaps the thing's
 * at the new spot, filed in a block the box could reach (widened by
 * MAXRADIUS, as things are filed by their centre), is stomped for 10000
 * damage. A thing that isn't a player stomps nobody, and is refused
 * instead, except on MAP30, where the boss's cubes spawn monsters by
 * teleporting them in on top of whatever is there.
 *
 * VANILLA QUIRK: only x and y are compared, not height: a cacodemon floating
 * high above the destination is telefragged all the same.
 *
 * Not built yet: the damage has no inflictor or source, so the stomped
 * thing isn't pushed away and nobody is blamed (Lessons 46–47).
 */
export function teleportMove(world: TeleportWorld, thing: Mobj, x: number, y: number): boolean {
  const { level } = world;
  const tmbbox: BBox = [(y + thing.radius) | 0, (y - thing.radius) | 0, (x - thing.radius) | 0, (x + thing.radius) | 0];

  // The base floor and ceiling are from the subsector that contains the point.
  const { sector } = pointInSubsector(level, x, y);

  // Stomp on any things contacted.
  const stomp = (other: Mobj): boolean => {
    if (!(other.flags & MF_SHOOTABLE)) return true;
    const blockdist = (other.radius + thing.radius) | 0;
    if (Math.abs(other.x - x) >= blockdist || Math.abs(other.y - y) >= blockdist) return true; // didn't hit it
    if (other === thing) return true; // don't clip against self
    // Monsters don't stomp things except on the boss level.
    if (!thing.player && world.gamemap !== 30) return false;
    damageMobj(world, other, TELEFRAG_DAMAGE);
    return true;
  };
  const { bmaporgx, bmaporgy } = level.blockmap;
  const xl = ((tmbbox[BOXLEFT] - bmaporgx - MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  const xh = ((tmbbox[BOXRIGHT] - bmaporgx + MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  const yl = ((tmbbox[BOXBOTTOM] - bmaporgy - MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  const yh = ((tmbbox[BOXTOP] - bmaporgy + MAXRADIUS) | 0) >> MAPBLOCKSHIFT;
  for (let bx = xl; bx <= xh; bx++) {
    for (let by = yl; by <= yh; by++) {
      if (!blockThingsIterator(level, bx, by, stomp)) return false;
    }
  }

  // The move is OK, so link the thing into its new position.
  unsetThingPosition(level, thing);
  thing.floorz = sector.floorheight;
  thing.ceilingz = sector.ceilingheight;
  thing.x = x;
  thing.y = y;
  setThingPosition(level, thing);
  return true;
}

/**
 * Re-fits `thing` between the floor and ceiling where it stands, after a
 * floor or ceiling near it has moved; returns whether it still fits. Our
 * `P_ThingHeightClip` (p_map.c).
 *
 * A thing standing on its floor moves with it (a lift carries you). One in
 * the air is left where it is unless the ceiling now cuts into it; then
 * it's pushed down under it.
 */
export function thingHeightClip(thing: Mobj): boolean {
  const onfloor = thing.z === thing.floorz;
  // VANILLA QUIRK: the result of P_CheckPosition is ignored: a thing stuck
  // in a wall still takes whatever heights the check had found when it stopped.
  const [, tm] = checkPositionHeights(thing.level, thing, thing.x, thing.y);
  thing.floorz = tm.floorz;
  thing.ceilingz = tm.ceilingz;

  if (onfloor) {
    // Walking monsters rise and fall with the floor.
    thing.z = thing.floorz;
  } else if (thing.z + thing.height > thing.ceilingz) {
    // Don't adjust a floating thing unless forced to.
    thing.z = (thing.ceilingz - thing.height) | 0;
  }
  return thing.ceilingz - thing.floorz >= thing.height;
}

/** What re-fitting things under a moving plane needs: the level, and for crushing, the clock, dice and somewhere to spawn blood. */
export type CrushWorld = MobjWorld & Pick<World, 'leveltime'>;

/** How much a crusher hurts each time it bites (`PIT_ChangeSector`): 10, on every 4th tic. */
export const CRUSH_DAMAGE = 10;

const S_GIBS = stateNum('S_GIBS');
const MT_BLOOD = mobjType('MT_BLOOD');

/**
 * Re-fits every thing that might be touching `sector` after its floor or
 * ceiling moved; returns true if a shootable thing no longer fits (the
 * mover then backs off or, if it crushes, keeps going). Our
 * `P_ChangeSector` with `PIT_ChangeSector` (p_map.c).
 *
 * It visits the things filed in the sector's `blockbox`, which is its box
 * widened by MAXRADIUS: every thing whose box could poke into the sector,
 * and some that are nowhere near.
 *
 * A thing that no longer fits:
 * - dead: crunched to gibs (S_GIBS), with no size, so it fits anywhere;
 * - an item a monster dropped: deleted;
 * - anything else not shootable (a lamp): left squeezed;
 * - shootable: doesn't fit. If the mover is a crusher (`crunch`), it takes
 *   10 damage on every 4th tic of the level (`leveltime & 3` is 0), and
 *   blood sprays out of it in a random direction.
 *
 * Map things a crusher reaches are never deleted, only gibbed, so a map's
 * items stay put under a crusher (they aren't shootable, so they don't stop it).
 */
export function changeSector(world: CrushWorld, sector: Pick<Sector, 'blockbox'>, crunch: boolean): boolean {
  let nofit = false;
  const changeThing = (thing: Mobj): boolean => {
    if (thingHeightClip(thing)) return true; // fits: keep checking

    // Crunch bodies to giblets.
    if (thing.health <= 0) {
      setMobjState(thing, S_GIBS);
      thing.flags &= ~MF_SOLID;
      thing.height = 0;
      thing.radius = 0;
      return true; // keep checking
    }

    // Crunch dropped items.
    if (thing.flags & MF_DROPPED) {
      removeMobj(thing);
      return true; // keep checking
    }

    if (!(thing.flags & MF_SHOOTABLE)) return true; // assume it is bloody gibs or something

    nofit = true;
    if (crunch && !(world.leveltime & 3)) {
      damageMobj(world, thing, CRUSH_DAMAGE);
      // Spray blood in a random direction.
      const mo = spawnMobj(world, thing.x, thing.y, (thing.z + ((thing.height / 2) | 0)) | 0, mobjinfo[MT_BLOOD]!);
      // C leaves the order of the two calls open; like source ports, we
      // roll the left one first. Either way it's two rolls each.
      mo.momx = (world.rng.pRandom() - world.rng.pRandom()) << 12;
      mo.momy = (world.rng.pRandom() - world.rng.pRandom()) << 12;
    }
    return true; // keep checking (crush other things)
  };
  const box = sector.blockbox;
  for (let x = box[BOXLEFT]; x <= box[BOXRIGHT]; x++) {
    for (let y = box[BOXBOTTOM]; y <= box[BOXTOP]; y++) blockThingsIterator(world.level, x, y, changeThing);
  }
  return nofit;
}

/**
 * Roughly how long the vector (dx, dy) is: the longer side plus half the
 * shorter. Our `P_AproxDistance` (p_maputl.c). No square root, so no FPU
 * needed. Exact along an axis; long by about 6% at 45° and at most about
 * 12% (near 27°, where the shorter side is half the longer).
 */
export function approxDistance(dx: number, dy: number): number {
  dx = Math.abs(dx) | 0;
  dy = Math.abs(dy) | 0;
  return dx < dy ? (dx + dy - (dx >> 1)) | 0 : (dx + dy - (dy >> 1)) | 0;
}

/**
 * Turns the leftover move (xmove, ymove) to run along `line`, for a thing
 * centred at (x, y): returns the new [xmove, ymove], fixed. Our
 * `P_HitSlideLine` (p_map.c), which rewrites the `tmxmove`/`tmymove` globals.
 *
 * Axis-aligned walls just lose the part of the move across them. A sloped
 * wall keeps `length · cos(angle between move and wall)` along the wall's
 * direction, turned round if the thing is behind it.
 */
export function hitSlideLine(
  line: Pick<Line, 'v1' | 'dx' | 'dy' | 'slopetype'>,
  thing: { x: number; y: number },
  xmove: number,
  ymove: number,
): [xmove: number, ymove: number] {
  if (line.slopetype === SlopeType.HORIZONTAL) return [xmove, 0];
  if (line.slopetype === SlopeType.VERTICAL) return [0, ymove];

  let lineangle = pointToAngle2(0, 0, line.dx, line.dy);
  if (pointOnLineSide(thing.x, thing.y, line) === 1) lineangle = (lineangle + ANG180) >>> 0;

  const moveangle = pointToAngle2(0, 0, xmove, ymove);
  let deltaangle = (moveangle - lineangle) >>> 0;
  // VANILLA QUIRK: meant to keep the angle at most 180° (a commented-out
  // I_Error says "SlideLine: ang>ANG180"), but adding 180° turns a move away
  // from the wall into one the wrong way along it. Moves into a wall are
  // always under 180°, so a real slide never sees it.
  if (deltaangle > ANG180) deltaangle = (deltaangle + ANG180) >>> 0;

  const movelen = approxDistance(xmove, ymove);
  const newlen = FixedMul(movelen, finecosine[deltaangle >>> ANGLETOFINESHIFT]!);
  const fine = lineangle >>> ANGLETOFINESHIFT;
  return [FixedMul(newlen, finecosine[fine]!), FixedMul(newlen, finesine[fine]!)];
}


/**
 * Called when a step is blocked: moves `thing` as far as it can along its
 * momentum and then along the wall it hit, changing its momentum to run
 * along the wall. Our `P_SlideMove` (p_map.c). In vanilla only players
 * slide; a blocked monster just stops.
 *
 * Three traces from the box's leading corners find the nearest wall and how
 * far along the move it is. The thing moves just short of it, then the rest
 * of the move is turned along the wall (`hitSlideLine`) and tried. If that's
 * blocked too, it starts again from the new spot; on the third go, or if the
 * traces found no wall at all, it "stairsteps": tries the move's y part
 * alone, then its x part alone.
 */
export function slideMove(level: Moving, thing: Mobj): void {
  const stairstep = (): void => {
    if (!tryMove(level, thing, thing.x, (thing.y + thing.momy) | 0)) {
      tryMove(level, thing, (thing.x + thing.momx) | 0, thing.y);
    }
  };

  // Which lines a trace may slide along. Our `PTR_SlideTraverse`: called
  // nearest first, it stops its trace at the first line that blocks, and
  // keeps that line if it's nearer than what the other traces found.
  let bestslidefrac = 0;
  let bestslideline: Line | null = null;
  const slideTraverse = (ic: Intercept): boolean => {
    if (!('line' in ic)) return true; // lines only were asked for
    const { line, frac } = ic;
    if (line.flags & ML_TWOSIDED) {
      // A two-sided line blocks the slide only if the thing can't get
      // through its opening. (VANILLA QUIRK: ML_BLOCKING isn't checked.)
      // (A two-sided flag with no back side has no opening: vanilla's
      // openrange is 0 then, so it blocks.)
      const opening = lineOpening(line);
      const blocks =
        !opening ||
        opening.openrange < thing.height || // doesn't fit
        opening.opentop - thing.z < thing.height || // too high for its head
        opening.openbottom - thing.z > MAXSTEP; // too big a step up
      if (!blocks) return true;
    } else if (pointOnLineSide(thing.x, thing.y, line)) {
      // A one-sided wall. Don't hit the back side.
      return true;
    }
    if (frac < bestslidefrac) {
      bestslidefrac = frac;
      bestslideline = line;
    }
    return false;
  };

  for (let hitcount = 1; hitcount < 3; hitcount++) {
    // The leading corner and its two neighbours, on the sides the thing is moving to.
    const { x, y, radius, momx, momy } = thing;
    const leadx = momx > 0 ? (x + radius) | 0 : (x - radius) | 0;
    const trailx = momx > 0 ? (x - radius) | 0 : (x + radius) | 0;
    const leady = momy > 0 ? (y + radius) | 0 : (y - radius) | 0;
    const traily = momy > 0 ? (y - radius) | 0 : (y + radius) | 0;

    bestslidefrac = FRACUNIT + 1;
    bestslideline = null;
    pathTraverse(level, leadx, leady, (leadx + momx) | 0, (leady + momy) | 0, PT_ADDLINES, slideTraverse);
    pathTraverse(level, trailx, leady, (trailx + momx) | 0, (leady + momy) | 0, PT_ADDLINES, slideTraverse);
    pathTraverse(level, leadx, traily, (leadx + momx) | 0, (traily + momy) | 0, PT_ADDLINES, slideTraverse);

    // No trace hit anything: the box must have hit the wall with its middle
    // (a corner poking into its side), so stairstep.
    if (bestslideline === null) return stairstep();

    // Move up to the wall, less a fudge (1/32 of the move) so as not to touch it.
    bestslidefrac -= 0x800;
    if (bestslidefrac > 0) {
      const newx = FixedMul(momx, bestslidefrac);
      const newy = FixedMul(momy, bestslidefrac);
      if (!tryMove(level, thing, (x + newx) | 0, (y + newy) | 0)) return stairstep();
    }

    // Then whatever's left of the move, turned along the wall.
    let remaining = (FRACUNIT - (bestslidefrac + 0x800)) | 0;
    if (remaining > FRACUNIT) remaining = FRACUNIT;
    if (remaining <= 0) return;

    const [tmxmove, tmymove] = hitSlideLine(
      bestslideline,
      thing,
      FixedMul(momx, remaining),
      FixedMul(momy, remaining),
    );
    thing.momx = tmxmove;
    thing.momy = tmymove;
    if (tryMove(level, thing, (thing.x + tmxmove) | 0, (thing.y + tmymove) | 0)) return;
    // Blocked again (into another wall, say in a corner): retry from here.
  }
  // VANILLA QUIRK: "don't loop forever": the third go stairsteps instead.
  stairstep();
}

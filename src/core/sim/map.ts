// Moving things around the map without walking through walls. Our slice of
// p_map.c (P_CheckPosition, PIT_CheckLine, P_TryMove) and of p_maputl.c
// (P_PointOnLineSide, P_BoxOnLineSide, P_LineOpening).
import type { Level } from '../map/Level';
import { MAPBLOCKSHIFT } from '../map/loadBlockmap';
import type { Line } from '../map/types';
import { ML_BLOCKING, SlopeType } from '../map/types';
import { BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP, type BBox } from '../math/bbox';
import { FixedMul, FRACBITS } from '../math/fixed';
import { pointInSubsector } from '../render/bsp';
import { blockLinesIterator } from './blockIter';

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

/** Something that moves and collides: a square `radius` out from (x, y) on each side, all fixed. */
export interface Mover {
  x: number;
  y: number;
  radius: number;
}

/**
 * What a clear position check found: the heights a thing standing there is
 * boxed in by, all fixed. Vanilla's `tmfloorz`, `tmceilingz`, `tmdropoffz`
 * globals. Lesson 34 uses them for steps, low ceilings and ledges.
 */
export interface PositionCheck {
  /** The highest floor under the box: the sector's, raised by any two-sided line it straddles. */
  floorz: number;
  /** The lowest ceiling over the box. */
  ceilingz: number;
  /** The lowest floor under the box: how far its lowest corner would hang over a drop. */
  dropoffz: number;
}

/**
 * Could a thing of this `radius` stand at (x, y)? Null if a line blocks it,
 * otherwise the floor and ceiling it would have. Our `P_CheckPosition`
 * (p_map.c), lines only: vanilla first tests the thing against other things
 * (`PIT_CheckThing`), which needs map objects (Lesson 35 on). The
 * walk-over-line list (`spechit`) comes with triggers in Lesson 38.
 *
 * The box covers at most 2×2 blocks for a player (32 units wide, blocks 128),
 * and every line listed in them is tested once, thanks to `validcount`.
 */
export function checkPosition(
  level: Pick<Level, 'blockmap' | 'lines' | 'nodes' | 'subsectors' | 'validcount'>,
  radius: number,
  x: number,
  y: number,
): PositionCheck | null {
  const tmbbox: BBox = [(y + radius) | 0, (y - radius) | 0, (x - radius) | 0, (x + radius) | 0];

  // Start from the sector under the centre; lines the box straddles can only narrow it.
  const { sector } = pointInSubsector(level, x, y);
  const found: PositionCheck = {
    floorz: sector.floorheight,
    ceilingz: sector.ceilingheight,
    dropoffz: sector.floorheight,
  };

  level.validcount++;

  const { bmaporgx, bmaporgy } = level.blockmap;
  const xl = ((tmbbox[BOXLEFT] - bmaporgx) | 0) >> MAPBLOCKSHIFT;
  const xh = ((tmbbox[BOXRIGHT] - bmaporgx) | 0) >> MAPBLOCKSHIFT;
  const yl = ((tmbbox[BOXBOTTOM] - bmaporgy) | 0) >> MAPBLOCKSHIFT;
  const yh = ((tmbbox[BOXTOP] - bmaporgy) | 0) >> MAPBLOCKSHIFT;

  const checkLine = (line: Line): boolean => checkLineAgainstBox(line, tmbbox, found);
  for (let bx = xl; bx <= xh; bx++) {
    for (let by = yl; by <= yh; by++) {
      if (!blockLinesIterator(level, bx, by, checkLine)) return null;
    }
  }
  return found;
}

/**
 * One line against the box: false if it blocks, true if it doesn't (after
 * narrowing `found` to the line's opening if the box straddles it). Our
 * `PIT_CheckLine` (p_map.c), for a player: vanilla also lets missiles
 * through `ML_BLOCKING` lines and stops monsters at `ML_BLOCKMONSTERS`.
 */
function checkLineAgainstBox(line: Line, tmbbox: BBox, found: PositionCheck): boolean {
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
  // A two-sided line can still be marked impassable (railings, windows).
  if (line.flags & ML_BLOCKING) return false;

  // Open: the thing straddles it, so it's boxed in by both sides' heights.
  if (opening.opentop < found.ceilingz) found.ceilingz = opening.opentop;
  if (opening.openbottom > found.floorz) found.floorz = opening.openbottom;
  if (opening.lowfloor < found.dropoffz) found.dropoffz = opening.lowfloor;
  return true;
}

/**
 * Moves `thing` to (x, y) if it fits there; returns whether it moved. Our
 * `P_TryMove` (p_map.c), the line part: vanilla then rejects openings that
 * are too low or steps that are too high (Lesson 34), stores the new
 * floor and ceiling on the thing, relinks it into the blockmap's thing lists
 * (Lesson 35) and fires walk-over lines it crossed (Lesson 38).
 */
export function tryMove(
  level: Pick<Level, 'blockmap' | 'lines' | 'nodes' | 'subsectors' | 'validcount'>,
  thing: Mover,
  x: number,
  y: number,
): boolean {
  if (!checkPosition(level, thing.radius, x, y)) return false;
  thing.x = x;
  thing.y = y;
  return true;
}

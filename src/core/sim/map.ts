// Moving things around the map without walking through walls. Our slice of
// p_map.c (P_CheckPosition, PIT_CheckLine, P_TryMove, P_SlideMove) and of
// p_maputl.c (P_PointOnLineSide, P_BoxOnLineSide, P_LineOpening,
// P_AproxDistance).
import type { Level } from '../map/Level';
import { MAPBLOCKSHIFT } from '../map/loadBlockmap';
import type { Line } from '../map/types';
import { ML_BLOCKING, ML_TWOSIDED, SlopeType } from '../map/types';
import { ANG180, ANGLETOFINESHIFT } from '../math/angle';
import { BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP, type BBox } from '../math/bbox';
import { FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { finecosine, finesine } from '../math/tables';
import { pointInSubsector } from '../render/bsp';
import { blockLinesIterator } from './blockIter';
import { traceLines } from './lineTrace';
import { MF_DROPOFF } from './mobjFlags';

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

/**
 * Something that moves and collides: a square `radius` out from (x, y) on
 * each side, from its feet at `z` up `height`, all fixed. The slice of
 * vanilla's `mobj_t` moving needs.
 */
export interface Mover {
  x: number;
  y: number;
  /** Height of its feet above (or below) height 0. */
  z: number;
  radius: number;
  height: number;
  /** The highest floor and lowest ceiling under its box where it stands: what `checkPosition` found there. */
  floorz: number;
  ceilingz: number;
  /** `MF_*` bits (mobjFlags.ts). */
  flags: number;
}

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
 * `P_TryMove` (p_map.c). First the lines must let the box through
 * (`checkPosition`), then the heights there must suit it:
 *
 * - the gap between floor and ceiling is at least the thing's height;
 * - the ceiling is above its head as it stands now (it can't walk in under
 *   a ceiling lower than its head: it must drop first);
 * - the floor is at most 24 units above its feet (a step, not a wall);
 * - unless it has MF_DROPOFF, its box doesn't hang over a drop of more
 *   than 24 units.
 *
 * Then it moves, taking the new spot's floor and ceiling. Its `z` isn't
 * touched: stepping up or falling is `zMovement`'s job, later in the tic.
 * Not built yet: MF_NOCLIP, MF_TELEPORT and MF_FLOAT (Lessons 36 on),
 * relinking the thing into the blockmap's thing lists (Lesson 35) and
 * walk-over lines it crossed (Lesson 38).
 */
export function tryMove(
  level: Pick<Level, 'blockmap' | 'lines' | 'nodes' | 'subsectors' | 'validcount'>,
  thing: Mover,
  x: number,
  y: number,
): boolean {
  const tm = checkPosition(level, thing.radius, x, y);
  if (!tm) return false;

  if (tm.ceilingz - tm.floorz < thing.height) return false; // doesn't fit
  if (tm.ceilingz - thing.z < thing.height) return false; // must lower itself to fit
  if (tm.floorz - thing.z > MAXSTEP) return false; // too big a step up
  if (!(thing.flags & MF_DROPOFF) && tm.floorz - tm.dropoffz > MAXSTEP) return false; // don't stand over a dropoff

  thing.floorz = tm.floorz;
  thing.ceilingz = tm.ceilingz;
  thing.x = x;
  thing.y = y;
  return true;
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

/** A `Mover` with momentum, fixed map units per tic: what sliding needs (vanilla's `mobj_t` momx, momy). */
export interface SlideMover extends Mover {
  momx: number;
  momy: number;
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
export function slideMove(
  level: Pick<Level, 'blockmap' | 'lines' | 'nodes' | 'subsectors' | 'validcount'>,
  thing: SlideMover,
): void {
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
  const slideTraverse = (line: Line, frac: number): boolean => {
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
    traceLines(level, leadx, leady, (leadx + momx) | 0, (leady + momy) | 0, slideTraverse);
    traceLines(level, trailx, leady, (trailx + momx) | 0, (leady + momy) | 0, slideTraverse);
    traceLines(level, leadx, traily, (leadx + momx) | 0, (traily + momy) | 0, slideTraverse);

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

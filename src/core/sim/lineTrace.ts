// TEMPORARY (Lesson 41 replaces this with pathTraverse): a trace through the
// blockmap that finds the lines a segment crosses, nearest first. Our
// P_PathTraverse (p_maputl.c) with PT_ADDLINES only: no things, no early
// out. Wall sliding (P_SlideMove) is its first user.
//
// It has to be the real thing, not an approximation: which blocks the walk
// visits decides which lines can be hit (the crossing test below uses
// infinite lines), and Lesson 41's version must reproduce every slide exactly.
import type { Level } from '../map/Level';
import { MAPBLOCKSHIFT, MAPBLOCKSIZE } from '../map/loadBlockmap';
import type { Line } from '../map/types';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { blockLinesIterator } from './blockIter';
import { pointOnLineSide } from './map';

/** Fixed → fraction of a block: shift by 7 less than to a block number (p_local.h). */
const MAPBTOFRAC = MAPBLOCKSHIFT - FRACBITS;

/** A line through (x, y) heading (dx, dy), all fixed: the trace, or a linedef. Our `divline_t`. */
interface Divline {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * Which side of the infinite line `dl` the point (x, y) is on: 0 front
 * (right), 1 back. Our `P_PointOnDivlineSide` (p_maputl.c): like
 * `pointOnLineSide`, but all four numbers lose 8 bits instead of the line's
 * deltas losing 16, so it copes with long lines.
 */
function pointOnDivlineSide(x: number, y: number, dl: Divline): 0 | 1 {
  if (!dl.dx) return x <= dl.x ? (dl.dy > 0 ? 1 : 0) : dl.dy < 0 ? 1 : 0;
  if (!dl.dy) return y <= dl.y ? (dl.dx < 0 ? 1 : 0) : dl.dx > 0 ? 1 : 0;

  const dx = (x - dl.x) | 0;
  const dy = (y - dl.y) | 0;
  // Quick answer from the sign bits: if the two cross products have
  // different signs, there's no need to work them out.
  if ((dl.dy ^ dl.dx ^ dx ^ dy) < 0) return (dl.dy ^ dx) < 0 ? 1 : 0;

  const left = FixedMul(dl.dy >> 8, dx >> 8);
  const right = FixedMul(dy >> 8, dl.dx >> 8);
  return right < left ? 0 : 1;
}

/**
 * How far along `trace` it crosses the infinite line `line`, as a fixed
 * fraction (0 at the trace's start, FRACUNIT at its end). Our
 * `P_InterceptVector` (p_maputl.c). Parallel lines give 0.
 */
function interceptVector(trace: Divline, line: Divline): number {
  const den = (FixedMul(line.dy >> 8, trace.dx) - FixedMul(line.dx >> 8, trace.dy)) | 0;
  if (den === 0) return 0;
  const num = (FixedMul((line.x - trace.x) >> 8, line.dy) + FixedMul((trace.y - line.y) >> 8, line.dx)) | 0;
  return FixedDiv(num, den);
}

/** C's abs() on an int. */
const abs32 = (x: number): number => Math.abs(x) | 0;

/**
 * Calls `func(line, frac)` for each line the segment (x1, y1) → (x2, y2)
 * crosses, nearest first (`frac` is the fixed fraction along the segment),
 * until `func` returns false. Returns false if `func` stopped it, true if it
 * ran out of lines. All coordinates fixed.
 *
 * Two passes, as in vanilla: walk the blocks the segment passes through,
 * collecting crossed lines with their fractions (`PIT_AddLineIntercepts`),
 * then hand them out in order of distance (`P_TraverseIntercepts`).
 */
export function traceLines(
  level: Pick<Level, 'blockmap' | 'lines' | 'validcount'>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  func: (line: Line, frac: number) => boolean,
): boolean {
  const { bmaporgx, bmaporgy } = level.blockmap;
  level.validcount++;

  // VANILLA QUIRK: a start exactly on a block edge is moved 1 unit right or
  // up, so the walk below never has to decide which block it's in. The trace
  // itself starts from the moved point.
  if ((((x1 - bmaporgx) | 0) & (MAPBLOCKSIZE - 1)) === 0) x1 = (x1 + FRACUNIT) | 0;
  if ((((y1 - bmaporgy) | 0) & (MAPBLOCKSIZE - 1)) === 0) y1 = (y1 + FRACUNIT) | 0;
  const trace: Divline = { x: x1, y: y1, dx: (x2 - x1) | 0, dy: (y2 - y1) | 0 };

  const intercepts: { frac: number; line: Line }[] = [];
  const addLineIntercepts = (line: Line): boolean => {
    // Is the line crossed? Vanilla asks this one of two ways: for a long
    // trace, are the line's ends on opposite sides of the trace's (infinite)
    // line; for a short one, are the trace's ends on opposite sides of the
    // line's. Either alone would also accept lines that only cross the
    // other's extension; the fraction (behind the start, past the end) and
    // the blocks walked weed most of those out.
    const long =
      trace.dx > 16 * FRACUNIT || trace.dy > 16 * FRACUNIT || trace.dx < -16 * FRACUNIT || trace.dy < -16 * FRACUNIT;
    const s1 = long ? pointOnDivlineSide(line.v1.x, line.v1.y, trace) : pointOnLineSide(trace.x, trace.y, line);
    const s2 = long
      ? pointOnDivlineSide(line.v2.x, line.v2.y, trace)
      : pointOnLineSide((trace.x + trace.dx) | 0, (trace.y + trace.dy) | 0, line);
    if (s1 === s2) return true; // not crossed

    const frac = interceptVector(trace, { x: line.v1.x, y: line.v1.y, dx: line.dx, dy: line.dy });
    if (frac < 0) return true; // behind the start
    intercepts.push({ frac, line });
    return true;
  };

  // Work in block space from here on: relative to the grid's corner.
  x1 = (x1 - bmaporgx) | 0;
  y1 = (y1 - bmaporgy) | 0;
  x2 = (x2 - bmaporgx) | 0;
  y2 = (y2 - bmaporgy) | 0;
  const xt1 = x1 >> MAPBLOCKSHIFT;
  const yt1 = y1 >> MAPBLOCKSHIFT;
  const xt2 = x2 >> MAPBLOCKSHIFT;
  const yt2 = y2 >> MAPBLOCKSHIFT;

  // A grid walk (a DDA, as in raycasters): `yintercept` is where the
  // segment's y will be, in blocks (16.16), when it next crosses a vertical
  // block edge, and `ystep` how much it changes per block across. Likewise
  // `xintercept` at the next horizontal edge. Lesson 41 covers this in full.
  let mapxstep: number;
  let ystep: number;
  let partial: number;
  if (xt2 > xt1) {
    mapxstep = 1;
    partial = FRACUNIT - ((x1 >> MAPBTOFRAC) & (FRACUNIT - 1));
    ystep = FixedDiv((y2 - y1) | 0, abs32((x2 - x1) | 0));
  } else if (xt2 < xt1) {
    mapxstep = -1;
    partial = (x1 >> MAPBTOFRAC) & (FRACUNIT - 1);
    ystep = FixedDiv((y2 - y1) | 0, abs32((x2 - x1) | 0));
  } else {
    mapxstep = 0;
    partial = FRACUNIT;
    ystep = 256 * FRACUNIT;
  }
  let yintercept = ((y1 >> MAPBTOFRAC) + FixedMul(partial, ystep)) | 0;

  let mapystep: number;
  let xstep: number;
  if (yt2 > yt1) {
    mapystep = 1;
    partial = FRACUNIT - ((y1 >> MAPBTOFRAC) & (FRACUNIT - 1));
    xstep = FixedDiv((x2 - x1) | 0, abs32((y2 - y1) | 0));
  } else if (yt2 < yt1) {
    mapystep = -1;
    partial = (y1 >> MAPBTOFRAC) & (FRACUNIT - 1);
    xstep = FixedDiv((x2 - x1) | 0, abs32((y2 - y1) | 0));
  } else {
    mapystep = 0;
    partial = FRACUNIT;
    xstep = 256 * FRACUNIT;
  }
  let xintercept = ((x1 >> MAPBTOFRAC) + FixedMul(partial, xstep)) | 0;

  let mapx = xt1;
  let mapy = yt1;
  // The count stops a rounding error from walking past the end forever.
  for (let count = 0; count < 64; count++) {
    blockLinesIterator(level, mapx, mapy, addLineIntercepts);
    if (mapx === xt2 && mapy === yt2) break;
    if (yintercept >> FRACBITS === mapy) {
      yintercept = (yintercept + ystep) | 0;
      mapx += mapxstep;
    } else if (xintercept >> FRACBITS === mapx) {
      xintercept = (xintercept + xstep) | 0;
      mapy += mapystep;
    }
  }

  // Nearest first. Vanilla picks the smallest remaining fraction each time,
  // the first one found on a tie: the same order as a stable sort.
  intercepts.sort((a, b) => a.frac - b.frac);
  for (const { frac, line } of intercepts) {
    if (frac > FRACUNIT) return true; // the rest are past the end
    if (!func(line, frac)) return false;
  }
  return true;
}

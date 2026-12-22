// Tracing a line through the blockmap: everything a segment crosses, lines
// and things, nearest first. Our P_PathTraverse and its helpers
// (p_maputl.c). One tool for every "what's in the way?" question: using a
// line, wall sliding, and (Lesson 42) hitscan and autoaim.
import type { Level } from '../map/Level';
import { MAPBLOCKSHIFT, MAPBLOCKSIZE } from '../map/loadBlockmap';
import type { Line } from '../map/types';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { blockLinesIterator, blockThingsIterator } from './blockIter';
import { pointOnLineSide } from './map';
import type { Mobj } from './Mobj';

/** Fixed → fraction of a block: shift by 7 less than to a block number (p_local.h). */
const MAPBTOFRAC = MAPBLOCKSHIFT - FRACBITS;

/** `pathTraverse` flags (p_local.h): collect lines, collect things, give up at a solid wall. */
export const PT_ADDLINES = 1;
export const PT_ADDTHINGS = 2;
export const PT_EARLYOUT = 4;

/** A line through (x, y) heading (dx, dy), all fixed: the trace, or a linedef. Our `divline_t`. */
export interface Divline {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * One thing a trace crosses, and how far along the trace: `frac` is fixed,
 * 0 at the start and FRACUNIT at the end. Our `intercept_t`, with `isaline`
 * as which field is there.
 */
export type Intercept = { frac: number; line: Line } | { frac: number; thing: Mobj };

/**
 * Which side of the infinite line `dl` the point (x, y) is on: 0 front
 * (right), 1 back. Our `P_PointOnDivlineSide` (p_maputl.c): like
 * `pointOnLineSide`, but all four numbers lose 8 bits instead of the line's
 * deltas losing 16, so it copes with long lines.
 */
export function pointOnDivlineSide(x: number, y: number, dl: Divline): 0 | 1 {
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
export function interceptVector(trace: Divline, line: Divline): number {
  const den = (FixedMul(line.dy >> 8, trace.dx) - FixedMul(line.dx >> 8, trace.dy)) | 0;
  if (den === 0) return 0;
  const num = (FixedMul((line.x - trace.x) >> 8, line.dy) + FixedMul((trace.y - line.y) >> 8, line.dx)) | 0;
  return FixedDiv(num, den);
}

/** C's abs() on an int. */
const abs32 = (x: number): number => Math.abs(x) | 0;

/**
 * Calls `func(intercept, trace)` for each line and thing the segment
 * (x1, y1) → (x2, y2) crosses, nearest first, until `func` returns false.
 * `flags` says what to collect (`PT_ADDLINES`, `PT_ADDTHINGS`), and
 * `PT_EARLYOUT` gives up on the whole trace, handing out nothing, as soon as
 * a one-sided line before the end is found. Returns false if `func` stopped it, true
 * if it ran out. All coordinates fixed. Our `P_PathTraverse` (p_maputl.c).
 *
 * `trace` is the segment as a divline, from its (possibly nudged) start:
 * vanilla's `trace` global, which traversers read to work out where a hit is.
 *
 * Two passes, as in vanilla: walk the blocks the segment passes through,
 * collecting crossings with their fractions, then hand them out in order of
 * distance (`P_TraverseIntercepts`).
 */
export function pathTraverse(
  level: Pick<Level, 'blockmap' | 'blocklinks' | 'lines' | 'validcount'>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  flags: number,
  func: (intercept: Intercept, trace: Readonly<Divline>) => boolean,
): boolean {
  const { bmaporgx, bmaporgy } = level.blockmap;
  level.validcount++;

  // VANILLA QUIRK: a start exactly on a block edge is moved 1 unit right or
  // up, so the walk below never has to decide which block it's in. The trace
  // itself starts from the moved point.
  if ((((x1 - bmaporgx) | 0) & (MAPBLOCKSIZE - 1)) === 0) x1 = (x1 + FRACUNIT) | 0;
  if ((((y1 - bmaporgy) | 0) & (MAPBLOCKSIZE - 1)) === 0) y1 = (y1 + FRACUNIT) | 0;
  const trace: Divline = { x: x1, y: y1, dx: (x2 - x1) | 0, dy: (y2 - y1) | 0 };

  const intercepts: Intercept[] = [];
  const earlyout = (flags & PT_EARLYOUT) !== 0;

  /** Our `PIT_AddLineIntercepts`: if the trace crosses `line`, note where. */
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
    // A solid wall before the end: the trace is blocked, stop collecting.
    if (earlyout && frac < FRACUNIT && !line.backsector) return false;
    intercepts.push({ frac, line });
    return true;
  };

  /**
   * Our `PIT_AddThingIntercepts`: if the trace crosses `thing`, note where.
   * Not its box: one diagonal of it, the one more across the trace (for a
   * trace heading up-right or down-left, top-left to bottom-right). A thing
   * costs one line test, and the hit is where the trace meets that
   * diagonal, often well inside the box.
   */
  const addThingIntercepts = (thing: Mobj): boolean => {
    const tracepositive = (trace.dx ^ trace.dy) > 0;
    const x1 = (thing.x - thing.radius) | 0;
    const x2 = (thing.x + thing.radius) | 0;
    const y1 = tracepositive ? (thing.y + thing.radius) | 0 : (thing.y - thing.radius) | 0;
    const y2 = tracepositive ? (thing.y - thing.radius) | 0 : (thing.y + thing.radius) | 0;

    const s1 = pointOnDivlineSide(x1, y1, trace);
    const s2 = pointOnDivlineSide(x2, y2, trace);
    if (s1 === s2) return true; // the trace's line doesn't cross it

    const frac = interceptVector(trace, { x: x1, y: y1, dx: (x2 - x1) | 0, dy: (y2 - y1) | 0 });
    if (frac < 0) return true; // behind the start
    intercepts.push({ frac, thing });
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

  // The grid walk (a DDA, as in raycasters). `yintercept` is the segment's
  // y, in blocks (16.16), where it next crosses a vertical block edge, and
  // `ystep` how much that changes per block across. Likewise `xintercept`
  // at the next horizontal edge. `partial` is how much of a block is left
  // before the first edge.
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
    // Never leaves this column: an intercept 256 blocks away is never reached.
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

  // Step through the blocks. If the y where we cross the next vertical
  // edge is still in this row, that edge comes first: step across. Else the
  // x at the next horizontal edge is in this column: step up or down. The
  // count stops a rounding error from walking past the end forever.
  // VANILLA QUIRK: through a block corner exactly, both are already in the
  // next row and column, so neither step is taken: the walk stays in that
  // block for the rest of its 64 steps, and never reaches the blocks beyond.
  let mapx = xt1;
  let mapy = yt1;
  for (let count = 0; count < 64; count++) {
    // Each block's lines, then its things. A line can be filed in several
    // blocks; `validcount` collects it once. A thing is filed in one only.
    // VANILLA QUIRK: an early out returns at once, before any intercept is
    // handed out, even the ones nearer than the wall.
    if (flags & PT_ADDLINES && !blockLinesIterator(level, mapx, mapy, addLineIntercepts)) return false;
    if (flags & PT_ADDTHINGS && !blockThingsIterator(level, mapx, mapy, addThingIntercepts)) return false;
    if (mapx === xt2 && mapy === yt2) break;
    if (yintercept >> FRACBITS === mapy) {
      yintercept = (yintercept + ystep) | 0;
      mapx += mapxstep;
    } else if (xintercept >> FRACBITS === mapx) {
      xintercept = (xintercept + xstep) | 0;
      mapy += mapystep;
    }
  }

  return traverseIntercepts(intercepts, FRACUNIT, (ic) => func(ic, trace));
}

/**
 * Hands `intercepts` to `func` nearest first, stopping at the first past
 * `maxfrac` or when `func` returns false. Returns false if `func` stopped
 * it, true otherwise. Our `P_TraverseIntercepts` (p_maputl.c).
 *
 * Vanilla scans for the smallest remaining fraction each time (the first
 * one found on a tie): the same order as a stable sort.
 */
export function traverseIntercepts(
  intercepts: Intercept[],
  maxfrac: number,
  func: (intercept: Intercept) => boolean,
): boolean {
  intercepts.sort((a, b) => a.frac - b.frac);
  for (const ic of intercepts) {
    if (ic.frac > maxfrac) return true; // the rest are past the end
    if (!func(ic)) return false;
  }
  return true;
}

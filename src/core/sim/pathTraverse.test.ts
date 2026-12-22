import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { thingAt } from '../../../test/helpers/thingAt';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import type { Mobj } from './Mobj';
import { type Intercept, pathTraverse, PT_ADDLINES, PT_ADDTHINGS, PT_EARLYOUT } from './pathTraverse';

/** Walls at x = 0, 256 and y = 0, 128; the open middle line (6) at x = 128. Blockmap origin (-8, -8). */
const twoRooms = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/** What an intercept is, for comparing: `L6` for line 6, `T0` for the first of `things`. */
function label(level: Level, things: readonly Mobj[], ic: Intercept): string {
  return 'line' in ic ? `L${level.lines.indexOf(ic.line)}` : `T${things.indexOf(ic.thing)}`;
}

/** Every intercept the trace from (x1, y1) to (x2, y2) map units hands out, as [label, fraction]. */
function hits(
  level: Level,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  flags = PT_ADDLINES,
  things: readonly Mobj[] = [],
): [string, number][] {
  const out: [string, number][] = [];
  pathTraverse(level, toFixed(x1), toFixed(y1), toFixed(x2), toFixed(y2), flags, (ic) => {
    out.push([label(level, things, ic), ic.frac / FRACUNIT]);
    return true;
  });
  return out;
}

describe('pathTraverse with PT_ADDLINES (P_PathTraverse, PIT_AddLineIntercepts)', () => {
  it('hands out a crossed line with how far along the trace the crossing is', () => {
    // 20 units west to the wall at x = 0 out of 30: two thirds of the way.
    const [[line, frac]] = hits(twoRooms(), 20, 64, -10, 64) as [[string, number]];
    expect(line).toBe('L5');
    expect(frac).toBeCloseTo(2 / 3, 3);
  });

  it('hands out the lines nearest first, across several blocks', () => {
    // The middle line at 28 of 200 units, the east wall at 156.
    const out = hits(twoRooms(), 100, 64, 300, 64);
    expect(out.map(([l]) => l)).toEqual(['L6', 'L2']);
    expect(out[0]![1]).toBeCloseTo(0.14, 3);
    expect(out[1]![1]).toBeCloseTo(0.78, 3);
  });

  it('skips lines behind the start and beyond the end', () => {
    // Long traces (over 16 units) test the line's ends against the trace's
    // infinite line, so the middle line counts as "crossed" both times, but its
    // fraction is below 0 (behind) or above 1 (past the end).
    expect(hits(twoRooms(), 140, 64, 200, 64)).toEqual([]);
    expect(hits(twoRooms(), 100, 64, 120, 64)).toEqual([]);
    // Short traces test the trace's ends against the line instead: same answer.
    expect(hits(twoRooms(), 100, 64, 110, 64)).toEqual([]);
  });

  it('stops when the callback says so, and reports that it was stopped', () => {
    const level = twoRooms();
    const seen: string[] = [];
    const finished = pathTraverse(level, toFixed(100), toFixed(64), toFixed(300), toFixed(64), PT_ADDLINES, (ic) => {
      seen.push(label(level, [], ic));
      return false;
    });
    expect(seen).toEqual(['L6']);
    expect(finished).toBe(false);
    expect(pathTraverse(level, toFixed(100), toFixed(64), toFixed(110), toFixed(64), PT_ADDLINES, () => false)).toBe(true);
  });

  it('VANILLA QUIRK: a start exactly on a block edge is nudged 1 unit in, and fractions are from there', () => {
    // x = 120 is a block edge (origin -8, blocks of 128): the trace really runs
    // 121 → 150, so the middle line is 7 of 29 units in, not 8 of 30.
    const [[, frac]] = hits(twoRooms(), 120, 64, 150, 64) as [[string, number]];
    expect(frac).toBeCloseTo(7 / 29, 3);
  });
});

describe('pathTraverse with PT_ADDTHINGS (PIT_AddThingIntercepts)', () => {
  // thingAt makes player-sized things: radius 16, so a 32-unit box.

  it('finds a thing in the way, sorted in with the lines', () => {
    const level = twoRooms();
    const things = [thingAt(level, 200, 64)];
    // From x 100 to 300: the middle line at 28, the thing at 100, the east wall at 156 (of 200).
    const out = hits(level, 100, 64, 300, 64, PT_ADDLINES | PT_ADDTHINGS, things);
    expect(out.map(([l]) => l)).toEqual(['L6', 'T0', 'L2']);
  });

  it('collects only what the flags ask for', () => {
    const level = twoRooms();
    const things = [thingAt(level, 200, 64)];
    expect(hits(level, 100, 64, 300, 64, PT_ADDTHINGS, things).map(([l]) => l)).toEqual(['T0']);
    expect(hits(level, 100, 64, 300, 64, PT_ADDLINES, things).map(([l]) => l)).toEqual(['L6', 'L2']);
  });

  it("VANILLA QUIRK: the hit is where the trace crosses the box's diagonal, not its edge", () => {
    // The box's west edge is at x 184 (84 units in), but the diagonal
    // through the centre is crossed at x 200: half way.
    const level = twoRooms();
    const things = [thingAt(level, 200, 64)];
    expect(hits(level, 100, 64, 300, 64, PT_ADDTHINGS, things)).toEqual([['T0', 0.5]]);
  });

  it('uses the diagonal that lies across the trace, whichever way it heads', () => {
    // North-east and north-west through the centre: both meet it half way,
    // so each used the diagonal at right angles to it.
    const level = twoRooms();
    const things = [thingAt(level, 200, 64)];
    // (Slopes of 1.1, not exactly 1: see the next test.)
    expect(hits(level, 160, 20, 240, 108, PT_ADDTHINGS, things)).toEqual([['T0', 0.5]]);
    expect(hits(level, 240, 20, 160, 108, PT_ADDTHINGS, things)).toEqual([['T0', 0.5]]);
  });

  it('VANILLA QUIRK: a trace at exactly 45° up-right (dx === dy) passes through things', () => {
    // `(dx ^ dy) > 0` is false when dx equals dy, so it takes the other
    // diagonal, which lies along the trace and is never crossed. (Traces
    // from finecosine/finesine never have dx === dy: the tables are sampled
    // half a step off 45°.)
    const level = twoRooms();
    const things = [thingAt(level, 200, 64)];
    expect(hits(level, 160, 24, 240, 104, PT_ADDTHINGS, things)).toEqual([]);
    // Down-left, dx === dy again (both negative): the same.
    expect(hits(level, 240, 104, 160, 24, PT_ADDTHINGS, things)).toEqual([]);
  });

  it('misses a thing beside the trace, and one behind its start', () => {
    const level = twoRooms();
    const things = [thingAt(level, 200, 100), thingAt(level, 60, 64)];
    expect(hits(level, 100, 64, 300, 64, PT_ADDTHINGS, things)).toEqual([]);
  });
});

describe('pathTraverse: order, ends and early outs (P_TraverseIntercepts, PT_EARLYOUT)', () => {
  it('hands out a line the trace ends exactly on (frac FRACUNIT is still in range)', () => {
    expect(hits(twoRooms(), 100, 64, 128, 64)).toEqual([['L6', 1]]);
  });

  it('on a tie, hands out whatever was collected first: a block\'s lines before its things', () => {
    // A thing centred on the middle line: its diagonal is crossed at x 128 too.
    const level = twoRooms();
    const things = [thingAt(level, 128, 64)];
    const [[first, f1], [second, f2]] = hits(level, 100, 64, 200, 64, PT_ADDLINES | PT_ADDTHINGS, things) as [
      [string, number],
      [string, number],
    ];
    expect([first, second]).toEqual(['L6', 'T0']);
    expect(f1).toBe(f2);
  });

  it('VANILLA QUIRK: PT_EARLYOUT gives up on the whole trace at the first one-sided line in range', () => {
    // The east wall (one-sided) is 156 of 200 units in. Collecting stops
    // there and nothing at all is handed out, not even the middle line
    // nearer than it. (No vanilla caller uses this flag.)
    const level = twoRooms();
    const seen: string[] = [];
    const finished = pathTraverse(level, toFixed(100), toFixed(64), toFixed(300), toFixed(64), PT_ADDLINES | PT_EARLYOUT, (ic) => {
      seen.push(label(level, [], ic));
      return true;
    });
    expect(finished).toBe(false);
    expect(seen).toEqual([]);
    // With no one-sided line before the end, it's an ordinary trace.
    expect(hits(level, 100, 64, 200, 64, PT_ADDLINES | PT_EARLYOUT).map(([l]) => l)).toEqual(['L6']);
  });
});

describe('pathTraverse: the grid walk at block edges and corners', () => {
  // Blocks are 128 units from the origin (-8, -8): edges at x and y = 120, 248.

  it('walks a trace lying along a block edge (nudged 1 unit off it)', () => {
    // y = 120 is a block edge: the start moves to y = 121, and the trace
    // tilts down 1 unit over its length. It still meets the middle line
    // 108 of 180 units in.
    const [[line, frac]] = hits(twoRooms(), 20, 120, 200, 120) as [[string, number]];
    expect(line).toBe('L6');
    expect(frac).toBeCloseTo(0.6, 3);
  });

  it('VANILLA QUIRK: a trace through a block corner exactly stalls there, and misses what lies beyond', () => {
    // From (80, 40) to (140, 160) passes through the corner (120, 120)
    // exactly. At the corner, the next vertical and horizontal edges are
    // both crossed at once, so neither step is taken: the walk stays in
    // block (0, 0) until its 64 steps run out. The north wall (line 4, at
    // y 128, filed only in the row above) is crossed at x 124 but never found.
    expect(hits(twoRooms(), 80, 40, 140, 160)).toEqual([]);
    // Moved 1 unit east, the trace misses the corner, and meets line 4
    // 88 of its 120 units of rise in.
    const [[line, frac]] = hits(twoRooms(), 81, 40, 141, 160) as [[string, number]];
    expect(line).toBe('L4');
    expect(frac).toBeCloseTo(88 / 120, 3);
  });

  it('VANILLA QUIRK: …and a thing in the stalled block is collected once per step, 64 times', () => {
    // Blocks have no validcount for things. (Vanilla's intercepts array
    // holds 128, so a few such things overflow it; ours has no limit.)
    const level = twoRooms();
    const things = [thingAt(level, 90, 60)];
    const out = hits(level, 80, 40, 140, 160, PT_ADDTHINGS, things);
    expect(out).toHaveLength(64);
    expect(new Set(out.map(([l]) => l))).toEqual(new Set(['T0']));
  });
});

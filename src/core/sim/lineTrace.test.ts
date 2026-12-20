import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { traceLines } from './lineTrace';

/** Walls at x = 0, 256 and y = 0, 128; the open middle line (6) at x = 128. Blockmap origin (-8, -8). */
const twoRooms = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/** Every line the trace from (x1, y1) to (x2, y2) map units hands out, as [line number, fraction]. */
function hits(level: Level, x1: number, y1: number, x2: number, y2: number): [number, number][] {
  const out: [number, number][] = [];
  traceLines(level, toFixed(x1), toFixed(y1), toFixed(x2), toFixed(y2), (line, frac) => {
    out.push([level.lines.indexOf(line), frac / FRACUNIT]);
    return true;
  });
  return out;
}

describe('traceLines (lines-only P_PathTraverse, temporary)', () => {
  it('hands out a crossed line with how far along the trace the crossing is', () => {
    // 20 units west to the wall at x = 0 out of 30: two thirds of the way.
    const [[line, frac]] = hits(twoRooms(), 20, 64, -10, 64) as [[number, number]];
    expect(line).toBe(5);
    expect(frac).toBeCloseTo(2 / 3, 3);
  });

  it('hands out the lines nearest first, across several blocks', () => {
    // The middle line at 28 of 200 units, the east wall at 156.
    const out = hits(twoRooms(), 100, 64, 300, 64);
    expect(out.map(([l]) => l)).toEqual([6, 2]);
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
    const seen: number[] = [];
    const finished = traceLines(level, toFixed(100), toFixed(64), toFixed(300), toFixed(64), (line) => {
      seen.push(level.lines.indexOf(line));
      return false;
    });
    expect(seen).toEqual([6]);
    expect(finished).toBe(false);
    expect(traceLines(level, toFixed(100), toFixed(64), toFixed(110), toFixed(64), () => false)).toBe(true);
  });

  it('VANILLA QUIRK: a start exactly on a block edge is nudged 1 unit in, and fractions are from there', () => {
    // x = 120 is a block edge (origin -8, blocks of 128): the trace really runs
    // 121 → 150, so the middle line is 7 of 29 units in, not 8 of 30.
    const [[, frac]] = hits(twoRooms(), 120, 64, 150, 64) as [[number, number]];
    expect(frac).toBeCloseTo(7 / 29, 3);
  });
});

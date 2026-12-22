import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import type { Line } from '../map/types';
import { Wad } from '../wad/Wad';
import { thingAt } from '../../../test/helpers/thingAt';
import { blockLinesIterator, blockThingsIterator } from './blockIter';
import type { Mobj } from './Mobj';

// TWO_ROOM_MAP's blockmap (see the fixture). The fixture's writer starts
// every list with the node builder's 0, as real blockmaps do (Lesson 10):
//   by 1  │ 4 5     │ 3 4 6   │ 2 3     │
//   by 0  │ 0 5     │ 0 1 6   │ 1 2     │
//           bx 0      bx 1      bx 2
const twoRooms = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/** Runs the iterator over each block in turn, recording the line numbers it hands out. */
function visit(level: Level, blocks: [number, number][], stopAt?: number): { lines: number[]; finished: boolean } {
  const lines: number[] = [];
  const record = (line: Line): boolean => {
    const n = level.lines.indexOf(line);
    lines.push(n);
    return n !== stopAt;
  };
  const finished = blocks.every(([bx, by]) => blockLinesIterator(level, bx, by, record));
  return { lines, finished };
}

describe('blockLinesIterator (P_BlockLinesIterator)', () => {
  it("hands out a block's lines in list order, leading 0 included", () => {
    const level = twoRooms();
    level.validcount++;
    expect(visit(level, [[1, 0]])).toEqual({ lines: [0, 1, 6], finished: true });
  });

  it('visits a line listed in several blocks only once per validcount', () => {
    const level = twoRooms();
    level.validcount++;
    // Line 6 is in both blocks; line 3 too, in (1, 1) and (2, 1).
    expect(visit(level, [[1, 0], [1, 1], [2, 1]]).lines).toEqual([0, 1, 6, 3, 4, 2]);
  });

  it('visits the lines again once validcount moves on', () => {
    const level = twoRooms();
    level.validcount++;
    visit(level, [[1, 0]]);
    expect(visit(level, [[1, 1]]).lines).toEqual([3, 4]);
    level.validcount++;
    // Line 0 again too: every block's list starts with it.
    expect(visit(level, [[1, 1]]).lines).toEqual([0, 3, 4, 6]);
  });

  it('stops as soon as the callback returns false, and says so', () => {
    const level = twoRooms();
    level.validcount++;
    expect(visit(level, [[1, 0], [1, 1]], 1)).toEqual({ lines: [0, 1], finished: false });
  });

  it('finds nothing in a block off the grid, which is not a stop', () => {
    const level = twoRooms();
    level.validcount++;
    expect(visit(level, [[-1, 0], [3, 0], [0, 2], [0, -1]])).toEqual({ lines: [], finished: true });
  });
});

describe('blockThingsIterator (P_BlockThingsIterator)', () => {
  it('hands out the things filed in one block, newest first, until told to stop', () => {
    const level = twoRooms();
    const a = thingAt(level, 20, 20);
    const b = thingAt(level, 40, 40);
    thingAt(level, 200, 20); // block (1, 0): not in block (0, 0)
    const seen: Mobj[] = [];
    expect(blockThingsIterator(level, 0, 0, (mo) => (seen.push(mo), true))).toBe(true);
    expect(seen).toEqual([b, a]);
    seen.length = 0;
    expect(blockThingsIterator(level, 0, 0, (mo) => (seen.push(mo), false))).toBe(false);
    expect(seen).toEqual([b]);
  });

  it('finds nothing off the grid', () => {
    const level = twoRooms();
    thingAt(level, 20, 20);
    expect(blockThingsIterator(level, -1, 0, () => false)).toBe(true);
    expect(blockThingsIterator(level, 3, 0, () => false)).toBe(true);
  });
});

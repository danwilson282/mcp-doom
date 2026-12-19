import { describe, expect, it } from '@jest/globals';
import { thingsLump } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { loadThings, MTF_AMBUSH, MTF_EASY, MTF_HARD, MTF_NORMAL, MTF_NOTSINGLE } from './loadThings';

describe('loadThings (P_LoadThings)', () => {
  it('reads one thing per 10-byte record, kept in raw map units and degrees', () => {
    const lump = thingsLump(TWO_ROOM_MAP.things);
    expect(lump.byteLength).toBe(2 * 10);
    expect(loadThings(lump)).toEqual([
      { x: 64, y: 64, angle: 90, type: 1, options: 7 },
      { x: 192, y: 64, angle: 180, type: 3004, options: MTF_HARD | MTF_AMBUSH },
    ]);
  });

  it('keeps negative coordinates', () => {
    expect(loadThings(thingsLump([{ x: -224, y: -288, angle: 270, type: 1 }]))[0]).toMatchObject({ x: -224, y: -288 });
  });

  it('has the original option bits', () => {
    expect([MTF_EASY, MTF_NORMAL, MTF_HARD, MTF_AMBUSH, MTF_NOTSINGLE]).toEqual([1, 2, 4, 8, 16]);
  });
});

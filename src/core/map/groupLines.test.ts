import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { loadLevel } from './Level';

describe('groupLines (P_GroupLines)', () => {
  const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');
  const [west, east] = level.sectors;

  it('gives each sector the lines that border it, in line order, a two-sided line in both', () => {
    expect(west!.lines.map((l) => level.lines.indexOf(l))).toEqual([0, 4, 5, 6]);
    expect(east!.lines.map((l) => level.lines.indexOf(l))).toEqual([1, 2, 3, 6]);
  });

  it('gives each sector the blockmap blocks a thing touching it could be filed in: its box plus MAXRADIUS, clamped to the grid', () => {
    // Blocks are 128 wide from (-8, -8). West room x 0..128 → (−24 .. 168) → blocks 0..1 (−1 clamped to 0).
    expect(west!.blockbox).toEqual([1, 0, 0, 1]); // [top, bottom, left, right]
    // East room x 128..256 → (104 .. 296) → blocks 0..2.
    expect(east!.blockbox).toEqual([1, 0, 0, 2]);
  });

  it('puts each sector’s sound origin in the middle of its box', () => {
    expect([west!.soundorg, east!.soundorg]).toEqual([{ x: toFixed(64), y: toFixed(64) }, { x: toFixed(192), y: toFixed(64) }]);
  });

  it('starts every sector with no mover (specialdata)', () => {
    expect(level.sectors.map((s) => s.specialdata)).toEqual([null, null]);
  });
});

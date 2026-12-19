import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { leavesFromRoot } from '../../../test/helpers/bspWalk';
import { loadLevel } from './Level';
import { blockAt, linesInBlock } from './loadBlockmap';
import { canPossiblySee } from './loadReject';

describe('loadLevel (P_SetupLevel)', () => {
  const wad = Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP)));
  const level = loadLevel(wad, 'map01');

  it('loads every structure of the two-room map', () => {
    expect({
      vertexes: level.vertexes.length,
      lines: level.lines.length,
      sides: level.sides.length,
      sectors: level.sectors.length,
      segs: level.segs.length,
      subsectors: level.subsectors.length,
      nodes: level.nodes.length,
      things: level.things.length,
    }).toEqual({ vertexes: 6, lines: 7, sides: 8, sectors: 2, segs: 8, subsectors: 2, nodes: 1, things: 2 });
  });

  it('links the BSP data to the geometry', () => {
    expect(level.segs[0]!.linedef).toBe(level.lines[1]);
    expect(level.subsectors[0]!.sector).toBe(level.sectors[1]);
    expect(level.subsectors[1]!.sector).toBe(level.sectors[0]);
  });

  it('reaches every subsector exactly once from the root node', () => {
    expect(leavesFromRoot(level)).toEqual([0, 1]);
  });

  it('includes the player 1 start', () => {
    expect(level.things.find((t) => t.type === 1)).toMatchObject({ x: 64, y: 64, angle: 90 });
  });

  it('loads the blockmap: a 3×2 grid from (-8, -8)', () => {
    expect(level.blockmap).toMatchObject({ bmaporgx: toFixed(-8), bmaporgy: toFixed(-8), bmapwidth: 3, bmapheight: 2 });
  });

  it('finds the lines near the player start through the blockmap', () => {
    // (64, 64) is in block (0, 0): the west room's south and west walls.
    const lines = linesInBlock(level.blockmap, ...blockAt(level.blockmap, toFixed(64), toFixed(64)));
    expect([...lines]).toEqual([0, 0, 5]);
  });

  it('loads a full-size reject matrix', () => {
    expect(level.reject.matrix).toHaveLength(1); // 2 × 2 bits round up to 1 byte
    expect(canPossiblySee(level.reject, 0, 1)).toBe(true);
  });

  it('refuses a map with no blockmap', () => {
    const { blockmap: _omitted, ...withoutBlockmap } = TWO_ROOM_MAP;
    const noBlockmap = Wad.fromBuffer(buildWad(mapLumps('MAP01', withoutBlockmap)));
    expect(() => loadLevel(noBlockmap, 'MAP01')).toThrow('Map: BLOCKMAP is missing or shorter than its header');
  });
});

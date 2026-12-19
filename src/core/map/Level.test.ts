import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { Wad } from '../wad/Wad';
import { leavesFromRoot } from '../../../test/helpers/bspWalk';
import { loadLevel } from './Level';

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
});

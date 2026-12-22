import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../../map/Level';
import { toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { findLowestCeilingSurrounding, findLowestFloorSurrounding, getNextSector, sectorsWithTag } from './sectorUtils';

const doorLevel = (spec = doorMap()): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01');

describe('getNextSector', () => {
  const level = doorLevel();
  const { west, door, east } = DOOR_SECTOR;

  it('is the sector on the other side of a two-sided line', () => {
    const face = level.lines[DOOR_LINE.westFace]!;
    expect(getNextSector(face, level.sectors[west]!)).toBe(level.sectors[door]);
    expect(getNextSector(face, level.sectors[door]!)).toBe(level.sectors[west]);
    expect(getNextSector(level.lines[DOOR_LINE.eastFace]!, level.sectors[door]!)).toBe(level.sectors[east]);
  });

  it('is null for a one-sided wall', () => {
    expect(getNextSector(level.lines[DOOR_LINE.westWall]!, level.sectors[west]!)).toBeNull();
  });
});

describe('findLowestCeilingSurrounding (P_FindLowestCeilingSurrounding)', () => {
  it('is the lowest ceiling of the neighbouring sectors', () => {
    const level = doorLevel();
    // West room 128, east room 112.
    expect(findLowestCeilingSurrounding(level.sectors[DOOR_SECTOR.door]!)).toBe(toFixed(112));
    // The west room's only neighbour is the door, ceiling 0.
    expect(findLowestCeilingSurrounding(level.sectors[DOOR_SECTOR.west]!)).toBe(0);
  });

  it('is MAXINT for a sector with no neighbours', () => {
    const level = doorLevel();
    const lonely = { ...level.sectors[DOOR_SECTOR.west]!, lines: [level.lines[DOOR_LINE.westWall]!] };
    expect(findLowestCeilingSurrounding(lonely)).toBe(0x7fffffff);
  });
});

describe('findLowestFloorSurrounding (P_FindLowestFloorSurrounding)', () => {
  it('is the lowest floor of the neighbouring sectors', () => {
    const level = doorLevel();
    const door = level.sectors[DOOR_SECTOR.door]!;
    door.floorheight = toFixed(64);
    level.sectors[DOOR_SECTOR.east]!.floorheight = toFixed(-16);
    expect(findLowestFloorSurrounding(door)).toBe(toFixed(-16));
  });

  it('starts from the sector’s own floor: never higher than it', () => {
    const level = doorLevel();
    const door = level.sectors[DOOR_SECTOR.door]!;
    door.floorheight = toFixed(-32); // below both rooms (0)
    expect(findLowestFloorSurrounding(door)).toBe(toFixed(-32));
  });
});

describe('sectorsWithTag (P_FindSectorFromLineTag)', () => {
  it('yields every sector with the line’s tag, in sector order', () => {
    const level = doorLevel();
    expect([...sectorsWithTag(level.sectors, 5)]).toEqual([level.sectors[DOOR_SECTOR.door]]);
    level.sectors[DOOR_SECTOR.east]!.tag = 5;
    expect([...sectorsWithTag(level.sectors, 5)]).toEqual([level.sectors[DOOR_SECTOR.door], level.sectors[DOOR_SECTOR.east]]);
  });

  it('VANILLA QUIRK: tag 0 matches every untagged sector', () => {
    const level = doorLevel();
    expect([...sectorsWithTag(level.sectors, 0)]).toEqual([level.sectors[DOOR_SECTOR.west], level.sectors[DOOR_SECTOR.east]]);
  });
});

import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps, type MapSpec } from '../../../../test/helpers/mapBuilder';
import { rowMap } from '../../../../test/helpers/rowMap';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../../map/Level';
import { toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import {
  findHighestCeilingSurrounding,
  findHighestFloorSurrounding,
  findSectorFromLineTag,
  findLowestCeilingSurrounding,
  findLowestFloorSurrounding,
  findMinSurroundingLight,
  findNextHighestFloor,
  getNextSector,
  MAX_ADJOINING_SECTORS,
  sectorsWithTag,
} from './sectorUtils';

const doorLevel = (spec: MapSpec = doorMap()): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01');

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

/** Three rooms in a row with these floors (ceilings 256): the middle one is the one asked about. */
const threeRooms = (west: number, middle: number, east: number): Level =>
  doorLevel(rowMap([west, middle, east].map((floor) => ({ floor, ceiling: 256 }))));

describe('findHighestFloorSurrounding (P_FindHighestFloorSurrounding)', () => {
  it('is the highest floor of the neighbouring sectors, not counting its own', () => {
    expect(findHighestFloorSurrounding(threeRooms(-16, 64, 8).sectors[1]!)).toBe(toFixed(8));
    expect(findHighestFloorSurrounding(threeRooms(-16, -64, 8).sectors[1]!)).toBe(toFixed(8));
  });

  it('VANILLA QUIRK: starts at −500, so neighbours all below that give −500', () => {
    expect(findHighestFloorSurrounding(threeRooms(-600, 0, -700).sectors[1]!)).toBe(toFixed(-500));
  });
});

describe('findHighestCeilingSurrounding (P_FindHighestCeilingSurrounding)', () => {
  const ceilings = (...heights: number[]): Level => doorLevel(rowMap(heights.map((ceiling) => ({ floor: -256, ceiling }))));

  it('is the highest ceiling of the neighbouring sectors, not counting its own', () => {
    expect(findHighestCeilingSurrounding(ceilings(96, 300, 160).sectors[1]!)).toBe(toFixed(160));
    expect(findHighestCeilingSurrounding(ceilings(200, 64, 128).sectors[1]!)).toBe(toFixed(200));
  });

  it('VANILLA QUIRK: starts at 0, so neighbours whose ceilings are all below 0 give 0', () => {
    expect(findHighestCeilingSurrounding(ceilings(-64, 0, -32).sectors[1]!)).toBe(0);
  });
});

describe('findNextHighestFloor (P_FindNextHighestFloor)', () => {
  it('is the lowest neighbouring floor above the given height', () => {
    const level = doorLevel(rowMap([48, 0, 16, 96].map((floor) => ({ floor, ceiling: 256 }))));
    // Room 1's neighbours: room 0 (48) and room 2 (16).
    expect(findNextHighestFloor(level.sectors[1]!, 0)).toBe(toFixed(16));
    expect(findNextHighestFloor(level.sectors[1]!, toFixed(16))).toBe(toFixed(48));
  });

  it('is the height itself when nothing around is higher', () => {
    const level = threeRooms(-16, 64, 8);
    expect(findNextHighestFloor(level.sectors[1]!, toFixed(64))).toBe(toFixed(64));
  });

  it(`VANILLA QUIRK: stops looking after ${MAX_ADJOINING_SECTORS} higher lines`, () => {
    const level = threeRooms(32, 0, 16);
    const middle = level.sectors[1]!;
    const [toWest, toEast] = middle.lines.filter((line) => getNextSector(line, middle));
    // 20 lines to the 32 room come first: the 16 room behind them is never seen.
    middle.lines = [...Array<typeof toWest>(MAX_ADJOINING_SECTORS).fill(toWest), toEast!];
    expect(findNextHighestFloor(middle, 0)).toBe(toFixed(32));
    middle.lines = [...Array<typeof toWest>(MAX_ADJOINING_SECTORS - 1).fill(toWest), toEast!];
    expect(findNextHighestFloor(middle, 0)).toBe(toFixed(16));
  });
});

describe('sectorsWithTag (P_FindSectorFromLineTag)', () => {
  it('yields every sector with the line’s tag, in sector order', () => {
    const level = doorLevel();
    expect([...sectorsWithTag(level.sectors, 5)]).toEqual([level.sectors[DOOR_SECTOR.door]]);
    level.sectors[DOOR_SECTOR.east]!.tag = 5;
    expect([...sectorsWithTag(level.sectors, 5)]).toEqual([level.sectors[DOOR_SECTOR.door], level.sectors[DOOR_SECTOR.east]]);
  });

  it('findSectorFromLineTag gives the next tagged sector number after `start`, or −1', () => {
    const level = doorLevel();
    level.sectors[DOOR_SECTOR.east]!.tag = 5;
    expect(findSectorFromLineTag(level.sectors, 5, -1)).toBe(DOOR_SECTOR.door);
    expect(findSectorFromLineTag(level.sectors, 5, DOOR_SECTOR.door)).toBe(DOOR_SECTOR.east);
    expect(findSectorFromLineTag(level.sectors, 5, DOOR_SECTOR.east)).toBe(-1);
  });

  it('VANILLA QUIRK: tag 0 matches every untagged sector', () => {
    const level = doorLevel();
    expect([...sectorsWithTag(level.sectors, 0)]).toEqual([level.sectors[DOOR_SECTOR.west], level.sectors[DOOR_SECTOR.east]]);
  });
});

/** Three rooms in a row with these light levels: the middle one is the one asked about. */
const threeLights = (west: number, middle: number, east: number): Level =>
  doorLevel(rowMap([west, middle, east].map((light) => ({ floor: 0, ceiling: 128, light }))));

describe('findMinSurroundingLight (P_FindMinSurroundingLight)', () => {
  it('is the darkest neighbour’s light', () => {
    const level = threeLights(160, 200, 96);
    expect(findMinSurroundingLight(level.sectors[1]!, 200)).toBe(96);
  });

  it('starts from the max it’s given: never brighter than that', () => {
    const level = threeLights(255, 200, 240);
    expect(findMinSurroundingLight(level.sectors[1]!, 200)).toBe(200);
    expect(findMinSurroundingLight(level.sectors[1]!, 120)).toBe(120);
  });

  it('ignores one-sided walls: a room with no neighbours keeps its max', () => {
    const level = doorLevel(rowMap([{ floor: 0, ceiling: 128, light: 200 }]));
    expect(findMinSurroundingLight(level.sectors[0]!, 200)).toBe(200);
  });
});

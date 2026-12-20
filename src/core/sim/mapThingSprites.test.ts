import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { ANG45, ANG90, ANG180 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { FF_FULLBRIGHT } from '../render/sprites';
import { Wad } from '../wad/Wad';
import { sprnames } from './info';
import { SPAWN_SPRITES, spawnStaticThings } from './mapThingSprites';

const F = FRACUNIT;
const levelWith = (things: { x: number; y: number; angle?: number; type: number }[]) =>
  loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things }))), 'MAP01');

describe("SPAWN_SPRITES: each thing type's first picture (from info.c's mobjinfo and states)", () => {
  it('a barrel (2035) is BAR1 frame A; a floor lamp (2028) is COLU frame A, full bright', () => {
    expect(SPAWN_SPRITES.get(2035)).toEqual({ sprite: sprnames.indexOf('BAR1'), frame: 0, hang: 0 });
    expect(SPAWN_SPRITES.get(2028)).toEqual({ sprite: sprnames.indexOf('COLU'), frame: FF_FULLBRIGHT, hang: 0 });
  });

  it("a corpse is a monster's last death frame: a dead imp (20) is TROO frame M", () => {
    expect(SPAWN_SPRITES.get(20)).toMatchObject({ sprite: sprnames.indexOf('TROO'), frame: 12 });
  });

  it('things that hang from the ceiling carry their height (MF_SPAWNCEILING)', () => {
    expect(SPAWN_SPRITES.get(50)).toMatchObject({ sprite: sprnames.indexOf('GOR2'), hang: 84 * F });
  });

  it('invisible things (teleport destinations, MF_NOSECTOR) and player starts are not listed', () => {
    for (const type of [1, 2, 3, 4, 11, 14, 87, 89]) expect(SPAWN_SPRITES.has(type)).toBe(false);
  });
});

describe('spawnStaticThings: map things into per-sector lists, for the renderer', () => {
  it("puts each thing in the sector it stands in, on that sector's floor", () => {
    const level = levelWith([
      { x: 64, y: 64, type: 2035 }, // west room, floor 0
      { x: 192, y: 64, type: 2035 }, // east room, floor 24
    ]);
    const lists = spawnStaticThings(level);
    expect(lists.get(level.sectors[0]!)).toEqual([{ x: 64 * F, y: 64 * F, z: 0, angle: 0, sprite: 57, frame: 0 }]);
    expect(lists.get(level.sectors[1]!)![0]).toMatchObject({ x: 192 * F, z: 24 * F });
  });

  it('a hanging thing sits its height below the ceiling', () => {
    const level = levelWith([{ x: 64, y: 64, type: 50 }]);
    expect(spawnStaticThings(level).get(level.sectors[0]!)![0]!.z).toBe((128 - 84) * F);
  });

  it("player starts aren't drawn: the player is the viewer", () => {
    const level = levelWith([{ x: 64, y: 64, type: 1 }]);
    expect(spawnStaticThings(level).size).toBe(0);
  });

  it('VANILLA QUIRK: the angle is rounded down to a multiple of 45° (ANG45 × (angle / 45))', () => {
    const level = levelWith([90, 100, 44, 180, 359].map((angle) => ({ x: 64, y: 64, angle, type: 2035 })));
    const angles = spawnStaticThings(level).get(level.sectors[0]!)!.map((t) => t.angle);
    // (Newest first: see the next test.)
    expect(angles).toEqual([7 * ANG45, ANG180, 0, ANG90, ANG90]);
  });

  it("each sector's list is newest first, as P_SetThingPosition pushes onto the front", () => {
    const level = levelWith([
      { x: 32, y: 32, type: 2035 },
      { x: 64, y: 64, type: 2028 },
      { x: 96, y: 96, type: 2011 },
    ]);
    expect(spawnStaticThings(level).get(level.sectors[0]!)!.map((t) => t.x / F)).toEqual([96, 64, 32]);
  });

  it('an unknown thing type is an error, as in vanilla', () => {
    expect(() => spawnStaticThings(levelWith([{ x: 64, y: 64, type: 9999 }]))).toThrow(
      'P_SpawnMapThing: Unknown type 9999 at (64, 64)',
    );
  });
});

import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { loadLevel } from '../map/Level';
import { toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { mobjinfo, mobjType } from './info';
import { checkSight } from './sight';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

function twoRooms(reject: readonly (readonly [number, number])[] = []): World {
  return newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, reject }))), 'MAP01'), sk_medium, new Random());
}

const barrel = (world: World, x: number, y: number) => spawnMobj(world, toFixed(x), toFixed(y), ONFLOORZ, mobjinfo[mobjType('MT_BARREL')]!);

describe('checkSight (stand-in: the REJECT early-out of P_CheckSight)', () => {
  it('two things in rooms REJECT lets see each other: maybe, so yes', () => {
    const world = twoRooms();
    expect(checkSight(world.level, barrel(world, 64, 64), barrel(world, 192, 64))).toBe(true);
  });

  it('REJECT says the west room can never see the east one: no, and it reads the looker’s row', () => {
    const world = twoRooms([[0, 1]]);
    const west = barrel(world, 64, 64);
    const east = barrel(world, 192, 64);
    expect(checkSight(world.level, west, east)).toBe(false);
    // Only the (0, 1) bit is set: looking from the east room is still allowed.
    expect(checkSight(world.level, east, west)).toBe(true);
  });

  it('two things in the same sector always may', () => {
    const world = twoRooms([[0, 1]]);
    expect(checkSight(world.level, barrel(world, 32, 64), barrel(world, 96, 64))).toBe(true);
  });
});

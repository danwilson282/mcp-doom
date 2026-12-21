import { describe, expect, it } from '@jest/globals';
import { FRACUNIT } from '../math/fixed';
import { FF_FULLBRIGHT } from '../render/sprites';
import { sprnames } from './info';
import { MAP_THING_INFO, MT_PLAYER_INFO } from './mapThingInfo';
import { MF_COUNTKILL, MF_NOBLOCKMAP, MF_NOSECTOR, MF_NOTDMATCH, MF_SHOOTABLE, MF_SOLID, MF_SPAWNCEILING, MF_SPECIAL } from './mobjFlags';

const F = FRACUNIT;

describe("MAP_THING_INFO: each placeable type's slice of mobjinfo (info.c)", () => {
  it('a barrel (2035): BAR1 A, radius 10, height 42, solid and shootable', () => {
    expect(MAP_THING_INFO.get(2035)).toEqual({
      doomednum: 2035,
      name: 'MT_BARREL',
      sprite: sprnames.indexOf('BAR1'),
      frame: 0,
      radius: 10 * F,
      height: 42 * F,
      flags: MF_SOLID | MF_SHOOTABLE | 0x80000, // MF_NOBLOOD
    });
  });

  it('a floor lamp (2028) is full bright; an imp (3001) counts as a kill', () => {
    expect(MAP_THING_INFO.get(2028)).toMatchObject({ sprite: sprnames.indexOf('COLU'), frame: FF_FULLBRIGHT });
    expect(MAP_THING_INFO.get(3001)).toMatchObject({ name: 'MT_TROOP', radius: 20 * F, height: 56 * F });
    expect(MAP_THING_INFO.get(3001)!.flags & MF_COUNTKILL).toBeTruthy();
  });

  it("a corpse is a monster's last death frame: a dead imp (20) is TROO frame M", () => {
    expect(MAP_THING_INFO.get(20)).toMatchObject({ sprite: sprnames.indexOf('TROO'), frame: 12 });
  });

  it('hanging things have MF_SPAWNCEILING and their height; keys are MF_SPECIAL and not in deathmatch', () => {
    expect(MAP_THING_INFO.get(50)).toMatchObject({ sprite: sprnames.indexOf('GOR2'), height: 84 * F });
    expect(MAP_THING_INFO.get(50)!.flags & MF_SPAWNCEILING).toBeTruthy();
    expect(MAP_THING_INFO.get(5)!.flags).toBe(MF_SPECIAL | MF_NOTDMATCH);
  });

  it('teleport destinations (14) are in neither a sector nor the blockmap; player starts have no entry', () => {
    expect(MAP_THING_INFO.get(14)!.flags).toBe(MF_NOBLOCKMAP | MF_NOSECTOR);
    for (const type of [1, 2, 3, 4, 11]) expect(MAP_THING_INFO.has(type)).toBe(false);
  });

  it('the player (MT_PLAYER) has no editor number: PLAY A, 16 × 56, solid, shootable, drops off ledges, picks things up', () => {
    expect(MT_PLAYER_INFO).toEqual({
      doomednum: -1,
      name: 'MT_PLAYER',
      sprite: sprnames.indexOf('PLAY'),
      frame: 0,
      radius: 16 * F,
      height: 56 * F,
      flags: MF_SOLID | MF_SHOOTABLE | 0x400 | 0x800 | MF_NOTDMATCH, // MF_DROPOFF, MF_PICKUP
    });
  });

  it('lists every one of vanilla’s 118 placeable types', () => {
    expect(MAP_THING_INFO.size).toBe(118);
  });
});

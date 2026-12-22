import { describe, expect, it } from '@jest/globals';
import { DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { thingAt } from '../../../../test/helpers/thingAt';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import type { Sector } from '../../map/types';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { MF_DROPOFF, MF_SHOOTABLE, MF_SOLID } from '../mobjFlags';
import { newWorld, type World } from '../spawn';
import { evDoPlat, Plat, PLATSPEED, PLATWAIT } from './plats';

/**
 * The door map with its middle sector (tag 5) turned into a lift: floor 64,
 * ceiling 128, between two rooms with floors at 0 and ceilings at 128 (the
 * east room raised from 112, so a 56-tall thing fits on the lift at the
 * top: the lift is 16 wide, so anything on it straddles both rooms). Nothing
 * spawned.
 */
function liftWorld(): World {
  const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
  const lift = liftSector(world);
  lift.floorheight = toFixed(64);
  lift.ceilingheight = toFixed(128);
  world.level.sectors[DOOR_SECTOR.east]!.ceilingheight = toFixed(128);
  return world;
}

const liftSector = (world: World): Sector => world.level.sectors[DOOR_SECTOR.door]!;
const plats = (world: World): Plat[] => [...world.thinkers].filter((t): t is Plat => t instanceof Plat);
const units = (fixed: number): number => fixed / FRACUNIT;
const TAG = { tag: 5 };

describe('evDoPlat (EV_DoPlat): down-wait-up-stay', () => {
  it('starts a lift on each tagged sector, heading down to the lowest floor around it', () => {
    const world = liftWorld();
    expect(evDoPlat(world, TAG, 'downWaitUpStay')).toBe(true);
    const [plat, ...more] = plats(world);
    expect(more).toEqual([]);
    expect(plat).toMatchObject({ sector: liftSector(world), status: 'down', speed: PLATSPEED * 4, wait: 35 * PLATWAIT, crush: false });
    expect(units(plat!.low)).toBe(0);
    expect(units(plat!.high)).toBe(64);
    expect(liftSector(world).specialdata).toBe(plat);
  });

  it('blazing lifts go twice as fast', () => {
    const world = liftWorld();
    evDoPlat(world, TAG, 'blazeDWUS');
    expect(plats(world)[0]!.speed).toBe(PLATSPEED * 8);
  });

  it('skips a sector that is already moving, and says so', () => {
    const world = liftWorld();
    evDoPlat(world, TAG, 'downWaitUpStay');
    expect(evDoPlat(world, TAG, 'downWaitUpStay')).toBe(false);
    expect(plats(world)).toHaveLength(1);
  });

  it('a lift already below its neighbours goes nowhere down (low is never above the floor)', () => {
    const world = liftWorld();
    liftSector(world).floorheight = toFixed(-32);
    evDoPlat(world, TAG, 'downWaitUpStay');
    expect(units(plats(world)[0]!.low)).toBe(-32);
  });

  it('goes down, waits 105 tics, comes back up, then removes itself (printed: floor height per tic)', () => {
    const world = liftWorld();
    evDoPlat(world, TAG, 'downWaitUpStay');
    const rows: string[] = [];
    let tic = 0;
    let last = '';
    while (liftSector(world).specialdata && tic < 400) {
      world.thinkers.run();
      tic++;
      const plat = plats(world)[0];
      const row = plat ? plat.status : 'done';
      const line = `tic ${String(tic).padStart(3)}  floor ${String(units(liftSector(world).floorheight)).padStart(3)}  ${row}${plat?.status === 'waiting' ? ` (${plat.count} left)` : ''}`;
      if (row !== last || tic % 15 === 0 || !plat) rows.push(line);
      last = row;
    }
    console.log(rows.join('\n'));
    // 64 units at 4 a tic is 16 tics; the 17th notices it's there (pastdest) and
    // starts the wait. 105 waiting, then 17 up, the last of which removes it.
    expect(tic).toBe(17 + 105 + 17);
    expect(liftSector(world).floorheight).toBe(toFixed(64));
    expect(plats(world)).toEqual([]);
  });

  it('carries a thing standing on it down and up with it', () => {
    const world = liftWorld();
    const mo = thingAt(world.level, 136, 64, { z: 64, flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF });
    evDoPlat(world, TAG, 'downWaitUpStay');
    for (let i = 0; i < 10; i++) world.thinkers.run();
    expect(units(mo.z)).toBe(64 - 40);
    for (let i = 0; i < 200; i++) world.thinkers.run();
    expect(units(mo.z)).toBe(64);
  });

  it('rising into a thing that won’t fit under the ceiling: goes back down instead of crushing it', () => {
    const world = liftWorld();
    const lift = liftSector(world);
    lift.ceilingheight = toFixed(96); // at the top, only 32 units of headroom
    evDoPlat(world, TAG, 'downWaitUpStay');
    const plat = plats(world)[0]!;
    for (let i = 0; i < 17 + 105; i++) world.thinkers.run(); // down and waited
    expect(plat.status).toBe('up');
    // A 56-tall thing steps onto the lowered lift (it straddles both rooms' floors, at 0).
    thingAt(world.level, 136, 64, { ceiling: 96, flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF });
    let tics = 0;
    while (plat.status === 'up' && tics < 50) {
      world.thinkers.run();
      tics++;
    }
    // 96 − 56 = 40 is as high as the floor can go with the thing on it; the
    // step to 44 doesn't fit, so the lift turns round and waits again at the bottom.
    expect(plat.status).toBe('down');
    expect(units(lift.floorheight)).toBe(40);
    expect(plat.count).toBe(plat.wait);
  });
});

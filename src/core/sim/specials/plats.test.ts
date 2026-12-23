import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { thingAt } from '../../../../test/helpers/thingAt';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import type { Line, Sector } from '../../map/types';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { MF_DROPOFF, MF_SHOOTABLE, MF_SOLID } from '../mobjFlags';
import { newWorld, type World } from '../spawn';
import { activateInStasis, evDoPlat, evStopPlat, MAXPLATS, Plat, PLATSPEED, type PlatType, PLATWAIT } from './plats';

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
/** A line tagged 5 on the lift's west face: its front is the west room, the "switch's room". */
const switchLine = (world: World): Line => Object.assign(world.level.lines[DOOR_LINE.westFace]!, TAG);

describe('evDoPlat (EV_DoPlat): down-wait-up-stay', () => {
  it('starts a lift on each tagged sector, heading down to the lowest floor around it', () => {
    const world = liftWorld();
    expect(evDoPlat(world, switchLine(world), 'downWaitUpStay')).toBe(true);
    const [plat, ...more] = plats(world);
    expect(more).toEqual([]);
    expect(plat).toMatchObject({ sector: liftSector(world), status: 'down', speed: PLATSPEED * 4, wait: 35 * PLATWAIT, crush: false });
    expect(units(plat!.low)).toBe(0);
    expect(units(plat!.high)).toBe(64);
    expect(liftSector(world).specialdata).toBe(plat);
  });

  it('blazing lifts go twice as fast', () => {
    const world = liftWorld();
    evDoPlat(world, switchLine(world), 'blazeDWUS');
    expect(plats(world)[0]!.speed).toBe(PLATSPEED * 8);
  });

  it('skips a sector that is already moving, and says so', () => {
    const world = liftWorld();
    evDoPlat(world, switchLine(world), 'downWaitUpStay');
    expect(evDoPlat(world, switchLine(world), 'downWaitUpStay')).toBe(false);
    expect(plats(world)).toHaveLength(1);
  });

  it('a lift already below its neighbours goes nowhere down (low is never above the floor)', () => {
    const world = liftWorld();
    liftSector(world).floorheight = toFixed(-32);
    evDoPlat(world, switchLine(world), 'downWaitUpStay');
    expect(units(plats(world)[0]!.low)).toBe(-32);
  });

  it('goes down, waits 105 tics, comes back up, then removes itself (printed: floor height per tic)', () => {
    const world = liftWorld();
    evDoPlat(world, switchLine(world), 'downWaitUpStay');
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
    evDoPlat(world, switchLine(world), 'downWaitUpStay');
    for (let i = 0; i < 10; i++) world.thinkers.run();
    expect(units(mo.z)).toBe(64 - 40);
    for (let i = 0; i < 200; i++) world.thinkers.run();
    expect(units(mo.z)).toBe(64);
  });

  it('rising into a thing that won’t fit under the ceiling: goes back down instead of crushing it', () => {
    const world = liftWorld();
    const lift = liftSector(world);
    lift.ceilingheight = toFixed(96); // at the top, only 32 units of headroom
    evDoPlat(world, switchLine(world), 'downWaitUpStay');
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

describe('activeplats (P_AddActivePlat, P_RemoveActivePlat)', () => {
  it(`files each new lift in the first free slot (${MAXPLATS} of them), and frees it when the lift is done`, () => {
    const world = liftWorld();
    expect(world.activeplats).toHaveLength(MAXPLATS);
    world.activeplats[0] = new Plat(world, world.level.sectors[0]!, 'downWaitUpStay');
    evDoPlat(world, switchLine(world), 'downWaitUpStay');
    const plat = plats(world)[0]!;
    expect(world.activeplats[1]).toBe(plat);
    for (let i = 0; i < 17 + 105 + 17; i++) world.thinkers.run();
    expect(plat.removed).toBe(true);
    expect(world.activeplats[1]).toBeNull();
  });

  it('a lift that finds every slot taken is a fatal error (vanilla quits)', () => {
    const world = liftWorld();
    world.activeplats.fill(new Plat(world, world.level.sectors[0]!, 'downWaitUpStay'));
    expect(() => evDoPlat(world, switchLine(world), 'downWaitUpStay')).toThrow('P_AddActivePlat: no more plats!');
  });
});

/**
 * A perpetual lift: the lift floor at 32, between the west room's floor (0,
 * the lowest around) and the east room's (64, the highest).
 */
function perpetualWorld(): World {
  const world = liftWorld();
  liftSector(world).floorheight = toFixed(32);
  world.level.sectors[DOOR_SECTOR.east]!.floorheight = toFixed(64);
  return world;
}

describe('perpetual lifts (perpetualRaise), stopping and restarting them', () => {
  it('bounces between the lowest and highest floors around, at 1 unit a tic, starting the way P_Random says', () => {
    const world = perpetualWorld();
    expect(evDoPlat(world, switchLine(world), 'perpetualRaise')).toBe(true);
    const plat = plats(world)[0]!;
    // The first P_Random is 8: 8 & 1 = 0, which is `up` in vanilla's plat_e.
    expect(plat).toMatchObject({ speed: PLATSPEED, wait: 35 * PLATWAIT, status: 'up', tag: 5 });
    expect(units(plat.low)).toBe(0);
    expect(units(plat.high)).toBe(64);
    expect(world.rng.state.prndindex).toBe(1);
  });

  it('an odd roll starts it going down', () => {
    const world = perpetualWorld();
    world.rng.pRandom(); // use up the 8: the next roll is 109
    evDoPlat(world, switchLine(world), 'perpetualRaise');
    expect(plats(world)[0]!.status).toBe('down');
  });

  it('never stops by itself', () => {
    const world = perpetualWorld();
    evDoPlat(world, switchLine(world), 'perpetualRaise');
    const heights = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      world.thinkers.run();
      heights.add(units(liftSector(world).floorheight));
    }
    expect(plats(world)).toHaveLength(1);
    expect(Math.min(...heights)).toBe(0);
    expect(Math.max(...heights)).toBe(64);
  });

  it('a stop line freezes it, a perpetual line restarts it where it left off (printed: floor height per tic)', () => {
    const STOP_AT = 150;
    const PAUSE = 40;
    const TICS = 400;
    const run = (pause: boolean): { heights: number[]; rows: string[] } => {
      const world = perpetualWorld();
      evDoPlat(world, switchLine(world), 'perpetualRaise');
      const plat = plats(world)[0]!;
      const heights: number[] = [];
      const rows: string[] = [];
      let last = '';
      for (let tic = 1; tic <= TICS; tic++) {
        let note = '';
        if (pause && tic === STOP_AT) {
          evStopPlat(world, TAG);
          note = '  ← stop line (54)';
        }
        if (pause && tic === STOP_AT + PAUSE) {
          // The sector is still the stopped lift's, so no new lift starts: the old one carries on.
          expect(evDoPlat(world, switchLine(world), 'perpetualRaise')).toBe(false);
          note = '  ← perpetual line (53) again';
        }
        world.thinkers.run();
        const floor = units(liftSector(world).floorheight);
        heights.push(floor);
        if (plat.status !== last || note || tic % 25 === 0) {
          const wait = plat.status === 'waiting' ? ` (${plat.count} left)` : '';
          rows.push(`tic ${String(tic).padStart(3)}  floor ${String(floor).padStart(2)}  ${plat.status}${wait}${note}`);
        }
        last = plat.status;
      }
      return { heights, rows };
    };
    const plain = run(false).heights;
    const { heights: paused, rows } = run(true);
    console.log(rows.join('\n'));

    // Before the stop: the same run. During the pause: frozen. After: the same run, 40 tics late.
    expect(paused.slice(0, STOP_AT - 1)).toEqual(plain.slice(0, STOP_AT - 1));
    expect(new Set(paused.slice(STOP_AT - 1, STOP_AT + PAUSE - 1))).toEqual(new Set([plain[STOP_AT - 2]]));
    expect(paused.slice(STOP_AT + PAUSE - 1)).toEqual(plain.slice(STOP_AT - 1, TICS - PAUSE));
  });

  it('a stopped lift remembers what it was doing, and keeps its sector', () => {
    const world = perpetualWorld();
    evDoPlat(world, switchLine(world), 'perpetualRaise');
    const plat = plats(world)[0]!;
    world.thinkers.run();
    evStopPlat(world, TAG);
    expect(plat).toMatchObject({ status: 'inStasis', oldstatus: 'up' });
    expect(liftSector(world).specialdata).toBe(plat);
    expect(world.activeplats[0]).toBe(plat);
    activateInStasis(world, TAG);
    expect(plat.status).toBe('up');
  });

  it('only lifts with the line’s tag are stopped or restarted', () => {
    const world = perpetualWorld();
    evDoPlat(world, switchLine(world), 'perpetualRaise');
    const plat = plats(world)[0]!;
    evStopPlat(world, { tag: 6 });
    expect(plat.status).toBe('up');
    evStopPlat(world, TAG);
    activateInStasis(world, { tag: 6 });
    expect(plat.status).toBe('inStasis');
  });

  it('VANILLA QUIRK: a stop line stops any lift with its tag, even a one-trip lift, and only a perpetual line restarts it', () => {
    const world = liftWorld();
    evDoPlat(world, switchLine(world), 'downWaitUpStay');
    const plat = plats(world)[0]!;
    world.thinkers.run();
    evStopPlat(world, TAG);
    expect(plat.status).toBe('inStasis');
    expect(evDoPlat(world, switchLine(world), 'downWaitUpStay')).toBe(false); // busy, and not restarted
    expect(plat.status).toBe('inStasis');
    evDoPlat(world, switchLine(world), 'perpetualRaise');
    expect(plat).toMatchObject({ status: 'down', type: 'downWaitUpStay' });
  });
});

describe('raise-and-change lifts (raiseAndChange, raiseToNearestAndChange)', () => {
  /** The lift at 32 (a slime pool, special 7), the west room's floor flat FLOOR_W, the east room's floor at 96. */
  function poolWorld(): World {
    const world = liftWorld();
    const lift = liftSector(world);
    Object.assign(lift, { floorheight: toFixed(32), floorpic: 'NUKAGE1', special: 7 });
    world.level.sectors[DOOR_SECTOR.west]!.floorpic = 'FLOOR_W';
    world.level.sectors[DOOR_SECTOR.east]!.floorheight = toFixed(96);
    return world;
  }

  it.each<[string, PlatType, number, number, number]>([
    // name, type, amount, high, special after
    ['by 24', 'raiseAndChange', 24, 56, 7],
    ['by 32', 'raiseAndChange', 32, 64, 7],
    ['to the next floor up, clearing the special', 'raiseToNearestAndChange', 0, 96, 0],
  ])('%s: takes the switch room’s flat at once, rises at half a unit a tic, never waits', (_, type, amount, high, special) => {
    const world = poolWorld();
    expect(evDoPlat(world, switchLine(world), type, amount)).toBe(true);
    const plat = plats(world)[0]!;
    expect(plat).toMatchObject({ status: 'up', speed: PLATSPEED / 2, wait: 0 });
    expect(units(plat.high)).toBe(high);
    expect(liftSector(world)).toMatchObject({ floorpic: 'FLOOR_W', special });
  });

  it('rises once and is done (printed: floor height per tic)', () => {
    const world = poolWorld();
    evDoPlat(world, switchLine(world), 'raiseAndChange', 24);
    const rows: string[] = [];
    let tic = 0;
    while (liftSector(world).specialdata && tic < 100) {
      world.thinkers.run();
      tic++;
      if (tic % 8 === 0 || !liftSector(world).specialdata) rows.push(`tic ${String(tic).padStart(2)}  floor ${units(liftSector(world).floorheight)}`);
    }
    console.log(rows.join('\n'));
    // 24 units at half a unit a tic: 48 tics, and the 49th notices it's there.
    expect(tic).toBe(49);
    expect(units(liftSector(world).floorheight)).toBe(56);
    expect(world.activeplats.every((p) => p === null)).toBe(true);
  });

  it('VANILLA QUIRK: blocked on the way up, it goes back down and then waits forever (its wait is 0)', () => {
    const world = poolWorld();
    const lift = liftSector(world);
    lift.ceilingheight = toFixed(100);
    // 56 tall, on the lift: the floor can get to 100 − 56 = 44 and no higher.
    thingAt(world.level, 136, 64, { z: 32, ceiling: 100, flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF });
    evDoPlat(world, switchLine(world), 'raiseAndChange', 32);
    const plat = plats(world)[0]!;
    for (let i = 0; i < 1000; i++) world.thinkers.run();
    // Back at the start (vanilla's `low` is whatever was in memory; ours is the
    // starting floor), "waiting" with a count already below 0 that never comes back to it.
    expect(units(lift.floorheight)).toBe(32);
    expect(plat.status).toBe('waiting');
    expect(plat.count).toBeLessThan(0);
    expect(lift.specialdata).toBe(plat);
  });
});

describe('the lifts’ sounds', () => {
  /** "tic sfx" for `tics` tics after starting a lift of `type`. */
  function heard(world: World, type: PlatType, tics: number, amount = 0): string[] {
    evDoPlat(world, switchLine(world), type, amount);
    const out: string[] = [];
    for (let tic = 0; tic <= tics; tic++) {
      if (tic) {
        world.thinkers.run();
        world.leveltime++;
      }
      for (const { sfx, origin } of world.sounds.splice(0)) {
        expect(origin).toBe(liftSector(world).soundorg);
        out.push(`${tic} ${sfx}`);
      }
    }
    return out;
  }

  it('a lift clunks as it starts and stops, both ways (printed)', () => {
    const rows = heard(liftWorld(), 'downWaitUpStay', 300);
    console.log(rows.join('\n'));
    // 64 units at 4 a tic, and one more tic to notice it's there. 105 waiting.
    expect(rows).toEqual(['0 pstart', '17 pstop', '122 pstart', '139 pstop']);
  });

  it('a raise-and-change lift grinds every 8 tics instead', () => {
    const rows = heard(liftWorld(), 'raiseAndChange', 100, 24);
    // Half a unit a tic: 48 tics, and one to notice. The first is as the switch is used.
    expect(rows).toEqual(['0 stnmov', '1 stnmov', '9 stnmov', '17 stnmov', '25 stnmov', '33 stnmov', '41 stnmov', '49 stnmov', '49 pstop']);
  });
});

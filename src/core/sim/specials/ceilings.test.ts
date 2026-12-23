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
import type { Mobj } from '../Mobj';
import { MF_DROPOFF, MF_SHOOTABLE, MF_SOLID } from '../mobjFlags';
import { newWorld, type World } from '../spawn';
import { activateInStasisCeiling, Ceiling, CEILSPEED, type CeilingType, evCeilingCrushStop, evDoCeiling, MAXCEILINGS } from './ceilings';

/**
 * The door map with its middle sector (tag 5) opened to `ceiling`: floor 0,
 * between a west room (ceiling 128) and an east room (ceiling 112). Nothing
 * spawned.
 */
function ceilingWorld(ceiling: number): World {
  const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
  room(world).ceilingheight = toFixed(ceiling);
  return world;
}

const room = (world: World): Sector => world.level.sectors[DOOR_SECTOR.door]!;
const ceilings = (world: World): Ceiling[] => [...world.thinkers].filter((t): t is Ceiling => t instanceof Ceiling);
const units = (fixed: number): number => fixed / FRACUNIT;
const TAG = { tag: 5 };

/** A living thing `height` tall standing in the middle sector (its box straddles both rooms, so that ceiling is the one over it). */
function victim(world: World, height: number): Mobj {
  const mo = thingAt(world.level, 136, 64, { ceiling: units(room(world).ceilingheight), flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF });
  mo.height = toFixed(height);
  return mo;
}

/** One tic, as `Game.tick` runs it: the thinkers, then the clock. */
function tic(world: World): void {
  world.thinkers.run();
  world.leveltime++;
}

describe('evDoCeiling (EV_DoCeiling)', () => {
  const start = (type: CeilingType): { world: World; ceiling: Ceiling } => {
    const world = ceilingWorld(72);
    expect(evDoCeiling(world, TAG, type)).toBe(true);
    const [ceiling, ...more] = ceilings(world);
    expect(more).toEqual([]);
    return { world, ceiling: ceiling! };
  };

  it.each<[CeilingType, Partial<Record<'bottom' | 'top', number>>, number, boolean, -1 | 1]>([
    // type, heights, speed, crush, direction
    ['lowerToFloor', { bottom: 0 }, CEILSPEED, false, -1],
    ['lowerAndCrush', { bottom: 8 }, CEILSPEED, false, -1],
    ['crushAndRaise', { bottom: 8, top: 72 }, CEILSPEED, true, -1],
    ['silentCrushAndRaise', { bottom: 8, top: 72 }, CEILSPEED, true, -1],
    ['fastCrushAndRaise', { bottom: 8, top: 72 }, CEILSPEED * 2, true, -1],
    ['raiseToHighest', { top: 128 }, CEILSPEED, false, 1],
  ])('%s: heights %o, speed %d, crush %s, direction %d', (type, { bottom, top }, speed, crush, direction) => {
    const { world, ceiling } = start(type);
    expect(ceiling).toMatchObject({ sector: room(world), type, speed, crush, direction, tag: 5 });
    if (bottom !== undefined) expect(units(ceiling.bottomheight)).toBe(bottom);
    if (top !== undefined) expect(units(ceiling.topheight)).toBe(top);
    expect(room(world).specialdata).toBe(ceiling);
    expect(world.activeceilings[0]).toBe(ceiling);
  });

  it('skips a sector that is already moving, and says so', () => {
    const { world } = start('lowerToFloor');
    expect(evDoCeiling(world, TAG, 'crushAndRaise')).toBe(false);
    expect(ceilings(world)).toHaveLength(1);
  });

  it(`files each new ceiling in the first free slot of activeceilings (${MAXCEILINGS} of them)`, () => {
    const world = ceilingWorld(72);
    world.activeceilings[0] = new Ceiling(world, world.level.sectors[0]!, 'lowerToFloor');
    evDoCeiling(world, TAG, 'lowerToFloor');
    expect(world.activeceilings[1]).toBe(ceilings(world)[0]);
    expect(world.activeceilings).toHaveLength(MAXCEILINGS);
  });
});

describe('Ceiling.think (T_MoveCeiling)', () => {
  it('lowerToFloor comes down a unit a tic, then frees the sector, the slot and the thinker list', () => {
    const world = ceilingWorld(8);
    evDoCeiling(world, TAG, 'lowerToFloor');
    const [ceiling] = ceilings(world);
    for (let i = 0; i < 8; i++) tic(world);
    expect(room(world).ceilingheight).toBe(0); // there, but it notices on the next tic (pastdest)
    expect(ceiling!.removed).toBe(false);
    tic(world);
    expect(ceiling!.removed).toBe(true);
    expect(room(world).specialdata).toBeNull();
    expect(world.activeceilings[0]).toBeNull();
  });

  it('raiseToHighest goes up to the highest ceiling around, and is done', () => {
    const world = ceilingWorld(120);
    evDoCeiling(world, TAG, 'raiseToHighest');
    for (let i = 0; i < 9; i++) tic(world);
    expect(units(room(world).ceilingheight)).toBe(128);
    expect(ceilings(world)).toEqual([]);
  });

  it('lowerToFloor onto a thing just waits above it: no crush, no slowing', () => {
    const world = ceilingWorld(60);
    const mo = victim(world, 56);
    evDoCeiling(world, TAG, 'lowerToFloor');
    for (let i = 0; i < 20; i++) tic(world);
    expect(units(room(world).ceilingheight)).toBe(56);
    expect(ceilings(world)[0]!.speed).toBe(CEILSPEED);
    expect(mo.health).toBe(100);
  });

  it('VANILLA QUIRK: lowerAndCrush doesn’t crush: it slows to an eighth on the thing and waits there', () => {
    const world = ceilingWorld(60);
    const mo = victim(world, 56);
    evDoCeiling(world, TAG, 'lowerAndCrush');
    for (let i = 0; i < 20; i++) tic(world);
    expect(units(room(world).ceilingheight)).toBe(56);
    expect(ceilings(world)[0]!.speed).toBe(CEILSPEED / 8);
    expect(mo.health).toBe(100);
  });

  it('crushAndRaise: down, crushing at an eighth speed, bites every 4th tic, back up at full speed, and down again (printed)', () => {
    const world = ceilingWorld(16);
    const mo = victim(world, 12);
    evDoCeiling(world, TAG, 'crushAndRaise');
    const [ceiling] = ceilings(world);
    const rows = ['leveltime  ceiling  speed  dir  health'];
    const seen: { height: number; speed: number; direction: number; health: number }[] = [];
    for (let i = 0; i < 48; i++) {
      const leveltime = world.leveltime;
      tic(world);
      const row = { height: units(room(world).ceilingheight), speed: units(ceiling!.speed), direction: ceiling!.direction, health: mo.health };
      seen.push(row);
      rows.push(
        `${String(leveltime).padStart(9)}  ${row.height.toFixed(3).padStart(7)}  ${row.speed.toFixed(3)}  ${String(row.direction).padStart(3)}  ${String(row.health).padStart(6)}`,
      );
    }
    console.log(`crushAndRaise, ceiling 16 → 8, over a 12-tall thing (100 health):\n${rows.join('\n')}`);

    // Tics 0–3: 15, 14, 13, 12: still fits. Tic 4: 11, squeezed: the first bite, and it slows.
    expect(seen.slice(0, 4).map((r) => r.height)).toEqual([15, 14, 13, 12]);
    expect(seen[4]).toEqual({ height: 11, speed: 0.125, direction: -1, health: 90 });
    // A bite only when leveltime & 3 is 0.
    expect(seen.slice(5, 8).map((r) => r.health)).toEqual([90, 90, 90]);
    expect(seen[8]!.health).toBe(80);
    // 3 more units at an eighth: 24 tics, to 8 at leveltime 28 (the 7th bite).
    expect(seen[28]).toEqual({ height: 8, speed: 0.125, direction: -1, health: 30 });
    // Leveltime 29: the next step would pass 8, so it's the last (pastdest): back up, at full speed.
    expect(seen[29]).toEqual({ height: 8, speed: 1, direction: 1, health: 30 });
    // Up to the top (16), where it turns straight back down. Going up never crushes.
    const top = seen.findIndex((r, i) => i > 29 && r.direction === -1);
    expect(seen[top]!.height).toBe(16);
    expect(seen[top + 1]!.height).toBe(15);
    expect(seen[top]!.health).toBe(30);
    expect(ceiling!.removed).toBe(false); // a crusher never finishes
  });

  it('fastCrushAndRaise doesn’t slow down: it goes 2 a tic through the thing', () => {
    const world = ceilingWorld(16);
    const mo = victim(world, 12);
    evDoCeiling(world, TAG, 'fastCrushAndRaise');
    for (let i = 0; i < 3; i++) tic(world); // 14, 12, 10
    expect(units(room(world).ceilingheight)).toBe(10);
    expect(ceilings(world)[0]!.speed).toBe(CEILSPEED * 2);
    expect(mo.health).toBe(100); // leveltime 2 was the first squeeze: 2 & 3 isn't 0
    tic(world); // leveltime 3: 8, still squeezing; 3 & 3 isn't 0 either
    expect(mo.health).toBe(100);
    tic(world); // leveltime 4: the last step (pastdest), blocked: it bites twice
    expect(mo.health).toBe(80);
    expect(ceilings(world)[0]!.direction).toBe(1);
  });
});

describe('stopping and restarting crushers (EV_CeilingCrushStop, P_ActivateInStasisCeiling)', () => {
  it('a stop line freezes every moving ceiling with its tag where it is, remembering its direction', () => {
    const world = ceilingWorld(72);
    evDoCeiling(world, TAG, 'crushAndRaise');
    const [ceiling] = ceilings(world);
    for (let i = 0; i < 4; i++) tic(world);
    expect(evCeilingCrushStop(world, TAG)).toBe(true);
    expect(ceiling).toMatchObject({ direction: 0, olddirection: -1 });
    for (let i = 0; i < 10; i++) tic(world);
    expect(units(room(world).ceilingheight)).toBe(68); // still
    expect(room(world).specialdata).toBe(ceiling); // and the sector stays busy
  });

  it('says false when there’s nothing to stop: no ceiling with the tag, or already stopped', () => {
    const world = ceilingWorld(72);
    expect(evCeilingCrushStop(world, TAG)).toBe(false);
    evDoCeiling(world, TAG, 'crushAndRaise');
    evCeilingCrushStop(world, TAG);
    expect(evCeilingCrushStop(world, TAG)).toBe(false);
    expect(ceilings(world)[0]!.olddirection).toBe(-1); // not overwritten with 0
  });

  it('a crush-and-raise line restarts a stopped crusher where it left off, instead of starting a new one', () => {
    const world = ceilingWorld(72);
    evDoCeiling(world, TAG, 'crushAndRaise');
    const [ceiling] = ceilings(world);
    tic(world);
    evCeilingCrushStop(world, TAG);
    // The sector is still busy, so no new ceiling starts: EV_DoCeiling says false. The old one goes on.
    expect(evDoCeiling(world, TAG, 'fastCrushAndRaise')).toBe(false);
    expect(ceilings(world)).toEqual([ceiling]);
    expect(ceiling).toMatchObject({ direction: -1, type: 'crushAndRaise', speed: CEILSPEED });
    tic(world);
    expect(units(room(world).ceilingheight)).toBe(70);
  });

  it('only the crush-and-raise types restart crushers; other ceiling lines leave them stopped', () => {
    const world = ceilingWorld(72);
    evDoCeiling(world, TAG, 'crushAndRaise');
    evCeilingCrushStop(world, TAG);
    evDoCeiling(world, TAG, 'lowerToFloor');
    expect(ceilings(world)[0]!.direction).toBe(0);
    activateInStasisCeiling(world, { tag: 6 }); // another tag: not this one
    expect(ceilings(world)[0]!.direction).toBe(0);
    activateInStasisCeiling(world, TAG);
    expect(ceilings(world)[0]!.direction).toBe(-1);
  });

  it('VANILLA QUIRK: a stop line also freezes a plain lowerToFloor ceiling, and nothing can restart that but a crusher line', () => {
    const world = ceilingWorld(72);
    evDoCeiling(world, TAG, 'lowerToFloor');
    expect(evCeilingCrushStop(world, TAG)).toBe(true);
    expect(ceilings(world)[0]!.direction).toBe(0);
  });

  it('crushes through a stop and a restart (printed: ceiling height and health per tic)', () => {
    const world = ceilingWorld(16);
    const mo = victim(world, 12);
    evDoCeiling(world, TAG, 'crushAndRaise');
    const [ceiling] = ceilings(world);
    const rows = ['leveltime  ceiling  dir  health  event'];
    const health: number[] = [];
    for (let i = 0; i < 24; i++) {
      const leveltime = world.leveltime;
      let event = '';
      if (leveltime === 10) {
        evCeilingCrushStop(world, TAG);
        event = 'stop line (57)';
      } else if (leveltime === 18) {
        evDoCeiling(world, TAG, 'crushAndRaise');
        event = 'crush line (25) again: restart';
      }
      tic(world);
      health.push(mo.health);
      rows.push(
        `${String(leveltime).padStart(9)}  ${units(room(world).ceilingheight).toFixed(3).padStart(7)}  ${String(ceiling!.direction).padStart(3)}  ${String(mo.health).padStart(6)}  ${event}`,
      );
    }
    console.log(`crushAndRaise over a 12-tall thing, stopped at leveltime 10, restarted at 18:\n${rows.join('\n')}`);

    // Stopped, it doesn't bite: leveltime 12 and 16 pass with no damage.
    expect(health.slice(10, 18)).toEqual(Array(8).fill(80));
    expect(units(room(world).ceilingheight)).toBeLessThan(10.25);
    // Restarted, it bites again on 20.
    expect(health[20]).toBe(70);
  });
});

describe('the ceilings’ sounds', () => {
  function heard(type: CeilingType, tics: number, ceiling = 72): string[] {
    const world = ceilingWorld(ceiling);
    evDoCeiling(world, TAG, type);
    const out: string[] = [];
    for (let n = 1; n <= tics; n++) {
      tic(world);
      for (const { sfx, origin } of world.sounds.splice(0)) {
        expect(origin).toBe(room(world).soundorg);
        out.push(`${n} ${sfx}`);
      }
    }
    return out;
  }

  it('grind every 8 tics while they move', () => {
    expect(heard('crushAndRaise', 33)).toEqual(['1 stnmov', '9 stnmov', '17 stnmov', '25 stnmov', '33 stnmov']);
    expect(heard('lowerToFloor', 100, 16)).toEqual(['1 stnmov', '9 stnmov', '17 stnmov']); // and no clunk at the end
    expect(heard('raiseToHighest', 17)).toEqual(['1 stnmov', '9 stnmov', '17 stnmov']);
  });

  it('the silent crusher only clunks at each end', () => {
    // 72 down to 8 at 1 a tic, plus one to notice; the same back up.
    expect(heard('silentCrushAndRaise', 140)).toEqual(['65 pstop', '130 pstop']);
  });
});

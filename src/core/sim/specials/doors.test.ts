import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import type { MapSpec } from '../../../../test/helpers/mapBuilder';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { placePlayer } from '../player';
import { newWorld, spawnMapThings, type World } from '../spawn';
import { evDoDoor, evVerticalDoor, spawnDoorCloseIn30, spawnDoorRaiseIn5Mins, VDOORSPEED, VDOORWAIT, VerticalDoor } from './doors';

/** The door map with its things spawned (the player in the west room), ready to tick. */
function doorWorld(spec: MapSpec = doorMap()): World {
  const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01'), sk_medium, new Random());
  spawnMapThings(world);
  return world;
}

const doorSector = (world: World) => world.level.sectors[DOOR_SECTOR.door]!;
const doors = (world: World): VerticalDoor[] => [...world.thinkers].filter((t): t is VerticalDoor => t instanceof VerticalDoor);
const units = (fixed: number): number => fixed / FRACUNIT;

describe('evVerticalDoor (EV_VerticalDoor): a door used directly', () => {
  it('starts a door thinker on the sector behind the line, heading for 4 below the lowest ceiling around', () => {
    const world = doorWorld();
    const player = world.players[0]!;
    evVerticalDoor(world, world.level.lines[DOOR_LINE.westFace]!, player.mo);
    const [door, ...more] = doors(world);
    expect(more).toEqual([]);
    expect(door).toMatchObject({ sector: doorSector(world), type: 'normal', direction: 1, speed: VDOORSPEED, topwait: VDOORWAIT });
    expect(units(door!.topheight)).toBe(112 - 4);
    expect(doorSector(world).specialdata).toBe(door);
  });

  it('opens, waits 150 tics, closes, then removes itself (printed: ceiling height per tic)', () => {
    const world = doorWorld();
    evVerticalDoor(world, world.level.lines[DOOR_LINE.westFace]!, world.players[0]!.mo);
    const rows: string[] = [];
    let tic = 0;
    let last = '';
    while (doorSector(world).specialdata && tic < 400) {
      world.thinkers.run();
      tic++;
      const door = doors(world)[0];
      const row = door ? `${door.direction === 1 ? 'up' : door.direction === 0 ? 'wait' : 'down'}` : 'done';
      const line = `tic ${String(tic).padStart(3)}  ceiling ${String(units(doorSector(world).ceilingheight)).padStart(3)}  ${row}${door?.direction === 0 ? ` (${door.topcountdown} left)` : ''}`;
      if (row !== last || tic % 18 === 0 || !door) rows.push(line);
      last = row;
    }
    console.log(rows.join('\n'));
    // 108 units at 2 a tic is 54 tics, and the 55th notices it's there (pastdest:
    // 108 + 2 overshoots) and starts the wait. 150 waiting, then the same down.
    expect(tic).toBe(55 + 150 + 55);
    expect(doorSector(world).ceilingheight).toBe(0);
    expect(doors(world)).toEqual([]);
  });

  it('used again while closing, goes back up; used while open, starts closing at once', () => {
    const world = doorWorld();
    const line = world.level.lines[DOOR_LINE.westFace]!;
    const mo = world.players[0]!.mo;
    evVerticalDoor(world, line, mo);
    const door = doors(world)[0]!;
    for (let i = 0; i < 10; i++) world.thinkers.run();
    evVerticalDoor(world, line, mo); // going up: closes now
    expect(door.direction).toBe(-1);
    evVerticalDoor(world, line, mo); // going down: back up
    expect(door.direction).toBe(1);
    expect(doors(world)).toEqual([door]); // the same thinker, no new one
  });

  it('special 31 opens and stays open, and is used up', () => {
    const world = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special: 31 } }));
    const line = world.level.lines[DOOR_LINE.westFace]!;
    evVerticalDoor(world, line, world.players[0]!.mo);
    expect(line.special).toBe(0);
    for (let i = 0; i < 300; i++) world.thinkers.run();
    expect(units(doorSector(world).ceilingheight)).toBe(108);
    expect(doorSector(world).specialdata).toBeNull();
    expect(doors(world)).toEqual([]);
  });

  it('special 117, the blazing door, moves four times as fast', () => {
    const world = doorWorld(doorMap({ [DOOR_LINE.westFace]: { special: 117 } }));
    evVerticalDoor(world, world.level.lines[DOOR_LINE.westFace]!, world.players[0]!.mo);
    expect(doors(world)[0]).toMatchObject({ type: 'blazeRaise', speed: 4 * VDOORSPEED });
    for (let i = 0; i < 13; i++) world.thinkers.run();
    expect(units(doorSector(world).ceilingheight)).toBe(104); // 13 × 8
    world.thinkers.run();
    expect(doors(world)[0]!.direction).toBe(0); // 108: waiting
  });
});

describe('blocked doors', () => {
  it('a door closing on the player goes back up, and the ceiling never cuts into them', () => {
    const world = doorWorld();
    const player = world.players[0]!;
    evVerticalDoor(world, world.level.lines[DOOR_LINE.westFace]!, player.mo);
    for (let i = 0; i < 54 + 150; i++) world.thinkers.run(); // open, waited: about to come down
    placePlayer(world.level, player, toFixed(136), toFixed(64), 0); // stand in the doorway
    let lowest = doorSector(world).ceilingheight;
    let reversed = false;
    for (let i = 0; i < 60; i++) {
      world.thinkers.run();
      lowest = Math.min(lowest, doorSector(world).ceilingheight);
      if (doors(world)[0]!.direction === 1) reversed = true;
    }
    expect(reversed).toBe(true);
    expect(units(lowest)).toBeGreaterThanOrEqual(56); // the player's height
    expect(player.mo.ceilingz - player.mo.floorz).toBeGreaterThanOrEqual(player.mo.height);
  });
});

describe('evDoDoor (EV_DoDoor): doors started by tag', () => {
  it('starts a door in every tagged sector that isn’t already moving; false if none started', () => {
    const world = doorWorld(doorMap({ [DOOR_LINE.westWall]: { special: 103, tag: 5 } }));
    const sw = world.level.lines[DOOR_LINE.westWall]!;
    expect(evDoDoor(world, sw, 'open')).toBe(true);
    expect(doors(world)).toHaveLength(1);
    expect(doors(world)[0]).toMatchObject({ sector: doorSector(world), type: 'open', direction: 1 });
    expect(evDoDoor(world, sw, 'open')).toBe(false); // already moving
    expect(doors(world)).toHaveLength(1);
  });

  it('close starts going down at once; blazeClose four times as fast', () => {
    const world = doorWorld();
    doorSector(world).ceilingheight = toFixed(108);
    const sw = { ...world.level.lines[DOOR_LINE.westWall]!, tag: 5 };
    evDoDoor(world, sw, 'blazeClose');
    expect(doors(world)[0]).toMatchObject({ direction: -1, speed: 4 * VDOORSPEED });
    for (let i = 0; i < 14; i++) world.thinkers.run();
    expect(doorSector(world).ceilingheight).toBe(0);
    expect(doors(world)).toEqual([]); // closed and gone
  });
});

describe('timed doors', () => {
  /** Runs `n` tics of thinkers. */
  const run = (world: World, n: number) => {
    for (let i = 0; i < n; i++) world.thinkers.run();
  };

  it('sector 10 (P_SpawnDoorCloseIn30): an open door waits 30 seconds (1050 tics), then closes and is done', () => {
    const world = doorWorld();
    const sec = doorSector(world);
    sec.ceilingheight = toFixed(108); // the mapper built it open
    sec.special = 10;
    spawnDoorCloseIn30(world, sec);
    expect(sec.special).toBe(0);
    const [door] = doors(world);
    expect(door).toMatchObject({ type: 'normal', direction: 0, topcountdown: 30 * 35, speed: VDOORSPEED });
    expect(sec.specialdata).toBe(door);

    run(world, 1049);
    expect(door!.direction).toBe(0);
    expect(units(sec.ceilingheight)).toBe(108);
    run(world, 1); // the 1050th tic: the wait is over, it turns to go down (no move yet)
    expect(door!.direction).toBe(-1);
    run(world, 55); // 108 units at 2 a tic, and the tic that finds it there
    expect(sec.ceilingheight).toBe(0);
    expect(doors(world)).toEqual([]);
    expect(sec.specialdata).toBeNull();
  });

  it('sector 14 (P_SpawnDoorRaiseIn5Mins): a closed door waits 5 minutes (10500 tics), then opens, waits and closes like a normal door', () => {
    const world = doorWorld();
    const sec = doorSector(world);
    sec.special = 14;
    spawnDoorRaiseIn5Mins(world, sec);
    expect(sec.special).toBe(0);
    const [door] = doors(world);
    expect(door).toMatchObject({ type: 'raiseIn5Mins', direction: 2, topcountdown: 5 * 60 * 35, topwait: VDOORWAIT });
    expect(units(door!.topheight)).toBe(108);

    run(world, 10499);
    expect(door!.direction).toBe(2);
    expect(sec.ceilingheight).toBe(0);
    run(world, 1);
    expect(door).toMatchObject({ type: 'normal', direction: 1 }); // from here on, an ordinary door
    run(world, 55);
    expect(door).toMatchObject({ direction: 0, topcountdown: VDOORWAIT });
    expect(units(sec.ceilingheight)).toBe(108);
    run(world, 150 + 55);
    expect(sec.ceilingheight).toBe(0);
    expect(doors(world)).toEqual([]);
  });

  it('close30ThenOpen (lines 16, 76): closes, stays shut 30 seconds, then reopens to where it was and is done', () => {
    const world = doorWorld();
    const sec = doorSector(world);
    sec.ceilingheight = toFixed(100); // open, though not all the way
    const line = { ...world.level.lines[DOOR_LINE.westWall]!, tag: 5 };
    expect(evDoDoor(world, line, 'close30ThenOpen')).toBe(true);
    const [door] = doors(world);
    expect(door).toMatchObject({ type: 'close30ThenOpen', direction: -1 });
    expect(units(door!.topheight)).toBe(100); // its own ceiling, not the lowest around

    run(world, 51); // 100 at 2 a tic, and the tic that finds it shut
    expect(sec.ceilingheight).toBe(0);
    expect(door).toMatchObject({ direction: 0, topcountdown: 30 * 35 });
    run(world, 1050);
    expect(door!.direction).toBe(1);
    run(world, 51);
    expect(units(sec.ceilingheight)).toBe(100);
    expect(doors(world)).toEqual([]);
    expect(sec.specialdata).toBeNull();
  });
});

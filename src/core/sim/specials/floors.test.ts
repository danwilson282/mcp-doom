import { describe, expect, it } from '@jest/globals';
import { DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { DONUT, donutMap } from '../../../../test/helpers/donutMap';
import { mapLumps, type MapSectorSpec } from '../../../../test/helpers/mapBuilder';
import { rowBoundary, rowMap } from '../../../../test/helpers/rowMap';
import { thingAt } from '../../../../test/helpers/thingAt';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import type { Line, Sector } from '../../map/types';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { states } from '../info';
import { MF_DROPOFF, MF_SHOOTABLE, MF_SOLID } from '../mobjFlags';
import { newWorld, type World } from '../spawn';
import { evBuildStairs, evDoDonut, evDoFloor, FloorMove, FLOORSPEED, type FloorType } from './floors';

/** The rooms of a `rowMap` world; tag 1 marks the sectors the floor line moves. */
function rowWorld(rooms: readonly MapSectorSpec[]): World {
  return newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', rowMap(rooms)))), 'MAP01'), sk_medium, new Random());
}

/** West room, the tagged middle room, east room: floors as given, ceilings 256 unless set. */
function threeRooms(west: number, middle: number, east: number, middleRoom: Partial<MapSectorSpec> = {}): World {
  return rowWorld([
    { floor: west, ceiling: 256, floorpic: 'FLOOR_W', special: 7 },
    { floor: middle, ceiling: 256, floorpic: 'FLOOR_M', tag: 1, ...middleRoom },
    { floor: east, ceiling: 256, floorpic: 'FLOOR_E', special: 9 },
  ]);
}

const middle = (world: World): Sector => world.level.sectors[1]!;
const floors = (world: World): FloorMove[] => [...world.thinkers].filter((t): t is FloorMove => t instanceof FloorMove);
const units = (fixed: number): number => fixed / FRACUNIT;
/** A switch tagged 1, on the boundary west of the middle room: its front is the west room. */
const switchLine = (world: World): Line => Object.assign(world.level.lines[rowBoundary(3, 0)]!, { tag: 1 });

/** Starts `type` on the middle room and returns the one floor mover it made. */
function start(world: World, type: FloorType): FloorMove {
  expect(evDoFloor(world, switchLine(world), type)).toBe(true);
  const [floor, ...more] = floors(world);
  expect(more).toEqual([]);
  return floor!;
}

describe('evDoFloor (EV_DoFloor): where each floor goes', () => {
  const cases: [FloorType, [number, number, number], { dest: number; speed: number; direction: 1 | -1 }][] = [
    // Down to the highest floor around (here 8), at 1 unit a tic.
    ['lowerFloor', [-16, 64, 8], { dest: 8, speed: 1, direction: -1 }],
    // Down to the lowest floor around, its own included.
    ['lowerFloorToLowest', [-16, 64, 8], { dest: -16, speed: 1, direction: -1 }],
    // Down to 8 above the highest floor around, four times as fast.
    ['turboLower', [-16, 64, 8], { dest: 16, speed: 4, direction: -1 }],
    // Up to the lowest ceiling around (west 128), never above its own.
    ['raiseFloor', [0, 0, 0], { dest: 128, speed: 1, direction: 1 }],
    // Up to the next floor up from where it is: 16, not 48.
    ['raiseFloorToNearest', [48, 0, 16], { dest: 16, speed: 1, direction: 1 }],
    ['raiseFloorTurbo', [48, 0, 16], { dest: 16, speed: 4, direction: 1 }],
    // Up by a fixed amount.
    ['raiseFloor24', [0, 0, 0], { dest: 24, speed: 1, direction: 1 }],
    ['raiseFloor512', [0, 0, 0], { dest: 512, speed: 1, direction: 1 }],
    ['raiseFloor24AndChange', [0, 0, 0], { dest: 24, speed: 1, direction: 1 }],
    // Down to the lowest floor around, taking its flat on arrival.
    ['lowerAndChange', [-16, 64, 8], { dest: -16, speed: 1, direction: -1 }],
  ];

  it.each(cases)('%s: rooms %j → %j', (type, [w, m, e], { dest, speed, direction }) => {
    const world = threeRooms(w, m, e);
    world.level.sectors[0]!.ceilingheight = toFixed(128);
    const floor = start(world, type);
    expect(units(floor.floordestheight)).toBe(dest);
    expect(floor.speed).toBe(speed * FLOORSPEED);
    expect(floor).toMatchObject({ sector: middle(world), direction, type, crush: false });
    expect(middle(world).specialdata).toBe(floor);
  });

  it('turboLower stops at the highest floor itself when that is where it already is', () => {
    const floor = start(threeRooms(-16, 8, 8), 'turboLower');
    expect(units(floor.floordestheight)).toBe(8);
  });

  it('raiseFloor stops at its own ceiling when the ceilings around are higher', () => {
    const floor = start(threeRooms(0, 0, 0, { ceiling: 96 }), 'raiseFloor');
    expect(units(floor.floordestheight)).toBe(96);
  });

  it('skips a sector that is already moving, and says so', () => {
    const world = threeRooms(-16, 64, 8);
    start(world, 'lowerFloor');
    expect(evDoFloor(world, switchLine(world), 'lowerFloor')).toBe(false);
    expect(floors(world)).toHaveLength(1);
  });
});

describe('FloorMove (T_MoveFloor)', () => {
  it('moves the floor a step a tic, then lets go of the sector and leaves (printed)', () => {
    const world = threeRooms(-16, 16, 8);
    start(world, 'lowerFloor');
    const rows: string[] = [];
    for (let tic = 1; tic <= 10; tic++) {
      world.thinkers.run();
      const busy = middle(world).specialdata ? 'moving' : 'done';
      rows.push(`tic ${String(tic).padStart(2)}  floor ${String(units(middle(world).floorheight)).padStart(3)}  ${busy}`);
    }
    console.log(`lowerFloor from 16 to the highest floor around (8), 1 unit a tic:\n${rows.join('\n')}`);
    expect(rows).toEqual([
      'tic  1  floor  15  moving',
      'tic  2  floor  14  moving',
      'tic  3  floor  13  moving',
      'tic  4  floor  12  moving',
      'tic  5  floor  11  moving',
      'tic  6  floor  10  moving',
      'tic  7  floor   9  moving',
      'tic  8  floor   8  moving',
      'tic  9  floor   8  done',
      'tic 10  floor   8  done',
    ]);
    expect(floors(world)).toEqual([]);
  });

  it('VANILLA QUIRK: a "lower" floor whose highest neighbour is above it jumps up there in one tic', () => {
    const world = threeRooms(-16, 0, 40);
    start(world, 'lowerFloor');
    world.thinkers.run();
    expect(units(middle(world).floorheight)).toBe(40);
    expect(floors(world)).toEqual([]);
  });

  it('lowerAndChange takes the flat and special of the neighbour it lands level with', () => {
    const world = threeRooms(-16, 64, 8);
    start(world, 'lowerAndChange');
    // 80 units at 1 a tic; like the table above, the 81st tic notices it's there.
    for (let tic = 0; tic < 80; tic++) world.thinkers.run();
    expect(units(middle(world).floorheight)).toBe(-16);
    expect(middle(world)).toMatchObject({ floorpic: 'FLOOR_M', special: 0 }); // not yet
    world.thinkers.run();
    expect(units(middle(world).floorheight)).toBe(-16);
    expect(middle(world)).toMatchObject({ floorpic: 'FLOOR_W', special: 7 });
  });

  it('raiseFloor24AndChange takes the switch side’s flat and special at once', () => {
    const world = threeRooms(0, 0, 0);
    start(world, 'raiseFloor24AndChange'); // the line's front is the west room
    expect(middle(world)).toMatchObject({ floorpic: 'FLOOR_W', special: 7 });
  });

  it('raiseFloorCrush: up to 8 below the lowest ceiling around, crushing', () => {
    const world = threeRooms(0, 0, 0);
    world.level.sectors[0]!.ceilingheight = toFixed(128);
    const floor = start(world, 'raiseFloorCrush');
    expect(units(floor.floordestheight)).toBe(120);
    expect(floor).toMatchObject({ speed: FLOORSPEED, direction: 1, crush: true });
  });

  it('raiseFloorCrush keeps rising through a thing, biting every 4th tic, until the corpse is gibs', () => {
    // The door map's middle sector (tag 5), ceiling 72: it rises to 64.
    const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
    const sector = world.level.sectors[DOOR_SECTOR.door]!;
    sector.ceilingheight = toFixed(72);
    const mo = thingAt(world.level, 136, 64, { ceiling: 72, flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF }); // 56 tall, 100 health
    evDoFloor(world, { tag: 5, frontsector: sector }, 'raiseFloorCrush');
    const tic = (): void => {
      world.thinkers.run();
      world.leveltime++;
    };
    for (let i = 0; i < 16; i++) tic(); // up to 16: 16 + 56 = 72 still fits
    expect([units(sector.floorheight), mo.health]).toEqual([16, 100]);
    tic(); // leveltime 16: 17, squeezed: a bite, and it doesn't stop
    expect([units(sector.floorheight), mo.health]).toEqual([17, 90]);
    for (let i = 0; i < 60; i++) tic();
    expect(units(sector.floorheight)).toBe(64);
    expect(floors(world)).toEqual([]);
    expect(mo.health).toBeLessThanOrEqual(0);
    expect(states[mo.state]!.name).toBe('S_GIBS');
  });

  it('a raising floor that a thing blocks waits there, without giving up or turning back', () => {
    // The door map's 16-wide middle sector (tag 5), ceiling 64: a 56-tall
    // thing standing in it leaves room for the floor to rise only 8.
    const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
    const sector = world.level.sectors[DOOR_SECTOR.door]!;
    sector.ceilingheight = toFixed(64);
    thingAt(world.level, 136, 64, { ceiling: 64, flags: MF_SOLID | MF_SHOOTABLE | MF_DROPOFF });
    expect(evDoFloor(world, { tag: 5, frontsector: sector }, 'raiseFloor24')).toBe(true);
    const floor = floors(world)[0]!;
    for (let tic = 0; tic < 30; tic++) world.thinkers.run();
    expect(units(sector.floorheight)).toBe(8);
    expect(floors(world)).toEqual([floor]);
    expect(floor.direction).toBe(1);
  });
});

describe('evBuildStairs (EV_BuildStairs)', () => {
  /** A row of rooms at floor 0, ceiling 256, with these flats; room 0 tagged 1. */
  const stairsWorld = (flats: readonly string[]): World =>
    rowWorld(flats.map((floorpic, i) => ({ floor: 0, ceiling: 256, floorpic, tag: i === 0 ? 1 : 0 })));
  const dests = (world: World): number[] => floors(world).map((f) => units(f.floordestheight));
  const TAG1 = (world: World) => ({ tag: 1, frontsector: world.level.sectors[0]! });

  it('climbs room to room while the flat matches, each step 8 higher, at a quarter unit a tic', () => {
    const world = stairsWorld(['STEP', 'STEP', 'STEP', 'OTHER', 'STEP']);
    expect(evBuildStairs(world, TAG1(world), 'build8')).toBe(true);
    // The fourth room has another flat: the run stops there, and never reaches the fifth.
    expect(dests(world)).toEqual([8, 16, 24]);
    expect(floors(world).map((f) => f.sector)).toEqual(world.level.sectors.slice(0, 3));
    expect(floors(world).every((f) => f.speed === FLOORSPEED / 4 && f.direction === 1)).toBe(true);
  });

  it('turbo16: steps of 16, at 4 units a tic', () => {
    const world = stairsWorld(['STEP', 'STEP']);
    evBuildStairs(world, TAG1(world), 'turbo16');
    expect(dests(world)).toEqual([16, 32]);
    expect(floors(world)[0]!.speed).toBe(FLOORSPEED * 4);
  });

  it('steps only through lines whose front is the current step: the run goes one way', () => {
    // Tag the middle room instead: the room west of it is behind a line it's the *back* of.
    const world = rowWorld(['STEP', 'STEP', 'STEP'].map((floorpic, i) => ({ floor: 0, ceiling: 256, floorpic, tag: i === 1 ? 1 : 0 })));
    evBuildStairs(world, TAG1(world), 'build8');
    expect(floors(world).map((f) => f.sector)).toEqual(world.level.sectors.slice(1, 3));
  });

  it('VANILLA QUIRK: a busy step still adds its height, so another way on starts a step too high', () => {
    // Room 0 leads to busy room 1, and (rewired) also to room 2.
    const world = stairsWorld(['STEP', 'STEP', 'STEP']);
    const [room0, room1, room2] = world.level.sectors;
    room1!.specialdata = new FloorMove(world, room1!, 'lowerFloor');
    const second = world.level.lines[rowBoundary(3, 1)]!; // room 1 → room 2, made room 0 → room 2
    second.frontsector = room0!;
    room0!.lines.push(second);
    evBuildStairs(world, TAG1(world), 'build8');
    // Room 1 is skipped but its step (16) counted, so room 2 gets 24, not 16.
    expect(floors(world).map((f) => [f.sector, units(f.floordestheight)])).toEqual([
      [room0, 8],
      [room2, 24],
    ]);
  });

  it('a busy step with no other way on ends the run', () => {
    const world = stairsWorld(['STEP', 'STEP', 'STEP']);
    world.level.sectors[1]!.specialdata = new FloorMove(world, world.level.sectors[1]!, 'lowerFloor');
    evBuildStairs(world, TAG1(world), 'build8');
    expect(dests(world)).toEqual([8]);
  });

  it('builds as the floors rise: the first step finishes first (printed)', () => {
    const world = stairsWorld(['STEP', 'STEP', 'STEP']);
    evBuildStairs(world, TAG1(world), 'turbo16');
    const rows: string[] = [];
    for (let tic = 1; tic <= 13; tic++) {
      world.thinkers.run();
      const heights = world.level.sectors.map((s) => String(units(s.floorheight)).padStart(2));
      rows.push(`tic ${String(tic).padStart(2)}  ${heights.join('  ')}`);
    }
    console.log(`turbo16 stairs, three rooms (floor heights):\n${rows.join('\n')}`);
    expect(rows[3]).toBe('tic  4  16  16  16'); // all at 4 a tic so far
    expect(rows[7]).toBe('tic  8  16  32  32');
    expect(rows[12]).toBe('tic 13  16  32  48');
    expect(floors(world)).toEqual([]);
  });

  it('VANILLA QUIRK: the tag search carries on from the last step, skipping tagged sectors before it', () => {
    // Rooms 0 (STEP) and 1 (OTHER) are tagged; room 2 is STEP. Rewire the
    // line east of room 0 to lead into room 2, so the run jumps from
    // sector 0 to sector 2, over sector 1.
    const world = rowWorld(['STEP', 'OTHER', 'STEP'].map((floorpic, i) => ({ floor: 0, ceiling: 256, floorpic, tag: i < 2 ? 1 : 0 })));
    const [room0, room1, room2] = world.level.sectors;
    const line = world.level.lines[rowBoundary(3, 0)]!;
    line.backsector = room2!;
    room2!.lines.push(line);
    evBuildStairs(world, TAG1(world), 'build8');
    // The search resumes after sector 2, the run's last step: room 1, tagged
    // and idle, never starts its own run.
    expect(floors(world).map((f) => [f.sector, units(f.floordestheight)])).toEqual([
      [room0, 8],
      [room2, 16],
    ]);
    expect(room1!.specialdata).toBeNull();
  });
});

describe('raiseToTexture (EV_DoFloor): up by the shortest lower texture', () => {
  /** Texture heights for these tests, as `Textures#heightOf` would give them (fixed). "-" is AASHITTY's 64. */
  const HEIGHTS: Record<string, number> = { '-': 64, STEP16: 16, STEP24: 24, TALL128: 128, TINY8: 8 };
  const heights = (name: string): number => {
    const h = HEIGHTS[name];
    if (h === undefined) throw new Error(`textures: "${name}" not found`);
    return h * FRACUNIT;
  };

  /** The middle room at floor 0; its two boundaries' sides get these lower textures (front, back). */
  function textured(west: [string, string], east: [string, string]): World {
    const world = threeRooms(0, 0, 0);
    world.textureheight = heights;
    const { lines, sides } = world.level;
    const [w, e] = [lines[rowBoundary(3, 0)]!, lines[rowBoundary(3, 1)]!];
    sides[w.sidenum[0]]!.bottomtexture = west[0];
    sides[w.sidenum[1]]!.bottomtexture = west[1];
    sides[e.sidenum[0]]!.bottomtexture = east[0];
    sides[e.sidenum[1]]!.bottomtexture = east[1];
    // A one-sided wall of the middle room: never looked at, however short.
    sides[lines[2]!.sidenum[0]]!.bottomtexture = 'TINY8';
    return world;
  }

  it('looks at both sides of every two-sided line, and rises by the shortest: 16', () => {
    const world = textured(['TALL128', 'STEP24'], ['STEP16', 'TALL128']);
    const floor = start(world, 'raiseToTexture');
    expect(floor).toMatchObject({ direction: 1, speed: FLOORSPEED });
    expect(units(floor.floordestheight)).toBe(16);
  });

  it('VANILLA QUIRK: a side with no lower texture ("-") counts as texture 0, 64 tall', () => {
    const world = textured(['-', '-'], ['TALL128', 'TALL128']);
    expect(units(start(world, 'raiseToTexture').floordestheight)).toBe(64);
  });

  it('needs the wall textures: a world without them can\'t measure', () => {
    const world = threeRooms(0, 0, 0);
    expect(() => evDoFloor(world, switchLine(world), 'raiseToTexture')).toThrow(/wall textures/);
  });
});

describe('evDoDonut (EV_DoDonut)', () => {
  const donutWorld = (): World => newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', donutMap()))), 'MAP01'), sk_medium, new Random());
  const sector = (world: World, n: number): Sector => world.level.sectors[n]!;
  const TAG1 = { tag: 1 };

  it('lowers the hole and raises the ring, both to the outer room\'s floor, at half speed', () => {
    const world = donutWorld();
    expect(evDoDonut(world, TAG1)).toBe(true);
    const ring = sector(world, DONUT.ring).specialdata;
    const hole = sector(world, DONUT.hole).specialdata;
    expect(ring).toBeInstanceOf(FloorMove);
    expect(hole).toBeInstanceOf(FloorMove);
    expect(ring).toMatchObject({ type: 'donutRaise', direction: 1, speed: FLOORSPEED / 2, floordestheight: 0, texture: 'FLOOR_O', newspecial: 0 });
    expect(hole).toMatchObject({ type: 'lowerFloor', direction: -1, speed: FLOORSPEED / 2, floordestheight: 0 });
    expect(floors(world)).toHaveLength(2);
  });

  it('on arrival the ring takes the outer room\'s flat, and loses its special (the slime is gone)', () => {
    const world = donutWorld();
    evDoDonut(world, TAG1);
    for (let i = 0; i < 200; i++) world.thinkers.run();
    expect(floors(world)).toEqual([]);
    expect(sector(world, DONUT.hole)).toMatchObject({ floorheight: 0, floorpic: 'FLOOR_H', specialdata: null });
    expect(sector(world, DONUT.ring)).toMatchObject({ floorheight: 0, floorpic: 'FLOOR_O', special: 0, specialdata: null });
  });

  it('skips a hole that is already moving, and says so', () => {
    const world = donutWorld();
    evDoDonut(world, TAG1);
    expect(evDoDonut(world, TAG1)).toBe(false);
    expect(floors(world)).toHaveLength(2);
  });

  it('VANILLA QUIRK: it never checks whether the ring is busy: a second mover takes it over', () => {
    const world = donutWorld();
    const busy = new FloorMove(world, sector(world, DONUT.ring), 'raiseFloor');
    sector(world, DONUT.ring).specialdata = busy;
    evDoDonut(world, TAG1);
    expect(sector(world, DONUT.ring).specialdata).not.toBe(busy);
  });
});

describe('the floors’ sounds', () => {
  it('grind every 8 tics, and clunk when they arrive', () => {
    const world = threeRooms(0, 20, 0);
    start(world, 'lowerFloor');
    const heard: string[] = [];
    for (let tic = 1; tic <= 40; tic++) {
      world.thinkers.run();
      world.leveltime++;
      for (const { sfx, origin } of world.sounds.splice(0)) {
        expect(origin).toBe(middle(world).soundorg);
        heard.push(`${tic} ${sfx}`);
      }
    }
    expect(heard).toEqual(['1 stnmov', '9 stnmov', '17 stnmov', '21 pstop']);
  });
});

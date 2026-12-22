import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { rowBoundary, rowBsp, rowMap } from '../../../test/helpers/rowMap';
import { thingAt } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { type Level, loadLevel } from '../map/Level';
import { ML_BLOCKING } from '../map/types';
import { toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { Wad } from '../wad/Wad';
import { mobjinfo, mobjType } from './info';
import { checkSight, crossSubsector, divlineSide, type SightTrace } from './sight';
import { newWorld, ONFLOORZ, spawnMobj, type World } from './spawn';

function twoRooms(reject: readonly (readonly [number, number])[] = []): World {
  return newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, reject }))), 'MAP01'), sk_medium, new Random());
}

const barrel = (world: World, x: number, y: number) => spawnMobj(world, toFixed(x), toFixed(y), ONFLOORZ, mobjinfo[mobjType('MT_BARREL')]!);

/** A divline through (x, y) heading (dx, dy), all in map units. */
const dl = (x: number, y: number, dx: number, dy: number) => ({ x: toFixed(x), y: toFixed(y), dx: toFixed(dx), dy: toFixed(dy) });

describe('divlineSide (P_DivlineSide): front 0, back 1, on the line 2', () => {
  it('a sloped line: right of its heading is the front, left the back, on it is 2', () => {
    const line = dl(0, 0, 64, 64); // heading north-east
    expect(divlineSide(toFixed(64), 0, line)).toBe(0); // south-east of it: on its right
    expect(divlineSide(0, toFixed(64), line)).toBe(1); // north-west: on its left
    expect(divlineSide(toFixed(32), toFixed(32), line)).toBe(2);
    expect(divlineSide(toFixed(-500), toFixed(-500), line)).toBe(2); // the infinite line, not just the segment
  });

  it('works in whole units: a point less than a unit off the line still counts as on it', () => {
    const line = dl(0, 0, 64, 64);
    expect(divlineSide(toFixed(32) + 0x8000, toFixed(32), line)).toBe(2);
  });

  it('a vertical line: heading north, east is the front', () => {
    const north = dl(128, 0, 0, 128);
    expect(divlineSide(toFixed(200), toFixed(50), north)).toBe(0);
    expect(divlineSide(toFixed(10), toFixed(50), north)).toBe(1);
    expect(divlineSide(toFixed(128), toFixed(9999), north)).toBe(2);
    // Heading south, it's the other way round.
    const south = dl(128, 0, 0, -128);
    expect(divlineSide(toFixed(200), toFixed(50), south)).toBe(1);
    expect(divlineSide(toFixed(10), toFixed(50), south)).toBe(0);
  });

  it('a horizontal line: heading east, south is the front', () => {
    const east = dl(0, 64, 128, 0);
    expect(divlineSide(toFixed(10), toFixed(0), east)).toBe(0);
    expect(divlineSide(toFixed(10), toFixed(100), east)).toBe(1);
  });

  it("VANILLA QUIRK: a horizontal line asks 'on it?' of x, not y", () => {
    const east = dl(0, 64, 128, 0);
    // Off the line, but x equals the line's y: "on it".
    expect(divlineSide(toFixed(64), toFixed(100), east)).toBe(2);
    // On the line, but x doesn't: a point exactly on it counts as the front.
    expect(divlineSide(toFixed(10), toFixed(64), east)).toBe(0);
  });
});

/** The two-room fixture with its sectors' floors and ceilings changed: west room [0], east room [1]. */
function twoRoomLevel(sectors: readonly { floor: number; ceiling: number }[]): Level {
  return loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, sectors }))), 'MAP01');
}

/**
 * A sight trace from (x1, y1) to (x2, y2), map units, with the eyes at
 * `eye` and the cone's ends at `top` and `bottom` above them (all units),
 * as `checkSight` would set it up.
 */
function trace(x1: number, y1: number, x2: number, y2: number, eye: number, top: number, bottom: number): SightTrace {
  return {
    trace: dl(x1, y1, x2 - x1, y2 - y1),
    t2x: toFixed(x2),
    t2y: toFixed(y2),
    sightzstart: toFixed(eye),
    topslope: toFixed(top),
    bottomslope: toFixed(bottom),
  };
}

/** Subsector 0 of the two-room fixture is the east room: its segs are lines 1, 2, 3 and the middle line 6. */
const EAST = 0;

describe('crossSubsector (P_CrossSubsector): every line of one subsector the trace crosses', () => {
  it('a step up (floor 24): the opening is below the cone, so the trace passes and the slopes stay', () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 128 }, { floor: 24, ceiling: 128 }]);
    // Eyes 42 up in the west room, at an east-room target's head (80) and feet (24).
    const sight = trace(64, 64, 192, 64, 42, 80 - 42, 24 - 42);
    level.validcount++;
    expect(crossSubsector(level, EAST, sight)).toBe(true);
    expect(sight.bottomslope).toBe(toFixed(-18)); // the step's (24 − 42) / ½ = −36 is lower: no change
    expect(sight.topslope).toBe(toFixed(38)); // same ceilings: not even tried
  });

  it('a ledge (floor 100) halfway along lifts the bottom of the cone to (100 − 42) / ½ and shuts it', () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 256 }, { floor: 100, ceiling: 256 }]);
    const sight = trace(64, 64, 192, 64, 42, 156 - 42, 100 - 42);
    level.validcount++;
    expect(crossSubsector(level, EAST, sight)).toBe(false);
    expect(sight.bottomslope).toBe(toFixed(116)); // above the top (114): nothing gets through
  });

  it('a low ceiling halfway along brings the top of the cone down to (opening − eye) / frac', () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 128 }, { floor: 0, ceiling: 72 }]);
    const sight = trace(64, 64, 192, 64, 42, 56 - 42, 0 - 42);
    level.validcount++;
    expect(crossSubsector(level, EAST, sight)).toBe(true);
    expect(sight.topslope).toBe(toFixed(14)); // (72 − 42) / ½ = 60 is higher than the target's head: no change
    const lower = twoRoomLevel([{ floor: 0, ceiling: 128 }, { floor: 0, ceiling: 48 }]);
    const under = trace(64, 64, 192, 64, 42, 56 - 42, 0 - 42);
    lower.validcount++;
    expect(crossSubsector(lower, EAST, under)).toBe(true);
    expect(under.topslope).toBe(toFixed(12)); // (48 − 42) / ½
  });

  it('a closed door (ceiling down on the floor) blocks before any slope is worked out', () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 128 }, { floor: 0, ceiling: 0 }]);
    const sight = trace(64, 64, 192, 64, 42, 1000, -1000);
    level.validcount++;
    expect(crossSubsector(level, EAST, sight)).toBe(false);
    expect(sight.topslope).toBe(toFixed(1000));
  });

  it('a one-sided wall the trace crosses blocks it, whatever the slopes', () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 128 }, { floor: 0, ceiling: 128 }]);
    level.validcount++;
    // Out through the east wall (line 2, x = 256).
    expect(crossSubsector(level, EAST, trace(192, 64, 300, 64, 42, 1000, -1000))).toBe(false);
  });

  it("a line is crossed only if each straddles the other: a trace that stops short of a wall isn't blocked", () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 128 }, { floor: 0, ceiling: 0 }]);
    level.validcount++;
    // The east wall's ends are either side of this trace, but the trace ends before it.
    expect(crossSubsector(level, EAST, trace(192, 64, 240, 64, 42, 1000, -1000))).toBe(true);
    // And this one crosses the closed door's line beyond its end (x = 128 at y = 220): both its ends are on one side of the trace.
    expect(crossSubsector(level, EAST, trace(192, 140, 64, 300, 42, 1000, -1000))).toBe(true);
  });

  it('validcount: a line already tested in this check (from its other subsector) is skipped', () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 256 }, { floor: 100, ceiling: 256 }]);
    level.validcount++;
    expect(crossSubsector(level, EAST, trace(64, 64, 192, 64, 42, 114, 58))).toBe(false);
    // Same check (no bump): the middle line is marked, so the ledge isn't seen again.
    expect(crossSubsector(level, EAST, trace(64, 64, 192, 64, 42, 114, 58))).toBe(true);
    level.validcount++;
    expect(crossSubsector(level, EAST, trace(64, 64, 192, 64, 42, 114, 58))).toBe(false);
  });
});

/**
 * A corridor of rooms west to east, each 64 wide (room i's centre x is
 * 64i + 32), with a real BSP tree. Floor 0 and ceiling 128 unless given.
 */
function corridor(
  rooms: readonly Partial<{ floor: number; ceiling: number }>[],
  opts: { lines?: Parameters<typeof rowMap>[1]; reject?: readonly (readonly [number, number])[] } = {},
): Level {
  const sectors = rooms.map((r) => ({ floor: 0, ceiling: 128, ...r }));
  const spec = { ...rowBsp(rowMap(sectors, opts.lines), rooms.length), reject: opts.reject ?? [] };
  return loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01');
}

/**
 * Room i's middle (x = 64i + 32, y = 40), standing on its floor: a
 * player-sized body (height 56, so eyes 42 up). Not y = 64: see the quirk test.
 */
const inRoom = (level: Level, i: number, z = 0, y = 40) => thingAt(level, 64 * i + 32, y, { z, floor: z, ceiling: 1024 });

describe('checkSight (P_CheckSight): REJECT, then a walk down the BSP between the two', () => {
  it('an open corridor: everyone sees everyone', () => {
    const level = corridor([{}, {}, {}]);
    expect(checkSight(level, inRoom(level, 0), inRoom(level, 2))).toBe(true);
    expect(checkSight(level, inRoom(level, 2), inRoom(level, 0))).toBe(true);
  });

  it('a solid wall between two rooms blocks sight', () => {
    const level = corridor([{}, {}, {}], { lines: { [rowBoundary(3, 1)]: { left: -1, flags: ML_BLOCKING } } });
    const [a, b, c] = [inRoom(level, 0), inRoom(level, 1), inRoom(level, 2)];
    expect(checkSight(level, a, b)).toBe(true); // this side of the wall
    expect(checkSight(level, a, c)).toBe(false);
    expect(checkSight(level, c, a)).toBe(false);
  });

  it('a window (a room with a raised sill and a lowered lintel) lets you see through it', () => {
    // Eyes 42, target 0…56 at the far end. The sill at 40 lifts the bottom of
    // the cone to (40 − 42) / ¾ at the far side of the window; the lintel at 88 is well above.
    const level = corridor([{}, { floor: 40, ceiling: 88 }, {}]);
    expect(checkSight(level, inRoom(level, 0), inRoom(level, 2))).toBe(true);
    expect(checkSight(level, inRoom(level, 2), inRoom(level, 0))).toBe(true);
  });

  it('a raised floor blocks low sight: a sill above eye height hides someone standing beyond it', () => {
    // (48 − 42) / ¼ = 24 at the near edge: above the target's head (56 − 42 = 14).
    const level = corridor([{}, { floor: 48, ceiling: 128 }, {}]);
    expect(checkSight(level, inRoom(level, 0), inRoom(level, 2))).toBe(false);
    expect(checkSight(level, inRoom(level, 2), inRoom(level, 0))).toBe(false);
    // But not someone standing on it, nor someone tall enough to look over it.
    expect(checkSight(level, inRoom(level, 0), inRoom(level, 1, 48))).toBe(true);
    expect(checkSight(level, inRoom(level, 0, 16), inRoom(level, 2))).toBe(true);
  });

  it("VANILLA QUIRK: a due-east trace at y = 64 doesn't see lines whose ends are at x = 64", () => {
    // P_DivlineSide's typo: for a horizontal trace it asks whether x equals
    // the trace's y. Both ends of the boundary at x = 64 are "on" the trace,
    // so it isn't crossed, and the sill above eye height is looked straight through.
    const level = corridor([{}, { floor: 48, ceiling: 128 }, {}]);
    expect(checkSight(level, inRoom(level, 0, 0, 64), inRoom(level, 2, 0, 64))).toBe(true);
    expect(checkSight(level, inRoom(level, 0, 0, 63), inRoom(level, 2, 0, 63))).toBe(false);
  });

  it("a ledge: from below you see what's at its edge, but not what stands back from it", () => {
    const level = twoRoomLevel([{ floor: 0, ceiling: 256 }, { floor: 100, ceiling: 256 }]);
    const below = thingAt(level, 64, 64, { ceiling: 256 });
    const atEdge = thingAt(level, 140, 64, { z: 100, floor: 100, ceiling: 256 });
    const back = thingAt(level, 192, 64, { z: 100, floor: 100, ceiling: 256 });
    expect(checkSight(level, below, atEdge)).toBe(true);
    expect(checkSight(level, below, back)).toBe(false);
    expect(checkSight(level, atEdge, below)).toBe(true);
    expect(checkSight(level, back, below)).toBe(false);
  });

  it('a closed door (a sector with its ceiling on its floor) blocks sight', () => {
    const level = corridor([{}, { floor: 0, ceiling: 0 }, {}]);
    expect(checkSight(level, inRoom(level, 0), inRoom(level, 2))).toBe(false);
  });

  it('REJECT says never: no walk at all, even with nothing in the way', () => {
    const level = corridor([{}, {}, {}], { reject: [[0, 2]] });
    const [a, c] = [inRoom(level, 0), inRoom(level, 2)];
    const before = level.validcount;
    expect(checkSight(level, a, c)).toBe(false);
    expect(level.validcount).toBe(before); // never got as far as the BSP
    expect(checkSight(level, c, a)).toBe(true); // REJECT is a row per looker: only (0, 2) is set
    expect(level.validcount).toBe(before + 1);
  });

  it('a map with no nodes: the walk starts (and ends) at subsector 0', () => {
    const level = corridor([{}]);
    expect(level.nodes).toHaveLength(0);
    expect(checkSight(level, thingAt(level, 16, 32), thingAt(level, 48, 96))).toBe(true);
  });

  it('things never block sight: only lines do', () => {
    const level = corridor([{}, {}, {}]);
    const [a, c] = [inRoom(level, 0), inRoom(level, 2)];
    inRoom(level, 1); // someone standing right between them
    expect(checkSight(level, a, c)).toBe(true);
  });
});

describe('checkSight on the two-room fixture (what the stand-in pinned, still true)', () => {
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

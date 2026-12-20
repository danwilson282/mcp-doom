import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { lineBox, slopeType } from '../map/loadGeometry';
import { type Line, ML_BLOCKING, ML_TWOSIDED, type Sector, SlopeType } from '../map/types';
import type { BBox } from '../math/bbox';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { boxOnLineSide, checkPosition, lineOpening, pointOnLineSide, tryMove } from './map';

/** The parts of a line the side tests read, from (x1, y1) to (x2, y2) in map units. */
function line(x1: number, y1: number, x2: number, y2: number): Pick<Line, 'v1' | 'v2' | 'dx' | 'dy' | 'slopetype' | 'bbox'> {
  const v1 = { x: toFixed(x1), y: toFixed(y1) };
  const v2 = { x: toFixed(x2), y: toFixed(y2) };
  const dx = v2.x - v1.x;
  const dy = v2.y - v1.y;
  return { v1, v2, dx, dy, slopetype: slopeType(dx, dy), bbox: lineBox(v1, v2) };
}

/** A box from its edges in map units: `[top, bottom, left, right]`, fixed. */
const box = (top: number, bottom: number, left: number, right: number): BBox => [
  toFixed(top),
  toFixed(bottom),
  toFixed(left),
  toFixed(right),
];

describe('pointOnLineSide (P_PointOnLineSide)', () => {
  // Front (0) is the right-hand side, looking from v1 to v2.
  it.each([
    ['north', line(0, 0, 0, 128), [10, 64], 0],
    ['north', line(0, 0, 0, 128), [-10, 64], 1],
    ['south', line(0, 128, 0, 0), [10, 64], 1],
    ['east', line(0, 0, 128, 0), [64, -10], 0],
    ['east', line(0, 0, 128, 0), [64, 10], 1],
    ['west', line(128, 0, 0, 0), [64, 10], 0],
    ['north-east', line(0, 0, 128, 128), [100, 0], 0],
    ['north-east', line(0, 0, 128, 128), [0, 100], 1],
    ['south-east', line(0, 128, 128, 0), [10, 10], 0],
    ['south-east', line(0, 128, 128, 0), [120, 120], 1],
  ] as const)('a %s line: point %j is on side %i', (_dir, ld, [x, y], side) => {
    expect(pointOnLineSide(toFixed(x), toFixed(y), ld)).toBe(side);
  });

  it('puts a point exactly on an axis-aligned line on its west or south side, and on a sloped line behind it', () => {
    // West/south of a north line is its back, of a south line its front…
    expect(pointOnLineSide(toFixed(0), toFixed(64), line(0, 0, 0, 128))).toBe(1);
    expect(pointOnLineSide(toFixed(0), toFixed(64), line(0, 128, 0, 0))).toBe(0);
    // …of an east line its front, of a west line its back.
    expect(pointOnLineSide(toFixed(64), toFixed(0), line(0, 0, 128, 0))).toBe(0);
    expect(pointOnLineSide(toFixed(64), toFixed(0), line(128, 0, 0, 0))).toBe(1);
    // Sloped: the cross products are equal, and a tie is the back.
    expect(pointOnLineSide(toFixed(64), toFixed(64), line(0, 0, 128, 128))).toBe(1);
    expect(pointOnLineSide(toFixed(64), toFixed(64), line(128, 128, 0, 0))).toBe(1);
  });
});

describe('boxOnLineSide (P_BoxOnLineSide)', () => {
  it('uses the slope type the loader worked out', () => {
    expect(
      [line(0, 0, 0, 1), line(0, 0, 1, 0), line(0, 0, 1, 1), line(0, 1, 1, 0)].map((l) => l.slopetype),
    ).toEqual([SlopeType.VERTICAL, SlopeType.HORIZONTAL, SlopeType.POSITIVE, SlopeType.NEGATIVE]);
  });

  // Each line gets a box wholly in front (0), wholly behind (1) and straddling it (-1).
  it.each([
    ['north (vertical)', line(0, 0, 0, 128), [box(74, 54, 10, 30), box(74, 54, -30, -10), box(74, 54, -10, 10)]],
    ['south (vertical, flipped)', line(0, 128, 0, 0), [box(74, 54, -30, -10), box(74, 54, 10, 30), box(74, 54, -10, 10)]],
    ['east (horizontal)', line(0, 0, 128, 0), [box(-10, -30, 54, 74), box(30, 10, 54, 74), box(10, -10, 54, 74)]],
    ['west (horizontal, flipped)', line(128, 0, 0, 0), [box(30, 10, 54, 74), box(-10, -30, 54, 74), box(10, -10, 54, 74)]],
    ['north-east (positive)', line(0, 0, 128, 128), [box(20, 0, 100, 120), box(120, 100, 0, 20), box(74, 54, 54, 74)]],
    ['south-east (negative)', line(0, 128, 128, 0), [box(20, 0, 0, 20), box(128, 108, 108, 128), box(74, 54, 54, 74)]],
  ] as const)('a %s line: front 0, back 1, across -1', (_dir, ld, [front, back, across]) => {
    expect([boxOnLineSide(front, ld), boxOnLineSide(back, ld), boxOnLineSide(across, ld)]).toEqual([0, 1, -1]);
  });

  it('tests the two corners nearest a sloped line, so a box that only grazes it still straddles', () => {
    // The line y = x passes the box's top-left corner (10, 12) by 2 units on one side
    // and its bottom-right corner (12, 10) on the other.
    expect(boxOnLineSide(box(12, 10, 10, 12), line(0, 0, 128, 128))).toBe(-1);
  });
});

/** A sector with these floor and ceiling heights (map units). */
const sector = (floor: number, ceiling: number): Sector => ({
  floorheight: toFixed(floor),
  ceilingheight: toFixed(ceiling),
  floorpic: 'FLOOR4_8',
  ceilingpic: 'CEIL3_5',
  lightlevel: 160,
  special: 0,
  tag: 0,
});

describe('lineOpening (P_LineOpening)', () => {
  const between = (front: Sector, back: Sector | null) => ({
    sidenum: [0, back ? 1 : -1] as [number, number],
    frontsector: front,
    backsector: back,
  });

  it('is the gap both sides leave: the lower ceiling over the higher floor', () => {
    expect(lineOpening(between(sector(0, 128), sector(24, 96)))).toEqual({
      opentop: toFixed(96),
      openbottom: toFixed(24),
      openrange: toFixed(72),
      lowfloor: toFixed(0),
    });
  });

  it('gives the same opening whichever side is the front', () => {
    expect(lineOpening(between(sector(24, 96), sector(0, 128)))).toEqual(
      lineOpening(between(sector(0, 128), sector(24, 96))),
    );
  });

  it('has a zero or negative range for a closed door (ceiling down on the floor)', () => {
    expect(lineOpening(between(sector(0, 128), sector(0, 0)))!.openrange).toBe(0);
    expect(lineOpening(between(sector(0, 128), sector(64, 32)))!.openrange).toBe(toFixed(-32));
  });

  it('is null for a one-sided line: there is no gap', () => {
    expect(lineOpening(between(sector(0, 128), null))).toBeNull();
  });
});

// TWO_ROOM_MAP: two 128×128 rooms side by side, walls all round (lines 0–5),
// and an open two-sided line up the middle at x = 128 (line 6). The west
// room's floor is 0, the east room's 24; both ceilings are 128.
function twoRooms(middleFlags = ML_TWOSIDED): Level {
  const linedefs = TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, flags: middleFlags } : l));
  return loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, linedefs }))), 'MAP01');
}

const RADIUS = toFixed(16);
const at = (x: number, y: number) => ({ x: toFixed(x), y: toFixed(y), radius: RADIUS });

describe('checkPosition (P_CheckPosition, PIT_CheckLine)', () => {
  const clear = (level: Level, x: number, y: number) => checkPosition(level, RADIUS, toFixed(x), toFixed(y));

  it('is clear in the middle of a room, with that sector’s floor and ceiling', () => {
    expect(clear(twoRooms(), 64, 64)).toEqual({ floorz: 0, ceilingz: toFixed(128), dropoffz: 0 });
    expect(clear(twoRooms(), 192, 64)).toEqual({ floorz: toFixed(24), ceilingz: toFixed(128), dropoffz: toFixed(24) });
  });

  it('is blocked where the box crosses a one-sided wall', () => {
    const level = twoRooms();
    expect(clear(level, 10, 64)).toBeNull(); // west wall, x = 0
    expect(clear(level, 64, 120)).toBeNull(); // north wall, y = 128
    expect(clear(level, 250, 10)).toBeNull(); // a corner: east and south walls
  });

  it('lets the box touch a wall but not cross it, by even 1/65536 of a unit', () => {
    const level = twoRooms();
    // Box left edge exactly on x = 0: the line's bbox only touches the box's.
    expect(checkPosition(level, RADIUS, toFixed(16), toFixed(64))).not.toBeNull();
    expect(checkPosition(level, RADIUS, toFixed(16) - 1, toFixed(64))).toBeNull();
  });

  it('lets the box straddle an open two-sided line, narrowing to its opening', () => {
    // Standing across x = 128: the floor is the higher of the two (24), the
    // dropoff the lower (0): half the box hangs over a 24-unit drop.
    expect(clear(twoRooms(), 128, 64)).toEqual({ floorz: toFixed(24), ceilingz: toFixed(128), dropoffz: 0 });
  });

  it('is blocked by a two-sided line flagged ML_BLOCKING (an impassable railing)', () => {
    expect(clear(twoRooms(ML_TWOSIDED | ML_BLOCKING), 128, 64)).toBeNull();
    expect(clear(twoRooms(ML_TWOSIDED | ML_BLOCKING), 100, 64)).not.toBeNull();
  });

  it('bumps validcount once per check', () => {
    const level = twoRooms();
    clear(level, 64, 64);
    clear(level, 128, 64);
    expect(level.validcount).toBe(2);
  });
});

describe('tryMove (P_TryMove)', () => {
  it('moves the thing when the new spot is clear', () => {
    const thing = at(64, 64);
    expect(tryMove(twoRooms(), thing, toFixed(100), toFixed(70))).toBe(true);
    expect([thing.x, thing.y]).toEqual([toFixed(100), toFixed(70)]);
  });

  it('leaves the thing where it was when the new spot is blocked', () => {
    const thing = at(64, 64);
    expect(tryMove(twoRooms(), thing, toFixed(8), toFixed(64))).toBe(false);
    expect([thing.x, thing.y]).toEqual([toFixed(64), toFixed(64)]);
  });

  it('checks only where the thing ends up, not the path there', () => {
    // A 128-unit jump clean over an impassable railing lands: neither box
    // touches it. Movement never steps that far: xyMovement caps momentum at
    // MAXMOVE (30) and halves any step over 15, so a 32-wide box can't skip a line.
    const thing = at(64, 64);
    expect(tryMove(twoRooms(ML_TWOSIDED | ML_BLOCKING), thing, toFixed(192), toFixed(64))).toBe(true);
    expect(thing.x).toBe(192 * FRACUNIT);
  });
});

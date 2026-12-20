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
import { approxDistance, boxOnLineSide, checkPosition, hitSlideLine, lineOpening, pointOnLineSide, slideMove, tryMove } from './map';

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

describe('approxDistance (P_AproxDistance)', () => {
  it('is the longer side plus half the shorter: no square root, at most about 12% off', () => {
    expect(approxDistance(toFixed(10), 0)).toBe(toFixed(10));
    expect(approxDistance(toFixed(-3), toFixed(4))).toBe(5.5 * FRACUNIT); // true length 5
    expect(approxDistance(toFixed(1), toFixed(-1))).toBe(1.5 * FRACUNIT); // true length 1.41
  });
});

describe('hitSlideLine (P_HitSlideLine)', () => {
  /** The leftover move (xmove, ymove) units, turned along `ld` for a thing at (x, y): back in units. */
  const slide = (ld: Pick<Line, 'v1' | 'dx' | 'dy' | 'slopetype'>, [x, y]: number[], [mx, my]: number[]) =>
    hitSlideLine(ld, { x: toFixed(x!), y: toFixed(y!) }, toFixed(mx!), toFixed(my!)).map((v) => v / FRACUNIT);

  it('drops the part of the move across an axis-aligned wall, keeping the part along it', () => {
    expect(slide(line(0, 0, 128, 0), [64, 20], [6, -8])).toEqual([6, 0]); // east wall: no y
    expect(slide(line(0, 0, 0, 128), [20, 64], [-8, 6])).toEqual([0, 6]); // north wall: no x
  });

  it('on a sloped wall, keeps the move’s length times the cosine of its angle to the wall', () => {
    // A wall along y = x. Moving north (10 units) into it from its front (below
    // right): 45° off the wall, so 10 · cos 45° ≈ 7.07 units along it, north-east.
    const [x, y] = slide(line(0, 0, 128, 128), [100, 20], [0, 10]);
    expect(x).toBeCloseTo(5, 2);
    expect(y).toBeCloseTo(5, 2);
  });

  it('turns the wall round when the thing is behind it, so the slide still goes the right way', () => {
    // From the back (above left), moving east into the same wall: still north-east.
    const [x, y] = slide(line(0, 0, 128, 128), [20, 100], [10, 0]);
    expect(x).toBeCloseTo(5, 2);
    expect(y).toBeCloseTo(5, 2);
    // Moving west from the front is the other way along it: south-west.
    const [x2, y2] = slide(line(0, 0, 128, 128), [100, 20], [-10, 0]);
    expect(x2).toBeCloseTo(-5, 2);
    expect(y2).toBeCloseTo(-5, 2);
  });

  it('stops a move straight into a sloped wall (at 90° there is nothing along it)', () => {
    const [x, y] = slide(line(0, 0, 128, 128), [100, 20], [-10, 10]);
    expect(Math.abs(x!)).toBeLessThan(0.01);
    expect(Math.abs(y!)).toBeLessThan(0.01);
  });

  it('VANILLA QUIRK: a move pointing away from the wall comes back the wrong way along it', () => {
    // From the front, moving south (away from the wall): the angle to the wall
    // is 225°, and vanilla's "if over 180°, add 180°" makes it 45°, so instead
    // of south-west (-5, -5) the slide goes north-east. A true projection
    // would be (-5, -5).
    const [x, y] = slide(line(0, 0, 128, 128), [100, 20], [0, -10]);
    expect(x).toBeCloseTo(5, 2);
    expect(y).toBeCloseTo(5, 2);
  });
});

describe('slideMove (P_SlideMove, PTR_SlideTraverse)', () => {
  /** A 16-radius thing at (x, y) map units with momentum (momx, momy) units per tic. */
  const moving = (x: number, y: number, momx: number, momy: number) => ({
    ...at(x, y),
    momx: toFixed(momx),
    momy: toFixed(momy),
  });
  const units = (t: { x: number; y: number; momx: number; momy: number }) =>
    [t.x, t.y, t.momx, t.momy].map((v) => v / FRACUNIT);

  it('runs diagonally into a wall: up to it, then along it with only the along-the-wall momentum', () => {
    // North-east at (10, 10) a tic, 4 units short of the north wall (y = 128,
    // box top 124). The leading corners hit it 0.4 of the way; the thing moves
    // 0.4 − 1/32 of the way (3.69, 3.69), then the remaining 0.6 of the move,
    // (6, 6), loses its y: it carries on 6 east.
    const thing = moving(64, 108, 10, 10);
    slideMove(twoRooms(), thing);
    const [x, y, momx, momy] = units(thing);
    expect(x).toBeCloseTo(64 + 3.6875 + 6, 3);
    expect(y).toBeCloseTo(108 + 3.6875, 3);
    expect(momx).toBeCloseTo(6, 3);
    expect(momy).toBe(0);
  });

  it('runs straight into a wall: up to it (less a 1/32 fudge), with no momentum left', () => {
    // 20 north, the wall 12 away: 0.6 of the move, so 0.56875 · 20 = 11.375.
    // (A hair under: 0.6 isn't exact in 16.16, the trace finds 39321/65536.)
    const thing = moving(64, 100, 0, 20);
    slideMove(twoRooms(), thing);
    const [x, y, momx, momy] = units(thing);
    expect([x, momx, momy]).toEqual([64, 0, 0]);
    expect(y).toBeCloseTo(111.375, 3);
  });

  it('ignores a wall it is behind (one-sided lines only block from the front)', () => {
    // Line 5 (x = 0) faces east into the west room. A thing west of it, moving
    // east through it, is on its back: the traces skip it, so nothing is
    // found and the slide falls back to stairstepping, which is blocked too.
    const thing = moving(-20, 64, 10, 0);
    slideMove(twoRooms(), thing);
    expect(units(thing)).toEqual([-20, 64, 10, 0]);
  });

  it('VANILLA QUIRK: an impassable two-sided line is invisible to the traces, so it stairsteps instead', () => {
    // The middle railing (ML_BLOCKING) stops the move, but the traces only
    // look for one-sided lines (and, from Lesson 34, openings too low or too
    // high), so no wall is found. Stairstep: try the y part of the move
    // alone (it fits), keeping the momentum as it was.
    const thing = moving(100, 64, 20, 10);
    slideMove(twoRooms(ML_TWOSIDED | ML_BLOCKING), thing);
    expect(units(thing)).toEqual([100, 74, 20, 10]);
  });

  it('pushed into a corner, never ends up through either wall', () => {
    // North-east into the east room's north-east corner (256, 128), tic after tic.
    const level = twoRooms();
    const thing = moving(200, 80, 12, 12);
    for (let tic = 0; tic < 20; tic++) {
      thing.momx = toFixed(12);
      thing.momy = toFixed(12);
      if (!tryMove(level, thing, (thing.x + thing.momx) | 0, (thing.y + thing.momy) | 0)) slideMove(level, thing);
      expect(thing.x).toBeLessThanOrEqual(toFixed(256 - 16));
      expect(thing.y).toBeLessThanOrEqual(toFixed(128 - 16));
    }
    // And it got there: within a unit of the corner on both axes.
    expect(thing.x).toBeGreaterThan(toFixed(256 - 17));
    expect(thing.y).toBeGreaterThan(toFixed(128 - 17));
  });
});

import { describe, expect, it } from '@jest/globals';
import type { Sector, Vertex } from '../map/types';
import { toFixed } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { addLine, classifyLine } from './segs';
import { initViewTables, pointToX, setupFrame } from './view';

const tables = initViewTables();

/** A map point in whole map units. */
const at = (x: number, y: number): Vertex => ({ x: toFixed(x), y: toFixed(y) });

/** A wall running from v1 to v2: its front is on the right as you walk along it. */
const wall = (x1: number, y1: number, x2: number, y2: number) => ({ v1: at(x1, y1), v2: at(x2, y2) });

/** The viewer at the origin, facing east (angle 0). */
const east = setupFrame({ x: 0, y: 0, angle: 0 }, 0);

describe('addLine: which screen columns a wall covers (R_AddLine)', () => {
  it('a wall straight ahead, facing us, covers the columns between its two ends', () => {
    // 100 units ahead, from 50 left (north) to 50 right (south): running
    // south, so its right-hand (front) side faces west, towards us.
    const seg = wall(100, 50, 100, -50);
    const span = addLine(tables, east, seg);
    // Each end is 26.57° off centre: 160 ∓ tan(26.57°) · 159.88 = 160 ∓ 79.94,
    // rounded up to a column edge. The wall's last column is one before v2's edge.
    expect(span).toMatchObject({ x1: 81, x2: 239 });
    expect(span!.x1).toBe(pointToX(tables, east, seg.v1.x, seg.v1.y));
    expect(span!.x2).toBe(pointToX(tables, east, seg.v2.x, seg.v2.y)! - 1);
  });
});

describe('addLine: walls that cover no columns are rejected', () => {
  it('the back of a wall: the same wall walked the other way', () => {
    // Running north, its front faces east, away from us.
    expect(addLine(tables, east, wall(100, -50, 100, 50))).toBeNull();
  });

  it('a wall seen edge-on: both ends in the same direction', () => {
    // Running straight away from us: the span is 0, or a wrapped 360°.
    expect(addLine(tables, east, wall(100, 0, 200, 0))).toBeNull();
    expect(addLine(tables, east, wall(200, 0, 100, 0))).toBeNull();
  });

  it('a wall behind us, even one facing us', () => {
    // 100 units behind, running north so its front faces east (towards us).
    expect(addLine(tables, east, wall(-100, -50, -100, 50))).toBeNull();
  });

  it('a wall in front but entirely off the left of the view', () => {
    // Facing us (front to the south-east), but both ends are more than 45° left.
    expect(addLine(tables, east, wall(10, 100, 60, 80))).toBeNull();
  });

  it('a wall in front but entirely off the right of the view', () => {
    expect(addLine(tables, east, wall(60, -80, 10, -100))).toBeNull();
  });

  it('a wall so thin (or far) that both ends land on the same column edge', () => {
    // 1 unit wide, 2000 units away: well under a column.
    expect(addLine(tables, east, wall(2000, 1, 2000, 0))).toBeNull();
  });
});

describe('addLine: walls partly off screen are clipped to its edges', () => {
  it('off the left: starts at column 0', () => {
    // From 300 left (71.6°, off screen) to 50 right, 100 ahead.
    const seg = wall(100, 300, 100, -50);
    expect(addLine(tables, east, seg)).toMatchObject({ x1: 0, x2: 239 });
  });

  it('off the right: ends at the last column, 319', () => {
    expect(addLine(tables, east, wall(100, 50, 100, -300))).toMatchObject({ x1: 81, x2: 319 });
  });

  it('off both sides: a wall wider than the view covers every column', () => {
    expect(addLine(tables, east, wall(100, 1000, 100, -1000))).toMatchObject({ x1: 0, x2: 319 });
  });

  it('a wall that runs from beside us to ahead of us is clipped, not lost', () => {
    // v1 is 90° to our left, level with us: not on screen at all. The wall
    // still reaches into view, ending 50 right of straight ahead.
    expect(addLine(tables, east, wall(0, 100, 100, -50))).toMatchObject({ x1: 0, x2: 239 });
  });

  it('a wall that starts behind us, to the left, is clipped to the left edge', () => {
    // v1 is 116.6° left: past 90°, off the end of viewangletox.
    expect(addLine(tables, east, wall(-50, 100, 100, -50))).toMatchObject({ x1: 0, x2: 239 });
  });

  it('a wall that ends behind us, to the right, is clipped to the right edge', () => {
    expect(addLine(tables, east, wall(100, 50, -50, -100))).toMatchObject({ x1: 81, x2: 319 });
  });

  it('turning left slides the wall to the right, by the change in angle', () => {
    const seg = wall(100, 50, 100, -50);
    const turned = setupFrame({ x: 0, y: 0, angle: 0x08000000 }, 0); // 11.25° left
    const before = addLine(tables, east, seg)!;
    const after = addLine(tables, turned, seg)!;
    expect(after.x1).toBeGreaterThan(before.x1);
    expect(after.x2).toBeGreaterThan(before.x2);
    // Each end lands where its own angle says, at the new facing.
    expect(after.x1).toBe(pointToX(tables, turned, seg.v1.x, seg.v1.y));
    expect(after.x2).toBe(pointToX(tables, turned, seg.v2.x, seg.v2.y)! - 1);
  });
});

describe('addLine: rw_angle1, for the wall\'s distance (Lesson 21)', () => {
  it('is the world angle from the viewer to v1', () => {
    const seg = wall(100, 50, 100, -50);
    const turned = setupFrame({ x: 0, y: 0, angle: 0x08000000 }, 0);
    for (const view of [east, turned]) {
      expect(addLine(tables, view, seg)!.angle1).toBe(pointToAngle2(0, 0, seg.v1.x, seg.v1.y));
    }
  });

  it('is taken before clipping: v1 off screen still gives the angle to v1, not to the screen edge', () => {
    // v1 is 71.6° left, off screen: the span starts at column 0, but the
    // distance to the wall is measured from the real v1.
    const seg = wall(100, 300, 100, -50);
    const span = addLine(tables, east, seg)!;
    expect(span.x1).toBe(0);
    expect(span.angle1).toBe(pointToAngle2(0, 0, seg.v1.x, seg.v1.y));
  });
});

describe('classifyLine: solid, pass or skip (the two-sided branch of R_AddLine)', () => {
  /** A sector: floor and ceiling in map units; flats and light default to the same everywhere. */
  const sector = (floor: number, ceiling: number, extra: Partial<Sector> = {}): Sector => ({
    floorheight: toFixed(floor),
    ceilingheight: toFixed(ceiling),
    floorpic: 'FLOOR4_8',
    ceilingpic: 'CEIL3_5',
    lightlevel: 160,
    special: 0,
    tag: 0,
    thinglist: null,
    lines: [],
    blockbox: [-1, 0, 0, -1],
    specialdata: null,
    soundtarget: null,
    soundtraversed: 0,
    soundorg: { x: 0, y: 0 },
    validcount: 0,
    ...extra,
  });
  /** A seg between `front` and `back` (null: one-sided), its front side's middle texture `mid`. */
  const seg = (front: Sector, back: Sector | null, mid = '-') => ({
    frontsector: front,
    backsector: back,
    sidedef: { midtexture: mid },
  });
  const room = sector(0, 128);

  it('one-sided lines are solid walls', () => {
    expect(classifyLine(seg(room, null, 'STARTAN3'))).toBe('solid');
  });

  it('an opening into a room with a different floor or ceiling is a pass seg: you see through it', () => {
    expect(classifyLine(seg(room, sector(24, 128)))).toBe('pass'); // a step up
    expect(classifyLine(seg(room, sector(-24, 128)))).toBe('pass'); // a step down
    expect(classifyLine(seg(room, sector(0, 96)))).toBe('pass'); // a lower ceiling: a lintel
  });

  it('a closed door is solid: the back ceiling has come down to the front floor', () => {
    expect(classifyLine(seg(room, sector(0, 0)))).toBe('solid');
    // Still solid when the back ceiling is below our floor, or its floor above our ceiling.
    expect(classifyLine(seg(room, sector(-64, -8)))).toBe('solid');
    expect(classifyLine(seg(room, sector(128, 200)))).toBe('solid');
  });

  it('only just open is still a pass: one unit of gap is enough to see through', () => {
    expect(classifyLine(seg(room, sector(0, 1)))).toBe('pass');
    expect(classifyLine(seg(room, sector(127, 200)))).toBe('pass');
  });

  it('a line whose two sides look exactly alike draws nothing: skip it', () => {
    // Same heights, flats and light, no middle texture: a line drawn only
    // to trigger something when you cross it.
    expect(classifyLine(seg(room, sector(0, 128)))).toBe('skip');
  });

  it('…but any visible difference makes it a pass seg', () => {
    expect(classifyLine(seg(room, sector(0, 128, { floorpic: 'NUKAGE1' })))).toBe('pass');
    expect(classifyLine(seg(room, sector(0, 128, { ceilingpic: 'F_SKY1' })))).toBe('pass');
    expect(classifyLine(seg(room, sector(0, 128, { lightlevel: 96 })))).toBe('pass');
    expect(classifyLine(seg(room, sector(0, 128), 'MIDGRATE'))).toBe('pass'); // a see-through grate
  });
});

import { describe, expect, it } from '@jest/globals';
import type { Vertex } from '../map/types';
import { toFixed } from '../math/fixed';
import { addLine } from './segs';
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
    expect(span).toEqual({ x1: 81, x2: 239 });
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
    expect(addLine(tables, east, seg)).toEqual({ x1: 0, x2: 239 });
  });

  it('off the right: ends at the last column, 319', () => {
    expect(addLine(tables, east, wall(100, 50, 100, -300))).toEqual({ x1: 81, x2: 319 });
  });

  it('off both sides: a wall wider than the view covers every column', () => {
    expect(addLine(tables, east, wall(100, 1000, 100, -1000))).toEqual({ x1: 0, x2: 319 });
  });

  it('a wall that runs from beside us to ahead of us is clipped, not lost', () => {
    // v1 is 90° to our left, level with us: not on screen at all. The wall
    // still reaches into view, ending 50 right of straight ahead.
    expect(addLine(tables, east, wall(0, 100, 100, -50))).toEqual({ x1: 0, x2: 239 });
  });

  it('a wall that starts behind us, to the left, is clipped to the left edge', () => {
    // v1 is 116.6° left: past 90°, off the end of viewangletox.
    expect(addLine(tables, east, wall(-50, 100, 100, -50))).toEqual({ x1: 0, x2: 239 });
  });

  it('a wall that ends behind us, to the right, is clipped to the right edge', () => {
    expect(addLine(tables, east, wall(100, 50, -50, -100))).toEqual({ x1: 81, x2: 319 });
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

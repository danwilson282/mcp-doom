import { describe, expect, it } from '@jest/globals';
import { ANG90, ANG180, ANG270 } from '../math/angle';
import { FRACUNIT, fromFixed, toFixed } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { addLine } from './segs';
import { pointToDist, renderSegLoop, scaleFromGlobalAngle, segDistance, storeWallRange } from './walls';
import { initViewTables, setupFrame, type ViewSetup } from './view';

/** A view from (x, y) in map units, facing `angle` (BAM), eyes at height 41. */
const viewFrom = (x: number, y: number, angle = 0) =>
  setupFrame({ x: toFixed(x), y: toFixed(y), angle }, toFixed(41));

describe('pointToDist: R_PointToDist, distance without a square root', () => {
  it('3-4-5 triangles in every direction come out at 5 (to the table\'s precision)', () => {
    const view = viewFrom(0, 0);
    for (const [x, y] of [
      [300, 400],
      [400, 300],
      [-300, 400],
      [-400, -300],
      [300, -400],
    ] as const) {
      expect(fromFixed(pointToDist(view, toFixed(x), toFixed(y)))).toBeCloseTo(500, 0);
    }
  });

  it('along an axis it is the plain difference', () => {
    const view = viewFrom(100, 100);
    expect(fromFixed(pointToDist(view, toFixed(228), toFixed(100)))).toBeCloseTo(128, 1);
    expect(fromFixed(pointToDist(view, toFixed(100), toFixed(-28)))).toBeCloseTo(128, 1);
  });

  it('standing exactly on the point gives 0', () => {
    const view = viewFrom(64, 64);
    expect(pointToDist(view, toFixed(64), toFixed(64))).toBe(0);
  });
});

describe('segDistance: rw_normalangle and the perpendicular rw_distance', () => {
  /** A seg from (x1, y1) to (x2, y2) heading `angle`. */
  const seg = (x1: number, y1: number, x2: number, y2: number, angle: number) => ({
    v1: { x: toFixed(x1), y: toFixed(y1) },
    v2: { x: toFixed(x2), y: toFixed(y2) },
    angle,
  });
  /** rw_angle1: the world angle from the viewer to v1, as addLine works it out. */
  const angleTo = (view: ViewSetup, v: { x: number; y: number }) => pointToAngle2(view.viewx, view.viewy, v.x, v.y);

  it('a wall 100 ahead is 100 away, wherever along it v1 is', () => {
    // From (0, 0) facing east: a wall at x = 100 running south (its front
    // faces west, towards us). The normal (seg angle + 90°) points east.
    const view = viewFrom(0, 0);
    for (const y1 of [0, 50, 400]) {
      const s = seg(100, y1, 100, -50, ANG270);
      const { normalangle, distance } = segDistance(view, s, angleTo(view, s.v1));
      expect(normalangle).toBe(0);
      expect([y1, fromFixed(distance)]).toEqual([y1, expect.closeTo(100, 0)]);
    }
  });

  it('VANILLA QUIRK: with v1 far down the wall, the sine table\'s steps show (about 1% short)', () => {
    // v1 at (100, 2000): the angle at v1 is under 3°, where one fine-angle
    // step (0.044°) is about 1.5% of the sine. Vanilla gets 99, not 100.
    const view = viewFrom(0, 0);
    const s = seg(100, 2000, 100, -50, ANG270);
    expect(fromFixed(segDistance(view, s, angleTo(view, s.v1)).distance)).toBeCloseTo(99.0, 2);
  });

  it('a wall running east, 64 north of us, is 64 away, whichever way we face', () => {
    // Heading east along y = 64: its front (right side) faces south, to us.
    const s = seg(-100, 64, 200, 64, 0);
    for (const facing of [0, ANG90, ANG180]) {
      const view = viewFrom(10, 0, facing);
      const { normalangle, distance } = segDistance(view, s, angleTo(view, s.v1));
      expect(normalangle).toBe(ANG90);
      expect(fromFixed(distance)).toBeCloseTo(64, 0);
    }
  });
});

describe('scaleFromGlobalAngle: R_ScaleFromGlobalAngle, pixels per map unit where a column meets the wall', () => {
  const tables = initViewTables();
  const { xtoviewangle, centerx } = tables;
  /** A wall square-on to us, `d` units straight ahead: its normal points the way we face. */
  const ahead = (d: number) => ({ normalangle: 0, distance: toFixed(d) });
  /** The world angle of column edge x when facing east. */
  const column = (x: number) => xtoviewangle[x]!;
  const east = viewFrom(0, 0);

  it('is projection ÷ depth: 160 units away is 1 pixel per unit, twice as far is half', () => {
    expect(fromFixed(scaleFromGlobalAngle(tables, east, ahead(160), column(centerx)))).toBeCloseTo(1, 3);
    expect(fromFixed(scaleFromGlobalAngle(tables, east, ahead(80), column(centerx)))).toBeCloseTo(2, 3);
    expect(fromFixed(scaleFromGlobalAngle(tables, east, ahead(320), column(centerx)))).toBeCloseTo(0.5, 3);
    expect(fromFixed(scaleFromGlobalAngle(tables, east, ahead(1000), column(centerx)))).toBeCloseTo(0.16, 3);
  });

  it('a wall square-on to us has the same scale in every column: depth, not the length of each ray', () => {
    // The ray to the screen's edge is 41% longer than the one ahead, but it
    // hits the wall at the same depth, so the wall is just as tall there.
    const middle = scaleFromGlobalAngle(tables, east, ahead(160), column(centerx));
    for (const x of [0, 40, 100, 220, 319]) {
      const s = scaleFromGlobalAngle(tables, east, ahead(160), column(x));
      expect([x, fromFixed(s)]).toEqual([x, expect.closeTo(fromFixed(middle), 2)]);
    }
  });

  it('clamps to 64 pixels per unit when the wall is right in your face', () => {
    expect(scaleFromGlobalAngle(tables, east, ahead(2), column(centerx))).toBe(64 * FRACUNIT);
    expect(scaleFromGlobalAngle(tables, east, ahead(0), column(centerx))).toBe(64 * FRACUNIT);
  });

  it('clamps to 1/256 pixel per unit for a wall seen almost exactly edge-on', () => {
    // The wall's normal points 90° left of the column's ray, less a hair:
    // the ray grazes the wall a long way off.
    const grazing = { normalangle: (ANG90 - 0x00100000) >>> 0, distance: toFixed(100) };
    expect(scaleFromGlobalAngle(tables, east, grazing, column(centerx))).toBe(256);
  });
});

describe('storeWallRange + renderSegLoop: each column\'s top and bottom row', () => {
  const tables = initViewTables(); // 320 × 168, centery 84
  const room = { floorheight: toFixed(0), ceilingheight: toFixed(72) };
  /** A one-sided wall from (x1, y1) to (x2, y2), in a room with floor 0 and ceiling 72. */
  const wall = (x1: number, y1: number, x2: number, y2: number) => {
    const v1 = { x: toFixed(x1), y: toFixed(y1) };
    const v2 = { x: toFixed(x2), y: toFixed(y2) };
    const angle = pointToAngle2(v1.x, v1.y, v2.x, v2.y);
    return { v1, v2, angle, frontsector: room };
  };
  /** Draws the whole seg as addLine sees it: every column, its [x, top row, bottom row]. */
  function draw(view: ViewSetup, seg: ReturnType<typeof wall>) {
    const span = addLine(tables, view, seg)!;
    const columns: [x: number, yl: number, yh: number][] = [];
    const range = storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, (x, yl, yh) => columns.push([x, yl, yh]));
    return { span, range, columns };
  }

  it('a wall 128 ahead, square-on: every column from row 46 to row 135', () => {
    // Scale 160 / 128 = 1.25. Eyes at 41: the ceiling is 31 above them,
    // 38.75 pixels above row 84 → 45.25, rounded down the screen to 46. The
    // floor is 41 below: 51.25 pixels → 135.25, the last whole row 135.
    const { span, columns } = draw(viewFrom(0, 0), wall(128, 64, 128, -64));
    expect(columns).toHaveLength(span.x2 - span.x1 + 1);
    for (const [x, yl, yh] of columns) expect([x, yl, yh]).toEqual([x, 46, 135]);
  });

  it('only the columns asked for: a gap from the clip list draws just that part', () => {
    const view = viewFrom(0, 0);
    const seg = wall(128, 64, 128, -64);
    const span = addLine(tables, view, seg)!;
    const xs: number[] = [];
    storeWallRange(tables, view, seg, span.angle1, 150, 159, (x) => xs.push(x));
    expect(xs).toEqual([150, 151, 152, 153, 154, 155, 156, 157, 158, 159]);
  });

  it('raising the eye moves the wall down the screen; a higher ceiling makes it taller', () => {
    const seg = wall(128, 64, 128, -64);
    const high = draw(setupFrame({ x: 0, y: 0, angle: 0 }, toFixed(61)), seg).columns[0]!;
    // 20 units higher: 25 pixels further down, top and bottom.
    expect(high.slice(1)).toEqual([46 + 25, 135 + 25]);
    const tall = draw(viewFrom(0, 0), { ...seg, frontsector: { ...room, ceilingheight: toFixed(96) } }).columns[0]!;
    expect(tall.slice(1)).toEqual([46 - 30, 135]);
  });

  it('a wall at an angle shrinks towards its far end, and stepping matches the exact scale in every column', () => {
    // From 64 ahead and 100 left, away to 400 ahead and 100 right.
    const view = viewFrom(0, 0);
    const { span, range, columns } = draw(view, wall(64, 100, 400, -100));
    const heights = columns.map(([, yl, yh]) => yh - yl);
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeLessThanOrEqual(heights[i - 1]!);
    // Stepping puts the floor edge (41 units below the eye) within a tenth
    // of a pixel of working the scale out exactly for that column: for a
    // flat wall, scale (1 / depth) changes by the same amount per column.
    const exact = (x: number) => scaleFromGlobalAngle(tables, view, range, (view.viewangle + tables.xtoviewangle[x]!) >>> 0);
    let worst = 0;
    for (let x = span.x1; x <= span.x2; x++) {
      const stepped = range.scale1 + (x - span.x1) * range.scalestep;
      worst = Math.max(worst, (Math.abs(stepped - exact(x)) * 41) / FRACUNIT);
    }
    expect(worst).toBeLessThan(0.1);
  });

  it('a wall nearer than the screen is tall is clipped to the view: rows 0 to 167', () => {
    const { columns } = draw(viewFrom(0, 0), wall(16, 64, 16, -64));
    for (const [x, yl, yh] of columns) expect([x, yl, yh]).toEqual([x, 0, tables.viewheight - 1]);
  });

  it('VANILLA QUIRK: stepping goes wrong when one end is clamped at 64 pixels per unit', () => {
    // A wall running away from us on our left, starting 2 units from the
    // eye. Its near end should be about 80 px per unit; the clamp makes it
    // 64, and the whole wall is then stepped from the wrong start.
    const view = viewFrom(0, 0);
    const { span, range } = draw(view, wall(2, 2, 400, 2));
    expect(range.scale1).toBe(64 * FRACUNIT);
    const exact = (x: number) => scaleFromGlobalAngle(tables, view, range, (view.viewangle + tables.xtoviewangle[x]!) >>> 0);
    const mid = (span.x1 + span.x2) >> 1;
    const stepped = range.scale1 + (mid - span.x1) * range.scalestep;
    // Halfway along, the stepped scale is about 20% off the exact one: the
    // floor edge is drawn several pixels away from where it should be.
    expect(Math.abs(stepped / exact(mid) - 1)).toBeGreaterThan(0.15);
    expect((Math.abs(stepped - exact(mid)) * 41) / FRACUNIT).toBeGreaterThan(3);
  });
});

import { describe, expect, it } from '@jest/globals';
import type { Vertex } from '../map/types';
import { ANG90, ANG180, ANG270 } from '../math/angle';
import { FRACUNIT, fromFixed, toFixed } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { addLine } from './segs';
import { ColumnClips, type WallPart, type WallSeg, pointToDist, scaleFromGlobalAngle, segDistance, storeWallRange } from './walls';
import { initViewTables, setupFrame, type ViewSetup } from './view';

/** A seg as both addLine (both ends) and storeWallRange need it. */
type TestSeg = WallSeg & { v2: Vertex };

/** A sector with floor and ceiling heights in map units. */
const sector = (floor: number, ceiling: number): WallSeg['frontsector'] => ({
  floorheight: toFixed(floor),
  ceilingheight: toFixed(ceiling),
  floorpic: 'FLOOR4_8',
  ceilingpic: 'CEIL3_5',
  lightlevel: 160,
});

/**
 * A seg from (x1, y1) to (x2, y2) in map units, between `front` and `back`
 * (null: one-sided). Its sidedef has all three textures, so every piece
 * that exists is drawn.
 */
function segBetween(x1: number, y1: number, x2: number, y2: number, front: WallSeg['frontsector'], back: WallSeg['backsector']) {
  const v1 = { x: toFixed(x1), y: toFixed(y1) };
  const v2 = { x: toFixed(x2), y: toFixed(y2) };
  const sidedef = { toptexture: 'STARTAN3', bottomtexture: 'STEP1', midtexture: back ? '-' : 'STARTAN3' };
  return { v1, v2, angle: pointToAngle2(v1.x, v1.y, v2.x, v2.y), frontsector: front, backsector: back, sidedef } satisfies TestSeg;
}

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
  const room = sector(0, 72);
  /** A one-sided wall from (x1, y1) to (x2, y2), in a room with floor 0 and ceiling 72. */
  const wall = (x1: number, y1: number, x2: number, y2: number) => segBetween(x1, y1, x2, y2, room, null);
  /**
   * Draws the whole seg as addLine sees it, into a window `clips` (default:
   * every column open): each column drawn, as [x, top row, bottom row].
   */
  function draw(view: ViewSetup, seg: TestSeg, clips = new ColumnClips(tables.viewwidth, tables.viewheight)) {
    const span = addLine(tables, view, seg)!;
    const columns: [x: number, yl: number, yh: number][] = [];
    const range = storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, clips, (x, yl, yh) =>
      columns.push([x, yl, yh]),
    );
    return { span, range, columns, clips };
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
    storeWallRange(tables, view, seg, span.angle1, 150, 159, new ColumnClips(320, 168), (x) => xs.push(x));
    expect(xs).toEqual([150, 151, 152, 153, 154, 155, 156, 157, 158, 159]);
  });

  it('raising the eye moves the wall down the screen; a higher ceiling makes it taller', () => {
    const seg = wall(128, 64, 128, -64);
    const high = draw(setupFrame({ x: 0, y: 0, angle: 0 }, toFixed(61)), seg).columns[0]!;
    // 20 units higher: 25 pixels further down, top and bottom.
    expect(high.slice(1)).toEqual([46 + 25, 135 + 25]);
    const tall = draw(viewFrom(0, 0), { ...seg, frontsector: sector(0, 96) }).columns[0]!;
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

describe('ColumnClips: each column\'s open window (ceilingclip / floorclip)', () => {
  const tables = initViewTables();
  const room = sector(0, 72);
  const ahead = segBetween(128, 64, 128, -64, room, null); // rows 46..135 when nothing is in the way
  const view = viewFrom(0, 0);

  /** Draws `seg` into `clips`; returns column x → [top row, bottom row] drawn. */
  function drawInto(seg: TestSeg, clips: ColumnClips) {
    const span = addLine(tables, view, seg)!;
    const drawn = new Map<number, [number, number]>();
    storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, clips, (x, yl, yh) => drawn.set(x, [yl, yh]));
    return drawn;
  }

  it('starts with every column open: ceilingclip −1, floorclip viewheight (R_ClearPlanes)', () => {
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    expect([...clips.ceilingclip].every((v) => v === -1)).toBe(true);
    expect([...clips.floorclip].every((v) => v === tables.viewheight)).toBe(true);
    clips.ceilingclip[7] = 50;
    clips.floorclip[7] = 60;
    clips.clear();
    expect([clips.ceilingclip[7], clips.floorclip[7]]).toEqual([-1, tables.viewheight]);
  });

  it('a wall draws only inside the window: below ceilingclip and above floorclip', () => {
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    // Something nearer has covered rows 0..59 and 100..167 of column 160.
    clips.ceilingclip[160] = 59;
    clips.floorclip[160] = 100;
    const drawn = drawInto(ahead, clips);
    expect(drawn.get(160)).toEqual([60, 99]);
    expect(drawn.get(159)).toEqual([46, 135]); // the next column is wide open
  });

  it('a one-sided wall closes every column it draws in: nothing behind it gets a row', () => {
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    const drawn = drawInto(ahead, clips);
    for (const x of drawn.keys()) {
      expect([x, clips.ceilingclip[x], clips.floorclip[x]]).toEqual([x, tables.viewheight, -1]);
    }
  });

  it('a column whose window has shut draws nothing', () => {
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    clips.ceilingclip[160] = 80;
    clips.floorclip[160] = 81; // no rows left between them
    expect(drawInto(ahead, clips).has(160)).toBe(false);
  });
});

describe('two-sided segs: upper and lower pieces, and the window they leave', () => {
  const tables = initViewTables(); // centery 84
  const view = viewFrom(0, 0); // eyes at 41, facing east
  const room = sector(0, 128);
  /** A two-sided seg 128 ahead, square-on (scale 1.25), from our room into `back`. */
  const opening = (back: WallSeg['frontsector'], sidedef?: Partial<WallSeg['sidedef']>) => {
    const s = segBetween(128, 64, 128, -64, room, back);
    return { ...s, sidedef: { ...s.sidedef, ...sidedef } };
  };

  /** Draws `seg` into fresh clips; returns what column 160 drew, piece by piece, and its window after. */
  function column160(seg: TestSeg) {
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    const span = addLine(tables, view, seg)!;
    const pieces: [part: WallPart, yl: number, yh: number][] = [];
    const range = storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, clips, (x, yl, yh, part) => {
      if (x === 160) pieces.push([part, yl, yh]);
    });
    return { pieces, range, window: [clips.ceilingclip[160], clips.floorclip[160]] };
  }

  it('a step up: the lower is the riser, from the back floor down to ours; the rest stays open', () => {
    // The back floor is 24: 17 below the eye, × 1.25 = 21.25 px below row
    // 84, rounded up to row 106. Our floor (41 below) is row 135.
    const { pieces, window } = column160(opening(sector(24, 128)));
    expect(pieces).toEqual([['bottom', 106, 135]]);
    // Above it nothing is covered (no upper); from row 106 down it is.
    expect(window).toEqual([-1, 106]);
  });

  it('a lower ceiling: the upper is the lintel, from our ceiling down to the back ceiling', () => {
    // Our ceiling 128 is row −24.75 (clipped to 0); the back ceiling 72 is
    // 31 above the eye: row 84 − 38.75 = 45.25, rounded down to 45.
    const { pieces, window } = column160(opening(sector(0, 72)));
    expect(pieces).toEqual([['top', 0, 45]]);
    expect(window).toEqual([45, tables.viewheight]);
  });

  it('a window in a wall: an upper and a lower, and only the gap between them stays open', () => {
    const { pieces, window } = column160(opening(sector(24, 72)));
    expect(pieces).toEqual([
      ['top', 0, 45],
      ['bottom', 106, 135],
    ]);
    expect(window).toEqual([45, 106]); // rows 46..105 open for the room behind
  });

  it('a step down or a higher ceiling has no piece on this side: the far side shows it', () => {
    const { pieces, window } = column160(opening(sector(-24, 200)));
    expect(pieces).toEqual([]);
    // markceiling and markfloor: the floor and ceiling change here, so
    // the window still narrows to the wall's own edges (where the visplanes
    // of Lesson 26 stop): rows 0..135 stay open.
    expect(window).toEqual([-1, 136]);
  });

  it('a closed door: the upper fills from our ceiling to our floor, and the column is shut', () => {
    // The door sector's floor and ceiling are both 0. Its upper runs from
    // our ceiling to its ceiling (row 135.25 → 135); the lower is empty.
    const { pieces, window } = column160(opening(sector(0, 0)));
    expect(pieces).toEqual([['top', 0, 135]]);
    expect(window[0]! + 1).toBeGreaterThanOrEqual(window[1]!); // no rows left between
  });

  it('pixlow steps with the scale: a slanted step is 24 units tall at every column\'s own scale', () => {
    // A slanted opening into a room 24 higher. The riser shrinks towards
    // the far end, and in each column it's 24 × that column's exact scale
    // tall (to the row: each edge rounds on its own, so ±1).
    const seg = segBetween(64, 100, 400, -100, room, sector(24, 128));
    const clips = new ColumnClips(tables.viewwidth, tables.viewheight);
    const span = addLine(tables, view, seg)!;
    const lowers = new Map<number, number>();
    const range = storeWallRange(tables, view, seg, span.angle1, span.x1, span.x2, clips, (x, yl, yh, part) => {
      if (part === 'bottom') lowers.set(x, yh - yl + 1);
    });
    expect(lowers.size).toBe(span.x2 - span.x1 + 1);
    for (const [x, rows] of lowers) {
      const scale = scaleFromGlobalAngle(tables, view, range, (view.viewangle + tables.xtoviewangle[x]!) >>> 0);
      expect([x, Math.abs(rows - (24 * scale) / FRACUNIT) <= 1]).toEqual([x, true]);
    }
    expect(lowers.get(span.x1)!).toBeGreaterThan(lowers.get(span.x2)! * 3);
  });

  it('VANILLA QUIRK: a piece with no texture ("-") draws nothing, and the back room shows through', () => {
    const { pieces, window } = column160(opening(sector(24, 72), { toptexture: '-', bottomtexture: '-' }));
    expect(pieces).toEqual([]);
    // The window only narrows to the wall's edges, so walls behind fill the
    // gap: in vanilla you see the back room's walls where the step should be.
    expect(window).toEqual([-1, 136]);
  });

  it('VANILLA QUIRK: between two sky ceilings there\'s no upper, whatever the heights', () => {
    // Outdoor areas: both ceilings are sky. Vanilla pretends ours is as low
    // as the back one, so the sky isn't cut by a strip of wall.
    const sky = { ...room, ceilingpic: 'F_SKY1' };
    const seg = { ...segBetween(128, 64, 128, -64, sky, { ...sector(0, 72), ceilingpic: 'F_SKY1' }) };
    expect(column160(seg).pieces).toEqual([]);
  });
});

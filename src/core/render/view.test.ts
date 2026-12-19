import { describe, expect, test } from '@jest/globals';
import { ANG45, ANG90, ANG180, ANGLETOFINESHIFT, FINEANGLES } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { finecosine, finesine, finetangent } from '../math/tables';
import { SCREENHEIGHT, SCREENWIDTH } from './Framebuffer';
import { CLIPANGLE } from './bsp';
import { FIELDOFVIEW, initViewTables, pointToX, setupFrame, ST_HEIGHT } from './view';

describe('initViewTables: the screen geometry (R_ExecuteSetViewSize)', () => {
  test('the default view is the full width and 168 rows: the status bar takes the bottom 32', () => {
    const t = initViewTables();
    expect(ST_HEIGHT).toBe(32);
    expect(t.viewwidth).toBe(SCREENWIDTH);
    expect(t.viewheight).toBe(SCREENHEIGHT - ST_HEIGHT);
    expect(t.viewheight).toBe(168);
  });

  test('the centre of the view, as a column and row and in fixed point', () => {
    const t = initViewTables(320, 168);
    expect(t.centerx).toBe(160);
    expect(t.centery).toBe(84);
    expect(t.centerxfrac).toBe(160 * FRACUNIT);
    expect(t.centeryfrac).toBe(84 * FRACUNIT);
  });

  test('projection is centerx in fixed point: with a 90° view, tan 45° = 1', () => {
    expect(initViewTables(320, 168).projection).toBe(160 * FRACUNIT);
    expect(initViewTables(160, 84).projection).toBe(80 * FRACUNIT);
  });

  test('the focal length is centerx / tan(45° and a half step): a hair under centerx', () => {
    // finetangent[3072] is tan of the middle of the fine step just past 45°.
    expect(finetangent[3072]).toBe(65586);
    expect(FIELDOFVIEW).toBe(2048); // fine angles across the whole view: 90°
    const t = initViewTables(320, 168);
    expect(t.focallength).toBe(0x9fe0c6); // 159.878…
    expect(t.focallength).toBeLessThan(t.centerxfrac);
  });
});

/** The viewangletox index for an angle relative to the facing (0 straight ahead, positive left). */
const fine = (angle: number): number => ((angle + ANG90) >>> 0) >>> ANGLETOFINESHIFT;

describe('viewangletox: angle → column (R_InitTextureMapping)', () => {
  const t = initViewTables(320, 168);

  test('one entry per fine angle across the front half-circle', () => {
    expect(t.viewangletox).toHaveLength(FINEANGLES / 2);
  });

  test('never increases: turning the angle left moves the column left', () => {
    for (let i = 1; i < t.viewangletox.length; i++) {
      expect(t.viewangletox[i]).toBeLessThanOrEqual(t.viewangletox[i - 1]!);
    }
  });

  test('straight ahead is the centre column', () => {
    expect(t.viewangletox[fine(0)]).toBe(t.centerx);
    expect(t.viewangletox[fine(0) - 1]).toBe(t.centerx + 1); // one fine angle right
  });

  test('the edges of the 90° view land on the screen edges', () => {
    expect(t.viewangletox[fine(-ANG45 >>> 0)]).toBe(320); // 45° right: the right edge of the last column
    expect(t.viewangletox[fine(ANG45)]).toBe(1); // 45° left: just inside the left edge
    expect(t.viewangletox[fine(ANG45) + 1]).toBe(0); // one fine angle further: column 0
  });

  test('angles beyond the view clamp to the screen edges, so every entry is a usable column edge', () => {
    expect(t.viewangletox[0]).toBe(320); // 90° right
    expect(t.viewangletox[FINEANGLES / 2 - 1]).toBe(0); // 90° left
    expect(Math.min(...t.viewangletox)).toBe(0);
    expect(Math.max(...t.viewangletox)).toBe(320);
  });

  test('a narrower view scales the same shape', () => {
    const half = initViewTables(160, 84);
    expect(half.viewangletox[fine(0)]).toBe(80);
    expect(half.viewangletox[fine(-ANG45 >>> 0)]).toBe(160);
    expect(half.viewangletox[fine(ANG45) + 1]).toBe(0);
  });
});

describe('xtoviewangle: column → angle, and clipangle (R_InitTextureMapping)', () => {
  const t = initViewTables(320, 168);

  test('one entry per column edge: 0 to viewwidth inclusive', () => {
    expect(t.xtoviewangle).toHaveLength(321);
  });

  test('the centre column looks straight ahead', () => {
    expect(t.xtoviewangle[t.centerx]).toBe(0);
  });

  test('the edges are symmetric: just past 45° to the left and to the right', () => {
    expect(t.xtoviewangle[0]).toBe(0x20080000);
    expect(t.xtoviewangle[320]).toBe(-0x20080000 >>> 0);
  });

  test('angles only ever turn right as x grows (they fall, wrapping through 0)', () => {
    for (let x = 1; x <= 320; x++) {
      const step = (t.xtoviewangle[x - 1]! - t.xtoviewangle[x]!) >>> 0; // how far right this column turned
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(ANG45 / 32); // a column is far less than a degree
    }
  });

  test('clipangle is the left edge column\'s angle, and matches Lesson 17\'s constant', () => {
    expect(t.clipangle).toBe(t.xtoviewangle[0]);
    expect(t.clipangle).toBe(CLIPANGLE);
  });

  test('round trip: column → angle → column lands back on the same column', () => {
    for (const view of [t, initViewTables(160, 84), initViewTables(288, 144)]) {
      for (let x = 0; x <= view.viewwidth; x++) {
        expect(view.viewangletox[fine(view.xtoviewangle[x]!)]).toBe(x);
      }
    }
  });

  test('round trip: angle → column → angle within one column, across the whole view', () => {
    for (let i = fine(-t.clipangle >>> 0); i <= fine(t.clipangle); i++) {
      const angle = ((i << ANGLETOFINESHIFT) - ANG90) >>> 0;
      const x = t.viewangletox[i]!;
      const back = t.xtoviewangle[x]!;
      // back is the rightmost angle that lands in column x: never left of
      // the angle itself, and less than a column to its right. Columns
      // near the centre are the widest in angle: about 8 fine angles.
      const diff = (angle - back) | 0;
      expect(diff).toBeGreaterThanOrEqual(0);
      expect(diff).toBeLessThan(9 << ANGLETOFINESHIFT);
    }
  });
});

describe('setupFrame: this frame\'s viewpoint (R_SetupFrame)', () => {
  test('copies the position and facing, and looks up the facing\'s sine and cosine once', () => {
    const angle = (ANG90 + ANG45) >>> 0; // north-west
    const view = setupFrame({ x: 100 * FRACUNIT, y: -50 * FRACUNIT, angle }, 41 * FRACUNIT);
    expect(view).toEqual({
      viewx: 100 * FRACUNIT,
      viewy: -50 * FRACUNIT,
      viewz: 41 * FRACUNIT,
      viewangle: angle,
      viewsin: finesine[angle >>> ANGLETOFINESHIFT],
      viewcos: finecosine[angle >>> ANGLETOFINESHIFT],
    });
    expect(view.viewsin).toBeGreaterThan(0); // north-west: up…
    expect(view.viewcos).toBeLessThan(0); // …and left
  });
});

describe('pointToX: which column a map point lands in', () => {
  const t = initViewTables(320, 168);
  // At the origin, facing east (angle 0): +y is to the left.
  const east = setupFrame({ x: 0, y: 0, angle: 0 }, 0);
  const at = (x: number, y: number) => pointToX(t, east, x * FRACUNIT, y * FRACUNIT);

  test('straight ahead is the centre column', () => {
    expect(at(100, 0)).toBe(160);
  });

  test('left of straight ahead is left of centre, right is right, symmetrically', () => {
    const left = at(100, 20);
    const right = at(100, -20);
    expect(left).toBeLessThan(160);
    expect(right).toBeGreaterThan(160);
    expect(Math.abs(160 - left! - (right! - 160))).toBeLessThanOrEqual(1); // rounding
  });

  test('matches the pinhole formula: x = centerx − (side / ahead) · focal length, rounded up', () => {
    // 20 left at 100 ahead: tan = 0.2, so 160 − 0.2 × 159.88 = 128.02 → 129.
    expect(at(100, 20)).toBe(129);
    // 20 right: 160 + 31.98 = 191.98 → 192. Rounding up makes left and right differ by one.
    expect(at(100, -20)).toBe(192);
  });

  test('the same direction gives the same column at any distance', () => {
    expect(at(1000, 200)).toBe(at(100, 20));
  });

  test('just inside the 45° edges is on screen; past them, or behind, is not', () => {
    expect(at(100, 99)).toBe(2); // 160 − 0.99 × 159.88 = 1.72 → 2
    expect(at(100, -99)).toBe(319); // 160 + 158.28 = 318.28 → 319
    expect(at(100, 101)).toBeNull(); // off the left
    expect(at(100, -101)).toBeNull(); // off the right
    expect(at(-100, 0)).toBeNull(); // behind
    expect(at(0, 100)).toBeNull(); // 90° to the left
  });

  test('turning the view moves where a point lands, the other way', () => {
    const point = [100 * FRACUNIT, 0] as const;
    const turnedLeft = setupFrame({ x: 0, y: 0, angle: ANG45 / 4 }, 0); // 11.25° left
    const turnedRight = setupFrame({ x: 0, y: 0, angle: -ANG45 / 4 >>> 0 }, 0);
    expect(pointToX(t, turnedLeft, ...point)).toBeGreaterThan(160); // the point slides right
    expect(pointToX(t, turnedRight, ...point)).toBeLessThan(160);
    const turnedAround = setupFrame({ x: 0, y: 0, angle: ANG180 }, 0);
    expect(pointToX(t, turnedAround, ...point)).toBeNull();
  });
});

describe('initViewTables: the plane tables (R_ExecuteSetViewSize, the planes part)', () => {
  const t = initViewTables(320, 168);

  test('yslope[y]: how far away, per unit of height, a plane is seen through row y', () => {
    expect(t.yslope).toHaveLength(168);
    // Row 0 is 83.5 rows above the centre line (rows are measured at their
    // middles): a ceiling 1 unit above the eye is 160 / 83.5 = 1.916 away.
    expect(t.yslope[0]).toBe(125577);
    // The rows either side of the horizon look half a row off it: 320 units per unit.
    expect(t.yslope[83]).toBe(320 * FRACUNIT);
    expect(t.yslope[84]).toBe(320 * FRACUNIT);
  });

  test('yslope is the same above and below the centre line: floors and ceilings share it', () => {
    for (let y = 0; y < 84; y++) expect(t.yslope[167 - y]).toBe(t.yslope[y]);
  });

  test('distscale[x]: 1 / cos of the column\'s angle, so a ray to the edge is √2 longer', () => {
    expect(t.distscale).toHaveLength(320);
    expect(t.distscale[160]! / FRACUNIT).toBeCloseTo(1, 3);
    expect(t.distscale[0]! / FRACUNIT).toBeCloseTo(Math.SQRT2, 2);
    expect(t.distscale[319]! / FRACUNIT).toBeCloseTo(Math.SQRT2, 2);
  });
});

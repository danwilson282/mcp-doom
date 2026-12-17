import { describe, expect, it } from '@jest/globals';
import { ANG45, ANG90, ANG180, ANG270, angleToDegrees } from './angle';
import { FRACUNIT, toFixed } from './fixed';
import { pointToAngle, pointToAngle2, SlopeDiv } from './pointToAngle';
import { SLOPERANGE, tantoangle } from './tables';

describe('SlopeDiv', () => {
  it('scales num / den (a slope 0..1) to a tantoangle index 0..SLOPERANGE', () => {
    expect(SlopeDiv(0, FRACUNIT)).toBe(0);
    expect(SlopeDiv(FRACUNIT, 2 * FRACUNIT)).toBe(1024); // 1/2
    expect(SlopeDiv(FRACUNIT, FRACUNIT)).toBe(SLOPERANGE); // 1/1
    expect(SlopeDiv(toFixed(1), toFixed(3))).toBe(682); // 1/3, truncated
  });

  it('gives up (returns SLOPERANGE) when den is too small to divide by', () => {
    expect(SlopeDiv(0, 511)).toBe(SLOPERANGE);
    expect(SlopeDiv(1, 0)).toBe(SLOPERANGE);
  });

  it('clamps slopes steeper than 1', () => {
    expect(SlopeDiv(3 * FRACUNIT, FRACUNIT)).toBe(SLOPERANGE);
  });

  it('works on unsigned values: (num << 3) wraps at 2^32, as in C', () => {
    // VANILLA QUIRK: num = 2^29 (8192 map units) shifted left 3 is 2^32 → 0.
    expect(SlopeDiv(2 ** 29, 2 ** 30)).toBe(0);
  });
});

// Points in map units, converted to fixed. Angles are counter-clockwise from east.
// [name, x, y, expected BAM, why]
const OCTANTS: [string, number, number, number, string][] = [
  ['octant 0 (0°–45°)', 2, 1, tantoangle[1024]!, 'tantoangle[slope 1/2]'],
  ['octant 1 (45°–90°)', 1, 2, ANG90 - 1 - tantoangle[1024]!, 'ANG90 - 1 - t'],
  ['octant 2 (90°–135°)', -1, 2, ANG90 + tantoangle[1024]!, 'ANG90 + t'],
  ['octant 3 (135°–180°)', -2, 1, ANG180 - 1 - tantoangle[1024]!, 'ANG180 - 1 - t'],
  ['octant 4 (180°–225°)', -2, -1, ANG180 + tantoangle[1024]!, 'ANG180 + t'],
  ['octant 5 (225°–270°)', -1, -2, ANG270 - 1 - tantoangle[1024]!, 'ANG270 - 1 - t'],
  ['octant 6 (270°–315°)', 1, -2, ANG270 + tantoangle[1024]!, 'ANG270 + t'],
  ['octant 7 (315°–360°)', 2, -1, 2 ** 32 - tantoangle[1024]!, '-t, wrapped'],
];

describe('pointToAngle in all 8 octants', () => {
  it.each(OCTANTS)('%s: (%d, %d)', (_name, x, y, expected) => {
    const angle = pointToAngle(toFixed(x), toFixed(y));
    expect(angle).toBe(expected);
    expect(angle).toBeGreaterThanOrEqual(0); // always an unsigned BAM angle
  });

  it('pins the canonical BAM values', () => {
    // tantoangle[1024] = 0x12e40520 ≈ 26.565° = atan(1/2)
    const hex = OCTANTS.map(([, x, y]) => pointToAngle(toFixed(x), toFixed(y)).toString(16));
    expect(hex).toEqual(['12e40520', '2d1bfadf', '52e40520', '6d1bfadf', '92e40520', 'ad1bfadf', 'd2e40520', 'ed1bfae0']);
  });

  it('agrees with atan2 to within a fine step', () => {
    for (const [, x, y] of OCTANTS) {
      const degrees = (Math.atan2(y, x) * 180) / Math.PI;
      expect(angleToDegrees(pointToAngle(toFixed(x), toFixed(y)))).toBeCloseTo((degrees + 360) % 360, 1);
    }
  });
});

describe('pointToAngle on the axes and diagonal', () => {
  it('returns 0 for the origin itself', () => {
    expect(pointToAngle(0, 0)).toBe(0);
  });

  it('gets east and south exactly', () => {
    expect(pointToAngle(FRACUNIT, 0)).toBe(0);
    expect(pointToAngle(0, -FRACUNIT)).toBe(ANG270);
  });

  it('VANILLA QUIRK: is one BAM step short for north and west', () => {
    expect(pointToAngle(0, FRACUNIT)).toBe(ANG90 - 1);
    expect(pointToAngle(-FRACUNIT, 0)).toBe(ANG180 - 1);
  });

  it('VANILLA QUIRK: is one step short of ANG45 on the diagonal (x == y goes to octant 1)', () => {
    expect(pointToAngle(FRACUNIT, FRACUNIT)).toBe(ANG45 - 1);
  });
});

describe('pointToAngle2', () => {
  it('measures the angle from (x1, y1) to (x2, y2)', () => {
    const [x1, y1] = [toFixed(100), toFixed(200)];
    expect(pointToAngle2(x1, y1, x1 + toFixed(2), y1 + toFixed(1))).toBe(tantoangle[1024]);
    expect(pointToAngle2(x1, y1, x1, y1 - toFixed(5))).toBe(ANG270);
  });
});

/**
 * "Which way is that point?" Our R_PointToAngle / R_PointToAngle2 (r_main.c)
 * and SlopeDiv (tables.c).
 *
 * tantoangle only covers 0°..45°, so pointToAngle folds any direction into
 * that wedge (by making x and y positive and dividing the smaller by the
 * larger), looks the angle up, then unfolds it into the right octant.
 */
import { ANG90, ANG180, ANG270 } from './angle';
import { SLOPERANGE, tantoangle } from './tables';

/**
 * num / den as a tantoangle index, for 0 <= num <= den: the slope 0..1
 * scaled to 0..SLOPERANGE. Both arguments are unsigned, as in C.
 *
 * Instead of FixedDiv it divides num · 8 by den / 256, which is
 * num / den · 2048 using one cheap integer divide. A den under 512 (less
 * than 1/128 of a map unit) can't be divided by safely, so it gives up and
 * returns SLOPERANGE (45°).
 */
export function SlopeDiv(num: number, den: number): number {
  const d = den >>> 0;
  if (d < 512) return SLOPERANGE;
  // VANILLA QUIRK: num << 3 wraps at 2^32 once num reaches 8192 map units,
  // so angles to very distant points come out wrong. Demos depend on it.
  const ans = Math.floor(((num << 3) >>> 0) / (d >>> 8));
  return ans <= SLOPERANGE ? ans : SLOPERANGE;
}

/**
 * The angle of the vector (x, y) (fixed point) as BAM: 0 is east,
 * counter-clockwise. The original measures from the global viewx/viewy; we
 * take the vector directly and keep the origin in pointToAngle2.
 *
 * Octants are numbered 0..7 counter-clockwise from east. (The original's
 * comments call them 0, 1, 2, 3, 4, 5, 7, 8: there is no "octant 6".)
 */
export function pointToAngle(x: number, y: number): number {
  if (x === 0 && y === 0) return 0;

  // In the octants that end on an axis, the angle is measured back from
  // that axis: ANG90 - 1 - t. VANILLA QUIRK: the - 1 makes due north
  // ANG90 - 1 and the diagonal ANG45 - 1, one step short.
  if (x >= 0) {
    if (y >= 0) {
      return x > y
        ? tantoangle[SlopeDiv(y, x)]! // octant 0
        : (ANG90 - 1 - tantoangle[SlopeDiv(x, y)]!) >>> 0; // octant 1
    }
    y = -y | 0;
    return x > y
      ? -tantoangle[SlopeDiv(y, x)]! >>> 0 // octant 7: 360° - t
      : (ANG270 + tantoangle[SlopeDiv(x, y)]!) >>> 0; // octant 6
  }

  x = -x | 0;
  if (y >= 0) {
    return x > y
      ? (ANG180 - 1 - tantoangle[SlopeDiv(y, x)]!) >>> 0 // octant 3
      : (ANG90 + tantoangle[SlopeDiv(x, y)]!) >>> 0; // octant 2
  }
  y = -y | 0;
  return x > y
    ? (ANG180 + tantoangle[SlopeDiv(y, x)]!) >>> 0 // octant 4
    : (ANG270 - 1 - tantoangle[SlopeDiv(x, y)]!) >>> 0; // octant 5
}

/** The angle from (x1, y1) to (x2, y2), all fixed point. Used by both the renderer and the sim. */
export function pointToAngle2(x1: number, y1: number, x2: number, y2: number): number {
  // VANILLA QUIRK: the differences wrap like C ints for points more than
  // 32767 map units apart.
  return pointToAngle((x2 - x1) | 0, (y2 - y1) | 0);
}

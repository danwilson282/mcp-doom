/**
 * Binary angles (BAM). Our angle constants from tables.h.
 *
 * An angle is an unsigned 32-bit integer where the full circle is 2^32, so
 * 0x40000000 is a quarter turn. In JS an angle is a number in 0..2^32-1,
 * kept unsigned with `>>> 0`. Going past a full turn wraps to 0 by itself,
 * like the C `angle_t` overflowing. 0 is east and angles grow
 * counter-clockwise, as on the automap.
 */

/** Eighth, quarter, half and three-quarter turns. */
export const ANG45 = 0x20000000;
export const ANG90 = 0x40000000;
export const ANG180 = 0x80000000;
export const ANG270 = 0xc0000000;

/** Steps per circle in the trig tables ("fine angles"). */
export const FINEANGLES = 8192;

/** Wraps a fine index into one circle: `i & FINEMASK`. */
export const FINEMASK = FINEANGLES - 1;

/** 2^32 BAM steps → 2^13 fine steps: drop the low 19 bits. */
export const ANGLETOFINESHIFT = 19;

/** a + b as a BAM angle, wrapping past a full turn. Pass a negative b to turn the other way. */
export function angleAdd(a: number, b: number): number {
  return (a + b) >>> 0;
}

/**
 * The trig-table index for an angle: its top 13 bits. The original writes
 * `angle >> ANGLETOFINESHIFT` on an unsigned `angle_t`, which is a logical
 * shift. In JS that is `>>>`: plain `>>` would make every angle from ANG180
 * up a negative index.
 */
export function toFineIndex(angle: number): number {
  return angle >>> ANGLETOFINESHIFT;
}

/** BAM to degrees, for debug output and tests only: never feed this into sim state. */
export function angleToDegrees(angle: number): number {
  return ((angle >>> 0) / 2 ** 32) * 360;
}

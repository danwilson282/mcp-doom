/**
 * 16.16 fixed-point numbers. Our m_fixed.c / m_fixed.h.
 *
 * A fixed value is an int32 JS number whose low 16 bits are a fraction:
 * the integer n means n / 65536. Add and subtract are plain `(a + b) | 0`;
 * only multiply and divide need the helpers here.
 */

/** Number of fraction bits. */
export const FRACBITS = 16;

/** 1.0 in fixed point. */
export const FRACUNIT = 1 << FRACBITS;

/** The int32 limits (limits.h), used as "infinity" by FixedDiv. */
export const MAXINT = 0x7fffffff;
export const MININT = -0x80000000;

/** A whole number of map units as fixed: `x << FRACBITS`, wrapping like a C int. */
export function toFixed(n: number): number {
  return n << FRACBITS;
}

/** Fixed back to a JS float. Debug output and tests only: never feed this into sim state. */
export function fromFixed(f: number): number {
  return f / FRACUNIT;
}

/** A fixed value as a decimal string with five places, e.g. `1.50000`. */
export function fixedToString(f: number): string {
  return fromFixed(f).toFixed(5);
}

/**
 * a × b for fixed values: the 64-bit product shifted right by FRACBITS, then
 * truncated to int32. The original is `((long long) a * b) >> FRACBITS`; on a
 * 386 that was one IMUL (32×32 → 64 bits in EDX:EAX) and one SHRD.
 *
 * JS has no 64-bit integer multiply, and `a * b` is a double that keeps only
 * 53 bits, so we do long multiplication in base 2^16:
 *
 *   a·b       = ah·bh·2^32 + (ah·bl + al·bh)·2^16 + al·bl
 *   a·b >> 16 = ah·bh·2^16 +  ah·bl + al·bh       + (al·bl >>> 16)
 *
 * Every partial product fits in 32 bits, and we only need the result mod
 * 2^32, so Math.imul (an int32 multiply) is exact for each term.
 */
export function FixedMul(a: number, b: number): number {
  const ah = a >> 16; // signed high half
  const al = a & 0xffff; // unsigned low half
  const bh = b >> 16;
  const bl = b & 0xffff;
  // al·bl is at most (2^16 - 1)^2 < 2^32: exact as a double, and its low 16
  // bits fall off the end of the shift. >>> treats it as unsigned.
  const low = (al * bl) >>> 16;
  return ((Math.imul(ah, bh) << 16) + Math.imul(ah, bl) + Math.imul(al, bh) + low) | 0;
}

/** C's abs() on an int. VANILLA QUIRK: abs(MININT) overflows back to MININT. */
function abs32(x: number): number {
  return Math.abs(x) | 0;
}

/**
 * a / b for fixed values. If the answer might not fit in 16 whole bits
 * (|a / b| >= 2^14), saturate to MAXINT or MININT with the sign of a / b.
 * That also turns division by zero into "very big" rather than a crash,
 * which the renderer relies on for edge-on walls.
 */
export function FixedDiv(a: number, b: number): number {
  // VANILLA QUIRK: the guard is conservative. It fires for any quotient of
  // 16384 or more, although up to 32767 would fit.
  if (abs32(a) >> 14 >= abs32(b)) return (a ^ b) < 0 ? MININT : MAXINT;
  return FixedDiv2(a, b);
}

/**
 * The unguarded division, `((long long) a << FRACBITS) / b`, truncated toward
 * zero like C's `/`. linuxdoom does this one in doubles; so do we, exactly:
 * a · 2^16 is at most 2^47 (an exact double), and the rounding error of one
 * double divide is far smaller than the gap to the next integer, so
 * Math.trunc lands on the same integer as 64-bit integer division.
 */
function FixedDiv2(a: number, b: number): number {
  // VANILLA QUIRK: out-of-range results wrap to int32, as in Chocolate Doom.
  // linuxdoom calls I_Error("FixedDiv: divide by zero") instead.
  return Math.trunc((a * FRACUNIT) / b) | 0;
}

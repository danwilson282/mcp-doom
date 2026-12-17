import { describe, expect, it } from '@jest/globals';
import { FixedDiv, FixedMul, FRACBITS, FRACUNIT, fixedToString, fromFixed, MAXINT, MININT, toFixed } from './fixed';

describe('fixed-point constants', () => {
  it('uses 16 fraction bits, so one is 0x10000', () => {
    expect(FRACBITS).toBe(16);
    expect(FRACUNIT).toBe(0x10000);
    expect(FRACUNIT).toBe(1 << FRACBITS);
  });

  it('has the int32 limits from limits.h', () => {
    expect(MAXINT).toBe(0x7fffffff);
    expect(MININT).toBe(-0x80000000);
  });
});

describe('toFixed / fromFixed / fixedToString', () => {
  it('converts a whole map unit to fixed with << FRACBITS', () => {
    expect(toFixed(1)).toBe(0x10000);
    expect(toFixed(-1)).toBe(-0x10000);
    expect(toFixed(1024)).toBe(0x4000000);
  });

  it('wraps like a C int when the whole part needs more than 16 bits', () => {
    // 32768 << 16 is 2^31, one past MAXINT, so it wraps to MININT.
    expect(toFixed(32768)).toBe(MININT);
  });

  it('turns fixed back into a JS number, for debugging only', () => {
    expect(fromFixed(0x18000)).toBe(1.5);
    expect(fromFixed(-0x8000)).toBe(-0.5);
    expect(fromFixed(1)).toBe(1 / 65536);
  });

  it('prints fixed values with five decimal places', () => {
    expect(fixedToString(0x18000)).toBe('1.50000');
    expect(fixedToString(-0x8000)).toBe('-0.50000');
    expect(fixedToString(MAXINT)).toBe('32767.99998');
    expect(fixedToString(MININT)).toBe('-32768.00000');
  });
});

describe('FixedMul', () => {
  // [a, b, expected, why]
  const cases: [number, number, number, string][] = [
    [0x18000, 0x20000, 0x30000, '1.5 × 2 = 3'],
    [-0x18000, 0x20000, -0x30000, '-1.5 × 2 = -3'],
    [0x8000, 0x8000, 0x4000, '0.5 × 0.5 = 0.25'],
    [FRACUNIT, 0x12345, 0x12345, '1 × x = x'],
    [1, 1, 0, 'the smallest step squared rounds down to 0'],
    [-1, 1, -1, '>> rounds toward minus infinity, not toward 0'],
    [toFixed(100), toFixed(400), -1673527296, '40000 does not fit in 16 whole bits: wraps'],
    [MAXINT, MAXINT, -0x10000, 'top bits of the 64-bit product are dropped'],
    [MININT, MININT, 0, '2^62 >> 16 = 2^46, whose low 32 bits are 0'],
    [MININT, -FRACUNIT, MININT, '-32768 × -1 = 32768 wraps back to MININT'],
    [0x40000001, 0x3fffffff, -1, 'product 2^60 - 1 needs 60 exact bits'],
  ];

  it.each(cases)('FixedMul(%i, %i) = %i (%s)', (a, b, expected) => {
    expect(FixedMul(a, b)).toBe(expected);
  });

  it('is commutative', () => {
    for (const [a, b] of cases) expect(FixedMul(b, a)).toBe(FixedMul(a, b));
  });
});

describe('FixedDiv', () => {
  const cases: [number, number, number, string][] = [
    [0x30000, 0x20000, 0x18000, '3 / 2 = 1.5'],
    [FRACUNIT, 0x30000, 0x5555, '1 / 3 truncates'],
    [-FRACUNIT, 0x30000, -0x5555, 'division truncates toward 0 (FixedMul floors)'],
    [0x12345, FRACUNIT, 0x12345, 'x / 1 = x'],
    [toFixed(16383), FRACUNIT, toFixed(16383), 'just under the guard: divides normally'],
    [MININT, FRACUNIT, MININT, '-32768 / 1 fits exactly'],
  ];

  it.each(cases)('FixedDiv(%i, %i) = %i (%s)', (a, b, expected) => {
    expect(FixedDiv(a, b)).toBe(expected);
  });

  // The guard: (abs(a) >> 14) >= abs(b) means |a / b| >= 2^14, so the
  // answer might not fit. Saturate instead, keeping the sign of a / b.
  const saturating: [number, number, number, string][] = [
    [FRACUNIT, 0, MAXINT, '1 / 0'],
    [-FRACUNIT, 0, MININT, '-1 / 0'],
    [0, 0, MAXINT, '0 / 0 passes the guard (0 >= 0), so MAXINT'],
    [toFixed(20000), FRACUNIT / 2, MAXINT, '20000 / 0.5 = 40000 does not fit'],
    [toFixed(-20000), FRACUNIT / 2, MININT, '-20000 / 0.5'],
    [toFixed(16384), FRACUNIT, MAXINT, 'VANILLA QUIRK: 16384 would fit, but the guard is conservative'],
    [FRACUNIT, MININT, MININT, 'VANILLA QUIRK: abs(MININT) is MININT, so the guard always fires'],
  ];

  it.each(saturating)('FixedDiv(%i, %i) saturates to %i (%s)', (a, b, expected) => {
    expect(FixedDiv(a, b)).toBe(expected);
  });

  it('wraps like Chocolate Doom when MININT slips past the guard', () => {
    // VANILLA QUIRK: abs(MININT) >> 14 is negative, so the guard never fires
    // for a = MININT. -32768 / (1/65536) = -2^31 · 2^16 = -2^47, whose low
    // 32 bits are 0. (linuxdoom calls I_Error here; DOS would fault.)
    expect(FixedDiv(MININT, 1)).toBe(0);
  });
});

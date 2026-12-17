import { describe, expect, it } from '@jest/globals';
import { FixedDiv, FixedMul, MAXINT, MININT } from './fixed';

/**
 * Lesson 05's "Done when": FixedMul (and FixedDiv) match an exact BigInt
 * reference for 100k seeded random pairs. BigInt is the obviously-correct
 * (and slow) version of the C 64-bit maths.
 */

const PAIRS = 100_000;

/** The original's FixedMul, transliterated with exact 64-bit BigInt maths. */
function referenceMul(a: number, b: number): number {
  // BigInt >> is arithmetic (floors), like C on every compiler id used.
  return Number(BigInt.asIntN(32, (BigInt(a) * BigInt(b)) >> 16n));
}

/** The original's FixedDiv (Chocolate Doom's 64-bit form) in BigInt. */
function referenceDiv(a: number, b: number): number {
  // C's abs(MININT) is MININT; BigInt.asIntN reproduces that overflow.
  const abs = (x: number) => Number(BigInt.asIntN(32, BigInt(Math.abs(x))));
  if (abs(a) >> 14 >= abs(b)) return (a ^ b) < 0 ? MININT : MAXINT;
  // BigInt / truncates toward zero, like C.
  return Number(BigInt.asIntN(32, (BigInt(a) << 16n) / BigInt(b)));
}

/**
 * A seeded xorshift32 generator for test inputs. Tests may use their own
 * PRNG; core must only ever use the RNG table (Lesson 07).
 */
function xorshift32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return s | 0;
  };
}

/**
 * Uniform int32s are almost all huge, so mix in small magnitudes too: shift
 * a random value right by 0–31 bits, keeping its sign.
 */
function randomPairs(seed: number, count: number): [number, number][] {
  const next = xorshift32(seed);
  const value = () => next() >> (next() & 31);
  return Array.from({ length: count }, () => [value(), value()]);
}

/** MININT / 0 slips past the guard and crashes the original, so skip it. */
const divisible = ([a, b]: [number, number]) => !(a === MININT && b === 0);

const EDGES = [0, 1, -1, 0x7fff, 0x8000, 0xffff, 0x10000, -0x10000, 0x7fffffff, -0x80000000, -0x7fffffff];

describe('FixedMul vs BigInt reference', () => {
  it('matches on every pair of edge values', () => {
    for (const a of EDGES) for (const b of EDGES) expect([a, b, FixedMul(a, b)]).toEqual([a, b, referenceMul(a, b)]);
  });

  it(`matches on ${PAIRS} seeded random pairs`, () => {
    const mismatches = randomPairs(0x5eed, PAIRS).filter(([a, b]) => FixedMul(a, b) !== referenceMul(a, b));
    expect(mismatches.slice(0, 5)).toEqual([]);
  });
});

describe('FixedDiv vs BigInt reference', () => {
  it('matches on every pair of edge values', () => {
    const pairs = EDGES.flatMap((a) => EDGES.map((b): [number, number] => [a, b])).filter(divisible);
    for (const [a, b] of pairs) expect([a, b, FixedDiv(a, b)]).toEqual([a, b, referenceDiv(a, b)]);
  });

  it(`matches on ${PAIRS} seeded random pairs`, () => {
    const pairs = randomPairs(0xd17, PAIRS).filter(divisible);
    const mismatches = pairs.filter(([a, b]) => FixedDiv(a, b) !== referenceDiv(a, b));
    expect(mismatches.slice(0, 5)).toEqual([]);
  });
});

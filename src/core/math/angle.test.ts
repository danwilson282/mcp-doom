import { describe, expect, it } from '@jest/globals';
import {
  ANG45,
  ANG90,
  ANG180,
  ANG270,
  angleAdd,
  angleToDegrees,
  ANGLETOFINESHIFT,
  FINEANGLES,
  FINEMASK,
  toFineIndex,
} from './angle';

describe('BAM constants', () => {
  it('splits the 2^32 circle into quarters', () => {
    expect(ANG45).toBe(0x20000000);
    expect(ANG90).toBe(0x40000000);
    expect(ANG180).toBe(0x80000000);
    expect(ANG270).toBe(0xc0000000);
    expect(ANG90 * 4).toBe(2 ** 32);
  });

  it('keeps angles unsigned: ANG180 and up are positive numbers, not negative int32s', () => {
    expect(ANG180).toBeGreaterThan(0);
    expect(ANG270).toBeGreaterThan(ANG180);
  });
});

describe('angleAdd', () => {
  it('adds angles that stay inside one turn', () => {
    expect(angleAdd(ANG45, ANG45)).toBe(ANG90);
    expect(angleAdd(ANG90, ANG180)).toBe(ANG270);
  });

  it('wraps past a full turn for free', () => {
    expect(angleAdd(ANG270, ANG90)).toBe(0);
    expect(angleAdd(ANG270, ANG180)).toBe(ANG90);
  });

  it('turns right by adding a negative angle, wrapping below zero', () => {
    expect(angleAdd(0, -1)).toBe(0xffffffff);
    expect(angleAdd(ANG45, -ANG90)).toBe(ANG270 + ANG45);
  });

  it('treats int32 bit patterns as the same angle', () => {
    // The sim often stores angles in signed ints; 0x80000000 | 0 is -2^31.
    expect(angleAdd(ANG180 | 0, 0)).toBe(ANG180);
  });
});

describe('fine angles', () => {
  it('has 8192 fine steps per circle, and a mask to wrap an index', () => {
    expect(FINEANGLES).toBe(8192);
    expect(FINEMASK).toBe(8191);
    expect(ANGLETOFINESHIFT).toBe(19);
    expect(2 ** (32 - ANGLETOFINESHIFT)).toBe(FINEANGLES);
  });

  it('turns a BAM angle into a fine index by keeping its top 13 bits', () => {
    expect(toFineIndex(0)).toBe(0);
    expect(toFineIndex(ANG90)).toBe(2048);
    expect(toFineIndex(ANG180)).toBe(4096);
    expect(toFineIndex(ANG270)).toBe(6144);
    expect(toFineIndex(0xffffffff)).toBe(8191);
    expect(toFineIndex(ANG90 + (1 << 19) - 1)).toBe(2048); // sub-step bits fall away
  });

  it('never gives a negative index, even for angles stored as negative int32s', () => {
    expect(toFineIndex(ANG270 | 0)).toBe(6144);
    expect(toFineIndex(-1)).toBe(8191);
  });
});

describe('angleToDegrees (debug only)', () => {
  it('converts BAM to degrees for printing', () => {
    expect(angleToDegrees(0)).toBe(0);
    expect(angleToDegrees(ANG90)).toBe(90);
    expect(angleToDegrees(ANG270)).toBe(270);
    expect(angleToDegrees(ANG45 | 0)).toBe(45);
    expect(angleToDegrees(ANG180 | 0)).toBe(180);
  });
});

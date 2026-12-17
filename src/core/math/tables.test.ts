import { describe, expect, it } from '@jest/globals';
import { ANG45, ANG90, FINEANGLES, toFineIndex } from './angle';
import { FRACUNIT } from './fixed';
import { finecosine, finesine, finetangent, SLOPERANGE, tantoangle } from './tables';

describe('finesine', () => {
  it('has a circle and a quarter of entries, as fixed-point int32s', () => {
    expect(finesine).toBeInstanceOf(Int32Array);
    expect(finesine.length).toBe((5 * FINEANGLES) / 4);
    expect(finesine.length).toBe(10240);
  });

  it('matches known values from tables.c', () => {
    // Each entry is sin((i + 0.5) · 2π / 8192): the middle of its step, not the start.
    expect(finesine[0]).toBe(25);
    expect(finesine[1]).toBe(75);
    expect(finesine[1024]).toBe(46358); // just past 45°: 65536 · sin(45.02°) = 46358.7, truncated
    expect(finesine[2047]).toBe(65535);
    expect(finesine[2048]).toBe(65535);
    expect(finesine[4096]).toBe(-25);
    expect(finesine[6144]).toBe(-65535);
    expect(finesine[10239]).toBe(65535);
  });

  it('never reaches exactly FRACUNIT, because no entry sits exactly on 90°', () => {
    expect(Math.max(...finesine)).toBe(FRACUNIT - 1);
    expect(Math.min(...finesine)).toBe(-(FRACUNIT - 1));
  });
});

describe('finecosine', () => {
  it('is a view into finesine a quarter turn later, not a copy', () => {
    expect(finecosine.buffer).toBe(finesine.buffer);
    expect(finecosine.byteOffset).toBe((FINEANGLES / 4) * Int32Array.BYTES_PER_ELEMENT);
    expect(finecosine.length).toBe(FINEANGLES);
  });

  it('is finesine shifted by 2048 entries for every fine angle', () => {
    for (let i = 0; i < FINEANGLES; i++) {
      if (finecosine[i] !== finesine[i + 2048]) throw new Error(`differs at ${i}`);
    }
  });

  it('gives cos(0) ≈ 1 and cos(90°) ≈ 0', () => {
    expect(finecosine[toFineIndex(0)]).toBe(65535);
    expect(finecosine[toFineIndex(ANG90)]).toBe(-25);
  });
});

describe('finetangent', () => {
  it('covers -90°..+90° in 4096 entries', () => {
    expect(finetangent).toBeInstanceOf(Int32Array);
    expect(finetangent.length).toBe(FINEANGLES / 2);
  });

  it('matches known values from tables.c', () => {
    // Index i is the angle (i - 2048 + 0.5) fine steps, so entry 2048 is just past 0°.
    expect(finetangent[0]).toBe(-170910304);
    expect(finetangent[2047]).toBe(-25);
    expect(finetangent[2048]).toBe(25);
    expect(finetangent[3072]).toBe(65586); // just past 45°: tan ≈ 1.0008
    expect(finetangent[4095]).toBe(170910304);
  });

  it('is exactly antisymmetric around its middle', () => {
    for (let i = 0; i < 2048; i++) expect(finetangent[4095 - i]).toBe(-finetangent[i]!);
  });
});

describe('tantoangle', () => {
  it('maps slopes 0..SLOPERANGE (0..1) to unsigned angles 0..ANG45', () => {
    expect(SLOPERANGE).toBe(2048);
    expect(tantoangle).toBeInstanceOf(Uint32Array);
    expect(tantoangle.length).toBe(SLOPERANGE + 1);
    expect(tantoangle[0]).toBe(0);
    expect(tantoangle[SLOPERANGE]).toBe(ANG45);
  });

  it('matches known values from tables.c', () => {
    expect(tantoangle[1]).toBe(333772);
    expect(tantoangle[1024]).toBe(316933408); // atan(0.5) ≈ 26.565°
    expect(tantoangle[2047]).toBe(536704000);
  });

  it('only ever increases', () => {
    for (let i = 1; i <= SLOPERANGE; i++) expect(tantoangle[i]!).toBeGreaterThan(tantoangle[i - 1]!);
  });
});

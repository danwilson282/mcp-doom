import { describe, expect, it } from '@jest/globals';
import { buildWad, type LumpSpec } from '../../../test/helpers/wadBuilder';
import { Wad } from '../wad/Wad';
import { FLATSIZE, loadFlats, tileFlat } from './flats';
import { Framebuffer } from './Framebuffer';

/** A flat filled with one colour. */
const flat = (name: string, color: number): LumpSpec => ({ name, data: new Uint8Array(FLATSIZE).fill(color) });

const wadOf = (lumps: LumpSpec[]) => Wad.fromBuffer(buildWad(lumps));

describe('loadFlats: every lump between F_START and F_END, numbered from 0', () => {
  const wad = wadOf([
    { name: 'PLAYPAL', data: [1, 2, 3] },
    { name: 'F_START' },
    flat('FLOOR0_1', 10),
    { name: 'F1_START' }, // a sub-marker: counts as a flat (vanilla's plain index range)
    flat('NUKAGE1', 20),
    flat('F_SKY1', 30),
    { name: 'F1_END' },
    { name: 'F_END' },
    flat('FLOOR0_1', 99), // outside the range: not a flat
  ]);
  const flats = loadFlats(wad);

  it('numbers flats from the lump after F_START, sub-markers included', () => {
    expect(flats.firstflat).toBe(2);
    expect(flats.numflats).toBe(5);
    expect(flats.names).toEqual(['FLOOR0_1', 'F1_START', 'NUKAGE1', 'F_SKY1', 'F1_END']);
  });

  it('looks names up case-insensitively, -1 when missing (R_FlatNumForName without the I_Error)', () => {
    expect(flats.checkNumForName('NUKAGE1')).toBe(2);
    expect(flats.checkNumForName('nukage1')).toBe(2);
    expect(flats.checkNumForName('F_SKY1')).toBe(3);
    expect(flats.checkNumForName('NOPE')).toBe(-1);
    expect(() => flats.numForName('NOPE')).toThrow('NOPE not found');
  });

  it('returns a flat as 64×64 palette indices, row-major, from its own lump', () => {
    const pixels = flats.flat(flats.numForName('FLOOR0_1'));
    expect(pixels).toHaveLength(FLATSIZE);
    expect(pixels.every((c) => c === 10)).toBe(true); // not the 99s after F_END
  });

  it('pads a short lump (a sub-marker) with 0, so drawing it never reads past the end', () => {
    const marker = flats.flat(flats.numForName('F1_START'));
    expect(marker).toHaveLength(FLATSIZE);
    expect(marker.every((c) => c === 0)).toBe(true);
  });

  it('lets a later flat of the same name win, as W_CheckNumForName does', () => {
    const dup = loadFlats(wadOf([{ name: 'F_START' }, flat('FLAT1', 1), flat('FLAT1', 2), { name: 'F_END' }]));
    expect(dup.checkNumForName('FLAT1')).toBe(1);
    expect(dup.flat(1)[0]).toBe(2);
  });

  it('needs both markers', () => {
    expect(() => loadFlats(wadOf([flat('FLAT1', 1), { name: 'F_END' }]))).toThrow('F_START');
  });
});

describe('tileFlat', () => {
  it('repeats the flat across the rows asked for, and leaves the rest', () => {
    const fb = new Framebuffer();
    fb.clear(9);
    tileFlat(fb, Uint8Array.from({ length: FLATSIZE }, (_, i) => (i === 64 + 2 ? 1 : 0)), 100);
    const marks = [...fb.pixels.keys()].filter((i) => fb.pixels[i] === 1).map((i) => [i % 320, Math.trunc(i / 320)]);
    expect(marks).toEqual([1, 65].flatMap((y) => [2, 66, 130, 194, 258].map((x) => [x, y])));
    expect([fb.getPixel(0, 99), fb.getPixel(0, 100)]).toEqual([0, 9]);
  });
});

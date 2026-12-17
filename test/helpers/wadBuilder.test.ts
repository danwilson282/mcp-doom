import { describe, expect, it } from '@jest/globals';
import { BinaryReader } from '../../src/core/wad/BinaryReader';
import { buildWad } from './wadBuilder';

/** Reads 4 ASCII bytes (the header magic). */
function magic(r: BinaryReader): string {
  return String.fromCharCode(r.u8(), r.u8(), r.u8(), r.u8());
}

describe('buildWad', () => {
  it('writes header, lump data, then the directory', () => {
    const buf = buildWad([
      { name: 'ONE', data: [1, 2, 3] },
      { name: 'TWO', data: [9] },
    ]);
    const r = new BinaryReader(buf);

    expect(magic(r)).toBe('PWAD');
    expect(r.i32()).toBe(2); // numlumps
    const infotableofs = r.i32();
    expect(infotableofs).toBe(12 + 3 + 1); // header + both lump bodies
    expect(buf.byteLength).toBe(infotableofs + 2 * 16);

    // Lump bodies, back to back right after the header.
    expect([r.u8(), r.u8(), r.u8(), r.u8()]).toEqual([1, 2, 3, 9]);

    // Directory: filepos, size, name.
    expect([r.i32(), r.i32(), r.name8()]).toEqual([12, 3, 'ONE']);
    expect([r.i32(), r.i32(), r.name8()]).toEqual([15, 1, 'TWO']);
    expect(r.remaining).toBe(0);
  });

  it('can write an IWAD, and an empty WAD', () => {
    const r = new BinaryReader(buildWad([], { type: 'IWAD' }));
    expect(magic(r)).toBe('IWAD');
    expect(r.i32()).toBe(0);
    expect(r.i32()).toBe(12);
    expect(r.remaining).toBe(0);
  });

  it('gives zero-size marker lumps the current data offset', () => {
    const r = new BinaryReader(
      buildWad([
        { name: 'A', data: [7, 7] },
        { name: 'M_START' }, // no data, like a namespace marker
      ]),
    );
    r.seek(14); // 12-byte header + 2 data bytes
    expect([r.i32(), r.i32(), r.name8()]).toEqual([12, 2, 'A']);
    expect([r.i32(), r.i32(), r.name8()]).toEqual([14, 0, 'M_START']);
  });
});

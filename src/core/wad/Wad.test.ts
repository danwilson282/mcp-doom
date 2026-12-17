import { describe, expect, it } from '@jest/globals';
import { BinaryWriter } from '../../../test/helpers/BinaryWriter';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { Wad } from './Wad';

/** A raw 12-byte header with arbitrary (possibly bogus) fields. */
function header(magic: string, numlumps: number, infotableofs: number): ArrayBuffer {
  return new BinaryWriter()
    .bytes(Uint8Array.from(magic, (c) => c.charCodeAt(0)))
    .i32(numlumps)
    .i32(infotableofs)
    .toArrayBuffer();
}

describe('Wad.fromBuffer: header', () => {
  it('reads the type, lump count and directory offset', () => {
    const wad = Wad.fromBuffer(buildWad([{ name: 'A', data: [1, 2, 3, 4] }], { type: 'IWAD' }));
    expect(wad.header).toEqual({ type: 'IWAD', numlumps: 1, infotableofs: 16 });
  });

  it('accepts PWADs and empty WADs', () => {
    expect(Wad.fromBuffer(buildWad([])).header).toEqual({
      type: 'PWAD',
      numlumps: 0,
      infotableofs: 12,
    });
  });

  it('rejects a file without an IWAD/PWAD id', () => {
    expect(() => Wad.fromBuffer(header('ZWAD', 0, 12))).toThrow(/doesn't have IWAD or PWAD id/);
    // The magic is case-sensitive, as in W_AddFile's strncmp.
    expect(() => Wad.fromBuffer(header('iwad', 0, 12))).toThrow(/IWAD or PWAD/);
  });

  it('rejects a file too short to hold a header', () => {
    expect(() => Wad.fromBuffer(new ArrayBuffer(11))).toThrow(/too short/);
  });

  it('rejects a directory that does not fit in the file', () => {
    // Claims 1 lump (16 bytes) at offset 12, but the file ends at 12.
    expect(() => Wad.fromBuffer(header('PWAD', 1, 12))).toThrow(/directory/);
    expect(() => Wad.fromBuffer(header('PWAD', 0, 13))).toThrow(/directory/);
    expect(() => Wad.fromBuffer(header('PWAD', -1, 12))).toThrow(/numlumps/);
  });
});

describe('Wad.fromBuffer: directory', () => {
  it('lists every lump in directory order, with its position and size', () => {
    const wad = Wad.fromBuffer(
      buildWad([
        { name: 'PLAYPAL', data: [1, 2, 3] },
        { name: 'F_START' },
        { name: 'TEXTURE1', data: [4, 5] }, // a full 8-char name, no \0
      ]),
    );
    expect(wad.lumps).toEqual([
      { name: 'PLAYPAL', filepos: 12, size: 3 },
      { name: 'F_START', filepos: 15, size: 0 },
      { name: 'TEXTURE1', filepos: 15, size: 2 },
    ]);
  });

  it('rejects a lump whose bytes lie outside the file', () => {
    // One directory entry at offset 12 claiming 100 bytes at filepos 0.
    const buf = new BinaryWriter()
      .bytes(Uint8Array.from('PWAD', (c) => c.charCodeAt(0)))
      .i32(1)
      .i32(12)
      .i32(0) // filepos
      .i32(100) // size: runs past the 28-byte file
      .name8('BIG')
      .toArrayBuffer();
    expect(() => Wad.fromBuffer(buf)).toThrow(/lump 0 "BIG".*outside the file/);
  });
});

describe('Wad#findLumpIndex', () => {
  const wad = Wad.fromBuffer(
    buildWad([
      { name: 'PLAYPAL', data: [1] }, // 0
      { name: 'MAP01', data: [2] }, // 1: the "IWAD" copy
      { name: 'TEXTURE1', data: [3] }, // 2
      { name: 'MAP01', data: [4] }, // 3: the "PWAD" copy, loaded later
      { name: 'lower', data: [5] }, // 4: a lowercase name in the directory
    ]),
  );

  it('finds a lump by name', () => {
    expect(wad.findLumpIndex('PLAYPAL')).toBe(0);
    expect(wad.findLumpIndex('TEXTURE1')).toBe(2);
  });

  it('upper-cases the name you ask for', () => {
    expect(wad.findLumpIndex('playpal')).toBe(0);
    expect(wad.findLumpIndex('TexTure1')).toBe(2);
  });

  it('returns -1 for a missing lump', () => {
    expect(wad.findLumpIndex('COLORMAP')).toBe(-1);
    expect(wad.findLumpIndex('')).toBe(-1);
  });

  it('returns the LAST match, so later lumps override earlier ones', () => {
    expect(wad.findLumpIndex('MAP01')).toBe(3);
  });

  it('searches backwards from `from`, to reach earlier copies', () => {
    expect(wad.findLumpIndex('MAP01', 3)).toBe(3); // inclusive
    expect(wad.findLumpIndex('MAP01', 2)).toBe(1);
    expect(wad.findLumpIndex('MAP01', 0)).toBe(-1);
  });

  it('VANILLA QUIRK: only the query is upper-cased, so a lowercase directory name is unfindable', () => {
    expect(wad.findLumpIndex('lower')).toBe(-1);
    expect(wad.findLumpIndex('LOWER')).toBe(-1);
  });

  it('VANILLA QUIRK: names longer than 8 characters are truncated before matching', () => {
    expect(wad.findLumpIndex('TEXTURE1_EXTRA')).toBe(2);
  });
});

describe('Wad#getLump', () => {
  const buf = buildWad([
    { name: 'F_START' },
    { name: 'DATA', data: [10, 20, 30] },
  ]);
  const wad = Wad.fromBuffer(buf);

  it("returns the lump's bytes", () => {
    expect(Array.from(wad.getLump('data'))).toEqual([10, 20, 30]);
  });

  it('returns a zero-copy view into the WAD buffer', () => {
    const bytes = wad.getLump('DATA');
    expect(bytes.buffer).toBe(buf);
    expect(bytes.byteOffset).toBe(12);
    expect(bytes.byteLength).toBe(3);
  });

  it('returns an empty view for a marker lump', () => {
    expect(wad.getLump('F_START').byteLength).toBe(0);
  });

  it('throws a clear error for a missing lump', () => {
    expect(() => wad.getLump('PLAYPAL')).toThrow('Wad: lump "PLAYPAL" not found');
  });
});

describe('Wad#lumpData', () => {
  const wad = Wad.fromBuffer(
    buildWad([
      { name: 'THINGS', data: [1, 2] },
      { name: 'THINGS', data: [3, 4, 5] },
    ]),
  );

  it('returns the bytes of a lump by its index, even when names repeat', () => {
    expect([...wad.lumpData(0)]).toEqual([1, 2]);
    expect([...wad.lumpData(1)]).toEqual([3, 4, 5]);
  });

  it('throws for an index outside the directory', () => {
    expect(() => wad.lumpData(2)).toThrow('Wad: lump index 2 out of range (2 lumps)');
    expect(() => wad.lumpData(-1)).toThrow('out of range');
  });
});

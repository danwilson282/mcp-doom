import { describe, expect, it } from '@jest/globals';
import { BinaryReader } from '../../src/core/wad/BinaryReader';
import { BinaryWriter } from './BinaryWriter';

describe('BinaryWriter', () => {
  it('writes little-endian bytes', () => {
    const buf = new BinaryWriter().u16(0x1234).i32(-2).toArrayBuffer();
    expect([...new Uint8Array(buf)]).toEqual([0x34, 0x12, 0xfe, 0xff, 0xff, 0xff]);
  });

  it('pads short names with nulls and writes 8-char names unterminated', () => {
    const buf = new BinaryWriter().name8('SKY1').name8('TEXTURE1').toArrayBuffer();
    expect([...new Uint8Array(buf)]).toEqual([
      0x53, 0x4b, 0x59, 0x31, 0, 0, 0, 0,
      0x54, 0x45, 0x58, 0x54, 0x55, 0x52, 0x45, 0x31,
    ]);
  });

  it('rejects names longer than 8 characters or outside ASCII', () => {
    expect(() => new BinaryWriter().name8('TOOLONGNAME')).toThrow(RangeError);
    expect(() => new BinaryWriter().name8('CAFÉ')).toThrow(RangeError);
  });

  it('rejects integers that do not fit the field', () => {
    expect(() => new BinaryWriter().u8(256)).toThrow(RangeError);
    expect(() => new BinaryWriter().i16(32768)).toThrow(RangeError);
    expect(() => new BinaryWriter().u16(-1)).toThrow(RangeError);
    expect(() => new BinaryWriter().i32(2 ** 31)).toThrow(RangeError);
    expect(() => new BinaryWriter().u32(2 ** 32)).toThrow(RangeError);
    expect(() => new BinaryWriter().u16(1.5)).toThrow(RangeError);
  });

  it('appends raw bytes and reports its length', () => {
    const w = new BinaryWriter().u8(1).bytes(new Uint8Array([2, 3]));
    expect(w.length).toBe(3);
    expect([...new Uint8Array(w.toArrayBuffer())]).toEqual([1, 2, 3]);
  });
});

describe('BinaryWriter → BinaryReader round trip', () => {
  it('reads back every type at its extremes', () => {
    const buf = new BinaryWriter()
      .u8(0).u8(255)
      .i16(-32768).i16(32767)
      .u16(0).u16(65535)
      .i32(-(2 ** 31)).i32(2 ** 31 - 1)
      .u32(0).u32(2 ** 32 - 1)
      .name8('').name8('E1M1').name8('TEXTURE2')
      .toArrayBuffer();

    const r = new BinaryReader(buf);
    expect([r.u8(), r.u8()]).toEqual([0, 255]);
    expect([r.i16(), r.i16()]).toEqual([-32768, 32767]);
    expect([r.u16(), r.u16()]).toEqual([0, 65535]);
    expect([r.i32(), r.i32()]).toEqual([-(2 ** 31), 2 ** 31 - 1]);
    expect([r.u32(), r.u32()]).toEqual([0, 2 ** 32 - 1]);
    expect([r.name8(), r.name8(), r.name8()]).toEqual(['', 'E1M1', 'TEXTURE2']);
    expect(r.remaining).toBe(0);
  });

  it('round-trips a directory-entry-shaped record (filepos, size, name)', () => {
    const buf = new BinaryWriter().i32(12).i32(10752).name8('PLAYPAL').toArrayBuffer();
    const r = new BinaryReader(buf);
    expect({ filepos: r.i32(), size: r.i32(), name: r.name8() }).toEqual({
      filepos: 12,
      size: 10752,
      name: 'PLAYPAL',
    });
  });
});

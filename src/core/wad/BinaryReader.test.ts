import { describe, expect, it } from '@jest/globals';
import { BinaryReader } from './BinaryReader';

/** An ArrayBuffer holding exactly these bytes. */
function bytes(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

describe('BinaryReader integers', () => {
  it('reads u8 and advances the cursor by 1', () => {
    const r = new BinaryReader(bytes(0x00, 0x7f, 0xff));
    expect([r.u8(), r.u8(), r.u8()]).toEqual([0, 127, 255]);
    expect(r.offset).toBe(3);
  });

  it('reads 16-bit values little-endian (low byte first)', () => {
    const r = new BinaryReader(bytes(0x34, 0x12));
    expect(r.u16()).toBe(0x1234);
    expect(r.offset).toBe(2);
  });

  it('gives different values for the same bytes as i16 and u16', () => {
    const signed = new BinaryReader(bytes(0xff, 0xff, 0x00, 0x80));
    const unsigned = new BinaryReader(bytes(0xff, 0xff, 0x00, 0x80));
    expect([signed.i16(), signed.i16()]).toEqual([-1, -32768]);
    expect([unsigned.u16(), unsigned.u16()]).toEqual([65535, 32768]);
  });

  it('reads 32-bit values little-endian, signed and unsigned', () => {
    const le = [0x78, 0x56, 0x34, 0x12];
    expect(new BinaryReader(bytes(...le)).i32()).toBe(0x12345678);
    expect(new BinaryReader(bytes(...le)).u32()).toBe(0x12345678);

    const allOnes = [0xff, 0xff, 0xff, 0xff];
    expect(new BinaryReader(bytes(...allOnes)).i32()).toBe(-1);
    expect(new BinaryReader(bytes(...allOnes)).u32()).toBe(0xffffffff);
  });

  it('reads at unaligned offsets (typed arrays cannot)', () => {
    // A typed array can't do this: new Int16Array(buf, 1) throws.
    const r = new BinaryReader(bytes(0xaa, 0x01, 0x00, 0x00, 0x00));
    r.u8();
    expect(r.i32()).toBe(1);
  });
});

/** The ASCII codes of `s`, padded with zeros to `length`. */
function ascii(s: string, length = s.length): number[] {
  const out = new Array<number>(length).fill(0);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

describe('BinaryReader.name8', () => {
  it('stops at the first null byte of a padded name', () => {
    const r = new BinaryReader(bytes(...ascii('MAP01', 8)));
    expect(r.name8()).toBe('MAP01');
    expect(r.offset).toBe(8);
  });

  it('reads all 8 characters when there is no terminator', () => {
    const r = new BinaryReader(bytes(...ascii('TEXTURE1'), 0x41));
    expect(r.name8()).toBe('TEXTURE1');
    expect(r.offset).toBe(8);
  });

  it('ignores junk after the null, as strncpy would', () => {
    // Some WAD tools leave garbage after the terminator.
    // 'S' 'K' 'Y' \0 'X' 'Y' 'Z' '!'
    const r = new BinaryReader(bytes(0x53, 0x4b, 0x59, 0x00, 0x58, 0x59, 0x5a, 0x21));
    expect(r.name8()).toBe('SKY');
    expect(r.offset).toBe(8);
  });

  it('reads an all-zero name as the empty string', () => {
    expect(new BinaryReader(bytes(0, 0, 0, 0, 0, 0, 0, 0)).name8()).toBe('');
  });

  it('keeps the case it finds (lookup case rules belong to Wad, not the reader)', () => {
    expect(new BinaryReader(bytes(...ascii('sky1', 8))).name8()).toBe('sky1');
  });
});

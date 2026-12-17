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

describe('BinaryReader.seek', () => {
  it('moves the cursor to an absolute offset', () => {
    const r = new BinaryReader(bytes(0x00, 0x00, 0x00, 0x2a));
    r.seek(3);
    expect(r.u8()).toBe(42);
    r.seek(0);
    expect(r.offset).toBe(0);
  });

  it('allows seeking to the very end, but not past it', () => {
    const r = new BinaryReader(bytes(1, 2, 3, 4));
    r.seek(4);
    expect(r.remaining).toBe(0);
    expect(() => r.seek(5)).toThrow(RangeError);
    expect(() => r.seek(-1)).toThrow(RangeError);
  });
});

describe('BinaryReader.slice', () => {
  it('returns a reader over the next n bytes, starting at its own offset 0', () => {
    const r = new BinaryReader(bytes(0xaa, 0x34, 0x12, 0xbb));
    r.u8();
    const sub = r.slice(2);
    expect(sub.length).toBe(2);
    expect(sub.offset).toBe(0);
    expect(sub.u16()).toBe(0x1234);
    // The parent skipped past the sliced bytes.
    expect(r.u8()).toBe(0xbb);
  });

  it('cannot read past the end of the slice, even though the buffer continues', () => {
    const r = new BinaryReader(bytes(1, 2, 3, 4));
    const sub = r.slice(2);
    expect(() => sub.i32()).toThrow(RangeError);
  });

  it('shares bytes with the parent instead of copying them', () => {
    const buf = bytes(0, 0);
    const sub = new BinaryReader(buf).slice(2);
    new Uint8Array(buf)[0] = 7;
    expect(sub.u8()).toBe(7);
  });
});

describe('BinaryReader bounds', () => {
  it('throws a RangeError that names the read, offset and length', () => {
    const r = new BinaryReader(bytes(1, 2, 3));
    r.u16();
    expect(() => r.i32()).toThrow('cannot read 4 bytes at offset 2 (length 3)');
  });

  it('does not move the cursor when a read fails', () => {
    const r = new BinaryReader(bytes(1, 2, 3));
    r.u16();
    expect(() => r.u16()).toThrow(RangeError);
    expect(r.offset).toBe(2);
    expect(r.u8()).toBe(3);
  });

  it('rejects a name8 that runs off the end', () => {
    expect(() => new BinaryReader(bytes(0x41, 0x42)).name8()).toThrow(RangeError);
  });

  it('rejects a slice longer than what remains', () => {
    const r = new BinaryReader(bytes(1, 2, 3));
    r.u8();
    expect(() => r.slice(3)).toThrow('cannot read 3 bytes at offset 1 (length 3)');
  });
});

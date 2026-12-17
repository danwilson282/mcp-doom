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

  it('reads at unaligned offsets', () => {
    // A typed array can't do this: new Int16Array(buf, 1) throws.
    const r = new BinaryReader(bytes(0xaa, 0x01, 0x00, 0x00, 0x00));
    r.u8();
    expect(r.i32()).toBe(1);
  });
});

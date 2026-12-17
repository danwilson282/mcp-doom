/**
 * The mirror of `BinaryReader`: builds little-endian binary fixtures for
 * tests (synthetic WADs, map lumps, patches). Chainable:
 *
 *   new BinaryWriter().i32(12).i32(10752).name8('PLAYPAL').toArrayBuffer()
 *
 * Every write is range-checked. DataView would silently wrap i16(32768) to
 * -32768, and a fixture that lies about its own contents makes for a very
 * confusing test failure.
 */
export class BinaryWriter {
  private readonly out: number[] = [];

  get length(): number {
    return this.out.length;
  }

  u8(value: number): this {
    return this.int(value, 1, 0, 0xff);
  }

  i16(value: number): this {
    return this.int(value, 2, -0x8000, 0x7fff);
  }

  u16(value: number): this {
    return this.int(value, 2, 0, 0xffff);
  }

  i32(value: number): this {
    return this.int(value, 4, -0x80000000, 0x7fffffff);
  }

  u32(value: number): this {
    return this.int(value, 4, 0, 0xffffffff);
  }

  /** An 8-byte name: ASCII, null-padded, unterminated if exactly 8 chars. */
  name8(name: string): this {
    if (name.length > 8 || !/^[\x20-\x7e]*$/.test(name)) {
      throw new RangeError(`BinaryWriter: ${JSON.stringify(name)} is not a 1–8 char printable ASCII name`);
    }
    for (let i = 0; i < 8; i++) {
      this.out.push(i < name.length ? name.charCodeAt(i) : 0);
    }
    return this;
  }

  /** Appends raw bytes (e.g. a lump body). */
  bytes(data: Uint8Array): this {
    for (const b of data) this.out.push(b);
    return this;
  }

  toArrayBuffer(): ArrayBuffer {
    return new Uint8Array(this.out).buffer;
  }

  /** Writes `value` as `size` little-endian bytes, low byte first. */
  private int(value: number, size: number, min: number, max: number): this {
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RangeError(`BinaryWriter: ${value} does not fit in [${min}, ${max}]`);
    }
    // Two's complement for negatives: -1 as 2 bytes becomes 0xFFFF.
    let v = value < 0 ? value + 2 ** (size * 8) : value;
    for (let i = 0; i < size; i++) {
      this.out.push(v & 0xff);
      v = Math.floor(v / 256);
    }
    return this;
  }
}

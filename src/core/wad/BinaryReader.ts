/**
 * A cursor over little-endian binary data: our replacement for the original's
 * "read the bytes straight into a C struct".
 *
 * In w_wad.c, id read headers and directory entries with read()/memcpy into
 * structs like `filelump_t`, then wrapped each field in LONG()/SHORT()
 * (m_swap.h). On x86 those macros did nothing, because the file and the CPU
 * were both little-endian. JS has no structs, so we decode each field
 * explicitly with a DataView, always passing `littleEndian = true`.
 */
export class BinaryReader {
  private readonly view: DataView<ArrayBuffer>;
  private pos = 0;

  /**
   * Reads `byteLength` bytes of `buffer` starting at `byteOffset` (by default,
   * all of it). The bytes are viewed, never copied.
   */
  constructor(buffer: ArrayBuffer, byteOffset = 0, byteLength = buffer.byteLength - byteOffset) {
    this.view = new DataView(buffer, byteOffset, byteLength);
  }

  /** Current cursor position, in bytes from the start of this reader. */
  get offset(): number {
    return this.pos;
  }

  /** Total bytes this reader covers. */
  get length(): number {
    return this.view.byteLength;
  }

  /** Bytes left between the cursor and the end. */
  get remaining(): number {
    return this.length - this.pos;
  }

  /** Moves the cursor to an absolute offset, from 0 up to and including `length`. */
  seek(offset: number): void {
    if (offset < 0 || offset > this.length) {
      throw new RangeError(`BinaryReader: cannot seek to offset ${offset} (length ${this.length})`);
    }
    this.pos = offset;
  }

  /**
   * Takes the next `length` bytes as a new reader (with its own cursor at 0)
   * and moves this cursor past them. Zero-copy: both share one ArrayBuffer.
   */
  slice(length: number): BinaryReader {
    const start = this.advance(length);
    return new BinaryReader(this.view.buffer, this.view.byteOffset + start, length);
  }

  u8(): number {
    return this.view.getUint8(this.advance(1));
  }

  i16(): number {
    return this.view.getInt16(this.advance(2), true);
  }

  u16(): number {
    return this.view.getUint16(this.advance(2), true);
  }

  i32(): number {
    return this.view.getInt32(this.advance(4), true);
  }

  u32(): number {
    return this.view.getUint32(this.advance(4), true);
  }

  /**
   * An 8-byte lump/texture/flat name. Shorter names are padded with \0, and a
   * full 8-character name has no terminator. Always consumes 8 bytes, but the
   * name ends at the first \0, so anything after it is ignored (strncpy semantics).
   *
   * We build the string from char codes because TextDecoder is a Web/Node API,
   * not ECMAScript, so core can't use it.
   */
  name8(): string {
    const start = this.advance(8);
    let name = '';
    for (let i = 0; i < 8; i++) {
      const c = this.view.getUint8(start + i);
      if (c === 0) break;
      name += String.fromCharCode(c);
    }
    return name;
  }

  /**
   * Bounds-checks a `size`-byte read at the cursor, moves the cursor past it
   * and returns where the read starts. On failure the cursor doesn't move.
   */
  private advance(size: number): number {
    const start = this.pos;
    if (size < 0 || start + size > this.length) {
      throw new RangeError(
        `BinaryReader: cannot read ${size} bytes at offset ${start} (length ${this.length})`,
      );
    }
    this.pos += size;
    return start;
  }
}

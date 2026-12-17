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
  private readonly view: DataView;
  private pos = 0;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
  }

  /** Current cursor position, in bytes from the start of this reader. */
  get offset(): number {
    return this.pos;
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

  /** Moves the cursor forward by `size` and returns where the read starts. */
  private advance(size: number): number {
    const start = this.pos;
    this.pos += size;
    return start;
  }
}

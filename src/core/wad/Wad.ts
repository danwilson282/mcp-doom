import { BinaryReader } from './BinaryReader';

/** IWAD = a complete game's data. PWAD = a patch WAD loaded on top of one. */
export type WadType = 'IWAD' | 'PWAD';

/** The 12-byte header at offset 0. This is our `wadinfo_t` (w_wad.h). */
export interface WadHeader {
  readonly type: WadType;
  /** Number of 16-byte entries in the directory. */
  readonly numlumps: number;
  /** Byte offset of the directory. */
  readonly infotableofs: number;
}

/** One directory entry. This is our `filelump_t` / `lumpinfo_t` (w_wad.h). */
export interface LumpInfo {
  /** Up to 8 ASCII characters, exactly as stored (not case-normalised). */
  readonly name: string;
  /** Byte offset of the lump's data in the file. */
  readonly filepos: number;
  /** Length of the data in bytes. 0 for marker lumps like F_START. */
  readonly size: number;
}

const HEADER_SIZE = 12;
const DIRECTORY_ENTRY_SIZE = 16;

/**
 * A parsed WAD: the header plus its lump directory, over the file's bytes.
 * This is our `W_` module (w_wad.c), for a single file.
 */
export class Wad {
  private constructor(
    private readonly buffer: ArrayBuffer,
    readonly header: WadHeader,
    /** The directory, in file order. Index = lump number. */
    readonly lumps: readonly LumpInfo[],
  ) {}

  /**
   * Parses the header and directory of a WAD held in memory. This is our
   * `W_AddFile` (w_wad.c), minus the file I/O: the platform reads the bytes
   * and hands them to core.
   */
  static fromBuffer(buffer: ArrayBuffer): Wad {
    if (buffer.byteLength < HEADER_SIZE) {
      throw new Error(`Wad: file too short for a header (${buffer.byteLength} bytes, need ${HEADER_SIZE})`);
    }
    const r = new BinaryReader(buffer);
    const header = readHeader(r);
    return new Wad(buffer, header, readDirectory(r, header));
  }

  /**
   * The index of the lump called `name`, or -1 if there isn't one. This is our
   * `W_CheckNumForName` (w_wad.c).
   *
   * Searches backwards, from `from` (inclusive; by default the last lump) down
   * to 0. So the LAST lump with a given name wins: a PWAD's lumps come after
   * the IWAD's in the directory and replace them. Pass `found - 1` as `from`
   * to reach the copy that was overridden.
   */
  findLumpIndex(name: string, from = this.lumps.length - 1): number {
    // VANILLA QUIRK: the query is truncated to 8 chars (strncpy) and
    // upper-cased (strupr), but directory names are compared as stored. A
    // lump saved as "lower" can never be found.
    const wanted = name.slice(0, 8).toUpperCase();
    for (let i = Math.min(from, this.lumps.length - 1); i >= 0; i--) {
      if (this.lumps[i]!.name === wanted) return i;
    }
    return -1;
  }

  /**
   * The bytes of the lump called `name`, as a zero-copy view into the WAD
   * buffer. Throws if there's no such lump. This is our `W_GetNumForName` +
   * `W_CacheLumpNum` (w_wad.c). Don't write to the result: it IS the WAD.
   */
  getLump(name: string): Uint8Array<ArrayBuffer> {
    const index = this.findLumpIndex(name);
    if (index < 0) {
      // W_GetNumForName's I_Error: "W_GetNumForName: %s not found!"
      throw new Error(`Wad: lump ${JSON.stringify(name)} not found`);
    }
    return this.lumpData(index);
  }

  /**
   * The bytes of lump number `index`, as a zero-copy view. This is our
   * `W_CacheLumpNum` (w_wad.c). Use it for lumps found by position rather
   * than name, such as a map's lumps (every map has a THINGS) or flats.
   */
  lumpData(index: number): Uint8Array<ArrayBuffer> {
    const lump = this.lumps[index];
    if (lump === undefined) {
      // W_CacheLumpNum's I_Error: "W_CacheLumpNum: %i >= numlumps"
      throw new Error(`Wad: lump index ${index} out of range (${this.lumps.length} lumps)`);
    }
    return new Uint8Array(this.buffer, lump.filepos, lump.size);
  }
}

function readHeader(r: BinaryReader): WadHeader {
  const magic = String.fromCharCode(r.u8(), r.u8(), r.u8(), r.u8());
  if (magic !== 'IWAD' && magic !== 'PWAD') {
    // The same complaint I_Error makes in W_AddFile.
    throw new Error(`Wad: file doesn't have IWAD or PWAD id (found ${JSON.stringify(magic)})`);
  }
  const numlumps = r.i32();
  const infotableofs = r.i32();

  // The original trusted these numbers and read whatever was there. We check
  // that the whole directory lies inside the file, after the header.
  if (numlumps < 0) {
    throw new Error(`Wad: negative numlumps (${numlumps})`);
  }
  const directoryEnd = infotableofs + numlumps * DIRECTORY_ENTRY_SIZE;
  if (infotableofs < HEADER_SIZE || directoryEnd > r.length) {
    throw new Error(
      `Wad: directory (${numlumps} entries at offset ${infotableofs}) ` +
        `does not fit in the file (${r.length} bytes)`,
    );
  }
  return { type: magic, numlumps, infotableofs };
}

function readDirectory(r: BinaryReader, { numlumps, infotableofs }: WadHeader): LumpInfo[] {
  r.seek(infotableofs);
  const lumps: LumpInfo[] = [];
  for (let i = 0; i < numlumps; i++) {
    const filepos = r.i32();
    const size = r.i32();
    const name = r.name8();
    if (filepos < 0 || size < 0 || filepos + size > r.length) {
      throw new Error(
        `Wad: lump ${i} ${JSON.stringify(name)} (${size} bytes at offset ${filepos}) ` +
          `lies outside the file (${r.length} bytes)`,
      );
    }
    lumps.push({ name, filepos, size });
  }
  return lumps;
}

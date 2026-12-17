import { BinaryWriter } from './BinaryWriter';

/** One lump for `buildWad`. Omit `data` for a zero-size marker lump. */
export interface LumpSpec {
  name: string;
  data?: Uint8Array | readonly number[];
}

export interface BuildWadOptions {
  type?: 'IWAD' | 'PWAD';
}

/**
 * Builds an in-memory WAD from a list of lumps, laid out like the tools of
 * the era wrote them:
 *
 *   [12-byte header][lump bodies, in order][directory: 16 bytes per lump]
 *
 * The directory goes last, so `infotableofs` is only known once every body is
 * written. That's why real WAD tools put it at the end of the file.
 */
export function buildWad(lumps: readonly LumpSpec[], options: BuildWadOptions = {}): ArrayBuffer {
  const HEADER_SIZE = 12;
  const bodies = new BinaryWriter();
  const directory = new BinaryWriter();

  for (const { name, data = [] } of lumps) {
    directory
      .i32(HEADER_SIZE + bodies.length) // filepos
      .i32(data.length) // size
      .name8(name);
    bodies.bytes(Uint8Array.from(data));
  }

  return new BinaryWriter()
    .bytes(asciiBytes(options.type ?? 'PWAD'))
    .i32(lumps.length) // numlumps
    .i32(HEADER_SIZE + bodies.length) // infotableofs
    .bytes(new Uint8Array(bodies.toArrayBuffer()))
    .bytes(new Uint8Array(directory.toArrayBuffer()))
    .toArrayBuffer();
}

function asciiBytes(s: string): Uint8Array {
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

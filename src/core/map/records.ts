import { BinaryReader } from '../wad/BinaryReader';

/**
 * Shared helpers for the map lump loaders: every map lump is a C array of
 * fixed-size records whose fields point at other lumps' records by index.
 */

/**
 * `list[index]`, or a clear error naming the record that holds the bad
 * reference.
 *
 * The original never checked: `sd->sector = &sectors[SHORT(msd->sector)]` is
 * plain pointer arithmetic, so a bad number pointed into whatever memory
 * came next and the game crashed (or worse, didn't) much later.
 */
export function lookup<T>(list: readonly T[], index: number, owner: string, kind: string, plural: string): T {
  const item = list[index];
  if (item === undefined) {
    throw new Error(`Map: ${owner}: ${kind} ${index} does not exist (map has ${list.length} ${plural})`);
  }
  return item;
}

/**
 * Reads `lump` as back-to-back `size`-byte records.
 *
 * VANILLA QUIRK: the count is `W_LumpLength(lump) / sizeof(record)`, an
 * integer division, so stray bytes after the last whole record are ignored.
 */
export function readRecords<T>(lump: Uint8Array<ArrayBuffer>, size: number, read: (r: BinaryReader, index: number) => T): T[] {
  const count = Math.floor(lump.byteLength / size);
  const r = new BinaryReader(lump.buffer, lump.byteOffset, count * size);
  return Array.from({ length: count }, (_, i) => read(r, i));
}

import { readFileSync } from 'node:fs';

/** Freedoom's `freedoom2.wad`, at `path`, but on MAP01 every plain two-sided line is an exit: a level that takes seconds. */
export function shortWad(path: string): ArrayBuffer {
  const wad = new Uint8Array(readFileSync(path)).buffer;
  const view = new DataView(wad);
  const directory = view.getInt32(8, true);
  const nameOf = (lump: number): string => String.fromCharCode(...new Uint8Array(wad, directory + lump * 16 + 8, 8)).replace(/\0.*/, '');
  let map = 0;
  while (nameOf(map) !== 'MAP01') map++;
  const linedefs = directory + (map + 2) * 16;
  const start = view.getInt32(linedefs, true);
  for (let line = start; line < start + view.getInt32(linedefs + 4, true); line += 14) {
    if (view.getUint16(line + 4, true) & 4 && view.getUint16(line + 6, true) === 0) view.setUint16(line + 6, 52, true); // W1 Exit
  }
  return wad;
}

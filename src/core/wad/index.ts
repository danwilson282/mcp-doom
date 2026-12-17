/**
 * core/wad: the WAD container. Our `W_` module (w_wad.c).
 *
 * Will own: parsing the 12-byte header and the lump directory from an
 * ArrayBuffer, looking lumps up by name (last one wins, so PWADs override
 * the IWAD), and the marker namespaces (S_START/S_END, F_START/F_END, …).
 *
 * Built in: Lessons 02–04.
 */

export { BinaryReader } from './BinaryReader';
export { Wad } from './Wad';
export type { LumpInfo, WadHeader, WadType } from './Wad';
export {
  getMapLumps,
  isMapName,
  listMaps,
  lumpsBetween,
  MAP_LUMP_ORDER,
  NAMESPACES,
} from './namespaces';
export type { MapLumpName, MapLumps, Namespace } from './namespaces';

import { BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP, type BBox } from '../math/bbox';
import { FixedDiv, toFixed } from '../math/fixed';
import { getMapLumps } from '../wad/namespaces';
import type { Wad } from '../wad/Wad';
import { BinaryReader } from '../wad/BinaryReader';
import { type Line, type MapGeometry, type Sector, type Side, SlopeType, type Vertex } from './types';

/**
 * Loaders for a map's geometry lumps. Our P_LoadVertexes, P_LoadSectors,
 * P_LoadSideDefs and P_LoadLineDefs (p_setup.c).
 *
 * Each takes a lump's raw bytes and returns typed, linked structures. Map
 * units become fixed point here, once, so nothing downstream ever sees the
 * 16-bit on-disk form.
 */

/**
 * Loads a map's four geometry lumps, linked together. The first half of
 * `P_SetupLevel` (p_setup.c), in its order: each loader only points at
 * things the earlier ones already built.
 */
export function loadGeometry(wad: Wad, mapName: string): MapGeometry {
  const { lumps } = getMapLumps(wad, mapName);
  const vertexes = loadVertexes(wad.lumpData(lumps.VERTEXES));
  const sectors = loadSectors(wad.lumpData(lumps.SECTORS));
  const sides = loadSideDefs(wad.lumpData(lumps.SIDEDEFS), sectors);
  const lines = loadLineDefs(wad.lumpData(lumps.LINEDEFS), vertexes, sides);
  return { vertexes, sectors, sides, lines };
}

/** Size of `mapvertex_t` on disk: x, y as int16. */
const MAPVERTEX_SIZE = 4;

/** VERTEXES → corner points in fixed point. Our `P_LoadVertexes`. */
export function loadVertexes(lump: Uint8Array<ArrayBuffer>): Vertex[] {
  return readRecords(lump, MAPVERTEX_SIZE, (r) => ({
    x: toFixed(r.i16()),
    y: toFixed(r.i16()),
  }));
}

/** Size of `mapsector_t` on disk: 2 heights, 2 flat names, light, special, tag. */
const MAPSECTOR_SIZE = 26;

/** SECTORS → sectors with fixed-point heights. Our `P_LoadSectors`. */
export function loadSectors(lump: Uint8Array<ArrayBuffer>): Sector[] {
  return readRecords(lump, MAPSECTOR_SIZE, (r) => ({
    floorheight: toFixed(r.i16()),
    ceilingheight: toFixed(r.i16()),
    floorpic: r.name8(),
    ceilingpic: r.name8(),
    lightlevel: r.i16(),
    special: r.i16(),
    tag: r.i16(),
  }));
}

/** Size of `mapsidedef_t` on disk: 2 offsets, 3 texture names, sector. */
const MAPSIDEDEF_SIZE = 30;

/** SIDEDEFS → sides, each linked to the sector it faces. Our `P_LoadSideDefs`. */
export function loadSideDefs(lump: Uint8Array<ArrayBuffer>, sectors: readonly Sector[]): Side[] {
  return readRecords(lump, MAPSIDEDEF_SIZE, (r, i) => ({
    textureoffset: toFixed(r.i16()),
    rowoffset: toFixed(r.i16()),
    toptexture: r.name8(),
    bottomtexture: r.name8(),
    midtexture: r.name8(),
    sector: lookup(sectors, r.i16(), `sidedef ${i}`, 'sector', 'sectors'),
  }));
}

/** Size of `maplinedef_t` on disk: v1, v2, flags, special, tag, sidenum[2]. */
const MAPLINEDEF_SIZE = 14;

/**
 * LINEDEFS → lines linked to their vertexes and sectors, with direction,
 * slope type and bounding box precomputed. Our `P_LoadLineDefs`.
 */
export function loadLineDefs(
  lump: Uint8Array<ArrayBuffer>,
  vertexes: readonly Vertex[],
  sides: readonly Side[],
): Line[] {
  return readRecords(lump, MAPLINEDEF_SIZE, (r, i) => {
    const owner = `linedef ${i}`;
    const v1 = lookup(vertexes, r.i16(), owner, 'vertex', 'vertexes');
    const v2 = lookup(vertexes, r.i16(), owner, 'vertex', 'vertexes');
    const flags = r.i16();
    const special = r.i16();
    const tag = r.i16();
    // VANILLA QUIRK: side numbers are read as SIGNED shorts, so 0xFFFF is -1
    // ("no side") and a map can have at most 32767 sidedefs.
    const sidenum: [number, number] = [r.i16(), r.i16()];

    // The original sets frontsector to NULL here and crashes later in the
    // renderer. Every line needs a front, so we refuse at load time instead.
    if (sidenum[0] === -1) throw new Error(`Map: ${owner}: has no front (right) side`);
    const front = lookup(sides, sidenum[0], owner, 'sidedef', 'sidedefs');
    const back = sidenum[1] === -1 ? null : lookup(sides, sidenum[1], owner, 'sidedef', 'sidedefs');

    // int32 wraparound, as in C: two far-apart vertexes can overflow fixed.
    const dx = (v2.x - v1.x) | 0;
    const dy = (v2.y - v1.y) | 0;

    return {
      v1,
      v2,
      dx,
      dy,
      flags,
      special,
      tag,
      sidenum,
      bbox: lineBox(v1, v2),
      slopetype: slopeType(dx, dy),
      frontsector: front.sector,
      backsector: back?.sector ?? null,
    };
  });
}

/** Which way a line runs. The original's sign test goes through FixedDiv. */
function slopeType(dx: number, dy: number): SlopeType {
  if (dx === 0) return SlopeType.VERTICAL;
  if (dy === 0) return SlopeType.HORIZONTAL;
  return FixedDiv(dy, dx) > 0 ? SlopeType.POSITIVE : SlopeType.NEGATIVE;
}

/** The smallest box containing both ends of a line. */
function lineBox(v1: Vertex, v2: Vertex): BBox {
  const box: BBox = [0, 0, 0, 0];
  box[BOXLEFT] = Math.min(v1.x, v2.x);
  box[BOXRIGHT] = Math.max(v1.x, v2.x);
  box[BOXBOTTOM] = Math.min(v1.y, v2.y);
  box[BOXTOP] = Math.max(v1.y, v2.y);
  return box;
}

/**
 * `list[index]`, or a clear error naming the record that holds the bad
 * reference.
 *
 * The original never checked: `sd->sector = &sectors[SHORT(msd->sector)]` is
 * plain pointer arithmetic, so a bad number pointed into whatever memory
 * came next and the game crashed (or worse, didn't) much later.
 */
function lookup<T>(list: readonly T[], index: number, owner: string, kind: string, plural: string): T {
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
function readRecords<T>(lump: Uint8Array<ArrayBuffer>, size: number, read: (r: BinaryReader, index: number) => T): T[] {
  const count = Math.floor(lump.byteLength / size);
  const r = new BinaryReader(lump.buffer, lump.byteOffset, count * size);
  return Array.from({ length: count }, (_, i) => read(r, i));
}

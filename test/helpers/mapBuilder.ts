import { BinaryWriter } from './BinaryWriter';
import type { LumpSpec } from './wadBuilder';

/**
 * Writers for the on-disk map records (doomdata.h), so tests can hand-build
 * tiny maps. Each is the exact mirror of a loader in src/core/map: if a field
 * moves here, the loader's test breaks.
 */

/** `mapvertex_t`: 4 bytes. */
export interface MapVertexSpec {
  x: number;
  y: number;
}

/** `maplinedef_t`: 14 bytes. `left` defaults to -1 (0xFFFF on disk): no back side. */
export interface MapLineDefSpec {
  v1: number;
  v2: number;
  flags?: number;
  special?: number;
  tag?: number;
  right: number;
  left?: number;
}

/** `mapsidedef_t`: 30 bytes. Textures default to "-" (no texture). */
export interface MapSideDefSpec {
  textureoffset?: number;
  rowoffset?: number;
  top?: string;
  bottom?: string;
  mid?: string;
  sector: number;
}

/** `mapsector_t`: 26 bytes. */
export interface MapSectorSpec {
  floor: number;
  ceiling: number;
  floorpic?: string;
  ceilingpic?: string;
  light?: number;
  special?: number;
  tag?: number;
}

export function vertexesLump(vertexes: readonly MapVertexSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const { x, y } of vertexes) w.i16(x).i16(y);
  return bytesOf(w);
}

export function lineDefsLump(lines: readonly MapLineDefSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const { v1, v2, flags = 0, special = 0, tag = 0, right, left = -1 } of lines) {
    w.i16(v1).i16(v2).i16(flags).i16(special).i16(tag).i16(right).i16(left);
  }
  return bytesOf(w);
}

export function sideDefsLump(sides: readonly MapSideDefSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const s of sides) {
    w.i16(s.textureoffset ?? 0)
      .i16(s.rowoffset ?? 0)
      .name8(s.top ?? '-')
      .name8(s.bottom ?? '-')
      .name8(s.mid ?? '-')
      .i16(s.sector);
  }
  return bytesOf(w);
}

export function sectorsLump(sectors: readonly MapSectorSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const s of sectors) {
    w.i16(s.floor)
      .i16(s.ceiling)
      .name8(s.floorpic ?? 'FLOOR4_8')
      .name8(s.ceilingpic ?? 'CEIL3_5')
      .i16(s.light ?? 160)
      .i16(s.special ?? 0)
      .i16(s.tag ?? 0);
  }
  return bytesOf(w);
}

/**
 * `mapseg_t`: 12 bytes. `angle` is the raw on-disk short (BAM >> 16, so
 * 0x4000 is north); `side` is 0 for the line's front, 1 for its back.
 */
export interface MapSegSpec {
  v1: number;
  v2: number;
  angle: number;
  linedef: number;
  side?: number;
  offset?: number;
}

/** `mapsubsector_t`: 4 bytes. */
export interface MapSubsectorSpec {
  numsegs: number;
  firstseg: number;
}

/** `mapnode_t`: 28 bytes. Boxes are `[top, bottom, left, right]`; children are raw u16s. */
export interface MapNodeSpec {
  x: number;
  y: number;
  dx: number;
  dy: number;
  bbox: [right: MapBoxSpec, left: MapBoxSpec];
  children: [right: number, left: number];
}

export type MapBoxSpec = [top: number, bottom: number, left: number, right: number];

/** `mapthing_t`: 10 bytes. `options` defaults to all three skill bits (7). */
export interface MapThingSpec {
  x: number;
  y: number;
  angle?: number;
  type: number;
  options?: number;
}

export function segsLump(segs: readonly MapSegSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const { v1, v2, angle, linedef, side = 0, offset = 0 } of segs) {
    w.i16(v1).i16(v2).i16(angle).i16(linedef).i16(side).i16(offset);
  }
  return bytesOf(w);
}

export function subsectorsLump(subsectors: readonly MapSubsectorSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const { numsegs, firstseg } of subsectors) w.i16(numsegs).i16(firstseg);
  return bytesOf(w);
}

export function nodesLump(nodes: readonly MapNodeSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const { x, y, dx, dy, bbox, children } of nodes) {
    w.i16(x).i16(y).i16(dx).i16(dy);
    for (const box of bbox) for (const edge of box) w.i16(edge);
    w.u16(children[0]).u16(children[1]);
  }
  return bytesOf(w);
}

export function thingsLump(things: readonly MapThingSpec[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const { x, y, angle = 0, type, options = 7 } of things) w.i16(x).i16(y).i16(angle).i16(type).i16(options);
  return bytesOf(w);
}

/**
 * A BLOCKMAP lump. `blocks` lists the line numbers in each block, row by row
 * from the bottom-left (`blocks[by * columns + bx]`); each list is written
 * the way node builders do, as `0, lines…, -1`. Block lists are not shared.
 */
export interface MapBlockmapSpec {
  originx: number;
  originy: number;
  columns: number;
  rows: number;
  blocks: readonly (readonly number[])[];
}

export function blockmapLump({ originx, originy, columns, rows, blocks }: MapBlockmapSpec): Uint8Array<ArrayBuffer> {
  if (blocks.length !== columns * rows) {
    throw new RangeError(`blockmapLump: ${blocks.length} block lists for a ${columns}×${rows} grid`);
  }
  const w = new BinaryWriter();
  w.i16(originx).i16(originy).i16(columns).i16(rows);
  // Offsets count 16-bit words from the start of the lump.
  let offset = 4 + blocks.length;
  for (const lines of blocks) {
    w.u16(offset);
    offset += lines.length + 2;
  }
  for (const lines of blocks) {
    w.i16(0);
    for (const line of lines) w.i16(line);
    w.i16(-1);
  }
  return bytesOf(w);
}

/**
 * A REJECT lump for `numsectors` sectors, with a bit set ("can never see")
 * for each `[s1, s2]` pair in `blind`. Bit `s1 * numsectors + s2`, low bit
 * of each byte first.
 */
export function rejectLump(numsectors: number, blind: readonly (readonly [number, number])[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(Math.ceil((numsectors * numsectors) / 8));
  for (const [s1, s2] of blind) {
    const bit = s1 * numsectors + s2;
    bytes[bit >> 3]! |= 1 << (bit & 7);
  }
  return bytes;
}

export interface MapSpec {
  vertexes?: readonly MapVertexSpec[];
  linedefs?: readonly MapLineDefSpec[];
  sidedefs?: readonly MapSideDefSpec[];
  sectors?: readonly MapSectorSpec[];
  segs?: readonly MapSegSpec[];
  subsectors?: readonly MapSubsectorSpec[];
  nodes?: readonly MapNodeSpec[];
  things?: readonly MapThingSpec[];
  blockmap?: MapBlockmapSpec;
  /** Sector pairs `[s1, s2]` marked "can never see" in REJECT. */
  reject?: readonly (readonly [number, number])[];
}

/**
 * A map marker plus its ten lumps in `ML_` order, ready for `buildWad`.
 * REJECT is sized for the spec's sectors; BLOCKMAP is empty unless given.
 */
export function mapLumps(name: string, spec: MapSpec): LumpSpec[] {
  return [
    { name },
    { name: 'THINGS', data: thingsLump(spec.things ?? []) },
    { name: 'LINEDEFS', data: lineDefsLump(spec.linedefs ?? []) },
    { name: 'SIDEDEFS', data: sideDefsLump(spec.sidedefs ?? []) },
    { name: 'VERTEXES', data: vertexesLump(spec.vertexes ?? []) },
    { name: 'SEGS', data: segsLump(spec.segs ?? []) },
    { name: 'SSECTORS', data: subsectorsLump(spec.subsectors ?? []) },
    { name: 'NODES', data: nodesLump(spec.nodes ?? []) },
    { name: 'SECTORS', data: sectorsLump(spec.sectors ?? []) },
    { name: 'REJECT', data: rejectLump(spec.sectors?.length ?? 0, spec.reject ?? []) },
    spec.blockmap ? { name: 'BLOCKMAP', data: blockmapLump(spec.blockmap) } : { name: 'BLOCKMAP' },
  ];
}

function bytesOf(w: BinaryWriter): Uint8Array<ArrayBuffer> {
  return new Uint8Array(w.toArrayBuffer());
}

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

export interface MapSpec {
  vertexes?: readonly MapVertexSpec[];
  linedefs?: readonly MapLineDefSpec[];
  sidedefs?: readonly MapSideDefSpec[];
  sectors?: readonly MapSectorSpec[];
}

/**
 * A map marker plus its ten lumps in `ML_` order, ready for `buildWad`.
 * Lumps this lesson doesn't read yet (THINGS, SEGS, …) are left empty.
 */
export function mapLumps(name: string, spec: MapSpec): LumpSpec[] {
  return [
    { name },
    { name: 'THINGS' },
    { name: 'LINEDEFS', data: lineDefsLump(spec.linedefs ?? []) },
    { name: 'SIDEDEFS', data: sideDefsLump(spec.sidedefs ?? []) },
    { name: 'VERTEXES', data: vertexesLump(spec.vertexes ?? []) },
    { name: 'SEGS' },
    { name: 'SSECTORS' },
    { name: 'NODES' },
    { name: 'SECTORS', data: sectorsLump(spec.sectors ?? []) },
    { name: 'REJECT' },
    { name: 'BLOCKMAP' },
  ];
}

function bytesOf(w: BinaryWriter): Uint8Array<ArrayBuffer> {
  return new Uint8Array(w.toArrayBuffer());
}

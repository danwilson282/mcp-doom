import { ML_BLOCKING, ML_TWOSIDED } from '../../src/core/map/types';
import type { MapLineDefSpec, MapSectorSpec, MapSideDefSpec, MapSpec } from './mapBuilder';

/** How wide each room in a `rowMap` is, in map units. */
export const ROW_WIDTH = 64;

/** Line numbers in a `rowMap`: the wall between room `i` and room `i + 1`. */
export const rowBoundary = (rooms: number, i: number): number => 2 * rooms + 2 + i;

/**
 * A corridor of rooms in a row, west to east, each `ROW_WIDTH` wide and 128
 * deep, for the specials that look at neighbouring sectors (floors, stairs).
 *
 *  ┌────┬────┬────┬─ … ─┐
 *  │ s0 →  s1 →  s2 →   │   room i spans x = 64i … 64(i + 1), y = 0 … 128
 *  └────┴────┴────┴─ … ─┘
 *
 * Lines, in order: each room's south and north walls (2i, 2i + 1), the
 * west and east end walls (2n, 2n + 1), then the n − 1 two-sided walls
 * between rooms (`rowBoundary`). Each boundary's front is the room to its
 * west, its back the room to its east (arrows above): the way a stairs run
 * climbs. `lines` overrides linedefs by number.
 *
 * No BSP and no things: it's for sector logic, not for drawing or walking.
 * The blockmap is one row of 128-unit blocks, every line in every block.
 */
export function rowMap(
  rooms: readonly MapSectorSpec[],
  lines: Readonly<Record<number, Partial<MapLineDefSpec>>> = {},
): MapSpec {
  const n = rooms.length;
  const vertexes = [];
  for (let i = 0; i <= n; i++) vertexes.push({ x: ROW_WIDTH * i, y: 0 }, { x: ROW_WIDTH * i, y: 128 });
  const south = (i: number) => 2 * i;
  const north = (i: number) => 2 * i + 1;

  const sidedefs: MapSideDefSpec[] = [];
  const side = (sector: number): number => sidedefs.push({ sector, mid: 'STARTAN3' }) - 1;
  const linedefs: MapLineDefSpec[] = [];
  for (let i = 0; i < n; i++) {
    linedefs.push({ v1: south(i + 1), v2: south(i), right: side(i), flags: ML_BLOCKING });
    linedefs.push({ v1: north(i), v2: north(i + 1), right: side(i), flags: ML_BLOCKING });
  }
  linedefs.push({ v1: south(0), v2: north(0), right: side(0), flags: ML_BLOCKING });
  linedefs.push({ v1: north(n), v2: south(n), right: side(n - 1), flags: ML_BLOCKING });
  for (let i = 0; i + 1 < n; i++) {
    const right = sidedefs.push({ sector: i }) - 1;
    const left = sidedefs.push({ sector: i + 1 }) - 1;
    linedefs.push({ v1: north(i + 1), v2: south(i + 1), right, left, flags: ML_TWOSIDED });
  }
  for (const [k, fields] of Object.entries(lines)) linedefs[Number(k)] = { ...linedefs[Number(k)]!, ...fields };

  const columns = Math.ceil((ROW_WIDTH * n) / 128);
  const all = linedefs.map((_, k) => k);
  return {
    vertexes,
    linedefs,
    sidedefs,
    sectors: rooms,
    blockmap: { originx: 0, originy: 0, columns, rows: 1, blocks: Array.from({ length: columns }, () => all) },
  };
}

import { type Level, loadLevel } from '../../src/core/map/Level';
import { ML_BLOCKING, ML_TWOSIDED } from '../../src/core/map/types';
import { Wad } from '../../src/core/wad/Wad';
import { type MapLineDefSpec, mapLumps, type MapSectorSpec, type MapSideDefSpec, type MapSpec } from './mapBuilder';
import { buildWad } from './wadBuilder';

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

/** `NF_SUBSECTOR`, spelled out so the fixture doesn't depend on the loader. */
const LEAF = 0x8000;

/**
 * `spec` (a `rowMap` of `rooms` rooms) with a BSP tree, for code that walks
 * one (sight). Each room is one subsector (room i = subsector i): its south
 * wall, north wall, then its west side and east side (an end wall, or a
 * boundary seen from this room). A boundary with no left side (made
 * one-sided through `rowMap`'s `lines`) has no seg on its east side.
 *
 * One node per boundary, partitioning along it heading north, so east of
 * it is its front: node i splits rooms 0…i from room i + 1, and the root
 * (the last node, as a node builder writes it) splits off the last room.
 * With one room there are no nodes. Seg angles and offsets are left at
 * what sight doesn't read.
 */
export function rowBsp(spec: MapSpec, rooms: number): MapSpec {
  const n = rooms;
  const lines = spec.linedefs!;
  const south = (i: number) => 2 * i;
  const north = (i: number) => 2 * i + 1;
  const segs: NonNullable<MapSpec['segs']>[number][] = [];
  const subsectors: NonNullable<MapSpec['subsectors']>[number][] = [];
  for (let i = 0; i < n; i++) {
    const firstseg = segs.length;
    segs.push({ v1: south(i + 1), v2: south(i), angle: -0x8000, linedef: 2 * i });
    segs.push({ v1: north(i), v2: north(i + 1), angle: 0, linedef: 2 * i + 1 });
    if (i === 0) segs.push({ v1: south(0), v2: north(0), angle: 0x4000, linedef: 2 * n });
    else {
      const b = rowBoundary(n, i - 1);
      const left = lines[b]!.left ?? -1;
      if (left !== -1) segs.push({ v1: south(i), v2: north(i), angle: 0x4000, linedef: b, side: 1 });
    }
    if (i === n - 1) segs.push({ v1: north(n), v2: south(n), angle: -0x4000, linedef: 2 * n + 1 });
    else segs.push({ v1: north(i + 1), v2: south(i + 1), angle: -0x4000, linedef: rowBoundary(n, i) });
    subsectors.push({ numsegs: segs.length - firstseg, firstseg });
  }
  const nodes: NonNullable<MapSpec['nodes']>[number][] = [];
  for (let i = 0; i + 1 < n; i++) {
    const x = ROW_WIDTH * (i + 1);
    nodes.push({
      x,
      y: 0,
      dx: 0,
      dy: 128,
      bbox: [
        [128, 0, x, x + ROW_WIDTH],
        [128, 0, 0, x],
      ],
      children: [LEAF | (i + 1), i === 0 ? LEAF | 0 : i - 1],
    });
  }
  return { ...spec, segs, subsectors, nodes };
}

/**
 * A loaded corridor of rooms west to east, each 64 wide (room i's centre x
 * is 64i + 32), with a real BSP tree (`rowBsp`). Floor 0 and ceiling 128
 * unless given; `lines` overrides linedefs as in `rowMap`.
 */
export function corridor(
  rooms: readonly Partial<MapSectorSpec>[],
  opts: { lines?: Parameters<typeof rowMap>[1]; reject?: readonly (readonly [number, number])[] } = {},
): Level {
  const sectors = rooms.map((r) => ({ floor: 0, ceiling: 128, ...r }));
  const spec = { ...rowBsp(rowMap(sectors, opts.lines), rooms.length), reject: opts.reject ?? [] };
  return loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01');
}

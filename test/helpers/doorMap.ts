import { ML_BLOCKING, ML_TWOSIDED } from '../../src/core/map/types';
import type { MapLineDefSpec, MapSpec } from './mapBuilder';

/** `NF_SUBSECTOR`, spelled out so the fixture doesn't depend on the loader. */
const LEAF = 0x8000;

/** Line numbers worth naming in `DOOR_MAP`. */
export const DOOR_LINE = {
  /** The west room's west wall (x = 0): a plain wall, handy for switches. */
  westWall: 7,
  /** The door's west face (x = 128), seen from the west room: front = west room, back = door. */
  westFace: 8,
  /** The door's east face (x = 144), seen from the east room: front = east room, back = door. */
  eastFace: 9,
} as const;

/** Sector numbers in `DOOR_MAP`. */
export const DOOR_SECTOR = { west: 0, door: 1, east: 2 } as const;

/**
 * Two rooms joined by a door: a 16-unit-deep sector whose ceiling rests on
 * its floor, closed.
 *
 *  v7 ───── v6 ── v5 ───── v4
 *   │        │ s1 │         │   sector 0 (west):  floor 0, ceiling 128
 *   │   s0   ←8  9→    s2   │   sector 1 (door):  floor 0, ceiling 0, tag 5
 *   │        │    │         │   sector 2 (east):  floor 0, ceiling 112
 *  v0 ───── v1 ── v2 ───── v3
 *  x=0     128   144       272
 *
 * Lines 8 and 9 are the door's two faces (special 1, "open, wait, close",
 * from either room); each faces out of the door, into its room. The door
 * opens to 4 below the lowest ceiling around it: 112 − 4 = 108.
 *
 * BSP: the root splits along x = 128 (left: the west room, subsector 2),
 * then node 0 along x = 144 (right: the east room, subsector 0; left: the
 * door, subsector 1). Seg angles are on-disk shorts (BAM >> 16). The
 * blockmap starts at (−8, −8): 3×2 blocks of 128.
 *
 * Player 1 starts in the west room at (96, 64) facing east, 32 units from
 * the door: within use range (64).
 *
 * `lines` overrides linedefs by number, to wire in switches or other
 * specials: `doorMap({ 7: { special: 103, tag: 5 } })`.
 */
export function doorMap(lines: Readonly<Record<number, Partial<MapLineDefSpec>>> = {}): MapSpec {
  const linedefs: MapLineDefSpec[] = [
    { v1: 1, v2: 0, right: 0, flags: ML_BLOCKING },
    { v1: 2, v2: 1, right: 1, flags: ML_BLOCKING },
    { v1: 3, v2: 2, right: 2, flags: ML_BLOCKING },
    { v1: 4, v2: 3, right: 3, flags: ML_BLOCKING },
    { v1: 5, v2: 4, right: 4, flags: ML_BLOCKING },
    { v1: 6, v2: 5, right: 5, flags: ML_BLOCKING },
    { v1: 7, v2: 6, right: 6, flags: ML_BLOCKING },
    { v1: 0, v2: 7, right: 7, flags: ML_BLOCKING },
    { v1: 6, v2: 1, right: 8, left: 9, flags: ML_TWOSIDED, special: 1 },
    { v1: 2, v2: 5, right: 10, left: 11, flags: ML_TWOSIDED, special: 1 },
  ];
  for (const [n, fields] of Object.entries(lines)) linedefs[Number(n)] = { ...linedefs[Number(n)]!, ...fields };

  return {
    vertexes: [
      { x: 0, y: 0 },
      { x: 128, y: 0 },
      { x: 144, y: 0 },
      { x: 272, y: 0 },
      { x: 272, y: 128 },
      { x: 144, y: 128 },
      { x: 128, y: 128 },
      { x: 0, y: 128 },
    ],
    linedefs,
    sidedefs: [
      { sector: 0, mid: 'STARTAN3' },
      { sector: 1, mid: 'DOORTRAK' },
      { sector: 2, mid: 'STARTAN3' },
      { sector: 2, mid: 'STARTAN3' },
      { sector: 2, mid: 'STARTAN3' },
      { sector: 1, mid: 'DOORTRAK' },
      { sector: 0, mid: 'STARTAN3' },
      { sector: 0, mid: 'STARTAN3' },
      { sector: 0, top: 'BIGDOOR1' },
      { sector: 1 },
      { sector: 2, top: 'BIGDOOR1' },
      { sector: 1 },
    ],
    sectors: [
      { floor: 0, ceiling: 128 },
      { floor: 0, ceiling: 0, tag: 5 },
      { floor: 0, ceiling: 112 },
    ],
    segs: [
      // Subsector 0: the east room (sector 2).
      { v1: 3, v2: 2, angle: -0x8000, linedef: 2 },
      { v1: 4, v2: 3, angle: -0x4000, linedef: 3 },
      { v1: 5, v2: 4, angle: 0, linedef: 4 },
      { v1: 2, v2: 5, angle: 0x4000, linedef: 9, side: 0 },
      // Subsector 1: the door (sector 1).
      { v1: 2, v2: 1, angle: -0x8000, linedef: 1 },
      { v1: 6, v2: 5, angle: 0, linedef: 5 },
      { v1: 1, v2: 6, angle: 0x4000, linedef: 8, side: 1 },
      { v1: 5, v2: 2, angle: -0x4000, linedef: 9, side: 1 },
      // Subsector 2: the west room (sector 0).
      { v1: 1, v2: 0, angle: -0x8000, linedef: 0 },
      { v1: 7, v2: 6, angle: 0, linedef: 6 },
      { v1: 0, v2: 7, angle: 0x4000, linedef: 7 },
      { v1: 6, v2: 1, angle: -0x4000, linedef: 8, side: 0 },
    ],
    subsectors: [
      { numsegs: 4, firstseg: 0 },
      { numsegs: 4, firstseg: 4 },
      { numsegs: 4, firstseg: 8 },
    ],
    nodes: [
      {
        x: 144,
        y: 0,
        dx: 0,
        dy: 128,
        bbox: [
          [128, 0, 144, 272],
          [128, 0, 128, 144],
        ],
        children: [LEAF | 0, LEAF | 1],
      },
      {
        x: 128,
        y: 0,
        dx: 0,
        dy: 128,
        bbox: [
          [128, 0, 128, 272],
          [128, 0, 0, 128],
        ],
        children: [0, LEAF | 2],
      },
    ],
    things: [{ x: 96, y: 64, angle: 0, type: 1 }],
    blockmap: {
      originx: -8,
      originy: -8,
      columns: 3,
      rows: 2,
      blocks: [
        [0, 7],
        [0, 1, 2, 8, 9],
        [2, 3],
        [6, 7],
        [4, 5, 6, 8, 9],
        [3, 4],
      ],
    },
    reject: [],
  };
}

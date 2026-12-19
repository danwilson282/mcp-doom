import { ML_BLOCKING, ML_TWOSIDED } from '../../src/core/map/types';
import type { MapSpec } from './mapBuilder';

/** `NF_SUBSECTOR`, spelled out so the fixture doesn't depend on the loader. */
const LEAF = 0x8000;

/**
 * The smallest map with a real BSP tree: two rooms side by side, split by
 * one node, so two subsectors.
 *
 *  v5 ──── v4 ──── v3
 *   │       ↑       │      sector 0: floor 0  (west half) = subsector 1
 *   │  s0   ┆  s1   │      sector 1: floor 24 (east half) = subsector 0
 *   │       ┆       │      line 6 runs up the middle, v1 → v4: sector 1 is
 *  v0 ──── v1 ──── v2      on its right (front), sector 0 on its left (back).
 *
 * Node 0 (the root) partitions along line 6: from (128, 0) heading north.
 * Its right child is the east half, its left child the west half. The outer
 * walls go round clockwise so each room is on its walls' right.
 *
 * Seg angles are the on-disk shorts (BAM >> 16): east 0, north 0x4000,
 * west -0x8000, south -0x4000.
 *
 * The blockmap is what a node builder makes: origin 8 units below and left
 * of the map, 128-unit blocks covering x -8..376, y -8..248.
 *
 *   by 1  │ 4 5     │ 3 4 6   │ 2 3     │
 *   by 0  │ 0 5     │ 0 1 6   │ 1 2     │
 *           bx 0      bx 1      bx 2
 *
 * The two rooms can see each other, so REJECT marks no pairs.
 */
export const TWO_ROOM_MAP = {
  vertexes: [
    { x: 0, y: 0 },
    { x: 128, y: 0 },
    { x: 256, y: 0 },
    { x: 256, y: 128 },
    { x: 128, y: 128 },
    { x: 0, y: 128 },
  ],
  linedefs: [
    { v1: 1, v2: 0, right: 0, flags: ML_BLOCKING },
    { v1: 2, v2: 1, right: 1, flags: ML_BLOCKING },
    { v1: 3, v2: 2, right: 2, flags: ML_BLOCKING },
    { v1: 4, v2: 3, right: 3, flags: ML_BLOCKING },
    { v1: 5, v2: 4, right: 4, flags: ML_BLOCKING },
    { v1: 0, v2: 5, right: 5, flags: ML_BLOCKING },
    { v1: 1, v2: 4, right: 6, left: 7, flags: ML_TWOSIDED },
  ],
  sidedefs: [
    { sector: 0, mid: 'STARTAN3' },
    { sector: 1, mid: 'STARTAN3' },
    { sector: 1, mid: 'STARTAN3' },
    { sector: 1, mid: 'STARTAN3' },
    { sector: 0, mid: 'STARTAN3' },
    { sector: 0, mid: 'STARTAN3' },
    { sector: 1 },
    { sector: 0, bottom: 'STEP1' },
  ],
  sectors: [
    { floor: 0, ceiling: 128 },
    { floor: 24, ceiling: 128 },
  ],
  segs: [
    // Subsector 0: the east room (sector 1).
    { v1: 2, v2: 1, angle: -0x8000, linedef: 1 },
    { v1: 3, v2: 2, angle: -0x4000, linedef: 2 },
    { v1: 4, v2: 3, angle: 0, linedef: 3 },
    { v1: 1, v2: 4, angle: 0x4000, linedef: 6, side: 0 },
    // Subsector 1: the west room (sector 0).
    { v1: 1, v2: 0, angle: -0x8000, linedef: 0 },
    { v1: 5, v2: 4, angle: 0, linedef: 4 },
    { v1: 0, v2: 5, angle: 0x4000, linedef: 5 },
    { v1: 4, v2: 1, angle: -0x4000, linedef: 6, side: 1 },
  ],
  subsectors: [
    { numsegs: 4, firstseg: 0 },
    { numsegs: 4, firstseg: 4 },
  ],
  nodes: [
    {
      x: 128,
      y: 0,
      dx: 0,
      dy: 128,
      bbox: [
        [128, 0, 128, 256],
        [128, 0, 0, 128],
      ],
      children: [LEAF | 0, LEAF | 1],
    },
  ],
  things: [
    { x: 64, y: 64, angle: 90, type: 1 }, // player 1 start, facing north
    { x: 192, y: 64, angle: 180, type: 3004, options: 4 | 8 }, // hard skill only, ambush
  ],
  blockmap: {
    originx: -8,
    originy: -8,
    columns: 3,
    rows: 2,
    blocks: [
      [0, 5],
      [0, 1, 6],
      [1, 2],
      [4, 5],
      [3, 4, 6],
      [2, 3],
    ],
  },
  reject: [],
} satisfies MapSpec;

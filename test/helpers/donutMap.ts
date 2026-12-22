import { ML_BLOCKING, ML_TWOSIDED } from '../../src/core/map/types';
import type { MapLineDefSpec, MapSideDefSpec, MapSpec } from './mapBuilder';

/** Sector numbers in `donutMap`. */
export const DONUT = { hole: 0, ring: 1, outer: 2 } as const;

/**
 * Three nested squares, for donuts: the hole (sector 0, tag 1: a pillar,
 * floor 64), the ring around it (sector 1: a slime moat at −32) and the
 * outer room (sector 2, floor 0, flat FLOOR_O).
 *
 *  ┌──────────────────────┐ 0…192   lines 8–11: outer walls (one-sided)
 *  │ s2 ┌──────────────┐  │ 32…160  lines 4–7: front ring, back outer
 *  │    │ s1 ┌──────┐  │  │ 64…128  lines 0–3: front ring, back hole
 *  │    │    │  s0  │  │  │
 *  │    │    └──────┘  │  │
 *  │    └──────────────┘  │
 *  └──────────────────────┘
 *
 * The hole's first line (0) leads to the ring; the ring's first line that
 * doesn't lead back to the hole (4) leads to the outer room. No BSP: it's
 * for sector logic only.
 */
export function donutMap(): MapSpec {
  const square = (lo: number, hi: number) => [
    { x: lo, y: lo },
    { x: hi, y: lo },
    { x: hi, y: hi },
    { x: lo, y: hi },
  ];
  const vertexes = [...square(64, 128), ...square(32, 160), ...square(0, 192)];
  const sidedefs: MapSideDefSpec[] = [];
  const side = (sector: number): number => sidedefs.push({ sector, mid: 'STARTAN3' }) - 1;
  const linedefs: MapLineDefSpec[] = [];
  const loop = (first: number, front: number, back: number | null) => {
    for (let i = 0; i < 4; i++) {
      const [v1, v2] = [first + i, first + ((i + 1) % 4)];
      linedefs.push(
        back === null
          ? { v1, v2, right: side(front), flags: ML_BLOCKING }
          : { v1, v2, right: side(front), left: side(back), flags: ML_TWOSIDED },
      );
    }
  };
  loop(0, DONUT.ring, DONUT.hole);
  loop(4, DONUT.ring, DONUT.outer);
  loop(8, DONUT.outer, null);
  const all = linedefs.map((_, k) => k);
  return {
    vertexes,
    linedefs,
    sidedefs,
    sectors: [
      { floor: 64, ceiling: 128, floorpic: 'FLOOR_H', tag: 1 },
      { floor: -32, ceiling: 128, floorpic: 'NUKAGE1', special: 7 },
      { floor: 0, ceiling: 128, floorpic: 'FLOOR_O', special: 9 },
    ],
    blockmap: { originx: 0, originy: 0, columns: 2, rows: 2, blocks: [all, all, all, all] },
  };
}

// Telling each sector which lines border it. Our P_GroupLines (p_setup.c).
import { addToBox, BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP, clearBox } from '../math/bbox';
import { FRACUNIT } from '../math/fixed';
import { type Blockmap, MAPBLOCKSHIFT } from './loadBlockmap';
import type { MapGeometry } from './types';

/**
 * The biggest radius any thing has (p_local.h): 32 map units. Boxes around
 * lines and sectors are widened by it to find every thing that might touch
 * them, since a thing is filed only under its centre.
 */
export const MAXRADIUS = 32 * FRACUNIT;

/**
 * Fills in each sector's `lines`, `blockbox` and `soundorg`. Our `P_GroupLines`
 * (p_setup.c), the sector half: vanilla also sets each subsector's sector
 * here (our `loadSubsectors` does).
 *
 * Doors and lifts read `lines` to find their neighbours' heights;
 * `changeSector` reads `blockbox` to find the things a moving plane might
 * squeeze. A line whose two sides are the same sector is listed once.
 */
export function groupLines(geometry: Pick<MapGeometry, 'lines' | 'sectors'>, blockmap: Blockmap): void {
  const { lines, sectors } = geometry;
  for (const sector of sectors) sector.lines = [];
  for (const line of lines) {
    line.frontsector.lines.push(line);
    if (line.backsector && line.backsector !== line.frontsector) line.backsector.lines.push(line);
  }

  const { bmaporgx, bmaporgy, bmapwidth, bmapheight } = blockmap;
  for (const sector of sectors) {
    const bbox = clearBox();
    for (const line of sector.lines) {
      addToBox(bbox, line.v1.x, line.v1.y);
      addToBox(bbox, line.v2.x, line.v2.y);
    }
    // The middle of the box. (A sector with no lines has none.)
    if (sector.lines.length) sector.soundorg = { x: Math.trunc((bbox[BOXRIGHT] + bbox[BOXLEFT]) / 2), y: Math.trunc((bbox[BOXTOP] + bbox[BOXBOTTOM]) / 2) };
    // Widened by MAXRADIUS and turned into block numbers, clamped to the grid.
    const top = (bbox[BOXTOP] - bmaporgy + MAXRADIUS) >> MAPBLOCKSHIFT;
    const bottom = (bbox[BOXBOTTOM] - bmaporgy - MAXRADIUS) >> MAPBLOCKSHIFT;
    const right = (bbox[BOXRIGHT] - bmaporgx + MAXRADIUS) >> MAPBLOCKSHIFT;
    const left = (bbox[BOXLEFT] - bmaporgx - MAXRADIUS) >> MAPBLOCKSHIFT;
    sector.blockbox = [
      top >= bmapheight ? bmapheight - 1 : top,
      bottom < 0 ? 0 : bottom,
      left < 0 ? 0 : left,
      right >= bmapwidth ? bmapwidth - 1 : right,
    ];
  }
}

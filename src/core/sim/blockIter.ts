// Visiting the lines near a point through the blockmap. Our
// P_BlockLinesIterator (p_maputl.c).
import type { Level } from '../map/Level';
import { linesInBlock } from '../map/loadBlockmap';
import type { Line } from '../map/types';

/**
 * Calls `func` on each line in block (bx, by) that this check hasn't
 * visited yet, in the blockmap's order, until `func` returns false. Returns
 * false if `func` stopped it, true otherwise (a block off the grid has no
 * lines, so that's true too). Our `P_BlockLinesIterator` (p_maputl.c).
 *
 * "This check" is `level.validcount`: the caller bumps it once before
 * walking all the blocks a box covers, and each visited line is stamped with
 * it, so a line listed in several of those blocks is visited only once.
 */
export function blockLinesIterator(
  level: Pick<Level, 'blockmap' | 'lines' | 'validcount'>,
  bx: number,
  by: number,
  func: (line: Line) => boolean,
): boolean {
  for (const lineno of linesInBlock(level.blockmap, bx, by)) {
    const line = level.lines[lineno]!;
    if (line.validcount === level.validcount) continue; // line has already been checked
    line.validcount = level.validcount;
    if (!func(line)) return false;
  }
  return true;
}

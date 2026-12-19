import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { fromFixed, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { loadLevel } from './Level';
import { blockAt, type Blockmap, linesInBlock, MAPBLOCKUNITS } from './loadBlockmap';
import { ML_TWOSIDED } from './types';

/** The lines really listed for a block: its list without vanilla's leading 0 placeholder. */
function realLines(list: Int16Array): number[] {
  return [...list.subarray(1)];
}

/** One character per line count: . for none, 1–9, A–Z for 10–35, # for more. */
function densityChar(count: number): string {
  if (count === 0) return '.';
  if (count < 10) return String(count);
  if (count < 36) return String.fromCharCode(0x41 + count - 10);
  return '#';
}

/**
 * The blockmap as text, one character per block, north at the top (row 0 of
 * the grid is the bottom). The block at `mark` is drawn as `@`.
 */
function densityGrid(blockmap: Blockmap, mark: [number, number]): string[] {
  const rows: string[] = [];
  for (let by = blockmap.bmapheight - 1; by >= 0; by--) {
    let row = '';
    for (let bx = 0; bx < blockmap.bmapwidth; bx++) {
      row += bx === mark[0] && by === mark[1] ? '@' : densityChar(realLines(linesInBlock(blockmap, bx, by)).length);
    }
    rows.push(row);
  }
  return rows;
}

/**
 * Lesson 10 on real data: freedoom2 MAP01's blockmap. The node builder's
 * grid must cover the map, and must list every line in the blocks it
 * passes through.
 */
describeIfWad('freedoom2.wad', 'blockmap of freedoom2.wad MAP01', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const level = loadLevel(wad, 'MAP01');
  const { blockmap } = level;

  it('starts every block list with the 0 placeholder', () => {
    for (const list of blockmap.blocklists) expect(list[0]).toBe(0);
  });

  it('puts every vertex inside the grid', () => {
    for (const { x, y } of level.vertexes) {
      const [bx, by] = blockAt(blockmap, x, y);
      expect(bx).toBeGreaterThanOrEqual(0);
      expect(by).toBeGreaterThanOrEqual(0);
      expect(bx).toBeLessThan(blockmap.bmapwidth);
      expect(by).toBeLessThan(blockmap.bmapheight);
    }
  });

  it('covers every linedef', () => {
    const listed = new Set(blockmap.blocklists.flatMap(realLines));
    expect(listed.size).toBe(level.lines.length);
  });

  it('lists every line in the blocks of both its endpoints', () => {
    level.lines.forEach((line, i) => {
      for (const v of [line.v1, line.v2]) {
        expect(realLines(linesInBlock(blockmap, ...blockAt(blockmap, v.x, v.y)))).toContain(i);
      }
    });
  });

  it('shows how many lines each block holds, and the lines by the player start', () => {
    const start = level.things.find((t) => t.type === 1)!;
    const block = blockAt(blockmap, toFixed(start.x), toFixed(start.y));
    const grid = densityGrid(blockmap, block);
    const near = realLines(linesInBlock(blockmap, ...block)).map((i) => {
      const { v1, v2, flags } = level.lines[i]!;
      const xy = (v: { x: number; y: number }): string => `(${fromFixed(v.x)},${fromFixed(v.y)})`;
      return `  line ${String(i).padStart(4)}  ${xy(v1)} → ${xy(v2)}  ${flags & ML_TWOSIDED ? 'two-sided' : 'one-sided'}`;
    });
    const counts = blockmap.blocklists.map((list) => realLines(list).length);
    const busiest = Math.max(...counts);

    expect(grid).toHaveLength(blockmap.bmapheight);
    expect(near.length).toBeGreaterThan(0);

    console.log(
      [
        `Lesson 10: freedoom2.wad MAP01 blockmap`,
        `  ${blockmap.bmapwidth}×${blockmap.bmapheight} blocks of ${MAPBLOCKUNITS}×${MAPBLOCKUNITS} from ` +
          `(${fromFixed(blockmap.bmaporgx)},${fromFixed(blockmap.bmaporgy)}); ` +
          `${counts.filter((c) => c === 0).length} empty, busiest has ${busiest} lines`,
        `  lines per block (. none, 1–9, A=10 … Z=35; @ player 1 start; north up):`,
        '',
        ...grid.map((row) => `    ${row}`),
        '',
        `player 1 start (${start.x},${start.y}) is in block (${block[0]},${block[1]}), which lists ${near.length} lines:`,
        ...near,
      ].join('\n'),
    );
  });
});

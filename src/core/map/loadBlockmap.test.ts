import { describe, expect, it } from '@jest/globals';
import { BinaryWriter } from '../../../test/helpers/BinaryWriter';
import { blockmapLump } from '../../../test/helpers/mapBuilder';
import { FRACUNIT, toFixed } from '../math/fixed';
import { blockAt, linesInBlock, loadBlockmap, MAPBLOCKSHIFT, MAPBLOCKSIZE, MAPBLOCKUNITS } from './loadBlockmap';

/** A lump from raw 16-bit words, for the broken blockmaps no node builder writes. */
function words(...values: number[]): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  for (const v of values) w.i16(v);
  return new Uint8Array(w.toArrayBuffer());
}

describe('MAPBLOCK constants (p_local.h)', () => {
  it('makes a block 128 map units across', () => {
    expect(MAPBLOCKUNITS).toBe(128);
    expect(MAPBLOCKSIZE).toBe(128 * FRACUNIT);
    expect(1 << MAPBLOCKSHIFT).toBe(MAPBLOCKSIZE);
  });
});

describe('blockAt', () => {
  // A grid whose bottom-left corner is at (-256, -128), like a real map's.
  const grid = { bmaporgx: toFixed(-256), bmaporgy: toFixed(-128) };

  it('puts the origin in block (0, 0)', () => {
    expect(blockAt(grid, toFixed(-256), toFixed(-128))).toEqual([0, 0]);
  });

  it('counts whole 128-unit steps from the origin', () => {
    expect(blockAt(grid, toFixed(0), toFixed(0))).toEqual([2, 1]);
    expect(blockAt(grid, toFixed(-129), toFixed(127))).toEqual([0, 1]);
  });

  it('puts a point on a block edge in the block to its upper right', () => {
    expect(blockAt(grid, toFixed(-128), toFixed(0))).toEqual([1, 1]);
  });

  it('ignores the fraction: just short of an edge is still the block before', () => {
    expect(blockAt(grid, toFixed(-128) - 1, toFixed(0) - 1)).toEqual([0, 0]);
  });

  it('rounds points left of or below the origin down to negative blocks, not to 0', () => {
    // Division would truncate -1/128 to 0; the arithmetic shift floors it to -1.
    expect(blockAt(grid, toFixed(-257), toFixed(-129))).toEqual([-1, -1]);
    expect(blockAt(grid, toFixed(-256 - 128), toFixed(-128 - 129))).toEqual([-1, -2]);
  });
});

describe('loadBlockmap (P_LoadBlockMap)', () => {
  // A 3×2 grid over lines 0..4. Block 0 is bottom-left; block 3 starts the top row.
  const lump = blockmapLump({
    originx: -256,
    originy: -128,
    columns: 3,
    rows: 2,
    blocks: [[0, 1], [1], [], [2, 3, 4], [4], [3]],
  });
  const bm = loadBlockmap(lump, 5);

  it('reads the header: origin to fixed, size in blocks', () => {
    expect(bm).toMatchObject({
      bmaporgx: toFixed(-256),
      bmaporgy: toFixed(-128),
      bmapwidth: 3,
      bmapheight: 2,
    });
  });

  it('keeps one line list per block, leading 0 included, -1 dropped', () => {
    expect(bm.blocklists.map((list) => [...list])).toEqual([[0, 0, 1], [0, 1], [0], [0, 2, 3, 4], [0, 4], [0, 3]]);
  });

  it('views the decoded lump instead of copying each list', () => {
    const [first, second] = bm.blocklists;
    expect(first!.buffer).toBe(second!.buffer);
  });

  it('lets blocks share one list, as compressing node builders do', () => {
    // Header, two offsets both pointing at word 6, then one list.
    const shared = loadBlockmap(words(0, 0, 2, 1, 6, 6, 0, 1, -1), 2);
    expect(shared.blocklists.map((list) => [...list])).toEqual([
      [0, 1],
      [0, 1],
    ]);
  });

  it('fails loudly on a missing or truncated lump', () => {
    expect(() => loadBlockmap(new Uint8Array(0), 5)).toThrow('Map: BLOCKMAP is missing or shorter than its header');
    expect(() => loadBlockmap(words(0, 0, 3, 2, 10, 10), 5)).toThrow(
      'Map: BLOCKMAP: a 3×2 grid needs 6 offsets but the lump holds 2',
    );
  });

  it('fails loudly on an empty grid', () => {
    expect(() => loadBlockmap(words(0, 0, 0, 2), 5)).toThrow('Map: BLOCKMAP: grid is 0×2');
  });

  it('fails loudly on an offset outside the lump', () => {
    expect(() => loadBlockmap(words(0, 0, 1, 1, 99), 5)).toThrow(
      'Map: BLOCKMAP: block 0 list starts at word 99, past the end of the lump (5 words)',
    );
  });

  it('fails loudly on a list with no -1 terminator', () => {
    expect(() => loadBlockmap(words(0, 0, 1, 1, 5, 0, 1), 5)).toThrow(
      'Map: BLOCKMAP: block 0 list (from word 5) has no -1 terminator',
    );
  });

  it('fails loudly on a line that does not exist', () => {
    expect(() => loadBlockmap(words(0, 0, 1, 1, 5, 0, 7, -1), 5)).toThrow(
      'Map: BLOCKMAP: block 0: line 7 does not exist (map has 5 lines)',
    );
  });
});

describe('linesInBlock (P_BlockLinesIterator)', () => {
  const bm = loadBlockmap(
    blockmapLump({ originx: 0, originy: 0, columns: 3, rows: 2, blocks: [[0, 1], [1], [], [2, 3, 4], [4], [3]] }),
    5,
  );

  it('finds a block by column and row, row 0 at the bottom', () => {
    expect([...linesInBlock(bm, 0, 0)]).toEqual([0, 0, 1]);
    expect([...linesInBlock(bm, 0, 1)]).toEqual([0, 2, 3, 4]);
    expect([...linesInBlock(bm, 2, 1)]).toEqual([0, 3]);
  });

  it('starts every list with the 0 that vanilla walks too, even in an empty block', () => {
    // VANILLA QUIRK: line 0 is visited first in every block.
    expect([...linesInBlock(bm, 2, 0)]).toEqual([0]);
  });

  it('gives no lines for blocks off the grid', () => {
    for (const [bx, by] of [
      [-1, 0],
      [0, -1],
      [3, 0],
      [0, 2],
    ] as const) {
      expect(linesInBlock(bm, bx, by)).toHaveLength(0);
    }
  });

  it('works with blockAt to find the lines near a point', () => {
    expect([...linesInBlock(bm, ...blockAt(bm, toFixed(300), toFixed(200)))]).toEqual([0, 3]);
  });
});

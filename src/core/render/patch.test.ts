import { describe, expect, it } from '@jest/globals';
import { patchLump } from '../../../test/helpers/patchBuilder';
import { Framebuffer } from './Framebuffer';
import { decodePatch, drawPatch } from './patch';

/**
 * A 3×8 patch with every kind of column: two posts with gaps around them,
 * an empty column (all gap) and one post that fills the column.
 *
 *   row  col 0  col 1  col 2
 *    0     .      .     10
 *    1     .      .     11
 *    2    a1      .     ...
 *    3    a2      .
 *    4    a3      .
 *    5     .      .
 *    6    b1      .
 *    7    b2      .     17
 */
const lump = patchLump({
  width: 3,
  height: 8,
  leftoffset: -5,
  topoffset: 12,
  columns: [
    [
      { topdelta: 2, pixels: [0xa1, 0xa2, 0xa3] },
      { topdelta: 6, pixels: [0xb1, 0xb2] },
    ],
    [],
    [{ topdelta: 0, pixels: [10, 11, 12, 13, 14, 15, 16, 17] }],
  ],
});

describe('decodePatch: the picture format (patch_t, column_t)', () => {
  it('reads the header: size and offsets (signed)', () => {
    const patch = decodePatch(lump);
    expect(patch).toMatchObject({ width: 3, height: 8, leftoffset: -5, topoffset: 12 });
  });

  it('reads each column as its posts: where each starts and its pixels, gaps left out', () => {
    const { columns } = decodePatch(lump);
    expect(columns).toHaveLength(3);
    expect(columns[0]!.map((p) => ({ topdelta: p.topdelta, pixels: [...p.pixels] }))).toEqual([
      { topdelta: 2, pixels: [0xa1, 0xa2, 0xa3] },
      { topdelta: 6, pixels: [0xb1, 0xb2] },
    ]);
    expect(columns[1]).toEqual([]);
    expect([...columns[2]![0]!.pixels]).toEqual([10, 11, 12, 13, 14, 15, 16, 17]);
  });

  it('skips the pad bytes around each post: they are never pixels', () => {
    // The builder writes 0 pads; no decoded pixel may be one of them.
    const { columns } = decodePatch(lump);
    expect(columns[0]![0]!.pixels).toHaveLength(3);
    expect(columns[0]![0]!.pixels[0]).toBe(0xa1);
  });

  it('follows columnofs, not file order: columns may be stored anywhere in the lump', () => {
    // Swap the first two column offsets: column 0 now reads column 1's posts.
    const swapped = lump.slice();
    const view = new DataView(swapped.buffer);
    const ofs0 = view.getInt32(8, true);
    view.setInt32(8, view.getInt32(12, true), true);
    view.setInt32(12, ofs0, true);
    const { columns } = decodePatch(swapped);
    expect(columns[0]).toEqual([]);
    expect(columns[1]).toHaveLength(2);
  });

  it('rejects a lump too short for its header or column directory', () => {
    expect(() => decodePatch(new Uint8Array(6))).toThrow(/patch/i);
    expect(() => decodePatch(lump.subarray(0, 12))).toThrow(/patch/i);
  });

  it('rejects a column offset or post that runs past the end of the lump', () => {
    // Cut the lump just before column 2's last post ends.
    expect(() => decodePatch(lump.subarray(0, lump.length - 3))).toThrow(/patch/i);
  });
});

describe('drawPatch: a picture onto the screen (V_DrawPatch)', () => {
  const BACKGROUND = 99;
  const patch = decodePatch(
    patchLump({
      width: 2,
      height: 4,
      leftoffset: 1,
      topoffset: 2,
      columns: [[{ topdelta: 0, pixels: [1, 2] }], [{ topdelta: 1, pixels: [3, 4, 5] }]],
    }),
  );

  /** The 4×6 block of screen around (8, 8), as rows of indices. */
  const block = (fb: Framebuffer, x0 = 6, y0 = 5, w = 4, h = 6): number[][] =>
    Array.from({ length: h }, (_, row) => Array.from({ length: w }, (_, col) => fb.getPixel(x0 + col, y0 + row)));

  it('puts the hot spot (leftoffset, topoffset) at (x, y), and leaves the gaps alone', () => {
    const fb = new Framebuffer();
    fb.clear(BACKGROUND);
    drawPatch(fb, 8, 8, patch);
    // Top-left corner lands at (8 - 1, 8 - 2) = (7, 6).
    const _ = BACKGROUND;
    expect(block(fb)).toEqual([
      [_, _, _, _], // y 5
      [_, 1, _, _], // y 6: column 0 starts at its row 0; column 1 at its row 1
      [_, 2, 3, _], // y 7
      [_, _, 4, _], // y 8
      [_, _, 5, _], // y 9
      [_, _, _, _], // y 10
    ]);
  });

  it('clips at the screen edges instead of writing outside it', () => {
    const fb = new Framebuffer();
    fb.clear(BACKGROUND);
    // Corner at (-1, 197): column 0 is off the left edge, column 1's last pixel below the bottom.
    drawPatch(fb, 0, 199, patch);
    expect(fb.getPixel(0, 198)).toBe(3);
    expect(fb.getPixel(0, 199)).toBe(4);
    // Nothing wrapped round onto the right-hand edge of a row (x = -1), or off the end of the buffer.
    expect(fb.getPixel(fb.width - 1, 197)).toBe(BACKGROUND);
    expect(fb.getPixel(fb.width - 1, 198)).toBe(BACKGROUND);
    expect([...fb.pixels].filter((p) => p !== BACKGROUND)).toHaveLength(2);
    expect(fb.pixels).toHaveLength(fb.width * fb.height);
  });

  it('draws nothing at all when the patch is entirely off screen', () => {
    const fb = new Framebuffer();
    fb.clear(BACKGROUND);
    drawPatch(fb, -10, 50, patch);
    drawPatch(fb, 50, 300, patch);
    expect([...fb.pixels].every((p) => p === BACKGROUND)).toBe(true);
  });
});
